import { invoke } from "@tauri-apps/api/core";
import type {
  AppSettings,
  AppStateSnapshot,
  AppUpdateInfo,
  ConnectionsSnapshot,
  CoreUpdateInfo,
  CoreUpgradeResult,
  CustomProxyGroup,
  CustomRule,
  DevicePolicy,
  DownloadedUpdateResult,
  LanDeviceItem,
  LogEntry,
  ProxiesOverview,
  ProxyMode,
  RuleProviderItem,
  RuleSetEntriesPage,
  RuleSetGlobalMatch,
  RouterDiagnosticsLog,
  RuntimeInfo,
  RuntimeMode,
  SubscriptionInspection,
  SubscriptionYamlPayload,
  SystemAppProcess,
  TrafficSnapshot,
} from "../types";

export const isTauri = (): boolean =>
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

const TOKEN_STORAGE_KEY = "mio_openwrt_token";

export class UnauthorizedError extends Error {
  constructor(message = "需要登录管理密码") {
    super(message);
    this.name = "UnauthorizedError";
  }
}

let currentRuntimeMode: RuntimeMode = isTauri() ? "desktop" : "preview";
let currentRuntimeInfo: RuntimeInfo | null = null;
let unauthorizedListener: (() => void) | null = null;

export function setUnauthorizedListener(fn: (() => void) | null): void {
  unauthorizedListener = fn;
}

export function getRuntimeMode(): RuntimeMode {
  return currentRuntimeMode;
}

export function getRuntimeInfo(): RuntimeInfo | null {
  return currentRuntimeInfo;
}

export function isOpenWrt(): boolean {
  return currentRuntimeMode === "openwrt";
}

export function getSavedToken(): string | null {
  try {
    return window.localStorage.getItem(TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function saveToken(token: string): void {
  try {
    window.localStorage.setItem(TOKEN_STORAGE_KEY, token);
  } catch {
    // ignore storage errors
  }
}

export function clearSavedToken(): void {
  try {
    window.localStorage.removeItem(TOKEN_STORAGE_KEY);
  } catch {
    // ignore
  }
}

async function owrtFetch<T>(
  path: string,
  init: RequestInit = {},
  allowUnauth = false
): Promise<T> {
  const headers = new Headers(init.headers || {});
  headers.set("X-Mio-Client", "1");
  if (init.body !== undefined && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  const sentToken = getSavedToken();
  if (sentToken) {
    headers.set("Authorization", `Bearer ${sentToken}`);
  }
  const resp = await fetch(path, { ...init, headers });
  const rawText = await resp.text().catch(() => "");
  const tryParseJson = (): unknown => {
    if (!rawText.trim()) return null;
    try {
      return JSON.parse(rawText);
    } catch {
      return null;
    }
  };
  if (resp.status === 401) {
    // Only invalidate session if the token wasn't rotated by a newer successful login in flight
    const currentToken = getSavedToken();
    if (!allowUnauth && (currentToken === sentToken || !currentToken)) {
      clearSavedToken();
      unauthorizedListener?.();
    }
    const errBody = tryParseJson() as { error?: string } | null;
    throw new UnauthorizedError(errBody?.error || "登录会话已失效，请重新输入管理密码");
  }
  if (!resp.ok) {
    let msg = `请求失败 (HTTP ${resp.status})`;
    const data = tryParseJson() as { error?: string } | null;
    if (typeof data?.error === "string" && data.error.trim()) {
      msg = data.error;
    } else if (rawText.trim()) {
      msg = rawText.trim().slice(0, 200);
    }
    throw new Error(msg);
  }
  const ct = resp.headers.get("content-type") || "";
  if (ct.includes("application/json")) {
    return (tryParseJson() ?? {}) as T;
  }
  return rawText as unknown as T;
}

export async function initRuntime(): Promise<RuntimeInfo> {
  if (isTauri()) {
    currentRuntimeMode = "desktop";
    currentRuntimeInfo = {
      runtime: "desktop",
      version: "1.1.2",
      arch: "desktop",
      authRequired: false,
      authenticated: true,
      hasCore: true,
      tunReady: false,
    };
    return currentRuntimeInfo;
  }

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 1800);
  try {
    const headers: Record<string, string> = {};
    const token = getSavedToken();
    if (token) headers.Authorization = `Bearer ${token}`;
    const resp = await fetch("/api/runtime", {
      headers,
      signal: controller.signal,
    });
    if (resp.ok) {
      const data = (await resp.json()) as RuntimeInfo;
      if (data && data.runtime === "openwrt") {
        currentRuntimeMode = "openwrt";
        currentRuntimeInfo = data;
        return data;
      }
    }
  } catch {
    // Not running behind kaze-openwrt; fall back to local browser preview mode
  } finally {
    window.clearTimeout(timer);
  }

  currentRuntimeMode = "preview";
  currentRuntimeInfo = {
    runtime: "preview",
    version: "1.1.2",
    arch: "preview",
    authRequired: false,
    authenticated: true,
    hasCore: true,
    tunReady: false,
  };
  return currentRuntimeInfo;
}

export async function openwrtLogin(password: string): Promise<string> {
  const res = await owrtFetch<{ token: string }>(
    "/api/auth/login",
    {
      method: "POST",
      body: JSON.stringify({ password }),
    },
    true
  );
  saveToken(res.token);
  if (currentRuntimeInfo) {
    currentRuntimeInfo = { ...currentRuntimeInfo, authenticated: true };
  }
  return res.token;
}

export async function openwrtLogout(): Promise<void> {
  if (isOpenWrt()) {
    await owrtFetch("/api/auth/logout", { method: "POST" }, true).catch(() => {});
  }
  clearSavedToken();
  if (currentRuntimeInfo) {
    currentRuntimeInfo = { ...currentRuntimeInfo, authenticated: false };
  }
}

const SAMPLE_YAML = `mixed-port: 7897
allow-lan: false
mode: rule
log-level: info
proxies:
  - name: "HK-01 香港专线"
    type: ss
    server: hk01.example.com
    port: 443
    cipher: aes-256-gcm
    password: "********"
  - name: "SG-01 新加坡专线"
    type: trojan
    server: sg01.example.com
    port: 443
    password: "********"
`;

const GB = 1024 * 1024 * 1024;
const PREVIEW_EXPIRE_24D = Math.floor(Date.now() / 1000) + 24 * 86400;
const PREVIEW_EXPIRE_5D = Math.floor(Date.now() / 1000) + 5 * 86400;

let previewState: AppStateSnapshot = {
  config: {
    settings: {
      mixedPort: 7897,
      controllerPort: 19097,
      controllerSecret: "kaze-local-token",
      mode: "rule",
      allowLan: false,
      ipv6: false,
      enableTun: false,
      systemProxy: true,
      autoStartCore: true,
      launchAtLogin: false,
      autoCloseConnections: true,
      testUrl: "https://www.gstatic.com/generate_204",
      theme: "light",
      bypassDomains: ["localhost", "127.0.0.0/8", "10.0.0.0/8", "192.168.0.0/16"],
      useClientRules: true,
      activeSingleSubId: "sub-01",
      logLevel: "info",
      tunStack: "mixed",
      dnsFakeIp: true,
      autoCheckUpdate: true,
      updateCheckIntervalMins: 60,
    },
    subscriptions: [
      {
        id: "sub-01",
        name: "主订阅 Sub_01",
        kind: "http",
        url: "https://sub.example.com/api/v1/client/subscribe?token=9f8a1234",
        role: "primary",
        enabled: true,
        interval: 86400,
        prefix: "",
        updatedAt: "10 分钟前",
        trafficInfo: {
          upload: Math.round(6.4 * GB),
          download: Math.round(36.4 * GB),
          total: 200 * GB,
          expire: PREVIEW_EXPIRE_24D,
          source: "header",
        },
      },
      {
        id: "sub-02",
        name: "备用机场 Backup_HK",
        kind: "http",
        url: "https://backup.nodehub.io/clash/config?key=31bc9988",
        role: "backup",
        enabled: true,
        interval: 86400,
        prefix: "[备用] ",
        updatedAt: "昨天 21:30",
        trafficInfo: {
          upload: Math.round(14.2 * GB),
          download: Math.round(72.3 * GB),
          total: 100 * GB,
          expire: PREVIEW_EXPIRE_5D,
          source: "provider",
        },
      },
      {
        id: "sub-03",
        name: "自建节点 Self-Hosted",
        kind: "file",
        url: "self_hosted.yaml",
        role: "backup",
        enabled: false,
        interval: 86400,
        prefix: "[自建] ",
        updatedAt: "3 天前",
        trafficInfo: {
          upload: 0,
          download: 0,
          total: 0,
          expire: PREVIEW_EXPIRE_24D,
          remainingBytes: Math.round(148.5 * GB),
          source: "yaml",
        },
      },
    ],
    proxyGroups: [
      {
        id: "grp-proxy",
        name: "Proxy 节点选择",
        groupType: "select",
        testUrl: "https://www.gstatic.com/generate_204",
        interval: 300,
        subscriptionIds: [],
        filter: "",
        comment: "合并全部订阅，支持手选节点或自动策略",
      },
      {
        id: "grp-auto",
        name: "Auto 自动测速",
        groupType: "url-test",
        testUrl: "https://www.gstatic.com/generate_204",
        interval: 300,
        subscriptionIds: [],
        filter: "",
        comment: "每 300s 自动切换最低延迟节点",
      },
      {
        id: "grp-failover",
        name: "自动容灾",
        groupType: "fallback",
        testUrl: "https://www.gstatic.com/generate_204",
        interval: 180,
        subscriptionIds: [],
        filter: "",
        comment: "主力机场全挂自动无缝切换至备用机场",
      },
      {
        id: "grp-ai",
        name: "AI 服务",
        groupType: "select",
        testUrl: "https://www.gstatic.com/generate_204",
        interval: 300,
        subscriptionIds: [],
        filter: "(?i)日本|新加坡|美国|台湾|JP|SG|US|TW",
        comment: "Antigravity / ChatGPT / Claude / Gemini / Google 全家桶海外原生线路",
      },
    ],
    rules: [
      {
        id: "rule-cloudonward",
        ruleType: "DOMAIN-SUFFIX",
        payload: "cloudonward.net",
        action: "DIRECT",
        enabled: true,
        comment: "全局直连，不经任何订阅",
        noResolve: false,
      },
      {
        id: "rule-openai",
        ruleType: "DOMAIN-SUFFIX",
        payload: "openai.com",
        action: "AI 服务",
        enabled: true,
        comment: "AI 接口走美日原生节点，避免风控",
        noResolve: false,
      },
      {
        id: "rule-github",
        ruleType: "DOMAIN-SUFFIX",
        payload: "github.com",
        action: "Proxy 节点选择",
        enabled: true,
        comment: "代码拉取与开源仓库",
        noResolve: false,
      },
      {
        id: "rule-lan",
        ruleType: "IP-CIDR",
        payload: "192.168.0.0/16",
        action: "DIRECT",
        enabled: true,
        comment: "局域网私有网段直连",
        noResolve: true,
      },
      {
        id: "builtin-private-ip",
        ruleType: "RULE-SET",
        payload: "private-ip",
        action: "DIRECT",
        enabled: true,
        comment: "局域网私有 IP 网段直连（跳过 DNS）",
        noResolve: true,
      },
      {
        id: "builtin-ads",
        ruleType: "RULE-SET",
        payload: "reject-ads",
        action: "REJECT",
        enabled: true,
        comment: "MetaCubeX 全量广告与追踪域名拦截集",
        noResolve: false,
      },
      {
        id: "builtin-ai-set",
        ruleType: "RULE-SET",
        payload: "ai-intl",
        action: "AI 服务",
        enabled: true,
        comment: "海外 AI 平台合集 (ChatGPT / Claude / Gemini / Copilot / Cursor)",
        noResolve: false,
      },
      {
        id: "builtin-google",
        ruleType: "RULE-SET",
        payload: "google",
        action: "AI 服务",
        enabled: true,
        comment: "Google 搜索、账号认证与云端全家桶",
        noResolve: false,
      },
      {
        id: "builtin-github",
        ruleType: "RULE-SET",
        payload: "github",
        action: "Proxy 节点选择",
        enabled: true,
        comment: "GitHub 代码拉取、Releases 与 Raw 镜像",
        noResolve: false,
      },
      {
        id: "builtin-cn-domain",
        ruleType: "RULE-SET",
        payload: "geosite-cn",
        action: "DIRECT",
        enabled: true,
        comment: "中国大陆常见站点与服务直连",
        noResolve: false,
      },
      {
        id: "builtin-cn-ip",
        ruleType: "RULE-SET",
        payload: "geoip-cn",
        action: "DIRECT",
        enabled: true,
        comment: "中国大陆 IP 段默认直连（跳过 DNS）",
        noResolve: true,
      },
    ],
    devicePolicies: [],
  },
  core: {
    running: true,
    version: "v1.19.34",
    appVersion: "1.1.2",
    binaryPath: "src-tauri/binaries/mihomo-x86_64-unknown-linux-gnu",
    configPath: "~/.config/kaze/runtime/config.yaml",
    dataDir: "~/.config/kaze",
    pid: 12480,
    startedAt: Math.floor(Date.now() / 1000) - 3120,
    lastError: null,
    tunPermission: {
      ready: false,
      platform: "linux",
      message: "首次开启 TUN 将自动弹出系统管理员授权框",
      hintCommand: null,
    },
  },
};

let previewProxies: ProxiesOverview = {
  totalNodes: 10,
  providers: {
    "sub-01": 6,
    "sub-02": 4,
    "sub-03": 2,
  },
  subscriptionInfos: {
    "sub-01": {
      upload: Math.round(6.4 * GB),
      download: Math.round(36.4 * GB),
      total: 200 * GB,
      expire: PREVIEW_EXPIRE_24D,
      source: "header",
    },
    "sub-02": {
      upload: Math.round(14.2 * GB),
      download: Math.round(72.3 * GB),
      total: 100 * GB,
      expire: PREVIEW_EXPIRE_5D,
      source: "provider",
    },
    "sub-03": {
      upload: 0,
      download: 0,
      total: 0,
      expire: PREVIEW_EXPIRE_24D,
      remainingBytes: Math.round(148.5 * GB),
      source: "yaml",
    },
  },
  groups: [
    {
      name: "Proxy 节点选择",
      groupType: "Selector",
      now: "[主订阅 Sub_01] 🇭🇰 HK-01 香港专线",
      nodes: [
        { name: "Auto 自动测速", nodeType: "URLTest", delay: 24, alive: true },
        { name: "自动容灾", nodeType: "Fallback", delay: 24, alive: true },
        { name: "[主订阅 Sub_01] 🇭🇰 HK-01 香港专线", nodeType: "Shadowsocks", delay: 24, alive: true, subscriptionId: "sub-01", subscriptionName: "主订阅 Sub_01" },
        { name: "[主订阅 Sub_01] 🇭🇰 HK-02 香港 CN2", nodeType: "Trojan", delay: 32, alive: true, subscriptionId: "sub-01", subscriptionName: "主订阅 Sub_01" },
        { name: "[主订阅 Sub_01] 🇸🇬 SG-01 新加坡专线", nodeType: "Shadowsocks", delay: 45, alive: true, subscriptionId: "sub-01", subscriptionName: "主订阅 Sub_01" },
        { name: "[主订阅 Sub_01] 🇸🇬 SG-02 新加坡 CN2", nodeType: "Trojan", delay: 51, alive: true, subscriptionId: "sub-01", subscriptionName: "主订阅 Sub_01" },
        { name: "[主订阅 Sub_01] 🇯🇵 JP-01 东京高速", nodeType: "VMess", delay: 62, alive: true, subscriptionId: "sub-01", subscriptionName: "主订阅 Sub_01" },
        { name: "[主订阅 Sub_01] 🇯🇵 JP-02 大阪原生", nodeType: "Trojan", delay: 68, alive: true, subscriptionId: "sub-01", subscriptionName: "主订阅 Sub_01" },
        { name: "[备用机场 Backup_HK] 🇹🇼 TW-01 台北 Hinet", nodeType: "Trojan", delay: 41, alive: true, subscriptionId: "sub-02", subscriptionName: "备用机场 Backup_HK" },
        { name: "[备用机场 Backup_HK] 🇺🇸 US-01 洛杉矶 CN2", nodeType: "VLESS", delay: 148, alive: true, subscriptionId: "sub-02", subscriptionName: "备用机场 Backup_HK" },
        { name: "[备用机场 Backup_HK] 🇬🇧 UK-01 伦敦直连", nodeType: "Trojan", delay: 215, alive: true, subscriptionId: "sub-02", subscriptionName: "备用机场 Backup_HK" },
        { name: "[备用机场 Backup_HK] 🇩🇪 DE-01 法兰克福", nodeType: "VLESS", delay: 238, alive: true, subscriptionId: "sub-02", subscriptionName: "备用机场 Backup_HK" },
        { name: "[备用机场 Backup_HK] 🇰🇷 KR-01 首尔节点", nodeType: "Hysteria2", delay: 76, alive: true, subscriptionId: "sub-02", subscriptionName: "备用机场 Backup_HK" },
        { name: "[备用机场 Backup_HK] 🇦🇺 AU-01 悉尼节点", nodeType: "Shadowsocks", delay: 342, alive: true, subscriptionId: "sub-02", subscriptionName: "备用机场 Backup_HK" },
        { name: "[备用机场 Backup_HK] 🇳🇱 NL-01 阿姆斯特丹", nodeType: "Trojan", delay: null, alive: false, subscriptionId: "sub-02", subscriptionName: "备用机场 Backup_HK" },
        { name: "DIRECT", nodeType: "Direct", delay: 1, alive: true },
      ],
    },
    {
      name: "Auto 自动测速",
      groupType: "URLTest",
      now: "HK-01 香港专线",
      nodes: [
        { name: "HK-01 香港专线", nodeType: "Shadowsocks", delay: 24, alive: true },
        { name: "HK-02 香港 CN2", nodeType: "Trojan", delay: 32, alive: true },
        { name: "SG-01 新加坡专线", nodeType: "Shadowsocks", delay: 45, alive: true },
        { name: "JP-01 东京高速", nodeType: "VMess", delay: 62, alive: true },
        { name: "US-01 洛杉矶", nodeType: "VLESS", delay: 118, alive: true },
      ],
    },
    {
      name: "自动容灾",
      groupType: "Fallback",
      now: "主力自动",
      nodes: [
        { name: "主力自动", nodeType: "URLTest", delay: 24, alive: true },
        { name: "备用自动", nodeType: "URLTest", delay: 49, alive: true },
      ],
    },
    {
      name: "AI 服务",
      groupType: "Selector",
      now: "JP-01 东京高速",
      nodes: [
        { name: "JP-01 东京高速", nodeType: "VMess", delay: 62, alive: true },
        { name: "SG-01 新加坡专线", nodeType: "Shadowsocks", delay: 45, alive: true },
        { name: "US-01 洛杉矶", nodeType: "VLESS", delay: 118, alive: true },
      ],
    },
  ],
};

let previewConnections: ConnectionsSnapshot = {
  downloadTotal: 1_564_000_000,
  uploadTotal: 142_800_000,
  memory: 42_600_000,
  connections: [
    {
      id: "c-1",
      host: "api.cloudonward.net",
      dstPort: "443",
      network: "TCP",
      connType: "HTTPS",
      process: "Google Chrome",
      processPath: "/opt/google/chrome/chrome",
      rule: "DomainSuffix",
      rulePayload: "cloudonward.net",
      chains: ["DIRECT"],
      upload: 42_100,
      download: 628_400,
      start: new Date(Date.now() - 84_000).toISOString(),
    },
    {
      id: "c-2",
      host: "api.github.com",
      dstPort: "443",
      network: "TCP",
      connType: "HTTPS",
      process: "git-remote-https",
      processPath: "/usr/lib/git-core/git-remote-https",
      rule: "DomainSuffix",
      rulePayload: "github.com",
      chains: ["Proxy 节点选择", "HK-01 香港专线"],
      upload: 184_500,
      download: 48_200_000,
      start: new Date(Date.now() - 134_000).toISOString(),
    },
    {
      id: "c-3",
      host: "daily-cloudcode-pa.googleapis.com",
      dstPort: "443",
      network: "TCP",
      connType: "HTTPS",
      process: "language_server_linux_x64",
      processPath: "/usr/share/antigravity/resources/app/extensions/antigravity/bin/language_server_linux_x64",
      rule: "RuleSet",
      rulePayload: "google",
      chains: ["AI 服务", "JP-01 东京高速"],
      upload: 96_200,
      download: 12_600_000,
      start: new Date(Date.now() - 45_000).toISOString(),
    },
    {
      id: "c-4",
      host: "www.youtube.com",
      dstPort: "443",
      network: "TCP",
      connType: "HTTPS",
      process: "Google Chrome Helper (Network)",
      processPath: "/opt/google/chrome/chrome",
      rule: "RuleSet",
      rulePayload: "youtube",
      chains: ["Streaming 流媒体", "HK-01 香港专线"],
      upload: 420_000,
      download: 142_000_000,
      start: new Date(Date.now() - 848_000).toISOString(),
    },
    {
      id: "c-5",
      host: "192.168.1.1",
      dstPort: "53",
      network: "UDP",
      connType: "DNS",
      process: "systemd-resolved",
      rule: "IPCIDR",
      rulePayload: "192.168.0.0/16",
      chains: ["DIRECT"],
      upload: 8_400,
      download: 14_200,
      start: new Date(Date.now() - 3120_000).toISOString(),
    },
  ],
};

const previewSystemProcesses: SystemAppProcess[] = [
  {
    key: "chrome",
    name: "Google Chrome",
    ruleProcessName: "chrome",
    exePath: "/opt/google/chrome/chrome",
    processCount: 42,
    memoryBytes: 2_480_000_000,
    childNames: ["chrome", "google-chrome"],
  },
  {
    key: "antigravity",
    name: "Antigravity",
    ruleProcessName: "antigravity",
    exePath: "/usr/share/antigravity/antigravity",
    processCount: 23,
    memoryBytes: 1_860_000_000,
    childNames: ["antigravity", "language_server_linux_x64"],
  },
  {
    key: "chatgpt",
    name: "ChatGPT",
    ruleProcessName: "ChatGPT",
    exePath: "/opt/ChatGPT/ChatGPT",
    processCount: 18,
    memoryBytes: 1_240_000_000,
    childNames: ["chatgpt"],
  },
  {
    key: "feishu",
    name: "飞书 (Feishu)",
    ruleProcessName: "feishu",
    exePath: "/opt/bytedance/feishu/feishu",
    processCount: 16,
    memoryBytes: 1_120_000_000,
    childNames: ["feishu", "lark"],
  },
  {
    key: "wechat",
    name: "微信 (WeChat)",
    ruleProcessName: "wechat",
    exePath: "/usr/bin/wechat",
    processCount: 15,
    memoryBytes: 980_000_000,
    childNames: ["wechat", "weixin"],
  },
  {
    key: "firefox",
    name: "Firefox",
    ruleProcessName: "firefox",
    exePath: "/usr/lib64/firefox/firefox",
    processCount: 10,
    memoryBytes: 760_000_000,
    childNames: ["firefox", "firefox-bin"],
  },
  {
    key: "idea",
    name: "IntelliJ IDEA",
    ruleProcessName: "openidea",
    exePath: "/opt/idea/bin/openidea",
    processCount: 14,
    memoryBytes: 2_120_000_000,
    childNames: ["openidea", "idea"],
  },
  {
    key: "telegram",
    name: "Telegram",
    ruleProcessName: "Telegram",
    exePath: "/usr/bin/Telegram",
    processCount: 1,
    memoryBytes: 420_000_000,
    childNames: ["telegram", "telegram-desktop"],
  },
  {
    key: "vscode",
    name: "VS Code",
    ruleProcessName: "code",
    exePath: "/usr/share/code/code",
    processCount: 9,
    memoryBytes: 680_000_000,
    childNames: ["code", "code helper"],
  },
];

let previewRuleProviders: RuleProviderItem[] = [
  { name: "private-domain", behavior: "domain", ruleCount: 84, updatedAt: null, vehicleType: "Builtin" },
  { name: "private-ip", behavior: "ipcidr", ruleCount: 28, updatedAt: null, vehicleType: "Builtin" },
  { name: "reject-ads", behavior: "domain", ruleCount: 68420, updatedAt: "1 天前", vehicleType: "HTTP" },
  { name: "ai-intl", behavior: "domain", ruleCount: 227, updatedAt: "2 小时前", vehicleType: "HTTP" },
  { name: "github", behavior: "domain", ruleCount: 62, updatedAt: null, vehicleType: "Builtin" },
  { name: "youtube", behavior: "domain", ruleCount: 41, updatedAt: null, vehicleType: "Builtin" },
  { name: "netflix", behavior: "domain", ruleCount: 24, updatedAt: null, vehicleType: "Builtin" },
  { name: "disney", behavior: "domain", ruleCount: 29, updatedAt: null, vehicleType: "Builtin" },
  { name: "tiktok", behavior: "domain", ruleCount: 46, updatedAt: null, vehicleType: "Builtin" },
  { name: "spotify", behavior: "domain", ruleCount: 22, updatedAt: null, vehicleType: "Builtin" },
  { name: "telegram-domain", behavior: "domain", ruleCount: 38, updatedAt: null, vehicleType: "Builtin" },
  { name: "telegram-ip", behavior: "ipcidr", ruleCount: 12, updatedAt: null, vehicleType: "Builtin" },
  { name: "discord", behavior: "domain", ruleCount: 31, updatedAt: null, vehicleType: "Builtin" },
  { name: "twitter", behavior: "domain", ruleCount: 35, updatedAt: null, vehicleType: "Builtin" },
  { name: "apple-cn", behavior: "domain", ruleCount: 58, updatedAt: null, vehicleType: "Builtin" },
  { name: "apple", behavior: "domain", ruleCount: 214, updatedAt: null, vehicleType: "Builtin" },
  { name: "microsoft-cn", behavior: "domain", ruleCount: 64, updatedAt: null, vehicleType: "Builtin" },
  { name: "microsoft", behavior: "domain", ruleCount: 318, updatedAt: null, vehicleType: "Builtin" },
  { name: "steam-cn", behavior: "domain", ruleCount: 26, updatedAt: null, vehicleType: "Builtin" },
  { name: "steam", behavior: "domain", ruleCount: 44, updatedAt: null, vehicleType: "Builtin" },
  { name: "bilibili", behavior: "domain", ruleCount: 53, updatedAt: null, vehicleType: "Builtin" },
  { name: "google", behavior: "domain", ruleCount: 486, updatedAt: "2 小时前", vehicleType: "HTTP" },
  { name: "gfw", behavior: "domain", ruleCount: 5920, updatedAt: null, vehicleType: "Builtin" },
  { name: "geosite-cn", behavior: "domain", ruleCount: 110177, updatedAt: "2 小时前", vehicleType: "HTTP" },
  { name: "geoip-cn", behavior: "ipcidr", ruleCount: 5402, updatedAt: "2 小时前", vehicleType: "HTTP" },
];

const PREVIEW_RULESET_SAMPLES: Record<string, string[]> = {
  "geosite-cn": [
    "+.baidu.com",
    "+.taobao.com",
    "+.jd.com",
    "+.qq.com",
    "+.weixin.qq.com",
    "+.feishu.cn",
    "+.aliyun.com",
    "+.bilibili.com",
    "+.zhihu.com",
    "+.douyin.com",
    "+.xiaohongshu.com",
    "+.meituan.com",
    "+.163.com",
    "+.sina.com.cn",
    "cn.bing.com",
    "www.baidu.com",
  ],
  "geoip-cn": [
    "114.112.0.0/14",
    "114.114.114.0/24",
    "223.5.5.0/24",
    "119.29.29.0/24",
    "1.2.4.0/24",
    "36.96.0.0/11",
    "58.16.0.0/13",
    "2408:8000::/20",
  ],
  "ai-intl": [
    "+.openai.com",
    "+.chatgpt.com",
    "+.claude.ai",
    "+.anthropic.com",
    "+.gemini.google.com",
    "+.perplexity.ai",
    "+.cursor.sh",
    "api.openai.com",
  ],
  google: [
    "+.google.com",
    "+.googleapis.com",
    "+.gstatic.com",
    "+.googleusercontent.com",
    "+.gmail.com",
  ],
  "reject-ads": [
    "+.doubleclick.net",
    "+.googlesyndication.com",
    "+.adservice.google.com",
    "+.umeng.com",
  ],
  github: ["+.github.com", "+.githubusercontent.com", "+.githubassets.com", "+.ghcr.io"],
  youtube: ["+.youtube.com", "+.googlevideo.com", "+.ytimg.com", "youtu.be"],
  netflix: ["+.netflix.com", "+.nflxvideo.net", "+.nflximg.net"],
  "telegram-ip": ["91.108.4.0/22", "91.108.56.0/22", "149.154.160.0/20", "2001:67c:4e8::/48"],
  "private-ip": ["10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "fc00::/7"],
};

let previewLogs: LogEntry[] = [
  { time: "15:10:01", level: "info", message: "启动 Mihomo 内核 v1.19.34 (amd64)" },
  { time: "15:10:01", level: "info", message: "HTTP/SOCKS5 mixed inbound listening at 127.0.0.1:7897" },
  { time: "15:10:02", level: "info", message: "Rule match: DOMAIN-SUFFIX cloudonward.net -> DIRECT" },
  { time: "15:10:05", level: "info", message: "Health check ok: Auto 自动测速 -> HK-01 香港专线 (24ms)" },
];

export const api = {
  async getAppState(): Promise<AppStateSnapshot> {
    if (isTauri()) return invoke("get_app_state");
    if (isOpenWrt()) return owrtFetch<AppStateSnapshot>("/api/state");
    return structuredClone(previewState);
  },
  async startCore(): Promise<AppStateSnapshot> {
    if (isTauri()) return invoke("start_core");
    if (isOpenWrt()) return owrtFetch<AppStateSnapshot>("/api/core/start", { method: "POST" });
    previewState.core.running = true;
    return structuredClone(previewState);
  },
  async restartCore(): Promise<AppStateSnapshot> {
    if (isTauri()) return invoke("restart_core");
    if (isOpenWrt()) return owrtFetch<AppStateSnapshot>("/api/core/restart", { method: "POST" });
    return structuredClone(previewState);
  },
  async clearCache(): Promise<AppStateSnapshot> {
    if (isTauri()) return invoke("clear_cache");
    if (isOpenWrt()) return owrtFetch<AppStateSnapshot>("/api/core/clear-cache", { method: "POST" });
    previewConnections.connections = [];
    return structuredClone(previewState);
  },
  async openConfigDir(): Promise<void> {
    if (isTauri()) return invoke("open_config_dir");
  },
  async setMode(mode: ProxyMode): Promise<AppStateSnapshot> {
    if (isTauri()) return invoke("set_mode", { mode });
    if (isOpenWrt()) {
      return owrtFetch<AppStateSnapshot>("/api/mode", {
        method: "POST",
        body: JSON.stringify({ mode }),
      });
    }
    previewState.config.settings.mode = mode;
    return structuredClone(previewState);
  },
  async toggleSystemProxy(enable: boolean): Promise<AppStateSnapshot> {
    if (isTauri()) return invoke("toggle_system_proxy", { enable });
    if (isOpenWrt()) return this.getAppState();
    previewState.config.settings.systemProxy = enable;
    return structuredClone(previewState);
  },
  async toggleAutostart(enable: boolean): Promise<AppStateSnapshot> {
    if (isTauri()) return invoke("toggle_autostart", { enable });
    if (isOpenWrt()) return this.getAppState();
    previewState.config.settings.launchAtLogin = enable;
    return structuredClone(previewState);
  },
  async toggleTun(enable: boolean): Promise<AppStateSnapshot> {
    if (isTauri()) return invoke("toggle_tun", { enable });
    if (isOpenWrt()) {
      return owrtFetch<AppStateSnapshot>("/api/tun", {
        method: "POST",
        body: JSON.stringify({ enable }),
      });
    }
    previewState.config.settings.enableTun = enable;
    if (enable) {
      previewState.core.tunPermission.ready = true;
      previewState.core.tunPermission.message = "已授权，可直接开启 TUN";
    }
    return structuredClone(previewState);
  },
  async grantTunPermission(): Promise<AppStateSnapshot> {
    if (isTauri()) return invoke("grant_tun_permission");
    if (isOpenWrt()) return this.getAppState();
    previewState.core.tunPermission.ready = true;
    previewState.core.tunPermission.message = "已授权，可直接开启 TUN";
    return structuredClone(previewState);
  },
  async updateSettings(settings: AppSettings): Promise<AppStateSnapshot> {
    if (isTauri()) return invoke("update_settings", { settings });
    if (isOpenWrt()) {
      return owrtFetch<AppStateSnapshot>("/api/settings", {
        method: "POST",
        body: JSON.stringify(settings),
      });
    }
    previewState.config.settings = settings;
    return structuredClone(previewState);
  },
  async importUrlSubscription(url: string, name?: string): Promise<AppStateSnapshot> {
    if (isTauri()) return invoke("import_url_subscription", { url, name: name ?? null });
    if (isOpenWrt()) {
      return owrtFetch<AppStateSnapshot>("/api/subscriptions/import-url", {
        method: "POST",
        body: JSON.stringify({ url, name: name ?? null }),
      });
    }
    const id = `sub-${Date.now().toString(36)}`;
    previewState.config.subscriptions.push({
      id,
      name: name || new URL(url).hostname,
      kind: "http",
      url,
      role: "primary",
      enabled: true,
      interval: 86400,
      prefix: "",
      updatedAt: "刚刚",
    });
    return structuredClone(previewState);
  },
  async saveUploadedSubscription(params: {
    id: string;
    name: string;
    filename: string;
    content: string;
    role: "primary" | "backup";
    prefix: string;
    enableNow: boolean;
  }): Promise<AppStateSnapshot> {
    if (isTauri()) return invoke("save_uploaded_subscription", params);
    if (isOpenWrt()) {
      return owrtFetch<AppStateSnapshot>("/api/subscriptions/upload", {
        method: "POST",
        body: JSON.stringify(params),
      });
    }
    const id = params.id || `sub-${Date.now().toString(36)}`;
    previewState.config.subscriptions.push({
      id,
      name: params.name,
      kind: "file",
      url: params.filename,
      role: params.role,
      enabled: params.enableNow,
      interval: 86400,
      prefix: params.prefix,
      updatedAt: "刚刚",
    });
    return structuredClone(previewState);
  },
  async getSubscriptionYaml(id: string): Promise<SubscriptionYamlPayload> {
    if (isTauri()) return invoke("get_subscription_yaml", { id });
    if (isOpenWrt()) {
      return owrtFetch<SubscriptionYamlPayload>(
        `/api/subscriptions/${encodeURIComponent(id)}/yaml`
      );
    }
    const sub =
      previewState.config.subscriptions.find((s) => s.id === id) ||
      previewState.config.subscriptions[0];
    return {
      subscription: structuredClone(sub),
      filePath: `~/.config/kaze/runtime/providers/${id}.yaml`,
      content: SAMPLE_YAML,
      sizeBytes: SAMPLE_YAML.length,
    };
  },
  async saveSubscriptionYaml(params: {
    id: string;
    name: string;
    url: string;
    interval: number;
    yamlContent: string;
  }): Promise<AppStateSnapshot> {
    if (isTauri()) return invoke("save_subscription_yaml", params);
    if (isOpenWrt()) {
      return owrtFetch<AppStateSnapshot>(
        `/api/subscriptions/${encodeURIComponent(params.id)}/yaml`,
        {
          method: "PUT",
          body: JSON.stringify({
            name: params.name,
            url: params.url,
            interval: params.interval,
            yamlContent: params.yamlContent,
          }),
        }
      );
    }
    const target = previewState.config.subscriptions.find((s) => s.id === params.id);
    if (target) {
      target.name = params.name;
      if (target.kind === "http") target.url = params.url;
      target.interval = params.interval;
      target.updatedAt = "刚刚";
    }
    return structuredClone(previewState);
  },
  async activateSingleSubscription(id: string): Promise<AppStateSnapshot> {
    if (isTauri()) return invoke("activate_single_subscription", { id });
    if (isOpenWrt()) {
      return owrtFetch<AppStateSnapshot>(
        `/api/subscriptions/${encodeURIComponent(id)}/activate`,
        { method: "POST" }
      );
    }
    previewState.config.settings.activeSingleSubId = id;
    return structuredClone(previewState);
  },
  async inspectSubscriptionConfig(id: string): Promise<SubscriptionInspection> {
    if (isTauri()) return invoke("inspect_subscription_config", { id });
    if (isOpenWrt()) {
      return owrtFetch<SubscriptionInspection>(
        `/api/subscriptions/${encodeURIComponent(id)}/inspect`
      );
    }
    const name = previewState.config.subscriptions.find((s) => s.id === id)?.name || "订阅";
    return {
      groups: [
        { name: `${name} · 主选择`, groupType: "select", count: 16 },
        { name: `${name} · 自动测速`, groupType: "url-test", count: 16 },
      ],
      rules: [
        { ruleType: "DOMAIN-SUFFIX", payload: "google.com", target: `${name} · 主选择` },
        { ruleType: "GEOIP", payload: "CN", target: "DIRECT" },
        { ruleType: "MATCH", payload: "*", target: `${name} · 主选择` },
      ],
      totalRules: 3,
    };
  },
  async deleteSubscription(id: string): Promise<AppStateSnapshot> {
    if (isTauri()) return invoke("delete_subscription", { id });
    if (isOpenWrt()) {
      return owrtFetch<AppStateSnapshot>(
        `/api/subscriptions/${encodeURIComponent(id)}`,
        { method: "DELETE" }
      );
    }
    previewState.config.subscriptions = previewState.config.subscriptions.filter(
      (s) => s.id !== id
    );
    return structuredClone(previewState);
  },
  async toggleSubscription(id: string, enabled: boolean): Promise<AppStateSnapshot> {
    if (isTauri()) return invoke("toggle_subscription", { id, enabled });
    if (isOpenWrt()) {
      return owrtFetch<AppStateSnapshot>(
        `/api/subscriptions/${encodeURIComponent(id)}/toggle`,
        {
          method: "POST",
          body: JSON.stringify({ enabled }),
        }
      );
    }
    const target = previewState.config.subscriptions.find((s) => s.id === id);
    if (target) target.enabled = enabled;
    return structuredClone(previewState);
  },
  async refreshSubscription(id: string): Promise<AppStateSnapshot> {
    if (isTauri()) return invoke("refresh_subscription", { id });
    if (isOpenWrt()) {
      return owrtFetch<AppStateSnapshot>(
        `/api/subscriptions/${encodeURIComponent(id)}/refresh`,
        { method: "POST" }
      );
    }
    const target = previewState.config.subscriptions.find((s) => s.id === id);
    if (target) target.updatedAt = "刚刚";
    return structuredClone(previewState);
  },
  async refreshProviders(): Promise<number> {
    if (isTauri()) return invoke("refresh_providers");
    if (isOpenWrt()) {
      return owrtFetch<number>("/api/providers/refresh", { method: "POST" });
    }
    return previewState.config.subscriptions.filter((s) => s.enabled).length;
  },
  async saveProxyGroup(group: CustomProxyGroup): Promise<AppStateSnapshot> {
    if (isTauri()) return invoke("save_proxy_group", { group });
    if (isOpenWrt()) {
      return owrtFetch<AppStateSnapshot>("/api/proxy-groups/save", {
        method: "POST",
        body: JSON.stringify(group),
      });
    }
    const id = group.id || `grp-${Date.now().toString(36)}`;
    const cleanedNodes = Array.from(
      new Set((group.selectedNodes ?? []).map((n) => n.trim()).filter(Boolean))
    );
    const next: CustomProxyGroup = {
      ...group,
      id,
      name: group.name.trim(),
      selectedNodes: cleanedNodes,
      filter: cleanedNodes.length > 0 ? "" : group.filter,
    };
    const idx = previewState.config.proxyGroups.findIndex((g) => g.id === id);
    const oldName = idx >= 0 ? previewState.config.proxyGroups[idx].name : null;
    if (idx >= 0) previewState.config.proxyGroups[idx] = next;
    else previewState.config.proxyGroups.push(next);

    // Keep previewProxies.groups live-synced so newly created/edited groups render immediately
    const physicalPool = (
      previewProxies.allNodes && previewProxies.allNodes.length > 0
        ? previewProxies.allNodes
        : previewProxies.groups[0]?.nodes.filter(
            (n) =>
              n.nodeType !== "URLTest" &&
              n.nodeType !== "Fallback" &&
              n.nodeType !== "Direct" &&
              n.nodeType !== "Selector"
          ) || []
    );
    const groupTypeLabel =
      next.groupType === "url-test"
        ? "URLTest"
        : next.groupType === "fallback"
          ? "Fallback"
          : next.groupType === "load-balance"
            ? "LoadBalance"
            : "Selector";
    let matchedNodes = physicalPool;
    if (cleanedNodes.length > 0) {
      const selSet = new Set(cleanedNodes);
      matchedNodes = physicalPool.filter((n) => selSet.has(n.name));
    } else {
      if (next.subscriptionIds.length > 0) {
        const subSet = new Set(next.subscriptionIds);
        matchedNodes = matchedNodes.filter(
          (n) => n.subscriptionId && subSet.has(n.subscriptionId)
        );
      }
      if (next.filter.trim()) {
        try {
          const pat = next.filter.trim().replace(/^\(\?i\)/, "");
          const re = new RegExp(pat, "i");
          matchedNodes = matchedNodes.filter((n) => re.test(n.name));
        } catch {
          // ignore invalid regex in preview
        }
      }
    }
    const liveGroup = {
      name: next.name,
      groupType: groupTypeLabel,
      now: matchedNodes[0]?.name ?? null,
      nodes: matchedNodes.map((n) => ({ ...n })),
    };
    const liveIdx = previewProxies.groups.findIndex(
      (g) => g.name === (oldName ?? next.name)
    );
    if (liveIdx >= 0) previewProxies.groups[liveIdx] = liveGroup;
    else previewProxies.groups.push(liveGroup);

    return structuredClone(previewState);
  },
  async deleteProxyGroup(id: string): Promise<AppStateSnapshot> {
    if (isTauri()) return invoke("delete_proxy_group", { id });
    if (isOpenWrt()) {
      return owrtFetch<AppStateSnapshot>(
        `/api/proxy-groups/${encodeURIComponent(id)}`,
        { method: "DELETE" }
      );
    }
    const removed = previewState.config.proxyGroups.find((g) => g.id === id);
    previewState.config.proxyGroups = previewState.config.proxyGroups.filter(
      (g) => g.id !== id
    );
    if (removed) {
      previewProxies.groups = previewProxies.groups.filter(
        (g) => g.name !== removed.name
      );
    }
    return structuredClone(previewState);
  },
  async reorderProxyGroups(ids: string[]): Promise<AppStateSnapshot> {
    if (isTauri()) return invoke("reorder_proxy_groups", { ids });
    if (isOpenWrt()) {
      return owrtFetch<AppStateSnapshot>("/api/proxy-groups/reorder", {
        method: "POST",
        body: JSON.stringify({ ids }),
      });
    }
    const map = new Map(previewState.config.proxyGroups.map((g) => [g.id, g]));
    const next: CustomProxyGroup[] = [];
    for (const id of ids) {
      const found = map.get(id);
      if (found) {
        next.push(found);
        map.delete(id);
      }
    }
    for (const rest of map.values()) next.push(rest);
    previewState.config.proxyGroups = next;
    const orderNames = next.map((g) => g.name);
    previewProxies.groups.sort((a, b) => {
      const ia = orderNames.indexOf(a.name);
      const ib = orderNames.indexOf(b.name);
      return (ia === -1 ? 999 : ia) - (ib === -1 ? 999 : ib);
    });
    return structuredClone(previewState);
  },
  async reorderSingleSubGroups(
    subId: string,
    names: string[]
  ): Promise<AppStateSnapshot> {
    if (isTauri()) return invoke("reorder_single_sub_groups", { subId, names });
    if (isOpenWrt()) {
      return owrtFetch<AppStateSnapshot>("/api/proxy-groups/reorder-single", {
        method: "POST",
        body: JSON.stringify({ subId, names }),
      });
    }
    previewState.config.settings.singleSubGroupOrders = {
      ...(previewState.config.settings.singleSubGroupOrders || {}),
      [subId]: names,
    };
    previewProxies.groups.sort((a, b) => {
      const ia = names.indexOf(a.name);
      const ib = names.indexOf(b.name);
      return (ia === -1 ? 999 : ia) - (ib === -1 ? 999 : ib);
    });
    return structuredClone(previewState);
  },
  async applyBuiltinRuleset(): Promise<AppStateSnapshot> {
    if (isTauri()) return invoke("apply_builtin_ruleset");
    if (isOpenWrt()) {
      return owrtFetch<AppStateSnapshot>("/api/rules/apply-builtin", {
        method: "POST",
      });
    }
    return structuredClone(previewState);
  },
  async getRuleProviders(): Promise<RuleProviderItem[]> {
    if (isTauri()) return invoke("get_rule_providers");
    if (isOpenWrt()) return owrtFetch<RuleProviderItem[]>("/api/rule-providers");
    return structuredClone(previewRuleProviders);
  },
  async updateRuleProvider(name: string): Promise<RuleProviderItem[]> {
    if (isTauri()) return invoke("update_rule_provider", { name });
    if (isOpenWrt()) {
      return owrtFetch<RuleProviderItem[]>(
        `/api/rule-providers/${encodeURIComponent(name)}/update`,
        { method: "POST" }
      );
    }
    const target = previewRuleProviders.find((p) => p.name === name);
    if (target) target.updatedAt = "刚刚";
    return structuredClone(previewRuleProviders);
  },
  async queryRulesetEntries(
    name: string,
    query = "",
    offset = 0,
    limit = 100
  ): Promise<RuleSetEntriesPage> {
    if (isTauri()) {
      return invoke("query_ruleset_entries", { name, query, offset, limit });
    }
    if (isOpenWrt()) {
      throw new Error("OpenWrt 端为节省路由器内存，不提供内置规则集明细解码");
    }
    const meta = previewRuleProviders.find((p) => p.name === name);
    const behavior = meta?.behavior || "domain";
    const pool = PREVIEW_RULESET_SAMPLES[name] ?? [
      `+.${name}.com`,
      `api.${name}.com`,
      `cdn.${name}.net`,
    ];
    const q = query.trim().toLowerCase();
    const matched = q
      ? pool.filter((e) => e.toLowerCase().includes(q) || q.includes(e.replace(/^\+\./, "").toLowerCase()))
      : pool;
    return {
      name,
      behavior,
      totalCount: meta?.ruleCount ?? pool.length,
      matchedCount: matched.length,
      offset,
      limit,
      entries: matched.slice(offset, offset + limit),
      source: meta?.updatedAt ? "runtime" : "embedded",
      updatedAt: meta?.updatedAt ?? null,
    };
  },
  async searchAllRulesets(
    query: string,
    limitPerSet = 5
  ): Promise<RuleSetGlobalMatch[]> {
    if (isTauri()) {
      return invoke("search_all_rulesets", { query, limitPerSet });
    }
    if (isOpenWrt()) {
      return [];
    }
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const results: RuleSetGlobalMatch[] = [];
    for (const p of previewRuleProviders) {
      const pool = PREVIEW_RULESET_SAMPLES[p.name] ?? [];
      const hits = pool.filter(
        (e) =>
          e.toLowerCase().includes(q) ||
          (p.behavior === "domain" &&
            q.endsWith(e.replace(/^\+\./, "").toLowerCase())) ||
          (p.behavior === "ipcidr" && q.startsWith(e.split(".")[0] + "."))
      );
      if (hits.length > 0) {
        const bound = previewState.config.rules.find(
          (r) => r.ruleType === "RULE-SET" && r.payload === p.name
        );
        results.push({
          name: p.name,
          behavior: p.behavior,
          totalCount: p.ruleCount,
          matchedCount: hits.length,
          sampleEntries: hits.slice(0, limitPerSet),
          action: bound?.action ?? null,
          enabled: bound?.enabled ?? false,
        });
      }
    }
    return results;
  },
  async saveRule(rule: CustomRule): Promise<AppStateSnapshot> {
    if (isTauri()) return invoke("save_rule", { rule });
    if (isOpenWrt()) {
      return owrtFetch<AppStateSnapshot>("/api/rules/save", {
        method: "POST",
        body: JSON.stringify(rule),
      });
    }
    const id = rule.id || `rule-${Date.now().toString(36)}`;
    const next = { ...rule, id };
    const idx = previewState.config.rules.findIndex((r) => r.id === id);
    if (idx >= 0) previewState.config.rules[idx] = next;
    else previewState.config.rules.unshift(next);
    return structuredClone(previewState);
  },
  async toggleRule(id: string, enabled: boolean): Promise<AppStateSnapshot> {
    if (isTauri()) return invoke("toggle_rule", { id, enabled });
    if (isOpenWrt()) {
      return owrtFetch<AppStateSnapshot>(
        `/api/rules/${encodeURIComponent(id)}/toggle`,
        {
          method: "POST",
          body: JSON.stringify({ enabled }),
        }
      );
    }
    const r = previewState.config.rules.find((x) => x.id === id);
    if (r) r.enabled = enabled;
    return structuredClone(previewState);
  },
  async deleteRule(id: string): Promise<AppStateSnapshot> {
    if (isTauri()) return invoke("delete_rule", { id });
    if (isOpenWrt()) {
      return owrtFetch<AppStateSnapshot>(
        `/api/rules/${encodeURIComponent(id)}`,
        { method: "DELETE" }
      );
    }
    previewState.config.rules = previewState.config.rules.filter((x) => x.id !== id);
    return structuredClone(previewState);
  },
  async getLanDevices(): Promise<LanDeviceItem[]> {
    if (isOpenWrt()) {
      return owrtFetch<LanDeviceItem[]>("/api/lan-devices");
    }
    const policies = previewState.config.devicePolicies ?? [];
    const base: LanDeviceItem[] = [
      {
        ip: "192.168.1.50",
        mac: "aa:bb:cc:11:22:50",
        hostname: "Apple-TV",
        remark: "客厅电视",
        online: true,
        activeConnections: 6,
        downloadBytes: 42_500_000,
        uploadBytes: 1_800_000,
        policyId: null,
        action: "FOLLOW",
        enabled: false,
        manual: false,
      },
      {
        ip: "192.168.1.60",
        mac: "aa:bb:cc:11:22:60",
        hostname: "Synology-NAS",
        remark: "群晖 NAS",
        online: true,
        activeConnections: 14,
        downloadBytes: 512_000_000,
        uploadBytes: 128_000_000,
        policyId: null,
        action: "FOLLOW",
        enabled: false,
        manual: false,
      },
    ];
    for (const dev of base) {
      const p = policies.find((x) => x.ip === dev.ip);
      if (p) {
        dev.policyId = p.id;
        dev.remark = p.name || dev.remark;
        dev.action = p.enabled ? p.action : "FOLLOW";
        dev.enabled = p.enabled;
      }
    }
    for (const p of policies) {
      if (!base.some((d) => d.ip === p.ip)) {
        base.push({
          ip: p.ip,
          mac: p.mac,
          hostname: "",
          remark: p.name,
          online: false,
          activeConnections: 0,
          downloadBytes: 0,
          uploadBytes: 0,
          policyId: p.id,
          action: p.enabled ? p.action : "FOLLOW",
          enabled: p.enabled,
          manual: true,
        });
      }
    }
    return base;
  },
  async saveDevicePolicy(policy: DevicePolicy): Promise<AppStateSnapshot> {
    if (isOpenWrt()) {
      return owrtFetch<AppStateSnapshot>("/api/device-policies", {
        method: "POST",
        body: JSON.stringify(policy),
      });
    }
    const list = [...(previewState.config.devicePolicies ?? [])];
    const isFollow = !policy.action || policy.action === "FOLLOW";
    const idx = list.findIndex((x) => (policy.id && x.id === policy.id) || x.ip === policy.ip);
    if (isFollow && !policy.name.trim()) {
      if (idx >= 0) list.splice(idx, 1);
    } else if (idx >= 0) {
      list[idx] = { ...policy, id: list[idx].id, enabled: !isFollow };
    } else {
      list.unshift({
        ...policy,
        id: policy.id || `dev-${Date.now().toString(36)}`,
        enabled: !isFollow,
      });
    }
    previewState.config.devicePolicies = list;
    return structuredClone(previewState);
  },
  async deleteDevicePolicy(id: string): Promise<AppStateSnapshot> {
    if (isOpenWrt()) {
      return owrtFetch<AppStateSnapshot>(
        `/api/device-policies/${encodeURIComponent(id)}`,
        { method: "DELETE" }
      );
    }
    previewState.config.devicePolicies = (previewState.config.devicePolicies ?? []).filter(
      (x) => x.id !== id
    );
    return structuredClone(previewState);
  },
  async getProxies(): Promise<ProxiesOverview> {
    if (isTauri()) return invoke("get_proxies");
    if (isOpenWrt()) return owrtFetch<ProxiesOverview>("/api/proxies");
    const cloned = structuredClone(previewProxies);
    if (!cloned.allNodes || cloned.allNodes.length === 0) {
      const seen = new Set<string>();
      const list = [];
      for (const n of cloned.groups[0]?.nodes ?? []) {
        if (
          n.nodeType !== "URLTest" &&
          n.nodeType !== "Fallback" &&
          n.nodeType !== "Direct" &&
          n.nodeType !== "Selector" &&
          !seen.has(n.name)
        ) {
          seen.add(n.name);
          list.push(n);
        }
      }
      cloned.allNodes = list;
    }
    return cloned;
  },
  async selectProxy(group: string, name: string): Promise<void> {
    if (isTauri()) return invoke("select_proxy", { group, name });
    if (isOpenWrt()) {
      await owrtFetch("/api/proxies/select", {
        method: "POST",
        body: JSON.stringify({ group, name }),
      });
      return;
    }
    const g = previewProxies.groups.find((x) => x.name === group);
    if (g) g.now = name;
  },
  async testGroupDelay(group: string): Promise<Record<string, number>> {
    if (isTauri()) return invoke("test_group_delay", { group });
    if (isOpenWrt()) {
      return owrtFetch<Record<string, number>>("/api/proxies/test-group", {
        method: "POST",
        body: JSON.stringify({ group }),
      });
    }
    const out: Record<string, number> = {};
    const g = previewProxies.groups.find((x) => x.name === group);
    g?.nodes.forEach((n) => {
      if (n.nodeType !== "Direct") {
        const d = Math.floor(20 + Math.random() * 115);
        n.delay = d;
        out[n.name] = d;
      }
    });
    return out;
  },
  async testProxyDelay(name: string): Promise<number | null> {
    if (isTauri()) return invoke("test_proxy_delay", { name });
    if (isOpenWrt()) {
      return owrtFetch<number | null>("/api/proxies/test-node", {
        method: "POST",
        body: JSON.stringify({ name }),
      });
    }
    const waitMs = 120 + Math.floor(Math.random() * 580);
    await new Promise((resolve) => window.setTimeout(resolve, waitMs));
    const d = Math.random() < 0.08 ? null : Math.floor(22 + Math.random() * 145);
    for (const g of previewProxies.groups) {
      for (const n of g.nodes) {
        if (n.name === name) {
          n.delay = d;
          n.alive = d !== null;
        }
      }
    }
    return d;
  },
  async getTraffic(): Promise<TrafficSnapshot> {
    if (isTauri()) return invoke("get_traffic");
    if (isOpenWrt()) return owrtFetch<TrafficSnapshot>("/api/traffic");
    return {
      up: Math.floor(220_000 + Math.random() * 1_400_000),
      down: Math.floor(3_400_000 + Math.random() * 12_000_000),
    };
  },
  async getConnections(): Promise<ConnectionsSnapshot> {
    if (isTauri()) return invoke("get_connections");
    if (isOpenWrt()) return owrtFetch<ConnectionsSnapshot>("/api/connections");
    previewConnections.downloadTotal += Math.floor(140_000 + Math.random() * 480_000);
    previewConnections.uploadTotal += Math.floor(18_000 + Math.random() * 64_000);
    return structuredClone(previewConnections);
  },
  async getSystemProcesses(): Promise<SystemAppProcess[]> {
    if (isTauri()) return invoke("get_system_processes");
    if (isOpenWrt()) return [];
    return structuredClone(previewSystemProcesses);
  },
  async closeConnection(id: string): Promise<void> {
    if (isTauri()) return invoke("close_connection", { id });
    if (isOpenWrt()) {
      await owrtFetch(`/api/connections/${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      return;
    }
    previewConnections.connections = previewConnections.connections.filter(
      (c) => c.id !== id
    );
  },
  async closeAllConnections(): Promise<void> {
    if (isTauri()) return invoke("close_all_connections");
    if (isOpenWrt()) {
      await owrtFetch("/api/connections", { method: "DELETE" });
      return;
    }
    previewConnections.connections = [];
  },
  async getLogs(): Promise<LogEntry[]> {
    if (isTauri()) return invoke("get_logs");
    if (isOpenWrt()) return owrtFetch<LogEntry[]>("/api/logs");
    return structuredClone(previewLogs);
  },
  async clearLogs(): Promise<void> {
    if (isTauri()) return invoke("clear_logs");
    if (isOpenWrt()) {
      await owrtFetch("/api/logs", { method: "DELETE" });
      return;
    }
    previewLogs = [];
  },
  async getRouterLogs(scope: "mio" | "all" = "mio"): Promise<RouterDiagnosticsLog> {
    if (isOpenWrt()) {
      return owrtFetch<RouterDiagnosticsLog>(
        `/api/router-logs?scope=${encodeURIComponent(scope)}`
      );
    }
    return {
      systemLogs: [
        {
          time: "13:25:05",
          level: "info",
          message: "daemon.info kaze-openwrt: Mio OpenWrt Web UI listening on http://0.0.0.0:9098",
        },
        {
          time: "13:25:06",
          level: "info",
          message: "OpenWrt 透明代理已启用：fw4 放行 kaze-tun 转发 + 局域网 DNS 53→:1053",
        },
      ],
      memTotalKb: 1048576,
      memAvailableKb: 642048,
      swapTotalKb: 332796,
      swapFreeKb: 320000,
      tunIfaceUp: true,
      fw4RulesInstalled: true,
      dnsPort: 1053,
      conflicts: [],
      conflictHint: null,
    };
  },
  async getGeneratedYaml(): Promise<string> {
    if (isTauri()) return invoke("get_generated_yaml");
    if (isOpenWrt()) {
      const res = await owrtFetch<{ yaml: string }>("/api/generated-yaml");
      return res.yaml;
    }
    return SAMPLE_YAML;
  },
  async checkAppUpdate(): Promise<AppUpdateInfo> {
    if (isTauri()) return invoke("check_app_update");
    if (isOpenWrt()) return owrtFetch<AppUpdateInfo>("/api/updates/app");
    return {
      currentVersion: "1.1.2",
      latestVersion: "1.1.2",
      hasUpdate: false,
      releaseName: "Mio v1.1.2",
      releaseNotes: [
        "### 界面质感、动效与世界地图全面升级",
        "- **全站去描边极简重构**：移除全站 300 余处生硬边框，升级 6 套主题色阶浮起层次，顶栏精简为当前页标题，左下角升级为独立内核状态卡并展示 Mio 应用版本号。",
        "- **设置页五分类 Tab 重排**：拆分为「常规与外观 / 代理与入口 / 虚拟网卡 / 高级与调试 / 更新与维护」，彻底告别长列表拥挤与多层叠框。",
        "- **全站 Q 弹物理动效与 Tab 滑动胶囊**：侧边栏、分段 Tab 与 LuCI 顶栏均具备平滑弹簧位移动效，开关支持果冻弹性拉伸。",
        "- **高端世界地图拓扑雷达**：新增 6 套主题制图材质、本机大圆航线弧光与流光脉冲、毛玻璃「全球/亚太/欧洲/美洲」弹性缩放、四角毛玻璃遥测 HUD 与智能防遮挡浮卡。",
        "- **OpenWrt LuCI 右侧自动铺满与一键网页全屏**：自适应填满右侧视口高度与宽度，支持无刷新跨端口网页全屏（含 Esc 退出）。",
      ].join("\n"),
      publishedAt: new Date().toISOString(),
      htmlUrl: "https://github.com/zhiyang66/mio/releases",
      assetName: "Mio_1.1.2_amd64.deb",
      assetSize: 26_800_000,
      downloadUrl:
        "https://github.com/zhiyang66/mio/releases/download/v1.1.2/Mio_1.1.2_amd64.deb",
      repoUrl: "https://github.com/zhiyang66/mio",
      message: "当前已是最新版本 v1.1.2",
    };
  },
  async downloadAppUpdate(
    downloadUrl: string,
    assetName: string
  ): Promise<DownloadedUpdateResult> {
    if (isTauri()) return invoke("download_app_update", { downloadUrl, assetName });
    if (isOpenWrt()) {
      window.open(downloadUrl, "_blank", "noopener,noreferrer");
      return { filePath: assetName, sizeBytes: 0 };
    }
    await new Promise((r) => window.setTimeout(r, 600));
    return { filePath: `~/Downloads/${assetName}`, sizeBytes: 26_800_000 };
  },
  async installAppUpdate(filePath: string): Promise<string> {
    if (isTauri()) return invoke("install_app_update", { filePath });
    await new Promise((r) => window.setTimeout(r, 600));
    return `预览模式模拟自动安装：${filePath}`;
  },
  async checkCoreUpdate(): Promise<CoreUpdateInfo> {
    if (isTauri()) return invoke("check_core_update");
    if (isOpenWrt()) return owrtFetch<CoreUpdateInfo>("/api/updates/core");
    return {
      currentVersion: "v1.19.34",
      latestVersion: "v1.19.34",
      hasUpdate: false,
      publishedAt: new Date().toISOString(),
      htmlUrl: "https://github.com/MetaCubeX/mihomo/releases/latest",
      assetName: "mihomo-linux-amd64-v2-v1.19.34.gz",
      assetSize: 16_800_000,
      downloadUrl: "https://github.com/MetaCubeX/mihomo/releases/latest",
      target: "linux-amd64",
      message: "当前 Mihomo 内核 v1.19.34 已是最新版本",
    };
  },
  async upgradeMihomoCore(): Promise<CoreUpgradeResult> {
    if (isTauri()) return invoke("upgrade_mihomo_core");
    if (isOpenWrt()) {
      return owrtFetch<CoreUpgradeResult>("/api/updates/core/upgrade", {
        method: "POST",
      });
    }
    await new Promise((r) => window.setTimeout(r, 900));
    return {
      snapshot: structuredClone(previewState),
      newVersion: previewState.core.version || "v1.19.34",
      tunNeedsRegrant: false,
    };
  },
  async openExternalUrl(url: string): Promise<void> {
    if (isTauri()) return invoke("open_external_url", { url });
    window.open(url, "_blank", "noopener,noreferrer");
  },
  async openDownloadedFolder(filePath: string): Promise<void> {
    if (isTauri()) return invoke("open_downloaded_folder", { filePath });
  },
};

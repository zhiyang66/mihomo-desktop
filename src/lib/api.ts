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
  DownloadedUpdateResult,
  LogEntry,
  ProxiesOverview,
  ProxyMode,
  RuleProviderItem,
  SubscriptionInspection,
  SubscriptionYamlPayload,
  TrafficSnapshot,
} from "../types";

export const isTauri = (): boolean =>
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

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
        name: "OpenAI / AI 服务",
        groupType: "select",
        testUrl: "https://www.gstatic.com/generate_204",
        interval: 300,
        subscriptionIds: [],
        filter: "(?i)日本|新加坡|美国|JP|SG|US",
        comment: "美国 / 日本 / 新加坡原生节点",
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
        action: "OpenAI / AI 服务",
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
    ],
  },
  core: {
    running: true,
    version: "v1.19.34",
    appVersion: "1.0.0",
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
  groups: [
    {
      name: "Proxy 节点选择",
      groupType: "Selector",
      now: "HK-01 香港专线",
      nodes: [
        { name: "Auto 自动测速", nodeType: "URLTest", delay: 24, alive: true },
        { name: "自动容灾", nodeType: "Fallback", delay: 24, alive: true },
        { name: "[主订阅 Sub_01] HK-01 香港专线", nodeType: "Shadowsocks", delay: 24, alive: true, subscriptionId: "sub-01", subscriptionName: "主订阅 Sub_01" },
        { name: "[主订阅 Sub_01] HK-02 香港 CN2", nodeType: "Trojan", delay: 32, alive: true, subscriptionId: "sub-01", subscriptionName: "主订阅 Sub_01" },
        { name: "[主订阅 Sub_01] SG-01 新加坡专线", nodeType: "Shadowsocks", delay: 45, alive: true, subscriptionId: "sub-01", subscriptionName: "主订阅 Sub_01" },
        { name: "[主订阅 Sub_01] SG-02 新加坡 CN2", nodeType: "Trojan", delay: 51, alive: true, subscriptionId: "sub-01", subscriptionName: "主订阅 Sub_01" },
        { name: "[主订阅 Sub_01] JP-01 东京高速", nodeType: "VMess", delay: 62, alive: true, subscriptionId: "sub-01", subscriptionName: "主订阅 Sub_01" },
        { name: "[主订阅 Sub_01] JP-02 大阪原生", nodeType: "Trojan", delay: 68, alive: true, subscriptionId: "sub-01", subscriptionName: "主订阅 Sub_01" },
        { name: "[备用机场 Backup_HK] TW-01 台北 Hinet", nodeType: "Trojan", delay: 41, alive: true, subscriptionId: "sub-02", subscriptionName: "备用机场 Backup_HK" },
        { name: "[备用机场 Backup_HK] US-01 洛杉矶", nodeType: "VLESS", delay: 118, alive: true, subscriptionId: "sub-02", subscriptionName: "备用机场 Backup_HK" },
        { name: "[备用机场 Backup_HK] HK-BGP 01", nodeType: "Hysteria2", delay: 49, alive: true, subscriptionId: "sub-02", subscriptionName: "备用机场 Backup_HK" },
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
      name: "OpenAI / AI 服务",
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
      rule: "DomainSuffix",
      rulePayload: "github.com",
      chains: ["Proxy 节点选择", "HK-01 香港专线"],
      upload: 184_500,
      download: 48_200_000,
      start: new Date(Date.now() - 134_000).toISOString(),
    },
    {
      id: "c-3",
      host: "api.openai.com",
      dstPort: "443",
      network: "TCP",
      connType: "HTTPS",
      process: "Code Helper",
      rule: "DomainSuffix",
      rulePayload: "openai.com",
      chains: ["OpenAI / AI 服务", "JP-01 东京高速"],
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
      process: "Google Chrome",
      rule: "Match",
      rulePayload: "",
      chains: ["Proxy 节点选择", "HK-01 香港专线"],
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

let previewRuleProviders: RuleProviderItem[] = [
  {
    name: "geosite-cn",
    behavior: "domain",
    ruleCount: 1240,
    updatedAt: "2 小时前",
    vehicleType: "HTTP",
  },
  {
    name: "geoip-cn",
    behavior: "ipcidr",
    ruleCount: 428,
    updatedAt: "2 小时前",
    vehicleType: "HTTP",
  },
  {
    name: "reject-ads",
    behavior: "domain",
    ruleCount: 174,
    updatedAt: "1 天前",
    vehicleType: "HTTP",
  },
];

let previewLogs: LogEntry[] = [
  { time: "15:10:01", level: "info", message: "启动 Mihomo 内核 v1.19.34 (amd64)" },
  { time: "15:10:01", level: "info", message: "HTTP/SOCKS5 mixed inbound listening at 127.0.0.1:7897" },
  { time: "15:10:02", level: "info", message: "Rule match: DOMAIN-SUFFIX cloudonward.net -> DIRECT" },
  { time: "15:10:05", level: "info", message: "Health check ok: Auto 自动测速 -> HK-01 香港专线 (24ms)" },
];

export const api = {
  async getAppState(): Promise<AppStateSnapshot> {
    if (!isTauri()) return structuredClone(previewState);
    return invoke("get_app_state");
  },
  async startCore(): Promise<AppStateSnapshot> {
    if (!isTauri()) {
      previewState.core.running = true;
      return structuredClone(previewState);
    }
    return invoke("start_core");
  },
  async restartCore(): Promise<AppStateSnapshot> {
    if (!isTauri()) return structuredClone(previewState);
    return invoke("restart_core");
  },
  async clearCache(): Promise<AppStateSnapshot> {
    if (!isTauri()) {
      previewConnections.connections = [];
      return structuredClone(previewState);
    }
    return invoke("clear_cache");
  },
  async openConfigDir(): Promise<void> {
    if (!isTauri()) return;
    return invoke("open_config_dir");
  },
  async setMode(mode: ProxyMode): Promise<AppStateSnapshot> {
    if (!isTauri()) {
      previewState.config.settings.mode = mode;
      return structuredClone(previewState);
    }
    return invoke("set_mode", { mode });
  },
  async toggleSystemProxy(enable: boolean): Promise<AppStateSnapshot> {
    if (!isTauri()) {
      previewState.config.settings.systemProxy = enable;
      return structuredClone(previewState);
    }
    return invoke("toggle_system_proxy", { enable });
  },
  async toggleAutostart(enable: boolean): Promise<AppStateSnapshot> {
    if (!isTauri()) {
      previewState.config.settings.launchAtLogin = enable;
      return structuredClone(previewState);
    }
    return invoke("toggle_autostart", { enable });
  },
  async toggleTun(enable: boolean): Promise<AppStateSnapshot> {
    if (!isTauri()) {
      previewState.config.settings.enableTun = enable;
      if (enable) {
        previewState.core.tunPermission.ready = true;
        previewState.core.tunPermission.message = "已授权，可直接开启 TUN";
      }
      return structuredClone(previewState);
    }
    return invoke("toggle_tun", { enable });
  },
  async grantTunPermission(): Promise<AppStateSnapshot> {
    if (!isTauri()) {
      previewState.core.tunPermission.ready = true;
      previewState.core.tunPermission.message = "已授权，可直接开启 TUN";
      return structuredClone(previewState);
    }
    return invoke("grant_tun_permission");
  },
  async updateSettings(settings: AppSettings): Promise<AppStateSnapshot> {
    if (!isTauri()) {
      previewState.config.settings = settings;
      return structuredClone(previewState);
    }
    return invoke("update_settings", { settings });
  },
  async importUrlSubscription(url: string, name?: string): Promise<AppStateSnapshot> {
    if (!isTauri()) {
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
    }
    return invoke("import_url_subscription", { url, name: name ?? null });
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
    if (!isTauri()) {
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
    }
    return invoke("save_uploaded_subscription", params);
  },
  async getSubscriptionYaml(id: string): Promise<SubscriptionYamlPayload> {
    if (!isTauri()) {
      const sub =
        previewState.config.subscriptions.find((s) => s.id === id) ||
        previewState.config.subscriptions[0];
      return {
        subscription: structuredClone(sub),
        filePath: `~/.config/kaze/runtime/providers/${id}.yaml`,
        content: SAMPLE_YAML,
        sizeBytes: SAMPLE_YAML.length,
      };
    }
    return invoke("get_subscription_yaml", { id });
  },
  async saveSubscriptionYaml(params: {
    id: string;
    name: string;
    url: string;
    interval: number;
    yamlContent: string;
  }): Promise<AppStateSnapshot> {
    if (!isTauri()) {
      const target = previewState.config.subscriptions.find((s) => s.id === params.id);
      if (target) {
        target.name = params.name;
        if (target.kind === "http") target.url = params.url;
        target.interval = params.interval;
        target.updatedAt = "刚刚";
      }
      return structuredClone(previewState);
    }
    return invoke("save_subscription_yaml", params);
  },
  async activateSingleSubscription(id: string): Promise<AppStateSnapshot> {
    if (!isTauri()) {
      previewState.config.settings.activeSingleSubId = id;
      return structuredClone(previewState);
    }
    return invoke("activate_single_subscription", { id });
  },
  async inspectSubscriptionConfig(id: string): Promise<SubscriptionInspection> {
    if (!isTauri()) {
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
    }
    return invoke("inspect_subscription_config", { id });
  },
  async deleteSubscription(id: string): Promise<AppStateSnapshot> {
    if (!isTauri()) {
      previewState.config.subscriptions = previewState.config.subscriptions.filter((s) => s.id !== id);
      return structuredClone(previewState);
    }
    return invoke("delete_subscription", { id });
  },
  async toggleSubscription(id: string, enabled: boolean): Promise<AppStateSnapshot> {
    if (!isTauri()) {
      const target = previewState.config.subscriptions.find((s) => s.id === id);
      if (target) target.enabled = enabled;
      return structuredClone(previewState);
    }
    return invoke("toggle_subscription", { id, enabled });
  },
  async refreshSubscription(id: string): Promise<AppStateSnapshot> {
    if (!isTauri()) {
      const target = previewState.config.subscriptions.find((s) => s.id === id);
      if (target) target.updatedAt = "刚刚";
      return structuredClone(previewState);
    }
    return invoke("refresh_subscription", { id });
  },
  async refreshProviders(): Promise<number> {
    if (!isTauri()) return previewState.config.subscriptions.filter((s) => s.enabled).length;
    return invoke("refresh_providers");
  },
  async saveProxyGroup(group: CustomProxyGroup): Promise<AppStateSnapshot> {
    if (!isTauri()) {
      const id = group.id || `grp-${Date.now().toString(36)}`;
      const next = { ...group, id };
      const idx = previewState.config.proxyGroups.findIndex((g) => g.id === id);
      if (idx >= 0) previewState.config.proxyGroups[idx] = next;
      else previewState.config.proxyGroups.push(next);
      return structuredClone(previewState);
    }
    return invoke("save_proxy_group", { group });
  },
  async deleteProxyGroup(id: string): Promise<AppStateSnapshot> {
    if (!isTauri()) {
      previewState.config.proxyGroups = previewState.config.proxyGroups.filter((g) => g.id !== id);
      return structuredClone(previewState);
    }
    return invoke("delete_proxy_group", { id });
  },
  async reorderProxyGroups(ids: string[]): Promise<AppStateSnapshot> {
    if (!isTauri()) {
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
    }
    return invoke("reorder_proxy_groups", { ids });
  },
  async reorderSingleSubGroups(
    subId: string,
    names: string[]
  ): Promise<AppStateSnapshot> {
    if (!isTauri()) {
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
    }
    return invoke("reorder_single_sub_groups", { subId, names });
  },
  async applyBuiltinRuleset(): Promise<AppStateSnapshot> {
    if (!isTauri()) return structuredClone(previewState);
    return invoke("apply_builtin_ruleset");
  },
  async getRuleProviders(): Promise<RuleProviderItem[]> {
    if (!isTauri()) return structuredClone(previewRuleProviders);
    return invoke("get_rule_providers");
  },
  async updateRuleProvider(name: string): Promise<RuleProviderItem[]> {
    if (!isTauri()) {
      const target = previewRuleProviders.find((p) => p.name === name);
      if (target) target.updatedAt = "刚刚";
      return structuredClone(previewRuleProviders);
    }
    return invoke("update_rule_provider", { name });
  },
  async saveRule(rule: CustomRule): Promise<AppStateSnapshot> {
    if (!isTauri()) {
      const id = rule.id || `rule-${Date.now().toString(36)}`;
      const next = { ...rule, id };
      const idx = previewState.config.rules.findIndex((r) => r.id === id);
      if (idx >= 0) previewState.config.rules[idx] = next;
      else previewState.config.rules.unshift(next);
      return structuredClone(previewState);
    }
    return invoke("save_rule", { rule });
  },
  async toggleRule(id: string, enabled: boolean): Promise<AppStateSnapshot> {
    if (!isTauri()) {
      const r = previewState.config.rules.find((x) => x.id === id);
      if (r) r.enabled = enabled;
      return structuredClone(previewState);
    }
    return invoke("toggle_rule", { id, enabled });
  },
  async deleteRule(id: string): Promise<AppStateSnapshot> {
    if (!isTauri()) {
      previewState.config.rules = previewState.config.rules.filter((x) => x.id !== id);
      return structuredClone(previewState);
    }
    return invoke("delete_rule", { id });
  },
  async getProxies(): Promise<ProxiesOverview> {
    if (!isTauri()) return structuredClone(previewProxies);
    return invoke("get_proxies");
  },
  async selectProxy(group: string, name: string): Promise<void> {
    if (!isTauri()) {
      const g = previewProxies.groups.find((x) => x.name === group);
      if (g) g.now = name;
      return;
    }
    return invoke("select_proxy", { group, name });
  },
  async testGroupDelay(group: string): Promise<Record<string, number>> {
    if (!isTauri()) {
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
    }
    return invoke("test_group_delay", { group });
  },
  async testProxyDelay(name: string): Promise<number | null> {
    if (!isTauri()) {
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
    }
    return invoke("test_proxy_delay", { name });
  },
  async getTraffic(): Promise<TrafficSnapshot> {
    if (!isTauri()) {
      return {
        up: Math.floor(220_000 + Math.random() * 1_400_000),
        down: Math.floor(3_400_000 + Math.random() * 12_000_000),
      };
    }
    return invoke("get_traffic");
  },
  async getConnections(): Promise<ConnectionsSnapshot> {
    if (!isTauri()) {
      previewConnections.downloadTotal += Math.floor(140_000 + Math.random() * 480_000);
      previewConnections.uploadTotal += Math.floor(18_000 + Math.random() * 64_000);
      return structuredClone(previewConnections);
    }
    return invoke("get_connections");
  },
  async closeConnection(id: string): Promise<void> {
    if (!isTauri()) {
      previewConnections.connections = previewConnections.connections.filter((c) => c.id !== id);
      return;
    }
    return invoke("close_connection", { id });
  },
  async closeAllConnections(): Promise<void> {
    if (!isTauri()) {
      previewConnections.connections = [];
      return;
    }
    return invoke("close_all_connections");
  },
  async getLogs(): Promise<LogEntry[]> {
    if (!isTauri()) return structuredClone(previewLogs);
    return invoke("get_logs");
  },
  async clearLogs(): Promise<void> {
    if (!isTauri()) {
      previewLogs = [];
      return;
    }
    return invoke("clear_logs");
  },
  async getGeneratedYaml(): Promise<string> {
    if (!isTauri()) return SAMPLE_YAML;
    return invoke("get_generated_yaml");
  },
  async checkAppUpdate(): Promise<AppUpdateInfo> {
    if (!isTauri()) {
      return {
        currentVersion: "1.0.0",
        latestVersion: "1.0.0",
        hasUpdate: false,
        releaseName: "Mihomo Meta Desktop v1.0.0",
        releaseNotes:
          "### v1.0.0 正式发布\n- 支持 Linux / macOS / Windows 跨平台桌面端与托盘双向同步\n- 内置 25 份 MetaCubeX 离线规则集与场景化地区过滤\n- 支持 10 并发流式逐节点测速、客户端更新检测与 Mihomo 内核在线升级",
        publishedAt: new Date().toISOString(),
        htmlUrl: "https://github.com/zhiyang66/mihomo-desktop/releases",
        assetName: "Mihomo_1.0.0_amd64.deb",
        assetSize: 26_800_000,
        downloadUrl: "https://github.com/zhiyang66/mihomo-desktop/releases/download/v1.0.0/Mihomo_1.0.0_amd64.deb",
        repoUrl: "https://github.com/zhiyang66/mihomo-desktop",
        message: "当前已是最新版本 v1.0.0",
      };
    }
    return invoke("check_app_update");
  },
  async downloadAppUpdate(
    downloadUrl: string,
    assetName: string
  ): Promise<DownloadedUpdateResult> {
    if (!isTauri()) {
      await new Promise((r) => window.setTimeout(r, 800));
      return { filePath: `~/Downloads/${assetName}`, sizeBytes: 14_200_000 };
    }
    return invoke("download_app_update", { downloadUrl, assetName });
  },
  async checkCoreUpdate(): Promise<CoreUpdateInfo> {
    if (!isTauri()) {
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
    }
    return invoke("check_core_update");
  },
  async upgradeMihomoCore(): Promise<CoreUpgradeResult> {
    if (!isTauri()) {
      await new Promise((r) => window.setTimeout(r, 900));
      return {
        snapshot: structuredClone(previewState),
        newVersion: previewState.core.version || "v1.19.34",
        tunNeedsRegrant: false,
      };
    }
    return invoke("upgrade_mihomo_core");
  },
  async openExternalUrl(url: string): Promise<void> {
    if (!isTauri()) {
      window.open(url, "_blank", "noopener,noreferrer");
      return;
    }
    return invoke("open_external_url", { url });
  },
  async openDownloadedFolder(filePath: string): Promise<void> {
    if (!isTauri()) return;
    return invoke("open_downloaded_folder", { filePath });
  },
};

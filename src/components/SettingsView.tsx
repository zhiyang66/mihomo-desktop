import { useEffect, useState } from "react";
import {
  ArrowRight,
  Check,
  Code2,
  Copy,
  Download,
  FolderOpen,
  Globe,
  Loader2,
  Palette,
  Plus,
  RefreshCw,
  RotateCcw,
  Shield,
  ShieldCheck,
  SlidersHorizontal,
  Terminal,
  X,
} from "lucide-react";
import { normalizeTheme, THEME_OPTIONS } from "../lib/themes";
import { formatCoreVersion } from "../lib/format";
import type {
  AppSettings,
  AppUpdateInfo,
  CoreStatus,
  CoreUpdateInfo,
  RuntimeMode,
  ThemeMode,
} from "../types";
import { HelpTip } from "./HelpTip";
import { SelectMenu } from "./SelectMenu";
import { SlidingTabs } from "./SlidingTabs";

interface SettingsViewProps {
  settings: AppSettings;
  core: CoreStatus;
  runtimeMode?: RuntimeMode;
  busyTun: boolean;
  busyAutostart: boolean;
  appUpdate: AppUpdateInfo | null;
  coreUpdate: CoreUpdateInfo | null;
  checkingAppUpdate: boolean;
  checkingCoreUpdate: boolean;
  upgradingCore: boolean;
  onUpdateSettings: (next: AppSettings) => void;
  onSelectTheme: (theme: ThemeMode) => void;
  onNotifyError: (msg: string) => void;
  onCopyText?: (text: string, label: string) => void;
  onToggleTun: (enable: boolean) => void;
  onToggleAutostart: (enable: boolean) => void;
  onGrantTun: () => void;
  onCheckAppUpdate: () => void;
  onOpenUpdateModal: () => void;
  onCheckCoreUpdate: () => void;
  onUpgradeCore: () => void;
  onOpenLogs: () => void;
  onOpenConfigDir: () => void;
  onInspectGeneratedYaml: () => void;
  onGoSubscriptions: () => void;
  onRequestRestartCore: () => void;
  onRequestClearCache: () => void;
}

type SettingsTab = "general" | "proxy" | "tun" | "advanced" | "updates";

const DEFAULT_BYPASS_DOMAINS = [
  "localhost",
  "127.0.0.0/8",
  "10.0.0.0/8",
  "172.16.0.0/12",
  "192.168.0.0/16",
  "*.local",
];

const TEST_URL_PRESETS = [
  { label: "Google 204", url: "https://www.gstatic.com/generate_204" },
  { label: "Cloudflare 204", url: "https://cp.cloudflare.com/generate_204" },
  { label: "GitHub 204", url: "https://github.com/favicon.ico" },
  { label: "Apple 连通", url: "http://captive.apple.com/hotspot-detect.html" },
];

export function SettingsView({
  settings,
  core,
  runtimeMode = "desktop",
  busyTun,
  busyAutostart,
  appUpdate,
  coreUpdate,
  checkingAppUpdate,
  checkingCoreUpdate,
  upgradingCore,
  onUpdateSettings,
  onSelectTheme,
  onNotifyError,
  onCopyText,
  onToggleTun,
  onToggleAutostart,
  onGrantTun,
  onCheckAppUpdate,
  onOpenUpdateModal,
  onCheckCoreUpdate,
  onUpgradeCore,
  onOpenLogs,
  onOpenConfigDir,
  onInspectGeneratedYaml,
  onGoSubscriptions,
  onRequestRestartCore,
  onRequestClearCache,
}: SettingsViewProps) {
  const isOpenWrt = runtimeMode === "openwrt";

  const [activeTab, setActiveTab] = useState<SettingsTab>("general");
  const [mixedPort, setMixedPort] = useState(String(settings.mixedPort));
  const [controllerPort, setControllerPort] = useState(String(settings.controllerPort));
  const [testUrlDraft, setTestUrlDraft] = useState(settings.testUrl);
  const [bypassInput, setBypassInput] = useState("");
  const [fakeIpInput, setFakeIpInput] = useState("");

  useEffect(() => {
    setMixedPort(String(settings.mixedPort));
  }, [settings.mixedPort]);

  useEffect(() => {
    setControllerPort(String(settings.controllerPort));
  }, [settings.controllerPort]);

  useEffect(() => {
    setTestUrlDraft(settings.testUrl);
  }, [settings.testUrl]);

  const commitMixedPort = () => {
    const num = Number(mixedPort);
    if (Number.isInteger(num) && num >= 1024 && num <= 65535) {
      if (num === settings.controllerPort) {
        onNotifyError("混合代理端口不能与外部控制端口冲突");
        setMixedPort(String(settings.mixedPort));
        return;
      }
      if (num !== settings.mixedPort) {
        onUpdateSettings({ ...settings, mixedPort: num });
      }
    } else {
      onNotifyError("混合代理端口需为 1024 ~ 65535 之间的整数");
      setMixedPort(String(settings.mixedPort));
    }
  };

  const commitControllerPort = () => {
    const num = Number(controllerPort);
    if (Number.isInteger(num) && num >= 1024 && num <= 65535) {
      if (num === settings.mixedPort) {
        onNotifyError("外部控制端口不能与混合代理端口冲突");
        setControllerPort(String(settings.controllerPort));
        return;
      }
      if (num !== settings.controllerPort) {
        onUpdateSettings({ ...settings, controllerPort: num });
      }
    } else {
      onNotifyError("外部控制端口需为 1024 ~ 65535 之间的整数");
      setControllerPort(String(settings.controllerPort));
    }
  };

  const commitTestUrl = () => {
    const trimmed = testUrlDraft.trim();
    if (!trimmed) {
      setTestUrlDraft(settings.testUrl);
      return;
    }
    if (!/^https?:\/\/\S+$/i.test(trimmed)) {
      onNotifyError("测速 URL 需以 http:// 或 https:// 开头");
      setTestUrlDraft(settings.testUrl);
      return;
    }
    if (trimmed !== settings.testUrl) {
      onUpdateSettings({ ...settings, testUrl: trimmed });
    }
  };

  const addBypassItem = () => {
    const items = bypassInput
      .split(/[\s,;]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (items.length === 0) return;
    const next = Array.from(new Set([...settings.bypassDomains, ...items]));
    setBypassInput("");
    onUpdateSettings({ ...settings, bypassDomains: next });
  };

  const removeBypassItem = (item: string) => {
    onUpdateSettings({
      ...settings,
      bypassDomains: settings.bypassDomains.filter((x) => x !== item),
    });
  };

  const fakeIpExtras = settings.fakeIpFilterExtra ?? [];

  const addFakeIpExtra = () => {
    const items = fakeIpInput
      .split(/[\s,;]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (items.length === 0) return;
    const next = Array.from(new Set([...fakeIpExtras, ...items]));
    setFakeIpInput("");
    onUpdateSettings({ ...settings, fakeIpFilterExtra: next });
  };

  const removeFakeIpExtra = (item: string) => {
    onUpdateSettings({
      ...settings,
      fakeIpFilterExtra: fakeIpExtras.filter((x) => x !== item),
    });
  };

  const enableSniffer = settings.enableSniffer ?? true;
  const tcpConcurrent = settings.tcpConcurrent ?? true;
  const unifiedDelay = settings.unifiedDelay ?? true;
  const hasAnyUpdate = Boolean(appUpdate?.hasUpdate || coreUpdate?.hasUpdate);

  const tabs: {
    id: SettingsTab;
    label: string;
    icon: typeof Palette;
    dot?: "success" | "primary";
  }[] = [
    { id: "general", label: "常规与外观", icon: Palette },
    { id: "proxy", label: "代理与入口", icon: Globe },
    {
      id: "tun",
      label: isOpenWrt ? "透明代理" : "虚拟网卡",
      icon: Shield,
      dot: settings.enableTun ? "success" : undefined,
    },
    { id: "advanced", label: "高级与调试", icon: SlidersHorizontal },
    {
      id: "updates",
      label: "更新与维护",
      icon: RefreshCw,
      dot: hasAnyUpdate ? "primary" : undefined,
    },
  ];

  return (
    <div className="workspace-inner settings-shell">
      {/* Top Category Tab Bar */}
      <section aria-label="设置分类导航" className="card settings-tab-bar">
        <SlidingTabs
          activeKey={activeTab}
          role="tablist"
          aria-label="设置分类"
          className="seg-tabs settings-tabs-track"
        >
          {tabs.map(({ id, label, icon: Icon, dot }) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={active}
                className={`seg-btn ${active ? "active-blue" : ""}`}
                onClick={() => setActiveTab(id)}
              >
                <Icon size={14} />
                <span>{label}</span>
                {dot && (
                  <span
                    className={`settings-tab-dot ${dot} ${active ? "on-active" : ""}`}
                    aria-hidden="true"
                  />
                )}
              </button>
            );
          })}
        </SlidingTabs>

        <span className="settings-bar-meta mono">
          Mio {core.appVersion ? `v${core.appVersion.replace(/^v/i, "")}` : "—"}
        </span>
      </section>

      {/* ① 常规与外观 */}
      {activeTab === "general" && (
        <div key="general" className="settings-panel">
          <div className="settings-group">
            <div className="settings-group-head">
              <h2 className="settings-group-title">外观主题</h2>
              <span className="settings-group-hint">6 套纯净与极简底纹主题，实时无感切换</span>
            </div>
            <section aria-label="外观主题" className="card settings-theme-card">
              <div role="radiogroup" aria-label="界面外观主题" className="setting-theme-grid">
                {THEME_OPTIONS.map((opt) => {
                  const active = normalizeTheme(settings.theme) === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      className={`theme-option-card settings-theme-tile ${active ? "active" : ""}`}
                      onClick={() => !active && onSelectTheme(opt.id)}
                    >
                      <span
                        className="theme-option-swatch settings-theme-swatch"
                        style={{
                          background: opt.swatchImage
                            ? `url(${opt.swatchImage}) center / cover no-repeat, ${opt.swatchBg}`
                            : opt.swatchBg,
                        }}
                        aria-hidden="true"
                      >
                        <span
                          className="theme-option-dot"
                          style={{ background: opt.swatchAccent }}
                        />
                      </span>
                      <span className="theme-option-meta">
                        <span className="theme-option-name">{opt.label}</span>
                        <span className="theme-option-desc">{opt.desc}</span>
                      </span>
                      {active && <Check size={14} className="theme-option-check" />}
                    </button>
                  );
                })}
              </div>
            </section>
          </div>

          <div className="settings-group">
            <div className="settings-group-head">
              <h2 className="settings-group-title">系统与分流模式</h2>
            </div>
            <section aria-label="系统与分流模式" className="card setting-section">
              <div className="setting-row">
                <div className="setting-info">
                  <div className="setting-title">
                    <span>订阅与规则模式</span>
                    <span
                      className={`badge ${settings.useClientRules ? "badge-success" : "badge-neutral"}`}
                    >
                      {settings.useClientRules ? "多合一合并" : "单订阅独占"}
                    </span>
                    <HelpTip
                      title="订阅与规则模式"
                      summary="多合一合并模式会把所有启用的订阅合并进同一节点池，并使用 25 份内置规则集统一分流；单订阅独占模式则沿用单个机场自带的分组与规则。"
                      scenario="该开关统一收纳在「订阅」页顶部，便于切换时直接管理各订阅的启用状态。"
                      recommend="多订阅或开箱即用推荐多合一模式"
                    />
                  </div>
                  <div className="setting-desc">
                    {settings.useClientRules
                      ? "当前启用多订阅节点池合并与客户端内置场景分流"
                      : "当前沿用单个订阅自带分组与规则（手动规则仍置顶生效）"}
                  </div>
                </div>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={onGoSubscriptions}
                >
                  <span>前往订阅页</span>
                  <ArrowRight size={13} />
                </button>
              </div>

              {!isOpenWrt ? (
                <div
                  className="setting-row clickable-row"
                  style={busyAutostart ? { cursor: "wait" } : undefined}
                  onClick={() => {
                    if (!busyAutostart) onToggleAutostart(!settings.launchAtLogin);
                  }}
                >
                  <div className="setting-info">
                    <div className="setting-title">
                      <span>开机自动启动</span>
                      {settings.launchAtLogin && (
                        <span className="badge badge-success">已开启</span>
                      )}
                    </div>
                    <div className="setting-desc">
                      登录系统后自动启动 Mio 客户端（支持 Linux / macOS / Windows）
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={Boolean(settings.launchAtLogin)}
                    disabled={busyAutostart}
                    className="switch"
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleAutostart(!settings.launchAtLogin);
                    }}
                  >
                    <span className="switch-thumb" />
                  </button>
                </div>
              ) : (
                <div className="setting-row">
                  <div className="setting-info">
                    <div className="setting-title">
                      <span>OpenWrt 路由器自启与 LuCI 入口</span>
                      <span className="badge badge-success">procd 托管</span>
                    </div>
                    <div className="setting-desc mono" style={{ fontSize: 12 }}>
                      /etc/init.d/kaze · 数据目录 {core.dataDir} · 可在 LuCI「服务 → Mio → 服务设置」修改端口与密码
                    </div>
                  </div>
                </div>
              )}
            </section>
          </div>
        </div>
      )}

      {/* ② 代理与入口 */}
      {activeTab === "proxy" && (
        <div key="proxy" className="settings-panel">
          <div className="settings-group">
            <div className="settings-group-head">
              <h2 className="settings-group-title">连接行为</h2>
            </div>
            <section aria-label="连接行为" className="card setting-section">
              <div
                className="setting-row clickable-row"
                onClick={() =>
                  onUpdateSettings({
                    ...settings,
                    autoCloseConnections: !(settings.autoCloseConnections ?? true),
                  })
                }
              >
                <div className="setting-info">
                  <div className="setting-title">
                    <span>变更策略时自动断开旧连接</span>
                    <HelpTip
                      title="变更策略时自动断开旧连接"
                      summary="切换代理节点或修改规则时，自动断开受影响的旧长连接，让新线路立刻生效。切单个分组时只会精准断开该分组的连接，不打断飞书/SSH/下载等直连。"
                      scenario="解决切换节点后网页、AI 对话（WebSocket/gRPC）仍卡在旧失效节点的问题。"
                      recommend="保持开启"
                    />
                  </div>
                  <div className="setting-desc">
                    切换分组节点时精准断开对应连接，确保长连接即时切换新线路
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={settings.autoCloseConnections ?? true}
                  className="switch"
                  onClick={(e) => {
                    e.stopPropagation();
                    onUpdateSettings({
                      ...settings,
                      autoCloseConnections: !(settings.autoCloseConnections ?? true),
                    });
                  }}
                >
                  <span className="switch-thumb" />
                </button>
              </div>
            </section>
          </div>

          <div className="settings-group">
            <div className="settings-group-head">
              <h2 className="settings-group-title">本地代理监听</h2>
              <span className="settings-group-hint mono">
                {settings.allowLan ? `0.0.0.0:${settings.mixedPort}` : `127.0.0.1:${settings.mixedPort}`}
              </span>
            </div>
            <section aria-label="本地代理监听" className="card setting-section">
              <div className="setting-row">
                <div className="setting-info">
                  <div className="setting-title">
                    <span>混合代理端口 (Mixed Port)</span>
                    <HelpTip
                      title="混合代理端口"
                      summary="单个端口同时接收 HTTP 与 SOCKS5 代理请求，终端、浏览器或局域网设备只需记住这一个端口号即可接入。"
                      scenario="当默认 7897 端口与其他代理软件冲突时修改（范围 1024~65535）。"
                      recommend="默认 7897"
                    />
                  </div>
                  <div className="setting-desc">单端口同时支持 HTTP 与 SOCKS5 协议</div>
                </div>
                <input
                  type="number"
                  aria-label="混合代理端口"
                  min={1024}
                  max={65535}
                  className="input mono"
                  style={{ width: 112, textAlign: "right" }}
                  value={mixedPort}
                  onChange={(e) => setMixedPort(e.target.value)}
                  onBlur={commitMixedPort}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") e.currentTarget.blur();
                  }}
                />
              </div>

              <div
                className="setting-row clickable-row"
                onClick={() =>
                  onUpdateSettings({ ...settings, allowLan: !settings.allowLan })
                }
              >
                <div className="setting-info">
                  <div className="setting-title">
                    <span>允许局域网连接 (Allow LAN)</span>
                    <HelpTip
                      title="允许局域网连接"
                      summary="开启后代理端口会监听在 0.0.0.0（全部网卡），同一 Wi-Fi 下的手机、平板或其他电脑可手动填入本机 IP 与端口共享代理。"
                      scenario={
                        isOpenWrt
                          ? "路由器模式下建议始终开启，方便局域网设备按需手动接入代理端口。"
                          : "需要给同局域网手机/游戏机共享电脑代理时开启；在公共 Wi-Fi 下建议关闭。"
                      }
                      recommend={isOpenWrt ? "路由器保持开启" : "按需开启"}
                    />
                  </div>
                  <div className="setting-desc">
                    允许同一局域网下的其他设备通过本机 IP:{settings.mixedPort} 接入代理
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={settings.allowLan}
                  className="switch"
                  onClick={(e) => {
                    e.stopPropagation();
                    onUpdateSettings({ ...settings, allowLan: !settings.allowLan });
                  }}
                >
                  <span className="switch-thumb" />
                </button>
              </div>
            </section>
          </div>

          {!isOpenWrt && (
            <div className="settings-group">
              <div className="settings-group-head">
                <div className="settings-group-title-row">
                  <h2 className="settings-group-title">系统代理绕过名单 (Bypass)</h2>
                  <HelpTip
                    title="系统代理绕过列表"
                    summary="列在这里的域名或 IP 网段，在开启「系统代理」时会直接由操作系统直连，不经过 Mio 代理端口。"
                    scenario="访问公司内网 OA、本地开发服务或路由器后台时，可加入如 *.corp.local 或 10.0.0.0/8。"
                    recommend="保留默认内网网段，按需追加内网域名"
                  />
                </div>
                <button
                  type="button"
                  className="btn btn-secondary btn-xs"
                  onClick={() =>
                    onUpdateSettings({
                      ...settings,
                      bypassDomains: [...DEFAULT_BYPASS_DOMAINS],
                    })
                  }
                >
                  <RotateCcw size={12} />
                  <span>恢复默认</span>
                </button>
              </div>
              <section aria-label="系统代理绕过名单" className="card settings-tag-card">
                <div className="setting-desc">
                  仅在桌面端「系统代理」开启时下发至操作系统，修改后即时生效
                </div>
                <div className="setting-tag-list">
                  {settings.bypassDomains.map((item) => (
                    <span key={item} className="setting-chip mono">
                      <span>{item}</span>
                      <button
                        type="button"
                        className="setting-chip-del"
                        aria-label={`移除 ${item}`}
                        onClick={() => removeBypassItem(item)}
                      >
                        <X size={11} />
                      </button>
                    </span>
                  ))}
                </div>
                <div className="setting-tag-input-row">
                  <input
                    type="text"
                    className="input mono"
                    style={{ fontSize: 12.5, flex: 1, maxWidth: 440, minWidth: 220 }}
                    placeholder="如 *.corp.local 或 192.168.0.0/16，回车添加..."
                    value={bypassInput}
                    onChange={(e) => setBypassInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        addBypassItem();
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={!bypassInput.trim()}
                    onClick={addBypassItem}
                  >
                    <Plus size={13} />
                    <span>添加</span>
                  </button>
                </div>
              </section>
            </div>
          )}
        </div>
      )}

      {/* ③ 虚拟网卡 / 路由器透明代理 (TUN) */}
      {activeTab === "tun" && (
        <div key="tun" className="settings-panel">
          <section aria-label="TUN 主开关" className="card settings-hero-card">
            <div className="settings-hero-left">
              <span
                className={`settings-hero-icon ${settings.enableTun ? "active" : ""}`}
                aria-hidden="true"
              >
                <Shield size={20} />
              </span>
              <div className="setting-info">
                <div className="setting-title">
                  <span>{isOpenWrt ? "TUN 路由器透明代理" : "TUN 虚拟网卡模式"}</span>
                  {core.tunPermission.ready && (
                    <span className="badge badge-success">
                      {isOpenWrt ? "已就绪" : "已免密授权"}
                    </span>
                  )}
                  <HelpTip
                    title={isOpenWrt ? "OpenWrt TUN 透明代理" : "TUN 虚拟网卡模式"}
                    summary={
                      isOpenWrt
                        ? "在路由器创建虚拟网卡 kaze-tun 并联动 firewall4 (fw4) 放行转发与劫持局域网 53 端口 DNS，让全家手机、电视、电脑无需任何配置自动按规则分流。"
                        : "在系统底层创建虚拟网卡接管全部 TCP/UDP 流量，让终端命令行、游戏客户端、IDE 等不遵循「系统代理」的软件也能顺利分流。"
                    }
                    scenario={
                      isOpenWrt
                        ? "需要局域网所有设备免配置自动科学上网时开启；关闭后退回手动端口代理模式。"
                        : "命令行 curl/git、Antigravity、Discord 或游戏需要走代理时开启。"
                    }
                    recommend={isOpenWrt ? "路由器推荐开启" : "按需开启"}
                  />
                </div>
                <div className="setting-desc">{core.tunPermission.message}</div>
              </div>
            </div>

            <div className="settings-hero-right">
              {!core.tunPermission.ready && !isOpenWrt && (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={busyTun}
                  onClick={onGrantTun}
                >
                  <ShieldCheck size={14} style={{ color: "var(--primary)" }} />
                  <span>{busyTun ? "等待授权..." : "一次授权"}</span>
                </button>
              )}
              <button
                type="button"
                role="switch"
                aria-checked={settings.enableTun}
                disabled={busyTun}
                className="switch"
                onClick={() => onToggleTun(!settings.enableTun)}
              >
                <span className="switch-thumb" />
              </button>
            </div>
          </section>

          <div className="settings-group">
            <div className="settings-group-head">
              <h2 className="settings-group-title">协议栈与域名解析</h2>
              {!settings.enableTun && (
                <span className="badge badge-neutral">开启 TUN 后生效</span>
              )}
            </div>
            <section
              aria-label="协议栈与域名解析"
              className={`card setting-section ${!settings.enableTun ? "is-standby" : ""}`}
            >
              <div className="setting-row">
                <div className="setting-info">
                  <div className="setting-title">
                    <span>TUN 协议栈</span>
                    <HelpTip
                      title="TUN 协议栈 (Mixed / System / gVisor)"
                      summary="决定虚拟网卡如何拆包转发流量：Mixed（TCP 走内核、UDP 走用户态）综合最稳；System 全部走系统内核吞吐最高；gVisor 全部在用户态处理，兼容性最好但略占 CPU。"
                      scenario="日常桌面首选 Mixed；x86 软路由追求高速可选 System 或 Mixed；遇防火墙/容器网络冲突时切 gVisor。"
                      recommend="Mixed（通用）"
                    />
                  </div>
                  <div className="setting-desc">虚拟网卡底层 TCP/UDP 数据包处理模式</div>
                </div>
                <div style={{ width: 152 }}>
                  <SelectMenu
                    compact
                    ariaLabel="TUN 协议栈模式"
                    value={settings.tunStack}
                    onChange={(v) =>
                      onUpdateSettings({
                        ...settings,
                        tunStack: v as AppSettings["tunStack"],
                      })
                    }
                    options={[
                      { value: "mixed", label: "Mixed (推荐)" },
                      { value: "system", label: "System (高性能)" },
                      { value: "gvisor", label: "gVisor (高兼容)" },
                    ]}
                  />
                </div>
              </div>

              <div className="setting-row">
                <div className="setting-info">
                  <div className="setting-title">
                    <span>DNS 增强模式</span>
                    <HelpTip
                      title="DNS 增强模式 (Fake-IP / Redir-Host)"
                      summary="Fake-IP 会秒回一个 198.18.x.x 虚拟地址并在内核里记住真实域名，零本地 DNS 等待且彻底防污染；Redir-Host 则向真实 DNS 查询并返回真实 IP。"
                      scenario="绝大多数场景用 Fake-IP 速度最快、最省心；如果个别企业 VPN、内网工具或老软件不接受 198.18.x.x 地址，可先加下方绕过名单或切换 Redir-Host。"
                      recommend="Fake-IP"
                    />
                  </div>
                  <div className="setting-desc">
                    {settings.dnsFakeIp
                      ? "Fake-IP：零解析延迟、防 DNS 污染（直连域名自动绕过）"
                      : "Redir-Host：返回真实 IP，配合海外 DoH 兜底防污染"}
                  </div>
                </div>
                <SlidingTabs
                  activeKey={settings.dnsFakeIp}
                  role="tablist"
                  aria-label="DNS 增强模式"
                  className="seg-tabs"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={settings.dnsFakeIp}
                    className={`seg-btn compact ${settings.dnsFakeIp ? "active-blue" : ""}`}
                    onClick={() =>
                      !settings.dnsFakeIp &&
                      onUpdateSettings({ ...settings, dnsFakeIp: true })
                    }
                  >
                    Fake-IP
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={!settings.dnsFakeIp}
                    className={`seg-btn compact ${!settings.dnsFakeIp ? "active-blue" : ""}`}
                    onClick={() =>
                      settings.dnsFakeIp &&
                      onUpdateSettings({ ...settings, dnsFakeIp: false })
                    }
                  >
                    Redir-Host
                  </button>
                </SlidingTabs>
              </div>

              <div
                className="setting-row clickable-row"
                onClick={() =>
                  onUpdateSettings({ ...settings, enableSniffer: !enableSniffer })
                }
              >
                <div className="setting-info">
                  <div className="setting-title">
                    <span>域名嗅探 (TLS / HTTP / QUIC Sniffer)</span>
                    <HelpTip
                      title="域名嗅探 (Sniffer)"
                      summary="当软件绕过系统 DNS 直接用 IP 发起连接时，从 TLS 握手 (SNI)、HTTP Host 或 QUIC 数据包中还原真实访问域名，确保规则精准命中。"
                      scenario="TUN 或 OpenWrt 透明代理下强烈建议开启，防止 AI、流媒体或浏览器 DoH 连接漏过域名规则。"
                      recommend="保持开启"
                    />
                  </div>
                  <div className="setting-desc">
                    从纯 IP 流量中识别目标域名，保障分流与规则匹配准确率
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={enableSniffer}
                  className="switch"
                  onClick={(e) => {
                    e.stopPropagation();
                    onUpdateSettings({ ...settings, enableSniffer: !enableSniffer });
                  }}
                >
                  <span className="switch-thumb" />
                </button>
              </div>
            </section>
          </div>

          {settings.dnsFakeIp && (
            <div className="settings-group">
              <div className="settings-group-head">
                <div className="settings-group-title-row">
                  <h2 className="settings-group-title">Fake-IP 额外绕过域名</h2>
                  <HelpTip
                    title="Fake-IP 额外绕过域名"
                    summary="匹配这里的域名在 Fake-IP 模式下也会返回真实 IP（内置已自动排除 *.lan、NTP、STUN 及你手动设置的直连规则）。"
                    scenario="某些游戏联机、企业 VPN 或 NAS 域名需要拿到真实 IP 时填入（如 +.corp.internal）。"
                    recommend="按需添加"
                  />
                </div>
                <span className="settings-group-hint mono">
                  已添加 {fakeIpExtras.length} 项
                </span>
              </div>
              <section
                aria-label="Fake-IP 额外绕过域名"
                className={`card settings-tag-card ${!settings.enableTun ? "is-standby" : ""}`}
              >
                <div className="setting-desc">
                  这些域名将直接返回真实 IP，避免企业 VPN、游戏联机或内网服务不兼容 Fake-IP
                </div>
                {fakeIpExtras.length > 0 && (
                  <div className="setting-tag-list">
                    {fakeIpExtras.map((item) => (
                      <span key={item} className="setting-chip mono">
                        <span>{item}</span>
                        <button
                          type="button"
                          className="setting-chip-del"
                          aria-label={`移除 ${item}`}
                          onClick={() => removeFakeIpExtra(item)}
                        >
                          <X size={11} />
                        </button>
                      </span>
                    ))}
                  </div>
                )}
                <div className="setting-tag-input-row">
                  <input
                    type="text"
                    className="input mono"
                    style={{ fontSize: 12.5, flex: 1, maxWidth: 440, minWidth: 220 }}
                    placeholder="如 +.corp.internal 或 *.epicgames.com，回车添加..."
                    value={fakeIpInput}
                    onChange={(e) => setFakeIpInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        addFakeIpExtra();
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={!fakeIpInput.trim()}
                    onClick={addFakeIpExtra}
                  >
                    <Plus size={13} />
                    <span>添加</span>
                  </button>
                </div>
              </section>
            </div>
          )}
        </div>
      )}

      {/* ④ 高级与调试 */}
      {activeTab === "advanced" && (
        <div key="advanced" className="settings-panel">
          <div className="settings-group">
            <div className="settings-group-head">
              <h2 className="settings-group-title">网络与测速性能</h2>
            </div>
            <section aria-label="网络与测速性能" className="card setting-section">
              <div
                className="setting-row clickable-row"
                onClick={() => onUpdateSettings({ ...settings, ipv6: !settings.ipv6 })}
              >
                <div className="setting-info">
                  <div className="setting-title">
                    <span>IPv6 流量支持</span>
                    <HelpTip
                      title="IPv6 流量支持"
                      summary="启用 Mihomo 内核 IPv6 协议栈与 DNS AAAA 解析。开启后支持经代理转发 IPv6 流量。"
                      scenario="确认宽带和机场节点均原生支持 IPv6 时再开启；若节点不支持 IPv6，开启反而容易导致网页等待超时。"
                      recommend="默认关闭（有 IPv6 节点再开）"
                    />
                  </div>
                  <div className="setting-desc">开启内核 IPv6 转发与 DNS AAAA 记录解析</div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={settings.ipv6}
                  className="switch"
                  onClick={(e) => {
                    e.stopPropagation();
                    onUpdateSettings({ ...settings, ipv6: !settings.ipv6 });
                  }}
                >
                  <span className="switch-thumb" />
                </button>
              </div>

              <div
                className="setting-row clickable-row"
                onClick={() =>
                  onUpdateSettings({ ...settings, tcpConcurrent: !tcpConcurrent })
                }
              >
                <div className="setting-info">
                  <div className="setting-title">
                    <span>TCP 并发连接 (TCP Concurrent)</span>
                    <HelpTip
                      title="TCP 并发连接"
                      summary="当目标域名解析出多个 IP 时，同时向多个 IP 发起 TCP 握手并取最快连通的那个，明显加快网页和节点建连速度。"
                      scenario="桌面端与 x86 软路由推荐开启；极低内存嵌入式路由器或并发连接数受限的网络可关闭。"
                      recommend="保持开启"
                    />
                  </div>
                  <div className="setting-desc">并发竞速多 IP 解析结果，降低连接建立延迟</div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={tcpConcurrent}
                  className="switch"
                  onClick={(e) => {
                    e.stopPropagation();
                    onUpdateSettings({ ...settings, tcpConcurrent: !tcpConcurrent });
                  }}
                >
                  <span className="switch-thumb" />
                </button>
              </div>

              <div
                className="setting-row clickable-row"
                onClick={() =>
                  onUpdateSettings({ ...settings, unifiedDelay: !unifiedDelay })
                }
              >
                <div className="setting-info">
                  <div className="setting-title">
                    <span>统一延迟测速 (Unified Delay)</span>
                    <HelpTip
                      title="统一延迟测速"
                      summary="剔除首次 TCP/TLS 握手带来的额外耗时，按两次往返计算真实传输延迟，让不同协议（SS / Trojan / VLESS / Hysteria2）的测速结果更公平可比。"
                      scenario="用于代理页与节点健康页测速和 Auto 自动选路。"
                      recommend="保持开启"
                    />
                  </div>
                  <div className="setting-desc">剔除首次握手抖动，使不同协议延迟对比更真实</div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={unifiedDelay}
                  className="switch"
                  onClick={(e) => {
                    e.stopPropagation();
                    onUpdateSettings({ ...settings, unifiedDelay: !unifiedDelay });
                  }}
                >
                  <span className="switch-thumb" />
                </button>
              </div>

              <div className="setting-row vertical">
                <div className="setting-info">
                  <div className="setting-title">
                    <span>延迟测速 URL</span>
                    <HelpTip
                      title="延迟测速 URL"
                      summary="执行节点测速和自动选路时请求的轻量级测试地址（通常返回 HTTP 204 空响应，消耗流量极低）。"
                      scenario="若默认 Google 204 在某些节点表现异常或你想侧重检测 Cloudflare / GitHub 连通性，可直接点选下方预设或自定义 URL。"
                      recommend="Google 204 或 Cloudflare 204"
                    />
                  </div>
                  <div className="setting-desc">用于节点测速、健康度雷达检测与自动优选</div>
                </div>
                <div className="setting-preset-row">
                  {TEST_URL_PRESETS.map((p) => (
                    <button
                      key={p.url}
                      type="button"
                      className={`health-region-pill ${settings.testUrl === p.url ? "active" : ""}`}
                      onClick={() => {
                        setTestUrlDraft(p.url);
                        if (p.url !== settings.testUrl) {
                          onUpdateSettings({ ...settings, testUrl: p.url });
                        }
                      }}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
                <input
                  type="url"
                  aria-label="延迟测速 URL"
                  className="input mono"
                  style={{ fontSize: 12.5, maxWidth: 560 }}
                  value={testUrlDraft}
                  onChange={(e) => setTestUrlDraft(e.target.value)}
                  onBlur={commitTestUrl}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") e.currentTarget.blur();
                  }}
                />
              </div>
            </section>
          </div>

          <div className="settings-group">
            <div className="settings-group-head">
              <h2 className="settings-group-title">日志与外部控制接口</h2>
            </div>
            <section aria-label="日志与外部控制接口" className="card setting-section">
              <div className="setting-row">
                <div className="setting-info">
                  <div className="setting-title">
                    <span>日志记录级别</span>
                    <HelpTip
                      title="日志记录级别"
                      summary="控制 Mihomo 内核输出多少运行细节：Info 记录常规分流与连接事件；Warning/Error 仅记录异常；Debug 输出最全的规则/DNS 调试信息。"
                      scenario="排查某个网站为什么没走代理时临时开 Debug，平时保持 Info 或 Warning 最省性能。"
                      recommend="Info（排查问题时开 Debug）"
                    />
                  </div>
                  <div className="setting-desc">控制内核运行日志的详细程度</div>
                </div>
                <div style={{ width: 140 }}>
                  <SelectMenu
                    compact
                    ariaLabel="日志记录级别"
                    value={settings.logLevel}
                    onChange={(v) =>
                      onUpdateSettings({
                        ...settings,
                        logLevel: v as AppSettings["logLevel"],
                      })
                    }
                    options={[
                      { value: "info", label: "Info" },
                      { value: "warning", label: "Warning" },
                      { value: "error", label: "Error" },
                      { value: "debug", label: "Debug" },
                    ]}
                  />
                </div>
              </div>

              <div className="setting-row">
                <div className="setting-info">
                  <div className="setting-title">
                    <span>外部控制端口 (External Controller)</span>
                    <HelpTip
                      title="外部控制接口 (External Controller)"
                      summary="Mihomo 暴露在本地回环 127.0.0.1 的 REST API 端口与访问密钥，供 Mio 界面或第三方面板（如 MetaCubeXD / Yacd）查询连接与切换节点。"
                      scenario="端口冲突时可修改端口号；需要用外部面板调试时可一键复制接口地址和密钥。"
                      recommend="默认 19097（仅监听本机回环）"
                    />
                  </div>
                  <div className="setting-desc mono" style={{ fontSize: 12 }}>
                    http://127.0.0.1:{settings.controllerPort} · 数据目录 {core.dataDir}
                  </div>
                </div>
                <input
                  type="number"
                  aria-label="外部控制端口"
                  min={1024}
                  max={65535}
                  className="input mono"
                  style={{ width: 112, textAlign: "right" }}
                  value={controllerPort}
                  onChange={(e) => setControllerPort(e.target.value)}
                  onBlur={commitControllerPort}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") e.currentTarget.blur();
                  }}
                />
              </div>

              <div className="setting-row vertical">
                <div className="setting-info">
                  <div className="setting-title">开发者快捷工具</div>
                  <div className="setting-desc">查看内核日志、生效配置或复制本地控制凭证</div>
                </div>
                <div className="setting-dev-actions">
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={onOpenLogs}
                  >
                    <Terminal size={13} />
                    <span>运行日志</span>
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={onInspectGeneratedYaml}
                  >
                    <Code2 size={13} />
                    <span>查看生效配置</span>
                  </button>
                  {!isOpenWrt && (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={onOpenConfigDir}
                    >
                      <FolderOpen size={13} />
                      <span>打开配置目录</span>
                    </button>
                  )}
                  {onCopyText && (
                    <>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() =>
                          onCopyText(
                            `http://127.0.0.1:${settings.controllerPort}`,
                            "已复制控制接口地址"
                          )
                        }
                      >
                        <Copy size={13} />
                        <span>复制接口</span>
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() =>
                          onCopyText(settings.controllerSecret, "已复制控制接口密钥")
                        }
                      >
                        <Copy size={13} />
                        <span>复制密钥</span>
                      </button>
                    </>
                  )}
                </div>
              </div>
            </section>
          </div>
        </div>
      )}

      {/* ⑤ 更新与维护 */}
      {activeTab === "updates" && (
        <div key="updates" className="settings-panel">
          <div className="settings-group">
            <div className="settings-group-head">
              <h2 className="settings-group-title">版本状态</h2>
            </div>
            <div className="settings-version-grid">
              {/* Mio Client / Server Card */}
              <section aria-label="Mio 版本" className="card settings-version-card">
                <div className="settings-version-head">
                  <span className="settings-version-label">
                    {isOpenWrt ? "Mio · OpenWrt 服务端" : "Mio 客户端"}
                  </span>
                  {appUpdate?.hasUpdate ? (
                    <span className="badge badge-primary mono">
                      新版本 v{appUpdate.latestVersion.replace(/^v/i, "")}
                    </span>
                  ) : appUpdate ? (
                    <span className="badge badge-success">已是最新</span>
                  ) : null}
                </div>

                <div className="settings-version-num mono">
                  {core.appVersion ? `v${core.appVersion.replace(/^v/i, "")}` : "—"}
                </div>

                <div className="settings-version-foot">
                  <span className="settings-version-sub mono">zhiyang66/mio</span>
                  {appUpdate?.hasUpdate ? (
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={onOpenUpdateModal}
                    >
                      <Download size={13} />
                      <span>查看更新</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      disabled={checkingAppUpdate}
                      onClick={onCheckAppUpdate}
                    >
                      {checkingAppUpdate ? (
                        <Loader2 size={13} className="is-spinning" />
                      ) : (
                        <RefreshCw size={13} />
                      )}
                      <span>{checkingAppUpdate ? "检查中..." : "检查更新"}</span>
                    </button>
                  )}
                </div>
              </section>

              {/* Mihomo Core Card */}
              <section aria-label="Mihomo 内核版本" className="card settings-version-card">
                <div className="settings-version-head">
                  <span className="settings-version-label">Mihomo Meta 内核</span>
                  {!core.binaryPath ? (
                    <span className="badge badge-warning">未安装</span>
                  ) : coreUpdate?.hasUpdate ? (
                    <span className="badge badge-primary mono">
                      可升级 {coreUpdate.latestVersion}
                    </span>
                  ) : coreUpdate ? (
                    <span className="badge badge-success">已是最新</span>
                  ) : null}
                </div>

                <div className="settings-version-num mono">
                  {core.binaryPath ? formatCoreVersion(core.version) : "未安装"}
                </div>

                <div className="settings-version-foot">
                  <span className="settings-version-sub">
                    {core.binaryPath ? "启动自动托管运行" : "需下载适配当前架构内核"}
                  </span>
                  {!core.binaryPath || coreUpdate?.hasUpdate ? (
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={upgradingCore}
                      onClick={onUpgradeCore}
                    >
                      {upgradingCore ? (
                        <Loader2 size={13} className="is-spinning" />
                      ) : (
                        <Download size={13} />
                      )}
                      <span>
                        {upgradingCore
                          ? "处理中..."
                          : !core.binaryPath
                            ? "一键下载"
                            : "一键升级"}
                      </span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      disabled={checkingCoreUpdate || upgradingCore}
                      onClick={onCheckCoreUpdate}
                    >
                      {checkingCoreUpdate ? (
                        <Loader2 size={13} className="is-spinning" />
                      ) : (
                        <RefreshCw size={13} />
                      )}
                      <span>{checkingCoreUpdate ? "检查中..." : "检查更新"}</span>
                    </button>
                  )}
                </div>
              </section>
            </div>
          </div>

          <div className="settings-group">
            <div className="settings-group-head">
              <h2 className="settings-group-title">后台自动检测</h2>
            </div>
            <section aria-label="后台自动检测" className="card setting-section">
              <div
                className="setting-row clickable-row"
                onClick={() =>
                  onUpdateSettings({
                    ...settings,
                    autoCheckUpdate: !(settings.autoCheckUpdate ?? true),
                  })
                }
              >
                <div className="setting-info">
                  <div className="setting-title">
                    <span>自动检测更新</span>
                    <HelpTip
                      title="后台定时检测更新与限流切节点"
                      summary="按设定频率在后台静默检查 GitHub Releases 新版本，有更新时会在顶栏显示醒目的「新版本」入口。若手动或自动检测遇到 GitHub API 403/429 限流，会自动切换代理节点重试。"
                      scenario="保持开启即可第一时间收到版本更新提示，无需手动频繁点击。"
                      recommend="开启（每 1 小时一次）"
                    />
                  </div>
                  <div className="setting-desc">
                    后台定时静默检查新版本；遇 GitHub API 限流自动切换可用节点重试
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={settings.autoCheckUpdate ?? true}
                  className="switch"
                  onClick={(e) => {
                    e.stopPropagation();
                    onUpdateSettings({
                      ...settings,
                      autoCheckUpdate: !(settings.autoCheckUpdate ?? true),
                    });
                  }}
                >
                  <span className="switch-thumb" />
                </button>
              </div>

              {(settings.autoCheckUpdate ?? true) && (
                <div className="setting-row">
                  <div className="setting-info">
                    <div className="setting-title">检测频率</div>
                    <div className="setting-desc">每隔指定时间在后台静默检查一次</div>
                  </div>
                  <div style={{ width: 156 }}>
                    <SelectMenu
                      compact
                      ariaLabel="自动检测更新频率"
                      value={String(settings.updateCheckIntervalMins ?? 60)}
                      onChange={(v) =>
                        onUpdateSettings({
                          ...settings,
                          updateCheckIntervalMins: Number(v) || 60,
                        })
                      }
                      options={[
                        { value: "15", label: "每 15 分钟" },
                        { value: "30", label: "每 30 分钟" },
                        { value: "60", label: "每 1 小时 (推荐)" },
                        { value: "360", label: "每 6 小时" },
                        { value: "720", label: "每 12 小时" },
                        { value: "1440", label: "每 24 小时" },
                      ]}
                    />
                  </div>
                </div>
              )}
            </section>
          </div>

          <div className="settings-group">
            <div className="settings-group-head">
              <h2 className="settings-group-title">故障维护</h2>
            </div>
            <section aria-label="故障维护" className="card setting-section">
              <div className="setting-row">
                <div className="setting-info">
                  <div className="setting-title">
                    <span>内核重启与缓存维护</span>
                    <HelpTip
                      title="清除缓存"
                      summary="清理内核运行时产生的 Fake-IP 映射表（cache.db）与历史节点选路缓存并重建内核会话。"
                      scenario="遇到域名解析异常、切换网络后部分网站打不开或内存占用偏高时使用。不会删除你的订阅、规则或设备策略。"
                      recommend="遇到解析异常时使用"
                    />
                  </div>
                  <div className="setting-desc">
                    异常时重启内核或清理 Fake-IP 缓存（保留全部订阅、分组与规则）
                  </div>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={onRequestRestartCore}
                  >
                    {core.running ? "重启内核" : "启动内核"}
                  </button>
                  <button
                    type="button"
                    className="btn btn-soft-danger btn-sm"
                    onClick={onRequestClearCache}
                  >
                    清除缓存
                  </button>
                </div>
              </div>
            </section>
          </div>
        </div>
      )}
    </div>
  );
}

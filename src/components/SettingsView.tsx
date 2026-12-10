import { useEffect, useState } from "react";
import { Download, Loader2, RefreshCw, ShieldCheck } from "lucide-react";
import type {
  AppSettings,
  AppUpdateInfo,
  CoreStatus,
  CoreUpdateInfo,
  RuntimeMode,
} from "../types";
import { SelectMenu } from "./SelectMenu";
import { formatCoreVersion } from "./Titlebar";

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
  onNotifyError: (msg: string) => void;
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
  onRequestRestartCore: () => void;
  onRequestClearCache: () => void;
}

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
  onNotifyError,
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
  onRequestRestartCore,
  onRequestClearCache,
}: SettingsViewProps) {
  const [mixedPort, setMixedPort] = useState(String(settings.mixedPort));

  useEffect(() => {
    setMixedPort(String(settings.mixedPort));
  }, [settings.mixedPort]);

  const commitMixedPort = () => {
    const num = Number(mixedPort);
    if (Number.isInteger(num) && num >= 1024 && num <= 65535) {
      if (num !== settings.mixedPort) {
        onUpdateSettings({ ...settings, mixedPort: num });
      }
    } else {
      onNotifyError("混合代理端口需为 1024 ~ 65535 之间的整数");
      setMixedPort(String(settings.mixedPort));
    }
  };

  return (
    <div className="workspace-inner narrow">
      {/* Section 0: Client Rules & Multi-Subscription Mode (Stitch 06_settings exact) */}
      <section aria-label="规则与订阅模式" className="card setting-section">
        <header className="setting-section-head">
          <h2 className="section-title">规则与多订阅模式</h2>
        </header>
        <div
          className="setting-row align-start"
          style={{ cursor: "pointer" }}
          onClick={() =>
            onUpdateSettings({
              ...settings,
              useClientRules: !settings.useClientRules,
            })
          }
        >
          <div className="setting-info">
            <div className="setting-title">
              <span>使用客户端代理规则与分组</span>
              <span className="badge badge-primary">多订阅自动切换</span>
            </div>
            <span className="setting-desc">
              开启后将统一使用客户端自定义的分组与分流规则，支持同时合并多个订阅节点并自动测速切换有效节点（覆盖订阅自带规则）。
            </span>
            <span className="setting-warn-inline">
              注意：关闭此开关后将沿用单个订阅自带的分组与规则（你在规则页手动添加的自定义规则仍会置顶生效），且无法同时启用多个订阅。
            </span>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={settings.useClientRules}
            className="switch"
            style={{ marginTop: 4 }}
            onClick={(e) => {
              e.stopPropagation();
              onUpdateSettings({
                ...settings,
                useClientRules: !settings.useClientRules,
              });
            }}
          >
            <span className="switch-thumb" />
          </button>
        </div>
      </section>

      {/* Section 1: Core & Port Configuration (Stitch 06_settings exact) */}
      <section aria-label="核心与端口设置" className="card setting-section">
        <header className="setting-section-head">
          <h2 className="section-title">核心与端口设置</h2>
        </header>

        <div className="setting-row">
          <div className="setting-info">
            <div className="setting-title">混合代理端口 (Mixed Port)</div>
            <div className="setting-desc">
              同时监听 HTTP 与 SOCKS5 协议的本地代理端口
            </div>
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
              if (e.key === "Enter") {
                e.currentTarget.blur();
              }
            }}
          />
        </div>

        <div
          className="setting-row"
          style={{ cursor: "pointer" }}
          onClick={() =>
            onUpdateSettings({ ...settings, allowLan: !settings.allowLan })
          }
        >
          <div className="setting-info">
            <div className="setting-title">允许局域网连接 (Allow LAN)</div>
            <div className="setting-desc">
              允许同一局域网下的手机或其他设备共享代理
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

        <div
          className="setting-row"
          style={{ cursor: "pointer" }}
          onClick={() => onUpdateSettings({ ...settings, ipv6: !settings.ipv6 })}
        >
          <div className="setting-info">
            <div className="setting-title">IPv6 流量支持</div>
            <div className="setting-desc">
              开启内核 IPv6 栈与节点 AAAA 解析支持
            </div>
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
          className="setting-row"
          style={{ cursor: "pointer" }}
          onClick={() =>
            onUpdateSettings({
              ...settings,
              autoCloseConnections: !(settings.autoCloseConnections ?? true),
            })
          }
        >
          <div className="setting-info">
            <div className="setting-title">策略/规则变更时自动断开旧连接</div>
            <div className="setting-desc">
              切换节点时仅精准断开该分组的旧连接（不影响直连与其它分组）；切换代理模式、多合一开关或改规则时清理旧连接，避免长连接停留在旧线路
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

        <div className="setting-row">
          <div className="setting-info">
            <div className="setting-title">日志记录级别</div>
            <div className="setting-desc">
              控制 Mihomo 内核输出日志的详细程度
            </div>
          </div>
          <div style={{ width: 144 }}>
            <SelectMenu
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
      </section>

      {/* Section 2: System Integration & TUN */}
      <section aria-label="系统与 TUN 设置" className="card setting-section">
        <header className="setting-section-head">
          <h2 className="section-title">
            {runtimeMode === "openwrt" ? "路由器透明代理与 TUN" : "系统集成与 TUN"}
          </h2>
        </header>

        {runtimeMode !== "openwrt" && (
          <div
            className="setting-row"
            style={{ cursor: busyAutostart ? "wait" : "pointer" }}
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
                登录系统后自动启动 Mio 客户端（原生支持 Linux / macOS / Windows）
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
        )}

        <div className="setting-row">
          <div className="setting-info">
            <div className="setting-title">
              <span>
                {runtimeMode === "openwrt" ? "TUN 路由器透明代理" : "TUN 虚拟网卡模式"}
              </span>
              {core.tunPermission.ready && (
                <span className="badge badge-success">
                  {runtimeMode === "openwrt" ? "已就绪" : "已免密授权"}
                </span>
              )}
            </div>
            <div className="setting-desc">{core.tunPermission.message}</div>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            {!core.tunPermission.ready && runtimeMode !== "openwrt" && (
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
        </div>

        <div className="setting-row">
          <div className="setting-info">
            <div className="setting-title">TUN 协议栈模式</div>
            <div className="setting-desc">选择虚拟网卡底层转发实现方式</div>
          </div>
          <div style={{ width: 144 }}>
            <SelectMenu
              ariaLabel="TUN 协议栈模式"
              value={settings.tunStack}
              onChange={(v) =>
                onUpdateSettings({
                  ...settings,
                  tunStack: v as AppSettings["tunStack"],
                })
              }
              options={[
                { value: "mixed", label: "Mixed" },
                { value: "system", label: "System" },
                { value: "gvisor", label: "gVisor" },
              ]}
            />
          </div>
        </div>

        <div
          className="setting-row"
          style={{ cursor: "pointer" }}
          onClick={() =>
            onUpdateSettings({ ...settings, dnsFakeIp: !settings.dnsFakeIp })
          }
        >
          <div className="setting-info">
            <div className="setting-title">DNS 劫持与 Fake-IP</div>
            <div className="setting-desc">
              减少 DNS 解析延迟并防止本地 DNS 污染（直连域名自动绕过 Fake-IP）
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={settings.dnsFakeIp}
            className="switch"
            onClick={(e) => {
              e.stopPropagation();
              onUpdateSettings({ ...settings, dnsFakeIp: !settings.dnsFakeIp });
            }}
          >
            <span className="switch-thumb" />
          </button>
        </div>
      </section>

      {/* Section 3: Core, Version & Updates */}
      <section aria-label="内核与版本更新" className="card setting-section">
        <header className="setting-section-head">
          <h2 className="section-title">内核与版本更新</h2>
        </header>

        <div className="setting-row">
          <div className="setting-info">
            <div className="setting-title">
              <span>{runtimeMode === "openwrt" ? "服务端版本 (Mio · OpenWrt)" : "客户端版本 (Mio)"}</span>
              {appUpdate?.hasUpdate ? (
                <span className="badge badge-primary mono">
                  发现新版本 v{appUpdate.latestVersion}
                </span>
              ) : appUpdate ? (
                <span className="badge badge-success">已是最新</span>
              ) : null}
            </div>
            <div className="setting-desc mono" style={{ fontSize: 11 }}>
              {core.appVersion
                ? `v${core.appVersion.replace(/^v/i, "")}`
                : "—"}{" "}
              · GitHub Releases (zhiyang66/mihomo-desktop)
            </div>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            {appUpdate?.hasUpdate ? (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={onOpenUpdateModal}
              >
                <Download size={13} />
                <span>查看 v{appUpdate.latestVersion}</span>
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
        </div>

        <div className="setting-row">
          <div className="setting-info">
            <div className="setting-title">
              <span>Mihomo 内核版本</span>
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
            <div className="setting-desc mono" style={{ fontSize: 11 }}>
              {core.binaryPath
                ? `Mihomo Meta ${formatCoreVersion(core.version)} · 启动自动拉起`
                : "尚未检测到内核，点击右侧一键在线下载适配当前架构的最新版本"}
            </div>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", justifyContent: "flex-end" }}>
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
                    ? "下载并重启中..."
                    : !core.binaryPath
                      ? "一键下载内核"
                      : "一键升级内核"}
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
                <span>{checkingCoreUpdate ? "检查中..." : "检查内核更新"}</span>
              </button>
            )}
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={onOpenLogs}
            >
              运行日志
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={onInspectGeneratedYaml}
            >
              查看生效配置
            </button>
          </div>
        </div>

        <div className="setting-row">
          <div className="setting-info">
            <div className="setting-title">
              外部控制接口 (External Controller)
            </div>
            <div className="setting-desc mono" style={{ fontSize: 11 }}>
              127.0.0.1:{settings.controllerPort} · 数据目录 {core.dataDir}
            </div>
          </div>
          {runtimeMode !== "openwrt" && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={onOpenConfigDir}
            >
              打开配置目录
            </button>
          )}
        </div>
      </section>

      {/* Section 4: Standalone Danger Zone Card (Stitch 06_settings exact — NO gray header) */}
      <section aria-label="重置与维护" className="card danger-zone-bar">
        <div className="setting-info">
          <div className="section-title">重启与数据清理</div>
          <div className="setting-desc">
            异常时可重启 Mihomo 内核或清除本地 Fake-IP 与规则缓存
          </div>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={onRequestRestartCore}
          >
            {core.running ? "重启内核" : "启动内核"}
          </button>
          <button
            type="button"
            className="btn btn-soft-danger"
            onClick={onRequestClearCache}
          >
            清除缓存
          </button>
        </div>
      </section>
    </div>
  );
}

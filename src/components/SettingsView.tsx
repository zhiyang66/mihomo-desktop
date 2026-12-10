import { useEffect, useState } from "react";
import { ShieldCheck } from "lucide-react";
import type { AppSettings, CoreStatus } from "../types";
import { SelectMenu } from "./SelectMenu";

interface SettingsViewProps {
  settings: AppSettings;
  core: CoreStatus;
  busyTun: boolean;
  onUpdateSettings: (next: AppSettings) => void;
  onToggleTun: (enable: boolean) => void;
  onGrantTun: () => void;
  onOpenLogs: () => void;
  onOpenConfigDir: () => void;
  onInspectGeneratedYaml: () => void;
  onRequestRestartCore: () => void;
  onRequestClearCache: () => void;
}

export function SettingsView({
  settings,
  core,
  busyTun,
  onUpdateSettings,
  onToggleTun,
  onGrantTun,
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
    if (Number.isInteger(num) && num >= 1024 && num <= 65535 && num !== settings.mixedPort) {
      onUpdateSettings({ ...settings, mixedPort: num });
    } else {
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
              注意：关闭此开关后将完全沿用单个订阅自带的分组与规则，此时无法同时启用多个订阅。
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
            className="input mono"
            style={{ width: 112, textAlign: "right" }}
            value={mixedPort}
            onChange={(e) => setMixedPort(e.target.value)}
            onBlur={commitMixedPort}
            onKeyDown={(e) => e.key === "Enter" && commitMixedPort()}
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

      {/* Section 2: System Integration & TUN (Stitch 06_settings exact + native elevation) */}
      <section aria-label="系统与 TUN 设置" className="card setting-section">
        <header className="setting-section-head">
          <h2 className="section-title">系统集成与 TUN</h2>
        </header>

        <div className="setting-row">
          <div className="setting-info">
            <div className="setting-title">
              <span>TUN 虚拟网卡模式</span>
              {core.tunPermission.ready && (
                <span className="badge badge-success">已免密授权</span>
              )}
            </div>
            <div className="setting-desc">{core.tunPermission.message}</div>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            {!core.tunPermission.ready && (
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

      {/* Section 3: Core & External Controller (Stitch 06_settings exact) */}
      <section aria-label="内核与外部控制" className="card setting-section">
        <header className="setting-section-head">
          <h2 className="section-title">内核与外部控制</h2>
        </header>

        <div className="setting-row">
          <div className="setting-info">
            <div className="setting-title">Mihomo 内核版本</div>
            <div className="setting-desc mono" style={{ fontSize: 11 }}>
              Mihomo Meta {core.version || "v1.19.34"} (amd64) · 启动软件自动拉起
            </div>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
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
              127.0.0.1:{settings.controllerPort}
            </div>
          </div>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={onOpenConfigDir}
          >
            打开配置目录
          </button>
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
            重启内核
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

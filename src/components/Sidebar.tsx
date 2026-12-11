import { useEffect, useState } from "react";
import {
  Globe,
  Home,
  Link2,
  Minus,
  MonitorSmartphone,
  Route,
  Rss,
  Settings,
  Square,
  Terminal,
  X,
} from "lucide-react";
import { formatUptime } from "../lib/format";
import type { NavTab, RuntimeMode } from "../types";
import mioLogo from "../assets/mio-logo.png";

export type DesktopPlatform = "macos" | "windows" | "linux";

interface SidebarProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  activeConnCount: number;
  hasAppUpdate?: boolean;
  latestAppVersion?: string | null;
  onOpenUpdateModal?: () => void;
  subLabel: string;
  running: boolean;
  trafficRemainingText?: string | null;
  trafficRemainingPercent?: number | null;
  startedAt?: number | null;
  windowVisible?: boolean;
  platform: DesktopPlatform;
  runtimeMode?: RuntimeMode;
  onMinimize: () => void;
  onToggleMaximize: () => void;
  onClose: () => void;
  onStartDrag: (e: React.MouseEvent) => void;
}

const NAV_ITEMS: {
  id: NavTab;
  label: string;
  icon: typeof Home;
  openwrtOnly?: boolean;
}[] = [
  { id: "home", label: "首页", icon: Home },
  { id: "proxies", label: "代理", icon: Globe },
  { id: "subscriptions", label: "订阅", icon: Rss },
  { id: "connections", label: "连接", icon: Link2 },
  { id: "devices", label: "设备分流", icon: MonitorSmartphone, openwrtOnly: true },
  { id: "rules", label: "规则", icon: Route },
  { id: "logs", label: "运行日志", icon: Terminal, openwrtOnly: true },
  { id: "settings", label: "设置", icon: Settings },
];

function SidebarUptime({
  startedAt,
  windowVisible,
}: {
  startedAt?: number | null;
  windowVisible: boolean;
}) {
  const [, setTick] = useState(0);

  useEffect(() => {
    if (!startedAt || !windowVisible) return;
    setTick((v) => v + 1);
    const id = window.setInterval(() => setTick((v) => v + 1), 30_000);
    return () => window.clearInterval(id);
  }, [startedAt, windowVisible]);

  return (
    <span className="summary-meta mono">
      {startedAt ? `运行 ${formatUptime(startedAt)}` : "未运行"}
    </span>
  );
}

export function Sidebar({
  activeTab,
  onSelectTab,
  activeConnCount,
  hasAppUpdate = false,
  latestAppVersion,
  onOpenUpdateModal,
  subLabel,
  running,
  trafficRemainingText,
  trafficRemainingPercent,
  startedAt,
  windowVisible = true,
  platform,
  runtimeMode = "desktop",
  onMinimize,
  onToggleMaximize,
  onClose,
  onStartDrag,
}: SidebarProps) {
  const hasTrafficBar =
    typeof trafficRemainingPercent === "number" &&
    Number.isFinite(trafficRemainingPercent);
  const clampedRemain = hasTrafficBar
    ? Math.max(0, Math.min(100, Math.round(trafficRemainingPercent)))
    : 0;
  const barTone =
    clampedRemain <= 5 ? "danger" : clampedRemain <= 20 ? "warn" : "";

  return (
    <aside className="sidebar">
      <div className="sidebar-top">
        {platform === "macos" && runtimeMode !== "openwrt" && (
          <div className="mac-sidebar-controls" onMouseDown={onStartDrag}>
            <button
              type="button"
              className="mac-dot close"
              title="隐藏到托盘"
              aria-label="隐藏到托盘"
              onMouseDown={(e) => e.stopPropagation()}
              onClick={onClose}
            >
              <X size={8} strokeWidth={2.5} />
            </button>
            <button
              type="button"
              className="mac-dot minimize"
              title="最小化"
              aria-label="最小化"
              onMouseDown={(e) => e.stopPropagation()}
              onClick={onMinimize}
            >
              <Minus size={8} strokeWidth={2.5} />
            </button>
            <button
              type="button"
              className="mac-dot maximize"
              title="最大化 / 还原"
              aria-label="最大化 / 还原"
              onMouseDown={(e) => e.stopPropagation()}
              onClick={onToggleMaximize}
            >
              <Square size={6} strokeWidth={2.5} />
            </button>
          </div>
        )}

        {/* Mio Brand Mark */}
        <div className="brand-row" onMouseDown={onStartDrag}>
          <div className="brand-mark">
            <img src={mioLogo} alt="Mio" className="brand-logo-img" />
          </div>
          <div style={{ display: "flex", flexDirection: "column" }}>
            <span className="brand-title">Mio</span>
            <span className="brand-sub">
              {runtimeMode === "openwrt" ? "OpenWrt Router" : "Mihomo Core"}
            </span>
          </div>
        </div>

        {/* Primary Navigation */}
        <nav aria-label="主导航" className="nav-list">
          {NAV_ITEMS.filter(
            (item) => !item.openwrtOnly || runtimeMode === "openwrt"
          ).map(({ id, label, icon: Icon }) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                aria-current={active ? "page" : undefined}
                className={`nav-btn ${active ? "active" : ""}`}
                onClick={() => onSelectTab(id)}
              >
                <span className="nav-btn-left">
                  <Icon
                    size={18}
                    strokeWidth={active ? 2.1 : 1.75}
                    className="nav-icon"
                  />
                  <span>{label}</span>
                </span>
                {id === "connections" && (
                  <span className="nav-pill-count">{activeConnCount}</span>
                )}
                {id === "settings" && hasAppUpdate && (
                  <span
                    className="badge badge-primary"
                    style={{ padding: "1px 6px", fontSize: 10 }}
                    title="点击查看新版本更新"
                    onClick={(e) => {
                      if (onOpenUpdateModal) {
                        e.stopPropagation();
                        onOpenUpdateModal();
                      }
                    }}
                  >
                    {latestAppVersion
                      ? `v${latestAppVersion.replace(/^v/i, "")}`
                      : "新版本"}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Slim Sidebar Footer Card (Real Traffic Quota Only) */}
      <div
        className="sidebar-foot clickable"
        role="button"
        tabIndex={0}
        title="点击前往「订阅」管理配置"
        onClick={() => onSelectTab("subscriptions")}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onSelectTab("subscriptions");
          }
        }}
      >
        <div className="summary-row">
          <span className="summary-title" title={subLabel}>
            {subLabel}
          </span>
          {trafficRemainingText ? (
            <span className="summary-meta mono">{trafficRemainingText}</span>
          ) : (
            <span className="summary-meta">
              {running ? "运行中" : "未启动"}
            </span>
          )}
        </div>

        {hasTrafficBar && (
          <div className="progress-track">
            <div
              className={`progress-fill ${barTone}`}
              style={{ width: `${Math.max(2, clampedRemain)}%` }}
            />
          </div>
        )}

        <div className="summary-row" style={{ paddingTop: hasTrafficBar ? 4 : 2 }}>
          <SidebarUptime startedAt={startedAt} windowVisible={windowVisible} />
          {hasTrafficBar && (
            <span className="summary-meta mono">余量 {clampedRemain}%</span>
          )}
        </div>
      </div>
    </aside>
  );
}

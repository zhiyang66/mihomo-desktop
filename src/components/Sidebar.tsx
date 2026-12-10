import { useEffect, useState } from "react";
import {
  Activity,
  Globe,
  Home,
  Link2,
  Minus,
  Route,
  Rss,
  Settings,
  Square,
  X,
} from "lucide-react";
import type { NavTab, RuntimeMode } from "../types";
import mioLogo from "../assets/mio-logo.png";

export type DesktopPlatform = "macos" | "windows" | "linux";

interface SidebarProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  activeConnCount: number;
  hasAppUpdate?: boolean;
  onOpenUpdateModal?: () => void;
  subLabel: string;
  subRightMeta: string;
  progressPercent: number;
  startedAt?: number | null;
  footerRightText: string;
  platform: DesktopPlatform;
  runtimeMode?: RuntimeMode;
  onMinimize: () => void;
  onToggleMaximize: () => void;
  onClose: () => void;
  onStartDrag: (e: React.MouseEvent) => void;
}

const NAV_ITEMS: { id: NavTab; label: string; icon: typeof Home }[] = [
  { id: "home", label: "首页", icon: Home },
  { id: "proxies", label: "代理", icon: Globe },
  { id: "health", label: "节点健康", icon: Activity },
  { id: "subscriptions", label: "订阅", icon: Rss },
  { id: "connections", label: "连接", icon: Link2 },
  { id: "rules", label: "规则", icon: Route },
  { id: "settings", label: "设置", icon: Settings },
];

function formatUptime(startedAt?: number | null): string {
  if (!startedAt) return "00:00:00";
  const sec = Math.max(0, Math.floor(Date.now() / 1000) - startedAt);
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function Sidebar({
  activeTab,
  onSelectTab,
  activeConnCount,
  hasAppUpdate = false,
  onOpenUpdateModal,
  subLabel,
  subRightMeta,
  progressPercent,
  startedAt,
  footerRightText,
  platform,
  runtimeMode = "desktop",
  onMinimize,
  onToggleMaximize,
  onClose,
  onStartDrag,
}: SidebarProps) {
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!startedAt) return;
    const id = window.setInterval(() => setTick((v) => v + 1), 1000);
    return () => window.clearInterval(id);
  }, [startedAt]);

  void tick;
  const uptimeText = formatUptime(startedAt);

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
          {NAV_ITEMS.map(({ id, label, icon: Icon }) => {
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
                  <Icon size={18} strokeWidth={active ? 2.1 : 1.75} className="nav-icon" />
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
                    新版本
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Stitch Sidebar Footer Status */}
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
          <span className="summary-meta mono">{subRightMeta}</span>
        </div>
        <div className="progress-track">
          <div
            className="progress-fill"
            style={{ width: `${Math.max(0, Math.min(100, progressPercent))}%` }}
          />
        </div>
        <div className="summary-row" style={{ paddingTop: 4 }}>
          <span className="summary-meta mono">运行 {uptimeText}</span>
          <span className="summary-meta mono">{footerRightText}</span>
        </div>
      </div>
    </aside>
  );
}

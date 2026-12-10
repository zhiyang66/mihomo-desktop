import { useEffect, useState } from "react";
import {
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
import type { NavTab } from "../types";

export type DesktopPlatform = "macos" | "windows" | "linux";

interface SidebarProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  activeConnCount: number;
  hasAppUpdate?: boolean;
  subLabel: string;
  subRightMeta: string;
  progressPercent: number;
  startedAt?: number | null;
  footerRightText: string;
  platform: DesktopPlatform;
  onMinimize: () => void;
  onToggleMaximize: () => void;
  onClose: () => void;
  onStartDrag: (e: React.MouseEvent) => void;
}

const NAV_ITEMS: { id: NavTab; label: string; icon: typeof Home }[] = [
  { id: "home", label: "首页", icon: Home },
  { id: "proxies", label: "代理", icon: Globe },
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
  subLabel,
  subRightMeta,
  progressPercent,
  startedAt,
  footerRightText,
  platform,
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
        {platform === "macos" && (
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

        {/* Stitch Brand Mark */}
        <div className="brand-row" onMouseDown={onStartDrag}>
          <div className="brand-mark">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path
                d="M12 3L4 9.5L8.5 20H15.5L20 9.5L12 3Z"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinejoin="round"
              />
              <path
                d="M12 3V20M4 9.5L20 9.5"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
              />
            </svg>
          </div>
          <div style={{ display: "flex", flexDirection: "column" }}>
            <span className="brand-title">Mihomo</span>
            <span className="brand-sub">Meta Desktop</span>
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
                  <span className="badge badge-primary" style={{ padding: "1px 6px", fontSize: 10 }}>
                    新版本
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Stitch Sidebar Footer Status */}
      <div className="sidebar-foot">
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

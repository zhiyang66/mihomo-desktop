import { useEffect, useRef, useState } from "react";
import {
  Cpu,
  Gauge,
  LogOut,
  Minus,
  Moon,
  Router,
  Search,
  Square,
  Sun,
  X,
} from "lucide-react";
import type { NavTab, RuntimeMode, ThemeMode } from "../types";
import type { DesktopPlatform } from "./Sidebar";

const SEARCH_PLACEHOLDERS: Record<NavTab, string> = {
  home: "搜索常用节点...",
  proxies: "搜索代理分组或节点...",
  health: "搜索节点、地区或协议...",
  subscriptions: "搜索订阅名称或链接...",
  connections: "搜索主机、进程、规则或节点...",
  rules: "搜索规则类型、域名或备注...",
  settings: "",
};

interface TitlebarProps {
  activeTab: NavTab;
  running: boolean;
  hasBinary?: boolean;
  lastError?: string | null;
  version?: string | null;
  memoryBytes: number;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  testingDelay: boolean;
  canDelayTest: boolean;
  onRunDelayTest: () => void;
  theme: ThemeMode;
  onToggleTheme: () => void;
  platform: DesktopPlatform;
  runtimeMode?: RuntimeMode;
  authRequired?: boolean;
  onLogout?: () => void;
  onMinimize: () => void;
  onToggleMaximize: () => void;
  onClose: () => void;
  onStartDrag: (e: React.MouseEvent) => void;
}

function formatMem(bytes: number): string {
  if (!bytes || bytes <= 0) return "—";
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatCoreVersion(raw?: string | null): string {
  if (!raw || !raw.trim()) return "未运行";
  const cleaned = raw.trim().replace(/^meta\s+/i, "");
  return cleaned.startsWith("v") || cleaned.startsWith("V") ? cleaned : `v${cleaned}`;
}

export function Titlebar({
  activeTab,
  running,
  hasBinary = true,
  lastError,
  version,
  memoryBytes,
  searchQuery,
  onSearchChange,
  testingDelay,
  canDelayTest,
  onRunDelayTest,
  theme,
  onToggleTheme,
  platform,
  runtimeMode = "desktop",
  authRequired = false,
  onLogout,
  onMinimize,
  onToggleMaximize,
  onClose,
  onStartDrag,
}: TitlebarProps) {
  const showDelayBtn = activeTab === "home" || activeTab === "proxies";
  const showSearch = activeTab !== "settings";
  const [bootTimedOut, setBootTimedOut] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (running || !hasBinary || lastError) {
      setBootTimedOut(false);
      return;
    }
    const id = window.setTimeout(() => setBootTimedOut(true), 8000);
    return () => window.clearTimeout(id);
  }, [running, hasBinary, lastError]);

  const statusLabel = running
    ? "已连接"
    : !hasBinary
      ? "未安装内核"
      : lastError
        ? "内核异常"
        : bootTimedOut
          ? "内核未运行"
          : "内核启动中";

  useEffect(() => {
    if (!showSearch) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "k") {
        // Never hijack Ctrl+K while a modal dialog is open or user is typing in another editor/input
        if (document.querySelector('[aria-modal="true"]')) return;
        const active = document.activeElement as HTMLElement | null;
        if (
          active &&
          active !== searchInputRef.current &&
          (active.tagName === "INPUT" ||
            active.tagName === "TEXTAREA" ||
            active.isContentEditable)
        ) {
          return;
        }
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [showSearch]);

  return (
    <header className="topbar" onMouseDown={onStartDrag}>
      <div className="topbar-left">
        <div
          style={{ display: "inline-flex", alignItems: "center", gap: 8, flexShrink: 0 }}
          title={!running && lastError ? lastError : undefined}
        >
          <span
            className={`status-dot ${running ? "" : "offline"}`}
            role="status"
            aria-label={statusLabel}
          />
          <span className={`status-text ${running ? "" : "offline"}`}>
            {statusLabel}
          </span>
        </div>
        <span className="topbar-sep" aria-hidden="true">
          |
        </span>
        <span className="topbar-ver">内核 {formatCoreVersion(version)}</span>
        <span className="topbar-ram-pill">
          <Cpu size={13} />
          <span>RAM {formatMem(memoryBytes)}</span>
        </span>
        {runtimeMode === "openwrt" && (
          <span className="topbar-openwrt-pill" title="运行在 OpenWrt 路由器 Web 管理模式">
            <Router size={12} />
            <span>OpenWrt</span>
          </span>
        )}
      </div>

      <div
        className="topbar-right"
        onMouseDown={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
      >
        {showSearch && (
          <label className="topbar-search">
            <Search size={15} className="topbar-search-icon" />
            <input
              ref={searchInputRef}
              type="search"
              className="topbar-search-input"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                if (e.key === "Escape") {
                  if (searchQuery) onSearchChange("");
                  e.currentTarget.blur();
                }
              }}
              placeholder={SEARCH_PLACEHOLDERS[activeTab]}
            />
            {searchQuery ? (
              <button
                type="button"
                className="topbar-search-clear"
                aria-label="清空搜索"
                onClick={(e) => {
                  e.preventDefault();
                  onSearchChange("");
                  searchInputRef.current?.focus();
                }}
              >
                <X size={12} />
              </button>
            ) : (
              <span className="topbar-kbd" aria-hidden="true">
                {platform === "macos" ? "⌘K" : "Ctrl K"}
              </span>
            )}
          </label>
        )}

        {showDelayBtn && (
          <button
            type="button"
            className="btn btn-secondary"
            disabled={!running || !canDelayTest || testingDelay}
            onClick={onRunDelayTest}
            title={
              !running
                ? "内核尚未就绪"
                : !canDelayTest
                  ? "请先导入并启用订阅"
                  : "测试主策略组全部节点延迟"
            }
          >
            <Gauge
              size={15}
              className={testingDelay ? "is-spinning" : ""}
              style={{ color: "var(--primary)" }}
            />
            <span>延迟测试</span>
          </button>
        )}

        <button
          type="button"
          className="win-btn"
          onClick={onToggleTheme}
          title={theme === "dark" ? "切换浅色模式" : "切换深色模式"}
          aria-label="切换主题"
        >
          {theme === "dark" ? <Sun size={16} /> : <Moon size={16} />}
        </button>

        {runtimeMode === "openwrt" && authRequired && onLogout && (
          <button
            type="button"
            className="win-btn"
            onClick={onLogout}
            title="退出登录"
            aria-label="退出登录"
          >
            <LogOut size={15} />
          </button>
        )}

        {platform !== "macos" && runtimeMode !== "openwrt" && (
          <div className="win-controls" role="group" aria-label="窗口控制">
            <button
              type="button"
              className="win-btn"
              title="最小化"
              aria-label="最小化"
              onClick={onMinimize}
            >
              <Minus size={15} />
            </button>
            <button
              type="button"
              className="win-btn"
              title="最大化 / 还原"
              aria-label="最大化"
              onClick={onToggleMaximize}
            >
              <Square size={13} />
            </button>
            <button
              type="button"
              className="win-btn close"
              title="隐藏到系统托盘"
              aria-label="关闭窗口"
              onClick={onClose}
            >
              <X size={15} />
            </button>
          </div>
        )}
      </div>
    </header>
  );
}

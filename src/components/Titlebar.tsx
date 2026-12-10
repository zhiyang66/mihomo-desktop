import {
  Cpu,
  Gauge,
  Minus,
  Moon,
  Search,
  Square,
  Sun,
  X,
} from "lucide-react";
import type { NavTab, ThemeMode } from "../types";
import type { DesktopPlatform } from "./Sidebar";

interface TitlebarProps {
  activeTab: NavTab;
  running: boolean;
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
  onMinimize,
  onToggleMaximize,
  onClose,
  onStartDrag,
}: TitlebarProps) {
  const showDelayBtn = activeTab === "home" || activeTab === "proxies";
  const showSearch = activeTab !== "settings";
  const statusLabel = running ? "已连接" : lastError ? "内核异常" : "内核启动中";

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
      </div>

      <div
        className="topbar-right"
        onMouseDown={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
      >
        {showSearch && (
          <label className="topbar-search">
            <Search size={15} />
            <input
              type="search"
              className="topbar-search-input"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="搜索节点、规则或连接..."
            />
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

        {platform !== "macos" && (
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

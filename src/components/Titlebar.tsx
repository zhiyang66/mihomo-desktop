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
  version?: string | null;
  memoryBytes: number;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  testingDelay: boolean;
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

export function Titlebar({
  activeTab,
  running,
  version,
  memoryBytes,
  searchQuery,
  onSearchChange,
  testingDelay,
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

  return (
    <header
      className="topbar"
      onMouseDown={onStartDrag}
      onDoubleClick={onToggleMaximize}
    >
      <div className="topbar-left">
        <div style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
          <span
            className={`status-dot ${running ? "" : "offline"}`}
            role="status"
            aria-label={running ? "已连接" : "内核启动中"}
          />
          <span className={`status-text ${running ? "" : "offline"}`}>
            {running ? "已连接" : "内核启动中"}
          </span>
        </div>
        <span className="topbar-sep" aria-hidden="true">
          |
        </span>
        <span className="topbar-ver">
          内核 {version ? (version.startsWith("v") ? version : `v${version}`) : "v1.19.34"}
        </span>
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

        {showDelayBtn && (
          <button
            type="button"
            className="btn btn-secondary"
            disabled={testingDelay}
            onClick={onRunDelayTest}
            title="测试当前策略组节点延迟"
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

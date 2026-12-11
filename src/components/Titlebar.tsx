import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowUpCircle,
  Check,
  ExternalLink,
  Globe,
  Home,
  Link2,
  LogOut,
  Maximize2,
  Minimize2,
  Minus,
  MonitorSmartphone,
  Palette,
  Route,
  Router,
  Rss,
  Search,
  Settings,
  Square,
  Terminal,
  X,
} from "lucide-react";
import { formatCoreVersion, formatMemory } from "../lib/format";
import { getThemeOption, THEME_OPTIONS } from "../lib/themes";
import type { AppUpdateInfo, NavTab, RuntimeMode, ThemeMode } from "../types";
import type { DesktopPlatform } from "./Sidebar";
import { SlidingTabs } from "./SlidingTabs";
import mioLogo from "../assets/mio-logo.png";

export { formatCoreVersion };

const PAGE_TITLES: Record<NavTab, string> = {
  home: "首页概览",
  proxies: "代理节点",
  subscriptions: "订阅管理",
  connections: "活动连接",
  devices: "设备分流",
  rules: "分流规则",
  logs: "运行日志",
  settings: "偏好设置",
};

const SEARCH_PLACEHOLDERS: Record<NavTab, string> = {
  home: "搜索快捷节点...",
  proxies: "搜索分组、节点或地区...",
  subscriptions: "搜索订阅名称或链接...",
  connections: "搜索主机、进程或规则...",
  devices: "搜索设备备注、主机名或 IP...",
  rules: "搜索规则、域名或进程...",
  logs: "搜索日志...",
  settings: "",
};

const EMBED_NAV_ITEMS: {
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

interface TitlebarProps {
  activeTab: NavTab;
  onSelectTab?: (tab: NavTab) => void;
  activeConnCount?: number;
  running: boolean;
  hasBinary?: boolean;
  lastError?: string | null;
  version?: string | null;
  memoryBytes: number;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  appUpdate?: AppUpdateInfo | null;
  onOpenUpdateModal?: () => void;
  theme: ThemeMode;
  onSelectTheme: (theme: ThemeMode) => void;
  platform: DesktopPlatform;
  runtimeMode?: RuntimeMode;
  isLuciEmbed?: boolean;
  authRequired?: boolean;
  onLogout?: () => void;
  onMinimize: () => void;
  onToggleMaximize: () => void;
  onClose: () => void;
  onStartDrag: (e: React.MouseEvent) => void;
}

export function Titlebar({
  activeTab,
  onSelectTab,
  activeConnCount = 0,
  running,
  hasBinary = true,
  lastError,
  version,
  memoryBytes,
  searchQuery,
  onSearchChange,
  appUpdate,
  onOpenUpdateModal,
  theme,
  onSelectTheme,
  platform,
  runtimeMode = "desktop",
  isLuciEmbed = false,
  authRequired = false,
  onLogout,
  onMinimize,
  onToggleMaximize,
  onClose,
  onStartDrag,
}: TitlebarProps) {
  const showSearch = activeTab !== "settings";
  const [bootTimedOut, setBootTimedOut] = useState(false);
  const [themeMenuOpen, setThemeMenuOpen] = useState(false);
  const [embedFullscreen, setEmbedFullscreen] = useState(false);
  const [themeMenuPos, setThemeMenuPos] = useState<{ top: number; left: number }>({
    top: 52,
    left: 0,
  });
  const searchInputRef = useRef<HTMLInputElement>(null);
  const themeBtnRef = useRef<HTMLButtonElement>(null);
  const themePopoverRef = useRef<HTMLDivElement>(null);
  const embedTabsRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!isLuciEmbed) return;
    const inIframe = window.parent && window.parent !== window;

    const onMessage = (ev: MessageEvent) => {
      if (!inIframe || ev.source !== window.parent) return;
      const data = ev.data;
      if (data && typeof data === "object" && data.type === "mio:fullscreen-state") {
        setEmbedFullscreen(Boolean(data.fullscreen));
      }
    };

    const onNativeFsChange = () => {
      if (!inIframe) {
        setEmbedFullscreen(Boolean(document.fullscreenElement));
      }
    };

    window.addEventListener("message", onMessage);
    document.addEventListener("fullscreenchange", onNativeFsChange);
    if (inIframe) {
      try {
        window.parent.postMessage({ type: "mio:query-fullscreen" }, "*");
      } catch {
        // Ignore cross-origin postMessage rejection
      }
    }
    return () => {
      window.removeEventListener("message", onMessage);
      document.removeEventListener("fullscreenchange", onNativeFsChange);
    };
  }, [isLuciEmbed]);

  const toggleEmbedFullscreen = (explicit?: boolean) => {
    const inIframe = window.parent && window.parent !== window;
    if (inIframe) {
      try {
        window.parent.postMessage(
          typeof explicit === "boolean"
            ? { type: "mio:set-fullscreen", fullscreen: explicit }
            : { type: "mio:toggle-fullscreen" },
          "*"
        );
      } catch {
        // Ignore postMessage error
      }
      return;
    }
    const wantFs = typeof explicit === "boolean" ? explicit : !document.fullscreenElement;
    if (wantFs) {
      void document.documentElement.requestFullscreen?.().catch(() => {});
    } else if (document.fullscreenElement) {
      void document.exitFullscreen?.().catch(() => {});
    }
  };

  useEffect(() => {
    if (!isLuciEmbed || !embedFullscreen) return;
    const onEsc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (document.querySelector('[aria-modal="true"]')) return;
      const active = document.activeElement as HTMLElement | null;
      if (
        active &&
        (active.tagName === "INPUT" ||
          active.tagName === "TEXTAREA" ||
          active.isContentEditable)
      ) {
        return;
      }
      toggleEmbedFullscreen(false);
    };
    window.addEventListener("keydown", onEsc);
    return () => window.removeEventListener("keydown", onEsc);
  }, [isLuciEmbed, embedFullscreen]);

  useEffect(() => {
    if (!isLuciEmbed) return;
    const activeBtn = embedTabsRef.current?.querySelector<HTMLElement>(
      ".embed-tab-btn.active"
    );
    activeBtn?.scrollIntoView({ inline: "nearest", block: "nearest" });
  }, [isLuciEmbed, activeTab]);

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
      if (
        (e.ctrlKey || e.metaKey) &&
        !e.altKey &&
        !e.shiftKey &&
        e.key.toLowerCase() === "k"
      ) {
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

  // Focus active theme item on open + dismiss on outside click, Escape, or window resize
  useEffect(() => {
    if (!themeMenuOpen) return;
    const focusTimer = window.setTimeout(() => {
      const pop = themePopoverRef.current;
      if (!pop) return;
      const target =
        pop.querySelector<HTMLButtonElement>('[role="menuitemradio"][aria-checked="true"]') ||
        pop.querySelector<HTMLButtonElement>('[role="menuitemradio"]');
      target?.focus();
    }, 0);
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (
        themePopoverRef.current?.contains(target) ||
        themeBtnRef.current?.contains(target)
      ) {
        return;
      }
      setThemeMenuOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setThemeMenuOpen(false);
        themeBtnRef.current?.focus();
      }
    };
    const onResize = () => setThemeMenuOpen(false);
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("resize", onResize);
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("resize", onResize);
    };
  }, [themeMenuOpen]);

  const handleThemePopoverKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    const items = Array.from(
      themePopoverRef.current?.querySelectorAll<HTMLButtonElement>(
        '[role="menuitemradio"]'
      ) || []
    );
    if (items.length === 0) return;
    const cur = items.indexOf(document.activeElement as HTMLButtonElement);
    let next = -1;
    if (e.key === "ArrowRight") next = (cur + 1 + items.length) % items.length;
    else if (e.key === "ArrowLeft") next = (cur - 1 + items.length) % items.length;
    else if (e.key === "ArrowDown") next = (cur + 2) % items.length;
    else if (e.key === "ArrowUp") next = (cur - 2 + items.length) % items.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = items.length - 1;
    if (next >= 0) {
      e.preventDefault();
      items[next]?.focus();
    }
  };

  const toggleThemeMenu = () => {
    if (themeMenuOpen) {
      setThemeMenuOpen(false);
      return;
    }
    const rect = themeBtnRef.current?.getBoundingClientRect();
    if (rect) {
      const popWidth = 316;
      const left = Math.max(
        12,
        Math.min(window.innerWidth - popWidth - 12, rect.right - popWidth)
      );
      setThemeMenuPos({ top: rect.bottom + 8, left });
    }
    setThemeMenuOpen(true);
  };

  const activeThemeMeta = getThemeOption(theme);
  const latestVerLabel = appUpdate?.hasUpdate
    ? `v${appUpdate.latestVersion.replace(/^v/i, "")}`
    : null;

  return (
    <>
      <header
        className={`topbar ${isLuciEmbed ? "luci-embed-topbar" : ""}`}
        onMouseDown={onStartDrag}
      >
        {isLuciEmbed ? (
          <div
            className="embed-nav-row"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <div
              className="embed-brand-pill"
              title={!running && lastError ? lastError : `Mio · 内核 ${formatCoreVersion(version)} · RAM ${formatMemory(memoryBytes)}`}
            >
              <img src={mioLogo} alt="Mio" className="embed-brand-logo" />
              <span
                className={`status-dot ${running ? "" : "offline"}`}
                role="status"
                aria-label={statusLabel}
              />
              <span className="embed-brand-name">Mio</span>
            </div>

            <SlidingTabs
              as="nav"
              containerRef={embedTabsRef}
              activeKey={activeTab}
              syncKey={activeConnCount > 0 ? activeConnCount : 0}
              sliderVariant="embed"
              aria-label="主导航"
              className="embed-tabs"
              onWheel={(e) => {
                if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && embedTabsRef.current) {
                  embedTabsRef.current.scrollLeft += e.deltaY;
                }
              }}
            >
              {EMBED_NAV_ITEMS.filter(
                (item) => !item.openwrtOnly || runtimeMode === "openwrt"
              ).map(({ id, label, icon: Icon }) => {
                const active = activeTab === id;
                return (
                  <button
                    key={id}
                    type="button"
                    aria-current={active ? "page" : undefined}
                    className={`embed-tab-btn ${active ? "active" : ""}`}
                    onClick={() => onSelectTab?.(id)}
                  >
                    <Icon size={14} strokeWidth={active ? 2.1 : 1.8} />
                    <span>{label}</span>
                    {id === "connections" && activeConnCount > 0 && (
                      <span className="embed-tab-count">{activeConnCount}</span>
                    )}
                  </button>
                );
              })}
            </SlidingTabs>
          </div>
        ) : (
          <div className="topbar-left">
            <h1 className="topbar-page-title">{PAGE_TITLES[activeTab]}</h1>
            {runtimeMode === "openwrt" && (
              <span className="topbar-openwrt-pill" title="运行在 OpenWrt 路由器 Web 管理模式">
                <Router size={12} />
                <span>OpenWrt</span>
              </span>
            )}
          </div>
        )}

      <div
        className="topbar-right"
        onMouseDown={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
      >
        {showSearch && (
          <label className={`topbar-search ${isLuciEmbed ? "compact" : ""}`}>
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
            ) : !isLuciEmbed ? (
              <span className="topbar-kbd" aria-hidden="true">
                {platform === "macos" ? "⌘K" : "Ctrl K"}
              </span>
            ) : null}
          </label>
        )}

        {latestVerLabel && onOpenUpdateModal && (
          <button
            type="button"
            className="topbar-update-pill"
            onClick={onOpenUpdateModal}
            title={appUpdate?.message || `发现新版本 ${latestVerLabel}，点击查看更新`}
          >
            <ArrowUpCircle size={13} />
            <span className="topbar-update-prefix">新版本</span>
            <span>{latestVerLabel}</span>
          </button>
        )}

        <button
          ref={themeBtnRef}
          type="button"
          className={`win-btn ${themeMenuOpen ? "active" : ""}`}
          onClick={toggleThemeMenu}
          title={`切换外观主题（当前：${activeThemeMeta.label}）`}
          aria-label="切换外观主题"
          aria-expanded={themeMenuOpen}
          aria-haspopup="menu"
        >
          <Palette size={15} />
        </button>

        {isLuciEmbed && (
          <>
            <button
              type="button"
              className={`win-btn ${embedFullscreen ? "active" : ""}`}
              onClick={() => toggleEmbedFullscreen()}
              title={embedFullscreen ? "退出网页全屏 (Esc)" : "网页全屏"}
              aria-label={embedFullscreen ? "退出网页全屏" : "网页全屏"}
            >
              {embedFullscreen ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
            </button>
            <button
              type="button"
              className="win-btn"
              onClick={() => {
                if (typeof window !== "undefined") {
                  const next = new URL(window.location.href);
                  next.searchParams.delete("embed");
                  window.open(next.toString(), "_blank", "noopener,noreferrer");
                }
              }}
              title="在独立标签页打开 Mio"
              aria-label="在独立标签页打开"
            >
              <ExternalLink size={15} />
            </button>
          </>
        )}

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

        {!isLuciEmbed && platform !== "macos" && runtimeMode !== "openwrt" && (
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

      {themeMenuOpen &&
        createPortal(
          <div
            ref={themePopoverRef}
            className="theme-picker-popover"
            role="menu"
            aria-label="选择外观主题"
            style={{ top: themeMenuPos.top, left: themeMenuPos.left }}
            onMouseDown={(e) => e.stopPropagation()}
            onDoubleClick={(e) => e.stopPropagation()}
            onKeyDown={handleThemePopoverKeyDown}
          >
            <div className="theme-picker-head">
              <span className="theme-picker-title">外观主题</span>
              <span className="theme-picker-sub">浅色 · 深色 · 极简底纹</span>
            </div>
            <div className="theme-picker-grid">
              {THEME_OPTIONS.map((opt) => {
                const active = opt.id === theme;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={active}
                    className={`theme-option-card ${active ? "active" : ""}`}
                    onClick={() => {
                      onSelectTheme(opt.id);
                      setThemeMenuOpen(false);
                      themeBtnRef.current?.focus();
                    }}
                  >
                    <span
                      className="theme-option-swatch"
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
                    {active && <Check size={13} className="theme-option-check" />}
                  </button>
                );
              })}
            </div>
          </div>,
          document.body
        )}
    </>
  );
}

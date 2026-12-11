import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  AlertTriangle,
  ArrowDownToLine,
  Check,
  CheckCircle2,
  Copy,
  Cpu,
  Download,
  Pause,
  Play,
  RefreshCw,
  ShieldAlert,
  Terminal,
  Trash2,
} from "lucide-react";
import { api } from "../lib/api";
import { SelectMenu } from "./SelectMenu";
import { SlidingTabs } from "./SlidingTabs";
import type {
  AppSettings,
  CoreStatus,
  LogEntry,
  RouterDiagnosticsLog,
} from "../types";

interface LogsViewProps {
  core: CoreStatus;
  settings: AppSettings;
  searchQuery: string;
  windowVisible: boolean;
  onChangeLogLevel: (level: AppSettings["logLevel"]) => Promise<void>;
  onCopyText: (text: string, label: string) => Promise<boolean>;
  onToast: (type: "ok" | "err" | "info", text: string) => void;
}

type LogSourceTab = "core" | "system";
type LevelFilter = "all" | "error" | "warn" | "info" | "debug";

function normalizeLevel(raw: string, message = ""): "error" | "warn" | "info" | "debug" {
  const l = (raw || "").toLowerCase();
  if (l === "error" || l === "err" || l === "fatal") return "error";
  if (l === "warn" || l === "warning") return "warn";
  if (l === "debug") return "debug";
  const m = message.toLowerCase();
  if (m.includes("level=debug") || m.includes("[debug]")) return "debug";
  return "info";
}

function formatMemMb(kb: number): string {
  if (!kb || kb <= 0) return "—";
  const mb = kb / 1024;
  return mb >= 1024 ? `${(mb / 1024).toFixed(2)} GB` : `${Math.round(mb)} MB`;
}

function logsEqual(a: LogEntry[], b: LogEntry[]): boolean {
  if (a.length !== b.length) return false;
  if (a.length === 0) return true;
  const firstA = a[0];
  const firstB = b[0];
  const lastA = a[a.length - 1];
  const lastB = b[b.length - 1];
  return (
    firstA.time === firstB.time &&
    firstA.message === firstB.message &&
    lastA.time === lastB.time &&
    lastA.message === lastB.message
  );
}

export function LogsView({
  core,
  settings,
  searchQuery,
  windowVisible,
  onChangeLogLevel,
  onCopyText,
  onToast,
}: LogsViewProps) {
  const [source, setSource] = useState<LogSourceTab>("core");
  const [sysScope, setSysScope] = useState<"mio" | "all">("mio");
  const [levelFilter, setLevelFilter] = useState<LevelFilter>("all");
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [autoScroll, setAutoScroll] = useState(true);
  const [isScrollable, setIsScrollable] = useState(false);
  const [loading, setLoading] = useState(false);
  const [diagError, setDiagError] = useState(false);
  const [changingLevel, setChangingLevel] = useState(false);
  const [copied, setCopied] = useState(false);
  const [coreLogs, setCoreLogs] = useState<LogEntry[]>([]);
  const [routerDiag, setRouterDiag] = useState<RouterDiagnosticsLog | null>(null);

  const consoleRef = useRef<HTMLDivElement>(null);
  const silentBusyRef = useRef(false);
  const reqSeqRef = useRef(0);
  const tickCountRef = useRef(0);
  const mountedRef = useRef(true);
  const copiedTimerRef = useRef<number | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (copiedTimerRef.current) window.clearTimeout(copiedTimerRef.current);
    };
  }, []);

  const fetchAll = useCallback(
    async (silent = false, includeRouterDiag = true) => {
      if (silent && silentBusyRef.current) return;
      const seq = ++reqSeqRef.current;
      if (silent) silentBusyRef.current = true;
      else setLoading(true);
      try {
        const corePromise = api.getLogs();
        const diagPromise = includeRouterDiag
          ? api.getRouterLogs(sysScope)
          : Promise.resolve(null);
        const [logsRes, diagRes] = await Promise.allSettled([
          corePromise,
          diagPromise,
        ]);
        if (!mountedRef.current || seq < reqSeqRef.current) return;

        if (logsRes.status === "fulfilled") {
          setCoreLogs((prev) =>
            logsEqual(prev, logsRes.value) ? prev : logsRes.value
          );
        } else if (!silent) {
          onToast("err", `拉取内核日志失败：${String(logsRes.reason)}`);
        }

        if (includeRouterDiag) {
          if (diagRes.status === "fulfilled" && diagRes.value) {
            setRouterDiag(diagRes.value);
            setDiagError(false);
          } else if (diagRes.status === "rejected") {
            setDiagError(true);
            if (!silent) {
              onToast("err", `拉取路由器诊断日志失败：${String(diagRes.reason)}`);
            }
          }
        }
      } finally {
        if (silent) silentBusyRef.current = false;
        if (mountedRef.current && seq >= reqSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [sysScope, onToast]
  );

  useEffect(() => {
    setAutoScroll(true);
    void fetchAll(false, true);
  }, [fetchAll]);

  useEffect(() => {
    setAutoScroll(true);
  }, [source]);

  useEffect(() => {
    if (!autoRefresh || !windowVisible) return;
    const id = window.setInterval(() => {
      tickCountRef.current += 1;
      // On `core` tab, throttle router `logread` + `/proc` scan to every 6s to keep router CPU low
      const needDiag = source === "system" || tickCountRef.current % 3 === 0;
      void fetchAll(true, needDiag);
    }, 2000);
    return () => window.clearInterval(id);
  }, [autoRefresh, windowVisible, source, fetchAll]);

  const activeLogs = useMemo(
    () => (source === "core" ? coreLogs : routerDiag?.systemLogs ?? []),
    [source, coreLogs, routerDiag]
  );

  const levelCounts = useMemo(() => {
    let error = 0;
    let warn = 0;
    for (const item of activeLogs) {
      const lv = normalizeLevel(item.level, item.message);
      if (lv === "error") error += 1;
      else if (lv === "warn") warn += 1;
    }
    return { total: activeLogs.length, error, warn };
  }, [activeLogs]);

  const filteredLogs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return activeLogs.filter((entry) => {
      if (
        levelFilter !== "all" &&
        normalizeLevel(entry.level, entry.message) !== levelFilter
      ) {
        return false;
      }
      if (q) {
        return (
          entry.message.toLowerCase().includes(q) ||
          entry.time.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [activeLogs, levelFilter, searchQuery]);

  // Stick to bottom before paint while autoScroll is enabled; track scrollability
  useLayoutEffect(() => {
    const el = consoleRef.current;
    if (!el) return;
    const canScroll = el.scrollHeight - el.clientHeight > 12;
    setIsScrollable(canScroll);
    if (autoScroll) {
      el.scrollTop = el.scrollHeight;
    } else if (!canScroll) {
      setAutoScroll(true);
    }
  }, [filteredLogs, autoScroll, source]);

  const handleConsoleScroll = () => {
    const el = consoleRef.current;
    if (!el) return;
    const canScroll = el.scrollHeight - el.clientHeight > 12;
    setIsScrollable(canScroll);
    if (!canScroll) {
      if (!autoScroll) setAutoScroll(true);
      return;
    }
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 36;
    if (!nearBottom && autoScroll) {
      setAutoScroll(false);
    } else if (nearBottom && !autoScroll) {
      setAutoScroll(true);
    }
  };

  const scrollToBottom = () => {
    setAutoScroll(true);
    const el = consoleRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  };

  const buildExportText = () => {
    const headerLines = [
      `# Mio OpenWrt Diagnostic Log (${new Date().toISOString()})`,
      `# Core: ${core.running ? `running (PID ${core.pid ?? "-"}, ${core.version ?? "unknown"})` : "stopped"}`,
      `# Mode: ${settings.mode} | TUN: ${settings.enableTun ? settings.tunStack : "off"} | LogLevel: ${settings.logLevel}`,
    ];
    if (routerDiag) {
      headerLines.push(
        `# Router RAM: avail ${formatMemMb(routerDiag.memAvailableKb)} / total ${formatMemMb(routerDiag.memTotalKb)} | Swap free ${formatMemMb(routerDiag.swapFreeKb)} / ${formatMemMb(routerDiag.swapTotalKb)}`,
        `# Transparent: kaze-tun=${routerDiag.tunIfaceUp ? "up" : "down"} | fw4=${routerDiag.fw4RulesInstalled ? "installed" : "none"} | DNS=:${routerDiag.dnsPort}`,
        `# Conflicts: ${routerDiag.conflicts.length > 0 ? routerDiag.conflicts.join(", ") : "none"}`
      );
    }
    headerLines.push(
      `# Source: ${source === "core" ? "Core & Plugin Logs" : `System logread (${sysScope})`}`,
      `# Filter: level=${levelFilter}${searchQuery.trim() ? ` query=${searchQuery.trim()}` : ""} (${filteredLogs.length}/${activeLogs.length})`,
      ""
    );
    const body = filteredLogs.map(
      (e) =>
        `[${e.time}] [${normalizeLevel(e.level, e.message).toUpperCase()}] ${e.message}`
    );
    return [...headerLines, ...body].join("\n");
  };

  const handleCopy = async () => {
    const ok = await onCopyText(
      buildExportText(),
      `已复制 ${filteredLogs.length} 条日志到剪贴板`
    );
    if (!ok) return;
    setCopied(true);
    if (copiedTimerRef.current) window.clearTimeout(copiedTimerRef.current);
    copiedTimerRef.current = window.setTimeout(() => {
      if (mountedRef.current) setCopied(false);
    }, 1800);
  };

  const handleDownload = () => {
    const text = buildExportText();
    const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const stamp = new Date()
      .toISOString()
      .replace(/[:T]/g, "-")
      .slice(0, 19);
    a.href = url;
    a.download = `mio-openwrt-${source}-${stamp}.log`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 2000);
    onToast("ok", "已导出当前筛选范围的 .log 诊断文件");
  };

  const handleClearCoreLogs = async () => {
    try {
      await api.clearLogs();
      setCoreLogs([]);
      onToast("info", "内核运行日志已清空");
    } catch (e) {
      onToast("err", e instanceof Error ? e.message : String(e));
    }
  };

  const handleLevelChange = async (next: AppSettings["logLevel"]) => {
    setChangingLevel(true);
    try {
      await onChangeLogLevel(next);
    } finally {
      if (mountedRef.current) setChangingLevel(false);
    }
  };

  const memUsedPct =
    routerDiag && routerDiag.memTotalKb > 0
      ? Math.round(
          ((routerDiag.memTotalKb - routerDiag.memAvailableKb) /
            routerDiag.memTotalKb) *
            100
        )
      : null;

  const coreText = core.running
    ? `运行中${core.pid ? ` · PID ${core.pid}` : ""}`
    : "未运行";
  const transparentText = !routerDiag
    ? diagError
      ? "读取失败"
      : "检测中..."
    : routerDiag.tunIfaceUp && routerDiag.fw4RulesInstalled
      ? `kaze-tun + DNS :${routerDiag.dnsPort}`
      : settings.enableTun
        ? `TUN ${routerDiag.tunIfaceUp ? "已建" : "未建"} · fw4 ${routerDiag.fw4RulesInstalled ? "已写" : "未写"}`
        : `未开启（仅代理端口 :${settings.mixedPort}）`;
  const memText =
    routerDiag && routerDiag.memTotalKb > 0
      ? `可用 ${formatMemMb(routerDiag.memAvailableKb)} / ${formatMemMb(routerDiag.memTotalKb)} (${memUsedPct}%)`
      : diagError
        ? "读取失败"
        : "读取中...";
  const conflictText = !routerDiag
    ? diagError
      ? "检测失败"
      : "检测中..."
    : routerDiag.conflicts.length > 0
      ? routerDiag.conflicts.join("、")
      : "无冲突透明代理";

  return (
    <div className="workspace-inner">
      {/* Router Health & Transparent Proxy Diagnostics Strip */}
      <section className="card logs-diag-card">
        <div className="logs-diag-grid">
          <div className="logs-diag-item">
            <span className="logs-diag-label">内核进程</span>
            <span
              className={`logs-diag-val ${core.running ? "ok" : "warn"}`}
              title={coreText}
            >
              <Terminal size={13} />
              <span>{coreText}</span>
            </span>
          </div>

          <div className="logs-diag-item">
            <span className="logs-diag-label">透明代理 / fw4</span>
            <span
              className={`logs-diag-val ${
                !routerDiag
                  ? "muted"
                  : routerDiag.tunIfaceUp && routerDiag.fw4RulesInstalled
                    ? "ok"
                    : settings.enableTun
                      ? "warn"
                      : "muted"
              }`}
              title={transparentText}
            >
              {routerDiag &&
              routerDiag.tunIfaceUp &&
              routerDiag.fw4RulesInstalled ? (
                <CheckCircle2 size={13} />
              ) : routerDiag && settings.enableTun ? (
                <AlertTriangle size={13} />
              ) : null}
              <span>{transparentText}</span>
            </span>
          </div>

          <div className="logs-diag-item">
            <span className="logs-diag-label">路由器内存</span>
            <span
              className={`logs-diag-val mono ${
                memUsedPct !== null && memUsedPct >= 85
                  ? "err"
                  : memUsedPct !== null && memUsedPct >= 70
                    ? "warn"
                    : !routerDiag
                      ? "muted"
                      : ""
              }`}
              title={memText}
            >
              <Cpu size={13} />
              <span>{memText}</span>
            </span>
          </div>

          <div className="logs-diag-item">
            <span className="logs-diag-label">冲突插件检测</span>
            <span
              className={`logs-diag-val ${
                !routerDiag
                  ? "muted"
                  : routerDiag.conflicts.length > 0
                    ? "err"
                    : "ok"
              }`}
              title={conflictText}
            >
              {routerDiag && routerDiag.conflicts.length > 0 ? (
                <ShieldAlert size={13} />
              ) : routerDiag ? (
                <CheckCircle2 size={13} />
              ) : null}
              <span>{conflictText}</span>
            </span>
          </div>
        </div>

        {routerDiag && routerDiag.conflicts.length > 0 && (
          <div className="logs-conflict-banner">
            <ShieldAlert size={15} style={{ flexShrink: 0 }} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <strong>检测到冲突代理：{routerDiag.conflicts.join("、")}</strong>
              <span>
                {" "}
                — 与 Mio 透明代理同时运行会造成回环与内存爆满，请先停用冲突插件。
              </span>
              {routerDiag.conflictHint && (
                <code className="logs-conflict-cmd">{routerDiag.conflictHint}</code>
              )}
            </div>
            {routerDiag.conflictHint && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() =>
                  void onCopyText(routerDiag.conflictHint || "", "已复制停用命令")
                }
              >
                <Copy size={12} />
                <span>复制命令</span>
              </button>
            )}
          </div>
        )}
      </section>

      {/* OpenClash-style Log Console Card */}
      <section className="card logs-panel-card">
        <div className="logs-toolbar">
          <div className="logs-toolbar-left">
            <SlidingTabs
              activeKey={source}
              syncKey={`${coreLogs.length}-${routerDiag?.systemLogs.length ?? 0}`}
              className="seg-tabs"
              role="tablist"
              aria-label="日志来源"
            >
              <button
                type="button"
                role="tab"
                aria-selected={source === "core"}
                className={`seg-btn compact ${source === "core" ? "active-blue" : ""}`}
                onClick={() => setSource("core")}
              >
                内核与插件日志 ({coreLogs.length})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={source === "system"}
                className={`seg-btn compact ${source === "system" ? "active-blue" : ""}`}
                onClick={() => setSource("system")}
              >
                系统 / 防火墙日志 ({routerDiag?.systemLogs.length ?? 0})
              </button>
            </SlidingTabs>

            {source === "system" && (
              <SlidingTabs
                activeKey={sysScope}
                className="seg-tabs"
                role="tablist"
                aria-label="系统日志范围"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={sysScope === "mio"}
                  className={`seg-btn compact ${sysScope === "mio" ? "active-white" : ""}`}
                  onClick={() => setSysScope("mio")}
                >
                  代理与内核相关
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={sysScope === "all"}
                  className={`seg-btn compact ${sysScope === "all" ? "active-white" : ""}`}
                  onClick={() => setSysScope("all")}
                >
                  全部 logread
                </button>
              </SlidingTabs>
            )}
          </div>

          <div className="logs-toolbar-right">
            {source === "core" && (
              <div
                className="logs-level-select-wrap"
                title="实时切换 Mihomo 内核输出级别"
              >
                <span className="logs-level-label">内核级别</span>
                <div style={{ width: 102 }}>
                  <SelectMenu
                    compact
                    ariaLabel="Mihomo 日志级别"
                    value={settings.logLevel}
                    disabled={changingLevel}
                    onChange={(v) =>
                      handleLevelChange(v as AppSettings["logLevel"])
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
            )}

            <button
              type="button"
              className={`btn btn-sm ${autoRefresh ? "btn-primary" : "btn-secondary"}`}
              onClick={() => setAutoRefresh((v) => !v)}
              title={autoRefresh ? "暂停自动刷新" : "恢复自动刷新"}
            >
              {autoRefresh ? <Pause size={13} /> : <Play size={13} />}
              <span>{autoRefresh ? "自动刷新" : "已暂停"}</span>
            </button>

            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => void fetchAll(false, true)}
              disabled={loading}
              title="立即刷新"
            >
              <RefreshCw size={13} className={loading ? "is-spinning" : ""} />
              <span>刷新</span>
            </button>

            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => void handleCopy()}
              title="复制当前筛选日志及路由器诊断摘要"
            >
              {copied ? <Check size={13} /> : <Copy size={13} />}
              <span>{copied ? "已复制" : "复制"}</span>
            </button>

            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={handleDownload}
              title="导出当前筛选日志与路由器诊断头 (.log)"
            >
              <Download size={13} />
              <span>导出</span>
            </button>

            {source === "core" && (
              <button
                type="button"
                className="btn btn-text-danger btn-sm"
                disabled={coreLogs.length === 0}
                onClick={handleClearCoreLogs}
                title="清空内核日志缓冲区"
              >
                <Trash2 size={13} />
                <span>清空</span>
              </button>
            )}
          </div>
        </div>

        {/* Level Filter Pills */}
        <div className="logs-subbar">
          <div className="logs-level-pills">
            {(
              [
                { id: "all", label: `全部 (${levelCounts.total})` },
                {
                  id: "error",
                  label: `ERROR${levelCounts.error > 0 ? ` (${levelCounts.error})` : ""}`,
                },
                {
                  id: "warn",
                  label: `WARN${levelCounts.warn > 0 ? ` (${levelCounts.warn})` : ""}`,
                },
                { id: "info", label: "INFO" },
                { id: "debug", label: "DEBUG" },
              ] as { id: LevelFilter; label: string }[]
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                className={`logs-filter-pill ${f.id} ${levelFilter === f.id ? "active" : ""}`}
                onClick={() => setLevelFilter(f.id)}
              >
                {f.label}
              </button>
            ))}
          </div>

          <div className="logs-subbar-meta">
            <span>
              显示 <strong>{filteredLogs.length}</strong> 条
              {searchQuery.trim() ? `（搜索：“${searchQuery.trim()}”）` : ""}
            </span>
            {!autoScroll && isScrollable && (
              <button
                type="button"
                className="btn btn-secondary btn-xs"
                onClick={scrollToBottom}
              >
                <ArrowDownToLine size={12} />
                <span>回到底部</span>
              </button>
            )}
          </div>
        </div>

        {/* Monospace Log Stream */}
        <div
          ref={consoleRef}
          className="logs-console selectable"
          onScroll={handleConsoleScroll}
        >
          {filteredLogs.length === 0 ? (
            <div className="logs-empty">
              {source === "system"
                ? "当前范围暂无 OpenWrt 系统日志（仅在路由器 logread 可用时拉取）"
                : "暂无匹配的运行日志输出"}
            </div>
          ) : (
            filteredLogs.map((entry, idx) => {
              const lv = normalizeLevel(entry.level, entry.message);
              return (
                <div key={`${entry.time}-${idx}`} className={`logs-row lv-${lv}`}>
                  <span className="logs-time">{entry.time}</span>
                  <span className={`logs-lv-tag lv-${lv}`}>
                    {lv === "error"
                      ? "ERR"
                      : lv === "warn"
                        ? "WRN"
                        : lv === "debug"
                          ? "DBG"
                          : "INF"}
                  </span>
                  <span className="logs-msg">{entry.message}</span>
                </div>
              );
            })
          )}
        </div>
      </section>
    </div>
  );
}

import { useMemo, useState } from "react";
import {
  Check,
  Copy,
  Loader2,
  Network,
  Rss,
  ShieldCheck,
  SignalHigh,
  SignalLow,
  SignalMedium,
} from "lucide-react";
import { SelectMenu, type SelectOption } from "./SelectMenu";
import type {
  AppSettings,
  ConnectionsSnapshot,
  CoreStatus,
  CustomRule,
  ProxiesOverview,
  ProxyMode,
  ProxyNodeItem,
  RuntimeMode,
  Subscription,
  TrafficSnapshot,
} from "../types";

interface HomeViewProps {
  settings: AppSettings;
  core: CoreStatus;
  proxies: ProxiesOverview;
  connections: ConnectionsSnapshot;
  subscriptions: Subscription[];
  rules: CustomRule[];
  traffic: TrafficSnapshot;
  downHistory: number[];
  upHistory: number[];
  searchQuery: string;
  busyTun: boolean;
  runtimeMode?: RuntimeMode;
  upgradingCore?: boolean;
  testingNodes: Set<string>;
  groupTestProgress: Record<string, { done: number; total: number }>;
  onSetMode: (mode: ProxyMode) => void;
  onToggleSystemProxy: (enable: boolean) => void;
  onToggleTun: (enable: boolean) => void;
  onSelectProxy: (group: string, name: string) => void;
  onTestSingle: (name: string) => void;
  onOpenLogs: () => void;
  onRequestRestartCore: () => void;
  onBootstrapCore?: () => void;
  onCopyProxyCmd?: () => Promise<boolean>;
  onGoTab: (tab: "subscriptions" | "proxies" | "connections") => void;
}

const REGIONS = ["全部", "香港", "台湾", "新加坡", "日本", "美国"] as const;

function matchRegion(name: string, region: string): boolean {
  if (region === "全部") return true;
  const u = name.toUpperCase();
  switch (region) {
    case "香港":
      return name.includes("香港") || /(?:^|[^A-Z])HK(?:\d|-|\b)|🇭🇰/.test(u);
    case "台湾":
      return (
        name.includes("台湾") ||
        name.includes("台北") ||
        name.includes("新北") ||
        /(?:^|[^A-Z])TW(?:\d|-|\b)|🇹🇼/.test(u)
      );
    case "新加坡":
      return name.includes("新加坡") || name.includes("狮城") || /(?:^|[^A-Z])SG(?:\d|-|\b)|🇸🇬/.test(u);
    case "日本":
      return (
        name.includes("日本") ||
        name.includes("东京") ||
        name.includes("大阪") ||
        /(?:^|[^A-Z])JP(?:\d|-|\b)|🇯🇵/.test(u)
      );
    case "美国":
      return (
        name.includes("美国") ||
        name.includes("洛杉矶") ||
        name.includes("硅谷") ||
        name.includes("圣何塞") ||
        /(?:^|[^A-Z])US(?:\d|-|\b)|🇺🇸/.test(u)
      );
    default:
      return true;
  }
}

function formatRate(bps: number): string {
  if (bps < 1024) return `${bps} B/s`;
  if (bps < 1024 * 1024) return `${(bps / 1024).toFixed(1)} KB/s`;
  return `${(bps / (1024 * 1024)).toFixed(1)} MB/s`;
}

function formatAxisRate(bps: number): string {
  if (bps === 0) return "0 KB/s";
  if (bps < 1024 * 1024) return `${Math.round(bps / 1024)} KB/s`;
  const mb = bps / (1024 * 1024);
  return `${mb >= 10 ? Math.round(mb) : mb.toFixed(1)} MB/s`;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function splitNodePrefix(raw: string): { source?: string; label: string } {
  const m = raw.match(/^\[([^\]]+)\]\s*(.+)$/);
  if (m) return { source: m[1], label: m[2] };
  return { label: raw };
}

function getNodeSourceKey(node: ProxyNodeItem): string | null {
  if (node.subscriptionId) return `sub:${node.subscriptionId}`;
  const parsed = splitNodePrefix(node.name);
  if (parsed.source) return `src:${parsed.source}`;
  return null;
}

function getNodeSourceLabel(node: ProxyNodeItem): string | null {
  if (node.subscriptionName) return node.subscriptionName;
  const parsed = splitNodePrefix(node.name);
  return parsed.source || null;
}

function delayBadgeClass(delay?: number | null, alive = true): string {
  if (delay && delay > 0) {
    if (delay < 100) return "badge badge-success";
    if (delay < 260) return "badge badge-warning";
    return "badge badge-error";
  }
  if (!alive) return "badge badge-error";
  return "badge badge-neutral";
}

function buildSvgCurve(
  values: number[],
  maxY: number,
  xStart: number,
  xEnd: number,
  yTop: number,
  yBottom: number
): { line: string; area: string } {
  const pts = values.length >= 2 ? values : [0, 0];
  const width = xEnd - xStart;
  const height = yBottom - yTop;
  const coords = pts.map((v, i) => {
    const x = xStart + (i / (pts.length - 1)) * width;
    const ratio = maxY > 0 ? Math.min(1, Math.max(0, v / maxY)) : 0;
    const y = yBottom - ratio * height;
    return [x, y] as const;
  });

  let line = `M${coords[0][0].toFixed(1)},${coords[0][1].toFixed(1)}`;
  for (let i = 1; i < coords.length; i++) {
    const [x0, y0] = coords[i - 1];
    const [x1, y1] = coords[i];
    const cx = ((x0 + x1) / 2).toFixed(1);
    line += ` Q${x0.toFixed(1)},${y0.toFixed(1)} ${cx},${((y0 + y1) / 2).toFixed(1)}`;
  }
  const last = coords[coords.length - 1];
  line += ` L${last[0].toFixed(1)},${last[1].toFixed(1)}`;
  const area = `${line} L${xEnd},${yBottom} L${xStart},${yBottom} Z`;
  return { line, area };
}

export function HomeView({
  settings,
  core,
  proxies,
  connections,
  subscriptions,
  rules,
  traffic,
  downHistory,
  upHistory,
  searchQuery,
  busyTun,
  runtimeMode = "desktop",
  upgradingCore = false,
  testingNodes,
  groupTestProgress,
  onSetMode,
  onToggleSystemProxy,
  onToggleTun,
  onSelectProxy,
  onTestSingle,
  onOpenLogs,
  onRequestRestartCore,
  onBootstrapCore,
  onCopyProxyCmd,
  onGoTab,
}: HomeViewProps) {
  const [region, setRegion] = useState<string>("全部");
  const [subFilter, setSubFilter] = useState<string>("__all__");
  const [copiedCmd, setCopiedCmd] = useState(false);

  const enabledSubs = subscriptions.filter((s) => s.enabled);
  const hasSubscriptions = subscriptions.length > 0 && proxies.groups.length > 0;
  const mainGroup = proxies.groups[0];

  const resolved = useMemo(() => {
    if (settings.mode === "direct") {
      return { name: "Direct 本地直连", nodeType: "Direct", delay: 1 as number | null };
    }
    if (!hasSubscriptions || !mainGroup) {
      return {
        name: subscriptions.length === 0 ? "未导入订阅" : "未启用订阅",
        nodeType: "直连待机",
        delay: null as number | null,
      };
    }
    const gmap = new Map(proxies.groups.map((g) => [g.name, g]));
    const nmap = new Map<string, ProxyNodeItem>();
    for (const g of proxies.groups) {
      for (const n of g.nodes) if (!nmap.has(n.name)) nmap.set(n.name, n);
    }
    let cur = mainGroup.resolvedNow || mainGroup.now || "";
    const seen = new Set<string>();
    while (cur && !seen.has(cur)) {
      seen.add(cur);
      const next = gmap.get(cur)?.resolvedNow || gmap.get(cur)?.now || nmap.get(cur)?.resolvedNode;
      if (!next || next === cur) break;
      cur = next;
    }
    const name = cur || "DIRECT";
    const leaf = nmap.get(name);
    const directCard = mainGroup.now ? nmap.get(mainGroup.now) : undefined;
    return {
      name,
      nodeType: leaf?.nodeType || directCard?.nodeType || "Direct",
      delay: leaf?.delay ?? directCard?.delay ?? null,
    };
  }, [settings.mode, hasSubscriptions, subscriptions.length, proxies.groups, mainGroup]);

  const tcpCount = useMemo(
    () => connections.connections.filter((c) => c.network === "TCP").length,
    [connections.connections]
  );
  const udpCount = Math.max(0, connections.connections.length - tcpCount);
  const enabledRulesCount = rules.filter((r) => r.enabled).length;

  const { subOptions, showSubFilter, activeSubFilter } = useMemo(() => {
    if (!hasSubscriptions || !mainGroup) {
      return { subOptions: [] as SelectOption[], showSubFilter: false, activeSubFilter: "__all__" };
    }
    const sourceMap = new Map<string, { label: string; count: number }>();
    let builtinCount = 0;
    for (const n of mainGroup.nodes) {
      const skey = getNodeSourceKey(n);
      const slabel = getNodeSourceLabel(n);
      if (skey && slabel) {
        const cur = sourceMap.get(skey);
        if (cur) cur.count += 1;
        else sourceMap.set(skey, { label: slabel, count: 1 });
      } else {
        builtinCount += 1;
      }
    }
    const opts: SelectOption[] = [
      { value: "__all__", label: `全部订阅 (${mainGroup.nodes.length})` },
      ...Array.from(sourceMap.entries()).map(([k, v]) => ({
        value: k,
        label: `${v.label} (${v.count})`,
      })),
    ];
    if (sourceMap.size >= 1 && builtinCount > 0) {
      opts.push({ value: "__builtin__", label: `策略与直连 (${builtinCount})` });
    }
    const active = opts.some((o) => o.value === subFilter) ? subFilter : "__all__";
    return {
      subOptions: opts,
      showSubFilter: sourceMap.size >= 2,
      activeSubFilter: active,
    };
  }, [hasSubscriptions, mainGroup, subFilter]);

  const subFilteredCount = useMemo(() => {
    if (!hasSubscriptions || !mainGroup) return 0;
    if (activeSubFilter === "__all__") return mainGroup.nodes.length;
    return mainGroup.nodes.filter((n) => {
      const skey = getNodeSourceKey(n);
      return activeSubFilter === "__builtin__" ? skey === null : skey === activeSubFilter;
    }).length;
  }, [hasSubscriptions, mainGroup, activeSubFilter]);

  const quickNodes = useMemo(() => {
    if (!hasSubscriptions || !mainGroup) return [];
    const q = searchQuery.trim().toLowerCase();
    return mainGroup.nodes.filter((n) => {
      if (activeSubFilter !== "__all__") {
        const skey = getNodeSourceKey(n);
        if (activeSubFilter === "__builtin__") {
          if (skey !== null) return false;
        } else if (skey !== activeSubFilter) {
          return false;
        }
      }
      if (!matchRegion(n.name, region)) return false;
      if (
        q &&
        !n.name.toLowerCase().includes(q) &&
        !n.nodeType.toLowerCase().includes(q) &&
        !(n.subscriptionName || "").toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [hasSubscriptions, mainGroup, region, activeSubFilter, searchQuery]);

  const mainGroupProgress = mainGroup ? groupTestProgress[mainGroup.name] : undefined;

  const totalTraffic = connections.downloadTotal + connections.uploadTotal;
  const downRatio =
    totalTraffic > 0
      ? Math.round((connections.downloadTotal / totalTraffic) * 100)
      : 0;

  // Dynamic nice Y-axis scale (5 intervals: 0 .. niceMax)
  const peakDown = Math.max(...downHistory, traffic.down, 0);
  const peakAll = Math.max(peakDown, ...upHistory, traffic.up, 1024 * 50);
  const niceMax = useMemo(() => {
    const mb = 1024 * 1024;
    if (peakAll < mb) {
      const kbSteps = [100, 250, 500, 1000];
      const kb = peakAll / 1024;
      const found = kbSteps.find((s) => s >= kb * 1.15) || 1000;
      return found * 1024;
    }
    const mbSteps = [2, 5, 10, 15, 25, 50, 100, 250];
    const curMb = peakAll / mb;
    const found = mbSteps.find((s) => s >= curMb * 1.15) || Math.ceil(curMb * 1.2);
    return found * mb;
  }, [peakAll]);

  const yTicks = [1, 0.8, 0.6, 0.4, 0.2, 0].map((r, idx) => ({
    y: 20 + idx * 34,
    label: formatAxisRate(niceMax * r),
  }));

  const downCurve = buildSvgCurve(downHistory, niceMax, 68, 990, 20, 190);
  const upCurve = buildSvgCurve(upHistory, niceMax, 68, 990, 20, 190);

  return (
    <div className="workspace-inner">
      {/* Section 1: Quick Control Bar (Stitch 01_home exact) */}
      <section aria-label="快捷控制栏" className="card home-toolbar">
        <div className="home-toolbar-left">
          <div role="tablist" aria-label="代理模式" className="seg-tabs">
            {(
              [
                ["rule", "规则 Rule"],
                ["global", "全局 Global"],
                ["direct", "直连 Direct"],
              ] as const
            ).map(([val, label]) => (
              <button
                key={val}
                type="button"
                role="tab"
                aria-selected={settings.mode === val}
                className={`seg-btn ${settings.mode === val ? "active-blue" : ""}`}
                onClick={() => onSetMode(val)}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="toggle-inline-group">
            {runtimeMode !== "openwrt" && (
              <label className="toggle-label">
                <span>系统代理</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={settings.systemProxy}
                  className="switch"
                  onClick={() => onToggleSystemProxy(!settings.systemProxy)}
                >
                  <span className="switch-thumb" />
                </button>
              </label>
            )}

            <label className="toggle-label">
              <span>
                {busyTun
                  ? "等待授权..."
                  : runtimeMode === "openwrt"
                    ? "TUN 透明代理"
                    : "TUN 模式"}
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={settings.enableTun}
                disabled={busyTun}
                className="switch"
                onClick={() => !busyTun && onToggleTun(!settings.enableTun)}
              >
                <span className="switch-thumb" />
              </button>
            </label>
          </div>
        </div>
      </section>

      {!core.running && !core.binaryPath && onBootstrapCore && (
        <section
          aria-label="尚未安装 Mihomo 内核"
          className="card"
          style={{
            padding: "12px 16px",
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
            borderColor: "rgba(37, 99, 235, 0.3)",
            background: "var(--primary-tint)",
          }}
        >
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ fontSize: 13, fontWeight: 600, color: "var(--on-primary-tint)" }}>
              首次运行尚未检测到 Mihomo 内核二进制文件
            </div>
            <div style={{ fontSize: 12, color: "var(--text-sub)", marginTop: 2 }}>
              点击右侧按钮即可自动从 MetaCubeX/mihomo 下载适配当前架构的内核并拉起运行
            </div>
          </div>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={upgradingCore}
            onClick={onBootstrapCore}
          >
            {upgradingCore ? (
              <>
                <Loader2 size={13} className="is-spinning" />
                <span>下载安装中...</span>
              </>
            ) : (
              <span>一键在线下载内核</span>
            )}
          </button>
        </section>
      )}

      {!core.running && core.lastError && (
        <section
          aria-label="内核异常告警"
          className="card"
          style={{
            padding: "12px 16px",
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
            borderColor: "rgba(220, 38, 38, 0.35)",
            background: "var(--error-bg)",
          }}
        >
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ fontSize: 13, fontWeight: 600, color: "var(--error-fg)" }}>
              Mihomo 内核未能正常启动
            </div>
            <div
              className="mono"
              style={{
                fontSize: 11.5,
                color: "var(--error-fg)",
                opacity: 0.9,
                wordBreak: "break-word",
                marginTop: 2,
              }}
            >
              {core.lastError}
            </div>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexShrink: 0 }}>
            <button type="button" className="btn btn-secondary btn-sm" onClick={onOpenLogs}>
              查看日志
            </button>
            <button type="button" className="btn btn-danger btn-sm" onClick={onRequestRestartCore}>
              重试启动
            </button>
          </div>
        </section>
      )}

      {/* Section 2: 4-Column KPI Summary Row (Stitch 01_home exact) */}
      <section aria-label="核心状态概览" className="kpi-grid">
        <article
          className="card kpi-card clickable"
          onClick={() => onGoTab(hasSubscriptions ? "proxies" : "subscriptions")}
        >
          <header className="kpi-head">
            <span>当前出站节点</span>
            <span className={`${delayBadgeClass(resolved.delay)} mono`}>
              {!hasSubscriptions
                ? "未配置"
                : resolved.nodeType === "Direct"
                  ? "直连"
                  : resolved.delay
                    ? `${resolved.delay} ms`
                    : "—"}
            </span>
          </header>
          {(() => {
            const parsed = splitNodePrefix(resolved.name);
            return (
              <div>
                <div className="kpi-value-md" title={resolved.name}>
                  {parsed.label}
                </div>
                <div className="kpi-sub" title={resolved.name}>
                  {hasSubscriptions
                    ? [
                        resolved.nodeType,
                        parsed.source,
                        mainGroup?.name || "Proxy",
                      ]
                        .filter(Boolean)
                        .join(" · ")
                    : "点击前往「订阅」页导入"}
                </div>
              </div>
            );
          })()}
        </article>

        <article
          className="card kpi-card clickable"
          onClick={() => onGoTab("connections")}
        >
          <header className="kpi-head">
            <span>当前活跃连接</span>
            <Network size={18} style={{ color: "var(--primary)" }} />
          </header>
          <div>
            <div className="kpi-value-lg mono">{connections.connections.length}</div>
            <div className="kpi-sub mono">
              TCP {tcpCount} · UDP {udpCount} ·{" "}
              {settings.useClientRules ? `规则 ${enabledRulesCount} 条` : "订阅自带规则"}
            </div>
          </div>
        </article>

        <article
          className="card kpi-card clickable"
          onClick={() => onGoTab("subscriptions")}
        >
          <header className="kpi-head">
            <span>本次累计流量</span>
            <span className="mono" style={{ fontSize: 11, color: "var(--primary)" }}>
              下行 {downRatio}%
            </span>
          </header>
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <div style={{ display: "flex", alignItems: "baseline", gap: 6 }}>
              <span className="kpi-value-lg mono">{formatBytes(totalTraffic)}</span>
              <span className="kpi-sub mono">
                · {proxies.totalNodes} 节点
              </span>
            </div>
            <div className="progress-track">
              <div
                className="progress-fill"
                style={{ width: `${Math.max(4, downRatio)}%` }}
              />
            </div>
          </div>
        </article>

        <article className="card kpi-card">
          <header className="kpi-head">
            <span style={{ whiteSpace: "nowrap" }}>本地入口</span>
            {onCopyProxyCmd ? (
              <button
                type="button"
                className="kpi-copy-btn"
                title="复制终端代理环境变量命令"
                onClick={() => {
                  void onCopyProxyCmd().then((ok) => {
                    if (ok) {
                      setCopiedCmd(true);
                      window.setTimeout(() => setCopiedCmd(false), 1600);
                    }
                  });
                }}
              >
                {copiedCmd ? <Check size={11} /> : <Copy size={11} />}
                <span>{copiedCmd ? "已复制" : "复制命令"}</span>
              </button>
            ) : (
              <ShieldCheck size={18} style={{ color: "var(--success)" }} />
            )}
          </header>
          <div>
            <div className="kpi-value-md mono">
              {settings.allowLan ? "0.0.0.0" : "127.0.0.1"}:{settings.mixedPort}
            </div>
            <div className="kpi-sub">
              {settings.useClientRules
                ? `多合一模式 · 已启用 ${enabledSubs.length} 个订阅`
                : `单订阅独占 · 共 ${subscriptions.length} 个配置`}
            </div>
          </div>
        </article>
      </section>

      {/* Section 3: Full-Width Real-Time Traffic Speed Chart (Stitch 01_home exact) */}
      <section aria-label="实时流量速率曲线" className="card card-pad" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <div className="section-head-row">
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <h2 className="section-title">实时流量速率</h2>
            <span className="badge badge-neutral">实时监控 · 60 秒窗口</span>
          </div>
          <div className="chart-legend">
            <span className="chart-legend-item">
              <span className="legend-dot" style={{ background: "var(--download)" }} />
              <span style={{ color: "var(--text-sub)" }}>下载:</span>
              <span className="mono" style={{ color: "var(--download)", fontWeight: 500 }}>
                {formatRate(traffic.down)}
              </span>
            </span>
            <span className="chart-legend-item">
              <span className="legend-dot" style={{ background: "var(--upload)" }} />
              <span style={{ color: "var(--text-sub)" }}>上传:</span>
              <span className="mono" style={{ color: "var(--upload)", fontWeight: 500 }}>
                {formatRate(traffic.up)}
              </span>
            </span>
            <span className="chart-legend-item">
              <span style={{ color: "var(--text-sub)" }}>峰值:</span>
              <span className="mono" style={{ color: "var(--text)", fontWeight: 500 }}>
                {formatRate(peakDown)}
              </span>
            </span>
          </div>
        </div>

        <div className="chart-svg-wrap">
          <svg
            viewBox="0 0 1000 220"
            style={{ width: "100%", height: "100%", display: "block", overflow: "visible" }}
            role="img"
            aria-label="过去60秒实时上传与下载速率折线图"
          >
            <defs>
              <linearGradient id="downloadGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="var(--download)" stopOpacity="0.22" />
                <stop offset="100%" stopColor="var(--download)" stopOpacity="0.01" />
              </linearGradient>
              <linearGradient id="uploadGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="var(--upload)" stopOpacity="0.20" />
                <stop offset="100%" stopColor="var(--upload)" stopOpacity="0.01" />
              </linearGradient>
            </defs>

            {/* Horizontal gridlines */}
            <g stroke="var(--border)" strokeWidth="1" strokeDasharray="3 3">
              {yTicks.slice(0, 5).map((t) => (
                <line key={t.y} x1="68" y1={t.y} x2="990" y2={t.y} />
              ))}
            </g>
            <line x1="68" y1="190" x2="990" y2="190" stroke="var(--border)" strokeWidth="1" />

            {/* Vertical subtle gridlines */}
            <g stroke="var(--surface-container)" strokeWidth="1">
              <line x1="298" y1="20" x2="298" y2="190" />
              <line x1="529" y1="20" x2="529" y2="190" />
              <line x1="760" y1="20" x2="760" y2="190" />
              <line x1="990" y1="20" x2="990" y2="190" />
            </g>

            {/* Y-axis labels */}
            <g fill="var(--text-sub)" fontFamily="var(--font-mono)" fontSize="11">
              {yTicks.map((t) => (
                <text key={t.y} x="60" y={t.y + 4} textAnchor="end">
                  {t.label}
                </text>
              ))}
            </g>

            {/* X-axis labels */}
            <g fill="var(--text-sub)" fontFamily="var(--font-mono)" fontSize="11">
              <text x="68" y="210" textAnchor="start">
                60s
              </text>
              <text x="529" y="210" textAnchor="middle">
                30s
              </text>
              <text x="990" y="210" textAnchor="end">
                0s (实时)
              </text>
            </g>

            {/* Download curve */}
            <path d={downCurve.area} fill="url(#downloadGrad)" />
            <path
              d={downCurve.line}
              fill="none"
              stroke="var(--download)"
              strokeWidth="2.5"
              strokeLinecap="round"
            />

            {/* Upload curve */}
            <path d={upCurve.area} fill="url(#uploadGrad)" />
            <path
              d={upCurve.line}
              fill="none"
              stroke="var(--upload)"
              strokeWidth="2"
              strokeLinecap="round"
            />
          </svg>
        </div>
      </section>

      {/* Section 4: Full-Width Quick Node Switcher (4-column grid, Stitch 01_home exact) */}
      <section aria-label="常用代理节点" className="card card-pad" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <div className="section-head-row">
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <h2 className="section-title">常用代理节点</h2>
              {mainGroupProgress && (
                <span className="badge badge-primary mono">
                  <Loader2 size={11} className="is-spinning" />
                  测速 {mainGroupProgress.done}/{mainGroupProgress.total}
                </span>
              )}
            </div>
            <p className="section-sub">
              {hasSubscriptions && mainGroup
                ? `策略组：${mainGroup.name} (${mainGroup.groupType})`
                : core.running
                  ? "当前未导入或未启用任何订阅，所有流量默认直连"
                  : "正在启动 Mihomo 内核..."}
            </p>
          </div>

          {hasSubscriptions && (
            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
              <div role="tablist" aria-label="节点地区筛选" className="seg-tabs">
                {REGIONS.map((r) => (
                  <button
                    key={r}
                    type="button"
                    role="tab"
                    aria-selected={region === r}
                    className={`seg-btn compact ${region === r ? "active-white" : ""}`}
                    onClick={() => setRegion(r)}
                  >
                    {r}
                    {r === "全部" ? ` (${subFilteredCount})` : ""}
                  </button>
                ))}
              </div>
              {showSubFilter && (
                <div style={{ minWidth: 164, maxWidth: 224 }}>
                  <SelectMenu
                    compact
                    ariaLabel="首页订阅筛选"
                    value={activeSubFilter}
                    options={subOptions}
                    onChange={setSubFilter}
                  />
                </div>
              )}
            </div>
          )}
        </div>

        {!hasSubscriptions ? (
          <div className="empty-state-box">
            <span className="empty-state-icon">
              <Rss size={20} />
            </span>
            <div style={{ fontWeight: 600, color: "var(--text)", fontSize: 14 }}>
              暂未导入订阅配置
            </div>
            <div style={{ fontSize: 13 }}>
              导入远程订阅链接或本地 YAML 配置文件后，此处将自动展示策略组与节点列表
            </div>
            <button
              type="button"
              className="btn btn-primary"
              style={{ marginTop: 4 }}
              onClick={() => onGoTab("subscriptions")}
            >
              前往订阅页导入
            </button>
          </div>
        ) : quickNodes.length === 0 ? (
          <div className="empty-state-box" style={{ padding: "24px 16px" }}>
            <div style={{ fontSize: 13 }}>当前地区或搜索条件下没有匹配节点</div>
          </div>
        ) : (
          <div className="node-grid-4 home-node-scroll">
            {quickNodes.map((node) => {
              const selected = mainGroup?.now === node.name;
              const canSelect = mainGroup?.groupType === "Selector";
              const isTesting = testingNodes.has(node.name);
              const d = node.delay;
              const parsed = splitNodePrefix(node.name);
              const sourceLabel = node.subscriptionName || parsed.source;
              const nodeTooltip = [
                parsed.label,
                `协议：${node.nodeType}`,
                sourceLabel ? `订阅来源：${sourceLabel}` : null,
                isTesting
                  ? "状态：正在测速..."
                  : node.nodeType === "Direct"
                    ? "延迟：1 ms"
                    : d && d > 0
                      ? `延迟：${d} ms`
                      : node.alive === false
                        ? "状态：超时"
                        : null,
              ]
                .filter(Boolean)
                .join("\n");
              return (
                <button
                  key={node.name}
                  type="button"
                  className={`node-card ${selected ? "selected" : ""}`}
                  onClick={() => {
                    if (!mainGroup) return;
                    if (canSelect) onSelectProxy(mainGroup.name, node.name);
                    else onTestSingle(node.name);
                  }}
                  title={nodeTooltip}
                >
                  <header className="node-card-head">
                    <span className="node-card-name">
                      {parsed.label}
                    </span>
                    {isTesting ? (
                      <span className="badge badge-testing mono" aria-label="测速中">
                        <Loader2 size={11} className="is-spinning" />
                      </span>
                    ) : (
                      <span
                        className={`${delayBadgeClass(d, node.alive)} mono`}
                        title="点击单独测速"
                        onClick={(e) => {
                          e.stopPropagation();
                          onTestSingle(node.name);
                        }}
                      >
                        {node.nodeType === "Direct"
                          ? "1 ms"
                          : d && d > 0
                            ? `${d} ms`
                            : node.alive === false
                              ? "超时"
                              : "—"}
                      </span>
                    )}
                  </header>
                  <div className="node-card-foot">
                    <span
                      style={{
                        minWidth: 0,
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {sourceLabel
                        ? `${node.nodeType} · ${sourceLabel}`
                        : node.nodeType}
                    </span>
                    {isTesting ? (
                      <Loader2 size={13} className="is-spinning" style={{ color: "var(--primary)", flexShrink: 0 }} />
                    ) : !d || d <= 0 ? (
                      <SignalLow size={15} style={{ color: "var(--text-muted)", flexShrink: 0 }} />
                    ) : d < 100 ? (
                      <SignalHigh size={15} style={{ color: "var(--success)", flexShrink: 0 }} />
                    ) : d < 260 ? (
                      <SignalMedium size={15} style={{ color: "var(--warning)", flexShrink: 0 }} />
                    ) : (
                      <SignalLow size={15} style={{ color: "var(--error)", flexShrink: 0 }} />
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}

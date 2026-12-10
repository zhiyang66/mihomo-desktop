import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Filter, Pause, Play, PlusCircle, X } from "lucide-react";
import type {
  ConnectionItem,
  ConnectionsSnapshot,
  TrafficSnapshot,
} from "../types";

export type ClosedConnectionItem = ConnectionItem & { closedAt?: number };

type RouteFilter = "all" | "proxy" | "direct" | "reject";
type SortBy = "newest" | "rate" | "traffic";

interface ConnectionsViewProps {
  snapshot: ConnectionsSnapshot;
  closedConnections: ClosedConnectionItem[];
  traffic: TrafficSnapshot;
  paused: boolean;
  searchQuery: string;
  onTogglePause: () => void;
  onCloseOne: (id: string) => void;
  onQuickCreateRule?: (host: string) => void;
  onRequestCloseAll: () => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatRate(bps: number): string {
  if (bps < 1024) return `${Math.max(0, Math.round(bps))} B/s`;
  if (bps < 1024 * 1024) return `${(bps / 1024).toFixed(0)} KB/s`;
  return `${(bps / (1024 * 1024)).toFixed(1)} MB/s`;
}

function formatDuration(iso: string, endMs?: number): string {
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return "—";
  const sec = Math.max(0, Math.floor(((endMs ?? Date.now()) - ts) / 1000));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h > 0) {
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function isIpLiteral(host: string): boolean {
  const h = host.trim();
  if (!h) return true;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(h)) return true;
  return h.includes(":") && /^\[?[0-9a-fA-F:]+\]?$/.test(h);
}

function formatHostPort(host: string, dstPort: string): string {
  const h = host.trim();
  const p = dstPort.trim();
  if (!p) return h;
  if (h.includes(":") && !h.startsWith("[")) return `[${h}]:${p}`;
  return `${h}:${p}`;
}

function parseOutbound(chains: string[]): {
  isDirect: boolean;
  isReject: boolean;
  nodeLabel: string;
  groupPath: string;
  fullText: string;
} {
  const cleaned = chains
    .map((item) => item.replace(/^\[[^\]]+\]\s*/, "").trim() || item.trim())
    .filter(Boolean);

  if (cleaned.length === 0) {
    return {
      isDirect: true,
      isReject: false,
      nodeLabel: "Direct 本地直连",
      groupPath: "",
      fullText: "Direct 本地直连",
    };
  }

  const last = cleaned[cleaned.length - 1];
  const lastUpper = last.toUpperCase();
  const isDirect = lastUpper === "DIRECT";
  const isReject = lastUpper === "REJECT" || lastUpper === "REJECT-DROP";
  const parents = cleaned.slice(0, -1);
  const groupPath = parents.join(" ▸ ");
  const nodeLabel = isDirect
    ? "Direct 本地直连"
    : isReject
      ? "REJECT 已拦截"
      : last;

  return {
    isDirect,
    isReject,
    nodeLabel,
    groupPath,
    fullText: cleaned.join(" ▸ "),
  };
}

/**
 * Classifies low-level system/kernel background DIRECT traffic (e.g. Mihomo DoH/relay,
 * NTP clock sync, DNS port 53, nameless raw-IP TUN/Tailscale UDP tunnels) so the default
 * Connections table stays readable. Proxy and Reject traffic is NEVER treated as noise.
 */
function isSystemNoise(c: ConnectionItem): boolean {
  const { isDirect } = parseOutbound(c.chains);
  if (!isDirect) return false;

  const proc = c.process.trim().toLowerCase();
  const host = c.host.trim().toLowerCase();
  const port = c.dstPort.trim();

  // Mihomo kernel's own relay / health-check / DoH sockets
  if (proc.includes("mihomo")) return true;

  // Standard DNS / mDNS / NTP system utility sockets
  if (
    port === "53" ||
    port === "123" ||
    port === "5353" ||
    host === "dns.alidns.com" ||
    host === "doh.pub" ||
    host === "dns.google" ||
    host === "cloudflare-dns.com"
  ) {
    return true;
  }

  // Nameless raw-IP TUN/UDP sockets (e.g. Tailscale/WireGuard NAT, P2P, OS probes)
  if (!proc && isIpLiteral(host)) {
    return true;
  }

  // Empty rule + no process direct kernel noise
  if (!proc && !c.rule && !c.rulePayload) {
    return true;
  }

  return false;
}

function formatProcessLabel(c: ConnectionItem): string {
  if (c.process.trim()) return c.process;
  if (c.connType === "Tun") return "系统 / TUN 底层";
  return c.connType || "系统进程";
}

export function ConnectionsView({
  snapshot,
  closedConnections,
  traffic,
  paused,
  searchQuery,
  onTogglePause,
  onCloseOne,
  onQuickCreateRule,
  onRequestCloseAll,
}: ConnectionsViewProps) {
  const [tab, setTab] = useState<"active" | "closed">("active");
  const [routeFilter, setRouteFilter] = useState<RouteFilter>("all");
  const [hideNoise, setHideNoise] = useState(true);
  const [sortBy, setSortBy] = useState<SortBy>("newest");

  // Track per-connection download/upload deltas to display live rate column
  const prevRef = useRef<Map<string, { down: number; up: number; ts: number }>>(new Map());
  const [rates, setRates] = useState<Record<string, { down: number; up: number }>>({});

  useEffect(() => {
    const now = Date.now();
    const nextRates: Record<string, { down: number; up: number }> = {};
    const nextMap = new Map<string, { down: number; up: number; ts: number }>();

    for (const c of snapshot.connections) {
      const prev = prevRef.current.get(c.id);
      if (prev) {
        const dt = Math.max(0.5, (now - prev.ts) / 1000);
        nextRates[c.id] = {
          down: Math.max(0, (c.download - prev.down) / dt),
          up: Math.max(0, (c.upload - prev.up) / dt),
        };
      } else {
        nextRates[c.id] = { down: 0, up: 0 };
      }
      nextMap.set(c.id, { down: c.download, up: c.upload, ts: now });
    }
    prevRef.current = nextMap;
    setRates(nextRates);
  }, [snapshot.connections]);

  const baseList = tab === "active" ? snapshot.connections : closedConnections;
  const effectiveSortBy: SortBy = tab === "closed" && sortBy === "rate" ? "newest" : sortBy;

  const matchesSearch = (c: ConnectionItem, q: string) =>
    !q ||
    c.host.toLowerCase().includes(q) ||
    c.dstPort.toLowerCase().includes(q) ||
    c.process.toLowerCase().includes(q) ||
    c.rule.toLowerCase().includes(q) ||
    c.rulePayload.toLowerCase().includes(q) ||
    c.chains.join(" ").toLowerCase().includes(q);

  const stats = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    let proxy = 0;
    let direct = 0;
    let reject = 0;
    let noise = 0;
    let searchMatchedNoise = 0;
    for (const c of baseList) {
      const { isDirect, isReject } = parseOutbound(c.chains);
      const noisy = isSystemNoise(c);
      if (noisy) {
        noise += 1;
        if (q && matchesSearch(c, q)) searchMatchedNoise += 1;
      }
      if (hideNoise && noisy) continue;
      if (isDirect) direct += 1;
      else if (isReject) reject += 1;
      else proxy += 1;
    }
    return {
      visibleTotal: proxy + direct + reject,
      proxy,
      direct,
      reject,
      noise,
      searchMatchedNoise,
    };
  }, [baseList, hideNoise, searchQuery]);

  const rows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = baseList.filter((c) => {
      if (hideNoise && isSystemNoise(c)) return false;
      const { isDirect, isReject } = parseOutbound(c.chains);
      if (routeFilter === "proxy" && (isDirect || isReject)) return false;
      if (routeFilter === "direct" && !isDirect) return false;
      if (routeFilter === "reject" && !isReject) return false;
      return matchesSearch(c, q);
    });

    if (effectiveSortBy === "newest") {
      return filtered;
    }

    const sorted = [...filtered];
    if (effectiveSortBy === "rate") {
      sorted.sort((a, b) => {
        const ra = (rates[a.id]?.down ?? 0) + (rates[a.id]?.up ?? 0);
        const rb = (rates[b.id]?.down ?? 0) + (rates[b.id]?.up ?? 0);
        if (rb !== ra) return rb - ra;
        return b.download + b.upload - (a.download + a.upload);
      });
    } else if (effectiveSortBy === "traffic") {
      sorted.sort(
        (a, b) => b.download + b.upload - (a.download + a.upload)
      );
    }
    return sorted;
  }, [baseList, hideNoise, routeFilter, searchQuery, effectiveSortBy, rates]);

  return (
    <div className="workspace-inner">
      {/* Section 1: Connections Control Bar */}
      <section aria-label="连接状态与操作" className="card home-toolbar">
        <div className="home-toolbar-left">
          <div role="tablist" aria-label="连接状态" className="seg-tabs">
            <button
              type="button"
              role="tab"
              aria-selected={tab === "active"}
              className={`seg-btn mono ${tab === "active" ? "active-blue" : ""}`}
              onClick={() => setTab("active")}
            >
              活跃连接 ({snapshot.connections.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "closed"}
              className={`seg-btn mono ${tab === "closed" ? "active-blue" : ""}`}
              onClick={() => setTab("closed")}
            >
              已关闭 ({closedConnections.length})
            </button>
          </div>

          <div className="rate-inline">
            <span
              style={{
                color: "var(--download)",
                display: "inline-flex",
                alignItems: "center",
                gap: 3,
              }}
            >
              <ArrowDown size={15} />
              <span>{formatRate(traffic.down)}</span>
            </span>
            <span style={{ color: "var(--border)" }}>·</span>
            <span
              style={{
                color: "var(--upload)",
                display: "inline-flex",
                alignItems: "center",
                gap: 3,
              }}
            >
              <ArrowUp size={15} />
              <span>{formatRate(traffic.up)}</span>
            </span>
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={onTogglePause}
          >
            {paused ? (
              <Play size={15} style={{ color: "var(--success)" }} />
            ) : (
              <Pause size={15} style={{ color: "var(--text-sub)" }} />
            )}
            <span>{paused ? "继续刷新" : "暂停刷新"}</span>
          </button>

          <button
            type="button"
            className="btn btn-soft-danger"
            disabled={snapshot.connections.length === 0}
            onClick={onRequestCloseAll}
          >
            <X size={15} />
            <span>全部断开</span>
          </button>
        </div>
      </section>

      {/* Section 2: Filter Bar + 8-Column Connections Table */}
      <section aria-label="连接列表" className="card" style={{ overflow: "hidden" }}>
        <div className="conn-filter-bar">
          <div className="conn-filter-left">
            <div className="seg-tabs" role="group" aria-label="流量类型筛选">
              <button
                type="button"
                className={`seg-btn mono ${routeFilter === "all" ? "active-white" : ""}`}
                onClick={() => setRouteFilter("all")}
              >
                全部 ({stats.visibleTotal})
              </button>
              <button
                type="button"
                className={`seg-btn mono ${routeFilter === "proxy" ? "active-blue" : ""}`}
                onClick={() => setRouteFilter("proxy")}
              >
                仅代理 ({stats.proxy})
              </button>
              <button
                type="button"
                className={`seg-btn mono ${routeFilter === "direct" ? "active-white" : ""}`}
                onClick={() => setRouteFilter("direct")}
              >
                仅直连 ({stats.direct})
              </button>
              {(stats.reject > 0 || routeFilter === "reject") && (
                <button
                  type="button"
                  className={`seg-btn mono ${routeFilter === "reject" ? "active-white" : ""}`}
                  onClick={() => setRouteFilter("reject")}
                >
                  已拦截 ({stats.reject})
                </button>
              )}
            </div>

            <button
              type="button"
              className={`conn-noise-btn ${hideNoise ? "active" : ""}`}
              onClick={() => setHideNoise((v) => !v)}
              title="过滤 Mihomo 内核自身连接、DNS/NTP 系统心跳及无进程名的纯 IP TUN 底层包（绝不隐藏任何代理连接）"
            >
              <Filter size={13} />
              <span>
                {hideNoise
                  ? stats.noise > 0
                    ? `已过滤底层噪音 (${stats.noise})`
                    : "过滤底层噪音"
                  : `显示全部底层连接 (${stats.noise})`}
              </span>
            </button>
          </div>

          <div className="conn-filter-right">
            <span className="conn-sort-label">排序</span>
            <div className="seg-tabs" role="group" aria-label="连接排序方式">
              <button
                type="button"
                className={`seg-btn ${effectiveSortBy === "newest" ? "active-white" : ""}`}
                onClick={() => setSortBy("newest")}
              >
                最新
              </button>
              {tab === "active" && (
                <button
                  type="button"
                  className={`seg-btn ${effectiveSortBy === "rate" ? "active-white" : ""}`}
                  onClick={() => setSortBy("rate")}
                >
                  速率
                </button>
              )}
              <button
                type="button"
                className={`seg-btn ${effectiveSortBy === "traffic" ? "active-white" : ""}`}
                onClick={() => setSortBy("traffic")}
              >
                流量
              </button>
            </div>
          </div>
        </div>

        <div className="table-scroll tall">
          <table className="data-table">
            <thead>
              <tr>
                <th>目标主机 / 进程</th>
                <th>协议</th>
                <th>匹配规则</th>
                <th>节点 / 出站链路</th>
                <th>实时速率</th>
                <th>流量</th>
                <th>时长</th>
                <th style={{ textAlign: "right" }}>操作</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 ? (
                <tr>
                  <td
                    colSpan={8}
                    style={{
                      textAlign: "center",
                      padding: "40px 16px",
                      color: "var(--text-sub)",
                      fontSize: 13,
                    }}
                  >
                    <div>
                      {baseList.length === 0
                        ? tab === "active"
                          ? "当前暂无活跃连接"
                          : "暂无已关闭的历史连接记录"
                        : "当前筛选条件下没有匹配的连接"}
                    </div>
                    {hideNoise && (stats.searchMatchedNoise > 0 || stats.noise > 0) && (
                      <button
                        type="button"
                        className="text-link"
                        style={{ marginTop: 8 }}
                        onClick={() => {
                          setHideNoise(false);
                          setRouteFilter("all");
                        }}
                      >
                        {searchQuery.trim() && stats.searchMatchedNoise > 0
                          ? `另有 ${stats.searchMatchedNoise} 条符合搜索的底层直连被过滤 · 点此显示`
                          : `显示被过滤的 ${stats.noise} 条底层直连记录`}
                      </button>
                    )}
                  </td>
                </tr>
              ) : (
                rows.map((c) => {
                  const outbound = parseOutbound(c.chains);
                  const ruleText = c.rulePayload
                    ? `${c.rule},${c.rulePayload}`
                    : c.rule || "MATCH";
                  const r = rates[c.id] || { down: 0, up: 0 };

                  const endpoint = formatHostPort(c.host, c.dstPort);

                  return (
                    <tr key={`${c.id}-${c.start}`}>
                      <td>
                        <div
                          style={{ display: "flex", flexDirection: "column", gap: 2 }}
                          title={`${endpoint}${c.process ? ` (${c.process})` : ""}`}
                        >
                          <span
                            className="mono conn-cell-host"
                            style={{ fontSize: 13, fontWeight: 500, color: "var(--text)" }}
                          >
                            {endpoint}
                          </span>
                          <span
                            className="conn-cell-host"
                            style={{ fontSize: 11, color: "var(--text-sub)" }}
                          >
                            {formatProcessLabel(c)}
                          </span>
                        </div>
                      </td>

                      <td>
                        <span
                          className={`tag-square mono ${
                            c.network === "UDP" ? "badge-warning" : "badge-neutral"
                          }`}
                        >
                          {c.network || "TCP"}
                        </span>
                      </td>

                      <td>
                        <span
                          className="mono conn-cell-rule"
                          title={ruleText}
                        >
                          {ruleText}
                        </span>
                      </td>

                      <td>
                        <div
                          className="conn-outbound-cell"
                          title={outbound.fullText}
                        >
                          <span
                            className="conn-node-name"
                            style={{
                              color: outbound.isDirect
                                ? "var(--success-fg)"
                                : outbound.isReject
                                  ? "var(--error-fg)"
                                  : "var(--primary)",
                            }}
                          >
                            {outbound.nodeLabel}
                          </span>
                          {outbound.groupPath && (
                            <span className="conn-chain-path">
                              {outbound.groupPath}
                            </span>
                          )}
                        </div>
                      </td>

                      <td className="mono" style={{ fontSize: 11, whiteSpace: "nowrap" }}>
                        <div style={{ display: "flex", flexDirection: "column" }}>
                          <span style={{ color: "var(--download)" }}>
                            ↓ {formatRate(r.down)}
                          </span>
                          <span style={{ color: "var(--upload)" }}>
                            ↑ {formatRate(r.up)}
                          </span>
                        </div>
                      </td>

                      <td
                        className="mono"
                        style={{
                          fontSize: 11,
                          color: "var(--text)",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {formatBytes(c.download + c.upload)}
                      </td>

                      <td
                        className="mono"
                        style={{
                          fontSize: 11,
                          color: "var(--text-sub)",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {formatDuration(
                          c.start,
                          tab === "closed"
                            ? (c as ClosedConnectionItem).closedAt
                            : undefined
                        )}
                      </td>

                      <td style={{ textAlign: "right" }}>
                        <div className="conn-row-actions">
                          {onQuickCreateRule && c.host.trim() && (
                            <button
                              type="button"
                              className="win-btn"
                              title={`为 ${c.host} 快速创建分流规则`}
                              aria-label={`为 ${c.host} 创建规则`}
                              onClick={() => onQuickCreateRule(c.host)}
                            >
                              <PlusCircle size={14} />
                            </button>
                          )}
                          {tab === "active" ? (
                            <button
                              type="button"
                              className="win-btn close"
                              title="断开连接"
                              aria-label="断开连接"
                              onClick={() => onCloseOne(c.id)}
                            >
                              <X size={15} />
                            </button>
                          ) : (
                            <span style={{ fontSize: 11, color: "var(--text-muted)", paddingLeft: 4 }}>
                              已关闭
                            </span>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Pause, Play, X } from "lucide-react";
import type {
  ConnectionItem,
  ConnectionsSnapshot,
  TrafficSnapshot,
} from "../types";

export type ClosedConnectionItem = ConnectionItem & { closedAt?: number };

interface ConnectionsViewProps {
  snapshot: ConnectionsSnapshot;
  closedConnections: ClosedConnectionItem[];
  traffic: TrafficSnapshot;
  paused: boolean;
  searchQuery: string;
  onTogglePause: () => void;
  onCloseOne: (id: string) => void;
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

export function ConnectionsView({
  snapshot,
  closedConnections,
  traffic,
  paused,
  searchQuery,
  onTogglePause,
  onCloseOne,
  onRequestCloseAll,
}: ConnectionsViewProps) {
  const [tab, setTab] = useState<"active" | "closed">("active");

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

  const rows = useMemo(() => {
    const list = tab === "active" ? snapshot.connections : closedConnections;
    const q = searchQuery.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (c) =>
        c.host.toLowerCase().includes(q) ||
        c.process.toLowerCase().includes(q) ||
        c.rule.toLowerCase().includes(q) ||
        c.rulePayload.toLowerCase().includes(q) ||
        c.chains.join(" ").toLowerCase().includes(q)
    );
  }, [tab, snapshot.connections, closedConnections, searchQuery]);

  return (
    <div className="workspace-inner">
      {/* Section 1: Connections Control Bar (Stitch 04_connections exact) */}
      <section aria-label="连接状态与筛选" className="card home-toolbar">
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

      {/* Section 2: 8-Column Connections Table (Stitch 04_connections exact) */}
      <section aria-label="连接列表" className="card" style={{ overflow: "hidden" }}>
        <div className="table-scroll tall">
          <table className="data-table">
            <thead>
              <tr>
                <th>目标主机 / 进程</th>
                <th>协议</th>
                <th>匹配规则</th>
                <th>出站链路</th>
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
                    {tab === "active"
                      ? "当前暂无活跃连接"
                      : "暂无已关闭的历史连接记录"}
                  </td>
                </tr>
              ) : (
                rows.map((c) => {
                  // Backend (mihomo.rs) already reverses Mihomo's leaf-first chains to [root_group, ..., leaf_node]
                  const chainList = c.chains.map((item) =>
                    item.replace(/^\[[^\]]+\]\s*/, "")
                  );
                  const chainText = chainList.join(" ▸ ") || "DIRECT";
                  const isDirect =
                    chainText === "DIRECT" || chainList.every((x) => x === "DIRECT");
                  const ruleText = c.rulePayload
                    ? `${c.rule},${c.rulePayload}`
                    : c.rule || "MATCH";
                  const r = rates[c.id] || { down: 0, up: 0 };

                  return (
                    <tr key={`${c.id}-${c.start}`}>
                      <td>
                        <div
                          style={{ display: "flex", flexDirection: "column" }}
                          title={`${c.host}:${c.dstPort}${c.process ? ` (${c.process})` : ""}`}
                        >
                          <span
                            className="mono conn-cell-host"
                            style={{ fontSize: 13, fontWeight: 500, color: "var(--text)" }}
                          >
                            {c.host}:{c.dstPort}
                          </span>
                          <span
                            className="conn-cell-host"
                            style={{ fontSize: 11, color: "var(--text-sub)" }}
                          >
                            {c.process || c.connType || "系统进程"}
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
                          className="mono"
                          style={{
                            fontSize: 11,
                            color: "var(--text-sub)",
                            maxWidth: 200,
                            display: "inline-block",
                            whiteSpace: "nowrap",
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                          }}
                          title={ruleText}
                        >
                          {ruleText}
                        </span>
                      </td>

                      <td>
                        <span
                          className="conn-cell-chain"
                          style={{
                            fontSize: 13,
                            fontWeight: 500,
                            color: isDirect
                              ? "var(--success-fg)"
                              : "var(--primary)",
                          }}
                          title={isDirect ? "Direct 本地直连" : chainText}
                        >
                          {isDirect ? "Direct 本地直连" : chainText}
                        </span>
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
                          <span style={{ fontSize: 11, color: "var(--text-muted)" }}>
                            已关闭
                          </span>
                        )}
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

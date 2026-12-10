import { useState } from "react";
import {
  Code2,
  Copy,
  Download,
  FolderOpen,
  Link2,
  RefreshCw,
  Rss,
  Trash2,
} from "lucide-react";
import type { Subscription, SubscriptionTrafficInfo } from "../types";

interface SubscriptionsViewProps {
  subscriptions: Subscription[];
  providerCounts: Record<string, number>;
  subscriptionInfos?: Record<string, SubscriptionTrafficInfo>;
  useClientRules: boolean;
  activeSingleSubId?: string | null;
  searchQuery: string;
  refreshing: boolean;
  refreshingSubId: string | null;
  onImportUrl: (url: string) => Promise<boolean>;
  onOpenLocalImport: () => void;
  onRefreshAll: () => void;
  onRefreshOne: (id: string) => void;
  onToggleMultiSub: (id: string, enabled: boolean) => void;
  onActivateSingleSub: (id: string) => void;
  onEditYaml: (sub: Subscription) => void;
  onRequestDelete: (sub: Subscription) => void;
  onToggleClientRules?: (enable: boolean) => void;
  onCopyUrl?: (url: string, name: string) => void;
  onGoSettings: () => void;
}

function maskUrl(raw: string): string {
  if (!raw) return "";
  if (!raw.startsWith("http")) return raw;
  const idx = raw.indexOf("?");
  if (idx > 0) return `${raw.slice(0, Math.min(idx + 12, raw.length))}••••`;
  return raw;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes < 1024 * 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
  }
  return `${(bytes / (1024 * 1024 * 1024 * 1024)).toFixed(2)} TB`;
}

function formatExpireDetail(expireSec: number): {
  text: string;
  tone: "normal" | "warn" | "danger";
} {
  if (!Number.isFinite(expireSec) || expireSec <= 0) {
    return { text: "长期有效", tone: "normal" };
  }
  // Normalize accidental 13-digit millisecond timestamps cleanly
  const ms = expireSec > 1e12 ? expireSec : expireSec * 1000;
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) {
    return { text: "长期有效", tone: "normal" };
  }
  const now = new Date();
  const diffMs = ms - now.getTime();
  const dateStr = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  if (diffMs <= 0) {
    return { text: `已过期 (${dateStr})`, tone: "danger" };
  }
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (sameDay || diffMs < 86_400_000) {
    return { text: `今日到期 (${dateStr})`, tone: "danger" };
  }
  const days = Math.ceil(diffMs / 86_400_000);
  if (days <= 7) {
    return { text: `${dateStr} 到期 · 剩 ${days} 天`, tone: "warn" };
  }
  return { text: `${dateStr} 到期 · 剩 ${days} 天`, tone: "normal" };
}

export function SubscriptionsView({
  subscriptions,
  providerCounts,
  subscriptionInfos = {},
  useClientRules,
  activeSingleSubId,
  searchQuery,
  refreshing,
  refreshingSubId,
  onImportUrl,
  onOpenLocalImport,
  onRefreshAll,
  onRefreshOne,
  onToggleMultiSub,
  onActivateSingleSub,
  onEditYaml,
  onRequestDelete,
  onToggleClientRules,
  onCopyUrl,
  onGoSettings,
}: SubscriptionsViewProps) {
  const [urlInput, setUrlInput] = useState("");
  const [importing, setImporting] = useState(false);

  const effectiveSingleId =
    subscriptions.find((s) => s.id === activeSingleSubId)?.id ||
    subscriptions.find((s) => s.enabled)?.id ||
    subscriptions[0]?.id;

  const hasRefreshableSub = useClientRules
    ? subscriptions.some((s) => s.enabled && s.kind === "http")
    : subscriptions.some((s) => s.id === effectiveSingleId && s.kind === "http");

  const filtered = subscriptions.filter((s) => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      s.name.toLowerCase().includes(q) || s.url.toLowerCase().includes(q)
    );
  });

  const handleImport = async () => {
    const trimmed = urlInput.trim();
    if (!trimmed) return;
    setImporting(true);
    try {
      const ok = await onImportUrl(trimmed);
      if (ok) setUrlInput("");
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="workspace-inner">
      {/* Section 1: Import Subscription Bar (Stitch 03_subscriptions exact) */}
      <section aria-label="导入与更新订阅" className="card sub-import-bar">
        <label
          style={{
            flex: 1,
            minWidth: 280,
            position: "relative",
            display: "flex",
            alignItems: "center",
          }}
        >
          <Link2
            size={16}
            style={{
              position: "absolute",
              left: 12,
              color: "var(--text-sub)",
              pointerEvents: "none",
            }}
          />
          <input
            type="url"
            className="input"
            style={{ width: "100%", paddingLeft: 36 }}
            value={urlInput}
            onChange={(e) => setUrlInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void handleImport();
            }}
            placeholder="输入订阅链接 (支持 Clash / Mihomo YAML 配置文件)..."
          />
        </label>

        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <button
            type="button"
            className="btn btn-primary"
            disabled={importing || !urlInput.trim()}
            onClick={() => void handleImport()}
          >
            <Download size={15} />
            <span>{importing ? "导入中..." : "导入订阅"}</span>
          </button>

          <button
            type="button"
            className="btn btn-secondary"
            onClick={onOpenLocalImport}
          >
            <FolderOpen size={15} style={{ color: "var(--text-sub)" }} />
            <span>本地配置</span>
          </button>

          <button
            type="button"
            className="btn btn-secondary"
            disabled={refreshing || !hasRefreshableSub}
            onClick={onRefreshAll}
            title={hasRefreshableSub ? "刷新当前已启用的远程订阅" : "暂无可刷新的已启用远程订阅"}
          >
            <RefreshCw
              size={15}
              className={refreshing ? "is-spinning" : ""}
              style={{ color: "var(--primary)" }}
            />
            <span>全部更新</span>
          </button>
        </div>
      </section>

      {/* Section 2: White Multi-Subscription Mode Bar (Stitch 03_subscriptions exact) */}
      <section aria-label="订阅启用模式" className="card sub-mode-bar">
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            gap: 8,
          }}
        >
          <span
            className={`badge ${useClientRules ? "badge-success" : "badge-neutral"}`}
          >
            {useClientRules ? "多订阅合并已开启" : "单订阅独占模式"}
          </span>
          <span style={{ fontSize: 13, color: "var(--text-sub)" }}>
            {useClientRules
              ? "当前使用客户端代理规则与分组，可同时启用多个订阅并合并节点池自动测速切换"
              : "当前沿用单个订阅自带的分组与规则，仅可激活一个订阅配置"}
          </span>
        </div>

        {onToggleClientRules ? (
          <div style={{ display: "inline-flex", alignItems: "center", gap: 10 }}>
            <span style={{ fontSize: 12.5, fontWeight: 500, color: "var(--text)" }}>
              多合一模式
            </span>
            <button
              type="button"
              role="switch"
              aria-label="切换多合一模式"
              aria-checked={useClientRules}
              className="switch sm"
              onClick={() => onToggleClientRules(!useClientRules)}
            >
              <span className="switch-thumb" />
            </button>
          </div>
        ) : (
          <button type="button" className="text-link" onClick={onGoSettings}>
            前往设置调整
          </button>
        )}
      </section>

      {/* Section 3: 2-Column Subscription Cards Grid (Stitch 03_subscriptions exact) */}
      {filtered.length === 0 ? (
        <section className="card empty-state-box">
          <span className="empty-state-icon">
            <Rss size={22} />
          </span>
          <div style={{ fontWeight: 600, fontSize: 15, color: "var(--text)" }}>
            {subscriptions.length === 0 ? "尚未导入任何订阅" : "没有匹配的订阅配置"}
          </div>
          <div style={{ fontSize: 13 }}>
            在上方输入 Clash / Mihomo 订阅链接点击「导入订阅」，或点击「本地配置」上传本地 YAML 文件
          </div>
          <button
            type="button"
            className="btn btn-primary"
            style={{ marginTop: 4 }}
            onClick={onOpenLocalImport}
          >
            <FolderOpen size={15} />
            <span>上传本地 YAML 配置</span>
          </button>
        </section>
      ) : (
        <section aria-label="订阅列表" className="sub-grid">
          {filtered.map((sub) => {
            const isActive = useClientRules
              ? sub.enabled
              : sub.id === effectiveSingleId;
            const nodeCount = providerCounts[sub.id] ?? 0;
            const info = subscriptionInfos[sub.id] ?? sub.trafficInfo ?? undefined;
            const usedBytes = info ? info.upload + info.download : 0;
            const totalBytes = info?.total ?? 0;
            const hasQuota = totalBytes > 0;
            const remainingBytes = hasQuota
              ? Math.max(0, totalBytes - usedBytes)
              : typeof info?.remainingBytes === "number"
                ? Math.max(0, info.remainingBytes)
                : 0;
            const hasRemainingOnly =
              !hasQuota && typeof info?.remainingBytes === "number";
            const hasUsedUnlimited = !hasQuota && !hasRemainingOnly && usedBytes > 0;
            const hasExpire = Boolean(info && info.expire > 0);
            const hasAnyTraffic = hasQuota || hasRemainingOnly || hasUsedUnlimited || hasExpire;
            const usedPct = hasQuota
              ? Math.min(100, Number(((usedBytes / totalBytes) * 100).toFixed(1)))
              : 0;
            const expireMeta = info ? formatExpireDetail(info.expire) : null;
            const trafficTooltip = info
              ? [
                  info.upload > 0 ? `已上传：${formatBytes(info.upload)}` : null,
                  info.download > 0 ? `已下载：${formatBytes(info.download)}` : null,
                  hasQuota ? `套餐总量：${formatBytes(totalBytes)}` : null,
                  hasQuota || hasRemainingOnly
                    ? `剩余可用：${formatBytes(remainingBytes)}`
                    : null,
                  expireMeta ? `有效期：${expireMeta.text}` : null,
                ]
                  .filter(Boolean)
                  .join("\n")
              : undefined;
            const intervalHours = Math.max(1, Math.round(sub.interval / 3600));
            const barPct = hasQuota
              ? Math.max(2, usedPct)
              : nodeCount > 0
                ? Math.min(100, Math.max(18, nodeCount * 2))
                : isActive
                  ? 25
                  : 8;
            const pctTone =
              usedPct >= 95 ? "danger" : usedPct >= 80 ? "warn" : "normal";

            return (
              <article
                key={sub.id}
                className={`card sub-card ${isActive ? "active" : ""}`}
              >
                <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                  <header
                    style={{
                      display: "flex",
                      alignItems: "flex-start",
                      justifyContent: "space-between",
                      gap: 12,
                    }}
                  >
                    <div
                      style={{
                        display: "flex",
                        flexDirection: "column",
                        gap: 3,
                        minWidth: 0,
                        flex: 1,
                      }}
                    >
                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: 8,
                          flexWrap: "wrap",
                        }}
                      >
                        <h2
                          style={{
                            margin: 0,
                            fontSize: 18,
                            fontWeight: 600,
                            lineHeight: "26px",
                            color: "var(--text)",
                          }}
                        >
                          {sub.name}
                        </h2>
                        {isActive && (
                          <span className="badge badge-success">
                            {useClientRules ? "已启用" : "使用中"}
                          </span>
                        )}
                        {sub.kind === "file" && (
                          <span className="badge badge-neutral">本地文件</span>
                        )}
                        {sub.role === "backup" && (
                          <span className="badge badge-primary">备用池</span>
                        )}
                      </div>
                      <p
                        className="mono"
                        style={{
                          margin: 0,
                          fontSize: 11,
                          color: "var(--text-sub)",
                          whiteSpace: "nowrap",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                        }}
                        title={sub.url}
                      >
                        {maskUrl(sub.url)}
                      </p>
                    </div>

                    <span
                      className={`tag-square mono ${
                        isActive ? "badge-white-outline" : "badge-neutral"
                      }`}
                      style={{ flexShrink: 0 }}
                    >
                      {nodeCount > 0 ? `${nodeCount} 节点` : isActive ? "已就绪" : "待加载"}
                    </span>
                  </header>

                  {/* Subscription Traffic & Metadata Inset Box */}
                  {sub.kind === "file" && !hasAnyTraffic ? (
                    <div className="sub-inset-box">
                      <div className="summary-row">
                        <span style={{ fontSize: 13, color: "var(--text-sub)" }}>
                          配置类型：
                          <strong style={{ color: "var(--text)", fontWeight: 600 }}>
                            本地自定义 YAML
                          </strong>
                        </span>
                        <span className="mono" style={{ fontSize: 11, color: "var(--text-sub)" }}>
                          {sub.role === "backup" ? "备用订阅" : "主力订阅"}
                        </span>
                      </div>
                      <div className="summary-row" style={{ paddingTop: 2 }}>
                        <span style={{ fontSize: 11, color: "var(--text-sub)" }}>
                          未检测到流量配额信息
                        </span>
                        <span style={{ fontSize: 11, color: "var(--text-sub)" }}>
                          更新于 {sub.updatedAt || "刚刚"}
                        </span>
                      </div>
                    </div>
                  ) : (
                    <div className="sub-inset-box" title={trafficTooltip}>
                      <div className="summary-row">
                        <span style={{ fontSize: 13, color: "var(--text-sub)" }}>
                          {hasQuota ? (
                            <>
                              已用{" "}
                              <strong
                                className="mono"
                                style={{ color: "var(--text)", fontWeight: 600 }}
                              >
                                {formatBytes(usedBytes)}
                              </strong>{" "}
                              <span className="mono">/ {formatBytes(totalBytes)}</span>
                            </>
                          ) : hasRemainingOnly ? (
                            <>
                              剩余流量{" "}
                              <strong
                                className="mono"
                                style={{ color: "var(--text)", fontWeight: 600 }}
                              >
                                {formatBytes(remainingBytes)}
                              </strong>
                            </>
                          ) : hasUsedUnlimited ? (
                            <>
                              已用流量{" "}
                              <strong
                                className="mono"
                                style={{ color: "var(--text)", fontWeight: 600 }}
                              >
                                {formatBytes(usedBytes)}
                              </strong>{" "}
                              <span style={{ fontSize: 11.5 }}>(不限总量)</span>
                            </>
                          ) : (
                            <>
                              节点池状态{" "}
                              <strong
                                className="mono"
                                style={{ color: "var(--text)", fontWeight: 600 }}
                              >
                                {nodeCount > 0
                                  ? `${nodeCount} 个可用节点`
                                  : isActive
                                    ? "已挂载 Provider"
                                    : "未启用"}
                              </strong>
                            </>
                          )}
                        </span>
                        <div className="sub-traffic-right">
                          {hasQuota && (
                            <span
                              className={`sub-remaining-pill mono ${pctTone !== "normal" ? pctTone : ""}`}
                            >
                              剩 {formatBytes(remainingBytes)}
                            </span>
                          )}
                          <span
                            className="mono"
                            style={{
                              fontSize: 11,
                              fontWeight: 600,
                              color:
                                hasQuota && pctTone === "danger"
                                  ? "var(--error)"
                                  : hasQuota && pctTone === "warn"
                                    ? "var(--warning-fg)"
                                    : "var(--primary)",
                            }}
                          >
                            {hasQuota
                              ? `${usedPct}%`
                              : sub.kind === "file"
                                ? "本地"
                                : sub.role === "backup"
                                  ? "备用"
                                  : "主力"}
                          </span>
                        </div>
                      </div>
                      {(hasQuota || (!hasRemainingOnly && !hasUsedUnlimited && sub.kind === "http")) && (
                        <div className="progress-track lg">
                          <div
                            className={`progress-fill ${
                              hasQuota && pctTone === "danger"
                                ? "danger"
                                : hasQuota && pctTone === "warn"
                                  ? "warn"
                                  : ""
                            }`}
                            style={{ width: `${barPct}%` }}
                          />
                        </div>
                      )}
                      <div className="summary-row" style={{ paddingTop: 2 }}>
                        <span
                          className={`sub-expire-text ${expireMeta && expireMeta.tone !== "normal" ? expireMeta.tone : ""}`}
                        >
                          {hasAnyTraffic && expireMeta
                            ? expireMeta.text
                            : isActive
                              ? "参与节点池调度"
                              : "已暂停节点池调度"}
                        </span>
                        <span style={{ fontSize: 11, color: "var(--text-sub)" }}>
                          更新于 {sub.updatedAt || "刚刚"}
                          {sub.kind === "http"
                            ? ` · ${sub.interval > 0 ? `自动 ${intervalHours}h` : "手动"}`
                            : " · 本地 YAML"}
                        </span>
                      </div>
                    </div>
                  )}
                </div>

                {/* Card Footer Actions */}
                <footer className="sub-card-foot">
                  <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    {sub.kind === "http" && (
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        disabled={refreshing || refreshingSubId === sub.id}
                        onClick={() => onRefreshOne(sub.id)}
                      >
                        <RefreshCw
                          size={14}
                          className={
                            refreshing || refreshingSubId === sub.id ? "is-spinning" : ""
                          }
                          style={{ color: "var(--primary)" }}
                        />
                        <span>更新</span>
                      </button>
                    )}

                    {sub.kind === "http" && onCopyUrl && (
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm btn-icon"
                        title="复制原始订阅链接"
                        aria-label={`复制 ${sub.name} 链接`}
                        onClick={() => onCopyUrl(sub.url, sub.name)}
                      >
                        <Copy size={13} style={{ color: "var(--text-sub)" }} />
                      </button>
                    )}

                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => onEditYaml(sub)}
                    >
                      <Code2 size={14} style={{ color: "var(--text-sub)" }} />
                      <span>编辑 YAML</span>
                    </button>

                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      style={{ color: "var(--error)" }}
                      onClick={() => onRequestDelete(sub)}
                    >
                      <Trash2 size={14} />
                      <span>删除</span>
                    </button>
                  </div>

                  {useClientRules ? (
                    <button
                      type="button"
                      className={
                        isActive
                          ? "btn btn-outline-danger btn-sm"
                          : "btn btn-tint btn-sm"
                      }
                      onClick={() => onToggleMultiSub(sub.id, !sub.enabled)}
                    >
                      {isActive ? "停用" : "启用"}
                    </button>
                  ) : isActive ? (
                    <button
                      type="button"
                      disabled
                      className="btn btn-sm"
                      style={{
                        background: "transparent",
                        color: "var(--on-primary-tint)",
                        opacity: 1,
                        cursor: "default",
                      }}
                    >
                      当前激活配置
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-tint btn-sm"
                      onClick={() => onActivateSingleSub(sub.id)}
                    >
                      切换使用
                    </button>
                  )}
                </footer>
              </article>
            );
          })}
        </section>
      )}
    </div>
  );
}

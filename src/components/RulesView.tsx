import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowLeft,
  ArrowRight,
  FolderPlus,
  GripVertical,
  Plus,
  RefreshCw,
  RotateCcw,
} from "lucide-react";
import { api } from "../lib/api";
import type {
  CustomProxyGroup,
  CustomRule,
  RuleProviderItem,
  Subscription,
  SubscriptionInspection,
} from "../types";
import { SelectMenu } from "./SelectMenu";

interface RulesViewProps {
  useClientRules: boolean;
  subscriptions: Subscription[];
  activeSingleSubId?: string | null;
  proxyGroups: CustomProxyGroup[];
  rules: CustomRule[];
  ruleProviders: RuleProviderItem[];
  updatingProvider: string | null;
  searchQuery: string;
  onGoSettings: () => void;
  onToggleClientRules?: (enable: boolean) => void;
  onCreateGroup: () => void;
  onEditGroup: (group: CustomProxyGroup) => void;
  onReorderGroups: (ids: string[]) => void;
  onApplyBuiltinRuleset: () => void;
  onUpdateRuleProvider: (name: string) => void;
  onCreateRule: () => void;
  onEditRule: (rule: CustomRule) => void;
  onToggleRule: (id: string, enabled: boolean) => void;
}

const RULE_TABS = [
  { id: "ALL", label: "全部" },
  { id: "RULE-SET", label: "规则集" },
  { id: "DOMAIN_ALL", label: "域名" },
  { id: "GEOSITE", label: "站点集合" },
  { id: "GEOIP", label: "IP 归属地" },
  { id: "IP-CIDR", label: "IP 网段" },
  { id: "PROCESS-NAME", label: "进程" },
] as const;

const FEATURED_PROVIDERS = [
  { name: "geosite-cn", fallbackDesc: "国内域名直连集 (MetaCubeX .mrs)" },
  { name: "geoip-cn", fallbackDesc: "国内 IP 归属地直连集 (.mrs)" },
  { name: "reject-ads", fallbackDesc: "广告与追踪拦截集 (.mrs)" },
];

function groupTypeTag(t: string): { label: string; cls: string } {
  switch (t) {
    case "url-test":
      return { label: "自动", cls: "badge badge-success" };
    case "fallback":
      return { label: "容灾", cls: "badge badge-warning" };
    case "load-balance":
      return { label: "均衡", cls: "badge badge-neutral" };
    default:
      return { label: "手动", cls: "badge badge-primary" };
  }
}

function formatProviderTime(updatedAt?: string | null): string {
  if (!updatedAt) return "待同步";
  const ts = Date.parse(updatedAt);
  if (Number.isNaN(ts)) return updatedAt;
  const mins = Math.max(0, Math.floor((Date.now() - ts) / 60000));
  if (mins < 1) return "刚刚更新";
  if (mins < 60) return `${mins} 分钟前更新`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs} 小时前更新`;
  return `${Math.floor(hrs / 24)} 天前更新`;
}

interface CardDragState {
  id: string;
  name: string;
  startX: number;
  startY: number;
  x: number;
  y: number;
  active: boolean;
}

export function RulesView({
  useClientRules,
  subscriptions,
  activeSingleSubId,
  proxyGroups,
  rules,
  ruleProviders,
  updatingProvider,
  searchQuery,
  onGoSettings,
  onToggleClientRules,
  onCreateGroup,
  onEditGroup,
  onReorderGroups,
  onApplyBuiltinRuleset,
  onUpdateRuleProvider,
  onCreateRule,
  onEditRule,
  onToggleRule,
}: RulesViewProps) {
  const [ruleTab, setRuleTab] = useState<string>("ALL");
  const [drag, setDrag] = useState<CardDragState | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);

  const gridRef = useRef<HTMLDivElement>(null);
  const suppressClickRef = useRef(false);
  const dragRef = useRef(drag);
  dragRef.current = drag;
  const dragOverRef = useRef(dragOverId);
  dragOverRef.current = dragOverId;
  const groupsRef = useRef(proxyGroups);
  groupsRef.current = proxyGroups;

  const [selectedSubId, setSelectedSubId] = useState<string>(
    activeSingleSubId || subscriptions[0]?.id || ""
  );
  const [inspection, setInspection] = useState<SubscriptionInspection | null>(null);

  useEffect(() => {
    const exists = subscriptions.some((s) => s.id === selectedSubId);
    if (!exists && subscriptions.length > 0) {
      const preferred =
        subscriptions.find((s) => s.id === activeSingleSubId)?.id ||
        subscriptions[0].id;
      setSelectedSubId(preferred);
    } else if (subscriptions.length === 0 && selectedSubId) {
      setSelectedSubId("");
    }
  }, [activeSingleSubId, subscriptions, selectedSubId]);

  useEffect(() => {
    if (useClientRules || !selectedSubId) return;
    let alive = true;
    api
      .inspectSubscriptionConfig(selectedSubId)
      .then((res) => {
        if (alive) setInspection(res);
      })
      .catch(() => {
        if (alive) setInspection(null);
      });
    return () => {
      alive = false;
    };
  }, [useClientRules, selectedSubId]);

  const onReorderGroupsRef = useRef(onReorderGroups);
  onReorderGroupsRef.current = onReorderGroups;

  // Pointer-event custom drag sorting for 4-column proxy group cards
  useEffect(() => {
    if (!drag) return;

    const onMove = (e: PointerEvent) => {
      const cur = dragRef.current;
      if (!cur) return;
      const moved = cur.active || Math.hypot(e.clientX - cur.startX, e.clientY - cur.startY) > 5;
      setDrag({ ...cur, x: e.clientX, y: e.clientY, active: moved });

      if (!moved || !gridRef.current) return;
      const cards = gridRef.current.querySelectorAll<HTMLElement>("[data-group-card-id]");
      let hovered: string | null = null;
      cards.forEach((el) => {
        const gid = el.getAttribute("data-group-card-id");
        if (!gid || gid === cur.id) return;
        const rect = el.getBoundingClientRect();
        if (
          e.clientX >= rect.left &&
          e.clientX <= rect.right &&
          e.clientY >= rect.top &&
          e.clientY <= rect.bottom
        ) {
          hovered = gid;
        }
      });
      setDragOverId(hovered);
    };

    const onUp = () => {
      const cur = dragRef.current;
      const targetId = dragOverRef.current;
      if (cur?.active) {
        suppressClickRef.current = true;
        window.setTimeout(() => {
          suppressClickRef.current = false;
        }, 60);
        if (targetId && targetId !== cur.id) {
          const ids = groupsRef.current.map((g) => g.id);
          const from = ids.indexOf(cur.id);
          const to = ids.indexOf(targetId);
          if (from >= 0 && to >= 0) {
            const copy = [...ids];
            const [item] = copy.splice(from, 1);
            copy.splice(to, 0, item);
            onReorderGroupsRef.current(copy);
          }
        }
      }
      setDrag(null);
      setDragOverId(null);
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
  }, [Boolean(drag)]);

  const providerMap = useMemo(
    () => new Map(ruleProviders.map((p) => [p.name, p])),
    [ruleProviders]
  );

  const top3Providers = useMemo(() => {
    return FEATURED_PROVIDERS.map((fp) => {
      const live = providerMap.get(fp.name);
      return {
        name: fp.name,
        subtitle: live
          ? `${live.ruleCount.toLocaleString()} 条规则 · ${formatProviderTime(live.updatedAt)}`
          : fp.fallbackDesc,
      };
    });
  }, [providerMap]);

  const totalEffectiveRuleCount = useMemo(() => {
    let total = 0;
    for (const r of rules) {
      if (!r.enabled) continue;
      if (r.ruleType === "RULE-SET") {
        total += providerMap.get(r.payload)?.ruleCount ?? 0;
      } else {
        total += 1;
      }
    }
    return total;
  }, [rules, providerMap]);

  const matchesRuleTab = (ruleType: string) => {
    if (ruleTab === "ALL") return true;
    if (ruleTab === "DOMAIN_ALL") {
      return (
        ruleType === "DOMAIN" ||
        ruleType === "DOMAIN-SUFFIX" ||
        ruleType === "DOMAIN-KEYWORD"
      );
    }
    return ruleType === ruleTab;
  };

  const filteredRules = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return rules.filter((r) => {
      if (!matchesRuleTab(r.ruleType)) return false;
      if (
        q &&
        !r.payload.toLowerCase().includes(q) &&
        !r.action.toLowerCase().includes(q) &&
        !r.comment.toLowerCase().includes(q) &&
        !r.ruleType.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [rules, ruleTab, searchQuery]);

  const singleSubGroupNameSet = useMemo(
    () => new Set((inspection?.groups || []).map((g) => g.name)),
    [inspection]
  );

  const singleSubPinnedRules = useMemo(() => {
    return rules.filter((r) => {
      if (r.id.startsWith("builtin-") || r.ruleType === "RULE-SET") return false;
      return (
        r.action === "DIRECT" ||
        r.action === "REJECT" ||
        singleSubGroupNameSet.has(r.action)
      );
    });
  }, [rules, singleSubGroupNameSet]);

  const filteredSinglePinnedRules = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return singleSubPinnedRules.filter((r) => {
      if (!matchesRuleTab(r.ruleType)) return false;
      if (
        q &&
        !r.payload.toLowerCase().includes(q) &&
        !r.action.toLowerCase().includes(q) &&
        !r.comment.toLowerCase().includes(q) &&
        !r.ruleType.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [singleSubPinnedRules, ruleTab, searchQuery]);

  const inspectedRules = useMemo(() => {
    const list = inspection?.rules || [];
    const q = searchQuery.trim().toLowerCase();
    return list.filter((r) => {
      if (!matchesRuleTab(r.ruleType)) return false;
      if (
        q &&
        !r.payload.toLowerCase().includes(q) &&
        !r.target.toLowerCase().includes(q) &&
        !r.ruleType.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [inspection, ruleTab, searchQuery]);

  const moveGroup = (id: string, delta: -1 | 1) => {
    const ids = proxyGroups.map((g) => g.id);
    const idx = ids.indexOf(id);
    const nextIdx = idx + delta;
    if (idx < 0 || nextIdx < 0 || nextIdx >= ids.length) return;
    const copy = [...ids];
    const [item] = copy.splice(idx, 1);
    copy.splice(nextIdx, 0, item);
    onReorderGroups(copy);
  };

  const renderTargetCell = (action: string) => {
    if (action === "DIRECT") {
      return <span className="badge badge-success">Direct 本地直连</span>;
    }
    if (action === "REJECT" || action === "广告拦截") {
      return (
        <span className="badge badge-error">
          {action === "REJECT" ? "REJECT 拦截" : action}
        </span>
      );
    }
    return (
      <span style={{ fontSize: 13, fontWeight: 500, color: "var(--primary)" }}>
        {action}
      </span>
    );
  };

  const defaultFallbackTarget = proxyGroups[0]?.name || "DIRECT";

  return (
    <div className="workspace-inner">
      {/* Section 1: 3-Column Rule Providers Status (only active in client-rules multi-sub mode) */}
      {useClientRules && (
        <section aria-label="规则集状态" className="provider-grid-3">
          {top3Providers.map((prov) => (
            <article key={prov.name} className="card provider-card">
              <div style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
                <span className="section-title mono" style={{ fontSize: 14 }}>
                  {prov.name}
                </span>
                <span
                  className="mono"
                  style={{
                    fontSize: 12.5,
                    color: "var(--text-sub)",
                    whiteSpace: "nowrap",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                  }}
                >
                  {prov.subtitle}
                </span>
              </div>
              <button
                type="button"
                className="btn btn-icon provider-refresh-btn"
                disabled={updatingProvider === prov.name}
                onClick={() => onUpdateRuleProvider(prov.name)}
                title={`更新规则集 ${prov.name}`}
                aria-label={`更新 ${prov.name}`}
              >
                <RefreshCw
                  size={15}
                  className={updatingProvider === prov.name ? "is-spinning" : ""}
                />
              </button>
            </article>
          ))}
        </section>
      )}

      {/* Section 2: Subscription Source Selector — ONLY shown when Multi-Sub Mode is OFF */}
      {!useClientRules && (
        <section aria-label="订阅分组与规则来源" className="card sub-mode-bar">
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              alignItems: "center",
              gap: 12,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span
                style={{
                  fontSize: 13,
                  fontWeight: 500,
                  color: "var(--text)",
                  whiteSpace: "nowrap",
                }}
              >
                订阅来源：
              </span>
              <div style={{ width: 220 }}>
                <SelectMenu
                  ariaLabel="选择订阅来源"
                  value={selectedSubId}
                  onChange={setSelectedSubId}
                  options={
                    subscriptions.length > 0
                      ? subscriptions.map((s) => ({ value: s.id, label: s.name }))
                      : [{ value: "", label: "暂无订阅配置" }]
                  }
                />
              </div>
            </div>
            <span style={{ fontSize: 13, color: "var(--text-sub)" }}>
              未开启多合一模式时，采用所选订阅自带分组与规则，并自动置顶你的自定义规则
            </span>
          </div>

          {onToggleClientRules ? (
            <div style={{ display: "inline-flex", alignItems: "center", gap: 10 }}>
              <span style={{ fontSize: 12.5, fontWeight: 500, color: "var(--text)" }}>
                开启多合一
              </span>
              <button
                type="button"
                role="switch"
                aria-label="开启多合一模式"
                aria-checked={false}
                className="switch sm"
                onClick={() => onToggleClientRules(true)}
              >
                <span className="switch-thumb" />
              </button>
            </div>
          ) : (
            <button type="button" className="text-link" onClick={onGoSettings}>
              前往设置开启多合一
            </button>
          )}
        </section>
      )}

      {/* Section 3: Proxy Group Management (4-column grid + pointer-event drag sort) */}
      <section
        aria-label="客户端代理分组管理"
        className="card card-pad"
        style={{ display: "flex", flexDirection: "column", gap: 12 }}
      >
        <div className="section-head-row">
          <div>
            <h2 className="section-title">
              代理分组管理
              {useClientRules && proxyGroups.length > 0 && (
                <span
                  className="badge badge-neutral mono"
                  style={{ marginLeft: 8, verticalAlign: "middle" }}
                >
                  {proxyGroups.length} 组
                </span>
              )}
            </h2>
            <p className="section-sub">
              {useClientRules
                ? "点击卡片编辑分组，按住左侧手柄拖拽或点击箭头自定义排序（同步生效至「代理」页）"
                : "只读展示所选订阅自带的策略分组（前往设置开启多合一模式后可自定义管理与排序）"}
            </p>
          </div>

          {useClientRules && (
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={onApplyBuiltinRuleset}
                title="一键应用内置 10 组策略分组与 MetaCubeX .mrs 分流规则"
              >
                <RotateCcw size={14} style={{ color: "var(--text-sub)" }} />
                <span>恢复推荐内置规则</span>
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={onCreateGroup}
              >
                <FolderPlus size={15} style={{ color: "var(--primary)" }} />
                <span>新建分组</span>
              </button>
            </div>
          )}
        </div>

        {useClientRules ? (
          proxyGroups.length === 0 ? (
            <div
              style={{
                padding: "20px 12px",
                textAlign: "center",
                borderRadius: "var(--radius-sm)",
                background: "var(--surface-low)",
                border: "1px dashed var(--border)",
                color: "var(--text-sub)",
                fontSize: 13,
              }}
            >
              当前未导入订阅，暂未生成策略分组。导入并启用订阅后将自动加载内置策略分组，也可点击右上角「新建分组」。
            </div>
          ) : (
            <div className="group-mgmt-grid-4" ref={gridRef}>
              {proxyGroups.map((g, idx) => {
                const tag = groupTypeTag(g.groupType);
                const enabledSubCount = subscriptions.filter((s) => s.enabled).length;
                const isSelf = Boolean(drag?.active && drag.id === g.id);

                    const groupTooltip = [
                      `${g.name} (${tag.label} · ${g.groupType})`,
                      g.comment || `合并 ${enabledSubCount} 个启用订阅`,
                      g.filter ? `筛选正则：${g.filter}` : null,
                      g.groupType !== "select" ? `测速间隔：${g.interval}s` : null,
                    ]
                      .filter(Boolean)
                      .join("\n");

                return (
                  <div
                    key={g.id}
                    data-group-card-id={g.id}
                    onClick={() => {
                      if (!suppressClickRef.current) onEditGroup(g);
                    }}
                    className={`group-mini-card ${
                      dragOverId === g.id ? "drag-over" : ""
                    } ${isSelf ? "dragging" : ""}`}
                    title={groupTooltip}
                  >
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 6,
                      }}
                    >
                      <div
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 4,
                          minWidth: 0,
                        }}
                      >
                        <span
                          className="drag-handle"
                          title="按住拖拽排序"
                          onClick={(e) => e.stopPropagation()}
                          onPointerDown={(e) => {
                            if (e.button !== 0) return;
                            e.stopPropagation();
                            e.preventDefault();
                            setDrag({
                              id: g.id,
                              name: g.name,
                              startX: e.clientX,
                              startY: e.clientY,
                              x: e.clientX,
                              y: e.clientY,
                              active: false,
                            });
                          }}
                        >
                          <GripVertical size={13} />
                        </span>
                        <span
                          className="section-title"
                          style={{
                            fontSize: 14,
                            whiteSpace: "nowrap",
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                          }}
                        >
                          {g.name}
                        </span>
                      </div>
                      <span className={tag.cls}>{tag.label}</span>
                    </div>

                    <span
                      style={{
                        fontSize: 12.5,
                        color: "var(--text-sub)",
                        whiteSpace: "nowrap",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                      }}
                    >
                      {g.comment ||
                        (g.groupType === "url-test"
                          ? `每 ${g.interval}s 切换最低延迟`
                          : `合并 ${enabledSubCount} 个启用订阅`)}
                    </span>

                    {proxyGroups.length > 1 && (
                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          paddingTop: 2,
                        }}
                        onClick={(e) => e.stopPropagation()}
                      >
                        <span
                          className="mono"
                          style={{ fontSize: 10.5, color: "var(--text-muted)" }}
                        >
                          #{idx + 1}
                        </span>
                        <div style={{ display: "inline-flex", gap: 4 }}>
                          <button
                            type="button"
                            className="sort-btn-mini"
                            disabled={idx === 0}
                            title="前移分组"
                            onClick={() => moveGroup(g.id, -1)}
                          >
                            <ArrowLeft size={11} />
                          </button>
                          <button
                            type="button"
                            className="sort-btn-mini"
                            disabled={idx === proxyGroups.length - 1}
                            title="后移分组"
                            onClick={() => moveGroup(g.id, 1)}
                          >
                            <ArrowRight size={11} />
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )
        ) : (
          <div className="group-mgmt-grid-4">
            {!inspection || inspection.groups.length === 0 ? (
              <div style={{ color: "var(--text-sub)", fontSize: 13 }}>
                当前订阅暂未解析到自带策略分组（远程订阅将在内核首次拉取后缓存到本地）
              </div>
            ) : (
              inspection.groups.map((ig) => (
                <div
                  key={ig.name}
                  className="group-mini-card"
                  style={{ cursor: "default" }}
                >
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 6,
                    }}
                  >
                    <span
                      className="section-title"
                      style={{
                        fontSize: 14,
                        whiteSpace: "nowrap",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        minWidth: 0,
                      }}
                      title={ig.name}
                    >
                      {ig.name}
                    </span>
                    <span className="badge badge-neutral">{ig.groupType}</span>
                  </div>
                  <span style={{ fontSize: 12.5, color: "var(--text-sub)" }}>
                    包含 {ig.count} 个节点 / 策略项
                  </span>
                </div>
              ))
            )}
          </div>
        )}
      </section>

      {/* Section 4: Separate Rule Type Filter Bar & Add Rule Trigger (Stitch 05_rules exact) */}
      <section aria-label="规则类型筛选与新增" className="card home-toolbar">
        <div role="tablist" aria-label="规则类型" className="seg-tabs">
          {RULE_TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={ruleTab === t.id}
              className={`seg-btn ${ruleTab === t.id ? "active-white" : ""}`}
              onClick={() => setRuleTab(t.id)}
            >
              {t.label}
              {t.id === "ALL"
                ? ` (${
                    useClientRules
                      ? rules.length
                      : (inspection?.totalRules ?? 0) + singleSubPinnedRules.length
                  })`
                : ""}
            </button>
          ))}
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          {useClientRules && totalEffectiveRuleCount > rules.length && (
            <span className="badge badge-primary mono">
              实际生效 {totalEffectiveRuleCount.toLocaleString()} 条域名/IP
            </span>
          )}
          {!useClientRules && singleSubPinnedRules.length > 0 && (
            <span className="badge badge-primary mono">
              置顶自定义 {singleSubPinnedRules.filter((r) => r.enabled).length} 条
            </span>
          )}
          <button type="button" className="btn btn-primary" onClick={onCreateRule}>
            <Plus size={15} />
            <span>新增规则</span>
          </button>
        </div>
      </section>

      {/* Section 5: Separate Rules Table Card (Stitch 05_rules exact) */}
      <section aria-label="分流规则明细" className="card" style={{ overflow: "hidden" }}>
        <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th style={{ width: 150 }}>规则类型</th>
                <th>匹配规则内容</th>
                <th style={{ width: 190 }}>目标策略</th>
                <th>备注 / 评论</th>
                <th style={{ width: 120, textAlign: "right" }}>
                  {useClientRules ? "启用 / 状态" : "来源"}
                </th>
              </tr>
            </thead>
            <tbody>
              {useClientRules ? (
                <>
                  {filteredRules.map((r) => {
                    const liveCnt =
                      r.ruleType === "RULE-SET"
                        ? providerMap.get(r.payload)?.ruleCount ?? 0
                        : 0;
                    const ruleTooltip = [
                      `${r.ruleType},${r.payload},${r.action}${r.noResolve ? ",no-resolve" : ""}`,
                      liveCnt > 0 ? `包含条目：${liveCnt.toLocaleString()} 条` : null,
                      r.comment ? `备注：${r.comment}` : null,
                    ]
                      .filter(Boolean)
                      .join("\n");
                    return (
                    <tr
                      key={r.id}
                      className="clickable-row"
                      style={{ opacity: r.enabled ? 1 : 0.52 }}
                      onClick={() => onEditRule(r)}
                      title={ruleTooltip}
                    >
                      <td>
                        <span
                          className={`tag-square mono ${
                            r.ruleType === "RULE-SET"
                              ? "badge-primary"
                              : "badge-neutral"
                          }`}
                        >
                          {r.ruleType}
                        </span>
                      </td>
                      <td>
                        <span
                          className="mono"
                          style={{ fontSize: 13, fontWeight: 500, color: "var(--text)" }}
                        >
                          {r.payload}
                        </span>
                        {r.ruleType === "RULE-SET" &&
                          (providerMap.get(r.payload)?.ruleCount ?? 0) > 0 && (
                            <span
                              className="tag-square badge-primary mono"
                              style={{ marginLeft: 8, fontSize: 10.5 }}
                            >
                              {providerMap
                                .get(r.payload)!
                                .ruleCount.toLocaleString()}{" "}
                              条
                            </span>
                          )}
                        {r.noResolve && (
                          <span
                            className="tag-square badge-neutral mono"
                            style={{ marginLeft: 8, fontSize: 10.5 }}
                          >
                            no-resolve
                          </span>
                        )}
                      </td>
                      <td>{renderTargetCell(r.action)}</td>
                      <td style={{ fontSize: 13, color: "var(--text-sub)" }}>
                        {r.comment || "自定义分流规则"}
                      </td>
                      <td
                        style={{ textAlign: "right" }}
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          role="switch"
                          aria-checked={r.enabled}
                          className="switch sm"
                          onClick={() => onToggleRule(r.id, !r.enabled)}
                        >
                          <span className="switch-thumb" />
                        </button>
                      </td>
                    </tr>
                    );
                  })}

                  {ruleTab === "ALL" && (
                    <tr>
                      <td>
                        <span className="tag-square badge-primary mono">MATCH</span>
                      </td>
                      <td>
                        <span className="mono" style={{ fontSize: 13, fontWeight: 500 }}>
                          *
                        </span>
                      </td>
                      <td>{renderTargetCell(defaultFallbackTarget)}</td>
                      <td style={{ fontSize: 13, color: "var(--text-sub)" }}>
                        未命中任何规则时兜底策略
                      </td>
                      <td
                        className="mono"
                        style={{
                          textAlign: "right",
                          fontSize: 11,
                          color: "var(--text-sub)",
                        }}
                      >
                        兜底规则
                      </td>
                    </tr>
                  )}
                </>
              ) : filteredSinglePinnedRules.length === 0 && inspectedRules.length === 0 ? (
                <tr>
                  <td
                    colSpan={5}
                    style={{
                      textAlign: "center",
                      padding: "28px 16px",
                      color: "var(--text-sub)",
                      fontSize: 13,
                    }}
                  >
                    当前订阅未解析到匹配规则
                  </td>
                </tr>
              ) : (
                <>
                  {filteredSinglePinnedRules.map((r) => (
                    <tr
                      key={`pinned-${r.id}`}
                      className="clickable-row"
                      style={{ opacity: r.enabled ? 1 : 0.52 }}
                      onClick={() => onEditRule(r)}
                      title={`${r.ruleType},${r.payload},${r.action}${r.noResolve ? ",no-resolve" : ""}`}
                    >
                      <td>
                        <span className="tag-square badge-primary mono">
                          {r.ruleType}
                        </span>
                      </td>
                      <td>
                        <span
                          className="mono"
                          style={{ fontSize: 13, fontWeight: 500, color: "var(--text)" }}
                        >
                          {r.payload}
                        </span>
                        <span
                          className="tag-square badge-primary"
                          style={{ marginLeft: 8, fontSize: 10.5 }}
                        >
                          自定义置顶
                        </span>
                        {r.noResolve && (
                          <span
                            className="tag-square badge-neutral mono"
                            style={{ marginLeft: 6, fontSize: 10.5 }}
                          >
                            no-resolve
                          </span>
                        )}
                      </td>
                      <td>{renderTargetCell(r.action)}</td>
                      <td style={{ fontSize: 13, color: "var(--text-sub)" }}>
                        {r.comment || "自定义置顶规则（单订阅模式下依然优先）"}
                      </td>
                      <td
                        style={{ textAlign: "right" }}
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          role="switch"
                          aria-checked={r.enabled}
                          className="switch sm"
                          onClick={() => onToggleRule(r.id, !r.enabled)}
                        >
                          <span className="switch-thumb" />
                        </button>
                      </td>
                    </tr>
                  ))}
                  {inspectedRules.map((ir, idx) => (
                    <tr key={`${ir.ruleType}-${ir.payload}-${idx}`}>
                      <td>
                        <span
                          className={`tag-square mono ${
                            ir.ruleType === "MATCH" ? "badge-primary" : "badge-neutral"
                          }`}
                        >
                          {ir.ruleType}
                        </span>
                      </td>
                      <td className="mono" style={{ fontSize: 13, fontWeight: 500 }}>
                        {ir.payload}
                      </td>
                      <td>{renderTargetCell(ir.target)}</td>
                      <td style={{ fontSize: 13, color: "var(--text-sub)" }}>
                        订阅自带分流规则
                      </td>
                      <td
                        className="mono"
                        style={{
                          textAlign: "right",
                          fontSize: 11,
                          color: "var(--text-sub)",
                        }}
                      >
                        只读
                      </td>
                    </tr>
                  ))}
                </>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {drag?.active &&
        createPortal(
          <div
            className="drag-ghost-pill"
            style={{ left: drag.x + 14, top: drag.y - 18 }}
          >
            <GripVertical size={14} style={{ color: "var(--primary)" }} />
            <span>{drag.name}</span>
          </div>,
          document.body
        )}
    </div>
  );
}

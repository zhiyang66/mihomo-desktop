import { useMemo, useState } from "react";
import {
  Activity,
  CheckCircle2,
  Clock,
  Globe2,
  Loader2,
  RefreshCw,
  Rss,
  X,
  XCircle,
} from "lucide-react";
import worldData from "../data/worldCountries.json";
import {
  detectNodeGeoRegion,
  getGeoRegionByWorldId,
  projectLonLat,
  stripNodeSubPrefix,
  WORLD_COUNTRY_NAME_ZH,
  type GeoRegionSpec,
} from "../lib/geoNodes";
import { SelectMenu, type SelectOption } from "./SelectMenu";
import type { ProxiesOverview, ProxyNodeItem, Subscription } from "../types";

interface WorldCountryFeature {
  id: string;
  name: string;
  d: string;
}

const WORLD_COUNTRIES = worldData.countries as WorldCountryFeature[];

type HealthStatus = "healthy" | "unhealthy" | "untested";
type StatusFilter = "all" | HealthStatus;
type SortMode = "delay" | "status" | "region" | "name";

interface EnrichedHealthNode {
  node: ProxyNodeItem;
  label: string;
  subKey: string | null;
  subLabel: string | null;
  region: GeoRegionSpec | null;
  status: HealthStatus;
  delay: number | null;
}

interface RegionCluster {
  region: GeoRegionSpec;
  x: number;
  y: number;
  total: number;
  healthy: number;
  unhealthy: number;
  untested: number;
  avgDelay: number | null;
  minDelay: number | null;
  tier: "fast" | "good" | "slow" | "bad" | "untested";
}

interface NodeHealthViewProps {
  proxies: ProxiesOverview;
  subscriptions: Subscription[];
  running: boolean;
  searchQuery: string;
  testingNodes: Set<string>;
  healthTestProgress: { done: number; total: number } | null;
  onTestAllHealth: (targetNames?: string[]) => void;
  onTestSingle: (name: string) => void;
  onGoSubscriptions: () => void;
}

const META_NODE_TYPES = new Set([
  "selector",
  "urltest",
  "fallback",
  "loadbalance",
  "relay",
  "direct",
  "reject",
  "rejectdrop",
  "pass",
  "passrule",
  "compatible",
]);

function isPhysicalNode(n: ProxyNodeItem): boolean {
  const upper = n.name.toUpperCase();
  if (
    upper === "DIRECT" ||
    upper === "REJECT" ||
    upper === "REJECT-DROP" ||
    upper === "PASS" ||
    upper === "COMPATIBLE"
  ) {
    return false;
  }
  return !META_NODE_TYPES.has(n.nodeType.toLowerCase());
}

function getNodeStatus(node: ProxyNodeItem): HealthStatus {
  if (node.delay && node.delay > 0) return "healthy";
  if (node.alive === false) return "unhealthy";
  return "untested";
}

function latencyTier(
  avgDelay: number | null,
  healthy: number,
  unhealthy: number
): RegionCluster["tier"] {
  if (healthy > 0 && avgDelay !== null) {
    if (avgDelay <= 120) return "fast";
    if (avgDelay <= 300) return "good";
    if (avgDelay <= 600) return "slow";
    return "bad";
  }
  if (unhealthy > 0) return "bad";
  return "untested";
}

function tierColor(tier: RegionCluster["tier"]): string {
  switch (tier) {
    case "fast":
      return "#10b981";
    case "good":
      return "#3b82f6";
    case "slow":
      return "#f59e0b";
    case "bad":
      return "#ef4444";
    default:
      return "#94a3b8";
  }
}

function nodeDelayBadgeClass(status: HealthStatus, delay: number | null): string {
  if (status === "healthy" && delay !== null) {
    if (delay <= 120) return "badge badge-success";
    if (delay <= 300) return "badge badge-primary";
    if (delay <= 600) return "badge badge-warning";
    return "badge badge-error";
  }
  if (status === "unhealthy") return "badge badge-error";
  return "badge badge-neutral";
}

// Precompute Natural Earth graticule paths (every 30 deg lat & 60 deg lon)
const GRATICULE_PATHS = (() => {
  const paths: string[] = [];
  for (const lat of [-30, 0, 30, 60]) {
    let d = "";
    for (let lon = -180; lon <= 180; lon += 10) {
      const [x, y] = projectLonLat(lon, lat);
      d += lon === -180 ? `M${x},${y}` : `L${x},${y}`;
    }
    paths.push(d);
  }
  for (const lon of [-120, -60, 0, 60, 120]) {
    let d = "";
    for (let lat = -58; lat <= 82; lat += 7) {
      const [x, y] = projectLonLat(lon, lat);
      d += lat === -58 ? `M${x},${y}` : `L${x},${y}`;
    }
    paths.push(d);
  }
  return paths;
})();

export function NodeHealthView({
  proxies,
  subscriptions,
  running,
  searchQuery,
  testingNodes,
  healthTestProgress,
  onTestAllHealth,
  onTestSingle,
  onGoSubscriptions,
}: NodeHealthViewProps) {
  const [subFilter, setSubFilter] = useState<string>("__all__");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [selectedRegionCode, setSelectedRegionCode] = useState<string | null>(null);
  const [sortMode, setSortMode] = useState<SortMode>("delay");
  const [hoveredCluster, setHoveredCluster] = useState<RegionCluster | null>(null);
  const [hoveredCountryName, setHoveredCountryName] = useState<string | null>(null);

  // Deduplicate all physical proxy nodes across every proxy group
  const allNodes = useMemo<EnrichedHealthNode[]>(() => {
    const map = new Map<string, ProxyNodeItem>();
    for (const g of proxies.groups) {
      for (const n of g.nodes) {
        if (!isPhysicalNode(n)) continue;
        const existing = map.get(n.name);
        if (!existing) {
          map.set(n.name, n);
        } else if ((!existing.delay && n.delay) || (!existing.subscriptionId && n.subscriptionId)) {
          map.set(n.name, {
            ...existing,
            delay: n.delay ?? existing.delay,
            alive: n.delay ? true : existing.alive && n.alive,
            subscriptionId: existing.subscriptionId || n.subscriptionId,
            subscriptionName: existing.subscriptionName || n.subscriptionName,
          });
        }
      }
    }
    return Array.from(map.values()).map((node) => {
      const parsed = stripNodeSubPrefix(node.name);
      const subKey = node.subscriptionId
        ? `sub:${node.subscriptionId}`
        : parsed.source
          ? `src:${parsed.source}`
          : null;
      const subLabel = node.subscriptionName || parsed.source || null;
      const status = getNodeStatus(node);
      return {
        node,
        label: parsed.label,
        subKey,
        subLabel,
        region: detectNodeGeoRegion(node.name),
        status,
        delay: node.delay && node.delay > 0 ? node.delay : null,
      };
    });
  }, [proxies.groups]);

  // Subscription filter dropdown options
  const { subOptions, activeSubFilter } = useMemo(() => {
    const counts = new Map<string, { label: string; count: number }>();
    for (const item of allNodes) {
      if (item.subKey && item.subLabel) {
        const cur = counts.get(item.subKey);
        if (cur) cur.count += 1;
        else counts.set(item.subKey, { label: item.subLabel, count: 1 });
      }
    }
    const opts: SelectOption[] = [
      { value: "__all__", label: `全部订阅源 (${allNodes.length})` },
      ...Array.from(counts.entries()).map(([k, v]) => ({
        value: k,
        label: `${v.label} (${v.count})`,
      })),
    ];
    const active = opts.some((o) => o.value === subFilter) ? subFilter : "__all__";
    return { subOptions: opts, activeSubFilter: active };
  }, [allNodes, subFilter]);

  // Base filtered nodes (subscription + search + status, BEFORE region click filter so map shows context)
  const mapVisibleNodes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allNodes.filter((item) => {
      if (activeSubFilter !== "__all__" && item.subKey !== activeSubFilter) return false;
      if (statusFilter !== "all" && item.status !== statusFilter) return false;
      if (q) {
        const hay = [
          item.node.name,
          item.node.nodeType,
          item.subLabel || "",
          item.region?.nameZh || "",
          item.region?.nameEn || "",
          item.region?.code || "",
        ]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [allNodes, activeSubFilter, statusFilter, searchQuery]);

  // Summary KPI stats across subscription-filtered scope
  const summary = useMemo(() => {
    const scope =
      activeSubFilter === "__all__"
        ? allNodes
        : allNodes.filter((n) => n.subKey === activeSubFilter);
    let healthy = 0;
    let unhealthy = 0;
    let untested = 0;
    let delaySum = 0;
    for (const item of scope) {
      if (item.status === "healthy" && item.delay !== null) {
        healthy += 1;
        delaySum += item.delay;
      } else if (item.status === "unhealthy") {
        unhealthy += 1;
      } else {
        untested += 1;
      }
    }
    return {
      total: scope.length,
      healthy,
      unhealthy,
      untested,
      avgDelay: healthy > 0 ? Math.round(delaySum / healthy) : null,
    };
  }, [allNodes, activeSubFilter]);

  // Aggregate nodes into geographic country/region radar clusters
  const { clusters, clusterByWorldId, clusterByCode } = useMemo(() => {
    const grouped = new Map<
      string,
      {
        region: GeoRegionSpec;
        total: number;
        healthy: number;
        unhealthy: number;
        untested: number;
        delays: number[];
      }
    >();

    for (const item of mapVisibleNodes) {
      if (!item.region) continue;
      let entry = grouped.get(item.region.code);
      if (!entry) {
        entry = {
          region: item.region,
          total: 0,
          healthy: 0,
          unhealthy: 0,
          untested: 0,
          delays: [],
        };
        grouped.set(item.region.code, entry);
      }
      entry.total += 1;
      if (item.status === "healthy" && item.delay !== null) {
        entry.healthy += 1;
        entry.delays.push(item.delay);
      } else if (item.status === "unhealthy") {
        entry.unhealthy += 1;
      } else {
        entry.untested += 1;
      }
    }

    const list: RegionCluster[] = Array.from(grouped.values())
      .map((g) => {
        const [x, y] = projectLonLat(g.region.lon, g.region.lat);
        const avgDelay =
          g.delays.length > 0
            ? Math.round(g.delays.reduce((a, b) => a + b, 0) / g.delays.length)
            : null;
        const minDelay = g.delays.length > 0 ? Math.min(...g.delays) : null;
        return {
          region: g.region,
          x,
          y,
          total: g.total,
          healthy: g.healthy,
          unhealthy: g.unhealthy,
          untested: g.untested,
          avgDelay,
          minDelay,
          tier: latencyTier(avgDelay, g.healthy, g.unhealthy),
        };
      })
      .sort((a, b) => b.total - a.total);

    const byWorldId = new Map<string, RegionCluster>();
    const byCode = new Map<string, RegionCluster>();
    for (const c of list) {
      byCode.set(c.region.code, c);
      if (c.region.worldId) {
        byWorldId.set(c.region.worldId, c);
      }
    }
    return { clusters: list, clusterByWorldId: byWorldId, clusterByCode: byCode };
  }, [mapVisibleNodes]);

  const activeRegionCode =
    selectedRegionCode && clusterByCode.has(selectedRegionCode)
      ? selectedRegionCode
      : null;
  const activeRegionCluster = activeRegionCode
    ? clusterByCode.get(activeRegionCode) || null
    : null;

  // Final filtered & sorted node list below the map
  const displayedNodes = useMemo(() => {
    const filtered = activeRegionCode
      ? mapVisibleNodes.filter((item) => item.region?.code === activeRegionCode)
      : mapVisibleNodes;

    const statusRank = (s: HealthStatus) =>
      s === "healthy" ? 0 : s === "untested" ? 1 : 2;

    return [...filtered].sort((a, b) => {
      if (sortMode === "delay") {
        const da = a.delay ?? (a.status === "untested" ? 99998 : 99999);
        const db = b.delay ?? (b.status === "untested" ? 99998 : 99999);
        if (da !== db) return da - db;
        return a.label.localeCompare(b.label, "zh-CN");
      }
      if (sortMode === "status") {
        const sr = statusRank(a.status) - statusRank(b.status);
        if (sr !== 0) return sr;
        return (a.delay ?? 99999) - (b.delay ?? 99999);
      }
      if (sortMode === "region") {
        const ra = a.region?.nameZh || "zzz";
        const rb = b.region?.nameZh || "zzz";
        const c = ra.localeCompare(rb, "zh-CN");
        if (c !== 0) return c;
        return (a.delay ?? 99999) - (b.delay ?? 99999);
      }
      return a.label.localeCompare(b.label, "zh-CN");
    });
  }, [mapVisibleNodes, activeRegionCode, sortMode]);

  const toggleRegion = (code: string) => {
    setSelectedRegionCode((prev) => (prev === code ? null : code));
  };

  const isTestingAll = Boolean(healthTestProgress);
  const hasNarrowFilter =
    Boolean(activeRegionCluster) ||
    activeSubFilter !== "__all__" ||
    statusFilter !== "all" ||
    searchQuery.trim().length > 0;
  const testFilteredSubset =
    hasNarrowFilter &&
    displayedNodes.length > 0 &&
    displayedNodes.length < allNodes.length;
  const testButtonLabel = testFilteredSubset
    ? activeRegionCluster &&
      activeSubFilter === "__all__" &&
      statusFilter === "all" &&
      !searchQuery.trim()
      ? `检测 ${activeRegionCluster.region.nameZh} (${displayedNodes.length})`
      : `检测当前筛选 (${displayedNodes.length})`
    : "重新检测全部";

  return (
    <div className="workspace-inner">
      {/* Section 1: Header & Full Health Check Trigger */}
      <section aria-label="节点健康概览" className="card health-header-bar">
        <div className="health-header-left">
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <h1 className="health-page-title">节点健康度</h1>
            {summary.total > 0 && (
              <div className="health-kpi-pills">
                <span className="badge badge-neutral mono">总计 {summary.total}</span>
                <span className="badge badge-success mono">可用 {summary.healthy}</span>
                {summary.unhealthy > 0 && (
                  <span className="badge badge-error mono">不可用 {summary.unhealthy}</span>
                )}
                {summary.untested > 0 && (
                  <span className="badge badge-neutral mono">待检测 {summary.untested}</span>
                )}
                {summary.avgDelay !== null && (
                  <span className="badge badge-primary mono">
                    平均 {summary.avgDelay} ms
                  </span>
                )}
              </div>
            )}
          </div>
          <p className="section-sub">
            通过 Mihomo 内核对所有已加载物理节点执行真实 URL 连通性检测，并在世界地图按国家/地区轮廓可视化分布。
          </p>
        </div>

        <button
          type="button"
          className="btn btn-primary"
          disabled={!running || allNodes.length === 0 || isTestingAll}
          onClick={() =>
            onTestAllHealth(
              testFilteredSubset
                ? displayedNodes.map((item) => item.node.name)
                : undefined
            )
          }
          title={
            !running
              ? "内核尚未就绪"
              : allNodes.length === 0
                ? "请先导入并启用订阅"
                : testFilteredSubset
                  ? `检测当前筛选的 ${displayedNodes.length} 个物理节点`
                  : "检测全部已加载的物理节点"
          }
        >
          {isTestingAll ? (
            <>
              <Loader2 size={15} className="is-spinning" />
              <span className="mono">
                检测中 {healthTestProgress!.done}/{healthTestProgress!.total}
              </span>
            </>
          ) : (
            <>
              <Activity size={15} />
              <span>{testButtonLabel}</span>
            </>
          )}
        </button>
      </section>

      {subscriptions.length === 0 || allNodes.length === 0 ? (
        <section className="card empty-state-box">
          <span className="empty-state-icon">
            <Globe2 size={22} />
          </span>
          <div style={{ fontWeight: 600, fontSize: 15, color: "var(--text)" }}>
            暂无可检测的代理节点
          </div>
          <div style={{ fontSize: 13 }}>
            导入并启用远程订阅或本地 YAML 配置文件后，此处将在世界地图上实时展示全部节点的国家分布与健康延迟。
          </div>
          <button
            type="button"
            className="btn btn-primary"
            style={{ marginTop: 4 }}
            onClick={onGoSubscriptions}
          >
            <Rss size={15} />
            <span>前往订阅页导入</span>
          </button>
        </section>
      ) : (
        <>
          {/* Section 2: Filter Toolbar */}
          <section aria-label="健康度筛选栏" className="card health-filter-bar">
            <div className="health-filter-left">
              <div style={{ minWidth: 185, maxWidth: 240 }}>
                <SelectMenu
                  compact
                  ariaLabel="订阅源筛选"
                  value={activeSubFilter}
                  options={subOptions}
                  onChange={(v) => {
                    setSubFilter(v);
                    setSelectedRegionCode(null);
                  }}
                />
              </div>

              <div role="tablist" aria-label="健康状态筛选" className="seg-tabs">
                {(
                  [
                    ["all", `全部 (${summary.total})`],
                    ["healthy", `可用 (${summary.healthy})`],
                    ["unhealthy", `不可用 (${summary.unhealthy})`],
                    ["untested", `待检测 (${summary.untested})`],
                  ] as const
                ).map(([val, label]) => (
                  <button
                    key={val}
                    type="button"
                    role="tab"
                    aria-selected={statusFilter === val}
                    className={`seg-btn compact ${statusFilter === val ? "active-white" : ""}`}
                    onClick={() => setStatusFilter(val)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="health-filter-right">
              {activeRegionCluster && (
                <button
                  type="button"
                  className="health-region-active-chip"
                  onClick={() => setSelectedRegionCode(null)}
                  title="点击清除国家/地区筛选"
                >
                  <span>
                    {activeRegionCluster.region.flag} {activeRegionCluster.region.nameZh} (
                    {activeRegionCluster.total})
                  </span>
                  <X size={12} />
                </button>
              )}
              <div style={{ width: 132 }}>
                <SelectMenu
                  compact
                  ariaLabel="节点排序方式"
                  value={sortMode}
                  onChange={(v) => setSortMode(v as SortMode)}
                  options={[
                    { value: "delay", label: "延迟从低到高" },
                    { value: "status", label: "按可用状态" },
                    { value: "region", label: "按国家地区" },
                    { value: "name", label: "按节点名称" },
                  ]}
                />
              </div>
            </div>
          </section>

          {/* Section 3: Country-Level World Map Radar */}
          <section aria-label="世界地图雷达" className="card health-map-card">
            <div className="health-map-head">
              <div>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <h2 className="section-title">世界地图雷达</h2>
                  <span className="badge badge-primary mono">
                    {clusters.length} 个国家/地区
                  </span>
                </div>
                <p className="section-sub">
                  按国家/地区精确轮廓打点，颜色反映平均延迟；点击任意高亮国家或雷达光点即可筛选下方节点。
                </p>
              </div>
              <div className="health-map-head-right">
                {hoveredCountryName && !hoveredCluster && (
                  <span className="badge badge-neutral">{hoveredCountryName}</span>
                )}
                {activeRegionCluster && (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => setSelectedRegionCode(null)}
                  >
                    显示全球全部地区
                  </button>
                )}
              </div>
            </div>

            <div className="world-map-stage">
              <svg
                viewBox={`0 0 ${worldData.width} ${worldData.height}`}
                className="world-map-svg"
                role="img"
                aria-label="全球代理节点国家分布健康雷达图"
              >
                <defs>
                  <radialGradient id="mioRadarGlow" cx="56%" cy="46%" r="55%">
                    <stop offset="0%" stopColor="var(--map-glow-center)" />
                    <stop offset="100%" stopColor="transparent" />
                  </radialGradient>
                </defs>

                {/* Subtle radar ambient radial background */}
                <rect
                  x="0"
                  y="0"
                  width={worldData.width}
                  height={worldData.height}
                  fill="url(#mioRadarGlow)"
                />

                {/* Curved Natural Earth graticules */}
                <g className="world-map-graticule">
                  {GRATICULE_PATHS.map((d, i) => (
                    <path key={i} d={d} />
                  ))}
                </g>

                {/* 176 Real Natural Earth Country Outlines */}
                <g className="world-map-countries">
                  {WORLD_COUNTRIES.map((country) => {
                    const cluster = clusterByWorldId.get(country.id);
                    const isSelected = Boolean(
                      cluster && activeRegionCode === cluster.region.code
                    );
                    const color = cluster ? tierColor(cluster.tier) : undefined;
                    const zhLabel =
                      WORLD_COUNTRY_NAME_ZH[country.id] ||
                      getGeoRegionByWorldId(country.id)?.nameZh ||
                      country.name;
                    return (
                      <path
                        key={country.id}
                        d={country.d}
                        className={`world-country-path ${cluster ? "has-nodes" : ""} ${isSelected ? "selected" : ""}`}
                        style={
                          cluster
                            ? {
                                fill: isSelected
                                  ? `${color}48`
                                  : `${color}26`,
                                stroke: color,
                                strokeWidth: isSelected ? 1.4 : 0.9,
                              }
                            : undefined
                        }
                        onMouseEnter={() => {
                          if (cluster) {
                            setHoveredCluster(cluster);
                            setHoveredCountryName(null);
                          } else {
                            setHoveredCountryName(zhLabel);
                          }
                        }}
                        onMouseLeave={() => {
                          setHoveredCountryName(null);
                          if (cluster) {
                            setHoveredCluster((cur) =>
                              cur?.region.code === cluster.region.code ? null : cur
                            );
                          }
                        }}
                        onClick={() => {
                          if (cluster) toggleRegion(cluster.region.code);
                        }}
                      />
                    );
                  })}
                </g>

                {/* Glowing Interactive Region Radar Pins */}
                <g className="world-map-pins">
                  {clusters.map((cluster) => {
                    const color = tierColor(cluster.tier);
                    const isSelected = activeRegionCode === cluster.region.code;
                    const isHovered = hoveredCluster?.region.code === cluster.region.code;
                    const radius = Math.min(9.5, 4.8 + Math.sqrt(cluster.total) * 0.95);
                    return (
                      <g
                        key={cluster.region.code}
                        transform={`translate(${cluster.x}, ${cluster.y})`}
                        className={`world-pin-group ${isSelected ? "selected" : ""}`}
                        onMouseEnter={() => setHoveredCluster(cluster)}
                        onMouseLeave={() =>
                          setHoveredCluster((cur) =>
                            cur?.region.code === cluster.region.code ? null : cur
                          )
                        }
                        onClick={() => toggleRegion(cluster.region.code)}
                        role="button"
                        tabIndex={0}
                        aria-label={`${cluster.region.nameZh} ${cluster.total} 个节点`}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            toggleRegion(cluster.region.code);
                          }
                        }}
                      >
                        {/* Outer ambient pulse halo */}
                        <circle
                          r={radius + (isSelected || isHovered ? 8 : 5)}
                          fill={color}
                          fillOpacity={isSelected ? 0.32 : 0.2}
                          className="world-pin-pulse"
                        />
                        {isSelected && (
                          <circle
                            r={radius + 4}
                            fill="none"
                            stroke={color}
                            strokeWidth={1.6}
                          />
                        )}
                        {/* Main crisp dot */}
                        <circle
                          r={radius}
                          fill={color}
                          stroke="var(--map-pin-stroke)"
                          strokeWidth={1.5}
                        />
                        {/* Compact count text inside larger hubs */}
                        {cluster.total >= 2 && (
                          <text
                            y={0.5}
                            textAnchor="middle"
                            dominantBaseline="central"
                            className="world-pin-count"
                          >
                            {cluster.total > 99 ? "99+" : cluster.total}
                          </text>
                        )}
                      </g>
                    );
                  })}
                </g>
              </svg>

              {/* Floating Pin Tooltip */}
              {hoveredCluster && (
                <div
                  className="world-map-tooltip"
                  style={{
                    left: `${Math.min(82, Math.max(18, (hoveredCluster.x / worldData.width) * 100))}%`,
                    top: `${Math.max(14, (hoveredCluster.y / worldData.height) * 100)}%`,
                  }}
                >
                  <div className="world-map-tooltip-title">
                    <span>
                      {hoveredCluster.region.flag} {hoveredCluster.region.nameZh}
                    </span>
                    <span
                      className="mono"
                      style={{ color: tierColor(hoveredCluster.tier), fontWeight: 600 }}
                    >
                      {hoveredCluster.avgDelay !== null
                        ? `${hoveredCluster.avgDelay} ms`
                        : hoveredCluster.unhealthy > 0
                          ? "不可用"
                          : "待检测"}
                    </span>
                  </div>
                  <div className="world-map-tooltip-meta mono">
                    <span>总计 {hoveredCluster.total}</span>
                    <span>可用 {hoveredCluster.healthy}</span>
                    {hoveredCluster.minDelay !== null && (
                      <span>最快 {hoveredCluster.minDelay} ms</span>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Bottom Legend + Quick Region Pills */}
            <div className="health-map-foot">
              <div className="health-legend">
                <span className="health-legend-item">
                  <span className="legend-dot" style={{ background: "#10b981" }} />
                  <span>≤120ms</span>
                </span>
                <span className="health-legend-item">
                  <span className="legend-dot" style={{ background: "#3b82f6" }} />
                  <span>≤300ms</span>
                </span>
                <span className="health-legend-item">
                  <span className="legend-dot" style={{ background: "#f59e0b" }} />
                  <span>≤600ms</span>
                </span>
                <span className="health-legend-item">
                  <span className="legend-dot" style={{ background: "#ef4444" }} />
                  <span>&gt;600ms / 不可用</span>
                </span>
                <span className="health-legend-item">
                  <span className="legend-dot" style={{ background: "#94a3b8" }} />
                  <span>待检测</span>
                </span>
              </div>

              {clusters.length > 0 && (
                <div className="health-region-pills">
                  {clusters.slice(0, 10).map((c) => {
                    const active = activeRegionCode === c.region.code;
                    return (
                      <button
                        key={c.region.code}
                        type="button"
                        className={`health-region-pill ${active ? "active" : ""}`}
                        onClick={() => toggleRegion(c.region.code)}
                      >
                        <span
                          className="legend-dot"
                          style={{ background: tierColor(c.tier), width: 6, height: 6 }}
                        />
                        <span>{c.region.nameZh}</span>
                        <span className="mono" style={{ opacity: 0.75 }}>
                          {c.total}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </section>

          {/* Section 4: Filtered Node Health List */}
          <section aria-label="节点健康明细列表" className="card health-list-card">
            <div className="health-list-head">
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <h2 className="section-title">
                  {activeRegionCluster
                    ? `${activeRegionCluster.region.flag} ${activeRegionCluster.region.nameZh} 节点明细`
                    : "全部物理节点健康明细"}
                </h2>
                <span className="badge badge-neutral mono">
                  {displayedNodes.length} 个节点
                </span>
              </div>
              <span style={{ fontSize: 12, color: "var(--text-sub)" }}>
                点击单节点右侧按钮可独立重测延迟
              </span>
            </div>

            {displayedNodes.length === 0 ? (
              <div className="empty-state-box" style={{ padding: "28px 16px" }}>
                <div style={{ fontSize: 13 }}>当前筛选条件下没有匹配的节点</div>
              </div>
            ) : (
              <div className="health-node-grid">
                {displayedNodes.map((item) => {
                  const isTesting = testingNodes.has(item.node.name);
                  return (
                    <div
                      key={item.node.name}
                      className={`health-node-row ${item.status}`}
                    >
                      <div className="health-node-main">
                        <span
                          className="health-node-status-icon"
                          title={
                            isTesting
                              ? "检测中"
                              : item.status === "healthy"
                                ? "可用"
                                : item.status === "unhealthy"
                                  ? "超时/不可用"
                                  : "尚未测速"
                          }
                        >
                          {isTesting ? (
                            <Loader2
                              size={15}
                              className="is-spinning"
                              style={{ color: "var(--primary)" }}
                            />
                          ) : item.status === "healthy" ? (
                            <CheckCircle2 size={15} style={{ color: "#10b981" }} />
                          ) : item.status === "unhealthy" ? (
                            <XCircle size={15} style={{ color: "var(--error)" }} />
                          ) : (
                            <Clock size={15} style={{ color: "var(--text-muted)" }} />
                          )}
                        </span>

                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div className="health-node-name" title={item.node.name}>
                            {item.label}
                          </div>
                          <div className="health-node-meta">
                            <span>{item.node.nodeType}</span>
                            {item.region && (
                              <>
                                <span>·</span>
                                <span>
                                  {item.region.flag} {item.region.nameZh}
                                </span>
                              </>
                            )}
                            {item.subLabel && (
                              <>
                                <span>·</span>
                                <span title={item.subLabel}>{item.subLabel}</span>
                              </>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="health-node-right">
                        <span
                          className={`${nodeDelayBadgeClass(item.status, item.delay)} mono`}
                        >
                          {isTesting
                            ? "检测中"
                            : item.delay !== null
                              ? `${item.delay} ms`
                              : item.status === "unhealthy"
                                ? "超时"
                                : "待测"}
                        </span>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm btn-icon"
                          disabled={!running || isTesting}
                          title={`单独检测 ${item.label}`}
                          aria-label={`检测 ${item.label}`}
                          onClick={() => onTestSingle(item.node.name)}
                        >
                          <RefreshCw
                            size={13}
                            className={isTesting ? "is-spinning" : ""}
                          />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}

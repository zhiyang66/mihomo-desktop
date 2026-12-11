import { stripNodeSubPrefix } from "./geoNodes";
import type { ProxyNodeItem } from "../types";

export const META_NODE_TYPES = new Set([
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

const BUILTIN_NON_TESTABLE_TYPES = new Set([
  "direct",
  "reject",
  "rejectdrop",
  "pass",
  "passrule",
  "compatible",
]);

const BUILTIN_NON_TESTABLE_NAMES = new Set([
  "DIRECT",
  "REJECT",
  "REJECT-DROP",
  "PASS",
  "COMPATIBLE",
]);

export type NodeHealthStatus = "healthy" | "unhealthy" | "untested";
export type LatencyTier = "fast" | "good" | "slow" | "bad" | "untested";

export function splitNodePrefix(raw: string): { source?: string; label: string } {
  return stripNodeSubPrefix(raw);
}

export function getNodeSourceKey(node: ProxyNodeItem): string | null {
  if (node.subscriptionId) return `sub:${node.subscriptionId}`;
  const parsed = splitNodePrefix(node.name);
  if (parsed.source) return `src:${parsed.source}`;
  return null;
}

export function getNodeSourceLabel(node: ProxyNodeItem): string | null {
  if (node.subscriptionName) return node.subscriptionName;
  const parsed = splitNodePrefix(node.name);
  return parsed.source || null;
}

export function isPhysicalNode(node: ProxyNodeItem): boolean {
  if (BUILTIN_NON_TESTABLE_NAMES.has(node.name.toUpperCase())) {
    return false;
  }
  return !META_NODE_TYPES.has(node.nodeType.toLowerCase());
}

export function isStrategyNode(nodeType: string): boolean {
  return META_NODE_TYPES.has(nodeType.toLowerCase());
}

export function isTestableNode(name: string, nodeType: string): boolean {
  if (BUILTIN_NON_TESTABLE_NAMES.has(name.toUpperCase())) {
    return false;
  }
  return !BUILTIN_NON_TESTABLE_TYPES.has(nodeType.toLowerCase());
}

export function getNodeHealthStatus(node: ProxyNodeItem): NodeHealthStatus {
  if (node.delay && node.delay > 0) return "healthy";
  if (node.alive === false) return "unhealthy";
  return "untested";
}

/**
 * Site-wide unified latency tiers:
 *   <= 120ms : fast (green / badge-success)
 *   <= 300ms : good (blue / badge-primary)
 *   <= 600ms : slow (amber / badge-warning)
 *   >  600ms or offline/timeout : bad (red / badge-error)
 *   untested : neutral
 */
export function delayToLatencyTier(
  delay?: number | null,
  alive = true
): LatencyTier {
  if (delay && delay > 0) {
    if (delay <= 120) return "fast";
    if (delay <= 300) return "good";
    if (delay <= 600) return "slow";
    return "bad";
  }
  if (!alive) return "bad";
  return "untested";
}

export function clusterLatencyTier(
  avgDelay: number | null,
  healthy: number,
  unhealthy: number
): LatencyTier {
  if (healthy > 0 && avgDelay !== null) {
    return delayToLatencyTier(avgDelay, true);
  }
  if (unhealthy > 0) return "bad";
  return "untested";
}

export function tierColor(tier: LatencyTier): string {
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

export function delayBadgeClass(delay?: number | null, alive = true): string {
  switch (delayToLatencyTier(delay, alive)) {
    case "fast":
      return "badge badge-success";
    case "good":
      return "badge badge-primary";
    case "slow":
      return "badge badge-warning";
    case "bad":
      return "badge badge-error";
    default:
      return "badge badge-neutral";
  }
}

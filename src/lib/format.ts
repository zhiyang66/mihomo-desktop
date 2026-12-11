export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes < 1024 * 1024 * 1024 * 1024) {
    const gb = bytes / (1024 * 1024 * 1024);
    return `${gb >= 100 ? gb.toFixed(1) : gb.toFixed(2)} GB`;
  }
  return `${(bytes / (1024 * 1024 * 1024 * 1024)).toFixed(2)} TB`;
}

export function formatMemory(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "—";
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatAssetSize(bytes?: number | null): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return "";
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatRate(bps: number, compactKb = false): string {
  if (!Number.isFinite(bps) || bps <= 0) return "0 B/s";
  if (bps < 1024) return `${Math.round(bps)} B/s`;
  if (bps < 1024 * 1024) {
    return `${(bps / 1024).toFixed(compactKb ? 0 : 1)} KB/s`;
  }
  return `${(bps / (1024 * 1024)).toFixed(1)} MB/s`;
}

export function formatAxisRate(bps: number): string {
  if (!Number.isFinite(bps) || bps <= 0) return "0 KB/s";
  if (bps < 1024 * 1024) return `${Math.round(bps / 1024)} KB/s`;
  const mb = bps / (1024 * 1024);
  return `${mb >= 10 ? Math.round(mb) : mb.toFixed(1)} MB/s`;
}

export function formatDuration(iso: string, endMs?: number): string {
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

export function formatUptime(startedAt?: number | null): string {
  if (!startedAt) return "未运行";
  const sec = Math.max(0, Math.floor(Date.now() / 1000) - startedAt);
  const mins = Math.floor(sec / 60);
  if (mins < 1) return "< 1 分钟";
  const days = Math.floor(mins / 1440);
  const hours = Math.floor((mins % 1440) / 60);
  const remMins = mins % 60;
  if (days > 0) return hours > 0 ? `${days} 天 ${hours} 小时` : `${days} 天`;
  if (hours > 0) return remMins > 0 ? `${hours} 小时 ${remMins} 分` : `${hours} 小时`;
  return `${remMins} 分钟`;
}

export function formatCoreVersion(raw?: string | null): string {
  if (!raw || !raw.trim()) return "未运行";
  const cleaned = raw.trim().replace(/^meta\s+/i, "");
  return cleaned.startsWith("v") || cleaned.startsWith("V") ? cleaned : `v${cleaned}`;
}

export function formatProviderTime(updatedAt?: string | null): string {
  if (!updatedAt) return "内置默认";
  const ts = Date.parse(updatedAt);
  if (Number.isNaN(ts)) return updatedAt;
  const mins = Math.max(0, Math.floor((Date.now() - ts) / 60000));
  if (mins < 1) return "刚刚";
  if (mins < 60) return `${mins}m 前`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h 前`;
  return `${Math.floor(hrs / 24)}d 前`;
}

export function formatPublished(iso?: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function formatExpireDetail(expireSec: number): {
  text: string;
  tone: "normal" | "warn" | "danger";
} {
  if (!Number.isFinite(expireSec) || expireSec <= 0) {
    return { text: "长期有效", tone: "normal" };
  }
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

export function maskUrl(raw: string): string {
  if (!raw) return "";
  if (!raw.startsWith("http")) return raw;
  const idx = raw.indexOf("?");
  if (idx > 0) return `${raw.slice(0, Math.min(idx + 12, raw.length))}••••`;
  return raw;
}

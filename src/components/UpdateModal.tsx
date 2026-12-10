import {
  ArrowRight,
  CheckCircle2,
  Download,
  ExternalLink,
  FolderOpen,
  Loader2,
  Package,
  RefreshCw,
} from "lucide-react";
import { Modal } from "./Modal";
import type { AppUpdateInfo, DownloadedUpdateResult } from "../types";

interface UpdateModalProps {
  open: boolean;
  info: AppUpdateInfo | null;
  checkError?: string | null;
  checking: boolean;
  downloading: boolean;
  downloaded: DownloadedUpdateResult | null;
  onClose: () => void;
  onRecheck: () => void;
  onDownload: (downloadUrl: string, assetName: string) => void;
  onOpenExternal: (target: string) => void;
  onOpenFolder: (filePath: string) => void;
}

function formatSize(bytes?: number | null): string {
  if (!bytes || bytes <= 0) return "";
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatPublished(iso?: string | null): string | null {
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

export function UpdateModal({
  open,
  info,
  checkError,
  checking,
  downloading,
  downloaded,
  onClose,
  onRecheck,
  onDownload,
  onOpenExternal,
  onOpenFolder,
}: UpdateModalProps) {
  const pubText = formatPublished(info?.publishedAt);

  return (
    <Modal
      open={open}
      title="客户端版本与更新"
      icon={<Download size={16} />}
      size="default"
      onClose={onClose}
      leftFooter={
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          {info && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => onOpenExternal(info.htmlUrl)}
            >
              <ExternalLink size={14} />
              <span>GitHub Releases</span>
            </button>
          )}
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={checking || downloading}
            onClick={onRecheck}
          >
            <RefreshCw size={13} className={checking ? "is-spinning" : ""} />
            <span>重新检查</span>
          </button>
        </div>
      }
      footer={
        <>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onClose}>
            关闭
          </button>

          {downloaded ? (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => onOpenExternal(downloaded.filePath)}
            >
              <Package size={14} />
              <span>打开安装包</span>
            </button>
          ) : (
            info?.hasUpdate &&
            info.downloadUrl &&
            info.assetName && (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={downloading}
                onClick={() => onDownload(info.downloadUrl!, info.assetName!)}
              >
                {downloading ? (
                  <>
                    <Loader2 size={14} className="is-spinning" />
                    <span>下载中...</span>
                  </>
                ) : (
                  <>
                    <Download size={14} />
                    <span>下载安装包</span>
                  </>
                )}
              </button>
            )
          )}
        </>
      }
    >
      {checking && !info ? (
        <div
          style={{
            padding: "28px 12px",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: 10,
            color: "var(--text-sub)",
            fontSize: 13,
          }}
        >
          <Loader2 size={22} className="is-spinning" style={{ color: "var(--primary)" }} />
          <span>正在连接 GitHub Releases 检查最新版本...</span>
        </div>
      ) : checkError && !info ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 12, padding: "8px 0" }}>
          <div className="form-error-banner" role="alert">
            检查更新失败：{checkError}
          </div>
          <div style={{ fontSize: 12.5, color: "var(--text-sub)" }}>
            请确认网络连接或代理可用后点击左下角「重新检查」，也可直接前往 GitHub Releases 手动查看。
          </div>
        </div>
      ) : info ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          {checkError && (
            <div className="form-error-banner" role="alert">
              重新检查失败：{checkError}
            </div>
          )}
          <div className="update-banner">
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <span className="badge badge-neutral mono">当前 v{info.currentVersion}</span>
              <ArrowRight size={14} style={{ color: "var(--text-muted)" }} />
              <span
                className={`badge ${info.hasUpdate ? "badge-primary" : "badge-success"} mono`}
              >
                最新 v{info.latestVersion}
              </span>
              {pubText && (
                <span style={{ fontSize: 11, color: "var(--text-muted)", marginLeft: "auto" }}>
                  发布于 {pubText}
                </span>
              )}
            </div>
            <div style={{ fontSize: 14, fontWeight: 600, color: "var(--text)" }}>
              {info.releaseName}
            </div>
            <div style={{ fontSize: 12.5, color: "var(--text-sub)" }}>{info.message}</div>
          </div>

          <div>
            <div className="field-label" style={{ marginBottom: 6 }}>
              更新日志
            </div>
            <pre className="update-notes-box">{info.releaseNotes}</pre>
          </div>

          {info.assetName && info.downloadUrl ? (
            <div className="update-asset-box">
              <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
                <Package size={16} style={{ color: "var(--primary)", flexShrink: 0 }} />
                <div style={{ minWidth: 0 }}>
                  <div
                    className="mono"
                    style={{
                      fontSize: 12.5,
                      fontWeight: 600,
                      color: "var(--text)",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                    }}
                    title={info.assetName}
                  >
                    {info.assetName}
                  </div>
                  <div style={{ fontSize: 11.5, color: "var(--text-sub)" }}>
                    已自动匹配当前系统安装包
                    {info.assetSize ? ` · ${formatSize(info.assetSize)}` : ""}
                  </div>
                </div>
              </div>
              {downloaded && (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => onOpenFolder(downloaded.filePath)}
                >
                  <FolderOpen size={14} />
                  <span>打开目录</span>
                </button>
              )}
            </div>
          ) : info.hasUpdate ? (
            <div className="alert-warning-callout" style={{ marginTop: 0 }}>
              当前 Release 暂未匹配到本机架构的直链安装包，请点击左下角「GitHub Releases」前往下载。
            </div>
          ) : null}

          {downloaded && (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                padding: "9px 12px",
                borderRadius: "var(--radius-sm)",
                background: "var(--success-bg)",
                color: "var(--success-fg)",
                fontSize: 12,
              }}
            >
              <CheckCircle2 size={15} style={{ flexShrink: 0 }} />
              <span
                className="mono"
                style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
                title={downloaded.filePath}
              >
                已下载至：{downloaded.filePath}
              </span>
            </div>
          )}
        </div>
      ) : null}
    </Modal>
  );
}

import { RefreshCw, Terminal, Trash2 } from "lucide-react";
import { Modal } from "./Modal";
import type { LogEntry } from "../types";

interface LogsModalProps {
  open: boolean;
  configPath: string;
  logs: LogEntry[];
  onClose: () => void;
  onRefresh: () => void;
  onClear: () => void;
}

export function LogsModal({
  open,
  configPath,
  logs,
  onClose,
  onRefresh,
  onClear,
}: LogsModalProps) {
  return (
    <Modal
      open={open}
      title="Mihomo 内核运行日志"
      subtitle={configPath}
      icon={<Terminal size={16} />}
      size="wide"
      onClose={onClose}
      leftFooter={
        <button
          type="button"
          className="btn btn-text-danger btn-sm"
          onClick={onClear}
        >
          <Trash2 size={14} />
          <span>清空日志</span>
        </button>
      }
      footer={
        <>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={onRefresh}
          >
            <RefreshCw size={14} />
            <span>刷新</span>
          </button>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={onClose}
          >
            关闭
          </button>
        </>
      }
    >
      <div className="log-viewer selectable">
        {logs.length === 0 ? (
          <div style={{ color: "var(--text-muted)" }}>暂无内核日志输出</div>
        ) : (
          logs.map((entry, idx) => (
            <div key={`${entry.time}-${idx}`} style={{ display: "flex", gap: 10 }}>
              <span style={{ color: "var(--text-muted)", flexShrink: 0 }}>
                {entry.time}
              </span>
              <span
                style={{
                  color:
                    entry.level === "error"
                      ? "var(--error-fg)"
                      : entry.level === "warning" || entry.level === "warn"
                        ? "var(--warning-fg)"
                        : "var(--text)",
                  wordBreak: "break-all",
                }}
              >
                {entry.message}
              </span>
            </div>
          ))
        )}
      </div>
    </Modal>
  );
}

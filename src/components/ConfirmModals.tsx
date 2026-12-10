import { useEffect, useState } from "react";
import { AlertTriangle, BrushCleaning, Loader2, Trash2 } from "lucide-react";
import { Modal } from "./Modal";

interface ConfirmDangerModalProps {
  open: boolean;
  title: string;
  description: string;
  hint?: string;
  icon?: React.ReactNode;
  confirmLabel?: string;
  onClose: () => void;
  onConfirm: () => Promise<void> | void;
}

export function ConfirmDangerModal({
  open,
  title,
  description,
  hint,
  icon,
  confirmLabel = "确认执行",
  onClose,
  onConfirm,
}: ConfirmDangerModalProps) {
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) setBusy(false);
  }, [open]);

  const handleConfirm = async () => {
    setBusy(true);
    try {
      await onConfirm();
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      title={title}
      size="compact"
      hideHeader
      onClose={() => !busy && onClose()}
      footer={
        <>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={busy}
            onClick={onClose}
          >
            暂不执行
          </button>
          <button
            type="button"
            className="btn btn-danger btn-sm"
            disabled={busy}
            onClick={() => void handleConfirm()}
          >
            {busy && <Loader2 size={13} className="is-spinning" />}
            <span>{busy ? "执行中..." : confirmLabel}</span>
          </button>
        </>
      }
    >
      <div className="alert-dialog-body">
        <span className="alert-icon-circle warning">
          {icon ?? <BrushCleaning size={19} />}
        </span>
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 6,
            minWidth: 0,
          }}
        >
          <h2 className="section-title" style={{ margin: 0 }}>
            {title}
          </h2>
          <p style={{ margin: 0, fontSize: 13, color: "var(--text-sub)" }}>
            {description}
          </p>
          {hint && (
            <span style={{ fontSize: 11, color: "var(--text-sub)" }}>{hint}</span>
          )}
        </div>
      </div>
    </Modal>
  );
}

interface ConfirmDeleteModalProps {
  open: boolean;
  targetName: string;
  impactText?: string;
  onClose: () => void;
  onConfirm: () => Promise<void> | void;
}

export function ConfirmDeleteModal({
  open,
  targetName,
  impactText = "删除后不可恢复；若该订阅或分组当前正在被规则引用，将自动从多订阅节点池与策略链路中移除。",
  onClose,
  onConfirm,
}: ConfirmDeleteModalProps) {
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) setBusy(false);
  }, [open]);

  const handleConfirm = async () => {
    setBusy(true);
    try {
      await onConfirm();
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      title="确认删除该配置？"
      size="compact"
      hideHeader
      onClose={() => !busy && onClose()}
      footer={
        <>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={busy}
            onClick={onClose}
          >
            取消
          </button>
          <button
            type="button"
            className="btn btn-danger btn-sm"
            disabled={busy}
            onClick={() => void handleConfirm()}
          >
            {busy && <Loader2 size={13} className="is-spinning" />}
            <span>{busy ? "删除中..." : "确认删除"}</span>
          </button>
        </>
      }
    >
      <div className="alert-dialog-body">
        <span className="alert-icon-circle error">
          <Trash2 size={19} />
        </span>
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 6,
            minWidth: 0,
          }}
        >
          <h2 className="section-title" style={{ margin: 0 }}>
            确认删除该配置？
          </h2>
          <p style={{ margin: 0, fontSize: 13, color: "var(--text-sub)" }}>
            即将永久移除{" "}
            <strong style={{ color: "var(--text)", fontWeight: 600 }}>
              {targetName}
            </strong>
            。
          </p>
          <div className="alert-warning-callout">
            <AlertTriangle size={14} style={{ flexShrink: 0, marginTop: 1 }} />
            <span>{impactText}</span>
          </div>
        </div>
      </div>
    </Modal>
  );
}

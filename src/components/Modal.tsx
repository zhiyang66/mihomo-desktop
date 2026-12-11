import { useEffect, useRef } from "react";
import { X } from "lucide-react";

interface ModalProps {
  open: boolean;
  title?: string;
  titleBadge?: React.ReactNode;
  subtitle?: string;
  icon?: React.ReactNode;
  size?: "default" | "medium" | "wide" | "compact";
  hideHeader?: boolean;
  onClose: () => void;
  leftFooter?: React.ReactNode;
  footer?: React.ReactNode;
  children: React.ReactNode;
}

const WIDTH_MAP: Record<NonNullable<ModalProps["size"]>, number> = {
  compact: 460,
  medium: 520,
  default: 600,
  wide: 720,
};

export function Modal({
  open,
  title,
  titleBadge,
  subtitle,
  icon,
  size = "default",
  hideHeader = false,
  onClose,
  leftFooter,
  footer,
  children,
}: ModalProps) {
  const backdropRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key !== "Escape") return;
      const modals = document.querySelectorAll('[aria-modal="true"]');
      if (modals.length > 0 && modals[modals.length - 1] !== backdropRef.current) {
        return;
      }
      onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      ref={backdropRef}
      className="modal-backdrop"
      role={hideHeader ? "alertdialog" : "dialog"}
      aria-modal="true"
      aria-label={title}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-card" style={{ maxWidth: WIDTH_MAP[size] }}>
        {!hideHeader && (
          <header className="modal-header">
            <div className="modal-header-left">
              {icon && <span className="modal-icon-box">{icon}</span>}
              <div style={{ display: "flex", flexDirection: "column", minWidth: 0 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  {title && (
                    <h2 className="section-title" style={{ margin: 0 }}>
                      {title}
                    </h2>
                  )}
                  {titleBadge}
                </div>
                {subtitle && (
                  <span
                    className="mono"
                    style={{
                      fontSize: 11,
                      color: "var(--text-sub)",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {subtitle}
                  </span>
                )}
              </div>
            </div>
            <button
              type="button"
              className="win-btn"
              aria-label="关闭弹窗"
              onClick={onClose}
            >
              <X size={16} />
            </button>
          </header>
        )}

        {hideHeader ? children : <div className="modal-body">{children}</div>}

        {(leftFooter || footer) && (
          <footer className={`modal-footer ${leftFooter ? "" : "end"}`}>
            {leftFooter && <div>{leftFooter}</div>}
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              {footer}
            </div>
          </footer>
        )}
      </div>
    </div>
  );
}

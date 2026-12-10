import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown } from "lucide-react";

export interface SelectOption {
  value: string;
  label: string;
}

interface SelectMenuProps {
  value: string;
  options: SelectOption[];
  ariaLabel: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  compact?: boolean;
}

interface MenuPosition {
  top: number;
  left: number;
  width: number;
  maxHeight: number;
  openUp: boolean;
}

export function SelectMenu({
  value,
  options,
  ariaLabel,
  onChange,
  disabled = false,
  compact = false,
}: SelectMenuProps) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<MenuPosition | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const updatePosition = useCallback(() => {
    const btn = triggerRef.current;
    if (!btn) return;
    const rect = btn.getBoundingClientRect();
    const gap = 5;
    const desiredMax = 248;
    const spaceBelow = window.innerHeight - rect.bottom - gap - 12;
    const spaceAbove = rect.top - gap - 12;
    const openUp = spaceBelow < 160 && spaceAbove > spaceBelow;
    const maxHeight = Math.max(110, Math.min(desiredMax, openUp ? spaceAbove : spaceBelow));

    setPos({
      top: openUp ? rect.top - gap : rect.bottom + gap,
      left: Math.max(8, Math.min(rect.left, window.innerWidth - Math.max(rect.width, 160) - 8)),
      width: Math.max(rect.width, 140),
      maxHeight,
      openUp,
    });
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
  }, [open, updatePosition, options.length]);

  useEffect(() => {
    if (!open) return;
    const onDocDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target)) return;
      if (menuRef.current?.contains(target)) return;
      e.stopPropagation();
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
      }
    };
    const onReflow = () => updatePosition();

    document.addEventListener("mousedown", onDocDown, true);
    document.addEventListener("keydown", onKey, true);
    window.addEventListener("resize", onReflow);
    window.addEventListener("scroll", onReflow, true);
    return () => {
      document.removeEventListener("mousedown", onDocDown, true);
      document.removeEventListener("keydown", onKey, true);
      window.removeEventListener("resize", onReflow);
      window.removeEventListener("scroll", onReflow, true);
    };
  }, [open, updatePosition]);

  const current = options.find((o) => o.value === value) || options[0];

  const menuEl =
    open && pos
      ? createPortal(
          <div
            ref={menuRef}
            className="dropdown-menu-portal"
            role="listbox"
            style={{
              position: "fixed",
              top: pos.top,
              left: pos.left,
              minWidth: Math.min(pos.width, window.innerWidth - pos.left - 8),
              maxWidth: Math.min(360, window.innerWidth - pos.left - 8),
              maxHeight: pos.maxHeight,
              transform: pos.openUp ? "translateY(-100%)" : undefined,
              zIndex: 9999,
            }}
          >
            {options.map((opt) => {
              const active = opt.value === value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="option"
                  aria-selected={active}
                  className={`dropdown-item ${active ? "active" : ""}`}
                  onClick={() => {
                    onChange(opt.value);
                    setOpen(false);
                  }}
                >
                  <span className="dropdown-item-text">{opt.label}</span>
                  {active && <Check size={14} style={{ flexShrink: 0 }} />}
                </button>
              );
            })}
          </div>,
          document.body
        )
      : null;

  return (
    <div className="dropdown">
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        className={`dropdown-trigger ${compact ? "compact" : ""} ${open ? "open" : ""}`}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => !disabled && setOpen((v) => !v)}
      >
        <span className="dropdown-value">{current?.label ?? "—"}</span>
        <ChevronDown size={14} className="dropdown-chevron" />
      </button>
      {menuEl}
    </div>
  );
}

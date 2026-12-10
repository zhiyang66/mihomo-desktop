import { useEffect, useState } from "react";
import { FolderPlus, Trash2 } from "lucide-react";
import { Modal } from "./Modal";
import { SelectMenu } from "./SelectMenu";
import type { CustomProxyGroup, Subscription } from "../types";

const STRATEGY_OPTIONS = [
  { value: "url-test", label: "自动测速 (URL-Test)" },
  { value: "select", label: "手动选择 (Selector)" },
  { value: "fallback", label: "故障转移 (Fallback)" },
  { value: "load-balance", label: "负载均衡 (Load-Balance)" },
];

interface GroupModalProps {
  open: boolean;
  initial: CustomProxyGroup | null;
  subscriptions: Subscription[];
  providerCounts: Record<string, number>;
  canDelete: boolean;
  onClose: () => void;
  onSave: (group: CustomProxyGroup) => Promise<void>;
  onRequestDelete?: (group: CustomProxyGroup) => void;
}

const EMPTY_GROUP: CustomProxyGroup = {
  id: "",
  name: "",
  groupType: "url-test",
  testUrl: "https://www.gstatic.com/generate_204",
  interval: 300,
  subscriptionIds: [],
  filter: "",
  comment: "",
};

export function GroupModal({
  open,
  initial,
  subscriptions,
  providerCounts,
  canDelete,
  onClose,
  onSave,
  onRequestDelete,
}: GroupModalProps) {
  const [draft, setDraft] = useState<CustomProxyGroup>(EMPTY_GROUP);
  const [intervalText, setIntervalText] = useState("300");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      const next = initial ? { ...initial } : { ...EMPTY_GROUP };
      setDraft(next);
      setIntervalText(String(next.interval || 300));
      setError(null);
    }
  }, [open, initial]);

  const enabledSubs = subscriptions.filter((s) => s.enabled);
  const enabledIdSet = new Set(enabledSubs.map((s) => s.id));
  const cleanedSelected = draft.subscriptionIds.filter((id) => enabledIdSet.has(id));
  const effectiveIds =
    cleanedSelected.length === 0
      ? enabledSubs.map((s) => s.id)
      : cleanedSelected;

  const selectedNodesTotal = enabledSubs
    .filter((s) => effectiveIds.includes(s.id))
    .reduce((sum, s) => sum + (providerCounts[s.id] || 0), 0);

  const toggleSub = (subId: string) => {
    const current = new Set(effectiveIds);
    if (current.has(subId)) {
      if (current.size <= 1) return;
      current.delete(subId);
    } else {
      current.add(subId);
    }
    const next = Array.from(current);
    setDraft({
      ...draft,
      subscriptionIds: next.length === enabledSubs.length ? [] : next,
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft.name.trim()) return;
    const parsedInt = Number(intervalText);
    const clampedInterval = Number.isFinite(parsedInt)
      ? Math.max(30, Math.min(3600, Math.round(parsedInt)))
      : 300;
    setSaving(true);
    setError(null);
    try {
      await onSave({
        ...draft,
        interval: clampedInterval,
        subscriptionIds:
          cleanedSelected.length === 0 || cleanedSelected.length === enabledSubs.length
            ? []
            : cleanedSelected,
      });
      onClose();
    } catch (err) {
      setError(String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      title={draft.id ? "编辑代理分组" : "新建代理分组"}
      subtitle="配置策略组调度方式与多订阅节点筛选范围"
      icon={<FolderPlus size={16} />}
      onClose={onClose}
      leftFooter={
        draft.id && canDelete && initial && onRequestDelete ? (
          <button
            type="button"
            className="btn btn-text-danger btn-sm"
            onClick={() => {
              onClose();
              onRequestDelete(initial);
            }}
          >
            <Trash2 size={14} />
            <span>删除分组</span>
          </button>
        ) : undefined
      }
      footer={
        <>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onClose}>
            取消
          </button>
          <button
            type="submit"
            form="stitch-group-form"
            className="btn btn-primary btn-sm"
            disabled={saving || !draft.name.trim()}
          >
            {saving ? "保存中..." : "保存分组"}
          </button>
        </>
      }
    >
      <form
        id="stitch-group-form"
        onSubmit={handleSubmit}
        style={{ display: "flex", flexDirection: "column", gap: 12 }}
      >
        {error && <div className="form-error-banner" role="alert">{error}</div>}
        <div className="form-grid-2">
          <div className="field">
            <label className="field-label">分组名称</label>
            <input
              type="text"
              className="input"
              placeholder="例如：Streaming 流媒体"
              value={draft.name}
              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              required
            />
          </div>

          <div className="field">
            <label className="field-label">调度策略</label>
            <SelectMenu
              ariaLabel="调度策略"
              value={draft.groupType}
              options={STRATEGY_OPTIONS}
              onChange={(val) =>
                setDraft({
                  ...draft,
                  groupType: val as CustomProxyGroup["groupType"],
                })
              }
            />
          </div>
        </div>

        {/* Stitch 07_modal_group: 3-column inset health-check box */}
        {draft.groupType !== "select" && (
          <div
            className="form-grid-3"
            style={{
              padding: 12,
              borderRadius: "var(--radius-sm)",
              background: "var(--surface-low)",
              border: "1px solid var(--border)",
            }}
          >
            <div className="field" style={{ gridColumn: "span 2" }}>
              <label className="field-label">测速目标 URL</label>
              <input
                type="url"
                className="input bg-white mono"
                value={draft.testUrl}
                onChange={(e) => setDraft({ ...draft, testUrl: e.target.value })}
              />
            </div>
            <div className="field">
              <label className="field-label">测速间隔 (秒)</label>
              <input
                type="number"
                className="input bg-white mono"
                style={{ textAlign: "right" }}
                min={30}
                max={3600}
                value={intervalText}
                onChange={(e) => setIntervalText(e.target.value)}
                onBlur={() => {
                  const n = Number(intervalText);
                  if (!Number.isFinite(n) || n < 30 || n > 3600) {
                    setIntervalText(String(Math.max(30, Math.min(3600, Math.round(n || 300)))));
                  }
                }}
              />
            </div>
          </div>
        )}

        <div className="field">
          <div className="summary-row">
            <label className="field-label">包含订阅节点池（多合一模式）</label>
            <span className="mono" style={{ fontSize: 11, color: "var(--primary)" }}>
              已选 {effectiveIds.length} 个订阅 · 共 {selectedNodesTotal} 节点
            </span>
          </div>
          {enabledSubs.length === 0 ? (
            <div
              style={{
                padding: "9px 12px",
                borderRadius: "var(--radius-sm)",
                background: "var(--surface-low)",
                border: "1px solid var(--border)",
                fontSize: 12,
                color: "var(--text-sub)",
              }}
            >
              暂无已启用订阅，将自动包含后续启用的全部订阅节点
            </div>
          ) : (
            <div className="form-grid-2">
              {enabledSubs.map((sub) => {
                const checked = effectiveIds.includes(sub.id);
                return (
                  <label
                    key={sub.id}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 8,
                      padding: "8px 12px",
                      borderRadius: "var(--radius-sm)",
                      border: `1px solid ${
                        checked ? "var(--primary-container)" : "var(--border)"
                      }`,
                      background: checked
                        ? "var(--primary-tint)"
                        : "var(--surface-low)",
                      cursor: "pointer",
                      fontSize: 13,
                    }}
                  >
                    <span
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 6,
                        minWidth: 0,
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={checked && effectiveIds.length <= 1}
                        title={checked && effectiveIds.length <= 1 ? "至少保留 1 个订阅" : undefined}
                        onChange={() => toggleSub(sub.id)}
                      />
                      <span
                        style={{
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {sub.name}
                      </span>
                    </span>
                    <span
                      className="mono"
                      style={{
                        fontSize: 11,
                        color: checked ? "var(--on-primary-tint)" : "var(--text-sub)",
                        flexShrink: 0,
                      }}
                    >
                      {providerCounts[sub.id] ?? 0} 节点
                    </span>
                  </label>
                );
              })}
            </div>
          )}
        </div>

        <div className="field">
          <label className="field-label">节点名称筛选正则 (Filter)</label>
          <input
            type="text"
            className="input mono"
            placeholder="例如：(?i)(HK|香港|SG|新加坡|TW|台湾)"
            value={draft.filter}
            onChange={(e) => setDraft({ ...draft, filter: e.target.value })}
          />
        </div>

        <div className="field">
          <label className="field-label">备注 / 说明</label>
          <input
            type="text"
            className="input"
            placeholder="例如：香港 / 新加坡流媒体解锁专用节点池"
            value={draft.comment}
            onChange={(e) => setDraft({ ...draft, comment: e.target.value })}
          />
        </div>
      </form>
    </Modal>
  );
}

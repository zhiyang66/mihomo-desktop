import { useEffect, useMemo, useState } from "react";
import { Route, Trash2 } from "lucide-react";
import { Modal } from "./Modal";
import { SelectMenu } from "./SelectMenu";
import type { CustomProxyGroup, CustomRule } from "../types";

const RULE_TYPE_OPTIONS = [
  { value: "DOMAIN-SUFFIX", label: "域名后缀 (DOMAIN-SUFFIX)" },
  { value: "DOMAIN-KEYWORD", label: "域名关键字 (DOMAIN-KEYWORD)" },
  { value: "DOMAIN", label: "精确域名 (DOMAIN)" },
  { value: "RULE-SET", label: "内置规则集 (RULE-SET)" },
  { value: "GEOSITE", label: "站点集合 (GEOSITE)" },
  { value: "GEOIP", label: "IP 归属地 (GEOIP)" },
  { value: "IP-CIDR", label: "IP 网段 (IP-CIDR)" },
  { value: "PROCESS-NAME", label: "进程名称 (PROCESS-NAME)" },
];

const BUILTIN_RULESET_NAMES = [
  "ai-intl",
  "geosite-cn",
  "geoip-cn",
  "reject-ads",
  "private-domain",
  "private-ip",
  "github",
  "youtube",
  "netflix",
  "disney",
  "tiktok",
  "spotify",
  "telegram-domain",
  "telegram-ip",
  "discord",
  "twitter",
  "apple-cn",
  "apple",
  "microsoft-cn",
  "microsoft",
  "steam-cn",
  "steam",
  "bilibili",
  "google",
  "gfw",
];

interface RuleModalProps {
  open: boolean;
  initial: CustomRule | null;
  proxyGroups: CustomProxyGroup[];
  allowRuleSet?: boolean;
  extraTargetNames?: string[];
  onClose: () => void;
  onSave: (rule: CustomRule) => Promise<void>;
  onRequestDelete?: (rule: CustomRule) => void;
}

const EMPTY_RULE: CustomRule = {
  id: "",
  ruleType: "DOMAIN-SUFFIX",
  payload: "",
  action: "DIRECT",
  enabled: true,
  comment: "",
  noResolve: false,
};

export function RuleModal({
  open,
  initial,
  proxyGroups,
  allowRuleSet = true,
  extraTargetNames,
  onClose,
  onSave,
  onRequestDelete,
}: RuleModalProps) {
  const [draft, setDraft] = useState<CustomRule>(EMPTY_RULE);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const ruleTypeOptions = useMemo(
    () =>
      allowRuleSet
        ? RULE_TYPE_OPTIONS
        : RULE_TYPE_OPTIONS.filter((o) => o.value !== "RULE-SET"),
    [allowRuleSet]
  );

  const targetOptions = useMemo(() => {
    const names = extraTargetNames
      ? extraTargetNames.filter((n) => n !== "GLOBAL" && n !== "DIRECT" && n !== "REJECT")
      : proxyGroups.map((g) => g.name);
    const seen = new Set<string>();
    const base = names
      .filter((n) => {
        if (seen.has(n)) return false;
        seen.add(n);
        return true;
      })
      .map((n) => ({ value: n, label: n }));
    return [
      ...base,
      { value: "DIRECT", label: "Direct 本地直连" },
      { value: "REJECT", label: "REJECT 拦截" },
    ];
  }, [proxyGroups, extraTargetNames]);

  useEffect(() => {
    if (open) {
      setDraft(initial ? { ...initial } : { ...EMPTY_RULE });
      setError(null);
    }
  }, [open, initial]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft.payload.trim()) return;
    setSaving(true);
    setError(null);
    try {
      await onSave(draft);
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
      title={draft.id ? "编辑分流规则" : "新增分流规则"}
      subtitle="规则将按从上到下的顺序优先匹配"
      icon={<Route size={16} />}
      onClose={onClose}
      leftFooter={
        draft.id && initial && onRequestDelete ? (
          <button
            type="button"
            className="btn btn-text-danger btn-sm"
            onClick={() => {
              onClose();
              onRequestDelete(initial);
            }}
          >
            <Trash2 size={14} />
            <span>删除规则</span>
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
            form="stitch-rule-form"
            className="btn btn-primary btn-sm"
            disabled={saving || !draft.payload.trim()}
          >
            {saving ? "保存中..." : "保存规则"}
          </button>
        </>
      }
    >
      <form
        id="stitch-rule-form"
        onSubmit={handleSubmit}
        style={{ display: "flex", flexDirection: "column", gap: 12 }}
      >
        {error && <div className="form-error-banner" role="alert">{error}</div>}
        <div className="form-grid-2">
          <div className="field">
            <label className="field-label">规则类型</label>
            <SelectMenu
              ariaLabel="规则类型"
              value={draft.ruleType}
              options={ruleTypeOptions}
              onChange={(val) => {
                const nextType = val as CustomRule["ruleType"];
                const nextPayload =
                  nextType === "RULE-SET"
                    ? BUILTIN_RULESET_NAMES.includes(draft.payload)
                      ? draft.payload
                      : BUILTIN_RULESET_NAMES[0]
                    : draft.ruleType === "RULE-SET"
                      ? ""
                      : draft.payload;
                const autoNoResolve =
                  nextType === "IP-CIDR" || nextType === "GEOIP"
                    ? true
                    : draft.ruleType === "IP-CIDR" || draft.ruleType === "GEOIP"
                      ? false
                      : draft.noResolve;
                setDraft({
                  ...draft,
                  ruleType: nextType,
                  payload: nextPayload,
                  noResolve: autoNoResolve,
                });
              }}
            />
          </div>

          <div className="field">
            <label className="field-label">目标策略分组</label>
            <SelectMenu
              ariaLabel="目标策略分组"
              value={draft.action}
              options={targetOptions}
              onChange={(val) => setDraft({ ...draft, action: val })}
            />
          </div>
        </div>

        <div className="field">
          <label className="field-label">匹配内容</label>
          {draft.ruleType === "RULE-SET" ? (
            <SelectMenu
              ariaLabel="选择内置规则集"
              value={
                BUILTIN_RULESET_NAMES.includes(draft.payload)
                  ? draft.payload
                  : BUILTIN_RULESET_NAMES[0]
              }
              options={BUILTIN_RULESET_NAMES.map((n) => ({ value: n, label: n }))}
              onChange={(val) => setDraft({ ...draft, payload: val })}
            />
          ) : (
            <input
              type="text"
              className="input mono"
              placeholder="例如：claude.ai 或 10.0.0.0/8"
              value={draft.payload}
              onChange={(e) => setDraft({ ...draft, payload: e.target.value })}
              autoFocus
              required
            />
          )}
        </div>

        <div className="field">
          <label className="field-label">备注 / 评论</label>
          <textarea
            rows={2}
            className="textarea"
            placeholder="写点说明方便日后维护..."
            value={draft.comment}
            onChange={(e) => setDraft({ ...draft, comment: e.target.value })}
          />
        </div>

        {/* Stitch 08_modal_rule exact: inset no-resolve toggle card */}
        <div
          style={{
            padding: 12,
            borderRadius: "var(--radius-sm)",
            background: "var(--surface-low)",
            border: "1px solid var(--border)",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
          }}
        >
          <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
            <span style={{ fontSize: 13, fontWeight: 500, color: "var(--text)" }}>
              跳过 DNS 解析 (no-resolve)
            </span>
            <span style={{ fontSize: 11, color: "var(--text-sub)" }}>
              仅对 IP 类规则生效，避免提前触发本地 DNS 查询
            </span>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={draft.noResolve}
            className="switch sm"
            onClick={() => setDraft({ ...draft, noResolve: !draft.noResolve })}
          >
            <span className="switch-thumb" />
          </button>
        </div>
      </form>
    </Modal>
  );
}

import { useEffect, useRef, useState } from "react";
import { FileUp, FolderOpen } from "lucide-react";
import { Modal } from "./Modal";
import { SelectMenu } from "./SelectMenu";

interface ImportLocalModalProps {
  open: boolean;
  onClose: () => void;
  onImport: (params: {
    id: string;
    name: string;
    filename: string;
    content: string;
    role: "primary" | "backup";
    prefix: string;
    enableNow: boolean;
  }) => Promise<void>;
}

const ROLE_OPTIONS = [
  { value: "primary", label: "主力优先 (Primary)" },
  { value: "backup", label: "备用兜底 (Backup)" },
];

export function ImportLocalModal({
  open,
  onClose,
  onImport,
}: ImportLocalModalProps) {
  const [file, setFile] = useState<{
    name: string;
    content: string;
    sizeKb: string;
  } | null>(null);
  const [displayName, setDisplayName] = useState("");
  const [role, setRole] = useState<"primary" | "backup">("primary");
  const [enableNow, setEnableNow] = useState(true);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) {
      setFile(null);
      setDisplayName("");
      setRole("primary");
      setEnableNow(true);
      setDragging(false);
      setError(null);
    }
  }, [open]);

  const resetAndClose = () => {
    setFile(null);
    setDisplayName("");
    setRole("primary");
    setEnableNow(true);
    setDragging(false);
    setError(null);
    onClose();
  };

  const readPicked = async (f: File) => {
    setError(null);
    const content = await f.text();
    if (!content.trim()) {
      setFile(null);
      setError("所选配置文件为空，请选择包含有效 YAML 内容的配置文件");
      return;
    }
    const sizeKb = (f.size / 1024).toFixed(1);
    setFile({ name: f.name, content, sizeKb });
    // Keep displayName manual so users name their own local profile clearly
    window.setTimeout(() => nameInputRef.current?.focus(), 40);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file || !displayName.trim()) return;
    setSaving(true);
    setError(null);
    try {
      await onImport({
        id: "",
        name: displayName.trim(),
        filename: file.name,
        content: file.content,
        role,
        prefix: "",
        enableNow,
      });
      resetAndClose();
    } catch (err) {
      setError(String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      title="导入本地配置文件"
      subtitle="支持 Clash / Mihomo 标准 .yaml 与 .yml 配置文件"
      icon={<FolderOpen size={16} />}
      size="medium"
      onClose={resetAndClose}
      footer={
        <>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={resetAndClose}
          >
            取消
          </button>
          <button
            type="submit"
            form="stitch-import-form"
            className="btn btn-primary btn-sm"
            disabled={saving || !file || !displayName.trim()}
            title={
              !file
                ? "请先选择或拖入本地 YAML 文件"
                : !displayName.trim()
                  ? "请填写配置显示名称"
                  : undefined
            }
          >
            {saving ? "导入中..." : "确认导入"}
          </button>
        </>
      }
    >
      <form
        id="stitch-import-form"
        onSubmit={handleSubmit}
        style={{ display: "flex", flexDirection: "column", gap: 12 }}
      >
        {error && <div className="form-error-banner" role="alert">{error}</div>}
        <input
          ref={inputRef}
          type="file"
          accept=".yaml,.yml,.txt"
          style={{ display: "none" }}
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void readPicked(f);
            e.target.value = "";
          }}
        />

        {/* Stitch 11_modal_import exact dashed dropzone */}
        <div
          role="button"
          tabIndex={0}
          className={`dropzone ${dragging ? "dragging" : ""}`}
          onClick={() => inputRef.current?.click()}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              inputRef.current?.click();
            }
          }}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node)) {
              setDragging(false);
            }
          }}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            const f = e.dataTransfer.files?.[0];
            if (f) void readPicked(f);
          }}
        >
          <FileUp size={26} style={{ color: "var(--primary)" }} />
          <span style={{ fontSize: 13, fontWeight: 500, color: "var(--text)" }}>
            拖拽 YAML 文件到此处，或点击浏览本地文件
          </span>
          <span className="mono" style={{ fontSize: 11, color: "var(--text-sub)" }}>
            {file
              ? `已选：${file.name} (${file.sizeKb} KB)`
              : "无需手动输入路径，自动复制到内核目录跨平台稳定运行"}
          </span>
        </div>

        <div className="form-grid-2">
          <div className="field">
            <label className="field-label">配置显示名称（必填，自定义）</label>
            <input
              ref={nameInputRef}
              type="text"
              className="input"
              placeholder="请填写自定义名称，例如：自建机场 / 公司专线"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              required
            />
          </div>

          <div className="field">
            <label className="field-label">容灾优先级角色</label>
            <SelectMenu
              ariaLabel="容灾优先级角色"
              value={role}
              options={ROLE_OPTIONS}
              onChange={(v) => setRole(v as "primary" | "backup")}
            />
          </div>
        </div>

        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
            padding: 12,
            borderRadius: "var(--radius-sm)",
            background: "var(--surface-tile)",
            cursor: "pointer",
          }}
          onClick={() => setEnableNow((v) => !v)}
        >
          <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
            <span style={{ fontSize: 13, fontWeight: 500, color: "var(--text)" }}>
              导入后立即启用
            </span>
            <span style={{ fontSize: 11, color: "var(--text-sub)" }}>
              多合一开启时将自动加入节点池；单订阅模式则直接切换为当前配置
            </span>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={enableNow}
            aria-label="导入后立即启用"
            className="switch sm"
            onClick={(e) => {
              e.stopPropagation();
              setEnableNow((v) => !v);
            }}
          >
            <span className="switch-thumb" />
          </button>
        </div>
      </form>
    </Modal>
  );
}

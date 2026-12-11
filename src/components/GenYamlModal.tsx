import { Code2 } from "lucide-react";
import { Modal } from "./Modal";

interface GenYamlModalProps {
  content: string | null;
  configPath: string;
  onClose: () => void;
}

export function GenYamlModal({ content, configPath, onClose }: GenYamlModalProps) {
  return (
    <Modal
      open={content !== null}
      title="当前生效 Mihomo 配置 (config.yaml)"
      subtitle={configPath}
      icon={<Code2 size={16} />}
      size="wide"
      onClose={onClose}
      footer={
        <button
          type="button"
          className="btn btn-primary btn-sm"
          onClick={onClose}
        >
          关闭
        </button>
      }
    >
      <pre
        className="log-viewer selectable"
        style={{ margin: 0, whiteSpace: "pre-wrap", height: 340 }}
      >
        {content || ""}
      </pre>
    </Modal>
  );
}

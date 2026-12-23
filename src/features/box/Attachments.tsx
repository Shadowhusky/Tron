import { FileText, SquareTerminal, X } from "lucide-react";
import { Pictures } from "../../components/ui/Pictures";
import type { Attachment } from "../agent/assistant";
import { keepFocus } from "./Key";
import type { Shown } from "./useImages";

interface AttachmentsProps {
  images: Shown[];
  texts: Attachment[];
  onRemoveImage: (id: number) => void;
  onRemoveText: (index: number) => void;
  /** Puts a text that was attached into the box. */
  onUnpack: (index: number) => void;
  /** The lines marked in the changes, which what is typed is about. */
  mark?: string | null;
  onUnmark?: () => void;
}

/** What goes along with the request. */
export function Attachments({ images, texts, onRemoveImage, onRemoveText, onUnpack, mark, onUnmark }: AttachmentsProps) {
  const remove = (what: string, run: () => void) => (
    <button type="button" aria-label={`Remove ${what}`} title="Remove" onPointerDown={keepFocus} onClick={run}>
      <X aria-hidden />
    </button>
  );
  return (
    <div className="attachments" data-testid="attachments">
      {images.length > 0 && <Pictures pictures={images.map(({ id, ...image }) => ({ key: id, ...image }))} onRemove={(id) => onRemoveImage(Number(id))} />}
      {mark && onUnmark && (
        <span className="attachment" data-testid="marked-lines">
          <FileText aria-hidden />
          {mark}
          {remove(mark, onUnmark)}
        </span>
      )}
      {texts.map((text, i) => (
        <span key={`${text.label}-${i}`} className="attachment">
          <button type="button" title={`${text.text.slice(0, 600)}\n\nPress to put it in the text`} onPointerDown={keepFocus} onClick={() => onUnpack(i)}>
            <SquareTerminal aria-hidden />
            {text.label}
          </button>
          {remove(text.label, () => onRemoveText(i))}
        </span>
      ))}
    </div>
  );
}

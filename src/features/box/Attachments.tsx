import { FileText, SquareTerminal, X } from "lucide-react";
import type { AttachedImage } from "../../types";
import type { Attachment } from "../agent/assistant";
import { keepFocus } from "./Key";

interface AttachmentsProps {
  images: AttachedImage[];
  texts: Attachment[];
  onRemoveImage: (index: number) => void;
  onRemoveText: (index: number) => void;
  /** The lines marked in the changes, which what is typed is about. */
  mark?: string | null;
  onUnmark?: () => void;
}

/** What goes along with the request. */
export function Attachments({ images, texts, onRemoveImage, onRemoveText, mark, onUnmark }: AttachmentsProps) {
  const remove = (what: string, run: () => void) => (
    <button type="button" aria-label={`Remove ${what}`} title="Remove" onPointerDown={keepFocus} onClick={run}>
      <X aria-hidden />
    </button>
  );
  return (
    <div className="attachments" data-testid="attachments">
      {mark && onUnmark && (
        <span className="attachment" data-testid="marked-lines">
          <FileText aria-hidden />
          {mark}
          {remove(mark, onUnmark)}
        </span>
      )}
      {images.map((image, i) => (
        <span key={`${image.name}-${i}`} className="attachment" data-image title={image.name}>
          <img src={`data:${image.mediaType};base64,${image.base64}`} alt={image.name} />
          {remove(image.name, () => onRemoveImage(i))}
        </span>
      ))}
      {texts.map((text, i) => (
        <span key={`${text.label}-${i}`} className="attachment" title={text.text.slice(0, 600)}>
          <SquareTerminal aria-hidden />
          {text.label}
          {remove(text.label, () => onRemoveText(i))}
        </span>
      ))}
    </div>
  );
}

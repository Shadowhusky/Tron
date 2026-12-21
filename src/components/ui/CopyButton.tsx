import { useEffect, useRef, useState } from "react";
import { Check, Copy } from "lucide-react";
import { writeClipboardText } from "../../utils/clipboard";

/** Says that it worked in its own place, without changing its size. */
export function CopyButton({ text, what, icon }: { text: string; what: string; icon?: boolean }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <button
      type="button"
      className={icon ? "icon-button" : "button"}
      data-kind={icon ? undefined : "ghost"}
      aria-label={copied ? "Copied" : `Copy ${what}`}
      title={icon ? (copied ? "Copied" : "Copy") : undefined}
      onClick={() => {
        writeClipboardText(text);
        setCopied(true);
        clearTimeout(timer.current);
        timer.current = setTimeout(() => setCopied(false), 1600);
      }}
    >
      {icon ? (
        copied ? <Check /> : <Copy />
      ) : (
        <>
          <span data-shown={!copied || undefined}>Copy</span>
          <span data-shown={copied || undefined}>Copied</span>
        </>
      )}
    </button>
  );
}

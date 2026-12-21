import { useEffect, useRef, useState } from "react";
import { writeClipboardText } from "../../utils/clipboard";

/** Says that it worked in its own place, without changing its size. */
export function CopyButton({ text, what }: { text: string; what: string }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <button
      type="button"
      className="button"
      data-kind="ghost"
      aria-label={copied ? "Copied" : `Copy ${what}`}
      onClick={() => {
        writeClipboardText(text);
        setCopied(true);
        clearTimeout(timer.current);
        timer.current = setTimeout(() => setCopied(false), 1600);
      }}
    >
      <span data-shown={!copied || undefined}>Copy</span>
      <span data-shown={copied || undefined}>Copied</span>
    </button>
  );
}

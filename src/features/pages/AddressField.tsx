import { useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { RotateCw } from "lucide-react";
import { isTouchDevice } from "../../utils/platform";

interface AddressFieldProps {
  url: string;
  loading: boolean;
  onGo: (text: string) => void;
  onReload: () => void;
}

export function AddressField({ url, loading, onGo, onReload }: AddressFieldProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  useLayoutEffect(() => {
    if (editing) input.current?.select();
  }, [editing]);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== "Escape") return;
    e.stopPropagation();
    if (draft === null || draft === url) return input.current?.blur();
    setDraft(null);
    requestAnimationFrame(() => input.current?.select());
  };

  // Letting go of the mouse would drop the selection that comes with the focus.
  const onMouseDown = (e: MouseEvent<HTMLInputElement>) => {
    if (document.activeElement === e.currentTarget) return;
    e.preventDefault();
    e.currentTarget.focus();
  };

  return (
    <form
      className="field page-address"
      onSubmit={(e) => {
        e.preventDefault();
        const text = (draft ?? url).trim();
        if (!text) return;
        setDraft(null);
        input.current?.blur();
        onGo(text);
      }}
    >
      <input
        ref={input}
        className="font-mono"
        aria-label="Address"
        placeholder="Address or search"
        inputMode="url"
        enterKeyHint="go"
        autoComplete="off"
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
        autoFocus={!url && !isTouchDevice()}
        value={draft ?? (editing ? url : url.replace(/^https?:\/\/|\/$/g, ""))}
        onMouseDown={onMouseDown}
        onFocus={() => setEditing(true)}
        onBlur={() => setEditing(false)}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={onKeyDown}
      />
      {url && (
        <button type="button" aria-label="Reload" title={loading ? "Loading" : "Reload"} onClick={onReload}>
          {loading ? <i className="spinner" aria-hidden /> : <RotateCw />}
        </button>
      )}
    </form>
  );
}

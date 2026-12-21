import type { ClipboardEvent, KeyboardEvent, RefObject } from "react";

interface ComposerProps {
  field: RefObject<HTMLTextAreaElement | null>;
  text: string;
  /** The rest of the best suggestion, shown after the caret. */
  ghost: string;
  /** How many more there are to choose from. */
  more: number;
  /** Commands are set in the typeface of the terminal. */
  command: boolean;
  placeholder: string;
  /** Tab would take the placeholder. */
  offered: boolean;
  /** The open list, and the row in it that is picked. */
  list?: { id: string; at: number };
  onText: (text: string) => void;
  onKeyDown: (e: KeyboardEvent<HTMLTextAreaElement>) => void;
  onPaste: (e: ClipboardEvent) => void;
  onFocus: () => void;
}

/** The text you type. An invisible copy underneath gives it its height and carries the suggestion. */
export function Composer({ field, text, ghost, more, command, placeholder, offered, list, onText, onKeyDown, onPaste, onFocus }: ComposerProps) {
  return (
    <div className="composer" data-command={command || undefined}>
      <div className="composer-copy" aria-hidden>
        {text}
        {ghost ? (
          <span className="composer-ghost">
            {ghost}
            {more > 0 && <small>↓ {more} more</small>}
          </span>
        ) : "\u200b"}
      </div>
      {!text && (
        <div className="composer-hint" aria-hidden>
          <span>{placeholder}</span>
          {offered && <kbd>Tab</kbd>}
        </div>
      )}
      <textarea
        ref={field}
        value={text}
        rows={1}
        aria-label={placeholder}
        data-testid="box-text"
        role="combobox"
        aria-expanded={!!list}
        aria-controls={list?.id}
        aria-activedescendant={list && list.at >= 0 ? `${list.id}-${list.at}` : undefined}
        aria-autocomplete="both"
        autoCapitalize="off"
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        enterKeyHint="send"
        onChange={(e) => onText(e.target.value)}
        onKeyDown={onKeyDown}
        onPaste={onPaste}
        onFocus={onFocus}
      />
    </div>
  );
}

import type { ClipboardEvent, KeyboardEvent, RefObject } from "react";
import { isTouchDevice } from "../../utils/platform";
import { keepFocus } from "./Key";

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
  /** The placeholder can be taken: with Tab, or without a keyboard with a button. */
  onTake?: () => void;
  /** The placeholder is a command, and this asks in words whether that is wanted. */
  question?: string;
  /** So many times somebody has pressed the key with nothing here. */
  missed: number;
  onNoticed: () => void;
  /** The open list, and the row in it that is picked. */
  list?: { id: string; at: number };
  onText: (text: string) => void;
  onKeyDown: (e: KeyboardEvent<HTMLTextAreaElement>) => void;
  onPaste: (e: ClipboardEvent) => void;
  onFocus: () => void;
}

/** The text you type. An invisible copy underneath gives it its height and carries the suggestion, which an empty box has none of. */
export function Composer({ field, text, ghost, more, command, placeholder, onTake, question, missed, onNoticed, list, onText, onKeyDown, onPaste, onFocus }: ComposerProps) {
  return (
    <div className="composer" data-command={command || undefined}>
      <div className="composer-copy" aria-hidden>
        {text}
        {text && ghost ? <span className="composer-ghost">{ghost}</span> : "\u200b"}
      </div>
      {ghost && more > 0 && !isTouchDevice() && <span className="composer-more" aria-hidden>↓ {more} more</span>}
      {!text && (
        <div className="composer-hint" data-command={!!question || undefined}>
          <span key={missed} aria-hidden data-missed={!!missed || undefined} onAnimationEnd={onNoticed}>{placeholder}</span>
          {onTake && (isTouchDevice()
            ? <button type="button" className="composer-use" onPointerDown={keepFocus} onClick={onTake}>Use</button>
            : <kbd aria-hidden>Tab</kbd>)}
        </div>
      )}
      <textarea
        ref={field}
        value={text}
        rows={1}
        aria-label={question ?? placeholder}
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

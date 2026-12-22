import type { KeyboardEvent, Ref } from "react";

interface SecretProps {
  ref: Ref<HTMLInputElement>;
  placeholder: string;
  value: string;
  autoFocus: boolean;
  onText: (text: string) => void;
  onKeyDown: (e: KeyboardEvent<HTMLInputElement>) => void;
  onFocus: () => void;
}

/** For a password. It goes to the program that asks and is not kept, completed or looked up, and no model sees it. */
export function Secret({ ref, placeholder, value, autoFocus, onText, onKeyDown, onFocus }: SecretProps) {
  return (
    <div className="composer">
      {!value && <div className="composer-hint" aria-hidden><span>{placeholder}</span></div>}
      <input
        ref={ref}
        type="password"
        value={value}
        autoFocus={autoFocus}
        // Browsers offer to save any other password.
        autoComplete="one-time-code"
        aria-label={placeholder}
        data-testid="box-secret"
        enterKeyHint="send"
        onChange={(e) => onText(e.target.value)}
        onKeyDown={onKeyDown}
        onFocus={onFocus}
      />
    </div>
  );
}

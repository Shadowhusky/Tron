import { useLayoutEffect, useRef, type ChangeEvent } from "react";
import { readCode, showCode } from "../../services/signIn";

/** For a field that takes a code: capitals and the gap come by themselves, and a pasted code may look any way. */
export function useCodeInput(code: string, onCode: (code: string) => void) {
  const ref = useRef<HTMLInputElement>(null);
  const caret = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (caret.current === null) return;
    ref.current?.setSelectionRange(caret.current, caret.current);
    caret.current = null;
  });
  return {
    ref,
    value: showCode(code),
    inputMode: "text" as const,
    autoCapitalize: "characters",
    autoComplete: "off",
    autoCorrect: "off",
    spellCheck: false,
    "data-code": true,
    onChange: ({ target: { value, selectionStart } }: ChangeEvent<HTMLInputElement>) => {
      const before = readCode(value.slice(0, selectionStart ?? value.length)).length;
      caret.current = before > 4 ? before + 1 : before;
      onCode(readCode(value));
    },
  };
}

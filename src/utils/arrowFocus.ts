import type { KeyboardEvent } from "react";

/** Up and down move the focus from one matching element of a list to the next. */
export function arrowFocus(e: KeyboardEvent<HTMLElement>, selector: string) {
  const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
  if (!step || e.metaKey || e.ctrlKey || e.altKey) return;
  const rows = [...e.currentTarget.querySelectorAll<HTMLElement>(selector)];
  const at = rows.indexOf(document.activeElement as HTMLElement);
  if (at < 0) return;
  e.preventDefault();
  rows[at + step]?.focus();
}

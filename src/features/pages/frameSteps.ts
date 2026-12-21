/**
 * A page of another site hides its history from us, but every step inside it lengthens the window's own, or
 * shortens it after going back. Each new entry is handed out once, so going back can never leave Tron itself.
 */
let seen = window.history.length;

export function newSteps(): number {
  const added = window.history.length - seen;
  seen = window.history.length;
  return added < 0 ? 1 : added;
}

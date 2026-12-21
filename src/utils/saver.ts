/**
 * Saves once things have rested for a moment, and every few seconds while they do not.
 * What could not be saved is tried again.
 */
export function createSaver(save: () => Promise<boolean>, { rest = 500, most = 4000 } = {}) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let due = 0;
  const wait = (ms: number) => {
    const at = Date.now();
    due ||= at + most;
    clearTimeout(timer);
    timer = setTimeout(now, Math.max(0, Math.min(ms, due - at)));
  };
  const now = async () => {
    clearTimeout(timer);
    due = 0;
    if (!(await save().catch(() => false))) wait(most);
  };
  return { soon: () => wait(rest), now };
}

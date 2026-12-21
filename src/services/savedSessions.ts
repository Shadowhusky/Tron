let read: Promise<Record<string, unknown> | null> | undefined;

/** What was kept when the app closed. The file can be large, so it is read once for everybody. */
export const savedSessions = () =>
  (read ??= Promise.resolve(window.electron?.ipcRenderer?.readSessions?.()).then((saved) => saved ?? null, () => null));

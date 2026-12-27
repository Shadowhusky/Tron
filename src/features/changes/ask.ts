import type changes from "../../../shared/changes.cjs";
import { IPC } from "../../constants/ipc";

type Calls = changes.Calls;

export class ChangesError extends Error {
  readonly why: changes.Why;
  constructor(why: changes.Why) {
    super(why);
    this.why = why;
  }
}

/** Asks the computer the session runs on about the folder the session is in. */
export async function ask<K extends keyof Calls>(
  sessionId: string,
  call: K,
  ...[data]: Parameters<Calls[K]> extends [infer D] ? [data: D] : []
): Promise<ReturnType<Calls[K]>> {
  const { value, why } = await window.electron.ipcRenderer.invoke(IPC.CHANGES, { sessionId, call, ...(data as object) });
  // As with a lost connection to Tron itself, what is on screen stays.
  if (why === "away") throw new Error("There is no connection to the server.");
  if (why) throw new ChangesError(why);
  return value;
}

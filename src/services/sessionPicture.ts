import type { SessionDrawing } from "../../shared/sessionOutput.cjs";
import { IPC } from "../constants/ipc";
import { withSize } from "../features/terminal/past";
import { takeSaid } from "./programSays";

/** A session that is kept has as many rows above its screen as one that the app leaves on the disk. */
const ROWS = 1_000;

/** What a session shows, to be kept with it: its picture, or from an older Tron all it has printed. */
export async function leftBy(sessionId: string): Promise<string> {
  const ipc = window.electron?.ipcRenderer;
  const picture = await (async () => (await ipc?.invoke(IPC.TERMINAL_GET_PICTURE, { sessionId, above: ROWS })) as SessionDrawing | null)().catch(() => null);
  return picture ? withSize(picture) : takeSaid((await ipc?.getHistory(sessionId).catch(() => "")) ?? "").history;
}

/** Puts that above everything a new session has shown until now. */
export const putAbove = async (sessionId: string, left: string) => {
  await window.electron?.ipcRenderer?.invoke("terminal.setHistory", { sessionId, history: left }).catch(() => {});
};

import { IPC } from "../constants/ipc";
import type { TerminalSession } from "../types";
import { isElectronApp } from "../utils/platform";
import { forwardOpensLocally, parseLoopbackUrl } from "../utils/portForward";

type Source = Pick<TerminalSession, "id" | "remoteUrl" | "inApp">;

/**
 * Whether an address like localhost:5173 means another computer than the one that this page is on. A program there shows
 * its page to its own computer only, and Tron has to let this device in.
 */
export function isOutOfReach(url: string, source?: Source): boolean {
  if (!parseLoopbackUrl(url)) return false;
  return !!source?.inApp?.machine || !forwardOpensLocally({ isElectron: isElectronApp(), locationHostname: window.location.hostname, sessionRemote: !!source?.remoteUrl });
}

/** Where this device finds such a page, see server/ports.ts. */
export async function reach(url: string, source?: Source): Promise<string> {
  const { port, ticket } = (await window.electron.ipcRenderer.invoke(IPC.PORTS_OPEN, { sessionId: source?.id, url, tron: window.location.origin })) as { port: number; ticket: string };
  const { pathname, search, hash } = new URL(url);
  const { protocol, hostname } = new URL(source?.remoteUrl ?? window.location.href);
  return `${protocol}//${hostname}:${port}/.tron/${ticket}?${new URLSearchParams({ to: pathname + search })}${hash}`;
}

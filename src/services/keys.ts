import { IPC } from "../constants/ipc";
import { opensAgent } from "../features/terminal/waiting";
import { sendAsPaste } from "../utils/pasteToTerminal";
import { runningCommand } from "./blocks";
import { readAgentTitle } from "./programSays";
import { canSendInput } from "./terminalLink";

/** Something that had the keys is gone, so they go back to the session in front. */
export const giveKeysBack = () => window.dispatchEvent(new Event("tron:giveKeysBack"));

/** Puts the focus back where it was, or to the session in front when that is gone or cannot take it any more. */
export function returnFocus(before: Element | null) {
  if (before instanceof HTMLElement && before !== document.body) before.focus({ preventScroll: true });
  if (document.activeElement === document.body) giveKeysBack();
}

/** Presses keys in the terminal of a session. */
export function pressKeys(sessionId: string, data: string) {
  if (!canSendInput(sessionId)) return;
  window.dispatchEvent(new CustomEvent("tron:externalWrite", { detail: sessionId }));
  window.electron?.ipcRenderer.send(IPC.TERMINAL_WRITE, { id: sessionId, data });
}

/** What a terminal does for the box, the agent and the menus. */
interface Typist {
  /** Takes away what somebody began at the prompt. */
  empty: () => Promise<void>;
  type: (line: string) => Promise<void>;
  paste: (text: string) => void;
}
const typists = new Map<string, Typist>();

export function registerTypist(sessionId: string, typist: Typist) {
  typists.set(sessionId, typist);
  return () => void (typists.get(sessionId) === typist && typists.delete(sessionId));
}

export const emptyLine = async (sessionId: string) => typists.get(sessionId)?.empty();
export const pasteInto = (sessionId: string, text: string) => typists.get(sessionId)?.paste(text);

/** Types a line in the terminal, for the shell or for the program that has it, and Return. */
export function typeLine(sessionId: string, text: string) {
  // An agent would take the Return for a part of the text.
  if (readAgentTitle(sessionId) || opensAgent(runningCommand(sessionId) ?? "")) return sendAsPaste(sessionId, text);
  void typists.get(sessionId)?.type(text);
}

import { IPC } from "../constants/ipc";
import { sendAsPaste } from "../utils/pasteToTerminal";
import { readAgentTitle } from "./terminalBuffer";
import { canSendInput } from "./terminalLink";

/** Something that had the keys is gone, so they go back to the session in front. */
export const giveKeysBack = () => window.dispatchEvent(new Event("tron:giveKeysBack"));

/** Puts the focus back where it was, or to the session in front when that is gone. */
export function returnFocus(before: Element | null) {
  if (before instanceof HTMLElement && before.isConnected && before !== document.body) before.focus({ preventScroll: true });
  else giveKeysBack();
}

/** Presses keys in the terminal of a session. */
export function pressKeys(sessionId: string, data: string) {
  if (!canSendInput(sessionId)) return;
  window.dispatchEvent(new CustomEvent("tron:externalWrite", { detail: sessionId }));
  window.electron?.ipcRenderer.send(IPC.TERMINAL_WRITE, { id: sessionId, data });
}

/** Types a line in the terminal, for the shell or for the program that has it, and Return. */
export function typeLine(sessionId: string, text: string) {
  // An agent would take the Return for a part of the text.
  if (readAgentTitle(sessionId)) return sendAsPaste(sessionId, text);
  window.dispatchEvent(new CustomEvent("tron:typeLine", { detail: { sessionId, text } }));
}

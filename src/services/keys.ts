import { opensAgent } from "../features/terminal/waiting";
import { sendAsPaste } from "../utils/pasteToTerminal";
import { runningCommand } from "./blocks";
import { readAgentTitle } from "./programSays";
import { canSendInput } from "./terminalLink";

/**
 * While somebody writes a word of Chinese, Japanese or Korean, the keys belong to the input method: Enter takes the word,
 * Escape leaves it, arrows choose it. Terminals and the editor know that themselves. To be called before anything listens.
 */
export function leaveWordsAlone() {
  window.addEventListener("keydown", (e) => {
    if ((e.isComposing || e.keyCode === 229) && !(e.target as Element).closest(".xterm, .cm-editor")) e.stopImmediatePropagation();
  }, true);
}

/** Something that had the keys is gone, so they go back to the session in front. */
export const giveKeysBack = () => window.dispatchEvent(new Event("tron:giveKeysBack"));

/** Puts the focus back where it was, or to the session in front when that is gone or cannot take it any more. */
export function returnFocus(before: Element | null) {
  if (before instanceof HTMLElement && before !== document.body) before.focus({ preventScroll: true });
  if (document.activeElement === document.body) giveKeysBack();
}

/** What a terminal does for the box, the agent and the menus. */
interface Typist {
  press: (keys: string) => void;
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

/** Presses keys in the terminal of a session, as somebody does who is in it. */
export function pressKeys(sessionId: string, keys: string) {
  if (canSendInput(sessionId)) typists.get(sessionId)?.press(keys);
}
export const emptyLine = async (sessionId: string) => typists.get(sessionId)?.empty();
export const pasteInto = (sessionId: string, text: string) => typists.get(sessionId)?.paste(text);

/** Types a line in the terminal, for the shell or for the program that has it, and Return. */
export async function typeLine(sessionId: string, text: string) {
  // An agent would take the Return for a part of the text.
  if (readAgentTitle(sessionId) || opensAgent(runningCommand(sessionId) ?? "")) return sendAsPaste(sessionId, text);
  await typists.get(sessionId)?.type(text);
}

/** Settles once a terminal that was just opened is on the page. */
export async function whenMounted(sessionId: string, patience = 5_000) {
  for (const until = Date.now() + patience; !typists.has(sessionId) && Date.now() < until; ) await new Promise((resolve) => setTimeout(resolve, 20));
}

import type { Answer, Have } from "../../shared/transcript.cjs";
import { IPC } from "../constants/ipc";
import { STORAGE_KEYS } from "../constants/storage";
import { isTouchDevice } from "../utils/platform";
import { memory } from "./memory";
import { askEarly } from "./ws-bridge";

const about = (sessionId: string, have?: Have, earlier = false) => ({ sessionId, have, earlier });

/** What the agent in a terminal and somebody have said since `have`, or `earlier` than that. */
export const askSaid = (...asked: Parameters<typeof about>) => window.electron!.ipcRenderer.invoke(IPC.TERMINAL_SAID, about(...asked)) as Promise<Answer | null>;

/** On a phone a session opens with the words of its agent, until somebody goes back to the terminal. */
export const opensWithWords = () => isTouchDevice() && memory.get(STORAGE_KEYS.TERMINAL_FIRST) !== "true";
/** Asks for them before the session is there to show them. */
export const askSaidEarly = (sessionId: string) => askEarly(IPC.TERMINAL_SAID, about(sessionId));

import type { Terminal } from "@xterm/xterm";
import { runningCommand } from "../../services/blocks";
import { readAgentTitle } from "../../services/terminalBuffer";
import { plainLine } from "./programStatus";
import { programIn } from "./waiting";

/** A program that keeps ringing is heard once. */
const QUIET_MS = 5000;
const LONGEST = 120;

/** What a program wants to say, from `ESC ] 9 ; text` (iTerm2) or `ESC ] 777 ; notify ; title ; text` (urxvt). */
export function callIn(code: 9 | 777, data: string): string | null {
  if (code === 9) return /^\d+(?:;|$)/.test(data) ? null : plainLine(data, LONGEST) || null; // ConEmu's numbers mean other things.
  const [kind, title = "", ...text] = data.split(";");
  if (kind !== "notify") return null;
  return plainLine([title, text.join(";")].filter((part) => part.trim()).join(": "), LONGEST) || null;
}

/** Passes on when a program in this terminal calls for somebody, with words or with the bell. */
export function watchCalls(term: Terminal, sessionId: string) {
  let lastRing = -QUIET_MS;
  const call = (message: string) => window.dispatchEvent(new CustomEvent("tron:programCalls", { detail: { sessionId, message } }));
  const say = (code: 9 | 777) =>
    term.parser.registerOscHandler(code, (data) => {
      const message = callIn(code, data);
      if (message) call(message);
      return true;
    });
  const handlers = [
    say(9),
    say(777),
    term.onBell(() => {
      const command = runningCommand(sessionId);
      const now = performance.now();
      // The shell itself rings when there is nothing to complete, and agents have better signs.
      if (command === null || readAgentTitle(sessionId) || now - lastRing < QUIET_MS) return;
      lastRing = now;
      call(`${programIn(command) ?? "A program"} rang the bell`);
    }),
  ];
  return () => handlers.forEach((handler) => handler.dispose());
}

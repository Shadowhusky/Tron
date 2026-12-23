import type { Terminal } from "@xterm/xterm";
import { IPC } from "../../constants/ipc";
import { forgetSaid, hearReport, hearTitle } from "../../services/programSays";
import { parseStatus, STATUS_ANSWER } from "./programStatus";

/**
 * Hears what programs in this terminal say about themselves, and answers when they ask whether Tron understands it. What
 * was printed before this page was there may not hold any more, and `isPast` tells when that is read.
 * Register it after the other handlers for OSC 133 and 1337: it lets them see every mark too.
 */
export function watchProgramStatus(term: Terminal, sessionId: string, isPast: () => boolean) {
  const end = () => {
    if (!isPast()) forgetSaid(sessionId);
    return false;
  };
  const handlers = [
    term.parser.registerOscHandler(7501, (data) => {
      const report = isPast() ? null : parseStatus(data);
      if (report === "query") term.input(STATUS_ANSWER, false);
      else if (report) hearReport(sessionId, report);
      return true;
    }),
    term.parser.registerOscHandler(133, (data) => data.startsWith("A") && end()),
    term.parser.registerOscHandler(1337, (data) => /^Tron(?:Prompt$|BlockEnd;)/.test(data) && end()),
    term.parser.registerEscHandler({ final: "c" }, () => {
      if (!isPast()) hearReport(sessionId, { id: "", state: "clear" });
      return false;
    }),
    term.onTitleChange((title) => isPast() || hearTitle(sessionId, title, term.buffer.active.type === "alternate")),
  ];
  const stopExit = window.electron?.ipcRenderer?.on?.(IPC.TERMINAL_EXIT, (exit?: { id?: string }) => {
    if (exit?.id === sessionId) forgetSaid(sessionId);
  });

  return {
    dispose() {
      for (const handler of handlers) handler.dispose();
      stopExit?.();
      forgetSaid(sessionId);
    },
  };
}

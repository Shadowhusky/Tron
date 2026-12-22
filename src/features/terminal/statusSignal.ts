import type { Terminal } from "@xterm/xterm";
import { IPC } from "../../constants/ipc";
import { recordProgramStatus } from "../../services/terminalBuffer";
import { createStatusRecords, parseStatus, STATUS_ANSWER, summarize } from "./programStatus";

/**
 * Keeps what programs in this terminal report about themselves and answers when they ask whether Tron understands it.
 * Register it after the other handlers for OSC 133 and 1337: it lets them see every mark too.
 */
export function watchProgramStatus(term: Terminal, sessionId: string) {
  const records = createStatusRecords();
  let live = false;
  let replaying = false;
  const publish = () => recordProgramStatus(sessionId, live ? summarize(records.list()) : null);
  const end = () => {
    records.end();
    live = false;
    publish();
  };

  const handlers = [
    term.parser.registerOscHandler(7501, (data) => {
      if (replaying) return true;
      const report = parseStatus(data);
      if (report === "query") term.input(STATUS_ANSWER, false);
      else if (report) {
        records.report(report);
        live = records.list().length > 0;
        publish();
      }
      return true;
    }),
    term.parser.registerOscHandler(133, (data) => {
      if (!replaying && data.startsWith("A")) end();
      return false;
    }),
    term.parser.registerOscHandler(1337, (data) => {
      if (!replaying && data === "TronPrompt") end();
      return false;
    }),
    term.parser.registerEscHandler({ final: "c" }, () => {
      if (!replaying) {
        records.reset();
        live = false;
        publish();
      }
      return false;
    }),
  ];
  const stopExit = window.electron?.ipcRenderer?.on?.(IPC.TERMINAL_EXIT, (exit?: { id?: string }) => {
    if (exit?.id === sessionId) end();
  });

  return {
    /** What `write` writes was printed before: its reports are not live and its questions get no answer. */
    replay(write: () => void) {
      term.write("", () => (replaying = true));
      write();
      term.write("", () => (replaying = false));
    },
    dispose() {
      for (const handler of handlers) handler.dispose();
      stopExit?.();
      recordProgramStatus(sessionId, null);
    },
  };
}

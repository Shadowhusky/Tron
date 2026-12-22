import { Terminal } from "@xterm/xterm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { STATUS_ANSWER } from "../features/terminal/programStatus";
import { watchProgramStatus } from "../features/terminal/statusSignal";
import { readProgramStatus } from "../services/terminalBuffer";

const exits = new Set<(exit: { id: string }) => void>();
beforeAll(() => {
  vi.stubGlobal("window", {
    electron: {
      ipcRenderer: {
        on: (_channel: string, listener: (exit: { id: string }) => void) => {
          exits.add(listener);
          return () => exits.delete(listener);
        },
      },
    },
  });
});
afterAll(() => vi.unstubAllGlobals());

const written = (term: Terminal, data: string) => new Promise<void>((done) => term.write(data, done));

function terminal(id: string) {
  const term = new Terminal({ allowProposedApi: true });
  const sent: string[] = [];
  term.onData((data) => sent.push(data));
  return { term, sent, status: watchProgramStatus(term, id) };
}

describe("watchProgramStatus", () => {
  it("keeps what a program reports, answers its question and lets the next prompt end it", async () => {
    const { term, sent, status } = terminal("one");
    await written(term, "\x1b]7501;state=working\x07");
    expect(readProgramStatus("one")).toEqual({ state: "working" });
    await written(term, "\x1b]7501;?\x1b\\");
    expect(sent).toEqual([STATUS_ANSWER]);
    await written(term, "\x1b]7501;state=blocked:kind=permission\x07");
    expect(readProgramStatus("one")).toEqual({ state: "blocked", kind: "permission" });
    await written(term, "\x1b]1337;TronPrompt\x07");
    expect(readProgramStatus("one")).toBeNull();
    status.dispose();
  });

  it("takes nothing from a history that is written again, and answers none of its questions", async () => {
    const { term, sent, status } = terminal("two");
    status.replay(() => term.write("\x1b]7501;state=blocked\x07\x1b]7501;?\x07"));
    await written(term, "\x1b]7501;state=working:id=build\x07");
    expect(readProgramStatus("two")).toEqual({ state: "working" });
    expect(sent).toEqual([]);
    status.dispose();
    expect(readProgramStatus("two")).toBeNull();
  });

  it("forgets everything at a reset, and the work when the shell ends", async () => {
    const { term, status } = terminal("three");
    await written(term, "\x1b]7501;state=working\x07\x1bc");
    expect(readProgramStatus("three")).toBeNull();
    await written(term, "\x1b]7501;state=working\x07");
    for (const exit of exits) exit({ id: "elsewhere" });
    expect(readProgramStatus("three")).toEqual({ state: "working" });
    for (const exit of exits) exit({ id: "three" });
    expect(readProgramStatus("three")).toBeNull();
    status.dispose();
  });
});

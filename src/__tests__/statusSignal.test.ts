import { Terminal } from "@xterm/xterm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { STATUS_ANSWER } from "../features/terminal/programStatus";
import { watchProgramStatus } from "../features/terminal/statusSignal";
import { hearTitle, readAgentTitle, readProgramStatus, readTitleActivity, recallSaid, takeSaid } from "../services/programSays";
import { clearBlocks, createBlockCapture, runningCommand } from "../services/blocks";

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
  let isPast = false;
  const writtenBefore = async (data: string) => {
    isPast = true;
    await written(term, data);
    isPast = false;
  };
  return { term, sent, writtenBefore, status: watchProgramStatus(term, id, () => isPast) };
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
    const { term, sent, writtenBefore, status } = terminal("two");
    await writtenBefore("\x1b]7501;state=blocked\x07\x1b]7501;?\x07");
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

describe("the titles of an agent", () => {
  const started = (id: string) => createBlockCapture(id)("\x1b]1337;TronBlockStart;7;1;codex\x07");
  const does = (id: string) => readTitleActivity(id).does;

  it("tell that it is done with a title that has no sign any more", async () => {
    const { term, status } = terminal("four");
    started("four");
    await written(term, "\x1b]0;⠋ tron\x07");
    expect(does("four")).toBe("working");
    await written(term, "\x1b]0;Fix the parser\x07");
    expect([does("four"), readAgentTitle("four")]).toEqual(["idle", "Fix the parser"]);
    await written(term, "\x1b]0;⠙ Fix the parser\x07");
    expect(does("four")).toBe("working");
    await written(term, "\x1b]1337;TronBlockEnd;7;1;0;%2Ftmp\x07\x1b]2;me@here: ~\x07");
    expect([does("four"), readAgentTitle("four")]).toEqual([null, null]);
    status.dispose();
    clearBlocks("four");
  });

  it("are not those of a shell that comes back where no shell tells", () => {
    hearTitle("five", "◐ Push to main", false);
    hearTitle("five", "Push to main", false);
    expect([does("five"), readAgentTitle("five")]).toEqual(["idle", "Push to main"]);
    hearTitle("five", "me@build: ~", false);
    expect([does("five"), readAgentTitle("five")]).toEqual([null, null]);
    hearTitle("five", "npm run dev", false);
    expect(readAgentTitle("five")).toBeNull();
  });

  it("name the session of one that reports its work in another way", async () => {
    const { term, status } = terminal("six");
    await written(term, "\x1b]0;✳ Claude Code\x07\x1b]7501;state=idle:app=claude-code\x07\x1b]0;Claude Code\x07");
    await written(term, "\x1b]7501;state=working:app=claude-code\x07\x1b]0;Push to main\x07");
    expect(readAgentTitle("six")).toBe("Push to main");
    expect(readProgramStatus("six")).toEqual({ state: "working", app: "claude-code" });
    status.dispose();
  });

  it("of an earlier run mean nothing", async () => {
    const { term, writtenBefore, status } = terminal("seven");
    await writtenBefore("\x1b]0;◐ Push to main\x07");
    await written(term, "~ % ");
    expect(readAgentTitle("seven")).toBeNull();
    status.dispose();
  });
});

describe("what a page has missed", () => {
  const note = (said: object) => takeSaid(`output\x1b]1337;TronSays;${encodeURIComponent(JSON.stringify(said))}\x07`);

  it("comes with the history and takes the place of what it knew", () => {
    hearTitle("eight", "◐ Old", false);
    const { history, note: last } = note({ command: { mark: "TronBlockStart;7;3;claude%20-c", ms: 60_000 }, titles: ["✳ Claude Code", "Push to main"], reports: ["state=done:app=claude-code", "nonsense", "?"] });
    expect(history).toBe("output");
    recallSaid("eight", last);
    expect(runningCommand("eight")).toBe("claude -c");
    expect(readProgramStatus("eight")).toEqual({ state: "done", app: "claude-code" });
    expect([readAgentTitle("eight"), readTitleActivity("eight").does]).toEqual(["Push to main", "idle"]);
    // Nothing holds any more.
    recallSaid("eight", null);
    expect([readProgramStatus("eight"), readAgentTitle("eight")]).toEqual([null, null]);
    clearBlocks("eight");
  });

  it("does nothing when it makes no sense", () => {
    expect(takeSaid("plain")).toEqual({ history: "plain", note: null });
    recallSaid("nine", "%E0%A4%A");
    recallSaid("nine", encodeURIComponent('{"titles":7,"reports":[1]}'));
    expect([readProgramStatus("nine"), readAgentTitle("nine")]).toEqual([null, null]);
  });
});

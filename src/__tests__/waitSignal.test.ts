import { Terminal } from "@xterm/xterm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { watchWaiting } from "../features/terminal/waitSignal";
import { clearBlocks, createBlockCapture, runningCommand } from "../services/blocks";
import { forgetSaid, hearTitle } from "../services/programSays";
import { readWait } from "../services/terminalBuffer";

const START = (command: string, n = 1) => `\r\n\x1b]1337;TronBlockStart;7;${n};${encodeURIComponent(command)}\x07`;
const END = (n = 1) => `\r\n\x1b]1337;TronBlockEnd;7;${n};0;%2Fhome\x07`;
const PROMPT = "\x1b]1337;TronPrompt\x07\x1b[?1h\x1b[?2004h~ $ ";
const id = "s";
const exits = new Set<(exit: { id: string }) => void>();

/** A terminal that gets what a shell prints. Writes are parsed on a timer, so the clock has to run for them. */
function shell() {
  const term = new Terminal({ allowProposedApi: true, cols: 40, rows: 10 });
  const capture = createBlockCapture(id);
  const watch = watchWaiting(term, id);
  return {
    watch,
    async prints(data: string, then = 0) {
      capture(data);
      const parsed = new Promise<void>((done) => term.write(data, done));
      await vi.advanceTimersByTimeAsync(20);
      await parsed;
      await vi.advanceTimersByTimeAsync(then);
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("window", {
    electron: { ipcRenderer: { on: (_: string, listener: (exit: { id: string }) => void) => (exits.add(listener), () => exits.delete(listener)) } },
  });
});
afterEach(() => {
  clearBlocks(id);
  forgetSaid(id);
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("a program that waits", () => {
  it("is not the shell at its own prompt", async () => {
    const { prints, watch } = shell();
    await prints(PROMPT, 1000);
    expect(readWait(id)).toBeNull();
    watch.dispose();
  });

  it("asks for a password and gets it before anything else is typed", async () => {
    const { prints, watch } = shell();
    await prints(PROMPT);
    await prints(`${START("sudo ls")}Password:`);
    expect(readWait(id)).toBe("secret");
    await prints(`${END()}${PROMPT}`);
    expect(readWait(id)).toBeNull();
    watch.dispose();
  });

  it("finds the question in a line that is longer than the pane", async () => {
    const { prints, watch } = shell();
    await prints(`${START("ssh host")}Enter passphrase for key '/home/somebody/.ssh/id_ed25519': `);
    expect(readWait(id)).toBe("secret");
    watch.dispose();
  });

  it("takes the end of a line for a question once nothing follows", async () => {
    const { prints, watch } = shell();
    await prints(`${START("npm init")}package name: `, 60);
    expect(readWait(id)).toBeNull();
    await prints("(tron) ", 200);
    expect(readWait(id)).toBe("answer");
    // Typing the answer changes nothing, and neither does the next question.
    await prints("my-app", 700);
    expect(readWait(id)).toBe("answer");
    await prints("\r\nversion: (1.0.0) ", 200);
    expect(readWait(id)).toBe("answer");
    // Work after the last answer is not a question.
    for (let n = 0; n < 10; n++) await prints(`\r\nwriting file ${n}`, 60);
    expect(readWait(id)).toBeNull();
    watch.dispose();
  });

  it("gets the keys at once when it takes the screen, the mouse or whole pastes, and the shell's own modes do not count", async () => {
    const { prints, watch } = shell();
    await prints(PROMPT);
    await prints(`${START("sleep 9")}`, 1000);
    expect(readWait(id)).toBeNull();
    for (const [on, off] of [["\x1b[?1049h", "\x1b[?1049l"], ["\x1b[?2004h", "\x1b[?2004l"], ["\x1b[?1000h", "\x1b[?1000l"], ["\x1b[?1h", "\x1b[?1l"]]) {
      await prints(on);
      expect(readWait(id), JSON.stringify(on)).toBe("keys");
      await prints(off, 600);
      expect(readWait(id), JSON.stringify(off)).toBeNull();
    }
    watch.dispose();
  });

  it("gets the keys for a menu, which hides the cursor and stands still", async () => {
    const { prints, watch } = shell();
    await prints(`${START("npm create vite")}\x1b[?25l`);
    for (let n = 0; n < 12; n++) await prints(`\r${"|/-\\"[n % 4]}`, 80);
    expect(readWait(id)).toBeNull();
    await prints("\r\nSelect a framework\r\n> Vanilla\r\n  Vue\r\n", 600);
    expect(readWait(id)).toBe("keys");
    await prints("\x1b[2A\x1b[J  Vanilla\r\n> Vue\r\n", 300);
    expect(readWait(id)).toBe("keys");
    await prints("\x1b[?25h\r\nDone.\r\n", 1000);
    expect(readWait(id)).toBeNull();
    watch.dispose();
  });

  it("is an agent as long as its name stands in the title", async () => {
    const { prints, watch } = shell();
    await prints(START("claude"));
    hearTitle(id, "✳ Claude Code", false);
    await prints("❯ ");
    expect(readWait(id)).toBe("keys");
    watch.dispose();
  });

  it("is over with its shell", async () => {
    const { prints, watch } = shell();
    await prints(`${START("sudo ls")}Password:`);
    expect(runningCommand(id)).toBe("sudo ls");
    for (const exit of exits) exit({ id });
    expect(readWait(id)).toBeNull();
    expect(runningCommand(id)).toBeNull();
    watch.dispose();
    expect(exits.size).toBe(0);
  });

  it("can ask for a password in a shell that does not mark its commands, and nothing else", async () => {
    const { prints, watch } = shell();
    await prints("host$ su\r\nPassword: ");
    expect(readWait(id)).toBe("secret");
    await prints("\r\nhost# ", 1000);
    expect(readWait(id)).toBeNull();
    await prints("python3\r\n>>> ", 1000);
    expect(readWait(id)).toBeNull();
    watch.dispose();
  });
});

describe("the command that runs", () => {
  it("is over when the shell shows its prompt, also without its end", () => {
    const capture = createBlockCapture(id);
    capture(START("exec zsh"));
    expect(runningCommand(id)).toBe("exec zsh");
    capture("\x1b]1337;TronPrompt\x07$ ");
    expect(runningCommand(id)).toBeNull();
  });

  it("is the newest one when a prompt and the next command arrive together", () => {
    const capture = createBlockCapture(id);
    capture(`${START("one", 1)}${END(1)}\x1b]1337;TronPrompt\x07$ two${START("two", 2)}`);
    expect(runningCommand(id)).toBe("two");
  });
});

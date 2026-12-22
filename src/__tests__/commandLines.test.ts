import { Terminal } from "@xterm/xterm";
import { afterEach, describe, expect, it } from "vitest";
import { keepCommandLines, outputOf } from "../features/terminal/commandLines";
import { clearBlocks, createBlockCapture } from "../services/blocks";

const id = "lines";
const START = (n: number, command: string) => `\x1b]1337;TronBlockStart;1;${n};${encodeURIComponent(command)}\x07`;
const END = (n: number, code = 0) => `\x1b]1337;TronBlockEnd;1;${n};${code};%2F\x07`;

/** A terminal of 20 columns and 5 rows in which a shell runs commands. */
function shell() {
  const term = new Terminal({ allowProposedApi: true, cols: 20, rows: 5 });
  const capture = createBlockCapture(id);
  const lines = keepCommandLines(term, id);
  term.parser.registerOscHandler(1337, (data) => {
    const [mark, pid, n, code] = data.split(";");
    if (mark === "TronBlockStart") lines.begin(`${pid}-${n}`);
    if (mark === "TronBlockEnd") lines.finish(`${pid}-${n}`, Number(code));
    return true;
  });
  return {
    term,
    lines,
    prints(data: string) {
      capture(data);
      return new Promise<void>((done) => term.write(data, done));
    },
  };
}
const run = (n: number, command: string, output: string, code = 0) => `$ ${command}\r\n${START(n, command)}${output}${END(n, code)}`;

describe("the rows of a command", () => {
  afterEach(() => clearBlocks(id));

  it("hold what it printed, with long lines in one piece and nothing of the next prompt", async () => {
    const { prints, lines } = shell();
    await prints(run(1, "ls", "one\r\n\r\ntwo\r\n") + run(2, "long", `${"x".repeat(50)}\r\n`) + run(3, "printf hi", "hi") + "\r\n$ ");
    expect(outputOf(id, "1-1")).toBe("one\n\ntwo");
    expect(outputOf(id, "1-2")).toBe("x".repeat(50));
    expect(outputOf(id, "1-3")).toBe("hi");
    expect(outputOf(id, "1-9")).toBe("");
    lines.stop();
    expect(outputOf(id, "1-1")).toBe("");
  });

  it("have so far what a command printed that still runs", async () => {
    const { prints } = shell();
    await prints(`$ build\r\n${START(1, "build")}step 1\r\nstep 2`);
    expect(outputOf(id, "1-1")).toBe("step 1\nstep 2");
  });

  it("name the command that somebody reads back in, only while its own row is out of sight", async () => {
    const { term, prints, lines } = shell();
    const many = Array.from({ length: 20 }, (_, i) => `line ${i}\r\n`).join("");
    await prints(run(1, "first", many) + run(2, "second", many) + "$ ");
    expect(lines.reading()).toBeNull();
    term.scrollToLine(30);
    expect(lines.reading()?.command).toBe("second");
    lines.goTo("1-2");
    expect(term.buffer.active.viewportY).toBe(21);
    expect(lines.reading()).toBeNull();
    term.scrollToLine(5);
    expect(lines.reading()?.command).toBe("first");
    lines.jump(1);
    expect(term.buffer.active.viewportY).toBe(21);
    lines.jump(-1);
    expect(term.buffer.active.viewportY).toBe(0);
  });

  it("go with their rows when the terminal drops them", async () => {
    const { term, prints } = shell();
    term.options.scrollback = 10;
    await prints(run(1, "old", "gone\r\n") + run(2, "new", Array.from({ length: 40 }, (_, i) => `${i}\r\n`).join("")));
    expect(outputOf(id, "1-1")).toBe("");
  });
});

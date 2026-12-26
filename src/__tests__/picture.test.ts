import { createRequire } from "node:module";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import { Terminal } from "@xterm/headless";
import headless from "@xterm/headless/package.json";
import visible from "@xterm/xterm/package.json";
import { describe, expect, it } from "vitest";
import { makeSturdy } from "../features/terminal/sturdy";

const require = createRequire(import.meta.url);
const { Picture }: typeof import("../../shared/picture.cjs") = require("../../shared/picture.cjs");

/** A terminal as a page has it. */
const terminal = (cols: number, rows: number) => {
  const term = new Terminal({ cols, rows, scrollback: 5000, allowProposedApi: true, logLevel: "off" });
  makeSturdy(term as never);
  term.loadAddon(new Unicode11Addon() as never);
  term.unicode.activeVersion = "11";
  return term;
};
const write = (term: Terminal, text: string) => new Promise<void>((done) => term.write(text, done));

/* eslint-disable @typescript-eslint/no-explicit-any -- what xterm knows of its screen and does not tell */
/** Without what is left of an older colour. */
const colour = (value: number) => ((value & 0x3000000) === 0x3000000 ? value : value & (value & 0x3000000 ? ~0xffff00 : ~0xffffff)) >>> 0;
/** Turned round, crossed out or with a line, also a cell without a letter can be seen. */
const canBeSeen = (cell: any) => cell.getChars().trim() || cell.fg & 0x94000000 || cell.bg & 0x40000000;

/** Everything that can be seen of a row, with links. Half a wide letter is a blank. */
function lookOf(term: Terminal, line: any) {
  const links = (term as any)._core._oscLinkService;
  const isHalf = (x: number) => (line.getWidth(x) === 2 && (x === term.cols - 1 || line.getWidth(x + 1) !== 0)) || (line.getWidth(x) === 0 && (x === 0 || line.getWidth(x - 1) !== 2));
  return Array.from({ length: term.cols }, (_, x) => {
    const cell = line.loadCell(x, term.buffer.active.getNullCell());
    const more = cell.bg & 0x10000000 ? cell.extended : null;
    const bg = colour(cell.bg & ~0x30000000);
    const letter = isHalf(x) ? " " : cell.getChars() || " ";
    const line_ = cell.fg & 0x10000000 ? [Math.max(1, ((more?._ext ?? 0) >> 26) & 7), colour((more?._ext ?? 0) & 0x3ffffff)] : [];
    const link = letter.trim() && more ? links.getLinkData(more.urlId)?.uri : undefined;
    return [letter, isHalf(x) ? 1 : cell.getWidth(), canBeSeen(cell) ? colour(cell.fg) : 0, canBeSeen(cell) ? bg : bg & 0x3ffffff, ...line_, link].join(" ");
  });
}

const stateOf = (term: Terminal) => {
  const core = (term as any)._core;
  const { normal, alt, active } = core.buffers;
  const rowsOf = (buffer: any) => Array.from({ length: buffer.ybase + term.rows }, (_, y) => ({ isWrapped: buffer.lines.get(y).isWrapped, cells: lookOf(term, buffer.lines.get(y)) }));
  const { fg, bg } = core._inputHandler._curAttrData;
  const { cursorStyle, cursorBlink } = core.coreService.decPrivateModes;
  return {
    size: [term.cols, term.rows],
    normal: rowsOf(normal),
    alternate: active === alt && rowsOf(alt),
    cursor: [active.x, active.y, colour(fg), colour(bg & ~0x30000000)],
    region: [active.scrollTop, active.scrollBottom],
    modes: { ...term.modes, cursorStyle, cursorBlink, hidden: core.coreService.isCursorHidden, encoding: core.coreMouseService.activeEncoding },
  };
};
/* eslint-enable @typescript-eslint/no-explicit-any */

/** A picture begins at the start of a line, and rows further up can be gone. */
function expectSame(copy: Terminal, original: Terminal, about: string) {
  const [a, b] = [stateOf(copy), stateOf(original)];
  const count = Math.min(a.normal.length, b.normal.length);
  for (const state of [a, b]) {
    state.normal = state.normal.slice(-count);
    state.normal[0].isWrapped = false;
    if (state.alternate) state.alternate[0].isWrapped = false;
  }
  expect(a, about).toEqual(b);
}

const pictureOf = (printed: string, cols: number, rows: number, pieces = 1) => {
  const picture = new Picture({ cols, rows });
  const size = Math.ceil(printed.length / pieces);
  for (let at = 0; at < printed.length; at += size) picture.write(printed.slice(at, at + size));
  return picture;
};
async function drawn(picture: InstanceType<typeof Picture>, above?: number) {
  const { text, cols, rows } = picture.take(above)!;
  const copy = terminal(cols, rows);
  await write(copy, text);
  return copy;
}
const rowsOf = (term: Terminal) => Array.from({ length: term.buffer.active.length }, (_, y) => term.buffer.active.getLine(y)!.translateToString().trimEnd());

const seeded = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

/** A program that does anything a terminal knows, in any order. */
function anything(random: () => number, steps: number, cols: number, rows: number) {
  const upTo = (n: number) => Math.floor(random() * n);
  const one = <T,>(of: T[]) => of[upTo(of.length)];
  const words = ["ls", "a", "error: ", " ", "    ", "src/index.ts", "中文", "日本", "é", "👍", "→", "─────", "x".repeat(cols), "y".repeat(cols * 2 + 3), "终".repeat(cols)];
  const looks = ["", "0", "1", "2", "3", "4", "4:3", "4:0", "5", "7", "8", "9", "53", "22", "24", "27", "31", "42", "95", "104", "38;5;200", "48;5;17", "38;2;1;2;3", "48;2;9;8;7", "58;5;9", "58;2;4;5;6", "39", "49", "1;33;44"];
  // Where nothing wraps, xterm leaves half of a wide letter at the edge.
  const says = () => `\x1b[?7h${one(words)}`;
  const looksLike = () => `\x1b[${one(looks)}m`;
  // xterm mixes up lines and links that are on while the cursor is put aside.
  const plain = (then: string) => `\x1b[24m\x1b]8;;\x07${then}`;
  const does = [
    ...Array(4).fill(says),
    ...Array(3).fill(looksLike),
    () => one(["\r\n", "\r\n", "\n", "\r", "\t", "\b", "\x1bD", "\x1bM", "\x1bE"]),
    () => `\x1b[${1 + upTo(rows)};${1 + upTo(cols)}H`,
    () => `\x1b[${one([1, 2, 3, 4, 999])}${one([..."ABCDEFGd@PXLMST"])}`,
    () => `\x1b[${upTo(3)}${one(["J", "K"])}`,
    () => (random() < 0.4 ? `\x1b[${1 + upTo(rows - 1)};${rows - upTo(2)}r` : "\x1b[r"),
    () => `\x1b[?${one([1, 6, 7, 25, 45, 66, 2004])}${one(["h", "l"])}`,
    () => one(["\x1b[4h", "\x1b[4l", "\x1b[2 q", "\x1b[5 q", "\x1b[0 q"]),
    () => one(["\x1b]8;;https://tronai.dev/a\x07", "\x1b]8;id=1;https://tronai.dev/b\x1b\\", "\x1b]8;;\x07"]),
    () => plain(one(["\x1b7", "\x1b8"])),
    () => (random() < 0.3 ? plain(one(["\x1b[?1049h\x1b7", "\x1b[?1049l", "\x1b[!p"])) : ""),
  ];
  return Array.from({ length: steps }, () => one(does)()).join("");
}

describe("the picture of a terminal", () => {
  it("is kept by the version that pages have", () => expect(headless.version).toBe(visible.version));

  it("is the same after anything a program can do", async () => {
    for (let seed = 1; seed <= 300; seed++) {
      const random = seeded(seed);
      const [cols, rows] = [4 + Math.floor(random() * 40), 3 + Math.floor(random() * 12)];
      const printed = anything(random, 20 + Math.floor(random() * 200), cols, rows);
      const original = terminal(cols, rows);
      await write(original, printed);
      const copy = await drawn(pictureOf(printed, cols, rows, 1 + Math.floor(random() * 30)));
      expectSame(copy, original, `seed ${seed}: ${JSON.stringify(printed)}`);
      original.dispose();
      copy.dispose();
    }
  }, 60_000);

  it("goes on like the terminal does, also in a new size", async () => {
    const printed = `${Array.from({ length: 40 }, (_, i) => `\x1b[3${i % 8}m${i} ${"word ".repeat(i)}${"中文".repeat(i % 5)}\x1b[0m`).join("\r\n")}\r\n~ ❯ `;
    for (const [cols, rows] of [[33, 9], [80, 24], [120, 40]]) {
      const original = terminal(60, 12);
      await write(original, printed);
      const picture = pictureOf(printed, 60, 12);
      const copy = await drawn(picture);
      for (const one of [original, copy, picture]) one.resize(cols, rows);
      await write(original, "echo later\r\nlater");
      await write(copy, "echo later\r\nlater");
      picture.write("echo later\r\nlater");
      expectSame(copy, original, `${cols}`);
      expectSame(await drawn(picture), original, `${cols}, kept`);
    }
  });

  it("has the screen of a program, what is below it, and how it wants the keys and the mouse", async () => {
    const picture = pictureOf("~ ❯ vim notes\r\n\x1b[?1049h\x1b[?1h\x1b=\x1b[?1002h\x1b[?1006h\x1b[?1004h\x1b[?25l\x1b[2J\x1b[3;5Hin vim", 30, 6);
    const copy = await drawn(picture);
    expect(copy.buffer.active.type).toBe("alternate");
    expect(rowsOf(copy)).toEqual(["", "", "    in vim", "", "", ""]);
    expect(copy.modes).toMatchObject({ applicationCursorKeysMode: true, applicationKeypadMode: true, mouseTrackingMode: "drag", sendFocusMode: true });
    expect(stateOf(copy).modes).toMatchObject({ encoding: "SGR", hidden: true });
    await write(copy, "\x1b[?1049l~ ❯ ");
    expect(rowsOf(copy).slice(0, 3)).toEqual(["~ ❯ vim notes", "~ ❯", ""]);
    // A program that was ended leaves the mouse on, and the page turns it off as well.
    picture.write("\x1b[?1049l\x1b]1337;TronBlockEnd;1;1;137;%2F\x07~ ❯ ");
    expect((await drawn(picture)).modes).toMatchObject({ mouseTrackingMode: "none", sendFocusMode: false });
  });

  it("has the marks of the commands at their rows", async () => {
    const command = (id: number, line: string, output: string) => `\x1b]1337;TronPrompt\x07~ ❯ ${line}\r\n\x1b]1337;TronBlockStart;7;${id};${encodeURIComponent(line)}\x07${output}\x1b]1337;TronBlockEnd;7;${id};0;%2F\x07`;
    const picture = pictureOf(`${command(1, "seq 3", "1\r\n2\r\n3\r\n")}${command(2, "printf no-end", "no-end\r\n")}\x1b]1337;TronPrompt\x07~ ❯ `, 40, 5);
    const copy = terminal(40, 5);
    const heard: string[] = [];
    copy.parser.registerOscHandler(1337, (words) => {
      heard.push(`${words} at ${copy.buffer.active.baseY + copy.buffer.active.cursorY}`);
      return true;
    });
    await write(copy, picture.take()!.text);
    expect(heard).toEqual(["TronBlockStart;7;1;seq%203 at 1", "TronBlockEnd;7;1;0;%2F at 4", "TronBlockStart;7;2;printf%20no-end at 5", "TronBlockEnd;7;2;0;%2F at 6", "TronPrompt at 6"]);
    expect(rowsOf(copy)).toEqual(["~ ❯ seq 3", "1", "2", "3", "~ ❯ printf no-end", "no-end", "~ ❯"]);
  });

  it("can be taken in the middle of a sequence, and of a file that is on its way", async () => {
    const whole = "one \x1b[31mred\x1b[0m \x1b]0;title\x07end";
    for (let at = 1; at < whole.length; at++) {
      const copy = await drawn(pictureOf(whole.slice(0, at), 30, 3));
      await write(copy, whole.slice(at));
      expect(rowsOf(copy)[0], `${at}`).toBe("one red end");
    }
    const copy = await drawn(pictureOf(`before\x1b]1337;File=inline=1:${"A".repeat(60_000)}`, 30, 3));
    await write(copy, `${"A".repeat(60_000)}\x07after`);
    expect(rowsOf(copy)[0]).toBe("beforeafter");
  });

  it("has as many rows above the screen as are wanted, and begins with a whole line", async () => {
    const picture = pictureOf(Array.from({ length: 200 }, (_, i) => `${i} ${"x".repeat(25)}`).join("\r\n"), 20, 5);
    expect(rowsOf(await drawn(picture)).length).toBe(400);
    const rows = rowsOf(await drawn(picture, 10));
    expect(rows[0]).toMatch(/^19\d x/);
    expect(rows.length).toBeLessThanOrEqual(15);
  });

  it("goes on below what an earlier shell has left, in the size of the new one", async () => {
    const left = pictureOf(`${"word ".repeat(12)}\r\n\x1b[31m% vim\x1b[0m\r\n\x1b[?1049h\x1b[?1002h\x1b[2;5rin vim`, 40, 6).left()!;
    const picture = new Picture({ cols: 25, rows: 6 });
    picture.begin(left);
    picture.write("% ");
    const copy = await drawn(picture);
    expect(rowsOf(copy)).toEqual(["word word word word word", "word word word word word", "word word", "% vim", "%", ""]);
    expect(copy.modes.mouseTrackingMode).toBe("none");
    expect(stateOf(copy).region).toEqual([0, 5]);
    // Of what an older Tron has kept only the end is there, which can be in the middle of a program.
    const older = new Picture({ cols: 25, rows: 6 });
    older.begin("\x1b[5;5Hrest of vim\x1b[?1049l% ls\r\na b\r\n% ");
    expect(rowsOf(await drawn(older))).toEqual(["% ls", "a b", "%", "", "", ""]);
  });

  it("leaves no prompt behind which nobody had typed", async () => {
    const PROMPT = "\x1b]1337;TronPrompt\x07~ ❯ \x1b[?2004h";
    const again = async (printed: string) => {
      const next = new Picture({ cols: 25, rows: 6 });
      next.begin(pictureOf(printed, 25, 6).left()!);
      next.write("~ ❯ ");
      return rowsOf(await drawn(next)).filter(Boolean);
    };
    expect(await again(`one\r\n${PROMPT}`)).toEqual(["one", "~ ❯"]);
    expect(await again(PROMPT)).toEqual(["~ ❯"]);
    expect(await again(`${"row\r\n".repeat(20)}${PROMPT}`)).toEqual([...Array(20).fill("row"), "~ ❯"]);
    // What somebody typed stays, also when the cursor stands before it.
    for (const typed of ["ls", "ls\x1b[2D"]) expect(await again(`one\r\n${PROMPT}${typed}`)).toEqual(["one", "~ ❯ ls", "~ ❯"]);
    expect(await again(`${PROMPT}vi\r\n\x1b]1337;TronBlockStart;1;1;vi\x07\x1b[?2004hin vi`)).toEqual(["~ ❯ vi", "in vi", "~ ❯"]);
    // bash takes pastes before it shows its prompt, so there nobody can tell.
    expect(await again("one\r\n\x1b]1337;TronPrompt\x07\x1b[?2004h$ ")).toEqual(["one", "$", "~ ❯"]);
  });

  it("leaves no run of a program that has gone on since", async () => {
    const PROMPT = "\x1b]1337;TronPrompt\x07~ ❯ ";
    /** What a program shows that is started with this command, up to a last line that is still open. */
    const runs = (command: string, ...lines: string[]) => `${PROMPT}${command}\r\n\x1b]1337;TronBlockStart;1;1;${command}\x07${lines.join("\r\n")}`;
    /** What is left after each of these runs in turn, where the program comes back every time. */
    const after = async (rows: number, ...all: string[]) => {
      let left = "";
      for (const [i, printed] of all.entries()) {
        const picture = new Picture({ cols: 25, rows });
        if (i) picture.begin(left);
        picture.write(printed);
        if (i) picture.goesOn();
        left = picture.left()!;
      }
      const term = terminal(25, rows);
      await write(term, left);
      const { active } = term.buffer;
      return { shown: rowsOf(term).filter(Boolean), cursor: active.getLine(active.baseY + active.cursorY)!.translateToString(true).slice(0, active.cursorX) };
    };
    const TALK = Array.from({ length: 12 }, (_, i) => `said ${i}`);
    const first = `one\r\n${runs("claude", ...TALK, "> ")}`;
    const again = runs("claude -r 1", ...TALK, "> ");
    for (const rows of [4, 9, 40]) {
      expect(await after(rows, first, again, again), String(rows)).toEqual({ shown: ["one", "~ ❯ claude -r 1", ...TALK, ">"], cursor: "> " });
    }
    // With the whole screen for itself, only its command stands there.
    const whole = runs("codex", "\x1b[?1049h\x1b[2J\x1b[HCODEX");
    expect((await after(6, `one\r\n${whole}`, whole)).shown).toEqual(["CODEX"]);

    // Something else has begun there, and nothing went on.
    const other = new Picture({ cols: 25, rows: 40 });
    const before = new Picture({ cols: 25, rows: 40 });
    before.write(first);
    other.begin(before.left()!);
    other.write(`${PROMPT}ls\r\n\x1b]1337;TronBlockStart;1;1;ls\x07a b\r\n\x1b]1337;TronBlockEnd;1;1;0;\x07${PROMPT}`);
    expect(rowsOf(await drawn(other)).filter(Boolean)).toEqual(["one", "~ ❯ claude", ...TALK, ">", "~ ❯ ls", "a b", "~ ❯"]);
  });

  it("keeps on Windows what was there before the console clears its screen", async () => {
    const picture = new Picture({ cols: 25, rows: 4, windows: 26100 });
    picture.begin("old\r\n");
    picture.write("\x1b[2J\x1b[HPS C:\\> ");
    expect(rowsOf(await drawn(picture))).toEqual(["old", "PS C:\\>", "", "", ""]);
  });

  it("reads as plain text, whole or only what the last command has printed", () => {
    const PROMPT = "\x1b]1337;TronPrompt\x07~ ❯ ";
    const ran = (command: string, printed: string) => `${PROMPT}${command}\r\n\x1b]1337;TronBlockStart;1;1;${command}\x07${printed}`;
    const END = "\x1b]1337;TronBlockEnd;1;1;0;\x07";
    const picture = pictureOf(`${ran("ls", "a\r\n")}${END}${ran("make", "\x1b[32mone\x1b[0m two three four five\r\n\r\nlast\r\n")}`, 12, 5);
    expect(picture.read(3)).toBe("one two three four five\n\nlast");
    expect(picture.read(99)).toBe("~ ❯ ls\na\n~ ❯ make\none two three four five\n\nlast");
    expect(picture.read(99, true)).toBe("one two three four five\n\nlast");
    picture.write(`${END}${PROMPT}`);
    expect(picture.read(99, true)).toBe("one two three four five\n\nlast");
    expect(picture.read(1)).toBe("~ ❯");
    // Nothing at all, and an end without a new line.
    picture.write(`true\r\n\x1b]1337;TronBlockStart;1;1;true\x07${END}${PROMPT}`);
    expect(picture.read(99, true)).toBe("");
    picture.write(`x\r\n\x1b]1337;TronBlockStart;1;1;x\x07no end${END}${PROMPT}`);
    expect(picture.read(99, true)).toContain("no end");
    picture.write("vi\r\n\x1b]1337;TronBlockStart;1;1;vi\x07\x1b[?1049h\x1b[2J\x1b[HVIM\x1b[?2004h");
    expect(picture.read(99, true)).toBe("VIM");
    expect(picture.takesPastes).toBe(true);
  });

  it("tells what is on the screen from what was there before, also where that moves up when it is erased", () => {
    for (const windows of [undefined, 26100]) {
      const picture = new Picture({ cols: 40, rows: 10, windows });
      picture.write("Usage limit reached\r\nContinuing automatically at 3pm\x1b[2J\x1b[HCancelled\r\n❯ ");
      expect(picture.shows(14)).toBe("Cancelled\n❯");
      picture.write(`\r\n${Array.from({ length: 12 }, (_, i) => `line ${i}`).join("\r\n")}`);
      expect(picture.shows(14)).toBe(Array.from({ length: 10 }, (_, i) => `line ${i + 2}`).join("\n"));
      expect(picture.shows(2)).toBe("line 10\nline 11");
      picture.dispose();
      expect(picture.shows(2)).toBe("");
    }
  });

  it("can be emptied like the page", async () => {
    const picture = pictureOf("one\r\ntwo\r\n~ ❯ typed", 20, 3);
    picture.clear();
    expect(rowsOf(await drawn(picture))).toEqual(["~ ❯ typed", "", ""]);
  });

  it("has a size, whatever somebody asks for", () => {
    const picture = pictureOf("one", 20, 3);
    for (const [cols, rows] of [[NaN, 3], [1.5, 2], [undefined, undefined]] as number[][]) picture.resize(cols, rows);
    expect(picture.take()).toMatchObject({ cols: 20, rows: 3 });
    picture.resize(1e9, 1e9);
    expect(picture.take()).toMatchObject({ cols: 2000, rows: 1000 });
    picture.resize(0, -4);
    expect(picture.take()).toMatchObject({ cols: 2, rows: 1 });
  });

  it("is taken in a few milliseconds, however much was printed", () => {
    const picture = pictureOf(Array.from({ length: 60_000 }, (_, i) => `\x1b[32m✓\x1b[0m \x1b[2msrc/components/\x1b[0m\x1b[1mFile${i}.tsx\x1b[0m \x1b[36m${i % 900} ms\x1b[0m`).join("\r\n"), 140, 45);
    // Something else can hold up the computer meanwhile, but not every time.
    const times = Array.from({ length: 6 }, () => {
      const from = performance.now();
      expect(picture.take()!.text.length).toBeLessThan(1_000_000);
      return performance.now() - from;
    });
    expect(Math.min(...times)).toBeLessThan(150);
  });
});

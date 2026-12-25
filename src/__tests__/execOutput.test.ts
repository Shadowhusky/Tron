import { describe, it, expect } from "vitest";
import { createRequire } from "node:module";
import { cleanContextForAI } from "../utils/contextCleaner";

const { cleanExecCapture, endsInsideSentinel, readableHistory, stripOscSequences, stripSentinels, withoutPromptPadding }: typeof import("../../shared/execOutput.cjs") =
  createRequire(import.meta.url)("../../shared/execOutput.cjs");

const SENTINEL = "__TRON_DONE_abc123__";
const CMD = `cat package.json | python3 -c "import sys,json; json.load(sys.stdin); print('valid JSON')"`;
const WRAPPED = `${CMD}; printf '\\n${SENTINEL}%d\\n' $?`;
// Shell-integration preexec marker: URL-encoded command line — letters and
// underscores are NOT %-encoded, so the sentinel appears VERBATIM inside it.
const enc = (s: string) => encodeURIComponent(s).replace(/'/g, "%27");
const BLOCK_START = `\x1b]1337;TronBlockStart;88974;7;${enc(WRAPPED)}\x07`;
const BLOCK_END = `\x1b]1337;TronBlockEnd;88974;7;0\x07`;

describe("stripOscSequences", () => {
  it("removes complete OSC sequences including their payload (BEL and ST terminated)", () => {
    expect(stripOscSequences(`a${BLOCK_START}b\x1b]0;title\x1b\\c`)).toBe("abc");
  });

  it("leaves ordinary text and CSI sequences alone", () => {
    expect(stripOscSequences("plain \x1b[32mgreen\x1b[0m")).toBe("plain \x1b[32mgreen\x1b[0m");
  });
});

describe("cleanExecCapture", () => {
  it("replays log f62ad06c2b: quiet one-line command with a TronBlockStart leak", () => {
    // zle redraws erased the echo via bare \r; the marker's embedded sentinel
    // copy sits BEFORE the real output. Old code cut there — the agent saw
    // only "1337;TronBlockStart;…" and looped re-validating package.json.
    const raw =
      `${WRAPPED}\r` + // echo segment erased by \r-overwrite handling
      `\r\n${BLOCK_START}valid JSON\r\n` +
      `\r\n${SENTINEL}0\r\n`;
    const out = cleanExecCapture(raw, SENTINEL);
    expect(out).toBe("valid JSON");
    expect(out).not.toContain("1337;TronBlockStart");
  });

  it("ignores the command echo's sentinel copy (followed by %d, not digits)", () => {
    const raw =
      `${WRAPPED}\r\n` + // echo survives intact on line 1
      `line one\r\nline two\r\n` +
      `\r\n${SENTINEL}0\r\n`;
    expect(cleanExecCapture(raw, SENTINEL)).toBe("line one\nline two");
  });

  it("keeps output on the stall path (no sentinel printed yet)", () => {
    const raw = `${WRAPPED}\r\n${BLOCK_START}Fetching layers...\r\nstill working\r\n`;
    const out = cleanExecCapture(raw, SENTINEL);
    expect(out).toContain("Fetching layers...");
    expect(out).toContain("still working");
    expect(out).not.toContain("TronBlockStart");
    expect(out).not.toContain(SENTINEL);
  });

  it("strips ANSI colors and the closing block marker", () => {
    const raw =
      `${WRAPPED}\r\n` +
      `\x1b[32mok\x1b[0m\r\n` +
      `\r\n${SENTINEL}0\r\n${BLOCK_END}prompt %`;
    expect(cleanExecCapture(raw, SENTINEL)).toBe("ok");
  });
});

describe("stripSentinels", () => {
  const MARKER = "; printf '\\n__TRON_DONE_ab12cd34__%d\\n' $?";

  it("removes the echoed marker and the marker's own output", () => {
    expect(stripSentinels(`echo hello${MARKER}\r\nhello\r\n\n__TRON_DONE_ab12cd34__0\r\n$ `)).toBe("echo hello\r\nhello\r\n\r\n$ ");
    expect(stripSentinels(`ls\x1b[32m; \x1b[33mprintf\x1b[0m '\\n__TRON_DONE_ab12cd34__%d\\n' $?`)).toBe("ls\x1b[32m");
    expect(stripSentinels(`ls${MARKER.replace("$?", "$status")}\r\nfile.txt`)).toBe("ls\r\nfile.txt");
  });

  it("removes the two for PowerShell and for what runs inside of it", () => {
    expect(stripSentinels('PS C:\\> dir; Write-Host "__TRON_DONE_ab12cd34__$(if($?){0}else{[Math]::Max(1,[int]$LASTEXITCODE)})"\r\na.txt\r\n__TRON_DONE_ab12cd34__0\r\n')).toBe("PS C:\\> dir\r\na.txt\r\r\n");
    expect(stripSentinels('$ ls; echo "__TRON_DONE_ab12cd34__$?"\r\na.txt\r\n__TRON_DONE_ab12cd34__True\r\n')).toBe("$ ls\r\na.txt\r\r\n");
  });

  // Captured from real shells in a terminal 24 columns wide.
  it("removes an echo that the shell broke over several rows", () => {
    expect(stripSentinels("echo hello; printf '\\n \r\x1b[K_\r__TRON_DONE_ab12cd34__%d \r\x1b[K\\\r\\n' $?\x1b[?2004l\r\r\nhello")).toBe(
      "echo hello\r\r\nhello",
    );
    expect(stripSentinels("echo hello; printf '\\n \r__TRON_DONE_ab12cd34__%d \r\\n' $?\r\nhello")).toBe("echo hello\r\nhello");
  });

  it("leaves other printf commands and broken lines alone", () => {
    const line = "echo one; printf 'two\\n' $? \r\x1b[Kt\rthree";
    expect(stripSentinels(line)).toBe(line);
  });
});

describe("endsInsideSentinel", () => {
  it("waits only while a marker is half there", () => {
    const echo = "npm test; printf '\\n \r\x1b[K_\r__TRON_DONE_ab12cd34__%d \r\x1b[K\\\r\\n' $?";
    for (let at = echo.indexOf("; p") + 3; at < echo.length; at++) expect(endsInsideSentinel(echo.slice(0, at)), echo.slice(0, at)).toBe(true);
    expect(endsInsideSentinel(echo)).toBe(false);
    expect(endsInsideSentinel("hello\r\n$ ")).toBe(false);
    expect(endsInsideSentinel("snake_case")).toBe(false);
  });
});

describe("withoutPromptPadding", () => {
  // What zsh prints before a prompt in a terminal 80 columns wide: its mark, spaces up to the edge, and back.
  const padding = (mark = "", width = 0) => `${mark}${" ".repeat(80 - width)}\r${" ".repeat(width)}\r`;
  const END = "\x1b]1337;TronBlockEnd;42;1;0;%2Ftmp\x07";
  const PROMPT = "\x1b]1337;TronPrompt\x07\r\x1b[0m\x1b[J~ ❯ ";

  it("shows what the padding did at its width: a line break after an unfinished line, nothing after a whole one", () => {
    expect(withoutPromptPadding(`lost${padding()}${END}${PROMPT}`)).toBe(`lost\r\n${END}${PROMPT}`);
    expect(withoutPromptPadding(`hi\r\n${padding()}${END}${PROMPT}`)).toBe(`hi\r\n${END}${PROMPT}`);
    expect(withoutPromptPadding(`~ ❯ \r\r\n${padding()}${PROMPT}`)).toBe(`~ ❯ \r\r\n${PROMPT}`);
    expect(withoutPromptPadding(`lost\x1b[0m${padding()}\x1b]2;title\x07${END}`)).toBe(`lost\x1b[0m\r\n\x1b]2;title\x07${END}`);
  });

  it("takes the person's own mark with it", () => {
    expect(withoutPromptPadding(`lost${padding("<%>", 3)}${END}`)).toBe(`lost\r\n${END}`);
    expect(withoutPromptPadding(`hi\r\n${padding("😀", 2)}${END}`)).toBe(`hi\r\n${END}`);
    expect(withoutPromptPadding(`hi\r\n${padding("\x1b[1m\x1b[7m%\x1b[27m\x1b[22m", 1)}${END}`)).toBe(`hi\r\n\x1b[1m\x1b[7m${END}`);
  });

  it("does the same for fish, which prints its mark again to clear it", () => {
    const fish = (before: string, end = END) => `${before}${end}\x1b[?25h\x1b[2m⏎\x1b[m${" ".repeat(79)}\r⏎ \r\x1b[K${PROMPT}`;
    expect(withoutPromptPadding(fish("lost"))).toBe(`lost${END}\x1b[?25h\x1b[2m\r\n\x1b[K${PROMPT}`);
    expect(withoutPromptPadding(fish("hi\r\n"))).toBe(`hi\r\n${END}\x1b[?25h\x1b[2m\x1b[K${PROMPT}`);
    const deep = END.replace("%2Ftmp", "%2Fa".repeat(200));
    expect(withoutPromptPadding(fish("hi\r\n", deep))).toBe(`hi\r\n${deep}\x1b[?25h\x1b[2m\x1b[K${PROMPT}`);
  });

  it("leaves spaces alone that do not come right before a prompt", () => {
    const progress = `50%${" ".repeat(10)}\r${" ".repeat(3)}\rdone\r\n${END}`;
    expect(withoutPromptPadding(progress)).toBe(progress);
  });
});

describe("a spinner", () => {
  // As npm 11 draws it: the first column, erase, a sign, and that again and again.
  const step = (sign: string) => `\x1b[1G\x1b[0K${sign}`;
  const GONE = "\x1b[1G\x1b[0K";

  it("leaves nothing behind, in the output and in the history", () => {
    const printed = `${step("⠙")}${GONE}\r\n> harbor@1.2.0 test\r\n${step("⠙")}${step("⠹")}${GONE} Tests  24 passed\r\n${step("⠙")}${GONE}`;
    expect(readableHistory(printed)).toBe("> harbor@1.2.0 test\n Tests  24 passed");
    expect(cleanContextForAI(printed)).toBe("harbor@1.2.0 test\n Tests  24 passed");
    expect(readableHistory("downloading 10%\r\x1b[Kdownloading 90%\r\x1b[2Kdone\r\n")).toBe("done");
    expect(readableHistory("kept\x1b[1G\r\nnext")).toBe("kept\nnext");
  });
});

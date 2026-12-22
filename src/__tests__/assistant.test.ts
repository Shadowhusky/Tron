import { linkifyPaths } from "../features/agent/linkifyPaths";
import { afterEach, describe, expect, it } from "vitest";
import {
  clearBlocks,
  createBlockCapture,
  getRecentCompletedBlocks,
} from "../services/blocks";
import {
  commandSnapshot,
  readOnlyInstructions,
  shellSnippet,
  snapshot,
  withContext,
} from "../features/agent/assistant";

const id = "assistant-test";
const start = "\x1b]1337;TronBlockStart;42;1;ls%20missing\x07";
const end = "\x1b]1337;TronBlockEnd;42;1;1;%2Ftmp\x1b\\";
const transcript =
  "previous prompt" +
  start +
  "\x1b[31mNo such file\x1b[0m\r\n" +
  end +
  "next prompt";

afterEach(() => clearBlocks(id));

describe("terminal context", () => {
  it("captures same-chunk stdout and handles every possible marker split", () => {
    for (let i = 0; i <= transcript.length; i++) {
      clearBlocks(id);
      const capture = createBlockCapture(id);
      capture(transcript.slice(0, i));
      capture(transcript.slice(i));
      const blocks = getRecentCompletedBlocks(id, 2);
      expect(blocks).toHaveLength(1);
      expect(commandSnapshot(blocks[0])).toEqual({
        label: "Exit 1",
        text: "$ ls missing\nExit code 1\nNo such file",
      });
    }
  });

  it("separates consecutive outputs and ignores malformed markers", () => {
    const capture = createBlockCapture(id);
    capture(
      start.replace("ls", "%xx") +
        start +
        "one" +
        end +
        start.replace("missing", "two") +
        "two" +
        end,
    );
    expect(
      getRecentCompletedBlocks(id, 2).map((block) => block.output),
    ).toEqual(["one", "two"]);
  });

  it("leaves out what zsh prints before the next prompt", () => {
    const capture = createBlockCapture(id);
    const padding = (mark = "", width = 0) => `${mark}${" ".repeat(80 - width)}\r${" ".repeat(width)}\r`;
    capture(start + "lost" + padding() + end);
    capture(start + "hi\r\n" + padding() + "\x1b]2;title\x07" + end);
    capture(start + "mark" + padding("\x1b[1m%\x1b[0m", 1) + end);
    expect(getRecentCompletedBlocks(id, 3).map((block) => block.output)).toEqual(["lost", "hi\r\n", "mark"]);
  });

  it("never attaches partial results or unrelated text", () => {
    const capture = createBlockCapture(id);
    capture(start + "unrelated");
    expect(getRecentCompletedBlocks(id, 1)).toEqual([]);
    expect(withContext("Help", null)).toBe("Help");
    const attached = snapshot("Screen", "a".repeat(6100) + "error");
    expect(attached?.text).toMatch(/^\[Earlier output omitted\]/);
    expect(attached?.text.endsWith("error")).toBe(true);
    expect(snapshot("Selection", "  ")).toBeNull();
    expect(withContext("Help", attached)).toContain(JSON.stringify(attached));
  });

  it("only offers shell code fences for manual insertion", () => {
    expect(shellSnippet("run pwd now")).toBe("");
    expect(shellSnippet("```js\nalert(1)\n```")).toBe("");
    expect(shellSnippet("Try\n```zsh\npwd\n```")).toBe("pwd");
    expect(readOnlyInstructions("plan")).toContain("no tools");
    expect(readOnlyInstructions("ask")).toContain("no tools");
  });
});

describe("assistant Markdown", () => {
  it("links plain paths without rewriting code, commands, or existing links", () => {
    const literal = [
      "`src/main.ts`",
      "```sh\ncat src/main.ts\n```",
      "[source](https://example.org/src/main.ts)",
      "https://example.org/src/main.ts",
    ].join("\n");
    expect(linkifyPaths(literal)).toEqual(literal);
    expect(linkifyPaths("See src/main.ts")).toBe(
      "See [src/main.ts](file://src/main.ts)",
    );
  });
});

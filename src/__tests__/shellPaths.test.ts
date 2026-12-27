import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { shellPath, shellText, typedPaths } from "../utils/shellPaths";

describe("shellPath", () => {
  it("leaves a plain path as it is", () => {
    expect(shellPath("/Users/ana/Projects/tron/src/main.tsx")).toBe("/Users/ana/Projects/tron/src/main.tsx");
    expect(shellPath("/Users/ana/写真/été-2026.jpg")).toBe("/Users/ana/写真/été-2026.jpg");
    expect(shellPath("~/project")).toBe("~/project");
    expect(shellPath("C:\\Users\\RUNNER~1\\notes.txt")).toBe("C:\\Users\\RUNNER~1\\notes.txt");
    expect(shellPath("C:\\Users\\ana\\notes.txt")).toBe("C:\\Users\\ana\\notes.txt");
  });

  it("quotes what a shell would read otherwise, each system in its own way", () => {
    expect(shellPath("/Volumes/Ana's SSD/a b.txt")).toBe(`'/Volumes/Ana'\\''s SSD/a b.txt'`);
    expect(shellPath("/tmp/a&b;c|d.txt")).toBe("'/tmp/a&b;c|d.txt'");
    expect(shellPath("~/Ana's app")).toBe(`~/'Ana'\\''s app'`);
    expect(shellPath("/tmp/$HOME `x` (1) [2] {3} *?~#!.txt")).toBe("'/tmp/$HOME `x` (1) [2] {3} *?~#!.txt'");
    expect(shellPath("C:\\Users\\Ana Lee\\My File.txt")).toBe('"C:\\Users\\Ana Lee\\My File.txt"');
    expect(shellPath("\\\\server\\share\\a b.txt")).toBe('"\\\\server\\share\\a b.txt"');
    expect(shellPath("C:\\money\\$5 isn't much.txt")).toBe("'C:\\money\\$5 isn''t much.txt'");
  });

  it("refuses a name that typing would turn into keys", () => {
    expect(shellPath("/tmp/two\nlines")).toBeNull();
    expect(shellPath("/tmp/tab\there")).toBeNull();
    expect(shellPath("")).toBeNull();
  });
});

describe("typedPaths", () => {
  it("joins words and ends with a space, or gives nothing", () => {
    expect(typedPaths(["/a b", "/c"])).toBe("'/a b' /c ");
    expect(typedPaths(["/bad\r"])).toBe("");
  });

  it.runIf(process.platform !== "win32")("gives each path back as one word to a real shell", () => {
    const paths = ["/tmp/plain.txt", "/Volumes/Ana's SSD/a b.txt", "/tmp/$HOME `id` (1) [2] {3} *?~#!&;|<>^.txt", "/tmp/写真 été/x'y\"z.png", "/tmp/back\\slash"];
    for (const shell of ["/bin/sh", "/bin/bash", "/bin/zsh"]) {
      const out = execFileSync(shell, ["-c", `printf '%s\\0' ${typedPaths(paths)}`], { encoding: "utf8" });
      expect(out.split("\0").slice(0, -1), shell).toEqual(paths);
    }
  });
});

it("any text is one word, whatever the shell makes of its signs", () => {
  const text = "It's in /Volumes/Sam's Disk/$HOME `id`\nand $(id)";
  expect(shellText(text, false)).toBe("'It'\\''s in /Volumes/Sam'\\''s Disk/$HOME `id` and $(id)'");
  expect(shellText(text, true)).toBe("'It''s in /Volumes/Sam''s Disk/$HOME `id` and $(id)'");
});

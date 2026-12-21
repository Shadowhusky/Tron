import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { shellPath, typedPaths } from "../utils/shellPaths";

const unix = (path: string) => shellPath(path, false);
const windows = (path: string) => shellPath(path, true);

describe("shellPath", () => {
  it("leaves a plain path as it is", () => {
    expect(unix("/Users/ana/Projects/tron/src/main.tsx")).toBe("/Users/ana/Projects/tron/src/main.tsx");
    expect(unix("/Users/ana/写真/été-2026.jpg")).toBe("/Users/ana/写真/été-2026.jpg");
    expect(windows("C:\\Users\\ana\\notes.txt")).toBe("C:\\Users\\ana\\notes.txt");
  });

  it("quotes what a shell would read otherwise", () => {
    expect(unix("/Volumes/Husky's SSD/a b.txt")).toBe(`'/Volumes/Husky'\\''s SSD/a b.txt'`);
    expect(unix("/tmp/a&b;c|d.txt")).toBe("'/tmp/a&b;c|d.txt'");
    expect(unix("/tmp/$HOME `x` (1) [2] {3} *?~#!.txt")).toBe("'/tmp/$HOME `x` (1) [2] {3} *?~#!.txt'");
    expect(windows("C:\\Users\\Ana Lee\\My File.txt")).toBe('"C:\\Users\\Ana Lee\\My File.txt"');
    expect(windows("C:\\money\\$5 isn't much.txt")).toBe("'C:\\money\\$5 isn''t much.txt'");
  });

  it("refuses a name that typing would turn into keys", () => {
    expect(unix("/tmp/two\nlines")).toBeNull();
    expect(unix("/tmp/tab\there")).toBeNull();
    expect(unix("")).toBeNull();
  });
});

describe("typedPaths", () => {
  it("joins words and ends with a space, or gives nothing", () => {
    expect(typedPaths(["/a b", "/c"], false)).toBe("'/a b' /c ");
    expect(typedPaths(["/bad\r"], false)).toBe("");
  });

  it.runIf(process.platform !== "win32")("gives each path back as one word to a real shell", () => {
    const paths = ["/tmp/plain.txt", "/Volumes/Husky's SSD/a b.txt", "/tmp/$HOME `id` (1) [2] {3} *?~#!&;|<>^.txt", "/tmp/写真 été/x'y\"z.png", "/tmp/back\\slash"];
    for (const shell of ["/bin/sh", "/bin/bash", "/bin/zsh"]) {
      const out = execFileSync(shell, ["-c", `printf '%s\\0' ${typedPaths(paths, false)}`], { encoding: "utf8" });
      expect(out.split("\0").slice(0, -1), shell).toEqual(paths);
    }
  });
});

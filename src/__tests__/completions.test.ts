import { execSync } from "node:child_process";
import { mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { completionCommand } from "../../electron/ipc/completions";

const complete = (prefix: string, cwd: string) => execSync(completionCommand(prefix), { cwd, encoding: "utf8" }).split("\n").filter(Boolean);

describe("completionCommand", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "tron-completions-"));
  writeFileSync(path.join(dir, "it's here.txt"), "");
  writeFileSync(path.join(dir, "readme.md"), "");

  it("finds commands for the first word and files after it", () => {
    expect(complete("ech", dir)).toContain("echo");
    expect(complete("cat read", dir)).toEqual(["readme.md"]);
    expect(complete("cat it's", dir)).toEqual(["it's here.txt"]);
  });

  it("never runs what was typed", () => {
    for (const word of ["$(touch ran)", "`touch ran`", '"$(touch ran)"', "'$(touch${IFS}ran)'", "';touch${IFS}ran;'", "-W$(touch${IFS}ran)"]) {
      complete(word, dir);
      complete(`cat ${word}`, dir);
    }
    expect(readdirSync(dir).sort()).toEqual(["it's here.txt", "readme.md"]);
  });
});

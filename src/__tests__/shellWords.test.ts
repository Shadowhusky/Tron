import { afterAll, describe, expect, it, vi } from "vitest";
import { exec, execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import * as words from "../../shared/shellWords.cjs";

vi.stubEnv("HISTFILE", undefined);
const windows = process.platform === "win32";
const base = fs.mkdtempSync(path.join(os.tmpdir(), "tron-words-"));
afterAll(() => fs.rmSync(base, { recursive: true, force: true }));
const put = (name: string, content: string | Buffer = "") => {
  fs.mkdirSync(path.dirname(path.join(base, name)), { recursive: true });
  fs.writeFileSync(path.join(base, name), content);
};

const NAMES = ["readme.md", "README.md.bak", "it's here.txt", "two words.txt", "50% off & more.txt", "写真 été.jpg", "src/main.ts", "src/main page.ts", ".hidden"];
NAMES.forEach((name) => put(`files/${name}`));
const folder = path.join(base, "files");

describe("the last word of a line", () => {
  it.each([
    ["cat src/ma", "src/ma", 4, ""],
    ["cat My\\ Fi", "My Fi", 4, ""],
    ['cat "My Fi', "My Fi", 4, '"'],
    ["cat 'it'\\''s he", "it's he", 4, "'"],
    ['cat "a \\" b"/c', 'a " b/c', 4, ""],
    ["cat ", "", 4, ""],
  ])("is read like a shell does: %s", (line, word, start, quote) => {
    expect(words.lastWord(line, false)).toEqual({ word, start, quote });
  });

  it("is read like PowerShell does", () => {
    expect(words.lastWord("cat C:\\My` Files\\a", true)).toEqual({ word: "C:\\My Files\\a", start: 4, quote: "" });
    expect(words.lastWord("cat 'C:\\My Files\\", true)).toEqual({ word: "C:\\My Files\\", start: 4, quote: "'" });
  });
});

describe("a name at the end of a line", () => {
  it.each([
    ["cat it", "it's here.txt", "cat it\\'s\\ here.txt"],
    ["cat 'it", "it's here.txt", "cat 'it'\\''s here.txt'"],
    ['cat "My Dir/$', "$5 bill.txt", 'cat "My Dir/\\$5 bill.txt"'],
    ['cat "My Dir"/"$', "$5 bill.txt", 'cat "My Dir"/"\\$5 bill.txt"'],
    ["cp a.txt ~/Doc", "Documents", "cp a.txt ~/Documents"],
  ])("is written so that a shell reads all of it: %s", (line, name, whole) => {
    expect(words.withName(line, name, false)).toBe(whole);
  });

  it("is written so that PowerShell reads all of it", () => {
    expect(words.withName("cat C:\\My", "My File.txt", true)).toBe("cat C:\\My` File.txt");
    expect(words.withName("cat 'it", "it's here.txt", true)).toBe("cat 'it''s here.txt'");
    expect(words.withName('cat "$', "$5.txt", true)).toBe('cat "`$5.txt"');
  });

  it.skipIf(windows)("comes back whole from real shells", async () => {
    for (const shell of ["/bin/sh", "/bin/bash", "/bin/zsh"].filter((file) => fs.existsSync(file)))
      for (const [line, name] of [["i", "it's here.txt"], ['"5', "50% off & more.txt"], ["'src/main ", "src/main page.ts"], ["写", "写真 été.jpg"]]) {
        const [whole] = await words.complete(`printf %s ${line}`, folder);
        expect(execFileSync(shell, ["-c", whole], { cwd: folder, encoding: "utf8" }), `${shell}: ${whole}`).toBe(name);
      }
  });
});

describe("how a line could go on", () => {
  const ends = async (line: string) => (await words.complete(line, folder)).map((whole) => whole.slice(line.lastIndexOf(" ") + 1));

  it("is a file for a later word, the same capitals first, and nothing hidden that was not asked for", async () => {
    expect(await ends("cat READ")).toEqual(["README.md.bak", "readme.md"]);
    expect(await ends("cat rea")).toEqual(["readme.md", "README.md.bak"]);
    expect(await ends("cat src/main")).toEqual(windows ? ["src/main.ts", "src/main` page.ts"] : ["src/main.ts", "src/main\\ page.ts"]);
    expect(await ends("cat .h")).toEqual([".hidden"]);
    expect(await ends("cat ./rea")).toEqual(["./readme.md", "./README.md.bak"]);
    expect(await ends("cat nowhere/a")).toEqual([]);
  });

  it("is a command for the first word, unless that is a path", async () => {
    const [name] = path.basename(process.execPath, ".exe").split(".");
    const all = await words.commands();
    expect(all).toContain(name);
    expect(all.length).toBeGreaterThan(100);
    expect(all.filter((word) => /[\r\n]|\.exe$/i.test(word))).toEqual([]);
    expect(await words.complete(name.slice(0, -1), folder)).toContain(name);
    expect(await words.exists(name)).toBe(true);
    expect(await words.exists("tron-no-such-command")).toBe(false);
    expect(await words.exists("a;b")).toBe(false);
    expect(await words.complete("./src/ma", folder)).toEqual(windows ? ["./src/main.ts", "./src/main` page.ts"] : ["./src/main.ts", "./src/main\\ page.ts"]);
  });

  it.skipIf(windows)("is the same over SSH, and never runs what was typed", async () => {
    const run = promisify(exec);
    const there = (command: string) => run(command, { cwd: folder, env: { ...process.env, HOME: folder } });
    expect(await words.completeOver(there, "cat rea")).toEqual(["cat readme.md"]);
    expect(await words.completeOver(there, "cat it")).toEqual(["cat it\\'s\\ here.txt"]);
    expect(await words.completeOver(there, "cat src/main")).toEqual(["cat src/main.ts", "cat src/main\\ page.ts"]);
    expect(await words.completeOver(there, "ech")).toContain("echo");
    for (const word of ["$(touch ran)", "`touch ran`", '"$(touch ran)"', "'$(touch${IFS}ran)'", "';touch${IFS}ran;'", "-W$(touch${IFS}ran)", "'\\''$(touch ran)"]) {
      await words.completeOver(there, word);
      await words.completeOver(there, `cat ${word}`);
      await words.complete(`cat ${word}`, folder);
    }
    expect(fs.existsSync(path.join(folder, "ran"))).toBe(false);
  }, 60_000); // It starts some thirty shells.
});

describe.skipIf(windows)("whether another machine has a program", () => {
  it("is found out in its login shell too, and never runs what was typed", async () => {
    const home = path.join(base, "far");
    put("far/bin/kestrel", "#!/bin/sh\n");
    fs.chmodSync(path.join(home, "bin/kestrel"), 0o755);
    put("far/.profile", 'PATH="$HOME/bin:$PATH"\n');
    const there = (command: string) =>
      new Promise<{ exitCode: number }>((done) => exec(command, { cwd: home, env: { PATH: process.env.PATH, HOME: home, SHELL: "/bin/sh" } }, (error) => done({ exitCode: error ? Number(error.code) || 1 : 0 })));
    expect(await words.existsOver(there, "ls")).toBe(true);
    expect(await words.existsOver(there, "kestrel")).toBe(true);
    expect(await words.existsOver(there, "tron-no-such-command")).toBe(false);
    for (const word of ["$(touch ran)", "`touch ran`", "a;touch ran", "a'$(touch ran)'", "-v"]) expect(await words.existsOver(there, word)).toBe(false);
    expect(fs.existsSync(path.join(home, "ran"))).toBe(false);
  });
});

describe.skipIf(windows)("what a shell remembers", () => {
  it("is read out of zsh's own form, newest first", async () => {
    const meta = (text: string) => Buffer.from([...Buffer.from(text)].flatMap((b) => (b === 0 || (b >= 0x83 && b <= 0xa2) ? [0x83, b ^ 0x20] : [b])));
    put("zsh/.zsh_history", Buffer.concat([
      Buffer.from(": 1700000000:0;git status\n: 1700000001:0;for i in 1 2; do\\\necho $i\\\ndone\n"),
      meta(": 1700000002:0;echo 写真 été\n"),
      Buffer.from(": 1700000003:0;git status\n: 1700000004:0;ls -la; printf '\\n__TRON_DONE_ab12cd__%d\\n' $?\n"),
    ]));
    expect(await words.remembered("zsh", path.join(base, "zsh"))).toEqual(["ls -la", "git status", "echo 写真 été"]);
  });

  it("is read out of the others", async () => {
    put("bash/.bash_history", "#1700000000\nmake\n#1700000001\nmake test\n");
    expect(await words.remembered("bash", path.join(base, "bash"))).toEqual(["make test", "make"]);
    put("fish/.local/share/fish/fish_history", "- cmd: ls C:\\\\\n  when: 1700000000\n- cmd: for i in 1\\necho $i\\nend\n  when: 1700000001\n- cmd: cd src\n  when: 1700000002\n");
    expect(await words.remembered("fish", path.join(base, "fish"))).toEqual(["cd src", "ls C:\\"]);
    put("pwsh/.local/share/powershell/PSReadLine/ConsoleHost_history.txt", "Get-Date\nif (1) {`\n'a'`\n}\ndir\n");
    expect(await words.remembered("pwsh", path.join(base, "pwsh"))).toEqual(["dir", "Get-Date"]);
    expect(await words.remembered("bash", path.join(base, "nobody"))).toEqual([]);
  });

  it("starts at the beginning of a line when only the end is read", async () => {
    put("long/.bash_history", `${Array.from({ length: 30_000 }, (_, i) => `echo ${i}`).join("\n")}\n`);
    const lines = await words.remembered("bash", path.join(base, "long"));
    expect(lines).toHaveLength(3000);
    expect(lines.every((line) => /^echo \d+$/.test(line))).toBe(true);
  });
});

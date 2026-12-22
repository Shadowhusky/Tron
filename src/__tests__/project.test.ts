import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { exec } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import * as pty from "node-pty";
import project from "../../shared/project.cjs";

const run = promisify(exec);
const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "tron rules's ")));
const home = path.join(base, "home");
const shop = path.join(home, "shop");
const put = (file: string, text: string) => {
  fs.mkdirSync(path.dirname(path.join(home, file)), { recursive: true });
  fs.writeFileSync(path.join(home, file), text);
};

put(".tron/AGENTS.md", "Answer briefly.");
put("AGENTS.md", "Not part of the project.");
put("secret/key", "PRIVATE KEY");
put("shop/.git/HEAD", "ref: refs/heads/main");
put("shop/AGENTS.md", "Use pnpm. 使用 pnpm。\n");
put("shop/CLAUDE.md", "Not read, there is an AGENTS.md.");
put("shop/web/src/CLAUDE.md", "Tests live next to the code.");
put("shop/web/src/pages/deep/file.txt", "");
put("trap/.git/HEAD", "");
put("trap/docs/rules.md", "Linked inside the project.");
put("plain/sub/AGENTS.md", "No project around it.");
put("plain/AGENTS.md", "Not read, nothing says that this belongs together.");
put("long/AGENTS.md", "你".repeat(20_000));
put("shop/web/node_modules/react/index.js", "");
put("shop/web/src/pages/index.tsx", "");
fs.symlinkSync("../secret/key", path.join(home, "trap/AGENTS.md"));
fs.symlinkSync("docs/rules.md", path.join(home, "trap/CLAUDE.md"));

afterAll(() => fs.rmSync(base, { recursive: true, force: true, maxRetries: 5 }));

const here = (folder: string) => project.readRules({ cwd: path.join(home, folder), home });
const short = (files: Awaited<ReturnType<typeof here>>) => files.map((f) => [f.name, f.text.trim()]);

const EXPECTED: [string, string[][]][] = [
  ["shop/web/src/pages/deep", [["AGENTS.md", "Use pnpm. 使用 pnpm。"], ["web/src/CLAUDE.md", "Tests live next to the code."]]],
  ["shop", [["AGENTS.md", "Use pnpm. 使用 pnpm。"]]],
  ["trap", [["CLAUDE.md", "Linked inside the project."]]],
  ["plain/sub", [["AGENTS.md", "No project around it."]]],
  ["secret", []],
];
const OWN = ["~/.tron/AGENTS.md", "Answer briefly."];

describe("instructions of a project", () => {
  it.each(EXPECTED)("are read from %s", async (folder, files) => {
    expect(short(await here(folder))).toEqual([OWN, ...files]);
  });

  it("are only the person's own without a folder", async () => {
    expect(short(await project.readRules({ home }))).toEqual([OWN]);
    expect(short(await project.readRules({ cwd: "shop", home }))).toEqual([OWN]);
    expect(await project.readRules({ home: path.join(home, "secret") })).toEqual([]);
  });

  it("are read up to a limit, without half a letter at the end", async () => {
    const long = (await here("long")).at(-1)!;
    expect(long.cut).toBe(true);
    expect(long.text).toBe("你".repeat(10_922));
  });
});

describe("files of a project", () => {
  it("are listed nearest first, without what packages and tools put there", async () => {
    expect(await project.listFiles(shop, home)).toEqual(["AGENTS.md", "CLAUDE.md", "web/", "web/src/", "web/src/CLAUDE.md", "web/src/pages/"]);
  });

  it("of the home folder and the whole disk are only those right in it", async () => {
    const top = await project.listFiles(home, home);
    expect(top).toContain("shop/");
    expect(top.filter((name) => /\/./.test(name))).toEqual([]);
    expect((await project.listFiles(path.parse(home).root, home)).filter((name) => /\/./.test(name))).toEqual([]);
    expect(await project.listFiles("nowhere", home)).toEqual([]);
  });

  it("are a hundred at most, and a large folder does not hide the ones beside it", async () => {
    for (let n = 0; n < 150; n++) put(`many/a/${String(n).padStart(3, "0")}.txt`, "");
    put("many/b/last.txt", "");
    const listed = await project.listFiles(path.join(home, "many"), home);
    expect(listed).toHaveLength(100);
    expect(listed.slice(0, 3)).toEqual(["a/", "b/", "a/000.txt"]);
  });
});

describe.skipIf(process.platform === "win32")("over SSH", { timeout: 30_000 }, () => {
  let shell: pty.IPty;
  let said = "";
  const env = { PATH: process.env.PATH!, HOME: home };
  const there = async (command: string) => {
    const { stdout } = await run(command, { cwd: home, env });
    return { stdout: `Welcome to the machine\n${stdout}` };
  };
  const goTo = async (folder: string) => {
    said = "";
    shell.write(`cd "${path.join(home, folder)}" && echo ar"rived"\r`);
    await expect.poll(() => said, { timeout: 15_000 }).toContain("arrived");
  };

  beforeAll(() => {
    shell = pty.spawn("/bin/sh", ["-i"], { cwd: home, env });
    shell.onData((data) => { said += data; });
  });
  // The shell writes its history into the home on the way out, which must not race the removal of the home.
  afterAll(async () => {
    const gone = new Promise((resolve) => shell.onExit(resolve));
    shell.kill();
    await gone;
  });

  it("finds the folder of the shell, not the one commands start in", async () => {
    await goTo("shop/web");
    expect((await there(project.folderCommand)).stdout.trim().split("\n").at(-1)).toBe(path.join(shop, "web"));
  });

  it.each(EXPECTED)("reads the same from %s", async (folder) => {
    await goTo(folder);
    expect(await project.readRulesOver(there)).toEqual(await here(folder));
  });

  it("lists the same files", async () => {
    await goTo("shop/web");
    expect(await project.listFilesOver(there)).toEqual(await project.listFiles(path.join(shop, "web"), home));
    await goTo("");
    expect(await project.listFilesOver(there)).toEqual(await project.listFiles(home, home));
  });

  it("cuts a long file at the same place", async () => {
    await goTo("long");
    expect(await project.readRulesOver(there)).toEqual(await here("long"));
  });
});

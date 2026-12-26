import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { answer } from "../../shared/fileTools.cjs";

const { isShut }: { isShut(at: string, folders: string[], home: string): boolean } = createRequire(import.meta.url)("../../shared/leads.cjs");

const WINDOWS = process.platform === "win32";
const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "tron leads ")));
const top = path.join(base, WINDOWS ? "it's 1 价格" : "it's 1 \\ 价格");
const FILES = ["src/components/layout/Panes.tsx", "src/components/layout/Pane Head.tsx", "src/compose.ts", "web/src/compose.ts", "a.md", "Notes for today.md", "[id].tsx", "日报.md", ".env", "node_modules/x/Panes.tsx"];

const through = (shell: string, more = {}) => ({
  exec: (command: string, timeout?: number, input?: string) =>
    new Promise<{ stdout: string; stderr: string; exitCode: number }>((resolve) => {
      const child = spawn(shell, ["-c", command], { timeout, env: { ...process.env, HOME: base, XDG_CONFIG_HOME: base, XDG_DATA_HOME: base, ...more } });
      const said = { stdout: "Welcome back!\n", stderr: "" };
      child.stdout.setEncoding("utf8").on("data", (text) => (said.stdout += text));
      child.stderr.setEncoding("utf8").on("data", (text) => (said.stderr += text));
      child.on("close", (code) => resolve({ ...said, exitCode: code ?? 255 }));
      child.stdin.on("error", () => {});
      child.stdin.end(input);
    }),
});
const shells = ["sh", "bash", "zsh", "dash", "ksh", "fish", "tcsh"].map((name) => `/bin/${name}`).filter((file) => !WINDOWS && fs.existsSync(file));
const places: [string, () => Map<string, ReturnType<typeof through>>][] = [
  ["here", () => new Map()],
  ...shells.map((shell): (typeof places)[number] => [`through ${shell}`, () => new Map([["s", through(shell)]])]),
];
if (fs.existsSync("/bin/busybox")) places.push(["through busybox", () => new Map([["s", through("/bin/busybox", {})]])]);

const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=a", "-c", "user.email=a@b", ...args], { cwd: top, stdio: "ignore" });

beforeAll(() => {
  for (const file of FILES) {
    fs.mkdirSync(path.dirname(path.join(top, file)), { recursive: true });
    fs.writeFileSync(path.join(top, file), "x\n");
  }
  fs.writeFileSync(path.join(top, ".gitignore"), "node_modules\n");
  git("init", "-q");
  git("add", "src");
  git("commit", "-qm", "x");
});
afterAll(() => fs.rmSync(base, { recursive: true, force: true, maxRetries: 5 }));

describe.each(places.filter(([where]) => where !== "through busybox"))("a text %s", (_, sessions) => {
  const follow = async (texts: string[], folders = [top]) => {
    const { found, error } = await answer("file.follow", { sessionId: "s", folders, asks: texts.map((text) => ({ folder: 0, text })) }, sessions());
    expect(error).toBeUndefined();
    return found!;
  };
  const named = (names: string[], folder = top) => answer("file.named", { sessionId: "s", folder, names }, sessions());
  const names = (lead: Awaited<ReturnType<typeof follow>>[number]) => lead?.names.map(({ name, isDirectory }) => name + (isDirectory ? "/" : ""));

  it("leads as far as its folders are there, and to what fits the rest", async () => {
    const [file, spaced, folder, cut, none, first] = await follow([
      "src/components/layout/Panes.tsx:12:5 is wrong",
      "src/components/layout/Pane Head.tsx, and more/of it",
      "src/components/",
      "src/comp… | 12 +",
      "it is not/there at all",
      "Notes for today.md",
    ]);
    expect(file).toEqual({ folder: path.join(top, "src", "components", "layout"), used: 22, names: [{ name: "Panes.tsx", isDirectory: false }] });
    expect(names(spaced)).toEqual(["Pane Head.tsx"]);
    expect(folder).toEqual({ folder: path.join(top, "src", "components"), used: 15, names: [] });
    expect(names(cut)!.sort()).toEqual(["components/", "compose.ts"]);
    expect(none).toBeNull();
    expect(names(first)).toEqual(["Notes for today.md"]);
  });

  it("can hold any letter", async () => {
    const [japanese, brackets, hidden, whole] = await follow(["日报.md已保存", "[id].tsx", ".env", path.join(top, "a.md").replace(/^\//, "")], [WINDOWS ? top : "/"].concat(top)).then(() => follow(["日报.md已保存", "[id].tsx", ".env", "a.md"]));
    expect([japanese, brackets, hidden, whole].map((lead) => names(lead)![0])).toEqual(["日报.md", "[id].tsx", ".env", "a.md"]);
  });

  it("finds the files of the project by their names, but not those that git leaves out", async () => {
    const { top: found, files } = await named(["Panes.tsx", "compose.ts", "[id].tsx", "日报.md", "absent.ts"], path.join(top, "src"));
    expect(fs.realpathSync.native(found!)).toBe(top);
    expect([...files!].sort()).toEqual(["[id].tsx", "src/components/layout/Panes.tsx", "src/compose.ts", "web/src/compose.ts", "日报.md"].map(path.normalize).sort());
    expect(await named([])).toMatchObject({ files: [] });
  });

  it("never runs what it holds", async () => {
    const owned = path.join(base, "owned");
    const evil = [`x'; touch '${owned}'; '`, `$(touch '${owned}')`, `\`touch '${owned}'\``, "*", "?", "-rf", "..."];
    await follow(evil);
    await follow(evil.map((one) => `src/${one}/x`));
    await named(evil);
    expect(fs.existsSync(owned)).toBe(false);
  });
});

describe("a text here", () => {
  it.skipIf(WINDOWS)("leads from the top of the disk and from the home folder", async () => {
    const { found } = await answer("file.follow", { folders: ["/", "~"], asks: [{ folder: 0, text: path.join(top, "a.md").slice(1) }, { folder: 1, text: "" }] }, new Map());
    expect(found![0]).toMatchObject({ folder: top, names: [{ name: "a.md", isDirectory: false }] });
  });

  it("finds a file that was made a moment ago", async () => {
    const named = (name: string) => answer("file.named", { folder: top, names: [name] }, new Map());
    await named("a.md");
    fs.writeFileSync(path.join(top, "src", "Fresh.ts"), "x");
    await new Promise((resolve) => setTimeout(resolve, 5100));
    expect((await named("Fresh.ts")).files).toEqual([path.join("src", "Fresh.ts")]);
  }, 15_000);

  it.skipIf(WINDOWS)("does not wait for a list that takes long, and has it the next time", () => {
    const slow = path.join(base, "slow git");
    fs.mkdirSync(slow, { recursive: true });
    const git = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
    fs.writeFileSync(path.join(slow, "git"), `#!/bin/sh\ncase "$*" in *ls-files*) sleep 3 ;; esac\nexec '${git}' "$@"\n`, { mode: 0o755 });
    const script = `const { named } = require("./shared/leads.cjs");
      const ask = async () => { const from = Date.now(); const { files, later } = await named({ folder: process.argv[1], names: ["Panes.tsx"] }); return { files, later, ms: Date.now() - from }; };
      (async () => { const first = await ask(); await new Promise((done) => setTimeout(done, 2500)); console.log(JSON.stringify([first, await ask()])); process.exit(); })()`;
    const [first, second] = JSON.parse(execFileSync(process.execPath, ["-e", script, top], { encoding: "utf8", env: { ...process.env, PATH: `${slow}:${process.env.PATH}` } }));
    expect(first).toMatchObject({ files: [], later: true });
    expect(first.ms).toBeLessThan(2_900);
    expect(second).toMatchObject({ files: ["src/components/layout/Panes.tsx"], later: false });
  });

  it.runIf(process.platform === "darwin")("does not make macOS ask for a folder that the session has nothing to do with", () => {
    expect(isShut("/Users/me/Documents", ["/Users/me/code"], "/Users/me")).toBe(true);
    expect(isShut("/Users/me/Documents/a", ["/Users/me/Documents/work"], "/Users/me")).toBe(false);
    expect(isShut("/Users/me", ["/Users/me/code"], "/Users/me")).toBe(false);
    expect(isShut("/Volumes/Disk/x", ["/tmp"], "/Users/me")).toBe(true);
    expect(isShut("/Volumes/Disk/x", ["/Volumes/Disk/work"], "/Users/me")).toBe(false);
    expect(isShut("/net/evil", ["/"], "/Users/me")).toBe(true);
  });
});

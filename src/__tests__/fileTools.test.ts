import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { answer, keep, MOST } from "../../shared/fileTools.cjs";

const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "tron files ")));
const WINDOWS = process.platform === "win32";
let folder = "";
let count = 0;

const at = (...names: string[]) => path.join(folder, ...names);
const put = (name: string, text: string | Buffer) => {
  fs.mkdirSync(path.dirname(at(name)), { recursive: true });
  fs.writeFileSync(at(name), text);
};
const has = (name: string) => fs.readFileSync(at(name), "utf8");

/** What a server does with a command: hands it to the shell of whoever is signed in. Some of those say hello first. */
const through = (shell: string, hello = "", more = {}) => ({
  exec: (command: string, timeout = 30_000, input?: string | Uint8Array) =>
    new Promise<{ stdout: string; stderr: string; exitCode: number }>((resolve, reject) => {
      const child = spawn(shell, ["-c", command], { env: { ...process.env, HOME: folder, XDG_CONFIG_HOME: base, XDG_DATA_HOME: base, ...more } });
      const said = { stdout: hello, stderr: "" };
      child.stdout.setEncoding("utf8").on("data", (text) => (said.stdout += text));
      child.stderr.setEncoding("utf8").on("data", (text) => (said.stderr += text));
      const timer = setTimeout(() => {
        child.kill();
        reject(Object.assign(new Error("SSH exec timed out"), said));
      }, timeout);
      child.on("close", (code) => {
        clearTimeout(timer);
        resolve({ ...said, exitCode: code ?? 255 });
      });
      child.stdin.on("error", () => {});
      child.stdin.end(input);
    }),
});

/** Small systems like Alpine and many routers have one program for everything, which knows less of it. */
function busybox() {
  const tools = path.join(base, "busybox");
  fs.mkdirSync(tools);
  for (const name of execFileSync("/bin/busybox", ["--list"], { encoding: "utf8" }).trim().split("\n")) fs.symlinkSync("/bin/busybox", path.join(tools, path.basename(name)));
  return through(path.join(tools, "sh"), "", { PATH: tools });
}

const shells = ["sh", "bash", "zsh", "dash", "ksh", "fish", "tcsh"].map((name) => `/bin/${name}`).filter((file) => !WINDOWS && fs.existsSync(file));
const places: [string, () => Map<string, ReturnType<typeof through>>][] = [
  ["here", () => new Map()],
  ...shells.map((shell): (typeof places)[number] => [`through ${shell}`, () => new Map([["s", through(shell, "Welcome back!\n")]])]),
];
if (fs.existsSync("/bin/busybox")) {
  const small = new Map([["s", busybox()]]);
  places.push(["through busybox", () => small]);
}

beforeEach(() => {
  folder = path.join(base, `it's ${++count} \\ 价格`.replace(WINDOWS ? /\\/ : /(?!)/, ""));
  fs.mkdirSync(folder);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});
afterAll(() => fs.rmSync(base, { recursive: true, force: true, maxRetries: 5 }));

describe.each(places)("files %s", (where, sessions) => {
  const ask = (channel: string, data: object) => answer(`file.${channel}`, { sessionId: "s", ...data }, sessions());
  const CODE = "const a = 'x';\nconst re = /\\d+/;\n\techo \"$HOME\" `date` !! %s \\n 你好 🙂\n";

  it("are written and read exactly, whatever is in them", async () => {
    const file = at("new", "deep", "it's.js");
    expect(await ask("writeFile", { filePath: file, content: CODE })).toEqual({ success: true, existed: false });
    expect(fs.readFileSync(file, "utf8")).toBe(CODE);
    expect(await ask("readFile", { filePath: file })).toEqual({ success: true, content: CODE });
    expect(await ask("writeFile", { filePath: file, content: "no line end" })).toEqual({ success: true, existed: true });
    expect(fs.readFileSync(file, "utf8")).toBe("no line end");
    expect(await ask("writeFile", { filePath: file, content: "" })).toEqual({ success: true, existed: true });
    expect(await ask("readFile", { filePath: file })).toEqual({ success: true, content: "" });
  });

  it("never run what is in their names", async () => {
    put("a.txt", "a");
    for (const channel of ["readFile", "listDir", "searchDir"]) {
      for (const evil of [`x'; touch '${at("owned")}'; '`, `$(touch '${at("owned")}')`, `\\'; touch '${at("owned")}'; \\'`]) {
        await ask(channel, { filePath: at(evil), dirPath: at(evil), query: evil });
        await ask(channel, { filePath: at("a.txt"), dirPath: folder, query: evil });
      }
    }
    expect(fs.existsSync(at("owned"))).toBe(false);
  });

  it("are edited in one place, over several lines", async () => {
    put("cart.ts", "import a;\n\nfunction total() {\n  return 'one';\n}\n");
    expect(await ask("editFile", { filePath: at("cart.ts"), search: "{\n  return 'one';\n}", replace: "{\n  return `$&\\n`;\n}" })).toEqual({ success: true, replacements: 1 });
    expect(has("cart.ts")).toBe("import a;\n\nfunction total() {\n  return `$&\\n`;\n}\n");
  });

  it("stay as they are when an edit is not clear", async () => {
    const text = "a = 1;\nreturn 1;\nb = 2;\nreturn 1;\n";
    put("a.ts", text);
    const edit = (search: string, replace: string, more = {}) => ask("editFile", { filePath: at("a.ts"), search, replace, ...more });
    expect((await edit("absent", "x")).error).toMatch(/^Search string not found/);
    expect((await edit("a = 1;\nreturn 2;", "x")).error).toContain("from line 1, look like the ones you mean:\na = 1;\nreturn 1;");
    expect((await edit("return 1;", "return 2;")).error).toMatch(/2 times \(lines 2, 4\), and nothing was changed/);
    expect((await edit("return 1;", "return 1;")).error).toMatch(/nothing would change/);
    expect(has("a.ts")).toBe(text);
    expect(await edit("return 1;", "return 2;", { all: true })).toEqual({ success: true, replacements: 2 });
    expect(has("a.ts")).toBe("a = 1;\nreturn 2;\nb = 2;\nreturn 2;\n");
  });

  it("that are no UTF-8 text are not damaged by an edit", async () => {
    const latin = Buffer.from("caf\xe9 = 1\n", "latin1");
    put("latin.txt", latin);
    put("image.png", Buffer.from("\x89PNG\r\n\0\0name"));
    expect((await ask("editFile", { filePath: at("latin.txt"), search: "= 1", replace: "= 2" })).error).toMatch(/is not UTF-8 text/);
    expect((await ask("editFile", { filePath: at("image.png"), search: "name", replace: "x" })).error).toMatch(/is not UTF-8 text/);
    expect(fs.readFileSync(at("latin.txt")).equals(latin)).toBe(true);
  });

  it("keep their marks, line ends and rights", async () => {
    put("windows.txt", "\uFEFFa\r\nb\r\n");
    fs.chmodSync(at("windows.txt"), 0o755);
    expect(await ask("editFile", { filePath: at("windows.txt"), search: "a\nb", replace: "a\nc" })).toMatchObject({ success: true });
    expect(has("windows.txt")).toBe("\uFEFFa\r\nc\r\n");
    if (!WINDOWS) expect(fs.statSync(at("windows.txt")).mode & 0o777).toBe(0o755);
  });

  it("that are not there are named, with what may have been meant", async () => {
    put("package.json", "{}");
    put("page.tsx", "");
    expect((await ask("readFile", { filePath: at("package") })).error).toBe(`File not found: ${at("package")}. Did you mean: package.json?`);
    expect((await ask("editFile", { filePath: at("page"), search: "a", replace: "b" })).error).toContain("Did you mean: page.tsx?");
    expect((await ask("readFile", { filePath: at("no", "such") })).error).toBe(`File not found: ${at("no", "such")}.`);
    expect((await ask("readFile", { filePath: folder })).error).toMatch(/is a folder/);
    expect((await ask("listDir", { dirPath: at("absent") })).error).toBe(`Directory not found: ${at("absent")}`);
    expect((await ask("listDir", { dirPath: at("package.json") })).error).toMatch(/not a directory/i);
    expect((await ask("searchDir", { dirPath: at("absent"), query: "x" })).error).toBe(`Directory not found: ${at("absent")}`);
  });

  it("too big to open are refused", async () => {
    put("log.txt", "x".repeat(3000));
    expect((await ask("readFile", { filePath: at("log.txt"), most: 2048 })).error).toMatch(/is too big to open: 3 KB, and the limit is 2 KB/);
    expect((await ask("readFile", { filePath: at("log.txt"), most: 3000 })).content).toHaveLength(3000);
    fs.truncateSync(at("log.txt"), MOST + 1);
    expect((await ask("readFile", { filePath: at("log.txt"), most: MOST * 2 })).error).toMatch(/is too big/);
  });

  it("are listed with what is in a folder, folders first, also behind a link", async () => {
    put("b.txt", "");
    put(".hidden/x", "");
    put("Ordner mit Leerzeichen/y", "");
    if (!WINDOWS) {
      fs.symlinkSync("Ordner mit Leerzeichen", at("link"));
      fs.symlinkSync("nowhere", at("broken"));
    }
    const { path: listed, contents } = await ask("listDir", { dirPath: folder });
    expect(listed).toBe(folder);
    expect(contents!.filter((c) => c.isDirectory).map((c) => c.name)).toEqual(WINDOWS ? [".hidden", "Ordner mit Leerzeichen"] : [".hidden", "link", "Ordner mit Leerzeichen"]);
    expect(contents!.filter((c) => !c.isDirectory).map((c) => c.name)).toEqual(WINDOWS ? ["b.txt"] : ["b.txt", "broken"]);
    fs.mkdirSync(at("empty"));
    expect((await ask("listDir", { dirPath: at("empty") })).contents).toEqual([]);
  });

  it("are searched for a text, not for a pattern", async () => {
    put("a.ts", "one\n  total(a.b) // it's\n");
    put("src/deep/b.ts", "x total(a.b)\ntotalXaYbZ\n");
    put("node_modules/c.ts", "total(a.b)");
    // Its grep has no way to leave them out.
    if (!where.includes("busybox")) put("image.bin", "total(a.b)\0");
    const { results, cut } = await ask("searchDir", { dirPath: folder, query: "total(a.b)" });
    expect(results!.sort((a, b) => a.file.length - b.file.length)).toEqual([
      { file: at("a.ts"), line: 2, content: "total(a.b) // it's" },
      { file: at("src", "deep", "b.ts"), line: 1, content: "x total(a.b)" },
    ]);
    expect(cut).toBe(false);
    expect((await ask("searchDir", { dirPath: folder, query: "-e" })).results).toEqual([]);
    put("many.txt", "same\n".repeat(80));
    expect((await ask("searchDir", { dirPath: folder, query: "same" })).results).toHaveLength(50);
  });

  it.skipIf(WINDOWS)("are found from the home folder", async () => {
    vi.spyOn(os, "homedir").mockReturnValue(folder);
    put("notes.txt", "hello");
    expect(await ask("readFile", { filePath: "~/notes.txt" })).toEqual({ success: true, content: "hello" });
    expect((await ask("listDir", { dirPath: "~" })).path).toBe(folder);
    expect((await ask("readFile", { filePath: "notes.txt" })).error).toBe("The full path of notes.txt is needed.");
  });
});

describe.each(places)("what was pasted, kept %s,", (where, sessions) => {
  const bytes = Buffer.from([0x89, 0x50, 0x00, 0xff, 0x0d, 0x0a, 0x80]);
  const kept = (name?: string) => keep({ sessionId: "s", base64: bytes.toString("base64"), ext: "png", name }, sessions());
  beforeEach(() => ["TMPDIR", "TEMP", "TMP"].forEach((name) => vi.stubEnv(name, folder)));

  it("has its name and every byte, and nobody else can read it", async () => {
    const [one, other] = [await kept("it's $HOME (1) 价格.png"), await kept("it's $HOME (1) 价格.png")];
    expect(one).not.toBe(other);
    for (const file of [one, other]) {
      expect(path.basename(file)).toBe("it's $HOME (1) 价格.png");
      expect(file.startsWith(folder)).toBe(true);
      expect(fs.readFileSync(file).equals(bytes)).toBe(true);
      if (!WINDOWS) for (const own of [file, path.dirname(file)]) expect(fs.statSync(own).mode & 0o077).toBe(0);
    }
  });

  it("gets a name that every system allows", async () => {
    const names = await Promise.all([undefined, "../../up/passwd", "C:\\a\\b.txt", "two\nlines: a?.txt", "...", `${"x".repeat(300)}.jpeg`].map(kept));
    expect(names.map((file) => path.basename(file))).toEqual(["pasted.png", "passwd", "b.txt", "two_lines_ a_.txt", "pasted.png", `${"x".repeat(115)}.jpeg`]);
  });

  it("goes after a week, and nothing else does", async () => {
    const ours = where === "here" ? "tron-images/p-" : "tron-pasted-";
    const days: [string, number][] = [[`${ours}oldold`, 9], [`${ours}recent`, 5], ["tron-notes", 90]];
    for (const [name, ago] of days) {
      put(`${name}/a.png`, "x");
      const then = new Date(Date.now() - ago * 86_400_000);
      fs.utimesSync(at(name), then, then);
    }
    await kept();
    expect(days.map(([name]) => fs.existsSync(at(name)))).toEqual([where.includes("busybox") ? expect.any(Boolean) : false, true, true]);
  });
});

describe("files at the other end of a connection", () => {
  it.skipIf(WINDOWS)("are not kept in part", async () => {
    vi.stubEnv("TMPDIR", folder);
    const session = through("/bin/sh");
    const broken = { exec: (command: string, timeout?: number, input?: string | Uint8Array) => session.exec(command, timeout, input?.slice(0, 3)) };
    const pasted = { sessionId: "s", base64: Buffer.from("0123456789").toString("base64"), name: "a.txt" };
    await expect(keep(pasted, new Map([["s", broken]]))).rejects.toThrow("Not all of it arrived.");
    expect(fs.readdirSync(folder)).toEqual([]);
    await expect(keep({ ...pasted, sessionId: "gone", ssh: true }, new Map())).rejects.toThrow("is not connected");
  });

  it("are never looked for here", async () => {
    put("a.txt", "here");
    const data = { filePath: at("a.txt"), dirPath: folder, content: "x", query: "here", search: "here", replace: "x" };
    for (const channel of ["readFile", "writeFile", "editFile", "listDir", "searchDir"]) {
      expect(await answer(`file.${channel}`, { ...data, sessionId: "gone", ssh: true }, new Map())).toEqual({ success: false, error: "The computer this file is on is not connected." });
      expect((await answer(`file.${channel}`, { ...data, sessionId: "gone" }, new Map(), true)).success).toBe(false);
      expect((await answer(`file.${channel}`, data, new Map(), true)).success).toBe(false);
    }
    expect(has("a.txt")).toBe("here");
  });

  it.skipIf(WINDOWS)("stay as they are when the connection breaks in the middle of a new text", async () => {
    put("nginx.conf", "worker_processes 4;\n");
    const session = through("/bin/sh");
    const broken = { exec: (command: string, timeout?: number, input?: string | Uint8Array) => session.exec(command, timeout, input?.slice(0, 10)) };
    expect(await answer("file.writeFile", { sessionId: "s", filePath: at("nginx.conf"), content: "worker_processes auto;\n" }, new Map([["s", broken]]))).toEqual({ success: false, error: "The connection broke off." });
    expect(has("nginx.conf")).toBe("worker_processes 4;\n");
  });

  it.skipIf(WINDOWS)("are not taken for whole when the connection broke", async () => {
    put("a.txt", "0123456789");
    const session = through("/bin/sh");
    const broken = { exec: async (command: string) => ({ ...(await session.exec(command)), exitCode: 255 }) };
    expect((await answer("file.readFile", { sessionId: "s", filePath: at("a.txt") }, new Map([["s", broken]]))).error).toBe("The connection broke off.");
  });

  it("need a Unix shell there, and say so", async () => {
    const windows = { exec: async () => ({ stdout: "", stderr: "'sh' is not recognized as an internal or external command,\r\noperable program or batch file.\r\n", exitCode: 1 }) };
    expect((await answer("file.readFile", { sessionId: "s", filePath: "/a" }, new Map([["s", windows]]))).error).toMatch(/only on computers with a Unix shell/);
  });
});

describe("files here", () => {
  const ask = (channel: string, data: object) => answer(`file.${channel}`, data, new Map());

  it("in UTF-16 are read, and stay in it", async () => {
    put("out.txt", Buffer.from("\uFEFFName 价格\r\n----\r\n", "utf16le"));
    expect((await ask("readFile", { filePath: at("out.txt") })).content).toBe("Name 价格\r\n----\r\n");
    await ask("editFile", { filePath: at("out.txt"), search: "Name", replace: "Namen" });
    expect(fs.readFileSync(at("out.txt")).toString("utf16le")).toBe("\uFEFFNamen 价格\r\n----\r\n");
    await ask("writeFile", { filePath: at("out.txt"), content: "all new" });
    expect(fs.readFileSync(at("out.txt")).toString("utf16le")).toBe("\uFEFFall new");
  });

  it("come back when the disk is full", async () => {
    put("a.txt", "before");
    const write = fs.promises.writeFile;
    let calls = 0;
    vi.spyOn(fs.promises, "writeFile").mockImplementation(async (...args) => {
      if (calls++) return write(...args);
      await write(args[0], "hal");
      throw Object.assign(new Error("ENOSPC: no space left on device, write"), { code: "ENOSPC" });
    });
    expect((await ask("writeFile", { filePath: at("a.txt"), content: "half of it" })).error).toMatch(/ENOSPC/);
    expect(has("a.txt")).toBe("before");
  });

  it.skipIf(WINDOWS)("are not waited for when they are a pipe", async () => {
    await new Promise((done) => spawn("mkfifo", [at("pipe")]).on("close", done));
    put("a.txt", "needle");
    expect((await ask("readFile", { filePath: at("pipe") })).error).toMatch(/is not a file that can be read/);
    expect((await ask("searchDir", { dirPath: folder, query: "needle" })).results).toHaveLength(1);
  });
});

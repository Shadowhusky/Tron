import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const require = createRequire(import.meta.url);
const files: typeof import("../../shared/files.cjs") = require("../../shared/files.cjs");
const { Vault }: typeof import("../../shared/secrets.cjs") = require("../../shared/secrets.cjs");
const { KeptFile, SessionsFile, withFields }: typeof import("../../shared/stores.cjs") = require("../../shared/stores.cjs");
const shared = path.resolve(__dirname, "../../shared");

let folder: string;
let file: string;
beforeEach(() => {
  folder = fs.mkdtempSync(path.join(os.tmpdir(), "tron-files-"));
  file = path.join(folder, "tron.json");
});
afterEach(() => fs.rmSync(folder, { recursive: true, force: true }));

const onDisk = () => fs.readFileSync(file, "utf8");
const names = () => fs.readdirSync(folder).sort();

/** A keychain that keeps its keys between two starts. */
function system() {
  const kept = new Map<string, Buffer>();
  const start = () => {
    const key = randomBytes(32);
    const wrapped = randomBytes(9).toString("base64");
    kept.set(wrapped, key);
    const vault = new Vault({ key, wrapped }, (name) => {
      const found = kept.get(name);
      if (!found) throw new Error("denied");
      return found;
    });
    return async () => vault;
  };
  return { start, lose: () => kept.clear() };
}
const noKeychain = async () => new Vault(null, () => Promise.reject(new Error("no keychain")));

const config = { theme: "dark", ai: { provider: "openai", apiKey: "sk-one" }, providerConfigs: { openai: { model: "a", apiKey: "sk-one" } } };

describe("writing a file", () => {
  it("replaces it whole, for its owner only, and leaves nothing behind", () => {
    fs.writeFileSync(file, "old", { mode: 0o644 });
    files.writeFile(file, "new");
    expect(onDisk()).toBe("new");
    expect(names()).toEqual(["tron.json"]);
    if (process.platform !== "win32") expect(fs.statSync(file).mode & 0o777).toBe(0o600);
  });

  it("writes through a link instead of replacing it", () => {
    const elsewhere = path.join(folder, "elsewhere.json");
    fs.writeFileSync(elsewhere, "old");
    fs.symlinkSync(elsewhere, file);
    files.writeFile(file, "new");
    expect(fs.readFileSync(elsewhere, "utf8")).toBe("new");
    expect(fs.lstatSync(file).isSymbolicLink()).toBe(true);
  });

  it("keeps the old file and tidies up when there is no way to write", () => {
    fs.mkdirSync(file);
    fs.writeFileSync(path.join(file, "inside"), "");
    expect(() => files.writeFile(file, "new")).toThrow();
    expect(names()).toEqual(["tron.json"]);
  });

  it("sets a broken file aside, each under a name of its own", () => {
    const kept: string[] = [];
    for (const text of ["{ half", ""]) {
      fs.writeFileSync(file, text);
      expect(files.readJson(file, (name) => kept.push(name))).toBeUndefined();
    }
    expect(kept.map((name) => fs.readFileSync(name, "utf8"))).toEqual(["{ half", ""]);
    expect(names()).not.toContain("tron.json");
    expect(files.readJson(file)).toBeUndefined();
  });

  it("removes only its own leftovers, and only old ones", () => {
    for (const name of ["tron.json.tmp", "tron.json.12-3.tmp", "tron.json.99-1.tmp", "other.json.tmp"]) fs.writeFileSync(path.join(folder, name), "sk-old");
    for (const name of ["tron.json.tmp", "tron.json.12-3.tmp", "other.json.tmp"]) fs.utimesSync(path.join(folder, name), 1, 1);
    files.sweep(file);
    expect(names()).toEqual(["other.json.tmp", "tron.json.99-1.tmp"]);
  });

  it("writes the newest text once, however many changes came meanwhile", async () => {
    let text = "";
    let asked = 0;
    const writer = new files.Writer(file, () => (asked++, text));
    const saves = [1, 2, 3, 4, 5].map((n) => ((text = `${n}`), writer.save()));
    expect(writer.waiting).toBe(true);
    expect(await Promise.all(saves)).toEqual([true, true, true, true, true]);
    expect([onDisk(), asked, writer.waiting]).toEqual(["5", 1, false]);
  });

  it("is not overtaken by a slower write when it has to be quick", async () => {
    let text = "older".repeat(200_000);
    const writer = new files.Writer(file, () => text);
    const slow = writer.save();
    await new Promise((resolve) => setImmediate(resolve));
    text = "newest";
    void writer.save();
    expect(writer.flush()).toBe(true);
    expect(onDisk()).toBe("newest");
    await slow;
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(onDisk()).toBe("newest");
    expect(names()).toEqual(["tron.json"]);
  });

  it("writes what is waiting before the computer sleeps, and afterwards goes on as before", async () => {
    let text = "before";
    const writer = new files.Writer(file, () => text);
    void writer.save();
    files.flushAll();
    expect([onDisk(), writer.waiting]).toEqual(["before", false]);
    text = "after";
    const later = writer.save();
    expect(onDisk()).toBe("before");
    expect(await later).toBe(true);
    expect(onDisk()).toBe("after");
  });

  it("says when it did not work, and tries once more at the end", async () => {
    const errors: unknown[] = [];
    fs.mkdirSync(file);
    const writer = new files.Writer(file, () => "text", (error) => errors.push(error));
    expect(await writer.save()).toBe(false);
    expect([errors.length, writer.waiting]).toEqual([1, true]);
    fs.rmdirSync(file);
    expect(writer.flush()).toBe(true);
    expect(onDisk()).toBe("text");
  });

  it("tries again by itself, and tells what is the matter for as long as it is", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    const heard: unknown[] = [];
    files.onTrouble((why) => heard.push(why));
    try {
      const errors: unknown[] = [];
      fs.mkdirSync(file);
      const writer = new files.Writer(file, () => "text", (error) => errors.push(error));
      await writer.save();
      await vi.advanceTimersByTimeAsync(files.TRY_AGAIN_MS);
      await writer.save();
      // Once in the log is enough.
      expect(errors).toHaveLength(1);
      expect(heard).toHaveLength(1);
      expect(heard[0]).toMatch(/^E[A-Z]+$/);
      expect(files.trouble()).toBe(heard[0]);
      fs.rmdirSync(file);
      await vi.advanceTimersByTimeAsync(files.TRY_AGAIN_MS);
      await vi.waitFor(() => expect(files.trouble()).toBeNull());
      expect(onDisk()).toBe("text");
      expect(heard.at(-1)).toBeNull();
    } finally {
      files.onTrouble(() => {});
      vi.useRealTimers();
    }
  });

  it("always leaves a whole file behind when it is killed", async () => {
    const script = `
      const files = require(${JSON.stringify(path.join(shared, "files.cjs"))});
      for (let n = 0; ; n++) {
        files.writeFile(process.argv[1], JSON.stringify({ n, more: "x".repeat(300000) }));
        if (!n) require("node:fs").writeSync(1, "started");
      }`;
    for (let round = 0; round < 6; round++) {
      const child = spawn(process.execPath, ["-e", script, file]);
      await new Promise((resolve) => child.stdout.once("data", resolve));
      await new Promise((resolve) => setTimeout(resolve, 20 + round * 13));
      child.kill("SIGKILL");
      await new Promise((resolve) => child.once("exit", resolve));
      expect(JSON.parse(onDisk()).more).toHaveLength(300_000);
    }
  }, 20_000);
});

describe("files with keys in them", () => {
  it("seals what it writes, and opens it again after the next start", async () => {
    const { start } = system();
    expect(await new KeptFile(file, { keychain: start() }).write(config)).toBe(true);
    expect(onDisk()).not.toContain("sk-one");
    expect(onDisk()).toContain('"theme": "dark"');
    expect(await new KeptFile(file, { keychain: start() }).read()).toEqual(config);
  });

  it("takes single changes, on top of what others have written since", async () => {
    const { start } = system();
    const [one, other] = [1, 2].map(() => new KeptFile<Record<string, unknown>>(file, { keychain: start() }));
    await one.write(config);
    await other.read();
    await one.update((own) => withFields(own, { size: 1.25, theme: null }));
    await other.update((own) => withFields(own, { hideSidebar: true }));
    expect(await one.read()).toEqual({ ...config, theme: undefined, size: 1.25, hideSidebar: true });
    expect(onDisk()).not.toMatch(/sk-one|theme/);
    expect(withFields(undefined, { theme: "dark" })).toEqual({ theme: "dark" });
  });

  it("converts an old file once, and removes the copies a crash left", async () => {
    const { start } = system();
    fs.writeFileSync(file, JSON.stringify(config));
    fs.writeFileSync(`${file}.tmp`, "sk-one");
    fs.utimesSync(`${file}.tmp`, 1, 1);
    const first = new KeptFile(file, { keychain: start() });
    expect(await first.read()).toEqual(config);
    const converted = onDisk();
    expect(converted).not.toContain("sk-one");
    expect(names()).toEqual(["tron.json"]);
    expect(await new KeptFile(file, { keychain: start() }).read()).toEqual(config);
    expect(onDisk()).toBe(converted);
  });

  it("reads a file that was only half converted", async () => {
    const { start } = system();
    await new KeptFile(file, { keychain: start() }).write(config);
    const half = JSON.parse(onDisk());
    half.providerConfigs.openai.apiKey = "sk-one";
    fs.writeFileSync(file, JSON.stringify(half));
    expect(await new KeptFile(file, { keychain: start() }).read()).toEqual(config);
    expect(onDisk()).not.toContain("sk-one");
  });

  it("does not ask the keychain while there is nothing to seal", async () => {
    const keychain = () => Promise.reject(new Error("asked"));
    const kept = new KeptFile(file, { keychain });
    await kept.write({ theme: "dark", ai: { apiKey: "" } });
    expect(await kept.read()).toEqual({ theme: "dark", ai: { apiKey: "" } });
  });

  it("keeps what it cannot open, through every change, until it can", async () => {
    const { start } = system();
    await new KeptFile(file, { keychain: start() }).write({ ...config, list: [{ id: "a", savedPassword: "pw" }, { id: "b" }] });
    const denied = new KeptFile<typeof config & { list: object[] }>(file, { keychain: noKeychain });
    const seen = (await denied.read())!;
    expect(JSON.stringify(seen)).not.toMatch(/sealed|sk-one/);
    await denied.write({ ...seen, theme: "light", list: [{ id: "b" }, { id: "a", name: "new name" }] });
    expect(await new KeptFile(file, { keychain: start() }).read()).toEqual({
      ...config,
      theme: "light",
      list: [{ id: "b" }, { id: "a", name: "new name", savedPassword: "pw" }],
    });
  });

  it("takes a new key in place of one that is lost for good", async () => {
    const { start, lose } = system();
    await new KeptFile(file, { keychain: start() }).write(config);
    lose();
    const kept = new KeptFile<{ ai: { apiKey?: string } }>(file, { keychain: start() });
    expect((await kept.read())!.ai.apiKey).toBeUndefined();
    await kept.write({ ai: { apiKey: "sk-two" } });
    expect((await kept.read())!.ai.apiKey).toBe("sk-two");
    expect(onDisk()).not.toContain("sk-two");
  });

  it("without a keychain keeps the file readable, and seals it as soon as there is one", async () => {
    const { start } = system();
    await new KeptFile(file, { keychain: noKeychain }).write(config);
    expect(onDisk()).toContain("sk-one");
    expect(await new KeptFile(file, { keychain: start() }).read()).toEqual(config);
    expect(onDisk()).not.toContain("sk-one");
  });

  it("changes one thing at a time, and shows it before it is on the disk", async () => {
    const { start } = system();
    const kept = new KeptFile<number[]>(file, { keychain: start() });
    const saves = [1, 2, 3].map((n) => kept.update((list = []) => [...list, n]));
    await kept.read();
    expect(kept.peek()).toEqual([1, 2, 3]);
    await Promise.all(saves);
    expect(JSON.parse(onDisk())).toEqual([1, 2, 3]);
    expect(kept.peek()).toEqual([1, 2, 3]);
  });

  it("sees what another process wrote", async () => {
    const { start } = system();
    const keychain = start();
    const ours = new KeptFile<object>(file, { keychain });
    const theirs = new KeptFile<object>(file, { keychain });
    await ours.write({ n: 1 });
    expect(await theirs.read()).toEqual({ n: 1 });
    await theirs.write({ n: 22 });
    expect(await ours.read()).toEqual({ n: 22 });
  });
});

describe("what a page keeps between two starts", () => {
  const talk = (text: string) => ({ agentThread: [{ step: "done", output: text }] });
  const open = (keychain = noKeychain) => new SessionsFile(file, { keychain });

  it("replaces parts by name and conversations by session", async () => {
    const kept = open();
    await kept.write({ _layout: { tabs: ["a"] }, _agent: { a: talk("one"), b: talk("two") } });
    await kept.write({ _agentPatch: { b: null, c: talk("three") } });
    await kept.write({ _layout: { tabs: ["a", "c"] }, other: 1 });
    const now = { _layout: { tabs: ["a", "c"] }, other: 1, _agent: { a: talk("one"), c: talk("three") } };
    expect(await kept.read()).toEqual(now);
    expect(JSON.parse(onDisk())).toEqual(now);
    expect(onDisk()).not.toContain("\n");
    await kept.write({ _agent: { d: talk("four") } });
    expect((await kept.read())!._agent).toEqual({ d: talk("four") });
  });

  it("takes a patch before there is anything, and never stores it as such", async () => {
    const kept = open();
    expect(await kept.read()).toBeNull();
    await kept.write({ _agentPatch: { a: talk("one"), gone: null } });
    expect(JSON.parse(onDisk())).toEqual({ _agent: { a: talk("one") } });
  });

  it("answers with what is not on the disk yet", async () => {
    const kept = open();
    const saved = kept.write({ _agentPatch: { a: talk("one") } });
    expect(await kept.read()).toEqual({ _agent: { a: talk("one") } });
    expect(await saved).toBe(true);
  });

  it("does not write when nothing has changed", async () => {
    const kept = open();
    await kept.write({ _layout: { tabs: [] }, _agent: { a: talk("one") } });
    const before = fs.statSync(file).ino;
    expect(await kept.write({ _layout: { tabs: [] }, _agentPatch: { a: talk("one") } })).toBe(true);
    expect(fs.statSync(file).ino).toBe(before);
  });

  it("leaves the parts of an older version alone", async () => {
    fs.writeFileSync(file, JSON.stringify({ "id-1": talk("old") }, null, 2));
    const kept = open();
    expect(await kept.read()).toEqual({ "id-1": talk("old") });
    await kept.write({ _layout: null });
    expect(JSON.parse(onDisk())).toEqual({ "id-1": talk("old"), _layout: null });
  });

  it("seals the keys in an old layout, and removes the copies a crash left", async () => {
    const { start } = system();
    const _layout = { sessionConfigs: { a: { apiKey: "sk-one" } } };
    fs.writeFileSync(file, JSON.stringify({ _layout }, null, 2));
    fs.writeFileSync(`${file}.tmp`, "sk-one");
    fs.utimesSync(`${file}.tmp`, 1, 1);
    expect(await open(start()).read()).toEqual({ _layout });
    expect(onDisk()).not.toContain("sk-one");
    expect(await open(start()).read()).toEqual({ _layout });
    expect(names()).toEqual(["tron.json"]);
  });

  it("drops conversations a month after their session was closed", async () => {
    const days = (n: number) => Date.now() - n * 86_400_000;
    const _agent = { open: talk("1"), fresh: talk("2"), old: talk("3") };
    fs.writeFileSync(file, JSON.stringify({ _layout: { tabs: ["open"] }, _agent, _closed: { open: days(90), old: days(31) } }));
    const kept = open();
    expect((await kept.read())!._agent).toEqual({ open: talk("1"), fresh: talk("2") });
    await kept.write({ _agentPatch: { fresh: talk("22") } });
    expect(JSON.parse(onDisk())).toEqual({ _layout: { tabs: ["open"] }, _agent: { open: talk("1"), fresh: talk("22") } });
  });

  it("gets the last write to the disk when the process ends", () => {
    const script = `
      const { SessionsFile } = require(${JSON.stringify(path.join(shared, "stores.cjs"))});
      const { Vault } = require(${JSON.stringify(path.join(shared, "secrets.cjs"))});
      const kept = new SessionsFile(process.argv[1], { keychain: async () => new Vault(null) });
      kept.write({ _agent: { a: { n: 1, more: "x".repeat(2e6) } } });
      setTimeout(() => {
        kept.write({ _agentPatch: { a: { n: 2, more: "x".repeat(2e6) } } });
        setImmediate(() => {
          kept.write({ _agentPatch: { a: { n: 3 } } });
          kept.write({ _layout: { last: true } });
          Promise.resolve().then(() => 0).then(() => 0).then(() => 0).then(() => 0).then(() => process.exit());
        });
      }, 1);`;
    execFileSync(process.execPath, ["-e", script, file]);
    expect(JSON.parse(onDisk())).toEqual({ _agent: { a: { n: 3 } }, _layout: { last: true } });
    expect(names()).toEqual(["tron.json"]);
  });

  it("writes at once when somebody cannot wait, and after the end was announced", () => {
    const script = `
      const { finishWriting } = require(${JSON.stringify(path.join(shared, "files.cjs"))});
      const { SessionsFile } = require(${JSON.stringify(path.join(shared, "stores.cjs"))});
      const fs = require("node:fs");
      const kept = new SessionsFile(process.argv[1], {});
      const seen = [];
      kept.writeSync({ _layout: 1 });
      seen.push(fs.readFileSync(process.argv[1], "utf8"));
      finishWriting();
      kept.write({ _layout: 2 });
      process.nextTick(() => setImmediate(() => {
        seen.push(fs.readFileSync(process.argv[1], "utf8"));
        console.log(JSON.stringify(seen));
        process.kill(process.pid, "SIGKILL");
      }));`;
    let said = "";
    try {
      execFileSync(process.execPath, ["-e", script, file]);
    } catch (error) {
      said = String((error as { stdout: Buffer }).stdout);
    }
    expect(JSON.parse(said)).toEqual(['{"_layout":1}', '{"_layout":2}']);
  });
});

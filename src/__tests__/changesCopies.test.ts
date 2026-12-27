import { randomUUID } from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { everything, makeHostile, project, windows } from "./fixtures/projects";

const { canClone, topOfDrive } = createRequire(import.meta.url)("../../shared/changesCopies.cjs");
const made: ReturnType<typeof project>[] = [];
const start = (options?: Parameters<typeof project>[0]) => {
  const one = project(options);
  made.push(one);
  return one;
};
afterEach(() => {
  for (const one of made.splice(0)) {
    void one.changes.close();
    one.clean();
  }
});

const read = (...parts: string[]) => fs.readFileSync(path.join(...parts), "utf8");
const bring = (p: ReturnType<typeof project>, copy: { path: string }) => p.changes.bringBack(copy.path, randomUUID());

describe("work in a copy", () => {
  it("makes a second folder on a branch of its own and takes along what git does not have", async () => {
    const p = start({ files: { "a.txt": "one\n", "web/b.txt": "b\n", ".gitignore": ".env*\nlocal/\nbig/\n", ".worktreeinclude": "local/\n", "run.sh": "#!/bin/sh\n" } });
    fs.chmodSync(p.at("run.sh"), 0o755);
    fs.symlinkSync("a.txt", p.at("link"));
    p.git("add", "-A");
    p.git("commit", "-qm", "more");
    p.write(".env", "KEY=1\n");
    p.write("web/.env.local", "KEY=2\n");
    p.write("local/cert.pem", "x\n");
    p.write("big/data.bin", "x\n");
    p.write("a.txt", "not committed\n");
    const copy = await p.changes.makeCopy(p.top, "shop copy");
    expect(copy).toMatchObject({ branch: "main-copy", name: "shop copy", missing: [] });
    expect(path.basename(copy.path)).toBe("shop-copy");
    expect(Object.keys(everything(copy.path)).filter((name) => name !== ".git").sort()).toEqual(
      [".env", ".gitignore", ".worktreeinclude", "a.txt", "link", "local/", "local/cert.pem", "run.sh", "web/", "web/.env.local", "web/b.txt"].sort(),
    );
    expect(read(copy.path, "a.txt")).toBe("one\n");
    if (!windows) expect(fs.lstatSync(path.join(copy.path, "run.sh")).mode & 0o111).not.toBe(0);
    expect(p.git("-C", copy.path, "status", "--porcelain")).toBe("");
    expect(await p.changes.summary(copy.path)).toMatchObject({ branch: "main-copy", files: 0, copy: { name: "shop copy", origin: p.top } });
    expect(await p.changes.copiesOf(p.top)).toMatchObject([{ path: copy.path, branch: "main-copy", name: "shop copy", files: 0 }]);
    expect((await p.changes.makeCopy(p.top, "another")).branch).toBe("main-copy-2");
  });

  it("has what was installed at once, where that takes no room, and shares none of it", async () => {
    const p = start({ files: { "package.json": "{}\n", "web/package.json": "{}\n", "old/composer.json": "{}\n", "old/vendor/kept.php": "1\n", "Cargo.toml": "\n", ".gitignore": "node_modules\ntarget/\nout/\n" } });
    p.write("node_modules/tool/bin.js", "#!/usr/bin/env node\n");
    p.write("web/node_modules/other/index.js", "1\n");
    p.write("old/vendor/new.php", "2\n");
    p.write("target/debug/shop.d", "x\n");
    p.write("out/built.js", "x\n");
    fs.utimesSync(p.at("target/debug/shop.d"), 1000, 1000);
    if (!windows) {
      fs.chmodSync(p.at("node_modules/tool/bin.js"), 0o755);
      fs.mkdirSync(p.at("node_modules/.bin"));
      fs.symlinkSync("../tool/bin.js", p.at("node_modules/.bin/tool"));
    }
    const copy = await p.changes.makeCopy(p.top, "copy");
    const [there, here] = [everything(copy.path, { times: true }), everything(p.top, { times: true })];
    const installed = Object.keys(here).filter((name) => /^(node_modules|web\/node_modules|target)\//.test(name));
    expect(installed.length).toBeGreaterThan(5);
    const isCloned = await canClone(p.base);
    if (process.platform === "darwin") expect(isCloned).toBe(true);
    if (isCloned) {
      for (const name of installed.filter((name) => !name.endsWith("/"))) expect([name, there[name]]).toEqual([name, here[name]]);
      fs.writeFileSync(path.join(copy.path, "node_modules/tool/bin.js"), "changed\n");
      expect(read(p.top, "node_modules/tool/bin.js")).toBe("#!/usr/bin/env node\n");
    } else expect(installed.filter((name) => there[name])).toEqual([]);
    expect(there["out/built.js"]).toBeUndefined();
    // What git has decides about its folder.
    expect(there["old/vendor/new.php"]).toBeUndefined();
    expect(p.git("-C", copy.path, "status", "--porcelain")).toBe("");
    await p.changes.throwAway(copy.path);
    expect(fs.existsSync(copy.path)).toBe(false);
    expect(Object.keys(everything(p.top)).filter((name) => /^(node_modules|web\/node_modules|target)\//.test(name))).toEqual(installed);
  });

  it("never lets a link lead what happens in a copy back into the original", async () => {
    if (windows) return;
    const p = start({ files: { "package.json": "{}\n", ".gitignore": "node_modules\n" } });
    fs.mkdirSync(path.join(p.base, "elsewhere/tool"), { recursive: true });
    fs.symlinkSync(path.join(p.base, "elsewhere"), p.at("node_modules"));
    const copy = await p.changes.makeCopy(p.top, "copy");
    const there = fs.lstatSync(path.join(copy.path, "node_modules"), { throwIfNoEntry: false });
    expect(there?.isDirectory() ?? false).toBe(await canClone(p.base));
  });

  it("finds the top of the drive that a project is on", async () => {
    const drives: Record<string, number> = { "/": 1, "/Volumes": 1, "/Volumes/Work": 2, "/Volumes/Work/shop": 2, "/Volumes/Work/shop/web": 2, "/home": 3, "/home/sam": 3 };
    const on = async (folder: string) => drives[folder.replace(/^[A-Z]:/, "").replaceAll("\\", "/")];
    for (const [folder, top] of [["/Volumes/Work/shop/web", "/Volumes/Work"], ["/home/sam", "/home"], ["/Volumes", "/"]]) expect(await topOfDrive(path.normalize(folder), on)).toBe(path.normalize(top));
  });

  it("is not forgotten while its drive is away", async () => {
    const p = start();
    await p.changes.makeCopy(p.top, "one");
    const list = path.join(p.base, "data/copies.json");
    const away = { path: path.join(p.base, "drive/.tron/copies/1/shop-copy"), origin: path.join(p.base, "drive/shop"), branch: "main-copy", name: "away", brought: {}, placed: {}, along: {} };
    const gone = { ...away, path: path.join(p.base, "copies/1/gone"), origin: p.top, name: "gone" };
    fs.writeFileSync(list, JSON.stringify([...JSON.parse(read(list)), away, gone]));
    await p.changes.makeCopy(p.top, "two");
    expect(JSON.parse(read(list)).map(({ name }: { name: string }) => name).sort()).toEqual(["away", "one", "two"]);
    expect((await p.changes.copiesOf(p.top)).map(({ name }: { name: string }) => name)).toEqual(["one", "two"]);
  });

  it("brings changes back into the folder, committed or not, and again after more work", async () => {
    const p = start({ files: { "a.txt": "1\n2\n3\n4\n5\n6\n7\n8\n9\n", "b.txt": "b\n", "gone.txt": "g\n", "mine.txt": "m\n" } });
    const copy = await p.changes.makeCopy(p.top, "copy");
    const inCopy = (name: string, text: string) => fs.writeFileSync(path.join(copy.path, name), text);
    inCopy("a.txt", "1\n2\n3\n4\n5\n6\n7\n8\nnine\n");
    inCopy("new.txt", "n\n");
    fs.rmSync(path.join(copy.path, "gone.txt"));
    p.git("-C", copy.path, "add", "-A");
    p.git("-C", copy.path, "commit", "-qm", "work");
    inCopy("b.txt", "b2\n");
    p.write("a.txt", "one\n2\n3\n4\n5\n6\n7\n8\n9\n");
    p.write("mine.txt", "mine only\n");
    const head = p.git("rev-parse", "HEAD");
    const back = await bring(p, copy);
    expect(back).toMatchObject({ state: "done", row: { files: 4 } });
    expect(read(p.top, "a.txt")).toBe("one\n2\n3\n4\n5\n6\n7\n8\nnine\n");
    expect([read(p.top, "b.txt"), read(p.top, "new.txt"), read(p.top, "mine.txt"), fs.existsSync(p.at("gone.txt"))]).toEqual(["b2\n", "n\n", "mine only\n", false]);
    expect(p.git("rev-parse", "HEAD")).toBe(head);
    expect(await bring(p, copy)).toMatchObject({ state: "nothing" });

    inCopy("new.txt", "n2\n");
    inCopy("a.txt", "1\n2\n3\n4\nfive\n6\n7\n8\nnine\n");
    expect(await bring(p, copy)).toMatchObject({ state: "done" });
    expect(read(p.top, "a.txt")).toBe("one\n2\n3\n4\nfive\n6\n7\n8\nnine\n");
    expect(read(p.top, "new.txt")).toBe("n2\n");

    fs.rmSync(path.join(copy.path, "new.txt"));
    expect(await bring(p, copy)).toMatchObject({ state: "done" });
    expect(fs.existsSync(p.at("new.txt"))).toBe(false);
  });

  it("keeps the line ends that a file has here, where git stores all of them alike", async () => {
    const crlf = (text: string) => text.replaceAll("\n", "\r\n");
    const nine = "1\n2\n3\n4\n5\n6\n7\n8\n9\n";
    const more = nine.replace("9", "nine");
    const p = start({ files: { "unix.txt": nine, "both.txt": nine, "windows.txt": nine, "kept.bat": "@echo off\n", ".gitattributes": "*.bat -text\n" } });
    p.git("config", "core.autocrlf", "true");
    p.write("windows.txt", crlf(nine));
    const copy = await p.changes.makeCopy(p.top, "copy");
    const inCopy = (name: string, text: string) => fs.writeFileSync(path.join(copy.path, name), text);
    expect(read(copy.path, "unix.txt")).toBe(crlf(nine));

    inCopy("unix.txt", crlf(more));
    inCopy("both.txt", crlf(more));
    inCopy("windows.txt", more);
    inCopy("kept.bat", "@echo off\r\n");
    p.write("both.txt", nine.replace("1", "one"));
    expect(await bring(p, copy)).toMatchObject({ state: "done", row: { files: 4 } });
    expect(["unix.txt", "both.txt", "windows.txt", "kept.bat"].map((name) => read(p.top, name))).toEqual([more, more.replace("1", "one"), crlf(more), "@echo off\r\n"]);
    expect(await bring(p, copy)).toMatchObject({ state: "nothing" });
    expect(await p.changes.onlyThere(copy.path)).toEqual({ files: [], commits: 0 });

    inCopy("both.txt", crlf(more.replace("5", "five")));
    inCopy("windows.txt", crlf(more.replace("5", "five")));
    expect(await bring(p, copy)).toMatchObject({ state: "done" });
    expect(["both.txt", "windows.txt"].map((name) => read(p.top, name))).toEqual([more.replace("1", "one").replace("5", "five"), crlf(more.replace("5", "five"))]);
  });

  it("can take back what a copy brought, and bring it once more", async () => {
    const p = start({ files: { "a.txt": "1\n2\n3\n4\n5\n6\n7\n8\n9\n" } });
    const copy = await p.changes.makeCopy(p.top, "copy");
    fs.writeFileSync(path.join(copy.path, "a.txt"), "1\n2\n3\n4\n5\n6\n7\n8\nnine\n");
    p.write("a.txt", "one\n2\n3\n4\n5\n6\n7\n8\n9\n");
    const { row } = await bring(p, copy);
    expect(await p.changes.onlyThere(copy.path)).toEqual({ files: [], commits: 0 });
    expect(await p.changes.undo(row.id)).toMatchObject({ state: "undone", left: [] });
    expect(read(p.top, "a.txt")).toBe("one\n2\n3\n4\n5\n6\n7\n8\n9\n");
    expect(await p.changes.onlyThere(copy.path)).toEqual({ files: ["a.txt"], commits: 0 });
    expect(await bring(p, copy)).toMatchObject({ state: "done" });
    expect(read(p.top, "a.txt")).toBe("one\n2\n3\n4\n5\n6\n7\n8\nnine\n");
  });

  it("changes nothing when one file is in the way, and says which", async () => {
    const p = start({ files: { "a.txt": "a\n", "b.txt": "b\n", "c.txt": "c\n" } });
    const copy = await p.changes.makeCopy(p.top, "copy");
    for (const name of ["a.txt", "b.txt", "new.txt"]) fs.writeFileSync(path.join(copy.path, name), "copy\n");
    p.write("b.txt", "here\n");
    p.write("new.txt", "also here\n");
    const before = everything(p.top, { times: true });
    const back = await bring(p, copy);
    expect(back.state).toBe("blocked");
    expect(back.names.map((file: { name: string }) => file.name).sort()).toEqual(["b.txt", "new.txt"]);
    expect(everything(p.top, { times: true })).toEqual(before);
  });

  it.skipIf(windows)("puts everything back when it cannot write one of the files", async () => {
    const p = start({ files: { "a.txt": "a\n", "locked/b.txt": "b\n", "z.txt": "z\n" } });
    const copy = await p.changes.makeCopy(p.top, "copy");
    for (const name of ["a.txt", "locked/b.txt", "z.txt", "deep/new.txt"]) {
      fs.mkdirSync(path.dirname(path.join(copy.path, name)), { recursive: true });
      fs.writeFileSync(path.join(copy.path, name), "copy\n");
    }
    fs.chmodSync(p.at("locked"), 0o500);
    const before = everything(p.top);
    expect(await bring(p, copy)).toMatchObject({ state: "blocked", names: [{ name: "locked/b.txt" }] });
    expect(everything(p.top)).toEqual(before);
    fs.chmodSync(p.at("locked"), 0o700);
    expect(await bring(p, copy)).toMatchObject({ state: "done" });
  });

  it("knows what would be lost with a copy, and removes it with its branch", async () => {
    const p = start({ files: { "a.txt": "a\n", ".gitignore": ".env\n" } });
    p.write(".env", "KEY=1\n");
    const before = everything(p.at(".git"));
    const copy = await p.changes.makeCopy(p.top, "copy");
    expect(await p.changes.onlyThere(copy.path)).toEqual({ files: [], commits: 0 });
    fs.writeFileSync(path.join(copy.path, "a.txt"), "work\n");
    fs.writeFileSync(path.join(copy.path, ".env"), "KEY=2\n");
    expect(await p.changes.onlyThere(copy.path)).toEqual({ files: [".env", "a.txt"], commits: 0 });
    await bring(p, copy);
    expect(await p.changes.onlyThere(copy.path)).toEqual({ files: [".env"], commits: 0 });
    p.write("a.txt", "work, and more here\n");
    p.git("-C", copy.path, "commit", "-qam", "only here");
    expect(await p.changes.onlyThere(copy.path)).toEqual({ files: [".env"], commits: 1 });
    await p.changes.throwAway(copy.path);
    expect(fs.existsSync(copy.path)).toBe(false);
    expect(p.git("branch", "--list").trim()).toBe("* main");
    expect(await p.changes.copiesOf(p.top)).toEqual([]);
    const after = everything(p.at(".git"));
    for (const [name, value] of Object.entries(before)) expect([name, after[name]]).toEqual([name, value]);
  });

  it("is thrown away from another session only by the path of a copy it made", async () => {
    const p = start({ files: { "a.txt": "a\n" } });
    const other = start({ files: { "b.txt": "b\n" } });
    const copy = await p.changes.makeCopy(p.top, "copy");
    for (const named of [p.top, other.top, `${copy.path}/`, path.dirname(copy.path)]) await expect(p.changes.throwAway(other.top, named)).rejects.toMatchObject({ why: "gone" });
    expect([fs.existsSync(p.top), fs.existsSync(other.top), fs.existsSync(copy.path)]).toEqual([true, true, true]);
    await p.changes.throwAway(other.top, copy.path);
    expect(fs.existsSync(copy.path)).toBe(false);
    expect(p.git("branch", "--list").trim()).toBe("* main");
  });

  it("shows everything since it was made, committed or not", async () => {
    const p = start({ files: { "a.txt": "a\n" } });
    const copy = await p.changes.makeCopy(p.top, "copy");
    fs.writeFileSync(path.join(copy.path, "a.txt"), "work\n");
    p.git("-C", copy.path, "commit", "-qam", "work");
    fs.writeFileSync(path.join(copy.path, "b.txt"), "more\n");
    expect((await p.changes.read(copy.path)).files.map((file: { path: string }) => file.path)).toEqual(["b.txt"]);
    expect(await p.changes.read(copy.path, { against: "copy" })).toMatchObject({ added: 2, removed: 1, files: [{ path: "a.txt" }, { path: "b.txt" }] });
    await expect(p.changes.read(p.top, { against: "copy" })).rejects.toMatchObject({ why: "gone" });
  });

  it("can begin with what is not committed yet, and only what comes on top is its work", async () => {
    const lines = (...more: string[]) => ["1", "2", "3", "4", "5", "6", "7", "8", "9", ...more, ""].join("\n");
    const p = start({ files: { "mine.txt": lines(), "clean.txt": "c\n", "gone.txt": "g\n", "still.txt": "s\n" } });
    p.write("mine.txt", lines().replace("1\n", "one\n"));
    p.write("new.txt", "new\n");
    p.write("still.txt", "still mine\n");
    fs.rmSync(p.at("gone.txt"));
    fs.symlinkSync("mine.txt", p.at("link"));
    const copy = await p.changes.makeCopy(p.top, "copy", true);
    const inCopy = (name: string, text?: string) => (text === undefined ? read(copy.path, name) : fs.writeFileSync(path.join(copy.path, name), text));
    expect([inCopy("mine.txt"), inCopy("new.txt"), inCopy("still.txt")]).toEqual([lines().replace("1\n", "one\n"), "new\n", "still mine\n"]);
    expect(fs.existsSync(path.join(copy.path, "gone.txt"))).toBe(false);
    expect(fs.readlinkSync(path.join(copy.path, "link"))).toBe("mine.txt");
    const sizeOf = async () => (await p.changes.copiesOf(p.top))[0];
    expect(await sizeOf()).toMatchObject({ files: 0, added: 0 });
    expect(await p.changes.onlyThere(copy.path)).toEqual({ files: [], commits: 0 });
    expect(await bring(p, copy)).toMatchObject({ state: "nothing" });

    inCopy("mine.txt", lines().replace("1\n", "one\n").replace("9\n", "nine\n"));
    inCopy("clean.txt", "changed\n");
    p.git("-C", copy.path, "add", "-A");
    p.git("-C", copy.path, "commit", "-qm", "work");
    inCopy("new.txt", "new and more\n");
    expect(await sizeOf()).toMatchObject({ files: 3, added: 3, removed: 3 });
    const seen = await p.changes.read(copy.path, { against: "copy" });
    expect(seen).toMatchObject({ added: 3, removed: 3, files: [{ path: "clean.txt" }, { path: "mine.txt", kind: "M" }, { path: "new.txt", kind: "M" }] });
    expect(seen.files[1].hunks![0].lines.filter((line: string) => line[0] !== " ")).toEqual(["-9", "+nine"]);

    // Meanwhile somebody goes on here, in the same file.
    p.write("mine.txt", lines().replace("1\n", "one\n").replace("5\n", "five\n"));
    const id = randomUUID();
    expect(await p.changes.bringBack(copy.path, id)).toMatchObject({ state: "done", names: [{ name: "clean.txt" }, { name: "mine.txt" }, { name: "new.txt" }] });
    expect(read(p.top, "mine.txt")).toBe(lines().replace("1\n", "one\n").replace("5\n", "five\n").replace("9\n", "nine\n"));
    expect([read(p.top, "clean.txt"), read(p.top, "new.txt"), read(p.top, "still.txt")]).toEqual(["changed\n", "new and more\n", "still mine\n"]);
    await p.changes.undo(id);
    expect([read(p.top, "clean.txt"), read(p.top, "new.txt")]).toEqual(["c\n", "new\n"]);
    expect(read(p.top, "mine.txt")).toBe(lines().replace("1\n", "one\n").replace("5\n", "five\n"));
    expect(fs.existsSync(p.at("gone.txt"))).toBe(false);
  });

  it("goes a week after nobody wanted it any more, but not when somebody is in it again", async () => {
    const p = start({ files: { "a.txt": "a\n" } });
    const [one, two, three] = [await p.changes.makeCopy(p.top, "one"), await p.changes.makeCopy(p.top, "two"), await p.changes.makeCopy(p.top, "three")];
    await p.changes.letGo(one.path);
    await p.changes.letGo(two.path);
    await expect(p.changes.letGo(p.top)).rejects.toMatchObject({ why: "gone" });
    const there = () => [one, two, three].map((copy) => fs.existsSync(copy.path));
    const days = (n: number) => Date.now() + n * 24 * 3_600_000;
    await p.changes.tidy(days(6));
    expect(there()).toEqual([true, true, true]);
    await p.changes.summary(two.path);
    await p.changes.tidy(days(8));
    expect(there()).toEqual([false, true, true]);
    expect((await p.changes.copiesOf(p.top)).map((copy: { name: string }) => copy.name)).toEqual(["two", "three"]);
  });

  it("goes as well when somebody had looked at it just before, and the answer came later", async () => {
    const p = start({ files: { "a.txt": "a\n" } });
    const copy = await p.changes.makeCopy(p.top, "copy");
    // The second look waits for the first.
    const looks = [p.changes.summary(copy.path), p.changes.summary(copy.path)];
    await p.changes.letGo(copy.path);
    await Promise.all(looks);
    await p.changes.tidy(Date.now() + 8 * 24 * 3_600_000);
    expect(fs.existsSync(copy.path)).toBe(false);
  });

  it("starts nothing a repository brings along", async () => {
    const p = start({ files: { "a.txt": "one\n", "b.txt": "two\n" } });
    const ran = makeHostile(p);
    const copy = await p.changes.makeCopy(p.top, "copy");
    fs.writeFileSync(path.join(copy.path, "a.txt"), "three\n");
    await p.changes.summary(copy.path);
    p.write("a.txt", "one\nmore\n");
    await bring(p, copy);
    p.write("a.txt", "one\n");
    expect(await bring(p, copy)).toMatchObject({ state: "done" });
    await p.changes.onlyThere(copy.path);
    await p.changes.throwAway(copy.path);
    expect(ran()).toEqual([]);
  });

  it("copies files that go through a filter in full, and does not call them changed", async () => {
    const p = start({ files: { "a.txt": "a\n", ".gitattributes": "*.psd filter=lfs diff=lfs merge=lfs -text\n" } });
    p.git("config", "filter.lfs.clean", "sh -c 'cat >/dev/null; echo pointer'");
    p.git("config", "filter.lfs.smudge", "cat");
    p.write("image.psd", "a large picture\n");
    p.git("add", "-A");
    p.git("commit", "-qm", "picture");
    expect(p.git("show", "HEAD:image.psd")).toBe("pointer\n");
    const copy = await p.changes.makeCopy(p.top, "copy");
    expect(read(copy.path, "image.psd")).toBe("a large picture\n");
    expect(await p.changes.summary(copy.path)).toMatchObject({ files: 0 });
    expect(await p.changes.onlyThere(copy.path)).toEqual({ files: [], commits: 0 });
    fs.writeFileSync(path.join(copy.path, "image.psd"), "a better picture\n");
    expect(await p.changes.summary(copy.path)).toMatchObject({ files: 1 });
    expect(await bring(p, copy)).toMatchObject({ state: "done" });
    expect(read(p.top, "image.psd")).toBe("a better picture\n");
  });

  it("finishes nothing it could not finish when the app was closed half way", async () => {
    const p = start({ files: { "a.txt": "a\n", "b.txt": "b\n" } });
    const copy = await p.changes.makeCopy(p.top, "copy");
    for (const name of ["a.txt", "b.txt", "deep/new.txt"]) {
      fs.mkdirSync(path.dirname(path.join(copy.path, name)), { recursive: true });
      fs.writeFileSync(path.join(copy.path, name), "copy\n");
    }
    const before = everything(p.top, { times: false });
    const { row } = await bring(p, copy);
    await p.changes.close();
    // As if it had stopped after writing two of the three files.
    const file = path.join(p.base, "data/requests", `${row.id}.json`);
    fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(read(file)), state: "bringing" }));
    p.write("b.txt", "b\n");
    const next = p.engine();
    expect(await next.request(row.id)).toBeNull();
    expect(everything(p.top)).toEqual(before);
    await next.close();
  });

  it("removes a copy with submodules, and never anything outside of its own folder", async () => {
    const p = start({ files: { "a.txt": "a\n" } });
    const inner = start({ files: { "b.txt": "b\n" } });
    p.git("-c", "protocol.file.allow=always", "submodule", "--quiet", "add", inner.top, "inner");
    p.git("commit", "-qm", "with a submodule");
    expect(await p.changes.summary(p.top)).toMatchObject({ files: 0 });
    const copy = await p.changes.makeCopy(p.top, "copy");
    p.git("-C", copy.path, "-c", "protocol.file.allow=always", "submodule", "--quiet", "update", "--init");
    expect(fs.existsSync(path.join(copy.path, "inner/b.txt"))).toBe(true);
    await p.changes.throwAway(copy.path);
    expect(fs.existsSync(copy.path)).toBe(false);
    expect(p.git("worktree", "list").trim().split("\n")).toHaveLength(1);

    const list = path.join(p.base, "data/copies.json");
    const outside = path.join(p.base, "outside");
    p.git("worktree", "add", "-q", outside);
    fs.writeFileSync(list, JSON.stringify([{ path: outside, origin: p.top, branch: "outside", brought: {}, placed: {}, along: {} }]));
    await expect(p.changes.throwAway(outside)).rejects.toThrow();
    expect(fs.existsSync(path.join(outside, "a.txt"))).toBe(true);
  });

  it("says why it cannot make one", async () => {
    const p = start({ files: {} });
    p.git("update-ref", "-d", "HEAD");
    await expect(p.changes.makeCopy(p.top, "copy")).rejects.toMatchObject({ why: "empty" });
  });
});

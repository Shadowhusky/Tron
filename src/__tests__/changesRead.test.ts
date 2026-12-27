import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { farDisk } from "./fixtures/farAway";
import { everything, makeHostile, project, windows } from "./fixtures/projects";

const { FarChanges }: typeof import("../../shared/farChanges.cjs") = createRequire(import.meta.url)("../../shared/farChanges.cjs");

const made: (() => void)[] = [];
afterEach(() => made.splice(0).forEach((clean) => clean()));

type Read = { path: string; from?: string; kind: string; added: number; removed: number; binary?: boolean; hunks: { was: number; is: number; lines: string[] }[] | null };
const byName = (files: Read[]) => Object.fromEntries(files.map((file) => [file.path, file]));

const ODD = windows ? "--odd na'me" : "--odd\tna\"me";

describe.each(["here", "on a server"])("reading what changed %s", (where) => {
  const isFar = where !== "here";
  /** Both ways to look at a project have to see the same. */
  const start = (options?: Parameters<typeof project>[0]) => {
    const one = project(options);
    made.push(() => (void one.changes.close(), one.clean()));
    if (!isFar) return one;
    const { disk, close } = farDisk(one.home);
    made.push(close);
    return { ...one, changes: new FarChanges(disk) };
  };
  if (isFar && windows) return it.skip("no server runs Windows", () => {});

  it("shows every kind of change with its lines", async () => {
    const lines = Array.from({ length: 30 }, (_, i) => `line ${i}`).join("\n");
    const p = start({
      files: {
        "a.txt": "one\ntwo\nthree\n", "gone.txt": "bye\n", "src/move me.js": lines, "type.txt": "content\nof a file\n", "mode.sh": "#!/bin/sh\n",
        "数据/说明.md": "你好\n世界\n", "bin.dat": Buffer.from([0, 1, 2]), "crlf.txt": "a\r\nb\r\n", "nonl.txt": "x\ny", "empty.txt": "", "touched.txt": "same\n",
      },
    });
    p.write("a.txt", "one\n2\nthree\nfour\n");
    p.remove("gone.txt");
    fs.renameSync(p.at("src/move me.js"), p.at("src/moved.js"));
    p.remove("type.txt");
    fs.symlinkSync("a.txt", p.at("type.txt"));
    fs.chmodSync(p.at("mode.sh"), 0o755);
    p.write("数据/说明.md", "你好\n中国\n");
    p.write("bin.dat", Buffer.from([0, 9, 2]));
    p.write("crlf.txt", "a\r\nc\r\n");
    p.write("nonl.txt", "x\nz");
    p.write("empty.txt", "now\n");
    p.write("新 文件.txt", "brand\nnew\n");
    p.write(ODD, "dash\n");
    p.write("long.txt", `${"x".repeat(5000)}\n`);
    fs.utimesSync(p.at("touched.txt"), 1, 1);

    const { files, added, removed } = await p.changes.read(p.top);
    const seen = byName(files);
    expect(Object.keys(seen).sort()).toEqual(
      [ODD, "a.txt", "bin.dat", "crlf.txt", "empty.txt", "gone.txt", "long.txt", ...(windows ? [] : ["mode.sh"]), "nonl.txt", "src/moved.js", "type.txt", "数据/说明.md", "新 文件.txt"].sort(),
    );
    expect(seen["a.txt"]).toMatchObject({ kind: "M", added: 2, removed: 1, hunks: [{ was: 1, is: 1, lines: [" one", "-two", "+2", " three", "+four"] }] });
    expect(seen["gone.txt"]).toMatchObject({ kind: "D", removed: 1 });
    expect(seen["src/moved.js"]).toMatchObject({ kind: "R", from: "src/move me.js", added: 0, removed: 0, hunks: [] });
    expect(seen["type.txt"]).toMatchObject({ kind: "T", hunks: [{ lines: ["-content", "-of a file"] }, { lines: ["+a.txt", "\\"] }] });
    if (!windows) expect(seen["mode.sh"]).toMatchObject({ modes: ["100644", "100755"], added: 0, removed: 0 });
    expect(seen["数据/说明.md"].hunks![0].lines).toEqual([" 你好", "-世界", "+中国"]);
    expect(seen["bin.dat"].binary).toBe(true);
    expect(seen["crlf.txt"].hunks![0].lines).toEqual([" a", "-b", "+c"]);
    expect(seen["nonl.txt"].hunks![0].lines).toEqual([" x", "-y", "\\", "+z", "\\"]);
    expect(seen[ODD]).toMatchObject({ kind: "A", added: 1, hunks: [{ lines: ["+dash"] }] });
    expect(seen["long.txt"].hunks![0].lines[0]).toHaveLength(1002);
    expect(await p.changes.summary(p.top)).toEqual({ top: p.top, branch: "main", files: files.length, added, removed });
    expect(await p.changes.lines(p.top, { path: "a.txt", start: 2, count: 2 })).toEqual(["2", "three"]);
    expect(await p.changes.lines(path.join(p.top, "src"), { path: "a.txt", start: 4, count: 9 })).toEqual(["four", ""]);
  });

  it("reads conflicts, a repository without a commit, other work folders and every kind of store", async () => {
    const p = start();
    p.git("checkout", "-qb", "other");
    p.write("a.txt", "one\ntheirs\nthree\n");
    p.git("commit", "-qam", "theirs");
    p.git("checkout", "-q", "main");
    p.write("a.txt", "one\nours\nthree\n");
    p.git("commit", "-qam", "ours");
    expect(() => p.git("merge", "-q", "other")).toThrow();
    const conflict = (await p.changes.read(p.top)).files;
    expect(conflict).toHaveLength(1);
    expect(conflict[0].hunks[0].lines).toContain("+=======");
    p.git("merge", "--abort");

    const tree = path.join(p.base, "second");
    p.git("worktree", "add", "-q", tree, "other");
    fs.appendFileSync(path.join(tree, "a.txt"), "four\n");
    expect(await p.changes.summary(tree)).toMatchObject({ top: tree, branch: "other", files: 1, added: 1 });
    expect(await p.changes.summary(p.top)).toMatchObject({ files: 0 });

    p.git("update-index", "--split-index");
    p.write("a.txt", "new\n");
    expect(await p.changes.summary(p.top)).toMatchObject({ files: 1, added: 1, removed: 3 });

    for (const format of ["sha1", "sha256"]) {
      const bare = start({ files: {}, format });
      bare.git("update-ref", "-d", "HEAD");
      bare.write("first.txt", "hello\n");
      expect(await bare.changes.summary(bare.top)).toMatchObject({ branch: "main", files: 1, added: 1 });
      expect((await bare.changes.read(bare.top)).files[0]).toMatchObject({ path: "first.txt", kind: "A" });
      bare.git("add", "-A");
      bare.git("commit", "-qm", "one");
      bare.write("first.txt", "bye\n");
      expect(await bare.changes.summary(bare.top)).toMatchObject({ files: 1, added: 1, removed: 1 });
    }
  });

  it("compares with the main branch where this work left it", async () => {
    const p = start();
    expect((await p.changes.read(p.top)).main).toBeUndefined();
    p.git("checkout", "-qb", "fix/total");
    p.write("b.txt", "committed\n");
    p.git("add", "-A");
    p.git("commit", "-qm", "on the branch");
    p.git("checkout", "-q", "main");
    p.write("later.txt", "not ours\n");
    p.git("add", "-A");
    p.git("commit", "-qm", "later on main");
    p.git("checkout", "-q", "fix/total");
    p.write("c.txt", "loose\n");
    const read = await p.changes.read(p.top, { against: "main" });
    expect(read.main).toBe("main");
    expect(read.files.map((file: Read) => file.path)).toEqual(["b.txt", "c.txt"]);
    expect((await p.changes.read(p.top)).files.map((file: Read) => file.path)).toEqual(["c.txt"]);
  });

  it("leaves out what is ignored, other repositories and package folders", async () => {
    const p = start({ files: { ".gitignore": "dist/\n*.log\n", "a.txt": "a\n" } });
    fs.mkdirSync(path.join(p.home, ".config/git"), { recursive: true });
    fs.writeFileSync(path.join(p.home, ".config/git/ignore"), "*.mine\n");
    for (const name of ["dist/x.js", "y.log", "node_modules/z/index.js", "own.mine", ".DS_Store"]) p.write(name, "x\n");
    p.write("inner/b.txt", "x\n");
    execFileSync("git", ["init", "-q"], { cwd: p.at("inner"), env: p.env });
    expect(await p.changes.summary(p.top)).toMatchObject({ files: 0 });
  });

  it("leaves alone what git only keeps a note about, until somebody changes it", async () => {
    const p = start();
    // As Git LFS does it: the note is in the repository, and the real file in the folder.
    p.git("config", "filter.big.clean", "sh -c 'cat >/dev/null; echo a note'");
    p.write(".gitattributes", "*.psd filter=big -text\n");
    p.write("logo.psd", "the real picture\n");
    p.git("add", "-A");
    p.git("commit", "-qm", "a picture");
    expect(await p.changes.summary(p.top)).toMatchObject({ files: 0 });
    p.write("logo.psd", "another picture, which is longer\n");
    p.write("a.txt", "one\n");
    expect((await p.changes.read(p.top)).files).toMatchObject([{ path: "a.txt", removed: 2 }, { path: "logo.psd", kind: "M" }]);
  });

  it("gives names and numbers of a very large change, and its lines one file at a time", async () => {
    const p = start({ files: { "small.txt": "a\n" } });
    p.write("huge.txt", Array.from({ length: 40_000 }, (_, i) => `row ${i}`).join("\n"));
    p.write("small.txt", "b\n");
    const seen = byName((await p.changes.read(p.top)).files);
    expect(seen["huge.txt"]).toMatchObject({ added: 40_000, hunks: null });
    expect(seen["small.txt"].hunks).toHaveLength(1);
    const [huge] = (await p.changes.read(p.top, { names: ["huge.txt"] })).files;
    expect(huge.hunks[0].lines).toHaveLength(40_001);
  });

  it("says nothing outside of a repository, and never looks into the whole home folder", async () => {
    const p = start({ repository: false });
    expect(await p.changes.summary(p.top)).toBeNull();
    expect(await p.changes.summary(path.join(p.base, "missing"))).toBeNull();
    const shop = start();
    expect(await shop.changes.summary(shop.at("deleted"))).toBeNull();
    fs.mkdirSync(path.join(p.home, ".git"));
    fs.writeFileSync(path.join(p.home, ".git/HEAD"), "ref: refs/heads/dots\n");
    expect(await p.changes.summary(p.home)).toMatchObject({ branch: "dots", unread: true });
    await expect(p.changes.read(p.home)).rejects.toThrow();
    if (!isFar) expect(await p.changes.begin("00000000-0000-4000-8000-000000000000", p.home)).toBe(false);
  });

  it("starts nothing a repository brings along and leaves its .git exactly as it was", async () => {
    const p = start({ files: { "a.txt": "one\n", "b.txt": "two\n" } });
    const ran = makeHostile(p);
    p.write("a.txt", "changed\n");
    p.write("new.txt", "new\n");
    fs.utimesSync(p.at("b.txt"), 1, 1);
    const before = everything(p.at(".git"), { times: true });
    expect((await p.changes.read(p.top)).files.map((file: Read) => file.path)).toEqual([".gitattributes", "a.txt", "new.txt"]);
    await p.changes.summary(p.top);
    await p.changes.read(p.top, { against: "main" }).catch(() => {});
    expect(ran()).toEqual([]);
    expect(everything(p.at(".git"), { times: true })).toEqual(before);
    // The same question asked by plain git does start them.
    expect(() => p.git("diff")).toThrow();
    p.git("config", "--unset", "filter.evil.process");
    p.git("diff");
    expect(ran()).toEqual(expect.arrayContaining(["clean", "command", "fsmonitor", "process"]));
  });
});

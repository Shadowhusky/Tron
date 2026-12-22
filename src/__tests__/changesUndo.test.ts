import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { everything, makeHostile, project, windows } from "./fixtures/projects";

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

/** The files of a project without its repository. */
const filesOf = (folder: string) => Object.fromEntries(Object.entries(everything(folder)).filter(([name]) => !name.startsWith(".git/")));

async function request(p: ReturnType<typeof project>, work: () => void | Promise<void>, changes = p.changes) {
  const id = randomUUID();
  expect(await changes.begin(id, p.top)).toBe(true);
  await work();
  await changes.step(id);
  return { id, row: await changes.end(id) };
}

describe("taking a request back", () => {
  it("puts everything back as it was, brings it all again, and never writes to the project's .git", async () => {
    const p = start({
      files: {
        "a.txt": "one\ntwo\n", "gone/deep/x.txt": "bye\n", "old name.js": "1\n2\n3\n4\n5\n", "run.sh": "#!/bin/sh\n", "crlf.txt": "a\r\nb\r\n", "empty.txt": "",
        "数据/说明.md": "你好", "link-to-be": "a file\n", ".gitignore": "dist/\n", "dirty.txt": "committed\n", "untouched.txt": "same\n",
      },
    });
    fs.symlinkSync("a.txt", p.at("link"));
    p.git("add", "-A");
    p.git("commit", "-qm", "link");
    p.write("dirty.txt", "edited by hand\n");
    p.write("untracked.txt", "also by hand\n");
    p.write("dist/out.js", "built\n");
    fs.mkdirSync(p.at("old folder"));
    const before = filesOf(p.top);
    const git = everything(p.at(".git"), { times: true });

    const { id, row } = await request(p, () => {
      p.write("a.txt", "one\n2\nthree\n");
      p.remove("gone");
      fs.renameSync(p.at("old name.js"), p.at("new name.js"));
      fs.chmodSync(p.at("run.sh"), 0o755);
      p.write("crlf.txt", "a\r\nc\r\n");
      p.write("empty.txt", "x");
      p.write("数据/说明.md", "再见");
      p.remove("link-to-be");
      fs.symlinkSync("nowhere", p.at("link-to-be"));
      p.remove("link");
      fs.symlinkSync("run.sh", p.at("link"));
      p.write("dirty.txt", "edited by the agent\n");
      p.remove("untracked.txt");
      p.write("made/by/agent.txt", "");
      p.write("old folder/new.txt", "new\n");
      p.write("dist/out.js", "built again\n");
    });
    const after = filesOf(p.top);
    const all = windows ? 12 : 13;
    expect(row).toMatchObject({ id, state: "done", files: all, left: [] });

    expect(await p.changes.undo(id)).toMatchObject({ state: "undone", back: all, left: [] });
    expect(filesOf(p.top)).toEqual({ ...before, "dist/out.js": after["dist/out.js"] });
    expect(await p.changes.redo(id)).toMatchObject({ state: "done", left: [] });
    expect(filesOf(p.top)).toEqual(after);
    expect(everything(p.at(".git"), { times: true })).toEqual(git);
  });

  it("says nothing about a request that only looked", async () => {
    const p = start();
    const { id, row } = await request(p, () => fs.utimesSync(p.at("a.txt"), 1, 1));
    expect(row).toBeNull();
    expect(await p.changes.request(id)).toBeNull();
  });

  it("leaves a file alone that was edited since, and names it", async () => {
    const p = start({ files: { "a.txt": "a\n", "b.txt": "b\n", "gone.txt": "g\n" } });
    const { id } = await request(p, () => {
      p.write("a.txt", "a2\n");
      p.write("b.txt", "b2\n");
      p.write("new.txt", "n\n");
      p.remove("gone.txt");
    });
    p.write("a.txt", "a2\nand more by hand\n");
    p.write("new.txt", "kept\n");
    p.write("gone.txt", "somebody made it again\n");
    const row = await p.changes.undo(id);
    expect(row).toMatchObject({ state: "undone", back: 1 });
    expect(row.left.map((file: { name: string; why: string }) => [file.name, file.why]).sort()).toEqual([["a.txt", "edited"], ["gone.txt", "edited"], ["new.txt", "edited"]]);
    expect(fs.readFileSync(p.at("a.txt"), "utf8")).toBe("a2\nand more by hand\n");
    expect(fs.readFileSync(p.at("b.txt"), "utf8")).toBe("b\n");
    expect(fs.readFileSync(p.at("new.txt"), "utf8")).toBe("kept\n");
    p.write("b.txt", "after the undo\n");
    expect(await p.changes.redo(id)).toMatchObject({ state: "undone", left: [{ name: "b.txt", why: "edited" }] });
    p.write("b.txt", "b\n");
    expect(await p.changes.redo(id)).toMatchObject({ state: "done", left: [] });
    expect(fs.readFileSync(p.at("b.txt"), "utf8")).toBe("b2\n");
  });

  it("takes back what git commands of the request did to the files, and leaves commits alone", async () => {
    const p = start({ files: { "a.txt": "1\n", "b.txt": "1\n" } });
    p.git("checkout", "-qb", "other");
    p.write("b.txt", "2\n");
    p.git("commit", "-qam", "two");
    p.git("checkout", "-q", "main");
    const { id, row } = await request(p, () => {
      p.git("merge", "-q", "other");
      p.write("a.txt", "3\n");
      p.git("commit", "-qam", "three");
    });
    expect(row.files).toBe(2);
    const head = p.git("rev-parse", "HEAD");
    await p.changes.undo(id);
    expect([fs.readFileSync(p.at("a.txt"), "utf8"), fs.readFileSync(p.at("b.txt"), "utf8")]).toEqual(["1\n", "1\n"]);
    expect(p.git("rev-parse", "HEAD")).toBe(head);
  });

  it("does not take files for new that were only hidden before", async () => {
    const p = start({ files: { ".gitignore": "*.log\n", "a.txt": "a\n" } });
    p.write("old.log", "precious\n");
    const { id } = await request(p, () => {
      p.write(".gitignore", "tmp/\n");
      p.write("tmp/build.txt", "x\n");
      p.write("made.log", "x\n");
    });
    expect((await p.changes.read(p.top, { against: "request", id })).files.map((file: { path: string }) => file.path)).toEqual([".gitignore", "made.log"]);
    await p.changes.undo(id);
    expect(fs.readFileSync(p.at("old.log"), "utf8")).toBe("precious\n");
    expect(fs.existsSync(p.at("made.log"))).toBe(false);
  });

  it("handles files that become folders, folders that become files or links, and names that only change their case", async () => {
    const p = start({ files: { "file": "f\n", "folder/a.txt": "a\n", "linked/b.txt": "b\n", "Readme.md": "r\n", "Lib/c.txt": "c\n" } });
    const outside = path.join(p.base, "outside");
    fs.mkdirSync(outside);
    fs.writeFileSync(path.join(outside, "b.txt"), "not ours\n");
    const before = filesOf(p.top);
    const { id } = await request(p, () => {
      p.remove("file");
      p.write("file/inside.txt", "x\n");
      p.remove("folder");
      p.write("folder", "x\n");
      p.remove("linked");
      fs.symlinkSync(outside, p.at("linked"));
      p.git("mv", "-f", "Readme.md", "README.md");
      p.write("README.md", "r2\n");
      p.git("mv", "Lib", "tmp");
      p.git("mv", "tmp", "lib");
    });
    expect(await p.changes.undo(id)).toMatchObject({ state: "undone", left: [] });
    const lower = (files: Record<string, string>) => Object.fromEntries(Object.entries(files).map(([name, value]) => [name.toLowerCase(), value]).sort());
    expect(lower(filesOf(p.top))).toEqual(lower(before));
    expect(fs.readFileSync(path.join(outside, "b.txt"), "utf8")).toBe("not ours\n");
    expect(await p.changes.redo(id)).toMatchObject({ state: "done", left: [] });
    expect(fs.readlinkSync(p.at("linked"))).toBe(outside);
    expect(fs.readFileSync(p.at("lib/c.txt"), "utf8")).toBe("c\n");
  });

  it("names a repository that a request made inside the folder", async () => {
    const p = start();
    const { row } = await request(p, () => {
      p.write("inner/x.txt", "x\n");
      p.git("init", "-q", "inner");
    });
    expect(row).toMatchObject({ files: 0, left: [{ name: "inner/", why: "repository" }] });
  });

  it("goes on without undo when a folder takes too long, and knows it the next time", async () => {
    const p = start();
    for (let i = 0; i < 400; i++) p.write(`new/${i}.txt`, `${i}\n`);
    const hasty = p.engine({ patience: 0 });
    expect(await hasty.begin(randomUUID(), p.top)).toBe(false);
    // It goes on by itself, so that the files are known the next time.
    await vi.waitUntil(() => !hasty.isBusy, { timeout: 30_000 });
    await hasty.close();
    expect(await request(p, () => p.write("new/1.txt", "changed\n"))).toMatchObject({ row: { files: 1 } });
  });

  it("does not follow a link out of the folder", async () => {
    const p = start({ files: { "dir/a.txt": "a\n" } });
    const { id } = await request(p, () => p.write("dir/a.txt", "b\n"));
    const outside = path.join(p.base, "outside");
    fs.mkdirSync(outside);
    fs.writeFileSync(path.join(outside, "a.txt"), "b\n");
    p.remove("dir");
    fs.symlinkSync(outside, p.at("dir"));
    expect(await p.changes.undo(id)).toMatchObject({ left: [{ name: "dir/a.txt", why: "edited" }] });
    expect(fs.readFileSync(path.join(outside, "a.txt"), "utf8")).toBe("b\n");
  });

  it.skipIf(windows)("says exactly what it did when it fails half way, and goes on when asked again", async () => {
    const p = start({ files: { "a.txt": "a\n", "locked/b.txt": "b\n", "z.txt": "z\n" } });
    const { id } = await request(p, () => {
      for (const name of ["a.txt", "locked/b.txt", "z.txt"]) p.write(name, "changed\n");
    });
    fs.chmodSync(p.at("locked"), 0o500);
    expect(await p.changes.undo(id)).toMatchObject({ state: "undone", back: 2, left: [{ name: "locked/b.txt", why: "failed" }] });
    expect(fs.readdirSync(p.at("locked"))).toEqual(["b.txt"]);
    fs.chmodSync(p.at("locked"), 0o700);
    expect(await p.changes.undo(id)).toMatchObject({ state: "undone", back: 3, left: [] });
    expect(fs.readFileSync(p.at("locked/b.txt"), "utf8")).toBe("b\n");
  });

  it("works in a small folder without a repository, and says no to a large one", async () => {
    const p = start({ repository: false, files: { "a.txt": "a\n" } });
    const { id } = await request(p, () => {
      p.write("a.txt", "b\n");
      p.write("c.txt", "c\n");
    });
    await p.changes.undo(id);
    expect(filesOf(p.top)).toMatchObject({ "a.txt": expect.any(String) });
    expect(fs.existsSync(p.at("c.txt"))).toBe(false);

    for (let i = 0; i < 30; i++) p.write(`many/${i}.txt`, "x");
    const small = p.engine({ limits: { files: 20 } });
    expect(await small.begin(randomUUID(), p.top)).toBe(false);
    const light = p.engine({ limits: { bytes: 10 } });
    expect(await light.begin(randomUUID(), p.top)).toBe(false);
  });

  it("starts nothing a repository brings along", async () => {
    const p = start({ files: { "a.txt": "one\n", "b.txt": "two\n" } });
    const ran = makeHostile(p);
    const git = everything(p.at(".git"), { times: true });
    const { id, row } = await request(p, () => {
      p.write("a.txt", "changed\n");
      p.remove("b.txt");
      p.write("c.txt", "new\n");
    });
    expect(row.files).toBe(3);
    await p.changes.undo(id);
    await p.changes.redo(id);
    expect(ran()).toEqual([]);
    expect(everything(p.at(".git"), { times: true })).toEqual(git);
  });
});

describe("requests side by side", () => {
  it("gives each its own files, and names what both or nobody can claim", async () => {
    const p = start({ files: { "a.txt": "a\n", "b.txt": "b\n", "both.txt": "x\n", "hand.txt": "h\n" } });
    const [one, two] = [randomUUID(), randomUUID()];
    await p.changes.begin(one, p.top);
    p.write("a.txt", "one\n");
    await p.changes.step(one);
    await p.changes.begin(two, p.top);
    await p.changes.start(one);
    p.write("both.txt", "one\n");
    await p.changes.step(one);
    await p.changes.start(two);
    p.write("b.txt", "two\n");
    p.write("both.txt", "two\n");
    await p.changes.step(two);
    p.write("hand.txt", "while nobody worked\n");
    await Promise.all([p.changes.start(one), p.changes.start(two)]);
    p.write("said.txt", "by one\n");
    p.write("unsaid.txt", "by whom\n");
    // The agent may know the folder by another way than the real one.
    fs.symlinkSync(p.top, path.join(p.base, "way"), "junction");
    await p.changes.step(one, [path.join(p.base, "way", "said.txt")]);
    await p.changes.step(two);
    const rows = [await p.changes.end(one), await p.changes.end(two)];
    const files = await Promise.all([one, two].map(async (id) => (await p.changes.read(p.top, { against: "request", id })).files.map((file: { path: string }) => file.path)));
    expect(files).toEqual([["a.txt", "both.txt", "said.txt"], ["b.txt", "both.txt"]]);
    for (const row of rows) expect(row.left.map((file: { name: string }) => file.name)).toEqual(expect.arrayContaining(["hand.txt", "unsaid.txt"]));

    // The later one has the last word on the file both changed.
    const undone = await p.changes.undo(one);
    expect(undone.left).toContainEqual({ name: "both.txt", why: "edited" });
    await p.changes.undo(two);
    expect(await p.changes.undo(one)).toMatchObject({ back: 3 });
    expect(Object.fromEntries(["a.txt", "b.txt", "both.txt"].map((name) => [name, fs.readFileSync(p.at(name), "utf8")]))).toEqual({ "a.txt": "a\n", "b.txt": "b\n", "both.txt": "x\n" });
    expect(fs.readFileSync(p.at("hand.txt"), "utf8")).toBe("while nobody worked\n");
  });

  it("credits nobody with what may be a person's work when a look went wrong", async () => {
    const p = start({ files: { "a.txt": "a\n", "b.txt": "b\n", "c.txt": "c\n", "hand.txt": "h\n" } });
    const [one, two] = [randomUUID(), randomUUID()];
    await p.changes.begin(one, p.top);
    await p.changes.begin(two, p.top);
    await p.changes.start(two);
    p.write("b.txt", "said by two\n");
    p.write("c.txt", "not said\n");
    const held = vi.spyOn(fs.promises, "rename").mockRejectedValue(Object.assign(new Error("held"), { code: "EIO" }));
    await p.changes.step(two, [p.at("b.txt")]);
    expect(held).toHaveBeenCalled();
    held.mockRestore();
    p.write("hand.txt", "by hand\n");
    await p.changes.start(one);
    p.write("a.txt", "one\n");
    await p.changes.step(one);
    const unclear = ["c.txt", "hand.txt"].map((name) => ({ name, why: "shared" }));
    expect(await p.changes.end(one)).toMatchObject({ files: 1, left: unclear });
    expect(await p.changes.end(two)).toMatchObject({ files: 1, left: unclear });
    const { files } = await p.changes.read(p.top, { against: "request", id: two });
    expect(files.map((file: { path: string }) => file.path)).toEqual(["b.txt"]);
  });

  it("does not lose what the only request did when a look went wrong", async () => {
    const p = start({ files: { "a.txt": "a\n", "b.txt": "b\n" } });
    const { row } = await request(p, async () => {
      const id = [...p.changes.where.keys()][0];
      const held = vi.spyOn(fs.promises, "rename").mockRejectedValue(Object.assign(new Error("held"), { code: "EIO" }));
      p.write("a.txt", "agent\n");
      await p.changes.step(id);
      held.mockRestore();
      p.write("b.txt", "agent\n");
    });
    expect(row).toMatchObject({ files: 2, left: [] });
  });

  it("writes what several files hold in common once", async () => {
    const p = start();
    const names = Array.from({ length: 12 }, (_, i) => `same-${i}.txt`);
    const renames = vi.spyOn(fs.promises, "rename");
    const { row } = await request(p, () => names.forEach((name) => p.write(name, "the same in each\n")));
    const to = renames.mock.calls.map(([, file]) => String(file));
    renames.mockRestore();
    expect(row).toMatchObject({ files: names.length });
    expect(to.filter((file, i) => to.indexOf(file) !== i)).toEqual([]);
  });

  it("keeps the order in which it is told, also when nobody waits for an answer", async () => {
    const p = start({ files: { "a.txt": "a\n" } });
    const id = randomUUID();
    await p.changes.begin(id, p.top);
    const told = [p.changes.start(id)];
    p.write("a.txt", "a2\n");
    told.push(p.changes.step(id, [p.at("a.txt")]), p.changes.start(id));
    p.write("b.txt", "b\n");
    told.push(p.changes.step(id, [p.at("b.txt")]));
    expect(await p.changes.end(id)).toMatchObject({ files: 2 });
    await Promise.all(told);
  });

  it("does not take an undo for the work of another request", async () => {
    const p = start({ files: { "a.txt": "a\n", "b.txt": "b\n" } });
    const first = await request(p, () => p.write("a.txt", "a2\n"));
    const second = randomUUID();
    await p.changes.begin(second, p.top);
    p.write("b.txt", "b2\n");
    await p.changes.undo(first.id);
    await p.changes.step(second);
    await p.changes.end(second);
    expect((await p.changes.read(p.top, { against: "request", id: second })).files.map((file: { path: string }) => file.path)).toEqual(["b.txt"]);
  });

  it("knows what a request did up to its last step when the app was closed in the middle", async () => {
    const p = start({ files: { "a.txt": "a\n", "b.txt": "b\n" } });
    const id = randomUUID();
    await p.changes.begin(id, p.top);
    p.write("a.txt", "a2\n");
    await p.changes.step(id);
    p.write("b.txt", "never noted\n");
    const next = p.engine();
    expect(await next.request(id)).toMatchObject({ files: 1, cut: true });
    await next.undo(id);
    expect(fs.readFileSync(p.at("a.txt"), "utf8")).toBe("a\n");
    expect(fs.readFileSync(p.at("b.txt"), "utf8")).toBe("never noted\n");
    await next.close();
  });

  it("keeps a week, and lets the oldest go first when the store is full", async () => {
    const p = start({ files: { "a.txt": "a\n" }, room: 60_000 });
    const noise = (seed: string) => Array.from({ length: 900 }, (_, i) => `${seed}${(i * 7919) % 9973}${randomUUID()}`).join("\n");
    const ids = [];
    for (const seed of ["x", "y", "z"]) ids.push((await request(p, () => p.write("a.txt", noise(seed)))).id);
    const later = Date.now() + 2 * 3_600_000;
    await p.changes.tidy(later);
    expect(await p.changes.request(ids[0])).toBeNull();
    expect(await p.changes.request(ids[2])).not.toBeNull();
    expect(await p.changes.undo(ids[2])).toMatchObject({ back: 1, left: [] });
    await p.changes.tidy(Date.now() + 8 * 24 * 3_600_000);
    expect(await p.changes.request(ids[2])).toBeNull();
  });
});

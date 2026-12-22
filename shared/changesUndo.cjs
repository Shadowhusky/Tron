const path = require("path");
const crypto = require("crypto");
const { fs, lstat } = require("./git.cjs");
const { stampOf } = require("./changesView.cjs");
const { replace } = require("./changesStore.cjs");
const { same } = require("./changesFolder.cjs");

/** Git only knows whether a file can be run. The rest stays as it is now, or as new files are made here. */
function permissions({ mode, perm }, now) {
  if (perm !== undefined) return perm;
  if (!now || now.mode === "120000") return null;
  return mode === "100755" ? now.perm | ((now.perm & 0o444) >> 2) : now.perm & ~0o111;
}

class Edited extends Error {}

/** Checks in the last moment that a file is still what it was when all of this was planned. */
async function unchanged(folder, name, now) {
  const stat = await lstat(folder.path(name), { bigint: true });
  if (now ? !stat || stampOf(stat) !== now.stamp : stat) throw new Edited();
}

async function write(folder, { name, to, now }, content) {
  const file = folder.path(name);
  folder.inside = null;
  if (!(await folder.leadsInside(name))) throw new Edited();
  await fs.promises.mkdir(path.dirname(file), { recursive: true });
  const temporary = path.join(path.dirname(file), `.tron-${crypto.randomUUID()}`);
  try {
    if (to.mode === "120000") await fs.promises.symlink(content, temporary);
    else {
      const perm = permissions(to, now);
      await fs.promises.writeFile(temporary, content, { flag: "wx", mode: perm ?? (to.mode === "100755" ? 0o777 : 0o666) });
      if (perm !== null) await fs.promises.chmod(temporary, perm);
    }
    await unchanged(folder, name, now);
    await replace(temporary, file);
  } catch (error) {
    await fs.promises.rm(temporary, { force: true });
    throw error;
  }
}

/**
 * Turns files from one state into another, each on its own: { name, from, to }. A file that is in neither state
 * was edited by somebody and stays as it is. Every file is either done or untouched, so doing it again goes on
 * where it stopped. `emptied` are folders that go when nothing is left in them. `whole` starts only when no file
 * is in the way.
 */
async function change(folder, store, steps, { emptied = [], whole = false } = {}) {
  const done = [];
  const left = [];
  const ready = [];
  const going = new Set(steps.filter(({ to }) => !to).map(({ name }) => name));
  folder.inside = null;
  for (const step of steps) {
    const { name, from, to } = step;
    const now = await folder.entry(name, undefined, false);
    if (same(now, to)) done.push(name);
    else if (!same(now, from) || !(await folder.leadsInside(name, going))) left.push({ name, why: "edited" });
    else if (to && !(to.oid && (await store.has(to.oid)))) left.push({ name, why: to.size > folder.limits.file ? "large" : "unknown" });
    else ready.push({ name, to, now });
  }
  if (whole && left.length) return { done, left };
  const attempt = async (step, work) => {
    try {
      await work();
      done.push(step.name);
    } catch (error) {
      left.push({ name: step.name, why: error instanceof Edited ? "edited" : "failed", code: error.code });
    }
  };
  for (const step of ready.filter(({ to }) => !to))
    await attempt(step, async () => {
      await unchanged(folder, step.name, step.now);
      await fs.promises.rm(folder.path(step.name));
    });
  for (const dir of [...emptied].sort((a, b) => b.length - a.length)) await fs.promises.rmdir(folder.path(dir)).catch(() => {});
  for (const step of ready.filter(({ to }) => to))
    await attempt(step, async () => {
      const content = await store.read(step.to.oid);
      if (!content) throw new Error("gone");
      await write(folder, step, content);
    });
  return { done, left };
}

module.exports = { change };

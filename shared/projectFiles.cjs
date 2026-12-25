// The files of a project by a part of their name, while somebody types it.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { git } = require("./git.cjs");
const { NOT_LISTED } = require("./project.cjs");

/** So long a list is good. Somebody types a name within that, and a file that was made just now is there the next time. */
const KEPT_MS = 5_000;
const MOST_FILES = 200_000;
/** Without Git nobody says what belongs to a project. */
const MOST_WALKED = 5_000;
const DEEPEST = 6;

async function walk(folder) {
  const found = [];
  const top = folder === os.homedir() || path.dirname(folder) === folder;
  let level = [""];
  for (let depth = 1; level.length && depth <= (top ? 1 : DEEPEST) && found.length < MOST_WALKED; depth++) {
    const next = [];
    for (const at of level) {
      for (const one of await fs.promises.readdir(path.join(folder, at), { withFileTypes: true }).catch(() => [])) {
        if (NOT_LISTED.includes(one.name)) continue;
        if (one.isDirectory()) next.push(`${at}${one.name}/`);
        found.push(`${at}${one.name}${one.isDirectory() ? "/" : ""}`);
      }
    }
    level = next;
  }
  return found.slice(0, MOST_WALKED);
}

/** Those of Git with the folders that they are in. It says nothing of a folder that it ignores. */
async function listed(folder) {
  const { out } = await git(["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--deduplicate"], { cwd: folder, entries: MOST_FILES });
  const files = out.toString("utf8").split("\0").filter(Boolean);
  if (!files.length) return walk(folder);
  const folders = new Set();
  for (const file of files) for (let at = file.lastIndexOf("/"); at > 0 && !folders.has(file.slice(0, at + 1)); at = file.lastIndexOf("/", at - 1)) folders.add(file.slice(0, at + 1));
  return [...files, ...folders];
}

/** What has changed since the last commit. Whoever has only typed the sign most likely means one of these. */
async function changed(folder, most) {
  const names = async (args) => (await git(args, { cwd: folder })).out.toString("utf8").split("\0").filter(Boolean);
  const [differ, isNew] = await Promise.all([names(["diff", "--name-only", "--relative", "-z", "HEAD"]).catch(() => []), names(["ls-files", "-z", "--others", "--exclude-standard"]).catch(() => [])]);
  return [...differ, ...isNew].slice(0, most);
}

/** How well a path fits, the smaller the better, or null. The letters may have others between them, but keep their order. */
function rank(file, wanted) {
  const all = file.toLowerCase();
  const name = all.slice(all.lastIndexOf("/", all.length - 2) + 1);
  const depth = all.split("/").length;
  if (!wanted) return depth;
  const within = name.indexOf(wanted);
  if (within === 0) return depth;
  // At the beginning of a word in it.
  if (within > 0) return (/[^\p{L}\p{N}]/u.test(name[within - 1]) ? 100 : 200) + depth;
  if (all.includes(wanted)) return 300 + depth;
  for (const [text, base] of [[name, 400], [all, 600]]) {
    let [at, gaps] = [-1, 0];
    for (const letter of wanted) {
      const next = text.indexOf(letter, at + 1);
      if (next < 0) {
        at = -1;
        break;
      }
      gaps += next - at - 1;
      at = next;
    }
    if (at >= 0) return base + Math.min(gaps, 100) + depth;
  }
  return null;
}

class ProjectFiles {
  #known = new Map();

  #filesOf(folder) {
    const known = this.#known.get(folder);
    if (known && Date.now() - known.at < KEPT_MS) return known.files;
    const files = listed(folder).catch(() => walk(folder));
    for (const [at, one] of this.#known) if (Date.now() - one.at >= KEPT_MS) this.#known.delete(at);
    this.#known.set(folder, { at: Date.now(), files });
    return files;
  }

  /** The best ones, as paths from this folder. A folder ends with a slash. */
  async find(folder, wanted = "", most = 12) {
    if (!folder || !path.isAbsolute(folder)) return [];
    const first = wanted ? [] : await changed(folder, most - 4);
    const letters = wanted.toLowerCase().replace(/^\.\//, "").replaceAll("\\", "/");
    const found = [];
    for (const file of await this.#filesOf(folder)) {
      const fits = rank(file, letters);
      if (fits !== null) found.push([fits, file]);
    }
    const best = found.sort(([a, one], [b, other]) => a - b || one.length - other.length || (one < other ? -1 : 1)).slice(0, most).map(([, file]) => file);
    return [...new Set([...first, ...best])].slice(0, most);
  }
}

module.exports = { ProjectFiles };

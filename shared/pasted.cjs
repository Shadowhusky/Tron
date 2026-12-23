// What is pasted or dropped without a file of its own there, kept where programs in a terminal can open it.
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");

const KEPT_DAYS = 7;
const LONGEST_NAME = 120;

/** What a file may be called everywhere. A picture from the clipboard has no name. */
function nameFor({ name, ext }) {
  const kind = /^[a-z0-9]{1,8}$/i.test(ext ?? "") ? ext.toLowerCase() : "bin";
  const own = String(name ?? "").split(/[/\\]/).pop().replace(/[\x00-\x1f\x7f<>:"|?*]/g, "_").replace(/[. ]+$/, "");
  if (own.length <= LONGEST_NAME) return own || `pasted.${kind}`;
  const end = path.extname(own).slice(0, 12);
  return own.slice(0, LONGEST_NAME - end.length) + end;
}

async function sweep(folder) {
  for (const name of await fs.readdir(folder)) {
    const old = path.join(folder, name);
    const about = await fs.lstat(old).catch(() => null);
    if (about && Date.now() - about.mtimeMs > KEPT_DAYS * 86_400_000) await fs.rm(old, { recursive: true, force: true }).catch(() => {});
  }
}

/** Each has a folder of its own, so that it can keep its name. What is older than a week goes. */
async function keepHere(name, bytes) {
  const folder = path.join(os.tmpdir(), "tron-images");
  await fs.mkdir(folder, { recursive: true, mode: 0o700 });
  // A folder that cannot be read still takes a new file.
  await sweep(folder).catch(() => {});
  const file = path.join(await fs.mkdtemp(path.join(folder, "p-")), name);
  await fs.writeFile(file, bytes, { mode: 0o600 });
  return file;
}

/** The same for a Unix shell: `$3` bytes arrive for a file called `$4`. */
const KEEP = `umask 077; cd "\${TMPDIR:-/tmp}" 2>/dev/null || cd /tmp || exit 1; find . -maxdepth 1 -name "tron-pasted-*" -user "$(id -u)" -mtime +${KEPT_DAYS} -exec rm -rf {} + 2>/dev/null; new=$(mktemp -d "$PWD/tron-pasted-XXXXXX") || exit 1; cat > "$new/$4" && [ "$(size "$new/$4")" -eq "$3" ] || { rm -rf "$new"; echo "Not all of it arrived." >&2; exit 1; }; printf "%s\\n" "$new/$4"`;

module.exports = { KEEP, keepHere, nameFor };

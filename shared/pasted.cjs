// What is pasted or dropped without a file of its own, kept where programs in a terminal can open it.
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const KEPT_MS = 7 * 86_400_000;

function sweep(folder, now) {
  for (const name of fs.readdirSync(folder)) {
    const file = path.join(folder, name);
    try {
      if (now - fs.statSync(file).mtimeMs > KEPT_MS) fs.rmSync(file, { force: true });
    } catch {
      /* gone already, or not ours to remove */
    }
  }
}

/** Writes the bytes to a file of their own, removes what is older than a week, and answers the path. */
function savePasted({ base64, ext }, { folder = path.join(os.tmpdir(), "tron-images"), now = Date.now() } = {}) {
  fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
  try {
    sweep(folder, now);
  } catch {
    /* a folder that cannot be read still takes a new file */
  }
  const kind = typeof ext === "string" && /^[a-z0-9]{1,8}$/i.test(ext) ? ext.toLowerCase() : "bin";
  const file = path.join(folder, `paste-${now}-${crypto.randomBytes(3).toString("hex")}.${kind}`);
  fs.writeFileSync(file, Buffer.from(String(base64 ?? ""), "base64"), { mode: 0o600 });
  return file;
}

module.exports = { savePasted };

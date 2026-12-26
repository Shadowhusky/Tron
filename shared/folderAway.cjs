const fs = require("node:fs");

/** A server that is away does not answer, and nobody waits longer for it. */
const PATIENCE_MS = 2_000;
/** Where drives and shares are found on each system: the root of one, and its name. */
const DRIVES = [/^(\/Volumes\/([^/]+))/, /^(\/(?:run\/)?media\/[^/]+\/([^/]+))/, /^(\/mnt\/([^/]+))/, /^(([A-Za-z]:)[\\/])/, /^(\\\\[^\\]+\\([^\\]+))/];

async function isThere(folder) {
  let late;
  const answer = fs.promises.access(folder, fs.constants.R_OK | fs.constants.X_OK).then(() => true, () => false);
  const enough = new Promise((done) => (late = setTimeout(done, PATIENCE_MS, false)));
  return Promise.race([answer, enough]).finally(() => clearTimeout(late));
}

/** What a session waits for when no shell can start in its folder: the folder, and its drive when that is not connected. */
async function awayFrom(folder) {
  if (await isThere(folder)) return null;
  const [, root, drive] = DRIVES.map((place) => place.exec(folder)).find(Boolean) ?? [];
  return root && !(await isThere(root)) ? { folder, drive } : { folder };
}

module.exports = { awayFrom };

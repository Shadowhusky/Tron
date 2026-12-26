const fs = require("node:fs");

/** A server that is away does not answer, and nobody waits longer for it. */
const PATIENCE_MS = 2_000;
/** Where drives and shares are found on each system: the root of one, and its name. */
const DRIVES = [/^(\/Volumes\/([^/]+))/, /^(\/(?:run\/)?media\/[^/]+\/([^/]+))/, /^(\/mnt\/([^/]+))/, /^(([A-Za-z]:)[\\/])/, /^(\\\\[^\\]+\\([^\\]+))/];

/** Why nobody can work in this folder: null, or what the system calls it. */
async function troubleWith(folder) {
  let late;
  const answer = fs.promises.access(folder, fs.constants.R_OK | fs.constants.X_OK).then(() => null, (error) => error.code);
  const enough = new Promise((done) => (late = setTimeout(done, PATIENCE_MS, "ETIMEDOUT")));
  return Promise.race([answer, enough]).finally(() => clearTimeout(late));
}

/** What a session waits for when no shell can start in its folder: the folder, and its drive when that is not connected. */
async function awayFrom(folder) {
  const trouble = await troubleWith(folder);
  if (!trouble) return null;
  if (trouble === "EACCES" || trouble === "EPERM") return { folder, isClosed: true };
  const [, root, drive] = DRIVES.map((place) => place.exec(folder)).find(Boolean) ?? [];
  return root && (await troubleWith(root)) ? { folder, drive } : { folder };
}

module.exports = { awayFrom };

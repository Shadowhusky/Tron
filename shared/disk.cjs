// What reading along with an agent asks of the computer where it runs. HERE is this one.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { git } = require("./git.cjs");
const { loginVariables } = require("./loginShell.cjs");
const { programsOn, runs } = require("./programsOn.cjs");
const { foldersOf } = require("./project.cjs");
const { sizeAt } = require("./saidPictures.cjs");

const HERE = {
  path,
  home: async () => os.homedir(),
  variable: (name) => process.env[name],
  /** One that somebody sets in the files of their shell. Reading those takes a while. */
  variableOfShell: async (name) => (await loginVariables())[name],
  sizeOf: async (file) => (await fs.promises.stat(file)).size,
  /** The bytes of a file between these places, or as many of them as there are. */
  async read(file, from, to) {
    const handle = await fs.promises.open(file, "r");
    try {
      const { buffer, bytesRead } = await handle.read(Buffer.alloc(Math.max(0, to - from)), 0, Math.max(0, to - from), from);
      return buffer.subarray(0, bytesRead);
    } finally {
      await handle.close();
    }
  },
  /** What is in a folder, and nothing where there is none. */
  list: async (folder) => (await fs.promises.readdir(folder, { withFileTypes: true }).catch(() => [])).map((one) => ({ name: one.name, isFolder: one.isDirectory() })),
  exists: (file) => fs.promises.access(file).then(() => true, () => false),
  /** How large the picture in a file is, as far as that can be said at once. */
  pictureSize: sizeAt,
  foldersOf,
  git,
  programsOn,
  runs,
};

/** All of a file as text. */
const textOf = async (disk, file) => (await disk.read(file, 0, await disk.sizeOf(file))).toString("utf8");

module.exports = { HERE, textOf };

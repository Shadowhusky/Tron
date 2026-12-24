// The file that shells run when somebody types `tron`. It starts the program that runs Tron, as Node.
const path = require("node:path");
const fs = require("node:fs");
const { outside, writeFile } = require("./files.cjs");

const COMMAND = outside(path.join(__dirname, "tron.cjs"));

function put(file, text) {
  try {
    if (fs.readFileSync(file, "utf8") === text) return;
  } catch {
    // Not there yet.
  }
  writeFile(file, text);
  if (process.platform !== "win32") fs.chmodSync(file, 0o700);
}

/** Writes it into `folder`, which belongs on the PATH of the shells. `program` moves with some updates, so this is done at each start. */
function writeCommand(folder, program = process.execPath) {
  const windows = process.platform === "win32";
  const quoted = (text) => `"${(windows ? text.replaceAll("\\", "/") : text).replace(/["$`\\]/g, "\\$&")}"`;
  // Claude Code uses the shell of Git on Windows. That finds only this file, and would make a path of words like /compact.
  const asTyped = windows ? "MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL='*' " : "";
  put(path.join(folder, "tron"), `#!/bin/sh\n${asTyped}ELECTRON_RUN_AS_NODE=1 exec ${quoted(program)} ${quoted(COMMAND)} "$@"\n`);
  if (windows) put(path.join(folder, "tron.cmd"), `@echo off\r\nsetlocal\r\nset ELECTRON_RUN_AS_NODE=1\r\n"${program}" "${COMMAND}" %*\r\n`);
}

/** The environment of a shell that finds the command there. It stands last, in case somebody has another one of that name. */
function withCommand(env, folder) {
  const name = Object.keys(env).find((key) => key.toUpperCase() === "PATH") ?? "PATH";
  return { ...env, [name]: [...(env[name] ?? "").split(path.delimiter).filter((one) => one && one !== folder), folder].join(path.delimiter), TRON_BIN: folder };
}

module.exports = { COMMAND, writeCommand, withCommand };

const { execFile } = require("node:child_process");
const path = require("node:path");
const { promisify } = require("node:util");
const { outside } = require("./files.cjs");

const LONGEST_MS = 3_000;
const PATIENCE_MS = 1_000;
const LINE = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(\w+ \w+ +\d+ [\d:]+ \d+)\s+(.*)$/;

async function ask(...options) {
  // Without a language, as after a start from the Dock, letters like é come out as \M-C.
  const env = { ...process.env, LC_ALL: "en_US.UTF-8" };
  return (await promisify(execFile)("ps", ["-ww", ...options], { env, timeout: LONGEST_MS })).stdout;
}

/** Windows tells this only to a program in the same console. A program has one console at a time, so another one goes there and asks. */
async function numbersInConsole(shell) {
  const options = { env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" }, timeout: LONGEST_MS, windowsHide: true };
  return JSON.parse((await promisify(execFile)(process.execPath, [outside(path.join(__dirname, "consoleList.cjs")), String(shell)], options)).stdout);
}

/**
 * The programs that run in the terminal of a shell, each with the one that started it. `isInFront` is true for those that
 * somebody sees and types to. Windows tells no more than their numbers. Null where the system cannot be asked.
 */
async function programsOn({ ptsName, pid: shell }) {
  try {
    if (process.platform === "win32") return (await numbersInConsole(shell)).map((pid) => ({ pid, isInFront: pid !== shell }));
    if (!ptsName) return null;
    const all = await ask("-t", ptsName.replace("/dev/", ""), "-o", "pid=,ppid=,uid=,stat=,lstart=,args=");
    return all.split("\n").flatMap((line) => {
      const [, pid, parent, user, state, since, started] = LINE.exec(line) ?? [];
      return pid ? [{ pid: Number(pid), parent: Number(parent), user: Number(user), isInFront: state.includes("+"), since, started }] : [];
    });
  } catch {
    return null;
  }
}

function runs(pid) {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
}

/** Ends the program that has had this number `since` then, whether it listens or not. Another one may have got the number. */
async function end({ pid, since }) {
  const began = since && runs(pid) ? await ask("-p", String(pid), "-o", "lstart=").catch(() => "") : "";
  if (began.trim() !== since) return;
  for (const signal of ["SIGTERM", "SIGKILL"]) {
    process.kill(pid, signal);
    for (const until = Date.now() + PATIENCE_MS; Date.now() < until; await new Promise((resolve) => setTimeout(resolve, 20))) if (!runs(pid)) return;
  }
}

module.exports = { end, programsOn, runs };

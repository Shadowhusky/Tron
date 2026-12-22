// What the person's own shell knows. An app that was started from the Dock knows next to nothing of it.
const { spawn } = require("node:child_process");
const { randomUUID } = require("node:crypto");

const LONGEST_MS = 10_000;

const ownVariables = () => {
  const { ELECTRON_RUN_AS_NODE: _, CLAUDECODE: __, ...own } = process.env;
  return own;
};

/** What a line prints in the person's shell, with everything they have set up there. Null when that did not work. */
function askLoginShell(line) {
  const mark = randomUUID();
  return new Promise((resolve) => {
    let said = "";
    const child = spawn(process.env.SHELL || "/bin/sh", ["-lic", `printf ${mark}; ${line}; printf ${mark}`], { env: ownVariables(), stdio: ["ignore", "pipe", "ignore"], detached: true });
    const end = () => {
      clearTimeout(timer);
      child.kill("SIGKILL");
      const parts = said.split(mark);
      resolve(parts.length > 2 ? parts[1] : null);
    };
    // Interactive shells ignore SIGTERM, and something started in them can hold the output open.
    const timer = setTimeout(end, LONGEST_MS);
    child.stdout.setEncoding("utf8").on("data", (part) => {
      said += part;
      if (said.split(mark).length > 2) end();
    });
    child.on("error", end).on("close", end);
  });
}

let variables;

/** The variables of that shell, like its PATH. Asked once, again on request. */
function loginVariables(again = false) {
  if (variables && !again) return variables;
  if (process.platform === "win32") return (variables = Promise.resolve(ownVariables()));
  return (variables = askLoginShell("env -0").then((list) => {
    const pairs = (list ?? "").split("\0").filter((pair) => pair.includes("="));
    if (!pairs.length) return ownVariables();
    const { ELECTRON_RUN_AS_NODE: _, CLAUDECODE: __, ...found } = Object.fromEntries(pairs.map((pair) => [pair.slice(0, pair.indexOf("=")), pair.slice(pair.indexOf("=") + 1)]));
    return found;
  }));
}

module.exports = { askLoginShell, loginVariables };

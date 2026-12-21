const { execFileSync } = require("node:child_process");
const os = require("node:os");

let name;

/** The name people gave this computer, or else the one it has on the network. */
function computerName() {
  if (name) return name;
  try {
    if (process.platform === "darwin") name = execFileSync("/usr/sbin/scutil", ["--get", "ComputerName"], { encoding: "utf8" }).trim();
  } catch {
    // Nobody gave it one.
  }
  return (name ||= os.hostname().replace(/\.(local|lan|home)$/i, ""));
}

/** What this computer is called in the list of devices of another one. */
const introduction = () => ({ name: `Tron on ${computerName()}`, kind: "tron" });

module.exports = { computerName, introduction };

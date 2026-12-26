import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import { windows } from "./fixtures/shells";

/** Twelve sessions that come back in the same moment, to a computer that has nothing of Tron yet. */
const TOGETHER = `
first = os.path.join(HOME, "tron-%d" % os.getuid())
wanted = {"shells": {"bash": {"files": {"rc": ""}, "env": {}, "args": ["--rcfile", "@TRON@/rc"]}}}
go, all = time.time() + 0.2, []
for _ in range(12):
    pid = os.fork()
    if not pid:
        while time.time() < go: pass
        try: os._exit(place() != first or dressed("/bin/bash", wanted)[0][-1] != first + "/shell-bash/rc")
        except OSError: os._exit(1)
    all.append(pid)
print(sum(1 for pid in all if os.waitpid(pid, 0)[1]))
`;

it.skipIf(windows)("keeps every shell in the same place, also where many are the first", () => {
  const keeper = fs.readFileSync("shared/keeper.py", "utf8").replace("visit(WANTED)", "").replace('"/tmp/tron-%d"', 'HOME + "/tron-%d"');
  for (let i = 0; i < 4; i++) {
    const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "tron-places-")));
    const strays = execFileSync("python3", ["-c", `HOME = ${JSON.stringify(home)}\n${keeper}\n${TOGETHER}`], { env: { ...process.env, HOME: home }, encoding: "utf8" });
    fs.rmSync(home, { recursive: true });
    expect(strays.trim()).toBe("0");
  }
});

import path from "path";
import { Checks, type Asked, type Followed } from "../../shared/checks.cjs";
import { sshSessionIds } from "./ssh.js";
import { getCwd, getSessionOwners, isBegun } from "./terminal.js";

export function createChecks(data: string, tell: (list: Followed[]) => void) {
  const engine = new Checks({ folder: path.join(data, "checks"), tell, isBegun, pace: Number(process.env.TRON_TEST_PACE) || 1 });
  void engine.open();
  return {
    list: () => engine.list(),
    answer: (asked: Asked, clientId: string) =>
      engine.answer(asked, (id = "") => (getSessionOwners().get(id) === clientId && !sshSessionIds.has(id) ? getCwd(id) : null)),
    close: () => engine.close(),
  };
}

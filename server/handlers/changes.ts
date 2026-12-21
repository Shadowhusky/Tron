import path from "path";
import changes from "../../shared/changes.cjs";
import { sshSessionIds } from "./ssh.js";
import { getCwd, getSessionOwners } from "./terminal.js";

export function createChanges(data: string) {
  const engine = new changes.Changes({ dir: path.join(data, "changes"), copies: path.join(data, "copies") });
  return {
    answer(asked: { sessionId: string; call: string }, clientId: string) {
      const { sessionId } = asked;
      const isLocal = getSessionOwners().get(sessionId) === clientId && !sshSessionIds.has(sessionId);
      return engine.answer(asked, async () => (isLocal ? getCwd(sessionId) : null), clientId);
    },
    away: (clientId: string) => void engine.away(clientId),
    close: () => Promise.race([engine.close(), new Promise((resolve) => setTimeout(resolve, 1500))]),
  };
}

import path from "path";
import changes from "../../shared/changes.cjs";
import { sshSessionIds, sshSessions } from "./ssh.js";
import { getCwd, getSessionOwners } from "./terminal.js";

export function createChanges(data: string) {
  const engine = new changes.Changes({ dir: path.join(data, "changes"), copies: path.join(data, "copies") });
  return {
    answer(asked: { sessionId: string; call: string }, clientId: string) {
      const { sessionId } = asked;
      const isTheirs = getSessionOwners().get(sessionId) === clientId;
      const disk = sshSessionIds.has(sessionId) ? ((isTheirs && sshSessions.get(sessionId)?.reads?.disk) || null) : undefined;
      return engine.answer(asked, async () => (isTheirs ? getCwd(sessionId) : null), clientId, disk);
    },
    away: (clientId: string) => void engine.away(clientId),
    close: () => Promise.race([engine.close(), new Promise((resolve) => setTimeout(resolve, 1500))]),
  };
}

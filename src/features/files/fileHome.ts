import type { TerminalSession } from "../../types";
import { LOCAL_MACHINE, machineKey } from "../../utils/machines";

type Sessions = Map<string, Pick<TerminalSession, "sshProfileId" | "remoteUrl" | "disconnected">>;

export type FileHome =
  | { is: "here" }
  /** On another computer, reached through one of its sessions. */
  | { is: "away"; sessionId: string; ssh: boolean }
  | { is: "lost" };

/** Where a file lives. The same path can exist here too, so a guess could overwrite the wrong file. */
export function fileHome(machine: string | undefined, sourceSessionId: string | undefined, sessions: Sessions): FileHome {
  const source = sourceSessionId ? sessions.get(sourceSessionId) : undefined;
  if (!machine && sourceSessionId && !source) return { is: "lost" };
  const key = machine ?? machineKey(source);
  if (key === LOCAL_MACHINE) return { is: "here" };
  const ids = [...(source ? [sourceSessionId!] : []), ...sessions.keys()];
  const sessionId = ids.find((id) => machineKey(sessions.get(id)) === key && !sessions.get(id)?.disconnected);
  return sessionId ? { is: "away", sessionId, ssh: key.startsWith("ssh:") } : { is: "lost" };
}

/** Whether a program in a session could change the file. */
export function isNear(home: FileHome, sessionId: string, sessions: Sessions): boolean {
  const session = sessions.get(sessionId);
  if (!session || home.is === "lost") return false;
  return machineKey(session) === (home.is === "here" ? LOCAL_MACHINE : machineKey(sessions.get(home.sessionId)));
}

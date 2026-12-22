import type { Source } from "./machineList";

/** Why a source has no machines, as `connections.discover` says it. */
export type Trouble = "missing" | "signed-out" | "waiting" | "stopped" | "silent" | "unreadable";

/** `where` names the computer when it is not the one in front of the person. */
const TAILSCALE: Partial<Record<Trouble, (where: string) => [string, string]>> = {
  "signed-out": (where) => ["Tailscale is signed out", `Sign in${where}, and your machines appear here.`],
  waiting: () => ["Tailscale waits for approval", "Whoever runs your Tailscale network has to let this computer in."],
  stopped: (where) => ["Tailscale is not running", `Start it${where}, and your machines appear here.`],
  silent: (where) => ["Tailscale does not answer", `Look again in a moment, or restart it${where}.`],
};

/** What went wrong and what to do about it. */
export function explainTrouble(source: Source, trouble: Trouble, where: string): [string, string] {
  if (source === "tailscale") return (TAILSCALE[trouble] ?? TAILSCALE.silent!)(where);
  if (source === "openssh") return ["Your SSH config cannot be read", "Check that you may read ~/.ssh/config."];
  return ["Your saved machines cannot be read", "They are still there. Look again in a moment."];
}

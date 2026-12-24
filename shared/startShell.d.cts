import type * as NodePty from "node-pty";

export function startShell(
  pty: Pick<typeof NodePty, "spawn">,
  shell: string,
  args: string[],
  options: { cols: number; rows: number; cwd: string; env: Record<string, string>; token?: string | null },
): NodePty.IPty;
/** Settles when all of them have ended, or after a moment. */
export function endShells(shells: (Pick<NodePty.IPty, "pid" | "kill" | "onExit"> & { ptsName?: string })[]): Promise<void>;
export const consoleBuild: number | undefined;

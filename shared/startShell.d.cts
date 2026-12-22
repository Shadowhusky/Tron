import type * as NodePty from "node-pty";

export function startShell(
  pty: Pick<typeof NodePty, "spawn">,
  shell: string,
  args: string[],
  options: { cols: number; rows: number; cwd: string; env: Record<string, string> },
): NodePty.IPty;
export const consoleBuild: number | undefined;

import type { Disk } from "./disk.cjs";

/** Something that an agent in a terminal can be told by its name. */
export interface AgentCommand {
  /** With its sign: `/ship`, or `$release` for a skill of Codex. */
  name: string;
  about: string;
  /** What can follow it. */
  hint?: string;
  /** Its answer stands in the terminal, and nowhere in the words of the agent. */
  onScreen?: true;
}
/** Where the agent works, and its own folder. */
interface Place {
  cwd?: string;
  home?: string;
}
export function forClaude(place: Place, disk?: Disk): Promise<AgentCommand[]>;
export function forCodex(place: Place, disk?: Disk): Promise<AgentCommand[]>;

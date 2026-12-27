import type { Disk } from "./disk.cjs";
import type shellIntegration from "./shellIntegration.cjs";

interface Running {
  pid: number;
  parent?: number;
  since?: string;
  started?: string;
}
interface Conversation extends Running {
  id: string;
  cwd?: string;
  isKept: boolean;
  /** Where it is kept. */
  file?: string | null;
}
export function conversationAmong(programs: Running[], how?: { isHurried?: boolean; disk?: Disk }): Promise<Conversation | null>;
export function conversationIn(line: string, cwd?: string, disk?: Disk): Promise<Pick<Conversation, "id" | "cwd" | "file"> | null>;
export function lineFor(conversation: Omit<Conversation, "pid"> & { typed?: string }, kind: shellIntegration.Kind): { line: string; isPlain: boolean } | null;

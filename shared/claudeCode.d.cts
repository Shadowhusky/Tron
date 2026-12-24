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
}
export function conversationAmong(programs: Running[], isHurried?: boolean): Promise<Conversation | null>;
export function begunBy(running: { command: string; at: number }): Promise<{ pid: number }[]>;
export function lineFor(conversation: Omit<Conversation, "pid"> & { typed?: string }, kind: shellIntegration.Kind): { line: string; isPlain: boolean } | null;

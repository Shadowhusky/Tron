import type shellIntegration from "./shellIntegration.cjs";

interface Conversation {
  pid: number;
  since?: string;
  started?: string;
  id: string;
  cwd?: string;
  isKept: boolean;
}
export function conversationAmong(programs: { pid: number; since?: string; started?: string }[], isHurried?: boolean): Promise<Conversation | null>;
export function begunBy(running: { command: string; at: number }): Promise<{ pid: number }[]>;
export function lineFor(conversation: Omit<Conversation, "pid"> & { typed?: string }, kind: shellIntegration.Kind): { line: string; isPlain: boolean } | null;

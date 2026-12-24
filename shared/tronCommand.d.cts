import type { VisibleCommands } from "./visibleCommands.cjs";

/** What the command wants. */
interface Wanted {
  open: { command: string; cwd: string; name?: string; beside?: boolean };
  type: { child: string; name: string; text: string };
  press: { child: string; name: string; keys: string[] };
  close: { child: string };
  show: { url: string } | { file: string; line?: number };
}
/** `id` is the terminal that it was used in. `byAgent`: Tron's own agent has typed it. `isTrusted`: somebody has said "Always allow here". */
interface Asker {
  id: string;
  n: number;
  byAgent: boolean;
  isTrusted: boolean;
}
export type CommandAsk = { [What in keyof Wanted]: { what: What } & Asker & Wanted[What] }[keyof Wanted];
export type CommandGone = { id: string; n: number };
/** What a page has done. `id` is the terminal that was opened. Null when it could not. */
export type CommandDone = { id?: string; refused?: string } | null;
/** From a page, for the step that it belongs to. */
export type CommandAnswer = { id: string; n: number; answer: unknown };

export type Step = "asks" | "acts";
type Find = ConstructorParameters<typeof VisibleCommands>[0];

export class TronCommand {
  constructor(find: Find, tell: (step: Step | "gone", ask: CommandAsk | CommandGone) => void);
  hear(step: Step, answer: CommandAnswer): void;
  undecided(sessionId: string): CommandAsk[];
  environment(sessionId: string): { TRON_PANE: string; TRON_DOOR: string };
  ended(sessionId: string): void;
  close(): void;
}
export function keyOf(name: string): string | undefined;

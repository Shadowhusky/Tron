/** A command that took long and ended by itself. */
export interface Ended {
  command: string;
  code: number;
  ms: number;
}
export class ProgramSays {
  hear(text: string): boolean;
  typed(data?: string): void;
  agentTypes(): void;
  readonly isAgentsTurn: boolean;
  takeEnded(): Ended | null;
  readonly running: { command: string; at: number; isAgents: boolean } | null;
  readonly started: number;
  /** When somebody typed there last. */
  readonly typedAt: number;
  readonly busyAt: number;
  /** When it was a text, and not only a key for a menu. */
  readonly wroteAt: number;
  /** A line stands there that somebody has begun and not sent. */
  readonly isBegun: boolean;
  readonly last: Ended | null;
  readonly said: string | null;
  readonly agent: { working: boolean; needsYou: boolean; title: string } | null;
  note(): string;
}

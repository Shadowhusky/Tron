/** A command that took long and ended by itself. */
export interface Ended {
  command: string;
  code: number;
  ms: number;
}
export class ProgramSays {
  hear(text: string): boolean;
  typed(): void;
  agentTypes(): void;
  takeEnded(): Ended | null;
  readonly running: { command: string; at: number; isAgents: boolean } | null;
  readonly said: string | null;
  readonly agent: { working: boolean; needsYou: boolean; title: string } | null;
  note(): string;
}

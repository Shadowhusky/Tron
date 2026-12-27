import type { Pausable } from "./outputBrake.cjs";
import type { SessionOutput } from "./sessionOutput.cjs";
import type shellIntegration from "./shellIntegration.cjs";
import type { ShellFolder } from "./shellFolder.cjs";
import type { Asleep } from "./transcript.cjs";

interface Session {
  shell: Pausable & { pid: number; ptsName?: string; onData(listener: (data: string) => void): { dispose(): void } };
  type(data: string): void;
  output?: SessionOutput;
  prompt?: ShellFolder;
}

/** A program that is still to come back: the name it gave its session, and the line for it where somebody has to decide. */
export interface Awaited {
  name?: string;
  line?: string;
}

export class Comebacks {
  constructor(file: () => string, find: (sessionId: string) => Session | undefined);
  begin(id: string, options: { kind: shellIntegration.Kind; of?: string; cwd?: string; isWanted?: boolean }): { token: string | null; folder?: string };
  awaited(id: string): Awaited | null;
  asleep(id: string): Asleep | null;
  reports(id: string): { pid: number; words: string[] }[];
  hear(id: string, text: string, isNews: boolean): void;
  seen(id: string): void;
  typed(id: string, data: string): void;
  closed(id: string): void;
  ended(id: string, byHand: boolean): void;
  stopped(id: string): void;
  finish(): Promise<void>;
}

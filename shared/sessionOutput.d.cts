import type { OutputBrake, Pausable } from "./outputBrake.cjs";
import type { ProgramSays } from "./programSays.cjs";
import type { HistoryStore } from "./sessionHistory.cjs";

export function lastWords(end: { code: number; startedAt: number; folder: string }): string;

export function historyToDraw(output: SessionOutput | undefined, text: string): string;
export function missedSince(output: SessionOutput | undefined, histories: HistoryStore, id: string, at: number | null): { data: string; at: number } | null;

export class SessionOutput {
  constructor(shell: Pausable, send: (data: string, at: number) => void, onGone?: (screen: string) => void);
  readonly brake: OutputBrake;
  readonly openedAt: number;
  readonly printedAt: number;
  readonly says: ProgramSays;
  readonly total: number;
  push(data: string): void;
  flush(): void;
  hideMarkers(on: boolean): void;
  end(): void;
}

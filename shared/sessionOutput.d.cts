import type { Awaited } from "./comebacks.cjs";
import type { CommandAsk } from "./tronCommand.cjs";
import type { OutputBrake, Pausable } from "./outputBrake.cjs";
import type { Drawing, Picture } from "./picture.cjs";
import type { ProgramSays } from "./programSays.cjs";
import type { HistoryStore } from "./sessionHistory.cjs";

export function lastWords(end: { code: number; startedAt: number; folder: string }): string;

export function historyToDraw(output: SessionOutput | undefined, text: string): string;
export function missedSince(output: SessionOutput | undefined, histories: HistoryStore, id: string, at: number | null): ({ data: string; at: number } & Size) | null;

/** `at` is up to where of the output it goes, or null when no shell runs, `said` what programs say (see programSays.cjs), `awaited` the one that is to come back, and `asks` what somebody has to decide there (see tronCommand.cjs). */
export type SessionDrawing = Drawing & { at: number | null; said: string | null; awaited?: Awaited | null; asks?: CommandAsk[] };
export function drawingOf(output: SessionOutput | undefined, histories: HistoryStore, id: string, above?: number): SessionDrawing | null;

export type Size = { cols: number; rows: number };
export type Resizable = Partial<Size> & { resize(cols: number, rows: number): void };

export class SessionOutput {
  constructor(
    shell: Pausable & Resizable,
    send: (data: string, at: number, size: Size) => void,
    more?: { onGone?: (screen: string) => void; left?: string; windows?: number },
  );
  readonly picture: Picture;
  readonly brake: OutputBrake;
  readonly openedAt: number;
  readonly printedAt: number;
  readonly says: ProgramSays;
  readonly sent: number;
  readonly held: string;
  readonly size: Size;
  resize(cols: number, rows: number): void;
  startOver(left?: string, printed?: string): void;
  draw(above?: number): SessionDrawing | null;
  left(): string | null;
  push(data: string): void;
  flush(): void;
  hideMarkers(on: boolean): void;
  end(): void;
}

import type { OutputBrake, Pausable } from "./outputBrake.cjs";

export function lastWords(end: { code: number; startedAt: number; folder: string }): string;

export class SessionOutput {
  constructor(shell: Pausable, send: (data: string, at: number) => void, onGone?: (screen: string) => void);
  readonly brake: OutputBrake;
  readonly openedAt: number;
  readonly printedAt: number;
  push(data: string): void;
  flush(): void;
  hideMarkers(on: boolean): void;
  end(): void;
}

import type { OutputBrake, Pausable } from "./outputBrake.cjs";

export class SessionOutput {
  constructor(shell: Pausable, send: (data: string, at: number) => void, onGone?: (screen: string) => void);
  readonly brake: OutputBrake;
  push(data: string): void;
  flush(): void;
  hideMarkers(on: boolean): void;
  end(): void;
}

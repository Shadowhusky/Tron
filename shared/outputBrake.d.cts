export interface Pausable {
  pid: number;
  pause(): void;
  resume(): void;
}
export class OutputBrake {
  constructor(shell: Pausable, onGone?: (screen: string) => void);
  readonly waiting: boolean;
  add(length: number): number;
  confirm(screen: string, total: number): void;
  forget(screen: string): void;
  release(): void;
}
export const FAR_BEHIND: number;
export const CAUGHT_UP: number;
export const SILENT_MS: number;
export const ROUNDS: number;

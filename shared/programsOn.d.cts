/** On Windows only the first two are known. */
export interface Program {
  pid: number;
  isInFront: boolean;
  parent?: number;
  user?: number;
  /** When it began, as the system writes it. */
  since?: string;
  /** Its name and arguments with a space between them, so words with a space in them cannot be told apart. */
  started?: string;
}
export function programsOn(shell: { pid: number; ptsName?: string }): Promise<Program[] | null>;
export function runs(pid: number): boolean;
export function end(program: { pid: number; since?: string }): Promise<void>;

export interface Program {
  pid: number;
  parent: number;
  user: number;
  isInFront: boolean;
  /** When it began, as the system writes it. */
  since: string;
  /** Its name and arguments with a space between them, so words with a space in them cannot be told apart. */
  started: string;
}
export function programsOn(terminal: string | undefined): Promise<Program[] | null>;
export function runs(pid: number): boolean;
export function end(program: { pid: number; since?: string }): Promise<void>;

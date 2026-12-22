type Printed = { stdout: string; stderr: string; exitCode: number; timedOut?: boolean };
/** Runs a line in the system's plain shell, where nobody sees it. */
export function runHidden(line: string, options?: { cwd?: string; timeout?: number }): Promise<Printed>;
export function stopHidden(): void;
/** Every command: programs, and what the shell brings or the person made. */
export function commands(): Promise<string[]>;
export function exists(command: string): Promise<boolean>;
export function existsOver(exec: (command: string) => Promise<{ exitCode: number }>, command: string): Promise<boolean>;
/** How a line could go on: names of commands for its first word, whole lines with a file at the end for later ones. */
export function complete(line: string, folder: string): Promise<string[]>;
export function completeOver(exec: (command: string) => Promise<{ stdout: string }>, line: string): Promise<string[]>;
export function lastWord(line: string, windows?: boolean): { word: string; start: number; quote: string };
export function withName(line: string, name: string, windows?: boolean): string;
/** What a shell remembers, newest first and each line once. */
export function remembered(shell: string, home?: string): Promise<string[]>;
/** What was typed into the person's shell before. */
export function typedBefore(): Promise<string[]>;

export class ShellFolder {
  constructor(pid: number, lookUp: () => Promise<string | null>, shell?: { tells?: boolean; startedIn?: string | null; powershell?: boolean });
  readonly powershell: boolean;
  readonly atPrompt: boolean;
  readonly takesPastes: boolean;
  readonly speaks: boolean;
  readonly tells: boolean;
  readonly last: string | null;
  typed(data: string): void;
  printed(text: string): void;
  get(): Promise<string | null>;
}
export function programIn(shell?: { process: string }): string | null;
export function folderInPrompt(printed: string): string | null;
export function lookUpFolder(pid: number, printed: () => string): Promise<string | null>;

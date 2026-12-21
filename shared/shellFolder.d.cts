export class ShellFolder {
  constructor(pid: number, lookUp: () => Promise<string | null>);
  typed(data: string): void;
  printed(text: string): void;
  get(): Promise<string | null>;
}
export function folderInPrompt(printed: string): string | null;
export function lookUpFolder(pid: number, printed: () => string): Promise<string | null>;

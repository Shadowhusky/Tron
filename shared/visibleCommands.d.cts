export interface VisibleSession {
  shell: { onData(listener: (data: string) => void): { dispose(): void } };
  type(data: string): void;
  output?: { hideMarkers(on: boolean): void };
  /** Of a shell that prints Tron's markers, see `ShellFolder`. */
  prompt?: { atPrompt: boolean; takesPastes: boolean };
  /** What a shell on Windows understands. A machine over SSH has another one. */
  powershell?: boolean;
}
export class VisibleCommands {
  constructor(find: (sessionId: string) => VisibleSession | undefined);
  run(sessionId: string, command: string): Promise<{ stdout: string; exitCode: number; running: boolean; error?: string }>;
}

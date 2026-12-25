export interface VisibleSession {
  shell: { onData(listener: (data: string) => void): { dispose(): void } };
  type(data: string): void;
  output?: { hideMarkers(on: boolean): void; openedAt: number; printedAt: number; says: { agentTypes(): void } };
  /** Of a shell on this computer, see `ShellFolder`. */
  prompt?: { atPrompt: boolean; takesPastes: boolean; speaks?: boolean; tells?: boolean; powershell?: boolean };
}
export class VisibleCommands {
  constructor(find: (sessionId: string) => VisibleSession | undefined);
  run(sessionId: string, command: string): Promise<{ stdout: string; exitCode: number; running: boolean; pager?: string; error?: string }>;
}

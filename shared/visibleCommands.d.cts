export interface VisibleSession {
  shell: { onData(listener: (data: string) => void): { dispose(): void } };
  type(data: string): void;
  output?: { hideMarkers(on: boolean): void };
}
export class VisibleCommands {
  constructor(find: (sessionId: string) => VisibleSession | undefined);
  run(sessionId: string, command: string): Promise<{ stdout: string; exitCode: number; error?: string }>;
}

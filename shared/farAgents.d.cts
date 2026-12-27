export class FarAgents {
  constructor(file: () => string);
  token(sessionId: string): string;
  hear(sessionId: string, text: string): void;
  reports(sessionId: string): { pid: number; words: string[] }[];
  ended(sessionId: string): void;
}

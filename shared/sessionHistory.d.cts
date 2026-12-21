export class SessionHistory {
  constructor(text?: string);
  readonly whole: string;
  readonly text: string;
  add(data: string): string;
}
export class HistoryStore {
  constructor(folder: () => string);
  open(id: string, onDisk?: boolean): SessionHistory;
  add(id: string, data: string): string;
  text(id: string): string;
  replace(id: string, text: string): void;
  close(id: string): void;
  remove(id: string): void;
  saveAll(): void;
  closeAll(): void;
  stats(isOwn?: (sessionId: string) => boolean): { fileCount: number; totalBytes: number };
  clearFiles(isOwn?: (sessionId: string) => boolean): { deletedCount: number };
  tidy(): void;
}
export const MOST: number;

type Text = string | string[];
type OnBroken = (kept: string, error: unknown) => void;
declare class Writer {
  constructor(file: string, text: () => Text, onError?: (error: unknown) => void);
  readonly waiting: boolean;
  save(): Promise<boolean>;
  flush(): boolean;
}
declare const files: {
  writeFile(file: string, text: Text): void;
  writeFileLater(file: string, text: Text, wanted?: () => boolean): Promise<void>;
  readJson<T = unknown>(file: string, onBroken?: OnBroken): T | undefined;
  sweep(file: string): void;
  flushAll(): void;
  finishWriting(): void;
  trouble(): string | null;
  onTrouble(hear: (why: string | null) => void): void;
  readonly TRY_AGAIN_MS: number;
  Writer: typeof Writer;
};
export = files;

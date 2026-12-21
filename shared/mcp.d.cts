type Kept = {
  read(): Promise<any>;
  update(change: (value: any) => any): Promise<boolean>;
  peek(): any;
};
declare class Tools {
  constructor(options: {
    home: string;
    version: string;
    /** What was added in Tron and what is on. */
    kept: Kept;
    /** Secrets of tools and sign-ins. */
    keys: Kept;
    /** The tools seen last time. */
    known: Kept;
    changed?: () => void;
    variables?: (again?: boolean) => Promise<Record<string, string>>;
    patience?: { answer?: number; forgotten?: number };
  });
  /** What goes wrong comes back as `{ error }`. */
  handle(channel: string, data?: unknown): Promise<any>;
  stopAll(): void;
}
declare const mcp: { Tools: typeof Tools; CHANNELS: string[] };
export = mcp;

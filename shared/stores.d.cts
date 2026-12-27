import secrets = require("./secrets.cjs");
type Options = {
  keychain: () => Promise<secrets.Vault>;
  onBroken?: (kept: string, error: unknown) => void;
  onError?: (error: unknown) => void;
};
declare class Kept<T = unknown> {
  constructor(file: string, options: Options);
  read(): Promise<T | undefined>;
  peek(): T | undefined;
  update(change: (value: T | undefined) => T): Promise<boolean>;
  write(value: T): Promise<boolean>;
}
declare class Sessions {
  constructor(file: string, options: Options);
  read(): Promise<Record<string, unknown> | null>;
  write(data: Record<string, unknown>): Promise<boolean>;
  writeSync(data: Record<string, unknown>): boolean;
}
declare function withFields(value: Record<string, unknown> | undefined, fields: Record<string, unknown>): Record<string, unknown>;
declare const stores: { KeptFile: typeof Kept; SessionsFile: typeof Sessions; withFields: typeof withFields };
declare namespace stores {
  type KeptFile<T = unknown> = Kept<T>;
  type SessionsFile = Sessions;
}
export = stores;

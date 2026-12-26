export interface SavedMachine {
  id: string;
  name?: string;
  host: string;
  port?: number;
  username: string;
  privateKeyPath?: string;
  savedPassword?: string;
  savedPassphrase?: string;
}
export interface Changes<T extends SavedMachine = SavedMachine> {
  save?: T[];
  remove?: string[];
  adopt?: T[];
}
export function lendMachine<T extends SavedMachine>(machine: T, colour?: string): T & { colour?: string };
export function withSecrets<T extends { id: string; host: string; port?: number; username: string; password?: string; passphrase?: string }>(asked: T, saved: SavedMachine[]): T;
export function changesIn<T extends SavedMachine>(told: T[], written: T[]): Required<Pick<Changes<T>, "save" | "remove">>;
export function withChanges<T extends SavedMachine>(saved: T[], changes: Changes<T>): T[];

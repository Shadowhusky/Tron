interface Saved {
  model?: string;
  apiKey?: string;
  baseUrl?: string;
  cliMode?: string;
  /** It is the app's, and nobody has changed it on the device. */
  lent?: boolean;
}
interface InUse extends Saved {
  provider: string;
}
export interface Models {
  ai?: InUse;
  providerConfigs: Record<string, Saved>;
}
type Settings = Record<string, unknown> & Partial<Models>;

export const MARK: string;
/** Where the keys of the providers go that have one place for everybody. */
export const HOMES: Record<string, string>;
export function lentModels(settings?: Settings | null): Models;
export function wantedIn(text: string | null | undefined): string | undefined;
export function keyFor(settings: Settings | null | undefined, provider: string, origin: string): string | null;
export function withLent(own: Settings | null | undefined, lent: Models): Settings | null | undefined;
export function withoutLent(written: Settings, lent: Models): Settings;

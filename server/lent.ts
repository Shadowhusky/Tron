// The models of the app on devices that are signed in. See shared/lent.cjs.
import * as lent from "../shared/lent.cjs";
import { askApp, inApp } from "./desktop.js";

type Settings = Record<string, unknown>;
type Kept = { update(change: (own: Settings | undefined) => Settings): Promise<boolean> };
const NONE: lent.Models = { providerConfigs: {} };
const models = () => (inApp ? askApp<lent.Models>("app.models").catch(() => NONE) : Promise.resolve(NONE));

export const settingsWith = async (own: Settings | null | undefined) => lent.withLent(own, await models());
/** Changes them as the device sees them. */
export async function changeSettings(file: Kept, change: (seen: Settings) => Settings) {
  const given = await models();
  return file.update((own) => lent.withoutLent(change(lent.withLent(own, given) ?? {}), given));
}

/** Puts the key of this computer in the place of its mark. Everything else stays as it is. */
export async function withKey<T extends string | undefined>(text: T, address: string): Promise<T> {
  const provider = lent.wantedIn(text);
  if (!inApp || !provider) return text;
  const key = await askApp<string | null>("app.key", { provider, origin: new URL(address).origin });
  if (!key) throw new Error("The key for this model is no longer on that computer.");
  return text!.replace(lent.MARK + provider, () => key) as T;
}

/** The same for a question about a server that has its own address. */
export const withItsKey = async <T extends { apiKey?: string; baseUrl?: string }>(asked: T): Promise<T> =>
  asked?.baseUrl ? { ...asked, apiKey: await withKey(asked.apiKey, asked.baseUrl) } : asked;

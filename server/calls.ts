// Calls the devices that asked for it, through the push service of their browser, also when no page of Tron is open there.
import { createHash } from "crypto";
import type stores from "../shared/stores.cjs";
import { makeKeys, push, type Keys, type Subscription } from "../shared/webPush.cjs";
import type { Event } from "./attention.js";

/** Whom a push service can ask about these messages. */
const CONTACT = "https://tronai.dev";
/** What nobody has seen for so long is old. */
const LASTS = 4 * 3600;
const LONGEST_NAME = 120;

interface Wanted extends Subscription {
  /** Where its page comes from, which is what a call opens. */
  origin: string;
}
interface Kept {
  keys: Keys;
  devices: Record<string, Wanted>;
}

const decoded = (value: unknown) => (typeof value === "string" && /^[\w-]+$/.test(value) ? Buffer.from(value, "base64url") : Buffer.alloc(0));
/** Push services speak HTTPS. Tests bring one of their own on this computer. */
const isService = (url: string) => URL.canParse(url) && (new URL(url).protocol === "https:" || /^http:\/\/127\.0\.0\.1:/.test(url));

function readWanted(about: unknown): Wanted {
  const { endpoint, keys, origin } = (about ?? {}) as Partial<Wanted>;
  const isWhole = typeof endpoint === "string" && endpoint.length < 2_000 && isService(endpoint) && decoded(keys?.p256dh).length === 65 && decoded(keys?.auth).length === 16;
  if (!isWhole || typeof origin !== "string" || !URL.canParse(origin)) throw new Error("This browser gave no address for calls.");
  return { endpoint, keys: { p256dh: keys!.p256dh, auth: keys!.auth }, origin: new URL(origin).origin };
}

const WORDS = { needs: "Needs you", finished: "Has finished" };
const minutes = (ms: number) => Math.round(ms / 60_000);
const lasted = (ms: number) => (ms < 60_000 ? `${Math.round(ms / 1000)} s` : minutes(ms) < 60 ? `${minutes(ms)} min` : `${Math.floor(minutes(ms) / 60)} h ${minutes(ms) % 60} min`);
const LONGEST_WORDS = 300;
const outcome = ({ what, command }: Event) => (command ? `${command.code ? "Failed" : "Done"} after ${lasted(command.ms)}` : WORDS[what]);

export class Calls {
  #file: stores.KeptFile<Kept>;

  constructor(file: stores.KeptFile<Kept>) {
    this.#file = file;
  }

  #read = async (): Promise<Partial<Kept> & Pick<Kept, "devices">> => (await this.#file.read()) ?? { devices: {} };

  /** What a browser needs before it lets anybody call. It stays the same, or every device would have to ask again. */
  async key() {
    const { keys } = await this.#read();
    if (keys) return keys.publicKey;
    const made = makeKeys();
    await this.#file.update((kept) => kept ?? { keys: made, devices: {} });
    return (await this.#read()).keys!.publicKey;
  }

  async want(device: string, about: unknown) {
    const wanted = readWanted(about);
    await this.key();
    await this.#file.update((kept) => ({ ...kept!, devices: { ...kept!.devices, [device]: wanted } }));
  }

  /** The first one comes at once, so that whoever turned them on knows how they look, and that they arrive. */
  welcome(device: string, host: string) {
    return this.#send(device, "welcome", { title: "Notifications are on", body: `This is how ${host || "your computer"} calls you.`, address: "" }, 0);
  }

  async forget(device: string) {
    const { devices } = await this.#read();
    if (!(device in devices)) return;
    await this.#file.update((kept) => ({ ...kept!, devices: Object.fromEntries(Object.entries(kept!.devices).filter(([id]) => id !== device)) }));
  }

  async wanting() {
    return Object.keys((await this.#read()).devices);
  }

  /** `waiting` is how many agents wait in all, for the number on the icon. */
  call(device: string, event: Event, { host, waiting }: { host: string; waiting: number }) {
    const { id, name, asks, says } = event;
    const words = asks || says;
    const body = words ? `${words.slice(0, LONGEST_WORDS)}${host ? `\nOn ${host}` : ""}` : `${outcome(event)}${host ? ` on ${host}` : ""}`;
    return this.#send(device, id, { title: name.trim().split("\n")[0].slice(0, LONGEST_NAME), body, address: `#session=${encodeURIComponent(id)}` }, waiting);
  }

  /** Of messages with the same `tag` a device shows only the last one. */
  async #send(device: string, tag: string, { title, body, address }: { title: string; body: string; address: string }, waiting: number) {
    const { keys, devices } = await this.#read();
    if (!keys || !devices[device]) return;
    const { origin, ...subscription } = devices[device];
    const app_badge = String(waiting);
    const notification = { title, body, navigate: `${origin}/${address}`, tag, renotify: true, app_badge };
    const topic = createHash("sha256").update(tag).digest("base64url").slice(0, 32);
    try {
      // Safari shows this form by itself, and every other browser with the help of sw.js.
      const answer = await push(subscription, JSON.stringify({ web_push: 8030, notification, app_badge }), keys, { contact: CONTACT, lasts: LASTS, topic });
      if (answer === "gone") await this.forget(device);
    } catch (error) {
      console.error(`[Tron Web] A device could not be called: ${(error as Error).message}`);
    }
  }
}

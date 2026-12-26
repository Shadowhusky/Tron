import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from "crypto";
import fs from "fs";
import { isIP } from "net";
import files from "../shared/files.cjs";
import type stores from "../shared/stores.cjs";

const KINDS = ["phone", "tablet", "computer", "tron"] as const;

export interface Device {
  id: string;
  name: string;
  kind: (typeof KINDS)[number];
  /** The hash of its token. Only the device has the token itself. */
  token: string;
  added: number;
  seen: number;
  /** Came in with the password of the server and has to leave when that changes. */
  password?: string;
}

const hash = (text: string) => createHash("sha256").update(text).digest("hex");
const keyed = (key: string, text: string) => createHmac("sha256", key).update(text).digest("hex");
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
/** Takes equally long whatever was typed. */
export const matches = (typed: string, secret: string) => same(hash(typed), hash(secret));

/** Devices give themselves a name, so it is made harmless: one short line. */
function tidyName(name: unknown) {
  const line = typeof name === "string" ? name.replace(/[\p{C}\p{Zl}\p{Zp}\s]+/gu, " ").trim() : "";
  return [...line].slice(0, 40).join("") || "A browser";
}

/** The devices that may use this computer. */
export class Devices {
  #file: stores.KeptFile<Device[]>;
  #password: string;

  constructor(file: stores.KeptFile<Device[]>, password = "") {
    this.#file = file;
    this.#password = password;
  }

  /** Changing the password of the server signs out who came in with the old one. */
  #isIn = (device: Device) => !device.password || (!!this.#password && same(device.password, keyed(this.#password, device.token)));

  async list() {
    return ((await this.#file.read()) ?? []).filter(this.#isIn);
  }

  async find(token: unknown) {
    if (typeof token !== "string" || !token) return undefined;
    const wanted = hash(token);
    return (await this.list()).find((device) => device.token === wanted);
  }

  /** The token is told once, here. A page can bring one that it has just made, and then it knows it also when this gets lost. */
  async add(about: { name?: unknown; kind?: unknown } | undefined, withPassword = false, made?: unknown) {
    const token = typeof made === "string" && /^[\w-]{43}$/.test(made) ? made : randomBytes(32).toString("base64url");
    const now = Date.now();
    const device: Device = {
      id: randomBytes(16).toString("hex"),
      name: tidyName(about?.name),
      kind: KINDS.find((kind) => kind === about?.kind) ?? "computer",
      token: hash(token),
      added: now,
      seen: now,
    };
    if (withPassword) device.password = keyed(this.#password, device.token);
    await this.#file.update((all = []) => [...all, device]);
    return { device, token };
  }

  /** The device that was removed, if it was still there. */
  async remove(id: string) {
    let gone: Device | undefined;
    await this.#file.update((all = []) => {
      gone = all.find((device) => device.id === id);
      return all.filter((device) => device !== gone);
    });
    return gone;
  }

  async seen(id: string, now = Date.now()) {
    await this.#file.update((all = []) => all.map((device) => (device.id === id ? { ...device, seen: now } : device)));
  }
}

/** Without letters and digits that look like others. */
const LETTERS = "ACDEFGHJKMNPQRTUVWXY34679";
const LENGTH = 8;
const LASTS = 10 * 60_000;
const TRIES = 10;

/**
 * The one code that lets a device in. It is in a file, so `npm run pair` can make one for a
 * server that is already running. The file holds only a hash.
 */
export class OneCode {
  #file: string;
  #wrong = { with: "", times: 0 };

  constructor(file: string) {
    this.#file = file;
  }

  make() {
    const code = Array.from({ length: LENGTH }, () => LETTERS[randomInt(LETTERS.length)]).join("");
    const salt = randomBytes(16).toString("hex");
    const until = Date.now() + LASTS;
    files.writeFile(this.#file, JSON.stringify({ salt, hash: keyed(salt, code), until }));
    return { code, until };
  }

  /** The right code works once. Nothing here waits, so two devices cannot use the same one. */
  take(typed: string): "right" | "wrong" | "gone" {
    const kept = files.readJson<{ salt: string; hash: string; until: number }>(this.#file);
    if (!kept || kept.until < Date.now()) return this.#end("gone");
    if (same(keyed(kept.salt, typed.toUpperCase().replace(/[^A-Z0-9]/g, "")), kept.hash)) return this.#end("right");
    if (this.#wrong.with !== kept.hash) this.#wrong = { with: kept.hash, times: 0 };
    return ++this.#wrong.times < TRIES ? "wrong" : this.#end("gone");
  }

  /** Whoever removes the file has used the code. */
  #end(how: "right" | "gone") {
    try {
      fs.unlinkSync(this.#file);
      return how;
    } catch {
      return "gone";
    }
  }
}

const LONGEST_WAIT = 60_000;
const REMEMBERED = 15 * 60_000;
const MOST_CALLERS = 5_000;
const TOGETHER = 30;

/** Makes whoever guesses wait, twice as long after each wrong try. */
export class Patience {
  #callers = new Map<string, { times: number; until: number }>();
  /** The last wrong tries of everybody, for those who guess from many places at once. */
  #together: number[] = [];

  /** How many seconds are left, or 0. */
  wait(caller: string, now = Date.now()) {
    const own = (this.#callers.get(caller)?.until ?? 0) - now;
    const all = this.#together.length < TOGETHER ? 0 : this.#together[0] + 60_000 - now;
    return Math.max(0, Math.ceil(Math.max(own, all) / 1000));
  }

  wrong(caller: string, now = Date.now()) {
    const before = this.#callers.get(caller);
    const times = before && now - before.until < REMEMBERED ? before.times + 1 : 1;
    this.#callers.delete(caller);
    this.#callers.set(caller, { times, until: now + Math.min(LONGEST_WAIT, 1000 * 2 ** (times - 1)) });
    if (this.#callers.size > MOST_CALLERS) this.#callers.delete(this.#callers.keys().next().value!);
    this.#together = [...this.#together, now].slice(-TOGETHER);
  }

  right(caller: string) {
    this.#callers.delete(caller);
  }
}

/**
 * Where a request comes from. A proxy on this computer says so, and nobody else is believed.
 * One home can have more IPv6 addresses than anyone could count, so its network counts as one.
 */
export function callerOf(peer = "", forwardedFor: string | string[] = "") {
  const plain = (address: string) => address.trim().replace(/^::ffff:(?=\d+\.)/i, "");
  const from = plain(peer);
  const said = plain(String(forwardedFor).split(",").pop()!);
  const address = isIP(said) && (from === "::1" || from.startsWith("127.")) ? said : from;
  if (isIP(address) !== 6) return address;
  const [left, right] = address.split("%")[0].split("::").map((half) => half.split(":").filter(Boolean));
  const groups = right ? [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right] : left;
  return groups.slice(0, 4).map((group) => parseInt(group, 16).toString(16)).join(":");
}

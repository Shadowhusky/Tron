import { IPC } from "../constants/ipc";

/** What a server asks for before it does anything. Null where everybody may come in. */
export type Needs = "code" | "password" | null;

/** Why somebody is not in yet. `wait` is in seconds. */
export interface Refusal {
  why: "wrong" | "gone" | "removed" | "slow" | "away";
  wait?: number;
  /** When trying again makes sense. */
  until?: number;
}

/** What a device is called in the list of the computer it signs in to. */
export interface Introduction {
  name: string;
  kind: "phone" | "tablet" | "computer" | "tron";
}

const BROWSERS: [RegExp, string][] = [
  [/Edg/, "Edge"],
  [/OPR\//, "Opera"],
  [/Firefox|FxiOS/, "Firefox"],
  [/Chrome|CriOS/, "Chrome"],
  [/Safari/, "Safari"],
];
const SYSTEMS: [RegExp, string][] = [
  [/Macintosh/, "a Mac"],
  [/Windows/, "Windows"],
  [/CrOS/, "a Chromebook"],
  [/Linux/, "Linux"],
];

/** An iPad says that it is a Mac, but can be touched. */
export function describeBrowser({ userAgent, maxTouchPoints }: Pick<Navigator, "userAgent" | "maxTouchPoints">): Introduction {
  const nameIn = (names: [RegExp, string][]) => names.find(([is]) => is.test(userAgent))?.[1];
  if (/iPhone|iPod/.test(userAgent)) return { name: "iPhone", kind: "phone" };
  if (/iPad/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1)) return { name: "iPad", kind: "tablet" };
  if (/Android/.test(userAgent)) return /Mobile/.test(userAgent) ? { name: "Android phone", kind: "phone" } : { name: "Android tablet", kind: "tablet" };
  const system = nameIn(SYSTEMS);
  return { name: `${nameIn(BROWSERS) ?? "A browser"}${system ? ` on ${system}` : ""}`, kind: "computer" };
}

export const CODE_LENGTH = 8;

/** A code however it was typed or copied, also with the address it belongs to. */
export const readCode = (text: string) =>
  text.replace(/^.*#/s, "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, CODE_LENGTH);

/** In two halves, as it is shown everywhere. */
export const showCode = (code: string) => code.replace(/^(.{4})(?=.)/, "$1 ");

/** The code at the end of an address, or nothing. It stands behind the #, which no browser sends to a server. */
export const codeInAddress = (hash: string) => (/^#[A-Z0-9]{4}(%20|[ -])?[A-Z0-9]{4}$/i.test(hash) ? readCode(hash.replace("%20", "")) : "");

/**
 * Waits up to this long are sat out quietly, and the same code goes once more: a right code typed just after
 * a wrong one gets in. Longer ones come only after several wrong tries in a row (1, 2, 4, then 8 seconds) or
 * many from everywhere, so "Too many tries" is then true.
 */
const SHORT_WAIT = 4;
export const waitsBriefly = (refusal?: Refusal): refusal is Refusal & { wait: number } =>
  refusal?.why === "slow" && (refusal.wait ?? 0) <= SHORT_WAIT;

/** What to say about it. Nothing for a device that was removed: it signs in like any other. */
export function explainRefusal({ why, wait }: Refusal, needs: Needs) {
  if (why === "wrong") return needs === "password" ? "That is not the password." : "That is not the code.";
  if (why === "gone") return "That code has run out. Make a new one.";
  if (why === "slow") return `Too many tries. Wait ${wait} ${wait === 1 ? "second" : "seconds"}, then try again.`;
  return why === "away" ? "No answer. Check that Tron is still open there." : "";
}

/** The other computer wants to see a code or its password first. */
export class SignInNeeded extends Error {
  readonly needs: "code" | "password";
  readonly refusal?: Refusal;
  readonly host: string;
  /** Tron runs there with its settings, and not only its server. */
  readonly app: boolean;

  constructor({ host = "", needs, app = true }: { host?: string; needs: "code" | "password"; app?: boolean }, refusal?: Refusal) {
    super(`${host || "That computer"} asks for ${needs === "code" ? "a code" : "its password"} first.`);
    this.host = host;
    this.needs = needs;
    this.app = app;
    this.refusal = refusal;
  }
}

/** Where somebody finds what another computer asks for. */
export function whereToFind({ host, needs, app }: SignInNeeded) {
  const there = host || "That computer";
  if (needs === "password") return `${there} asks for its password.`;
  return app
    ? `${there} asks for a code. Open Settings there, then Remote access, and press Add a device.`
    : `${there} asks for a code. Run npm run pair there, or press Add a device on a device that is signed in.`;
}

/** How this computer introduces itself to another one, which lists it under that name. */
export const introduceTron = (): Promise<Introduction> =>
  Promise.resolve(window.electron?.ipcRenderer?.invoke(IPC.DEVICES_SELF)).then(
    (self) => (self?.name ? self : { name: "Tron", kind: "tron" }),
    () => ({ name: "Tron", kind: "tron" }),
  );

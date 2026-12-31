import { randomUUID } from "crypto";
import type { RequestHandler, Response } from "express";
import type http from "http";
import path from "path";
import { WebSocket } from "ws";
import { callerOf, Devices, matches, OneCode, Patience, type Device } from "./devices.js";
import { inApp } from "./desktop.js";
import { gateFrom } from "./gate.js";
import { folderOf, ONLY_PAGE, takeOver } from "./pages.js";
import { dataDir, keptFile } from "./storage.js";

/** What somebody may send before they are in, and how long they may take. */
const STRANGER = { bytes: 8_192, ms: 10_000 };
/** Tron before 1.13 does not sign in, and is told so. Its messages can be longer. */
const OLD_CLIENT = { bytes: 1_048_576 };
const MOST_STRANGERS = { all: 500, fromOnePlace: 50 };

export const codeFile = path.join(dataDir, "sign-in-code.json");

export interface Guest {
  /** Where its things are kept. */
  device: string;
  /** The tab that asks, when it was here before. */
  page?: string;
  /** Another one each time a page is loaded, which tells a tab from its copy. */
  visit?: string;
  /** For a device that has just been let in. It is not told again. */
  token?: string;
  /** It was just loaded, and takes what it would ask first along with the greeting. */
  isNew?: boolean;
}

type Refusal = { why: "wrong" | "gone" | "removed" } | { why: "slow"; wait: number };
type Message = Record<string, unknown>;

interface House {
  gateway: boolean;
  /** Said to everybody who connects. */
  greeting: { mode: string; sshOnly: boolean; host?: string; app: boolean; program?: string };
  /** A device was let in, or a known one has used a code. */
  onJoin: (device: Device) => void;
}

const parse = (raw: unknown): Message | null => {
  try {
    const message = JSON.parse(String(raw));
    return message && typeof message === "object" ? message : null;
  } catch {
    return null;
  }
};
/** What somebody says first, or null. Pages that have been here before don't wait until they are asked, so this listens from the start. */
export const firstWords = (ws: WebSocket) =>
  new Promise<Message | null>((resolve) => {
    // What is short on its way can be very long once it is unpacked.
    ws.once("message", (raw: Buffer) => resolve(raw.length <= STRANGER.bytes ? parse(raw) : null));
    ws.once("close", () => resolve(null));
  });
/** Whether a page that asks was served from here. */
function isOwnPage({ headers }: http.IncomingMessage) {
  const { origin = "", host, "x-forwarded-host": forwarded } = headers;
  return URL.canParse(origin) && [host, String(forwarded).split(",")[0].trim()].includes(new URL(origin).host);
}
/** Where a browser brings its cookie, and nowhere else: one is sent to every port of a computer. */
export const KNOWN_AT = "/api/device";
/** As long as browsers keep one. */
const KNOWN_FOR = 400 * 86_400;
const cookieIn = (all = "", name: string) => all.split("; ").find((one) => one.startsWith(`${name}=`))?.slice(name.length + 1);
const text = (value: unknown, most: number) => (typeof value === "string" && value.length <= most ? value : "");

export function openDoor({ gateway, greeting, onJoin }: House) {
  const gate = gateFrom(process.env, { inApp, gateway });
  // Terminals inherit the environment.
  delete process.env.TRON_PASSWORD;

  const devices = new Devices(keptFile<Device[]>("devices.json"), gate.password);
  const code = new OneCode(codeFile);
  const patience = new Patience();
  const strangers = new Map<WebSocket, string>();
  const requests = new Map<Response, string>();

  const say = (ws: WebSocket, message: Message) => ws.readyState === WebSocket.OPEN && ws.send(JSON.stringify(message));

  function refuse(ws: WebSocket, refusal: Refusal) {
    say(ws, { type: "refused", ...refusal });
    ws.close(4001, refusal.why);
    setTimeout(() => ws.terminate(), 1000);
  }

  /** Cuts a connection that sends too much at once or, with a limit, takes too long. */
  function watch(ws: WebSocket, req: http.IncomingMessage, { bytes, ms }: { bytes: number; ms?: number }) {
    let sent = 0;
    const count = (chunk: Buffer) => {
      if ((sent += chunk.length) > bytes) ws.terminate();
    };
    const read = () => void (sent = 0);
    const timer = ms ? setTimeout(() => ws.terminate(), ms) : undefined;
    req.socket.on("data", count);
    if (!ms) ws.on("message", read);
    const stop = () => {
      clearTimeout(timer);
      req.socket.off("data", count);
      strangers.delete(ws);
    };
    ws.once("close", stop);
    return stop;
  }

  async function signIn(first: Message, caller: string): Promise<{ device: Device; token?: string; joins: boolean } | Refusal> {
    const typed = text(first.code, 1_000);
    const known = await devices.find(first.token);
    if (known) return { device: known, joins: !!typed && gate.codes && code.take(typed) === "right" };
    // The code has let it in before, and the page has not heard of that.
    const isBack = await devices.find(first.newToken);
    if (isBack) return { device: isBack, token: String(first.newToken), joins: false };
    if (!typed) return { why: "removed" };
    const wait = patience.wait(caller);
    if (wait) return { why: "slow", wait };

    const isPassword = !!gate.password && matches(typed, gate.password);
    const how = isPassword ? "right" : gate.codes ? code.take(typed) : "wrong";
    if (how !== "right") {
      patience.wrong(caller);
      return { why: gate.password ? "wrong" : how };
    }
    patience.right(caller);
    return { ...(await devices.add(first.device as Message | undefined, isPassword, first.newToken)), joins: true };
  }

  /** It cannot show a page to sign in, so it gets words that it shows where its terminal would be. */
  function turnAway(ws: WebSocket, req: http.IncomingMessage) {
    const isPage = isOwnPage(req);
    const there = greeting.host ?? "the server";
    const words = isPage
      ? `There is a new version of Tron on ${there}. Load this page again to sign in.`
      : `Only devices that are signed in can use ${there}. Update Tron on this computer to sign in.`;
    say(ws, { type: "mode", ...greeting });
    ws.on("message", (raw) => {
      const { type, id, channel, data } = parse(raw) ?? {};
      if (type === "ping") say(ws, { type: "pong" });
      if (type !== "invoke") return;
      if (!isPage || channel !== "terminal.create") return say(ws, { type: "invoke-response", id, error: words });
      const sessionId = (data as Message | undefined)?.reconnectId ?? randomUUID();
      say(ws, { type: "invoke-response", id, result: { sessionId, reconnected: false } });
      say(ws, { type: "event", channel: "terminal.incomingData", data: { id: sessionId, data: `\r\n${words}\r\n` } });
    });
  }

  /** Who is calling, or null for somebody who was not let in. Their connection is closed. */
  async function letIn(ws: WebSocket, req: http.IncomingMessage, words: ReturnType<typeof firstWords>): Promise<Guest | null> {
    const asked = new URL(req.url ?? "", "http://tron").searchParams;
    const client = text(asked.get("token"), 200);
    const isOld = asked.get("v") !== "2";
    if (isOld && !gate.needs) return { device: folderOf(client || randomUUID()), page: ONLY_PAGE };

    const caller = callerOf(req.socket.remoteAddress, req.headers["x-forwarded-for"]);
    const fromThere = [...strangers.values()].filter((other) => other === caller).length;
    if (strangers.size >= MOST_STRANGERS.all || fromThere >= MOST_STRANGERS.fromOnePlace) {
      ws.terminate();
      return null;
    }
    strangers.set(ws, caller);
    const isKnown = watch(ws, req, isOld ? OLD_CLIENT : STRANGER);
    if (isOld) {
      turnAway(ws, req);
      return null;
    }

    say(ws, { type: "signin", host: greeting.host, needs: gate.needs, app: inApp });
    const first = await words;
    if (first?.type !== "signin") {
      ws.terminate();
      return null;
    }
    const page = text(first.page, 64);
    const tab = { page: /^[\w-]+$/.test(page) ? page : undefined, visit: text(first.visit, 64), isNew: first.isNew === true };
    if (!gate.needs) {
      isKnown();
      return { device: folderOf(client || randomUUID()), ...tab };
    }

    const result = await signIn(first, caller);
    if ("why" in result) {
      refuse(ws, result);
      return null;
    }
    const { device, token, joins } = result;
    if (ws.readyState !== WebSocket.OPEN) {
      // It never heard its token, unless it has made that itself.
      if (token && token !== first.newToken) await devices.remove(device.id);
      else if (joins) onJoin(device);
      return null;
    }
    isKnown();
    if (token) takeOver(client, device.id);
    if (joins) onJoin(device);
    return { device: device.id, token, ...tab };
  }

  /** For everything under `/api`. The page itself, its scripts and its fonts are for everybody. */
  const guard: RequestHandler = async (req, res, next) => {
    if (!gate.needs) return next();
    const device = await devices.find(req.headers["x-tron-token"]);
    if (!device) return void res.status(401).json({ error: "This device has to sign in first." });
    delete req.headers["x-tron-token"];
    res.locals.device = device.id;
    requests.set(res, device.id);
    res.once("close", () => requests.delete(res));
    next();
  };

  /**
   * Keeps the token also in a cookie, and gives it back to a page that has lost its own. Safari empties the storage of a
   * page after a week without it, and an app on the home screen starts with an empty one, but with the cookies.
   */
  const know: RequestHandler = async (req, res) => {
    if (!gate.needs || !isOwnPage(req)) return void res.status(204).end();
    const { protocol, port } = new URL(req.headers.origin!);
    const isSecure = protocol === "https:";
    const name = `tron-${isSecure ? "https" : "http"}-${port || "usual"}`;
    const own = String(req.headers["x-tron-token"] ?? "");
    const kept = cookieIn(req.headers.cookie, name);
    const isKnown = !!(await devices.find(own));
    const token = isKnown ? own : (await devices.find(kept)) ? kept : "";
    if (token || kept) res.setHeader("Set-Cookie", `${name}=${token}; Path=${KNOWN_AT}; Max-Age=${token ? KNOWN_FOR : 0}; HttpOnly; SameSite=Strict${isSecure ? "; Secure" : ""}`);
    res.setHeader("Cache-Control", "no-store");
    if (isKnown || !token) res.status(204).end();
    else res.json({ token });
  };

  /** Ends what a device that was removed is still being sent. */
  function hangUp(device: string) {
    for (const [res, id] of requests) if (id === device) res.destroy();
  }

  return { gate, devices, code, letIn, refuse, guard, know, hangUp };
}

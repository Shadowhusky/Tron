// Pages that a program serves to its own computer only, like a dev server on localhost, for devices that are signed in.
// Each program gets a port of its own on the network. It lets in who comes with a ticket from Tron, and nobody else.
import { randomBytes } from "crypto";
import http, { type IncomingHttpHeaders, type IncomingMessage, type OutgoingHttpHeaders, type ServerResponse } from "http";
import https from "https";
import net, { type Socket } from "net";
import type { Duplex } from "stream";
import { pipeline, Transform } from "stream";
import inPage from "../shared/inPage.cjs";
import { openFront } from "./secure.js";

/** Where a program listens, and what the page there takes for its own address. */
export interface Place {
  host: string;
  port: number;
  secure: boolean;
  /** `localhost:5173` */
  name: string;
}
type Certificate = { cert: string; key: string };
type Device = string;

const TICKETS = "/.tron/";
/** Behind each page, so that somebody who looks at it in Tron can point at something in it. */
const POINTER = `${TICKETS}pointer.js`;
const POINTER_TAG = `<script src="${POINTER}" async></script>`;
/** It listens to the page of Tron that has let this device in, and to nobody else. See shared/inPage.cjs. */
const pointer = (tron: string) => `(() => {
  const inPage = ${inPage};
  addEventListener("message", async ({ source, origin, data }) => {
    if (source !== parent || origin !== ${JSON.stringify(tron)} || data?.tron !== "point") return;
    const answer = await inPage(data.wish);
    source.postMessage({ tron: "pointed", id: data.id, answer }, origin);
  });
})();`;
const behind = (text: string) =>
  new Transform({
    transform: (chunk, _, done) => done(null, chunk),
    flush: (done) => done(null, text),
  });
/** The address of a page itself, and of nothing that it loads. */
const isForPage = ({ method, headers }: IncomingMessage) => method === "GET" && /^(document|iframe)$/.test(String(headers["sec-fetch-dest"] ?? (headers.accept?.includes("text/html") ? "document" : "")));
/** What browsers bring for Tron itself, here (see `know` in door.ts) and at the other ports. */
const OWN_COOKIE = /^tron-(?:\d+|https?-\w+)=/;
/** Time to press the link. */
const TICKET_MS = 10 * 60_000;
const ANSWER_MS = 2_000;
/** A phone keeps its connections for a while. */
const KEEP_MS = 65_000;
/** Nobody has asked for the page any more. */
const UNUSED_MS = 24 * 3_600_000;
/**
 * The same program gets the same port again, also after a restart, unless something else has it. Never its own number:
 * that may be free on another address of this computer, and once the program has ended localhost would lead to Tron.
 */
const usual = (port: number) => {
  const its = 40_000 + (port % 10_000);
  return its === port ? 0 : its;
};

const secret = () => randomBytes(24).toString("base64url");
const LOOPBACK = /^(?:localhost|127(?:\.\d{1,3}){3}|0\.0\.0\.0|\[?::1\]?)$/;

/** The program that an address on this computer belongs to. Null for every other address. */
export function placeOf(url: string): Place | null {
  if (!URL.canParse(url)) return null;
  const { protocol, hostname, port, host } = new URL(url);
  const secure = protocol === "https:";
  if ((!secure && protocol !== "http:") || !LOOPBACK.test(hostname)) return null;
  return { host: hostname === "0.0.0.0" ? "localhost" : hostname.replace(/^\[|\]$/g, ""), port: Number(port) || (secure ? 443 : 80), secure, name: host };
}

const answers = ({ host, port }: Place) =>
  new Promise<boolean>((resolve) => {
    const socket = net.connect({ host, port });
    const done = (is: boolean) => (socket.destroy(), resolve(is));
    socket.setTimeout(ANSWER_MS, () => done(false));
    socket.once("connect", () => done(true)).once("error", () => done(false));
  });

/** As a browser reads it, so that no letter in it can lead to another site. */
function withinSite(to: string | null) {
  const site = "http://tron";
  const { origin, pathname, search } = URL.canParse(to ?? "", site) ? new URL(to ?? "", site) : new URL(site);
  return origin === site ? pathname.replace(/^\/+/, "/") + search : "/";
}

const page = (title: string, text: string) =>
  `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title>` +
  `<style>:root{color-scheme:light dark}body{font:16px/1.5 system-ui;margin:20vh auto 0;max-width:24em;padding:0 24px}h1{font-size:20px;margin:0 0 8px}p{margin:0}</style><h1>${title}</h1><p>${text}</p>`;

/** Who comes, and the address of the page of Tron that they come from. */
interface Visitor {
  device: Device;
  tron?: string;
}
interface Guest extends Visitor {
  sockets: Set<Duplex>;
}

class Door {
  readonly port: Promise<number>;
  #place: Place;
  #cookie = "";
  #front: ReturnType<typeof openFront>;
  #tickets = new Map<string, Visitor & { until: number }>();
  /** Who has shown a ticket, by the secret in their cookie, with their open connections. */
  #guests = new Map<string, Guest>();
  #unused: NodeJS.Timeout;

  constructor(place: Place, host: string, certificate: Certificate | null, closed: () => void) {
    this.#place = place;
    this.#unused = setTimeout(() => (closed(), this.#front.front.close()), UNUSED_MS).unref();
    const own = http.createServer({ keepAliveTimeout: KEEP_MS }, (req, res) => this.#answer(req, res));
    own.on("upgrade", (req, socket, head) => this.#upgrade(req, socket, head));
    this.#front = openFront(own);
    if (certificate) this.#front.install(certificate);
    this.port = this.#listen(usual(place.port), host).catch(() => this.#listen(0, host));
  }

  async #listen(port: number, host: string) {
    const { front } = this.#front;
    await new Promise<void>((resolve, reject) => {
      front.once("error", reject);
      front.listen(port, host, () => (front.off("error", reject), resolve()));
    });
    const its = (front.address() as net.AddressInfo).port;
    this.#cookie = `tron-${its}`;
    return its;
  }

  install(certificate: Certificate) {
    this.#front.install(certificate);
  }

  ticket(visitor: Visitor) {
    this.#unused.refresh();
    const now = Date.now();
    for (const [ticket, { until }] of this.#tickets) if (until < now) this.#tickets.delete(ticket);
    const ticket = secret();
    this.#tickets.set(ticket, { ...visitor, until: now + TICKET_MS });
    return ticket;
  }

  /** A device that was removed loses what it has open. */
  putOut(device: Device) {
    for (const [ticket, its] of this.#tickets) if (its.device === device) this.#tickets.delete(ticket);
    for (const [key, guest] of this.#guests) {
      if (guest.device !== device) continue;
      this.#guests.delete(key);
      guest.sockets.forEach((socket) => socket.destroy());
    }
  }

  #guestOf({ headers }: IncomingMessage) {
    const key = headers.cookie?.split("; ").find((one) => one.startsWith(`${this.#cookie}=`))?.slice(this.#cookie.length + 1);
    return this.#guests.get(key ?? "");
  }

  #answer(req: IncomingMessage, res: ServerResponse) {
    const say = (status: number, title: string, text: string) => {
      if (res.headersSent) return void res.destroy();
      res.writeHead(status, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" }).end(page(title, text));
    };
    const { name } = this.#place;
    const guest = this.#guestOf(req);
    if (req.url === POINTER && guest?.tron) return void res.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "no-store" }).end(pointer(guest.tron));
    if (req.url?.startsWith(TICKETS)) {
      const asked = new URL(req.url, "http://tron");
      const visitor = guest ?? this.#admit(asked.pathname.slice(TICKETS.length));
      if (visitor) {
        const headers: OutgoingHttpHeaders = { Location: withinSite(asked.searchParams.get("to")), "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };
        if (!guest) headers["Set-Cookie"] = this.#welcome(visitor, isSecure(req));
        return void res.writeHead(302, headers).end();
      }
    }
    if (!guest) return say(403, "Open this from Tron", `Press the link to ${name} in Tron again. This address only works for a device that comes from there.`);

    this.#keep(guest, req.socket);
    const isPage = !!guest.tron && isForPage(req);
    const out = this.#ask(req, (answer) => {
      const headers = this.#back(answer.headers, req);
      const isPointable = isPage && /^text\/html\b/.test(answer.headers["content-type"] ?? "") && !answer.headers["content-encoding"];
      if (isPointable) delete headers["content-length"];
      res.writeHead(answer.statusCode ?? 502, answer.statusMessage, headers);
      if (isPointable) pipeline(answer, behind(POINTER_TAG), res, () => {});
      else pipeline(answer, res, () => {});
    }, isPage);
    out.on("error", () => say(502, `Nothing answers at ${name}`, "Start the server that should run there, then load this page again."));
    res.on("close", () => out.destroy());
    req.pipe(out);
  }

  /** To cut it when the device is removed. */
  #keep({ sockets }: Guest, socket: Duplex) {
    this.#unused.refresh();
    if (sockets.has(socket)) return;
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
  }

  #admit(ticket: string): Visitor | undefined {
    const visitor = this.#tickets.get(ticket);
    return visitor && visitor.until >= Date.now() ? visitor : undefined;
  }

  #welcome({ device, tron }: Visitor, secure: boolean) {
    const key = secret();
    this.#guests.set(key, { device, tron, sockets: new Set() });
    return `${this.#cookie}=${key}; Path=/; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}`;
  }

  #upgrade(req: IncomingMessage, socket: Duplex, head: Buffer) {
    const guest = this.#guestOf(req);
    socket.on("error", () => socket.destroy());
    if (!guest) return void socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
    this.#keep(guest, socket);
    const lines = ({ statusCode, statusMessage, rawHeaders }: IncomingMessage) =>
      [`HTTP/1.1 ${statusCode} ${statusMessage}`, ...rawHeaders.flatMap((name, i) => (i % 2 ? [] : [`${name}: ${rawHeaders[i + 1]}`]))].join("\r\n") + "\r\n\r\n";
    const out = this.#ask(req, (answer) => {
      socket.write(lines(answer));
      answer.pipe(socket);
    });
    out.on("upgrade", (answer: IncomingMessage, there: Socket, first: Buffer) => {
      socket.write(lines(answer));
      if (first.length) socket.write(first);
      if (head.length) there.write(head);
      there.on("error", () => socket.destroy()).on("close", () => socket.destroy());
      socket.on("close", () => there.destroy());
      there.pipe(socket).pipe(there);
    });
    out.on("error", () => socket.destroy());
    out.end();
  }

  /** Asks the program as a page would that runs on its own computer. `isPlain`: the answer may not be packed, because something goes behind it. */
  #ask(req: IncomingMessage, answered: (answer: IncomingMessage) => void, isPlain = false) {
    const { host, port, secure, name } = this.#place;
    const own = `${secure ? "https" : "http"}://${name}`;
    const headers: OutgoingHttpHeaders = { ...req.headers, host: name };
    const cookies = req.headers.cookie?.split("; ").filter((one) => !OWN_COOKIE.test(one)).join("; ");
    if (cookies) headers.cookie = cookies;
    else delete headers.cookie;
    if (isPlain) headers["accept-encoding"] = "identity";
    for (const header of ["origin", "referer"] as const) {
      const said = req.headers[header];
      if (said && URL.canParse(said) && new URL(said).host === req.headers.host) headers[header] = said.replace(/^https?:\/\/[^/]+/, own);
    }
    const options = { host, port, method: req.method, path: req.url, headers, rejectUnauthorized: false };
    return (secure ? https : http).request(options, answered);
  }

  /** What the program says about addresses is about its own computer. */
  #back(said: IncomingHttpHeaders, req: IncomingMessage) {
    const secure = isSecure(req);
    const headers: OutgoingHttpHeaders = { ...said };
    delete headers.connection;
    delete headers["transfer-encoding"];
    // It would hold for every port of this computer, Tron's included.
    delete headers["strict-transport-security"];
    const { location } = said;
    if (location && URL.canParse(location) && new URL(location).host === this.#place.name) headers.location = location.replace(/^https?:\/\/[^/]+\/?/, "/");
    if (said["set-cookie"]) {
      headers["set-cookie"] = said["set-cookie"].map((cookie) => {
        const everywhere = cookie.replace(/;\s*domain=[^;]*/i, "");
        return secure ? everywhere : everywhere.replace(/;\s*secure(?=;|$)/i, "").replace(/samesite=none/i, "SameSite=Lax");
      });
    }
    const policy = said["content-security-policy"];
    if (policy && !secure) headers["content-security-policy"] = String(policy).replace(/\s*upgrade-insecure-requests\s*;?/i, "");
    return headers;
  }
}

const isSecure = ({ socket }: IncomingMessage) => "encrypted" in socket;

export class Ports {
  #host: string;
  #certificate: Certificate | null = null;
  #doors = new Map<string, Door>();

  constructor(host: string) {
    this.#host = host;
  }

  /** The port on the network, and what opens it for this device. `tron`: where the page of Tron is that asks. */
  async open(place: Place, device: Device, tron?: string) {
    if (!(await answers(place))) throw new Error(`Nothing answers at ${place.name}. Start the server that should run there, then try again.`);
    const key = [place.host, place.port, place.secure, place.name].join(" ");
    const door = this.#doors.get(key) ?? new Door(place, this.#host, this.#certificate, () => this.#doors.delete(key));
    this.#doors.set(key, door);
    try {
      return { port: await door.port, ticket: door.ticket({ device, tron: tron && URL.canParse(tron) ? new URL(tron).origin : undefined }) };
    } catch (error) {
      this.#doors.delete(key);
      throw error;
    }
  }

  install(certificate: Certificate) {
    this.#certificate = certificate;
    this.#doors.forEach((door) => door.install(certificate));
  }

  putOut(device: Device) {
    this.#doors.forEach((door) => door.putOut(device));
  }
}

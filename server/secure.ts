// The address with HTTPS. Browsers give a page only there what a phone needs for calls: notifications, and the clipboard.
// It is the same port: whoever begins with TLS gets it, and every other address goes on as before.
import { X509Certificate } from "crypto";
import fs from "fs";
import http from "http";
import https from "https";
import net from "net";
import connections from "../shared/connections.cjs";

/** How every conversation in TLS begins. */
const HELLO = 22;
const MOST_PATIENT = 10_000;
/** A certificate lasts for 90 days, and Tailscale has a new one after 60. */
const AGAIN = { good: 12 * 3_600_000, bad: 10 * 60_000 };

export interface Secure {
  state: "off" | "asking" | "on" | "failed";
  /** What the computer is called there, without the port. */
  name?: string;
  trouble?: string;
  detail?: string;
}
type Found = Awaited<ReturnType<typeof connections.certificate>>;

/** Sends each connection to the server that understands it. Before there is a certificate, one with TLS ends at once. */
export function openFront(plain: http.Server) {
  const secure = https.createServer((req, res) => void plain.emit("request", req, res));
  secure.on("upgrade", (req, socket, head) => plain.emit("upgrade", req, socket, head));
  secure.on("tlsClientError", (_error, socket) => socket.destroy());
  let isReady = false;

  const front = net.createServer({ allowHalfOpen: true, noDelay: true }, (socket) => {
    const giveUp = () => void socket.destroy();
    socket.on("error", giveUp);
    socket.setTimeout(MOST_PATIENT, giveUp);
    socket.once("end", giveUp);
    socket.once("readable", () => {
      const first = socket.read(1) as Buffer | null;
      if (!first) return;
      socket.off("error", giveUp).off("end", giveUp).setTimeout(0).off("timeout", giveUp);
      socket.unshift(first);
      if (first[0] !== HELLO) plain.emit("connection", socket);
      else if (isReady) secure.emit("connection", socket);
      else giveUp();
    });
  });
  // They look after requests that never end from this moment on.
  front.on("listening", () => [plain, secure].forEach((server) => server.emit("listening")));

  return {
    front,
    install(certificate: { cert: string; key: string }) {
      secure.setSecureContext(certificate);
      isReady = true;
    },
  };
}

/** Files of the person's own, for a server that has another name. */
async function fromFiles(cert: string, key: string): Promise<Found> {
  try {
    const [own, secret] = await Promise.all([cert, key].map((file) => fs.promises.readFile(file, "utf8")));
    const name = /DNS:([^,\s]+)/.exec(new X509Certificate(own).subjectAltName ?? "")?.[1] ?? "";
    return { name, cert: own, key: secret };
  } catch (error) {
    return { trouble: "no-certificate", detail: (error as Error).message };
  }
}

/** Where the certificate comes from, or null for a server without one. */
export function certificateSource(env: NodeJS.ProcessEnv): (() => Promise<Found>) | null {
  const { TRON_HTTPS_CERT: cert, TRON_HTTPS_KEY: key, TRON_HTTPS: from } = env;
  if (cert && key) return () => fromFiles(cert, key);
  return /^(tailscale|1|true)$/i.test(from ?? "") ? connections.certificate : null;
}

/** Fetches it, and again in time. `changed` hears of every new state. */
export function keepCertificate(find: () => Promise<Found>, install: (certificate: { cert: string; key: string }) => void, changed: (secure: Secure) => void) {
  let now: Secure = { state: "asking" };
  let next: NodeJS.Timeout | undefined;
  const look = async () => {
    clearTimeout(next);
    const found = await find().catch((error: Error): Found => ({ trouble: "no-certificate", detail: error.message }));
    if ("cert" in found) {
      install(found);
      now = { state: "on", name: found.name };
      // One that was good a moment ago still is.
    } else if (now.state !== "on") now = { state: "failed", trouble: found.trouble, detail: found.detail };
    changed(now);
    clearTimeout(next);
    next = setTimeout(look, now.state === "on" ? AGAIN.good : AGAIN.bad).unref();
  };
  void look();
  return {
    get now() {
      return now;
    },
    /** For somebody who has just changed something at Tailscale. */
    again() {
      if (now.state === "asking") return;
      if (now.state !== "on") changed((now = { state: "asking" }));
      void look();
    },
  };
}

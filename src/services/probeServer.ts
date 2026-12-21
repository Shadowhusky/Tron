import { SignInNeeded, introduceTron, waitsBriefly, type Introduction, type Needs } from "./signIn";

export interface Probe {
  kind: string;
  /** What the computer calls itself. */
  host: string;
  /** One round trip. */
  ms: number;
  /** Given once, to a device that was let in just now. */
  token?: string;
}

/** What to sign in with. Without it the probe only looks whether Tron answers. */
export interface Pass {
  token?: string;
  code?: string;
}

const NOT_TRON = "Something answered there, but it is not Tron. Check the port.";
const pageOf = () => crypto.randomUUID?.() ?? Date.now().toString(36) + Math.random().toString(36).slice(2);

const pause = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const stop = () => (clearTimeout(timer), reject(new Error("Canceled.")));
    const timer = setTimeout(() => (signal?.removeEventListener("abort", stop), resolve()), ms);
    signal?.addEventListener("abort", stop, { once: true });
  });

/** Stops after the Tron handshake: no shell, no saved machine, no reconnect loop. */
export async function probeServer(origin: string, signal?: AbortSignal, pass?: Pass): Promise<Probe> {
  const device = pass?.code ? await introduceTron() : undefined;
  try {
    return await knock(origin, signal, pass, device);
  } catch (error) {
    if (!(error instanceof SignInNeeded) || !waitsBriefly(error.refusal)) throw error;
    await pause(error.refusal.wait * 1000, signal);
    return knock(origin, signal, pass, device);
  }
}

function knock(origin: string, signal: AbortSignal | undefined, pass: Pass | undefined, device?: Introduction): Promise<Probe> {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const url = new URL("/ws?v=2", origin);
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    const socket = new WebSocket(url);
    const opened = performance.now();
    let pinged = 0;
    let kind = "";
    let host = "";
    let needs: Needs = null;
    let app = true;
    let token: string | undefined;

    const end = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      socket.onmessage = socket.onerror = socket.onclose = null;
      socket.close();
    };
    const fail = (error: Error) => {
      end();
      reject(error);
    };
    const done = (ms: number) => {
      end();
      resolve({ kind, host, ms: Math.max(1, Math.round(ms)), token });
    };
    const abort = () => fail(new Error("Canceled."));
    let timer = setTimeout(() => fail(new Error("No answer from Tron there. Check the address and the port.")), 8000);

    signal?.addEventListener("abort", abort, { once: true });
    socket.onmessage = (event) => {
      let message: Record<string, unknown> | null = null;
      try {
        message = JSON.parse(event.data);
      } catch {
        return fail(new Error(NOT_TRON));
      }
      if (message?.type === "pong") return done(performance.now() - pinged);
      if (kind) return;
      if (message?.type === "signin") {
        host = typeof message.host === "string" ? message.host : "";
        needs = message.needs === "code" || message.needs === "password" ? message.needs : null;
        app = message.app !== false;
        // Opening took about two round trips.
        if (!pass) return void ((kind = "Tron"), done((performance.now() - opened) / 2));
        if (needs && !pass.token && !pass.code) return fail(new SignInNeeded({ host, needs, app }));
        return socket.send(JSON.stringify({ type: "signin", ...pass, page: pageOf(), visit: pageOf(), device }));
      }
      if (message?.type === "refused") return fail(new SignInNeeded({ host, needs: needs ?? "code", app }, message as never));
      if (message?.type !== "mode" || !["local", "gateway"].includes(String(message.mode))) return fail(new Error(NOT_TRON));
      kind = message.sshOnly ? "Tron, for SSH only" : message.mode === "gateway" ? "A Tron gateway" : "Tron";
      if (typeof message.host === "string") host = message.host;
      if (typeof message.token === "string") token = message.token;
      pinged = performance.now();
      clearTimeout(timer);
      const handshake = pinged - opened;
      timer = setTimeout(() => done(handshake), 1500);
      socket.send(JSON.stringify({ type: "ping" }));
    };
    socket.onclose = socket.onerror = () =>
      fail(new Error("Could not reach Tron there. Check the address, and that Tron is open on that computer."));
  });
}

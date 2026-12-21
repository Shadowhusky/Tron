export interface Probe {
  kind: string;
  /** One round trip. */
  ms: number;
}

const NOT_TRON = "Something answered there, but it is not Tron. Check the port.";

/** Stops after the Tron handshake: no shell, no saved machine, no reconnect loop. */
export function probeServer(origin: string, signal?: AbortSignal): Promise<Probe> {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const url = new URL("/ws", origin);
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    const socket = new WebSocket(url);
    const opened = performance.now();
    let pinged = 0;
    let kind = "";

    const end = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      socket.onmessage = socket.onerror = socket.onclose = null;
      socket.close();
    };
    const fail = (message: string) => {
      end();
      reject(new Error(message));
    };
    const done = (ms: number) => {
      end();
      resolve({ kind, ms: Math.max(1, Math.round(ms)) });
    };
    const abort = () => fail("Canceled.");
    let timer = setTimeout(() => fail("No answer from Tron there. Check the address and the port."), 8000);

    signal?.addEventListener("abort", abort, { once: true });
    socket.onmessage = (event) => {
      let message: { type?: string; mode?: string; sshOnly?: boolean } | null = null;
      try {
        message = JSON.parse(event.data);
      } catch {
        return fail(NOT_TRON);
      }
      if (message?.type === "pong") return done(performance.now() - pinged);
      if (kind) return;
      if (message?.type !== "mode" || !["local", "gateway"].includes(message.mode ?? "")) return fail(NOT_TRON);
      kind = message.sshOnly ? "Tron, for SSH only" : message.mode === "gateway" ? "A Tron gateway" : "Tron";
      pinged = performance.now();
      clearTimeout(timer);
      const handshake = pinged - opened;
      timer = setTimeout(() => done(handshake), 1500);
      socket.send(JSON.stringify({ type: "ping" }));
    };
    socket.onclose = socket.onerror = () =>
      fail("Could not reach Tron there. Check the address, and that Tron is open on that computer.");
  });
}

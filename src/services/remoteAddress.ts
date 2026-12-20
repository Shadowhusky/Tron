export function remoteAddress(raw: string) {
  const value = raw.trim().replace(/^ws(s?):\/\//i, "http$1://");
  if (!value) return "";
  try {
    const u = new URL(value.includes("://") ? value : "http://" + value);
    if (
      !["http:", "https:"].includes(u.protocol) ||
      !u.host ||
      u.username ||
      u.password ||
      u.search ||
      u.hash ||
      !["/", "/ws", "/ws/"].includes(u.pathname)
    )
      return "";
    return u.origin;
  } catch {
    return "";
  }
}

// A test stops after the Tron handshake. It cannot allocate a PTY, persist a
// profile, or install a reconnect loop.
export function probeServer(
  origin: string,
  signal: AbortSignal,
): Promise<string> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const url = new URL("/ws", origin);
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    const started = performance.now();
    const socket = new WebSocket(url);
    const timer = setTimeout(
      () => finish("No Tron handshake after eight seconds."),
      8000,
    );
    const abort = () => finish("Connection test canceled.");
    function finish(error?: string, mode?: string) {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      socket.onmessage = socket.onerror = socket.onclose = null;
      socket.close();
      if (error) reject(new Error(error));
      else
        resolve(
          mode +
            " · " +
            Math.round(performance.now() - started) +
            " ms handshake",
        );
    }
    signal.addEventListener("abort", abort, { once: true });
    socket.onmessage = (e) => {
      try {
        const msg = JSON.parse(e.data);
        if (msg?.type === "mode" && ["local", "gateway"].includes(msg.mode)) {
          finish(
            undefined,
            msg.sshOnly
              ? "SSH-only host"
              : msg.mode === "gateway"
                ? "Tron gateway"
                : "Tron server",
          );
        } else finish("Unexpected response. Check that this is a Tron server.");
      } catch {
        finish("Invalid server response. Check the port.");
      }
    };
    socket.onclose = socket.onerror = () =>
      finish(
        "Unable to reach the server. Check the address, protocol and port.",
      );
  });
}

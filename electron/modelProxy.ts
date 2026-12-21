import { net, protocol } from "electron";
import { randomUUID } from "crypto";

/**
 * Model providers refuse requests from web pages, so the page sends them through here.
 * Only Tron's own page is told the address: a site shown in a pane must not get through.
 */
const key = randomUUID();
export const MODEL_PROXY = `tron://${key}/`;

protocol.registerSchemesAsPrivileged([
  { scheme: "tron", privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
]);

const DROPPED = /^(origin|referer|host|connection|content-length|accept-encoding|sec-.*)$/i;

const running = new Map<string, AbortController>();
export const stopModelRequests = () => running.forEach((request) => request.abort());

const open = (headers: Headers, asked?: string | null) => {
  headers.set("access-control-allow-origin", "*");
  headers.set("access-control-expose-headers", "*");
  if (asked) headers.set("access-control-allow-headers", asked);
  return headers;
};

/** Electron ends a stream of ours when the page stops reading, but not one that is only passed on. */
function handOver(body: ReadableStream<Uint8Array>, end: () => void) {
  const reader = body.getReader();
  return new ReadableStream<Uint8Array>({
    async pull(out) {
      const { done, value } = await reader.read();
      if (!done) return out.enqueue(value);
      end();
      out.close();
    },
    cancel: end,
  });
}

async function ask(request: Request, id: string, to: string) {
  const stop = new AbortController();
  running.set(id, stop);
  const end = () => {
    stop.abort();
    running.delete(id);
  };
  const headers = new Headers();
  request.headers.forEach((value, name) => { if (!DROPPED.test(name)) headers.set(name, value); });
  try {
    const body = request.method === "GET" || request.method === "HEAD" ? undefined : await request.arrayBuffer();
    const answer = await net.fetch(to, { method: request.method, headers, body, signal: stop.signal, credentials: "omit", bypassCustomProtocolHandlers: true });
    const passed = open(new Headers(answer.headers));
    passed.delete("content-encoding");
    passed.delete("content-length");
    if (!answer.body) end();
    return new Response(answer.body && handOver(answer.body, end), { status: answer.status, statusText: answer.statusText, headers: passed });
  } catch {
    end();
    return Response.error();
  }
}

export function serveModelProxy() {
  protocol.handle("tron", async (request) => {
    const { host, searchParams } = new URL(request.url);
    const id = searchParams.get("id") ?? "";
    const to = searchParams.get("to") ?? "";
    if (host !== key) return new Response(null, { status: 403 });
    if (searchParams.has("stop")) running.get(id)?.abort();
    else if (request.method !== "OPTIONS") return /^https?:\/\//i.test(to) ? ask(request, id, to) : new Response(null, { status: 403 });
    return new Response(null, { status: 204, headers: open(new Headers(), request.headers.get("access-control-request-headers")) });
  });
}

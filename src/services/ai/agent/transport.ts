import type { Block } from "../claude";
import type { Answer } from "../messages";
import { isThought } from "./kept";

/** Nothing came from the model in time, or the connection broke while it answered. */
export type Silence = "" | "silent" | "broken";

/** "90 seconds", "5 minutes". */
export const spoken = (ms: number) => {
  const [n, unit] = ms >= 60_000 && ms % 60_000 === 0 ? [ms / 60_000, "minute"] : [Math.round(ms / 1000), "second"];
  return `${n} ${unit}${n === 1 ? "" : "s"}`;
};

/** Transport failures have different recovery rules from tool failures. Only
 * retry model requests, never replay a shell or file operation here. */
export class ProviderFailure extends Error {
  readonly status: number;
  readonly retryAfterMs: number;
  readonly silence: Silence;
  /** How long nothing came, when the model went silent. */
  readonly waitedMs: number;
  constructor(message: string, status = 0, retryAfterMs = 0, silence: Silence = "", waitedMs = 0) {
    super(message);
    this.name = "ProviderFailure";
    this.status = status;
    this.retryAfterMs = retryAfterMs;
    this.silence = silence;
    this.waitedMs = waitedMs;
  }

  static silent(waitedMs: number) {
    return new ProviderFailure(`The model sent nothing for ${spoken(waitedMs)}.`, 0, 0, "silent", waitedMs);
  }

  static broken() {
    return new ProviderFailure("The connection to the model broke.", 0, 0, "broken");
  }

  static async from(response: Response) {
    const retry = response.headers.get("retry-after");
    const ms = retry
      ? /^\d+(\.\d+)?$/.test(retry)
        ? Number(retry) * 1000
        : Date.parse(retry) - Date.now()
      : 0;
    const body = await response.text().catch(() => "");
    let detail = body;
    try {
      const obj = JSON.parse(body);
      detail =
        obj.error?.message || obj.message || obj.error || response.statusText;
    } catch {
      /* plain text error */
    }
    const safe = String(detail)
      .replace(/(?:bearer\s+|sk-)[\w.-]+/gi, "[redacted]")
      .replace(/<[^>]*>/g, "")
      .slice(0, 300);
    return new ProviderFailure(
      `HTTP ${response.status} ${safe || response.statusText}`,
      response.status,
      Number.isFinite(ms) ? Math.max(0, ms) : 0,
    );
  }
}
export function retryDelay(
  error: unknown,
  attempt: number,
  jitter = Math.random(),
) {
  if (attempt > 2) return null;
  const retryAfter = error instanceof ProviderFailure ? error.retryAfterMs : 0;
  if (
    error instanceof ProviderFailure &&
    error.status &&
    ![408, 409, 425, 429, 500, 502, 503, 504, 529].includes(error.status)
  )
    return null;
  if (retryAfter > 30000) return null;
  const delay = Math.round(450 * 2 ** (attempt - 1) * (1 + jitter / 2));
  return Math.max(retryAfter, delay);
}

export function pause(ms: number, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal?.throwIfAborted();
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", abort);
      resolve();
    }, ms);
    function abort() {
      clearTimeout(timer);
      reject(signal?.reason);
    }
    signal?.addEventListener("abort", abort, { once: true });
  });
}

/** How long a model elsewhere may take to begin its answer. */
export const FAR = 90_000;
/** A model on this computer or network may first have to be loaded, which can take minutes. */
export const NEAR = 300_000;
/** How long an answer may pause. Reasoning models can think for minutes without sending anything. */
export const PAUSE = 300_000;

/** This computer, private networks, link-local addresses, Tailscale's range, names without a dot and .local names. */
export function isNearby(url: string): boolean {
  let host: string;
  try {
    host = new URL(url).hostname.replace(/^\[|\]$/g, "").toLowerCase();
  } catch {
    return false;
  }
  if (["localhost", "0.0.0.0", "::1", "::"].includes(host) || /\.(localhost|local)$/.test(host)) return true;
  if (!/[.:]/.test(host)) return true;
  const v4 = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(host);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127);
  }
  return /^(f[cd][0-9a-f]{2}|fe[89ab][0-9a-f]):/.test(host);
}

export const patienceFor = (url: string) => (isNearby(url) ? NEAR : FAR);

/** Bound time to first byte even for slow or dead compatible endpoints.
 * Body reads have a separate idle deadline that resets as data arrives. */
export async function fetchModel(
  url: string,
  init?: RequestInit,
  send: (url: string, init?: RequestInit) => Promise<Response> = fetch,
  patience = patienceFor(url),
) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(ProviderFailure.silent(patience)), patience);
  try {
    return await send(url, {
      ...init,
      signal: init?.signal
        ? AbortSignal.any([init.signal, controller.signal])
        : controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

/** Provider streams use UTF-8, NDJSON or SSE. Decode across arbitrary network
 * boundaries. Incomplete records must never turn into executable tool calls. */
export async function* modelLines(response: Response, idleMs = PAUSE) {
  if (!response.ok) throw await ProviderFailure.from(response);
  if (!response.body)
    throw new ProviderFailure("The provider returned no response body.");
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let rest = "",
    total = 0,
    ended = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    while (true) {
      const idle = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(ProviderFailure.silent(idleMs)), idleMs);
      });
      // A connection that breaks is a TypeError in browsers.
      const { done, value } = await Promise.race([reader.read(), idle]).catch((error) => {
        throw error instanceof TypeError ? ProviderFailure.broken() : error;
      });
      clearTimeout(timer);
      if (done) {
        ended = true;
        rest += decoder.decode();
        if (rest.trim()) yield rest.trim();
        return;
      }
      total += value.byteLength;
      if (total > 32 * 1024 * 1024)
        throw new ProviderFailure("Provider stream exceeded 32 MB.", 413);
      const lines = (rest + decoder.decode(value, { stream: true })).split(
        "\n",
      );
      rest = lines.pop() ?? "";
      if (rest.length > 2 * 1024 * 1024)
        throw new ProviderFailure("Provider frame exceeded 2 MB.", 413);
      for (const line of lines) {
        if (line.length > 2 * 1024 * 1024)
          throw new ProviderFailure("Provider frame exceeded 2 MB.", 413);
        yield line.trim();
      }
    }
  } finally {
    clearTimeout(timer);
    if (!ended) void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export function parseRecord(data: string) {
  try {
    const record = JSON.parse(data);
    if (!record || Array.isArray(record) || typeof record !== "object")
      throw new Error();
    return record;
  } catch {
    throw new ProviderFailure(
      "Malformed model response. No action was taken from this reply.",
    );
  }
}
export function incomplete() {
  return new ProviderFailure(
    "Model response interrupted before completion. No action was taken from this reply.",
  );
}

/** Blocks go back only with their thoughts, and the API takes no empty text. */
const toKeep = (blocks: Block[]) => (blocks.some(isThought) ? blocks.filter(({ type, text }) => type !== "text" || String(text ?? "").trim()) : undefined);

export async function readAnthropic(response: Response, onToken?: (text: string, thinking?: string) => void): Promise<Answer> {
  const blocks: Block[] = [];
  let content = "", thinking = "";
  for await (const line of modelLines(response)) {
    if (!line.startsWith("data:")) continue;
    const event = parseRecord(line.slice(5));
    if (event.error)
      throw new ProviderFailure(event.error.message || "Provider stream error");
    if (event.type === "message_stop") return { content, thinking, kept: toKeep(blocks.filter(Boolean)) };
    if (event.delta?.stop_reason === "max_tokens") throw incomplete();
    // Asked the same again, it would decline again.
    if (event.delta?.stop_reason === "refusal") throw new ProviderFailure("The model declined to answer this request.", 403);
    if (event.type === "content_block_start") blocks[event.index] = { ...event.content_block };
    if (event.type !== "content_block_delta") continue;
    const block = (blocks[event.index ?? 0] ??= { type: "text" });
    for (const part of ["thinking", "signature", "text"]) if (event.delta?.[part]) block[part] = `${block[part] ?? ""}${event.delta[part]}`;
    if (event.delta?.thinking) {
      thinking += event.delta.thinking;
      onToken?.("", event.delta.thinking);
    }
    if (event.delta?.text) {
      content += event.delta.text;
      onToken?.(event.delta.text);
    }
  }
  throw incomplete();
}

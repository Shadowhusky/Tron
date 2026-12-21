/** Transport failures have different recovery rules from tool failures. Only
 * retry model requests, never replay a shell or file operation here. */
export class ProviderFailure extends Error {
  readonly status: number;
  readonly retryAfterMs: number;
  constructor(message: string, status = 0, retryAfterMs = 0) {
    super(message);
    this.name = "ProviderFailure";
    this.status = status;
    this.retryAfterMs = retryAfterMs;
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

/** Bound time to first byte even for slow or dead compatible endpoints.
 * Body reads have a separate idle deadline that resets as data arrives. */
export async function fetchModel(
  url: string,
  init?: RequestInit,
  send: (url: string, init?: RequestInit) => Promise<Response> = fetch,
) {
  const controller = new AbortController();
  const timer = setTimeout(
    () =>
      controller.abort(new ProviderFailure("Timed out waiting for the model.")),
    90000,
  );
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
export async function* modelLines(response: Response, idleMs = 90000) {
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
        timer = setTimeout(
          () =>
            reject(
              new ProviderFailure(
                "Model stopped sending data. Please try again.",
              ),
            ),
          idleMs,
        );
      });
      const { done, value } = await Promise.race([reader.read(), idle]);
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

export async function readAnthropic(
  response: Response,
  onContent: (text: string) => void,
  onThinking?: (text: string) => void,
) {
  let text = "";
  for await (const line of modelLines(response)) {
    if (!line.startsWith("data:")) continue;
    const event = parseRecord(line.slice(5));
    if (event.error)
      throw new ProviderFailure(event.error.message || "Provider stream error");
    if (event.type === "message_stop") return text;
    if (event.delta?.stop_reason === "max_tokens") throw incomplete();
    if (event.type !== "content_block_delta") continue;
    if (event.delta?.thinking) onThinking?.(event.delta.thinking);
    if (event.delta?.text) {
      text += event.delta.text;
      onContent(event.delta.text);
    }
  }
  throw incomplete();
}

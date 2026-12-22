// How Tron speaks to a server with tools (MCP): a program over its input and output, or an address over HTTP.
// Whatever a server does, it stays within these limits, and it never takes Tron with it.
const { spawn } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");

const WINDOWS = process.platform === "win32";
const MB = 1024 * 1024;
/** One message, or one answer over HTTP. */
const LARGEST = 10 * MB;
const BYTES_A_SECOND = 8 * MB;
const MESSAGES_A_SECOND = 500;
/** So many seconds in a row may a program say more than that. */
const PATIENCE = 10;
const TAIL = 4000;
const TOO_MUCH = "It sent more than Tron can take.";

/** What Tron cares about besides answers and questions. */
const NEWS = new Set(["notifications/progress", "notifications/tools/list_changed"]);

// ---- Programs ----

const signal = (pid, name) => {
  try {
    process.kill(-pid, name);
  } catch {
    // Nobody is left in the group.
  }
};

/** Ends a program with everything it has started. */
function endProgram(child, now = false) {
  if (!child?.pid) return;
  child.stdin?.end();
  const steps = WINDOWS
    ? [() => spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true, detached: true }).on("error", () => {})]
    : [() => signal(child.pid, "SIGTERM"), () => signal(child.pid, "SIGKILL")];
  // Most servers leave by themselves when nobody talks to them any more.
  steps.forEach((step, i) => (now && i === 0 ? step() : setTimeout(step, (now ? 0 : 500) + i * 2000)));
}

/** The same for all of them when Tron itself is about to end and no timer of ours will run any more. */
function endPrograms(children) {
  const running = children.filter((child) => child?.pid && child.exitCode === null && child.signalCode === null);
  running.forEach((child) => endProgram(child, true));
  if (WINDOWS || !running.length) return;
  const groups = running.map(({ pid }) => `-${pid}`).join(" ");
  spawn("/bin/sh", ["-c", `sleep 2; kill -9 -- ${groups} 2>/dev/null`], { stdio: "ignore", detached: true }).on("error", () => {}).unref();
}

/** The transport the client wants, for a program. One message is one line. */
class Program {
  #start;
  #child = null;
  #line = [];
  #length = 0;
  #second = { bytes: 0, messages: 0, over: 0, timer: null };
  #closed = false;
  /** The end of what it wrote for people. */
  tail = "";
  /** Why it ended, when it was not asked to. */
  problem = "";
  /** Why it did not start. On Windows that comes out only after cmd.exe has looked for it. */
  error;

  constructor(start) {
    this.#start = start;
  }

  get child() {
    return this.#child;
  }

  async start() {
    const { run, command, args, cwd, env } = this.#start;
    if (cwd && !fs.existsSync(cwd)) throw Object.assign(new Error(`The folder ${cwd} is not there.`), { plain: true });
    const child = run(command, args, { cwd, env, stdio: "pipe", detached: !WINDOWS, windowsHide: true });
    this.#child = child;
    child.on("error", (error) => (this.error ??= error));
    for (const pipe of [child.stdin, child.stdout, child.stderr]) pipe?.on("error", () => {});
    child.stdout?.on("data", (chunk) => this.#read(chunk));
    child.stderr?.on("data", (chunk) => {
      this.tail = (this.tail + chunk).slice(-TAIL);
      this.#count(chunk.length, 0);
    });
    child.on("exit", () => {
      // What it has started can outlive it, and can keep its output open.
      if (!WINDOWS) signal(child.pid, "SIGTERM");
      setTimeout(() => this.#ended(), 300);
    });
    child.on("close", () => this.#ended());
    await new Promise((resolve, reject) => child.once("spawn", resolve).on("error", reject));
  }

  #read(chunk) {
    let from = 0;
    let messages = 0;
    for (let at; (at = chunk.indexOf(10, from)) !== -1; from = at + 1) {
      this.#line.push(chunk.subarray(from, at));
      const line = Buffer.concat(this.#line).toString("utf8");
      this.#line = [];
      this.#length = 0;
      messages++;
      this.#hear(line);
    }
    this.#line.push(chunk.subarray(from));
    this.#length += chunk.length - from;
    if (this.#length > LARGEST) this.#fail(TOO_MUCH);
    else this.#count(chunk.length, messages);
  }

  #hear(line) {
    if (this.#closed || !line.trimStart().startsWith("{")) return;
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      return;
    }
    if (message.jsonrpc !== "2.0" || ("method" in message && !("id" in message) && !NEWS.has(message.method))) return;
    this.onmessage?.(message);
  }

  /** A program that says too much is read slowly. One that never stops is ended. */
  #count(bytes, messages) {
    const second = this.#second;
    second.bytes += bytes;
    second.messages += messages;
    second.timer ??= setTimeout(() => {
      const over = second.bytes > BYTES_A_SECOND || second.messages > MESSAGES_A_SECOND;
      this.#second = { bytes: 0, messages: 0, over: over ? second.over + 1 : 0, timer: null };
      if (this.#second.over === PATIENCE) return this.#fail(TOO_MUCH);
      this.#child.stdout.resume();
      this.#child.stderr.resume();
    }, 1000);
    if (second.bytes <= BYTES_A_SECOND && second.messages <= MESSAGES_A_SECOND) return;
    this.#child.stdout.pause();
    this.#child.stderr.pause();
  }

  async send(message) {
    const { stdin } = this.#child;
    if (this.#closed || !stdin.writable) throw new Error("Not connected");
    if (stdin.writableLength > LARGEST) this.#fail("It does not read what Tron sends.");
    else stdin.write(`${JSON.stringify(message)}\n`);
  }

  #fail(problem) {
    this.problem ||= problem;
    endProgram(this.#child, true);
    this.#ended();
  }

  #ended() {
    if (this.#closed) return;
    this.#closed = true;
    clearTimeout(this.#second.timer);
    this.#child?.stdout?.destroy();
    this.#child?.stderr?.destroy();
    this.onclose?.();
  }

  async close() {
    endProgram(this.#child);
    this.#ended();
  }
}

// ---- Addresses ----

/**
 * `seen` hears how a server refused, and what it asks for. All answers together may bring so much at once,
 * and a tenth of it in every second after that.
 */
function careful(sdk, { seen = {}, onFlood, patience }) {
  let room = LARGEST;
  let last = Date.now();
  const take = (bytes) => {
    const now = Date.now();
    room = Math.min(LARGEST, room + ((now - last) / 1000) * (LARGEST / 10)) - bytes;
    last = now;
    return room >= 0;
  };
  return async (url, init) => {
    const answer = await fetch(url, patience ? { ...init, signal: AbortSignal.timeout(patience) } : init);
    if (!answer.ok) seen.status = answer.status;
    if (answer.status === 401) seen.wants = sdk.extractWWWAuthenticateParams(answer);
    if (!answer.body || (answer.status >= 300 && answer.status < 400)) return answer;
    const limited = new TransformStream({
      transform(chunk, out) {
        if (take(chunk.length)) return out.enqueue(chunk);
        out.error(new Error(TOO_MUCH));
        onFlood?.();
      },
    });
    const { status, statusText, headers } = answer;
    return new Response(answer.body.pipeThrough(limited), { status, statusText, headers });
  };
}

function overHttp(sdk, { url, headers, old, provider, seen, onFlood }) {
  const Transport = old ? sdk.SSEClientTransport : sdk.StreamableHTTPClientTransport;
  return new Transport(new URL(url), { authProvider: provider, requestInit: { headers }, fetch: careful(sdk, { seen, onFlood }) });
}

// ---- Signing in ----

const about = (redirect, scopes) => ({
  client_name: "Tron",
  redirect_uris: [redirect],
  grant_types: ["authorization_code", "refresh_token"],
  response_types: ["code"],
  token_endpoint_auth_method: "none",
  ...(scopes && { scope: scopes }),
});

/**
 * For the client, once somebody has signed in: uses and renews what is kept. It never opens a browser and
 * registers nothing, so whoever is refused has to sign in again. `keep` gets what is new.
 */
function signedIn({ redirect, client, tokens, found }, keep) {
  return {
    redirectUrl: redirect,
    clientMetadata: about(redirect),
    clientInformation: () => client,
    tokens: () => tokens,
    saveTokens: (fresh) => keep({ redirect, client, found, tokens: (tokens = { ...tokens, ...fresh }) }),
    discoveryState: () => found,
    codeVerifier: () => "",
    saveCodeVerifier() {},
    redirectToAuthorization() {
      throw new Error("Not signed in");
    },
    invalidateCredentials(what) {
      if (what === "all" || what === "tokens") tokens = undefined;
      if (what === "all" || what === "client") client = undefined;
    },
  };
}

const parsed = (text, base) => {
  try {
    return new URL(text, base);
  } catch {
    return null;
  }
};

const page = (title, text) => `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>${title}</title><style>:root{color-scheme:light dark}body{display:grid;place-content:center;min-height:90vh;margin:0;padding:0 24px;font:16px/1.5 system-ui}h1{margin:0;font-size:20px}p{margin:6px 0 0;opacity:.7}</style>
<h1>${title}</h1><p>${text}</p></html>`;

/**
 * Lets somebody sign in with the browser on this computer. Answers with the address to open and with `done`,
 * which settles with what has to be kept, or fails when nobody came in time or the server refused.
 */
async function signIn(sdk, { url, client, wants, patience = 5 * 60_000 }) {
  const word = randomUUID();
  const listener = http.createServer();
  await new Promise((resolve, reject) => listener.once("error", reject).listen(client?.port ?? 0, "127.0.0.1", resolve));
  // Whoever registered a client of their own did it with this name, all others get the number.
  const redirect = `http://${client?.id ? "localhost" : "127.0.0.1"}:${listener.address().port}/callback`;
  const close = () => {
    listener.close();
    listener.closeAllConnections();
  };

  const kept = { redirect, client: client?.id ? { client_id: client.id, client_secret: client.secret } : undefined };
  let address;
  let verifier = "";
  const provider = {
    redirectUrl: redirect,
    clientMetadata: about(redirect, client?.scopes),
    state: () => word,
    clientInformation: () => kept.client,
    saveClientInformation: (given) => void (kept.client = given),
    tokens: () => undefined,
    saveTokens: (tokens) => void (kept.tokens = tokens),
    saveCodeVerifier: (text) => void (verifier = text),
    codeVerifier: () => verifier,
    redirectToAuthorization: (to) => void (address = to),
    saveDiscoveryState: (found) => void (kept.found = found),
    discoveryState: () => kept.found,
  };
  const step = (code) =>
    sdk.auth(provider, {
      serverUrl: url,
      authorizationCode: code,
      resourceMetadataUrl: wants?.resourceMetadataUrl,
      scope: wants?.scope ?? client?.scopes,
      fetchFn: careful(sdk, { patience: 30_000 }),
    });
  try {
    await step();
    if (!/^https?:$/.test(address?.protocol)) throw new Error("There is no address to sign in at.");
  } catch (error) {
    close();
    throw error;
  }

  let cancel;
  const done = new Promise((resolve, reject) => {
    const timer = setTimeout(() => cancel(new Error("Nobody signed in.")), patience);
    cancel = (error) => {
      clearTimeout(timer);
      close();
      reject(error);
    };
    listener.on("request", async (request, response) => {
      const say = (status, ...text) => response.writeHead(status, { "content-type": "text/html; charset=utf-8", connection: "close" }).end(page(...text));
      const { pathname, searchParams } = parsed(request.url, redirect) ?? {};
      if (pathname !== "/callback" || searchParams.get("state") !== word) return say(404, "Nothing here", "This page belongs to a sign-in that is over.");
      try {
        const code = searchParams.get("code");
        if (!code) throw new Error("The sign-in was refused.");
        await step(code);
        say(200, "You are signed in", "You can close this page and go back to Tron.");
        clearTimeout(timer);
        response.once("close", close);
        resolve(kept);
      } catch (error) {
        say(400, "That did not work", "Go back to Tron and try again.");
        response.once("close", () => cancel(error));
      }
    });
  });
  done.catch(() => {});
  return { address: address.href, done, cancel: () => cancel(new Error("Stopped")) };
}

module.exports = { Program, overHttp, signedIn, signIn, endPrograms, TOO_MUCH };

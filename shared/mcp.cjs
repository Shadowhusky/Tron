// The tools (MCP) the agent may use besides the terminal: which servers there are, which are on, and their calls.
// Used by the Electron main process and by the web host. Everything here runs on the computer that runs Tron.
const { spawn } = require("node:child_process");
const { createHash, randomUUID } = require("node:crypto");
const fs = require("node:fs/promises");
const path = require("node:path");
const servers = require("./mcpServers.cjs");
const { Program, overHttp, signedIn, signIn, endPrograms, TOO_MUCH } = require("./mcpClient.cjs");

const START = 60_000;
const CALL = 120_000;
const LONGEST = 600_000;
/** How long one question of the page waits for an answer. The bridges give up after two minutes. */
const WAIT = 50_000;
/** An answer nobody asks for in this time is not wanted any more. */
const FORGOTTEN = 30_000;
const MOST_TOOLS = 500;
const TEXT = 4000;
const SCHEMA = 16_000;
/** What one answer may bring to the page. The agent takes less. */
const ANSWER = 64 * 1024;
const NAME = /^[\w./:-]{1,128}$/;
const CHANNELS = ["list", "switch", "add", "remove", "retry", "signIn", "signOut", "tools", "describe", "call", "result", "cancel"].map((name) => `mcp.${name}`);

let sdk;
/** The client, built into one file. A checkout that was never built uses the packages. */
const loadSdk = () =>
  (sdk ??= new Promise((resolve) => resolve(require("../dist-server/mcpSdk.cjs"))).catch((error) => {
    if (error.code !== "MODULE_NOT_FOUND") throw error;
    return import("./mcpSdk.mjs");
  }));

let shell;
/** What the person's shell knows: their PATH, and the variables `${NAME}` can stand for. Asked once, again on request. */
function loginVariables(again = false) {
  if (shell && !again) return shell;
  const { ELECTRON_RUN_AS_NODE: _, CLAUDECODE: __, ...own } = process.env;
  if (process.platform === "win32") return (shell = Promise.resolve(own));
  const mark = randomUUID();
  return (shell = new Promise((resolve) => {
    let said = "";
    const child = spawn(process.env.SHELL || "/bin/sh", ["-lic", `printf ${mark}; env -0; printf ${mark}`], { env: own, stdio: ["ignore", "pipe", "ignore"], detached: true });
    const end = () => {
      clearTimeout(timer);
      child.kill("SIGKILL");
      const [, list] = said.split(mark);
      const found = Object.fromEntries((list ?? "").split("\0").flatMap((pair) => (pair.includes("=") ? [[pair.slice(0, pair.indexOf("=")), pair.slice(pair.indexOf("=") + 1)]] : [])));
      const { ELECTRON_RUN_AS_NODE: _, CLAUDECODE: __, ...rest } = found;
      resolve(Object.keys(rest).length && said.split(mark).length > 2 ? rest : own);
    };
    // Interactive shells ignore SIGTERM, and something started in them can hold the output open.
    const timer = setTimeout(end, 10_000);
    child.stdout.setEncoding("utf8").on("data", (part) => {
      said += part;
      if (said.split(mark).length > 2) end();
    });
    child.on("error", end).on("close", end);
  }));
}

const clean = (text) => text.replace(/\x1b\[[\d;?]*[a-z]/gi, "").replace(/[\x00-\x08\x0b-\x1f\x7f]/g, "");
const firstLine = (text) => servers.oneLine(/^\s*(.+?[.!?。！？])(?:\s|$)/.exec(text)?.[1] ?? text.trim().split("\n")[0] ?? "", 160);
const keyOf = (prefix, text) => `${prefix}:${createHash("sha256").update(text).digest("hex").slice(0, 32)}`;
const host = (url) => {
  try {
    return new URL(url).host;
  } catch {
    return "The server";
  }
};
const plain = (text, more = {}) => Object.assign(new Error(text), { plain: true, ...more });

/** Why a server did not start, or did not answer, in words for people. */
function explain(error, spec, seen = {}) {
  if (error.plain) return error.message;
  const where = spec.url ? host(spec.url) : "It";
  const said = `${error.message} ${error.cause?.code ?? ""} ${error.cause?.message ?? ""}`;
  if (error.code === "ENOENT") return `${spec.command} is not on this computer.`;
  if (error.code === "EACCES") return `${spec.command} may not be started.`;
  if (error.code === -32001) return `${where} did not answer in time.`;
  if (error.code === -32000) return `${where} stopped while starting.`;
  if (seen.status === 401 || seen.status === 403) return seen.keyGiven ? `${where} refused the key it was given.` : `${where} refused access.`;
  if (seen.status) return `${where} answered with error ${seen.status}.`;
  if (/ECONNREFUSED/.test(said)) return `Nothing answers at ${where}.`;
  if (/ENOTFOUND|EAI_AGAIN/.test(said)) return `${where} was not found. Check the address and the connection.`;
  if (/CERT|SSL|TLS/i.test(said)) return `The certificate of ${where} is not valid.`;
  if (/fetch failed|ECONNRESET|ETIMEDOUT|socket|network/i.test(said)) return `${where} could not be reached.`;
  return spec.url ? `${where} is not a server with tools (MCP).` : "It is not a server with tools (MCP).";
}

/** A tool as the server describes it, in limits, and with nothing secret in it. */
function toolOf(raw, hidden) {
  if (!raw || typeof raw.name !== "string" || !NAME.test(raw.name)) return null;
  const text = typeof raw.description === "string" ? clean(servers.scrub(raw.description, hidden)).trim().slice(0, TEXT) : "";
  const written = raw.inputSchema && typeof raw.inputSchema === "object" ? JSON.stringify(raw.inputSchema) : "";
  let schema;
  try {
    schema = written.length <= SCHEMA ? JSON.parse(servers.scrub(written, hidden)) : undefined;
  } catch {
    // The description is still there.
  }
  return { name: raw.name, line: firstLine(text), text, schema };
}

/** What a tool answered, as text. Pictures and sounds are only named. */
function answerOf(result, hidden) {
  const parts = Array.isArray(result?.content) ? result.content : [];
  const said = parts.map((part) => {
    if (part?.type === "text") return String(part.text ?? "");
    if (part?.type === "resource") return String(part.resource?.text ?? `[${part.resource?.uri ?? "a file"}]`);
    if (part?.type === "resource_link") return `[${part.name ?? "file"}: ${part.uri}]`;
    if (part?.type === "image" || part?.type === "audio") return `[a ${part.type === "image" ? "picture" : "sound"} (${part.mimeType ?? "unknown"}), not shown]`;
    return "";
  });
  if (!said.some(Boolean) && result?.structuredContent !== undefined) said.push(JSON.stringify(result.structuredContent, null, 1));
  const text = clean(servers.scrub(said.filter(Boolean).join("\n\n"), hidden));
  const cut = text.length > ANSWER;
  return { text: cut ? text.slice(0, ANSWER) : text, cut, failed: result?.isError === true };
}

/** One server that is on. It starts when somebody needs it, once more when it has stopped, and then no more. */
class Connection {
  /** idle, starting, ready, signin, waiting or failed. */
  state = "idle";
  problem = "";
  /** The last words the program wrote for people, when it failed. */
  lines = "";
  tools = undefined;
  /** How the server refused: what it wants for a sign-in. */
  seen = {};
  #server;
  #host;
  #client = null;
  #transport = null;
  #opening = null;
  #stops = 0;
  #round = 0;
  #hidden = [];
  #since = 0;

  constructor(server, host) {
    this.#server = server;
    this.#host = host;
  }

  get server() {
    return this.#server;
  }

  get child() {
    return this.#transport?.child;
  }

  #show(state, problem = "") {
    this.state = state;
    this.problem = problem;
    if (state !== "failed") this.lines = "";
    this.#since = Date.now();
    this.#host.changed();
  }

  /** A failure that could be over by now, like a network that was away. */
  get mayRetry() {
    return this.state === "failed" && this.seen.away && Date.now() - this.#since > 30_000;
  }

  /** Everybody who needs the server waits for the same start. */
  open() {
    if (this.#client) return Promise.resolve(this.#client);
    if (this.state === "failed" && !this.mayRetry) return Promise.reject(plain(this.problem));
    if (this.state === "signin" || this.state === "waiting") return Promise.reject(plain(`${this.#server.name} needs a sign-in. That is in Settings › Tools.`));
    return (this.#opening ??= this.#start().finally(() => (this.#opening = null)));
  }

  async #start() {
    const round = ++this.#round;
    const { spec: written, place, from } = this.#server;
    this.#show("starting");
    this.seen = {};
    try {
      const kit = await loadSdk();
      const env = await this.#host.variables();
      const { spec, missing, used } = servers.expand(written, { env, home: this.#host.home, place, secrets: await this.#host.secretsOf(this.#server) });
      const kept = spec.url && (await this.#host.signInOf(spec.url));
      let given = {};
      if (spec.command) {
        // In Claude Code and Cursor a server gets all the variables of the shell. Elsewhere it gets what it names.
        const all = from === "claude" || from === "cursor" ? env : servers.withoutKeys(env);
        const named = Object.fromEntries((spec.needs ?? []).filter((name) => env[name] !== undefined).map((name) => [name, env[name]]));
        given = { ...all, ...(await this.#fileOf(spec)), ...named, ...(place && { CLAUDE_PROJECT_DIR: place }), ...spec.env };
      }
      this.#hidden = servers.secretsOf({ ...spec, env: { ...used, ...spec.env } }, given);
      servers.hide(spec, (value) => ((this.seen.keyGiven = true), value));
      if (kept?.tokens?.access_token) this.#hidden.push(kept.tokens.access_token, kept.tokens.refresh_token ?? kept.tokens.access_token);
      try {
        const client = await this.#connect(kit, spec, given, kept, round);
        if (round !== this.#round) {
          await client.close().catch(() => {});
          throw plain("Stopped");
        }
        delete this.seen.status;
        this.tools = await this.#list(kit, client);
        this.#client = client;
        client.onclose = () => this.#lost(client);
        this.#show("ready");
        this.#host.seen(this.#server, this.tools);
        return client;
      } catch (error) {
        if (missing.length && !error.plain) throw plain(`${explain(error, spec, this.seen)} ${missing.join(", ")} ${missing.length > 1 ? "are" : "is"} not set.`);
        throw error;
      }
    } catch (error) {
      if (round === this.#round) {
        this.#drop();
        const signin = this.seen.status === 401 && !this.seen.keyGiven;
        this.lines = servers.scrub(clean(this.#transport?.tail ?? ""), this.#hidden).trim().split("\n").slice(-6).join("\n");
        if (signin) this.#show("signin", `${this.#server.name} needs a sign-in.`);
        else this.#show("failed", this.#transport?.problem || explain(error, written, this.seen));
        this.seen.away = !written.command && !this.seen.status;
      }
      throw plain(this.problem || "Stopped");
    }
  }

  async #fileOf(spec) {
    if (!spec.envFile) return {};
    const file = path.resolve(this.#server.place || this.#host.home, spec.envFile);
    try {
      return require("dotenv").parse(await fs.readFile(file, "utf8"));
    } catch {
      throw plain(`${spec.envFile} could not be read.`);
    }
  }

  async #connect(kit, spec, env, kept, round) {
    const client = () => {
      const made = new kit.Client({ name: "tron", version: this.#host.version }, { capabilities: {} });
      made.onerror = () => {};
      return made;
    };
    const hello = async (transport) => {
      if (round === this.#round) this.#transport = transport;
      const made = client();
      const ms = spec.startMs ?? START;
      let timer;
      const late = new Promise((_, reject) => (timer = setTimeout(() => reject(plain(`It did not answer within ${Math.round(ms / 1000)} seconds.`)), ms)));
      try {
        await Promise.race([made.connect(transport, { timeout: ms }), late]);
        return made;
      } catch (error) {
        made.close().catch(() => {});
        throw error;
      } finally {
        clearTimeout(timer);
      }
    };
    if (spec.command) return hello(new Program({ run: kit.spawn, command: spec.command, args: spec.args, cwd: spec.cwd, env }));
    const provider = kept?.tokens && signedIn(kept, (fresh) => this.#host.keepSignIn(spec.url, fresh));
    const flood = () => this.#fail(TOO_MUCH);
    for (const old of spec.sse ? [true] : [false, true]) {
      try {
        return await hello(overHttp(kit, { url: spec.url, headers: spec.headers, old, provider, seen: this.seen, onFlood: flood }));
      } catch (error) {
        const other = [400, 404, 405, 406, 415].includes(this.seen.status);
        if (old || !other) throw error;
        delete this.seen.status;
      }
    }
  }

  async #list(kit, client) {
    const { only, without = [] } = this.#server.spec;
    const found = new Map();
    const pages = new Set();
    let cursor;
    do {
      let answer;
      try {
        answer = await client.request({ method: "tools/list", params: cursor ? { cursor } : {} }, kit.ResultSchema, { timeout: 30_000 });
      } catch (error) {
        if (error.code === -32601 && !cursor) return [];
        throw error;
      }
      for (const raw of Array.isArray(answer.tools) ? answer.tools : []) {
        const tool = toolOf(raw, this.#hidden);
        if (tool && found.size < MOST_TOOLS && (!only || only.includes(tool.name)) && !without.includes(tool.name)) found.set(tool.name, tool);
      }
      cursor = typeof answer.nextCursor === "string" && !pages.has(answer.nextCursor) ? answer.nextCursor : undefined;
      pages.add(cursor);
    } while (cursor && pages.size < 20);
    return [...found.values()];
  }

  /** It ended without being asked to. Once is forgiven: it starts again when it is needed. */
  #lost(client) {
    if (this.#client !== client) return;
    const problem = this.#transport?.problem;
    this.lines = servers.scrub(clean(this.#transport?.tail ?? ""), this.#hidden).trim().split("\n").slice(-6).join("\n");
    this.#client = null;
    this.#transport = null;
    if (++this.#stops > 1 || problem === TOO_MUCH) this.#show("failed", problem || "It stopped twice. Switch it off and on to start it again.");
    else this.#host.changed();
  }

  #fail(problem) {
    if (this.#transport) this.#transport.problem = problem;
    this.#transport?.close();
  }

  #drop() {
    const client = this.#client;
    this.#client = null;
    if (client) client.onclose = undefined;
    client?.close().catch(() => {});
    this.#transport?.close().catch(() => {});
  }

  async call(tool, args, signal) {
    const { callMs = CALL } = this.#server.spec;
    for (let again = false; ; again = true) {
      const client = await this.open();
      try {
        const result = await client.request({ method: "tools/call", params: { name: tool, arguments: args } }, (await loadSdk()).ResultSchema, {
          timeout: callMs,
          maxTotalTimeout: LONGEST,
          resetTimeoutOnProgress: true,
          onprogress() {},
          signal,
        });
        this.#stops = 0;
        return answerOf(result, this.#hidden);
      } catch (error) {
        // A server over HTTP that has restarted forgot the session. The request never reached a tool.
        if (!again && this.#client === client && error.code === 404 && client.transport?.sessionId) {
          this.#drop();
          this.seen = {};
          continue;
        }
        throw this.#plainCall(error);
      }
    }
  }

  #plainCall(error) {
    if (error.plain) return error;
    if (error.name === "AbortError" || error.code === "ABORT_ERR") return plain("Stopped.");
    if (error.code === -32001) return plain(`${this.#server.name} did not answer within ${Math.round((this.#server.spec.callMs ?? CALL) / 1000)} seconds. It may still be working on it.`);
    if (error.code === -32000 || /Connection closed|Not connected/.test(error.message))
      return plain(`${this.#server.name} stopped while it worked on this. It may or may not have been done.`);
    if (typeof error.code === "number") return plain(servers.scrub(clean(error.message), this.#hidden).slice(0, 2000));
    return plain(explain(error, this.#server.spec, this.seen));
  }

  /** Back to the start, as if just switched on. */
  reset() {
    this.close();
    this.#stops = 0;
    this.#show("idle");
  }

  close() {
    this.#round++;
    this.#drop();
    this.#transport = null;
  }
}

/** The tools of every server that is switched on, and everything the page and the agent ask about them. */
class Tools {
  #home;
  #version;
  #kept;
  #keys;
  #known;
  #changed;
  #variables;
  #patience;
  #connections = new Map();
  #calls = new Map();
  #signIns = new Map();
  #seen = null;

  /** `kept` holds what was added here and what is on, `keys` the secrets, `known` the tools seen last time. */
  constructor({ home, version, kept, keys, known, changed = () => {}, variables = loginVariables, patience = {} }) {
    this.#variables = variables;
    this.#patience = { answer: WAIT, forgotten: FORGOTTEN, ...patience };
    this.#home = home;
    this.#version = version;
    this.#kept = kept;
    this.#keys = keys;
    this.#known = known;
    this.#changed = changed;
  }

  /** Answers every question of the page. What goes wrong comes back as `{ error }` in words for people. */
  async handle(channel, data) {
    const name = CHANNELS.includes(channel) ? channel.slice(4) : "";
    try {
      if (!name) throw plain(`Unknown channel ${channel}`);
      return await this[name]({ ...(data && typeof data === "object" ? data : {}) });
    } catch (error) {
      if (!error.plain) console.error("[tools]", error);
      return { error: error.plain ? error.message : "It did not work." };
    }
  }

  #host() {
    return {
      home: this.#home,
      version: this.#version,
      variables: () => this.#variables(),
      changed: () => this.#changed(),
      secretsOf: (server) => this.#secretsOf(server),
      signInOf: async (url) => this.#unpack((await this.#keys.read())?.[keyOf("signin", url)]?.toolSecret),
      keepSignIn: (url, kept) => this.#keys.update((all = {}) => ({ ...all, [keyOf("signin", url)]: { toolSecret: JSON.stringify(kept) } })),
      seen: (server, tools) => this.#remember(server, tools),
    };
  }

  #unpack(text) {
    try {
      return text && JSON.parse(text);
    } catch {
      return undefined;
    }
  }

  async #secretsOf(server) {
    if (server.from !== "own") return {};
    const all = (await this.#keys.read()) ?? {};
    const prefix = `own:${server.name}:`;
    return Object.fromEntries(Object.entries(all).flatMap(([name, value]) => (name.startsWith(prefix) ? [[name.slice(prefix.length), value.toolSecret]] : [])));
  }

  async #all(cwd) {
    const { mcpServers = {}, on = {} } = (await this.#kept.read()) ?? {};
    const found = await servers.readServers({ home: this.#home, folder: cwd, own: mcpServers, parseToml: async (text) => (await loadSdk()).parseToml(text) });
    for (const server of found.servers) {
      server.on = server.from === "project" ? on[server.id] === server.print : on[server.id] === true;
      server.changed = server.from === "project" && typeof on[server.id] === "string" && !server.on;
    }
    return found;
  }

  async #find(id, cwd) {
    const server = (await this.#all(cwd)).servers.find((one) => one.id === id);
    if (!server) throw plain("This tool is not set up any more.");
    return server;
  }

  /** The connection of a server, a new one when what it starts has changed. */
  #connection(server) {
    const old = this.#connections.get(server.id);
    if (old?.server.print === server.print) return old;
    old?.close();
    const made = new Connection(server, this.#host());
    this.#connections.set(server.id, made);
    return made;
  }

  async #toolsSeen() {
    return (this.#seen ??= ((await this.#known.read()) ?? {}));
  }

  #remember(server, tools) {
    void this.#toolsSeen().then((seen) => {
      seen[server.id] = { print: server.print, tools };
      return this.#known.update((all = {}) => ({ ...all, [server.id]: seen[server.id] }));
    });
  }

  async #toolsOf(server) {
    const connection = this.#connections.get(server.id);
    if (connection?.tools && connection.server.print === server.print) return connection.tools;
    const seen = (await this.#toolsSeen())[server.id];
    return seen?.print === server.print ? seen.tools : undefined;
  }

  async #shown(server) {
    const connection = this.#connections.get(server.id);
    const fresh = connection?.server.print === server.print ? connection : undefined;
    const tools = server.on ? await this.#toolsOf(server) : undefined;
    const url = server.spec.url && (await this.#addressOf(server));
    const signedIn = !!url && !!this.#keys.peek()?.[keyOf("signin", url)];
    return {
      id: server.id,
      name: server.name,
      from: server.from,
      ...(server.place && { project: path.basename(server.place) }),
      runs: servers.brief(server.spec),
      program: !!server.spec.command,
      on: server.on,
      state: server.on ? (fresh?.state ?? "idle") : "off",
      ...(fresh?.problem && server.on && { problem: fresh.problem, lines: fresh.lines }),
      ...(tools && { tools: tools.map(({ name, line }) => ({ name, line })) }),
      ...(server.from === "project" && !server.on && { asks: { exact: servers.exact(server.spec), print: server.print, again: server.changed } }),
      ...(signedIn && { signedIn }),
    };
  }

  /** Where a server is, with the variables in it filled in. Sign-ins belong to that address. */
  async #addressOf(server) {
    const written = server.spec.url;
    if (!written.includes("${")) return written;
    return servers.expand(server.spec, { env: await this.#variables(), home: this.#home, place: server.place }).spec.url;
  }

  async list({ cwd }) {
    const { servers: found, unread } = await this.#all(cwd);
    return { servers: await Promise.all(found.map((server) => this.#shown(server))), unread };
  }

  async #save(change) {
    if (!(await this.#kept.update((data = {}) => (change(data), data)))) throw plain("Tron could not save this.");
    this.#changed();
  }

  /** Switching on starts the server at once, to see that it works and what it offers. */
  async switch({ id, on, cwd, agreed }) {
    const server = await this.#find(id, cwd);
    if (!on) {
      this.#signIns.get(id)?.cancel();
      this.#connections.get(id)?.close();
      this.#connections.delete(id);
      await this.#save((data) => delete data.on?.[id]);
      return {};
    }
    if (server.from === "project" && agreed !== server.print) return { asks: { exact: servers.exact(server.spec), print: server.print } };
    await this.#save((data) => (data.on = { ...data.on, [id]: server.from === "project" ? server.print : true }));
    await this.#variables(true);
    return this.#tryOut({ ...server, on: true });
  }

  async #tryOut(server) {
    const connection = this.#connection(server);
    connection.reset();
    try {
      await connection.open();
      return {};
    } catch {
      return connection.state === "signin" ? this.#signIn(server) : {};
    }
  }

  retry({ id, cwd }) {
    return this.#find(id, cwd).then((server) => (server.on ? this.#tryOut(server) : {}));
  }

  /** Answers with the address to open in a browser. The server starts when somebody has signed in there. */
  async signIn({ id, cwd }) {
    return this.#signIn(await this.#find(id, cwd));
  }

  async #signIn(server) {
    const { id } = server;
    const connection = this.#connection(server);
    this.#signIns.get(id)?.cancel();
    const { spec } = servers.expand(server.spec, { env: await this.#variables(), home: this.#home, place: server.place });
    if (!spec.url) throw plain(`${server.name} has no address to sign in at.`);
    let started;
    try {
      started = await signIn(await loadSdk(), { url: spec.url, client: spec.client, wants: connection.seen.wants });
    } catch {
      connection.state = "failed";
      connection.problem = `${host(spec.url)} does not let Tron sign in. If it gives out keys, add it again with one.`;
      this.#changed();
      return {};
    }
    this.#signIns.set(id, started);
    connection.state = "waiting";
    this.#changed();
    started.done.then(
      async (kept) => {
        this.#signIns.delete(id);
        await this.#host().keepSignIn(spec.url, kept);
        connection.reset();
        await connection.open().catch(() => {});
      },
      () => {
        if (this.#signIns.get(id) !== started) return;
        this.#signIns.delete(id);
        connection.state = "signin";
        this.#changed();
      },
    );
    return { address: started.address };
  }

  async signOut({ id, cwd }) {
    const server = await this.#find(id, cwd);
    const url = await this.#addressOf(server);
    await this.#keys.update((all = {}) => {
      delete all[keyOf("signin", url)];
      return all;
    });
    this.#connections.get(id)?.reset();
    this.#connections.get(id)?.open().catch(() => {});
    return {};
  }

  /** A server written down the way Claude Code does. Its secrets go to the keys, and it is on at once. */
  async add({ name, entry }) {
    const spec = servers.fromJson(entry);
    const label = servers.oneLine(String(name ?? ""), 60).replace(/[:\s]+/g, "-");
    if (!spec || !label) throw plain("Tron cannot start this.");
    const { mcpServers = {} } = (await this.#kept.read()) ?? {};
    let unique = label;
    for (let n = 2; Object.hasOwn(mcpServers, unique); n++) unique = `${label}-${n}`;
    const secrets = {};
    const stored = servers.hide(spec, (value) => {
      const n = String(Object.keys(secrets).length + 1);
      secrets[n] = value;
      return `\${secret:${n}}`;
    });
    const written = stored.url
      ? { type: stored.sse ? "sse" : "http", url: stored.url, ...(Object.keys(stored.headers).length && { headers: stored.headers }) }
      : { command: stored.command, args: stored.args, ...(Object.keys(stored.env).length && { env: stored.env }), ...(stored.cwd && { cwd: stored.cwd }) };
    if (Object.keys(secrets).length) {
      const saved = await this.#keys.update((all = {}) => ({ ...all, ...Object.fromEntries(Object.entries(secrets).map(([n, value]) => [`own:${unique}:${n}`, { toolSecret: value }])) }));
      if (!saved) throw plain("Tron could not keep its key.");
    }
    const id = `own:${unique}`;
    await this.#save((data) => {
      data.mcpServers = { ...data.mcpServers, [unique]: written };
      data.on = { ...data.on, [id]: true };
    });
    return { id, ...(await this.retry({ id })) };
  }

  async remove({ id }) {
    if (!id?.startsWith("own:")) throw plain("Only what was added here can be removed.");
    const name = id.slice(4);
    this.#connections.get(id)?.close();
    this.#connections.delete(id);
    await this.#save((data) => {
      delete data.mcpServers?.[name];
      delete data.on?.[id];
    });
    await this.#keys.update((all = {}) => Object.fromEntries(Object.entries(all).filter(([key]) => !key.startsWith(`own:${name}:`))));
    return {};
  }

  /**
   * What the agent may use in a folder. Servers that are on but never started are started now, for the next
   * request: this one does not wait for them.
   */
  async tools({ cwd }) {
    const { on = {} } = (await this.#kept.read()) ?? {};
    if (!Object.keys(on).length) return [];
    const found = (await this.#all(cwd)).servers.filter((server) => server.on);
    const offered = [];
    const handles = new Set();
    const prints = new Set();
    for (const server of found) {
      if (prints.has(server.print)) continue;
      prints.add(server.print);
      const connection = this.#connection(server);
      const tools = await this.#toolsOf(server);
      if ((!tools && connection.state === "idle") || connection.mayRetry) connection.open().catch(() => {});
      let handle = server.name;
      if (handles.has(handle)) handle = `${server.name}@${server.from}`;
      for (let n = 2; handles.has(handle); n++) handle = `${server.name}@${server.from}-${n}`;
      handles.add(handle);
      const usable = !["signin", "waiting", "failed"].includes(connection.state);
      const note = !usable
        ? connection.state === "failed"
          ? `does not work: ${connection.problem}`
          : "needs a sign-in in Settings › Tools"
        : tools
          ? ""
          : "is starting, its tools come with the next request";
      offered.push({ id: server.id, name: handle, ...(note && { note }), tools: usable && tools ? tools.map(({ name, line }) => ({ name, line })) : [] });
    }
    return offered;
  }

  async describe({ id, tool, cwd }) {
    const server = await this.#find(id, cwd);
    const found = (await this.#toolsOf(server))?.find((one) => one.name === tool);
    if (!found) throw plain(`${server.name} has no tool ${tool}.`);
    return { text: found.text, schema: found.schema };
  }

  /** Answers within a while, or says that it still runs, and the page asks again with `result`. */
  async call({ callId, id, tool, args, cwd }) {
    let done;
    try {
      const server = await this.#find(id, cwd);
      if (!server.on) throw plain(`${server.name} is switched off.`);
      if (!(await this.#toolsOf(server))?.some((one) => one.name === tool)) throw plain(`${server.name} has no tool ${tool}.`);
      const stop = new AbortController();
      done = this.#connection(server)
        .call(tool, args && typeof args === "object" ? args : {}, stop.signal)
        .catch((error) => ({ text: error.plain ? error.message : "It did not work.", failed: true }));
      this.#calls.set(callId, { done, stop, timer: null });
    } catch (error) {
      return { text: error.message, failed: true };
    }
    return this.result({ callId });
  }

  async result({ callId }) {
    const call = this.#calls.get(callId);
    if (!call) return { text: "Nobody waits for this any more.", failed: true };
    clearTimeout(call.timer);
    let timer;
    const answer = await Promise.race([call.done, new Promise((resolve) => (timer = setTimeout(resolve, this.#patience.answer)))]);
    clearTimeout(timer);
    if (answer) {
      this.#calls.delete(callId);
      return answer;
    }
    call.timer = setTimeout(() => this.cancel({ callId }), this.#patience.forgotten);
    return { running: true };
  }

  cancel({ callId }) {
    const call = this.#calls.get(callId);
    this.#calls.delete(callId);
    clearTimeout(call?.timer);
    call?.stop.abort();
    return {};
  }

  /** When Tron ends. Programs get a moment, then they are made to end. */
  stopAll() {
    for (const started of this.#signIns.values()) started.cancel();
    for (const call of this.#calls.values()) call.stop.abort();
    const children = [...this.#connections.values()].map((connection) => connection.child);
    endPrograms(children);
    for (const connection of this.#connections.values()) connection.close();
    this.#connections.clear();
  }
}

module.exports = { Tools, CHANNELS };

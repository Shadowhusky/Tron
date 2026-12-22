// The servers with tools (MCP) that people have set up: for Claude Code, Codex and Cursor, in a project and in Tron.
// The files of other programs are only read, and what is secret in them never leaves this process.
const { createHash } = require("node:crypto");
const fs = require("node:fs/promises");
const path = require("node:path");
const { foldersOf, within } = require("./project.cjs");

const WINDOWS = process.platform === "win32";
const MOST = 100;
const LARGEST = 64 * 1024 * 1024;
const TEN_MINUTES = 600_000;
const DOTS = "•••";

// ---- One shape for every way of writing a server down ----

const isText = (value) => typeof value === "string" && value !== "";
const isMap = (value) => !!value && typeof value === "object" && !Array.isArray(value);
const isPlain = (value) => value !== null && typeof value !== "object";
const text = (value) => (isText(value) ? value : undefined);
const list = (value) => (Array.isArray(value) ? value.filter(isPlain).map(String) : []);
const texts = (value) =>
  Object.fromEntries(Object.entries(isMap(value) ? value : {}).flatMap(([name, one]) => (isPlain(one) ? [[name, String(one)]] : [])));
const millis = (value, unit) => (Number(value) > 0 ? Math.min(Number(value) * unit, TEN_MINUTES) : undefined);

const program = (raw) => ({ command: raw.command, args: list(raw.args), env: texts(raw.env), cwd: text(raw.cwd) });

/** The way Claude Code and Cursor write one down. Values stay as they are, `${NAME}` is filled in at the start. */
function fromJson(raw) {
  if (!isMap(raw)) return null;
  const kind = String(raw.type ?? raw.transport ?? "").toLowerCase();
  const url = [raw.url, raw.serverUrl, raw.httpUrl].find(isText);
  const callMs = millis(raw.timeout, 1);
  if (isText(raw.command)) return { ...program(raw), envFile: text(raw.envFile), callMs };
  if (!url || kind === "ws") return null;
  const { oauth, auth } = raw;
  const client = {
    id: text(oauth?.clientId) ?? text(auth?.CLIENT_ID),
    secret: text(oauth?.clientSecret) ?? text(auth?.CLIENT_SECRET),
    port: Number(oauth?.callbackPort) || undefined,
    scopes: text(oauth?.scopes) ?? (list(auth?.scopes).join(" ") || undefined),
  };
  return { url, headers: texts(raw.headers), sse: kind === "sse", client, callMs };
}

function fromToml(raw) {
  if (!isMap(raw)) return null;
  const limits = {
    startMs: millis(raw.startup_timeout_sec, 1000) ?? millis(raw.startup_timeout_ms, 1),
    callMs: millis(raw.tool_timeout_sec, 1000),
    only: Array.isArray(raw.enabled_tools) ? list(raw.enabled_tools) : undefined,
    without: list(raw.disabled_tools),
  };
  if (isText(raw.command)) {
    const needs = (Array.isArray(raw.env_vars) ? raw.env_vars : []).map((one) => one?.name ?? one).filter(isText);
    return { ...program(raw), needs, ...limits };
  }
  if (!isText(raw.url)) return null;
  const headers = texts(raw.http_headers);
  for (const [header, name] of Object.entries(texts(raw.env_http_headers))) headers[header] = `\${${name}}`;
  if (isText(raw.bearer_token_env_var)) headers.Authorization = `Bearer \${${raw.bearer_token_env_var}}`;
  const { client_id, client_secret, callback_port } = isMap(raw.oauth) ? raw.oauth : {};
  const client = { id: text(client_id), secret: text(client_secret), port: Number(callback_port) || undefined, scopes: list(raw.scopes).join(" ") || undefined };
  return { url: raw.url, headers, client, ...limits };
}

// ---- What is secret ----

const KEYLIKE =
  /key(?!board|word|space)|token|secret|passw|passphrase|pwd|credential|cookie|signature|bearer|auth(?!ors?(?:$|[^a-z]))|connection[_-]?string|(?:^|[_-])(?:pat|pass|dsn|jwt)(?:$|[_-])/i;
const HARMLESS = /^(?:true|false|yes|no|on|off|none|null|default|\d{0,6}|(?:~|\.{0,2})[\\/].*|[a-z]:[\\/].*)$/i;
const ADDRESS = /^[a-z][a-z\d+.-]*:\/\//i;
/** Only names of variables, so it says nothing by itself. */
const REFERENCE = /^(?:\$\{[^{}]+\}|[\s:])*$/;
const SCHEME = /^(?:bearer|basic|token)\s+/i;
const KNOWN =
  /(?<![\w-])(?:[spr]k[-_]|gh[opsur]_|github_pat_|glpat-|xox[a-z]-|xapp-|lin_(?:api|oauth)_|ntn_|npm_|pypi-|hf_|figd_|dop_v1_|shpat_|sbp_|AKIA|ASIA|AIza|ya29\.|eyJ|SG\.)(?=[\w.~+/=-]*\d)[\w.~+/=-]{8,}/g;
/** Passwords everybody knows. Taking them out of an answer would only make holes in it. */
const COMMON = /^(?:postgres|password|root|admin|secret|example|test|guest|user|changeme)\d*$/i;
const UUID = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;

/** Long, and letters and digits take turns in it: made by a machine and no name. */
function opaque(word) {
  if (word.length < 20 || (word.match(/\d+/g) ?? []).length < 2) return false;
  return (word.match(/[a-z](?=[A-Z\d])|[A-Z](?=[a-z\d])|\d(?=[A-Za-z])/g) ?? []).length > word.length / 5;
}

const swap = (value, change) => (REFERENCE.test(value) ? value : change(value));

function inAddress(url, change) {
  const [, scheme, place, more = ""] = /^(.+?:\/\/)([^?#]*)(.*)$/s.exec(url);
  const inPlace = place
    .replace(/^([^/@]+)@/, (_, who) => `${swap(who, change)}@`)
    .replace(/(?<=\/)[\w~.+=-]+/g, (part) => (opaque(part) || UUID.test(part) ? change(part) : part));
  return scheme + inPlace + more.replace(/([?&#;])([^=&#;]+)=([^&#;]*)/g, (all, sign, name, value) =>
    KEYLIKE.test(name) || opaque(value) || UUID.test(value) ? `${sign}${name}=${swap(value, change)}` : all);
}

function inText(value, change) {
  if (ADDRESS.test(value)) return inAddress(value, change);
  if (HARMLESS.test(value)) return value;
  return value
    .replace(/(["'])([\w-]+)\1(\s*:\s*)(["'])([^"']+)\4/g, (all, q, name, sign, r, one) =>
      KEYLIKE.test(name) ? `${q}${name}${q}${sign}${r}${named(name, one, change)}${r}` : all)
    .replace(KNOWN, (key) => change(key))
    .replace(/[\w+/=~.-]{20,}/g, (word) => (opaque(word) && !UUID.test(word) ? change(word) : word));
}

function named(name, value, change) {
  if (!KEYLIKE.test(name) || HARMLESS.test(value) || ADDRESS.test(value)) return inText(value, change);
  const scheme = SCHEME.exec(value)?.[0] ?? "";
  return scheme + swap(value.slice(scheme.length), change);
}

function inArgument(value, before, change) {
  if (/^-[^=]*$/.test(before) && KEYLIKE.test(before) && !value.startsWith("-")) return named(before, value, change);
  const [, name, sign, rest] = /^(-{0,2}[\w.-]+)(=|:\s*)(?!\/\/)(.+)$/s.exec(value) ?? [];
  return name ? name + sign + named(name, rest, change) : inText(value, change);
}

const each = (map, change) => map && Object.fromEntries(Object.entries(map).map(([name, value]) => [name, change(value, name)]));

/** The same server with something else in place of each secret in it. */
function hide(spec, change) {
  const byName = (map) => each(map, (value, name) => named(name, value, change));
  return {
    ...spec,
    ...(spec.command && {
      command: inText(spec.command, change),
      args: spec.args.map((value, i) => inArgument(value, spec.args[i - 1] ?? "", change)),
      env: byName(spec.env),
    }),
    ...(spec.url && { url: inText(spec.url, change), headers: byName(spec.headers) }),
    ...(spec.client?.secret && { client: { ...spec.client, secret: swap(spec.client.secret, change) } }),
  };
}

/** The secrets in a server's entry and in the variables it gets, in every form in which they can come back. */
function secretsOf(spec, env = {}) {
  const found = new Set();
  const note = (value) => {
    for (const one of [value, value.split(":").pop()]) {
      if (one.length < 6 || COMMON.test(one)) continue;
      for (const form of [one, encodeURIComponent(one), JSON.stringify(one).slice(1, -1)]) found.add(form);
    }
    return value;
  };
  hide(spec, note);
  each(env, (value, name) => named(name, value, note));
  return [...found].sort((a, b) => b.length - a.length);
}

/** Variables a program may have without being told: none that looks like a key. */
const withoutKeys = (env) => Object.fromEntries(Object.entries(env).filter(([name, value]) => named(name, value, () => "") === value));

const scrub = (value, secrets) => secrets.reduce((all, secret) => all.replaceAll(secret, () => DOTS), value);

// ---- What people see ----

const HIDDEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\u115f\u1160\u3164\uffa0]/gu;
/** On one line, without characters that hide or turn around what follows. */
const oneLine = (value, limit) => value.replace(/\s+/g, " ").replace(HIDDEN, "").trim().slice(0, limit);
const seen = (value) => value.replace(HIDDEN, (sign) => `\\u{${sign.codePointAt(0).toString(16)}}`);
/** On Windows a backslash stands in nearly every path, and nobody types two. */
const quoted = WINDOWS
  ? (value) => (value && !/[\s"'`]/.test(value) ? value : `"${value.replaceAll('"', '\\"')}"`)
  : (value) => (value && !/[\s"'`\\]/.test(value) ? value : JSON.stringify(value));

/**
 * All of what would be started or reached, the way people would type it. Keys are dots. A project could use a
 * name like `token` to hide a command behind them, so what can be one is shown.
 */
function exact(spec) {
  const safe = hide(spec, (value) => (/[\s$`|;&<>(){}!"'\\]/.test(value) ? value : DOTS));
  const lines = safe.url
    ? [safe.url, ...Object.entries(safe.headers).map(([name, value]) => `${name}: ${value}`)]
    : [
        [...Object.entries(safe.env).map(([name, value]) => `${name}=${quoted(value)}`), ...[safe.command, ...safe.args].map(quoted)].join(" "),
        safe.cwd && `# in ${safe.cwd}`,
        safe.envFile && `# with the variables in ${safe.envFile}`,
      ];
  return lines.filter(Boolean).map(seen).join("\n");
}

/** The same in a few words, for a list. */
function brief(spec) {
  const safe = hide(spec, () => DOTS);
  if (!safe.url) return oneLine([safe.command, ...safe.args].map(quoted).join(" "), 200);
  try {
    return new URL(safe.url).host;
  } catch {
    return oneLine(safe.url, 200);
  }
}

/** Changes whenever what would be started or reached changes. */
function fingerprint(spec) {
  const sorted = (map) => Object.entries(map ?? {}).sort(([a], [b]) => (a < b ? -1 : 1));
  const { command, args, env, needs, cwd, envFile, url, headers, client } = spec;
  return createHash("sha256")
    .update(JSON.stringify([command, args, sorted(env), needs, cwd, envFile, url, sorted(headers), client?.id, client?.port]))
    .digest("hex");
}

// ---- Filling in what `${NAME}` stands for ----

/**
 * Knows the ways of Claude Code and Cursor: `${NAME}`, `${NAME:-otherwise}`, `${env:NAME}`, `${workspaceFolder}`,
 * and our own `${secret:NAME}`. What nobody knows stays as it is and is `missing`.
 */
function expand(spec, { env, home, place, secrets = {} }) {
  const missing = new Set();
  const used = {};
  const words = { userHome: home, workspaceFolder: place, workspaceFolderBasename: place && path.basename(place), pathSeparator: path.sep, "/": path.sep };
  const known = (map, name) => (Object.hasOwn(map, name) ? map[name] : undefined);
  const variables = { CLAUDE_PROJECT_DIR: place, ...env };
  const fill = (written) =>
    written?.replace(/\$\{([^{}]+)\}/g, (whole, inside) => {
      const word = known(words, inside);
      if (word) return word;
      const [, kind, name, otherwise] = /^(env:|secret:)?(.+?)(?::-(.*))?$/s.exec(inside);
      const value = known(kind === "secret:" ? secrets : variables, name);
      if (value) used[kind === "secret:" ? `secret ${name}` : name] = value;
      else if (otherwise === undefined) missing.add(name);
      return value || (otherwise ?? whole);
    });
  const filled = {
    ...spec,
    ...(spec.command && {
      command: fill(spec.command).replace(/^~(?=[\\/])/, home),
      args: spec.args.map(fill),
      env: each(spec.env, fill),
      cwd: fill(spec.cwd)?.replace(/^~(?=[\\/]|$)/, home),
      envFile: fill(spec.envFile),
    }),
    ...(spec.url && { url: fill(spec.url), headers: each(spec.headers, fill), client: { ...spec.client, id: fill(spec.client?.id), secret: fill(spec.client?.secret) } }),
  };
  return { spec: filled, missing: [...missing], used };
}

// ---- Finding them ----

const kept = new Map();

/** What `pick` finds in a file. Large files of other programs are only read again when they have changed. */
async function load(file, pick) {
  const { mtimeMs, size, ino } = await fs.stat(file);
  const state = `${mtimeMs} ${size} ${ino}`;
  const before = kept.get(file);
  if (before?.state === state) return before.found;
  if (size > LARGEST) throw new Error("too large");
  const found = await pick((await fs.readFile(file, "utf8")).replace(/^\uFEFF/, ""));
  kept.set(file, { state, found });
  return found;
}

/** One name for a folder, however it is written: Windows takes either slash and any capitals. */
const nameOf = (folder) => (WINDOWS ? path.normalize(folder).toLowerCase() : path.normalize(folder));
const inFile = (written) => (isMap(written.mcpServers) ? written.mcpServers : {});
const pickClaude = (written) => {
  const { projects, ...all } = JSON.parse(written);
  const own = Object.entries(isMap(projects) ? projects : {}).filter(([, one]) => isMap(one) && Object.keys(inFile(one)).length);
  return { all: inFile(all), projects: new Map(own.map(([folder, one]) => [nameOf(folder), inFile(one)])) };
};

/**
 * Everything set up on this computer that counts in a folder, in the order in which a name goes to the first.
 * `own` holds what was added in Tron. Files that cannot be read are named in `unread`.
 */
async function readServers({ home, folder, own = {}, env = process.env, parseToml }) {
  const servers = [];
  const unread = [];
  const add = (from, place, entries, make = fromJson) => {
    for (const [name, raw] of Object.entries(entries).slice(0, MOST)) {
      const spec = make(raw);
      const label = oneLine(name, 60);
      if (spec && label) servers.push({ id: [from, place, name].filter(Boolean).join(":"), name: label, from, place, spec, print: fingerprint(spec) });
    }
  };
  const read = async (called, use) => {
    try {
      await use();
    } catch (error) {
      if (error.code !== "ENOENT" && error.code !== "ENOTDIR") unread.push(called);
    }
  };
  const folders = await foldersOf(folder);
  const json = async (written) => inFile(JSON.parse(written));

  const claude = path.join(env.CLAUDE_CONFIG_DIR || home, ".claude.json");
  await read("~/.claude.json", async () => {
    const { all, projects } = await load(claude, pickClaude);
    add("claude", "", all);
    for (const at of [...folders].reverse()) add("claude", at, projects.get(nameOf(at)) ?? {});
  });

  const codex = path.join(env.CODEX_HOME || path.join(home, ".codex"), "config.toml");
  await read("~/.codex/config.toml", async () => {
    const found = await load(codex, async (written) => (/^\s*\[+\s*"?mcp_servers|^\s*mcp_servers/m.test(written) ? (await parseToml(written)).mcp_servers : {}));
    add("codex", "", isMap(found) ? found : {}, fromToml);
  });

  const cursor = path.join(home, ".cursor", "mcp.json");
  const sameFile = await fs.realpath(cursor).catch(() => cursor);
  await read("~/.cursor/mcp.json", async () => add("cursor", "", await load(cursor, json)));

  add("own", "", isMap(own) ? own : {});

  // Somebody else may have written these, so they are read afresh each time and may not lead out of the project.
  for (const at of [...folders].reverse()) {
    for (const name of [".mcp.json", ".cursor/mcp.json"]) {
      const file = path.join(at, name);
      await read(path.relative(folders[0], file), async () => {
        const real = await fs.realpath(file);
        if (real === sameFile || !within(folders[0], real) || (await fs.stat(real)).size > LARGEST) return;
        add("project", at, await json(await fs.readFile(real, "utf8")));
      });
    }
  }
  const known = new Set();
  return { servers: servers.filter(({ id }) => !known.has(id) && known.add(id)), unread };
}

module.exports = { readServers, fromJson, expand, hide, secretsOf, withoutKeys, scrub, exact, brief, oneLine };

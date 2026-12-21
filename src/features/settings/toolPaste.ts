/** What somebody pasted to add a tool: what Tron would add, and a sentence that says so before anything happens. */
export interface Pasted {
  servers: { name: string; entry: Record<string, unknown> }[];
  says: string;
}

type Entry = Record<string, unknown>;

const PLACEHOLDER = /<[^<>\s]*(?:key|token|secret|password|your|here)[^<>\s]*>|\b(?:YOUR|MY)_[A-Z0-9_]*[A-Z0-9]\b|\byour[-_](?:api[-_])?(?:key|token|secret)\b/i;

/** Words as a shell would split them. Null when a quote is never closed. */
export function words(text: string): string[] | null {
  const found: string[] = [];
  let word = "";
  let quote = "";
  let started = false;
  for (let i = 0; i < text.length; i++) {
    const letter = text[i];
    if (quote) {
      if (letter === quote) quote = "";
      else if (letter === "\\" && quote === '"' && '"\\$`'.includes(text[i + 1] ?? "")) word += text[++i];
      else word += letter;
    } else if (letter === "'" || letter === '"') {
      quote = letter;
      started = true;
    } else if (letter === "\\" && i + 1 < text.length) {
      const next = text[++i];
      if (next !== "\n") {
        word += next;
        started = true;
      }
    } else if (/\s/.test(letter)) {
      if (started) found.push(word);
      word = "";
      started = false;
    } else {
      word += letter;
      started = true;
    }
  }
  if (quote) return null;
  if (started) found.push(word);
  return found;
}

const GENERIC = new Set(["", "mcp", "server", "index", "main", "app", "src", "dist", "build", "stdio", "start"]);

const bare = (part: string) =>
  part
    .replace(/@[^@]*$/, "")
    .replace(/:[\w.-]+$/, "")
    .replace(/\.(?:m?[jt]s|cjs|py|exe|jar)$/i, "")
    .replace(/^(?:mcp[-_]server[-_]|server[-_]|mcp[-_])/i, "")
    .replace(/(?:[-_]mcp[-_]server|[-_]mcp|[-_]server)$/i, "");

/** "@modelcontextprotocol/server-postgres" is postgres, "ghcr.io/github/github-mcp-server" is github, "@playwright/mcp" is playwright. */
function plainName(word: string): string {
  const parts = word.replace(/^@/, "").split(/[\\/]/).filter((part) => part && part !== "." && part !== "..");
  return parts.map(bare).reverse().find((part) => !GENERIC.has(part.toLowerCase())) ?? "";
}

const RUNNERS: Record<string, string[]> = {
  npx: [], bunx: [], pnpx: [], uvx: [], pipx: ["run"], uv: ["run", "tool"], pnpm: ["dlx", "exec"], yarn: ["dlx"], npm: ["exec", "x"],
  docker: ["run"], podman: ["run"], deno: ["run"], bun: ["run", "x"], node: [], python: ["-m"], python3: ["-m"], go: ["run"], java: ["-jar"],
};
/** Options of the runners above that take the next word as their value. */
const VALUED = /^(?:-e|--env|-v|--volume|-p|--publish|--name|--network|--mount|-w|--workdir|--entrypoint|-u|--user|--env-file|-l|--label|--from|--with|--package|--python|-c|--config)$/;

function programName(command: string, args: string[]): string {
  const runner = command.split(/[\\/]/).at(-1)!.replace(/\.(?:exe|cmd)$/i, "");
  if (!(runner in RUNNERS)) return plainName(command) || runner;
  for (let i = 0; i < args.length; i++) {
    const word = args[i];
    if (RUNNERS[runner].includes(word)) continue;
    if (word.startsWith("-")) {
      if (VALUED.test(word)) i++;
      continue;
    }
    const name = plainName(word);
    if (!GENERIC.has(name.toLowerCase())) return name;
  }
  return runner;
}

/** "mcp.linear.app" is linear. */
function hostName(host: string): string {
  if (/^[\d.]+$|^\[/.test(host)) return "server";
  const parts = host.split(".").filter((part) => !/^(?:mcp|api|www|server|app|remote)$/i.test(part));
  return (parts.length > 1 ? parts.slice(0, -1) : parts).at(-1) || host.split(".")[0];
}

function address(text: string): { name: string; entry: Entry } | null {
  try {
    const url = new URL(text);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return { name: hostName(url.hostname), entry: { type: /\/sse\/?$/.test(url.pathname) ? "sse" : "http", url: url.href } };
  } catch {
    return null;
  }
}

const pairOf = (text: string, between: string): [string, string] | null => {
  const at = text.indexOf(between);
  return at > 0 ? [text.slice(0, at).trim(), text.slice(at + between.length).trim()] : null;
};

/** `claude mcp add [options] name command args` and `claude mcp add --transport http name url`. */
function claudeAdd(rest: string[]): { name: string; entry: Entry } | null {
  if (rest[0] === "add-json") {
    const entry = fromJsonText(rest[2] ?? "");
    return rest[1] && entry?.length === 1 ? { name: rest[1], entry: entry[0].entry } : null;
  }
  const env: Record<string, string> = {};
  const headers: Record<string, string> = {};
  const loose: string[] = [];
  let transport = "stdio";
  let i = 1;
  for (; i < rest.length && rest[i] !== "--"; i++) {
    const word = rest[i];
    const value = () => rest[++i] ?? "";
    if (word === "-e" || word === "--env") {
      const pair = pairOf(value(), "=");
      if (pair) env[pair[0]] = pair[1];
    } else if (word === "-H" || word === "--header") {
      const pair = pairOf(value(), ":");
      if (pair) headers[pair[0]] = pair[1];
    } else if (word === "-t" || word === "--transport") transport = value();
    else if (/^-/.test(word) && !/=/.test(word)) value();
    else if (!/^-/.test(word)) loose.push(word);
  }
  const [name, ...given] = loose;
  const command = [...given, ...rest.slice(i + 1)];
  if (!name || !command.length) return null;
  if (transport === "http" || transport === "sse") {
    return { name, entry: { type: transport, url: command[0], ...(Object.keys(headers).length && { headers }) } };
  }
  return { name, entry: { command: command[0], args: command.slice(1), ...(Object.keys(env).length && { env }) } };
}

/** `codex mcp add name [--env K=V] -- command args`, or `--url`. */
function codexAdd(rest: string[]): { name: string; entry: Entry } | null {
  const [name] = rest;
  const env: Record<string, string> = {};
  let url = "";
  let i = 1;
  for (; i < rest.length && rest[i] !== "--"; i++) {
    if (rest[i] === "--env") {
      const pair = pairOf(rest[++i] ?? "", "=");
      if (pair) env[pair[0]] = pair[1];
    } else if (rest[i] === "--url") url = rest[++i] ?? "";
  }
  const command = rest.slice(i + 1);
  if (!name) return null;
  if (url) return { name, entry: { type: "http", url } };
  return command.length ? { name, entry: { command: command[0], args: command.slice(1), ...(Object.keys(env).length && { env }) } } : null;
}

function fromCommand(text: string): { name: string; entry: Entry } | null {
  const all = words(text.replace(/^\s*\$\s+/, ""));
  if (!all?.length) return null;
  const env: Record<string, string> = {};
  while (all.length && /^[A-Za-z_]\w*=/.test(all[0])) {
    const [name, value] = pairOf(all.shift()!, "=")!;
    env[name] = value;
  }
  const [command, ...args] = all;
  if (!command) return null;
  if (command === "claude" && args[0] === "mcp") return claudeAdd(args.slice(1));
  if (command === "codex" && args[0] === "mcp" && args[1] === "add") return codexAdd(args.slice(2));
  if (/^https?:\/\//.test(command) && !args.length) return address(command);
  return { name: programName(command, args), entry: { command, args, ...(Object.keys(env).length && { env }) } };
}

const isEntry = (value: unknown): value is Entry =>
  !!value && typeof value === "object" && !Array.isArray(value) && ["command", "url", "serverUrl", "httpUrl"].some((key) => typeof (value as Entry)[key] === "string");

/** Windsurf writes serverUrl and Gemini httpUrl where the others write url. */
const asEntry = ({ serverUrl, httpUrl, ...entry }: Entry): Entry => ({ ...entry, ...((serverUrl ?? httpUrl) !== undefined && !entry.url && { url: serverUrl ?? httpUrl }) });

function nameOfEntry(entry: Entry): string {
  if (typeof entry.command === "string") return programName(entry.command, Array.isArray(entry.args) ? entry.args.map(String) : []);
  return address(String(entry.url))?.name ?? "tool";
}

function fromJsonText(text: string): Pasted["servers"] | null {
  let value: unknown;
  for (const tried of [text, `{${text}}`]) {
    try {
      value = JSON.parse(tried);
      break;
    } catch {
      // A README often shows only the part inside the braces.
    }
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const outer = value as Entry;
  const nested = (outer.mcp as Entry | undefined)?.servers;
  const listed = [outer.mcpServers, outer.servers, nested, outer.context_servers].find((one) => one && typeof one === "object");
  if (isEntry(outer)) return [{ name: nameOfEntry(asEntry(outer)), entry: asEntry(outer) }];
  const found = Object.entries((listed ?? outer) as Entry).flatMap(([name, entry]) => (isEntry(entry) ? [{ name, entry: asEntry(entry) }] : []));
  return found.length ? found : null;
}

const list = (names: string[]) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

export function readPaste(text: string): Pasted | null {
  const given = text.trim();
  if (!given) return null;
  const json = /^[{"]/.test(given) ? fromJsonText(given) : null;
  if (!json && given.startsWith("{")) return null;
  const one = json || /^(?!https?:)[a-z][\w+.-]*:\/\//i.test(given) ? null : address(given) ?? fromCommand(given);
  const servers = json ?? (one ? [one] : []);
  if (!servers.length) return null;
  const quoted = (name: string) => `“${name}”`;
  const first = servers[0];
  let says =
    servers.length > 1
      ? `Adds ${list(servers.map((server) => quoted(server.name)))}.`
      : typeof first.entry.url === "string"
        ? `Connects to ${address(first.entry.url) ? new URL(first.entry.url).host : first.entry.url} and calls it ${quoted(first.name)}.`
        : `Runs a program on this computer and calls it ${quoted(first.name)}.`;
  const placeholder = PLACEHOLDER.exec(given)?.[0];
  if (placeholder) says += ` Put your own value in place of ${placeholder} first.`;
  return { servers, says };
}

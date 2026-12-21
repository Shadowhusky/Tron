import { codeInAddress } from "../../services/signIn";

export interface SshAddress {
  host: string;
  port?: number;
  username?: string;
  privateKeyPath?: string;
}

/** What the address field holds. Commands are only read, never run. */
export type Target =
  /** Empty, or not finished yet. */
  | { kind: "none" }
  /** Can only be a name from the list. */
  | { kind: "words" }
  | { kind: "invalid"; reason: string }
  /** `word`: a bare host, just as likely to be a name from the list. */
  | { kind: "ssh"; address: SshAddress; word: boolean; note?: string }
  /** `code` is for signing in, when the link came with one. */
  | { kind: "tron"; url: string; code?: string; note?: string };

export const TRON_PORT = 3888;
const WITH_VALUE = "BbcDEeFIiJLlmOoPpQRSWw";
/** Flags that change what you get. The rest (verbosity, compression, terminal) are dropped quietly. */
const NOTABLE = "AfgMNsXY";
const FORWARDS = "LRD";

const none: Target = { kind: "none" };
const invalid = (reason: string): Target => ({ kind: "invalid", reason });

const UNREADABLE = "That address does not look right. Try user@host or user@host:2222.";
const NO_PASSWORD = "Leave the password out of the address. You can type it in the next step.";
const BAD_PORT = "A port is a number from 1 to 65535.";
const JUMP = "Tron cannot go through a jump host. Connect to the jump host, then use ssh from there.";
const PROXY = "Tron does not run proxy commands, so it cannot use this one.";
const OTHER_CONFIG = "Tron only reads ~/.ssh/config. Type the address from that file instead.";

export const validPort = (port: number) => Number.isInteger(port) && port >= 1 && port <= 65535;
const homePath = (path: string) => path.replace(/^\$(?:HOME|\{HOME\})(?=[\\/])/, "~");

function shellWords(command: string): string[] {
  return (command.match(/(?:[^\s"'\\]|\\.|"[^"]*"|'[^']*')+/g) ?? []).map((word) =>
    word.replace(/\\([\s"'\\])|["']/g, "$1"),
  );
}

function readAddress(text: string): SshAddress | Target {
  const rest = text.replace(/^ssh:\/\//i, "").replace(/\/+$/, "");
  const at = rest.lastIndexOf("@");
  const username = at < 0 ? undefined : rest.slice(0, at);
  const where = rest.slice(at + 1);
  if (username?.includes(":")) return invalid(NO_PASSWORD);
  if (username && /[\s/?#"'`;|&<>()]/.test(username)) return invalid(UNREADABLE);
  if (username === "" || !where || /^\[[^\]]*$/.test(where)) return none;

  const v6 = /^\[([\da-f:.]+(?:%[\w.-]+)?)\](?::(.*))?$/i.exec(where) ?? /^((?=.*:.*:)[\da-f:.]+(?:%[\w.-]+)?)$/i.exec(where);
  const [host, port] = v6 ? [v6[1], v6[2]] : [where.split(":")[0], where.split(":").slice(1).join(":") || undefined];
  if (!v6 && !/^[\p{L}\p{N}_][\p{L}\p{N}_.-]*$/u.test(host)) return invalid(UNREADABLE);
  if (port && !/^\d+$/.test(port)) return invalid("After the colon comes a port number, like user@host:2222.");
  if (port && !validPort(Number(port))) return invalid(BAD_PORT);
  return {
    host: host.replace(/\.$/, ""),
    ...(port && { port: Number(port) }),
    ...(username && { username }),
  };
}

function readCommand(args: string[]): Target {
  const flags: Partial<SshAddress> = {};
  const leftOut: string[] = [];
  let where = "";
  let forwards = false;

  const option = (text: string): Target | undefined => {
    const [, name = "", value = ""] = /^(\w+)(?:\s*=\s*|\s+)(.+)$/.exec(text) ?? [];
    const key = name.toLowerCase();
    if (value !== "none" && key === "proxyjump") return invalid(JUMP);
    if (value !== "none" && key === "proxycommand") return invalid(PROXY);
    if (key === "port") flags.port = Number(value);
    else if (key === "user") flags.username = value;
    else if (key === "identityfile") flags.privateKeyPath = homePath(value);
    else if (key === "hostname") flags.host = value;
    else leftOut.push(name || text);
  };

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (!arg.startsWith("-")) {
      if (where) {
        leftOut.push("the command after the address");
        break;
      }
      where = arg;
      continue;
    }
    for (let j = 1; j < arg.length; j++) {
      const flag = arg[j];
      if (!WITH_VALUE.includes(flag)) {
        if (NOTABLE.includes(flag)) leftOut.push(`-${flag}`);
        continue;
      }
      const value = arg.slice(j + 1) || args[++i];
      if (!value) return none;
      if (flag === "J" || flag === "W") return invalid(JUMP);
      if (flag === "F") return invalid(OTHER_CONFIG);
      if (flag === "p") flags.port = Number(value);
      else if (flag === "l") flags.username = value;
      else if (flag === "i") flags.privateKeyPath = homePath(value);
      else if (flag === "o") {
        const refused = option(value);
        if (refused) return refused;
      } else {
        leftOut.push(`-${flag} ${value}`);
        forwards ||= FORWARDS.includes(flag);
      }
      break;
    }
  }

  if (!where) return none;
  if (flags.port !== undefined && !validPort(flags.port)) return invalid(BAD_PORT);
  const address = readAddress(where);
  if ("kind" in address) return address;
  if (flags.host && "kind" in readAddress(flags.host)) return invalid(UNREADABLE);
  const merged = { ...address, ...flags };
  return {
    kind: "ssh",
    address: merged,
    word: Object.keys(merged).length === 1 && !/[.:]/.test(merged.host),
    ...(leftOut.length && {
      note: `Left out: ${leftOut.join(", ")}.${forwards ? " You can forward ports once connected." : ""}`,
    }),
  };
}

function readLink(text: string): Target {
  let link: URL;
  try {
    link = new URL(text.replace(/^ws/i, "http"));
  } catch {
    return none;
  }
  if (link.username || link.password) return invalid("Leave the user name and password out of the link.");
  const code = codeInAddress(link.hash);
  const whole = /^\/(ws\/?)?$/.test(link.pathname) && !link.search && (!link.hash || code);
  return { kind: "tron", url: link.origin, ...(code && { code }), ...(!whole && { note: "Only the address is used." }) };
}

export function parseTarget(raw: string): Target {
  const text = raw.trim().replace(/^`+|`+$/g, "").replace(/^[$%>#]\s+/, "").trim();
  if (!text) return none;
  if (/^ssh(\s|$)/i.test(text)) return readCommand(shellWords(text).slice(1));
  if (/^(https?|wss?):\/\//i.test(text)) return readLink(text);
  if (/^(?!ssh:)[a-z][a-z\d+.-]*:\/\//i.test(text))
    return invalid("Tron connects over SSH, or to a link that starts with http:// or https://.");
  if (/\s/.test(text)) return { kind: "words" };

  const address = readAddress(text);
  if ("kind" in address) return address;
  const { host, port, username } = address;
  if (port === TRON_PORT && !username && !/^ssh:/i.test(text))
    return { kind: "tron", url: tronUrl(host) };
  return { kind: "ssh", address, word: !port && !username && !/[.:]|^ssh:/i.test(text) };
}

/** Where a Tron on that host is served, as far as a host alone can tell. */
export function tronUrl(host: string, secure = false): string {
  const name = host.includes(":") ? `[${host}]` : host;
  return secure ? `https://${name}` : `http://${name}:${TRON_PORT}`;
}

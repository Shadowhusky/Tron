import type { SSHConnectionConfig } from "../../types";
import type { Listed } from "./machineList";
import { pinnedKey, type SshProfile } from "./profiles";
import { parseTarget, TRON_PORT, tronUrl, validPort } from "./target";
import { newId } from "../../utils/id";

/** The form of an open row. */
export interface Draft {
  via: "ssh" | "tron";
  /** The saved machine's id, or the one a new machine will get. */
  id: string;
  name: string;
  host: string;
  port: string;
  username: string;
  /** Sign in with a key file. Otherwise with the password, or the usual SSH keys when it is empty. */
  useKey: boolean;
  keyPath: string;
  /** undefined: the saved one, not touched. */
  password?: string;
  passphrase?: string;
  keep: boolean;
  /** Host key trusted during this visit. */
  fingerprint?: string;
  url: string;
  /** For a Tron that lets in only devices it knows: the code its settings show, or its password. */
  code: string;
  /** What that Tron asked for. Its field stays from then on. */
  asks?: "code" | "password";
}

export type Need = "host" | "port" | "username" | "password" | "key" | "passphrase" | "url" | "code";

/** What a machine is called until somebody names it. */
export const tronName = (url: string) => url.replace(/^https?:\/\//, "").replace(new RegExp(`:${TRON_PORT}$`), "");
const sshName = ({ username, host }: { username?: string; host: string }) => `${username}@${host}`;

export function draftOf(machine: Listed, user: string, runsTron = false): Draft {
  const profile = machine.saved && "ssh" in machine.saved ? machine.saved.ssh : undefined;
  const tron = machine.saved && "tron" in machine.saved ? machine.saved.tron : undefined;
  const { host = "", port = 22, username = user, privateKeyPath = "" } = machine.ssh ?? {};
  const secure = location.protocol === "https:";
  const unnamed = machine.source === "typed" || machine.name === (tron ? tronName(tron.url) : sshName({ host, username }));
  return {
    via: machine.tronUrl || runsTron ? "tron" : "ssh",
    id: profile?.id ?? tron?.id ?? newId(),
    name: unnamed ? "" : machine.name,
    host,
    port: String(port),
    username,
    useKey: profile ? profile.authMethod === "key" : !!privateKeyPath,
    keyPath: privateKeyPath,
    password: profile?.savedPassword ? undefined : "",
    passphrase: profile?.savedPassphrase ? undefined : "",
    keep: !!profile?.saveCredentials,
    fingerprint: profile?.fingerprint,
    url: machine.tronUrl ?? tronUrl((secure && machine.also) || host, secure),
    code: machine.code ?? "",
    asks: machine.code ? "code" : undefined,
  };
}

/** Secrets and trust belong to one address, so they do not follow the machine to another. */
export function change(draft: Draft, changes: Partial<Draft>): Draft {
  const moved = (["host", "port"] as const).some((key) => changes[key] !== undefined && changes[key] !== draft[key]);
  const fresh = moved ? { fingerprint: undefined, password: "", passphrase: "", keep: false } : {};
  const relinked = changes.url !== undefined && changes.url !== draft.url ? { code: "", asks: undefined } : {};
  return { ...draft, ...fresh, ...relinked, ...changes };
}

/** An address field also takes user@host and ssh commands, and puts every part where it belongs. */
export function readInto(text: string): Partial<Draft> {
  const target = /@|^ssh[\s:]/.test(text) ? parseTarget(text) : null;
  if (target?.kind !== "ssh") return { host: text };
  const { host, port, username, privateKeyPath } = target.address;
  return {
    host,
    ...(port && { port: String(port) }),
    ...(username && { username }),
    ...(privateKeyPath && { useKey: true, keyPath: privateKeyPath }),
  };
}

const bare = (host: string) => host.trim().replace(/^\[|\]$/g, "");

export function toProfile(draft: Draft, profiles: SshProfile[]): SSHConnectionConfig {
  const saved = profiles.find((p) => p.id === draft.id);
  const host = bare(draft.host);
  const port = Number(draft.port);
  const username = draft.username.trim();
  const password = draft.password ?? saved?.savedPassword ?? "";
  const authMethod = draft.useKey ? "key" : password ? "password" : "agent";
  return {
    id: draft.id,
    name: draft.name.trim() || sshName({ username, host }),
    host,
    port,
    username,
    authMethod,
    privateKeyPath: draft.useKey ? draft.keyPath.trim() : undefined,
    password: authMethod === "password" ? password : undefined,
    passphrase: draft.useKey ? (draft.passphrase ?? saved?.savedPassphrase) || undefined : undefined,
    saveCredentials: authMethod !== "agent" && draft.keep,
    fingerprint: pinnedKey(profiles, { host, port }) ?? draft.fingerprint,
  };
}

export const tronOrigin = (draft: Draft) => {
  const link = draft.url.trim();
  const target = parseTarget(/^\w+:\/\//.test(link) ? link : `http://${link}`);
  return target.kind === "tron" ? target.url : null;
};

/** The name a machine gets when the field for it stays empty. */
export function defaultName(draft: Draft): string {
  if (draft.via === "ssh") return sshName({ username: draft.username.trim() || "user", host: bare(draft.host) });
  const url = tronOrigin(draft);
  return url ? tronName(url) : "";
}

/** The first thing that keeps the form from being used, with what to say about it. */
export function problemWith(draft: Draft): { need: Need; text: string } | null {
  if (draft.via === "tron") {
    if (!tronOrigin(draft)) return { need: "url", text: "Enter a link like http://192.168.1.10:3888." };
    if (draft.asks && !draft.code.trim()) return { need: "code", text: draft.asks === "code" ? "Type the code." : "Type the password." };
    return null;
  }
  const host = bare(draft.host);
  if (!host || /[\s/@?#]/.test(host)) return { need: "host", text: "Enter the machine's address." };
  if (!validPort(Number(draft.port))) return { need: "port", text: "A port is a number from 1 to 65535." };
  if (!draft.username.trim()) return { need: "username", text: "Enter the user to sign in as." };
  if (draft.useKey && !draft.keyPath.trim()) return { need: "key", text: "Choose a key file." };
  return null;
}

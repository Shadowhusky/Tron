import { IPC } from "../../constants/ipc";
import { probeServer } from "../../services/probeServer";
import { getRemoteHostName } from "../../services/remote-bridge";
import { tronToken } from "../../services/savedHosts";
import { SignInNeeded } from "../../services/signIn";
import type { SSHConnectionConfig } from "../../types";
import { defaultName, toProfile, tronName, tronOrigin, type Draft } from "./draft";
import type { Failure } from "./explain";
import { readSsh, saveTron } from "./profiles";

export interface Ways {
  onSsh: (profile: SSHConnectionConfig, signal?: AbortSignal) => Promise<void>;
  onRemote: (url: string, signal?: AbortSignal) => Promise<void>;
}

/** A test signs in and leaves again, without opening a session. */
export type Goal = "connect" | "test";

export type Attempt =
  /** `pin` is set while signing in right after its key was accepted. */
  | { step: "busy"; goal: Goal; text: string; pin?: string }
  /** A key to compare by eye. `was` is set when another one was trusted before. */
  | { step: "key"; goal: Goal; pin: string; was?: string }
  | ({ step: "failed" } & Failure)
  | { step: "passed"; text: string };

interface Run {
  draft: Draft;
  goal: Goal;
  ways: Ways;
  signal: AbortSignal;
  say: (text: string) => void;
}

const invoke = (channel: string, data: unknown) => window.electron.ipcRenderer.invoke(channel, data);

async function readKey({ host, port }: SSHConnectionConfig): Promise<string> {
  const pin = await invoke(IPC.SSH_INSPECT_HOST, { host, port });
  if (!/^SHA256:[\w+/]{43}$/.test(pin)) throw new Error("This Tron cannot check the machine's key. Update it, then try again.");
  return pin;
}

async function overSsh({ draft, goal, ways, signal, say }: Run): Promise<Attempt | null> {
  say(`Waiting for ${draft.name.trim() || draft.host.trim()}`);
  const profile = toProfile(draft, await readSsh());
  signal.throwIfAborted();
  if (!profile.fingerprint) return { step: "key", goal, pin: await readKey(profile) };

  say(`Signing in as ${profile.username}`);
  try {
    if (goal === "connect") {
      await ways.onSsh(profile, signal);
      return null;
    }
    const started = performance.now();
    const result = await invoke(IPC.SSH_TEST_CONNECTION, profile);
    if (!result?.success) throw new Error(result?.error || "The machine did not answer.");
    const ms = Math.round(performance.now() - started);
    return { step: "passed", text: `Signed in as ${profile.username} in ${ms} ms. No session was opened.` };
  } catch (e) {
    if (signal.aborted || !/host key changed/i.test((e as Error).message)) throw e;
    return { step: "key", goal, pin: await readKey(profile), was: profile.fingerprint };
  }
}

async function overTron({ draft, goal, ways, signal, say }: Run): Promise<Attempt | null> {
  const url = tronOrigin(draft)!;
  if (location.protocol === "https:" && url.startsWith("http:"))
    throw new Error("This page is secure, so it can only reach links that start with https://.");
  say(`Waiting for ${tronName(url)}`);
  const token = await tronToken(url);
  if (goal === "test") {
    try {
      const { kind, ms } = await probeServer(url, signal, { token });
      return { step: "passed", text: `${kind} answered in ${ms} ms. No session was opened.` };
    } catch (e) {
      if (!(e instanceof SignInNeeded) || e.refusal || !draft.code.trim()) throw e;
      return { step: "passed", text: `${e.host || "Tron"} answered. The ${e.needs} is used when you connect.` };
    }
  }
  let name = draft.name.trim();
  if (draft.code.trim()) {
    const signedIn = await probeServer(url, signal, { token, code: draft.code.trim() });
    name ||= signedIn.host;
    // A code works once, so what it gave is kept before anything else can go wrong.
    if (signedIn.token) await saveTron({ id: draft.id, name: name || defaultName(draft), url, deviceToken: signedIn.token });
  }
  await ways.onRemote(url, signal);
  name ||= getRemoteHostName(url) || defaultName(draft);
  await saveTron({ id: draft.id, name, url, lastConnected: Date.now() }).catch(() =>
    window.dispatchEvent(new CustomEvent("tron:toast", { detail: { message: "Connected, but this machine could not be saved." } })),
  );
  return null;
}

/** Resolves to what to show next, or to null once a session is open. */
export const attempt = (run: Run) => (run.draft.via === "tron" ? overTron(run) : overSsh(run));

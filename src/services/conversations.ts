import { IPC } from "../constants/ipc";
import type { AssistantMode, Attachment } from "../features/agent/assistant";
import type { Answer } from "../features/box/Decision";
import type { QueueItem } from "../features/box/Queue";
import type { AIConfig, AttachedImage } from "../types";
import { changeSince, withChange, type Change, type Conversation } from "../utils/conversation";

/** What somebody does in a conversation. On a device it happens in the app, which has the conversation. */
export interface Acts {
  /** False when the app could not take it. Then the text stays where it is. */
  ask(about: { prompt: string; mode?: AssistantMode; images?: AttachedImage[]; attachment?: Attachment | null }): boolean;
  /** `command` is what they were asked about, so that no answer counts for a question that came later. */
  answer(about: { answer: Answer; command: string }): void;
  /** What was asked goes back to whoever has stopped it. */
  stop(): { prompt: string; images: AttachedImage[] } | undefined;
  steer(text: string): void;
  say(text: string): void;
  clear(): void;
  think(wanted: boolean): void;
  /** False when the app cannot ask that model. */
  model(about: Pick<AIConfig, "provider" | "model">): boolean;
  add(item: Omit<QueueItem, "id">): void;
  /** Takes back what a request changed, or does it again. */
  turn(about: { id: string; way: "undo" | "redo" }): Promise<void>;
  queue(about: { does: "change" | "remove" | "tellNow" | "hold" | "resume" | "clear" | "order"; id?: string | null; content?: string; ids?: string[] }): void;
}

type Listener = (conversation: Conversation) => void;
const ipc = () => window.electron!.ipcRenderer;

// In the app

interface Host {
  now(): Conversation;
  act(act: keyof Acts, about: unknown): unknown;
}
const hosts = new Map<string, Host>();
/** What devices have been told, by session. */
const told = new Map<string, { v: number; conversation: Conversation }>();
let count = 0;

export function hostConversation(sessionId: string, host: Host) {
  hosts.set(sessionId, host);
  return () => void (hosts.get(sessionId) === host && hosts.delete(sessionId));
}

export function tellDevices(sessionId: string) {
  const was = told.get(sessionId);
  const now = was && hosts.get(sessionId)?.now();
  const change = now && changeSince(was.conversation, now, was.v + 1);
  if (!change) return;
  told.set(sessionId, { v: change.v, conversation: now });
  ipc().send(IPC.APP_CONVERSATION_CHANGED, { id: sessionId, change });
}

/** From now on devices hear what changes. */
export function conversationFor(sessionId: string) {
  const host = hosts.get(sessionId);
  if (!host) throw new Error("That terminal is closed in the app.");
  tellDevices(sessionId);
  if (!told.has(sessionId)) told.set(sessionId, { v: (count += 1_000_000), conversation: host.now() });
  return told.get(sessionId)!;
}

export function noDeviceLooks(sessionId: string) {
  told.delete(sessionId);
  // Somebody may have begun to change what waits there.
  hosts.get(sessionId)?.act("queue", { does: "hold", id: null });
}

export function actHere(sessionId: string, act: keyof Acts, about: unknown) {
  const host = hosts.get(sessionId);
  if (!host) throw new Error("That terminal is closed in the app.");
  return host.act(act, about);
}

// On a device

interface Mirror {
  v: number;
  conversation?: Conversation;
  /** What came while everything was asked for. */
  early: Change[] | null;
  show: Listener;
  again?: ReturnType<typeof setTimeout>;
}
const mirrors = new Map<string, Mirror>();
const AGAIN_MS = [1_000, 2_000, 5_000, 15_000];
let isListening = false;

function take(mirror: Mirror, change: Change) {
  if (change.v !== mirror.v + 1) return;
  mirror.v = change.v;
  mirror.conversation = withChange(mirror.conversation!, change);
}

async function load(sessionId: string, tries = 0) {
  const mirror = mirrors.get(sessionId);
  if (!mirror) return;
  clearTimeout(mirror.again);
  mirror.early ??= [];
  try {
    const all: Pick<Mirror, "v" | "conversation"> = await ipc().invoke(IPC.APP_CONVERSATION, { sessionId });
    if (mirrors.get(sessionId) !== mirror) return;
    Object.assign(mirror, all);
    for (const change of mirror.early ?? []) take(mirror, change);
    mirror.early = null;
    mirror.show(mirror.conversation!);
  } catch {
    if (mirrors.get(sessionId) === mirror) mirror.again = setTimeout(() => void load(sessionId, tries + 1), AGAIN_MS[Math.min(tries, AGAIN_MS.length - 1)]);
  }
}

function listen() {
  isListening = true;
  ipc().on(IPC.APP_CONVERSATION_CHANGED, ({ id, change }: { id: string; change?: Change }) => {
    const mirror = mirrors.get(id);
    if (!mirror) return;
    // Without a change the app only says that it begins again.
    if (!change) return void load(id);
    if (mirror.early) return void mirror.early.push(change);
    if (change.v > mirror.v + 1) return void load(id);
    take(mirror, change);
    mirror.show(mirror.conversation!);
  });
}

/** Shows the conversation that the app has for this session, and follows it. */
export function mirrorConversation(sessionId: string, show: Listener) {
  if (!isListening) listen();
  const mirror: Mirror = { v: 0, early: [], show };
  mirrors.set(sessionId, mirror);
  void load(sessionId);
  return () => {
    clearTimeout(mirror.again);
    if (mirrors.get(sessionId) === mirror) mirrors.delete(sessionId);
  };
}

/** The app has the conversation of this session. */
export const isMirrored = (sessionId: string) => mirrors.has(sessionId);

/** After the connection was gone, changes may have been missed. */
export const lookAgain = (sessionId: string) => void load(sessionId);

export const actInApp = <K extends keyof Acts>(sessionId: string, act: K, ...[about]: Parameters<Acts[K]>): Promise<Awaited<ReturnType<Acts[K]>>> =>
  ipc().invoke(IPC.APP_ACT, { sessionId, act, about });

import type { PictureSize, SaidPicture } from "../../shared/transcript.cjs";
import { IPC } from "../constants/ipc";
import type { QueueItem } from "../features/box/Queue";
import type { AgentStep, AttachedImage } from "../types";
import type { Conversation } from "../utils/conversation";
import { base64Of, blobOf } from "../utils/droppedFiles";
import { newId } from "../utils/id";
import { isElectronApp } from "../utils/platform";
import { deviceToken } from "./page";
import { isRemoteSession } from "./remote-bridge";

// A conversation goes over the socket, its pictures beside it. Each is large, and nothing else would get through until it
// has arrived.

// In the app

const names = new WeakMap<AttachedImage, string>();
function nameOf(image: AttachedImage) {
  if (!names.has(image)) names.set(image, newId());
  return names.get(image)!;
}

/** What a device gets first: everything about a picture, and where it is. */
export const light = (image: AttachedImage): AttachedImage => ({ ...image, base64: "", at: nameOf(image) });

const lightOnes = new WeakMap<object, object>();
function once<T extends object>(from: T, make: () => T) {
  if (!lightOnes.has(from)) lightOnes.set(from, make());
  return lightOnes.get(from) as T;
}
const picturesIn = ({ payload }: AgentStep): AttachedImage[] => (Array.isArray(payload?.images) ? payload.images : []);
const lightStep = (step: AgentStep) => (picturesIn(step).length ? once(step, () => ({ ...step, payload: { ...step.payload, images: step.payload.images.map(light) } })) : step);
const lightItem = (item: QueueItem) => (item.images?.length ? once(item, () => ({ ...item, images: item.images!.map(light) })) : item);

/** The conversation as it goes to devices. What has not changed stays the same object. */
export const withoutPictures = (now: Conversation): Conversation => ({ ...now, thread: now.thread.map(lightStep), queue: now.queue.map(lightItem) });

/** What devices have brought for a request that comes right after it. */
const brought = new Map<string, AttachedImage>();
const MOST_BROUGHT = 30;

export function keepPicture(image: AttachedImage) {
  const at = nameOf(image);
  brought.set(at, image);
  if (brought.size > MOST_BROUGHT) brought.delete(brought.keys().next().value!);
  return at;
}

export function pictureAt({ thread, queue }: Conversation, at?: string) {
  const image = brought.get(at!) ?? [...thread.flatMap(picturesIn), ...queue.flatMap(({ images = [] }) => images)].find((one) => names.get(one) === at);
  if (!image) throw new Error("That picture is gone.");
  return image;
}

// On a device

const PATIENCE_MS = 60_000;
/** Those that this device has brought itself need not come back. */
const own = new Map<string, Blob>();
const MOST_OWN = 12;

async function beside(about: Record<string, string>, body?: Blob, signal = AbortSignal.timeout(PATIENCE_MS)) {
  const headers = { "X-Tron-Token": deviceToken(), ...(body && { "Content-Type": body.type }) };
  const answer = await fetch(`/api/picture?${new URLSearchParams(about)}`, { method: body ? "POST" : "GET", headers, body, signal });
  if (!answer.ok) throw new Error("The computer does not answer.");
  return answer;
}

/** Brings a picture to the app, and answers what stands for it in a request. */
export async function bring(sessionId: string, image: AttachedImage): Promise<AttachedImage> {
  if (image.at) return image;
  const blob = blobOf(image.base64, image.mediaType);
  const { name, width = 0, height = 0 } = image;
  const { at }: { at: string } = await (await beside({ sessionId, name, width: String(width), height: String(height) }, blob)).json();
  own.set(at, blob);
  if (own.size > MOST_OWN) own.delete(own.keys().next().value!);
  return { ...image, base64: "", at };
}

const pictureFromApp = async (sessionId: string, at: string, signal?: AbortSignal) => own.get(at) ?? (await beside({ sessionId, at }, undefined, signal)).blob();

// Of an agent in the terminal

/** Those in one line of its file, which stay there until they are shown. See `Transcripts.picture`. */
export const picturesAt = (conversation: string, place: number, from: number, sizes: PictureSize[], name = "Picture"): AttachedImage[] =>
  sizes.map((size, i) => ({ base64: "", mediaType: "", name, at: `said/${conversation}/${place}/${from + i}`, ...size }));

async function pictureFromAgent(sessionId: string, at: string) {
  const picture = (await window.electron!.ipcRenderer.invoke(IPC.TERMINAL_SAID_PICTURE, { sessionId, at })) as SaidPicture | null;
  if (!picture) throw new Error("That picture is gone.");
  return blobOf(picture.base64, picture.mediaType);
}

export const pictureOf = (sessionId: string, at: string, signal?: AbortSignal) =>
  at.startsWith("said/") && (isElectronApp() || isRemoteSession(sessionId)) ? pictureFromAgent(sessionId, at) : pictureFromApp(sessionId, at, signal);

/** The picture itself, to send it again. */
export const whole = async (sessionId: string, { at, ...image }: AttachedImage): Promise<AttachedImage> => ({ ...image, ...(at && { base64: await base64Of(await pictureOf(sessionId, at)) }) });

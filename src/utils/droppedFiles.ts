import { deviceToken } from "../services/page";
import { isRemoteSession } from "../services/remote-bridge";
import type { Machine } from "./machines";
import { isElectronApp } from "./platform";

/** Larger things are not copied. */
export const MOST_COPIED = 25 * 1024 * 1024;

/** The shell that wants a file. */
export interface AtShell {
  sessionId: string;
  /** The computer it runs on. */
  machine: string;
  /** That is this one, where a file has its own place already. */
  isHere: boolean;
  /** It runs at the other end of an SSH connection. */
  ssh: boolean;
}
export const atShell = (sessionId: string, { name, kind }: Pick<Machine, "name" | "kind">): AtShell => ({ sessionId, machine: name, isHere: kind === "local", ssh: kind === "ssh" });

export function base64Of(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).slice(String(reader.result).indexOf(",") + 1));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

export const blobOf = (base64: string, type: string) => new Blob([Uint8Array.from(atob(base64), (letter) => letter.charCodeAt(0))], { type });

const extension = (blob: Blob) =>
  (blob instanceof File && /\.([a-z0-9]{1,8})$/i.exec(blob.name)?.[1]) || blob.type.split("/")[1]?.replace("jpeg", "jpg") || "bin";

/**
 * Excel, Word and others copy a picture of a text beside the text, and then the text is meant. A copied file or picture
 * can bring its name or its address along, which is not.
 */
export function meansText(text: string, files: { name: string }[]): boolean {
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  return lines.some((line) => !/^(https?|file|data|blob):\S+$/i.test(line) && !files.some(({ name }) => line === name || line.endsWith(`/${name}`)));
}

/** A browser sends a file beside the socket, so that everything else goes on meanwhile. Undefined where the server does not take it like that. */
async function sendBeside(blob: Blob, about: Record<string, string>): Promise<string | undefined> {
  const answer = await fetch(`/api/keep?${new URLSearchParams(about)}`, { method: "POST", headers: { "X-Tron-Token": deviceToken(), "Content-Type": "application/octet-stream" }, body: blob });
  if (answer.status === 403 || answer.status === 404) return undefined;
  return (await answer.json()).path;
}

/** Saves a copy where the shell can open it, on the computer it runs on, and answers the path there. */
export async function copyForShell(blob: Blob, { sessionId, ssh }: AtShell): Promise<string | null> {
  const [name, ext] = [blob instanceof File ? blob.name : "", extension(blob)];
  try {
    const path: unknown =
      (!isElectronApp() && !isRemoteSession(sessionId) && (await sendBeside(blob, { sessionId, name: name || `pasted.${ext}` }))) ||
      (await window.electron?.ipcRenderer?.invoke("file.saveTempImage", { base64: await base64Of(blob), ext, name, sessionId, ssh }));
    return typeof path === "string" ? path : null;
  } catch {
    return null;
  }
}

/** Where dropped or pasted files are for a shell: their own place, or otherwise a copy. Those without one are told in `problem`. */
export async function placesOf(files: (Blob | File)[], shell: AtShell): Promise<{ paths: string[]; problem: string | null }> {
  const paths: string[] = [];
  let problem: string | null = null;
  for (const file of files) {
    const own = shell.isHere && file instanceof File ? window._electronBridge?.pathOf?.(file) : undefined;
    const path = own || (file.size <= MOST_COPIED && (await copyForShell(file, shell)));
    if (path) paths.push(path);
    else problem = file.size > MOST_COPIED ? `Files over 25 MB can’t be copied to ${shell.machine}.` : `${file instanceof File ? file.name : "The picture"} could not be copied to ${shell.machine}.`;
  }
  return { paths, problem };
}

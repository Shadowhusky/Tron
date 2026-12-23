import { IPC } from "../constants/ipc";
import { copyForShell } from "./droppedFiles";
import { typedPaths } from "./shellPaths";
/** Asks at once, because browsers only answer within the click itself. */
async function quietly<T>(ask: () => Promise<T> | undefined): Promise<T | null> {
  try {
    return (await ask()) ?? null;
  } catch {
    return null;
  }
}

/** Programs in a terminal cannot take a picture, but they can open a file. */
const saved = async (picture: Blob) => {
  const path = await quietly(() => copyForShell(picture));
  return path && typedPaths([path]);
};

async function fromBrowser(): Promise<string | null> {
  const items = await quietly(() => navigator.clipboard?.read?.());
  for (const item of items ?? []) {
    const image = item.types.find((t) => t.startsWith("image/"));
    if (image) return saved(await item.getType(image));
    if (item.types.includes("text/plain")) {
      const text = await (await item.getType("text/plain")).text();
      if (text) return text;
    }
  }
  return quietly(() => navigator.clipboard?.readText?.());
}

async function fromApp(): Promise<string | null> {
  const ipc = window.electron?.ipcRenderer;
  const paths = await quietly(() => ipc?.readClipboardFilePaths?.());
  if (paths?.length) return typedPaths(paths);
  const text = await quietly(() => ipc?.clipboardReadText?.());
  if (text) return text;
  const image = await quietly(() => ipc?.readClipboardImage?.());
  return image ? saved(new Blob([Uint8Array.from(atob(image), (c) => c.charCodeAt(0))], { type: "image/png" })) : null;
}

/** Some phones only paste into a field somebody is in, so this shows one. */
function fromField(): Promise<string | null> {
  return new Promise((resolve) => {
    const field = document.createElement("textarea");
    field.className = "paste-field";
    field.placeholder = "Tap here and paste";
    const finish = (text: string | null) => {
      clearTimeout(timer);
      field.remove();
      resolve(text);
    };
    const timer = setTimeout(finish, 10_000, null);
    field.addEventListener("paste", (e) => {
      const image = [...(e.clipboardData?.files ?? [])].find((f) => f.type.startsWith("image/"));
      if (image) void saved(image).then(finish);
      else setTimeout(() => finish(field.value), 50);
    });
    field.addEventListener("keydown", (e) => {
      if (e.key === "Escape") finish(null);
      if (e.key === "Enter") {
        e.preventDefault();
        finish(field.value);
      }
    });
    document.body.append(field);
    field.focus();
  });
}

/**
 * A text as a terminal gets it. Nothing in it can act as a key, or end the paste early and run the rest.
 * A shell that takes no paste in one piece, like bash before 5.1, completes something at a tab, unless ⌃V stands before it.
 */
export function asPaste(text: string, inOnePiece: boolean, quoteTabs = false): string {
  // eslint-disable-next-line no-control-regex
  const plain = text.replace(/\r\n?/g, "\n").replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, "").replace(/\n/g, "\r");
  if (inOnePiece) return `\x1b[200~${plain}\x1b[201~`;
  return quoteTabs ? plain.replaceAll("\t", "\x16\t") : plain;
}

/** What is on the clipboard. Call it straight from a click: browsers ask for that. */
export const readClipboard = async () => (await fromBrowser()) || (await fromApp()) || (await fromField());

/** Leaves time for the program to take the paste in before Enter. */
const ENTER_AFTER = 300;

/** Gives a program in a session a text as one paste, like Claude Code or Codex, and sends it. */
export function sendAsPaste(sessionId: string, text: string) {
  const ipc = window.electron?.ipcRenderer;
  ipc?.send(IPC.TERMINAL_WRITE, { id: sessionId, data: asPaste(text, true) });
  setTimeout(() => ipc?.send(IPC.TERMINAL_WRITE, { id: sessionId, data: "\r" }), ENTER_AFTER);
}

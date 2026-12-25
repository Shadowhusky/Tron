import { hasCommandKey } from "../constants/hotkeys";
import { IPC } from "../constants/ipc";
import { isRemoteSession } from "../services/remote-bridge";
import { blobOf, copyForShell, meansText, placesOf, type AtShell } from "./droppedFiles";
import { isTouchDevice } from "./platform";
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
const saved = async (picture: Blob, shell: AtShell) => {
  const path = await copyForShell(picture, shell);
  return path && typedPaths([path]);
};

async function fromBrowser(shell: AtShell): Promise<string | null> {
  const items = await quietly(() => navigator.clipboard?.read?.());
  for (const item of items ?? []) {
    const image = item.types.find((t) => t.startsWith("image/"));
    const text = item.types.includes("text/plain") ? await (await item.getType("text/plain")).text() : "";
    if (image && !meansText(text, [])) return saved(await item.getType(image), shell);
    if (text) return text;
  }
  return quietly(() => navigator.clipboard?.readText?.());
}

async function fromApp(shell: AtShell): Promise<string | null> {
  const ipc = window.electron?.ipcRenderer;
  const text = await quietly(() => ipc?.clipboardReadText?.());
  if (text) return text;
  const image = await quietly(() => ipc?.readClipboardImage?.());
  return image ? saved(blobOf(image, "image/png"), shell) : null;
}

/** Some phones only paste into a field somebody is in, so this shows one. */
function fromField(shell: AtShell): Promise<string | null> {
  return new Promise((resolve) => {
    const field = document.createElement("textarea");
    field.className = "paste-field";
    field.placeholder = isTouchDevice() ? "Tap here and paste" : `Press ${hasCommandKey ? "⌘V" : "Ctrl+V"} to paste`;
    const finish = (text: string | null) => {
      clearTimeout(timer);
      field.remove();
      resolve(text);
    };
    const timer = setTimeout(finish, 10_000, null);
    field.addEventListener("paste", (e) => {
      const files = [...(e.clipboardData?.files ?? [])];
      if (files.length && !meansText(e.clipboardData!.getData("text/plain"), files)) {
        clearTimeout(timer);
        void placesOf(files, shell).then(({ paths, problem }) => {
          if (problem) window.dispatchEvent(new CustomEvent("tron:toast", { detail: { message: problem } }));
          finish(typedPaths(paths));
        });
      } else setTimeout(() => finish(field.value), 50);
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
export async function readClipboard(shell: AtShell): Promise<string | null> {
  const copied = window.electron?.ipcRenderer?.readClipboardFilePaths;
  // Files copied in Finder or Explorer are there as text too, but only by their names.
  const paths = copied && (await quietly(copied));
  if (paths?.length) return shell.isHere ? typedPaths(paths) : fromField(shell);
  return (await fromBrowser(shell)) || (await fromApp(shell)) || (await fromField(shell));
}

/** For an older Tron on another computer, which does not leave a program this time itself. See `HandOver` in shared/typedWhole.cjs. */
const ENTER_AFTER = 300;

/** Gives a program in a session a text as one paste, like Claude Code or Codex, and sends it. */
export function sendAsPaste(sessionId: string, text: string) {
  const write = (data: string) => window.electron?.ipcRenderer?.send(IPC.TERMINAL_WRITE, { id: sessionId, data });
  // An empty paste would make some look for a picture on the clipboard of their computer.
  if (!text) return write("\r");
  if (!isRemoteSession(sessionId)) return write(`${asPaste(text, true)}\r`);
  write(asPaste(text, true));
  setTimeout(write, ENTER_AFTER, "\r");
}

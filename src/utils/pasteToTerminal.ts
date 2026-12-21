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

/** Types whatever is on the clipboard into a session. Call it straight from a click: browsers ask for that. */
export async function pasteToTerminal(sessionId: string) {
  const text = (await fromBrowser()) || (await fromApp()) || (await fromField());
  if (text) window.electron?.ipcRenderer.send(IPC.TERMINAL_WRITE, { id: sessionId, data: text });
}

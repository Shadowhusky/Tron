import { IPC } from "../constants/ipc";

const quoted = (path: string) => (/\s/.test(path) ? `"${path}"` : path);
/** Asks at once, because browsers only answer within the click itself. */
async function quietly<T>(ask: () => Promise<T> | undefined): Promise<T | null> {
  try {
    return (await ask()) ?? null;
  } catch {
    return null;
  }
}

async function toBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/** Programs in a terminal cannot take a picture, but they can open a file. */
const saved = (base64: string, type: string) =>
  quietly<string>(() => window.electron?.ipcRenderer?.invoke("file.saveTempImage", { base64, ext: type.split("/")[1]?.replace("jpeg", "jpg") || "png" }));

async function fromBrowser(): Promise<string | null> {
  const items = await quietly(() => navigator.clipboard?.read?.());
  for (const item of items ?? []) {
    const image = item.types.find((t) => t.startsWith("image/"));
    if (image) return saved(await toBase64(await item.getType(image)), image);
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
  if (paths?.length) return paths.map(quoted).join(" ");
  const text = await quietly(() => ipc?.clipboardReadText?.());
  if (text) return text;
  const image = await quietly(() => ipc?.readClipboardImage?.());
  return image ? saved(image, "image/png") : null;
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
      if (image) void toBase64(image).then((data) => saved(data, image.type)).then(finish);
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

/** Leaves time for the program to take the paste in before Enter. */
const ENTER_AFTER = 300;

/**
 * Gives a program in a session a text as one paste, like Claude Code or Codex, and sends it. Nothing in the text
 * can end the paste early or act as a key.
 */
export function sendAsPaste(sessionId: string, text: string) {
  const ipc = window.electron?.ipcRenderer;
  // eslint-disable-next-line no-control-regex
  const plain = text.replace(/\r\n?/g, "\n").replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, "").replace(/\n/g, "\r");
  ipc?.send(IPC.TERMINAL_WRITE, { id: sessionId, data: `\x1b[200~${plain}\x1b[201~` });
  setTimeout(() => ipc?.send(IPC.TERMINAL_WRITE, { id: sessionId, data: "\r" }), ENTER_AFTER);
}

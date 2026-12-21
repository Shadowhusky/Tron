import type { MouseEvent } from "react";
import { normalizePath } from "../../utils/platform";
import { EDITOR_EXTS, EDITOR_FILES } from "../../utils/terminalLinks";

const HOME = /^(\/Users\/[^/]+|\/home\/[^/]+|\/root)(?=\/|$)/;

/** Answers name files from the folder the session is in. */
function resolvePath(path: string, cwd: string): string {
  if (/^(?:\/|[a-z]:[\\/])/i.test(path) || !cwd) return path;
  if (path.startsWith("~/")) return (HOME.exec(cwd)?.[1] ?? "~") + path.slice(1);
  return normalizePath(`${cwd.replace(/\/+$/, "")}/${path}`);
}

/** Keyboard clicks have no position, so the menu opens under what was clicked. */
function clickPoint(e: MouseEvent<HTMLElement>, target: Element) {
  if (e.detail) return { x: e.clientX, y: e.clientY };
  const { left, bottom } = target.getBoundingClientRect();
  return { x: left, y: bottom };
}

const send = (name: string, detail: object) => window.dispatchEvent(new CustomEvent(name, { detail }));

export async function openFile(path: string, e: MouseEvent<HTMLElement>, sessionId: string, cwd = "") {
  const at = clickPoint(e, e.currentTarget);
  const filePath = resolvePath(path, cwd);
  const name = filePath.split(/[/\\]/).pop() ?? "";
  const editable = EDITOR_EXTS.has(name.split(".").pop()?.toLowerCase() ?? "") || EDITOR_FILES.has(name);
  const folder = editable
    ? null
    : await window.electron?.ipcRenderer?.invoke("file.listDir", { dirPath: filePath, sessionId }).catch(() => null);
  const isDirectory = !!folder?.success;
  send("tron:fileClicked", {
    ...at, filePath, displayPath: path, isDirectory, isFile: !isDirectory, canEdit: editable, sourceSessionId: sessionId,
  });
}

export function openPage(url: string, e: MouseEvent<HTMLElement>, sessionId: string) {
  send("tron:linkClicked", { ...clickPoint(e, e.currentTarget), url, sessionId });
}

/** One listener for every link in an answer. */
export function followLink(e: MouseEvent<HTMLElement>, sessionId: string, cwd?: string) {
  const link = (e.target as Element).closest("a");
  const href = link?.getAttribute("href");
  if (!link || !href) return;
  e.preventDefault();
  if (!/^file:/i.test(href)) {
    send("tron:linkClicked", { ...clickPoint(e, link), url: href, sessionId });
    return;
  }
  let path = href.slice("file://".length);
  try {
    path = decodeURIComponent(path);
  } catch { /* a stray % in a file name */ }
  void openFile(path.replace(/^\/(?=[a-z]:)/i, ""), { ...e, currentTarget: link as HTMLElement }, sessionId, cwd);
}

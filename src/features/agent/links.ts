import type { MouseEvent } from "react";
import { diskOf } from "../terminal/links/disk";
import { fileAt, fileOf, pathIn } from "./fileLinks";

interface From {
  sessionId: string;
  isSsh: boolean;
  cwd?: string;
}

/** Keyboard clicks have no position, so the menu opens under what was clicked. */
function clickPoint(e: MouseEvent<HTMLElement>, target: Element) {
  if (e.detail) return { x: e.clientX, y: e.clientY };
  const { left, bottom } = target.getBoundingClientRect();
  return { x: left, y: bottom };
}

const send = (name: string, detail: object) => window.dispatchEvent(new CustomEvent(name, { detail }));

/** Names in answers and steps start from the folder that the session is in. */
export async function openFile(path: string, e: MouseEvent<HTMLElement>, { sessionId, isSsh, cwd = "" }: From, target: Element = e.currentTarget) {
  const at = clickPoint(e, target);
  const file = fileOf(target) ?? (await fileAt(path, cwd, diskOf(sessionId, () => isSsh)).catch(() => null));
  if (!file) return send("tron:toast", { message: `${path} is not there.` });
  const { isDirectory, line, col, others } = file;
  send("tron:fileClicked", { ...at, filePath: file.path, isDirectory, line, col, others, sourceSessionId: sessionId });
}

export function openPage(url: string, e: MouseEvent<HTMLElement>, sessionId: string, target: Element = e.currentTarget) {
  send("tron:linkClicked", { ...clickPoint(e, target), url, sessionId });
}

/** One listener for every link in an answer. */
export function followLink(e: MouseEvent<HTMLElement>, from: From) {
  const link = (e.target as Element).closest("a");
  const href = link?.getAttribute("href");
  if (!link || !href) return;
  e.preventDefault();
  if (/^file:/i.test(href)) void openFile(pathIn(href), e, from, link);
  else openPage(href, e, from.sessionId, link);
}

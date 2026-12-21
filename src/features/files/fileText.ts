import type { OpenFile } from "../../services/drafts";

/** The editor only knows \n, so the line ends of the file are put back when it is saved. Null if it is not text. */
export function readText(raw: string): OpenFile | null {
  if (raw.includes("\0") || raw.includes("\uFFFD")) return null;
  const text = raw.replace(/\r\n/g, "\n");
  const lines = text.split("\n").length - 1;
  const eol = lines > 0 && raw.length - text.length === lines ? "\r\n" : "\n";
  return { text, saved: text, eol };
}

export const writeText = ({ text, eol }: OpenFile) => (eol === "\n" ? text : text.replace(/\n/g, eol));

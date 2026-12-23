import type { Attachment } from "../agent/assistant";

/** So much of a paste still reads as something somebody writes. */
const LINES = 20;
const LETTERS = 3000;
/** The rest of a longer one is left out, or it would fill the memory of the model. */
const MOST = 60_000;

/** A long text that is pasted goes along instead of filling the box, where a log could be run line by line. */
export function longPaste(text: string): Attachment | null {
  const lines = text.trim().split("\n").length;
  if (lines < LINES && text.length < LETTERS) return null;
  return {
    label: lines > 1 ? `Pasted text, ${lines.toLocaleString("en-US")} lines` : "Pasted text",
    text: text.length > MOST ? `${text.slice(0, MOST)}\n[${(text.length - MOST).toLocaleString("en-US")} more characters left out]` : text,
  };
}

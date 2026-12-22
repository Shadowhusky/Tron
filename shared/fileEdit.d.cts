/** Null when nothing matches. `lines` are those the replaced places began in. */
export function applyEdit(text: string, search: string, replace: string): { content: string; replacements: number; lines: number[] } | null;
/** Where a text that does not match was probably meant. */
export function nearest(text: string, search: string): { line: number; text: string } | null;

/** Characters of a file that a model gets at once: what its window has room for, next to everything else. */
export const readingRoom = (windowChars: number) => Math.round(Math.max(10_000, Math.min(windowChars * 0.1, 50_000)));

/** Bytes of a file that are fetched for a model. Looking for something in a bigger one is work for a command. */
export const MOST_FETCHED = 2 * 1024 * 1024;

const MOST_LISTED = 400;

/** Whole lines from the start or the end, as many as fit. Null when not even one does. */
function fitting(lines: string[], room: number, fromEnd = false): string[] | null {
  let count = 0;
  for (let used = 0; count < lines.length; count++) {
    used += lines[fromEnd ? lines.length - 1 - count : count].length + 1;
    if (used > room) break;
  }
  return count ? (fromEnd ? lines.slice(-count) : lines.slice(0, count)) : null;
}

const n = (count: number) => count.toLocaleString("en-US");

/**
 * What a model gets to see of a file: all of it, the lines it asked for, or both ends and how to read what is between.
 * `offset` is the first line, counted from 1, or from the end when it is negative.
 */
export function excerpt(text: string, { offset, limit, room }: { offset?: number; limit?: number; room: number }): string {
  if (!text) return "(empty file)";
  if (offset === undefined && limit === undefined && text.length <= room) return text;
  const lines = text.replace(/\n$/, "").split("\n");

  if (offset === undefined && limit === undefined) {
    const start = fitting(lines, room / 2);
    const end = fitting(lines, room / 2, true);
    if (start && end) {
      const next = start.length + 1;
      const until = lines.length - end.length;
      return `${start.join("\n")}\n\n[Lines ${n(next)} to ${n(until)} of ${n(lines.length)} are left out. To read them: "offset": ${next}]\n\n${end.join("\n")}`;
    }
    return `${text.slice(0, room / 2)}\n\n[${n(text.length - 2 * (room / 2))} characters are left out. The lines are too long to read one by one.]\n\n${text.slice(-room / 2)}`;
  }

  const from = Math.max(1, offset && offset < 0 ? lines.length + offset + 1 : (offset ?? 1));
  if (from > lines.length) return `(The file has only ${n(lines.length)} ${lines.length === 1 ? "line" : "lines"}.)`;
  const wanted = lines.slice(from - 1, limit && limit > 0 ? from - 1 + limit : undefined);
  const shown = fitting(wanted, room);
  if (!shown) return `${wanted[0].slice(0, room)}\n\n[Line ${n(from)} of ${n(lines.length)} goes on, too long to show.]`;
  const last = from + shown.length - 1;
  return `${shown.join("\n")}\n\n[Lines ${n(from)} to ${n(last)} of ${n(lines.length)}.${last < lines.length ? ` To read on: "offset": ${last + 1}` : ""}]`;
}

/** The names in a folder, a line each. Of a very full one the first. */
export function listing(entries: { name: string; isDirectory: boolean }[]): string {
  if (!entries.length) return "(empty folder)";
  const lines = entries.slice(0, MOST_LISTED).map((entry) => `${entry.isDirectory ? "[DIR] " : "[FILE]"}\t${entry.name}`);
  const more = entries.length - lines.length;
  return [...lines, ...(more ? [`(and ${n(more)} more. Use a command with a pattern to find one of them.)`] : [])].join("\n");
}

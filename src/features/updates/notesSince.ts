/** Stands above the notes of every version, see build/release-notes.md. */
const VERSION = /^<!-- (\d+(?:\.\d+)+) -->$/m;

function isNewer(one: string, other: string) {
  const [left, right] = [one, other].map((version) => version.split(".").map(Number));
  const at = left.findIndex((n, i) => n !== (right[i] ?? 0));
  return at >= 0 && left[at] > (right[at] ?? 0);
}

/** The notes of the newest version, and of the others that came after the one somebody had. */
export function notesSince(text: string, had = "0"): string {
  const [all, ...parts] = text.split(VERSION);
  if (!parts.length) return all.trim();
  return parts
    .filter((_, i) => i % 2 && (i === 1 || isNewer(parts[i - 1], had)))
    .map((notes) => notes.trim())
    .join("\n\n");
}

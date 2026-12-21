import { isWindows } from "./platform";

const PLAIN = /^[\p{L}\p{N}\p{M}_@%+=:,./-]+$/u;
const PLAIN_ON_WINDOWS = /^[\p{L}\p{N}\p{M}_@+=:,.\\/-]+$/u;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;

/**
 * A path as one word for the shell: as it is when nothing in it is special, otherwise quoted.
 * Null for a name with a line break or another control character, which typing would send as keys.
 */
export function shellPath(path: string, windows = isWindows()): string | null {
  if (!path || CONTROL.test(path)) return null;
  if (windows) {
    if (PLAIN_ON_WINDOWS.test(path)) return path;
    // PowerShell opens $ and ` inside double quotes.
    return /[$`]/.test(path) ? `'${path.replaceAll("'", "''")}'` : `"${path}"`;
  }
  return PLAIN.test(path) ? path : `'${path.replaceAll("'", `'\\''`)}'`;
}

/** What a terminal gets for dropped or pasted files: their paths, and the space after a word. */
export function typedPaths(paths: string[], windows = isWindows()): string {
  const words = paths.map((path) => shellPath(path, windows)).filter((word) => word !== null);
  return words.length ? `${words.join(" ")} ` : "";
}

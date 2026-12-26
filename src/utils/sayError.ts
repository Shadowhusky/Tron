import { lastPart } from "./folderPath";

const it = (path?: string) => (path ? `“${lastPart(path)}”` : "a file that it needs");
const FULL = () => "The disk is full.";
const SILENT = () => "The disk does not answer.";
const CLOSED = (path?: string) => `Tron is not allowed to use ${it(path)}.`;
const TOO_MANY = () => "Too many files are open on this computer.";

/** What the system calls these. */
const SYSTEM: Record<string, (path?: string) => string> = {
  EACCES: CLOSED,
  EPERM: CLOSED,
  EBUSY: (path) => `Another program uses ${it(path)} right now.`,
  EDQUOT: FULL,
  EIO: SILENT,
  EMFILE: TOO_MANY,
  ENFILE: TOO_MANY,
  ENOENT: (path) => `Tron could not find ${it(path)}.`,
  ENOSPC: FULL,
  ENXIO: SILENT,
  EROFS: () => "The disk cannot be written to.",
  ESTALE: SILENT,
};

/** What went wrong, in words for a person. Nothing, when nobody has said it. */
export function sayError(error: unknown): string {
  const said = (error instanceof Error ? error.message : String(error ?? "")).replace(/^(\w*Error: ?)+/, "");
  const [, code, path] = /^(E[A-Z]+): [^']*(?:'([^']*)')?/.exec(said) ?? [];
  return SYSTEM[code]?.(path) ?? said;
}

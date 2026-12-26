import { abbreviateHome } from "./platform";

export interface FolderEntry {
  name: string;
  isDirectory: boolean;
}

const separator = (path: string) => (/^[A-Za-z]:|\\/.test(path) ? "\\" : "/");
const trimmed = (path: string) => path.replace(/[\\/]+$/, "");

export const pathInside = (folder: string, name: string) => trimmed(folder) + separator(folder) + name;

export const lastPart = (path: string) => trimmed(path).split(separator(path)).at(-1) ?? "";

/** The folder a path is in, or null at the top of a disk. */
export function folderAbove(path: string): string | null {
  const own = trimmed(path);
  const cut = own.lastIndexOf(separator(path));
  if (cut < 0) return null;
  const above = own.slice(0, cut);
  return /^([A-Za-z]:)?$/.test(above) ? above + separator(path) : above;
}

/** So much of a path can be read beside the name of an agent, also on a phone. */
const MOST = 28;
/** Where a folder is, for somebody who sees its name already. Of a long way there the end says more than the beginning. */
export function placeOfFolder(path: string): string {
  const above = abbreviateHome(folderAbove(path) ?? path);
  if (above.length <= MOST) return above;
  const between = separator(above);
  const parts = above.split(between);
  let end = parts.pop()!;
  while (parts.length && parts.at(-1) && end.length + parts.at(-1)!.length + 3 <= MOST) end = parts.pop() + between + end;
  return `…${between}${end}`;
}

/** Folders before files, and whatever is hidden at the end of either. */
export const inOrder = (a: FolderEntry, b: FolderEntry) =>
  Number(b.isDirectory) - Number(a.isDirectory) ||
  Number(a.name.startsWith(".")) - Number(b.name.startsWith(".")) ||
  a.name.localeCompare(b.name, undefined, { numeric: true });

export function listingIssue(message: string): string {
  if (/not a directory/i.test(message)) return "That is a file, not a folder.";
  if (/not found|no such file|cannot access.*no such/i.test(message)) return "There is no folder with this name.";
  if (/EACCES|EPERM|denied|not permitted/i.test(message)) return "You are not allowed to look into this folder.";
  return message ? `This folder did not open. ${message}` : "This folder did not open.";
}

import type { posix } from "node:path";
import type { PictureSize } from "./transcript.cjs";

/** A program in a terminal. Windows tells no more than its number. */
export interface Program {
  pid: number;
  parent?: number;
  user?: number;
  isInFront: boolean;
  since?: string;
  started?: string;
}
/** The computer where an agent runs, as far as reading along with it needs that. Its paths can look different from those here. */
export interface Disk {
  path: typeof posix;
  home(): Promise<string>;
  variable(name: string): string | undefined;
  variableOfShell(name: string): Promise<string | undefined>;
  sizeOf(file: string): Promise<number>;
  read(file: string, from: number, to: number): Promise<Buffer>;
  list(folder: string): Promise<{ name: string; isFolder: boolean }[]>;
  exists(file: string): Promise<boolean>;
  pictureSize(file: string): PictureSize;
  foldersOf(cwd?: string): Promise<string[]>;
  git(args: string[], how: { cwd: string; entries?: number }): Promise<{ out: Buffer }>;
  programsOn(shell: { pid: number; ptsName?: string }): Promise<Program[] | null>;
  runs(pid: number): boolean | Promise<boolean>;
}
export const HERE: Disk;
export function textOf(disk: Disk, file: string): Promise<string>;

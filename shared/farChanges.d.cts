import type changes from "./changes.cjs";
import type { ServerDisk } from "./serverDisk.cjs";

/** What changed in a folder on a server. */
export class FarChanges {
  constructor(disk: ServerDisk);
  summary(cwd: string): Promise<changes.Summary | null>;
  read(cwd: string, what?: { against?: changes.Against; names?: string[] }): Promise<changes.Reading>;
  lines(cwd: string, where: { path: string; start: number; count: number }): Promise<string[]>;
}

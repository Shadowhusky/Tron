import type { Disk } from "./disk.cjs";

export class ProjectFiles {
  find(folder: string | null | undefined, wanted?: string, how?: { most?: number; disk?: Disk }): Promise<string[]>;
}

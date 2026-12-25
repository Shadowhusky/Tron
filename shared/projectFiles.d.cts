export class ProjectFiles {
  find(folder: string | null | undefined, wanted?: string, most?: number): Promise<string[]>;
}

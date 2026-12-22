interface RuleFile {
  path: string;
  /** What to call it: from the root of the project, or from ~/.tron. */
  name: string;
  text: string;
  /** There was more in the file. */
  cut: boolean;
  /** From ~/.tron, so written by the person and not by the project. */
  own?: boolean;
}
declare const project: {
  /** Names that say nothing about a project. */
  NOT_LISTED: string[];
  readRules(from?: { cwd?: string; home?: string }): Promise<RuleFile[]>;
  readRulesOver(exec: (command: string) => Promise<{ stdout: string }>): Promise<RuleFile[]>;
  /** What lies in a folder, nearest first, folders with a slash. */
  listFiles(cwd?: string | null, home?: string): Promise<string[]>;
  listFilesOver(exec: (command: string) => Promise<{ stdout: string }>): Promise<string[]>;
  inFolderOfShell(script: string, word: string): string;
  /** Prints the folder the shell of an SSH connection is in. */
  folderCommand: string;
  /** The folders of the project from its root down to this one, without links. */
  foldersOf(cwd?: string): Promise<string[]>;
  within(folder: string, file: string): boolean;
};
export = project;

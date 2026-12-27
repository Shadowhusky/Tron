import type { ServerDisk } from "./serverDisk.cjs";

declare namespace changes {
  type Against = "commit" | "main" | "request" | "copy";

  interface Hunk {
    /** The number of the first line, before and now. */
    was: number;
    is: number;
    /** Each starts with "+", "-" or a space. A lone "\\" says that the file ends without a new line here. */
    lines: string[];
  }

  interface ChangedFile {
    path: string;
    /** Where a file came from that was moved. */
    from?: string;
    /** Added, changed, deleted, renamed, or something else than before, like a link. */
    kind: "A" | "M" | "D" | "R" | "T";
    modes: [string, string];
    added: number;
    removed: number;
    binary?: boolean;
    large?: boolean;
    /** Null when the lines have to be asked for. */
    hunks: Hunk[] | null;
  }

  interface Amount {
    files: number;
    added: number;
    removed: number;
  }

  interface Summary extends Amount {
    top: string;
    branch: string | null;
    /** The folder is too large, too slow, or not one Tron looks into. */
    unread?: boolean;
    more?: boolean;
    copy?: { name: string; origin: string };
  }

  interface Reading extends Omit<Amount, "files"> {
    files: ChangedFile[];
    /** There are more new files than are shown. */
    more?: boolean;
    /** The branch this work left, if there is one. */
    main?: string;
  }

  interface LeftAlone {
    name: string;
    /** Edited since, changed by several at once, no longer known, too large, a repository of its own, or it failed. */
    why: "edited" | "shared" | "unknown" | "large" | "repository" | "failed" | "changed";
  }

  /** What a request did to the files. */
  interface Made extends Amount {
    id: string;
    state: "done" | "undone";
    /** How many of the files were put back. */
    back?: number;
    /** Tron was closed before the request ended. */
    cut?: boolean;
    left: LeftAlone[];
  }

  interface Copy extends Partial<Amount> {
    path: string;
    name: string;
    branch: string;
  }

  interface Calls {
    summary(): Summary | null;
    read(what: { against?: Against; id?: string; names?: string[] }): Reading;
    lines(where: { path: string; start: number; count: number; against?: Against; id?: string }): string[];
    begin(request: { id: string }): boolean;
    start(request: { id: string }): void;
    step(request: { id: string; files?: string[]; goesOn?: boolean }): void;
    end(request: { id: string }): Made | null;
    /** The request did something before its folder was known, so it cannot be taken back. */
    forget(request: { id: string }): void;
    request(request: { id: string }): Made | null;
    undo(request: { id: string }): Made;
    redo(request: { id: string }): Made;
    copies(): Copy[];
    /** `asItIs`: also with what is not committed yet. */
    makeCopy(copy: { name: string; asItIs?: boolean }): Copy & { missing: string[] };
    bringBack(request: { id: string }): { state: "done" | "nothing" | "blocked"; names: { name: string; why?: LeftAlone["why"] }[]; row?: Made };
    onlyThere(): { files: string[]; commits: number };
    /** By the path of the copy, from any session on its machine. */
    throwAway(copy: { path: string }): void;
    /** The same a week later, unless somebody works in it again. */
    letGo(copy: { path: string }): void;
  }

  /** Why something could not be done. `away`: there is no connection to the server where the folder is. */
  type Why = "missing" | "slow" | "big" | "failed" | "gone" | "empty" | "partial" | "away";

  class Changes {
    constructor(places: { dir: string; copies: string });
    readonly isBusy: boolean;
    /** `disk`: of the server the session is on, or null when nobody can look there. */
    answer(data: { call: string }, cwd: () => Promise<string | null>, owner: string, disk?: ServerDisk | null): Promise<{ value?: unknown; why?: Why }>;
    away(owner: string): Promise<void>;
    close(): Promise<void>;
  }
}
export = changes;

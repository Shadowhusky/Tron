/** `waits`: for a machine. `asks`: somebody has to allow it on GitHub first. `cancelled`: by somebody, or because no machine was free. */
export type State = "waits" | "runs" | "asks" | "passed" | "failed" | "cancelled" | "skipped";
export interface Check {
  name: string;
  state: State;
  since?: number;
  till?: number;
  url?: string;
  /** Its log can be read, and it belongs to this run. */
  job?: string;
  run?: string;
}
/** What was pushed from a session, for as long as somebody may want to know how its checks went. */
export interface Followed {
  sessionId: string;
  top: string;
  branch: string;
  sha: string;
  url: string;
  total: number;
  /** So many are through: passed, failed, or left out. */
  done: number;
  runs: number;
  passed: number;
  /** The names of those that have failed. */
  failed: string[];
  asks: number;
  cancelled: number;
  /** Nothing more will come by itself. */
  isOver: boolean;
  since: number;
  /** All of that in a few words. */
  says: string;
  /** So often still an agent gets by itself what has failed. */
  keeps?: number;
  /** Somebody should know about it. */
  isNews: boolean;
}
/** `missing`: there is no `gh`. `signin`: nobody has signed in there. `hidden`: that account cannot see it. `away`: no answer. */
export type Why = "missing" | "signin" | "hidden" | "away";
export interface Found {
  branch: string;
  sha: string;
  url: string;
  checks: Check[];
  /** Some of what has failed or was cancelled can be started again. */
  mayRepeat?: boolean;
  /** An agent gets by itself what fails. */
  keeps?: boolean;
  why?: Why;
}
export interface Failure {
  about: string;
  file: string;
}
export interface Place {
  top: string;
  branch: string;
  sha: string | null;
  /** What is checked out, where Git has no notes about what was pushed. */
  head?: string | null;
  host?: string;
  repo?: string;
  /** When that was done from here. */
  pushedAt?: number;
}
export type Asked = { act: "list" | "look" | "of" | "logs" | "repeat" | "keep" | "isFree" | "away"; sessionId?: string; top?: string; sha?: string; isPush?: boolean; isOn?: boolean; isHanded?: boolean };
type Ask = (host: string, what: string, how?: { as?: "json" | "text"; method?: "GET" | "POST" }) => Promise<unknown>;

export class ChecksError extends Error {
  constructor(why: Why, detail?: string);
  why: Why;
}
export class Checks {
  constructor(options: { folder: string; tell?: (list: Followed[]) => void; ask?: Ask; isBegun?: (sessionId: string) => boolean | Promise<boolean>; pace?: number });
  open(): Promise<void>;
  list(): Followed[];
  look(at: { sessionId: string; cwd?: string | null; isPush?: boolean }): Promise<void>;
  of(at: { cwd?: string | null }): Promise<Found | null>;
  logs(at: { cwd?: string | null; sha: string }): Promise<Failure | null>;
  /** Null when it was started, else what stands against it. */
  repeat(at: { sessionId: string; cwd?: string | null; sha: string }): Promise<string | null>;
  putAway(of: { top: string; sha: string; isHanded?: boolean }): void;
  keep(at: { sessionId: string; cwd?: string | null; isOn?: boolean }): Promise<void>;
  answer(asked: Asked, cwdOf: (sessionId?: string) => Promise<string | null | undefined> | string | null | undefined): Promise<unknown>;
  close(): void;
}
export function endOf(log: string): { text: string; end: string };
export function hostsOf(env: Record<string, string | undefined>): Promise<Set<string>>;
export function pushedIn(cwd: string, env: Record<string, string>): Promise<Place | null>;
export function readChecks(ask: Ask, of: { host: string; repo: string; sha: string }): Promise<{ checks: Check[]; isOver: boolean }>;
export function sayChecks(numbers: Pick<Followed, "total" | "done" | "passed" | "failed" | "isOver"> & { asks?: number; cancelled?: number }): string;
export function repositoryAt(address?: string): { host: string; repo: string } | null;

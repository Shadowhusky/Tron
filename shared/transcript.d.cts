import type { AgentCommand } from "./agentCommands.cjs";
import type { Disk } from "./disk.cjs";

/** The line or the words that bring a program back, and where. */
export interface Asleep {
  line?: string;
  words?: string[];
  folder?: string;
}
/** The programs of its terminal are looked through for an agent. */
interface Shell {
  pid: number;
  ptsName?: string;
  /** What programs there have said of themselves, see resumeReports.cjs. */
  reports?: { pid: number; words: string[] }[];
  /** An agent that comes back there when somebody looks. */
  asleep?: Asleep | null;
  /** When something was typed there last, or a command began. */
  busyAt?: number;
  /** Of the computer where it runs, when that is another one. */
  disk?: Disk;
}
/** How an agent writes down what was said. */
export interface Language {
  isOfUse(beginning: string): boolean;
  readLine(line: string, disk?: Disk): Said[];
  picturesIn(line: string): (SaidPicture | { path: string } | null)[];
}
export interface SaidPicture {
  mediaType: string;
  base64: string;
}

/** How large a picture is, if that is known before it is there. */
export type PictureSize = { width?: number; height?: number };
interface Words {
  text: string;
  pictures: PictureSize[];
  /** Nobody asked for it just now. Its time had come. */
  isPlanned?: true;
}
/** A limit of a plan, and when it is over, in milliseconds. */
export interface Limit {
  /** As the agent calls it: `five_hour`, `seven_day` or another one. */
  kind: string;
  until: number;
  /** The agent asks nothing when it is reached. Claude Code can have a menu open then. */
  isPlain?: true;
}
/** How much of its context an agent uses, in tokens, and how much of its plan. */
export interface Holds {
  used?: number;
  /** Only where the agent says so. */
  of?: number;
  model?: string;
  /** In percent, for so many minutes each. */
  limits?: { minutes: number; used: number; until: number }[];
}
/** One line of what was said, as far as somebody reads it. It has one of the fields below `at`. */
export interface Said {
  id: string;
  /** The line it follows. After going back that is an earlier one. */
  after: string | null;
  at: number;
  asks?: Words;
  /** Where the line begins in the file. Only with pictures, which stay there. */
  place?: number;
  /** What belongs together has the same one. A second request in it was sent while the agent worked. */
  turn?: string;
  /** Sent while it worked. */
  adds?: Words;
  /** A command that somebody ran themselves, with an exclamation mark. Its output can come later, without the command. */
  ran?: { command?: string; output: string };
  says?: string;
  /** With that the turn is over. */
  ends?: true;
  thinks?: string;
  /** The service did not answer, or the plan has reached its `limit`. */
  fails?: string;
  limit?: Limit;
  /** Beside what was said, or alone. */
  holds?: Holds;
  uses?: { id: string; name: string; input: Record<string, unknown> };
  got?: { id: string; text: string; pictures?: PictureSize[]; failed?: true; refused?: true }[];
  /** What was asked last, noted once more, but not all of it. A turn can go on for hours. */
  was?: string;
  /** So many requests were taken back. */
  back?: number;
  /** Stopped by the person, shortened by the agent, gone on by itself after something had ended, or done with the turn. */
  note?: "stopped" | "shortened" | "wakes" | "over";
}
/** A conversation and what has been read of its file, from here to there. From the beginning when `from` is 0. */
export interface Have {
  key: string;
  from: number;
  to: number;
}
export interface Answer extends Have {
  /** Where the agent works, if it says so. It can have a copy of the project for itself. */
  cwd?: string;
  said: Said[];
  /** All of it, and not only what is new. */
  isNew?: true;
}
/** Empty where nothing has been said yet. */
export interface LastWords {
  text: string;
  /** All of it as it was written, only for whoever asked for that. */
  whole?: string;
  /** With that the turn of the agent was finished. */
  isOver?: true;
  /** Somebody has asked for it, and the agent has not said anything since. */
  isAsked?: true;
}
/** Where a conversation is kept. */
interface Where {
  file: string;
  language: Language;
  disk?: Disk;
}
export function readBefore(where: Where, end: number): Promise<Omit<Answer, "key" | "cwd">>;
export function readLast(where: Where, isWhole?: boolean): Promise<LastWords | null>;
export function readAfter(where: Where, from: number): Promise<Pick<Answer, "to" | "said">>;
export class Transcripts {
  constructor(find: (sessionId: string) => Shell | null | undefined | Promise<Shell | null | undefined>, folderOf?: (sessionId: string) => string | null | undefined | Promise<string | null | undefined>);
  openIn(sessionIds: string[]): Promise<Map<string, string>>;
  commands(sessionId: string): Promise<AgentCommand[] | null>;
  files(sessionId: string, wanted?: string): Promise<string[]>;
  said(sessionId: string, have?: Have | null, earlier?: boolean): Promise<Answer | null>;
  last(sessionId: string, isWhole?: boolean): Promise<LastWords | null>;
  picture(sessionId: string, at: string): Promise<SaidPicture | null>;
}

import type { Answer, Have, SaidPicture } from "./transcript.cjs";

export const PAST: "past";

/** Words to look for. With `have` in what was said, beyond as many as that. */
export interface Wanted {
  words?: string;
  have?: number;
}
/** Which piece of a conversation is wanted: around a place, or else its end. With `have` what stands behind that, or before it. */
export interface PartOf {
  id: string;
  place?: number;
  have?: Have;
  earlier?: boolean;
}
export interface Part extends Answer {
  /** Nothing stands behind it. */
  isEnd?: true;
}

/** A conversation that somebody has had with an agent in a terminal of this computer. */
export interface Past {
  agent: "Claude Code" | "Codex";
  id: string;
  /** What it is called, or what was asked first. */
  title: string;
  /** Where to go on with it. */
  folder: string;
  /** When somebody has asked something there last. */
  at: number;
  /** The newest request that has the words, or the newest answer, cut around them. */
  said?: string;
  /** Where that stands in the file of the conversation, if it had to be read for that. */
  place?: number;
  /** The session where it is open now. */
  openIn?: string;
  /** It is open in another program. Both would write to it, and lose what the other one says. So going on makes a copy. */
  isElsewhere?: true;
}
/** A folder where somebody has talked with agents. The one that was there last comes first. */
export interface Project {
  folder: string;
  at: number;
  agents: Past["agent"][];
}
/** A piece of what `findSaid` has found, and whether nothing comes after it. */
export interface Found {
  found: Past[];
  isAll: boolean;
}
export class PastConversations {
  find(words?: string, openIn?: Map<string, string>, most?: number): Promise<Past[]>;
  findSaid(words?: string, have?: number, openIn?: Map<string, string>, who?: string): Promise<Found>;
  projects(): Promise<Project[]>;
  read(about: PartOf): Promise<Part | null>;
  picture(address: string): Promise<SaidPicture | null>;
}
export function lineOf(reference: string | undefined): string | null;

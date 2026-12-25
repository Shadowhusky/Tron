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
  /** The newest request that has the words, cut around them. */
  said?: string;
  /** The session where it is open now. */
  openIn?: string;
  /** It is open in another program. Both would write to it, and lose what the other one says. So going on makes a copy. */
  isElsewhere?: true;
}
export class PastConversations {
  find(words?: string, openIn?: Map<string, string>, most?: number): Promise<Past[]>;
}
export function lineOf(reference: string | undefined): string | null;

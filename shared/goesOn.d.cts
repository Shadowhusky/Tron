import type { Answer, Have, Limit } from "./transcript.cjs";

export interface ReachedLimit extends Limit {
  /** Somebody wants the agent to go on when it is over, or it does so by itself. */
  goesOn: boolean;
  /** The time had come, but the agent did not take the words. */
  failed?: true;
}
/** The sessions in which that waits, and until when. */
export type Waiting = Record<string, number>;

export class GoesOn {
  constructor(
    file: () => string,
    from: {
      said(sessionId: string, have?: Have): Promise<Answer | null>;
      openIn(): Promise<Map<string, string>>;
      wroteAt?(sessionId: string): number | Promise<number>;
      shows?(sessionId: string): string | undefined | Promise<string | undefined>;
      type(sessionId: string, data: string): void;
      tell?(now: Waiting): void;
      after?: number;
      settles?: number;
    },
  );
  readonly isUnsaved: boolean;
  start(): void;
  stop(): Promise<void>;
  limit(sessionId: string): Promise<ReachedLimit | null | undefined>;
  want(sessionId: string, isOn: boolean): Promise<boolean>;
  waiting(): Waiting;
}

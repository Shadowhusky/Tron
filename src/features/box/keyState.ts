/** What the box can do with a text. */
export type Act = "run" | "agent" | "ask" | "plan" | "suggest";

export const ACT_WORDS: Record<Act, string> = {
  run: "Run",
  agent: "Ask",
  ask: "Answer",
  plan: "Plan",
  suggest: "Suggest",
};

interface Situation {
  act: Act;
  /** The act was picked by hand, so it holds before anything is typed. */
  fixed: boolean;
  /** There is something to send. */
  filled: boolean;
  /** The agent is busy. */
  working: boolean;
  /** The agent asked something. */
  replying: boolean;
  /** The text row is looking through earlier commands. */
  searching: boolean;
  /** A command is being looked up for a description. */
  looking: boolean;
  /** Enter would reach this box, and the box can send. */
  here: boolean;
}

export interface KeyState {
  /** Empty when there is nothing to do yet. Then only the return sign shows. */
  word: string;
  does: "send" | "queue" | "stop" | "pick" | "focus";
  /** Filled with the colour of the machine. */
  strong: boolean;
}

/** The key says what happens next. Enter does the same, except for a stop: that takes a deliberate press. */
export function keyState({ act, fixed, filled, working, replying, searching, looking, here }: Situation): KeyState {
  if (looking) return { word: "Stop", does: "stop", strong: false };
  if (searching) return { word: "Use", does: "pick", strong: false };
  if (working) return filled ? { word: "Queue", does: "queue", strong: false } : { word: "Stop", does: "stop", strong: false };
  if (!filled) return { word: fixed ? ACT_WORDS[act] : "", does: "focus", strong: false };
  return { word: replying ? "Reply" : ACT_WORDS[act], does: "send", strong: here };
}

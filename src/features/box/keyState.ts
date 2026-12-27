/** What the box can do with a text. */
export type Act = "run" | "agent" | "ask" | "plan" | "suggest" | "two";

export const ACT_WORDS: Record<Act, string> = {
  run: "Run",
  agent: "Ask",
  ask: "Answer",
  plan: "Plan",
  suggest: "Suggest",
  two: "Let two try",
};

export interface Situation {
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
  /** A program has the terminal, so a line goes to it and not to a shell. */
  taken?: boolean;
  /** That program asked something. An empty line is an answer too. */
  asked?: boolean;
  /** Lines are marked in the changes, so what is typed becomes a comment on them. */
  marking?: boolean;
  /** Comments on the changes wait to be sent. */
  notes?: boolean;
  /** What there is to do while nothing is typed: two agents are through with the same request, or the one that is left, or checks have failed. */
  next?: "Compare" | "Review" | "Fix";
}

export interface KeyState {
  /** Empty when there is nothing to do yet. Then only the return sign shows. */
  word: string;
  does: "send" | "queue" | "stop" | "pick" | "focus" | "next";
  /** Filled with the colour of the machine. */
  strong: boolean;
  /** Nothing else to choose. */
  plain?: boolean;
}

/** The key says what happens next. Enter does the same, except for a stop: that takes a deliberate press. */
export function keyState({ act, fixed, filled, working, replying, searching, looking, here, taken, asked, marking, notes, next }: Situation): KeyState {
  if (looking) return { word: "Stop", does: "stop", strong: false };
  if (searching) return { word: "Use", does: "pick", strong: false };
  if (marking) return { word: "Add", does: "send", strong: filled && here, plain: true };
  // A command still runs while comments wait. Anything else goes with them.
  if (notes && (!filled || act !== "run")) return working ? { word: "Queue", does: "queue", strong: false } : { word: "Send", does: "send", strong: here };
  if (working) return filled ? { word: "Queue", does: "queue", strong: false } : { word: "Stop", does: "stop", strong: false };
  if (next && !filled && !asked && !fixed) return { word: next, does: "next", strong: here };
  const word = taken && act === "run" ? "Send" : ACT_WORDS[act];
  if (!filled) return asked && here ? { word: "Send", does: "send", strong: true } : { word: fixed ? word : "", does: "focus", strong: false };
  return { word: replying ? "Reply" : word, does: "send", strong: here };
}

import type { Block, Message } from "../claude";

// What a model thought in earlier steps goes back to it, letter by letter as it came, so it goes on from there instead of
// thinking the same again. It is encrypted, only its provider can read it, and it counts only while nothing has changed
// in what was said before it. It lies beside the messages, so that no other request carries it by accident.

const kept = new WeakMap<Message, { by: string; blocks: Block[] }>();

const THOUGHTS = new Set(["thinking", "redacted_thinking", "reasoning"]);
export const isThought = ({ type }: Block) => THOUGHTS.has(type);

export function keep(message: Message, by: string, blocks?: Block[]): Message {
  if (blocks?.length) kept.set(message, { by, blocks });
  return message;
}

/** The answer as this provider has sent it. */
export function keptBy(provider: string, message: Message): Block[] | undefined {
  const { by, blocks } = kept.get(message) ?? {};
  return by === provider ? blocks : undefined;
}

export const forget = (history: Message[]) => history.forEach((message) => kept.delete(message));

/** About as many as the model thought. Encrypted, a token takes some five letters. */
export function tokensKept(message: Message): number {
  const thoughts = kept.get(message)?.blocks.filter(isThought) ?? [];
  return thoughts.reduce((sum, { signature, data, encrypted_content }) => sum + Math.ceil(String(signature ?? data ?? encrypted_content ?? "").length / 5), 0);
}

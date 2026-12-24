// The answers of OpenAI's /responses. They come in items: what the model thinks, as a summary in parts with a headline
// each, and what it says.
import { ProviderFailure } from "./agent/transport";
import type { Answer } from "./messages";

interface Item {
  type?: string;
  summary?: { text?: string }[];
  content?: { text?: string; refusal?: string }[];
}

/** An answer that came in one piece. */
export function readItems(output: Item[]): Answer {
  const paragraphs = (texts: (string | undefined)[]) => texts.filter(Boolean).join("\n\n");
  const thoughts = output.filter(({ type }) => type === "reasoning");
  const messages = output.filter(({ type }) => type === "message");
  return {
    content: paragraphs(messages.map(({ content = [] }) => content.map(({ text, refusal }) => text ?? refusal ?? "").join(""))),
    thinking: paragraphs(thoughts.flatMap(({ summary, content }) => (summary?.length ? summary : (content ?? [])).map(({ text }) => text))),
  };
}

/** What one event of a stream adds. Null for the many that say nothing new, and an error for one that ends it. */
export function readEvent(
  type: string,
  event: { delta?: string; message?: string; item?: Item; response?: { error?: { message?: string } } },
  soFar: Answer,
): Partial<Answer> | null {
  switch (type) {
    case "response.output_text.delta":
    case "response.refusal.delta":
      return { content: event.delta };
    case "response.reasoning_summary_text.delta":
    case "response.reasoning_text.delta":
      return { thinking: event.delta };
    case "response.reasoning_summary_part.added":
      return soFar.thinking ? { thinking: "\n\n" } : null;
    // A model can say what it is about to do before the answer itself.
    case "response.output_item.added":
      return event.item?.type === "message" && soFar.content ? { content: "\n\n" } : null;
    case "response.failed":
    case "error":
      throw new ProviderFailure(`API Error: ${event.response?.error?.message || event.message || "The answer failed."}`);
    default:
      return null;
  }
}

import type { AttachedImage } from "../../types";
import { looksLikeToolCallText } from "../../utils/agentLoop";
import { holdsNativeCall } from "./agent/nativeCalls";
import type { Block, Message, Thought } from "./claude";
import type { Wanted } from "./dialects";

export interface Asked extends Wanted {
  thought?: Thought;
  onToken?: (token: string, thinking?: string) => void;
  signal?: AbortSignal;
  /** The conversation comes again with the next request, and more of it. */
  lasts?: boolean;
}

export interface Answer {
  content: string;
  thinking: string;
  /** The answer in the form of its provider, when that has thoughts which can go back there. */
  kept?: Block[];
}

/** What a person says, with pictures in the form their provider takes. */
export function withPictures(provider: string, text: string, images: AttachedImage[]): Message {
  if (!images.length) return { role: "user", content: text };
  if (provider === "ollama") return { role: "user", content: text, images: images.map(({ base64 }) => base64) };
  const words = { type: "text", text };
  const isClaude = provider === "anthropic" || provider === "anthropic-compat";
  const pictures = images.map(({ mediaType, base64 }) =>
    isClaude
      ? { type: "image", source: { type: "base64", media_type: mediaType, data: base64 } }
      : { type: "image_url", image_url: { url: `data:${mediaType};base64,${base64}` } },
  );
  return { role: "user", content: isClaude ? [...pictures, words] : [words, ...pictures] };
}

/** Some models call a tool where a few words were asked for, though they were given none. */
export const isToolCall = (text: string) => /^\s*(?:```\w*\s*)?[[{<]/.test(text) || looksLikeToolCallText(text) || holdsNativeCall(text);

/** The answer among the lines of a model that also says what it considered. Empty when it is longer than a line can be. */
export function oneLine(text: string, longest: number): string {
  const lines = text.split("\n").map((line) => line.trim()).filter(Boolean);
  const isAnswer = (line: string) => line.length <= longest && !/^[\d*\-•]/.test(line) && !line.includes(":");
  const line = (lines.length > 1 ? [...lines].reverse().find(isAnswer) : undefined) ?? lines.at(-1) ?? "";
  return line.length <= longest ? line : "";
}

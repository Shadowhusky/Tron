/** What Claude's models take, from their names: "claude-opus-5-5", "claude-3-5-haiku-20241022", "anthropic/claude-sonnet-4.6". */
export interface Claude {
  family: string;
  /** 4.6, 5, 5.5. */
  version: number;
  /** Tokens of the context window, and of the longest answer. */
  window: number;
  most: number;
}

const NAME = /claude-(?:(\d)(?:[-.](\d))?-)?(fable|mythos|opus|sonnet|haiku)(?:-(\d{1,2})(?:[-.](\d{1,2}))?(?!\d))?/i;

/** Null for every other model, also on servers that speak Anthropic's language. */
export function claudeOf(model: string): Claude | null {
  const [, major, minor, family, later, laterMinor] = NAME.exec(model) ?? [];
  const version = Number(`${later ?? major ?? ""}.${(later ? laterMinor : minor) ?? 0}`);
  if (!family || !version) return null;
  const window = version >= 4.6 ? 1_000_000 : 200_000;
  const most = version >= 4.6 ? 128_000 : version >= 4.5 || version === 3.7 || (version >= 4 && family !== "opus") ? 64_000 : version >= 4 ? 32_000 : version >= 3.5 ? 8_192 : 4_096;
  return { family: family.toLowerCase(), version, window, most };
}

export type Thought = "much" | "own" | "little";

interface Thinking {
  thinking?: { type: string; budget_tokens?: number; display?: string };
  output_config?: { effort: string };
}

/** Since 4.6 a model decides itself how long it thinks. It can be told to make little effort, and some cannot stop thinking. */
function thinking({ family, version, most }: Claude, thought: Thought): Thinking {
  if (version < 4.6) return thought === "much" && version >= 3.7 ? { thinking: { type: "enabled", budget_tokens: Math.min(16_000, most / 2) } } : {};
  if (thought === "own") return {};
  if (thought === "much") return { thinking: { type: "adaptive", display: "summarized" } };
  const always = family === "fable" || family === "mythos" || (family === "opus" && version >= 5.5) || version >= 6;
  const stop = always ? {} : { thinking: { type: family === "sonnet" && version >= 5.5 ? "between_tools" : "disabled" } };
  return { ...stop, output_config: { effort: "low" } };
}

/** Longest answer in the agent's loop. Whole files can be in it, and what the model thinks counts too. */
const LONG = 64_000;
/** The same for a model that is not Claude, behind an address that speaks Anthropic's language. */
const ELSEWHERE = 16_384;
/** Whatever a model thinks counts as well, so a short answer needs more than its own length. */
const TO_THINK = 8_000;

export type Block = { type: string; [more: string]: unknown };
export interface Message {
  role: string;
  content: string | Block[];
  /** For Ollama, which has them beside the text. */
  images?: string[];
}

const CACHED = { cache_control: { type: "ephemeral" } };

/** A block with text, marked: everything up to here can be read from the cache next time. */
const marked = (content: string | Block[]): Block[] => {
  const blocks = typeof content === "string" ? [{ type: "text", text: content }] : content;
  return blocks.map((block, i) => (i === blocks.length - 1 ? { ...block, ...CACHED } : block));
};

/**
 * A request to /v1/messages. `messages` begin with the system prompt, if there is one. With `lasts` they come again and
 * grow, as in the agent's loop, except for the last `passing` ones.
 */
export function claudeRequest(model: string, messages: Message[], { thought = "own", most, lasts, passing = 0 }: { thought?: Thought; most?: number; lasts?: boolean; passing?: number }) {
  const claude = claudeOf(model);
  const system = messages[0]?.role === "system" ? messages[0].content : "";
  const talk = messages.slice(system ? 1 : 0);
  const think: Thinking = claude ? thinking(claude, thought) : thought === "much" ? { thinking: { type: "enabled", budget_tokens: ELSEWHERE / 2 } } : {};
  const toThink = think.thinking?.budget_tokens ?? (claude && claude.version >= 4.6 ? TO_THINK : 0);
  const room = most ? most + toThink : claude ? LONG : ELSEWHERE;
  const last = talk.length - 1 - passing;
  const cached = !!claude && !!lasts;
  return {
    model,
    max_tokens: Math.min(room, claude?.most ?? room),
    ...(system && { system: cached ? marked(system) : system }),
    messages: cached ? talk.map((message, i) => (i === last ? { ...message, content: marked(message.content) } : message)) : talk,
    ...think,
  };
}

// The providers all say "OpenAI-compatible", and each means something else by it. This is what their documentation says.
import { keptBy } from "./agent/kept";
import type { Block, Message, Thought } from "./claude";
import type { OpenAITool } from "./toolSchemas";

interface Dialect {
  /** The field for the longest answer. What a model thinks counts as part of it. */
  limit: "max_tokens" | "max_completion_tokens";
  /** Whether it takes the switch for answers in JSON. */
  json?: (model: string, thought: Thought) => boolean;
  thinks?: RegExp;
  little?: (model: string) => object;
  much?: object;
  /** Models that take no pictures. New ones usually do, so the others may try. */
  blind?: RegExp;
}

const always = () => true;
const effort = (reasoning_effort: string) => ({ reasoning_effort });
const thinking = (type: string) => ({ thinking: { type } });

const DIALECTS: Record<string, Dialect> = {
  openai: {
    limit: "max_completion_tokens",
    json: always,
    thinks: /^(o\d|gpt-([5-9]|\d\d))/,
    little: () => effort("low"),
    much: effort("medium"),
    blind: /^(gpt-3|gpt-4($|-0|-1106|-32k)|o1-mini|o3-mini|davinci|babbage)/,
  },
  gemini: { limit: "max_tokens", json: always, thinks: /gemini-(2\.5|[3-9]|(pro|flash).*latest)/, little: () => effort("low"), much: effort("medium") },
  // "If the model's output cannot be recognized as JSON, the API replaces the non-JSON content with spaces." Its models
  // like to call tools in their own format, and half of that would arrive.
  deepseek: { limit: "max_tokens", thinks: /./, little: () => thinking("disabled"), blind: /^(?!deepseek-(v4-)?flash)/ },
  kimi: {
    limit: "max_completion_tokens",
    json: always,
    thinks: /kimi-(k2\.[5-9]|k[3-9]|.*thinking)/,
    little: (model) => (/kimi-k[3-9]/.test(model) ? effort("low") : /k2\.7-code/.test(model) ? {} : thinking("disabled")),
    blind: /^(moonshot-v1(?!.*vision)|kimi-k2(-|$))/,
  },
  // "Do not set max_tokens when structured output is enabled", and some take JSON only while they do not think.
  qwen: { limit: "max_tokens", json: (_, thought) => thought === "little", thinks: /^(qwen([3-9]|-plus|-max|-flash|-turbo)|qwq)/, little: () => ({ enable_thinking: false }) },
  glm: { limit: "max_tokens", json: always, thinks: /glm-(4\.[5-9]|[5-9])/, little: () => thinking("disabled"), blind: /^glm-(3|4(-|$|\.\d(-|$))|5(\.[0-3])?(-(?!.*flash)|$))/ },
  minimax: { limit: "max_completion_tokens", thinks: /M[2-9]/i, blind: /./ },
};
/** LM Studio, and every server that somebody runs. */
const PLAIN: Dialect = { limit: "max_tokens" };

const dialectOf = (provider: string) => DIALECTS[provider] ?? PLAIN;

export const canThink = (provider: string, model: string) => !!dialectOf(provider).thinks?.test(model.toLowerCase());
export const canSee = (provider: string, model: string) => provider in DIALECTS && !dialectOf(provider).blind?.test(model.toLowerCase());

/** Longest answer in the agent's loop, where a whole file can be in it. */
const LONG = 32_000;
/** On somebody's own computer a model that repeats itself has to stop within minutes. */
const LONG_NEARBY = 8_192;
const TO_THINK = 4_000;

export interface Wanted {
  thought?: Thought;
  /** Tokens of the longest answer, without what the model thinks. */
  most?: number;
  json?: boolean;
  tools?: OpenAITool[];
}

/** The parts of a message as /responses calls them. */
const partOf = (role: string) => (part: Block) =>
  part.type === "image_url"
    ? { type: "input_image", image_url: (part.image_url as { url: string }).url }
    : { type: role === "assistant" ? "output_text" : "input_text", text: part.text };

/** The body of a request to /chat/completions, or in the form of OpenAI's /responses. */
export function chatRequest(provider: string, model: string, messages: Message[], { thought = "own", most, json, tools }: Wanted = {}, responses = false) {
  const dialect = dialectOf(provider);
  const thinks = canThink(provider, model);
  const think: { reasoning_effort?: string } = !thinks ? {} : thought === "little" ? (dialect.little?.(model.toLowerCase()) ?? {}) : thought === "much" ? (dialect.much ?? {}) : {};
  const limit = most ? most + (thinks ? TO_THINK : 0) : dialect === PLAIN ? LONG_NEARBY : LONG;

  const switched = !!json && !!dialect.json?.(model, thought);

  if (responses) {
    const reasoning = { ...(think.reasoning_effort && { effort: think.reasoning_effort }), ...(thinks && thought !== "little" && { summary: "auto" }) };
    return {
      model, stream: true, store: false, max_output_tokens: limit,
      // With the system prompt, not in `instructions`: whoever wants JSON has to speak of it in the messages.
      input: messages.flatMap((message): object[] => {
        const { role, content } = message;
        return keptBy(provider, message) ?? [{ role, content: typeof content === "string" ? content : content.map(partOf(role)) }];
      }),
      ...(Object.keys(reasoning).length && { reasoning }),
      ...(switched && { text: { format: { type: "json_object" } } }),
    };
  }
  return {
    model, messages, stream: true,
    ...(!(switched && provider === "qwen") && { [dialect.limit]: limit }),
    ...(switched && { response_format: { type: "json_object" } }),
    ...(tools?.length && { tools }),
    ...think,
  };
}

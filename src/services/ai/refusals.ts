// Providers change what their models take. A field that a request can do without, and that a server refuses, is left out
// and not sent to that model again.

import { isThought } from "./agent/kept";
import type { Block } from "./claude";

type Body = Record<string, unknown>;

/** Such fields, and how a complaint calls them. */
const EXTRAS: [field: string, called: RegExp][] = [
  ["response_format", /response_format|json[ _-]?(mode|object|schema|output)/i],
  ["text", /\btext\.format|json[ _-]?(mode|object|schema|output)/i],
  ["reasoning_effort", /reasoning[ _.]effort/i],
  ["reasoning", /\breasoning\b/i],
  ["output_config", /output_config|\beffort\b/i],
  ["enable_thinking", /enable_thinking|thinking/i],
  ["thinking", /thinking|budget_tokens/i],
  ["think", /\bthink/i],
  ["format", /\bformat\b/i],
];
/** Fields that keep the rest when a part of them is refused. */
const PARTS: [field: string, part: string, called: RegExp][] = [
  // OpenAI tells what its models think only to organizations that it has verified.
  ["reasoning", "summary", /reasoning[ _.]summar/i],
  ["reasoning", "effort", /reasoning[ _.]effort/i],
];
const LIMITS = ["max_tokens", "max_completion_tokens", "max_output_tokens"];

type Change = (body: Body) => Body;
const learned = new Map<string, Change[]>();

const without = (field: string): Change => (body) => Object.fromEntries(Object.entries(body).filter(([name]) => name !== field));
const withoutPart = (field: string, part: string): Change => (body) => {
  const rest = without(part)((body[field] ?? {}) as Body);
  return Object.keys(rest).length ? { ...body, [field]: rest } : without(field)(body);
};
/** How a complaint names the thoughts of earlier steps that came back to it. */
const OLD_THOUGHTS = /signature|redacted_thinking|thinking` blocks?|encrypted|type 'reasoning'|\brs_|not persisted/i;
const parts = (value: unknown) => (Array.isArray(value) ? (value as Block[]) : []);
const holdsThoughts = ({ input, messages }: Body) => parts(input).some(isThought) || parts(messages).some(({ content }) => parts(content).some(isThought));
const withoutOldThoughts: Change = ({ input, messages, ...body }) => ({
  ...body,
  ...(!!input && { input: parts(input).filter((item) => !isThought(item)) }),
  ...(!!messages && { messages: parts(messages).map((message) => (Array.isArray(message.content) ? { ...message, content: message.content.filter((block) => !isThought(block)) } : message)) }),
});
/** The whole answer at once, which some organizations have to take. */
const inOnePiece: Change = (body) => ({ ...body, stream: false });
const renamed = (from: string, to: string): Change => (body) => (from in body ? { ...without(from)(body), [to]: body[from] } : body);
const atMost = (field: string, most: number): Change => (body) => (Number(body[field]) > most ? { ...body, [field]: most } : body);

/** Without the marks for the cache of Anthropic. */
const unmarked: Change = (body) => JSON.parse(JSON.stringify(body, (key, value) => (key === "cache_control" ? undefined : value)));

function changeFor(body: Body, complaint: string): Change | null {
  // The conversation is too long, which no field can help.
  if (/context (length|window|size)|prompt is too long/i.test(complaint) && !/completion|max_/i.test(complaint)) return null;
  if ("max_tokens" in body && /max_completion_tokens/.test(complaint)) return renamed("max_tokens", "max_completion_tokens");
  const limit = LIMITS.find((field) => field in body);
  if (limit && /max[ _]|token|length/i.test(complaint)) {
    const smaller = (complaint.match(/\d[\d,]*/g) ?? []).map((n) => Number(n.replace(/,/g, ""))).filter((n) => n >= 256 && n < Number(body[limit]));
    if (smaller.length) return atMost(limit, Math.max(...smaller));
    if (complaint.includes(limit)) return without(limit);
  }
  if (body.stream && /verified to stream/i.test(complaint)) return inOnePiece;
  if (OLD_THOUGHTS.test(complaint) && holdsThoughts(body)) return withoutOldThoughts;
  const part = PARTS.find(([field, name, called]) => name in ((body[field] ?? {}) as Body) && called.test(complaint));
  if (part) return withoutPart(part[0], part[1]);
  if (/cache_control/.test(complaint) && JSON.stringify(body).includes("cache_control")) return unmarked;
  const field = EXTRAS.find(([name, called]) => name in body && called.test(complaint))?.[0];
  return field ? without(field) : null;
}

/** What is known about this model by now, applied to a request. */
export const adjusted = (whom: string, body: Body): Body => (learned.get(whom) ?? []).reduce((now, change) => change(now), body);

/** The request without what the server complained about, or null when it is about something else. */
export function relent(whom: string, body: Body, complaint: string): Body | null {
  const change = changeFor(body, complaint);
  if (!change) return null;
  learned.set(whom, [...(learned.get(whom) ?? []), change]);
  return change(body);
}

export const forgetRefusals = () => learned.clear();

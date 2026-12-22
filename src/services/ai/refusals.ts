// Providers change what their models take. A field that a request can do without, and that a server refuses, is left out
// and not sent to that model again.

type Body = Record<string, unknown>;

/** Such fields, and how a complaint calls them. */
const EXTRAS: [field: string, called: RegExp][] = [
  ["response_format", /response_format|json[ _-]?(mode|object|schema|output)/i],
  ["reasoning_effort", /reasoning[ _.]effort/i],
  ["reasoning", /\breasoning\b/i],
  ["output_config", /output_config|\beffort\b/i],
  ["enable_thinking", /enable_thinking|thinking/i],
  ["thinking", /thinking|budget_tokens/i],
  ["think", /\bthink/i],
  ["format", /\bformat\b/i],
];
const LIMITS = ["max_tokens", "max_completion_tokens", "max_output_tokens"];

type Change = (body: Body) => Body;
const learned = new Map<string, Change[]>();

const without = (field: string): Change => (body) => Object.fromEntries(Object.entries(body).filter(([name]) => name !== field));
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

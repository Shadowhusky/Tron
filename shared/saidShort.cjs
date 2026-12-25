// So much of what was said goes on to the page. The rest stays in the file of the agent.
const LONGEST = { text: 60_000, thought: 4_000, result: 2_000, field: 2_000 };

const cut = (text, most) => (text.length > most ? `${text.slice(0, most)}\n… (${text.length - most} more characters)` : text);
const textIn = (content) => (typeof content === "string" ? content : (content ?? []).flatMap(({ type, text }) => (type === "text" ? [text] : [])).join("\n"));

/** Both agents put `[Image #1]` or the like where a picture was pasted. */
const withoutPlaces = (text) => text.replace(/\[Image(?: #\d+)?\]\s*/g, "");

/** Two levels are enough for what a tool gets, like the edits of a file. */
const short = (value, depth = 0) =>
  typeof value === "string" ? cut(value, LONGEST.field)
  : !value || typeof value !== "object" ? value
  : depth > 2 ? undefined
  : Array.isArray(value) ? value.slice(0, 50).map((one) => short(one, depth + 1))
  : Object.fromEntries(Object.entries(value).slice(0, 30).map(([name, one]) => [name, short(one, depth + 1)]));

module.exports = { LONGEST, cut, short, textIn, withoutPlaces };

// What a line in a transcript of Claude Code says to somebody who reads along. There is one line for each part of a message.
const { LONGEST, cut, short, textIn } = require("./saidShort.cjs");

/** Many lines are only for Claude Code, and some of them are large. They begin with their kind, and need not be read. */
const OWN_LINE = /^\{"type":"(?!user"|assistant"|system"|attachment")/;
const isOfUse = (beginning) => !OWN_LINE.test(beginning);

const TAG = /^\s*<([a-z][\w-]*)>/;
const COMMAND = /<command-name>\s*([^<]+?)\s*<\/command-name>(?:[^]*?<command-args>([^]*?)<\/command-args>)?/;
const between = (text, tag) => new RegExp(`<${tag}>([^]*?)</${tag}>`).exec(text)?.[1];
/** What Claude Code tells itself in the name of the person. */
const BY_ITSELF = /^(?:task-notification|scheduled-task)$/;
const OWN_TAG = /^(?:local-command|system-reminder|artifact-content)/;
/** The person was asked, and said no. */
const REFUSED = /^The user (?:doesn't|does not) want to (?:proceed|take this action)/;

/** The words of a person, and how many pictures came with them. */
function wordsIn(content) {
  const blocks = Array.isArray(content) ? content : [];
  const text = textIn(typeof content === "string" ? content : blocks.filter(({ type }) => type === "text")).trim();
  return { text: cut(text, LONGEST.text), pictures: blocks.filter(({ type }) => type === "image").length };
}

function asked({ message: { content }, isMeta, isCompactSummary, rowSource, origin }) {
  if (isMeta || isCompactSummary) return null;
  const words = wordsIn(content);
  const { text } = words;
  if (/^\[Request interrupted/.test(text)) return { note: "stopped" };
  const tag = TAG.exec(text)?.[1];
  if (BY_ITSELF.test(tag ?? "") || origin?.kind === "task-notification") return { note: "wakes" };
  if (tag?.startsWith("bash-")) {
    const output = [between(text, "bash-stdout"), between(text, "bash-stderr")].filter(Boolean).join("\n");
    return { ran: { command: between(text, "bash-input")?.trim(), output: cut(output, LONGEST.result) } };
  }
  // Its own commands, like /model, are answered on the screen and nowhere else.
  const [, name, args = ""] = (tag?.startsWith("command-") && COMMAND.exec(text)) || [];
  if (name) return rowSource === "local" ? null : { asks: { ...words, text: `${name} ${args.trim()}`.trim() } };
  return (text && !OWN_TAG.test(tag ?? "")) || words.pictures ? { asks: words } : null;
}

/** Sent while it worked, and read by it in between. */
function added({ type, prompt, commandMode, origin, isMeta }) {
  if (type !== "queued_command" || commandMode !== "prompt" || isMeta || (origin?.kind ?? "human") !== "human") return null;
  const words = wordsIn(prompt);
  return words.text || words.pictures ? { adds: words } : null;
}

const answered = ({ tool_use_id: id, content, is_error: isWrong }) => {
  const text = textIn(content);
  return { id, text: cut(text, LONGEST.result), ...(isWrong && (REFUSED.test(text) ? { refused: true } : { failed: true })) };
};

function did({ type, text, thinking, id, name, input }, isLast) {
  if (type === "text" && text.trim()) return { says: cut(text, LONGEST.text), ...(isLast && { ends: true }) };
  if (type === "thinking" && thinking?.trim()) return { thinks: cut(thinking, LONGEST.thought) };
  return type === "tool_use" ? { uses: { id, name, input: short(input ?? {}) } } : null;
}

function said({ message: { content, stop_reason: ends, model }, isApiErrorMessage }) {
  if (isApiErrorMessage) return [{ fails: textIn(content) }];
  // Words that Claude Code puts there itself, for a turn without an answer.
  if (model === "<synthetic>") return [];
  return (content ?? []).map((block, i) => did(block, ends === "end_turn" && i === content.length - 1));
}

const OF_USE = /"type":"(?:user|assistant|queued_command)"|"subtype":"compact_boundary"/;
/** What a line says. Nothing, when it is only for Claude Code. */
function readLine(line) {
  if (!OF_USE.test(line)) return [];
  const entry = JSON.parse(line);
  const { type, subtype, uuid, parentUuid, timestamp, isSidechain, message, attachment } = entry;
  if (!uuid || isSidechain) return [];
  const results = type === "user" && Array.isArray(message?.content) ? message.content.filter((block) => block.type === "tool_result") : [];
  const parts =
    subtype === "compact_boundary" ? [{ note: "shortened" }]
    : results.length ? [{ got: results.map(answered) }]
    : type === "user" && message ? [asked(entry)]
    : type === "assistant" && message ? said(entry)
    : type === "attachment" && attachment ? [added(attachment)]
    : [];
  return parts.filter(Boolean).map((part) => ({ id: uuid, after: parentUuid ?? null, at: Date.parse(timestamp) || 0, ...part }));
}

module.exports = { isOfUse, readLine };

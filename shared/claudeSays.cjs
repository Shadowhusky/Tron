// What a line in a transcript of Claude Code says to somebody who reads along. There is one line for each part of a message.
const { sizeIn } = require("./saidPictures.cjs");
const { LONGEST, cut, short, textIn } = require("./saidShort.cjs");

/** Many lines are only for Claude Code, and some of them are large. They begin with their kind, and need not be read. */
const OWN_LINE = /^\{"type":"(?!user"|assistant"|system"|attachment"|last-prompt")/;
const isOfUse = (beginning) => !OWN_LINE.test(beginning);
/** Whether somebody may say something in a line, as far as its beginning tells. Each has one part of a message, and most of them bring what a tool has done. */
const isSpoken = (head) => head.includes('"type":"text"') || !/"type":"(?:tool_result|tool_use|thinking|redacted_thinking)"/.test(head);

const TAG = /^\s*<([a-z][\w-]*)>/;
const COMMAND = /<command-name>\s*([^<]+?)\s*<\/command-name>(?:[^]*?<command-args>([^]*?)<\/command-args>)?/;
const between = (text, tag) => new RegExp(`<${tag}>([^]*?)</${tag}>`).exec(text)?.[1];
/** A task that the clock begins has only instructions for a text, and a name that says what it is about, like `sort-the-mail`. */
const SCHEDULED = /^\s*<scheduled-task\b[^>]*?\bname="([^"]+)"/;
const sayName = (name) => name.replace(/[-_]+/g, " ").trim().replace(/^./, (first) => first.toUpperCase());
/** Around what somebody has pasted, and not to be seen in Claude Code either. */
const PASTED = /<\/?pasted_content\b[^>]*>\n?/g;
const OWN_TAG = /^(?:local-command|system-reminder|artifact-content)/;
/** The person was asked, and said no. */
const REFUSED = /^The user (?:doesn't|does not) want to (?:proceed|take this action)/;

const blocksIn = (content) => (Array.isArray(content) ? content : []);
const isPicture = ({ type }) => type === "image";
const sizesIn = (blocks) => blocks.filter(isPicture).map(({ source }) => sizeIn(source?.data));
/** The words of a person, and how large the pictures are that came with them. */
function wordsIn(content) {
  const blocks = blocksIn(content);
  const text = textIn(typeof content === "string" ? content : blocks.filter(({ type }) => type === "text")).replace(PASTED, "").trim();
  return { text: cut(text, LONGEST.text), pictures: sizesIn(blocks) };
}

function asked({ message: { content }, isMeta, isCompactSummary, rowSource, origin }) {
  if (isMeta || isCompactSummary) return null;
  const words = wordsIn(content);
  const { text } = words;
  if (/^\[Request interrupted/.test(text)) return { note: "stopped" };
  const [, name] = SCHEDULED.exec(text) ?? [];
  if (name) return { asks: { text: sayName(name), pictures: [], isPlanned: true } };
  const tag = TAG.exec(text)?.[1];
  if (tag === "task-notification" || origin?.kind === "task-notification") return { note: "wakes" };
  if (tag?.startsWith("bash-")) {
    const output = [between(text, "bash-stdout"), between(text, "bash-stderr")].filter(Boolean).join("\n");
    return { ran: { command: between(text, "bash-input")?.trim(), output: cut(output, LONGEST.result) } };
  }
  // Its own commands, like /model, are answered on the screen and nowhere else.
  const [, command, args = ""] = (tag?.startsWith("command-") && COMMAND.exec(text)) || [];
  if (command) return rowSource === "local" ? null : { asks: { ...words, text: `${command} ${args.trim()}`.trim() } };
  return (text && !OWN_TAG.test(tag ?? "")) || words.pictures.length ? { asks: words } : null;
}

/** Sent while it worked, and read by it in between. */
function added({ type, prompt, commandMode, origin, isMeta }) {
  if (type !== "queued_command" || commandMode !== "prompt" || isMeta || (origin?.kind ?? "human") !== "human") return null;
  const words = wordsIn(prompt);
  return words.text || words.pictures.length ? { adds: words } : null;
}

const answered = ({ tool_use_id: id, content, is_error: isWrong }) => {
  const text = textIn(content);
  const pictures = sizesIn(blocksIn(content));
  return { id, text: cut(text, LONGEST.result), ...(pictures.length && { pictures }), ...(isWrong && (REFUSED.test(text) ? { refused: true } : { failed: true })) };
};

function did({ type, text, thinking, id, name, input }, isLast) {
  if (type === "text" && text.trim()) return { says: cut(text, LONGEST.text), ...(isLast && { ends: true }) };
  if (type === "thinking" && thinking?.trim()) return { thinks: cut(thinking, LONGEST.thought) };
  return type === "tool_use" ? { uses: { id, name, input: short(input ?? {}) } } : null;
}

/** A limit of the plan, and the moment when it is over. */
const limitIn = ({ status, rateLimitType: kind, resetsAt } = {}) => (status === "rejected" && resetsAt > 0 ? { limit: { kind: String(kind), until: resetsAt * 1000 } } : {});
/** What an answer had to take in is how full the context was. */
const holdsIn = ({ usage: { input_tokens: sent = 0, cache_creation_input_tokens: kept = 0, cache_read_input_tokens: known = 0 }, model }) => ({ holds: { used: sent + kept + known, model } });

function said({ message, isApiErrorMessage, quotaLimits }) {
  const { content, stop_reason: ends, model, usage } = message;
  if (isApiErrorMessage) return [{ fails: textIn(content), ...limitIn(quotaLimits) }];
  // Words that Claude Code puts there itself, for a turn without an answer.
  if (model === "<synthetic>") return [];
  const parts = (content ?? []).map((block, i) => did(block, ends === "end_turn" && i === content.length - 1));
  return usage ? [...parts, holdsIn(message)] : parts;
}

const OF_USE = /"type":"(?:user|assistant|queued_command|last-prompt)"|"subtype":"compact_boundary"/;
/** What a line says. Nothing, when it is only for Claude Code. */
function readLine(line) {
  if (!OF_USE.test(line)) return [];
  const entry = JSON.parse(line);
  const { type, subtype, uuid, parentUuid, timestamp, isSidechain, message, attachment, lastPrompt, compactMetadata: { postTokens } = {} } = entry;
  if (type === "last-prompt") {
    const was = asked({ message: { content: lastPrompt ?? "" } })?.asks?.text;
    return was ? [{ id: "", after: null, at: 0, was }] : [];
  }
  if (!uuid || isSidechain) return [];
  const results = type === "user" && Array.isArray(message?.content) ? message.content.filter((block) => block.type === "tool_result") : [];
  const parts =
    subtype === "compact_boundary" ? [{ note: "shortened" }, postTokens > 0 && { holds: { used: postTokens } }]
    : results.length ? [{ got: results.map(answered) }]
    : type === "user" && message ? [asked(entry)]
    : type === "assistant" && message ? said(entry)
    : type === "attachment" && attachment ? [added(attachment)]
    : [];
  return parts.filter(Boolean).map((part) => ({ id: uuid, after: parentUuid ?? null, at: Date.parse(timestamp) || 0, ...part }));
}

/** The pictures of a line, in the same order as their sizes. Null for one that only has an address. */
function picturesIn(line) {
  const { message, attachment } = JSON.parse(line);
  const blocks = blocksIn(message?.content ?? attachment?.prompt).flatMap((block) => (block.type === "tool_result" ? blocksIn(block.content) : [block]));
  return blocks.filter(isPicture).map(({ source }) => (source?.data ? { mediaType: source.media_type, base64: source.data } : null));
}

module.exports = { isOfUse, isSpoken, picturesIn, readLine };

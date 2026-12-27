// What a line in a rollout of Codex says to somebody who reads along. Codex writes each thing once it is complete.
const { HERE } = require("./disk.cjs");
const { fromAddress, pathOf, sizeIn } = require("./saidPictures.cjs");
const { LONGEST, cut, short, textIn } = require("./saidShort.cjs");

const ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const DAY_MS = 24 * 60 * 60 * 1000;
const isOfUse = (beginning) => beginning.includes('"type":"event_msg"');
/** See claudeSays.cjs. */
const isSpoken = (head) => /"type":"(?:AgentMessage|UserMessage|agent_message|user_message)"/.test(head);

const OF_USE = /"type":"(?:item_completed|task_complete|turn_aborted|thread_rolled_back|user_message|agent_message|token_count)"/;
/** What Codex says to itself in the name of the person. */
const BY_ITSELF = /^\s*(?:<(?:environment_context|user_instructions|permissions|collaboration_mode)\b|# AGENTS\.md instructions)/;
const TAGS = /<\/?send_user_message_question_reply[^>]*>/g;

const isPicture = ({ type }) => /image$/.test(type);
/** One that Codex has only named is a file with a `path`. */
const pictureOf = ({ image_url: address, path, data, mimeType }) =>
  data ? { mediaType: mimeType, base64: data } : path ? { path: pathOf(path) } : fromAddress(address);
const picturesOf = (content) => (content ?? []).filter(isPicture).map(pictureOf);
const sizesOf = (pictures, disk) => pictures.map((picture) => (picture?.path ? disk.pictureSize(picture.path) : sizeIn(picture?.base64)));
function wordsIn(content = [], disk) {
  const text = content.flatMap(({ type, text }) => (type === "text" && text && !BY_ITSELF.test(text) ? [text] : [])).join("\n").replace(TAGS, "").trim();
  return { text: cut(text, LONGEST.text), pictures: sizesOf(picturesOf(content), disk) };
}

/** A shell gets the command as its last word. */
const commandIn = (command) => (Array.isArray(command) ? (/^-\w*c$/.test(command[1] ?? "") ? command.slice(2).join(" ") : command.join(" ")) : String(command ?? ""));

/** One that only reads, lists or looks for something is shown as that. */
function aimOf({ command, parsed_cmd: parsed }) {
  const [{ type, path: at, query } = {}, more] = parsed ?? [];
  if (type === "read" && parsed.every((part) => part.type === "read" && part.path)) return ["Read", { file_path: [...new Set(parsed.map((part) => part.path))].join(", ") }];
  if (!more && type === "search" && query) return ["Grep", { pattern: query, ...(at && { path: at }) }];
  if (!more && type === "list_files" && at) return ["LS", { path: at }];
  return ["Bash", { command: commandIn(command) }];
}

/** Both sides of the lines that a diff shows. */
const sidesOf = (diff) => {
  const rows = diff.split("\n").filter((row) => /^[-+ ]/.test(row) && !/^(?:---|\+\+\+) /.test(row));
  const side = (sign) => rows.filter(([first]) => first === " " || first === sign).map((row) => row.slice(1)).join("\n");
  return { old_string: side("-"), new_string: side("+") };
};
const changed = (at, { type, content, unified_diff: diff = "", move_path: to }) =>
  type === "add" ? ["Write", { file_path: at, content }]
  : type === "delete" ? ["Bash", { command: `rm ${at}` }]
  : ["Edit", { file_path: to ?? at, ...sidesOf(diff) }];

const DID = {
  CommandExecution: (item) => {
    const { status, exit_code: code, aggregated_output: output = "" } = item;
    return [{ aim: aimOf(item), text: `${code ? `Exit code ${code}\n` : ""}${output}`, failed: status === "failed", refused: status === "declined" }];
  },
  FileChange: ({ changes = {}, status }) => Object.entries(changes).map(([at, change]) => ({ aim: changed(at, change), text: "", failed: status === "failed", refused: status === "declined" })),
  McpToolCall: ({ server, tool, arguments: input, status, result, error }) => [{ aim: [`mcp__${server}__${tool}`, input ?? {}], text: error?.message ?? textIn(result?.content), pictures: picturesOf(result?.content), failed: status === "failed" || !!result?.isError }],
  WebSearch: ({ query }) => [{ aim: ["WebSearch", { query: query ?? "" }], text: "" }],
  ImageView: ({ path: at }) => [{ aim: ["Read", { file_path: pathOf(at) }], text: "", pictures: [{ path: pathOf(at) }] }],
  Extension: ({ kind = "tool", savedPath }) => [{ aim: [kind, savedPath ? { path: savedPath } : {}], text: "" }],
};

function completed({ item, started_at_ms: began, completed_at_ms: ended }, disk) {
  const { type, id, content, phase, summary_text: thoughts } = item;
  if (type === "UserMessage") {
    const words = wordsIn(content, disk);
    return words.text || words.pictures.length ? [{ asks: words }] : [];
  }
  if (type === "AgentMessage") {
    const says = cut((content ?? []).map(({ text = "" }) => text).join("\n"), LONGEST.text);
    return says.trim() ? [{ says, ...(phase !== "commentary" && { ends: true }) }] : [];
  }
  if (type === "Reasoning") return thoughts?.length ? [{ thinks: cut(thoughts.join("\n\n"), LONGEST.thought) }] : [];
  if (type === "ContextCompaction") return [{ note: "shortened" }];
  return (DID[type]?.(item) ?? []).flatMap(({ aim: [name, input], text, pictures = [], failed, refused }, i) => [
    { uses: { id: `${id}.${i}`, name, input: short(input) }, ...(began && { at: began }) },
    { got: [{ id: `${id}.${i}`, text: cut(text, LONGEST.result), ...(pictures.length && { pictures: sizesOf(pictures, disk) }), ...(refused ? { refused: true } : failed && { failed: true }) }], ...(ended && { at: ended }) },
  ]);
}

/** Before 0.160 a request had two lists of them, their addresses and their files. */
const namedIn = (images, files) => [...(images ?? []).map(fromAddress), ...(files ?? []).map((path) => ({ path }))];

/** Its parts of a plan, like 5 hours and a week. */
const limitsIn = ({ primary, secondary }) =>
  [primary, secondary].flatMap((one) => (one ? [{ minutes: one.window_minutes, used: one.used_percent, until: one.resets_at * 1000 }] : []));
function counted({ info, rate_limits: rates }) {
  const { last_token_usage: last, model_context_window: of } = info ?? {};
  const limits = limitsIn(rates ?? {});
  return last || limits.length ? [{ holds: { ...(last && { used: last.total_tokens }), ...(of && { of }), ...(limits.length && { limits }) } }] : [];
}
/** When it is over stands in the numbers before, see `limitIn` in goesOn.cjs. */
const isLimit = ({ codex_error_info: info }) => /usage_?limit/i.test(typeof info === "string" ? info : JSON.stringify(info ?? ""));

const EVENTS = {
  token_count: counted,
  item_completed: completed,
  task_complete: ({ error }) => (error?.message ? [{ fails: error.message, ...(isLimit(error) && { limit: { kind: "plan", until: 0, isPlain: true } }) }] : [{ note: "over" }]),
  turn_aborted: () => [{ note: "stopped" }],
  thread_rolled_back: ({ num_turns: back }) => [{ back }],
  // Before 0.160 it wrote these instead of items.
  user_message: ({ message = "", images, local_images: local }, disk) =>
    BY_ITSELF.test(message) ? [] : [{ asks: { text: cut(message.trim(), LONGEST.text), pictures: sizesOf(namedIn(images, local), disk) } }],
  agent_message: ({ message }) => (message?.trim() ? [{ says: cut(message, LONGEST.text) }] : []),
};

function readLine(line, disk = HERE) {
  if (!OF_USE.test(line)) return [];
  const { timestamp, ordinal, payload } = JSON.parse(line);
  const said = EVENTS[payload?.type]?.(payload, disk) ?? [];
  const at = Date.parse(timestamp) || 0;
  const { turn_id: turn } = payload;
  return said.map((one, i) => ({ id: `${ordinal ?? timestamp}.${i}`, after: null, at, ...(turn && { turn }), ...one }));
}

/** See claudeSays.cjs. */
function picturesIn(line) {
  const { item, images, local_images: local } = JSON.parse(line).payload;
  if (!item) return namedIn(images, local);
  return item.type === "ImageView" ? [{ path: pathOf(item.path) }] : picturesOf(item.content ?? item.result?.content);
}

const two = (number) => String(number).padStart(2, "0");
/** Its folder is named for the day on which the conversation began, and its id begins with that moment. */
async function fileOf({ path, list }, folder, id) {
  const began = parseInt(id.replace("-", "").slice(0, 12), 16);
  for (const days of [0, -1, 1]) {
    const day = new Date(began + days * DAY_MS);
    const at = path.join(folder, "sessions", String(day.getFullYear()), two(day.getMonth() + 1), two(day.getDate()));
    const found = (await list(at)).find(({ name }) => name.endsWith(`-${id}.jsonl`));
    if (found) return path.join(at, found.name);
  }
  return null;
}

const isCodex = (word = "") => /^codex(?:\.(?:exe|cmd|[cm]?js))?$/i.test(word.split(/[\\/]/).pop());
/** Where the conversations are that were found, by disk. */
const files = new WeakMap();

/** The conversation of the last of these programs that has said how it comes back with one, or null. */
async function conversationAmong(reports, disk = HERE) {
  const { words: [, , id] = [] } = reports.filter(({ words: [program, does, id = ""] }) => isCodex(program) && does === "resume" && ID.test(id)).at(-1) ?? {};
  if (!id) return null;
  let home = disk.variable("CODEX_HOME") || disk.path.join(await disk.home(), ".codex");
  if (!files.has(disk)) files.set(disk, new Map());
  const known = files.get(disk);
  let file = known.get(id) ?? (await fileOf(disk, home, id));
  if (!file) {
    // Somebody may have given it another folder in the files of their shell.
    const moved = await disk.variableOfShell("CODEX_HOME");
    file = moved ? await fileOf(disk, moved, id) : null;
    if (file) home = moved;
  }
  if (file) known.set(id, file);
  return { id, file, home };
}

module.exports = { conversationAmong, isOfUse, isSpoken, picturesIn, readLine };

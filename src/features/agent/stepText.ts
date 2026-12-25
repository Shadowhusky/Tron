import type { AgentStep } from "../../types";

/** Separates what was done from what came back, inside one step's output. */
export const SPLIT = "\n---\n";

const WORDS = {
  run: ["Running", "Ran", "Run"],
  start: ["Starting", "Started", "Start"],
  read: ["Reading", "Read", "Read"],
  write: ["Writing", "Wrote", "Write"],
  edit: ["Editing", "Edited", "Edit"],
  list: ["Listing", "Listed", "List"],
  find: ["Searching for", "Searched for", "Search for"],
  web: ["Searching the web for", "Searched the web for", "Search the web for"],
  page: ["Reading", "Read", "Read"],
  look: ["Checking", "Checked", "Check"],
  help: ["Working on", "Worked on", "Work on"],
  use: ["Using", "Used", "Use"],
  say: ["", "", ""],
} as const;

/** What a step did, before it is put into words. */
export interface Deed {
  kind: keyof typeof WORDS;
  subject: string;
  /** The folder a search looked in. */
  where?: string;
  /** What a command is for, in the agent's words. */
  about?: string;
  result?: string;
  /** failed needs a look. skipped: the agent was turned away and went on. declined: the person said no. */
  outcome?: "failed" | "skipped" | "declined";
  /** Said in the step itself instead of after SPLIT. */
  detail?: string;
  /** Doing the same thing again updates the row instead of adding one. */
  repeats?: boolean;
}

/** A command, whether it has ended or goes on in a terminal. */
export const isCommand = ({ kind }: Deed) => kind === "run" || kind === "start";

export type Tense = "now" | "done" | "ask" | "failed" | "stopped";

export interface StepText {
  verb: string;
  /** The folder of a path. It gives way first when the row is narrow. */
  folder: string;
  name: string;
  /** The whole path, address or command, when the row had to shorten it. */
  full: string;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const lines = (text: unknown) =>
  typeof text === "string" && text ? plural(text.replace(/\n$/, "").split("\n").length, "line") : "";
const said = (subject: string, more: Partial<Deed> = {}): Deed => ({ kind: "say", subject, ...more });

type Reader = (found: string[], payload: Record<string, unknown>) => Deed;

/** The agent loop and the command line agents describe steps in their own words. This reads them back. */
const HEADS: [RegExp, Reader][] = [
  [/^(?:Read|Reading) file: (.+?)(?: \([\d,]+ chars\))?$/, ([path]) => ({ kind: "read", subject: path })],
  [/^(?:Wrote|Writing) file: (.+)$/, ([path], p) => ({ kind: "write", subject: path, result: lines(p.content) })],
  [/^(?:Edited|Editing) files?: (.+?)(?: \(\d+ replacements?\))?$/, ([path]) => ({ kind: "edit", subject: path })],
  [/^(?:Listed|Listing) directory: (.+)$/, ([path]) => ({ kind: "list", subject: path })],
  [/^Searching '([\s\S]*)' in: (.+)$/, ([query, where]) => ({ kind: "find", subject: query, where })],
  [/^Searched directory: (.+)$/, ([where], p) => ({ kind: "find", subject: String(p.query ?? ""), where })],
  [/^Finding files: (.+)$/, ([query]) => ({ kind: "find", subject: query })],
  [/^Searching web: (.+)$/, ([query]) => ({ kind: "web", subject: query })],
  [/^Web search: (\d+) results? for "([\s\S]*)"$/, ([n, query]) => ({ kind: "web", subject: query, result: plural(+n, "result") })],
  [/^Web search: no results for "([\s\S]*)"$/, ([query]) => ({ kind: "web", subject: query, result: "No results" })],
  [/^(?:Fetching:|Fetched) (.+?)(?: \([\d,]+ chars\))?$/, ([url], p) => ({ kind: "page", subject: String(p.url || url) })],
  [/^(?:Fetched|Skipped) (.+?) (?:\(|—).*no usable text\)?$/, ([url], p) => ({ kind: "page", subject: String(p.url || url), result: "No text" })],
  [/^Sub-agent: (.+)$/, ([task]) => ({ kind: "help", subject: task })],
  [/^Tool (.+ from .+)$/, ([what]) => ({ kind: "use", subject: what })],
  [/^Description of (.+ from .+)$/, ([what]) => ({ kind: "look", subject: `how to use ${what}` })],

  [/^(Write|Read|Edit) file failed: ([\s\S]*)$/, ([verb, detail], p) => ({
    kind: verb.toLowerCase() as "write" | "read" | "edit",
    subject: String(p.path || p.filePath || "a file"),
    outcome: /^User denied/.test(detail) ? "declined" : "failed",
    detail,
  })],
  [/^Could not (list|search) (.+) \(([\s\S]*)\)$/, ([verb, path, detail], p) =>
    verb === "list"
      ? { kind: "list", subject: path, outcome: "failed", detail }
      : { kind: "find", subject: String(p.query ?? ""), where: path, outcome: "failed", detail }],
  [/^Web search (?:unavailable|failed)\W*([\s\S]*)$/, ([detail], p) => ({ kind: "web", subject: String(p.query || "this"), outcome: "failed", detail })],
  [/^(?:Web fetch|Fetch) failed: ([\s\S]*)$/, ([detail], p) => ({ kind: "page", subject: String(p.url || "the page"), outcome: "failed", detail })],
  [/^(?:Read terminal|Send text) failed: ([\s\S]*)$/, ([detail]) => said("Couldn't reach the terminal", { outcome: "failed", detail })],

  [/^Check(?:ing|ed) terminal/, (_, p) => ({
    kind: "look",
    subject: "the terminal",
    result: Number(p._checkCount) > 1 ? `${p._checkCount} times` : "",
    repeats: true,
  })],
  [/^Checking “(.+?)”: /, ([name]) => ({ kind: "look", subject: name })],
  [/^\(Terminal busy — auto-read\)$/, () => said("Waited for the terminal")],
  [/^\(Terminal busy for/, () => said("Skipped a command, the terminal was busy", { outcome: "skipped" })],
  [/^Terminal waiting for input$/, () => said("The terminal is waiting for input")],
  [/^User confirmed ready/, () => said("You said to continue")],
  [/^Stopping (?:server|process) to run: /, () => said("Stopping the running program")],
  [/^Stopped server$/, () => said("Stopped the running program")],
  [/^Server (?:still running|could not be stopped)/, () => said("Couldn't stop the running program", { outcome: "failed" })],
  [/^Exiting TUI "(.+)"/, ([name]) => said(`Closing ${name}`)],
  [/^Exited (.+?) \(/, ([name]) => said(`Closed ${name}`)],
  [/^Cannot exit TUI "(.+?)"/, ([name]) => said(`Couldn't close ${name}`, { outcome: "failed" })],
  [/^The terminal is in a full-screen program/, () => said("A full-screen program has the terminal", { outcome: "skipped" })],

  [/^Read (\d+) recent blocks?$/, ([n]) => said(+n === 1 ? "Read the last command" : `Read the last ${n} commands`)],
  [/^Recalled (\d+) earlier turns?/, ([n]) => said(`Read ${plural(+n, "earlier message")}`)],
  [/^No earlier (?:conversation|turns)/, () => said("Found no earlier messages")],
  [/^Following (.+)$/, ([files]) => said(`Following ${files}`)],
  [/^Beside ([\s\S]+)$/, ([what]) => said(`Working beside ${what}`)],
  [/^Loaded skill: (.+)$/, ([name]) => said(`Loaded the ${name} skill`)],

  [/^Blocked: ([\s\S]+)$/, ([detail]) => said("Skipped a command", { outcome: "skipped", detail })],
  [/^Circuit breaker: /, () => said("Tried another way", { outcome: "skipped" })],
  [/^(\w+: missing required arguments?[\s\S]*|Received invalid argument types[\s\S]*|send_text: empty[\s\S]*)$/, ([detail]) =>
    said("Skipped an incomplete step", { outcome: "skipped", detail })],
  [/^(.+) — asking again \((\d+)\/(\d+)\)$/, ([what, n, all]) =>
    said(`${what}, asking again`, { outcome: "skipped", result: `${n} of ${all}`, repeats: true })],
  [/^([\s\S]+) — retrying \((\d+)\/(\d+)\)$/, ([detail, n, all]) =>
    said("The model didn't answer, trying again", { outcome: "skipped", result: `${n} of ${all}`, detail, repeats: true })],
  [/^([\s\S]*switching to native tool declarations[\s\S]*)$/, ([detail]) =>
    said("Changed how this model uses tools", { outcome: "skipped", detail })],
  [/^Internal error running .+?: ([\s\S]*)$/, ([detail]) => said("Something went wrong in Tron", { outcome: "failed", detail })],
];

const FILE_FROM_HEREDOC = /^cat\b(?=[^\n]*<<)[^\n]*?>{1,2}\s*("[^"]+"|'[^']+'|[^\s<>]+)/;

const COUNTS = {
  fail: /(\d+)\s+(?:tests?\s+)?fail(?:ed|ing|ures?)\b|^\s*(?:#|ℹ)\s*fail\s+(\d+)/gim,
  pass: /(\d+)\s+(?:tests?\s+)?pass(?:ed|ing)\b|^\s*(?:#|ℹ)\s*pass\s+(\d+)/gim,
};
const lastCount = (text: string, word: keyof typeof COUNTS) =>
  text.toLowerCase().includes(word) ? [...text.matchAll(COUNTS[word])].map((m) => Number(m[1] ?? m[2])).filter(Boolean).at(-1) : undefined;

/** How a command went: what its tests said, else how it ended. */
function readCommand(command: string, output: string): Deed {
  if (/^User denied/.test(output)) return { kind: "run", subject: command, outcome: "declined" };
  const code = /^\s*Exit code:? (\d+)/i.exec(output)?.[1];
  const broke = !!code && code !== "0";
  const file = FILE_FROM_HEREDOC.exec(command)?.[1].replace(/^["']|["']$/g, "");
  if (file && !broke) return { kind: "write", subject: file };
  const failed = lastCount(output, "fail");
  const passed = lastCount(output, "pass");
  const going = /^\((?:Command is still running|Long-running process|awaiting output)/.test(output);
  const result =
    failed ? `${failed} failed`
    : broke ? `exit ${code}`
    : going ? "Still running"
    : passed ? `${passed} passed`
    : "";
  return { kind: "run", subject: command, result, outcome: broke ? "failed" : undefined };
}

export function readStep({ output, payload }: AgentStep): Deed {
  const at = output.indexOf(SPLIT);
  const head = (at < 0 ? output : output.slice(0, at)).trim();
  const rest = at < 0 ? "" : output.slice(at + SPLIT.length);
  for (const [pattern, read] of HEADS) {
    const found = pattern.exec(head);
    if (!found) continue;
    const deed = read(found.slice(1), payload ?? {});
    const matches = deed.kind === "find" && /^Found (\d+) match/.exec(rest)?.[1];
    if (matches) return { ...deed, result: matches === "0" ? "No matches" : plural(+matches, "match", "matches") };
    if (deed.kind === "list" && rest) return { ...deed, result: plural(rest.trim().split("\n").length, "item") };
    if (deed.kind === "use" && /^User denied/.test(rest)) return { ...deed, outcome: "declined" };
    return deed;
  }
  if (!payload?.tool || payload.tool === "execute_command") return { ...readCommand(head, rest), about: payload?.input?.description };
  if (payload.tool === "run_in_terminal") {
    const deed = readCommand(head, rest);
    return deed.kind === "run" ? { ...deed, kind: "start" } : deed;
  }
  if (payload.tool === "send_text") return said(head);
  const tool = /^mcp__(.+?)__(.+)$/.exec(head.split(" ")[0]);
  return { kind: "use", subject: tool ? `${tool[2].replaceAll("_", " ")} (${tool[1]})` : head.replace(/ \{[\s\S]*$/, "") };
}

const slashes = (path: string) =>
  path.replace(/\\/g, "/").replace(/^\/private(?=\/)/, "").replace(/^\.\//, "").replace(/(.)\/+$/, "$1");

/** A path the way a person would say it: from the folder they are in, else its last two parts. */
export function shortPath(path: string, cwd = ""): { folder: string; name: string } {
  const full = slashes(path);
  const base = slashes(cwd);
  if (!full || full === "." || full === base) return { folder: "", name: base.split("/").pop() || "this folder" };
  const parts = full.split("/").filter(Boolean);
  const near =
    base && full.startsWith(`${base}/`) ? full.slice(base.length + 1)
    : /^(?:\/|~|[a-z]:)/i.test(full) && parts.length > 2 ? parts.slice(-2).join("/")
    : full;
  const cut = near.lastIndexOf("/") + 1;
  return { folder: near.slice(0, cut), name: near.slice(cut) };
}

/** The app puts "cd folder &&" in front of commands. The folder says nothing about what was run. */
const CD = /^cd\s+(?:"[^"]*"|'[^']*'|(?:\\.|[^\s&;\\])+)\s*(?:&&|;)\s*/;

function shortCommand(command: string, cwd = ""): string {
  const own = command.trim().replace(CD, "");
  const line = own.split("\n")[0];
  return (cwd ? line.replaceAll(`${cwd}/`, "") : line) + (own.includes("\n") ? " …" : "");
}

/** So much of a command can be taken in at a glance. */
const GLANCE = 40;
/** What it is for says more than a long command, which stands below once the row is opened. Before a yes only the command counts. */
const purposeOf = ({ kind, subject, about }: Deed, tense: Tense, cwd?: string) =>
  kind === "run" && about && tense !== "ask" && tense !== "stopped" && shortCommand(subject, cwd).length > GLANCE ? about.split("\n")[0] : "";

function subjectOf({ kind, subject, where }: Deed, cwd?: string): Omit<StepText, "verb"> {
  const plain = (name: string) => ({ folder: "", name, full: name === subject ? "" : subject });
  switch (kind) {
    case "run":
    case "start":
      return plain(shortCommand(subject, cwd));
    case "read":
    case "write":
    case "edit":
    case "list": {
      if (subject.includes(", ")) return plain(subject.split(", ").map((p) => shortPath(p, cwd).name).join(", "));
      const { folder, name } = shortPath(subject, cwd);
      return { folder, name, full: folder + name === subject ? "" : subject };
    }
    case "find": {
      const place = where ? shortPath(where, cwd) : null;
      const inside = where && slashes(where) !== slashes(cwd ?? "") && where !== ".";
      return plain(inside ? `${subject} in ${place!.folder}${place!.name}` : subject);
    }
    case "page":
      return plain(subject.replace(/^https?:\/\/(?:www\.)?/, "").replace(/\/$/, ""));
    default:
      return plain(subject);
  }
}

export function sayDeed(deed: Deed, tense: Tense, cwd?: string): StepText {
  const purpose = purposeOf(deed, tense, cwd);
  if (purpose) return { verb: "", folder: "", name: purpose, full: deed.subject };
  const [now, done, ask] = WORDS[deed.kind];
  const lower = (word: string) => word.charAt(0).toLowerCase() + word.slice(1);
  const verb =
    !now ? ""
    : tense === "now" ? now
    : tense === "ask" ? ask
    : tense === "stopped" ? `Stopped ${lower(now)}`
    : tense === "failed" && !isCommand(deed) ? `Couldn't ${lower(ask)}`
    : done;
  return { verb, ...subjectOf(deed, cwd) };
}

/** "1.4 s", "38 s", "2 min 5 s". */
export function formatTime(ms: number): string {
  if (ms < 9950) return `${(ms / 1000).toFixed(1)} s`;
  const seconds = Math.round(ms / 1000);
  return seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${seconds % 60} s`;
}

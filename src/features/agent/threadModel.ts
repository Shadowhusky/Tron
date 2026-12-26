import type { AgentStep, AgentTodo, ApprovalKind, AttachedImage } from "../../types";
import { keysIn, NAMELESS } from "../box/approval";
import type { AssistantMode, Attachment } from "./assistant";
import { draftPayload, readDraft } from "./draft";
import { countChanges, hasOutput, readDiff, type DiffLine } from "./stepOutput";
import { formatTime, isCommand, readStep, sayDeed, SPLIT, type Deed, type StepText, type Tense } from "./stepText";
import { headlineOf } from "./subtitle";

/** quiet: nothing to show in the state slot, like a step that was skipped or stopped. */
export type StepState = "running" | "waiting" | "done" | "failed" | "quiet";

export interface StepRow extends StepText {
  kind: "step";
  key: string;
  state: StepState;
  result: string;
  deed: Deed;
  /** What the agent thought before this step. */
  thought: string;
  /** No step, but what the model thinks now, or thought before it answered. */
  thinks: boolean;
  /** Holds the output. It is only read once the row is opened. */
  source: AgentStep | null;
  hasOutput: boolean;
  startsOpen: boolean;
  /** What is being written right now. */
  tail: string;
  since?: number;
  /** Milliseconds until the terminal is checked again. */
  nextCheck: number;
  /** What was sent has got stuck in the terminal. */
  isStuck?: boolean;
}

export interface PlanItem { kind: "plan"; key: string; todos: AgentTodo[] }
export interface AnswerItem {
  kind: "answer";
  key: string;
  text: string;
  growing: boolean;
  plan: boolean;
}
export interface EndingItem { kind: "ending"; key: string; text: string; detail: string; stopped: boolean }
export interface TextItem {
  kind: "note" | "added" | "answered" | "message";
  key: string;
  text: string;
  state: "" | "running" | "failed";
  images?: AttachedImage[];
}
export type ThreadItem = StepRow | PlanItem | AnswerItem | EndingItem | TextItem;
/** It gets its name last, once it is known what stands above it. */
type Unnamed<T extends ThreadItem = ThreadItem> = T extends unknown ? Omit<T, "key"> : never;

/** What a request came with. */
export interface Along {
  mode?: AssistantMode;
  images: AttachedImage[];
  attachment?: Attachment | null;
}

export interface Section {
  key: string;
  /** Empty for commands that were typed straight into the conversation. */
  prompt: string;
  /** It stands further up than anybody has read. So `prompt` is only its beginning, or empty. */
  isCut: boolean;
  along: Along;
  running: boolean;
  items: ThreadItem[];
  steps: number;
  source: AgentStep[];
  cwd?: string;
  /** Under this id is known what the request did to the files. */
  request?: string;
}

export interface Now {
  running: boolean;
  /** What waits for a yes. */
  pending: string | null;
  kind?: ApprovalKind;
  cwd?: string;
  /** So many requests came in above the ones that were read first. */
  added?: number;
}

const PLACEHOLDER = "Agent is thinking...";
const IMAGES = "\n---images---\n";
const SMALL_EDIT = 12;
const LONG_COMMAND = 120;
const ENDS = new Set(["done", "question", "stopped", "error"]);

const isResult = (s: AgentStep) => s.step === "executed" || s.step === "failed";
/** Commands typed into the conversation have no payload, unlike the agent's own. */
const isTyped = (s: AgentStep) => !s.payload && (s.step === "executing" || (isResult(s) && s.output.includes(SPLIT)));
const isFinalFailure = (s: AgentStep) => s.step === "failed" && !s.payload && !s.output.includes(SPLIT);

function split(steps: AgentStep[]): AgentStep[][] {
  const parts: AgentStep[][] = [];
  steps.forEach((step, i) => {
    const part = parts.at(-1);
    const ended = part?.[0].step === "separator" && (ENDS.has(steps[i - 1].step) || isFinalFailure(steps[i - 1]));
    if (!part || step.step === "separator" || (ended && isTyped(step))) parts.push([step]);
    else part.push(step);
  });
  return parts;
}

/** Until 1.13 the images stood in the text. */
function imagesIn(output: string): AttachedImage[] {
  try {
    return JSON.parse(output.slice(output.indexOf(IMAGES) + IMAGES.length));
  } catch {
    return [];
  }
}

const NOTHING: Pick<Section, "prompt" | "along"> = { prompt: "", along: { images: [] } };
const requests = new WeakMap<AgentStep, typeof NOTHING>();
export function readRequest(step: AgentStep | undefined): typeof NOTHING {
  if (step?.step !== "separator") return NOTHING;
  let found = requests.get(step);
  if (!found) {
    const { output, payload } = step;
    const at = output.indexOf(IMAGES);
    const { mode, attachment, images = at < 0 ? [] : imagesIn(output) } = payload ?? {};
    requests.set(step, (found = { prompt: (at < 0 ? output : output.slice(0, at)).trim(), along: { mode, images, attachment } }));
  }
  return found;
}

/** What was asked, and what was answered. */
export const saidIn = (steps: AgentStep[]) => steps.filter(({ step }) => step === "separator" || step === "done" || step === "question").map(({ output }) => output);

/** So many requests later somebody can still mean the same pictures, as in "and the button below it?" */
const STILL_MEANT = 3;
export const recentImages = (steps: AgentStep[]): AttachedImage[] =>
  steps.filter((s) => s.step === "separator").slice(-STILL_MEANT).reverse().map((s) => readRequest(s).along.images).find((images) => images.length) ?? [];

const read = new WeakMap<AgentStep, { deed: Deed; changes?: DiffLine[] }>();
function describe(step: AgentStep) {
  let found = read.get(step);
  if (!found) {
    const deed = readStep(step);
    const changes = deed.kind === "edit" ? readDiff(step) : undefined;
    read.set(step, (found = { deed, changes }));
  }
  return found;
}

const REASONS: [RegExp, string][] = [
  [/\b40[13]\b|unauthori[sz]ed|invalid.{0,12}key|authentication/i, "The model refused the key. Check it in Settings, then try again."],
  [/\b429\b|rate.?limit|quota|too many requests/i, "The model is over its limit for now. Try again in a little while."],
  [/failed to fetch|fetch failed|ECONNREFUSED|ENOTFOUND|\b50[234]\b|network error|timed? ?out/i, "Couldn't reach the model. Check that it is running, then try again."],
  [/context (?:size|length|window)|prompt is too long|maximum context/i, "This conversation is too long for the model. Start a new one, or pick a model with more room."],
  [/maximum steps/i, "It ran out of steps before it was finished."],
  [/agent protocol/i, "This model couldn't follow Tron's instructions. Try a more capable one."],
];

export function sayError(output: string): { text: string; detail: string } {
  const raw = output.replace(/^Error: /, "").trim();
  const plain = REASONS.find(([pattern]) => pattern.test(raw))?.[1];
  return plain ? { text: plain, detail: raw } : { text: raw || "Something went wrong.", detail: "" };
}

const LONG_ERROR = 200;
/** What went wrong for another agent, in its own words. Tron's advice is about Tron's own models. */
function quoteError(output: string): { text: string; detail: string } {
  const [first] = output.trim().split("\n");
  const text = first.length > LONG_ERROR ? `${first.slice(0, LONG_ERROR).trimEnd()}…` : first;
  return { text, detail: text === output.trim() ? "" : output.trim() };
}

/** A tool of another program asks with its server, its name and what it gets. */
function toolAsked(pending: string): Deed | null {
  if (!pending.startsWith('{"server":')) return null;
  try {
    const { server, tool } = JSON.parse(pending);
    return { kind: "use", subject: `${tool} from ${server}` };
  } catch {
    return null;
  }
}

function askedFor(pending: string, kind?: ApprovalKind): Deed {
  if (kind === "keys") return { kind: "say", subject: keysIn(pending) ? `Press ${keysIn(pending)}` : `Type ${pending} in the terminal` };
  if (kind === "stop") return { kind: "say", subject: `Stop ${pending === NAMELESS ? "what runs in the terminal" : pending}` };
  const tool = toolAsked(pending);
  if (tool) return tool;
  if (/approve the plan above/.test(pending)) return { kind: "say", subject: "Start on the plan above" };
  const file = /^(Write|Edit) file: (.+)$/.exec(pending);
  if (file) return { kind: file[1] === "Write" ? "write" : "edit", subject: file[2] };
  const wish = /^.+? wants to (.+)$/.exec(pending)?.[1];
  if (wish) return { kind: "say", subject: wish.charAt(0).toUpperCase() + wish.slice(1) };
  return { kind: "run", subject: pending };
}

function took(payload: AgentStep["payload"]): string {
  const ms = payload?.finishedAt - payload?.startedAt;
  return ms >= 1000 ? formatTime(ms) : "";
}

const TENSE: Record<StepState, Tense> = { running: "now", waiting: "ask", done: "done", failed: "failed", quiet: "done" };

interface Builder {
  latest: boolean;
  typed: boolean;
  cwd?: string;
}

function stepRow(at: Builder, step: AgentStep, state: StepState, thought: string, tense = TENSE[state]): Unnamed<StepRow> {
  const { deed, changes } = describe(step);
  const text = sayDeed(deed, deed.outcome === "declined" ? "ask" : tense, at.cwd);
  const opens = hasOutput(step, deed, !!text.full);
  const settled = state !== "running" && state !== "waiting";
  return {
    kind: "step",
    state,
    ...text,
    deed,
    result:
      state === "waiting" ? "Waiting for you"
      : deed.outcome === "declined" ? "Declined"
      : !settled || tense === "stopped" ? ""
      : changes?.length ? countChanges(changes)
      : deed.result || took(step.payload),
    thought,
    thinks: false,
    source: step,
    hasOutput: opens,
    startsOpen:
      opens && at.latest &&
      (at.typed || (state === "waiting" ? !isCommand(deed) : settled && !!changes?.length && changes.length <= SMALL_EDIT)),
    tail: "",
    since: settled ? undefined : step.payload?.startedAt,
    nextCheck: 0,
  };
}

/** A row without a step of its own. */
function ownRow(state: StepState, deed: Deed, thought: string, more: Partial<StepRow> = {}, cwd?: string): Unnamed<StepRow> {
  return {
    kind: "step", state, ...sayDeed(deed, "now", cwd), deed, result: "", thought, thinks: false,
    source: null, hasOutput: false, startsOpen: false, tail: "", nextCheck: 0, ...more,
  };
}

const THINKING: Deed = { kind: "say", subject: "Thinking" };
const thoughtFor = (ms: number): Deed => ({ kind: "say", subject: ms >= 1000 ? `Thought for ${formatTime(ms)}` : "Thought about it" });
const ANSWERS = new Set(["final_answer", "ask_question"]);

/** The answer as far as it has arrived, in words or inside a tool call. */
function answerDraft({ output, payload }: AgentStep): string {
  if (payload?.plainText) return output;
  const draft = payload?.plainText === false ? readDraft(output) : null;
  return draft && ANSWERS.has(draft.tool) ? draft.text : "";
}

/** All rows but the plan, which stands in one place however often it changes. */
const countRows = (items: Unnamed[]) => items.filter(({ kind }) => kind !== "plan").length;

/** What the steps say, and how many rows come from the first `lead` of them. */
function readItems(at: Builder, steps: AgentStep[], now: Now | null, startedAt?: number, lead = 0): { items: Unnamed[]; above: number } {
  const items: Unnamed[] = [];
  let above = 0;
  let thought = "";
  let thoughtMs = 0;
  let since = startedAt;
  const add = (item: Unnamed) => {
    const before = items.at(-1);
    if (before?.kind === "ending") items[items.length - 1] = { kind: "note", text: before.text, state: "failed" };
    items.push(item);
    thought = "";
    thoughtMs = 0;
  };
  const answer = (text: string, more: Partial<AnswerItem> = {}) => {
    if (thought) add(ownRow("quiet", thoughtFor(thoughtMs), thought, { thinks: true }));
    add({ kind: "answer", text, growing: false, plan: false, ...more });
  };
  const write = (kind: TextItem["kind"], text: string, state: TextItem["state"] = "", images?: AttachedImage[]) => add({ kind, text, state, images });
  const again = (step: AgentStep) => {
    const { deed } = describe(step);
    const before = items.at(-1);
    if (!deed.repeats || before?.kind !== "step" || before.deed.subject !== deed.subject) return;
    items.pop();
    thought = [before.thought, thought].filter(Boolean).join("\n\n");
  };
  const end = (ending: Omit<EndingItem, "kind" | "key">) => {
    if (items.at(-1)?.kind === "ending") items.pop();
    add({ kind: "ending", ...ending });
  };

  steps.forEach((step, i) => {
    const { output, payload } = step;
    const last = i === steps.length - 1;
    if (i === lead) above = countRows(items);
    switch (step.step) {
      case "thinking":
      case "thought":
        if (!output || output === PLACEHOLDER) return;
        thought += (thought && "\n\n") + output;
        thoughtMs += Math.max(0, payload?.finishedAt - payload?.startedAt || 0);
        return;
      case "asks":
      case "silent":
        return;
      case "streaming": {
        const text = answerDraft(step);
        if (text) answer(text, { growing: true });
        return;
      }
      case "plan": {
        const todos: AgentTodo[] =
          payload?.todos ?? (payload?.steps ?? []).map((content: string) => ({ content, status: "pending" }));
        const shown = items.findIndex((item) => item.kind === "plan");
        if (shown >= 0) items[shown] = { kind: "plan", todos };
        else if (todos.length) add({ kind: "plan", todos });
        return;
      }
      case "executing": {
        const live = now?.running || (at.typed && last);
        add(live ? stepRow(at, step, "running", thought) : stepRow(at, step, "quiet", thought, "stopped"));
        return;
      }
      case "following":
      case "beside":
        return add(stepRow(at, step, "quiet", thought));
      case "read_terminal": {
        const checking = !!now?.running && last && payload?._nextCheckMs > 0;
        again(step);
        add({
          ...stepRow(at, step, checking ? "running" : "done", thought),
          tail: checking ? output.slice(output.indexOf(SPLIT) + SPLIT.length) : "",
          nextCheck: checking ? payload._nextCheckMs : 0,
        });
        return;
      }
      case "executed":
      case "failed": {
        if (last && !now?.running && isFinalFailure(step)) return end({ ...sayError(output), stopped: false });
        again(step);
        const { outcome } = describe(step).deed;
        const quiet = outcome === "skipped" || outcome === "declined";
        add(stepRow(at, step, quiet ? "quiet" : outcome === "failed" || step.step === "failed" ? "failed" : "done", thought));
        since = payload?.finishedAt ?? since;
        return;
      }
      case "done":
      case "success":
      case "question":
        return answer(output, { plan: payload?.mode === "plan" });
      case "error":
        if (/^Auto-summarize failed/.test(output)) return write("note", "Couldn't shorten the earlier context", "failed");
        return end({ ...(payload?.isTheirs ? quoteError(output) : sayError(output)), stopped: false });
      case "stopped": {
        const text = answerDraft(step);
        const begun = payload ? payload.plainText === undefined : !/^(?:Stopped$|Aborted)/.test(output);
        if (text) answer(text);
        else if (begun) add(stepRow(at, step, "quiet", thought, "stopped"));
        if (last) end({ text: output.startsWith("Aborted") ? "Stopped when Tron reloaded" : "Stopped", detail: "", stopped: true });
        return;
      }
      case "steered":
        return write("added", output, payload?.isWaiting ? "running" : "", payload?.images);
      case "answered":
        return write("answered", output);
      case "message":
        return write("message", output);
      case "summarizing":
        return write("note", "Shortening the earlier context", "running");
      case "summarized":
        return write("note", `Shortened the earlier context${/ to \d+%/.exec(output)?.[0] ?? ""}`);
      default:
        if (output) write("note", output);
    }
  });

  const quiet = /^(?:silent|asks)$/.test(steps.at(-1)?.step ?? "") ? steps.at(-1) : undefined;
  if (now?.running) addLive(at, items, steps.at(quiet ? -2 : -1), thought, since, now, quiet);
  return { items, above };
}

/** Names count from the row that was read first. So none goes to another row, whatever comes in above it. */
function nameItems(section: string, { items, above }: ReturnType<typeof readItems>): ThreadItem[] {
  let n = -above;
  return items.map((item) => ({ ...item, key: `${section}.${item.kind === "plan" ? "plan" : n++}` }));
}

/** Makes sure a run always ends in one row that says what happens now, also while the model sends nothing. */
function addLive(at: Builder, items: Unnamed[], last: AgentStep | undefined, thought: string, since: number | undefined, { pending, kind }: Now, quiet?: AgentStep) {
  const streaming = last?.step === "streaming" ? last : undefined;
  const draft = streaming && !streaming.payload?.plainText ? readDraft(streaming.output) : null;
  const running = items.filter((item): item is Unnamed<StepRow> => item.kind === "step" && item.state === "running");
  const said = items.at(-1)?.kind === "ending" || (items.at(-1)?.kind === "answer" && streaming);

  if (quiet?.step === "asks") {
    items.push(ownRow("waiting", { kind: "say", subject: quiet.output }, thought, quiet.payload?.isLate ? { isStuck: true } : { result: "Waiting for you" }, at.cwd));
  } else if (pending && running.length) {
    const row = running.find((r) => pending.includes(r.deed.subject)) ?? running.at(-1)!;
    items[items.indexOf(row)] = stepRow(at, row.source!, "waiting", row.thought);
  } else if (pending) {
    const deed = askedFor(pending, kind);
    const source = { step: "executing", output: deed.subject, payload: draftPayload(streaming?.output ?? "") };
    read.set(source, { deed, changes: deed.kind === "edit" ? readDiff(source) : undefined });
    items.push(stepRow(at, source, "waiting", thought));
  } else if (!running.length && (!said || quiet)) {
    const writing = !!draft && (draft.deed?.kind !== "run" || draft.tool === "run_in_terminal");
    const long = !writing && !!draft && draft.text.length > LONG_COMMAND;
    const headline = headlineOf(thought);
    const thinking = headline ? { ...THINKING, subject: headline } : THINKING;
    const deed = quiet ? { ...THINKING, subject: quiet.output } : long ? { ...THINKING, subject: "Writing a command" } : (writing && draft.deed) || thinking;
    const tail = writing || long ? draft!.text : "";
    items.push(ownRow("running", deed, thought, { thinks: deed === thinking, tail, since: quiet?.payload?.since ?? since }, at.cwd));
  }
}

function keep<T extends object>(before: T | undefined, next: T): T {
  if (!before) return next;
  const keys = Object.keys(next) as (keyof T)[];
  return keys.length === Object.keys(before).length && keys.every((k) => before[k] === next[k]) ? before : next;
}

export const countSteps = (items: ThreadItem[]) =>
  items.filter((item) => item.kind === "step" && !item.thinks && !/^(?:following|beside)$/.test(item.source?.step ?? "")).length;

/** What is left of a request whose steps are folded. An agent that goes on by itself says something at the end of every turn, and the last words count. */
export function inShort(items: ThreadItem[]): ThreadItem[] {
  const answer = items.map(({ kind }) => kind).lastIndexOf("answer");
  return items.filter(({ kind }, i) => i === answer || kind === "ending");
}

const partsOf = (steps: AgentStep[], running: boolean) => {
  const parts = split(steps);
  return !parts.length && running ? [[]] : parts;
};

export const countSections = (steps: AgentStep[], running: boolean) => partsOf(steps, running).length;

/**
 * Turns the agent's steps into what a person reads: one section per request, starting with request `from`.
 * Give it the previous result and everything that did not change stays the same object.
 */
export function readThread(steps: AgentStep[], now: Now, previous: Section[] = [], from = 0): Section[] {
  const parts = partsOf(steps, now.running);
  const known = new Map(previous.map((section) => [section.key, section]));
  const wasLatest = previous.at(-1);
  return parts.slice(from).map((source, n): Section => {
    const i = from + n;
    const head = source[0]?.step === "separator" ? source[0] : undefined;
    const key = head?.payload?.id ?? String(i - (now.added ?? 0));
    const before = known.get(key);
    const latest = i === parts.length - 1;
    const running = latest && now.running;
    const cwd = head?.payload?.cwd ?? now.cwd;
    const same = before && !running && !before.running && before.cwd === cwd && before.source.length === source.length;
    if (same && latest === (before === wasLatest) && source.every((s, n) => s === before.source[n])) return before;

    const at = { latest, typed: !head && !!source[0] && isTyped(source[0]), cwd };
    const items = nameItems(key, readItems(at, head ? source.slice(1) : source, running ? now : null, head?.payload?.startedAt, head?.payload?.lead))
      .map((item, n) => keep(before?.items[n], item));
    return {
      key,
      ...readRequest(head),
      isCut: !!head?.payload?.isCut,
      running,
      items,
      steps: countSteps(items),
      source,
      cwd,
      request: head?.payload?.request,
    };
  });
}

/** Reads a conversation each time it has changed. What stays as it was keeps its object, and is not drawn again. */
export function keepReading() {
  let before: Section[] = [];
  return (steps: AgentStep[], now: Now, from = 0) => (before = readThread(steps, now, before, from));
}

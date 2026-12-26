import type { Holds, PictureSize, Said } from "../../../shared/transcript.cjs";
import { applyCliEvent } from "../../services/ai/cliAgent/thread";
import { picturesAt } from "../../services/conversationPictures";
import type { AgentStep, AgentTodo, AttachedImage } from "../../types";

const NOTES = {
  stopped: { step: "stopped", output: "Stopped" },
  shortened: { step: "system", output: "Shortened the earlier context" },
  wakes: { step: "system", output: "Went on when something in the background had ended" },
} satisfies Record<string, AgentStep>;

/** Steps that only the agent itself has a use for. */
const QUIET = new Set(["ToolSearch", "TaskList", "TaskGet", "EnterPlanMode"]);

type Input = Record<string, unknown>;
type Uses = NonNullable<Said["uses"]>;
type Got = NonNullable<Said["got"]>[number];

const textOf = (value: unknown) => (typeof value === "string" ? value.trim() : "");
/** Both agents put `[Image #1]` or the like where a picture was pasted. */
const withoutPlaces = (text: string) => text.replace(/\[Image(?: #\d+)?\]\s*/g, "").trim();
/** What somebody has sent. Pictures alone are named. */
const readWords = ({ text, pictures: { length } }: NonNullable<Said["asks"]>) => (length ? withoutPlaces(text) || (length > 1 ? `${length} pictures` : "A picture") : text);
const baseOf = (path: string) => path.split(/[\\/]/).at(-1)!;
/** A command that somebody ran themselves. */
const isRun = ({ step, payload }: AgentStep) => step === "executed" && !payload;
const isSpoken = ({ step }: AgentStep) => step === "separator" || step === "message" || step === "done";
/** With these a turn is over, and nothing is done until somebody says something. */
export const isOver = (steps: AgentStep[]) => ["done", "stopped", "error"].includes(steps.at(-1)?.step ?? "done");
const todosIn = ({ todos }: Input) => (Array.isArray(todos) ? (todos as AgentTodo[]).filter((todo) => typeof todo?.content === "string") : []);
const questionsIn = ({ questions }: Input) => (Array.isArray(questions) ? (questions as Input[]).map(({ question }) => textOf(question)).filter(Boolean) : []);

/** `"Which one?"="The first", "And then?"="Nothing"`. The questions are known, and either can have quotes of its own. */
function answersTo(questions: string[], text: string): string[] {
  const starts = questions.map((question) => text.indexOf(`"${question}"="`));
  return questions.flatMap((question, i) => {
    if (starts[i] < 0) return [];
    const from = starts[i] + question.length + 4;
    const next = starts.slice(i + 1).find((at) => at > from);
    const to = next === undefined ? text.lastIndexOf('". ') : text.lastIndexOf('"', next - 1);
    return [text.slice(from, to > from ? to : undefined).trim()];
  });
}

/** A request that stands further up than anybody has read. It keeps this name when it is found, and so do its rows. */
interface Cut {
  id: string;
  /** So many of its steps came in above the ones that were read first. */
  lead: number;
}

/** What somebody has sent from here, until the agent has written it down. */
interface Sent {
  id: string;
  text: string;
  images: AttachedImage[];
  at: number;
}
/** An agent breaks its lines anew, and nobody sends the same long beginning twice. */
const inShort = (text: string) => text.replace(/\s+/g, " ").trim().slice(0, 200);
/** These are for the program itself, which writes down something else, or nothing. */
const IS_COMMAND = /^\s*[/!$#]/;
/** What stands below it meanwhile. */
export const SENDING: AgentStep = { step: "silent", output: "Sending" };
/** An agent that is free takes what it gets at once. */
export const TAKES_MS = 10_000;

/** What an agent in the terminal and somebody have said, as the steps of a conversation with Tron's own agent. */
export class TheirThread {
  /** All of it, and at the end what is on its way. */
  steps: AgentStep[] = [];
  #sent: Sent[] = [];
  #times = 0;
  /** Since when it has nothing to do. */
  #freeAt = 0;
  /** How full its context is, and how much of its plan is used. */
  holds?: Holds;
  #said: Said[] = [];
  /** Everything before the last request, and what followed that one. */
  #before: AgentStep[] = [];
  #run: AgentStep[] = [];
  /** How many steps there were once a line had been added. */
  #after = new Map<string, number>();
  /** What was begun and has no result yet. */
  #open = new Map<string, Uses>();
  #tasks = new Map<string, AgentTodo>();
  #turn: string | undefined;
  /** The request of the first steps, as long as it is not there, and what is known of its words. It can also stand in another file. */
  #cut: Cut = { id: "cut-0", lead: 0 };
  #was = "";
  /** What stands in its place. */
  #standIn: AgentStep | null = null;
  #found = new Map<string, Cut>();
  #pieces = 0;
  /** The conversation that this is. */
  #key: string;
  /** Always the same objects, for what has been loaded of a picture stays with it. */
  #pictures = new Map<string, AttachedImage[]>();

  constructor(said: Said[] = [], key = "") {
    this.#key = key;
    this.add(said);
  }

  add(said: Said[]) {
    this.#said.push(...said);
    for (const one of said) {
      if (one.holds) {
        this.holds = { ...this.holds, ...one.holds };
        continue;
      }
      if (one.was) {
        if (!this.#before.length && this.#run[0]?.step !== "separator") this.#was ||= withoutPlaces(one.was) || one.was;
        continue;
      }
      if (one.back) this.#goBack(one.back);
      else if (one.asks && !(one.turn && one.turn === this.#turn)) this.#ask(one);
      else this.#run = this.#with(one);
      this.#after.set(one.id, this.#before.length + this.#run.length);
      // The context can be shortened at the beginning of a turn, before its request.
      if (one.turn && one.note !== "shortened") this.#turn = one.turn;
    }
    const steps = [...this.#before, ...this.#run];
    const isCut = steps.length > 0 && steps[0].step !== "separator" && !isRun(steps[0]);
    if (!isCut) this.#standIn = null;
    else if (this.#standIn?.output !== this.#was) this.#standIn = { step: "separator", output: this.#was, payload: { ...this.#cut, isCut } };
    this.#kept = this.#standIn ? [this.#standIn, ...steps] : steps;
    return this.look();
  }
  #kept: AgentStep[] = [];

  /** Somebody has sent this from here. False for what the agent will not write down like that. */
  sends(text: string, images: AttachedImage[] = []) {
    if (IS_COMMAND.test(text) || !(text.trim() || images.length)) return false;
    this.#sent.push({ id: `sent-${++this.#times}`, text: text.trim(), images, at: Date.now() });
    this.look();
    return true;
  }
  get isSending() {
    return this.#sent.length > 0;
  }
  /** Whoever comes back to the conversation has seen in the terminal what became of it. */
  forgetLate() {
    this.#sent = this.#sent.filter(({ at }) => Date.now() - at < TAKES_MS);
    this.look();
  }

  /** What is on its way begins a turn of its own, or waits for the end of the one that goes on. */
  look() {
    const isFree = isOver(this.#kept);
    const now = Date.now();
    this.#freeAt = isFree ? this.#freeAt || now : 0;
    const steps = this.#sent.flatMap(({ id, text, images, at }, i): AgentStep[] => {
      const output = text || (images.length > 1 ? `${images.length} pictures` : "A picture");
      if (i || !isFree) return [{ step: "steered", output, payload: { images, isWaiting: true } }];
      const isLate = now - Math.max(at, this.#freeAt) >= TAKES_MS;
      return [{ step: "separator", output, payload: { startedAt: at, id, images } }, isLate ? { step: "asks", output: "Not picked up yet", payload: { isLate } } : SENDING];
    });
    return (this.steps = steps.length ? [...this.#kept, ...steps] : this.#kept);
  }

  /** The agent takes one after the other, so those before it are not coming any more. */
  #take(words: NonNullable<Said["asks"]>) {
    const text = inShort(readWords(words));
    const at = this.#sent.findIndex((sent) => (sent.text ? inShort(sent.text) === text : sent.images.length === words.pictures.length));
    return at < 0 ? undefined : this.#sent.splice(0, at + 1).at(-1);
  }

  /** Takes in what was said before everything else. */
  addEarlier(said: Said[]) {
    const later = this.#said;
    const sent = this.#sent;
    const cut = this.#standIn && this.#cut;
    this.#sent = [];
    this.#said = [];
    this.#before = [];
    this.#run = [];
    for (const known of [this.#after, this.#open, this.#tasks]) known.clear();
    this.#turn = undefined;
    this.#cut = { id: `cut-${++this.#pieces}`, lead: 0 };
    this.#was = "";
    this.#standIn = null;
    this.add(said);
    if (cut) this.#goOn(cut);
    this.#standIn = null;
    this.add(later);
    this.#sent = sent;
    return this.look();
  }

  /** The steps that follow now were read before the ones that are there. */
  #goOn({ id, lead }: Cut) {
    const [head, ...rest] = this.#run;
    if (head?.step !== "separator") {
      this.#cut = { id, lead: lead + this.#run.length };
      return;
    }
    const now = { id, lead: lead + rest.length };
    this.#found.set(head.payload.id, now);
    this.#run = [{ ...head, payload: { ...head.payload, ...now } }, ...rest];
  }

  /** So many requests were taken back, with everything that followed them. */
  #goBack(count: number) {
    const steps = [...this.#before, ...this.#run];
    const asked = steps.flatMap(({ step }, at) => (step === "separator" ? [at] : []));
    this.#before = steps.slice(0, asked.at(-count) ?? 0);
    this.#run = [];
  }

  /** Those of one line, or only some of them. Nothing without its place in the file. */
  #picturesOf(place: number | undefined, sizes: PictureSize[] = [], from = 0, name?: string): { images?: AttachedImage[] } {
    if (place === undefined || !sizes.length) return {};
    const at = `${place}/${from}`;
    if (!this.#pictures.has(at)) this.#pictures.set(at, picturesAt(this.#key, place, from, sizes, name));
    return { images: this.#pictures.get(at) };
  }

  #ask({ id, after, at, asks, place }: Said) {
    const steps = [...this.#before, ...this.#run];
    const sent = this.#take(asks!);
    if (sent) this.#found.set(id, { id: sent.id, lead: 0 });
    // Nobody has to load what was sent from here.
    if (sent?.images.length) this.#pictures.set(`${place}/0`, sent.images);
    // Somebody went back and asked something else there. What came after that does not count any more.
    const from = after === null ? undefined : this.#after.get(after);
    this.#before = from !== undefined && steps.slice(from).some(isSpoken) ? steps.slice(0, from) : steps;
    this.#run = [{ step: "separator", output: readWords(asks!), payload: { startedAt: at, id, ...this.#found.get(id), ...this.#picturesOf(place, asks!.pictures) } }];
    if (asks!.isPlanned) this.#run.push({ step: "system", output: "Begun on schedule" });
  }

  #with({ at, place, asks, adds = asks, says, ends, thinks, fails, uses, got, ran, note }: Said): AgentStep[] {
    const run = this.#run;
    if (adds) {
      this.#take(adds);
      return [...run, { step: "steered", output: readWords(adds), payload: this.#picturesOf(place, adds.pictures) }];
    }
    if (says !== undefined) {
      const spoken = applyCliEvent(run, { type: "text", text: says });
      return ends ? [...spoken.slice(0, -1), { ...spoken.at(-1)!, step: "done", payload: { finishedAt: at } }] : spoken;
    }
    if (thinks) return applyCliEvent(run, { type: "thought", text: thinks });
    if (uses) return this.#begin(uses, at);
    if (got) {
      let from = 0;
      return got.reduce((now, one) => {
        const next = this.#end(now, one, at, place, from);
        from += one.pictures?.length ?? 0;
        return next;
      }, run);
    }
    if (ran?.command) return [...run, { step: "executed", output: `${ran.command}\n---\n${ran.output}` }];
    // The output of the command before.
    if (ran) return run.at(-1)?.step === "executed" ? [...run.slice(0, -1), { ...run.at(-1)!, output: run.at(-1)!.output + ran.output }] : run;
    if (fails) return [...run, { step: "error", output: fails, payload: { isTheirs: true } }];
    // Its last words are the answer.
    if (note === "over") return run.at(-1)?.step === "message" ? [...run.slice(0, -1), { ...run.at(-1)!, step: "done", payload: { finishedAt: at } }] : run;
    return note ? [...run, NOTES[note]] : run;
  }

  #begin(uses: Uses, at: number): AgentStep[] {
    const { id, name, input } = uses;
    const run = this.#run;
    if (QUIET.has(name)) return run;
    this.#open.set(id, uses);
    if (name === "TodoWrite") return applyCliEvent(run, { type: "todos", todos: todosIn(input) });
    if (name === "TaskCreate") return run;
    if (name === "TaskUpdate") return this.#update(run, input);
    const says = name === "AskUserQuestion" ? questionsIn(input).join("\n\n") : name === "ExitPlanMode" ? textOf(input.plan) : "";
    if (says) return applyCliEvent(run, { type: "text", text: says });
    const begun = applyCliEvent(run, { type: "tool_start", id, name, input });
    const step = begun.at(-1)!;
    return [...begun.slice(0, -1), { ...step, payload: { ...step.payload, startedAt: at } }];
  }

  #end(run: AgentStep[], { id, text, pictures, failed, refused }: Got, at: number, place: number | undefined, from: number): AgentStep[] {
    const uses = this.#open.get(id);
    this.#open.delete(id);
    if (uses?.name === "TaskCreate") {
      const task = /#(\d+)/.exec(text)?.[1];
      if (task) this.#tasks.set(task, { content: textOf(uses.input.subject), status: "pending" });
      return this.#listed(run);
    }
    if (uses?.name === "AskUserQuestion") {
      const answers = refused || failed ? [] : answersTo(questionsIn(uses.input), text);
      return answers.length ? [...run, { step: "answered", output: answers.join("\n") }] : run;
    }
    const ended = applyCliEvent(run, { type: "tool_end", id, output: refused ? "User denied" : text, isError: !!(failed || refused) });
    const more = this.#picturesOf(place, pictures, from, baseOf(textOf(uses?.input.file_path)) || undefined);
    return ended.map((step, i) => (step === run[i] ? step : { ...step, payload: { ...step.payload, finishedAt: at, ...more } }));
  }

  #update(run: AgentStep[], { taskId, status, subject }: Input) {
    const task = this.#tasks.get(textOf(taskId));
    if (!task) return run;
    if (status === "deleted") this.#tasks.delete(textOf(taskId));
    else this.#tasks.set(textOf(taskId), { content: textOf(subject) || task.content, status: status ? (status as AgentTodo["status"]) : task.status });
    return this.#listed(run);
  }

  #listed = (run: AgentStep[]) => applyCliEvent(run, { type: "todos", todos: [...this.#tasks.values()] });
}

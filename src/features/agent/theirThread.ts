import type { Said } from "../../../shared/transcript.cjs";
import { applyCliEvent } from "../../services/ai/cliAgent/thread";
import type { AgentStep, AgentTodo } from "../../types";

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
const PLACE = /\[Image(?: #\d+)?\]\s*/g;
const sayPictures = (count: number) => (count > 1 ? `${count} pictures` : "a picture");
/** What somebody has sent, and what went along. */
function readWords({ text, pictures }: NonNullable<Said["asks"]>) {
  const words = pictures ? text.replace(PLACE, "").trim() : text;
  return words ? { words, along: pictures ? `With ${sayPictures(pictures)}` : "" } : { words: pictures > 1 ? sayPictures(pictures) : "A picture", along: "" };
}
const isSpoken = ({ step }: AgentStep) => step === "separator" || step === "message" || step === "done";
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

/** What an agent in the terminal and somebody have said, as the steps of a conversation with Tron's own agent. */
export class TheirThread {
  steps: AgentStep[] = [];
  /** Everything before the last request, and what followed that one. */
  #before: AgentStep[] = [];
  #run: AgentStep[] = [];
  /** How many steps there were once a line had been added. */
  #after = new Map<string, number>();
  /** What was begun and has no result yet. */
  #open = new Map<string, Uses>();
  #tasks = new Map<string, AgentTodo>();
  #turn: string | undefined;

  constructor(said: Said[] = []) {
    this.add(said);
  }

  add(said: Said[]) {
    for (const one of said) {
      if (one.back) this.#goBack(one.back);
      else if (one.asks && !(one.turn && one.turn === this.#turn)) this.#ask(one);
      else this.#run = this.#with(one);
      this.#after.set(one.id, this.#before.length + this.#run.length);
    }
    this.steps = [...this.#before, ...this.#run];
    return this.steps;
  }

  /** So many requests were taken back, with everything that followed them. */
  #goBack(count: number) {
    const steps = [...this.#before, ...this.#run];
    const asked = steps.flatMap(({ step }, at) => (step === "separator" ? [at] : []));
    this.#before = steps.slice(0, asked.at(-count) ?? 0);
    this.#run = [];
  }

  #ask({ id, after, at, asks, turn }: Said) {
    this.#turn = turn;
    const steps = [...this.#before, ...this.#run];
    // Somebody went back and asked something else there. What came after that does not count any more.
    const from = after === null ? undefined : this.#after.get(after);
    this.#before = from !== undefined && steps.slice(from).some(isSpoken) ? steps.slice(0, from) : steps;
    const { words, along } = readWords(asks!);
    this.#run = [{ step: "separator", output: words, payload: { startedAt: at, id } }, ...(along ? [{ step: "system", output: along }] : [])];
  }

  #with({ at, asks, adds = asks, says, ends, thinks, fails, uses, got, ran, note }: Said): AgentStep[] {
    const run = this.#run;
    if (adds) return [...run, { step: "steered", output: readWords(adds).words }];
    if (says !== undefined) {
      const spoken = applyCliEvent(run, { type: "text", text: says });
      return ends ? [...spoken.slice(0, -1), { ...spoken.at(-1)!, step: "done", payload: { finishedAt: at } }] : spoken;
    }
    if (thinks) return applyCliEvent(run, { type: "thought", text: thinks });
    if (uses) return this.#begin(uses, at);
    if (got) return got.reduce((now, one) => this.#end(now, one, at), run);
    if (ran?.command) return [...run, { step: "executed", output: `${ran.command}\n---\n${ran.output}` }];
    // The output of the command before.
    if (ran) return run.at(-1)?.step === "executed" ? [...run.slice(0, -1), { ...run.at(-1)!, output: run.at(-1)!.output + ran.output }] : run;
    if (fails) return [...run, { step: "error", output: fails }];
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

  #end(run: AgentStep[], { id, text, failed, refused }: Got, at: number): AgentStep[] {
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
    return ended.map((step, i) => (step === run[i] ? step : { ...step, payload: { ...step.payload, finishedAt: at } }));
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

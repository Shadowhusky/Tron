import type { AgentStep } from "../../types";
import { stripAnsi } from "../../utils/contextCleaner";
import { isCommand, SPLIT, type Deed } from "./stepText";

export interface DiffLine {
  sign: "+" | "-" | " ";
  text: string;
}

export interface FoundPage {
  title: string;
  url: string;
  snippet?: string;
}

/** What opens under a step. */
export type StepOutput =
  | { kind: "text"; command: string; text: string }
  | { kind: "diff"; lines: DiffLine[] }
  | { kind: "pages"; pages: FoundPage[] };

const NOTHING = /^\((?:Command executed successfully with no output|awaiting output|no output(?: yet)?|No output)\)$/;
const SPINNER = /[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏⣾⣽⣻⢿⡿⣟⣯⣷]/g;
const CONTEXT = 2;
const DIFF_CELLS = 400_000;

/** Terminal output as it ended up on screen, without what only moved on it. */
export function cleanOutput(text: string): string {
  return stripAnsi(text)
    .split("\n")
    .map((line) => line.replace(SPINNER, "").trimEnd())
    .join("\n")
    .replace(/^\s*Exit code:? \d+:?[ \t]*\n?/i, "")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/^\n+|\s+$/g, "");
}

function longestCommon(a: string[], b: string[]): Uint32Array[] {
  const table = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      table[i][j] = a[i] === b[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
    }
  }
  return table;
}

/** The lines that changed, with a little of what surrounds them and without shared indentation. */
export function diffLines(before: string, after: string): DiffLine[] {
  const a = before ? before.split("\n") : [];
  const b = after ? after.split("\n") : [];
  const lines: DiffLine[] = [];
  if (a.length * b.length > DIFF_CELLS) {
    lines.push(...a.map((text) => ({ sign: "-" as const, text })), ...b.map((text) => ({ sign: "+" as const, text })));
  } else {
    const common = longestCommon(a, b);
    let i = 0;
    let j = 0;
    while (i < a.length || j < b.length) {
      if (i < a.length && j < b.length && a[i] === b[j]) {
        lines.push({ sign: " ", text: a[i++] });
        j++;
      } else if (i < a.length && (j >= b.length || common[i + 1][j] >= common[i][j + 1])) {
        lines.push({ sign: "-", text: a[i++] });
      } else {
        lines.push({ sign: "+", text: b[j++] });
      }
    }
  }
  const changed = lines.flatMap((l, at) => (l.sign === " " ? [] : [at]));
  if (!changed.length) return [];
  const shown = lines.slice(Math.max(0, changed[0] - CONTEXT), changed.at(-1)! + CONTEXT + 1);
  const empty = (l?: DiffLine) => l?.sign === " " && !l.text.trim();
  while (empty(shown[0])) shown.shift();
  while (empty(shown.at(-1))) shown.pop();
  const indents = shown.filter((l) => l.text.trim()).map((l) => /^[ \t]*/.exec(l.text)![0].length);
  const shared = Math.min(...indents);
  return shown.map((l) => ({ ...l, text: l.text.slice(shared) }));
}

/** The change an edit made, when the step still knows both sides of it. */
export function readDiff({ output, payload }: AgentStep): DiffLine[] | undefined {
  if (typeof payload?.search === "string" && typeof payload.replace === "string") {
    return diffLines(payload.search, payload.replace);
  }
  const sides = /\n---\n--- search\n([\s\S]*?)\n\+\+\+ replace\n([\s\S]*?)(?:\n\.\.\. \(truncated\))?$/.exec(output);
  return sides ? diffLines(sides[1], sides[2]) : undefined;
}

export function countChanges(lines: DiffLine[]): string {
  const count = (sign: DiffLine["sign"]) => lines.filter((l) => l.sign === sign).length;
  return [count("+") && `+${count("+")}`, count("-") && `−${count("-")}`].filter(Boolean).join(" ");
}

const after = (output: string) => {
  const at = output.indexOf(SPLIT);
  return at < 0 ? "" : output.slice(at + SPLIT.length);
};

/** Cheap enough to ask for every row, unlike readOutput. */
export function hasOutput({ output, payload }: AgentStep, deed: Deed, shortened: boolean): boolean {
  if (payload?.searchResults?.length || payload?.images || deed.detail) return true;
  if (isCommand(deed) && shortened) return true;
  if (deed.kind === "write" && payload?.content) return true;
  if (deed.kind === "edit" && typeof payload?.replace === "string" && deed.outcome !== "failed") return true;
  const rest = after(output).trim();
  return !!rest && !NOTHING.test(rest) && deed.outcome !== "declined" && deed.kind !== "find";
}

export function readOutput(step: AgentStep, deed: Deed, shortened: boolean): StepOutput {
  const { output, payload } = step;
  if (payload?.searchResults?.length) return { kind: "pages", pages: payload.searchResults };
  const lines = deed.kind === "edit" ? readDiff(step) : undefined;
  if (lines?.length) return { kind: "diff", lines };
  if (deed.kind === "write" && typeof payload?.content === "string") return { kind: "text", command: "", text: payload.content };
  const rest = deed.detail ?? after(output);
  const text = NOTHING.test(rest.trim()) ? "" : cleanOutput(rest);
  return {
    kind: "text",
    command: isCommand(deed) && shortened ? deed.subject : "",
    text: deed.kind === "list" ? text.replace(/^\[DIR\]\s*(.*)$/gm, "$1/").replace(/^\[FILE\]\s*/gm, "") : text,
  };
}

/** The same text a person sees, for the clipboard. */
export function copyText(output: StepOutput): string {
  if (output.kind === "diff") return output.lines.map((l) => `${l.sign} ${l.text}`).join("\n");
  if (output.kind === "pages") return output.pages.map((p) => `${p.title}\n${p.url}`).join("\n\n");
  return output.text || output.command;
}

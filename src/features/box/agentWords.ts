import type { AgentCommand } from "../../../shared/agentCommands.cjs";
import type { Suggestion } from "./suggest";

/** What is being typed at the caret that the agent knows by its name: a command or a skill, or a file. */
export interface Asked {
  kind: "command" | "file";
  /** What there is of it, a command with its sign. */
  wanted: string;
  from: number;
  to: number;
}

/** A command stands at the beginning. Skills of Codex and files can stand anywhere. */
export function askedFor(text: string, caret: number): Asked | null {
  const before = text.slice(0, caret);
  const [, command] = /^\s*([/$]\S*)$/.exec(before) ?? /\s(\$[\w:-]*)$/.exec(before) ?? [];
  if (command) return { kind: "command", wanted: command, from: caret - command.length, to: caret };
  const [, file] = /(?:^|\s)@([^\s@]*)$/.exec(before) ?? [];
  return file === undefined ? null : { kind: "file", wanted: file, from: caret - file.length - 1, to: caret };
}

const nameOf = ({ name }: AgentCommand) => name.slice(1).toLowerCase();

/** How well a command fits, the smaller the better, or null. What it does counts as well: `/bug` leads to the one that looks for bugs. */
function rank(command: AgentCommand, wanted: string): number | null {
  const [sign, letters] = [wanted[0], wanted.slice(1).toLowerCase()];
  if (sign === "$" && command.name[0] !== "$") return null;
  const name = nameOf(command);
  if (name.startsWith(letters)) return 0;
  if (name.split(/[:_\-/.]/).some((part) => part.startsWith(letters))) return 1;
  if (name.includes(letters)) return 2;
  return letters.length > 2 && ` ${command.about.toLowerCase()}`.includes(` ${letters}`) ? 3 : null;
}

const MOST = 60;

/** Puts one in the place of what has been typed of it, and a space behind it. */
function inPlace(text: string, { from, to }: Asked, put: string): Pick<Suggestion, "line" | "caret"> {
  const rest = text.slice(to).replace(/^ /, "");
  return { line: `${text.slice(0, from)}${put} ${rest}`, caret: from + put.length + 1 };
}

/** The commands that fit, those that somebody has used last in front. */
export function commandsFor(text: string, asked: Asked, commands: AgentCommand[], used: string[] = []): Suggestion[] {
  const usedAt = (name: string) => {
    const at = used.indexOf(name);
    return at < 0 ? used.length : at;
  };
  return commands
    .flatMap((command, i) => {
      const fits = rank(command, asked.wanted);
      return fits === null ? [] : [{ command, order: [fits, usedAt(command.name), i] }];
    })
    .sort((a, b) => a.order[0] - b.order[0] || a.order[1] - b.order[1] || a.order[2] - b.order[2])
    .slice(0, MOST)
    .map(({ command: { name, hint, about } }) => ({ ...inPlace(text, asked, name), kind: "command", shown: name, hint, note: about }));
}

/** A path with blanks in it would end too early, so it goes in quotes and without the `sign`. */
export const filesFor = (text: string, asked: Asked, files: string[], sign: "@" | "" = "@"): Suggestion[] =>
  files.map((file) => {
    const at = file.lastIndexOf("/", file.length - 2) + 1;
    return { ...inPlace(text, asked, /\s/.test(file) ? `"${file}"` : sign + file), kind: "file", shown: file.slice(at), note: file.slice(0, at) };
  });

/** Whether its answer stands in the terminal and nowhere in the words of the agent, as with everything that the agent does by itself and does not know. */
export const isAnsweredOnScreen = (name: string, commands: AgentCommand[]) =>
  name.startsWith("/") && !commands.some((one) => one.name === name && !one.onScreen);

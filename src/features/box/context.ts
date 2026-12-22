import type { AgentStep } from "../../types";
import { stripAnsi } from "../../utils/contextCleaner";
import { classifyTerminalOutput, detectTuiProgram } from "../../utils/terminalState";

const LABELS: Record<string, string> = {
  separator: "\n[User]",
  done: "[Agent]",
  success: "[Agent]",
  executed: "[Executed]",
  failed: "[Error]",
  error: "[Error]",
};

/** The conversation in short, as the model gets it. */
export const describeThread = (thread: AgentStep[]) =>
  thread
    .flatMap(({ step, output }) => (LABELS[step] ? [`${LABELS[step]} ${(output || "").slice(0, 500)}`] : []))
    .join("\n");

const lastLines = (text: string, n: number) => text.split("\n").slice(-n).join("\n");

/** The marks of the shell say whether it waits at its prompt. Without any, the last lines have to do. */
function isIdle(history: string, text: string) {
  const prompt = history.lastIndexOf("\x1b]1337;TronPrompt\x07");
  if (prompt > history.lastIndexOf("\x1b]1337;TronBlockStart;")) return true;
  return classifyTerminalOutput(lastLines(text, 5)) === "idle";
}

export interface TerminalText {
  text: string;
  /** A program that draws the whole screen. Its output says nothing once it has been redrawn. */
  program: string | null;
  idle: boolean;
}

export function readTerminal(history: string): TerminalText {
  const text = stripAnsi(history);
  const program = detectTuiProgram(lastLines(text, 30));
  return {
    text: program ? `[TUI program "${program}" is running — terminal output capped]\n${lastLines(text, 20)}` : text,
    program,
    idle: isIdle(history, text),
  };
}

/** Everything the model is told about a session: the folder, the terminal and the conversation, or their summary and what came after. */
export function composeContext(cwd: string, terminal: string, thread: string, summary?: string) {
  if (!summary) return `[cwd: ${cwd}]\n${terminal}${thread ? `\n\n--- Agent Activity ---\n${thread}` : ""}`;
  const since = terminal.trim();
  return since ? `${summary}\n\n--- New Output Since Summary ---\n${since}` : summary;
}

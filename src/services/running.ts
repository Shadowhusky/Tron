import { titleActivity } from "../utils/agentStatusDisplay";
import { extractFilename } from "../utils/platform";
import { getBlocks } from "./blocks";
import { readAgentTitle } from "./terminalBuffer";

/** Shells, and programs that go on without their window. */
const QUIET = /^-?(zsh|bash|fish|sh|dash|ksh|csh|tcsh|nu|elvish|xonsh|pwsh|powershell|cmd|tmux|screen|zellij)(\.exe)?$/i;
const AGENT = /^(claude|codex|aider|gemini|opencode|cursor-agent)$/;
/** Another computer may be slow to answer, and closing should not be. */
const PATIENCE_MS = 400;

const wait = (ms: number) => new Promise<null>((resolve) => setTimeout(resolve, ms, null));
const foreground = (sessionId: string) =>
  Promise.race([Promise.resolve(window.electron?.ipcRenderer?.invoke("terminal.foreground", sessionId)).catch(() => null), wait(PATIENCE_MS)]) as Promise<string | null>;

/** What would end with this terminal, if anything. An agent that waits for its next task does not count. */
export async function runningProgram(sessionId: string): Promise<string | null> {
  const name = await foreground(sessionId);
  // The shell has the terminal although a command is open: it may be about to say that it is done.
  if (name && QUIET.test(name) && getBlocks(sessionId).at(-1)?.open) await wait(150);

  const last = getBlocks(sessionId).at(-1);
  const program = (last?.open && last.command.trim()) || name;
  if (!program) return null;
  const [, , quoted, plain] = /^(?:& ?)?(?:(["'])(.*?)\1|(\S+))/.exec(program) ?? [];
  const first = extractFilename(quoted ?? plain ?? "").replace(/\.(?:exe|cmd|bat|ps1)$/i, "");
  if (QUIET.test(first)) return null;
  if (AGENT.test(first) && titleActivity(readAgentTitle(sessionId) ?? "") !== "working") return null;
  return program.length > 40 ? `${program.slice(0, 39)}…` : program;
}

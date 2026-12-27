import { guessAgent, NOTHING, type Guess } from "../features/terminal/agentWatch";
import type { ProgramStatus } from "../features/terminal/programStatus";
import { agentIn, programIn } from "../features/terminal/waiting";
import { detectAgentBrand } from "../utils/externalAgentStatus";
import { appSessions } from "./appSessions";
import { isAtPrompt, runningBlock, runningCommand, shellTells } from "./blocks";
import { readAgentTitle, readProgramStatus, readTitleActivity } from "./programSays";
import { readLastLines, readScreenBuffer } from "./terminalBuffer";

/** What the agent in a terminal does: as it says itself, and otherwise as its title and its screen tell. */
export interface Activity {
  works: boolean;
  /** Somebody has to say yes, or to answer. */
  asks: boolean;
  /** What the agent says itself. */
  said?: Pick<ProgramStatus, "state" | "kind">;
  seconds?: number;
}

const ROWS = 40;
/** What arrives is on the screen a moment later. */
const DRAWN_MS = 1000;
/** Where no shell tells that a program has ended, one that says it works and prints nothing has. */
const SILENT_MS = 60_000;

const printedAt = new Map<string, number>();
const seen = new Map<string, { run: string | null; at: number; guess: Guess }>();

export const notePrinted = (sessionId: string, now = Date.now()) => void printedAt.set(sessionId, now);
const loadedAt = Date.now();
/** For so long nothing has come from there, as far as this page knows. */
export const quietFor = (sessionId: string, now = Date.now()) => now - (printedAt.get(sessionId) ?? loadedAt);

export function forgetActivity(isOpen: (sessionId: string) => boolean) {
  for (const known of [printedAt, seen]) for (const id of known.keys()) if (!isOpen(id)) known.delete(id);
}

export function readActivity(sessionId: string, now = Date.now()): Activity {
  const printed = printedAt.get(sessionId) ?? 0;
  const status = readProgramStatus(sessionId);
  if (status) {
    const { kind } = status;
    const lost = status.state === "working" && !shellTells(sessionId) && now - printed > SILENT_MS;
    const state = lost ? "idle" : status.state;
    return { works: state === "working", asks: state === "blocked", said: { state, kind } };
  }

  if (isAtPrompt(sessionId)) return NOTHING;
  const command = shellTells(sessionId) ? runningCommand(sessionId) : undefined;
  const run = runningBlock(sessionId);
  const last = seen.get(sessionId);
  const before = last?.run === run ? last : undefined;
  // Nothing can have changed, so there is no need to read the screen.
  if (before && !before.guess.works && printed < before.at - DRAWN_MS) return before.guess;
  const { text: rows = "", above } = readLastLines(sessionId, ROWS) ?? {};
  const guess = guessAgent({ command, title: readTitleActivity(sessionId), rows, above, now }, before?.guess);
  seen.set(sessionId, { run, at: now, guess });
  return guess;
}

const NAMES: Record<string, string> = { claude: "Claude Code", "claude-code": "Claude Code", codex: "Codex", aider: "Aider", cursor: "Cursor" };

/** The agent that runs in a terminal now, by its name. */
export function agentThere(sessionId: string): string | null {
  const app = readProgramStatus(sessionId)?.app;
  const command = runningCommand(sessionId);
  if (!app && command && agentIn(command)) return programIn(command);
  const brand = app ?? (readAgentTitle(sessionId) && detectAgentBrand(readScreenBuffer(sessionId, 60) ?? ""));
  return brand ? (NAMES[brand] ?? brand) : null;
}

/** Only these keep a conversation that Tron can read. */
const READABLE = ["Claude Code", "Codex"];
export function agentToRead(sessionId: string) {
  const told = appSessions().find(({ id }) => id === sessionId);
  // On another computer its words are kept there.
  if (told?.machine) return null;
  const there = agentThere(sessionId) ?? told?.agent;
  return READABLE.find((name) => name === there) ?? null;
}

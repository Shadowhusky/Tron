import { STORAGE_KEYS } from "../../constants/storage";
import { subscribeBlocks } from "../../services/blocks";
import { IPC } from "../../constants/ipc";
import { forgetPrograms, loadScannedCommands, rememberMade, rememberProgram } from "../../utils/commandClassifier";
import { LOCAL_MACHINE } from "../../utils/machines";

const FRESH_FOR = 10 * 60_000;
/** The first shell starts undisturbed. */
const LATER = 1000;

let started = false;
let typedInShell: Promise<string[]> | null = null;

/** Looks again for the programs this computer has, for example after the agent installed one. */
export async function rescanPrograms() {
  const names = await window.electron?.ipcRenderer?.scanCommands?.().catch(() => null);
  if (!names?.length) return;
  forgetPrograms();
  loadScannedCommands(names);
  try {
    localStorage.setItem(STORAGE_KEYS.SCANNED_COMMANDS, JSON.stringify(names));
    localStorage.setItem(STORAGE_KEYS.SCANNED_COMMANDS_AT, String(Date.now()));
  } catch { /* full, the next start scans again */ }
}

const asking = new Map<string, Promise<void>>();

/** Finds out whether a computer has a program. The same question is asked once at a time. */
export function lookForProgram(name: string, sessionId: string, machine: string): Promise<void> {
  const key = `${machine}\0${name}`;
  const ipc = window.electron?.ipcRenderer;
  const ask = async () => {
    const exists = await (machine === LOCAL_MACHINE ? ipc?.checkCommand?.(name) : ipc?.invoke(IPC.TERMINAL_CHECK_COMMAND, { command: name, sessionId }));
    if (typeof exists === "boolean") rememberProgram(name, exists, machine);
  };
  if (!asking.has(key)) asking.set(key, ask().catch(() => {}).finally(() => asking.delete(key)));
  return asking.get(key)!;
}

const MADE = /(?:^|[;&|\n]\s*)(?:function\s+([\w.-]+)|([\w.-]+)\s*\(\s*\)|alias\s+(?:-\w+\s+)?([\w.-]+)=)/g;

/** The functions and aliases that a command makes. No shell but the one it runs in knows them. */
export const madeBy = (command: string) => [...command.matchAll(MADE)].map(([, ...names]) => names.find(Boolean)!);

/** Learns the programs this computer has once, so a command is recognised as soon as it is typed. */
export function scanPrograms() {
  if (started) return;
  started = true;
  subscribeBlocks((_, blocks) => madeBy(blocks.at(-1)?.command ?? "").forEach(rememberMade));
  let age = Infinity;
  try {
    const names = localStorage.getItem(STORAGE_KEYS.SCANNED_COMMANDS);
    if (names) {
      loadScannedCommands(JSON.parse(names));
      age = Date.now() - Number(localStorage.getItem(STORAGE_KEYS.SCANNED_COMMANDS_AT));
    }
  } catch { /* unreadable */ }
  if (age > FRESH_FOR) setTimeout(rescanPrograms, LATER);
}

/** What was typed in shells before, newest first. */
export const shellHistory = () =>
  (typedInShell ??= Promise.resolve(window.electron?.ipcRenderer?.getShellHistory?.())
    .then((lines) => lines ?? [])
    .catch(() => {
      typedInShell = null;
      return [];
    }));

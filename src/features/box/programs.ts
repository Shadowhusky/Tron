import { STORAGE_KEYS } from "../../constants/storage";
import { loadScannedCommands } from "../../utils/commandClassifier";
import { forgetPrograms } from "./readAs";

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

/** Learns the programs this computer has once, so a command is recognised as soon as it is typed. */
export function scanPrograms() {
  if (started) return;
  started = true;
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
    .catch(() => []));

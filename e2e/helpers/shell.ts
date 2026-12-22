import { execFileSync } from "node:child_process";
import fs from "node:fs";

/** Tests type into zsh or bash, and into PowerShell on Windows. Both read `$((6*7))` and `sleep 5`. */
export const onWindows = process.platform === "win32";

/** Variables that give whatever a test starts a home of its own. */
export const homeAt = (folder: string) => ({ HOME: folder, ...(onWindows && { USERPROFILE: folder }) });

export const setVariable = (name: string, value: string) => (onWindows ? `$${name}='${value}'` : `${name}=${value}`);

/** Prints a number on each line. */
export const count = (from: number, to: number) => (onWindows ? `${from}..${to}` : `seq ${from} ${to}`);

/** Prints lines like `name_7`, with a pause after each. */
export const stream = (name: string, lines: number, pause = 0) =>
  onWindows
    ? `foreach ($i in 1..${lines}) { "${name}_$i"; ${pause ? `Start-Sleep -Milliseconds ${pause}` : ""} }`
    : `for i in $(seq 1 ${lines}); do echo ${name}_$i; ${pause ? `sleep ${pause / 1000}; ` : ""}done`;

/** On Windows nobody can remove a folder that a program still stands in, and the machine that ran the tests is thrown away. */
export function removeFolder(folder: string) {
  try {
    fs.rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  } catch (error) {
    if (!onWindows) throw error;
  }
}

/** Every program that knows this folder, for a test that waits for one to end. */
export function programsAt(folder: string): string {
  const [program, args] = onWindows
    ? ["powershell.exe", ["-NoProfile", "-Command", "Get-CimInstance Win32_Process | ForEach-Object { \"$($_.ProcessId) $($_.ParentProcessId) $($_.CreationDate) $($_.Name) $($_.CommandLine)\" }"]]
    : ["ps", ["-axo", "pid,ppid,etime,command"]];
  const all = execFileSync(program, args as string[], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 }).split(/\r?\n/);
  const own = new Set(all.filter((line) => line.includes(folder)).map((line) => line.trim().split(/\s+/)[0]));
  return all.filter((line) => line.includes(folder) || own.has(line.trim().split(/\s+/)[1])).join("\n");
}

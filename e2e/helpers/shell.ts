import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

/** Tests type into zsh or bash, and into PowerShell on Windows. Both read `$((6*7))` and `sleep 5`. */
export const onWindows = process.platform === "win32";

/** Windows' own console answers programs itself and keeps pictures. Tron uses a newer one, unless it is told not to. */
export const oldConsole = onWindows && process.env.TRON_CONSOLE === "system";

/** Variables that give whatever a test starts a home of its own. */
export const homeAt = (folder: string) => ({ HOME: folder, ...(onWindows && { USERPROFILE: folder }) });

export const quoted = (path: string) => `'${path.replaceAll("'", onWindows ? "''" : "'\\''")}'`;

export const setVariable = (name: string, value: string) => (onWindows ? `$${name}='${value}'` : `${name}=${value}`);

/** Prints a file of the folder the shell is in, with every control character in it. */
export const print = (file: string) => (onWindows ? `[Console]::WriteLine([IO.File]::ReadAllText("$PWD\\${file}"))` : `cat ${file}; echo`);

/** Shows a text in any language. On Windows the way above knows only the letters of an old code page. */
export const show = (file: string) => (onWindows ? `Get-Content -Encoding utf8 ${file}` : `cat ${file}`);

/** The line that runs a small Node program, which is written to `folder` first. */
export function runsNode(folder: string, code: string) {
  fs.mkdirSync(folder, { recursive: true });
  const file = path.join(folder, `program-${code.length}.cjs`);
  fs.writeFileSync(file, code);
  return `${onWindows ? "& " : ""}"${process.execPath}" "${file}"`;
}

/** A program that takes the screen, the mouse and the arrow keys. It draws once, and after a "w" it hears nothing for a while. */
export const FULL_SCREEN = `
process.stdin.setRawMode(true).on("data", (data) => {
  const keys = String(data);
  if (keys === "q") {
    process.stdout.write("\\x1b[?1000l\\x1b[?1006l\\x1b[?1l\\x1b[?1049l");
    process.exit();
  }
  process.stdout.write("\\x1b[5;1Hheard " + JSON.stringify(keys) + "\\x1b[K");
  if (keys === "w") for (const end = Date.now() + 9000; Date.now() < end; );
});
process.stdout.write("\\x1b[?1049h\\x1b[?1h\\x1b[?1000h\\x1b[?1006h\\x1b[2J\\x1b[HFULL SCREEN");`;

/** The same under a name of its own, since Tron knows some programs by their name. */
export function runsAs(folder: string, name: string, code: string) {
  const line = runsNode(folder, code).replace(/^& /, "");
  const file = path.join(folder, onWindows ? `${name}.cmd` : name);
  fs.writeFileSync(file, onWindows ? `@${line}\r\n` : `#!/bin/sh\nexec ${line}\n`, { mode: 0o755 });
  return `${onWindows ? "& " : ""}"${file}"`;
}

/** Asks the terminal something and prints the answer, which is over at `last`. */
export const asks = (folder: string, question: string, last: string) =>
  runsNode(
    folder,
    `let said = "";
process.stdin.setRawMode(true).on("data", (data) => {
  said += data;
  if (!said.endsWith(${JSON.stringify(last)})) return;
  console.log("answer:" + JSON.stringify(said));
  process.exit();
});
process.stdout.write(${JSON.stringify(question)});`,
  );

/** Prints a number on each line. */
export const count = (from: number, to: number) => (onWindows ? `${from}..${to}` : `seq ${from} ${to}`);

/** Prints lines like `name_7`, with a pause after each. */
export const stream = (name: string, lines: number, pause = 0) =>
  onWindows
    ? `foreach ($i in 1..${lines}) { "${name}_$i"; ${pause ? `Start-Sleep -Milliseconds ${pause}` : ""} }`
    : `for i in $(seq 1 ${lines}); do echo ${name}_$i; ${pause ? `sleep ${pause / 1000}; ` : ""}done`;

/** On Windows nobody can remove a folder that a program still stands in, and the machine that ran the tests is thrown away. */
export function removeFolder(folder: string, tries = 5) {
  try {
    fs.rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  } catch (error) {
    if (onWindows) return;
    // A shell that just ends may still write its history, and a file that comes back is no reason to wait for Node.
    if (!tries) throw error;
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300);
    removeFolder(folder, tries - 1);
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

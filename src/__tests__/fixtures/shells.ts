import fs from "node:fs";
import path from "node:path";
import shellIntegration from "../../../shared/shellIntegration.cjs";

// Shells that are missing here are skipped. TRON_TEST_SHELLS (a PATH-style list of shell binaries) adds others.

export type Kind = Exclude<shellIntegration.Kind, "">;
export const windows = process.platform === "win32";
export const posix = (kind: Kind) => kind !== "pwsh" && kind !== "powershell";

export function onPath(name: string): string[] {
  const names = windows ? [`${name}.exe`] : [name];
  return (process.env.PATH ?? "")
    .split(path.delimiter)
    .flatMap((dir) => names.map((n) => path.join(dir, n)))
    .filter((file) => fs.existsSync(file));
}

export function shellsOf(kind: Kind): string[] {
  const extra = (process.env.TRON_TEST_SHELLS ?? "").split(path.delimiter).filter((s) => s && shellIntegration.shellKind(s) === kind);
  const found = [...extra, ...(kind === "bash" && !windows ? ["/bin/bash"] : []), ...onPath(kind)].filter((s) => fs.existsSync(s));
  const seen = new Set<string>();
  return found.filter((s) => {
    const real = fs.realpathSync(s);
    return !seen.has(real) && seen.add(real);
  });
}

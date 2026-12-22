import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { vi } from "vitest";

// Real repositories take their time when the computer is busy.
vi.setConfig({ testTimeout: 60_000 });
// Each project has a home of its own, and this would lead out of it.
vi.stubEnv("XDG_CONFIG_HOME", undefined);

const { Changes } = createRequire(import.meta.url)("../../../shared/changes.cjs");

/** Windows has no permissions for a script or a folder, and fewer signs that a name may have. */
export const windows = process.platform === "win32";

/** A real folder with a real repository, a home of its own and an engine that looks at it. */
export function project({ files = { "a.txt": "one\ntwo\nthree\n" }, repository = true, format = "sha1", ...options }: { files?: Record<string, string | Buffer>; repository?: boolean; format?: string } & Record<string, unknown> = {}) {
  const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "tron-changes-")));
  const top = path.join(base, "shop");
  const home = path.join(base, "home");
  const env = {
    PATH: process.env.PATH,
    HOME: home,
    GIT_CONFIG_NOSYSTEM: "1",
    ...Object.fromEntries(["AUTHOR", "COMMITTER"].flatMap((who) => [[`GIT_${who}_NAME`, "t"], [`GIT_${who}_EMAIL`, "t@example.org"]])),
  };
  fs.mkdirSync(home);
  // Git for Windows brings a setting for line ends.
  fs.writeFileSync(path.join(home, ".gitconfig"), "[core]\n\tautocrlf = false\n");
  fs.mkdirSync(top);
  const at = (name: string) => path.join(top, name);
  const git = (...args: string[]) => execFileSync("git", args, { cwd: top, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  const write = (name: string, content: string | Buffer) => {
    fs.mkdirSync(path.dirname(at(name)), { recursive: true });
    fs.writeFileSync(at(name), content);
  };
  const remove = (name: string) => fs.rmSync(at(name), { recursive: true });
  const engine = (more = {}) => new Changes({ dir: path.join(base, "data"), copies: path.join(base, "copies"), home, ...options, ...more });
  for (const [name, content] of Object.entries(files)) write(name, content);
  if (repository) {
    git("init", "-q", "-b", "main", `--object-format=${format}`);
    git("add", "-A");
    git("commit", "-q", "--allow-empty", "-m", "first");
  }
  return { base, top, home, env, at, git, write, remove, engine, changes: engine(), clean: () => fs.rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) };
}

/** Every file and link below a folder with its content, its permissions and the time it was written. */
export function everything(folder: string, { times = false } = {}) {
  const found: Record<string, string> = {};
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      // git tidies up in the background, and its locks come and go.
      if (entry.name === "maintenance.lock") continue;
      const file = path.join(dir, entry.name);
      const stat = fs.lstatSync(file);
      const name = path.relative(folder, file).split(path.sep).join("/");
      const more = `${(stat.mode & 0o777).toString(8)}${times ? ` ${stat.mtimeMs}` : ""}`;
      if (entry.isDirectory()) {
        found[`${name}/`] = more;
        walk(file);
      } else if (entry.isSymbolicLink()) found[name] = `-> ${fs.readlinkSync(file)}`;
      else found[name] = `${createHash("sha1").update(fs.readFileSync(file)).digest("hex")} ${more}`;
    }
  };
  walk(folder);
  return found;
}

/** Settings, attributes and hooks that all want to start a program, which would leave a file behind. */
export function makeHostile({ base, top, git, write }: ReturnType<typeof project>) {
  const marks = path.join(base, "marks");
  fs.mkdirSync(marks);
  const program = (name: string) => {
    const file = path.join(base, `${name}.sh`);
    fs.writeFileSync(file, `#!/bin/sh\necho "$0 $*" >> '${path.join(marks, name)}'\ncat 2>/dev/null\n`, { mode: 0o755 });
    return `'${file}'`;
  };
  write(".gitattributes", "* diff=evil filter=evil merge=evil\n");
  const settings: Record<string, string> = {
    "core.fsmonitor": program("fsmonitor"),
    "core.pager": program("pager"),
    "pager.diff": program("pagerdiff"),
    "core.editor": program("editor"),
    "core.sshCommand": program("ssh"),
    "core.askPass": program("askpass"),
    "core.gitProxy": program("proxy"),
    "core.alternateRefsCommand": program("alternates"),
    "credential.helper": `!${program("credential")}`,
    "diff.external": program("external"),
    "diff.evil.command": program("command"),
    "diff.evil.textconv": program("textconv"),
    "filter.evil.clean": program("clean"),
    "filter.evil.smudge": program("smudge"),
    "filter.evil.process": program("process"),
    "filter.evil.required": "true",
    "merge.evil.driver": program("merge"),
    "gpg.program": program("gpg"),
    "log.showSignature": "true",
    "alias.diff": `!${program("alias")}`,
    "extensions.partialClone": "origin",
    "remote.origin.promisor": "true",
    "remote.origin.url": `ext::sh -c ${path.join(base, "remote.sh")}`,
    "status.submoduleSummary": "true",
    "submodule.recurse": "true",
  };
  program("remote");
  const hooks = path.join(top, ".git/hooks");
  fs.mkdirSync(hooks, { recursive: true });
  for (const hook of ["post-checkout", "post-index-change", "reference-transaction", "pre-commit", "post-merge", "post-rewrite", "pre-auto-gc"])
    fs.copyFileSync(program(`hook-${hook}`).slice(1, -1), path.join(hooks, hook));
  for (const [name, value] of Object.entries(settings)) git("config", name, value);
  return () => fs.readdirSync(marks);
}

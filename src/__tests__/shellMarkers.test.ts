import { afterAll, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as pty from "node-pty";
import shellIntegration from "../../shared/shellIntegration.cjs";
import { startShell } from "../../shared/startShell.cjs";

// Real shells through node-pty, each with a home of its own. Shells missing here are
// skipped by name; TRON_TEST_SHELLS (a PATH-style list of shell binaries) adds others.

type Kind = "zsh" | "bash" | "fish" | "pwsh" | "powershell";
type Marker =
  | { kind: "start"; id: string; command: string; raw: string }
  | { kind: "end"; id: string; code: number; cwd: string }
  | { kind: "branch"; branch: string }
  | { kind: "prompt" };

const windows = process.platform === "win32";
const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "tron shells ")));
afterAll(() => {
  try {
    fs.rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  } catch (error) {
    // Windows lets nobody remove a folder that a shell still stands in while it ends.
    if (!windows) throw error;
  }
});

/** The percent-encoding every shell has to match. */
const encode = (text: string) =>
  [...Buffer.from(text)].map((b) => (/[A-Za-z0-9._~-]/.test(String.fromCharCode(b)) ? String.fromCharCode(b) : `%${b.toString(16).toUpperCase().padStart(2, "0")}`)).join("");

function onPath(name: string): string[] {
  const names = windows ? [`${name}.exe`] : [name];
  return (process.env.PATH ?? "")
    .split(path.delimiter)
    .flatMap((dir) => names.map((n) => path.join(dir, n)))
    .filter((file) => fs.existsSync(file));
}

function shellsOf(kind: Kind): string[] {
  const extra = (process.env.TRON_TEST_SHELLS ?? "").split(path.delimiter).filter((s) => s && shellIntegration.shellKind(s) === kind);
  const found = [...extra, ...(kind === "bash" && !windows ? ["/bin/bash"] : []), ...onPath(kind)].filter((s) => fs.existsSync(s));
  const seen = new Set<string>();
  return found.filter((s) => {
    const real = fs.realpathSync(s);
    return !seen.has(real) && seen.add(real);
  });
}

function readMarkers(out: string): Marker[] {
  // eslint-disable-next-line no-control-regex
  return [...out.matchAll(/\x1b\]1337;([^\x07]*)\x07/g)].map(([, data]): Marker => {
    const [name, ...f] = data.split(";");
    if (name === "TronBlockStart") return { kind: "start", id: f[1], command: decodeURIComponent(f[2]), raw: f[2] };
    if (name === "TronBlockEnd") return { kind: "end", id: f[1], code: Number(f[2]), cwd: decodeURIComponent(f[3]) };
    if (name === "TronBranch") return { kind: "branch", branch: decodeURIComponent(f[0]) };
    return { kind: "prompt" };
  });
}

const posix = (kind: Kind) => kind !== "pwsh" && kind !== "powershell";
const READY = "tron-ready";
// On Windows the profile cannot move to the test's home, so the prompt stays PowerShell's.
const PROMPT = windows ? /PS [^\r\n>]*> /g : new RegExp(READY, "g");

class Session {
  out = "";
  private term: pty.IPty;
  private kind: Kind;

  constructor(shell: string, kind: Kind, home: string, envExtra: Record<string, string> = {}, login: string[] = []) {
    this.kind = kind;
    const env: Record<string, string> = windows
      ? { ...(process.env as Record<string, string>), ...envExtra }
      : {
          HOME: home,
          PATH: [path.dirname(shell), "/usr/bin", "/bin", "/usr/sbin", "/sbin"].join(":"),
          TERM: "xterm-256color",
          LANG: "en_US.UTF-8",
          BASH_SILENCE_DEPRECATION_WARNING: "1",
          POWERSHELL_TELEMETRY_OPTOUT: "1",
          POWERSHELL_UPDATECHECK: "Off",
          PROMPT_EOL_MARK: "",
          ...envExtra,
        };
    const args = [...login, ...(posix(kind) ? [] : ["-NoLogo"])];
    const started = shellIntegration.integrate(shell, args, env, path.join(home, "shell-init"));
    this.term = startShell(pty, shell, started.args, { cols: 120, rows: 40, cwd: home, env: started.env });
    this.term.onData((data) => {
      this.out += data;
      // xterm.js answers these; fish waits for the first, PowerShell for the second.
      if (data.includes("\x1b[c") || data.includes("\x1b[0c")) this.term.write("\x1b[?62;22c");
      if (!posix(kind) && data.includes("\x1b[6n")) this.term.write("\x1b[1;1R");
    });
  }

  markers(from = 0): Marker[] {
    return readMarkers(this.out.slice(from));
  }

  private prompts(from = 0) {
    return this.out.slice(from).match(PROMPT)?.length ?? 0;
  }

  /** Waits until a new prompt is on the screen and the shell reads again. */
  async ready(from = 0) {
    await expect.poll(() => this.prompts(from), { timeout: 60_000 }).toBeGreaterThan(0);
    if (posix(this.kind)) return;
    // PowerShell asks the terminal for the cursor after its prompt. On a Mac it loses what is typed before the answer.
    for (let seen = -1; seen !== this.out.length; await new Promise((done) => setTimeout(done, 200))) seen = this.out.length;
  }

  /** Types a line, waits for the next prompt and returns the markers in between. */
  async run(line: string): Promise<Marker[]> {
    const from = this.out.length;
    this.term.write(`${line}\r`);
    await this.ready(from);
    return this.markers(from);
  }

  /** Starts a long command and presses Ctrl+C once it runs. */
  async interrupt(line: string, program: string): Promise<Marker[]> {
    const from = this.out.length;
    this.term.write(`${line}\r`);
    // PowerShell starts programs in its own process group, so only the marker tells.
    const running = () => (posix(this.kind) ? this.term.process === program : this.markers(from).some((m) => m.kind === "start"));
    await expect.poll(running, { timeout: 60_000 }).toBe(true);
    this.term.write("\x03");
    await this.ready(from);
    return this.markers(from);
  }

  /** Types without running, then Ctrl+C at the prompt. */
  async cancel(text: string): Promise<Marker[]> {
    const from = this.out.length;
    this.term.write(text);
    // eslint-disable-next-line no-control-regex
    const shown = () => this.out.slice(from).replace(/\x1b\[[0-9;?]*[A-Za-z]|[\r\x08]/g, "");
    await expect.poll(shown, { timeout: 60_000 }).toContain(text.slice(-3));
    const typed = this.out.length;
    this.term.write("\x03");
    await this.ready(typed);
    return this.markers(from);
  }

  close() {
    this.term.kill();
  }
}

function makeHome(name: string, files: Record<string, string> = {}): string {
  const home = path.join(base, name);
  for (const [file, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(home, file)), { recursive: true });
    fs.writeFileSync(path.join(home, file), text);
  }
  fs.mkdirSync(home, { recursive: true });
  return home;
}

const blocks = (markers: Marker[]) => markers.filter((m) => m.kind === "start" || m.kind === "end");
const ended = (markers: Marker[]) => markers.find((m): m is Extract<Marker, { kind: "end" }> => m.kind === "end");
const startedWith = (markers: Marker[]) => markers.find((m): m is Extract<Marker, { kind: "start" }> => m.kind === "start");

const PROMPTS: Record<Kind, Record<string, string>> = {
  bash: { ".bashrc": `PS1='${READY}$ '\n` },
  zsh: { ".zshrc": `PROMPT='${READY}%# '\n` },
  fish: { ".config/fish/config.fish": `function fish_prompt; printf '${READY}> '; end\n` },
  pwsh: { ".config/powershell/Microsoft.PowerShell_profile.ps1": `function prompt { '${READY}> ' }\n` },
  powershell: {},
};

/** Files that only a login reads. An app from the Dock has the PATH of Homebrew from there or not at all. */
const LOGINS: Record<Kind, Record<string, string>> = {
  bash: { ".bash_profile": `export EARLY=early LATE=late\n[ -r ~/.bashrc ] && . ~/.bashrc\n` },
  zsh: { ".zprofile": "export EARLY=early\n", ".zlogin": "export LATE=late\n" },
  fish: { ".config/fish/conf.d/login.fish": "status is-login; and set -gx EARLY early; and set -gx LATE late\n" },
  pwsh: { ".profile": "export EARLY=early LATE=late\n" },
  powershell: {},
};

/** The person's own setup: PATH, an alias, a prompt with the status, their own hooks and a trap for errors. */
const SETUPS: Record<Kind, Record<string, string>> = {
  bash: {
    ".bashrc": [
      'export PATH="$HOME/bin:$PATH"',
      "alias hello='echo hello-from-alias'",
      "__mine_count=0",
      "__mine_dbg() { __mine_count=$((__mine_count + 1)); }",
      "trap '__mine_dbg' DEBUG",
      "__mine_pc() { __mine_last=$?; printf '<pc:%s>' \"$__mine_last\"; }",
      "PROMPT_COMMAND=__mine_pc",
      "trap 'printf \"<err:%s>\" \"$?\"' ERR",
      `PS1='[mine $?] ${READY}$ '`,
      "HISTCONTROL=ignoreboth",
      "set -u",
    ].join("\n"),
  },
  zsh: {
    ".zshrc": [
      "path=($HOME/bin $path)",
      "alias hello='echo hello-from-alias'",
      'mine_precmd() { print -n "<pc:$?>"; }',
      'late_precmd() { print -n "<late:$?>"; }',
      "first_precmd() { precmd_functions=(${precmd_functions:#first_precmd} late_precmd); }",
      "precmd_functions+=(mine_precmd first_precmd)",
      'TRAPZERR() { print -n "<err:$?>"; }',
      "setopt no_unset",
      `PROMPT='[mine %?] ${READY}%# '`,
    ].join("\n"),
  },
  fish: {
    ".config/fish/config.fish": [
      "set -gx PATH $HOME/bin $PATH",
      "alias hello 'echo hello-from-alias'",
      `function fish_prompt; printf '[mine %s] ${READY}> ' $status; end`,
      "function mine_post --on-event fish_postexec; printf '<pc:%s>' $status; end",
    ].join("\n"),
  },
  pwsh: {
    ".config/powershell/Microsoft.PowerShell_profile.ps1": [
      '$env:PATH = "$HOME/bin" + [IO.Path]::PathSeparator + $env:PATH',
      "function hello { 'hello-from-alias' }",
      `function prompt { $s = $?; "<pc:$s>[mine $s] ${READY}> " }`,
    ].join("\n"),
  },
  powershell: {},
};

const OPT_OUT: Record<Kind, Record<string, string>> = {
  bash: { ".bashrc": `PS1='${READY}$ '\nTRON_SHELL_INTEGRATION=0\n` },
  zsh: { ".zshrc": `PROMPT='${READY}%# '\nTRON_SHELL_INTEGRATION=0\n` },
  fish: { ".config/fish/config.fish": `function fish_prompt; printf '${READY}> '; end\nset -gx TRON_SHELL_INTEGRATION 0\n` },
  pwsh: { ".config/powershell/Microsoft.PowerShell_profile.ps1": `function prompt { '${READY}> ' }\n$env:TRON_SHELL_INTEGRATION = '0'\n` },
  powershell: {},
};

const TOOL = "#!/bin/sh\necho mytool-ran\nexit 4\n";

const KINDS: Kind[] = windows ? ["pwsh", "powershell"] : ["zsh", "bash", "fish", "pwsh"];

for (const kind of KINDS) {
  const shells = shellsOf(kind);
  if (shells.length === 0) {
    describe.skip(`${kind}: not installed here, so its markers were not checked`, () => {
      it("prints markers", () => {});
    });
    continue;
  }
  for (const shell of shells) {
    describe(`${kind} markers (${shell})`, { timeout: 180_000 }, () => {
      it("brackets every command with its line, exit code and folder", async () => {
        const home = makeHome(`${kind}-${shells.indexOf(shell)}-basics`, windows ? {} : PROMPTS[kind]);
        const odd = path.join(home, "dir with space é");
        fs.mkdirSync(odd);
        const session = new Session(shell, kind, home);
        try {
          await session.ready();
          expect(session.markers().at(-1)).toEqual({ kind: "prompt" });

          const hi = await session.run("echo hi there");
          expect(blocks(hi)).toEqual([
            { kind: "start", id: "1", command: "echo hi there", raw: "echo%20hi%20there" },
            { kind: "end", id: "1", code: 0, cwd: home },
          ]);

          expect(ended(await session.run("false"))?.code).toBe(1);

          const three = posix(kind) || !windows ? "sh -c 'exit 3'" : "cmd /c exit 3";
          expect(ended(await session.run(three))?.code).toBe(3);

          // A line that cannot be read fails, also in PowerShell, which still says that all is well.
          expect(ended(await session.run(kind === "fish" ? "false" : "echo )"))?.code ?? 1).not.toBe(0);

          // A bare Enter runs nothing: no block, and the last one is not ended again.
          expect(blocks(await session.run(""))).toEqual([]);

          const cd = await session.run(`cd '${odd}'`);
          expect(ended(cd)?.cwd).toBe(odd);
          expect(startedWith(cd)?.raw).toBe(encode(`cd '${odd}'`));

          for (const line of ["echo a; echo b", `echo "a'b" 'c"d' '50%'`, kind === "powershell" ? "echo é中 a/b" : "echo é中😀 a/b"]) {
            const markers = await session.run(line);
            expect(startedWith(markers)).toMatchObject({ command: line, raw: encode(line) });
            expect(ended(markers)?.code).toBe(0);
          }

          if (posix(kind)) {
            const loop = kind === "fish" ? "for i in 1 2\recho $i\rend" : "for i in 1 2; do\recho $i\rdone";
            const multi = await session.run(loop);
            expect(blocks(multi)).toHaveLength(2);
            expect(startedWith(multi)?.command).toMatch(/^for i in 1 2.*echo \$i.*(done|end)$/s);
          }

          // fish clears the line in place and loses a Ctrl+C that comes while it colours the text.
          if (kind !== "fish") expect(blocks(await session.cancel("echo never"))).toEqual([]);
          if (!windows) {
            const sleeping = await session.interrupt(kind === "pwsh" ? "/bin/sleep 30" : "sleep 30", "sleep");
            expect(startedWith(sleeping)?.command).toContain("sleep 30");
            if (posix(kind)) expect(ended(sleeping)?.code).toBe(130);
            else expect(ended(sleeping)?.code).not.toBe(0);
          }

          const after = blocks(await session.run("echo after"));
          expect(after.map((m) => m.kind)).toEqual(["start", "end"]);
          expect(new Set(blocks(session.markers()).filter((m) => m.kind === "start").map((m) => m.id)).size).toBe(
            blocks(session.markers()).filter((m) => m.kind === "start").length,
          );
        } finally {
          session.close();
        }
      });

      it("reports the branch of the folder it is in", async () => {
        const home = makeHome(`${kind}-${shells.indexOf(shell)}-branch`, windows ? {} : PROMPTS[kind]);
        const repo = path.join(home, "repo");
        execFileSync("git", ["init", "-q", repo], { env: { ...process.env, HOME: home } });
        execFileSync("git", ["-C", repo, "symbolic-ref", "HEAD", "refs/heads/feature/x"], { env: { ...process.env, HOME: home } });
        const session = new Session(shell, kind, home);
        try {
          await session.ready();
          expect((await session.run(`cd '${repo}'`)).filter((m) => m.kind === "branch")).toEqual([{ kind: "branch", branch: "feature/x" }]);
          expect((await session.run("echo still")).filter((m) => m.kind === "branch")).toEqual([]);
          expect((await session.run("cd ..")).filter((m) => m.kind === "branch")).toEqual([{ kind: "branch", branch: "" }]);
        } finally {
          session.close();
        }
      });

      it.skipIf(windows)("keeps the person's own setup working", async () => {
        const home = makeHome(`${kind}-${shells.indexOf(shell)}-setup`, { ...SETUPS[kind], "bin/mytool": TOOL });
        fs.chmodSync(path.join(home, "bin/mytool"), 0o755);
        const session = new Session(shell, kind, home);
        try {
          await session.ready();
          const from = session.out.length;
          expect(ended(await session.run("mytool"))?.code).toBe(4);
          const said = session.out.slice(from);
          expect(said).toContain("mytool-ran");
          expect(said).toContain("<pc:");
          expect(said).toMatch(/\[mine (4|False)\]/);
          if (kind === "zsh" || kind === "bash") expect(said.match(/<(?:err|pc|late):.*?>/g)).toEqual(["<err:4>", "<pc:4>", ...(kind === "zsh" ? ["<late:4>"] : [])]);

          const hello = session.out.length;
          expect(ended(await session.run("hello"))?.code).toBe(0);
          expect(session.out.slice(hello)).toContain("hello-from-alias");

          if (kind === "bash") {
            const last = session.out.length;
            await session.run("echo alpha beta");
            await session.run('echo "[$_]"');
            expect(session.out.slice(last)).toContain("[beta]");

            // Hidden from history by ignorespace, still told by its own words.
            expect(startedWith(await session.run(" echo hidden"))?.command).toBe("echo hidden");
            expect(startedWith(await session.run("echo twice"))?.command).toBe("echo twice");
            expect(startedWith(await session.run("echo twice"))?.command).toBe("echo twice");

            const count = session.out.length;
            await session.run("echo count=$__mine_count");
            expect(Number(/count=(\d+)/.exec(session.out.slice(count))?.[1])).toBeGreaterThan(3);

            await session.run("set -o posix");
            const posixMode = session.out.length;
            expect(startedWith(await session.run("echo in posix mode"))?.command).toBe("echo in posix mode");
            expect(session.out.slice(posixMode)).not.toContain("attempted assignment");
          }
          expect(session.out).not.toMatch(/unbound variable|parameter not set|command not found|syntax error/);
        } finally {
          session.close();
        }
      });

      it.skipIf(windows)("reads the files of a login, and still prints markers", async () => {
        const home = makeHome(`${kind}-${shells.indexOf(shell)}-login`, { ...PROMPTS[kind], ...LOGINS[kind] });
        const session = new Session(shell, kind, home, {}, ["-l"]);
        try {
          await session.ready();
          const from = session.out.length;
          const [early, late] = kind === "pwsh" ? ["$env:EARLY", "$env:LATE"] : ["$EARLY", "$LATE"];
          expect(ended(await session.run(`echo "${early}-${late}."`))?.code).toBe(0);
          expect(session.out.slice(from)).toContain("early-late.");
        } finally {
          session.close();
        }
      });

      it.skipIf(windows)("prints nothing when the person turns it off", async () => {
        const home = makeHome(`${kind}-${shells.indexOf(shell)}-off`, OPT_OUT[kind]);
        const session = new Session(shell, kind, home);
        try {
          await session.ready();
          const from = session.out.length;
          await session.run("echo quiet");
          expect(session.out.slice(from)).toContain("quiet");
          expect(session.markers()).toEqual([]);
        } finally {
          session.close();
        }
      });
    });
  }
}

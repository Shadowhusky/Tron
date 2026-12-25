import { afterAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as pty from "node-pty";
import shellIntegration from "../../shared/shellIntegration.cjs";
import { SessionHistory } from "../../shared/sessionHistory.cjs";
import { SessionOutput } from "../../shared/sessionOutput.cjs";
import { ShellFolder } from "../../shared/shellFolder.cjs";
import { startShell } from "../../shared/startShell.cjs";
import { VisibleCommands } from "../../shared/visibleCommands.cjs";
import { sparingShell } from "../utils/commandText";

// The agent's commands in real shells, each with a home of its own.

const windows = process.platform === "win32";
const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "tron-agent-")));
afterAll(() => {
  try {
    fs.rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  } catch (error) {
    // Windows lets nobody remove a folder that a shell still stands in while it ends.
    if (!windows) throw error;
  }
});

const NAMES = windows ? ["pwsh.exe", "powershell.exe"] : ["zsh", "bash", "fish", "pwsh"];
const FOUND = NAMES.flatMap((name) => {
  const file = (process.env.PATH ?? "").split(path.delimiter).map((dir) => path.join(dir, name)).find((file) => fs.existsSync(file));
  return file ? [file] : [];
});
if (!windows && !FOUND.includes("/bin/bash") && fs.existsSync("/bin/bash")) FOUND.push("/bin/bash");

/** On a busy Mac bash 3.2 comes too late to give its own child a group, and says so. */
const BUSY_BASH = /^bash: child setpgid \(.*\): Operation not permitted(\r?\n)?/m;

/** A terminal with a shell of Tron's own, and an agent that can run commands in it. */
async function open(shell: string, env: Record<string, string> = {}) {
  const home = fs.mkdtempSync(path.join(base, "home-"));
  fs.writeFileSync(path.join(home, ".zshrc"), "");
  const own = windows
    ? (process.env as Record<string, string>)
    : { HOME: home, PATH: [path.dirname(shell), "/usr/bin", "/bin"].join(":"), TERM: "xterm-256color", LANG: "en_US.UTF-8", BASH_SILENCE_DEPRECATION_WARNING: "1", POWERSHELL_TELEMETRY_OPTOUT: "1", POWERSHELL_UPDATECHECK: "Off" };
  const started = shellIntegration.integrate(shell, path.basename(shell).startsWith("p") ? ["-NoLogo"] : [], { ...own, ...env }, path.join(home, "init"));
  const term = startShell(pty, shell, started.args, { cols: 100, rows: 30, cwd: home, env: started.env });
  const folder = new ShellFolder(term.pid, async () => null, { tells: started.tells, powershell: shellIntegration.isPowerShell(shell) });
  const history = new SessionHistory();
  // With it Tron notices when PowerShell has lost a Return.
  const output = new SessionOutput(term, () => {});
  const seen = { out: "", typed: "" };
  term.onData((data) => {
    seen.out += data;
    const complete = history.add(data);
    folder.printed(complete);
    output.says.hear(complete);
    output.push(data);
    // xterm.js answers these; fish waits for the first, PowerShell for the second.
    if (/\x1b\[0?c/.test(data)) term.write("\x1b[?62;22c"); // eslint-disable-line no-control-regex
    if (path.basename(shell).startsWith("p") && data.includes("\x1b[6n")) term.write("\x1b[1;1R");
  });
  const type = (data: string) => {
    seen.typed += data;
    term.write(data);
  };
  const commands = new VisibleCommands(() => ({ shell: term, type, prompt: folder, output }));
  if (started.tells) await expect.poll(() => folder.atPrompt, { timeout: 60_000 }).toBe(true);
  const run = async (command: string) => {
    const { stdout, ...how } = await commands.run("a", command);
    return { stdout: stdout.replace(BUSY_BASH, ""), ...how };
  };
  return { home, folder, seen, type, run, close: () => term.kill() };
}

const fish = FOUND.find((file) => path.basename(file) === "fish");
it.skipIf(!fish)("understands fish inside of another shell", { timeout: 60_000 }, async () => {
  const t = await open(FOUND.find((file) => /(zsh|bash)$/.test(file))!);
  try {
    t.type(`${fish}\r`);
    await expect.poll(() => t.seen.out, { timeout: 30_000 }).toMatch(/friendly interactive shell[^]*\x1b\[\?2004h/); // eslint-disable-line no-control-regex
    expect(await t.run("echo hello; sh -c 'exit 3'"), t.seen.out).toEqual({ stdout: "hello", exitCode: 3, running: false });
    expect(await t.run("echo hello\nsh -c 'exit 4'"), t.seen.out).toMatchObject({ exitCode: 4, running: false });
  } finally {
    t.close();
  }
});

for (const shell of FOUND) {
  const powershell = shellIntegration.isPowerShell(shell);
  describe(`the agent in ${shell}`, { timeout: 120_000 }, () => {
    it.skipIf(windows)("closes a pager, and says so", async () => {
      const t = await open(shell);
      try {
        const began = Date.now();
        const { stdout, ...how } = await t.run("seq 1 500 | less");
        expect(how, t.seen.out).toMatchObject({ running: false, pager: "less" });
        expect(stdout).toMatch(/^1\r?\n2\r?\n3\r?\n/);
        expect(Date.now() - began).toBeLessThan(6_000);
        expect(await t.run("echo after"), t.seen.out).toEqual({ stdout: "after", exitCode: 0, running: false });
      } finally {
        t.close();
      }
    });

    it("lets exit end the command, and not the shell of somebody", async () => {
      const t = await open(shell);
      try {
        const name = path.basename(shell).replace(/\.exe$/i, "");
        for (const command of ["echo before; exit 4", "echo 'it''s' # exit\necho before\nexit 4"]) {
          expect(await t.run(sparingShell(command, name)), t.seen.out).toMatchObject({ stdout: expect.stringContaining("before"), exitCode: 4, running: false });
        }
        expect(await t.run("echo alive"), t.seen.out).toMatchObject({ stdout: "alive", exitCode: 0 });
        // Without that the shell goes, and the agent knows.
        expect(await t.run("exit 5"), t.seen.out).toMatchObject({ exitCode: 5, running: false });
      } finally {
        t.close();
      }
    });

    it("types nothing but its command, and gets what it printed with its exit code", async () => {
      const t = await open(shell);
      try {
        expect(await t.run("echo hello"), t.seen.out).toEqual({ stdout: "hello", exitCode: 0, running: false });
        const three = windows ? "cmd /c exit 3" : "sh -c 'exit 3'";
        expect(await t.run(three), t.seen.out).toEqual({ stdout: "", exitCode: 3, running: false });
        expect(await t.run("echo again; echo twice"), t.seen.out).toMatchObject({ stdout: expect.stringMatching(/^again\r?\n+twice$/), exitCode: 0 });
        expect((await t.run("tron-no-such-command")).exitCode, t.seen.out).not.toBe(0);
        // The same line again: bash keeps it only once in its history.
        if (/(zsh|bash)$/.test(shell)) for (let n = 0; n < 2; n++) expect(await t.run("(echo sub)"), t.seen.out).toMatchObject({ stdout: "sub", exitCode: 0 });
        expect(t.seen.typed).not.toContain("TRON_DONE");
      } finally {
        t.close();
      }
    });

    it("says at once when the shell cannot read a line, and goes on with the next", async () => {
      const t = await open(shell);
      try {
        expect(await t.run("echo )"), t.seen.out).toMatchObject({ exitCode: 1, running: false });
        expect(await t.run("echo next"), t.seen.out).toEqual({ stdout: "next", exitCode: 0, running: false });
      } finally {
        t.close();
      }
    });

    it.skipIf(powershell)("runs several lines as one command, also with a text in them", async () => {
      const t = await open(shell);
      try {
        const loop = shell.endsWith("fish") ? "for i in 1 2\necho line $i\nend" : "for i in 1 2; do\necho line $i\ndone";
        expect(await t.run(loop), t.seen.out).toMatchObject({ stdout: expect.stringMatching(/line 1\r?\n+line 2/), exitCode: 0 });
        if (!shell.endsWith("fish")) expect(await t.run("cat <<'EOF'\nfirst\nlast\nEOF\n"), t.seen.out).toMatchObject({ stdout: expect.stringMatching(/first\r?\n+last/), exitCode: 0 });
      } finally {
        t.close();
      }
    });

    it("goes on by itself in a shell that was started in the shell", async () => {
      const t = await open(shell);
      try {
        const inner = windows ? "powershell -NoLogo -NoProfile" : "sh";
        expect(await t.run(inner), t.seen.out).toMatchObject({ exitCode: 124, running: true });
        // It stops that program first, which a shell takes for an empty line.
        expect(await t.run("echo inside"), t.seen.out).toMatchObject({ stdout: "inside", exitCode: 0, running: false });
        expect(t.seen.typed).toContain("TRON_DONE");
      } finally {
        t.close();
      }
    });

    it("adds its own marker when the person turned the shell's off", async () => {
      const t = await open(shell, { TRON_SHELL_INTEGRATION: "0" });
      try {
        await expect.poll(() => t.seen.out.length, { timeout: 60_000 }).toBeGreaterThan(0);
        await new Promise((resolve) => setTimeout(resolve, 1500));
        if (shell.endsWith("fish")) return;
        expect(await t.run("echo hello"), t.seen.out).toEqual({ stdout: "hello", exitCode: 0, running: false });
        expect((await t.run(windows ? "cmd /c exit 3" : "sh -c 'exit 3'")).exitCode, t.seen.out).toBe(3);
      } finally {
        t.close();
      }
    });
  });
}

import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type ShellIntegration = typeof import("../../shared/shellIntegration.cjs");
const require = createRequire(import.meta.url);
const MODULE = path.resolve(__dirname, "../../shared/shellIntegration.cjs");

/** A copy that has found and written nothing yet, as in a new process. */
function fresh(): ShellIntegration {
  delete require.cache[MODULE];
  return require(MODULE);
}

const posix = process.platform !== "win32";
let base: string;
let folder: string;
beforeEach(() => {
  base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "tron shell ")));
  folder = path.join(base, "shell-init");
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(base, { recursive: true, force: true });
});

const mode = (file: string) => fs.statSync(file).mode & 0o777;

describe("shellKind", () => {
  it.each([
    ["/bin/zsh", "zsh"],
    ["/opt/homebrew/bin/bash", "bash"],
    ["fish", "fish"],
    ["C:\\Program Files\\PowerShell\\7\\pwsh.exe", "pwsh"],
    ["POWERSHELL.EXE", "powershell"],
    ["/usr/local/bin/pwsh", "pwsh"],
    ["cmd.exe", ""],
    ["/bin/sh", ""],
    ["/usr/bin/bashful", ""],
  ])("%s is %j", (shell, kind) => {
    expect(fresh().shellKind(shell)).toBe(kind);
  });
});

describe("pickShell", () => {
  const only = (...present: string[]) => (shell: string) => present.includes(shell);

  it("prefers PowerShell 7, then Windows PowerShell, then cmd.exe on Windows", () => {
    const { pickShell } = fresh();
    expect(pickShell("win32", undefined, only("pwsh.exe", "powershell.exe"))).toEqual({ shell: "pwsh.exe", args: ["-NoLogo"] });
    expect(pickShell("win32", undefined, only("powershell.exe"))).toEqual({ shell: "powershell.exe", args: ["-NoLogo"] });
    expect(pickShell("win32", undefined, only())).toEqual({ shell: "cmd.exe", args: [] });
  });

  it("takes the person's SHELL first, then zsh, bash and sh", () => {
    const { pickShell } = fresh();
    expect(pickShell("linux", "/gone/zsh", only("/usr/bin/zsh", "/bin/bash"))).toEqual({ shell: "/usr/bin/zsh", args: [] });
    expect(pickShell("linux", undefined, only("/usr/bin/bash"))).toEqual({ shell: "/usr/bin/bash", args: [] });
    expect(pickShell("linux", undefined, only())).toEqual({ shell: "/bin/sh", args: [] });
  });

  it("starts a login shell on a Mac, as other terminals do, where the shell knows of such a thing", () => {
    const { pickShell } = fresh();
    expect(pickShell("darwin", "/opt/homebrew/bin/fish", only("/opt/homebrew/bin/fish", "/bin/zsh"))).toEqual({ shell: "/opt/homebrew/bin/fish", args: ["-l"] });
    expect(pickShell("darwin", undefined, only("/bin/zsh"))).toEqual({ shell: "/bin/zsh", args: ["-l"] });
    expect(pickShell("darwin", "/opt/homebrew/bin/elvish", only("/opt/homebrew/bin/elvish"))).toEqual({ shell: "/opt/homebrew/bin/elvish", args: [] });
  });
});

describe("detectShell", () => {
  it("looks once and keeps the answer", () => {
    const saved = process.env.SHELL;
    const looks = vi.spyOn(fs, "existsSync");
    try {
      process.env.SHELL = "/bin/sh";
      const shells = fresh();
      const first = shells.detectShell();
      const count = looks.mock.calls.length;
      shells.detectShell().args.push("--changed");
      expect(shells.detectShell()).toEqual(first);
      expect(looks).toHaveBeenCalledTimes(count);
    } finally {
      looks.mockRestore();
      process.env.SHELL = saved;
    }
  });
});

describe("integrate", () => {
  const env = { HOME: "/home/someone", PATH: "/usr/bin" };

  it.skipIf(!posix)("starts bash with our rc file, which loads theirs", () => {
    const started = fresh().integrate("/bin/bash", [], env, folder);
    expect(started.args).toEqual(["--rcfile", path.join(folder, "tron.bash")]);
    expect(started.env).toEqual({ ...env, TRON_SHELL_INTEGRATION: "1" });
    expect(fs.readFileSync(path.join(folder, "tron.bash"), "utf8")).toContain('builtin . "$HOME/.bashrc"');
  });

  it.skipIf(!posix)("plays the login part itself for a login bash, which ignores --rcfile", () => {
    const shells = fresh();
    for (const args of [["-l"], ["--login"], ["-il"], ["-li"]]) {
      const started = shells.integrate("/bin/bash", args, env, folder);
      expect(started.args).toEqual(["--rcfile", path.join(folder, "tron.bash")]);
      expect(started.env.TRON_BASH_LOGIN).toBe("1");
    }
    expect(shells.integrate("/bin/bash", ["-i"], { ...env, TRON_BASH_LOGIN: "1" }, folder).env.TRON_BASH_LOGIN).toBeUndefined();
  });

  it("leaves bash alone when it was asked to run something else", () => {
    const shells = fresh();
    for (const args of [["-c", "make"], ["--norc"], ["--posix"], ["script.sh"]]) {
      expect(shells.integrate("/bin/bash", args, env, folder)).toEqual({ args, env });
    }
  });

  it.skipIf(!posix)("points zsh at our startup files and remembers the person's own folder", () => {
    const shells = fresh();
    expect(shells.integrate("/bin/zsh", [], env, folder)).toEqual({
      tells: true,
      args: [],
      env: { ...env, ZDOTDIR: folder, TRON_SHELL_INTEGRATION: "1" },
    });
    expect(shells.integrate("/bin/zsh", [], { ...env, ZDOTDIR: "/home/someone/.config/zsh" }, folder).env).toMatchObject({
      ZDOTDIR: folder,
      TRON_USER_ZDOTDIR: "/home/someone/.config/zsh",
    });
    for (const name of [".zshenv", ".zprofile", ".zshrc", ".zlogin", ".zlogout"]) expect(fs.existsSync(path.join(folder, name))).toBe(true);
  });

  it.skipIf(!posix)("does not let a nested Tron's zsh source its own startup files", () => {
    const outer = path.join(base, "outer");
    fresh().integrate("/bin/zsh", [], env, outer);
    const nested = { ...env, ZDOTDIR: outer, TRON_USER_ZDOTDIR: "/home/someone/.config/zsh" };
    expect(fresh().integrate("/bin/zsh", [], nested, folder).env).toMatchObject({ ZDOTDIR: folder, TRON_USER_ZDOTDIR: "/home/someone/.config/zsh" });
    const plain = fresh().integrate("/bin/zsh", [], { ...env, ZDOTDIR: outer }, folder).env;
    expect(plain.ZDOTDIR).toBe(folder);
    expect(plain.TRON_USER_ZDOTDIR).toBeUndefined();
  });

  it.skipIf(!posix)("gives fish a command that sources our file, quoted for fish", () => {
    const odd = path.join(base, "it's a \\ folder");
    const started = fresh().integrate("/opt/homebrew/bin/fish", [], env, odd);
    expect(started.args).toEqual(["--init-command", `source '${base}/it\\'s a \\\\ folder/tron.fish'`]);
    expect(fs.existsSync(path.join(odd, "tron.fish"))).toBe(true);
  });

  it("gives PowerShell a command that reads our file, quoted for PowerShell", () => {
    const odd = path.join(base, "it's here");
    const started = fresh().integrate("/usr/local/bin/pwsh", ["-NoLogo"], env, odd);
    const file = path.join(base, "it''s here", "tron.ps1");
    expect(started.args).toEqual(["-NoLogo", "-NoExit", "-Command", `try { . ([scriptblock]::Create([IO.File]::ReadAllText('${file}'))) } catch {}`]);
    expect(fresh().integrate("/usr/local/bin/pwsh", ["-NoLogo", "-Command", "Get-Date"], env, odd).args).toEqual(["-NoLogo", "-Command", "Get-Date"]);
  });

  it("only integrates PowerShell on Windows, and never cmd.exe", () => {
    const platform = Object.getOwnPropertyDescriptor(process, "platform")!;
    Object.defineProperty(process, "platform", { ...platform, value: "win32" });
    try {
      const shells = fresh();
      expect(shells.integrate("pwsh.exe", ["-NoLogo"], env, folder).args).toContain("-NoExit");
      expect(shells.integrate("powershell.exe", ["-NoLogo"], env, folder).args).toContain("-NoExit");
      for (const shell of ["cmd.exe", "C:\\Program Files\\Git\\bin\\bash.exe", "zsh"]) expect(shells.integrate(shell, [], env, folder)).toEqual({ args: [], env });
    } finally {
      Object.defineProperty(process, "platform", platform);
    }
    if (posix) expect(fresh().integrate("powershell", [], env, folder)).toEqual({ args: [], env });
  });

  it("starts every shell as it is when TRON_SHELL_INTEGRATION is 0", () => {
    const off = { ...env, TRON_SHELL_INTEGRATION: "0" };
    const shells = fresh();
    for (const shell of ["/bin/zsh", "/bin/bash", "/usr/bin/fish", "/usr/bin/pwsh"]) expect(shells.integrate(shell, [], off, folder)).toEqual({ args: [], env: off });
    expect(fs.existsSync(folder)).toBe(false);
  });

  it.skipIf(!posix)("keeps the scripts readable by their owner only", () => {
    const file = path.join(folder, "tron.bash");
    fs.mkdirSync(folder, { mode: 0o755 });
    fs.writeFileSync(file, "old", { mode: 0o644 });
    fresh().integrate("/bin/bash", [], env, folder);
    expect(mode(folder)).toBe(0o700);
    expect(mode(file)).toBe(0o600);
    fs.chmodSync(file, 0o644);
    fresh().integrate("/bin/bash", [], env, folder);
    expect(mode(file)).toBe(0o600);
  });

  it("writes a script once per version and puts back one that was changed", () => {
    const shell = posix ? "/bin/bash" : "powershell.exe";
    const file = path.join(folder, posix ? "tron.bash" : "tron.ps1");
    fresh().integrate(shell, [], env, folder);
    const written = fs.readFileSync(file, "utf8");
    const inode = fs.statSync(file).ino;
    fresh().integrate(shell, [], env, folder);
    expect(fs.statSync(file).ino).toBe(inode);
    fs.writeFileSync(file, "edited");
    fresh().integrate(shell, [], env, folder);
    expect(fs.readFileSync(file, "utf8")).toBe(written);
  });

  it("starts the shell without markers when the scripts cannot be written", () => {
    fs.writeFileSync(path.join(base, "file"), "");
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const blocked = path.join(base, "file", "shell-init");
    expect(fresh().integrate(posix ? "/bin/bash" : "powershell.exe", [], env, blocked)).toEqual({ args: [], env });
  });
});

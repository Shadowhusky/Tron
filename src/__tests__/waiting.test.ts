import { describe, expect, it } from "vitest";
import { hasOwnPlace, LONG_PAUSE, PAUSE, programIn, waitsFor, type Front } from "../features/terminal/waiting";

const at = (before: string, more: Partial<Front> = {}): Front => ({
  before,
  behind: "",
  alternate: false,
  agent: false,
  takesKeys: false,
  cursorHidden: false,
  ...more,
});

describe("what a program waits for", () => {
  it.each([
    "Password:",
    "[sudo] password for alice: ",
    "alice@host.example's password: ",
    "Enter passphrase for key '/home/alice/.ssh/id_ed25519': ",
    "Password for 'https://alice@github.com': ",
    "Enter PIN for 'Security key': ",
    "New password: ",
    "Enter password (will be hidden): ",
    "Paste your authentication token: ",
    "请输入密码：",
    "密码:",
    "Mot de passe : ",
    "Passwort für alice: ",
  ])("nobody may read the answer to %j", (line) => {
    expect(waitsFor(at(line), 0)).toBe("secret");
  });

  it.each([
    "Do you want to continue? [Y/n] ",
    "Overwrite existing files? (y/N) ",
    "Are you sure you want to continue connecting (yes/no/[fingerprint])? ",
    "Proceed [y/N]: ",
    "--More--(12%)",
  ])("knows at once that %j is a question", (line) => {
    expect(waitsFor(at(line), 0)).toBe("answer");
  });

  it.each([
    "Your name: ",
    "remove /tmp/a? ",
    "Ok to proceed? (y) ",
    "package name: (tron) ",
    "Which one? [1] ",
    "(1/1) Stage this hunk [y,n,q,a,d,e,?]? ",
    "Press any key to continue . . . ",
    "Press ENTER to install",
    "请选择：",
  ])("takes %j for a question when nothing follows", (line) => {
    expect(waitsFor(at(line), 0)).toBeNull();
    expect(waitsFor(at(line), PAUSE)).toBe("answer");
  });

  it.each([">>> ", "... ", "> ", "In [1]: ", "mysql> ", "sqlite> ", "postgres=# ", "postgres-# ", "(gdb) ", "(Pdb) ", "irb(main):001> ", ":"])(
    "sees that %j waits for the next line and asks nobody",
    (line) => {
      expect(waitsFor(at(line), 0)).toBeNull();
      expect(waitsFor(at(line), PAUSE)).toBe("line");
    },
  );

  it.each(["alice@host:~$ ", "root@4be1:/# ", "~ ❯ ", "host% ", "PS C:\\Users\\alice> ", "C:\\Users\\alice>", "bash-5.2$ ", "/ # "])(
    "knows %j as a shell inside the shell",
    (line) => {
      expect(waitsFor(at(line), PAUSE)).toBe("shell");
      expect(waitsFor(at(line, { takesKeys: true }), PAUSE)).toBe("shell");
    },
  );

  it.each(["", "Compiling serde v1.0", "Downloading 45%", "[12/100]", "(3/10)", "[=====>    ]", "Building [=====>   ] 45%", "  Local  http"])(
    "does not take %j for a question",
    (line) => {
      expect(waitsFor(at(line), LONG_PAUSE)).toBeNull();
    },
  );

  it("does not take a question for one while something stands behind the cursor", () => {
    expect(waitsFor(at("Password: ", { behind: "********" }), PAUSE)).toBeNull();
  });

  it("gives keys to what has the whole screen, to agents, and to what asked for them", () => {
    expect(waitsFor(at("", { alternate: true }), 0)).toBe("keys");
    expect(waitsFor(at("❯ ", { agent: true }), 0)).toBe("keys");
    expect(waitsFor(at("", { takesKeys: true }), 0)).toBe("keys");
  });

  it("takes a hidden cursor for a menu, but not that of a spinner", () => {
    expect(waitsFor(at("", { cursorHidden: true }), PAUSE)).toBeNull();
    expect(waitsFor(at("", { cursorHidden: true }), LONG_PAUSE)).toBe("keys");
  });
});

describe("the name of a program", () => {
  it.each([
    ["vim notes.txt", "vim"],
    ["sudo vim /etc/hosts", "vim"],
    ["FOO=1 python3 -q", "python3"],
    ["/usr/local/bin/node", "node"],
    ["ls -la | less", "less"],
    ["./deploy.sh production", "deploy"],
    ["npm create vite@latest", "npm"],
    ["claude --resume 1", "Claude Code"],
    ['"/Volumes/Two Words/bin/node" "/tmp/a; b.cjs"', "node"],
    ['& "C:\\Program Files\\nodejs\\node.exe" "C:\\tmp\\a.cjs"', "node"],
    ["grep 'a && b' notes.txt", "grep"],
    ["psql -c 'select 1;' app", "psql"],
    ["C:\\tools\\psql.exe -U me", "psql"],
  ])("%j starts %s", (command, name) => expect(programIn(command)).toBe(name));

  it("is that of sudo while it asks for the password", () => {
    expect(programIn("sudo vim /etc/hosts", "secret")).toBe("sudo");
  });

  it.each(["make && ./run", "cd a; vim b", "sleep 9 & vim", "a || b", "echo $(date)", "one\ntwo", "", "-x"])("is not guessed for %j", (command) => expect(programIn(command)).toBeNull());
});

describe("a program with a place to type of its own", () => {
  it.each(["claude", "claude --resume 1f", "sudo vim /etc/hosts", "EDITOR=vi nvim .", "/usr/bin/htop", '& "C:\\Users\\sam\\claude.cmd"', "git diff | vim -"])("needs no box next to it: %s", (command) =>
    expect(hasOwnPlace(command)).toBe(true));
  it.each(["claude -p 'say hi'", "codex exec 'fix it'", "claude --version", "less log.txt", "git log", "tmux", "ssh build-box", "python3", "npm run dev", "vim a && ls", ""])("needs one: %s", (command) =>
    expect(hasOwnPlace(command)).toBe(false));
});

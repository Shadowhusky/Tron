import { describe, expect, it } from "vitest";
import { asCommand, sparingShell, withoutPager } from "../utils/commandText";

describe("a command that would open a pager", () => {
  it.each([
    ["git log", "git --no-pager log"],
    ["cd a && git -C b diff --stat; git show", "cd a && git --no-pager -C b diff --stat; git --no-pager show"],
    ['git log --format="%h | %s"', 'git --no-pager log --format="%h | %s"'],
    ["journalctl -u nginx | tail", "journalctl --no-pager -u nginx | tail"],
    ["sudo systemctl status nginx", "sudo systemctl --no-pager status nginx"],
    ["aws s3 ls", "aws --no-cli-pager s3 ls"],
    ["man tar | head", "PAGER=cat man tar | head"],
    ["gh pr list", "PAGER=cat gh pr list"],
  ])("%s prints everything at once", (command, plain) => expect(withoutPager(command, "zsh")).toBe(plain));

  it("leaves every other command as it is", () => {
    for (const command of ["git status", "git commit -m 'git log'", 'echo "; git log"', "git --no-pager log", "npm test", "cat man.txt", "systemctl --no-pager status", "legit log", "ls git log"])
      expect(withoutPager(command, "zsh")).toBe(command);
    expect(withoutPager("gh pr list", "pwsh")).toBe("gh pr list");
  });
});

describe("a command with an exit in it", () => {
  it("keeps it from the shell that somebody works in", () => {
    expect(sparingShell("npm test || exit 1", "zsh")).toBe("(npm test || exit 1)");
    expect(sparingShell("if [ -f a ]; then exit 2; fi # done", "bash")).toBe("true && (if [ -f a ]; then exit 2; fi # done\n)");
    expect(sparingShell("cd a\nexit 1", "zsh")).toBe("(cd a\nexit 1\n)");
    expect(sparingShell("echo it's; exit 1", "fish")).toBe("fish -c 'echo it\\'s; exit 1'");
    expect(sparingShell("if (!$?) { exit 3 }", "pwsh")).toBe("pwsh -NoProfile -Command 'if (!$?) { exit 3 }'");
    expect(sparingShell("npm test || exit 1", "tcsh")).toBe("npm test || exit 1");
  });

  it("leaves every other command as it is", () => {
    for (const command of ["npm test", "echo 'exit 1'", 'sh -c "exit 3"', "grep exit src/a.ts", "node -e 'process.exit(1)'", "git commit -m \"exit; early\"", "exiftool a.jpg", "tail exit.log"])
      expect(sparingShell(command, "zsh")).toBe(command);
  });
});

describe("a line on its way to the shell", () => {
  it.each([
    "cp ./notes.txt backup",
    "mv ~/a.txt b.txt",
    "ln -s /usr/local/bin/x y",
    "diff ./a b",
    "rsync -a ./src host:dest",
    "docker run -v /tmp:/tmp ubuntu bash",
    "python3 ./x.py input output",
    "echo a   b",
    " export TOKEN=1",
    "echo upper\necho lower",
    "cat <<EOF\n\tIt’s “quoted”\nEOF",
    'git commit -m "it’s “done” — really"',
    "echo don’t",
    "cd",
    "cd ..",
    "cd -",
    "cd /usr/local/bin",
    "cd my folder",
    "cd /a\\ b",
    'cd "/a b"',
    "cd '/a b'",
    "cd /a b && ls",
    "cd $HOME/a b",
    "cd /a b*",
    "cd /a # the first one",
  ])("stays as it is: %j", (line) => expect(asCommand(line)).toBe(line));

  it.each([
    ["cd /Users/me/Application Support", 'cd "/Users/me/Application Support"'],
    ["cd /Volumes/Somebody's Disk/a  b", `cd "/Volumes/Somebody's Disk/a  b"`],
    ["cd /Volumes/Somebody's", `cd "/Volumes/Somebody's"`],
    ["cd ~/My Folder ", 'cd ~/"My Folder"'],
    ["cd ../Other Things", 'cd "../Other Things"'],
    ["pushd C:\\Program Files\\Git", 'pushd "C:\\Program Files\\Git"'],
  ])("%j goes to one folder", (line, command) => expect(asCommand(line)).toBe(command));

  it.each([
    ["git commit -m “say hello”", 'git commit -m "say hello"'],
    ["echo ‘one two’", "echo 'one two'"],
    ["npm install —save-dev vite", "npm install --save-dev vite"],
    ["git commit -m “don’t — ever”", 'git commit -m "don’t — ever"'],
  ])("%j has the signs that were typed", (line, command) => expect(asCommand(line)).toBe(command));
});

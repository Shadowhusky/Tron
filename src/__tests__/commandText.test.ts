import { describe, expect, it } from "vitest";
import { asCommand } from "../utils/commandText";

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

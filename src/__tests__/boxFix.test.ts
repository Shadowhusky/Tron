import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { findFix, needsFixing, type Surroundings } from "../features/box/fix";
import { readFixedCommand } from "../features/box/lookup";
import type { Block } from "../services/blocks";
import { invalidateScannedCommands, loadScannedCommands } from "../utils/commandClassifier";

const block = (command: string, output: string, exitCode = 1, cwd = "/work/shop"): Block => ({
  id: "1-1", command, output, exitCode, cwd, startedAt: 0, finishedAt: 1, open: false,
});
const missing = (word: string) => `zsh: command not found: ${word}\r\n`;

const FOLDERS: Record<string, string[]> = {
  "/work/shop": ["src/", "Downloads/", "My Pictures/", "package.json", "build.sh", "notes.md"],
  "/work/shop/src": ["cart/", "cart.ts"],
  "/home/mo": ["Documents/", "Desktop/"],
  "/": ["work/", "home/"],
  "/work": ["shop/", "shop-old/"],
};
const around = (more: Partial<Surroundings> = {}): Surroundings => ({
  earlier: ["git status", "git checkout main", "git push origin main", "npm run build", "npm install react", "make test", "ssh prod", "docker images"],
  here: true,
  home: async () => "/home/mo",
  exists: vi.fn(async (name: string) => name !== "python" && name !== "yarn"),
  list: async (folder) => FOLDERS[path.posix.normalize(folder)]?.map((name) => ({ name: name.replace("/", ""), isDirectory: name.endsWith("/") })) ?? null,
  ...more,
});
const fix = (b: Block, more?: Partial<Surroundings>) => findFix(b, around(more));

beforeEach(() => invalidateScannedCommands());

describe("needsFixing", () => {
  it("leaves alone what was ended on purpose", () => {
    for (const code of [0, -1, 130, 141, 143, 146, 148]) expect(needsFixing(block("npm run dev", "x", code))).toBe(false);
    expect(needsFixing(block("npm run dev", "ready\r\n^C\r\nnpm error signal SIGINT\r\n", 1))).toBe(false);
  });

  it("takes an answer for an answer", () => {
    expect(needsFixing(block("ps aux | grep -c nothing", "0\r\n"))).toBe(false);
    expect(needsFixing(block("/usr/bin/grep x file", ""))).toBe(false);
    expect(needsFixing(block("git grep nothing", ""))).toBe(false);
    expect(needsFixing(block("diff a b", "1c1\r\n< a\r\n---\r\n> b\r\n"))).toBe(false);
    expect(needsFixing(block("grep x nowhere", "grep: nowhere: No such file or directory\r\n", 2))).toBe(true);
  });

  it("does not blame a shell for the last command that ran inside", () => {
    expect(needsFixing(block("ssh prod", "logout\r\n", 1))).toBe(false);
    expect(needsFixing(block("ssh prod", "Connection refused\r\n", 255))).toBe(true);
    expect(needsFixing(block("zsh", "", 127))).toBe(false);
    expect(needsFixing(block("bash deploy.sh", "missing key\r\n", 2))).toBe(true);
  });

  it("knows a real failure", () => {
    expect(needsFixing(block("npm test", "1 failed\r\n"))).toBe(true);
    expect(needsFixing(block("curl -s localhost:3000", "", 7))).toBe(true);
  });
});

describe("a program this computer does not have", () => {
  it.each([
    ["gti status", "gti", "git status"],
    ["FOO=1 gti status", "gti", "FOO=1 git status"],
    ["ps aux | gerp node", "gerp", "ps aux | grep node"],
    ["cd.. && ls", "cd..", "cd .. && ls"],
    ["dokcer images", "dokcer", "docker images"],
    ["gti commit -m 'fix the cart in the shop'", "gti", "git commit -m 'fix the cart in the shop'"],
    // Only the numbered one is there.
    ["pyhton app.py", "pyhton", "python3 app.py"],
    ["python app.py", "python", "python3 app.py"],
  ])("%s", async (command, word, right) => {
    expect(await fix(block(command, missing(word), 127))).toBe(right);
  });

  it("keeps sudo where it was and never brings it in", async () => {
    expect(await fix(block("sudo gti pull", "sudo: gti: command not found\r\n"))).toBe("sudo git pull");
    expect(await fix(block("suod reboot", missing("suod"), 127))).toBeNull();
  });

  it("only offers what is installed", async () => {
    expect(await fix(block("yran add x", missing("yran"), 127))).toBeNull();
    const exists = vi.fn(async () => true);
    loadScannedCommands(["wrangler"]);
    expect(await fix(block("wranlger dev", missing("wranlger"), 127), { exists })).toBe("wrangler dev");
    expect(exists).not.toHaveBeenCalled();
    // The scan was made on this computer. Another one is asked.
    expect(await fix(block("gti status", missing("gti"), 127), { here: false, exists })).toBe("git status");
    expect(exists).toHaveBeenCalledWith("git");
  });

  it("does not turn a missing program or a sentence into something else", async () => {
    expect(await fix(block("htop", missing("htop"), 127))).toBeNull();
    expect(await fix(block("whats the time in the office", missing("whats"), 127))).toBeNull();
    expect(await fix(block("npm run dev", "> vite\r\nsh: vite: command not found\r\n", 127))).toBeNull();
    expect(await fix(block("start server", missing("start"), 127))).toBeNull();
  });

  it("finds a misspelt script", async () => {
    expect(await fix(block("./biuld.sh --fast", "zsh: no such file or directory: ./biuld.sh\r\n", 127))).toBe("./build.sh --fast");
  });
});

describe("an argument the program does not know", () => {
  // Real answers of git 2.50, gh, kubectl, pip and uv.
  it.each([
    ["git stauts", "git: 'stauts' is not a git command. See 'git --help'.\n\nThe most similar command is\n\tstatus\n", "git status"],
    ["git stauts", "git: 'stauts' ist kein Git-Befehl. Siehe 'git --help'.\n\nDer ähnlichste Befehl ist\n\tstatus\n", "git status"],
    ["git commit --amned", "error: unknown option `amned'\nusage: git commit [-a | --interactive] [-v] [--amend]\n                  [--dry-run]", "git commit --amend"],
    ["gh prs", 'unknown command "prs" for "gh"\n\nDid you mean this?\n\torg\n\tpr\n\nUsage:  gh <command> <subcommand> [flags]\n', "gh pr"],
    ["kubectl gte pods", 'error: unknown command "gte" for "kubectl"\n\nDid you mean this?\n\tget\n', "kubectl get pods"],
    ["pip3 isntall flask", 'ERROR: unknown command "isntall" - maybe you meant "install"\n', "pip3 install flask"],
    ["uv pip isntall x", "error: unrecognized subcommand 'isntall'\n\n  tip: some similar subcommands exist: 'list', 'uninstall', 'install'\n", "uv pip install x"],
  ])("takes the word of the program: %s", async (command, said, right) => {
    expect(await fix(block(command, said.replace(/\n/g, "\r\n")), { earlier: [] })).toBe(right);
  });

  it.each([
    ["npm run biuld", 'npm error Missing script: "biuld"\n', "npm run build"],
    ["git checkout mian", "error: pathspec 'mian' did not match any file(s) known to git\n", "git checkout main"],
    ["git push orign main", "fatal: 'orign' does not appear to be a git repository\n", "git push origin main"],
    ["make tset", "make: *** No rule to make target `tset'.  Stop.\n", "make test"],
    ["ssh prdo", "ssh: Could not resolve hostname prdo: nodename nor servname provided\n", "ssh prod"],
    ["docker imagse", "docker: 'imagse' is not a docker command.\nSee 'docker --help'\n", "docker images"],
  ])("goes by what was typed before: %s", async (command, said, right) => {
    expect(await fix(block(command, said))).toBe(right);
  });

  it("finds the file", async () => {
    expect(await fix(block("cat src/crat.ts", "cat: src/crat.ts: No such file or directory\n"))).toBe("cat src/cart.ts");
    expect(await fix(block("rm ntoes.md", "rm: ntoes.md: No such file or directory\n"))).toBeNull();
  });

  it("does not touch a word that failing code is about", async () => {
    const said = "\n> shop@1.0.0 build\n> tsc\n\nsrc/a.ts(3,1): error TS2552: Cannot find name 'build'. Did you mean 'builds'?\n";
    expect(await fix(block("npm run build", said, 2))).toBeNull();
  });
});

describe("a folder that is not there", () => {
  const cd = (typed: string, cwd?: string) => fix(block(`cd ${typed}`, `cd: no such file or directory: ${typed}\r\n`, 1, cwd));
  it("puts every part right", async () => {
    expect(await cd("Dowloads")).toBe("cd Downloads");
    expect(await cd("downlaods/")).toBe("cd Downloads/");
    expect(await cd("~/Documnets")).toBe("cd ~/Documents");
    expect(await cd("../shpo/scr/crat")).toBe("cd ../shop/src/cart");
    expect(await cd("/wrok/shop")).toBe("cd /work/shop");
  });

  it("keeps what the shell would read", async () => {
    expect(await cd('"My Pictrues"')).toBe('cd "My Pictures"');
    expect(await cd("My\\ Pictrues")).toBe("cd My\\ Pictures");
  });

  it("says nothing when it cannot know", async () => {
    expect(await cd("elsewhere")).toBeNull();
    expect(await cd("Dowloads", "/gone")).toBeNull();
    expect(await cd("$OLD")).toBeNull();
    expect(await cd("ntoes.md")).toBeNull();
    // It worked, what came after it did not.
    expect(await fix(block("cd src && false", "", 1, "/work/shop/src"))).toBeNull();
  });
});

describe("in PowerShell", () => {
  const HERE = "C:\\work\\shop";
  const there: Partial<Surroundings> = {
    home: async () => "C:\\Users\\mo",
    list: async (folder) => FOLDERS[path.win32.normalize(folder).replace(/^C:/, "").replace("\\Users\\", "\\home\\").replaceAll("\\", "/")]?.map((name) => ({ name: name.replace("/", ""), isDirectory: name.endsWith("/") })) ?? null,
  };
  const at = (command: string, said: string) => fix(block(command, said.replaceAll("\n", "\r\n"), 1, HERE), there);

  it("finds the program that was meant, in the words of either version and in Chinese", async () => {
    for (const said of [
      "gti: \x1b[31;1mThe term 'gti' is not recognized as a name of a cmdlet, function, script file, or executable program.\nCheck the spelling of the name, or if a path was included, verify that the path is correct and try again.\x1b[0m\n",
      "gti : The term 'gti' is not recognized as the name of a cmdlet, function, script file, or operable program. Check the spelling of the name.\nAt line:1 char:1\n+ gti status\n+ ~~~\n    + CategoryInfo          : ObjectNotFound: (gti:String) [], CommandNotFoundException\n    + FullyQualifiedErrorId : CommandNotFoundException\n",
      "gti : 无法将“gti”项识别为 cmdlet、函数、脚本文件或可运行程序的名称。请检查名称的拼写。\n所在位置 行:1 字符: 1\n+ gti status\n",
    ]) expect(await at("gti status", said)).toBe("git status");
  });

  it("puts a folder right, with the slashes that were typed", async () => {
    const said = (typed: string) => `Set-Location: \x1b[31;1mCannot find path 'C:\\work\\shop\\${typed}' because it does not exist.\x1b[0m\n`;
    expect(await at("cd Dowloads", said("Dowloads"))).toBe("cd Downloads");
    expect(await at("cd scr\\crat", said("scr\\crat"))).toBe("cd src\\cart");
    expect(await at("cd ..\\shpo", said("shpo"))).toBe("cd ..\\shop");
    expect(await at("cd C:\\wrok\\shop", said("x"))).toBe("cd C:\\work\\shop");
    expect(await at("cd ~/Documnets", said("x"))).toBe("cd ~/Documents");
    expect(await at("cd My` Pictrues", said("My Pictrues"))).toBe("cd My` Pictures");
    expect(await at("cd 'My Pictrues'", "cd : Cannot find path 'C:\\work\\shop\\My Pictrues' because it does not exist.\nAt line:1 char:1\n")).toBe("cd 'My Pictures'");
  });

  it("finds a misspelt script", async () => {
    expect(await at(".\\biuld.sh", ".\\biuld.sh: The term '.\\biuld.sh' is not recognized as a name of a cmdlet, function, script file, or executable program.\n")).toBe(".\\build.sh");
  });
});

describe("what a model makes of it", () => {
  const read = (answer: string, failed = "npm install") => readFixedCommand(answer, failed);
  it("reads the command, however it is wrapped", () => {
    const right = { command: "npm install --legacy-peer-deps", about: "Two versions of React." };
    expect(read("COMMAND: npm install --legacy-peer-deps\nTEXT: Two versions of React.")).toEqual(right);
    expect(read("<think>hm</think>COMMAND: `npm install --legacy-peer-deps`\nTEXT: Two versions of React.")).toEqual(right);
  });

  it("takes no command that needs more rights, and not the same one again", () => {
    expect(read("COMMAND: sudo npm install\nTEXT: No permission.")).toEqual({ command: "", about: "No permission." });
    expect(read("COMMAND: cd /etc && sudo tee x\nTEXT: No.")?.command).toBe("");
    expect(read("COMMAND: sudo apt install jq\nTEXT: Missing.", "sudo jq .")?.command).toBe("sudo apt install jq");
    expect(read("COMMAND: npm install\nTEXT: Try again.")).toEqual({ command: "", about: "Try again." });
  });

  it("does not run a sentence", () => {
    expect(read("The port is already in use by another server.")).toEqual({ command: "", about: "The port is already in use by another server." });
  });
});

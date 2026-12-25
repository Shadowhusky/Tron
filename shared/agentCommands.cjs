// What somebody can call in Claude Code or Codex with a slash: their own skills and commands, those of the project and of
// plugins, and some that are always there. Both look for them in the same places every time they start, see
// code.claude.com/docs/en/skills and learn.chatgpt.com/docs/build-skills.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { foldersOf } = require("./project.cjs");

/** So much of a file has everything that it says about itself. */
const HEAD = 8 * 1024;
const LONGEST = 240;
const MOST = 600;

/** `[name, what it does, what can follow it]`. The answer to one `ON_SCREEN` stands in the terminal and nowhere else. */
const CLAUDE = [
  ["clear", "Begin a new conversation"],
  ["compact", "Shorten the context", "[what to keep]"],
  ["plan", "Plan before anything is changed", "[what to do]"],
  ["code-review", "Look for bugs in what has changed", "[level] [target]"],
  ["security-review", "Look for weak spots on this branch"],
  ["simplify", "Tidy up the code that has changed", "[target]"],
  ["init", "Write a CLAUDE.md for this project"],
  ["goal", "Work towards a goal until it is reached", "[goal]"],
  ["loop", "Repeat a request every so often", "[interval] [request]"],
];
const CLAUDE_ON_SCREEN = [
  ["model", "Choose another model", "[model]"],
  ["effort", "Choose how much it thinks", "[level]"],
  ["context", "Show what fills the context"],
  ["usage", "Show costs, limits and activity"],
  ["resume", "Go on with another conversation"],
  ["rewind", "Take back a part of the conversation or its changes"],
  ["diff", "Show what has changed"],
  ["permissions", "Choose what it may do without asking"],
  ["mcp", "Tools of other programs"],
  ["status", "Show version, model and account"],
  ["help", "Show all commands"],
];
const CODEX = [
  ["clear", "Begin a new conversation", "[name]"],
  ["compact", "Shorten the context"],
  ["plan", "Plan before anything is changed", "[what to do]"],
  ["goal", "Work towards a goal until it is reached", "[goal]"],
  ["init", "Write an AGENTS.md for this project"],
];
const CODEX_ON_SCREEN = [
  ["model", "Choose another model", "[model]"],
  ["review", "Look for bugs in what has changed", "[what to look for]"],
  ["permissions", "Choose what it may do without asking"],
  ["diff", "Show what has changed"],
  ["resume", "Go on with another conversation"],
  ["status", "Show model, permissions and use"],
  ["usage", "Show the activity of the account"],
  ["ps", "Show what runs in the background"],
  ["mcp", "Tools of other programs"],
];
const always = (lists) => lists.flatMap((list, i) => list.map(([name, about, hint]) => ({ name: `/${name}`, about, ...(hint && { hint }), ...(i && { onScreen: true }) })));
const ALWAYS = { claude: always([CLAUDE, CLAUDE_ON_SCREEN]), codex: always([CODEX, CODEX_ON_SCREEN]) };

const list = (folder) => fs.promises.readdir(folder, { withFileTypes: true }).catch(() => []);
const readJson = (file) => fs.promises.readFile(file, "utf8").then(JSON.parse).catch(() => ({}));
async function headOf(file) {
  const handle = await fs.promises.open(file).catch(() => null);
  try {
    const { buffer, bytesRead } = (await handle?.read(Buffer.alloc(HEAD), 0, HEAD, 0)) ?? {};
    return buffer ? buffer.toString("utf8", 0, bytesRead) : null;
  } catch {
    return null;
  } finally {
    await handle?.close();
  }
}

const oneLine = (text) => text.replace(/\s+/g, " ").trim();
/** Plain, in quotes, or in lines of its own below `>` or `|`. */
function valueOf(first, more) {
  const text = oneLine(/^[>|][+\-\d]*\s*$/.test(first) ? more : `${first} ${more}`);
  if (/^".*"$/.test(text)) {
    try {
      return JSON.parse(text);
    } catch {
      return text.slice(1, -1);
    }
  }
  return /^'.*'$/.test(text) ? text.slice(1, -1).replaceAll("''", "'") : text;
}
/** What a file says about itself between its first two lines of dashes, and else in its first line of text. */
function aboutIn(text) {
  const [head, said = ""] = /^---[ \t]*\r?\n([^]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text) ?? [""];
  const fields = Object.fromEntries([...said.matchAll(/^([\w-]+):[ \t]*(.*)((?:\r?\n(?:[ \t].*)?(?=\r?\n|$))*)/gm)].map(([, name, first, more]) => [name, valueOf(first, more)]));
  const words = text.slice(head.length).split("\n").map((line) => line.replace(/^#+\s*/, "").trim()).find(Boolean) ?? "";
  return { ...fields, description: fields.description || words };
}

/** Whoever calls it types the name, so it has no blanks and nothing that cannot be seen. */
const canBeTyped = (name) => /^[^\s<>\p{C}]+$/u.test(name);
const isNo = (value) => /^(?:false|no|off|0)$/i.test(value ?? "");
const cut = (text) => (text.length > LONGEST ? `${text.slice(0, LONGEST)}…` : text);
/** One file, as somebody can call it. Null where it is not meant for that. */
async function commandIn(file, nameFor) {
  const text = await headOf(file);
  if (text === null) return null;
  const about = aboutIn(text);
  const name = nameFor(about);
  if (isNo(about["user-invocable"]) || !canBeTyped(name)) return null;
  return { name, about: cut(oneLine(about.description)), ...(about["argument-hint"] && { hint: cut(about["argument-hint"]) }) };
}
const all = async (commands) => (await Promise.all(commands)).flat().filter(Boolean);

/** Each folder there has a SKILL.md. It is called by the name in it, or by that of its folder. */
const skillsIn = async (folder, sign) =>
  all((await list(folder)).map((one) => commandIn(path.join(folder, one.name, "SKILL.md"), ({ name }) => sign + (name || one.name))));
/** Each text there is one. What is in a folder has its name in front. */
const commandsIn = async (folder, sign, depth = 3) =>
  all((await list(folder)).map((one) => {
    const at = path.join(folder, one.name);
    if (one.isDirectory()) return depth ? commandsIn(at, `${sign}${one.name}:`, depth - 1) : [];
    return one.name.endsWith(".md") ? commandIn(at, () => sign + one.name.slice(0, -3)) : null;
  }));

const several = (paths) => (typeof paths === "string" ? [paths] : Array.isArray(paths) ? paths : []);
/** A plugin says in its manifest what it is called, and can name other places for what it brings. */
async function pluginIn(folder, id) {
  const { name = id.split("@")[0], commands, skills } = await readJson(path.join(folder, ".claude-plugin", "plugin.json"));
  const inside = (paths) => paths.map((one) => path.join(folder, one));
  const files = (places) => all(places.map((at) => (at.endsWith(".md") ? commandIn(at, () => `/${name}:${path.basename(at, ".md")}`) : commandsIn(at, `/${name}:`))));
  return all([
    ...inside(["skills", ...several(skills)]).map((at) => skillsIn(at, `/${name}:`)),
    files(inside(commands ? several(commands) : ["commands"])),
  ]);
}

/** The first one of a name holds, as it does in Claude Code. */
const once = (commands) => [...new Map([...commands].reverse().map((one) => [one.name, one])).values()].reverse().slice(0, MOST);

async function forClaude({ cwd, home = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude") }) {
  const project = (await foldersOf(cwd)).map((folder) => path.join(folder, ".claude")).reverse();
  const places = [home, ...project.filter((folder) => folder !== home)];
  const settings = await Promise.all([path.join(home, "settings.json"), ...[...project].reverse().flatMap((at) => [path.join(at, "settings.json"), path.join(at, "settings.local.json")])].map(readJson));
  const merged = (field) => Object.assign({}, ...settings.map((one) => one?.[field]));
  const [isOn, overrides] = [merged("enabledPlugins"), merged("skillOverrides")];
  const { plugins = {} } = await readJson(path.join(home, "plugins", "installed_plugins.json"));
  const installed = Object.entries(plugins).flatMap(([id, places]) => (isOn[id] === true ? [places].flat().slice(-1).map(({ installPath }) => [installPath, id]) : []));
  const own = await all([
    ...places.map((at) => skillsIn(path.join(at, "skills"), "/")),
    ...places.map((at) => commandsIn(path.join(at, "commands"), "/")),
  ]);
  const brought = await all(installed.map(([folder, id]) => (folder ? pluginIn(folder, id) : [])));
  return once([...own.filter(({ name }) => overrides[name.slice(1)] !== "off"), ...ALWAYS.claude, ...brought]);
}

/** Skills that somebody has switched off in the settings of Codex, by their name or by where they are. */
const switchedOff = (settings) =>
  [...settings.matchAll(/^\[\[skills\.config\]\]([^[]*)/gm)].flatMap(([, one]) => (/^\s*enabled\s*=\s*false/m.test(one) ? [/^\s*(?:name|path)\s*=\s*["'](.+?)["']/m.exec(one)?.[1]] : []));

async function forCodex({ cwd, home = process.env.CODEX_HOME || path.join(os.homedir(), ".codex") }) {
  const project = (await foldersOf(cwd)).reverse();
  const places = [...project.map((at) => path.join(at, ".agents", "skills")), path.join(os.homedir(), ".agents", "skills"), path.join(home, "skills"), path.join(home, "skills", ".system"), "/etc/codex/skills"];
  const off = switchedOff(await fs.promises.readFile(path.join(home, "config.toml"), "utf8").catch(() => ""));
  const skills = await all([...new Set(places)].map((at) => skillsIn(at, "$")));
  const prompts = (await commandsIn(path.join(home, "prompts"), "/prompts:", 0));
  return once([...skills.filter(({ name }) => !off.some((one) => one === name.slice(1) || path.basename(path.dirname(one ?? "")) === name.slice(1))), ...prompts, ...ALWAYS.codex]);
}

module.exports = { forClaude, forCodex };

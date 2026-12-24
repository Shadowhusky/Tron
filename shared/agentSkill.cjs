// Tells Claude Code, Codex and others how to use the `tron` command, with a skill in the folders that they read. It is
// only there when somebody has turned that on.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { writeFile } = require("./files.cjs");
const { loginVariables } = require("./loginShell.cjs");

/** What only our file has. Another skill of that name is left alone. */
const SIGN = "<!-- Written by Tron";

const SKILL = `---
name: tron
description: Open terminals beside your own in Tron, read them and wait for them. Use it for a dev server, a watcher, a long build or another agent that should go on while you do something else, and to show the person a file or a page. Works where the variable TRON_PANE is set.
---

${SIGN}, which keeps it up to date. To remove it, turn it off in the settings of Tron, under Agent. -->

# Terminals beside yours

You run in a terminal of Tron, an app that the person has open in front of them. With the \`tron\` command you open more
terminals there. They stand below your session in the sidebar, and the person can see and use them.

\`\`\`
tron run --name server --until "ready in" "npm run dev"    # starts it, and waits until this text shows
tron read server                                           # what it shows now
tron run --wait "npm test"                                 # waits for the end, prints the output, ends with its code
tron run --name docs "claude 'Write the docs for src/api'" # another agent
tron wait docs                                             # until it has finished its turn
tron type docs "Cover the errors too"                      # its next message
tron press server ctrl+c
tron close server
tron open src/app.ts:42                                    # shows the person a file, or a page
\`\`\`

- Commands that end soon belong in your own tool. A terminal is for what keeps running, and for what the person should watch.
- The person is asked before a command runs or a text is typed there, so say what you are about to do. When they say no, do not try it another way.
- After 100 seconds the command stops waiting and ends with the code 124. The program goes on. Wait again with \`tron wait\`.
- Close the terminals that nobody needs any more.
- \`tron help\` has the rest. Where \`TRON_PANE\` is not set you are not in Tron, and do without all this.
`;

const skillIn = (folder) => path.join(folder, "skills", "tron", "SKILL.md");
/** Most agents read this one. */
const shared = () => skillIn(path.join(os.homedir(), ".agents"));

/** Claude Code has a folder of its own, which some people keep somewhere else. */
async function skills() {
  const claude = process.env.CLAUDE_CONFIG_DIR || (await loginVariables()).CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude");
  return [shared(), ...(fs.existsSync(claude) ? [skillIn(claude)] : [])];
}

function read(file) {
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    return null;
  }
}

const folderOf = (file) => path.dirname(path.dirname(file)).replace(os.homedir(), "~");

/** Whether agents know the command, and the folders where somebody else has put another skill of that name. */
async function agentSkill() {
  const found = (await skills()).map((file) => ({ file, text: read(file) })).filter(({ text }) => text !== null);
  return { on: found.some(({ text }) => text.includes(SIGN)), others: found.filter(({ text }) => !text.includes(SIGN)).map(({ file }) => folderOf(file)) };
}

async function setAgentSkill(on) {
  for (const file of await skills()) {
    const text = read(file);
    if (text !== null && !text.includes(SIGN)) continue;
    if (on && text !== SKILL) writeFile(file, SKILL);
    if (on || text === null) continue;
    fs.rmSync(file, { force: true });
    // Whatever else somebody has put there stays.
    if (!fs.readdirSync(path.dirname(file)).length) fs.rmdirSync(path.dirname(file));
  }
  return agentSkill();
}

/** Brings what an older Tron has written up to date, and gives it to an agent that came later. */
async function renewAgentSkill() {
  if (read(shared())?.includes(SIGN)) await setAgentSkill(true);
}

module.exports = { agentSkill, setAgentSkill, renewAgentSkill };

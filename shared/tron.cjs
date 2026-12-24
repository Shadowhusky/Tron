// The `tron` command. It hands on what was typed to the Tron whose terminal it runs in, see tronCommand.cjs.
const net = require("node:net");
const { asWord, shellKind } = require("./shellIntegration.cjs");

const NOT_IN_TRON = 4;
const USAGE = `tron opens terminals beside this one, and reads and controls them.

  tron run [options] COMMAND   Runs a command in a terminal of its own, which gets a number.
      --wait                   Waits until it has ended, prints what it said, and ends with its code.
      --until TEXT             Waits until this text shows, for example "ready" of a server.
      --name NAME              What the terminal is called.
      --beside                 Next to this terminal, instead of as a session of its own.
  tron read N [--lines 60]     What terminal N shows.
  tron wait N [--until TEXT]   Waits until its command has ended, or an agent there has finished its turn.
  tron type N TEXT             Types a text there, with Return. --no-return leaves that out.
  tron press N KEY...          Such as ctrl+c, up, escape, enter.
  tron list                    The terminals that were opened from here.
  tron close N
  tron open FILE[:LINE]        Shows a file in Tron, or a page: tron open http://localhost:3000

  --timeout SECONDS            For --wait, --until and wait. After 100 the command ends with code 124, and the
                               program goes on. Wait for it again with: tron wait N

Everything else in Tron belongs to the person who uses it, and cannot be reached from here. Tron asks them before a
command runs, a text is typed or a page is opened, so say what you are about to do.`;

const FLAGS = { "--wait": "waits", "--beside": "beside", "--no-return": "stays" };
const VALUES = { "--until": "until", "--name": "name", "--lines": "lines", "--timeout": "timeout" };

/** One word is a line for the shell, several are the words of a command, as they were quoted here. */
function asLine(words) {
  const kind = process.platform === "win32" ? "pwsh" : shellKind(process.env.SHELL ?? "") || "bash";
  return words.map((word) => asWord(word, kind)).join(" ");
}

/** Options may stand before the command or the text, and everything from there on belongs to that. */
function parse([does = "help", ...words]) {
  if (/^(?:help|--help|-h)$/.test(does) || words.length === 1 && /^(?:--help|-h)$/.test(words[0])) return { does: "help" };
  const request = { does, cwd: process.cwd() };
  const rest = [];
  // Of a terminal its number comes first, and options may follow it.
  const first = does === "run" ? 0 : 1;
  while (words.length) {
    const [word] = words;
    const [name, value] = word.split(/=([^]*)/);
    if (rest.length > first && !/^--/.test(word)) break;
    if (word === "--") {
      words.shift();
      break;
    }
    if (FLAGS[word]) request[FLAGS[words.shift()]] = true;
    else if (VALUES[name]) {
      words.shift();
      request[VALUES[name]] = value ?? words.shift();
    } else if (rest.length < first && !word.startsWith("--")) rest.push(words.shift());
    else if (word.startsWith("--") && does !== "type") return { problem: `There is no option ${name}. See: tron help` };
    else break;
  }
  for (const number of ["lines", "timeout"]) {
    if (request[number] === undefined) continue;
    request[number] = Number(request[number]);
    if (!(request[number] > 0)) return { problem: `--${number} takes a number.` };
  }
  const line = words.join(" ");
  if (does === "run") return { ...request, command: words.length > 1 ? asLine(words) : line };
  // The shell of Git on Windows writes C:\ as /c/.
  if (does === "open") return { ...request, place: [...rest, ...words].join(" ").replace(/^\/([a-z])\//i, (path, disk) => (process.platform === "win32" ? `${disk}:/` : path)) };
  if (does === "type") return line ? { ...request, which: rest[0], text: line, isDone: !request.stays } : { problem: "Say what to type, such as: tron type 1 yes" };
  if (does === "press") return words.length ? { ...request, which: rest[0], keys: words } : { problem: "Say which key, such as: tron press 1 ctrl+c" };
  return { ...request, which: rest[0] };
}

function ask(request) {
  const { TRON_DOOR: door, TRON_PANE: pane } = process.env;
  if (!door || !pane) {
    console.error("This is no terminal of Tron, so there is nothing to open one beside.");
    return void (process.exitCode = NOT_IN_TRON);
  }
  let said = "";
  let isOver = false;
  const hear = (line) => {
    const { note, text, error, code } = JSON.parse(line);
    if (note) return console.error(note);
    isOver = true;
    if (text) console.log(text);
    if (error) console.error(error);
    process.exitCode = code;
  };
  const tron = net.connect(door, () => tron.write(`${JSON.stringify({ ...request, pane })}\n`));
  tron.setEncoding("utf8").on("data", (part) => {
    const lines = (said + part).split("\n");
    said = lines.pop();
    for (const line of lines) hear(line);
  });
  const lost = (error) => {
    if (isOver) return;
    isOver = true;
    const isShutOut = error?.code === "EPERM" || error?.code === "EACCES";
    console.error(isShutOut ? "This command was not allowed to reach Tron. Run it outside of the sandbox." : "Tron does not answer. It may have been restarted: open a new terminal.");
    process.exitCode = NOT_IN_TRON;
  };
  tron.on("error", lost).on("close", lost);
}

if (require.main === module) {
  const { problem, ...request } = parse(process.argv.slice(2));
  if (request.does === "help") console.log(USAGE);
  else if (problem) {
    console.error(problem);
    process.exitCode = 2;
  } else ask(request);
}

module.exports = { parse, USAGE };

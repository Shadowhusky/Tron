// What an agent in a terminal and somebody have said to each other, from the file that the agent keeps of it. Such a file
// can have gigabytes. So it is read from its end, and only what people read goes on from here.
const fs = require("node:fs");
const { conversationAmong } = require("./claudeCode.cjs");
const claudeSays = require("./claudeSays.cjs");
const codexSays = require("./codexSays.cjs");
const { programsOn, runs } = require("./programsOn.cjs");

const PIECE = 256 * 1024;
/** Read in one go. Further back one has to ask again. */
const MOST = 8 * 1024 * 1024;
/** So many requests come at once, or so many lines of one that goes on for hours. */
const REQUESTS = 3;
const LINES = 300;
const NEW_LINE = 10;

/** So much of a line tells whether it is worth reading. */
const BEGINNING = 160;
/** What the lines in these bytes say, in the language of an agent. */
function saidIn(bytes, { isOfUse, readLine }) {
  const said = [];
  for (let from = 0, to; (to = bytes.indexOf(NEW_LINE, from)) >= 0; from = to + 1) {
    if (!isOfUse(bytes.toString("latin1", from, Math.min(to, from + BEGINNING)))) continue;
    try {
      said.push(...readLine(bytes.toString("utf8", from, to)));
    } catch {
      // Half a line, or a new version writes something in another way. Everything else can still be read.
    }
  }
  return said;
}

async function readBetween(file, from, to) {
  const handle = await fs.promises.open(file, "r");
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(Math.max(0, to - from)), 0, Math.max(0, to - from), from);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

/**
 * The last requests before `end` with everything that followed them, and where that begins. It reads pieces that grow
 * until there are enough. A single line can have megabytes, when a picture stands in it.
 */
async function readBefore(file, end, language) {
  let bytes = Buffer.alloc(0);
  let from = end;
  let found = { from: end, to: end, said: [] };
  for (let piece = PIECE; from > 0 && end - from < MOST; piece *= 2) {
    const next = Math.max(0, from - piece);
    bytes = Buffer.concat([await readBetween(file, next, from), bytes]);
    from = next;
    const start = from ? bytes.indexOf(NEW_LINE) + 1 : 0;
    const stop = bytes.lastIndexOf(NEW_LINE) + 1;
    // Nothing whole yet, but the next look goes on before it.
    if ((from && !start) || stop <= start) found = { from, to: end, said: [] };
    else found = { from: from + start, to: from + stop, said: saidIn(bytes.subarray(start, stop), language) };
    if (found.said.length >= LINES || found.said.filter(({ asks }) => asks).length >= REQUESTS) break;
  }
  return found;
}

/** What was added since, as far as its lines are whole. */
async function readAfter(file, from, language) {
  const { size } = await fs.promises.stat(file);
  const bytes = await readBetween(file, from, Math.min(size, from + MOST));
  const stop = bytes.lastIndexOf(NEW_LINE) + 1;
  // A line that is longer than that is passed over, and its rest says nothing.
  if (!stop && bytes.length === MOST) return { to: from + MOST, said: [] };
  return { to: from + stop, said: saidIn(bytes.subarray(0, stop), language) };
}

/** So long nothing is asked again where no conversation was found. The system needs a moment to list the programs of a terminal. */
const NOTHING_MS = 8_000;

/** What the agents in terminals and somebody say to each other. `find(id)` gives the shell of a session, or a promise of it. */
class Transcripts {
  #find;
  /** The agent that was found last in each session, or when nothing was found. */
  #known = new Map();

  constructor(find) {
    this.#find = find;
  }

  /** Which conversation the agent in a terminal has now, and where it is kept. It says or notes that itself, and can begin another at any time. */
  async #conversation(id) {
    const { pid, ptsName, reports = [] } = (await this.#find(id)) ?? {};
    if (!pid) return null;
    const codex = await codexSays.conversationAmong(reports.filter((report) => runs(report.pid)));
    if (codex) return { ...codex, language: codexSays };
    const { shell, agent, at } = this.#known.get(id) ?? {};
    if (shell === pid && !agent && Date.now() - at < NOTHING_MS) return null;
    let found = shell === pid && agent && runs(agent.pid) ? await conversationAmong([agent]) : null;
    if (!found) {
      const programs = ((await programsOn({ pid, ptsName })) ?? []).filter((program) => program.pid !== pid);
      found = await conversationAmong(programs);
      this.#known.set(id, { shell: pid, agent: found && programs.find((program) => program.pid === found.pid), at: Date.now() });
    }
    return found && { id: found.id, file: found.file, cwd: found.cwd, language: claudeSays };
  }

  /** Which of these sessions has which conversation open now: the session by the id of the conversation. */
  async openIn(ids) {
    const found = await Promise.all(ids.map(async (id) => [(await this.#conversation(id).catch(() => null))?.id, id]));
    return new Map(found.filter(([conversation]) => conversation));
  }

  /**
   * What is new since `have`, which came with the last answer: the conversation and what has been read of its file. With
   * nothing, or when the agent has another conversation by now, the end of it. `earlier` asks for what stands before.
   */
  async said(id, have, earlier = false) {
    const now = await this.#conversation(id);
    if (!now) return null;
    const { id: key, file, cwd, language } = now;
    // Nothing has been said yet.
    if (!file) return { key, cwd, from: 0, to: 0, said: [], ...(have?.key !== key && { isNew: true }) };
    const { size } = await fs.promises.stat(file);
    const isKnown = have?.key === key && Number.isInteger(have.from) && Number.isInteger(have.to) && 0 <= have.from && have.from <= have.to && have.to <= size;
    if (!isKnown) return { key, cwd, isNew: true, ...(await readBefore(file, size, language)) };
    if (earlier) return { key, cwd, to: have.to, ...pick(await readBefore(file, have.from, language)) };
    return { key, cwd, from: have.from, ...(await readAfter(file, have.to, language)) };
  }
}
const pick = ({ from, said }) => ({ from, said });

module.exports = { Transcripts, readAfter, readBefore };

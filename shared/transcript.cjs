// What an agent in a terminal and somebody have said to each other, from the file that the agent keeps of it. Such a file
// can have gigabytes. So it is read from its end, and only what people read goes on from here.
const { forClaude, forCodex } = require("./agentCommands.cjs");
const { conversationAmong, conversationIn } = require("./claudeCode.cjs");
const claudeSays = require("./claudeSays.cjs");
const codexSays = require("./codexSays.cjs");
const { HERE } = require("./disk.cjs");
const { ProjectFiles } = require("./projectFiles.cjs");
const { fromFile } = require("./saidPictures.cjs");
const { withoutMarks } = require("./saidShort.cjs");

const PIECE = 256 * 1024;
/** Read in one go. Further back one has to ask again. */
const MOST = 8 * 1024 * 1024;
/** So many requests come at once, or so many lines of one that goes on for hours. */
const REQUESTS = 3;
const LINES = 300;
const NEW_LINE = 10;

/** So much of a line tells whether it is worth reading. */
const BEGINNING = 160;
const hasPictures = ({ asks, adds = asks, got = [] }) => adds?.pictures.length > 0 || got.some(({ pictures }) => pictures);
/** What each line in these bytes says, in the language of an agent, and its place. The bytes begin at `start` in its file. */
function linesIn(bytes, { language: { isOfUse, readLine }, disk = HERE }, start) {
  const lines = [];
  for (let from = 0, to; (to = bytes.indexOf(NEW_LINE, from)) >= 0; from = to + 1) {
    if (!isOfUse(bytes.toString("latin1", from, Math.min(to, from + BEGINNING)))) continue;
    try {
      const place = start + from;
      lines.push({ place, said: readLine(bytes.toString("utf8", from, to), disk).map((one) => (hasPictures(one) ? { ...one, place } : one)) });
    } catch {
      // Half a line, or a new version writes something in another way. Everything else can still be read.
    }
  }
  return lines;
}
/** Numbers stand beside every answer, and only the last ones count. */
function lastNumbers(said) {
  const last = said.findLastIndex(({ holds }) => holds);
  return said.filter(({ holds }, at) => !holds || at === last);
}
const saidIn = (bytes, where, start) => lastNumbers(linesIn(bytes, where, start).flatMap(({ said }) => said));

const sizeOf = ({ file, disk = HERE }) => disk.sizeOf(file);
const readBetween = ({ file, disk = HERE }, from, to) => disk.read(file, from, to);

const fillsScreens = (said) => said.length >= LINES || said.filter(({ asks }) => asks).length >= REQUESTS;
/**
 * Where a conversation is kept is `{ file, language, disk }`. The last requests before `end` with everything that followed
 * them, and where that begins. It reads pieces that grow until there are enough. A single line can have megabytes, when a
 * picture stands in it.
 */
async function readBefore(where, end, isEnough = fillsScreens) {
  let bytes = Buffer.alloc(0);
  let from = end;
  let found = { from: end, to: end, said: [] };
  for (let piece = PIECE; from > 0 && end - from < MOST; piece *= 2) {
    const next = Math.max(0, from - piece);
    bytes = Buffer.concat([await readBetween(where, next, from), bytes]);
    from = next;
    const start = from ? bytes.indexOf(NEW_LINE) + 1 : 0;
    const stop = bytes.lastIndexOf(NEW_LINE) + 1;
    // Nothing whole yet, but the next look goes on before it.
    if ((from && !start) || stop <= start) found = { from, to: end, said: [] };
    else found = { from: from + start, to: from + stop, said: saidIn(bytes.subarray(start, stop), where, from + start) };
    if (isEnough(found.said, end - from)) break;
  }
  return found;
}

/** What was added since, as far as its lines are whole. `first` are the next bytes, if they are here already. */
async function readAfter(where, from, first) {
  let bytes = first ?? (await readBetween(where, from, from + PIECE));
  if (bytes.length === PIECE) bytes = Buffer.concat([bytes, await readBetween(where, from + PIECE, from + MOST)]);
  const stop = bytes.lastIndexOf(NEW_LINE) + 1;
  // A line that is longer than that is passed over, and its rest says nothing.
  if (!stop && bytes.length === MOST) return { to: from + MOST, said: [] };
  return { to: from + stop, said: saidIn(bytes.subarray(0, stop), where, from) };
}

/** The next requests from there on with everything that follows them, where the one after them begins, and whether that is the end. */
async function readOn(where, from) {
  const size = await sizeOf(where);
  let bytes = Buffer.alloc(0);
  for (let piece = PIECE; ; piece *= 2) {
    const have = from + bytes.length;
    bytes = Buffer.concat([bytes, await readBetween(where, have, Math.min(size, have + piece))]);
    const lines = linesIn(bytes, where, from);
    const next = lines.filter(({ said }) => said.some(({ asks }) => asks))[REQUESTS];
    if (next) return { to: next.place, said: lines.filter(({ place }) => place < next.place).flatMap(({ said }) => said) };
    const said = lines.flatMap((line) => line.said);
    const isEnd = have + piece >= size;
    // Nothing whole in all of that is a line with a picture. The next look goes on inside of it.
    if (isEnd || said.length >= LINES || bytes.length >= MOST) return { to: from + (bytes.lastIndexOf(NEW_LINE) + 1 || bytes.length), said, ...(isEnd && { isEnd }) };
  }
}

/** So many letters fill a row in a list, and a notification. Nobody waits for more than so many bytes to be read for it. */
const LAST = { letters: 240, whole: 40_000, bytes: 4 * 1024 * 1024 };
const wordsOf = ({ asks, adds = asks, says, fails }) => says ?? fails ?? (adds && !adds.isPlanned ? adds.text : "");
const isWords = (one) => !!wordsOf(one)?.trim();
/**
 * What was said last, from its beginning and in one line. `isAsked`: to the agent, which has not said anything since.
 * `whole`: all of it with its formatting, for whoever wants that. `isOver`: with that its turn was finished. Null when
 * it is too far back.
 */
async function readLast(where, isWhole) {
  const { from, said } = await readBefore(where, await sizeOf(where), (some, read) => read >= LAST.bytes || some.some(isWords));
  const last = said.findLast(isWords);
  if (!last) return from ? null : { text: "" };
  const text = withoutMarks(wordsOf(last)).replace(/\s+/g, " ").trim();
  return {
    text: text.length > LAST.letters ? `${text.slice(0, LAST.letters).trimEnd()}…` : text,
    ...(isWhole && { whole: wordsOf(last).trim().slice(0, LAST.whole) }),
    ...(!last.says && !last.fails && { isAsked: true }),
    ...((last.ends || said.slice(said.indexOf(last)).some(({ note }) => note === "over")) && { isOver: true }),
  };
}

/** No line is longer than that, with all of its pictures. */
const LONGEST_LINE = 64 * 1024 * 1024;
async function lineAt(where, from) {
  const pieces = [];
  for (let at = from, piece = PIECE; at - from < LONGEST_LINE; at += piece, piece *= 2) {
    const bytes = await readBetween(where, at, at + piece);
    const end = bytes.indexOf(NEW_LINE);
    pieces.push(end < 0 ? bytes : bytes.subarray(0, end));
    if (end >= 0 || bytes.length < piece) break;
  }
  return Buffer.concat(pieces);
}

const PICTURE = /^said\/([\w-]+)\/(\d{1,15})\/(\d{1,3})$/;
/** Whose picture it is, and where: `said/<conversation>/<place of its line>/<which one of that line>`. */
function partsOf(address) {
  const [, key, place, n] = PICTURE.exec(address) ?? [];
  return key ? { key, place: Number(place), n: Number(n) } : null;
}
/** The picture itself, `{ mediaType, base64 }`, or null when it is gone. */
async function pictureIn(where, { place, n }) {
  const { cwd = "", language, disk = HERE } = where;
  const picture = language.picturesIn((await lineAt(where, place)).toString("utf8"))[n];
  return picture?.path ? fromFile(disk, disk.path.resolve(cwd, picture.path)) : (picture ?? null);
}

/**
 * What was said in a conversation that need not be open: the last requests up to the line at `place`, or up to the end.
 * With `have` comes what stands behind that, or before it when `earlier`. `isEnd` says that nothing stands behind it.
 */
async function readPart({ key, cwd, ...where }, { place, have, earlier }) {
  if (have && earlier) return { key, cwd, to: have.to, ...pick(await readBefore(where, have.from)) };
  if (have) return { key, cwd, from: have.from, ...(await readOn(where, have.to)) };
  const size = await sizeOf(where);
  const end = place === undefined ? size : Math.min(size, place + (await lineAt(where, place)).length + 1);
  return { key, cwd, ...(await readBefore(where, end)), ...(end === size && { isEnd: true }) };
}

/**
 * So long nothing is asked again where no conversation was found, for the system needs a moment to list the programs of
 * a terminal. Where something was typed or has begun just now that may be an agent, so then it is asked sooner.
 */
const NOTHING_MS = { least: 300, most: 8_000 };
const holdsNothing = (at, busyAt) => Date.now() - at < Math.min(NOTHING_MS.most, Math.max(NOTHING_MS.least, (at - busyAt) / 2));

/**
 * What the agents in terminals and somebody say to each other. `find(id)` gives the shell of a session, with the `disk` of
 * its computer when that is another one, and `folderOf(id)` where it is, or promises of them.
 */
class Transcripts {
  #find;
  #folderOf;
  /** The agent that was found last in each session, or when nothing was found. */
  #known = new Map();
  /** The conversations that each session has shown. Somebody can still look at one when its agent has ended or begun another. */
  #shown = new Map();
  #files = new ProjectFiles();

  constructor(find, folderOf = () => null) {
    this.#find = find;
    this.#folderOf = folderOf;
  }

  /** Which conversation the agent in a terminal has now, and where it is kept. It says or notes that itself, and can begin another at any time. */
  async #conversation(id) {
    const { pid, ptsName, reports = [], busyAt = 0, disk = HERE } = (await this.#find(id)) ?? {};
    if (!pid) return null;
    const running = await Promise.all(reports.map((report) => disk.runs(report.pid)));
    const codex = await codexSays.conversationAmong(reports.filter((_, i) => running[i]), disk);
    if (codex) return { ...codex, language: codexSays, disk };
    const { shell, agent, at } = this.#known.get(id) ?? {};
    if (shell === pid && !agent && holdsNothing(at, busyAt)) return null;
    const [isThere, now] = shell === pid && agent ? await Promise.all([disk.runs(agent.pid), conversationAmong([agent], { disk })]) : [];
    let found = isThere ? now : null;
    if (!found) {
      const programs = ((await disk.programsOn({ pid, ptsName })) ?? []).filter((program) => program.pid !== pid);
      found = await conversationAmong(programs, { disk });
      this.#known.set(id, { shell: pid, agent: found && programs.find((program) => program.pid === found.pid), at: Date.now() });
    }
    return found && { id: found.id, file: found.file, cwd: found.cwd, home: found.home, language: claudeSays, disk };
  }

  /** The agent in a terminal and where it works. Codex does not note that, but it was started from its shell. */
  async #agent(id) {
    const now = await this.#conversation(id);
    return now && { ...now, cwd: now.cwd ?? (await this.#folderOf(id)) ?? undefined };
  }

  /** What the agent in a terminal can be told by its name, see agentCommands.cjs. Null where none runs that is known. */
  async commands(id) {
    const now = await this.#agent(id);
    return now && (now.language === codexSays ? forCodex : forClaude)(now, now.disk);
  }

  /** The files with these letters in their name where it works, or else where the shell is, as paths from there. */
  async files(id, wanted) {
    const now = await this.#agent(id);
    return this.#files.find(now?.cwd ?? (await this.#folderOf(id)), wanted, { disk: now?.disk ?? (await this.#find(id))?.disk });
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
    const { id: key, file, cwd, language, disk } = now;
    const where = { file, cwd, language, disk };
    // Nothing has been said yet.
    if (!file) return { key, cwd, from: 0, to: 0, said: [], ...(have?.key !== key && { isNew: true }) };
    this.#shown.set(id, (this.#shown.get(id) ?? new Map()).set(key, where));
    const isSame = have?.key === key && Number.isInteger(have.from) && Number.isInteger(have.to) && 0 <= have.from && have.from <= have.to;
    // A server can be far away, so nothing is asked after the other that can be asked at once.
    const [size, more] = await Promise.all([disk.sizeOf(file), isSame && !earlier ? readBetween(where, have.to, have.to + PIECE) : undefined]);
    const isKnown = isSame && have.to <= size;
    if (!isKnown) return { key, cwd, isNew: true, ...(await readBefore(where, size)) };
    if (earlier) return { key, cwd, to: have.to, ...pick(await readBefore(where, have.from)) };
    return { key, cwd, from: have.from, ...(await readAfter(where, have.to, more)) };
  }

  /** The same of an agent that comes back when somebody looks. */
  async #asleep(id) {
    const { line, words, folder } = (await this.#find(id))?.asleep ?? {};
    const codex = words && (await codexSays.conversationAmong([{ words }]));
    if (codex) return { ...codex, language: codexSays };
    const claude = line && (await conversationIn(line, folder));
    return claude ? { ...claude, language: claudeSays } : null;
  }

  /** What was said last in a session, see `readLast`. Null where no agent is whose words can be read. */
  async last(id, isWhole = false) {
    const now = (await this.#conversation(id)) ?? (await this.#asleep(id));
    return now && (now.file ? readLast(now, isWhole) : { text: "" });
  }

  /** One picture of what a session has shown, or null when it is gone. */
  async picture(id, address) {
    const parts = partsOf(address);
    const where = this.#shown.get(id)?.get(parts?.key);
    return where ? pictureIn(where, parts) : null;
  }
}
const pick = ({ from, said }) => ({ from, said });

module.exports = { Transcripts, partsOf, pictureIn, readAfter, readBefore, readLast, readPart };

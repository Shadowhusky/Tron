// What comes back after a restart of Tron, be it an update, a crash or a restart of the computer. A program can say
// itself how that is done (see resumeReports.cjs), and Claude Code notes its conversation on the disk (see claudeCode.cjs).
const fs = require("node:fs");
const path = require("node:path");
const { conversationAmong, lineFor } = require("./claudeCode.cjs");
const { readJson, Writer } = require("./files.cjs");
const { lineOf } = require("./pastConversations.cjs");
const { isAnswer } = require("./programSays.cjs");
const { end, programsOn, runs } = require("./programsOn.cjs");
const { newToken, readReport } = require("./resumeReports.cjs");
const { asWord } = require("./shellIntegration.cjs");
const { sendLine, whenReady } = require("./shellStart.cjs");

/** A program has said its name before it has noted its conversation. While it works, it says something all the time, so the pause grows. */
const SOON_MS = 1_000;
const AGAIN_MS = 10_000;
/** So often it is looked for a conversation while an agent says nothing. On a busy computer it can take long to start. */
const LOOKS = 5;
/** When the computer shuts down, programs can end just before Tron does. */
const JUST_ENDED_MS = 2_000;
const LAST_LOOK_MS = 2_500;
const KEPT_FOR_MS = 30 * 24 * 60 * 60 * 1000;
const MOST_CLOSED = 20;
const LONGEST_LINE = 1_000;
const WINDOWS = process.platform === "win32";

const REPORT = /\x1b\]7577;([^\x07\x1b]*)(?:\x07|\x1b\\)/g;
/** Whoever is root here would give the rights of root to every program that leaves a command. */
const isRoot = process.getuid?.() === 0;

/** Programs that Tron starts again without asking, in the form that does nothing but go on. What others leave is offered. */
const GOES_ON = { codex: /^resume [\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}(?: --no-daemon)?$/i };
const nameOf = (word) => path.basename(word).replace(/\.(?:exe|cmd|[cm]?js)$/i, "").toLowerCase();
const RUNS_ANOTHER = /^(?:node|bun|deno|npx|bunx|env|sh|bash|zsh)$/;
/** The program that a command begins with, or the one that the first of its words runs. */
function programOf(command) {
  const [first = "", second = ""] = command.split(/\s+/).filter((word) => word && !/^(?:-|\w+=)/.test(word)).map(nameOf);
  return RUNS_ANOTHER.test(first) ? second : first;
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Which program it was, and in which process its terminal was kept. */
const ownerOf = ({ pid, since }) => ({ pid, since, host: process.pid });

/** After a crash of Tron a program can hang on to its terminal, which is gone. Two of them would write to one conversation. */
const endLeftover = ({ pid, since, host }) => (pid && !runs(host) ? end({ pid, since }).catch(() => {}) : undefined);

class Comebacks {
  #file;
  #find;
  #sessions = new Map();
  /** Of sessions that were closed a while ago. They can be opened again until the app ends. */
  #closed = new Map();
  #kept = null;
  #writer = null;

  /**
   * `file` is asked for when it is needed, like the folder of the histories. `find(sessionId)` gives the shell of a
   * session, a way to type into it, its output and what it says of its prompt.
   */
  constructor(file, find) {
    this.#file = file;
    this.#find = find;
  }

  /**
   * A shell of this `kind` is about to start in a session, or in the place of the closed session `of`. That can also be a
   * past conversation, which somebody has just chosen, in its folder `cwd`. Unless `isWanted`, nothing else starts there
   * by itself. The answer has the secret for its environment, and the folder that it has to start in when a program is to
   * come back.
   */
  begin(id, { kind, of, cwd, isWanted = true }) {
    const line = lineOf(of);
    if (line) isWanted = true;
    const record = line ? { line, folder: cwd } : (this.#closed.get(of) ?? this.#records.get(id));
    this.#closed.delete(of);
    const isThere = !!record && fs.existsSync(record.folder);
    const waits = isThere ? { ...record, asks: !isWanted || record.asks } : null;
    this.#keep(id, isThere ? record : null);
    const token = isRoot ? null : newToken();
    this.#sessions.set(id, { kind, token, reports: new Map(), waits, returns: null, timer: null, lookedAt: 0, looks: 0, restsSince: 0, commands: 0, own: 0, says: "", front: null });
    return { token, folder: waits?.folder };
  }

  /** What a page shows of a program that is still to come: the name it gave its session, and the line for it where somebody decides. */
  awaited(id) {
    const session = this.#sessions.get(id);
    const record = session?.waits ?? session?.returns;
    return record ? { name: record.name, line: session.waits?.asks ? this.#lineOf(session) : undefined } : null;
  }

  /** What brings an agent back that nobody has looked at yet. Its conversation is in there. */
  asleep(id) {
    const { waits, returns } = this.#sessions.get(id) ?? {};
    const { line, words, folder } = waits ?? returns ?? {};
    return line || words ? { line, words, folder } : null;
  }

  /** Gets only what is complete of the output, see `SessionHistory.add`. `isNews`: a program or the shell has said something. */
  hear(id, text, isNews) {
    const session = this.#sessions.get(id);
    if (!session) return;
    let isReport = false;
    if (session.token && text.includes("\x1b]7577;")) for (const [, body] of text.matchAll(REPORT)) isReport = this.#hearReport(session, readReport(body, session.token)) || isReport;
    if (isNews || isReport) this.#news(id, session);
  }

  /** What the programs there have said of themselves: the words that bring each of them back. */
  reports(id) {
    return [...(this.#sessions.get(id)?.reports.values() ?? [])].flatMap(({ pid, words }) => (words ? [{ pid, words }] : []));
  }

  /** Somebody looks at the session. Nothing starts before that, or ten agents would wake up at once. */
  seen(id) {
    const session = this.#sessions.get(id);
    if (session?.waits && !session.waits.asks) void this.#bringBack(id, session);
  }

  /** Somebody types there before the program is back. Then they decide. */
  typed(id, data) {
    const session = this.#sessions.get(id);
    if (session?.waits && !isAnswer(data)) session.waits = { ...session.waits, asks: true };
  }

  /** Closed by somebody, who can still change their mind. */
  closed(id) {
    const record = this.#records.get(id);
    if (record) this.#closed.set(id, record);
    if (this.#closed.size > MOST_CLOSED) this.#closed.delete(this.#closed.keys().next().value);
    this.#keep(id, null);
    this.stopped(id);
  }

  /** Its shell has ended, `byHand` when somebody has left it. When the computer shuts down, shells end before Tron. */
  ended(id, byHand) {
    const session = this.#sessions.get(id);
    if (session && !session.waits && (byHand || this.#hasEnded(session))) this.#keep(id, null);
    this.stopped(id);
  }

  /** Tron itself has ended the shell. Whoever comes back to the session finds the program again. */
  stopped(id) {
    clearTimeout(this.#sessions.get(id)?.timer);
    this.#sessions.delete(id);
  }

  /** Before the app ends: looks once more, and then everything is on the disk. */
  async finish() {
    // Nothing went wrong with what is only just on its way back.
    for (const [id, { returns }] of this.#sessions) if (returns) this.#keep(id, returns);
    const looks = [...this.#sessions].map(([id, session]) => this.#look(id, session, true));
    await Promise.race([Promise.allSettled(looks), wait(LAST_LOOK_MS)]);
    await this.#save();
  }

  get #records() {
    if (!this.#kept) {
      const found = Object.entries(readJson(this.#file()) ?? {});
      this.#kept = new Map(found.filter(([, record]) => Date.now() - record?.at < KEPT_FOR_MS));
    }
    return this.#kept;
  }

  #keep(id, record) {
    const before = this.#records.get(id);
    const text = (it) => it && JSON.stringify({ ...it, at: 0 });
    if (text(before) === text(record ?? undefined)) return;
    if (record) this.#records.set(id, { ...record, at: Date.now() });
    else this.#records.delete(id);
    void this.#save();
  }

  #save() {
    this.#writer ??= new Writer(this.#file(), () => JSON.stringify(Object.fromEntries(this.#records)), (error) => console.error("[Terminal] Could not save what comes back:", error));
    return this.#writer.save();
  }

  #hearReport(session, report) {
    if (!report || report.time < (session.reports.get(report.pid)?.time ?? 0)) return false;
    session.reports.set(report.pid, report);
    return true;
  }

  #hasEnded = (session) => session.restsSince > 0 && Date.now() - session.restsSince >= JUST_ENDED_MS;

  #news(id, session) {
    const { output, prompt } = this.#find(id) ?? {};
    const running = output?.says.running;
    const rests = !!prompt?.speaks && !running;
    if (!rests) session.restsSince = 0;
    else session.restsSince ||= Date.now();
    // Whoever has begun something else there does not wait for what was there before. It can be over already.
    const { started = 0 } = output?.says ?? {};
    if (started > session.commands) {
      if (started !== session.own) this.#keep(id, (session.waits = session.returns = null));
      session.commands = started;
    }
    // A turn of an agent begins or ends, or it has another conversation. That is not to be lost when Tron crashes a moment later.
    const { title, working } = output?.says.agent ?? {};
    const isAnother = session.says !== (session.says = `${working} ${title}`);
    if (session.waits) return;
    // What ended well was not ended along with the computer. An agent can do so then, but nobody has to be offered the rest again.
    if (rests && output.says.last?.code === 0 && this.#records.get(id)?.asks && !this.#records.get(id).pid) this.#keep(id, null);
    if ((session.timer && !rests && !isAnother) || (rests && !session.returns && !this.#records.has(id))) return;
    clearTimeout(session.timer);
    if (rests || isAnother) session.looks = 0;
    this.#lookIn(id, session, rests ? JUST_ENDED_MS : Math.max(SOON_MS, session.lookedAt + this.#pauseOf(session) - Date.now()));
  }

  #pauseOf = ({ looks }) => Math.min(AGAIN_MS, SOON_MS * 2 ** looks);
  #lookIn(id, session, pause) {
    session.timer = setTimeout(() => {
      session.timer = null;
      void this.#look(id, session).catch(() => {});
    }, pause);
  }

  async #look(id, session, isLast = false) {
    const { shell, output, prompt } = this.#find(id) ?? {};
    if (!shell || session.waits || session.own > output.says.started) return;
    session.lookedAt = Date.now();
    session.looks++;
    const { running, agent } = output.says;
    if (prompt?.speaks && !running) {
      if (!this.#hasEnded(session)) return;
      session.returns = null;
      return this.#keep(id, null);
    }
    // Most programs neither call themselves an agent nor leave a report, and nobody has to look for them.
    const mayComeBack = isLast || agent || session.reports.size || /claude/i.test(running?.command ?? "");
    const found = mayComeBack ? await this.#whatRuns(session, shell, prompt, running, isLast) : null;
    if (this.#sessions.get(id) !== session) return;
    // The system could not be asked. What was found before holds until it can.
    if (!found && mayComeBack && !isLast && !session.timer && session.looks < LOOKS) this.#lookIn(id, session, this.#pauseOf(session));
    if (found === undefined && this.#records.has(id)) return;
    if (!found) return session.returns ? undefined : this.#keep(id, this.#offerOf(running, prompt));
    if (session.returns) output.picture.goesOn();
    session.returns = null;
    const folder = found.folder ?? (await prompt?.get());
    if (folder && this.#sessions.get(id) === session) this.#keep(id, { ...found, folder, name: agent?.title || undefined });
  }

  /** Whatever else somebody has started is one key away. Nobody but them knows whether it may run twice. */
  #offerOf(running, prompt) {
    if (!running || running.isAgents || running.command.includes("\n") || running.command.length > LONGEST_LINE) return null;
    return { line: running.command, folder: prompt.last, asks: true };
  }

  /** The line or the words for what is in front of the terminal, or null when it cannot come back. */
  async #whatRuns(session, shell, prompt, running, isLast) {
    // That stays the same while the program runs that was found there, and nobody has to ask again.
    const { front: before } = session;
    const isSame = !!before?.pid && before.run === running?.at && runs(before.pid);
    const programs = isSame ? before.programs : (await programsOn(shell))?.filter(({ isInFront }) => isInFront);
    if (!programs) return undefined;
    const found = await this.#comesBackWith(session, shell, prompt, running, programs, isLast);
    session.front = { programs, run: running?.at, pid: found?.pid };
    return found;
  }

  async #comesBackWith(session, shell, prompt, running, front, isLast) {
    const conversation = await conversationAmong(front, { isHurried: isLast });
    if (conversation) {
      const isInside = conversation.parent !== shell.pid;
      const goesOn = lineFor({ ...conversation, typed: running?.command, ...(isInside && { started: undefined }) }, session.kind);
      return goesOn && { ...ownerOf(conversation), line: goesOn.line, folder: goesOn.isPlain && prompt.speaks ? prompt.last : undefined };
    }
    for (const pid of session.reports.keys()) if (!runs(pid)) session.reports.delete(pid);
    return WINDOWS ? this.#reportedLast(session, front, running) : this.#reported(session, front, shell.pid, running);
  }

  /** What a program in front has said of itself. One that runs inside another one comes back with that. */
  #reported(session, front, shell, running) {
    const byPid = new Map(front.map((program) => [program.pid, program]));
    const above = (pid) => {
      const chain = [];
      for (let at = byPid.get(pid); at && at.pid !== shell; at = byPid.get(at.parent)) chain.unshift(at);
      return chain;
    };
    const known = front.filter(({ pid, user }) => session.reports.get(pid)?.words && user === process.getuid());
    const outermost = known.find(({ pid }) => !above(pid).slice(0, -1).some((program) => known.includes(program)));
    const [begun] = outermost ? above(outermost.pid) : [];
    // One that has cut itself loose can pose as anything.
    return begun?.parent === shell ? this.#recordOf({ ...session.reports.get(outermost.pid), since: outermost.since }, begun.started, running) : null;
  }

  /** The same where nobody knows which program runs in which. */
  #reportedLast(session, front, running) {
    const last = [...session.reports.values()].filter(({ pid, words }) => words && front.some((program) => program.pid === pid)).at(-1);
    return last ? this.#recordOf(last, "", running) : null;
  }

  /**
   * `started` is what runs at the prompt, as the system tells it, without quotes around names with a space. Another
   * program could have left the report, with fewer rights than that one.
   */
  #recordOf({ words, folder, ...owner }, started, running) {
    const name = nameOf(words[0]);
    const goesOn = GOES_ON[name]?.test(words.slice(1).join(" ")) && [started, running?.command ?? ""].map(programOf).includes(name);
    return { ...ownerOf(owner), words, folder, ...(!goesOn && { asks: true }) };
  }

  /** What to type at the prompt. A function of the shell with the same name does not take the place of the program. */
  #lineOf({ kind, waits: { line, words } }) {
    if (line) return line;
    const [program, ...others] = words.map((word) => asWord(word, kind));
    if (program === null || others.includes(null)) return undefined;
    const isPath = path.isAbsolute(words[0]);
    const start = kind.startsWith("p") ? (isPath ? `& ${program}` : `& (Get-Command ${program} -CommandType Application -TotalCount 1)`) : isPath ? program : `command ${program}`;
    return [start, ...others].join(" ");
  }

  async #bringBack(id, session) {
    const { shell, output, prompt, type } = this.#find(id) ?? {};
    if (!shell || session.isComing) return;
    session.isComing = true;
    await endLeftover(session.waits);
    await whenReady({ shell, output, prompt });
    session.isComing = false;
    const isFree = prompt?.speaks ? prompt.atPrompt : (await programsOn(shell))?.every(({ isInFront, pid }) => !isInFront || pid === shell.pid);
    if (!isFree || this.#sessions.get(id) !== session || !session.waits || session.waits.asks) return;
    const line = this.#lineOf(session);
    session.returns = session.waits;
    session.waits = null;
    // The next command is the one that Tron types.
    session.own = prompt?.speaks ? output.says.started + 1 : 0;
    // When Tron ends before the program has said that it is back, somebody has to say whether to try that again.
    this.#keep(id, { ...session.returns, asks: true });
    if (line) sendLine({ output, prompt, type }, line);
  }
}

module.exports = { Comebacks };

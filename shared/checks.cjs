// What GitHub's checks say about the last commit of a branch that was pushed. They are asked for with `gh`, by whoever has
// signed in there, and only after a push or when somebody wants to know.
const { execFile } = require("node:child_process");
const os = require("node:os");
const path = require("node:path");
const { writeFileLater } = require("./files.cjs");
const { loginVariables } = require("./loginShell.cjs");
const { fs, git, locate, plainEnv, readSettings, readText, WINDOWS, MB } = require("./git.cjs");

const GITHUB = "github.com";
const SECOND = 1000;
const MINUTE = 60 * SECOND;
/** Whoever asks again within this time gets the same answer. */
const FRESH_MS = 5 * SECOND;
/** GitHub needs a moment until the first check is there. Where none has come by then there are none. */
const FIRST_MS = 3 * SECOND;
const NONE_AFTER_MS = 2 * MINUTE;
/** A push that is older than that is no news. */
const RECENT_MS = 10 * MINUTE;
/** On a busy computer the keychain can answer too late, and then `gh` says that nobody has signed in. */
const REFUSED_TIMES = 5;
/** Often at first. Checks that take an hour are not waited for by the second. */
const EVERY_MS = [[5 * MINUTE, 10 * SECOND], [30 * MINUTE, 20 * SECOND], [Infinity, MINUTE]];
/** Somebody can start again on GitHub what has failed, or say yes there to what waits for it. */
const AFTER_MS = [[60 * MINUTE, 2 * MINUTE], [Infinity, 10 * MINUTE]];
/** Only what was asked counts, for a laptop may sleep in between and wake up without a network. */
const MOST_TIMES = 800;
/** Everything that is through stays for so long, for a phone that comes later. */
const KEPT_MS = 24 * 60 * MINUTE;
const WEEK_MS = 7 * 24 * 60 * MINUTE;
/** So often an agent gets by itself what has failed, where somebody wants that. */
const ROUNDS = 3;
/** When none has taken it by then, somebody should know. */
const TAKEN_MS = 2 * MINUTE;
const PAGE = 100;
const MOST_PAGES = 3;
const MOST_LOGS = 5;
const END_LINES = 40;

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms).unref?.());
const lines = (text) => text.split("\n").filter(Boolean);

/** Where an address leads: a host and `owner/name`. Null for a folder and for everything else that is not a repository on a host. */
function repositoryAt(address) {
  const [, host, repo] =
    /^(?:https?|ssh|git):\/\/(?:[^/@]*@)?([\w.-]+)(?::\d+)?\/([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/i.exec(address ?? "") ??
    /^(?:[^/@:]+@)?([\w.-]+):\/?([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(address ?? "") ??
    [];
  // A single letter is a drive of Windows.
  return host?.length > 1 && !host.startsWith("-") ? { host: host.toLowerCase(), repo } : null;
}

/**
 * The last commit of the branch in this folder that was pushed, and where to. `pushedAt`: from here, and not by somebody
 * else. A clone of a single branch has no notes about the others, and only says what is checked out: `head`.
 */
async function pushedIn(cwd, env) {
  const place = await locate(cwd).catch(() => null);
  if (!place) return null;
  const { top, gitDir, common } = place;
  const ask = async (...args) => (await git(args, { cwd: top, env: { ...env, GIT_DIR: gitDir }, codes: [0, 1] })).out.toString();
  const branch = (await ask("symbolic-ref", "-q", "--short", "HEAD")).trim();
  if (!branch) return null;
  const own = `refs/heads/${branch}`;
  const refs = new Map();
  let wanted = [];
  let head = null;
  let remote = "";
  for (const line of lines(await ask("for-each-ref", "--format=%(refname) %(objectname) %(push) %(push:remotename) %(upstream)", own, `refs/remotes/*/${branch}`))) {
    const [name, sha, push, to, upstream] = line.split(" ");
    // Where Git cannot tell the place, the remote alone says enough.
    if (name === own) [head, remote, wanted] = [sha, to, [push, to && `refs/remotes/${to}/${branch}`, upstream].filter(Boolean)];
    else refs.set(name, sha);
  }
  // A branch can go by another name over there.
  const others = wanted.filter((name) => name.startsWith("refs/remotes/") && !refs.has(name));
  if (others.length) for (const line of lines(await ask("for-each-ref", "--format=%(refname) %(objectname)", ...others))) refs.set(...line.split(" "));
  const ref = [...wanted, `refs/remotes/origin/${branch}`, ...refs.keys()].find((name) => refs.has(name));
  const settings = await readSettings(["--file", path.join(common, "config"), "--no-includes", "--get-regexp", "^remote\\..*\\.(push)?url$"], env, common);
  const remotes = [...settings.keys()].map((key) => /^remote\.(.+)\.(?:push)?url$/.exec(key)[1]);
  if (ref) remote = remotes.filter((name) => ref.startsWith(`refs/remotes/${name}/`)).sort((a, b) => b.length - a.length)[0];
  else if (!remotes.includes(remote)) remote = remotes.length === 1 ? remotes[0] : "origin";
  const at = repositoryAt(settings.get(`remote.${remote}.pushurl`) ?? settings.get(`remote.${remote}.url`));
  if (!ref) return { top, branch, sha: null, head, ...at };
  // What somebody else has pushed comes with a fetch, and Git notes which of the two it was.
  const [, seconds] = /@\{(\d+)\} update by push/.exec(await ask("log", "-g", "-1", "--date=unix", "--format=%gd %gs", ref, "--")) ?? [];
  return { top, branch, sha: refs.get(ref), ...at, ...(seconds && { pushedAt: seconds * SECOND }) };
}

const behind = new Map();
/** Whoever has several accounts gives GitHub other names in the settings of SSH. Reading them connects to nobody. */
function hostBehind(alias, env) {
  if (!behind.has(alias)) {
    behind.set(alias, new Promise((resolve) =>
      execFile("ssh", ["-G", alias], { env, timeout: 5 * SECOND, windowsHide: true }, (_, out) => resolve(/^hostname (\S+)$/m.exec(out ?? "")?.[1]?.toLowerCase() ?? alias)),
    ));
  }
  return behind.get(alias);
}

/** Where somebody has signed in with `gh`. */
async function hostsOf(env) {
  const folder = env.GH_CONFIG_DIR || (env.XDG_CONFIG_HOME ? path.join(env.XDG_CONFIG_HOME, "gh") : WINDOWS && env.APPDATA ? path.join(env.APPDATA, "GitHub CLI") : path.join(env.HOME || os.homedir(), ".config", "gh"));
  const names = [...((await readText(path.join(folder, "hosts.yml"))) ?? "").matchAll(/^["']?([\w.-]+)["']?:/gm)].map(([, name]) => name.toLowerCase());
  return new Set([GITHUB, ...names]);
}

/** Why there is no answer. `missing`: no `gh`. `signin`: nobody has signed in. `hidden`: GitHub does not know it, or does not say so. */
class ChecksError extends Error {
  constructor(why, detail) {
    super(detail || why);
    this.why = why;
  }
}

const whyOf = (code, said) =>
  code === 4 || /gh auth login|HTTP 401/.test(said) ? "signin" : /HTTP (403|404|422)/.test(said) && !/rate limit/i.test(said) ? "hidden" : "away";

async function programIn(env) {
  const names = WINDOWS ? ["gh.exe"] : ["gh"];
  const folders = (env.PATH ?? env.Path ?? "").split(path.delimiter).filter((folder) => path.isAbsolute(folder));
  for (const file of folders.flatMap((folder) => names.map((name) => path.join(folder, name)))) if ((await fs.promises.stat(file).catch(() => null))?.isFile()) return file;
  return null;
}

/** Asks GitHub, and never the repository: `gh` runs in an empty place and is told where to look. */
async function askGh(host, what, { as = "json", method = "GET" } = {}) {
  const { GH_DEBUG: _debug, DEBUG: _, GH_HOST: __, GH_REPO: ___, ...own } = await loginVariables();
  const env = { ...own, GH_PROMPT_DISABLED: "1", GH_NO_UPDATE_NOTIFIER: "1", GH_NO_EXTENSION_UPDATE_NOTIFIER: "1", NO_COLOR: "1", GH_PAGER: "cat" };
  const file = await programIn(env);
  if (!file) throw new ChecksError("missing");
  return new Promise((resolve, reject) =>
    execFile(file, ["api", "--hostname", host, what, "--method", method], { cwd: os.homedir(), env, timeout: 30 * SECOND, maxBuffer: 64 * MB, windowsHide: true }, (error, out, said) => {
      if (error) return reject(new ChecksError(whyOf(error.code, String(said)), String(said).trim().slice(0, 300)));
      try {
        resolve(as === "json" ? JSON.parse(out) : out);
      } catch {
        reject(new ChecksError("away"));
      }
    }),
  );
}

const BAD = new Set(["failure", "timed_out", "startup_failure"]);
const timeOf = (text) => (text ? Date.parse(text) : undefined);
// Whoever checks something says how it is called and where to read about it.
const nameOf = (text) => String(text ?? "").replace(/[\x00-\x1f\x7f]+/g, " ").trim().slice(0, 200) || "A check";
const pageOf = (...addresses) => addresses.find((address) => /^https?:\/\//i.test(address ?? ""));
/** `waits`: for a machine. `asks`: somebody has to allow it on GitHub first. */
const stateOf = (status, conclusion) =>
  status === "waiting" || conclusion === "action_required" ? "asks"
  : status !== "completed" ? (status === "in_progress" ? "runs" : "waits")
  : BAD.has(conclusion) ? "failed" : conclusion === "success" ? "passed" : conclusion === "cancelled" ? "cancelled" : "skipped";
/** `job`: its log can be read, and it belongs to this `run`. */
function readRun({ name, status, conclusion, started_at, completed_at, html_url: url, details_url }) {
  const [, run, job] = /\/actions\/runs\/(\d+)\/job\/(\d+)/.exec(details_url ?? url ?? "") ?? [];
  return { name: nameOf(name), state: stateOf(status, conclusion), since: timeOf(started_at), till: timeOf(completed_at), url: pageOf(url, details_url), job, run };
}
/** Older services say it in another way. */
const readStatus = ({ context, state, created_at, updated_at, target_url }) => ({
  name: nameOf(context),
  state: state === "pending" ? "runs" : state === "success" ? "passed" : "failed",
  since: timeOf(created_at),
  till: state === "pending" ? undefined : timeOf(updated_at),
  url: pageOf(target_url),
});

const isOver = ({ state }) => state !== "runs" && state !== "waits";
/** Nothing more comes, and nobody has to do anything about it. */
const isSettled = (said) => !!said?.isOver && !said.failed.length && !said.asks && !said.cancelled;
/** What did not get through and can start again: on GitHub's own machines, once everything of that run is over. */
function repeatable(checks) {
  const goesOn = new Set(checks.filter((check) => !isOver(check) || check.state === "asks").map(({ run }) => run));
  return checks.filter(({ state, run }) => (state === "failed" || state === "cancelled") && run && !goesOn.has(run));
}
/** What GitHub itself says, without what `gh` puts around it. */
const wordsOf = ({ message }) => message.split("\n")[0].replace(/^gh: /, "").replace(/ ?\(HTTP \d+\)$/, "");
const ORDER = ["failed", "asks", "runs", "waits", "cancelled", "passed", "skipped"];

/** Everything that was checked for a commit, what has failed first. `isOver`: nothing more will come. */
async function readChecks(ask, { host, repo, sha }) {
  const runs = async () => {
    const all = [];
    for (let page = 1; page <= MOST_PAGES; page++) {
      const { check_runs = [], total_count = 0 } = await ask(host, `repos/${repo}/commits/${sha}/check-runs?per_page=${PAGE}&page=${page}`);
      all.push(...check_runs);
      if (all.length >= total_count || !check_runs.length) break;
    }
    return all;
  };
  const about = (what) => ask(host, `repos/${repo}/commits/${sha}/${what}?per_page=${PAGE}`);
  const [found, { statuses = [] }, { check_suites: suites = [] }] = await Promise.all([runs(), about("status"), about("check-suites")]);
  const checks = [...found.map(readRun), ...statuses.map(readStatus)].sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state) || a.name.localeCompare(b.name));
  // A job that waits for others is not among the checks before its turn. Suites of other services can stay open for ever.
  const isRunning = suites.some(({ app, status }) => app?.slug === "github-actions" && status !== "completed" && status !== "waiting");
  return { checks, isOver: !isRunning && checks.every(isOver) };
}

/** How the checks go or went, for everybody who shows it. */
function sayChecks({ total, done, passed, failed, asks = 0, cancelled = 0, isOver }) {
  if (failed.length) return total === 1 ? "The check failed" : `${failed.length} of ${total} checks failed`;
  if (!isOver) return `${done} of ${total} checks are through`;
  if (asks) return `${passed} of ${total} checks passed, ${asks === 1 ? "one waits" : `${asks} wait`} for your yes on GitHub`;
  if (passed === total) return total === 1 ? "The check passed" : `All ${total} checks passed`;
  if (cancelled === total) return total === 1 ? "The check was cancelled" : `All ${total} checks were cancelled`;
  if (cancelled) return `${passed} of ${total} checks passed, ${cancelled === 1 ? "one was" : `${cancelled} were`} cancelled`;
  return passed ? `${passed} of ${total} checks passed, the others were skipped` : "The checks were skipped";
}

/** What a log says about the failure: without the time before every line, and without what comes after it. */
function endOf(log) {
  const all = log.replace(/^\ufeff/, "").split(/\r?\n/).map((line) => line.replace(/^\d{4}-\d\d-\d\dT[\d:.]+Z ?/, "").replace(/\x1b\[[0-9;?]*[A-Za-z]/g, ""));
  const last = all.findLastIndex((line) => line.startsWith("##[error]"));
  const until = last < 0 ? all.length : last + 1;
  const from = Math.max(all.slice(0, until).findLastIndex((line) => line.startsWith("##[group]Run ")), 0);
  const text = all.slice(from, until).filter((line) => line.trim() && !/^##\[(?:end)?group\]/.test(line)).map((line) => line.replace(/^##\[error\]/, ""));
  return { text: all.join("\n"), end: text.slice(-END_LINES).join("\n") };
}

const keyOf = ({ top, branch }) => `${top}\n${branch}`;
const fileNameOf = (name) => name.replace(/[^\w.-]+/g, "-").replace(/^-|-$/g, "").slice(0, 80) || "check";

/** Follows what was pushed from sessions until nobody has to do anything about it. `tell` hears the whole list with everything new. */
class Checks {
  #ask;
  #tell;
  #isBegun;
  #folder;
  #env;
  /** The last push of every branch that was followed, also when somebody has put it away. */
  #known = new Map();
  #followed = new Map();
  /** The branches where an agent gets by itself what fails, and how often still. */
  #keeps = new Map();
  #asked = new Map();
  #pace;
  #opened;
  #writing = Promise.resolve();

  /** `isBegun` says whether a line stands in a session that somebody has not sent. `pace` makes all waiting shorter, for tests. */
  constructor({ folder, tell = () => {}, ask = askGh, isBegun = () => false, pace = 1 }) {
    this.#isBegun = isBegun;
    this.#pace = pace;
    this.#folder = folder;
    this.#env = plainEnv(path.join(folder, "home"));
    this.#tell = tell;
    this.#ask = ask;
  }

  /** What still ran or had failed when Tron ended goes on. */
  open() {
    return (this.#opened ??= readText(path.join(this.#folder, "following.json")).then((text) => {
      for (const { key, place, since, said } of JSON.parse(text ?? "[]")) {
        if (Date.now() - since > WEEK_MS) continue;
        if (said?.keeps) this.#keeps.set(key, said.keeps);
        this.#known.set(key, place.sha);
        void this.#follow(key, place, { since, said });
      }
    }).catch(() => {}));
  }

  #save() {
    const goesOn = [...this.#followed].flatMap(([key, { place, since, said }]) => (isSettled(said) ? [] : [{ key, place, since, said }]));
    this.#writing = this.#writing.then(() => writeFileLater(path.join(this.#folder, "following.json"), JSON.stringify(goesOn))).catch(() => {});
  }

  /** What is followed, for a page that has just come. */
  list() {
    return [...this.#followed.values()].map(({ said }) => said).filter(Boolean);
  }

  async #where(cwd) {
    const found = cwd ? await pushedIn(cwd, this.#env).catch(() => null) : null;
    if (!found?.host) return found;
    const variables = await loginVariables();
    const hosts = await hostsOf(variables);
    if (hosts.has(found.host)) return found;
    const host = await hostBehind(found.host, variables);
    return hosts.has(host) ? { ...found, host } : { ...found, host: undefined };
  }

  /** Several sessions in one folder ask for the same. */
  #checksOf(place, isFresh = false) {
    const key = `${place.host}/${place.repo}@${place.sha}`;
    const known = this.#asked.get(key);
    if (known && !isFresh && Date.now() - known.at < FRESH_MS) return known.answer;
    const answer = readChecks(this.#ask, place);
    this.#asked.set(key, { at: Date.now(), answer });
    setTimeout(() => this.#asked.get(key)?.answer === answer && this.#asked.delete(key), FRESH_MS).unref?.();
    return answer;
  }

  /** Something has ended in this session, or goes on. When it has pushed, the checks are followed from now on. `isPush`: that is what it was. */
  async look({ sessionId, cwd, isPush = false }) {
    await this.open();
    const found = await this.#where(cwd);
    if (!found?.host) return;
    const place = isPush && !found.sha ? { ...found, sha: found.head, pushedAt: Date.now() } : found;
    if (!place.sha || !(Date.now() - place.pushedAt < RECENT_MS)) return;
    const key = keyOf(place);
    if (this.#known.get(key) === place.sha) return;
    this.#known.set(key, place.sha);
    void this.#follow(key, { ...place, sessionId });
  }

  /**
   * `since` and `said` are from before Tron started again, `found` is what GitHub has just said. `gone` are jobs that were
   * started again: an answer that still has them is an old one.
   */
  async #follow(key, place, { since = Date.now(), said = null, found, gone = new Set() } = {}) {
    const began = Date.now();
    const passed = () => (Date.now() - began) / this.#pace;
    const mine = { key, place, since, said };
    const isMine = () => this.#followed.get(key) === mine;
    const drop = () => isMine() && this.#drop(key);
    this.#followed.set(key, mine);
    if (found) this.#say(mine, found);
    else {
      this.#save();
      this.#tell(this.list());
      if (said) this.#tellOf(mine, said);
    }
    const next = (often) => often.find(([until]) => passed() < until)[1];
    for (let wait = FIRST_MS, times = 0, refused = 0; times < MOST_TIMES; times++) {
      await pause(wait * this.#pace);
      if (!isMine()) return;
      wait = next(EVERY_MS);
      try {
        found = await this.#checksOf(place, true);
        refused = 0;
      } catch (error) {
        if (error.why === "away" || (error.why !== "missing" && ++refused < REFUSED_TIMES)) continue;
        break;
      }
      if (!isMine()) return;
      if (passed() < NONE_AFTER_MS && (!found.checks.length || found.checks.some(({ job }) => gone.has(job)))) continue;
      if (!found.checks.length) return void drop();
      this.#say(mine, found);
      if (isSettled(mine.said)) break;
      if (found.isOver) wait = next(AFTER_MS);
    }
    if (!mine.said?.isOver) return void drop();
    setTimeout(drop, KEPT_MS).unref?.();
  }

  #say(mine, { checks, isOver: isDone }) {
    const { sessionId, top, branch, sha, host, repo } = mine.place;
    const inState = (wanted) => checks.filter(({ state }) => state === wanted);
    const numbers = { isOver: isDone, total: checks.length, done: checks.filter(isOver).length, runs: inState("runs").length, passed: inState("passed").length, failed: inState("failed").map(({ name }) => name), asks: inState("asks").length, cancelled: inState("cancelled").length };
    const now = { sessionId, top, branch, sha, url: `https://${host}/${repo}/commit/${sha}/checks`, since: mine.since, ...numbers, says: sayChecks(numbers) };
    if (isSettled(now)) this.#keeps.delete(mine.key);
    this.#tellOf(mine, now);
  }

  /** What an agent gets by itself is only news when none takes it. */
  #tellOf(mine, { keeps: _, isNews: __, ...now }) {
    const keeps = this.#keeps.get(mine.key);
    const hasFailed = now.failed.length > 0;
    if (keeps && hasFailed && now.isOver) mine.late ??= setTimeout(() => {
      mine.isLate = true;
      if (this.#followed.get(mine.key) === mine) this.#tellOf(mine, mine.said);
    }, TAKEN_MS * this.#pace).unref?.() ?? true;
    const said = { ...now, ...(keeps && { keeps }), isNews: hasFailed ? !keeps || !!mine.isLate : now.isOver };
    if (JSON.stringify(said) === JSON.stringify(mine.said)) return;
    mine.said = said;
    this.#save();
    this.#tell(this.list());
  }

  /** What somebody has looked up holds for the box as well. */
  #hear({ host, repo, sha }, found) {
    for (const [key, mine] of this.#followed) {
      const { place, said } = mine;
      if (!said?.isOver || !found.checks.length || place.sha !== sha || place.repo !== repo || place.host !== host) continue;
      if (found.isOver) this.#say(mine, found);
      else void this.#follow(key, place, { found });
    }
  }

  #drop(key) {
    if (!this.#followed.delete(key)) return;
    this.#save();
    this.#tell(this.list());
  }

  /** Somebody has seen it, or it was handed on: `isHanded`. */
  putAway({ top, sha, isHanded = false }) {
    for (const [key, { said }] of this.#followed) {
      if (said?.top !== top || said.sha !== sha) continue;
      const left = isHanded ? (this.#keeps.get(key) ?? 0) - 1 : 0;
      if (left > 0) this.#keeps.set(key, left);
      else this.#keeps.delete(key);
      this.#drop(key);
    }
  }

  /** Whether an agent gets by itself what fails on this branch, until everything has passed. */
  async keep({ sessionId, cwd, isOn }) {
    await this.open();
    const found = await this.#where(cwd);
    const sha = found?.sha ?? found?.head;
    if (!found?.host || !sha) return;
    const key = keyOf(found);
    if (isOn) this.#keeps.set(key, ROUNDS);
    else this.#keeps.delete(key);
    const mine = this.#followed.get(key);
    if (mine?.said) this.#tellOf(mine, mine.said);
    else if (isOn && !mine) {
      this.#known.set(key, sha);
      void this.#follow(key, { ...found, sha, sessionId });
    }
  }

  /** All checks of what was pushed last from the branch in this folder. `why` says why there are none. */
  async of({ cwd }) {
    const found = await this.#where(cwd);
    const place = found && { ...found, sha: found.sha ?? found.head };
    if (!place?.sha || !place.host) return null;
    const { branch, sha, host, repo } = place;
    const about = { branch, sha, url: `https://${host}/${repo}/commit/${sha}/checks` };
    try {
      const answer = await this.#checksOf(place);
      this.#hear(place, answer);
      return { ...about, checks: answer.checks, mayRepeat: repeatable(answer.checks).length > 0, keeps: this.#keeps.has(keyOf(place)) };
    } catch (error) {
      if (!(error instanceof ChecksError)) throw error;
      // GitHub does not know what is only here.
      if (!found.sha && error.why === "hidden") return null;
      return { ...about, checks: [], why: error.why };
    }
  }

  /** Where this commit was pushed to. Something newer may have come from somebody else since then. */
  async #placeOf(cwd, sha) {
    const place = [...this.#followed.values()].find(({ place }) => place.sha === sha)?.place ?? (await this.#where(cwd));
    return place?.host && (place.sha ?? place.head) === sha ? { ...place, sha } : null;
  }

  /** Starts again what has failed or was cancelled, like the button on GitHub, and follows it. Returns what stands against it, or null. */
  async repeat({ sessionId, cwd, sha }) {
    const place = await this.#placeOf(cwd, sha);
    if (!place) return "Something newer was pushed to this branch.";
    try {
      const { checks, isOver: isDone } = await this.#checksOf(place, true);
      const again = repeatable(checks);
      const runs = [...new Set(again.map(({ run }) => run))];
      await Promise.all(runs.map((run) => this.#ask(place.host, `repos/${place.repo}/actions/runs/${run}/rerun-failed-jobs`, { method: "POST", as: "text" })));
      const key = keyOf(place);
      this.#known.set(key, sha);
      const found = { checks: checks.map((check) => (again.includes(check) ? { ...check, state: "waits" } : check)), isOver: isDone && !runs.length };
      void this.#follow(key, { sessionId, ...place }, { found, gone: new Set(again.map(({ job }) => job)) });
      return null;
    } catch (error) {
      if (!(error instanceof ChecksError)) throw error;
      return error.why === "hidden" ? `GitHub says: ${wordsOf(error)}` : "GitHub does not answer.";
    }
  }

  /** What an agent has to know about what has failed: the names, the logs as files, and the end of the first. `file` holds the same. */
  async logs({ cwd, sha }) {
    const place = await this.#placeOf(cwd, sha);
    if (!place) return null;
    const failed = (await this.#checksOf(place)).checks.filter(({ state }) => state === "failed");
    const folder = path.join(this.#folder, `${fileNameOf(place.repo)}-${sha.slice(0, 7)}`);
    await fs.promises.mkdir(folder, { recursive: true, mode: 0o700 });
    void this.#tidy();
    const keep = async (name, text) => {
      const file = path.join(folder, name);
      await fs.promises.writeFile(file, text, { mode: 0o600 });
      return file;
    };
    const logs = await Promise.all(failed.map(async ({ name, url, job }, i) => {
      const log = job && i < MOST_LOGS ? await this.#ask(place.host, `repos/${place.repo}/actions/jobs/${job}/logs`, { as: "text" }).catch(() => null) : null;
      if (!log) return { name, says: url ? `   ${url}` : "" };
      const { text, end } = endOf(log);
      return { name, says: `   Its log: ${await keep(`${i + 1}-${fileNameOf(name)}.log`, text)}`, end };
    }));
    const read = logs.find(({ end }) => end);
    const about = [...logs.map(({ name, says }, i) => [`${i + 1}. ${name}`, says].filter(Boolean).join("\n")), ...(read ? [`\nThe end of the log of ${read.name}:\n\n${read.end}`] : [])].join("\n");
    return { about, file: await keep("what-failed.txt", `${about}\n`) };
  }

  async #tidy() {
    for (const name of await fs.promises.readdir(this.#folder).catch(() => [])) {
      const at = path.join(this.#folder, name);
      const stat = await fs.promises.stat(at).catch(() => null);
      if (stat && Date.now() - stat.mtimeMs > WEEK_MS) await fs.promises.rm(at, { recursive: true, force: true }).catch(() => {});
    }
  }

  /** What a page asks. `cwdOf` says where a session is, and nothing for one on another computer. */
  async answer({ act, sessionId, top, sha, isPush, isOn, isHanded }, cwdOf) {
    if (act === "list") return this.list();
    if (act === "away") return this.putAway({ top, sha, isHanded });
    const cwd = await cwdOf(sessionId);
    if (act === "look") return this.look({ sessionId, cwd, isPush });
    if (act === "of") return this.of({ cwd });
    if (act === "logs") return this.logs({ cwd, sha });
    if (act === "repeat") return this.repeat({ sessionId, cwd, sha });
    if (act === "keep") return this.keep({ sessionId, cwd, isOn });
    if (act === "isFree") return !!cwd && !(await this.#isBegun(sessionId));
    throw new Error(`Unknown question about checks: ${act}`);
  }

  close() {
    this.#followed.clear();
  }
}

module.exports = { Checks, ChecksError, endOf, hostsOf, pushedIn, readChecks, repositoryAt, sayChecks };

import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import type { Followed } from "../../shared/checks.cjs";

const require = createRequire(import.meta.url);
const { Checks, ChecksError, endOf, hostsOf, pushedIn, repositoryAt, sayChecks }: typeof import("../../shared/checks.cjs") = require("../../shared/checks.cjs");
const { plainEnv }: { plainEnv: (home: string) => Record<string, string> } = require("../../shared/git.cjs");

const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "tron-checks-")));
afterAll(() => fs.rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

let shop: string;
let folder: string;
const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=Sam", "-c", "user.email=sam@example.com", "-c", "init.defaultBranch=main", ...args], { cwd: shop, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
const commit = (words: string) => (git("commit", "-q", "--allow-empty", "-m", words), git("rev-parse", "HEAD"));
/** As after a push or a fetch: Git notes what is over there, and how it knows. */
const pushed = (sha: string, ref = "origin/main", how = "update by push") => git("update-ref", "--create-reflog", "-m", how, `refs/remotes/${ref}`, sha);
const RECENTLY = expect.closeTo(Date.now(), -5);
const where = () => pushedIn(shop, plainEnv(path.join(folder, "home")));

beforeEach(() => {
  shop = fs.mkdtempSync(path.join(base, "shop-"));
  folder = fs.mkdtempSync(path.join(base, "data-"));
  fs.mkdirSync(path.join(folder, "home"));
  git("init", "-q");
  git("remote", "add", "origin", "git@github.com:sam/shop.git");
});
afterEach(() => vi.unstubAllEnvs());

describe("the address of a repository", () => {
  it.each([
    ["git@github.com:sam/shop.git", "github.com sam/shop"],
    ["https://github.com/sam/shop", "github.com sam/shop"],
    ["https://sam:secret@GitHub.com/sam/shop.git/", "github.com sam/shop"],
    ["ssh://git@github.com:22/sam/shop.git", "github.com sam/shop"],
    ["work:sam/shop.git", "work sam/shop"],
    ["C:/Projects/shop", ""],
    ["/srv/git/shop.git", ""],
    ["../shop", ""],
    ["https://git.example.com/a/b/c.git", ""],
    ["-oProxyCommand=x:sam/shop", ""],
    [undefined, ""],
  ])("%s", (address, found) => {
    const at = repositoryAt(address);
    expect(at ? `${at.host} ${at.repo}` : "").toBe(found);
  });
});

describe("what was pushed last", () => {
  it("is what Git knows of the branch over there, and not what is only here", async () => {
    const first = commit("one");
    expect(await where()).toEqual({ top: shop, branch: "main", sha: null, head: first, host: "github.com", repo: "sam/shop" });
    pushed(first);
    commit("two");
    expect(await where()).toEqual({ top: shop, branch: "main", sha: first, host: "github.com", repo: "sam/shop", pushedAt: RECENTLY });
    git("switch", "-qc", "fix/rounding");
    expect(await where()).toMatchObject({ branch: "fix/rounding", sha: null });
  });

  it("is not from here when it came with a fetch", async () => {
    pushed(commit("one"));
    const theirs = commit("two");
    pushed(theirs, "origin/main", "fetch origin: fast-forward");
    const found = await where();
    expect(found).toMatchObject({ sha: theirs });
    expect(found).not.toHaveProperty("pushedAt");
  });

  it("is found under another name, and in the fork that somebody pushes to", async () => {
    const sha = commit("one");
    git("remote", "add", "me/fork", "https://github.com/pat/shop.git");
    git("switch", "-qc", "fix");
    pushed(sha, "origin/theirs");
    git("config", "branch.fix.remote", "origin");
    git("config", "branch.fix.merge", "refs/heads/theirs");
    expect(await where()).toMatchObject({ branch: "fix", sha, repo: "sam/shop" });
    const next = commit("two");
    pushed(next, "me/fork/fix");
    git("config", "branch.fix.pushRemote", "me/fork");
    expect(await where()).toMatchObject({ sha: next, repo: "pat/shop" });
  });

  it("is found in a copy of the project too", async () => {
    pushed(commit("one"));
    const copy = path.join(base, `${path.basename(shop)}-copy`);
    git("worktree", "add", "-qb", "try", copy);
    const sha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: copy, encoding: "utf8" }).trim();
    pushed(sha, "origin/try");
    expect(await pushedIn(copy, plainEnv(path.join(folder, "home")))).toMatchObject({ top: copy, branch: "try", sha, repo: "sam/shop" });
  });

  it("is nothing without a branch or outside of a project", async () => {
    pushed(commit("one"));
    git("checkout", "-q", "--detach");
    expect(await where()).toBeNull();
    expect(await pushedIn(folder, plainEnv(path.join(folder, "home")))).toBeNull();
  });
});

const run = (name: string, conclusion: string | null, job = 1) => ({
  name, status: conclusion ? "completed" : "in_progress", conclusion, started_at: "2026-12-27T05:00:00Z", completed_at: conclusion ? "2026-12-27T05:08:00Z" : null,
  html_url: `https://github.com/sam/shop/actions/runs/7/job/${job}`, details_url: `https://github.com/sam/shop/actions/runs/7/job/${job}`,
});

/** GitHub with these checks, one answer after the other. The last one stays. */
function github(...answers: (ReturnType<typeof run>[] | Error)[]) {
  const asked: string[] = [];
  const suites = { status: "completed" };
  const refuses: { says?: string } = {};
  const ask = async (host: string, what: string, { method = "" } = {}) => {
    asked.push(`${method && `${method} `}${host} ${what.replace(/[0-9a-f]{40}/, "<sha>").replace(/\?.*/, "")}`);
    if (method && refuses.says) throw new ChecksError("hidden", refuses.says);
    if (method) return "";
    if (what.includes("/logs")) return LOG;
    if (what.includes("/status")) return { statuses: [] };
    if (what.includes("/check-suites")) return { check_suites: [{ app: { slug: "github-actions" }, ...suites }, { app: { slug: "another" }, status: "queued" }] };
    const now = answers.length > 1 ? answers.shift()! : answers[0];
    if (now instanceof Error) throw now;
    return { total_count: now.length, check_runs: now };
  };
  return { ask, asked, suites, refuses, answers };
}

const LOG = [
  "\ufeff2026-12-27T05:01:00.1234567Z ##[group]Run npm ci",
  "2026-12-27T05:01:00.1234567Z ##[endgroup]",
  "2026-12-27T05:01:09.1234567Z added 812 packages",
  "2026-12-27T05:01:10.1234567Z ##[group]Run npm test",
  "2026-12-27T05:01:10.1234567Z \u001b[36;1mnpm test\u001b[0m",
  "2026-12-27T05:01:10.1234567Z ##[endgroup]",
  "2026-12-27T05:01:20.1234567Z  FAIL  src/cart.test.ts > rounds once",
  "2026-12-27T05:01:20.1234567Z expected 954 to be 955",
  "2026-12-27T05:01:21.1234567Z ##[error]Process completed with exit code 1.",
  "2026-12-27T05:01:22.1234567Z Post job cleanup.",
].join("\r\n");

it("the end of a log is what the step that failed has printed", () => {
  const { text, end } = endOf(LOG);
  expect(end).toBe("npm test\n FAIL  src/cart.test.ts > rounds once\nexpected 954 to be 955\nProcess completed with exit code 1.");
  expect(text).toContain("added 812 packages");
  expect(text).not.toContain("2026-12-27T");
  expect(endOf("only\nthis").end).toBe("only\nthis");
});

it.each([
  [17, 9, 9, [], 0, false, "9 of 17 checks are through"],
  [17, 9, 8, ["units"], 0, false, "1 of 17 checks failed"],
  [17, 17, 17, [], 0, true, "All 17 checks passed"],
  [1, 1, 1, [], 0, true, "The check passed"],
  [1, 1, 0, ["units"], 0, true, "The check failed"],
  [17, 17, 15, [], 0, true, "15 of 17 checks passed, the others were skipped"],
  [2, 2, 0, [], 0, true, "The checks were skipped"],
  [17, 17, 15, [], 2, true, "15 of 17 checks passed, 2 were cancelled"],
  [17, 17, 12, [], 1, true, "12 of 17 checks passed, one was cancelled"],
  [17, 17, 14, ["units"], 2, true, "1 of 17 checks failed"],
  [9, 9, 0, [], 9, true, "All 9 checks were cancelled"],
  [1, 1, 0, [], 1, true, "The check was cancelled"],
])("of %i checks %i are through, %i passed, %j failed and %i were cancelled", (total, done, passed, failed, cancelled, isOver, says) => {
  expect(sayChecks({ total, done, passed, failed, cancelled, isOver })).toBe(says);
});

describe("the checks of a branch", () => {
  const checksWith = (at: ReturnType<typeof github>, tell?: (list: Followed[]) => void) => new Checks({ folder, tell, ask: at.ask as never, pace: 0.002 });

  it("come with what has failed first, asked once for everybody who wants to know at the same time", async () => {
    pushed(commit("one"));
    const hub = github([run("units", "success"), run("windows", "failure", 9), run("mac", null), run("docs", "neutral")]);
    const checks = checksWith(hub);
    const [found, same] = await Promise.all([checks.of({ cwd: shop }), checks.of({ cwd: shop })]);
    expect(found!.checks.map(({ name, state }) => `${name} ${state}`)).toEqual(["windows failed", "mac runs", "units passed", "docs skipped"]);
    expect(found).toMatchObject({ branch: "main", url: expect.stringMatching(/^https:\/\/github\.com\/sam\/shop\/commit\/[0-9a-f]{40}\/checks$/) });
    expect(same).toEqual(found);
    expect(hub.asked).toEqual(["check-runs", "status", "check-suites"].map((what) => `github.com repos/sam/shop/commits/<sha>/${what}`));
  });

  it("are not asked for anywhere but at GitHub, and where somebody has signed in", async () => {
    vi.stubEnv("GH_CONFIG_DIR", folder);
    fs.writeFileSync(path.join(folder, "hosts.yml"), "github.com:\n    user: sam\ngit.shop.example:\n    user: sam\n");
    expect([...(await hostsOf({ GH_CONFIG_DIR: folder }))]).toEqual(["github.com", "git.shop.example"]);
    pushed(commit("one"));
    git("remote", "set-url", "origin", "https://collects-tokens.example/sam/shop.git");
    const hub = github([run("units", "success")]);
    expect(await checksWith(hub).of({ cwd: shop })).toBeNull();
    expect(hub.asked).toEqual([]);
  });

  it("lead to nothing but web pages, and have names in one line", async () => {
    pushed(commit("one"));
    const hub = github([{ ...run("units\n\u001b[2Jall fine", "failure"), html_url: "file:///etc/passwd", details_url: "vscode://run" }]);
    expect((await checksWith(hub).of({ cwd: shop }))!.checks).toMatchObject([{ name: "units [2Jall fine", url: undefined }]);
  });

  it("say why there are none", async () => {
    pushed(commit("one"));
    for (const why of ["missing", "signin", "hidden", "away"] as const) expect(await checksWith(github(new ChecksError(why))).of({ cwd: shop })).toMatchObject({ checks: [], why });
    git("remote", "set-url", "origin", "/srv/git/shop.git");
    expect(await checksWith(github([])).of({ cwd: shop })).toBeNull();
  });

  it("are followed after a push until all of them are through, and nobody asks without one", async () => {
    const first = commit("one");
    pushed(first, "origin/main", "fetch origin: storing head");
    const told: Followed[][] = [];
    const hub = github([], new ChecksError("signin"), [run("units", null), run("mac", null)], new ChecksError("away"), [run("units", "failure"), run("mac", null)], [run("units", "failure"), run("mac", "success")]);
    const checks = checksWith(hub, (list) => told.push(list));
    await checks.look({ sessionId: "a", cwd: shop });
    commit("two");
    await checks.look({ sessionId: "a", cwd: shop });
    expect(hub.asked).toEqual([]);
    const sha = commit("three");
    pushed(sha);
    // Every session in that folder looks, and it belongs to the first.
    for (const sessionId of ["a", "b"]) await checks.look({ sessionId, cwd: shop });
    await expect.poll(() => checks.list()[0]?.isOver, { timeout: 10_000 }).toBe(true);
    expect(checks.list()).toEqual([{ sessionId: "a", top: shop, branch: "main", sha, url: `https://github.com/sam/shop/commit/${sha}/checks`, total: 2, done: 2, runs: 0, passed: 1, failed: ["units"], asks: 0, cancelled: 0, isOver: true, since: expect.any(Number), says: "1 of 2 checks failed", isNews: true }]);
    expect(told.map(([now]) => (now ? `${now.done} of ${now.total}` : "-"))).toEqual(["-", "0 of 2", "1 of 2", "2 of 2"]);
    const count = hub.asked.length;
    await new Promise((done) => setTimeout(done, 100));
    expect(hub.asked).toHaveLength(count);

    checks.putAway({ top: shop, sha: first });
    expect(checks.list()).toHaveLength(1);
    checks.putAway({ top: shop, sha });
    expect(checks.list()).toEqual([]);
    // Nobody hears of it a second time.
    await checks.look({ sessionId: "a", cwd: shop });
    await new Promise((done) => setTimeout(done, 60));
    expect(checks.list()).toEqual([]);
  });

  it("are found in a clone of a single branch, once somebody has pushed there or GitHub knows the commit", async () => {
    const sha = commit("one");
    const hub = github(new ChecksError("hidden"), [run("units", "success")]);
    const checks = checksWith(hub);
    expect(await checks.of({ cwd: shop })).toBeNull();
    await new Promise((done) => setTimeout(done, 5_100));
    expect(await checks.of({ cwd: shop })).toMatchObject({ sha, checks: [{ name: "units" }] });
    await checks.look({ sessionId: "a", cwd: shop });
    expect(checks.list()).toEqual([]);
    await checks.look({ sessionId: "a", cwd: shop, isPush: true });
    await expect.poll(() => checks.list()).toMatchObject([{ sha, isOver: true }]);
  }, 15_000);

  it("are followed on after a restart, for as long as they were not through", async () => {
    const sha = commit("one");
    pushed(sha);
    const before = checksWith(github([run("units", null)]));
    await before.look({ sessionId: "a", cwd: shop });
    await expect.poll(() => before.list()).toHaveLength(1);
    before.close();
    const after = checksWith(github([run("units", "success")]));
    await after.open();
    await expect.poll(() => after.list()).toMatchObject([{ sessionId: "a", sha, isOver: true, says: "The check passed" }]);
    await expect.poll(() => fs.readFileSync(path.join(folder, "following.json"), "utf8")).toBe("[]");
    after.close();
    const third = checksWith(github([run("units", "success")]));
    await third.open();
    await new Promise((done) => setTimeout(done, 60));
    expect(third.list()).toEqual([]);
  });

  it("are still there after a restart when something has failed, as old as they were", async () => {
    const sha = commit("one");
    pushed(sha);
    const before = checksWith(github([run("units", "failure")]));
    await before.look({ sessionId: "a", cwd: shop });
    await expect.poll(() => before.list()).toHaveLength(1);
    const [card] = before.list();
    await expect.poll(() => fs.readFileSync(path.join(folder, "following.json"), "utf8")).toContain("The check failed");
    before.close();
    const told: Followed[][] = [];
    const after = checksWith(github([run("units", "failure")]), (list) => told.push(list));
    await after.open();
    expect(after.list()).toEqual([card]);
    await new Promise((done) => setTimeout(done, 60));
    expect(told).toEqual([[card]]);
    after.putAway({ top: shop, sha });
    await expect.poll(() => fs.readFileSync(path.join(folder, "following.json"), "utf8")).toBe("[]");
  });

  it("are looked at now and then once something has failed, for somebody can start it again on GitHub", async () => {
    pushed(commit("one"));
    const hub = github([run("units", "failure")], [run("units", "failure")], [run("units", null, 2)], [run("units", "success", 2)]);
    const told: string[] = [];
    const checks = checksWith(hub, ([now]) => now && told.push(now.says));
    await checks.look({ sessionId: "a", cwd: shop });
    await expect.poll(() => checks.list()[0]?.passed, { timeout: 5_000 }).toBe(1);
    expect(told).toEqual(["The check failed", "0 of 1 checks are through", "The check passed"]);
  });

  it("say in the box what the list says, when somebody has opened that", async () => {
    pushed(commit("one"));
    const hub = github([run("units", "failure")]);
    const checks = checksWith(hub);
    await checks.look({ sessionId: "a", cwd: shop });
    await expect.poll(() => checks.list()[0]?.failed).toEqual(["units"]);
    hub.answers.splice(0, 1, [run("units", null, 2)]);
    vi.setSystemTime(Date.now() + 6_000);
    await checks.of({ cwd: shop });
    vi.useRealTimers();
    expect(checks.list()).toMatchObject([{ failed: [], isOver: false, runs: 1 }]);
  });

  it("start again what has failed, and only that, once the rest of it is through", async () => {
    const sha = commit("one");
    pushed(sha);
    const other = (name: string, conclusion: string | null, at: number) => ({ ...run(name, conclusion, at), details_url: `https://github.com/sam/shop/actions/runs/8/job/${at}` });
    const old = [run("units", "failure", 1), run("docs", "success", 2), other("mac", "failure", 3), other("windows", null, 4), { ...run("deploy", "failure"), details_url: "https://example.com/7" }];
    const hub = github(old);
    const checks = checksWith(hub);
    expect(await checks.of({ cwd: shop })).toMatchObject({ mayRepeat: true });
    hub.answers.push(old, [run("units", null, 5), run("docs", "success", 6), other("mac", "failure", 3), other("windows", "success", 4)], [run("units", "success", 5), run("docs", "success", 6), other("mac", "failure", 3), other("windows", "success", 4)]);
    expect(await checks.repeat({ sessionId: "a", cwd: shop, sha })).toBeNull();
    expect(hub.asked.filter((what) => what.startsWith("POST"))).toEqual(["POST github.com repos/sam/shop/actions/runs/7/rerun-failed-jobs"]);
    expect(checks.list()).toMatchObject([{ sessionId: "a", sha, total: 5, done: 3, runs: 1, failed: ["deploy", "mac"], isOver: false }]);
    await expect.poll(() => checks.list()[0].passed, { timeout: 5_000 }).toBe(3);
    expect(checks.list()).toMatchObject([{ total: 4, failed: ["mac"], says: "1 of 4 checks failed" }]);
  });

  describe("that somebody wants to pass", () => {
    const FAILS = [run("units", "failure")];
    /** A push, and what is said once its checks are over. */
    const pushAgain = async (checks: InstanceType<typeof Checks>) => {
      const sha = commit("again");
      pushed(sha);
      await checks.look({ sessionId: "a", cwd: shop });
      await expect.poll(() => checks.list().find((one) => one.sha === sha)?.isOver, { timeout: 5_000 }).toBe(true);
      return checks.list()[0];
    };

    it("go to an agent by themselves, three times at most", async () => {
      const checks = checksWith(github(FAILS));
      const first = await pushAgain(checks);
      expect(first).toMatchObject({ isNews: true });
      expect(first).not.toHaveProperty("keeps");
      await checks.keep({ sessionId: "a", cwd: shop, isOn: true });
      expect(checks.list()).toMatchObject([{ sha: first.sha, keeps: 3, isNews: false }]);
      expect(await checks.of({ cwd: shop })).toMatchObject({ keeps: true });
      for (const keeps of [2, 1]) {
        checks.putAway({ top: shop, sha: checks.list()[0].sha, isHanded: true });
        expect(checks.list()).toEqual([]);
        expect(await pushAgain(checks)).toMatchObject({ keeps, isNews: false });
      }
      checks.putAway({ top: shop, sha: checks.list()[0].sha, isHanded: true });
      const last = await pushAgain(checks);
      expect(last).toMatchObject({ failed: ["units"], isNews: true });
      expect(last).not.toHaveProperty("keeps");
    });

    it("are news when nobody takes them, and then still go to an agent", async () => {
      const checks = checksWith(github(FAILS));
      await pushAgain(checks);
      await checks.keep({ sessionId: "a", cwd: shop, isOn: true });
      expect(checks.list()).toMatchObject([{ keeps: 3, isNews: false }]);
      await expect.poll(() => checks.list()[0].isNews, { timeout: 5_000 }).toBe(true);
      expect(checks.list()).toMatchObject([{ keeps: 3 }]);
    });

    it("are left alone again once they have passed, or somebody has put them away or changed their mind", async () => {
      const hub = github(FAILS);
      const checks = checksWith(hub);
      const isKept = async () => "keeps" in (await pushAgain(checks));
      await pushAgain(checks);
      const keep = (isOn: boolean) => checks.keep({ sessionId: "a", cwd: shop, isOn });
      await keep(true);
      expect(await isKept()).toBe(true);
      await keep(false);
      expect(checks.list()).toMatchObject([{ isNews: true }]);
      expect(await isKept()).toBe(false);
      await keep(true);
      checks.putAway({ top: shop, sha: checks.list()[0].sha });
      expect(await isKept()).toBe(false);
      await keep(true);
      hub.answers.splice(0, 1, [run("units", "success")]);
      expect(await pushAgain(checks)).toMatchObject({ says: "The check passed", isNews: true });
      expect(checks.list()[0]).not.toHaveProperty("keeps");
      hub.answers.splice(0, 1, FAILS);
      expect(await isKept()).toBe(false);
    });

    it("are wanted before they have run, and after a restart too", async () => {
      const sha = commit("one");
      pushed(sha);
      const before = checksWith(github([run("units", null)]));
      await before.keep({ sessionId: "a", cwd: shop, isOn: true });
      await expect.poll(() => before.list()).toMatchObject([{ sessionId: "a", sha, keeps: 3, isOver: false, isNews: false }]);
      await expect.poll(() => fs.readFileSync(path.join(folder, "following.json"), "utf8")).toContain('"keeps":3');
      before.close();
      const after = checksWith(github(FAILS));
      await after.open();
      await expect.poll(() => after.list()).toMatchObject([{ keeps: 3, isOver: true, isNews: false }]);
      expect(await pushAgain(after)).toMatchObject({ keeps: 3 });
    });
  });

  it("can be started again too when they were cancelled, and are no success", async () => {
    const sha = commit("one");
    pushed(sha);
    const hub = github([run("units", "success", 1), run("mac", "cancelled", 2), run("docs", "skipped", 3)]);
    const checks = checksWith(hub);
    await checks.look({ sessionId: "a", cwd: shop });
    await expect.poll(() => checks.list()).toMatchObject([{ passed: 1, cancelled: 1, failed: [], isOver: true, isNews: true, says: "1 of 3 checks passed, one was cancelled" }]);
    const found = await checks.of({ cwd: shop });
    expect(found).toMatchObject({ mayRepeat: true });
    expect(found!.checks.map(({ name, state }) => `${name} ${state}`)).toEqual(["mac cancelled", "units passed", "docs skipped"]);
    hub.answers.push([run("units", "success", 4), run("mac", "success", 5), run("docs", "skipped", 6)]);
    expect(await checks.repeat({ sessionId: "a", cwd: shop, sha })).toBeNull();
    expect(checks.list()).toMatchObject([{ cancelled: 0, done: 2, isOver: false, isNews: false }]);
    await expect.poll(() => checks.list()[0].says, { timeout: 5_000 }).toBe("2 of 3 checks passed, the others were skipped");
  });

  it("say why GitHub does not start them again", async () => {
    const sha = commit("one");
    pushed(sha);
    const hub = github([run("units", "failure")]);
    hub.refuses.says = "gh: Must have admin rights to Repository. (HTTP 403)\ngh: This API operation needs the \"repo\" scope.";
    const checks = checksWith(hub);
    expect(await checks.repeat({ sessionId: "a", cwd: shop, sha })).toBe("GitHub says: Must have admin rights to Repository.");
    expect(checks.list()).toEqual([]);
    expect(await checks.repeat({ sessionId: "a", cwd: shop, sha: "0".repeat(40) })).toMatch(/./);
    const passed = checksWith(github([run("units", "success")]));
    expect(await passed.of({ cwd: shop })).not.toHaveProperty("mayRepeat", true);
  });

  it("are over when all that is left waits for somebody's yes", async () => {
    pushed(commit("one"));
    const hub = github([run("units", "success"), { ...run("deploy", null), status: "waiting" }]);
    hub.suites.status = "waiting";
    const checks = checksWith(hub);
    await checks.look({ sessionId: "a", cwd: shop });
    await expect.poll(() => checks.list()).toMatchObject([{ isOver: true, says: "1 of 2 checks passed, one waits for your yes on GitHub" }]);
    expect((await checks.of({ cwd: shop }))!.checks.map(({ name, state }) => `${name} ${state}`)).toEqual(["deploy asks", "units passed"]);
  });

  it("are not through while a job still waits for its turn", async () => {
    pushed(commit("one"));
    const hub = github([run("units", "success")]);
    hub.suites.status = "in_progress";
    const checks = checksWith(hub);
    await checks.look({ sessionId: "a", cwd: shop });
    await expect.poll(() => checks.list()[0]?.done).toBe(1);
    await new Promise((done) => setTimeout(done, 80));
    expect(checks.list()[0]).toMatchObject({ total: 1, done: 1, isOver: false });
    hub.suites.status = "completed";
    await expect.poll(() => checks.list()[0].isOver).toBe(true);
  });

  it("are followed for the newest push of a branch, for each branch, and let go where nothing is checked", async () => {
    pushed(commit("one"));
    const hub = github([run("units", null)]);
    const checks = checksWith(hub);
    await checks.look({ sessionId: "a", cwd: shop });
    const sha = commit("two");
    pushed(sha);
    await checks.look({ sessionId: "a", cwd: shop });
    git("switch", "-qc", "docs");
    pushed(sha, "origin/docs");
    await checks.look({ sessionId: "a", cwd: shop });
    await expect.poll(() => checks.list().map((one) => `${one.branch} ${one.sha === sha}`)).toEqual(["main true", "docs true"]);
    checks.close();

    const none = checksWith(github([]));
    await none.look({ sessionId: "a", cwd: shop });
    await new Promise((done) => setTimeout(done, 400));
    expect(none.list()).toEqual([]);
    const stranger = github(new ChecksError("signin"));
    await checksWith(stranger).look({ sessionId: "a", cwd: shop });
    await new Promise((done) => setTimeout(done, 400));
    expect(stranger.asked.filter((what) => what.endsWith("check-runs"))).toHaveLength(5);
  });

  it("give an agent the names of what has failed, the logs as files, and the end of the first", async () => {
    const sha = commit("one");
    pushed(sha);
    const checks = checksWith(github([{ ...run("deploy", "failure"), details_url: "https://example.com/7", html_url: "https://example.com/7" }, run("app (windows-latest, 1)", "failure", 9), run("units", "success")]));
    const failure = await checks.logs({ cwd: shop, sha });
    const at = path.join(folder, `sam-shop-${sha.slice(0, 7)}`);
    expect(failure!.about.split("\n").slice(0, 9)).toEqual(["1. app (windows-latest, 1)", `   Its log: ${path.join(at, "1-app-windows-latest-1.log")}`, "2. deploy", "   https://example.com/7", "", "The end of the log of app (windows-latest, 1):", "", "npm test", " FAIL  src/cart.test.ts > rounds once"]);
    expect(fs.readFileSync(path.join(at, "1-app-windows-latest-1.log"), "utf8")).toContain("Post job cleanup.");
    expect(failure!.file).toBe(path.join(at, "what-failed.txt"));
    expect(fs.readFileSync(failure!.file, "utf8")).toBe(`${failure!.about}\n`);
    expect(await checks.logs({ cwd: shop, sha: "0".repeat(40) })).toBeNull();
  });
});

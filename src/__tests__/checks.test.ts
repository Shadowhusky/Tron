import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import type { Followed } from "../../shared/checks.cjs";

const require = createRequire(import.meta.url);
const { Checks, ChecksError, endOf, hostsOf, pushedIn, repositoryAt }: typeof import("../../shared/checks.cjs") = require("../../shared/checks.cjs");
const { plainEnv }: { plainEnv: (home: string) => Record<string, string> } = require("../../shared/git.cjs");

const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "tron-checks-")));
afterAll(() => fs.rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

let shop: string;
let folder: string;
const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=Sam", "-c", "user.email=sam@example.com", "-c", "init.defaultBranch=main", ...args], { cwd: shop, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
const commit = (words: string) => (git("commit", "-q", "--allow-empty", "-m", words), git("rev-parse", "HEAD"));
/** As after a push: Git notes over there what it has sent. */
const pushed = (sha: string, ref = "origin/main") => git("update-ref", `refs/remotes/${ref}`, sha);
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
    expect(await where()).toEqual({ top: shop, branch: "main", sha: null });
    pushed(first);
    commit("two");
    expect(await where()).toEqual({ top: shop, branch: "main", sha: first, host: "github.com", repo: "sam/shop" });
    git("switch", "-qc", "fix/rounding");
    expect(await where()).toMatchObject({ branch: "fix/rounding", sha: null });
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
  const ask = async (host: string, what: string) => {
    asked.push(`${host} ${what.replace(/[0-9a-f]{40}/, "<sha>").replace(/\?.*/, "")}`);
    if (what.includes("/logs")) return LOG;
    if (what.includes("/status")) return { statuses: [] };
    const now = answers.length > 1 ? answers.shift()! : answers[0];
    if (now instanceof Error) throw now;
    return { total_count: now.length, check_runs: now };
  };
  return { ask, asked };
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

describe("the checks of a branch", () => {
  const checksWith = (at: ReturnType<typeof github>, tell?: (list: Followed[]) => void) => new Checks({ folder, tell, ask: at.ask as never, pace: 0.002 });

  it("come with what has failed first, asked once for everybody who wants to know at the same time", async () => {
    pushed(commit("one"));
    const hub = github([run("units", "success"), run("windows", "failure", 9), run("mac", null), run("docs", "neutral")]);
    const checks = checksWith(hub);
    const [found, same] = await Promise.all([checks.of({ cwd: shop }), checks.of({ cwd: shop })]);
    expect(found!.checks.map(({ name, state }) => `${name} ${state}`)).toEqual(["windows failed", "mac runs", "units passed", "docs skipped"]);
    expect(found).toMatchObject({ branch: "main", url: expect.stringMatching(/^https:\/\/github\.com\/sam\/shop\/commit\/[0-9a-f]{40}$/) });
    expect(same).toEqual(found);
    expect(hub.asked).toEqual(["github.com repos/sam/shop/commits/<sha>/check-runs", "github.com repos/sam/shop/commits/<sha>/status"]);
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

  it("say why there are none", async () => {
    pushed(commit("one"));
    for (const why of ["missing", "signin", "hidden", "away"] as const) expect(await checksWith(github(new ChecksError(why))).of({ cwd: shop })).toMatchObject({ checks: [], why });
    git("remote", "set-url", "origin", "/srv/git/shop.git");
    expect(await checksWith(github([])).of({ cwd: shop })).toBeNull();
  });

  it("are followed after a push until all of them are through, and nobody asks without one", async () => {
    const first = commit("one");
    pushed(first);
    const told: Followed[][] = [];
    const hub = github([], [run("units", null), run("mac", null)], new ChecksError("away"), [run("units", "failure"), run("mac", null)], [run("units", "failure"), run("mac", "success")]);
    const checks = checksWith(hub, (list) => told.push(list));
    await checks.look({ sessionId: "a", cwd: shop });
    commit("two");
    await checks.look({ sessionId: "a", cwd: shop });
    expect(hub.asked).toEqual([]);
    const sha = commit("three");
    pushed(sha);
    await checks.look({ sessionId: "a", cwd: shop });
    await expect.poll(() => checks.list()[0]?.isOver, { timeout: 10_000 }).toBe(true);
    expect(checks.list()).toEqual([{ sessionId: "a", top: shop, branch: "main", sha, url: `https://github.com/sam/shop/commit/${sha}`, total: 2, done: 2, failed: ["units"], isOver: true, since: expect.any(Number) }]);
    expect(told.map(([now]) => (now ? `${now.done} of ${now.total}` : "-"))).toEqual(["-", "0 of 2", "1 of 2", "2 of 2"]);
    const count = hub.asked.length;
    await new Promise((done) => setTimeout(done, 100));
    expect(hub.asked).toHaveLength(count);

    checks.putAway({ top: shop, sha: first });
    expect(checks.list()).toHaveLength(1);
    checks.putAway({ top: shop, sha });
    expect(checks.list()).toEqual([]);
  });

  it("follow the newest push only, and let go where nothing is checked", async () => {
    pushed(commit("one"));
    const checks = checksWith(github([]));
    await checks.look({ sessionId: "a", cwd: shop });
    pushed(commit("two"));
    await checks.look({ sessionId: "a", cwd: shop });
    expect(checks.list()).toEqual([]);
    // A branch that was pushed before anybody looked is not one that has just been pushed.
    git("switch", "-qc", "old");
    pushed(git("rev-parse", "HEAD"), "origin/old");
    const quiet = github([run("units", null)]);
    const other = checksWith(quiet);
    await other.look({ sessionId: "a", cwd: shop });
    git("switch", "-q", "main");
    await other.look({ sessionId: "a", cwd: shop });
    await new Promise((done) => setTimeout(done, 60));
    expect(quiet.asked).toEqual([]);
  });

  it("give the logs of what has failed as files", async () => {
    const sha = commit("one");
    pushed(sha);
    const checks = checksWith(github([run("app (windows-latest, 1)", "failure", 9), { ...run("deploy", "failure"), details_url: "https://example.com/7", html_url: "https://example.com/7" }, run("units", "success")]));
    const [app, deploy, ...rest] = await checks.logs({ cwd: shop, sha });
    expect(rest).toEqual([]);
    expect(app).toMatchObject({ name: "app (windows-latest, 1)", file: path.join(folder, `sam-shop-${sha.slice(0, 7)}`, "app-windows-latest-1.log"), end: expect.stringContaining("expected 954 to be 955") });
    expect(fs.readFileSync(app.file!, "utf8")).toContain("Post job cleanup.");
    expect(deploy).toEqual({ name: "deploy", url: "https://example.com/7" });
    expect(await checks.logs({ cwd: shop, sha: "0".repeat(40) })).toEqual([]);
  });
});

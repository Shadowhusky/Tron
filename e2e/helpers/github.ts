import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { install, type Agents } from "./agents";

type Outcome = "success" | "failure" | "cancelled" | "skipped" | null;

const GH = String.raw`const fs = require("node:fs");
const path = require("node:path");
const [, , command, , host, what, , method] = process.argv;
const at = (name) => path.join(__dirname, name);
fs.appendFileSync(at("gh.log"), JSON.stringify({ command, host, what, method }) + "\n");
const { checks, why, round = 0 } = JSON.parse(fs.readFileSync(at("github.json"), "utf8"));
const fail = (words, code = 1) => (console.error(words), process.exit(code));
if (why === "signin") fail("To get started with GitHub CLI, please run:  gh auth login", 4);
if (why === "away") fail("error connecting to api.github.com");
const began = new Date(Date.now() - 8 * 60_000).toISOString();
const log = /actions\/jobs\/(\d+)\/logs/.exec(what);
if (what.endsWith("/rerun-failed-jobs")) {
  for (const name in checks) if (/failure|cancelled/.test(checks[name])) checks[name] = null;
  fs.writeFileSync(at("github.json"), JSON.stringify({ checks, round: round + 1 }));
} else if (log) {
  const line = (text) => began.replace("Z", "0000Z") + " " + text;
  console.log(["##[group]Run npm test", "npm test", "##[endgroup]", " FAIL  src/cart.test.ts > rounds once", "expected 954 to be 955", "##[error]Process completed with exit code 1."].map(line).join("\r\n"));
} else if (what.includes("/check-runs")) {
  const check_runs = Object.entries(checks).map(([name, conclusion], i) => {
    const url = "https://github.com/sam/shop/actions/runs/7/job/" + (100 * round + i + 1);
    return { name, conclusion, status: conclusion ? "completed" : "in_progress", started_at: began, completed_at: conclusion && new Date(Date.now() - 60_000).toISOString(), html_url: url, details_url: url };
  });
  console.log(JSON.stringify({ total_count: check_runs.length, check_runs }));
} else if (what.includes("/check-suites")) {
  console.log(JSON.stringify({ check_suites: [{ app: { slug: "github-actions" }, status: Object.values(checks).includes(null) ? "in_progress" : "completed" }] }));
} else console.log(JSON.stringify({ statuses: [] }));
`;

/** A GitHub without a network: `gh` answers from a file, and a push to it lands in a folder. */
export class GitHub {
  readonly #bin: string;

  constructor({ home, bin }: Agents) {
    this.#bin = bin;
    install(bin, "gh", GH);
    this.checks({});
    const over = path.join(home, "github", "sam", "shop.git");
    execFileSync("git", ["init", "-q", "--bare", "-b", "main", over]);
    fs.writeFileSync(path.join(home, ".gitconfig"), `[user]\n\tname = Sam\n\temail = sam@example.com\n[url "${over}"]\n\tinsteadOf = https://github.com/sam/shop.git\n`);
  }

  /** What was checked, with how it went. Null still runs. Somebody can start again there what has failed: then it is another `round`. */
  checks(checks: Record<string, Outcome>, { why, round }: { why?: "signin" | "away"; round?: number } = {}) {
    fs.writeFileSync(path.join(this.#bin, "github.json"), JSON.stringify({ checks, why, round }));
  }

  /** What Tron has asked for. */
  get asked(): { command: string; host: string; what: string; method: string }[] {
    const log = path.join(this.#bin, "gh.log");
    return fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\n").map((line) => JSON.parse(line)) : [];
  }
}

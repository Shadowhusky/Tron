import { describe, expect, it } from "vitest";
import { readStep, sayDeed, type Tense } from "../features/agent/stepText";
import { applyCliEvent } from "../services/ai/cliAgent/thread";

const labelled = (output: string, payload: object = {}, tense: Tense = "done") => {
  const { verb, folder, name } = sayDeed(readStep({ step: "executed", output, payload }), tense, "/srv/shop");
  return `${verb} ${folder}${name}`.trim();
};
/** The way a step of Claude Code or Codex arrives. */
const used = (name: string, input: object) => {
  const [step] = applyCliEvent([], { type: "tool_start", id: "1", name, input: input as Record<string, unknown> });
  return labelled(step.output, step.payload);
};

describe("what a command did, in one line", () => {
  it.each([
    ["npm test", "npm test"],
    ["cd /srv/shop && npm test", "npm test"],
    ['export NVM_DIR="$HOME/.nvm"; [ -s "$NVM_DIR/nvm.sh" ] && . "$NVM_DIR/nvm.sh"; nvm use 22 && npm test', "nvm use 22 && npm test"],
    ['S="/Volumes/My Disk; 4T/x"; grep -n total "$S/cart.ts"', 'grep -n total "$S/cart.ts"'],
    ["CI=1 NODE_ENV=test npm test", "npm test"],
    ["set -euo pipefail\necho '== tests'\nnpm test", "npm test"],
    ["mkdir -p out && cp a.txt out/", "cp a.txt out/"],
    ["(cd app && npm test)", "npm test"],
    ["{ date; npm test; }", "npm test"],
    ["TOKEN=$(cat .token; echo) curl -s https://example.com", "curl -s https://example.com"],
    ["for f in *.png; do sips -Z 800 $f; done", "for f in *.png; do sips -Z 800 $f; done"],
    ["cat /srv/shop/src/cart.ts", "cat src/cart.ts"],
    ["python3 - <<'E'\nprint(1)\nE", "python3 - <<'E' …"],
    // When there is nothing else, that was it.
    ["export A=1", "export A=1"],
    ["[ -d out ] || mkdir out", "[ -d out ] || mkdir out"],
    ["echo hello", "echo hello"],
  ])("%s", (command, said) => expect(labelled(`${command}\n---\nok`)).toBe(`Ran ${said}`));

  it("stands there whole while somebody is asked for a yes", () => {
    expect(labelled("export A=1; npm test", {}, "ask")).toBe("Run export A=1; npm test");
  });

  it("is what the agent says it is for, when it is long", () => {
    const input = { command: "npm test -- --reporter=dot --run src/cart.test.ts 2>&1 | tail -40", description: "Run the tests of the cart" };
    expect(used("Bash", input)).toBe("Run the tests of the cart");
    expect(used("Bash", { ...input, command: "npm test" })).toBe("Ran npm test");
  });
});

describe("a tool, the way somebody would say it", () => {
  it.each([
    ["mcp__claude_ai_Google_Calendar__list_events", {}, "Used list events (Google Calendar)"],
    ["mcp__plugin_chrome-devtools-mcp_chrome-devtools__take_screenshot", {}, "Used take screenshot (chrome-devtools)"],
    ["mcp__b0f3280f-eb7a-4621-8a27-2aa23f5580d5__search_threads", { query: "from:sam" }, "Used search threads from:sam"],
    ["mcp__claude-in-chrome__navigate", { url: "http://127.0.0.1:3000/cart_items" }, "Used navigate 127.0.0.1:3000/cart_items (claude-in-chrome)"],
    ["mcp__claude-in-chrome__computer", { action: "left_click" }, "Used computer left click (claude-in-chrome)"],
    ["mcp__claude-in-chrome__javascript_tool", { action: "javascript_exec" }, "Used javascript (claude-in-chrome)"],
    ["mcp__codex_apps__github.create_pull_request", {}, "Used create pull request (github)"],
    ["mcp__cua_repl__js", { title: "Open the cart", code: "x" }, "Open the cart"],
    ["SendMessage", { to: "tester", summary: "Run them again" }, "Told tester: Run them again"],
    ["SendMessage", { to: "a9a0e2b1c33d4", message: "Go on" }, "Wrote to another agent"],
    ["SendUserFile", { files: ["a.png", "b.png"] }, "Sent 2 files"],
    ["TaskStop", { task_id: "b1" }, "Stopped something in the background"],
    ["Monitor", { description: "the build", command: "x" }, "Waited for the build"],
    ["SomethingNew", { a: 1 }, "Used SomethingNew"],
  ])("%s %j", (name, input, said) => expect(used(name, input)).toBe(said));
});

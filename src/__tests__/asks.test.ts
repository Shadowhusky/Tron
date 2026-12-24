import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CommandAsk } from "../../shared/tronCommand.cjs";
import { answerAsk, dropAsk, hearAsk, isAsked, setAsks } from "../features/command/asks";
import { describeAsk } from "../features/command/describe";

const asker = { id: "one", byAgent: false, isTrusted: false };
const run = (n: number, command = "npm run dev", more: object = {}): CommandAsk => ({ what: "open", n, command, cwd: "/", ...asker, ...more });

describe("what an agent asks of Tron", () => {
  it("is said in the words of a question", () => {
    expect(describeAsk(run(1), "Claude Code")).toMatchObject({ title: "Let Claude Code run this in a terminal of its own?", code: "npm run dev", danger: false, lasting: true, yes: "Run" });
    expect(describeAsk(run(1), "").title).toBe("Run this in a terminal of its own?");
    const typing: CommandAsk = { what: "type", n: 1, child: "two", name: "docs", text: "yes\x1b[2J", ...asker };
    expect(describeAsk(typing, "Codex")).toMatchObject({ title: "Let Codex type this into “docs”?", yes: "Allow" });
    expect(describeAsk(typing, "Codex").code).not.toContain("\x1b");
    expect(describeAsk({ what: "press", n: 1, child: "two", name: "docs", keys: ["enter"], ...asker }, "Codex").title).toBe("Let Codex press enter in “docs”?");
    expect(describeAsk({ what: "show", n: 1, url: "https://example.org/?q=1", ...asker }, "Codex")).toMatchObject({ title: "Let Codex open this page?", code: "https://example.org/?q=1", lasting: false });
  });

  it("is asked each time when it can do harm", () => {
    expect(describeAsk(run(1, "rm -rf ~/work"), "Codex")).toMatchObject({ danger: true, lasting: false });
  });
});

describe("the questions of a session", () => {
  const send = vi.fn();
  beforeEach(() => vi.stubGlobal("window", { electron: { ipcRenderer: { send } } }));
  afterEach(() => {
    setAsks("one", []);
    send.mockClear();
    vi.unstubAllGlobals();
  });

  it("wait one after the other, each for its own answer", () => {
    hearAsk(run(1));
    hearAsk(run(1));
    hearAsk(run(2));
    answerAsk("one", "deny");
    expect(send.mock.calls).toEqual([["command.answer", { id: "one", n: 1, answer: "deny" }]]);
    expect(isAsked("one")).toBe(true);
    dropAsk({ id: "one", n: 2 });
    expect(isAsked("one")).toBe(false);
    answerAsk("one", "allow");
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("are not asked again after “Always allow here”, unless they can do harm", () => {
    hearAsk(run(1, "npm test", { isTrusted: true }));
    expect(send.mock.calls).toEqual([["command.answer", { id: "one", n: 1, answer: "allow" }]]);
    expect(isAsked("one")).toBe(false);
    hearAsk(run(2, "rm -rf ~/work", { isTrusted: true }));
    expect(isAsked("one")).toBe(true);
  });

  it("are those that are still open once the page is back", () => {
    hearAsk(run(1));
    hearAsk(run(2));
    setAsks("one", [run(2), run(3)]);
    answerAsk("one", "allow");
    answerAsk("one", "allow");
    expect(send.mock.calls.map(([, { n }]) => n)).toEqual([2, 3]);
    expect(isAsked("one")).toBe(false);
  });
});

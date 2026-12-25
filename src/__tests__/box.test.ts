import { describe, expect, it } from "vitest";
import { describeApproval } from "../features/box/approval";
import { keyState } from "../features/box/keyState";
import { asksAboutIt, readAs } from "../features/box/readAs";
import { rememberProgram } from "../utils/commandClassifier";
import { completeLine, fromHistory, stillFitting, withCompletions } from "../features/box/suggest";

const quiet = { act: "agent", fixed: false, filled: false, working: false, replying: false, searching: false, looking: false, here: true } as const;

describe("keyState", () => {
  it("says what happens next", () => {
    expect(keyState(quiet)).toEqual({ word: "", does: "focus", strong: false });
    expect(keyState({ ...quiet, act: "run", filled: true })).toEqual({ word: "Run", does: "send", strong: true });
    expect(keyState({ ...quiet, filled: true, replying: true }).word).toBe("Reply");
    expect(keyState({ ...quiet, act: "plan", fixed: true }).word).toBe("Plan");
  });

  it("queues while the agent works, and only stops with nothing typed", () => {
    expect(keyState({ ...quiet, working: true, filled: true }).does).toBe("queue");
    expect(keyState({ ...quiet, working: true }).does).toBe("stop");
  });

  it("does not promise to run anything while a program has the terminal", () => {
    expect(keyState({ ...quiet, act: "run", filled: true, taken: true }).word).toBe("Send");
    expect(keyState({ ...quiet, filled: true, taken: true }).word).toBe("Ask");
    expect(keyState({ ...quiet, act: "run", fixed: true, taken: true })).toEqual({ word: "Send", does: "focus", strong: false });
    // Return alone is an answer as well.
    expect(keyState({ ...quiet, act: "run", taken: true, asked: true })).toEqual({ word: "Send", does: "send", strong: true });
    expect(keyState({ ...quiet, act: "run", taken: true, asked: true, here: false })).toEqual({ word: "", does: "focus", strong: false });
  });

  it("is not filled while Enter goes to the terminal", () => {
    expect(keyState({ ...quiet, act: "run", filled: true, here: false }).strong).toBe(false);
  });
});

describe("asksAboutIt", () => {
  it.each(["what does this do?", "why is it asking", "is this safe?", "how long does it take", "为什么要安装这个", "解释一下"])("tells that %j is meant for the agent", (text) =>
    expect(asksAboutIt(text)).toBe(true),
  );
  it.each(["y", "?", "Ada", "my-app", "whatever", "1+41", "print(1)", "a todo app for my team", "SELECT 1;", "how"])("takes %j for an answer", (text) => expect(asksAboutIt(text)).toBe(false));
});

describe("readAs", () => {
  it("tells commands from requests", () => {
    expect(readAs("git status")).toBe("run");
    expect(readAs("why is the build slow?")).toBe("agent");
    expect(readAs("frobnicate main")).toBeNull();
    rememberProgram("frobnicate", true);
    expect(readAs("frobnicate main")).toBe("run");
  });
});

describe("describeApproval", () => {
  it("names the machine when it is not this computer", () => {
    expect(describeApproval("npm test", "command", null).title).toBe("Run this command?");
    expect(describeApproval("npm test", "command", "build-box").title).toBe("Run this on build-box?");
  });

  it("says that a command goes beside what runs, or that this has to stop", () => {
    expect(describeApproval("npm test", "beside", null)).toMatchObject({ title: "Run this in a terminal of its own?", code: "npm test", yes: "Run" });
    expect(describeApproval("npm test", "beside", "build-box").title).toBe("Run this on build-box, in a terminal of its own?");
    expect(describeApproval("npm run dev", "stop", null)).toMatchObject({ title: "Stop this program?", code: "npm run dev", yes: "Stop" });
    expect(describeApproval("?", "stop", "build-box")).toMatchObject({ title: "Stop what runs in the terminal on build-box?", code: undefined });
  });

  it("never offers to always allow something destructive", () => {
    for (const command of ["rm -rf /", "sudo rm -rf ~/work", "git push --force origin main"]) {
      const { danger, lasting } = describeApproval(command, "command", null);
      expect(lasting).toBe(!danger);
    }
    expect(describeApproval("rm -rf /", "command", null)).toMatchObject({ danger: true, lasting: false });
  });

  it("puts file changes and keys into words", () => {
    expect(describeApproval("Edit file: src/a.ts", "file", null)).toMatchObject({ title: "Change this file?", code: "src/a.ts", yes: "Allow" });
    expect(describeApproval("Write file: /work/atlas/src/a.ts", "file", null, "/work/atlas").code).toBe("src/a.ts");
    for (const outside of ["/work/atlas/../secret", "/work/atlas-old/a.ts"])
      expect(describeApproval(`Write file: ${outside}`, "file", null, "/work/atlas").code).toBe(outside);
    expect(describeApproval("[Ctrl+C][Enter]", "keys", null).title).toBe("Press Ctrl+C, Enter in the terminal?");
    expect(describeApproval("[Ctrl+C]", "keys", null, undefined, "npm run dev").title).toBe("Press Ctrl+C in “npm run dev”?");
  });
});

describe("suggestions", () => {
  it("puts a completion back into its line", () => {
    expect(completeLine("cat src/ma", "main.ts")).toBe("cat src/main.ts");
    expect(completeLine("cat src/ma", "src/main.ts")).toBe("cat src/main.ts");
    expect(completeLine("gi", "git")).toBe("git");
  });

  it("offers nothing for an empty box, also when something was just deleted", () => {
    const items = fromHistory("ip", ["ipconfig getifaddr en0"], []);
    expect(items).toHaveLength(1);
    expect(stillFitting("i", items)).toEqual(items);
    expect(stillFitting("", items)).toEqual([]);
    expect(stillFitting(" ", items)).toEqual([]);
  });

  it("offers the newest line first and each line once", () => {
    const earlier = fromHistory("git", ["git status", "git log", "git status"], ["git log", "git stash"]);
    expect(earlier.map((s) => s.line)).toEqual(["git status", "git log", "git stash"]);
    expect(withCompletions("git", earlier, ["git", "gitk"], "program").map((s) => s.line)).toEqual(["git status", "git log", "git stash", "gitk"]);
  });
});

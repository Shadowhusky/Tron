import { describe, expect, it } from "vitest";
import { keyState } from "../features/box/keyState";

const quiet = { act: "agent", fixed: false, filled: false, working: false, replying: false, searching: false, looking: false, here: true } as const;

describe("the key while the changes are answered", () => {
  it("adds a comment to marked lines, and only fills once something is typed", () => {
    expect(keyState({ ...quiet, marking: true })).toEqual({ word: "Add", does: "send", strong: false, plain: true });
    expect(keyState({ ...quiet, marking: true, filled: true, act: "run" })).toMatchObject({ word: "Add", strong: true });
    expect(keyState({ ...quiet, marking: true, working: true, filled: true }).word).toBe("Add");
  });

  it("sends waiting comments even when nothing is typed, and with a request that is typed", () => {
    expect(keyState({ ...quiet, notes: true })).toEqual({ word: "Send", does: "send", strong: true });
    expect(keyState({ ...quiet, notes: true, filled: true, act: "ask" }).word).toBe("Send");
  });

  it("still runs a command, and the comments wait", () => {
    expect(keyState({ ...quiet, notes: true, filled: true, act: "run" }).word).toBe("Run");
  });

  it("queues the comments while the agent works instead of stopping it", () => {
    expect(keyState({ ...quiet, notes: true, working: true })).toMatchObject({ word: "Queue", does: "queue" });
  });
});

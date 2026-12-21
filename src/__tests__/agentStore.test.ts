import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AgentStore } from "../contexts/AgentContext";
import { createSaver } from "../utils/saver";

const said = (output: string) => [{ step: "done", output }];
const state = (output: string) => ({ ...new AgentStore().getSessionSnapshot(""), agentThread: said(output) });
const changed = (store: AgentStore) => [...store.unsaved().keys()].sort();

describe("what is saved of the conversations", () => {
  it("is what changed since the last time", () => {
    const store = new AgentStore();
    store.setInitialStates(new Map([["a", state("one")], ["b", state("two")]]));
    expect(changed(store)).toEqual([]);

    store.setAgentThread("b", said("three"));
    store.updateState("a", { isThinking: true });
    expect(changed(store)).toEqual(["b"]);
    store.markSaved(store.unsaved());
    expect(changed(store)).toEqual([]);
  });

  it("keeps a change that came while the last one was being written", () => {
    const store = new AgentStore();
    store.setAgentThread("a", said("one"));
    const written = store.unsaved();
    store.setAgentThread("a", said("two"));
    store.markSaved(written);
    expect(store.unsaved().get("a")?.agentThread).toEqual(said("two"));
  });

  it("leaves out the steps of a damaged file that cannot be read", () => {
    const store = new AgentStore();
    const damaged = [{ step: "failed", output: 42 }, null, "done", ...said("fine"), { output: "no step" }];
    store.restoreSession("a", { agentThread: damaged as never });
    store.restoreSession("b", { agentThread: "gone" as never });
    expect(store.getSessionSnapshot("a").agentThread).toEqual(said("fine"));
    expect(store.getSessionSnapshot("b")).toMatchObject({ agentThread: [], isOverlayVisible: false });
  });

  it("drops sessions that are gone, also when they are read later than the layout", () => {
    const store = new AgentStore();
    store.keepOnly(["a"]);
    store.setInitialStates(new Map([["a", state("one")], ["old", state("two")]]));
    expect(store.unsaved()).toEqual(new Map([["old", undefined]]));

    store.forgetSession("a");
    store.setAgentThread("a", said("too late"));
    expect(store.unsaved().get("a")).toBeUndefined();
  });

  it("follows a session that got another id", () => {
    const store = new AgentStore();
    store.setInitialStates(new Map([["a", state("one")]]));
    store.moveSession("a", "b");
    expect(store.getSessionSnapshot("b").agentThread).toEqual(said("one"));
    expect(changed(store)).toEqual(["a", "b"]);
  });
});

describe("when it is saved", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("waits for a rest, but not for ever, and tries again what failed", async () => {
    const save = vi.fn(async () => true);
    const saver = createSaver(save, { rest: 500, most: 4000 });
    saver.soon();
    await vi.advanceTimersByTimeAsync(499);
    expect(save).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(save).toHaveBeenCalledTimes(1);

    for (let ms = 0; ms < 4000; ms += 100) {
      saver.soon();
      await vi.advanceTimersByTimeAsync(100);
    }
    expect(save).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(5000);
    save.mockResolvedValueOnce(false);
    save.mockClear();
    saver.soon();
    await vi.advanceTimersByTimeAsync(500);
    expect(save).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(4000);
    expect(save).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(save).toHaveBeenCalledTimes(2);
  });
});

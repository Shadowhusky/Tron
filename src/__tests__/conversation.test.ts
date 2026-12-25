import { describe, expect, it } from "vitest";
import type { AgentStep } from "../types";
import { changeSince, withChange, type Conversation } from "../utils/conversation";

const step = (name: string, output: string, payload?: AgentStep["payload"]): AgentStep => ({ step: name, output, ...(payload && { payload }) });
const talk = (thread: AgentStep[], more: Partial<Conversation> = {}): Conversation => ({
  thread, running: true, thinking: false, pending: null, replying: false, always: false, thinks: true, queue: [], paused: false, model: { provider: "ollama", model: "small" }, abilities: null, open: false, made: {}, ...more,
});
/** What a device has after the change went over the wire. */
const sent = (was: Conversation, now: Conversation) => {
  const change = changeSince(was, now, 1);
  return { change, there: change && withChange(JSON.parse(JSON.stringify(was)), JSON.parse(JSON.stringify(change))) };
};

describe("a conversation on another device", () => {
  const asked = step("separator", "Fix the login");
  const read = step("executed", "cat login.ts\n---\nlong");

  it("grows by what is new, not by all of it", () => {
    const was = talk([asked, read, step("streaming", "I will", { plainText: true })]);
    const now = talk([asked, read, step("streaming", "I will look", { plainText: true })]);
    const { change, there } = sent(was, now);
    expect(change).toEqual({ v: 1, more: " look" });
    expect(there).toEqual(now);
  });

  it("gets steps that came, changed and went", () => {
    const thinks = step("thinking", "Hm");
    for (const [was, now, count] of [
      [[asked], [asked, thinks], 1],
      [[asked, thinks, read], [asked, step("thought", "Hm."), read], 2],
      [[asked, read, step("streaming", "Al")], [asked, read, step("done", "All done")], 1],
      [[asked, read, thinks], [asked, read], 0],
      [[asked, read], [], 0],
    ] as [AgentStep[], AgentStep[], number][]) {
      const { change, there } = sent(talk(was), talk(now));
      expect(change!.steps).toHaveLength(count);
      expect(there!.thread).toEqual(now);
    }
  });

  it("hears of a question, the queue and the model, and of nothing that stayed", () => {
    const thread = [asked];
    const was = talk(thread);
    expect(changeSince(was, talk(thread, { queue: [], model: { provider: "ollama", model: "small" } }), 2)).toBeNull();
    const now = talk(thread, { pending: { command: "rm -rf build" }, queue: [{ id: "1", type: "agent", content: "And then test" }] });
    const { change, there } = sent(was, now);
    expect(change).toEqual({ v: 1, rest: { pending: { command: "rm -rf build" }, queue: [{ id: "1", type: "agent", content: "And then test" }] } });
    expect(there).toEqual(now);
    expect(sent(now, was).there!.pending).toBeNull();
  });
});

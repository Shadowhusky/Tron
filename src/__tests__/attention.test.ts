import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Attention, type Event } from "../../server/attention";

let told: string[];
let isThere: boolean;
let attention: Attention;
beforeEach(() => {
  vi.useFakeTimers();
  told = [];
  isThere = false;
  attention = new Attention(async ({ name, what }: Event) => (told.push(`${name} ${what}${isThere ? ", seen" : ""}`), !isThere));
});
afterEach(() => vi.useRealTimers());

const is = (state: "idle" | "working" | "waiting", id = "a") => attention.hear({ id, name: `Session ${id}`, working: state === "working", needsYou: state === "waiting" });
const pass = (seconds: number) => vi.advanceTimersByTimeAsync(seconds * 1000);

it("calls when an agent waits, and when it has finished", async () => {
  is("idle");
  is("working");
  await pass(40);
  is("waiting");
  await pass(4);
  expect(told).toEqual(["Session a needs"]);
  is("working");
  await pass(5);
  is("idle");
  await pass(4);
  expect(told).toEqual(["Session a needs", "Session a finished"]);
});

it("does not call for what is over in a moment, or was so before", async () => {
  is("waiting");
  await pass(60);
  is("idle");
  is("working");
  await pass(5);
  is("idle");
  await pass(60);
  is("working");
  await pass(60);
  is("waiting");
  await pass(1);
  is("working");
  await pass(60);
  is("idle");
  await pass(2);
  is("working");
  await pass(60);
  expect(told).toEqual([]);
});

it("waits while somebody is there, until they answer or leave", async () => {
  is("working");
  await pass(20);
  isThere = true;
  is("waiting");
  await pass(20);
  isThere = false;
  await pass(20);
  expect(told).toEqual(["Session a needs, seen", "Session a needs, seen", "Session a needs"]);
  await pass(300);
  expect(told).toHaveLength(3);
  is("working");
  await pass(20);
  isThere = true;
  is("waiting");
  await pass(4);
  is("working");
  isThere = false;
  await pass(60);
  expect(told.slice(3)).toEqual(["Session a needs, seen"]);
});

it("does not come back to something that has finished while somebody was there", async () => {
  is("working");
  await pass(60);
  isThere = true;
  is("idle");
  await pass(4);
  isThere = false;
  await pass(300);
  expect(told).toEqual(["Session a finished, seen"]);
});

it("knows several sessions, and forgets one that is closed", async () => {
  const all = (...ids: string[]) => attention.hearAll(ids.map((id) => ({ id, name: `Session ${id}`, working: false, needsYou: id !== "a" })));
  attention.hearAll(["a", "b", "c"].map((id) => ({ id, name: `Session ${id}`, working: true, needsYou: false })));
  await pass(20);
  all("a", "b", "c");
  all("a", "b");
  await pass(4);
  expect(told).toEqual(["Session a finished", "Session b needs"]);
});

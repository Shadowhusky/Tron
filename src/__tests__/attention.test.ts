import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Attention, type Event, type Told } from "../../server/attention";

let told: string[];
let answer: Told;
let attention: Attention;
beforeEach(() => {
  vi.useFakeTimers();
  told = [];
  answer = "told";
  attention = new Attention(async ({ name, what }: Event) => (told.push(`${name} ${what}${answer === "told" ? "" : `, ${answer}`}`), answer));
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

it("says what it is about, also when the next question follows at once", async () => {
  const asked: (string | undefined)[] = [];
  attention = new Attention(async ({ asks }) => (asked.push(asks), "told"));
  const asks = (text?: string) => attention.hear({ id: "a", name: "Orchard", working: false, needsYou: true, asks: text });
  attention.hear({ id: "a", name: "Orchard", working: true, needsYou: false });
  asks("Do you want to proceed?\nrm -rf build");
  await pass(4);
  // The phone that opens it makes the terminal narrower.
  asks("Do you want to\nproceed?\nrm -rf build");
  await pass(60);
  expect(asked).toEqual(["Do you want to proceed?\nrm -rf build"]);
  asks("Which library should we use?");
  await pass(4);
  expect(asked.slice(1)).toEqual(["Which library should we use?"]);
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
  answer = "here";
  is("waiting");
  await pass(4);
  answer = "seen";
  await pass(16);
  answer = "told";
  await pass(20);
  expect(told).toEqual(["Session a needs, here", "Session a needs, seen", "Session a needs"]);
  await pass(300);
  expect(told).toHaveLength(3);
  is("working");
  await pass(20);
  answer = "here";
  is("waiting");
  await pass(4);
  is("working");
  answer = "told";
  await pass(60);
  expect(told.slice(3)).toEqual(["Session a needs, here"]);
});

it("does not come back to what somebody has seen, and only once to what somebody may have missed", async () => {
  const finishes = async (while_: Told) => {
    is("working");
    await pass(60);
    answer = while_;
    is("idle");
    await pass(4);
  };
  await finishes("seen");
  answer = "told";
  await pass(300);
  expect(told.splice(0)).toEqual(["Session a finished, seen"]);
  await finishes("here");
  await pass(50);
  expect(told).toHaveLength(1);
  await pass(300);
  expect(told.splice(0)).toEqual(["Session a finished, here", "Session a finished, here"]);
  await finishes("here");
  answer = "told";
  await pass(300);
  expect(told).toEqual(["Session a finished, here", "Session a finished"]);
});

it("tells about a long command, but not about one of an agent", async () => {
  attention.ran("b", { command: "npm test", code: 0, ms: 20_000 });
  is("working");
  attention.ran("a", { command: "npm test", code: 0, ms: 20_000 });
  await pass(1);
  expect(told).toEqual(["npm test finished"]);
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

it("tells how checks went: once when the first has failed, or when all are through", async () => {
  const said: string[] = [];
  attention = new Attention(async ({ name, what, says }) => (said.push(`${name} ${what}: ${says}`), "told"));
  is("idle");
  const pushed = (sha: string, done: number, failed: string[], since = Date.now()) =>
    ({ sessionId: "a", top: "/shop", branch: "main", sha, url: "", total: 3, done, runs: 3 - done, passed: done - failed.length, failed, asks: 0, cancelled: 0, isOver: done === 3, isNews: failed.length > 0 || done === 3, since, says: `${failed.length} failed, ${done} of 3` });
  attention.checked([pushed("one", 0, [])]);
  attention.checked([pushed("one", 1, ["units"])]);
  attention.checked([pushed("one", 3, ["units", "mac"])]);
  attention.checked([pushed("two", 3, [])]);
  attention.checked([pushed("two", 3, []), pushed("old", 3, [], Date.now() - 600_000)]);
  await pass(1);
  expect(said).toEqual(["Session a finished: 1 failed, 1 of 3", "Session a finished: 0 failed, 3 of 3"]);
});

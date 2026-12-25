import { createRequire } from "node:module";
import { beforeEach, expect, it, vi } from "vitest";
import { wholeOrNot } from "../features/terminal/wholeOrNot";

const { TypedWhole, HandOver, BREATH_MS, RETURN_AFTER_MS }: typeof import("../../shared/typedWhole.cjs") = createRequire(import.meta.url)("../../shared/typedWhole.cjs");

let now: number;
let typed: InstanceType<typeof TypedWhole>;
beforeEach(() => {
  now = 1_000_000;
  typed = new TypedWhole();
});
const [shell, lost] = [{ pid: 1 }, { pid: 1, connected: false }];
/** What arrives of a line that somebody types without a pause. */
const type = (line: string, isThere: (at: number) => boolean, id = "a", gone?: object) => [...line].filter((key) => typed.mayPass(id, isThere((now += 80)) ? shell : gone, key, now)).join("");

it("lets nothing of a line through that began while the session was not there", () => {
  expect(type("ls\r", () => true)).toBe("ls\r");
  const back = now + 10 * 80;
  expect(type("cd old && rm -rf build\r", (at) => at >= back)).toBe("");
  expect(type("pwd\r", () => true, "b")).toBe("pwd\r");
  // Its connection is gone and will come back.
  const again = now + 10 * 80;
  expect(type("cd old && rm -rf build\r", (at) => at >= again, "b", lost)).toBe("");
  // After a pause somebody has seen that nothing stands there.
  now += BREATH_MS;
  expect(type("pwd\r", () => true)).toBe("pwd\r");
});

it("does not count what a terminal says by itself", () => {
  expect(typed.mayPass("a", undefined, "\x1b[I", now)).toBe(false);
  expect(typed.mayPass("a", shell, "l", now + 10)).toBe(true);
  expect(typed.mayPass("a", undefined, "l", now + 20)).toBe(false);
  expect(typed.mayPass("a", shell, "\x1b[?1;2c", now + 30)).toBe(true);
  expect(typed.mayPass("a", shell, "s", now + 40)).toBe(false);
});

it("goes for a page that has lost its own connection too", () => {
  const mayPass = wholeOrNot(() => now);
  const type = (line: string, isBack: (at: number) => boolean) => [...line].filter(() => ((now += 80), mayPass(!isBack(now)))).join("");
  const back = now + 10 * 80;
  expect(type("cd old && rm -rf build\r", (at) => at >= back)).toBe("");
  now += BREATH_MS;
  expect(type("pwd\r", () => true)).toBe("pwd\r");
});

it("leaves a program time between a paste and its Return, whether or not anybody is still there", () => {
  vi.useFakeTimers();
  try {
    const keys: string[] = [];
    const typist = new HandOver((id, some) => void keys.push(id + some));
    const paste = (text: string) => `\x1b[200~${text}\x1b[201~`;
    typist.type("a", "ls\r");
    typist.type("a", paste("two\rlines"));
    expect(keys.splice(0)).toEqual(["als\r", `a${paste("two\rlines")}`]);
    typist.type("a", `${paste("Fix it")}\r`);
    vi.advanceTimersByTime(RETURN_AFTER_MS - 1);
    // Another one, a stop and one of another session. The terminal answers by itself at once.
    typist.type("a", `${paste("And that")}\r`);
    typist.type("a", "\x1b");
    typist.type("b", "pwd\r");
    typist.type("a", "\x1b[?1;2c");
    expect(keys.splice(0)).toEqual([`a${paste("Fix it")}`, "bpwd\r", "a\x1b[?1;2c"]);
    vi.advanceTimersByTime(1);
    expect(keys.splice(0)).toEqual(["a\r", `a${paste("And that")}`]);
    vi.advanceTimersByTime(RETURN_AFTER_MS);
    expect(keys).toEqual(["a\r", "a\x1b"]);
  } finally {
    vi.useRealTimers();
  }
});

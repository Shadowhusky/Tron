import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { fetchOnce } from "../services/parts";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it("fetches a part once, tries a few times, and starts anew for the next one after it has given up", async () => {
  let isAway = true;
  const load = vi.fn(async () => {
    if (isAway) throw new Error("Failed to fetch");
    return "part";
  });
  const fetch = fetchOnce(load);
  const both = Promise.allSettled([fetch(), fetch()]);
  await vi.runAllTimersAsync();
  expect((await both).map(({ status }) => status)).toEqual(["rejected", "rejected"]);
  expect(load).toHaveBeenCalledTimes(4);

  const next = fetch();
  await vi.advanceTimersByTimeAsync(100);
  isAway = false;
  await vi.runAllTimersAsync();
  expect(await next).toBe("part");
  expect(await fetch()).toBe("part");
  expect(load).toHaveBeenCalledTimes(6);
});

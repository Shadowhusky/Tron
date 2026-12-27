import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { answerMenu, readChoices } from "../features/terminal/answerMenu";

/** A terminal with a menu that moves its mark a moment after a key. */
const menu = vi.hoisted(() => ({ rows: ["Yes", "Yes, always", "No"], mark: 0, title: "Do you want to proceed?", keys: [] as string[], loses: 0, stuck: false, drawn: Infinity }));
vi.mock("../services/terminalBuffer", () => ({
  readLastLines: () => ({ text: menu.title ? [menu.title, ...menu.rows.map((text, i) => `${i === menu.mark ? "❯" : " "} ${i + 1}. ${text}`)].slice(0, menu.drawn).join("\n") : "Working", above: 0 }),
}));
vi.mock("../services/keys", () => ({
  pressKeys: (_: string, key: string) => {
    menu.keys.push(key);
    if (menu.stuck || (key !== "\r" && menu.loses-- > 0)) return;
    setTimeout(() => {
      if (key === "\r") menu.title = "";
      else menu.mark = Math.min(menu.rows.length - 1, Math.max(0, menu.mark + (key === "\x1b[B" ? 1 : -1)));
    }, 80);
    // It draws its rows one after the other.
    if (menu.drawn < Infinity) for (let rows = 1; rows <= menu.rows.length + 1; rows++) setTimeout(() => (menu.drawn = rows), 80 + (rows - 1) * 100);
  },
}));

const [UP, DOWN] = ["\x1b[A", "\x1b[B"];
beforeEach(() => {
  vi.useFakeTimers();
  Object.assign(menu, { mark: 0, title: "Do you want to proceed?", keys: [], loses: 0, stuck: false, drawn: Infinity });
});
afterEach(() => vi.useRealTimers());
const answer = async (at: number, asked = readChoices("a")!) => {
  const said = answerMenu("a", asked, at);
  await vi.advanceTimersByTimeAsync(10_000);
  return said;
};

it("moves the mark, and presses Return only once it is there", async () => {
  expect(await answer(2)).toBe(true);
  expect(menu.keys).toEqual([DOWN, DOWN, "\r"]);
});

it("needs no arrows for the marked one, and goes up as well", async () => {
  expect(await answer(0)).toBe(true);
  expect(menu.keys).toEqual(["\r"]);
  Object.assign(menu, { mark: 2, title: "Go on?", keys: [] });
  expect(await answer(1)).toBe(true);
  expect(menu.keys).toEqual([UP, "\r"]);
});

it("looks again when a key got lost, and never takes another answer", async () => {
  menu.loses = 1;
  expect(await answer(2)).toBe(true);
  expect(menu.keys).toEqual([DOWN, DOWN, DOWN, "\r"]);
  expect(menu.mark).toBe(2);
});

it("waits until the whole menu is drawn again", async () => {
  menu.drawn = 4;
  expect(await answer(1)).toBe(true);
  expect(menu.keys).toEqual([DOWN, "\r"]);
});

it("presses no Return when the mark does not move, or the question is another one by now", async () => {
  menu.stuck = true;
  expect(await answer(1)).toBe(false);
  expect(menu.keys).not.toContain("\r");
  const asked = readChoices("a")!;
  Object.assign(menu, { stuck: false, title: "Delete everything?", keys: [] });
  expect(await answer(0, asked)).toBe(false);
  expect(menu.keys).toEqual([]);
});

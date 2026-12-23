import { describe, expect, it } from "vitest";
import { headlineOf, nextShown, NOTHING_YET, sentencesIn, timeToRead, wordsOf } from "../features/agent/subtitle";

const texts = (thought: string) => sentencesIn(thought).map(({ text, whole }) => (whole ? text : `${text}…`));

describe("the sentences of a thought", () => {
  it("are cut where a person would, not in names of files or versions", () => {
    expect(texts("I should read package.json first. If v2.5 calls tsc, e.g. in build, it stops.\nThen vite")).toEqual([
      "I should read package.json first.", "If v2.5 calls tsc, e.g. in build, it stops.", "Then vite…",
    ]);
  });
  it("leave out headlines, code and the marks of lists", () => {
    expect(texts("**Reading the config**\n\n- The **port** is fixed.\n1. It is `8080`.\n```ts\nconst a = 1. b\n```\nSo it clashes. ")).toEqual(["The port is fixed.", "It is `8080`.", "So it clashes."]);
  });
  it("are found in Chinese as well", () => {
    expect(texts("我先看看配置文件。如果端口被占用，就换一个！然后")).toEqual(["我先看看配置文件。", "如果端口被占用，就换一个！", "然后…"]);
  });
  it("begin where they stand in the thought", () => {
    const thought = "One thing here.\nAnother one there. And";
    for (const { text, from } of sentencesIn(thought)) expect(thought.slice(from).startsWith(text)).toBe(true);
    expect(sentencesIn(thought, 16).map(({ from }) => from)).toEqual([16, 35]);
  });
});

it("a headline is the newest one that is complete", () => {
  expect(headlineOf("**Looking at the layout**\n\nText.\n\n**Following `find()`**\n\nMore")).toBe("Following find()");
  expect(headlineOf("**Looking at the layout**\n\nText.\n\n**Follow")).toBe("Looking at the layout");
  expect(headlineOf("This is **important** here.\n")).toBe("");
});

describe("what is shown while a model thinks", () => {
  /** Lets a thought arrive at so many letters a second and notes what is on screen. */
  const watch = (thought: string, speed: number, every = 100) => {
    let shown = NOTHING_YET;
    const seen: { text: string; ms: number }[] = [];
    for (let now = 0; ; now += every) {
      shown = nextShown(thought.slice(0, Math.floor((now / 1000) * speed)), shown, now);
      if (shown.text && seen.at(-1)?.text !== shown.text) seen.push({ text: shown.text, ms: now });
      if ((now / 1000) * speed > thought.length + speed * 4) return seen;
    }
  };
  const THOUGHT = Array.from({ length: 24 }, (_, i) => `Sentence number ${i + 1} says something about the build. `).join("");

  it("is a whole sentence, long enough to be read, when the model is fast", () => {
    const seen = watch(THOUGHT, 600).filter(({ text }) => text.endsWith("."));
    expect(seen.length).toBeGreaterThan(1);
    expect(seen.length).toBeLessThan(6);
    seen.slice(1).forEach(({ ms }, i) => expect(ms - seen[i].ms).toBeGreaterThanOrEqual(1000));
    expect(seen.at(-1)!.text).toContain("number 24");
  });
  it("grows word by word, and leaves none out, when the model is slow", () => {
    const seen = watch(THOUGHT, 25);
    const whole = [...new Set(seen.filter(({ text }) => text.endsWith(".")).map(({ text }) => text))];
    expect(whole).toHaveLength(24);
    expect(seen.length).toBeGreaterThan(100);
  });
  it("starts again when the thought does", () => {
    const before = nextShown("The first try goes this way. ", NOTHING_YET, 0);
    expect(nextShown("Another try, which", before, 5000).text).toBe("Another try, which");
    expect(nextShown("", before, 5000).text).toBe("");
  });
  it("counts the words that were there, so that only new ones come in", () => {
    const first = nextShown("Now I read the", NOTHING_YET, 0);
    const next = nextShown("Now I read the package file. ", nextShown("Now I read the pack", first, 100), 200);
    expect(next).toMatchObject({ text: "Now I read the package file.", known: 5, since: 100 });
  });
});

it("a longer sentence stays longer, up to a limit", () => {
  expect(timeToRead("Short.")).toBe(1200);
  expect(timeToRead("x".repeat(100))).toBe(2600);
  expect(timeToRead("字".repeat(20))).toBe(2080);
  expect(timeToRead("x".repeat(900))).toBe(3600);
});

it("words keep their blanks, and know code", () => {
  expect(wordsOf("Read `src/a.ts` now")).toEqual([{ text: "Read ", code: false }, { text: "src/a.ts", code: true }, { text: " ", code: false }, { text: "now", code: false }]);
  expect(wordsOf("看配置").map(({ text }) => text)).toEqual(["看配", "置"]);
});

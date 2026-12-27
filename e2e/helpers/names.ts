import fs from "node:fs";
import path from "node:path";
import { expect, type Page } from "@playwright/test";
import { readGaps, whenStill } from "./gaps";
import { readSight } from "./sight";

const SRC = path.join(import.meta.dirname, "../../src");
const source = fs
  .readdirSync(SRC, { recursive: true, encoding: "utf8" })
  .filter((name) => /\.tsx?$/.test(name))
  .map((name) => fs.readFileSync(path.join(SRC, name), "utf8").replace(/\s+/g, " "))
  .join("\n");
/** What Tron says itself is as long as it is. A lone word in small letters is one of its own only between two values. */
const isOwn = (text: string) => (/\s|^\p{Lu}/u.test(text) ? source.includes(text) : /^\p{L}+$/u.test(text) && new RegExp(`[>}] ?${text} ?[<{]`).test(source));
/** Short forms that Tron makes from numbers and keys, tables, which scroll sideways, what lies behind a text field, and steps, where the folder gives way to the name of a file. */
const SHORT = "kbd, time, mark, output, table, .plan, .key, .terminal-keys, .step-result, .step-label, .connect-slot, .change-count, .change-kind, .change-gap, .made-files, .home-code, .composer-copy, .menu-head";
/** People and programs give names of any length, and a model has no place in its name where a line could end. */
const NAMES = [
  "qwen_coder_480b_a35b_instruct_with_a_name_that_never_ends_and_has_no_place_to_break_q4_k_m_gguf",
  "Round the totals once at the end and check every discount again before the release of the shop",
];

/** A place looks the same on every screen, so each costs its time once. */
const seen = new Set<string>();

/** Gives everything on screen that has a name a very long one, one after the other, and expects that all else stays in its place. */
export async function expectRoomForNames(page: Page, screen: string) {
  expect.soft(await findCramped(page), screen).toEqual([]);
}

export async function findCramped(page: Page) {
  const texts = await page.evaluateHandle(readTexts, SHORT);
  const faults = new Set<string>();
  let wrote = false;
  const frames = () => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  const look = async () => {
    const gaps = await page.evaluate(readGaps, {});
    // A name may end in dots, wherever it stands.
    return [...(await page.evaluate(readSight)).filter((fault) => !fault.endsWith("ends in dots")), ...gaps.flatMap(({ what, fault }) => (/cut off|to nothing|text -/.test(fault) ? [`${what}: ${fault}`] : []))];
  };
  try {
    for (const [n, { text, place }] of (await texts.evaluate(({ found }) => found.map(({ text, place }) => ({ text, place })))).entries()) {
      if (isOwn(text) || seen.has(place)) continue;
      seen.add(place);
      wrote = true;
      /** Without words it gets back what it had, with every blank. */
      const write = (words?: string) => texts.evaluate(({ found }, [n, words]) => void (found[n].node.data = words ?? found[n].was), [n, words] as const);
      for (const name of NAMES) {
        const before = new Set(await look());
        await write(name);
        let wrong: string[] = [];
        // What follows with a spring gets the time to arrive.
        for (let tries = 0; tries < 10; tries++) {
          await frames();
          wrong = (await look()).filter((fault) => !before.has(fault));
          if (!wrong.length) break;
          await page.waitForTimeout(100);
        }
        await write();
        await frames();
        for (const fault of wrong) faults.add(`“${text.trim().slice(0, 40)}” in ${place}, as long as it can be: ${fault}`);
      }
    }
  } finally {
    await texts.evaluate(({ still }) => still.remove());
    await texts.dispose();
  }
  // What had grown goes back with a spring too.
  if (wrote) await whenStill(page, "what had a long name");
  return [...faults];
}

/** Every text that can be seen, with the elements it is in. Runs in the page. */
function readTexts(short: string) {
  const still = document.head.appendChild(document.createElement("style"));
  still.textContent = "*, ::before, ::after { transition: none !important; }";
  const nameOf = (el: Element) => el.tagName.toLowerCase() + (typeof el.className === "string" && el.className ? `.${el.className.trim().split(/\s+/).slice(0, 2).join(".")}` : "");
  const found: { node: Text; was: string; text: string; place: string }[] = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    const el = node.parentElement;
    if (!el || !/\p{L}{2}/u.test(node.data) || el.closest(`.xterm, .cm-editor, .sr-only, .ghost, script, style, noscript, svg, [inert], ${short}`)) continue;
    const box = el.getBoundingClientRect();
    if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) || box.bottom < 0 || box.top > innerHeight || box.right < 0 || box.left > innerWidth || !box.width) continue;
    const around: string[] = [];
    for (let at: Element | null = el; at && at !== document.body && around.length < 4; at = at.parentElement) around.unshift(nameOf(at));
    found.push({ node, was: node.data, text: node.data.replace(/\s+/g, " ").trim(), place: `${around.join(" > ")} at ${innerWidth < 600 ? "phone" : innerWidth < 900 ? "small" : "full"} width` });
  }
  return { still, found };
}

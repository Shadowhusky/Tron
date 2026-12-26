const FIRST = ["400 14px 'Tron Mono'", "700 14px 'Tron Mono'", "400 14px 'Tron Sans'"];
const PATIENCE_MS = 1_500;
const AGAIN_MS = [200, 1_000, 5_000, 30_000, 120_000, 600_000];

/** Rules and fonts are listed in different places, and have only this in common. */
const nameOf = (family: string, range: string) => `${family.replace(/["']/g, "")} ${(range || "U+0-10FFFF").toUpperCase()}`;
const nameOfFont = ({ family, unicodeRange }: FontFace) => nameOf(family, unicodeRange);

/** A browser never asks again for a font that did not arrive. With a new rule it is a new one. */
function fetchMissing() {
  const missing = [...document.fonts].filter(({ status }) => status === "error").map(nameOfFont);
  for (const sheet of document.styleSheets) {
    [...sheet.cssRules].forEach((rule, i) => {
      if (!(rule instanceof CSSFontFaceRule) || !missing.includes(nameOf(rule.style.getPropertyValue("font-family"), rule.style.getPropertyValue("unicode-range")))) return;
      sheet.deleteRule(i);
      sheet.insertRule(rule.cssText, i);
    });
  }
  // Somebody has asked for them before.
  for (const font of document.fonts) if (missing.includes(nameOfFont(font))) font.load().catch(() => {});
}

let tries = 0;
let next: Promise<void> | undefined;
const nextTry = () =>
  (next ??= new Promise((done) => {
    const wait = AGAIN_MS[tries++];
    if (wait === undefined) return;
    setTimeout(() => {
      next = undefined;
      fetchMissing();
      done();
    }, wait);
  }));

const arrive = (): Promise<unknown> => Promise.all(FIRST.map((font) => document.fonts.load(font))).catch(() => nextTry().then(arrive));

/** Terminals measure a character once, so their font has to be in before they open. What takes longer comes later. */
export function fontsReady() {
  document.fonts.addEventListener("loadingerror", () => void nextTry());
  return Promise.race([arrive(), new Promise((resolve) => setTimeout(resolve, PATIENCE_MS))]);
}

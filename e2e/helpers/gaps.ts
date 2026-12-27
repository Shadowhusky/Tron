import { expect, type Page } from "@playwright/test";

export interface Finding {
  what: string;
  text: string;
  fault: string;
  /** Top, right, bottom and left, from the edge to the nearest thing inside. */
  gaps: [number, number, number, number];
  box: { x: number; y: number; width: number; height: number };
}

/** Lines of code touch each other, like in every editor, and the number of suggestions lies on the colour of the box. */
const LINES = ".change-line, .composer-more";

/** A step that runs counts its seconds. */
const withoutNumbers = (found: string) => found.replace(/"text":"[^"]*"/g, (text) => text.replace(/\d+/g, "0"));

/** Waits until nothing moves any more, and gives what is on the screen then. */
export async function whenStill(page: Page, screen: string) {
  let last = "";
  let still = 0;
  // On a busy computer a movement can pause, so nothing may change over a few frames in a row.
  const readAgain = async () => {
    const before = last;
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    last = JSON.stringify(await page.evaluate(readGaps, { all: true, ignore: LINES }));
    return (still = withoutNumbers(before) === withoutNumbers(last) ? still + 1 : 0);
  };
  await expect.poll(readAgain, { message: `${screen} keeps moving`, intervals: [80] }).toBeGreaterThan(2);
  return JSON.parse(last) as Finding[];
}

/** Expects the same room on every side of everything on screen. */
export async function expectEvenGaps(page: Page, screen: string) {
  const faults = (await whenStill(page, screen)).flatMap(({ what, text, fault }) => (fault ? [`${what} (${text}): ${fault}`] : []));
  expect.soft(faults, screen).toEqual([]);
}

/**
 * Finds text and controls that sit too close to the edge around them, or closer to one side than to
 * the other. Runs in the page, so it cannot use anything from outside itself.
 */
export function readGaps({ all = false, ignore = "" } = {}): Finding[] {
  interface Box { left: number; top: number; right: number; bottom: number }
  interface Item extends Box { el: Element; kind: "text" | "icon" | "surface"; text: string; fault?: string }
  interface Surface extends Item { empty: boolean; owner: Element; sides: [boolean, boolean, boolean, boolean] }

  const brush = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true })!;
  const seen = new Map<string, number[]>();
  const colour = (css: string) => {
    let found = seen.get(css);
    if (!found) {
      brush.clearRect(0, 0, 1, 1);
      brush.fillStyle = css;
      brush.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = brush.getImageData(0, 0, 1, 1).data;
      seen.set(css, (found = [r, g, b, a / 255]));
    }
    return found;
  };
  const over = (top: number[], under: number[]) => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3])).concat(1);
  const apart = (a: number[], b: number[]) => Math.max(...[0, 1, 2].map((i) => Math.abs(a[i] - b[i])));

  const painted = new Map<Element, number[]>();
  const paint = (el: Element | null): number[] => {
    if (!el) return [0, 0, 0, 1];
    let found = painted.get(el);
    if (!found) painted.set(el, (found = over(colour(getComputedStyle(el).backgroundColor), paint(el.parentElement))));
    return found;
  };

  const whole: Box = { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
  const meet = (a: Box, b: Box): Box => ({ left: Math.max(a.left, b.left), top: Math.max(a.top, b.top), right: Math.min(a.right, b.right), bottom: Math.min(a.bottom, b.bottom) });
  /** Something that turns is measured as if it stood still. */
  const boxOf = (el: Element): Box & { width: number; height: number } => {
    const box = el.getBoundingClientRect();
    const { animationName, width, height } = getComputedStyle(el);
    if (!/\bturn\b/.test(animationName)) return box;
    const [w, h] = [parseFloat(width) || box.width, parseFloat(height) || box.height];
    const [left, top] = [(box.left + box.right - w) / 2, (box.top + box.bottom - h) / 2];
    return { left, top, right: left + w, bottom: top + h, width: w, height: h };
  };
  const clips = new Map<Element, Box>();
  /** What the elements around this one leave to be seen of it. */
  const clip = (el: Element | null): Box => {
    if (!el || el === document.body) return whole;
    let found = clips.get(el);
    if (!found) {
      found = clip(el.parentElement);
      if (/hidden|auto|scroll|clip/.test(getComputedStyle(el).overflow)) found = meet(found, el.getBoundingClientRect());
      clips.set(el, found);
    }
    return found;
  };
  const wide = (box: Box) => box.right - box.left;
  const high = (box: Box) => box.bottom - box.top;
  const area = (box: Box) => wide(box) * high(box);
  const shown = (el: Element) => el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  const skipped = (el: Element) => !!el.closest(".xterm, .cm-editor, .sr-only, script, style, noscript");

  const surfaces: Surface[] = [];
  const items: Item[] = [];
  const edgesOf = (style: CSSStyleDeclaration, behind: number[]) => {
    const fill = colour(style.backgroundColor);
    const filled = style.backgroundImage !== "none" || (fill[3] > 0.01 && apart(over(fill, behind), behind) >= 4);
    const ring = [...style.boxShadow.matchAll(/((?:rgba?|color|oklab)\([^)]+\)) 0px 0px 0px (\d*\.?\d+)px/g)].some(([, css, size]) => Number(size) > 0 && apart(over(colour(css), behind), behind) >= 5);
    const line = (side: "Top" | "Right" | "Bottom" | "Left") => {
      const css = style[`border${side}Color`];
      return filled || ring || (parseFloat(style[`border${side}Width`]) > 0 && style[`border${side}Style`] !== "none" && apart(over(colour(css), behind), behind) >= 5);
    };
    return [line("Top"), line("Right"), line("Bottom"), line("Left")] as Surface["sides"];
  };
  const nameOf = (el: Element) => {
    const data = [...el.attributes].filter(({ name }) => /^data-(kind|state|open|here|line|sheet|testid)$/.test(name)).map(({ name, value }) => `[${name.slice(5)}${value && value !== "true" ? `=${value}` : ""}]`);
    return el.tagName.toLowerCase() + (typeof el.className === "string" && el.className ? `.${el.className.trim().split(/\s+/).slice(0, 2).join(".")}` : "") + data.join("");
  };

  for (const el of document.body.querySelectorAll("*")) {
    if (el instanceof SVGElement && !(el instanceof SVGSVGElement)) continue;
    if (skipped(el) || !shown(el)) continue;
    const box = meet(boxOf(el), clip(el.parentElement));
    if (wide(box) < 2 || high(box) < 2) continue;
    if (el instanceof SVGSVGElement) {
      const turns = /\bturn\b/.test(getComputedStyle(el).animationName);
      const parts = turns ? [boxOf(el)] : [...el.querySelectorAll("path, circle, rect, line, polyline, polygon, ellipse")].map((part) => part.getBoundingClientRect()).filter((r) => r.width || r.height);
      if (parts.length) {
        const ink = meet({ left: Math.min(...parts.map((r) => r.left)), top: Math.min(...parts.map((r) => r.top)), right: Math.max(...parts.map((r) => r.right)), bottom: Math.max(...parts.map((r) => r.bottom)) }, clip(el));
        items.push({ ...ink, el, kind: "icon", text: "" });
      }
      continue;
    }
    const style = getComputedStyle(el);
    const behind = paint(el.parentElement);
    const real = boxOf(el);
    const add = (at: Box, has: Surface["sides"], empty: boolean) => {
      // An edge that a scrolling part hides is no edge to anybody.
      const sides = [has[0] && box.top - real.top < 1, has[1] && real.right - box.right < 1, has[2] && real.bottom - box.bottom < 1, has[3] && box.left - real.left < 1] as Surface["sides"];
      if (!sides.some(Boolean)) return;
      const item = { left: at.left, top: at.top, right: at.right, bottom: at.bottom, el, text: "" };
      if (wide(at) < 20 || high(at) < 18) items.push({ ...item, kind: "icon" });
      else surfaces.push({ ...item, kind: "surface", empty, owner: empty ? (el.parentElement ?? el) : el, sides });
    };
    // What sticks to an edge while the rest scrolls is a part of what it sticks to.
    if (style.position !== "sticky") add(box, edgesOf(style, behind), !el.childNodes.length && !/^(INPUT|TEXTAREA|SELECT|IMG|CANVAS|IFRAME)$/.test(el.tagName));
    for (const part of ["::before", "::after"]) {
      const its = getComputedStyle(el, part);
      if (its.content === "none" || its.position !== "absolute" || its.visibility === "hidden" || Number(its.opacity) < 0.1) continue;
      const [left, top, width, height] = [its.left, its.top, its.width, its.height].map(parseFloat);
      if (![left, top, width, height].every(Number.isFinite) || width < 24 || height < 18) continue;
      const at = meet({ left: real.left + left, top: real.top + top, right: real.left + left + width, bottom: real.top + top + height }, clip(el));
      const sides = edgesOf(its, paint(el));
      if (sides.some(Boolean)) surfaces.push({ ...at, el, kind: "surface", text: "", empty: true, owner: el, sides });
    }
    if (/^(IMG|CANVAS|VIDEO|IFRAME|WEBVIEW)$/.test(el.tagName)) items.push({ ...box, el, kind: "icon", text: "" });
  }
  for (const el of document.querySelectorAll(".xterm-screen")) if (shown(el)) items.push({ ...meet(el.getBoundingClientRect(), clip(el)), el, kind: "icon", text: "the terminal" });

  const fonts = new Map<string, { up: number; down: number; cap: number }>();
  const fontOf = (style: CSSStyleDeclaration) => {
    const font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    let found = fonts.get(font);
    if (!found) {
      brush.font = font;
      const it = brush.measureText("H");
      fonts.set(font, (found = { up: it.fontBoundingBoxAscent, down: it.fontBoundingBoxDescent, cap: it.actualBoundingBoxAscent }));
    }
    return { ...found, font };
  };
  /** From the top of a capital letter to the line it stands on, which is what the eye takes as the text. */
  const inkOf = (line: Box, style: CSSStyleDeclaration): Box => {
    const { up, down, cap } = fontOf(style);
    const base = line.top + (high(line) - up - down) / 2 + up;
    return { left: line.left, right: line.right, top: base - cap, bottom: base };
  };

  /** Text that does not fit ends in dots, or fades out. A field that has the focus shows no dots. */
  const ends = (el: Element) => {
    for (let at: Element | null = el, n = 0; at && n < 4; at = at.parentElement, n++) {
      const { textOverflow, maskImage } = getComputedStyle(at);
      if (textOverflow === "ellipsis" || maskImage !== "none") return true;
    }
    return false;
  };
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const el = node.parentElement;
    const text = node.textContent?.trim();
    if (!el || !text || skipped(el) || !shown(el)) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    const style = getComputedStyle(el);
    for (const line of range.getClientRects()) {
      if (line.width < 1) continue;
      const seenOf = meet(line, clip(el));
      if (wide(seenOf) < 1 || high(seenOf) < line.height * 0.4) continue;
      const lost = line.width - wide(seenOf);
      // A folder makes room before the name of its file does, down to the dots.
      const fault = lost > 8 && wide(seenOf) < 20 && !el.closest(".step-folder") ? "squeezed to nothing" : lost > 1.5 && !ends(el) ? "cut off" : undefined;
      items.push({ ...meet(inkOf(line, style), clip(el)), el, kind: "text", text, fault });
    }
  }
  for (const el of document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea")) {
    const words = el.value || el.placeholder;
    if (skipped(el) || !shown(el) || !words || /^(checkbox|radio|range|color|file)$/.test(el.type)) continue;
    const style = getComputedStyle(el);
    const box = el.getBoundingClientRect();
    const inner = { left: box.left + parseFloat(style.borderLeftWidth) + parseFloat(style.paddingLeft), right: box.right - parseFloat(style.borderRightWidth) - parseFloat(style.paddingRight) };
    brush.font = fontOf(style).font;
    const width = brush.measureText(words.split("\n")[0]).width;
    const right = Math.min(inner.right, inner.left + width);
    const fault = !el.value && el.tagName === "INPUT" && inner.left + width - inner.right > 2 && (!ends(el) || el === document.activeElement) ? "cut off" : undefined;
    const line = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.3;
    const top = el.tagName === "INPUT" ? (box.top + box.bottom - line) / 2 : box.top + parseFloat(style.borderTopWidth) + parseFloat(style.paddingTop);
    items.push({ ...inkOf({ left: inner.left, right, top, bottom: top + line }, style), el, kind: "text", text: words, fault });
  }

  const inside = (box: Box, x: number, y: number) => x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
  /** Something floating may lie over it. */
  const onTop = (item: Item) => {
    const [x, y] = [(item.left + item.right) / 2, (item.top + item.bottom) / 2];
    const hit = document.elementFromPoint(x, y);
    if (!hit || hit === item.el || hit.contains(item.el) || item.el.contains(hit)) return !!hit;
    if ((item as Surface).empty && (item as Surface).owner.contains(hit)) return true;
    const cover = surfaces.filter((s) => !s.empty && s.el.contains(hit) && inside(s, x, y)).sort((a, b) => area(a) - area(b))[0];
    return !cover || cover.el.contains(item.el);
  };
  const around = (item: Item) => {
    const [x, y] = [(item.left + item.right) / 2, (item.top + item.bottom) / 2];
    return surfaces
      .filter((s) => s !== item && s.owner.contains(item.el) && (s.el !== item.el || item.kind === "text") && !(item.kind === "surface" && area(s) <= area(item) + 1) && inside(s, x, y))
      .sort((a, b) => area(a) - area(b))[0];
  };

  const held = new Map<Surface, Item[]>();
  /** Something floating covers a part of these, so what is left says little about the whole. */
  const hidden = new Set<Surface>();
  for (const item of [...items, ...surfaces]) {
    const home = around(item);
    if (!home) continue;
    if (!onTop(item)) {
      hidden.add(home);
      continue;
    }
    if (item.kind === "surface" && wide(home) - wide(item) < 3 && high(home) - high(item) < 3) continue;
    // A single line across something is a divider, not a thing in it.
    if (item.kind === "surface" && (item as Surface).sides.filter(Boolean).length < 2) continue;
    held.set(home, [...(held.get(home) ?? []), item]);
  }

  const findings: Finding[] = [];
  const round = (n: number) => Math.round(n * 10) / 10;
  for (const [surface, inner] of held) {
    if (ignore && surface.el.matches(ignore)) continue;
    const scroller = [...surface.el.querySelectorAll("*"), surface.el].filter((e) => /auto|scroll/.test(getComputedStyle(e).overflowY) && e.scrollHeight > e.clientHeight + 1);
    const goesOn = { up: scroller.some((e) => e.scrollTop > 1), down: scroller.some((e) => e.scrollTop + e.clientHeight < e.scrollHeight - 1) };
    const gap = (of: Item[]): Finding["gaps"] => [
      Math.min(...of.map((i) => i.top)) - surface.top,
      surface.right - Math.max(...of.map((i) => i.right)),
      surface.bottom - Math.max(...of.map((i) => i.bottom)),
      Math.min(...of.map((i) => i.left)) - surface.left,
    ].map(round) as Finding["gaps"];
    const gaps = gap(inner);
    const words = inner.filter((i) => i.kind === "text");
    const inline = getComputedStyle(surface.el).display === "inline";
    const [top, , bottom] = gaps;
    const faults: string[] = [];
    const oneLine = high(surface) <= 52 && Math.max(...inner.map((i) => i.top)) < Math.min(...inner.map((i) => i.bottom));
    const names = ["top", "right", "bottom", "left"];

    if (words.length) {
      const near = gap(words);
      const least = inline ? [3, 3, 3, 3] : oneLine ? [4, 6, 4, 6] : [10, 10, 10, 10];
      near.forEach((g, i) => {
        if (surface.sides[i] && g < least[i] && !(i === 0 && goesOn.up) && !(i === 2 && goesOn.down)) faults.push(`text ${g} from the ${names[i]}`);
      });
    }
    for (const i of inner) if (i.fault) faults.push(`“${i.text.slice(0, 30)}” is ${i.fault}`);
    if (oneLine && words.length && surface.sides[0] && surface.sides[2]) {
      const [up, , down] = gap(words);
      if (Math.abs(up - down) > 3) faults.push(`text off the middle by ${round((up - down) / 2)}`);
    }
    // A button has room around its own words, so it stands closer to an edge than text does. An icon is seldom as wide as its place.
    const edge = (side: 0 | 1 | 2 | 3) => {
      const near = inner.filter((i) => gap([i])[side] - gaps[side] < 1.5);
      const kind = near.some((i) => i.text === "the terminal") ? "terminal" : (["text", "surface", "icon"] as const).find((k) => near.some((i) => i.kind === k))!;
      return { gap: gaps[side], kind };
    };
    const uneven = (a: ReturnType<typeof edge>, b: ReturnType<typeof edge>, most: number) => {
      const kinds = [a.kind, b.kind];
      if (kinds.includes("terminal") || a.gap > 48 || b.gap > 48) return false;
      // A little more room below than above looks even.
      if (a.kind === b.kind) return a.gap - b.gap > most || b.gap - a.gap > most + 4;
      if (kinds.includes("icon")) return Math.abs(a.gap - b.gap) > 10;
      const [words, thing] = a.kind === "text" ? [a, b] : [b, a];
      return words.gap - thing.gap > 14 || thing.gap - words.gap > 4;
    };
    const window = wide(surface) > innerWidth - 2 || high(surface) > innerHeight - 2;
    if (!oneLine && !window && surface.sides[0] && surface.sides[2] && !goesOn.up && !goesOn.down && !hidden.has(surface) && uneven(edge(0), edge(2), 6)) faults.push(`top ${top}, bottom ${bottom}`);
    for (const thing of inner) {
      if (window || oneLine || thing.kind !== "surface" || wide(thing) < wide(surface) * 0.7 || !surface.sides[1] || !surface.sides[3]) continue;
      const [, r, , l] = gap([thing]);
      if (l < 48 && r < 48 && Math.abs(l - r) > 4) faults.push(`${nameOf(thing.el)} is ${l} from the left and ${r} from the right`);
    }
    // A button in a corner is as far from one edge as from the other.
    for (const thing of inner) {
      if (window || thing.kind !== "surface" || !(thing as Surface).sides.every(Boolean)) continue;
      const [t, r, b, l] = gap([thing]);
      for (const [y, x, at] of [[t, l, "top left"], [t, r, "top right"], [b, l, "bottom left"], [b, r, "bottom right"]] as const) {
        if (at.startsWith("top") ? goesOn.up : goesOn.down) continue;
        const both = surface.sides[at.startsWith("top") ? 0 : 2] && surface.sides[at.endsWith("left") ? 3 : 1];
        // In the middle of a row it has no corner to match, only its own row.
        const most = Math.abs(t - b) < 1.5 ? 5 : 2.5;
        if (both && y < 20 && x < 20 && Math.abs(x - y) > most) faults.push(`${nameOf(thing.el)} is ${x} and ${y} from the ${at}`);
      }
    }

    // Wide things under each other start and end on the same line, or clearly somewhere else.
    const column = inner.filter((i) => i.kind === "surface" && wide(i) > wide(surface) * 0.6 && (i as Surface).sides.every(Boolean)).sort((a, b) => a.top - b.top);
    for (const [n, thing] of column.entries()) {
      const above = column[n - 1];
      if (!above || above.bottom > thing.top) continue;
      for (const side of ["left", "right"] as const) {
        const off = round(Math.abs(thing[side] - above[side]));
        if (off > 1.5 && off < 7) faults.push(`${nameOf(thing.el)} is ${off} out of line on the ${side}`);
      }
    }

    if (all || faults.length) {
      findings.push({
        what: nameOf(surface.el),
        text: words.map((i) => i.text).join(" | ").slice(0, 70),
        fault: faults.join("; "),
        gaps,
        box: { x: surface.left, y: surface.top, width: wide(surface), height: high(surface) },
      });
    }
  }
  return findings.sort((a, b) => a.box.y - b.box.y || a.box.x - b.box.x);
}

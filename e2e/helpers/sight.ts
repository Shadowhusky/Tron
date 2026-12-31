import { expect, type Page } from "@playwright/test";

/** Expects that everything on screen can be seen in full: nothing cut off or covered, and no text on top of another. */
export async function expectInSight(page: Page, screen: string) {
  let faults = await page.evaluate(readSight);
  // What moves gets the time to arrive.
  for (let tries = 0; faults.length && tries < 20; tries++) {
    await page.waitForTimeout(100);
    faults = await page.evaluate(readSight);
  }
  expect.soft(faults, screen).toEqual([]);
}

/**
 * Finds controls and letters of which a part is missing, because something around them ends too early, texts that lie on
 * top of each other or under a surface, sentences that end in dots, signs that have lost their shape, and parts that
 * scroll sideways. What can be scrolled into view is
 * not missing. Runs in the page, so it cannot use anything from outside itself.
 */
export function readSight(): string[] {
  interface Box { left: number; top: number; right: number; bottom: number }

  const CONTROLS = "button, a[href], input, select, textarea, summary, [role=button], [role=switch], [role=option], [role=tab], [role=slider], [role^=menuitem], [role=checkbox], [role=radio]";
  const OWN = ".xterm, .cm-editor, .sr-only, script, style, noscript, [inert]";
  const whole: Box = { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
  const shown = (el: Element) => el.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true });
  const nameOf = (el: Element) => {
    const data = [...el.attributes].filter(({ name }) => /^data-(kind|state|open|testid)$/.test(name)).map(({ name, value }) => `[${name.slice(5)}${value && value !== "true" ? `=${value}` : ""}]`);
    return el.tagName.toLowerCase() + (typeof el.className === "string" && el.className ? `.${el.className.trim().split(/\s+/).slice(0, 2).join(".")}` : "") + data.join("");
  };
  const short = (text: string) => text.replace(/\s+/g, " ").trim().slice(0, 40);

  /** Everything that cuts an element, or the text in it, with the box it leaves and the directions one can scroll in. What fades out at its edge cuts nothing. */
  const cutters = (el: Element, text = false) => {
    const found: { el: Element; box: Box; x: boolean; y: boolean; fades: boolean }[] = [];
    let position = text ? "static" : getComputedStyle(el).position;
    for (let at = text ? el : el.parentElement; at && at !== document.body; at = at.parentElement) {
      const style = getComputedStyle(at);
      const moves = [style.transform, style.translate, style.scale, style.rotate, style.filter, style.perspective].some((value) => value && value !== "none") || /paint|layout|strict|content/.test(style.contain) || style.containerType !== "normal" || /transform|filter/.test(style.willChange);
      // What is placed freely is only cut by what it is placed in.
      if (position === "fixed" && !moves) continue;
      if (position === "absolute" && !moves && style.position === "static") continue;
      position = style.position;
      const paints = /paint|strict|content/.test(style.contain);
      const [cutsX, cutsY] = [paints || style.overflowX !== "visible", paints || style.overflowY !== "visible"];
      if (!cutsX && !cutsY) continue;
      const real = at.getBoundingClientRect();
      const more = style.overflowX === "clip" && style.overflowY === "clip" ? parseFloat(style.overflowClipMargin) || 0 : 0;
      const edge = (side: "Top" | "Right" | "Bottom" | "Left") => parseFloat(style[`border${side}Width`]) - more;
      found.push({
        el: at,
        box: {
          left: cutsX ? real.left + edge("Left") : -1e6,
          right: cutsX ? real.right - edge("Right") : 1e6,
          top: cutsY ? real.top + edge("Top") : -1e6,
          bottom: cutsY ? real.bottom - edge("Bottom") : 1e6,
        },
        x: /auto|scroll/.test(style.overflowX) && at.scrollWidth > at.clientWidth + 1,
        y: /auto|scroll/.test(style.overflowY) && at.scrollHeight > at.clientHeight + 1,
        fades: style.maskImage !== "none",
      });
    }
    return found;
  };

  const faults: string[] = [];
  const look = (around: ReturnType<typeof cutters>, box: Box, what: string, text: string, most: number) => {
    let scrolls = { x: false, y: false };
    for (const { el: by, box: room, x, y, fades } of [...around, { el: document.documentElement, box: whole, x: false, y: false, fades: false }]) {
      scrolls = { x: scrolls.x || x, y: scrolls.y || y };
      const missing = [room.top - box.top, box.right - room.right, box.bottom - room.bottom, room.left - box.left].flatMap((px, i) =>
        (i % 2 ? scrolls.x : scrolls.y) || px <= most ? [] : [`${Math.round(px * 10) / 10}px at the ${["top", "right", "bottom", "left"][i]}`]);
      if (!missing.length) continue;
      if (!fades) faults.push(`${what} (${short(text)}) misses ${missing.join(" and ")}, cut by ${by === document.documentElement ? "the window" : nameOf(by)}`);
      return;
    }
  };

  /** How far the ring of what is open or in use reaches. */
  const ring = (el: Element) => Number(/ 0px 0px 0px ([\d.]+)px$/.exec(getComputedStyle(el).boxShadow)?.[1] ?? 0);
  for (const el of document.querySelectorAll<HTMLElement>(`${CONTROLS}, .field`)) {
    if (el.closest(OWN) || !shown(el)) continue;
    const real = el.getBoundingClientRect();
    // A link in a line of text wraps, and its line may end in dots.
    if (real.width < 1 || real.height < 1 || (el.tagName === "A" && getComputedStyle(el).display === "inline")) continue;
    const r = ring(el);
    look(cutters(el), { left: real.left - r, top: real.top - r, right: real.right + r, bottom: real.bottom + r }, nameOf(el), el.getAttribute("aria-label") || el.textContent || el.getAttribute("placeholder") || el.title || "", 0.6);
  }

  /** Code and tables may be wider than their place, and so may a row of chips. */
  const WIDE = ":is(pre, table, .cm-scroller, .box-chips, .answer-block, .changes-scroll), :has(> :is(pre, table, code))";
  for (const el of document.body.querySelectorAll<HTMLElement>("*")) {
    if (el.closest(OWN) || el.closest("svg") || !shown(el)) continue;
    const style = getComputedStyle(el);
    if (/auto|scroll/.test(style.overflowX) && el.clientWidth && el.scrollWidth > el.clientWidth + 1 && !el.matches(WIDE)) faults.push(`${nameOf(el)} scrolls sideways, ${el.scrollWidth}px in ${el.clientWidth}px`);
    // A name, which is bold, may end in dots, but not what Tron has to say. Two states that take turns keep to one line.
    if (el.tagName !== "B" && style.textOverflow === "ellipsis" && el.scrollWidth > el.clientWidth + 1 && el.closest("[role=status], [role=alert]") && !el.matches("[data-steady]")) faults.push(`${nameOf(el)} (${short(el.textContent!)}) ends in dots`);
    // In a line of text an element has no size of its own, so a wheel that turns there is only a stroke.
    if (style.display === "inline" && /^(I|B|EM|SPAN|DIV)$/.test(el.tagName) && /^[1-9][\d.]*px$/.test(String(el.computedStyleMap().get("width")))) faults.push(`${nameOf(el)} has lost its shape in a line of text`);
  }

  // Also where it hides no word.
  for (const toast of document.querySelectorAll(".toast")) for (const box of document.querySelectorAll(".box")) {
    const [one, other] = [toast.getBoundingClientRect(), box.getBoundingClientRect()];
    if (shown(toast) && shown(box) && one.left < other.right && one.right > other.left && one.top < other.bottom && one.bottom > other.top) faults.push(`the toast (${short(toast.textContent!)}) lies on the box`);
  }

  const brush = document.createElement("canvas").getContext("2d")!;
  const lines: (Box & { el: Element; text: string })[] = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const el = node.parentElement;
    const text = node.textContent?.replace(/\u200b/g, "").trim();
    if (!el || !text || el.closest(OWN) || !shown(el)) continue;
    const style = getComputedStyle(el);
    // The copy of a text field that only gives it its height.
    if (/^(rgba\(.*, 0\)|transparent)$/.test(style.color)) continue;
    brush.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    const ink = brush.measureText(text);
    const around = cutters(el, true);
    const range = document.createRange();
    range.selectNodeContents(node);
    for (const line of range.getClientRects()) {
      if (line.width < 1) continue;
      const base = line.top + (line.height - ink.fontBoundingBoxAscent - ink.fontBoundingBoxDescent) / 2 + ink.fontBoundingBoxAscent;
      const box = { left: line.left, right: line.right, top: base - ink.actualBoundingBoxAscent, bottom: base + ink.actualBoundingBoxDescent };
      const seen = around.reduce<Box>((left, { box: room }) => ({ left: Math.max(left.left, room.left), top: Math.max(left.top, room.top), right: Math.min(left.right, room.right), bottom: Math.min(left.bottom, room.bottom) }), box);
      if (seen.right - seen.left < 1 || seen.bottom - seen.top < (box.bottom - box.top) / 3) continue;
      lines.push({ ...seen, el, text });
      // Only what is above and below: at the sides text may end in dots, and the check for gaps knows about that.
      look(around, { ...box, left: (seen.left + seen.right) / 2, right: (seen.left + seen.right) / 2 }, `the letters of ${nameOf(el)}`, text, 1);
    }
  }

  // A field that is empty or only holds blanks has nothing to lie under.
  for (const el of document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea")) {
    const text = (el.value || el.placeholder).trim();
    if (el.closest(OWN) || !shown(el) || !text || /^(checkbox|radio|range|color|file)$/.test(el.type)) continue;
    const style = getComputedStyle(el);
    const real = el.getBoundingClientRect();
    brush.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    const left = real.left + parseFloat(style.borderLeftWidth) + parseFloat(style.paddingLeft);
    const high = parseFloat(style.fontSize);
    const top = el.tagName === "INPUT" ? (real.top + real.bottom - high) / 2 : real.top + parseFloat(style.paddingTop) + (parseFloat(style.lineHeight) - high) / 2;
    lines.push({ el, text, left, right: Math.min(real.right, left + brush.measureText(text.split("\n")[0]).width), top, bottom: top + high });
  }

  /** From the top down, whatever lies at a point, also what lets the pointer through. */
  const all = document.head.appendChild(document.createElement("style"));
  all.textContent = "* { pointer-events: auto !important; }";
  const alpha = (css: string) => (css === "transparent" ? 0 : Number(/^rgba\(.*, ([\d.]+)\)$/.exec(css)?.[1] ?? 1));
  const solid = (el: Element) => alpha(getComputedStyle(el).backgroundColor) > 0.9 && shown(el);
  /** How deep an element lies in a pile. Text that sticks out of its element is not hit itself, but what it is in. */
  const depth = (pile: Element[], el: Element) => {
    for (let at: Element | null = el, n = 0; at && n < 3; at = at.parentElement, n++) if (pile.includes(at)) return pile.indexOf(at);
    return -1;
  };
  const scrolls = (el: Element) => {
    const { overflowX, overflowY } = getComputedStyle(el);
    return (/auto|scroll/.test(overflowY) && el.scrollHeight > el.clientHeight + 1) || (/auto|scroll/.test(overflowX) && el.scrollWidth > el.clientWidth + 1);
  };
  /** The surface that hides this text for good. One that has come over the whole page is meant to, and from under a head that stays one can scroll. */
  const cover = ({ el, left, top, right, bottom }: (typeof lines)[number]) => {
    const pile = document.elementsFromPoint((left + right) / 2, (top + bottom) / 2);
    const at = depth(pile, el);
    const by = at > 0 && pile.slice(0, at).find((one) => solid(one) && !one.contains(el) && !el.contains(one));
    if (!by) return;
    let stays = false;
    let both: Element = by;
    for (; !both.contains(el); both = both.parentElement!) stays ||= getComputedStyle(both).position === "sticky";
    if (both === document.body || both.id === "root") return;
    // A head that stays does so in whatever scrolls around it.
    for (let up: Element | null = el; up && (stays || up !== both.parentElement); up = up.parentElement) if (scrolls(up)) return;
    return by;
  };
  for (const line of lines) {
    const by = cover(line);
    if (by) faults.push(`“${short(line.text)}” (${nameOf(line.el)}) lies under ${nameOf(by)}`);
  }

  lines.sort((a, b) => a.top - b.top);
  lines.forEach((one, i) => {
    for (const other of lines.slice(i + 1)) {
      if (other.top >= one.bottom - 2) break;
      // One text that wraps, or that ends in dots, has several boxes.
      if (other.el === one.el) continue;
      const both = { left: Math.max(one.left, other.left), right: Math.min(one.right, other.right), top: Math.max(one.top, other.top), bottom: Math.min(one.bottom, other.bottom) };
      if (both.right - both.left < 3 || both.bottom - both.top < 3) continue;
      const pile = document.elementsFromPoint((both.left + both.right) / 2, (both.top + both.bottom) / 2);
      const [a, b] = [depth(pile, one.el), depth(pile, other.el)].sort((x, y) => x - y);
      if (a < 0 || b < 0 || pile.slice(a, b).some(solid)) continue;
      faults.push(`“${short(one.text)}” (${nameOf(one.el)}) and “${short(other.text)}” (${nameOf(other.el)}) lie on top of each other`);
    }
  });
  all.remove();
  return faults;
}

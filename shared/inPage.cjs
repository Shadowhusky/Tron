// Runs inside a page that a pane shows, among its own programs: only there can be read what React, Vue and Svelte write
// on their elements in development. A sheet of glass over the page takes the mouse, so the page hears nothing of it.
// `electron/ipc/pointer.ts` takes the text of this function there, so it can use nothing from outside itself.
/* global window, document, location, innerWidth, innerHeight, scrollX, scrollY, addEventListener, removeEventListener, requestAnimationFrame, cancelAnimationFrame, getComputedStyle, CSS, CSSStyleSheet, ShadowRoot */
module.exports = (wish) => {
  const KEY = "__tronPointer";
  const FAR = 3;
  const LONGEST = { text: 200, name: 40, html: 700, attribute: 120 };

  const NAMED_BY = ["data-testid", "data-test", "data-cy", "name", "aria-label"];
  /** Names that a build makes up change with the next one, and those with signs in them say how something looks. */
  const isName = (one) => /^[a-z][a-z0-9]*(?:[-_]+[a-z0-9]+)*$/i.test(one) && !/\d{3}|^(css|sc|jsx|svelte|astro)-/.test(one);
  const oneLine = (text) => (text ?? "").replace(/\s+/g, " ").trim();
  const cut = (text, most) => (text.length > most ? `${text.slice(0, most).trimEnd()}…` : text);
  const parentOf = (el) => el.parentElement ?? (el.getRootNode() instanceof ShadowRoot ? el.getRootNode().host : null);
  const tagOf = (el) => el.localName + (el.id && isName(el.id) ? `#${el.id}` : [...el.classList].filter(isName).slice(0, 2).map((one) => `.${one}`).join(""));

  /** The way to an element, as short as it can be and still only fit this one. */
  function selectorOf(el) {
    const scope = el.getRootNode();
    const step = (at) => {
      if (at.id && isName(at.id)) return `#${CSS.escape(at.id)}`;
      const by = NAMED_BY.find((name) => at.getAttribute(name));
      const own = at.localName + (by ? `[${by}="${CSS.escape(at.getAttribute(by))}"]` : [...at.classList].filter(isName).slice(0, 2).map((one) => `.${CSS.escape(one)}`).join(""));
      const all = [...(at.parentNode?.children ?? [])];
      return all.filter((one) => one.matches(own)).length > 1 ? `${own}:nth-child(${all.indexOf(at) + 1})` : own;
    };
    const steps = [];
    for (let at = el; at; at = at.parentElement) {
      steps.unshift(step(at));
      if (scope.querySelectorAll(steps.join(" > ")).length === 1) break;
    }
    const inside = steps.join(" > ");
    return scope instanceof ShadowRoot ? `${selectorOf(scope.host)} >>> ${inside}` : inside;
  }
  function find(selector) {
    let scope = document;
    let found = null;
    for (const part of selector.split(" >>> ")) {
      found = scope?.querySelector(part) ?? null;
      scope = found?.shadowRoot;
    }
    return found;
  }

  /** A file of the project, without the server that sent it. Those of its libraries say nothing. */
  function fileOf(address) {
    if (/node_modules|\/\.vite\/|\/@(vite|react-refresh|id)\b|react-dom|jsx-(dev-)?runtime|^(node|native|chrome-extension):|<anonymous>/.test(address)) return;
    const file = address.replace(/^webpack-internal:\/\/\/(\([^)]*\)\/)?/, "").replace(/^\w+:\/\/[^/]+/, "").replace(/\?[^:]*/, "").replace(/^\.?\//, "").replace(/^@fs\//, "/");
    return /\.(jsx?|tsx?|vue|svelte|mdx?|astro)\b/.test(file) ? file : undefined;
  }
  const nameOf = (type) => (!type || typeof type === "string" ? undefined : type.displayName || type.name || nameOf(type.render) || nameOf(type.type));

  /** What it is made of in the code: the names of the parts around it, the closest one first, and the file. */
  function partsOf(el) {
    const names = [];
    let file;
    const add = (name, from) => {
      if (name && name !== names.at(-1) && names.length < 4) names.push(name);
      file ??= from;
    };
    for (let at = el; at && !file; at = parentOf(at)) {
      const { file: svelte, line } = at.__svelte_meta?.loc ?? {};
      if (svelte) file = `${fileOf(svelte) ?? svelte}:${line + 1}`;
      const said = at.getAttribute("data-v-inspector") ?? at.getAttribute("data-inspector-relative-path");
      if (said) file ??= said;
      if (at !== el && at.parentElement === document.body) break;
    }
    let holder = el;
    const key = (one) => Object.keys(one).find((name) => /^__react(Fiber|InternalInstance)\$/.test(name));
    while (holder && !key(holder)) holder = parentOf(holder);
    for (let fiber = holder?.[key(holder)]; fiber && names.length < 4; fiber = fiber.return) {
      const { fileName, lineNumber } = fiber._debugSource ?? {};
      const stack = String(fiber._debugStack?.stack ?? "").matchAll(/(?:\(|at )([^\s()]+):\d+:\d+\)?/g);
      add(nameOf(fiber.type), fileName ? `${fileName}:${lineNumber}` : [...stack].map(([, address]) => fileOf(address)).find(Boolean));
    }
    for (holder = el; holder && !holder.__vueParentComponent; ) holder = parentOf(holder);
    for (let part = holder?.__vueParentComponent; part && names.length < 4; part = part.parent) add(part.type.name ?? part.type.__name, part.type.__file);
    add(window.ng?.getOwningComponent?.(el)?.constructor?.name);
    return { names, file };
  }

  function looksOf(el) {
    const style = getComputedStyle(el);
    const some = (value) => value && !/^(0px|none|normal|auto|rgba\(0, 0, 0, 0\))( |$)/.test(value) && value;
    return Object.fromEntries(
      Object.entries({
        font: `${style.fontWeight} ${style.fontSize}/${style.lineHeight} ${style.fontFamily.split(",")[0]}`,
        color: style.color,
        background: some(style.backgroundColor),
        display: /flex|grid/.test(style.display) && [style.display, /flex/.test(style.display) && style.flexDirection, some(style.gap) && `gap ${style.gap}`, `align ${style.alignItems}`, `justify ${style.justifyContent}`].filter(Boolean).join(" "),
        position: style.position !== "static" && style.position,
        padding: some(style.padding),
        margin: some(style.margin),
        border: parseFloat(style.borderTopWidth) > 0 && style.border,
        "border-radius": some(style.borderRadius),
      }).filter(([, value]) => value),
    );
  }

  const htmlOf = (el) =>
    cut(oneLine(el.outerHTML.slice(0, 20_000).replace(/<svg[^]*?<\/svg>/g, "<svg>…</svg>").replace(/<(script|style)\b[^]*?<\/\1>/g, "").replace(/="([^"]*)"/g, (all, value) => (value.length > LONGEST.attribute ? `="${value.slice(0, LONGEST.attribute)}…"` : all))), LONGEST.html);

  function describe(el) {
    const { x, y, width, height } = el.getBoundingClientRect();
    const text = oneLine(el.innerText ?? el.textContent);
    let parts = { names: [] };
    try {
      parts = partsOf(el);
    } catch { /* the page keeps something else there */ }
    return {
      name: cut(text || el.getAttribute("aria-label") || el.getAttribute("alt") || el.getAttribute("placeholder") || el.title || tagOf(el), LONGEST.name),
      text: cut(text, LONGEST.text),
      tag: tagOf(el),
      selector: selectorOf(el),
      size: [Math.round(width), Math.round(height)],
      place: [Math.round(x), Math.round(y)],
      looks: looksOf(el),
      html: htmlOf(el),
      ...parts,
    };
  }

  function begin({ colour, on }) {
    const host = document.createElement("div");
    const everywhere = { all: "initial", position: "fixed", inset: "0", width: "auto", height: "auto", margin: "0", padding: "0", border: "0", overflow: "hidden", background: "transparent", "z-index": "2147483647", cursor: "crosshair", "--ring": colour, "--on": on };
    for (const [name, value] of Object.entries(everywhere)) host.style.setProperty(name, value, "important");
    const root = host.attachShadow({ mode: "closed" });
    // A page may forbid styles of others in its text, but not these.
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(`
      div, span { position: absolute; top: 0; left: 0; box-sizing: border-box; pointer-events: none; font: 500 12px/16px system-ui, sans-serif; }
      [hidden] { display: none; }
      .ring { border: 2px solid var(--ring); border-radius: 7px; box-shadow: 0 0 0 1px rgb(255 255 255 / .8), inset 0 0 0 1px rgb(255 255 255 / .8); }
      .hover { background: color-mix(in srgb, var(--ring) 12%, transparent); }
      .number { display: grid; place-items: center; min-width: 22px; height: 22px; padding: 0 6px; border-radius: 11px; background: var(--ring); color: var(--on); font-weight: 650; box-shadow: 0 0 0 1.5px #fff; }
      .label { max-width: min(420px, 100% - 16px); padding: 5px 9px; border-radius: 7px; overflow: hidden; background: #17181b; color: #eceef0; text-overflow: ellipsis; white-space: nowrap; box-shadow: 0 0 0 1px rgb(255 255 255 / .16); }
      .label > span { position: static; margin-left: 8px; color: #a0a6ae; font-variant-numeric: tabular-nums; }
    `);
    root.adoptedStyleSheets = [sheet];
    const make = (name) => {
      const el = document.createElement("div");
      el.className = name;
      root.append(el);
      return el;
    };
    const hover = make("ring hover");
    const label = make("label");
    const sizes = document.createElement("span");
    const marks = new Map();
    let mouse = null;
    let answer = null;
    /** A click that came before anybody has asked for the next one. */
    let early = null;
    let frame = 0;

    const under = ({ x, y }) => {
      let el = null;
      for (let scope = document; scope; scope = el?.shadowRoot) {
        const next = scope.elementsFromPoint(x, y).find((one) => one !== host);
        if (!next || next === el) break;
        el = next;
      }
      return el;
    };
    const put = (el, x, y, width, height) => {
      el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
      if (width !== undefined) Object.assign(el.style, { width: `${Math.round(width)}px`, height: `${Math.round(height)}px` });
    };
    /** A little outside, and never out of sight. */
    const around = (ring, el) => {
      const { left, top, right, bottom } = el.getBoundingClientRect();
      const [x, y] = [Math.max(1, left - FAR), Math.max(1, top - FAR)];
      const [width, height] = [Math.min(innerWidth - 1, right + FAR) - x, Math.min(innerHeight - 1, bottom + FAR) - y];
      put(ring, x, y, width, height);
      ring.hidden = right < 0 || bottom < 0 || left > innerWidth || top > innerHeight;
      return { x, y, width, height };
    };
    /** At the corner, or beside something so small that it would cover the words in it. */
    const besides = ({ x, y, width, height }) =>
      height > 48 && width > 80 ? [Math.max(2, x - 10), Math.max(2, y - 10)] : [x > 28 ? x - 26 : Math.min(innerWidth - 26, x + width + 4), Math.max(2, y + height / 2 - 11)];
    function draw() {
      frame = requestAnimationFrame(draw);
      for (const mark of marks.values()) {
        // A page that is written while somebody looks at it has other elements there from one moment to the next.
        if (!mark.el?.isConnected) mark.el = find(mark.selector);
        mark.ring.hidden = mark.number.hidden = !mark.el;
        if (!mark.el) continue;
        const area = around(mark.ring, mark.el);
        mark.number.hidden = mark.ring.hidden;
        put(mark.number, ...besides(area));
      }
      const el = mouse && under(mouse);
      hover.hidden = label.hidden = !el || [...marks.values()].some((mark) => mark.el === el);
      if (hover.hidden) return;
      around(hover, el);
      const { bottom, top, left, width, height } = el.getBoundingClientRect();
      label.textContent = tagOf(el);
      sizes.textContent = `${Math.round(width)} × ${Math.round(height)}`;
      label.append(sizes);
      const y = bottom + 36 < innerHeight ? bottom + 9 : top > 36 ? top - 35 : Math.min(innerHeight, bottom) - 36;
      put(label, Math.max(8, Math.min(left, innerWidth - label.offsetWidth - 8)), y);
    }

    const add = (n, el, selector = selectorOf(el)) => {
      const number = make("number");
      number.textContent = n;
      marks.set(n, { el, selector, inner: [], ring: root.insertBefore(make("ring"), hover), number });
    };
    const drop = (n) => {
      const { ring, number } = marks.get(n) ?? {};
      ring?.remove();
      number?.remove();
      marks.delete(n);
    };
    const tell = (what) => {
      answer?.(what);
      answer = null;
    };
    const about = (n) => ({ n, ...describe(marks.get(n).el), url: location.href, window: [innerWidth, innerHeight], scroll: [Math.round(scrollX), Math.round(scrollY)] });

    // A finger that moves scrolls the page.
    host.addEventListener("pointermove", ({ clientX: x, clientY: y, pointerType }) => (mouse = pointerType === "touch" ? null : { x, y }));
    document.documentElement.addEventListener("pointerleave", () => (mouse = null));
    const pick = (at) => {
      const el = under(at);
      if (!el) return;
      const { n, last } = answer;
      const before = marks.get(last)?.el;
      add(n, el);
      // Not in the picture that is taken now.
      mouse = null;
      tell({ ...about(n), touches: !!before && (before.contains(el) || el.contains(before)) });
    };
    host.addEventListener("click", ({ clientX: x, clientY: y }) => (answer ? pick({ x, y }) : (early = { x, y })));
    host.addEventListener("contextmenu", (e) => e.preventDefault());
    // The glass lies over everything that scrolls.
    host.addEventListener("wheel", (e) => {
      e.preventDefault();
      const has = (much, at, room) => (much < 0 ? at > 0 : much > 0 && at < room - 1);
      for (let el = under({ x: e.clientX, y: e.clientY }); el; el = parentOf(el)) {
        const whole = el === document.scrollingElement;
        const { overflowX, overflowY } = getComputedStyle(el);
        const down = (whole || /auto|scroll/.test(overflowY)) && has(e.deltaY, el.scrollTop, el.scrollHeight - el.clientHeight);
        const across = (whole || /auto|scroll/.test(overflowX)) && has(e.deltaX, el.scrollLeft, el.scrollWidth - el.clientWidth);
        if (down || across) return el.scrollBy({ left: e.deltaX, top: e.deltaY, behavior: "instant" });
      }
    }, { passive: false });
    const onKey = (e) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopImmediatePropagation();
      tell(null);
    };
    addEventListener("keydown", onKey, true);

    // Above the page's own dialogs too.
    host.popover = "manual";
    document.documentElement.append(host);
    host.showPopover();
    draw();
    return {
      next: ({ n, last }) =>
        new Promise((resolve) => {
          tell(null);
          answer = Object.assign(resolve, { n, last });
          const at = early;
          early = null;
          if (at) pick(at);
        }),
      wider: ({ n, by }) => {
        const mark = marks.get(n);
        const el = by > 0 ? mark?.el && parentOf(mark.el) : mark?.inner.pop();
        if (!el || el === document.documentElement) return null;
        const inner = by > 0 ? [...mark.inner, mark.el] : mark.inner;
        drop(n);
        add(n, el);
        marks.get(n).inner = inner;
        return about(n);
      },
      drop: ({ n }) => drop(n),
      /** This one takes the place of another. */
      take: ({ n, over }) => {
        const { el, selector } = marks.get(n);
        drop(over);
        drop(n);
        add(over, el, selector);
      },
      put: ({ marks: known }) => known.forEach(({ n, selector }) => marks.has(n) || add(n, find(selector), selector)),
      stop: () => {
        tell(null);
        cancelAnimationFrame(frame);
        removeEventListener("keydown", onKey, true);
        host.remove();
        delete window[KEY];
      },
    };
  }

  if (wish.does === "start") {
    window[KEY]?.stop();
    window[KEY] = begin(wish);
    return window[KEY].put(wish);
  }
  return window[KEY]?.[wish.does]?.(wish) ?? null;
};

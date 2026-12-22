import type { Terminal } from "@xterm/xterm";
import type { WebglAddon } from "@xterm/addon-webgl";
import { whenIdle } from "../../utils/whenIdle";
import { forgetWidths } from "./cells";

/** Chromium keeps about 16 WebGL contexts in a page and takes the oldest away beyond that. */
const MOST = 12;
/** Terminals off screen that keep their context, the ones seen last, so that going back to them costs nothing. */
const KEEP_HIDDEN = 4;
/** A terminal off screen gives its context back after this, and all of them do once the window is hidden this long. */
const HIDDEN_FOR_MS = 3 * 60_000;
const WINDOW_HIDDEN_FOR_MS = 60_000;
/** A terminal that comes on screen without a context draws with the DOM, and gets one once things are quiet. */
const SETTLE_MS = 1000;
let inUse = 0;
let addonModule: Promise<typeof import("@xterm/addon-webgl")> | null = null;
let usable: boolean | undefined;

interface Holder {
  onScreen: boolean;
  hiddenAt: number;
  holds(): boolean;
  release(): void;
}
const holders = new Set<Holder>();
let watchingWindow = false;

/** Terminals off screen with a context, the longest unseen first. */
const hiddenHolders = () => [...holders].filter((h) => !h.onScreen && h.holds()).sort((a, b) => a.hiddenAt - b.hiddenAt);

function releaseHidden(keep: number) {
  const hidden = hiddenHolders();
  for (const holder of hidden.slice(0, Math.max(0, hidden.length - keep))) holder.release();
}

/** Whether there is room for one more context, after the terminals unseen longest gave theirs back. */
function makeRoom() {
  for (const holder of hiddenHolders()) {
    if (inUse < MOST) break;
    holder.release();
  }
  return inUse < MOST;
}

function watchWindow() {
  watchingWindow = true;
  let hiddenWindow: ReturnType<typeof setTimeout> | undefined;
  document.addEventListener("visibilitychange", () => {
    clearTimeout(hiddenWindow);
    if (document.hidden) hiddenWindow = setTimeout(() => releaseHidden(0), WINDOW_HIDDEN_FOR_MS);
  });
}

/** Without a graphics processor Chromium draws WebGL in software, which is slower than the DOM. */
function webglIsFast() {
  if (usable === undefined) {
    const gl = document.createElement("canvas").getContext("webgl2", { failIfMajorPerformanceCaveat: true });
    usable = !!gl;
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
  }
  return usable;
}

/** In another tab, behind a pane that fills the tab, or moved out of the window. */
function watchOnScreen(element: HTMLElement, onChange: (seen: boolean) => void) {
  let inWindow = false;
  const check = () => onChange(inWindow && !element.closest(".workspace-tab:not([data-active]), [data-covered]"));
  const geometry = new IntersectionObserver((entries) => {
    inWindow = entries[entries.length - 1].isIntersecting;
    check();
  });
  geometry.observe(element);
  const state = new MutationObserver(check);
  for (const holder of [element.closest(".workspace-tab"), element.closest(".pane-slot")]) {
    if (holder) state.observe(holder, { attributes: true, attributeFilter: ["data-active", "data-covered"] });
  }
  return () => {
    geometry.disconnect();
    state.disconnect();
  };
}

/**
 * Draws a terminal with WebGL while it is on screen and with the DOM renderer when WebGL is missing, slow or lost. Off
 * screen it keeps its context for a while, see KEEP_HIDDEN. Both renderers draw cells of the same size, see `alignCells`.
 */
export function drawWithWebgl(term: Terminal, element: HTMLElement) {
  let addon: WebglAddon | null = null;
  let context: WebGL2RenderingContext | null = null;
  /** After a lost context the DOM renderer stays until the terminal has been off screen. */
  let lost = false;
  let disposed = false;
  let stopWaiting: (() => void) | undefined;
  let giveBack: ReturnType<typeof setTimeout> | undefined;
  if (!watchingWindow) watchWindow();

  const detach = () => {
    clearTimeout(giveBack);
    if (!addon) return;
    addon.dispose();
    addon = null;
    inUse--;
    // Gone from the page, an unused context still counts until it is collected.
    context?.getExtension("WEBGL_lose_context")?.loseContext();
    context = null;
    delete element.dataset.renderer;
  };
  const holder: Holder = { onScreen: false, hiddenAt: 0, holds: () => !!addon, release: detach };
  holders.add(holder);

  const attach = async () => {
    if (addon || lost || !webglIsFast()) return;
    const { fontFamily, fontSize } = term.options;
    // The glyphs are drawn once into an atlas, so the font has to be there before.
    const [{ WebglAddon }] = await Promise.all([
      (addonModule ??= import("@xterm/addon-webgl")),
      document.fonts.load(`${fontSize}px ${fontFamily}`),
      document.fonts.load(`bold ${fontSize}px ${fontFamily}`),
    ]);
    if (disposed || !holder.onScreen || addon || !makeRoom()) return;
    const screen = term.element?.querySelector(".xterm-screen");
    const before = new Set(screen?.querySelectorAll("canvas"));
    const next = new WebglAddon();
    try {
      term.loadAddon(next);
    } catch {
      usable = false;
      return;
    }
    addon = next;
    inUse++;
    const canvas = [...(screen?.querySelectorAll("canvas") ?? [])].find((c) => !before.has(c));
    context = canvas?.getContext("webgl2") ?? null;
    element.dataset.renderer = "webgl";
    next.onContextLoss(() => {
      lost = true;
      detach();
    });
  };

  const show = () => {
    clearTimeout(giveBack);
    if (addon || lost) return;
    const settle = setTimeout(() => (stopWaiting = whenIdle(() => void attach())), SETTLE_MS);
    stopWaiting = () => clearTimeout(settle);
  };
  const hide = () => {
    stopWaiting?.();
    lost = false;
    holder.hiddenAt = performance.now();
    if (!addon) return;
    // Giving a context back redraws the terminal with the DOM, which is work that waits until nothing moves.
    giveBack = setTimeout(() => whenIdle(() => !holder.onScreen && detach()), HIDDEN_FOR_MS);
    whenIdle(() => releaseHidden(KEEP_HIDDEN));
  };

  const fontsChanged = () => {
    forgetWidths(term);
    term.clearTextureAtlas();
  };
  document.fonts.addEventListener("loadingdone", fontsChanged);
  const stopWatching = watchOnScreen(element, (now) => {
    if (now === holder.onScreen) return;
    holder.onScreen = now;
    if (now) show();
    else hide();
  });
  return () => {
    disposed = true;
    holders.delete(holder);
    stopWaiting?.();
    stopWatching();
    document.fonts.removeEventListener("loadingdone", fontsChanged);
    detach();
  };
}

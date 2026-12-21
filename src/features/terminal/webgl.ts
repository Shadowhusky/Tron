import type { Terminal } from "@xterm/xterm";
import type { WebglAddon } from "@xterm/addon-webgl";

/** Chromium keeps about 16 WebGL contexts in a page and takes the oldest away beyond that. */
const MOST = 12;
let inUse = 0;
let addonModule: Promise<typeof import("@xterm/addon-webgl")> | null = null;
let usable: boolean | undefined;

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
 * Draws a terminal with WebGL while it is on screen and with the DOM renderer otherwise, and also when WebGL is missing,
 * slow or lost. Both draw cells of the same size, see `alignCells`.
 */
export function drawWithWebgl(term: Terminal, element: HTMLElement) {
  let addon: WebglAddon | null = null;
  let context: WebGL2RenderingContext | null = null;
  let seen = false;
  /** After a lost context the DOM renderer stays until the terminal has been off screen. */
  let lost = false;
  let disposed = false;

  const detach = () => {
    if (!addon) return;
    addon.dispose();
    addon = null;
    inUse--;
    // Gone from the page, an unused context still counts until it is collected.
    context?.getExtension("WEBGL_lose_context")?.loseContext();
    context = null;
    delete element.dataset.renderer;
  };

  const attach = async () => {
    if (addon || lost || inUse >= MOST || !webglIsFast()) return;
    const { fontFamily, fontSize } = term.options;
    // The glyphs are drawn once into an atlas, so the font has to be there before.
    const [{ WebglAddon }] = await Promise.all([
      (addonModule ??= import("@xterm/addon-webgl")),
      document.fonts.load(`${fontSize}px ${fontFamily}`),
      document.fonts.load(`bold ${fontSize}px ${fontFamily}`),
    ]);
    if (disposed || !seen || addon || inUse >= MOST) return;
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

  const fontsChanged = () => term.clearTextureAtlas();
  document.fonts.addEventListener("loadingdone", fontsChanged);
  const stopWatching = watchOnScreen(element, (now) => {
    if (now === seen) return;
    seen = now;
    if (seen) void attach();
    else {
      lost = false;
      detach();
    }
  });
  return () => {
    disposed = true;
    stopWatching();
    document.fonts.removeEventListener("loadingdone", fontsChanged);
    detach();
  };
}

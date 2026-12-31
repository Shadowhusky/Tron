/** iOS is still changing the size itself when the app comes back. Measured in the middle of that, the page keeps the old width. */
const TRIES = [150, 400, 900];
/** Two frames, or iOS does not notice. */
const MEASURE_MS = 50;

/**
 * An app on the home screen of an iPhone Duo that comes back has a strip at the top, for a status bar that stands at the
 * side there. Nothing can be drawn into it, but iOS measures again when the page asks for another width. One pixel more
 * for a moment changes nothing that anybody sees.
 */
export function dropPhantomBar() {
  const viewport = document.querySelector<HTMLMetaElement>("meta[name=viewport]");
  if (!viewport || !(navigator as { standalone?: boolean }).standalone) return;
  const usual = viewport.content;
  let timers: ReturnType<typeof setTimeout>[] = [];
  /** The size at which no try has helped. */
  let given = "";

  const size = () => `${window.outerWidth}x${window.outerHeight}`;
  // There is one status bar. When it is at the side, nothing is kept free for it at the top.
  const hasBar = () => window.outerWidth > window.innerWidth && window.outerHeight > document.documentElement.clientHeight;
  const isOff = () => {
    const app = document.querySelector(".app");
    return hasBar() || (!!app && Math.abs(app.getBoundingClientRect().width - window.innerWidth) > 1);
  };
  const stop = () => {
    timers.forEach(clearTimeout);
    timers = [];
    viewport.content = usual;
  };
  const measure = () => {
    if (!isOff()) return;
    viewport.content = `width=${window.innerWidth + 1}, initial-scale=1, maximum-scale=1, user-scalable=no`;
    timers.push(setTimeout(() => void (viewport.content = usual), MEASURE_MS));
  };
  // Measuring tells the page that it has another size, so nothing begins again before all tries are over.
  const look = () => {
    if (timers.length || size() === given || !isOff()) return;
    const began = size();
    timers = TRIES.map((wait) => setTimeout(measure, wait));
    timers.push(setTimeout(() => {
      stop();
      given = isOff() ? began : "";
      look();
    }, 1_300));
  };
  const cameOrWent = () => {
    if (!document.hidden) return look();
    stop();
    given = "";
  };
  look();
  window.addEventListener("resize", look);
  document.addEventListener("visibilitychange", cameOrWent);
}

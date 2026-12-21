import type { WebContents } from "electron";

const watched = new Map<number, Set<(owner: string) => void>>();

/** Names the page behind a call and tells once it is gone: after a reload, a crash or a close. */
export function pageOwner(wc: WebContents, gone: (owner: string) => void): string {
  const owner = `wc-${wc.id}`;
  let waiting = watched.get(wc.id);
  if (!waiting) {
    const waits = (waiting = new Set());
    watched.set(wc.id, waits);
    const tell = () => waits.forEach((wait) => wait(owner));
    wc.on("did-start-navigation", (details) => {
      if (details.isMainFrame && !details.isSameDocument) tell();
    });
    wc.on("render-process-gone", tell);
    wc.once("destroyed", () => {
      tell();
      watched.delete(wc.id);
    });
  }
  waiting.add(gone);
  return owner;
}

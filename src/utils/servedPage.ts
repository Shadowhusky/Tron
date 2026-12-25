// eslint-disable-next-line no-control-regex
const CONTROLS = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\))/g;
const ADDRESS = /https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\])(?![\w-]|\.\w)(?::\d{1,5}(?!\d))?(?:\/[\w\-.~%/?=&+#]*)?/;
const LONGEST_LINE = 2_000;

/** The first address on localhost that stands in a text, as a dev server prints the one of its page. */
export function servedIn(text: string): string | null {
  const [found] = ADDRESS.exec(text.replace(CONTROLS, "")) ?? [];
  // A full stop ends the sentence, and not the address.
  return found && URL.canParse(found) ? found.replace("//[::]", "//[::1]").replace(/\.+$/, "") : null;
}

/** Finds it in what a running program prints, once the line it stands in is whole. */
export class ServedPage {
  url: string | null = null;
  #begun = "";

  /** Tells whether this has said it. */
  hear(text: string): boolean {
    if (this.url) return false;
    const all = this.#begun + text;
    const end = all.lastIndexOf("\n") + 1;
    this.#begun = all.slice(end).slice(-LONGEST_LINE);
    if (end && all.includes("://")) this.url = servedIn(all.slice(0, end));
    return !!this.url;
  }
}

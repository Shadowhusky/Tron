const BLOCK = "p, li, pre, td, th, h1, h2, h3, h4, h5, h6, blockquote, button, div";
/** More of them nobody goes through, and each one costs time to draw. */
const MOST = 2_000;

/** Every text has to keep its length, or its places would be wrong. */
function plain(text: string) {
  const small = text.toLowerCase();
  return (small.length === text.length ? small : text).replace(/\s/g, " ");
}

/** Every place where `query` can be read in `root`, also where the look of a word changes in the middle. */
export function findText(root: HTMLElement, query: string): Range[] {
  const wanted = plain(query);
  if (!wanted) return [];
  const nodes: Text[] = [];
  const starts: number[] = [];
  let text = "";
  let block: Element | null = null;
  let isShown = true;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    const own = node.parentElement!.closest(BLOCK);
    if (own !== block) {
      block = own;
      isShown = !own?.checkVisibility || own.checkVisibility();
      text += "\n";
    }
    if (!isShown || node.parentElement!.closest(".sr-only")) continue;
    nodes.push(node);
    starts.push(text.length);
    text += plain(node.data);
  }

  const nodeAt = (at: number) => {
    let low = 0;
    for (let high = starts.length - 1; low < high; ) {
      const middle = (low + high + 1) >> 1;
      if (starts[middle] <= at) low = middle;
      else high = middle - 1;
    }
    return low;
  };
  const ranges: Range[] = [];
  for (let at = text.indexOf(wanted); at >= 0 && ranges.length < MOST; at = text.indexOf(wanted, at + wanted.length)) {
    const [first, last] = [nodeAt(at), nodeAt(at + wanted.length - 1)];
    const range = new Range();
    range.setStart(nodes[first], at - starts[first]);
    range.setEnd(nodes[last], at + wanted.length - starts[last]);
    ranges.push(range);
  }
  return ranges;
}

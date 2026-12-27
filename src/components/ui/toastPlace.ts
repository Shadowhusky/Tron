type Rect = Pick<DOMRect, "left" | "right" | "top" | "bottom">;

/** So far it stands above the box, with room for the button that leads to the end of the output. */
const ABOVE = 46;

/** Where a toast begins that is meant to stand at `toast`. It never lies on a box, however tall that one is. */
export function topOfToast(toast: Rect, boxes: Rect[]): number {
  const height = toast.bottom - toast.top;
  let { top } = toast;
  // From the lowest up, for above one box there can be another.
  for (const box of [...boxes].sort((a, b) => b.top - a.top)) {
    const isBeside = box.right <= toast.left || box.left >= toast.right;
    if (!isBeside && box.bottom > top && box.top - ABOVE < top + height) top = box.top - ABOVE - height;
  }
  return Math.max(top, 8);
}

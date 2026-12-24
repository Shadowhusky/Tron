import type { Terminal } from "@xterm/xterm";

type Cell = [number, number] | undefined;
interface Drawing {
  _isPaused?: boolean;
  _handleIntersectionChange?(entry: { isIntersecting: boolean; intersectionRatio: number }): void;
  _renderRows?(start: number, end: number): void;
  handleSelectionChanged?(start: Cell, end: Cell, columns: boolean): void;
}

const drawingOf = (term: Terminal) => (term as unknown as { _core?: { _renderService?: Drawing } })._core?._renderService;

/**
 * Draws a terminal that comes back on screen before the next frame. Out of sight it draws nothing (`content-visibility`
 * in shell.css), and xterm notices only one frame late that it is back.
 */
export function drawNow(term: Terminal) {
  const drawing = drawingOf(term);
  try {
    if (drawing?._isPaused) drawing._handleIntersectionChange?.({ isIntersecting: true, intersectionRatio: 1 });
    term.refresh(0, term.rows - 1);
    drawing?._renderRows?.(0, term.rows - 1);
  } catch {
    // The next output draws it.
  }
}

/** For every line that scrolls, xterm draws all rows again because of the selection, also when nothing is selected. */
export function drawSelectionsOnly(term: Terminal) {
  const drawing = drawingOf(term);
  const draw = drawing?.handleSelectionChanged;
  if (!draw) return;
  let selected = false;
  drawing.handleSelectionChanged = (start, end, columns) => {
    const was = selected;
    selected = !!start && !!end;
    if (was || selected) draw.call(drawing, start, end, columns);
  };
}

/** Where on the page the selected text is. */
export function placeOfSelection(term: Terminal): DOMRect | null {
  const selected = term.getSelectionPosition();
  const screen = term.element?.querySelector(".xterm-screen")?.getBoundingClientRect();
  if (!selected || !screen) return null;
  const { start, end } = selected;
  const [width, height] = [screen.width / term.cols, screen.height / term.rows];
  const [from, to] = start.y === end.y ? [start.x, end.x] : [0, term.cols];
  return new DOMRect(screen.left + from * width, screen.top + (start.y - term.buffer.active.viewportY) * height, (to - from) * width, (end.y - start.y + 1) * height);
}

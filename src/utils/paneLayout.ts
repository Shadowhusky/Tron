import type { LayoutNode } from "../types";

type Leaf = Extract<LayoutNode, { type: "leaf" }>;

/** A share of the whole plus some pixels, so it stays right while the window is resized. */
interface Length { pct: number; px: number }
export interface Area { left: Length; top: Length; width: Length; height: Length }

export interface PlacedPane {
  leaf: Leaf;
  area: Area;
  /** The pane in the top left corner. It makes room for the window buttons. */
  corner: boolean;
}

export interface PlacedDivider {
  /** The split it belongs to, as child positions from the root. */
  path: number[];
  /** It sits between this child and the next. */
  index: number;
  axis: "x" | "y";
  area: Area;
  /** The length its neighbours share, gaps left out. */
  span: Length;
  sizes: number[];
}

const FULL: Length = { pct: 100, px: 0 };
const ZERO: Length = { pct: 0, px: 0 };
const plus = (a: Length, b: Length): Length => ({ pct: a.pct + b.pct, px: a.px + b.px });
const times = (a: Length, by: number): Length => ({ pct: a.pct * by, px: a.px * by });
const css = ({ pct, px }: Length) => `calc(${pct.toFixed(4)}% + ${px.toFixed(3)}px)`;

export const placeOf = (area: Area): Record<keyof Area, string> => ({
  left: css(area.left),
  top: css(area.top),
  width: css(area.width),
  height: css(area.height),
});

export const WHOLE: Area = { left: ZERO, top: ZERO, width: FULL, height: FULL };

export const toPixels = (length: Length, whole: number) => (length.pct / 100) * whole + length.px;

/**
 * Where every pane and divider of a tab goes. Panes come back as one flat list,
 * so splitting or closing one never rebuilds the others.
 */
export function layoutPanes(root: LayoutNode, gap: number): { panes: PlacedPane[]; dividers: PlacedDivider[] } {
  const panes: PlacedPane[] = [];
  const dividers: PlacedDivider[] = [];

  const visit = (node: LayoutNode, area: Area, path: number[]) => {
    if (node.type === "leaf") {
      panes.push({ leaf: node, area, corner: panes.length === 0 });
      return;
    }
    const across = node.direction === "horizontal";
    const count = node.children.length;
    const sizes = node.sizes?.length === count ? node.sizes : node.children.map(() => 100 / count);
    const total = sizes.reduce((a, b) => a + b, 0) || 1;
    const whole = across ? area.width : area.height;
    const span = plus(whole, { pct: 0, px: -gap * (count - 1) });
    let at = across ? area.left : area.top;

    node.children.forEach((child, index) => {
      const length = times(span, sizes[index] / total);
      visit(child, across ? { ...area, left: at, width: length } : { ...area, top: at, height: length }, [...path, index]);
      at = plus(at, length);
      if (index === count - 1) return;
      const thickness = { pct: 0, px: gap };
      dividers.push({
        path,
        index,
        axis: across ? "x" : "y",
        area: across ? { ...area, left: at, width: thickness } : { ...area, top: at, height: thickness },
        span,
        sizes,
      });
      at = plus(at, thickness);
    });
  };

  visit(root, WHOLE, []);
  return { panes, dividers };
}

/** How a pane shows its terminal and its conversation. */
export type SheetLayout = "beside" | "stack" | "single";

export function sheetLayout(width: number, height: number): SheetLayout {
  if (width >= 880 && height >= 430) return "beside";
  return width >= 640 && height >= 700 ? "stack" : "single";
}

/** Moves a divider by a share of the whole split. Neither side gets smaller than `min`. */
export function moveDivider(sizes: number[], index: number, share: number, min = 0.1): number[] {
  const total = sizes.reduce((a, b) => a + b, 0);
  const both = sizes[index] + sizes[index + 1];
  const least = Math.min(min * total, both / 2);
  const first = Math.min(both - least, Math.max(least, sizes[index] + share * total));
  const next = [...sizes];
  next[index] = first;
  next[index + 1] = both - first;
  return next;
}

export function replaceSizes(node: LayoutNode, path: number[], sizes: number[]): LayoutNode {
  if (node.type === "leaf") return node;
  if (path.length === 0) return { ...node, sizes };
  const [at, ...rest] = path;
  return { ...node, children: node.children.map((child, i) => (i === at ? replaceSizes(child, rest, sizes) : child)) };
}

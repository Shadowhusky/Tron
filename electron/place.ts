export interface Area {
  x: number;
  y: number;
  width: number;
  height: number;
}
export interface Place extends Area {
  maximized?: boolean;
  fullScreen?: boolean;
}

/** So much of the top of a window has to be on a screen, or nobody could take hold of it. */
const GRIP = { width: 120, height: 40 };

export const isPlace = (value: unknown): value is Place =>
  !!value && (["x", "y", "width", "height"] as const).every((name) => Number.isFinite((value as Area)[name])) && (value as Area).width >= 200 && (value as Area).height >= 200;

/** The place itself while it can be reached on one of the screens, and otherwise its size in the middle of the main one. */
export function fitted(place: Area, screens: Area[], main: Area): { x?: number; y?: number; width: number; height: number } {
  const { x, y, width, height } = place;
  const reached = screens.some(
    (area) =>
      Math.min(x + width, area.x + area.width) - Math.max(x, area.x) >= GRIP.width &&
      y >= area.y - 1 &&
      y <= area.y + area.height - GRIP.height,
  );
  return reached ? { x, y, width, height } : { width: Math.min(width, main.width), height: Math.min(height, main.height) };
}

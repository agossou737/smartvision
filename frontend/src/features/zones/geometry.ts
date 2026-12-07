// The API stores polygons as [x, y] pairs normalised to [0, 1] so they survive resolution changes.
export type Point = [number, number];
export type Size = { width: number; height: number };

const clamp = (value: number) => Math.min(1, Math.max(0, value));
// Four decimals: 0.1 px on a 1000 px image, and no float noise in what the API stores.
const round = (value: number) => Math.round(value * 10_000) / 10_000;

export const toNormalized = ([x, y]: Point, box: Size): Point => [round(clamp(x / box.width)), round(clamp(y / box.height))];

export const toPixels = ([x, y]: Point, box: Size): Point => [x * box.width, y * box.height];

export function isClosingClick(points: Point[], click: Point, box: Size, radiusPx = 10): boolean {
  if (points.length < 3) return false;
  const [fx, fy] = toPixels(points[0], box);
  return Math.hypot(click[0] - fx, click[1] - fy) <= radiusPx;
}

export const movePoint = (points: Point[], index: number, to: Point): Point[] =>
  points.map((point, i) => (i === index ? [round(clamp(to[0])), round(clamp(to[1]))] : point));

export const canSave = (points: Point[]) => points.length >= 3;

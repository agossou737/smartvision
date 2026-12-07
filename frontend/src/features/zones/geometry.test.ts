import { expect, test } from "vitest";
import { canSave, isClosingClick, movePoint, toNormalized, toPixels } from "./geometry";

const box = { width: 1000, height: 500 };

test("pixels map to normalised coordinates", () => {
  expect(toNormalized([250, 100], box)).toEqual([0.25, 0.2]);
});

test("a click outside the image clamps to 0 and 1", () => {
  expect(toNormalized([-30, 900], box)).toEqual([0, 1]);
  expect(toNormalized([1200, -1], box)).toEqual([1, 0]);
});

test("normalised coordinates map back to pixels", () => {
  expect(toPixels([0.25, 0.2], box)).toEqual([250, 100]);
});

test("a click within 10 px of the first point closes the shape", () => {
  const points: [number, number][] = [[0.1, 0.1], [0.5, 0.1], [0.5, 0.5]];
  expect(isClosingClick(points, [106, 54], box)).toBe(true);
  expect(isClosingClick(points, [112, 50], box)).toBe(false);
});

test("two points cannot close a shape", () => {
  expect(isClosingClick([[0.1, 0.1], [0.5, 0.1]], [100, 50], box)).toBe(false);
});

test("moving a point replaces only that point, clamped", () => {
  const points: [number, number][] = [[0.1, 0.1], [0.5, 0.1], [0.5, 0.5]];
  expect(movePoint(points, 1, [1.2, 0.3])).toEqual([[0.1, 0.1], [1, 0.3], [0.5, 0.5]]);
  expect(points[1]).toEqual([0.5, 0.1]);
});

test("a polygon needs at least 3 points", () => {
  expect(canSave([[0, 0], [1, 1]])).toBe(false);
  expect(canSave([[0, 0], [1, 0], [1, 1]])).toBe(true);
});

import { useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from "react";
import { cn } from "@/lib/utils";
import { movePoint, toNormalized, toPixels, type Point, type Size } from "./geometry";

export type Shape = { key: string; points: Point[]; className: string; dashed?: boolean };

type Props = {
  label: string;
  shapes: Shape[];
  draft: { points: Point[]; closed: boolean; name: string } | null;
  pointLabel(index: number, total: number): string;
  onClick?(click: Point, box: Size): void;
  onChange?(points: Point[]): void;
};

const STEP = 0.01;
const KEYS: Record<string, Point> = { ArrowLeft: [-STEP, 0], ArrowRight: [STEP, 0], ArrowUp: [0, -STEP], ArrowDown: [0, STEP] };

const pathOf = (points: Point[], box: Size) => points.map((point) => toPixels(point, box).join(",")).join(" ");

// An SVG layer in pixels of the displayed image; every point is reachable by pointer and by keyboard (WCAG 2.5.7).
export function PolygonCanvas({ label, shapes, draft, pointLabel, onClick, onChange }: Props) {
  const ref = useRef<SVGSVGElement>(null);
  const [box, setBox] = useState<Size>({ width: 0, height: 0 });
  const [dragging, setDragging] = useState<number | null>(null);
  const moved = useRef(false);

  useLayoutEffect(() => {
    const svg = ref.current!;
    const measure = () => {
      const rect = svg.getBoundingClientRect();
      setBox({ width: rect.width, height: rect.height });
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(svg);
    return () => observer.disconnect();
  }, []);

  const local = (event: MouseEvent | PointerEvent): [Point, Size] => {
    const rect = ref.current!.getBoundingClientRect();
    return [[event.clientX - rect.left, event.clientY - rect.top], { width: rect.width, height: rect.height }];
  };

  const onPointerMove = (event: PointerEvent<SVGSVGElement>) => {
    if (dragging === null || !draft || !onChange) return;
    moved.current = true;
    const [px, size] = local(event);
    onChange(movePoint(draft.points, dragging, toNormalized(px, size)));
  };

  const onKeyDown = (index: number) => (event: KeyboardEvent<SVGGElement>) => {
    const delta = KEYS[event.key];
    if (!delta || !draft || !onChange) return;
    event.preventDefault();
    const [x, y] = draft.points[index];
    onChange(movePoint(draft.points, index, [x + delta[0], y + delta[1]]));
  };

  const ready = box.width > 0;
  return (
    <svg
      ref={ref}
      role="group"
      aria-label={label}
      className={cn("absolute inset-0 size-full touch-none", onClick && "cursor-crosshair")}
      viewBox={`0 0 ${box.width || 1} ${box.height || 1}`}
      onClick={(event) => onClick?.(...local(event))}
      onPointerMove={onPointerMove}
      onPointerUp={() => setDragging(null)}
      onPointerLeave={() => setDragging(null)}
    >
      {ready && shapes.map((shape) => (
        <polygon key={shape.key} points={pathOf(shape.points, box)} className={shape.className} strokeWidth={2} strokeDasharray={shape.dashed ? "6 4" : undefined} />
      ))}
      {ready && draft && (
        <g>
          {draft.closed
            ? <polygon points={pathOf(draft.points, box)} className="fill-primary/20 stroke-primary" strokeWidth={2} />
            : <polyline points={pathOf(draft.points, box)} className="fill-none stroke-primary" strokeWidth={2} />}
          {draft.points.map((point, index) => {
            const [cx, cy] = toPixels(point, box);
            return (
              <g
                key={index}
                role="button"
                tabIndex={0}
                aria-label={pointLabel(index, draft.points.length)}
                className="group cursor-move outline-none"
                onKeyDown={onKeyDown(index)}
                onPointerDown={(event) => {
                  if (!onChange) return;
                  event.stopPropagation();
                  moved.current = false;
                  setDragging(index);
                }}
                // Only a plain click on the first point reaches the canvas (it closes the shape); the click
                // that ends a drag, or one on another point, must not add a point.
                onClick={(event) => {
                  if (moved.current || index !== 0) event.stopPropagation();
                  moved.current = false;
                }}
              >
                <circle cx={cx} cy={cy} r={22} className="fill-transparent" />
                <circle cx={cx} cy={cy} r={6} className="fill-background stroke-primary group-focus-visible:fill-ring group-focus-visible:stroke-ring" strokeWidth={2} />
              </g>
            );
          })}
        </g>
      )}
    </svg>
  );
}

"""Writes the first frame of a camera with a 0..1 grid, to draw its zones: python -m smart_vision_ai.parking.snapshot IN OUT.jpg."""

import argparse
import sys
from pathlib import Path

import cv2

from smart_vision_ai.parking.layout import LayoutError, load_layout
from smart_vision_ai.parking.occupancy import ParkingAnalyzer
from smart_vision_ai.publishing.annotator import draw_layout
from smart_vision_ai.video.camera_reader import VideoSourceError, read_frames


def snapshot(source: Path, output: Path, *, layout_path: Path | None = None, step: float = 0.1) -> None:
    frame = next(iter(read_frames(source, analysis_fps=1)), None)
    if frame is None:
        raise VideoSourceError(f"no frame could be read from {source}")
    image = frame.image.copy()
    height, width = image.shape[:2]
    for i in range(1, round(1 / step)):
        value = i * step
        x, y = round(value * width), round(value * height)
        cv2.line(image, (x, 0), (x, height), (0, 255, 255), 1)
        cv2.line(image, (0, y), (width, y), (0, 255, 255), 1)
        cv2.putText(image, f"{value:.1f}", (x + 2, 12), cv2.FONT_HERSHEY_SIMPLEX, 0.4, (0, 255, 255), 1, cv2.LINE_AA)
        cv2.putText(image, f"{value:.1f}", (2, y - 3), cv2.FONT_HERSHEY_SIMPLEX, 0.4, (0, 255, 255), 1, cv2.LINE_AA)
    if layout_path:
        image = draw_layout(image, ParkingAnalyzer(load_layout(layout_path), width, height))
    output.parent.mkdir(parents=True, exist_ok=True)
    if not cv2.imwrite(str(output), image):
        raise RuntimeError(f"cannot write image {output}")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--zones", type=Path, help="layout JSON to draw over the grid, to check it")
    args = parser.parse_args()
    try:
        snapshot(args.source, args.output, layout_path=args.zones)
    except (VideoSourceError, LayoutError) as error:
        print(f"error: {error}", file=sys.stderr)
        return 1
    print(f"Snapshot            {args.output}")
    return 0


if __name__ == "__main__":
    sys.exit(main())

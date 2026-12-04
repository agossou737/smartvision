"""Detects vehicles in a video file and writes an annotated copy: python -m smart_vision_ai.process_video IN OUT."""

import argparse
import statistics
import sys
import time
from collections import Counter
from dataclasses import dataclass, field
from pathlib import Path

import cv2

from smart_vision_ai.detection.detector import Detector
from smart_vision_ai.detection.ultralytics_detector import VEHICLE_CLASSES, UltralyticsDetector
from smart_vision_ai.publishing.annotator import annotate
from smart_vision_ai.video.camera_reader import read_frames, source_size

ENGINE_ROOT = Path(__file__).parents[1]


@dataclass
class VideoSummary:
    frames_analyzed: int = 0
    inference_ms: list[float] = field(default_factory=list)
    detections_by_class: Counter[str] = field(default_factory=Counter)

    @property
    def median_inference_ms(self) -> float:
        return statistics.median(self.inference_ms) if self.inference_ms else 0.0


def process_video(
    source: Path,
    output: Path,
    detector: Detector,
    *,
    analysis_fps: float = 10,
    show_confidence: bool = True,
) -> VideoSummary:
    # The output keeps only analysed frames, at the analysis rate, so every drawn box matches its image...
    width, height = source_size(source)
    output.parent.mkdir(parents=True, exist_ok=True)
    writer = cv2.VideoWriter(str(output), cv2.VideoWriter_fourcc(*"mp4v"), analysis_fps, (width, height))
    if not writer.isOpened():
        raise RuntimeError(f"cannot write video {output}")

    summary = VideoSummary()
    try:
        for frame in read_frames(source, analysis_fps=analysis_fps):
            start = time.perf_counter()
            detections = detector.detect(frame.image)
            summary.inference_ms.append((time.perf_counter() - start) * 1000)
            summary.frames_analyzed += 1
            summary.detections_by_class.update(detections.data.get("class_name", []))
            writer.write(annotate(frame.image, detections, show_confidence=show_confidence))
    finally:
        writer.release()

    return summary


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--model", type=Path, default=ENGINE_ROOT / "models" / "yolo11n.pt")
    parser.add_argument("--device", default="auto")
    parser.add_argument("--analysis-fps", type=float, default=10)
    parser.add_argument("--confidence", type=float, default=0.35)
    parser.add_argument("--image-size", type=int, default=640)
    parser.add_argument("--min-area-ratio", type=float, default=0.0)
    parser.add_argument("--classes", nargs="+", default=list(VEHICLE_CLASSES))
    parser.add_argument("--hide-confidence", action="store_true")
    args = parser.parse_args()

    detector = UltralyticsDetector(
        args.model,
        device=args.device,
        confidence=args.confidence,
        classes=tuple(args.classes),
        image_size=args.image_size,
        min_area_ratio=args.min_area_ratio,
    )
    summary = process_video(
        args.source,
        args.output,
        detector,
        analysis_fps=args.analysis_fps,
        show_confidence=not args.hide_confidence,
    )

    if summary.frames_analyzed == 0:
        print(f"error: no frame could be read from {args.source}", file=sys.stderr)
        return 1

    print(f"Device              {detector.device}")
    print(f"Frames analysed     {summary.frames_analyzed} at {args.analysis_fps:g} FPS")
    print(f"Median inference    {summary.median_inference_ms:.1f} ms ({1000 / summary.median_inference_ms:.1f} FPS)")
    print("Detections (boxes, not distinct vehicles until tracking):")
    for name, count in summary.detections_by_class.most_common():
        print(f"  {name:<11} {count}")
    print(f"Annotated video     {args.output}")
    return 0


if __name__ == "__main__":
    sys.exit(main())

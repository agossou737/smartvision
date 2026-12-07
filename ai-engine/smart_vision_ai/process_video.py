"""Detects and tracks vehicles in a video file and writes an annotated copy: python -m smart_vision_ai.process_video IN OUT."""

import argparse
import json
import statistics
import sys
from collections import Counter
from dataclasses import dataclass, field
from pathlib import Path

import cv2

from smart_vision_ai.behavior.classifier import BehaviorConfig, VehicleState
from smart_vision_ai.detection.detector import Detector
from smart_vision_ai.detection.ultralytics_detector import VEHICLE_CLASSES, UltralyticsDetector
from smart_vision_ai.parking.layout import LayoutError, ParkingLayout, load_layout
from smart_vision_ai.pipeline import FramePipeline
from smart_vision_ai.tracking.sessions import TrackSession
from smart_vision_ai.tracking.tracker import VehicleTracker
from smart_vision_ai.video.camera_reader import read_frames, source_size

ENGINE_ROOT = Path(__file__).parents[1]
# ByteTrack recovers partly hidden vehicles from weak boxes, so the detector keeps everything above this floor...
DETECTION_FLOOR = 0.1


@dataclass
class VideoSummary:
    frames_analyzed: int = 0
    inference_ms: list[float] = field(default_factory=list)
    sessions: list[TrackSession] = field(default_factory=list)
    state_changes: Counter[str] = field(default_factory=Counter)
    parking: dict | None = None
    events: Counter[str] = field(default_factory=Counter)

    @property
    def median_inference_ms(self) -> float:
        return statistics.median(self.inference_ms) if self.inference_ms else 0.0

    @property
    def vehicles_by_class(self) -> dict[str, int]:
        return dict(Counter(session.category for session in self.sessions))


def process_video(
    source: Path,
    output: Path,
    detector: Detector,
    *,
    tracker: VehicleTracker | None = None,
    behavior: BehaviorConfig | None = None,
    analysis_fps: float = 10,
    lost_tolerance: float = 3.0,
    show_confidence: bool = True,
    layout: ParkingLayout | None = None,
    events_path: Path | None = None,
) -> VideoSummary:
    # The output keeps only analysed frames, at the analysis rate, so every drawn box matches its image...
    width, height = source_size(source)
    pipeline = FramePipeline(
        detector,
        tracker=tracker or VehicleTracker(lost_tolerance=lost_tolerance),
        behavior=behavior or BehaviorConfig(analysis_fps=analysis_fps),
        lost_tolerance=lost_tolerance,
        show_confidence=show_confidence,
        layout=layout,
        width=width,
        height=height,
    )
    output.parent.mkdir(parents=True, exist_ok=True)
    writer = cv2.VideoWriter(str(output), cv2.VideoWriter_fourcc(*"mp4v"), analysis_fps, (width, height))
    if not writer.isOpened():
        raise RuntimeError(f"cannot write video {output}")
    if events_path:
        events_path.parent.mkdir(parents=True, exist_ok=True)
    events_file = events_path.open("w", buffering=1) if events_path else None

    summary = VideoSummary()
    timestamp = 0.0
    try:
        for frame in read_frames(source, analysis_fps=analysis_fps):
            timestamp = frame.timestamp
            result = pipeline.process(frame.image, timestamp)
            summary.inference_ms.append(result.inference_ms)
            summary.frames_analyzed += 1
            summary.state_changes.update(result.state_changes)
            for event in result.events:
                summary.events[event["type"]] += 1
                if events_file:
                    events_file.write(json.dumps(event) + "\n")
            writer.write(result.annotated)
    finally:
        writer.release()
        if events_file:
            events_file.close()

    summary.sessions = pipeline.close(timestamp)
    summary.parking = pipeline.parking.counters() if pipeline.parking else None
    return summary


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--model", type=Path, default=ENGINE_ROOT / "models" / "yolo11n.pt")
    parser.add_argument("--device", default="auto")
    parser.add_argument("--analysis-fps", type=float, default=10)
    parser.add_argument("--confidence", type=float, default=0.35, help="minimum confidence to start tracking a vehicle")
    parser.add_argument("--lost-tolerance", type=float, default=3.0, help="seconds a lost vehicle keeps its number")
    parser.add_argument("--park-time", type=float, default=60.0, help="seconds still before a vehicle is PARKED")
    parser.add_argument("--image-size", type=int, default=640)
    parser.add_argument("--min-area-ratio", type=float, default=0.0)
    parser.add_argument("--classes", nargs="+", default=list(VEHICLE_CLASSES))
    parser.add_argument("--hide-confidence", action="store_true")
    parser.add_argument("--zones", type=Path, help="camera layout JSON (zones and parking spaces)")
    parser.add_argument("--events", type=Path, help="JSONL file receiving state and parking events")
    args = parser.parse_args()
    try:
        layout = load_layout(args.zones) if args.zones else None
    except LayoutError as error:
        print(f"error: {error}", file=sys.stderr)
        return 1

    detector = UltralyticsDetector(
        args.model,
        device=args.device,
        confidence=min(DETECTION_FLOOR, args.confidence),
        classes=tuple(args.classes),
        image_size=args.image_size,
        min_area_ratio=args.min_area_ratio,
    )
    summary = process_video(
        args.source,
        args.output,
        detector,
        tracker=VehicleTracker(confidence=args.confidence, lost_tolerance=args.lost_tolerance),
        behavior=BehaviorConfig(analysis_fps=args.analysis_fps, park_time=args.park_time),
        analysis_fps=args.analysis_fps,
        lost_tolerance=args.lost_tolerance,
        show_confidence=not args.hide_confidence,
        layout=layout,
        events_path=args.events,
    )

    if summary.frames_analyzed == 0:
        print(f"error: no frame could be read from {args.source}", file=sys.stderr)
        return 1

    durations = [session.duration for session in summary.sessions]
    print(f"Device              {detector.device}")
    print(f"Frames analysed     {summary.frames_analyzed} at {args.analysis_fps:g} FPS")
    print(f"Median inference    {summary.median_inference_ms:.1f} ms ({1000 / summary.median_inference_ms:.1f} FPS)")
    print(f"Tracked vehicles    {len(summary.sessions)} (median presence {statistics.median(durations or [0]):.1f} s)")
    for name, count in sorted(summary.vehicles_by_class.items(), key=lambda item: -item[1]):
        print(f"  {name:<11} {count}")
    print("State changes:")
    for state in (VehicleState.DRIVING, VehicleState.STOPPED, VehicleState.PARKED, VehicleState.UNKNOWN):
        print(f"  to {state:<8} {summary.state_changes[state]}")
    if summary.parking:
        counters = summary.parking
        print(f"Parking at end      {counters['occupied']} occupied, {counters['free']} free, "
              f"{counters['unavailable']} unavailable ({counters['occupancy_rate']:.0%})")
    if summary.events:
        print("Events:")
        for name, count in sorted(summary.events.items()):
            print(f"  {name:<26} {count}")
    if args.events:
        print(f"Event log           {args.events}")
    print(f"Annotated video     {args.output}")
    return 0


if __name__ == "__main__":
    sys.exit(main())

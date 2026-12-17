"""Detects and tracks vehicles in a video file and writes an annotated copy: python -m smart_vision_ai.process_video IN OUT."""

import argparse
import json
import statistics
import sys
import time
from collections import Counter
from collections.abc import Callable, Iterable
from dataclasses import dataclass, field
from pathlib import Path

import cv2
import numpy as np

from smart_vision_ai.behavior.classifier import BehaviorClassifier, BehaviorConfig, VehicleState
from smart_vision_ai.detection.detector import Detector
from smart_vision_ai.detection.ultralytics_detector import VEHICLE_CLASSES, UltralyticsDetector
from smart_vision_ai.parking.layout import LayoutError, ParkingLayout, load_layout
from smart_vision_ai.parking.occupancy import ParkingAnalyzer
from smart_vision_ai.publishing.annotator import VehicleAnnotator, draw_layout, vehicle_label
from smart_vision_ai.tracking.sessions import SessionRegistry, TrackSession
from smart_vision_ai.tracking.tracker import VehicleTracker
from smart_vision_ai.video.camera_reader import Frame, read_frames, source_size

ENGINE_ROOT = Path(__file__).parents[1]
# ByteTrack recovers partly hidden vehicles from weak boxes, so the detector keeps everything above this floor...
DETECTION_FLOOR = 0.1
# Event names of docs/01 F9; a fall back to UNKNOWN is a measurement gap, not a business event.
STATE_EVENTS = {"DRIVING": "VEHICLE_MOVING", "STOPPED": "VEHICLE_STOPPED", "PARKED": "VEHICLE_PARKED"}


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
    output.parent.mkdir(parents=True, exist_ok=True)
    writer = cv2.VideoWriter(str(output), cv2.VideoWriter_fourcc(*"mp4v"), analysis_fps, (width, height))
    if not writer.isOpened():
        raise RuntimeError(f"cannot write video {output}")
    try:
        return analyze(
            read_frames(source, analysis_fps=analysis_fps),
            writer.write,
            detector,
            size=(width, height),
            tracker=tracker,
            behavior=behavior,
            analysis_fps=analysis_fps,
            lost_tolerance=lost_tolerance,
            show_confidence=show_confidence,
            layout=layout,
            events_path=events_path,
        )
    finally:
        writer.release()


def analyze(
    frames: Iterable[Frame],
    write: Callable[[np.ndarray], None],
    detector: Detector,
    *,
    size: tuple[int, int],
    tracker: VehicleTracker | None = None,
    behavior: BehaviorConfig | None = None,
    analysis_fps: float = 10,
    lost_tolerance: float = 3.0,
    show_confidence: bool = True,
    layout: ParkingLayout | None = None,
    events_path: Path | None = None,
) -> VideoSummary:
    """Runs detection, tracking, behavior and parking on each frame and hands the annotated image to `write`."""
    tracker = tracker or VehicleTracker(lost_tolerance=lost_tolerance)
    registry = SessionRegistry(lost_tolerance=lost_tolerance)
    classifier = BehaviorClassifier(behavior or BehaviorConfig(analysis_fps=analysis_fps))
    annotator = VehicleAnnotator()
    width, height = size
    parking = ParkingAnalyzer(layout, width, height) if layout else None
    if events_path:
        events_path.parent.mkdir(parents=True, exist_ok=True)
    events_file = events_path.open("w", buffering=1) if events_path else None

    summary = VideoSummary()
    timestamp = 0.0
    try:
        try:
            for frame in frames:
                timestamp = frame.timestamp
                start = time.perf_counter()
                detections = detector.detect(frame.image)
                summary.inference_ms.append((time.perf_counter() - start) * 1000)
                summary.frames_analyzed += 1

                events: list[dict] = []
                tracked = tracker.update(detections, timestamp=timestamp)
                sessions = registry.update(tracked, timestamp=timestamp)
                box_heights = tracked.xyxy[:, 3] - tracked.xyxy[:, 1]
                for session, box_height in zip(sessions, box_heights):
                    in_zone = parking.in_parking_zone(session) if parking else False
                    change = classifier.update(session, box_height=float(box_height), in_parking_zone=in_zone)
                    if change:
                        summary.state_changes[change.current] += 1
                        if change.current in STATE_EVENTS:
                            events.append(_state_event(change))
                alive = registry.active + registry.held
                classifier.retain(alive)
                if parking:
                    events += parking.update(alive, timestamp=timestamp)
                for event in events:
                    summary.events[event["type"]] += 1
                    if events_file:
                        events_file.write(json.dumps(event) + "\n")
                events.clear()

                states = [VehicleState(session.state) for session in sessions]
                labels = [
                    vehicle_label(
                        session.category, session.display_number, state, confidence, show_confidence=show_confidence
                    )
                    for session, state, confidence in zip(sessions, states, tracked.confidence)
                ]
                annotated = annotator.annotate(frame.image, tracked, labels=labels, states=states)
                write(draw_layout(annotated, parking) if parking else annotated)
        except KeyboardInterrupt:
            pass  # Ctrl+C or SIGTERM ends a live run like the end of a file: sessions close, the summary is kept
    finally:
        if events_file:
            events_file.close()

    registry.close_all(timestamp=timestamp)
    summary.sessions = registry.closed
    summary.parking = parking.counters() if parking else None
    return summary


def _state_event(change) -> dict:
    session = change.session
    return {
        "type": STATE_EVENTS[change.current],
        "occurred_at": round(change.timestamp, 3),
        "session_id": str(session.id),
        "display_number": session.display_number,
        "category": session.category,
        "previous_state": change.previous,
        "state": change.current,
    }


def add_analysis_arguments(parser: argparse.ArgumentParser) -> None:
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


def build_detector(args: argparse.Namespace) -> UltralyticsDetector:
    return UltralyticsDetector(
        args.model,
        device=args.device,
        confidence=min(DETECTION_FLOOR, args.confidence),
        classes=tuple(args.classes),
        image_size=args.image_size,
        min_area_ratio=args.min_area_ratio,
    )


def analysis_options(args: argparse.Namespace) -> dict:
    """Keyword arguments shared by `process_video` and `run_live`, layout excepted (it can fail to load)."""
    return {
        "tracker": VehicleTracker(confidence=args.confidence, lost_tolerance=args.lost_tolerance),
        "behavior": BehaviorConfig(analysis_fps=args.analysis_fps, park_time=args.park_time),
        "analysis_fps": args.analysis_fps,
        "lost_tolerance": args.lost_tolerance,
        "show_confidence": not args.hide_confidence,
        "events_path": args.events,
    }


def print_summary(summary: VideoSummary, detector: Detector, args: argparse.Namespace) -> None:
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


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("output", type=Path)
    add_analysis_arguments(parser)
    args = parser.parse_args()
    try:
        layout = load_layout(args.zones) if args.zones else None
    except LayoutError as error:
        print(f"error: {error}", file=sys.stderr)
        return 1

    detector = build_detector(args)
    summary = process_video(args.source, args.output, detector, layout=layout, **analysis_options(args))

    if summary.frames_analyzed == 0:
        print(f"error: no frame could be read from {args.source}", file=sys.stderr)
        return 1
    print_summary(summary, detector, args)
    print(f"Annotated video     {args.output}")
    return 0


if __name__ == "__main__":
    sys.exit(main())

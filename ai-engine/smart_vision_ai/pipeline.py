"""Per-frame analysis shared by the file processor and the live camera worker."""

import time
from dataclasses import dataclass

import numpy as np

from smart_vision_ai.behavior.classifier import BehaviorClassifier, BehaviorConfig, VehicleState
from smart_vision_ai.detection.detector import Detector
from smart_vision_ai.parking.layout import ParkingLayout
from smart_vision_ai.parking.occupancy import ParkingAnalyzer
from smart_vision_ai.publishing.annotator import VehicleAnnotator, draw_layout, vehicle_label
from smart_vision_ai.tracking.sessions import SessionRegistry, TrackSession
from smart_vision_ai.tracking.tracker import VehicleTracker

# Event names of docs/01 F9; a fall back to UNKNOWN is a measurement gap, not a business event.
STATE_EVENTS = {"DRIVING": "VEHICLE_MOVING", "STOPPED": "VEHICLE_STOPPED", "PARKED": "VEHICLE_PARKED"}


@dataclass
class FrameResult:
    annotated: np.ndarray
    events: list[dict]
    inference_ms: float
    state_changes: list[str]


class FramePipeline:
    def __init__(
        self,
        detector: Detector,
        *,
        tracker: VehicleTracker,
        behavior: BehaviorConfig,
        lost_tolerance: float,
        show_confidence: bool,
        layout: ParkingLayout | None,
        width: int,
        height: int,
    ) -> None:
        self.detector = detector
        self.tracker = tracker
        self.registry = SessionRegistry(lost_tolerance=lost_tolerance)
        self.classifier = BehaviorClassifier(behavior)
        self.annotator = VehicleAnnotator()
        self.show_confidence = show_confidence
        self.parking = ParkingAnalyzer(layout, width, height) if layout else None

    def process(self, image: np.ndarray, timestamp: float) -> FrameResult:
        start = time.perf_counter()
        detections = self.detector.detect(image)
        inference_ms = (time.perf_counter() - start) * 1000

        events: list[dict] = []
        state_changes: list[str] = []
        tracked = self.tracker.update(detections, timestamp=timestamp)
        sessions = self.registry.update(tracked, timestamp=timestamp)
        box_heights = tracked.xyxy[:, 3] - tracked.xyxy[:, 1]
        for session, box_height in zip(sessions, box_heights):
            in_zone = self.parking.in_parking_zone(session) if self.parking else False
            change = self.classifier.update(session, box_height=float(box_height), in_parking_zone=in_zone)
            if change:
                state_changes.append(change.current)
                if change.current in STATE_EVENTS:
                    events.append(_state_event(change))
        alive = self.registry.active + self.registry.held
        self.classifier.retain(alive)
        if self.parking:
            events += self.parking.update(alive, timestamp=timestamp)

        states = [VehicleState(session.state) for session in sessions]
        labels = [
            vehicle_label(
                session.category, session.display_number, state, confidence, show_confidence=self.show_confidence
            )
            for session, state, confidence in zip(sessions, states, tracked.confidence)
        ]
        annotated = self.annotator.annotate(image, tracked, labels=labels, states=states)
        if self.parking:
            annotated = draw_layout(annotated, self.parking)
        return FrameResult(annotated, events, inference_ms, state_changes)

    def close(self, timestamp: float) -> list[TrackSession]:
        self.registry.close_all(timestamp=timestamp)
        return self.registry.closed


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

import json

import cv2
import numpy as np

from smart_vision_ai.detection.ultralytics_detector import UltralyticsDetector
from smart_vision_ai.process_video import process_video
from smart_vision_ai.parking.layout import ParkingLayout, ParkingSpace, Zone
from tests.conftest import MODEL_PATH
from tests.factories import detections
from tests.test_parking import square


def test_writes_an_annotated_video_and_a_summary(bus_video, tmp_path):
    output = tmp_path / "annotated.mp4"
    detector = UltralyticsDetector(MODEL_PATH, device="cpu")

    summary = process_video(bus_video, output, detector, analysis_fps=10)

    capture = cv2.VideoCapture(str(output))
    assert int(capture.get(cv2.CAP_PROP_FRAME_COUNT)) == 10
    assert capture.get(cv2.CAP_PROP_FPS) == 10
    capture.release()
    assert summary.frames_analyzed == 10
    assert summary.vehicles_by_class == {"bus": 1}
    assert summary.sessions[0].state == "UNKNOWN"  # one second is too short to classify
    assert summary.state_changes == {}
    assert summary.median_inference_ms > 0


class StillCarDetector:
    """One car standing at the same place in every frame."""

    def detect(self, frame):
        return detections([[100, 100, 160, 140]])


def test_a_car_standing_in_a_space_parks_fills_it_and_logs_events(tmp_path):
    source = tmp_path / "blank.mp4"
    writer = cv2.VideoWriter(str(source), cv2.VideoWriter_fourcc(*"mp4v"), 2, (640, 480))
    for _ in range(50):
        writer.write(np.zeros((480, 640, 3), dtype=np.uint8))
    writer.release()
    layout = ParkingLayout(
        zones=(Zone(id=1, name="Lot", type="PARKING", polygon=square(0.0, 0.0, 1.0, 1.0)),),
        spaces=(ParkingSpace(id=7, label="A07", zone_id=1, polygon=square(0.1, 0.1, 0.4, 0.4)),),
    )
    events_path = tmp_path / "events.jsonl"

    summary = process_video(
        source, tmp_path / "out.mp4", StillCarDetector(), analysis_fps=2, layout=layout, events_path=events_path
    )

    events = [json.loads(line) for line in events_path.read_text().splitlines()]
    assert ("PARKING_OCCUPIED", 7) in [(event["type"], event.get("parking_space_id")) for event in events]
    assert [event["type"] for event in events if "state" in event] == ["VEHICLE_PARKED"]  # still from the start: never DRIVING, so never STOPPED
    assert summary.sessions[0].state == "PARKED"  # 20 s in a parking zone, under the 60 s default
    assert summary.parking == {"total": 1, "occupied": 1, "free": 0, "unavailable": 0, "occupancy_rate": 1.0}

import json

import cv2
import numpy as np

from smart_vision_ai.behavior.classifier import BehaviorConfig
from smart_vision_ai.parking.layout import ParkingLayout, ParkingSpace, Zone
from smart_vision_ai.pipeline import FramePipeline
from smart_vision_ai.process_video import process_video
from smart_vision_ai.tracking.tracker import VehicleTracker
from smart_vision_ai.video.camera_reader import read_frames
from tests.test_parking import square
from tests.test_process_video import StillCarDetector


def without_ids(events):
    return [{key: value for key, value in event.items() if key != "session_id"} for event in events]


def test_pipeline_emits_the_same_events_as_process_video(tmp_path):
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
    process_video(source, tmp_path / "out.mp4", StillCarDetector(), analysis_fps=2, layout=layout, events_path=events_path)
    expected = [json.loads(line) for line in events_path.read_text().splitlines()]

    pipeline = FramePipeline(
        StillCarDetector(),
        tracker=VehicleTracker(lost_tolerance=3.0),
        behavior=BehaviorConfig(analysis_fps=2),
        lost_tolerance=3.0,
        show_confidence=True,
        layout=layout,
        width=640,
        height=480,
    )
    events, timestamp = [], 0.0
    for frame in read_frames(source, analysis_fps=2):
        timestamp = frame.timestamp
        result = pipeline.process(frame.image, timestamp)
        assert result.annotated.shape == (480, 640, 3)
        assert result.inference_ms >= 0
        events += result.events
    sessions = pipeline.close(timestamp)

    assert expected and without_ids(events) == without_ids(expected)
    assert sessions[0].state == "PARKED"
    assert pipeline.parking.counters()["occupied"] == 1

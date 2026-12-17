import json
import logging
import sys
from types import SimpleNamespace

import numpy as np
import pytest

from smart_vision_ai import live
from smart_vision_ai.live import run_live
from smart_vision_ai.parking.layout import ParkingLayout, ParkingSpace, Zone
from smart_vision_ai.process_video import analyze
from smart_vision_ai.video.camera_reader import Frame
from tests.test_parking import square
from tests.test_process_video import StillCarDetector


class FakePublisher:
    def __init__(self, target, *, width, height, fps, encoder):
        self.settings = {"target": target, "width": width, "height": height, "fps": fps, "encoder": encoder}
        self.shapes = []
        self.closed = False

    def write(self, image):
        self.shapes.append(image.shape)

    def close(self):
        self.closed = True


class PublisherFactory:
    def __init__(self):
        self.created = []

    def __call__(self, target, **settings):
        publisher = FakePublisher(target, **settings)
        self.created.append(publisher)
        return publisher


def frame(index, width=640, height=480, fps=10):
    return Frame(index=index, timestamp=index / fps, image=np.zeros((height, width, 3), dtype=np.uint8))


def test_live_publishes_each_analysed_frame_at_the_first_frame_size():
    factory = PublisherFactory()

    run_live(
        [frame(i) for i in range(3)], "rtsp://127.0.0.1:8554/cam_1_ai", StillCarDetector(),
        publisher_factory=factory, analysis_fps=10,
    )

    [publisher] = factory.created
    assert publisher.settings == {
        "target": "rtsp://127.0.0.1:8554/cam_1_ai", "width": 640, "height": 480, "fps": 10, "encoder": "libx264"
    }
    assert publisher.shapes == [(480, 640, 3)] * 3
    assert publisher.closed


def test_live_resizes_frames_after_a_resolution_change():
    factory = PublisherFactory()

    summary = run_live(
        [frame(0), frame(1, width=1280, height=720)], "rtsp://127.0.0.1:8554/cam_1_ai", StillCarDetector(),
        publisher_factory=factory,
    )

    assert factory.created[0].shapes == [(480, 640, 3)] * 2
    assert summary.frames_analyzed == 2


def test_interrupt_closes_sessions_and_the_event_log(tmp_path):
    layout = ParkingLayout(
        zones=(Zone(id=1, name="Lot", type="PARKING", polygon=square(0.0, 0.0, 1.0, 1.0)),),
        spaces=(ParkingSpace(id=7, label="A07", zone_id=1, polygon=square(0.1, 0.1, 0.4, 0.4)),),
    )
    events_path = tmp_path / "events.jsonl"

    def frames_then_interrupt():
        for i in range(50):
            yield frame(i, fps=2)
        raise KeyboardInterrupt

    summary = analyze(
        frames_then_interrupt(), lambda image: None, StillCarDetector(),
        size=(640, 480), analysis_fps=2, layout=layout, events_path=events_path,
    )

    events = [json.loads(line) for line in events_path.read_text().splitlines()]
    assert summary.frames_analyzed == 50
    assert summary.sessions
    assert "PARKING_OCCUPIED" in [event["type"] for event in events]


def test_main_reports_missing_ffmpeg_before_reading_the_camera(monkeypatch, capsys):
    def must_not_read(*args, **kwargs):
        raise AssertionError("the camera was opened although ffmpeg is missing")

    monkeypatch.setattr(live.shutil, "which", lambda name: None)
    monkeypatch.setattr(live, "build_detector", lambda args: SimpleNamespace(device="cpu"))
    monkeypatch.setattr(live, "read_live", must_not_read)
    monkeypatch.setattr(sys, "argv", ["live", "rtsp://127.0.0.1:8554/cam_1", "rtsp://127.0.0.1:8554/cam_1_ai"])

    assert live.main() == 1
    assert "ffmpeg not found on PATH" in capsys.readouterr().err


def test_live_rejects_a_target_that_is_not_rtsp():
    with pytest.raises(ValueError, match="rtsp"):
        run_live([frame(0)], "udp://203.0.113.5:9000", StillCarDetector(), publisher_factory=PublisherFactory())


def test_live_warns_when_the_analysis_falls_far_behind_its_rate(caplog):
    caplog.set_level(logging.WARNING)

    run_live(
        [frame(i, fps=2) for i in range(60)], "rtsp://127.0.0.1:8554/cam_1_ai", StillCarDetector(),
        publisher_factory=PublisherFactory(), analysis_fps=10,
    )

    assert any("--analysis-fps" in record.getMessage() for record in caplog.records)


def test_main_rejects_a_file_source_without_a_traceback(monkeypatch, capsys):
    monkeypatch.setattr(live, "build_detector", lambda args: pytest.fail("the model loaded for an invalid source"))
    monkeypatch.setattr(sys, "argv", ["live", "video.mp4", "rtsp://127.0.0.1:8554/cam_1_ai"])

    assert live.main() == 1
    assert "error: expected an rtsp://" in capsys.readouterr().err

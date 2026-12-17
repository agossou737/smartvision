import itertools
import logging
import socket
import threading
import time

import numpy as np

import pytest

from smart_vision_ai.video.camera_reader import backoff_delay, describe_source, open_rtsp, read_live


def image(value: int) -> np.ndarray:
    return np.full((4, 4, 3), value % 256, dtype=np.uint8)


class FakeCapture:
    """Serves scripted reads; `reads` is an iterable of (ok, image), endless when it is an infinite iterator."""

    def __init__(self, reads=(), *, opened=True, delay=0.0):
        self._reads = iter(reads)
        self._opened = opened
        self._delay = delay
        self.released = False

    def isOpened(self):
        return self._opened

    def read(self):
        if self._delay:
            time.sleep(self._delay)
        return next(self._reads, (False, None))

    def release(self):
        self.released = True


def endless(start=0):
    return ((True, image(n)) for n in itertools.count(start))


class Factory:
    def __init__(self, *captures):
        self._captures = list(captures)
        self.opened = []

    def __call__(self, source):
        capture = self._captures.pop(0) if self._captures else FakeCapture(endless())
        self.opened.append(capture)
        return capture


def test_backoff_doubles_up_to_thirty_seconds():
    assert [backoff_delay(attempt) for attempt in range(7)] == [1, 2, 4, 8, 16, 30, 30]


def test_describe_source_drops_credentials():
    assert describe_source("rtsp://user:secret@10.0.0.5:554/stream1?token=x") == "10.0.0.5:554/stream1"


def test_reconnects_after_a_failed_open_and_a_dropped_stream():
    third = FakeCapture(endless(1000))
    factory = Factory(
        FakeCapture(opened=False), FakeCapture([(True, image(n)) for n in range(3)], delay=0.01), third
    )
    attempts = []

    def delays(attempt):
        attempts.append(attempt)
        return 0

    frames = read_live("rtsp://cam/s", analysis_fps=1000, open_capture=factory, delays=delays)
    for frame in frames:
        if factory.opened[-1] is third:
            break
    frames.close()

    assert len(factory.opened) >= 3
    assert attempts == [0, 0]


def test_keeps_only_the_latest_frame():
    frames = read_live("rtsp://cam/s", analysis_fps=20, open_capture=Factory(FakeCapture(endless())))
    indices = [frame.index for frame in itertools.islice(frames, 3)]
    frames.close()

    assert indices == sorted(set(indices))
    assert any(later - earlier > 1 for earlier, later in itertools.pairwise(indices))


def test_never_yields_the_same_frame_twice():
    frames = read_live("rtsp://cam/s", analysis_fps=200, open_capture=Factory(FakeCapture(endless(), delay=0.05)))
    indices = [frame.index for frame in itertools.islice(frames, 5)]
    frames.close()

    assert len(set(indices)) == 5


def test_logs_hide_source_credentials(caplog):
    caplog.set_level(logging.INFO)
    frames = read_live(
        "rtsp://user:secret@cam.local/s",
        analysis_fps=100,
        open_capture=Factory(FakeCapture(opened=False)),
        delays=lambda attempt: 0,
    )
    next(frames)
    frames.close()

    assert not any("secret" in record.getMessage() for record in caplog.records)
    assert any("cam.local/s" in record.getMessage() for record in caplog.records)


def test_closing_the_generator_releases_the_capture():
    capture = FakeCapture(endless())
    frames = read_live("rtsp://cam/s", analysis_fps=100, open_capture=Factory(capture))
    next(frames)
    frames.close()

    assert capture.released
    assert not any(thread.name == "live-reader" for thread in threading.enumerate())


class RaisingCapture(FakeCapture):
    def read(self):
        raise RuntimeError("decoder crashed")


def test_survives_a_capture_that_raises():
    factory = Factory(RaisingCapture())
    frames = read_live("rtsp://cam/s", analysis_fps=100, open_capture=factory, delays=lambda attempt: 0)
    next(frames)
    frames.close()

    assert len(factory.opened) >= 2


def test_rejects_a_source_that_is_not_rtsp():
    with pytest.raises(ValueError, match="rtsp"):
        next(read_live("/etc/passwd", analysis_fps=10))


def test_real_capture_does_not_print_credentials(capfd):
    open_rtsp("rtsp://user:s3cret@127.0.0.1:1/cam").release()

    output = capfd.readouterr()
    assert "s3cret" not in output.out + output.err


def test_real_capture_gives_up_on_a_stalled_server():
    with socket.socket() as server:
        server.bind(("127.0.0.1", 0))
        server.listen()
        start = time.monotonic()
        capture = open_rtsp(f"rtsp://127.0.0.1:{server.getsockname()[1]}/cam")
        elapsed = time.monotonic() - start

    assert not capture.isOpened()
    assert elapsed < 10

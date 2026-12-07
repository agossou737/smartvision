import logging
import threading
import time

import numpy as np

from smart_vision_ai.video.live_reader import LiveReader, mask_url


class ScriptedCapture:
    """Opens if `frames` is not None, then yields that many frames and fails."""

    def __init__(self, frames, delay=0.001):
        self.frames, self.delay, self.read_count = frames, delay, 0

    def isOpened(self):
        return self.frames is not None

    def read(self):
        if self.read_count >= self.frames:
            return False, None
        time.sleep(self.delay)
        self.read_count += 1
        return True, np.full((4, 4, 3), self.read_count, dtype=np.uint8)

    def release(self):
        pass


def opener(*captures):
    """Returns the scripted captures in order, then captures that never open."""
    queue = list(captures)
    urls = []

    def open_capture(url):
        urls.append(url)
        return queue.pop(0) if queue else ScriptedCapture(None)

    return open_capture, urls


def test_latest_skips_frames_and_never_returns_one_twice():
    open_capture, _ = opener(ScriptedCapture(100))
    seen = []
    with LiveReader(lambda: "rtsp://cam", open_capture=open_capture, sleep=lambda s: time.sleep(0.01)) as reader:
        while (frame := reader.latest(timeout=0.5)) is not None:
            seen.append(frame.index)
            time.sleep(0.01)
    assert seen == sorted(set(seen))
    assert 1 < len(seen) < 100


def test_a_dropped_stream_reconnects_with_a_fresh_url():
    open_capture, urls = opener(ScriptedCapture(5), ScriptedCapture(1000))
    tokens = iter(range(100))
    with LiveReader(lambda: f"rtsp://cam?t={next(tokens)}", open_capture=open_capture, sleep=lambda s: None) as reader:
        deadline = time.monotonic() + 5
        while reader.reconnections < 1 and time.monotonic() < deadline:
            reader.latest(timeout=0.1)
        frame = reader.latest(timeout=1)
        assert reader.reconnections == 1
        assert reader.connected
        assert frame is not None
    assert urls[:2] == ["rtsp://cam?t=0", "rtsp://cam?t=1"]


def test_failed_opens_back_off_exponentially():
    waits = []
    done = threading.Event()

    def sleep(seconds):
        waits.append(seconds)
        if len(waits) == 3:
            done.set()

    open_capture, _ = opener()
    with LiveReader(lambda: "rtsp://cam", open_capture=open_capture, sleep=sleep) as reader:
        assert done.wait(2)
        assert not reader.connected
    assert waits[:3] == [1, 2, 4]


def test_credentials_never_reach_the_logs(caplog):
    url = "rtsp://ai-engine:eyJhbGciOi.secret@127.0.0.1:8554/cam_1"
    assert mask_url(url) == "rtsp://***@127.0.0.1:8554/cam_1"
    assert mask_url("rtsp://127.0.0.1:8554/cam_1") == "rtsp://127.0.0.1:8554/cam_1"

    caplog.set_level(logging.DEBUG)
    open_capture, _ = opener(ScriptedCapture(2))
    with LiveReader(lambda: url, open_capture=open_capture, sleep=lambda s: time.sleep(0.01)) as reader:
        reader.latest(timeout=1)
        time.sleep(0.1)
    assert caplog.records
    assert "eyJ" not in caplog.text


def test_a_failing_url_factory_backs_off_instead_of_killing_the_reader():
    open_capture, _ = opener(ScriptedCapture(1000))
    calls = []

    def url_factory():
        calls.append(1)
        if len(calls) == 1:
            raise RuntimeError("backend unreachable")
        return "rtsp://cam"

    with LiveReader(url_factory, open_capture=open_capture, sleep=lambda s: None) as reader:
        assert reader.latest(timeout=2) is not None
    assert len(calls) == 2


def test_a_crashing_capture_backs_off_instead_of_killing_the_reader():
    calls = []

    def open_capture(url):
        calls.append(url)
        if len(calls) == 1:
            raise MemoryError("decoder blew up")
        return ScriptedCapture(1000)

    with LiveReader(lambda: "rtsp://cam", open_capture=open_capture, sleep=lambda s: None) as reader:
        assert reader.latest(timeout=2) is not None

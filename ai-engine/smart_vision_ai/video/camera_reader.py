import logging
import threading
import time
from collections.abc import Callable, Iterator
from dataclasses import dataclass
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

import cv2
import numpy as np

log = logging.getLogger(__name__)


class VideoSourceError(RuntimeError):
    pass


@dataclass(frozen=True)
class Frame:
    index: int
    timestamp: float
    image: np.ndarray


def read_frames(source: str | Path, *, analysis_fps: float) -> Iterator[Frame]:
    """Yields frames from a video file sampled at `analysis_fps`, timestamped from the source frame rate."""
    if analysis_fps <= 0:
        raise ValueError(f"analysis_fps must be positive, got {analysis_fps}")

    capture = cv2.VideoCapture(str(source))
    if not capture.isOpened():
        raise VideoSourceError(f"cannot open video source {source}")

    source_fps = capture.get(cv2.CAP_PROP_FPS) or analysis_fps
    interval = 1.0 / analysis_fps
    next_due = 0.0
    index = 0
    try:
        while True:
            ok, image = capture.read()
            if not ok:
                return
            timestamp = index / source_fps
            # half-frame tolerance absorbs float drift so 30 -> 10 FPS keeps exactly every third frame...
            if timestamp >= next_due - 0.5 / source_fps:
                yield Frame(index=index, timestamp=timestamp, image=image)
                next_due += interval
            index += 1
    finally:
        capture.release()


def source_size(source: str | Path) -> tuple[int, int]:
    capture = cv2.VideoCapture(str(source))
    if not capture.isOpened():
        raise VideoSourceError(f"cannot open video source {source}")
    try:
        return int(capture.get(cv2.CAP_PROP_FRAME_WIDTH)), int(capture.get(cv2.CAP_PROP_FRAME_HEIGHT))
    finally:
        capture.release()


def backoff_delay(attempt: int) -> float:
    return min(30.0, 2.0**attempt)


def describe_source(url: str) -> str:
    """Host, port and path only: a camera URL may carry credentials that must never reach a log."""
    parts = urlsplit(url)
    try:
        port = f":{parts.port}" if parts.port else ""
    except ValueError:
        port = ""
    return f"{parts.hostname or ''}{port}{parts.path}"


def read_live(
    source: str,
    *,
    analysis_fps: float,
    open_capture: Callable[[str], Any] = cv2.VideoCapture,
    delays: Callable[[int], float] = backoff_delay,
    clock: Callable[[], float] = time.time,
) -> Iterator[Frame]:
    """Yields the latest frame of a live source at most `analysis_fps` times a second, reconnecting forever.

    A reader thread drains the source continuously, so a slow analysis skips frames instead of falling behind.
    """
    if analysis_fps <= 0:
        raise ValueError(f"analysis_fps must be positive, got {analysis_fps}")

    reader = _LatestFrameReader(source, open_capture, delays, clock)
    reader.thread.start()
    interval = 1.0 / analysis_fps
    last_index = -1
    next_due = time.monotonic()
    try:
        while True:
            frame = reader.wait_newer_than(last_index)
            last_index = frame.index
            yield frame
            next_due += interval
            pause = next_due - time.monotonic()
            if pause > 0:
                time.sleep(pause)
            else:
                next_due = time.monotonic()  # after a slow analysis, resume the pace instead of bursting
    finally:
        reader.stop.set()
        reader.thread.join(timeout=5)


class _LatestFrameReader:
    def __init__(self, source, open_capture, delays, clock) -> None:
        self.source = source
        self.open_capture = open_capture
        self.delays = delays
        self.clock = clock
        self.stop = threading.Event()
        self.latest: Frame | None = None
        self.changed = threading.Condition()
        self.thread = threading.Thread(target=self._run, name="live-reader", daemon=True)

    def wait_newer_than(self, index: int) -> Frame:
        with self.changed:
            # a bounded wait keeps the main thread responsive to Ctrl+C while the source is down
            while self.latest is None or self.latest.index <= index:
                self.changed.wait(0.5)
            return self.latest

    def _run(self) -> None:
        label = describe_source(self.source)
        index = attempt = 0
        while not self.stop.is_set():
            capture = self.open_capture(self.source)
            connected = False
            try:
                while capture.isOpened() and not self.stop.is_set():
                    ok, image = capture.read()
                    if not ok:
                        break
                    if not connected:
                        log.info("connected to %s", label)
                        connected = True
                    attempt = 0
                    with self.changed:
                        self.latest = Frame(index=index, timestamp=self.clock(), image=image)
                        self.changed.notify_all()
                    index += 1
            finally:
                capture.release()
            if self.stop.is_set():
                return
            delay = self.delays(attempt)
            log.warning("lost %s, retrying in %.0f s", label, delay)
            attempt += 1
            self.stop.wait(delay)

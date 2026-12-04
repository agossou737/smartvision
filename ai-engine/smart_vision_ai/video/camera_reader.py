from collections.abc import Iterator
from dataclasses import dataclass
from pathlib import Path

import cv2
import numpy as np


class VideoSourceError(RuntimeError):
    pass


@dataclass(frozen=True)
class Frame:
    index: int
    timestamp: float
    image: np.ndarray


def read_frames(source: str | Path, *, analysis_fps: float) -> Iterator[Frame]:
    """Yields frames from a video file sampled at `analysis_fps`, timestamped from the source frame rate.

    shortcut: reads files frame by frame; live RTSP sources need the latest-frame reader planned for phase 8.
    """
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

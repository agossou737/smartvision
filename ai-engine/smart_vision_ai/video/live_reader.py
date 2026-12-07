"""Reads a live stream on a thread, keeps only the latest frame and reconnects with exponential backoff."""

import logging
import os
import re
import threading
import time
from collections.abc import Callable

import cv2

from smart_vision_ai.video.camera_reader import Frame

# MediaMTX serves RTSP over TCP only; the timeout (microseconds) turns a silent camera into a read failure.
os.environ.setdefault("OPENCV_FFMPEG_CAPTURE_OPTIONS", "rtsp_transport;tcp|timeout;5000000")

log = logging.getLogger(__name__)


def mask_url(text: str) -> str:
    """Hides the credentials of every URL in `text` (a URL or an FFmpeg log line)."""
    return re.sub(r"([a-z][a-z0-9+.-]*://)[^/\s]*@", r"\1***@", text, flags=re.IGNORECASE)


class LiveReader:
    def __init__(
        self,
        url_factory: Callable[[], str],
        *,
        open_capture: Callable = cv2.VideoCapture,
        backoff: tuple[float, ...] = (1, 2, 4, 8, 16, 30),
        clock: Callable[[], float] = time.monotonic,
        sleep: Callable[[float], object] | None = None,
    ) -> None:
        self.url_factory = url_factory
        self.open_capture = open_capture
        self.backoff = backoff
        self.clock = clock
        self._stop = threading.Event()
        self._sleep = sleep or self._stop.wait
        self._condition = threading.Condition()
        self._frame: Frame | None = None
        self._delivered = -1
        self._thread = threading.Thread(target=self._run, name="live-reader", daemon=True)
        self.connected = False
        self.reconnections = 0

    def __enter__(self) -> "LiveReader":
        self._thread.start()
        return self

    def __exit__(self, *exc) -> None:
        self.stop()

    def stop(self) -> None:
        self._stop.set()
        self._thread.join(timeout=10)

    def latest(self, timeout: float) -> Frame | None:
        """Waits up to `timeout` seconds for a frame newer than the last one returned."""
        with self._condition:
            fresh = self._condition.wait_for(
                lambda: self._frame is not None and self._frame.index > self._delivered, timeout=timeout
            )
            if not fresh:
                return None
            self._delivered = self._frame.index
            return self._frame

    def _run(self) -> None:
        started = self.clock()
        index = 0
        failures = 0
        ever_connected = False
        while not self._stop.is_set():
            try:
                url = self.url_factory()
            except Exception as error:  # the credentials come from the backend, which may be down for a while
                log.warning("cannot get stream credentials: %s", mask_url(str(error)))
                self._sleep(self.backoff[min(failures, len(self.backoff) - 1)])
                failures += 1
                continue
            capture = None
            try:
                capture = self.open_capture(url)
                if capture.isOpened():
                    if ever_connected:
                        self.reconnections += 1
                    ever_connected = True
                    self.connected = True
                    log.info("connected to %s", mask_url(url))
                    while not self._stop.is_set():
                        ok, image = capture.read()
                        if not ok:
                            break
                        failures = 0
                        with self._condition:
                            self._frame = Frame(index=index, timestamp=self.clock() - started, image=image)
                            self._condition.notify_all()
                        index += 1
                    if self._stop.is_set():
                        return
                    log.warning("stream lost on %s", mask_url(url))
                else:
                    log.warning("cannot open %s", mask_url(url))
            except Exception as error:  # a decoder failure must not end the thread: the worker would wait forever
                log.warning("capture failed on %s: %s", mask_url(url), type(error).__name__)
            finally:
                self.connected = False
                if capture is not None:
                    capture.release()
            wait = self.backoff[min(failures, len(self.backoff) - 1)]
            failures += 1
            self._sleep(wait)

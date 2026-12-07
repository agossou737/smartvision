"""Encodes annotated frames to H.264 with FFmpeg and publishes them over RTSP."""

import logging
import os
import select
import subprocess
import threading
import time
from collections.abc import Callable

import numpy as np

from smart_vision_ai.video.live_reader import mask_url

log = logging.getLogger(__name__)
RESTART_INTERVAL = 1.0
# A frame FFmpeg has not taken by then means it is stuck (network, MediaMTX): kill it rather than freeze the worker.
WRITE_TIMEOUT = 5.0


class RtspPublisher:
    def __init__(
        self,
        url_factory: Callable[[], str],
        *,
        width: int,
        height: int,
        fps: float,
        encoder: str = "libx264",
        popen: Callable = subprocess.Popen,
        clock: Callable[[], float] = time.monotonic,
        write_timeout: float = WRITE_TIMEOUT,
    ) -> None:
        self.write_timeout = write_timeout
        self.url_factory = url_factory
        self.width, self.height, self.fps = width, height, fps
        self.encoder = encoder
        self.popen = popen
        self.clock = clock
        self._process = None
        self._last_start = float("-inf")

    def _command(self, url: str) -> list[str]:
        return [
            "ffmpeg", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "bgr24",
            "-s", f"{self.width}x{self.height}", "-r", f"{self.fps:g}", "-i", "-",
            "-c:v", self.encoder, "-preset", "veryfast", "-tune", "zerolatency", "-pix_fmt", "yuv420p",
            "-g", str(max(1, round(2 * self.fps))), "-f", "rtsp", "-rtsp_transport", "tcp", url,
        ]

    def _start(self) -> None:
        self._last_start = self.clock()
        try:
            command = self._command(self.url_factory())
        except Exception as error:  # retried at the next frame after RESTART_INTERVAL
            log.warning("cannot get stream credentials: %s", mask_url(str(error)))
            return
        log.info("starting %s", mask_url(" ".join(command)))
        self._process = self.popen(command, stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
        threading.Thread(target=self._drain, args=(self._process.stderr,), daemon=True).start()

    @staticmethod
    def _drain(stream) -> None:
        for line in stream:
            log.warning("ffmpeg: %s", mask_url(line.decode(errors="replace").rstrip()))

    def publish(self, image: np.ndarray) -> None:
        if image.shape != (self.height, self.width, 3):
            raise ValueError(f"expected a {self.width}x{self.height} BGR image, got shape {image.shape}")
        if self._process is None or self._process.poll() is not None:
            if self.clock() - self._last_start < RESTART_INTERVAL:
                return  # drop the frame rather than respawn FFmpeg in a loop
            self._stop_process()
            self._start()
            if self._process is None:
                return
        try:
            self._write(np.ascontiguousarray(image).tobytes())
        except TimeoutError:
            log.warning("ffmpeg took no frame for %g s, killing it", self.write_timeout)
            self._process.kill()
            self._stop_process()
        except (BrokenPipeError, OSError, ValueError):
            log.warning("ffmpeg stopped, restarting at the next frame")
            self._stop_process()

    def _write(self, data: bytes) -> None:
        """Writes with a deadline: a plain blocking write on a full pipe never returns, even on SIGTERM."""
        fd = self._process.stdin.fileno()
        os.set_blocking(fd, False)
        view = memoryview(data)
        deadline = time.monotonic() + self.write_timeout
        while view:
            remaining = deadline - time.monotonic()
            if remaining <= 0 or not select.select([], [fd], [], remaining)[1]:
                raise TimeoutError
            try:
                view = view[os.write(fd, view):]
            except BlockingIOError:
                continue

    def _stop_process(self) -> None:
        process, self._process = self._process, None
        if process is None:
            return
        try:
            process.stdin.close()
        except (OSError, ValueError):
            pass
        try:
            process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait()

    def close(self) -> None:
        self._stop_process()

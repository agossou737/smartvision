import logging
import subprocess
import time
from collections.abc import Callable

import numpy as np

from smart_vision_ai.video.camera_reader import backoff_delay, describe_source

log = logging.getLogger(__name__)

# ffmpeg that stays up this long had a working output, so its next failure starts the delays over.
STABLE_RUN = 5.0
ENCODER_OPTIONS = {
    "libx264": ["-preset", "veryfast", "-tune", "zerolatency"],
    "h264_nvenc": ["-preset", "p1", "-tune", "ll"],
}


def ffmpeg_command(target: str, *, width: int, height: int, fps: float, encoder: str = "libx264") -> list[str]:
    # -timeout makes ffmpeg exit when the server stops answering, instead of blocking our writes forever
    output_format = ["-f", "rtsp", "-rtsp_transport", "tcp", "-timeout", "5000000"] if target.startswith("rtsp") else []
    return [
        "ffmpeg", "-loglevel", "error", "-y",
        "-f", "rawvideo", "-pix_fmt", "bgr24", "-s", f"{width}x{height}", "-r", f"{fps:g}", "-i", "-",
        "-an", "-c:v", encoder, *ENCODER_OPTIONS[encoder], "-pix_fmt", "yuv420p", "-g", str(round(2 * fps)),
        *output_format, target,
    ]  # fmt: skip


class FramePublisher:
    """Pipes BGR frames into an FFmpeg H.264 encoder, restarting it with a growing delay when its output drops."""

    def __init__(
        self,
        target: str,
        *,
        width: int,
        height: int,
        fps: float,
        encoder: str = "libx264",
        spawn: Callable[..., subprocess.Popen] = subprocess.Popen,
        delays: Callable[[int], float] = backoff_delay,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self._command = ffmpeg_command(target, width=width, height=height, fps=fps, encoder=encoder)
        self._shape = (height, width, 3)
        self._label = describe_source(target)
        self._spawn = spawn
        self._delays = delays
        self._clock = clock
        self._process: subprocess.Popen | None = None
        self._attempt = 0
        self._retry_at = 0.0
        self._started_at = 0.0

    def write(self, image: np.ndarray) -> None:
        if image.shape != self._shape:
            raise ValueError(f"frame shape {image.shape} does not match the publisher's {self._shape}")
        if self._process is None:
            if self._clock() < self._retry_at:
                return  # frames are dropped while waiting: a live stream has no use for late ones
            # bufsize=0 surfaces a dead encoder on the write that hits it, not on a later flush
            self._process = self._spawn(self._command, stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, bufsize=0)
            self._started_at = self._clock()
        try:
            self._process.stdin.write(image.tobytes())
        except OSError:
            self._stop_process()
            # a fresh ffmpeg accepts its first frame before it even connects, so only a long run proves the output
            if self._clock() - self._started_at >= STABLE_RUN:
                self._attempt = 0
            delay = self._delays(self._attempt)
            self._attempt += 1
            self._retry_at = self._clock() + delay
            log.warning("publisher to %s stopped, retrying in %.0f s", self._label, delay)

    def close(self) -> None:
        if self._process is not None:
            self._stop_process()

    def __enter__(self) -> "FramePublisher":
        return self

    def __exit__(self, *exc_info) -> None:
        self.close()

    def _stop_process(self) -> None:
        process, self._process = self._process, None
        try:
            process.stdin.close()
        except OSError:
            pass  # the pipe is already broken: closing it can fail the same way
        try:
            process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait()

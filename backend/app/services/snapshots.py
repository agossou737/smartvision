"""One JPEG frame of a camera's raw stream, for thumbnails and the zone editor (people never play the raw stream)."""

import asyncio
import time
from collections.abc import Callable

SNAPSHOT_TTL = 10.0
GRAB_TIMEOUT = 10.0


class SnapshotCache:
    def __init__(self, *, ttl: float = SNAPSHOT_TTL, clock: Callable[[], float] = time.monotonic) -> None:
        self.ttl, self.clock = ttl, clock
        self._frames: dict[int, tuple[float, bytes]] = {}

    def get(self, camera_id: int) -> bytes | None:
        entry = self._frames.get(camera_id)
        return entry[1] if entry and self.clock() - entry[0] < self.ttl else None

    def put(self, camera_id: int, frame: bytes) -> None:
        self._frames[camera_id] = (self.clock(), frame)


async def grab_rtsp_frame(url: str) -> bytes | None:
    """Decodes the first frame FFmpeg can produce; None when the stream sends nothing in time."""
    process = await asyncio.create_subprocess_exec(
        "ffmpeg", "-hide_banner", "-loglevel", "error", "-rtsp_transport", "tcp", "-i", url,
        "-frames:v", "1", "-f", "image2", "-c:v", "mjpeg", "pipe:1",
        stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL,
    )
    try:
        frame, _ = await asyncio.wait_for(process.communicate(), timeout=GRAB_TIMEOUT)
    except TimeoutError:
        process.kill()
        await process.wait()
        return None
    return frame if process.returncode == 0 and frame else None

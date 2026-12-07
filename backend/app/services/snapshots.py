"""One JPEG frame of a camera's raw stream, for thumbnails and the zone editor (people never play the raw stream)."""

import asyncio
import time
from collections.abc import Awaitable, Callable

SNAPSHOT_TTL = 10.0
# A camera with no frame is not asked again for a few seconds: each ask starts an FFmpeg for up to GRAB_TIMEOUT.
MISS_TTL = 5.0
GRAB_TIMEOUT = 10.0


class SnapshotCache:
    def __init__(self, *, ttl: float = SNAPSHOT_TTL, miss_ttl: float = MISS_TTL, clock: Callable[[], float] = time.monotonic) -> None:
        self.ttl, self.miss_ttl, self.clock = ttl, miss_ttl, clock
        self._frames: dict[int, tuple[float, bytes | None]] = {}
        self._locks: dict[int, asyncio.Lock] = {}

    def _fresh(self, camera_id: int) -> tuple[bool, bytes | None]:
        entry = self._frames.get(camera_id)
        if entry is None:
            return False, None
        stamp, frame = entry
        return self.clock() - stamp < (self.ttl if frame is not None else self.miss_ttl), frame

    def get(self, camera_id: int) -> bytes | None:
        fresh, frame = self._fresh(camera_id)
        return frame if fresh else None

    def put(self, camera_id: int, frame: bytes | None) -> None:
        self._frames[camera_id] = (self.clock(), frame)

    async def fetch(self, camera_id: int, grab: Callable[[], Awaitable[bytes | None]]) -> bytes | None:
        """The cached frame, or one grab shared by every request waiting on the same camera."""
        async with self._locks.setdefault(camera_id, asyncio.Lock()):
            fresh, frame = self._fresh(camera_id)
            if not fresh:
                frame = await grab()
                self.put(camera_id, frame)
            return frame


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

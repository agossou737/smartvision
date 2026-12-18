import logging
import re
from collections.abc import Iterable

import httpx
from cryptography.exceptions import InvalidTag

from app.core.crypto import decrypt_secret
from app.models import Camera

logger = logging.getLogger(__name__)
CONFIGURED_PATH = re.compile(r"cam_([0-9]+)")


def _has_path(camera: Camera) -> bool:
    return camera.source_type == "RTSP" and camera.is_enabled


class MediaMtxClient:
    """Keeps one MediaMTX path `cam_<id>` per enabled RTSP camera; FILE and WEBCAM publish to the default path."""

    def __init__(self, base_url: str, user: str, secret: str, *, transport: httpx.AsyncBaseTransport | None = None) -> None:
        self._user = user
        self._http = httpx.AsyncClient(base_url=base_url, auth=(user, secret), transport=transport, timeout=5)

    async def sync_camera(self, camera: Camera, encryption_key: bytes) -> None:
        try:
            await self._sync(camera, encryption_key)
        except (httpx.HTTPError, InvalidTag) as error:
            # Never the URL: it carries the camera's credentials.
            logger.warning("mediamtx sync of camera %s failed (%s)", camera.id, type(error).__name__)

    async def resync_all(self, cameras: list[Camera], encryption_key: bytes) -> None:
        try:
            configured = await self._configured_ids()
        # ValueError, KeyError, TypeError: a listing body that is not the JSON shape MediaMTX documents.
        except (httpx.HTTPError, ValueError, KeyError, TypeError) as error:
            logger.warning("mediamtx resync failed (%s)", type(error).__name__)
            return
        wanted = {camera.id for camera in cameras if _has_path(camera)}
        for camera_id in sorted(configured - wanted):
            await self.sync_camera(Camera(id=camera_id, is_enabled=False), encryption_key)
        for camera in cameras:
            if _has_path(camera):
                await self.sync_camera(camera, encryption_key)

    async def kick_readers(self, camera_ids: Iterable[int]) -> None:
        """Closes the live reads of `cam_<id>` and `cam_<id>_ai`: the hook authorizes a session only when it opens."""
        ids = sorted(camera_ids)
        paths = {f"cam_{camera_id}{suffix}" for camera_id in ids for suffix in ("", "_ai")}
        if not paths:
            return
        try:
            for kind in ("webrtcsessions", "rtspsessions"):
                for item in await self._list(f"/v3/{kind}/list"):
                    # Publishers and the service account (AI engine, publish loop) are always authorized: left alone.
                    if item["path"] in paths and item["state"] == "read" and item["user"] != self._user:
                        response = await self._http.post(f"/v3/{kind}/kick/{item['id']}")
                        # 404: the session ended between the listing and the kick.
                        if response.status_code != 404:
                            response.raise_for_status()
        except (httpx.HTTPError, ValueError, KeyError, TypeError) as error:
            logger.warning("mediamtx kick of cameras %s failed (%s)", ids, type(error).__name__)

    async def aclose(self) -> None:
        await self._http.aclose()

    async def _sync(self, camera: Camera, encryption_key: bytes) -> None:
        name = f"cam_{camera.id}"
        if not _has_path(camera):
            # MediaMTX 1.22.1 only routes DELETE here; a 404 means the path is already gone.
            response = await self._http.delete(f"/v3/config/paths/delete/{name}")
            if response.status_code != 404:
                response.raise_for_status()
            return
        body = {"source": decrypt_secret(camera.source_url_encrypted, encryption_key), "sourceOnDemand": True}
        response = await self._http.post(f"/v3/config/paths/replace/{name}", json=body)
        if response.status_code == 404:
            response = await self._http.post(f"/v3/config/paths/add/{name}", json=body)
        response.raise_for_status()

    async def _configured_ids(self) -> set[int]:
        items = await self._list("/v3/config/paths/list")
        return {int(match.group(1)) for item in items if (match := CONFIGURED_PATH.fullmatch(item["name"]))}

    async def _list(self, url: str) -> list[dict]:
        items: list[dict] = []
        page, page_count = 0, 1
        while page < page_count:
            response = await self._http.get(url, params={"page": page})
            response.raise_for_status()
            listing = response.json()
            items += listing["items"]
            page, page_count = page + 1, listing["pageCount"]
        return items

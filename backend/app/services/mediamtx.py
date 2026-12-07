import hashlib
import hmac
from datetime import UTC, datetime

import httpx

from app.core.crypto import decrypt_secret
from app.models import Camera
from app.schemas.cameras import FILE_SOURCE

FILE_SOURCE_USER = "file-source"
API_USER = "backend-api"
# The RTSP user whose password is a stream ticket (the engine, and the backend for snapshots).
ENGINE_USER = "ai-engine"


class MediaServerError(Exception):
    pass


class MediaMTXClient:
    """MediaMTX control API v3 (behaviour measured on 1.22.1: add answers 400 when the path exists, delete 404 when absent)."""

    def __init__(
        self, api_url: str, *, auth: httpx.Auth | None = None, transport: httpx.AsyncBaseTransport | None = None
    ) -> None:
        self._http = httpx.AsyncClient(base_url=api_url, auth=auth, timeout=5.0, transport=transport)

    async def _call(self, method: str, url: str, **kwargs) -> httpx.Response:
        try:
            response = await self._http.request(method, url, **kwargs)
        except httpx.HTTPError as error:
            raise MediaServerError(type(error).__name__) from None
        if response.status_code >= 500:
            raise MediaServerError(f"HTTP {response.status_code}")
        return response

    async def put_path(self, name: str, conf: dict) -> None:
        response = await self._call("POST", f"/v3/config/paths/replace/{name}", json=conf)
        if response.status_code == 404:
            response = await self._call("POST", f"/v3/config/paths/add/{name}", json=conf)
        if response.status_code != 200:
            raise MediaServerError(f"HTTP {response.status_code}")

    async def delete_path(self, name: str) -> None:
        response = await self._call("DELETE", f"/v3/config/paths/delete/{name}")
        if response.status_code not in (200, 404):
            raise MediaServerError(f"HTTP {response.status_code}")

    async def path_state(self, name: str) -> dict | None:
        response = await self._call("GET", f"/v3/paths/get/{name}")
        if response.status_code == 404:
            return None
        if response.status_code != 200:
            raise MediaServerError(f"HTTP {response.status_code}")
        return response.json()

    async def aclose(self) -> None:
        await self._http.aclose()


def media_client(settings, *, api_url: str | None = None, transport: httpx.AsyncBaseTransport | None = None) -> MediaMTXClient:
    auth = httpx.BasicAuth(API_USER, settings.mediamtx_api_secret.get_secret_value())
    return MediaMTXClient(api_url or settings.mediamtx_api_url, auth=auth, transport=transport)


def file_source_password(secret: str, camera_id: int) -> str:
    """One password per camera: a command line read from one FILE path publishes no other camera."""
    return hmac.new(secret.encode(), f"file-source:{camera_id}".encode(), hashlib.sha256).hexdigest()


def stream_name(camera_id: int) -> str:
    return f"cam_{camera_id}"


def path_conf(camera: Camera, settings) -> dict:
    """Raises ValueError for a stored source this version no longer accepts (rows written before phase 8)."""
    source = decrypt_secret(camera.source_url_encrypted, settings.encryption_key_bytes)
    if camera.source_type == "RTSP":
        return {"source": source, "rtspTransport": "tcp", "sourceOnDemand": False}
    if camera.source_type != "FILE" or not FILE_SOURCE.fullmatch(source):
        raise ValueError("unsupported source")
    password = file_source_password(settings.mediamtx_publish_secret.get_secret_value(), camera.id)
    # MediaMTX splits this on spaces without a shell; file names are validated to contain none.
    # -f mp4 and the whitelist stop a crafted file from making FFmpeg open other files or URLs.
    command = (
        f"ffmpeg -hide_banner -loglevel error -re -stream_loop -1 -f mp4 -protocol_whitelist file"
        f" -i {settings.mediamtx_media_dir}/{source} -c copy -f rtsp -rtsp_transport tcp"
        f" rtsp://{FILE_SOURCE_USER}:{password}@127.0.0.1:$RTSP_PORT/$MTX_PATH"
    )
    return {"runOnInit": command, "runOnInitRestart": True}


async def sync_camera(session, camera: Camera, app) -> None:
    """Makes MediaMTX match the camera; a failure is kept on the camera and repaired at the next backend start."""
    client: MediaMTXClient = app.state.mediamtx
    try:
        if camera.is_enabled:
            await client.put_path(stream_name(camera.id), path_conf(camera, app.state.settings))
            status, detail = "CONNECTING", None
        else:
            await client.delete_path(stream_name(camera.id))
            status, detail = "OFFLINE", None
    except MediaServerError:
        status, detail = "ERROR", "media server unreachable"
    except ValueError:
        status, detail = "ERROR", "unsupported source"
    if (camera.status, camera.status_detail) != (status, detail):
        camera.status, camera.status_detail, camera.status_changed_at = status, detail, datetime.now(UTC)
    await session.commit()
    await session.refresh(camera)

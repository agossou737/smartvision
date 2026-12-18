import asyncio
import base64
import json
import logging
import os

import httpx
import pytest

from app.core.crypto import encrypt_secret
from app.models import Camera
from app.services.mediamtx import MediaMtxClient
from tests.conftest import MEDIAMTX_SECRET

RTSP_URL = "rtsp://user:secret@10.0.0.5:554/stream"
RTSP = {"code": "GATE-1", "name": "Gate", "source_type": "RTSP", "source_url": RTSP_URL}
PATH_BODY = {"source": RTSP_URL, "sourceOnDemand": True}


def calls(fake) -> list[tuple[str, str]]:
    return [(request.method, request.url.path) for request in fake.requests]


def path_calls(fake) -> list[tuple[str, str]]:
    return [call for call in calls(fake) if call[1].startswith("/v3/config/")]


def service_for(settings, fake) -> MediaMtxClient:
    return MediaMtxClient(settings.mediamtx_api_url, "smart-vision", MEDIAMTX_SECRET, transport=httpx.MockTransport(fake))


async def test_an_enabled_rtsp_camera_gets_a_path_with_its_decrypted_url(client, login, mediamtx):
    admin = await login("ADMIN")

    camera_id = (await client.post("/api/v1/cameras", json=RTSP, headers=admin.headers)).json()["id"]

    assert calls(mediamtx) == [("POST", f"/v3/config/paths/replace/cam_{camera_id}")]
    assert json.loads(mediamtx.requests[0].content) == PATH_BODY


async def test_a_missing_path_is_added_after_replace_returns_404(client, login, mediamtx):
    mediamtx.reply = lambda request: httpx.Response(404 if "/replace/" in request.url.path else 200)
    admin = await login("ADMIN")

    camera_id = (await client.post("/api/v1/cameras", json=RTSP, headers=admin.headers)).json()["id"]

    assert calls(mediamtx) == [
        ("POST", f"/v3/config/paths/replace/cam_{camera_id}"),
        ("POST", f"/v3/config/paths/add/cam_{camera_id}"),
    ]
    assert json.loads(mediamtx.requests[1].content) == PATH_BODY


async def test_disabling_or_switching_to_file_deletes_the_path(client, login, mediamtx, caplog):
    admin = await login("ADMIN")
    first = (await client.post("/api/v1/cameras", json=RTSP, headers=admin.headers)).json()["id"]
    second = (await client.post("/api/v1/cameras", json=RTSP | {"code": "GATE-2"}, headers=admin.headers)).json()["id"]
    third = (await client.post("/api/v1/cameras", json=RTSP | {"code": "GATE-3"}, headers=admin.headers)).json()["id"]
    mediamtx.requests.clear()
    # An already missing path is not a failure.
    mediamtx.reply = lambda request: httpx.Response(404) if "/config/" in request.url.path else httpx.Response(200, json={"pageCount": 0, "items": []})

    await client.patch(f"/api/v1/cameras/{first}", json={"is_enabled": False}, headers=admin.headers)
    await client.patch(
        f"/api/v1/cameras/{second}", json={"source_type": "FILE", "source_url": "/videos/a.mp4"}, headers=admin.headers
    )
    await client.delete(f"/api/v1/cameras/{third}", headers=admin.headers)

    assert path_calls(mediamtx) == [("DELETE", f"/v3/config/paths/delete/cam_{n}") for n in (first, second, third)]
    assert "mediamtx" not in caplog.text


async def test_a_permanently_deleted_camera_loses_its_path(client, login, mediamtx):
    super_admin = await login("SUPER_ADMIN")
    camera_id = (await client.post("/api/v1/cameras", json=RTSP, headers=super_admin.headers)).json()["id"]
    mediamtx.requests.clear()

    response = await client.delete(f"/api/v1/cameras/{camera_id}?permanent=true", headers=super_admin.headers)

    assert response.status_code == 204
    assert path_calls(mediamtx) == [("DELETE", f"/v3/config/paths/delete/cam_{camera_id}")]


async def test_mediamtx_down_does_not_fail_the_camera_write(client, login, mediamtx, caplog):
    def refuse(request):
        raise httpx.ConnectError("connection refused", request=request)

    mediamtx.reply = refuse
    admin = await login("ADMIN")

    response = await client.post("/api/v1/cameras", json=RTSP, headers=admin.headers)

    assert response.status_code == 201
    assert f"mediamtx sync of camera {response.json()['id']} failed (ConnectError)" in caplog.text
    assert "10.0.0.5" not in caplog.text
    assert "secret" not in caplog.text


async def test_resync_removes_stale_paths_and_restores_missing_ones(settings, mediamtx):
    key = settings.encryption_key_bytes
    url = encrypt_secret(RTSP_URL, key)
    cameras = [
        Camera(id=1, source_type="RTSP", is_enabled=True, source_url_encrypted=url),
        Camera(id=2, source_type="RTSP", is_enabled=True, source_url_encrypted=url),
        Camera(id=3, source_type="FILE", is_enabled=True, source_url_encrypted=encrypt_secret("/videos/a.mp4", key)),
        Camera(id=4, source_type="RTSP", is_enabled=False, source_url_encrypted=url),
    ]
    pages = [["all_others", "cam_1", "cam_4"], ["cam_9", "cam_1_ai", "lobby"]]

    def reply(request):
        if request.url.path == "/v3/config/paths/list":
            names = pages[int(request.url.params.get("page", "0"))]
            return httpx.Response(200, json={"pageCount": len(pages), "items": [{"name": name} for name in names]})
        return httpx.Response(200)

    mediamtx.reply = reply

    await service_for(settings, mediamtx).resync_all(cameras, key)

    assert [call for call in calls(mediamtx) if not call[1].endswith("/list")] == [
        ("DELETE", "/v3/config/paths/delete/cam_4"),
        ("DELETE", "/v3/config/paths/delete/cam_9"),
        ("POST", "/v3/config/paths/replace/cam_1"),
        ("POST", "/v3/config/paths/replace/cam_2"),
    ]


async def test_basic_auth_uses_the_service_secret(client, login, mediamtx):
    admin = await login("ADMIN")

    await client.post("/api/v1/cameras", json=RTSP, headers=admin.headers)

    expected = base64.b64encode(f"smart-vision:{MEDIAMTX_SECRET}".encode()).decode()
    assert mediamtx.requests[0].headers["Authorization"] == f"Basic {expected}"


async def test_startup_resyncs_the_existing_cameras(app, client, login, mediamtx):
    admin = await login("ADMIN")
    camera_id = (await client.post("/api/v1/cameras", json=RTSP, headers=admin.headers)).json()["id"]
    mediamtx.requests.clear()

    async with app.router.lifespan_context(app):
        await app.state.mediamtx_resync

    assert calls(mediamtx) == [
        ("GET", "/v3/config/paths/list"),
        ("POST", f"/v3/config/paths/replace/cam_{camera_id}"),
    ]


async def test_a_camera_that_fails_to_decrypt_does_not_stop_the_others(settings, mediamtx, caplog):
    key = settings.encryption_key_bytes
    cameras = [
        Camera(id=1, source_type="RTSP", is_enabled=True, source_url_encrypted=encrypt_secret(RTSP_URL, os.urandom(32))),
        Camera(id=2, source_type="RTSP", is_enabled=True, source_url_encrypted=encrypt_secret(RTSP_URL, key)),
    ]

    await service_for(settings, mediamtx).resync_all(cameras, key)

    assert calls(mediamtx) == [("GET", "/v3/config/paths/list"), ("POST", "/v3/config/paths/replace/cam_2")]
    assert "mediamtx sync of camera 1 failed (InvalidTag)" in caplog.text
    assert "10.0.0.5" not in caplog.text


@pytest.mark.parametrize("listing", [
    httpx.Response(200, text="<html>not json</html>"),
    httpx.Response(200, json={}),
    httpx.Response(200, json={"pageCount": 1, "items": [{}]}),
    httpx.Response(200, json={"pageCount": 1, "items": ["cam_1"]}),
])
async def test_a_malformed_listing_is_warned_like_a_failed_one(settings, mediamtx, caplog, listing):
    mediamtx.reply = lambda request: listing
    camera = Camera(id=1, source_type="RTSP", is_enabled=True, source_url_encrypted=encrypt_secret(RTSP_URL, settings.encryption_key_bytes))

    await service_for(settings, mediamtx).resync_all([camera], settings.encryption_key_bytes)

    assert calls(mediamtx) == [("GET", "/v3/config/paths/list")]
    assert "mediamtx resync failed (" in caplog.text


async def test_a_failing_startup_resync_is_logged_and_the_client_still_closes(app, mediamtx, caplog):
    def broken(request):
        raise RuntimeError("unexpected")

    mediamtx.reply = broken

    async with app.router.lifespan_context(app):
        await app.state.mediamtx_resync

    assert "mediamtx startup resync failed (RuntimeError)" in caplog.text
    assert app.state.mediamtx._http.is_closed


async def test_shutdown_does_not_wait_for_a_hanging_resync(app, mediamtx):
    async def hang(request):
        await asyncio.Event().wait()

    mediamtx.reply = hang

    async with asyncio.timeout(2):
        async with app.router.lifespan_context(app):
            await asyncio.sleep(0.05)

    assert app.state.mediamtx._http.is_closed


def session(session_id: str, path: str, state: str = "read", user: str = "") -> dict:
    return {"id": session_id, "path": path, "state": state, "user": user}


class LiveSessions:
    """MediaMTX sessions of camera `camera_id`, over two listing pages per protocol; records the kicks."""

    def __init__(self, camera_id: int) -> None:
        raw, ai = f"cam_{camera_id}", f"cam_{camera_id}_ai"
        self.pages = {
            "webrtcsessions": [
                [session("w-ai", ai), session("w-other", "cam_999999")],
                [session("w-raw", raw), session("w-whip", raw, state="publish")],
            ],
            "rtspsessions": [
                [session("r-publisher", raw, state="publish", user="smart-vision"), session("r-idle", raw, state="idle")],
                [session("r-ai-engine", raw, user="smart-vision"), session("r-reader", ai)],
            ],
        }

    def __call__(self, request: httpx.Request) -> httpx.Response:
        kind, action = request.url.path.split("/")[2:4]
        if action == "list":
            pages = self.pages[kind]
            return httpx.Response(200, json={"pageCount": len(pages), "items": pages[int(request.url.params.get("page", "0"))]})
        return httpx.Response(200)


def kicks(fake) -> list[str]:
    return [request.url.path for request in fake.requests if "/kick/" in request.url.path]


KICKED = ["/v3/webrtcsessions/kick/w-ai", "/v3/webrtcsessions/kick/w-raw", "/v3/rtspsessions/kick/r-reader"]


async def test_disabling_a_camera_kicks_its_live_readers_but_not_publishers(client, login, create_camera, mediamtx):
    camera_id = await create_camera()
    admin = await login("SUPER_ADMIN")
    mediamtx.reply = LiveSessions(camera_id)

    response = await client.patch(f"/api/v1/cameras/{camera_id}", json={"is_enabled": False}, headers=admin.headers)

    assert response.status_code == 200
    assert kicks(mediamtx) == KICKED
    assert all(request.method == "POST" for request in mediamtx.requests if "/kick/" in request.url.path)


async def test_an_enabled_camera_update_kicks_nobody(client, login, create_camera, mediamtx):
    camera_id = await create_camera()
    admin = await login("SUPER_ADMIN")
    mediamtx.reply = LiveSessions(camera_id)

    await client.patch(f"/api/v1/cameras/{camera_id}", json={"name": "Renamed", "is_enabled": True}, headers=admin.headers)

    assert kicks(mediamtx) == []


@pytest.mark.parametrize("query", ["", "?permanent=true"])
async def test_deleting_a_camera_kicks_its_live_readers(client, login, create_camera, mediamtx, query):
    camera_id = await create_camera()
    super_admin = await login("SUPER_ADMIN")
    mediamtx.reply = LiveSessions(camera_id)

    response = await client.delete(f"/api/v1/cameras/{camera_id}{query}", headers=super_admin.headers)

    assert response.status_code == 204
    assert kicks(mediamtx) == KICKED


async def test_revoking_a_camera_kicks_its_live_readers(client, login, create_camera, mediamtx):
    kept, revoked = await create_camera("CAM-KEPT"), await create_camera("CAM-REVOKED")
    super_admin, operator = await login("SUPER_ADMIN"), await login("OPERATOR")
    url = f"/api/v1/users/{operator.user_id}/cameras"
    mediamtx.reply = LiveSessions(revoked)

    await client.put(url, json={"camera_ids": [kept, revoked]}, headers=super_admin.headers)
    assert kicks(mediamtx) == []
    response = await client.put(url, json={"camera_ids": [kept]}, headers=super_admin.headers)

    assert response.status_code == 200
    assert kicks(mediamtx) == KICKED


async def test_a_session_gone_before_its_kick_is_not_a_failure(client, login, create_camera, mediamtx, caplog):
    camera_id = await create_camera()
    admin = await login("SUPER_ADMIN")
    live = LiveSessions(camera_id)
    mediamtx.reply = lambda request: httpx.Response(404) if "/kick/" in request.url.path else live(request)

    await client.delete(f"/api/v1/cameras/{camera_id}", headers=admin.headers)

    assert kicks(mediamtx) == KICKED
    assert "mediamtx" not in caplog.text


async def test_mediamtx_down_does_not_fail_the_kick_trigger(client, login, create_camera, mediamtx, caplog):
    camera_id = await create_camera()
    admin = await login("SUPER_ADMIN")

    def refuse(request):
        raise httpx.ConnectError("connection refused", request=request)

    mediamtx.reply = refuse

    response = await client.delete(f"/api/v1/cameras/{camera_id}", headers=admin.headers)

    assert response.status_code == 204
    assert f"mediamtx kick of cameras [{camera_id}] failed (ConnectError)" in caplog.text

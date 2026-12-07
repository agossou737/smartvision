import pytest
from sqlalchemy import select

from app.main import reconcile_streams
from app.services.mediamtx import file_source_password
from tests.conftest import PUBLISH_SECRET
from app.models import Camera

RTSP = {"code": "GATE", "name": "Gate", "source_type": "RTSP", "source_url": "rtsp://cam:s3cret@10.0.0.5:554/live"}


@pytest.fixture
async def admin(login):
    return await login("ADMIN")


async def create(client, admin, body=RTSP):
    response = await client.post("/api/v1/cameras", json=body, headers=admin.headers)
    assert response.status_code == 201, response.text
    return response.json()


async def test_creating_an_rtsp_camera_creates_its_stream(client, admin, mediamtx):
    camera = await create(client, admin)

    assert mediamtx.paths[f"cam_{camera['id']}"] == {
        "source": "rtsp://cam:s3cret@10.0.0.5:554/live", "rtspTransport": "tcp", "sourceOnDemand": False,
    }
    assert camera["status"] == "CONNECTING"
    assert camera["status_detail"] is None


async def test_disabling_and_deleting_remove_the_stream(client, admin, login, mediamtx):
    camera_id = (await create(client, admin))["id"]
    await client.delete(f"/api/v1/cameras/{camera_id}", headers=admin.headers)
    assert f"cam_{camera_id}" not in mediamtx.paths
    assert (await client.get(f"/api/v1/cameras/{camera_id}", headers=admin.headers)).json()["status"] == "OFFLINE"

    await client.patch(f"/api/v1/cameras/{camera_id}", json={"is_enabled": True}, headers=admin.headers)
    assert f"cam_{camera_id}" in mediamtx.paths
    super_admin = await login("SUPER_ADMIN")
    await client.delete(f"/api/v1/cameras/{camera_id}?permanent=true", headers=super_admin.headers)
    assert f"cam_{camera_id}" not in mediamtx.paths


async def test_changing_the_source_replaces_the_stream(client, admin, mediamtx):
    camera_id = (await create(client, admin))["id"]

    await client.patch(
        f"/api/v1/cameras/{camera_id}", json={"source_url": "rtsp://cam:n3w@10.0.0.6/live"}, headers=admin.headers
    )

    assert mediamtx.paths[f"cam_{camera_id}"]["source"] == "rtsp://cam:n3w@10.0.0.6/live"
    assert ("POST", f"/v3/config/paths/replace/cam_{camera_id}") in mediamtx.calls


async def test_an_unreachable_media_server_is_recorded_then_repaired(app, client, admin, mediamtx):
    mediamtx.up = False
    camera = await create(client, admin)
    assert (camera["status"], camera["status_detail"]) == ("ERROR", "media server unreachable")

    mediamtx.up = True
    await reconcile_streams(app)

    assert f"cam_{camera['id']}" in mediamtx.paths
    async with app.state.session_factory() as session:
        stored = (await session.execute(select(Camera).where(Camera.id == camera["id"]))).scalar_one()
    assert (stored.status, stored.status_detail) == ("CONNECTING", None)


async def test_a_file_camera_loops_its_video_through_ffmpeg(client, admin, mediamtx):
    camera = await create(client, admin, {"code": "FILE", "name": "File", "source_type": "FILE", "source_url": "parking.mp4"})

    command = mediamtx.paths[f"cam_{camera['id']}"]["runOnInit"]
    assert "-i /media/videos/parking.mp4 -c copy" in command
    password = file_source_password(PUBLISH_SECRET, camera["id"])
    assert f"rtsp://file-source:{password}@127.0.0.1:$RTSP_PORT/$MTX_PATH" in command
    assert mediamtx.paths[f"cam_{camera['id']}"]["runOnInitRestart"] is True


@pytest.mark.parametrize("source_url", ["../../etc/passwd", "/etc/passwd", "absent.mp4", "video.avi", "a b.mp4", "sub/../parking.mp4"])
async def test_invalid_file_sources_are_rejected(client, admin, source_url):
    body = {"code": "FILE", "name": "File", "source_type": "FILE", "source_url": source_url}

    assert (await client.post("/api/v1/cameras", json=body, headers=admin.headers)).status_code == 422


async def test_webcams_are_not_supported_yet(client, admin):
    body = {"code": "CAM", "name": "Webcam", "source_type": "WEBCAM", "source_url": "0"}

    response = await client.post("/api/v1/cameras", json=body, headers=admin.headers)

    assert response.status_code == 422
    assert "webcam" in response.text


async def test_the_connection_test_reports_the_stream_state(client, admin, login, mediamtx):
    camera_id = (await create(client, admin))["id"]
    url = f"/api/v1/cameras/{camera_id}/test"

    assert (await client.post(url, headers=admin.headers)).json() == {"ready": False, "tracks": [], "detail": "no stream received yet"}
    mediamtx.ready[f"cam_{camera_id}"] = True
    assert (await client.post(url, headers=admin.headers)).json() == {"ready": True, "tracks": ["H264"], "detail": None}

    operator = await login("OPERATOR")
    await operator.grant(camera_id)
    assert (await client.post(url, headers=operator.headers)).status_code == 403

    mediamtx.up = False
    response = await client.post(url, headers=admin.headers)
    assert response.status_code == 503
    assert response.headers["content-type"].startswith("application/problem+json")

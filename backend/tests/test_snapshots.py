import asyncio
import re

import pytest

from app.services.snapshots import SnapshotCache

JPEG = b"\xff\xd8fake-jpeg\xff\xd9"


class Grabber:
    def __init__(self, frame=JPEG):
        self.frame, self.urls = frame, []

    async def __call__(self, url):
        self.urls.append(url)
        return self.frame


@pytest.fixture
def grabber(app):
    app.state.grab_frame = Grabber()
    return app.state.grab_frame


@pytest.fixture
async def camera(create_camera):
    return await create_camera()


async def test_a_granted_operator_gets_a_jpeg(client, login, camera, grabber):
    operator = await login("OPERATOR")
    await operator.grant(camera)

    response = await client.get(f"/api/v1/cameras/{camera}/snapshot", headers=operator.headers)
    assert response.status_code == 200
    assert response.headers["content-type"] == "image/jpeg"
    assert response.headers["cache-control"] == "private, max-age=10"
    assert response.content == JPEG


async def test_snapshots_are_cached_ten_seconds(app, client, login, camera, grabber):
    now = [1000.0]
    app.state.snapshots = SnapshotCache(clock=lambda: now[0])
    admin = await login("SUPER_ADMIN")
    url = f"/api/v1/cameras/{camera}/snapshot"

    await client.get(url, headers=admin.headers)
    await client.get(url, headers=admin.headers)
    assert len(grabber.urls) == 1
    now[0] += 11
    await client.get(url, headers=admin.headers)
    assert len(grabber.urls) == 2


async def test_no_frame_is_503_and_retried_after_a_short_pause(app, client, login, camera, grabber):
    # An offline camera would otherwise start one FFmpeg per thumbnail request.
    now = [1000.0]
    app.state.snapshots = SnapshotCache(clock=lambda: now[0])
    grabber.frame = None
    admin = await login("SUPER_ADMIN")
    url = f"/api/v1/cameras/{camera}/snapshot"

    response = await client.get(url, headers=admin.headers)
    assert response.status_code == 503
    assert response.json()["detail"] == "no frame received yet"
    assert (await client.get(url, headers=admin.headers)).status_code == 503
    assert len(grabber.urls) == 1
    now[0] += 6
    await client.get(url, headers=admin.headers)
    assert len(grabber.urls) == 2


async def test_concurrent_requests_share_one_grab(app, client, login, camera):
    release = asyncio.Event()
    calls = []

    async def slow_grab(url):
        calls.append(url)
        await release.wait()
        return JPEG

    app.state.grab_frame = slow_grab
    admin = await login("SUPER_ADMIN")
    url = f"/api/v1/cameras/{camera}/snapshot"
    pending = [asyncio.create_task(client.get(url, headers=admin.headers)) for _ in range(3)]
    await asyncio.sleep(0.05)
    release.set()
    responses = await asyncio.gather(*pending)
    assert [r.status_code for r in responses] == [200, 200, 200]
    assert len(calls) == 1


async def test_a_disabled_camera_is_409(client, login, camera, grabber):
    admin = await login("SUPER_ADMIN")
    await client.patch(f"/api/v1/cameras/{camera}", json={"is_enabled": False}, headers=admin.headers)

    response = await client.get(f"/api/v1/cameras/{camera}/snapshot", headers=admin.headers)
    assert response.status_code == 409
    assert grabber.urls == []


async def test_an_ungranted_operator_gets_404(client, login, camera, grabber):
    operator = await login("OPERATOR")

    assert (await client.get(f"/api/v1/cameras/{camera}/snapshot", headers=operator.headers)).status_code == 404


async def test_the_grab_url_uses_a_read_ticket_for_the_raw_path(client, login, camera, grabber):
    admin = await login("SUPER_ADMIN")
    await client.get(f"/api/v1/cameras/{camera}/snapshot", headers=admin.headers)

    assert re.fullmatch(rf"rtsp://ai-engine:{camera}\.r\.\d+\.[A-Za-z0-9_-]+@127\.0\.0\.1:8554/cam_{camera}", grabber.urls[0])

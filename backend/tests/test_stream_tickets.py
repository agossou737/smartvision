"""FFmpeg truncates RTSP credentials to 127 characters, so the engine trades its JWT for a short ticket."""

import pytest

from app.services import stream_tickets
from tests.test_mediamtx_auth import ask, request

SECRET = b"k" * 32


@pytest.fixture
async def camera(create_camera):
    return await create_camera()


async def ticket(client, engine, camera, action):
    response = await client.post(f"/api/v1/cameras/{camera}/stream-ticket", json={"action": action}, headers=engine.headers)
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["expires_in"] == stream_tickets.LIFETIME
    return body["ticket"]


def test_a_ticket_fits_in_ffmpeg_credentials():
    value = stream_tickets.issue(SECRET, 2**63 - 1, "publish", now=1_800_000_000)
    assert len(f"ai-engine:{value}") < 127
    assert stream_tickets.verify(SECRET, value, 2**63 - 1, "publish", now=1_800_000_000)


def test_a_ticket_is_bound_to_camera_action_and_time():
    value = stream_tickets.issue(SECRET, 3, "read", now=1000)
    assert stream_tickets.verify(SECRET, value, 3, "read", now=1000 + stream_tickets.LIFETIME)
    assert not stream_tickets.verify(SECRET, value, 3, "read", now=1001 + stream_tickets.LIFETIME)
    assert not stream_tickets.verify(SECRET, value, 4, "read", now=1000)
    assert not stream_tickets.verify(SECRET, value, 3, "publish", now=1000)
    assert not stream_tickets.verify(b"other" * 8, value, 3, "read", now=1000)
    camera, action, expires, signature = value.split(".")
    assert not stream_tickets.verify(SECRET, f"{camera}.{action}.{int(expires) + 60}.{signature}", 3, "read", now=1000)
    for garbage in ("", "a.b.c", "3.r.x.y", "3.r.1060." + "A" * 43):
        assert not stream_tickets.verify(SECRET, garbage, 3, "read", now=1000)


async def test_the_engine_reads_raw_and_publishes_annotated_with_tickets(client, login, camera):
    engine = await login("AI_ENGINE")
    read, publish = await ticket(client, engine, camera, "read"), await ticket(client, engine, camera, "publish")

    assert await ask(client, request(f"cam_{camera}", protocol="rtsp", user="ai-engine", password=read)) == 204
    assert await ask(client, request(f"cam_{camera}_ai", action="publish", protocol="rtsp", user="ai-engine", password=publish)) == 204
    # A read ticket does not publish, and neither ticket opens the other path.
    assert await ask(client, request(f"cam_{camera}", action="publish", protocol="rtsp", user="ai-engine", password=read)) == 403
    assert await ask(client, request(f"cam_{camera}_ai", protocol="rtsp", user="ai-engine", password=read)) == 403
    assert await ask(client, request(f"cam_{camera}", protocol="rtsp", user="ai-engine", password="forged")) == 401


async def test_only_the_engine_gets_tickets(client, login, camera):
    admin = await login("SUPER_ADMIN")
    response = await client.post(f"/api/v1/cameras/{camera}/stream-ticket", json={"action": "read"}, headers=admin.headers)
    assert response.status_code == 403


async def test_no_ticket_for_a_disabled_or_unknown_camera(client, login, camera):
    engine, admin = await login("AI_ENGINE"), await login("SUPER_ADMIN")
    read = await ticket(client, engine, camera, "read")
    disabled = await client.patch(f"/api/v1/cameras/{camera}", json={"is_enabled": False}, headers=admin.headers)
    assert disabled.status_code == 200

    response = await client.post(f"/api/v1/cameras/{camera}/stream-ticket", json={"action": "read"}, headers=engine.headers)
    assert response.status_code == 409
    assert await ask(client, request(f"cam_{camera}", protocol="rtsp", user="ai-engine", password=read)) == 403
    response = await client.post("/api/v1/cameras/999999/stream-ticket", json={"action": "read"}, headers=engine.headers)
    assert response.status_code == 404
    response = await client.post(f"/api/v1/cameras/{camera}/stream-ticket", json={"action": "playback"}, headers=engine.headers)
    assert response.status_code == 422

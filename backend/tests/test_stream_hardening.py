"""Regression tests for the phase 8 security review: one leaked value must not open the whole video plane."""

import base64
import os

import httpx
import pytest
from pydantic import ValidationError
from sqlalchemy import text

from app.core.settings import Settings
from app.models import Camera
from app.core.crypto import encrypt_secret
from app.services import stream_tickets
from app.services.mediamtx import API_USER, file_source_password, path_conf, sync_camera
from tests.conftest import API_SECRET, ISSUER, PUBLISH_SECRET, TEST_DATABASE_URL, TICKET_SECRET
from tests.test_mediamtx_auth import ask, request, token_of


@pytest.fixture
async def camera(create_camera):
    return await create_camera()


async def test_the_control_api_needs_the_backend_credential(client, login):
    super_admin = await login("SUPER_ADMIN")
    api = {"action": "api", "path": "", "protocol": ""}

    assert await ask(client, request("", user=API_USER, password=API_SECRET) | api) == 204
    assert await ask(client, request("", user=API_USER, password="wrong") | api) == 401
    assert await ask(client, request("", token=token_of(super_admin)) | api) == 403
    assert await ask(client, request("", user="file-source", password=PUBLISH_SECRET) | api) == 403
    # The API credential opens nothing but the API.
    assert await ask(client, request("cam_1", user=API_USER, password=API_SECRET, protocol="rtsp")) == 403


async def test_the_backend_sends_its_credential_to_the_control_api(client, login, mediamtx):
    admin = await login("SUPER_ADMIN")
    body = {"code": "CAM-A", "name": "A", "source_type": "RTSP", "source_url": "rtsp://10.0.0.5/s"}
    assert (await client.post("/api/v1/cameras", json=body, headers=admin.headers)).status_code == 201
    expected = "Basic " + base64.b64encode(f"{API_USER}:{API_SECRET}".encode()).decode()
    assert mediamtx.authorizations and set(mediamtx.authorizations) == {expected}


async def test_the_file_source_password_is_per_camera(client, create_camera):
    first, second = await create_camera("CAM-1"), await create_camera("CAM-2")

    def publish(camera_id, password):
        return request(f"cam_{camera_id}", action="publish", protocol="rtsp", user="file-source", password=password)

    assert await ask(client, publish(first, file_source_password(PUBLISH_SECRET, first))) == 204
    assert await ask(client, publish(second, file_source_password(PUBLISH_SECRET, first))) == 401
    assert await ask(client, publish(first, PUBLISH_SECRET)) == 401


def test_tickets_do_not_derive_from_the_publish_secret():
    ticket = stream_tickets.issue(PUBLISH_SECRET.encode(), 1, "read")
    assert not stream_tickets.verify(TICKET_SECRET.encode(), ticket, 1, "read")


async def test_the_ffmpeg_command_shows_no_banner_and_reads_only_local_mp4(settings, client, create_camera, mediamtx):
    camera_id = await create_camera()
    command = mediamtx.paths[f"cam_{camera_id}"]["runOnInit"]
    assert command.startswith("ffmpeg -hide_banner -loglevel error -re -stream_loop -1 -f mp4 -protocol_whitelist file -i ")
    assert PUBLISH_SECRET not in command
    assert file_source_password(PUBLISH_SECRET, camera_id) in command


@pytest.mark.parametrize("field", ["mediamtx_publish_secret", "mediamtx_api_secret", "stream_ticket_secret"])
@pytest.mark.parametrize("value", ["", "short", "x" * 31, "a" * 31 + "@", "a" * 31 + " "])
def test_weak_or_url_breaking_secrets_are_refused(field, value):
    good = {"mediamtx_publish_secret": PUBLISH_SECRET, "mediamtx_api_secret": API_SECRET, "stream_ticket_secret": TICKET_SECRET}
    with pytest.raises(ValidationError):
        Settings(
            database_url=TEST_DATABASE_URL, keycloak_issuer=ISSUER, encryption_key=base64.b64encode(os.urandom(32)).decode(),
            **(good | {field: value}),
        )


async def test_the_hook_answers_only_mediamtx_hosts(app, camera):
    transport = httpx.ASGITransport(app=app, client=("203.0.113.7", 4000))
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as outsider:
        assert await ask(outsider, request(f"cam_{camera}", action="publish", protocol="rtsp", user="file-source",
                                           password=file_source_password(PUBLISH_SECRET, camera))) == 403


async def test_repeated_denials_are_audited_once_a_minute(client, login, camera, db_engine):
    operator = await login("OPERATOR")
    for _ in range(5):
        assert await ask(client, request(f"cam_{camera}_ai", protocol="hls", token=token_of(operator))) == 403
    async with db_engine.connect() as connection:
        count = (await connection.execute(text("SELECT count(*) FROM system_logs WHERE action = 'STREAM_ACCESS'"))).scalar_one()
    assert count == 1


@pytest.mark.parametrize("ticket_tail", ["²", "9" * 5000])
def test_odd_expiry_digits_are_rejected_not_crashing(ticket_tail):
    assert not stream_tickets.verify(TICKET_SECRET.encode(), f"1.r.{ticket_tail}.sig", 1, "read")


async def test_a_trailing_newline_is_not_a_camera_path(client, login, camera):
    super_admin = await login("SUPER_ADMIN")
    assert await ask(client, request(f"cam_{camera}_ai\n", token=token_of(super_admin))) == 403


@pytest.mark.parametrize("source_type, source", [("WEBCAM", "/dev/video0"), ("FILE", "a b.mp4"), ("FILE", "../x.mp4")])
async def test_stored_sources_no_longer_valid_get_no_command(app, settings, db_engine, mediamtx, source_type, source):
    async with app.state.session_factory() as session:
        camera = Camera(code=f"OLD-{source_type}-{len(source)}", name="old", source_type=source_type, is_enabled=True,
                        source_url_encrypted=encrypt_secret(source, settings.encryption_key_bytes))
        session.add(camera)
        await session.commit()
        with pytest.raises(ValueError):
            path_conf(camera, settings)
        await sync_camera(session, camera, app)
        assert (camera.status, camera.status_detail) == ("ERROR", "unsupported source")
    assert f"cam_{camera.id}" not in mediamtx.paths

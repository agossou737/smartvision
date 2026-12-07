import pytest
from sqlalchemy import text

from app.services.mediamtx import file_source_password
from tests.conftest import PUBLISH_SECRET


def request(path, *, action="read", protocol="webrtc", token="", user="", password=""):
    return {
        "ip": "127.0.0.1", "user": user, "password": password, "token": token or password, "action": action,
        "path": path, "protocol": protocol, "id": "8f1e", "query": "", "userAgent": "test",
    }


async def ask(client, body) -> int:
    return (await client.post("/internal/mediamtx/auth", json=body)).status_code


def token_of(actor) -> str:
    return actor.headers["Authorization"].removeprefix("Bearer ")


@pytest.fixture
async def camera(create_camera):
    return await create_camera()


async def test_no_credentials_is_challenged(client, camera):
    assert await ask(client, request(f"cam_{camera}_ai")) == 401


async def test_an_operator_with_access_reads_the_annotated_stream(client, login, camera):
    operator = await login("OPERATOR")
    await operator.grant(camera)

    for protocol in ("webrtc", "hls"):
        assert await ask(client, request(f"cam_{camera}_ai", protocol=protocol, token=token_of(operator))) == 204


async def test_an_operator_cannot_read_the_raw_stream(client, login, camera, db_engine):
    operator = await login("OPERATOR")
    await operator.grant(camera)

    assert await ask(client, request(f"cam_{camera}", token=token_of(operator))) == 403
    async with db_engine.connect() as connection:
        rows = (await connection.execute(text(
            "SELECT action, outcome, details FROM system_logs WHERE action = 'STREAM_ACCESS'"
        ))).all()
    assert rows == [("STREAM_ACCESS", "DENIED", {"action": "read", "path": f"cam_{camera}", "protocol": "webrtc"})]


async def test_an_operator_without_access_is_refused(client, login, camera):
    operator = await login("OPERATOR")

    assert await ask(client, request(f"cam_{camera}_ai", token=token_of(operator))) == 403


async def test_humans_cannot_publish_or_play_back(client, login, camera):
    admin = await login("ADMIN")
    await admin.grant(camera)

    assert await ask(client, request(f"cam_{camera}_ai", action="publish", protocol="rtsp", token=token_of(admin))) == 403
    assert await ask(client, request(f"cam_{camera}_ai", action="playback", token=token_of(admin))) == 403


async def test_the_ai_engine_reads_raw_and_publishes_annotated(client, login, camera):
    engine = await login("AI_ENGINE")

    assert await ask(client, request(f"cam_{camera}", protocol="rtsp", password=token_of(engine))) == 204
    publish = request(f"cam_{camera}_ai", action="publish", protocol="rtsp", password=token_of(engine))
    assert await ask(client, publish) == 204
    raw_publish = request(f"cam_{camera}", action="publish", protocol="rtsp", password=token_of(engine))
    assert await ask(client, raw_publish) == 403


async def test_the_file_source_publishes_with_the_shared_secret(client, camera):
    def publish(path, secret):
        return request(path, action="publish", protocol="rtsp", user="file-source", password=secret)

    password = file_source_password(PUBLISH_SECRET, camera)
    assert await ask(client, publish(f"cam_{camera}", password)) == 204
    assert await ask(client, publish(f"cam_{camera}", "wrong-secret")) == 401
    assert await ask(client, publish(f"cam_{camera}_ai", password)) == 403
    assert await ask(client, request(f"cam_{camera}", protocol="rtsp", user="file-source", password=password)) == 403


@pytest.mark.parametrize("path", ["other", "cam_x", "cam_1_raw", "cam_999_ai", "cam_99999999999999999999_ai"])
async def test_unknown_paths_are_refused(client, login, path):
    super_admin = await login("SUPER_ADMIN")

    assert await ask(client, request(path, token=token_of(super_admin))) == 403


async def test_an_invalid_token_is_unauthorized(client, camera):
    assert await ask(client, request(f"cam_{camera}_ai", token="not-a-jwt")) == 401


async def test_a_disabled_camera_is_not_streamed(client, login, camera):
    super_admin = await login("SUPER_ADMIN")
    await client.delete(f"/api/v1/cameras/{camera}", headers=super_admin.headers)

    assert await ask(client, request(f"cam_{camera}_ai", token=token_of(super_admin))) == 403

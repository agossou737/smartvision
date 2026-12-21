import logging

import pytest
from sqlalchemy import text

from tests.conftest import MEDIAMTX_SECRET

URL = "/internal/mediamtx/auth"
SERVICE = {"user": "smart-vision", "password": MEDIAMTX_SECRET}


async def ask(client, action, path="", **fields):
    return (await client.post(URL, json={"action": action, "path": path} | fields)).status_code


@pytest.mark.parametrize("action", ["publish", "read", "api"])
async def test_service_secret_allows_publish_read_and_api(client, action):
    response = await client.post(URL, json={"action": action, "path": "cam_1_ai"} | SERVICE)
    assert response.status_code == 204 and response.content == b""


async def test_wrong_service_secret_is_refused(client):
    assert await ask(client, "publish", "cam_1", user="smart-vision", password="nope") == 401


async def test_anonymous_publish_is_refused(client):
    assert await ask(client, "publish", "cam_1_ai") == 401


@pytest.mark.parametrize("action", ["read", "playback"])
async def test_operator_reads_an_assigned_enabled_camera(client, login, create_camera, action):
    camera_id = await create_camera()
    operator = await login("OPERATOR")
    await operator.grant(camera_id)
    token = operator.headers["Authorization"].removeprefix("Bearer ")
    assert await ask(client, action, f"cam_{camera_id}", token=token) == 204
    assert await ask(client, action, f"cam_{camera_id}_ai", token=token) == 204


@pytest.mark.parametrize("suffix", ["", "_ai"])
async def test_operator_cannot_read_an_unassigned_camera(client, login, create_camera, suffix):
    camera_id = await create_camera()
    token = (await login("OPERATOR")).headers["Authorization"].removeprefix("Bearer ")
    assert await ask(client, "read", f"cam_{camera_id}{suffix}", token=token) == 401


@pytest.mark.parametrize("suffix", ["", "_ai"])
async def test_nobody_reads_a_disabled_camera(client, login, create_camera, db_engine, suffix):
    camera_id = await create_camera()
    async with db_engine.begin() as connection:
        await connection.execute(text("UPDATE cameras SET is_enabled = false"))
    token = (await login("SUPER_ADMIN")).headers["Authorization"].removeprefix("Bearer ")
    assert await ask(client, "read", f"cam_{camera_id}{suffix}", token=token) == 401


@pytest.mark.parametrize("suffix", ["", "_ai"])
async def test_nobody_reads_a_nonexistent_camera(client, login, suffix):
    token = (await login("SUPER_ADMIN")).headers["Authorization"].removeprefix("Bearer ")
    assert await ask(client, "read", f"cam_2147483647{suffix}", token=token) == 401


@pytest.mark.parametrize("path", ["cam_01", "cam_0", "cam_2147483648", "cam_2147483648_ai", "cam_9999999999"])
async def test_ids_outside_the_camera_id_range_are_refused_without_a_server_error(client, login, path):
    token = (await login("SUPER_ADMIN")).headers["Authorization"].removeprefix("Bearer ")
    assert await ask(client, "read", path, token=token) == 401


async def test_a_token_cannot_publish(client, login, create_camera):
    camera_id = await create_camera()
    token = (await login("SUPER_ADMIN")).headers["Authorization"].removeprefix("Bearer ")
    assert await ask(client, "publish", f"cam_{camera_id}", token=token) == 401


async def test_ai_engine_token_cannot_read(client, login, create_camera):
    camera_id = await create_camera()
    token = (await login("AI_ENGINE")).headers["Authorization"].removeprefix("Bearer ")
    assert await ask(client, "read", f"cam_{camera_id}", token=token) == 401


@pytest.mark.parametrize("path", ["cam_1x", "cam_", "x/cam_1", "", "cam_999999", "cam_1\n", "cam_\u0661", "cam_" + "9" * 19])
async def test_paths_outside_the_pattern_are_refused(client, login, path):
    token = (await login("SUPER_ADMIN")).headers["Authorization"].removeprefix("Bearer ")
    assert await ask(client, "read", path, token=token) == 401


async def test_an_invalid_token_is_refused(client):
    assert await ask(client, "read", "cam_1", token="not-a-jwt") == 401


async def test_auth_never_logs_secrets(client, login, create_camera, caplog):
    camera_id = await create_camera()
    token = (await login("OPERATOR")).headers["Authorization"].removeprefix("Bearer ")
    with caplog.at_level(logging.DEBUG):
        await ask(client, "read", f"cam_{camera_id}", token=token)
        await ask(client, "publish", "cam_1", user="intruder-name", password="wrong-password-value")
        await ask(client, "read", "cam_999999", token=token)
    assert token not in caplog.text and MEDIAMTX_SECRET not in caplog.text and "wrong-password-value" not in caplog.text
    assert "intruder-name" not in caplog.text
    assert len(refusals(caplog)) == 3


def refusals(caplog) -> list[str]:
    return [record.getMessage() for record in caplog.records if record.getMessage().startswith("mediamtx auth refused")]


async def test_each_refusal_is_logged_once_with_its_reason(client, login, create_camera, db_engine, caplog):
    granted, other, disabled = await create_camera("CAM-A"), await create_camera("CAM-B"), await create_camera("CAM-C")
    async with db_engine.begin() as connection:
        await connection.execute(text("UPDATE cameras SET is_enabled = false WHERE id = :id"), {"id": disabled})
    operator = await login("OPERATOR")
    await operator.grant(granted, disabled)
    token = operator.headers["Authorization"].removeprefix("Bearer ")
    service = (await login("AI_ENGINE")).headers["Authorization"].removeprefix("Bearer ")
    asked = {"protocol": "webrtc", "ip": "192.0.2.7"}

    await ask(client, "publish", f"cam_{granted}", token=token, **asked)
    await ask(client, "read", f"cam_{granted}", **asked)
    await ask(client, "read", "cam_1\nmediamtx auth refused: forged", token=token, **asked)
    await ask(client, "read", f"cam_{granted}", token="not-a-jwt", **asked)
    await ask(client, "read", f"cam_{granted}", token=service, **asked)
    await ask(client, "read", f"cam_{other}_ai", token=token, **asked)
    await ask(client, "read", f"cam_{disabled}", token=token, **asked)
    await ask(client, "read", f"cam_{granted}_ai", token=token, **asked)

    reasons = [message.rsplit("reason=", 1)[1] for message in refusals(caplog)]
    assert reasons == ["action", "no_token", "path", "token", "service_token", "camera", "disabled"]
    assert refusals(caplog)[3] == (
        f"mediamtx auth refused: action='read' path='cam_{granted}' protocol='webrtc' ip='192.0.2.7' reason=token"
    )
    assert "'cam_1\\nmediamtx auth refused: forged'" in refusals(caplog)[2]
    assert all(record.levelname == "WARNING" for record in caplog.records if record.getMessage().startswith("mediamtx auth"))


async def test_lookalike_paths_of_a_real_camera_are_refused(client, login, create_camera):
    camera_id = await create_camera()
    token = (await login("SUPER_ADMIN")).headers["Authorization"].removeprefix("Bearer ")
    arabic_indic = str(camera_id).translate(str.maketrans("0123456789", "٠١٢٣٤٥٦٧٨٩"))
    assert await ask(client, "read", f"cam_{camera_id}", token=token) == 204
    assert await ask(client, "read", f"cam_{camera_id}\n", token=token) == 401
    assert await ask(client, "read", f"cam_0{camera_id}", token=token) == 401
    assert await ask(client, "read", f"cam_{arabic_indic}", token=token) == 401


async def test_the_service_user_name_with_a_wrong_secret_is_refused_even_with_a_granted_token(client, login, create_camera, caplog):
    # otherwise the session would carry the service user name, which kick_readers leaves alone
    camera_id = await create_camera()
    operator = await login("OPERATOR")
    await operator.grant(camera_id)
    token = operator.headers["Authorization"].removeprefix("Bearer ")

    status = await ask(client, "read", f"cam_{camera_id}", user="smart-vision", password="anything", token=token)

    assert status == 401
    assert [message.rsplit("reason=", 1)[1] for message in refusals(caplog)] == ["service_user"]
    assert "anything" not in caplog.text

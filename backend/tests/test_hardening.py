"""Regression tests for the final review findings: bad input gets a 4xx, never a 500."""

import base64
import json
import time

import httpx
import pytest
from starlette.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from app.core.security import TokenVerifier
from app.main import create_app
from tests.conftest import ISSUER, bearer, insert_alert


def cursor_of(values) -> str:
    return base64.urlsafe_b64encode(json.dumps(values).encode()).decode().rstrip("=")


@pytest.mark.parametrize(("path", "values"), [
    ("/api/v1/cameras", ["Infinity"]),
    ("/api/v1/cameras", [1e30]),
    ("/api/v1/cameras", [10**20]),
    ("/api/v1/sessions", ["2026-01-01T00:00:00+00:00", 5]),
    ("/api/v1/sessions", [None, None]),
])
async def test_forged_cursors_are_bad_requests(client, login, path, values):
    super_admin = await login("SUPER_ADMIN")
    # JSON has no Infinity literal, but Python's parser accepts it: build that cursor by hand.
    raw = base64.urlsafe_b64encode(b"[Infinity]").decode().rstrip("=") if values == ["Infinity"] else cursor_of(values)

    response = await client.get(f"{path}?cursor={raw}", headers=super_admin.headers)

    assert response.status_code == 400


@pytest.mark.parametrize("change", [{"name": None}, {"is_enabled": None}, {"source_url": None}, {"source_type": None, "source_url": "/x.mp4"}])
async def test_null_on_a_required_camera_field_is_rejected(client, login, create_camera, change):
    camera_id = await create_camera()
    super_admin = await login("SUPER_ADMIN")

    assert (await client.patch(f"/api/v1/cameras/{camera_id}", json=change, headers=super_admin.headers)).status_code == 422


async def test_null_on_a_required_zone_field_is_rejected(client, login, create_camera):
    camera_id = await create_camera()
    super_admin = await login("SUPER_ADMIN")
    zone = (await client.post(
        f"/api/v1/cameras/{camera_id}/zones", json={"name": "Z", "zone_type": "PARKING", "polygon": [[0, 0], [1, 0], [1, 1]]},
        headers=super_admin.headers,
    )).json()

    for change in ({"name": None}, {"polygon": None}, {"is_active": None}):
        response = await client.patch(f"/api/v1/cameras/{camera_id}/zones/{zone['id']}", json=change, headers=super_admin.headers)
        assert response.status_code == 422


async def test_an_rtsp_url_with_an_invalid_port_is_rejected(client, login):
    admin = await login("ADMIN")
    body = {"code": "P", "name": "P", "source_type": "RTSP", "source_url": "rtsp://u:s3cret@h:99999/x"}

    response = await client.post("/api/v1/cameras", json=body, headers=admin.headers)

    assert response.status_code == 422
    assert "s3cret" not in response.text


@pytest.mark.parametrize(("method", "path", "body"), [
    ("GET", f"/api/v1/cameras/{10**20}", None),
    ("GET", f"/api/v1/alerts?camera_id={10**20}", None),
    ("GET", f"/api/v1/sessions?camera_id={10**20}", None),
    ("PUT", "/api/v1/users/1/cameras", {"camera_ids": [10**20]}),
])
async def test_ids_beyond_bigint_are_rejected(client, login, method, path, body):
    super_admin = await login("SUPER_ADMIN")

    response = await client.request(method, path, json=body, headers=super_admin.headers)

    assert response.status_code == 422


async def test_an_ai_engine_role_mixed_with_a_human_role_is_refused(client, make_token):
    response = await client.get("/api/v1/me", headers=bearer(make_token(["OPERATOR", "AI_ENGINE"])))

    assert response.status_code == 403


async def test_an_unavailable_identity_provider_is_a_503_and_is_not_hammered(settings, make_token, db_engine):
    calls = 0

    async def down():
        nonlocal calls
        calls += 1
        raise httpx.ConnectError("keycloak down")

    app = create_app(settings)
    app.state.token_verifier = TokenVerifier(issuer=ISSUER, audience="smart-vision-api", fetch_jwks=down)
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as http:
        responses = [await http.get("/api/v1/me", headers=bearer(make_token())) for _ in range(3)]
    await app.state.engine.dispose()

    assert [response.status_code for response in responses] == [503, 503, 503]
    assert calls == 1


async def test_an_unexpected_error_is_a_problem_document(settings, db_engine):
    app = create_app(settings)

    @app.get("/api/v1/boom")
    async def boom():
        raise RuntimeError("database password is hunter2")

    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app, raise_app_exceptions=False), base_url="http://test") as http:
        response = await http.get("/api/v1/boom")
    await app.state.engine.dispose()

    assert response.status_code == 500
    assert response.headers["content-type"].startswith("application/problem+json")
    assert "hunter2" not in response.text


@pytest.fixture
def ws_client(settings, jwks, mediamtx):
    application = create_app(settings, mediamtx_transport=httpx.MockTransport(mediamtx))
    application.state.token_verifier = TokenVerifier(issuer=ISSUER, audience="smart-vision-api", fetch_jwks=jwks)
    with TestClient(application) as client:
        yield client


async def test_the_ai_engine_cannot_watch_the_websocket(ws_client, make_token):
    with ws_client.websocket_connect("/ws") as socket:
        socket.send_json({"type": "auth", "token": make_token(["AI_ENGINE"])})
        with pytest.raises(WebSocketDisconnect) as closed:
            socket.receive_json()

    assert closed.value.code == 4403


async def test_the_socket_closes_when_the_token_expires(ws_client, make_token, login):
    await login("OPERATOR")
    with ws_client.websocket_connect("/ws") as socket:
        socket.send_json({"type": "auth", "token": make_token(exp=int(time.time()) + 1)})
        assert socket.receive_json() == {"type": "ready"}
        time.sleep(1.5)
        socket.send_json({"type": "ping"})
        with pytest.raises(WebSocketDisconnect) as closed:
            socket.receive_json()

    assert closed.value.code == 4401


async def test_renewing_the_token_rechecks_camera_access(ws_client, login, create_camera, make_token, db_engine):
    camera_id = await create_camera()
    operator = await login("OPERATOR")
    await operator.grant(camera_id)
    token = operator.headers["Authorization"].removeprefix("Bearer ")

    with ws_client.websocket_connect("/ws") as socket:
        socket.send_json({"type": "auth", "token": token})
        socket.receive_json()
        socket.send_json({"type": "subscribe", "camera_ids": [camera_id]})
        assert socket.receive_json()["camera_ids"] == [camera_id]
        async with db_engine.begin() as connection:
            from sqlalchemy import text

            await connection.execute(text("DELETE FROM user_camera_access"))
        socket.send_json({"type": "auth", "token": token})
        assert socket.receive_json() == {"type": "ready"}
        assert socket.receive_json() == {"type": "subscribed", "camera_ids": []}


async def test_malformed_subscriptions_are_answered_not_crashed(ws_client, login):
    operator = await login("OPERATOR")

    with ws_client.websocket_connect("/ws") as socket:
        socket.send_json({"type": "auth", "token": operator.headers["Authorization"].removeprefix("Bearer ")})
        socket.receive_json()
        socket.send_json({"type": "subscribe", "camera_ids": 5})
        assert socket.receive_json()["type"] == "error"
        socket.send_json({"type": "subscribe", "camera_ids": [10**20]})
        assert socket.receive_json() == {"type": "subscribed", "camera_ids": []}

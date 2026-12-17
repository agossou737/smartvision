import httpx
import pytest
from starlette.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from app.core.security import TokenVerifier
from app.main import create_app
from tests.conftest import ISSUER, insert_alert


@pytest.fixture
def ws_client(settings, jwks, mediamtx):
    # A second app instance: TestClient runs it on its own event loop, apart from the async fixtures' engine.
    application = create_app(settings, mediamtx_transport=httpx.MockTransport(mediamtx))
    application.state.token_verifier = TokenVerifier(issuer=ISSUER, audience="smart-vision-api", fetch_jwks=jwks)
    with TestClient(application) as client:
        yield client


def token_of(actor) -> str:
    return actor.headers["Authorization"].removeprefix("Bearer ")


async def test_an_invalid_token_closes_the_socket(ws_client):
    with ws_client.websocket_connect("/ws") as socket:
        socket.send_json({"type": "auth", "token": "not-a-jwt"})
        with pytest.raises(WebSocketDisconnect) as closed:
            socket.receive_json()

    assert closed.value.code == 4401


async def test_a_first_message_that_is_not_auth_closes_the_socket(ws_client):
    with ws_client.websocket_connect("/ws") as socket:
        socket.send_json({"type": "subscribe", "camera_ids": [1]})
        with pytest.raises(WebSocketDisconnect) as closed:
            socket.receive_json()

    assert closed.value.code == 4401


async def test_subscriptions_keep_only_accessible_cameras(ws_client, login, create_camera):
    allowed, other = await create_camera("CAM-1"), await create_camera("CAM-2")
    operator = await login("OPERATOR")
    await operator.grant(allowed)

    with ws_client.websocket_connect("/ws") as socket:
        socket.send_json({"type": "auth", "token": token_of(operator)})
        assert socket.receive_json() == {"type": "ready"}
        socket.send_json({"type": "subscribe", "camera_ids": [allowed, other, 999]})
        assert socket.receive_json() == {"type": "subscribed", "camera_ids": [allowed]}


async def test_alert_updates_reach_only_the_camera_subscribers(ws_client, login, create_camera, db_engine):
    first, second = await create_camera("CAM-1"), await create_camera("CAM-2")
    supervisor = await login("SUPERVISOR")
    await supervisor.grant(first, second)
    alert_id = await insert_alert(db_engine, first)

    with ws_client.websocket_connect("/ws") as watcher, ws_client.websocket_connect("/ws") as bystander:
        for socket, camera_id in ((watcher, first), (bystander, second)):
            socket.send_json({"type": "auth", "token": token_of(supervisor)})
            socket.receive_json()
            socket.send_json({"type": "subscribe", "camera_ids": [camera_id]})
            socket.receive_json()

        response = ws_client.post(f"/api/v1/alerts/{alert_id}/acknowledge", headers=supervisor.headers)
        message = watcher.receive_json()
        bystander.send_json({"type": "ping"})
        bystander_next = bystander.receive_json()

    assert response.status_code == 200
    assert message["type"] == "ALERT_UPDATED"
    assert message["alert"]["id"] == alert_id
    assert message["alert"]["status"] == "ACKNOWLEDGED"
    assert bystander_next == {"type": "pong"}  # the alert update never reached the other camera's subscriber

import asyncio
import time

from fastapi import APIRouter, WebSocket, WebSocketDisconnect
from sqlalchemy import select

from app.api.deps import CurrentUser, accessible_camera_ids, authenticate
from app.core.problems import ProblemError
from app.models import Camera
from app.schemas.common import BIGINT_MAX

router = APIRouter()
AUTH_TIMEOUT_SECONDS = 5
CLOSE_UNAUTHORIZED, CLOSE_FORBIDDEN, CLOSE_TRY_LATER = 4401, 4403, 1013


class Rejected(Exception):
    def __init__(self, code: int) -> None:
        self.code = code


async def _authenticate(socket: WebSocket, message: object, previous: CurrentUser | None = None) -> CurrentUser:
    if not isinstance(message, dict) or message.get("type") != "auth" or not isinstance(message.get("token"), str):
        raise Rejected(CLOSE_UNAUTHORIZED)
    try:
        async with socket.app.state.session_factory() as session:
            user = await authenticate(message["token"], socket.app, session)
    except ProblemError as error:
        raise Rejected({403: CLOSE_FORBIDDEN, 503: CLOSE_TRY_LATER}.get(error.status, CLOSE_UNAUTHORIZED)) from error
    # The engine publishes through Redis (phase 10); live feeds carry alerts it may not read.
    if user.principal.is_service:
        raise Rejected(CLOSE_FORBIDDEN)
    if previous is not None and user.principal.subject != previous.principal.subject:
        raise Rejected(CLOSE_UNAUTHORIZED)
    return user


async def _visible(socket: WebSocket, user: CurrentUser, requested: set[int]) -> set[int]:
    async with socket.app.state.session_factory() as session:
        allowed = await accessible_camera_ids(session, user)
        existing = set(await session.scalars(select(Camera.id).where(Camera.id.in_(requested))))
    return existing if allowed is None else existing & allowed


@router.websocket("/ws")
async def events_socket(socket: WebSocket) -> None:
    """The token travels in messages, never in the URL; the client renews it with a new auth message before it expires."""
    await socket.accept()
    hub = socket.app.state.hub
    try:
        user = await _authenticate(socket, await asyncio.wait_for(socket.receive_json(), AUTH_TIMEOUT_SECONDS))
        await socket.send_json({"type": "ready"})
        while True:
            remaining = user.principal.expires_at - time.time()
            if remaining <= 0:
                raise Rejected(CLOSE_UNAUTHORIZED)
            try:
                message = await asyncio.wait_for(socket.receive_json(), remaining)
            except TimeoutError:
                raise Rejected(CLOSE_UNAUTHORIZED) from None
            kind = message.get("type") if isinstance(message, dict) else None
            if kind == "auth":
                user = await _authenticate(socket, message, user)
                cameras = await _visible(socket, user, hub.subscriptions(socket))
                hub.register(socket, cameras)
                await socket.send_json({"type": "ready"})
                await socket.send_json({"type": "subscribed", "camera_ids": sorted(cameras)})
            elif kind == "subscribe":
                requested = message.get("camera_ids")
                if not isinstance(requested, list) or len(requested) > 1000:
                    await socket.send_json({"type": "error", "detail": "camera_ids must be a list of at most 1000 ids"})
                    continue
                wanted = {c for c in requested if isinstance(c, int) and not isinstance(c, bool) and 1 <= c <= BIGINT_MAX}
                cameras = await _visible(socket, user, wanted)
                hub.register(socket, cameras)
                await socket.send_json({"type": "subscribed", "camera_ids": sorted(cameras)})
            elif kind == "ping":
                await socket.send_json({"type": "pong"})
            else:
                await socket.send_json({"type": "error", "detail": "unknown message type"})
    except Rejected as rejection:
        await socket.close(rejection.code)
    except TimeoutError:
        await socket.close(CLOSE_UNAUTHORIZED)
    except (WebSocketDisconnect, ValueError):
        pass
    finally:
        hub.unregister(socket)

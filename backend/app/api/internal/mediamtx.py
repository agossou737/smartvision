import hmac
import re
import time

from fastapi import APIRouter, Depends, Request, Response
from pydantic import BaseModel, ConfigDict
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import CurrentUser, authenticate, camera_for
from app.api.v1.cameras import client_ip
from app.core.problems import NotFound, ProblemError
from app.db import get_session
from app.models import Camera
from app.schemas.common import BIGINT_MAX
from app.services import stream_tickets
from app.services.audit import record
from app.services.mediamtx import API_USER, FILE_SOURCE_USER, file_source_password

# Not under /api/v1: only MediaMTX calls it, and the reverse proxy must not publish it.
router = APIRouter(prefix="/internal/mediamtx", tags=["internal"], include_in_schema=False)
PATH_PATTERN = re.compile(r"^cam_([1-9][0-9]{0,18})(_ai)?$")
ENGINE_USER = "ai-engine"
# One audit row per (person, path) and minute: HLS players retry every few seconds.
DENIAL_AUDIT_INTERVAL = 60.0
HUMAN_PLAYERS = ("webrtc", "hls")


class AuthRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")

    ip: str = ""
    user: str = ""
    password: str = ""
    token: str = ""
    action: str = ""
    path: str = ""
    protocol: str = ""


def _allowed(user: CurrentUser, action: str, annotated: bool, protocol: str) -> bool:
    if user.principal.is_service:
        return (action == "read" and not annotated) or (action == "publish" and annotated)
    # People only watch the annotated stream; the raw one stays between the camera and the engine.
    return action == "read" and annotated and protocol in HUMAN_PLAYERS


@router.post("/auth", status_code=204)
async def authorize(body: AuthRequest, request: Request, session: AsyncSession = Depends(get_session)) -> Response:
    """MediaMTX asks first without credentials: 401 makes it request them from the client, 200 would let it in."""
    settings = request.app.state.settings
    if request.client is None or request.client.host not in settings.mediamtx_hook_clients:
        return Response(status_code=403)
    if not (body.user or body.password or body.token):
        return Response(status_code=401)
    if body.action == "api" or body.user == API_USER:
        return _control_api(body, settings.mediamtx_api_secret.get_secret_value())
    match = PATH_PATTERN.fullmatch(body.path)
    camera_id, annotated = (int(match[1]), bool(match[2])) if match else (None, False)
    if camera_id is not None and camera_id > BIGINT_MAX:
        camera_id = None

    if body.user == FILE_SOURCE_USER:
        if camera_id is None:
            return Response(status_code=403)
        expected = file_source_password(settings.mediamtx_publish_secret.get_secret_value(), camera_id)
        if not hmac.compare_digest(body.password.encode(), expected.encode()):
            return Response(status_code=401)
        return Response(status_code=204 if body.action == "publish" and not annotated else 403)

    if body.user == ENGINE_USER:
        return await _engine_ticket(body, camera_id, annotated, request, session)

    try:
        user = await authenticate(body.token or body.password, request.app, session)
    except ProblemError as error:
        return Response(status_code=error.status if error.status in (401, 403, 503) else 401)

    try:
        camera = await camera_for(camera_id, user, session) if camera_id is not None else None
    except NotFound:
        camera = None
    if camera is not None and camera.is_enabled and _allowed(user, body.action, annotated, body.protocol):
        return Response(status_code=204)

    denials = request.app.state.stream_denials
    key, now = (user.user.id, body.path), time.monotonic()
    if now - denials.get(key, float("-inf")) < DENIAL_AUDIT_INTERVAL:
        return Response(status_code=403)
    if len(denials) > 10_000:
        denials.clear()
    denials[key] = now
    record(
        session, actor=user, action="STREAM_ACCESS", target_type="stream", target_id=body.path[:64], outcome="DENIED",
        ip=client_ip(request), details={"action": body.action[:16], "path": body.path[:64], "protocol": body.protocol[:16]},
    )
    await session.commit()
    return Response(status_code=403)


async def _engine_ticket(body: AuthRequest, camera_id: int | None, annotated: bool, request: Request, session: AsyncSession) -> Response:
    """The engine reads the raw path and publishes the annotated one, each with its own ticket."""
    if body.action not in stream_tickets.ACTIONS or camera_id is None:
        return Response(status_code=403)
    key = request.app.state.settings.stream_ticket_secret.get_secret_value().encode()
    if not stream_tickets.verify(key, body.password, camera_id, body.action):
        # A valid ticket for the other direction is a refusal, not a bad credential.
        other = "read" if body.action == "publish" else "publish"
        return Response(status_code=403 if stream_tickets.verify(key, body.password, camera_id, other) else 401)
    if annotated != (body.action == "publish"):
        return Response(status_code=403)
    camera = await session.get(Camera, camera_id)
    return Response(status_code=204 if camera is not None and camera.is_enabled else 403)


def _control_api(body: AuthRequest, secret: str) -> Response:
    """MediaMTX's control API runs commands and returns camera passwords: only the backend may use it."""
    if body.user != API_USER:
        return Response(status_code=403)
    if not hmac.compare_digest(body.password.encode(), secret.encode()):
        return Response(status_code=401)
    return Response(status_code=204 if body.action == "api" else 403)

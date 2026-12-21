import logging
import re
import secrets

from fastapi import APIRouter, Depends, Request, Response
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import authenticate, camera_for
from app.core.problems import ProblemError, Unauthorized
from app.db import get_session

logger = logging.getLogger(__name__)
router = APIRouter()
CAMERA_PATH = re.compile(r"cam_([1-9][0-9]{0,9})(_ai)?")
MAX_CAMERA_ID = 2**31 - 1  # cameras.id is int4


class MediaMtxAuthRequest(BaseModel):
    user: str = ""
    password: str = ""
    token: str = ""
    action: str
    path: str = ""
    protocol: str = ""
    ip: str | None = None


def _is_service(body: MediaMtxAuthRequest, settings) -> bool:
    return secrets.compare_digest(body.user.encode(), settings.mediamtx_user.encode()) & secrets.compare_digest(
        body.password.encode(), settings.mediamtx_secret.get_secret_value().encode()
    )


def _refused(body: MediaMtxAuthRequest, reason: str) -> Unauthorized:
    # %r on every field: a forged path cannot inject a line; never the user, password or token.
    logger.warning(
        "mediamtx auth refused: action=%r path=%r protocol=%r ip=%r reason=%s", body.action, body.path, body.protocol, body.ip, reason
    )
    return Unauthorized()


@router.post("/internal/mediamtx/auth", status_code=204, include_in_schema=False)
async def authorize(body: MediaMtxAuthRequest, request: Request, session: AsyncSession = Depends(get_session)) -> Response:
    """MediaMTX external auth hook: every refusal is a bare 401 so nothing reveals why; only the log says it."""
    settings = request.app.state.settings
    if _is_service(body, settings):
        return Response(status_code=204)
    # a session labelled with the service user is never kicked: only the real service login may carry that name
    if secrets.compare_digest(body.user.encode(), settings.mediamtx_user.encode()):
        raise _refused(body, "service_user")
    if body.action not in ("read", "playback"):
        raise _refused(body, "action")
    if not body.token:
        raise _refused(body, "no_token")
    match = CAMERA_PATH.fullmatch(body.path)
    if not match or int(match.group(1)) > MAX_CAMERA_ID:
        raise _refused(body, "path")
    try:
        current = await authenticate(body.token, request.app, session)
    except ProblemError:
        raise _refused(body, "token") from None
    if current.principal.is_service:
        raise _refused(body, "service_token")
    try:
        camera = await camera_for(int(match.group(1)), current, session)
    except ProblemError:
        raise _refused(body, "camera") from None
    if not camera.is_enabled:
        raise _refused(body, "disabled")
    return Response(status_code=204)

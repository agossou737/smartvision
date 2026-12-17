import re
import secrets

from fastapi import APIRouter, Depends, Request, Response
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import authenticate, camera_for
from app.core.problems import ProblemError, Unauthorized
from app.db import get_session

router = APIRouter()
CAMERA_PATH = re.compile(r"cam_([0-9]{1,18})(_ai)?")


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


@router.post("/internal/mediamtx/auth", status_code=204, include_in_schema=False)
async def authorize(body: MediaMtxAuthRequest, request: Request, session: AsyncSession = Depends(get_session)) -> Response:
    """MediaMTX external auth hook: every refusal is a bare 401 so nothing reveals why."""
    if _is_service(body, request.app.state.settings):
        return Response(status_code=204)
    match = CAMERA_PATH.fullmatch(body.path)
    if body.action not in ("read", "playback") or not body.token or not match:
        raise Unauthorized()
    try:
        current = await authenticate(body.token, request.app, session)
        if current.principal.is_service:
            raise Unauthorized()
        camera = await camera_for(int(match.group(1)), current, session)
    except ProblemError:
        raise Unauthorized() from None
    if not camera.is_enabled:
        raise Unauthorized()
    return Response(status_code=204)

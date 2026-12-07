import ipaddress

from typing import Literal

from fastapi import APIRouter, Depends, Query, Request, Response
from pydantic import BaseModel
from sqlalchemy import delete, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import CurrentUser, accessible_camera_ids, camera_for, current_user, require_roles
from app.core.crypto import encrypt_secret
from app.core.pagination import DEFAULT_LIMIT, MAX_LIMIT, Page, paginate
from app.core.problems import Conflict, Forbidden, ServiceUnavailable, Unprocessable
from app.db import get_session
from app.schemas.common import Id
from app.models import Camera, UserCameraAccess
from app.schemas.cameras import CameraCreate, CameraRead, CameraUpdate, check_source, host_of
from app.services.audit import record
from app.services import stream_tickets
from app.services.mediamtx import ENGINE_USER, MediaServerError, stream_name, sync_camera

router = APIRouter(prefix="/cameras", tags=["cameras"])
CAMERA_WRITERS = ("SUPER_ADMIN", "ADMIN")


def check_file_exists(request: Request, source_type: str, source_url: str) -> None:
    if source_type != "FILE":
        return
    media_dir = request.app.state.settings.media_dir.resolve()
    path = (media_dir / source_url).resolve()
    if not path.is_relative_to(media_dir) or not path.is_file():
        raise Unprocessable(f"video {source_url} not found in the media folder")


def client_ip(request: Request) -> str | None:
    """The peer address for the audit log, or None when it is not an IP (Unix socket, test transport)."""
    host = request.client.host if request.client else None
    try:
        return str(ipaddress.ip_address(host)) if host else None
    except ValueError:
        return None


@router.get("", response_model=Page[CameraRead])
async def list_cameras(
    cursor: str | None = None,
    limit: int = Query(DEFAULT_LIMIT, ge=1, le=MAX_LIMIT),
    user: CurrentUser = Depends(current_user),
    session: AsyncSession = Depends(get_session),
):
    statement = select(Camera)
    allowed = await accessible_camera_ids(session, user)
    if allowed is not None:
        statement = statement.where(Camera.id.in_(allowed))
    items, next_cursor = await paginate(session, statement, [Camera.id], descending=False, cursor=cursor, limit=limit)
    return {"items": items, "next_cursor": next_cursor}


@router.post("", status_code=201, response_model=CameraRead)
async def create_camera(
    body: CameraCreate,
    request: Request,
    user: CurrentUser = Depends(require_roles(*CAMERA_WRITERS)),
    session: AsyncSession = Depends(get_session),
):
    check_file_exists(request, body.source_type, body.source_url)
    fields = body.model_dump(exclude={"source_url"})
    camera = Camera(
        **fields,
        host=host_of(body.source_type, body.source_url),
        source_url_encrypted=encrypt_secret(body.source_url, request.app.state.settings.encryption_key_bytes),
    )
    session.add(camera)
    try:
        await session.flush()
    except IntegrityError as error:
        raise Conflict(f"camera code {body.code} already exists") from error
    if not user.principal.is_super_admin:
        session.add(UserCameraAccess(user_id=user.user.id, camera_id=camera.id))
    record(session, actor=user, action="CAMERA_CREATED", target_type="camera", target_id=camera.id, ip=client_ip(request))
    await session.commit()
    await sync_camera(session, camera, request.app)
    return camera


@router.get("/{camera_id}", response_model=CameraRead)
async def get_camera(camera_id: Id, user: CurrentUser = Depends(current_user), session: AsyncSession = Depends(get_session)):
    return await camera_for(camera_id, user, session)


@router.patch("/{camera_id}", response_model=CameraRead)
async def update_camera(
    camera_id: Id,
    body: CameraUpdate,
    request: Request,
    user: CurrentUser = Depends(current_user),
    session: AsyncSession = Depends(get_session),
):
    camera = await camera_for(camera_id, user, session)
    if not user.has_role(*CAMERA_WRITERS):
        raise Forbidden("insufficient role")
    changes = body.model_dump(exclude_unset=True)
    source_type = changes.get("source_type", camera.source_type)
    if "source_url" in changes or "source_type" in changes:
        if "source_url" not in changes:
            raise Unprocessable("changing source_type needs a new source_url")
        try:
            check_source(source_type, changes["source_url"])
        except ValueError as error:
            raise Unprocessable(str(error)) from error
        check_file_exists(request, source_type, changes["source_url"])
        source_url = changes.pop("source_url")
        camera.host = host_of(source_type, source_url)
        camera.source_url_encrypted = encrypt_secret(source_url, request.app.state.settings.encryption_key_bytes)
    for name, value in changes.items():
        setattr(camera, name, value)
    record(
        session, actor=user, action="CAMERA_UPDATED", target_type="camera", target_id=camera.id, ip=client_ip(request),
        details={"fields": sorted(body.model_fields_set)},
    )
    await session.commit()
    await sync_camera(session, camera, request.app)
    return camera


@router.delete("/{camera_id}", status_code=204)
async def delete_camera(
    camera_id: Id,
    request: Request,
    permanent: bool = False,
    user: CurrentUser = Depends(current_user),
    session: AsyncSession = Depends(get_session),
):
    camera = await camera_for(camera_id, user, session)
    if not user.has_role(*CAMERA_WRITERS) or (permanent and not user.principal.is_super_admin):
        raise Forbidden("insufficient role")
    if permanent:
        await session.execute(delete(Camera).where(Camera.id == camera.id))
    else:
        camera.is_enabled = False
    action = "CAMERA_DELETED" if permanent else "CAMERA_DISABLED"
    record(session, actor=user, action=action, target_type="camera", target_id=camera_id, ip=client_ip(request))
    await session.commit()
    if permanent:
        try:
            await request.app.state.mediamtx.delete_path(stream_name(camera_id))
        except MediaServerError:
            pass  # the path is dropped at the next start: reconcile only recreates paths of existing cameras
    else:
        await sync_camera(session, camera, request.app)
    return Response(status_code=204)


@router.post("/{camera_id}/test")
async def test_camera(
    camera_id: Id, request: Request, user: CurrentUser = Depends(current_user), session: AsyncSession = Depends(get_session)
) -> dict:
    """What MediaMTX actually receives from the source, for the camera form's connection test."""
    camera = await camera_for(camera_id, user, session)
    if not user.has_role(*CAMERA_WRITERS):
        raise Forbidden("insufficient role")
    try:
        state = await request.app.state.mediamtx.path_state(stream_name(camera.id))
    except MediaServerError as error:
        raise ServiceUnavailable("media server unreachable") from error
    if state is None:
        return {"ready": False, "tracks": [], "detail": "camera is disabled" if not camera.is_enabled else "stream not configured"}
    ready = bool(state.get("ready"))
    return {"ready": ready, "tracks": list(state.get("tracks") or []), "detail": None if ready else "no stream received yet"}


class TicketRequest(BaseModel):
    action: Literal["read", "publish"]


@router.post("/{camera_id}/stream-ticket")
async def stream_ticket(
    camera_id: Id,
    body: TicketRequest,
    request: Request,
    user: CurrentUser = Depends(require_roles("AI_ENGINE")),
    session: AsyncSession = Depends(get_session),
) -> dict:
    """RTSP credentials for the engine: it reads cam_N and publishes cam_N_ai with them."""
    camera = await camera_for(camera_id, user, session)
    if not camera.is_enabled:
        raise Conflict("camera is disabled")
    key = request.app.state.settings.stream_ticket_secret.get_secret_value().encode()
    return {"ticket": stream_tickets.issue(key, camera.id, body.action), "expires_in": stream_tickets.LIFETIME}


@router.get("/{camera_id}/snapshot", response_class=Response, responses={200: {"content": {"image/jpeg": {}}}})
async def camera_snapshot(
    camera_id: Id, request: Request, user: CurrentUser = Depends(current_user), session: AsyncSession = Depends(get_session)
) -> Response:
    """A recent frame of the camera, for its thumbnail and the zone editor."""
    camera = await camera_for(camera_id, user, session)
    if not camera.is_enabled:
        raise Conflict("camera is disabled")
    cache = request.app.state.snapshots
    frame = cache.get(camera.id)
    if frame is None:
        settings = request.app.state.settings
        ticket = stream_tickets.issue(settings.stream_ticket_secret.get_secret_value().encode(), camera.id, "read")
        url = f"rtsp://{ENGINE_USER}:{ticket}@{settings.mediamtx_rtsp_address}/{stream_name(camera.id)}"
        frame = await request.app.state.grab_frame(url)
        if frame is None:
            raise ServiceUnavailable("no frame received yet")
        cache.put(camera.id, frame)
    return Response(frame, media_type="image/jpeg", headers={"Cache-Control": "private, max-age=10"})

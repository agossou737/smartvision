import ipaddress

from fastapi import APIRouter, Depends, Query, Request, Response
from sqlalchemy import delete, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import CurrentUser, accessible_camera_ids, camera_for, current_user, require_roles
from app.core.crypto import encrypt_secret
from app.core.pagination import DEFAULT_LIMIT, MAX_LIMIT, Page, paginate
from app.core.problems import Conflict, Forbidden, Unprocessable
from app.db import get_session
from app.schemas.common import Id
from app.models import Camera, UserCameraAccess
from app.schemas.cameras import CameraCreate, CameraRead, CameraUpdate, check_source, host_of
from app.services.audit import record

router = APIRouter(prefix="/cameras", tags=["cameras"])
CAMERA_WRITERS = ("SUPER_ADMIN", "ADMIN")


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
    await session.refresh(camera)
    await request.app.state.mediamtx.sync_camera(camera, request.app.state.settings.encryption_key_bytes)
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
    await session.refresh(camera)
    await request.app.state.mediamtx.sync_camera(camera, request.app.state.settings.encryption_key_bytes)
    if changes.get("is_enabled") is False:
        await request.app.state.mediamtx.kick_readers([camera.id])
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
        # The row is gone; a disabled stand-in makes the sync drop its path.
        camera = Camera(id=camera_id, is_enabled=False)
    else:
        camera.is_enabled = False
    action = "CAMERA_DELETED" if permanent else "CAMERA_DISABLED"
    record(session, actor=user, action=action, target_type="camera", target_id=camera_id, ip=client_ip(request))
    await session.commit()
    await request.app.state.mediamtx.sync_camera(camera, request.app.state.settings.encryption_key_bytes)
    await request.app.state.mediamtx.kick_readers([camera_id])
    return Response(status_code=204)

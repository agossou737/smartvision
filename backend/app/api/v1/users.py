from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import CurrentUser, require_roles
from app.api.v1.cameras import client_ip
from app.core.pagination import DEFAULT_LIMIT, MAX_LIMIT, Page, paginate
from app.core.problems import NotFound, Unprocessable
from app.db import get_session
from app.schemas.common import Id
from app.models import Camera, SystemLog, User, UserCameraAccess
from app.schemas.admin import AuditRead, CameraGrants, UserRead
from app.services.audit import record

router = APIRouter(tags=["users"])
super_admin = require_roles("SUPER_ADMIN")


async def _camera_ids(session: AsyncSession, user_ids: list[int]) -> dict[int, list[int]]:
    rows = await session.execute(
        select(UserCameraAccess.user_id, UserCameraAccess.camera_id)
        .where(UserCameraAccess.user_id.in_(user_ids)).order_by(UserCameraAccess.camera_id)
    )
    grants: dict[int, list[int]] = {user_id: [] for user_id in user_ids}
    for user_id, camera_id in rows:
        grants[user_id].append(camera_id)
    return grants


def _read(user: User, camera_ids: list[int]) -> UserRead:
    return UserRead(
        id=user.id, username=user.username, display_name=user.display_name, role=user.role.code,
        is_active=user.is_active, last_seen_at=user.last_seen_at, camera_ids=camera_ids,
    )


@router.get("/users", response_model=Page[UserRead])
async def list_users(
    cursor: str | None = None,
    limit: int = Query(DEFAULT_LIMIT, ge=1, le=MAX_LIMIT),
    _: CurrentUser = Depends(super_admin),
    session: AsyncSession = Depends(get_session),
):
    users, next_cursor = await paginate(session, select(User), [User.id], descending=False, cursor=cursor, limit=limit)
    grants = await _camera_ids(session, [user.id for user in users])
    return {"items": [_read(user, grants[user.id]) for user in users], "next_cursor": next_cursor}


@router.put("/users/{user_id}/cameras", response_model=UserRead)
async def set_user_cameras(
    user_id: Id, body: CameraGrants, request: Request,
    actor: CurrentUser = Depends(super_admin), session: AsyncSession = Depends(get_session),
):
    user = await session.get(User, user_id)
    if user is None:
        raise NotFound("user not found")
    wanted = set(body.camera_ids)
    existing = set((await session.execute(select(Camera.id).where(Camera.id.in_(wanted)))).scalars())
    if unknown := wanted - existing:
        raise Unprocessable(f"unknown cameras: {sorted(unknown)}")
    granted = set((await session.execute(select(UserCameraAccess.camera_id).where(UserCameraAccess.user_id == user_id))).scalars())
    await session.execute(delete(UserCameraAccess).where(UserCameraAccess.user_id == user_id))
    session.add_all(UserCameraAccess(user_id=user_id, camera_id=camera_id) for camera_id in wanted)
    record(
        session, actor=actor, action="USER_CAMERAS_SET", target_type="user", target_id=user_id, ip=client_ip(request),
        details={"camera_ids": sorted(wanted)},
    )
    await session.commit()
    await request.app.state.mediamtx.kick_readers(granted - wanted)
    return _read(user, sorted(wanted))


@router.get("/audit", response_model=Page[AuditRead])
async def list_audit(
    cursor: str | None = None,
    limit: int = Query(DEFAULT_LIMIT, ge=1, le=MAX_LIMIT),
    _: CurrentUser = Depends(super_admin),
    session: AsyncSession = Depends(get_session),
):
    columns = [SystemLog.occurred_at, SystemLog.id]
    items, next_cursor = await paginate(session, select(SystemLog), columns, descending=True, cursor=cursor, limit=limit)
    return {"items": items, "next_cursor": next_cursor}

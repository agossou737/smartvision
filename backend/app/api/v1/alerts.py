from datetime import UTC, datetime
from typing import Literal

from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import CurrentUser, accessible_camera_ids, require_roles
from app.api.v1.cameras import client_ip
from app.api.v1.history import HISTORY_READERS
from app.core.pagination import DEFAULT_LIMIT, MAX_LIMIT, Page, paginate
from app.core.problems import Conflict, Forbidden, NotFound
from app.db import get_session
from app.schemas.common import Id
from app.models import Alert
from app.schemas.admin import AlertRead
from app.services.audit import record

router = APIRouter(prefix="/alerts", tags=["alerts"])
ALERT_HANDLERS = ("SUPER_ADMIN", "ADMIN", "SUPERVISOR")


@router.get("", response_model=Page[AlertRead])
async def list_alerts(
    status: Literal["NEW", "ACKNOWLEDGED", "RESOLVED"] | None = None,
    camera_id: Id | None = None,
    cursor: str | None = None,
    limit: int = Query(DEFAULT_LIMIT, ge=1, le=MAX_LIMIT),
    user: CurrentUser = Depends(require_roles(*HISTORY_READERS)),
    session: AsyncSession = Depends(get_session),
):
    statement = select(Alert)
    allowed = await accessible_camera_ids(session, user)
    if allowed is not None:
        statement = statement.where(Alert.camera_id.in_(allowed))
    if status is not None:
        statement = statement.where(Alert.status == status)
    if camera_id is not None:
        statement = statement.where(Alert.camera_id == camera_id)
    items, next_cursor = await paginate(session, statement, [Alert.raised_at, Alert.id], descending=True, cursor=cursor, limit=limit)
    return {"items": items, "next_cursor": next_cursor}


async def _transition(alert_id: Id, request: Request, user: CurrentUser, session: AsyncSession, *, to: str, allowed_from: set[str]):
    alert = await session.get(Alert, alert_id, with_for_update=True)
    cameras = await accessible_camera_ids(session, user)
    if alert is None or (cameras is not None and alert.camera_id not in cameras):
        raise NotFound("alert not found")
    if not user.has_role(*ALERT_HANDLERS):
        raise Forbidden("insufficient role")
    if alert.status not in allowed_from:
        raise Conflict(f"alert is {alert.status}")
    now = datetime.now(UTC)
    alert.status = to
    if to == "ACKNOWLEDGED":
        alert.acknowledged_by, alert.acknowledged_at = user.user.id, now
    else:
        alert.resolved_by, alert.resolved_at = user.user.id, now
    record(session, actor=user, action=f"ALERT_{to}", target_type="alert", target_id=alert.id, ip=client_ip(request))
    await session.commit()
    await session.refresh(alert)
    payload = AlertRead.model_validate(alert).model_dump(mode="json")
    await request.app.state.hub.publish(alert.camera_id, {"type": "ALERT_UPDATED", "alert": payload})
    return alert


@router.post("/{alert_id}/acknowledge", response_model=AlertRead)
async def acknowledge(
    alert_id: Id, request: Request,
    user: CurrentUser = Depends(require_roles(*HISTORY_READERS)), session: AsyncSession = Depends(get_session),
):
    return await _transition(alert_id, request, user, session, to="ACKNOWLEDGED", allowed_from={"NEW"})


@router.post("/{alert_id}/resolve", response_model=AlertRead)
async def resolve(
    alert_id: Id, request: Request,
    user: CurrentUser = Depends(require_roles(*HISTORY_READERS)), session: AsyncSession = Depends(get_session),
):
    return await _transition(alert_id, request, user, session, to="RESOLVED", allowed_from={"NEW", "ACKNOWLEDGED"})

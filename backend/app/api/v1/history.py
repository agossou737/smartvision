from datetime import datetime
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import CurrentUser, accessible_camera_ids, require_roles
from app.core.pagination import DEFAULT_LIMIT, MAX_LIMIT, Page, paginate
from app.core.problems import NotFound
from app.db import get_session
from app.schemas.common import Id
from app.models import TrackingPosition, TrackingSession, VehicleEvent
from app.schemas.history import EventRead, PositionRead, SessionRead

router = APIRouter(tags=["history"])
HISTORY_READERS = ("SUPER_ADMIN", "ADMIN", "SUPERVISOR", "OPERATOR")
State = Literal["UNKNOWN", "DRIVING", "STOPPED", "PARKED"]


async def _scoped(statement, model, session: AsyncSession, user: CurrentUser):
    allowed = await accessible_camera_ids(session, user)
    return statement if allowed is None else statement.where(model.camera_id.in_(allowed))


@router.get("/sessions", response_model=Page[SessionRead])
async def list_sessions(
    camera_id: Id | None = None,
    state: State | None = None,
    category: str | None = None,
    since: datetime | None = Query(None, alias="from"),
    until: datetime | None = Query(None, alias="to"),
    open: bool | None = None,
    cursor: str | None = None,
    limit: int = Query(DEFAULT_LIMIT, ge=1, le=MAX_LIMIT),
    user: CurrentUser = Depends(require_roles(*HISTORY_READERS)),
    session: AsyncSession = Depends(get_session),
):
    statement = await _scoped(select(TrackingSession), TrackingSession, session, user)
    if camera_id is not None:
        statement = statement.where(TrackingSession.camera_id == camera_id)
    if state is not None:
        statement = statement.where(TrackingSession.state == state)
    if category is not None:
        statement = statement.where(TrackingSession.category == category)
    if since is not None:
        statement = statement.where(TrackingSession.first_seen_at >= since)
    if until is not None:
        statement = statement.where(TrackingSession.first_seen_at < until)
    if open is not None:
        statement = statement.where(TrackingSession.closed_at.is_(None) if open else TrackingSession.closed_at.is_not(None))
    columns = [TrackingSession.first_seen_at, TrackingSession.id]
    items, next_cursor = await paginate(session, statement, columns, descending=True, cursor=cursor, limit=limit)
    return {"items": items, "next_cursor": next_cursor}


async def _session(session_id: UUID, user: CurrentUser, session: AsyncSession) -> TrackingSession:
    statement = await _scoped(select(TrackingSession).where(TrackingSession.id == session_id), TrackingSession, session, user)
    tracked = (await session.execute(statement)).scalar_one_or_none()
    if tracked is None:
        raise NotFound("session not found")
    return tracked


@router.get("/sessions/{session_id}", response_model=SessionRead)
async def get_session_detail(
    session_id: UUID, user: CurrentUser = Depends(require_roles(*HISTORY_READERS)), session: AsyncSession = Depends(get_session)
):
    return await _session(session_id, user, session)


@router.get("/sessions/{session_id}/positions", response_model=Page[PositionRead])
async def list_positions(
    session_id: UUID,
    cursor: str | None = None,
    limit: int = Query(MAX_LIMIT, ge=1, le=MAX_LIMIT),
    user: CurrentUser = Depends(require_roles(*HISTORY_READERS)),
    session: AsyncSession = Depends(get_session),
):
    await _session(session_id, user, session)
    statement = select(TrackingPosition).where(TrackingPosition.session_id == session_id)
    columns = [TrackingPosition.recorded_at, TrackingPosition.id]
    items, next_cursor = await paginate(session, statement, columns, descending=False, cursor=cursor, limit=limit)
    return {"items": items, "next_cursor": next_cursor}


@router.get("/events", response_model=Page[EventRead])
async def list_events(
    camera_id: Id | None = None,
    event_type: str | None = None,
    session_id: UUID | None = None,
    since: datetime | None = Query(None, alias="from"),
    until: datetime | None = Query(None, alias="to"),
    cursor: str | None = None,
    limit: int = Query(DEFAULT_LIMIT, ge=1, le=MAX_LIMIT),
    user: CurrentUser = Depends(require_roles(*HISTORY_READERS)),
    session: AsyncSession = Depends(get_session),
):
    statement = await _scoped(select(VehicleEvent), VehicleEvent, session, user)
    if camera_id is not None:
        statement = statement.where(VehicleEvent.camera_id == camera_id)
    if event_type is not None:
        statement = statement.where(VehicleEvent.event_type == event_type)
    if session_id is not None:
        statement = statement.where(VehicleEvent.session_id == session_id)
    if since is not None:
        statement = statement.where(VehicleEvent.occurred_at >= since)
    if until is not None:
        statement = statement.where(VehicleEvent.occurred_at < until)
    columns = [VehicleEvent.occurred_at, VehicleEvent.id]
    items, next_cursor = await paginate(session, statement, columns, descending=True, cursor=cursor, limit=limit)
    return {"items": items, "next_cursor": next_cursor}

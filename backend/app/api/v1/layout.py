from datetime import UTC, datetime

from fastapi import APIRouter, Depends, Request, Response
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import CurrentUser, camera_for, current_user
from app.api.v1.cameras import CAMERA_WRITERS, client_ip
from app.core.problems import Forbidden, NotFound, Unprocessable
from app.db import get_session
from app.schemas.common import Id
from app.models import CameraZone, CountingLine, ParkingSpace
from app.schemas.layout import (
    LineCreate, LineRead, LineUpdate, SpaceCreate, SpaceRead, SpaceUpdate, ZoneCreate, ZoneRead, ZoneUpdate,
)
from app.services.audit import record

router = APIRouter(prefix="/cameras/{camera_id}", tags=["layout"])
# Default of ai-engine's ParkingLayout until restricted zones get their own setting.
RESTRICTED_GRACE_SECONDS = 10


async def _camera(camera_id: Id, user: CurrentUser, session: AsyncSession, *, write: bool):
    camera = await camera_for(camera_id, user, session)
    if write and not user.has_role(*CAMERA_WRITERS):
        raise Forbidden("insufficient role")
    return camera


async def _child(session: AsyncSession, model, camera_id: Id, item_id: int):
    item = await session.get(model, item_id)
    if item is None or item.camera_id != camera_id:
        raise NotFound(f"{model.__tablename__.removesuffix('s').replace('_', ' ')} not found")
    return item


async def _list(session: AsyncSession, model, camera_id: Id):
    return list((await session.execute(select(model).where(model.camera_id == camera_id).order_by(model.id))).scalars())


async def _check_zone(session: AsyncSession, camera_id: Id, zone_id: Id | None) -> None:
    if zone_id is None:
        return
    zone = await session.get(CameraZone, zone_id)
    if zone is None or zone.camera_id != camera_id:
        raise Unprocessable(f"zone {zone_id} does not belong to camera {camera_id}")


async def _save(session, request, user, item, action: str):
    session.add(item)
    await session.flush()
    record(session, actor=user, action=action, target_type=item.__tablename__, target_id=item.id, ip=client_ip(request))
    await session.commit()
    await session.refresh(item)
    return item


async def _update(session, request, user, item, changes: dict, action: str):
    for name, value in changes.items():
        setattr(item, name, value)
    return await _save(session, request, user, item, action)


async def _delete(session, request, user, item, action: str) -> Response:
    await session.delete(item)
    record(session, actor=user, action=action, target_type=item.__tablename__, target_id=item.id, ip=client_ip(request))
    await session.commit()
    return Response(status_code=204)


@router.get("/zones", response_model=list[ZoneRead])
async def list_zones(camera_id: Id, user: CurrentUser = Depends(current_user), session: AsyncSession = Depends(get_session)):
    await _camera(camera_id, user, session, write=False)
    return await _list(session, CameraZone, camera_id)


@router.post("/zones", status_code=201, response_model=ZoneRead)
async def create_zone(
    camera_id: Id, body: ZoneCreate, request: Request,
    user: CurrentUser = Depends(current_user), session: AsyncSession = Depends(get_session),
):
    await _camera(camera_id, user, session, write=True)
    return await _save(session, request, user, CameraZone(camera_id=camera_id, **body.model_dump()), "ZONE_CREATED")


@router.patch("/zones/{zone_id}", response_model=ZoneRead)
async def update_zone(
    camera_id: Id, zone_id: Id, body: ZoneUpdate, request: Request,
    user: CurrentUser = Depends(current_user), session: AsyncSession = Depends(get_session),
):
    await _camera(camera_id, user, session, write=True)
    zone = await _child(session, CameraZone, camera_id, zone_id)
    return await _update(session, request, user, zone, body.model_dump(exclude_unset=True), "ZONE_UPDATED")


@router.delete("/zones/{zone_id}", status_code=204)
async def delete_zone(
    camera_id: Id, zone_id: Id, request: Request,
    user: CurrentUser = Depends(current_user), session: AsyncSession = Depends(get_session),
):
    await _camera(camera_id, user, session, write=True)
    return await _delete(session, request, user, await _child(session, CameraZone, camera_id, zone_id), "ZONE_DELETED")


@router.get("/spaces", response_model=list[SpaceRead])
async def list_spaces(camera_id: Id, user: CurrentUser = Depends(current_user), session: AsyncSession = Depends(get_session)):
    await _camera(camera_id, user, session, write=False)
    return await _list(session, ParkingSpace, camera_id)


@router.post("/spaces", status_code=201, response_model=SpaceRead)
async def create_space(
    camera_id: Id, body: SpaceCreate, request: Request,
    user: CurrentUser = Depends(current_user), session: AsyncSession = Depends(get_session),
):
    await _camera(camera_id, user, session, write=True)
    await _check_zone(session, camera_id, body.zone_id)
    return await _save(session, request, user, ParkingSpace(camera_id=camera_id, **body.model_dump()), "SPACE_CREATED")


@router.patch("/spaces/{space_id}", response_model=SpaceRead)
async def update_space(
    camera_id: Id, space_id: Id, body: SpaceUpdate, request: Request,
    user: CurrentUser = Depends(current_user), session: AsyncSession = Depends(get_session),
):
    await _camera(camera_id, user, session, write=True)
    space = await _child(session, ParkingSpace, camera_id, space_id)
    changes = body.model_dump(exclude_unset=True)
    if "zone_id" in changes:
        await _check_zone(session, camera_id, changes["zone_id"])
    if changes.get("status") == "FREE" and space.status == "OCCUPIED":
        raise Unprocessable("an occupied space is released by the AI engine, not by hand")
    if "status" in changes and changes["status"] != space.status:
        changes["status_changed_at"] = datetime.now(UTC)
    return await _update(session, request, user, space, changes, "SPACE_UPDATED")


@router.delete("/spaces/{space_id}", status_code=204)
async def delete_space(
    camera_id: Id, space_id: Id, request: Request,
    user: CurrentUser = Depends(current_user), session: AsyncSession = Depends(get_session),
):
    await _camera(camera_id, user, session, write=True)
    return await _delete(session, request, user, await _child(session, ParkingSpace, camera_id, space_id), "SPACE_DELETED")


@router.get("/lines", response_model=list[LineRead])
async def list_lines(camera_id: Id, user: CurrentUser = Depends(current_user), session: AsyncSession = Depends(get_session)):
    await _camera(camera_id, user, session, write=False)
    return await _list(session, CountingLine, camera_id)


@router.post("/lines", status_code=201, response_model=LineRead)
async def create_line(
    camera_id: Id, body: LineCreate, request: Request,
    user: CurrentUser = Depends(current_user), session: AsyncSession = Depends(get_session),
):
    await _camera(camera_id, user, session, write=True)
    return await _save(session, request, user, CountingLine(camera_id=camera_id, **body.model_dump()), "LINE_CREATED")


@router.patch("/lines/{line_id}", response_model=LineRead)
async def update_line(
    camera_id: Id, line_id: Id, body: LineUpdate, request: Request,
    user: CurrentUser = Depends(current_user), session: AsyncSession = Depends(get_session),
):
    await _camera(camera_id, user, session, write=True)
    line = await _child(session, CountingLine, camera_id, line_id)
    return await _update(session, request, user, line, body.model_dump(exclude_unset=True), "LINE_UPDATED")


@router.delete("/lines/{line_id}", status_code=204)
async def delete_line(
    camera_id: Id, line_id: Id, request: Request,
    user: CurrentUser = Depends(current_user), session: AsyncSession = Depends(get_session),
):
    await _camera(camera_id, user, session, write=True)
    return await _delete(session, request, user, await _child(session, CountingLine, camera_id, line_id), "LINE_DELETED")


@router.get("/layout")
async def export_layout(camera_id: Id, user: CurrentUser = Depends(current_user), session: AsyncSession = Depends(get_session)):
    """The camera's zones and spaces in the JSON shape ai-engine's `--zones` reads."""
    await _camera(camera_id, user, session, write=False)
    zones = [zone for zone in await _list(session, CameraZone, camera_id) if zone.is_active]
    active = {zone.id for zone in zones}
    spaces = [space for space in await _list(session, ParkingSpace, camera_id) if space.zone_id is None or space.zone_id in active]
    return {
        "restricted_grace_seconds": RESTRICTED_GRACE_SECONDS,
        "zones": [{"id": z.id, "name": z.name, "type": z.zone_type, "polygon": z.polygon} for z in zones],
        "spaces": [
            {"id": s.id, "label": s.label, "zone_id": s.zone_id, "polygon": s.polygon, "unavailable": s.status == "UNAVAILABLE"}
            for s in spaces
        ],
    }

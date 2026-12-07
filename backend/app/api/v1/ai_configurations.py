from fastapi import APIRouter, Depends, Request
from sqlalchemy import func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import CurrentUser, camera_for, current_user, require_roles
from app.api.v1.cameras import CAMERA_WRITERS, client_ip
from app.core.problems import Conflict, Forbidden
from app.db import get_session
from app.schemas.common import Id
from app.models import AiConfiguration
from app.schemas.ai_configurations import AiConfigurationRead, AiConfigurationWrite, EffectiveAiConfiguration
from app.services.audit import record

router = APIRouter(tags=["ai-configuration"])


async def _current(session: AsyncSession, camera_id: Id | None) -> AiConfiguration | None:
    camera_filter = AiConfiguration.camera_id.is_(None) if camera_id is None else AiConfiguration.camera_id == camera_id
    return (await session.execute(select(AiConfiguration).where(camera_filter, AiConfiguration.is_current))).scalar_one_or_none()


def _effective(configuration: AiConfiguration | None, source: str) -> EffectiveAiConfiguration:
    if configuration is None:
        return EffectiveAiConfiguration(source="default")
    stored = AiConfigurationWrite.model_validate(configuration, from_attributes=True)
    return EffectiveAiConfiguration(**stored.model_dump(), source=source, version=configuration.version)


async def _new_version(session, request, user, camera_id: Id | None, body: AiConfigurationWrite) -> AiConfiguration:
    camera_filter = AiConfiguration.camera_id.is_(None) if camera_id is None else AiConfiguration.camera_id == camera_id
    last = (await session.execute(select(func.max(AiConfiguration.version)).where(camera_filter))).scalar_one()
    await session.execute(update(AiConfiguration).where(camera_filter, AiConfiguration.is_current).values(is_current=False))
    # Store every field, defaults included, so a later change of default never alters a saved version.
    configuration = AiConfiguration(camera_id=camera_id, version=(last or 0) + 1, is_current=True, created_by=user.user.id, **body.model_dump())
    session.add(configuration)
    try:
        await session.flush()
    except IntegrityError as error:
        raise Conflict("the configuration was changed concurrently, retry") from error
    record(
        session, actor=user, action="AI_CONFIGURATION_CHANGED", target_type="camera" if camera_id else "global",
        target_id=camera_id or "global", ip=client_ip(request), details={"version": configuration.version},
    )
    await session.commit()
    await session.refresh(configuration)
    return configuration


@router.get("/cameras/{camera_id}/ai-configuration", response_model=EffectiveAiConfiguration)
async def camera_configuration(camera_id: Id, user: CurrentUser = Depends(current_user), session: AsyncSession = Depends(get_session)):
    await camera_for(camera_id, user, session)
    if own := await _current(session, camera_id):
        return _effective(own, "camera")
    return _effective(await _current(session, None), "global")


@router.put("/cameras/{camera_id}/ai-configuration", response_model=AiConfigurationRead)
async def change_camera_configuration(
    camera_id: Id, body: AiConfigurationWrite, request: Request,
    user: CurrentUser = Depends(current_user), session: AsyncSession = Depends(get_session),
):
    await camera_for(camera_id, user, session)
    if not user.has_role(*CAMERA_WRITERS):
        raise Forbidden("insufficient role")
    return await _new_version(session, request, user, camera_id, body)


@router.get("/cameras/{camera_id}/ai-configuration/history", response_model=list[AiConfigurationRead])
async def camera_configuration_history(
    camera_id: Id, user: CurrentUser = Depends(current_user), session: AsyncSession = Depends(get_session)
):
    await camera_for(camera_id, user, session)
    statement = select(AiConfiguration).where(AiConfiguration.camera_id == camera_id).order_by(AiConfiguration.version.desc())
    return list((await session.execute(statement)).scalars())


@router.get("/ai-configuration", response_model=EffectiveAiConfiguration)
async def global_configuration(user: CurrentUser = Depends(current_user), session: AsyncSession = Depends(get_session)):
    return _effective(await _current(session, None), "global")


@router.put("/ai-configuration", response_model=AiConfigurationRead)
async def change_global_configuration(
    body: AiConfigurationWrite, request: Request,
    user: CurrentUser = Depends(require_roles("SUPER_ADMIN")), session: AsyncSession = Depends(get_session),
):
    return await _new_version(session, request, user, None, body)

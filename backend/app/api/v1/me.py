from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import CurrentUser, current_user
from app.db import get_session
from app.models import UserCameraAccess

router = APIRouter(tags=["me"])


@router.get("/me")
async def me(user: CurrentUser = Depends(current_user), session: AsyncSession = Depends(get_session)) -> dict:
    camera_ids = await session.execute(
        select(UserCameraAccess.camera_id).where(UserCameraAccess.user_id == user.user.id).order_by(UserCameraAccess.camera_id)
    )
    return {
        "username": user.principal.username,
        "display_name": user.principal.display_name,
        "roles": sorted(user.principal.roles),
        "camera_ids": list(camera_ids.scalars()),
    }

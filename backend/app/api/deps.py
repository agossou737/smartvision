from dataclasses import dataclass
from datetime import UTC, datetime

from fastapi import Depends, Request
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.problems import Forbidden, NotFound, Unauthorized
from app.core.security import Principal
from app.db import get_session
from app.models import Camera, Role, User, UserCameraAccess


@dataclass(frozen=True)
class CurrentUser:
    principal: Principal
    user: User

    def has_role(self, *roles: str) -> bool:
        return bool(self.principal.roles & set(roles))


async def authenticate(token: str, request_app, session: AsyncSession) -> CurrentUser:
    """Verifies the token and creates or refreshes the local mirror of the Keycloak user."""
    principal = await request_app.state.token_verifier.verify(token)
    if principal.main_role is None:
        raise Forbidden("no Smart Vision role in token")
    # The service account sees every camera; a human role next to it would inherit that reach.
    if principal.is_service and principal.roles != {"AI_ENGINE"}:
        raise Forbidden("AI_ENGINE cannot be combined with another role")
    role_id = (await session.execute(select(Role.id).where(Role.code == principal.main_role))).scalar_one()
    values = {
        "keycloak_id": principal.subject, "username": principal.username, "display_name": principal.display_name,
        "role_id": role_id, "last_seen_at": datetime.now(UTC),
    }
    statement = insert(User).values(**values).on_conflict_do_update(index_elements=["keycloak_id"], set_=values)
    user_id = (await session.execute(statement.returning(User.id))).scalar_one()
    await session.commit()
    user = (await session.execute(select(User).where(User.id == user_id))).scalar_one()
    if not user.is_active:
        raise Forbidden("user is disabled")
    return CurrentUser(principal, user)


async def current_user(request: Request, session: AsyncSession = Depends(get_session)) -> CurrentUser:
    scheme, _, token = request.headers.get("Authorization", "").partition(" ")
    if scheme.lower() != "bearer" or not token:
        raise Unauthorized("missing bearer token")
    return await authenticate(token, request.app, session)


def require_roles(*roles: str):
    async def check(user: CurrentUser = Depends(current_user)) -> CurrentUser:
        if not user.has_role(*roles):
            raise Forbidden("insufficient role")
        return user

    return check


async def accessible_camera_ids(session: AsyncSession, user: CurrentUser) -> set[int] | None:
    """Camera ids the user may see; None means every camera."""
    if user.principal.is_super_admin or user.principal.is_service:
        return None
    rows = await session.execute(select(UserCameraAccess.camera_id).where(UserCameraAccess.user_id == user.user.id))
    return set(rows.scalars())


async def camera_for(camera_id: int, user: CurrentUser, session: AsyncSession) -> Camera:
    """The camera if it exists and the user may see it; 404 otherwise, so its existence is not revealed."""
    allowed = await accessible_camera_ids(session, user)
    camera = await session.get(Camera, camera_id) if allowed is None or camera_id in allowed else None
    if camera is None:
        raise NotFound("camera not found")
    return camera

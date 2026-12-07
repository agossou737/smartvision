from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import CurrentUser
from app.models import SystemLog


def record(
    session: AsyncSession,
    *,
    actor: CurrentUser | None,
    action: str,
    target_type: str,
    target_id: object,
    outcome: str = "SUCCESS",
    ip: str | None = None,
    details: dict | None = None,
) -> None:
    """Adds an audit line to the caller's transaction; details must never carry personal data or secrets."""
    actor_type = "SYSTEM" if actor is None else "SERVICE" if actor.principal.is_service else "USER"
    session.add(SystemLog(
        actor_id=actor.user.id if actor else None, actor_type=actor_type, action=action, target_type=target_type,
        target_id=str(target_id), outcome=outcome, ip_address=ip, details=details,
    ))

from datetime import datetime
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, IPvAnyAddress

from app.schemas.common import Id


class AlertRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    camera_id: int
    event_id: int | None
    session_id: UUID | None
    alert_type: str
    severity: str
    description: str | None
    snapshot_path: str | None
    status: str
    raised_at: datetime
    acknowledged_by: int | None
    acknowledged_at: datetime | None
    resolved_by: int | None
    resolved_at: datetime | None


class UserRead(BaseModel):
    id: int
    username: str
    display_name: str
    role: str
    is_active: bool
    last_seen_at: datetime | None
    camera_ids: list[int]


class CameraGrants(BaseModel):
    camera_ids: list[Id] = Field(max_length=10_000)


class AuditRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    occurred_at: datetime
    actor_id: int | None
    actor_type: str
    action: str
    target_type: str | None
    target_id: str | None
    outcome: str
    ip_address: IPvAnyAddress | None
    details: dict | None

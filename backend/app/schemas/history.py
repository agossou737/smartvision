from datetime import datetime
from decimal import Decimal
from uuid import UUID

from pydantic import BaseModel, ConfigDict


class SessionRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    camera_id: int
    display_number: int
    category: str
    state: str
    max_confidence: Decimal | None
    first_seen_at: datetime
    last_seen_at: datetime
    parked_since: datetime | None
    parked_seconds: int
    events_count: int
    closed_at: datetime | None


class PositionRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    recorded_at: datetime
    x: float
    y: float
    speed: float | None
    state: str


class EventRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    camera_id: int
    session_id: UUID | None
    event_type: str
    occurred_at: datetime
    zone_id: int | None
    parking_space_id: int | None
    counting_line_id: int | None
    direction: str | None
    category: str | None
    context: dict | None
    snapshot_path: str | None
    clip_path: str | None

from datetime import datetime
from decimal import Decimal
from uuid import UUID

from sqlalchemy import ForeignKey, func
from sqlalchemy.dialects.postgresql import INET
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base


class TrackingSession(Base):
    __tablename__ = "tracking_sessions"

    id: Mapped[UUID] = mapped_column(primary_key=True)
    camera_id: Mapped[int] = mapped_column(ForeignKey("cameras.id", ondelete="CASCADE"))
    display_number: Mapped[int]
    category: Mapped[str]
    state: Mapped[str]
    max_confidence: Mapped[Decimal | None]
    first_seen_at: Mapped[datetime]
    last_seen_at: Mapped[datetime]
    parked_since: Mapped[datetime | None]
    parked_seconds: Mapped[int] = mapped_column(default=0)
    events_count: Mapped[int] = mapped_column(default=0)
    closed_at: Mapped[datetime | None]


class TrackingPosition(Base):
    __tablename__ = "tracking_positions"

    id: Mapped[int] = mapped_column(primary_key=True)
    recorded_at: Mapped[datetime] = mapped_column(primary_key=True)
    session_id: Mapped[UUID] = mapped_column(ForeignKey("tracking_sessions.id", ondelete="CASCADE"))
    camera_id: Mapped[int]
    x: Mapped[float]
    y: Mapped[float]
    speed: Mapped[float | None]
    state: Mapped[str]


class VehicleEvent(Base):
    __tablename__ = "vehicle_events"

    id: Mapped[int] = mapped_column(primary_key=True)
    occurred_at: Mapped[datetime] = mapped_column(primary_key=True)
    camera_id: Mapped[int] = mapped_column(ForeignKey("cameras.id", ondelete="CASCADE"))
    session_id: Mapped[UUID | None]
    event_type: Mapped[str]
    zone_id: Mapped[int | None]
    parking_space_id: Mapped[int | None]
    counting_line_id: Mapped[int | None]
    direction: Mapped[str | None]
    category: Mapped[str | None]
    context: Mapped[dict | None]
    snapshot_path: Mapped[str | None]
    clip_path: Mapped[str | None]


class Alert(Base):
    __tablename__ = "alerts"

    id: Mapped[int] = mapped_column(primary_key=True)
    camera_id: Mapped[int] = mapped_column(ForeignKey("cameras.id", ondelete="CASCADE"))
    event_id: Mapped[int | None]
    session_id: Mapped[UUID | None]
    alert_type: Mapped[str]
    severity: Mapped[str]
    description: Mapped[str | None]
    snapshot_path: Mapped[str | None]
    status: Mapped[str] = mapped_column(default="NEW")
    raised_at: Mapped[datetime] = mapped_column(server_default=func.now())
    acknowledged_by: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    acknowledged_at: Mapped[datetime | None]
    resolved_by: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    resolved_at: Mapped[datetime | None]


class SystemLog(Base):
    __tablename__ = "system_logs"

    id: Mapped[int] = mapped_column(primary_key=True)
    occurred_at: Mapped[datetime] = mapped_column(server_default=func.now())
    actor_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    actor_type: Mapped[str]
    action: Mapped[str]
    target_type: Mapped[str | None]
    target_id: Mapped[str | None]
    outcome: Mapped[str]
    ip_address: Mapped[str | None] = mapped_column(INET)
    details: Mapped[dict | None]

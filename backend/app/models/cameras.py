from datetime import datetime
from decimal import Decimal
from uuid import UUID

from sqlalchemy import ForeignKey, LargeBinary, func
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base


class Camera(Base):
    __tablename__ = "cameras"

    id: Mapped[int] = mapped_column(primary_key=True)
    code: Mapped[str]
    name: Mapped[str]
    source_type: Mapped[str]
    host: Mapped[str | None]
    source_url_encrypted: Mapped[bytes | None] = mapped_column(LargeBinary)
    location: Mapped[str | None]
    description: Mapped[str | None]
    camera_type: Mapped[str | None]
    width: Mapped[int | None]
    height: Mapped[int | None]
    fps: Mapped[Decimal | None]
    status: Mapped[str] = mapped_column(server_default="OFFLINE")
    status_detail: Mapped[str | None]
    is_enabled: Mapped[bool] = mapped_column(default=True)
    calibration: Mapped[dict | None]
    status_changed_at: Mapped[datetime | None]
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(server_default=func.now(), onupdate=func.now())


class CameraZone(Base):
    __tablename__ = "camera_zones"

    id: Mapped[int] = mapped_column(primary_key=True)
    camera_id: Mapped[int] = mapped_column(ForeignKey("cameras.id", ondelete="CASCADE"))
    name: Mapped[str]
    zone_type: Mapped[str]
    polygon: Mapped[list]
    max_parking_seconds: Mapped[int | None]
    is_active: Mapped[bool] = mapped_column(default=True)


class ParkingSpace(Base):
    __tablename__ = "parking_spaces"

    id: Mapped[int] = mapped_column(primary_key=True)
    camera_id: Mapped[int] = mapped_column(ForeignKey("cameras.id", ondelete="CASCADE"))
    zone_id: Mapped[int | None] = mapped_column(ForeignKey("camera_zones.id", ondelete="SET NULL"))
    label: Mapped[str]
    polygon: Mapped[list]
    status: Mapped[str] = mapped_column(default="FREE")
    occupied_by_session_id: Mapped[UUID | None]
    status_changed_at: Mapped[datetime | None]


class CountingLine(Base):
    __tablename__ = "counting_lines"

    id: Mapped[int] = mapped_column(primary_key=True)
    camera_id: Mapped[int] = mapped_column(ForeignKey("cameras.id", ondelete="CASCADE"))
    name: Mapped[str]
    start_point: Mapped[list]
    end_point: Mapped[list]
    in_direction: Mapped[str]
    is_active: Mapped[bool] = mapped_column(default=True)


class AiConfiguration(Base):
    __tablename__ = "ai_configurations"

    id: Mapped[int] = mapped_column(primary_key=True)
    camera_id: Mapped[int | None] = mapped_column(ForeignKey("cameras.id", ondelete="CASCADE"))
    version: Mapped[int]
    model_name: Mapped[str]
    detection: Mapped[dict]
    behavior: Mapped[dict]
    display: Mapped[dict]
    is_current: Mapped[bool] = mapped_column(default=False)
    created_by: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())

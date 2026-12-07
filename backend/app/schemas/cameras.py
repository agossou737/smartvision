from datetime import datetime
from decimal import Decimal
from typing import Literal
import re
from urllib.parse import urlsplit

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.schemas.common import PartialUpdate

SourceType = Literal["RTSP", "FILE", "WEBCAM"]


class CameraFields(BaseModel):
    name: str | None = Field(None, min_length=1, max_length=120)
    location: str | None = Field(None, max_length=200)
    description: str | None = Field(None, max_length=2000)
    camera_type: str | None = Field(None, max_length=60)
    width: int | None = Field(None, gt=0)
    height: int | None = Field(None, gt=0)
    fps: Decimal | None = Field(None, gt=0, le=240)


class CameraCreate(CameraFields):
    code: str = Field(min_length=1, max_length=40, pattern=r"^[A-Za-z0-9_-]+$")
    name: str = Field(min_length=1, max_length=120)
    source_type: SourceType
    source_url: str = Field(min_length=1, max_length=2000)

    @model_validator(mode="after")
    def _rtsp_scheme(self):
        check_source(self.source_type, self.source_url)
        return self


class CameraUpdate(CameraFields, PartialUpdate):
    nullable = frozenset({"location", "description", "camera_type", "width", "height", "fps"})

    source_type: SourceType | None = None
    source_url: str | None = Field(None, min_length=1, max_length=2000)
    is_enabled: bool | None = None


class CameraRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    code: str
    name: str
    source_type: str
    host: str | None
    location: str | None
    description: str | None
    camera_type: str | None
    width: int | None
    height: int | None
    fps: Decimal | None
    status: str
    status_detail: str | None
    is_enabled: bool
    status_changed_at: datetime | None
    created_at: datetime
    updated_at: datetime


# A file name under the media folder: no absolute path, no "..", no space (MediaMTX splits its command on spaces).
FILE_SOURCE = re.compile(r"^(?!.*(?:^|/)\.\.(?:/|$))[A-Za-z0-9_.-]+(?:/[A-Za-z0-9_.-]+)*\.mp4$")


def check_source(source_type: str, source_url: str) -> None:
    if source_type == "WEBCAM":
        raise ValueError("webcam sources are not supported yet")
    if source_type == "FILE":
        if not FILE_SOURCE.match(source_url):
            raise ValueError("a FILE source is a .mp4 path relative to the media folder")
        return
    parts = urlsplit(source_url)
    if parts.scheme not in ("rtsp", "rtsps") or not parts.hostname:
        raise ValueError("an RTSP camera needs an rtsp:// or rtsps:// URL with a host")
    try:
        parts.port
    except ValueError:
        raise ValueError("invalid port in the RTSP URL") from None


def host_of(source_type: str, source_url: str) -> str | None:
    """Host and port only: what the API may show of a source without its credentials."""
    if source_type != "RTSP":
        return None
    parts = urlsplit(source_url)
    return f"{parts.hostname}:{parts.port}" if parts.port else parts.hostname

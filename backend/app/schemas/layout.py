from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.common import Id, PartialUpdate

# Same rules as ai-engine's layout loader: normalised coordinates, so polygons survive resolution changes.
Coordinate = Annotated[float, Field(ge=0.0, le=1.0)]
Point = tuple[Coordinate, Coordinate]
Polygon = Annotated[list[Point], Field(min_length=3, max_length=200)]
ZoneType = Literal["PARKING", "TRAFFIC", "ENTRY", "EXIT", "RESTRICTED", "LOADING"]
Name = Annotated[str, Field(min_length=1, max_length=120)]


class ZoneCreate(BaseModel):
    name: Name
    zone_type: ZoneType
    polygon: Polygon
    max_parking_seconds: int | None = Field(None, gt=0)
    is_active: bool = True


class ZoneUpdate(PartialUpdate):
    nullable = frozenset({"max_parking_seconds"})

    name: Name | None = None
    zone_type: ZoneType | None = None
    polygon: Polygon | None = None
    max_parking_seconds: int | None = Field(None, gt=0)
    is_active: bool | None = None


class ZoneRead(ZoneCreate):
    model_config = ConfigDict(from_attributes=True)
    id: int
    camera_id: int


class SpaceCreate(BaseModel):
    label: Name
    zone_id: Id | None = None
    polygon: Polygon


class SpaceUpdate(PartialUpdate):
    nullable = frozenset({"zone_id"})

    label: Name | None = None
    zone_id: Id | None = None
    polygon: Polygon | None = None
    # OCCUPIED and its release come from the AI engine; people only close or reopen a space.
    status: Literal["FREE", "UNAVAILABLE"] | None = None


class SpaceRead(SpaceCreate):
    model_config = ConfigDict(from_attributes=True)
    id: int
    camera_id: int
    status: str


class LineCreate(BaseModel):
    name: Name
    start_point: Point
    end_point: Point
    in_direction: Literal["LEFT_TO_RIGHT", "RIGHT_TO_LEFT"]
    is_active: bool = True


class LineUpdate(PartialUpdate):
    name: Name | None = None
    start_point: Point | None = None
    end_point: Point | None = None
    in_direction: Literal["LEFT_TO_RIGHT", "RIGHT_TO_LEFT"] | None = None
    is_active: bool | None = None


class LineRead(LineCreate):
    model_config = ConfigDict(from_attributes=True)
    id: int
    camera_id: int

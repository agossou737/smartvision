from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

# Defaults and bounds mirror ai-engine (UltralyticsDetector, BehaviorConfig, VehicleAnnotator).
VEHICLE_CLASSES = ("car", "motorcycle", "bus", "truck")
ModelName = Literal["yolo11n", "yolo11s", "yolo11m"]


class DetectionSettings(BaseModel):
    model_config = ConfigDict(extra="forbid")

    confidence: float = Field(0.35, gt=0, lt=1)
    image_size: int = Field(640, ge=320, le=1920, multiple_of=32)
    analysis_fps: float = Field(10, gt=0, le=30)
    classes: list[Literal["car", "motorcycle", "bus", "truck"]] = Field(default_factory=lambda: list(VEHICLE_CLASSES), min_length=1)
    min_area_ratio: float = Field(0.0, ge=0, lt=1)

    @field_validator("classes")
    @classmethod
    def _unique(cls, classes: list[str]) -> list[str]:
        return list(dict.fromkeys(classes))


class BehaviorSettings(BaseModel):
    model_config = ConfigDict(extra="forbid")

    lost_tolerance: float = Field(3.0, gt=0, le=60)
    min_observation: float = Field(1.5, gt=0)
    window: float = Field(2.0, gt=0)
    move_speed: float = Field(0.25, gt=0)
    still_speed: float = Field(0.08, gt=0)
    still_radius: float = Field(0.15, gt=0)
    move_confirm: float = Field(1.0, ge=0)
    stop_confirm: float = Field(1.0, ge=0)
    park_time: float = Field(60.0, gt=0)
    park_time_in_zone: float = Field(20.0, gt=0)
    min_quality: float = Field(0.4, gt=0, le=1)
    smoothing: float = Field(0.5, gt=0, le=1)

    @model_validator(mode="after")
    def _still_below_move(self):
        if self.still_speed >= self.move_speed:
            raise ValueError("still_speed must be below move_speed")
        return self


class DisplaySettings(BaseModel):
    model_config = ConfigDict(extra="forbid")

    show_confidence: bool = True
    trace_length: int = Field(30, ge=0, le=300)


class AiConfigurationWrite(BaseModel):
    model_name: ModelName = "yolo11n"
    detection: DetectionSettings = Field(default_factory=DetectionSettings)
    behavior: BehaviorSettings = Field(default_factory=BehaviorSettings)
    display: DisplaySettings = Field(default_factory=DisplaySettings)


class AiConfigurationRead(AiConfigurationWrite):
    model_config = ConfigDict(from_attributes=True)

    id: int
    camera_id: int | None
    version: int
    is_current: bool
    created_at: datetime


class EffectiveAiConfiguration(AiConfigurationWrite):
    source: Literal["camera", "global", "default"]
    version: int | None = None

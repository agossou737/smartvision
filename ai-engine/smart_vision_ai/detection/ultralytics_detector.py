from pathlib import Path

import numpy as np
import supervision as sv
import torch
from ultralytics import YOLO

VEHICLE_CLASSES = ("car", "motorcycle", "bus", "truck")


def resolve_device(device: str) -> str:
    if device != "auto":
        return device
    return "cuda" if torch.cuda.is_available() else "cpu"


class UltralyticsDetector:
    """YOLO11 (or any Ultralytics detection model) behind the `Detector` contract."""

    def __init__(
        self,
        model_path: str | Path,
        *,
        device: str = "auto",
        confidence: float = 0.35,
        classes: tuple[str, ...] = VEHICLE_CLASSES,
        image_size: int = 640,
        min_area_ratio: float = 0.0,
    ) -> None:
        if not 0.0 <= confidence <= 1.0:
            raise ValueError(f"confidence must be between 0 and 1, got {confidence}")
        if not 0.0 <= min_area_ratio < 1.0:
            raise ValueError(f"min_area_ratio must be in [0, 1), got {min_area_ratio}")

        self.device = resolve_device(device)
        self.confidence = confidence
        self.image_size = image_size
        self.min_area_ratio = min_area_ratio
        self._model = YOLO(str(model_path))

        class_ids = {name: class_id for class_id, name in self._model.names.items()}
        unknown = [name for name in classes if name not in class_ids]
        if unknown:
            raise ValueError(f"classes not supported by {Path(model_path).name}: {unknown}")
        self._class_ids = [class_ids[name] for name in classes]

    def detect(self, frame: np.ndarray) -> sv.Detections:
        result = self._model.predict(
            frame,
            conf=self.confidence,
            classes=self._class_ids,
            imgsz=self.image_size,
            device=self.device,
            quantize=16 if self.device.startswith("cuda") else 32,
            verbose=False,
        )[0]
        detections = sv.Detections.from_ultralytics(result)

        if self.min_area_ratio > 0:
            height, width = frame.shape[:2]
            detections = detections[detections.area >= self.min_area_ratio * width * height]

        return detections

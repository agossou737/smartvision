from typing import Protocol

import numpy as np
import supervision as sv


class Detector(Protocol):
    """Contract every detection model implements, so models can be swapped without touching the pipeline.

    `detect` takes a BGR frame and returns pixel-space boxes with `confidence`,
    `class_id` and `data["class_name"]` filled.
    """

    def detect(self, frame: np.ndarray) -> sv.Detections: ...

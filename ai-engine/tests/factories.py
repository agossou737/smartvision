import numpy as np
import supervision as sv


def detections(boxes, confidences=None, class_names=None, tracker_ids=None):
    """Builds pixel-space detections for tests; class names default to "car"."""
    count = len(boxes)
    class_names = class_names or ["car"] * count
    result = sv.Detections(
        xyxy=np.array(boxes, dtype=float).reshape(-1, 4),
        confidence=np.array(confidences or [0.9] * count, dtype=float),
        class_id=np.zeros(count, dtype=int),
        data={"class_name": np.array(class_names)},
    )
    if tracker_ids is not None:
        result.tracker_id = np.array(tracker_ids, dtype=int)
    return result


def box_at(x, y=100, size=40):
    return [x, y, x + size, y + size]

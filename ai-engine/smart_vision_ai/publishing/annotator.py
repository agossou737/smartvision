import numpy as np
import supervision as sv

_BOX = sv.BoxAnnotator(thickness=2)
_LABEL = sv.LabelAnnotator(text_scale=0.45, text_padding=4)


def detection_labels(detections: sv.Detections, *, show_confidence: bool) -> list[str]:
    names = [name.capitalize() for name in detections.data["class_name"]]
    if not show_confidence:
        return names
    return [f"{name} {confidence:.0%}" for name, confidence in zip(names, detections.confidence)]


def annotate(frame: np.ndarray, detections: sv.Detections, *, show_confidence: bool) -> np.ndarray:
    annotated = _BOX.annotate(frame.copy(), detections)
    return _LABEL.annotate(
        annotated, detections, labels=detection_labels(detections, show_confidence=show_confidence)
    )

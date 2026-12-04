import numpy as np
import supervision as sv


def vehicle_label(category: str, display_number: int, confidence: float, *, show_confidence: bool) -> str:
    label = f"{category.capitalize()} #{display_number:03d}"
    return f"{label} {confidence:.0%}" if show_confidence else label


class VehicleAnnotator:
    """Draws boxes, labels and recent trajectories; one instance per camera since trajectories are stateful."""

    def __init__(self, *, trace_length: int = 30) -> None:
        self._box = sv.BoxAnnotator(thickness=2, color_lookup=sv.ColorLookup.TRACK)
        self._label = sv.LabelAnnotator(text_scale=0.45, text_padding=4, color_lookup=sv.ColorLookup.TRACK)
        self._trace = sv.TraceAnnotator(thickness=2, trace_length=trace_length, color_lookup=sv.ColorLookup.TRACK)

    def annotate(self, frame: np.ndarray, tracked: sv.Detections, *, labels: list[str]) -> np.ndarray:
        annotated = self._trace.annotate(frame.copy(), tracked)
        annotated = self._box.annotate(annotated, tracked)
        return self._label.annotate(annotated, tracked, labels=labels)

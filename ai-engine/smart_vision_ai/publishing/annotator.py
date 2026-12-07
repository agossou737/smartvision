import cv2
import numpy as np
import supervision as sv

from smart_vision_ai.behavior.classifier import VehicleState

STATE_COLORS = {
    VehicleState.UNKNOWN: sv.Color.from_hex("#9ca3af"),
    VehicleState.DRIVING: sv.Color.from_hex("#8b5cf6"),
    VehicleState.STOPPED: sv.Color.from_hex("#f97316"),
    VehicleState.PARKED: sv.Color.from_hex("#22c55e"),
}
_STATE_ORDER = list(STATE_COLORS)


def vehicle_label(
    category: str, display_number: int, state: VehicleState, confidence: float, *, show_confidence: bool
) -> str:
    label = f"{category.capitalize()} #{display_number:03d} [{state.capitalize()}]"
    return f"{label} {confidence:.0%}" if show_confidence else label


class VehicleAnnotator:
    """Draws state-coloured boxes, labels and recent trajectories; one instance per camera (trajectories are stateful)."""

    def __init__(self, *, trace_length: int = 30) -> None:
        palette = sv.ColorPalette(list(STATE_COLORS.values()))
        self._box = sv.BoxAnnotator(color=palette, thickness=2)
        self._label = sv.LabelAnnotator(color=palette, text_color=sv.Color.BLACK, text_scale=0.45, text_padding=4)
        self._trace = sv.TraceAnnotator(color=palette, thickness=2, trace_length=trace_length)

    def annotate(
        self, frame: np.ndarray, tracked: sv.Detections, *, labels: list[str], states: list[VehicleState]
    ) -> np.ndarray:
        colors = np.array([_STATE_ORDER.index(state) for state in states], dtype=int)
        annotated = self._trace.annotate(frame.copy(), tracked, custom_color_lookup=colors)
        annotated = self._box.annotate(annotated, tracked, custom_color_lookup=colors)
        return self._label.annotate(annotated, tracked, labels=labels, custom_color_lookup=colors)


SPACE_COLORS = {"FREE": (94, 197, 34), "OCCUPIED": (68, 68, 239), "UNAVAILABLE": (175, 163, 156)}  # BGR
ZONE_COLORS = {"RESTRICTED": (68, 68, 239), "LOADING": (8, 179, 234)}  # other zone types are drawn white


def draw_layout(frame: np.ndarray, parking) -> np.ndarray:
    """Draws zones, spaces coloured by occupancy, and the occupancy counters, on an already annotated frame."""
    height, width = frame.shape[:2]
    for zone in parking.layout.zones:
        color = ZONE_COLORS.get(zone.type, (255, 255, 255))
        cv2.polylines(frame, [zone.pixel_polygon(width, height)], True, color, 1, cv2.LINE_AA)
    for space in parking.layout.spaces:
        polygon = space.pixel_polygon(width, height)
        color = SPACE_COLORS[parking.space_status[space.id]]
        cv2.polylines(frame, [polygon], True, color, 2, cv2.LINE_AA)
        x, y = polygon.min(axis=0)
        cv2.putText(frame, space.label, (int(x) + 3, int(y) + 14), cv2.FONT_HERSHEY_SIMPLEX, 0.4, color, 1, cv2.LINE_AA)
    counters = parking.counters()
    text = f"Libres {counters['free']}/{counters['total'] - counters['unavailable']}  Occupation {counters['occupancy_rate']:.0%}"
    cv2.rectangle(frame, (0, 0), (12 + 9 * len(text), 28), (0, 0, 0), -1)
    cv2.putText(frame, text, (6, 19), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (255, 255, 255), 1, cv2.LINE_AA)
    return frame

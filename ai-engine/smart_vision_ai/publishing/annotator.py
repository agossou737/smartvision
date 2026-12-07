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

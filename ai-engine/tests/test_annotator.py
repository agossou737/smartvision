import numpy as np

from smart_vision_ai.behavior.classifier import VehicleState
from smart_vision_ai.publishing.annotator import STATE_COLORS, VehicleAnnotator, vehicle_label
from tests.factories import detections


def test_label_shows_category_number_state_and_confidence():
    assert vehicle_label("car", 12, VehicleState.PARKED, 0.873, show_confidence=True) == "Car #012 [Parked] 87%"


def test_label_hides_confidence_when_not_detailed():
    assert vehicle_label("motorcycle", 3, VehicleState.DRIVING, 0.9, show_confidence=False) == "Motorcycle #003 [Driving]"


def test_label_keeps_large_numbers_readable():
    assert vehicle_label("bus", 1234, VehicleState.UNKNOWN, 0.5, show_confidence=False) == "Bus #1234 [Unknown]"


def test_box_color_follows_the_state():
    frame = np.zeros((120, 160, 3), dtype=np.uint8)
    tracked = detections([[10, 10, 100, 80]], tracker_ids=[1])

    annotated = VehicleAnnotator().annotate(frame, tracked, labels=[""], states=[VehicleState.PARKED])

    left_edge = annotated[50, 10]
    assert tuple(int(v) for v in left_edge) == STATE_COLORS[VehicleState.PARKED].as_bgr()


def test_annotate_draws_on_a_copy():
    frame = np.zeros((120, 160, 3), dtype=np.uint8)
    tracked = detections([[10, 10, 100, 80]], tracker_ids=[1])

    annotated = VehicleAnnotator().annotate(frame, tracked, labels=["Car #001"], states=[VehicleState.DRIVING])

    assert frame.sum() == 0
    assert annotated.sum() > 0

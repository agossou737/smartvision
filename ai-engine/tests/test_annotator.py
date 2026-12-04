import numpy as np
import supervision as sv

from smart_vision_ai.publishing.annotator import annotate, detection_labels


def bus_detections():
    return sv.Detections(
        xyxy=np.array([[10.0, 10.0, 100.0, 80.0]]),
        confidence=np.array([0.943]),
        class_id=np.array([5]),
        data={"class_name": np.array(["bus"])},
    )


def test_labels_show_category_and_confidence():
    assert detection_labels(bus_detections(), show_confidence=True) == ["Bus 94%"]


def test_labels_hide_confidence_when_not_detailed():
    assert detection_labels(bus_detections(), show_confidence=False) == ["Bus"]


def test_annotate_draws_on_a_copy():
    frame = np.zeros((120, 160, 3), dtype=np.uint8)

    annotated = annotate(frame, bus_detections(), show_confidence=True)

    assert frame.sum() == 0
    assert annotated.sum() > 0

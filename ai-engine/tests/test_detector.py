import pytest

from smart_vision_ai.detection.ultralytics_detector import UltralyticsDetector
from tests.conftest import MODEL_PATH


@pytest.fixture(scope="module")
def frame(bus_frame):
    return bus_frame


@pytest.fixture(scope="module")
def detector():
    return UltralyticsDetector(MODEL_PATH, device="cpu")


def test_detects_the_bus(detector, frame):
    detections = detector.detect(frame)

    assert "bus" in detections.data["class_name"]
    bus = detections[detections.data["class_name"] == "bus"]
    assert bus.confidence.max() >= 0.5


def test_keeps_only_vehicle_classes(detector, frame):
    detections = detector.detect(frame)

    assert set(detections.data["class_name"]) <= {"car", "motorcycle", "bus", "truck"}


def test_boxes_are_inside_the_frame(detector, frame):
    detections = detector.detect(frame)
    height, width = frame.shape[:2]

    assert len(detections) > 0
    assert (detections.xyxy[:, [0, 2]] >= 0).all() and (detections.xyxy[:, [0, 2]] <= width).all()
    assert (detections.xyxy[:, [1, 3]] >= 0).all() and (detections.xyxy[:, [1, 3]] <= height).all()


def test_confidence_threshold_filters_detections(frame):
    strict = UltralyticsDetector(MODEL_PATH, device="cpu", confidence=0.99)

    assert len(strict.detect(frame)) == 0


def test_min_area_filters_small_boxes(frame):
    huge_minimum = UltralyticsDetector(MODEL_PATH, device="cpu", min_area_ratio=0.9)

    assert len(huge_minimum.detect(frame)) == 0


def test_unknown_class_name_is_rejected():
    with pytest.raises(ValueError, match="spaceship"):
        UltralyticsDetector(MODEL_PATH, device="cpu", classes=("car", "spaceship"))

import cv2

from smart_vision_ai.detection.ultralytics_detector import UltralyticsDetector
from smart_vision_ai.process_video import process_video
from tests.conftest import MODEL_PATH


def test_writes_an_annotated_video_and_a_summary(bus_video, tmp_path):
    output = tmp_path / "annotated.mp4"
    detector = UltralyticsDetector(MODEL_PATH, device="cpu")

    summary = process_video(bus_video, output, detector, analysis_fps=10)

    capture = cv2.VideoCapture(str(output))
    assert int(capture.get(cv2.CAP_PROP_FRAME_COUNT)) == 10
    assert capture.get(cv2.CAP_PROP_FPS) == 10
    capture.release()
    assert summary.frames_analyzed == 10
    assert summary.vehicles_by_class == {"bus": 1}
    assert summary.sessions[0].state == "UNKNOWN"  # one second is too short to classify
    assert summary.state_changes == {}
    assert summary.median_inference_ms > 0

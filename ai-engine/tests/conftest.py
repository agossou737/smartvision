from pathlib import Path

import cv2
import pytest
import ultralytics

BUS_IMAGE = Path(ultralytics.__file__).parent / "assets" / "bus.jpg"
MODEL_PATH = Path(__file__).parents[1] / "models" / "yolo11n.pt"


@pytest.fixture(scope="session")
def bus_frame():
    image = cv2.imread(str(BUS_IMAGE))
    assert image is not None, f"cannot read {BUS_IMAGE}"
    return image


@pytest.fixture(scope="session")
def bus_video(tmp_path_factory, bus_frame):
    """One second of the bus image at 30 FPS, so video tests run on real vehicle pixels."""
    path = tmp_path_factory.mktemp("videos") / "bus_30fps.mp4"
    frame = cv2.resize(bus_frame, (640, 852))
    writer = cv2.VideoWriter(str(path), cv2.VideoWriter_fourcc(*"mp4v"), 30, (640, 852))
    for _ in range(30):
        writer.write(frame)
    writer.release()
    return path

import cv2

from smart_vision_ai.parking.snapshot import snapshot


def test_writes_the_first_frame_with_a_normalised_grid(bus_video, tmp_path):
    output = tmp_path / "snapshot.jpg"

    snapshot(bus_video, output)

    image = cv2.imread(str(output))
    assert image.shape[:2] == (852, 640)
    original = cv2.VideoCapture(str(bus_video)).read()[1]
    assert (image != original).any()  # the grid is drawn

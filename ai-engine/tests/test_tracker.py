from smart_vision_ai.tracking.tracker import VehicleTracker
from tests.factories import box_at, detections


def run(tracker, frames, fps=10):
    """Feeds one detections batch per frame at `fps` and returns the tracker ids seen on each frame."""
    return [list(tracker.update(batch, timestamp=i / fps).tracker_id) for i, batch in enumerate(frames)]


def test_a_moving_vehicle_keeps_its_id():
    ids = run(VehicleTracker(), [detections([box_at(100 + 5 * i)]) for i in range(20)])

    confirmed = [frame for frame in ids if frame]
    assert len(confirmed) >= 18
    assert len({frame[0] for frame in confirmed}) == 1


def test_two_vehicles_get_distinct_ids():
    ids = run(VehicleTracker(), [detections([box_at(100 + 5 * i), box_at(400 - 5 * i, y=300)]) for i in range(10)])

    assert len(set(ids[-1])) == 2


def test_unconfirmed_tracks_are_not_returned():
    tracker = VehicleTracker(min_consecutive_frames=3)

    first = tracker.update(detections([box_at(100)]), timestamp=0.0)

    assert len(first) == 0


def test_a_short_occlusion_keeps_the_id():
    frames = [detections([box_at(100 + 5 * i)]) for i in range(10)]
    frames += [detections([])] * 10  # one second without detection at 10 FPS
    frames += [detections([box_at(200 + 5 * i)]) for i in range(5)]

    ids = run(VehicleTracker(lost_tolerance=3.0), frames)

    assert ids[-1] == ids[9]


def test_a_long_disappearance_gives_a_new_id():
    frames = [detections([box_at(100)]) for _ in range(10)]
    frames += [detections([])] * 50  # five seconds without detection
    frames += [detections([box_at(100)]) for _ in range(5)]

    ids = run(VehicleTracker(lost_tolerance=3.0), frames)

    assert ids[-1] and ids[-1] != ids[9]


def test_low_confidence_detections_extend_an_existing_track():
    frames = [detections([box_at(100 + 5 * i)], confidences=[0.9]) for i in range(10)]
    frames += [detections([box_at(150 + 5 * i)], confidences=[0.15]) for i in range(5)]

    ids = run(VehicleTracker(confidence=0.5), frames)

    assert ids[-1] == ids[9]


def test_low_confidence_detections_do_not_start_tracks():
    ids = run(VehicleTracker(confidence=0.5), [detections([box_at(100)], confidences=[0.2]) for _ in range(10)])

    assert all(not frame for frame in ids)

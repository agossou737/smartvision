import random

import pytest

from smart_vision_ai.behavior.classifier import BehaviorClassifier, BehaviorConfig, VehicleState
from smart_vision_ai.tracking.sessions import TrackSession

FPS = 10


def simulate(segments, *, box_height=40.0, in_parking_zone=False, config=None, start=(100.0, 100.0), jitter=0.0):
    """Drives one session through (seconds, speed_in_box_heights_per_second) segments; returns (time, state) pairs."""
    random.seed(7)
    classifier = BehaviorClassifier(config or BehaviorConfig(analysis_fps=FPS))
    session = TrackSession(tracker_id=1, display_number=1, first_seen=0.0, last_seen=0.0)
    x, y = start
    t = 0.0
    timeline = []
    for seconds, speed in segments:
        for _ in range(round(seconds * FPS)):
            noise_x = random.uniform(-jitter, jitter) * box_height
            noise_y = random.uniform(-jitter, jitter) * box_height
            session.observe(timestamp=t, class_name="car", confidence=0.9, anchor=(x + noise_x, y + noise_y))
            classifier.update(session, box_height=box_height, in_parking_zone=in_parking_zone)
            timeline.append((round(t, 1), session.state))
            x += speed * box_height / FPS
            t += 1 / FPS
    return timeline


def states(timeline):
    seen = []
    for _, state in timeline:
        if not seen or seen[-1] != state:
            seen.append(state)
    return seen


def first_time(timeline, state):
    return next(t for t, s in timeline if s == state)


def test_a_vehicle_still_from_the_start_becomes_parked_after_the_park_time():
    timeline = simulate([(70, 0.0)])

    assert states(timeline) == [VehicleState.UNKNOWN, VehicleState.PARKED]
    assert first_time(timeline, VehicleState.PARKED) == pytest.approx(60, abs=2.5)


def test_a_moving_vehicle_is_driving():
    timeline = simulate([(10, 1.0)])

    assert states(timeline) == [VehicleState.UNKNOWN, VehicleState.DRIVING]
    assert first_time(timeline, VehicleState.DRIVING) <= 2.5


def test_a_vehicle_stopped_at_a_red_light_is_stopped_not_parked():
    timeline = simulate([(5, 1.0), (30, 0.0), (5, 1.0)])

    assert states(timeline) == [
        VehicleState.UNKNOWN,
        VehicleState.DRIVING,
        VehicleState.STOPPED,
        VehicleState.DRIVING,
    ]


def test_a_long_stop_turns_into_parking():
    timeline = simulate([(5, 1.0), (70, 0.0)])

    assert states(timeline) == [VehicleState.UNKNOWN, VehicleState.DRIVING, VehicleState.STOPPED, VehicleState.PARKED]


def test_parking_is_confirmed_sooner_inside_a_parking_zone():
    timeline = simulate([(5, 1.0), (30, 0.0)], in_parking_zone=True)

    assert states(timeline)[-1] == VehicleState.PARKED
    assert first_time(timeline, VehicleState.PARKED) == pytest.approx(5 + 20, abs=2.5)


def test_a_parked_vehicle_that_drives_off_is_driving():
    timeline = simulate([(70, 0.0), (5, 1.0)])

    assert states(timeline) == [VehicleState.UNKNOWN, VehicleState.PARKED, VehicleState.DRIVING]


def test_box_jitter_does_not_make_a_parked_vehicle_drive():
    timeline = simulate([(90, 0.0)], jitter=0.05)

    assert VehicleState.DRIVING not in states(timeline)
    assert states(timeline)[-1] == VehicleState.PARKED


def test_speed_is_relative_to_the_vehicle_size():
    far_small = simulate([(10, 1.0)], box_height=10.0)
    near_big = simulate([(10, 0.1)], box_height=100.0)

    assert states(far_small)[-1] == VehicleState.DRIVING
    assert VehicleState.DRIVING not in states(near_big)


def test_a_slow_drift_never_counts_as_parked():
    timeline = simulate([(90, 0.15)])

    assert VehicleState.PARKED not in states(timeline)


def test_sparse_detections_make_a_moving_vehicle_unknown():
    classifier = BehaviorClassifier(BehaviorConfig(analysis_fps=FPS))
    session = TrackSession(tracker_id=1, display_number=1, first_seen=0.0, last_seen=0.0)
    for i in range(50):
        session.observe(timestamp=i / FPS, class_name="car", confidence=0.9, anchor=(100 + 4.0 * i, 100.0))
        classifier.update(session, box_height=40.0)
    assert session.state == VehicleState.DRIVING

    for i in range(50, 80, 5):  # one detection every half second
        session.observe(timestamp=i / FPS, class_name="car", confidence=0.9, anchor=(100 + 4.0 * i, 100.0))
        classifier.update(session, box_height=40.0)

    assert session.state == VehicleState.UNKNOWN


def test_update_reports_state_changes_only():
    classifier = BehaviorClassifier(BehaviorConfig(analysis_fps=FPS))
    session = TrackSession(tracker_id=1, display_number=1, first_seen=0.0, last_seen=0.0)
    changes = []
    for i in range(50):
        session.observe(timestamp=i / FPS, class_name="car", confidence=0.9, anchor=(100 + 4.0 * i, 100.0))
        change = classifier.update(session, box_height=40.0)
        if change:
            changes.append(change)

    assert [(c.previous, c.current) for c in changes] == [(VehicleState.UNKNOWN, VehicleState.DRIVING)]
    assert changes[0].session is session


def test_speed_is_published_on_the_session():
    simulate_session = TrackSession(tracker_id=1, display_number=1, first_seen=0.0, last_seen=0.0)
    classifier = BehaviorClassifier(BehaviorConfig(analysis_fps=FPS))
    for i in range(40):
        simulate_session.observe(timestamp=i / FPS, class_name="car", confidence=0.9, anchor=(100 + 8.0 * i, 100.0))
        classifier.update(simulate_session, box_height=40.0)

    assert simulate_session.speed == pytest.approx(2.0, rel=0.1)


def test_forget_drops_closed_sessions():
    classifier = BehaviorClassifier(BehaviorConfig(analysis_fps=FPS))
    session = TrackSession(tracker_id=1, display_number=1, first_seen=0.0, last_seen=0.0)
    session.observe(timestamp=0.0, class_name="car", confidence=0.9, anchor=(1.0, 1.0))
    classifier.update(session, box_height=40.0)

    classifier.retain([])

    assert classifier.tracked_count == 0


def test_config_rejects_inconsistent_thresholds():
    with pytest.raises(ValueError, match="still_speed"):
        BehaviorConfig(analysis_fps=FPS, still_speed=0.5, move_speed=0.25)


def drive_along_camera_axis(height_growth_per_second, seconds=10, jitter=0.0, drift=0.02):
    """A vehicle whose box only grows or shrinks (moving towards or away from the camera), anchor almost fixed."""
    random.seed(3)
    classifier = BehaviorClassifier(BehaviorConfig(analysis_fps=FPS))
    session = TrackSession(tracker_id=1, display_number=1, first_seen=0.0, last_seen=0.0)
    height = 60.0
    for i in range(seconds * FPS):
        noisy = height * (1 + random.uniform(-jitter, jitter))
        session.observe(timestamp=i / FPS, class_name="car", confidence=0.9, anchor=(300.0, 200.0 - drift * i))
        classifier.update(session, box_height=noisy)
        height *= (1 + height_growth_per_second) ** (1 / FPS)
    return session


def test_a_vehicle_driving_away_from_the_camera_is_driving():
    assert drive_along_camera_axis(-0.3).state == VehicleState.DRIVING


def test_box_height_jitter_does_not_make_a_still_vehicle_drive():
    assert drive_along_camera_axis(0.0, seconds=80, jitter=0.05, drift=0.0).state == VehicleState.PARKED

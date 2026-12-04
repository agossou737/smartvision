import pytest

from smart_vision_ai.tracking.sessions import SessionRegistry
from tests.factories import box_at, detections


def test_new_tracks_get_increasing_display_numbers():
    registry = SessionRegistry(lost_tolerance=3.0)

    sessions = registry.update(detections([box_at(100), box_at(300)], tracker_ids=[7, 9]), timestamp=0.0)

    assert [session.display_number for session in sessions] == [1, 2]
    assert sessions[0].id != sessions[1].id


def test_the_same_tracker_id_maps_to_the_same_session():
    registry = SessionRegistry(lost_tolerance=3.0)

    first = registry.update(detections([box_at(100)], tracker_ids=[7]), timestamp=0.0)[0]
    second = registry.update(detections([box_at(110)], tracker_ids=[7]), timestamp=0.1)[0]

    assert second is first
    assert second.duration == pytest.approx(0.1)


def test_category_is_the_confidence_weighted_majority():
    registry = SessionRegistry(lost_tolerance=3.0)
    votes = [("bus", 0.6), ("truck", 0.8), ("truck", 0.7), ("bus", 0.5)]

    for i, (name, confidence) in enumerate(votes):
        session = registry.update(
            detections([box_at(100)], confidences=[confidence], class_names=[name], tracker_ids=[3]), timestamp=i / 10
        )[0]

    assert session.category == "truck"


def test_positions_record_the_bottom_center_of_the_box():
    registry = SessionRegistry(lost_tolerance=3.0)

    session = registry.update(detections([[10, 20, 50, 80]], tracker_ids=[1]), timestamp=0.5)[0]

    assert session.positions[-1] == (0.5, 30.0, 80.0)


def test_sessions_lost_longer_than_the_tolerance_are_closed():
    registry = SessionRegistry(lost_tolerance=3.0)
    lost = registry.update(detections([box_at(100)], tracker_ids=[1]), timestamp=0.0)[0]

    registry.update(detections([box_at(300)], tracker_ids=[2]), timestamp=2.9)
    assert lost in registry.active
    registry.update(detections([box_at(300)], tracker_ids=[2]), timestamp=3.1)

    assert lost not in registry.active
    assert lost in registry.closed
    assert lost.closed_at == pytest.approx(3.1)


def test_a_recycled_tracker_id_after_closing_starts_a_new_session():
    registry = SessionRegistry(lost_tolerance=1.0)
    first = registry.update(detections([box_at(100)], tracker_ids=[1]), timestamp=0.0)[0]
    registry.update(detections([]), timestamp=2.0)

    second = registry.update(detections([box_at(100)], tracker_ids=[1]), timestamp=2.1)[0]

    assert second is not first
    assert second.display_number == 2


def test_close_all_ends_every_active_session():
    registry = SessionRegistry(lost_tolerance=3.0)
    registry.update(detections([box_at(100), box_at(300)], tracker_ids=[1, 2]), timestamp=0.0)

    registry.close_all(timestamp=1.0)

    assert not registry.active
    assert len(registry.closed) == 2

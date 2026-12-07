from smart_vision_ai.behavior.classifier import VehicleState
from smart_vision_ai.parking.layout import ParkingLayout, ParkingSpace, Zone
from smart_vision_ai.parking.occupancy import ParkingAnalyzer
from smart_vision_ai.tracking.sessions import TrackSession

WIDTH, HEIGHT = 1000, 1000


def square(x0, y0, x1, y1):
    return ((x0, y0), (x1, y0), (x1, y1), (x0, y1))


LAYOUT = ParkingLayout(
    zones=(
        Zone(id=1, name="Parking", type="PARKING", polygon=square(0.0, 0.0, 0.5, 0.5)),
        Zone(id=2, name="Fire lane", type="RESTRICTED", polygon=square(0.6, 0.6, 0.9, 0.9)),
    ),
    spaces=(
        ParkingSpace(id=10, label="A01", zone_id=1, polygon=square(0.0, 0.0, 0.2, 0.2)),
        ParkingSpace(id=11, label="A02", zone_id=1, polygon=square(0.2, 0.0, 0.4, 0.2)),
        ParkingSpace(id=12, label="A03", zone_id=1, polygon=square(0.0, 0.3, 0.2, 0.5), unavailable=True),
    ),
    restricted_grace_seconds=10,
)


def vehicle(number, x, y, state, t=0.0):
    session = TrackSession(tracker_id=number, display_number=number, first_seen=0.0, last_seen=t)
    session.observe(timestamp=t, class_name="car", confidence=0.9, anchor=(x, y))
    session.state = state
    return session


def event_types(events):
    return [(event["type"], event.get("parking_space_id") or event.get("zone_id")) for event in events]


def test_a_parked_vehicle_occupies_the_space_under_its_anchor():
    analyzer = ParkingAnalyzer(LAYOUT, WIDTH, HEIGHT)

    events = analyzer.update([vehicle(1, 100, 100, VehicleState.PARKED)], timestamp=0.0)

    assert analyzer.space_status == {10: "OCCUPIED", 11: "FREE", 12: "UNAVAILABLE"}
    assert event_types(events) == [("PARKING_OCCUPIED", 10)]
    assert events[0]["display_number"] == 1


def test_a_driving_vehicle_crossing_a_space_does_not_occupy_it():
    analyzer = ParkingAnalyzer(LAYOUT, WIDTH, HEIGHT)

    analyzer.update([vehicle(1, 100, 100, VehicleState.DRIVING)], timestamp=0.0)

    assert analyzer.space_status[10] == "FREE"


def test_a_stopped_vehicle_occupies_a_space():
    analyzer = ParkingAnalyzer(LAYOUT, WIDTH, HEIGHT)

    analyzer.update([vehicle(1, 300, 100, VehicleState.STOPPED)], timestamp=0.0)

    assert analyzer.space_status[11] == "OCCUPIED"


def test_the_space_is_freed_when_its_vehicle_leaves():
    analyzer = ParkingAnalyzer(LAYOUT, WIDTH, HEIGHT)
    analyzer.update([vehicle(1, 100, 100, VehicleState.PARKED)], timestamp=0.0)

    events = analyzer.update([], timestamp=5.0)

    assert analyzer.space_status[10] == "FREE"
    assert event_types(events) == [("PARKING_FREED", 10)]


def test_an_unavailable_space_stays_unavailable_and_is_excluded_from_the_rate():
    analyzer = ParkingAnalyzer(LAYOUT, WIDTH, HEIGHT)

    analyzer.update([vehicle(1, 100, 400, VehicleState.PARKED), vehicle(2, 100, 100, VehicleState.PARKED)], timestamp=0.0)

    assert analyzer.space_status[12] == "UNAVAILABLE"
    assert analyzer.counters() == {"total": 3, "occupied": 1, "free": 1, "unavailable": 1, "occupancy_rate": 0.5}


def test_unchanged_occupancy_emits_no_event():
    analyzer = ParkingAnalyzer(LAYOUT, WIDTH, HEIGHT)
    parked = vehicle(1, 100, 100, VehicleState.PARKED)
    analyzer.update([parked], timestamp=0.0)

    assert analyzer.update([parked], timestamp=1.0) == []


def test_in_parking_zone_uses_the_vehicle_anchor():
    analyzer = ParkingAnalyzer(LAYOUT, WIDTH, HEIGHT)

    assert analyzer.in_parking_zone(vehicle(1, 450, 450, VehicleState.UNKNOWN))
    assert not analyzer.in_parking_zone(vehicle(2, 700, 700, VehicleState.UNKNOWN))


def test_stopping_in_a_restricted_zone_is_a_violation_after_the_grace_period():
    analyzer = ParkingAnalyzer(LAYOUT, WIDTH, HEIGHT)
    offender = vehicle(1, 700, 700, VehicleState.STOPPED)

    early = analyzer.update([offender], timestamp=0.0) + analyzer.update([offender], timestamp=9.0)
    late = analyzer.update([offender], timestamp=10.5)
    again = analyzer.update([offender], timestamp=20.0)

    assert early == []
    assert event_types(late) == [("RESTRICTED_ZONE_VIOLATION", 2)]
    assert again == []


def test_driving_through_a_restricted_zone_is_not_a_violation():
    analyzer = ParkingAnalyzer(LAYOUT, WIDTH, HEIGHT)
    passing = vehicle(1, 700, 700, VehicleState.DRIVING)

    events = analyzer.update([passing], timestamp=0.0) + analyzer.update([passing], timestamp=30.0)

    assert events == []


def test_parking_in_the_zone_but_outside_any_space_is_reported_once():
    analyzer = ParkingAnalyzer(LAYOUT, WIDTH, HEIGHT)
    outside = vehicle(1, 450, 250, VehicleState.PARKED)

    first = analyzer.update([outside], timestamp=0.0)
    second = analyzer.update([outside], timestamp=1.0)

    assert event_types(first) == [("PARKED_OUTSIDE_SPACE", 1)]
    assert second == []


def test_the_grace_period_restarts_when_the_vehicle_leaves_the_restricted_zone():
    analyzer = ParkingAnalyzer(LAYOUT, WIDTH, HEIGHT)
    offender = vehicle(1, 700, 700, VehicleState.STOPPED)
    analyzer.update([offender], timestamp=0.0)
    offender.observe(timestamp=5.0, class_name="car", confidence=0.9, anchor=(950, 950))
    analyzer.update([offender], timestamp=5.0)
    offender.observe(timestamp=12.0, class_name="car", confidence=0.9, anchor=(700, 700))

    assert analyzer.update([offender], timestamp=12.0) == []

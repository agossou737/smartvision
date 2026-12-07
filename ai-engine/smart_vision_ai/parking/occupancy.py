import cv2
import numpy as np

from smart_vision_ai.parking.layout import ParkingLayout
from smart_vision_ai.tracking.sessions import TrackSession

STANDING = ("PARKED", "STOPPED")


class ParkingAnalyzer:
    """Per-camera zone membership, space occupancy and parking violations, from each vehicle's ground anchor.

    Give `update` every session still alive (seen or briefly hidden), so a parked car hidden by
    passing traffic keeps its space.
    """

    def __init__(self, layout: ParkingLayout, width: int, height: int) -> None:
        self.layout = layout
        self._zones = [(zone, zone.pixel_polygon(width, height).astype(np.float32)) for zone in layout.zones]
        self._spaces = [(space, space.pixel_polygon(width, height).astype(np.float32)) for space in layout.spaces]
        self.space_status = {space.id: "UNAVAILABLE" if space.unavailable else "FREE" for space in layout.spaces}
        self._standing_since: dict[tuple[object, int], float] = {}
        self._reported: set[tuple[str, object, int]] = set()

    def zones_of(self, session: TrackSession) -> list:
        anchor = _anchor(session)
        return [zone for zone, polygon in self._zones if _inside(polygon, anchor)]

    def in_parking_zone(self, session: TrackSession) -> bool:
        return any(zone.type == "PARKING" for zone in self.zones_of(session))

    def update(self, sessions: list[TrackSession], *, timestamp: float) -> list[dict]:
        """Recomputes occupancy and violations; returns the events of this frame."""
        events = self._update_spaces(sessions, timestamp)
        standing_since, self._standing_since = self._standing_since, {}
        for session in sessions:
            events += self._check_violations(session, timestamp, standing_since)
        return events

    def counters(self) -> dict:
        statuses = list(self.space_status.values())
        occupied = statuses.count("OCCUPIED")
        unavailable = statuses.count("UNAVAILABLE")
        usable = len(statuses) - unavailable
        return {
            "total": len(statuses),
            "occupied": occupied,
            "free": statuses.count("FREE"),
            "unavailable": unavailable,
            "occupancy_rate": occupied / usable if usable else 0.0,
        }

    def _update_spaces(self, sessions: list[TrackSession], timestamp: float) -> list[dict]:
        standing = [session for session in sessions if session.state in STANDING]
        events = []
        for space, polygon in self._spaces:
            if space.unavailable:
                continue
            occupant = next((session for session in standing if _inside(polygon, _anchor(session))), None)
            status = "OCCUPIED" if occupant else "FREE"
            if status != self.space_status[space.id]:
                self.space_status[space.id] = status
                event_type = "PARKING_OCCUPIED" if occupant else "PARKING_FREED"
                events.append(_event(event_type, timestamp, occupant, parking_space_id=space.id, zone_id=space.zone_id))
        return events

    def _check_violations(self, session: TrackSession, timestamp: float, standing_since: dict) -> list[dict]:
        events = []
        zones = self.zones_of(session)
        for zone in zones:
            if zone.type != "RESTRICTED":
                continue
            if session.state not in STANDING:
                continue
            # Only vehicles standing in the zone this frame are carried over, so leaving it restarts the grace period.
            key = (session.id, zone.id)
            since = self._standing_since[key] = standing_since.get(key, timestamp)
            if timestamp - since >= self.layout.restricted_grace_seconds:
                events += self._once("RESTRICTED_ZONE_VIOLATION", session, zone.id, timestamp)

        parking_zone = next((zone for zone in zones if zone.type == "PARKING"), None)
        anchor = _anchor(session)
        in_a_space = any(_inside(polygon, anchor) for _, polygon in self._spaces)
        if session.state == "PARKED" and parking_zone and not in_a_space:
            events += self._once("PARKED_OUTSIDE_SPACE", session, parking_zone.id, timestamp)
        return events

    def _once(self, event_type: str, session: TrackSession, zone_id: int, timestamp: float) -> list[dict]:
        key = (event_type, session.id, zone_id)
        if key in self._reported:
            return []
        self._reported.add(key)
        return [_event(event_type, timestamp, session, zone_id=zone_id)]


def _anchor(session: TrackSession) -> tuple[float, float]:
    _, x, y = session.positions[-1]
    return float(x), float(y)


def _inside(polygon: np.ndarray, point: tuple[float, float]) -> bool:
    return cv2.pointPolygonTest(polygon, point, False) >= 0


def _event(event_type: str, timestamp: float, session: TrackSession | None, **context) -> dict:
    event = {"type": event_type, "occurred_at": round(timestamp, 3), **context}
    if session is not None:
        event |= {"session_id": str(session.id), "display_number": session.display_number, "category": session.category}
    return event

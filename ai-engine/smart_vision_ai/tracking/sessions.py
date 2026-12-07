import math
import uuid
from collections import Counter, deque
from dataclasses import dataclass, field

import supervision as sv

Position = tuple[float, float, float]

PARKED = "PARKED"


@dataclass(eq=False)
class TrackSession:
    """One vehicle followed by the tracker on one camera; a tracking session, not a vehicle identity."""

    tracker_id: int
    display_number: int
    first_seen: float
    last_seen: float
    id: uuid.UUID = field(default_factory=uuid.uuid4)
    positions: deque[Position] = field(default_factory=lambda: deque(maxlen=600))
    closed_at: float | None = None
    state: str = "UNKNOWN"
    speed: float | None = None
    rest_anchor: tuple[float, float, float] | None = None
    _class_votes: Counter[str] = field(default_factory=Counter)

    @property
    def category(self) -> str:
        return self._class_votes.most_common(1)[0][0]

    @property
    def duration(self) -> float:
        return self.last_seen - self.first_seen

    def observe(self, *, timestamp: float, class_name: str, confidence: float, anchor: tuple[float, float]) -> None:
        self.last_seen = timestamp
        self._class_votes[class_name] += confidence
        self.positions.append((timestamp, anchor[0], anchor[1]))


class SessionRegistry:
    """Maps ByteTrack ids to sessions with a per-camera display number, and closes vehicles lost too long.

    ByteTrack ids can be recycled, so a closed session is never reopened by a reused id. A PARKED session
    that disappears is held for `reid_window` seconds: a new track of the same category appearing within
    `reid_radius` box heights of its resting point takes it back (a car hidden by a passing truck).
    """

    def __init__(self, *, lost_tolerance: float, reid_window: float = 60.0, reid_radius: float = 0.3) -> None:
        self.lost_tolerance = lost_tolerance
        self.reid_window = reid_window
        self.reid_radius = reid_radius
        self.closed: list[TrackSession] = []
        self._by_tracker_id: dict[int, TrackSession] = {}
        self._held: list[TrackSession] = []
        self._next_number = 1

    @property
    def active(self) -> list[TrackSession]:
        return list(self._by_tracker_id.values())

    @property
    def held(self) -> list[TrackSession]:
        return list(self._held)

    def update(self, tracked: sv.Detections, *, timestamp: float) -> list[TrackSession]:
        """Returns the session of each tracked row, in row order."""
        self._close_lost(timestamp)
        self._expire_held(timestamp)

        if len(tracked) == 0:
            return []
        anchors = tracked.get_anchors_coordinates(sv.Position.BOTTOM_CENTER)
        sessions = []
        for row, tracker_id in enumerate(int(value) for value in tracked.tracker_id):
            class_name = str(tracked.data["class_name"][row])
            anchor = (float(anchors[row][0]), float(anchors[row][1]))
            session = (
                self._by_tracker_id.get(tracker_id)
                or self._take_back(tracker_id, class_name, anchor)
                or self._open(tracker_id, timestamp)
            )
            session.observe(
                timestamp=timestamp, class_name=class_name, confidence=float(tracked.confidence[row]), anchor=anchor
            )
            sessions.append(session)
        return sessions

    def close_all(self, *, timestamp: float) -> None:
        for tracker_id in list(self._by_tracker_id):
            self._finish(self._by_tracker_id.pop(tracker_id), timestamp)
        for session in self._held:
            self._finish(session, timestamp)
        self._held.clear()

    def _open(self, tracker_id: int, timestamp: float) -> TrackSession:
        session = TrackSession(
            tracker_id=tracker_id, display_number=self._next_number, first_seen=timestamp, last_seen=timestamp
        )
        self._next_number += 1
        self._by_tracker_id[tracker_id] = session
        return session

    def _take_back(self, tracker_id: int, class_name: str, anchor: tuple[float, float]) -> TrackSession | None:
        candidates = [
            (math.dist(anchor, session.rest_anchor[:2]), session)
            for session in self._held
            if session.category == class_name
            and math.dist(anchor, session.rest_anchor[:2]) <= self.reid_radius * session.rest_anchor[2]
        ]
        if not candidates:
            return None
        _, session = min(candidates, key=lambda candidate: candidate[0])
        self._held.remove(session)
        session.tracker_id = tracker_id
        self._by_tracker_id[tracker_id] = session
        return session

    def _close_lost(self, timestamp: float) -> None:
        for tracker_id, session in list(self._by_tracker_id.items()):
            if timestamp - session.last_seen > self.lost_tolerance:
                del self._by_tracker_id[tracker_id]
                if session.state == PARKED and session.rest_anchor is not None:
                    self._held.append(session)
                else:
                    self._finish(session, timestamp)

    def _expire_held(self, timestamp: float) -> None:
        for session in list(self._held):
            if timestamp - session.last_seen > self.reid_window:
                self._held.remove(session)
                self._finish(session, timestamp)

    def _finish(self, session: TrackSession, timestamp: float) -> None:
        session.closed_at = timestamp
        self.closed.append(session)

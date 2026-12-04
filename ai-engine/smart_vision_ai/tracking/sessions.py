import uuid
from collections import Counter, deque
from dataclasses import dataclass, field

import supervision as sv

Position = tuple[float, float, float]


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

    ByteTrack ids can be recycled, so a closed session is never reopened by a reused id.
    """

    def __init__(self, *, lost_tolerance: float) -> None:
        self.lost_tolerance = lost_tolerance
        self.closed: list[TrackSession] = []
        self._by_tracker_id: dict[int, TrackSession] = {}
        self._next_number = 1

    @property
    def active(self) -> list[TrackSession]:
        return list(self._by_tracker_id.values())

    def update(self, tracked: sv.Detections, *, timestamp: float) -> list[TrackSession]:
        """Returns the session of each tracked row, in row order."""
        self._close_lost(timestamp)

        anchors = tracked.get_anchors_coordinates(sv.Position.BOTTOM_CENTER) if len(tracked) else []
        sessions = []
        for row, tracker_id in enumerate(tracked.tracker_id if len(tracked) else []):
            session = self._by_tracker_id.get(int(tracker_id)) or self._open(int(tracker_id), timestamp)
            session.observe(
                timestamp=timestamp,
                class_name=str(tracked.data["class_name"][row]),
                confidence=float(tracked.confidence[row]),
                anchor=(float(anchors[row][0]), float(anchors[row][1])),
            )
            sessions.append(session)
        return sessions

    def close_all(self, *, timestamp: float) -> None:
        for tracker_id in list(self._by_tracker_id):
            self._close(tracker_id, timestamp)

    def _open(self, tracker_id: int, timestamp: float) -> TrackSession:
        session = TrackSession(
            tracker_id=tracker_id, display_number=self._next_number, first_seen=timestamp, last_seen=timestamp
        )
        self._next_number += 1
        self._by_tracker_id[tracker_id] = session
        return session

    def _close_lost(self, timestamp: float) -> None:
        for tracker_id, session in list(self._by_tracker_id.items()):
            if timestamp - session.last_seen > self.lost_tolerance:
                self._close(tracker_id, timestamp)

    def _close(self, tracker_id: int, timestamp: float) -> None:
        session = self._by_tracker_id.pop(tracker_id)
        session.closed_at = timestamp
        self.closed.append(session)

import math
from collections import deque
from dataclasses import dataclass, field
from enum import StrEnum

from smart_vision_ai.tracking.sessions import TrackSession


class VehicleState(StrEnum):
    UNKNOWN = "UNKNOWN"
    DRIVING = "DRIVING"
    STOPPED = "STOPPED"
    PARKED = "PARKED"


@dataclass(frozen=True)
class BehaviorConfig:
    """Thresholds of the state machine; speeds and distances are in box heights (per second), times in seconds."""

    analysis_fps: float
    min_observation: float = 1.5
    window: float = 2.0
    move_speed: float = 0.25
    still_speed: float = 0.08
    still_radius: float = 0.15
    move_confirm: float = 1.0
    stop_confirm: float = 1.0
    park_time: float = 60.0
    park_time_in_zone: float = 20.0
    min_quality: float = 0.4
    smoothing: float = 0.5

    def __post_init__(self) -> None:
        if self.analysis_fps <= 0 or self.window <= 0:
            raise ValueError("analysis_fps and window must be positive")
        if not 0 < self.still_speed < self.move_speed:
            raise ValueError("still_speed must be positive and below move_speed")
        if not 0 < self.smoothing <= 1:
            raise ValueError("smoothing must be in (0, 1]")


@dataclass(frozen=True)
class StateChange:
    session: TrackSession
    previous: VehicleState
    current: VehicleState
    timestamp: float


@dataclass
class _Motion:
    first_seen: float
    smoothed: tuple[float, float] | None = None
    box_height: float = 0.0
    history: deque[tuple[float, float, float, float]] = field(default_factory=deque)
    still_anchor: tuple[float, float] | None = None
    still_since: float | None = None
    moving_since: float | None = None


class BehaviorClassifier:
    """Classifies tracked vehicles as PARKED, DRIVING, STOPPED or UNKNOWN from their position history.

    Independent of the detector: it reads the bottom-centre positions stored on each session and the box height.
    Speed combines image displacement (in box heights) and relative change of box size (motion in depth).
    One instance per camera.
    """

    def __init__(self, config: BehaviorConfig) -> None:
        self.config = config
        self._motions: dict[object, _Motion] = {}

    @property
    def tracked_count(self) -> int:
        return len(self._motions)

    def update(self, session: TrackSession, *, box_height: float, in_parking_zone: bool = False) -> StateChange | None:
        """Call once per analysed frame where `session` was observed; returns the state change, if any."""
        t, x, y = session.positions[-1]
        motion = self._motions.setdefault(session.id, _Motion(first_seen=t))
        speed = self._measure(motion, t, x, y, box_height)
        quality = len(motion.history) / ((t - motion.history[0][0]) * self.config.analysis_fps + 1)
        session.speed = speed

        previous = VehicleState(session.state)
        current = self._next_state(previous, motion, t, speed, quality, in_parking_zone)
        session.state = current
        if current != VehicleState.PARKED:
            session.rest_anchor = None
        elif motion.still_anchor is not None:
            session.rest_anchor = (*motion.still_anchor, motion.box_height)

        if current == previous:
            return None
        return StateChange(session=session, previous=previous, current=current, timestamp=t)

    def retain(self, sessions: list[TrackSession]) -> None:
        """Drops the motion history of every session not listed, typically the closed ones."""
        keep = {session.id for session in sessions}
        self._motions = {key: motion for key, motion in self._motions.items() if key in keep}

    def _measure(self, motion: _Motion, t: float, x: float, y: float, box_height: float) -> float | None:
        config = self.config
        alpha = config.smoothing
        if motion.smoothed is None:
            motion.smoothed, motion.box_height = (x, y), box_height
        else:
            sx, sy = motion.smoothed
            motion.smoothed = (alpha * x + (1 - alpha) * sx, alpha * y + (1 - alpha) * sy)
            motion.box_height = alpha * box_height + (1 - alpha) * motion.box_height

        motion.history.append((t, *motion.smoothed, motion.box_height))
        while motion.history[0][0] < t - config.window:
            motion.history.popleft()

        # Comparing the ends of a sliding window, not consecutive frames, keeps box jitter out of the speed...
        start_t, start_x, start_y, start_height = motion.history[0]
        span = t - start_t
        speed = None
        if span >= config.window / 2 and motion.box_height > 0 and start_height > 0:
            planar = math.dist((start_x, start_y), motion.smoothed) / motion.box_height
            # A vehicle moving along the camera axis barely shifts in the image but its box grows or shrinks...
            depth = abs(math.log(motion.box_height / start_height))
            speed = math.hypot(planar, depth) / span

        if speed is not None and speed < config.still_speed:
            drifted = (
                motion.still_anchor is not None
                and math.dist(motion.still_anchor, motion.smoothed) > config.still_radius * motion.box_height
            )
            if motion.still_anchor is None or drifted:
                motion.still_anchor = motion.smoothed
                motion.still_since = t if drifted else start_t
        else:
            motion.still_anchor = motion.still_since = None

        if speed is not None and speed > config.move_speed:
            motion.moving_since = motion.moving_since if motion.moving_since is not None else t
        else:
            motion.moving_since = None

        return speed

    def _next_state(
        self,
        state: VehicleState,
        motion: _Motion,
        t: float,
        speed: float | None,
        quality: float,
        in_parking_zone: bool,
    ) -> VehicleState:
        config = self.config
        if quality < config.min_quality:
            # A parked vehicle often hides behind passing traffic, so sparse detections never unpark it...
            return VehicleState.UNKNOWN if state in (VehicleState.DRIVING, VehicleState.STOPPED) else state
        if speed is None or t - motion.first_seen < config.min_observation:
            return state

        if motion.moving_since is not None and t - motion.moving_since >= config.move_confirm:
            return VehicleState.DRIVING

        if motion.still_since is not None:
            still_for = t - motion.still_since
            park_after = config.park_time_in_zone if in_parking_zone else config.park_time
            if still_for >= park_after:
                return VehicleState.PARKED
            if state == VehicleState.DRIVING and still_for >= config.stop_confirm:
                return VehicleState.STOPPED

        return state

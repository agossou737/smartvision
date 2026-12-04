import supervision as sv
from trackers import ByteTrackTracker

# ByteTrack expresses its lost-track buffer in 30 FPS frames; we configure it in seconds...
_BYTETRACK_REFERENCE_FPS = 30


class VehicleTracker:
    """ByteTrack for one camera: assigns a stable `tracker_id` to each vehicle across frames.

    Feed it every detection above the detector's low floor: ByteTrack starts tracks only from
    detections above `confidence` but uses weaker ones to keep partially hidden vehicles.
    """

    def __init__(
        self,
        *,
        confidence: float = 0.35,
        lost_tolerance: float = 3.0,
        min_consecutive_frames: int = 2,
        min_iou: float = 0.1,
    ) -> None:
        if lost_tolerance <= 0:
            raise ValueError(f"lost_tolerance must be positive, got {lost_tolerance}")
        self._bytetrack = ByteTrackTracker(
            lost_track_buffer=round(lost_tolerance * _BYTETRACK_REFERENCE_FPS),
            frame_rate=_BYTETRACK_REFERENCE_FPS,
            track_activation_threshold=confidence,
            high_conf_det_threshold=confidence,
            minimum_consecutive_frames=min_consecutive_frames,
            minimum_iou_threshold=min_iou,
        )

    def update(self, detections: sv.Detections, *, timestamp: float) -> sv.Detections:
        """Returns only confirmed tracks; `timestamp` is the frame time in seconds and must increase."""
        tracked = self._bytetrack.update(detections, timestamp=timestamp)
        if tracked.tracker_id is None:
            return tracked
        return tracked[tracked.tracker_id >= 0]

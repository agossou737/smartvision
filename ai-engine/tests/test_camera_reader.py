import pytest

from smart_vision_ai.video.camera_reader import VideoSourceError, read_frames


def test_samples_frames_at_the_analysis_rate(bus_video):
    frames = list(read_frames(bus_video, analysis_fps=10))

    assert [frame.index for frame in frames] == [0, 3, 6, 9, 12, 15, 18, 21, 24, 27]
    assert frames[1].timestamp == pytest.approx(0.1)
    assert frames[0].image.shape == (852, 640, 3)


def test_keeps_every_frame_when_analysis_rate_exceeds_the_source(bus_video):
    frames = list(read_frames(bus_video, analysis_fps=60))

    assert len(frames) == 30


def test_rejects_a_missing_source(tmp_path):
    with pytest.raises(VideoSourceError, match="missing.mp4"):
        list(read_frames(tmp_path / "missing.mp4", analysis_fps=10))


def test_rejects_a_non_positive_analysis_rate(bus_video):
    with pytest.raises(ValueError):
        list(read_frames(bus_video, analysis_fps=0))

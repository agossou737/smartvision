import subprocess

import cv2
import numpy as np
import pytest

from smart_vision_ai.publishing.rtsp_publisher import FramePublisher, ffmpeg_command


def contains(command: list[str], *pair: str) -> bool:
    return any(command[i : i + len(pair)] == list(pair) for i in range(len(command)))


def test_command_for_rtsp_uses_libx264_zero_latency():
    command = ffmpeg_command("rtsp://127.0.0.1:8554/cam_1_ai", width=1280, height=720, fps=10)

    for pair in (
        ("-s", "1280x720"),
        ("-r", "10"),
        ("-c:v", "libx264"),
        ("-tune", "zerolatency"),
        ("-g", "20"),
        ("-f", "rtsp"),
        ("-rtsp_transport", "tcp"),
    ):
        assert contains(command, *pair), pair


def test_command_for_nvenc():
    command = ffmpeg_command("rtsp://127.0.0.1:8554/cam_1_ai", width=1280, height=720, fps=10, encoder="h264_nvenc")

    assert contains(command, "-c:v", "h264_nvenc")
    assert contains(command, "-tune", "ll")


def test_writes_a_playable_h264_file(tmp_path):
    output = tmp_path / "out.mp4"
    with FramePublisher(str(output), width=64, height=48, fps=10) as publisher:
        for value in range(20):
            publisher.write(np.full((48, 64, 3), value * 10, dtype=np.uint8))

    capture = cv2.VideoCapture(str(output))
    frames = []
    while (read := capture.read())[0]:
        frames.append(read[1])
    capture.release()
    codec = subprocess.run(
        ["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=codec_name", "-of", "csv=p=0",
         str(output)],
        capture_output=True, text=True, check=True,
    ).stdout.strip()
    assert len(frames) == 20
    assert frames[0].shape == (48, 64, 3)
    assert codec == "h264"


def test_rejects_a_frame_of_another_size(tmp_path):
    publisher = FramePublisher(str(tmp_path / "out.mp4"), width=64, height=48, fps=10, spawn=FakeSpawn())

    with pytest.raises(ValueError):
        publisher.write(np.zeros((480, 640, 3), dtype=np.uint8))


class FakeStdin:
    def __init__(self, broken):
        self.broken = broken
        self.written = 0

    def write(self, data):
        if self.broken:
            raise BrokenPipeError
        self.written += 1

    def close(self):
        pass


class FakeProcess:
    def __init__(self, broken):
        self.stdin = FakeStdin(broken)

    def wait(self, timeout=None):
        return 0

    def kill(self):
        pass


class FakeSpawn:
    """Each call starts a fake ffmpeg; the first one's pipe is broken when `break_first` is set."""

    def __init__(self, break_first=False):
        self.processes = []
        self.break_first = break_first

    def __call__(self, command, **kwargs):
        process = FakeProcess(broken=self.break_first and not self.processes)
        self.processes.append(process)
        return process


def test_restarts_ffmpeg_after_a_broken_pipe():
    spawn = FakeSpawn(break_first=True)
    now = [0.0]
    publisher = FramePublisher(
        "rtsp://127.0.0.1:8554/cam_1_ai", width=4, height=4, fps=10,
        spawn=spawn, delays=lambda attempt: 2, clock=lambda: now[0],
    )
    frame = np.zeros((4, 4, 3), dtype=np.uint8)

    publisher.write(frame)
    now[0] = 1.0
    publisher.write(frame)
    assert len(spawn.processes) == 1

    now[0] = 2.5
    publisher.write(frame)
    assert len(spawn.processes) == 2
    assert spawn.processes[1].stdin.written == 1


def test_missing_ffmpeg_is_not_swallowed():
    def spawn(command, **kwargs):
        raise FileNotFoundError("ffmpeg")

    publisher = FramePublisher("rtsp://127.0.0.1:8554/cam_1_ai", width=4, height=4, fps=10, spawn=spawn)

    with pytest.raises(FileNotFoundError):
        publisher.write(np.zeros((4, 4, 3), dtype=np.uint8))

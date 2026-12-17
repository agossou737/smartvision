import logging
import socket
import subprocess
import time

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
    def __init__(self, broken, error=BrokenPipeError, healthy_writes=0):
        self.broken = broken
        self.error = error
        self.healthy_writes = healthy_writes
        self.written = 0

    def write(self, data):
        if self.broken and self.written >= self.healthy_writes:
            raise self.error
        self.written += 1

    def close(self):
        pass


class FakeProcess:
    def __init__(self, broken, **stdin_options):
        self.stdin = FakeStdin(broken, **stdin_options)

    def wait(self, timeout=None):
        return 0

    def kill(self):
        pass


class FakeSpawn:
    """Each call starts a fake ffmpeg; the first one's pipe is broken when `break_first` is set."""

    def __init__(self, break_first=False, break_all=False, **stdin_options):
        self.processes = []
        self.break_first = break_first
        self.break_all = break_all
        self.stdin_options = stdin_options

    def __call__(self, command, **kwargs):
        broken = self.break_all or (self.break_first and not self.processes)
        process = FakeProcess(broken=broken, **self.stdin_options)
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


def test_command_for_rtsp_times_out_a_stalled_server():
    command = ffmpeg_command("rtsp://127.0.0.1:8554/cam_1_ai", width=4, height=4, fps=10)

    assert contains(command, "-timeout", "5000000")


def test_backoff_grows_while_ffmpeg_keeps_failing_after_its_first_frame():
    # ffmpeg opens its RTSP output only after reading a frame, so a dead server breaks the second write
    spawn = FakeSpawn(break_all=True, healthy_writes=1)
    now = [0.0]
    attempts = []
    publisher = FramePublisher(
        "rtsp://127.0.0.1:8554/cam_1_ai", width=4, height=4, fps=10,
        spawn=spawn, delays=lambda attempt: attempts.append(attempt) or 1, clock=lambda: now[0],
    )
    frame = np.zeros((4, 4, 3), dtype=np.uint8)

    for t in (0.0, 0.1, 1.2, 1.3, 2.4, 2.5):
        now[0] = t
        publisher.write(frame)

    assert attempts == [0, 1, 2]


def test_a_reset_connection_restarts_ffmpeg_like_a_broken_pipe():
    spawn = FakeSpawn(break_first=True, error=ConnectionResetError)
    publisher = FramePublisher(
        "rtsp://127.0.0.1:8554/cam_1_ai", width=4, height=4, fps=10, spawn=spawn, delays=lambda attempt: 0
    )

    publisher.write(np.zeros((4, 4, 3), dtype=np.uint8))
    publisher.write(np.zeros((4, 4, 3), dtype=np.uint8))

    assert len(spawn.processes) == 2


def test_real_ffmpeg_gives_up_on_a_stalled_server(caplog):
    caplog.set_level(logging.WARNING)
    with socket.socket() as server:
        server.bind(("127.0.0.1", 0))
        server.listen()
        publisher = FramePublisher(f"rtsp://127.0.0.1:{server.getsockname()[1]}/cam_1_ai", width=4, height=4, fps=10)
        deadline = time.monotonic() + 10
        while time.monotonic() < deadline and not caplog.records:
            publisher.write(np.zeros((4, 4, 3), dtype=np.uint8))
            time.sleep(0.1)
        publisher.close()

    assert any("stopped" in record.getMessage() for record in caplog.records)

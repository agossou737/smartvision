import logging
import os
import shutil
import socket
import subprocess
import threading
import time
import uuid

import numpy as np
import pytest

from smart_vision_ai.publishing.rtsp_publisher import RtspPublisher

IMAGE = "bluenviron/mediamtx:1.22.1-ffmpeg"


def free_port() -> int:
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        return probe.getsockname()[1]


@pytest.fixture
def media_server(tmp_path):
    """A throwaway MediaMTX that accepts any publisher and reader over RTSP only."""
    if not shutil.which("docker") or subprocess.run(["docker", "info"], capture_output=True).returncode:
        pytest.skip("docker is not available")
    port = free_port()
    config = tmp_path / "mediamtx.yml"
    config.write_text(
        f"rtspAddress: 127.0.0.1:{port}\nrtspTransports: [tcp]\napi: false\nmetrics: false\n"
        "hls: false\nwebrtc: false\nrtmp: false\nsrt: false\nmoq: false\npaths:\n  all_others: {}\n"
    )
    name = f"sv-test-mediamtx-{uuid.uuid4().hex[:8]}"
    subprocess.run(
        ["docker", "run", "-d", "--rm", "--name", name, "--network", "host",
         "-v", f"{config}:/mediamtx.yml:ro", IMAGE],
        check=True, capture_output=True,
    )
    try:
        deadline = time.monotonic() + 15
        while time.monotonic() < deadline:
            with socket.socket() as probe:
                if probe.connect_ex(("127.0.0.1", port)) == 0:
                    break
            time.sleep(0.2)
        yield f"rtsp://127.0.0.1:{port}"
    finally:
        subprocess.run(["docker", "rm", "-f", name], capture_output=True)


def test_publishes_a_readable_h264_stream(media_server):
    url = f"{media_server}/cam_1_ai"
    publisher = RtspPublisher(lambda: url, width=320, height=240, fps=10)
    stop = threading.Event()

    def feed():
        index = 0
        while not stop.is_set() or index < 30:
            publisher.publish(np.full((240, 320, 3), index % 255, dtype=np.uint8))
            index += 1
            time.sleep(0.1)

    feeder = threading.Thread(target=feed)
    feeder.start()
    try:
        time.sleep(1.5)
        probe = subprocess.run(
            ["ffprobe", "-v", "error", "-rtsp_transport", "tcp", "-select_streams", "v:0",
             "-show_entries", "stream=codec_name,width,height", "-of", "csv=p=0", url],
            capture_output=True, text=True, timeout=20,
        )
    finally:
        stop.set()
        feeder.join()
        publisher.close()
    assert probe.stdout.strip() == "h264,320,240", probe.stderr


class FakeProcess:
    def __init__(self, command, **kwargs):
        self.command = command
        self.stdin = open("/dev/null", "wb")
        self.stderr = iter([b"Error opening rtsp://ai-engine:eyJsecret@127.0.0.1:8554/cam_1_ai\n"])

    def poll(self):
        return None

    def wait(self, timeout=None):
        return 0

    def kill(self):
        pass


def test_the_command_never_logs_the_url(caplog):
    caplog.set_level(logging.DEBUG)
    launched = []

    def popen(command, **kwargs):
        launched.append(FakeProcess(command, **kwargs))
        return launched[-1]

    url = "rtsp://ai-engine:eyJsecret@127.0.0.1:8554/cam_1_ai"
    publisher = RtspPublisher(lambda: url, width=8, height=8, fps=10, popen=popen)
    publisher.publish(np.zeros((8, 8, 3), dtype=np.uint8))
    time.sleep(0.1)
    publisher.close()

    assert launched[0].command[-1] == url
    assert "libx264" in launched[0].command
    assert caplog.records
    assert "eyJ" not in caplog.text


def broken_pipe():
    """A pipe whose reader is gone: writing raises BrokenPipeError, like a dead FFmpeg."""
    read_end, write_end = os.pipe()
    os.close(read_end)
    return os.fdopen(write_end, "wb")


def test_a_broken_pipe_restarts_ffmpeg_at_most_once_a_second():
    launched = []
    now = [100.0]

    def popen(command, **kwargs):
        process = FakeProcess(command)
        process.stdin, process.stderr = broken_pipe(), iter([])
        launched.append(process)
        return process

    publisher = RtspPublisher(lambda: "rtsp://h/p", width=8, height=8, fps=10, popen=popen, clock=lambda: now[0])
    frame = np.zeros((8, 8, 3), dtype=np.uint8)
    publisher.publish(frame)  # starts, then the pipe breaks
    now[0] += 0.5
    publisher.publish(frame)  # too soon: dropped
    now[0] += 0.6
    publisher.publish(frame)  # restarted
    assert len(launched) == 2


def test_a_failing_url_factory_drops_the_frame():
    def url_factory():
        raise RuntimeError("backend unreachable")

    publisher = RtspPublisher(url_factory, width=8, height=8, fps=10, popen=lambda *a, **k: pytest.fail("no ffmpeg without a url"))
    publisher.publish(np.zeros((8, 8, 3), dtype=np.uint8))
    publisher.close()


def test_a_stalled_ffmpeg_is_killed_instead_of_blocking_the_worker():
    read_end, write_end = os.pipe()  # nobody reads: the pipe fills up like a stuck FFmpeg
    killed = []

    def popen(command, **kwargs):
        process = FakeProcess(command)
        process.stdin, process.stderr = os.fdopen(write_end, "wb"), iter([])
        process.kill = lambda: killed.append(True)
        return process

    publisher = RtspPublisher(lambda: "rtsp://h/p", width=640, height=480, fps=10, popen=popen, write_timeout=0.3)
    start = time.monotonic()
    publisher.publish(np.zeros((480, 640, 3), dtype=np.uint8))  # 900 KB, far above a pipe buffer
    assert time.monotonic() - start < 2
    assert killed
    os.close(read_end)

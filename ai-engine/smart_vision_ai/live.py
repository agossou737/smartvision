"""Analyses a live camera stream and republishes it annotated: python -m smart_vision_ai.live SOURCE TARGET."""

import argparse
import dataclasses
import itertools
import logging
import shutil
import signal
import sys
from collections.abc import Callable, Iterable, Iterator

import cv2

from smart_vision_ai.detection.detector import Detector
from smart_vision_ai.parking.layout import load_layout
from smart_vision_ai.process_video import (
    VideoSummary,
    add_analysis_arguments,
    analysis_options,
    analyze,
    build_detector,
    print_summary,
)
from smart_vision_ai.publishing.rtsp_publisher import FramePublisher
from smart_vision_ai.video.camera_reader import Frame, read_live, require_rtsp

log = logging.getLogger(__name__)
# frames counted before the achieved analysis rate is checked once
RATE_SAMPLE = 50


def run_live(
    frames: Iterable[Frame],
    target: str,
    detector: Detector,
    *,
    encoder: str = "libx264",
    publisher_factory: Callable[..., FramePublisher] = FramePublisher,
    analysis_fps: float = 10,
    **options,
) -> VideoSummary:
    require_rtsp(target)
    frames = iter(frames)
    try:
        first = next(frames)
    except StopIteration:
        return VideoSummary()
    height, width = first.image.shape[:2]
    publisher = publisher_factory(target, width=width, height=height, fps=analysis_fps, encoder=encoder)
    try:
        return analyze(
            _warn_if_slow(_same_size(itertools.chain([first], frames), width, height), analysis_fps),
            publisher.write,
            detector,
            size=(width, height),
            analysis_fps=analysis_fps,
            **options,
        )
    finally:
        publisher.close()


def _same_size(frames: Iterator[Frame], width: int, height: int) -> Iterator[Frame]:
    # A camera may come back from a reconnection at another resolution; zones and the encoder keep the first one.
    for frame in frames:
        if frame.image.shape[:2] != (height, width):
            frame = dataclasses.replace(frame, image=cv2.resize(frame.image, (width, height)))
        yield frame


def _warn_if_slow(frames: Iterator[Frame], analysis_fps: float) -> Iterator[Frame]:
    """Behavior thresholds assume `analysis_fps` frames a second; far fewer leaves vehicles UNKNOWN without a word.

    shortcut: checks the rate once after RATE_SAMPLE frames; a supervisor metric replaces it in phase 10.
    """
    start = None
    for count, frame in enumerate(frames):
        if count == 0:
            start = frame.timestamp
        elif count == RATE_SAMPLE:
            rate = RATE_SAMPLE / max(frame.timestamp - start, 1e-9)
            if rate < analysis_fps / 2:
                log.warning(
                    "analysis runs at %.1f FPS, under half of --analysis-fps %g: vehicles may stay UNKNOWN; "
                    "lower --analysis-fps or use a GPU",
                    rate,
                    analysis_fps,
                )
        yield frame


def _interrupt(signum, stack) -> None:
    raise KeyboardInterrupt


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", help="RTSP URL of the camera, e.g. rtsp://127.0.0.1:8554/cam_1")
    parser.add_argument("target", help="RTSP URL receiving the annotated stream, e.g. rtsp://127.0.0.1:8554/cam_1_ai")
    add_analysis_arguments(parser)
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    try:
        require_rtsp(args.source)
        require_rtsp(args.target)
        layout = load_layout(args.zones) if args.zones else None
    except ValueError as error:  # LayoutError included
        print(f"error: {error}", file=sys.stderr)
        return 1
    if shutil.which("ffmpeg") is None:
        print("error: ffmpeg not found on PATH", file=sys.stderr)
        return 1

    detector = build_detector(args)
    signal.signal(signal.SIGTERM, _interrupt)
    frames = read_live(args.source, analysis_fps=args.analysis_fps)
    try:
        summary = run_live(
            frames,
            args.target,
            detector,
            encoder="h264_nvenc" if detector.device == "cuda" else "libx264",
            layout=layout,
            **analysis_options(args),
        )
    except KeyboardInterrupt:
        return 0  # stopped before the first frame arrived: nothing to summarise
    finally:
        frames.close()
    if summary.frames_analyzed:
        print_summary(summary, detector, args)
    return 0


if __name__ == "__main__":
    sys.exit(main())

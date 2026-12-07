"""Analyses one live camera: reads cam_N from MediaMTX, publishes the annotated cam_N_ai and logs events.

python -m smart_vision_ai.camera_worker --camera-id N
"""

import argparse
import json
import logging
import os
import signal
import sys
import threading
import time
from dataclasses import dataclass
from functools import partial
from pathlib import Path

from smart_vision_ai.backend_client import BackendClient, BackendError
from smart_vision_ai.behavior.classifier import BehaviorConfig
from smart_vision_ai.detection.ultralytics_detector import UltralyticsDetector
from smart_vision_ai.parking.layout import LayoutError
from smart_vision_ai.pipeline import FramePipeline
from smart_vision_ai.process_video import DETECTION_FLOOR, ENGINE_ROOT
from smart_vision_ai.publishing.rtsp_publisher import RtspPublisher
from smart_vision_ai.tracking.tracker import VehicleTracker
from smart_vision_ai.video.live_reader import LiveReader

log = logging.getLogger("smart_vision_ai.camera_worker")
# The MediaMTX auth hook reads a stream ticket from the RTSP password of this user.
SERVICE_USER = "ai-engine"


@dataclass
class WorkerSettings:
    model_name: str
    detector: dict
    tracking_confidence: float
    lost_tolerance: float
    behavior: BehaviorConfig
    show_confidence: bool


def settings_from(config: dict) -> WorkerSettings:
    """Maps the backend's effective AI configuration onto the engine's constructors."""
    detection, behavior = config["detection"], dict(config["behavior"])
    lost_tolerance = behavior.pop("lost_tolerance")
    return WorkerSettings(
        model_name=config["model_name"],
        detector={
            "confidence": min(DETECTION_FLOOR, detection["confidence"]),
            "classes": tuple(detection["classes"]),
            "image_size": detection["image_size"],
            "min_area_ratio": detection["min_area_ratio"],
        },
        tracking_confidence=detection["confidence"],
        lost_tolerance=lost_tolerance,
        behavior=BehaviorConfig(analysis_fps=detection["analysis_fps"], **behavior),
        show_confidence=config["display"]["show_confidence"],
    )


def run(args: argparse.Namespace, client: BackendClient, stop: threading.Event) -> int:
    camera = client.camera(args.camera_id)
    if not camera["is_enabled"]:
        log.error("camera %s is disabled", args.camera_id)
        return 1
    settings = settings_from(client.ai_configuration(args.camera_id))
    layout = client.layout(args.camera_id)
    model = ENGINE_ROOT / "models" / f"{settings.model_name}.pt"
    if not model.is_file():
        # Ultralytics would download a missing model from the internet: weights stay a deliberate, local install.
        log.error("model %s is missing, copy it to %s", settings.model_name, model.parent)
        return 1
    detector = UltralyticsDetector(model, device=args.device, **settings.detector)
    fps = settings.behavior.analysis_fps
    host = args.rtsp.split("://", 1)[1].rstrip("/")

    def stream_url(action: str = "read") -> str:
        # Built at every (re)connection: a ticket lives one minute, and MediaMTX checks it only when connecting.
        ticket = client.stream_ticket(args.camera_id, action)
        return f"rtsp://{SERVICE_USER}:{ticket}@{host}/cam_{args.camera_id}{'_ai' if action == 'publish' else ''}"

    events_path = args.events or ENGINE_ROOT / "runs" / f"cam_{args.camera_id}.jsonl"
    events_path.parent.mkdir(parents=True, exist_ok=True)

    pipeline = publisher = None
    size = None
    timestamp = 0.0
    log.info("camera %s: %s at %g FPS on %s", args.camera_id, settings.model_name, fps, detector.device)
    with LiveReader(stream_url) as reader, events_path.open("a", buffering=1) as events_file:
        next_due = time.monotonic()
        while not stop.is_set():
            frame = reader.latest(timeout=1)
            if frame is None:
                continue
            height, width = frame.image.shape[:2]
            if (width, height) != size:
                # A camera can come back at another resolution: start over rather than misplace zones.
                if publisher:
                    publisher.close()
                size = (width, height)
                log.info("camera %s: stream %dx%d", args.camera_id, width, height)
                pipeline = FramePipeline(
                    detector,
                    tracker=VehicleTracker(confidence=settings.tracking_confidence, lost_tolerance=settings.lost_tolerance),
                    behavior=settings.behavior,
                    lost_tolerance=settings.lost_tolerance,
                    show_confidence=settings.show_confidence,
                    layout=layout,
                    width=width,
                    height=height,
                )
                publisher = RtspPublisher(partial(stream_url, "publish"), width=width, height=height, fps=fps)
            timestamp = frame.timestamp
            result = pipeline.process(frame.image, timestamp)
            publisher.publish(result.annotated)
            for event in result.events:
                events_file.write(json.dumps({"camera_id": args.camera_id, **event}) + "\n")
            next_due = max(next_due + 1 / fps, time.monotonic())
            stop.wait(max(0.0, next_due - time.monotonic()))
    if publisher:
        publisher.close()
    if pipeline:
        pipeline.close(timestamp)
    log.info("camera %s: stopped", args.camera_id)
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--camera-id", type=int, required=True)
    parser.add_argument("--api", default="http://127.0.0.1:8001")
    parser.add_argument("--rtsp", default="rtsp://127.0.0.1:8554")
    parser.add_argument("--token-url", default="http://127.0.0.1:8180/realms/smart-vision/protocol/openid-connect/token")
    parser.add_argument("--client-id", default="smart-vision-ai-engine")
    parser.add_argument("--device", default="auto")
    parser.add_argument("--events", type=Path, help="JSONL file receiving events (default runs/cam_N.jsonl)")
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")

    _load_env(ENGINE_ROOT / ".env")
    secret = os.environ.get("SV_AI_CLIENT_SECRET")
    if not secret:
        print("error: SV_AI_CLIENT_SECRET is not set (ai-engine/.env)", file=sys.stderr)
        return 1
    stop = threading.Event()
    for signum in (signal.SIGINT, signal.SIGTERM):
        signal.signal(signum, lambda *_: stop.set())
    client = BackendClient(args.api, args.token_url, args.client_id, secret)
    try:
        return run(args, client, stop)
    except (BackendError, LayoutError) as error:
        print(f"error: {error}", file=sys.stderr)
        return 1
    finally:
        client.close()


def _load_env(path: Path) -> None:
    """Reads KEY=VALUE lines; the environment wins over the file."""
    if not path.is_file():
        return
    for line in path.read_text().splitlines():
        key, sep, value = line.strip().partition("=")
        if sep and not key.startswith("#"):
            os.environ.setdefault(key.strip(), value.strip())


if __name__ == "__main__":
    sys.exit(main())

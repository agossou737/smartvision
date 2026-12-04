"""Checks the AI environment and runs a first detection: python -m smart_vision_ai.check_env [image]."""

import argparse
import platform
import statistics
import sys
import time
from pathlib import Path

import cv2
import supervision as sv
import torch
import ultralytics

from smart_vision_ai.detection.ultralytics_detector import UltralyticsDetector

ENGINE_ROOT = Path(__file__).parents[1]
DEFAULT_IMAGE = Path(ultralytics.__file__).parent / "assets" / "bus.jpg"


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("image", nargs="?", type=Path, default=DEFAULT_IMAGE)
    parser.add_argument("--model", type=Path, default=ENGINE_ROOT / "models" / "yolo11n.pt")
    parser.add_argument("--device", default="auto")
    parser.add_argument("--runs", type=int, default=10)
    args = parser.parse_args()

    print(f"Python       {platform.python_version()}")
    print(f"PyTorch      {torch.__version__}")
    print(f"Ultralytics  {ultralytics.__version__}")
    print(f"Supervision  {sv.__version__}")
    print(f"OpenCV       {cv2.__version__}")
    if torch.cuda.is_available():
        print(f"CUDA         {torch.version.cuda}, {torch.cuda.get_device_name(0)}")
    else:
        print("CUDA         not available, running on CPU")
    print(f"CPU threads  {torch.get_num_threads()}")

    frame = cv2.imread(str(args.image))
    if frame is None:
        print(f"error: cannot read image {args.image}", file=sys.stderr)
        return 1

    detector = UltralyticsDetector(args.model, device=args.device)
    detector.detect(frame)  # warm-up: the first call pays for model initialisation

    timings = []
    for _ in range(args.runs):
        start = time.perf_counter()
        detections = detector.detect(frame)
        timings.append((time.perf_counter() - start) * 1000)

    median_ms = statistics.median(timings)
    print(f"\nDevice       {detector.device}")
    print(f"Inference    median {median_ms:.1f} ms over {args.runs} runs ({1000 / median_ms:.1f} FPS)")
    print(f"Detections   {len(detections)}")
    for name, confidence in zip(detections.data["class_name"], detections.confidence):
        print(f"  {name:<11} {confidence:.0%}")

    labels = [
        f"{name} {confidence:.0%}"
        for name, confidence in zip(detections.data["class_name"], detections.confidence)
    ]
    annotated = sv.BoxAnnotator().annotate(frame.copy(), detections)
    annotated = sv.LabelAnnotator().annotate(annotated, detections, labels=labels)
    output = ENGINE_ROOT / "runs" / f"{args.image.stem}_detections.jpg"
    output.parent.mkdir(exist_ok=True)
    cv2.imwrite(str(output), annotated)
    print(f"\nAnnotated image written to {output}")

    return 0


if __name__ == "__main__":
    sys.exit(main())

#!/usr/bin/env bash
# Publishes a video file in a loop to the local MediaMTX, downscaled to 720p, as a stand-in for a camera.
set -euo pipefail

if [[ $# -lt 1 ]]; then
  echo "usage: $0 VIDEO [PATH]   (PATH defaults to cam_1)" >&2
  exit 2
fi

if [[ -z "${SV_MEDIAMTX_SECRET:-}" ]]; then
  echo "error: SV_MEDIAMTX_SECRET is not set (load it first: set -a; . ./.env; set +a)" >&2
  exit 2
fi

video=$1
stream_path=${2:-cam_1}

exec ffmpeg -loglevel error -re -stream_loop -1 -i "$video" -an \
  -vf scale=-2:720 -c:v libx264 -preset veryfast -tune zerolatency -pix_fmt yuv420p -g 50 \
  -f rtsp -rtsp_transport tcp "rtsp://smart-vision:${SV_MEDIAMTX_SECRET}@127.0.0.1:8554/$stream_path"

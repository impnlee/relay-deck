#!/usr/bin/env bash
# Sends a DJI-like test feed (720p30 H.264 + AAC) to impnlee Relay Deck.
# Usage: npm run test-signal [seconds] [path]
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
FFMPEG="${FFMPEG_PATH:-$ROOT/bin/ffmpeg}"
DURATION="${1:-60}"
TARGET_PATH="${2:-live/drone}"
HOST="${RELAY_HOST:-127.0.0.1}"
PORT="${RELAY_RTMP_PORT:-1935}"

if [[ ! -x "$FFMPEG" ]]; then
  echo "FFmpeg was not found at $FFMPEG. Run \"npm run setup\" first."
  exit 1
fi

exec "$FFMPEG" -hide_banner -loglevel warning -re \
  -f lavfi -i "testsrc2=size=1280x720:rate=30" \
  -f lavfi -i "sine=frequency=440:sample_rate=48000" \
  -c:v libx264 -preset ultrafast -profile:v main -pix_fmt yuv420p -g 30 \
  -b:v 2500k -maxrate 2500k -bufsize 5000k \
  -c:a aac -b:a 128k -ar 48000 -ac 2 \
  -t "$DURATION" -f flv "rtmp://$HOST:$PORT/$TARGET_PATH"

#!/usr/bin/env bash
# Renders the X cuts: high-quality Remotion pass (PNG frames), then the final
# H.264 / yuv420p (TV range) / ~9 Mbps / faststart encode for X.
# Usage: ./scripts/render.sh CA EN
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p out
for c in "$@"; do
  npx remotion render "Colzes-$c" "out/master-$c.mp4" --codec=h264 --crf=8 --image-format=png \
    --pixel-format=yuv420p --concurrency=4 --browser-executable="${CHROME:-/opt/pw-browsers/chromium}"
  ffmpeg -y -loglevel error -i "out/master-$c.mp4" -c:v libx264 -preset slow -profile:v high \
    -b:v 9M -maxrate 10M -bufsize 18M -pix_fmt yuv420p -color_range tv -r 60 -movflags +faststart -an \
    "out/colzes-x-launch-$c.mp4"
  echo "DONE $c"
done

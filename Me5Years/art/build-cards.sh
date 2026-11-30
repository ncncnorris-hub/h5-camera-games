#!/bin/sh
# Turns the full-size card art (assets/cards/*.png, 1024px) into the 512px JPEGs the game loads.
# Usage: sh Me5Years/art/build-cards.sh
set -e
dir="$(cd "$(dirname "$0")/../assets/cards" && pwd)"
for png in "$dir"/*.png; do
  [ -e "$png" ] || continue
  jpg="${png%.png}.jpg"
  sips -s format jpeg -s formatOptions 82 -Z 512 "$png" --out "$jpg" >/dev/null
  echo "$(basename "$jpg")  $(($(stat -f%z "$jpg") / 1024)) KB"
done

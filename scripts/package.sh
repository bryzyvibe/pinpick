#!/bin/sh
# Check the extension and pack it as dist/Pinpick-<version>.zip, with everything in a "pinpick" folder.
set -eu
cd "$(dirname "$0")/.."

for f in extension/*.js; do node --check "$f"; done
version=$(node -p "JSON.parse(require('fs').readFileSync('extension/manifest.json', 'utf8')).version")
grep -q "^## $version\$" CHANGELOG.md || { echo "Add $version to CHANGELOG.md first." >&2; exit 1; }

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cp -R extension "$tmp/pinpick"
mkdir -p dist
out="$PWD/dist/Pinpick-$version.zip"
rm -f "$out"
(cd "$tmp" && zip -qrX "$out" pinpick -x '*.DS_Store')
echo "dist/Pinpick-$version.zip"

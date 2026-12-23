#!/bin/sh
# Check the extension and pack it as dist/Pinpick-<version>.zip, with everything in a "pinpick" folder.
set -eu
cd "$(dirname "$0")/.."

for f in *.js sites/*.js; do node --check "$f"; done
version=$(node -p "JSON.parse(require('fs').readFileSync('manifest.json', 'utf8')).version")
grep -q "^## $version\$" CHANGELOG.md || { echo "Add $version to CHANGELOG.md first." >&2; exit 1; }

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir "$tmp/pinpick"
cp -R manifest.json ./*.js ./*.html icons sites vendor LICENSE "$tmp/pinpick/"
mkdir -p dist
out="$PWD/dist/Pinpick-$version.zip"
rm -f "$out"
(cd "$tmp" && zip -qrX "$out" pinpick -x '*.DS_Store')
echo "dist/Pinpick-$version.zip"

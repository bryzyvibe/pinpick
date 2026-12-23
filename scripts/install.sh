#!/bin/sh
# Copy the extension into the folders your browsers run it from, listed one per line in
# install-folders.txt (not in git). Pinpick reloads itself when the version number changed.
set -eu
cd "$(dirname "$0")/.."
[ -f install-folders.txt ] || { echo "List your browsers' Pinpick folders in install-folders.txt, one per line." >&2; exit 1; }

for f in *.js sites/*.js; do node --check "$f"; done
version_of() { node -p "JSON.parse(require('fs').readFileSync(process.argv[1], 'utf8')).version" "$1/manifest.json"; }
version=$(version_of .)

while IFS= read -r dir || [ -n "$dir" ]; do
  [ -n "$dir" ] || continue
  # Only ever write into a folder that already holds Pinpick, and never into a project folder.
  if ! grep -q '"short_name": "Pinpick"' "$dir/manifest.json" 2>/dev/null || [ -e "$dir/.git" ]; then
    echo "Skipped, not an installed Pinpick: $dir" >&2
    continue
  fi
  old=$(version_of "$dir")
  # The manifest goes last: a new version number there tells Pinpick everything else is ready.
  rsync -a ./*.js ./*.html icons sites vendor LICENSE "$dir/"
  cp manifest.json "$dir/manifest.json"
  rm -f "$dir/page-probe.js" "$dir/boards.js" # moved to sites/ in 1.11
  if [ "$old" = "$version" ]; then echo "$dir: $version again (reload it on the extensions page)"
  else echo "$dir: $old -> $version"; fi
done < install-folders.txt

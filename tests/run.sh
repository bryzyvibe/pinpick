#!/bin/sh
# Test Pinpick in throwaway headless Chromes, never in your own browser.
#   tests/run.sh                    every suite
#   tests/run.sh sounds x           just these
#   SRC=/path/to/copy tests/run.sh  test another copy of the extension
# Each suite has its own browser, profile and download folder, all in a temporary folder that is kept
# so you can look at the screenshots and output.
set -u
T=$(cd "$(dirname "$0")" && pwd)
SRC=${SRC:-$(dirname "$T")}
CHROME=${CHROME:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}
OUT=$(mktemp -d "${TMPDIR:-/tmp}/pinpick-tests.XXXXXX")
ALL="songs names dedupe-unit pinterest menu-a menu-b settings x youtube instagram-grid instagram-reel instagram-car instagram-reels sound-files picks sounds v119 dedupe"

suite() { # name port
  n=$1; port=$2; D=$OUT/$n; mkdir -p "$D/dl" "$D/prof/Default" "$D/ext"
  case $n in
    songs | names) node "$T/$n.cjs" "$SRC" > "$D/out.txt" 2>&1 || echo "FAIL  $n" >> "$D/out.txt"; return ;;
    dedupe-unit) node "$T/dedupe.cjs" "$SRC" > "$D/out.txt" 2>&1 || echo "FAIL  $n" >> "$D/out.txt"; return ;;
  esac
  (cd "$SRC" && cp -R manifest.json ./*.js ./*.html icons sites "$D/ext/"; [ ! -d vendor ] || cp -R vendor "$D/ext/")
  file=$n; only=; mute=--mute-audio
  case $n in
    instagram-*) file=instagram; only=${n#instagram-} ;;
    x | v119 | dedupe) export FAKE="$T/fake-x.html" ;;
    youtube) export FAKE="$T/fake-youtube.html" FAKE_URL='https://*.youtube.com/*' FAKE_PLAYER="$T/fake-youtube-player.json" ;;
    sounds) mute=--hide-scrollbars ;; # a muted browser gives the listener silence
  esac
  # Headless browsers can't answer a permission prompt, so optional sites are allowed from the start.
  case $n in
    pinterest | menu-*) ;;
    *) node -e "const f=require('fs'),p=process.argv[1],m=JSON.parse(f.readFileSync(p));m.host_permissions.push(...m.optional_host_permissions);delete m.optional_host_permissions;f.writeFileSync(p,JSON.stringify(m))" "$D/ext/manifest.json" ;;
  esac
  echo "{\"download\":{\"default_directory\":\"$D/dl\",\"prompt_for_download\":false}}" > "$D/prof/Default/Preferences"
  "$CHROME" --headless=new --remote-debugging-port="$port" --enable-unsafe-extension-debugging --user-data-dir="$D/prof" --no-first-run $mute about:blank > "$D/chrome.log" 2>&1 &
  c=$!
  node "$T/$file.mjs" "$D" "$port" $only > "$D/out.txt" 2>&1 &
  t=$!
  (sleep 75; kill $t && echo "FAIL  took too long" >> "$D/out.txt") > /dev/null 2>&1 &
  w=$!
  wait $t; kill $w $c 2> /dev/null; wait $c 2> /dev/null
}

port=9500; running=0; [ $# -gt 0 ] || set -- $ALL
for n in "$@"; do
  port=$((port + 1)); suite "$n" "$port" &
  running=$((running + 1)); [ $((running % 5)) -ne 0 ] || wait # at most five browsers at once
done 2> /dev/null
wait
bad=0
for n in "$@"; do
  f=$OUT/$n/out.txt; pass=$(grep -c PASS "$f"); echo "$n: $pass passed"
  if grep -E "FAIL|Error|EXC" "$f" | cut -c1-300 | sed 's/^/    /' | grep .; then bad=1; elif [ "$pass" = 0 ] && [ "$n" != names ]; then echo "    nothing ran, see $f"; bad=1; fi
done
echo "Output and screenshots: $OUT"
exit $bad

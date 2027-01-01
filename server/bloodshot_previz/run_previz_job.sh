#!/usr/bin/env bash
set -u

JOB_DIR="$1"
. "$JOB_DIR/job.env"
JOB_DIR_ABS="$(cd "$JOB_DIR" && pwd -P)"
cd "$REPO_DIR" || exit 2

FINAL_DONE=0
CANCELLED=0

write_status() {
  local st="$1" stg="$2" vd="$3" err="$4" pg="${5:-0}"
  local tmp="$JOB_DIR_ABS/status.json.tmp"
  printf '{"state":"%s","stage":"%s","video_done":%s,"progress":%s,"error":"%s"}' "$st" "$stg" "$vd" "$pg" "$err" > "$tmp"
  mv -f "$tmp" "$JOB_DIR_ABS/status.json"
}

copy_tail() {
  local logf="$1"
  if [ -f "$logf" ]; then tail -c 800 "$logf" > "$JOB_DIR_ABS/error_detail.txt"; fi
}

check_cancel() {
  if [ -f "$JOB_DIR_ABS/cancel" ]; then
    CANCELLED=1
    FINAL_DONE=1
    write_status "cancelled" "cancelled" 0 "" 0
    exit 0
  fi
}

trap 'if [ "$FINAL_DONE" -ne 1 ]; then write_status "error" "crashed" 0 "Worker exited unexpectedly" 0; fi' EXIT

echo $$ > "$JOB_DIR_ABS/pid.txt"
write_status "rendering" "build" 0 "" 68

SRC_DST="$BS_ROOT/src/examples/studies/flick_previz/main.blood"
SRC_CANON="$REPO_DIR/server/bloodshot_previz/flick_previz.blood.tpl"
BIN="$BS_ROOT/target/flick_previz"

NEED_BUILD=0
if [ ! -x "$BIN" ]; then NEED_BUILD=1; fi
if ! cmp -s "$SRC_CANON" "$SRC_DST" 2>/dev/null; then NEED_BUILD=1; fi

if [ "$NEED_BUILD" -eq 1 ]; then
  mkdir -p "$BS_ROOT/src/examples/studies/flick_previz"
  cp -f "$SRC_CANON" "$SRC_DST"
  (
    cd "$BS_ROOT" || exit 1
    env \
      PATH="$HOME/.local/opt/bs-deps/usr/bin:$HOME/.local/bin:$PATH" \
      BLOOD_CC="$HOME/.local/opt/bs-deps/cc" \
      LIBRARY_PATH="$HOME/.local/opt/bs-deps/usr/lib/x86_64-linux-gnu" \
      PKG_CONFIG_PATH="$HOME/.local/opt/bs-deps/usr/lib/x86_64-linux-gnu/pkgconfig" \
      BLOOD_CACHE_DIR="$HOME/.cache/bloodshot-flick" \
      BLOOD_JOBS=2 BLOOD_THREADS=2 \
      timeout 600 ./scripts/bloodshot build flick_previz
  ) > "$JOB_DIR_ABS/build.log" 2>&1
  if [ ! -x "$BIN" ]; then
    copy_tail "$JOB_DIR_ABS/build.log"
    FINAL_DONE=1
    write_status "error" "build" 0 "Bloodshot build failed — see build log tail" 0
    exit 1
  fi
  check_cancel
fi

LAST=$(( FRAMES - 1 ))
MID=$(( LAST / 2 ))
if [ "$LAST" -lt 1 ]; then LAST=1; MID=0; fi

mkdir -p "$JOB_DIR_ABS/stills"
write_status "rendering" "stills" 0 "" 72

(
  cd "$BS_ROOT" || exit 1
  env BLOODSHOT_TRACE=cpu BLOODSHOT_SPP=12 \
    timeout 600 ./target/flick_previz \
    --stills "$JOB_DIR_ABS/stills" --at "f0,f${MID},f${LAST}" \
    --size "${STILL_W}x${STILL_H}" --scale 1 \
    --params-json "$JOB_DIR_ABS/params.json" --json
) > "$JOB_DIR_ABS/stills.log" 2>&1

if [ ! -f "$JOB_DIR_ABS/stills/f0.png" ]; then
  copy_tail "$JOB_DIR_ABS/stills.log"
  FINAL_DONE=1
  write_status "error" "stills" 0 "Bloodshot still render failed — see stills log tail" 72
  exit 1
fi

check_cancel

VDONE=0
if [ "$RENDER_VIDEO" = "1" ]; then
  write_status "rendering" "video" 0 "" 85
  (
    cd "$BS_ROOT" || exit 1
    env BLOODSHOT_TRACE=cpu BLOODSHOT_SPP=4 \
      timeout 900 ./target/flick_previz \
      -o "$JOB_DIR_ABS/bs_raw.mp4" --from f0 --to "f${FRAMES}" \
      --size "${VID_W}x${VID_H}" --scale 1 --fps "$FPS" \
      --backend ffmpeg --no-audio --no-verify --shutter-samples 1 \
      --params-json "$JOB_DIR_ABS/params.json"
  ) > "$JOB_DIR_ABS/video.log" 2>&1

  if [ -f "$JOB_DIR_ABS/bs_raw.mp4" ]; then
    timeout 120 ffmpeg -y -loglevel error -i "$JOB_DIR_ABS/bs_raw.mp4" -an \
      -c:v libx264 -preset veryfast -crf 20 -pix_fmt yuv420p -movflags +faststart \
      "$JOB_DIR_ABS/bs_previz_silent.mp4" >> "$JOB_DIR_ABS/video.log" 2>&1
    rm -f "$JOB_DIR_ABS/bs_raw.mp4"
    if [ -f "$JOB_DIR_ABS/bs_previz_silent.mp4" ]; then VDONE=1; fi
  fi
fi

if [ "$VDONE" -eq 1 ]; then
  FINAL_DONE=1
  write_status "done" "done" 1 "" 100
else
  if [ "$RENDER_VIDEO" = "1" ]; then
    printf '%s' "Bloodshot motion clip render did not finish — keyframe stills and 3D Stage scene are ready." > "$JOB_DIR_ABS/error_detail.txt"
  fi
  FINAL_DONE=1
  write_status "done" "done" "$VDONE" "" 100
fi
exit 0

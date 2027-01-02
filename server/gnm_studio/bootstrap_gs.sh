#!/usr/bin/env bash
# One-time setup for native GNM Studio (PixelEasel engine, no ComfyUI):
# CPU-only torch, ai-edge-litert, Google GNM v4 head weights and GLR landmark model, then starts sidecar.
set -u

RT_DIR="data/gnm_studio_runtime"
STATUS_FILE="$RT_DIR/bootstrap_status.json"
PORT_FILE="$RT_DIR/sidecar.json"
MROOT="data/gnm_models/pixel_easel"
TDIR="data/gnm_models/torch_cpu"
ADIR="data/gnm_models/act_pydeps"

mkdir -p "$RT_DIR" "$MROOT" "$MROOT/glr_head_small" "$TDIR" "$ADIR" "data/media/gnm_studio/blobs"

write_st() {
  python3 - "$STATUS_FILE" "$1" "$2" "$3" "${4:-}" <<'PYEOF'
import json, os, sys
p, st, stage, prog, err = sys.argv[1:6]
tmp = p + '.tmp'
open(tmp, 'w').write(json.dumps({'state': st, 'stage': stage, 'progress': int(prog), 'error': err}))
os.replace(tmp, p)
PYEOF
}

download_file() {
  python3 - "$1" "$2" <<'PYEOF'
import sys, urllib.request, os, shutil
url, dst = sys.argv[1], sys.argv[2]
tmp = dst + '.part'
req = urllib.request.Request(url, headers={'User-Agent': 'FLICKLONG-GNMStudio/1.0'})
with urllib.request.urlopen(req, timeout=600) as r, open(tmp, 'wb') as f:
    shutil.copyfileobj(r, f, length=256*1024)
os.replace(tmp, dst)
PYEOF
}

# Remove broken glr_head_small symlink if present
if [ -L "$MROOT/glr_head_small" ] && [ ! -e "$MROOT/glr_head_small/model.tflite" ]; then
  rm -f "$MROOT/glr_head_small"
  mkdir -p "$MROOT/glr_head_small"
fi

if [ ! -s "$MROOT/gnm_head_v4.npz" ]; then
  write_st running "Downloading Google GNM v4 head model (54 MB)…" 5
  download_file "https://huggingface.co/google/gnm-v4/resolve/main/v4_0/gnm_head.npz" "$MROOT/gnm_head_v4.npz" || {
    write_st error "head_download" 0 "Could not download GNM v4 head model"; exit 1; }
fi
python3 - "$MROOT/gnm_head_v4.npz" <<'PYEOF' || { write_st error "head_checksum" 0 "GNM head checksum mismatch"; exit 1; }
import sys, hashlib
h = hashlib.sha256(open(sys.argv[1], 'rb').read()).hexdigest()
assert h == '89bfb586614cf9baf7afbbe552877d6e96ea9d1877117fb8d01ebca0b0a2fc44', h
PYEOF

if [ ! -s "$MROOT/glr_head_small/model.tflite" ] || [ ! -s "$MROOT/glr_head_small/metadata.json" ]; then
  write_st running "Downloading GNM landmark tracker (33 MB)…" 14
  download_file "https://huggingface.co/google/glr-v4/resolve/main/v4_0/tflite/glr_head_small/model.tflite" "$MROOT/glr_head_small/model.tflite" || {
    write_st error "glr_download" 0 "Could not download GLR model"; exit 1; }
  download_file "https://huggingface.co/google/glr-v4/resolve/main/v4_0/tflite/glr_head_small/metadata.json" "$MROOT/glr_head_small/metadata.json" || true
fi

write_st running "Checking Python runtimes…" 24
NEED_TORCH=0
if ! PYTHONPATH="$TDIR" python3 -c "import torch" >/dev/null 2>&1; then NEED_TORCH=1; fi
NEED_TFLITE=0
if ! PYTHONPATH="$ADIR" python3 -c "import ai_edge_litert.interpreter" >/dev/null 2>&1; then NEED_TFLITE=1; fi

if [ "$NEED_TORCH" = "1" ] || [ "$NEED_TFLITE" = "1" ]; then
  write_st running "Preparing pip installer…" 28
  TMP_PIP="/tmp/flk_gs_pip_$$"
  mkdir -p "$TMP_PIP"
  download_file "https://bootstrap.pypa.io/get-pip.py" "$TMP_PIP/get-pip.py" || {
    write_st error "pip_bootstrap" 0 "Could not download get-pip.py"; exit 1; }
  python3 "$TMP_PIP/get-pip.py" --target "$TMP_PIP/site" >/dev/null 2>&1 || {
    write_st error "pip_bootstrap" 0 "get-pip failed"; exit 1; }

  if [ "$NEED_TFLITE" = "1" ]; then
    write_st running "Installing ai-edge-litert into data/…" 34
    PYTHONPATH="$TMP_PIP/site" python3 -m pip install --target "$(pwd)/$ADIR" --no-cache-dir ai-edge-litert pillow > "$RT_DIR/pip_tflite.log" 2>&1 || {
      write_st error "pip_tflite" 0 "ai-edge-litert install failed — see pip_tflite.log"; exit 1; }
  fi
  if [ "$NEED_TORCH" = "1" ]; then
    write_st running "Installing CPU-only PyTorch (~185 MB, one-time, into data/)…" 45
    PYTHONPATH="$TMP_PIP/site" python3 -m pip install --target "$(pwd)/$TDIR" \
      --index-url https://download.pytorch.org/whl/cpu --extra-index-url https://pypi.org/simple \
      --no-cache-dir "torch==2.16.0+cpu" > "$RT_DIR/pip_torch.log" 2>&1 || {
      write_st error "pip_torch" 0 "CPU PyTorch install failed — see pip_torch.log"; exit 1; }
  fi
fi

write_st running "Starting GNM Studio local engine…" 90
nohup setsid python3 "server/gnm_studio/service.py" --port-file "$PORT_FILE" > "$RT_DIR/sidecar.log" 2>&1 < /dev/null &

for i in $(seq 1 40); do
  sleep 0.5
  if [ -s "$PORT_FILE" ]; then
    write_st done "ready" 100 ""
    exit 0
  fi
done

write_st error "sidecar_start" 90 "GNM Studio sidecar did not start — see data/gnm_studio_runtime/sidecar.log"
exit 1

"""Finds Google's model files, or downloads them once into ComfyUI/models/gnm."""
from __future__ import annotations

import hashlib
import os
import shutil
import urllib.request
from pathlib import Path

# FLICKLONG adaptation: CWD-relative gitignored model directory (overridable via env for isolated runs)
ROOT = Path(os.environ.get("FLICK_GNM_STUDIO_MODELS", "data/gnm_models/pixel_easel"))

HF = "https://huggingface.co/google/"
FILES = {
    "head": ("gnm_head_v4.npz", HF + "gnm-v4/resolve/main/v4_0/gnm_head.npz", "89bfb586614cf9baf7afbbe552877d6e96ea9d1877117fb8d01ebca0b0a2fc44", "54 MB"),
    "points_small": ("glr_head_small/model.tflite", HF + "glr-v4/resolve/main/v4_0/tflite/glr_head_small/model.tflite", None, "33 MB"),
    "points_small_info": ("glr_head_small/metadata.json", HF + "glr-v4/resolve/main/v4_0/tflite/glr_head_small/metadata.json", None, "small"),
    "points_large": ("glr_head_large/model.tflite", HF + "glr-v4/resolve/main/v4_0/tflite/glr_head_large/model.tflite", None, "1.6 GB"),
    "points_large_info": ("glr_head_large/metadata.json", HF + "glr-v4/resolve/main/v4_0/tflite/glr_head_large/metadata.json", None, "small"),
}


def path(key) -> Path:
    return ROOT / FILES[key][0]


def ready(key) -> bool:
    return path(key).is_file()


def get(key, progress=None) -> Path:
    """The local file. Downloads it when it is missing."""
    name, url, sha, size = FILES[key]
    target = path(key)
    if target.is_file():
        return target
    target.parent.mkdir(parents=True, exist_ok=True)
    part = target.with_name(target.name + ".part")
    print(f"[PixelEasel GNM] Downloading {name} ({size}) ...", flush=True)
    try:
        digest = hashlib.sha256()
        with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "ComfyUI-PixelEasel"}), timeout=60) as r, open(part, "wb") as f:
            total, done = int(r.headers.get("Content-Length") or 0), 0
            while chunk := r.read(1 << 20):
                f.write(chunk)
                digest.update(chunk)
                done += len(chunk)
                if progress and total:
                    progress(done / total)
        if total and done != total:
            raise OSError("the download stopped early")
        if sha and digest.hexdigest() != sha:
            raise OSError("the file does not match Google's checksum")
        shutil.move(part, target)
    except Exception as e:
        part.unlink(missing_ok=True)
        raise RuntimeError(f"Could not download {name} ({e}).\n\nYou can do it by hand:\n1. Open {url}\n2. Save the file as {target}\n3. Run again.") from e
    return target

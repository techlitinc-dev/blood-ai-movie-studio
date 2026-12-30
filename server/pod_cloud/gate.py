"""Flick Minimax lane gate: authenticated front door to loopback ComfyUI plus volume helpers.

Routes under /flk/* (except unauthenticated coarse GET /flk/health) and proxied ComfyUI routes
require `Authorization: Bearer <FLK_TOKEN>` (constant-time compare, never ?token=).
Two clocks:
  - idle clock `last_seen`: real work only (never /flk/health, never X-FLK-Peek, never peek routes).
  - controller lease clock `last_controller_seen`: updated ONLY by POST /flk/heartbeat.

This module never terminates the host pod itself: in FLK_MODE=boot pod_boot.py runs this app in a
daemon thread in its own process and supervises idle/lease clocks; in sidecar/standalone mode it
simply serves and reports ages. Never uses shutil.rmtree on user paths (os.rmdir only for dirs).
"""
import asyncio
import errno
import hashlib
import hmac
import json
import os
import posixpath
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

try:
    from aiohttp import ClientSession, ClientTimeout, web
except ImportError:  # pragma: no cover - auto-bootstrap on bare pod images
    import subprocess
    subprocess.run([sys.executable, "-m", "pip", "install", "-q", "--break-system-packages", "aiohttp"], check=True)
    from aiohttp import ClientSession, ClientTimeout, web

_HERE = Path(__file__).resolve().parent
if str(_HERE) not in sys.path:
    sys.path.insert(0, str(_HERE))

import model_downloader  # noqa: E402

ALLOWED_CATEGORIES = {
    "loras", "diffusion_models", "unet", "checkpoints", "text_encoders", "clip",
    "vae", "latent_upscale_models", "upscale_models", "controlnet", "clip_vision",
}
PREPARE_ALLOWED_CATEGORIES = ALLOWED_CATEGORIES | {"model_patches"}
FORBIDDEN_SEGMENTS = {".s3compat_uploads", ".locks", ".upload_staging", "flick", ".trash"}
UPLOAD_ID_RE = re.compile(r"^[A-Za-z0-9_-]{8,64}$")
INPUT_UPLOAD_ID_RE = re.compile(r"^[A-Za-z0-9_-]{4,80}$")
UPLOAD_MIN_FREE_BYTES = 5 * (1024 ** 3)  # 5 GiB free reserve for manual upload chunks
MAX_RAW_CHUNK_BYTES = 64 * 1024 * 1024  # 64 MiB per raw chunk
MEDIA_UPLOAD_EXTS = {".mp4", ".mov", ".webm", ".mkv", ".mp3", ".wav", ".m4a", ".aac", ".ogg", ".flac"}
STREAM_CHUNK = 65536  # 64 KiB

STATUS_FILE = Path("/tmp/flk-status.json")
LORA_STATUS_FILE = Path("/tmp/flk-lora-status.json")
RESTART_FLAG_FILE = Path("/tmp/flk-restart.flag")

NEVER_IDLE_ROUTES = {
    ("GET", "/flk/status"),
    ("GET", "/flk/files"),
    ("POST", "/flk/heartbeat"),
    ("GET", "/flk/fetch"),
    ("GET", "/flk/lora/fetch"),
    ("GET", "/flk/lora/status"),
    ("GET", "/flk/loader-list"),
    ("GET", "/flk/upload/status"),
    ("GET", "/flk/verify"),
    ("POST", "/flk/fs/list"),
    ("GET", "/flk/prepare"),
}

LOADER_FIELDS = {
    "LoraLoaderModelOnly": "lora_name",
    "LoraLoader": "lora_name",
    "UNETLoader": "unet_name",
    "CLIPLoader": "clip_name",
    "VAELoader": "vae_name",
}

FETCH_PUBLIC_KEYS = ("state", "percent", "bytesDone", "bytesTotal", "speed", "detail", "error")
LORA_PUBLIC_KEYS = ("state", "job_key", "percent", "bytesDone", "bytesTotal", "speed", "error", "rel_path", "sha256", "rel_folder")

HOP_HEADERS = {
    "connection", "keep-alive", "proxy-authenticate", "proxy-authorization", "te",
    "trailers", "transfer-encoding", "upgrade", "host", "content-length", "proxy-connection",
}
PROXY_STRIP_HEADERS = HOP_HEADERS | {"authorization", "origin", "referer"}


def safe_volume_rel(rel, volume_mount=None, require_models=True, require_category=True, allow_root=False, allow_trailing=False, require_safetensors=False):
    """Validate relative volume path + realpath containment + no symlink components under models/."""
    vm = volume_mount or STATE.volume_mount
    if not isinstance(rel, str) or not rel or len(rel) > 512:
        raise ValueError("invalid path")
    if "\\" in rel or rel.startswith("/"):
        raise ValueError("invalid path")
    for ch in rel:
        if ord(ch) < 32 or ord(ch) == 127:
            raise ValueError("control char in path")
    if rel.endswith("/"):
        if not allow_trailing:
            raise ValueError("trailing slash on file path")
        rel = rel.rstrip("/")
        if not rel:
            raise ValueError("empty path")
    segments = rel.split("/")
    for seg in segments:
        if not seg or seg in (".", "..") or len(seg) > 180:
            raise ValueError("invalid path segment")
        if seg in FORBIDDEN_SEGMENTS or seg.startswith("."):
            raise ValueError("forbidden path segment")
    if require_models:
        if segments[0] != "models":
            raise ValueError("path must be under models/")
        if len(segments) < 2:
            if not allow_root:
                raise ValueError("path must include model category")
        elif require_category and segments[1] not in ALLOWED_CATEGORIES:
            raise ValueError("unsupported model category")
    if require_safetensors and not rel.lower().endswith(".safetensors"):
        raise ValueError("only .safetensors files allowed")

    vm_real = os.path.realpath(vm)
    models_real = os.path.realpath(os.path.join(vm_real, "models"))
    abs_path = os.path.join(vm, *segments)

    cur = vm
    for seg in segments:
        cur = os.path.join(cur, seg)
        if os.path.islink(cur):
            raise ValueError("symlink component in path")

    rp = os.path.realpath(abs_path)
    inside = rp.startswith(models_real + os.sep) or (allow_root and rp == models_real and segments == ["models"])
    if not inside:
        raise ValueError("path escapes models directory")
    return Path(abs_path)


def safe_models_path(rel, volume_mount=None, require_safetensors=False, allow_root=False, allow_trailing=False):
    return safe_volume_rel(
        rel,
        volume_mount=volume_mount,
        require_models=True,
        require_category=True,
        allow_root=allow_root,
        allow_trailing=allow_trailing,
        require_safetensors=require_safetensors,
    )


def safe_lora_target(rel_folder, file_name, volume_mount=None):
    if not isinstance(file_name, str) or not file_name or "/" in file_name or "\\" in file_name:
        raise ValueError("invalid file_name")
    if not file_name.lower().endswith(".safetensors"):
        raise ValueError("file_name must end .safetensors")
    if not isinstance(rel_folder, str) or "\\" in rel_folder:
        raise ValueError("invalid rel_folder")
    folder_clean = rel_folder.rstrip("/") if rel_folder else ""
    rel_under_loras = posixpath.join(folder_clean, file_name) if folder_clean else file_name
    full_rel = f"models/loras/{rel_under_loras}"
    abs_path = safe_models_path(full_rel, volume_mount=volume_mount, require_safetensors=True)
    return abs_path, folder_clean, rel_under_loras


def _atomic_json(path, obj):
    try:
        model_downloader.atomic_write_json(path, obj)
    except OSError:
        pass


def render_extra_model_paths(template_path, out_path, volume_mount):
    text = Path(template_path).read_text(encoding="utf-8")
    pattern = re.compile(r"(?m)^(\s*base_path:\s*).*$")
    rendered, n = pattern.subn(lambda m: m.group(1) + str(volume_mount).rstrip("/"), text, count=1)
    if n == 0:
        raise ValueError("extra_model_paths.yaml template missing base_path")
    Path(out_path).write_text(rendered, encoding="utf-8")
    return Path(out_path)


class GateState:
    def __init__(self, token, volume_mount="/workspace", port=8189, idle_seconds=1200, lease_seconds=1200, setup_limit=10800, mode="boot", comfy_upstream="http://127.0.0.1:8188"):
        if not token:
            raise ValueError("FLK_TOKEN must be non-empty")
        self.token = token
        self.volume_mount = volume_mount or "/workspace"
        self.port = int(port)
        self.idle_seconds = float(idle_seconds)
        self.lease_seconds = float(lease_seconds)
        self.setup_limit = float(setup_limit)
        self.mode = mode or "boot"
        self.comfy_upstream = (comfy_upstream or "http://127.0.0.1:8188").rstrip("/")
        self.lock = threading.RLock()
        now = time.time()
        self.started_at = now
        self.last_seen = now
        self.last_controller_seen = now
        self.last_progress_at = now
        self.last_idle_touch = now
        self.ready_reached = False
        self.status = {
            "stage": "booting",
            "detail": "gate starting",
            "percent": 0,
            "bytesDone": 0,
            "bytesTotal": 0,
            "speed": 0.0,
            "eta": None,
            "updated_at": now,
        }
        self.fetch = {"state": "idle", "percent": 0, "bytesDone": 0, "bytesTotal": 0, "speed": 0.0, "detail": "", "error": ""}
        self.fetch_ids = []
        self.lora_fetch = {
            "state": "idle", "job_key": "", "percent": 0, "bytesDone": 0, "bytesTotal": 0,
            "speed": 0.0, "error": "", "rel_path": "", "sha256": "", "rel_folder": "",
        }
        self.verifies = {}
        self.commits = {}
        self.prepare = {
            "state": "idle", "percent": 0, "stage": "", "detail": "", "error": "", "restarted": False,
        }
        self.prepare_task = None
        self._ops = 0
        self._upload_locks = {}
        self._queue_cache_at = 0.0
        self._queue_busy_cache = False
        try:
            os.makedirs(os.path.join(self.volume_mount, "models"), exist_ok=True)
        except OSError:
            pass

    @classmethod
    def from_env(cls):
        return cls(
            token=os.environ.get("FLK_TOKEN", ""),
            volume_mount=os.environ.get("VOLUME_MOUNT", "/workspace"),
            port=int(os.environ.get("FLK_GATE_PORT", "8189")),
            idle_seconds=float(os.environ.get("FLK_IDLE_SECONDS", "1200")),
            lease_seconds=float(os.environ.get("FLK_CONTROLLER_LEASE_SECONDS", "1200")),
            setup_limit=float(os.environ.get("FLK_SETUP_LIMIT_SECONDS", "10800")),
            mode=os.environ.get("FLK_MODE", "boot"),
            comfy_upstream=os.environ.get("FLK_COMFY_UPSTREAM", "http://127.0.0.1:8188"),
        )

    def touch_last_seen(self):
        with self.lock:
            self.last_seen = time.time()

    def touch_progress(self):
        now = time.time()
        with self.lock:
            self.last_progress_at = now
            if now - self.last_idle_touch >= 5.0:
                self.last_seen = now
                self.last_idle_touch = now

    def touch_controller(self):
        with self.lock:
            self.last_controller_seen = time.time()

    def mark_ready(self):
        with self.lock:
            now = time.time()
            self.last_seen = now
            self.last_idle_touch = now
            self.ready_reached = True

    def op_begin(self):
        with self.lock:
            self._ops += 1

    def op_end(self):
        with self.lock:
            self._ops = max(0, self._ops - 1)

    def uploads_active(self):
        with self.lock:
            return self._ops

    def upload_lock(self, upload_id):
        with self.lock:
            lk = self._upload_locks.get(upload_id)
            if lk is None:
                lk = threading.Lock()
                self._upload_locks[upload_id] = lk
            return lk

    def set_status(self, stage, detail=None, percent=None, **extra):
        with self.lock:
            st = self.status
            old_stage = st.get("stage")
            st["stage"] = stage
            if detail is not None:
                st["detail"] = str(detail)
            if percent is not None:
                st["percent"] = percent
            for k, v in extra.items():
                st[k] = v
            st["updated_at"] = time.time()
            if stage in ("booting", "installing", "models", "starting") and old_stage != stage:
                self.last_progress_at = time.time()
            snap = dict(st)
        _atomic_json(STATUS_FILE, snap)
        if stage == "ready" and not self.ready_reached:
            self.mark_ready()
        print(f"[flk-gate] {stage}: {str(detail or '')[:200]}", flush=True)
        return snap

    def status_snapshot(self):
        with self.lock:
            return dict(self.status)

    def fetch_snapshot(self):
        with self.lock:
            return {k: self.fetch.get(k) for k in FETCH_PUBLIC_KEYS}

    def lora_snapshot(self):
        with self.lock:
            return {k: self.lora_fetch.get(k) for k in LORA_PUBLIC_KEYS}

    def queue_busy(self, force=False, timeout=2.0):
        now = time.time()
        if not force and now - self._queue_cache_at < 1.5:
            return self._queue_busy_cache
        busy = False
        try:
            with urllib.request.urlopen(self.comfy_upstream + "/queue", timeout=timeout) as r:
                if r.status == 200:
                    q = json.loads(r.read().decode("utf-8", "replace"))
                    busy = bool(q.get("queue_running") or q.get("queue_pending"))
        except Exception:
            busy = False
        self._queue_cache_at = time.time()
        self._queue_busy_cache = busy
        return busy


def _initial_state():
    tok = os.environ.get("FLK_TOKEN") or "unconfigured"
    return GateState(
        token=tok,
        volume_mount=os.environ.get("VOLUME_MOUNT", "/workspace"),
        port=int(os.environ.get("FLK_GATE_PORT", "8189")),
        idle_seconds=float(os.environ.get("FLK_IDLE_SECONDS", "1200")),
        lease_seconds=float(os.environ.get("FLK_CONTROLLER_LEASE_SECONDS", "1200")),
        setup_limit=float(os.environ.get("FLK_SETUP_LIMIT_SECONDS", "10800")),
        mode=os.environ.get("FLK_MODE", "boot"),
        comfy_upstream=os.environ.get("FLK_COMFY_UPSTREAM", "http://127.0.0.1:8188"),
    )


STATE = _initial_state()


def set_status(stage, detail=None, percent=None, **extra):
    return STATE.set_status(stage, detail=detail, percent=percent, **extra)


def mark_ready():
    STATE.mark_ready()


def commit_state_path(upload_id):
    return Path(f"/tmp/flk-upload-state-{upload_id}.json")


def write_commit_state(upload_id, st):
    with STATE.lock:
        STATE.commits[upload_id] = dict(st)
    _atomic_json(commit_state_path(upload_id), st)


def read_commit_state(upload_id):
    with STATE.lock:
        if upload_id in STATE.commits:
            return dict(STATE.commits[upload_id])
    try:
        p = commit_state_path(upload_id)
        if p.is_file():
            data = json.loads(p.read_text(encoding="utf-8"))
            if isinstance(data, dict) and data.get("state"):
                st = {
                    "state": data.get("state", "idle"),
                    "sha256": data.get("sha256", ""),
                    "size_bytes": int(data.get("size_bytes") or 0),
                    "error": data.get("error", ""),
                }
                with STATE.lock:
                    STATE.commits[upload_id] = st
                return dict(st)
    except (OSError, ValueError):
        pass
    return {"state": "idle", "sha256": "", "size_bytes": 0, "error": ""}


def write_lora_status_file():
    snap = STATE.lora_snapshot()
    _atomic_json(LORA_STATUS_FILE, {
        "state": snap["state"],
        "job_key": snap["job_key"],
        "percent": snap["percent"],
        "bytes_done": snap["bytesDone"],
        "bytes_total": snap["bytesTotal"],
        "bytesDone": snap["bytesDone"],
        "bytesTotal": snap["bytesTotal"],
        "speed": snap["speed"],
        "error": snap["error"],
        "rel_path": snap["rel_path"],
        "rel_folder": snap["rel_folder"],
        "sha256": snap["sha256"],
    })


def _run_model_fetch(ids, hf_token):
    try:
        cloud = model_downloader.load_cloud(_HERE / "cloud.json")
        cat = model_downloader.catalog(cloud)
        entries = [cat[i] for i in ids if i in cat]

        def cb(ev):
            with STATE.lock:
                STATE.fetch.update({
                    "percent": int(ev.get("percent") or 0),
                    "bytesDone": int(ev.get("bytesDone") or 0),
                    "bytesTotal": int(ev.get("bytesTotal") or 0),
                    "speed": float(ev.get("speed") or 0.0),
                    "detail": str(ev.get("detail") or ""),
                    "error": "",
                })
            if ev.get("state") in ("downloading", "checking", "waiting_lock") or ev.get("file_got"):
                STATE.touch_progress()

        model_downloader.download_models(entries, os.path.join(STATE.volume_mount, "models"), token=hf_token, progress=cb, volume_mount=STATE.volume_mount)
        with STATE.lock:
            STATE.fetch.update({
                "state": "done", "percent": 100,
                "bytesDone": STATE.fetch.get("bytesTotal") or 0,
                "bytesTotal": STATE.fetch.get("bytesTotal") or 0,
                "speed": 0.0, "detail": "all requested models ready", "error": "",
            })
        STATE.touch_last_seen()
    except Exception as e:
        msg = model_downloader.redact_token(str(e) or type(e).__name__, hf_token)[:600]
        if model_downloader.is_volume_full_error(e) and "volume_full" not in msg:
            free = shutil.disk_usage(STATE.volume_mount).free
            msg = model_downloader.volume_full_message(0, free)
        with STATE.lock:
            STATE.fetch.update({"state": "error", "speed": 0.0, "error": msg, "detail": msg})
        STATE.touch_last_seen()


def _run_lora_fetch(job_key, version_id, site, rel_folder, file_name, dest, expected_size, sha256, token, rel_path):
    last_file_report = [0.0]

    def cb(ev):
        with STATE.lock:
            STATE.lora_fetch.update({
                "percent": int(ev.get("percent") or 0),
                "bytesDone": int(ev.get("bytesDone") or 0),
                "bytesTotal": int(ev.get("bytesTotal") or 0),
                "speed": float(ev.get("speed") or 0.0),
            })
        STATE.touch_progress()
        now = time.time()
        if now - last_file_report[0] >= 0.5:
            last_file_report[0] = now
            write_lora_status_file()

    try:
        lock_root = os.path.join(STATE.volume_mount, ".locks", "models")
        res = model_downloader.download_civitai(
            str(dest),
            version_id=version_id,
            site=site,
            token=token,
            expected_size=expected_size,
            sha256=sha256,
            rel_folder=rel_folder,
            file_name=file_name,
            progress=cb,
            lock_root=lock_root,
            volume_mount=STATE.volume_mount,
        )
        sz = int(res.get("size_bytes") or 0)
        with STATE.lock:
            STATE.lora_fetch.update({
                "state": "done", "percent": 100, "bytesDone": sz, "bytesTotal": max(sz, expected_size),
                "speed": 0.0, "error": "", "rel_path": rel_path, "sha256": res.get("sha256", ""), "rel_folder": rel_folder,
            })
        STATE.touch_last_seen()
        write_lora_status_file()
    except Exception as e:
        msg = model_downloader.redact_token(str(e) or type(e).__name__, token)[:600]
        if model_downloader.is_volume_full_error(e) and "volume_full" not in msg:
            free = shutil.disk_usage(STATE.volume_mount).free
            msg = model_downloader.volume_full_message(0, free)
        with STATE.lock:
            STATE.lora_fetch.update({"state": "error", "speed": 0.0, "error": msg})
        write_lora_status_file()
        STATE.touch_last_seen()


def _commit_worker(upload_id, part_path, target_abs, overwrite, expected_sha):
    try:
        write_commit_state(upload_id, {"state": "verifying", "sha256": "", "size_bytes": 0, "error": ""})
        part = Path(part_path)
        if not part.is_file():
            raise RuntimeError("part_not_found")

        def on_chunk(_n):
            STATE.touch_progress()

        digest = model_downloader.sha256_file(part, chunk_size=4 << 20, on_progress=on_chunk)
        if expected_sha and digest.lower() != expected_sha.lower():
            raise RuntimeError("sha256_mismatch")
        target = Path(target_abs)
        target.parent.mkdir(parents=True, exist_ok=True)
        if target.exists() and not overwrite:
            raise FileExistsError("file_exists")
        write_commit_state(upload_id, {"state": "moving", "sha256": digest, "size_bytes": part.stat().st_size, "error": ""})
        os.replace(part, target)
        model_downloader.write_sha_sidecar(target, digest)
        try:
            Path(str(part) + ".json").unlink(missing_ok=True)
        except OSError:
            pass
        write_commit_state(upload_id, {"state": "done", "sha256": digest, "size_bytes": target.stat().st_size, "error": ""})
        STATE.touch_last_seen()
    except Exception as e:
        if isinstance(e, FileExistsError):
            code = "file_exists"
        elif isinstance(e, OSError) and model_downloader.is_volume_full_error(e):
            free = shutil.disk_usage(STATE.volume_mount).free
            code = model_downloader.volume_full_message(0, free)
        else:
            code = model_downloader.redact_token(str(e) or type(e).__name__)[:300]
        size_b = 0
        try:
            if os.path.isfile(part_path):
                size_b = os.path.getsize(part_path)
        except OSError:
            pass
        write_commit_state(upload_id, {"state": "error", "sha256": "", "size_bytes": size_b, "error": code})
    finally:
        STATE.op_end()


def _verify_worker(rel_path, abs_path):
    try:
        digest = model_downloader.sha256_file(abs_path, chunk_size=4 << 20, on_progress=lambda _n: STATE.touch_progress())
        model_downloader.write_sha_sidecar(abs_path, digest)
        with STATE.lock:
            STATE.verifies[rel_path] = {"state": "done", "path": rel_path, "sha256": digest}
        STATE.touch_last_seen()
    except Exception as e:
        msg = model_downloader.redact_token(str(e) or type(e).__name__)[:300]
        with STATE.lock:
            STATE.verifies[rel_path] = {"state": "error", "path": rel_path, "sha256": "", "error": msg}
    finally:
        STATE.op_end()


def _json_error(msg, status=400, **extra):
    body = {"error": msg}
    body.update(extra)
    return web.json_response(body, status=status)


async def _json_body(req):
    try:
        data = await req.json()
    except Exception:
        return None
    return data if isinstance(data, dict) else None


class _PrepareBadRequest(ValueError):
    def __init__(self, code, detail):
        super().__init__(detail)
        self.code = code
        self.detail = detail


def _parse_offset(raw):
    if isinstance(raw, bool) or raw is None or raw == "":
        raise ValueError("invalid offset")
    try:
        off = int(str(raw), 10)
    except (TypeError, ValueError):
        raise ValueError("invalid offset") from None
    if off < 0:
        raise ValueError("invalid offset")
    return off


def _write_chunk_at(path, offset, data):
    fd = os.open(str(path), os.O_RDWR | os.O_CREAT, 0o644)
    try:
        cur = int(os.fstat(fd).st_size)
        if offset > cur:
            return 409, cur, cur
        os.lseek(fd, offset, os.SEEK_SET)
        view = memoryview(data)
        written = 0
        while written < len(view):
            written += os.write(fd, view[written:])
        os.fsync(fd)
        new_size = int(os.fstat(fd).st_size)
        return 200, new_size, cur
    finally:
        os.close(fd)


def _model_upload_target(raw_path):
    if not isinstance(raw_path, str) or not raw_path.strip():
        return None, (400, {"error": "invalid_model_path"})
    rel = raw_path.strip()
    if not rel.lower().endswith(".safetensors"):
        return None, (400, {"error": "unsafe_extension", "detail": "only .safetensors model weights are allowed"})
    full_rel = rel if rel.startswith("models/") else f"models/{rel}"
    try:
        target = safe_models_path(full_rel, require_safetensors=True)
    except ValueError as e:
        return None, (400, {"error": str(e) or "invalid_model_path"})
    return target, None


def _is_https_url(url):
    if not isinstance(url, str) or not url or "file://" in url.lower():
        return False
    try:
        u = urllib.parse.urlsplit(url)
    except ValueError:
        return False
    return u.scheme.lower() == "https" and bool(u.hostname)


def _prepare_snapshot():
    with STATE.lock:
        return dict(STATE.prepare)


def _set_prepare(**kw):
    with STATE.lock:
        STATE.prepare.update(kw)
    STATE.touch_progress()


def _validate_prepare_body(body):
    if not isinstance(body, dict):
        raise _PrepareBadRequest("invalid_json", "JSON body object required")
    raw_packs = body.get("packs", [])
    raw_models = body.get("models", [])
    if raw_packs is None:
        raw_packs = []
    if raw_models is None:
        raw_models = []
    if not isinstance(raw_packs, list) or not isinstance(raw_models, list):
        raise _PrepareBadRequest("invalid_prepare", "packs and models must be lists")

    packs = []
    seen_dirs = set()
    for item in raw_packs:
        if not isinstance(item, dict):
            raise _PrepareBadRequest("bad_pack", "each pack must be an object")
        d = item.get("dir") or item.get("id")
        if (
            not isinstance(d, str) or not d or len(d) > 120
            or d in (".", "..") or ".." in d or "/" in d or "\\" in d or d.startswith(".")
            or not re.fullmatch(r"[A-Za-z0-9_.-]+", d)
        ):
            raise _PrepareBadRequest("bad_pack_dir", f"invalid pack dir name: {d!r}")
        if d in ("ComfyUI-IV-Studio", "ComfyUI-Viggle-Remake"):
            raise _PrepareBadRequest("bad_pack_dir", f"proprietary pack dir is not allowed: {d}")
        git_url = item.get("git") or item.get("url")
        if not _is_https_url(git_url):
            raise _PrepareBadRequest("bad_pack_url", f"pack {d}: git/url must be an https:// URL (file:// is not allowed)")
        commit = str(item.get("commit") or "").strip()
        if commit and not re.fullmatch(r"[0-9a-fA-F]{7,64}", commit):
            raise _PrepareBadRequest("bad_pack_commit", f"pack {d}: commit must be a hex sha or omitted")
        if d not in seen_dirs:
            seen_dirs.add(d)
            packs.append({"dir": d, "git": git_url, "commit": commit})

    models = []
    for item in raw_models:
        if not isinstance(item, dict):
            raise _PrepareBadRequest("bad_model", "each model must be an object")
        folder = item.get("folder")
        if not isinstance(folder, str) or not folder or "\\" in folder:
            raise _PrepareBadRequest("bad_model_folder", f"invalid model folder: {folder!r}")
        folder_clean = folder.strip("/")
        segs = folder_clean.split("/")
        if (
            not folder_clean or any(not s or s in (".", "..") or s.startswith(".") for s in segs)
            or ".." in folder_clean or segs[0] not in PREPARE_ALLOWED_CATEGORIES
            or any(s in FORBIDDEN_SEGMENTS for s in segs)
        ):
            raise _PrepareBadRequest("bad_model_folder", f"invalid or unsupported model folder: {folder!r}")
        fname = item.get("match") or item.get("name")
        if (
            not isinstance(fname, str) or not fname or len(fname) > 200
            or "/" in fname or "\\" in fname or ".." in fname or fname.startswith(".")
            or any(ord(ch) < 32 or ord(ch) == 127 for ch in fname)
        ):
            raise _PrepareBadRequest("bad_model_name", f"invalid model filename: {fname!r}")
        low = fname.lower()
        if not (low.endswith(".safetensors") or low.endswith(".gguf")):
            raise _PrepareBadRequest("unsafe_extension", f"model filename must be .safetensors (or .gguf), got {fname!r}")
        url = item.get("url")
        if not _is_https_url(url):
            raise _PrepareBadRequest("bad_model_url", f"model {fname}: url must be https:// (file:// and non-https URLs are rejected)")
        try:
            size = int(item.get("size") or 0)
        except (TypeError, ValueError):
            raise _PrepareBadRequest("bad_model_size", f"model {fname}: size must be an integer") from None
        if isinstance(item.get("size"), bool) or size < 0:
            raise _PrepareBadRequest("bad_model_size", f"model {fname}: size must be >= 0")
        sha = str(item.get("sha256") or "").strip().lower()
        if sha and not re.fullmatch(r"[0-9a-f]{64}", sha):
            raise _PrepareBadRequest("bad_model_sha256", f"model {fname}: sha256 must be 64 hex chars or empty")
        models.append({
            "id": str(item.get("id") or fname),
            "label": str(item.get("label") or fname),
            "folder": folder_clean,
            "match": fname,
            "url": url,
            "size": size,
            "sha256": sha,
        })

    hf_token = body.get("hf") or os.environ.get("HF_TOKEN") or ""
    hf_token = str(hf_token) if hf_token else ""
    return packs, models, hf_token


def _find_uv_bin():
    w = shutil.which("uv")
    if w:
        return w
    local_uv = Path.home() / ".local" / "bin" / "uv"
    if local_uv.exists():
        return str(local_uv)
    return None


def _prepare_models_sync(models, hf_token):
    if not models:
        return
    models_root = Path(STATE.volume_mount) / "models"
    models_root.mkdir(parents=True, exist_ok=True)
    models_root_real = os.path.realpath(str(models_root))
    total_size = sum(int(m.get("size") or 0) for m in models)
    count = len(models)
    all_sized = total_size > 0 and all(int(x.get("size") or 0) > 0 for x in models)
    completed_size = 0

    for idx, m in enumerate(models):
        folder_path = models_root / m["folder"]
        real_folder = os.path.realpath(str(folder_path))
        if real_folder != models_root_real and not real_folder.startswith(models_root_real + os.sep):
            raise RuntimeError(f"model folder escapes models/: {m['folder']}")
        if os.path.islink(str(folder_path)):
            raise RuntimeError(f"symlink model folder refused: {m['folder']}")

        url = m["url"]
        tok = hf_token if (urllib.parse.urlsplit(url).hostname or "").lower() == "huggingface.co" else None
        esize = int(m.get("size") or 0)
        base_completed = completed_size

        def cb(ev, _m=m, _idx=idx, _esize=esize, _base=base_completed):
            ev_state = str(ev.get("state") or "downloading")
            got = int(ev.get("file_got") or 0)
            fsize = int(ev.get("file_size") or _esize or 0)
            if all_sized and _esize > 0:
                frac = min(1.0, (min(got, _esize) + _base) / float(total_size))
            else:
                inner = 1.0 if ev_state in ("done", "skipped") else (min(1.0, got / float(fsize)) if fsize > 0 else 0.0)
                frac = min(1.0, (_idx + inner) / float(max(1, count)))
            pct = int(min(80, max(0, frac * 80)))
            with STATE.lock:
                STATE.prepare.update({
                    "state": "running",
                    "percent": max(int(STATE.prepare.get("percent") or 0), pct),
                    "stage": "models",
                    "detail": f"{_m['match']} ({_idx + 1} of {count})",
                    "error": "",
                })
            if ev_state in ("downloading", "checking", "waiting_lock") or got:
                STATE.touch_progress()

        model_downloader.download_file(
            m, str(models_root), token=tok, progress=cb, volume_mount=STATE.volume_mount,
        )
        completed_size += esize
        frac_done = (completed_size / float(total_size)) if all_sized else ((idx + 1) / float(max(1, count)))
        with STATE.lock:
            pct = int(min(80, max(0, frac_done * 80)))
            STATE.prepare.update({"percent": max(int(STATE.prepare.get("percent") or 0), pct), "stage": "models"})
        STATE.touch_progress()


def _git_out(args, timeout=120):
    p = subprocess.run(["git"] + [str(a) for a in args], stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, timeout=timeout)
    if p.returncode != 0:
        raise RuntimeError(f"git {args[0]} failed ({p.returncode}): {(p.stderr or p.stdout or '').strip()[-240:]}")
    return (p.stdout or "").strip()


def _install_pack_requirements(pack_dir, venv_py):
    preq = Path(pack_dir) / "requirements.txt"
    if not preq.is_file():
        return
    filtered = model_downloader.requirements_without_torch(preq.read_text(encoding="utf-8"))
    if not filtered.strip():
        return
    if not Path(venv_py).exists():
        raise RuntimeError(f"pack venv python not found at {venv_py}")
    req_fd, req_name = tempfile.mkstemp(prefix="flk-pack-req-", suffix=".txt")
    os.close(req_fd)
    req_out = Path(req_name)
    try:
        req_out.write_text(filtered + "\n", encoding="utf-8")
        uv = _find_uv_bin()
        if uv:
            cmd = [uv, "pip", "install", "--python", str(venv_py), "-r", str(req_out)]
        else:
            cmd = [str(venv_py), "-m", "pip", "install", "-r", str(req_out)]
        p = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, timeout=2400)
        if p.returncode != 0:
            raise RuntimeError(f"pip requirements install failed: {(p.stderr or p.stdout or '').strip()[-300:]}")
    finally:
        try:
            req_out.unlink(missing_ok=True)
        except OSError:
            pass


def _prepare_packs_sync(packs):
    flick_root = Path(STATE.volume_mount) / "flick"
    custom_nodes = flick_root / "comfy" / "custom_nodes"
    venv_py = flick_root / "venv" / "bin" / "python"
    custom_nodes.mkdir(parents=True, exist_ok=True)
    packs_changed = False

    for idx, pack in enumerate(packs):
        d = pack["dir"]
        dest = custom_nodes / d
        _set_prepare(
            stage="packs",
            percent=min(85, 82 + int(idx * 3 / max(1, len(packs)))),
            detail=f"Checking node pack {d} ({idx + 1} of {len(packs)})",
        )
        if os.path.islink(str(dest)):
            raise RuntimeError(f"refusing symlink custom node dir: {d}")
        commit = pack.get("commit") or ""
        git_url = pack["git"]

        if dest.is_dir() and (dest / ".git").exists():
            cur_sha = _git_out(["-C", str(dest), "rev-parse", "HEAD"], timeout=60)
            if not commit or cur_sha.lower() == commit.lower():
                continue
            _git_out(["-C", str(dest), "fetch", "-q", "origin"], timeout=1200)
            _git_out(["-C", str(dest), "checkout", "-q", commit], timeout=300)
            _install_pack_requirements(dest, venv_py)
            packs_changed = True
            continue

        if dest.exists():
            raise RuntimeError(f"custom_nodes/{d} exists but is not a git checkout; refusing to overwrite")

        stage_root = Path(tempfile.mkdtemp(prefix="flk-pack-stage-"))
        stage_dest = stage_root / d
        try:
            _git_out(["clone", "-q", git_url, str(stage_dest)], timeout=1200)
            if commit:
                _git_out(["-C", str(stage_dest), "checkout", "-q", commit], timeout=300)
            if dest.exists():
                raise RuntimeError(f"custom_nodes/{d} appeared during install; refusing to overwrite")
            shutil.move(str(stage_dest), str(dest))
        finally:
            try:
                os.rmdir(stage_root)
            except OSError:
                pass
        _install_pack_requirements(dest, venv_py)
        packs_changed = True
    return packs_changed


def _record_required_packs(packs):
    rp_path = Path(STATE.volume_mount) / "flick" / "required_packs.json"
    existing = []
    try:
        if rp_path.is_file():
            data = json.loads(rp_path.read_text(encoding="utf-8"))
            if isinstance(data, list):
                existing = data
    except (OSError, ValueError):
        existing = []

    merged = []
    by_dir = {}
    for item in existing:
        if isinstance(item, dict) and isinstance(item.get("dir"), str):
            if item["dir"] not in by_dir:
                by_dir[item["dir"]] = len(merged)
                merged.append(dict(item))
        elif isinstance(item, str):
            key = "__str__:" + item
            if key not in by_dir:
                by_dir[key] = len(merged)
                merged.append(item)
    for p in packs:
        rec = {"dir": p["dir"], "git": p["git"], "commit": p.get("commit") or ""}
        if p["dir"] in by_dir and isinstance(merged[by_dir[p["dir"]]], dict):
            merged[by_dir[p["dir"]]] = rec
        else:
            by_dir[p["dir"]] = len(merged)
            merged.append(rec)
    model_downloader.atomic_write_json(rp_path, merged)


def _restart_comfy_and_wait():
    RESTART_FLAG_FILE.write_text(str(time.time()), encoding="utf-8")
    deadline = time.time() + 120.0
    flag_wait_deadline = time.time() + 25.0
    _set_prepare(stage="restarting", percent=92, detail="Restarting ComfyUI to load new node packs…")
    while time.time() < flag_wait_deadline:
        STATE.touch_progress()
        if not RESTART_FLAG_FILE.exists():
            time.sleep(3.0)
            break
        time.sleep(2.0)

    comfy_url = "http://127.0.0.1:8188/object_info"
    while time.time() < deadline:
        STATE.touch_progress()
        try:
            with urllib.request.urlopen(comfy_url, timeout=5) as r:
                if r.status == 200:
                    body = r.read()
                    try:
                        parsed = json.loads(body.decode("utf-8", "replace"))
                    except ValueError:
                        parsed = None
                    if isinstance(parsed, dict):
                        return True
        except Exception:
            pass
        time.sleep(2.0)
    raise RuntimeError("ComfyUI did not become ready on 127.0.0.1:8188/object_info within 120s after restart")


async def _run_prepare_async(packs, models, hf_token):
    try:
        STATE.touch_last_seen()
        if models:
            _set_prepare(stage="models", percent=0, detail="Downloading model weights…", error="")
            await asyncio.to_thread(_prepare_models_sync, models, hf_token)
        packs_changed = False
        if packs:
            packs_changed = await asyncio.to_thread(_prepare_packs_sync, packs)
        restarted = False
        if packs_changed:
            _record_required_packs(packs)
            restarted = await asyncio.to_thread(_restart_comfy_and_wait)
        with STATE.lock:
            STATE.prepare.update({
                "state": "done", "percent": 100, "stage": "done",
                "detail": "Workflow dependencies ready", "error": "", "restarted": bool(restarted),
            })
        STATE.touch_progress()
    except Exception as e:
        msg = model_downloader.redact_token(str(e) or type(e).__name__, hf_token)[:600]
        with STATE.lock:
            STATE.prepare.update({
                "state": "error", "stage": "error", "detail": msg, "error": msg,
                "restarted": bool(STATE.prepare.get("restarted", False)),
            })
        STATE.touch_progress()


def create_app(state=None):
    global STATE
    if state is not None:
        if not state.token:
            raise ValueError("FLK_TOKEN must be non-empty")
        STATE = state
    elif not STATE.token or STATE.token == "unconfigured":
        tok = os.environ.get("FLK_TOKEN", "")
        if not tok:
            raise RuntimeError("FLK_TOKEN environment variable is required and must be non-empty")
        STATE.token = tok

    app = web.Application(client_max_size=64 * 1024 * 1024, middlewares=[_make_middleware()])
    app["session_holder"] = None

    async def start_session(app_):
        app_["client_session"] = ClientSession(auto_decompress=False)

    async def close_session(app_):
        s = app_.get("client_session")
        if s is not None:
            await s.close()

    app.on_startup.append(start_session)
    app.on_cleanup.append(close_session)

    # --- gate routes ---
    async def health(req):
        st = STATE.status_snapshot()
        return web.json_response({
            "gate": "ok",
            "stage": st.get("stage", "booting"),
            "detail": st.get("detail", ""),
            "percent": st.get("percent", 0),
            "pod_id": os.environ.get("RUNPOD_POD_ID") or "",
            "fetch": STATE.fetch_snapshot(),
            "lora_fetch": STATE.lora_snapshot(),
        })

    async def heartbeat(req):
        STATE.touch_controller()
        return web.json_response({"ok": True})

    async def status(req):
        st = STATE.status_snapshot()
        try:
            du = shutil.disk_usage(STATE.volume_mount)
            free_b, total_b = int(du.free), int(du.total)
        except OSError:
            free_b, total_b = 0, 0
        busy = await asyncio.to_thread(STATE.queue_busy, False, 2.0)
        now = time.time()
        with STATE.lock:
            idle_age = max(0, int(now - STATE.last_seen))
            ctrl_age = max(0, int(now - STATE.last_controller_seen))
            uploads_n = STATE._ops
        return web.json_response({
            "gate": "ok",
            "stage": st.get("stage", "booting"),
            "detail": st.get("detail", ""),
            "percent": st.get("percent", 0),
            "free_bytes": free_b,
            "total_bytes": total_b,
            "idle_age_sec": idle_age,
            "controller_age_sec": ctrl_age,
            "queue_busy": bool(busy),
            "fetch": STATE.fetch_snapshot(),
            "lora_fetch": STATE.lora_snapshot(),
            "uploads_active": uploads_n,
        })

    async def files(req):
        models_dir = os.path.join(STATE.volume_mount, "models")
        out = {}

        def walk():
            if not os.path.isdir(models_dir):
                return
            for root, dirs, fnames in os.walk(models_dir, followlinks=False):
                dirs[:] = [d for d in dirs if not d.startswith(".") and not os.path.islink(os.path.join(root, d))]
                for fn in fnames:
                    if fn.startswith(".") or fn.endswith((".part", ".part.json", ".sha256", ".uploadpart")):
                        continue
                    full = os.path.join(root, fn)
                    try:
                        if os.path.islink(full) or not os.path.isfile(full):
                            continue
                        rel = os.path.relpath(full, models_dir).replace(os.sep, "/")
                        out[rel] = int(os.stat(full, follow_symlinks=False).st_size)
                    except OSError:
                        continue
        await asyncio.to_thread(walk)
        return web.json_response({"files": out})

    async def fetch_post(req):
        body = await _json_body(req)
        if body is None or not isinstance(body.get("ids"), list):
            return _json_error("ids list required", 400)
        raw_ids = body.get("ids") or []
        try:
            cloud = model_downloader.load_cloud(_HERE / "cloud.json")
        except Exception as e:
            return _json_error(f"manifest unavailable: {e}", 500)
        ids, unknown = model_downloader.resolve_model_ids(raw_ids, cloud)
        if unknown or not ids or not raw_ids:
            return _json_error(f"unknown models: {', '.join(unknown) if unknown else '(none asked)'}", 400)
        with STATE.lock:
            if STATE.fetch.get("state") == "running":
                return web.json_response({"state": "running", "ids": list(STATE.fetch_ids)}, status=409)
            STATE.fetch.update({"state": "running", "percent": 0, "bytesDone": 0, "bytesTotal": 0, "speed": 0.0, "detail": "queued", "error": ""})
            STATE.fetch_ids = list(ids)
        STATE.touch_last_seen()
        hf_token = body.get("hf") or os.environ.get("HF_TOKEN") or None
        if hf_token is not None:
            hf_token = str(hf_token)
        threading.Thread(target=_run_model_fetch, args=(ids, hf_token), daemon=True).start()
        return web.json_response({"state": "running", "ids": ids}, status=202)

    async def fetch_get(req):
        return web.json_response(STATE.fetch_snapshot())

    async def lora_post(req):
        body = await _json_body(req)
        if body is None:
            return _json_error("json body required", 400)
        site = body.get("site")
        if site not in ("safe", "mature"):
            return _json_error("site must be safe or mature", 400)
        vid = body.get("version_id")
        if isinstance(vid, bool):
            return _json_error("invalid version_id", 400)
        try:
            vid = int(vid)
        except (TypeError, ValueError):
            return _json_error("invalid version_id", 400)
        if vid <= 0:
            return _json_error("invalid version_id", 400)
        rel_folder = body.get("rel_folder", "")
        file_name = body.get("file_name", "")
        try:
            dest, folder_clean, rel_path = safe_lora_target(rel_folder, file_name)
        except ValueError as e:
            return _json_error(str(e) or "invalid lora path", 400)
        expected_size = body.get("expected_size") or 0
        try:
            expected_size = int(expected_size)
        except (TypeError, ValueError):
            return _json_error("invalid expected_size", 400)
        if expected_size < 0:
            return _json_error("invalid expected_size", 400)
        sha256 = str(body.get("sha256") or "").strip()
        if sha256 and not re.fullmatch(r"[0-9a-fA-F]{64}", sha256):
            return _json_error("sha256 must be 64 hex chars or empty", 400)
        token = str(body.get("token") or "")
        job_key = str(body.get("job_key") or vid)
        with STATE.lock:
            if STATE.lora_fetch.get("state") == "running":
                return web.json_response({"state": "running", "job_key": STATE.lora_fetch.get("job_key", "")}, status=409)
            STATE.lora_fetch.update({
                "state": "running", "job_key": job_key, "percent": 0, "bytesDone": 0, "bytesTotal": expected_size,
                "speed": 0.0, "error": "", "rel_path": "", "sha256": "", "rel_folder": folder_clean,
            })
        STATE.touch_last_seen()
        write_lora_status_file()
        threading.Thread(
            target=_run_lora_fetch,
            args=(job_key, vid, site, folder_clean, file_name, dest, expected_size, sha256.lower(), token, rel_path),
            daemon=True,
        ).start()
        return web.json_response({"state": "running", "job_key": job_key}, status=202)

    async def lora_get(req):
        return web.json_response(STATE.lora_snapshot())

    async def loader_list(req):
        wanted = req.query.get("class") or ""
        classes = [wanted] if wanted else list(LOADER_FIELDS.keys())
        result = {k: [] for k in LOADER_FIELDS}
        session = req.app["client_session"]

        async def fetch_one(cls_name):
            field = LOADER_FIELDS.get(cls_name)
            if field is None:
                if wanted and cls_name == wanted:
                    result[cls_name] = []
                return
            try:
                to = ClientTimeout(total=10, sock_connect=5, sock_read=10)
                async with session.get(STATE.comfy_upstream + f"/object_info/{cls_name}", timeout=to) as up:
                    if up.status != 200:
                        result[cls_name] = []
                        return
                    data = await up.json(content_type=None)
                field_spec = (((data.get(cls_name) or {}).get("input") or {}).get("required") or {}).get(field) or []
                opts = field_spec[0] if isinstance(field_spec, list) and field_spec and isinstance(field_spec[0], list) else []
                result[cls_name] = [x for x in opts if isinstance(x, str)]
            except Exception:
                result[cls_name] = []

        if wanted and wanted not in LOADER_FIELDS:
            return web.json_response(result)
        await asyncio.gather(*(fetch_one(c) for c in classes))
        return web.json_response(result)

    # --- filesystem browser routes (never shutil.rmtree) ---
    async def fs_list(req):
        body = await _json_body(req) or {}
        path = body.get("path") or "models/loras"
        show_all = bool(body.get("show_all", False))
        try:
            abs_dir = safe_volume_rel(path, allow_root=True, allow_trailing=True)
            rel_clean = Path(abs_dir).relative_to(Path(STATE.volume_mount)).as_posix() if os.path.exists(abs_dir) else posixpath.normpath(path.rstrip("/"))
        except ValueError as e:
            return _json_error(str(e) or "invalid path", 400)
        core_rel = set()
        try:
            for m in model_downloader.load_cloud(_HERE / "cloud.json").get("models", []):
                core_rel.add(f"models/{m['folder'].strip('/')}/{m['match']}")
        except Exception:
            pass

        def scan():
            entries = []
            if os.path.isdir(abs_dir) and not os.path.islink(abs_dir):
                with os.scandir(abs_dir) as it:
                    for entry in it:
                        name = entry.name
                        if name.startswith(".") or entry.is_symlink():
                            continue
                        try:
                            is_dir = entry.is_dir(follow_symlinks=False)
                        except OSError:
                            continue
                        if not is_dir:
                            if name.endswith((".part", ".part.json", ".sha256", ".uploadpart")):
                                continue
                            if not show_all and not name.lower().endswith(".safetensors"):
                                continue
                        try:
                            st = entry.stat(follow_symlinks=False)
                        except OSError:
                            continue
                        rel_p = posixpath.join(rel_clean, name)
                        entries.append({
                            "name": name,
                            "rel_path": rel_p,
                            "is_dir": is_dir,
                            "size_bytes": 0 if is_dir else int(st.st_size),
                            "modified_iso": datetime.fromtimestamp(st.st_mtime, timezone.utc).isoformat(),
                            "ext": "" if is_dir else os.path.splitext(name)[1].lower(),
                            "is_core_model": rel_p in core_rel,
                        })
            entries.sort(key=lambda e: (not e["is_dir"], e["name"].lower()))
            du = shutil.disk_usage(STATE.volume_mount)
            return entries, int(du.free), int(du.total)

        try:
            entries, free_b, total_b = await asyncio.to_thread(scan)
        except OSError as e:
            return _json_error(f"cannot list directory: {e.strerror or e}", 400)
        return web.json_response({"entries": entries, "free_bytes": free_b, "total_bytes": total_b})

    async def fs_mkdir(req):
        body = await _json_body(req) or {}
        try:
            abs_dir = safe_volume_rel(body.get("path", ""), allow_trailing=True)
            os.makedirs(abs_dir, exist_ok=True)
            abs_dir = safe_volume_rel(body.get("path", ""), allow_trailing=True)
        except ValueError as e:
            return _json_error(str(e) or "invalid path", 400)
        except OSError as e:
            return _json_error(f"mkdir failed: {e.strerror or e}", 400)
        return web.json_response({"ok": True})

    async def fs_delete(req):
        body = await _json_body(req) or {}
        is_dir = bool(body.get("is_dir", False))
        try:
            target = safe_volume_rel(body.get("path", ""), allow_trailing=is_dir)
        except ValueError as e:
            return _json_error(str(e) or "invalid path", 400)
        if not os.path.lexists(target):
            return _json_error("not_found", 404)
        try:
            if is_dir:
                # os.rmdir ONLY — never shutil.rmtree; non-empty directories stay untouched.
                os.rmdir(target)
            else:
                if os.path.isdir(target):
                    return _json_error("is_a_directory", 400)
                os.remove(target)
        except OSError as e:
            if is_dir and e.errno in (errno.ENOTEMPTY, errno.EEXIST):
                return _json_error("dir_not_empty", 409)
            return _json_error(f"delete failed: {e.strerror or e}", 400)
        return web.json_response({"ok": True})

    async def fs_download(req):
        rel = req.query.get("path", "")
        try:
            abs_file = safe_models_path(rel)
        except ValueError as e:
            return _json_error(str(e) or "invalid path", 400)
        if not os.path.isfile(abs_file) or os.path.islink(abs_file):
            return _json_error("not_found", 404)
        size = os.path.getsize(abs_file)
        start, end = 0, size - 1 if size > 0 else 0
        status_code = 200
        range_hdr = req.headers.get("Range", "")
        if range_hdr:
            m = re.fullmatch(r"bytes=(\d*)-(\d*)", range_hdr.strip())
            if not m or (not m.group(1) and not m.group(2)):
                return web.Response(status=416, headers={"Content-Range": f"bytes */{size}"})
            if m.group(1):
                start = int(m.group(1))
                end = int(m.group(2)) if m.group(2) else size - 1
            else:
                suffix_len = int(m.group(2))
                if suffix_len <= 0:
                    return web.Response(status=416, headers={"Content-Range": f"bytes */{size}"})
                start = max(0, size - suffix_len)
                end = size - 1
            if size == 0 or start >= size or end < start:
                return web.Response(status=416, headers={"Content-Range": f"bytes */{size}"})
            end = min(end, size - 1)
            status_code = 206
        length = max(0, end - start + 1) if size > 0 else 0
        filename = os.path.basename(abs_file)
        quoted = urllib.parse.quote(filename)
        headers = {
            "Content-Type": "application/octet-stream",
            "Content-Length": str(length),
            "Content-Disposition": f"attachment; filename=\"{quoted}\"; filename*=UTF-8''{quoted}",
            "Accept-Ranges": "bytes",
        }
        if status_code == 206:
            headers["Content-Range"] = f"bytes {start}-{end}/{size}"
        resp = web.StreamResponse(status=status_code, headers=headers)
        await resp.prepare(req)

        try:
            loop = asyncio.get_running_loop()
            with open(abs_file, "rb") as f:
                f.seek(start)
                remaining = length
                while remaining > 0:
                    b = await loop.run_in_executor(None, f.read, min(STREAM_CHUNK, remaining))
                    if not b:
                        break
                    remaining -= len(b)
                    await resp.write(b)
                    STATE.touch_progress()
            await resp.write_eof()
        except (ConnectionResetError, BrokenPipeError, asyncio.CancelledError):
            pass
        return resp

    async def fs_rename(req):
        body = await _json_body(req) or {}
        overwrite = bool(body.get("overwrite", False))
        try:
            src = safe_volume_rel(body.get("src", ""))
            dst = safe_volume_rel(body.get("dst", ""))
        except ValueError as e:
            return _json_error(str(e) or "invalid path", 400)
        if not os.path.lexists(src):
            return _json_error("src_not_found", 404)
        if os.path.realpath(dst).startswith(os.path.realpath(src) + os.sep):
            return _json_error("cannot move folder into itself", 400)
        if os.path.lexists(dst) and not overwrite:
            return _json_error("file_exists", 409)
        try:
            os.makedirs(os.path.dirname(dst), exist_ok=True)
            os.rename(src, dst)
        except OSError as e:
            return _json_error(f"rename failed: {e.strerror or e}", 400)
        return web.json_response({"ok": True})

    # --- manual chunked upload / commit / verify routes ---
    async def upload_begin(req):
        body = await _json_body(req) or {}
        uid = body.get("upload_id", "")
        if not isinstance(uid, str) or not UPLOAD_ID_RE.fullmatch(uid):
            return _json_error("invalid upload_id", 400)
        try:
            expected = int(body.get("expected_size") or 0)
        except (TypeError, ValueError):
            return _json_error("invalid expected_size", 400)
        if expected < 0:
            return _json_error("invalid expected_size", 400)
        staging = os.path.join(STATE.volume_mount, ".upload_staging")
        try:
            os.makedirs(staging, exist_ok=True)
            part = os.path.join(staging, f"{uid}.part")
            if not os.path.exists(part):
                with open(part, "w+b"):
                    pass
            received = os.path.getsize(part)
            free_b = int(shutil.disk_usage(staging).free)
            remove_state_file = False
            with STATE.lock:
                cur_commit = STATE.commits.get(uid) or read_commit_state(uid)
                if cur_commit.get("state") not in ("verifying", "moving"):
                    STATE.commits.pop(uid, None)
                    remove_state_file = True
            if remove_state_file:
                commit_state_path(uid).unlink(missing_ok=True)
        except OSError as e:
            return _json_error(f"upload begin failed: {e.strerror or e}", 500)
        STATE.touch_last_seen()
        return web.json_response({"received_offset": int(received), "free_bytes": free_b})

    async def upload_put(req):
        uid = req.query.get("upload_id", "")
        if not UPLOAD_ID_RE.fullmatch(uid):
            return _json_error("invalid upload_id", 400)
        try:
            offset = int(req.query.get("offset", ""))
        except (TypeError, ValueError):
            return _json_error("invalid offset", 400)
        if offset < 0:
            return _json_error("invalid offset", 400)
        STATE.op_begin()
        lk = STATE.upload_lock(uid)
        try:
            staging = os.path.join(STATE.volume_mount, ".upload_staging")
            os.makedirs(staging, exist_ok=True)
            part = os.path.join(staging, f"{uid}.part")
            data = await req.read()
            free_b = shutil.disk_usage(staging).free
            if free_b < UPLOAD_MIN_FREE_BYTES:
                cur = os.path.getsize(part) if os.path.exists(part) else 0
                return _json_error("volume_full", 507, received_offset=int(cur), free_bytes=int(free_b))
            def do_write():
                with lk:
                    fd = os.open(part, os.O_RDWR | os.O_CREAT, 0o644)
                    try:
                        cur = int(os.fstat(fd).st_size)
                        if offset == cur:
                            os.lseek(fd, offset, os.SEEK_SET)
                            view = memoryview(data)
                            written = 0
                            while written < len(view):
                                written += os.write(fd, view[written:])
                            os.fsync(fd)
                            new_size = int(os.fstat(fd).st_size)
                            return 200, {"received_offset": new_size}
                        if offset + len(data) <= cur:
                            return 200, {"received_offset": cur}
                        return 409, {"received_offset": cur, "error": "offset_mismatch"}
                    finally:
                        os.close(fd)

            status_code, payload = await asyncio.to_thread(do_write)
            if status_code == 200:
                STATE.touch_last_seen()
            return web.json_response(payload, status=status_code)
        except OSError as e:
            if model_downloader.is_volume_full_error(e):
                return _json_error("volume_full", 507)
            return _json_error(f"upload write failed: {e.strerror or e}", 500)
        finally:
            STATE.op_end()

    async def upload_commit(req):
        body = await _json_body(req) or {}
        uid = body.get("upload_id", "")
        if not isinstance(uid, str) or not UPLOAD_ID_RE.fullmatch(uid):
            return _json_error("invalid upload_id", 400)
        overwrite = bool(body.get("overwrite", False))
        expected_sha = str(body.get("sha256") or "").strip()
        try:
            target = safe_models_path(body.get("target_relpath", ""), require_safetensors=True)
        except ValueError as e:
            return _json_error(str(e) or "invalid target_relpath", 400)
        cur_st = read_commit_state(uid)
        if cur_st["state"] in ("verifying", "moving", "done"):
            return web.json_response({"state": cur_st["state"], "sha256": cur_st.get("sha256", "")}, status=202)
        staging_part = os.path.join(STATE.volume_mount, ".upload_staging", f"{uid}.part")
        if not os.path.isfile(staging_part):
            write_commit_state(uid, {"state": "error", "sha256": "", "size_bytes": 0, "error": "part_not_found"})
            return _json_error("part_not_found", 404)
        if os.path.exists(target) and not overwrite:
            write_commit_state(uid, {"state": "error", "sha256": "", "size_bytes": 0, "error": "file_exists"})
            return _json_error("file_exists", 409, state="error", sha256="")
        STATE.op_begin()
        write_commit_state(uid, {"state": "verifying", "sha256": "", "size_bytes": 0, "error": ""})
        threading.Thread(target=_commit_worker, args=(uid, staging_part, str(target), overwrite, expected_sha), daemon=True).start()
        return web.json_response({"state": "verifying", "sha256": ""}, status=202)

    async def upload_status(req):
        uid = req.query.get("upload_id", "")
        if not UPLOAD_ID_RE.fullmatch(uid):
            return _json_error("invalid upload_id", 400)
        st = read_commit_state(uid)
        return web.json_response({
            "state": st.get("state", "idle"),
            "sha256": st.get("sha256", ""),
            "size_bytes": int(st.get("size_bytes") or 0),
            "error": st.get("error", ""),
        })

    async def upload_abort(req):
        body = await _json_body(req) or {}
        uid = body.get("upload_id", "")
        if not isinstance(uid, str) or not UPLOAD_ID_RE.fullmatch(uid):
            return _json_error("invalid upload_id", 400)
        part = os.path.join(STATE.volume_mount, ".upload_staging", f"{uid}.part")
        try:
            if os.path.lexists(part):
                os.unlink(part)
        except OSError as e:
            return _json_error(f"abort failed: {e.strerror or e}", 500)
        return web.json_response({"ok": True})

    async def verify_post(req):
        body = await _json_body(req) or {}
        rel = body.get("path", "")
        try:
            abs_file = safe_models_path(rel)
        except ValueError as e:
            return _json_error(str(e) or "invalid path", 400)
        if not os.path.isfile(abs_file):
            return _json_error("not_found", 404)
        clean_rel = Path(abs_file).relative_to(Path(STATE.volume_mount)).as_posix()
        with STATE.lock:
            existing = STATE.verifies.get(clean_rel)
            if existing and existing.get("state") == "running":
                return web.json_response({"state": "running"}, status=202)
            STATE.verifies[clean_rel] = {"state": "running", "path": clean_rel, "sha256": ""}
            STATE._ops += 1
        threading.Thread(target=_verify_worker, args=(clean_rel, str(abs_file)), daemon=True).start()
        return web.json_response({"state": "running"}, status=202)

    async def verify_get(req):
        rel = req.query.get("path", "")
        try:
            abs_file = safe_models_path(rel)
        except ValueError as e:
            return _json_error(str(e) or "invalid path", 400)
        clean_rel = Path(abs_file).relative_to(Path(STATE.volume_mount)).as_posix()
        with STATE.lock:
            st = dict(STATE.verifies.get(clean_rel) or {"state": "idle", "path": clean_rel, "sha256": ""})
        return web.json_response({
            "state": st.get("state", "idle"),
            "path": st.get("path", clean_rel),
            "sha256": st.get("sha256", ""),
        })

    async def refresh_loaders(req):
        try:
            RESTART_FLAG_FILE.write_text(str(time.time()))
        except OSError:
            pass
        return web.json_response({"ok": True, "restart_queued": True})

    # --- ComfyUI HTTP proxy (no WebSocket proxy) ---
    async def proxy(req):
        up_base = STATE.comfy_upstream
        url = up_base + req.path
        headers = {k: v for k, v in req.headers.items() if k.lower() not in PROXY_STRIP_HEADERS}
        is_view = req.path == "/view"
        if is_view:
            to = ClientTimeout(total=None, sock_connect=15, sock_read=120)
        else:
            to = ClientTimeout(total=15, sock_connect=15, sock_read=15)
        body = await req.read() if req.can_read_body else None
        data = body if (body is not None and (len(body) > 0 or req.method in ("POST", "PUT", "PATCH"))) else None
        session = req.app["client_session"]
        try:
            async with session.request(req.method, url, params=req.query, headers=headers, data=data, timeout=to, allow_redirects=False) as up:
                strip_resp = HOP_HEADERS - {"content-length"}
                resp_headers = {k: v for k, v in up.headers.items() if k.lower() not in strip_resp}
                resp = web.StreamResponse(status=up.status, headers=resp_headers)
                await resp.prepare(req)
                async for chunk in up.content.iter_chunked(STREAM_CHUNK):
                    await resp.write(chunk)
                    if is_view:
                        pass
                await resp.write_eof()
                return resp
        except Exception:
            return web.json_response({"error": "comfy_starting"}, status=503)

    r = app.router
    r.add_get("/flk/health", health)
    r.add_post("/flk/heartbeat", heartbeat)
    r.add_get("/flk/status", status)
    r.add_get("/flk/files", files)
    r.add_post("/flk/fetch", fetch_post)
    r.add_get("/flk/fetch", fetch_get)
    r.add_post("/flk/lora/fetch", lora_post)
    r.add_get("/flk/lora/fetch", lora_get)
    r.add_get("/flk/lora/status", lora_get)
    r.add_get("/flk/loader-list", loader_list)
    r.add_post("/flk/fs/list", fs_list)
    r.add_post("/flk/fs/mkdir", fs_mkdir)
    r.add_post("/flk/fs/delete", fs_delete)
    r.add_get("/flk/fs/download", fs_download)
    r.add_post("/flk/fs/rename", fs_rename)
    r.add_post("/flk/upload/begin", upload_begin)
    r.add_put("/flk/upload", upload_put)
    r.add_post("/flk/upload/commit", upload_commit)
    r.add_get("/flk/upload/status", upload_status)
    r.add_post("/flk/upload/abort", upload_abort)
    r.add_post("/flk/verify", verify_post)
    r.add_get("/flk/verify", verify_get)
    # --- custom workflow input media & model weight chunk uploads + /flk/prepare ---
    async def input_upload_put(req):
        uid = req.query.get("upload_id", "")
        if not isinstance(uid, str) or not INPUT_UPLOAD_ID_RE.fullmatch(uid):
            return _json_error("invalid upload_id", 400)
        try:
            offset = _parse_offset(req.query.get("offset"))
        except ValueError:
            return _json_error("invalid offset", 400)
        try:
            data = await req.read()
        except web.HTTPRequestEntityTooLarge:
            return _json_error("body_too_large", 413)
        if len(data) > MAX_RAW_CHUNK_BYTES:
            return _json_error("body_too_large", 413)

        base_dir = os.path.join(STATE.volume_mount, "flick", "data", "input", ".uploading")
        part = os.path.join(base_dir, f"{uid}.part")
        STATE.op_begin()
        try:
            os.makedirs(base_dir, exist_ok=True)
            lk = STATE.upload_lock("input:" + uid)

            def do_write():
                with lk:
                    return _write_chunk_at(part, offset, data)

            code, new_size, _cur = await asyncio.to_thread(do_write)
            if code == 409:
                return _json_error("offset_conflict", 409, received_offset=int(new_size))
            free_after = int(shutil.disk_usage(base_dir).free)
            STATE.touch_last_seen()
            return web.json_response({"received_offset": int(new_size), "free_bytes": free_after}, status=200)
        except OSError as e:
            if model_downloader.is_volume_full_error(e):
                return _json_error("volume_full", 507)
            return _json_error(f"upload write failed: {e.strerror or e}", 500)
        finally:
            STATE.op_end()

    async def input_upload_commit(req):
        body = await _json_body(req)
        if body is None:
            return _json_error("json body required", 400)
        uid = body.get("upload_id", "")
        if not isinstance(uid, str) or not INPUT_UPLOAD_ID_RE.fullmatch(uid):
            return _json_error("invalid upload_id", 400)
        name = body.get("name")
        if (
            not isinstance(name, str) or not name or len(name) > 200
            or name in (".", "..") or ".." in name or "/" in name or "\\" in name
            or any(ord(ch) < 32 or ord(ch) == 127 for ch in name)
        ):
            return _json_error("invalid filename", 400)
        ext = os.path.splitext(name)[1].lower()
        if ext not in MEDIA_UPLOAD_EXTS:
            return _json_error("unsupported media extension", 400)

        input_root = os.path.join(STATE.volume_mount, "flick", "data", "input")
        staging = os.path.join(input_root, ".uploading")
        part = os.path.join(staging, f"{uid}.part")
        dest_dir = os.path.join(input_root, "flicklong")
        dest = os.path.join(dest_dir, name)

        def do_commit():
            lk = STATE.upload_lock("input:" + uid)
            with lk:
                if not os.path.isfile(part) or os.path.islink(part) or os.path.getsize(part) <= 0:
                    return None
                digest = model_downloader.sha256_file(part, on_progress=lambda _n: STATE.touch_progress())
                os.makedirs(dest_dir, exist_ok=True)
                os.replace(part, dest)
                size_b = int(os.path.getsize(dest))
            try:
                with os.scandir(staging) as it:
                    for entry in it:
                        try:
                            if entry.is_dir(follow_symlinks=False):
                                os.rmdir(entry.path)
                        except OSError:
                            pass
            except OSError:
                pass
            return size_b, digest

        try:
            res = await asyncio.to_thread(do_commit)
        except OSError as e:
            if model_downloader.is_volume_full_error(e):
                return _json_error("volume_full", 507)
            return _json_error(f"commit failed: {e.strerror or e}", 500)
        if res is None:
            return _json_error("part_not_found_or_empty", 400)
        size_b, digest = res
        STATE.touch_last_seen()
        return web.json_response({
            "name": f"flicklong/{name}",
            "size_bytes": size_b,
            "sha256": digest,
        }, status=200)

    async def upload_model_put(req):
        target, err = _model_upload_target(req.query.get("path", ""))
        if err is not None:
            return _json_error(err[1]["error"], err[0], **{k: v for k, v in err[1].items() if k != "error"})
        try:
            offset = _parse_offset(req.query.get("offset"))
        except ValueError:
            return _json_error("invalid offset", 400)
        try:
            data = await req.read()
        except web.HTTPRequestEntityTooLarge:
            return _json_error("body_too_large", 413)
        if len(data) > MAX_RAW_CHUNK_BYTES:
            return _json_error("body_too_large", 413)

        part = Path(str(target) + ".uploadpart")
        STATE.op_begin()
        try:
            target.parent.mkdir(parents=True, exist_ok=True)
            lk = STATE.upload_lock("model:" + str(part))

            def do_write():
                with lk:
                    return _write_chunk_at(part, offset, data)

            code, new_size, _cur = await asyncio.to_thread(do_write)
            if code == 409:
                return _json_error("offset_conflict", 409, received_offset=int(new_size))
            STATE.touch_last_seen()
            STATE.touch_progress()
            return web.json_response({"received_offset": int(new_size)}, status=200)
        except OSError as e:
            if model_downloader.is_volume_full_error(e):
                return _json_error("volume_full", 507)
            return _json_error(f"model upload write failed: {e.strerror or e}", 500)
        finally:
            STATE.op_end()

    async def upload_model_complete(req):
        body = await _json_body(req)
        if body is None:
            return _json_error("json body required", 400)
        raw_path = body.get("path", "")
        target, err = _model_upload_target(raw_path)
        if err is not None:
            return _json_error(err[1]["error"], err[0], **{k: v for k, v in err[1].items() if k != "error"})
        want_sha = str(body.get("sha256") or "").strip().lower()
        if want_sha and not re.fullmatch(r"[0-9a-f]{64}", want_sha):
            return _json_error("sha256 must be 64 hex chars or empty", 400)
        part = Path(str(target) + ".uploadpart")
        if not part.is_file() or os.path.islink(part):
            return _json_error("uploadpart_not_found", 404)

        def do_complete():
            lk = STATE.upload_lock("model:" + str(part))
            with lk:
                digest = model_downloader.sha256_file(part, on_progress=lambda _n: STATE.touch_progress())
                if want_sha and digest.lower() != want_sha:
                    try:
                        part.unlink(missing_ok=True)
                    except OSError:
                        pass
                    return False, digest
                target.parent.mkdir(parents=True, exist_ok=True)
                os.replace(part, target)
                model_downloader.write_sha_sidecar(target, digest)
            return True, digest

        try:
            ok, digest = await asyncio.to_thread(do_complete)
        except OSError as e:
            if model_downloader.is_volume_full_error(e):
                return _json_error("volume_full", 507)
            return _json_error(f"model complete failed: {e.strerror or e}", 500)
        if not ok:
            return _json_error("sha256_mismatch", 400)
        STATE.touch_last_seen()
        return web.json_response({"ok": True, "rel_path": raw_path}, status=200)

    async def prepare_get(req):
        return web.json_response(_prepare_snapshot())

    async def prepare_post(req):
        body = await _json_body(req)
        if body is None:
            return _json_error("json body required", 400)
        with STATE.lock:
            if STATE.prepare.get("state") == "running":
                return web.json_response(dict(STATE.prepare), status=409)
        try:
            packs, models, hf_token = _validate_prepare_body(body)
        except _PrepareBadRequest as e:
            return _json_error(e.code, 400, detail=e.detail)
        with STATE.lock:
            if STATE.prepare.get("state") == "running":
                return web.json_response(dict(STATE.prepare), status=409)
            STATE.prepare.update({
                "state": "running", "percent": 0, "stage": "starting",
                "detail": "queued", "error": "", "restarted": False,
            })
        STATE.touch_last_seen()
        task = asyncio.create_task(_run_prepare_async(packs, models, hf_token))
        STATE.prepare_task = task
        return web.json_response(_prepare_snapshot(), status=202)

    r.add_post("/flk/refresh-loaders", refresh_loaders)
    r.add_put("/flk/input-upload", input_upload_put)
    r.add_post("/flk/input-upload/commit", input_upload_commit)
    r.add_put("/flk/upload-model", upload_model_put)
    r.add_post("/flk/upload-model/complete", upload_model_complete)
    r.add_post("/flk/prepare", prepare_post)
    r.add_get("/flk/prepare", prepare_get)

    for method, path in [
        ("POST", "/prompt"),
        ("GET", "/history/{id}"),
        ("GET", "/history"),
        ("GET", "/queue"),
        ("POST", "/queue"),
        ("GET", "/object_info"),
        ("GET", "/object_info/{node}"),
        ("GET", "/view"),
        ("POST", "/upload/image"),
        ("POST", "/interrupt"),
        ("POST", "/free"),
    ]:
        r.add_route(method, path, proxy)

    return app


def _make_middleware():
    @web.middleware
    async def _mw(req, handler):
        if req.path == "/flk/health":
            return await handler(req)
        auth = req.headers.get("Authorization", "")
        given = auth[7:] if auth.startswith("Bearer ") else ""
        ok = False
        if given:
            try:
                ok = hmac.compare_digest(given.encode("utf-8"), STATE.token.encode("utf-8"))
            except Exception:
                ok = False
        if not ok:
            return web.json_response({"error": "unauthorized"}, status=401)
        peek = bool(req.headers.get("X-FLK-Peek", ""))
        if not peek and (req.method, req.path) not in NEVER_IDLE_ROUTES:
            STATE.touch_last_seen()
        return await handler(req)
    return _mw


class GateServerHandle:
    """Runs gate aiohttp app in its own asyncio loop thread inside the caller's process."""

    def __init__(self, app, host="0.0.0.0", port=8189):
        self.app = app
        self.host = host
        self.port = port
        self.ready_event = threading.Event()
        self.stop_event = threading.Event()
        self.error = None
        self.loop = None
        self.runner = None
        self.thread = threading.Thread(target=self._run, name="flk-gate-server", daemon=True)

    def _run(self):
        loop = asyncio.new_event_loop()
        asyncio.set_event_loop(loop)
        self.loop = loop
        try:
            runner = web.AppRunner(self.app)
            self.runner = runner
            loop.run_until_complete(runner.setup())
            site = web.TCPSite(runner, self.host, self.port)
            loop.run_until_complete(site.start())
        except Exception as e:
            self.error = e
            self.ready_event.set()
            try:
                loop.run_until_complete(runner.cleanup())
            except Exception:
                pass
            loop.close()
            return
        self.ready_event.set()
        try:
            while not self.stop_event.is_set():
                loop.run_until_complete(asyncio.sleep(0.2))
        finally:
            loop.run_until_complete(runner.cleanup())
            loop.close()

    def start(self, timeout=15):
        self.thread.start()
        if not self.ready_event.wait(timeout=timeout):
            raise RuntimeError("gate server did not start in time")
        if self.error is not None:
            raise RuntimeError(f"gate server failed to bind: {self.error}") from self.error
        return self

    def stop(self, timeout=15):
        self.stop_event.set()
        if self.thread.is_alive():
            self.thread.join(timeout=timeout)


def serve_in_thread(app, host="0.0.0.0", port=8189):
    handle = GateServerHandle(app, host=host, port=port)
    return handle.start()


def main(state=None):
    if state is None:
        tok = os.environ.get("FLK_TOKEN", "")
        if not tok:
            print("FLK_TOKEN environment variable is required and must be non-empty", file=sys.stderr, flush=True)
            sys.exit(2)
        st = GateState.from_env()
    else:
        st = state
    if not st.token or st.token == "unconfigured":
        print("FLK_TOKEN environment variable is required and must be non-empty", file=sys.stderr, flush=True)
        sys.exit(2)
    app = create_app(st)
    web.run_app(app, host="0.0.0.0", port=st.port, access_log=None, handle_signals=True)


if __name__ == "__main__":
    main()

"""Flick Minimax pod PID-1 supervisor (RunPod terminateOnExit lane).

Started by RunPod `cmd` via `exec python3 /opt/flick/pod_boot.py` so this Python process is PID 1.
Because pod restarts are NEVER + terminateOnExit, returning from main() destroys the pod on
RunPod's side — no RunPod API key ever exists inside the pod.

Runs gate.py in a daemon thread in THIS process (own asyncio loop on 0.0.0.0:FLK_GATE_PORT), so
supervisor reads gate's two clocks and activity counters directly in memory without IPC polling:
  - idle clock `last_seen`: real work / download progress / active uploads only.
  - controller lease clock `last_controller_seen`: POST /flk/heartbeat only.
"""
import hashlib
import json
import os
import re
import shutil
import signal
import subprocess
import sys
import threading
import time
import urllib.request
import uuid
from pathlib import Path

HERE = Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))

import model_downloader  # stdlib-only module, safe before aiohttp install

STATUS_PATH = Path("/tmp/flk-status.json")
EXTRA_MODELS_OUT = Path("/tmp/flk_extra_model_paths.yaml")
RESTART_FLAG = Path("/tmp/flk-restart.flag")
COMFY_STATE_FILE = Path("/tmp/flk_comfy_state.json")

PACK_DIR_RE = re.compile(r"^[A-Za-z0-9_][A-Za-z0-9_.-]*$")
CRASH_BACKOFF_SCHEDULE = (5.0, 15.0, 30.0, 60.0, 120.0)


def write_comfy_state(proc, boot_count, boot_id=None, state_path=None):
    path = Path(state_path or COMFY_STATE_FILE)
    bid = str(boot_id or uuid.uuid4().hex)
    payload = {
        "pid": int(getattr(proc, "pid", 0) or 0),
        "boot_id": bid,
        "started_ns": time.time_ns(),
        "boot_count": int(boot_count),
    }
    model_downloader.atomic_write_json(path, payload)
    return payload


def load_required_packs(volume_mount):
    """Read <volume>/flick/required_packs.json safely; returns list of {dir, git, commit} dicts."""
    rp = Path(volume_mount) / "flick" / "required_packs.json"
    out = []
    try:
        raw = json.loads(rp.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []
    if not isinstance(raw, list):
        return []
    seen = set()
    for item in raw:
        if not isinstance(item, dict):
            continue
        d = item.get("dir") or item.get("id")
        git_url = item.get("git") or item.get("url") or ""
        commit = str(item.get("commit") or "").strip()
        if not isinstance(d, str) or not PACK_DIR_RE.fullmatch(d) or ".." in d or d.startswith("."):
            continue
        if not isinstance(git_url, str) or not git_url.startswith("https://"):
            continue
        if ".." in commit or commit.startswith("-"):
            continue
        if d in seen:
            continue
        seen.add(d)
        out.append({"dir": d, "git": git_url, "commit": commit})
    return out


def should_restart_comfy(recent_crash_times, now, max_crashes=5, window_s=600.0, backoff_s=None):
    """Pure crash-restart backoff decision.

    Returns (restart_now, delay_remaining, pruned_crash_times). Allows at most `max_crashes`
    restarts within `window_s` seconds (crash count > max_crashes gives up).
    """
    now_f = float(now)
    pruned = sorted(float(t) for t in (recent_crash_times or []) if now_f - float(t) < float(window_s))
    if not pruned:
        return True, 0.0, pruned
    if len(pruned) > int(max_crashes):
        return False, 0.0, pruned
    if backoff_s is not None:
        delay = float(backoff_s)
    else:
        idx = min(len(pruned) - 1, len(CRASH_BACKOFF_SCHEDULE) - 1)
        delay = CRASH_BACKOFF_SCHEDULE[idx]
    rem = max(0.0, delay - (now_f - pruned[-1]))
    return rem <= 1e-9, rem, pruned


def startup_housekeeping(volume_mount, flag_path=None, now=None, active_upload_ids=()):
    """Remove stale restart flag, abandoned upload staging (>24h) and old partial downloads (>7d)."""
    now = float(time.time() if now is None else now)
    flag = Path(flag_path) if flag_path is not None else RESTART_FLAG
    try:
        flag.unlink(missing_ok=True)
    except OSError:
        pass
    removed = 0
    staging = Path(volume_mount) / ".upload_staging"
    active = set(active_upload_ids or ())
    try:
        with os.scandir(staging) as it:
            for entry in it:
                try:
                    if entry.is_dir(follow_symlinks=False) or entry.is_symlink():
                        continue
                    st = entry.stat(follow_symlinks=False)
                    uid = entry.name[:-4] if entry.name.endswith(".part") else entry.name
                    if now - st.st_mtime > 24 * 3600 and uid not in active:
                        os.unlink(entry.path)
                        removed += 1
                except OSError:
                    continue
    except OSError:
        pass

    models_root = Path(volume_mount) / "models"
    cutoff = now - 7 * 86400
    visited = 0
    for root, dirs, files in os.walk(models_root, followlinks=False):
        dirs[:] = [
            d for d in dirs
            if not d.startswith(".") and not os.path.islink(os.path.join(root, d))
        ]
        visited += 1
        if visited > 20000:
            break
        for fn in files:
            is_part = fn.endswith(".part") or fn.endswith(".uploadpart")
            is_meta = fn.endswith(".part.json")
            if not (is_part or is_meta):
                continue
            full = os.path.join(root, fn)
            try:
                if os.path.islink(full) or not os.path.isfile(full):
                    continue
                if os.stat(full).st_mtime >= cutoff:
                    continue
                if is_meta and os.path.exists(full[:-5]):
                    continue
                os.unlink(full)
                removed += 1
            except OSError:
                continue
    return removed


def ensure_aiohttp():
    try:
        import aiohttp  # noqa: F401
        return
    except ImportError:
        pass
    attempts = [
        [sys.executable, "-m", "pip", "install", "-q", "--break-system-packages", "aiohttp"],
        [sys.executable, "-m", "pip", "install", "-q", "aiohttp"],
    ]
    last = None
    for cmd in attempts:
        p = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        if p.returncode == 0:
            try:
                import aiohttp  # noqa: F401
                return
            except ImportError:
                pass
        last = (p.stderr or p.stdout or "")[-400:]
    raise RuntimeError(f"could not install aiohttp for the pod gate: {last}")


def evaluate_supervisor(stage, now, started_at, last_seen, last_controller_seen, last_progress_at,
                        idle_seconds, lease_seconds, setup_limit,
                        fetch_running=False, lora_running=False, uploads_active=0, queue_busy=False):
    """Pure two-clock + setup-fuse exit decision. Returns (exit_code_or_None, reason).

    - Controller lease fires regardless of jobs/downloads (Flick closed/crashed).
    - Never idle-exit in boot/install/models stages; only setup stall/total fuse applies there.
    - In ready/error: idle exit requires idle clock expired AND no model fetch AND no lora fetch
      AND uploads_active == 0 AND empty ComfyUI queue.
    """
    if now - last_controller_seen >= lease_seconds:
        return 0, f"controller lease expired ({int(now - last_controller_seen)}s >= {int(lease_seconds)}s)"
    if stage in ("ready", "error"):
        idle_expired = now - last_seen >= idle_seconds
        if idle_expired and not fetch_running and not lora_running and uploads_active == 0 and not queue_busy:
            return 0, f"idle clock expired ({int(now - last_seen)}s >= {int(idle_seconds)}s) with no work"
        return None, ""
    no_progress_for = now - last_progress_at
    if (now - started_at > setup_limit and no_progress_for > 1800) or no_progress_for > setup_limit:
        return 3, f"setup fuse exceeded (total {int(now - started_at)}s, no progress for {int(no_progress_for)}s)"
    return None, ""


def run_cmd(cmd, cwd=None, timeout=3600, env=None):
    print(f"[flk-boot] $ {' '.join(str(c) for c in cmd)}", flush=True)
    return subprocess.run([str(c) for c in cmd], cwd=str(cwd) if cwd else None, check=True, timeout=timeout, env=env)


def find_uv():
    w = shutil.which("uv")
    if w:
        return w
    subprocess.run([sys.executable, "-m", "pip", "install", "-q", "--break-system-packages", "uv"], check=False)
    w = shutil.which("uv")
    if w:
        return w
    local_uv = Path.home() / ".local" / "bin" / "uv"
    if local_uv.exists():
        return str(local_uv)
    raise RuntimeError("uv is not available and pip install uv failed")


def system_packages(status_cb=None):
    missing = False
    for exe in ("ffmpeg", "unzip", "git"):
        if not shutil.which(exe):
            missing = True
    try:
        p1 = subprocess.run(["dpkg", "-s", "libgl1"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        p2 = subprocess.run(["dpkg", "-s", "libglib2.0-0"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        if p1.returncode != 0 or p2.returncode != 0:
            missing = True
    except OSError:
        pass
    if not missing:
        return
    if status_cb:
        status_cb("installing", "installing system packages (ffmpeg, git, libgl1)", 1)
    env = dict(os.environ, DEBIAN_FRONTEND="noninteractive")
    run_cmd(["apt-get", "update", "-qq"], timeout=600, env=env)
    run_cmd(["apt-get", "install", "-y", "-qq", "--no-install-recommends", "ffmpeg", "unzip", "git", "libgl1", "libglib2.0-0"], timeout=1200, env=env)


class BootInstallLock:
    """File lock <runtime>/install.lock (O_CREAT|O_EXCL, stale > 3600s removed)."""

    def __init__(self, runtime_dir, on_wait=None):
        self.path = Path(runtime_dir) / "install.lock"
        self.on_wait = on_wait
        self.acquired = False

    def acquire(self, stop_event=None):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        while True:
            try:
                fd = os.open(str(self.path), os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o644)
                try:
                    os.write(fd, f"{os.environ.get('RUNPOD_POD_ID', '')}:{os.getpid()}:{time.time():.3f}".encode())
                    os.fsync(fd)
                finally:
                    os.close(fd)
                self.acquired = True
                return self
            except FileExistsError:
                try:
                    age = time.time() - self.path.stat().st_mtime
                except OSError:
                    continue
                if age > 3600:
                    try:
                        self.path.unlink(missing_ok=True)
                    except OSError:
                        pass
                    continue
                if self.on_wait:
                    self.on_wait()
                if stop_event is not None:
                    if stop_event.wait(10):
                        raise RuntimeError("interrupted waiting for install.lock")
                else:
                    time.sleep(10)

    def release(self):
        if self.acquired:
            try:
                self.path.unlink(missing_ok=True)
            except OSError:
                pass
            self.acquired = False

    def __enter__(self):
        return self.acquire()

    def __exit__(self, exc_type, exc, tb):
        self.release()


class PodRuntime:
    def __init__(self, volume_mount=None):
        self.volume_mount = str(volume_mount or os.environ.get("VOLUME_MOUNT", "/workspace"))
        self.models_dir = Path(self.volume_mount) / "models"
        self.root = Path(self.volume_mount) / "flick"
        self.venv = self.root / "venv"
        self.venv_py = self.venv / "bin" / "python"
        self.comfy = self.root / "comfy"
        self.comfy_main = self.comfy / "main.py"
        self.data_input = self.root / "data" / "input"
        self.data_output = self.root / "data" / "output"
        self.stamp_path = self.root / "stamp"
        self.cloud_path = HERE / "cloud.json"
        self.cloud_bytes = self.cloud_path.read_bytes()
        self.cloud = json.loads(self.cloud_bytes.decode("utf-8"))
        self.packs = self.cloud.get("node_packs") or []
        self._proc = None

    def stamp(self):
        raw = self.cloud_bytes + json.dumps(self.packs, sort_keys=True).encode()
        return hashlib.sha256(raw).hexdigest()[:16]

    def install_needed(self):
        return not (
            self.stamp_path.exists()
            and self.stamp_path.read_text(encoding="utf-8").strip() == self.stamp()
            and self.venv_py.exists()
            and self.comfy_main.exists()
        )

    def install(self, status_cb, stop_event=None):
        self.root.mkdir(parents=True, exist_ok=True)
        self.models_dir.mkdir(parents=True, exist_ok=True)
        want_stamp = self.stamp()
        if not self.install_needed():
            status_cb("installing", "runtime already installed on volume (stamp match) — skipping install", 5)
            return False

        lock = BootInstallLock(
            self.root,
            on_wait=lambda: status_cb("installing", "another Flick pod is installing on this volume; waiting for install.lock", 2),
        )
        lock.acquire(stop_event=stop_event)
        try:
            if not self.install_needed():
                return False
            # Stamp mismatch: converge ONLY this lane's own comfy/ and venv/ inside <mount>/flick.
            shutil.rmtree(self.comfy, ignore_errors=True)
            shutil.rmtree(self.venv, ignore_errors=True)
            uv = find_uv()

            status_cb("installing", "creating Python 3.12 venv with uv", 5)
            run_cmd([uv, "venv", str(self.venv), "--python", "3.12", "--seed"], timeout=1800)

            torch_cfg = self.cloud.get("torch") or {}
            torch_pkgs = torch_cfg.get("packages") or ["torch==2.11.0", "torchvision==0.26.0", "torchaudio==2.11.0"]
            torch_index = torch_cfg.get("index") or "https://download.pytorch.org/whl/cu128"
            status_cb("installing", "installing pinned torch cu128 wheels", 10)
            run_cmd([uv, "pip", "install", "--python", str(self.venv_py)] + list(torch_pkgs) + ["--index-url", torch_index], timeout=3600)

            comfy_cfg = self.cloud.get("comfyui") or {}
            tag = self.cloud.get("comfyui_tag") or comfy_cfg.get("tag")
            repo = self.cloud.get("comfyui_repo") or comfy_cfg.get("repo")
            commit_pin = str(comfy_cfg.get("commit") or "").strip()
            status_cb("installing", f"cloning ComfyUI {tag}", 20)
            run_cmd(["git", "clone", "--depth", "1", "--branch", tag, repo, str(self.comfy)], timeout=1800)
            if commit_pin:
                status_cb("installing", f"checking out pinned ComfyUI commit {commit_pin[:12]}", 20)
                run_cmd(["git", "-C", str(self.comfy), "fetch", "--depth", "1", "origin", commit_pin], timeout=900)
                run_cmd(["git", "-C", str(self.comfy), "checkout", "--detach", commit_pin], timeout=300)
                head_p = subprocess.run(
                    ["git", "-C", str(self.comfy), "rev-parse", "HEAD"],
                    check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
                )
                head_sha = (head_p.stdout or "").strip().lower()
                if not (head_sha.startswith(commit_pin.lower()) or commit_pin.lower().startswith(head_sha)):
                    raise RuntimeError(
                        f"ComfyUI checkout verification failed: HEAD {head_sha} != pinned commit {commit_pin}"
                    )

            req_txt = self.comfy / "requirements.txt"
            if req_txt.exists():
                filtered = model_downloader.requirements_without_torch(req_txt.read_text(encoding="utf-8"))
                req_out = Path(f"/tmp/flk-comfy-req-{os.getpid()}.txt")
                req_out.write_text(filtered + "\n", encoding="utf-8")
                status_cb("installing", "installing ComfyUI requirements (torch pins preserved)", 25)
                run_cmd([uv, "pip", "install", "--python", str(self.venv_py), "-r", str(req_out)], timeout=2400)

            custom_nodes = self.comfy / "custom_nodes"
            custom_nodes.mkdir(parents=True, exist_ok=True)
            for i, pack in enumerate(self.packs, start=1):
                pdir = pack.get("dir") or pack.get("id")
                # Never install proprietary or unknown bundled packs; only manifest git packs.
                git_url = pack.get("git")
                commit = pack.get("commit")
                if not git_url or not commit:
                    continue
                if pdir in ("ComfyUI-IV-Studio", "ComfyUI-Viggle-Remake"):
                    continue
                dest = custom_nodes / pdir
                status_cb("installing", f"node pack {i} of {len(self.packs)}: {pdir}", 25 + int(15 * i / max(1, len(self.packs))))
                run_cmd(["git", "clone", "-q", git_url, str(dest)], timeout=1200)
                run_cmd(["git", "-C", str(dest), "checkout", "-q", commit], timeout=300)
                preq = dest / "requirements.txt"
                if preq.exists():
                    pf = model_downloader.requirements_without_torch(preq.read_text(encoding="utf-8"))
                    if pf.strip():
                        pout = Path(f"/tmp/flk-pack-req-{i}-{os.getpid()}.txt")
                        pout.write_text(pf + "\n", encoding="utf-8")
                        try:
                            run_cmd([uv, "pip", "install", "--python", str(self.venv_py), "-r", str(pout)], timeout=1200)
                        finally:
                            pout.unlink(missing_ok=True)

            for rp in load_required_packs(self.volume_mount):
                self.ensure_required_pack(rp, uv=uv, status_cb=status_cb, strict=True)

            self.stamp_path.write_text(want_stamp + "\n", encoding="utf-8")
            return True
        finally:
            lock.release()

    def ensure_required_pack(self, pack, uv=None, status_cb=None, strict=False):
        custom_nodes = self.comfy / "custom_nodes"
        custom_nodes.mkdir(parents=True, exist_ok=True)
        d = pack["dir"]
        dest = custom_nodes / d
        commit = pack.get("commit") or ""
        try:
            if not dest.is_dir() or not (dest / ".git").exists():
                if dest.exists():
                    raise RuntimeError(f"custom_nodes/{d} exists and is not a git checkout")
                if status_cb:
                    status_cb("installing", f"restoring required node pack {d} from required_packs.json", 25)
                run_cmd(["git", "clone", "-q", pack["git"], str(dest)], timeout=1200)
            if commit:
                cur = subprocess.run(
                    ["git", "-C", str(dest), "rev-parse", "HEAD"],
                    stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, check=False,
                ).stdout.strip()
                if not cur.lower().startswith(commit.lower()):
                    chk = subprocess.run(
                        ["git", "-C", str(dest), "checkout", "-q", commit],
                        stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, check=False,
                    )
                    if chk.returncode != 0:
                        run_cmd(["git", "-C", str(dest), "fetch", "-q", "origin", commit], timeout=900)
                        run_cmd(["git", "-C", str(dest), "checkout", "-q", commit], timeout=300)
            preq = dest / "requirements.txt"
            if preq.exists():
                pf = model_downloader.requirements_without_torch(preq.read_text(encoding="utf-8"))
                if pf.strip():
                    pout = Path(f"/tmp/flk-reqpack-{os.getpid()}-{d}.txt")
                    pout.write_text(pf + "\n", encoding="utf-8")
                    try:
                        if uv:
                            run_cmd([uv, "pip", "install", "--python", str(self.venv_py), "-r", str(pout)], timeout=1200)
                        else:
                            run_cmd([str(self.venv_py), "-m", "pip", "install", "-r", str(pout)], timeout=1200)
                    finally:
                        pout.unlink(missing_ok=True)
            return True
        except Exception as e:
            if strict:
                raise
            print(f"[flk-boot] WARNING: failed to restore required pack {d}: {e}", flush=True)
            return False

    def restore_required_packs(self, status_cb=None):
        uv = shutil.which("uv")
        for rp in load_required_packs(self.volume_mount):
            self.ensure_required_pack(rp, uv=uv, status_cb=status_cb, strict=False)

    def fetch_setup_models(self, status_cb):
        profile = os.environ.get("FLK_SETUP_PROFILE", "video") or "video"
        ids = model_downloader.core_ids_for_profile(profile)
        cat = model_downloader.catalog(self.cloud)
        entries = [cat[i] for i in ids]

        def cb(ev):
            speed = float(ev.get("speed") or 0.0)
            bd = int(ev.get("bytesDone") or 0)
            bt = int(ev.get("bytesTotal") or 0)
            eta = int(max(0, bt - bd) / speed) if speed > 1 else None
            status_cb(
                "models",
                ev.get("detail") or "downloading core weights",
                int(ev.get("percent") or 0),
                bytesDone=bd,
                bytesTotal=bt,
                speed=speed,
                eta=eta,
            )
            gate_mod = sys.modules.get("gate")
            if gate_mod is not None and (ev.get("state") in ("downloading", "checking", "waiting_lock") or ev.get("file_got")):
                gate_mod.STATE.touch_progress()

        hf_token = os.environ.get("HF_TOKEN") or None
        model_downloader.download_models(entries, self.models_dir, token=hf_token, progress=cb, volume_mount=self.volume_mount)

    def comfy_command(self):
        return [
            str(self.venv_py),
            str(self.comfy_main),
            "--listen", "127.0.0.1",
            "--port", "8188",
            "--disable-auto-launch",
            "--preview-method", "none",
            "--input-directory", str(self.data_input),
            "--output-directory", str(self.data_output),
            "--extra-model-paths-config", str(EXTRA_MODELS_OUT),
        ]

    def write_extra_model_paths(self):
        gate_mod = sys.modules["gate"]
        gate_mod.render_extra_model_paths(HERE / "extra_model_paths.yaml", EXTRA_MODELS_OUT, self.volume_mount)

    def start_comfy(self):
        self.data_input.mkdir(parents=True, exist_ok=True)
        self.data_output.mkdir(parents=True, exist_ok=True)
        self.write_extra_model_paths()
        return subprocess.Popen(self.comfy_command(), cwd=str(self.comfy))


def stop_child(proc, grace=10.0):
    """SIGTERM child, grace period up to `grace` seconds, then SIGKILL. Never raises."""
    if proc is None:
        return
    if proc.poll() is None:
        try:
            proc.terminate()
        except (ProcessLookupError, OSError):
            pass
        try:
            proc.wait(timeout=grace)
        except subprocess.TimeoutExpired:
            try:
                proc.kill()
            except (ProcessLookupError, OSError):
                pass
            try:
                proc.wait(timeout=5)
            except Exception:
                pass
        except Exception:
            pass


class Supervisor:
    """PID-1 supervisor loop state: manages ComfyUI child, restart flag, and two clocks."""

    def __init__(self, gs, runtime=None, comfy_proc=None, flag_path=RESTART_FLAG, clock=None,
                 gate_handle=None, state_path=None, max_crashes=5, window_s=600.0):
        self.gs = gs
        self.runtime = runtime
        self.comfy = comfy_proc
        self.flag_path = Path(flag_path)
        self.state_path = Path(state_path) if state_path else None
        self.clock = clock or time.time
        self.queue_busy_fn = lambda: self.gs.queue_busy(force=True, timeout=2.0)
        self.stop_child_fn = stop_child
        self.start_child_fn = self._default_start_child
        self.gate_handle = gate_handle
        self.max_crashes = int(max_crashes)
        self.window_s = float(window_s)
        self.restarts_done = 0
        self.boot_count = 0
        self.recent_crashes = []
        self._dead_reported = False
        self._crash_gave_up = False
        self.exit_reason = ""

    def _default_start_child(self):
        if self.runtime is not None:
            return self.runtime.start_comfy()
        raise RuntimeError("no runtime configured for ComfyUI restart")

    def _spawn(self):
        self.comfy = self.start_child_fn()
        self.boot_count += 1
        self._dead_reported = False
        write_comfy_state(self.comfy, self.boot_count, state_path=self.state_path)
        return self.comfy

    def spawn_initial(self):
        return self._spawn()

    def step(self):
        gh = self.gate_handle
        if gh is not None:
            gt = getattr(gh, "thread", None)
            if (gt is not None and not gt.is_alive()) or getattr(gh, "error", None) is not None:
                self.exit_reason = "gate server thread exited unexpectedly"
                print(f"[flk-boot] {self.exit_reason} — exiting PID 1 so RunPod terminateOnExit cleans up", flush=True)
                return 1

        gs = self.gs
        now = self.clock()
        stage = gs.status_snapshot().get("stage", "booting")
        try:
            busy = bool(self.queue_busy_fn())
        except Exception:
            busy = False

        if self.boot_count == 0 and self.comfy is not None:
            self.boot_count = 1
            write_comfy_state(self.comfy, self.boot_count, state_path=self.state_path)

        if self.flag_path.exists() and not busy and stage in ("ready", "error"):
            try:
                self.flag_path.unlink(missing_ok=True)
            except OSError:
                pass
            self.stop_child_fn(self.comfy, 10.0)
            self._spawn()
            self.restarts_done += 1
            self.recent_crashes = []
            self._crash_gave_up = False
            gs.set_status("ready", "ComfyUI restarted to refresh model list", percent=100)
            stage = "ready"

        elif self.comfy is not None and self.comfy.poll() is not None and stage in ("ready", "error") and not self.flag_path.exists():
            rc = self.comfy.returncode
            if not self._dead_reported:
                self.recent_crashes.append(now)
                self._dead_reported = True
            ok_now, _rem, pruned = should_restart_comfy(
                self.recent_crashes, now, max_crashes=self.max_crashes, window_s=self.window_s,
            )
            if not ok_now and len(pruned) > self.max_crashes:
                if not self._crash_gave_up:
                    gs.set_status(
                        "error",
                        f"ComfyUI exited (code {rc}) too many times ({len(pruned)} crashes in {int(self.window_s)}s); auto-restart stopped",
                        percent=100,
                    )
                    self._crash_gave_up = True
            elif ok_now:
                self.stop_child_fn(self.comfy, 2.0)
                self._spawn()
                self.restarts_done += 1
                self._crash_gave_up = False
                gs.set_status("ready", f"ComfyUI auto-restarted after exit (code {rc})", percent=100)
                stage = "ready"

        with gs.lock:
            last_seen = gs.last_seen
            last_ctrl = gs.last_controller_seen
            started_at = gs.started_at
            last_prog = gs.last_progress_at
            idle_s = gs.idle_seconds
            lease_s = gs.lease_seconds
            limit_s = gs.setup_limit
        fetch_running = gs.fetch_snapshot()["state"] == "running"
        lora_running = gs.lora_snapshot()["state"] == "running"
        ops = gs.uploads_active()

        code, reason = evaluate_supervisor(
            stage, now, started_at, last_seen, last_ctrl, last_prog,
            idle_s, lease_s, limit_s,
            fetch_running=fetch_running, lora_running=lora_running,
            uploads_active=ops, queue_busy=busy,
        )
        if code is not None:
            self.exit_reason = reason
            return code
        return None

    def run(self, poll_seconds=2.0, stop_event=None):
        while True:
            if stop_event is not None and stop_event.is_set():
                self.exit_reason = "signal/shutdown requested"
                return 0
            code = self.step()
            if code is not None:
                return code
            if stop_event is not None:
                stop_event.wait(poll_seconds)
            else:
                time.sleep(poll_seconds)


def http_ok(url, timeout=5):
    try:
        with urllib.request.urlopen(url, timeout=timeout) as r:
            return r.status == 200
    except Exception:
        return False


def main():
    token = os.environ.get("FLK_TOKEN", "")
    if not token:
        print("[flk-boot] FLK_TOKEN environment variable is required and must be non-empty", file=sys.stderr, flush=True)
        return 2

    os.environ["FLK_MODE"] = "boot"
    try:
        ensure_aiohttp()
    except Exception as e:
        print(f"[flk-boot] aiohttp unavailable: {e}", file=sys.stderr, flush=True)
        return 2

    import gate

    gs = gate.STATE
    app = gate.create_app(gs)
    port = gs.port
    status_path_env = os.environ.get("FLK_STATUS_FILE")
    if status_path_env:
        gate.STATUS_FILE = Path(status_path_env)
    gate.set_status("booting", "starting the gate", percent=0)

    gate_handle = gate.serve_in_thread(app, host="0.0.0.0", port=port)
    startup_housekeeping(gs.volume_mount, flag_path=RESTART_FLAG)
    rt = PodRuntime(volume_mount=gs.volume_mount)
    supervisor = Supervisor(gs, runtime=rt, comfy_proc=None, flag_path=RESTART_FLAG, gate_handle=gate_handle)
    shutdown_event = threading.Event()

    def on_signal(signum, _frame):
        shutdown_event.set()

    signal.signal(signal.SIGTERM, on_signal)
    signal.signal(signal.SIGINT, on_signal)

    def status_cb(stage, detail="", percent=None, **extra):
        gate.set_status(stage, detail=detail, percent=percent, **extra)

    exit_code = 0
    try:
        status_cb("booting", "gate is listening; checking system packages", 0)
        system_packages(status_cb)
        rt.install(status_cb, stop_event=shutdown_event)
        rt.restore_required_packs(status_cb)
        status_cb("models", f"downloading setup profile {os.environ.get('FLK_SETUP_PROFILE', 'video')}", 0)
        rt.fetch_setup_models(status_cb)
        if shutdown_event.is_set():
            return 0
        status_cb("starting", "starting ComfyUI on 127.0.0.1:8188", 100)
        supervisor.spawn_initial()
        while not shutdown_event.is_set():
            if supervisor.comfy.poll() is not None:
                raise RuntimeError(f"ComfyUI stopped while starting (exit code {supervisor.comfy.returncode})")
            if http_ok(gs.comfy_upstream + "/system_stats", timeout=5):
                break
            time.sleep(3)
        if not shutdown_event.is_set():
            status_cb("ready", "ComfyUI is ready", percent=100, speed=0.0)
        exit_code = supervisor.run(poll_seconds=2.0, stop_event=shutdown_event)
        print(f"[flk-boot] supervisor exiting with code {exit_code}: {supervisor.exit_reason} — terminating pod via exit", flush=True)
    except Exception as e:
        msg = model_downloader.redact_token(str(e) or type(e).__name__, os.environ.get("HF_TOKEN"))[:500]
        print(f"[flk-boot] boot error: {msg}", file=sys.stderr, flush=True)
        import traceback
        traceback.print_exc()
        gate.set_status("error", msg, percent=0)
        gs.touch_last_seen()
        # Keep gate reachable briefly in error stage so Flick reads detail and tears down the pod;
        # supervisor still enforces controller lease and idle clocks.
        try:
            exit_code = supervisor.run(poll_seconds=2.0, stop_event=shutdown_event)
        except Exception:
            exit_code = 1
    finally:
        stop_child(supervisor.comfy, grace=10.0)
        try:
            gate_handle.stop(timeout=10)
        except Exception:
            pass
    return exit_code


if __name__ == "__main__":
    sys.exit(main())

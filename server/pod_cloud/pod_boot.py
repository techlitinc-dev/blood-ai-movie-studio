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
from pathlib import Path

HERE = Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))

import model_downloader  # stdlib-only module, safe before aiohttp install

STATUS_PATH = Path("/tmp/flk-status.json")
EXTRA_MODELS_OUT = Path("/tmp/flk_extra_model_paths.yaml")
RESTART_FLAG = Path("/tmp/flk-restart.flag")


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
            status_cb("installing", f"cloning ComfyUI {tag}", 20)
            run_cmd(["git", "clone", "--depth", "1", "--branch", tag, repo, str(self.comfy)], timeout=1800)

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
                        run_cmd([uv, "pip", "install", "--python", str(self.venv_py), "-r", str(pout)], timeout=1200)

            self.stamp_path.write_text(want_stamp + "\n", encoding="utf-8")
            return True
        finally:
            lock.release()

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

    def __init__(self, gs, runtime=None, comfy_proc=None, flag_path=RESTART_FLAG, clock=None):
        self.gs = gs
        self.runtime = runtime
        self.comfy = comfy_proc
        self.flag_path = Path(flag_path)
        self.clock = clock or time.time
        self.queue_busy_fn = lambda: self.gs.queue_busy(force=True, timeout=2.0)
        self.stop_child_fn = stop_child
        self.start_child_fn = self._default_start_child
        self.restarts_done = 0
        self.exit_reason = ""

    def _default_start_child(self):
        if self.runtime is not None:
            return self.runtime.start_comfy()
        raise RuntimeError("no runtime configured for ComfyUI restart")

    def queue_is_empty(self):
        try:
            req = urllib.request.Request(self.gs.comfy_upstream + "/queue")
            with urllib.request.urlopen(req, timeout=2.0) as r:
                if r.status != 200:
                    return True
                q = json.loads(r.read().decode("utf-8", "replace"))
                return not (q.get("queue_running") or q.get("queue_pending"))
        except Exception:
            return True

    def step(self):
        gs = self.gs
        now = self.clock()
        stage = gs.status_snapshot().get("stage", "booting")
        busy = bool(self.queue_busy_fn())

        if self.flag_path.exists() and not busy and stage in ("ready", "error"):
            try:
                self.flag_path.unlink(missing_ok=True)
            except OSError:
                pass
            self.stop_child_fn(self.comfy, 10.0)
            self.comfy = self.start_child_fn()
            self.restarts_done += 1
            gs.set_status("ready", "ComfyUI restarted to refresh model list", percent=100)
            stage = "ready"

        if self.comfy is not None and self.comfy.poll() is not None and stage in ("ready",):
            gs.set_status("error", f"ComfyUI exited (code {self.comfy.returncode})", percent=100)
            gs.touch_last_seen()
            stage = "error"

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
    rt = PodRuntime(volume_mount=gs.volume_mount)
    supervisor = Supervisor(gs, runtime=rt, comfy_proc=None, flag_path=RESTART_FLAG)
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
        status_cb("models", f"downloading setup profile {os.environ.get('FLK_SETUP_PROFILE', 'video')}", 0)
        rt.fetch_setup_models(status_cb)
        if shutdown_event.is_set():
            return 0
        status_cb("starting", "starting ComfyUI on 127.0.0.1:8188", 100)
        supervisor.comfy = rt.start_comfy()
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

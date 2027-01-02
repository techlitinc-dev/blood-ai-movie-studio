"""Sidecar launcher for user-selected (adopted) manual RunPod pods.

Invoked via /exec as `nohup setsid python3 /opt/flick/sidecar_start.py ... &`.
Runs gate.py on FLK_GATE_PORT in foreground of this detached process. NEVER kills or restarts
existing ComfyUI or PID 1 on the manual pod, and never self-terminates on idle/lease clocks
(gate runs without supervisor exit logic and simply reports idle_age_sec/controller_age_sec
for Flick's server Layer 3 to decide).

Sets FLK_SIDECAR=1 so gate installs workflow packs into the user's running ComfyUI custom_nodes
and never expects pod_boot.py to consume /tmp/flk-restart.flag.
"""
import atexit
import json
import os
import shutil
import signal
import sys
import time
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))

SIDECAR_YAML = Path("/tmp/flk_sidecar_models.yaml")
SIDECAR_INFO = Path("/tmp/flk-sidecar.json")
SIDECAR_PIDFILE = Path("/tmp/flk-sidecar.pid")
BUNDLE_FILES = (
    "sidecar_start.py", "gate.py", "idle_watchdog.py", "model_downloader.py",
    "cloud.json", "extra_model_paths.yaml", "model_registry.json",
)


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
    last = ""
    for cmd in attempts:
        p = subprocess_run(cmd)
        if p == 0:
            try:
                import aiohttp  # noqa: F401
                return
            except ImportError:
                pass
        last = f"pip exit {p}"
    raise RuntimeError(f"could not install aiohttp for sidecar gate: {last}")


def subprocess_run(cmd):
    import subprocess
    p = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    return p.returncode


def _pid_alive(pid, proc_root="/proc"):
    try:
        stat_txt = (Path(proc_root) / str(pid) / "stat").read_text(encoding="utf-8", errors="replace")
        rparen = stat_txt.rfind(")")
        state = stat_txt[rparen + 2:rparen + 3] if rparen != -1 else ""
        if state == "Z":
            return False
        return True
    except OSError:
        return False


def _proc_argv(pid_dir):
    try:
        raw = (pid_dir / "cmdline").read_bytes()
        return [a.decode("utf-8", "replace") for a in raw.split(b"\0") if a]
    except OSError:
        return []


def find_existing_sidecar_pids(proc_root="/proc", port=8189, exclude_pids=()):
    proc = Path(proc_root)
    excluded = set(exclude_pids or ())
    out = []
    try:
        entries = list(proc.iterdir())
    except OSError:
        return out
    for entry in entries:
        if not entry.name.isdigit():
            continue
        pid = int(entry.name)
        if pid <= 1 or pid in excluded:
            continue
        argv = _proc_argv(entry)
        if not argv:
            continue
        script_hit = any(os.path.basename(a) in ("sidecar_start.py", "gate.py") for a in argv[1:])
        if not script_hit:
            continue
        is_gate = any(os.path.basename(a) == "gate.py" for a in argv[1:]) and not any(
            os.path.basename(a) == "sidecar_start.py" for a in argv[1:]
        )
        if is_gate:
            try:
                env_raw = (entry / "environ").read_bytes().decode("utf-8", "replace")
                env_map = dict(kv.split("=", 1) for kv in env_raw.split("\0") if "=" in kv)
                pport = int(env_map.get("FLK_GATE_PORT", str(port)))
                if pport != int(port):
                    continue
            except (OSError, ValueError):
                pass
        out.append(pid)
    return sorted(set(out))


def stop_existing_sidecar(pidfile=None, proc_root="/proc", timeout=8.0, kill_fn=None, own_pid=None, port=8189):
    """SIGTERM stale sidecar/gate processes (pidfile + /proc match), wait up to timeout, SIGKILL fallback.

    `kill_fn` and `proc_root` are injectable for unit tests so fake pids never touch real processes.
    Returns dict {pids: [...], signalled: [(pid, sig)], killed: [pid]}.
    """
    pidfile = Path(pidfile) if pidfile is not None else SIDECAR_PIDFILE
    proc_root = str(proc_root)
    own_pid = int(os.getpid() if own_pid is None else own_pid)
    kill_fn = kill_fn or os.kill
    candidates = set(find_existing_sidecar_pids(proc_root=proc_root, port=port, exclude_pids=(own_pid,)))
    try:
        raw = pidfile.read_text(encoding="utf-8").strip()
        fpid = int(raw.split()[0])
        if fpid > 1 and fpid != own_pid:
            candidates.add(fpid)
    except (OSError, ValueError, IndexError):
        pass

    pids = sorted(candidates)
    signalled = []
    killed = []
    for pid in pids:
        try:
            kill_fn(pid, signal.SIGTERM)
            signalled.append((pid, int(signal.SIGTERM)))
        except (ProcessLookupError, PermissionError, OSError):
            continue

    if pids:
        deadline = time.time() + float(timeout)
        remaining = list(pids)
        while remaining and time.time() < deadline:
            time.sleep(min(0.1, max(0.0, deadline - time.time())))
            remaining = [p for p in remaining if _pid_alive(p, proc_root=proc_root)]
        for pid in remaining:
            try:
                kill_fn(pid, signal.SIGKILL)
                killed.append(pid)
            except (ProcessLookupError, PermissionError, OSError):
                pass
    return {"pids": pids, "signalled": signalled, "killed": killed}


def write_pidfile(pidfile=None, pid=None):
    pidfile = Path(pidfile) if pidfile is not None else SIDECAR_PIDFILE
    pid = int(os.getpid() if pid is None else pid)
    tmp = Path(str(pidfile) + ".tmp")
    tmp.write_text(str(pid) + "\n", encoding="utf-8")
    os.replace(tmp, pidfile)


def remove_own_pidfile(pidfile=None, pid=None):
    pidfile = Path(pidfile) if pidfile is not None else SIDECAR_PIDFILE
    pid = int(os.getpid() if pid is None else pid)
    try:
        if pidfile.read_text(encoding="utf-8").strip() == str(pid):
            pidfile.unlink(missing_ok=True)
    except OSError:
        pass


def save_bundle_to_volume(volume_mount):
    dest_dir = Path(volume_mount) / "flick-sidecar"
    try:
        dest_dir.mkdir(parents=True, exist_ok=True)
        for name in BUNDLE_FILES:
            src = HERE / name
            if src.is_file():
                shutil.copy2(str(src), str(dest_dir / name))
        return dest_dir
    except OSError as e:
        print(f"[flk-sidecar] could not save bundle copy to {dest_dir}: {e}", file=sys.stderr, flush=True)
        return dest_dir


def check_comfy(upstream, timeout=5):
    try:
        with urllib.request.urlopen(upstream.rstrip("/") + "/system_stats", timeout=timeout) as r:
            if r.status != 200:
                return False, f"HTTP {r.status}"
            return True, "ok"
    except Exception as e:
        return False, (str(e) or type(e).__name__)[:200]


def main():
    token = os.environ.get("FLK_TOKEN", "")
    if not token:
        print("[flk-sidecar] FLK_TOKEN environment variable is required and must be non-empty", file=sys.stderr, flush=True)
        return 2

    os.environ["FLK_SIDECAR"] = "1"
    os.environ["FLK_MODE"] = "sidecar"
    gate_port = int(os.environ.get("FLK_GATE_PORT", "8189"))
    stop_existing_sidecar(SIDECAR_PIDFILE, port=gate_port)
    write_pidfile(SIDECAR_PIDFILE, os.getpid())
    atexit.register(remove_own_pidfile, SIDECAR_PIDFILE, os.getpid())

    try:
        ensure_aiohttp()
    except Exception as e:
        print(f"[flk-sidecar] {e}", file=sys.stderr, flush=True)
        return 2

    import gate

    gs = gate.STATE
    gs.mode = "sidecar"
    volume_mount = gs.volume_mount
    bundle_dir = save_bundle_to_volume(volume_mount)
    durable_yaml = bundle_dir / "extra_model_paths.yaml"
    try:
        os.makedirs(os.path.join(volume_mount, "models"), exist_ok=True)
    except OSError:
        pass

    try:
        gate.render_extra_model_paths(HERE / "extra_model_paths.yaml", SIDECAR_YAML, volume_mount)
        gate.render_extra_model_paths(HERE / "extra_model_paths.yaml", durable_yaml, volume_mount)
    except Exception as e:
        print(f"[flk-sidecar] could not render sidecar extra model paths: {e}", file=sys.stderr, flush=True)
        return 1

    reachable, probe_detail = check_comfy(gs.comfy_upstream)
    info = {
        "mode": "sidecar",
        "volume_mount": volume_mount,
        "comfy_upstream": gs.comfy_upstream,
        "comfy_reachable": reachable,
        "extra_model_paths_yaml": str(SIDECAR_YAML),
        "durable_dir": str(bundle_dir),
        "note": (
            "Existing ComfyUI left running untouched. Durable bundle scripts saved in "
            f"{bundle_dir} (relaunch with `nohup setsid python3 {bundle_dir / 'sidecar_start.py'} >/tmp/flk-sidecar.log 2>&1 &` "
            "if the container resets). Sidecar /flk/prepare installs packs into your ComfyUI custom_nodes "
            f"and links {volume_mount}/models into your ComfyUI models folders automatically; "
            f"for ComfyUI restarts you can also pass --extra-model-paths-config {durable_yaml}."
        ),
    }
    tmp_info = Path(str(SIDECAR_INFO) + ".tmp")
    tmp_info.write_text(json.dumps(info, indent=2) + "\n", encoding="utf-8")
    os.replace(tmp_info, SIDECAR_INFO)

    if reachable:
        gate.set_status("ready", "Flick sidecar gate ready (adopted manual ComfyUI left untouched)", percent=100)
    else:
        gs.set_status(
            "starting",
            f"Gate sidecar running, but loopback ComfyUI on {gs.comfy_upstream} is unreachable ({probe_detail}) — model downloads still work",
            percent=10,
        )
        gs.touch_last_seen()

    # Foreground gate server inside this detached process — never exits PID 1 on idle/lease.
    gate.main(state=gs)
    return 0


if __name__ == "__main__":
    sys.exit(main())

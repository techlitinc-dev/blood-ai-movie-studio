"""Sidecar launcher for user-selected (adopted) manual RunPod pods.

Invoked via /exec as `nohup setsid python3 /opt/flick/sidecar_start.py ... &`.
Runs gate.py on FLK_GATE_PORT in foreground of this detached process. NEVER kills or restarts
existing ComfyUI or PID 1 on the manual pod, and never self-terminates on idle/lease clocks
(gate runs without supervisor exit logic and simply reports idle_age_sec/controller_age_sec
for Flick's server Layer 3 to decide).
"""
import json
import os
import subprocess
import sys
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))

SIDECAR_YAML = Path("/tmp/flk_sidecar_models.yaml")
SIDECAR_INFO = Path("/tmp/flk-sidecar.json")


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
        p = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        if p.returncode == 0:
            try:
                import aiohttp  # noqa: F401
                return
            except ImportError:
                pass
        last = (p.stderr or p.stdout or "")[-400:]
    raise RuntimeError(f"could not install aiohttp for sidecar gate: {last}")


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

    os.environ["FLK_MODE"] = "sidecar"
    try:
        ensure_aiohttp()
    except Exception as e:
        print(f"[flk-sidecar] {e}", file=sys.stderr, flush=True)
        return 2

    import gate

    gs = gate.STATE
    gs.mode = "sidecar"
    volume_mount = gs.volume_mount
    try:
        os.makedirs(os.path.join(volume_mount, "models"), exist_ok=True)
    except OSError:
        pass

    try:
        gate.render_extra_model_paths(HERE / "extra_model_paths.yaml", SIDECAR_YAML, volume_mount)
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
        "note": (
            "Existing ComfyUI left running untouched. Pass --extra-model-paths-config "
            f"{SIDECAR_YAML} on a user-confirmed ComfyUI restart so it scans {volume_mount}/models."
        ),
    }
    tmp_info = Path(str(SIDECAR_INFO) + ".tmp")
    tmp_info.write_text(json.dumps(info, indent=2) + "\n", encoding="utf-8")
    os.replace(tmp_info, SIDECAR_INFO)

    if reachable:
        gate.set_status("ready", "Flick sidecar gate ready (adopted manual ComfyUI left untouched)", percent=100)
    else:
        gs.set_status(
            "error",
            f"Gate sidecar running, but loopback ComfyUI on {gs.comfy_upstream} is unreachable ({probe_detail}) — model downloads still work",
            percent=0,
        )
        gs.touch_last_seen()

    # Foreground gate server inside this detached process — never exits PID 1 on idle/lease.
    gate.main(state=gs)
    return 0


if __name__ == "__main__":
    sys.exit(main())

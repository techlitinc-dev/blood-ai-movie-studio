"""Pod-local idle compute-stop watchdog for sidecar (manual) pods.

Pure-stdlib module (no aiohttp). Stops pod COMPUTE via RunPod API (`action: "stop"`), never deletes
the pod and never signals PID 1 or ComfyUI. Controller heartbeats never reset this clock, so closing
Flick never prevents auto-stop; active renders/downloads/prepare/uploads extend RunPod `stopAt`.
"""
from datetime import datetime, timezone

IDLE_WATCHDOG_TICK_SECONDS = 15.0
IDLE_WATCHDOG_EXTEND_EVERY_SECONDS = 120.0


def idle_watchdog_decide(now_ts, last_seen, queue_busy, fetch_running, lora_running,
                        prepare_running, uploads_active, idle_limit, active_ts, last_extend_ts):
    idle_limit = max(30.0, float(idle_limit or 600.0))
    busy = bool(queue_busy or fetch_running or lora_running or prepare_running or uploads_active > 0)
    act_ts = float(active_ts or now_ts)
    if float(last_seen or 0.0) > act_ts:
        act_ts = float(last_seen)
    if busy:
        act_ts = float(now_ts)
    last_ext = float(last_extend_ts or 0.0)
    extend_due = last_ext <= 0.0 or float(now_ts) - last_ext >= IDLE_WATCHDOG_EXTEND_EVERY_SECONDS
    if busy:
        if extend_due:
            return ("extend", act_ts, float(now_ts))
        return ("wait", act_ts, last_ext)
    if last_ext <= 0.0:
        return ("extend", act_ts, float(now_ts))
    if float(now_ts) - act_ts >= idle_limit:
        return ("stop", act_ts, last_ext)
    return ("wait", act_ts, last_ext)


def watchdog_rfc3339(epoch_sec):
    return datetime.fromtimestamp(float(epoch_sec), tz=timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def watchdog_apply_action(action, now_ts, idle_limit, http_fn):
    if action == "extend":
        stop_at = watchdog_rfc3339(now_ts + max(900.0, float(idle_limit) + 120.0))
        return http_fn("PATCH", "", {"stopAt": stop_at})
    if action == "stop":
        return http_fn("POST", "/action", {"action": "stop"})
    return None


def idle_watchdog_should_start(env):
    if env.get("FLK_IDLE_WATCHDOG", "") != "1":
        return False
    mode = env.get("FLK_MODE", "") or env.get("FLK_SIDECAR", "")
    if mode != "sidecar" and mode != "1":
        return False
    return bool(env.get("RUNPOD_API_KEY", "") and env.get("RUNPOD_POD_ID", ""))

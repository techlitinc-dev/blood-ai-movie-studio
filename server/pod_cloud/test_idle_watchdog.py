import os
import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))

import idle_watchdog as wd
import sidecar_start


class IdleWatchdogTests(unittest.TestCase):
    def test_bundle_includes_idle_watchdog_module(self):
        self.assertIn("idle_watchdog.py", sidecar_start.BUNDLE_FILES)

    def test_first_tick_seeds_stopat_and_idle_stop_posts_stop_action(self):
        action, act_ts, ext_ts = wd.idle_watchdog_decide(
            1000.0, 990.0, False, False, False, False, 0, 600.0, 1000.0, 0.0,
        )
        self.assertEqual(action, "extend")
        calls = []
        wd.watchdog_apply_action(action, 1000.0, 600.0, lambda m, p, b: calls.append((m, p, b)))
        self.assertEqual(calls[0][0], "PATCH")
        self.assertIn("stopAt", calls[0][2])
        calls.clear()

        action, act_ts, ext_ts = wd.idle_watchdog_decide(
            1600.5, 1000.0, False, False, False, False, 0, 600.0, act_ts, ext_ts,
        )
        self.assertEqual(action, "stop")
        wd.watchdog_apply_action(action, 1600.5, 600.0, lambda m, p, b: calls.append((m, p, b)))
        self.assertEqual(calls, [("POST", "/action", {"action": "stop"})])

    def test_activity_and_busy_states_reset_idle_clock_and_extend_stopat(self):
        _, act_ts, ext_ts = wd.idle_watchdog_decide(
            1000.0, 1000.0, False, False, False, False, 0, 600.0, 1000.0, 0.0,
        )
        _, act_ts, ext_ts = wd.idle_watchdog_decide(
            1300.0, 1000.0, True, False, False, False, 0, 600.0, act_ts, ext_ts,
        )
        self.assertEqual(act_ts, 1300.0)
        for kwargs in (
            {"queue_busy": True},
            {"fetch_running": True},
            {"lora_running": True},
            {"prepare_running": True},
            {"uploads_active": 1},
        ):
            vals = dict(queue_busy=False, fetch_running=False, lora_running=False,
                        prepare_running=False, uploads_active=0)
            vals.update(kwargs)
            action, act_ts, ext_ts = wd.idle_watchdog_decide(
                2000.0, 1000.0, vals["queue_busy"], vals["fetch_running"], vals["lora_running"],
                vals["prepare_running"], vals["uploads_active"], 600.0, 1100.0, ext_ts,
            )
            self.assertIn(action, ("extend", "wait"))
            self.assertEqual(act_ts, 2000.0)

    def test_last_seen_activity_and_never_controller_clock_drives_stop(self):
        _, act_ts, _ = wd.idle_watchdog_decide(
            1500.0, 1500.0, False, False, False, False, 0, 600.0, 1000.0, 1000.0,
        )
        self.assertEqual(act_ts, 1500.0)
        action, _, _ = wd.idle_watchdog_decide(
            2099.0, 1500.0, False, False, False, False, 0, 600.0, act_ts, 1500.0,
        )
        self.assertEqual(action, "wait")
        action, _, _ = wd.idle_watchdog_decide(
            2100.0, 1500.0, False, False, False, False, 0, 600.0, act_ts, 1500.0,
        )
        self.assertEqual(action, "stop")

    def test_should_start_requires_sidecar_flag_keys_and_pod_id(self):
        base = {"FLK_IDLE_WATCHDOG": "1", "FLK_MODE": "sidecar", "RUNPOD_API_KEY": "k", "RUNPOD_POD_ID": "p"}
        self.assertTrue(wd.idle_watchdog_should_start(base))
        self.assertFalse(wd.idle_watchdog_should_start({**base, "FLK_MODE": "boot"}))
        self.assertFalse(wd.idle_watchdog_should_start({**base, "RUNPOD_API_KEY": ""}))
        self.assertFalse(wd.idle_watchdog_should_start({**base, "FLK_IDLE_WATCHDOG": "0"}))


class _DummyLock:
    def __enter__(self):
        return self
    def __exit__(self, *a):
        return False


class _DummyState:
    def __init__(self, tmp):
        self.volume_mount = tmp
        self.lock = _DummyLock()
        self.prepare = {"percent": 0}
        self.touched = 0

    def touch_progress(self):
        self.touched += 1


class PrepareBytesTests(unittest.TestCase):
    def test_prepare_models_sync_reports_cumulative_bytes(self):
        import ast
        import tempfile
        import types
        import urllib.parse as _urlparse

        src = (HERE / "gate.py").read_text(encoding="utf-8")
        tree = ast.parse(src)
        fn_node = next(n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name == "_prepare_models_sync")
        mod = ast.Module(body=[fn_node], type_ignores=[])
        ast.fix_missing_locations(mod)

        with tempfile.TemporaryDirectory() as tmp:
            st = _DummyState(tmp)
            calls = []

            def fake_download(entry, models_root, token=None, progress=None, volume_mount=None):
                sz = int(entry.get("size") or 100)
                progress({"state": "downloading", "file_got": sz // 2, "file_size": sz})
                snap_mid = dict(st.prepare)
                progress({"state": "done", "file_got": sz, "file_size": sz})
                calls.append((entry["match"], token, snap_mid["bytes_done"], st.prepare["bytes_total"], st.prepare["bytes_done"]))

            ns = {
                "Path": Path,
                "os": os,
                "urllib": types.SimpleNamespace(parse=_urlparse),
                "STATE": st,
                "_CIVITAI_TOKEN_HOSTS": {"civitai.com", "www.civitai.com", "civitai.red", "www.civitai.red"},
                "model_downloader": types.SimpleNamespace(download_file=fake_download),
            }
            exec(compile(mod, "gate_ast", "exec"), ns)
            models = [
                {"folder": "loras", "match": "a.safetensors", "url": "https://example.com/a", "size": 100},
                {"folder": "loras", "match": "b.safetensors", "url": "https://huggingface.co/x/b", "size": 300},
            ]
            ns["_prepare_models_sync"](models, "hf-tok", "civ-tok")
            self.assertEqual(calls[0][2], 50)
            self.assertEqual(calls[0][4], 100)
            self.assertEqual(calls[1][2], 250)
            self.assertEqual(calls[1][4], 400)
            self.assertEqual(calls[1][3], 400)
            self.assertEqual(calls[0][1], None)
            self.assertEqual(calls[1][1], "hf-tok")


if __name__ == "__main__":
    unittest.main()

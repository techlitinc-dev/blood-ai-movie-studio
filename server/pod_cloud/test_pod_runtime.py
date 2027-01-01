"""Stdlib unittest suite for FLICKLONG pod runtime bundle and graph analyzer tool.

Run with aiohttp env:
    /tmp/podvenv/bin/python -m unittest discover -s server/pod_cloud -p 'test_*.py' -v
Also runs under plain system python3 (aiohttp-dependent tests skip cleanly).
Never makes internet calls: HTTP tests bind 127.0.0.1 ephemeral ports or use mocks/temp dirs.
"""
import asyncio
import collections
import hashlib
import http.server
import importlib.util
import json
import os
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
import time
import types
import unittest
import urllib.parse
from pathlib import Path
from unittest import mock

HERE = Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))

import model_downloader
import pod_boot
import pod_graph_tool
import sidecar_start

HAS_AIOHTTP = importlib.util.find_spec("aiohttp") is not None
if HAS_AIOHTTP:
    import gate
    from aiohttp import web as aio_web
    from aiohttp.test_utils import TestClient, TestServer

TOOL_PATH = HERE / "pod_graph_tool.py"
TEST_TOKEN = "gate-test-token-SECRET-999"
DISK_USAGE_NT = collections.namedtuple("disk_usage", "total used free")


def sha256_hex(b):
    return hashlib.sha256(b).hexdigest()


class _RangeFileHandler(http.server.BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        pass

    def do_GET(self):
        srv = self.server
        srv.requests.append((self.path, self.headers.get("Range")))
        parsed = urllib.parse.urlsplit(self.path)
        mode = parsed.path
        if mode == "/error500":
            self.send_response(500)
            self.end_headers()
            self.wfile.write(b"boom")
            return
        payload = srv.payload
        total = len(payload)
        range_hdr = self.headers.get("Range")
        start, end = 0, total - 1
        status = 200
        if range_hdr and range_hdr.startswith("bytes="):
            spec = range_hdr[6:].split(",")[0]
            a, _, b = spec.partition("-")
            if a.isdigit():
                start = int(a)
                end = min(int(b), total - 1) if b.isdigit() else total - 1
            elif b.isdigit():
                n = int(b)
                start = max(0, total - n)
            if start >= total or end < start:
                self.send_response(416)
                self.end_headers()
                return
            status = 206
        body = payload[start:end + 1]
        self.send_response(status)
        self.send_header("Content-Type", "application/octet-stream")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Accept-Ranges", "bytes")
        if status == 206:
            self.send_header("Content-Range", f"bytes {start}-{end}/{total}")
        self.end_headers()
        try:
            if getattr(srv, "stream_delay", 0):
                # Slow stream for mid-flight cancel tests
                step = 65536
                for i in range(0, len(body), step):
                    self.wfile.write(body[i:i + step])
                    self.wfile.flush()
                    time.sleep(srv.stream_delay)
            else:
                self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            pass


class LocalRangeServer:
    def __init__(self, payload):
        self.httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), _RangeFileHandler)
        self.httpd.daemon_threads = True
        self.httpd.payload = payload
        self.httpd.requests = []
        self.httpd.stream_delay = 0
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        self.thread.start()

    @property
    def port(self):
        return self.httpd.server_address[1]

    def url(self, path="/file", query=""):
        u = f"http://127.0.0.1:{self.port}{path}"
        return u + (("?" + query) if query else "")

    def close(self):
        self.httpd.shutdown()
        self.httpd.server_close()
        self.thread.join(timeout=3)


class GraphToolTests(unittest.TestCase):
    def setUp(self):
        self._cm_tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._cm_tmp.cleanup)
        patcher = mock.patch.dict(os.environ, {
            "FLK_CM_NO_NETWORK": "1",
            "FLK_CM_NODE_MAP_PATH": str(Path(self._cm_tmp.name) / "cm_map.json"),
        })
        patcher.start()
        self.addCleanup(patcher.stop)

    def _run_cli(self, mode, payload, py_exe="python3"):
        with tempfile.TemporaryDirectory() as td:
            p = Path(td) / "in.json"
            p.write_text(json.dumps(payload), encoding="utf-8")
            proc = subprocess.run(
                [py_exe, str(TOOL_PATH), mode, str(p)],
                stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, timeout=30,
            )
            data = json.loads(proc.stdout.strip())
            return proc.returncode, data

    def sample_vhs_graph(self):
        return {
            "1": {"class_type": "LoadImage", "inputs": {"image": "ref.png"}},
            "2": {"class_type": "LoadVideo", "inputs": {"video": "in.mp4"}},
            "3": {"class_type": "LoadAudio", "inputs": {"audio": "a.wav"}},
            "4": {"class_type": "UNETLoader", "inputs": {"unet_name": "model.safetensors", "weight_dtype": "default"}},
            "5": {"class_type": "KSampler", "inputs": {"seed": 42, "steps": 8, "model": ["4", 0], "cfg": 1.0, "sampler_name": "euler", "scheduler": "simple", "denoise": 1.0, "positive": ["6", 0], "negative": ["7", 0], "latent_image": ["9", 0]}},
            "6": {"class_type": "CLIPTextEncode", "inputs": {"text": "a cinematic shot", "clip": ["10", 0]}},
            "7": {"class_type": "CLIPTextEncode", "inputs": {"text": "bad", "clip": ["10", 0]}},
            "8": {"class_type": "VAEDecode", "inputs": {"samples": ["5", 0], "vae": ["11", 0]}},
            "9": {"class_type": "EmptyLTXVLatentVideo", "inputs": {"width": 768, "height": 512, "length": 97, "batch_size": 1}},
            "10": {"class_type": "CLIPLoader", "inputs": {"clip_name": "clip.safetensors", "type": "ltxv"}},
            "11": {"class_type": "VAELoader", "inputs": {"vae_name": "vae.safetensors"}},
            "12": {"class_type": "VHS_VideoCombine", "inputs": {"images": ["8", 0], "frame_rate": 24, "tiled": False, "loop": True, "filename_prefix": "flick/test", "format": "video/h264-mp4"}},
        }

    def sample_ltx_graph(self, with_audio=True):
        ins = {"frames": 81, "fps": 24}
        cv_ins = {"video": ["20", 0], "fps": 24}
        if with_audio:
            cv_ins["audio"] = ["14", 0]
        return {
            "13": {"class_type": "VAEDecode", "inputs": {"samples": ["15", 0], "vae": ["11", 0]}},
            "14": {"class_type": "LTXVAudioVAEDecode", "inputs": {"audio_vae": ["16", 0]}},
            "16": {"class_type": "VAELoader", "inputs": {"vae_name": "ltx-2.5-audio-vae-bf16.safetensors"}},
            "11": {"class_type": "VAELoader", "inputs": {"vae_name": "ltx-2.5-video-vae-bf16.safetensors"}},
            "15": {"class_type": "EmptyLTXVLatentVideo", "inputs": {"width": 640, "height": 384, "frames": 81}},
            "20": {"class_type": "LTXVSeparateAVLatent", "inputs": {"av_latent": ["13", 0]}},
            "21": {"class_type": "CreateVideo", "inputs": cv_ins},
            "22": {"class_type": "SaveVideo", "inputs": {"video": ["21", 0], "filename_prefix": "flk/out"}},
            "23": {"class_type": "UNETLoader", "inputs": {"unet_name": "ltx-2.5-22b-distilled-transformer-comfy-int8-convrot.safetensors", "weight_dtype": "default"}},
            "24": {"class_type": "LTXVEmptyLatentAudio", "inputs": {"generate_audio": True, "frames_number": 81}},
        }

    def test_vhs_analyze_keys_and_packs(self):
        rc, d = self._run_cli("analyze", {"graph_json": json.dumps(self.sample_vhs_graph())}, py_exe=sys.executable)
        self.assertEqual(rc, 0, d)
        for key in ("kind", "bindings", "models", "node_classes", "unknown_classes", "missing_packs", "models_summary"):
            self.assertIn(key, d)
        self.assertEqual(d["kind"], "video")
        self.assertIn("output_node_ids", d["bindings"])
        pack_ids = {p["id"] for p in d["missing_packs"]}
        self.assertIn("ComfyUI-VideoHelperSuite", pack_ids)
        vhs_pack = [p for p in d["missing_packs"] if p["id"] == "ComfyUI-VideoHelperSuite"][0]
        self.assertTrue(vhs_pack["git"].startswith("https://"))

    def test_audio_mux_create_video_save_video_and_silent(self):
        rc, d = self._run_cli("analyze", self.sample_ltx_graph(True))
        self.assertEqual(rc, 0, d)
        self.assertTrue(d["audio_mux"])
        self.assertTrue(d["bindings"]["audio_mux"])
        rc, ds = self._run_cli("analyze", self.sample_ltx_graph(False))
        self.assertEqual(rc, 0, ds)
        self.assertFalse(ds["audio_mux"])
        # Direct compute_audio_mux with non-selected leaf subset still walks SaveVideo -> CreateVideo
        self.assertTrue(pod_graph_tool.compute_audio_mux(self.sample_ltx_graph(True), ["22"]))
        self.assertFalse(pod_graph_tool.compute_audio_mux(self.sample_ltx_graph(False), ["22"]))

    def test_ui_format_rejected_and_ckpt_rejected(self):
        rc, d = self._run_cli("analyze", {"nodes": [{"id": 1}], "links": []})
        self.assertEqual(rc, 3)
        self.assertEqual(d["error"], "workflow_ui_format")
        g = {"1": {"class_type": "CheckpointLoaderSimple", "inputs": {"ckpt_name": "sd_xl.safetensors"}}}
        rc_ok, _ = self._run_cli("analyze", g)
        self.assertEqual(rc_ok, 0)
        g["1"]["inputs"]["ckpt_name"] = "old_weights.ckpt"
        rc_bad, db = self._run_cli("analyze", g)
        self.assertEqual(rc_bad, 3)
        self.assertIn("error", db)
        g2 = {"1": {"class_type": "CheckpointLoaderSimple", "inputs": {"ckpt_name": "old.pt"}}}
        rc_pt, _ = self._run_cli("analyze", g2)
        self.assertEqual(rc_pt, 3)

    def test_bool_extra_length_default_generate_audio_and_options_fields(self):
        g = self.sample_vhs_graph()
        extra = [
            {"token": "tiled_toggle", "node_id": "12", "input_key": "tiled", "kind": "bool"},
            {"token": "1bad-token", "node_id": "12", "input_key": "loop", "kind": "bool"},
            {"token": "seed", "node_id": "12", "input_key": "loop", "kind": "bool"},
            {"token": "steps_ex", "node_id": "5", "input_key": "steps", "kind": "num"},
        ]
        rc, d = self._run_cli("template", {"graph_json": json.dumps(g), "extra_params": extra})
        self.assertEqual(rc, 0, d)
        for key in ("template", "bindings", "models_json", "node_packs_json", "static_images_json", "max_refs", "frame_mode"):
            self.assertIn(key, d)
        tpl = json.loads(d["template"])
        self.assertEqual(tpl["12"]["inputs"]["tiled"], "__FLK_BOOL_tiled_toggle__")
        self.assertIsInstance(tpl["12"]["inputs"]["tiled"], str)
        self.assertIs(tpl["12"]["inputs"]["loop"], True)  # invalid token skipped
        self.assertEqual(tpl["5"]["inputs"]["steps"], "__FLK_NUM_steps_ex__")
        self.assertEqual(d["bindings"]["length_default"], 97)
        self.assertEqual(d["length_default"], 97)
        self.assertIn("output_node_ids", d["bindings"])
        self.assertIn("output_node_ids", d["bindings_json"])
        for ep in d["extra_params"]:
            for k in ("min", "max", "has_min", "has_max", "options_json"):
                self.assertIn(k, ep)
            self.assertIsInstance(ep["options_json"], str)

        # generate_audio boolean input gets built-in placeholder without entering user extras
        lg = self.sample_ltx_graph(True)
        rc, dl = self._run_cli("analyze", lg)
        self.assertEqual(rc, 0, dl)
        self.assertFalse(any(ep["input_key"] == "generate_audio" for ep in dl["extra_candidates"]))
        vb = pod_graph_tool.analyze_graph(self.sample_vhs_graph())
        vbool = {ep["input_key"] for ep in vb["extra_candidates"] if ep["kind"] == "bool"}
        self.assertTrue({"tiled", "loop"}.issubset(vbool), vbool)
        rc2, tl = self._run_cli("template", {"graph_json": json.dumps(lg), "bindings": dl["bindings"], "extra_params": []})
        self.assertEqual(rc2, 0, tl)
        tlt = json.loads(tl["template"])
        self.assertEqual(tlt["24"]["inputs"]["generate_audio"], "__FLK_BOOL_generate_audio__")

    def test_combo_options_from_embedded_input_metadata(self):
        g = self.sample_vhs_graph()
        g["12"]["input"] = {"required": {"format": [["video/h264-mp4", "video/webm"], {}]}}
        d = pod_graph_tool.analyze_graph(g)
        fm = [ep for ep in d["extra_candidates"] if ep["input_key"] == "format"][0]
        self.assertIn(fm["kind"], ("combo", "str"))
        self.assertEqual(json.loads(fm["options_json"]), ["video/h264-mp4", "video/webm"])

    def test_gated_models_unmapped_output_candidates_and_frame_modes(self):
        lg = self.sample_ltx_graph(True)
        lg["99"] = {"class_type": "TotallyUnknownPackNode", "inputs": {"x": 1}}
        d = pod_graph_tool.analyze_graph(lg)
        self.assertIn("TotallyUnknownPackNode", d["unmapped_classes"])
        self.assertIn("TotallyUnknownPackNode", d["unknown_classes"])
        self.assertTrue(all(p["git"].startswith("https://") for p in d["missing_packs"]))
        self.assertNotIn("TotallyUnknownPackNode", [p["dir"] for p in d["missing_packs"]])
        gmodels = [m for m in d["models"] if m["name"].startswith("ltx-2.5-22b")]
        self.assertTrue(gmodels and gmodels[0]["gated"] is True)
        # Unmatched LTX 2.5 filename heuristic also marks gated
        lg2 = dict(lg)
        lg2["30"] = {"class_type": "UNETLoader", "inputs": {"unet_name": "custom-ltx-2.5-other-finetune.safetensors"}}
        m2 = [m for m in pod_graph_tool.extract_models(lg2, pod_graph_tool.load_registry()) if m["node_id"] == "30"][0]
        self.assertTrue(m2["gated"])
        self.assertEqual(d["frame_mode"], "ltx_grid")

        h3g = {
            "1": {"class_type": "MiniMaxH3ImageToVideo", "inputs": {"width": 768, "height": 768, "length": 56, "prompt": "hi"}},
            "2": {"class_type": "SaveImage", "inputs": {"images": ["1", 0], "filename_prefix": "h3"}},
        }
        h3d = pod_graph_tool.analyze_graph(h3g)
        self.assertEqual(h3d["frame_mode"], "h3_grid")
        self.assertEqual(h3d["length_default"], 56)

        # Output candidates include all save nodes even when output_node_ids subset selected
        og = dict(self.sample_vhs_graph())
        og["13"] = {"class_type": "SaveImage", "inputs": {"images": ["8", 0], "filename_prefix": "still"}}
        rc, t = self._run_cli("template", {"graph_json": json.dumps(og), "bindings": {"output_node_ids": ["12"]}})
        self.assertEqual(rc, 0, t)
        cand_ids = {c["id"] for c in t["output_candidates"]}
        self.assertIn("12", cand_ids)
        self.assertIn("13", cand_ids)
        for c in t["output_candidates"]:
            self.assertEqual(set(c.keys()), {"id", "class_type", "label"})
        self.assertEqual(t["bindings"]["output_node_ids"], ["12"])

        # Pack registry mappings
        pg = {
            "1": {"class_type": "FaceDetailer", "inputs": {}},
            "2": {"class_type": "CannyEdgePreprocessor", "inputs": {}},
            "3": {"class_type": "IPAdapterAdvanced", "inputs": {}},
        }
        pd = pod_graph_tool.analyze_graph(pg)
        by_dir = {p["dir"]: p for p in pd["missing_packs"]}
        self.assertIn("ComfyUI-Impact-Pack", by_dir)
        self.assertIn("comfyui_controlnet_aux", by_dir)
        self.assertIn("ComfyUI_IPAdapter_plus", by_dir)
        for k in ("ComfyUI-Impact-Pack", "comfyui_controlnet_aux", "ComfyUI_IPAdapter_plus"):
            self.assertTrue(by_dir[k]["git"].startswith("https://github.com/"))
            self.assertEqual(by_dir[k]["commit"], "")


class DownloaderTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self._env = mock.patch.dict(os.environ, {"NO_PROXY": "127.0.0.1,localhost", "no_proxy": "127.0.0.1,localhost"})
        self._env.start()
        self.addCleanup(self._env.stop)
        self._res = mock.patch.object(model_downloader, "RESERVE_BYTES", 4 * 1024 * 1024)
        self._res.start()
        self.addCleanup(self._res.stop)

    def test_part_json_redacts_token_and_error_never_leaks_secret(self):
        payload = os.urandom(192 * 1024)
        srv = LocalRangeServer(payload)
        self.addCleanup(srv.close)
        secret = "SECRET123TOKENXYZ"
        # Serve piece 0 OK, piece >= 1 fails with HTTP 500 so .part.json stays on disk for inspection
        orig_get = _RangeFileHandler.do_GET

        def selective_get(handler):
            rng = handler.headers.get("Range", "")
            try:
                start = int(rng.split("=")[1].split("-")[0])
            except Exception:
                start = 0
            if start >= 131072:
                time.sleep(0.3)
                handler.send_response(500)
                handler.end_headers()
                return
            orig_get(handler)

        with mock.patch.object(_RangeFileHandler, "do_GET", selective_get):
            entry = {"id": "m1", "folder": "loras", "match": "m1.safetensors", "url": srv.url(query=f"token={secret}&type=Model"), "size": len(payload)}
            with mock.patch.object(model_downloader, "TRIES", 1):
                with self.assertRaises(Exception) as ctx:
                    model_downloader.download_file(entry, self.root / "models", chunk=65536, connections=2)
        self.assertNotIn(secret, str(ctx.exception))
        meta_path = self.root / "models" / "loras" / "m1.safetensors.part.json"
        self.assertTrue(meta_path.is_file(), "expected .part.json kept for network-error resume")
        meta_txt = meta_path.read_text(encoding="utf-8")
        self.assertNotIn(secret, meta_txt)
        meta = json.loads(meta_txt)
        self.assertNotIn("token=", meta.get("url", ""))
        self.assertIn("done", meta)

    def test_happy_path_download_and_sidecar_format_matches_gate(self):
        payload = os.urandom(96 * 1024)
        srv = LocalRangeServer(payload)
        self.addCleanup(srv.close)
        entry = {"id": "ok1", "folder": "loras", "match": "ok1.safetensors", "url": srv.url(query="token=SECRET999"), "size": len(payload), "sha256": sha256_hex(payload)}
        res = model_downloader.download_file(entry, self.root / "models", chunk=32768, connections=4)
        dest = Path(res["path"])
        self.assertEqual(dest.read_bytes(), payload)
        side_txt = Path(str(dest) + ".sha256").read_text(encoding="ascii")
        self.assertEqual(side_txt, res["sha256"] + "\n")
        # Cross-check reader format used by gate/model_downloader: first whitespace token
        self.assertEqual(side_txt.strip().split()[0], res["sha256"])
        self.assertFalse(Path(str(dest) + ".part.json").exists())

    def test_redact_token_strips_query_token(self):
        out = model_downloader.redact_token(f"fetch failed for https://civitai.com/api?token=SECRET123&x=2 ({'SECRET123'})", "SECRET123")
        self.assertNotIn("SECRET123", out)
        out2 = model_downloader.redact_token("err https://cdn.example/file?X-Amz-Signature=SECRET123")
        self.assertNotIn("SECRET123", out2)
        red_u = model_downloader.redact_url("https://u:p@example.com/f?token=SECRET123&X-Amz-Signature=abc&type=Model#frag")
        self.assertNotIn("SECRET123", red_u)
        self.assertNotIn("abc", red_u.split("?", 1)[-1])
        self.assertIn("type=Model", red_u)

    def test_civitai_cancel_midstream_removes_part_and_meta(self):
        srv = LocalRangeServer(os.urandom(8 * 1024 * 1024))
        srv.httpd.stream_delay = 0.01
        self.addCleanup(srv.close)
        dest = self.root / "models" / "loras" / "civ.safetensors"
        calls = [0]

        def should_cancel():
            calls[0] += 1
            return calls[0] > 2

        with self.assertRaises(model_downloader.DownloadCancelled):
            model_downloader.download_civitai(
                dest, version_id=12345, site="safe", token="CIVIT_SECRET_TOK",
                expected_size=0, should_cancel=should_cancel,
                url_builder=lambda site, vid, tok: srv.url(f"/dl/{vid}", f"token={tok}"),
            )
        self.assertFalse(Path(str(dest) + ".part").exists())
        self.assertFalse(Path(str(dest) + ".part.json").exists())
        self.assertFalse(dest.exists())

        # Pre-set threading.Event also cancels cleanly
        ev = threading.Event()
        ev.set()
        with self.assertRaises(model_downloader.DownloadCancelled):
            model_downloader.download_civitai(
                dest, version_id=12345, site="safe", token="CIVIT_SECRET_TOK",
                cancel_event=ev, url_builder=lambda site, vid, tok: srv.url(f"/dl/{vid}", f"token={tok}"),
            )

    def test_civitai_error_redacts_token_and_free_space_guard(self):
        dest = self.root / "loras" / "x.safetensors"
        with mock.patch.object(model_downloader, "make_opener") as mk:
            op = mk.return_value
            op.open.side_effect = OSError("socket failed for https://civitai.com/api/download?token=CIVIT_SECRET_777")
            with mock.patch.object(model_downloader, "TRIES", 1):
                with mock.patch.object(model_downloader, "RESERVE_BYTES", 1):
                    with self.assertRaises(RuntimeError) as ctx:
                        model_downloader.download_civitai(dest, 99, "safe", "CIVIT_SECRET_777")
            self.assertNotIn("CIVIT_SECRET_777", str(ctx.exception))

        # Upfront free-space check before any HTTP open
        with mock.patch.object(model_downloader.shutil, "disk_usage", return_value=DISK_USAGE_NT(10**12, 0, 100)):
            with mock.patch.object(model_downloader, "make_opener") as mk2:
                with self.assertRaises(model_downloader.VolumeFullError):
                    model_downloader.download_civitai(dest, 100, "safe", "tok", expected_size=1024)
                mk2.assert_not_called()

    def test_download_file_cancel_cleans_part(self):
        payload = os.urandom(4 * 1024 * 1024)
        srv = LocalRangeServer(payload)
        srv.httpd.stream_delay = 0.03
        self.addCleanup(srv.close)
        ev = threading.Event()
        entry = {"id": "c1", "folder": "loras", "match": "c1.safetensors", "url": srv.url(), "size": len(payload)}
        orig_open = model_downloader.make_opener

        def wrapped_opener():
            op = orig_open()
            real_open = op.open
            def slow_open(req, timeout=None):
                r = real_open(req, timeout=timeout)
                if (req.get_header("Range") or "") != "bytes=0-0":
                    ev.set()
                return r
            op.open = slow_open
            return op

        with mock.patch.object(model_downloader, "make_opener", side_effect=wrapped_opener):
            with self.assertRaises(model_downloader.DownloadCancelled):
                model_downloader.download_file(entry, self.root / "models", chunk=32768, connections=2, cancel_event=ev)
        dest = self.root / "models" / "loras" / "c1.safetensors"
        self.assertFalse(Path(str(dest) + ".part").exists())


class _FakeGateState:
    def __init__(self, now=1000.0):
        self.lock = threading.RLock()
        self.last_seen = now - 10.0
        self.last_controller_seen = now - 10.0
        self.started_at = now - 100.0
        self.last_progress_at = now - 10.0
        self.idle_seconds = 1200.0
        self.lease_seconds = 1200.0
        self.setup_limit = 10800.0
        self.status = {"stage": "ready", "detail": "ok", "percent": 100}
        self.status_calls = []
        self.ready_reached = True
        self.comfy_upstream = "http://127.0.0.1:1"

    def status_snapshot(self):
        return dict(self.status)

    def queue_busy(self, force=False, timeout=2.0):
        return False

    def set_status(self, stage, detail=None, percent=None, **kw):
        self.status.update(stage=stage, detail=detail, percent=percent)
        self.status_calls.append((stage, detail))

    def fetch_snapshot(self):
        return {"state": "idle"}

    def lora_snapshot(self):
        return {"state": "idle"}

    def uploads_active(self):
        return 0


class _FakeProc:
    def __init__(self, pid, rc=None):
        self.pid = pid
        self.returncode = rc
        self._rc = rc

    def poll(self):
        return self._rc


class PodBootTests(unittest.TestCase):
    def test_evaluate_supervisor_two_clocks(self):
        # Lease expiry fires even when queue busy / fetching
        code, reason = pod_boot.evaluate_supervisor(
            "ready", now=2000, started_at=0, last_seen=1990, last_controller_seen=0,
            last_progress_at=1990, idle_seconds=1200, lease_seconds=1000, setup_limit=10800,
            fetch_running=True, queue_busy=True,
        )
        self.assertEqual(code, 0)
        self.assertIn("lease", reason)
        # Idle expiry skipped while queue busy
        code2, _ = pod_boot.evaluate_supervisor(
            "ready", now=2000, started_at=0, last_seen=0, last_controller_seen=1990,
            last_progress_at=1990, idle_seconds=1200, lease_seconds=1000, setup_limit=10800,
            queue_busy=True,
        )
        self.assertIsNone(code2)

    def test_should_restart_comfy_backoff_window(self):
        ok0, rem0, _ = pod_boot.should_restart_comfy([100.0], now=101.0)
        self.assertFalse(ok0)
        self.assertAlmostEqual(rem0, 4.0)
        ok1, _, _ = pod_boot.should_restart_comfy([100.0], now=105.0)
        self.assertTrue(ok1)
        ok2, _, pruned = pod_boot.should_restart_comfy([100.0] * 6, now=110.0, max_crashes=5, window_s=600)
        self.assertFalse(ok2)
        self.assertEqual(len(pruned), 6)
        ok_old, _, pruned_old = pod_boot.should_restart_comfy([0.0], now=10000.0, max_crashes=5, window_s=600)
        self.assertTrue(ok_old)
        self.assertEqual(pruned_old, [])

    def test_required_packs_loader_valid_missing_corrupt(self):
        with tempfile.TemporaryDirectory() as td:
            vp = Path(td)
            self.assertEqual(pod_boot.load_required_packs(vp), [])
            rp = vp / "flick" / "required_packs.json"
            rp.parent.mkdir(parents=True)
            rp.write_text("{corrupt", encoding="utf-8")
            self.assertEqual(pod_boot.load_required_packs(vp), [])
            rp.write_text(json.dumps({"not": "list"}), encoding="utf-8")
            self.assertEqual(pod_boot.load_required_packs(vp), [])
            rp.write_text(json.dumps([
                {"dir": "PackA", "git": "https://github.com/o/PackA", "commit": "branch-1"},
                {"dir": "../evil", "git": "https://github.com/o/evil", "commit": ""},
                {"dir": "PackB", "git": "", "commit": ""},
            ]), encoding="utf-8")
            out = pod_boot.load_required_packs(vp)
            self.assertEqual(len(out), 1)
            self.assertEqual(out[0]["dir"], "PackA")
            self.assertEqual(out[0]["commit"], "branch-1")

    def test_write_comfy_state_atomic(self):
        with tempfile.TemporaryDirectory() as td:
            sp = Path(td) / "state.json"
            p = _FakeProc(4321)
            pod_boot.write_comfy_state(p, 1, state_path=sp)
            pod_boot.write_comfy_state(p, 2, boot_id="fixed-boot", state_path=sp)
            data = json.loads(sp.read_text(encoding="utf-8"))
            self.assertEqual(data["pid"], 4321)
            self.assertEqual(data["boot_count"], 2)
            self.assertEqual(data["boot_id"], "fixed-boot")
            self.assertIsInstance(data["started_ns"], int)
            self.assertFalse(list(Path(td).glob("*.tmp")))

    def test_startup_housekeeping_gc(self):
        with tempfile.TemporaryDirectory() as td:
            vp = Path(td)
            flag = vp / "restart.flag"
            flag.write_text("1")
            st_dir = vp / ".upload_staging"
            st_dir.mkdir(parents=True)
            old_st = st_dir / "uploadold1.part"
            old_st.write_bytes(b"x")
            fresh_st = st_dir / "uploadfresh1.part"
            fresh_st.write_bytes(b"y")
            now = time.time()
            os.utime(old_st, (now - 25 * 3600, now - 25 * 3600))
            ldir = vp / "models" / "loras"
            ldir.mkdir(parents=True)
            old_part = ldir / "old.safetensors.part"
            old_part.write_bytes(b"p")
            os.utime(old_part, (now - 8 * 86400, now - 8 * 86400))
            new_part = ldir / "new.safetensors.part"
            new_part.write_bytes(b"q")
            lock_dir = vp / ".locks" / "models"
            lock_dir.mkdir(parents=True)
            keep_lock = lock_dir / "a.lock"
            keep_lock.write_bytes(b"keep")
            pod_boot.startup_housekeeping(vp, flag_path=flag)
            self.assertFalse(flag.exists())
            self.assertFalse(old_st.exists())
            self.assertTrue(fresh_st.exists())
            self.assertFalse(old_part.exists())
            self.assertTrue(new_part.exists())
            self.assertTrue(keep_lock.exists())

    def test_supervisor_crash_autorestart_state_and_idle_clock(self):
        with tempfile.TemporaryDirectory() as td:
            now_box = [1000.0]
            gs = _FakeGateState(now=1000.0)
            flag = Path(td) / "restart.flag"
            state_file = Path(td) / "comfy_state.json"
            sup = pod_boot.Supervisor(gs, flag_path=flag, clock=lambda: now_box[0], state_path=state_file)
            sup.stop_child_fn = lambda proc, grace=1.0: None
            created = []
            def start_new():
                p = _FakeProc(200 + len(created))
                created.append(p)
                return p
            sup.start_child_fn = start_new
            dead = _FakeProc(101, rc=9)
            sup.comfy = dead
            ls_before = gs.last_seen

            code = sup.step()
            self.assertIsNone(code)
            self.assertEqual(sup.restarts_done, 0)
            self.assertEqual(gs.last_seen, ls_before, "crash detection must not touch idle clock")

            now_box[0] = 1006.0
            code2 = sup.step()
            self.assertIsNone(code2)
            self.assertEqual(sup.restarts_done, 1)
            self.assertEqual(gs.last_seen, ls_before, "crash auto-restart must not touch idle clock")
            st = json.loads(state_file.read_text(encoding="utf-8"))
            self.assertEqual(st["pid"], created[0].pid)
            self.assertTrue(st["boot_id"])
            self.assertGreaterEqual(st["boot_count"], 1)

            # Gate thread death -> return exit code 1 so PID 1 exits for terminateOnExit
            gh = types.SimpleNamespace(thread=types.SimpleNamespace(is_alive=lambda: False), error=None)
            sup_gh = pod_boot.Supervisor(gs, flag_path=flag, clock=lambda: now_box[0], gate_handle=gh)
            self.assertEqual(sup_gh.step(), 1)
            self.assertIn("gate server thread", sup_gh.exit_reason)

    def test_supervisor_gives_up_after_crash_burst(self):
        with tempfile.TemporaryDirectory() as td:
            now = 5000.0
            gs = _FakeGateState(now=now)
            gs.last_seen = now - 5.0
            sup = pod_boot.Supervisor(gs, flag_path=Path(td) / "f.flag", clock=lambda: now, state_path=Path(td) / "s.json")
            sup.comfy = _FakeProc(55, rc=2)
            sup.recent_crashes = [now - 10.0] * 6
            sup._dead_reported = True
            sup.stop_child_fn = lambda proc, grace=1.0: None
            sup.start_child_fn = lambda: self.fail("should not restart after crash burst")
            self.assertIsNone(sup.step())
            self.assertEqual(gs.status_snapshot()["stage"], "error")


class DownloaderReqFilterTests(unittest.TestCase):
    def test_requirements_without_torch_keeps_xformers_and_filters_torch(self):
        src = "torch==2.4.0\ntorchvision\ntorchaudio>=2.0\nxformers==0.0.28\ntorchsde\neinops\n"
        out = model_downloader.requirements_without_torch(src)
        lines = out.splitlines()
        self.assertIn("xformers==0.0.28", lines)
        self.assertIn("torchsde", lines)
        self.assertIn("einops", lines)
        self.assertFalse(any(l.startswith(("torch==", "torchvision", "torchaudio")) for l in lines))


class SidecarLauncherTests(unittest.TestCase):
    def test_stop_existing_sidecar_with_mocked_kill_and_pidfile(self):
        with tempfile.TemporaryDirectory() as td:
            pfile = Path(td) / "sidecar.pid"
            pfile.write_text("424242\n", encoding="utf-8")
            proc_root = Path(td) / "proc"
            proc_root.mkdir()
            calls = []
            def fake_kill(pid, sig):
                calls.append((pid, sig))
            res = sidecar_start.stop_existing_sidecar(
                pidfile=pfile, proc_root=proc_root, timeout=0.05, kill_fn=fake_kill, own_pid=99999,
            )
            self.assertIn(424242, res["pids"])
            self.assertTrue(any(pid == 424242 and sig == signal.SIGTERM for pid, sig in calls))
            self.assertNotIn(signal.SIGKILL, [sig for _, sig in calls])

    def test_pidfile_roundtrip(self):
        with tempfile.TemporaryDirectory() as td:
            pfile = Path(td) / "sc.pid"
            sidecar_start.write_pidfile(pfile, 123456)
            self.assertEqual(pfile.read_text().strip(), "123456")
            sidecar_start.remove_own_pidfile(pfile, 999999)
            self.assertTrue(pfile.exists())  # not ours -> untouched
            sidecar_start.remove_own_pidfile(pfile, 123456)
            self.assertFalse(pfile.exists())


@unittest.skipUnless(HAS_AIOHTTP, "aiohttp not installed (gate HTTP tests skipped)")
class GateHttpTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.td = tempfile.TemporaryDirectory()
        self.vol = Path(self.td.name) / "volume"
        self.vol.mkdir(parents=True)
        self.gs = gate.GateState(token=TEST_TOKEN, volume_mount=str(self.vol), port=0, mode="boot")
        self.patches = [
            mock.patch.object(gate, "STATUS_FILE", Path(self.td.name) / "status.json"),
            mock.patch.object(gate, "LORA_STATUS_FILE", Path(self.td.name) / "lora.json"),
            mock.patch.object(gate, "RESTART_FLAG_FILE", Path(self.td.name) / "restart.flag"),
            mock.patch.object(gate, "COMFY_STATE_FILE", Path(self.td.name) / "comfy_state.json"),
            mock.patch.object(gate, "commit_state_path", side_effect=lambda uid: Path(self.td.name) / f"commit-{uid}.json"),
            mock.patch.object(gate, "UPLOAD_MIN_FREE_BYTES", 1024 * 1024),
        ]
        for p in self.patches:
            p.start()
            self.addCleanup(p.stop)
        self.gs.set_status("ready", "ComfyUI is ready", percent=100)
        gate._PROC_CACHE["info"] = None
        gate._PROC_CACHE["at"] = 0.0
        self.app = gate.create_app(self.gs)
        self.server = TestServer(self.app, host="127.0.0.1", port=0)
        self.client = TestClient(self.server)
        await self.client.start_server()

    async def asyncTearDown(self):
        try:
            t = self.gs.prepare_task
            if t is not None and not t.done():
                t.cancel()
                try:
                    await t
                except (asyncio.CancelledError, Exception):
                    pass
        finally:
            await self.client.close()
            self.td.cleanup()

    async def req(self, method, path, auth=True, **kw):
        headers = dict(kw.pop("headers", {}) or {})
        if auth:
            headers["Authorization"] = f"Bearer {TEST_TOKEN}"
        return await self.client.request(method, path, headers=headers, **kw)

    def fake_comfy_info(self, root, input_dir=None, extra_argv=None):
        root = Path(root)
        root.mkdir(parents=True, exist_ok=True)
        (root / "main.py").write_text("# fake main.py\n", encoding="utf-8")
        argv = ["/usr/bin/python3", str(root / "main.py")]
        if input_dir:
            argv += ["--input-directory", str(input_dir)]
        if extra_argv:
            argv += list(extra_argv)
        return {"pid": 555777, "exe": sys.executable, "cwd": str(root), "root": str(root), "argv": argv}

    async def test_auth_health_coarse_and_sandbox(self):
        r = await self.client.get("/flk/files")
        self.assertEqual(r.status, 401)
        r = await self.client.get("/flk/health")
        self.assertEqual(r.status, 200)
        hj = await r.json()
        self.assertEqual(hj["stage"], "ready")
        self.assertEqual(hj.get("gate"), "ok")
        hs = json.dumps(hj)
        self.assertNotIn(str(self.vol), hs)
        self.assertNotIn(TEST_TOKEN, hs)
        self.assertNotIn("lora_fetch", hj)
        self.assertNotIn("fetch", hj)

        (self.vol / ".s3compat_uploads").mkdir(exist_ok=True)
        outside = Path(self.td.name) / "outside_dir"
        outside.mkdir(exist_ok=True)
        (self.vol / "models" / "loras").mkdir(parents=True, exist_ok=True)
        (self.vol / "models" / "loras" / "link_escape").symlink_to(outside, target_is_directory=True)
        for bad in ("models/../outside_dir", "models/loras/../../x", "models\\loras", "models/.s3compat_uploads/x", "models/loras/link_escape/f.safetensors"):
            rr = await self.req("POST", "/flk/fs/list", json={"path": bad})
            self.assertEqual(rr.status, 400, f"{bad} should be rejected")

        for cat in ("embeddings", "vae_approx", "audio_encoders", "model_patches"):
            self.assertIn(cat, gate.ALLOWED_CATEGORIES)
            self.assertIn(cat, gate.PREPARE_ALLOWED_CATEGORIES)
        rr2 = await self.req("POST", "/flk/fs/list", json={"path": "models/embeddings"})
        self.assertEqual(rr2.status, 200)

    async def test_model_upload_extensions_and_chunk_sha_commit(self):
        for bad_ext in ("bad.ckpt", "bad.pt", "bad.pth", "bad.bin", "bad.json"):
            r = await self.req("PUT", f"/flk/upload-model?path=models/loras/{bad_ext}&offset=0", data=b"abc")
            self.assertEqual(r.status, 400, bad_ext)

        r = await self.req("PUT", "/flk/upload-model?path=models/loras/custom/w.gguf&offset=0", data=b"ggufdata")
        self.assertEqual(r.status, 200)
        part = self.vol / "models" / "loras" / "custom" / "w.gguf.uploadpart"
        self.assertTrue(part.exists())

        # Classic /flk/upload begin -> chunks -> commit sha256 sidecar
        uid = "upltest_12345678"
        body = b"safetensors-payload-bytes"
        sha = sha256_hex(body)
        rb = await self.req("POST", "/flk/upload/begin", json={"upload_id": uid, "expected_size": len(body)})
        self.assertEqual(rb.status, 200)
        r1 = await self.req("PUT", f"/flk/upload?upload_id={uid}&offset=0", data=body[:8])
        self.assertEqual(r1.status, 200)
        r2 = await self.req("PUT", f"/flk/upload?upload_id={uid}&offset=8", data=body[8:])
        self.assertEqual(r2.status, 200)
        rc = await self.req("POST", "/flk/upload/commit", json={
            "upload_id": uid, "target_relpath": "models/loras/upl_ok.safetensors", "sha256": sha, "overwrite": False,
        })
        self.assertEqual(rc.status, 202)
        st = {}
        for _ in range(100):
            rs = await self.req("GET", f"/flk/upload/status?upload_id={uid}")
            st = await rs.json()
            if st["state"] not in ("verifying", "moving"):
                break
            await asyncio.sleep(0.05)
        self.assertEqual(st["state"], "done", st)
        dest = self.vol / "models" / "loras" / "upl_ok.safetensors"
        self.assertEqual(dest.read_bytes(), body)
        side = dest.with_name(dest.name + ".sha256")
        self.assertTrue(side.is_file())
        self.assertEqual(side.read_text("ascii").strip().split()[0], sha)

        # Wrong sha rejected and target not moved
        uid2 = "uplbad_12345678"
        await self.req("POST", "/flk/upload/begin", json={"upload_id": uid2})
        await self.req("PUT", f"/flk/upload?upload_id={uid2}&offset=0", data=body)
        rc2 = await self.req("POST", "/flk/upload/commit", json={
            "upload_id": uid2, "target_relpath": "models/loras/upl_bad.safetensors", "sha256": "0" * 64, "overwrite": False,
        })
        self.assertEqual(rc2.status, 202)
        st2 = {}
        for _ in range(100):
            rs2 = await self.req("GET", f"/flk/upload/status?upload_id={uid2}")
            st2 = await rs2.json()
            if st2["state"] not in ("verifying", "moving"):
                break
            await asyncio.sleep(0.05)
        self.assertEqual(st2["state"], "error")
        self.assertIn("sha256_mismatch", st2["error"])
        self.assertFalse((self.vol / "models" / "loras" / "upl_bad.safetensors").exists())

        # upload-model complete writes .sha256 sidecar and allows .gguf
        rmc = await self.req("POST", "/flk/upload-model/complete", json={
            "path": "models/loras/custom/w.gguf", "sha256": sha256_hex(b"ggufdata"),
        })
        self.assertEqual(rmc.status, 200)
        self.assertTrue((self.vol / "models" / "loras" / "custom" / "w.gguf.sha256").is_file())

    async def test_input_upload_offsets_freespace_sha_header_and_abort(self):
        uid = "inup_12345678"
        r1 = await self.req("PUT", f"/flk/input-upload?upload_id={uid}&offset=0", data=b"abcdef")
        self.assertEqual(r1.status, 200)
        # Conflicting overlap -> 409 offset_conflict with received_offset, no overwrite
        r_conf = await self.req("PUT", f"/flk/input-upload?upload_id={uid}&offset=2", data=b"XX")
        self.assertEqual(r_conf.status, 409)
        j_conf = await r_conf.json()
        self.assertEqual(j_conf["error"], "offset_conflict")
        self.assertEqual(j_conf["received_offset"], 6)
        # Matching overlap prefix -> appends only new tail
        r_tail = await self.req("PUT", f"/flk/input-upload?upload_id={uid}&offset=2", data=b"cdefEF")
        self.assertEqual(r_tail.status, 200)
        self.assertEqual((await r_tail.json())["received_offset"], 8)
        part = self.vol / "flick" / "data" / "input" / ".uploading" / f"{uid}.part"
        self.assertEqual(part.read_bytes(), b"abcdefEF")

        # Wrong X-FLK-SHA256 on commit -> 400 sha256_mismatch and bad .part removed
        rc_bad = await self.req("POST", "/flk/input-upload/commit", json={"upload_id": uid, "name": "vid.mp4"}, headers={"X-FLK-SHA256": "0" * 64})
        self.assertEqual(rc_bad.status, 400)
        self.assertEqual((await rc_bad.json())["error"], "sha256_mismatch")
        self.assertFalse(part.exists())

        # Correct X-FLK-SHA256 header commit
        payload = b"media-content"
        await self.req("PUT", f"/flk/input-upload?upload_id={uid}&offset=0", data=payload)
        rc_ok = await self.req("POST", "/flk/input-upload/commit", json={"upload_id": uid, "name": "vid.mp4"}, headers={"X-FLK-SHA256": sha256_hex(payload)})
        self.assertEqual(rc_ok.status, 200)
        jc = await rc_ok.json()
        self.assertEqual(jc["name"], "flicklong/vid.mp4")
        self.assertEqual((self.vol / "flick" / "data" / "input" / "flicklong" / "vid.mp4").read_bytes(), payload)

        # Low free space -> 507 on input-upload and upload-model (real disk_usage below mocked huge reserve)
        with mock.patch.object(gate, "UPLOAD_MIN_FREE_BYTES", 10**15):
            r_low1 = await self.req("PUT", f"/flk/input-upload?upload_id={uid}&offset=0", data=b"z")
            self.assertEqual(r_low1.status, 507)
            r_low2 = await self.req("PUT", "/flk/upload-model?path=models/loras/low.safetensors&offset=0", data=b"z")
            self.assertEqual(r_low2.status, 507)

        # Explicit input abort removes staged .part
        await self.req("PUT", f"/flk/input-upload?upload_id={uid}&offset=0", data=b"abcd")
        r_ab = await self.req("POST", "/flk/input-upload/abort", json={"upload_id": uid})
        self.assertEqual(r_ab.status, 200)
        self.assertFalse(part.exists())

    async def test_fs_delete_rmdir_core_protection_and_rename(self):
        base = self.vol / "models" / "loras"
        nested = base / "nested_dir"
        nested.mkdir(parents=True)
        (nested / "child.safetensors").write_bytes(b"x")
        r_full = await self.req("POST", "/flk/fs/delete", json={"path": "models/loras/nested_dir", "is_dir": True})
        self.assertEqual(r_full.status, 409)
        self.assertEqual((await r_full.json())["error"], "dir_not_empty")
        self.assertTrue((nested / "child.safetensors").exists())

        empty_d = base / "empty_dir"
        empty_d.mkdir()
        r_emp = await self.req("POST", "/flk/fs/delete", json={"path": "models/loras/empty_dir", "is_dir": True})
        self.assertEqual(r_emp.status, 200)
        self.assertFalse(empty_d.exists())

        core_rel = "models/vae/ltx-2.5-video-vae-bf16.safetensors"
        core_abs = self.vol / core_rel
        core_abs.parent.mkdir(parents=True, exist_ok=True)
        core_abs.write_bytes(b"core")
        r_p = await self.req("POST", "/flk/fs/delete", json={"path": core_rel})
        self.assertEqual(r_p.status, 409)
        self.assertEqual((await r_p.json())["error"], "core_model_protected")
        self.assertTrue(core_abs.exists())
        r_pa = await self.req("POST", "/flk/fs/delete", json={"path": core_rel, "allow_core": True})
        self.assertEqual(r_pa.status, 200)
        self.assertFalse(core_abs.exists())

        core2_rel = "models/vae/ltx-2.5-audio-vae-bf16.safetensors"
        core2_abs = self.vol / core2_rel
        core2_abs.parent.mkdir(parents=True, exist_ok=True)
        core2_abs.write_bytes(b"core2")
        r_rn = await self.req("POST", "/flk/fs/rename", json={"src": core2_rel, "dst": "models/vae/renamed.safetensors"})
        self.assertEqual(r_rn.status, 409)
        r_rn2 = await self.req("POST", "/flk/fs/rename", json={"src": core2_rel, "dst": "models/vae/renamed.safetensors", "allow_core": True})
        self.assertEqual(r_rn2.status, 200)

    def test_prepare_body_validation_direct(self):
        packs, models, hf, civitai, cc = gate._validate_prepare_body({
            "packs": [{"id": "KJ", "dir": "ComfyUI-KJNodes", "git": "https://github.com/kijai/ComfyUI-KJNodes", "commit": "main"}],
            "models": [{"folder": "loras", "match": "w.safetensors", "url": "http://127.0.0.1:34567/w.safetensors"}],
            "hf_token": "hf_secret_val",
            "civitai": "civ_secret_val",
            "check_classes": ["NodeA", "NodeB"],
        })
        self.assertEqual(civitai, "civ_secret_val")
        self.assertEqual(packs[0]["commit"], "main")
        self.assertEqual(hf, "hf_secret_val")
        self.assertEqual(cc, ["NodeA", "NodeB"])

        # Hex sha, tag name, and empty commit allowed; '..' rejected
        for good_c in ("", "908b255d84823bcd", "v0.50.0", "release-1.2_rc", "feature/x.y"):
            _ = gate._validate_prepare_body({"packs": [{"dir": "P1", "git": "https://github.com/a/b", "commit": good_c}]})
        for bad_c in ("..", "main..x", "-branch", ".hidden"):
            with self.assertRaises(gate._PrepareBadRequest) as ctx:
                gate._validate_prepare_body({"packs": [{"dir": "P1", "git": "https://github.com/a/b", "commit": bad_c}]})
            self.assertEqual(ctx.exception.code, "bad_pack_commit")

        with self.assertRaises(gate._PrepareBadRequest) as cg:
            gate._validate_prepare_body({"packs": [{"id": "MyPack", "dir": "MyPackDir", "git": "", "commit": ""}]})
        self.assertEqual(cg.exception.code, "pack_git_missing")
        self.assertIn("MyPackDir", cg.exception.detail)

        with self.assertRaises(gate._PrepareBadRequest):
            gate._validate_prepare_body({"models": [{"folder": "loras", "match": "w.safetensors", "url": "http://example.com/w.safetensors"}]})
        for good_u in ("http://localhost:9999/w.safetensors", "http://127.0.0.1/w.safetensors", "https://huggingface.co/a/b/resolve/main/w.safetensors"):
            m = gate._validate_prepare_body({"models": [{"folder": "embeddings", "match": "w.safetensors", "url": good_u}]})[1]
            self.assertEqual(len(m), 1)

        with self.assertRaises(gate._PrepareBadRequest):
            gate._validate_prepare_body({"check_classes": ["x" * 121]})
        with self.assertRaises(gate._PrepareBadRequest):
            gate._validate_prepare_body({"check_classes": [str(i) for i in range(501)]})

    async def test_prepare_singleflight_fingerprint_and_check_classes_outcome(self):
        started = asyncio.Event()
        release = asyncio.Event()
        run_bodies = []

        async def fake_run(packs, models, hf_token, check_classes=None, fingerprint="", civitai_token=""):
            run_bodies.append((list(check_classes or []), fingerprint))
            started.set()
            await release.wait()
            gate._set_prepare(state="done", stage="done", percent=100)

        with mock.patch.object(gate, "_run_prepare_async", side_effect=fake_run):
            body = {"packs": [], "models": [], "check_classes": ["ClassAlpha"]}
            r1 = await self.req("POST", "/flk/prepare", json=body)
            self.assertEqual(r1.status, 202)
            await asyncio.wait_for(started.wait(), timeout=3)
            # Same body while running -> 200 current status with same fingerprint
            r_same = await self.req("POST", "/flk/prepare", json={"packs": [], "models": [], "check_classes": ["ClassAlpha"]})
            self.assertEqual(r_same.status, 200)
            j_same = await r_same.json()
            self.assertEqual(j_same["state"], "running")
            self.assertEqual(j_same["fingerprint"], (await r1.json())["fingerprint"])
            # Different check_classes while running -> 409 prepare_busy with progress JSON
            r_diff = await self.req("POST", "/flk/prepare", json={"packs": [], "models": [], "check_classes": ["ClassBeta"]})
            self.assertEqual(r_diff.status, 409)
            j_diff = await r_diff.json()
            self.assertEqual(j_diff.get("code"), "prepare_busy")
            self.assertIn("percent", j_diff)
            self.assertEqual(j_diff["state"], "running")
            self.assertNotIn("hf", j_diff)
            release.set()
            await asyncio.wait_for(self.gs.prepare_task, timeout=3)

        # Simulated restart returning True while /object_info lacks check_classes -> never done
        self.gs.comfy_upstream = "http://127.0.0.1:9"
        with mock.patch.object(gate, "_restart_comfy_and_wait", return_value=True), \
             mock.patch.object(gate, "fetch_object_info_dict", return_value={"OtherNode": {}}):
            self.gs.prepare.update({"state": "running", "error": ""})
            await gate._run_prepare_async([], [], "", ["MissingClassA", "MissingClassB"], "fp")
        st = gate._prepare_snapshot()
        self.assertEqual(st["state"], "error")
        self.assertIn("Missing ComfyUI node classes after prepare:", st["detail"])
        self.assertIn("MissingClassA", st["detail"])
        self.assertIn("MissingClassB", st["detail"])

        # Pure helper check
        ok, missing = gate.check_classes_present({"A": {}}, ["A", "B"])
        self.assertFalse(ok)
        self.assertEqual(missing, ["B"])
        self.assertEqual(gate.check_classes_present({"A": {}}, []), (True, []))

    async def test_restart_comfy_and_wait_strict_new_boot(self):
        oi_payload = {"ReadyNode": {}}

        app = aio_web.Application()
        async def oi(req):
            return aio_web.json_response(oi_payload)
        app.router.add_get("/object_info", oi)
        comfy_srv = TestServer(app, host="127.0.0.1", port=0)
        await comfy_srv.start_server()
        self.addAsyncCleanup(comfy_srv.close)

        self.gs.comfy_upstream = f"http://127.0.0.1:{comfy_srv.port}"
        sp = Path(self.td.name) / "cstate.json"
        fp = Path(self.td.name) / "flag"
        sp.write_text(json.dumps({"pid": 111, "boot_id": "old-b1", "started_ns": 1, "boot_count": 1}))

        # Case 1: flag never consumed -> restart_pending, never True from old /object_info 200
        with self.assertRaises(gate._PrepareStageError) as c1:
            await asyncio.to_thread(gate._restart_comfy_and_wait, ["ReadyNode"], 0.8, 0.3, sp, fp)
        self.assertEqual(c1.exception.code, "restart_pending")

        # Case 2: flag consumed but boot identity unchanged while old /object_info 200 -> restart_timeout
        def consume_only():
            time.sleep(0.15)
            fp.unlink(missing_ok=True)
        t1 = threading.Thread(target=consume_only)
        t1.start()
        with self.assertRaises(gate._PrepareStageError) as c2:
            await asyncio.to_thread(gate._restart_comfy_and_wait, ["ReadyNode"], 0.8, 0.4, sp, fp)
        self.assertEqual(c2.exception.code, "restart_timeout")
        t1.join(timeout=2)

        # Case 3: flag consumed + new boot_id/pid/boot_count -> True with classes present
        def consume_and_spawn():
            time.sleep(0.15)
            sp.write_text(json.dumps({"pid": 222, "boot_id": "new-b2", "started_ns": 2, "boot_count": 2}))
            fp.unlink(missing_ok=True)
        t2 = threading.Thread(target=consume_and_spawn)
        t2.start()
        ok = await asyncio.to_thread(gate._restart_comfy_and_wait, ["ReadyNode"], 3.0, 1.0, sp, fp)
        self.assertTrue(ok)
        t2.join(timeout=2)

    async def test_sidecar_discovery_symlinks_input_dir_and_manual_restart(self):
        user_root = Path(self.td.name) / "user_comfy"
        (user_root / "models").mkdir(parents=True)
        user_input = Path(self.td.name) / "custom_input"
        user_input.mkdir()
        extra_base = Path(self.td.name) / "extra_models_base"
        (extra_base / "models" / "loras").mkdir(parents=True)
        yaml_path = Path(self.td.name) / "extra_model_paths.yaml"
        yaml_path.write_text(f"user_extra:\n  base_path: {extra_base}\n  loras: models/loras\n", encoding="utf-8")

        # Fake /proc tree for discover_comfy_process
        fake_proc = Path(self.td.name) / "proc"
        pdir = fake_proc / "424200"
        pdir.mkdir(parents=True)
        info_real = self.fake_comfy_info(user_root, user_input, ["--extra-model-paths-config", str(yaml_path)])
        (pdir / "cmdline").write_bytes(b"\0".join(a.encode() for a in info_real["argv"]) + b"\0")
        (pdir / "exe").symlink_to(sys.executable)
        (pdir / "cwd").symlink_to(user_root)
        disc = gate.discover_comfy_process(proc_root=str(fake_proc), force=True)
        self.assertIsNotNone(disc)
        self.assertEqual(disc["pid"], 424200)
        self.assertEqual(disc["root"], str(user_root))
        self.assertEqual(Path(disc["exe"]).resolve(), Path(sys.executable).resolve())
        self.assertEqual(gate.comfy_user_input_dir(disc), str(user_input))
        # Fallback input dir when --input-directory absent
        info_no_in = dict(disc, argv=[sys.executable, str(user_root / "main.py")])
        self.assertEqual(gate.comfy_user_input_dir(info_no_in), str(user_root / "input"))

        # Volume models -> symlinks into user models dir; never overwrite real file
        v_lora = self.vol / "models" / "loras"
        (v_lora / "sub").mkdir(parents=True)
        (v_lora / "sub" / "new_lora.safetensors").write_bytes(b"vol-lora")
        (v_lora / "clash.safetensors").write_bytes(b"from-volume")
        user_lora_dir = user_root / "models" / "loras"
        user_lora_dir.mkdir(parents=True, exist_ok=True)
        clash_user = user_lora_dir / "clash.safetensors"
        clash_user.write_bytes(b"user-real-file")
        v_diff = self.vol / "models" / "diffusion_models"
        v_diff.mkdir(parents=True)
        (v_diff / "w.safetensors").write_bytes(b"diff")

        with mock.patch.object(gate, "discover_comfy_process", return_value=info_real):
            syn = gate.sync_sidecar_model_links(volume_mount=str(self.vol), info=info_real)
            self.assertGreaterEqual(syn["linked"], 3)
            l1 = user_lora_dir / "sub" / "new_lora.safetensors"
            self.assertTrue(l1.is_symlink())
            self.assertEqual(l1.read_bytes(), b"vol-lora")
            self.assertFalse(clash_user.is_symlink())
            self.assertEqual(clash_user.read_bytes(), b"user-real-file")
            self.assertTrue(syn["warnings"])
            self.assertTrue((user_root / "models" / "diffusion_models" / "w.safetensors").is_symlink())
            self.assertTrue((extra_base / "models" / "loras" / "sub" / "new_lora.safetensors").is_symlink())
            syn2 = gate.sync_sidecar_model_links(volume_mount=str(self.vol), info=info_real)
            self.assertEqual(syn2["linked"], 0)

        # Sidecar input upload lands in user's input dir and returns flicklong/<name>
        with mock.patch.dict(os.environ, {"FLK_SIDECAR": "1", "FLK_MODE": "sidecar"}), \
             mock.patch.object(gate, "discover_comfy_process", return_value=info_real):
            self.gs.mode = "sidecar"
            uid = "scinput_1234"
            await self.req("PUT", f"/flk/input-upload?upload_id={uid}&offset=0", data=b"sidecar-media")
            rc = await self.req("POST", "/flk/input-upload/commit", json={"upload_id": uid, "name": "in.mp4"})
            self.assertEqual(rc.status, 200)
            self.assertEqual((await rc.json())["name"], "flicklong/in.mp4")
            self.assertEqual((user_input / "flicklong" / "in.mp4").read_bytes(), b"sidecar-media")
            self.assertFalse((self.vol / "flick" / "data" / "input" / "flicklong" / "in.mp4").exists())
            self.gs.mode = "boot"

        # Sidecar prepare with manager absent -> manual_restart_required (never done), HTTP 200 GET status
        app = aio_web.Application()
        async def oi2(req):
            return aio_web.json_response({"KnownPackNode": {}})
        async def reboot404(req):
            return aio_web.json_response({"error": "not found"}, status=404)
        app.router.add_get("/object_info", oi2)
        app.router.add_post("/api/manager/reboot", reboot404)
        srv = TestServer(app, host="127.0.0.1", port=0)
        await srv.start_server()
        self.addAsyncCleanup(srv.close)
        self.gs.comfy_upstream = f"http://127.0.0.1:{srv.port}"

        with mock.patch.dict(os.environ, {"FLK_SIDECAR": "1", "FLK_MODE": "sidecar"}), \
             mock.patch.object(gate, "discover_comfy_process", return_value=info_real), \
             mock.patch.object(gate, "_prepare_packs_sync", return_value=True):
            self.gs.mode = "sidecar"
            self.gs.prepare.update({"state": "running", "error": "", "fingerprint": "fp-sc"})
            await gate._run_prepare_async([{"dir": "DummyPack", "git": "https://github.com/a/b", "commit": ""}], [], "", ["MissingAfterInstall"], "fp-sc")
            rstat = await self.req("GET", "/flk/prepare")
            self.assertEqual(rstat.status, 200)
            js = await rstat.json()
            self.assertEqual(js["state"], "manual_restart_required")
            self.assertIn("restart this pod's ComfyUI to load them", js["detail"])
            self.assertNotEqual(js["state"], "done")
            self.gs.mode = "boot"

    async def test_lora_cancel_endpoint_and_status_fields(self):
        r_unauth = await self.client.post("/flk/lora/cancel")
        self.assertEqual(r_unauth.status, 401)
        r_idle = await self.req("POST", "/flk/lora/cancel")
        self.assertEqual(r_idle.status, 200)
        self.assertEqual(await r_idle.json(), {"ok": True, "cancelled": False})

        ev = threading.Event()
        self.gs.lora_cancel_event = ev
        self.gs.lora_fetch.update({"state": "running", "job_key": "j1", "detail": ""})
        rc = await self.req("POST", "/flk/lora/cancel")
        self.assertEqual(rc.status, 200)
        self.assertEqual(await rc.json(), {"ok": True, "cancelled": True})
        self.assertTrue(ev.is_set())
        self.assertEqual(self.gs.lora_fetch["state"], "idle")

        rg = await self.req("GET", "/flk/lora/fetch")
        jg = await rg.json()
        for field in ("state", "job_key", "percent", "bytesDone", "bytesTotal", "speed", "error", "detail", "rel_path", "sha256", "rel_folder"):
            self.assertIn(field, jg)

        # Worker catching DownloadCancelled leaves state idle (not error/downloading)
        with mock.patch.object(gate.model_downloader, "download_civitai", side_effect=model_downloader.DownloadCancelled("cancelled")):
            gate._run_lora_fetch("j2", 12, "safe", "", "a.safetensors", Path(self.td.name) / "a.safetensors", 0, "", "tok", "a.safetensors", cancel_event=threading.Event(), seq=None)
        self.assertEqual(self.gs.lora_fetch["state"], "idle")
        self.assertNotIn("CIVIT", json.dumps(self.gs.lora_snapshot()))

    def test_prepare_packs_fetches_and_checks_out_branch_ref(self):
        cn = self.vol / "flick" / "comfy" / "custom_nodes"
        dest = cn / "BranchPack"
        (dest / ".git").mkdir(parents=True)
        (dest / ".git" / "FETCH_HEAD").write_text("abc\n", encoding="utf-8")
        calls = []
        shas = iter(["1111111111111111", "2222222222222222"])

        def fake_git_out(args, timeout=120):
            calls.append(list(args))
            if args and args[-2:] == ["rev-parse", "HEAD"]:
                return next(shas)
            return ""

        with mock.patch.object(gate, "_pack_target_dirs", return_value=(cn, str(self.vol / "venv_py"), False)), \
             mock.patch.object(gate, "_git_out", side_effect=fake_git_out):
            changed = gate._prepare_packs_sync([{"dir": "BranchPack", "git": "https://github.com/a/b", "commit": "feature/v1.2"}])
        self.assertTrue(changed)
        flat = [" ".join(c) for c in calls]
        self.assertTrue(any("fetch" in s and "feature/v1.2" in s for s in flat), flat)
        self.assertTrue(any("checkout" in s and "FETCH_HEAD" in s for s in flat), flat)

    async def test_upload_image_multipart_proxy_and_sidecar_manager_reboot_success(self):
        seen = {}
        reboot_state = {"rebooting": False, "down_seen": False}

        async def upload_img(req):
            reader = await req.multipart()
            fields = {}
            while True:
                part = await reader.next()
                if part is None:
                    break
                fields[part.name] = await part.read()
            seen["fields"] = fields
            return aio_web.json_response({"name": "flick_test.png", "subfolder": "", "type": "input"})

        async def oi(req):
            if reboot_state["rebooting"] and not reboot_state["down_seen"]:
                reboot_state["down_seen"] = True
                return aio_web.json_response({"down": True}, status=503)
            return aio_web.json_response({"NewPackClass": {}, "LoadImage": {}})

        async def reboot(req):
            reboot_state["rebooting"] = True
            return aio_web.json_response({"ok": True})

        app = aio_web.Application()
        app.router.add_post("/upload/image", upload_img)
        app.router.add_get("/object_info", oi)
        app.router.add_post("/api/manager/reboot", reboot)
        srv = TestServer(app, host="127.0.0.1", port=0)
        await srv.start_server()
        self.addAsyncCleanup(srv.close)
        self.gs.comfy_upstream = f"http://127.0.0.1:{srv.port}"

        import aiohttp as _aiohttp
        form = _aiohttp.FormData()
        form.add_field("image", b"png-bytes", filename="flick_test.png", content_type="image/png")
        r = await self.req("POST", "/upload/image", data=form)
        self.assertEqual(r.status, 200)
        self.assertEqual(seen["fields"].get("image"), b"png-bytes")

        user_root = Path(self.td.name) / "mgr_user"
        info_real = self.fake_comfy_info(user_root)
        with mock.patch.dict(os.environ, {"FLK_SIDECAR": "1", "FLK_MODE": "sidecar"}), \
             mock.patch.object(gate, "discover_comfy_process", return_value=info_real), \
             mock.patch.object(gate, "SIDECAR_REBOOT_TIMEOUT", 8.0), \
             mock.patch.object(gate, "_prepare_packs_sync", return_value=True):
            self.gs.mode = "sidecar"
            self.gs.prepare.update({"state": "running", "error": ""})
            await gate._run_prepare_async(
                [{"dir": "MgrPack", "git": "https://github.com/a/b", "commit": ""}],
                [], "", ["NewPackClass"], "fp-mgr",
            )
            self.assertEqual(gate._prepare_snapshot()["state"], "done", gate._prepare_snapshot())
            self.assertTrue(gate._prepare_snapshot()["restarted"])
            self.assertTrue(reboot_state["down_seen"])
            self.gs.mode = "boot"

    async def test_comfy_state_exposed_in_health_and_status(self):
        gate.COMFY_STATE_FILE.write_text(json.dumps({"pid": 4242, "boot_id": "boot-xyz", "started_ns": 1, "boot_count": 7}))
        rh = await self.client.get("/flk/health")
        jh = await rh.json()
        self.assertEqual(jh["comfy_pid"], 4242)
        self.assertEqual(jh["comfy_boot_id"], "boot-xyz")
        self.assertEqual(jh["boot_count"], 7)
        rs = await self.req("GET", "/flk/status")
        js = await rs.json()
        self.assertEqual(js["comfy_pid"], 4242)
        self.assertEqual(js["boot_count"], 7)


if __name__ == "__main__":
    unittest.main()

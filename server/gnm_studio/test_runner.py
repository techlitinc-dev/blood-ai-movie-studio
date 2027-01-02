"""Offline tests for vendored PixelEasel engine + Flick runner glue (no ComfyUI)."""

import json
import os
import sys
import tempfile
import unittest
from pathlib import Path

os.environ.setdefault("OPENBLAS_NUM_THREADS", "1")
os.environ.setdefault("OMP_NUM_THREADS", "1")

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]
for _d in (HERE, REPO / "data/gnm_models/act_pydeps", REPO / "data/gnm_models/torch_cpu", Path("data/gnm_models/act_pydeps"), Path("data/gnm_models/torch_cpu")):
    if _d.exists() and str(_d) not in sys.path:
        sys.path.insert(0, str(_d))

import numpy as np


class PureMotionAndScriptTests(unittest.TestCase):
    def test_script_parse_and_blocks(self):
        from engine import motion, script

        k, missed = script.parse("0s neutral, looks left\n1s surprised\n2.5s big smile, winks left", 4)
        self.assertEqual(missed, [])
        self.assertTrue(any(x["face"].get("wink_left") for x in k))
        self.assertEqual(script.parse("dancing", 4)[1], ["dancing"])

        e = motion.read_edit(json.dumps({"blocks": [
            {"start": 1, "end": 2, "face": {"smile": 1}, "mode": "replace"},
            {"start": 2, "end": 3, "face": {"kiss": 1}, "mode": "add"},
        ]}), 4)
        w = e[0]
        self.assertEqual(motion.weights(w, 0.8, 4), [0, 0])
        self.assertEqual(motion.weights(w, 1.5, 4), [1, 0])
        self.assertEqual(motion.weights(w, 3.2, 4), [0, 0])

    def test_runner_pack_and_motion_npz_roundtrip(self):
        from engine import model, motion, controls, runner as R

        head_obj = type("H", (), {})()
        head_obj.n_vertices = 17821
        # pack alignment check without heavy model
        info = {"hello": 1}
        a = np.arange(6, dtype=np.float32).reshape(2, 3)
        b = np.array([[1, 2, 3]], dtype=np.uint32)
        blob = R.pack(dict(info), ("a", a), ("b", b))
        import struct
        n = struct.unpack("<I", blob[:4])[0]
        self.assertEqual(n % 4, 0)
        hdr = json.loads(blob[4:4 + n].decode())
        self.assertEqual(hdr["arrays"][0][0], "a")
        self.assertEqual(hdr["arrays"][0][3], 6)

        m = motion.still(253, 383, 12, 24.0)
        m.expression[3, 10] = 1.5
        m.focal = 1.5
        m.translation = np.zeros((12, 3), dtype=np.float32)
        m.size = (512, 512)
        with tempfile.TemporaryDirectory() as td:
            p = Path(td) / "m.npz"
            R.save_motion_npz(m, p)
            m2 = R.load_motion_npz(p)
            self.assertEqual(m2.frames, 12)
            self.assertAlmostEqual(float(m2.expression[3, 10]), 1.5, places=4)
            self.assertEqual(m2.size, (512, 512))

    def test_pick_size_rules(self):
        from engine import runner as R
        self.assertEqual(R.pick_size("1:1", 0, 0, None, 640), (640, 640))
        self.assertEqual(R.pick_size("16:9", 0, 0, None, 640), (640, 368))
        self.assertEqual(R.pick_size("Auto", 0, 0, (864, 768), 1024), (864, 768))


class ModelEngineTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.mp = Path("data/gnm_models/pixel_easel/gnm_head_v4.npz")
        if not cls.mp.exists():
            cls.mp = REPO / "data/gnm_models/pixel_easel/gnm_head_v4.npz"

    def test_render_single_frame_stream(self):
        from engine import runner as R

        if not self.mp.exists():
            self.skipTest("GNM v4 head weights not downloaded")
        head, _ren, controls = R.tools()
        base = R.mo.still(head.n_identity, head.n_expression, 4, 24.0)
        base.extra["from_script_still"] = True
        m, info = R.build_final_motion({"script": "0s smile\n0.2s kiss", "seconds": 0.2, "fps": 24, "size": "1:1", "longest_side": 256, "framing": "Head", "style": "Grey", "background": "Dark", "poses": "{}"}, head, controls, base_motion=base)
        self.assertGreater(m.frames, 0)
        rows = list(R.iter_render_frames(m, "Head", 256, 256, maps=["depth", "normal"], ss=1))
        self.assertEqual(len(rows), m.frames)
        self.assertEqual(rows[0][1]["head"].shape, (256, 256, 3))
        self.assertEqual(rows[0][1]["depth"].shape, (256, 256, 3))


if __name__ == "__main__":
    unittest.main()


class SidecarHttpRoutingTests(unittest.TestCase):
    def test_http_routes_dispatch_without_swallowing_elifs(self):
        import json, threading, urllib.request, urllib.error, shutil, queue
        from http.server import ThreadingHTTPServer
        import importlib.util

        spec = importlib.util.spec_from_file_location('gs_service_http_test', HERE / 'service.py')
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)

        jobs = {}
        eng = object.__new__(mod.Engine)
        eng.ready = True
        eng.jobs = jobs
        eng.lock = threading.Lock()
        eng.queue = queue.Queue()
        eng.last_activity = 0.0
        eng.bases = {}
        eng.base_meta = {}
        eng.handle_data = lambda b: (200, {'ok': True, 'result_json': '{"keys":[]}', 'url': '/media/blobs/x.bin'})
        eng._job_public = mod.Engine._job_public.__get__(eng)
        eng._set_job = mod.Engine._set_job.__get__(eng)

        handler = mod.make_handler(eng)
        srv = ThreadingHTTPServer(('127.0.0.1', 0), handler)
        t = threading.Thread(target=srv.serve_forever, daemon=True)
        t.start()
        base = f'http://127.0.0.1:{srv.server_address[1]}'

        def post(path, body):
            r = urllib.request.Request(base + path, method='POST', headers={'Content-Type': 'application/json'}, data=json.dumps(body).encode())
            try:
                resp = urllib.request.urlopen(r, timeout=5)
                return resp.status, json.loads(resp.read())
            except urllib.error.HTTPError as e:
                return e.code, json.loads(e.read())

        tmp_jd = tempfile.mkdtemp(prefix='gs_ut_job_')
        try:
            st, d = post('/data', {'op': 'script', 'text': '0s smile', 'seconds': 4})
            self.assertEqual(st, 200)
            self.assertTrue(d['ok'])
            st, d = post('/job/start', {'job_id': '', 'kind': 'bad', 'spec': {}})
            self.assertEqual(st, 400)
            st, d = post('/job/start', {'job_id': 'ut_job1', 'kind': 'capture', 'spec': {}, 'job_dir': tmp_jd})
            self.assertEqual(st, 200)
            self.assertEqual(d['state'], 'queued')
            st, d = post('/job/status', {'job_id': 'ut_job1'})
            self.assertEqual(st, 200)
            self.assertEqual(d['job_id'], 'ut_job1')
            st, d = post('/job/cancel', {'job_id': 'ut_job1'})
            self.assertEqual(st, 200)
            st, d = post('/unknown', {})
            self.assertEqual(st, 404)
        finally:
            shutil.rmtree(tmp_jd, ignore_errors=True)
            srv.shutdown()
            srv.server_close()

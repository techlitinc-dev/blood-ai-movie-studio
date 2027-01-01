#!/usr/bin/env python3
import http.server
import json
import os
import tempfile
import threading
import unittest

import vision_worker as vw


class PinholeMathTests(unittest.TestCase):
    def test_ray_optical_depth_roundtrip(self):
        cam = vw.PinholeCamera(35.0, 2.388, (0.0, 1.6, 0.0), -4.0, 1.5)
        for u, v in [(0.1, 0.2), (0.5, 0.5), (0.9, 0.8), (0.378, 0.347), (0.63, 0.83)]:
            p = cam.ray_at_optical_depth(u, v, 8.0)
            uu, vv = cam.project(p)
            self.assertAlmostEqual(uu, u, places=8)
            self.assertAlmostEqual(vv, v, places=8)

    def test_char_foot_and_prop_backprojection_exact(self):
        raw = {
            'camera': {'focal_mm': 32.0, 'eye_height': 1.6, 'pitch_deg': 0.0, 'roll_deg': 0.0, 'horizon_v': 0.62},
            'chars': [
                {'name': 'Mara', 'pose': 'stand', 'body': 'female', 'foot_u': 0.378, 'foot_v': 0.832, 'head_u': 0.38, 'head_v': 0.347, 'yaw_deg': 5},
                {'name': 'Jon', 'pose': 'walk', 'body': 'male', 'foot_u': 0.628, 'foot_v': 0.834, 'head_u': 0.628, 'head_v': 0.345, 'yaw_deg': -10},
            ],
            'props': [
                {'kind': 'column', 'grounded': True, 'base_u': 0.118, 'base_v': 0.95, 'top_v': 0.356, 'u_left': 0.1, 'u_right': 0.136, 'color': '#4a5563'},
                {'kind': 'pendant_lamp', 'grounded': False, 'dist_m': 8.0, 'base_u': 0.58, 'base_v': 0.40, 'top_v': 0.34, 'color': 'warm cream'},
            ],
        }
        job = {'img_w': 1280, 'img_h': 536, 'motion': 'dolly_in', 'sky_color': '#303845', 'ground_color': '#2f343a'}
        spec = vw.backproject_scene(raw, job)
        cam = vw.PinholeCamera(spec['cam']['focal_mm'], 1280 / 536, (spec['cam']['ex'], spec['cam']['ey'], spec['cam']['ez']), 0.0, 0.0)
        # Focal in cam spec matches input, eye matches, forward optical axis exact
        for ch, (fu, fv) in zip(spec['chars'], [(0.378, 0.832), (0.628, 0.834)]):
            uu, vv = cam.project((ch['x'], ch['y'], ch['z']))
            self.assertAlmostEqual(uu, fu, places=3)
            self.assertAlmostEqual(vv, fv, places=3)
        # Elevated pendant lamp bottom projects back to its base_u/base_v at optical depth
        # Rebuild same projection via camera optical axis from cam spec
        ex, ey, ez = spec['cam']['ex'], spec['cam']['ey'], spec['cam']['ez']
        import math
        fdir = (spec['cam']['tx'] - ex, spec['cam']['ty'] - ey, spec['cam']['tz'] - ez)
        L = math.sqrt(sum(x * x for x in fdir))
        # forward vector from optical axis
        pitch_deg = math.degrees(math.atan2(fdir[1], math.hypot(fdir[0], fdir[2]))) if L > 0 else 0.0
        # Pitch sign convention: PinholeCamera F=(0, sin p, -cos p), fdir normalized equals F at target vector direction
        f_unit = (fdir[0] / L, fdir[1] / L, fdir[2] / L)
        p_deg = math.degrees(math.asin(max(-1.0, min(1.0, f_unit[1]))))
        cam2 = vw.PinholeCamera(spec['cam']['focal_mm'], 1280 / 536, (ex, ey, ez), p_deg, 0.0)
        lamp = [p for p in spec['props'] if p['kind'] == 'pendant_lamp'][0]
        # bottom center of prop from prop expansion is (x, y, z) — prop x,z is center, y bottom
        uu, vv = cam2.project((lamp['x'], lamp['y'], lamp['z']))
        self.assertAlmostEqual(uu, 0.58, places=2)
        self.assertAlmostEqual(vv, 0.40, places=2)


class WorkerOfflineRunTests(unittest.TestCase):
    def test_full_worker_against_local_stub_llm(self):
        canned = {
            'title': 'Pier Previz',
            'analysis': {'scene_summary': 'Two figures stand on a pier framed by posts and overhead lamps.', 'setting_type': 'pier'},
            'motion': 'dolly_in',
            'camera': {'focal_mm': 35, 'eye_height': 1.6, 'pitch_deg': 0, 'roll_deg': 0, 'horizon_v': 0.6},
            'chars': [
                {'name': 'Char1', 'pose': 'stand', 'body': 'female', 'foot_u': 0.38, 'foot_v': 0.83, 'head_v': 0.35, 'yaw_deg': 0},
                {'name': 'Char2', 'pose': 'walk', 'body': 'male', 'foot_u': 0.63, 'foot_v': 0.84, 'head_v': 0.35, 'yaw_deg': 10},
            ],
            'props': [
                {'kind': 'column', 'grounded': True, 'base_u': 0.12, 'base_v': 0.95, 'top_v': 0.35, 'color': '#444c58'},
                {'kind': 'pendant_lamp', 'grounded': False, 'dist_m': 8, 'base_u': 0.5, 'base_v': 0.4, 'top_v': 0.34, 'color': 'warm yellow'},
            ],
        }
        body = json.dumps({'choices': [{'message': {'content': json.dumps(canned)}}]}).encode()

        class Handler(http.server.BaseHTTPRequestHandler):
            def do_POST(self):
                length = int(self.headers.get('Content-Length', '0'))
                _ = self.rfile.read(length)
                self.send_response(200)
                self.send_header('Content-Type', 'application/json')
                self.send_header('Content-Length', str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, *args):
                pass

        srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), Handler)
        t = threading.Thread(target=srv.serve_forever, daemon=True)
        t.start()
        try:
            with tempfile.TemporaryDirectory(prefix='bpvw_') as tmp:
                img = os.path.join(tmp, 'src.jpg')
                import subprocess
                subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=navy:s=640x360', '-frames:v', '1', img], check=True)
                job = {'src_disk': img, 'img_w': 640, 'img_h': 360, 'aspect_str': '16:9', 'motion': 'auto', 'frames': 124, 'instruction': ''}
                with open(os.path.join(tmp, 'job.json'), 'w') as f: json.dump(job, f)
                keys = {'llm_key': 'sk-test', 'llm_base': f'http://127.0.0.1:{srv.server_port}/v1', 'llm_model': 'stub-vis'}
                with open(os.path.join(tmp, 'key.json'), 'w') as f: json.dump(keys, f)
                rc = vw.main_for_test(tmp) if hasattr(vw, 'main_for_test') else vw.process_job(tmp)
                with open(os.path.join(tmp, 'status.json')) as f: st = json.load(f)
                self.assertEqual(st['state'], 'layout_ready', st)
                self.assertEqual(st['progress'], 65)
                self.assertFalse(os.path.exists(os.path.join(tmp, 'key.json')), 'key.json must be unlinked')
                with open(os.path.join(tmp, 'spec_candidate.json')) as f: spec = json.load(f)
                self.assertEqual(len(spec['chars']), 2)
                self.assertEqual(spec['chars'][0]['pose'], 'stand')
                self.assertEqual(spec['chars'][1]['pose'], 'walk')
                self.assertEqual(len(spec['props']), 2)
                self.assertTrue(os.path.exists(os.path.join(tmp, 'analysis_summary.txt')))
        finally:
            srv.shutdown()
            srv.server_close()


if __name__ == '__main__':
    unittest.main()

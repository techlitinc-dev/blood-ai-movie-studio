#!/usr/bin/env python3
"""Persistent local sidecar for FLICKLONG GNM Studio (PixelEasel engine, NO ComfyUI).

Binds 127.0.0.1 only. Runs capture and render jobs one at a time on a single background queue
with progress, cancellation and on-disk status/result mirrors. Binary WebGL packs and preview
images are written under CWD-relative data/media/gnm_studio/ so Flick serves them directly at /media/.
"""

import os

os.environ.setdefault("OPENBLAS_NUM_THREADS", "2")
os.environ.setdefault("MKL_NUM_THREADS", "4")

import hashlib
import io
import json
import queue
import re
import subprocess
import threading
import time
import wave
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

HERE = Path(__file__).resolve()
REPO_ROOT = HERE.parents[2]
CWD_TORCH = Path("data/gnm_models/torch_cpu")
CWD_PYDEPS = Path("data/gnm_models/act_pydeps")
TORCH_DIR = CWD_TORCH if CWD_TORCH.exists() else (REPO_ROOT / "data/gnm_models/torch_cpu")
PYDEPS_DIR = CWD_PYDEPS if CWD_PYDEPS.exists() else (REPO_ROOT / "data/gnm_models/act_pydeps")

for _p in (TORCH_DIR, PYDEPS_DIR):
    if _p and Path(_p).exists() and str(_p) not in os.sys.path:
        os.sys.path.insert(0, str(_p))
if str(HERE.parent) not in os.sys.path:
    os.sys.path.insert(0, str(HERE.parent))

import numpy as np
from PIL import Image
import torch

from engine import capture as cap, files, model, motion as mo, script as sc
from engine import runner as R

MAPS_VALID = ("depth", "normal", "mask", "parts", "points")
MAP_FILE_STEM = {"head": "gnm_head", "depth": "gnm_depth", "normal": "gnm_normal", "mask": "gnm_mask", "parts": "gnm_face_parts", "points": "gnm_landmarks"}
MAP_KIND_OUT = {"head": "head", "depth": "depth", "normal": "normal", "mask": "mask", "parts": "face_parts", "points": "landmarks"}
MAP_LABEL = {"head": "GNM Head", "depth": "Depth map", "normal": "Normal map", "mask": "Mask", "parts": "Face parts", "points": "Landmarks"}
SAFE_RE = re.compile(r"[^a-zA-Z0-9_\-. ]+")


def atomic_json(path, obj):
    p = Path(path)
    p.parent.mkdir(parents=True, exist_ok=True)
    tmp = p.with_name(p.name + f".{os.getpid()}.tmp")
    tmp.write_text(json.dumps(obj))
    os.replace(str(tmp), str(p))


def safe_name(s, fallback="motion"):
    s = SAFE_RE.sub("_", str(s or fallback)).strip(" ._") or fallback
    return s[:80]


class Engine:
    def __init__(self):
        self.ready = False
        self.error = ""
        self.head = None
        self.controls = None
        self.renderer = None
        self.model_pack = None
        self.lock = threading.Lock()
        self.bases = {}
        self.base_meta = {}
        self.jobs = {}
        self.queue = queue.Queue()
        self.last_activity = time.time()
        self.model_dir = self._resolve_model_dir()
        files.ROOT = self.model_dir
        threading.Thread(target=self._load_models, daemon=True).start()
        threading.Thread(target=self._work_loop, daemon=True).start()

    def _resolve_model_dir(self):
        cwd_dir = Path("data/gnm_models/pixel_easel")
        if (cwd_dir / "gnm_head_v4.npz").exists():
            return cwd_dir
        repo_dir = REPO_ROOT / "data/gnm_models/pixel_easel"
        if (repo_dir / "gnm_head_v4.npz").exists():
            return repo_dir
        return cwd_dir

    def _load_models(self):
        try:
            t0 = time.time()
            head, renderer, controls = R.tools(lambda f: None)
            mp = R.build_model_pack(head, renderer, controls)
            self.head, self.renderer, self.controls = head, renderer, controls
            self.model_pack = mp
            self.ready = True
            print(f"[gnm-studio] head & renderer ready in {time.time() - t0:.2f}s; model pack {len(mp)} bytes", flush=True)
        except Exception as e:
            self.error = str(e)[:500]
            print(f"[gnm-studio] model load failed: {e}", flush=True)

    def _work_loop(self):
        while True:
            jid = self.queue.get()
            job = self.jobs.get(jid)
            if not job:
                continue
            if job["cancel"].is_set():
                self._set_job(job, state="cancelled", stage="cancelled", progress=0, error="")
                continue
            try:
                job["state"] = "running"
                if job["kind"] == "capture":
                    info = self._run_capture(job)
                elif job["kind"] == "render":
                    info = self._run_render(job)
                else:
                    raise RuntimeError(f"Unknown job kind {job['kind']}")
                if job["cancel"].is_set():
                    self._set_job(job, state="cancelled", stage="cancelled", progress=0, error="", info={})
                else:
                    self._set_job(job, state="done", stage="done", progress=100, error="", info=info)
            except R.JobCancelled:
                self._set_job(job, state="cancelled", stage="cancelled", progress=0, error="", info={})
            except Exception as e:
                msg = str(e)[:600]
                print(f"[gnm-studio] job {jid} failed: {msg}", flush=True)
                self._set_job(job, state="error", stage="error", progress=job.get("progress", 0), error=msg, info={})

    def _set_job(self, job, **kw):
        with self.lock:
            job.update(kw)
            snap = self._job_public(job)
        job_dir = job.get("job_dir")
        if job_dir:
            atomic_json(Path(job_dir) / "status.json", {k: snap[k] for k in ("job_id", "state", "stage", "progress", "error")})
            if snap["state"] in ("done", "error", "cancelled"):
                atomic_json(Path(job_dir) / "result.json", snap)

    def _job_public(self, job):
        return {
            "job_id": job["job_id"],
            "kind": job["kind"],
            "state": job["state"],
            "stage": job["stage"],
            "progress": int(job["progress"]),
            "error": job["error"],
            "info_json": json.dumps(job.get("info") or {}),
        }

    def _progress(self, job, pct, stage=None):
        with self.lock:
            job["progress"] = max(int(job.get("progress", 0)), int(max(0, min(99, pct))))
            if stage:
                job["stage"] = stage

    def _cancel_cb(self, job):
        def chk():
            return job["cancel"].is_set()
        return chk

    # ---------------- motion registry (memory + disk .npz backing) ----------------

    def remember(self, m, picture_base="", pictures=0):
        key = hashlib.sha1(m.expression.tobytes() + m.rotations.tobytes() + m.identity.tobytes()).hexdigest()[:16]
        with self.lock:
            self.bases[key] = m
            meta = {"picture_base": picture_base, "pictures": int(pictures), "length": m.frames / m.fps, "fps": float(m.fps), "frames": int(m.frames)}
            self.base_meta[key] = meta
        bdir = Path("data/media/gnm_studio/bases")
        bdir.mkdir(parents=True, exist_ok=True)
        npz = bdir / f"{key}.npz"
        if not npz.exists():
            R.save_motion_npz(m, npz)
        atomic_json(bdir / f"{key}.json", meta)
        return key

    def get_base(self, key):
        key = str(key or "")
        if not re.fullmatch(r"[a-f0-9]{16}", key):
            return None, {}
        with self.lock:
            m = self.bases.get(key)
            meta = self.base_meta.get(key, {})
        npz = Path(f"data/media/gnm_studio/bases/{key}.npz")
        if m is None and npz.exists():
            m = R.load_motion_npz(npz)
            meta_p = Path(f"data/media/gnm_studio/bases/{key}.json")
            if meta_p.exists():
                try:
                    meta = json.loads(meta_p.read_text())
                except Exception:
                    meta = {}
            with self.lock:
                self.bases[key] = m
                self.base_meta[key] = meta
        return m, meta

    # ---------------- capture job ----------------

    def _probe_video(self, src):
        pr = subprocess.run(
            ["ffprobe", "-v", "error", "-show_entries", "format=duration:stream=codec_type,width,height,r_frame_rate", "-of", "json", src],
            capture_output=True, text=True, timeout=60, check=True,
        )
        d = json.loads(pr.stdout or "{}")
        total = float((d.get("format") or {}).get("duration") or 0.0)
        iw, ih, native_fps, has_audio = 0, 0, 24.0, False
        for s in d.get("streams") or []:
            if s.get("codec_type") == "video" and not iw:
                iw, ih = int(s.get("width") or 0), int(s.get("height") or 0)
                rf = str(s.get("r_frame_rate") or "24/1")
                try:
                    a, b = rf.split("/")
                    if float(b) > 0:
                        native_fps = float(a) / float(b)
                except Exception:
                    pass
            elif s.get("codec_type") == "audio":
                has_audio = True
        return max(0.05, total), iw, ih, max(1.0, min(120.0, native_fps)), has_audio

    def _decode_video_frames(self, src, start, dur, fps, longest_side):
        total, iw, ih, native_fps, has_audio = self._probe_video(src)
        longest = max(256, min(960, int(longest_side or 512)))
        s = longest / max(iw or 512, ih or 512)
        W = max(64, int(round(iw * s / 2)) * 2)
        H = max(64, int(round(ih * s / 2)) * 2)
        cmd = [
            "ffmpeg", "-v", "error", "-ss", f"{max(0.0, start):.3f}", "-i", src, "-t", f"{dur:.3f}",
            "-vf", f"fps={fps:.6g},scale={W}:{H}:flags=bicubic", "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1",
        ]
        pr = subprocess.run(cmd, capture_output=True, timeout=300)
        raw = pr.stdout or b""
        n = len(raw) // (W * H * 3)
        if n < 1:
            raise RuntimeError("ffmpeg could not decode frames from the video segment")
        arr = np.frombuffer(raw[:n * W * H * 3], dtype=np.uint8).reshape(n, H, W, 3).copy()
        return arr, W, H, has_audio, (iw, ih)

    def _photo_identity(self, photo_path, face_reading="Fast"):
        im = Image.open(photo_path).convert("RGB")
        im.thumbnail((640, 640))
        arr = np.asarray(im, dtype=np.uint8)[np.newaxis, ...]
        t = torch.from_numpy(arr).float() / 255.0
        pm, _ = cap.capture(self.head, t, 1.0, face_reading, 1.0, None)
        return np.asarray(pm.identity, dtype=np.float32)

    def _run_capture(self, job):
        spec = job["spec"]
        src_video = str(spec.get("src_video") or "")
        src_photo = str(spec.get("src_photo") or "")
        face_reading = str(spec.get("face_reading") or "Fast")
        smoothing = float(spec.get("smoothing") if spec.get("smoothing") is not None else 1.0)
        longest_side = int(spec.get("capture_side") or 512)
        start_at = max(0.0, float(spec.get("start_at") or 0.0))
        seconds = min(14.0, max(0.4, float(spec.get("seconds") or 4.0)))

        t_report_base = [0.0]

        def rep(f):
            if job["cancel"].is_set():
                raise R.JobCancelled()
            self._progress(job, 6 + int(68 * float(f)), "Tracking 729 landmarks & fitting GNM head…")

        base = None
        photo_identity = None
        total_src = 0.0
        size_w, size_h = 0, 0
        has_voice = False
        voice_url = ""
        voice_dur_ms = 0
        start_used, seconds_used, rate_used = start_at, seconds, str(spec.get("video_fps") or "12")

        job_dir = Path(job["job_dir"])
        job_dir.mkdir(parents=True, exist_ok=True)

        if src_video:
            self._progress(job, 2, "Decoding video segment…")
            total_src, iw, ih, native_fps, has_audio = self._probe_video(src_video)
            start_used = min(start_at, max(0.0, total_src - 0.05))
            eff_sec = min(seconds, max(0.1, total_src - start_used), 14.0)
            if rate_used == "Same as video":
                t_fps = min(native_fps, 24.0) if native_fps > 24.0 else native_fps
            else:
                try:
                    t_fps = min(native_fps, float(rate_used))
                except ValueError:
                    t_fps = 12.0
            t_fps = max(4.0, min(60.0, t_fps))
            frames_np, W, H, _, _ = self._decode_video_frames(src_video, start_used, eff_sec, t_fps, longest_side)
            size_w, size_h = W, H
            self._progress(job, 5, f"Read {len(frames_np)} frames — fitting GNM head…")
            ft = torch.from_numpy(frames_np).float() / 255.0
            base, _k = cap.capture(self.head, ft, float(t_fps), face_reading, smoothing, rep)
            base.fps = float(t_fps)
            start_used, seconds_used = start_used, eff_sec

            pics = base.extra.get("pictures") or []
            pic_dir = Path("data/media/gnm_studio/pics") / job["job_id"]
            pic_dir.mkdir(parents=True, exist_ok=True)
            for i, b in enumerate(pics):
                (pic_dir / f"p_{i:04d}.jpg").write_bytes(b)
            picture_base = f"/media/gnm_studio/pics/{job['job_id']}/p_"
            pictures_count = len(pics)

            if has_audio:
                self._progress(job, 78, "Extracting source voice audio WAV…")
                wav_dir = Path("data/media/gnm_studio/audio")
                wav_dir.mkdir(parents=True, exist_ok=True)
                wav_path = wav_dir / f"{job['job_id']}_voice.wav"
                subprocess.run(
                    ["ffmpeg", "-y", "-loglevel", "error", "-ss", f"{start_used:.3f}", "-t", f"{eff_sec:.3f}", "-i", src_video, "-vn", "-ac", "1", "-ar", "44100", "-acodec", "pcm_s16le", str(wav_path)],
                    timeout=120,
                )
                if wav_path.exists() and wav_path.stat().st_size > 1000:
                    try:
                        with wave.open(str(wav_path), "rb") as wf:
                            voice_dur_ms = int(round(wf.getnframes() * 1000.0 / wf.getframerate()))
                    except Exception:
                        voice_dur_ms = int(round(eff_sec * 1000.0))
                    voice_url = f"/media/gnm_studio/audio/{job['job_id']}_voice.wav"
                    has_voice = True

            if src_photo and str(spec.get("use") or "Video only") == "Both":
                self._progress(job, 82, "Reading target face photo identity…")
                photo_identity = self._photo_identity(src_photo, face_reading)
        else:
            if not src_photo:
                raise RuntimeError("Provide a video or a photo to read")
            self._progress(job, 5, "Reading photo face…")
            im = Image.open(src_photo).convert("RGB")
            im.thumbnail((longest_side, longest_side))
            arr = np.asarray(im, dtype=np.uint8)
            size_w, size_h = arr.shape[1], arr.shape[0]
            t = torch.from_numpy(arr[np.newaxis, ...]).float() / 255.0
            base, _k = cap.capture(self.head, t, 1.0, face_reading, smoothing, rep)
            fps_in = float(spec.get("fps") or 24.0)
            base.fps = fps_in
            pic_dir = Path("data/media/gnm_studio/pics") / job["job_id"]
            pic_dir.mkdir(parents=True, exist_ok=True)
            pics = base.extra.get("pictures") or []
            for i, b in enumerate(pics):
                (pic_dir / f"p_{i:04d}.jpg").write_bytes(b)
            picture_base = f"/media/gnm_studio/pics/{job['job_id']}/p_"
            pictures_count = len(pics)
            base.extra["from_photo"] = True
            total_src = seconds

        if job["cancel"].is_set():
            raise R.JobCancelled()
        if photo_identity is not None:
            base.identity = photo_identity

        self._progress(job, 92, "Saving base motion…")
        key = self.remember(base, picture_base, pictures_count)
        # remember meta with exact picture count and fps/length
        meta = {
            "picture_base": picture_base,
            "pictures": pictures_count,
            "length": float(base.frames / base.fps) if base.frames > 1 else seconds,
            "fps": float(base.fps),
            "frames": int(base.frames),
        }
        with self.lock:
            self.base_meta[key] = meta
        atomic_json(Path(f"data/media/gnm_studio/bases/{key}.json"), meta)

        length = float(base.frames / base.fps) if base.frames > 1 else seconds
        info = {
            "base": key,
            "length": length,
            "fps": float(base.fps),
            "frames": int(base.frames),
            "still": base.frames == 1,
            "moving": base.frames > 1,
            "size": [int(size_w), int(size_h)],
            "missed": [],
            "total": float(total_src if src_video else seconds),
            "pictures": pictures_count,
            "picture_base": picture_base,
            "read": [start_used, seconds_used, rate_used],
            "error": round(float(base.extra.get("error_px", 0.0)), 2),
            "voice_wav_url": voice_url,
            "has_voice": has_voice,
            "voice_duration_ms": voice_dur_ms,
        }
        self._progress(job, 99, "Motion ready")
        return info

    # ---------------- render job ----------------

    def _run_render(self, job):
        spec = job["spec"]
        head, renderer, controls = R.tools()

        base = None
        base_key = str(spec.get("base_key") or "")
        if base_key:
            base, _bm = self.get_base(base_key)
            if base is None:
                raise RuntimeError("Captured base motion is no longer available — click Read video again.")
        elif spec.get("motion_npz"):
            base = R.load_motion_npz(spec["motion_npz"])

        person_identity = None
        target_photo = str(spec.get("target_photo") or "")
        if target_photo and os.path.exists(target_photo):
            sha = hashlib.sha1(Path(target_photo).read_bytes()).hexdigest()[:16]
            cache_p = Path("data/media/gnm_studio/photo_ids") / f"{sha}.npy"
            cache_p.parent.mkdir(parents=True, exist_ok=True)
            if cache_p.exists():
                person_identity = np.load(str(cache_p))
            else:
                self._progress(job, 3, "Reading face from photo…")
                person_identity = self._photo_identity(target_photo, str(spec.get("face_reading") or "Fast"))
                np.save(str(cache_p), person_identity)

        out, meta = R.build_final_motion(spec, head, controls, base_motion=base)
        if person_identity is not None:
            # build_final_motion already applies person_identity to base when present; ensure out identity matches
            out.identity = np.asarray(person_identity, dtype=np.float32)

        W, H = int(meta["size"][0]), int(meta["size"][1])
        # clamp render resolution so CPU raster stays fast
        longest_render = max(W, H)
        if longest_render > 1280:
            k = 1280.0 / longest_render
            W, H = max(64, int(W * k // 16) * 16), max(64, int(H * k // 16) * 16)
            out.size = (W, H) if out.focal is None else out.size

        ss = 2 if str(spec.get("quality") or "Fast") == "Smooth" else 1
        maps = [m for m in (spec.get("maps") or []) if m in MAPS_VALID]

        out_dir = Path("data/media/gnm_studio/renders") / job["job_id"]
        out_dir.mkdir(parents=True, exist_ok=True)
        frames_dir = out_dir / "_frames"
        frames_dir.mkdir(parents=True, exist_ok=True)

        behind = None
        src_video = str(spec.get("src_video") or "")
        if spec.get("behind_source") and src_video and base is not None and base.focal is not None:
            try:
                s0 = max(0.0, float(spec.get("start_at") or 0.0))
                b_arr, _w, _h, _, _ = self._decode_video_frames(src_video, s0, out.frames / out.fps, out.fps, max(W, H))
                import torch.nn.functional as F_t
                bt = torch.from_numpy(b_arr).float() / 255.0
                bt = F_t.interpolate(bt.permute(0, 3, 1, 2), size=(H, W), mode="bilinear", align_corners=False).permute(0, 2, 3, 1).contiguous()
                behind = bt
            except Exception as e:
                print(f"[gnm-studio] behind_source skipped: {e}", flush=True)
                behind = None

        def bar(done, total):
            self._progress(job, 12 + int(78 * done / max(1, total)), f"Rendering GNM head & maps frame {done}/{total}…")
            if job["cancel"].is_set():
                raise R.JobCancelled()

        kinds_written = set()
        frame_counts = {}
        for i, d in R.iter_render_frames(out, spec.get("framing") or "Auto", W, H, spec.get("style") or "Blue", spec.get("background") or "Dark", maps=maps, ss=ss, behind=behind, bar=bar, should_cancel=self._cancel_cb(job)):
            for k, arr in d.items():
                Image.fromarray(arr).save(str(frames_dir / f"{k}_{i:04d}.jpg"), format="JPEG", quality=94)
                kinds_written.add(k)
                frame_counts[k] = i + 1

        self._progress(job, 91, "Encoding H.264 MP4 videos…")
        fps = float(out.fps)
        outputs = []
        import shutil
        order = ["head"] + [k for k in ("depth", "normal", "mask", "parts", "points") if k in maps]
        for k in order:
            if k not in kinds_written:
                continue
            stem = MAP_FILE_STEM[k]
            mp4_name = f"{stem}.mp4"
            mp4_path = out_dir / mp4_name
            subprocess.run(
                ["ffmpeg", "-y", "-loglevel", "error", "-framerate", f"{fps:.6g}", "-i", str(frames_dir / f"{k}_%04d.jpg"),
                 "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p", "-r", f"{fps:.6g}", "-an", "-movflags", "+faststart", str(mp4_path)],
                check=True, timeout=600,
            )
            poster_name = f"poster_{k}.jpg"
            shutil.copyfile(str(frames_dir / f"{k}_0000.jpg"), str(out_dir / poster_name))
            url = f"/media/gnm_studio/renders/{job['job_id']}/{mp4_name}"
            poster_url = f"/media/gnm_studio/renders/{job['job_id']}/{poster_name}"
            review_url = url
            if k == "head":
                vw_path = str(spec.get("voice_wav_disk") or "")
                if vw_path and os.path.exists(vw_path):
                    vp = out_dir / "gnm_head_voiced.mp4"
                    dur_s = f"{(out.frames / fps):.4f}"
                    try:
                        subprocess.run(
                            ["ffmpeg", "-y", "-loglevel", "error", "-i", str(mp4_path), "-i", vw_path, "-map", "0:v:0", "-map", "1:a:0", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-t", dur_s, "-movflags", "+faststart", str(vp)],
                            check=True, timeout=120,
                        )
                        review_url = f"/media/gnm_studio/renders/{job['job_id']}/gnm_head_voiced.mp4"
                    except Exception:
                        pass
            outputs.append({
                "kind": MAP_KIND_OUT.get(k, k),
                "label": MAP_LABEL[k],
                "url": url,
                "review_url": review_url,
                "poster_url": poster_url,
                "duration_ms": int(round(out.frames * 1000.0 / fps)),
                "width": W,
                "height": H,
                "frames": int(out.frames),
                "fps": fps,
            })

        shutil.rmtree(str(frames_dir), ignore_errors=True)

        mot_dir = Path("data/media/gnm_studio/motions")
        mot_dir.mkdir(parents=True, exist_ok=True)
        mot_name = f"{job['job_id']}.npz"
        R.save_motion_npz(out, mot_dir / mot_name)
        motion_url = f"/media/gnm_studio/motions/{mot_name}"

        duration_ms = int(round(out.frames * 1000.0 / fps))
        self._progress(job, 99, "Done")
        return {
            "outputs": outputs,
            "motion_npz_url": motion_url,
            "frames": int(out.frames),
            "fps": fps,
            "duration_ms": duration_ms,
            "width": W,
            "height": H,
            "missed": meta.get("missed") or [],
            "size": [W, H],
        }

    # ---------------- data & motion endpoints ----------------

    def handle_data(self, body):
        self.last_activity = time.time()
        if not self.ready:
            return 503, {"ok": False, "error": self.error or "model_loading"}
        op = str(body.get("op") or "")
        if op == "model":
            bdir = Path("data/media/gnm_studio/blobs")
            bdir.mkdir(parents=True, exist_ok=True)
            h = hashlib.sha1(self.model_pack[:4096] + str(len(self.model_pack)).encode()).hexdigest()[:12]
            p = bdir / f"model_{h}.bin"
            if not p.exists():
                p.write_bytes(self.model_pack)
            return 200, {"ok": True, "url": f"/media/gnm_studio/blobs/{p.name}"}
        if op == "motion":
            key = str(body.get("key") or "")
            m, _ = self.get_base(key)
            if m is None:
                return 404, {"ok": False, "error": "Captured motion is no longer cached — click Read video again."}
            a = max(0, int(body.get("from", 0)))
            n = max(1, min(48, int(body.get("count", 24))))
            bdir = Path("data/media/gnm_studio/blobs")
            bdir.mkdir(parents=True, exist_ok=True)
            blob = R.build_motion_pack(self.head, m, a, n)
            fname = f"mot_{key}_{a}_{n}.bin"
            p = bdir / fname
            if not p.exists():
                p.write_bytes(blob)
            return 200, {"ok": True, "url": f"/media/gnm_studio/blobs/{fname}"}
        if op == "face":
            seed = int(body.get("seed", 1))
            bdir = Path("data/media/gnm_studio/blobs")
            bdir.mkdir(parents=True, exist_ok=True)
            p = bdir / f"face_{seed}.bin"
            if not p.exists():
                p.write_bytes(R.build_face_pack(self.head, seed))
            return 200, {"ok": True, "url": f"/media/gnm_studio/blobs/{p.name}"}
        if op == "script":
            text = str(body.get("text") or "")[:20000]
            seconds = max(0.1, min(3600.0, float(body.get("seconds") or 4.0)))
            keys, missed = sc.parse(text, seconds)
            labels = sc.labels(text, seconds)
            return 200, {"ok": True, "result_json": json.dumps({"keys": keys, "missed": missed, "labels": labels})}
        return 400, {"ok": False, "error": "unknown data op"}


def make_handler(engine):
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *a):
            pass

        def _send(self, code, obj):
            raw = json.dumps(obj).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            try:
                self.wfile.write(raw)
            except Exception:
                pass

        def do_GET(self):
            if self.path.startswith("/health"):
                self._send(200, {"ok": True, "ready": engine.ready, "error": engine.error, "torch": torch.__version__, "model_ready": files.ready("head")})
            else:
                self._send(404, {"ok": False, "error": "not_found"})

        def do_POST(self):
            try:
                n = int(self.headers.get("Content-Length") or 0)
                if n > 32 * 1024 * 1024:
                    self._send(413, {"ok": False, "error": "body_too_large"})
                    return
                body = json.loads(self.rfile.read(n).decode("utf-8") or "{}")
            except Exception as e:
                self._send(400, {"ok": False, "error": f"bad_json: {str(e)[:100]}"})
                return
            engine.last_activity = time.time()

            try:
                if self.path == "/job/start":
                    jid = str(body.get("job_id") or "")
                    kind = str(body.get("kind") or "")
                    spec = body.get("spec") or {}
                    if isinstance(spec, str):
                        try:
                            spec = json.loads(spec) if spec.strip() else {}
                        except Exception:
                            spec = {}
                    if not jid or kind not in ("capture", "render"):
                        self._send(400, {"ok": False, "error": "job_id and valid kind required"})
                        return
                    with engine.lock:
                        existing = engine.jobs.get(jid)
                        if existing and existing.get("state") in ("queued", "running"):
                            self._send(200, {"ok": True, "job_id": jid, "state": existing["state"], "already_running": True})
                            return
                        job = {
                            "job_id": jid, "kind": kind, "spec": spec,
                            "job_dir": str(body.get("job_dir") or f"data/gnm_studio_jobs/{jid}"),
                            "state": "queued", "stage": "queued", "progress": 0, "error": "", "info": {},
                            "cancel": threading.Event(), "created": time.time(),
                        }
                        engine.jobs[jid] = job
                    engine.queue.put(jid)
                    self._send(200, {"ok": True, "job_id": jid, "state": "queued"})
                elif self.path == "/job/status":
                    jid = str(body.get("job_id") or "")
                    job = engine.jobs.get(jid)
                    if not job:
                        p = Path(f"data/gnm_studio_jobs/{jid}/result.json")
                        ps = Path(f"data/gnm_studio_jobs/{jid}/status.json")
                        src = p if p.exists() else ps
                        if src.exists():
                            d = json.loads(src.read_text())
                            self._send(200, d)
                            return
                        self._send(404, {"job_id": jid, "state": "unknown", "error": "Job not found on local engine"})
                        return
                    self._send(200, engine._job_public(job))
                elif self.path == "/job/cancel":
                    jid = str(body.get("job_id") or "")
                    job = engine.jobs.get(jid)
                    if job:
                        job["cancel"].set()
                        if job["state"] == "queued":
                            engine._set_job(job, state="cancelled", stage="cancelled", progress=0, error="")
                    self._send(200, {"ok": True, "cancelled": bool(job)})
                elif self.path == "/data":
                    code, obj = engine.handle_data(body)
                    self._send(code, obj)
                elif self.path == "/motions":
                    self._handle_motions(body)
                elif self.path == "/shutdown":
                    self._send(200, {"ok": True})
                    threading.Timer(0.2, lambda: os._exit(0)).start()
                else:
                    self._send(404, {"ok": False, "error": "not_found"})
            except Exception as e:
                self._send(500, {"ok": False, "error": str(e)[:500]})

        def _handle_motions(self, body):
            action = str(body.get("action") or "list")
            mdir = Path("data/media/gnm_studio/motions")
            mdir.mkdir(parents=True, exist_ok=True)
            if action == "list":
                items = []
                files_npz = sorted(mdir.glob("*.npz"), key=lambda p: p.stat().st_mtime, reverse=True)[:80]
                for p in files_npz:
                    try:
                        with np.load(str(p), allow_pickle=False) as d:
                            frames = int(d["expression"].shape[0])
                            fps = float(d["fps"])
                        items.append({"name": p.name, "url": f"/media/gnm_studio/motions/{p.name}", "frames": frames, "fps": fps})
                    except Exception:
                        continue
                self._send(200, {"ok": True, "result_json": json.dumps({"items": items})})
                return
            if action == "save":
                key = str(body.get("base_key") or "")
                m, _ = engine.get_base(key) if key else (None, {})
                spec = body.get("spec") or {}
                if isinstance(spec, str):
                    try:
                        spec = json.loads(spec) if spec.strip() else {}
                    except Exception:
                        spec = {}
                out, _ = R.build_final_motion(spec, engine.head, engine.controls, base_motion=m)
                name = safe_name(body.get("name") or "acting")
                fname = name if name.endswith(".npz") else name + ".npz"
                R.save_motion_npz(out, mdir / fname)
                self._send(200, {"ok": True, "result_json": json.dumps({"name": fname, "url": f"/media/gnm_studio/motions/{fname}"})})
                return
            if action == "load":
                fname = safe_name(Path(str(body.get("name") or "")).name, "")
                p = mdir / fname
                if not fname.endswith(".npz") or not p.exists():
                    self._send(404, {"ok": False, "error": "Saved motion file not found"})
                    return
                m = R.load_motion_npz(p)
                m.extra["from_motion_file"] = True
                key = engine.remember(m, "", 0)
                meta = engine.base_meta.get(key, {})
                length = m.frames / m.fps if m.frames > 1 else 4.0
                info = {
                    "base": key, "length": length, "fps": float(m.fps), "frames": int(m.frames),
                    "still": m.frames == 1, "moving": m.frames > 1, "size": list(m.size) if m.size else [768, 768],
                    "missed": [], "total": length, "pictures": 0, "picture_base": "",
                    "source_motion_url": f"/media/gnm_studio/motions/{fname}",
                }
                self._send(200, {"ok": True, "result_json": json.dumps({"base": key, "info": info})})
                return
            self._send(400, {"ok": False, "error": "unknown motion action"})

    return Handler


def main():
    import argparse
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=0)
    ap.add_argument("--port-file", default="data/gnm_studio_runtime/sidecar.json")
    args = ap.parse_args()

    Path(args.port_file).parent.mkdir(parents=True, exist_ok=True)
    Path("data/media/gnm_studio/blobs").mkdir(parents=True, exist_ok=True)
    engine = Engine()
    srv = ThreadingHTTPServer(("127.0.0.1", args.port), make_handler(engine))
    srv.daemon_threads = True
    atomic_json(args.port_file, {"port": srv.server_address[1], "pid": os.getpid(), "ts": time.time()})
    print(f"[gnm-studio] sidecar listening on 127.0.0.1:{srv.server_address[1]} pid={os.getpid()}", flush=True)

    def watchdog():
        while True:
            time.sleep(60)
            busy = any(j.get("state") in ("queued", "running") for j in engine.jobs.values())
            if not busy and time.time() - engine.last_activity > 1800:
                os._exit(0)

    threading.Thread(target=watchdog, daemon=True).start()
    srv.serve_forever(poll_interval=0.5)


if __name__ == "__main__":
    main()

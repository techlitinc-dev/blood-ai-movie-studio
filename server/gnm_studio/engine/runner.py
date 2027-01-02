"""ComfyUI-free runner glue for the vendored PixelEasel GNM engine (Apache-2.0).

Adapted from PixelEasel's nodes.py and server.py logic (video frame decode via ffmpeg,
single-pass head + maps rendering, binary pack blobs for the WebGL2 HeadView, motion .npz I/O).
"""

from __future__ import annotations

import json
import math
import struct
from pathlib import Path

import numpy as np
import torch

from . import controls as C, files, model, motion as mo, render as rd, script as sc

STYLES = rd.STYLES
BACKGROUNDS = rd.BACKGROUNDS
FRAMING = mo.FRAMING

SIZES = {
    "Square 768 x 768": (768, 768),
    "Portrait 576 x 1024": (576, 1024),
    "Landscape 1024 x 576": (1024, 576),
    "Close-up 864 x 768": (864, 768),
}
RATIOS = {
    "1:1": (1, 1), "9:16": (9, 16), "16:9": (16, 9), "4:5": (4, 5), "5:4": (5, 4),
    "3:4": (3, 4), "4:3": (4, 3), "2:3": (2, 3), "3:2": (3, 2), "9:8": (9, 8),
}


class JobCancelled(Exception):
    pass


_tools_cache = {}


def tools(progress=None):
    if _tools_cache.get("head") is not None:
        return _tools_cache["head"], _tools_cache["renderer"], _tools_cache["controls"]
    path = files.get("head", progress)
    head = model.load(path, torch.device("cpu"))
    if _tools_cache.get("head") is not head:
        with torch.no_grad():
            _tools_cache.update(head=head, renderer=rd.Renderer(head), controls=C.Controls(head))
    return _tools_cache["head"], _tools_cache["renderer"], _tools_cache["controls"]


def random_face(head, seed, strength=0.8):
    z = np.random.default_rng(int(seed)).normal(size=head.n_identity).astype(np.float32) * strength
    z[173:] *= 0.5
    return z.clip(-2.2, 2.2)


def pick_size(choice, width, height, source, longest=1024):
    even = lambda w, h: (max(64, int(w) // 2 * 2), max(64, int(h) // 2 * 2))
    if choice in SIZES:
        return SIZES[choice]
    if choice == "Custom":
        return even(width, height)
    if choice == "Same as input" and source is not None:
        return even(*source)
    w, h = RATIOS.get(choice) or source or (1, 1)
    k = float(longest or 1024) / max(w, h)
    if choice not in RATIOS and source is not None:
        k = min(1.0, k)
    return max(64, int(w * k / 16 + 0.5) * 16), max(64, int(h * k / 16 + 0.5) * 16)


def camera_near_far(m, move, framing):
    if m.focal is None or framing != "Same as input":
        return mo.DISTANCE - 0.10, mo.DISTANCE + 0.22
    shift = float(model.FACE_CENTRE[2])
    zs = move[:, 2]
    return float((-zs).min()) - shift - 0.10, float((-zs).max()) - shift + 0.22


def build_final_motion(spec, head, controls, base_motion=None):
    """Mirrors GNMStudio.run's motion assembly (base video/photo/motion + script + canvas blocks)."""
    script_text = str(spec.get("script") or "")
    seconds = float(spec.get("seconds") or 4.0)
    fps = float(spec.get("fps") or 24.0)
    poses = spec.get("poses") if isinstance(spec.get("poses"), str) else json.dumps(spec.get("poses") or {})
    natural_movement = bool(spec.get("natural_movement", True))
    original_strength = float(spec.get("original_strength", 1.0))
    framing = str(spec.get("framing") or "Auto")
    size = str(spec.get("size") or "Auto")
    width = int(spec.get("width") or 768)
    height = int(spec.get("height") or 768)
    longest = int(spec.get("longest_side") or 768)
    person_identity = spec.get("person_identity")  # optional np array (253,)

    still = False
    live = False
    if base_motion is not None:
        base = base_motion.copy()
        still = base.frames == 1
        live = not still or base.extra.get("from_photo")
        fps = base.fps if not (base.frames == 1 and base.extra.get("from_script_still")) else fps
        if still:
            frames = max(1, round(seconds * fps))
            base.expression = np.repeat(base.expression, frames, 0)
            base.rotations = np.repeat(base.rotations, frames, 0)
            if base.translation is not None:
                base.translation = np.repeat(base.translation, frames, 0)
            base.fps = fps
        frames = base.frames
        length = base.frames / base.fps
    else:
        base = None
        frames = max(1, round(seconds * fps))
        length = frames / fps

    keys, missed = sc.parse(script_text, length)
    edit = mo.read_edit(poses or "{}", length)

    if base is None:
        base = mo.still(head.n_identity, head.n_expression, frames, fps)
        base.extra["from_script_still"] = True
        if person_identity is not None:
            base.identity = np.asarray(person_identity, dtype=np.float32)
        elif str(spec.get("face") or "Neutral") == "Random":
            base.identity = random_face(head, int(spec.get("face_seed") or 1))
        orig_keep = 1.0
        moving = False
        still = False
        length = base.frames / base.fps
        keys, missed = sc.parse(script_text, length)
        edit = mo.read_edit(poses or "{}", length)
        nat = natural_movement
    else:
        if person_identity is not None:
            base = base.copy()
            base.identity = np.asarray(person_identity, dtype=np.float32)
        orig_keep = original_strength if base.frames > 0 and not base.extra.get("from_script_still") else 1.0
        moving = base.frames > 1 and not base.extra.get("from_script_still")
        nat = natural_movement and not moving

    out = mo.apply(base, controls, keys, edit, nat, orig_keep)
    out.extra.pop("pictures", None)
    W, H = pick_size(size, width, height, base.size if base.size else None, longest)
    out.extra.update(framing=framing if framing != "Auto" else None, result=(W, H))
    if out.focal is None:
        out.size = (W, H)
    here = min(out.frames - 1, max(0, round(edit[1] * out.fps)))
    info = {
        "length": float(base.frames / base.fps),
        "fps": float(out.fps),
        "frames": int(out.frames),
        "still": bool(still),
        "moving": bool(moving),
        "size": [int(W), int(H)],
        "missed": missed,
        "playhead": float(edit[1]),
        "here": int(here),
    }
    return out, info


def iter_render_frames(m, framing, W, H, style="Blue", background="Dark", maps=(), ss=1, behind=None, bar=None, should_cancel=None):
    """Generator yielding (i, {kind: uint8 array}) one frame at a time (flat RAM usage)."""
    head, ren, _ = tools()
    if framing == "Auto":
        framing = m.extra.get("framing") or ("Same as input" if m.focal is not None else "Head")
    if framing == "Same as input" and m.focal is None:
        framing = "Head"
    move, focal, centre = mo.camera(m, framing, W, H)
    base, joints = head.shape(m.identity)
    dev = head.device
    map_names = list(dict.fromkeys(maps))
    bg = torch.tensor(rd.BACKGROUNDS.get(background, rd.BACKGROUNDS["Dark"]), dtype=torch.float32, device=dev)
    near, far = camera_near_far(m, move, framing)

    for i in range(m.frames):
        if should_cancel is not None and should_cancel():
            raise JobCancelled("cancelled")
        v = head.pose(
            base, joints,
            torch.from_numpy(np.asarray(m.expression[i:i + 1], dtype=np.float32)),
            torch.from_numpy(np.asarray(m.rotations[i:i + 1], dtype=np.float32)),
            torch.from_numpy(np.asarray(move[i:i + 1], dtype=np.float32)),
        )[0]
        f = ren.frame(v, focal, centre, W, H, style, ss=ss)
        b = bg if behind is None else behind[min(i, len(behind) - 1)].to(dev)
        head_rgb = rd.over(f["rgb"], f["alpha"], b)
        d = {"head": (head_rgb.cpu().numpy().clip(0, 1) * 255).round().astype(np.uint8)}
        if "mask" in map_names:
            mm8 = (f["alpha"].cpu().numpy().clip(0, 1) * 255).round().astype(np.uint8)
            d["mask"] = np.repeat(mm8, 3, axis=2)
        if "depth" in map_names:
            d["depth"] = (rd.depth_map(f["z"], near, far).cpu().numpy().clip(0, 1) * 255).round().astype(np.uint8)
        if "normal" in map_names:
            d["normal"] = (rd.normal_map(f["normal"]).cpu().numpy().clip(0, 1) * 255).round().astype(np.uint8)
        if "parts" in map_names:
            d["parts"] = (ren.part_colour[f["part"].long()].cpu().numpy().clip(0, 1) * 255).round().astype(np.uint8)
        if "points" in map_names:
            p = head.points68(v[None])[0]
            z = (-p[:, 2]).clamp(min=0.05)
            xy = torch.stack([centre[0] + focal * p[:, 0] / z, centre[1] - focal * p[:, 1] / z], 1)
            lm = rd.landmark_map(xy, W, H).cpu().numpy()
            d["points"] = (lm.clip(0, 1) * 255).round().astype(np.uint8)
        yield i, d
        if bar is not None:
            bar(i + 1, m.frames)


# ---------------- binary pack for WebGL2 HeadView (from PixelEasel server.py) ----------------

def pack(info, *arrays):
    info["arrays"], blob, at = [], [], 0
    for name, a in arrays:
        a = np.ascontiguousarray(a)
        b = a.tobytes()
        b += b"\0" * (-len(b) % 4)
        info["arrays"].append([name, a.dtype.name, at, a.size])
        blob.append(b)
        at += len(b)
    h = json.dumps(info).encode()
    h += b" " * (-len(h) % 4)
    return struct.pack("<I", len(h)) + h + b"".join(blob)


def short(a):
    s = np.maximum(np.abs(a).max(1), 1e-9) / 32000
    return np.round(a / s[:, None]).astype(np.int16), s.astype(np.float32)


def cpu(t):
    return t.detach().cpu().numpy().astype(np.float32)


@torch.no_grad()
def build_model_pack(head, ren, con):
    names, f = con.fields()
    f16, scale = short(cpu(f))
    extra = []
    if head.correctives is not None:
        c16, cs = short(cpu(head.correctives))
        extra = [("corrective", c16), ("corrective_scale", cs)]
    info = {
        "fields": names,
        "expressions": {k: [v[0], v[1]] for k, v in C.EXPRESSIONS.items()},
        "presets": {k: [v[0], v[1]] for k, v in C.PRESETS.items()},
        "limit": C.LIMIT,
        "handles": {k: list(v) for k, v in model.HANDLES.items()},
        "styles": rd.STYLES,
        "backgrounds": rd.BACKGROUNDS,
        "framing": mo.FRAMING,
        "distance": mo.DISTANCE,
        "centre": model.FACE_CENTRE,
        "version": head.version,
    }
    return pack(
        info,
        ("base", cpu(head.template)), ("joints", cpu(head.joints0)), ("triangles", head.triangles_np.astype(np.uint32)),
        ("skin", cpu(head.skin)), ("tint", cpu(ren.tint)), ("absolute", cpu(ren.absolute)), ("fade", cpu(ren.fade)),
        ("field", f16), ("field_scale", scale), ("p68", model.POINTS_68_INDEX.astype(np.uint32)), ("p68w", model.POINTS_68_WEIGHT),
        *extra,
    )


@torch.no_grad()
def build_face_pack(head, seed):
    v, j = head.shape(random_face(head, seed))
    return pack({}, ("base", cpu(v)), ("joints", cpu(j)))


@torch.no_grad()
def build_motion_pack(head, m, start, count):
    a = max(0, int(start))
    n = max(1, min(48, int(count)))
    base, joints = head.shape(m.identity)
    e = torch.as_tensor(m.expression[a:a + n], dtype=torch.float32, device=head.device)
    f16, scale = short(cpu(e @ head.expression_basis))
    extra = [("translation", m.translation[a:a + n].astype(np.float32))] if m.translation is not None else []
    return pack(
        {"frames": int(m.frames), "fps": float(m.fps), "focal": m.focal, "size": list(m.size) if m.size is not None else None},
        ("base", cpu(base)), ("joints", cpu(joints)), ("offset", f16), ("offset_scale", scale),
        ("rotations", m.rotations[a:a + n].astype(np.float32)), *extra,
    )


# ---------------- .npz motion persistence (from GNMSaveMotion / GNMLoadMotion) ----------------

def save_motion_npz(m, path):
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    data = {"identity": m.identity, "expression": m.expression, "rotations": m.rotations, "fps": m.fps}
    if m.focal is not None:
        data.update(translation=m.translation, focal=m.focal, size=np.asarray(m.size))
    tmp = str(path) + ".tmp.npz"
    np.savez_compressed(tmp, **data)
    import os
    os.replace(tmp, str(path))


def load_motion_npz(path):
    with np.load(str(path), allow_pickle=False) as d:
        m = mo.Motion(d["identity"], d["expression"], d["rotations"], float(d["fps"]))
        if "focal" in d.files:
            m.translation, m.focal, m.size = d["translation"], float(d["focal"]), tuple(int(v) for v in d["size"])
    return m


def llm_prompt(idea, seconds):
    return sc.llm_prompt(idea, seconds)

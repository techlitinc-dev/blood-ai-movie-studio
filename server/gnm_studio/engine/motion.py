"""Motion = one face + what it does in every frame. Everything in this pack makes, changes or draws a Motion."""
from __future__ import annotations

import copy
import json
import math
from dataclasses import dataclass, field

import numpy as np

from .model import EYE_L, EYE_R, FACE_CENTRE, HEAD, NECK, angles_to_matrix

HEAD_KEYS = ("turn", "nod", "tilt")
EYE_KEYS = ("side", "up")


@dataclass
class Motion:
    identity: np.ndarray                 # (253,) the person
    expression: np.ndarray               # (T, 383)
    rotations: np.ndarray                # (T, 4, 3, 3) neck, head, left eye, right eye
    fps: float = 24.0
    translation: np.ndarray | None = None      # (T, 3) camera space; only for motion that comes from a picture
    focal: float | None = None           # in picture heights; same
    size: tuple | None = None            # (W, H) of the source; same
    note: str = ""
    extra: dict = field(default_factory=dict)

    @property
    def frames(self):
        return len(self.expression)

    def copy(self):
        extra, self.extra = self.extra, {}
        try:
            out = copy.deepcopy(self)
        finally:
            self.extra = extra
        out.extra = dict(extra)
        return out


def still(n_identity, n_expression, frames, fps):
    return Motion(np.zeros(n_identity, np.float32), np.zeros((frames, n_expression), np.float32), np.tile(np.eye(3, dtype=np.float32), (frames, 4, 1, 1)), fps)


# ------------------------------------------------------------------ poses
_num = lambda v, lim: max(-lim, min(lim, float(v))) if isinstance(v, (int, float)) and math.isfinite(v) else 0.0


def clean_pose(k):
    part = lambda n: k.get(n) if isinstance(k.get(n), dict) else {}
    return {
        "face": {str(n): _num(v, 3) for n, v in part("face").items()},
        "points": {str(n): [_num(v[0], 40), _num(v[1], 40)] for n, v in part("points").items() if isinstance(v, (list, tuple)) and len(v) == 2},
        "head": {n: _num(part("head").get(n, 0), 80) for n in HEAD_KEYS},
        "eyes": {n: _num(part("eyes").get(n, 0), 45) for n in EYE_KEYS},
    }


def clean_key(k):
    """One moment of the script: a pose with a time."""
    return {"t": max(0.0, _num(k.get("t", 0), 1e5)), **clean_pose(k)}


# ------------------------------------------------------------------ blocks: what is made on the canvas
def read_edit(text, length=4.0):
    """Canvas state (JSON) -> (blocks, playhead, blend). A block is one pose with a start and an end; outside of it nothing changes."""
    try:
        d = json.loads(text or "{}")
    except (TypeError, ValueError):
        d = {}
    d = d if isinstance(d, dict) else {}
    rows = [b for b in (d.get("blocks") if isinstance(d.get("blocks"), list) else []) if isinstance(b, dict)]
    old = [k for k in (d.get("keys") if isinstance(d.get("keys"), list) else []) if isinstance(k, dict)]
    if old and not rows:                                            # version 0.1 saved single moments
        old = sorted(old, key=lambda k: _num(k.get("t", 0), 1e5))
        ts = [_num(k.get("t", 0), 1e5) for k in old]
        edge = [0.0] + [(x + y) / 2 for x, y in zip(ts, ts[1:])] + [max(length, ts[-1] + .1)]
        rows = [{**k, "start": edge[i], "end": edge[i + 1], "mode": "add"} for i, k in enumerate(old)]
    out = []
    for b in sorted(rows, key=lambda b: _num(b.get("start", 0), 1e5)):
        s, e = max(0.0, _num(b.get("start", 0), 1e5)), _num(b.get("end", 0), 1e5)
        if out:
            s = max(s, out[-1]["end"])                              # blocks never overlap
        if e - s > 1e-3:
            k = b.get("strength", 1)
            out.append({"start": s, "end": e, "strength": max(0.0, _num(k, 2)) if isinstance(k, (int, float)) else 1.0, "replace": b.get("mode") == "replace", **clean_pose(b)})
    blend = d.get("blend", .3)
    return out, max(0.0, _num(d.get("playhead", 0), 1e5)), min(1.0, max(0.0, _num(blend, 1))) if isinstance(blend, (int, float)) else .3


def _soft(u):
    u = min(1.0, max(0.0, u))
    return u * u * (3 - 2 * u)


def weights(blocks, t, length, blend=.3):
    """How much each block counts at time t. The change sits half before and half after an edge, so two touching blocks blend into each other.
    The same rule is in web/gnm/studio.js."""
    out = []
    for i, b in enumerate(blocks):
        size = b["end"] - b["start"]
        def edge(j, at):
            f = min(blend, size)
            if 0 <= j < len(blocks) and min(abs(blocks[j]["end"] - at), abs(blocks[j]["start"] - at)) < .01:
                f = min(f, blocks[j]["end"] - blocks[j]["start"])
            return f
        w = 1.0
        if b["start"] > .01:
            f = edge(i - 1, b["start"])
            w *= _soft((t - b["start"]) / f + .5) if f > 1e-6 else float(t >= b["start"])
        if b["end"] < length - .02:
            f = edge(i + 1, b["end"])
            w *= 1 - _soft((t - b["end"]) / f + .5) if f > 1e-6 else float(t < b["end"])
        out.append(w)
    return out


def scale(p, k):
    return {"face": {n: v * k for n, v in p["face"].items()}, "points": {n: [v[0] * k, v[1] * k] for n, v in p["points"].items()},
            "head": {n: v * k for n, v in p["head"].items()}, "eyes": {n: v * k for n, v in p["eyes"].items()}}


def _blend(a, b, u):
    f = lambda x, y: x + (y - x) * u
    d = lambda p, q: {n: f(p.get(n, 0.0), q.get(n, 0.0)) for n in {**p, **q}}
    z = (0.0, 0.0)
    return {"face": d(a["face"], b["face"]), "head": d(a["head"], b["head"]), "eyes": d(a["eyes"], b["eyes"]),
            "points": {n: [f(a["points"].get(n, z)[i], b["points"].get(n, z)[i]) for i in (0, 1)] for n in {**a["points"], **b["points"]}}}


NEUTRAL = clean_key({})


def pose_at(keys, t):
    """The pose between two moments of the script, with a soft start and stop. Before the first keyframe the face starts neutral."""
    if not keys:
        return NEUTRAL
    if keys[0]["t"] > 1e-6:
        keys = [NEUTRAL] + list(keys)
    if t >= keys[-1]["t"]:
        return keys[-1]
    i = max(j for j, k in enumerate(keys) if k["t"] <= t + 1e-9)
    a, b = keys[i], keys[i + 1]
    u = (t - a["t"]) / max(b["t"] - a["t"], 1e-6)
    return _blend(a, b, u * u * (3 - 2 * u))


def add(a, b):
    s = lambda p, q: {n: p.get(n, 0.0) + q.get(n, 0.0) for n in {**p, **q}}
    z = (0.0, 0.0)
    return {"face": s(a["face"], b["face"]), "head": s(a["head"], b["head"]), "eyes": s(a["eyes"], b["eyes"]),
            "points": {n: [a["points"].get(n, z)[i] + b["points"].get(n, z)[i] for i in (0, 1)] for n in {**a["points"], **b["points"]}}}


def alive(t):
    """Small natural movement, so the head never looks frozen: slow drift and a blink every few seconds.
    The same formula is in web/gnm/studio.js."""
    p = {"face": {}, "points": {}, "eyes": {"side": 0.0, "up": 0.0},
         "head": {"turn": .9 * math.sin(1.13 * t + 1) + .5 * math.sin(2.21 * t) - .7574, "nod": .7 * math.sin(.97 * t + 2) + .3 * math.sin(2.63 * t) - .6365, "tilt": .6 * math.sin(.81 * t)}}
    k = round((t - 1.4) / 3.1)
    if k >= 0:
        d = t - (1.4 + 3.1 * k + .5 * math.sin(12.9 * k))
        p["blink"] = max(0.0, min((d + .10) / .08, 1.0, (.20 - d) / .14))
    return p


def apply(base: Motion, controls, script, edit=((), 0.0, .3), natural=False, strength=1.0) -> Motion:
    """Original, then the script, then the blocks from the canvas."""
    out = base.copy()
    blocks, _, blend = edit
    length = base.frames / base.fps
    for i in range(base.frames):
        t = i / base.fps
        p = pose_at(script, t)
        ws, keep = weights(blocks, t, length, blend), 1.0
        for b, w in zip(blocks, ws):
            if b["replace"]:
                keep *= 1 - w
        if keep < 1:
            p = {**p, "face": {n: v * keep for n, v in p["face"].items()}, "points": {n: [v[0] * keep, v[1] * keep] for n, v in p["points"].items()}}
        for b, w in zip(blocks, ws):
            if w > 0:
                p = add(p, scale(b, w * b["strength"]))
        if natural:
            a = alive(t)
            p = add(p, a)
            closed = max(p["face"].get("blink", 0), p["face"].get("wink_left", 0), p["face"].get("wink_right", 0), 0)
            p["face"]["blink"] = p["face"].get("blink", 0) + a.get("blink", 0) * max(0.0, 1 - closed)
        out.expression[i] = base.expression[i] * (keep * strength) + controls.vector(p["face"], p["points"])
        h, e = p["head"], p["eyes"]
        if any(h.values()):
            R = angles_to_matrix(h["turn"], h["nod"], h["tilt"])
            N = base.rotations[i, NECK]
            out.rotations[i, HEAD] = N.T @ R @ N @ base.rotations[i, HEAD]      # turn as seen by the viewer
        if any(e.values()):
            R = angles_to_matrix(e["side"], e["up"], 0.0)
            for j in (EYE_L, EYE_R):
                out.rotations[i, j] = R @ base.rotations[i, j]
    return out


# ------------------------------------------------------------------ camera
FRAMING = {"Close-up": (.27, .012), "Head": (.36, .010), "Head and shoulders": (.50, .060)}
DISTANCE = 1.2


def camera(m: Motion, framing, W, H):
    """-> (T, 3) translation, focal in pixels, centre in pixels."""
    if framing == "Same as input" and m.focal is not None and m.translation is not None:
        sw, sh = m.size
        s = min(W / sw, H / sh)                                    # fit the source picture into the new one
        return m.translation, m.focal * sh * s, (W / 2, H / 2)
    span, down = FRAMING.get(framing, FRAMING["Head"])
    t = np.tile(-np.asarray(FACE_CENTRE, np.float32) + np.array([0, down, -DISTANCE], np.float32), (m.frames, 1))
    span = max(span, span * .92 * H / W)                           # tall pictures: keep the whole width of the head
    return t, H * DISTANCE / span, (W / 2, H / 2)

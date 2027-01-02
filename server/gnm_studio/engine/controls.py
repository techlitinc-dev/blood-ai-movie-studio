"""The things a person can change: expressions (sliders) and points on the face (dragging).

Both end up as GNM expression numbers, and both simply add up. That is why the
canvas in the browser and the final render always agree.
"""
from __future__ import annotations

import numpy as np
import torch

from .model import DATA, HANDLES

# name -> (label, group, recipe). A recipe adds up Google's labelled expressions
# ("happy": 1.2), eye- or mouth-only parts ("happy.mouth": 1) and handle moves in mm ("@brow_L_in": (x, y)).
def _both(name, x, y):
    return {f"@{name.replace('_*', '_L')}": (x, y), f"@{name.replace('_*', '_R')}": (-x, y)}


EXPRESSIONS = {
    "smile": ("Smile", "Mouth", {"smile_wide.mouth": 1.25, "smile_wide.eyes": .8}),
    "smile_closed": ("Soft smile", "Mouth", {**_both("mouth_*", -4.5, 4.5), "happy.eyes": .6}),
    "open": ("Open mouth", "Mouth", {"@chin": (0, -16)}),
    "shout": ("Shout", "Mouth", {"stretch_face.mouth": 1.3}),
    "oh": ("Oh", "Mouth", {"funneler.mouth": 1.3}),
    "kiss": ("Kiss", "Mouth", {"pucker.mouth": 1.5}),
    "sad_mouth": ("Mouth down", "Mouth", {"corners_down.mouth": 1.5}),
    "teeth": ("Show teeth", "Mouth", {"snarl.mouth": 1.3}),
    "blow": ("Blow", "Mouth", {"blow.mouth": 1.5}),
    "cheeks_in": ("Cheeks in", "Mouth", {"suck.mouth": 1.2}),
    "mouth_left": ("Mouth left", "Mouth", {"mouth_right.mouth": 1.4}),
    "mouth_right": ("Mouth right", "Mouth", {"mouth_left.mouth": 1.4}),
    "tongue": ("Tongue out", "Mouth", {"tongue_center": 1.3}),
    "blink": ("Close eyes", "Eyes", {"wink_left.eyes": 1.15, "wink_right.eyes": 1.15}),
    "wink_left": ("Wink left", "Eyes", {"wink_right.eyes": 1.15, "@mouth_L": (-1, 2)}),
    "wink_right": ("Wink right", "Eyes", {"wink_left.eyes": 1.15, "@mouth_R": (1, 2)}),
    "wide_eyes": ("Wide eyes", "Eyes", {**_both("lid_*_up", 0, 2.6), **_both("lid_*_low", 0, -.8)}),
    "squint": ("Squint", "Eyes", {"squint.eyes": .85}),
    "brows_up": ("Brows up", "Brows", {**_both("brow_*_mid", 0, 5.5), **_both("brow_*_in", 0, 1.5)}),
    "brows_down": ("Brows down", "Brows", {**_both("brow_*_in", 1.5, -4.5)}),
    "brows_sad": ("Worried brows", "Brows", {**_both("brow_*_in", .8, 5), **_both("brow_*_out", 0, -2.5)}),
    "nose": ("Wrinkle nose", "Brows", {"disgust": 1.4, **_both("nose_*", 0, 2.5)}),
}
# One-click looks = several sliders at once
PRESETS = {
    "neutral": ("Neutral", {}),
    "happy": ("Happy", {"smile": 1.0, "squint": .25, "brows_up": .15}),
    "laugh": ("Laugh", {"smile": 1.0, "shout": .75, "squint": .5}),
    "surprised": ("Surprised", {"oh": .4, "open": .8, "wide_eyes": 1.0, "brows_up": 1.0}),
    "sad": ("Sad", {"sad_mouth": .9, "brows_sad": 1.0, "squint": .25}),
    "angry": ("Angry", {"teeth": .7, "brows_down": 1.2, "wide_eyes": .4, "nose": .3}),
    "scared": ("Scared", {"open": .5, "wide_eyes": 1.2, "brows_sad": 1.0, "sad_mouth": .5}),
    "disgusted": ("Disgusted", {"nose": 1.2, "sad_mouth": .5, "squint": .6, "brows_down": .5}),
    "doubt": ("Doubt", {"mouth_right": .7, "brows_down": .4, "squint": .3}),
    "kiss": ("Kiss", {"kiss": 1.0, "blink": .5}),
    "wink": ("Wink", {"wink_right": 1.0, "smile_closed": .9}),
    "sleepy": ("Sleepy", {"blink": .6, "brows_up": .25}),
}
HANDLE_NAMES = list(HANDLES)
FOLLOW = {"chin": ("lip_low", "jaw", "mouth"), "brow_L": ("brow_L",), "brow_R": ("brow_R",), "mouth": ("lip", "nose", "jaw"),
          "lip_low": ("lip_low",), "lip_up": ("lip_up",), "jaw": ("chin", "jaw", "lip_low")}
LIMIT = 1.5             # sliders go from 0 to this


class Controls:
    def __init__(self, head):
        self.head = head
        with np.load(DATA / "expressions.npz", allow_pickle=False) as d:
            if int(d["n_vertices"]) != head.n_vertices:
                raise RuntimeError("This GNM model has another mesh than the one the expressions were made for.")
            ix, names, off = d["vertex_index"], [str(n) for n in d["names"]], d["offsets_10um"].astype(np.float64) / 1e5
        E = head.n_expression
        B = head.expression_basis.view(E, -1, 3).cpu().double().numpy()
        # labelled expressions: the most natural numbers that give the same surface
        A = B[:, ix].reshape(E, -1)
        G = A @ A.T
        self.google = dict(zip(names, np.linalg.solve(G + np.eye(E) * 2e-6 * np.trace(G) / E, A @ off.reshape(len(names), -1).T).T))
        eyes = head.mask_eye_l | head.mask_eye_r
        self._eyes = eyes
        # handles: the smallest (= most likely) set of numbers that moves one point. Most other points are held still,
        # but the ones that belong together (jaw and lower lip, one eyebrow) are left free to follow.
        pi, pw = head.p68_index.cpu().numpy(), head.p68_weight.cpu().numpy()
        point = (B[:, pi] * pw[None, ..., None]).sum(2) * 1000                      # (E, 68, 3) in mm
        at = {n: point[:, list(h)].mean(1) for n, h in HANDLES.items()}
        lips = np.stack([point[:, u, 1] - point[:, l, 1] for u, l in ((61, 67), (62, 66), (63, 65))], 1)    # opening of the lips
        columns = []
        for n in HANDLE_NAMES:
            free = next((f for start, f in FOLLOW.items() if n.startswith(start)), ())
            keep = [at[m][:, :2] for m in HANDLE_NAMES if m != n and not any(m.startswith(f) for f in free)]
            C = np.concatenate([at[n][:, :2]] + keep + ([] if n.startswith(("chin", "lip")) else [lips * 2]), 1)
            S = C.T @ C
            columns.append(np.linalg.solve(S + np.eye(len(S)) * .12, C.T).T[:, :2])
        self.handle = np.concatenate(columns, 1)                                    # (E, handles * 2): numbers per mm
        self.expression = {k: self._recipe(r[2]) for k, r in EXPRESSIONS.items()}

    def _recipe(self, recipe):
        e = np.zeros(self.head.n_expression)
        for k, v in recipe.items():
            if k[0] == "@":
                i = HANDLE_NAMES.index(k[1:]) * 2
                e += self.handle[:, i] * v[0] + self.handle[:, i + 1] * v[1]
            else:
                name, _, part = k.partition(".")
                e += v * self.google[name] * (1 if not part else self._eyes if part == "eyes" else ~self._eyes)
        return e

    def vector(self, face, handles):
        """{'smile': 1}, {'chin': [0, -10]} -> 383 expression numbers."""
        e = np.zeros(self.head.n_expression)
        for k, v in (face or {}).items():
            if k in self.expression and v:
                e += self.expression[k] * float(v)
        for k, v in (handles or {}).items():
            if k in HANDLES:
                i = HANDLE_NAMES.index(k) * 2
                e += self.handle[:, i] * float(v[0]) + self.handle[:, i + 1] * float(v[1])
        return e.astype(np.float32)

    def fields(self):
        """Vertex movement of every slider (at 1) and every handle axis (per mm), for the canvas."""
        names = list(self.expression) + [f"@{h}.{a}" for h in HANDLE_NAMES for a in "xy"]
        e = np.stack(list(self.expression.values()) + [self.handle[:, i] for i in range(len(HANDLE_NAMES) * 2)]).astype(np.float32)
        return names, torch.from_numpy(e).to(self.head.device) @ self.head.expression_basis

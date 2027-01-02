"""Google's GNM Head as a small PyTorch module.

Written from the public description of the model (template + identity basis +
expression basis + linear blend skinning). The numbers come from Google's
gnm_head.npz, which is downloaded separately (see files.py).

Space: metres, x = right side of the picture, y = up, z = towards the viewer.
"""
from __future__ import annotations

import math
import threading
from pathlib import Path

import numpy as np
import torch

DATA = Path(__file__).resolve().parent / "data"
NECK, HEAD, EYE_L, EYE_R = 0, 1, 2, 3        # joints; left / right = the person's own side
FACE_CENTRE = (0.0, 0.262, 0.100)            # middle of the face on the neutral head

# The 68 classic face points as (three vertices, three weights) each.
_table = np.loadtxt(DATA / "face_points_68.txt", dtype=np.float64)
POINTS_68_INDEX = _table[:, [0, 2, 4]].astype(np.int64)
POINTS_68_WEIGHT = _table[:, [1, 3, 5]].astype(np.float32)

# Drag handles on the canvas -> which of the 68 points they sit on.
# L / R in the names = left / right side of the PICTURE.
HANDLES = {
    "brow_L_out": (18,), "brow_L_mid": (19,), "brow_L_in": (21,),
    "brow_R_in": (22,), "brow_R_mid": (24,), "brow_R_out": (25,),
    "lid_L_up": (37, 38), "lid_L_low": (40, 41),
    "lid_R_up": (43, 44), "lid_R_low": (46, 47),
    "nose_L": (31,), "nose_R": (35,),
    "mouth_L": (48,), "mouth_R": (54,),
    "lip_up_L": (50,), "lip_up": (51,), "lip_up_R": (52,),
    "lip_low_L": (58,), "lip_low": (57,), "lip_low_R": (56,),
    "chin": (8,), "jaw_L": (5,), "jaw_R": (11,),
}


def axis_angle(v: torch.Tensor) -> torch.Tensor:
    """(..., 3) axis-angle -> (..., 3, 3) rotation. Smooth at zero."""
    s = (v * v).sum(-1)
    tiny = s < 1e-7
    safe = torch.where(tiny, torch.ones_like(s), s)
    a = safe.sqrt()
    k1 = torch.where(tiny, 1 - s / 6, a.sin() / a)[..., None, None]
    k2 = torch.where(tiny, 0.5 - s / 24, (1 - a.cos()) / safe)[..., None, None]
    x, y, z = v.unbind(-1)
    o = torch.zeros_like(x)
    K = torch.stack([o, -z, y, z, o, -x, -y, x, o], -1).reshape(*v.shape[:-1], 3, 3)
    return torch.eye(3, dtype=v.dtype, device=v.device) + k1 * K + k2 * (K @ K)


def angles_to_matrix(turn, nod, tilt) -> np.ndarray:
    """Degrees -> (..., 3, 3). turn + = to the right of the picture, nod + = up, tilt + = top of the head to the right."""
    y, p, r = (np.radians(np.asarray(a, np.float64)) for a in (turn, -np.asarray(nod, np.float64), -np.asarray(tilt, np.float64)))
    o, i = np.zeros_like(y), np.ones_like(y)
    m = lambda *e: np.stack(e, -1).reshape(*y.shape, 3, 3)
    Ry = m(np.cos(y), o, np.sin(y), o, i, o, -np.sin(y), o, np.cos(y))
    Rx = m(i, o, o, o, np.cos(p), -np.sin(p), o, np.sin(p), np.cos(p))
    Rz = m(np.cos(r), -np.sin(r), o, np.sin(r), np.cos(r), o, o, o, i)
    return (Ry @ Rx @ Rz).astype(np.float32)


class Head:
    def __init__(self, path: Path, device="cpu"):
        with np.load(path, allow_pickle=False) as d:
            need = ("template_vertex_positions", "expression_basis", "vertex_identity_basis", "skinning_weights", "triangles", "vertex_groups")
            missing = [k for k in need if k not in d.files]
            if missing:
                raise RuntimeError(f"{path} is not a GNM head file (missing {', '.join(missing)}).")
            if list(map(str, d["joint_names"])) != ["neck", "head", "left_eye", "right_eye"]:
                raise RuntimeError(f"{path} is a different GNM model. This pack needs gnm_head.npz.")
            t = lambda k: torch.from_numpy(np.asarray(d[k], np.float32)).to(device)
            self.device = torch.device(device)
            self.version = str(d["version"]) if "version" in d.files else "?"
            self.template = t("template_vertex_positions")
            self.identity_basis = t("vertex_identity_basis").flatten(1)
            self.expression_basis = t("expression_basis").flatten(1)
            self.joints0 = t("template_joint_positions")
            self.joint_basis = t("joint_identity_basis").flatten(1)
            self.skin = t("skinning_weights")
            corr = np.asarray(d["pose_correctives_regressor"], np.float32) if "pose_correctives_regressor" in d.files else None
            self.correctives = None if corr is None or np.abs(corr).max() < 1e-7 else torch.from_numpy(corr).to(device)
            self.parents = [int(p) for p in d["joint_parent_indices"]]
            self.expression_names = [str(n) for n in d["expression_names"]]
            groups = d["vertex_groups"]
            self.groups = {str(n): groups[i] > 0.5 for i, n in enumerate(d["vertex_group_names"])}
            tri = np.asarray(d["triangles"], np.int64)
        self.n_vertices = len(self.template)
        # the clear shell over each eye would hide the iris, so it is not drawn
        shell = self.groups.get("eye_exteriors")
        if shell is not None:
            tri = tri[~shell[tri].any(1)]
        self.triangles_np = tri.astype(np.int32)
        self.triangles = torch.from_numpy(tri).to(device)
        self.p68_index = torch.from_numpy(POINTS_68_INDEX).to(device)
        self.p68_weight = torch.from_numpy(POINTS_68_WEIGHT).to(device)
        names = np.array(self.expression_names)
        self.mask_eye_l = np.char.startswith(names, "left_eye")
        self.mask_eye_r = np.char.startswith(names, "right_eye")
        self.n_identity, self.n_expression = len(self.identity_basis), len(self.expression_basis)

    def shape(self, identity=None):
        """The neutral head of one person: vertices (V, 3) and joints (J, 3)."""
        if identity is None:
            return self.template, self.joints0
        i = torch.as_tensor(identity, dtype=torch.float32, device=self.device)
        return self.template + (i @ self.identity_basis).view(-1, 3), self.joints0 + (i @ self.joint_basis).view(-1, 3)

    def pose(self, base, joints, expression, rotations, translation, subset=None):
        """(T, E), (T, J, 3, 3), (T, 3) -> (T, V, 3). subset = only these vertices (fast fitting)."""
        T = expression.shape[0]
        if subset is None:
            eb, skin, v0, cb = self.expression_basis, self.skin, base, self.correctives
        else:
            eb, skin, v0, cb = subset["expression"], subset["skin"], base, subset["correctives"]
        v = v0 + (expression @ eb).view(T, -1, 3)
        if cb is not None:
            eye = torch.eye(3, device=v.device)
            v = v + ((rotations - eye).reshape(T, -1) @ cb).view(T, -1, 3)
        world_r, world_t = [], []
        for j, p in enumerate(self.parents):
            if p < 0 or p == j:
                world_r.append(rotations[:, j])
                world_t.append(joints[j] + translation)
            else:
                offset = (world_r[p] @ (joints[j] - joints[p])[None, :, None])[..., 0]
                world_r.append(world_r[p] @ rotations[:, j])
                world_t.append(world_t[p] + offset)
        out = 0
        for j in range(len(self.parents)):
            moved = (v - joints[j]) @ world_r[j].transpose(1, 2) + world_t[j][:, None]
            out = out + skin[j][None, :, None] * moved
        return out

    def subset(self, index):
        """Only some vertices, for fast fitting."""
        ix = torch.as_tensor(np.asarray(index), dtype=torch.long, device=self.device)
        pick = lambda b: b.view(b.shape[0], -1, 3)[:, ix].flatten(1)
        return {"index": ix, "template": self.template[ix], "identity": pick(self.identity_basis), "expression": pick(self.expression_basis),
                "skin": self.skin[:, ix], "correctives": None if self.correctives is None else pick(self.correctives)}

    def points68(self, v):
        return (v[:, self.p68_index] * self.p68_weight[None, ..., None]).sum(2)


_lock, _cache = threading.Lock(), {}


def load(path, device="cpu") -> Head:
    key = (str(path), str(device))
    with _lock:
        if key not in _cache:
            _cache.clear()
            with torch.inference_mode(False), torch.no_grad():      # normal tensors, so the fitting can use gradients
                _cache[key] = Head(Path(path), device)
        return _cache[key]

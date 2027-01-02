"""Picture or video -> Motion.

1. Google's landmark model finds 729 points of the face in every frame.
2. The GNM head is adjusted until its own points land on them: first who it is
   (a few frames together), then what the face does in every frame.
"""
from __future__ import annotations

import json
import math
import re
from collections import OrderedDict

import numpy as np
import torch
import torch.nn.functional as F

from . import files
from .model import EYE_L, EYE_R, HEAD, axis_angle
from .motion import Motion


# ------------------------------------------------------------------ the landmark model
def _snake(d):
    if isinstance(d, dict):
        return {re.sub(r"(?<!^)(?=[A-Z])", "_", k).lower(): _snake(v) for k, v in d.items()}
    return [_snake(v) for v in d] if isinstance(d, list) else d


class Landmarks:
    def __init__(self, model_path, info_path):
        try:
            from ai_edge_litert.interpreter import Interpreter
        except ImportError as e:
            raise RuntimeError("Reading faces from pictures and video needs one more package.\nRun this in ComfyUI's Python and restart:\n    pip install ai-edge-litert") from e
        import os
        info = _snake(json.loads(open(info_path, encoding="utf-8").read()))
        roi = info.get("roi_info", {})
        self.size = int((roi.get("roi_size") or {}).get("width", 448))
        self.expand = 1 + float(roi.get("expansion_factor", 0.2))
        group = next(s for s in info["signatures"] if s.get("signature_name") == info.get("default_signature", s.get("signature_name")))
        task = next(t["landmarks"] for t in group["tasks"] if t.get("landmarks"))
        self.index = np.asarray([int(i) for i in task["landmark_indices"]])
        self.keys = task.get("image_key", "image"), task["coordinates_key"], task["variances_key"]
        self.net = Interpreter(model_path=str(model_path), num_threads=max(1, min(8, (os.cpu_count() or 4) - 1)))
        self.net.allocate_tensors()
        self.run = self.net.get_signature_runner(group["signature_name"])
        self.dtype = self.run.get_input_details()[self.keys[0]]["dtype"]

    def _crop(self, im, box):
        """im (3, H, W) 0-255 -> (S, S, 3); black outside the picture."""
        cx, cy, side = box
        H, W = im.shape[1:]
        s = (torch.arange(self.size, dtype=torch.float32, device=im.device) + .5) / self.size - .5
        gx, gy = (cx + s * side) / W * 2 - 1, (cy + s * side) / H * 2 - 1
        src = im[None]
        k = int(side / self.size)
        if k > 1:                                       # large faces: average first, so nothing flickers
            src = F.avg_pool2d(src, k, ceil_mode=True, count_include_pad=False)
            sh, sw = src.shape[2] * k / H, src.shape[3] * k / W
            gx, gy = (gx + 1) / sw - 1, (gy + 1) / sh - 1
        grid = torch.stack(torch.meshgrid(gy, gx, indexing="ij")[::-1], -1)[None]
        return F.grid_sample(src, grid, mode="bilinear", padding_mode="zeros", align_corners=False)[0].permute(1, 2, 0)

    def points(self, im, box):
        crop = self._crop(im, box).round().clamp(0, 255).cpu().numpy().astype(self.dtype)[None]
        out = self.run(**{self.keys[0]: crop})
        k = box[2] / self.size
        xy = np.asarray(out[self.keys[1]])[0] * k + np.array([box[0] - box[2] / 2, box[1] - box[2] / 2])
        sigma = np.sqrt(np.maximum(np.asarray(out[self.keys[2]])[0].mean(-1), 1e-6)) * k
        return xy.astype(np.float32), sigma.astype(np.float32)

    def box(self, xy):
        lo, hi = xy.min(0), xy.max(0)
        return (*((lo + hi) / 2), float((hi - lo).max()) * self.expand)

    @staticmethod
    def score(xy, sigma, W, H):
        """Uncertainty compared with the size of the face; small = sure."""
        size = max(float(np.ptp(xy, 0).max()), 1.0)
        inside = ((xy > 0) & (xy < (W, H))).all(1).mean()
        return float(np.median(sigma)) / size + (1 - inside) * .05

    def search(self, im):
        """Finds the face without knowing where it is: whole picture first, then smaller windows."""
        H, W = im.shape[1:]
        best = None
        windows = [(W / 2, H / 2, float(max(W, H))), (W / 2, H / 2, float(min(W, H)))]
        for f in (.7, .42):
            side = min(W, H) * f
            for y in np.arange(side / 2, max(H - side / 2, side / 2) + 1, side * .5):
                for x in np.arange(side / 2, max(W - side / 2, side / 2) + 1, side * .5):
                    windows.append((x, y, side))
        for i, w in enumerate(windows):
            b = w
            for _ in range(3):
                xy, s = self.points(im, b)
                b = self.box(xy)
                if not (8 < b[2] < 4 * max(W, H)):
                    break
            else:
                q = self.score(xy, s, W, H)
                if best is None or q < best[0]:
                    best = (q, b)
                if best[0] < .012 and i >= 1:
                    break
        return best[1] if best and best[0] < GIVE_UP else None


GIVE_UP = .035
_nets = {}


def landmarks_model(quality, progress=None):
    kind = "points_large" if quality == "Accurate" else "points_small"
    if kind not in _nets:
        _nets.clear()
        _nets[kind] = Landmarks(files.get(kind, progress), files.get(kind + "_info"))
    return _nets[kind]


def track(net, frames, step=None):
    """(T, H, W, 3) 0-1 -> points (T, N, 2), sigma (T, N), seen (T,)"""
    T, H, W = frames.shape[:3]
    P, S, seen, box, wait = np.zeros((T, len(net.index), 2), np.float32), np.ones((T, len(net.index)), np.float32), np.zeros(T, bool), None, 0
    for t in range(T):
        im = frames[t, ..., :3].permute(2, 0, 1).float() * 255
        if box is None and wait == 0:
            box = net.search(im)
            wait = 0 if box is not None else 6             # searching is slow; try again a few frames later
        elif box is None:
            wait -= 1
        if box is not None:
            xy, s = net.points(im, box)
            if net.score(xy, s, W, H) < GIVE_UP:
                P[t], S[t], seen[t], box = xy, s, True, net.box(xy)
            else:
                box = None
        if step:
            step()
    return P, S, seen


# ------------------------------------------------------------------ fitting
def _start_pose(X, x, w):
    """Quick first guess: the rotation, size and place that map the 3D points X to the picture points x (y up)."""
    w = w / w.sum()
    mX, mx = (X * w[:, None]).sum(0), (x * w[:, None]).sum(0)
    A = ((X - mX) * w[:, None]).T @ (X - mX) + np.eye(3) * 1e-9
    M = np.linalg.solve(A, ((X - mX) * w[:, None]).T @ (x - mx)).T          # 2x3
    r1, r2 = M
    s = (np.linalg.norm(r1) + np.linalg.norm(r2)) / 2
    U, _, Vt = np.linalg.svd(np.stack([r1, r2, np.cross(r1, r2) / max(s, 1e-9)]) / max(s, 1e-9))
    R = U @ np.diag([1, 1, np.sign(np.linalg.det(U @ Vt))]) @ Vt
    return R, s, mx - s * (R @ mX)[:2]


def _log(R):
    c = np.clip((np.trace(R) - 1) / 2, -1, 1)
    a = math.acos(c)
    v = np.array([R[2, 1] - R[1, 2], R[0, 2] - R[2, 0], R[1, 0] - R[0, 1]])
    return v / 2 if a < 1e-4 else v * a / (2 * math.sin(a) + 1e-9)


def fit(*args, **kw):
    """ComfyUI runs nodes without gradients; the fitting needs them."""
    with torch.inference_mode(False), torch.enable_grad():
        return _fit(*args, **kw)


def _fit(head, index, P, S, seen, size, smooth=1.0, step=None, fps=24.0):
    """Points of every frame -> identity, expression, rotations, translation, focal. step(fraction) reports progress."""
    dev = head.device
    W, H = size
    T = len(P)
    smooth = smooth * min(2.0, max(.3, fps / 24))               # with fewer frames per second more happens between two frames
    sub = head.subset(index)
    ok = np.flatnonzero(seen)
    x = np.stack([P[..., 0] - W / 2, H / 2 - P[..., 1]], -1).astype(np.float64)          # y up, centre = 0
    weight = 1 / np.maximum(S, np.ptp(P, 1).max(-1, keepdims=True) * .002) ** 2
    weight[~seen] = 0
    focal0 = 1.25 * max(W, H)
    X0 = sub["template"].cpu().double().numpy()
    J = head.joints0.cpu().double().numpy()
    rot, tr = np.zeros((T, 3)), np.zeros((T, 3))
    for t in ok:
        R, s, o = _start_pose(X0, x[t], weight[t])
        rot[t] = _log(R)
        z = focal0 / s
        # the head turns around its own joint: v = R (X - J) + J + tr
        c = np.array([o[0] / s, o[1] / s, -z]) + R @ J[HEAD] - J[HEAD]
        tr[t] = c - np.array([0, 0, (R @ (X0.mean(0) - J[HEAD]) + J[HEAD])[2]])
    if len(ok) < T:                                                                       # frames without a face: between the neighbours
        for k in range(3):
            rot[:, k] = np.interp(np.arange(T), ok, rot[ok, k])
            tr[:, k] = np.interp(np.arange(T), ok, tr[ok, k])
    t_ = lambda a: torch.tensor(np.asarray(a), dtype=torch.float32, device=dev)
    target, wt = t_(x), t_(weight)
    n_seen = (wt > 0).any(1).sum().clamp(min=1)

    def project(identity, e, r, eyes, move, logf, sel):
        base = sub["template"] + (identity @ sub["identity"]).view(-1, 3)
        joints = head.joints0 + (identity @ head.joint_basis).view(-1, 3)
        n = len(e)
        R = torch.eye(3, device=dev).expand(n, 4, 3, 3).clone()
        R[:, HEAD] = axis_angle(r)
        g = axis_angle(torch.cat([eyes, torch.zeros(n, 1, device=dev)], 1))
        R[:, EYE_L] = R[:, EYE_R] = g
        v = head.pose(base, joints, e, R, move, sub)
        return v, focal0 * logf.exp() * v[..., :2] / (-v[..., 2:]).clamp(min=.05)

    def data(p, sel):
        d = (p - target[sel])
        q = (d * d).sum(-1) * wt[sel]
        q = 9 * (1 + q / 9).log()                                                         # a few wrong points must not win
        return q.sum(1) / EFFECTIVE

    # --- 1. who is it: up to 10 frames with different poses, together
    pick = ok if len(ok) <= 10 else ok[np.unique(np.linspace(0, len(ok) - 1, 10).round().astype(int))]
    sel = torch.as_tensor(pick, device=dev)
    ident = torch.zeros(head.n_identity, device=dev, requires_grad=True)
    logf = torch.zeros((), device=dev, requires_grad=True)
    e = torch.zeros(len(pick), head.n_expression, device=dev, requires_grad=True)
    r, m = t_(rot[pick]).requires_grad_(), t_(tr[pick]).requires_grad_()
    g = torch.zeros(len(pick), 2, device=dev, requires_grad=True)

    def optimise(groups, loss, n, a, b):
        opt = torch.optim.Adam([{"params": [p], "lr": lr} for p, lr in groups], betas=(.9, .98))
        rates = [q["lr"] for q in opt.param_groups]
        for i in range(n):
            u = i / n
            k = min(1, (i + 1) / 10) * (.02 + .98 * .5 * (1 + math.cos(math.pi * u)))
            for q, lr in zip(opt.param_groups, rates):
                q["lr"] = lr * k
            opt.zero_grad(set_to_none=True)
            loss(i).backward()
            opt.step()
            if step and i % 10 == 0:
                step(a + (b - a) * u)

    if True:
        optimise([(r, .02), (m, .01)], lambda i: data(project(ident, e, r, g, m, logf, sel)[1], sel).sum(), 60, 0, .05)
        few = max(1.0, 4.0 / len(pick))
        optimise([(ident, .06), (e, .06), (r, .012), (g, .02), (m, .006), (logf, .01)],
                 lambda i: data(project(ident, e, r, g, m, logf, sel)[1], sel).sum() + (ident ** 2).sum() + (e ** 2).sum() + 8 * (g ** 2).sum() + 40 * few * logf ** 2, 320, .05, .45)
        ident, logf = ident.detach(), logf.detach()
        if T == 1:
            E, Rv, G, M = e.detach(), r.detach(), g.detach(), m.detach()
        else:
            # --- 2. what does the face do: all frames, one person
            z = float(torch.exp(logf))
            near = np.abs(np.arange(T)[:, None] - pick[None]).argmin(1)
            E = e.detach()[torch.as_tensor(near, device=dev)].clone().requires_grad_()
            tr[:, 2] = tr[:, 2] + np.median(m.detach().cpu().numpy()[:, 2] - tr[pick, 2])
            Rv, M = t_(rot).requires_grad_(), t_(tr).requires_grad_()
            G = torch.zeros(T, 2, device=dev, requires_grad=True)
            everything = torch.arange(T, device=dev)
            optimise([(Rv, .02), (M, .01)], lambda i: data(project(ident, E, Rv, G, M, logf, everything)[1], everything).sum() + 2e4 * ((M[1:, 2] - M[:-1, 2]) ** 2).sum(), 60, .45, .52)

            def loss(i):
                v, p = project(ident, E, Rv, G, M, logf, everything)
                acc = (v[2:] - 2 * v[1:-1] + v[:-2]) if T > 2 else v[:0]
                jump = E[1:] - E[:-1]
                return (data(p, everything).sum() + (E ** 2).sum() + 8 * (G ** 2).sum() + .5 * smooth * (6e3 * (acc ** 2).sum() / 10 + 3 * (jump ** 2).sum()
                        + 400 * ((Rv[1:] - Rv[:-1]) ** 2).sum() + 60 * ((G[1:] - G[:-1]) ** 2).sum() + 4e4 * ((M[1:, 2] - M[:-1, 2]) ** 2).sum()))
            optimise([(E, .06), (Rv, .012), (G, .02), (M, .006)], loss, 300, .52, 1.0)
            E, Rv, G, M = E.detach(), Rv.detach(), G.detach(), M.detach()
        with torch.no_grad():
            err = (project(ident, E, Rv, G, M, logf, None)[1] - target).norm(dim=-1)
            err = float((err * (wt > 0)).sum() / (wt > 0).sum())
    n = len(E)
    R = np.tile(np.eye(3, dtype=np.float32), (n, 4, 1, 1))
    R[:, HEAD] = axis_angle(Rv).cpu().numpy()
    eye = axis_angle(torch.cat([G, torch.zeros(n, 1, device=dev)], 1)).cpu().numpy()
    R[:, EYE_L] = R[:, EYE_R] = eye
    return Motion(ident.cpu().numpy(), E.cpu().numpy(), R, translation=M.cpu().numpy(), focal=float(focal0 * torch.exp(logf)) / H, size=(W, H), extra={"error_px": err, "seen": int(len(ok))})


EFFECTIVE = 2.0            # neighbouring points make the same mistakes, so 729 points count as about 360

_done: OrderedDict = OrderedDict()


def _pictures(frames, side=448):
    """Small copies of the source, so the canvas can show the original next to the edit."""
    import io
    from PIL import Image
    out = []
    for f in frames:
        im = Image.fromarray((f[..., :3].float().clamp(0, 1) * 255).byte().cpu().numpy())
        im.thumbnail((side, side))
        b = io.BytesIO()
        im.save(b, "JPEG", quality=82)
        out.append(b.getvalue())
    return out


def capture(head, frames, fps, quality="Fast", smooth=1.0, report=None):
    """frames = ComfyUI images (T, H, W, 3), 0-1. The last few results are kept, so changing a pose does not capture again."""
    T, H, W = frames.shape[:3]
    import hashlib
    small = (frames[:, ::max(1, H // 48), ::max(1, W // 48), :3].float().cpu().numpy() * 255).astype(np.uint8)
    key = hashlib.sha1(small.tobytes() + repr((frames.shape, quality, round(float(smooth), 3), head.version, round(float(fps), 3))).encode()).hexdigest()[:16]
    if key in _done:
        _done.move_to_end(key)
        return _done[key], key
    net = landmarks_model(quality)
    if net.index.max() >= head.n_vertices:
        raise RuntimeError("The landmark model belongs to another version of the head model.")
    count = [0]

    def one():
        count[0] += 1
        if report:
            report(.6 * count[0] / T)
    P, S, seen = track(net, frames, one)
    if not seen.any():
        raise RuntimeError("No face found. Use a picture or video where one face is clearly visible and not too small.")
    m = fit(head, net.index, P, S, seen, (W, H), smooth, (lambda f: report(.6 + .4 * f)) if report else None, fps=fps)
    m.extra["pictures"] = _pictures(frames)
    m.fps = float(fps)
    _done[key] = m
    while len(_done) > 6:
        _done.popitem(last=False)
    return m, key


def finished(key):
    return _done.get(key)

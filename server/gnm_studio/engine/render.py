"""Draws the head with plain PyTorch (graphics card if there is one, processor if not).

One pass gives the picture and every map: mask, depth, normals and face parts.
"""
from __future__ import annotations

import torch
import torch.nn.functional as F

STYLES = {                      # base colour (linear light), how much the brows / lips are tinted
    "Grey": (0.50, 0.50, 0.50),
    "Clay": (0.62, 0.42, 0.31),
    "Blue": (0.0423, 0.3325, 0.8469),
    "White": (0.80, 0.80, 0.79),
}
BACKGROUNDS = {"Dark": (0.10, 0.10, 0.11), "Black": (0, 0, 0), "Grey": (0.5, 0.5, 0.5), "White": (1, 1, 1), "Green": (0, 0.8, 0.2)}

# face part -> flat colour (0-255) in the "parts" map. Later rows win. "picture left" = x < 0.
PARTS = [
    ("Skin", "skin", None, (120, 120, 130)),
    ("Forehead", "forehead_region", None, (150, 110, 200)),
    ("Cheek, picture left", "right_cheek_region", None, (230, 150, 90)),
    ("Cheek, picture right", "left_cheek_region", None, (250, 190, 120)),
    ("Nose", "nose_region", None, (240, 220, 70)),
    ("Chin", "chin_region", None, (90, 160, 230)),
    ("Ears", "ears", None, (60, 120, 120)),
    ("Brow, picture left", "right_brow_region", None, (60, 200, 90)),
    ("Brow, picture right", "left_brow_region", None, (140, 230, 80)),
    ("Upper lip", "upper_lip", None, (230, 40, 60)),
    ("Lower lip", "lower_lip", None, (250, 90, 140)),
    ("Mouth inside", "mouth_sock", None, (70, 10, 20)),
    ("Tongue", "tongue", None, (190, 60, 190)),
    ("Gums", "gums", None, (160, 60, 70)),
    ("Teeth", "teeth", None, (255, 255, 255)),
    ("Eyes", "scleras", None, (190, 230, 255)),
    ("Iris", "irises", None, (30, 90, 255)),
    ("Pupil", "pupils", None, (0, 0, 60)),
]


class Renderer:
    def __init__(self, head):
        self.head, dev = head, head.device
        n, g = head.n_vertices, head.groups
        tri = head.triangles_np
        # look: material multiplier per vertex
        tint = torch.ones(n, 3)
        def paint(group, rgb):
            if group in g:
                tint[torch.from_numpy(g[group])] = torch.tensor(rgb, dtype=torch.float32)
        self.absolute = torch.zeros(n, 1)
        # thin eyebrows along the brow points, so brow moves are easy to see
        v0 = head.template.cpu()
        p = (v0[head.p68_index.cpu()] * head.p68_weight.cpu()[..., None]).sum(1)
        d = torch.full((n,), 1.0)
        for a in (17, 18, 19, 20, 22, 23, 24, 25):
            ab = p[a + 1] - p[a]
            u = (((v0 - p[a]) @ ab) / (ab @ ab)).clamp(0, 1)
            d = torch.minimum(d, (v0 - p[a] - u[:, None] * ab).norm(dim=1))
        skin = torch.from_numpy(g["skin_exterior"]) if "skin_exterior" in g else torch.ones(n, dtype=torch.bool)
        tint *= torch.where(skin, 1 - .62 * torch.exp(-(d / .0042) ** 4), torch.ones(n))[:, None]
        for name in ("upper_lip", "lower_lip"):
            paint(name, (.80, .66, .66))
        for name, rgb in (("mouth_sock", (.045, .02, .02)), ("tongue", (.32, .13, .13)), ("gums", (.30, .12, .12)), ("teeth", (.78, .77, .73)),
                          ("scleras", (.80, .80, .80)), ("irises", (.07, .10, .14)), ("pupils", (.004, .004, .004))):
            if name in g:
                paint(name, rgb)
                self.absolute[torch.from_numpy(g[name])] = 1
        self.tint, self.absolute = tint.to(dev), self.absolute.to(dev)
        part = torch.zeros(len(tri), dtype=torch.uint8)
        for i, (_, group, _, _) in enumerate(PARTS, 1):
            if group in g:
                part[torch.from_numpy(g[group][tri].all(1))] = i
        part[part == 0] = 1
        self.part = part.to(dev)
        self.part_colour = torch.tensor([(0, 0, 0)] + [p[3] for p in PARTS], dtype=torch.float32, device=dev) / 255
        self.light = F.normalize(torch.tensor([[-.45, .55, .75], [.75, .10, .55]], device=dev), dim=-1)
        # the open neck edge fades out instead of ending in a hard line
        y = head.template[:, 1]
        self.fade = ((y - y.min() - .004) / .030).clamp(0, 1)[:, None]

    def normals(self, v):
        t = self.head.triangles
        a, b, c = v[t[:, 0]], v[t[:, 1]], v[t[:, 2]]
        f = torch.cross(b - a, c - a, dim=-1)
        n = torch.zeros_like(v)
        for k in range(3):
            n.index_add_(0, t[:, k], f)
        return F.normalize(n, dim=-1)

    def _fragments(self, xy, iz, W, H, budget=6_000_000):
        """Every (pixel, triangle) pair that is covered, with its position inside the triangle."""
        t = self.head.triangles
        p = xy[t]                                                   # (F, 3, 2)
        lo = p.amin(1).sub(.5).ceil().long()
        hi = p.amax(1).sub(.5).floor().long()
        x0, y0 = lo[:, 0].clamp(min=0), lo[:, 1].clamp(min=0)
        w, h = hi[:, 0].clamp(max=W - 1) - x0 + 1, hi[:, 1].clamp(max=H - 1) - y0 + 1
        area = (p[:, 1, 0] - p[:, 0, 0]) * (p[:, 2, 1] - p[:, 0, 1]) - (p[:, 1, 1] - p[:, 0, 1]) * (p[:, 2, 0] - p[:, 0, 0])
        # picture y goes down, so triangles that face the viewer have a negative area
        ok = (w > 0) & (h > 0) & (area < -1e-9) & (iz[t] > 0).all(1)
        ids = ok.nonzero()[:, 0]
        if not len(ids):
            return None
        count = (w * h)[ids]
        group = (count.cumsum(0) - 1) // budget
        out = []
        for s in range(int(group[-1]) + 1):
            f = ids[group == s]
            if not len(f):
                continue
            c = count[group == s]
            tri = torch.repeat_interleave(f, c)
            start = torch.repeat_interleave(c.cumsum(0) - c, c)
            k = torch.arange(len(tri), device=xy.device) - start
            px, py = x0[tri] + k % w[tri], y0[tri] + k // w[tri]
            cx, cy = px + .5, py + .5
            q = p[tri]
            d1x, d1y = q[:, 1, 0] - cx, q[:, 1, 1] - cy
            d2x, d2y = q[:, 2, 0] - cx, q[:, 2, 1] - cy
            d0x, d0y = q[:, 0, 0] - cx, q[:, 0, 1] - cy
            A = area[tri]
            b0 = (d1x * d2y - d1y * d2x) / A
            b1 = (d2x * d0y - d2y * d0x) / A
            b2 = 1 - b0 - b1
            m = (b0 >= 0) & (b1 >= 0) & (b2 >= 0)
            out.append((py[m] * W + px[m], tri[m], torch.stack([b0[m], b1[m], b2[m]], 1)))
        return [torch.cat(x) for x in zip(*out)]

    @torch.no_grad()
    def frame(self, v, focal, centre, W, H, style="Blue", ss=2, fade=True):
        """v = vertices in camera space (viewer at 0,0,0 looking to -z). focal / centre in pixels of the final picture."""
        dev = v.device
        Ws, Hs = W * ss, H * ss
        z = -v[:, 2]
        iz = torch.where(z > 1e-3, 1 / z, torch.zeros_like(z))
        xy = torch.stack([centre[0] + focal * v[:, 0] * iz, centre[1] - focal * v[:, 1] * iz], 1) * ss
        n = self.normals(v)
        rgb = torch.zeros(Ws * Hs, 3, device=dev)
        alpha = torch.zeros(Ws * Hs, 1, device=dev)
        depth = torch.zeros(Ws * Hs, 1, device=dev)
        norm = torch.zeros(Ws * Hs, 3, device=dev)
        part = torch.zeros(Ws * Hs, dtype=torch.uint8, device=dev)
        fr = self._fragments(xy, iz, Ws, Hs)
        if fr is not None:
            pix, tri, b = fr
            t = self.head.triangles[tri]
            fi = (iz[t] * b).sum(1)                                 # 1 / distance is linear on the screen
            best = torch.zeros(Ws * Hs, device=dev).scatter_reduce_(0, pix, fi, "amax")
            win = fi >= best[pix]
            pix, tri, b, t, fi = pix[win], tri[win], b[win], t[win], fi[win]
            w = (b * iz[t] / fi[:, None])[..., None]                # perspective-correct weights
            N = F.normalize((n[t] * w).sum(1), dim=-1)
            P = (v[t] * w).sum(1)
            V = F.normalize(-P, dim=-1)
            N = torch.where((N * V).sum(-1, keepdim=True) < 0, -N, N)
            base = torch.tensor(STYLES.get(style, STYLES["Grey"]), device=dev)
            tint, ab = (self.tint[t] * w).sum(1), (self.absolute[t] * w).sum(1)
            col = tint * (base * (1 - ab) + ab)
            key = ((N * self.light[0]).sum(-1) * .85 + .15).clamp(min=0)
            fill = (N * self.light[1]).sum(-1).clamp(min=0)
            sky = .5 + .5 * N[:, 1]
            rim = (1 - (N * V).sum(-1).clamp(0, 1)) ** 4
            half = F.normalize(self.light[0] + V, dim=-1)
            spec = (N * half).sum(-1).clamp(min=0) ** 48
            c = col * (.78 * key + .16 * fill + .14 * sky + .05)[:, None] + (.05 * spec + .06 * rim)[:, None]
            rgb[pix], depth[pix], norm[pix], part[pix] = c, (1 / fi)[:, None], N, self.part[tri]
            alpha[pix] = (self.fade[t] * w).sum(1) if fade else 1.0
        g = lambda a: a.view(Hs, Ws, -1).permute(2, 0, 1)[None]
        hit = (depth > 0).float()
        small = lambda a: F.avg_pool2d(g(a), ss)[0].permute(1, 2, 0) if ss > 1 else g(a)[0].permute(1, 2, 0)
        cover = small(hit).clamp(min=1e-6)
        a = small(alpha)
        colour = (small(rgb * alpha) / a.clamp(min=1e-6)).clamp(0, 1) ** (1 / 2.2)
        nrm = small(norm) / cover
        return {"rgb": colour * (a > 0), "alpha": a.clamp(0, 1), "z": small(depth) / cover * (cover > .3), "normal": F.normalize(nrm, dim=-1) * (cover > .3),
                "part": part.view(Hs, Ws)[ss // 2::ss, ss // 2::ss][:H, :W]}


def over(rgb, alpha, background):
    return rgb * alpha + background * (1 - alpha)


def depth_map(z, near, far):
    """White = near, black = far and background."""
    return torch.where(z > 0, .12 + .88 * ((far - z) / max(far - near, 1e-6)).clamp(0, 1), torch.zeros_like(z)).expand(-1, -1, 3)


def normal_map(n):
    """The usual blue / purple normal map; the background is flat (128, 128, 255)."""
    flat = torch.tensor([0., 0., 1.], device=n.device)
    return torch.where((n.abs().sum(-1, keepdim=True) > 0), n, flat) * .5 + .5


LINES = [(0, 16, 0), (17, 21, 0), (22, 26, 0), (27, 30, 0), (31, 35, 0), (36, 41, 1), (42, 47, 1), (48, 59, 1), (60, 67, 1)]


def landmark_map(p, W, H):
    """68 face points as white dots and lines on black. p = (68, 2) pixels."""
    dev = p.device
    segs = []
    for a, b, closed in LINES:
        i = list(range(a, b + 1))
        segs += list(zip(i[:-1], i[1:])) + ([(b, a)] if closed else [])
    s = torch.tensor(segs, device=dev)
    r = max(1.0, min(W, H) / 420)
    yy, xx = torch.meshgrid(torch.arange(H, device=dev) + .5, torch.arange(W, device=dev) + .5, indexing="ij")
    q = torch.stack([xx, yy], -1)
    out = torch.zeros(H, W, device=dev)
    for a, b in s.tolist():
        A, B = p[a], p[b]
        lo, hi = torch.minimum(A, B) - 3 * r - 1, torch.maximum(A, B) + 3 * r + 1
        x0, y0, x1, y1 = max(0, int(lo[0])), max(0, int(lo[1])), min(W, int(hi[0]) + 1), min(H, int(hi[1]) + 1)
        if x1 <= x0 or y1 <= y0:
            continue
        g = q[y0:y1, x0:x1]
        d = B - A
        u = (((g - A) @ d) / (d @ d).clamp(min=1e-6)).clamp(0, 1)
        line = (r * .8 + .5 - (g - (A + u[..., None] * d)).norm(dim=-1)).clamp(0, 1) * .55
        dots = (r * 1.9 + .5 - torch.minimum((g - A).norm(dim=-1), (g - B).norm(dim=-1))).clamp(0, 1)
        out[y0:y1, x0:x1] = torch.maximum(out[y0:y1, x0:x1], torch.maximum(line, dots))
    return out[..., None].expand(-1, -1, 3)

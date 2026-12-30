#!/usr/bin/env python3
"""FLICKLONG GNM 3D Expression worker.

Clean-room Python driver around Google's Apache-2.0 GNM Head model (pure NumPy
backend, vendored under server/gnm_sdk) and a self-contained NumPy/PIL software
studio renderer. Runs as a detached per-job subprocess invoked by Blood.
Usage: python3 server/gnm_worker.py <job_dir>
"""
import json
import math
import os
import sys
import time
import urllib.request
import zlib
from pathlib import Path

ROOT_DIR = Path.cwd()
SDK_DIR = Path("server/gnm_sdk") if Path("server/gnm_sdk/gnm/shape/gnm_numpy.py").exists() else (Path(__file__).resolve().parent.parent / "server" / "gnm_sdk")
MODEL_REL = Path("v3_0") / "gnm_head.npz"
DEFAULT_MODEL_DIR = Path("data/gnm_models")
MODEL_URL = "https://huggingface.co/google/gnm-v3/resolve/main/v3_0/gnm_head.npz"
PYDEPS_DIR = DEFAULT_MODEL_DIR / "pydeps"


def ensure_deps():
    try:
        import numpy  # noqa: F401
        from PIL import Image  # noqa: F401
        from etils import epath, enp  # noqa: F401
        import absl  # noqa: F401
        import jaxtyping  # noqa: F401
        return
    except Exception:
        pass
    PYDEPS_DIR.mkdir(parents=True, exist_ok=True)
    if str(PYDEPS_DIR) not in sys.path:
        sys.path.insert(0, str(PYDEPS_DIR))
    try:
        import etils  # noqa: F401
        import absl  # noqa: F401
        import jaxtyping  # noqa: F401
        return
    except Exception:
        pass
    pip_py = Path("/tmp/flk_gnm_get_pip.py")
    if not pip_py.exists():
        urllib.request.urlretrieve("https://bootstrap.pypa.io/get-pip.py", str(pip_py))
    import subprocess
    env = dict(os.environ)
    env["PYTHONPATH"] = str(PYDEPS_DIR)
    subprocess.run([sys.executable, str(pip_py), "--target", str(PYDEPS_DIR), "--no-warn-script-location", "--quiet"], check=True, env=env)
    subprocess.run([sys.executable, "-m", "pip", "install", "--quiet", "--target", str(PYDEPS_DIR), "--no-warn-script-location", "etils", "immutabledict", "absl-py", "jaxtyping"], check=True, env=env)


ensure_deps()
sys.path.insert(0, str(SDK_DIR))

import numpy as np  # noqa: E402
from PIL import Image, ImageDraw, ImageFont, ImageFilter  # noqa: E402
from gnm.shape import gnm_numpy, gnm_data_loader, semantic_sampler  # noqa: E402

EXP_ENUM = {e.name.lower(): e for e in semantic_sampler.Expression}
GENDER_MAP = {
    "female": semantic_sampler.Gender.FEMALE,
    "male": semantic_sampler.Gender.MALE,
}
ETHNICITY_MAP = {
    "middle_eastern": semantic_sampler.Ethnicity.MIDDLE_EASTERN,
    "asian": semantic_sampler.Ethnicity.ASIAN,
    "white": semantic_sampler.Ethnicity.WHITE,
    "black": semantic_sampler.Ethnicity.BLACK,
}

SKIN_TONES = {
    "porcelain": "#e8c7b2",
    "light": "#dfb498",
    "medium": "#c8916d",
    "tan": "#a97452",
    "deep": "#734c36",
}

IRIS_TONES = {
    "brown": "#5a3a1e",
    "hazel": "#6e5b2f",
    "blue": "#3c637f",
    "green": "#46614a",
    "dark": "#2d2119",
}

ANGLES = {
    "front": (0.0, 0.0),
    "three_quarter_left": (-0.52, 0.0),
    "three_quarter_right": (0.52, 0.0),
    "profile_left": (-1.32, 0.0),
    "profile_right": (1.32, 0.0),
    "tilt_down": (0.0, 0.24),
    "tilt_up": (0.0, -0.22),
}


def hex_to_linear(hex_s):
    h = hex_s.lstrip("#")
    rgb = [int(h[i:i + 2], 16) / 255.0 for i in (0, 2, 4)]
    return np.array([c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in rgb], dtype=np.float64)


def linear_to_srgb(x):
    x = np.clip(x, 0.0, 1.0)
    return np.where(x <= 0.0031308, x * 12.92, 1.055 * np.power(x, 1.0 / 2.4) - 0.055)


def write_status(job_dir: Path, st: dict):
    st["updated_at"] = time.time()
    tmp = job_dir / "status.json.tmp"
    tmp.write_text(json.dumps(st), encoding="utf-8")
    os.replace(tmp, job_dir / "status.json")


def load_font(size):
    for p in [
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
    ]:
        if Path(p).exists():
            try:
                return ImageFont.truetype(p, size)
            except Exception:
                pass
    return ImageFont.load_default()


def load_font_reg(size):
    for p in [
        "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
    ]:
        if Path(p).exists():
            try:
                return ImageFont.truetype(p, size)
            except Exception:
                pass
    return ImageFont.load_default()


_PROTO_CACHE = {}


def expression_prototype(code: str, expr_sampler) -> np.ndarray:
    code = code.lower()
    if code == "neutral":
        return np.zeros(383, dtype=np.float64)
    if code not in _PROTO_CACHE:
        if code not in EXP_ENUM:
            raise ValueError(f"Unknown GNM expression code: {code}")
        rng = np.random.default_rng(zlib.crc32(code.encode("utf-8")) & 0x7fffffff)
        samples = expr_sampler.sample_expression(EXP_ENUM[code], num_samples=8, rng=rng)
        _PROTO_CACHE[code] = np.asarray(samples, dtype=np.float64).mean(axis=0)
    return _PROTO_CACHE[code]


def build_expression_vector(item, expr_sampler):
    code = (item.get("code") or "neutral").lower()
    intensity = float(item.get("intensity", 1.15) or 1.15)
    if code == "custom":
        blend = item.get("blend") or {}
        if not blend and item.get("blend_json"):
            try:
                blend = json.loads(item.get("blend_json") or "{}")
            except Exception:
                blend = {}
        total = 0.0
        acc = np.zeros(383, dtype=np.float64)
        for k, w in blend.items():
            wv = float(w)
            if wv > 0:
                acc = acc + expression_prototype(str(k), expr_sampler) * wv
                total += wv
        if total <= 0:
            raise ValueError(f"Custom blend for '{item.get('label')}' has no valid expression weights")
        base = acc / total
    else:
        base = expression_prototype(code, expr_sampler)
    return base * intensity


def compute_lighting_normals(V_cam, N_cam, albedo_lin, spec_strength=0.10, shininess=28.0, wrap=0.35):
    key_dir = np.array([-0.52, 0.62, 0.58])
    key_dir /= np.linalg.norm(key_dir)
    fill_dir = np.array([0.78, 0.14, 0.62])
    fill_dir /= np.linalg.norm(fill_dir)
    rim_dir = np.array([0.15, 0.85, -0.52])
    rim_dir /= np.linalg.norm(rim_dir)

    key_col = np.array([1.06, 1.0, 0.92]) * 0.95
    fill_col = np.array([0.86, 0.92, 1.06]) * 0.38
    rim_col = np.array([1.0, 0.95, 0.88]) * 0.42

    def wrap_dot(L, w):
        ndl = (N_cam @ L)
        return np.clip((ndl + w) / (1.0 + w), 0.0, 1.0)

    diff = (wrap_dot(key_dir, wrap)[:, None] * key_col
            + (N_cam @ fill_dir).clip(0, 1)[:, None] * fill_col
            + np.clip(N_cam @ rim_dir, 0, 1)[:, None] * rim_col * 0.65)
    hemi_t = (N_cam[:, 1] * 0.5 + 0.5)[:, None]
    amb = (1.0 - hemi_t) * np.array([0.25, 0.23, 0.22]) + hemi_t * np.array([0.38, 0.40, 0.45])
    irr = diff + amb

    view_dir = -V_cam
    view_dir /= np.linalg.norm(view_dir, axis=1, keepdims=True).clip(1e-8)
    H = key_dir[None, :] + view_dir
    H /= np.linalg.norm(H, axis=1, keepdims=True).clip(1e-8)
    ndh = np.clip((N_cam * H).sum(axis=1), 0.0, 1.0)
    spec = (ndh ** shininess)[:, None] * spec_strength * np.array([1.0, 0.97, 0.92])

    col = albedo_lin * irr + spec
    return col


def render_tile(vertices, normals, tris, tiles, tri_uv, cam_pos, target, up, size, albedo_v, skin_lin, iris_hex):
    # Camera basis: fwd = normalize(target - cam_pos), right = normalize(cross(fwd, up)), cam_up = cross(right, fwd)
    fwd = target - cam_pos
    fwd = fwd / np.linalg.norm(fwd)
    right = np.cross(fwd, up)
    right = right / np.linalg.norm(right)
    cup = np.cross(right, fwd)
    R_cam = np.stack([right, cup, -fwd], axis=1)  # world -> cam: P_cam = R_cam.T @ P

    P_cam = (vertices - cam_pos) @ R_cam
    N_cam = normals @ R_cam

    focal = (size * 0.5) / math.tan(math.radians(13.5))  # 27 deg vertical FOV portrait lens
    depth = -P_cam[:, 2]
    sx = size * 0.5 + focal * (P_cam[:, 0] / depth)
    sy = size * 0.5 - focal * (P_cam[:, 1] / depth)
    inv_z = np.where(depth > 1e-4, 1.0 / depth, 0.0)

    # Vertex colors in linear RGB (interpolated Gouraud-style; eyes shaded per-pixel with UV)
    vc = compute_lighting_normals(P_cam, N_cam, albedo_v)

    bg_top = hex_to_linear("#efece7")
    bg_bot = hex_to_linear("#dad5cc")
    t_grad = np.linspace(0, 1, size)[:, None, None]
    canvas = np.broadcast_to(bg_top * (1 - t_grad) + bg_bot * t_grad, (size, size, 3)).copy()
    zbuf = np.zeros((size, size), dtype=np.float64)

    iris_lin = hex_to_linear(iris_hex)
    pupil_lin = hex_to_linear("#17110d")
    sclera_lin = hex_to_linear("#ece9e4")
    # Per-pixel lighting scalar for eye triangles (mean brightness of diffuse shading at vertices)
    light_lum = np.clip(vc @ np.array([0.3, 0.59, 0.11]) / (albedo_v @ np.array([0.3, 0.59, 0.11]) + 1e-4), 0.25, 1.35)

    # 3D backface cull using world-space face normals toward the camera (immune to UV/mirror winding)
    p0w, p1w, p2w = vertices[tris[:, 0]], vertices[tris[:, 1]], vertices[tris[:, 2]]
    fn_w = np.cross(p1w - p0w, p2w - p0w)
    cent_w = (p0w + p1w + p2w) / 3.0
    face_vis = (fn_w * (cam_pos[None, :] - cent_w)).sum(axis=1) > 0
    vis_tris = np.nonzero(face_vis & (tiles != 1003) & (tiles != 1005))[0]

    for ti in vis_tris:
        ti = int(ti)
        tile = int(tiles[ti])
        i0, i1, i2 = int(tris[ti, 0]), int(tris[ti, 1]), int(tris[ti, 2])
        x0, x1, x2 = sx[i0], sx[i1], sx[i2]
        y0, y1, y2 = sy[i0], sy[i1], sy[i2]
        area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0)
        if abs(area) < 1e-8:
            continue
        xmin = max(0, int(math.floor(min(x0, x1, x2))))
        xmax = min(size - 1, int(math.ceil(max(x0, x1, x2))))
        ymin = max(0, int(math.floor(min(y0, y1, y2))))
        ymax = min(size - 1, int(math.ceil(max(y0, y1, y2))))
        if xmin > xmax or ymin > ymax:
            continue
        inv_area = 1.0 / area
        px, py = np.meshgrid(np.arange(xmin, xmax + 1) + 0.5, np.arange(ymin, ymax + 1) + 0.5)
        w0 = ((x1 - px) * (y2 - py) - (x2 - px) * (y1 - py)) * inv_area
        w1 = ((x2 - px) * (y0 - py) - (x0 - px) * (y2 - py)) * inv_area
        w2 = 1.0 - w0 - w1
        inside = (w0 >= -1e-5) & (w1 >= -1e-5) & (w2 >= -1e-5)
        if not inside.any():
            continue
        iz0, iz1, iz2 = inv_z[i0], inv_z[i1], inv_z[i2]
        iz = w0 * iz0 + w1 * iz1 + w2 * iz2
        sub_z = zbuf[ymin:ymax + 1, xmin:xmax + 1]
        closer = inside & (iz > sub_z)
        if not closer.any():
            continue
        denom = np.where(closer, iz, 1.0)
        pw0 = (w0 * iz0 / denom)[closer]
        pw1 = (w1 * iz1 / denom)[closer]
        pw2 = 1.0 - pw0 - pw1
        sub_c = canvas[ymin:ymax + 1, xmin:xmax + 1]

        if tile in (1002, 1004):
            uv = tri_uv[ti]
            u_off = float(tile - 1001)
            lv0, lv1, lv2 = uv[0, 1], uv[1, 1], uv[2, 1]
            lu0, lu1, lu2 = uv[0, 0] - u_off, uv[1, 0] - u_off, uv[2, 0] - u_off
            uu = pw0 * lu0 + pw1 * lu1 + pw2 * lu2
            vv = pw0 * lv0 + pw1 * lv1 + pw2 * lv2
            r = np.sqrt((uu - 0.5) ** 2 + (vv - 0.5) ** 2)
            eye_c = np.empty((uu.shape[0], 3), dtype=np.float64)
            iris_mask = (r >= 0.125) & (r < 0.275)
            pupil_mask = r < 0.125
            scl_mask = r >= 0.275
            # Iris radial shading ring
            iris_ring = 0.85 + 0.3 * np.clip((r - 0.125) / 0.15, 0, 1)
            eye_c[iris_mask] = iris_lin[None, :] * iris_ring[iris_mask][:, None]
            eye_c[pupil_mask] = pupil_lin[None, :]
            eye_c[scl_mask] = sclera_lin[None, :]
            # Catchlight dot
            gl = ((uu - 0.43) ** 2 + (vv - 0.56) ** 2) < (0.055 ** 2)
            eye_c[gl] = np.array([0.98, 0.98, 0.98])
            ll = pw0 * light_lum[i0] + pw1 * light_lum[i1] + pw2 * light_lum[i2]
            eye_c = eye_c * ll[:, None]
            sub_c[closer] = eye_c
        else:
            c0, c1, c2 = vc[i0], vc[i1], vc[i2]
            col = pw0[:, None] * c0 + pw1[:, None] * c1 + pw2[:, None] * c2
            sub_c[closer] = col
        sub_z[closer] = iz[closer]

    srgb = linear_to_srgb(canvas)
    im = Image.fromarray(np.clip(srgb * 255.0 + 0.5, 0, 255).astype(np.uint8))
    return im.filter(ImageFilter.GaussianBlur(radius=0.35))


def write_obj(path: Path, vertices, triangles):
    with open(path, "w", encoding="utf-8") as f:
        f.write("# Google GNM Head mesh exported by FLICKLONG Studio (Apache-2.0, Google GNM)\n")
        for v in vertices:
            f.write(f"v {v[0]:.6f} {v[1]:.6f} {v[2]:.6f}\n")
        for t in triangles:
            f.write(f"f {t[0] + 1} {t[1] + 1} {t[2] + 1}\n")


def compose_sheet(tile_paths, labels, title_text, cols, out_path):
    if not tile_paths:
        return
    tw, th = 400, 400
    label_h = 42
    head_h = 88
    rows = (len(tile_paths) + cols - 1) // cols
    pad = 18
    W = pad + cols * (tw + pad)
    H = head_h + rows * (th + label_h + pad) + 14
    sheet = Image.new("RGB", (W, H), (247, 246, 242))
    d = ImageDraw.Draw(sheet)
    f_title = load_font(24)
    f_lbl = load_font_reg(20)
    d.text((pad + 4, 12), title_text[:70], fill=(32, 31, 28), font=f_title)
    sub = f"Google GNM Head v3 (Apache-2.0)  ·  Local parametric 3D expression reference  ·  {len(tile_paths)} expressions"
    d.text((pad + 4, 48), sub, fill=(110, 106, 98), font=load_font_reg(15))
    for i, (p, lbl) in enumerate(zip(tile_paths, labels)):
        r, c = divmod(i, cols)
        x = pad + c * (tw + pad)
        y = head_h + r * (th + label_h + pad)
        im = Image.open(p).convert("RGB").resize((tw, th), Image.Resampling.LANCZOS)
        sheet.paste(im, (x, y))
        d.rectangle([x, y, x + tw, y + th + label_h - 4], outline=(224, 220, 212), width=1)
        d.text((x + 10, y + th + 8), lbl[:30], fill=(38, 36, 32), font=f_lbl)
    sheet.save(out_path, "PNG")


def main():
    if len(sys.argv) < 2:
        print("Usage: gnm_worker.py <job_dir>", file=sys.stderr)
        sys.exit(2)
    job_dir = Path(sys.argv[1])
    spec = json.loads((job_dir / "spec.json").read_text(encoding="utf-8"))
    job_id = spec.get("job_id") or job_dir.name
    media_dir = ROOT_DIR / "data" / "media" / "gnm" / job_id
    media_dir.mkdir(parents=True, exist_ok=True)
    media_base = f"/media/gnm/{job_id}"

    st = {
        "job_id": job_id,
        "state": "running",
        "stage_text": "Preparing GNM Head model…",
        "progress": 2,
        "completed_tiles": [],
        "sheet_url": "",
        "error": "",
    }
    write_status(job_dir, st)

    try:
        model_dir = Path(os.environ.get("FLICK_GNM_MODEL_DIR", str(DEFAULT_MODEL_DIR)))
        model_file = model_dir / MODEL_REL
        if not model_file.exists() or model_file.stat().st_size < 1000000:
            model_file.parent.mkdir(parents=True, exist_ok=True)
            tmp_file = model_file.with_suffix(f".part.{os.getpid()}")
            st["stage_text"] = "Downloading GNM Head 3D weights (53 MB, one-time)…"
            st["progress"] = 5
            write_status(job_dir, st)
            req = urllib.request.Request(MODEL_URL, headers={"User-Agent": "FLICKLONG-GNM/1.0"})
            with urllib.request.urlopen(req, timeout=240) as resp, open(tmp_file, "wb") as out:
                total = int(resp.headers.get("Content-Length") or 53302951)
                got = 0
                while True:
                    chunk = resp.read(256 * 1024)
                    if not chunk:
                        break
                    out.write(chunk)
                    got += len(chunk)
                    pct = min(24, 5 + int(got * 19 / max(total, 1)))
                    if pct != st["progress"]:
                        st["progress"] = pct
                        write_status(job_dir, st)
            os.replace(tmp_file, model_file)

        st["stage_text"] = "Loading GNM Head model & identity…"
        st["progress"] = 26
        write_status(job_dir, st)

        data_dict = gnm_data_loader.load_model_from_custom_file(str(model_file))
        gnm = gnm_numpy.GNM._from_model_data(data_dict)

        ident = spec.get("identity") or {}
        gender_key = (spec.get("gender") or ident.get("gender") or "female").lower()
        eth_key = (spec.get("ethnicity") or ident.get("ethnicity") or "white").lower()
        id_seed = int(spec.get("identity_seed", ident.get("seed", 1)))
        id_sampler = semantic_sampler.IdentitySampler()
        id_rng = np.random.default_rng(id_seed)
        identity_vec = id_sampler.sample_identity(
            GENDER_MAP.get(gender_key, semantic_sampler.Gender.FEMALE),
            ETHNICITY_MAP.get(eth_key, semantic_sampler.Ethnicity.WHITE),
            num_samples=1, rng=id_rng,
        )[0].astype(np.float64)

        skin_key = (spec.get("skin_tone") or "light").lower()
        skin_hex = SKIN_TONES.get(skin_key, SKIN_TONES["light"])
        skin_lin = hex_to_linear(skin_hex)
        iris_key = (spec.get("iris_tone") or "brown").lower()
        iris_hex = IRIS_TONES.get(iris_key, IRIS_TONES["brown"])

        angle_key = (spec.get("angle") or "front").lower()
        yaw, pitch = ANGLES.get(angle_key, (0.0, 0.0))
        rotations = np.zeros((gnm.num_joints, 3), dtype=np.float64)
        rotations[1, 1] = yaw
        rotations[1, 0] = pitch

        expr_sampler = semantic_sampler.ExpressionSampler(verbose=False)
        items = spec.get("items") or []
        size = int(spec.get("resolution", 512) or 512)
        size = max(320, min(768, size))

        full_tris = gnm.triangles
        tiles = gnm.triangle_udim_tiles
        tri_uv = gnm.triangle_uvs_udim

        # Base albedo per vertex by UDIM tile (teeth ivory, tongue rose, skin tone)
        teeth_lin = hex_to_linear("#e9e4da")
        tongue_lin = hex_to_linear("#c67478")
        base_albedo = np.tile(skin_lin, (int(np.max(full_tris)) + 1, 1))
        for tid, col in ((1006, teeth_lin), (1007, tongue_lin)):
            idx = np.unique(full_tris[tiles == tid])
            base_albedo[idx] = col

        cam_pos = np.array([0.0, 0.255, 0.86])
        target = np.array([0.0, 0.25, 0.055])
        up = np.array([0.0, 1.0, 0.0])

        char_name = spec.get("character_name") or "Character"
        tiles_out = []
        n_items = max(1, len(items))
        for i, item in enumerate(items):
            st["state"] = "rendering"
            st["progress"] = 28 + int(i * 68 / n_items)
            st["stage_text"] = f"Rendering {i + 1}/{n_items}: {item.get('label') or item.get('code')}"
            write_status(job_dir, st)

            expr_vec = build_expression_vector(item, expr_sampler)
            V = gnm(identity=identity_vec, expression=expr_vec, rotations=rotations)
            normals = gnm_numpy.compute_vertex_normals(V, full_tris)
            im = render_tile(V, normals, full_tris, tiles, tri_uv, cam_pos, target, up, size, base_albedo, skin_lin, iris_hex)

            key_clean = "".join(c if (c.isalnum() or c in ("_", "-")) else "_" for c in str(item.get("key") or f"expr_{i}"))[:32]
            fname = f"tile_{i:02d}_{key_clean}.png"
            p_disk = media_dir / fname
            im.save(p_disk, "PNG")
            obj_url = ""
            if spec.get("export_obj"):
                obj_name = f"tile_{i:02d}_{key_clean}.obj"
                write_obj(media_dir / obj_name, V, full_tris)
                obj_url = f"{media_base}/{obj_name}"

            tile_info = {
                "key": str(item.get("key") or f"tile_{i}"),
                "label": str(item.get("label") or item.get("code")),
                "image_url": f"{media_base}/{fname}",
                "obj_url": obj_url,
                "prompt_phrase": str(item.get("prompt_phrase") or ""),
                "code": str(item.get("code") or ""),
            }
            tiles_out.append(tile_info)
            st["completed_tiles"] = list(tiles_out)
            write_status(job_dir, st)

        sheet_name = "sheet.png"
        cols = int(spec.get("sheet_cols", 3) or 3)
        cols = max(2, min(4, cols))
        compose_sheet(
            [str(media_dir / Path(u["image_url"]).name) for u in tiles_out],
            [u["label"] for u in tiles_out],
            f"{char_name} — GNM 3D Expression Sheet ({angle_key.replace('_', ' ')})",
            cols,
            media_dir / sheet_name,
        )
        st["state"] = "done"
        st["stage_text"] = f"Rendered {len(tiles_out)} expressions"
        st["progress"] = 100
        st["completed_tiles"] = tiles_out
        st["sheet_url"] = f"{media_base}/{sheet_name}"
        write_status(job_dir, st)
    except Exception as e:
        import traceback
        st["state"] = "error"
        st["error"] = f"{type(e).__name__}: {e}"
        st["stage_text"] = "GNM render failed"
        write_status(job_dir, st)
        traceback.print_exc()
        sys.exit(1)


if __name__ == "__main__":
    main()

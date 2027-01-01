#!/usr/bin/env python3
"""Detached vision analysis + pinhole back-projection worker for Flick Bloodshot previz.

Pure Python stdlib only. Reads key.json (unlinked immediately), runs ffmpeg image prep and
color sampling, calls the vision LLM with low reasoning effort, and writes layout_ready
status + spec_candidate.json with exact back-projected 3D coordinates. Flick's Blood
/status handler finalizes the Topview 3D Stage document and starts the Bloodshot render.
"""
import base64
import json
import math
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request

POSES = {
    'stand', 'sit', 'walk', 'run', 'point', 'wave', 'crouch', 'lean', 'kneel', 'cheer',
    'look_down', 'fight', 'talk', 'arms_crossed', 'hands_hips', 'phone', 'lie',
}
BODIES = {'female', 'male', 'child', 'youth', 'neutral'}
MOTIONS = {'static', 'dolly_in', 'dolly_out', 'orbit_left', 'orbit_right', 'pan_left', 'pan_right', 'rise', 'drop', 'handheld'}

PROP_KINDS = {
    'wall', 'door', 'window', 'column', 'archway', 'table', 'desk', 'chair', 'sofa', 'bench', 'bed',
    'stairs', 'railing', 'car', 'lamp', 'streetlamp', 'tree', 'plant', 'shelf', 'counter', 'crates',
    'barrel', 'tv', 'fridge', 'fireplace', 'rock', 'truss', 'pendant_lamp', 'pier_deck', 'boat',
    'building', 'dome', 'tower', 'canopy', 'balcony', 'hedge', 'fence', 'awning',
}

# Default metric (w, h, d) dimensions matching Blood bp_prop_dims.
DEFAULT_DIMS = {
    'wall': (5.0, 3.0, 0.2), 'door': (1.2, 2.2, 0.18), 'window': (1.8, 1.3, 0.18),
    'chair': (0.52, 0.94, 0.52), 'table': (1.5, 0.78, 0.9), 'desk': (1.5, 0.78, 0.9),
    'sofa': (2.1, 0.9, 0.92), 'bed': (1.7, 0.6, 2.1), 'car': (1.85, 1.5, 4.3),
    'streetlamp': (0.6, 5.4, 0.6), 'lamp': (0.42, 0.68, 0.42), 'tree': (2.0, 4.6, 2.0),
    'stairs': (1.3, 2.4, 3.2), 'railing': (3.2, 1.05, 0.1), 'shelf': (1.3, 2.0, 0.42),
    'counter': (2.2, 1.05, 0.75), 'bench': (1.6, 0.88, 0.5), 'crates': (1.2, 1.2, 1.2),
    'barrel': (0.68, 0.96, 0.68), 'column': (0.55, 4.0, 0.55), 'archway': (3.2, 3.2, 0.5),
    'tv': (1.45, 0.92, 0.22), 'plant': (0.65, 1.3, 0.65), 'fridge': (0.86, 1.9, 0.76),
    'fireplace': (1.7, 1.3, 0.55), 'rock': (1.5, 0.9, 1.2), 'truss': (4.0, 0.8, 0.3),
    'pendant_lamp': (0.45, 1.2, 0.45), 'pier_deck': (8.0, 0.25, 6.0), 'boat': (2.4, 3.0, 7.0),
    'building': (10.0, 14.0, 8.0), 'dome': (4.0, 4.0, 4.0), 'tower': (4.0, 20.0, 4.0),
    'canopy': (4.0, 2.8, 3.0), 'balcony': (3.0, 1.1, 1.2), 'hedge': (2.4, 1.2, 1.0),
    'fence': (3.0, 1.2, 0.08), 'awning': (3.0, 1.2, 2.0),
}

COLOR_WORDS = {
    'white': '#e8eaee', 'black': '#2c3036', 'gray': '#8d939c', 'grey': '#8d939c',
    'dark gray': '#5a6069', 'dark grey': '#5a6069', 'light gray': '#c8cdd4', 'light grey': '#c8cdd4',
    'blue': '#5d789c', 'dark blue': '#35485f', 'navy': '#2d3b52', 'cyan': '#5a95a6',
    'red': '#a85248', 'orange': '#c97b3d', 'brown': '#7d6753', 'wood': '#8f7d68', 'wooden': '#8f7d68',
    'green': '#6f8270', 'dark green': '#4f6452', 'yellow': '#d6bd6b', 'cream': '#e4dac4',
    'warm cream': '#f0dcb4', 'warm yellow': '#ecc978', 'beige': '#cfc4ae', 'tan': '#bba88c',
    'metal': '#9aa3ad', 'steel': '#8f99a4', 'charcoal blue': '#4a5563', 'dark slate gray': '#555e69',
    'warm cream': '#f0dcb4', 'muted gray': '#9aa1ab', 'slate': '#6a7480',
}


def clamp(v, lo, hi):
    try:
        f = float(v)
    except (TypeError, ValueError):
        return lo
    if not math.isfinite(f):
        return lo
    return max(lo, min(hi, f))


def hex_rgb(r, g, b):
    r, g, b = (max(0, min(255, int(round(x)))) for x in (r, g, b))
    return f'#{r:02x}{g:02x}{b:02x}'


def norm_hex_color(val, fallback='#8d939c'):
    s = str(val or '').strip().lower()
    if re.fullmatch(r'#[0-9a-f]{6}', s):
        return s
    if re.fullmatch(r'#[0-9a-f]{3}', s):
        return '#' + ''.join(ch * 2 for ch in s[1:])
    if s in COLOR_WORDS:
        return COLOR_WORDS[s]
    for word, hx in COLOR_WORDS.items():
        if len(word) >= 4 and word in s:
            return hx
    return fallback


def blend_hex(h1, h2, t):
    c1 = norm_hex_color(h1, '#8d939c')
    c2 = norm_hex_color(h2, '#8d939c')
    vals = []
    for i in (1, 3, 5):
        a = int(c1[i:i + 2], 16)
        b = int(c2[i:i + 2], 16)
        vals.append(int(round(a + (b - a) * t)))
    return '#%02x%02x%02x' % tuple(max(0, min(255, v)) for v in vals)


def norm_pose(val):
    s = str(val or '').strip().lower().replace(' ', '_')
    if s in POSES:
        return s
    txt = str(val or '').lower()
    for key in ('arms_crossed', 'hands_hips', 'look_down', 'walk', 'run', 'sit', 'kneel', 'crouch', 'lie',
                'point', 'wave', 'cheer', 'fight', 'phone', 'talk', 'lean'):
        if key in txt:
            return key
    return 'stand'


def norm_body(val):
    s = str(val or '').strip().lower()
    if s in BODIES:
        return s
    txt = s
    if 'child' in txt or 'kid' in txt:
        return 'child'
    if 'teen' in txt or 'youth' in txt:
        return 'youth'
    if 'female' in txt or 'woman' in txt or 'girl' in txt:
        return 'female'
    if 'male' in txt or 'man' in txt:
        return 'male'
    return 'neutral'


def write_status(job_dir, state, stage, progress, error=''):
    payload = {'state': state, 'stage': stage, 'progress': int(max(0, min(100, progress))), 'error': error}
    tmp = os.path.join(job_dir, f'status.json.{os.getpid()}.tmp')
    with open(tmp, 'w', encoding='utf-8') as f:
        json.dump(payload, f)
    os.replace(tmp, os.path.join(job_dir, 'status.json'))


def is_cancelled(job_dir):
    return os.path.exists(os.path.join(job_dir, 'cancel'))


def run_ffmpeg_capture(args, timeout=40):
    return subprocess.run(args, capture_output=True, timeout=timeout, check=True)


def avg_color(img_path, vf=None):
    chain = f'{vf},scale=1:1' if vf else 'scale=1:1'
    out = run_ffmpeg_capture(['ffmpeg', '-v', 'error', '-i', img_path, '-vf', chain, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'])
    data = out.stdout
    if len(data) >= 3:
        return hex_rgb(data[0], data[1], data[2]), (data[0] + data[1] + data[2]) / 3.0
    return '#cfd6df', 128.0


class PinholeCamera:
    """Camera at eye with pitch (up +) and roll (deg), optical axis along local -Z (Three.js)."""

    def __init__(self, focal_mm, aspect, eye, pitch_deg=0.0, roll_deg=0.0):
        self.focal_mm = clamp(focal_mm, 12.0, 135.0)
        self.aspect = max(0.2, float(aspect))
        self.eye = tuple(eye)
        self.pitch = math.radians(clamp(pitch_deg, -75.0, 75.0))
        self.roll = math.radians(clamp(roll_deg, -45.0, 45.0))
        self.tan_y = 12.0 / self.focal_mm  # exact tan(fov_y/2) for 24mm vertical sensor
        self.tan_x = self.tan_y * self.aspect
        # Right-handed basis: F forward, U up, R right (R cross U = -F? verify dot(R, U) = 0 and R cross U = back).
        F = (0.0, math.sin(self.pitch), -math.cos(self.pitch))
        U0 = (0.0, math.cos(self.pitch), math.sin(self.pitch))
        # Apply roll about F to R0=(1,0,0) and U0:
        R0 = (1.0, 0.0, 0.0)
        cr, sr = math.cos(self.roll), math.sin(self.roll)
        self.R = tuple(R0[k] * cr + U0[k] * sr for k in range(3))
        self.U = tuple(U0[k] * cr - R0[k] * sr for k in range(3))
        self.F = F

    def ray(self, u, v):
        lx = (2.0 * u - 1.0) * self.tan_x
        ly = (1.0 - 2.0 * v) * self.tan_y
        # Roll already folded into R and U:
        D = tuple(self.R[k] * lx + self.U[k] * ly + self.F[k] for k in range(3))
        return D

    def ray_at_optical_depth(self, u, v, depth):
        D = self.ray(u, v)
        f_dot_d = sum(self.F[k] * D[k] for k in range(3))
        t = depth / f_dot_d if abs(f_dot_d) > 1e-6 else depth
        return tuple(self.eye[k] + D[k] * t for k in range(3))

    def ray_plane_y(self, u, v, plane_y):
        D = self.ray(u, v)
        if D[1] <= 1e-4:
            return None
        t = (plane_y - self.eye[1]) / D[1]
        if t < 0.6 or t > 90.0:
            return None
        p = (self.eye[0] + D[0] * t, plane_y, self.eye[2] + D[2] * t)
        depth_opt = sum((p[k] - self.eye[k]) * self.F[k] for k in range(3))
        if depth_opt <= 1.0:
            return None
        return (p, depth_opt)

    def ground_point(self, u, v, plane_y=0.0, horizon_v=0.6):
        D = self.ray(u, v)
        if D[1] < -0.002:
            t = (plane_y - self.eye[1]) / D[1]
            if 0.2 < t < 400.0:
                return (self.eye[0] + D[0] * t, plane_y, self.eye[2] + D[2] * t)
        # Above horizon (distant): project at depth from horizon-relative distance
        depth = clamp((v - horizon_v) * 80.0 if v > horizon_v else 40.0, 6.0, 45.0)
        p = self.ray_at_optical_depth(u, v, depth)
        # Keep screen x,z angle but place at plane height via re-ray along that direction to far t
        D2 = self.ray(u, v)
        t2 = (plane_y - self.eye[1]) / (-0.15)
        return (self.eye[0] + D2[0] * min(t2, depth * 3.0), plane_y, self.eye[2] + D2[2] * min(t2, depth * 3.0))

    def height_on_vertical(self, u_center, v_top, x, z, base_y):
        # Intersect (u_center, v_top) ray with vertical plane through (x, z) perpendicular to horizontal view dir
        dx, dz = x - self.eye[0], z - self.eye[2]
        L = math.hypot(dx, dz) or 1.0
        nx, nz = -dx / L, -dz / L
        D = self.ray(u_center, v_top)
        denom = D[0] * nx + D[2] * nz
        rel_x, rel_z = self.eye[0] - x, self.eye[2] - z
        num = rel_x * nx + rel_z * nz
        t = (num / denom) if abs(denom) > 1e-6 else (L / max(0.2, -self.F[2]))
        if t <= 0.05:
            t = max(0.2, L)
        return self.eye[1] + D[1] * t - base_y

    def project(self, p):
        rel = tuple(p[k] - self.eye[k] for k in range(3))
        x_c = sum(rel[k] * self.R[k] for k in range(3))
        y_c = sum(rel[k] * self.U[k] for k in range(3))
        z_c = sum(rel[k] * self.F[k] for k in range(3))  # forward distance along optical axis
        if z_c <= 1e-6:
            return (0.5, 0.5)
        u = 0.5 + (x_c / (z_c * self.tan_x)) * 0.5
        v = 0.5 - (y_c / (z_c * self.tan_y)) * 0.5
        return (u, v)


def pose_head_factor(pose):
    if pose in ('sit',):
        return 1.30
    if pose == 'crouch':
        return 1.40
    if pose == 'kneel':
        return 1.32
    if pose == 'lie':
        return 0.55
    return 1.71


def backproject_scene(raw, job):
    cam_raw = raw.get('camera') or {}
    W = max(16, int(job.get('img_w') or 1280))
    H = max(16, int(job.get('img_h') or 536))
    aspect = W / H
    focal = clamp(cam_raw.get('focal_mm'), 16.0, 120.0) if cam_raw.get('focal_mm') else 35.0
    eye_h = clamp(cam_raw.get('eye_height'), 0.4, 12.0) if cam_raw.get('eye_height') else 1.6
    horizon_v = clamp(cam_raw.get('horizon_v'), 0.1, 0.95) if cam_raw.get('horizon_v') is not None else 0.58
    pitch = cam_raw.get('pitch_deg')
    if pitch is None:
        tan_y = 12.0 / focal
        # Horizon above image center => camera pitched down (negative pitch)
        pitch = math.degrees(math.atan((0.5 - horizon_v) * 2.0 * tan_y))
    pitch = clamp(pitch, -45.0, 45.0)
    roll = clamp(cam_raw.get('roll_deg') or 0.0, -15.0, 15.0)

    cam = PinholeCamera(focal, aspect, (0.0, eye_h, 0.0), pitch, roll)

    chars_out = []
    raw_chars = (raw.get('chars') or [])[:24]
    for i, c in enumerate(raw_chars):
        pose = norm_pose(c.get('pose'))
        body = norm_body(c.get('body'))
        foot_u = clamp(c.get('foot_u') if c.get('foot_u') is not None else c.get('u'), 0.02, 0.98)
        foot_v = clamp(c.get('foot_v') if c.get('foot_v') is not None else c.get('v'), 0.05, 0.995)
        base_y = clamp(c.get('base_y'), -0.5, 5.0) if c.get('base_y') is not None else 0.0
        gx, _gy, gz = cam.ground_point(foot_u, foot_v, base_y, horizon_v)
        head_v = clamp(c.get('head_v'), 0.01, 0.95) if c.get('head_v') is not None else max(0.02, foot_v - 0.3)
        h_world = cam.height_on_vertical(foot_u, head_v, gx, gz, base_y)
        factor = pose_head_factor(pose)
        # Character may also have explicit scale multiplier from VLM if head_v is rough
        scale_est = clamp(h_world / max(0.4, factor), 0.42, 1.65)
        if c.get('scale') and not c.get('head_v'):
            scale_est = clamp(c.get('scale'), 0.5, 1.5)
        yaw = clamp(c.get('yaw_deg') or 0.0, -360.0, 360.0)
        item = {
            'name': str(c.get('name') or f'Char {i + 1}').strip()[:40],
            'body': body,
            'x': round(gx, 3),
            'y': round(base_y, 3),
            'z': round(gz, 3),
            'has_move': False,
            'end_x': round(gx, 3),
            'end_y': round(base_y, 3),
            'end_z': round(gz, 3),
            'yaw_deg': round(yaw, 2),
            'scale': round(scale_est, 3),
            'pose': pose,
            'color': norm_hex_color(c.get('color'), '') if str(c.get('color') or '').startswith('#') else '',
            'joint_color': '',
        }
        chars_out.append(item)

    # Optional left-to-right name hint from user instruction (e.g. "Mara on left, Jon on right")
    instr = str(job.get('instruction') or '')
    hint_names = re.findall(r'\b([A-Z][a-zA-Z]{2,18})\b', instr)
    common_stop = {'The', 'And', 'Left', 'Right', 'Keep', 'Make', 'With', 'From', 'Near', 'Front', 'Back', 'Background', 'Foreground'}
    hint_names = [n for n in hint_names if n not in common_stop][:len(chars_out)]
    if hint_names and len(hint_names) <= len(chars_out):
        order = sorted(range(len(chars_out)), key=lambda idx: chars_out[idx]['x'])
        used = 0
        for name in hint_names:
            if any(chars_out[j]['name'] == name for j in range(len(chars_out))):
                continue
            chars_out[order[used]]['name'] = name
            used += 1

    props_out = []
    raw_props = (raw.get('props') or [])[:65]
    col_depths = []
    ground_depths = []
    post_tops = []
    for pr0 in raw_props:
        b_u0 = pr0.get('base_u') if pr0.get('base_u') is not None else pr0.get('x')
        b_v0 = pr0.get('base_v') if pr0.get('base_v') is not None else pr0.get('bot_v')
        if b_u0 is None or b_v0 is None:
            continue
        bv0 = clamp(b_v0, 0.02, 0.995)
        gf0 = pr0.get('grounded')
        el0 = (bv0 < horizon_v - 0.018) if gf0 is None else (not bool(gf0))
        if not el0:
            _, _, gz0 = cam.ground_point(clamp(b_u0, 0.0, 1.0), bv0, 0.0, horizon_v)
            rel0 = (0.0, -eye_h, gz0 - cam.eye[2])
            dz0 = sum(rel0[k] * cam.F[k] for k in range(3))
            if dz0 > 1.0:
                ground_depths.append(dz0)
                if str(pr0.get('kind') or '').lower() in ('column', 'streetlamp'):
                    col_depths.append(dz0)
                    tv0 = clamp(pr0.get('top_v'), 0.01, 0.95) if pr0.get('top_v') is not None else (bv0 - 0.2)
                    gx_c, _, _ = cam.ground_point(clamp(b_u0, 0.0, 1.0), bv0, 0.0, horizon_v)
                    ht0 = cam.height_on_vertical(clamp(b_u0, 0.0, 1.0), tv0, gx_c, gz0, 0.0)
                    if 0.4 < ht0 < 15.0:
                        post_tops.append(ht0)
    ref_src = col_depths if col_depths else ground_depths
    ref_depth = sorted(ref_src)[len(ref_src) // 2] if ref_src else 7.0
    ref_depth = clamp(ref_depth, 2.5, 35.0)
    post_tops_sorted = sorted(post_tops)
    post_top_y = post_tops_sorted[len(post_tops_sorted) // 2] if post_tops_sorted else (eye_h + 0.55)
    post_top_y = clamp(post_top_y, max(1.6, eye_h + 0.1), 12.0)
    char_head_max = max((c['y'] + pose_head_factor(c['pose']) * c['scale']) for c in chars_out) if chars_out else eye_h
    y_roof = clamp(max(post_top_y, char_head_max, eye_h + 0.3) + 0.42, 2.1, 18.0)

    for pr in raw_props:
        kind = str(pr.get('kind') or 'box').strip().lower()
        if kind not in PROP_KINDS and kind not in ('box', 'cyl', 'cone', 'sphere'):
            kind = 'box'
        pname_low = str(pr.get('name') or '').lower()
        if kind in ('wall', 'box') and any(w in pname_low for w in ('haze', 'horizon', 'sky', 'fog', 'mist', 'cloud')):
            continue
        ry = clamp(pr.get('ry_deg') or 0.0, -360.0, 360.0)
        dw, dh, dd = DEFAULT_DIMS.get(kind, (1.5, 1.5, 1.5))
        base_u = clamp(pr.get('base_u') if pr.get('base_u') is not None else pr.get('x'), 0.0, 1.0)
        base_v = clamp(pr.get('base_v') if pr.get('base_v') is not None else pr.get('bot_v'), 0.02, 0.995)
        top_v = clamp(pr.get('top_v'), 0.0, 0.98) if pr.get('top_v') is not None else max(0.02, base_v - 0.2)
        if top_v > base_v:
            top_v, base_v = base_v, top_v

        grounded_flag = pr.get('grounded')
        elevated = (base_v < horizon_v - 0.018) if grounded_flag is None else (not bool(grounded_flag))
        depth = clamp(pr.get('dist_m'), 1.5, 60.0) if pr.get('dist_m') else clamp(ref_depth * 1.12, 2.5, 40.0)

        if kind == 'truss':
            hit = cam.ray_plane_y(base_u, top_v, y_roof + 0.3)
            if hit is not None:
                ph, depth_h = hit
                gx, gz = ph[0], ph[2]
            else:
                depth_h = ref_depth * 1.35
                pb_h = cam.ray_at_optical_depth(base_u, top_v, depth_h)
                gx, gz = pb_h[0], pb_h[2]
            py = y_roof
            hh = 0.3
            ul = pr.get('u_left')
            ur = pr.get('u_right')
            if ul is not None and ur is not None and float(ur) > float(ul):
                pl_h = cam.ray_at_optical_depth(clamp(ul, 0.0, 1.0), top_v, depth_h)
                pr_h = cam.ray_at_optical_depth(clamp(ur, 0.0, 1.0), top_v, depth_h)
                ww = math.sqrt(sum((pr_h[k] - pl_h[k]) ** 2 for k in range(3)))
            else:
                ww = dw * 3.0
            ww = clamp(ww, 1.2, 30.0)
            dd_w = clamp(min(ww * 0.45, 3.2), 1.8, 9.0)
        elif kind == 'pendant_lamp':
            y_ceil = y_roof
            v_cord = min(top_v, base_v - 0.04)
            hit_l = cam.ray_plane_y(base_u, v_cord, y_ceil)
            if hit_l is not None:
                pl_h, _ = hit_l
                gx, gz = pl_h[0], pl_h[2]
            else:
                pb_l0 = cam.ray_at_optical_depth(base_u, base_v, ref_depth)
                gx, gz = pb_l0[0], pb_l0[2]
            yb = cam.height_on_vertical(base_u, base_v, gx, gz, 0.0)
            py = min(max(yb, 0.9), y_ceil - 0.28)
            hh = max(0.25, y_ceil - py)
            p_bot = (gx, py, gz)
            depth_bot = sum((p_bot[k] - cam.eye[k]) * cam.F[k] for k in range(3))
            ul = pr.get('u_left')
            ur = pr.get('u_right')
            if ul is not None and ur is not None and float(ur) > float(ul):
                pl_w = cam.ray_at_optical_depth(clamp(ul, 0.0, 1.0), base_v, depth_bot)
                pr_w = cam.ray_at_optical_depth(clamp(ur, 0.0, 1.0), base_v, depth_bot)
                ww = math.sqrt(sum((pr_w[k] - pl_w[k]) ** 2 for k in range(3)))
            else:
                ww = 0.32
            ww = clamp(ww, 0.2, 0.85)
            dd_w = ww
        elif kind == 'pier_deck':
            # Horizontal floor platform: intersect rays with ground plane y = base_y so top is flush at y=0
            base_y = clamp(pr.get('base_y') or 0.0, -0.3, 2.0)
            p_near = cam.ground_point(base_u, max(base_v, 0.88), base_y, horizon_v)
            p_far = cam.ground_point(base_u, clamp(min(top_v, base_v - 0.05), 0.3, 0.86), base_y, horizon_v)
            gz_near, gz_far = p_near[2], p_far[2]
            if gz_far > gz_near - 1.5:
                gz_far = gz_near - 4.0
            gz_far = max(gz_far, -80.0)
            gz = (gz_near + gz_far) * 0.5
            dd_w = clamp(abs(gz_near - gz_far), 2.0, 80.0)
            gx = p_far[0] * 0.5 + p_near[0] * 0.5
            ul = pr.get('u_left')
            ur = pr.get('u_right')
            if ul is not None and ur is not None and float(ur) > float(ul):
                gl = cam.ground_point(clamp(ul, 0.0, 1.0), clamp(min(top_v, base_v - 0.05), 0.3, 0.86), base_y, horizon_v)
                gr = cam.ground_point(clamp(ur, 0.0, 1.0), clamp(min(top_v, base_v - 0.05), 0.3, 0.86), base_y, horizon_v)
                ww = clamp(math.hypot(gr[0] - gl[0], gr[2] - gl[2]) * 1.15, 2.0, 60.0)
            else:
                ww = clamp(abs(gx) * 4.0 + 6.0, 6.0, 40.0)
            py = base_y
            hh = 0.18
        elif not elevated:
            base_y = clamp(pr.get('base_y') or 0.0, 0.0, 10.0)
            gx, _gy, gz = cam.ground_point(base_u, base_v, base_y, horizon_v)
            h_world = cam.height_on_vertical(base_u, top_v, gx, gz, base_y)
            ul = pr.get('u_left')
            ur = pr.get('u_right')
            if ul is not None and ur is not None and float(ur) > float(ul):
                gl = cam.ground_point(clamp(ul, 0.0, 1.0), base_v, base_y, horizon_v)
                gr = cam.ground_point(clamp(ur, 0.0, 1.0), base_v, base_y, horizon_v)
                w_world = math.hypot(gr[0] - gl[0], gr[2] - gl[2])
            else:
                w_world = dw * clamp(h_world / dh, 0.35, 3.5)
            w_world = clamp(w_world, 0.08, 40.0)
            h_world = clamp(h_world, 0.1, 45.0)
            ratio_w = clamp(w_world / dw, 0.2, 8.0)
            ww, hh, dd_w = dw * ratio_w, dh * clamp(h_world / dh, 0.15, 8.0), dd * ratio_w
            # For cyl/cone/sphere default footprint kind, keep square footprint
            if kind in ('column', 'barrel', 'lamp', 'tree', 'plant', 'truss'):
                pass
            py = base_y
        else:
            pb = cam.ray_at_optical_depth(base_u, base_v, depth)
            pt = cam.ray_at_optical_depth(base_u, top_v, depth)
            h_world = math.sqrt(sum((pt[k] - pb[k]) ** 2 for k in range(3)))
            ul = pr.get('u_left')
            ur = pr.get('u_right')
            if ul is not None and ur is not None and float(ur) > float(ul):
                pl = cam.ray_at_optical_depth(clamp(ul, 0.0, 1.0), base_v, depth)
                pr_r = cam.ray_at_optical_depth(clamp(ur, 0.0, 1.0), base_v, depth)
                w_world = math.sqrt(sum((pr_r[k] - pl[k]) ** 2 for k in range(3)))
            else:
                w_world = dw * clamp(h_world / dh, 0.35, 3.5)
            h_world = clamp(h_world, 0.08, 40.0)
            w_world = clamp(w_world, 0.06, 40.0)
            ratio_w = clamp(w_world / dw, 0.2, 8.0)
            ww, hh, dd_w = w_world, h_world, dd * ratio_w
            gx, gz = pb[0], pb[2]
            py = pb[1]  # bottom y in midair matching base_v ray at optical depth

        # Explicit overrides from VLM if provided in meters
        if pr.get('w') and float(pr['w']) > 0.05:
            ww = clamp(pr.get('w'), 0.05, 40.0)
        if pr.get('h') and float(pr['h']) > 0.05 and kind not in ('truss', 'pendant_lamp', 'pier_deck'):
            hh = clamp(pr.get('h'), 0.08, 45.0)
        if pr.get('d') and float(pr['d']) > 0.05:
            dd_w = clamp(pr.get('d'), 0.05, 40.0)

        if kind == 'truss':
            hh = clamp(hh, 0.25, 0.45)
        elif kind == 'pendant_lamp':
            ww = clamp(ww, 0.2, 0.85)
            hh = max(0.25, y_roof - py)
        elif kind == 'pier_deck':
            hh = 0.18
            py = clamp(py, -0.2, 0.2)

        props_out.append({
            'kind': kind, 'name': str(pr.get('name') or kind)[:40],
            'x': round(gx, 3), 'y': round(py, 3), 'z': round(gz, 3),
            'w': round(ww, 3), 'h': round(hh, 3), 'd': round(dd_w, 3),
            'ry_deg': round(ry, 2), 'color': norm_hex_color(pr.get('color'), ''),
        })

    has_truss = any(p['kind'] == 'truss' for p in props_out)
    if has_truss:
        for p in props_out:
            if p['kind'] == 'column' and abs(p['y']) < 0.35:
                top_now = p['y'] + p['h']
                if 0.2 < (y_roof - top_now) < 2.2:
                    p['h'] = round(y_roof - p['y'], 3)

    # Target = centroid of characters chest height (or first prop) at camera start
    if chars_out:
        depths = []
        for c in chars_out:
            rel = (c['x'] - cam.eye[0], c['y'] + 1.0 - cam.eye[1], c['z'] - cam.eye[2])
            depths.append(sum(rel[k] * cam.F[k] for k in range(3)))
        d_target = max(1.5, sum(depths) / len(depths))
    else:
        d_target = 8.0
    tgt = tuple(cam.eye[k] + cam.F[k] * d_target for k in range(3))

    motion = str(job.get('motion') or 'auto')
    if motion in ('', 'auto'):
        motion = str(raw.get('motion') or 'dolly_in')
    if motion not in MOTIONS:
        motion = 'dolly_in' 

    cam_spec = {
        'ex': round(cam.eye[0], 3), 'ey': round(cam.eye[1], 3), 'ez': round(cam.eye[2], 3),
        'tx': round(tgt[0], 3), 'ty': round(tgt[1], 3), 'tz': round(tgt[2], 3),
        'focal_mm': round(focal, 2), 'motion': motion if motion in MOTIONS else 'dolly_in', 'strength': 0.85,
    }

    return {
        'title': str(raw.get('title') or job.get('title') or 'Image Previz').strip()[:80],
        'fps': 24.0,
        'frames': float(job.get('frames') or 124),
        'chars': chars_out,
        'props': props_out,
        'boxes': [],
        'cam': cam_spec,
        'sky': job.get('sky_color') or '#cfd6df',
        'ground_color': blend_hex(job.get('ground_color') or '#8a8f96', '#8d939c', 0.5),
        'key_color': norm_hex_color((raw.get('lighting') or {}).get('key_color') if isinstance(raw.get('lighting'), dict) else None, job.get('key_color') or '#ffe4c8'),
        'fill_color': '#d8e6ff',
        'rim_color': '#ffffff',
        'key_dir_deg': clamp((raw.get('lighting') or {}).get('key_dir_deg') if isinstance(raw.get('lighting'), dict) and (raw.get('lighting') or {}).get('key_dir_deg') is not None else job.get('key_dir_deg', -35.0), -180.0, 180.0),
        'grid': True,
        'exposure': 1.42,
        'spp': 6.0,
        'seed': 101.0,
    }


def build_prompts(job, sky_hex, ground_hex, key_hint_deg):
    motion_pref = job.get('motion') or 'auto'
    m_note = ('Choose a natural subtle cinematic camera move (dolly_in preferred, or orbit_left/orbit_right/static)' if motion_pref == 'auto' else f'MUST set cam motion later (user chose {motion_pref})')
    extra = f"Director instruction: {job.get('instruction')}. " if job.get('instruction') else ''
    sys_p = (
        'You are a senior film VFX previz supervisor, cinematographer and production designer. '
        'Analyze the reference image deeply and measure exact 2D image coordinates of every person and major structure/object. '
        'Our deterministic pinhole camera back-projects your 2D coordinates into 3D — so accurate 2D image coordinates are CRITICAL (blind 3D guessing is NOT needed). '
        'Output ONLY one valid JSON object, no markdown, no commentary.'
    )
    pose_list = ', '.join(sorted(POSES))
    kind_list = ', '.join(sorted(PROP_KINDS))
    user_p = (
        f"Analyze this reference frame ({job.get('img_w', 1280)}x{job.get('img_h', 536)}, aspect {job.get('aspect_str', '16:9')}). {extra}"
        f"Measured image palette: top band average {sky_hex}, bottom ground/deck average {ground_hex}, brighter side suggests key from key_dir_deg ~{int(round(key_hint_deg))}.\n"
        "Normalized image coordinate convention: u in [0,1] left->right, v in [0,1] top->bottom. "
        "foot_u/foot_v (or base_u/base_v) = the ground/contact point at the BOTTOM center of the object or person's feet. "
        "head_v (for people) = top of head in v. top_v (for props) = topmost visible edge of the object in v. "
        "u_left/u_right = left and right visible image edges of the prop. Measure carefully against the image edges!\n"
        "Ground vs elevated rule: objects resting on ground/floor/platforms have bottom below horizon (grounded=true). Hanging/overhead objects (pendant lamps, ceiling beams, trusses) and distant walls/buildings above horizon have grounded=false and dist_m = estimated distance in meters from camera (4..45m). For a wall/post resting on floor far away, grounded=true and its base_v is its bottom contact on floor (NOT above horizon — trace the post down to the floor plane; if bottom is occluded give occluded floor contact estimate).\n"
        f"pose MUST be one of [{pose_list}]. body MUST be one of female, male, child, youth, neutral. "
        f"prop kind MUST be one of [{kind_list}] (use box only if nothing else fits). "
        "Include EVERY visible character with exact count (never merge or add people). Include rich structural detail: rows of posts/columns individually (each post its own prop with its own base_u!), overhead trusses/rigging as truss props, hanging lamps as pendant_lamp props at their image positions, walls/windows/doors, furniture, vehicles, trees, buildings. Aim for 22 to 45 props. Use hex colors (#rrggbb) matching object local tone from image. "
        f"{m_note}. "
        "JSON keys EXACT:\n"
        '{"title":"short label","analysis":{"scene_summary":"2 detailed sentences describing setting, subjects, staging","setting_type":"indoor|outdoor|pier|street","architecture":"detailed structural layout notes","depth_layers":"foreground/midground/background summary","lighting_notes":"key direction, time of day, shadows, contrast","materials":"surface materials and textures","camera_notes":"shot size and perspective"},'
        '"lighting":{"key_color":"#hex","key_dir_deg":-35},"camera":{"focal_mm":32,"eye_height":1.6,"pitch_deg":-2,"roll_deg":0,"horizon_v":0.62},'
        '"chars":[{"name":"Char1","body":"female","pose":"stand","foot_u":0.38,"foot_v":0.83,"head_u":0.38,"head_v":0.35,"yaw_deg":0}],'
        '"props":[{"kind":"column","name":"post1","grounded":true,"base_u":0.12,"base_v":0.95,"top_v":0.35,"u_left":0.1,"u_right":0.14,"ry_deg":0,"color":"#4a5563"}],"motion":"dolly_in"}'
    )
    return sys_p, user_p


def call_llm(keys, sys_p, user_p, img_path):
    with open(img_path, 'rb') as f:
        b64 = base64.b64encode(f.read()).decode('ascii')
    base = keys['llm_base'].strip()
    url = base if base.endswith('/chat/completions') else base.rstrip('/') + '/chat/completions'
    is_kimi = 'api.kimi.com/coding' in url
    body = {
        'model': keys['llm_model'],
        'temperature': 1.0 if is_kimi else 0.3,
        'max_tokens': 6000,
        'messages': [
            {'role': 'system', 'content': sys_p},
            {'role': 'user', 'content': [
                {'type': 'text', 'text': user_p},
                {'type': 'image_url', 'image_url': {'url': 'data:image/jpeg;base64,' + b64}},
            ]},
        ],
    }
    if is_kimi or 'kimi' in str(keys.get('llm_model', '')).lower():
        body['reasoning_effort'] = 'low'

    attempts = [
        dict(body),
        {k: v for k, v in body.items() if k != 'reasoning_effort'},
        {**{k: v for k, v in body.items() if k != 'reasoning_effort'}, 'temperature': 1.0, 'max_tokens': 7000},
    ]
    last_err = 'LLM request failed'
    for i, b in enumerate(attempts):
        req = urllib.request.Request(
            url, data=json.dumps(b).encode('utf-8'), method='POST',
            headers={'Content-Type': 'application/json', 'Authorization': 'Bearer ' + keys['llm_key']},
        )
        try:
            with urllib.request.urlopen(req, timeout=220) as resp:
                data = json.loads(resp.read().decode('utf-8'))
            choices = data.get('choices') or []
            content = (choices[0].get('message', {}).get('content') or '') if choices else ''
            if content and content.strip():
                return content.strip()
            last_err = 'Vision LLM returned empty content'
        except urllib.error.HTTPError as e:
            detail = e.read().decode('utf-8', errors='replace')[:300]
            last_err = f'Vision LLM HTTP {e.code}: {detail}'
            if e.code != 400:
                raise RuntimeError(last_err)
        except Exception as e:
            last_err = f'Vision LLM request error: {e}'
            raise RuntimeError(last_err)
    raise RuntimeError(last_err)


def extract_json(text):
    t = text.strip()
    if t.startswith('```'):
        t = re.sub(r'^```(?:json)?\s*', '', t)
        t = re.sub(r'\s*```$', '', t.strip())
    a = t.find('{')
    b = t.rfind('}')
    if a < 0 or b <= a:
        raise ValueError('LLM response did not contain a JSON object')
    return json.loads(t[a:b + 1])


def process_job(job_dir):
    with open(os.path.join(job_dir, 'job.json'), 'r', encoding='utf-8') as f:
        job = json.load(f)

    key_path = os.path.join(job_dir, 'key.json')
    keys = {}
    try:
        with open(key_path, 'r', encoding='utf-8') as f:
            keys = json.load(f)
    finally:
        try:
            os.unlink(key_path)
        except OSError:
            pass

    with open(os.path.join(job_dir, 'worker_pid.txt'), 'w', encoding='utf-8') as f:
        f.write(str(os.getpid()))

    if is_cancelled(job_dir):
        write_status(job_dir, 'cancelled', 'cancelled', 0)
        return

    src_disk = job['src_disk']
    jpg = os.path.join(job_dir, 'source_vlm.jpg')
    run_ffmpeg_capture(['ffmpeg', '-y', '-loglevel', 'error', '-i', src_disk, '-vf', 'scale=1024:-2', '-q:v', '3', jpg], timeout=45)
    write_status(job_dir, 'analyzing', 'sampling_palette', 12)

    sky_hex, _ = avg_color(jpg, 'crop=iw:floor(ih*0.18):0:0')
    ground_hex, _ = avg_color(jpg, 'crop=iw:floor(ih*0.2):0:floor(ih*0.8)')
    _, luma_left = avg_color(jpg, 'crop=floor(iw*0.5):ih:0:0')
    _, luma_right = avg_color(jpg, 'crop=floor(iw*0.5):ih:floor(iw*0.5):0')
    key_hint = 45.0 if luma_right > luma_left else -45.0
    job['sky_color'] = sky_hex
    job['ground_color'] = ground_hex
    job['key_color'] = '#ffe4c8' if sky_hex.lower() != ground_hex.lower() else '#ffe4c8'
    job['key_dir_deg'] = key_hint

    write_status(job_dir, 'analyzing', 'vision_analysis', 25)
    sys_p, user_p = build_prompts(job, sky_hex, ground_hex, key_hint)
    txt = call_llm(keys, sys_p, user_p, jpg)
    if is_cancelled(job_dir):
        write_status(job_dir, 'cancelled', 'cancelled', 0)
        return

    write_status(job_dir, 'analyzing', 'backprojecting_3d', 55)
    raw = extract_json(txt)
    spec = backproject_scene(raw, job)

    analysis = raw.get('analysis') or {}
    summary = str(analysis.get('scene_summary') or '')[:600]
    if not summary:
        summary = str(raw.get('scene_summary') or '')[:600]
    with open(os.path.join(job_dir, 'analysis_summary.txt'), 'w', encoding='utf-8') as f:
        f.write(summary)
    with open(os.path.join(job_dir, 'analysis_full.json'), 'w', encoding='utf-8') as f:
        json.dump(analysis, f, indent=2)

    spec_path = os.path.join(job_dir, 'spec_candidate.json')
    with open(spec_path, 'w', encoding='utf-8') as f:
        json.dump(spec, f)
    write_status(job_dir, 'layout_ready', 'layout_ready', 65)


def main():
    if len(sys.argv) < 2:
        print('usage: vision_worker.py <job_dir>', file=sys.stderr)
        return 2
    job_dir = sys.argv[1]
    try:
        process_job(job_dir)
        return 0
    except Exception as e:
        try:
            write_status(job_dir, 'error', 'analysis_failed', 0, str(e)[:380])
        except Exception:
            pass
        print(f'vision_worker failed: {e}', file=sys.stderr)
        return 1


if __name__ == '__main__':
    sys.exit(main())

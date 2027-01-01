/// Flick 3D previz blockout film for Bloodshot (v0.1.2 / Blood 0.0.23).
/// Reads `scene_json` via --params-json; renders deterministic camera & mannequin blocking frames.
namespace bloodshot.flick_previz

priv fn v(x: f32, y: f32, z: f32) -> bloodshot.V3 { bloodshot.v3(x, y, z) }

priv fn clampf(x: f64, lo: f64, hi: f64) -> f64 {
    if x < lo { lo } else if x > hi { hi } else { x }
}

priv fn clamp01(x: f32) -> f32 {
    if x < 0.0 { 0.0 } else if x > 1.0 { 1.0 } else { x }
}

priv fn deg2rad(d: f32) -> f32 { d * std.f32.PI / 180.0 }

priv fn hex_nib(b: u8) -> u8 {
    if b >= 48u8 && b <= 57u8 { b - 48u8 }
    else if b >= 97u8 && b <= 102u8 { b - 97u8 + 10u8 }
    else if b >= 65u8 && b <= 70u8 { b - 65u8 + 10u8 }
    else { 0u8 }
}

priv fn hex_lin(h_in: str, fallback: str) -> bloodshot.V3 {
    let h = h_in.trim()
    let s = if h.len >= 7 && h.byte(0) == 35u8 { h } else { fallback }
    if s.len < 7 || s.byte(0) != 35u8 { return v(0.6, 0.6, 0.6) }
    let r = hex_nib(s.byte(1)) * 16u8 + hex_nib(s.byte(2))
    let g = hex_nib(s.byte(3)) * 16u8 + hex_nib(s.byte(4))
    let b = hex_nib(s.byte(5)) * 16u8 + hex_nib(s.byte(6))
    bloodshot.V3.srgb(r, g, b)
}

@derive(std.Json)
pub struct PvChar {
    pub name: str = "",
    pub x: f64 = 0.0,
    pub y: f64 = 0.0,
    pub z: f64 = 0.0,
    pub has_move: bool = false,
    pub end_x: f64 = 0.0,
    pub end_y: f64 = 0.0,
    pub end_z: f64 = 0.0,
    pub yaw_deg: f64 = 0.0,
    pub scale: f64 = 1.0,
    pub pose: str = "stand",
    pub color: str = "",
    pub joint_color: str = "",
}

@derive(std.Json)
pub struct PvBox {
    pub name: str = "",
    pub x: f64 = 0.0,
    pub y: f64 = 0.0,
    pub z: f64 = 0.0,
    pub w: f64 = 1.0,
    pub h: f64 = 1.0,
    pub d: f64 = 1.0,
    pub ry_deg: f64 = 0.0,
    pub color: str = "",
}

@derive(std.Json)
pub struct PvCamera {
    pub ex: f64 = 0.0,
    pub ey: f64 = 1.65,
    pub ez: f64 = 7.0,
    pub tx: f64 = 0.0,
    pub ty: f64 = 1.2,
    pub tz: f64 = 0.0,
    pub focal_mm: f64 = 50.0,
    pub motion: str = "dolly_in",
    pub strength: f64 = 1.0,
}

@derive(std.Json)
pub struct PrevizSpec {
    pub title: str = "Previz",
    pub fps: f64 = 24.0,
    pub frames: f64 = 124.0,
    pub chars: Vec<PvChar> = [],
    pub boxes: Vec<PvBox> = [],
    pub cam: PvCamera = PvCamera {},
    pub sky: str = "#cfd6df",
    pub exposure: f64 = 1.15,
    pub spp: f64 = 6.0,
    pub seed: f64 = 101.0,
}

@derive(Copy)
priv struct ManPts {
    pelvis: bloodshot.V3,
    neck: bloodshot.V3,
    head: bloodshot.V3,
    sh_l: bloodshot.V3, el_l: bloodshot.V3, wr_l: bloodshot.V3, ha_l: bloodshot.V3,
    sh_r: bloodshot.V3, el_r: bloodshot.V3, wr_r: bloodshot.V3, ha_r: bloodshot.V3,
    hip_l: bloodshot.V3, kn_l: bloodshot.V3, an_l: bloodshot.V3, ft_l: bloodshot.V3,
    hip_r: bloodshot.V3, kn_r: bloodshot.V3, an_r: bloodshot.V3, ft_r: bloodshot.V3,
}

priv fn man_points(pose: str, phase: f32, sc: f32) -> ManPts {
    let hip_h = if pose == "sit" { 0.50 } else if pose == "crouch" { 0.60 } else if pose == "kneel" { 0.52 } else if pose == "run" { 0.86 } else if pose == "fight" { 0.86 } else if pose == "lean" { 0.89 } else { 0.92 }
    let lean = if pose == "run" { 0.16 } else if pose == "lean" { 0.09 } else if pose == "fight" { 0.06 } else { 0.0 }
    let s = sc
    let pelvis = v(0.0, hip_h, 0.0).mul(s)
    let neck = v(0.0, hip_h + 0.50, lean).mul(s)
    let head = neck.add(if pose == "look_down" { v(0.0, 0.14, 0.055).mul(s) } else { v(0.0, 0.165, 0.0).mul(s) })

    let sh_l = neck.add(v(-0.195, -0.03, 0.0).mul(s))
    let mut_sh_r = neck.add(v(0.195, -0.03, 0.0).mul(s))
    let sh_r = if pose == "lean" { mut_sh_r.add(v(0.0, -0.04, 0.0).mul(s)) } else { mut_sh_r }

    let el_lo = if pose == "walk" { v(-0.04, -0.27, std.f32.sin(phase) * 0.09) }
        else if pose == "run" { v(-0.04, -0.23, std.f32.sin(phase) * 0.14) }
        else if pose == "sit" { v(-0.05, -0.24, 0.06) }
        else if pose == "cheer" { v(-0.20, 0.20, 0.05) }
        else if pose == "fight" { v(-0.10, -0.19, 0.14) }
        else if pose == "crouch" || pose == "kneel" { v(-0.06, -0.23, 0.10) }
        else { v(-0.05, -0.28, 0.02) }

    let wr_lo = if pose == "walk" { v(-0.05, -0.52, std.f32.sin(phase) * 0.16) }
        else if pose == "run" { v(-0.04, -0.34, std.f32.sin(phase) * 0.24 + 0.17) }
        else if pose == "sit" { v(-0.04, -0.30, 0.30) }
        else if pose == "cheer" { v(-0.24, 0.47, 0.08) }
        else if pose == "fight" { v(-0.04, -0.05, 0.33) }
        else if pose == "crouch" || pose == "kneel" { v(-0.06, -0.36, 0.29) }
        else { v(-0.075, -0.54, 0.05) }

    let el_ro = if pose == "walk" { v(0.04, -0.27, -std.f32.sin(phase) * 0.09) }
        else if pose == "run" { v(0.04, -0.23, -std.f32.sin(phase) * 0.14) }
        else if pose == "sit" { v(0.05, -0.24, 0.06) }
        else if pose == "point" { v(-0.02, -0.10, 0.26) }
        else if pose == "wave" { v(0.17, -0.11, 0.06) }
        else if pose == "cheer" { v(0.20, 0.20, 0.05) }
        else if pose == "fight" { v(0.10, -0.19, 0.14) }
        else if pose == "crouch" || pose == "kneel" { v(0.06, -0.23, 0.10) }
        else { v(0.05, -0.28, 0.02) }

    let wr_ro = if pose == "walk" { v(0.05, -0.52, -std.f32.sin(phase) * 0.16) }
        else if pose == "run" { v(0.04, -0.34, -std.f32.sin(phase) * 0.24 + 0.17) }
        else if pose == "sit" { v(0.04, -0.30, 0.30) }
        else if pose == "point" { v(-0.02, -0.09, 0.52) }
        else if pose == "wave" { v(0.23, 0.18, 0.09) }
        else if pose == "cheer" { v(0.24, 0.47, 0.08) }
        else if pose == "fight" { v(0.04, -0.05, 0.33) }
        else if pose == "crouch" || pose == "kneel" { v(0.06, -0.36, 0.29) }
        else { v(0.075, -0.54, 0.05) }

    let el_l = sh_l.add(el_lo.mul(s))
    let wr_l = sh_l.add(wr_lo.mul(s))
    let el_r = sh_r.add(el_ro.mul(s))
    let wr_r = sh_r.add(wr_ro.mul(s))
    let ha_l = wr_l.add(wr_l.sub(el_l).unit().mul(0.07 * s))
    let ha_r = wr_r.add(wr_r.sub(el_r).unit().mul(0.07 * s))

    let hip_l = pelvis.add(v(-0.10, 0.0, 0.0).mul(s))
    let hip_r = pelvis.add(v(0.10, 0.0, 0.0).mul(s))
    let sw = std.f32.sin(phase)

    let an_l = if pose == "sit" { v(-0.11, 0.07, 0.42).mul(s) }
        else if pose == "crouch" { v(-0.14, 0.07, -0.04).mul(s) }
        else if pose == "kneel" { v(-0.11, 0.08, -0.32).mul(s) }
        else if pose == "walk" { v(-0.11, 0.07 + std.f32.max(0.0, -sw) * 0.10, sw * 0.28).mul(s) }
        else if pose == "run" { v(-0.11, 0.07 + std.f32.max(0.0, -sw) * 0.26, sw * 0.45).mul(s) }
        else { v(-0.11, 0.07, 0.0).mul(s) }

    let an_r = if pose == "sit" { v(0.11, 0.07, 0.42).mul(s) }
        else if pose == "crouch" { v(0.14, 0.07, -0.04).mul(s) }
        else if pose == "kneel" { v(0.12, 0.07, 0.28).mul(s) }
        else if pose == "walk" { v(0.11, 0.07 + std.f32.max(0.0, sw) * 0.10, -sw * 0.28).mul(s) }
        else if pose == "run" { v(0.11, 0.07 + std.f32.max(0.0, sw) * 0.26, -sw * 0.45).mul(s) }
        else { v(0.11, 0.07, 0.0).mul(s) }

    let kn_l = if pose == "sit" { v(-0.11, hip_h - 0.04, 0.39).mul(s) }
        else if pose == "crouch" { v(-0.16, hip_h - 0.05, 0.30).mul(s) }
        else if pose == "kneel" { v(-0.11, 0.09, 0.05).mul(s) }
        else if pose == "walk" { hip_l.lerp(an_l, 0.52).add(v(0.0, 0.0, std.f32.max(0.0, sw) * 0.09)) }
        else if pose == "run" { hip_l.lerp(an_l, 0.50).add(v(0.0, 0.0, (0.10 + std.f32.max(0.0, sw) * 0.12))) }
        else { hip_l.lerp(an_l, 0.52).add(v(0.0, 0.0, 0.04 * s)) }

    let kn_r = if pose == "sit" { v(0.11, hip_h - 0.04, 0.39).mul(s) }
        else if pose == "crouch" { v(0.16, hip_h - 0.05, 0.30).mul(s) }
        else if pose == "kneel" { v(0.12, hip_h * 0.55, 0.36).mul(s) }
        else if pose == "walk" { hip_r.lerp(an_r, 0.52).add(v(0.0, 0.0, std.f32.max(0.0, -sw) * 0.09)) }
        else if pose == "run" { hip_r.lerp(an_r, 0.50).add(v(0.0, 0.0, (0.10 + std.f32.max(0.0, -sw) * 0.12))) }
        else { hip_r.lerp(an_r, 0.52).add(v(0.0, 0.0, 0.04 * s)) }

    let ft_l = an_l.add(v(0.0, -0.025, 0.05).mul(s))
    let ft_r = an_r.add(v(0.0, -0.025, 0.05).mul(s))

    ManPts {
        pelvis: pelvis, neck: neck, head: head
        sh_l: sh_l, el_l: el_l, wr_l: wr_l, ha_l: ha_l
        sh_r: sh_r, el_r: el_r, wr_r: wr_r, ha_r: ha_r
        hip_l: hip_l, kn_l: kn_l, an_l: an_l, ft_l: ft_l
        hip_r: hip_r, kn_r: kn_r, an_r: an_r, ft_r: ft_r
    }
}

priv fn seg_xf(a: bloodshot.V3, b: bloodshot.V3, r0: f32, r1: f32) -> bloodshot.Transform3D {
    let mid = a.lerp(b, 0.5)
    let d = b.sub(a)
    let len = std.f32.max(d.length(), 0.02)
    bloodshot.Transform3D.align_y(mid, d).scaled(r0, len, r1)
}

priv fn ball_xf(p: bloodshot.V3, r: f32) -> bloodshot.Transform3D {
    bloodshot.Transform3D.at(p).scaled(r, r, r)
}

priv fn oval_xf(p: bloodshot.V3, rx: f32, ry: f32, rz: f32) -> bloodshot.Transform3D {
    bloodshot.Transform3D.at(p).scaled(rx, ry, rz)
}

priv fn draw_char(mut s: bloodshot.Scene3D, cyl: bloodshot.MeshId, sph: bloodshot.MeshId, ch: PvChar, idx: u64, u: f32, t_sec: f32) {
    let base_local = v(ch.x.to_f32(), ch.y.to_f32(), ch.z.to_f32())
    let feet = if ch.has_move { base_local.lerp(v(ch.end_x.to_f32(), ch.end_y.to_f32(), ch.end_z.to_f32()), u) } else { base_local }
    let base = bloodshot.Transform3D.at(feet).yaw(deg2rad(ch.yaw_deg.to_f32()))
    let sc = clampf(ch.scale, 0.4, 2.5).to_f32()

    let spd = if ch.pose == "run" { 9.0 } else { 4.6 }
    let seed_off = (idx % 5).to_f32() * 1.1
    let m = man_points(ch.pose, t_sec * spd + seed_off, sc)
    let body = bloodshot.Material3D { albedo: hex_lin(ch.color, "#e9e3d7"), roughness: 0.48, metallic: 0.0 }
    let joint = bloodshot.Material3D { albedo: hex_lin(ch.joint_color, "#f97316"), roughness: 0.36, metallic: 0.05 }

    s.instance(cyl, seg_xf(base.point(m.pelvis), base.point(m.neck), 0.15 * sc, 0.095 * sc), body)
    s.instance(sph, ball_xf(base.point(m.pelvis), 0.12 * sc), body)
    s.instance(sph, ball_xf(base.point(m.neck), 0.055 * sc), joint)
    s.instance(sph, oval_xf(base.point(m.head), 0.095 * sc, 0.125 * sc, 0.105 * sc), body)

    s.instance(cyl, seg_xf(base.point(m.sh_l), base.point(m.el_l), 0.046 * sc, 0.04 * sc), body)
    s.instance(cyl, seg_xf(base.point(m.el_l), base.point(m.wr_l), 0.038 * sc, 0.033 * sc), body)
    s.instance(sph, ball_xf(base.point(m.sh_l), 0.058 * sc), joint)
    s.instance(sph, ball_xf(base.point(m.el_l), 0.044 * sc), joint)
    s.instance(sph, ball_xf(base.point(m.wr_l), 0.036 * sc), joint)
    s.instance(sph, oval_xf(base.point(m.ha_l), 0.04 * sc, 0.055 * sc, 0.03 * sc), body)

    s.instance(cyl, seg_xf(base.point(m.sh_r), base.point(m.el_r), 0.046 * sc, 0.04 * sc), body)
    s.instance(cyl, seg_xf(base.point(m.el_r), base.point(m.wr_r), 0.038 * sc, 0.033 * sc), body)
    s.instance(sph, ball_xf(base.point(m.sh_r), 0.058 * sc), joint)
    s.instance(sph, ball_xf(base.point(m.el_r), 0.044 * sc), joint)
    s.instance(sph, ball_xf(base.point(m.wr_r), 0.036 * sc), joint)
    s.instance(sph, oval_xf(base.point(m.ha_r), 0.04 * sc, 0.055 * sc, 0.03 * sc), body)

    s.instance(cyl, seg_xf(base.point(m.hip_l), base.point(m.kn_l), 0.072 * sc, 0.056 * sc), body)
    s.instance(cyl, seg_xf(base.point(m.kn_l), base.point(m.an_l), 0.055 * sc, 0.042 * sc), body)
    s.instance(sph, ball_xf(base.point(m.hip_l), 0.076 * sc), joint)
    s.instance(sph, ball_xf(base.point(m.kn_l), 0.058 * sc), joint)
    s.instance(sph, ball_xf(base.point(m.an_l), 0.045 * sc), joint)
    s.instance(sph, oval_xf(base.point(m.ft_l), 0.055 * sc, 0.038 * sc, 0.105 * sc), body)

    s.instance(cyl, seg_xf(base.point(m.hip_r), base.point(m.kn_r), 0.072 * sc, 0.056 * sc), body)
    s.instance(cyl, seg_xf(base.point(m.kn_r), base.point(m.an_r), 0.055 * sc, 0.042 * sc), body)
    s.instance(sph, ball_xf(base.point(m.hip_r), 0.076 * sc), joint)
    s.instance(sph, ball_xf(base.point(m.kn_r), 0.058 * sc), joint)
    s.instance(sph, ball_xf(base.point(m.an_r), 0.045 * sc), joint)
    s.instance(sph, oval_xf(base.point(m.ft_r), 0.055 * sc, 0.038 * sc, 0.105 * sc), body)
}

priv struct Table {
    spec: PrevizSpec,
    cyl: bloodshot.MeshId,
    sph: bloodshot.MeshId,
    ground: bloodshot.MeshId,
    panel: bloodshot.MeshId,
    box_ids: Vec<bloodshot.MeshId>,
}

priv fn camera_at(cam: PvCamera, u: f32, t_sec: f32) -> bloodshot.Camera3D {
    let eye0 = v(cam.ex.to_f32(), cam.ey.to_f32(), cam.ez.to_f32())
    let tgt0 = v(cam.tx.to_f32(), cam.ty.to_f32(), cam.tz.to_f32())
    let e = bloodshot.ease_at(bloodshot.Ease.Bezier { x1: 0.42, y1: 0.0, x2: 0.58, y2: 1.0 }, clamp01(u))
    let st = clampf(cam.strength, 0.0, 3.0).to_f32()
    let dist = eye0.distance(tgt0)
    let away = eye0.sub(tgt0).unit()
    let eye = if cam.motion == "dolly_in" { eye0.sub(away.mul(dist * 0.26 * st * e)) }
        else if cam.motion == "dolly_out" { eye0.add(away.mul(dist * 0.28 * st * e)) }
        else if cam.motion == "rise" || cam.motion == "crane_up" { eye0.add(v(0.0, 1.0 * st * e, 0.0)) }
        else if cam.motion == "drop" { eye0.sub(v(0.0, std.f32.min(eye0.y - 0.35, 0.65 * st * e), 0.0)) }
        else if cam.motion == "handheld" { eye0.add(v(std.f32.sin(t_sec * 2.3 + 0.4) * 0.035 * st, std.f32.cos(t_sec * 3.1) * 0.03 * st, 0.0)) }
        else { orbit_or_static(cam.motion, eye0, tgt0, st, e, 0) }

    let tgt = if cam.motion == "pan_left" || cam.motion == "pan_right" {
        let right = tgt0.sub(eye0).unit().cross(v(0.0, 1.0, 0.0)).unit()
        let sign: f32 = if cam.motion == "pan_right" { 1.0 } else { -1.0 }
        tgt0.add(right.mul(sign * 0.95 * st * e))
    } else { tgt0 }

    let eye_pan = if cam.motion == "pan_left" || cam.motion == "pan_right" {
        let right = tgt0.sub(eye0).unit().cross(v(0.0, 1.0, 0.0)).unit()
        let sign: f32 = if cam.motion == "pan_right" { 1.0 } else { -1.0 }
        eye.add(right.mul(sign * 0.95 * st * e))
    } else { eye }

    let focal_m = clampf(cam.focal_mm, 12.0, 135.0).to_f32() * 0.001
    let focus = std.f32.max(eye_pan.distance(tgt), 0.25)
    bloodshot.Camera3D.photograph(eye_pan, tgt, focus, 0.024, focal_m, 0.0)
}

priv fn orbit_or_static(motion: str, eye0: bloodshot.V3, tgt0: bloodshot.V3, st: f32, e: f32, unused: i64) -> bloodshot.V3 {
    let _ = unused
    if motion != "orbit_left" && motion != "orbit_right" { return eye0 }
    let sign: f32 = if motion == "orbit_right" { 1.0 } else { -1.0 }
    let ang = sign * 0.55 * st * e
    let c = std.f32.cos(ang)
    let s = std.f32.sin(ang)
    let rel = eye0.sub(tgt0)
    tgt0.add(v(rel.x * c + rel.z * s, rel.y, -rel.x * s + rel.z * c))
}

priv fn draw_content(mut s: bloodshot.Scene3D, r: Table, u: f32, t_sec: f32, open: bloodshot.Camera3D, close: bloodshot.Camera3D) {
    let spp_n = clampf(r.spec.spp, 1.0, 64.0).to_u32()
    s.begin_shutter(open, close, bloodshot.Trace3D {
        spp: spp_n, bounces: 2u32, denoise_passes: 1u32, sample_key: .Some(101u64)
        environment: hex_lin(r.spec.sky, "#cfd6df").mul(0.45), exposure: clampf(r.spec.exposure, 0.3, 3.0).to_f32()
    })

    s.instance(r.ground, bloodshot.Transform3D.at(v(0.0, -0.1, 0.0)), bloodshot.Material3D { albedo: v(0.34, 0.35, 0.37), roughness: 0.85, metallic: 0.0 })

    for i in 0..r.spec.boxes.len() {
        let b = r.spec.boxes[i]
        let h = clampf(b.h, 0.02, 50.0).to_f32()
        let bm = bloodshot.Material3D { albedo: hex_lin(b.color, "#8d939c"), roughness: 0.78, metallic: 0.0 }
        let xf = bloodshot.Transform3D.at(v(b.x.to_f32(), b.y.to_f32() + h * 0.5, b.z.to_f32())).yaw(deg2rad(b.ry_deg.to_f32()))
        s.instance(r.box_ids[i], xf, bm)
    }

    for i in 0..r.spec.chars.len() {
        draw_char(mut s, r.cyl, r.sph, r.spec.chars[i], i, u, t_sec)
    }

    let focus = v(r.spec.cam.tx.to_f32(), r.spec.cam.ty.to_f32(), r.spec.cam.tz.to_f32())
    let up = v(0.0, 1.0, 0.0)
    s.area_light(r.panel, focus.add(v(-3.4, 4.2, 3.6)), focus, up, 4.5, 4.5, v(170.0, 163.0, 150.0))
    s.area_light(r.panel, focus.add(v(4.2, 2.8, 2.6)), focus, up, 5.0, 5.0, v(62.0, 70.0, 84.0))
}

impl bloodshot.Painter for Table {
    fn draw(r: Table, sample: bloodshot.Sample, mut stage: bloodshot.Stage, mut v: ui.View<bloodshot.PreviewMsg>) {
        v.stack("previz", ui.Box { w: ui.Sizing.Fill, h: ui.Sizing.Fill }) { mut _v =>
            let dur_ns = (clampf(r.spec.frames, 1.0, 2000.0) * 1_000_000_000.0 / clampf(r.spec.fps, 1.0, 120.0)).to_u64()
            let fr_u = (r.spec.frames).to_u64()
            let step_ns = if fr_u == 0u64 { dur_ns } else { dur_ns / fr_u }
            let denom = clampf(r.spec.frames, 1.0, 2000.0).to_f32()
            let u0 = clamp01((sample.t_ns / step_ns).to_f32() / denom)
            let u1 = clamp01(((sample.t_ns + step_ns) / step_ns).to_f32() / denom)
            let t_sec = (sample.t_ns % 1_000_000_000_000u64).to_f32() * 1.0e-9
            draw_content(mut stage.scene3d, r, u0, t_sec, camera_at(r.spec.cam, u0, t_sec), camera_at(r.spec.cam, u1, t_sec + 0.041667))
            stage.set_cinema_grade(bloodshot.gpu.CinemaGrade.studio_neutral())
        }
    }
}

priv fn build_film(spec_in: PrevizSpec) -> Result<bloodshot.Scene<Table>, bloodshot.Error> {
    try {
        let spec = spec_in.clone()
        let fps = if spec.fps < 1.0 { 24.0 } else { spec.fps }
        let frames = if spec.frames < 1.0 { 124.0 } else { spec.frames }
        let dur_ns = (frames * 1_000_000_000.0 / fps).to_u64()

        let g = bloodshot.Geometry3D {}
        let cyl = g.add(bloodshot.Mesh3D.cylinder(1.0, 1.0, 20, true))
        let sph = g.add(bloodshot.Mesh3D.sphere(1.0, 3))
        let ground = g.add(bloodshot.Mesh3D.slab(v(160.0, 0.2, 160.0), 0.01))
        let panel = g.add(bloodshot.Mesh3D.panel())
        let box_ids: Vec<bloodshot.MeshId> = Vec.new()
        for b in spec.boxes {
            let w = clampf(b.w, 0.02, 50.0).to_f32()
            let h = clampf(b.h, 0.02, 50.0).to_f32()
            let d = clampf(b.d, 0.02, 50.0).to_f32()
            let min_dim = std.f32.min(w, std.f32.min(h, d))
            box_ids.push(g.add(bloodshot.Mesh3D.slab(v(w, h, d), std.f32.min(min_dim * 0.12, 0.03))))
        }

        let seq = bloodshot.Seq.new()
        let _ = seq.beat("Start")
        let dur_ms = dur_ns / 1_000_000u64
        seq.seek(bloodshot.ms(dur_ms / 2u64))
        let _ = seq.beat("Middle")
        seq.seek(bloodshot.ms(dur_ms))
        let _ = seq.beat("End")

        let table = Table { spec: spec, cyl: cyl, sph: sph, ground: ground, panel: panel, box_ids: box_ids }
        .Ok(bloodshot.Scene<Table> {
            title: "Flick Bloodshot Previz", duration_ns: dur_ns, rig: move table, geometry: move g
            spec: bloodshot.CanvasSpec.hd1080p60(), tl: seq.compile_timeline()?, audio: []
        })
    } catch {
        e => .Err(e)
    }
}

priv fn bind_spec(mut p: bloodshot.FilmParams) -> Result<PrevizSpec, bloodshot.Error> {
    try {
        let raw = p.text(bloodshot.TextParam { name: "scene_json", initial: "{}", max_bytes: 262144, help: "Scene blockout JSON" })?
        let decoded = std.json.decode<PrevizSpec>(raw) catch { _ => PrevizSpec {} }
        .Ok(decoded)
    } catch {
        e => .Err(e)
    }
}

pub fn run(args: Vec<str>) -> u8 needs {
    std.sys.Fs, std.sys.Process, std.sys.Env, std.sys.Stdio, std.sys.Clock,
    ui.WindowHost, bloodshot.Host, bloodshot.TextHost
} {
    bloodshot.run_parametric_cli(args, bind_spec, build_film)
}

pub fn main() -> u8 {
    provide { bloodshot.FilmHost } {
        run(std.os.args())
    }
}

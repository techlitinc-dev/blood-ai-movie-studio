// FLICKLONG adaptation of PixelEasel's WebGL2 GNM HeadView (Apache-2.0 — see LICENSE / NOTICE in this folder).
// Removes ComfyUI scripts/api.js dependency; reads binary packs from Flick /media/... URLs.

export async function readBlobBuffer(buf) {
  const n = new DataView(buf).getUint32(0, true);
  const info = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, n)));
  const T = { float32: Float32Array, uint32: Uint32Array, int16: Int16Array }, out = { info };
  for (const [name, type, at, size] of info.arrays) out[name] = new T[type](buf, 4 + n + at, size);
  return out;
}

export async function readBlobUrl(url) {
  const r = await fetch(url, { credentials: 'same-origin' });
  if (!r.ok) throw new Error(`Could not load 3D pack (${r.status})`);
  const buf = await r.arrayBuffer();
  return readBlobBuffer(buf);
}

const D = Math.PI / 180;
export function rot(turn, nod, tilt) { // same as angles_to_matrix in model.py
  const y = turn * D, p = -nod * D, r = -tilt * D, cy = Math.cos(y), sy = Math.sin(y), cp = Math.cos(p), sp = Math.sin(p), cr = Math.cos(r), sr = Math.sin(r);
  return mul(mul([cy, 0, sy, 0, 1, 0, -sy, 0, cy], [1, 0, 0, 0, cp, -sp, 0, sp, cp]), [cr, -sr, 0, sr, cr, 0, 0, 0, 1]);
}
export const mul = (a, b) => [0, 1, 2].flatMap((i) => [0, 1, 2].map((j) => a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j]));
export const T3 = (a) => [a[0], a[3], a[6], a[1], a[4], a[7], a[2], a[5], a[8]];
export const app3 = (m, v) => [0, 1, 2].map((i) => m[i * 3] * v[0] + m[i * 3 + 1] * v[1] + m[i * 3 + 2] * v[2]);
const I = [1, 0, 0, 0, 1, 0, 0, 0, 1];

const VS = `#version 300 es
in vec3 p; in vec3 n; in vec3 tint; in float ab; in float fade; uniform vec2 cam; uniform vec2 zoom; uniform vec2 off;
out vec3 P; out vec3 N; out vec3 C; out float A; out float F;
void main(){ P=p; N=n; C=tint; A=ab; F=fade; float z=-p.z; gl_Position=vec4(zoom.x*(p.x*cam.x-off.x*z), zoom.y*(p.y*cam.y-off.y*z), z*1.02-.05, z); }`;
const FS = `#version 300 es
precision highp float; in vec3 P; in vec3 N; in vec3 C; in float A; in float F; uniform vec3 base; uniform vec3 bg; out vec4 o;
void main(){ vec3 n=normalize(N), v=normalize(-P); if(dot(n,v)<0.) n=-n;
 vec3 l=normalize(vec3(-.45,.55,.75)), l2=normalize(vec3(.75,.10,.55)); vec3 col=C*mix(base,vec3(1.),A);
 float key=max(dot(n,l)*.85+.15,0.), fill=max(dot(n,l2),0.), sky=.5+.5*n.y, rim=pow(1.-clamp(dot(n,v),0.,1.),4.), sp=pow(max(dot(n,normalize(l+v)),0.),48.);
 vec3 c=col*(.78*key+.16*fill+.14*sky+.05)+.05*sp+.06*rim;
 o=vec4(mix(bg,pow(clamp(c,0.,1.),vec3(1./2.2)),clamp(F,0.,1.)),1.); }`;

let shared; // the big model data is loaded once for all nodes
export const loadModel = () => (shared ??= readBlob("/model").catch((e) => { shared = null; throw e; }));

export class HeadView {
  constructor(canvas, m) {
    this.m = m; this.info = m.info; this.canvas = canvas;
    this.n = m.base.length / 3;
    this.at = Object.fromEntries(m.info.fields.map((f, i) => [f, i]));
    this.person = { base: m.base, joints: m.joints };
    this.v = new Float32Array(m.base); this.nrm = new Float32Array(m.base.length); this.local = new Float32Array(m.base.length);
    this.zoom = { k: 1, kx: 1, ky: 1, x: 0, y: 0 };
    const gl = (this.gl = canvas.getContext("webgl2", { antialias: true, preserveDrawingBuffer: true }));
    if (!gl) throw new Error("This browser has no WebGL 2, which the canvas needs.");
    const sh = (t, s) => { const x = gl.createShader(t); gl.shaderSource(x, s); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(x)); return x; };
    const pr = (this.pr = gl.createProgram());
    gl.attachShader(pr, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(pr); gl.useProgram(pr);
    const buf = (name, data, k, dyn) => { const b = gl.createBuffer(), l = gl.getAttribLocation(pr, name); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, dyn ? gl.DYNAMIC_DRAW : gl.STATIC_DRAW); gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, k, gl.FLOAT, false, 0, 0); return b; };
    this.bp = buf("p", this.v, 3, true); this.bn = buf("n", this.nrm, 3, true);
    buf("tint", m.tint, 3); buf("ab", m.absolute, 1); buf("fade", m.fade, 1);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, m.triangles, gl.STATIC_DRAW);
    this.u = (n) => gl.getUniformLocation(pr, n);
    gl.enable(gl.DEPTH_TEST); gl.enable(gl.CULL_FACE);
  }

  camera(framing, W, H, base) { // same as camera() in motion.py
    const i = this.info;
    if (base?.focal && (framing === "Auto" || framing === "Same as input")) {
      const s = Math.min(W / base.size[0], H / base.size[1]);
      this.cam = { focal: base.focal * base.size[1] * s, W, H, move: base.move };
    } else {
      let [span, down] = i.framing[framing] || i.framing.Head;
      span = Math.max(span, (span * 0.92 * H) / W);
      this.cam = { focal: (H * i.distance) / span, W, H, move: [-i.centre[0], -i.centre[1] + down, -i.centre[2] - i.distance] };
    }
  }

  // pose = {face, points, head, eyes}; base = one frame of a captured motion (or null)
  pose(pose, base, keep = 1) { // keep = how much of the original expression stays
    const m = this.m, L = this.local, person = base?.person || this.person, src = person.base, J = person.joints, N3 = L.length;
    L.set(src);
    if (base) { const o = base.offset, k = base.scale * keep; for (let i = 0; i < N3; i++) L[i] += o[i] * k; }
    const addField = (id, w) => { if (id === undefined || !w) return; const f = m.field, o = id * N3, k = m.field_scale[id] * w; for (let i = 0; i < N3; i++) L[i] += f[o + i] * k; };
    for (const n in pose.face) addField(this.at[n], pose.face[n]);
    for (const n in pose.points) { addField(this.at[`@${n}.x`], pose.points[n][0]); addField(this.at[`@${n}.y`], pose.points[n][1]); }
    const B = base ? base.rotations : [I, I, I, I], h = pose.head, e = pose.eyes;
    const Rh = rot(h.turn || 0, h.nod || 0, h.tilt || 0), Re = rot(e.side || 0, e.up || 0, 0);
    const R = [B[0], mul(mul(mul(T3(B[0]), Rh), B[0]), B[1]), mul(Re, B[2]), mul(Re, B[3])];
    if (m.corrective) for (let j = 0; j < 4; j++) for (let k = 0; k < 9; k++) { const w = R[j][k] - I[k]; if (Math.abs(w) > 1e-5) { const o = (j * 9 + k) * N3, s = m.corrective_scale[j * 9 + k] * w; for (let i = 0; i < N3; i++) L[i] += m.corrective[o + i] * s; } }
    // skinning
    const jp = (j) => [J[j * 3], J[j * 3 + 1], J[j * 3 + 2]], mv = this.cam.move, sub = (a, b) => a.map((x, i) => x - b[i]), plus = (a, b) => a.map((x, i) => x + b[i]);
    const G0 = R[0], t0 = plus(jp(0), mv), G1 = mul(G0, R[1]), t1 = plus(app3(G0, sub(jp(1), jp(0))), t0);
    const G = [G0, G1, mul(G1, R[2]), mul(G1, R[3])], t = [t0, t1, plus(app3(G1, sub(jp(2), jp(1))), t1), plus(app3(G1, sub(jp(3), jp(1))), t1)];
    this.G = G; this.t = t; this.J = [0, 1, 2, 3].map(jp);
    const V = this.v, S = m.skin, n = this.n, c = G.map((g, j) => { const q = app3(g, this.J[j]); return t[j].map((x, i) => x - q[i]); });
    for (let i = 0, k = 0; i < n; i++, k += 3) {
      const x = L[k], y = L[k + 1], z = L[k + 2]; let a = 0, b = 0, d = 0;
      for (let j = 0; j < 4; j++) { const w = S[j * n + i]; if (!w) continue; const g = G[j], q = c[j]; a += w * (g[0] * x + g[1] * y + g[2] * z + q[0]); b += w * (g[3] * x + g[4] * y + g[5] * z + q[1]); d += w * (g[6] * x + g[7] * y + g[8] * z + q[2]); }
      V[k] = a; V[k + 1] = b; V[k + 2] = d;
    }
  }

  draw(style, background) {
    const { gl, v: V, nrm: N } = this, F = this.m.triangles, { focal, W, H } = this.cam;
    N.fill(0);
    for (let i = 0; i < F.length; i += 3) {
      const a = F[i] * 3, b = F[i + 1] * 3, c = F[i + 2] * 3, ux = V[b] - V[a], uy = V[b + 1] - V[a + 1], uz = V[b + 2] - V[a + 2], wx = V[c] - V[a], wy = V[c + 1] - V[a + 1], wz = V[c + 2] - V[a + 2];
      const x = uy * wz - uz * wy, y = uz * wx - ux * wz, z = ux * wy - uy * wx;
      N[a] += x; N[a + 1] += y; N[a + 2] += z; N[b] += x; N[b + 1] += y; N[b + 2] += z; N[c] += x; N[c + 1] += y; N[c + 2] += z;
    }
    for (let i = 0; i < N.length; i += 3) { const l = 1 / (Math.hypot(N[i], N[i + 1], N[i + 2]) || 1); N[i] *= l; N[i + 1] *= l; N[i + 2] *= l; }
    const bg = this.info.backgrounds[background] || this.info.backgrounds.Dark;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height); gl.clearColor(...bg, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.bp); gl.bufferSubData(gl.ARRAY_BUFFER, 0, V); gl.bindBuffer(gl.ARRAY_BUFFER, this.bn); gl.bufferSubData(gl.ARRAY_BUFFER, 0, N);
    gl.uniform2f(this.u("cam"), (2 * focal) / W, (2 * focal) / H); gl.uniform2f(this.u("zoom"), this.zoom.kx, this.zoom.ky); gl.uniform2f(this.u("off"), this.zoom.x, this.zoom.y); gl.uniform3f(this.u("base"), ...(this.info.styles[style] || this.info.styles.Grey)); gl.uniform3f(this.u("bg"), ...bg);
    gl.drawElements(gl.TRIANGLES, F.length, gl.UNSIGNED_INT, 0);
  }

  // What part of the picture the canvas shows: the face up close, or the whole picture. The output does not change.
  look(close) {
    const { focal, W, H } = this.cam, w = this.canvas.width, h = this.canvas.height; let k = Math.min(w / W, h / H), x = 0, y = 0;
    if (close) {
      const p = [this.t[1][0], this.t[1][1] + 0.062, this.t[1][2] + 0.08], z = -p[2];
      k = (0.62 * Math.min(w * 1.12, h)) / ((focal * 0.17) / z); x = (2 * focal * p[0]) / z / W; y = (2 * focal * p[1]) / z / H;
    }
    this.zoom = { k, kx: (k * W) / w, ky: (k * H) / h, x, y }; // k = canvas pixels for one pixel of the output
  }
  project([x, y, z]) { const { focal, W, H } = this.cam, o = this.zoom; return [0.5 + (o.kx * ((2 * focal * x) / -z / W - o.x)) / 2, 0.5 - (o.ky * ((2 * focal * y) / -z / H - o.y)) / 2]; } // 0..1 of the canvas
  frameBox() { const o = this.zoom, f = (a, k, c, s) => 0.5 + (s * k * (a - c)) / 2; return [f(-1, o.kx, o.x, 1), f(1, o.ky, o.y, -1), f(1, o.kx, o.x, 1), f(-1, o.ky, o.y, -1)]; } // the output picture on the canvas: left, top, right, bottom
  p68(i, A = this.v) { const { p68, p68w } = this.m, o = [0, 0, 0]; for (let k = 0; k < 3; k++) for (let c = 0; c < 3; c++) o[c] += A[p68[i * 3 + k] * 3 + c] * p68w[i * 3 + k]; return o; }
  mean(ids, A) { const o = [0, 0, 0]; for (const i of ids) this.p68(i, A).forEach((x, c) => (o[c] += x / ids.length)); return o; }
  handle(name) { return this.mean(this.info.handles[name]); }
  // how far (in picture units) a handle moves for 1 mm in x and in y
  reach(name) {
    const ids = this.info.handles[name], N3 = this.local.length, { focal, W, H } = this.cam, z = -this.handle(name)[2];
    return ["x", "y"].map((a) => {
      const id = this.at[`@${name}.${a}`], s = this.m.field_scale[id], d = this.mean(ids, this.m.field.subarray(id * N3, (id + 1) * N3)).map((q) => q * s), w = app3(this.G[1], d);
      return [(this.zoom.kx * focal * w[0]) / z / W, (-this.zoom.ky * focal * w[1]) / z / H];
    });
  }
  eye(j) { const p = this.t[j], f = app3(this.G[j], [0, 0, 0.0125]); return p.map((x, i) => x + f[i]); } // j = 2 or 3
  top() { const J = this.J[1], q = app3(this.G[1], [0 - J[0], 0.398 - J[1], 0.03 - J[2]]); return q.map((x, i) => x + this.t[1][i]); }
}

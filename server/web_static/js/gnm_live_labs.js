import { api, esc, toast } from './api.js';
import { S } from './state.js';
import { CV, modelsForKind } from './cv_util.js';

const VENDOR = '/vendor/gnm';
let scriptsPromise = null;

function loadScriptOnce(src) {
  return new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[src="${src}"]`);
    if (existing) {
      if (existing.dataset.loaded === '1') { resolve(); return; }
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener('error', () => reject(new Error('Failed to load ' + src)), { once: true });
      return;
    }
    const s = document.createElement('script');
    s.src = src;
    s.onload = () => { s.dataset.loaded = '1'; resolve(); };
    s.onerror = () => reject(new Error('Failed to load ' + src));
    document.head.appendChild(s);
  });
}

function ensureScripts(onStage) {
  if (!scriptsPromise) {
    scriptsPromise = (async () => {
      onStage('Loading Three.js WebGL engine…');
      await loadScriptOnce(`${VENDOR}/three.min.js`);
      await loadScriptOnce(`${VENDOR}/OrbitControls.js`);
      onStage('Loading GNM Head model & basis data…');
      await loadScriptOnce(`${VENDOR}/gnm_head_data.js`);
      onStage('Loading GNM Body v4 model & basis data…');
      await loadScriptOnce(`${VENDOR}/gnm_body_data.js`);
      onStage('Initializing real-time parametric solvers…');
      await loadScriptOnce(`${VENDOR}/gnm_head_widget.js`);
      await loadScriptOnce(`${VENDOR}/gnm_body_widget.js`);
    })().catch(err => { scriptsPromise = null; throw err; });
  }
  return scriptsPromise;
}

let cssInjected = false;
function ensureCss() {
  if (cssInjected || document.getElementById('gnm-live-labs-css')) { cssInjected = true; return; }
  cssInjected = true;
  const st = document.createElement('style');
  st.id = 'gnm-live-labs-css';
  st.textContent = `
.gnm-live-mount {
  --bg-surface: #ffffff; --bg-subtle: #f4f6fa; --bg-elevated: #ffffff;
  --border-color: #dde3ec; --border-strong: #c5d0df;
  --text-primary: #111827; --text-secondary: #4b5563; --text-muted: #6b7280;
  --accent: #2563eb; --accent-soft: rgba(37, 99, 235, 0.11);
}
.gnm-live-mount .gnm-s5-root, .gnm-live-mount .gb4-root {
  height: 100%; min-height: 0; border: none; border-radius: 0 0 12px 12px; box-shadow: none;
}
.gnm-live-mount .gnm-s5-viewport-col, .gnm-live-mount .gb4-vp { min-height: 0; }
.gnm-live-mount .gnm-s5-canvas-wrap, .gnm-live-mount .gb4-canvas-wrap { min-height: 0; }
.gnm-live-mount .gnm-s5-panel-col, .gnm-live-mount .gb4-panel { max-height: none; min-height: 0; overflow-y: auto; }
.gnm-lab-shell { border: 1px solid #dde3ec; border-radius: 13px; overflow: hidden; background: #fff; }
.gnm-lab-bar { background: #f8faff; border-bottom: 1px solid #e4ebf5; padding: 8px 12px; display: flex; flex-direction: column; gap: 7px; }
.gnm-lab-row { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; }
.gnm-lab-lbl { font-size: 11px; font-weight: 700; color: #475569; text-transform: uppercase; letter-spacing: .03em; margin-right: 3px; }
.gnm-rig-pill { font-size: 11px; font-weight: 600; color: #166534; background: #ecfdf3; border: 1px solid #bbf7d0; border-radius: 999px; padding: 3px 9px; }
.gnm-rig-pill.dirty { color: #92400e; background: #fffbeb; border-color: #fde68a; }
.gnm-tray { display: flex; gap: 9px; overflow-x: auto; padding: 9px 11px; background: #fbfcfe; border-top: 1px solid #e8eef7; min-height: 22px; align-items: center; }
.gnm-tray-empty { font-size: 11.5px; color: #7c8798; }
.gnm-tray-card { flex: 0 0 auto; width: 128px; background: #fff; border: 1px solid #dde5f0; border-radius: 9px; overflow: hidden; }
.gnm-tray-card img { width: 100%; height: 88px; object-fit: contain; background: #f1f5fb; display: block; }
.gnm-tray-cap { font-size: 10px; font-weight: 600; color: #334155; padding: 3px 6px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.gnm-tray-acts { display: flex; border-top: 1px solid #edf1f7; }
.gnm-tray-acts button { flex: 1; border: none; background: #fff; font-size: 10px; font-weight: 600; color: #1d4ed8; padding: 4px 2px; cursor: pointer; border-right: 1px solid #edf1f7; }
.gnm-tray-acts button:last-child { border-right: none; }
.gnm-tray-acts button:hover { background: #eff6ff; }
.gnm-lab-overlay { position: fixed; inset: 0; z-index: 1300; background: rgba(15,23,42,.28); display: flex; align-items: center; justify-content: center; }
.gnm-sheet-preview { background: #fff; border-radius: 14px; padding: 16px; max-width: min(1060px, 94vw); max-height: 90vh; overflow: auto; box-shadow: 0 20px 60px rgba(0,0,0,.25); }
.gnm-sheet-preview img { max-width: 100%; height: auto; border: 1px solid #e2e8f0; border-radius: 8px; display: block; margin: 10px 0; }
`;
  document.head.appendChild(st);
}

function b64FromDataUrl(u) {
  const i = u.indexOf(',');
  return i >= 0 ? u.slice(i + 1) : u;
}

function arrayBufToB64(buf) {
  const bytes = new Uint8Array(buf);
  let bin = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) bin += String.fromCharCode.apply(null, bytes.subarray(i, Math.min(bytes.length, i + step)));
  return btoa(bin);
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 3000);
}

function loadImg(url) {
  return new Promise((resolve, reject) => {
    const im = new Image();
    im.onload = () => resolve(im);
    im.onerror = () => reject(new Error('Could not decode rendered view'));
    im.src = url;
  });
}

function fmtSig(v) {
  return (v >= 0 ? '+' : '') + Number(v).toFixed(2) + 'σ';
}

function nonZeroIndices(arr, from, to, minAbs = 0.12) {
  const out = [];
  for (let i = from; i < to && i < (arr || []).length; i++) {
    if (Math.abs(Number(arr[i]) || 0) >= minAbs) out.push(i);
  }
  return out;
}

export function describeRig(variant, st) {
  const parts = [];
  if (variant === 'head') {
    const id = st.identity || [];
    const ex = st.expression || [];
    const pd = st.poseDeg || [];
    const headPcs = nonZeroIndices(id, 0, 5, 0.12);
    if (headPcs.length) parts.push('craniofacial identity shape ' + headPcs.map(i => `Head PC${i + 1} ${fmtSig(id[i])}`).join(', '));
    const teethPcs = nonZeroIndices(id, 5, 8, 0.12);
    if (teethPcs.length) parts.push('dental arch variation ' + teethPcs.map(i => `Teeth PC${i - 4} ${fmtSig(id[i])}`).join(', '));
    const eyeId = nonZeroIndices(id, 8, 10, 0.12);
    if (eyeId.length) parts.push('eyeball morphology ' + eyeId.map(i => `Eyeball PC${i - 7} ${fmtSig(id[i])}`).join(', '));

    const lEye = nonZeroIndices(ex, 0, 5, 0.12), rEye = nonZeroIndices(ex, 5, 10, 0.12), lowF = nonZeroIndices(ex, 10, 15, 0.12);
    if (lEye.length) parts.push('left eye/brow expression PCs (' + lEye.map(i => fmtSig(ex[i])).join(', ') + ')');
    if (rEye.length) parts.push('right eye/brow expression PCs (' + rEye.map(i => fmtSig(ex[i])).join(', ') + ')');
    if (lowF.length) parts.push('lower face, lips & jaw articulation PCs (' + lowF.map(i => fmtSig(ex[i])).join(', ') + ')');
    const tongue = nonZeroIndices(ex, 15, 20, 0.12);
    if (tongue.length) parts.push('tongue articulation (' + tongue.map(i => `T${i === 15 ? ' mean' : (i - 15)}` + ` ${fmtSig(ex[i])}`).join(', ') + ')');
    if (Math.abs(Number(ex[20]) || 0) >= 0.12) parts.push(`pupil dilation parameter ${fmtSig(ex[20])}`);

    const deg = (v) => `${Math.round(Math.abs(v))}°`;
    const yawPhrase = (v) => (v > 0 ? `turned ${deg(v)} toward viewer's right (subject's anatomical left)` : `turned ${deg(v)} toward viewer's left (subject's anatomical right)`);
    const pitchPhrase = (v) => (v > 0 ? `tilted down ${deg(v)}` : `lifted up ${deg(v)}`);
    if (Math.abs(pd[4] || 0) >= 1.5) parts.push(`head ${yawPhrase(pd[4])}`);
    if (Math.abs(pd[3] || 0) >= 1.5) parts.push(`chin ${pitchPhrase(pd[3])}`);
    if (Math.abs(pd[5] || 0) >= 1.5) parts.push(`head roll tilt ${pd[5] > 0 ? '+' : ''}${Math.round(pd[5])}°`);
    if (Math.abs(pd[1] || 0) >= 1.5 || Math.abs(pd[0] || 0) >= 1.5) parts.push(`neck rotation yaw ${Math.round(pd[1] || 0)}° pitch ${Math.round(pd[0] || 0)}°`);
    if (Math.abs(pd[7] || 0) >= 1.5 || Math.abs(pd[6] || 0) >= 1.5) parts.push(`eye gaze directed ${(pd[7] || 0) >= 0 ? "viewer's right" : "viewer's left"} and ${(pd[6] || 0) >= 0 ? 'downward' : 'upward'}`);
  } else {
    const id = st.identity || [];
    const ex = st.expression || [];
    const pv = st.poseVals || {};
    const boneNames = ['Spine Length', 'Neck Length', 'Shoulder Width', 'Upper Arm Length', 'Forearm Length', 'Hip Width', 'Thigh Length', 'Shin Length'];
    const boneBits = [];
    for (let i = 0; i < 8; i++) {
      const v = Number(id[8 + i]) || 0;
      if (Math.abs(v) >= 0.15) boneBits.push(`${boneNames[i]} ${v > 0 ? '+' : ''}${v.toFixed(1)}σ`);
    }
    if (boneBits.length) parts.push('body bone proportions: ' + boneBits.join(', '));
    const pcaBits = [];
    for (let i = 0; i < 8; i++) { const v = Number(id[i]) || 0; if (Math.abs(v) >= 0.2) pcaBits.push(`PCA${i + 1} ${v.toFixed(1)}σ`); }
    if (pcaBits.length) parts.push('skeletal PCA build ' + pcaBits.join(', '));
    const bodyD = [];
    for (let i = 0; i < 8; i++) { const v = Number(id[16 + i]) || 0; if (Math.abs(v) >= 0.2) bodyD.push(`body_${String(i).padStart(3, '0')} ${fmtSig(v)}`); }
    if (bodyD.length) parts.push('body soft-tissue build ' + bodyD.join(', '));
    const faceD = [];
    for (let i = 0; i < 10; i++) { const v = Number(id[24 + i]) || 0; if (Math.abs(v) >= 0.2) faceD.push(`face_${String(i).padStart(3, '0')} ${fmtSig(v)}`); }
    if (faceD.length) parts.push('facial identity deltas ' + faceD.join(', '));

    const poseLabels = {
      spine_yaw: 'torso twist', spine_pitch: 'torso bend', head_yaw: 'head yaw', head_pitch: 'head pitch', head_roll: 'head tilt',
      l_arm_lift: 'left arm raise', l_arm_fwd: 'left arm forward reach', l_elbow: 'left elbow flex', l_forearm_tw: 'left forearm twist',
      r_arm_lift: 'right arm raise', r_arm_fwd: 'right arm forward reach', r_elbow: 'right elbow flex', r_forearm_tw: 'right forearm twist',
      l_grip: 'left finger curl', r_grip: 'right finger curl', l_hip: 'left hip flex', l_knee: 'left knee flex', r_hip: 'right hip flex', r_knee: 'right knee flex',
    };
    const activePose = [];
    for (const [k, lbl] of Object.entries(poseLabels)) {
      const v = Number(pv[k]) || 0;
      if (Math.abs(v) >= 1) activePose.push(`${lbl} ${Math.round(v)}°`);
    }
    if (activePose.length) parts.push('posed body (' + activePose.join(', ') + ')'); else parts.push('relaxed neutral A-pose stance');

    const lEye = nonZeroIndices(ex, 0, 4, 0.15), lowF = nonZeroIndices(ex, 8, 13, 0.15);
    if (lEye.length) parts.push('eye/brow expression intensity ' + lEye.map(i => fmtSig(ex[i])).join(', '));
    if (lowF.length) parts.push('lower face expression ' + lowF.map(i => fmtSig(ex[i])).join(', '));
  }
  if (!parts.length) parts.push('neutral default proportions, relaxed natural expression and neutral pose');
  return parts.join('; ');
}

function buildGlb(md, materialBlue = false) {
  const pos = md.positions, norm = md.normals, tris = md.triangles, cols = md.colors;
  const vCount = pos.length / 3;
  const colArr = new Float32Array(vCount * 3);
  for (let i = 0; i < vCount * 3; i++) {
    if (cols && cols.length >= vCount * 3) colArr[i] = Math.pow(cols[i] / 255, 2.2);
    else colArr[i] = 1.0;
  }
  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < vCount; i++) {
    const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2];
    if (x < minX) minX = x; if (y < minY) minY = y; if (z < minZ) minZ = z;
    if (x > maxX) maxX = x; if (y > maxY) maxY = y; if (z > maxZ) maxZ = z;
  }
  const posBytes = vCount * 12, normBytes = vCount * 12, colBytes = vCount * 12, idxBytes = tris.length * 4;
  const binLen = posBytes + normBytes + colBytes + idxBytes;
  const json = {
    asset: { version: '2.0', generator: 'FLICKLONG GNM Parametric Studio (Google GNM, Apache-2.0)' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, name: md.name || 'gnm_model' }],
    materials: [{
      name: md.name || 'gnm_mat',
      pbrMetallicRoughness: {
        baseColorFactor: materialBlue ? [0.0319, 0.3276, 0.8388, 1.0] : [1, 1, 1, 1],
        metallicFactor: 0.03, roughnessFactor: 0.58,
      },
      doubleSided: true,
    }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1, COLOR_0: 2 }, indices: 3, material: 0, mode: 4 }] }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: vCount, type: 'VEC3', min: [minX, minY, minZ], max: [maxX, maxY, maxZ] },
      { bufferView: 1, componentType: 5126, count: vCount, type: 'VEC3' },
      { bufferView: 2, componentType: 5126, count: vCount, type: 'VEC3' },
      { bufferView: 3, componentType: 5125, count: tris.length, type: 'SCALAR' },
    ],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: posBytes },
      { buffer: 0, byteOffset: posBytes, byteLength: normBytes },
      { buffer: 0, byteOffset: posBytes + normBytes, byteLength: colBytes },
      { buffer: 0, byteOffset: posBytes + normBytes + colBytes, byteLength: idxBytes },
    ],
    buffers: [{ byteLength: binLen }],
  };
  let jsonStr = JSON.stringify(json);
  const enc = new TextEncoder();
  let jsonBytes = enc.encode(jsonStr);
  while (jsonBytes.length % 4 !== 0) {
    const next = new Uint8Array(jsonBytes.length + 1);
    next.set(jsonBytes, 0); next[next.length - 1] = 0x20;
    jsonBytes = next;
  }
  const binPad = (4 - (binLen % 4)) % 4;
  const total = 12 + 8 + jsonBytes.length + 8 + binLen + binPad;
  const out = new ArrayBuffer(total);
  const dv = new DataView(out);
  const u8 = new Uint8Array(out);
  dv.setUint32(0, 0x46546C67, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, total, true);
  dv.setUint32(12, jsonBytes.length, true);
  dv.setUint32(16, 0x4E4F534A, true);
  u8.set(jsonBytes, 20);
  const binStart = 20 + jsonBytes.length;
  dv.setUint32(binStart, binLen + binPad, true);
  dv.setUint32(binStart + 4, 0x004E4942, true);
  u8.set(new Uint8Array(pos.buffer, pos.byteOffset, pos.byteLength), binStart + 8);
  u8.set(new Uint8Array(norm.buffer, norm.byteOffset, norm.byteLength), binStart + 8 + posBytes);
  u8.set(new Uint8Array(colArr.buffer), binStart + 8 + posBytes + normBytes);
  u8.set(new Uint8Array(tris.buffer, tris.byteOffset, tris.byteLength), binStart + 8 + posBytes + normBytes + colBytes);
  return out;
}

function buildObj(md) {
  const pos = md.positions, norm = md.normals, tris = md.triangles;
  const vCount = pos.length / 3;
  const lines = [`# ${md.name} exported from FLICKLONG GNM Parametric Studio (Google GNM, Apache-2.0)`];
  for (let i = 0; i < vCount; i++) lines.push(`v ${pos[i * 3].toFixed(6)} ${pos[i * 3 + 1].toFixed(6)} ${pos[i * 3 + 2].toFixed(6)}`);
  for (let i = 0; i < vCount; i++) lines.push(`vn ${norm[i * 3].toFixed(4)} ${norm[i * 3 + 1].toFixed(4)} ${norm[i * 3 + 2].toFixed(4)}`);
  for (let i = 0; i < tris.length; i += 3) {
    const a = tris[i] + 1, b = tris[i + 1] + 1, c = tris[i + 2] + 1;
    lines.push(`f ${a}//${a} ${b}//${b} ${c}//${c}`);
  }
  return lines.join('\n');
}


const HEAD_EX_ITEMS = [
  { index: 0, label: 'L Eye PC 1 (Open +)', min: -3, max: 3 },
  { index: 1, label: 'L Eye PC 2 (Squint +)', min: -3, max: 3, partner: 5 },
  { index: 2, label: 'L Eye PC 3', min: -3, max: 3, partner: 6 },
  { index: 3, label: 'L Eye PC 4', min: -3, max: 3, partner: 7 },
  { index: 4, label: 'L Eye PC 5', min: -3, max: 3, partner: 8 },
  { index: 5, label: 'R Eye PC 1 (Wide +)', min: -3, max: 3, partner: 0 },
  { index: 6, label: 'R Eye PC 2 (Squint +)', min: -3, max: 3, partner: 1 },
  { index: 7, label: 'R Eye PC 3', min: -3, max: 3, partner: 2 },
  { index: 8, label: 'R Eye PC 4', min: -3, max: 3, partner: 3 },
  { index: 9, label: 'R Eye PC 5', min: -3, max: 3, partner: 4 },
  { index: 10, label: 'Lip Press / Chin Up (− = Jaw Open)', min: -3, max: 3 },
  { index: 11, label: 'Mouth Open Vertical (+)', min: -3, max: 3 },
  { index: 12, label: 'Lower Face PC 3', min: -3, max: 3 },
  { index: 13, label: 'Lower Face PC 4 (Chin Up)', min: -3, max: 3 },
  { index: 14, label: 'Mouth Width Pull (− widens)', min: -3, max: 3 },
  { index: 15, label: 'Tongue Mean (Comp 0)', min: -0.5, max: 1.5 },
  { index: 16, label: 'Tongue Protrude (PC 1)', min: -3, max: 3 },
  { index: 17, label: 'Tongue PC 2', min: -3, max: 3 },
  { index: 18, label: 'Tongue PC 3', min: -3, max: 3 },
  { index: 19, label: 'Tongue PC 4', min: -3, max: 3 },
  { index: 20, label: 'Pupil Dilation', min: -3, max: 3 },
];
const HEAD_POSE_ITEMS = [
  { index: 0, label: 'Neck Pitch', min: -25, max: 25, step: 0.5 },
  { index: 1, label: 'Neck Yaw', min: -35, max: 35, step: 0.5 },
  { index: 2, label: 'Neck Roll', min: -20, max: 20, step: 0.5 },
  { index: 3, label: 'Head Pitch (nod)', min: -30, max: 30, step: 0.5 },
  { index: 4, label: 'Head Yaw (turn)', min: -45, max: 45, step: 0.5 },
  { index: 5, label: 'Head Roll (tilt)', min: -25, max: 25, step: 0.5 },
  { index: 6, label: 'Left Eye Pitch', min: -25, max: 25, step: 0.5, partner: 8 },
  { index: 7, label: 'Left Eye Yaw', min: -35, max: 35, step: 0.5, partner: 9 },
  { index: 8, label: 'Right Eye Pitch', min: -25, max: 25, step: 0.5, partner: 6 },
  { index: 9, label: 'Right Eye Yaw', min: -35, max: 35, step: 0.5, partner: 7 },
];
const HEAD_ID_ITEMS = [
  { index: 0, label: 'Head Shape PC 1', min: -3, max: 3 }, { index: 1, label: 'Head Shape PC 2', min: -3, max: 3 },
  { index: 2, label: 'Head Shape PC 3', min: -3, max: 3 }, { index: 3, label: 'Head Shape PC 4', min: -3, max: 3 },
  { index: 4, label: 'Head Shape PC 5', min: -3, max: 3 }, { index: 5, label: 'Teeth PC 1', min: -3, max: 3 },
  { index: 6, label: 'Teeth PC 2', min: -3, max: 3 }, { index: 7, label: 'Teeth PC 3', min: -3, max: 3 },
  { index: 8, label: 'Eye Shape PC 1', min: -3, max: 3 }, { index: 9, label: 'Eye Shape PC 2', min: -3, max: 3 },
];

function exVec(pairs) {
  const a = new Array(21).fill(0);
  for (const [k, v] of pairs) a[k] = v;
  return a;
}

function headPresetGroups() {
  const sec3 = (typeof window !== 'undefined' && window.GNM_DATA && window.GNM_DATA.sec3Preset && Array.isArray(window.GNM_DATA.sec3Preset.expression))
    ? window.GNM_DATA.sec3Preset.expression.slice() : exVec([[11, 1.6]]);
  const exPresets = [
    ['Neutral Reset', []],
    ['Jaw Drop Open', [[10, -2.1]]],
    ['Lip Press Pucker', [[10, 1.4], [11, -1.3]]],
    ['Wide Mouth Pull', [[14, -2.0]]],
    ['Mouth Narrow Tense', [[11, 1.8], [14, 1.4]]],
    ['L Eye Squint', [[1, 1.9]]],
    ['R Eye Squint', [[6, 2.1]]],
    ['Both Eyes Squint', [[1, 1.9], [6, 2.1]]],
    ['Wide Alert Eyes', [[1, -1.4], [5, 1.6], [20, 1.0]]],
    ['Left Wink', [[1, 2.5]]],
    ['Right Wink', [[6, 2.6]]],
    ['Surprise Mix', [[1, -1.5], [5, 0.9], [10, -1.4]]],
    ['Squint + Pucker', [[1, 1.5], [6, 1.6], [10, 1.2], [11, -1.0]]],
    ['Dilated Pupils', [[20, 2.3]]],
    ['Pinpoint Pupils', [[20, -2.3]]],
    ['Official sec3 Tongue', sec3],
  ].map(([label, pairs]) => ({ label, ex: Array.isArray(pairs) && pairs.length === 21 && typeof pairs[0] === 'number' ? pairs.slice() : exVec(pairs) }));

  const posePresets = [
    ['Neutral Pose', {}],
    ['Pitch Down +20°', { 3: 20, 0: 8 }],
    ['Pitch Up −20°', { 3: -20, 0: -6 }],
    ['Turn Yaw +30°', { 4: 30, 1: 10 }],
    ['Turn Yaw −30°', { 4: -30, 1: -10 }],
    ['Tilt Roll +20°', { 5: 20, 2: 6 }],
    ['Tilt Roll −20°', { 5: -20, 2: -6 }],
    ['Gaze Yaw +24°', { 7: 24, 9: 24 }],
    ['Gaze Yaw −24°', { 7: -24, 9: -24 }],
    ['Gaze Pitch +16°', { 6: 16, 8: 16 }],
    ['Gaze Pitch −16°', { 6: -16, 8: -16 }],
    ['Head Turn + Pose', { 4: 24, 5: 10, 3: -8 }],
  ].map(([label, map]) => {
    const a = new Array(10).fill(0);
    for (const k of Object.keys(map)) a[Number(k)] = map[k];
    return { label, pose: a };
  });

  const idPresets = [
    ['Identity 0 (Neutral)', [0, 0, 0, 0, 0]],
    ['Head Shape A', [1.4, -0.8, 0.5, 0, 0]],
    ['Head Shape B', [-1.3, 0.9, -0.4, 0.5, 0]],
    ['Head Shape C', [0.6, 1.3, -0.9, -0.6, 0.4]],
    ['Head Shape D', [-0.8, -1.2, 1.1, 0.3, -0.5]],
    ['Eyes & Teeth Mix', [0.4, 0.3, -0.5, 0.2, 0]],
  ].map(([label, arr]) => ({ label, id: arr }));
  return { exPresets, posePresets, idPresets };
}

const BODY_XPRESETS = [
  ['A-Pose Neutral', {}],
  ['Hands Hips', { l_arm_lift: 22, r_arm_lift: 22, l_arm_fwd: 38, r_arm_fwd: 38, l_elbow: 96, r_elbow: 96 }],
  ['Arms Crossed', { l_arm_fwd: 62, r_arm_fwd: 62, l_elbow: 112, r_elbow: 112, l_arm_lift: 12, r_arm_lift: 12, l_forearm_tw: 45, r_forearm_tw: -45 }],
  ['Boxing Guard', { spine_yaw: 18, l_arm_fwd: 55, l_elbow: 105, l_arm_lift: 35, r_arm_fwd: 48, r_elbow: 112, r_arm_lift: 28, l_hip: 10, r_hip: -10, l_knee: 22, r_knee: 24, l_grip: 55, r_grip: 55 }],
  ['Sitting Chair', { spine_pitch: -8, l_hip: 72, r_hip: 72, l_knee: 88, r_knee: 88, l_arm_fwd: 35, r_arm_fwd: 35, l_elbow: 45, r_elbow: 45 }],
  ['Deep Squat', { spine_pitch: 28, l_hip: 68, r_hip: 68, l_knee: 105, r_knee: 105, l_arm_fwd: 52, r_arm_fwd: 52, l_elbow: 35, r_elbow: 35 }],
  ['Running Sprint', { spine_pitch: 14, l_arm_lift: -10, l_arm_fwd: -18, l_elbow: 95, r_arm_fwd: 52, r_elbow: 88, l_hip: -22, l_knee: 18, r_hip: 48, r_knee: 62, l_grip: 35, r_grip: 35 }],
  ['Reach High', { l_arm_lift: 92, l_arm_fwd: 20, l_elbow: 14, r_arm_lift: 88, r_arm_fwd: 15, r_elbow: 18, head_pitch: -18, spine_pitch: -8 }],
  ['Double Wave', { spine_yaw: 8, head_roll: 12, l_arm_lift: 76, l_arm_fwd: 18, l_elbow: 88, l_forearm_tw: 40, r_arm_lift: 74, r_arm_fwd: 14, r_elbow: 86, r_forearm_tw: -35 }],
  ['Thinker Chin', { head_pitch: 18, head_roll: -12, spine_pitch: 14, r_arm_fwd: 48, r_elbow: 118, r_forearm_tw: -30, l_arm_fwd: 35, l_elbow: 88 }],
  ['Walk Mid-Stride', { l_hip: 28, l_knee: 32, r_hip: -20, r_knee: 38, l_arm_fwd: -22, l_elbow: 28, r_arm_fwd: 28, r_elbow: 36, spine_yaw: 8 }],
  ['Lean Relaxed', { spine_yaw: -10, spine_pitch: 6, head_yaw: 14, l_arm_lift: 16, l_elbow: 40, r_arm_lift: -18, r_arm_fwd: 25, r_elbow: 72, r_hip: -12, r_knee: 20 }],
];

const BODY_POSE_ITEMS = [
  ['spine_yaw', 'Torso Twist', -45, 45], ['spine_pitch', 'Torso Bend', -25, 35], ['head_yaw', 'Head Yaw', -60, 60],
  ['head_pitch', 'Head Pitch', -35, 35], ['head_roll', 'Head Tilt', -30, 30],
  ['l_arm_lift', 'L Arm Raise', -45, 95], ['l_arm_fwd', 'L Arm Forward', -35, 85], ['l_elbow', 'L Elbow Flex', 0, 130], ['l_forearm_tw', 'L Forearm Twist', -85, 85],
  ['r_arm_lift', 'R Arm Raise', -45, 95], ['r_arm_fwd', 'R Arm Forward', -35, 85], ['r_elbow', 'R Elbow Flex', 0, 130], ['r_forearm_tw', 'R Forearm Twist', -85, 85],
  ['l_grip', 'L Finger Curl', -10, 75], ['r_grip', 'R Finger Curl', -10, 75],
  ['l_hip', 'L Hip Flex', -30, 75], ['l_knee', 'L Knee Flex', 0, 115], ['r_hip', 'R Hip Flex', -30, 75], ['r_knee', 'R Knee Flex', 0, 115],
];

function ensureExtraPanelCss() {
  if (document.getElementById('gnm-xpanel-css')) return;
  const st = document.createElement('style');
  st.id = 'gnm-xpanel-css';
  st.textContent = `
    .gnm-xpanel { border-top: 1px dashed #e2e8f0; padding: 6px 12px 7px; background: #fbfcff; }
    .gnm-x-tabs { display: flex; align-items: center; gap: 5px; flex-wrap: wrap; margin-bottom: 5px; }
    .gnm-x-tabs button { font-size: 11px; padding: 3px 9px; border-radius: 6px; border: 1px solid #dbe2ea; background: #fff; color: #334155; cursor: pointer; font-weight: 600; }
    .gnm-x-tabs button.is-on { background: #eff6ff; border-color: #93c5fd; color: #1d4ed8; }
    .gnm-x-chips { display: flex; flex-wrap: wrap; gap: 4px; max-height: 58px; overflow-y: auto; }
    .gnm-x-chip { font-size: 10.5px; font-weight: 600; padding: 3px 8px; border-radius: 999px; border: 1px solid #dbeafe; background: #ffffff; color: #1e40af; cursor: pointer; font-family: inherit; }
    .gnm-x-chip:hover { background: #eff6ff; border-color: #93c5fd; }
    .gnm-x-chip.is-picked { background: #dbeafe; border-color: #60a5fa; color: #1e3a8a; }
    .gnm-x-sliders { margin-top: 7px; max-height: 208px; overflow-y: auto; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 8px; padding: 7px 8px; }
    .gnm-x-sec-t { font-size: 10.5px; font-weight: 800; color: #475569; text-transform: uppercase; letter-spacing: 0.03em; margin: 6px 0 4px; }
    .gnm-x-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(205px, 1fr)); gap: 3px 12px; }
    .gnm-x-srow { display: flex; align-items: center; gap: 6px; font-size: 10.5px; color: #1e293b; min-width: 0; padding: 1px 2px; border-radius: 4px; }
    .gnm-x-srow:hover { background: #f8fafc; }
    .gnm-x-slbl { width: 112px; flex-shrink: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; cursor: pointer; font-weight: 500; }
    .gnm-x-srow input[type="range"] { flex: 1 1 auto; min-width: 40px; height: 12px; accent-color: #3b82f6; cursor: pointer; }
    .gnm-x-sval { width: 36px; text-align: right; font-weight: 700; color: #1d4ed8; font-size: 10px; flex-shrink: 0; }
  `;
  document.head.appendChild(st);
}

export function createGnmLiveLabs(hooks) {
  ensureCss();
  let headHandle = null, bodyHandle = null;
  let headHost = null, bodyHost = null;
  let headReady = null, bodyReady = null;
  const recent = { head: [], body: [] };
  const lastSavedJson = { head: '', body: '' };
  const dirtyAt = { head: 0, body: 0 };
  let saveInFlight = false;
  let charSeq = 0;
  let disposed = false;
  let pollTimer = null;

  const charKey = (cid) => (cid && String(cid).trim()) || '_default';
  const currentCid = () => charKey(hooks.getCharId());
  const getCharName = () => {
    const id = hooks.getCharId();
    const c = hooks.getChars().find(x => x.id === id);
    return (c && c.name) || 'GNM Character';
  };

  function setStatus(variant, text, dirty = false) {
    const host = variant === 'head' ? headHost : bodyHost;
    const el = host && host.querySelector(`[data-gnm-rig-status="${variant}"]`);
    if (el) { el.textContent = text; el.classList.toggle('dirty', dirty); }
  }

  function safeGetState(variant) {
    const h = variant === 'head' ? headHandle : bodyHandle;
    if (!h || !h.getState) return null;
    try { return h.getState(); } catch { return null; }
  }

  async function persistRigs(force = false) {
    if (saveInFlight) return;
    const headState = safeGetState('head');
    const bodyState = safeGetState('body');
    if (!headState && !bodyState) return;
    const hj = headState ? JSON.stringify(headState) : '';
    const bj = bodyState ? JSON.stringify(bodyState) : '';
    if (!force && (hj === lastSavedJson.head || !hj) && (bj === lastSavedJson.body || !bj)) return;
    saveInFlight = true;
    try {
      const payload = {};
      if (hj && (force || hj !== lastSavedJson.head)) payload.head_json = hj;
      if (bj && (force || bj !== lastSavedJson.body)) payload.body_json = bj;
      await api(`/api/v1/gnm/rigs/${encodeURIComponent(currentCid())}`, 'PUT', payload);
      lastSavedJson.head = hj || lastSavedJson.head;
      lastSavedJson.body = bj || lastSavedJson.body;
      dirtyAt.head = 0; dirtyAt.body = 0;
      setStatus('head', 'Rig saved · auto');
      setStatus('body', 'Rig saved · auto');
    } catch {
      setStatus('head', 'Rig save failed — retrying', true);
      setStatus('body', 'Rig save failed — retrying', true);
    } finally {
      saveInFlight = false;
    }
  }

  function tickAutosave() {
    if (disposed) return;
    for (const v of ['head', 'body']) {
      const st = safeGetState(v);
      if (!st) continue;
      const s = JSON.stringify(st);
      if (s !== lastSavedJson[v] && !dirtyAt[v]) dirtyAt[v] = Date.now();
    }
    for (const v of ['head', 'body']) {
      const host = v === 'head' ? headHost : bodyHost;
      const box = host && host.querySelector(`[data-gnm-xpanel="${v}"] [data-gnm-x-sliders]`);
      if (!box || box.style.display === 'none') continue;
      const st = safeGetState(v) || {};
      box.querySelectorAll('[data-gnm-xs]').forEach(inp => {
        if (document.activeElement === inp) return;
        const [kindK, idxK] = (inp.dataset.gnmXs || '').split(':');
        let val = 0;
        if (kindK === 'pd') val = (st.poseDeg || [])[Number(idxK)] || 0;
        else if (kindK === 'ex') val = (st.expression || [])[Number(idxK)] || 0;
        else if (kindK === 'id') val = (st.identity || [])[Number(idxK)] || 0;
        else if (kindK === 'pv') val = (st.poseVals || {})[idxK] || 0;
        if (Math.abs(Number(inp.value) - Number(val)) > 1e-6) {
          inp.value = val;
          const sv = box.querySelector(`[data-gnm-xsv="${CSS.escape(inp.dataset.gnmXs)}"]`);
          if (sv) sv.textContent = Number(val).toFixed(kindK === 'pd' ? 1 : (kindK === 'pv' ? 0 : 2));
        }
      });
    }
    const now = Date.now();
    if (((dirtyAt.head && now - dirtyAt.head > 800) || (dirtyAt.body && now - dirtyAt.body > 800)) && !saveInFlight) {
      persistRigs(false);
    }
  }

  async function applySavedToVariant(variant) {
    const key = currentCid();
    let raw = '{}';
    try {
      const pair = await api(`/api/v1/gnm/rigs/${encodeURIComponent(key)}`);
      raw = (variant === 'head' ? pair.head_json : pair.body_json) || '{}';
    } catch {}
    if (disposed || key !== currentCid()) return;
    let st = {}; try { st = JSON.parse(raw); } catch {}
    if (variant === 'head' && headHandle) {
      if (st && (st.identity || st.expression || st.poseDeg)) headHandle.setState(st);
      lastSavedJson.head = JSON.stringify(headHandle.getState());
      setStatus('head', 'Rig saved · auto');
    } else if (variant === 'body' && bodyHandle) {
      if (st && (st.identity || st.expression || st.poseVals)) bodyHandle.setState(st);
      lastSavedJson.body = JSON.stringify(bodyHandle.getState());
      setStatus('body', 'Rig saved · auto');
    }
  }

  async function applyCharRigsToLive(charId) {
    const key = charKey(charId);
    const seq = ++charSeq;
    let pair = { head_json: '{}', body_json: '{}' };
    try { pair = await api(`/api/v1/gnm/rigs/${encodeURIComponent(key)}`); } catch {}
    if (disposed || seq !== charSeq) return;
    if (headHandle) {
      let h = {}; try { h = JSON.parse(pair.head_json || '{}'); } catch {}
      if (h && (h.identity || h.expression || h.poseDeg)) headHandle.setState(h);
      else headHandle.resetAll(false);
      lastSavedJson.head = JSON.stringify(headHandle.getState());
      setStatus('head', 'Rig saved · auto');
    }
    if (bodyHandle) {
      let b = {}; try { b = JSON.parse(pair.body_json || '{}'); } catch {}
      if (b && (b.identity || b.expression || b.poseVals)) bodyHandle.setState(b);
      else bodyHandle.resetAll();
      lastSavedJson.body = JSON.stringify(bodyHandle.getState());
      setStatus('body', 'Rig saved · auto');
    }
  }

  function renderTray(variant) {
    const host = variant === 'head' ? headHost : bodyHost;
    if (!host) return;
    const el = host.querySelector(`[data-gnm-tray="${variant}"]`);
    if (!el) return;
    const items = recent[variant];
    if (!items.length) {
      el.innerHTML = `<span class="gnm-tray-empty">Captured views &amp; turnaround sheets appear here for this session — click any thumbnail to preview.</span>`;
      return;
    }
    el.innerHTML = items.map((it, i) => `
      <div class="gnm-tray-card">
        <img src="${esc(it.url)}" alt="${esc(it.label)}" data-gnm-preview="${i}" style="cursor:zoom-in">
        <div class="gnm-tray-cap" title="${esc(it.label)}">${esc(it.label)}</div>
        <div class="gnm-tray-acts">
          <button type="button" data-gnm-tgen="${i}" title="Use this reference in Image Generator">Gen</button>
          <button type="button" data-gnm-tplace="${i}" title="Place on current canvas">Canvas</button>
          <button type="button" data-gnm-tdl="${i}" title="Download PNG">Save</button>
        </div>
      </div>`).join('');
    el.querySelectorAll('[data-gnm-preview]').forEach(img => {
      img.onclick = () => openSheetPreview(items[Number(img.dataset.gnmPreview)]);
    });
    el.querySelectorAll('[data-gnm-tgen]').forEach(b => { b.onclick = () => useItemsInGenerator([items[Number(b.dataset.tgen)]]); });
    el.querySelectorAll('[data-gnm-tplace]').forEach(b => { b.onclick = () => placeItemsOnCanvas([items[Number(b.dataset.tplace)]]); });
    el.querySelectorAll('[data-gnm-tdl]').forEach(b => {
      b.onclick = () => {
        const it = items[Number(b.dataset.tdl)];
        const a = document.createElement('a'); a.href = it.url; a.download = `${it.label.replace(/[^a-zA-Z0-9_-]+/g, '_')}.png`; document.body.appendChild(a); a.click(); a.remove();
      };
    });
  }

  function openSheetPreview(it) {
    if (!it) return;
    const wrap = document.createElement('div');
    wrap.className = 'gnm-lab-overlay';
    wrap.innerHTML = `<div class="gnm-sheet-preview">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px">
        <b>${esc(it.label)}</b>
        <span style="display:flex;gap:6px">
          <a class="btn sm" href="${esc(it.url)}" download style="text-decoration:none">Download PNG</a>
          <button type="button" class="btn sm" data-close-sheet>Close</button>
        </span>
      </div>
      <img src="${esc(it.url)}" alt="${esc(it.label)}">`;
    wrap.onclick = (e) => { if (e.target === wrap || e.target.closest('[data-close-sheet]')) wrap.remove(); };
    document.body.appendChild(wrap);
  }

  async function postCapture(variant, dataUrl, label, kind, saveRef) {
    const cid = hooks.getCharId();
    const res = await api('/api/v1/gnm/captures', 'POST', {
      character_id: cid || '', kind, label, data_b64: b64FromDataUrl(dataUrl), save_ref: !!cid && saveRef !== false,
    });
    const item = { url: res.image_url, label, prompt: describeRig(variant, safeGetState(variant) || {}), refId: res.ref_id || '', kind, isTurnaround: kind === 'character_sheet' || kind === 'expression_sheet' };
    recent[variant].unshift(item);
    if (recent[variant].length > 18) recent[variant].pop();
    renderTray(variant);
    return item;
  }

  function headViewPreset(name) {
    const cd = (window.GNM_DATA && window.GNM_DATA.coordinateConvention) || {};
    const c = cd.templateCenter || [0, 0.236, 0.027];
    const t = [c[0], c[1] - 0.004, c[2]];
    const d = 0.80;
    const angles = { front: 0, three_q_l: Math.PI / 4, three_q_r: -Math.PI / 4, profile_l: Math.PI / 2, profile_r: -Math.PI / 2 };
    const az = angles[name] ?? 0;
    return { pos: [t[0] + d * Math.sin(az), t[1] + 0.015, t[2] + d * Math.cos(az)], target: t };
  }

  async function renderTurnaround(variant) {
    const handle = variant === 'head' ? headHandle : bodyHandle;
    if (!handle || !handle.capture) return;
    const btn = (variant === 'head' ? headHost : bodyHost).querySelector(`[data-gnm-act="turnaround"]`);
    if (btn) { btn.disabled = true; btn.textContent = 'Rendering views…'; }
    try {
      const cw = document.createElement('canvas');
      const ctx = cw.getContext('2d');
      if (variant === 'head') {
        const views = [
          { label: 'Front', az: 0 }, { label: '3/4 Left', az: Math.PI / 4 }, { label: 'Profile Left', az: Math.PI / 2 },
          { label: 'Back', az: Math.PI }, { label: 'Profile Right', az: -Math.PI / 2 }, { label: '3/4 Right', az: -Math.PI / 4 },
        ];
        const cellW = 560, cellH = 640, cols = 3, rows = 2, headerH = 76;
        cw.width = cellW * cols; cw.height = headerH + cellH * rows + 14;
        ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, cw.width, cw.height);
        ctx.fillStyle = '#0f172a'; ctx.font = 'bold 30px system-ui, sans-serif';
        ctx.fillText(`${getCharName()} — GNM 3D Head Turnaround`, 28, 48);
        for (let i = 0; i < views.length; i++) {
          const az = views[i].az, r = 0.80;
          const pos = [r * Math.sin(az), 0.252, 0.027 + r * Math.cos(az)];
          const target = [0, 0.232, 0.027];
          const url = handle.capture({ width: cellW, height: cellH - 34, pos, target, background: '#ffffff' });
          const img = await loadImg(url);
          const cx = (i % cols) * cellW, cy = headerH + Math.floor(i / cols) * cellH;
          ctx.drawImage(img, cx, cy, cellW, cellH - 34);
          ctx.fillStyle = '#1e293b'; ctx.font = 'bold 22px system-ui, sans-serif';
          ctx.textAlign = 'center'; ctx.fillText(views[i].label, cx + cellW / 2, cy + cellH - 9); ctx.textAlign = 'left';
          ctx.strokeStyle = '#e2e8f0'; ctx.strokeRect(cx + 4, cy + 2, cellW - 8, cellH - 8);
        }
      } else {
        const views = [
          { label: 'Front', az: 0 }, { label: '3/4 Left', az: Math.PI / 4 }, { label: 'Left Side', az: Math.PI / 2 },
          { label: 'Back', az: Math.PI }, { label: 'Right Side', az: -Math.PI / 2 }, { label: '3/4 Right', az: -Math.PI / 4 },
        ];
        const cellW = 420, cellH = 740, headerH = 72;
        cw.width = cellW * views.length; cw.height = headerH + cellH + 12;
        ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, cw.width, cw.height);
        ctx.fillStyle = '#0f172a'; ctx.font = 'bold 28px system-ui, sans-serif';
        ctx.fillText(`${getCharName()} — GNM 3D Body Turnaround`, 24, 45);
        const target = [0, 0.92, 0.02], r = 4.25;
        for (let i = 0; i < views.length; i++) {
          const az = views[i].az;
          const pos = [r * Math.sin(az), 0.98, 0.02 + r * Math.cos(az)];
          const url = handle.capture({ width: cellW, height: cellH - 34, pos, target, background: '#ffffff' });
          const img = await loadImg(url);
          const cx = i * cellW;
          ctx.drawImage(img, cx, headerH, cellW, cellH - 34);
          ctx.fillStyle = '#1e293b'; ctx.font = 'bold 20px system-ui, sans-serif';
          ctx.textAlign = 'center'; ctx.fillText(views[i].label, cx + cellW / 2, headerH + cellH - 8); ctx.textAlign = 'left';
          ctx.strokeStyle = '#e2e8f0'; ctx.strokeRect(cx + 3, headerH + 2, cellW - 6, cellH - 8);
        }
      }
      const dataUrl = cw.toDataURL('image/png');
      const isHead = variant === 'head';
      const item = await postCapture(variant, dataUrl, isHead ? 'GNM Head Turnaround' : 'GNM Body Turnaround', isHead ? 'expression_sheet' : 'character_sheet', true);
      toast(`6-view turnaround sheet saved${item.refId ? ` to ${getCharName()}'s references` : ' to project media'}`);
    } catch (e) {
      toast(e.message || 'Turnaround render failed', true, 4500);
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = 'Turnaround Sheet (6 views)'; }
    }
  }

  async function captureCurrent(variant) {
    const handle = variant === 'head' ? headHandle : bodyHandle;
    if (!handle || !handle.capture) return null;
    const isHead = variant === 'head';
    const url = handle.capture({ width: isHead ? 1000 : 900, height: isHead ? 1050 : 1200, background: '#ffffff' });
    const st = safeGetState(variant) || {};
    let tag = 'Custom View';
    if (isHead) {
      const pd = st.poseDeg || [];
      const y = Math.round(pd[4] || 0), p = Math.round(pd[3] || 0);
      tag = `${Math.abs(y) >= 2 ? `Yaw ${y}` : ''} ${Math.abs(p) >= 2 ? `Pitch ${p}` : ''}`.trim() || 'Front';
    } else {
      const pv = st.poseVals || {};
      const active = Object.keys(pv).filter(k => Math.abs(Number(pv[k]) || 0) > 0).length;
      tag = active ? `${active} pose controls` : 'Neutral pose';
    }
    return postCapture(variant, url, `GNM ${isHead ? 'Head' : 'Body'} · ${tag}`, isHead ? 'face_closeup' : 'body', true);
  }

  async function placeItemsOnCanvas(items) {
    if (!items || !items.length) return null;
    const cid = await hooks.targetCanvasId();
    if (!cid) { toast('Open a scene canvas or design board first so the reference has a canvas to land on', true, 4800); return null; }
    const d = await api(`/api/v1/canvases/${encodeURIComponent(cid)}`);
    const existing = (d.nodes || []).filter(n => n.kind !== 'section');
    let baseX = existing.length ? Math.min(...existing.map(n => Number(n.x) || 0)) : 0;
    let baseY = existing.length ? Math.max(...existing.map(n => (Number(n.y) || 0) + (Number(n.h) || 250))) + 90 : 80;
    const cardOps = [];
    const nodeIds = [];
    items.forEach((it, i) => {
      const found = existing.find(n => n.kind === 'image_ref' && n.ref_id === it.url);
      if (found) { nodeIds.push(found.id); return; }
      const id = `nd_gnmc_${Math.random().toString(36).slice(2, 9)}_${i}`;
      nodeIds.push(id);
      cardOps.push({
        op: 'add', id, kind: 'image_ref', ref_id: it.url, title: it.label,
        body: it.prompt || it.label, x: Math.round(baseX + (nodeIds.length - 1) * 410), y: Math.round(baseY), w: 370, h: 310,
      });
    });
    if (cardOps.length) await api(`/api/v1/canvases/${encodeURIComponent(cid)}/batch`, 'POST', { base_rev: -1, ops: cardOps });
    if (CV.hooks.loadCanvasData) await CV.hooks.loadCanvasData({ quiet: true }).catch(() => {});
    if (CV.hooks.syncAll) CV.hooks.syncAll();
    window.dispatchEvent(new CustomEvent('flick:refresh-canvas'));
    return { cid, nodeIds };
  }

  async function useItemsInGenerator(items) {
    const list = (items || []).filter(Boolean).slice(0, 6);
    if (!list.length) return;
    try {
      const placed = await placeItemsOnCanvas(list);
      if (!placed) return;
      const promptText = list.length === 1 && list[0].isTurnaround
        ? `Character reference sheet for ${getCharName()}: ${list[0].prompt}. Preserve exact face, head and body proportions across all views.`
        : `3D parametric reference guide (${getCharName()}): ${list.map(t => t.prompt).join(' | ')}. Keep character identity and facial/body geometry strictly consistent with the 3D reference.`;
      const editM = modelsForKind('frame').find(m => m.max_identity_refs > 0 && m.available) || modelsForKind('frame').find(m => m.max_identity_refs > 0);
      const ph = await api('/api/v1/generations/placeholder', 'POST', {
        project_id: S.projectId, canvas_id: placed ? placed.cid : '', kind: 'frame', model: editM ? editM.id : '', provider: editM ? editM.provider : '',
        title: `GNM 3D · ${getCharName()}`, prompt: promptText, aspect_ratio: list.length === 1 && list[0].isTurnaround ? '16:9' : '1:1',
      });
      if (ph && ph.node_id) {
        if (placed && placed.cid) {
          const cd = await api(`/api/v1/canvases/${encodeURIComponent(placed.cid)}`).catch(() => null);
          const nodes = (cd && cd.nodes) || [];
          const edgeOps = [];
          list.forEach((t, i) => {
            const card = nodes.find(n => n.kind === 'image_ref' && n.ref_id === t.url);
            if (card) edgeOps.push({ op: 'edge_add', id: `e_gnmc_${Date.now()}_${i}_${Math.random().toString(36).slice(2, 5)}`, src_id: card.id, dst_id: ph.node_id, role: 'identity', label: '' });
          });
          if (edgeOps.length) await api(`/api/v1/canvases/${encodeURIComponent(placed.cid)}/batch`, 'POST', { base_rev: -1, ops: edgeOps }).catch(() => {});
          if (CV.hooks.loadCanvasData) await CV.hooks.loadCanvasData({ quiet: true }).catch(() => {});
          if (CV.hooks.syncAll) CV.hooks.syncAll();
          window.dispatchEvent(new CustomEvent('flick:refresh-canvas'));
        }
        const onCanvas = S.tab === 'canvas' || (S.tab === 'design' && S.designBoardCtx);
        if (onCanvas) {
          hooks.closeOverlay('used-in-gen');
          const { openImagePanel } = await import('./cv_imgpanel.js');
          openImagePanel({ nodeId: ph.node_id, initialRefs: list.map(t => ({ path: t.url, role: 'character', img: t.url, title: t.label })) });
          setTimeout(() => {
            const ta = document.querySelector('#cv-imgpanel #cs-ig-prompt');
            if (ta) { ta.value = promptText; ta.dispatchEvent(new Event('input', { bubbles: true })); }
          }, 250);
          toast('3D reference attached to Image Generator — review prompt & click Run');
        } else {
          toast('Placed 3D reference and linked Image Generator node on canvas');
        }
      }
    } catch (e) { toast(e.message || 'Could not open generator with 3D reference', true, 4800); }
  }

  function labBarHtml(variant) {
    const isHead = variant === 'head';
    const chars = hooks.getChars();
    const cur = hooks.getCharId();
    const opts = chars.map(c => `<option value="${esc(c.id)}" ${c.id === cur ? 'selected' : ''}>${esc(c.name)}</option>`).join('') || '<option value="">Default (no character)</option>';
    const chips = isHead ? `
        <span class="gnm-lab-lbl">Camera</span>
        <button type="button" class="btn sm" data-gnm-cam="front">Front</button>
        <button type="button" class="btn sm" data-gnm-cam="three_q_l">3/4 L</button>
        <button type="button" class="btn sm" data-gnm-cam="three_q_r">3/4 R</button>
        <button type="button" class="btn sm" data-gnm-cam="profile_l">Profile L</button>
        <button type="button" class="btn sm" data-gnm-cam="profile_r">Profile R</button>
        <span style="flex:1"></span>
        <button type="button" class="btn sm" data-gnm-tool="rand-face">Randomize Identity</button>
        <button type="button" class="btn sm ghost" data-gnm-tool="reset">Reset All</button>`
      : `
        <span class="gnm-lab-lbl">Pose Presets</span>
        <button type="button" class="btn sm" data-gnm-pose="apose">A-Pose</button>
        <button type="button" class="btn sm" data-gnm-pose="tpose">T-Pose</button>
        <button type="button" class="btn sm" data-gnm-pose="wave">Wave</button>
        <button type="button" class="btn sm" data-gnm-pose="stride">Stride</button>
        <span style="flex:1"></span>
        <button type="button" class="btn sm" data-gnm-tool="rand-body">Randomize Build</button>
        <button type="button" class="btn sm ghost" data-gnm-tool="reset">Reset All</button>`;
    return `
      <div class="gnm-lab-bar">
        <div class="gnm-lab-row">
          <span class="gnm-lab-lbl">Character</span>
          <select class="sel" style="min-width:180px;max-width:260px" data-gnm-char-sel>${opts}</select>
          <span class="gnm-rig-pill" data-gnm-rig-status="${variant}">Rig auto-save on</span>
          <span style="font-size:11.5px;color:#64748b">Double-click any slider to reset to 0 · drag model to orbit · scroll to zoom</span>
        </div>
        <div class="gnm-lab-row">${chips}</div>
        ${extraPanelHtml(variant)}
        <div class="gnm-lab-row">
          <span class="gnm-lab-lbl">Export &amp; Flow</span>
          <button type="button" class="btn sm primary" data-gnm-act="capture">Capture to Character Refs</button>
          <button type="button" class="btn sm" data-gnm-act="turnaround">Turnaround Sheet (6 views)</button>
          <button type="button" class="btn sm" data-gnm-act="use-gen">Use in Image Generator</button>
          <button type="button" class="btn sm" data-gnm-act="place">Place on Canvas</button>
          <span style="flex:1"></span>
          <button type="button" class="btn sm" data-gnm-act="glb">Export .glb</button>
          <button type="button" class="btn sm" data-gnm-act="obj">Export .obj</button>
          <button type="button" class="btn sm" data-gnm-act="stage3d">Send to 3D Stage</button>
        </div>
      </div>
      <div class="gnm-live-mount" style="height:min(660px, calc(100vh - 350px)); min-height:500px" data-gnm-mount="${variant}"></div>
      <div class="gnm-tray" data-gnm-tray="${variant}"></div>`;
  }

  function extraPanelHtml(variant) {
    const isHead = variant === 'head';
    return `<div class="gnm-xpanel" data-gnm-xpanel="${variant}">
      <div class="gnm-x-tabs">
        <span class="gnm-lab-lbl" style="font-size:11px;color:#475569;font-weight:700">More presets:</span>
        ${isHead ? `<button type="button" class="is-on" data-gnm-xtab="ex">Expressions (16)</button>
        <button type="button" data-gnm-xtab="gaze">Gaze &amp; Head (12)</button>
        <button type="button" data-gnm-xtab="build">Identity Shape (6)</button>` : `<button type="button" class="is-on" data-gnm-xtab="pose">Body Pose Recipes (12)</button>`}
        <button type="button" data-gnm-x-sliders-btn style="margin-left:auto;background:#f0f9ff;border-color:#bae6fd;color:#0369a1">Show Extra Sliders ▾</button>
      </div>
      <div class="gnm-x-chips" data-gnm-x-chips></div>
      <div class="gnm-x-sliders" data-gnm-x-sliders style="display:none"></div>
    </div>`;
  }

  function bindExtraPanel(variant, wrap) {
    const host = wrap.querySelector(`[data-gnm-xpanel="${variant}"]`);
    if (!host) return;
    ensureExtraPanelCss();
    const isHead = variant === 'head';
    let tab = isHead ? 'ex' : 'pose';
    let slidersOpen = false;
    const groups = isHead ? headPresetGroups() : null;
    const chipsHost = host.querySelector('[data-gnm-x-chips]');
    const slidersHost = host.querySelector('[data-gnm-x-sliders]');
    const slBtn = host.querySelector('[data-gnm-x-sliders-btn]');

    const handle = () => (isHead ? headHandle : bodyHandle);
    const markDirty = () => { dirtyAt[variant] = Date.now() - 1000; };

    function renderChips() {
      let items = [];
      if (isHead) {
        items = tab === 'ex' ? groups.exPresets : (tab === 'gaze' ? groups.posePresets : groups.idPresets);
      } else {
        items = BODY_XPRESETS.map(([label, map]) => ({ label, poseMap: map }));
      }
      chipsHost.innerHTML = items.map((it, i) => `<button type="button" class="gnm-x-chip" data-gnm-xchip="${i}" title="Apply preset: ${esc(it.label)}">${esc(it.label)}</button>`).join('');
      chipsHost.querySelectorAll('[data-gnm-xchip]').forEach(btn => {
        btn.onclick = () => {
          const h = handle();
          if (!h) return;
          const it = items[Number(btn.dataset.gnmXchip)];
          if (!it) return;
          if (isHead) {
            const st = h.getState();
            if (it.ex) {
              // Expression presets set their expression vector; wink/asymmetric presets need mirror off so one eye stays open
              const asym = it.label === 'Left Wink' || it.label === 'Right Wink' || it.label === 'Surprise Mix';
              const patch = { expression: it.ex.slice() };
              if (asym) patch.mirrorEyes = false;
              h.setState(patch);
            } else if (it.pose) {
              const pd = Array.from(st.poseDeg || [0,0,0,0,0,0,0,0,0,0]);
              const isPureGaze = it.label.indexOf('Gaze ') === 0;
              const nextPd = pd.slice();
              if (isPureGaze) {
                // Gaze preset only overwrites eye indices 6..9 so head pose stays
                for (let k = 6; k < 10; k++) nextPd[k] = it.pose[k];
              } else {
                for (let k = 0; k < 10; k++) nextPd[k] = it.pose[k];
              }
              h.setState({ poseDeg: nextPd, coupleGaze: true });
            } else if (it.id) {
              const id = Array.from(st.identity || []);
              for (let k = 0; k < it.id.length && k < 5; k++) id[k] = it.id[k];
              h.setState({ identity: id });
            }
          } else if (it.poseMap) {
            h.setState({ poseVals: Object.assign({}, it.poseMap) });
          }
          chipsHost.querySelectorAll('.gnm-x-chip').forEach(b => b.classList.remove('is-picked'));
          btn.classList.add('is-picked');
          if (h.renderNow) h.renderNow();
          markDirty();
        };
      });
    }

    function sliderRowsFor(variantKey) {
      const rows = [];
      const pushRow = (key, label, min, max, step, val, title) => rows.push({ key, label, min, max, step, val, title: title || label });
      if (variantKey === 'head') {
        const st = (headHandle && headHandle.getState()) || {};
        const ex = st.expression || new Array(21).fill(0);
        const pd = st.poseDeg || new Array(10).fill(0);
        const idn = st.identity || new Array(10).fill(0);
        return [
          { title: 'Head, Neck & Eye Gaze (degrees)', items: HEAD_POSE_ITEMS.map(it => ({ key: `pd:${it.index}`, label: it.label, min: it.min, max: it.max, step: it.step, val: pd[it.index] || 0 })) },
          { title: 'Eye Region PCs', items: HEAD_EX_ITEMS.filter(x => x.index < 10).map(it => ({ key: `ex:${it.index}`, label: it.label, min: it.min, max: it.max, step: 0.05, val: ex[it.index] || 0 })) },
          { title: 'Mouth, Jaw & Lower Face PCs', items: HEAD_EX_ITEMS.filter(x => x.index >= 10 && x.index < 15).map(it => ({ key: `ex:${it.index}`, label: it.label, min: it.min, max: it.max, step: 0.05, val: ex[it.index] || 0 })) },
          { title: 'Tongue & Pupil PCs', items: HEAD_EX_ITEMS.filter(x => x.index >= 15).map(it => ({ key: `ex:${it.index}`, label: it.label, min: it.min, max: it.max, step: 0.05, val: ex[it.index] || 0 })) },
          { title: 'Head / Teeth / Eye Identity PCs', items: HEAD_ID_ITEMS.map(it => ({ key: `id:${it.index}`, label: it.label, min: it.min, max: it.max, step: 0.05, val: idn[it.index] || 0 })) },
        ];
      }
      const st = (bodyHandle && bodyHandle.getState()) || {};
      const pv = st.poseVals || {};
      const idb = st.identity || [];
      const secs = [{ title: 'All 19 Pose Joint Sliders (one flat cross-group panel)', items: BODY_POSE_ITEMS.map(([key, label, min, max]) => ({ key: `pv:${key}`, label, min, max, step: 1, val: Number(pv[key]) || 0 })) }];
      if (idb.length) {
        const items = [];
        for (let i = 0; i < Math.min(idb.length, 16); i++) items.push({ key: `id:${i}`, label: `Build Identity PC ${i + 1}`, min: -2, max: 2, step: 0.05, val: Number(idb[i]) || 0 });
        if (items.length) secs.push({ title: 'Body Build Identity PCs', items });
      }
      return secs;
    }

    function renderSliders() {
      if (!slidersOpen) { slidersHost.style.display = 'none'; return; }
      slidersHost.style.display = 'block';
      const secs = sliderRowsFor(variant);
      slidersHost.innerHTML = secs.map(sec => `<div class="gnm-x-sec-t">${esc(sec.title)}</div><div class="gnm-x-grid">${sec.items.map(r => `
        <div class="gnm-x-srow" title="${esc(r.title)} (double-click to reset)">
          <span class="gnm-x-slbl" data-gnm-xreset="${esc(r.key)}">${esc(r.label)}</span>
          <input type="range" min="${r.min}" max="${r.max}" step="${r.step}" value="${Number(r.val || 0).toFixed(2)}" data-gnm-xs="${esc(r.key)}">
          <b class="gnm-x-sval" data-gnm-xsv="${esc(r.key)}">${(Number(r.val) || 0).toFixed(r.step < 0.1 ? 2 : (r.step < 1 ? 1 : 0))}</b>
        </div>`).join('')}</div>`).join('');

      const applyKey = (key, rawVal, silentInput) => {
        const h = handle();
        if (!h) return;
        const val = Number(rawVal) || 0;
        const [kindK, idxK] = key.split(':');
        const st = h.getState();
        const patch = {};
        if (isHead) {
          if (kindK === 'pd') {
            const a = Array.from(st.poseDeg || []);
            const idx = Number(idxK); a[idx] = val;
            if (st.coupleGaze !== false && idx >= 6) {
              const partnerMap = { 6: 8, 7: 9, 8: 6, 9: 7 };
              a[partnerMap[idx]] = val;
            }
            patch.poseDeg = a;
          } else if (kindK === 'ex') {
            const a = Array.from(st.expression || []); const idx = Number(idxK); a[idx] = val;
            if (st.mirrorEyes && idx < 10) {
              const it = HEAD_EX_ITEMS[idx];
              if (it && typeof it.partner === 'number') a[it.partner] = val;
            }
            patch.expression = a;
          } else if (kindK === 'id') {
            const a = Array.from(st.identity || []); a[Number(idxK)] = val; patch.identity = a;
          }
        } else {
          if (kindK === 'pv') {
            patch.poseVals = Object.assign({}, st.poseVals || {}, { [idxK]: val });
          } else if (kindK === 'id') {
            const a = Array.from(st.identity || []); a[Number(idxK)] = val; patch.identity = a;
          }
        }
        h.setState(patch);
        markDirty();
        const svalEl = slidersHost.querySelector(`[data-gnm-xsv="${CSS.escape(key)}"]`);
        if (svalEl) {
          const step = key.startsWith('pd:') ? 0.5 : (key.startsWith('pv:') ? 1 : 0.05);
          svalEl.textContent = val.toFixed(step < 0.1 ? 2 : (step < 1 ? 1 : 0));
        }
        if (silentInput) silentInput.value = val;
      };

      slidersHost.querySelectorAll('[data-gnm-xs]').forEach(inp => {
        inp.addEventListener('input', () => applyKey(inp.dataset.gnmXs, inp.value, null));
      });
      slidersHost.querySelectorAll('[data-gnm-xreset]').forEach(lbl => {
        lbl.ondblclick = () => {
          const key = lbl.dataset.gnmXreset;
          const inp = slidersHost.querySelector(`[data-gnm-xs="${CSS.escape(key)}"]`);
          applyKey(key, 0, inp);
          if (inp) inp.value = 0;
        };
      });
    }

    host.querySelectorAll('[data-gnm-xtab]').forEach(b => {
      b.onclick = () => {
        tab = b.dataset.gnmXtab;
        host.querySelectorAll('[data-gnm-xtab]').forEach(x => x.classList.toggle('is-on', x === b));
        renderChips();
      };
    });
    slBtn.onclick = () => {
      slidersOpen = !slidersOpen;
      slBtn.textContent = slidersOpen ? 'Hide Extra Sliders ▴' : 'Show Extra Sliders ▾';
      slBtn.classList.toggle('is-on', slidersOpen);
      renderSliders();
    };
    renderChips();
  }

  function bindBar(variant, wrap) {
    const isHead = variant === 'head';
    const sel = wrap.querySelector('[data-gnm-char-sel]');
    sel.onchange = () => {
      persistRigs(true);
      hooks.setCharId(sel.value);
      syncCharDropdowns(sel.value);
      applyCharRigsToLive(sel.value);
    };
    wrap.querySelectorAll('[data-gnm-cam]').forEach(b => {
      b.onclick = () => {
        const v = headViewPreset(b.dataset.gnmCam);
        if (headHandle) { headHandle.setView(v.pos, v.target); headHandle.renderNow(); }
      };
    });
    wrap.querySelectorAll('[data-gnm-pose]').forEach(b => {
      b.onclick = () => { if (bodyHandle) { bodyHandle.applyPosePreset(b.dataset.gnmPose); bodyHandle.renderNow(); } };
    });
    wrap.querySelectorAll('[data-gnm-tool]').forEach(b => {
      b.onclick = () => {
        const k = b.dataset.gnmTool;
        if (k === 'reset') {
          if (isHead && headHandle) headHandle.resetAll(false);
          if (!isHead && bodyHandle) bodyHandle.resetAll();
          dirtyAt[variant] = Date.now() - 1000;
          return;
        }
        if (k === 'rand-face' && headHandle) {
          const st = headHandle.getState();
          const id = st.identity.slice();
          for (let i = 0; i < 5; i++) id[i] = Math.round(((Math.random() * 2 - 1) * 1.5) * 100) / 100;
          headHandle.setState({ identity: id });
        } else if (k === 'rand-body' && bodyHandle) {
          const st = bodyHandle.getState();
          const id = st.identity.slice();
          for (let i = 0; i < 8; i++) id[i] = Math.round(((Math.random() * 2 - 1) * 1.4) * 100) / 100;
          for (let i = 16; i < 24; i++) id[i] = Math.round(((Math.random() * 2 - 1) * 0.9) * 100) / 100;
          bodyHandle.setState({ identity: id });
        }
        dirtyAt[variant] = Date.now() - 1000;
      };
    });
    const q = (act) => wrap.querySelector(`[data-gnm-act="${act}"]`);
    q('capture').onclick = async () => {
      try {
        const it = await captureCurrent(variant);
        if (it) toast(it.refId ? `Saved 3D reference to ${getCharName()}` : 'Saved 3D capture to project media');
      } catch (e) { toast(e.message || 'Capture failed', true); }
    };
    q('turnaround').onclick = () => renderTurnaround(variant);
    q('use-gen').onclick = async () => {
      try { const it = await captureCurrent(variant); if (it) await useItemsInGenerator([it]); } catch (e) { toast(e.message || 'Capture failed', true); }
    };
    q('place').onclick = async () => {
      try {
        const it = await captureCurrent(variant);
        if (it) { const r = await placeItemsOnCanvas([it]); if (r) toast('Placed 3D reference card on canvas'); }
      } catch (e) { toast(e.message || 'Capture failed', true); }
    };
    q('glb').onclick = () => {
      const handle = isHead ? headHandle : bodyHandle;
      if (!handle) return;
      const buf = buildGlb(handle.getMeshData(), isHead);
      downloadBlob(new Blob([buf], { type: 'model/gltf-binary' }), `${getCharName()}_${variant}_gnm.glb`);
      toast('Downloaded posed 3D model (.glb)');
    };
    q('obj').onclick = () => {
      const handle = isHead ? headHandle : bodyHandle;
      if (!handle) return;
      const obj = buildObj(handle.getMeshData());
      downloadBlob(new Blob([obj], { type: 'text/plain;charset=utf-8' }), `${getCharName()}_${variant}_gnm.obj`);
      toast('Downloaded posed 3D mesh (.obj)');
    };
    q('stage3d').onclick = async () => {
      const handle = isHead ? headHandle : bodyHandle;
      if (!handle || !S.projectId) { toast('Open a project first to send 3D models to Stage', true); return; }
      const stBtn = q('stage3d');
      stBtn.disabled = true; stBtn.textContent = 'Saving GLB…';
      try {
        const buf = buildGlb(handle.getMeshData(), isHead);
        const coverUrl = handle.capture({ width: 384, height: 384, background: '#ffffff' });
        const cov = await postCaptureCoverOnly(coverUrl);
        const res = await api('/api/v1/gnm/stage-models', 'POST', {
          project_id: S.projectId, name: `${getCharName()} (${isHead ? 'Head' : 'Body'})`, data_b64: arrayBufToB64(buf), cover_url: cov,
        });
        const { refreshGnmStageProps, createStageSceneOnCanvas } = await import('./stage3d_overlay.js');
        await refreshGnmStageProps();
        const total = (res.items || []).length;
        hooks.closeOverlay('sent-to-stage3d');
        toast(`Saved to 3D Stage Prop Library → category "GNM Studio" (${total} model${total === 1 ? '' : 's'} saved)`);
        const stageRes = await createStageSceneOnCanvas({ projectId: S.projectId, sceneId: S.activeSceneId || '', name: `${getCharName()} GNM Stage`, open: false });
        if (stageRes && stageRes.scene && stageRes.scene.id) {
          const mod = await import('./stage3d_overlay.js');
          await mod.openStageSceneEditor(stageRes.scene.id);
        }
      } catch (e) {
        toast(e.message || 'Could not send model to 3D Stage', true, 5000);
      } finally {
        stBtn.disabled = false; stBtn.textContent = 'Send to 3D Stage';
      }
    };
  }

  async function postCaptureCoverOnly(dataUrl) {
    try {
      const r = await api('/api/v1/gnm/captures', 'POST', { character_id: '', kind: 'body', label: 'Stage cover', data_b64: b64FromDataUrl(dataUrl), save_ref: false });
      return r.image_url || '';
    } catch { return ''; }
  }

  function syncCharDropdowns(cid) {
    for (const host of [headHost, bodyHost]) {
      const s = host && host.querySelector('[data-gnm-char-sel]');
      if (s) s.value = cid || '';
    }
    if (hooks.onSyncSheetsChar) hooks.onSyncSheetsChar(cid || '');
  }

  async function mountLab(variant, hostEl) {
    hostEl.innerHTML = `<div class="gnm-lab-shell">${labBarHtml(variant)}
      <div class="gnm-load-state" style="padding:34px;text-align:center;color:#475569;font-size:13px">Preparing GNM 3D WebGL engine…</div>
    </div>`;
    // Move mount container below loading placeholder cleanly: labBarHtml already included the mount div, so loading text goes inside mount div.
    const loadEl = hostEl.querySelector('.gnm-load-state');
    if (loadEl) loadEl.remove();
    const mountEl = hostEl.querySelector(`[data-gnm-mount="${variant}"]`);
    if (mountEl) mountEl.innerHTML = `<div style="height:100%;display:flex;align-items:center;justify-content:center;color:#475569;font-size:13px;font-weight:600" data-gnm-loading>Loading GNM model data…</div>`;
    try {
      await ensureScripts((msg) => {
        const el = mountEl && mountEl.querySelector('[data-gnm-loading]');
        if (el) el.textContent = msg;
      });
    } catch (e) {
      if (mountEl) mountEl.innerHTML = `<div style="padding:30px;color:#b91c1c;font-size:13px">Failed to load local GNM 3D bundles: ${esc(e.message || String(e))}</div>`;
      throw e;
    }
    if (disposed) return;
    if (mountEl) mountEl.innerHTML = '';
    bindBar(variant, hostEl);
    renderTray(variant);
    if (variant === 'head') {
      headHost = hostEl;
      headHandle = window.GNMSec5Demo.mount(mountEl);
      headHandle.setState({ shadingMode: 'edgeflow', internalMode: 'solid', mirrorEyes: false, coupleGaze: true });
    } else {
      bodyHost = hostEl;
      bodyHandle = window.GNMBodyDemo.mount(mountEl, { THREE: window.THREE, modelData: window.GNM_BODY_DATA, edgeflowUrl: `${VENDOR}/edgeflow_body_4k.png` });
    }
    await applySavedToVariant(variant);
    bindExtraPanel(variant, hostEl);
  }

  pollTimer = setInterval(tickAutosave, 900);

  return {
    activate(variant) {
      if (variant === 'head') {
        if (!headReady) headReady = mountLab('head', hooks.getHost('head'));
        return headReady;
      }
      if (variant === 'body') {
        if (!bodyReady) bodyReady = mountLab('body', hooks.getHost('body'));
        return bodyReady;
      }
      return Promise.resolve();
    },
    onCharChanged(cid) {
      persistRigs(true);
      syncCharDropdowns(cid);
      applyCharRigsToLive(cid);
    },
    prewarm() {
      ensureScripts(() => {}).catch(() => {});
    },
    dispose() {
      if (disposed) return;
      persistRigs(true);
      disposed = true;
      if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
      try { if (headHandle) headHandle.dispose(); } catch {}
      try { if (bodyHandle) bodyHandle.dispose(); } catch {}
      headHandle = null; bodyHandle = null;
    },
  };
}

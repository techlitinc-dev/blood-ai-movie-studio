import { api, esc, toast, mediaUrl, readFileAsB64 } from './api.js';
import { S } from './state.js';
import { openOverlay } from './pod_common.js';
import { HeadView, readBlobUrl } from '../vendor/pixeleasel/head.js';
import { openPhoneCamCapture } from './phone_cam.js';

const OVERLAY_ID = 'flk-gnm-studio-overlay';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
let styleInjected = false;

const HEAD_SLIDERS = {
  turn: ['Turn', 60, 'head'], nod: ['Up / down', 35, 'head'], tilt: ['Tilt', 35, 'head'],
  side: ['Look sideways', 35, 'eyes'], up: ['Look up / down', 25, 'eyes'],
};
const PART_LABEL = { brow: 'eyebrow', lid: 'eyelid', nose: 'nose', mouth: 'corner of the mouth', lip: 'lip', chin: 'jaw', jaw: 'jaw' };
const RATIOS = { '1:1': [1, 1], '9:16': [9, 16], '16:9': [16, 9], '4:5': [4, 5], '5:4': [5, 4], '3:4': [3, 4], '4:3': [4, 3], '2:3': [3, 2], '9:8': [9, 8] };
const EXAMPLE_SCRIPT = '0s neutral, looks left\n1s surprised, brows up\n2.2s big smile, turns right slightly\n3.2s winks left, tilts left slightly';
const USE_LABELS = {
  'Video only': 'Face & acting from video',
  'Photo only': 'Face from photo only',
  'Both': "Photo's face + video's acting",
};

const blankPose = () => ({ face: {}, points: {}, head: { turn: 0, nod: 0, tilt: 0 }, eyes: { side: 0, up: 0 } });
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const copyJson = (o) => JSON.parse(JSON.stringify(o));
const r3 = (v) => +Number(v).toFixed(3);

function mixPose(a, b, f) {
  const d = (p, q) => {
    const o = {};
    for (const n in Object.assign({}, p, q)) o[n] = f((p && p[n]) || 0, (q && q[n]) || 0);
    return o;
  };
  const pa = a.points || {}, pb = b.points || {};
  const pts = {};
  for (const n in Object.assign({}, pa, pb)) pts[n] = [0, 1].map(i => f(pa[n]?.[i] || 0, pb[n]?.[i] || 0));
  return { face: d(a.face, b.face), points: pts, head: d(a.head, b.head), eyes: d(a.eyes, b.eyes) };
}
const softStep = (u) => { const x = clamp(u, 0, 1); return x * x * (3 - 2 * x); };

function scriptAt(keysIn, t) {
  let keys = keysIn || [];
  if (!keys.length) return blankPose();
  if (keys[0].t > 1e-6) keys = [{ t: 0, ...blankPose() }, ...keys];
  if (t >= keys[keys.length - 1].t) return keys[keys.length - 1];
  let i = 0;
  while (i + 1 < keys.length && keys[i + 1].t <= t + 1e-9) i += 1;
  const a = keys[i], b = keys[i + 1];
  const s = softStep((t - a.t) / Math.max(b.t - a.t, 1e-6));
  return mixPose(a, b, (x, y) => x + (y - x) * s);
}

function blockWeights(B, t, L, blend) {
  return B.map((b, i) => {
    const size = b.end - b.start;
    let w = 1;
    const edge = (j, at) => {
      let f = Math.min(blend, size);
      const n = B[j];
      if (n && Math.min(Math.abs(n.end - at), Math.abs(n.start - at)) < 0.01) f = Math.min(f, n.end - n.start);
      return f;
    };
    if (b.start > 0.01) {
      const f = edge(i - 1, b.start);
      w *= f > 1e-6 ? softStep((t - b.start) / f + 0.5) : +(t >= b.start);
    }
    if (b.end < L - 0.02) {
      const f = edge(i + 1, b.end);
      w *= f > 1e-6 ? 1 - softStep((t - b.end) / f + 0.5) : +(t < b.end);
    }
    return w;
  });
}

function alivePose(t) {
  const { sin } = Math;
  const k = Math.round((t - 1.4) / 3.1);
  let blink = 0;
  if (k >= 0) {
    const d = t - (1.4 + 3.1 * k + 0.5 * sin(12.9 * k));
    blink = Math.max(0, Math.min((d + 0.1) / 0.08, 1, (0.2 - d) / 0.14));
  }
  return {
    p: {
      face: {}, points: {}, eyes: { side: 0, up: 0 },
      head: {
        turn: 0.9 * sin(1.13 * t + 1) + 0.5 * sin(2.21 * t) - 0.7574,
        nod: 0.7 * sin(0.97 * t + 2) + 0.3 * sin(2.63 * t) - 0.6365,
        tilt: 0.6 * sin(0.81 * t),
      },
    },
    blink,
  };
}

function snapH3Frames(durationMs) {
  const safeMs = clamp(Number(durationMs) || 0, 0, 14000);
  const nRaw = safeMs <= 0 ? 0 : Math.floor((safeMs * 24 + 999) / 1000);
  const k = nRaw <= 5 ? 0 : Math.floor((nRaw - 5 + 16) / 17);
  const l0 = 17 * k + 5;
  return l0 < 124 ? 124 : (l0 > 345 ? 345 : l0);
}

function pickAspectForSize(W, H) {
  const r = W / Math.max(1, H);
  const opts = [['16:9', 16 / 9], ['9:16', 9 / 16], ['1:1', 1], ['4:3', 4 / 3], ['21:9', 21 / 9]];
  let best = '16:9', bd = 99;
  for (const [l, ar] of opts) { const d = Math.abs(r - ar); if (d < bd) { bd = d; best = l; } }
  return best;
}

function buildH3Prompt(opts) {
  const parts = [];
  parts.push('<Picture 1> is the real actor face and identity.');
  parts.push('The 3D head in <Video 1> performs the new acting.');
  parts.push('<Video 1> is a 3D GNM head animation guide rendered with edited facial acting: copy ONLY the facial expressions, lip shapes, mouth articulation, brow and eyelid motion, eye movements and head motion timing from <Video 1>. Never copy its grey/3D mannequin appearance, smooth CG surfaces, bald head or studio background.');
  parts.push('Render photoreal cinematic live-action footage of the exact person from <Picture 1> with natural skin texture, hair, wardrobe and film lighting, keeping their face consistent throughout.');
  if (opts.hasAudio) {
    if (opts.voiceMode === 'original') {
      parts.push(`<Audio 1> is the voice performance timing reference: match every syllable, pause and breath of the voice in <Audio 1> with exact lip-sync${opts.dialogue ? ` for the line "${String(opts.dialogue).replace(/"/g, "'")}"` : ''}. Do not add extra words or cuts.`);
    } else if (opts.dialogue) {
      parts.push(`${opts.characterName || 'The actor'} speaks "${String(opts.dialogue).replace(/"/g, "'")}" with natural delivery matching the facial performance in <Video 1> and the voice guide in <Audio 1>.`);
    } else {
      parts.push('Match lip movement and facial delivery to the voice in <Audio 1> while following the expressions in <Video 1>.');
    }
  } else if (opts.dialogue) {
    parts.push(`${opts.characterName || 'The actor'} speaks "${String(opts.dialogue).replace(/"/g, "'")}" with natural lip-sync matching the mouth articulation in <Video 1>.`);
  }
  parts.push('Camera framing stays steady and faithful to <Video 1>.');
  return parts.join(' ');
}

function ensureCss() {
  if (styleInjected || document.getElementById('gs-studio-css')) { styleInjected = true; return; }
  styleInjected = true;
  const st = document.createElement('style');
  st.id = 'gs-studio-css';
  st.textContent = `
#flk-gnm-studio-overlay .pc-body { background:#f6f8fb; color:#1e293b; padding:12px 16px 14px; }
.gs-bar { display:flex; align-items:center; gap:10px; flex-wrap:wrap; background:#fff; border:1px solid #dbe4f0; border-radius:10px; padding:8px 12px; margin-bottom:10px; font-size:12.5px; }
.gs-bar.ok { background:#f0fdf4; border-color:#bbf7d0; }
.gs-bar.err { background:#fef2f2; border-color:#fecaca; color:#b91c1c; }
.gs-prog { flex:1; min-width:100px; height:8px; background:#e2e8f0; border-radius:99px; overflow:hidden; }
.gs-fill { height:100%; width:0%; background:linear-gradient(90deg,#3b82f6,#2563eb); transition:width .25s ease; border-radius:99px; }
.gs-grid { display:grid; grid-template-columns:390px minmax(0,1fr); gap:12px; align-items:start; }
@media (max-width:1080px) { .gs-grid { grid-template-columns:1fr; } }
.gs-card { background:#fff; border:1px solid #dfe7f2; border-radius:11px; padding:11px 12px; margin-bottom:10px; }
.gs-t { font-size:12px; font-weight:700; color:#334155; letter-spacing:.02em; margin:0 0 7px; display:flex; align-items:center; justify-content:space-between; }
.gs-step { background:#2563eb; color:#fff; border-radius:6px; font-size:11px; padding:1px 7px; margin-right:5px; }
.gs-lbl { display:block; font-size:11.5px; font-weight:600; color:#475569; margin:6px 0 3px; }
.gs-in { width:100%; box-sizing:border-box; border:1px solid #cbd5e1; border-radius:7px; padding:6px 8px; font-size:12px; background:#fff; color:#1e293b; font-family:inherit; }
.gs-row { display:flex; gap:6px; align-items:center; flex-wrap:wrap; margin-top:6px; }
.gs-hint { font-size:11px; color:#64748b; line-height:1.42; margin-top:4px; }
.gs-note { font-size:11.5px; color:#b45309; margin-top:4px; min-height:0; }
.gs-b { font-size:11.5px !important; padding:4px 9px !important; }
.gs-chips { display:grid; grid-template-columns:repeat(3,1fr); gap:5px; }
.gs-chip { border:1px solid #cbd5e1; background:#f8fafc; color:#1e293b; border-radius:8px; padding:7px 4px; font-size:12px; font-weight:600; cursor:pointer; }
.gs-chip:hover { border-color:#ff8a3d; background:#fff7ed; }
.gs-chip.on { background:#ff8a3d; color:#1b1206; border-color:#ea580c; }
.gs-selbox { background:#f1f5fb; border:1px solid #dbe4f0; border-radius:8px; padding:7px 9px; margin-top:7px; font-size:12px; color:#334155; }
.gs-tabs { display:flex; flex-wrap:wrap; gap:4px; margin-bottom:6px; }
.gs-tab { font-size:11px; padding:3px 8px; border-radius:6px; border:1px solid #cbd5e1; background:#fff; cursor:pointer; font-weight:600; color:#475569; }
.gs-tab.on { background:#2563eb; border-color:#2563eb; color:#fff; }
.gs-sliders { display:grid; grid-template-columns:1fr 1fr; gap:3px 14px; max-height:210px; overflow:auto; }
.gs-sliders label { display:grid; grid-template-columns:82px 1fr 34px; gap:5px; align-items:center; font-size:11px; color:#475569; }
.gs-sliders input { width:100%; accent-color:#2563eb; }
.gs-sliders output { text-align:right; font-variant-numeric:tabular-nums; }
details.gs-det { background:#f8fafc; border:1px solid #e2e8f0; border-radius:9px; padding:7px 9px; margin-top:7px; }
details.gs-det summary { font-size:12px; font-weight:700; color:#334155; cursor:pointer; }
.gs-viewgrid { display:grid; grid-template-columns:1fr 1.15fr; gap:9px; }
@media (max-width:820px) { .gs-viewgrid { grid-template-columns:1fr; } }
.gs-pane { position:relative; width:100%; aspect-ratio:4/3.5; min-height:280px; background:#1a1a1e; border:1px solid #d5deec; border-radius:10px; overflow:hidden; }
.gs-pane.edit { border-color:#ff8a3d; }
.gs-pane canvas { position:absolute; inset:0; width:100%; height:100%; display:block; }
.gs-over { touch-action:none; cursor:grab; }
.gs-tag { position:absolute; top:7px; left:7px; padding:2px 8px; border-radius:5px; background:#6fb1ff; color:#08182b; font-weight:700; font-size:10.5px; z-index:3; pointer-events:none; }
.gs-pane.edit .gs-tag { background:#ff8a3d; color:#1b1206; }
.gs-tools { position:absolute; top:6px; right:6px; z-index:4; display:flex; gap:4px; }
.gs-hint2 { position:absolute; left:8px; right:8px; bottom:6px; text-align:center; color:#fff; font-size:11px; text-shadow:0 1px 3px #000; pointer-events:none; z-index:4; }
.gs-msg { position:absolute; inset:0; display:none; align-items:center; justify-content:center; text-align:center; padding:20px; background:rgba(20,20,24,0.86); color:#e8e6e3; font-size:12.5px; z-index:5; pointer-events:none; }
.gs-track { position:relative; height:56px; background:#f1f5fb; border:1px solid #cbd5e1; border-radius:8px; cursor:pointer; touch-action:none; user-select:none; margin-top:6px; }
.gs-track .now { position:absolute; top:-4px; bottom:-4px; width:3px; margin-left:-1.5px; background:#111827; border-radius:2px; pointer-events:none; z-index:3; }
.gs-track .b { position:absolute; bottom:4px; height:26px; background:#ffedd5; border:1.5px solid #f97316; color:#9a3412; border-radius:5px; padding:0 8px; font-size:11px; font-weight:600; line-height:24px; overflow:hidden; white-space:nowrap; text-overflow:ellipsis; cursor:grab; }
.gs-track .b.on { background:#f97316; color:#1b1206; }
.gs-track .b::before, .gs-track .b::after { content:""; position:absolute; top:0; bottom:0; width:7px; cursor:ew-resize; }
.gs-track .b::before { left:0; } .gs-track .b::after { right:0; }
.gs-track .s { position:absolute; top:4px; height:16px; background:#ede9fe; border-left:2px solid #8b5cf6; color:#5b21b6; font-size:10px; line-height:16px; padding:0 4px; overflow:hidden; white-space:nowrap; text-overflow:ellipsis; pointer-events:none; }
.gs-track .empty { position:absolute; inset:20px 0 0; display:flex; align-items:center; justify-content:center; color:#64748b; font-size:11px; pointer-events:none; }
.gs-range { position:relative; height:18px; background:#e2e8f0; border:1px solid #cbd5e1; border-radius:6px; flex:1; cursor:pointer; touch-action:none; }
.gs-range i { position:absolute; top:0; bottom:0; background:#bfdbfe; border:1px solid #3b82f6; border-radius:5px; cursor:grab; }
.gs-seg { display:flex; flex-wrap:wrap; gap:0; }
.gs-seg button { border-radius:0; margin-left:-1px; font-size:11.5px !important; padding:4px 9px !important; }
.gs-seg button:first-child { border-radius:6px 0 0 6px; margin-left:0; }
.gs-seg button:last-child { border-radius:0 6px 6px 0; }
.gs-seg button.on { background:#2563eb; color:#fff; border-color:#2563eb; position:relative; z-index:1; }
.gs-outgrid { display:grid; grid-template-columns:repeat(auto-fill,minmax(170px,1fr)); gap:8px; margin-top:8px; }
.gs-outcard { border:1px solid #e2e8f0; border-radius:8px; padding:6px; background:#fbfcfe; font-size:11.5px; }
.gs-outcard img { width:100%; height:88px; object-fit:cover; border-radius:5px; background:#222; display:block; }
`;
  document.head.appendChild(st);
}

function segHtml(id, rows) {
  return `<div class="gs-seg" id="${id}">${rows.map(([v, t, tip]) => `<button type="button" class="btn sm" data-val="${esc(v)}" title="${esc(tip || t)}">${esc(t)}</button>`).join('')}</div>`;
}

function bindSeg(rootEl, onPick) {
  const buttons = Array.from(rootEl.querySelectorAll('button'));
  buttons.forEach(b => { b.onclick = () => onPick(b.getAttribute('data-val')); });
  return (val) => { buttons.forEach(b => b.classList.toggle('on', b.getAttribute('data-val') === val)); };
}

function dragging(target, e, move, done) {
  e.preventDefault();
  try { target.setPointerCapture(e.pointerId); } catch (_) {}
  let moved = false;
  const m = (ev) => {
    if (!moved && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 3) return;
    moved = true;
    move(ev.clientX - e.clientX, ev.clientY - e.clientY, ev);
  };
  const up = () => {
    target.removeEventListener('pointermove', m);
    target.removeEventListener('pointerup', up);
    target.removeEventListener('pointercancel', up);
    if (done) done(moved);
  };
  target.addEventListener('pointermove', m);
  target.addEventListener('pointerup', up);
  target.addEventListener('pointercancel', up);
}

export function openGnmActingEditor(opts = {}) {
  const existing = document.getElementById(OVERLAY_ID);
  if (existing) {
    if (window.__gnmActingStudioApi) window.__gnmActingStudioApi.focus(opts);
    return window.__gnmActingStudioApi;
  }

  ensureCss();
  let destroyed = false;

  const ov = openOverlay({
    title: 'GNM Studio — Change the Acting in a Video',
    subtitle: 'PixelEasel GNM engine (Apache-2.0) built natively into Flick · no ComfyUI · read a face from video → edit acting blocks, handles or script → clean 3D head video + maps → MiniMax H3 with one photo',
    width: 'min(1500px, 99vw)',
    maxWidth: '99.5vw',
    zIndex: 1320,
    onClose: () => { cleanup(); if (typeof opts.onClose === 'function') opts.onClose(); },
  });
  const root = ov.root;
  root.id = OVERLAY_ID;
  const body = ov.body || root.querySelector('[data-role="body"]');

  const st = {
    engineReady: false, engineBusy: false, engineTimer: null,
    m: null, view: null, modelReady: false,
    srcVideoUrl: opts.videoUrl || '', srcPhotoUrl: '', useMode: 'Video only',
    durationTotal: 0, sourceNodeId: opts.sourceNodeId || '',
    info: null, base: null, lastBase: null, frames: new Map(), pics: new Map(), lastPic: null,
    keys: [], labels: [], missed: [], script: '',
    editState: { v: 2, blocks: [], playhead: 0, blend: 0.3 },
    undo: [], redo: [],
    naturalMovement: true, originalStrength: 1, faceMode: 'Neutral', faceSeed: 1,
    style: 'Blue', background: 'Dark', framing: 'Auto', audioOn: true, size: 'Auto', longestSide: 640,
    quality: 'Fast', close: false, inside: false, hot: null, drag: false, spots: [], mirror: false, tab: 'Mouth',
    playing: false, rafId: 0, paintPending: false,
    jobId: '', jobCancel: false, busyCapture: false, busyRender: false,
    renderResult: null, lastRenderSig: '', voiceWavUrl: '', ingested: false,
    show3dOrig: false, probeVideo: null,
    dpr: Math.min(2, Math.max(1, window.devicePixelRatio || 1)),
    sliderRows: [],
  };

  const canvasId = opts.canvasId || (S.canvasData && S.canvasData.canvas && S.canvasData.canvas.id) || '';
  const projectId = () => S.projectId || opts.projectId || '';
  const charList = () => {
    const arr = (S.bundle && Array.isArray(S.bundle.characters)) ? S.bundle.characters : [];
    return arr.map(x => (x && x.row) ? x.row : x).filter(c => c && (c.face_path || c.sheet_path));
  };

  body.innerHTML = `
    <div class="gs-bar" id="gs-engine-bar">
      <span id="gs-engine-text" style="font-weight:600;color:#334155">Checking local GNM Studio engine…</span>
      <div class="gs-prog"><div class="gs-fill" id="gs-engine-fill"></div></div>
      <button type="button" class="btn sm ghost gs-b" id="gs-engine-retry">Re-check</button>
    </div>

    <div class="gs-grid">
      <div>
        <div class="gs-card">
          <div class="gs-t"><span><span class="gs-step">1</span>Input</span><span id="gs-clip-len-label" style="font-weight:500;color:#64748b"></span></div>
          <label class="gs-lbl">Source video</label>
          <select id="gs-src-select" class="gs-in"></select>
          <div class="gs-row">
            <button type="button" class="btn sm" id="gs-upload-video-btn">Upload video</button>
            <button type="button" class="btn sm" id="gs-phone-video-btn" title="Record source video on your phone via QR code">Phone camera (QR)</button>
            <button type="button" class="btn sm" id="gs-upload-photo-btn">Upload photo</button>
          </div>
          <input id="gs-src-url-in" class="gs-in" style="margin-top:5px" placeholder="/media/... video URL" title="Video file URL under /media/">
          <div class="gs-row" style="align-items:flex-end;flex-wrap:wrap">
            <label style="font-size:11.5px;color:#475569">Start at <input type="number" id="gs-start-at" value="0" step="0.1" min="0" style="width:62px;padding:4px;border:1px solid #cbd5e1;border-radius:5px">s</label>
            <label style="font-size:11.5px;color:#475569">Length <input type="number" id="gs-seconds" value="4" step="0.1" min="0.4" max="14" style="width:62px;padding:4px;border:1px solid #cbd5e1;border-radius:5px">s</label>
            <label style="font-size:11.5px;color:#475569">Frames/s
              <select id="gs-video-fps" style="padding:4px;border:1px solid #cbd5e1;border-radius:5px;background:#fff">
                <option value="12" selected>12 (fast)</option>
                <option value="Same as video">Same as video</option>
                <option value="16">16</option>
                <option value="24">24</option>
                <option value="8">8</option>
              </select>
            </label>
          </div>
          <div class="gs-range-row gs-row" style="flex-wrap:nowrap"><span style="font-size:10.5px;color:#64748b">0s</span><div class="gs-range" id="gs-trim-range" title="Drag blue window to choose part of video"><i id="gs-trim-win"></i></div><span style="font-size:10.5px;color:#64748b" id="gs-total-lbl">—</span></div>

          <label class="gs-lbl">Face / acting source</label>
          <select id="gs-use-mode" class="gs-in">
            <option value="Video only" selected>Video only — face and acting from video</option>
            <option value="Both">Photo's face + video's acting (acting on another face)</option>
            <option value="Photo only">Photo only — animate a still face photo</option>
          </select>
          <div id="gs-photo-row" style="display:none">
            <label class="gs-lbl">Face photo</label>
            <select id="gs-photo-sel" class="gs-in"></select>
            <input id="gs-photo-url-in" class="gs-in" style="margin-top:4px" placeholder="/media/... photo URL">
          </div>
          <div class="gs-row" style="margin-top:9px">
            <button type="button" class="btn primary" id="gs-read-btn" style="flex:1">Read video</button>
          </div>
          <div id="gs-read-prog-wrap" style="display:none;margin-top:7px">
            <div id="gs-read-label" style="font-size:11.5px;color:#1d4ed8">Starting…</div>
            <div class="gs-prog" style="margin-top:4px"><div class="gs-fill" id="gs-read-fill"></div></div>
            <button type="button" class="btn sm ghost gs-b" id="gs-read-cancel" style="margin-top:5px">Cancel</button>
          </div>
        </div>

        <div class="gs-card">
          <div class="gs-t">
            <span><span class="gs-step">2</span>Change the acting</span>
            <span style="display:flex;gap:4px">
              <button type="button" class="btn sm ghost gs-b" id="gs-undo" title="Undo last block edit">Undo</button>
              <button type="button" class="btn sm ghost gs-b" id="gs-redo" title="Redo">Redo</button>
            </span>
          </div>
          <div class="gs-hint" style="margin-bottom:7px">Click a moment on the timeline, then click an expression below. Drag blocks to move; drag block edges to resize. Outside blocks your original acting stays untouched.</div>
          <div class="gs-chips" id="gs-preset-grid"></div>
          <div class="gs-selbox" id="gs-sel-box">Pick a preset above or drag on the 3D face to create a block.</div>

          <details class="gs-det" id="gs-det-fine">
            <summary>Shape face by hand / Fine tune sliders</summary>
            <div class="gs-tabs" id="gs-slider-tabs" style="margin-top:7px"></div>
            <div class="gs-sliders" id="gs-slider-box"></div>
            <div class="gs-row" style="justify-content:space-between;margin-top:6px">
              <label style="font-size:11px;color:#475569">Soft change <input type="range" id="gs-blend" min="0" max="1" step="0.05" value="0.3" style="width:80px;vertical-align:middle"></label>
              <label style="font-size:11px;color:#475569"><input type="checkbox" id="gs-mirror-sw"> Drag both sides</label>
            </div>
            <div class="gs-hint">You can also drag orange dots directly on the 3D head face (brows, lids, lips, jaw), drag the head to turn it, or drag eye circles to move gaze.</div>
          </details>

          <details class="gs-det" id="gs-det-script">
            <summary>Script — write the acting in plain words (no video needed)</summary>
            <textarea id="gs-script" class="gs-in" rows="4" style="margin-top:7px" placeholder="0s neutral, looks left&#10;1s surprised&#10;2.5s big smile, turns right a little, winks"></textarea>
            <div class="gs-row" style="justify-content:space-between">
              <button type="button" class="btn sm ghost gs-b" id="gs-example-script">Example script</button>
              <span style="font-size:10.5px;color:#64748b">Purple bars on timeline = script moments</span>
            </div>
            <div class="gs-lbl" style="margin-top:8px">Or describe acting in words (idea → script)</div>
            <input id="gs-idea-in" class="gs-in" placeholder="She hears a noise, gets scared, then laughs about it">
            <div class="gs-row">
              <button type="button" class="btn sm" id="gs-idea-ai">Write with AI</button>
              <button type="button" class="btn sm ghost" id="gs-idea-local" title="Offline word parser — no LLM key needed">Local word-parse (offline)</button>
            </div>
            <div class="gs-note" id="gs-script-note" style="display:none"></div>
          </details>

          <details class="gs-det" id="gs-det-look">
            <summary>Look, face &amp; movement settings</summary>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-top:7px">
              <div><label class="gs-lbl" style="margin-top:0">Head colour</label><select id="gs-style" class="gs-in"><option>Grey</option><option>Clay</option><option selected>Blue</option><option>White</option></select></div>
              <div><label class="gs-lbl" style="margin-top:0">Background</label><select id="gs-background" class="gs-in"><option>Dark</option><option>Black</option><option>Grey</option><option>White</option><option>Green</option></select></div>
            </div>
            <div id="gs-orig-strength-row" class="gs-lbl" style="display:none">Original expression strength <input type="range" id="gs-orig-strength" min="0" max="2" step="0.05" value="1" style="width:100%"><output id="gs-orig-strength-out">100%</output></div>
            <label class="gs-lbl" id="gs-natural-row" style="display:flex;align-items:center;gap:6px"><input type="checkbox" id="gs-natural" checked> Natural life (tiny blinks &amp; head drift on generated script)</label>
            <div class="gs-row" id="gs-face-row">
              <label style="font-size:11.5px;color:#475569">Generated face
                <select id="gs-face-kind" style="padding:3px;border:1px solid #cbd5e1;border-radius:5px"><option value="Neutral">Neutral</option><option value="Random">Random person</option></select>
              </label>
              <label style="font-size:11.5px;color:#475569">Seed <input type="number" id="gs-face-seed" value="1" min="0" style="width:54px;padding:3px;border:1px solid #cbd5e1;border-radius:5px"></label>
              <label style="font-size:11.5px;color:#475569">fps <input type="number" id="gs-script-fps" value="24" min="1" max="60" style="width:52px;padding:3px;border:1px solid #cbd5e1;border-radius:5px"></label>
            </div>
          </details>
        </div>
      </div>

      <div>
        <div class="gs-card">
          <div class="gs-viewgrid">
            <div>
              <div class="gs-pane" id="gs-left-pane">
                <canvas id="gs-orig-canvas"></canvas>
                <div class="gs-tag">ORIGINAL</div>
                <div class="gs-tools"><button type="button" class="btn sm ghost gs-b" id="gs-show3d-btn" style="background:#ffffffdd">Show as 3D head</button></div>
              </div>
            </div>
            <div>
              <div class="gs-pane edit" id="gs-right-pane">
                <canvas id="gs-gl-canvas"></canvas>
                <canvas id="gs-over-canvas" class="gs-over"></canvas>
                <div class="gs-tag">EDITED GNM HEAD</div>
                <div class="gs-tools"><button type="button" class="btn sm ghost gs-b" id="gs-zoom-btn" style="background:#ffffffdd">Zoom in</button></div>
                <div class="gs-hint2" id="gs-head-hint">Loading 3D head…</div>
                <div class="gs-msg" id="gs-view-msg">Loading GNM 3D head model…</div>
              </div>
            </div>
          </div>

          <div class="gs-row" style="justify-content:space-between;margin-top:8px">
            <div style="display:flex;align-items:center;gap:8px">
              <button type="button" class="btn sm primary gs-b" id="gs-play-btn">▶ Play</button>
                <button type="button" class="btn sm gs-b" id="gs-audio-btn" title="Toggle source video audio during preview playback">Audio: On</button>
              <span id="gs-clock" style="font-variant-numeric:tabular-nums;font-size:12px;color:#334155">0.00 / 4.0 s</span>
            </div>
            <span id="gs-moment-note" style="font-size:11.5px;color:#64748b">original, unchanged here</span>
          </div>
          <div class="gs-track" id="gs-track" title="Click to seek. Drag a block to move it; drag its edges to make it longer or shorter."></div>
        </div>

        <div class="gs-card">
          <div class="gs-t"><span><span class="gs-step">3</span>Result &amp; maps</span><span id="gs-out-info" style="font-weight:500;color:#64748b"></span></div>
          <div class="gs-row" style="margin-top:2px">
            <span style="font-size:11.5px;color:#475569">Framing:</span>
            ${segHtml('gs-framing-seg', [['Same as input', 'Same as input'], ['Head', 'Full head'], ['Close-up', 'Face'], ['Head and shoulders', 'Shoulders']])}
          </div>
          <div class="gs-row">
            <label style="font-size:11.5px;color:#475569">Shape <select id="gs-size" style="padding:4px 7px;border:1px solid #cbd5e1;border-radius:6px;background:#fff"><option value="Auto">Auto (like input)</option><option value="1:1">1:1 square</option><option value="16:9">16:9 wide</option><option value="9:16">9:16 vertical</option><option value="4:3">4:3</option><option value="3:4">3:4</option><option value="Same as input">Same size as input</option></select></label>
            <label style="font-size:11.5px;color:#475569">Longest side <input type="number" id="gs-longest" value="640" step="16" min="128" max="1280" style="width:66px;padding:4px;border:1px solid #cbd5e1;border-radius:6px"></label>
            <label style="font-size:11.5px;color:#475569">Quality <select id="gs-quality" style="padding:4px 6px;border:1px solid #cbd5e1;border-radius:6px;background:#fff"><option value="Fast">Fast</option><option value="Smooth">Smooth (2x AA)</option></select></label>
          </div>
          <div class="gs-row" style="margin-top:8px">
            <span style="font-size:11.5px;color:#475569">Maps (extra videos):</span>
            <label style="font-size:11.5px"><input type="checkbox" data-gs-map="depth"> Depth</label>
            <label style="font-size:11.5px"><input type="checkbox" data-gs-map="normal"> Normal</label>
            <label style="font-size:11.5px"><input type="checkbox" data-gs-map="parts"> Face parts</label>
            <label style="font-size:11.5px"><input type="checkbox" data-gs-map="points"> Landmarks</label>
            <label style="font-size:11.5px"><input type="checkbox" data-gs-map="mask"> Mask</label>
          </div>
          <div class="gs-row" style="margin-top:9px">
            <button type="button" class="btn primary" id="gs-render-btn" style="flex:1">Render head video + maps</button>
            <button type="button" class="btn ghost" id="gs-render-cancel" style="display:none">Cancel</button>
          </div>
          <div id="gs-render-prog-wrap" style="display:none;margin-top:7px">
            <div id="gs-render-label" style="font-size:11.5px;color:#1d4ed8">Rendering…</div>
            <div class="gs-prog" style="margin-top:4px"><div class="gs-fill" id="gs-render-fill"></div></div>
          </div>
          <div id="gs-render-results" style="display:none;margin-top:10px;border-top:1px solid #e2e8f0;padding-top:10px">
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;align-items:start">
              <div>
                <div style="font-size:12px;font-weight:700;margin-bottom:5px;color:#334155">Clean GNM head video (with voice review)</div>
                <video id="gs-render-video" controls loop playsinline style="width:100%;border-radius:8px;background:#111;max-height:260px"></video>
                <div id="gs-ingest-note" class="gs-hint" style="color:#15803d"></div>
              </div>
              <div>
                <div style="font-size:12px;font-weight:700;margin-bottom:5px;color:#334155">Exports &amp; motion file</div>
                <div class="gs-outgrid" id="gs-out-grid"></div>
                <div class="gs-row"><a id="gs-motion-dl" href="#" target="_blank" style="font-size:12px;color:#2563eb">Download edited motion (.npz)</a></div>
              </div>
            </div>
          </div>

          <div class="gs-row" style="margin-top:9px;border-top:1px dashed #e2e8f0;padding-top:9px">
            <input id="gs-motion-name" class="gs-in" style="width:140px" value="my_acting" title="Motion name">
            <button type="button" class="btn sm" id="gs-save-motion">Save motion</button>
            <select id="gs-motion-list" class="gs-in" style="width:150px"><option value="">Saved motions…</option></select>
            <button type="button" class="btn sm ghost" id="gs-load-motion">Load motion</button>
          </div>
        </div>

        <div class="gs-card" style="border-color:#bfdbfe;background:#fbfdff">
          <div class="gs-t"><span><span class="gs-step" style="background:#1d4ed8">4</span>MiniMax H3 — head video + one photo → real actor video</span></div>
          <div class="gs-hint">MiniMax H3 takes <b>&lt;Video 1&gt;</b> (your clean GNM head video) and <b>&lt;Picture 1&gt;</b> (one photo of the person) and renders that person performing the edited acting. Flick stages it on canvas and opens H3 Omni Reference — nothing runs until you click Generate.</div>
          <div style="display:grid;grid-template-columns:1.2fr 1fr;gap:10px;margin-top:6px">
            <div>
              <label class="gs-lbl" style="margin-top:2px">Target person photo (&lt;Picture 1&gt;)</label>
              <select id="gs-h3-face" class="gs-in"></select>
            </div>
            <div>
              <label class="gs-lbl" style="margin-top:2px">Voice handling</label>
              <select id="gs-h3-voice" class="gs-in">
                <option value="original">Original voice (local mux — exact voice)</option>
                <option value="h3_native">H3 native voice</option>
              </select>
            </div>
          </div>
          <input id="gs-h3-dialogue" class="gs-in" style="margin-top:6px" placeholder="Dialogue spoken in this clip (optional — helps H3 prompt & native voice)">
          <div class="gs-row" style="margin-top:9px">
            <button type="button" class="btn primary" id="gs-to-h3-btn" style="font-size:13px;padding:9px 16px">Stage on MiniMax H3 (auto-renders latest edits)</button>
          </div>
          <div class="gs-hint" id="gs-h3-voice-note">Original voice uses the voice extracted from your source video.</div>
        </div>
      </div>
    </div>
  `;

  const $ = (s) => body.querySelector(s);
  const $$ = (s) => Array.from(body.querySelectorAll(s));

  // ---------------- Populate source & character dropdowns ----------------

  function projectVideoCandidates() {
    const out = [];
    const seen = new Set();
    const add = (url, label, nodeId = '') => {
      const u = String(url || '').trim();
      if (!u || !u.startsWith('/media/') || seen.has(u)) return;
      if (/\.(mp4|webm|mov|mkv|m4v)(\?|$)/i.test(u) || u.startsWith('/media/')) {
        seen.add(u); out.push({ url: u, label: label || u.split('/').pop(), nodeId });
      }
    };
    if (opts.videoUrl) add(opts.videoUrl, opts.videoLabel || 'Source video from card', opts.sourceNodeId || '');
    const takes = (S.canvasData && Array.isArray(S.canvasData.takes)) ? S.canvasData.takes : [];
    for (const t of takes) {
      if (t && t.kind === 'video' && t.asset_path) add(t.asset_path, (t.label || 'Video') + ' · take', '');
    }
    const nodes = (S.canvasData && Array.isArray(S.canvasData.nodes)) ? S.canvasData.nodes : [];
    for (const n of nodes) {
      if (n && n.kind === 'gen_video' && typeof n.body === 'string' && n.body.startsWith('/media/')) add(n.body, n.title || 'Video card', n.id);
    }
    return out;
  }

  function populateSourceSelect() {
    const sel = $('#gs-src-select');
    const list = projectVideoCandidates();
    const prev = st.srcVideoUrl || sel.value;
    const optsHtml = ['<option value="">— Choose video on canvas / upload —</option>']
      .concat(list.map(x => `<option value="${esc(x.url)}">${esc(x.label.slice(0, 60))}</option>`)).join('');
    sel.innerHTML = optsHtml;
    if (prev && list.some(x => x.url === prev)) sel.value = prev;
    else if (prev) sel.innerHTML += `<option value="${esc(prev)}" selected>${esc(prev.split('/').pop())}</option>`;
    $('#gs-src-url-in').value = st.srcVideoUrl || '';
  }
  populateSourceSelect();

  function populatePhotoSelect() {
    const sel = $('#gs-photo-sel');
    const list = charList().map(c => ({ url: c.face_path || c.sheet_path, label: c.name || c.id }));
    sel.innerHTML = '<option value="">Choose face photo…</option>' + list.map(x => `<option value="${esc(x.url)}">${esc(x.label)}</option>`).join('');
    if (st.srcPhotoUrl) sel.value = st.srcPhotoUrl;
  }
  populatePhotoSelect();

  function populateH3FaceSelect() {
    const sel = $('#gs-h3-face');
    const list = charList();
    let html = list.map(c => `<option value="${esc(c.face_path || c.sheet_path)}">${esc(c.name || c.id)} (character face)</option>`).join('');
    if (!html) html = '<option value="">No character face photos found</option>';
    sel.innerHTML = html;
    if (opts.characterImageUrl && list.some(c => (c.face_path || c.sheet_path) === opts.characterImageUrl)) sel.value = opts.characterImageUrl;
    else if (opts.characterId) {
      const c0 = charList().find(c => String(c.id) === String(opts.characterId));
      if (c0 && (c0.face_path || c0.sheet_path)) sel.value = c0.face_path || c0.sheet_path;
    }
  }
  populateH3FaceSelect();

  if ((!S.bundle || !Array.isArray(S.bundle.characters)) && S.projectId) {
    api('/api/v1/projects/' + encodeURIComponent(S.projectId)).then(b => {
      if (!destroyed && b) { S.bundle = b; populatePhotoSelect(); populateH3FaceSelect(); }
    }).catch(() => {});
  }

  function probeSourceDuration(url) {
    if (!url || st.durationTotal) return;
    try {
      const v = document.createElement('video');
      v.preload = 'metadata'; v.muted = true;
      v.onloadedmetadata = () => {
        if (!destroyed && isFinite(v.duration) && v.duration > 0) {
          st.durationTotal = v.duration;
          if (!$('#gs-seconds').value || Number($('#gs-seconds').value) > Math.min(14, v.duration)) {
            $('#gs-seconds').value = String(Math.min(4, Math.max(0.5, v.duration)).toFixed(1));
          }
          $('#gs-total-lbl').textContent = v.duration.toFixed(1) + 's';
          updateTrimUi();
        }
      };
      v.src = mediaUrl(url);
      st.probeVideo = v;
    } catch (_) {}
  }
  if (st.srcVideoUrl) probeSourceDuration(st.srcVideoUrl);

  function updateTrimUi() {
    const T = st.durationTotal || 0;
    $('#gs-total-lbl').textContent = T ? T.toFixed(1) + 's' : '—';
    const s = Number($('#gs-start-at').value) || 0, n = Number($('#gs-seconds').value) || 4;
    const win = $('#gs-trim-win');
    if (T > 0) {
      win.style.left = clamp((100 * s) / T, 0, 99) + '%';
      win.style.width = clamp((100 * Math.min(n, Math.max(0.1, T - s))) / T, 1, 100) + '%';
    } else {
      win.style.left = '0%'; win.style.width = '100%';
    }
    const rows = projectVideoCandidates().find(x => x.nodeId === st.sourceNodeId);
    if (rows && !st.durationTotal) $('#gs-clip-len-label').textContent = 'Video selected';
  }

  // ---------------- Engine & HeadView setup ----------------

  async function ensureEngine() {
    if (st.engineBusy || destroyed) return;
    st.engineBusy = true;
    const bar = $('#gs-engine-bar'), txt = $('#gs-engine-text'), fill = $('#gs-engine-fill');
    try {
      const r = await api('/api/v1/gnm-studio/ensure', 'POST', { start: true, install: true });
      if (destroyed) return;
      if (r.ready) {
        st.engineReady = true;
        bar.className = 'gs-bar ok';
        txt.textContent = r.stage || 'GNM Studio engine ready ✓';
        fill.style.width = '100%';
        if (!st.modelReady) loadModelAndInitView().catch(e => {
          bar.className = 'gs-bar err';
          txt.textContent = '3D head model load error: ' + (e.message || e);
        });
      } else {
        st.engineReady = false;
        bar.className = 'gs-bar';
        fill.style.width = Math.max(6, Number(r.progress) || 30) + '%';
        txt.textContent = r.stage || (r.bootstrapping ? 'Setting up GNM Studio (one-time download)…' : 'Starting GNM Studio engine…');
        st.engineTimer = setTimeout(() => { st.engineTimer = null; ensureEngine(); }, r.bootstrapping ? 2000 : 1400);
      }
    } catch (e) {
      if (!destroyed) {
        bar.className = 'gs-bar err';
        txt.textContent = 'Engine setup: ' + ((e && e.message) || 'failed');
        fill.style.width = '10%';
        st.engineTimer = setTimeout(() => { st.engineTimer = null; ensureEngine(); }, 5000);
      }
    } finally {
      st.engineBusy = false;
    }
  }

  async function loadModelAndInitView() {
    const r = await api('/api/v1/gnm-studio/data', 'POST', { op: 'model' });
    if (destroyed) return;
    st.m = await readBlobUrl(mediaUrl(r.url));
    if (destroyed) return;
    st.view = new HeadView($('#gs-gl-canvas'), st.m);
    st.view.person = { base: st.m.base, joints: st.m.joints };
    st.modelReady = true;
    $('#gs-view-msg').style.display = 'none';
    $('#gs-head-hint').textContent = 'Read a video or write acting in Script — head is ready.';
    buildPresetChips();
    buildSliderTabs();
    applyFacePerson();
    refreshSettingsVisibility();
    layout();
    marks();
    updateOutInfo();
  }

  function applyFacePerson() {
    if (!st.view) return;
    if (live() || st.faceMode !== 'Random') {
      if (!live() && st.faceMode === 'Neutral') st.view.person = { base: st.m.base, joints: st.m.joints };
      return;
    }
    api('/api/v1/gnm-studio/data', 'POST', { op: 'face', seed: st.faceSeed }).then(r => readBlobUrl(mediaUrl(r.url))).then(d => {
      if (!destroyed && !live() && st.faceMode === 'Random') { st.view.person = { base: d.base, joints: d.joints }; paint(); }
    }).catch(() => {});
  }

  function buildPresetChips() {
    if (!st.m) return;
    const grid = $('#gs-preset-grid');
    const presets = st.m.info.presets || {};
    grid.innerHTML = Object.entries(presets).map(([k, [label]]) => `<button type="button" class="gs-chip" data-preset="${esc(k)}" title="Apply ${esc(label)} block at playhead">${esc(label)}</button>`).join('');
    grid.querySelectorAll('[data-preset]').forEach(b => {
      b.onclick = () => applyPreset(b.getAttribute('data-preset'));
    });
  }

  function buildSliderTabs() {
    const I = st.m.info;
    const groups = [...new Set(Object.values(I.expressions).map(e => e[1]))].concat('Head + eyes');
    const tabs = $('#gs-slider-tabs');
    tabs.innerHTML = groups.map(g => `<button type="button" class="gs-tab${st.tab === g ? ' on' : ''}" data-sltab="${esc(g)}">${esc(g)}</button>`).join('');
    tabs.querySelectorAll('[data-sltab]').forEach(b => {
      b.onclick = () => { st.tab = b.getAttribute('data-sltab'); tabs.querySelectorAll('.gs-tab').forEach(x => x.classList.toggle('on', x === b)); fillSliders(); };
    });
    fillSliders();
  }

  function fillSliders() {
    if (!st.m) return;
    const I = st.m.info;
    let rows;
    if (st.tab === 'Head + eyes') {
      rows = Object.entries(HEAD_SLIDERS).map(([n, [l, m, g]]) => [n, l, g, m, 1]);
    } else {
      rows = Object.entries(I.expressions).filter(([, e]) => e[1] === st.tab).map(([n, e]) => [n, e[0], 'face', I.limit, 0.01]);
    }
    const box = $('#gs-slider-box');
    box.innerHTML = '';
    st.sliderRows = rows.map(([n, label, g, max]) => {
      const lab = document.createElement('label');
      lab.title = label + ' (double-click to reset 0)';
      lab.ondblclick = () => { const b = curBlock(); if (b) editBlocks(() => { b[g][n] = 0; }); };
      const b = document.createElement('b');
      b.textContent = label;
      b.style.fontWeight = '400'; b.style.overflow = 'hidden'; b.style.textOverflow = 'ellipsis'; b.style.whiteSpace = 'nowrap';
      const inp = document.createElement('input');
      inp.type = 'range'; inp.max = String(max);
      const out = document.createElement('output');
      lab.append(b, inp, out);
      let before = null;
      inp.oninput = () => {
        if (before === null) before = JSON.stringify(st.editState.blocks);
        const blk = blockAtPlayhead('My face', 'add');
        blk[g][n] = +inp.value;
        fullBlock(blk);
        inp.value = inp.value;
        out.textContent = g === 'face' ? Math.round((+inp.value) * 100) + '%' : Math.round(+inp.value) + '°';
        marks(); updateBlockBar(); paint();
      };
      inp.onchange = () => { if (before !== null) pushUndo(before); before = null; changedBlocks(); };
      box.appendChild(lab);
      return { n, g, max, inp, out };
    });
    updateSliderValues();
  }

  function updateSliderValues() {
    const b = curBlock();
    for (const r of st.sliderRows) {
      r.inp.min = (r.g === 'face' && !(live() && b && b.mode !== 'replace')) ? '0' : String(-r.max);
      const v = (b && b[r.g] && b[r.g][r.n]) || 0;
      r.inp.value = v;
      r.out.textContent = r.g === 'face' ? Math.round(v * 100) + '%' : Math.round(v) + '°';
    }
  }

  // ---------------- Motion helpers & base fetching ----------------

  function live() { return !!(st.info && st.info.base); }
  function moving() { return !!(st.info && st.info.moving); }
  function length() {
    if (live()) return st.info.length || 4;
    return Math.max(0.4, Math.min(14, Number($('#gs-seconds').value) || 4));
  }
  function fps() { return live() ? (st.info.fps || 24) : (Number($('#gs-script-fps').value) || 24); }

  function effectiveFraming() {
    const f = st.framing || 'Auto';
    const same = live() && !!st.hasFocal;
    if (f === 'Auto') return same ? 'Same as input' : 'Head';
    if (f === 'Same as input' && !same) return 'Head';
    return f;
  }

  function pictureSize() {
    const c = st.size || 'Auto';
    const even = (w, h) => [Math.max(64, Math.floor(w / 2) * 2), Math.max(64, Math.floor(h / 2) * 2)];
    const src = (st.base && st.base.size) ? st.base.size : null;
    if (c === 'Same as input' && src) return even(src[0], src[1]);
    const [w, h] = RATIOS[c] || src || [1, 1];
    let k = (Number(st.longestSide) || 640) / Math.max(w, h);
    if (!RATIOS[c] && src) k = Math.min(1, k);
    const n = x => Math.max(64, Math.floor((x * k) / 16 + 0.5) * 16);
    return [n(w), n(h)];
  }

  function updateOutInfo() {
    const [W, H] = pictureSize();
    $('#gs-out-info').textContent = `Result: ${W} × ${H}px · ${Math.max(1, Math.round(length() * fps()))} frames @ ${Math.round(fps())}fps`;
  }

  async function fetchBaseSlice(i) {
    const key = st.info && st.info.base;
    if (!key) return;
    const a = Math.floor(i / 24) * 24;
    if (st.frames.has(a) && st.frames.get(a)) return;
    if (st.frames.get(a) === 'loading') return;
    st.frames.set(a, 'loading');
    try {
      const res = await api('/api/v1/gnm-studio/data', 'POST', { op: 'motion', key, from: a, count: 24 });
      const d = await readBlobUrl(mediaUrl(res.url));
      if (!st.info || st.info.base !== key || destroyed) return;
      const N3 = d.base.length;
      const person = (st.base && st.base.person) || { base: d.base, joints: d.joints };
      if (!st.base) st.base = { person, size: d.info.size, focal: d.info.focal, frames: d.info.frames };
      st.hasFocal = !!d.info.focal;
      const arr = Array.from({ length: d.offset_scale.length }, (_, n) => ({
        person, scale: d.offset_scale[n],
        offset: d.offset.subarray(n * N3, (n + 1) * N3),
        rotations: [0, 1, 2, 3].map(j => Array.from(d.rotations.subarray(n * 36 + j * 9, n * 36 + j * 9 + 9))),
        move: d.translation ? Array.from(d.translation.subarray(n * 3, n * 3 + 3)) : null,
        size: d.info.size, focal: d.info.focal,
      }));
      st.frames.set(a, arr);
      if (!st.playing) paint();
    } catch (e) {
      st.frames.delete(a);
      throw e;
    }
  }

  function baseAt(t) {
    if (!st.info || !st.info.base || !st.base) return null;
    const i = indexAt(t);
    const a = Math.floor(i / 24) * 24;
    fetchBaseSlice(i).catch(() => {});
    if (a + 24 < st.base.frames) fetchBaseSlice(i + 24).catch(() => {});
    const f = st.frames.get(a);
    if (Array.isArray(f) && f[i - a]) { st.lastBase = f[i - a]; return st.lastBase; }
    return st.lastBase || null;
  }

  function indexAt(t) {
    return st.base ? clamp(Math.round(t * st.info.fps), 0, st.base.frames - 1) : 0;
  }

  function photoAt(t) {
    const n = st.info ? (st.info.pictures || 0) : 0;
    if (!n || !st.info.picture_base) return null;
    const i = Math.min(indexAt(t), n - 1);
    for (let k = i; k < Math.min(n, i + 5); k += 1) {
      if (!st.pics.has(k)) {
        const im = new Image();
        st.pics.set(k, im);
        im.onload = () => { if (!st.playing && !destroyed) paint(); };
        im.src = mediaUrl(`${st.info.picture_base}${String(k).padStart(4, '0')}.jpg`);
      }
    }
    const im = st.pics.get(i);
    if (im && im.complete && im.naturalWidth) st.lastPic = im;
    return st.lastPic || null;
  }

  // ---------------- Blocks / script / edit state ----------------

  function pushUndo(beforeJson) {
    if (beforeJson && JSON.stringify(st.editState.blocks) !== beforeJson) {
      st.undo.push(beforeJson);
      if (st.undo.length > 80) st.undo.shift();
      st.redo = [];
    }
  }

  function editBlocks(f) {
    const before = JSON.stringify(st.editState.blocks);
    f();
    pushUndo(before);
    changedBlocks();
  }

  function changedBlocks() {
    marks(); updateBlockBar(); updateSliderValues(); paint();
    try { window.__gsLastPoses = JSON.stringify(st.editState); } catch (_) {}
  }

  function posesJson() { return JSON.stringify(st.editState); }

  function curBlock(t = st.editState.playhead) {
    return st.editState.blocks.find(b => b.start - 1e-6 <= t && t < b.end - 1e-6) || null;
  }

  function gapAt(t) {
    let a = 0, b = length();
    for (const x of st.editState.blocks) {
      if (x.end <= t + 1e-6) a = Math.max(a, x.end);
      if (x.start > t) b = Math.min(b, x.start);
    }
    return [a, b];
  }

  function blockAtPlayhead(name, mode) {
    let b = curBlock();
    if (b) return b;
    const t = st.editState.playhead, [lo, hi] = gapAt(t);
    const s = clamp(t - 0.5, lo, Math.max(lo, hi - 1));
    const e = Math.min(hi, Math.max(s + 0.12, s + 1));
    b = { name, start: r3(s), end: r3(e), strength: 1, mode, ...blankPose() };
    st.editState.blocks.push(b);
    st.editState.blocks.sort((x, y) => x.start - y.start);
    return b;
  }

  function fullBlock(b) {
    const w = () => blockWeights(st.editState.blocks, st.editState.playhead, length(), st.editState.blend)[st.editState.blocks.indexOf(b)];
    if (b && (w() || 0) < 0.98) seek((b.start + b.end) / 2);
  }

  function applyPreset(key) {
    if (!st.m) return;
    const entry = st.m.info.presets[key];
    if (!entry) return;
    const [label, faceSet] = entry;
    editBlocks(() => {
      const b = blockAtPlayhead(label, live() ? 'replace' : 'add');
      b.name = label;
      b.mode = live() ? 'replace' : 'add';
      b.points = {};
      b.face = Object.assign({}, faceSet);
      fullBlock(b);
    });
  }

  function blockPoseAt(t) {
    const B = st.editState.blocks;
    const W = blockWeights(B, t, length(), st.editState.blend);
    let p = scriptAt(st.keys, t), keep = 1;
    B.forEach((b, i) => { if (b.mode === 'replace') keep *= 1 - W[i]; });
    if (keep < 1) {
      p = Object.assign({}, p, {
        face: Object.fromEntries(Object.entries(p.face || {}).map(([n, v]) => [n, v * keep])),
        points: Object.fromEntries(Object.entries(p.points || {}).map(([n, v]) => [n, v.map(x => x * keep)])),
      });
    }
    B.forEach((b, i) => { const k = W[i] * b.strength; if (k) p = mixPose(p, b, (x, y) => x + y * k); });
    return [p, keep * (live() ? st.originalStrength : 1)];
  }

  let scriptTimer = null;
  function scheduleScriptParse() {
    clearTimeout(scriptTimer);
    scriptTimer = setTimeout(() => parseScriptNow(), 320);
  }

  async function parseScriptNow() {
    if (destroyed) return;
    const text = $('#gs-script').value || '';
    st.script = text;
    if (!text.trim()) {
      st.keys = []; st.missed = []; st.labels = [];
      updateScriptNote(); marks(); paint();
      return;
    }
    try {
      const r = await api('/api/v1/gnm-studio/data', 'POST', { op: 'script', text, seconds: length() });
      const d = JSON.parse(r.result_json || '{}');
      st.keys = d.keys || []; st.missed = d.missed || []; st.labels = d.labels || [];
      updateScriptNote(); marks(); paint();
    } catch (e) { /* transient */ }
  }

  function updateScriptNote() {
    const el = $('#gs-script-note');
    if (st.missed.length) {
      el.style.display = 'block';
      el.textContent = `Not understood in script: "${st.missed.join('", "')}" — try standard words like happy, angry, kiss, winks left, looks right.`;
    } else {
      el.style.display = 'none'; el.textContent = '';
    }
  }

  function refreshSettingsVisibility() {
    const lv = live();
    $('#gs-orig-strength-row').style.display = lv ? 'block' : 'none';
    $('#gs-natural-row').style.display = lv && moving() ? 'none' : 'flex';
    $('#gs-face-row').style.display = lv ? 'none' : 'flex';
    $('#gs-photo-row').style.display = $('#gs-use-mode').value === 'Video only' ? 'none' : 'block';
    $('#gs-orig-strength-out').textContent = Math.round(st.originalStrength * 100) + '%';
    updateOutInfo();
  }

  // ---------------- Timeline, playhead & rendering ----------------

  let previewAudio = null;

  function ensurePreviewAudio() {
    if (previewAudio) return previewAudio;
    previewAudio = document.createElement('video');
    previewAudio.preload = 'auto';
    previewAudio.playsInline = true;
    previewAudio.muted = false;
    previewAudio.style.display = 'none';
    previewAudio.setAttribute('data-gs-preview-audio', '1');
    root.appendChild(previewAudio);
    return previewAudio;
  }

  function syncPreviewAudio(forceSeek) {
    if (!previewAudio && !forceSeek) return;
    const a = ensurePreviewAudio();
    const src = (st.srcVideoUrl || '').trim();
    if (!src) { try { a.pause(); } catch (_) {} return; }
    if (a.dataset.srcUrl !== src) {
      a.dataset.srcUrl = src;
      a.src = src;
      a.load();
    }
    a.muted = st.audioOn === false;
    a.volume = 1;
    const trimS = Number($('#gs-start-at').value) || 0;
    const targetT = Math.max(0, trimS + st.editState.playhead);
    if (a.readyState >= 1 && (forceSeek || Math.abs(a.currentTime - targetT) > 0.14)) {
      try { a.currentTime = targetT; } catch (_) {}
    }
    if (st.playing && st.audioOn !== false) {
      if (a.paused) a.play().catch(() => {});
    } else if (!a.paused) {
      try { a.pause(); } catch (_) {}
    }
  }

  function seek(t) {
    const f = fps(), L = length();
    st.editState.playhead = clamp(Math.round(t * f) / f, 0, Math.max(0, L - 1 / f));
    if (previewAudio) syncPreviewAudio(true);
  }

  function clockUpdate() {
    $('#gs-clock').textContent = `${st.editState.playhead.toFixed(2)} / ${length().toFixed(1)} s`;
    const c = curBlock();
    $('#gs-moment-note').textContent = c ? `${c.name} (${c.mode})` : (live() ? 'original, unchanged here' : 'script / neutral');
  }

  function marks() {
    const L = length();
    const pc = (t) => clamp((100 * t) / L, 0, 100);
    st.editState.playhead = clamp(st.editState.playhead, 0, Math.max(0, L - 1 / fps()));
    const now = curBlock();
    const Ss = st.labels.filter(s => s[0] < L), B = st.editState.blocks.filter(b => b.start < L);
    const track = $('#gs-track');
    track.innerHTML = '';
    const place = (d, a, b) => { d.style.left = pc(a) + '%'; d.style.width = Math.max(0.5, pc(b) - pc(a)) + '%'; return d; };
    Ss.forEach((s, i) => track.appendChild(place(Object.assign(document.createElement('div'), { className: 's', textContent: s[1], title: s[1] }), s[0], Ss[i + 1]?.[0] ?? L)));
    B.forEach(b => {
      const d = place(Object.assign(document.createElement('div'), { className: 'b' + (b === now ? ' on' : ''), textContent: b.name, title: `${b.name}: ${b.start.toFixed(2)}–${b.end.toFixed(2)}s (${b.mode})` }), b.start, b.end);
      d._block = b;
      track.appendChild(d);
    });
    if (!B.length && !Ss.length) track.appendChild(Object.assign(document.createElement('div'), { className: 'empty', textContent: live() ? 'Original acting unchanged — click an expression to edit a moment' : 'Click a preset or write a script to animate' }));
    const nowEl = document.createElement('div');
    nowEl.className = 'now'; nowEl.style.left = pc(st.editState.playhead) + '%';
    track.appendChild(nowEl);
    st.nowEl = nowEl;
    clockUpdate();
  }

  function updateBlockBar() {
    const b = curBlock();
    $('#gs-undo').disabled = !st.undo.length;
    $('#gs-redo').disabled = !st.redo.length;
    const box = $('#gs-sel-box');
    if (!b) {
      box.innerHTML = `<div style="color:#64748b">${live() ? 'This moment is unchanged. Click an expression above or drag the 3D face.' : 'Click an expression to add a block, or write a script below.'}</div>`;
      return;
    }
    box.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap">
        <strong>${esc(b.name)}</strong>
        <span style="font-size:11.5px;color:#475569">${b.start.toFixed(2)} – ${b.end.toFixed(2)} s</span>
      </div>
      <div class="gs-row">
        <label style="font-size:11px">Strength <input type="range" id="gs-b-strength" min="0" max="1.5" step="0.05" value="${b.strength}" style="width:80px"> <span id="gs-b-str-out">${Math.round(b.strength * 100)}%</span></label>
        ${live() ? `<select id="gs-b-mode" style="font-size:11px;padding:3px;border:1px solid #cbd5e1;border-radius:5px"><option value="replace" ${b.mode === 'replace' ? 'selected' : ''}>Replace original</option><option value="add" ${b.mode === 'add' ? 'selected' : ''}>Add to original</option></select>` : ''}
        <button type="button" class="btn sm ghost gs-b" id="gs-b-whole">Whole clip</button>
        <button type="button" class="btn sm ghost gs-b" id="gs-b-del">Delete</button>
      </div>`;
    const iStr = $('#gs-b-strength');
    let before = null;
    iStr.oninput = () => { before ??= JSON.stringify(st.editState.blocks); b.strength = +iStr.value; $('#gs-b-str-out').textContent = Math.round(b.strength * 100) + '%'; fullBlock(b); paint(); };
    iStr.onchange = () => { pushUndo(before); before = null; changedBlocks(); };
    const bm = $('#gs-b-mode');
    if (bm) bm.onchange = () => editBlocks(() => { b.mode = bm.value; });
    $('#gs-b-whole').onclick = () => editBlocks(() => {
      const others = st.editState.blocks.filter(x => x !== b);
      b.start = Math.max(0, ...others.filter(x => x.end <= b.start + 1e-6).map(x => x.end));
      b.end = Math.min(length(), ...others.filter(x => x.start >= b.end - 1e-6).map(x => x.start));
    });
    $('#gs-b-del').onclick = () => editBlocks(() => { st.editState.blocks = st.editState.blocks.filter(x => x !== b); });
  }

  function onTimelinePointerDown(e) {
    play(false);
    const t0 = performance.now();
    const targetBlock = e.target.closest('.b');
    const bObj = targetBlock ? targetBlock._block : null;
    const track = $('#gs-track');
    const L = length();
    const r = track.getBoundingClientRect();
    const sec = (x) => (x / r.width) * L;
    const before = JSON.stringify(st.editState.blocks);
    const go = (clientX) => {
      seek(sec(clientX - r.left));
      marks(); updateBlockBar(); updateSliderValues(); paint();
    };
    if (!bObj) {
      go(e.clientX);
      dragging(track, e, (dx) => go(e.clientX + dx), () => {});
      return;
    }
    const q = targetBlock.getBoundingClientRect();
    const wide = q.width > 24;
    const part = wide && e.clientX < q.left + 9 ? 'a' : (wide && e.clientX > q.right - 9 ? 'b' : 'all');
    const others = st.editState.blocks.filter(x => x !== bObj);
    const { start, end } = bObj;
    const lo = Math.max(0, ...others.filter(x => x.end <= start + 1e-6).map(x => x.end));
    const hi = Math.min(L, ...others.filter(x => x.start >= end - 1e-6).map(x => x.start));
    const snapT = (t) => r3(Math.round(t * fps()) / fps());
    const minLen = Math.max(0.08, 2 / fps());
    dragging(track, e, (dx) => {
      const d = sec(dx);
      if (part === 'a') bObj.start = clamp(snapT(start + d), lo, end - minLen);
      else if (part === 'b') bObj.end = clamp(snapT(end + d), start + minLen, hi);
      else {
        const n = end - start;
        bObj.start = r3(clamp(snapT(start + d), lo, Math.max(lo, hi - n)));
        bObj.end = r3(bObj.start + n);
      }
      seek((bObj.start + bObj.end) / 2);
      marks(); updateBlockBar(); updateSliderValues(); paint();
    }, (moved) => {
      if (moved) pushUndo(before);
      changedBlocks();
      if (!moved) go(e.clientX);
    });
  }

  function onTrackTrimPointerDown(e) {
    const T = st.durationTotal || 0;
    if (T <= 0) return;
    const range = $('#gs-trim-range');
    const r = range.getBoundingClientRect();
    const win = $('#gs-trim-win').getBoundingClientRect();
    let s0 = Number($('#gs-start-at').value) || 0;
    let n0 = Math.min(Number($('#gs-seconds').value) || 4, T - s0);
    const part = (e.clientX < win.left - 2 || e.clientX > win.right + 2) ? 'jump' : (e.clientX < win.left + 9 ? 'a' : (e.clientX > win.right - 9 ? 'b' : 'all'));
    const put = (a, b) => {
      $('#gs-start-at').value = String(Math.round(a * 10) / 10);
      $('#gs-seconds').value = String(Math.max(0.4, Math.round(b * 10) / 10));
      updateTrimUi();
    };
    if (part === 'jump') {
      put(clamp(((e.clientX - r.left) / r.width) * T - n0 / 2, 0, Math.max(0, T - n0)), n0);
      s0 = Number($('#gs-start-at').value);
    }
    dragging(range, e, (dx) => {
      const d = (dx / r.width) * T;
      if (part === 'a') { const a = clamp(s0 + d, 0, s0 + n0 - 0.4); put(a, s0 + n0 - a); }
      else if (part === 'b') put(s0, clamp(n0 + d, 0.4, T - s0));
      else put(clamp(s0 + d, 0, Math.max(0, T - n0)), n0);
    }, () => scheduleScriptParse());
  }

  function layout() {
    const panes = $$('.gs-pane');
    for (const p of panes) {
      const canv = Array.from(p.querySelectorAll('canvas'));
      for (const c of canv) {
        const w = Math.round(c.clientWidth * st.dpr), h = Math.round(c.clientHeight * st.dpr);
        if (w && h && (c.width !== w || c.height !== h)) { c.width = w; c.height = h; }
      }
    }
    paint();
  }

  function drawOriginalOntoCanvas(t, base) {
    const c = $('#gs-orig-canvas').getContext('2d');
    const w = $('#gs-orig-canvas').width, h = $('#gs-orig-canvas').height;
    c.clearRect(0, 0, w, h);
    if (!st.m || !st.view) return;
    const im = st.show3dOrig ? null : photoAt(t);
    if (im && !(st.close && base && base.focal)) {
      const k = Math.min(w / im.naturalWidth, h / im.naturalHeight), ww = im.naturalWidth * k, hh = im.naturalHeight * k;
      c.drawImage(im, (w - ww) / 2, (h - hh) / 2, ww, hh);
      return;
    }
    // Render original 3D GNM head into view canvas then blit onto 2D canvas
    const v = st.view;
    v.camera(base && base.focal ? 'Same as input' : 'Head', ...(base && base.focal ? base.size : [768, 768]), base || undefined);
    v.pose(blankPose(), base || undefined, 1);
    v.look(st.close);
    v.draw(st.style, st.background);
    c.drawImage($('#gs-gl-canvas'), 0, 0, w, h);
  }

  function renderFrame(playing = false) {
    const v = st.view;
    if (!v || !$('#gs-gl-canvas').width) return;
    const [W, H] = pictureSize();
    const t = st.editState.playhead, base = baseAt(t);
    let [p, keep] = blockPoseAt(t);
    if (playing && st.naturalMovement && !moving()) {
      const a = alivePose(t);
      p = mixPose(p, a.p, (x, y) => x + y);
      const closed = Math.max(p.face.blink || 0, p.face.wink_left || 0, p.face.wink_right || 0, 0);
      p.face.blink = (p.face.blink || 0) + a.blink * Math.max(0, 1 - closed);
    }
    drawOriginalOntoCanvas(t, base);
    v.camera(effectiveFraming(), W, H, base || undefined);
    v.pose(p, base || undefined, keep);
    v.look(st.close);
    v.draw(st.style, st.background);

    const oc = $('#gs-over-canvas').getContext('2d'), w = $('#gs-over-canvas').width, h = $('#gs-over-canvas').height, k = st.dpr;
    oc.clearRect(0, 0, w, h);
    st.spots = [];
    if (!st.close) {
      const [l, a, r, b] = v.frameBox();
      oc.fillStyle = '#1e293b';
      oc.fillRect(0, 0, l * w, h); oc.fillRect(r * w, 0, w, h); oc.fillRect(0, 0, w, a * h); oc.fillRect(0, b * h, w, h);
    }
    if (playing) { $('#gs-head-hint').textContent = ''; return; }
    const on = st.inside || st.drag;
    const dot = (id, kind, pt, r, ring) => {
      let [x, y] = v.project(pt);
      const hot = st.hot === id;
      if (id.startsWith('lid')) y += ((id.endsWith('up') ? -9 : 9) * k) / h;
      if (kind === 'tilt') y = Math.max(y, (46 * k) / h);
      st.spots.push({ id, kind, x: x * w, y: y * h });
      if (!on) return;
      oc.beginPath(); oc.arc(x * w, y * h, (hot ? r + 2 : r) * k, 0, 7); oc.lineWidth = 1.5 * k;
      oc.strokeStyle = ring ? (hot ? '#fff' : '#ff8a3d') : '#0009';
      if (!ring) { oc.fillStyle = hot ? '#fff' : '#ff8a3d'; oc.fill(); }
      oc.stroke();
    };
    for (const n in v.info.handles) dot(n, 'point', v.handle(n), 3.6);
    dot('eye2', 'eye', v.eye(2), 6.5, true); dot('eye3', 'eye', v.eye(3), 6.5, true); dot('tilt', 'tilt', v.top(), 6, true);

    const id = st.hot;
    const name = !id ? '' : id === 'tilt' ? 'Drag sideways to tilt the head'
      : id.startsWith('eye') ? 'Drag to change where the eyes look'
      : id === 'head' ? '' : `Drag to move the ${PART_LABEL[id.split('_')[0]] || 'point'}`;
    $('#gs-head-hint').textContent = st.drag ? '' : name || (on ? 'Drag a dot to shape the face, drag head to turn · click timeline to seek' : '');
  }

  function paint() {
    if (st.playing || st.paintPending) return;
    st.paintPending = true;
    requestAnimationFrame(() => { st.paintPending = false; if (!st.playing && !destroyed) renderFrame(false); });
  }

  function play(on) {
    if (on && length() <= 0.05) return;
    if (st.playing === on) return;
    st.playing = on;
    const btn = $('#gs-play-btn');
    btn.textContent = on ? '■ Stop' : '▶ Play';
    btn.classList.toggle('primary', !on);
    if (!on) {
      if (previewAudio) { try { previewAudio.pause(); } catch (_) {} }
      seek(st.editState.playhead); clockUpdate(); paint(); return;
    }
    ensurePreviewAudio();
    syncPreviewAudio(true);
    let last = performance.now();
    const tick = (now) => {
      if (!st.playing || destroyed) return;
      const prevPh = st.editState.playhead;
      st.editState.playhead = (st.editState.playhead + (now - last) / 1000) % length();
      last = now;
      const wrapped = st.editState.playhead < prevPh - 0.2;
      syncPreviewAudio(wrapped);
      if (st.nowEl) st.nowEl.style.left = (100 * st.editState.playhead) / length() + '%';
      clockUpdate();
      renderFrame(true);
      st.rafId = requestAnimationFrame(tick);
    };
    st.rafId = requestAnimationFrame(tick);
  }

  // ---------------- Face handle dragging on overlay canvas ----------------

  function overCoords(e) {
    const r = $('#gs-over-canvas').getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * $('#gs-over-canvas').width, ((e.clientY - r.top) / r.height) * $('#gs-over-canvas').height];
  }

  function pickSpot(e) {
    const [x, y] = overCoords(e);
    let best = null, d = 14 * st.dpr;
    for (const s of st.spots || []) {
      const q = Math.hypot(s.x - x, s.y - y) + (s.kind === 'eye' ? 3 * st.dpr : 0);
      if (q < d) { d = q; best = s; }
    }
    return best;
  }

  function onHandleGrab(e) {
    if (e.button || !st.view) return;
    if (st.playing) { play(false); renderFrame(false); }
    const s = pickSpot(e), id = s ? s.id : 'head';
    const v = st.view, before = JSON.stringify(st.editState.blocks);
    const w = $('#gs-over-canvas').width, h = $('#gs-over-canvas').height;
    const scale = w / $('#gs-over-canvas').getBoundingClientRect().width;
    const other = /_L(_|$)/.test(id) ? id.replace('_L', '_R') : id.replace('_R', '_L');
    let k = null, start = null, reach = null, mm = 1, force = 1;
    const ready = () => {
      k = blockAtPlayhead('My face', 'add');
      fullBlock(k);
      start = copyJson(k);
      force = Math.max(0.2, k.strength);
      const base = baseAt(st.editState.playhead), [p, keep] = blockPoseAt(st.editState.playhead);
      v.camera(effectiveFraming(), ...pictureSize(), base || undefined);
      v.pose(p, base || undefined, keep);
      v.look(st.close);
      reach = s && s.kind === 'point' ? v.reach(id) : null;
      mm = s && s.kind === 'eye' ? (v.zoom.k * v.cam.focal * 0.0125) / -v.eye(2)[2] : 1;
    };
    st.drag = true; st.hot = id;
    $('#gs-over-canvas').style.cursor = 'grabbing';
    dragging($('#gs-over-canvas'), e, (px, py, ev) => {
      if (!k) ready();
      const dx = (px * scale) / w / force, dy = (py * scale) / h / force;
      if (reach) {
        const [a, b] = reach, det = a[0] * b[1] - a[1] * b[0];
        const max = id.startsWith('chin') ? 32 : (id.startsWith('lid') ? 14 : 20);
        const p0 = start.points[id] || [0, 0];
        if (Math.abs(det) < 1e-9) return;
        const m = [(dx * b[1] - dy * b[0]) / det, (dy * a[0] - dx * a[1]) / det];
        const set = (n, q) => {
          k.points[n] = q.map((z, i) => r3(clamp(z, -1 * (id.startsWith('lid') && !i ? 3 : max), id.startsWith('lid') && !i ? 3 : max)));
        };
        set(id, [p0[0] + m[0], p0[1] + m[1]]);
        if (st.mirror && other !== id) {
          const o = start.points[other] || [0, 0];
          set(other, [o[0] - m[0], o[1] + m[1]]);
        }
      } else {
        const u = (px * scale) / st.dpr / force, q = (py * scale) / st.dpr / force;
        const put = (g, n, d, mx) => { k[g][n] = +clamp((start[g][n] || 0) + d, -mx, mx).toFixed(2); };
        if (s && s.kind === 'eye') { put('eyes', 'side', ((dx * w) / mm) * 57, 35); put('eyes', 'up', ((-dy * h) / mm) * 57, 25); }
        else if ((s && s.kind === 'tilt') || ev.shiftKey) put('head', 'tilt', u * 0.3, 45);
        else { put('head', 'turn', u * 0.4, 75); put('head', 'nod', -q * 0.32, 45); }
      }
      marks(); updateBlockBar(); updateSliderValues(); paint();
    }, () => {
      st.drag = false;
      $('#gs-over-canvas').style.cursor = 'grab';
      pushUndo(before);
      changedBlocks();
    });
  }

  // ---------------- Read video job ----------------

  async function runCaptureJob() {
    if (st.busyCapture || st.busyRender) { toast('Another job is running — wait for it to finish or cancel it', true, 4000); return; }
    if (!st.engineReady) { toast('GNM Studio engine is not ready yet — see top bar', true, 4000); return; }

    let videoUrl = $('#gs-src-url-in').value.trim() || st.srcVideoUrl;
    let photoUrl = ($('#gs-photo-url-in').value.trim() || $('#gs-photo-sel').value || st.srcPhotoUrl).trim();
    const use = $('#gs-use-mode').value || 'Video only';
    if (use === 'Photo only') {
      videoUrl = '';
      if (!photoUrl) { toast('Choose or upload a face photo first for Photo only mode', true, 4500); return; }
    } else {
      if (!videoUrl) { toast('Choose a video from the list, upload one, or paste a /media/ video URL', true, 4500); return; }
      if (use === 'Both' && !photoUrl) { toast("For \"Photo's face + video's acting\" also choose a face photo", true, 4500); return; }
    }

    st.srcVideoUrl = videoUrl; st.srcPhotoUrl = photoUrl; st.useMode = use;
    st.busyCapture = true;
    const wrap = $('#gs-read-prog-wrap'), fill = $('#gs-read-fill'), label = $('#gs-read-label'), btn = $('#gs-read-btn');
    wrap.style.display = ''; fill.style.width = '2%';
    label.textContent = 'Starting video face read…';
    btn.disabled = true;
    try {
      const r = await api('/api/v1/gnm-studio/job/start', 'POST', {
        kind: 'capture',
        src_video_url: videoUrl, src_photo_url: photoUrl, use,
        start_at: Number($('#gs-start-at').value) || 0,
        seconds: Number($('#gs-seconds').value) || 4,
        video_fps: $('#gs-video-fps').value || '12',
        capture_side: 512, smoothing: 1.0, face_reading: 'Fast',
        project_id: projectId(), canvas_id: canvasId, scene_id: opts.sceneId || S.activeSceneId || '', source_node_id: st.sourceNodeId,
      });
      st.jobId = r.job_id;
      let info = null;
      while (!destroyed) {
        await sleep(1200);
        const stt = await api('/api/v1/gnm-studio/job/status', 'POST', { job_id: r.job_id });
        const pct = Math.max(2, Number(stt.progress) || 0);
        fill.style.width = pct + '%';
        label.textContent = `${stt.stage || stt.state} · ${pct}%`;
        if (stt.state === 'error' || stt.state === 'cancelled') {
          throw new Error(stt.error || (stt.state === 'cancelled' ? 'Cancelled by user' : 'Face read failed'));
        }
        if (stt.state === 'done') { info = JSON.parse(stt.info_json || '{}'); break; }
      }
      if (!info) throw new Error('Read cancelled');
      st.info = info;
      st.voiceWavUrl = info.voice_wav_url || '';
      st.frames.clear(); st.pics.clear(); st.base = null; st.lastBase = null; st.lastPic = null;
      st.hasFocal = true;
      st.editState.playhead = 0;
      st.renderResult = null;
      await fetchBaseSlice(0);
      refreshSettingsVisibility(); updateTrimUi(); marks(); updateBlockBar(); layout(); scheduleScriptParse();
      label.textContent = `Read ✓ · ${info.frames} frames · landmark fit ${info.error} px avg error${info.has_voice ? ' · voice WAV extracted' : ''}`;
      updateVoiceNote();
      toast('Face read complete — click a moment and a preset to change acting');
      refreshMotionList();
    } catch (e) {
      label.textContent = 'Read failed: ' + ((e && e.message) || e);
      toast('Read video failed: ' + ((e && e.message) || e), true, 6500);
    } finally {
      st.busyCapture = false;
      btn.disabled = false;
      st.jobId = '';
    }
  }

  function updateVoiceNote() {
    const has = !!st.voiceWavUrl;
    $('#gs-h3-voice-note').textContent = has
      ? 'Original voice found from source video — can mux exact voice onto H3 output.'
      : 'No voice WAV extracted (script-only or silent source) — choose H3 native voice or add dialogue below.';
    if (!has) $('#gs-h3-voice').value = 'h3_native';
  }

  // ---------------- Render job ----------------

  function selectedMaps() {
    return $$('[data-gs-map]').filter(c => c.checked).map(c => c.getAttribute('data-gs-map'));
  }

  function currentRenderSig() {
    return JSON.stringify([
      st.info?.base || '', $('#gs-script').value, posesJson(), st.style, st.background, effectiveFraming(), st.size, st.longestSide,
      st.quality, st.originalStrength, st.naturalMovement, st.faceMode, st.faceSeed, st.voiceWavUrl, $('#gs-use-mode').value,
    ]);
  }

  async function runRenderJob() {
    if (st.busyRender || st.busyCapture) throw new Error('Another GNM job is currently running — wait for it or cancel it');
    if (!st.engineReady) throw new Error('GNM Studio engine is not ready yet');
    st.busyRender = true;
    st.jobCancel = false;
    const wrap = $('#gs-render-prog-wrap'), fill = $('#gs-render-fill'), label = $('#gs-render-label');
    wrap.style.display = ''; fill.style.width = '2%';
    label.textContent = 'Starting GNM render…';
    $('#gs-render-btn').disabled = true;
    $('#gs-render-cancel').style.display = '';
    $('#gs-render-btn').textContent = 'Rendering…';

    const spec = {
      kind: 'render',
      base_key: st.info && st.info.base ? st.info.base : '',
      script: $('#gs-script').value || '',
      poses: posesJson(),
      seconds: length(),
      fps: fps(),
      original_strength: st.originalStrength,
      natural_movement: st.naturalMovement,
      face: st.faceMode,
      face_seed: st.faceSeed,
      style: st.style,
      background: st.background,
      framing: effectiveFraming(),
      size: st.size,
      longest_side: Number(st.longestSide) || 640,
      quality: st.quality,
      maps: selectedMaps(),
      voice_wav_url: st.voiceWavUrl || '',
      src_video_url: st.srcVideoUrl || '',
      start_at: Number($('#gs-start-at').value) || 0,
      project_id: projectId(),
      canvas_id: canvasId, scene_id: opts.sceneId || S.activeSceneId || '', source_node_id: st.sourceNodeId,
    };

    try {
      const r = await api('/api/v1/gnm-studio/job/start', 'POST', spec);
      st.jobId = r.job_id;
      while (!destroyed) {
        if (st.jobCancel) {
          await api('/api/v1/gnm-studio/job/status', 'POST', { job_id: r.job_id, cancel: true }).catch(() => {});
          throw new Error('Render cancelled');
        }
        await sleep(1100);
        const stt = await api('/api/v1/gnm-studio/job/status', 'POST', { job_id: r.job_id });
        const pct = Math.max(2, Number(stt.progress) || 0);
        fill.style.width = pct + '%';
        label.textContent = `${stt.stage || stt.state} · ${pct}%`;
        if (stt.state === 'error' || stt.state === 'cancelled') throw new Error(stt.error || 'Render failed or cancelled');
        if (stt.state === 'done') {
          const info = JSON.parse(stt.info_json || '{}');
          st.renderResult = info;
          st.lastRenderSig = currentRenderSig();
          st.ingested = !!stt.ingested;
          fill.style.width = '100%';
          label.textContent = `Render complete ✓ — ${info.frames} frames, ${(info.duration_ms / 1000).toFixed(2)}s${st.ingested ? ' · takes placed on canvas ✓' : ''}`;
          showRenderResults(info);
          if (st.ingested) {
            try { window.dispatchEvent(new CustomEvent('flick:refresh-canvas')); } catch (_) {}
          }
          refreshMotionList();
          return info;
        }
      }
      throw new Error('Render interrupted');
    } finally {
      st.busyRender = false;
      $('#gs-render-btn').disabled = false;
      $('#gs-render-btn').textContent = 'Render head video + maps';
      $('#gs-render-cancel').style.display = 'none';
      st.jobId = '';
    }
  }

  function showRenderResults(info) {
    const box = $('#gs-render-results');
    box.style.display = '';
    const head = (info.outputs || []).find(o => o.kind === 'head');
    if (head) {
      const v = $('#gs-render-video');
      const url = mediaUrl(head.review_url || head.url);
      if (v.getAttribute('src') !== url) { v.setAttribute('src', url); v.load(); }
    }
    $('#gs-ingest-note').textContent = st.ingested
      ? '✓ Head video and selected maps are placed on Scene Canvas as video takes (wired with lineage from source).'
      : 'Files saved in studio media — also downloadable below.';
    const grid = $('#gs-out-grid');
    grid.innerHTML = (info.outputs || []).map(o => `
      <div class="gs-outcard">
        <img src="${esc(mediaUrl(o.poster_url || ''))}" alt="${esc(o.label)}">
        <div style="font-weight:700;margin:4px 0 2px">${esc(o.label)}</div>
        <div style="color:#64748b;font-size:10.5px">${o.width}×${o.height} · ${(o.duration_ms / 1000).toFixed(2)}s</div>
        <div class="gs-row" style="margin-top:4px">
          <a href="${esc(mediaUrl(o.url))}" target="_blank" style="color:#2563eb">Open MP4</a>
          <a href="${esc(mediaUrl(o.url))}" download style="color:#2563eb">Download</a>
        </div>
      </div>`).join('');
    if (info.motion_npz_url) {
      const a = $('#gs-motion-dl');
      a.setAttribute('href', mediaUrl(info.motion_npz_url));
      a.setAttribute('download', info.motion_npz_url.split('/').pop());
    }
  }

  // ---------------- Saved motions ----------------

  async function refreshMotionList() {
    try {
      const r = await api('/api/v1/gnm-studio/motions', 'POST', { action: 'list' });
      const d = JSON.parse(r.result_json || '{}');
      const sel = $('#gs-motion-list');
      sel.innerHTML = '<option value="">Saved motions…</option>' + (d.items || []).map(it => `<option value="${esc(it.name)}">${esc(it.name)} (${it.frames}f)</option>`).join('');
    } catch (_) {}
  }

  async function saveMotionClick() {
    try {
      await parseScriptNow();
      const name = ($('#gs-motion-name').value || 'my_acting').trim();
      const spec = { script: $('#gs-script').value || '', poses: posesJson(), seconds: length(), fps: fps(), original_strength: st.originalStrength, natural_movement: st.naturalMovement, face: st.faceMode, face_seed: st.faceSeed };
      const r = await api('/api/v1/gnm-studio/motions', 'POST', {
        action: 'save', name, base_key: st.info && st.info.base ? st.info.base : '', spec_json: JSON.stringify(spec),
      });
      const d = JSON.parse(r.result_json || '{}');
      toast('Saved motion: ' + (d.name || name) + ' (in GNM Studio motions & .npz downloadable)');
      refreshMotionList();
    } catch (e) {
      toast('Save motion failed: ' + ((e && e.message) || e), true, 5000);
    }
  }

  async function loadMotionClick() {
    const name = $('#gs-motion-list').value;
    if (!name) { toast('Choose a saved motion from the dropdown first', true, 3500); return; }
    if (st.busyCapture || st.busyRender) { toast('Wait for current job to finish before loading motion', true, 4000); return; }
    try {
      const r = await api('/api/v1/gnm-studio/motions', 'POST', { action: 'load', name });
      const d = JSON.parse(r.result_json || '{}');
      st.info = d.info; st.hasFocal = false;
      st.frames.clear(); st.pics.clear(); st.base = null; st.lastBase = null;
      st.voiceWavUrl = '';
      st.editState.blocks = []; st.editState.playhead = 0;
      await fetchBaseSlice(0);
      refreshSettingsVisibility(); marks(); updateBlockBar(); layout();
      toast('Loaded saved motion — you can edit it further or render / send to H3');
    } catch (e) {
      toast('Load motion failed: ' + ((e && e.message) || e), true, 5000);
    }
  }

  // ---------------- MiniMax H3 staging ----------------

  async function stageToH3() {
    const btn = $('#gs-to-h3-btn');
    if (st.busyRender || st.busyCapture) { toast('A GNM render/read is still running — wait for it to finish', true, 4000); return; }
    const faceUrl = ($('#gs-h3-face').value || '').trim();
    if (!faceUrl) { toast('Choose a target person photo (character face) for <Picture 1>', true, 5000); return; }
    if (!projectId()) { toast('Open a project before staging on MiniMax H3', true, 5000); return; }

    btn.disabled = true;
    const oldTxt = btn.textContent;
    try {
      await parseScriptNow();
      const sig = currentRenderSig();
      let info = st.renderResult;
      if (!info || st.lastRenderSig !== sig) {
        btn.textContent = 'Rendering latest GNM acting first…';
        info = await runRenderJob();
      }
      const head = (info.outputs || []).find(o => o.kind === 'head');
      if (!head || !head.url) throw new Error('Head MP4 render output missing');
      const voiceMode = $('#gs-h3-voice').value === 'original' && st.voiceWavUrl ? 'original' : 'h3_native';
      const voiceWav = st.voiceWavUrl || '';
      const hasAudio = !!voiceWav;
      const charRow = charList().find(c => (c.face_path || c.sheet_path) === faceUrl);
      const charName = charRow ? (charRow.name || 'Character') : 'Actor';

      const prompt = buildH3Prompt({ hasAudio, voiceMode, dialogue: $('#gs-h3-dialogue').value, characterName: charName });
      const refs = [
        { node_id: '', path: faceUrl, role: 'character', kind: 'image', label: charName + ' face' },
        { node_id: '', path: head.url, role: 'motion_ref', kind: 'video', label: 'GNM 3D head acting guide' },
      ];
      if (hasAudio) refs.push({ node_id: '', path: voiceWav, role: 'audio_ref', kind: 'audio', label: charName + ' voice' });

      const durationMs = info.duration_ms || Math.round((info.frames / info.fps) * 1000);
      const rtLen = snapH3Frames(durationMs);
      const body = {
        kind: 'video', project_id: projectId(),
        scene_id: opts.sceneId || S.activeSceneId || '',
        canvas_id: canvasId || '',
        model: 'h3-pod-ref-video', provider: 'runpod_pod',
        title: 'GNM Studio acting → H3',
        prompt, motion_prompt: prompt,
        aspect_ratio: pickAspectForSize(head.width || info.width || 640, head.height || info.height || 640),
        resolution: 'preview', format: 'mp4',
        duration_s: Math.max(1, Math.min(15, Math.ceil(durationMs / 1000))),
        refs, video_action: 'omni', generate_audio: true, mention_map_json: '',
        perf_preset: 'acting', ref_target_length: rtLen,
        voice_mode: voiceMode, original_audio_path: voiceMode === 'original' ? voiceWav : '',
        anchor_node_id: st.sourceNodeId || '', place_node: true, count: 1,
      };

      btn.textContent = 'Staging on MiniMax H3…';
      const ph = await api('/api/v1/generations/placeholder', 'POST', body);
      ov.close('staged');

      if (S.tab !== 'canvas') {
        const tb = document.querySelector('[data-tab="canvas"]');
        if (tb) tb.click();
        await sleep(800);
      }
      try { window.dispatchEvent(new CustomEvent('flick:refresh-canvas')); } catch (_) {}
      for (let i = 0; i < 20; i += 1) {
        const nodes = (S.canvasData && Array.isArray(S.canvasData.nodes)) ? S.canvasData.nodes : [];
        if (nodes.some(n => n.id === ph.node_id)) { await sleep(300); break; }
        await sleep(200);
      }
      try {
        window.dispatchEvent(new CustomEvent('flick:locate-node', {
          detail: { nodeId: ph.node_id, sceneId: (ph.gen && ph.gen.scene_id) || body.scene_id, canvasId: (ph.gen && ph.gen.canvas_id) || body.canvas_id },
        }));
      } catch (_) {}
      await sleep(200);
      try {
        const m = await import('./cv_video_panel.js');
        await m.openVideoPanelForNode(ph.node_id, { gen: ph.gen, mode: 'omni' });
      } catch (err) { console.warn('openVideoPanelForNode after GNM stage:', err); }
      toast('Staged GNM acting on MiniMax H3 — <Video 1> head guide + <Picture 1> face attached. Review and click Generate.', false, 6500);
    } catch (e) {
      toast('Could not stage on MiniMax H3: ' + ((e && e.message) || e), true, 7000);
      btn.disabled = false;
      btn.textContent = oldTxt;
    }
  }

  // ---------------- Event bindings & lifecycle ----------------

  const presetUndoStep = (from, to) => {
    if (!from.length) return;
    to.push(JSON.stringify(st.editState.blocks));
    st.editState.blocks = JSON.parse(from.pop());
    changedBlocks();
  };
  $('#gs-undo').onclick = () => presetUndoStep(st.undo, st.redo);
  $('#gs-redo').onclick = () => presetUndoStep(st.redo, st.undo);

  $('#gs-src-select').onchange = (e) => {
    st.srcVideoUrl = e.target.value;
    $('#gs-src-url-in').value = st.srcVideoUrl;
    st.durationTotal = 0;
    if (st.srcVideoUrl) probeSourceDuration(st.srcVideoUrl);
    updateTrimUi();
  };
  $('#gs-src-url-in').oninput = (e) => {
    st.srcVideoUrl = e.target.value.trim();
    st.durationTotal = 0;
    if (st.srcVideoUrl.startsWith('/media/')) probeSourceDuration(st.srcVideoUrl);
  };
  $('#gs-start-at').onchange = updateTrimUi;
  $('#gs-seconds').onchange = () => { updateTrimUi(); scheduleScriptParse(); updateOutInfo(); };
  $('#gs-trim-range').addEventListener('pointerdown', onTrackTrimPointerDown);

  const uploadHandler = async (kindWanted) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = kindWanted === 'photo' ? 'image/*' : 'video/*';
    input.onchange = async () => {
      const f = input.files && input.files[0];
      if (!f) return;
      toast('Uploading ' + f.name + '…', false, 2500);
      try {
        const b64 = await readFileAsB64(f);
        const r = await api('/api/v1/gnm-studio/upload', 'POST', { filename: f.name, data_b64: b64 });
        if (kindWanted === 'photo') {
          st.srcPhotoUrl = r.url;
          $('#gs-photo-url-in').value = r.url;
          populatePhotoSelect();
          if ($('#gs-use-mode').value === 'Video only' && st.useMode !== 'Photo only') { /* keep user mode unless photo only */ }
          toast('Photo uploaded ✓');
        } else {
          st.srcVideoUrl = r.url;
          st.durationTotal = r.duration_ms > 0 ? r.duration_ms / 1000 : 0;
          populateSourceSelect();
          $('#gs-src-url-in').value = r.url;
          $('#gs-total-lbl').textContent = st.durationTotal ? st.durationTotal.toFixed(1) + 's' : '';
          updateTrimUi();
          toast('Video uploaded ✓ — click Read video');
        }
      } catch (e) { toast('Upload failed: ' + ((e && e.message) || e), true, 6000); }
    };
    input.click();
  };
  $('#gs-upload-video-btn').onclick = () => uploadHandler('video');
  $('#gs-phone-video-btn').onclick = () => {
    openPhoneCamCapture({
      kind: 'gnm_acting',
      zIndex: 1390,
      onVideo: (url, info) => {
        st.srcVideoUrl = url;
        if (info && info.duration_ms > 0) st.durationTotal = info.duration_ms / 1000;
        $('#gs-start-at').value = '0';
        if (st.durationTotal > 0) $('#gs-seconds').value = String(Math.min(14, Math.max(0.5, st.durationTotal)));
        populateSourceSelect();
        $('#gs-src-url-in').value = url;
        $('#gs-total-lbl').textContent = st.durationTotal ? st.durationTotal.toFixed(1) + 's' : '';
        updateTrimUi();
        toast('Phone camera video loaded ✓ — click Read video to fit face');
      },
    });
  };
  $('#gs-upload-photo-btn').onclick = () => uploadHandler('photo');

  $('#gs-use-mode').onchange = () => { refreshSettingsVisibility(); };
  $('#gs-photo-sel').onchange = (e) => { st.srcPhotoUrl = e.target.value; $('#gs-photo-url-in').value = st.srcPhotoUrl || ''; };
  $('#gs-photo-url-in').oninput = (e) => { st.srcPhotoUrl = e.target.value.trim(); };
  $('#gs-read-btn').onclick = () => runCaptureJob();
  $('#gs-read-cancel').onclick = () => { if (st.jobId) api('/api/v1/gnm-studio/job/status', 'POST', { job_id: st.jobId, cancel: true }).catch(() => {}); };

  $('#gs-play-btn').onclick = () => play(!st.playing);
  $('#gs-track').addEventListener('pointerdown', onTimelinePointerDown);
  $('#gs-over-canvas').addEventListener('pointerdown', onHandleGrab);
  $('#gs-over-canvas').addEventListener('pointermove', (e) => {
    if (st.drag || st.playing) return;
    const id = pickSpot(e) ? pickSpot(e).id : null;
    if (id !== st.hot) { st.hot = id; $('#gs-over-canvas').style.cursor = id ? 'pointer' : 'grab'; paint(); }
  });
  $('#gs-right-pane').addEventListener('pointerenter', () => { st.inside = true; paint(); });
  $('#gs-right-pane').addEventListener('pointerleave', () => { st.inside = false; if (!st.drag) st.hot = null; paint(); });

  $('#gs-show3d-btn').onclick = (e) => {
    st.show3dOrig = !st.show3dOrig;
    e.target.textContent = st.show3dOrig ? 'Show the original' : 'Show as 3D head';
    e.target.classList.toggle('on', st.show3dOrig);
    paint();
  };
  $('#gs-zoom-btn').onclick = (e) => {
    st.close = !st.close;
    e.target.textContent = st.close ? 'Zoom out' : 'Zoom in';
    e.target.classList.toggle('primary', st.close);
    paint();
  };

  $('#gs-blend').oninput = (e) => { st.editState.blend = +e.target.value; paint(); };
  $('#gs-mirror-sw').onchange = (e) => { st.mirror = e.target.checked; };

  $('#gs-script').addEventListener('input', () => { st.naturalMovement = $('#gs-natural').checked; scheduleScriptParse(); });
  $('#gs-example-script').onclick = () => { $('#gs-script').value = EXAMPLE_SCRIPT; st.naturalMovement = $('#gs-natural').checked; parseScriptNow(); };
  $('#gs-script-fps').onchange = () => { updateOutInfo(); marks(); };
  $('#gs-natural').onchange = (e) => { st.naturalMovement = e.target.checked; paint(); };

  $('#gs-idea-ai').onclick = async () => {
    const idea = $('#gs-idea-in').value.trim();
    if (!idea) { toast('Type an acting idea in words first', true, 3500); return; }
    const btn = $('#gs-idea-ai'); btn.disabled = true; btn.textContent = 'Writing…';
    try {
      const r = await api('/api/v1/gnm-studio/script-llm', 'POST', { idea, seconds: length(), mode: 'llm' });
      $('#gs-script').value = r.script_text || '';
      $('#gs-det-script').open = true;
      await parseScriptNow();
      toast('Acting script written — review lines on timeline, then Render');
    } catch (e) {
      toast(e.message || 'AI script failed — try Local word-parse (offline)', true, 6500);
    } finally { btn.disabled = false; btn.textContent = 'Write with AI'; }
  };
  $('#gs-idea-local').onclick = async () => {
    const idea = $('#gs-idea-in').value.trim();
    if (!idea) { toast('Type an acting idea in words first', true, 3500); return; }
    try {
      const r = await api('/api/v1/gnm-studio/script-llm', 'POST', { idea, seconds: length(), mode: 'local' });
      const txt = r.script_text || idea;
      $('#gs-script').value = txt;
      $('#gs-det-script').open = true;
      await parseScriptNow();
      toast('Parsed acting locally into timed poses — see timeline');
    } catch (e) { toast('Local parse failed: ' + ((e && e.message) || e), true, 5000); }
  };

  $('#gs-audio-btn').textContent = st.audioOn !== false ? 'Audio: On' : 'Audio: Off';
  $('#gs-audio-btn').onclick = () => {
    st.audioOn = st.audioOn === false;
    $('#gs-audio-btn').textContent = st.audioOn ? 'Audio: On' : 'Audio: Off';
    if (st.audioOn && st.playing) { syncPreviewAudio(true); if (previewAudio) previewAudio.play().catch(() => {}); }
    else if (previewAudio) { previewAudio.muted = true; if (!st.playing) try { previewAudio.pause(); } catch (_) {} }
  };
  $('#gs-style').value = st.style;
  $('#gs-style').onchange = (e) => { st.style = e.target.value; paint(); };
  $('#gs-background').onchange = (e) => { st.background = e.target.value; paint(); };
  $('#gs-orig-strength').oninput = (e) => { st.originalStrength = +e.target.value; $('#gs-orig-strength-out').textContent = Math.round(st.originalStrength * 100) + '%'; paint(); };
  $('#gs-face-kind').onchange = (e) => { st.faceMode = e.target.value; applyFacePerson(); paint(); };
  $('#gs-face-seed').onchange = (e) => { st.faceSeed = Number(e.target.value) || 1; applyFacePerson(); paint(); };

  const frameSeg = bindSeg($('#gs-framing-seg'), (v) => { st.framing = v; frameSeg(v); updateOutInfo(); paint(); });
  frameSeg(st.framing);
  $('#gs-size').onchange = (e) => { st.size = e.target.value; updateOutInfo(); paint(); };
  $('#gs-longest').onchange = (e) => { st.longestSide = clamp(Number(e.target.value) || 640, 128, 1280); e.target.value = st.longestSide; updateOutInfo(); paint(); };
  $('#gs-quality').onchange = (e) => { st.quality = e.target.value; };

  $('#gs-render-btn').onclick = () => runRenderJob().catch(e => { toast('Render failed: ' + ((e && e.message) || e), true, 6000); });
  $('#gs-render-cancel').onclick = () => {
    st.jobCancel = true;
    if (st.jobId) api('/api/v1/gnm-studio/job/status', 'POST', { job_id: st.jobId, cancel: true }).catch(() => {});
  };
  $('#gs-save-motion').onclick = saveMotionClick;
  $('#gs-load-motion').onclick = loadMotionClick;
  $('#gs-to-h3-btn').onclick = () => stageToH3();
  $('#gs-engine-retry').onclick = () => { if (st.engineTimer) clearTimeout(st.engineTimer); st.engineTimer = null; ensureEngine(); };

  const onKeyDown = (e) => {
    if (destroyed) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); ov.close('escape'); return; }
    const tag = String((e.target && e.target.tagName) || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select' || (e.target && e.target.isContentEditable)) return;
    if (e.ctrlKey || e.metaKey) {
      if (e.key === 'z' || e.key === 'Z') { e.preventDefault(); presetUndoStep(st.undo, st.redo); }
      return;
    }
    if (e.code === 'Space') { e.preventDefault(); e.stopPropagation(); play(!st.playing); }
  };
  document.addEventListener('keydown', onKeyDown, true);

  const resizeObs = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => layout()) : null;
  if (resizeObs) resizeObs.observe($('#gs-right-pane'));

  function cleanup() {
    if (destroyed) return;
    destroyed = true;
    try { window.__gnmActingStudioApi = null; } catch (_) {}
    play(false);
    clearTimeout(scriptTimer);
    if (st.engineTimer) clearTimeout(st.engineTimer);
    if (st.jobId) api('/api/v1/gnm-studio/job/status', 'POST', { job_id: st.jobId, cancel: true }).catch(() => {});
    document.removeEventListener('keydown', onKeyDown, true);
    if (resizeObs) resizeObs.disconnect();
    if (previewAudio) {
      try { previewAudio.pause(); previewAudio.removeAttribute('src'); previewAudio.load(); } catch (_) {}
      previewAudio.remove();
      previewAudio = null;
    }
    if (st.view && st.view.gl) {
      try { st.view.gl.getExtension('WEBGL_lose_context')?.loseContext(); } catch (_) {}
    }
    st.view = null;
  }

  const apiObj = {
    el: root,
    close: () => ov.close('api'),
    focus: (o = {}) => { if (o.videoUrl) { st.srcVideoUrl = o.videoUrl; populateSourceSelect(); } },
    getState: () => ({
      engineReady: st.engineReady, modelReady: st.modelReady, live: live(),
      framesCount: st.info ? st.info.frames : 0, blocks: st.editState.blocks.length,
      busyCapture: st.busyCapture, busyRender: st.busyRender,
      renderReady: !!st.renderResult, lastRenderSig: st.lastRenderSig, destroyed,
    }),
    _test: {
      setPoses: (p) => { st.editState = p; changedBlocks(); },
      applyPreset, parseScriptNow, runCaptureJob, runRenderJob, stageToH3, loadMotionClick, saveMotionClick,
      getPosesJson: () => posesJson(),
    },
  };
  window.__gnmActingStudioApi = apiObj;

  ensureEngine();
  refreshMotionList();
  refreshSettingsVisibility();
  marks();
  updateBlockBar();
  updateOutInfo();
  return apiObj;
}

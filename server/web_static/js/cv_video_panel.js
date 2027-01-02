import { api, esc, icon, toast, mediaUrl, readFileAsB64 } from './api.js';
import { S } from './state.js';
import { openOverlay } from './pod_common.js';
import { formatMoneyMicros } from './cv_image_studio.js';
import { ensurePodTermsForModel } from './prompt_refine_ui.js';
import { openLoraStackPicker } from './lora_picker.js';
import {
  CV, takeForNode, genForNode, modelInfo, imageUrlForNode, resolveVideoSrc,
  resolveAudioInfo, nodePrompt, nodeDisplayTitle, nodeDims, runBatch, isCanvasSurfaceTab, shotIdForNode, toLocalNodeXY,
} from './cv_util.js';

const LS_MODE_KEY = 'flick_video_panel_mode';
const H3_MODELS = new Set(['h3-pod-video', 'h3-pod-video-fast', 'h3-pod-ref-video']);
const FRAME_MODEL_PRIORITY = ['h3-pod-video', 'h3-pod-video-fast', 'ltx-pod-video', 'wan22-i2v', 'studio_animatic'];
const ASPECT_OPTIONS = ['16:9', '9:16', '1:1', '4:3', '21:9'];
const KEEP_DEFAULT = 'The room, the lighting, and the framing stay the same.';

const CAM_OPTS = [
  'Static camera, locked framing', 'Slow push in', 'Slow pull out', 'Pan left', 'Pan right',
  'Tilt up', 'Tilt down', 'Slow tracking follow',
];

const clampNum = (v, a, b) => Math.max(a, Math.min(b, v));
const isMediaish = s => typeof s === 'string' && (s.startsWith('/media/') || s.startsWith('data/') || /^https?:\/\//.test(s));
const isVideoExt = s => /\.(mp4|webm|mov|mkv)(\?|$)/i.test(String(s || ''));

function lsGet(k, d = '') {
  try { return localStorage.getItem(k) || d; } catch { return d; }
}
function lsSet(k, v) {
  try { localStorage.setItem(k, v); } catch {}
}

function safeParse(json, fallback) {
  try {
    if (json && typeof json === 'object') return json;
    const v = JSON.parse(json || '');
    return v === null || v === undefined ? fallback : v;
  } catch { return fallback; }
}

function safeGenParams(g) {
  if (!g) return {};
  const p = safeParse(g.params_json, {});
  return p && typeof p === 'object' ? p : {};
}

// ---------------- Duration & dimension math (mirrors pod_graphs.blood / gen_jobs.blood) ----------------

export function h3FramesForSeconds(seconds) {
  const s = clampNum(Math.round(Number(seconds) || 5), 1, 15);
  const f = clampNum(s * 24, 5, 360);
  const delta = ((5 - (f % 17)) % 17 + 17) % 17;
  return f + delta;
}

export function ltxFramesForSeconds(seconds) {
  const s = clampNum(Math.round(Number(seconds) || 5), 2, 20);
  const raw = clampNum(s * 24, 9, 481);
  return raw + ((1 - (raw % 8)) % 8 + 8) % 8;
}

export function wanFramesForSeconds(seconds) {
  const ms = Math.max(1000, Math.round((Number(seconds) || 5) * 1000));
  const raw = Math.floor(ms * 16 / 1000);
  return clampNum(Math.floor(raw / 4) * 4 + 1, 17, 81);
}

function aspectVal(ar) {
  const map = { '16:9': 16 / 9, '9:16': 9 / 16, '1:1': 1, '4:3': 4 / 3, '3:4': 3 / 4, '21:9': 21 / 9, '2.39:1': 2.39 };
  if (map[ar]) return map[ar];
  const parts = String(ar || '').split(':').map(Number);
  if (parts.length === 2 && parts[0] > 0 && parts[1] > 0) return parts[0] / parts[1];
  return 16 / 9;
}

export function mp32Dims(aspect, mp) {
  const ar = aspectVal(aspect);
  const m = clampNum(Number(mp) || 0.4, 0.25, 20);
  const px = m * 1048576;
  const w = Math.round(Math.sqrt(px * ar) / 32) * 32;
  const h = Math.round(Math.sqrt(px / ar) / 32) * 32;
  return [w, h];
}

export function videoDimsFor(modelId, aspect = '16:9', resolution = 'preview', quality = 'medium') {
  if (H3_MODELS.has(modelId)) {
    const mp = (resolution === 'standard' || quality === 'high' || resolution === 'high') ? 0.6 : 0.4;
    return mp32Dims(aspect, mp);
  }
  if (modelId === 'ltx-pod-video') {
    return mp32Dims(aspect, resolution === 'standard' ? 0.5 : 0.25);
  }
  if (modelId === 'wan22-i2v') {
    if (aspect === '9:16') return [480, 832];
    if (aspect === '1:1') return [640, 640];
    if (aspect === '21:9' || aspect === '2.39:1') return [960, 416];
    if (aspect === '4:3') return [832, 640];
    if (aspect === '3:4') return [640, 832];
    return [832, 480];
  }
  if (modelId === 'studio_animatic') return [1280, 536];
  if (aspect === '9:16') return [720, 1280];
  if (aspect === '1:1') return [960, 960];
  if (aspect === '21:9') return [1280, 544];
  if (aspect === '4:3') return [1024, 768];
  return String(modelId || '').startsWith('podwf_') ? [1280, 736] : [1280, 720];
}

function durationInfoFor(modelId, seconds) {
  const d = Math.round(Number(seconds) || 5);
  if (H3_MODELS.has(modelId)) {
    const frames = h3FramesForSeconds(clampNum(d, 4, 15));
    const outSec = frames / 24;
    return {
      frames, outSec, outDurMs: Math.floor(frames * 1000 / 24),
      label: `${d}s (${outSec.toFixed(2)}s out)`,
      hint: `${frames} frames · ${outSec.toFixed(2)}s at 24 fps — H3 snaps to 17n+5 frames (requests outside 4–15s clamp to H3's trained 4–15s range)`,
    };
  }
  if (modelId === 'ltx-pod-video') {
    const frames = ltxFramesForSeconds(d);
    const outSec = frames / 24;
    return {
      frames, outSec, outDurMs: Math.floor(frames * 1000 / 24),
      label: `${d}s (${outSec.toFixed(2)}s out)`,
      hint: `${frames} frames · ${outSec.toFixed(2)}s at 24 fps — LTX snaps to 8n+1 frames (2–20s)`,
    };
  }
  if (modelId === 'wan22-i2v') {
    const frames = wanFramesForSeconds(d);
    const outSec = frames / 16;
    return {
      frames, outSec, outDurMs: Math.floor(frames * 1000 / 16),
      label: `${d}s (${outSec.toFixed(2)}s out)`,
      hint: `${frames} frames at 16 fps — Wan 4n+1 frame grid, capped at 81 frames (~5.06s max)`,
    };
  }
  return { frames: d * 24, outSec: d, outDurMs: d * 1000, label: `${d}s`, hint: `${d}s offline motion MP4 · 24 fps · silent` };
}

function podEstCostMicros(modelId, width, height, durationMs) {
  let baseSeconds;
  if (H3_MODELS.has(modelId)) {
    const durS = clampNum(Math.trunc((durationMs || 5000) / 1000), 4, 15);
    const b0 = clampNum(durS * 18, 45, 300);
    const px = (width > 0 && height > 0) ? width * height : 864 * 480;
    const scalePct = px >= 600000 ? 140 : (px >= 500000 ? 120 : 100);
    const h3s = clampNum(Math.trunc(b0 * scalePct / 100), 45, 360);
    if (modelId === 'h3-pod-video-fast') baseSeconds = clampNum(Math.trunc(h3s * 55 / 100), 30, 300);
    else if (modelId === 'h3-pod-ref-video') baseSeconds = clampNum(Math.trunc(h3s * 170 / 100), 90, 600);
    else baseSeconds = h3s;
  } else if (durationMs > 0) {
    baseSeconds = clampNum(Math.trunc(durationMs / 1000) * 20, 45, 400);
  } else {
    baseSeconds = 100;
  }
  return Math.floor(1090000 * baseSeconds / 3600);
}

export function estimateVideoUnitMicros(modelOrId, opts = {}) {
  const m = typeof modelOrId === 'string' ? modelInfo(modelOrId) : modelOrId;
  const modelId = (m && m.id) || (typeof modelOrId === 'string' ? modelOrId : '');
  const provider = (m && m.provider) || opts.provider || '';
  if (provider === 'local' || modelId === 'studio_animatic') return 0;
  const [dw, dh] = videoDimsFor(modelId, opts.aspect || '16:9', opts.resolution || 'preview', opts.quality || 'medium');
  const w = opts.width || dw, h = opts.height || dh;
  const dInfo = durationInfoFor(modelId, opts.durationS || 5);
  const durMs = opts.outDurMs || dInfo.outDurMs;
  if (modelId === 'wan22-i2v' || provider === 'runpod') {
    const frames = wanFramesForSeconds(opts.durationS || 5);
    const cents = Math.max(10, Math.trunc((45 * frames + 80) / 81));
    return cents * 10000;
  }
  if (provider === 'runpod_pod') {
    const base = podEstCostMicros(modelId, w, h, durMs);
    const mult = Number(m && m.video_audio_cost_mult_permille) || 1000;
    const genAudio = opts.generateAudio !== undefined ? !!opts.generateAudio : (audioModeFor(m) !== 'none');
    if (genAudio && mult !== 1000 && mult > 0) return Math.floor(base * mult / 1000);
    return base;
  }
  return Number(m && m.cost_usd_micros) || (Number(m && m.est_cost_cents) ? Number(m.est_cost_cents) * 10000 : 0);
}

function formatHrRate(m) {
  const hr = Number(m && (m.pod_hourly_rate_micros || m.pod_hourly_micros)) || Number(S.podHourlyRateMicros) || 1090000;
  return `${formatMoneyMicros(hr)}/hr`;
}

function formatOptionCost(m, st) {
  if (!m) return '';
  if (m.provider === 'local' || m.id === 'studio_animatic') return 'Free · local';
  const mic = estimateVideoUnitMicros(m, st ? {
    aspect: st.aspectRatio, resolution: st.resolution, quality: st.quality,
    durationS: st.durationS, generateAudio: st.generateAudio,
  } : {});
  if (m.pricing_mode === 'hourly_pod') return mic > 0 ? `${formatHrRate(m)} · ~${formatMoneyMicros(mic)} est.` : `${formatHrRate(m)}`;
  return mic > 0 ? `~${formatMoneyMicros(mic)}` : 'serverless';
}

// ---------------- Model catalog & availability ----------------

function audioModeFor(m) {
  if (!m) return 'none';
  const am = m.video_audio_mode || '';
  if (am) return am;
  if (m.id === 'h3-pod-video' || m.id === 'h3-pod-video-fast' || m.id === 'h3-pod-ref-video') return 'always';
  return 'none';
}

function durationsForModel(m) {
  if (!m) return [4, 5, 6, 8, 10, 12, 15];
  let arr = safeParse(m.video_durations_s, null);
  if (Array.isArray(arr) && arr.length) return Array.from(new Set(arr.map(Number).filter(n => n > 0))).sort((a, b) => a - b);
  if (m.id === 'ltx-pod-video') return [2, 3, 4, 5, 6, 8, 10, 12, 15, 20];
  if (m.id === 'studio_animatic') return [2, 3, 4, 5, 8, 10];
  if (m.id === 'wan22-i2v') return [2, 3, 4, 5];
  return [4, 5, 6, 8, 10, 12, 15];
}

function resolutionsForModel(m) {
  if (!m) return [];
  const arr = safeParse(m.video_resolutions, null);
  if (Array.isArray(arr) && arr.length) return arr.filter(x => x && x.key);
  if (m.id === 'ltx-pod-video') return [{ key: 'preview', label: 'Preview' }, { key: 'standard', label: 'Standard' }];
  if (H3_MODELS.has(m.id)) return [{ key: 'preview', label: 'Preview' }, { key: 'standard', label: 'Standard' }];
  return [];
}

function modelUnavailReason(m) {
  if (!m) return 'Select a model';
  if (m.provider === 'local') return '';
  const st = S.settings || {};
  if (m.provider === 'runpod') {
    if (st.has_runpod === false || (!st.has_runpod && m.id !== 'wan22-i2v')) return 'Set RunPod API key in Settings';
    if (m.id === 'wan22-i2v' && !st.runpod_vid_ep) return 'Set RunPod video endpoint (runpod_vid_ep) in Settings';
    if (st.has_runpod === false) return 'Set RunPod API key in Settings';
    return 'Unavailable — check RunPod API key & video endpoint in Settings';
  }
  if (m.provider === 'runpod_pod') {
    const noKey = st.has_runpod === false;
    const podOff = st.runpod_pod_enabled === false;
    if (m.id === 'ltx-pod-video') {
      if (noKey && st.has_hf_token === false) return 'Needs RunPod API key & HF token (LTX 2.5 weights)';
      if (noKey) return 'Needs RunPod API key (and HF token for LTX 2.5)';
      if (podOff) return 'RunPod Pod disabled in Settings';
      if (st.has_hf_token === false) return 'Needs HF token (LTX 2.5 weights)';
      return 'Needs RunPod API key + HF token (LTX 2.5) — check Settings';
    }
    if (noKey) return 'Needs RunPod API key (save in Settings)';
    if (podOff) return 'RunPod Pod disabled — enable in Settings';
    return 'Pod unavailable — check RunPod key / Pod Studio settings';
  }
  return m.available ? '' : 'Model unavailable — check Settings';
}

function maxImgRefsFor(m) {
  if (!m) return 9;
  if (m.id === 'h3-pod-ref-video') return Number(m.max_image_refs) || 9;
  if (m.id.startsWith('podwf_')) return Number(m.max_image_refs || m.max_identity_refs) || 0;
  return Number(m.max_image_refs || 0);
}
function maxVidRefsFor(m) {
  if (!m) return 0;
  return Number(m.max_video_refs) || (m.supports_video_ref ? 3 : 0);
}
function maxAudRefsFor(m) {
  if (!m) return 0;
  return Number(m.max_audio_refs) || 0;
}

export function podWfInTab(m, mode) {
  if (!m || !String(m.id || '').startsWith('podwf_')) return true;
  const mv = Number(m.max_video_refs || 0), ma = Number(m.max_audio_refs || 0);
  if (mode === 'omni') {
    return mv > 0 || ma > 0 || !!m.supports_motion_ref || !!m.supports_video_edit || m.wf_capability === 'motion_ref' || m.wf_capability === 'edit_video';
  }
  return mv === 0 && ma === 0;
}

export function validateVideoParamOverrides(specs, overrides) {
  const out = {};
  const ov = overrides && typeof overrides === 'object' ? overrides : {};
  const list = Array.isArray(specs) ? specs : [];
  for (const [tok, raw] of Object.entries(ov)) {
    const p = list.find(s => s && String(s.token) === tok);
    if (p) {
      const label = p.label || tok;
      if (p.kind === 'num') {
        if (raw === '' || raw === null || raw === undefined || !Number.isFinite(Number(raw))) return { ok: false, error: `${label} must be a number` };
        const n = Number(raw);
        if (p.has_min !== undefined ? !!p.has_min : (p.min !== undefined && p.min !== null && p.min !== '')) {
          if (n < Number(p.min)) return { ok: false, error: `${label} must be at least ${p.min}` };
        }
        if (p.has_max !== undefined ? !!p.has_max : (p.max !== undefined && p.max !== null && p.max !== '')) {
          if (n > Number(p.max)) return { ok: false, error: `${label} must be at most ${p.max}` };
        }
        out[tok] = n;
      } else if (p.kind === 'bool') {
        out[tok] = typeof raw === 'string' ? raw === 'true' : !!raw;
      } else {
        out[tok] = String(raw);
      }
    } else {
      out[tok] = raw;
    }
  }
  return { ok: true, value: out };
}

let videoLoraNames = {};
let videoLoraNamesPromise = null;
function loadVideoLoraNames() {
  if (videoLoraNamesPromise) return videoLoraNamesPromise;
  videoLoraNamesPromise = api('/api/v1/runpod-pod/loras').then(rows => {
    const arr = Array.isArray(rows) ? rows : ((rows && rows.items) || []);
    const map = {};
    for (const r of arr) if (r && r.id) map[r.id] = r.name || r.file_name || r.id;
    videoLoraNames = map;
    return map;
  }).catch(() => videoLoraNames).finally(() => { videoLoraNamesPromise = null; });
  return videoLoraNamesPromise;
}

function wfSpecsForModel(m, row) {
  if (m && typeof m.wf_extra_params === 'string' && m.wf_extra_params) {
    const a = safeParse(m.wf_extra_params, []);
    if (Array.isArray(a) && a.length) return a;
  }
  const b = row ? safeParse(row.extra_params_json, []) : [];
  return Array.isArray(b) ? b : [];
}

function isOmniCapableModel(m) {
  if (!m || m.kind !== 'video') return false;
  if (m.id === 'h3-pod-ref-video') return true;
  if (m.id.startsWith('podwf_')) return podWfInTab(m, 'omni');
  return false;
}

function defaultStepsFor(modelId) {
  if (modelId === 'h3-pod-video-fast') return 4;
  if (modelId === 'ltx-pod-video') return 8;
  if (modelId === 'h3-pod-video' || modelId === 'h3-pod-ref-video') return 8;
  return 0;
}

function snapDurationForModel(m, durS) {
  if (!m) return durS || 5;
  const opts = durationsForModel(m);
  if (opts.includes(Number(durS))) return Number(durS);
  let best = opts[0] || 5;
  for (const o of opts) if (Math.abs(o - durS) < Math.abs(best - durS)) best = o;
  return best;
}

// ---------------- Ref slot helpers & canvas/asset lookups ----------------

function normSlotPath(p) {
  if (!p) return '';
  const u = String(p);
  if (u.startsWith('data/media/')) return '/media/' + u.slice('data/media/'.length);
  return u.split('?')[0];
}

function refKeyFor(r) {
  return normSlotPath(r.path) || r.nodeId || r.key || '';
}

function makeSlotItem(o) {
  const path = normSlotPath(o.path || '');
  const nodeId = o.nodeId || '';
  const key = path || nodeId || o.key || '';
  const rawLabel = String(o.label || o.title || (path ? path.split('/').pop() : '') || 'Reference').replace(/^@/, '').trim() || 'Reference';
  const cleanLabel = rawLabel.replace(/\.(png|jpe?g|webp|mp4|mov|webm|wav|mp3|m4a|ogg)$/i, '').replace(/[^A-Za-z0-9 _-]/g, ' ').trim() || 'Ref';
  return {
    key, nodeId, path, takeId: o.takeId || '',
    label: cleanLabel.slice(0, 28),
    mentionToken: '@' + cleanLabel.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 20) || '@Ref',
    thumb: o.thumb || (o.kind === 'image' ? (o.url || '') : ''),
    url: o.url || (path ? mediaUrl(path) : ''),
    kind: o.kind || 'image',
    role: o.role || '',
  };
}

function rawAssetForNode(n) {
  if (!n) return null;
  if (n.ref_id && CV.assetsById && CV.assetsById.get(n.ref_id)) return CV.assetsById.get(n.ref_id);
  if (CV.assetsByPath) {
    const byPath = (n.ref_id && CV.assetsByPath.get(n.ref_id)) || (n.body && CV.assetsByPath.get(n.body));
    if (byPath) return byPath;
  }
  for (const a of (CV.assets || [])) {
    if (a && ((n.ref_id && (a.id === n.ref_id || a.asset_path === n.ref_id)) || (n.body && a.asset_path === n.body))) return a;
  }
  return null;
}

function rawImagePathForNode(n) {
  if (!n) return '';
  const t = takeForNode(n);
  if (t && t.asset_path && !isVideoExt(t.asset_path)) return normSlotPath(t.asset_path);
  const a = rawAssetForNode(n);
  if (a && a.asset_path && !isVideoExt(a.asset_path)) return normSlotPath(a.asset_path);
  if (isMediaish(n.ref_id) && !isVideoExt(n.ref_id)) return normSlotPath(n.ref_id);
  if (isMediaish(n.body) && !isVideoExt(n.body)) return normSlotPath(n.body);
  const u = imageUrlForNode(n);
  return u ? normSlotPath(u) : '';
}

function rawVideoPathForNode(n) {
  if (!n) return '';
  const t = takeForNode(n);
  if (t && t.asset_path && isVideoExt(t.asset_path)) return normSlotPath(t.asset_path);
  const a = rawAssetForNode(n);
  if (a && a.asset_path && (a.kind === 'video' || isVideoExt(a.asset_path))) return normSlotPath(a.asset_path);
  if (isMediaish(n.ref_id) && !/\.(png|jpe?g|webp)(\?|$)/i.test(n.ref_id)) return normSlotPath(n.ref_id);
  if (isMediaish(n.body) && !/\.(png|jpe?g|webp)(\?|$)/i.test(n.body)) return normSlotPath(n.body);
  return normSlotPath(resolveVideoSrc(n));
}

function slotItemFromNode(n, kindWanted = '') {
  if (!n) return null;
  const t = takeForNode(n);
  const title = nodeDisplayTitle(n) || n.title || 'Media';
  const isV = kindWanted === 'video' || n.kind === 'video_ref' || n.kind === 'gen_video' || (t && t.kind === 'video');
  const isA = kindWanted === 'audio' || n.kind === 'audio_ref' || n.kind === 'gen_audio' || (t && t.kind === 'audio');
  if (isA) {
    const info = resolveAudioInfo(n);
    if (!info.src) return null;
    const p = (rawAssetForNode(n) || {}).asset_path || info.src;
    return makeSlotItem({ nodeId: n.id, path: p, label: title, kind: 'audio', takeId: t ? t.id : '' });
  }
  if (isV) {
    const p = rawVideoPathForNode(n) || resolveVideoSrc(n);
    if (!p) return null;
    const thumbRaw = (t && t.thumb_path) || (rawAssetForNode(n) || {}).thumb_path || '';
    return makeSlotItem({ nodeId: n.id, path: p, label: title, kind: 'video', thumb: thumbRaw ? mediaUrl(thumbRaw) : '', takeId: t && !isVideoExt(t.asset_path) ? t.id : '' });
  }
  const p = rawImagePathForNode(n);
  if (!p) return null;
  const thumbRaw = (t && t.thumb_path) || p;
  return makeSlotItem({ nodeId: n.id, path: p, label: title, kind: 'image', url: mediaUrl(thumbRaw || p), thumb: thumbRaw ? mediaUrl(thumbRaw) : '', takeId: t ? t.id : '' });
}

function startSlotFromNode(n) {
  if (!n) return null;
  const it = slotItemFromNode(n, 'image');
  if (it) {
    const t = takeForNode(n);
    return { key: it.key, nodeId: n.id, path: it.path, takeId: t && t.kind === 'frame' ? t.id : (t && t.kind === 'video' ? t.id : ''), label: it.label, url: it.url, thumb: it.thumb };
  }
  if (n.kind === 'shot_card') {
    const u = imageUrlForNode(n);
    if (u) return { key: u, nodeId: n.id, path: u, takeId: '', label: nodeDisplayTitle(n), url: u, thumb: u };
  }
  return null;
}

function findUniqueMentionTokens(items) {
  const used = new Set();
  for (const it of items) {
    let tok = it.mentionToken || '@Ref';
    let k = 2;
    while (used.has(tok.toLowerCase())) { tok = `${it.mentionToken}${k++}`; }
    used.add(tok.toLowerCase());
    it.mentionToken = tok;
  }
  return items;
}

// ---------------- Pod boot / queue progress labels (shared with cv_nodes.js) ----------------

const podCache = { status: '', stage: '', detail: '', percent: 0, label: '', at: 0, mode: '', wfPrepActive: false, wfPrepDetail: '', wfPrepPct: 0, wfPrepBytesDone: 0, wfPrepBytesTotal: 0 };
let podPollTimer = null;
let podPollStopTimer = null;
const promptSeenAt = new Map();

export function podWaitLabel(stage, detail, percent, status = '') {
  const st = String(stage || '').toLowerCase();
  const stt = String(status || '').toLowerCase();
  const d = String(detail || '').trim();
  const dl = d.toLowerCase();
  const pct = Math.round(Number(percent) || 0);
  if (dl.includes('install') || st.includes('install') || st === 'sidecar' || dl.includes('pip ')) {
    return `Installing ComfyUI & dependencies (first run takes a while)…${d ? ' ' + d : ''}`;
  }
  if (st === 'models' || st === 'fetch' || st === 'downloading' || dl.includes('download') || dl.includes('weights')) {
    return `Downloading model weights to volume (once per volume)…${d ? ' ' + d : ''}`;
  }
  if (stt === 'volume' || st === 'volume') return `Preparing shared model volume…${d && !/ensuring/i.test(d) ? ' ' + d : ''}`;
  if (stt === 'creating' || st === 'creating') return `Creating GPU pod on RunPod…${pct > 0 ? ` ${pct}%` : ''}${d ? ' · ' + d : ''}`;
  if (stt === 'booting' || st === 'booting' || st === 'starting' || st === 'gate') {
    return `Setting up GPU pod…${pct > 0 ? ` ${pct}%` : ''}${d ? ' · ' + d : ''}`;
  }
  if (d && d.toLowerCase() !== 'ready') return `Waking GPU pod… ${d}`;
  return 'Waking GPU pod…';
}

export function getPodStageLabel() {
  return podCache.label || 'Waking GPU pod…';
}

export function podProgressInfo(g) {
  if (!g) return null;
  const now = Date.now();
  if (g.provider_job_id === 'pod_wait') {
    ensurePodMonitor(true);
    const st = String(podCache.stage || '').toLowerCase();
    const stt = String(podCache.status || '').toLowerCase();
    const dl = String(podCache.detail || '').toLowerCase();
    let label = 'Waking GPU pod…';
    let pct = Number(g.progress) || 0;
    let det = podCache.detail && podCache.detail.toLowerCase() !== 'ready' ? String(podCache.detail).slice(0, 140) : '';
    if (!podCache.at) label = podCache.mode === 'manual' ? 'Selected manual pod is stopped — start it to render' : 'Waking GPU pod…';
    else if (podCache.wfPrepActive) {
      label = 'Installing workflow node packs & model weights on pod…';
      const bd = podCache.wfPrepBytesDone, bt = podCache.wfPrepBytesTotal;
      const gb = (b) => (b / 1073741824).toFixed(2);
      det = podCache.wfPrepDetail ? String(podCache.wfPrepDetail).slice(0, 140) : `Preparing (${Math.round(podCache.wfPrepPct)}%)`;
      if (bd > 0) det += ` · ${bd >= 1073741824 ? gb(bd) + ' GB' : Math.round(bd / 1048576) + ' MB'}${bt > 0 ? ' / ' + gb(bt) + ' GB' : ''}`;
      pct = Math.max(pct, Math.min(42, Math.round(5 + Math.max(0, Math.min(100, podCache.wfPrepPct)) * 37 / 100)));
    } else if (podCache.mode === 'manual' && stt === 'idle') {
      label = 'Manual pod is stopped — start it in Pod Studio or Workflow setup to continue';
      if (!det) det = 'Your jobs stay queued on the selected pod (Flick never starts or replaces a manual pod silently).';
    } else if (dl.includes('install') || st.includes('install') || st === 'sidecar' || dl.includes('pip ')) label = 'Installing ComfyUI & dependencies (first run takes a while)…';
    else if (st === 'models' || st === 'fetch' || st === 'downloading' || dl.includes('download') || dl.includes('weights')) label = 'Downloading model weights to volume (once per volume)…';
    else if (st === 'volume' || stt === 'volume') label = 'Preparing shared model volume…';
    else if (st === 'creating' || stt === 'creating') label = `Creating GPU pod on RunPod…${podCache.percent > 0 ? ` ${Math.round(podCache.percent)}%` : ''}`;
    else if (st === 'booting' || stt === 'booting' || st === 'starting') label = `Setting up GPU pod…${podCache.percent > 0 ? ` ${Math.round(podCache.percent)}%` : ''}`;
    else if (stt === 'ready' || st === 'ready') label = 'Preparing inputs on GPU pod…';
    return { kind: 'pod_wait', label, sub: det, pct };
  }
  if (String(g.provider_job_id || '').startsWith('prompt:')) {
    if (!promptSeenAt.has(g.id)) promptSeenAt.set(g.id, now);
    const elapsedSec = Math.max(0, Math.floor((now - promptSeenAt.get(g.id)) / 1000));
    const m = modelInfo(g.model);
    const shortName = (m && m.label ? m.label : g.model || 'Pod model').replace(/\s*\(Pod[^)]*\)\s*/g, '').replace(/MiniMax\s*/i, 'MiniMax ').trim();
    const mm = Math.floor(elapsedSec / 60), ss = String(elapsedSec % 60).padStart(2, '0');
    return { kind: 'prompt', label: `${shortName} rendering on pod…`, sub: `Elapsed ${mm}:${ss} · GPU pod`, pct: Number(g.progress) || 0 };
  }
  return null;
}

export function podSigTag(g) {
  if (!g || !['queued', 'submitted', 'running'].includes(g.status)) return '';
  const info = podProgressInfo(g);
  if (!info) return '';
  if (info.kind === 'prompt') return `prompt:${info.label}:${Math.floor(Date.now() / 10000)}`;
  return `${info.kind}:${info.label}:${info.sub || ''}:${Math.floor((info.pct || 0) / 5)}`;
}

async function pollPodOnce() {
  try {
    const ov = await api('/api/v1/runpod-pod/overview');
    if (ov && ov.pod_cloud) {
      const prevLabel = podCache.label;
      S.podOverview = ov;
      const pc = ov.pod_cloud;
      podCache.status = pc.status || '';
      podCache.stage = pc.stage || '';
      podCache.detail = pc.detail || '';
      podCache.percent = Number(pc.percent) || 0;
      podCache.at = Date.now();
      podCache.mode = pc.mode || '';
      podCache.wfPrepActive = !!ov.wf_prep_active;
      podCache.wfPrepDetail = ov.wf_prep_detail || '';
      podCache.wfPrepPct = Number(ov.wf_prep_percent) || 0;
      podCache.wfPrepBytesDone = Number(ov.wf_prep_bytes_done) || 0;
      podCache.wfPrepBytesTotal = Number(ov.wf_prep_bytes_total) || 0;
      podCache.label = pc.status === 'ready' ? 'Ready' : podWaitLabel(pc.stage, pc.detail, pc.percent, pc.status);
      if (ov.gpu_per_hour_micros || pc.gpu_per_hour_micros) S.podHourlyRateMicros = Number(ov.gpu_per_hour_micros || pc.gpu_per_hour_micros) || S.podHourlyRateMicros;
      const podWaitActive = (CV.gensList || []).some(g => g && g.provider_job_id === 'pod_wait');
      if (podWaitActive && (prevLabel !== podCache.label || podCache.status !== 'ready') && CV.hooks && typeof CV.hooks.syncAll === 'function') {
        try { CV.hooks.syncAll(); } catch {}
      }
    }
  } catch {}
}

export function ensurePodMonitor(force = false) {
  if (podPollStopTimer) { clearTimeout(podPollStopTimer); podPollStopTimer = null; }
  if (!podPollTimer) {
    podPollTimer = setInterval(pollPodOnce, 3000);
    pollPodOnce();
  }
  void force;
  schedulePodMonitorStop();
}

function schedulePodMonitorStop() {
  if (podPollStopTimer) clearTimeout(podPollStopTimer);
  podPollStopTimer = setTimeout(() => {
    podPollStopTimer = null;
    const hasPanel = isVideoPanelOpen() || document.querySelector('.vp-modal-host');
    const hasActive = (CV.gensList || []).some(g => g && (g.provider_job_id === 'pod_wait' || (g.provider === 'runpod_pod' && ['queued', 'running'].includes(g.status))));
    if (!hasPanel && !hasActive) {
      if (podPollTimer) clearInterval(podPollTimer);
      podPollTimer = null;
    } else {
      schedulePodMonitorStop();
    }
  }, 12000);
}

// ---------------- Motion prompt linter & craft composers ----------------

function lintMotionPrompt(prompt, durationS, attachedRefs, modelKindTag) {
  const out = [];
  const p = String(prompt || '').toLowerCase();
  const hasMood = p.includes('cinematic') || p.includes('epic') || p.includes('dramatic');
  const actionRe = /\b(walk\w*|run\w*|turn\w*|look\w*|smil\w*|open\w*|clos\w*|reach\w*|lean\w*|sit\w*|stand\w*|move\w*|rais\w*|lower\w*|nod\w*|glanc\w*|swing\w*|strik\w*|step\w*|cry\w*|crying|laugh\w*|driv\w*|fly\w*|pour\w*|writ\w*|talk\w*|speak\w*|say\w*)\b/;
  const hasAction = actionRe.test(p);
  if (hasMood && !hasAction) out.push("Mood words like 'cinematic'/'epic' don't tell the model what moves — name a concrete action verb.");
  const camPush = p.includes('push in') || p.includes('pushing in');
  const camPan = /\bpan( |,|\.|ning|$)/.test(p);
  const camFam = (camPush ? 1 : 0) + (camPan ? 1 : 0) + (p.includes('orbit') ? 1 : 0) + (p.includes('tracking') ? 1 : 0) + (p.includes('crane') ? 1 : 0) + (p.includes('handheld') ? 1 : 0);
  if (camFam > 1) out.push('Multiple camera moves detected — one camera job per shot is clearer (or test them separately).');
  if ((p.includes('static') || p.includes('locked')) && (p.includes('handheld') || p.includes('tracking') || camPan || p.includes('push'))) {
    out.push('Static camera contradicts a moving camera instruction in the same prompt.');
  }
  const hasPace = /slowly|gently|quickly|gradually|calmly|fast|slow|smoothly|suddenly/.test(p);
  if (p.trim() && !hasPace) out.push('Add a pace word (e.g. slowly, gently) to guide motion speed.');
  if (Number(durationS) > 10) out.push('Clips over 10s often drift — consider 4–8s for one clear action or split into two shots.');
  const seqCount = (p.replace(/[^a-z ]/g, ' ').match(/\b(walk|run|turn|look|smile|open|close|reach|lean|sit|stand|move|raise|lower|nod|glance|swing|strike|step)/g) || []).length;
  if (seqCount >= 4 && durationS <= 6) out.push('Several distinct actions stacked in one short shot — use "first … then …" pacing or one clear beat.');

  if (modelKindTag === 'ref') {
    const text = String(prompt || '');
    const missing = [];
    for (const r of (attachedRefs || [])) {
      if (!r || !r.label) continue;
      const tokenHit = r.mentionToken && text.includes(r.mentionToken);
      const labelHit = r.label.length >= 3 && text.toLowerCase().includes(r.label.toLowerCase());
      const tagHit = modelKindTag === 'ref' && (r.tagStr && text.includes(r.tagStr));
      if (!tokenHit && !labelHit && !tagHit) missing.push(r.label);
    }
    if (missing.length) {
      const names = missing.slice(0, 2).join(', ');
      out.push(`Reference '${names}'${missing.length > 2 ? ` (+${missing.length - 2} more)` : ''} is attached but never mentioned in prompt — models may ignore unmentioned refs.`);
    }
  }
  return out.slice(0, 4);
}

function ensurePeriod(s) {
  const t = String(s || '').trim();
  if (!t) return '';
  return /[.!?]["')\]]?$/.test(t) ? t : `${t}.`;
}

function composeThreeBeat(subject, camera, keep) {
  const s1 = ensurePeriod(subject.trim() || 'The subject moves naturally in frame');
  const s2 = ensurePeriod(camera.trim() || 'Static camera, locked framing');
  const s3 = ensurePeriod(keep.trim() || KEEP_DEFAULT);
  return `${s1} ${s2} ${s3}`;
}

function composeFiveStages(c) {
  const clauses = [];
  const prep = (c.prep || '').trim(), atk = (c.attack || '').trim(), con = (c.contact || '').trim(), rxn = (c.reaction || '').trim(), rec = (c.recovery || '').trim();
  if (prep) clauses.push(ensurePeriod(`First, ${prep}`));
  if (atk) clauses.push(ensurePeriod(`${prep ? 'Then,' : 'First,'} ${atk}`));
  if (con) clauses.push(ensurePeriod(`At contact, ${con}`));
  if (rxn) clauses.push(ensurePeriod(`${con ? 'Only after the impact,' : 'Only after that,'} ${rxn}`));
  if (rec) clauses.push(ensurePeriod(`During recovery, ${rec}`));
  const parts = [];
  if (clauses.length) parts.push(clauses.join(' '));
  parts.push(ensurePeriod((c.speed || '').trim() === 'real-time' ? 'Real-time speed' : (c.speed || 'Real-time speed')));
  parts.push(ensurePeriod((c.choreoCam || '').trim() || 'Locked medium-wide shot, continuous single shot'));
  parts.push(ensurePeriod((c.choreoKeep || '').trim() || 'Keep character positions and lighting consistent'));
  let out = parts.filter(Boolean).join(' ');
  if (c.multiOpen && (c.opponents || c.firstAttacker || c.waiting || c.nextTrigger)) {
    const b = [];
    if ((c.opponents || '').trim()) b.push(`Opponents: ${c.opponents.trim()}`);
    if ((c.firstAttacker || '').trim()) b.push(`First attacker: ${c.firstAttacker.trim()}`);
    if ((c.waiting || '').trim()) b.push(`Others wait: ${c.waiting.trim()}`);
    if ((c.nextTrigger || '').trim()) b.push(`Next attacker triggers: ${c.nextTrigger.trim()}`);
    out += ` Blocking: ${b.join('; ')}.`;
  }
  return out;
}

function composeVoiceBlock(c) {
  const rawLine = (c.voiceLine || '').trim();
  const speaker = (c.voiceSpeaker || '').trim();
  if (!rawLine) return '';
  const tagged = speaker && !rawLine.startsWith(speaker) ? `${speaker} **${rawLine}**` : rawLine;
  const dims = [];
  if ((c.vol || '').trim()) dims.push(`volume ${c.vol.trim()}`);
  if ((c.pace || '').trim()) dims.push(`pace ${c.pace.trim()}`);
  if ((c.pause || '').trim()) dims.push(`pauses ${c.pause.trim()}`);
  if ((c.breath || '').trim()) dims.push(`breath ${c.breath.trim()}`);
  if ((c.emphasis || '').trim()) dims.push(`emphasis on ${c.emphasis.trim()}`);
  if ((c.delivery || '').trim()) dims.push(`delivery ${c.delivery.trim()}`);
  if (!dims.length) return tagged;
  return `${tagged}\nVoice direction: ${dims.join(', ')}.`;
}

// ---------------- Panel state ----------------

function defaultFrameModelId() {
  for (const id of FRAME_MODEL_PRIORITY) {
    const m = modelInfo(id);
    if (m && m.available) return id;
  }
  return 'studio_animatic';
}

function pickAutoModel(st) {
  const avail = id => { const m = modelInfo(id); return m && m.available ? m : null; };
  const hasStart = !!(st.startFrame || st.sourceNodeId);
  const hasOmniRefs = st.imageRefs.length || st.videoRefs.length || st.audioRefs.length;
  if (st.mode === 'omni' || hasOmniRefs > 0) {
    const r = avail('h3-pod-ref-video');
    if (r) return r;
  }
  const ltx = avail('ltx-pod-video');
  if (Number(st.durationS) > 15 || (st.negativePrompt && st.negativePrompt.trim())) {
    if (ltx) return ltx;
  }
  const h3 = avail('h3-pod-video');
  if (h3 && (st.aspectRatio !== '' || hasStart || st.mode === 'frame')) return h3;
  const h3f = avail('h3-pod-video-fast');
  if (h3f) return h3f;
  if (ltx && (st.durationS > 4 || hasStart)) return ltx;
  const wan = avail('wan22-i2v');
  if (wan && hasStart && st.durationS <= 5) return wan;
  const loc = avail('studio_animatic');
  if (loc) return loc;
  return (S.models || []).find(m => m.kind === 'video' && m.available) || null;
}

function shotIdFromVideoContext(opts, srcNode) {
  if (opts.unlinkShot) return '';
  if (opts.shotId !== undefined) return String(opts.shotId || '');
  const fromNode = shotIdForNode(srcNode);
  if (fromNode) return fromNode;
  const anchorNode = opts.anchorNodeId ? (CV.nodes.get(opts.anchorNodeId) || null) : null;
  const fromAnchor = shotIdForNode(anchorNode);
  if (fromAnchor) return fromAnchor;
  const stTake = opts.sourceTakeId && CV.takes.get(opts.sourceTakeId);
  if (stTake && stTake.shot_id) return stTake.shot_id;
  const startTid = opts.startFrame && opts.startFrame.takeId;
  const startTake = startTid && CV.takes.get(startTid);
  return (startTake && startTake.shot_id) || '';
}

function createPanelState(opts = {}) {
  const srcNode = opts.sourceNode || null;
  const srcTake = srcNode ? takeForNode(srcNode) : null;
  const srcIsVideo = !!(srcNode && (srcNode.kind === 'video_ref' || srcNode.kind === 'gen_video' || (srcTake && srcTake.kind === 'video')));
  const srcIsAudio = !!(srcNode && (srcNode.kind === 'audio_ref' || srcNode.kind === 'gen_audio' || (srcTake && srcTake.kind === 'audio')));

  let mode = opts.mode || '';
  if (!mode && opts.videoAction && opts.videoAction !== 'frame_to_video') mode = 'omni';
  if (!mode) mode = srcIsVideo || srcIsAudio ? 'omni' : (opts.embedded ? 'frame' : (lsGet(LS_MODE_KEY, '') || 'frame'));
  if (mode !== 'omni') mode = 'frame';

  let modelId = opts.modelId || '';
  if (!modelId) modelId = mode === 'omni' ? 'h3-pod-ref-video' : 'auto';
  const initM = modelInfo(modelId) || null;

  let prompt = opts.prompt !== undefined ? opts.prompt : (opts.initialPrompt !== undefined ? opts.initialPrompt : '');
  if (!prompt && srcNode && srcNode.kind === 'text_note') prompt = srcNode.body || '';
  const videoAction = opts.videoAction || (mode === 'omni' ? (modelId === 'h3-pod-ref-video' ? 'omni' : '') : 'frame_to_video');
  if (!prompt) {
    if (opts.videoAction === 'edit') prompt = 'Change <one thing>; keep the person, framing, and camera movement unchanged.';
    else if (opts.videoAction === 'dialogue') prompt = 'The character speaks the attached dialogue with natural lip movement and calm breathing, keeping the face and lighting steady.';
  }

  const durS = Number(opts.durationS) || 5;
  const st = {
    mode, modelId, provider: (initM && initM.provider) || '',
    aspectRatio: ASPECT_OPTIONS.includes(opts.aspectRatio) ? opts.aspectRatio : (ASPECT_OPTIONS.includes(opts.ratio) ? opts.ratio : '16:9'),
    resolution: opts.resolution || 'preview',
    quality: opts.quality || 'medium',
    durationS: durS,
    generateAudio: opts.generateAudio !== undefined ? !!opts.generateAudio : audioModeFor(initM) !== 'toggle_default_off',
    steps: opts.steps !== undefined && opts.steps !== null ? Number(opts.steps) : defaultStepsFor(modelId),
    negativePrompt: opts.negativePrompt || '',
    seed: opts.seed !== undefined && opts.seed !== null ? Number(opts.seed) : -1,
    refImageSize: opts.refImageSize || 'match',
    refTargetLength: Number(opts.refTargetLength) || 0,
    voiceMode: opts.voiceMode || '',
    originalAudioPath: opts.originalAudioPath || '',
    perfPreset: opts.perfPreset || '',
    paramOverrides: Object.assign({}, opts.paramOverrides || {}),
    count: [1, 2, 4].includes(Number(opts.count)) ? Number(opts.count) : 1,
    startFrame: opts.startFrame || null,
    endFrame: opts.endFrame || null,
    imageRefs: Array.isArray(opts.imageRefs) ? opts.imageRefs.slice() : [],
    videoRefs: Array.isArray(opts.videoRefs) ? opts.videoRefs.slice() : [],
    audioRefs: Array.isArray(opts.audioRefs) ? opts.audioRefs.slice() : [],
    sections: [],
    prompt: String(prompt || ''),
    mentions: [],
    loras: Array.isArray(opts.loras) ? opts.loras.slice() : [],
    videoAction: videoAction || (mode === 'omni' ? 'omni' : 'frame_to_video'),
    sourceNodeId: opts.sourceNodeId !== undefined ? opts.sourceNodeId : (srcNode ? srcNode.id : ''),
    sourceTakeId: opts.sourceTakeId || '',
    shotId: shotIdFromVideoContext(opts, srcNode),
    shotUnlinked: !!opts.unlinkShot,
    sourceIsAudio: srcIsAudio,
    sceneId: opts.sceneId || (srcNode && srcNode.scene_id) || S.activeSceneId || '',
    canvasId: opts.canvasId || (srcNode && srcNode.canvas_id) || '',
    genId: opts.genId || '',
    placeholderNodeId: opts.placeholderNodeId || '',
    anchorNodeId: opts.anchorNodeId || opts.placeholderNodeId || '',
    craftOpen: false,
    craftTab: 'motion',
    craft: {
      subject: '', camera: 'Slow push in', cameraText: '', keep: KEEP_DEFAULT,
      perfChar: '', perfCam: '', voiceSpeaker: '', voiceLine: '',
      vol: 'moderate', pace: 'measured', pause: 'brief between sentences', breath: 'natural', emphasis: 'key final word', delivery: 'calm and controlled',
      prep: '', attack: '', contact: '', reaction: '', recovery: '', speed: 'real-time',
      choreoCam: 'Locked medium-wide shot, continuous single shot', choreoKeep: 'Keep character positions and lighting consistent',
      opponents: '', firstAttacker: '', waiting: '', nextTrigger: '',
    },
    running: false,
    runError: '',
    _mentionEntriesInit: Array.isArray(opts.mentionMapInit) ? opts.mentionMapInit : [],
  };

  // Auto-attach source into slots for fresh opens (not when loading an existing gen with refs already populated).
  if (!opts.fromExistingGen) {
    if (st.mode === 'frame' && srcNode && !srcIsAudio && !st.startFrame) {
      st.startFrame = startSlotFromNode(srcNode);
    }
    if (st.mode === 'omni' && srcNode) {
      if (srcIsVideo && !st.videoRefs.length) {
        const v = slotItemFromNode(srcNode, 'video');
        if (v) st.videoRefs.push(v);
      } else if (srcIsAudio && !st.audioRefs.length) {
        const a = slotItemFromNode(srcNode, 'audio');
        if (a) st.audioRefs.push(a);
      } else if (!srcIsVideo && !srcIsAudio && !st.imageRefs.length) {
        const im = slotItemFromNode(srcNode, 'image');
        if (im) st.imageRefs.push(im);
      }
    }
  }

  normalizeStateForModel(st, initM, !opts.fromExistingGen);
  return st;
}

function normalizeStateForModel(st, m, isInit = false) {
  if (!m) return;
  const am = audioModeFor(m);
  if (am === 'always') st.generateAudio = true;
  else if (am === 'none') st.generateAudio = false;
  else if (isInit && st.generateAudio === undefined) st.generateAudio = am !== 'toggle_default_off';
  if (st.resolution === 'finish' && !(m.supports_finish_pass || m.id === 'ltx-pod-video')) st.resolution = 'preview';
  const rOpts = resolutionsForModel(m);
  if (rOpts.length && !rOpts.some(r => r.key === st.resolution) && !(m.supports_finish_pass && st.resolution === 'finish')) {
    st.resolution = rOpts[0].key;
  }
  if (m.supports_seed === false) st.seed = -1;
  if (m.supports_negative === false) st.negativePrompt = '';
  if (m.id.startsWith('podwf_')) st.loras = [];
}

function stateFromExistingGen(g, node, opts = {}) {
  const p = safeGenParams(g);
  const refs = Array.isArray(p.refs) ? p.refs : [];
  const imgRefs = [], vidRefs = [], audRefs = [];
  const itemFromRef = r => {
    const nodeObj = r.node_id ? (CV.nodes.get(r.node_id) || null) : null;
    const kindGuess = r.kind || (isVideoExt(r.path) ? 'video' : 'image');
    if (nodeObj && kindGuess !== 'audio') {
      const it = slotItemFromNode(nodeObj, kindGuess === 'video' ? 'video' : 'image');
      if (it) return it;
    }
    const a = (r.path && CV.assets && CV.assets.find(x => x.asset_path === r.path)) || null;
    const rawPath = r.path || (a && a.asset_path) || '';
    const thumb = (a && a.thumb_path) ? mediaUrl(a.thumb_path) : (!isVideoExt(rawPath) && rawPath ? mediaUrl(rawPath) : '');
    return makeSlotItem({ nodeId: r.node_id || '', path: rawPath, label: (a && a.name) || (nodeObj && nodeDisplayTitle(nodeObj)) || r.role || 'Reference', kind: kindGuess === 'video' ? 'video' : (kindGuess === 'audio' ? 'audio' : 'image'), thumb, url: thumb, role: r.role || '' });
  };
  for (const r of refs) {
    if (!r) continue;
    const rk = String(r.kind || '').toLowerCase();
    const roleStr = String(r.role || '');
    const pathIsV = isVideoExt(r.path || '');
    const nodeObj = r.node_id ? CV.nodes.get(r.node_id) : null;
    const isVid = rk === 'video' || (!rk && (pathIsV || roleStr === 'motion_ref' || (nodeObj && (nodeObj.kind === 'video_ref' || nodeObj.kind === 'gen_video'))));
    const isAud = rk === 'audio' || (!rk && (roleStr === 'audio_ref' || (nodeObj && nodeObj.kind === 'audio_ref') || /\.(wav|mp3|m4a|ogg)(\?|$)/i.test(r.path || '')));
    const it = itemFromRef(r);
    if (!it || !it.key) continue;
    it.kind = isAud ? 'audio' : (isVid ? 'video' : 'image');
    it.role = it.role || r.role || '';
    if (isAud) { if (!audRefs.some(x => x.key === it.key)) audRefs.push(it); }
    else if (isVid) { if (!vidRefs.some(x => x.key === it.key)) vidRefs.push(it); }
    else { if (!imgRefs.some(x => x.key === it.key)) imgRefs.push(it); }
  }

  const findSlotByNodeOrPath = (nid, takeId, rpath) => {
    if (nid && CV.nodes.get(nid)) return startSlotFromNode(CV.nodes.get(nid));
    if (takeId && CV.takes.get(takeId)) {
      const t = CV.takes.get(takeId);
      const p = normSlotPath(t.asset_path || '');
      return { key: p || takeId, nodeId: '', path: p, takeId, label: t.label || 'Frame', url: mediaUrl(t.thumb_path || t.asset_path || ''), thumb: t.thumb_path ? mediaUrl(t.thumb_path) : '' };
    }
    if (rpath) {
      const np = normSlotPath(rpath);
      const u = mediaUrl(np);
      return { key: np, nodeId: '', path: np, takeId: '', label: np.split('/').pop() || 'Frame', url: u, thumb: u };
    }
    return null;
  };

  // Incoming edges can carry start/end frames wired on canvas
  const phNodeId = g.node_id || (node && node.id) || '';
  const inEdges = phNodeId ? CV.edges.filter(e => e.dst_id === phNodeId) : [];
  const startEdgeSrc = inEdges.filter(e => e.role === 'start_frame').map(e => CV.nodes.get(e.src_id)).find(Boolean);
  const endEdgeSrc = inEdges.filter(e => e.role === 'end_frame').map(e => CV.nodes.get(e.src_id)).find(Boolean);

  const startFrame = findSlotByNodeOrPath(p.end_frame_node_id ? '' : '', p.source_take_id || p.start_take_id || '', p.start_ref_path || '')
    || (startEdgeSrc ? startSlotFromNode(startEdgeSrc) : null)
    || (!p.source_take_id && !p.start_ref_path && opts.fallbackSourceNode ? startSlotFromNode(opts.fallbackSourceNode) : null);
  const endFrame = findSlotByNodeOrPath(p.end_frame_node_id || '', p.end_take_id || '', p.end_ref_path || '')
    || (endEdgeSrc ? startSlotFromNode(endEdgeSrc) : null);

  const va = p.video_action || (g.model === 'h3-pod-ref-video' ? 'omni' : (startFrame ? 'frame_to_video' : ''));
  let mode = (g.model === 'h3-pod-ref-video' || va === 'omni' || va === 'motion_ref' || va === 'edit' || va === 'dialogue') ? 'omni' : 'frame';
  if (opts.mode) mode = opts.mode;
  if (mode === 'frame') { vidRefs.length = 0; audRefs.length = 0; }

  let paramOverrides = {};
  if (p.param_overrides_json) {
    const po = safeParse(p.param_overrides_json, {});
    if (po && typeof po === 'object' && !Array.isArray(po)) paramOverrides = po;
  }

  const st = createPanelState({
    fromExistingGen: true, embedded: true,
    mode,
    modelId: g.model || 'h3-pod-video',
    aspectRatio: p.aspect_ratio || '16:9',
    resolution: p.resolution || 'preview',
    quality: p.quality || 'medium',
    durationS: p.duration_s || (g.duration_ms ? Math.max(1, Math.round(g.duration_ms / 1000)) : 5),
    generateAudio: p.generate_audio !== undefined ? !!p.generate_audio : true,
    steps: p.steps !== undefined && p.steps !== null ? Number(p.steps) : defaultStepsFor(g.model),
    negativePrompt: p.negative_prompt || g.negative_prompt || '',
    seed: p.seed !== undefined && p.seed !== null ? Number(p.seed) : (g.seed !== undefined ? Number(g.seed) : -1),
    refImageSize: p.ref_image_size || 'match',
    refTargetLength: Number(p.ref_target_length) || Number(opts.refTargetLength) || 0,
    voiceMode: p.voice_mode || opts.voiceMode || '',
    originalAudioPath: p.original_audio_path || opts.originalAudioPath || '',
    perfPreset: p.perf_preset || opts.perfPreset || '',
    paramOverrides,
    count: Number(opts.count) || 1,
    startFrame, endFrame,
    imageRefs: imgRefs, videoRefs: vidRefs, audioRefs: audRefs,
    prompt: (p.motion_prompt && p.motion_prompt.trim()) || g.prompt || '',
    loras: Array.isArray(p.loras) ? p.loras.map(l => ({ lora_id: l.lora_id, strength: Number(l.strength) })).filter(l => l.lora_id) : [],
    videoAction: va || (mode === 'omni' ? 'omni' : 'frame_to_video'),
    sourceNodeId: p.source_node_id || (startFrame && startFrame.nodeId) || opts.sourceNodeId || '',
    sourceTakeId: p.source_take_id || '',
    sceneId: g.scene_id || (node && node.scene_id) || '',
    canvasId: node ? node.canvas_id : '',
    shotId: opts.unlinkShot ? '' : (opts.shotId !== undefined ? String(opts.shotId || '') : (p.shot_id || g.shot_id || shotIdForNode(node) || shotIdForNode(opts.fallbackSourceNode) || '')),
    shotUnlinked: !!opts.unlinkShot,
    genId: g.id,
    placeholderNodeId: phNodeId,
    anchorNodeId: phNodeId,
    mentionMapInit: safeParse(p.mention_map_json, []),
  });
  return st;
}

// ---------------- Effective model, compatibility & Run state ----------------

function effectiveModel(st) {
  if (st.modelId === 'auto' || !st.modelId) return pickAutoModel(st);
  return modelInfo(st.modelId) || null;
}

function modelOptionReason(m, st) {
  if (!m || m.kind !== 'video') return 'Not a video model';
  if (m.id.startsWith('podwf_') && !podWfInTab(m, st.mode)) {
    return st.mode === 'omni' ? 'Frame to Video workflow — use Frame to Video tab' : 'Omni Reference workflow — switch to Omni Reference tab';
  }
  if (!m.available) return modelUnavailReason(m);
  if (st.modelId !== 'auto') {
    if (st.mode === 'omni') {
      if (m.id === 'h3-pod-video' || m.id === 'h3-pod-video-fast' || m.id === 'ltx-pod-video') return 'Frame to Video model — use Frame to Video tab';
      if (m.id === 'wan22-i2v') return 'Single Start Frame I2V model — use Frame to Video tab';
      if (m.id === 'studio_animatic') return 'Local motion preview — use Frame to Video tab';
    } else {
      if (m.id === 'h3-pod-ref-video') return 'Omni Reference model — switch to Omni Reference tab';
    }
  }
  if (st.mode === 'omni') {
    if (st.videoRefs.length > 0 && maxVidRefsFor(m) <= 0) return 'Cannot consume video refs';
    if (st.audioRefs.length > 0 && maxAudRefsFor(m) <= 0) return 'Cannot consume audio refs';
    if (st.imageRefs.length > 0 && maxImgRefsFor(m) <= 0) return 'Cannot consume extra image refs';
    if (m.id === 'wan22-i2v' && st.imageRefs.length > 0) return 'Wan I2V uses Start Frame only — clear Omni image refs';
  }
  if (st.mode === 'frame' && st.endFrame && !m.supports_end_frame && !m.id.startsWith('podwf_')) return 'End Frame not supported';
  return '';
}

function computeRunState(st, promptText) {
  const m = effectiveModel(st);
  let disabled = false, reason = '';
  if (st.running) { disabled = true; reason = 'Starting video generation…'; }
  else if (!m) { disabled = true; reason = 'Select a video model'; }
  else if (m.kind !== 'video') { disabled = true; reason = 'Selected model cannot generate video'; }
  else if (!m.available) { disabled = true; reason = modelUnavailReason(m); }
  else {
    const optReason = modelOptionReason(m, st);
    const isAuto = st.modelId === 'auto';
    if (optReason && !isAuto) { disabled = true; reason = `${m.label}: ${optReason}`; }
    else if (st.mode === 'frame' && (st.videoRefs.length || st.audioRefs.length)) {
      disabled = true; reason = 'Frame to Video takes images only — switch to Omni Reference';
    } else if (st.mode === 'frame' && st.endFrame && !m.supports_end_frame && !m.id.startsWith('podwf_')) {
      disabled = true; reason = `End Frame is not supported on ${m.label} — remove End Frame or choose H3 / LTX`;
    } else if (m.id === 'wan22-i2v' && st.mode === 'frame' && !st.startFrame && !st.sourceTakeId && !st.sourceNodeId) {
      disabled = true; reason = 'Wan 2.2 I2V needs a Start Frame image';
    } else if (m.id === 'h3-pod-ref-video' && st.imageRefs.length + st.videoRefs.length + st.audioRefs.length === 0) {
      disabled = true; reason = 'Attach at least one reference for Omni Reference';
    } else if (m.id.startsWith('podwf_')) {
      const wfCapImg = maxImgRefsFor(m), wfCapVid = maxVidRefsFor(m), wfCapAud = maxAudRefsFor(m);
      if (wfCapImg > 0 && st.imageRefs.length + (st.startFrame ? 1 : 0) > wfCapImg) { disabled = true; reason = `Workflow accepts at most ${wfCapImg} image input(s)`; }
      const pv = validateVideoParamOverrides(safeParse(m.wf_extra_params, []), st.paramOverrides);
      if (pv.ok === false) { disabled = true; reason = pv.error; }
    }
    if (!disabled) {
      const pt = String(promptText !== undefined ? promptText : st.prompt || '').trim();
      const activeRefCount = st.mode === 'omni' ? (st.imageRefs.length + st.videoRefs.length + st.audioRefs.length) : (st.startFrame ? 1 : 0);
      if (!pt && activeRefCount === 0 && m.provider !== 'local' && m.wf_has_prompt !== false) {
        disabled = true; reason = 'Write a motion prompt first (or attach a Start Frame / reference)';
      }
    }
  }

  const modelId = m ? m.id : 'studio_animatic';
  const quality = st.resolution === 'finish' ? 'high' : (st.quality || 'medium');
  const dims = m && m.id === 'studio_animatic' ? [1280, 536] : videoDimsFor(modelId, st.aspectRatio, st.resolution, quality);
  const dInfo = durationInfoFor(modelId, st.durationS);
  const generateAudio = audioModeFor(m) === 'always' ? true : (audioModeFor(m) === 'none' ? false : !!st.generateAudio);
  const unitMicros = estimateVideoUnitMicros(m, {
    aspect: st.aspectRatio, resolution: st.resolution, quality, durationS: st.durationS,
    width: dims[0], height: dims[1], outDurMs: dInfo.outDurMs, generateAudio,
  });
  const count = st.count || 1;
  return { disabled, reason, m, modelId, w: dims[0], h: dims[1], dInfo, generateAudio, unitMicros, totalMicros: unitMicros * count, count };
}

function runCostLabels(rs) {
  const m = rs.m;
  if (m && m.provider === 'local' || rs.modelId === 'studio_animatic') {
    return { main: 'Free · local', sub: 'Offline MP4 · $0' };
  }
  if (rs.unitMicros <= 0) {
    return { main: 'Quote unavailable', sub: m && m.provider === 'runpod_pod' ? `Hourly pod GPU · ${formatHrRate(m)}` : 'Serverless estimate unavailable' };
  }
  if (m && m.pricing_mode === 'hourly_pod') {
    const sub = `Hourly pod GPU · ${formatHrRate(m)}`;
    if (rs.count > 1) return { main: `Est. ${formatMoneyMicros(rs.totalMicros)} (${rs.count}× ${formatMoneyMicros(rs.unitMicros)})`, sub };
    return { main: `${formatMoneyMicros(rs.unitMicros)} est.`, sub };
  }
  if (rs.count > 1) return { main: `Est. ${formatMoneyMicros(rs.totalMicros)} (${rs.count}× ${formatMoneyMicros(rs.unitMicros)})`, sub: 'GPU estimate' };
  return { main: `${formatMoneyMicros(rs.unitMicros)} est.`, sub: 'GPU estimate' };
}

// ---------------- Mentions editor DOM (never innerHTML for user text) ----------------

function serializeEditorDom(el) {
  if (!el) return '';
  const walk = (node, isRoot) => {
    if (!node) return '';
    if (node.nodeType === 3) return node.nodeValue || '';
    if (node.nodeType !== 1) return '';
    if (node.classList && node.classList.contains('vp-mention-chip')) return node.dataset.token || '';
    if (node.tagName === 'BR') return '\n';
    let inner = '';
    for (const ch of Array.from(node.childNodes)) inner += walk(ch, false);
    if ((node.tagName === 'DIV' || node.tagName === 'P') && !isRoot) return '\n' + inner;
    return inner;
  };
  let s = '';
  for (const ch of Array.from(el.childNodes)) s += walk(ch, true);
  return s.replace(/\u00a0/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
}

function slotArrayForKind(st, kind) {
  const k = kind === 'picture' ? 'image' : kind;
  if (k === 'video') return st.videoRefs;
  if (k === 'audio') return st.audioRefs;
  return st.imageRefs;
}

function makeChipEl(doc, token, kind, key, label, thumbUrl, idx) {
  const span = doc.createElement('span');
  span.className = 'vp-mention-chip';
  span.setAttribute('contenteditable', 'false');
  span.dataset.token = token;
  span.dataset.kind = kind || 'image';
  span.dataset.key = key || '';
  span.dataset.idx = String(Math.max(0, Number(idx) || 0));
  if (thumbUrl) {
    const im = doc.createElement('img');
    im.src = thumbUrl;
    im.alt = '';
    span.appendChild(im);
  } else {
    const dot = doc.createElement('span');
    dot.className = 'vp-chip-dot';
    span.appendChild(dot);
  }
  const t = doc.createElement('span');
  t.textContent = label || String(token || '').replace(/^@/, '');
  span.appendChild(t);
  return span;
}

function buildPromptDomInto(ed, text, mentionMap, st) {
  ed.textContent = '';
  const doc = ed.ownerDocument || document;
  const entries = [];
  const seenTok = new Set();
  const allSlots = [...st.imageRefs.map(x => ({ it: x, kind: 'image' })), ...st.videoRefs.map(x => ({ it: x, kind: 'video' })), ...st.audioRefs.map(x => ({ it: x, kind: 'audio' }))];
  const pushEntry = (token, kind, key, label, thumb, idx) => {
    if (!token || seenTok.has(token)) return;
    seenTok.add(token);
    entries.push({ token, kind, key, label, thumb, idx });
  };
  for (const e of (Array.isArray(mentionMap) ? mentionMap : [])) {
    if (!e || !e.token) continue;
    const kind = e.kind === 'picture' ? 'image' : (e.kind || 'image');
    const arr = slotArrayForKind(st, kind);
    const it = arr[Number(e.index) || 0] || null;
    pushEntry(e.token, kind, it ? it.key : '', it ? it.label : String(e.token).replace(/^@/, ''), it ? it.thumb : '', Number(e.index) || 0);
  }
  for (const { it, kind } of allSlots) pushEntry(it.mentionToken, kind, it.key, it.label, it.thumb, slotArrayForKind(st, kind).indexOf(it));
  entries.sort((a, b) => b.token.length - a.token.length);
  if (!entries.length) {
    ed.textContent = text || '';
    return;
  }
  const escaped = entries.map(e => e.token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const re = new RegExp('(' + escaped.join('|') + ')', 'g');
  const src = text || '';
  let last = 0, mt;
  while ((mt = re.exec(src)) !== null) {
    if (mt.index > last) ed.appendChild(doc.createTextNode(src.slice(last, mt.index)));
    const e = entries.find(x => x.token === mt[0]);
    if (e) ed.appendChild(makeChipEl(doc, e.token, e.kind, e.key, e.label, e.thumb, e.idx));
    last = re.lastIndex;
  }
  if (last < src.length) ed.appendChild(doc.createTextNode(src.slice(last)));
}

function caretRangeInEditor(ed) {
  const sel = window.getSelection();
  if (sel && sel.rangeCount > 0) {
    const r = sel.getRangeAt(0);
    if (ed.contains(r.commonAncestorContainer) || ed === r.commonAncestorContainer) return r.cloneRange();
  }
  const r = document.createRange();
  r.selectNodeContents(ed);
  r.collapse(false);
  return r;
}

function placeCaretAfter(node) {
  const sel = window.getSelection();
  if (!sel) return;
  const r = document.createRange();
  r.setStartAfter(node);
  r.collapse(true);
  sel.removeAllRanges();
  sel.addRange(r);
}

function insertNodesAtCursor(ed, nodes) {
  ed.focus({ preventScroll: true });
  const r = caretRangeInEditor(ed);
  r.deleteContents();
  let lastNode = null;
  for (const n of nodes) {
    r.insertNode(n);
    lastNode = n;
  }
  if (lastNode) placeCaretAfter(lastNode);
}

function insertPlainTextAtCursor(inst, text, trailingSpace = false) {
  const ed = inst.editorEl || inst.rootEl.querySelector('.vp-prompt-editor');
  if (!ed) { inst.st.prompt = (inst.st.prompt || '') + text; return; }
  const nodes = [document.createTextNode(text + (trailingSpace ? ' ' : ''))];
  insertNodesAtCursor(ed, nodes);
  syncPromptFromEditor(inst);
}

function insertSlotMentionChip(inst, item, kind, opts = {}) {
  const ed = inst.editorEl || inst.rootEl.querySelector('.vp-prompt-editor');
  if (!ed || !item) return;
  const st = inst.st;
  const arr = slotArrayForKind(st, kind);
  let idx = arr.findIndex(x => x.key === item.key);
  if (idx < 0) {
    arr.push(item);
    findUniqueMentionTokens(arr);
    idx = arr.length - 1;
  }
  item = arr[idx];
  const chip = makeChipEl(document, item.mentionToken, kind, item.key, item.label, item.thumb, idx);
  const space = document.createTextNode(opts.noSpace ? '' : ' ');
  insertNodesAtCursor(ed, space.textContent ? [chip, space] : [chip]);
  syncPromptFromEditor(inst);
  if (st.mode === 'omni') ensurePodMonitor(false);
}

function syncPromptFromEditor(inst) {
  const ed = inst.editorEl || inst.rootEl.querySelector('.vp-prompt-editor');
  if (!ed) return;
  inst.lastEditorHtml = ed.innerHTML;
  inst.st.prompt = serializeEditorDom(ed);
  refreshLiveStrips(inst);
  updateMentionMenuForCaret(inst);
}

// ---------------- Run refs & mention_map serialization ----------------

function buildStageRefs(st, m) {
  const out = [];
  const pushR = (it, role, kind) => {
    if (!it) return;
    out.push({ node_id: it.nodeId || '', path: it.path || '', role: role || 'reference', kind: kind || it.kind || 'image', label: (it && (it.label || it.title || it.name)) || '' });
  };
  if (st.perfPreset === 'acting') {
    for (const r of st.imageRefs) if (r && r.path) out.push({ node_id: r.nodeId || '', path: r.path, role: r.role || 'character', kind: 'image', label: r.label || '' });
    for (const r of st.videoRefs) if (r && r.path) out.push({ node_id: r.nodeId || '', path: r.path, role: r.role || 'motion_ref', kind: 'video', label: r.label || '' });
    for (const r of st.audioRefs) if (r && r.path) out.push({ node_id: r.nodeId || '', path: r.path, role: r.role || 'audio_ref', kind: 'audio', label: r.label || '' });
    return out;
  }
  if (st.mode === 'omni' || (m && isOmniCapableModel(m) && (st.imageRefs.length || st.videoRefs.length || st.audioRefs.length))) {
    for (const r of st.imageRefs) pushR(r, 'reference', 'image');
    for (const r of st.videoRefs) pushR(r, 'reference', 'video');
    for (const r of st.audioRefs) pushR(r, 'reference', 'audio');
    return out;
  }
  if (m && m.id.startsWith('podwf_') && st.startFrame) {
    pushR(st.startFrame, 'start_frame', 'image');
  }
  return out;
}

function buildMentionMap(st, editorEl) {
  const out = [], seen = new Set();
  if (editorEl) {
    editorEl.querySelectorAll('.vp-mention-chip').forEach(chip => {
      const token = chip.dataset.token || '';
      let kind = chip.dataset.kind || 'image';
      if (kind === 'picture') kind = 'image';
      if (!token || seen.has(token)) return;
      const arr = slotArrayForKind(st, kind);
      const key = chip.dataset.key || '';
      let idx = arr.findIndex(x => x.key === key || (key && refKeyFor(x) === normSlotPath(key)));
      if (idx < 0) idx = Math.max(0, Number(chip.dataset.idx) || 0);
      seen.add(token);
      out.push({ token, kind, index: idx });
    });
  }
  // Also map plain typed @Tokens that match slot mentionTokens
  const text = st.prompt || (editorEl ? serializeEditorDom(editorEl) : '');
  if (text) {
    for (const kind of ['image', 'video', 'audio']) {
      const arr = slotArrayForKind(st, kind);
      arr.forEach((it, idx) => {
        const tok = it.mentionToken;
        if (!tok || seen.has(tok)) return;
        if (text.includes(tok)) {
          seen.add(tok);
          out.push({ token: tok, kind, index: idx });
        }
      });
    }
  }
  return out;
}

// ---------------- HTML renderers ----------------

function speakerSvg(muted = false, size = 14) {
  return svgInline(`<path d="M4 9v6h4l5 4V5L8 9H4z" fill="currentColor" stroke="none"/>${muted ? '<path d="M17 9l5 6M22 9l-5 6"/>' : '<path d="M16 8a5 5 0 0 1 0 8M18.5 5.5a9 9 0 0 1 0 13"/>'}`, size);
}
function slidersSvg(size = 14) {
  return svgInline('<path d="M4 7h16M4 12h16M4 17h16"/><circle cx="9" cy="7" r="2.2" fill="#fff"/><circle cx="15" cy="12" r="2.2" fill="#fff"/><circle cx="8" cy="17" r="2.2" fill="#fff"/>', size);
}
function cameraSvg(size = 14) {
  return svgInline('<rect x="3" y="6" width="18" height="14" rx="2"/><circle cx="12" cy="13" r="3.5"/><path d="M8 6l1.5-2h5L16 6"/>', size);
}
function svgInline(body, size = 14) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
}

function modelLabelShort(m) {
  if (!m) return '';
  return String(m.label || m.id).replace(/\s*\(RunPod Public\)\s*/g, '');
}

function renderModelOptionsHtml(st) {
  const out = [];
  const autoM = st.modelId === 'auto' ? effectiveModel(st) : null;
  out.push(`<option value="auto" ${st.modelId === 'auto' ? 'selected' : ''}>Auto${autoM ? ` → ${esc(modelLabelShort(autoM))}` : ''}</option>`);

  const idsOrder = st.mode === 'omni'
    ? ['h3-pod-ref-video', 'h3-pod-video', 'h3-pod-video-fast', 'ltx-pod-video', 'wan22-i2v', 'studio_animatic']
    : ['h3-pod-video', 'h3-pod-video-fast', 'ltx-pod-video', 'h3-pod-ref-video', 'wan22-i2v', 'studio_animatic'];
  const seen = new Set(['auto']);
  const list = [];
  for (const id of idsOrder) {
    const m = modelInfo(id);
    if (m && m.kind === 'video') { list.push(m); seen.add(m.id); }
  }
  for (const m of (S.models || [])) {
    if (m && m.kind === 'video' && m.id.startsWith('podwf_') && !seen.has(m.id)) { list.push(m); seen.add(m.id); }
  }
  const curM = st.modelId !== 'auto' ? modelInfo(st.modelId) : null;
  if (curM && !seen.has(curM.id)) list.push(curM);

  for (const m of list) {
    const reason = modelOptionReason(m, st);
    const selected = st.modelId === m.id;
    let label = '';
    if (m.id === 'studio_animatic') {
      label = 'Studio Motion Clip (Local MP4) — Free · local motion preview (silent)';
    } else if (m.id === 'wan22-i2v') {
      const mic = estimateVideoUnitMicros(m, { durationS: Math.min(5, st.durationS) });
      label = `${modelLabelShort(m)} — RunPod serverless · ~5s cap, silent · ${mic > 0 ? '~' + formatMoneyMicros(mic) : 'est. n/a'}`;
    } else {
      label = `${modelLabelShort(m)} — ${formatOptionCost(m, st)}`;
    }
    if (reason) label += ` (${reason})`;
    out.push(`<option value="${esc(m.id)}" ${selected ? 'selected' : ''} ${reason && !selected ? 'disabled' : ''}>${esc(label)}</option>`);
  }
  return out.join('');
}

function renderResolutionOptions(st, m) {
  const opts = [];
  if (m && m.id === 'studio_animatic') {
    opts.push(`<option value="preview" selected>Local MP4 (1280 × 536)</option>`);
  } else if (m && m.id === 'wan22-i2v') {
    const [w, h] = videoDimsFor('wan22-i2v', st.aspectRatio, 'preview');
    opts.push(`<option value="preview" selected>Wan size (${w} × ${h})</option>`);
  } else if (m) {
    const rOpts = resolutionsForModel(m);
    const list = rOpts.length ? rOpts : [{ key: 'preview', label: m.id.startsWith('podwf_') ? 'Workflow size' : 'Preview' }];
    for (const r of list) {
      let lbl = r.label || r.key;
      if (m.id === 'ltx-pod-video') {
        const [w, h] = videoDimsFor(m.id, st.aspectRatio, r.key, 'medium');
        lbl = `${r.key === 'standard' ? 'Standard' : 'Preview'} (${w} × ${h} pass-1)`;
      } else if (H3_MODELS.has(m.id)) {
        const [w, h] = videoDimsFor(m.id, st.aspectRatio, r.key, 'medium');
        lbl = `${r.key === 'standard' ? 'Standard' : 'Preview'} (${w} × ${h})`;
      }
      opts.push(`<option value="${esc(r.key)}" ${st.resolution === r.key ? 'selected' : ''}>${esc(lbl)}</option>`);
    }
    if (m.supports_finish_pass || m.id === 'ltx-pod-video') {
      opts.push(`<option value="finish" ${st.resolution === 'finish' ? 'selected' : ''}>2-Pass Finish (x2 upscale)</option>`);
    }
  } else {
    opts.push(`<option value="preview" selected>Preview</option>`);
  }
  return opts.join('');
}

function renderDurationOptions(st, m) {
  const autoDur = effectiveModel(st) || m;
  const modelForLabel = st.modelId === 'auto' ? autoDur : m;
  let base = modelForLabel && st.modelId !== 'auto' ? durationsForModel(modelForLabel) : [2, 3, 4, 5, 6, 8, 10, 12, 15, 20];
  base = Array.from(new Set([...base, Number(st.durationS)])).sort((a, b) => a - b);
  const labelM = st.modelId === 'auto' ? (modelForLabel || { id: 'h3-pod-video' }) : m;
  const dInfo = durationInfoFor(labelM ? labelM.id : 'h3-pod-video', st.durationS);
  return {
    html: base.map(d => `<option value="${d}" ${Number(st.durationS) === d ? 'selected' : ''}>${esc(durationInfoFor(labelM ? labelM.id : 'h3-pod-video', d).label)}</option>`).join(''),
    hint: dInfo.hint,
    shortHint: `${dInfo.frames} frames · ${dInfo.outSec.toFixed(2)}s at ${labelM && labelM.id === 'wan22-i2v' ? 16 : 24} fps`,
  };
}

function slotThumbHtml(item, removeAct, idx, labelText) {
  if (!item) return '';
  const isVid = item.kind === 'video' || /\.(mp4|webm|mov|mkv)(\?|$)/i.test(String(item.url || item.path || ''));
  const vidSrc = item.url || item.path || '';
  const thumb = item.thumb || '';
  const media = isVid && vidSrc
    ? `<video src="${esc(vidSrc)}#t=0.1" muted preload="auto"></video>`
    : (thumb || vidSrc
      ? `<img src="${esc(thumb || vidSrc)}" alt="" />`
      : `<span>${icon('image', 18)}</span>`);
  return `<div class="vp-thumb-slot" title="${esc(item.label || labelText)}">
    <div class="vp-thumb-box">${media}</div>
    <button type="button" class="vp-thumb-x" data-vp-act="${removeAct}" data-i="${idx}" title="Remove ${esc(labelText)}">×</button>
    <div class="vp-thumb-slot-name">${esc(labelText)}</div>
  </div>`;
}

function renderFrameSlotsHtml(st, m) {
  const canEnd = !!(m && m.supports_end_frame);
  const sf = st.startFrame;
  const ef = st.endFrame;
  const endReason = canEnd ? 'Pick End Frame image' : `End Frame not supported on ${m ? modelLabelShort(m) : 'this model'}`;
  return `<div class="vp-slots-row" style="align-items:flex-start">
    <div class="vp-thumb-slot">
      <button type="button" class="${sf ? 'vp-thumb-box' : 'vp-add-box'}" data-vp-act="pick-start" title="${esc(sf ? `Change Start Frame (${sf.label})` : 'Pick Start Frame image')}" style="padding:0;cursor:pointer">
        ${sf ? (sf.url ? `<img src="${esc(sf.url)}" alt="" />` : icon('image', 20)) : '<span style="font-size:18px;line-height:1">+</span><span class="vp-add-sub">Pick</span>'}
      </button>
      ${sf ? `<button type="button" class="vp-thumb-x" data-vp-act="remove-start" title="Remove Start Frame">×</button>` : ''}
      <div class="vp-thumb-slot-name" title="${esc(sf ? sf.label : 'Start Frame')}">Start Frame</div>
    </div>
    <button type="button" class="vp-swap-btn" data-vp-act="swap-frames" ${!canEnd ? 'disabled' : ''} title="${canEnd ? 'Swap Start and End frames' : `End Frame not supported on ${esc(m ? modelLabelShort(m) : 'model')}`}">⇄</button>
    <div class="vp-thumb-slot">
      ${canEnd
        ? `<button type="button" class="${ef ? 'vp-thumb-box' : 'vp-add-box'}" data-vp-act="pick-end" title="${ef ? `Change End Frame (${ef.label})` : 'Pick End Frame image'}" style="padding:0;cursor:pointer">
            ${ef ? (ef.url ? `<img src="${esc(ef.url)}" alt="" />` : icon('image', 20)) : '<span style="font-size:18px;line-height:1">+</span><span class="vp-add-sub">Optional</span>'}
          </button>
          ${ef ? `<button type="button" class="vp-thumb-x" data-vp-act="remove-end" title="Remove End Frame">×</button>` : ''}`
        : `<button type="button" class="vp-add-box" disabled title="${esc(endReason)}">+</button>`}
      <div class="vp-thumb-slot-name">End Frame</div>
    </div>
  </div>`;
}

function renderOmniSlotsHtml(st, m) {
  const maxI = maxImgRefsFor(m) || 9;
  const maxV = maxVidRefsFor(m) || 3;
  const maxA = maxAudRefsFor(m) || 3;
  const modelId = m ? m.id : '';
  const showMediaRows = !m || modelId === 'h3-pod-ref-video' || m.id.startsWith('podwf_') || m.supports_video_ref || maxImgRefsFor(m) > 0;
  const imgChips = st.imageRefs.map((r, i) => slotThumbHtml(r, 'remove-img', i, r.label)).join('');
  const vidChips = st.videoRefs.map((r, i) => slotThumbHtml(r, 'remove-vid', i, r.label)).join('');
  const audChips = st.audioRefs.map((r, i) => `<span class="vp-audio-chip" title="${esc(r.label)}">${icon('audio', 12)}<span class="vp-audio-name">${esc(r.label)}</span><button type="button" data-vp-act="remove-aud" data-i="${i}" title="Remove audio ref">×</button></span>`).join('');
  const secChips = st.sections.map((s, i) => `<span class="vp-audio-chip" title="Section ${esc(s.title)}: ${s.addedKeys.length} image ref(s)">${icon('layers', 12)}<span class="vp-audio-name">${esc(s.title)} (${s.addedKeys.length})</span><button type="button" data-vp-act="remove-section" data-i="${i}" title="Remove section refs">×</button></span>`).join('');

  const out = [];
  out.push(`<div style="margin-top:10px;display:flex;flex-direction:column;gap:8px">
    <div class="vp-slots-line" style="align-items:center">
      <span class="vp-lbl" style="min-width:54px">Sections:</span>
      ${secChips}
      <button type="button" class="vp-add-box" style="width:46px;height:30px;font-size:14px" data-vp-act="pick-sections" title="Add image references from a canvas section">+</button>
      <span class="vp-count-right">${st.sections.length ? st.sections.length + ' attached' : ''}</span>
    </div>`);
  if (showMediaRows || st.imageRefs.length) {
    out.push(`<div class="vp-slots-line">
      <span class="vp-lbl" style="min-width:54px;align-self:center">Image:</span>
      ${imgChips}
      <button type="button" class="vp-add-box" data-vp-act="add-img" ${st.imageRefs.length >= maxI ? 'disabled' : ''} title="Add reference image"><span style="font-size:16px;line-height:1">+</span><span class="vp-add-sub">Optional</span></button>
      <span class="vp-count-right">${st.imageRefs.length} of ${maxI}</span>
    </div>`);
  }
  out.push(`<div class="vp-slots-line">
    <span class="vp-lbl" style="min-width:54px;align-self:center">Video:</span>
    ${vidChips}
    <button type="button" class="vp-add-box" data-vp-act="add-vid" ${st.videoRefs.length >= maxV ? 'disabled' : ''} title="Add motion/reference video"><span style="font-size:16px;line-height:1">+</span><span class="vp-add-sub">Optional</span></button>
    <span class="vp-count-right">${st.videoRefs.length} of ${maxV}</span>
  </div>`);
  out.push(`<div class="vp-slots-line">
    <span class="vp-lbl" style="min-width:54px;align-self:center">Audio:</span>
    ${audChips}
    <button type="button" class="vp-add-box" data-vp-act="add-aud" ${st.audioRefs.length >= maxA ? 'disabled' : ''} title="Add dialogue / reference audio"><span style="font-size:16px;line-height:1">+</span><span class="vp-add-sub">Optional</span></button>
    <span class="vp-count-right">${st.audioRefs.length} of ${maxA}</span>
  </div></div>`);
  if (modelId === 'h3-pod-ref-video') {
    out.push(`<div class="vp-info-line">Reference images guide look &amp; identity — &lt;Picture 1&gt; etc. are guides, not a pixel-locked Start Frame. Prompt tags: <code>&lt;Picture N&gt;</code> · <code>&lt;Video N&gt;</code> · <code>&lt;Audio N&gt;</code> via @chips.</div>`);
    out.push(`<div class="vp-muted" style="margin-top:4px">H3 audio refs ≤15s · video refs 2–15s (Flick trims longer clips automatically${st.videoAction === 'dialogue' ? ' · attach character image + dialogue audio (≤15s)' : ''}).</div>`);
  } else if (st.videoAction === 'dialogue') {
    out.push(`<div class="vp-info-line">Attach character image + dialogue audio (≤15s). H3 Omni Reference natively uses audio refs for voice &amp; lip-sync guidance.</div>`);
  }
  return out.join('');
}

function renderCraftHtml(st) {
  if (!st.craftOpen) return '';
  const c = st.craft;
  const tab = st.craftTab || 'motion';
  const tabsHtml = [
    ['motion', '3-beat motion'], ['voice', 'Performance & voice'], ['choreo', 'Choreography (5 stages)'],
  ].map(([k, lbl]) => `<button type="button" class="vp-craft-tab ${tab === k ? 'active' : ''}" data-vp-act="craft-tab" data-tab="${k}">${lbl}</button>`).join('');

  let body = '';
  if (tab === 'motion') {
    body = `<div class="vp-craft-grid">
      <input class="vp-craft-input full" data-craft-field="subject" placeholder="Subject action with pace (e.g. the courier slowly turns and smiles)" value="${esc(c.subject)}" />
      <select class="vp-craft-input" data-craft-field="camera">${CAM_OPTS.map(o => `<option value="${esc(o)}" ${c.camera === o ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>
      <input class="vp-craft-input" data-craft-field="cameraText" placeholder="Custom camera (optional)" value="${esc(c.cameraText)}" />
      <input class="vp-craft-input full" data-craft-field="keep" placeholder="Keep unchanged" value="${esc(c.keep)}" />
    </div>
    <div class="vp-row" style="margin-top:8px;justify-content:space-between">
      <span class="vp-muted">3 sentences: action · camera · continuity lock</span>
      <button type="button" class="vp-mini-btn" data-vp-act="insert-3beat">${icon('plus', 11)} Insert into prompt</button>
    </div>`;
  } else if (tab === 'voice') {
    const selOpts = (field, vals) => `<select class="vp-craft-input" data-craft-field="${field}">${vals.map(v => `<option value="${esc(v)}" ${c[field] === v ? 'selected' : ''}>${esc(v || '—')}</option>`).join('')}</select>`;
    const seqChips = ['first', 'then', 'after', 'only after', 'before', 'throughout', 'while maintaining']
      .map(w => `<button type="button" class="vp-chip-opt" data-vp-act="seq-chip" data-val="${esc(w)}">${esc(w)}</button>`).join('');
    body = `
      <div class="vp-craft-grid">
        <input class="vp-craft-input" data-craft-field="perfChar" placeholder="Character: action / gesture" value="${esc(c.perfChar)}" />
        <input class="vp-craft-input" data-craft-field="perfCam" placeholder="Camera: framing / move" value="${esc(c.perfCam)}" />
      </div>
      <div class="vp-row" style="margin-top:6px;justify-content:space-between">
        <span class="vp-muted">Two-line Character / Camera composer</span>
        <button type="button" class="vp-mini-btn" data-vp-act="insert-two-line">Insert two-line</button>
      </div>
      <div class="vp-lbl" style="margin-top:8px">Sequencing chips (insert at cursor)</div>
      <div class="vp-chip-row">${seqChips}</div>
      <div class="vp-chip-row" style="margin-top:6px">
        <button type="button" class="vp-chip-opt" data-vp-act="time-win" data-val="0–3s">0–3s</button>
        <button type="button" class="vp-chip-opt" data-vp-act="time-win" data-val="3–6s">3–6s</button>
        <button type="button" class="vp-chip-opt" data-vp-act="time-win" data-val="7–15s">7–15s</button>
      </div>
      <div class="vp-muted" style="margin-top:3px;font-size:10.5px">Approximate pacing guide, not exact keyframes.</div>
      <div class="vp-divider-lite" style="height:1px;background:#e5e8ee;margin:9px 0"></div>
      <div class="vp-craft-grid">
        <input class="vp-craft-input" data-craft-field="voiceSpeaker" placeholder="Speaker tag: CEO: / WOMAN Voiceover:" value="${esc(c.voiceSpeaker)}" />
        <input class="vp-craft-input" data-craft-field="voiceLine" placeholder="Dialogue line (literal ** & quotes kept)" value="${esc(c.voiceLine)}" />
      </div>
      <div class="vp-lbl" style="margin-top:7px">Voice direction (6 dimensions)</div>
      <div class="vp-voice-grid" style="margin-top:4px">
        <label class="vp-muted" style="font-size:10px">Volume ${selOpts('vol', ['low', 'moderate', 'loud', 'soft breathless'])}</label>
        <label class="vp-muted" style="font-size:10px">Pace ${selOpts('pace', ['very slow', 'measured', 'steady', 'brisk', 'rapid'])}</label>
        <label class="vp-muted" style="font-size:10px">Pause ${selOpts('pause', ['no pauses', 'brief between sentences', 'long dramatic pauses', 'before final word'])}</label>
        <label class="vp-muted" style="font-size:10px">Breath ${selOpts('breath', ['natural', 'shallow', 'deep audible', 'holding breath'])}</label>
        <label class="vp-muted" style="font-size:10px">Emphasis ${selOpts('emphasis', ['key final word', 'names only', 'every beat', 'none'])}</label>
        <label class="vp-muted" style="font-size:10px">Delivery ${selOpts('delivery', ['calm and controlled', 'warm and intimate', 'tense and clipped', 'whispered', 'shouting'])}</label>
      </div>
      <div class="vp-row" style="margin-top:8px;justify-content:space-between">
        <button type="button" class="vp-link-btn" data-vp-act="voice-fill">Load shot dialogue line</button>
        <button type="button" class="vp-mini-btn" data-vp-act="insert-voice">${icon('plus', 11)} Insert voice direction</button>
      </div>`;
  } else {
    const inp = (f, ph) => `<input class="vp-craft-input full" data-craft-field="${f}" placeholder="${esc(ph)}" value="${esc(c[f] || '')}" />`;
    body = `<div class="vp-craft-grid">
      ${inp('prep', '1 · Preparation — e.g. fighter raises guard and steps in')}
      ${inp('attack', '2 · Attack — e.g. throws a quick right cross')}
      ${inp('contact', '3 · Contact — e.g. fist lands on shoulder pad with thud')}
      ${inp('reaction', '4 · Reaction — e.g. opponent staggers one step back')}
      ${inp('recovery', '5 · Recovery — e.g. fighter resets stance breathing hard')}
    </div>
    <div class="vp-muted" style="margin-top:5px;font-size:10.5px">One clear exchange in one continuous shot; connectors First / Then / At contact / Only after / During recovery.</div>
    <div class="vp-craft-grid" style="margin-top:6px">
      <select class="vp-craft-input" data-craft-field="speed">
        ${['real-time', 'slow motion', 'slightly slow-motion', 'fast', 'stylized speed ramp'].map(s => `<option value="${esc(s)}" ${c.speed === s ? 'selected' : ''}>${esc(s)}</option>`).join('')}
      </select>
      <input class="vp-craft-input" data-craft-field="choreoCam" value="${esc(c.choreoCam)}" placeholder="Camera" />
      <input class="vp-craft-input full" data-craft-field="choreoKeep" value="${esc(c.choreoKeep)}" placeholder="Keep line" />
    </div>
    <details class="vp-details" style="margin-top:6px">
      <summary class="vp-link-btn" style="cursor:pointer">Multi-opponent blocking (optional)</summary>
      <div class="vp-craft-grid" style="margin-top:5px">
        ${inp('opponents', 'Opponent names / positions')}
        ${inp('firstAttacker', 'First attacker')}
        ${inp('waiting', 'Waiting behavior of others')}
        ${inp('nextTrigger', 'What triggers next attacker')}
      </div>
    </details>
    <div class="vp-row" style="margin-top:8px;justify-content:flex-end">
      <button type="button" class="vp-mini-btn" data-vp-act="insert-choreo">${icon('plus', 11)} Insert 5-stage action</button>
    </div>`;
  }
  return `<div class="vp-craft-body">
    <div class="vp-craft-tabs">${tabsHtml}</div>
    ${body}
  </div>`;
}

function videoShotChipHtml(st) {
  const sid = st && !st.shotUnlinked ? (st.shotId || '') : '';
  if (!sid) return '';
  const sv = CV.shots.get(sid) || null;
  const r = sv ? (sv.row || sv) : null;
  const label = r && r.shot_number !== undefined && r.shot_number !== '' ? `Shot ${r.shot_number}` : 'Shot';
  return `<div style="display:flex;justify-content:flex-start;padding:4px 12px 0;background:#ffffff" data-stop-drag="1"><span style="display:inline-flex;align-items:center;gap:6px;font-size:10.5px;font-weight:600;padding:3px 8px;border-radius:999px;background:#eff6ff;color:#1e40af;border:1px solid #bfdbfe">For ${esc(label)} — uses locked frame / refs<button type="button" data-vp-act="unlink-video-shot" title="Unlink shot for this run" style="border:none;background:none;color:#1e40af;cursor:pointer;font-size:13px;line-height:1;padding:0 1px">×</button></span></div>`;
}

function syncVideoShotChip(inst) {
  if (!inst || inst.destroyed || !inst.rootEl) return;
  const host = inst.rootEl.querySelector('[data-vp-shot-chip-host]');
  if (!host) return;
  const html = videoShotChipHtml(inst.st);
  if (host._chipHtml !== html) { host.innerHTML = html; host._chipHtml = html; }
}

function renderPanelHtml(inst) {
  const st = inst.st;
  const m = effectiveModel(st);
  const promptText = st.prompt || '';
  const lintTips = lintMotionPrompt(promptText, st.durationS, slotRefsForLint(st), m && m.id === 'h3-pod-ref-video' ? 'ref' : '');
  const frameReason = (st.videoRefs.length || st.audioRefs.length || st.sourceIsAudio && st.mode !== 'frame')
    ? (st.videoRefs.length || st.audioRefs.length ? 'Frame to Video takes images only — disconnect video/audio references or switch to Omni Reference' : '')
    : '';
  const frameTabDisabled = !!(st.videoRefs.length || st.audioRefs.length);

  const modeModelNotes = [];
  if (m) {
    const am = audioModeFor(m);
    if (am === 'always') modeModelNotes.push(`<span class="vp-tag teal">${speakerSvg(false, 11)} Sound always on (${m.id.startsWith('ltx') ? 'LTX' : 'MiniMax H3'})</span>`);
    else if (am.startsWith('toggle_')) modeModelNotes.push('<span class="vp-tag">Sound toggleable</span>');
    else modeModelNotes.push('<span class="vp-tag">Silent output</span>');
    if (m.id === 'h3-pod-ref-video') modeModelNotes.push('<span class="vp-tag">9 images · 3 videos · 3 audio refs</span>');
    else if (m.id === 'wan22-i2v') modeModelNotes.push('<span class="vp-tag">~5s (81-frame) cap</span>');
    else if (m.id === 'ltx-pod-video') modeModelNotes.push('<span class="vp-tag">Up to 20s · negative prompt · optional x2 finish</span>');
    else if (m.max_video_refs || m.max_image_refs) modeModelNotes.push(`<span class="vp-tag">${maxImgRefsFor(m)} img · ${maxVidRefsFor(m)} vid · ${maxAudRefsFor(m)} aud</span>`);
  }

  const noteText = m ? (m.note || '') : '';
  const modelUnav = m && !m.available ? modelUnavailReason(m) : '';
  const autoModel = st.modelId === 'auto' ? m : null;

  const durData = renderDurationOptions(st, m);
  const am = audioModeFor(m);
  const speakerBtnHtml = am === 'always'
    ? `<button type="button" class="vp-pill-icon static" title="MiniMax H3 always generates sound — use Strip sound after render or Detach Audio on timeline">${speakerSvg(false, 14)}</button>`
    : am.startsWith('toggle_')
      ? `<button type="button" class="vp-pill-icon ${st.generateAudio ? 'active' : ''}" data-vp-act="toggle-audio" title="${st.generateAudio ? 'Disable audio' : 'Enable audio'}">${speakerSvg(!st.generateAudio, 14)}</button>`
      : '';

  const dims = st.modelId === 'studio_animatic' || (m && m.id === 'studio_animatic') ? [1280, 536] : videoDimsFor(m ? m.id : 'h3-pod-video', st.aspectRatio, st.resolution, st.resolution === 'finish' ? 'high' : st.quality);
  let orangeNote = '';
  if (st.startFrame) {
    const cachedDims = sourceDimsFor(st.startFrame.url || st.startFrame.path);
    if (cachedDims && cachedDims.w && cachedDims.h) {
      const srcAr = (cachedDims.w / cachedDims.h).toFixed(2);
      orangeNote = `Source ratio ${srcAr}:1 (${cachedDims.w}×${cachedDims.h}) · Output ${dims[0]} × ${dims[1]} (${st.aspectRatio})`;
    } else {
      orangeNote = `Source ratio ${st.aspectRatio !== '16:9' ? 'may differ from chosen ' + st.aspectRatio : 'snapped to model grid'} · Output ${dims[0]} × ${dims[1]}`;
    }
  }

  const selField = (field, inner) => `<div class="vp-pill-select-wrap"><select class="vp-pill-select" data-vp-field="${field}">${inner}</select><span class="vp-pill-chev">⌄</span></div>`;

  return `
    <div class="vp-float-top" data-stop-drag="1">
      <span class="vp-muted" style="font-weight:600;color:#475467">${inst.ctx.modal ? 'Video settings' : (st.mode === 'omni' ? 'Omni Reference video' : 'Image to Video settings')}${st.genId && inst.savedTick ? ' · Saved' : ''}</span>
      <div class="vp-row" style="gap:4px">
        ${st.genId ? `<button type="button" class="vp-link-btn" style="color:#b42318;font-size:11px" data-vp-act="discard" title="Cancel staged generation and remove placeholder card">Discard</button>` : ''}
        ${!inst.ctx.modal ? `<button type="button" class="vp-icon-btn" data-vp-act="close" title="Close panel (staged placeholder stays on canvas)">×</button>` : ''}
      </div>
    </div>
    <div data-vp-shot-chip-host>${videoShotChipHtml(st)}</div>
    <div class="vp-panel-body">
      <div class="vp-seg" role="tablist">
        <button type="button" class="vp-seg-btn ${st.mode === 'frame' ? 'active' : ''}" data-vp-act="mode-frame" ${frameTabDisabled ? 'disabled' : ''} title="${frameTabDisabled ? esc('Frame to Video takes images only — disconnect video/audio references or switch to Omni Reference') : 'Frame to Video (Start / optional End frame)'}">Frame to Video</button>
        <button type="button" class="vp-seg-btn ${st.mode === 'omni' ? 'active' : ''}" data-vp-act="mode-omni" title="Omni Reference — combine image, video and audio references">Omni Reference</button>
      </div>
      ${frameReason ? `<div class="vp-muted" style="margin-top:4px;color:#b54708">${esc(frameReason)}</div>` : ''}

      <div style="margin-top:10px">
        <div class="vp-between" style="margin-bottom:4px"><label class="vp-lbl">Model</label><span class="vp-muted" style="font-size:10.5px">Cost in ${S.currencyDisplay === 'USD' ? 'USD' : '₹ INR'}</span></div>
        <select class="vp-select vp-model-sel" data-vp-field="model">${renderModelOptionsHtml(st)}</select>
        ${autoModel ? `<div class="vp-auto-line">Auto → ${esc(modelLabelShort(autoModel))}</div>` : ''}
        ${modelUnav ? `<div class="vp-err-inline" style="margin-top:6px">${esc(modelUnav)}</div>` : ''}
        ${modeModelNotes.length ? `<div class="vp-audio-badges">${modeModelNotes.join('')}</div>` : ''}
        ${noteText ? `<div class="vp-model-note" title="${esc(noteText)}">${esc(noteText)}</div>` : ''}
        <div class="vp-row" style="margin-top:4px;justify-content:flex-end;gap:12px">
          ${m && m.provider === 'runpod_pod' ? `<button type="button" class="vp-link-btn" data-vp-act="pod-studio-open">Pod Studio…</button>` : ''}
          <button type="button" class="vp-link-btn" data-vp-act="import-wf">Import ComfyUI workflow…</button>
          <button type="button" class="vp-link-btn" data-vp-act="perf-studio-open">Record webcam performance…</button>
        </div>
      </div>

      <div class="vp-pills-row">
        ${selField('aspect', ASPECT_OPTIONS.map(ar => `<option value="${ar}" ${st.aspectRatio === ar ? 'selected' : ''}>▭ ${ar}</option>`).join('')).replace('<select ', `<select ${m && m.id === 'studio_animatic' ? 'disabled ' : ''}`)}
        ${selField('resolution', renderResolutionOptions(st, m))}
        ${selField('duration', durData.html)}
        ${speakerBtnHtml}
        <button type="button" class="vp-pill-icon ${st.popoverOpen ? 'active' : ''}" data-vp-act="toggle-popover" title="Seed, steps, negative prompt & advanced settings">${slidersSvg(14)}</button>
        ${m && m.provider === 'runpod_pod' && !m.id.startsWith('podwf_') ? `<button type="button" class="vp-pill-icon" data-vp-act="pick-loras" title="Pod LoRA stack">${icon('layers', 12)}<span style="font-size:10.5px">LoRA${st.loras.length ? ` ${st.loras.length}` : ''}</span></button>` : ''}
      </div>
      ${(() => { const dHint = st.refTargetLength > 0 ? `${st.refTargetLength} frames · ${(st.refTargetLength / 24).toFixed(2)}s at 24 fps · acting ref length override` : durData.shortHint; return `<div class="vp-muted" data-vp-dur-hint data-full-hint="${esc(dHint)}" title="${esc(dHint)}" style="font-size:10.5px;margin-top:4px">${esc(dHint)}</div>`; })()}
      ${st.refTargetLength > 0 ? `<div class="vp-pill-note" style="display:flex;align-items:center;gap:6px;margin-top:4px;font-size:10.5px">Auto &lt;15s · ${st.refTargetLength} frames (${(st.refTargetLength / 24).toFixed(2)}s) <button type="button" class="vp-link-btn" data-vp-act="clear-ref-length" title="Clear auto length and use Duration dropdown">×</button></div>` : ''}
      ${(st.originalAudioPath || st.perfPreset === 'acting') ? `<div class="vp-row" style="margin-top:6px;gap:8px;align-items:center"><span class="vp-muted" style="font-size:10.5px;white-space:nowrap">Voice track</span><select class="vp-select" data-vp-voice-mode="1" style="flex:1;font-size:11px"><option value="original" ${st.voiceMode !== 'h3_native' ? 'selected' : ''}>Original recorded / uploaded voice</option><option value="h3_native" ${st.voiceMode === 'h3_native' ? 'selected' : ''}>H3 native voice</option></select></div>` : ''}
      ${orangeNote ? `<div class="vp-note-orange" title="Model snaps dimensions to 32-grid megapixel targets">${esc(orangeNote)}</div>` : ''}

      ${st.mode === 'frame' ? renderFrameSlotsHtml(st, m) : renderOmniSlotsHtml(st, m)}

      <div class="vp-prompt-wrap">
        <div class="vp-between" style="margin-bottom:5px">
          <label class="vp-lbl">Prompt <span class="vp-muted" style="font-weight:400">· @ to mention refs</span></label>
          <div class="vp-row" style="gap:6px">
            <button type="button" class="vp-link-btn" data-vp-act="refine-prompt" title="Refine motion prompt with AI">✨ Refine</button>
          </div>
        </div>
        <div class="vp-prompt-editor" contenteditable="true" spellcheck="true" data-vp-prompt="1" data-ph="${esc(st.mode === 'omni' ? 'Describe action, camera & sound. Type @ to tag attached images, videos or audio (maps to <Picture N> / <Video N> / <Audio N>)…' : 'Describe motion, camera & pace (e.g. She slowly turns to camera as rain falls… Type @ to tag frames)')}"></div>
        ${st.mode === 'omni' && st.videoRefs.length ? `<div class="vp-row" style="margin-top:6px;flex-wrap:wrap">
          <button type="button" class="vp-mini-btn" data-vp-act="blender-template" title="Use @Image1 for look and @Video1 for action & camera">Blender / motion prompt</button>
          <button type="button" class="vp-mini-btn" data-vp-act="action-cam-template">Reference action &amp; camera from video</button>
        </div>` : ''}
        <div data-vp-lint>${lintTips.length ? `<div class="vp-lint">${lintTips.map(t => `<div>${esc(t)}</div>`).join('')}</div>` : ''}</div>
      </div>

      <div class="vp-craft">
        <button type="button" class="vp-craft-toggle" data-vp-act="toggle-craft">
          <span>Craft &amp; structure</span><span style="font-size:11px;color:#667085">${st.craftOpen ? 'Hide ⌃' : 'Show ⌄'}</span>
        </button>
        ${renderCraftHtml(st)}
      </div>
    </div>
    <div class="vp-panel-foot">
      <div class="vp-foot-row">
        <select class="vp-count-sel" data-vp-field="count" title="Number of video candidates">
          ${[1, 2, 4].map(c => `<option value="${c}" ${st.count === c ? 'selected' : ''}>${c}x</option>`).join('')}
        </select>
        <button type="button" class="vp-abc-btn" data-vp-act="abc-open" title="Take A Subject · Take B Camera · Take C Both — preview 3 variants before running">A/B/C</button>
        <button type="button" class="vp-abc-btn" data-vp-act="compare-abc" title="Compare latest A/B/C takes in 3-up player">Compare</button>
        <button type="button" class="vp-run-pill" data-vp-act="run">
          <span class="vp-run-costs"><span class="vp-run-main" data-vp-run-main></span><span class="vp-run-sub" data-vp-run-sub></span></span>
          <span class="vp-run-arrow">↑</span>
        </button>
      </div>
      <div data-vp-err></div>
    </div>`;
}

function slotRefsForLint(st) {
  const items = [];
  st.imageRefs.forEach((r, i) => items.push({ ...r, tagStr: `<Picture ${i + 1}>` }));
  st.videoRefs.forEach((r, i) => items.push({ ...r, tagStr: `<Video ${i + 1}>` }));
  st.audioRefs.forEach((r, i) => items.push({ ...r, tagStr: `<Audio ${i + 1}>` }));
  return items;
}

const srcDimCache = new Map();
function sourceDimsFor(url) {
  if (!url || !url.startsWith('/media/')) return null;
  if (srcDimCache.has(url)) return srcDimCache.get(url);
  srcDimCache.set(url, null);
  try {
    const img = new Image();
    img.onload = () => { srcDimCache.set(url, { w: img.naturalWidth, h: img.naturalHeight }); };
    img.src = url;
  } catch {}
  return null;
}

// ---------------- Instance lifecycle, render & live strip updates ----------------

const ACTIVE_INSTANCES = new Set();
let activeFloatInst = null;
let floatRaf = 0;

function makeInstance(container, st, ctx = {}) {
  const inst = {
    st, rootEl: container, ctx,
    editorEl: null, editorReady: false, lastEditorHtml: '',
    popEl: null, mentionEl: null, mentionItems: [], mentionIdx: 0, mentionOpen: false,
    patchTimer: null, wfParamEls: null, destroyed: false, savedTick: false,
    onDocPointerDown: null, onWinKeyDown: null,
  };
  ACTIVE_INSTANCES.add(inst);
  return inst;
}

function destroyInstance(inst) {
  if (!inst || inst.destroyed) return;
  inst.destroyed = true;
  ACTIVE_INSTANCES.delete(inst);
  if (inst.patchTimer) { clearTimeout(inst.patchTimer); inst.patchTimer = null; }
  removePopover(inst);
  removeMentionMenu(inst);
  document.removeEventListener('mousedown', inst.onDocPointerDown, true);
  window.removeEventListener('keydown', inst.onWinKeyDown, true);
  if (inst.rootEl) {
    inst.rootEl.removeEventListener('click', inst._onClick);
    inst.rootEl.removeEventListener('change', inst._onChange);
    inst.rootEl.removeEventListener('input', inst._onInput);
    inst.rootEl.removeEventListener('keydown', inst._onKeyDown);
    inst.rootEl.removeEventListener('paste', inst._onPaste);
  }
  if (activeFloatInst === inst) {
    activeFloatInst = null;
    if (floatRaf) { cancelAnimationFrame(floatRaf); floatRaf = 0; }
    const panel = document.getElementById('cv-vidpanel');
    if (panel) { panel.classList.remove('open'); panel.style.display = 'none'; panel.innerHTML = ''; }
    schedulePodMonitorStop();
  }
  if (inst.ctx && typeof inst.ctx.onDestroy === 'function') {
    try { inst.ctx.onDestroy(); } catch {}
  }
}

function closeInst(inst) {
  if (!inst) return;
  if (inst.ctx && typeof inst.ctx.requestClose === 'function') inst.ctx.requestClose();
  else if (inst === activeFloatInst) closeVideoPanel();
  else destroyInstance(inst);
}

function renderPanel(inst, opts = {}) {
  if (inst.destroyed || !inst.rootEl) return;
  const prevEd = inst.rootEl.querySelector('.vp-prompt-editor');
  if (prevEd) inst.lastEditorHtml = prevEd.innerHTML;
  let focusSel = null;
  if (opts.restoreFocus !== false && prevEd) {
    const ae = document.activeElement;
    if (ae && inst.rootEl.contains(ae) && ae !== prevEd) {
      const fKey = ae.dataset.craftField ? `craft:${ae.dataset.craftField}` : (ae.dataset.vpInput ? `in:${ae.dataset.vpInput}` : (ae.dataset.vpField ? `fld:${ae.dataset.vpField}` : (ae.dataset.paramToken ? `param:${ae.dataset.paramToken}` : '')));
      if (fKey) focusSel = { fKey, start: ae.selectionStart, end: ae.selectionEnd };
    }
  }
  inst.rootEl.innerHTML = renderPanelHtml(inst);
  const ed = inst.rootEl.querySelector('.vp-prompt-editor');
  if (ed) {
    if (inst.editorReady) ed.innerHTML = inst.lastEditorHtml || '';
    else { buildPromptDomInto(ed, inst.st.prompt || '', inst.st._mentionEntriesInit, inst.st); inst.editorReady = true; }
    inst.editorEl = ed;
    inst.st.prompt = serializeEditorDom(ed);
  }
  if (focusSel) {
    const selCss = focusSel.fKey.startsWith('craft:') ? `[data-craft-field="${CSS.escape(focusSel.fKey.slice(6))}"]`
      : focusSel.fKey.startsWith('in:') ? `[data-vp-input="${CSS.escape(focusSel.fKey.slice(3))}"]`
        : focusSel.fKey.startsWith('fld:') ? `[data-vp-field="${CSS.escape(focusSel.fKey.slice(4))}"]`
          : `[data-param-token="${CSS.escape(focusSel.fKey.slice(6))}"]`;
    const el = inst.rootEl.querySelector(selCss);
    if (el) {
      el.focus({ preventScroll: true });
      try { if (el.selectionStart !== undefined) el.setSelectionRange(focusSel.start, focusSel.end); } catch {}
    }
  }
  refreshLiveStrips(inst);
  if (inst.st.popoverOpen) renderPopover(inst);
  else removePopover(inst);
}

function refreshLiveStrips(inst) {
  if (!inst || inst.destroyed || !inst.rootEl) return;
  const st = inst.st;
  syncVideoShotChip(inst);
  const rs = computeRunState(st, st.prompt);
  const labels = runCostLabels(rs);
  const mainEl = inst.rootEl.querySelector('[data-vp-run-main]');
  const subEl = inst.rootEl.querySelector('[data-vp-run-sub]');
  if (mainEl) mainEl.textContent = st.running ? 'Starting…' : labels.main;
  if (subEl) subEl.textContent = labels.sub;
  const runBtn = inst.rootEl.querySelector('.vp-run-pill[data-vp-act="run"]');
  if (runBtn) runBtn.disabled = !!(rs.disabled || st.running);
  const lintEl = inst.rootEl.querySelector('[data-vp-lint]');
  if (lintEl) {
    const tips = lintMotionPrompt(st.prompt || '', st.durationS, slotRefsForLint(st), rs.modelId === 'h3-pod-ref-video' ? 'ref' : '');
    lintEl.innerHTML = tips.length ? `<div class="vp-lint">${tips.map(t => `<div>${esc(t)}</div>`).join('')}</div>` : '';
  }
  const errEl = inst.rootEl.querySelector('[data-vp-err]');
  if (errEl) {
    const msg = st.runError || (rs.disabled && rs.reason ? rs.reason : '');
    const html = msg ? `<div class="vp-err-inline">${esc(msg)}</div>` : '';
    if (errEl._lastHtml !== html) { errEl.innerHTML = html; errEl._lastHtml = html; }
  }
  const hintEl = inst.rootEl.querySelector('[data-vp-dur-hint]');
  if (hintEl) {
    const m = rs.m;
    const dInfo = durationInfoFor(rs.modelId, st.durationS);
    const shortHint = st.refTargetLength > 0 ? `${st.refTargetLength} frames · ${(st.refTargetLength / 24).toFixed(2)}s at 24 fps · acting ref length override` : `${dInfo.frames} frames · ${dInfo.outSec.toFixed(2)}s at ${m && m.id === 'wan22-i2v' ? 16 : 24} fps`;
    if (hintEl.textContent !== shortHint) hintEl.textContent = shortHint;
  }
}

function attachInstanceEvents(inst) {
  inst._onClick = e => { handlePanelClick(inst, e).catch(err => toast(err && err.message ? err.message : 'Action failed', true)); };
  inst._onChange = e => { handlePanelChange(inst, e).catch(err => toast(err && err.message ? err.message : 'Update failed', true)); };
  inst._onInput = e => { handlePanelInput(inst, e); };
  inst._onKeyDown = e => { handlePanelKeyDown(inst, e); };
  inst._onPaste = e => {
    const t = e.target;
    if (!t || !t.classList || !t.classList.contains('vp-prompt-editor')) return;
    e.preventDefault();
    const text = (e.clipboardData || window.clipboardData).getData('text/plain') || '';
    const ed = inst.editorEl;
    if (ed) {
      insertNodesAtCursor(ed, [document.createTextNode(text)]);
      syncPromptFromEditor(inst);
    }
  };
  inst.rootEl.addEventListener('click', inst._onClick);
  inst.rootEl.addEventListener('change', inst._onChange);
  inst.rootEl.addEventListener('input', inst._onInput);
  inst.rootEl.addEventListener('keydown', inst._onKeyDown);
  inst.rootEl.addEventListener('paste', inst._onPaste);

  inst.onDocPointerDown = e => {
    const t = e.target;
    if (inst.mentionOpen && inst.mentionEl && !inst.mentionEl.contains(t) && t !== inst.editorEl) removeMentionMenu(inst);
    if (inst.st.popoverOpen && inst.popEl && !inst.popEl.contains(t) && !(t.closest && t.closest('[data-vp-act="toggle-popover"]'))) {
      inst.st.popoverOpen = false;
      removePopover(inst);
      const btn = inst.rootEl && inst.rootEl.querySelector('[data-vp-act="toggle-popover"]');
      if (btn) btn.classList.remove('active');
    }
  };
  document.addEventListener('mousedown', inst.onDocPointerDown, true);

  inst.onWinKeyDown = e => {
    if (e.key !== 'Escape' || inst.destroyed) return;
    if (inst.mentionOpen) {
      e.preventDefault(); e.stopImmediatePropagation();
      removeMentionMenu(inst);
      return;
    }
    if (inst.st.popoverOpen) {
      e.preventDefault(); e.stopImmediatePropagation();
      inst.st.popoverOpen = false;
      removePopover(inst);
      const btn = inst.rootEl && inst.rootEl.querySelector('[data-vp-act="toggle-popover"]');
      if (btn) btn.classList.remove('active');
      return;
    }
    if (inst.ctx.modal) return;
    if (document.querySelector('.pc-backdrop, .vp-full-backdrop')) return;
    e.preventDefault(); e.stopImmediatePropagation();
    closeInst(inst);
  };
  window.addEventListener('keydown', inst.onWinKeyDown, true);
}

// ---------------- Popovers (sliders / seed / negative / wf params) ----------------

function removePopover(inst) {
  if (inst.popEl) { inst.popEl.remove(); inst.popEl = null; }
}

function renderPopover(inst) {
  removePopover(inst);
  if (!inst.rootEl || inst.destroyed) return;
  const st = inst.st;
  const m = effectiveModel(st);
  const btn = inst.rootEl.querySelector('[data-vp-act="toggle-popover"]');
  const pop = document.createElement('div');
  pop.className = 'vp-popover vp-sliders-pop';
  pop.setAttribute('data-stop-drag', '1');

  const parts = [`<div class="vp-pop-title"><span>Generation settings</span><button type="button" class="vp-icon-btn" data-pop-close="1" style="min-width:24px;height:24px">×</button></div>`];
  if (!m) parts.push('<div class="vp-muted">Select a model to see its advanced settings.</div>');
  else {
    if (m.supports_seed !== false) {
      parts.push(`<div class="vp-field-row"><div class="vp-field-lbl"><span>Seed</span><button type="button" class="vp-link-btn" data-seed-rand="1">Random (-1)</button></div>
        <input type="number" class="vp-input" style="width:100%" data-vp-input="seed" value="${st.seed >= 0 ? st.seed : ''}" placeholder="-1 (random seed)" min="0" step="1" /></div>`);
    } else {
      parts.push('<div class="vp-muted" style="margin-bottom:8px">Local motion preview is deterministic (no seed control).</div>');
    }
    if (m.provider === 'runpod_pod' && !m.id.startsWith('podwf_')) {
      const chips = m.id === 'ltx-pod-video' ? [8, 12, 16, 20] : [4, 8, 12, 16];
      parts.push(`<div class="vp-field-row"><div class="vp-field-lbl"><span>Steps</span><span class="vp-muted" style="font-weight:400;font-size:10px">${m.id === 'h3-pod-video-fast' ? 'Fast default 4' : m.id.startsWith('h3-pod') ? 'H3 default 8' : 'LTX default 8'}</span></div>
        <input type="number" class="vp-input" style="width:100%" data-vp-input="steps" value="${st.steps || defaultStepsFor(m.id)}" min="1" max="32" step="1" />
        <div class="vp-chip-row">${chips.map(n => `<button type="button" class="vp-chip-opt ${Number(st.steps) === n ? 'active' : ''}" data-steps-chip="${n}">${n}</button>`).join('')}</div></div>`);
    }
    if (m.supports_negative === true) {
      parts.push(`<div class="vp-field-row"><div class="vp-field-lbl"><span>Negative prompt</span></div>
        <textarea class="vp-textarea" rows="3" style="width:100%;resize:vertical" data-vp-input="negative" placeholder="What to avoid — blur, extra limbs, harsh cuts…">${esc(st.negativePrompt || '')}</textarea></div>`);
    }
    if (m.id === 'h3-pod-ref-video') {
      parts.push(`<div class="vp-field-row"><div class="vp-field-lbl"><span>Reference image size</span></div>
        <select class="vp-select" style="width:100%" data-vp-sel-input="ref_image_size">
          <option value="match" ${st.refImageSize !== 'max' ? 'selected' : ''}>match (faster · recommended)</option>
          <option value="max" ${st.refImageSize === 'max' ? 'selected' : ''}>max (full-resolution ref encode)</option>
        </select>
        <div class="vp-note-orange" style="margin-top:6px">${st.refImageSize === 'max' ? 'Warning: max is much slower — reference images are encoded at full size.' : 'max is much slower; keep match unless fine reference detail is lost.'}</div></div>`);
    }
    if (m.provider === 'runpod_pod' && !m.id.startsWith('podwf_') && st.loras.length) {
      loadVideoLoraNames();
      parts.push(`<div class="vp-field-row"><div class="vp-field-lbl"><span>LoRA stack</span><button type="button" class="vp-link-btn" data-vp-pop-lora-edit="1">Edit stack</button></div>
        ${st.loras.map(l => `<div style="display:flex;align-items:center;gap:6px;margin-bottom:4px">
          <span style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11px" title="${esc(l.lora_id)}">${esc(videoLoraNames[l.lora_id] || l.lora_id)}</span>
          <input type="number" class="vp-input" style="width:72px;padding:3px 6px;font-size:11px" data-vl-strength="${esc(l.lora_id)}" min="-2" max="2" step="0.05" value="${esc(l.strength)}" title="LoRA strength (-2 to 2)" />
          <button type="button" class="vp-icon-btn" data-vl-rm="${esc(l.lora_id)}" title="Remove LoRA" style="min-width:24px">×</button>
        </div>`).join('')}</div>`);
    }
    if (m.id.startsWith('podwf_')) {
      parts.push(`<div class="vp-field-row"><div class="vp-field-lbl"><span>Workflow parameters</span></div><div data-pop-wfparams><div class="vp-muted">Loading workflow parameters…</div></div></div>`);
    }
  }
  pop.innerHTML = parts.join('');
  document.body.appendChild(pop);
  inst.popEl = pop;

  const r = btn ? btn.getBoundingClientRect() : { left: window.innerWidth / 2, top: window.innerHeight / 2, right: window.innerWidth / 2, bottom: window.innerHeight / 2 };
  const pw = pop.offsetWidth || 316, ph = pop.offsetHeight || 320;
  let left = r.right - pw;
  left = Math.max(8, Math.min(left, window.innerWidth - pw - 8));
  let top = r.top - ph - 8;
  if (top < 52) top = Math.min(window.innerHeight - ph - 8, r.bottom + 8);
  pop.style.left = `${Math.round(left)}px`;
  pop.style.top = `${Math.max(8, Math.round(top))}px`;

  pop.querySelector('[data-pop-close]').onclick = () => {
    st.popoverOpen = false;
    removePopover(inst);
    const b = inst.rootEl && inst.rootEl.querySelector('[data-vp-act="toggle-popover"]');
    if (b) b.classList.remove('active');
  };
  pop.querySelectorAll('[data-steps-chip]').forEach(b => {
    b.onclick = () => {
      st.steps = Number(b.dataset.stepsChip);
      schedulePatch(inst);
      renderPopover(inst);
    };
  });
  const randBtn = pop.querySelector('[data-seed-rand]');
  if (randBtn) randBtn.onclick = () => {
    st.seed = -1;
    schedulePatch(inst);
    renderPopover(inst);
  };
  pop.querySelectorAll('[data-vp-input]').forEach(el => {
    el.addEventListener('input', () => {
      const k = el.dataset.vpInput;
      if (k === 'negative') st.negativePrompt = el.value;
      else if (k === 'seed') st.seed = el.value.trim() === '' ? -1 : Math.max(0, Number(el.value) || 0);
      else if (k === 'steps') st.steps = clampNum(Number(el.value) || 1, 1, 32);
      refreshLiveStrips(inst);
      schedulePatch(inst);
    });
  });
  pop.querySelectorAll('[data-vl-strength]').forEach(el => {
    el.addEventListener('input', () => {
      const it = st.loras.find(l => l.lora_id === el.dataset.vlStrength);
      if (it) {
        it.strength = clampNum(Number(el.value) || 0, -2, 2);
        schedulePatch(inst);
      }
    });
  });
  pop.querySelectorAll('[data-vl-rm]').forEach(b => {
    b.onclick = () => {
      st.loras = st.loras.filter(l => l.lora_id !== b.dataset.vlRm);
      schedulePatch(inst);
      renderPanel(inst, { restoreFocus: false });
      renderPopover(inst);
    };
  });
  const loraEditBtn = pop.querySelector('[data-vp-pop-lora-edit]');
  if (loraEditBtn) loraEditBtn.onclick = () => {
    const fam = m.id === 'ltx-pod-video' ? 'ltx' : 'h3';
    openLoraStackPicker(fam, st.loras, clean => {
      st.loras = (clean || []).map(l => ({ lora_id: l.lora_id, strength: Number(l.strength) })).filter(l => l.lora_id);
      schedulePatch(inst);
      if (!inst.destroyed) renderPanel(inst, { restoreFocus: false });
      if (inst.popEl && inst.popEl.isConnected) renderPopover(inst);
    }, { zIndex: 1320 });
  };
  const risSel = pop.querySelector('[data-vp-sel-input="ref_image_size"]');
  if (risSel) risSel.onchange = () => {
    st.refImageSize = risSel.value === 'max' ? 'max' : 'match';
    schedulePatch(inst);
    renderPopover(inst);
  };

  if (m && m.id.startsWith('podwf_')) loadWfParamsInto(inst, m.id, pop);
}

async function loadWfParamsInto(inst, modelId, popEl) {
  const row = await getWorkflowRow(modelId);
  if (!inst.popEl || inst.popEl !== popEl || !popEl.isConnected) return;
  const box = popEl.querySelector('[data-pop-wfparams]');
  if (!box) return;
  if (!row) { box.innerHTML = '<div class="vp-muted">Workflow definition not found — re-import or check Pod Workflows.</div>'; return; }
  const extras = wfSpecsForModel(modelInfo(modelId), row);
  if (!Array.isArray(extras) || !extras.length) { box.innerHTML = '<div class="vp-muted">This workflow exposes no extra parameters.</div>'; return; }
  box.innerHTML = extras.map(p => {
    const token = String(p.token || '');
    if (!token) return '';
    const hasOv = Object.prototype.hasOwnProperty.call(inst.st.paramOverrides, token);
    const dvRaw = safeParse(p.default_raw_json, p.kind === 'num' ? 0 : (p.kind === 'bool' ? false : ''));
    const val = hasOv ? inst.st.paramOverrides[token] : dvRaw;
    const minAttr = p.has_min && p.min !== undefined && p.min !== null ? `min="${Number(p.min)}"` : '';
    const maxAttr = p.has_max && p.max !== undefined && p.max !== null ? `max="${Number(p.max)}"` : '';
    let ctrl = '';
    if (p.kind === 'num') {
      ctrl = `<input type="number" step="any" class="vp-input" style="width:100%" data-param-token="${esc(token)}" data-param-kind="num" ${minAttr} ${maxAttr} value="${esc(val === undefined || val === null ? '' : String(val))}" />`;
    } else if (p.kind === 'bool') {
      const checked = val === true || val === 'true';
      ctrl = `<input type="checkbox" data-param-token="${esc(token)}" data-param-kind="bool" ${checked ? 'checked' : ''} />`;
    } else if (p.kind === 'combo') {
      const opts = safeParse(p.options_json, []);
      if (Array.isArray(opts) && opts.length) {
        ctrl = `<select class="vp-select" style="width:100%" data-param-token="${esc(token)}" data-param-kind="combo">${opts.map(o => `<option value="${esc(o)}" ${String(val) === String(o) ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>`;
      } else {
        ctrl = `<input type="text" class="vp-input" style="width:100%" data-param-token="${esc(token)}" data-param-kind="str" value="${esc(val === undefined || val === null ? '' : String(val))}" />`;
      }
    } else {
      ctrl = `<input type="text" class="vp-input" style="width:100%" data-param-token="${esc(token)}" data-param-kind="str" value="${esc(val === undefined || val === null ? '' : String(val))}" />`;
    }
    return `<div style="margin-bottom:7px">
      <label class="vp-muted" style="display:block;font-size:10.5px;margin-bottom:3px">${esc(p.label || token)}</label>
      ${ctrl}
    </div>`;
  }).join('');
  box.querySelectorAll('[data-param-token]').forEach(el => {
    const onEdit = () => {
      const tok = el.dataset.paramToken;
      const kind = el.dataset.paramKind;
      if (kind === 'bool') inst.st.paramOverrides[tok] = !!el.checked;
      else inst.st.paramOverrides[tok] = el.value;
      schedulePatch(inst);
    };
    el.addEventListener('input', onEdit);
    el.addEventListener('change', onEdit);
  });
}

// ---------------- @ Mention autocomplete menu ----------------

function removeMentionMenu(inst) {
  if (inst.mentionEl) { inst.mentionEl.remove(); inst.mentionEl = null; }
  inst.mentionOpen = false;
  inst.mentionItems = [];
  inst.mentionQuery = '';
}

function mentionCandidatesFor(st) {
  const out = [], seenKeys = new Set();
  const pushCand = (item, kind, attached) => {
    if (!item || !item.key) return;
    const idKey = `${kind}:${item.key}`;
    if (seenKeys.has(idKey)) return;
    seenKeys.add(idKey);
    out.push({ item, kind, attached, label: item.label || item.mentionToken, thumb: item.thumb || '', token: item.mentionToken || '' });
  };
  for (const r of st.imageRefs) pushCand(r, 'image', true);
  if (st.mode === 'omni') {
    for (const r of st.videoRefs) pushCand(r, 'video', true);
    for (const r of st.audioRefs) pushCand(r, 'audio', true);
  }
  const m = effectiveModel(st);
  const allowExtraImg = maxImgRefsFor(m) > st.imageRefs.length || (m && m.id === 'h3-pod-video') || (m && m.id === 'wan22-i2v');
  const allowVid = st.mode === 'omni' && maxVidRefsFor(m) > st.videoRefs.length;
  const allowAud = st.mode === 'omni' && maxAudRefsFor(m) > st.audioRefs.length;

  if (allowExtraImg) {
    for (const n of CV.nodes.values()) {
      if (!n || (n.kind !== 'image_ref' && n.kind !== 'gen_frame' && n.kind !== 'gen_image' && n.kind !== 'shot_card')) continue;
      if (imageUrlForNode(n)) pushCand(slotItemFromNode(n, 'image'), 'image', false);
    }
  }
  if (allowVid) {
    for (const n of CV.nodes.values()) {
      if (!n || (n.kind !== 'video_ref' && n.kind !== 'gen_video')) continue;
      if (resolveVideoSrc(n)) pushCand(slotItemFromNode(n, 'video'), 'video', false);
    }
  }
  if (allowAud) {
    for (const n of CV.nodes.values()) {
      if (!n || (n.kind !== 'audio_ref' && n.kind !== 'gen_audio')) continue;
      if (resolveAudioInfo(n).src) pushCand(slotItemFromNode(n, 'audio'), 'audio', false);
    }
  }
  return out.filter(c => c.item).slice(0, 120);
}

function updateMentionMenuForCaret(inst) {
  const ed = inst.editorEl;
  if (!ed || !document.activeElement || (document.activeElement !== ed && !ed.contains(document.activeElement))) {
    if (inst.mentionOpen) removeMentionMenu(inst);
    return;
  }
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount || !ed.contains(sel.anchorNode)) {
    if (inst.mentionOpen) removeMentionMenu(inst);
    return;
  }
  const r = sel.getRangeAt(0);
  const pre = document.createRange();
  pre.setStart(ed, 0);
  pre.setEnd(r.startContainer, r.startOffset);
  const before = pre.toString();
  const mm = before.match(/(?:^|[\s(,])@([^\s@]{0,22})$/);
  if (!mm) {
    if (inst.mentionOpen) removeMentionMenu(inst);
    return;
  }
  inst.mentionQuery = mm[1] || '';
  const q = inst.mentionQuery.toLowerCase();
  const st = inst.st;
  const poolKey = `${st.modelId}:${st.mode}:${st.imageRefs.length}:${st.videoRefs.length}:${st.audioRefs.length}:${CV.nodes.size}:${(CV.assets || []).length}`;
  if (!inst._mentionPool || inst._mentionPool.key !== poolKey) inst._mentionPool = { key: poolKey, items: mentionCandidatesFor(st) };
  inst.mentionItems = inst._mentionPool.items.filter(c => !q || c.label.toLowerCase().includes(q) || c.token.toLowerCase().includes(q.replace(/\s+/g, ''))).slice(0, 10);
  if (!inst.mentionItems.length) {
    if (inst.mentionOpen) removeMentionMenu(inst);
    return;
  }
  if (inst.mentionIdx >= inst.mentionItems.length) inst.mentionIdx = 0;
  renderMentionMenu(inst, r);
}

function renderMentionMenu(inst, range) {
  if (!inst.mentionEl) {
    inst.mentionEl = document.createElement('div');
    inst.mentionEl.className = 'vp-mention-menu';
    document.body.appendChild(inst.mentionEl);
  }
  inst.mentionOpen = true;
  inst.mentionEl.innerHTML = `<div class="vp-mention-head">Reference media (${inst.st.mode === 'omni' ? 'Omni' : 'frames'})</div>` + inst.mentionItems.map((c, i) => `
    <button type="button" class="vp-mention-item ${i === inst.mentionIdx ? 'active' : ''}" data-ment-i="${i}">
      ${c.thumb ? `<img src="${esc(c.thumb)}" alt="" />` : `<span style="width:30px;text-align:center;color:#667085">${icon(c.kind === 'audio' ? 'audio' : 'video', 15)}</span>`}
      <span class="vp-mention-item-name">${esc(c.label)}</span>
      <span class="vp-mention-kind">${esc(c.kind)}${c.attached ? ' ✓' : ''}</span>
    </button>`).join('');
  let rect = range.getBoundingClientRect();
  if (!rect || (!rect.top && !rect.left)) rect = inst.editorEl.getBoundingClientRect();
  const mh = Math.min(280, inst.mentionEl.offsetHeight || 240), mw = 290;
  let left = Math.max(8, Math.min(rect.left, window.innerWidth - mw - 8));
  let top = rect.bottom + 6;
  if (top + mh > window.innerHeight - 8) top = Math.max(8, rect.top - mh - 6);
  inst.mentionEl.style.left = `${left}px`;
  inst.mentionEl.style.top = `${top}px`;
  inst.mentionEl.querySelectorAll('[data-ment-i]').forEach(btn => {
    btn.onmousedown = e => { e.preventDefault(); e.stopPropagation(); };
    btn.onclick = e => {
      e.preventDefault(); e.stopPropagation();
      pickMentionItem(inst, Number(btn.dataset.mentI));
    };
  });
}

function pickMentionItem(inst, idx) {
  const c = inst.mentionItems[idx];
  if (!c) return;
  const ed = inst.editorEl;
  const sel = window.getSelection();
  if (sel && ed && sel.rangeCount > 0) {
    const qLen = (inst.mentionQuery || '').length + 1;
    try {
      for (let k = 0; k < qLen; k++) sel.modify('extend', 'backward', 'character');
      const r = sel.getRangeAt(0);
      if (ed.contains(r.commonAncestorContainer)) r.deleteContents();
    } catch {}
  }
  removeMentionMenu(inst);
  insertSlotMentionChip(inst, c.item, c.kind);
}

function handlePanelKeyDown(inst, e) {
  const t = e.target;
  const isEd = t && t.classList && t.classList.contains('vp-prompt-editor');
  if (isEd && inst.mentionOpen) {
    const sel = window.getSelection();
    if (e.key === 'ArrowDown') { e.preventDefault(); e.stopPropagation(); inst.mentionIdx = (inst.mentionIdx + 1) % inst.mentionItems.length; if (sel && sel.rangeCount) renderMentionMenu(inst, sel.getRangeAt(0)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); e.stopPropagation(); inst.mentionIdx = (inst.mentionIdx - 1 + inst.mentionItems.length) % inst.mentionItems.length; if (sel && sel.rangeCount) renderMentionMenu(inst, sel.getRangeAt(0)); }
    else if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); e.stopPropagation(); pickMentionItem(inst, inst.mentionIdx); }
  }
  if (isEd && (e.ctrlKey || e.metaKey) && e.key === 'Enter') {
    e.preventDefault(); e.stopPropagation();
    runPanelInstance(inst).catch(err => toast(err.message || 'Run failed', true));
  }
}

// ---------------- Panel event handlers ----------------

async function handlePanelClick(inst, e) {
  const t = e.target;
  if (!t || !t.closest) return;
  const btn = t.closest('[data-vp-act]');
  if (!btn || !inst.rootEl.contains(btn)) return;
  const act = btn.dataset.vpAct;
  const st = inst.st;
  e.stopPropagation();

  if (act === 'close') { closeInst(inst); return; }
  if (act === 'unlink-video-shot') {
    st.shotId = '';
    st.shotUnlinked = true;
    syncVideoShotChip(inst);
    return;
  }
  if (act === 'mode-frame' || act === 'mode-omni') { setPanelMode(inst, act === 'mode-omni' ? 'omni' : 'frame'); return; }
  if (act === 'discard') { await discardStagedPlaceholder(inst); return; }
  if (act === 'pick-start') { openSlotPicker(inst, 'start'); return; }
  if (act === 'pick-end') { openSlotPicker(inst, 'end'); return; }
  if (act === 'remove-start') { st.startFrame = null; renderPanel(inst, { restoreFocus: false }); schedulePatch(inst); return; }
  if (act === 'remove-end') { st.endFrame = null; renderPanel(inst, { restoreFocus: false }); schedulePatch(inst); return; }
  if (act === 'swap-frames') {
    const m = effectiveModel(st);
    if (!m || !m.supports_end_frame) { toast(`End Frame not supported on ${m ? modelLabelShort(m) : 'this model'}`, true); return; }
    const tmp = st.startFrame; st.startFrame = st.endFrame; st.endFrame = tmp;
    renderPanel(inst, { restoreFocus: false }); schedulePatch(inst); return;
  }
  if (act === 'pick-sections') { openSectionsPicker(inst); return; }
  if (act === 'remove-section') {
    const i = Number(btn.dataset.i);
    const sec = st.sections[i];
    if (sec) {
      st.sections.splice(i, 1);
      const keepKeys = new Set();
      for (const s of st.sections) for (const k of s.addedKeys) keepKeys.add(k);
      st.imageRefs = st.imageRefs.filter(r => !sec.addedKeys.includes(r.key) || keepKeys.has(r.key));
    }
    renderPanel(inst, { restoreFocus: false }); schedulePatch(inst); return;
  }
  if (act === 'add-img') { openMediaPicker(inst, 'image'); return; }
  if (act === 'add-vid') { openMediaPicker(inst, 'video'); return; }
  if (act === 'add-aud') { openMediaPicker(inst, 'audio'); return; }
  if (act === 'remove-img') { st.imageRefs.splice(Number(btn.dataset.i), 1); renderPanel(inst, { restoreFocus: false }); schedulePatch(inst); return; }
  if (act === 'remove-vid') { st.videoRefs.splice(Number(btn.dataset.i), 1); renderPanel(inst, { restoreFocus: false }); schedulePatch(inst); return; }
  if (act === 'remove-aud') { st.audioRefs.splice(Number(btn.dataset.i), 1); renderPanel(inst, { restoreFocus: false }); schedulePatch(inst); return; }
  if (act === 'toggle-audio') {
    const m = effectiveModel(st);
    if (m && audioModeFor(m).startsWith('toggle_')) {
      st.generateAudio = !st.generateAudio;
      renderPanel(inst, { restoreFocus: false });
      schedulePatch(inst);
    }
    return;
  }
  if (act === 'toggle-popover') {
    st.popoverOpen = !st.popoverOpen;
    btn.classList.toggle('active', st.popoverOpen);
    if (st.popoverOpen) renderPopover(inst);
    else removePopover(inst);
    return;
  }
  if (act === 'pick-loras') {
    const m = effectiveModel(st);
    if (m && String(m.id).startsWith('podwf_')) return;
    const fam = m && m.id === 'ltx-pod-video' ? 'ltx' : 'h3';
    openLoraStackPicker(fam, st.loras, clean => {
      st.loras = (clean || []).map(l => ({ lora_id: l.lora_id, strength: Number(l.strength) })).filter(l => l.lora_id);
      const b = inst.rootEl && inst.rootEl.querySelector('[data-vp-act="pick-loras"] span');
      if (b) b.textContent = `LoRA${st.loras.length ? ` ${st.loras.length}` : ''}`;
      schedulePatch(inst);
    }, { zIndex: 1320 });
    return;
  }
  if (act === 'import-wf') {
    import('./pod_workflows_ui.js').then(async m => {
      const opts = {
        projectId: S.projectId,
        onSaved: async () => { await refreshModelsCatalog(); if (!inst.destroyed) renderPanel(inst); },
      };
      if (typeof m.openImportWorkflowModal === 'function') await m.openImportWorkflowModal(opts);
      else if (typeof m.openWorkflowLibraryModal === 'function') await m.openWorkflowLibraryModal(opts);
      else toast('Workflow import UI is not available', true);
    }).catch(err => toast('Could not open workflow import: ' + (err && err.message ? err.message : ''), true, 4500));
    return;
  }
  if (act === 'pod-studio-open') {
    import('./pod_studio.js').then(m => { if (m.openPodStudio) m.openPodStudio(); }).catch(err => toast(err.message || 'Could not open Pod Studio', true));
    return;
  }
  if (act === 'clear-ref-length') {
    st.refTargetLength = 0;
    renderPanel(inst, { restoreFocus: false });
    patchNow(inst);
    return;
  }
  if (act === 'perf-studio-open') {
    import('./performance_studio.js').then(m => {
      if (!m || typeof m.openPerformanceStudio !== 'function') { toast('Acting Studio is not available yet', true); return; }
      m.openPerformanceStudio({
        projectId: S.projectId,
        sceneId: st.sceneId || S.activeSceneId || '',
        canvasId: st.canvasId || '',
        shotId: st.shotUnlinked ? '' : (st.shotId || ''),
        sourceNodeId: st.anchorNodeId || inst.anchorNodeId || '',
        genId: st.genId || '',
        targetNodeId: st.genId ? (st.placeholderNodeId || inst.anchorNodeId || '') : '',
        world: null,
      });
    }).catch(err => toast(err && err.message ? err.message : 'Could not open Acting Studio', true));
    return;
  }
  if (act === 'refine-prompt') {
    import('./prompt_refine_ui.js').then(m => {
      if (!m.refinePromptModal) { toast('Prompt refine modal unavailable', true); return; }
      m.refinePromptModal({
        kind: 'video',
        getContext: () => ({
          prompt: inst.st.prompt || '', model: (effectiveModel(inst.st) || {}).id || '',
          sceneId: inst.st.sceneId || S.activeSceneId || '', sourceNodeId: inst.st.sourceNodeId || '',
          aspectRatio: inst.st.aspectRatio || '16:9', projectId: S.projectId || '',
        }),
        onApply: next => {
          if (inst.destroyed) return;
          if (inst.editorEl) {
            buildPromptDomInto(inst.editorEl, next || '', [], inst.st);
            syncPromptFromEditor(inst);
          }
          inst.st.runError = '';
          schedulePatch(inst);
        },
      });
    }).catch(err => toast(err.message || 'Refine unavailable', true));
    return;
  }
  if (act === 'blender-template') {
    const im = st.imageRefs[0] || null, vd = st.videoRefs[0] || null;
    const segs = [{ text: 'Use ' }];
    if (im) segs.push({ item: im, kind: 'image' }); else segs.push({ text: '@Image1' });
    segs.push({ text: " for the character's appearance, materials, and lighting. Follow the character action and camera movement in " });
    if (vd) segs.push({ item: vd, kind: 'video' }); else segs.push({ text: '@Video1' });
    segs.push({ text: '. ' });
    insertMixedAtCursor(inst, segs);
    schedulePatch(inst);
    return;
  }
  if (act === 'action-cam-template') {
    const vd = st.videoRefs[0] || null, im = st.imageRefs[0] || null;
    const segs = [{ text: 'Reference the character\'s action and camera language from ' }];
    if (vd) segs.push({ item: vd, kind: 'video' }); else segs.push({ text: '@Video1' });
    segs.push({ text: '. Keep the character appearance from ' });
    if (im) segs.push({ item: im, kind: 'image' }); else segs.push({ text: '@Picture 1' });
    segs.push({ text: '. ' });
    insertMixedAtCursor(inst, segs);
    schedulePatch(inst);
    return;
  }
  if (act === 'toggle-craft') { st.craftOpen = !st.craftOpen; renderPanel(inst); return; }
  if (act === 'craft-tab') {
    st.craftTab = btn.dataset.tab || 'motion';
    renderPanel(inst);
    if (st.craftTab === 'voice' && !st.craft.voiceLine) fillDialogueLineIntoCraft(inst, false).catch(() => {});
    return;
  }
  if (act === 'insert-3beat') {
    appendPromptBlock(inst, composeThreeBeat(st.craft.subject, st.craft.cameraText || st.craft.camera, st.craft.keep));
    schedulePatch(inst); return;
  }
  if (act === 'insert-two-line') {
    const c = st.craft;
    const lines = [];
    if (c.perfChar.trim()) lines.push(`Character: ${c.perfChar.trim()}`);
    if (c.perfCam.trim()) lines.push(`Camera: ${c.perfCam.trim()}`);
    if (!lines.length) { toast('Fill Character or Camera line first', true); return; }
    appendPromptBlock(inst, lines.join('\n'));
    schedulePatch(inst); return;
  }
  if (act === 'seq-chip') { insertPlainTextAtCursor(inst, btn.dataset.val || '', true); schedulePatch(inst); return; }
  if (act === 'time-win') {
    insertPlainTextAtCursor(inst, `${btn.dataset.val}: `, false);
    toast('Approximate pacing guide, not exact keyframes', false, 2400);
    schedulePatch(inst); return;
  }
  if (act === 'insert-voice') {
    const txt = composeVoiceBlock(st.craft);
    if (!txt) { toast('Enter a dialogue line for voice direction first', true); return; }
    appendPromptBlock(inst, txt);
    schedulePatch(inst); return;
  }
  if (act === 'voice-fill') { await fillDialogueLineIntoCraft(inst, true); return; }
  if (act === 'insert-choreo') {
    appendPromptBlock(inst, composeFiveStages(st.craft));
    schedulePatch(inst); return;
  }
  if (act === 'abc-open') { openAbcModal(inst); return; }
  if (act === 'compare-abc') { openCompareForVariants(CV.nodes.get(st.placeholderNodeId) || CV.nodes.get(st.sourceNodeId) || null); return; }
  if (act === 'run') { await runPanelInstance(inst); }
}

async function handlePanelChange(inst, e) {
  const el = e.target;
  if (!el || !el.dataset) return;
  const st = inst.st;
  if (el.dataset.craftField) { st.craft[el.dataset.craftField] = el.value; return; }
  if (el.dataset.vpVoiceMode !== undefined) {
    st.voiceMode = el.value || 'original';
    patchNow(inst);
    return;
  }
  const field = el.dataset.vpField;
  if (!field) return;
  const val = el.value;
  if (field === 'model') {
    st.modelId = val;
    st.paramOverrides = {};
    const m = val === 'auto' ? pickAutoModel(st) : modelInfo(val);
    if (m && String(m.id).startsWith('podwf_')) st.loras = [];
    if (m && val !== 'auto') {
      st.provider = m.provider;
      st.steps = defaultStepsFor(m.id);
      const prevDur = st.durationS;
      st.durationS = snapDurationForModel(m, st.durationS);
      if (prevDur !== st.durationS) toast(`Duration set to ${st.durationS}s (${m.label} presets)`, false, 2400);
    }
    normalizeStateForModel(st, m, false);
    if (st.mode === 'omni' && m && m.id === 'h3-pod-ref-video' && st.videoAction === 'frame_to_video') st.videoAction = 'omni';
    st.runError = '';
    renderPanel(inst, { restoreFocus: false });
    schedulePatch(inst);
  } else if (field === 'aspect') {
    st.aspectRatio = val;
    renderPanel(inst, { restoreFocus: false });
    schedulePatch(inst);
  } else if (field === 'resolution') {
    st.resolution = val;
    st.quality = val === 'finish' ? 'high' : 'medium';
    renderPanel(inst, { restoreFocus: false });
    schedulePatch(inst);
  } else if (field === 'duration') {
    st.durationS = Number(val) || 5;
    refreshLiveStrips(inst);
    schedulePatch(inst);
  } else if (field === 'count') {
    st.count = Number(val) || 1;
    refreshLiveStrips(inst);
  }
}

function handlePanelInput(inst, e) {
  const el = e.target;
  if (!el) return;
  if (el.classList && el.classList.contains('vp-prompt-editor')) {
    syncPromptFromEditor(inst);
    schedulePatch(inst, 1100);
    return;
  }
  if (el.tagName === 'SELECT') return;
  if (el.dataset && el.dataset.craftField) {
    inst.st.craft[el.dataset.craftField] = el.value;
  }
}

function setPanelMode(inst, nextMode) {
  const st = inst.st;
  if (nextMode !== 'frame' && nextMode !== 'omni') return;
  if (nextMode === st.mode) return;
  if (nextMode === 'frame' && (st.videoRefs.length || st.audioRefs.length)) {
    toast('Frame to Video takes images only — disconnect video/audio references or switch to Omni Reference', true, 4800);
    return;
  }
  lsSet(LS_MODE_KEY, nextMode);
  st.mode = nextMode;
  st.runError = '';
  if (nextMode === 'omni') {
    if (!st.videoAction || st.videoAction === 'frame_to_video' || st.videoAction === 'text_to_video') st.videoAction = 'omni';
    if (st.imageRefs.length === 0 && st.startFrame) {
      const imIt = makeSlotItem({ nodeId: st.startFrame.nodeId || '', path: st.startFrame.path || '', label: st.startFrame.label || 'Start image', kind: 'image', thumb: st.startFrame.thumb || st.startFrame.url || '', url: st.startFrame.url || '' });
      if (imIt.key) st.imageRefs.push(imIt);
    }
    const cur = st.modelId !== 'auto' ? modelInfo(st.modelId) : null;
    if (!cur || !isOmniCapableModel(cur)) st.modelId = 'h3-pod-ref-video';
    normalizeStateForModel(st, effectiveModel(st), false);
  } else {
    st.videoAction = 'frame_to_video';
    const cur = st.modelId !== 'auto' ? modelInfo(st.modelId) : null;
    if (st.modelId === 'h3-pod-ref-video' || (cur && !cur.supports_start_frame && !cur.supports_t2v)) st.modelId = 'auto';
    normalizeStateForModel(st, effectiveModel(st), false);
  }
  renderPanel(inst, { restoreFocus: false });
  schedulePatch(inst);
}

function appendPromptBlock(inst, text) {
  const ed = inst.editorEl || (inst.rootEl && inst.rootEl.querySelector('.vp-prompt-editor'));
  if (!ed || !text) return;
  const cur = ed.textContent || '';
  const sep = !cur.trim() || /\s$/.test(cur) ? '' : '\n';
  const node = document.createTextNode(sep + text + ' ');
  ed.appendChild(node);
  placeCaretAfter(node);
  syncPromptFromEditor(inst);
}

function insertMixedAtCursor(inst, segs) {
  const ed = inst.editorEl;
  if (!ed) return;
  const nodes = [];
  for (const s of segs) {
    if (s.item) {
      const kind = s.kind || 'image';
      const arr = slotArrayForKind(inst.st, kind);
      const idx = arr.findIndex(x => x.key === s.item.key);
      const idxFinal = idx >= 0 ? idx : 0;
      nodes.push(makeChipEl(document, s.item.mentionToken, kind, s.item.key, s.item.label, s.item.thumb, idxFinal));
    } else if (s.text) {
      nodes.push(document.createTextNode(s.text));
    }
  }
  insertNodesAtCursor(ed, nodes);
  syncPromptFromEditor(inst);
}

async function fillDialogueLineIntoCraft(inst, force) {
  const scid = inst.st.sceneId || S.activeSceneId || '';
  if (!scid) { toast('Open a scene to load its dialogue lines', true); return; }
  try {
    const res = await api(`/api/v1/scenes/${encodeURIComponent(scid)}`);
    const lines = (res && (res.lines || (res.bundle && res.bundle.lines))) || [];
    const cand = lines.filter(l => l && l.text && (l.kind === 'dialogue' || l.kind === 'parenthetical' || l.speaker));
    if (!cand.length) { toast('No dialogue lines in the active scene yet', false); return; }
    const l = cand[0];
    if (force || !inst.st.craft.voiceLine) inst.st.craft.voiceLine = String(l.text).replace(/^["']|["']$/g, '');
    if (!inst.st.craft.voiceSpeaker && l.speaker) inst.st.craft.voiceSpeaker = String(l.speaker).trim() + (/:$/.test(String(l.speaker).trim()) ? '' : ':');
    if (!inst.destroyed && inst.rootEl) {
      const lineIn = inst.rootEl.querySelector('[data-craft-field="voiceLine"]');
      const spkIn = inst.rootEl.querySelector('[data-craft-field="voiceSpeaker"]');
      if (lineIn) lineIn.value = inst.st.craft.voiceLine;
      if (spkIn) spkIn.value = inst.st.craft.voiceSpeaker;
    }
  } catch (err) {
    if (force) toast(err.message || 'Could not load dialogue lines', true);
  }
}

// ---------------- Model & workflow caches ----------------

let wfListCache = { at: 0, rows: [] };
let assetsFetchCache = { at: 0, pid: '', items: [] };

async function refreshModelsCatalog() {
  try {
    const m = await api('/api/v1/models');
    if (Array.isArray(m)) S.models = m;
  } catch {}
  wfListCache.at = 0;
}

async function getWorkflowRows(force = false) {
  if (!force && wfListCache.at && Date.now() - wfListCache.at < 15000) return wfListCache.rows;
  try {
    const r = await api('/api/v1/pod/workflows');
    const rows = (r && (r.items || (Array.isArray(r) ? r : []))) || [];
    wfListCache = { at: Date.now(), rows: Array.isArray(rows) ? rows : [] };
  } catch { wfListCache = { at: Date.now(), rows: wfListCache.rows || [] }; }
  return wfListCache.rows;
}

async function getWorkflowRow(modelId) {
  const rows = await getWorkflowRows(false);
  let hit = rows.find(r => r && ('podwf_' + String(r.id) === modelId || String(r.id) === String(modelId)));
  if (!hit && wfListCache.at && Date.now() - wfListCache.at < 1000) hit = null;
  if (!hit) {
    const rows2 = await getWorkflowRows(true);
    hit = rows2.find(r => r && ('podwf_' + String(r.id) === modelId || String(r.id) === String(modelId)));
  }
  return hit || null;
}

async function fetchProjectAssets(force = false) {
  if (!force && assetsFetchCache.at && assetsFetchCache.pid === S.projectId && Date.now() - assetsFetchCache.at < 5000) return assetsFetchCache.items;
  try {
    const r = await api(`/api/v1/assets?project_id=${encodeURIComponent(S.projectId || '')}`);
    const items = (r && r.items) || (Array.isArray(r) ? r : []);
    assetsFetchCache = { at: Date.now(), pid: S.projectId || '', items };
    return items;
  } catch { return CV.assets || []; }
}

async function uploadAssetFile(file, kind) {
  const b64 = await readFileAsB64(file);
  const asset = await api('/api/v1/assets/upload', 'POST', {
    project_id: S.projectId || '', filename: file.name || `upload.${kind === 'video' ? 'mp4' : kind === 'audio' ? 'wav' : 'png'}`,
    data_b64: b64, kind, folder_id: '',
  });
  if (!Array.isArray(CV.assets)) CV.assets = [];
  CV.assets.push(asset);
  assetsFetchCache.at = 0;
  return asset;
}

// ---------------- Slot & reference pickers (stack-safe overlays) ----------------

function startSlotObjFromTake(t) {
  const p = normSlotPath(t.asset_path || '');
  const u = mediaUrl(t.thumb_path || t.asset_path || '');
  return { key: p || t.id, nodeId: '', path: p, takeId: t.id, label: t.label || 'Frame', url: u, thumb: t.thumb_path ? mediaUrl(t.thumb_path) : '' };
}

function openSlotPicker(inst, which) {
  const st = inst.st;
  const label = which === 'start' ? 'Start Frame' : 'End Frame';
  const ov = openOverlay({ title: `Select ${label}`, subtitle: 'Pick a shot frame, canvas image, or upload an image', zIndex: 1250, width: 'min(860px, 95vw)', maxWidth: '860px' });
  let local = { tab: '', items: [], loading: true };
  const tabs = [['shot', 'Shot frames'], ['canvas', 'Canvas images'], ['upload', 'Upload image…']];

  const loadItems = async () => {
    local.loading = true; draw();
    let items = [];
    if (local.tab === 'shot') {
      const takes = Array.from(CV.takes ? CV.takes.values() : []).filter(t => t && t.kind === 'frame' && t.status === 'succeeded' && t.asset_path);
      takes.sort((a, b) => (b.created_ns || 0) - (a.created_ns || 0));
      items = takes.slice(0, 90).map(t => {
        const slot = startSlotObjFromTake(t);
        return { label: t.label || 'Shot frame', sub: t.shot_id ? 'Shot take' : 'Frame take', url: slot.url, slot };
      });
    } else if (local.tab === 'canvas') {
      for (const n of CV.nodes.values()) {
        if (!n || (n.kind !== 'image_ref' && n.kind !== 'gen_frame' && n.kind !== 'gen_image' && n.kind !== 'shot_card')) continue;
        if (st.placeholderNodeId && n.id === st.placeholderNodeId) continue;
        const s = startSlotFromNode(n);
        if (s) items.push({ label: nodeDisplayTitle(n), sub: n.kind.replace(/_/g, ' '), url: s.url, slot: s });
      }
    }
    local.items = items.filter(Boolean);
    local.loading = false;
    draw();
  };

  const draw = () => {
    const tabsHtml = tabs.map(([k, l]) => `<button type="button" class="vp-picker-tab ${local.tab === k ? 'active' : ''}" data-tab="${k}">${l}</button>`).join('');
    if (local.tab === 'upload') {
      ov.body.innerHTML = `<div class="vp-picker-tabs">${tabsHtml}</div>
        <div class="pc-card" style="text-align:center;padding:34px 20px">
          <div style="color:#475467;margin-bottom:10px">Upload an image from this computer</div>
          <input type="file" accept="image/*" data-file-inp style="display:none" />
          <button type="button" class="pc-btn primary" data-up-btn>${icon('folder', 14)} Choose image file…</button>
          <div class="pc-hint" style="margin-top:10px">Saved to Flick assets and attached as ${label} by path (no extra canvas node needed).</div>
          <div data-up-status class="vp-muted" style="margin-top:8px"></div>
        </div>`;
      return;
    }
    const cards = local.loading
      ? '<div class="vp-muted" style="padding:24px">Loading images…</div>'
      : (local.items.length ? `<div class="vp-picker-grid">${local.items.map((it, i) => `
          <button type="button" class="vp-picker-card" data-idx="${i}">
            <div class="vp-picker-thumb">${it.url ? `<img src="${esc(it.url)}" loading="lazy" alt="" />` : icon('image', 26)}</div>
            <div class="vp-picker-name">${esc(it.label)}</div><div class="vp-picker-sub">${esc(it.sub || '')}</div>
          </button>`).join('')}</div>` : '<div class="vp-muted" style="padding:24px">No images found here — try another tab or upload.</div>');
    ov.body.innerHTML = `<div class="vp-picker-tabs">${tabsHtml}</div>${cards}`;
  };

  ov.body.onclick = e => {
    const tb = e.target.closest('[data-tab]');
    if (tb) { local.tab = tb.dataset.tab; if (local.tab !== 'upload') loadItems(); else draw(); return; }
    const upBtn = e.target.closest('[data-up-btn]');
    if (upBtn) { const inp = ov.body.querySelector('[data-file-inp]'); if (inp) inp.click(); return; }
    const card = e.target.closest('[data-idx]');
    if (card && local.items[Number(card.dataset.idx)]) {
      const s = local.items[Number(card.dataset.idx)].slot;
      if (which === 'start') st.startFrame = { ...s }; else st.endFrame = { ...s };
      st.runError = '';
      ov.close('picked');
      renderPanel(inst, { restoreFocus: false });
      schedulePatch(inst);
    }
  };
  ov.body.onchange = async e => {
    const inp = e.target;
    if (!inp || !inp.matches('[data-file-inp]') || !inp.files || !inp.files.length) return;
    const stEl = ov.body.querySelector('[data-up-status]');
    if (stEl) stEl.textContent = 'Uploading…';
    try {
      const asset = await uploadAssetFile(inp.files[0], 'image');
      const p = normSlotPath(asset.asset_path || '');
      const u = mediaUrl(asset.thumb_path || asset.asset_path || '');
      const slot = { key: p, nodeId: '', path: p, takeId: '', label: asset.name || inp.files[0].name, url: u, thumb: u };
      if (which === 'start') st.startFrame = slot; else st.endFrame = slot;
      ov.close('picked');
      renderPanel(inst, { restoreFocus: false });
      schedulePatch(inst);
    } catch (err) {
      if (stEl) stEl.textContent = err.message || 'Upload failed';
      toast(err.message || 'Upload failed', true);
    }
  };

  local.tab = 'canvas';
  loadItems().then(() => { if (local.items.length === 0 && local.tab === 'canvas') { local.tab = 'shot'; loadItems(); } }).catch(() => {});
}

function slotListForKind(st, kind) {
  return kind === 'video' ? st.videoRefs : (kind === 'audio' ? st.audioRefs : st.imageRefs);
}
function capForKind(m, kind) {
  if (kind === 'video') return maxVidRefsFor(m) || (m && m.id === 'h3-pod-ref-video' ? 3 : 0) || 3;
  if (kind === 'audio') return maxAudRefsFor(m) || (m && m.id === 'h3-pod-ref-video' ? 3 : 0) || 3;
  return maxImgRefsFor(m) || 9;
}

function openMediaPicker(inst, kind) {
  const st = inst.st;
  const kindTitle = kind === 'video' ? 'reference video' : kind === 'audio' ? 'reference audio' : 'reference image';
  const cap = capForKind(effectiveModel(st), kind) || 9;
  const ov = openOverlay({ title: `Add ${kindTitle}`, subtitle: `Attached ${slotListForKind(st, kind).length} of ${cap}`, zIndex: 1250, width: 'min(900px, 95vw)', maxWidth: '900px' });

  let tabs;
  if (kind === 'video') tabs = [['canvas', 'Canvas videos'], ['assets', 'Media library'], ['upload', 'Upload video…']];
  else if (kind === 'audio') tabs = [['dialogue', 'Scene dialogue audio'], ['assets', 'Audio library'], ['upload', 'Upload audio…']];
  else tabs = [['canvas', 'Canvas images'], ['shot', 'Shot frames'], ['assets', 'Image library'], ['upload', 'Upload image…']];
  let local = { tab: tabs[0][0], items: [], loading: false };

  const addPickedSlot = s => {
    const list = slotListForKind(st, kind);
    if (list.some(x => x.key === s.key)) { toast('That media is already attached as a reference'); ov.close('dup'); return; }
    if (list.length >= cap) { toast(`At most ${cap} ${kind} reference(s) on this model — remove one first`, true, 4000); return; }
    list.push(s);
    st.runError = '';
    ov.close('added');
    renderPanel(inst, { restoreFocus: false });
    schedulePatch(inst);
  };

  const loadItems = async () => {
    local.loading = true; draw();
    const items = [];
    if (local.tab === 'canvas') {
      for (const n of CV.nodes.values()) {
        if (!n || n.id === st.placeholderNodeId) continue;
        let ok = false, slot = null;
        if (kind === 'image' && (n.kind === 'image_ref' || n.kind === 'gen_frame' || n.kind === 'gen_image' || n.kind === 'shot_card') && imageUrlForNode(n)) { slot = slotItemFromNode(n, 'image'); ok = !!slot; }
        else if (kind === 'video' && (n.kind === 'video_ref' || n.kind === 'gen_video') && resolveVideoSrc(n)) { slot = slotItemFromNode(n, 'video'); ok = !!slot; }
        else if (kind === 'audio' && (n.kind === 'audio_ref' || n.kind === 'gen_audio')) { slot = slotItemFromNode(n, 'audio'); ok = !!slot; }
        if (ok && slot) items.push({ label: nodeDisplayTitle(n), sub: n.kind.replace(/_/g, ' '), url: slot.thumb || (kind === 'image' ? slot.url : ''), vidUrl: kind === 'video' ? slot.url : '', slot });
      }
    } else if (local.tab === 'shot' && kind === 'image') {
      const takes = Array.from(CV.takes ? CV.takes.values() : []).filter(t => t && t.kind === 'frame' && t.status === 'succeeded' && t.asset_path);
      takes.sort((a, b) => (b.created_ns || 0) - (a.created_ns || 0));
      for (const t of takes.slice(0, 80)) {
        const u = mediaUrl(t.thumb_path || t.asset_path);
        items.push({ label: t.label || 'Shot frame', sub: 'Shot frame take', url: u, slot: makeSlotItem({ path: t.asset_path, label: t.label || 'Shot frame', kind: 'image', url: u, thumb: u, takeId: t.id }) });
      }
    } else if (local.tab === 'assets') {
      const all = await fetchProjectAssets(true);
      for (const a of all) {
        if (!a || !a.asset_path) continue;
        const isV = a.kind === 'video' || /\.(mp4|mov|webm|mkv)$/i.test(a.asset_path);
        const isA = a.kind === 'audio' || /\.(wav|mp3|m4a|ogg|aac|flac)$/i.test(a.asset_path);
        if (kind === 'video' && !isV) continue;
        if (kind === 'audio' && !isA) continue;
        if (kind === 'image' && (isV || isA)) continue;
        const u = a.thumb_path ? mediaUrl(a.thumb_path) : (kind === 'image' ? mediaUrl(a.asset_path) : '');
        items.push({ label: a.name || a.asset_path.split('/').pop(), sub: `${(a.duration_ms || 0) > 0 ? (a.duration_ms / 1000).toFixed(1) + 's · ' : ''}asset library`, url: u, vidUrl: kind === 'video' ? mediaUrl(a.asset_path) : '', slot: makeSlotItem({ path: a.asset_path, label: a.name || 'Asset', kind, thumb: u, url: kind === 'image' ? mediaUrl(a.asset_path) : u }) });
      }
    } else if (local.tab === 'dialogue') {
      const scid = st.sceneId || S.activeSceneId || '';
      if (scid) {
        try {
          const res = await api(`/api/v1/scenes/${encodeURIComponent(scid)}`);
          const lines = (res && (res.lines || (res.bundle && res.bundle.lines))) || [];
          for (const l of lines) {
            if (!l || !l.audio_path) continue;
            items.push({ label: `${l.speaker || 'Line'} · ${String(l.text || '').slice(0, 28)}`, sub: `${l.audio_duration_ms ? (l.audio_duration_ms / 1000).toFixed(1) + 's · ' : ''}dialogue audio`, url: '', slot: makeSlotItem({ path: l.audio_path, label: l.speaker || 'Dialogue', kind: 'audio' }) });
          }
        } catch {}
      }
    }
    local.items = items;
    local.loading = false;
    draw();
  };

  const draw = () => {
    const tabsHtml = tabs.map(([k, l]) => `<button type="button" class="vp-picker-tab ${local.tab === k ? 'active' : ''}" data-tab="${k}">${l}</button>`).join('');
    if (local.tab === 'upload') {
      const accept = kind === 'video' ? 'video/mp4,video/quicktime,video/webm' : (kind === 'audio' ? 'audio/*' : 'image/*');
      ov.body.innerHTML = `<div class="vp-picker-tabs">${tabsHtml}</div>
        <div class="pc-card" style="text-align:center;padding:34px 20px">
          <div style="color:#475467;margin-bottom:10px">Upload ${kindTitle} from this computer</div>
          <input type="file" accept="${accept}" data-file-inp style="display:none" />
          <button type="button" class="pc-btn primary" data-up-btn>${icon('folder', 14)} Choose file…</button>
          <div class="pc-hint" style="margin-top:10px">${kind === 'audio' ? 'H3 audio refs are trimmed to ≤15s automatically.' : kind === 'video' ? 'H3 video refs work best at 2–15s (trimmed to 15s on pod).' : 'Attached directly to this Omni Reference slot.'}</div>
          <div data-up-status class="vp-muted" style="margin-top:8px"></div>
        </div>`;
      return;
    }
    const cards = local.loading
      ? '<div class="vp-muted" style="padding:24px">Loading…</div>'
      : (local.items.length ? `<div class="vp-picker-grid">${local.items.map((it, i) => `
          <button type="button" class="vp-picker-card" data-idx="${i}">
            <div class="vp-picker-thumb">${it.url ? `<img src="${esc(it.url)}" loading="lazy" alt="" />` : `<span style="color:#64748b">${icon(kind === 'audio' ? 'audio' : 'play', 24)}</span>`}</div>
            <div class="vp-picker-name">${esc(it.label)}</div><div class="vp-picker-sub">${esc(it.sub || '')}</div>
          </button>`).join('')}</div>` : '<div class="vp-muted" style="padding:24px">Nothing found in this tab yet — use Upload or another tab.</div>');
    ov.body.innerHTML = `<div class="vp-picker-tabs">${tabsHtml}</div>${cards}`;
  };

  ov.body.onclick = e => {
    const tb = e.target.closest('[data-tab]');
    if (tb) { local.tab = tb.dataset.tab; if (local.tab !== 'upload') loadItems(); else draw(); return; }
    const upBtn = e.target.closest('[data-up-btn]');
    if (upBtn) { const inp = ov.body.querySelector('[data-file-inp]'); if (inp) inp.click(); return; }
    const card = e.target.closest('[data-idx]');
    if (card && local.items[Number(card.dataset.idx)]) addPickedSlot(local.items[Number(card.dataset.idx)].slot);
  };
  ov.body.onchange = async e => {
    const inp = e.target;
    if (!inp || !inp.matches('[data-file-inp]') || !inp.files || !inp.files.length) return;
    const stEl = ov.body.querySelector('[data-up-status]');
    if (stEl) stEl.textContent = 'Uploading…';
    try {
      const asset = await uploadAssetFile(inp.files[0], kind);
      const u = asset.thumb_path ? mediaUrl(asset.thumb_path) : (kind === 'image' ? mediaUrl(asset.asset_path) : '');
      const slot = makeSlotItem({ path: asset.asset_path, label: asset.name || inp.files[0].name, kind, thumb: u, url: u });
      addPickedSlot(slot);
    } catch (err) {
      if (stEl) stEl.textContent = err.message || 'Upload failed';
      toast(err.message || 'Upload failed', true);
    }
  };

  loadItems().catch(() => {});
}

function openSectionsPicker(inst) {
  const st = inst.st;
  const allSecs = Array.from(CV.nodes.values()).filter(n => n && n.kind === 'section');
  const sameCv = st.canvasId ? allSecs.filter(s => s.canvas_id === st.canvasId) : [];
  const secs = (sameCv.length ? sameCv : allSecs).sort((a, b) => (a.y - b.y) || (a.x - b.x));
  const m = effectiveModel(st);
  const cap = maxImgRefsFor(m) || 9;

  const membersOf = sec => {
    const out = [], seen = new Set();
    for (const n of CV.nodes.values()) {
      if (!n || n.kind === 'section') continue;
      const isChild = n.parent_id === sec.id;
      const inBounds = !isChild && n.x >= sec.x && n.x < sec.x + (sec.w || 0) && n.y >= sec.y && n.y < sec.y + (sec.h || 0);
      if ((isChild || inBounds) && (n.kind === 'image_ref' || n.kind === 'gen_frame' || n.kind === 'gen_image')) {
        const it = slotItemFromNode(n, 'image');
        if (it && !seen.has(it.key)) { seen.add(it.key); out.push(it); }
      }
    }
    return out;
  };

  const ov = openOverlay({ title: 'Add image references from Section', subtitle: 'Image nodes inside the section are attached as Omni image refs (respecting cap)', zIndex: 1250, width: 'min(640px, 94vw)', maxWidth: '640px' });
  const rows = secs.map(sec => {
    const mem = membersOf(sec);
    const newOnes = mem.filter(it => !st.imageRefs.some(r => r.key === it.key));
    const canAdd = Math.max(0, Math.min(cap - st.imageRefs.length, newOnes.length));
    return `<button type="button" class="pc-card" data-sec-id="${esc(sec.id)}" style="width:100%;text-align:left;display:flex;justify-content:space-between;align-items:center;gap:10px;padding:11px 13px;margin-bottom:8px;${canAdd ? 'cursor:pointer' : 'opacity:.55;cursor:not-allowed'}" ${canAdd ? '' : 'disabled'}>
      <span><b style="font-size:12.5px;color:#1f2937">${esc(sec.title || 'Section')}</b><br><span class="vp-muted">${mem.length} image node(s) · ${newOnes.length} not yet attached</span></span>
      <span class="vp-tag teal">Add ${canAdd}</span>
    </button>`;
  }).join('');
  ov.body.innerHTML = rows || '<div class="vp-muted" style="padding:20px">No sections on this canvas yet — create a Section and place image nodes inside it first.</div>';
  ov.body.onclick = e => {
    const b = e.target.closest('[data-sec-id]');
    if (!b) return;
    const sec = secs.find(s => s.id === b.dataset.secId);
    if (!sec) return;
    const mem = membersOf(sec);
    const addedKeys = [];
    for (const it of mem) {
      if (st.imageRefs.length >= cap) break;
      if (st.imageRefs.some(r => r.key === it.key)) continue;
      st.imageRefs.push(it);
      addedKeys.push(it.key);
    }
    if (addedKeys.length) st.sections.push({ sectionId: sec.id, title: sec.title || 'Section', addedKeys });
    ov.close('added');
    renderPanel(inst, { restoreFocus: false });
    schedulePatch(inst);
    toast(`Added ${addedKeys.length} image ref(s) from section`);
  };
}

// ---------------- Debounced PATCH of staged generation ----------------

function buildPatchBody(inst) {
  const st = inst.st;
  const m = effectiveModel(st);
  if (!m || m.id === 'auto') return null;
  const quality = st.resolution === 'finish' ? 'high' : (st.quality || 'medium');
  const [w, h] = m.id === 'studio_animatic' ? [1280, 536] : videoDimsFor(m.id, st.aspectRatio, st.resolution, quality);
  const isFrame = st.mode === 'frame';
  const promptText = st.prompt || '';
  const body = {
    prompt: promptText,
    motion_prompt: promptText,
    model: m.id,
    provider: m.provider,
    width: w, height: h,
    aspect_ratio: st.aspectRatio,
    resolution: st.resolution,
    format: 'mp4',
    negative_prompt: m.supports_negative ? (st.negativePrompt || '') : '',
    source_take_id: isFrame ? ((st.startFrame && st.startFrame.takeId) || st.sourceTakeId || '') : '',
    duration_s: Math.round(Number(st.durationS) || 5),
    end_take_id: (isFrame && m.supports_end_frame && st.endFrame) ? (st.endFrame.takeId || '') : '',
    end_frame_node_id: (isFrame && m.supports_end_frame && st.endFrame) ? (st.endFrame.nodeId || '') : '',
    end_ref_path: (isFrame && m.supports_end_frame && st.endFrame) ? (st.endFrame.path || '') : '',
    start_ref_path: (isFrame && st.startFrame) ? (st.startFrame.path || '') : '',
    generate_audio: m.video_audio_mode === 'always' || audioModeFor(m) === 'always' ? true : (audioModeFor(m) === 'none' ? false : !!st.generateAudio),
    video_action: isFrame ? (st.videoAction && st.videoAction !== 'omni' ? st.videoAction : 'frame_to_video') : (st.videoAction || 'omni'),
    param_overrides_json: JSON.stringify(st.paramOverrides || {}),
    steps: m.id.startsWith('podwf_') ? 0 : (Number(st.steps) || 0),
    loras: m.provider === 'runpod_pod' && !m.id.startsWith('podwf_') ? (st.loras || []).map(l => ({ lora_id: l.lora_id, strength: Number(l.strength) })).filter(l => l.lora_id) : [],
    refs: buildStageRefs(st, m),
    seed: m.supports_seed === false ? -1 : (Number(st.seed) >= 0 ? Number(st.seed) : -1),
    ref_target_length: Number(st.refTargetLength) || 0,
  };
  if (st.perfPreset) {
    body.perf_preset = st.perfPreset;
    body.voice_mode = st.voiceMode || '';
    body.original_audio_path = st.originalAudioPath || '';
  } else {
    if (st.voiceMode) body.voice_mode = st.voiceMode;
    if (st.originalAudioPath) body.original_audio_path = st.originalAudioPath;
  }
  return body;
}

function schedulePatch(inst, delay = 700) {
  if (!inst || inst.destroyed || !inst.st.genId) return;
  if (inst.patchTimer) clearTimeout(inst.patchTimer);
  inst.patchTimer = setTimeout(() => { inst.patchTimer = null; patchNow(inst); }, delay);
}

async function patchNow(inst) {
  if (inst.destroyed || !inst.st.genId || inst.st.running) return true;
  const m = effectiveModel(inst.st);
  if (!m || !m.available) return true;
  const body = buildPatchBody(inst);
  if (!body) return true;
  try {
    const g = await api(`/api/v1/generations/${encodeURIComponent(inst.st.genId)}`, 'PATCH', body);
    inst.savedTick = true;
    inst.lastPatchError = '';
    if (g && !inst.destroyed) {
      const topLbl = inst.rootEl && inst.rootEl.querySelector('.vp-float-top > .vp-muted');
      if (topLbl) topLbl.textContent = `${inst.st.mode === 'omni' ? 'Omni Reference video' : 'Image to Video settings'} · Saved`;
    }
    if (g && CV.gensById) CV.gensById.set(g.id, g);
    return true;
  } catch (err) {
    inst.lastPatchError = (err && err.message) || 'Save failed';
    return false;
  }
}

// ---------------- Run, placeholder creation & staging ----------------

async function refreshCanvasNow() {
  try { if (window.__appActions && window.__appActions.triggerPoll) window.__appActions.triggerPoll(); } catch {}
  try { window.dispatchEvent(new CustomEvent('flick:refresh-canvas')); } catch {}
  try { if (CV.hooks.loadCanvasData) await CV.hooks.loadCanvasData({ quiet: true }); } catch {}
  try { if (CV.hooks.syncAll) CV.hooks.syncAll(); } catch {}
}

function scheduleSettleGens(genIds) {
  const ids = new Set((genIds || []).filter(Boolean));
  if (!ids.size) return;
  let ticks = 0, quiet = 0;
  const t = setInterval(async () => {
    ticks++;
    try { if (CV.hooks.loadCanvasData) await CV.hooks.loadCanvasData({ quiet: true }); if (CV.hooks.syncAll) CV.hooks.syncAll(); } catch {}
    let active = false;
    for (const id of ids) {
      const g = (CV.gensById && CV.gensById.get(id)) || (S.gens || []).find(x => x.id === id);
      if (!g || ['queued', 'running', 'submitted'].includes(g.status)) active = true;
    }
    quiet = active ? 0 : quiet + 1;
    if ((quiet >= 2 && ticks >= 3) || ticks >= 30) {
      clearInterval(t);
      schedulePodMonitorStop();
    }
  }, 2500);
  setTimeout(() => {
    if (CV.hooks.loadCanvasData) CV.hooks.loadCanvasData({ quiet: true }).then(() => { if (CV.hooks.syncAll) CV.hooks.syncAll(); }).catch(() => {});
  }, 600);
}

function audioBoolForModel(st, m) {
  const am = audioModeFor(m);
  if (am === 'always') return true;
  if (am === 'none') return false;
  return !!st.generateAudio;
}

function videoActionForState(st, m) {
  if (st.mode === 'omni' || m.id === 'h3-pod-ref-video') {
    const va = st.videoAction || 'omni';
    return va === 'frame_to_video' || va === 'text_to_video' ? 'omni' : va;
  }
  const va = st.videoAction || '';
  if (va && va !== 'omni' && va !== 'motion_ref' && va !== 'edit' && va !== 'dialogue') return va;
  return (st.startFrame || (st.mode === 'frame' && st.sourceNodeId)) ? 'frame_to_video' : 'text_to_video';
}

function buildStageItemFromState(inst, m, countOverride) {
  const st = inst.st;
  const rs = computeRunState(st, st.prompt);
  const quality = st.resolution === 'finish' ? 'high' : (st.quality || 'medium');
  const [w, h] = m.id === 'studio_animatic' ? [1280, 536] : videoDimsFor(m.id, st.aspectRatio, st.resolution, quality);
  const isFrame = st.mode === 'frame';
  const endOk = isFrame && !!m.supports_end_frame;
  const pText = st.prompt || '';
  const stateShotId = st.shotUnlinked ? '' : (st.shotId || '');
  return {
    kind: 'video',
    shot_id: stateShotId,
    scene_id: st.sceneId || S.activeSceneId || '',
    prompt: pText,
    motion_prompt: pText,
    model: m.id,
    provider: m.provider,
    place_node: true,
    width: w, height: h,
    source_take_id: isFrame ? ((st.startFrame && st.startFrame.takeId) || st.sourceTakeId || '') : '',
    source_node_id: isFrame ? ((st.startFrame && st.startFrame.nodeId) || st.sourceNodeId || '') : (st.sourceNodeId || ''),
    place_anchor_id: st.placeholderNodeId || st.sourceNodeId || '',
    seed: m.supports_seed === false ? -1 : (Number(st.seed) >= 0 ? Number(st.seed) : -1),
    aspect_ratio: st.aspectRatio,
    resolution: st.resolution,
    format: 'mp4',
    count: countOverride !== undefined ? countOverride : (st.count || 1),
    refs: buildStageRefs(st, m),
    edit_mode: '',
    negative_prompt: m.supports_negative ? (st.negativePrompt || '') : '',
    quality,
    complexity: 'medium',
    background: 'auto',
    loras: m.provider === 'runpod_pod' && !m.id.startsWith('podwf_') ? (st.loras || []).map(l => ({ lora_id: l.lora_id, strength: Number(l.strength) })).filter(l => l.lora_id) : [],
    duration_s: Math.round(Number(st.durationS) || 5),
    end_take_id: endOk && st.endFrame ? (st.endFrame.takeId || '') : '',
    end_frame_node_id: endOk && st.endFrame ? (st.endFrame.nodeId || '') : '',
    end_ref_path: endOk && st.endFrame ? (st.endFrame.path || '') : '',
    start_ref_path: isFrame && st.startFrame ? (st.startFrame.path || '') : '',
    generate_audio: audioBoolForModel(st, m),
    video_action: videoActionForState(st, m),
    param_overrides_json: JSON.stringify(st.paramOverrides || {}),
    steps: m.id.startsWith('podwf_') ? 0 : (Number(st.steps) || 0),
    variant_role: '',
    mention_map_json: JSON.stringify(buildMentionMap(st, inst ? inst.editorEl : null)),
    ref_image_size: st.refImageSize || 'match',
    ref_target_length: Number(st.refTargetLength) || 0,
    voice_mode: st.voiceMode || '',
    original_audio_path: st.originalAudioPath || '',
    perf_preset: st.perfPreset || '',
  };
}

function buildRunPanelBody(inst, m) {
  const st = inst.st;
  const item = buildStageItemFromState(inst, m, st.count || 1);
  const seedVal = m.supports_seed === false ? null : (Number(st.seed) >= 0 ? Number(st.seed) : null);
  return {
    prompt: item.prompt,
    motion_prompt: item.prompt,
    model: m.id,
    provider: m.provider,
    width: item.width,
    height: item.height,
    aspect_ratio: item.aspect_ratio,
    resolution: item.resolution,
    format: 'mp4',
    count: item.count,
    negative_prompt: item.negative_prompt,
    seed: seedVal,
    refs: item.refs,
    quality: item.quality,
    loras: item.loras,
    duration_s: item.duration_s,
    end_take_id: item.end_take_id,
    end_frame_node_id: item.end_frame_node_id,
    end_ref_path: item.end_ref_path,
    start_take_id: st.mode === 'frame' && st.startFrame ? (st.startFrame.takeId || '') : '',
    source_take_id: item.source_take_id,
    start_ref_path: item.start_ref_path,
    source_node_id: item.source_node_id,
    generate_audio: item.generate_audio,
    video_action: item.video_action,
    steps: item.steps,
    mention_map_json: item.mention_map_json,
    param_overrides_json: item.param_overrides_json || '',
    ref_image_size: item.ref_image_size || st.refImageSize || 'match',
    shot_id: item.shot_id || '',
    ref_target_length: item.ref_target_length,
    voice_mode: item.voice_mode,
    original_audio_path: item.original_audio_path,
    perf_preset: item.perf_preset,
  };
}

function placeholderBodyFromState(st, m, pos, editorEl) {
  const quality = st.resolution === 'finish' ? 'high' : (st.quality || 'medium');
  const [w, h] = m.id === 'studio_animatic' ? [1280, 536] : videoDimsFor(m.id, st.aspectRatio, st.resolution, quality);
  const isFrame = st.mode === 'frame';
  const endOk = isFrame && !!m.supports_end_frame;
  const pText = st.prompt || '';
  const itemStub = { st, editorEl };
  const body = {
    kind: 'video',
    project_id: S.projectId || '',
    scene_id: st.sceneId || (S.designBoardCtx ? ('board:' + S.designBoardCtx.boardId) : S.activeSceneId) || '',
    canvas_id: st.canvasId || (S.designBoardCtx ? S.designBoardCtx.canvasId : '') || '',
    shot_id: st.shotUnlinked ? '' : (st.shotId || ''),
    model: m.id,
    provider: m.provider,
    title: st.mode === 'omni' || m.id === 'h3-pod-ref-video' ? 'Omni Reference' : 'Image to Video',
    prompt: pText,
    motion_prompt: pText,
    aspect_ratio: st.aspectRatio,
    resolution: st.resolution,
    width: w, height: h,
    quality,
    format: 'mp4',
    duration_s: Math.round(Number(st.durationS) || 5),
    start_take_id: isFrame && st.startFrame ? (st.startFrame.takeId || '') : '',
    source_take_id: isFrame ? ((st.startFrame && st.startFrame.takeId) || st.sourceTakeId || '') : '',
    source_node_id: isFrame ? ((st.startFrame && st.startFrame.nodeId) || st.sourceNodeId || '') : (st.sourceNodeId || ''),
    start_ref_path: isFrame && st.startFrame ? (st.startFrame.path || '') : '',
    end_take_id: endOk && st.endFrame ? (st.endFrame.takeId || '') : '',
    end_frame_node_id: endOk && st.endFrame ? (st.endFrame.nodeId || '') : '',
    end_ref_path: endOk && st.endFrame ? (st.endFrame.path || '') : '',
    generate_audio: audioBoolForModel(st, m),
    video_action: videoActionForState(st, m),
    steps: Number(st.steps) || 0,
    mention_map_json: JSON.stringify(buildMentionMap(st, editorEl)),
    refs: buildStageRefs(st, m),
    loras: m.provider === 'runpod_pod' && !m.id.startsWith('podwf_') ? (st.loras || []).map(l => ({ lora_id: l.lora_id, strength: Number(l.strength) })).filter(l => l.lora_id) : [],
    param_overrides_json: JSON.stringify(st.paramOverrides || {}),
    ref_image_size: st.refImageSize || 'match',
    seed: m.supports_seed === false ? -1 : (Number(st.seed) >= 0 ? Number(st.seed) : -1),
    ref_target_length: Number(st.refTargetLength) || 0,
    voice_mode: st.voiceMode || '',
    original_audio_path: st.originalAudioPath || '',
    perf_preset: st.perfPreset || '',
  };
  void itemStub;
  if (pos && Number.isFinite(pos.x) && Number.isFinite(pos.y)) {
    const loc = toLocalNodeXY(body.canvas_id, pos.x, pos.y);
    body.x = Math.round(loc.x); body.y = Math.round(loc.y);
  }
  return body;
}

async function ensureVideoTermsForModel(m) {
  if (!m || m.provider !== 'runpod_pod') return true;
  const termsTarget = (m.id === 'h3-pod-video-fast' || m.id === 'h3-pod-ref-video') ? 'h3-pod-video' : m.id;
  return !!(await ensurePodTermsForModel(termsTarget));
}

function handleApprovalOrBatchResult(res) {
  if (res && res.approval_id) {
    import('./cv_util.js').then(m => { if (m.handleStageResult) m.handleStageResult(res); }).catch(() => toast('Staged for approval — open Approvals to review'));
  }
}

async function runPanelInstance(inst) {
  if (!inst || inst.destroyed || inst.st.running) return;
  const st = inst.st;
  if (inst.editorEl) st.prompt = serializeEditorDom(inst.editorEl);
  const rs = computeRunState(st, st.prompt);
  if (rs.disabled) {
    toast(rs.reason || 'Generation unavailable with current settings', true, 4800);
    refreshLiveStrips(inst);
    return;
  }
  const m = rs.m;
  if (m.id.startsWith('podwf_')) {
    const pv = validateVideoParamOverrides(wfSpecsForModel(m, null), st.paramOverrides);
    if (!pv.ok) { toast(pv.error || 'Check workflow parameter values', true, 4800); return; }
  }
  if (!(await ensureVideoTermsForModel(m))) return;

  const runBody = buildRunPanelBody(inst, m);
  const pvRun = validateVideoParamOverrides(wfSpecsForModel(m, null), st.paramOverrides);
  if (pvRun.ok) runBody.param_overrides_json = Object.keys(st.paramOverrides || {}).length ? JSON.stringify(pvRun.value) : '';

  st.running = true;
  st.runError = '';
  refreshLiveStrips(inst);
  let res = null;
  const createdPlaceholderInRun = false;

  try {
    if (st.genId) {
      if (inst.patchTimer) { clearTimeout(inst.patchTimer); inst.patchTimer = null; }
      st.running = false;
      const savedOk = await patchNow(inst);
      st.running = true;
      if (!savedOk) {
        toast(`Could not save video settings before Run: ${inst.lastPatchError || 'PATCH failed'}`, true, 5600);
        return;
      }
      res = await api(`/api/v1/generations/${encodeURIComponent(st.genId)}/run-panel`, 'POST', runBody);
    } else {
      // Modal / embedded form without placeholder: create placeholder beside source then run-panel.
      const srcNode = st.sourceNodeId ? CV.nodes.get(st.sourceNodeId) : null;
      const pos = srcNode ? freeSpotNearNode(srcNode, 420, 300) : (inst.ctx.modalWorld ? { x: Math.round(inst.ctx.modalWorld.x - 210), y: Math.round(inst.ctx.modalWorld.y - 150) } : null);
      let phBody = placeholderBodyFromState(st, m, pos, inst.editorEl);
      let ph;
      try {
        ph = await api('/api/v1/generations/placeholder', 'POST', phBody);
      } catch (err) {
        const loc = modelInfo('studio_animatic');
        if (loc && m.id !== 'studio_animatic' && m.provider !== 'runpod_pod' && /unavailable|model_/i.test(err && (err.code || '') + ' ' + (err.message || ''))) {
          phBody = Object.assign({}, phBody, { model: 'studio_animatic', provider: 'local', resolution: 'preview' });
          ph = await api('/api/v1/generations/placeholder', 'POST', phBody);
        } else throw err;
      }
      const newGid = ph.gen_id || (ph.gen && ph.gen.id) || '';
      const newNid = ph.node_id || '';
      st.placeholderNodeId = newNid || st.placeholderNodeId;
      createdPlaceholderInRun = !!newGid;
      res = await api(`/api/v1/generations/${encodeURIComponent(newGid)}/run-panel`, 'POST', runBody);
    }

    if (res && res.model_switch_notice) toast(res.model_switch_notice, false, 5600);
    if (res && res.approval_id) {
      handleApprovalOrBatchResult(res);
    } else if (m.provider === 'local') {
      toast('Rendering locally on this machine…', false, 3600);
    } else if (m.provider === 'runpod_pod') {
      toast('Queued on RunPod GPU pod — auto-starts pod and stops when idle (hourly GPU billing)…', false, 4800);
      ensurePodMonitor(true);
    } else {
      toast('Running video generation on RunPod…', false, 3600);
    }
    void createdPlaceholderInRun;
    await refreshCanvasNow();
    scheduleSettleGens(res && res.gen_ids);
    closeInst(inst);
  } catch (err) {
    st.runError = (err && err.message) ? err.message : 'Video generation failed';
    toast(st.runError, true, 6800);
  } finally {
    st.running = false;
    if (!inst.destroyed) refreshLiveStrips(inst);
  }
}

async function discardStagedPlaceholder(inst) {
  const st = inst.st;
  const gid = st.genId, nid = st.placeholderNodeId || inst.anchorNodeId;
  const g = gid ? ((CV.gensById && CV.gensById.get(gid)) || (S.gens || []).find(x => x.id === gid)) : null;
  if (g && g.status === 'staged') {
    api(`/api/v1/generations/${encodeURIComponent(gid)}/cancel`, 'POST', {}).catch(() => null);
  }
  const n = nid ? CV.nodes.get(nid) : null;
  if (n && !n.locked) {
    await runBatch(n.canvas_id, [{ op: 'delete', id: n.id, node_ids: [n.id] }]).catch(() => null);
  }
  st.genId = '';
  st.placeholderNodeId = '';
  toast('Discarded staged video placeholder');
  await refreshCanvasNow();
  closeInst(inst);
}

// ---------------- A/B/C variant preview & Compare ----------------

function findGenById(gid) {
  if (!gid) return null;
  if (CV.gensById && CV.gensById.get(gid)) return CV.gensById.get(gid);
  return (CV.gensList || []).find(g => g.id === gid) || (S.gens || []).find(g => g.id === gid) || null;
}

let abcCache = { ref: null, groups: [] };

function allAbcGroups() {
  if (abcCache.ref === CV.gensList) return abcCache.groups;
  const gens = (CV.gensList || []).filter(g => {
    if (!g || (g.kind && g.kind !== 'video')) return false;
    const p = safeGenParams(g);
    const vr = String(p.variant_role || '');
    return vr.startsWith('Take ');
  });
  gens.sort((a, b) => (b.created_ns || 0) - (a.created_ns || 0));
  const groups = [];
  for (const g of gens) {
    const gp = safeGenParams(g);
    const vr = String(gp.variant_role || 'Variant');
    let grp = groups.find(gr => gr.model === g.model && Math.abs((gr.created || 0) - (g.created_ns || 0)) < 30e9);
    if (!grp) {
      grp = { model: g.model, created: g.created_ns || 0, byRole: new Map() };
      groups.push(grp);
    }
    if (!grp.byRole.has(vr)) grp.byRole.set(vr, { g, role: vr });
  }
  const out = [];
  for (const gr of groups) {
    const arr = Array.from(gr.byRole.values()).map(({ g, role }) => {
      const t = g.take_id && CV.takes ? CV.takes.get(g.take_id) : null;
      const n = g.node_id && CV.nodes ? CV.nodes.get(g.node_id) : null;
      const url = (t && t.asset_path && t.status !== 'failed') ? mediaUrl(t.asset_path) : (n ? resolveVideoSrc(n) : '');
      return { g, role, t, n, url };
    });
    arr.sort((a, b) => String(a.role).localeCompare(String(b.role)));
    if (arr.length >= 2) out.push(arr);
  }
  abcCache = { ref: CV.gensList, groups: out };
  return out;
}

export function findAbcVariantGroup(anchorNode) {
  const groups = allAbcGroups();
  if (!groups.length) return [];
  if (anchorNode) {
    const t = takeForNode(anchorNode);
    const g = genForNode(anchorNode);
    for (const arr of groups) {
      if (arr.some(it => (g && it.g.id === g.id) || (t && it.g.take_id === t.id) || (it.n && it.n.id === anchorNode.id))) return arr;
    }
  }
  return groups[0];
}

export function openCompareForVariants(anchorNode) {
  const arr = findAbcVariantGroup(anchorNode).filter(it => it.url);
  if (arr.length < 2) {
    toast('Fewer than 2 A/B/C variant videos are rendered — press Compare again once they finish', false, 4200);
    return;
  }
  const items = arr.slice(0, 4).map(it => ({
    url: it.url,
    label: it.role || (it.t && it.t.label) || 'Variant',
    poster: (it.t && it.t.thumb_path) ? mediaUrl(it.t.thumb_path) : '',
    nodeId: it.n ? it.n.id : (it.g.node_id || ''),
    takeId: it.t ? it.t.id : (it.g.take_id || ''),
  }));
  import('./video_actions.js').then(m => {
    if (typeof m.openCompareVideosModal === 'function') m.openCompareVideosModal(items, { title: 'A/B/C variant comparison' });
    else toast('Video comparison viewer is unavailable', true);
  }).catch(err => toast(err.message || 'Could not open video comparison', true));
}

async function openAbcModal(inst) {
  const st = inst.st;
  const rs = computeRunState(st, st.prompt);
  const m = rs.m;
  if (!m) { toast('Pick a video model first', true); return; }
  const subj0 = (st.prompt || '').trim() || 'the subject moves naturally';
  const camRaw = (st.craft.cameraText || st.craft.camera || 'slow push in toward the subject').trim();
  const cam0 = camRaw.charAt(0).toLowerCase() + camRaw.slice(1).replace(/\.$/, '');
  const defaults = [
    `${subj0}, static camera, locked framing. The background and lighting stay unchanged.`,
    `The subject holds still in the same pose. ${cam0}. Nothing else changes in the room or lighting.`,
    `${subj0}. ${cam0}. The lighting and scene stay consistent.`,
  ];
  const costTxt = m.provider === 'local' ? 'Free · local' : (rs.unitMicros > 0 ? `3 × ${formatMoneyMicros(rs.unitMicros)} = ${formatMoneyMicros(rs.unitMicros * 3)}` : 'Quote unavailable');
  const ov = openOverlay({
    title: 'A / B / C — three controlled takes',
    subtitle: 'Preview all three prompts and edit any card before running',
    zIndex: 1240,
    width: 'min(980px, 96vw)',
    maxWidth: '980px',
  });
  const roles = ['Take A · Subject', 'Take B · Camera', 'Take C · Both'];
  ov.body.innerHTML = `
    <div class="vp-muted" style="margin-bottom:10px">Tests subject motion (locked camera), camera move (subject still), and both together. Estimated total: <b style="color:#1f2937">${esc(costTxt)}</b>${m.pricing_mode === 'hourly_pod' ? ` · hourly pod GPU ${esc(formatHrRate(m))}` : ''}</div>
    <div class="vp-abc-grid">
      ${roles.map((r, i) => `<div class="vp-abc-card"><span class="vp-abc-badge">${esc(r)}</span><textarea class="vp-abc-ta" data-abc-ta="${i}">${esc(defaults[i])}</textarea></div>`).join('')}
    </div>
    <div class="vp-info-line" style="margin-top:10px">New generations vary even with same settings. Unedited defaults call the A/B/C variant endpoint; if you edit individual prompts, the 3 edited prompts are staged verbatim with Take A/B/C labels.</div>
    <div data-abc-err></div>
    <div class="pc-row" style="justify-content:flex-end;margin-top:12px;gap:8px">
      <button type="button" class="pc-btn" data-abc-cancel="1">Cancel</button>
      <button type="button" class="pc-btn primary" data-abc-go="1">Generate 3 variants</button>
    </div>`;

  ov.body.querySelector('[data-abc-cancel]').onclick = () => ov.close('cancel');
  ov.body.querySelector('[data-abc-go]').onclick = async () => {
    const goBtn = ov.body.querySelector('[data-abc-go]');
    const errBox = ov.body.querySelector('[data-abc-err]');
    const curRs = computeRunState(st, st.prompt);
    if (curRs.disabled) { if (errBox) errBox.innerHTML = `<div class="vp-err-inline">${esc(curRs.reason || 'Model unavailable')}</div>`; return; }
    if (!(await ensureVideoTermsForModel(m))) return;
    const texts = [0, 1, 2].map(i => { const ta = ov.body.querySelector(`[data-abc-ta="${i}"]`); return ta ? ta.value : defaults[i]; });
    goBtn.disabled = true;
    goBtn.textContent = 'Staging…';
    try {
      let res;
      if (texts.every((t, i) => t === defaults[i])) {
        const baseItem = buildStageItemFromState(inst, m, 1);
        res = await api('/api/v1/video/abc-variants', 'POST', { item: baseItem, subject_text: subj0, camera_text: cam0, project_id: S.projectId || '' });
      } else {
        const base = buildStageItemFromState(inst, m, 1);
        const items = texts.map((t, i) => Object.assign({}, base, {
          count: 1, prompt: t, motion_prompt: t, variant_role: roles[i],
          seed: st.seed >= 0 ? Number(st.seed) + i : -1,
        }));
        res = await api('/api/v1/generations/stage', 'POST', { project_id: S.projectId || '', items, chat_id: '' });
      }
      ov.close('ok');
      closeInst(inst);
      if (res && res.approval_id) handleApprovalOrBatchResult(res);
      else if (res && Number(res.staged) > 0 && !Number(res.enqueued)) toast('3 variants staged for review', false, 4200);
      else toast('Generating 3 A/B/C variants…', false, 4200);
      await refreshCanvasNow();
      scheduleSettleGens(res && res.gen_ids);
      if (m.provider === 'runpod_pod') ensurePodMonitor(true);
    } catch (err) {
      if (errBox) errBox.innerHTML = `<div class="vp-err-inline">${esc(err.message || 'A/B/C staging failed')}</div>`;
      toast(err.message || 'A/B/C variants failed', true, 6000);
      goBtn.disabled = false;
      goBtn.textContent = 'Generate 3 variants';
    }
  };
}

// ---------------- Retry without sound (LTX moderation/audio errors) ----------------

export async function retryVideoGenNoAudio(n) {
  const g = n ? genForNode(n) : null;
  if (!g) { toast('No generation found to retry', true); return false; }
  const m = modelInfo(g.model);
  if (m && !(await ensureVideoTermsForModel(m))) return false;
  try {
    const cloned = await api(`/api/v1/generations/${encodeURIComponent(g.id)}/retry`, 'POST', { reuse_seed: false, dispatch: false });
    const newId = cloned && cloned.id;
    if (!newId) throw new Error('Retry did not return a staged generation');
    await api(`/api/v1/generations/${encodeURIComponent(newId)}`, 'PATCH', { generate_audio: false });
    await api(`/api/v1/generations/${encodeURIComponent(newId)}/run`, 'POST', {});
    toast('Re-running video without audio (generate_audio off)…');
    if (window.__appActions && window.__appActions.triggerPoll) window.__appActions.triggerPoll();
    await refreshCanvasNow();
    if (m && m.provider === 'runpod_pod') ensurePodMonitor(true);
    return true;
  } catch (e) {
    toast(e.message || 'Retry without sound failed', true, 5500);
    return false;
  }
}

// ---------------- Floating panel host & positioning ----------------

export function isVideoPanelOpen() {
  return !!(activeFloatInst && !activeFloatInst.destroyed);
}

export function closeVideoPanel() {
  if (activeFloatInst) destroyInstance(activeFloatInst);
  else {
    const el = document.getElementById('cv-vidpanel');
    if (el) { el.classList.remove('open'); el.style.display = 'none'; el.innerHTML = ''; }
  }
  if (floatRaf) { cancelAnimationFrame(floatRaf); floatRaf = 0; }
}

function floatingPanelElement() {
  const shell = document.getElementById('canvas-shell');
  const parent = shell || document.body;
  let el = document.getElementById('cv-vidpanel');
  if (!el || el.parentElement !== parent) {
    if (!el) el = document.createElement('div');
    el.id = 'cv-vidpanel';
    parent.appendChild(el);
  }
  el.className = 'open';
  el.style.display = '';
  el.dataset.stopDrag = '1';
  return el;
}

function positionFloatingVideoPanel() {
  const inst = activeFloatInst;
  if (!inst || inst.destroyed) return;
  const panel = document.getElementById('cv-vidpanel');
  if (!panel) { closeVideoPanel(); return; }
  if (!inst.ctx.fixedBody && !isCanvasSurfaceTab()) { closeVideoPanel(); return; }
  const shell = document.getElementById('canvas-shell');
  const anchorId = inst.anchorNodeId || inst.st.anchorNodeId || inst.st.placeholderNodeId;
  const n = anchorId ? CV.nodes.get(anchorId) : null;

  if (shell && panel.parentElement === shell && !inst.ctx.fixedBody) {
    const shW = shell.clientWidth || window.innerWidth;
    const shH = shell.clientHeight || window.innerHeight;
    const pw = panel.offsetWidth || 548;
    const ph = panel.offsetHeight || 520;
    const cam = S.canvasCam || { x: 0, y: 0, zoom: 1 };
    const z = cam.zoom || 1;
    let left, top;
    if (n) {
      const sx = (n.x - cam.x) * z, sy = (n.y - cam.y) * z, sw = (n.w || 420) * z, sh = (n.h || 300) * z;
      left = sx;
      if (left + pw > shW - 10) left = sx + sw - pw;
      left = Math.max(8, Math.min(left, shW - pw - 8));
      top = sy + sh + 10;
      if (top + ph > shH - 8) {
        const above = sy - ph - 10;
        top = above >= 8 ? above : Math.max(8, Math.min(top, shH - ph - 8));
      }
    } else {
      left = Math.max(8, shW - pw - 24);
      top = 68;
    }
    panel.style.left = `${Math.round(left)}px`;
    panel.style.top = `${Math.round(top)}px`;
  } else {
    panel.style.position = 'fixed';
    const pw = panel.offsetWidth || 548, ph = panel.offsetHeight || 520;
    panel.style.left = `${Math.max(8, Math.min(window.innerWidth - pw - 24, window.innerWidth - pw - 60))}px`;
    panel.style.top = `${Math.max(60, Math.min(window.innerHeight - ph - 20, 76))}px`;
    panel.style.zIndex = '980';
  }
}

function startFloatLoop() {
  if (floatRaf) cancelAnimationFrame(floatRaf);
  const tick = () => {
    if (!activeFloatInst || activeFloatInst.destroyed) { floatRaf = 0; return; }
    positionFloatingVideoPanel();
    floatRaf = requestAnimationFrame(tick);
  };
  floatRaf = requestAnimationFrame(tick);
}

function mountPanelInto(container, st, ctx = {}) {
  if (st.modelId.startsWith('podwf_')) st.loras = [];
  loadVideoLoraNames();
  container.innerHTML = '';
  const inst = makeInstance(container, st, ctx);
  if (ctx.modal) container.classList.add('vp-modal-host');
  attachInstanceEvents(inst);
  renderPanel(inst);
  return inst;
}

function publicHandle(inst) {
  return {
    get el() { return inst.rootEl; },
    getState: () => Object.assign({}, inst.st, { prompt: inst.editorEl ? serializeEditorDom(inst.editorEl) : inst.st.prompt }),
    run: () => runPanelInstance(inst),
    refresh: () => renderPanel(inst),
    close: () => closeInst(inst),
    _inst: inst,
  };
}

async function closeOtherCanvasPanels() {
  try {
    const m = await import('./cv_imgpanel.js');
    if (m.closeImagePanel) m.closeImagePanel();
  } catch {}
  if (CV.genPanel && CV.genPanel.open) {
    CV.genPanel.open = false;
    if (CV.hooks.syncGenPanel) CV.hooks.syncGenPanel();
  }
}

function freeSpotNearNode(src, w, h) {
  const bw = w || 420, bh = h || 300;
  const x0 = src.x + (src.w || 300) + 60, y0 = src.y;
  const others = [];
  for (const n of CV.nodes.values()) {
    if (!n || n.kind === 'section' || n.id === src.id) continue;
    others.push({ x: n.x, y: n.y, w: n.w || 300, h: n.h || 200 });
  }
  const overlaps = (x, y) => others.some(o => x < o.x + o.w + 18 && x + bw > o.x - 18 && y < o.y + o.h + 18 && y + bh > o.y - 18);
  const tries = [[0, 0], [1, 0], [0, 1], [0, 2], [1, 1], [2, 0], [0, 3], [2, 1], [0, 4], [3, 0]];
  for (const [cx, cy] of tries) {
    const x = x0 + cx * (bw + 60), y = y0 + cy * (bh + 24);
    if (!overlaps(x, y)) return { x: Math.round(x), y: Math.round(y) };
  }
  return { x: Math.round(x0), y: Math.round(y0 + 4 * (bh + 24)) };
}

// ---------------- Public exports ----------------

export function mountVideoPanel(container, opts = {}) {
  if (!container) return null;
  const srcNode = opts.sourceNode || (opts.nodeId ? CV.nodes.get(opts.nodeId) : null);
  let st;
  if (opts.genId && !opts.forceFreshState) {
    const g = findGenById(opts.genId);
    if (g) st = stateFromExistingGen(g, srcNode || (g.node_id ? CV.nodes.get(g.node_id) : null), opts);
  }
  if (!st) st = createPanelState(Object.assign({}, opts, { sourceNode: srcNode, embedded: true }));
  if (opts.genId) st.genId = opts.genId;
  const inst = mountPanelInto(container, st, { modal: !!opts.inModal, fixedBody: !!opts.fixedBody });
  ensurePodMonitor(true);
  return publicHandle(inst);
}

export async function openVideoPanelForNode(nodeId, opts = {}) {
  const n = CV.nodes.get(nodeId) || (S.canvasData && Array.isArray(S.canvasData.nodes) ? S.canvasData.nodes.find(x => x.id === nodeId) : null);
  if (!n) { toast('Node not found on canvas', true); return null; }
  closeVideoPanel();
  await closeOtherCanvasPanels();

  let existingGen = opts.gen && opts.gen.id ? opts.gen : null;
  if (!existingGen && opts.genId) existingGen = findGenById(opts.genId);
  if (!existingGen && !opts.forceNew && n.kind === 'gen_video') {
    const gg = genForNode(n);
    if (gg && gg.status === 'staged') existingGen = gg;
  }

  if (existingGen && existingGen.status === 'staged' && !opts.forceNew) {
    const gNode = (existingGen.node_id && CV.nodes.get(existingGen.node_id)) || n;
    const st = stateFromExistingGen(existingGen, gNode, Object.assign({}, opts, { fallbackSourceNode: n, mode: opts.mode }));
    if (opts.modelId) st.modelId = opts.modelId;
    if (opts.provider) st.provider = opts.provider;
    if (opts.prompt !== undefined) st.prompt = opts.prompt;
    if (opts.videoAction) st.videoAction = opts.videoAction;
    st.placeholderNodeId = st.placeholderNodeId || (existingGen.node_id || n.id);
    st.anchorNodeId = (opts.anchorNodeId || (n.kind === 'gen_video' ? n.id : (existingGen.node_id || n.id)));
    const panel = floatingPanelElement();
    const inst = mountPanelInto(panel, st, { modal: false, requestClose: () => closeVideoPanel() });
    inst.anchorNodeId = st.anchorNodeId;
    activeFloatInst = inst;
    positionFloatingVideoPanel();
    startFloatLoop();
    ensurePodMonitor(true);
    return { close: closeVideoPanel, genId: st.genId, nodeId: st.placeholderNodeId, refresh: () => renderPanel(inst) };
  }

  // Placeholder-first: create staged gen_video placeholder beside source immediately, wired to source.
  const initOpts = Object.assign({}, opts, { sourceNode: n });
  if (opts.startRefPath && !opts.startFrame) {
    initOpts.startFrame = {
      nodeId: '', path: normSlotPath(opts.startRefPath), takeId: opts.startTakeId || opts.sourceTakeId || '',
      label: 'Start Frame', url: mediaUrl(opts.startRefPath), thumb: mediaUrl(opts.startRefPath),
    };
  }
  const st = createPanelState(Object.assign({}, initOpts, { embedded: false }));
  const srcTake = takeForNode(n);
  if (st.mode === 'frame' && !st.startFrame && (n.kind === 'video_ref' || n.kind === 'gen_video')) {
    const vp = rawVideoPathForNode(n) || normSlotPath(resolveVideoSrc(n));
    if (vp) {
      const th = srcTake && srcTake.thumb_path ? mediaUrl(srcTake.thumb_path) : '';
      st.startFrame = { key: vp, nodeId: n.id, path: vp, takeId: srcTake && srcTake.kind === 'video' ? srcTake.id : '', label: nodeDisplayTitle(n), url: th, thumb: th };
    }
  }
  if (opts.startTakeId && st.startFrame) st.startFrame.takeId = opts.startTakeId;
  if (opts.endRef) st.endFrame = opts.endRef;

  let mReq = effectiveModel(st);
  let mPh = (mReq && mReq.available) ? mReq : modelInfo('studio_animatic');
  if (!mPh) mPh = modelInfo('h3-pod-video');
  if (!mPh) { toast('No video model available to create placeholder', true); return null; }

  st.sceneId = st.sceneId || n.scene_id || S.activeSceneId || '';
  st.canvasId = st.canvasId || n.canvas_id || '';
  const pos = opts.world && Number.isFinite(opts.world.x) && Number.isFinite(opts.world.y)
    ? { x: Math.round(opts.world.x + (n.w || 300) * 0.4), y: Math.round(opts.world.y) }
    : freeSpotNearNode(n, 420, 300);

  let ph = null;
  let phBody = placeholderBodyFromState(st, mPh, pos, null);
  phBody.mention_map_json = phBody.mention_map_json || '';
  try {
    ph = await api('/api/v1/generations/placeholder', 'POST', phBody);
  } catch (err) {
    const loc = modelInfo('studio_animatic');
    if (loc && mPh.id !== 'studio_animatic') {
      mPh = loc;
      phBody = placeholderBodyFromState(st, mPh, pos, null);
      try { ph = await api('/api/v1/generations/placeholder', 'POST', phBody); } catch (err2) {
        toast(err2.message || 'Could not create video placeholder', true, 5200);
        return null;
      }
    } else {
      toast(err.message || 'Could not create video placeholder', true, 5200);
      return null;
    }
  }

  st.genId = ph.gen_id || (ph.gen && ph.gen.id) || '';
  st.placeholderNodeId = ph.node_id || '';
  st.anchorNodeId = st.placeholderNodeId || n.id;
  if (st.modelId === 'auto') st.modelId = 'auto';

  await refreshCanvasNow();

  const panel = floatingPanelElement();
  const inst = mountPanelInto(panel, st, { modal: false, requestClose: () => closeVideoPanel() });
  inst.anchorNodeId = st.anchorNodeId;
  activeFloatInst = inst;
  positionFloatingVideoPanel();
  startFloatLoop();
  ensurePodMonitor(true);
  return { close: closeVideoPanel, genId: st.genId, nodeId: st.placeholderNodeId, refresh: () => renderPanel(inst) };
}

export async function openVideoGenSettings(genId, opts = {}) {
  let g = findGenById(genId);
  if (!g && S.projectId) {
    try {
      const list = await api(`/api/v1/projects/${encodeURIComponent(S.projectId)}/generations`);
      const arr = Array.isArray(list) ? list : ((list && list.items) || []);
      g = arr.find(x => x.id === genId) || null;
    } catch {}
  }
  if (!g) { toast('Generation not found on project — it may be older than the recent list', true, 4500); return null; }
  if (g.status !== 'staged') { toast('Only staged generations can be edited before Run — use Retry for finished renders', true, 4200); return null; }

  closeVideoPanel();
  await closeOtherCanvasPanels();

  const n = (g.node_id && CV.nodes.get(g.node_id)) || (opts.nodeId && CV.nodes.get(opts.nodeId)) || null;
  const st = stateFromExistingGen(g, n, opts);
  if (opts.anchorNodeId) st.anchorNodeId = opts.anchorNodeId;
  else st.anchorNodeId = g.node_id || '';

  const panel = floatingPanelElement();
  const inst = mountPanelInto(panel, st, { modal: false, requestClose: () => closeVideoPanel(), fixedBody: !document.getElementById('canvas-shell') });
  inst.anchorNodeId = st.anchorNodeId;
  activeFloatInst = inst;
  positionFloatingVideoPanel();
  startFloatLoop();
  ensurePodMonitor(true);
  return { close: closeVideoPanel, genId: st.genId, run: () => runPanelInstance(inst), refresh: () => renderPanel(inst) };
}

export function openVideoPromptModal(opts = {}) {
  closeVideoPanel();
  const srcNode = opts.sourceNode || (opts.sourceNodeId ? CV.nodes.get(opts.sourceNodeId) : null);
  const ov = openOverlay({
    title: opts.title || 'Generate Video',
    subtitle: 'Frame to Video or Omni Reference · Duration, resolution, sound, start/end frames & references',
    zIndex: opts.zIndex || 1150,
    width: 'min(640px, 96vw)',
    maxWidth: '640px',
    closeOnBackdrop: true,
    onClose: () => { if (inst) destroyInstance(inst); },
  });
  const st = createPanelState(Object.assign({}, opts, { sourceNode: srcNode, embedded: true }));
  if (opts.world) st.canvasId = st.canvasId || (srcNode && srcNode.canvas_id) || (S.canvasData && S.canvasData.canvas && S.canvasData.canvas.id) || '';
  const inst = mountPanelInto(ov.body, st, {
    modal: true,
    requestClose: () => ov.close('done'),
    modalWorld: opts.world || null,
  });
  ensurePodMonitor(true);
  return { close: () => ov.close('programmatic'), el: ov.body, getState: () => inst.st };
}

// Outside-click dismissal for floating panel (registered once)
let floatOutsideBound = false;
function bindFloatOutsideOnce() {
  if (floatOutsideBound || typeof document === 'undefined') return;
  floatOutsideBound = true;
  document.addEventListener('mousedown', e => {
    if (!activeFloatInst || activeFloatInst.destroyed) return;
    const t = e.target;
    if (!t || !t.closest) return;
    if (t.closest('#cv-vidpanel')) return;
    if (t.closest('.pc-backdrop, .vp-popover, .vp-mention-menu, .exm-pop, .lp-overlay, [data-pod-ui]')) return;
    if (t.closest('[data-act="open-video-panel"]')) return;
    closeVideoPanel();
  }, true);
}
bindFloatOutsideOnce();

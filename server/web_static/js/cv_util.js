import { api, esc, icon, toast, mediaUrl, SIZE_OPTS, labelFrom } from './api.js';
import { S } from './state.js';
import { openColorRow, closeColorRows, downloadUrl } from './ui_ext.js';
import { modelCostRangeLabel, estimateModelCostMicros, formatUsdMicros, modelUnavailableHint, formatMoneyMicros, videoDurationLabel, videoUnavailableReason as videoUnavailableReasonImpl } from './cv_image_studio.js';

export function videoUnavailableReason(m) {
  return videoUnavailableReasonImpl(m);
}

export function modelAvailableFor(id) {
  const m = modelInfo(id);
  return m ? !!m.available : false;
}
import { ensureH3ImageTermsAccepted, ensurePodTermsForModel } from './prompt_refine_ui.js';

if (!S.linesMode || (S.linesMode === 'none' && !S.__linesInit)) {
  S.linesMode = 'all';
  S.__linesInit = true;
}

export const VALID_ROLES = [
  'prompt', 'identity', 'start_frame', 'end_frame', 'lineage', 'environment', 'style',
  'composition', 'motion_ref', 'audio_ref', 'edit_target', 'pose', 'costume', 'lighting',
];

export const ROLE_LABELS = {
  prompt: 'Prompt (text note)',
  identity: 'Identity / reference',
  start_frame: 'Start frame',
  end_frame: 'End frame',
  lineage: 'Lineage (from source)',
  environment: 'Environment',
  style: 'Style reference',
  composition: 'Composition',
  motion_ref: 'Motion reference',
  audio_ref: 'Audio reference',
  edit_target: 'Edit target',
  pose: 'Pose',
  costume: 'Costume',
  lighting: 'Lighting',
};

export const WIRE_COLORS = {
  prompt: '#8b5cf6',
  identity: '#3b82f6',
  start_frame: '#10b981',
  end_frame: '#059669',
  lineage: '#a8a29e',
  environment: '#14b8a6',
  style: '#ec4899',
  composition: '#f59e0b',
  motion_ref: '#06b6d4',
  audio_ref: '#f97316',
};

export const PRESET_COLORS = ['#f4d7bf', '#d2ecec', '#eab3c4', '#b6dc6c', '#f0efbd'];

export const CV = {
  bundles: [],          // [{ scene, canvas, data }] per visible scene
  nodes: new Map(),     // id -> NodeRow (merged)
  allNodes: [],
  edges: [],
  edgeMap: new Map(),
  shots: new Map(),     // shot id -> ShotView
  takes: new Map(),     // take id -> TakeRow
  extras: new Map(),    // node_id -> extra
  takeExtras: new Map(),// take_id -> take_extra
  gensList: [],
  gensById: new Map(),
  gensByNode: new Map(),
  gensByTake: new Map(),
  assets: [],           // reference_assets AssetRow[]
  assetsById: new Map(),
  assetsByPath: new Map(),
  assetsLoaded: false,
  folders: [],
  naturalDims: {},      // url -> {w,h}
  imgDims: {},          // src -> {w,h}

  hoverNodeId: '',
  selectedEdgeId: '',
  drag: null,
  spaceDown: false,
  marquee: null,        // {x0,y0,x1,y1} world coords
  wireDraft: null,      // {srcId, x, y} world coords
  highlight: null,      // {nodeId, until}
  flashUntil: 0,
  busyNodes: new Map(), // nodeId -> label
  expandedPrompts: new Set(),
  clipboard: null,
  pickRef: null,        // {targetId, role, mode:'into'|'from', sourceNoteId?}
  genPanel: { open: false, nodeId: '', kind: 'frame', model: '', provider: '', ratio: '', count: 1, costCents: null, etaMs: 0, notePrompt: '', promptDraft: '', pendingRefs: [] },
  lastTidyMode: null,
  domNodes: new Map(),  // nodeId -> HTMLElement (managed by cv_nodes.js)
  videoPool: new Map(), // nodeId -> video entry
  audioPool: new Map(), // key -> audio entry
  noteSaveTimers: new Map(),
  localNoteText: new Map(),  // nodeId -> latest typed body (protects against stale poll overwrites)
  pendingNoteOps: new Map(), // canvasId -> Map(nodeId, body)
  settingsOpen: false,
  camLoadedFor: '',
  shellEl: null,
  lastGensFetch: 0,
  lastAssetsFetch: 0,
  _sceneMergeOffsets: new Map(),
  _nodeRawXY: new Map(),
  _lastFullFetchAt: 0,
  hookReady: false,
  hooks: {},            // loadCanvasData, syncAll, applyCamera, draw, syncInspector, openGenPanel, refreshAssets
};

export function uuid() {
  if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
  return 'op_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 10);
}

export function nodeUid(prefix = 'n') {
  return prefix + '_' + Math.random().toString(36).slice(2, 11);
}

function lsGet(key, def) {
  try {
    const v = localStorage.getItem(key);
    return v === null || v === undefined ? def : v;
  } catch { return def; }
}

export function getPrefs() {
  return {
    theme: 'light',
    minimap: lsGet('cvMinimap', '1') !== '0',
    playHover: lsGet('cvPlayHover', '1') !== '0',
    scrollZoom: lsGet('cvScrollZoom', '0') === '1',
    tidyMode: lsGet('cvTidyMode', 'grid') || 'grid',
    wireStyle: ['spline', 'straight', 'pipeline'].includes(lsGet('cvWireStyle', 'spline')) ? lsGet('cvWireStyle', 'spline') : 'spline',
  };
}

export function setPref(key, val) {
  if (key === 'theme') val = 'light';
  const map = { theme: 'cvTheme', minimap: 'cvMinimap', playHover: 'cvPlayHover', scrollZoom: 'cvScrollZoom', tidyMode: 'cvTidyMode', wireStyle: 'cvWireStyle' };
  const k = map[key] || key;
  const v = typeof val === 'boolean' ? (val ? '1' : '0') : String(val);
  try { localStorage.setItem(k, v); } catch {}
}

export function getRatio() {
  const r = lsGet('cvRatio', '16:9');
  return ASPECT_DIMS[r] ? r : '16:9';
}

export function setRatioPref(r) {
  if (!ASPECT_DIMS[r]) return;
  try { localStorage.setItem('cvRatio', r); } catch {}
}

export function cvFilters() {
  if (!S.cvFilters || typeof S.cvFilters !== 'object') S.cvFilters = {};
  const f = S.cvFilters;
  if (f.actId === undefined) f.actId = '';
  if (!f.sceneMode) f.sceneMode = 'active';
  if (!Array.isArray(f.customSceneIds)) f.customSceneIds = [];
  if (f.shotStatus === undefined) f.shotStatus = '';
  if (f.sizeFilter === undefined) f.sizeFilter = '';
  if (f.query === undefined) f.query = '';
  return f;
}

export function isCanvasSurfaceTab() {
  return S.tab === 'canvas' || ((S.tab === 'design' || S.tab === 'inspirations') && !!S.designBoardCtx);
}

export function allSceneRows() {
  return (S.sceneTiles || []).map(t => t.row || t);
}

export function visibleSceneRows() {
  const f = cvFilters();
  const all = allSceneRows();
  const cur = all.find(s => s.id === S.activeSceneId) || all[0] || null;
  let list = [];
  if (f.sceneMode === 'act') {
    const aid = f.actId || (cur ? cur.act_id : '');
    list = all.filter(s => s.act_id === aid);
  } else if (f.sceneMode === 'all') {
    list = all.slice();
    if (f.actId) list = list.filter(s => s.act_id === f.actId);
  } else if (f.sceneMode === 'custom') {
    const set = new Set(f.customSceneIds || []);
    list = all.filter(s => set.has(s.id) && (!f.actId || s.act_id === f.actId));
    if (!list.length && cur) list = [cur];
  } else {
    if (cur) list = [cur];
  }
  return list.slice().sort((a, b) => (a.scene_num || 0) - (b.scene_num || 0) || (a.ord || 0) - (b.ord || 0));
}

export function extraFor(nid) {
  return CV.extras.get(nid) || { node_id: nid, color: '', collapsed: 0 };
}

export function nodeColor(nid) {
  const ex = CV.extras.get(nid);
  return (ex && ex.color) ? ex.color : '';
}

export function parseHexRgb(hex) {
  let s = String(hex || '').trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{3}$/.test(s)) s = s.split('').map(ch => ch + ch).join('');
  if (!/^[0-9a-fA-F]{6}$/.test(s)) return null;
  return [parseInt(s.slice(0, 2), 16), parseInt(s.slice(2, 4), 16), parseInt(s.slice(4, 6), 16)];
}

export function isDarkHex(hex) {
  const rgb = parseHexRgb(hex);
  if (!rgb) return false;
  const lum = (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255;
  return lum < 0.44;
}

export function tintHex(hex, alpha = 0.55) {
  const rgb = parseHexRgb(hex);
  if (!rgb) return hex || '#f4d7bf';
  const r = Math.round(255 - (255 - rgb[0]) * alpha);
  const g = Math.round(255 - (255 - rgb[1]) * alpha);
  const b = Math.round(255 - (255 - rgb[2]) * alpha);
  return `#${[r, g, b].map(v => v.toString(16).padStart(2, '0')).join('')}`;
}

export function defaultNoteColor(n) {
  if (n.color && typeof n.color === 'string' && n.color.startsWith('#')) return n.color;
  return '#f4d7bf';
}

export function sectionExtraMap() {
  const m = new Map();
  for (const [id, ex] of CV.extras) if (ex && ex.collapsed) m.set(id, true);
  return m;
}

export function isSectionCollapsed(secId) {
  const ex = CV.extras.get(secId);
  return !!(ex && Number(ex.collapsed) === 1);
}

export function isHiddenByCollapse(n) {
  let pid = n.parent_id || '';
  const seen = new Set();
  while (pid && !seen.has(pid)) {
    seen.add(pid);
    const p = CV.nodes.get(pid);
    if (!p) return false;
    if (p.kind === 'section' && isSectionCollapsed(p.id)) return true;
    pid = p.parent_id || '';
  }
  return false;
}

export function isInLockedSection(n, ignoreSectionIds = null) {
  let pid = n.parent_id || '';
  const seen = new Set();
  while (pid && !seen.has(pid)) {
    seen.add(pid);
    const p = CV.nodes.get(pid);
    if (!p) break;
    if (p.kind === 'section' && Number(p.locked) === 1 && (!ignoreSectionIds || !ignoreSectionIds.has(p.id))) return true;
    pid = p.parent_id || '';
  }
  return false;
}

export function isGeomLocked(n, movingSet = null) {
  if (n.kind === 'section') return false;
  if (Number(n.locked) === 1) return true;
  if (isInLockedSection(n, movingSet)) return true;
  return false;
}

export function descendantIds(rootId) {
  const out = new Set();
  const queue = [rootId];
  while (queue.length) {
    const cur = queue.shift();
    for (const n of CV.nodes.values()) {
      if ((n.parent_id || '') === cur && !out.has(n.id) && n.id !== rootId) {
        out.add(n.id);
        queue.push(n.id);
      }
    }
  }
  return out;
}

export function parentSectionOf(n) {
  if (!n || !n.parent_id) return null;
  const p = CV.nodes.get(n.parent_id);
  return p && p.kind === 'section' ? p : null;
}

export function assetByPathOrId(key) {
  if (!key) return null;
  if (CV.assetsById.has(key)) return CV.assetsById.get(key);
  const u = mediaUrl(key);
  return CV.assetsByPath.get(key) || CV.assetsByPath.get(u) || null;
}

export function takeForNode(n) {
  if (!n) return null;
  if (n.ref_id && CV.takes.has(n.ref_id)) return CV.takes.get(n.ref_id);
  return null;
}

export function genForNode(n) {
  if (!n) return null;
  const byNode = CV.gensByNode.get(n.id);
  if (byNode && byNode.length) return byNode.find(g => g && g.take_id && g.take_id === n.ref_id) || byNode[0];
  const byTake = n.ref_id ? CV.gensByTake.get(n.ref_id) : null;
  if (byTake && byTake.length) return byTake[0];
  return null;
}

export function reindexGens(gens) {
  CV.gensList = gens || [];
  CV.gensById = new Map();
  CV.gensByNode = new Map();
  CV.gensByTake = new Map();
  for (const g of CV.gensList) {
    if (!g || !g.id) continue;
    CV.gensById.set(g.id, g);
    if (g.node_id) {
      if (!CV.gensByNode.has(g.node_id)) CV.gensByNode.set(g.node_id, []);
      CV.gensByNode.get(g.node_id).push(g);
    }
    if (g.take_id) {
      if (!CV.gensByTake.has(g.take_id)) CV.gensByTake.set(g.take_id, []);
      CV.gensByTake.get(g.take_id).push(g);
    }
  }
  const sortDesc = arr => arr.sort((a, b) => (b.updated_ns || b.created_ns || 0) - (a.updated_ns || a.created_ns || 0));
  for (const arr of CV.gensByNode.values()) sortDesc(arr);
  for (const arr of CV.gensByTake.values()) sortDesc(arr);
}

export function reindexAssets(items, folders) {
  CV.assets = items || [];
  if (folders) CV.folders = folders;
  CV.assetsById = new Map();
  CV.assetsByPath = new Map();
  for (const a of CV.assets) {
    CV.assetsById.set(a.id, a);
    if (a.asset_path) {
      CV.assetsByPath.set(a.asset_path, a);
      CV.assetsByPath.set(mediaUrl(a.asset_path), a);
    }
    if (a.thumb_path) {
      CV.assetsByPath.set(a.thumb_path, a);
      CV.assetsByPath.set(mediaUrl(a.thumb_path), a);
    }
  }
  CV.assetsLoaded = true;
}

export function modelInfo(id) {
  return (S.models || []).find(m => m.id === id) || null;
}

export function modelLabel(id) {
  if (!id || id === 'Auto' || id === 'auto') return '';
  const m = modelInfo(id);
  return m ? m.label : id;
}

export function modelAvailable(id) {
  const m = modelInfo(id);
  return m ? !!m.available : false;
}

export function modelsForKind(kind) {
  const k = kind === 'video' ? 'video' : 'frame';
  return (S.models || []).filter(m => m.kind === k);
}

export function pickModel(kind, preferredId = '', preferredProvider = '') {
  const k = kind === 'video' ? 'video' : 'frame';
  const list = modelsForKind(k);
  const avail = list.filter(m => m.available);
  let m = list.find(x => x.id === preferredId && x.available);
  if (!m && preferredProvider) m = avail.find(x => x.provider === preferredProvider);
  if (!m && k === 'frame') {
    m = list.find(x => x.id === 'black-forest-labs-flux-1-schnell' && x.available)
      || list.find(x => x.id === 'studio_concept' && x.available) || null;
  }
  if (!m) m = avail[0] || list[0] || null;
  if (m) return { model: m.id, provider: m.provider, info: m };
  const fallback = k === 'video' ? { model: 'studio_animatic', provider: 'local' } : { model: 'studio_concept', provider: 'local' };
  fallback.info = modelInfo(fallback.model);
  return fallback;
}

export function modelOptionsHtml(kind, currentModel, opts = {}) {
  const list = modelsForKind(kind);
  const chosen = currentModel || '';
  const chosenInfo = modelInfo(chosen);
  const chosenUsable = chosenInfo && chosenInfo.available;
  let effective = chosenUsable ? chosen : '';
  if (!effective) {
    const avail = list.find(m => m.available);
    effective = avail ? avail.id : '';
  }
  const out = [];
  if (chosen && chosenInfo && !chosenUsable && chosen !== effective) {
    const naTxt = chosenInfo.provider === 'local' ? '' : ` (${kind === 'video' ? videoUnavailableReason(chosenInfo) : modelUnavailableHint(chosenInfo)})`;
    out.push(`<option value="${esc(chosen)}" disabled data-unavailable="1" data-provider="${esc(chosenInfo.provider)}">${esc(chosenInfo.label + naTxt)}</option>`);
  } else if (chosen && !chosenInfo && chosen !== effective) {
    out.push(`<option value="${esc(chosen)}">${esc(chosen)} (legacy)</option>`);
  }
  for (const m of list) {
    const isEff = m.id === effective;
    const baseLabel = String(m.label || m.id).replace(/\s*\(RunPod Public\)\s*/g, '');
    let cost = '';
    let micros = 0;
    if (kind === 'video') {
      const durMs = Number(opts.durationMs) > 0 ? Number(opts.durationMs) : 5000;
      const durLbl = videoDurationLabel(durMs);
      micros = estimateModelCostMicros(m, { durationMs: durMs, width: opts.width || 0, height: opts.height || 0 });
      if (m.provider === 'local') {
        cost = ' — Free · local';
      } else if (m.pricing_mode === 'hourly_pod' || m.provider === 'runpod_pod') {
        const hr = Number(m.pod_hourly_rate_micros) > 0 ? Number(m.pod_hourly_rate_micros) : 1090000;
        cost = micros > 0 ? ` — ~${formatMoneyMicros(micros)}/job est. (${durLbl} · ${formatMoneyMicros(hr)}/hr pod)` : ` — Quote unavailable (${durLbl})`;
      } else {
        cost = micros > 0 ? ` — ~${formatMoneyMicros(micros)} (${durLbl})` : ` — Quote unavailable (${durLbl})`;
      }
    } else {
      cost = m.pricing_mode === 'hourly_pod' || kind === 'frame'
        ? ` · ${modelCostRangeLabel(m)}`
        : (m.est_cost_cents > 0 ? ` · ~${formatUsdMicros((m.est_cost_cents || 0) * 10000)}` : (m.provider === 'local' ? ' · Free' : ' · Est. n/a'));
      micros = estimateModelCostMicros(m, { resolution: '1k' });
    }
    const reason = m.available || m.provider === 'local' ? '' : (kind === 'video' ? videoUnavailableReason(m) : modelUnavailableHint(m));
    const na = reason ? ` (${reason})` : '';
    const title = !m.available && reason ? reason : (m.note || baseLabel);
    out.push(`<option value="${esc(m.id)}" data-cost="${m.est_cost_cents || 0}" data-provider="${esc(m.provider)}" data-micros="${micros}" title="${esc(title)}" ${isEff ? 'selected' : ''} ${!m.available ? 'disabled' : ''}>${esc(baseLabel + cost + na)}</option>`);
  }
  return out.join('');
}

export const ASPECT_DIMS = {
  '16:9': [1280, 720],
  '9:16': [720, 1280],
  '1:1': [1024, 1024],
  '21:9': [1344, 576],
  '4:3': [1024, 768],
  '3:4': [768, 1024],
  '5:4': [1024, 816],
};

export const ASPECT_LIST = ['16:9', '9:16', '1:1', '21:9', '4:3', '3:4', '5:4'];

export const PANEL_RATIO_DIMS = {
  '1k': { '16:9': [1344, 768], '9:16': [768, 1152], '1:1': [1024, 1024], '21:9': [1536, 640], '4:3': [1024, 768], '3:4': [768, 1024], '5:4': [1280, 1024] },
  '2k': { '16:9': [2048, 1152], '9:16': [1280, 1920], '1:1': [2048, 2048], '21:9': [2048, 896], '4:3': [2048, 1536], '3:4': [1536, 2048], '5:4': [2048, 1664] },
};

export function ratioDimsForResolution(ratio, resolution = '1k') {
  const r = String(resolution || '1k').toLowerCase();
  const table = r === '2k' ? PANEL_RATIO_DIMS['2k'] : PANEL_RATIO_DIMS['1k'];
  if (table[ratio]) return table[ratio];
  return (ASPECT_DIMS[ratio] || [1280, 720]).slice();
}

export function costLabel(cents, provider = '') {
  if (provider === 'local') return 'Free';
  if (!cents || cents <= 0) return provider === 'runpod' ? '~' + formatUsdMicros(10000) + ' est' : 'Est. n/a';
  return formatUsdMicros(Math.round(Number(cents) * 10000));
}

export function exactModelCostLabel(m, opts = {}) {
  if (!m) return 'Free';
  return formatUsdMicros(estimateModelCostMicros(m, opts), m.provider);
}

export function genExactCostLabel(g, modelObj = null) {
  if (!g) return 'Est. n/a';
  if (g.provider === 'local') return 'Free';
  const m = modelObj || (g.model ? modelInfo(g.model) : null);
  let params = {};
  try { if (g.params_json) params = JSON.parse(g.params_json) || {}; } catch {}
  if (m && m.kind === 'video') {
    const durMs = Number(params.duration_s) > 0 ? Number(params.duration_s) * 1000 : (Number(g.duration_ms) > 0 ? Number(g.duration_ms) : 5000);
    const micros = estimateModelCostMicros(m, { durationMs: durMs, width: g.width || 0, height: g.height || 0 });
    if (micros <= 0 && m.provider !== 'local') return 'Quote unavailable';
    return m.pricing_mode === 'hourly_pod' ? formatMoneyMicros(micros) + ' GPU est.' : '~' + formatMoneyMicros(micros);
  }
  if (m && (m.cost_usd_micros || m.price_per_mp_micros || m.pricing_mode === 'hourly_pod')) {
    const resolution = params.resolution || '1k', quality = params.quality || '';
    const micros = estimateModelCostMicros(m, { resolution, width: g.width || 0, height: g.height || 0, quality, promptLength: (g.prompt || '').length });
    const lbl = formatUsdMicros(micros, g.provider || m.provider);
    return m.pricing_mode === 'hourly_pod' || m.pricing_mode === 'token_image' ? lbl + ' est' : lbl;
  }
  if (g.kind === 'video') {
    const micros = Number(g.cost_cents) > 0 ? Number(g.cost_cents) * 10000 : (Number(g.est_cost_cents) || 0) * 10000;
    return micros > 0 ? '~' + formatMoneyMicros(micros) : 'Quote unavailable';
  }
  return costLabel(g.est_cost_cents, g.provider);
}

export function fmtClock(ms) {
  const s = Math.max(0, Math.floor((ms || 0) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export function sizeLabel(code) {
  return code ? labelFrom(SIZE_OPTS, code) : '';
}

export function isMediaUrl(s) {
  return typeof s === 'string' && (s.startsWith('/media/') || s.startsWith('data/media/') || s.startsWith('http://') || s.startsWith('https://'));
}

export function looksLikeFilePath(s) {
  if (typeof s !== 'string' || !s) return false;
  if (isMediaUrl(s)) return true;
  return /\.(png|jpe?g|webp|gif|mp4|webm|mov|wav|mp3|m4a|ogg|flac|aac)(?:\?|$)/i.test(s);
}

function isNonImageMediaUrl(p) {
  return /\.(mp4|webm|mov|m4v|mkv|avi|mp3|wav|ogg|m4a|flac|aac)(?:\?|$)/i.test(String(p || ''));
}

export function resolveImageSrc(n) {
  if (!n) return '';
  const t = takeForNode(n);
  if (t) {
    if (t.thumb_path) return mediaUrl(t.thumb_path);
    const p = t.asset_path || '';
    if (p && !isNonImageMediaUrl(p) && !(t.status !== 'succeeded' && t.kind === 'video')) return mediaUrl(p);
  }
  const a = assetByPathOrId(n.ref_id) || assetByPathOrId(n.body);
  if (a) {
    if (a.thumb_path) return mediaUrl(a.thumb_path);
    if (a.asset_path && !isNonImageMediaUrl(a.asset_path)) return mediaUrl(a.asset_path);
  }
  const cand = looksLikeFilePath(n.ref_id) ? n.ref_id : (looksLikeFilePath(n.body) ? n.body : '');
  return cand && !isNonImageMediaUrl(cand) ? mediaUrl(cand) : '';
}

export function imageUrlForNode(n) {
  if (!n) return '';
  const t = takeForNode(n);
  if (t && t.kind === 'video' && !t.thumb_path) return '';
  const ent = entityInfo(n);
  if (ent && ent.img) return ent.img;
  if (n.kind === 'shot_card') {
    const sv = shotForNode(n);
    if (sv) {
      const f = sv.frame_asset || sv.sketch_asset || '';
      if (f) return mediaUrl(f);
    }
  }
  const s = resolveImageSrc(n);
  if (s && !/\.(mp4|webm|mov)(\?|$)/i.test(s)) return s;
  const cand = looksLikeFilePath(n.ref_id) ? n.ref_id : (looksLikeFilePath(n.body) ? n.body : '');
  if (cand && !/\.(mp4|webm|mov|wav|mp3|m4a|ogg|aac)(\?|$)/i.test(cand)) return mediaUrl(cand);
  return '';
}

export function resolveVideoSrc(n) {
  const t = takeForNode(n);
  if (t && t.asset_path) {
    if (!/\.(jpe?g|png|webp|gif)$/i.test(t.asset_path)) return mediaUrl(t.asset_path);
  }
  const a = assetByPathOrId(n.ref_id) || assetByPathOrId(n.body);
  if (a && a.kind === 'video' && a.asset_path) return mediaUrl(a.asset_path);
  const cand = looksLikeFilePath(n.ref_id) && !/\.(jpe?g|png|webp|gif)$/i.test(n.ref_id) ? n.ref_id
    : (looksLikeFilePath(n.body) && !/\.(jpe?g|png|webp|gif)$/i.test(n.body) ? n.body : '');
  return cand ? mediaUrl(cand) : '';
}

export function resolveAudioInfo(n) {
  const t = takeForNode(n);
  const a = assetByPathOrId(n.ref_id) || assetByPathOrId(n.body);
  let src = '';
  if (a && a.kind === 'audio') src = mediaUrl(a.asset_path);
  else if (t && t.asset_path) src = mediaUrl(t.asset_path);
  else if (looksLikeFilePath(n.ref_id)) src = mediaUrl(n.ref_id);
  else if (looksLikeFilePath(n.body)) src = mediaUrl(n.body);
  const asset = a || (src ? CV.assetsByPath.get(src) : null);
  const durMs = (asset && asset.duration_ms) || (t && t.duration_ms) || 0;
  return { src, asset, take: t, durationMs: durMs };
}

export function nodeDims(n, t, gen) {
  const te = n.ref_id ? CV.takeExtras.get(n.ref_id) : null;
  let w = (te && te.width) || (gen && gen.width) || (t && t.width) || 0;
  let h = (te && te.height) || (gen && gen.height) || (t && t.height) || 0;
  if (!w || !h) {
    const src = resolveImageSrc(n);
    if (src && CV.imgDims[src]) { w = CV.imgDims[src].w; h = CV.imgDims[src].h; }
  }
  if (!w || !h) {
    const a = assetByPathOrId(n.ref_id) || assetByPathOrId(n.body);
    if (a && a.width) { w = a.width; h = a.height; }
  }
  return { w, h };
}

export function isDraftTake(n, t, gen) {
  const te = n.ref_id ? CV.takeExtras.get(n.ref_id) : null;
  if (te && Number(te.is_draft)) return true;
  const lbl = `${(t && t.label) || ''} ${(t && t.model) || (gen && gen.model) || n.title || ''}`.toLowerCase();
  return lbl.includes('draft') || lbl.includes('schnell');
}

export function nodePrompt(n) {
  if (n && (n.kind === 'prompt_enh' || n.kind === 'guide_node')) return '';
  const t = takeForNode(n);
  const g = genForNode(n);
  if (t && t.prompt) return t.prompt;
  if (g && g.prompt) return g.prompt;
  if (n.kind === 'text_note') return n.body || '';
  if (n.body && !isMediaUrl(n.body)) return n.body;
  if (n.kind === 'shot_card') {
    const sv = CV.shots.get(n.ref_id);
    if (sv) return sv.row.description || sv.prompt_preview || '';
  }
  return '';
}

export function shotForNode(n) {
  if (!n) return null;
  if (n.kind === 'shot_card') return CV.shots.get(n.ref_id) || null;
  const t = takeForNode(n);
  if (t && t.shot_id && CV.shots.has(t.shot_id)) return CV.shots.get(t.shot_id);
  if (n.ref_id && CV.shots.has(n.ref_id)) return CV.shots.get(n.ref_id);
  return null;
}

export function sceneRowById(sid) {
  return allSceneRows().find(s => s.id === sid) || null;
}

export function entityInfo(n) {
  const b = S.bundle || {};
  if (n.kind === 'character_card') {
    const c = (b.characters || []).map(x => x.row || x).find(x => x.id === n.ref_id);
    return c ? { title: c.name, sub: 'Character', img: mediaUrl(c.face_path || c.sheet_path || '') } : { title: n.title || 'Character', sub: 'Character', img: '' };
  }
  if (n.kind === 'location_card') {
    const l = (b.locations || []).map(x => x.row || x).find(x => x.id === n.ref_id);
    let img = '';
    const plates = (S.locPlatesCache && S.locPlatesCache[n.ref_id]) || (S.platesByLoc && S.platesByLoc[n.ref_id]) || [];
    if (Array.isArray(plates) && plates.length) {
      const p0 = plates.find(p => p.angle_code === 'master_clean') || plates[0];
      img = mediaUrl(p0.asset_path || '');
    }
    if (!img && l) img = mediaUrl(l.plate_path || l.asset_path || l.thumb_path || '');
    return { title: (l && l.name) || n.title || 'Location', sub: (l && l.kind) ? `Location · ${l.kind}` : 'Location', img };
  }
  if (n.kind === 'prop_card') {
    const p = (b.props || []).map(x => x.row || x).find(x => x.id === n.ref_id);
    return { title: (p && p.name) || n.title || 'Prop', sub: 'Prop', img: mediaUrl((p && p.asset_path) || '') };
  }
  return null;
}

export function nodeDisplayTitle(n) {
  if (n.title) return n.title;
  const ent = entityInfo(n);
  if (ent) return ent.title;
  if (n.kind === 'text_note' || n.kind === 'text_label') return (n.body || '').split('\n')[0].slice(0, 48) || 'Text note';
  const t = takeForNode(n);
  if (t) return t.label || modelLabel(t.model) || 'Generation';
  return n.kind.replace(/_/g, ' ');
}

export function shotIdForNode(n) {
  if (!n) return '';
  if (n.kind === 'shot_card') return n.ref_id || '';
  const t = takeForNode(n) || (n.ref_id ? CV.takes.get(n.ref_id) : null);
  return (t && t.shot_id) || '';
}

export function passNodeFilter(n) {
  if (n.kind === 'section') return true;
  const f = cvFilters();
  if (f.shotStatus || f.sizeFilter) {
    if (n.kind === 'shot_card' || n.kind === 'gen_frame' || n.kind === 'gen_video') {
      const sv = shotForNode(n) || (n.kind === 'shot_card' ? (CV.shots.get(n.ref_id) || null) : null);
      const r = sv && (sv.row || sv);
      if (!r) return false;
      if (f.shotStatus && r.status !== f.shotStatus) return false;
      if (f.sizeFilter && r.size !== f.sizeFilter) return false;
    }
  }
  if (f.query && f.query.trim()) {
    const q = f.query.trim().toLowerCase();
    const hay = [n.title, n.body, nodeDisplayTitle(n), nodePrompt(n)].join(' ').toLowerCase();
    const ent = entityInfo(n);
    const entMatch = ent ? ent.title.toLowerCase().includes(q) : false;
    if (!hay.includes(q) && !entMatch) return false;
  }
  return true;
}

export function visibleNodesForRender() {
  const out = [];
  for (const n of CV.nodes.values()) {
    if (isHiddenByCollapse(n)) continue;
    if (!passNodeFilter(n)) continue;
    out.push(n);
  }
  // Sections first in DOM (background layer, largest area first), non-sections after (on top)
  out.sort((a, b) => {
    const sa = a.kind === 'section' ? 0 : 1, sb = b.kind === 'section' ? 0 : 1;
    if (sa !== sb) return sa - sb;
    if (sa === 1) {
      const areaA = a.w * a.h, areaB = b.w * b.h;
      if (Math.abs(areaA - areaB) > 1) return areaB - areaA;
    }
    if (Math.abs(a.y - b.y) > 1) return a.y - b.y;
    if (Math.abs(a.x - b.x) > 1) return a.x - b.x;
    return String(a.id).localeCompare(String(b.id));
  });
  return out;
}

export function screenToWorld(clientX, clientY) {
  const shell = CV.shellEl || document.getElementById('canvas-shell');
  const r = shell ? shell.getBoundingClientRect() : { left: 0, top: 0 };
  const cam = S.canvasCam;
  return { x: cam.x + (clientX - r.left) / cam.zoom, y: cam.y + (clientY - r.top) / cam.zoom };
}

export function worldToScreen(wx, wy) {
  const shell = CV.shellEl || document.getElementById('canvas-shell');
  const r = shell ? shell.getBoundingClientRect() : { left: 0, top: 0 };
  const cam = S.canvasCam;
  return { x: r.left + (wx - cam.x) * cam.zoom, y: r.top + (wy - cam.y) * cam.zoom };
}

export function viewportCenterWorld() {
  const shell = CV.shellEl || document.getElementById('canvas-shell');
  const w = shell ? shell.clientWidth : window.innerWidth;
  const h = shell ? shell.clientHeight : window.innerHeight;
  const cam = S.canvasCam;
  return { x: cam.x + w / (2 * cam.zoom), y: cam.y + h / (2 * cam.zoom) };
}

export function toLocalNodeXY(n, x, y) {
  const cid = typeof n === 'string' ? n : ((n && n.canvas_id) || '');
  const off = (CV._sceneMergeOffsets && cid) ? CV._sceneMergeOffsets.get(cid) : null;
  const dx = (off && Number(off.dx)) || 0;
  const dy = (off && Number(off.dy)) || 0;
  return { x: Number(x) - dx, y: Number(y) - dy };
}

function localizeOpsForCanvas(ops, canvasId) {
  return (ops || []).map(rawOp => {
    if (!rawOp || typeof rawOp !== 'object') return rawOp;
    const hasX = typeof rawOp.x === 'number' && Number.isFinite(rawOp.x);
    const hasY = typeof rawOp.y === 'number' && Number.isFinite(rawOp.y);
    if (!hasX && !hasY) return rawOp;
    const targetNode = rawOp.id ? CV.nodes.get(rawOp.id) : null;
    const cid = (targetNode && targetNode.canvas_id) || rawOp.canvas_id || canvasId;
    const curX = hasX ? rawOp.x : (targetNode ? Number(targetNode.x) : 0);
    const curY = hasY ? rawOp.y : (targetNode ? Number(targetNode.y) : 0);
    const loc = toLocalNodeXY(cid, curX, curY);
    const next = Object.assign({}, rawOp);
    if (hasX) next.x = loc.x;
    if (hasY) next.y = loc.y;
    if (next.id && (hasX || hasY)) {
      const prevRaw = CV._nodeRawXY.get(next.id) || { x: next.x, y: next.y };
      CV._nodeRawXY.set(next.id, { x: hasX ? next.x : prevRaw.x, y: hasY ? next.y : prevRaw.y });
    }
    return next;
  });
}

function batchOpCanvasId(op, fallbackCid) {
  const n = op && op.id ? CV.nodes.get(op.id) : null;
  return (n && n.canvas_id) || (op && op.canvas_id) || fallbackCid || '';
}

async function runBatchSingle(canvasId, ops, clientOpId = '') {
  if (!canvasId || !ops || !ops.length) return null;
  const cid = clientOpId || uuid();
  try {
    const res = await api(`/api/v1/canvases/${encodeURIComponent(canvasId)}/batches`, 'POST', {
      base_rev: -1, client_op_id: cid, ops,
    });
    applyBatchResultLocal(canvasId, res);
    return res;
  } catch (e) {
    if (e && e.status === 409) {
      if (CV.hooks.loadCanvasData) await CV.hooks.loadCanvasData({ quiet: true }).catch(() => {});
      const res = await api(`/api/v1/canvases/${encodeURIComponent(canvasId)}/batches`, 'POST', {
        base_rev: -1, client_op_id: uuid(), ops,
      });
      applyBatchResultLocal(canvasId, res);
      return res;
    }
    throw e;
  }
}

export async function runBatch(canvasId, ops, clientOpId = '') {
  if (!ops || !ops.length) return null;
  const groups = new Map();
  for (const op of ops) {
    const targetCid = batchOpCanvasId(op, canvasId);
    if (!targetCid) continue;
    if (!groups.has(targetCid)) groups.set(targetCid, []);
    groups.get(targetCid).push(op);
  }
  if (!groups.size) return null;
  const entries = Array.from(groups.entries());
  let lastRes = null, applied = 0, skipped = 0;
  for (let i = 0; i < entries.length; i++) {
    const [cid, rawGroup] = entries[i];
    const locOps = localizeOpsForCanvas(rawGroup, cid);
    const res = await runBatchSingle(cid, locOps, entries.length === 1 ? (clientOpId || '') : '');
    lastRes = res;
    applied += Number((res && res.applied) || 0);
    skipped += Number((res && res.skipped) || 0);
  }
  if (entries.length > 1 && lastRes) return Object.assign({}, lastRes, { applied, skipped });
  return lastRes;
}

export function applyBatchResultLocal(canvasId, res) {
  if (!res) return;
  if (!CV._nodeRawXY) CV._nodeRawXY = new Map();
  for (const n of (res.nodes || [])) if (n && n.id) CV._nodeRawXY.set(n.id, { x: n.x, y: n.y });
  const b = CV.bundles.find(x => x.canvas && x.canvas.id === canvasId);
  if (b) {
    if (Array.isArray(res.nodes)) b.data.nodes = res.nodes;
    if (Array.isArray(res.edges)) b.data.edges = res.edges;
    if (Array.isArray(res.extras)) b.data.extras = res.extras;
    if (res.canvas_rev !== undefined && b.canvas) b.canvas.rev = res.canvas_rev;
  } else if (res.nodes && res.nodes.length && res.nodes[0].canvas_id === canvasId) {
    CV.bundles.push({ scene: sceneRowById(res.nodes[0].scene_id) || { id: res.nodes[0].scene_id }, canvas: { id: canvasId, scene_id: res.nodes[0].scene_id, rev: res.canvas_rev || 1 }, data: { canvas: { id: canvasId }, nodes: res.nodes, edges: res.edges || [], extras: res.extras || [], shots: [], takes: [] } });
  }
  if (CV.hooks.rebuildIndex) CV.hooks.rebuildIndex();
}

export async function runBatchAndSync(canvasId, ops, opts = {}) {
  try {
    const res = await runBatch(canvasId, ops, opts.clientOpId || '');
    if (CV.hooks.syncAll) CV.hooks.syncAll();
    if (!opts.noReload && CV.hooks.loadCanvasData) {
      CV.hooks.loadCanvasData({ quiet: true }).then(() => { if (CV.hooks.syncAll) CV.hooks.syncAll(); }).catch(() => {});
    }
    if (res && res.skipped > 0 && !opts.silentSkip) {
      toast(`${res.applied || 0} applied, ${res.skipped} skipped (locked or unchanged)`);
    }
    return res;
  } catch (e) {
    toast(e.message || 'Canvas update failed', true, 4200);
    if (CV.hooks.loadCanvasData) await CV.hooks.loadCanvasData({ quiet: true }).catch(() => {});
    if (CV.hooks.syncAll) CV.hooks.syncAll();
    return null;
  }
}

export async function runBatchesByCanvas(opsByCanvas, opts = {}) {
  const entries = Object.entries(opsByCanvas).filter(([, ops]) => ops && ops.length);
  if (!entries.length) return [];
  const results = [];
  let failed = 0;
  for (const [cid, ops] of entries) {
    try { results.push(await runBatch(cid, ops)); } catch (e) { failed++; toast(e.message || 'Batch failed', true, 4000); }
  }
  if (CV.hooks.syncAll) CV.hooks.syncAll();
  if (!opts.noReload && CV.hooks.loadCanvasData) {
    CV.hooks.loadCanvasData({ quiet: true }).then(() => { if (CV.hooks.syncAll) CV.hooks.syncAll(); }).catch(() => {});
  }
  return results;
}

export async function undoCanvasLocal() {
  if (!S.projectId) return;
  try {
    const r = await api(`/api/v1/projects/${S.projectId}/undo`, 'POST');
    if (r && r.reverted === 0 && !r.label) { toast('Nothing to undo'); return; }
    toast(`Undo: ${r.label || 'reverted last change'}`);
    if (CV.hooks.loadCanvasData) await CV.hooks.loadCanvasData({ quiet: true, force: true });
    if (CV.hooks.syncAll) CV.hooks.syncAll();
  } catch (e) { toast(e.message || 'Nothing to undo', true); }
}

export function toastWithUndo(msg) {
  const host = document.getElementById('toasts');
  if (!host) { toast(msg); return; }
  const el = document.createElement('div');
  el.className = 'toast cv-toast-undo';
  el.innerHTML = `<span>${esc(msg)}</span><button type="button" class="cv-toast-undo-btn">${icon('undo', 12)} Undo</button>`;
  host.appendChild(el);
  const t = setTimeout(() => { el.style.opacity = '0'; setTimeout(() => el.remove(), 250); }, 6500);
  el.querySelector('.cv-toast-undo-btn').addEventListener('click', () => {
    clearTimeout(t);
    el.remove();
    undoCanvasLocal();
  });
}

let colorAnchorCleanup = null;

export function openColorRowAt(anchorScreenRect, currentColor, onPick) {
  closeColorRows();
  if (colorAnchorCleanup) colorAnchorCleanup();
  const tmp = document.createElement('div');
  tmp.style.cssText = `position:fixed;left:${Math.round(anchorScreenRect.left)}px;top:${Math.round(anchorScreenRect.top)}px;width:${Math.max(20, Math.round(anchorScreenRect.width || 40))}px;height:${Math.max(10, Math.round(anchorScreenRect.height || 20))}px;pointer-events:none;opacity:0;z-index:1;`;
  document.body.appendChild(tmp);
  const bar = openColorRow(tmp, currentColor || '', hex => {
    onPick(hex);
  });
  let closed = false;
  const cleanup = () => {
    if (closed) return;
    closed = true;
    tmp.remove();
    clearInterval(iv);
    document.removeEventListener('mousedown', onDocDown, true);
    document.removeEventListener('keydown', onKey, true);
    colorAnchorCleanup = null;
  };
  colorAnchorCleanup = cleanup;
  const onDocDown = e => {
    if (e.target.closest('[data-color-bar]')) return;
    if (e.target === tmp) return;
    setTimeout(cleanup, 30);
  };
  const onKey = e => { if (e.key === 'Escape') setTimeout(cleanup, 30); };
  document.addEventListener('mousedown', onDocDown, true);
  document.addEventListener('keydown', onKey, true);
  const iv = setInterval(() => { if (!document.body.contains(bar)) cleanup(); }, 700);
}

export async function copyText(text, label = 'Copied') {
  if (!text) { toast('Nothing to copy'); return; }
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
    } else {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.cssText = 'position:fixed;left:-9999px;top:0';
      document.body.appendChild(ta); ta.focus(); ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    toast(label);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text; document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); toast(label); } catch { toast('Copy failed — select and copy manually', true); }
    ta.remove();
  }
}

export async function copyImageToClipboard(srcUrl) {
  if (!srcUrl) { toast('No image on this card'); return; }
  try {
    const r = await fetch(srcUrl);
    const blob = await r.blob();
    if (navigator.clipboard && window.ClipboardItem && blob.type.startsWith('image/')) {
      await navigator.clipboard.write([new ClipboardItem({ [blob.type]: blob })]);
      toast('Image copied');
    } else {
      await copyText(srcUrl, 'Image link copied');
    }
  } catch {
    await copyText(srcUrl, 'Image link copied');
  }
}

export function downloadNodeAsset(n) {
  const t = takeForNode(n);
  const a = assetByPathOrId(n.ref_id) || assetByPathOrId(n.body);
  const raw = (t && (t.asset_path || t.thumb_path)) || (a && a.asset_path) || (isMediaUrl(n.ref_id) || looksLikeFilePath(n.ref_id) ? n.ref_id : '') || (looksLikeFilePath(n.body) ? n.body : '');
  if (!raw) { toast('Nothing to download yet', true); return; }
  const ext = (raw.split('.').pop() || 'bin').split('?')[0];
  downloadUrl(mediaUrl(raw), `${(nodeDisplayTitle(n) || 'flick-node').replace(/[^a-z0-9_-]/gi, '_').slice(0, 40)}.${ext}`);
}

export async function handleStageResult(res, opts = {}) {
  if (!res) return;
  if (res.approval_id) {
    toast(res.staged ? `Staged ${res.staged} item(s) awaiting approval` : 'Approval required');
    try {
      const m = await import('./views_chat.js');
      await m.openApprovalsModal();
    } catch (e) { console.warn(e); }
  } else {
    toast(res.enqueued ? `Generating ${res.enqueued} item(s)…` : 'Generation queued');
  }
  if (window.__appActions && window.__appActions.triggerPoll) window.__appActions.triggerPoll();
  if (CV.hooks.loadCanvasData) {
    setTimeout(async () => {
      await CV.hooks.loadCanvasData({ quiet: true }).catch(() => {});
      if (CV.hooks.syncAll) CV.hooks.syncAll();
    }, 450);
  }
}

export async function stageItems(items, title = 'Canvas generation') {
  if (!items || !items.length) return;
  try {
    const res = await api('/api/v1/generations/stage', 'POST', { project_id: S.projectId, items, chat_id: '' });
    await handleStageResult(res, { title });
    return res;
  } catch (e) {
    toast(e.message || 'Could not stage generation', true, 5200);
    return null;
  }
}

export async function runGenById(gid) {
  if (!gid) return false;
  try {
    const g = (CV.gensById && CV.gensById.get(gid)) || (S.gens || []).find(x => x.id === gid) || null;
    const mdl = (g && g.model) || '';
    if (mdl === 'minimax-h3-image' && !(await ensureH3ImageTermsAccepted())) return false;
    if (!(await ensurePodTermsForModel(mdl))) return false;
    await api(`/api/v1/generations/${encodeURIComponent(gid)}/run`, 'POST');
    toast('Running generation…');
    if (window.__appActions && window.__appActions.triggerPoll) window.__appActions.triggerPoll();
    if (CV.hooks.loadCanvasData) {
      setTimeout(async () => {
        await CV.hooks.loadCanvasData({ quiet: true }).catch(() => {});
        if (CV.hooks.syncAll) CV.hooks.syncAll();
      }, 500);
    }
    return true;
  } catch (e) {
    toast(e.message || 'Could not run generation', true, 4800);
    return false;
  }
}

export async function retryNodeGen(n) {
  const g = genForNode(n);
  if (g) {
    if (g.model === 'minimax-h3-image' && !(await ensureH3ImageTermsAccepted())) return;
    if (!(await ensurePodTermsForModel(g.model))) return;
    try {
      await api(`/api/v1/generations/${encodeURIComponent(g.id)}/retry`, 'POST', { reuse_seed: false, dispatch: true });
      toast('Re-run started — new result placed beside this card');
      if (window.__appActions && window.__appActions.triggerPoll) window.__appActions.triggerPoll();
      if (CV.hooks.loadCanvasData) {
        await CV.hooks.loadCanvasData({ quiet: true }).catch(() => {});
        if (CV.hooks.syncAll) CV.hooks.syncAll();
      }
      return;
    } catch (e) {
      toast(e.message || 'Retry failed', true, 4800);
      return;
    }
  }
  // Fallback: stage fresh item from take/node params beside source node
  const t = takeForNode(n);
  const kind = (t && t.kind === 'video') || n.kind === 'gen_video' || n.kind === 'video_ref' ? 'video' : 'frame';
  const pm = pickModel(kind, (t && t.model) || '', (t && t.provider) || '');
  const prompt = (t && t.prompt) || n.body || n.title || '';
  const sceneId = n.scene_id || S.activeSceneId || '';
  const shotId = (t && t.shot_id) || (n.kind === 'shot_card' ? n.ref_id : '');
  const item = {
    kind, scene_id: sceneId, shot_id: shotId, prompt,
    motion_prompt: kind === 'video' ? prompt : '',
    model: pm.model, provider: pm.provider, place_node: true,
    source_node_id: n.id, source_take_id: t ? t.id : '', seed: -1,
  };
  await stageItems([item]);
}

export function getVideoCurrentTimeMs(nodeId) {
  const entry = CV.videoPool.get(nodeId);
  if (entry && entry.video && !isNaN(entry.video.currentTime)) return Math.round(entry.video.currentTime * 1000);
  return null;
}

export async function extractFrameFromNode(n, position) {
  const t = takeForNode(n);
  let raw = (t && t.asset_path) || '';
  if (!raw && isMediaUrl(n.ref_id)) raw = n.ref_id;
  if (!raw && isMediaUrl(n.body)) raw = n.body;
  const src = mediaUrl(raw);
  if (!src.startsWith('/media/')) {
    toast('Extract Frame needs a local video on this machine', true, 4500);
    return;
  }
  let timeMs = 0;
  if (position === 'at') {
    const ct = getVideoCurrentTimeMs(n.id);
    timeMs = ct !== null ? ct : Math.round(((t && t.duration_ms) || 3000) / 2);
  }
  CV.busyNodes.set(n.id, 'Extracting…');
  if (CV.hooks.syncAll) CV.hooks.syncAll();
  try {
    const res = await api('/api/v1/extract-frame', 'POST', {
      project_id: S.projectId, source_url: src, video_node_id: n.id,
      canvas_id: n.canvas_id, position, time_ms: timeMs,
    });
    CV.busyNodes.delete(n.id);
    if (res && res.asset) {
      CV.assets.push(res.asset);
      reindexAssets(CV.assets);
    }
    await CV.hooks.loadCanvasData({ quiet: true });
    if (res && res.node) {
      S.canvasSel = new Set([res.node.id]);
      CV.highlight = { nodeId: res.node.id, until: Date.now() + 2400 };
    }
    if (CV.hooks.syncAll) CV.hooks.syncAll();
    toast('Extracted frame added to canvas');
    setTimeout(() => { if (CV.hooks.draw) CV.hooks.draw(); }, 2300);
  } catch (e) {
    CV.busyNodes.delete(n.id);
    if (CV.hooks.syncAll) CV.hooks.syncAll();
    toast(e.message || 'Frame extraction failed', true, 5000);
  }
}

export function svgIconRaw(pathBody, size = 16) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${pathBody}</svg>`;
}

export const SVG_CURSOR = svgIconRaw('<path d="M5 3l14 8-6.5 1.5L9 19z"/>', 17);
export const SVG_SECTION = svgIconRaw('<rect x="4" y="4" width="6" height="6"/><rect x="14" y="4" width="6" height="6"/><rect x="4" y="14" width="6" height="6"/><rect x="14" y="14" width="6" height="6"/><path d="M12 9v6M9 12h6"/>', 17);
export const SVG_LABEL = svgIconRaw('<text x="5" y="19" font-size="19" font-family="sans-serif" stroke="none" fill="currentColor">T</text>', 18);
export const SVG_BUBBLE = svgIconRaw('<path d="M4 5h16v11H9l-5 4z"/><path d="M8 9h8M8 12h5"/>', 16);

export function openCharacterModalSafe(charId) {
  import('./views_bibles.js').then(m => m.openCharacterDetailModal(charId)).catch(e => toast(e.message, true));
}

export function openShotTakesSafe(shotId) {
  if (!shotId) { toast('No shot linked', true); return; }
  import('./views_storyboard.js').then(m => m.openTakesModal(shotId)).catch(e => toast(e.message, true));
}

export function openShotDetailsSafe(shotId) {
  if (!shotId) return;
  import('./views_storyboard.js').then(m => m.openShotDetailsModal(shotId)).catch(e => toast(e.message, true));
}

export function openPlanModalSafe(sceneId) {
  import('./views_storyboard.js').then(m => m.openPlanModal(sceneId || S.activeSceneId)).catch(e => toast(e.message, true));
}

export function imageNodeGroups() {
  const sections = Array.from(CV.nodes.values()).filter(n => n.kind === 'section');
  const secIds = new Set(sections.map(s => s.id));
  const toItem = (n) => ({
    key: n.id,
    title: nodeDisplayTitle(n),
    sub: nodePrompt(n).slice(0, 60) || n.kind.replace(/_/g, ' '),
    img: imageUrlForNode(n),
  });
  const usable = (n) => {
    if (!n || n.kind === 'section' || n.kind === 'text_note' || n.kind === 'text_label') return false;
    if (n.kind === 'gen_video' || n.kind === 'video_ref' || n.kind === 'gen_audio' || n.kind === 'audio_ref') return false;
    return !!imageUrlForNode(n);
  };
  const groups = [];
  for (const sec of sections.slice().sort((a, b) => (a.y - b.y) || String(a.id).localeCompare(String(b.id)))) {
    const items = Array.from(CV.nodes.values()).filter(n => n.parent_id === sec.id && usable(n)).map(toItem);
    if (items.length) groups.push({ groupId: sec.id, name: sec.title || 'Section', items });
  }
  const loose = Array.from(CV.nodes.values()).filter(n => usable(n) && (!n.parent_id || !secIds.has(n.parent_id))).map(toItem);
  if (loose.length) groups.unshift({ groupId: 'canvas-images', name: 'Canvas images', items: loose });
  return groups;
}

export async function loadAssetImageItems() {
  if (!S.projectId) return [];
  try {
    const r = await api(`/api/v1/assets?project_id=${encodeURIComponent(S.projectId)}`);
    return ((r && r.items) || [])
      .filter(a => a && a.asset_path && a.kind !== 'audio' && a.kind !== 'video' && !/\.(mp4|webm|mov|wav|mp3|m4a|ogg)(\?|$)/i.test(a.asset_path))
      .map(a => ({
        key: a.asset_path,
        title: a.name || 'Asset',
        sub: a.kind || 'image',
        img: mediaUrl(a.thumb_path || a.asset_path),
      }));
  } catch { return []; }
}

let _midBtnDown = false;
let _lastMidAt = 0;
if (typeof window !== 'undefined' && !window.__flkMidPasteGuardInit) {
  window.__flkMidPasteGuardInit = true;
  window.addEventListener('pointerdown', e => {
    if (e.button === 1) { _midBtnDown = true; _lastMidAt = performance.now(); }
  }, true);
  window.addEventListener('pointerup', e => {
    if (e.button === 1) { _midBtnDown = false; _lastMidAt = performance.now(); }
  }, true);
  window.addEventListener('auxclick', e => {
    if (e.button === 1) {
      _lastMidAt = performance.now();
      if (isCanvasSurfaceTab() && !(e.target && e.target.closest && e.target.closest('input, textarea, [contenteditable="true"]'))) {
        e.preventDefault();
      }
    }
  }, true);
  window.addEventListener('blur', () => { _midBtnDown = false; });
}

export function shouldIgnoreCanvasPaste() {
  if (_midBtnDown) return true;
  return _lastMidAt > 0 && performance.now() - _lastMidAt < 700;
}

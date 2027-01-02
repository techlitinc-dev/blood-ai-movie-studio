import { api, esc, icon, toast, mediaUrl, readFileAsB64 } from './api.js';
import { S } from './state.js';
import { showExtMenu } from './ui_ext.js';
import {
  CV, modelInfo, modelsForKind, pickModel, nodePrompt, nodeDisplayTitle,
  imageUrlForNode, imageNodeGroups, loadAssetImageItems, ratioDimsForResolution,
  genForNode, ASPECT_LIST, runBatch, isCanvasSurfaceTab, takeForNode, shotIdForNode,
} from './cv_util.js';
import { scheduleNoteSave } from './cv_nodes.js';
import { refinePromptModal, autoRefineImagePrompt, inlineRefineBarHtml, ensureH3ImageTermsAccepted, ensurePodTermsForModel } from './prompt_refine_ui.js';
import {
  modelOptionsHtmlRich, modelCostRangeLabel, estimateModelCostMicros, formatUsdMicros, formatMoneyMicros, openaiSizeDimsJs,
  openRefPicker, openExploreStylesModal,
} from './cv_image_studio.js';
import { openLoraStackPicker, openLoraStudio } from './lora_picker.js';
import {
  enhChainBarHtml, scheduleEnhPreview, flushEnhSaves, getGeneratorChainInfo, ensureLatestEnhPreview,
} from './prompt_enh_ui.js';

const DEFAULT_PROMPT_PH = 'Describe the image you want to generate... (or connect a text node) · @ to reference an asset';
const EDIT_MERGE_PH = 'Describe what to change or how to merge the references...';

const P = {
  open: false,
  anchorNodeId: '',
  genId: '',
  sourceNodeId: '',
  editMode: '',
  panelTitle: '',
  promptPlaceholder: DEFAULT_PROMPT_PH,
  fixedBase: false,
  model: '',
  resolution: '1k',
  format: 'png',
  ratio: '16:9',
  count: 1,
  prompt: '',
  negativePrompt: '',
  seed: -1,
  styleOverride: '',
  showGear: false,
  refs: [],
  suppressedWired: [],
  refineStage: 'idle',
  inlineBar: null,
  shotId: '',
  shotUnlinked: false,
  shotManual: false,
  autoRefine: false,
  autoRefineTouched: false,
  lastNotice: '',
  inlineError: null,
  inlineErrorAction: null,
  preflight: null,
  running: false,
  quality: 'medium',
  complexity: 'medium',
  background: 'auto',
  loras: [],
  paramOverrides: {},
};

export function parseWfExtraParams(m) {
  if (!m || typeof m.wf_extra_params !== 'string' || !m.wf_extra_params) return [];
  try {
    const arr = JSON.parse(m.wf_extra_params);
    return Array.isArray(arr) ? arr.filter(p => p && p.token) : [];
  } catch { return []; }
}

export function wfParamDefault(p) {
  try { return JSON.parse(p.default_raw_json); } catch { return p && p.kind === 'bool' ? false : (p && p.kind === 'num' ? 0 : ''); }
}

export function validateWfParamOverrides(specs, overrides) {
  const out = {};
  const ov = overrides && typeof overrides === 'object' ? overrides : {};
  for (const p of specs || []) {
    if (!Object.prototype.hasOwnProperty.call(ov, p.token)) continue;
    const raw = ov[p.token];
    const label = p.label || p.token;
    if (p.kind === 'num') {
      if (raw === '' || raw === null || raw === undefined || !Number.isFinite(Number(raw))) return { ok: false, error: `${label} must be a number` };
      const n = Number(raw);
      if (p.has_min && p.min !== '' && n < Number(p.min)) return { ok: false, error: `${label} must be at least ${p.min}` };
      if (p.has_max && p.max !== '' && n > Number(p.max)) return { ok: false, error: `${label} must be at most ${p.max}` };
      out[p.token] = n;
    } else if (p.kind === 'bool') {
      out[p.token] = typeof raw === 'string' ? raw === 'true' : !!raw;
    } else {
      out[p.token] = String(raw);
    }
  }
  return { ok: true, value: out };
}

function isPodWfModel(id = P.model) {
  return String(id || '').startsWith('podwf_');
}

function isH3PodImageEditModel(id = P.model) {
  return String(id || '') === 'h3-pod-image-edit';
}

function h3PodEditDefaults() {
  return { steps: 6, cfg: 1, megapixels: 4, size_mode: 'follow_reference', expand_prompt: true };
}

function h3PodEditParamSpecs() {
  return [
    { token: 'steps', label: 'Steps', kind: 'num', default_raw_json: '6', has_min: true, min: 1, has_max: true, max: 32 },
    { token: 'cfg', label: 'CFG', kind: 'num', default_raw_json: '1', has_min: true, min: 0.5, has_max: true, max: 20 },
    { token: 'megapixels', label: 'Max MP (ref & canvas)', kind: 'num', default_raw_json: '4', has_min: true, min: 1, has_max: true, max: 16 },
    { token: 'size_mode', label: 'Output size mode', kind: 'combo', default_raw_json: '"follow_reference"', options_json: '["follow_reference","custom"]', option_labels: { follow_reference: 'Follow ref 1 aspect/size', custom: 'Custom aspect ratio' } },
    { token: 'expand_prompt', label: 'LLM prompt expand (9B)', kind: 'bool', default_raw_json: 'true' },
  ];
}

async function refreshPanelModels(doRender = true) {
  try {
    const res = await api('/api/v1/models');
    if (Array.isArray(res)) S.models = res;
    else if (res && Array.isArray(res.models)) S.models = res.models;
  } catch {}
  if (doRender && P.open) renderImagePanel({ keepFocus: false });
  return S.models || [];
}

function panelBaseZ() {
  const el = document.getElementById('cv-imgpanel');
  return (el && Number(el.style.zIndex)) || 950;
}

async function openWorkflowLibraryForPanel() {
  const m = await import('./pod_workflows_ui.js');
  const wid = isPodWfModel() ? P.model.slice(6) : '';
  m.openWorkflowLibraryModal({
    projectId: S.projectId,
    highlightId: wid,
    openModelsFor: wid,
    zIndex: panelBaseZ() + 200,
    onSaved: async () => { await refreshPanelModels(false); if (P.open) renderImagePanel({ keepFocus: false }); },
    onClose: () => { if (P.open) renderImagePanel({ keepFocus: true }); },
  });
}

function podLoraFamilyFor(id = P.model) {
  if (id === 'h3-pod-image') return 'h3image';
  if (id === 'h3-pod-image-edit') return 'h3image';
  if (id === 'ltx-pod-video') return 'ltx';
  return 'h3';
}

let listenersInit = false;
let posRaf = 0;
let activeRefPicker = null;
let mention = null; // { start, query, idx, items }
let styleRefCache = '';

function lsGet(k, def) {
  try { return localStorage.getItem(k) || def; } catch { return def; }
}

export function isImagePanelOpen() { return P.open; }
export function imagePanelAnchorId() { return P.open ? P.anchorNodeId : ''; }

function panelEl() {
  const shell = document.getElementById('canvas-shell');
  if (!shell) return null;
  let el = document.getElementById('cv-imgpanel');
  if (!el || el.parentElement !== shell) {
    if (!el) el = document.createElement('div');
    el.id = 'cv-imgpanel';
    el.className = 'cs-ig-panel';
    el.dataset.stopDrag = '1';
    shell.appendChild(el);
  }
  bindPanelRefDrop(el);
  return el;
}

function bindPanelRefDrop(panel) {
  if (!panel || panel._flkRefDropBound) return;
  panel._flkRefDropBound = true;
  panel.addEventListener('dragover', e => {
    if (!e.dataTransfer || !Array.from(e.dataTransfer.types || []).includes('Files')) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'copy';
    const ov = document.getElementById('cv-drop-overlay');
    if (ov) ov.style.display = 'none';
    panel.style.outline = '2px dashed #7c5cff';
    panel.style.outlineOffset = '-3px';
  });
  panel.addEventListener('dragleave', e => {
    if (!e.relatedTarget || !panel.contains(e.relatedTarget)) panel.style.outline = '';
  });
  panel.addEventListener('drop', async e => {
    if (!e.dataTransfer || !e.dataTransfer.files || !e.dataTransfer.files.length) return;
    e.preventDefault();
    e.stopPropagation();
    panel.style.outline = '';
    const all = Array.from(e.dataTransfer.files);
    const imgs = all.filter(f => (f.type || '').startsWith('image/') || /\.(png|jpe?g|webp|gif)$/i.test(f.name || ''));
    if (!imgs.length) { toast('Drop image files to attach them as reference images', true); return; }
    if (!ensureRefCapableModelForRefs()) return;
    const objs = [];
    for (const f of imgs.slice(0, 16)) {
      try {
        const b64 = await readFileAsB64(f);
        const up = await api('/api/v1/uploads', 'POST', { filename: f.name, data_b64: b64 });
        if (up && up.url) objs.push({ path: up.url, role: 'reference', img: up.url, title: f.name });
      } catch (err) { toast(`${f.name}: ${err.message || 'upload failed'}`, true, 4200); }
    }
    if (objs.length) await addRefsToImagePanel(objs, { wire: false });
  });
}

function safeParams(g) {
  try { return (g && g.params_json) ? (JSON.parse(g.params_json) || {}) : {}; } catch { return {}; }
}

function supportedResolutions(m) {
  if (!m || !m.supports_resolution) {
    const one = String((m && m.resolutions) || '1k').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
    return one.length ? one : ['1k'];
  }
  const list = String(m.resolutions || '1k,2k').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
  return list.length ? list : ['1k'];
}

function normalizeResolution() {
  const m = modelInfo(P.model);
  const opts = supportedResolutions(m);
  if (!opts.includes(String(P.resolution || '').toLowerCase())) P.resolution = opts[0] || '1k';
  else P.resolution = String(P.resolution).toLowerCase();
}

function availableFrameModels() {
  return modelsForKind('frame').filter(m => m.available);
}

export function defaultPanelModelId(isEdit = false) {
  const avail = availableFrameModels();
  const findAvail = id => avail.find(m => m.id === id);
  if (isEdit) {
    const pick = findAvail('p-image-edit') || findAvail('qwen-image-edit-2511') || findAvail('seedream-v4-edit')
      || avail.find(m => m.supports_edit) || avail[0];
    return pick ? pick.id : 'p-image-edit';
  }
  const pick = findAvail('black-forest-labs-flux-1-schnell') || findAvail('studio_concept') || avail[0];
  return pick ? pick.id : 'studio_concept';
}

function ensureUsableModel(preferredId, isEdit) {
  const m = preferredId ? modelInfo(preferredId) : null;
  if (m && m.available && (isEdit ? m.supports_edit || m.kind === 'frame' : true)) {
    // In plain mode allow any available frame model (including edit-only T2I-edit models with hint)
    return m.id;
  }
  return defaultPanelModelId(isEdit);
}

function linkedPromptInfo(anchorId) {
  const edge = CV.edges.find(e => {
    if (e.dst_id !== anchorId || e.role !== 'prompt') return false;
    const s = CV.nodes.get(e.src_id);
    return s && s.kind === 'text_note';
  }) || null;
  const note = edge ? (CV.nodes.get(edge.src_id) || null) : null;
  return { edge: note ? edge : null, note: note || null };
}

function refFromNode(n, role = 'reference') {
  return { node_id: n.id, role, img: imageUrlForNode(n), title: nodeDisplayTitle(n) };
}

function refFromKey(key, lookupMap) {
  if (lookupMap && lookupMap.has(key)) {
    const item = lookupMap.get(key);
    if (item.node_id || key.startsWith('/media/')) {
      return key.startsWith('/media/')
        ? { path: item.key || key, role: 'reference', img: item.img || key, title: item.title || 'Asset' }
        : { node_id: key, role: 'reference', img: item.img || '', title: item.title || key };
    }
  }
  if (key.startsWith('/media/')) {
    const clean = key.split('/').pop() || 'image';
    return { path: key, role: 'reference', img: key, title: clean };
  }
  const n = CV.nodes.get(key);
  if (n) return refFromNode(n);
  return { node_id: key, role: 'reference', img: '', title: key };
}

function refsFromStageRefs(list) {
  const out = [];
  if (!Array.isArray(list)) return out;
  for (const r of list) {
    if (!r) continue;
    const key = r.node_id || r.path || '';
    if (!key) continue;
    if (P.fixedBase && key === P.sourceNodeId) continue;
    const base = refFromKey(key, null);
    out.push({ ...base, role: r.role || 'reference' });
  }
  return out;
}

function buildLookupMap() {
  const map = new Map();
  for (const g of imageNodeGroups()) for (const it of (g.items || [])) map.set(it.key, it);
  return map;
}

function maxModelRefs(m = modelInfo(P.model)) {
  if (!m) return 0;
  const n = Number(m.max_identity_refs);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

function maxSelectableRefs() {
  const baseCount = (!isPodWfModel() && P.fixedBase && P.sourceNodeId) ? 1 : 0;
  return Math.max(0, maxModelRefs() - baseCount);
}

function refCountLabel() {
  const used = P.refs.length + ((P.fixedBase && P.sourceNodeId) ? 1 : 0);
  const m = modelInfo(P.model);
  const cap = m ? maxModelRefs(m) : 0;
  return `${used} of ${cap}`;
}

function refKeyOf(r) {
  return (r && (r.node_id || r.path)) || '';
}

export function isRefImageNode(n) {
  if (!n || n.kind === 'section' || n.kind === 'text_note' || n.kind === 'text_label') return false;
  return ['gen_frame', 'gen_image', 'image_ref', 'shot_card', 'character_card', 'location_card', 'prop_card'].includes(n.kind) && !!imageUrlForNode(n);
}

function edgeRoleToPanelRole(er) {
  const map = { identity: 'character', environment: 'scene', style: 'style', costume: 'outfit', composition: 'sketch', pose: 'pose', lighting: 'lighting', start_frame: 'base', edit_target: 'base' };
  return map[er] || 'reference';
}

function refCapForPanel() {
  if (isPodWfModel()) return Math.max(0, Number(modelInfo(P.model)?.max_identity_refs || 0) || 0);
  return maxModelRefs() > 0 ? Math.max(0, maxSelectableRefs()) : 16;
}

function computeWiredRefs() {
  const out = [];
  if (!P.open || !P.anchorNodeId || !Array.isArray(CV.edges)) return out;
  for (const e of CV.edges) {
    if (e.dst_id !== P.anchorNodeId || e.role === 'prompt') continue;
    const src = CV.nodes.get(e.src_id);
    if (!src || src.id === P.anchorNodeId || !isRefImageNode(src)) continue;
    const wireKey = `${e.id}:${src.id}`;
    if (P.suppressedWired.includes(wireKey)) continue;
    const img = imageUrlForNode(src);
    out.push({ node_id: src.id, role: edgeRoleToPanelRole(e.role), img, title: nodeDisplayTitle(src), wired: true, edgeId: e.id, wireKey });
  }
  return out;
}

function mergedRefsWithWired(baseRefs) {
  const out = [];
  const seen = new Set();
  for (const r of (baseRefs || [])) {
    if (r.wired) continue;
    const k = refKeyOf(r);
    if (!k || seen.has(k)) continue;
    if (P.fixedBase && P.sourceNodeId && k === P.sourceNodeId) continue;
    seen.add(k);
    out.push(r);
  }
  for (const w of computeWiredRefs()) {
    const k = refKeyOf(w);
    if (!k || seen.has(k)) continue;
    seen.add(k);
    out.push(w);
  }
  const cap = refCapForPanel();
  return out.slice(0, cap);
}

function refListSig(list) {
  return (list || []).map(r => `${refKeyOf(r)}|${r.role}|${r.wired ? 1 : 0}|${r.img || ''}`).join(';');
}

export function syncImagePanelWiredRefs() {
  if (!P.open || !P.anchorNodeId) return;
  const next = mergedRefsWithWired(P.refs);
  if (refListSig(next) !== refListSig(P.refs)) {
    P.refs = next;
    renderImagePanel({ keepFocus: true });
  }
}

function ensureRefCapableModelForRefs() {
  const cur = modelInfo(P.model);
  if (isPodWfModel()) {
    const cap = Math.max(0, Number(cur && cur.max_identity_refs || 0) || 0);
    if (cap > 0) return true;
    toast('This custom workflow has no reference image slots — bind slots via Manage workflows…', true, 4200);
    return false;
  }
  if (maxModelRefs(cur) > 0) return true;
  let avail = [];
  try { avail = availableFrameModels() || []; } catch { avail = []; }
  const usable = avail.filter(m => m && m.supports_edit && Number(m.max_identity_refs || 0) > 0);
  const preferred = ['qwen-image-edit-2511', 'p-image-edit', 'seedream-v4-edit', 'gpt-image-2.6-flare']
    .map(id => usable.find(m => m.id === id)).filter(Boolean);
  const sameProv = cur ? usable.find(m => m.provider === cur.provider) : null;
  const pick = sameProv || preferred[0] || usable[0] || null;
  if (pick) {
    P.model = pick.id;
    try { normalizeResolution(); } catch {}
    toast(`Switched to ${pick.label || pick.id} — previous model takes no reference images`, false, 4200);
    return true;
  }
  if (cur) toast(`${cur.label || cur.id} does not use reference images — choose an Edit model to use attached images`, true, 4200);
  return false;
}

export async function addRefsToImagePanel(items, opts = {}) {
  if (!P.open) {
    if (!opts.silent) toast('Open an image generation node panel first, then add references', true);
    return false;
  }
  if (!items || !items.length) return false;
  if (!ensureRefCapableModelForRefs()) return false;
  const cap = refCapForPanel();
  const seen = new Set(P.refs.map(refKeyOf).filter(Boolean));
  let addedCount = 0;
  let hitCap = false;
  const addedNodeIds = [];
  for (const it of items) {
    if (P.refs.length >= cap) { hitCap = true; break; }
    let obj = null;
    if (typeof it === 'string') {
      const n = CV.nodes.get(it);
      if (!n || !imageUrlForNode(n)) continue;
      obj = { ...refFromNode(n), role: opts.role || 'reference' };
    } else if (it && typeof it === 'object') {
      const key = it.node_id || it.path || '';
      if (!key) continue;
      const n = it.node_id ? CV.nodes.get(it.node_id) : null;
      obj = { node_id: it.node_id || '', path: it.path || '', role: it.role || opts.role || 'reference', img: it.img || (n ? imageUrlForNode(n) : '') || it.path || '', title: it.title || (n ? nodeDisplayTitle(n) : 'Reference') };
    }
    if (!obj) continue;
    const k = refKeyOf(obj);
    if (!k || seen.has(k)) continue;
    if (P.fixedBase && P.sourceNodeId && k === P.sourceNodeId) continue;
    seen.add(k);
    P.refs.push(obj);
    addedCount += 1;
    if (obj.node_id) addedNodeIds.push(obj.node_id);
  }
  P.suppressedWired = P.suppressedWired.filter(k => !addedNodeIds.includes(String(k.split(':')[1] || '')));

  const anchor = P.anchorNodeId ? CV.nodes.get(P.anchorNodeId) : null;
  if (opts.wire !== false && anchor && addedNodeIds.length) {
    const ops = [];
    for (const nid of addedNodeIds) {
      const sn = CV.nodes.get(nid);
      if (!sn || sn.canvas_id !== anchor.canvas_id || sn.id === anchor.id) continue;
      if (CV.edges.some(ed => ed.src_id === nid && ed.dst_id === anchor.id && ed.role !== 'prompt')) continue;
      ops.push({ op: 'edge_add', src_id: nid, dst_id: anchor.id, role: 'identity' });
    }
    if (ops.length) {
      try { await runBatch(anchor.canvas_id, ops); } catch {}
    }
    P.refs = mergedRefsWithWired(P.refs);
  }
  if (hitCap && isPodWfModel()) toast(`This custom workflow takes up to ${cap} reference image(s)`, false, 3600);
  if (addedCount > 0) {
    renderImagePanel({ keepFocus: true });
    if (opts.toast !== false) toast(`Added ${addedCount} reference image(s) to generation node`);
  }
  return addedCount > 0;
}

function openRefChipRoleMenu(idx, anchorEl) {
  const r = P.refs[idx];
  if (!r || !anchorEl) return;
  const roles = [
    ['reference', 'Reference (general)'], ['character', 'Character / identity'], ['scene', 'Scene / environment'],
    ['style', 'Style reference'], ['pose', 'Pose reference'], ['sketch', 'Composition / sketch'],
    ['outfit', 'Costume / outfit'], ['lighting', 'Lighting reference'], ['base', 'Base / edit source'],
  ];
  const items = roles.map(([rv, label]) => ({
    label, icon: 'image', right: r.role === rv ? '✓' : '',
    action: () => { if (P.refs[idx]) { P.refs[idx].role = rv; renderImagePanel({ keepFocus: true }); } },
  }));
  if (r.wired && r.edgeId) {
    const eid = r.edgeId;
    items.push({ divider: true });
    items.push({
      label: 'Disconnect wire & remove ref', icon: 'x',
      action: async () => {
        const an = P.anchorNodeId ? CV.nodes.get(P.anchorNodeId) : null;
        if (an) { try { await runBatch(an.canvas_id, [{ op: 'edge_del', id: eid }]); } catch {} }
        P.refs = P.refs.filter(x => x.edgeId !== eid);
        renderImagePanel({ keepFocus: true });
      },
    });
  }
  const rect = anchorEl.getBoundingClientRect();
  showExtMenu(rect.right + 6, rect.top, items);
}

export function positionImagePanel() {
  if (!P.open) return;
  const panel = document.getElementById('cv-imgpanel');
  const shell = document.getElementById('canvas-shell');
  const n = P.anchorNodeId ? CV.nodes.get(P.anchorNodeId) : null;
  if (!panel || !shell || !n || !isCanvasSurfaceTab()) {
    if (P.open) closeImagePanel();
    return;
  }
  const shW = shell.clientWidth || window.innerWidth;
  const shH = shell.clientHeight || window.innerHeight;
  const pw = panel.offsetWidth || 600;
  const ph = panel.offsetHeight || 400;
  const cam = S.canvasCam || { x: 0, y: 0, zoom: 1 };
  const z = cam.zoom || 1;
  const sx = (n.x - cam.x) * z;
  const sy = (n.y - cam.y) * z;
  const sw = n.w * z;
  const sh = n.h * z;

  let left = sx + sw - pw;
  if (left < 52) left = sx;
  left = Math.max(8, Math.min(left, shW - pw - 10));

  let top = sy + sh + 10;
  if (top + ph > shH - 10) {
    const above = sy - ph - 10;
    if (above >= 52) top = above;
    else top = Math.max(52, Math.min(top, shH - ph - 10));
  }
  panel.style.left = `${Math.round(left)}px`;
  panel.style.top = `${Math.round(top)}px`;
}

function startPosLoop() {
  if (posRaf) cancelAnimationFrame(posRaf);
  const tick = () => {
    if (!P.open) { posRaf = 0; return; }
    positionImagePanel();
    const now = Date.now();
    if (now - (P.wiredSyncAt || 0) > 1000) {
      P.wiredSyncAt = now;
      syncImagePanelWiredRefs();
    }
    posRaf = requestAnimationFrame(tick);
  };
  posRaf = requestAnimationFrame(tick);
}

export function closeImagePanel() {
  P.open = false;
  mention = null;
  if (posRaf) { cancelAnimationFrame(posRaf); posRaf = 0; }
  if (activeRefPicker) {
    try { activeRefPicker.close(); } catch {}
    activeRefPicker = null;
  }
  const el = document.getElementById('cv-imgpanel');
  if (el) { el.style.display = 'none'; el.innerHTML = ''; }
}

function projectStyleInfo() {
  const p = (S.bundle && S.bundle.project) || {};
  const hasStyle = !!(p.style_name || p.style_prompt);
  const label = p.style_name ? p.style_name : 'No style';
  let thumb = '';
  if (hasStyle) {
    const list = Array.isArray(S.styles) ? S.styles : [];
    const st = list.find(s => s.name === p.style_name && s.ref_path);
    if (st && st.ref_path) thumb = mediaUrl(st.ref_path);
    if (!thumb && styleRefCache) thumb = styleRefCache;
  }
  return { label, hasStyle, thumb };
}

function styleChipInnerHtml() {
  const st = projectStyleInfo();
  const dot = st.thumb
    ? `<img class="cs-ig-style-thumb" src="${esc(st.thumb)}" alt="" />`
    : `<span class="cs-ig-style-dot ${st.hasStyle ? 'has-style' : ''}"></span>`;
  return `${dot}<span class="cs-ig-style-name">${esc(st.label)}</span>`;
}

function lintTipsHtml(promptText) {
  const p = promptText || '';
  const tips = [];
  if (/\b(left|right)\b/i.test(p)) tips.push('Tip: Nano Banana can confuse left/right — try "side facing the window" or "edge near the character"');
  if (/\b(maybe|could be)\b/i.test(p)) tips.push('Avoid open-ended words like "maybe" or "could be" — state exactly what should be in frame.');
  if (/\bcinematic\b/i.test(p) && projectStyleInfo().hasStyle) tips.push('Style is pinned by project style — describe lighting/material details instead of "cinematic"');
  return tips.length ? `<div class="cs-ig-lint">${tips.slice(0, 2).map(t => `<div>${esc(t)}</div>`).join('')}</div>` : '';
}

function effectivePromptText() {
  const { note } = linkedPromptInfo(P.anchorNodeId);
  return note ? (note.body || P.prompt || '') : (P.prompt || '');
}

function isOpenAiPanel() {
  const m = modelInfo(P.model);
  return !!(m && (m.provider === 'openai' || m.pricing_mode === 'token_image'));
}

function workflowParamsHtml(m) {
  if (isH3PodImageEditModel()) {
    const merged = Object.assign({}, h3PodEditDefaults(), P.paramOverrides || {});
    const rows = h3PodEditParamSpecs().map(p => {
      const tok = String(p.token);
      const val = merged[tok];
      const lbl = esc(p.label);
      let ctrl = '';
      if (p.kind === 'num') {
        const mn = p.has_min ? ` min="${esc(p.min)}"` : '';
        const mx = p.has_max ? ` max="${esc(p.max)}"` : '';
        ctrl = `<input type="number" class="cs-ig-inp" step="any"${mn}${mx} value="${esc(val)}" data-ig-wf-param="${esc(tok)}" style="width:100%" />`;
      } else if (p.kind === 'bool') {
        ctrl = `<input type="checkbox" data-ig-wf-param="${esc(tok)}" ${(val === true || val === 'true') ? 'checked' : ''} />`;
      } else if (p.kind === 'combo') {
        const opts = JSON.parse(p.options_json || '[]');
        ctrl = `<select class="cs-ig-sel" data-ig-wf-param="${esc(tok)}" style="width:100%">${opts.map(o => `<option value="${esc(o)}" ${String(val) === String(o) ? 'selected' : ''}>${esc((p.option_labels && p.option_labels[o]) || o)}</option>`).join('')}</select>`;
      }
      return `<label style="display:flex;flex-direction:column;gap:3px;font-size:10.5px;font-weight:600;color:#374151;min-width:0">${lbl}${ctrl}</label>`;
    }).join('');
    return `<details open style="margin:6px 0;padding:7px 8px;background:#f7f8fb;border:1px solid #e3e7f0;border-radius:8px">
      <summary style="cursor:pointer;font-size:11.5px;font-weight:600;color:#374151">MiniMax H3 Image Edit parameters</summary>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(135px,1fr));gap:8px;margin-top:7px">${rows}</div>
      <div style="font-size:10px;color:#6b7280;margin-top:6px;line-height:1.4">Multiple refs: <b>Image 1</b> is the image edited (<code>&lt;Picture 1&gt;</code>), further refs map to <code>&lt;Picture 2&gt;</code>… Use tags like <code>&lt;Picture 1&gt;</code> in your edit prompt. LLM expand ON uses Qwen3.5 9B inside ComfyUI (lazy switch skips LLM when OFF). In Follow ref 1 mode output aspect/size follow scaled Image 1 (up to Max MP).</div>
    </details>`;
  }
  const specs = parseWfExtraParams(m);
  if (!isPodWfModel() || !specs.length) return '';
  const rows = specs.map(p => {
    const tok = String(p.token);
    const hasOv = Object.prototype.hasOwnProperty.call(P.paramOverrides || {}, tok);
    const val = hasOv ? P.paramOverrides[tok] : wfParamDefault(p);
    const niceLabels = { steps: 'Steps', cfg: 'CFG', denoise: 'Denoise' };
    const lblKey = String(p.label || tok);
    const label = esc(niceLabels[lblKey] || lblKey);
    let ctrl = '';
    if (p.kind === 'num') {
      const mn = p.has_min ? ` min="${esc(p.min)}"` : '';
      const mx = p.has_max ? ` max="${esc(p.max)}"` : '';
      ctrl = `<input type="number" class="cs-ig-inp" step="any"${mn}${mx} value="${esc(val)}" data-ig-wf-param="${esc(tok)}" style="width:100%" />`;
    } else if (p.kind === 'bool') {
      const checked = val === true || val === 'true';
      ctrl = `<input type="checkbox" data-ig-wf-param="${esc(tok)}" ${checked ? 'checked' : ''} />`;
    } else if (p.kind === 'combo') {
      let opts = [];
      try { const o = JSON.parse(p.options_json || '[]'); if (Array.isArray(o)) opts = o; } catch {}
      if (opts.length) {
        ctrl = `<select class="cs-ig-sel" data-ig-wf-param="${esc(tok)}" style="width:100%">${opts.map(o => `<option value="${esc(o)}" ${String(val) === String(o) ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>`;
      } else {
        ctrl = `<input type="text" class="cs-ig-inp" value="${esc(val)}" data-ig-wf-param="${esc(tok)}" style="width:100%" />`;
      }
    } else {
      ctrl = `<input type="text" class="cs-ig-inp" value="${esc(val)}" data-ig-wf-param="${esc(tok)}" style="width:100%" />`;
    }
    return `<label style="display:flex;flex-direction:column;gap:3px;font-size:10.5px;font-weight:600;color:#374151;min-width:0">${label}${ctrl}</label>`;
  }).join('');
  return `<details open style="margin:6px 0;padding:7px 8px;background:#f7f8fb;border:1px solid #e3e7f0;border-radius:8px">
    <summary style="cursor:pointer;font-size:11.5px;font-weight:600;color:#374151">Workflow parameters</summary>
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(135px,1fr));gap:8px;margin-top:7px">${rows}</div>
  </details>`;
}

function computeRunState() {
  const m = modelInfo(P.model);
  const promptless = !!(m && m.wf_has_prompt === false);
  const chainInfo = getGeneratorChainInfo(P.anchorNodeId);
  const chainActive = !!(chainInfo && chainInfo.active);
  const promptOk = promptless || chainActive || !!effectivePromptText().trim();
  const paramCheck = isPodWfModel() ? validateWfParamOverrides(parseWfExtraParams(m), P.paramOverrides) : (isH3PodImageEditModel() ? validateWfParamOverrides(h3PodEditParamSpecs(), Object.assign({}, h3PodEditDefaults(), P.paramOverrides || {})) : { ok: true });
  const hasBase = !!(P.sourceNodeId || P.anchorNodeId);
  const baseRefCount = (P.fixedBase && P.sourceNodeId) ? 1 : 0;
  const effRefs = P.refs.length + baseRefCount;
  let disabled = false;
  let reason = '';
  if (!m || !m.available) {
    disabled = true;
    if (m && m.provider === 'openai') reason = 'Save your OpenAI API key in Settings to run this model';
    else if (m && m.provider === 'runpod_pod') reason = m.id === 'ltx-pod-video' ? 'Enable RunPod Pod and save RunPod + Hugging Face tokens in Settings' : 'Enable RunPod Pod and save your RunPod API key in Settings';
    else reason = m && m.provider === 'runpod' ? 'Save your RunPod API key in Settings to run this model' : 'Model unavailable — pick an available model';
  } else if (!paramCheck.ok) {
    disabled = true; reason = paramCheck.error;
  } else if (isPodWfModel()) {
    const minRefs = Number(m.wf_min_image_refs || 0);
    const maxRefs = Number(m.max_identity_refs || 0);
    const pwfRefs = P.refs.length;
    if (pwfRefs < minRefs) { disabled = true; reason = 'Attach at least ' + minRefs + ' reference image(s) — workflow needs ' + minRefs; }
    else if (maxRefs >= 0 && pwfRefs > maxRefs) { disabled = true; reason = 'This workflow takes at most ' + maxRefs + ' reference image(s)'; }
    else if (!promptOk) { disabled = true; reason = 'Write a prompt first'; }
  } else if (P.editMode) {
    if (m.provider === 'local') {
      disabled = true; reason = 'Local preview cannot edit images — choose a RunPod Edit model (add RunPod key in Settings)';
    } else if (!isPodWfModel() && (m.supports_edit === false || Number(m.max_identity_refs || 0) === 0)) {
      disabled = true; reason = 'Pick an Edit model — this text-to-image model cannot edit images';
    } else if (!promptOk) {
      disabled = true; reason = 'Describe what to change first';
    } else if (P.editMode !== 'character_ref' && !hasBase) {
      disabled = true; reason = 'Connect or select one source image first';
    }
  } else {
    if (!promptOk) { disabled = true; reason = 'Write a prompt first'; }
    else if (m.supports_t2i === false && effRefs === 0 && !isPodWfModel()) { disabled = true; reason = 'Attach at least one reference image for this edit model'; }
  }
  const [w, h] = m && m.pricing_mode === 'token_image' ? openaiSizeDimsJs(P.ratio, P.resolution) : ratioDimsForResolution(P.ratio, P.resolution);
  const micros = m ? estimateModelCostMicros(m, {
    resolution: P.resolution, width: w, height: h, aspect_ratio: P.ratio,
    quality: P.quality || 'medium', promptLength: (effectivePromptText() || '').length, refCount: P.refs.length,
  }) : 0;
  const totalMicros = micros * (P.count || 1);
  let costLabel;
  if (m && m.provider === 'local') costLabel = 'Free';
  else if (m && (m.pricing_mode === 'hourly_pod' || m.pricing_mode === 'token_image')) costLabel = '~' + formatMoneyMicros(totalMicros) + ' est';
  else costLabel = formatUsdMicros(totalMicros, m ? m.provider : '');
  return { disabled, reason, costLabel, m, effRefs, w, h };
}

function modeBadgeText() {
  if (P.panelTitle) return P.panelTitle;
  if (P.editMode === 'edit') return 'Edit & Merge';
  if (P.editMode === 'style') return 'Change Style';
  if (P.editMode === 'character_ref') return 'Character Reference';
  if (P.editMode === 'camera_angle') return 'Camera Control';
  return '';
}

function renderRefChipsHtml() {
  const parts = [];
  if (P.fixedBase && P.sourceNodeId) {
    const bn = CV.nodes.get(P.sourceNodeId);
    const bimg = bn ? imageUrlForNode(bn) : '';
    const btitle = bn ? nodeDisplayTitle(bn) : 'Base image';
    parts.push(`<div class="cs-ig-ref-chip base" title="${esc(btitle)} (base image)">
      ${bimg ? `<img src="${esc(bimg)}" alt="" />` : `<span class="cs-ig-ref-fallback">${icon('image', 18)}</span>`}
      <span class="cs-ig-base-tag">Base</span>
    </div>`);
  }
  const shortRole = { reference: 'Ref', character: 'Char', scene: 'Scene', style: 'Style', pose: 'Pose', sketch: 'Comp', outfit: 'Outfit', lighting: 'Light', base: 'Base' };
  P.refs.forEach((r, i) => {
    parts.push(`<div class="cs-ig-ref-chip" data-ig-ref-idx="${i}" title="${esc(r.title || 'Reference')} — click to change reference role${r.wired ? ' (auto-inserted from wire)' : ''}" style="cursor:pointer">
      ${r.img ? `<img src="${esc(mediaUrl(r.img))}" alt="" />` : `<span class="cs-ig-ref-fallback">${icon('image', 18)}</span>`}
      <button type="button" class="cs-ig-ref-x" data-ig-remove-ref="${i}" title="Remove reference">×</button>
      <span class="cs-ig-ref-role-tag" style="position:absolute;left:2px;bottom:2px;font-size:9px;line-height:1.2;padding:1px 4px;border-radius:4px;background:rgba(255,255,255,.92);color:#374151;font-weight:600;pointer-events:none">${esc(shortRole[r.role] || 'Ref')}${r.wired ? '·W' : ''}</span>
    </div>`);
  });
  parts.push(`<button type="button" class="cs-ig-ref-add" data-ig-act="add-ref" title="Pick reference images from canvas or library">
    <span class="cs-ig-ref-plus">+</span><span>Optional</span>
  </button>`);
  return parts.join('');
}

function effectivePanelShotId() {
  return P.shotUnlinked ? '' : (P.shotId || '');
}

function nanoBanana2Model() {
  const m = (S.models || []).find(x => x && x.id === 'google-nano-banana-2-edit') || modelInfo('google-nano-banana-2-edit');
  return (m && m.available) ? m : null;
}

function shotSceneLabel(sceneId) {
  const sc = (S.sceneTiles || []).map(x => x.row || x).find(s => s.id === sceneId)
    || CV.bundles.map(b => b.scene).find(s => s && s.id === sceneId);
  return sc ? `Scene ${sc.scene_num}` : 'Scene';
}

function shotLinkBarHtml() {
  const sid = effectivePanelShotId();
  const sv = sid ? (CV.shots.get(sid) || null) : null;
  const r = sv ? (sv.row || sv) : null;
  const linkedTitle = sid ? (r && r.shot_number !== undefined && r.shot_number !== '' ? `Shot ${r.shot_number}` : 'Linked shot') : '';
  const preKey = `${sid}|${P.model}|${P.refs.length}|${(P.fixedBase && P.sourceNodeId) ? 1 : 0}`;
  const preHtml = (P.preflight && P.preflight._key === preKey && P.preflight.fits === false && P.preflight.message)
    ? `<div style="margin-top:6px;padding:6px 8px;border-radius:6px;background:#fff7ed;border:1px solid #fed7aa;color:#9a3412;font-size:11px;display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap"><span>${esc(P.preflight.message)}</span>${nanoBanana2Model() ? '<button type="button" class="cs-ig-pill-btn" data-ig-act="use-nano-banana" style="font-size:10.5px">Use Google Nano Banana 2</button>' : ''}</div>` : '';
  const noticeHtml = P.lastNotice
    ? `<div style="margin-top:6px;padding:6px 8px;border-radius:6px;background:#eff6ff;border:1px solid #bfdbfe;color:#1e3a8a;font-size:11px;display:flex;align-items:flex-start;justify-content:space-between;gap:8px"><span>${esc(P.lastNotice)}</span><button type="button" data-ig-act="dismiss-notice" title="Dismiss notice" style="border:none;background:none;color:#1e40af;cursor:pointer;font-size:14px;line-height:1">×</button></div>` : '';
  const errWfBtn = P.inlineError && (P.inlineErrorAction === 'manage-wf' || ['workflow_models_unresolved', 'workflow_input_missing', 'workflow_refs_too_many', 'workflow_refs_unfit'].includes(P.inlineError.code));
  const errHtml = P.inlineError
    ? `<div style="margin-top:6px;padding:7px 9px;border-radius:6px;background:#fef2f2;border:1px solid #fecaca;color:#991b1b;font-size:11.5px"><div>${esc(P.inlineError.message || 'Generation failed')}</div>${P.inlineError.code === 'identity_refs_unfit' && nanoBanana2Model() ? '<button type="button" class="cs-ig-pill-btn" data-ig-act="use-nano-banana" style="margin-top:6px;font-size:11px">Use Google Nano Banana 2</button>' : ''}${errWfBtn ? '<button type="button" class="cs-ig-pill-btn" data-ig-act="manage-wf" style="margin-top:6px;margin-left:6px;font-size:11px">Open Workflow library</button>' : ''}</div>` : '';
  return `<div class="cs-ig-shot-link-bar" style="margin-bottom:8px;padding:7px 9px;border-radius:7px;background:#f8fafc;border:1px solid #e5e7eb">
    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
      ${sid ? `<div style="min-width:0"><div style="font-size:11.5px;font-weight:600;color:#1f2937">${r ? `Linked to Shot ${esc(String(r.shot_number))}` : esc(linkedTitle)}</div><div style="font-size:10px;color:#6b7280">Result &amp; selected take feed Storyboard</div></div>
        <div style="display:flex;gap:5px"><button type="button" class="cs-ig-pill-btn" data-ig-act="open-linked-shot" style="font-size:10.5px">Open shot</button><button type="button" class="cs-ig-pill-btn" data-ig-act="unlink-shot" style="font-size:10.5px">Unlink</button></div>`
        : `<span style="font-size:10.5px;color:#6b7280">Loose generation — not linked to a shot</span><button type="button" class="cs-ig-pill-btn" data-ig-act="pick-shot-link" style="font-size:10.5px">Link to shot…</button>`}
    </div>
    <div id="cs-ig-preflight-host">${preHtml}</div>
    ${noticeHtml}${errHtml}
  </div>`;
}

let directorPrefsPromise = null;
function ensureDirectorPrefsLoaded() {
  if (S.directorPrefs) return Promise.resolve(S.directorPrefs);
  if (directorPrefsPromise) return directorPrefsPromise;
  if (!S.projectId) return Promise.resolve(null);
  directorPrefsPromise = api(`/api/v1/projects/${encodeURIComponent(S.projectId)}/director-prefs`)
    .then(res => { if (!S.directorPrefs && res) S.directorPrefs = res; return S.directorPrefs || res; })
    .catch(() => null)
    .finally(() => { directorPrefsPromise = null; });
  return directorPrefsPromise;
}

let preflightSeq = 0;
let preflightTimer = null;
function scheduleShotRefPreflight() {
  const sid = effectivePanelShotId();
  const refsCount = P.refs.length + ((P.fixedBase && P.sourceNodeId) ? 1 : 0);
  const key = `${sid}|${P.model}|${refsCount}`;
  const seq = ++preflightSeq;
  if (preflightTimer) clearTimeout(preflightTimer);
  if (!sid || !S.projectId) {
    P.preflight = null;
    const host = document.getElementById('cs-ig-preflight-host');
    if (host) host.innerHTML = '';
    return;
  }
  if (P.preflight && P.preflight._key === key) return;
  preflightTimer = setTimeout(async () => {
    try {
      const res = await api('/api/v1/generations/preflight-refs', 'POST', {
        shot_id: sid, model: P.model, kind: 'frame', refs_count: refsCount,
        scene_id: (CV.nodes.get(P.anchorNodeId) || {}).scene_id || S.activeSceneId || '',
      });
      if (seq !== preflightSeq || !P.open || effectivePanelShotId() !== sid) return;
      P.preflight = Object.assign({ _key: key }, res || {});
      const host = document.getElementById('cs-ig-preflight-host');
      if (host) {
        const showBtn = res && res.fits === false && nanoBanana2Model();
        host.innerHTML = (res && res.fits === false && res.message)
          ? `<div style="margin-top:6px;padding:6px 8px;border-radius:6px;background:#fff7ed;border:1px solid #fed7aa;color:#9a3412;font-size:11px;display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap"><span>${esc(res.message)}</span>${showBtn ? '<button type="button" class="cs-ig-pill-btn" data-ig-act="use-nano-banana" style="font-size:10.5px">Use Google Nano Banana 2</button>' : ''}</div>` : '';
      }
    } catch {}
  }, 180);
}

function panelRunButtonLabel() {
  const chainInfo = getGeneratorChainInfo(P.anchorNodeId);
  const chainActive = !!(chainInfo && chainInfo.active);
  if (!P.autoRefine || chainActive) return 'Generate Image';
  return P.refineStage === 'refined' ? 'Generate Image (2 of 2)' : 'Refine prompt (1 of 2)';
}

function refineBtnLabel() {
  return P.refineStage === 'refining' ? 'Refining…' : '✨ Refine';
}

function autoRefineStorageKey() { return `cv_auto_refine_${S.projectId || ''}`; }

function autoRefineInitial(prefs) {
  try {
    const v = localStorage.getItem(autoRefineStorageKey());
    if (v === '1') return true;
    if (v === '0') return false;
  } catch {}
  return prefs ? prefs.auto_refine_before_generate === true : false;
}

function syncAutoRefineDom() {
  const panel = document.getElementById('cv-imgpanel');
  if (!panel) return;
  panel.querySelectorAll('[data-ig-act="toggle-auto-refine"]').forEach(b => {
    b.classList.toggle('on', !!P.autoRefine);
    b.setAttribute('aria-checked', P.autoRefine ? 'true' : 'false');
  });
  panel.querySelectorAll('[data-ig-change="autoRefine"]').forEach(c => { c.checked = !!P.autoRefine; });
  const st = panel.querySelector('.cs-ig-refine-sw-status');
  if (st) {
    st.textContent = P.autoRefine
      ? (P.refineStage === 'refined' ? '· Refined ✓ — next click generates' : '· 1st click refines, 2nd generates')
      : '· Generates directly';
  }
  const rb = panel.querySelector('[data-ig-act="refine"]');
  if (rb) {
    rb.disabled = !!P.running;
    rb.style.opacity = P.running ? '.55' : '';
    rb.textContent = refineBtnLabel();
  }
}

function setAutoRefineSwitch(on) {
  const val = !!on;
  P.autoRefine = val;
  P.autoRefineTouched = true;
  if (!val && P.refineStage !== 'refining') P.refineStage = 'idle';
  try { localStorage.setItem(autoRefineStorageKey(), val ? '1' : '0'); } catch {}
  if (S.directorPrefs) S.directorPrefs = Object.assign({}, S.directorPrefs, { auto_refine_before_generate: val });
  if (P.inlineBar && P.inlineBar.mode === 'refined') {
    P.inlineBar = { mode: 'refined', text: P.inlineBar.text.replace(/then click Generate Image(?: \(2 of 2\))?\.?/, val ? 'then click Generate Image (2 of 2).' : 'then click Generate Image.') };
    updateInlineBarOnly();
  }
  syncAutoRefineDom();
  updateRunAndLintOnly();
  if (S.projectId) {
    const body = Object.assign({}, S.directorPrefs || {}, { auto_refine_before_generate: val });
    api(`/api/v1/projects/${encodeURIComponent(S.projectId)}/director-prefs`, 'POST', body)
      .then(saved => { if (saved && S.directorPrefs) S.directorPrefs = saved; })
      .catch(() => { toast('Refine switch saved on this browser (preference sync failed)', false, 2600); });
  }
}

export function renderImagePanel(opts = {}) {
  if (!P.open) return;
  const panel = panelEl();
  if (!panel) { P.open = false; return; }

  const keepFocus = opts.keepFocus !== false;
  const ae = document.activeElement;
  let focusKey = '', selStart = null, selEnd = null;
  if (keepFocus && ae && panel.contains(ae)) {
    focusKey = ae.id || (ae.dataset && (ae.dataset.igWfParam !== undefined ? `wf:${ae.dataset.igWfParam}` : (ae.dataset.igChange || ae.dataset.igInput || ae.dataset.igAct))) || '';
    if (ae.tagName === 'TEXTAREA' || ae.tagName === 'INPUT') {
      try { selStart = ae.selectionStart; selEnd = ae.selectionEnd; } catch {}
    }
  }

  const m = modelInfo(P.model);
  const { edge: linkedEdge, note: linkedNote } = linkedPromptInfo(P.anchorNodeId);
  const rs = computeRunState();
  const maxRefs = maxModelRefs(m);
  const baseOffset = (P.fixedBase && P.sourceNodeId) ? 1 : 0;
  const atCap = P.refs.length + baseOffset >= maxRefs;
  const badge = modeBadgeText();
  const placeholder = linkedEdge ? 'Prompt from connected text note — edits sync to the note…' : P.promptPlaceholder;
  const promptVal = linkedNote ? (noteText(linkedNote)) : P.prompt;

  const resOpts = supportedResolutions(m);
  const isOpenAi = !!(m && (m.provider === 'openai' || m.pricing_mode === 'token_image'));
  const isPodModel = !!(m && m.provider === 'runpod_pod' && !isPodWfModel());
  const promptlessWf = !!(m && m.wf_has_prompt === false);
  const sizeFixedWf = !!(isPodWfModel(m) && m.wf_size_bound === false);
  const sizeFixedTitle = 'Width/height is fixed in this workflow (size not bound) — use Edit bindings in Workflow library to bind size';
  if (P.background === 'transparent') P.format = 'png';
  const fmtOpts = isOpenAi || String((m && m.formats) || '').includes('webp')
    ? [['png', 'PNG'], ['jpeg', 'JPEG'], ['webp', 'WebP']]
    : [['png', 'PNG'], ['jpeg', 'JPG']];
  const oaQualityOpts = [['low', 'Low · draft'], ['medium', 'Medium · standard'], ['high', 'High'], ['xhigh', 'Extra high (costs ~2× high)'], ['max', 'Max · best detail (priciest)']];
  const oaComplexityOpts = [['low', 'Low · focused edit'], ['medium', 'Medium'], ['high', 'High · complex layout']];
  const oaBgOpts = [['auto', 'Auto'], ['transparent', 'Transparent (PNG)'], ['opaque', 'Opaque']];

  const hints = [];
  if (maxRefs === 0 && !isPodWfModel()) {
    hints.push(`<div class="cs-ig-noref-note"><span>This text-to-image model doesn't use reference images</span> <button type="button" data-ig-act="use-edit-model">Use an Edit model</button></div>`);
  }
  if (P.editMode && !isPodWfModel(m) && m && m.available && m.provider !== 'local' && m.supports_edit === false) {
    hints.push(`<div class="cs-ig-inline-hint">Pick an Edit model to apply this edit.</div>`);
  } else if (P.editMode && m && (m.provider === 'local' || !m.available)) {
    hints.push(`<div class="cs-ig-inline-hint">Image editing runs on RunPod Public Endpoints — add your RunPod API key in Settings and choose a RunPod Edit model.</div>`);
  }

  panel.innerHTML = `
    <div class="cs-ig-head" data-stop-drag="1">
      <div class="cs-ig-head-row">
        <select id="cs-ig-model" class="cs-ig-sel cs-ig-model" data-ig-change="model" title="Generation model">${modelOptionsHtmlRich(modelsForKind('frame').map(m => ({ ...m, label: String(m.label || m.id).replace(/\s*\(RunPod Public\)\s*/g, '') })), P.model, { kind: 'frame', allowLocal: true })}</select>
        ${isPodWfModel(m) && resOpts.length <= 1 ? '' : `<select class="cs-ig-sel cs-ig-res" data-ig-change="resolution" title="Resolution">
          ${resOpts.map(r => {
            const lbl = isOpenAi ? `${r.toUpperCase()} · ${openaiSizeDimsJs(P.ratio, r).join('×')}` : r.toUpperCase();
            return `<option value="${esc(r)}" ${P.resolution === r ? 'selected' : ''}>${esc(lbl)}</option>`;
          }).join('')}
        </select>`}
        <select class="cs-ig-sel cs-ig-fmt" data-ig-change="format" title="Image format">
          ${fmtOpts.map(([v, l]) => `<option value="${v}" ${P.format === v ? 'selected' : ''} ${P.background === 'transparent' && v !== 'png' ? 'disabled' : ''}>${l}</option>`).join('')}
        </select>
        <button type="button" class="cs-ig-icon-btn ${P.showGear ? 'active' : ''}" data-ig-act="gear" title="Advanced: Seed, negative prompt & 2-step refine option">${icon('settings', 15)}</button>
        <button type="button" class="cs-ig-icon-btn" data-ig-act="close" title="Close panel">${icon('x', 16)}</button>
      </div>
      <div style="display:flex;align-items:center;gap:14px;margin:4px 0 0;font-size:11px">
        <button type="button" data-ig-act="import-wf" style="border:none;background:transparent;color:#2563eb;padding:0;cursor:pointer;font-size:11px;text-decoration:underline">Import ComfyUI workflow…</button>
        <button type="button" data-ig-act="manage-wf" style="border:none;background:transparent;color:#2563eb;padding:0;cursor:pointer;font-size:11px;text-decoration:underline">Manage workflows…</button>
      </div>
      ${badge ? `<div class="cs-ig-subhead"><span class="cs-ig-mode-pill">${esc(badge)}</span><span class="cs-ig-subhead-model">${m ? esc(String(m.label).replace(/\s*\(RunPod Public\)\s*/g, '')) : ''}</span></div>` : ''}
      <div class="cs-ig-gear-row" style="display:${P.showGear ? 'flex' : 'none'}">
        ${m && m.supports_seed === false
          ? '<span class="cs-ig-neg-off" style="font-size:11px;color:#6a6e77" title="OpenAI GPT Image 2.6 does not support seed">Seed not used by this model</span>'
          : `<label>Seed <input type="number" class="cs-ig-inp cs-ig-seed" data-ig-input="seed" value="${esc(P.seed)}" title="Seed (-1 = random)" /></label>`}
        ${m && m.supports_negative === false ? '<span class="cs-ig-neg-off" style="font-size:11px;color:#6a6e77">Negative prompt not used by this model</span>' : `<label class="cs-ig-neg-lbl">Negative <input type="text" class="cs-ig-inp cs-ig-neg" data-ig-input="negative" value="${esc(P.negativePrompt)}" placeholder="Negative prompt…" /></label>`}
        <label style="font-size:10.5px;color:#374151;cursor:pointer" title="When enabled, first click refines the prompt and second click generates"><input type="checkbox" data-ig-change="autoRefine" ${P.autoRefine ? 'checked' : ''} /> Refine before generating (2-step)</label>
      </div>
    </div>
    <div class="cs-ig-body" data-stop-drag="1">
      ${shotLinkBarHtml()}
      <div class="cs-ig-refs-line">
        <span class="cs-ig-refs-lbl">Reference Image(s):</span>
        <span class="cs-ig-ref-cnt" data-role="refcount">${esc(refCountLabel())}</span>
        ${atCap && maxRefs > 0 ? `<span class="cs-ig-ref-cap-note">max</span>` : ''}
      </div>
      <div class="cs-ig-refs-strip" data-role="refstrip">${renderRefChipsHtml()}</div>
      <div class="cs-ig-refs-quick" style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin:2px 0 6px">
        <button type="button" class="cs-ig-pill-btn" data-ig-act="wire-selected" style="font-size:10.5px" title="Add selected image cards on canvas as references and wire them in">+ Selected cards</button>
        <span style="font-size:10.5px;color:#6b7280">${P.refs.some(r => r.wired) ? `${P.refs.filter(r => r.wired).length} from wires (auto-synced)` : 'Connect or drop images onto card to auto-add'}</span>
      </div>
      ${hints.join('')}
      ${isOpenAi ? `<div style="display:flex;flex-wrap:wrap;gap:8px;align-items:flex-end;margin:6px 0;padding:7px 8px;background:#f6f8fb;border:1px solid #e4e9f2;border-radius:8px">
        <label style="font-size:10.5px;color:#475467;font-weight:600">Quality
          <select class="cs-ig-sel" data-ig-change="quality" style="display:block;margin-top:2px">${oaQualityOpts.map(([v, l]) => `<option value="${v}" ${(P.quality || 'medium') === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
        </label>
        <label style="font-size:10.5px;color:#475467;font-weight:600">Complexity
          <select class="cs-ig-sel" data-ig-change="complexity" style="display:block;margin-top:2px">${oaComplexityOpts.map(([v, l]) => `<option value="${v}" ${(P.complexity || 'medium') === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
        </label>
        <label style="font-size:10.5px;color:#475467;font-weight:600">Background
          <select class="cs-ig-sel" data-ig-change="background" style="display:block;margin-top:2px">${oaBgOpts.map(([v, l]) => `<option value="${v}" ${(P.background || 'auto') === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
        </label>
        <span style="font-size:10px;color:#6b7280;line-height:1.35;max-width:210px">Planning effort — no separate fee for complexity. Low recommended for simple edits. Token billing: final charge uses OpenAI usage.</span>
      </div>` : ''}
      ${isPodModel ? `<div style="margin:6px 0;padding:7px 8px;background:#f7f8fb;border:1px solid #e3e7f0;border-radius:8px">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
          <span style="font-size:11.5px;font-weight:600;color:#374151">LoRA stack <span style="font-weight:400;color:#6b7280">(${P.loras.length}/${(P.model === 'h3-pod-image' || P.model === 'h3-pod-image-edit') ? 4 : 3})</span></span>
          <div style="display:flex;gap:5px">
            <button type="button" class="cs-ig-pill-btn" data-ig-act="open-lora-studio" style="font-size:10.5px">LoRA Studio</button>
            <button type="button" class="cs-ig-pill-btn" data-ig-act="add-lora" style="font-size:11px;font-weight:600">+ Add LoRA</button>
          </div>
        </div>
        ${P.loras.length ? `<div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:6px">${P.loras.map((l, i) => `<span class="lora-chip" title="${esc(l.lora_id)}">
          <span style="max-width:150px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(l.name || String(l.lora_id).slice(0, 8))}</span>
          <input type="number" min="0" max="2" step="0.05" value="${esc(l.strength)}" data-ig-lora-str="${i}" title="LoRA strength (0–2)" />
          <button type="button" data-ig-lora-rm="${i}" title="Remove LoRA" style="border:none;background:none;cursor:pointer;color:#6b7280;font-size:14px;line-height:1;padding:0 2px">×</button>
        </span>`).join('')}</div>` : '<div style="font-size:10.5px;color:#6b7280;margin-top:4px">Optional Civitai LoRA chain — family must match this model graph.</div>'}
      </div>` : ''}
      ${workflowParamsHtml(m)}
      ${promptlessWf ? '<div style="font-size:11px;color:#6b7280;margin:6px 0 2px">Prompt (not bound in this workflow — optional)</div>' : ''}
      ${linkedEdge ? `<div class="cs-ig-linked-row">${icon('link', 12)} <span>From connected text note</span> <button type="button" data-ig-act="disconnect" data-eid="${esc(linkedEdge.id)}">Disconnect</button></div>` : ''}
      <div class="cs-ig-prompt-wrap">
        <textarea id="cs-ig-prompt" class="cs-ig-prompt ${linkedEdge ? 'linked' : ''}" placeholder="${esc(placeholder)}" spellcheck="true">${esc(promptVal)}</textarea>
        <div class="cs-ig-mention" id="cs-ig-mention" style="display:none"></div>
      </div>
      <div class="cs-ig-refine-sw-bar">
        <div class="cs-ig-refine-sw-left">
          <button type="button" class="cv-switch ${P.autoRefine ? 'on' : ''}" data-ig-act="toggle-auto-refine" role="switch" aria-checked="${P.autoRefine ? 'true' : 'false'}" title="Switch ON: 1st click on main button refines prompt with AI, 2nd click generates. Switch OFF: main button generates directly."></button>
          <span>Refine prompt</span>
          <span class="cs-ig-refine-sw-status">${P.autoRefine ? (P.refineStage === 'refined' ? '· Refined ✓ — next click generates' : '· 1st click refines, 2nd generates') : '· Generates directly'}</span>
        </div>
        <button type="button" class="cs-ig-pill-btn" data-ig-act="refine-local" title="Instant offline craft prompt expansion (free, no LLM key needed)" ${P.running ? 'disabled' : ''} style="font-size:10.5px;padding:3px 8px">Local refine</button>
      </div>
      <div id="cs-ig-enh-chain-host">${enhChainBarHtml(P.anchorNodeId)}</div>
      <div id="cs-ig-inline-bar-host">${inlineRefineBarHtml(P.inlineBar)}</div>
      <div class="cs-ig-lint-host">${lintTipsHtml(promptVal)}</div>
      <div class="cs-ig-foot">
        <span class="cs-ig-foot-left">${m ? esc(isOpenAi ? modelCostRangeLabel(m, { quality: P.quality || 'medium', width: rs.w, height: rs.h, promptLength: promptVal.length, refCount: P.refs.length }) : modelCostRangeLabel(m)) : ''}</span>
        <div class="cs-ig-foot-right">
          <button type="button" class="cs-ig-pill-btn cs-ig-ratio" data-ig-act="ratio" title="${esc(sizeFixedWf ? sizeFixedTitle : 'Aspect ratio')}" style="${sizeFixedWf ? 'opacity:.6;cursor:default' : ''}">▭ ${esc(P.ratio)}</button>
          <button type="button" class="cs-ig-pill-btn cs-ig-style" data-ig-act="style" title="Visual style — click to change">${styleChipInnerHtml()}</button>
          <button type="button" class="cs-ig-pill-btn cs-ig-refine" data-ig-act="refine" title="Refine prompt with AI agent for selected model (puts refined text above — does not generate)" ${P.running ? 'disabled' : ''}>${esc(refineBtnLabel())}</button>
          <select class="cs-ig-sel cs-ig-count" data-ig-change="count" title="Number of images">
            ${[1, 2, 3, 4].map(n => `<option value="${n}" ${P.count === n ? 'selected' : ''}>${n}x</option>`).join('')}
          </select>
          <button type="button" class="cs-ig-run ${rs.disabled || P.running ? 'disabled' : ''}" data-ig-act="run" ${rs.disabled || P.running ? 'disabled' : ''} style="padding:0 12px;gap:6px" title="${esc(P.running ? (P.refineStage === 'refining' ? 'Refining prompt…' : 'Generating…') : (rs.disabled ? rs.reason : panelRunButtonLabel()))}">
            <span class="cs-ig-run-label" style="font-size:11.5px;white-space:nowrap">${esc(panelRunButtonLabel())}</span><span class="cs-ig-run-cost" style="font-size:10.5px;opacity:.85;white-space:nowrap">${esc(rs.costLabel)}</span><span class="cs-ig-run-arr">↑</span>
          </button>
        </div>
      </div>
    </div>`;

  const modelSel = panel.querySelector('#cs-ig-model');
  if (modelSel && modelSel.value !== P.model) modelSel.value = P.model;

  panel.style.display = 'block';
  positionImagePanel();
  renderMentionDropdown();
  scheduleShotRefPreflight();

  if (focusKey) {
    let target = null;
    if (focusKey === 'cs-ig-prompt' || focusKey === 'prompt') target = panel.querySelector('#cs-ig-prompt');
    if (!target && focusKey.startsWith('wf:')) target = panel.querySelector(`[data-ig-wf-param="${CSS.escape(focusKey.slice(3))}"]`);
    if (!target) target = panel.querySelector(`[data-ig-change="${CSS.escape(focusKey)}"]`) || panel.querySelector(`[data-ig-input="${CSS.escape(focusKey)}"]`) || panel.querySelector(`[data-ig-act="${CSS.escape(focusKey)}"]`);
    if (target) {
      try { target.focus({ preventScroll: true }); } catch {}
      if (selStart !== null && (target.tagName === 'TEXTAREA' || target.tagName === 'INPUT')) {
        try { target.setSelectionRange(selStart, selEnd); } catch {}
      }
    }
  }
}

function noteText(n) {
  return (CV.localNoteText && CV.localNoteText.has(n.id)) ? CV.localNoteText.get(n.id) : (n.body || '');
}

function updateRunAndLintOnly() {
  const panel = document.getElementById('cv-imgpanel');
  if (!panel || !P.open) return;
  const rs = computeRunState();
  panel.dataset.refineStage = P.refineStage || 'idle';
  const btn = panel.querySelector('[data-ig-act="run"]');
  if (btn) {
    btn.disabled = rs.disabled || P.running;
    btn.classList.toggle('disabled', rs.disabled || P.running);
    btn.title = P.running ? (P.refineStage === 'refining' ? 'Refining prompt…' : 'Generating…') : (rs.disabled ? rs.reason : panelRunButtonLabel());
    const c = btn.querySelector('.cs-ig-run-cost');
    if (c) c.textContent = rs.costLabel;
    const l = btn.querySelector('.cs-ig-run-label');
    if (l) l.textContent = panelRunButtonLabel();
  }
  const lh = panel.querySelector('.cs-ig-lint-host');
  if (lh) lh.innerHTML = lintTipsHtml(effectivePromptText());
  syncAutoRefineDom();
}

function updateInlineBarOnly() {
  const host = document.getElementById('cs-ig-inline-bar-host');
  if (host) host.innerHTML = inlineRefineBarHtml(P.inlineBar);
}

// ---------------- @ mention autocomplete ----------------

function mentionCandidates(query) {
  const q = String(query || '').toLowerCase();
  const out = [];
  const seen = new Set();
  for (const n of CV.nodes.values()) {
    if (seen.has(n.id)) continue;
    const isChar = n.kind === 'character_card';
    const img = imageUrlForNode(n);
    if (!img && !isChar) continue;
    if (n.kind === 'gen_video' || n.kind === 'video_ref' || n.kind === 'gen_audio' || n.kind === 'audio_ref' || n.kind === 'text_note' || n.kind === 'text_label' || n.kind === 'section') continue;
    const title = nodeDisplayTitle(n);
    const hay = title.toLowerCase();
    if (q && !hay.includes(q)) continue;
    seen.add(n.id);
    out.push({ nodeId: n.id, title, img, rank: !q || hay.startsWith(q) ? 0 : 1 });
  }
  out.sort((a, b) => a.rank - b.rank);
  return out.slice(0, 8);
}

function closeMentionList() {
  mention = null;
  const box = document.getElementById('cs-ig-mention');
  if (box) { box.style.display = 'none'; box.innerHTML = ''; }
}

function renderMentionDropdown() {
  const box = document.getElementById('cs-ig-mention');
  if (!box) return;
  if (!mention || !mention.items.length) { box.style.display = 'none'; box.innerHTML = ''; return; }
  box.innerHTML = mention.items.map((it, i) => `<button type="button" class="cs-ig-mention-item ${i === mention.idx ? 'active' : ''}" data-ig-mention="${i}">
    ${it.img ? `<img src="${esc(it.img)}" alt="" />` : `<span class="cs-ig-mention-ic">${icon('users', 14)}</span>`}
    <span class="cs-ig-mention-title">${esc(it.title)}</span>
  </button>`).join('');
  box.style.display = 'block';
}

function checkMentionFromTextarea(ta) {
  const pos = ta.selectionStart ?? ta.value.length;
  const before = ta.value.slice(0, pos);
  const m = before.match(/(?:^|\s)@([^\s@]{0,30})$/);
  if (!m) { if (mention) closeMentionList(); return; }
  const items = mentionCandidates(m[1]);
  mention = { start: pos - m[1].length - 1, query: m[1], idx: 0, items };
  renderMentionDropdown();
}

function chooseMention(index = -1) {
  if (!mention || !mention.items.length) return;
  const it = mention.items[index >= 0 ? index : mention.idx] || mention.items[0];
  const ta = document.getElementById('cs-ig-prompt');
  if (!ta || !it) { closeMentionList(); return; }
  const pos = ta.selectionStart ?? ta.value.length;
  const insert = `@${it.title} `;
  const nextVal = ta.value.slice(0, mention.start) + insert + ta.value.slice(pos);
  ta.value = nextVal;
  const caret = mention.start + insert.length;
  ta.focus({ preventScroll: true });
  ta.setSelectionRange(caret, caret);
  P.prompt = nextVal;
  closeMentionList();

  const maxRefs = maxModelRefs();
  const already = P.refs.some(r => r.node_id === it.nodeId);
  if (!already) {
    if (maxRefs === 0 || P.refs.length >= maxSelectableRefs()) {
      toast(maxRefs === 0 ? `This text-to-image model takes no reference images — @ mention added to prompt text` : `Reference limit of ${maxRefs} reached — @ mention added to prompt text`);
      renderImagePanel();
      return;
    }
    const n = CV.nodes.get(it.nodeId);
    if (n) P.refs.push(refFromNode(n));
  }
  renderImagePanel();
}

// ---------------- Reference picker ----------------

function openImageRefPicker(anchorEl) {
  if (activeRefPicker) { try { activeRefPicker.close(); } catch {} activeRefPicker = null; }
  const maxSel = maxSelectableRefs();
  if (maxSel <= 0) {
    toast('This model takes no reference images — switch to an Edit model to attach references');
    return;
  }
  const lookup = buildLookupMap();
  const picker = openRefPicker({
    anchorEl,
    max: maxSel,
    title: 'Reference Image(s)',
    getGroups: () => {
      const gs = imageNodeGroups();
      // Refresh lookup with canvas items for onPick
      for (const g of gs) for (const it of (g.items || [])) lookup.set(it.key, it);
      return gs;
    },
    loadAssetItems: async () => {
      const items = await loadAssetImageItems();
      for (const it of items) lookup.set(it.key, it);
      return items;
    },
    selectedKeys: P.refs.map(r => r.node_id || r.path || ''),
    onPick: (keys) => {
      const prevByKey = new Map(P.refs.map(r => [r.node_id || r.path || '', r]));
      P.refs = (keys || []).slice(0, maxSel).map(k => prevByKey.get(k) || refFromKey(k, lookup));
      renderImagePanel();
    },
    onUpload: async (files) => {
      const urls = [];
      for (const f of Array.from(files || [])) {
        const b64 = await readFileAsB64(f);
        const up = await api('/api/v1/uploads', 'POST', { filename: f.name, data_b64: b64 });
        if (up && up.url) urls.push(up.url);
      }
      for (const u of urls) if (!lookup.has(u)) lookup.set(u, { key: u, title: u.split('/').pop(), img: u });
      return urls;
    },
  });
  activeRefPicker = picker;
}

// ---------------- Actions & Run ----------------

const settleGenIds = new Set();
let settleTimer = null;
let settleTicks = 0;
let settleQuiet = 0;

export function scheduleGensSettle(genIds) {
  (genIds || []).forEach(id => { if (id) settleGenIds.add(id); });
  if (settleTimer) return;
  settleTicks = 0;
  settleQuiet = 0;
  const tick = async () => {
    settleTicks++;
    try {
      if (CV.hooks.loadCanvasData) await CV.hooks.loadCanvasData({ quiet: true }).catch(() => {});
      if (CV.hooks.syncAll) CV.hooks.syncAll();
    } catch {}
    let anyActive = settleGenIds.size > 0;
    if (settleGenIds.size > 0) {
      anyActive = false;
      for (const id of settleGenIds) {
        const g = CV.gensById.get(id);
        if (!g || ['queued', 'running', 'submitted'].includes(g.status)) { anyActive = true; break; }
      }
    }
    if (!anyActive) settleQuiet++; else settleQuiet = 0;
    if ((settleQuiet >= 2 && settleTicks >= 3) || settleTicks >= 20) {
      clearInterval(settleTimer);
      settleTimer = null;
      settleGenIds.clear();
    }
  };
  settleTimer = setInterval(tick, 2000);
  setTimeout(tick, 450);
}

async function refreshCanvasAfterRun() {
  if (window.__appActions && window.__appActions.triggerPoll) window.__appActions.triggerPoll();
  if (CV.hooks.loadCanvasData) await CV.hooks.loadCanvasData({ quiet: true }).catch(() => {});
  if (CV.hooks.syncAll) CV.hooks.syncAll();
}

async function refreshProjectStyleState() {
  if (!S.projectId) return;
  try {
    const res = await api(`/api/v1/projects/${encodeURIComponent(S.projectId)}`);
    if (res && res.project) S.bundle = res;
    else if (res && res.id) S.bundle = Object.assign({}, S.bundle || {}, { project: res });
    S.styles = await api(`/api/v1/projects/${encodeURIComponent(S.projectId)}/styles`).catch(() => S.styles || []);
  } catch {}
  if (window.__appActions && window.__appActions.refreshTopbar) window.__appActions.refreshTopbar();
  else {
    const chip = document.getElementById('style-chip');
    const p = (S.bundle && S.bundle.project) || {};
    if (chip) {
      const sp = chip.querySelector('span');
      if (sp) sp.textContent = p.style_name || 'No style';
    }
  }
  if (P.open) renderImagePanel();
}

function openStyleExplorer() {
  openExploreStylesModal({
    projectId: S.projectId,
    onApplied: async () => { await refreshProjectStyleState(); },
  });
}

function openRatioMenu(btn) {
  const r = btn.getBoundingClientRect();
  showExtMenu(r.left, r.top - 8, ASPECT_LIST.map(ar => ({
    label: ar,
    icon: 'frame',
    active: P.ratio === ar,
    right: P.ratio === ar ? '✓' : '',
    action: () => {
      P.ratio = ar;
      try { localStorage.setItem('cvLastRatio', ar); } catch {}
      renderImagePanel();
    },
  })));
  // Position above button if menu opened downwards overlaps footer
}

function switchToEditModel() {
  const avail = availableFrameModels();
  const pick = avail.find(m => m.id === 'qwen-image-edit-2511') || avail.find(m => m.id === 'p-image-edit') || avail.find(m => m.supports_edit) || null;
  if (!pick) {
    toast('Add your RunPod API key in Settings to enable Edit models', true, 4600);
    return;
  }
  P.model = pick.id;
  normalizeResolution();
  renderImagePanel();
}

async function runInlineRefineStep(rawPrompt, m, opts = {}) {
  const anchor = CV.nodes.get(P.anchorNodeId);
  const useLocal = !!opts.useLocal;
  P.refineStage = 'refining';
  P.inlineBar = { mode: 'refining', text: useLocal ? 'Expanding prompt with local craft rules…' : 'Refining prompt with AI… (can take 5–15s)' };
  updateInlineBarOnly();
  updateRunAndLintOnly();
  const ref = await autoRefineImagePrompt({
    prompt: rawPrompt,
    negativePrompt: (m && m.supports_negative === false) ? '' : (P.negativePrompt || ''),
    model: P.model,
    editMode: P.editMode || '',
    aspectRatio: P.ratio || '',
    sceneId: (anchor && anchor.scene_id) || S.activeSceneId || '',
    sourceNodeId: P.sourceNodeId || P.anchorNodeId || '',
    refs: P.refs,
    projectId: S.projectId || '',
    useLocal,
    silent: true,
  });
  if ((ref.mode === 'ai' || (useLocal && ref.mode === 'local')) && ref.prompt) {
    P.refineStage = 'refined';
    P.prompt = ref.prompt;
    if (typeof ref.negativePrompt === 'string' && ref.negativePrompt && !(m && m.supports_negative === false)) {
      P.negativePrompt = ref.negativePrompt;
      const negInp = document.querySelector('#cv-imgpanel [data-ig-input="negative"]');
      if (negInp) negInp.value = ref.negativePrompt;
    }
    const ta = document.querySelector('#cv-imgpanel #cs-ig-prompt');
    if (ta) ta.value = ref.prompt;
    const { note } = linkedPromptInfo(P.anchorNodeId);
    if (note) {
      try { scheduleNoteSave(note.id, ref.prompt); } catch {}
      try { await runBatch(note.canvas_id, [{ op: 'update', id: note.id, body: ref.prompt }]); } catch {}
    }
    const nextHint = P.autoRefine ? 'then click Generate Image (2 of 2).' : 'then click Generate Image.';
    P.inlineBar = { mode: 'refined', text: `${useLocal ? 'Prompt expanded locally' : 'Prompt refined by AI'} — review or edit it above, ${nextHint}` };
  } else {
    P.refineStage = 'idle';
    const why = (ref.errorMsg || 'no refined text returned').trim();
    P.inlineBar = { mode: 'warn', text: `${useLocal ? 'Local refine failed' : 'AI refine failed'}: ${why} — your original prompt is kept above.` };
  }
  updateInlineBarOnly();
  updateRunAndLintOnly();
}

async function runPanelGenerate(opts = {}) {
  if (P.running) return;
  await flushEnhSaves();
  const isWf = isPodWfModel();
  if (!isWf && P.refs.length > 0 && maxModelRefs() === 0) ensureRefCapableModelForRefs();
  const mPre = modelInfo(P.model);
  const promptless = !!(mPre && mPre.wf_has_prompt === false);
  const chainPre = getGeneratorChainInfo(P.anchorNodeId);
  const chainActivePre = !!(chainPre && chainPre.active);

  if (!promptless && !chainActivePre && (opts.manualRefine || opts.manualLocalRefine || (P.autoRefine && P.refineStage !== 'refined'))) {
    const ta0 = document.querySelector('#cv-imgpanel #cs-ig-prompt');
    const { note: n0 } = linkedPromptInfo(P.anchorNodeId);
    const raw = (ta0 && ta0.value.trim()) || (n0 ? noteText(n0).trim() : (P.prompt || '').trim());
    if (!raw) { toast('Write a prompt first', true); return; }
    P.running = true;
    P.inlineError = null;
    try {
      await runInlineRefineStep(raw, mPre, { useLocal: !!opts.manualLocalRefine });
    } catch (e) {
      P.refineStage = 'idle';
      P.inlineBar = { mode: 'warn', text: `Refine failed (${(e && e.message) || 'error'}) — prompt kept. Retry or click Local refine.` };
    } finally {
      P.running = false;
      updateRunAndLintOnly();
      updateInlineBarOnly();
    }
    return;
  }

  const rs = computeRunState();
  if (rs.disabled) { toast(rs.reason || 'Generation unavailable', true, 4200); return; }
  const m = rs.m;
  if (P.model === 'minimax-h3-image' || (m && m.id === 'minimax-h3-image')) {
    if (!(await ensureH3ImageTermsAccepted())) return;
  }
  if (!(await ensurePodTermsForModel(P.model))) return;
  const negForRun = (m && m.supports_negative === false) ? '' : (P.negativePrompt || '');
  const fmtForRun = P.background === 'transparent' ? 'png' : P.format;
  const shotIdForRun = effectivePanelShotId();
  const extraParams = {
    quality: P.quality || 'medium',
    complexity: P.complexity || 'medium',
    background: P.background || 'auto',
  };
  if (m && m.provider === 'runpod_pod' && !isWf) {
    extraParams.loras = P.loras.map(l => ({ lora_id: l.lora_id, strength: Number(l.strength) })).filter(x => x.lora_id);
  }
  if (isWf) {
    const chk = validateWfParamOverrides(parseWfExtraParams(m), P.paramOverrides);
    if (!chk.ok) { toast(chk.error, true, 4200); return; }
    if (Object.keys(chk.value).length) extraParams.param_overrides_json = JSON.stringify(chk.value);
    const st = Number(P.paramOverrides && P.paramOverrides.steps);
    if (Number.isFinite(st) && st > 0) extraParams.steps = st;
  } else if (isH3PodImageEditModel()) {
    const chk = validateWfParamOverrides(h3PodEditParamSpecs(), Object.assign({}, h3PodEditDefaults(), P.paramOverrides || {}));
    if (!chk.ok) { toast(chk.error, true, 4200); return; }
    extraParams.param_overrides_json = JSON.stringify(chk.value);
    extraParams.steps = Math.round(Number(chk.value.steps) || 6);
  }
  P.running = true;
  P.inlineError = null;
  P.inlineErrorAction = null;
  P.inlineBar = { mode: 'generating', text: 'Generating image…' };
  updateRunAndLintOnly();
  updateInlineBarOnly();
  try {
    await ensureLatestEnhPreview(P.anchorNodeId);
    const chainInfo = getGeneratorChainInfo(P.anchorNodeId);
    const chainActive = !!(chainInfo && chainInfo.active);
    const { note } = linkedPromptInfo(P.anchorNodeId);
    const anchor = CV.nodes.get(P.anchorNodeId);
    const ta = document.querySelector('#cv-imgpanel #cs-ig-prompt');
    const prompt = (ta && ta.value.trim()) || (note ? noteText(note).trim() : (P.prompt || '').trim());
    if (!prompt && !chainActive && !(m && m.wf_has_prompt === false)) { P.running = false; toast('Write a prompt first', true); renderImagePanel({ keepFocus: true }); return; }
    if (note) {
      try { await runBatch(note.canvas_id, [{ op: 'update', id: note.id, body: prompt }]); } catch {}
    }
    const extraRefs = P.refs
      .filter(r => !(P.fixedBase && r.node_id && r.node_id === P.sourceNodeId))
      .map(r => {
        const o = { role: r.role || 'reference' };
        if (r.node_id) o.node_id = r.node_id;
        if (r.path) o.path = r.path;
        return o;
      });

    let res;
    if (!P.editMode || isWf) {
      let gid = P.genId;
      if (!gid) {
        const ph = await api('/api/v1/generations/placeholder', 'POST', {
          project_id: S.projectId, scene_id: (anchor && anchor.scene_id) || S.activeSceneId || '',
          canvas_id: (anchor && anchor.canvas_id) || '', model: P.model, provider: m.provider, title: 'Image',
          aspect_ratio: P.ratio, resolution: P.resolution, format: fmtForRun, shot_id: shotIdForRun,
          ...extraParams,
        });
        gid = ph.gen_id;
        P.genId = gid;
        if (ph.node_id) P.anchorNodeId = ph.node_id;
      }
      const body = {
        prompt, model: P.model, provider: m.provider,
        width: rs.w, height: rs.h, aspect_ratio: P.ratio, resolution: P.resolution, format: fmtForRun,
        count: P.count, negative_prompt: negForRun, refs: isWf ? P.refs.map(r => ({
          role: r.role || 'reference', node_id: r.node_id || '', path: r.img || r.path || '',
        })) : P.refs.map(r => {
          const o = { role: r.role || 'reference' };
          if (r.node_id) o.node_id = r.node_id;
          if (r.path) o.path = r.path;
          return o;
        }),
        edit_mode: '', style_prompt_override: isWf ? '' : (P.styleOverride || ''),
        source_node_id: isWf ? '' : (P.sourceNodeId || ''),
        shot_id: shotIdForRun,
        ...extraParams,
      };
      if (m.supports_seed !== false && P.seed !== '' && P.seed !== null && Number(P.seed) >= 0) body.seed = Number(P.seed);
      res = await api(`/api/v1/generations/${encodeURIComponent(gid)}/run-panel`, 'POST', body);
    } else {
      const srcNode = P.sourceNodeId ? CV.nodes.get(P.sourceNodeId) : null;
      const sourceImgUrl = srcNode ? imageUrlForNode(srcNode) : '';
      const linkedShotCard = shotIdForRun ? Array.from(CV.nodes.values()).find(sn => sn.kind === 'shot_card' && sn.ref_id === shotIdForRun) : null;
      const stageEditAnchorId = linkedShotCard ? linkedShotCard.id : ((anchor && shotIdForNode(anchor) === shotIdForRun) ? anchor.id : '');
      res = await api('/api/v1/images/stage-edit', 'POST', {
        project_id: S.projectId, scene_id: (srcNode && srcNode.scene_id) || (anchor && anchor.scene_id) || S.activeSceneId || '',
        anchor_node_id: stageEditAnchorId, shot_id: shotIdForRun,
        source_node_id: P.sourceNodeId, source_url: sourceImgUrl, edit_mode: P.editMode || 'edit',
        prompt, model: P.model, provider: m.provider,
        width: rs.w, height: rs.h, aspect_ratio: P.ratio, resolution: P.resolution, format: fmtForRun,
        count: P.count, refs: extraRefs, negative_prompt: negForRun, style_prompt_override: P.styleOverride || '',
        ...extraParams,
      });
    }

    if (res && res.model_switch_notice) {
      P.lastNotice = String(res.model_switch_notice);
      toast(P.lastNotice, false, 5600);
    }
    if (res && res.prompt_chain_notice) {
      P.lastNotice = String(res.prompt_chain_notice);
      toast(String(res.prompt_chain_notice), false, 5600);
    }
    if (res && res.approval_id) {
      P.inlineBar = { mode: 'warn', text: 'Staged for approval — click Approvals (bell icon in top bar) to approve and start rendering.' };
      toast('Staged for approval — open Approvals from the top bar to review', false, 4200);
    } else {
      P.inlineBar = { mode: 'done', text: m.provider === 'local' ? 'Rendering locally — generated image lands on this card…' : 'Generation started — result will appear on this card…' };
      if (m.provider === 'local') toast('Rendering locally on this machine…');
      else if (m.provider === 'openai') toast('Running on OpenAI GPT Image 2.6…');
      else if (m.provider === 'runpod_pod') toast('Queued on RunPod Pod — auto-starts pod and stops when idle (hourly GPU billing)…', false, 5200);
      else if (P.model === 'minimax-h3-image') toast('Running MiniMax H3 Image on RunPod…');
      else toast('Running on RunPod Public Endpoints…');
    }
    await refreshCanvasAfterRun();
    scheduleGensSettle(res && res.gen_ids);
    positionImagePanel();
  } catch (e) {
    const code = (e && e.code) || '';
    const errText = String(`${code} ${(e && e.message) || ''}`.trim() || e || '');
    if (errText.includes('h3_image_terms_required') || errText.includes('h3_terms_required')) {
      P.inlineBar = null;
      P.inlineError = null;
      const accepted = await ensureH3ImageTermsAccepted();
      if (accepted) {
        toast('H3 image terms accepted — click Run again', false, 4200);
        P.inlineBar = { mode: 'warn', text: 'H3 image terms accepted — click Generate Image to run again.' };
      } else {
        P.inlineError = { code: code || 'h3_image_terms_required', message: 'MiniMax H3 image terms must be accepted before running.' };
      }
    } else if (errText.includes('ltx_license_not_accepted') || errText.includes('hf_token_missing') || errText.includes('ltx_hf')) {
      const msg = 'LTX/HF license or token needed — accept in Settings / Pod Studio and run again';
      P.inlineError = { code: code || 'ltx_hf', message: `${msg} (${(e && e.message) || ''})`.trim() };
      P.inlineBar = { mode: 'warn', text: msg };
      toast(msg, true, 6500);
    } else if (['workflow_models_unresolved', 'workflow_input_missing', 'workflow_refs_too_many', 'workflow_refs_unfit'].some(k => errText.includes(k))) {
      P.inlineError = { code: code || '', message: (e && e.message) || 'Workflow input or model error' };
      P.inlineErrorAction = 'manage-wf';
      P.inlineBar = null;
      toast((e && e.message) || 'Workflow run failed — open Workflow library to resolve', true, 5600);
    } else if (code === 'identity_refs_unfit') {
      P.inlineError = { code, message: (e && e.message) || 'Locked character references do not fit this model.' };
      P.inlineBar = null;
    } else {
      P.inlineError = { code, message: `Generation failed: ${(e && e.message) ? e.message : 'error'}` };
      P.inlineBar = { mode: 'warn', text: `Generation failed: ${(e && e.message) ? e.message : 'error'}` };
      toast(e && e.message ? e.message : 'Generation failed', true, 5600);
    }
  } finally {
    P.running = false;
    if (P.open) renderImagePanel({ keepFocus: true });
  }
}

// ---------------- Public openers ----------------

export function openImagePanel(opts = {}) {
  const n = opts.nodeId ? CV.nodes.get(opts.nodeId) : null;
  if (!n) { toast('Select an image node on canvas first', true); return null; }
  if (CV.genPanel.open) {
    CV.genPanel.open = false;
    if (CV.hooks.syncGenPanel) CV.hooks.syncGenPanel();
  }

  const g = genForNode(n);
  const params = safeParams(g);
  const editMode = opts.editMode !== undefined ? opts.editMode : (params.edit_mode || '');
  const isEdit = !!editMode;

  P.open = true;
  P.anchorNodeId = n.id;
  P.genId = opts.genId || (g && g.id) || '';
  P.sourceNodeId = opts.sourceNodeId !== undefined ? opts.sourceNodeId : (params.source_node_id || (opts.fixedBase ? n.id : ''));
  P.editMode = editMode;
  P.fixedBase = !!opts.fixedBase || (isEdit && !!P.sourceNodeId && opts.fixedBase !== false);
  P.panelTitle = opts.panelTitle || '';
  P.promptPlaceholder = opts.promptPlaceholder || (editMode === 'edit' ? EDIT_MERGE_PH : DEFAULT_PROMPT_PH);
  P.model = ensureUsableModel(opts.model || g?.model || '', isEdit);
  if (isPodWfModel()) { P.editMode = ''; P.fixedBase = false; }
  P.resolution = opts.resolution || params.resolution || '1k';
  normalizeResolution();
  P.quality = opts.quality || params.quality || 'medium';
  P.complexity = opts.complexity || params.complexity || 'medium';
  P.background = opts.background || params.background || 'auto';
  P.format = opts.format || params.format || (g && g.format) || 'png';
  if (P.background === 'transparent') P.format = 'png';
  else if (!['png', 'jpeg', 'webp'].includes(P.format)) P.format = 'png';
  const rawLoras = Array.isArray(opts.loras) ? opts.loras : (Array.isArray(params.loras) ? params.loras : []);
  P.loras = isPodWfModel() ? [] : rawLoras.map(l => ({ lora_id: String(l.lora_id || l.id || ''), strength: Number(l.strength !== undefined ? l.strength : 1), name: l.name || '', family: l.family || '' })).filter(l => l.lora_id);
  const priorPo = params.param_overrides_json ? (() => { try { const v = JSON.parse(params.param_overrides_json); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; } catch { return {}; } })() : {};
  P.paramOverrides = isH3PodImageEditModel() ? Object.assign({}, h3PodEditDefaults(), opts.paramOverrides || {}, priorPo) : (isPodWfModel() ? Object.assign({}, opts.paramOverrides || {}, priorPo) : {});
  if (P.loras.length && P.loras.some(l => !l.name)) {
    const curLoras = P.loras;
    api('/api/v1/runpod-pod/loras').then(rows => {
      const arr = Array.isArray(rows) ? rows : ((rows && rows.items) || []);
      for (const l of curLoras) { const hit = arr.find(r => r.id === l.lora_id); if (hit) { l.name = hit.name || hit.file_name; l.family = l.family || hit.family; } }
      if (P.open) renderImagePanel({ keepFocus: true });
    }).catch(() => {});
  }
  P.ratio = opts.ratio || params.aspect_ratio || lsGet('cvLastRatio', '') || (S.bundle && S.bundle.project && S.bundle.project.aspect_ratio) || '16:9';
  if (!ASPECT_LIST.includes(P.ratio)) P.ratio = '16:9';
  P.count = Math.max(1, Math.min(8, Number(opts.count || 1) || 1));
  P.negativePrompt = opts.negativePrompt !== undefined ? opts.negativePrompt : (params.negative_prompt || (g && g.negative_prompt) || '');
  P.seed = opts.seed !== undefined ? opts.seed : (params.seed !== undefined && params.seed !== null && Number.isFinite(Number(params.seed)) && Number(params.seed) >= -1 ? Number(params.seed) : -1);
  P.styleOverride = opts.stylePromptOverride || '';
  P.showGear = false;
  P.running = false;
  P.refineStage = 'idle';
  P.inlineBar = null;
  P.shotId = opts.shotId !== undefined ? String(opts.shotId || '') : (shotIdForNode(n) || (g && g.shot_id) || params.shot_id || '');
  P.shotUnlinked = !!opts.unlinkShot;
  P.shotManual = false;
  P.autoRefine = autoRefineInitial(S.directorPrefs);
  P.autoRefineTouched = false;
  P.lastNotice = '';
  P.inlineError = null;
  P.inlineErrorAction = null;
  P.preflight = null;
  mention = null;

  const { note: linkedNote } = linkedPromptInfo(n.id);
  if (opts.initialPrompt !== undefined) P.prompt = opts.initialPrompt;
  else if (linkedNote) P.prompt = noteText(linkedNote);
  else P.prompt = params.prompt !== undefined && params.prompt !== null ? String(params.prompt) : ((g && g.prompt) || '');

  P.suppressedWired = [];
  if (Array.isArray(opts.initialRefs)) {
    P.refs = opts.initialRefs.slice(0, maxSelectableRefs() || opts.initialRefs.length);
  } else {
    const fromParams = refsFromStageRefs(params.refs);
    const maxSel = maxSelectableRefs();
    P.refs = maxSel > 0 ? fromParams.slice(0, maxSel) : (maxModelRefs() === 0 ? [] : fromParams);
  }
  P.refs = mergedRefsWithWired(P.refs);

  const openedAnchorId = n.id;
  panelEl();
  renderImagePanel({ keepFocus: false });
  scheduleEnhPreview({ immediate: true, generatorNodeId: P.anchorNodeId });
  startPosLoop();
  ensureDirectorPrefsLoaded().then(prefs => {
    if (P.open && P.anchorNodeId === openedAnchorId && !P.autoRefineTouched && prefs) {
      P.autoRefine = autoRefineInitial(prefs);
      renderImagePanel({ keepFocus: true });
    }
  }).catch(() => {});
  return { close: closeImagePanel };
}

export function openImagePanelForNode(n) {
  if (!n) return null;
  return openImagePanel({ nodeId: n.id });
}

export function openEditMergeImagePanel(n) {
  if (!n) return null;
  return openImagePanel({
    nodeId: n.id,
    editMode: 'edit',
    sourceNodeId: n.id,
    fixedBase: true,
    panelTitle: 'Edit & Merge',
    model: defaultPanelModelId(true),
    promptPlaceholder: EDIT_MERGE_PH,
    initialPrompt: '',
    initialRefs: [],
  });
}

// ---------------- Event binding & lifecycle ----------------

export function initImageStudioPanel() {
  if (listenersInit) return;
  listenersInit = true;

  window.addEventListener('flick:enh-preview-updated', () => {
    if (!P.open || !P.anchorNodeId) return;
    const host = document.getElementById('cs-ig-enh-chain-host');
    if (host) host.innerHTML = enhChainBarHtml(P.anchorNodeId);
    updateRunAndLintOnly();
  });

  document.addEventListener('click', async e => {
    const panel = e.target && e.target.closest ? e.target.closest('#cv-imgpanel') : null;
    if (!panel) return;
    const mBtn = e.target.closest('[data-ig-mention]');
    if (mBtn) {
      e.preventDefault();
      chooseMention(Number(mBtn.dataset.igMention));
      return;
    }
    const rm = e.target.closest('[data-ig-remove-ref]');
    if (rm) {
      const idx = Number(rm.dataset.igRemoveRef);
      if (idx >= 0 && idx < P.refs.length) {
        const r = P.refs[idx];
        if (r.wired && r.wireKey) {
          P.suppressedWired.push(r.wireKey);
          toast('Removed from panel (wire kept on canvas)');
        }
        P.refs.splice(idx, 1);
      }
      renderImagePanel();
      return;
    }
    const chip = e.target.closest('[data-ig-ref-idx]');
    if (chip && !e.target.closest('[data-ig-remove-ref]')) {
      openRefChipRoleMenu(Number(chip.dataset.igRefIdx), chip);
      return;
    }
    const rmLora = e.target.closest('[data-ig-lora-rm]');
    if (rmLora) {
      const idx = Number(rmLora.dataset.igLoraRm);
      if (idx >= 0 && idx < P.loras.length) P.loras.splice(idx, 1);
      renderImagePanel({ keepFocus: false });
      return;
    }
    if (e.target.closest('[data-inline-rerun-refine]')) { P.refineStage = 'idle'; await runPanelGenerate({ manualRefine: true }); return; }
    if (e.target.closest('[data-inline-local-refine]')) { await runPanelGenerate({ manualLocalRefine: true }); return; }
    const b = e.target.closest('[data-ig-act]');
    if (!b) return;
    const act = b.dataset.igAct;
    if (act === 'close') { closeImagePanel(); }
    else if (act === 'open-linked-shot') {
      const sid = effectivePanelShotId();
      if (sid) import('./views_storyboard.js').then(m => m.openTakesModal(sid)).catch(err => toast(err.message || 'Could not open shot', true));
    }
    else if (act === 'unlink-shot') {
      P.shotId = ''; P.shotUnlinked = true; P.shotManual = true; P.preflight = null;
      renderImagePanel({ keepFocus: true });
    }
    else if (act === 'pick-shot-link') {
      import('./cv_imgactions.js').then(m => {
        if (typeof m.pickShotForProject !== 'function') { toast('Shot picker unavailable', true); return; }
        m.pickShotForProject(async sv => {
          const r = sv.row || sv;
          if (!r || !r.id) return false;
          P.shotId = r.id; P.shotUnlinked = false; P.shotManual = true; P.preflight = null;
          renderImagePanel({ keepFocus: true });
          return true;
        }, { title: 'Link image panel to shot', subtitle: 'Results and selected takes from this run feed the chosen shot', currentShotId: effectivePanelShotId() });
      }).catch(err => toast(err.message || 'Could not open shot picker', true));
    }
    else if (act === 'dismiss-notice') { P.lastNotice = ''; renderImagePanel({ keepFocus: true }); }
    else if (act === 'use-nano-banana') {
      const nb = nanoBanana2Model();
      if (nb) { P.model = nb.id; normalizeResolution(); P.inlineError = null; P.preflight = null; renderImagePanel({ keepFocus: true }); }
      else toast('Google Nano Banana 2 Edit is not available — check RunPod settings', true);
    }
    else if (act === 'gear') { P.showGear = !P.showGear; renderImagePanel(); }
    else if (act === 'add-ref') { openImageRefPicker(b); }
    else if (act === 'wire-selected') {
      const selImgs = Array.from(S.canvasSel || []).map(id => CV.nodes.get(id)).filter(isRefImageNode);
      if (!selImgs.length) toast('Select one or more image cards on canvas first', true);
      else await addRefsToImagePanel(selImgs.map(n => n.id), { wire: true });
    }
    else if (act === 'use-edit-model') { switchToEditModel(); }
    else if (act === 'import-wf') {
      try {
        const m = await import('./pod_workflows_ui.js');
        m.openImportWorkflowModal({
          projectId: S.projectId,
          kind: 'frame',
          zIndex: panelBaseZ() + 240,
          onSaved: async (row) => {
            await refreshPanelModels(false);
            if (row && row.id) {
              P.model = 'podwf_' + row.id;
              P.paramOverrides = {};
              P.editMode = '';
              P.fixedBase = false;
              P.loras = [];
              P.inlineError = null;
              P.inlineErrorAction = null;
              normalizeResolution();
            }
            if (P.open) renderImagePanel({ keepFocus: false });
          },
        });
      } catch (err) { toast(err.message || 'Could not open workflow import', true); }
    }
    else if (act === 'manage-wf') {
      try { await openWorkflowLibraryForPanel(); } catch (err) { toast(err.message || 'Could not open Workflow library', true); }
    }
    else if (act === 'ratio') {
      if (isPodWfModel() && modelInfo(P.model)?.wf_size_bound === false) {
        toast('Width/height is fixed in this workflow (size not bound) — use Edit bindings in Workflow library to bind size', false, 4600);
      } else openRatioMenu(b);
    }
    else if (act === 'style') { openStyleExplorer(); }
    else if (act === 'run') { await runPanelGenerate(); }
    else if (act === 'add-lora') {
      const fam = podLoraFamilyFor(P.model);
      openLoraStackPicker(fam, P.loras, next => {
        P.loras = Array.isArray(next) ? next : [];
        if (P.open) renderImagePanel({ keepFocus: false });
      }, { zIndex: 1010 });
    }
    else if (act === 'open-lora-studio') { openLoraStudio({ zIndex: 1010 }); }
    else if (act === 'refine') {
      if (P.running) return;
      P.refineStage = 'idle';
      await runPanelGenerate({ manualRefine: true });
    }
    else if (act === 'refine-local') {
      if (P.running) return;
      await runPanelGenerate({ manualLocalRefine: true });
    }
    else if (act === 'toggle-auto-refine') {
      setAutoRefineSwitch(!P.autoRefine);
    }
    else if (act === 'disconnect') {
      const eid = b.dataset.eid;
      try {
        await api(`/api/v1/canvas-edges/${encodeURIComponent(eid)}`, 'DELETE');
        toast('Disconnected prompt sync');
        if (CV.hooks.loadCanvasData) await CV.hooks.loadCanvasData({ quiet: true });
        const n = CV.nodes.get(P.anchorNodeId);
        P.prompt = n ? nodePrompt(n) : P.prompt;
        if (CV.hooks.syncAll) CV.hooks.syncAll();
        renderImagePanel();
      } catch (err) { toast(err.message || 'Could not disconnect', true); }
    }
  });

  document.addEventListener('change', e => {
    const t = e.target;
    if (!t || !t.dataset || !P.open) return;
    const panel = document.getElementById('cv-imgpanel');
    if (!panel || !panel.contains(t)) return;
    if (t.dataset.igWfParam !== undefined) {
      const specs = isH3PodImageEditModel() ? h3PodEditParamSpecs() : parseWfExtraParams(modelInfo(P.model));
      const spec = specs.find(p => String(p.token) === t.dataset.igWfParam);
      if (spec) P.paramOverrides[spec.token] = spec.kind === 'bool' ? !!t.checked : t.value;
      updateRunAndLintOnly();
      return;
    }
    const kind = t.dataset.igChange;
    if (kind === 'autoRefine') {
      setAutoRefineSwitch(!!t.checked);
    } else if (kind === 'model') {
      const prevWf = isPodWfModel();
      const m = modelInfo(t.value);
      if (m && m.available) P.model = m.id;
      P.paramOverrides = {};
      if (isPodWfModel()) { P.loras = []; P.editMode = ''; P.fixedBase = false; }
      else if (prevWf) P.loras = [];
      P.inlineError = null;
      P.inlineErrorAction = null;
      P.preflight = null;
      normalizeResolution();
      if (isPodWfModel()) P.refs = P.refs.slice(0, maxSelectableRefs());
      else if (P.refs.length > maxSelectableRefs() && maxModelRefs() > 0) P.refs = P.refs.slice(0, maxSelectableRefs());
      if (m && m.provider === 'runpod_pod' && !isPodWfModel()) {
        const fam = podLoraFamilyFor(P.model);
        P.loras = P.loras.filter(l => !l.family || l.family === fam);
      }
      renderImagePanel({ keepFocus: true });
    } else if (kind === 'resolution') {
      P.resolution = t.value;
      if (isOpenAiPanel()) renderImagePanel({ keepFocus: true });
      else updateRunAndLintOnly();
    } else if (kind === 'quality') {
      P.quality = t.value;
      renderImagePanel({ keepFocus: true });
    } else if (kind === 'complexity') {
      P.complexity = t.value;
    } else if (kind === 'background') {
      P.background = t.value;
      if (P.background === 'transparent') P.format = 'png';
      renderImagePanel({ keepFocus: true });
    } else if (kind === 'format') {
      P.format = P.background === 'transparent' ? 'png' : t.value;
    } else if (kind === 'count') {
      P.count = Math.max(1, Math.min(8, Number(t.value) || 1));
      updateRunAndLintOnly();
    }
  });

  document.addEventListener('input', e => {
    const t = e.target;
    if (!t || !t.dataset || !P.open) return;
    const panel = document.getElementById('cv-imgpanel');
    if (!panel || !panel.contains(t)) return;
    if (t.dataset.igWfParam !== undefined) {
      const specs = isH3PodImageEditModel() ? h3PodEditParamSpecs() : parseWfExtraParams(modelInfo(P.model));
      const spec = specs.find(p => String(p.token) === t.dataset.igWfParam);
      if (spec && spec.kind !== 'bool') P.paramOverrides[spec.token] = t.value;
      updateRunAndLintOnly();
      return;
    }
    if (t.dataset.igLoraStr !== undefined) {
      const l = P.loras[Number(t.dataset.igLoraStr)];
      if (l) l.strength = Math.max(0, Math.min(2, Number(t.value) || 0));
      return;
    }
    const kind = t.dataset.igInput;
    if (kind === 'seed') {
      P.seed = t.value.trim() === '' ? -1 : Number(t.value);
    } else if (kind === 'negative') {
      P.negativePrompt = t.value;
    }
    if (t.id === 'cs-ig-prompt') {
      P.prompt = t.value;
      if (P.refineStage === 'refined') {
        P.refineStage = 'idle';
        P.inlineBar = null;
        updateInlineBarOnly();
      }
      const { note } = linkedPromptInfo(P.anchorNodeId);
      if (note) {
        scheduleNoteSave(note.id, t.value);
      }
      updateRunAndLintOnly();
      scheduleEnhPreview({ generatorNodeId: P.anchorNodeId });
      checkMentionFromTextarea(t);
    }
  });

  document.addEventListener('keydown', e => {
    if (!P.open || e.key !== 'Escape') return;
    if (!(e.target && e.target.id === 'cs-ig-prompt')) return;
    e.preventDefault();
    e.stopPropagation();
    if (mention && mention.items.length) closeMentionList();
    else closeImagePanel();
  });

  document.addEventListener('keydown', e => {
    if (!P.open || !(e.target && e.target.id === 'cs-ig-prompt')) return;
    if (!mention || !mention.items.length) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); e.stopPropagation(); mention.idx = (mention.idx + 1) % mention.items.length; renderMentionDropdown(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); e.stopPropagation(); mention.idx = (mention.idx - 1 + mention.items.length) % mention.items.length; renderMentionDropdown(); }
    else if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); e.stopPropagation(); chooseMention(); }
  });

  // Capture-phase Escape so closing #cv-imgpanel never wipes selection or text notes via app.js handlers
  window.addEventListener('keydown', e => {
    if (!P.open || e.key !== 'Escape') return;
    if (document.querySelector('.cs-backdrop, .cs-float-root, .cs-ref-pop, .cs-popover, .modal-backdrop, [data-pod-ui]')) return;
    if (document.querySelector('.exm-pop')) return;
    if (mention && mention.items.length && e.target && e.target.id === 'cs-ig-prompt') return;
    e.preventDefault();
    e.stopPropagation();
    closeImagePanel();
  }, true);

  document.addEventListener('pointerdown', e => {
    if (!mention) return;
    if (e.target && e.target.closest && (e.target.closest('#cs-ig-mention') || e.target.id === 'cs-ig-prompt')) return;
    closeMentionList();
  });

  window.addEventListener('flick:escape', () => { if (P.open) closeImagePanel(); });
  window.addEventListener('flick-canvas-redraw', () => { if (P.open) positionImagePanel(); });
  window.addEventListener('flick:style-changed', () => { styleRefCache = ''; if (P.open) renderImagePanel(); });
  window.addEventListener('flick:currency-changed', () => { if (P.open) renderImagePanel({ keepFocus: true }); });
}

import { api, esc, icon, toast } from './api.js';
import { S } from './state.js';
import { CV, runBatch, viewportCenterWorld } from './cv_util.js';
import { showExtMenu } from './ui_ext.js';
import { CURATED_STYLES } from './curated_styles.js';
import {
  PROMPT_ENH_GROUPS, PROMPT_ENH_NODES, PE_PARAM_DEFAULTS,
  getEnhDef, defaultPeParams, defaultPeParamsFor, readEnhParams, writeEnhBody,
} from './prompt_enh_catalog.js';

export { getEnhDef, readEnhParams, writeEnhBody, defaultPeParams, defaultPeParamsFor, PROMPT_ENH_NODES, PROMPT_ENH_GROUPS };

const PREVIEW_DEBOUNCE_MS = 280;
const SAVE_DEBOUNCE_MS = 450;

let hooks = {
  deleteNodes: null,
  refreshCanvas: null,
  loadCanvasData: null,
  syncAll: null,
  findSectionAtPoint: null,
};

let eventsBound = false;
let previewTimer = null;
let previewSeq = 0;
const lastAppliedSeqByCanvas = new Map();
const enhSaveTimers = new Map();   // nodeId -> { timer, node, bodyJson, canvasId }
const enhInflightSaves = new Set(); // Promise[]
const enhTitleTimers = new Map();
const enhAiBusy = new Set();       // nodeIds or 'gen:<anchorId>'
const previewInflight = new Map(); // canvasId -> Promise

let settingsModal = null;         // { nodeId, el, draft, onPrev, onKey }
let pickerModal = null;           // { el, opts, query, group, filtered, selIdx, onKey }

function ensurePreviewState() {
  if (!(CV.promptEnhPreview instanceof Map)) CV.promptEnhPreview = new Map();
  if (!CV.promptEnhGenInfo || typeof CV.promptEnhGenInfo !== 'object') CV.promptEnhGenInfo = {};
  if (typeof CV.promptEnhVer !== 'number') CV.promptEnhVer = 0;
  if (!(CV.promptEnhNodeVer instanceof Map)) CV.promptEnhNodeVer = new Map();
}

export function getGeneratorChainInfo(anchorId) {
  ensurePreviewState();
  if (!anchorId) return null;
  return CV.promptEnhGenInfo[anchorId] || null;
}

export function enhNodePreviewSig(nodeId) {
  ensurePreviewState();
  const info = CV.promptEnhPreview.get(nodeId);
  if (!info) return '';
  return [
    (info.out || '').length,
    (info.neg || '').length,
    info.cache_state || '',
    info.bypassed ? 1 : 0,
    (info.warnings || []).length,
    (info.branch_labels || []).join(','),
  ].join('|');
}

function enhNodeBypassed(n) {
  if (!n) return false;
  return !!readEnhParams(n).bypassed;
}

function ensurePreviewMapGet(id) {
  return CV.promptEnhPreview instanceof Map ? CV.promptEnhPreview.get(id) : null;
}

function statusPillInfo(n, info, params) {
  if (params.bypassed) return { text: 'Bypassed', cls: 'pe-st-bypassed' };
  const cs = (info && info.cache_state) || 'local';
  if (cs === 'ai_cached') return { text: 'AI cached', cls: 'pe-st-ai-cached' };
  if (cs === 'local_fallback') return { text: 'Local fallback cached', cls: 'pe-st-local' };
  if (cs === 'ai_needed') return { text: 'AI needed · Run AI', cls: 'pe-st-ai-needed' };
  if (cs === 'ai_stale') return { text: 'AI stale · Run AI', cls: 'pe-st-ai-needed' };
  return { text: '$0 · Local', cls: 'pe-st-local' };
}

function truncText(s, n = 110) {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n - 1) + '…' : t;
}

function nodeShortName(n) {
  if (!n) return 'Node';
  const def = n.kind === 'prompt_enh' ? getEnhDef(readEnhParams(n).subtype) : null;
  return n.title || (def && def.name) || n.title || 'Node';
}

function projectEntityList(kind) {
  const b = S.bundle || {};
  const arr = kind === 'character' ? (b.characters || []) : kind === 'location' ? (b.locations || []) : (b.props || []);
  return arr.map(x => (x && x.row) || x).filter(x => x && x.id).map(x => ({ id: String(x.id), name: String(x.name || x.title || x.id) }));
}

function incomingPromptEdges(nodeId) {
  return CV.edges.filter(e => e.dst_id === nodeId && e.role === 'prompt');
}

function orderedIncomingSources(nodeId) {
  const n = CV.nodes.get(nodeId);
  const p = n ? readEnhParams(n) : defaultPeParams();
  const edgeIds = [];
  const seenEdge = new Set();
  for (const e of incomingPromptEdges(nodeId)) {
    if (!seenEdge.has(e.src_id)) { seenEdge.add(e.src_id); edgeIds.push(e.src_id); }
  }
  const wanted = String(p.input_order || '').split(',').map(s => s.trim()).filter(id => id && seenEdge.has(id));
  const uniqWanted = [];
  for (const id of wanted) if (!uniqWanted.includes(id)) uniqWanted.push(id);
  const ids = [...uniqWanted, ...edgeIds.filter(id => !uniqWanted.includes(id))];
  return ids.map(id => CV.nodes.get(id)).filter(Boolean);
}

function selectOptionsHtml(options, val) {
  const strVal = val === undefined || val === null ? '' : String(val);
  let list = Array.isArray(options) ? options.slice() : [];
  if (strVal && !list.some(o => String(o[0]) === strVal)) list = [[strVal, strVal], ...list];
  return list.map(o => `<option value="${esc(o[0])}" ${String(o[0]) === strVal ? 'selected' : ''}>${esc(o[1])}</option>`).join('');
}

function stylePickOptionsHtml(val) {
  const strVal = String(val || '');
  const byCat = new Map();
  for (const s of CURATED_STYLES) {
    const cat = s.category || 'Styles';
    if (!byCat.has(cat)) byCat.set(cat, []);
    byCat.get(cat).push(s);
  }
  let html = '';
  for (const [cat, items] of byCat) {
    html += `<optgroup label="${esc(cat)}">` + items.map(s =>
      `<option value="${esc(s.id)}" ${s.id === strVal ? 'selected' : ''}>${esc(s.name)}</option>`).join('') + '</optgroup>';
  }
  if (strVal && !CURATED_STYLES.some(s => s.id === strVal)) {
    html = `<option value="${esc(strVal)}" selected>${esc(strVal)}</option>` + html;
  }
  return html;
}

function entityPickOptionsHtml(kind, val) {
  const strVal = String(val || '');
  const items = projectEntityList(kind);
  let html = `<option value="" ${!strVal ? 'selected' : ''}>Auto (from wired card / none)</option>`;
  html += items.map(it => `<option value="${esc(it.id)}" ${it.id === strVal ? 'selected' : ''}>${esc(it.name)}</option>`).join('');
  if (strVal && !items.some(it => it.id === strVal)) html += `<option value="${esc(strVal)}" selected>${esc(strVal)}</option>`;
  return html;
}

function controlHtmlForField(fld, params, node) {
  const key = fld.key;
  const val = params[key];
  const cls = `pe-ctl pe-f-${key}`;
  const common = `data-pe-field="${esc(key)}" data-nid="${esc(node.id)}" data-stop-drag="1"`;
  if (fld.type === 'select') {
    return `<select class="${cls}" ${common}>${selectOptionsHtml(fld.options || [], val)}</select>`;
  }
  if (fld.type === 'style_pick') {
    return `<select class="${cls}" data-pe-style-pick="1" ${common}>${stylePickOptionsHtml(val)}</select>`;
  }
  if (fld.type === 'char_pick' || fld.type === 'loc_pick' || fld.type === 'prop_pick') {
    const kind = fld.type === 'char_pick' ? 'character' : fld.type === 'loc_pick' ? 'location' : 'prop';
    return `<select class="${cls}" ${common}>${entityPickOptionsHtml(kind, val)}</select>`;
  }
  if (fld.type === 'check') {
    return `<input type="checkbox" class="pe-check pe-f-${key}" ${common} ${val ? 'checked' : ''}>`;
  }
  if (fld.type === 'range') {
    return `<div class="pe-range-wrap"><input type="range" class="${cls} pe-range" ${common} min="${fld.min}" max="${fld.max}" step="${fld.step}" value="${esc(val)}"><span class="pe-range-val" data-pe-range-val="${esc(key)}">${esc(val)}</span></div>`;
  }
  if (fld.type === 'textarea') {
    return `<textarea class="${cls} pe-ta" ${common} rows="2" placeholder="${esc(fld.placeholder || '')}">${esc(val)}</textarea>`;
  }
  if (fld.type === 'color') {
    const hex = /^#[0-9a-fA-F]{6}$/.test(String(val || '')) ? String(val) : '#2563eb';
    return `<input type="color" class="pe-color-input pe-f-${key}" ${common} value="${esc(hex)}">`;
  }
  return `<input type="text" class="${cls}" ${common} value="${esc(val === undefined || val === null ? '' : val)}" placeholder="${esc(fld.placeholder || '')}">`;
}

function cardFieldHtml(fld, params, n) {
  if (fld.type === 'check') {
    return `<div class="pe-frow pe-fr-check" data-stop-drag="1"><label class="pe-check-lbl" data-stop-drag="1">${controlHtmlForField(fld, params, n)}<span>${esc(fld.label)}</span></label></div>`;
  }
  return `<div class="pe-frow pe-fr-${fld.type}" data-stop-drag="1"><span class="pe-flbl">${esc(fld.label)}</span>${controlHtmlForField(fld, params, n)}</div>`;
}

function promptSwitchSourceHtml(params, n) {
  const sources = orderedIncomingSources(n.id);
  const cur = String(params.active_src || '');
  let opts = `<option value="" ${!cur ? 'selected' : ''}>Auto (branch #${esc(params.active_branch)})</option>`;
  sources.forEach((s, i) => {
    opts += `<option value="${esc(s.id)}" ${s.id === cur ? 'selected' : ''}>In ${i + 1}: ${esc(truncText(nodeShortName(s), 26))}</option>`;
  });
  if (cur && !sources.some(s => s.id === cur)) opts += `<option value="${esc(cur)}" selected>${esc(cur)}</option>`;
  return `<div class="pe-frow pe-fr-select" data-stop-drag="1"><span class="pe-flbl">Input source</span><select class="pe-ctl pe-f-active_src" data-pe-field="active_src" data-nid="${esc(n.id)}" data-stop-drag="1">${opts}</select></div>`;
}

export function promptEnhCardHtml(n) {
  initPromptEnhCanvasEvents();
  ensurePreviewState();
  const params = readEnhParams(n);
  const def = getEnhDef(params.subtype);
  const info = CV.promptEnhPreview.get(n.id) || null;
  const bypassed = enhNodeBypassed(n);
  const st = statusPillInfo(n, info, params);
  const warns = (info && info.warnings) || [];
  const branches = (info && info.branch_labels) || [];
  const onCard = def.fields.filter(f => f.onCard).slice(0, 4);
  const aiCapable = def.badge === 'AI' || def.badge === 'Local+AI';
  const isNegNode = def.id === 'negative_builder' || def.id === 'negative_merger';
  const neg = (info && info.neg) || '';
  const showNeg = isNegNode || !!neg;
  const inText = info ? info.in_text : (params.base_text || '');
  const outText = info ? info.out : '';
  const cardTitle = n.title || def.name;
  const badgeCls = def.badge === 'AI' ? 'pe-b-ai' : def.badge === 'Local+AI' ? 'pe-b-both' : 'pe-b-local';

  return `<div class="pe-card ${bypassed ? 'pe-is-bypassed' : ''}" data-pe-card="${esc(n.id)}" style="--pe-hdr:${esc(def.color)};--pe-accent:${esc(def.accent)};border-left-color:${esc(def.accent)}">
    <div class="pe-hdr" style="background:${esc(def.color)};border-left-color:${esc(def.accent)}">
      <div class="pe-hdr-main">
        <span class="pe-num-badge" style="background:${esc(def.accent)}">#${def.num}</span>
        <span class="pe-title" data-pe-title title="${esc(def.desc)}">${esc(cardTitle)}</span>
        <button type="button" class="pe-bypass-btn ${bypassed ? 'is-bypass' : 'is-on'}" data-pe-act="bypass" data-nid="${esc(n.id)}" title="Bypass node (D)" data-stop-drag="1">${bypassed ? 'BYPASS' : 'ON'}</button>
      </div>
      <div class="pe-hdr-sub">
        <span class="pe-grp-name">${esc(def.groupLabel)}</span>
        <span class="pe-badge ${badgeCls}">${esc(def.badge)}</span>
      </div>
    </div>
    <div class="pe-fields" data-stop-drag="1">
      ${onCard.map(fld => fld.key === 'active_src' ? promptSwitchSourceHtml(params, n) : cardFieldHtml(fld, params, n)).join('')}
    </div>
    <div class="pe-preview" data-stop-drag="1">
      <div class="pe-io-line" data-stop-drag="1" title="${esc(truncText(inText, 400))}"><span class="pe-io-lbl">IN</span><span class="pe-in-val" data-pe-in-text>${esc(truncText(inText, 110))}</span></div>
      <div class="pe-out-wrap" data-stop-drag="1">
        <div class="pe-io-head"><span>OUT</span><span class="pe-tok-est" data-pe-tokens>${info && info.tokens_est ? esc('~' + info.tokens_est + 't') : ''}</span></div>
        <div class="pe-out-box pe-scroll" data-pe-out-text data-stop-drag="1">${esc(outText)}</div>
      </div>
      <div class="pe-neg-wrap" data-pe-neg-wrap data-stop-drag="1" style="display:${showNeg ? '' : 'none'}">
        <div class="pe-io-head"><span>NEG</span></div>
        <div class="pe-out-box pe-neg-box pe-scroll" data-pe-neg-text data-stop-drag="1">${esc(neg)}</div>
      </div>
    </div>
    <div class="pe-status-row">
      <span class="pe-status-pill ${st.cls}" data-pe-status-pill>${esc(st.text)}</span>
      <span class="pe-branch-pill" data-pe-branch-pill ${branches.length ? '' : 'hidden'} title="Branch labels">${esc(branches.join(', '))}</span>
      <span class="pe-warn-badge" data-pe-warn-badge title="${esc(warns.join('\n'))}" ${warns.length ? '' : 'hidden'}>⚠ ${warns.length}</span>
    </div>
    <div class="pe-actions" data-stop-drag="1">
      ${aiCapable ? `<button type="button" class="pe-btn pe-btn-ai" data-pe-act="run-ai" data-nid="${esc(n.id)}" ${enhAiBusy.has(n.id) ? 'disabled' : ''}>${enhAiBusy.has(n.id) ? 'Running…' : (info && info.cache_state === 'ai_cached' ? 'Re-run AI' : 'Run AI')}</button>` : ''}
      ${aiCapable ? `<button type="button" class="pe-btn" data-pe-act="run-local" data-nid="${esc(n.id)}" title="Cache free local fallback output" ${enhAiBusy.has(n.id) ? 'disabled' : ''}>Run Local</button>` : ''}
      ${def.id === 'freeze_bake' ? `<button type="button" class="pe-btn" data-pe-act="bake" data-nid="${esc(n.id)}">${params.frozen ? 'Re-bake' : 'Bake'}</button>` : ''}
      ${def.id === 'freeze_bake' ? `<button type="button" class="pe-btn" data-pe-act="unfreeze" data-nid="${esc(n.id)}" data-pe-unfreeze-btn="1" style="display:${params.frozen ? '' : 'none'}">Unfreeze</button>` : ''}
      <button type="button" class="pe-btn pe-btn-set" data-pe-act="settings" data-nid="${esc(n.id)}" title="All settings & parameters (double-click card)" aria-label="Settings">⚙</button>
    </div>
    <div class="cv-port-in" data-port-in="${esc(n.id)}" title="Prompt / context input"></div>
    <div class="cv-port-out" data-port-out="${esc(n.id)}" title="Enhanced prompt output — drag to next node or generator">+</div>
  </div>`;
}

export function refreshEnhCardsDom() {
  ensurePreviewState();
  const cards = document.querySelectorAll('.cv-prompt-enh[data-nid]');
  for (const el of cards) {
    const id = el.getAttribute('data-nid');
    const n = CV.nodes.get(id);
    if (!n || n.kind !== 'prompt_enh') continue;
    const params = readEnhParams(n);
    const info = CV.promptEnhPreview.get(id) || null;
    const bypassed = enhNodeBypassed(n);
    el.classList.toggle('pe-is-bypassed', bypassed);
    const inner = el.querySelector('[data-pe-card]');
    if (inner) inner.classList.toggle('pe-is-bypassed', bypassed);

    const setTxt = (sel, txt) => {
      const x = el.querySelector(sel);
      if (x && x.textContent !== txt) x.textContent = txt;
    };
    setTxt('[data-pe-title]', n.title || getEnhDef(params.subtype).name);
    const inText = info ? info.in_text : (params.base_text || '');
    const inEl = el.querySelector('[data-pe-in-text]');
    if (inEl) {
      const nextIn = truncText(inText, 110);
      if (inEl.textContent !== nextIn) inEl.textContent = nextIn;
      inEl.parentElement.title = truncText(inText, 400);
    }
    setTxt('[data-pe-out-text]', info ? (info.out || '') : '');
    const negWrap = el.querySelector('[data-pe-neg-wrap]');
    if (negWrap) {
      const showNeg = params.subtype === 'negative_builder' || params.subtype === 'negative_merger' || !!(info && info.neg);
      negWrap.style.display = showNeg ? '' : 'none';
    }
    setTxt('[data-pe-neg-text]', (info && info.neg) || '');
    setTxt('[data-pe-tokens]', info && info.tokens_est ? '~' + info.tokens_est + 't' : '');

    const st = statusPillInfo(n, info, params);
    const pill = el.querySelector('[data-pe-status-pill]');
    if (pill) {
      if (pill.textContent !== st.text) pill.textContent = st.text;
      pill.className = 'pe-status-pill ' + st.cls;
    }
    const warns = (info && info.warnings) || [];
    const wb = el.querySelector('[data-pe-warn-badge]');
    if (wb) {
      wb.hidden = !warns.length;
      wb.textContent = warns.length ? `⚠ ${warns.length}` : '';
      wb.title = warns.join('\n');
    }
    const branches = (info && info.branch_labels) || [];
    const bp = el.querySelector('[data-pe-branch-pill]');
    if (bp) {
      bp.hidden = !branches.length;
      bp.textContent = branches.join(', ');
    }
    const bb = el.querySelector('.pe-bypass-btn');
    if (bb) {
      bb.textContent = bypassed ? 'BYPASS' : 'ON';
      bb.classList.toggle('is-bypass', bypassed);
      bb.classList.toggle('is-on', !bypassed);
    }
    const runBtn = el.querySelector('[data-pe-act="run-ai"]');
    if (runBtn) {
      runBtn.disabled = enhAiBusy.has(id);
      runBtn.textContent = enhAiBusy.has(id) ? 'Running…' : (info && info.cache_state === 'ai_cached' ? 'Re-run AI' : 'Run AI');
    }
    const runLocBtn = el.querySelector('[data-pe-act="run-local"]');
    if (runLocBtn) runLocBtn.disabled = enhAiBusy.has(id);
    const bakeBtn = el.querySelector('[data-pe-act="bake"]');
    if (bakeBtn) bakeBtn.textContent = params.frozen ? 'Re-bake' : 'Bake';
    const unfrBtn = el.querySelector('[data-pe-unfreeze-btn]');
    if (unfrBtn) unfrBtn.style.display = params.frozen ? '' : 'none';
  }
}

function updateLocalNodeBody(n, bodyJson, title) {
  const applyTo = (obj) => {
    if (!obj) return;
    obj.body = bodyJson;
    if (title !== undefined && title !== null) obj.title = title;
  };
  applyTo(CV.nodes.get(n.id));
  applyTo(CV.nodes.get(n.id) === n ? null : n);
  for (const b of (CV.bundles || [])) {
    for (const bn of ((b.data && b.data.nodes) || [])) {
      if (bn && bn.id === n.id) applyTo(bn);
    }
  }
}

function trackInflightSave(promise) {
  enhInflightSaves.add(promise);
  promise.then(() => enhInflightSaves.delete(promise), () => enhInflightSaves.delete(promise));
  return promise;
}

function flushOneNodeSaveNow(nodeId) {
  const entry = enhSaveTimers.get(nodeId);
  if (!entry) return Promise.resolve(null);
  clearTimeout(entry.timer);
  enhSaveTimers.delete(nodeId);
  const p = runBatch(entry.canvasId, [{ op: 'update', id: nodeId, body: entry.bodyJson }], '').catch(e => {
    toast('Enhancement save failed: ' + ((e && e.message) || e), true, 4500);
    return null;
  });
  trackInflightSave(p);
  return p;
}

function scheduleEnhParamSave(n, bodyJson) {
  const prev = enhSaveTimers.get(n.id);
  if (prev) clearTimeout(prev.timer);
  const entry = {
    canvasId: n.canvas_id,
    bodyJson,
    timer: null,
  };
  entry.timer = setTimeout(() => {
    flushOneNodeSaveNow(n.id).then(() => scheduleEnhPreview());
  }, SAVE_DEBOUNCE_MS);
  enhSaveTimers.set(n.id, entry);
}

export async function flushEnhSaves(nodeId = '') {
  const ids = [];
  for (const [id, entry] of enhSaveTimers) {
    if (!nodeId || id === nodeId) ids.push(id);
  }
  const proms = ids.map(id => flushOneNodeSaveNow(id));
  if (enhInflightSaves.size) proms.push(...Array.from(enhInflightSaves).filter(p => !nodeId));
  if (proms.length) await Promise.all(proms);
  for (const [id, t] of enhTitleTimers) {
    if (nodeId && id !== nodeId) continue;
    clearTimeout(t.timer);
    enhTitleTimers.delete(id);
    const tp = runBatch(t.canvasId, [{ op: 'update', id, title: t.title }], '').catch(e => {
      toast('Rename failed: ' + ((e && e.message) || e), true, 4000);
    });
    trackInflightSave(tp);
  }
  if (enhInflightSaves.size) await Promise.all(Array.from(enhInflightSaves));
}

function applyEnhParamPatch(n, patch, opts = {}) {
  const cur = readEnhParams(n);
  const next = Object.assign({}, cur, patch, { subtype: cur.subtype });
  const bodyJson = writeEnhBody(next);
  updateLocalNodeBody(n, bodyJson);
  if (opts.immediateSave) {
    flushOneNodeSaveNow(n.id);
  } else {
    scheduleEnhParamSave(n, bodyJson);
  }
  if (opts.refreshCards !== false) refreshEnhCardsDom();
  scheduleEnhPreview(opts.immediatePreview ? { immediate: true } : {});
  return next;
}

function scheduleEnhTitleSave(n, newTitle) {
  const title = String(newTitle || '').trim() || getEnhDef(readEnhParams(n).subtype).name;
  updateLocalNodeBody(n, n.body || writeEnhBody(readEnhParams(n)), title);
  const prev = enhTitleTimers.get(n.id);
  if (prev) clearTimeout(prev.timer);
  const timer = setTimeout(() => {
    enhTitleTimers.delete(n.id);
    trackInflightSave(runBatch(n.canvas_id, [{ op: 'update', id: n.id, title }], '').catch(e => toast('Rename failed: ' + ((e && e.message) || e), true))).then(() => scheduleEnhPreview());
  }, SAVE_DEBOUNCE_MS);
  enhTitleTimers.set(n.id, { timer, title, canvasId: n.canvas_id });
  const tEl = document.querySelector(`.cv-prompt-enh[data-nid="${CSS.escape(n.id)}"] [data-pe-title]`);
  if (tEl) tEl.textContent = title;
}

export function toggleEnhBypassForNodes(ids) {
  const nodes = (ids || []).map(id => CV.nodes.get(id)).filter(n => n && n.kind === 'prompt_enh');
  if (!nodes.length) return Promise.resolve();
  const byCanvas = new Map();
  for (const n of nodes) {
    const cur = readEnhParams(n);
    const next = Object.assign({}, cur, { bypassed: !cur.bypassed });
    const bodyJson = writeEnhBody(next);
    updateLocalNodeBody(n, bodyJson);
    if (!byCanvas.has(n.canvas_id)) byCanvas.set(n.canvas_id, []);
    byCanvas.get(n.canvas_id).push({ op: 'update', id: n.id, body: bodyJson });
    const pending = enhSaveTimers.get(n.id);
    if (pending) { clearTimeout(pending.timer); enhSaveTimers.delete(n.id); }
  }
  refreshEnhCardsDom();
  const runs = Array.from(byCanvas.entries()).map(([cid, ops]) =>
    trackInflightSave(runBatch(cid, ops, '').catch(e => { toast('Bypass update failed: ' + ((e && e.message) || e), true); return null; })));
  return Promise.all(runs).then(() => {
    scheduleEnhPreview({ immediate: true });
    if (settingsModal && settingsModal.nodeId) syncModalFromNode();
  });
}

function panelContextValues() {
  const panel = document.querySelector('#cv-imgpanel');
  const panelOpen = !!(panel && (panel.classList.contains('open') || panel.offsetParent !== null || getComputedStyle(panel).display !== 'none'));
  const promptEl = document.querySelector('#cv-imgpanel #cs-ig-prompt');
  const modelEl = document.querySelector('#cv-imgpanel #cs-ig-model');
  const negEl = document.querySelector('#cv-imgpanel [data-ig-input="negative"]');
  return {
    open: panelOpen,
    prompt: promptEl ? promptEl.value : '',
    negative: negEl ? negEl.value : '',
    model: modelEl ? modelEl.value : '',
  };
}

function defaultCanvasIdLocal() {
  const b = (CV.bundles || []).find(x => x.canvas && x.canvas.id) || (CV.bundles || [])[0];
  if (b && b.canvas) return b.canvas.id;
  return (S.canvasData && S.canvasData.canvas && S.canvasData.canvas.id) || '';
}

function enhCanvasIds() {
  const out = new Set();
  for (const b of (CV.bundles || [])) {
    const cid = b.canvas && b.canvas.id;
    if (!cid) continue;
    const has = ((b.data && b.data.nodes) || []).some(n => n && n.kind === 'prompt_enh') ||
      Array.from(CV.nodes.values()).some(n => n && n.kind === 'prompt_enh' && n.canvas_id === cid);
    if (has) out.add(cid);
  }
  for (const n of CV.nodes.values()) if (n && n.kind === 'prompt_enh' && n.canvas_id) out.add(n.canvas_id);
  return out;
}

function projectIdForRequest() {
  if (S.projectId) return S.projectId;
  if (S.bundle && S.bundle.project && S.bundle.project.id) return S.bundle.project.id;
  const b = (CV.bundles || [])[0];
  return (b && b.canvas && b.canvas.project_id) || '';
}

function applyPreviewRespForCanvas(canvasId, resp, genId) {
  ensurePreviewState();
  const changedIds = [];
  if (resp && Array.isArray(resp.nodes)) {
    for (const info of resp.nodes) {
      if (!info || !info.node_id) continue;
      const oldSig = enhNodePreviewSig(info.node_id);
      CV.promptEnhPreview.set(info.node_id, info);
      const newSig = enhNodePreviewSig(info.node_id);
      CV.promptEnhVer += 1;
      CV.promptEnhNodeVer.set(info.node_id, (CV.promptEnhNodeVer.get(info.node_id) || 0) + 1);
      if (oldSig !== newSig) changedIds.push(info.node_id);
    }
  }
  if (genId && resp && resp.gen) {
    CV.promptEnhGenInfo[genId] = resp.gen;
  }
  window.dispatchEvent(new CustomEvent('flick:enh-preview-updated', { detail: { canvasId, generatorNodeId: genId || '', changedIds } }));
}

function runPreviewBatchNow(opts) {
  ensurePreviewState();
  const canvasSet = enhCanvasIds();
  if (opts.canvasId) canvasSet.add(opts.canvasId);
  const anchorId = opts.generatorNodeId !== undefined && opts.generatorNodeId !== null ? opts.generatorNodeId : (CV._peLastGenAnchorId || '');
  if (opts.generatorNodeId !== undefined) CV._peLastGenAnchorId = opts.generatorNodeId || '';
  if (!canvasSet.size && !opts.force) return Promise.resolve(null);

  const panel = panelContextValues();
  const jobs = [];
  const canvasEnhCount = new Map();
  for (const n of CV.nodes.values()) {
    if (n && n.kind === 'prompt_enh' && n.canvas_id) canvasEnhCount.set(n.canvas_id, (canvasEnhCount.get(n.canvas_id) || 0) + 1);
  }
  for (const b of (CV.bundles || [])) {
    const cid = b.canvas && b.canvas.id;
    if (!cid || canvasEnhCount.has(cid)) continue;
    const c = ((b.data && b.data.nodes) || []).filter(n => n && n.kind === 'prompt_enh').length;
    if (c) canvasEnhCount.set(cid, c);
  }

  for (const canvasId of canvasSet) {
    const anchorNode = anchorId ? CV.nodes.get(anchorId) : null;
    let genId = '';
    if (anchorId) {
      if (anchorNode) {
        if (anchorNode.canvas_id === canvasId) genId = anchorId;
      } else if (opts.canvasId === canvasId || (opts.generatorNodeId === anchorId && canvasSet.size === 1)) {
        genId = anchorId;
      }
    }
    const countEnh = canvasEnhCount.get(canvasId) || 0;
    if (!countEnh && !opts.force) {
      if (genId && CV.promptEnhGenInfo[genId] && CV.promptEnhGenInfo[genId].active) {
        CV.promptEnhGenInfo[genId] = { active: false, enh_count: 0, enh_names: [], enh_node_ids: [], warnings: [], ai_needed_ids: [], branch_labels: [] };
        window.dispatchEvent(new CustomEvent('flick:enh-preview-updated', { detail: { canvasId, generatorNodeId: genId } }));
      }
      continue;
    }
    const seq = ++previewSeq;
    const body = {
      project_id: projectIdForRequest(),
      canvas_id: canvasId,
      target_node_id: opts.targetNodeId || '',
      generator_node_id: genId,
      all: true,
      base_prompt: genId ? (opts.basePrompt !== undefined ? opts.basePrompt : (opts.panel && opts.panel.prompt !== undefined ? opts.panel.prompt : panel.prompt)) : (opts.basePrompt || ''),
      base_negative: genId ? (opts.baseNegative !== undefined ? opts.baseNegative : (opts.panel && opts.panel.negative !== undefined ? opts.panel.negative : panel.negative)) : (opts.baseNegative || ''),
      model: opts.model !== undefined ? opts.model : (opts.panel && opts.panel.model !== undefined ? opts.panel.model : panel.model),
      kind: 'image',
    };
    const prevP = previewInflight.get(canvasId);
    const job = (async () => {
      try {
        if (prevP) await prevP.catch(() => {});
        const p = api('/api/v1/prompt-enh/preview', 'POST', body);
        previewInflight.set(canvasId, p);
        const resp = await p;
        if (seq < (lastAppliedSeqByCanvas.get(canvasId) || 0)) return null;
        lastAppliedSeqByCanvas.set(canvasId, seq);
        applyPreviewRespForCanvas(canvasId, resp, genId);
        return resp;
      } catch (e) {
        console.warn('prompt-enh preview failed:', (e && e.message) || e);
        return null;
      } finally {
        // keep latest promise reference until a newer one replaces it
      }
    })();
    jobs.push(job);
  }
  return Promise.all(jobs).then(() => null);
}

export function scheduleEnhPreview(opts = {}) {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  ensurePreviewState();
  if (opts.generatorNodeId !== undefined) CV._peLastGenAnchorId = opts.generatorNodeId || '';
  if (previewTimer) { clearTimeout(previewTimer); previewTimer = null; }
  if (opts.immediate) {
    return runPreviewBatchNow(opts);
  }
  previewTimer = setTimeout(() => {
    previewTimer = null;
    runPreviewBatchNow(opts);
  }, PREVIEW_DEBOUNCE_MS);
  return Promise.resolve();
}

export async function ensureLatestEnhPreview(anchorId) {
  await flushEnhSaves();
  if (!anchorId) return null;
  const n = CV.nodes.get(anchorId);
  try {
    await runPreviewBatchNow({ immediate: true, generatorNodeId: anchorId, canvasId: n ? n.canvas_id : '' });
  } catch (e) {
    console.warn('ensureLatestEnhPreview failed:', e);
  }
  return getGeneratorChainInfo(anchorId);
}

async function runEnhAi(opts = {}) {
  const nodeId = opts.nodeId || '';
  const generatorNodeId = opts.generatorNodeId || '';
  const useLocal = !!opts.useLocal;
  const busyKey = nodeId || ('gen:' + generatorNodeId);
  if (enhAiBusy.has(busyKey)) return null;
  const targetNode = nodeId ? CV.nodes.get(nodeId) : (generatorNodeId ? CV.nodes.get(generatorNodeId) : null);
  const canvasId = (targetNode && targetNode.canvas_id) || opts.canvasId || defaultCanvasIdLocal();
  if (!canvasId) { toast('No canvas available for AI run', true); return null; }
  enhAiBusy.add(busyKey);
  refreshEnhCardsDom();
  if (generatorNodeId) updateChainBarHostOnly(generatorNodeId);
  if (settingsModal && settingsModal.nodeId === nodeId) syncModalToolbarOnly();

  try {
    await flushEnhSaves(nodeId || '');
    const panel = panelContextValues();
    const resp = await api('/api/v1/prompt-enh/run-ai', 'POST', {
      project_id: projectIdForRequest(),
      canvas_id: canvasId,
      target_node_id: nodeId,
      generator_node_id: generatorNodeId,
      all_canvas_stale: !!opts.allCanvasStale,
      force: !useLocal && !!nodeId,
      use_local: useLocal,
      base_prompt: panel.prompt,
      base_negative: panel.negative,
      model: panel.model,
    });
    if (resp && resp.preview) {
      previewSeq += 1;
      lastAppliedSeqByCanvas.set(canvasId, previewSeq);
      applyPreviewRespForCanvas(canvasId, resp.preview, generatorNodeId || CV._peLastGenAnchorId || '');
    }
    const failed = Number((resp && resp.failed) || 0);
    const results = (resp && resp.results) || [];
    if (failed > 0 || results.some(r => r && !r.ok)) {
      const firstBad = results.find(r => r && (!r.ok || r.error));
      const errMsg = (firstBad && firstBad.error) || `${failed || 1} node(s) failed AI run`;
      toast('Prompt chain AI error: ' + errMsg, true, 6500);
    } else if (useLocal) {
      toast('Local fallback cached');
    } else if ((resp && resp.ran) === 0 && !nodeId && !generatorNodeId) {
      toast('No AI nodes needed running');
    } else {
      toast(nodeId ? (useLocal ? 'Local fallback cached' : 'AI prompt generated') : `Chain AI complete — ${Number(resp && resp.ran) || 1} node(s) updated`);
    }
    return resp;
  } catch (e) {
    toast('AI enhancement failed: ' + ((e && e.message) || e), true, 6500);
    return null;
  } finally {
    enhAiBusy.delete(busyKey);
    refreshEnhCardsDom();
    if (generatorNodeId) updateChainBarHostOnly(generatorNodeId);
    if (settingsModal) syncModalToolbarOnly();
  }
}

function copyTextLocal(text) {
  const t = String(text || '');
  if (navigator.clipboard && navigator.clipboard.writeText) {
    return navigator.clipboard.writeText(t).catch(() => fallbackCopy(t));
  }
  return Promise.resolve(fallbackCopy(t));
}

function fallbackCopy(t) {
  const ta = document.createElement('textarea');
  ta.value = t;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  try { document.execCommand('copy'); } catch {}
  ta.remove();
}

function defaultCuratedPrompt() {
  const p = defaultPeParams();
  const st = CURATED_STYLES.find(s => s.id === p.curated_style_id) || CURATED_STYLES[0];
  if (st && !p.curated_style_prompt) {
    p.curated_style_prompt = st.prompt || '';
    if (st) { p.curated_style_name = st.name; p.curated_style_id = st.id; }
  }
  return p;
}

async function afterStructureChange(canvasId) {
  try {
    if (hooks.loadCanvasData) await hooks.loadCanvasData({ quiet: true });
    else window.dispatchEvent(new CustomEvent('flick:refresh-canvas'));
  } catch {}
  if (hooks.syncAll) hooks.syncAll();
  window.dispatchEvent(new CustomEvent('flick:enh-changed'));
  scheduleEnhPreview({ immediate: true, canvasId });
}

export async function createEnhNodeAt(subtype, opts = {}) {
  initPromptEnhCanvasEvents();
  const def = getEnhDef(subtype);
  const canvasId = opts.canvasId || defaultCanvasIdLocal();
  if (!canvasId) { toast('No scene canvas available — switch to a scene canvas first', true); return null; }
  const world = opts.world && Number.isFinite(opts.world.x) ? opts.world : viewportCenterWorld();
  const id = 'pe_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const params = defaultCuratedPrompt();
  params.subtype = def.id;
  if (opts.params && typeof opts.params === 'object') Object.assign(params, opts.params);
  params.subtype = def.id;

  let parentId = opts.parentId || '';
  if (!parentId && hooks.findSectionAtPoint) {
    const sec = hooks.findSectionAtPoint(world.x, world.y, null, true, canvasId);
    if (sec && sec.id) parentId = sec.id;
  }
  const x = Math.round(world.x - 165);
  const y = Math.round(world.y - 160);
  const body = writeEnhBody(params);
  const ops = [{ op: 'add', id, kind: 'prompt_enh', title: def.name, body, canvas_id: canvasId, x, y, w: 330, h: 320, parent_id: parentId, ref_id: '' }];
  if (opts.connectFromId) ops.push({ op: 'edge_add', id: 'e_' + id + '_in', src_id: opts.connectFromId, dst_id: id, role: 'prompt', label: '', canvas_id: canvasId });
  if (opts.connectToId) ops.push({ op: 'edge_add', id: 'e_' + id + '_out', src_id: id, dst_id: opts.connectToId, role: 'prompt', label: '', canvas_id: canvasId });

  try {
    await runBatch(canvasId, ops);
  } catch (e) {
    toast('Could not create enhancement node: ' + ((e && e.message) || e), true, 5000);
    return null;
  }
  S.canvasSel = new Set([id]);
  CV._peLastGenAnchorId = opts.connectToId || CV._peLastGenAnchorId || '';
  await afterStructureChange(canvasId);
  S.canvasSel = new Set([id]);
  if (hooks.syncAll) hooks.syncAll();
  window.dispatchEvent(new CustomEvent('flick:enh-changed'));
  scheduleEnhPreview({ immediate: true, canvasId });
  return id;
}

export async function insertEnhOnEdge(subtype, edgeRef) {
  const edgeId = typeof edgeRef === 'string' ? edgeRef : (edgeRef && edgeRef.id);
  const edge = CV.edgeMap.get(edgeId) || (edgeRef && typeof edgeRef === 'object' && edgeRef.src_id ? edgeRef : null);
  if (!edge) { toast('Wire not found on canvas', true); return null; }
  const src = CV.nodes.get(edge.src_id);
  const dst = CV.nodes.get(edge.dst_id);
  const def = getEnhDef(subtype);
  const canvasId = edge.canvas_id || (src && src.canvas_id) || defaultCanvasIdLocal();
  const nid = 'pe_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const params = defaultCuratedPrompt();
  params.subtype = def.id;
  const midX = src && dst ? (src.x + dst.x) / 2 + src.w / 2 : (src ? src.x + src.w + 180 : 400);
  const midY = src && dst ? (src.y + dst.y) / 2 + src.h / 2 : (src ? src.y : 300);
  const x = Math.round(midX - 165);
  const y = Math.round(midY - 160);
  const ops = [
    { op: 'edge_del', id: edge.id },
    {
      op: 'add', id: nid, kind: 'prompt_enh', title: def.name,
      body: writeEnhBody(params), canvas_id: canvasId,
      x, y, w: 330, h: 320,
      parent_id: (src && src.parent_id) || '', ref_id: '',
    },
    { op: 'edge_add', id: nid + '_leg1', src_id: edge.src_id, dst_id: nid, role: 'prompt', label: '' },
    { op: 'edge_add', id: nid + '_leg2', src_id: nid, dst_id: edge.dst_id, role: 'prompt', label: '' },
  ];
  try {
    await runBatch(canvasId, ops);
  } catch (e) {
    toast('Could not insert enhancement node: ' + ((e && e.message) || e), true, 5000);
    return null;
  }
  S.canvasSel = new Set([nid]);
  CV.selectedEdgeId = '';
  await afterStructureChange(canvasId);
  S.canvasSel = new Set([nid]);
  if (hooks.syncAll) hooks.syncAll();
  toast(`Inserted ${def.name}`);
  return nid;
}

export async function replaceEnhNodeType(nodeId, newSubtype) {
  const n = CV.nodes.get(nodeId);
  if (!n || n.kind !== 'prompt_enh') return false;
  const def = getEnhDef(newSubtype);
  const cur = readEnhParams(n);
  cur.subtype = def.id;
  if (def.id === 'style_director' && !cur.curated_style_prompt) {
    const st = CURATED_STYLES.find(s => s.id === cur.curated_style_id) || CURATED_STYLES[0];
    if (st) { cur.curated_style_id = st.id; cur.curated_style_name = st.name; cur.curated_style_prompt = st.prompt || ''; }
  }
  const body = writeEnhBody(cur);
  updateLocalNodeBody(n, body, def.name);
  try {
    await runBatch(n.canvas_id, [{ op: 'update', id: n.id, title: def.name, body }]);
  } catch (e) {
    toast('Could not replace node type: ' + ((e && e.message) || e), true);
    return false;
  }
  window.dispatchEvent(new CustomEvent('flick:enh-changed'));
  scheduleEnhPreview({ immediate: true });
  toast(`Replaced with ${def.name}`);
  return true;
}

export function enhCategoryMenuItemsForWorld(world, canvasId) {
  return PROMPT_ENH_GROUPS.map((label, gi) => ({
    label,
    icon: 'spark',
    children: PROMPT_ENH_NODES.filter(d => d.group === gi).map(d => ({
      label: d.name,
      icon: 'spark',
      subtitle: `#${d.num} · ${d.badge} — ${truncText(d.desc, 70)}`,
      action: () => { createEnhNodeAt(d.id, { world, canvasId }).catch(e => toast(e.message, true)); },
    })),
  }));
}

export function enhInsertMenuItems(edgeId) {
  return PROMPT_ENH_GROUPS.map((label, gi) => ({
    label,
    icon: 'spark',
    children: PROMPT_ENH_NODES.filter(d => d.group === gi).map(d => ({
      label: d.name,
      icon: 'spark',
      subtitle: `#${d.num} · ${d.badge}`,
      action: () => { insertEnhOnEdge(d.id, edgeId).catch(e => toast(e.message, true)); },
    })),
  }));
}

export function openEnhNodeMenu(x, y, n) {
  if (!n) return;
  const params = readEnhParams(n);
  const def = getEnhDef(params.subtype);
  const info = CV.promptEnhPreview.get(n.id) || null;
  const aiCapable = def.badge === 'AI' || def.badge === 'Local+AI';
  const selEnh = Array.from(S.canvasSel || []).map(id => CV.nodes.get(id)).filter(x => x && x.kind === 'prompt_enh');
  const bypassIds = selEnh.length > 1 && selEnh.some(x => x.id === n.id) ? selEnh.map(x => x.id) : [n.id];

  const items = [
    { label: 'Open settings…', icon: 'settings', subtitle: `${def.name} · ${def.groupLabel}` },
    {
      label: params.bypassed ? 'Enable node' : 'Bypass node', icon: params.bypassed ? 'play' : 'pause', hint: 'D', active: !!params.bypassed,
      action: () => toggleEnhBypassForNodes(bypassIds),
    },
  ];
  if (aiCapable) {
    items.push({ label: info && info.cache_state === 'ai_cached' ? 'Re-run AI' : 'Run AI', icon: 'spark', subtitle: 'Run LLM enhancement on this node', action: () => runEnhAi({ nodeId: n.id }) });
    items.push({ label: 'Run Local fallback', icon: 'play', subtitle: 'Free offline local output cached on this node', action: () => runEnhAi({ nodeId: n.id, useLocal: true }) });
  }
  if (def.id === 'freeze_bake') {
    items.push({
      label: params.frozen ? 'Re-bake output' : 'Bake output', icon: 'lock',
      action: () => bakeEnhNode(n.id),
    });
    if (params.frozen) items.push({ label: 'Unfreeze output', icon: 'unlock', action: () => unfreezeEnhNode(n.id) });
  }
  items.push({ label: 'Rename node…', icon: 'edit', action: () => {
    openEnhSettingsModal(n.id).then(() => {
      if (!settingsModal) return;
      const inp = settingsModal.el.querySelector('[data-pe-modal-title]');
      if (inp) { inp.focus(); inp.select(); }
    });
  } });
  items.push({
    label: 'Replace enhancement type', icon: 'layers', subtitle: 'Keep wires and position — change node type',
    children: PROMPT_ENH_GROUPS.map((label, gi) => ({
      label, icon: 'spark',
      children: PROMPT_ENH_NODES.filter(d => d.group === gi).map(d => ({
        label: d.name, icon: 'spark', active: d.id === def.id,
        action: () => { replaceEnhNodeType(n.id, d.id).catch(e => toast(e.message, true)); },
      })),
    })),
  });
  items.push({ label: 'Copy enhanced output', icon: 'export', action: () => {
    const out = (info && info.out) || readEnhParams(n).frozen_text || '';
    copyTextLocal(out).then(() => toast('Copied enhanced output'));
  } });
  items.push({ divider: true });
  items.push({
    label: 'Delete node', icon: 'x', danger: true,
    action: () => {
      if (hooks.deleteNodes) hooks.deleteNodes([n.id]);
      else runBatch(n.canvas_id, [{ op: 'delete', id: n.id }]).then(() => afterStructureChange(n.canvas_id)).catch(e => toast(e.message, true));
    },
  });
  showExtMenu(x, y, items);
}

async function bakeEnhNode(nodeId) {
  const n = CV.nodes.get(nodeId);
  if (!n) return;
  let info = CV.promptEnhPreview.get(nodeId);
  if (!info || !info.out) {
    await ensureLatestEnhPreview(nodeId);
    info = CV.promptEnhPreview.get(nodeId);
  }
  const next = applyEnhParamPatch(n, {
    frozen: true,
    frozen_text: (info && info.out) || '',
    frozen_neg: (info && info.neg) || '',
  }, { immediatePreview: true });
  await flushEnhSaves(nodeId);
  refreshEnhCardsDom();
  if (settingsModal && settingsModal.nodeId === nodeId) syncModalFromNode();
  toast(`Baked output (${(next.frozen_text || '').length} chars)`);
}

async function unfreezeEnhNode(nodeId) {
  const n = CV.nodes.get(nodeId);
  if (!n) return;
  applyEnhParamPatch(n, { frozen: false }, { immediatePreview: true });
  refreshEnhCardsDom();
  if (settingsModal && settingsModal.nodeId === nodeId) syncModalFromNode();
}

// ---------------- Settings modal ----------------

const UNIVERSAL_FIELD_DEFS = [
  { key: 'base_text', label: 'Base text (input override / fallback)', type: 'textarea', full: true, placeholder: '' },
  { key: 'base_position', label: 'Base position', type: 'select', options: [['fallback', 'Fallback (only if input empty)'], ['prepend', 'Prepend before input'], ['append', 'Append after input']] },
  { key: 'base_negative', label: 'Base negative', type: 'textarea', full: true, placeholder: '' },
];

function modalFieldCellHtml(fld, draft, n) {
  const isFull = !!fld.full || fld.type === 'textarea';
  if (fld.type === 'check') {
    return `<div class="pe-mfield pe-mf-check"><label class="pe-m-check-lbl">${controlHtmlForField(fld, draft, n)}<span>${esc(fld.label)}</span></label></div>`;
  }
  return `<div class="pe-mfield ${isFull ? 'full' : ''}"><label class="pe-mlabel">${esc(fld.label)}</label>${controlHtmlForField(fld, draft, n)}</div>`;
}

function connectedInputsHtml(nodeId, draft) {
  const sources = orderedIncomingSources(nodeId);
  if (!sources.length) {
    return `<div class="pe-conn-empty">No incoming <code>prompt</code> wires yet — connect a note or another enhancement node to this node's left port.</div>`;
  }
  let rows = sources.map((s, i) => `<div class="pe-conn-row">
    <span class="pe-conn-idx">#${i + 1}</span>
    <span class="pe-conn-name" title="${esc(s.id)}">${esc(truncText(nodeShortName(s), 42))}</span>
    <span class="pe-conn-ord-btns">
      <button type="button" class="pe-mini-btn" data-pe-order-act="up" data-pe-order-idx="${i}" ${i === 0 ? 'disabled' : ''} title="Move up">↑</button>
      <button type="button" class="pe-mini-btn" data-pe-order-act="down" data-pe-order-idx="${i}" ${i === sources.length - 1 ? 'disabled' : ''} title="Move down">↓</button>
    </span>
  </div>`).join('');
  if (draft.subtype === 'prompt_switch') {
    let opts = `<option value="" ${!draft.active_src ? 'selected' : ''}>Auto by active branch #${esc(draft.active_branch)}</option>`;
    opts += sources.map((s, i) => `<option value="${esc(s.id)}" ${s.id === draft.active_src ? 'selected' : ''}>${esc(`#${i + 1} · ${nodeShortName(s)}`)}</option>`).join('');
    if (draft.active_src && !sources.some(s => s.id === draft.active_src)) opts += `<option value="${esc(draft.active_src)}" selected>${esc(draft.active_src)}</option>`;
    rows += `<div class="pe-conn-switch"><label>Active switch input</label><select class="pe-ctl" data-pe-field="active_src" data-nid="${esc(nodeId)}">${opts}</select></div>`;
  } else {
    rows += `<div class="pe-conn-hint">Order stored in <code>input_order</code> (CSV of source node ids).</div>`;
  }
  return rows;
}

function refreshConnectedInputsDom() {
  if (!settingsModal) return;
  const host = settingsModal.el.querySelector('[data-pe-connected-host]');
  if (host) host.innerHTML = connectedInputsHtml(settingsModal.nodeId, settingsModal.draft);
}

function syncModalPanes() {
  if (!settingsModal) return;
  const { nodeId, el } = settingsModal;
  const info = CV.promptEnhPreview.get(nodeId) || null;
  const params = readEnhParams(CV.nodes.get(nodeId) || { body: JSON.stringify(settingsModal.draft) });
  const inEl = el.querySelector('[data-pe-m-in]');
  const outEl = el.querySelector('[data-pe-m-out]');
  const negEl = el.querySelector('[data-pe-m-neg]');
  const negWrap = el.querySelector('[data-pe-m-neg-wrap]');
  if (inEl) inEl.textContent = info ? (info.in_text || '') : (params.base_text || '');
  if (outEl) outEl.textContent = info ? (info.out || '') : (params.frozen ? params.frozen_text : '');
  if (negEl) negEl.textContent = info ? (info.neg || '') : '';
  if (negWrap) {
    const isNegNode = params.subtype === 'negative_builder' || params.subtype === 'negative_merger';
    negWrap.style.display = (isNegNode || (info && info.neg)) ? '' : 'none';
  }
  const st = statusPillInfo({ id: nodeId }, info, params);
  const stEl = el.querySelector('[data-pe-m-status]');
  if (stEl) { stEl.textContent = st.text; stEl.className = 'pe-status-pill ' + st.cls; }
  const warnEl = el.querySelector('[data-pe-m-warns]');
  if (warnEl) {
    const w = (info && info.warnings) || [];
    warnEl.textContent = w.join('\n');
    warnEl.style.display = w.length ? '' : 'none';
  }
}

function syncModalToolbarOnly() {
  if (!settingsModal) return;
  const { nodeId, el } = settingsModal;
  const n = CV.nodes.get(nodeId);
  if (!n) return;
  const params = readEnhParams(n);
  const def = getEnhDef(params.subtype);
  const info = CV.promptEnhPreview.get(nodeId) || null;
  const bb = el.querySelector('[data-pe-mact="bypass"]');
  if (bb) { bb.textContent = params.bypassed ? 'Enable node' : 'Bypass'; bb.classList.toggle('active', !!params.bypassed); }
  const rb = el.querySelector('[data-pe-mact="run-ai"]');
  if (rb) { rb.disabled = enhAiBusy.has(nodeId); rb.textContent = enhAiBusy.has(nodeId) ? 'Running…' : (info && info.cache_state === 'ai_cached' ? 'Re-run AI' : 'Run AI'); }
  const rlb = el.querySelector('[data-pe-mact="run-local"]');
  if (rlb) rlb.disabled = enhAiBusy.has(nodeId);
  const bakeB = el.querySelector('[data-pe-mact="bake"]');
  if (bakeB) bakeB.textContent = params.frozen ? 'Re-bake' : 'Bake';
  const unfB = el.querySelector('[data-pe-mact="unfreeze"]');
  if (unfB) unfB.style.display = params.frozen ? '' : 'none';
  void def;
}

function syncModalFromNode() {
  if (!settingsModal) return;
  const n = CV.nodes.get(settingsModal.nodeId);
  if (!n) return;
  const params = readEnhParams(n);
  settingsModal.draft = params;
  settingsModal.el.querySelectorAll('[data-pe-field]').forEach(ctrl => {
    const k = ctrl.getAttribute('data-pe-field');
    if (!(k in params)) return;
    if (document.activeElement === ctrl && ctrl.type !== 'checkbox') return;
    if (ctrl.type === 'checkbox') ctrl.checked = !!params[k];
    else if (ctrl.type !== 'range') ctrl.value = params[k];
  });
  settingsModal.el.querySelectorAll('[data-pe-range-val]').forEach(sp => {
    const k = sp.getAttribute('data-pe-range-val');
    if (k in params) sp.textContent = params[k];
  });
  syncModalPanes();
  syncModalToolbarOnly();
  refreshConnectedInputsDom();
}

function readControlValue(el) {
  if (el.type === 'checkbox') return !!el.checked;
  if (el.type === 'range' || el.type === 'number') return Number(el.value);
  return el.value;
}

export async function openEnhSettingsModal(nodeId) {
  initPromptEnhCanvasEvents();
  const n = CV.nodes.get(nodeId);
  if (!n || n.kind !== 'prompt_enh') return null;
  await flushEnhSaves(nodeId);
  const curNode = CV.nodes.get(nodeId) || n;
  closeEnhSettingsModal();

  const params = readEnhParams(curNode);
  const def = getEnhDef(params.subtype);
  const draft = Object.assign({}, params);
  const aiCapable = def.badge === 'AI' || def.badge === 'Local+AI';

  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop pe-settings-backdrop';
  backdrop.style.zIndex = '1250';

  const skipKeys = new Set(['subtype', 'bypassed', 'frozen_text', 'frozen_neg', 'active_src']);
  const seenKeys = new Set(UNIVERSAL_FIELD_DEFS.map(f => f.key));
  const modalFields = UNIVERSAL_FIELD_DEFS.concat(def.fields.filter(f => {
    if (skipKeys.has(f.key) || seenKeys.has(f.key)) return false;
    seenKeys.add(f.key);
    return true;
  }));

  backdrop.innerHTML = `<div class="pe-modal" role="dialog" aria-modal="true" style="border-top:3px solid ${esc(def.accent)}">
    <div class="pe-m-hdr">
      <span class="pe-num-badge" style="background:${esc(def.accent)}">#${def.num}</span>
      <div class="pe-m-title-wrap">
        <div class="pe-m-def-name">${esc(def.name)} <span class="pe-badge ${def.badge === 'AI' ? 'pe-b-ai' : def.badge === 'Local+AI' ? 'pe-b-both' : 'pe-b-local'}">${esc(def.badge)}</span> <span class="pe-m-grp">${esc(def.groupLabel)}</span></div>
        <input type="text" class="pe-m-title-inp" data-pe-modal-title value="${esc(curNode.title || def.name)}" placeholder="Node title…">
      </div>
      <button type="button" class="pe-m-close" data-pe-modal-close="1" title="Close (Esc)" aria-label="Close">×</button>
    </div>
    <div class="pe-m-toolbar">
      <button type="button" class="pe-btn ${params.bypassed ? 'active' : ''}" data-pe-mact="bypass">${params.bypassed ? 'Enable node' : 'Bypass'}</button>
      ${aiCapable ? `<button type="button" class="pe-btn pe-btn-ai" data-pe-mact="run-ai">Run AI</button>` : ''}
      ${aiCapable ? `<button type="button" class="pe-btn" data-pe-mact="run-local">Run Local</button>` : ''}
      ${def.id === 'freeze_bake' ? `<button type="button" class="pe-btn" data-pe-mact="bake">${params.frozen ? 'Re-bake' : 'Bake'}</button>` : ''}
      ${def.id === 'freeze_bake' ? `<button type="button" class="pe-btn" data-pe-mact="unfreeze" style="display:${params.frozen ? '' : 'none'}">Unfreeze</button>` : ''}
      <span class="pe-m-tb-sep"></span>
      <button type="button" class="pe-btn" data-pe-mact="copy-out">Copy OUT</button>
      <button type="button" class="pe-btn" data-pe-mact="copy-json">Copy JSON settings</button>
      <button type="button" class="pe-btn" data-pe-mact="paste-json">Paste JSON settings</button>
    </div>
    <div class="pe-json-paste-wrap" data-pe-json-wrap style="display:none">
      <textarea class="pe-ctl" data-pe-json-paste rows="4" placeholder='{"strength": "balanced", ...}'></textarea>
      <div><button type="button" class="pe-btn pe-btn-ai" data-pe-mact="apply-json">Apply JSON to params</button></div>
    </div>
    <div class="pe-m-scroll pe-modal-scroll pe-scroll">
      <div class="pe-m-desc">${esc(def.desc)}</div>
      <div class="pe-m-io-grid">
        <div class="pe-m-io-col"><div class="pe-m-io-hdr">IN · input to this node</div><div class="pe-m-io-box pe-scroll" data-pe-m-in></div></div>
        <div class="pe-m-io-col"><div class="pe-m-io-hdr">OUT · enhanced output</div><div class="pe-m-io-box pe-m-out-box pe-scroll" data-pe-m-out></div></div>
      </div>
      <div class="pe-m-neg-wrap" data-pe-m-neg-wrap>
        <div class="pe-m-io-hdr">NEG · negative prompt</div>
        <div class="pe-m-io-box pe-m-neg-box pe-scroll" data-pe-m-neg></div>
      </div>
      <div class="pe-m-status-bar"><span class="pe-status-pill" data-pe-m-status></span><span class="pe-m-warns" data-pe-m-warns></span></div>

      ${(def.id === 'prompt_merge' || def.id === 'prompt_switch') ? `<div class="pe-m-section">
        <div class="pe-m-sec-title">${def.id === 'prompt_merge' ? 'Connected inputs & merge order' : 'Connected inputs & switch source'}</div>
        <div class="pe-conn-list" data-pe-connected-host>${connectedInputsHtml(nodeId, draft)}</div>
      </div>` : ''}

      <div class="pe-m-section">
        <div class="pe-m-sec-title">Parameters (${modalFields.length})</div>
        <div class="pe-m-field-grid">${modalFields.map(fld => modalFieldCellHtml(fld, draft, curNode)).join('')}</div>
      </div>
    </div>
  </div>`;

  const onPrev = () => { syncModalPanes(); syncModalToolbarOnly(); };
  const onKey = (e) => {
    if (!settingsModal) return;
    if (e.key === 'Escape') {
      if (pickerModal) return;
      e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
      closeEnhSettingsModal();
    }
  };

  document.body.appendChild(backdrop);
  settingsModal = { nodeId, el: backdrop, draft, onPrev, onKey };

  window.addEventListener('flick:enh-preview-updated', onPrev);
  window.addEventListener('keydown', onKey, { capture: true });

  backdrop.addEventListener('click', e => {
    if (e.target === backdrop) { closeEnhSettingsModal(); return; }
    const t = e.target;
    if (!(t instanceof Element)) return;
    if (t.closest('[data-pe-modal-close]')) { closeEnhSettingsModal(); return; }
    const ordBtn = t.closest('[data-pe-order-act]');
    if (ordBtn) {
      e.preventDefault(); e.stopPropagation();
      const idx = Number(ordBtn.dataset.peOrderIdx);
      const act = ordBtn.dataset.peOrderAct;
      const sources = orderedIncomingSources(nodeId);
      const swapIdx = act === 'up' ? idx - 1 : idx + 1;
      if (idx < 0 || idx >= sources.length || swapIdx < 0 || swapIdx >= sources.length) return;
      const ids = sources.map(s => s.id);
      const tmp = ids[idx]; ids[idx] = ids[swapIdx]; ids[swapIdx] = tmp;
      applyModalPatch({ input_order: ids.join(',') }, { keepConnectedOrderFocus: { idx: swapIdx, act } });
      return;
    }
    const mBtn = t.closest('[data-pe-mact]');
    if (mBtn) {
      e.preventDefault(); e.stopPropagation();
      handleModalAction(mBtn.dataset.peMact, mBtn);
      return;
    }
    if (t.closest('button')) e.stopPropagation();
  });

  backdrop.addEventListener('input', e => {
    const t = e.target;
    if (!(t instanceof Element)) return;
    if (t.matches('[data-pe-modal-title]')) return;
    const fieldEl = t.closest('[data-pe-field]');
    if (!fieldEl) return;
    e.stopPropagation();
    const ftype = fieldEl.dataset && fieldEl.getAttribute('data-pe-field');
    const isTextLike = fieldEl.tagName === 'TEXTAREA' || (fieldEl.tagName === 'INPUT' && ['text', 'range', 'color'].includes(fieldEl.type));
    if (!isTextLike) return;
    handleModalFieldInput(fieldEl, ftype);
  });

  backdrop.addEventListener('change', e => {
    const t = e.target;
    if (!(t instanceof Element)) return;
    if (t.matches('[data-pe-modal-title]')) {
      scheduleEnhTitleSave(CV.nodes.get(nodeId) || n, t.value);
      return;
    }
    const fieldEl = t.closest('[data-pe-field]');
    if (!fieldEl) return;
    e.stopPropagation();
    handleModalFieldInput(fieldEl, fieldEl.getAttribute('data-pe-field'));
  });

  backdrop.addEventListener('pointerdown', e => {
    e.stopPropagation();
  });

  scheduleEnhPreview({ immediate: true, targetNodeId: nodeId, generatorNodeId: CV._peLastGenAnchorId || '' });
  syncModalPanes();
  syncModalToolbarOnly();
  return backdrop;
}

function handleModalFieldInput(ctrl, key) {
  if (!settingsModal || !key) return;
  const val = readControlValue(ctrl);
  const row = ctrl.closest('.pe-mfield, .pe-conn-switch');
  if (row) row.querySelectorAll(`[data-pe-range-val="${CSS.escape(key)}"]`).forEach(sp => { sp.textContent = val; });
  if (ctrl.getAttribute('data-pe-style-pick') === '1' || key === 'curated_style_id') {
    const st = CURATED_STYLES.find(s => s.id === String(val));
    applyModalPatch({
      curated_style_id: String(val),
      curated_style_name: st ? st.name : '',
      curated_style_prompt: st ? st.prompt : '',
      style_source: 'curated',
    });
    settingsModal.draft.style_source = 'curated';
    settingsModal.el.querySelectorAll('[data-pe-field="style_source"]').forEach(sel => { sel.value = 'curated'; });
    return;
  }
  applyModalPatch({ [key]: val });
}

function applyModalPatch(patch, opts = {}) {
  if (!settingsModal) return;
  const { nodeId } = settingsModal;
  const n = CV.nodes.get(nodeId);
  if (!n) return;
  Object.assign(settingsModal.draft, patch);
  applyEnhParamPatch(n, patch, { refreshCards: true });
  syncModalPanes();
  syncModalToolbarOnly();
  if ('input_order' in patch || 'active_branch' in patch) refreshConnectedInputsDom();
  if (opts.keepConnectedOrderFocus) {
    const host = settingsModal.el.querySelector('[data-pe-connected-host]');
    if (host) {
      const b = host.querySelector(`[data-pe-order-act="${opts.keepConnectedOrderFocus.act}"][data-pe-order-idx="${opts.keepConnectedOrderFocus.idx}"]`);
      if (b) b.focus();
    }
  }
}

function handleModalAction(act, btn) {
  if (!settingsModal) return;
  const nodeId = settingsModal.nodeId;
  const n = CV.nodes.get(nodeId);
  if (!n) return;
  if (act === 'bypass') {
    const params = readEnhParams(n);
    applyModalPatch({ bypassed: !params.bypassed });
    return;
  }
  if (act === 'run-ai') { runEnhAi({ nodeId }); return; }
  if (act === 'run-local') { runEnhAi({ nodeId, useLocal: true }); return; }
  if (act === 'bake') { bakeEnhNode(nodeId); return; }
  if (act === 'unfreeze') { unfreezeEnhNode(nodeId); return; }
  if (act === 'copy-out') {
    const info = CV.promptEnhPreview.get(nodeId);
    const txt = (info && info.out) || settingsModal.draft.frozen_text || '';
    copyTextLocal(txt).then(() => toast('Copied OUT prompt'));
    return;
  }
  if (act === 'copy-json') {
    copyTextLocal(writeEnhBody(readEnhParams(n))).then(() => toast('Copied params JSON'));
    return;
  }
  if (act === 'paste-json') {
    const w = settingsModal.el.querySelector('[data-pe-json-wrap]');
    if (w) {
      w.style.display = w.style.display === 'none' ? '' : 'none';
      if (w.style.display !== 'none') { const ta = w.querySelector('[data-pe-json-paste]'); if (ta) ta.focus(); }
    }
    return;
  }
  if (act === 'apply-json') {
    const ta = settingsModal.el.querySelector('[data-pe-json-paste]');
    try {
      const obj = JSON.parse(ta ? ta.value : '');
      if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw new Error('Expected a JSON object');
      const clean = {};
      for (const k of Object.keys(obj)) {
        if (!(k in PE_PARAM_DEFAULTS)) continue;
        if (k === 'subtype' || k === 'bypassed') continue;
        clean[k] = obj[k];
      }
      applyModalPatch(clean);
      // refresh all modal control values
      settingsModal.el.querySelectorAll('[data-pe-field]').forEach(c => {
        const k = c.getAttribute('data-pe-field');
        if (!(k in clean)) return;
        if (c.type === 'checkbox') c.checked = !!clean[k];
        else c.value = clean[k];
        if (c.type === 'range') {
          const mfield = c.closest('.pe-mfield');
          if (mfield) mfield.querySelectorAll('[data-pe-range-val]').forEach(sp => { sp.textContent = clean[k]; });
        }
      });
      const wrapEl = settingsModal.el.querySelector('[data-pe-json-wrap]');
      if (wrapEl) wrapEl.style.display = 'none';
      toast('Applied JSON settings');
    } catch (err) {
      toast('Invalid JSON: ' + ((err && err.message) || err), true);
    }
    void btn;
  }
}

export function closeEnhSettingsModal() {
  if (!settingsModal) return;
  const m = settingsModal;
  settingsModal = null;
  window.removeEventListener('flick:enh-preview-updated', m.onPrev);
  window.removeEventListener('keydown', m.onKey, { capture: true });
  m.el.remove();
}

// ---------------- Searchable 90-node picker modal ----------------

function pickerFilteredList(state) {
  const q = String(state.query || '').trim().toLowerCase();
  return PROMPT_ENH_NODES.filter(d => {
    if (state.group >= 0 && d.group !== state.group) return false;
    if (!q) return true;
    const hay = `${d.name} ${d.groupLabel} ${d.desc} ${d.num} #${d.num} ${d.badge}`.toLowerCase();
    return q.split(/\s+/).every(part => hay.includes(part));
  });
}

function renderPickerGrid() {
  if (!pickerModal) return;
  const st = pickerModal;
  st.filtered = pickerFilteredList(st);
  if (st.selIdx >= st.filtered.length) st.selIdx = Math.max(0, st.filtered.length - 1);
  const grid = st.el.querySelector('[data-pe-pk-grid]');
  if (grid) {
    grid.innerHTML = st.filtered.length ? st.filtered.map((d, i) => `<button type="button" class="pe-pk-item ${i === st.selIdx ? 'sel' : ''}" data-pe-pk-id="${esc(d.id)}" style="--pe-hdr:${esc(d.color)};--pe-accent:${esc(d.accent)}">
      <div class="pe-pk-top"><span class="pe-num-badge" style="background:${esc(d.accent)}">#${d.num}</span><span class="pe-pk-name">${esc(d.name)}</span><span class="pe-badge ${d.badge === 'AI' ? 'pe-b-ai' : d.badge === 'Local+AI' ? 'pe-b-both' : 'pe-b-local'}">${esc(d.badge)}</span></div>
      <div class="pe-pk-grp">${esc(d.groupLabel)}</div>
      <div class="pe-pk-desc">${esc(d.desc)}</div>
    </button>`).join('') : `<div class="pe-pk-empty">No enhancement nodes match "${esc(st.query)}"</div>`;
  }
  const cnt = st.el.querySelector('[data-pe-pk-count]');
  if (cnt) cnt.textContent = `${st.filtered.length} of 90`;
  st.el.querySelectorAll('[data-pe-cat]').forEach(chip => {
    const c = Number(chip.getAttribute('data-pe-cat'));
    chip.classList.toggle('active', c === st.group);
  });
}

export function openEnhPickerModal(opts = {}) {
  initPromptEnhCanvasEvents();
  closeEnhPickerModal();
  const state = { opts, query: '', group: -1, filtered: PROMPT_ENH_NODES.slice(), selIdx: 0, el: null, onKey: null };

  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop pe-picker-backdrop';
  backdrop.style.zIndex = '1260';
  const title = opts.mode === 'insert' ? 'Insert Enhancement into Wire' : (opts.replaceNodeId ? 'Replace Enhancement Type' : 'Add Enhancement Node');
  const subtitle = opts.mode === 'insert'
    ? 'Choose a node — the selected wire is replaced with two prompt wires through the new node (one undo step).'
    : 'Search or filter all 90 Nuke-style prompt enhancement nodes. Click to place on canvas.';

  backdrop.innerHTML = `<div class="pe-modal pe-picker-modal" role="dialog" aria-modal="true">
    <div class="pe-m-hdr">
      <span class="pe-pk-spark">${icon('spark', 18)}</span>
      <div class="pe-m-title-wrap"><div class="pe-m-def-name" style="font-size:15px">${esc(title)}</div><div class="pe-pk-sub">${esc(subtitle)}</div></div>
      <span class="pe-pk-count" data-pe-pk-count>90 of 90</span>
      <button type="button" class="pe-m-close" data-pe-pk-close="1" title="Close (Esc)" aria-label="Close">×</button>
    </div>
    <div class="pe-pk-controls">
      <input type="text" class="pe-pk-search" data-pe-pk-search placeholder="Search by name, #number, group or effect (e.g. rembrandt, film stock, negative)…" autocomplete="off">
      <div class="pe-pk-chips">
        <button type="button" class="pe-pk-chip active" data-pe-cat="-1">All</button>
        ${PROMPT_ENH_GROUPS.map((g, gi) => `<button type="button" class="pe-pk-chip" data-pe-cat="${gi}" title="${esc(g)}">${esc(g.split(' & ')[0])}</button>`).join('')}
      </div>
    </div>
    <div class="pe-pk-grid pe-modal-scroll pe-scroll" data-pe-pk-grid></div>
    <div class="pe-pk-foot">↑ ↓ navigate · Enter add · Esc close</div>
  </div>`;

  state.el = backdrop;
  const pickById = (id) => {
    const d = PROMPT_ENH_NODES.find(x => x.id === id) || pickerFilteredList(state)[0];
    if (!d) return;
    const o = state.opts || {};
    closeEnhPickerModal();
    runPickerPick(d, o);
  };

  state.onKey = (e) => {
    if (!pickerModal) return;
    if (e.key === 'Escape') {
      e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
      closeEnhPickerModal();
      return;
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault(); e.stopPropagation();
      const n = state.filtered.length;
      if (!n) return;
      state.selIdx = (state.selIdx + (e.key === 'ArrowDown' ? 1 : -1) + n) % n;
      renderPickerGrid();
      const sel = backdrop.querySelector('.pe-pk-item.sel');
      if (sel) sel.scrollIntoView({ block: 'nearest' });
      return;
    }
    if (e.key === 'Enter') {
      if (e.target && e.target.tagName === 'BUTTON' && e.target.hasAttribute('data-pe-cat')) return;
      e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
      const chosen = state.filtered[state.selIdx] || state.filtered[0];
      if (chosen) pickById(chosen.id);
    }
  };

  backdrop.addEventListener('click', e => {
    if (e.target === backdrop || (e.target instanceof Element && e.target.closest('[data-pe-pk-close]'))) {
      e.preventDefault(); e.stopPropagation();
      closeEnhPickerModal();
      return;
    }
    const chip = e.target instanceof Element ? e.target.closest('[data-pe-cat]') : null;
    if (chip) {
      e.preventDefault(); e.stopPropagation();
      state.group = Number(chip.getAttribute('data-pe-cat'));
      state.selIdx = 0;
      renderPickerGrid();
      return;
    }
    const item = e.target instanceof Element ? e.target.closest('[data-pe-pk-id]') : null;
    if (item) {
      e.preventDefault(); e.stopPropagation();
      pickById(item.getAttribute('data-pe-pk-id'));
    }
  });

  backdrop.addEventListener('input', e => {
    const t = e.target;
    if (t && t.matches('[data-pe-pk-search]')) {
      state.query = t.value;
      if (t.value.trim() && state.group !== -1) state.group = -1;
      state.selIdx = 0;
      renderPickerGrid();
    }
  });

  document.body.appendChild(backdrop);
  pickerModal = state;
  renderPickerGrid();
  window.addEventListener('keydown', state.onKey, { capture: true });
  const inp = backdrop.querySelector('[data-pe-pk-search]');
  if (inp) setTimeout(() => inp.focus({ preventScroll: true }), 10);
  return backdrop;
}

function runPickerPick(d, opts) {
  try {
    if (typeof opts.onPick === 'function') { Promise.resolve(opts.onPick(d, opts)).catch(e => toast((e && e.message) || 'Pick failed', true)); return; }
    if (opts.mode === 'insert' && opts.edge) { insertEnhOnEdge(d.id, opts.edge); return; }
    if (opts.replaceNodeId) { replaceEnhNodeType(opts.replaceNodeId, d.id); return; }
    createEnhNodeAt(d.id, opts).catch(e => toast(e.message, true));
  } catch (e) {
    toast((e && e.message) || 'Could not place enhancement node', true);
  }
}

export function closeEnhPickerModal() {
  if (!pickerModal) return;
  window.removeEventListener('keydown', pickerModal.onKey, { capture: true });
  pickerModal.el.remove();
  pickerModal = null;
}

// ---------------- Generator chain bar in #cv-imgpanel ----------------

export function enhChainBarHtml(anchorId) {
  ensurePreviewState();
  const info = anchorId ? CV.promptEnhGenInfo[anchorId] : null;
  if (!info || !info.active) return '';
  const ids = Array.isArray(info.enh_node_ids) ? info.enh_node_ids : [];
  const names = Array.isArray(info.enh_names) ? info.enh_names : [];
  const aiNeeded = Array.isArray(info.ai_needed_ids) ? info.ai_needed_ids : [];
  const warns = Array.isArray(info.warnings) ? info.warnings : [];
  const branches = Array.from(new Set((Array.isArray(info.branch_labels) ? info.branch_labels : []).filter(Boolean)));
  const count = Number(info.enh_count) || ids.length || names.length;

  let modelLbl = 'selected model';
  const modelSel = document.querySelector('#cv-imgpanel #cs-ig-model');
  if (modelSel) {
    const opt = modelSel.selectedOptions && modelSel.selectedOptions[0];
    modelLbl = (opt && opt.textContent ? opt.textContent : modelSel.value) || modelLbl;
    modelLbl = modelLbl.replace(/\s*\$[^\n]*$/, '').trim() || modelLbl;
  } else if (CV.promptEnhGenInfo.model) {
    modelLbl = String(CV.promptEnhGenInfo.model);
  }

  const chips = (names.length ? names : ids.map((_, i) => `Node ${i + 1}`)).map((nm, i) => {
    const id = ids[i] || '';
    const nInfo = id && CV.promptEnhPreview ? CV.promptEnhPreview.get(id) : null;
    const stCls = !nInfo ? '' : nInfo.bypassed ? 'pe-chip-bypass' : nInfo.cache_state === 'ai_cached' ? 'pe-chip-cached' : (nInfo.cache_state === 'ai_needed' || nInfo.cache_state === 'ai_stale') ? 'pe-chip-need' : '';
    return `<button type="button" class="pe-chain-chip ${stCls}" data-pe-chain-node="${esc(id)}" title="Locate and select this enhancement node">${esc(truncText(nm || (id ? '#' + i : 'Node'), 28))}</button>`;
  });
  const chipsHtml = [];
  chips.forEach((c, i) => { if (i) chipsHtml.push('<span class="pe-chain-arrow">→</span>'); chipsHtml.push(c); });

  return `<div class="cs-ig-enh-bar" data-pe-chain-bar="${esc(anchorId)}">
    <div class="pe-chain-hdr">
      <span class="pe-chain-title">✦ Prompt chain active · ${count} enhancement node${count === 1 ? '' : 's'}</span>
      ${aiNeeded.length ? `<button type="button" class="pe-chain-btn pe-chain-run-ai" data-pe-chain-act="run-ai" data-anchor="${esc(anchorId)}" title="Run all stale/missing AI nodes feeding this generator" ${enhAiBusy.has('gen:' + anchorId) ? 'disabled' : ''}>${enhAiBusy.has('gen:' + anchorId) ? 'Running…' : `Run AI (${aiNeeded.length})`}</button>` : ''}
      <button type="button" class="pe-chain-btn" data-pe-chain-act="copy" data-anchor="${esc(anchorId)}" title="Copy compiled chain prompt">Copy final</button>
    </div>
    ${branches.length ? `<div class="pe-chain-branches">${branches.map(b => `<span class="pe-chain-branch-pill">${esc(b)}</span>`).join('')}</div>` : ''}
    <div class="pe-chain-chips">${chipsHtml.join('')}</div>
    ${warns.length ? `<div class="pe-chain-warns">${warns.map(w => `<div class="pe-chain-warn">⚠ ${esc(w)}</div>`).join('')}</div>` : ''}
    ${aiNeeded.length ? `<div class="pe-chain-note">Using local preview for ${aiNeeded.length} AI node(s) not yet run — click Run AI to generate with full LLM output.</div>` : ''}
    <details class="pe-chain-details">
      <summary>Final prompt that will be sent to ${esc(modelLbl)}</summary>
      <div class="pe-chain-lbl">Positive prompt</div>
      <div class="pe-chain-pre pe-scroll">${esc(info.prompt || '')}</div>
      ${info.negative_prompt ? `<div class="pe-chain-lbl">Negative prompt</div><div class="pe-chain-pre pe-neg-pre pe-scroll">${esc(info.negative_prompt)}</div>` : ''}
    </details>
  </div>`;
}

function updateChainBarHostOnly(anchorId) {
  const host = document.getElementById('cs-ig-enh-chain-host');
  if (host && anchorId) host.innerHTML = enhChainBarHtml(anchorId);
}

function locateEnhNodeOnCanvas(nodeId) {
  const n = CV.nodes.get(nodeId);
  S.canvasSel = new Set([nodeId]);
  CV.selectedEdgeId = '';
  window.dispatchEvent(new CustomEvent('flick:locate-node', {
    detail: { nodeId, sceneId: (n && n.scene_id) || '', canvasId: (n && n.canvas_id) || '', openInspector: false },
  }));
  if (hooks.syncAll) hooks.syncAll();
}

// ---------------- Global delegated events & hooks ----------------

export function initPromptEnhHooks(h) {
  hooks = Object.assign(hooks, h || {});
  initPromptEnhCanvasEvents();
}

function fieldKeyFromEventTarget(t) {
  if (!t || !t.getAttribute) return '';
  return t.getAttribute('data-pe-field') || '';
}

function handleEnhControlEvent(ctrl, evType) {
  const nid = ctrl.getAttribute('data-nid') || (ctrl.closest('[data-nid]') && ctrl.closest('[data-nid]').getAttribute('data-nid')) || '';
  if (!nid) return;
  const n = CV.nodes.get(nid);
  if (!n || n.kind !== 'prompt_enh') return;
  const key = fieldKeyFromEventTarget(ctrl);
  if (!key) return;
  const val = readControlValue(ctrl);
  const row = ctrl.closest('.pe-frow');
  if (row) row.querySelectorAll(`[data-pe-range-val="${CSS.escape(key)}"]`).forEach(sp => { sp.textContent = String(val); });

  if (ctrl.getAttribute('data-pe-style-pick') === '1' || key === 'curated_style_id') {
    const st = CURATED_STYLES.find(s => s.id === String(val));
    applyEnhParamPatch(n, {
      curated_style_id: String(val),
      curated_style_name: st ? st.name : '',
      curated_style_prompt: st ? st.prompt : '',
      style_source: 'curated',
    });
    const scope = ctrl.closest('.pe-fields') || ctrl.closest('.pe-modal') || document;
    scope.querySelectorAll('[data-pe-field="style_source"]').forEach(sel => { if (sel.value !== 'curated') sel.value = 'curated'; });
    return;
  }
  applyEnhParamPatch(n, { [key]: val });
  void evType;
}

export function initPromptEnhCanvasEvents() {
  if (eventsBound || typeof document === 'undefined') return;
  eventsBound = true;

  document.addEventListener('click', e => {
    const t = e.target;
    if (!(t instanceof Element)) return;
    const peBtn = t.closest('[data-pe-act]');
    if (peBtn) {
      e.preventDefault(); e.stopPropagation();
      const nid = peBtn.getAttribute('data-nid') || (peBtn.closest('[data-nid]') && peBtn.closest('[data-nid]').getAttribute('data-nid')) || '';
      const act = peBtn.getAttribute('data-pe-act');
      if (!nid) return;
      if (act === 'bypass') toggleEnhBypassForNodes([nid]);
      else if (act === 'run-ai') runEnhAi({ nodeId: nid });
      else if (act === 'run-local') runEnhAi({ nodeId: nid, useLocal: true });
      else if (act === 'settings') openEnhSettingsModal(nid);
      else if (act === 'bake') bakeEnhNode(nid);
      else if (act === 'unfreeze') unfreezeEnhNode(nid);
      return;
    }

    const chainNode = t.closest('[data-pe-chain-node], [data-pe-focus-node]');
    if (chainNode) {
      e.preventDefault(); e.stopPropagation();
      const id = chainNode.getAttribute('data-pe-chain-node') || chainNode.getAttribute('data-pe-focus-node');
      if (id) locateEnhNodeOnCanvas(id);
      return;
    }

    const chainAct = t.closest('[data-pe-chain-act]');
    if (chainAct) {
      e.preventDefault(); e.stopPropagation();
      const act = chainAct.getAttribute('data-pe-chain-act');
      const anchor = chainAct.getAttribute('data-anchor') || '';
      if (act === 'copy') {
        const info = getGeneratorChainInfo(anchor);
        copyTextLocal(info ? info.prompt || '' : '').then(() => toast('Copied final chain prompt'));
      } else if (act === 'run-ai') {
        runEnhAi({ generatorNodeId: anchor });
      }
      return;
    }
  }, true);

  const onFieldInput = (e) => {
    const t = e.target;
    if (!(t instanceof Element)) return;
    if (!t.closest('[data-pe-field]')) return;
    const inModal = !!t.closest('.pe-settings-backdrop');
    if (inModal) return; // modal has its own handlers (with draft sync)
    const ctrl = t.closest('[data-pe-field]');
    const type = ctrl.type || '';
    if (e.type === 'input') {
      const isLive = ctrl.tagName === 'TEXTAREA' || (ctrl.tagName === 'INPUT' && ['text', 'range'].includes(type)) || (ctrl.tagName === 'INPUT' && type === 'color');
      if (!isLive) return;
      handleEnhControlEvent(ctrl, 'input');
    } else {
      handleEnhControlEvent(ctrl, 'change');
    }
  };
  document.addEventListener('input', onFieldInput, true);
  document.addEventListener('change', onFieldInput, true);

  document.addEventListener('pointerdown', e => {
    const t = e.target;
    if (!(t instanceof Element)) return;
    if (!t.closest('.pe-card, .pe-settings-backdrop, .pe-picker-backdrop, .cs-ig-enh-bar')) return;
    if (t.closest('[data-port-in], [data-port-out]')) return;
    if (t.closest('button, input, select, textarea, label, .pe-scroll, [data-stop-drag]')) {
      e.stopPropagation();
    }
  }, true);

  document.addEventListener('dblclick', e => {
    const t = e.target;
    if (!(t instanceof Element)) return;
    if (!t.closest('.pe-card')) return;
    if (t.closest('button, input, select, textarea, [data-pe-act]')) return;
    const card = t.closest('[data-pe-card]');
    if (!card) return;
    const nid = card.getAttribute('data-pe-card');
    if (nid) {
      e.preventDefault(); e.stopPropagation();
      openEnhSettingsModal(nid);
    }
  }, true);
}

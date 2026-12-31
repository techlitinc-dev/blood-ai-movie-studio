import { api, esc, icon, toast, openModal, closeModal, mediaUrl, SIZE_OPTS, ANGLE_OPTS, MOVE_OPTS, STATUS_META, labelFrom, hideCtxMenu } from './api.js';
import { S } from './state.js';
import { showExtMenu, closeExtMenus, downloadUrl, downloadTextFile } from './ui_ext.js';
import { stageItemsModal, submitStageBatch, loadAllGensCache, findGenForTake, defaultModelId, modelOptionsHtml, ensureModelsLoaded, modelKindForStageKind, stageVideoDurationsHtml } from './sb_stage.js';
import { openVideoGuide } from './video_guide.js';
import { modelCostRangeLabel, formatMoneyMicros, estimateModelCostMicros, videoDurationsFor, videoUnavailableReason } from './cv_image_studio.js';
import { openSceneInCanvas } from './scene_links.js';

let ls = null;
let hooks = { onClose: null, getOrderedShots: null, getScenes: null };
const takeMetaCache = new Map();

async function fetchTakeMetas(takeIds) {
  const missing = Array.from(new Set((takeIds || []).filter(id => id && !takeMetaCache.has(id)))).slice(0, 100);
  if (!missing.length) return;
  try {
    const res = await api(`/api/v1/takes/meta?take_ids=${encodeURIComponent(missing.join(','))}`);
    for (const it of (res && res.items) || []) {
      if (it && it.take_id) takeMetaCache.set(it.take_id, safeJsonObj(it.meta_json));
    }
  } catch {}
}

export function configureLargeShot(h) {
  hooks = Object.assign(hooks, h || {});
}

export function isLargeShotOpen() {
  return !!(ls && ls.overlay && ls.overlay.isConnected);
}

export function closeLargeShot() {
  if (!ls) return;
  const prev = ls;
  ls = null;
  if (prev.timer) clearInterval(prev.timer);
  if (prev.keyHandler) window.removeEventListener('keydown', prev.keyHandler, true);
  if (prev.overlay) prev.overlay.remove();
  if (hooks.onClose) {
    try { hooks.onClose(); } catch {}
  }
}

function sceneNumFor(r) {
  const list = getScenes();
  const idx = list.findIndex(s => s.id === r.scene_id);
  return String(idx >= 0 ? idx + 1 : (r && r.scene_num ? r.scene_num : 1));
}

function shotNumFor(sv) {
  if (!sv || !sv.row) return '1.1';
  const same = orderedShots().filter(o => o.row.scene_id === sv.row.scene_id);
  const idx = same.findIndex(o => o.row.id === sv.row.id);
  return `${sceneNumFor(sv.row)}.${idx >= 0 ? idx + 1 : (sv.row.shot_number || 1)}`;
}

function getScenes() {
  if (hooks.getScenes) {
    const s = hooks.getScenes();
    if (s && s.length) return s.slice().sort((a, b) => (Number(a.ord ?? a.scene_num) || 0) - (Number(b.ord ?? b.scene_num) || 0));
  }
  const raw = (S.sbScenes && S.sbScenes.length ? S.sbScenes : (S.sceneTiles || []).map(t => t.row || t));
  return raw.slice().sort((a, b) => (Number(a.ord ?? a.scene_num) || 0) - (Number(b.ord ?? b.scene_num) || 0));
}

function orderedShots() {
  let list = hooks.getOrderedShots ? hooks.getOrderedShots() : (S.sbShots || []);
  if (!list || !list.length) list = S.sbShots || [];
  const scenes = getScenes();
  const sOrd = {};
  scenes.forEach((s, i) => { sOrd[s.id] = Number(s.ord ?? s.scene_num ?? i) || i; });
  return list.slice().sort((a, b) => {
    const ao = sOrd[a.row.scene_id] !== undefined ? sOrd[a.row.scene_id] : 99999;
    const bo = sOrd[b.row.scene_id] !== undefined ? sOrd[b.row.scene_id] : 99999;
    if (ao !== bo) return ao - bo;
    return (Number(a.row.film_ord) || 0) - (Number(b.row.film_ord) || 0);
  });
}

function shotLabel(sv) {
  if (!sv) return '';
  return shotNumFor(sv);
}

function thumbForShot(sv) {
  const p = sv.video_asset || sv.frame_asset || sv.sketch_asset || '';
  return p ? mediaUrl(p) : '';
}

function isVideoTake(t) {
  return !!t && (t.kind === 'video' || (t.asset_path || '').endsWith('.mp4'));
}
function isMp4Take(t) {
  return !!t && (t.asset_path || '').endsWith('.mp4');
}
function selKindForTake(t) {
  if (!t) return 'frame';
  return t.kind === 'video' ? 'video' : (t.kind === 'sketch' ? 'sketch' : 'frame');
}
function isTakeInUse(t, r) {
  if (!t || !r) return false;
  const k = selKindForTake(t);
  const slotId = k === 'video' ? r.video_take_id : (k === 'sketch' ? r.sketch_take_id : r.frame_take_id);
  const hasSlotPtrs = r.frame_take_id !== undefined || r.video_take_id !== undefined || r.sketch_take_id !== undefined;
  if (slotId || hasSlotPtrs) return !!slotId && slotId === t.id;
  return t.in_use === 1 || t.in_use === true;
}

function takeStatusBadge(t) {
  const st = t.status || '';
  if (st === 'succeeded') return '';
  const map = { staged: 'Staged', queued: 'Queued', running: 'Rendering…', submitted: 'Rendering…', processing: 'Rendering…', failed: 'Failed', cancelled: 'Cancelled' };
  const lbl = map[st] || st || 'Pending';
  const cls = st === 'failed' ? 'failed' : '';
  const g = findGenForTake(t.id);
  const pct = g && st === 'running' && g.progress ? ` ${g.progress}%` : '';
  return `<span class="sb-ls-tstatus ${cls}" title="${esc(t.error || lbl)}">${esc(lbl + pct)}</span>`;
}

function takeThumbUrl(t) {
  if (!t) return '';
  if (t.thumb_path) return mediaUrl(t.thumb_path);
  if (!isVideoTake(t) && t.asset_path) return mediaUrl(t.asset_path);
  return '';
}

function filterTakeList() {
  if (!ls) return [];
  const kf = ls.kindFilter || '';
  if (!kf) return ls.takes;
  if (kf === 'frame') return ls.takes.filter(t => selKindForTake(t) === 'frame');
  return ls.takes.filter(t => selKindForTake(t) === kf);
}

function selectedTake() {
  if (!ls) return null;
  return ls.takes.find(t => t.id === ls.selectedTakeId) || null;
}

function ensureSelectedTake() {
  if (!ls) return;
  const vis = filterTakeList();
  const pool = vis.length ? vis : ls.takes;
  if (ls.selectedTakeId && ls.takes.some(t => t.id === ls.selectedTakeId)) return;
  const inUse = pool.find(t => isTakeInUse(t, ls.sv && ls.sv.row));
  const ready = pool.find(t => t.status === 'succeeded');
  ls.selectedTakeId = (inUse || ready || pool[0] || {}).id || null;
}

function syncSbShot(sv) {
  if (!sv || !sv.row) return;
  const idx = (S.sbShots || []).findIndex(x => x.row.id === sv.row.id);
  if (idx >= 0) S.sbShots[idx] = sv;
  else if (S.sbShots) S.sbShots.push(sv);
}

async function fetchCurrentData() {
  if (!ls) return;
  const id = ls.shotId;
  const [sv, takes] = await Promise.all([
    api(`/api/v1/shots/${id}`),
    api(`/api/v1/shots/${id}/takes`),
  ]);
  if (!ls || ls.shotId !== id) return;
  ls.sv = sv;
  ls.takes = Array.isArray(takes) ? takes : [];
  syncSbShot(sv);
  ensureSelectedTake();
  const sceneId = (sv && sv.row && sv.row.scene_id) || '';
  if (sceneId) {
    try {
      const cp = await api(`/api/v1/canvases/by-scene/${encodeURIComponent(sceneId)}`);
      if (ls && ls.shotId === id) {
        ls.canvasId = (cp && cp.canvas && cp.canvas.id) || '';
        ls.takeExtrasMap = new Map(((cp && cp.take_extras) || []).map(te => [te.take_id, te]));
      }
    } catch {}
  }
  await Promise.all([loadAllGensCache().catch(() => {}), fetchTakeMetas(ls.takes.filter(t => isVideoTake(t)).map(t => t.id))]);
}

export async function openLargeShot(shotId, tab = 'details', focusKind = '') {
  if (!shotId) { toast('Shot id missing', true); return; }
  if (ls && ls.overlay && ls.overlay.isConnected) {
    const sameShot = ls.shotId === shotId;
    ls.shotId = shotId;
    ls.tab = tab || 'details';
    ls.kindFilter = focusKind || (sameShot ? ls.kindFilter : '');
    if (!sameShot || focusKind) ls.selectedTakeId = null;
    ls.picTab = ls.kindFilter === 'sketch' ? 'sketch' : ls.kindFilter === 'video' ? 'video' : 'frame';
    ls.renderedStageKey = '';
    ls.lastTakesSig = '';
    ls.lastFilmSig = '';
    ls.lastShotIdForFilm = '';
    ls.sv = S.sbShots.find(x => x.row.id === shotId) || ls.sv;
    try {
      await fetchCurrentData();
      if (ls && ls.shotId === shotId) {
        renderShell();
        renderAllInner();
      }
    } catch (e) { toast(e.message, true, 5000); }
    return;
  }

  const overlay = document.createElement('div');
  overlay.id = 'sb-large-shot-overlay';
  overlay.className = 'sb-ls-overlay';
  document.body.appendChild(overlay);

  const keyHandler = (e) => {
    if (!ls || ls.overlay !== overlay) return;
    if (e.key === 'Escape') {
      if (document.querySelector('.exm-pop')) {
        closeExtMenus();
      } else if (!document.getElementById('context-menu')?.classList.contains('hidden')) {
        hideCtxMenu();
      } else if (document.querySelector('.modal-backdrop')) {
        closeModal();
      } else {
        closeLargeShot();
      }
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    if (document.querySelector('.modal-backdrop') || document.querySelector('.exm-pop')) return;
    const tag = e.target && e.target.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (e.target && e.target.isContentEditable)) return;
    if (e.key === 'ArrowLeft') { e.preventDefault(); e.stopPropagation(); navigateShot(-1); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); e.stopPropagation(); navigateShot(1); }
  };
  window.addEventListener('keydown', keyHandler, true);

  ls = {
    overlay, shotId, tab: tab === 'takes' ? 'takes' : 'details',
    picTab: focusKind === 'video' ? 'video' : focusKind === 'sketch' ? 'sketch' : 'frame',
    kindFilter: focusKind || '',
    takes: [], sv: null, selectedTakeId: null,
    projectId: S.projectId, timer: null, keyHandler,
    renderedStageKey: '', lastTakesSig: '', lastFilmSig: '',
  };

  overlay.innerHTML = `<div class="sb-ls-loading"><span>Loading shot…</span></div>`;
  try {
    if (!S.sbShots.some(x => x.row.id === shotId)) {
      const sv = await api(`/api/v1/shots/${shotId}`);
      syncSbShot(sv);
    }
    renderShell();
    await fetchCurrentData();
    renderAllInner();
  } catch (e) {
    closeLargeShot();
    toast(e.message || 'Failed to load shot', true, 5000);
    return;
  }

  ls.timer = setInterval(async () => {
    if (!ls || ls.overlay !== overlay || !overlay.isConnected) return;
    if (S.projectId !== ls.projectId) { closeLargeShot(); return; }
    if (document.hidden || document.querySelector('.modal-backdrop')) return;
    try {
      await fetchCurrentData();
      if (!ls) return;
      const tSig = takesSignature();
      if (tSig !== ls.lastTakesSig) {
        ls.lastTakesSig = tSig;
        renderTakeCardsSection();
      }
      renderFilmstripIfChanged(false);
      updateStageMediaIfNeeded('');
      const headerCnt = overlay.querySelector('#sb-ls-hdr-counter');
      if (headerCnt) {
        const all = orderedShots();
        const idx = all.findIndex(s => s.row.id === ls.shotId);
        headerCnt.textContent = `${idx >= 0 ? idx + 1 : 1} / ${all.length || 1}`;
      }
    } catch {}
  }, 2000);
}

function navigateShot(dir) {
  if (!ls) return;
  const all = orderedShots();
  const idx = all.findIndex(s => s.row.id === ls.shotId);
  const ni = idx + dir;
  if (ni < 0 || ni >= all.length) return;
  switchToShot(all[ni].row.id, ls.tab);
}

async function switchToShot(shotId, tab) {
  if (!ls) return;
  ls.shotId = shotId;
  ls.tab = tab || ls.tab;
  ls.selectedTakeId = null;
  ls.renderedStageKey = '';
  ls.lastTakesSig = '';
  ls.lastFilmSig = '';
  ls.lastShotIdForFilm = '';
  ls.sv = S.sbShots.find(x => x.row.id === shotId) || ls.sv;
  renderShell();
  const loadBox = ls.overlay.querySelector('#sb-ls-stage');
  if (loadBox) loadBox.innerHTML = `<div class="sb-ls-stage-empty">Loading…</div>`;
  try {
    await fetchCurrentData();
    if (ls && ls.shotId === shotId) renderAllInner();
  } catch (e) { toast(e.message, true, 4000); }
}

function renderShell() {
  if (!ls) return;
  const scenes = getScenes();
  const all = orderedShots();
  const sv = ls.sv || S.sbShots.find(x => x.row.id === ls.shotId);
  const r = sv ? sv.row : { scene_id: '', shot_number: 1 };
  const curIdx = all.findIndex(s => s.row.id === ls.shotId);
  ls.overlay.innerHTML = `
    <div class="sb-ls-hdr">
      <select class="sb-ls-scene-sel" id="sb-ls-scene-sel" title="Switch scene">
        ${scenes.map((sc, i) => `<option value="${esc(sc.id)}" ${sc.id === r.scene_id ? 'selected' : ''}>SCENE ${i + 1} · ${esc(sc.heading || sc.location_name || 'Scene')}</option>`).join('')}
      </select>
      <div class="sb-ls-tabs">
        <button type="button" class="sb-ls-tab ${ls.tab === 'details' ? 'active' : ''}" data-ls-tab="details">Shot details</button>
        <button type="button" class="sb-ls-tab ${ls.tab === 'takes' ? 'active' : ''}" data-ls-tab="takes">Takes</button>
      </div>
      <div class="sb-ls-hdr-mid">
        <span class="sb-ls-counter" id="sb-ls-hdr-counter">${curIdx >= 0 ? curIdx + 1 : 1} / ${all.length || 1}</span>
        <button type="button" class="sb-ls-icon-btn" data-ls-nav="-1" title="Previous shot (←)" ${curIdx <= 0 ? 'disabled' : ''}>‹</button>
        <button type="button" class="sb-ls-icon-btn" data-ls-nav="1" title="Next shot (→)" ${curIdx >= all.length - 1 ? 'disabled' : ''}>›</button>
      </div>
      <div class="sb-ls-hdr-right">
        <button type="button" class="sb-ls-btn" data-ls-act="open-canvas" title="Open this scene's canvas">Open on canvas</button>
        <button type="button" class="sb-ls-btn" data-ls-act="stage-frame">${icon('image', 13)} Stage frame</button>
        <button type="button" class="sb-ls-btn dark" data-ls-act="stage-video">${icon('video', 13)} Stage video</button>
        <button type="button" class="sb-ls-close" data-ls-close="1" title="Close (Esc)" aria-label="Close">×</button>
      </div>
    </div>
    <div class="sb-ls-body">
      <div class="sb-ls-center">
        <div class="sb-ls-stage-wrap" id="sb-ls-stage-wrap"></div>
        <div class="sb-ls-filmstrip" id="sb-ls-filmstrip"></div>
      </div>
      <aside class="sb-ls-side">
        <div class="sb-ls-side-top" id="sb-ls-side-top"></div>
        <div class="sb-ls-side-bottom" id="sb-ls-side-bottom"></div>
      </aside>
    </div>
  `;
  bindShellEvents();
}

function bindShellEvents() {
  const ov = ls.overlay;
  ov.querySelector('#sb-ls-scene-sel').addEventListener('change', (e) => {
    const sid = e.target.value;
    const curSv = ls.sv;
    if (curSv && curSv.row.scene_id === sid) return;
    const first = orderedShots().find(s => s.row.scene_id === sid);
    if (first) switchToShot(first.row.id);
    else { toast('That scene has no shots yet', true); e.target.value = curSv ? curSv.row.scene_id : ''; }
  });
  ov.querySelectorAll('[data-ls-tab]').forEach(b => {
    b.addEventListener('click', () => {
      if (ls.tab === b.dataset.lsTab) return;
      ls.tab = b.dataset.lsTab;
      ls.renderedStageKey = '';
      renderShell();
      renderAllInner();
    });
  });
  ov.querySelectorAll('[data-ls-nav]').forEach(b => {
    b.addEventListener('click', () => navigateShot(Number(b.dataset.lsNav)));
  });
  ov.querySelectorAll('[data-ls-close]').forEach(b => b.addEventListener('click', closeLargeShot));
  ov.querySelectorAll('[data-ls-act]').forEach(b => {
    b.addEventListener('click', async () => {
      const act = b.dataset.lsAct;
      if (act === 'open-canvas') {
        const r = ls.sv && ls.sv.row;
        if (!r) return;
        const sid = r.scene_id;
        const shotId = ls.shotId || '';
        closeLargeShot();
        openSceneInCanvas(sid, shotId);
      } else if (act === 'stage-frame') {
        if (!ls.sv) return;
        const r = ls.sv.row;
        await stageItemsModal([{ kind: 'frame', shot_id: ls.shotId, scene_id: r.scene_id, place_node: true }], `Generate frame — ${shotLabel(ls.sv)}`);
      } else if (act === 'stage-video') {
        if (!ls.sv) return;
        openAnimateTakeModal(null);
      }
    });
  });
}

function takesSignature() {
  if (!ls) return '';
  const r = (ls.sv && ls.sv.row) || {};
  return `${ls.selectedTakeId}|${r.frame_take_id || ''}:${r.video_take_id || ''}:${r.sketch_take_id || ''}|${ls.kindFilter}|${ls.sv ? ls.sv.takes_count : 0}|` + ls.takes.map(t => `${t.id}:${t.status}:${t.in_use}:${t.asset_path}:${t.thumb_path}:${t.progress || ''}`).join(',');
}

function renderFilmstripIfChanged(forceScroll) {
  if (!ls) return;
  const fSig = `${ls.shotId}|` + orderedShots().map(sv => `${sv.row.id}:${sv.video_asset || ''}:${sv.frame_asset || ''}:${sv.sketch_asset || ''}`).join(',');
  if (fSig === ls.lastFilmSig) return;
  const scrollShot = forceScroll || ls.lastShotIdForFilm !== ls.shotId;
  ls.lastFilmSig = fSig;
  ls.lastShotIdForFilm = ls.shotId;
  renderFilmstrip(scrollShot);
}

function renderAllInner() {
  if (!ls) return;
  renderStageSection();
  ls.lastTakesSig = takesSignature();
  renderTakeCardsSection();
  renderFilmstripIfChanged(true);
}

function renderStageSection() {
  if (!ls) return;
  const wrap = ls.overlay.querySelector('#sb-ls-stage-wrap');
  if (!wrap) return;
  const sv = ls.sv;
  if (!sv) { wrap.innerHTML = `<div class="sb-ls-stage-empty">Shot not found</div>`; return; }
  const r = sv.row;
  const all = orderedShots();
  const idx = all.findIndex(s => s.row.id === ls.shotId);

  let subHtml = '';
  if (ls.tab === 'details') {
    subHtml = `<div class="sb-ls-subbar">
      ${['frame', 'sketch', 'video'].map(m => `<button type="button" class="sb-ls-pill ${ls.picTab === m ? 'active' : ''}" data-ls-pic="${m}">${m === 'frame' ? 'Frame' : m === 'sketch' ? 'Sketch' : 'Video'}</button>`).join('')}
      <span style="margin-left:auto;font-size:12px;color:#6d6b66">${esc(labelFrom(SIZE_OPTS, r.size))} · ${esc(labelFrom(ANGLE_OPTS, r.angle))} · ${esc(labelFrom(MOVE_OPTS, r.move_kind))}</span>
    </div>`;
  } else {
    const t = selectedTake();
    const meta = t ? `${t.kind === 'video' ? 'Video' : t.kind === 'sketch' ? 'Sketch' : 'Frame'} take · ${t.model || 'model'} · seed ${t.seed ?? '—'}${t.duration_ms ? ' · ' + (t.duration_ms / 1000).toFixed(1) + 's' : ''}` : 'No take selected — use + in the TAKES sidebar to generate one';
    subHtml = `<div class="sb-ls-subbar">
      <span style="font-size:12.5px;color:#4d4b47;font-weight:500">${esc(meta)}</span>
      ${t && t.prompt ? `<button type="button" class="sb-ls-pill" data-ls-take-prompt="1" title="View prompt used for this take">View prompt</button>` : ''}
    </div>`;
  }

  wrap.innerHTML = `${subHtml}
    <div class="sb-ls-stage-outer" style="position:relative;flex:1;min-height:0;display:flex;flex-direction:column">
      <button type="button" class="sb-ls-nav-circle prev" data-ls-step="-1" title="Previous shot (←)" ${idx <= 0 ? 'disabled' : ''}>‹</button>
      <div class="sb-ls-stage" id="sb-ls-stage" style="flex:1;min-height:0"></div>
      <button type="button" class="sb-ls-nav-circle next" data-ls-step="1" title="Next shot (→)" ${idx < 0 || idx >= all.length - 1 ? 'disabled' : ''}>›</button>
    </div>
    <div class="sb-ls-understage" id="sb-ls-understage"></div>
    ${ls.tab === 'details' ? `<div class="sb-ls-details-panel" id="sb-ls-details-panel"></div>` : ''}
  `;

  wrap.querySelectorAll('[data-ls-pic]').forEach(b => {
    b.addEventListener('click', () => {
      ls.picTab = b.dataset.lsPic;
      ls.renderedStageKey = '';
      renderStageSection();
      updateStageMediaIfNeeded('', true);
    });
  });
  wrap.querySelectorAll('[data-ls-step]').forEach(b => {
    b.addEventListener('click', () => navigateShot(Number(b.dataset.lsStep)));
  });
  const vpBtn = wrap.querySelector('[data-ls-take-prompt]');
  if (vpBtn) vpBtn.addEventListener('click', () => {
    const t = selectedTake();
    if (!t) return;
    openModal(`Take prompt — ${shotLabel(sv)}`, `<div class="prompt-box" style="max-height:none;white-space:pre-wrap">${esc(t.prompt || '')}</div>${t.negative_prompt ? `<div class="field-label">Negative</div><div class="prompt-box">${esc(t.negative_prompt)}</div>` : ''}`, `<button type="button" class="btn primary" id="ls-copy-tp">Copy prompt</button>`, 'wide light-modal sb-light-modal');
    document.getElementById('ls-copy-tp').onclick = () => { navigator.clipboard?.writeText(t.prompt || ''); toast('Prompt copied'); };
  });

  if (ls.tab === 'details') renderDetailsPanel();
  updateStageMediaIfNeeded('', true);
  renderUnderstage();
}

function currentStageDescriptor() {
  const sv = ls.sv;
  const r = sv.row;
  if (ls.tab === 'takes') {
    const t = selectedTake();
    if (!t) return { key: 'takes:none', kind: 'empty', msg: 'No takes yet. Click + in TAKES to generate a frame or video take.' };
    const src = t.asset_path ? mediaUrl(t.asset_path) : (t.thumb_path ? mediaUrl(t.thumb_path) : '');
    const inUse = isTakeInUse(t, r);
    return { key: `takes:${t.id}:${t.status}:${src}`, kind: 'take', take: t, src, inUse };
  }
  if (ls.picTab === 'video') {
    const vids = ls.takes.filter(t => selKindForTake(t) === 'video' && t.status === 'succeeded');
    const chosen = vids.find(t => r.video_take_id && t.id === r.video_take_id) || vids.find(t => isTakeInUse(t, r)) || vids[0] || null;
    if (chosen && chosen.asset_path) return { key: `vid:${chosen.id}:${chosen.asset_path}`, kind: 'video', src: mediaUrl(chosen.asset_path), poster: chosen.thumb_path ? mediaUrl(chosen.thumb_path) : '', inUse: isTakeInUse(chosen, r), take: chosen };
    return { key: `vid:none:${r.video_take_id}`, kind: 'empty', msg: 'No video take rendered yet. Click “Stage video” to generate one.', inUse: false };
  }
  if (ls.picTab === 'sketch') {
    const sks = ls.takes.filter(t => selKindForTake(t) === 'sketch' && t.status === 'succeeded');
    const chosen = sks.find(t => isTakeInUse(t, r)) || sks[0] || null;
    const src = chosen ? (chosen.thumb_path || chosen.asset_path) : sv.sketch_asset;
    if (src) return { key: `sk:${chosen ? chosen.id : 'asset'}:${src}`, kind: 'image', src: mediaUrl(src), inUse: chosen ? isTakeInUse(chosen, r) : false, take: chosen };
    return { key: 'sk:none', kind: 'empty', msg: 'No sketch asset for this shot yet.', inUse: false };
  }
  const frs = ls.takes.filter(t => selKindForTake(t) === 'frame' && t.status === 'succeeded');
  const chosen = frs.find(t => isTakeInUse(t, r)) || frs[0] || null;
  const src = chosen ? (chosen.thumb_path || chosen.asset_path) : (sv.frame_asset || sv.sketch_asset);
  if (src) return { key: `fr:${chosen ? chosen.id : 'asset'}:${src}`, kind: 'image', src: mediaUrl(src), inUse: chosen ? isTakeInUse(chosen, r) : false, take: chosen };
  return { key: 'fr:none', kind: 'empty', msg: 'No frame rendered for this shot yet.', inUse: false };
}

function updateStageMediaIfNeeded(prevKey, force = false) {
  if (!ls) return;
  const stageEl = ls.overlay.querySelector('#sb-ls-stage');
  if (!stageEl) return;
  const d = currentStageDescriptor();
  if (!force && d.key === ls.renderedStageKey) return;
  ls.renderedStageKey = d.key;

  if (d.kind === 'empty') {
    stageEl.innerHTML = `<div class="sb-ls-stage-empty">${icon('image', 34)}<div style="margin-top:10px">${esc(d.msg)}</div></div>`;
  } else if (d.kind === 'video' || (d.take && isVideoTake(d.take) && d.take.status === 'succeeded' && d.src)) {
    const isVideo = d.kind === 'video' || isVideoTake(d.take);
    if (isVideo) {
      stageEl.innerHTML = `<video src="${esc(d.src)}" ${d.poster ? `poster="${esc(d.poster)}"` : ''} controls ${ls.tab === 'takes' ? 'autoplay muted loop' : ''} playsinline></video>`;
    } else {
      stageEl.innerHTML = `<img src="${esc(d.src)}" alt="Shot preview">`;
    }
    if (d.inUse) stageEl.insertAdjacentHTML('beforeend', `<div class="sb-inuse-pill">In use</div>`);
  } else if (d.src && (d.take ? d.take.status === 'succeeded' : true)) {
    stageEl.innerHTML = `<img src="${esc(d.src)}" alt="Shot preview">${d.inUse ? '<div class="sb-inuse-pill">In use</div>' : ''}`;
  } else {
    const t = d.take;
    const st = t ? t.status : 'pending';
    const stTxt = st === 'failed' ? 'Generation failed' : st === 'staged' ? 'Take staged — approve or run it to render' : st === 'queued' ? 'Queued — worker will render this shortly…' : st === 'running' || st === 'submitted' ? 'Rendering on worker…' : (t && !t.asset_path ? `Take status: ${st}` : 'Preview not available');
    stageEl.innerHTML = `<div class="sb-ls-stage-empty">${t && t.thumb_path ? `<img class="sb-ls-stage-ph-img" src="${esc(mediaUrl(t.thumb_path))}" alt="">` : ''}<div>${esc(stTxt)}</div>${t && st === 'failed' ? `<div style="font-size:11.5px;color:#c93025;margin-top:6px;max-width:420px">${esc(t.error || '')}</div>` : ''}</div>`;
    if (d.inUse) stageEl.insertAdjacentHTML('beforeend', `<div class="sb-inuse-pill">In use</div>`);
  }
  renderUnderstage();
}

function safeJsonObj(s) {
  if (!s || typeof s !== 'string') return {};
  try { const v = JSON.parse(s); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; } catch { return {}; }
}

function fmtGenTimeMs(ms) {
  const totalSec = Math.max(0, Math.round(Number(ms) / 1000));
  const m = Math.floor(totalSec / 60), s = totalSec % 60;
  return m > 0 ? `${m}m ${s}s` : `${s}s`;
}

function videoTakeMetaHtml(t) {
  if (!t || !isVideoTake(t)) return '';
  const meta = (t.meta_json ? safeJsonObj(t.meta_json) : null) || takeMetaCache.get(t.id) || safeJsonObj(t.meta_json);
  const g = findGenForTake(t.id);
  const params = g ? safeJsonObj(g.params_json) : {};
  const te = (ls.takeExtrasMap && ls.takeExtrasMap.get(t.id)) || null;
  const modelId = t.model || (g && g.model) || '';
  const mInfo = (S.models || []).find(m => m.id === modelId);
  const modelLbl = mInfo ? mInfo.label : (modelId || '—');
  const durMs = Number(t.duration_ms || 0) || (Number(params.duration_s) > 0 ? Number(params.duration_s) * 1000 : 0);
  const w = Number((te && te.width) || (g && g.width) || t.width || 0) || 0;
  const h = Number((te && te.height) || (g && g.height) || t.height || 0) || 0;
  const genMs = Number(meta.gen_time_ms || 0) || 0;
  const costMic = Number(meta.cost_micros || 0) || Number((te && te.cost_micros) || 0) || (Number(t.cost_cents || 0) * 10000);
  const costBasis = `${meta.cost_basis || ''} ${meta.cost_source || ''}`;
  const isEst = /est/i.test(costBasis);
  const costTxt = t.provider === 'local' ? 'Free' : (costMic > 0 ? formatMoneyMicros(costMic) + (isEst ? ' · GPU est.' : '') : '—');
  const wirePrompt = meta.compiled_prompt || t.prompt || (g && g.prompt) || '';
  const actionRole = [meta.variant_role || params.variant_role || '', meta.video_action || meta.action || params.video_action || ''].filter(Boolean).join(' · ');
  const kv = (k, v) => `<div style="display:flex;justify-content:space-between;gap:12px;padding:2px 0"><span style="color:#6d6b66">${esc(k)}</span><b style="font-weight:600;color:#262524;text-align:right">${esc(v)}</b></div>`;
  return `<div class="sb-ls-vidmeta" style="flex:1 1 100%;background:#ffffff;border:1px solid #e5e3de;border-radius:8px;padding:9px 12px;margin-top:4px;font-size:11.5px;max-width:640px">
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:0 22px">
      ${kv('Model', modelLbl)}
      ${durMs > 0 ? kv('Duration', (durMs / 1000).toFixed(2) + 's') : ''}
      ${w > 0 && h > 0 ? kv('Dimensions', `${w}×${h}px`) : ''}
      ${genMs > 0 ? kv('Generation Time', fmtGenTimeMs(genMs)) : ''}
      ${kv('Cost', costTxt)}
    </div>
    ${actionRole ? `<div style="color:#6d6b66;font-size:11px;margin-top:4px">${esc(actionRole)}</div>` : ''}
    ${wirePrompt ? `<details style="margin-top:6px"><summary style="cursor:pointer;font-weight:600;color:#3f3e3b;font-size:11.5px">Wire prompt</summary><pre style="white-space:pre-wrap;word-break:break-word;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;line-height:1.45;background:#f7f6f9;border:1px solid #e7e5e0;border-radius:6px;padding:8px;margin:6px 0 0;max-height:210px;overflow:auto;color:#222">${esc(wirePrompt)}</pre></details>` : ''}
  </div>`;
}

function renderUnderstage() {
  if (!ls) return;
  const el = ls.overlay.querySelector('#sb-ls-understage');
  if (!el) return;
  const r = ls.sv.row;
  const t = selectedTake();
  const d = currentStageDescriptor();
  const metaTake = (d && d.take && isVideoTake(d.take)) ? d.take : (t && isVideoTake(t) ? t : null);
  const showInUse = ls.tab === 'takes' ? (t && isTakeInUse(t, r)) : (r.video_take_id || r.frame_take_id || r.sketch_take_id || ls.takes.some(x => isTakeInUse(x, r)));
  el.innerHTML = `
    <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;width:100%">
      <div style="display:flex;gap:6px;flex-wrap:wrap">
        ${ls.tab === 'details' ? `<button type="button" class="sb-ls-btn" data-ls-under="animate">${icon('video', 12)} Animate to video</button>` : ''}
        ${ls.tab === 'details' && t ? `<button type="button" class="sb-ls-btn" data-ls-under="details-to-takes">Open in Takes tab</button>` : ''}
      </div>
      <span class="sb-ls-inuse-check">${showInUse ? `${icon('check', 14)} In use` : ''}</span>
    </div>
    ${metaTake ? videoTakeMetaHtml(metaTake) : ''}
  `;
  el.querySelectorAll('[data-ls-under]').forEach(b => {
    b.addEventListener('click', () => {
      if (b.dataset.lsUnder === 'animate') {
        const fr = ls.takes.find(x => x.id === r.frame_take_id) || ls.takes.find(x => selKindForTake(x) === 'frame' && x.status === 'succeeded') || null;
        openAnimateTakeModal(fr);
      } else {
        ls.tab = 'takes'; ls.renderedStageKey = '';
        renderShell(); renderAllInner();
      }
    });
  });
}

function renderDetailsPanel() {
  const panel = ls.overlay.querySelector('#sb-ls-details-panel');
  if (!panel || !ls.sv) return;
  const r = ls.sv.row;
  const selOpts = (opts, cur) => opts.map(o => `<option value="${esc(o[0])}" ${o[0] === cur ? 'selected' : ''}>${esc(o[1])}</option>`).join('');
  panel.innerHTML = `
    <div class="sb-ls-det-wide" style="margin-top:0">
      <label>Description</label><textarea id="ls-d-desc" style="min-height:46px">${esc(r.description || '')}</textarea>
    </div>
    <div class="sb-ls-det-grid">
      <div><label>Shot size</label><select id="ls-d-size">${selOpts(SIZE_OPTS, r.size)}</select></div>
      <div><label>Camera angle</label><select id="ls-d-angle">${selOpts(ANGLE_OPTS, r.angle)}</select></div>
      <div><label>Movement</label><select id="ls-d-move">${selOpts(MOVE_OPTS, r.move_kind)}</select></div>
      <div><label>Focal (mm)</label><input type="number" id="ls-d-focal" value="${r.focal_mm || 35}" step="1" min="8"></div>
      <div><label>Kelvin (K)</label><input type="number" id="ls-d-kelvin" value="${r.kelvin || 0}" step="100" min="0"></div>
      <div><label>Key direction</label><input type="text" id="ls-d-keydir" value="${esc(r.key_dir || '')}" placeholder="camera left 45 degrees"></div>
      <div><label>Length (seconds)</label><input type="number" id="ls-d-dur" value="${(Number(r.duration_ms || 0) / 1000).toFixed(1)}" step="0.5" min="0.5"></div>
      <div><label>Status</label><select id="ls-d-status">${Object.entries(STATUS_META).map(([k, m]) => `<option value="${k}" ${r.status === k ? 'selected' : ''}>${m.label}</option>`).join('')}</select></div>
    </div>
    <div class="sb-ls-det-grid" style="grid-template-columns:1fr 1fr">
      <div><label>Dialogue</label><input type="text" id="ls-d-dlg" value="${esc(r.dialogue || '')}" placeholder="—"></div>
      <div><label>Sound</label><input type="text" id="ls-d-sound" value="${esc(r.sound || '')}" placeholder="—"></div>
    </div>
    <div class="sb-ls-det-wide">
      <label>Image prompt override (blank uses compiled prompt)</label>
      <textarea id="ls-d-pov" style="min-height:44px" placeholder="Custom prompt override…">${esc(r.prompt_override || '')}</textarea>
    </div>
    <div class="sb-ls-det-wide">
      <label>Compiled prompt preview</label>
      <div class="prompt-box" id="ls-d-prompt-prev" style="font-size:11px;max-height:90px">${esc(ls.sv.prompt_preview || '')}</div>
      <div style="display:flex;justify-content:flex-end;margin-top:6px"><button type="button" class="sb-ls-btn" id="ls-copy-prompt">Copy prompt</button></div>
    </div>
  `;

  const patch = async (body, updateLocalFn) => {
    try {
      const updated = await api(`/api/v1/shots/${ls.shotId}`, 'PATCH', body);
      if (ls && ls.sv) {
        ls.sv = updated && updated.row ? updated : Object.assign({}, ls.sv, { row: Object.assign({}, ls.sv.row, updateLocalFn || body) });
        syncSbShot(ls.sv);
      }
      const prev = panel.querySelector('#ls-d-prompt-prev');
      if (prev && ls.sv && ls.sv.prompt_preview) prev.textContent = ls.sv.prompt_preview;
      const sbBtn = panel.querySelector('[data-ls-under]');
      void sbBtn;
    } catch (e) { toast(e.message, true, 4500); }
  };

  const debTimers = {};
  const bindText = (id, field, transform) => {
    const el = panel.querySelector('#' + id);
    if (!el) return;
    el.addEventListener('input', () => {
      clearTimeout(debTimers[field]);
      debTimers[field] = setTimeout(() => {
        const val = transform ? transform(el.value) : el.value;
        if (val !== r[field] || (field === 'prompt_override' && el.value !== (ls.sv.row.prompt_override || ''))) patch({ [field]: val });
      }, 520);
    });
    el.addEventListener('change', () => {
      clearTimeout(debTimers[field]);
      const val = transform ? transform(el.value) : el.value;
      if (val !== (ls.sv && ls.sv.row ? ls.sv.row[field] : undefined)) patch({ [field]: val });
    });
  };
  bindText('ls-d-desc', 'description');
  bindText('ls-d-dlg', 'dialogue');
  bindText('ls-d-sound', 'sound');
  bindText('ls-d-keydir', 'key_dir');
  bindText('ls-d-pov', 'prompt_override');

  const bindSel = (id, field, num = false) => {
    const el = panel.querySelector('#' + id);
    if (!el) return;
    el.addEventListener('change', () => {
      const val = num ? Math.max(field === 'duration_ms' ? 500 : 0, parseInt(el.value || '0', 10) || 0) : el.value;
      patch({ [field]: val });
    });
  };
  bindSel('ls-d-size', 'size');
  bindSel('ls-d-angle', 'angle');
  bindSel('ls-d-move', 'move_kind');
  bindSel('ls-d-focal', 'focal_mm', true);
  bindSel('ls-d-kelvin', 'kelvin', true);
  bindSel('ls-d-status', 'status');

  const durInp = panel.querySelector('#ls-d-dur');
  if (durInp) durInp.addEventListener('change', () => {
    const sec = Math.max(0.5, parseFloat(durInp.value || '4') || 4);
    patch({ duration_ms: Math.round(sec * 1000) });
  });

  panel.querySelector('#ls-copy-prompt').addEventListener('click', () => {
    const txt = (ls.sv && (ls.sv.row.prompt_override || ls.sv.prompt_preview)) || '';
    if (navigator.clipboard) navigator.clipboard.writeText(txt).catch(() => {});
    toast('Prompt copied to clipboard');
  });
}

function renderTakeCardsSection() {
  if (!ls) return;
  const sideTop = ls.overlay.querySelector('#sb-ls-side-top');
  if (sideTop) {
    const r = ls.sv ? ls.sv.row : { description: '' };
    const cards = filterTakeList();
    const activeFilterKey = ls.kindFilter || '';
    sideTop.innerHTML = `
      <div class="sb-ls-side-title-row">
        <div class="sb-ls-shot-num">${esc(shotLabel(ls.sv))}</div>
        <button type="button" class="sb-ls-close2" data-ls-close="1" title="Close (Esc)" aria-label="Close">×</button>
      </div>
      <p class="sb-ls-desc">${esc(r.description || 'No description')}</p>
      <div class="sb-ls-side-meta">
        <span class="badge">${esc(labelFrom(SIZE_OPTS, r.size || 'medium'))}</span>
        <span>${esc(labelFrom(ANGLE_OPTS, r.angle || 'eye_level'))} · ${r.focal_mm || 35}mm</span>
        <span>· ${(Number(r.duration_ms || 0) / 1000).toFixed(1)}s</span>
      </div>
      <div class="sb-ls-takes-hdr"><span>TAKES ${ls.takes.length}</span><button type="button" class="sb-ls-takes-plus" id="sb-ls-add-take" title="Generate a new take">+</button></div>
      <div class="sb-ls-take-filters">
        ${[['', 'All'], ['frame', 'Frame'], ['video', 'Video'], ['sketch', 'Sketch']].map(([k, l]) => `<button type="button" class="sb-ls-tf ${activeFilterKey === k ? 'active' : ''}" data-ls-kf="${k}">${l}</button>`).join('')}
        ${ls.takes.filter(x => isVideoTake(x) && x.status === 'succeeded' && x.asset_path).length >= 2 ? `<button type="button" class="sb-ls-tf" id="sb-ls-compare-vid" title="Sync-play and compare recent video takes side by side" style="margin-left:auto">Compare motion variants</button>` : ''}
      </div>
      <div class="sb-ls-takes-grid" id="sb-ls-takes-grid">
        ${cards.length ? cards.map(t => {
          const isSel = t.id === ls.selectedTakeId;
          const inUse = isTakeInUse(t, ls.sv && ls.sv.row);
          const th = takeThumbUrl(t);
          const g = findGenForTake(t.id);
          const canRun = g && g.status === 'staged';
          return `<div class="sb-ls-tcard ${isSel ? 'selected' : ''}" data-ls-take="${esc(t.id)}" title="${esc(t.label || t.kind)} — click to preview, double-click to use">
            <div class="sb-ls-tcard-thumb">
              ${th ? `<img src="${esc(th)}" loading="lazy" alt="">` : `<span style="color:#a09e98">${icon(isVideoTake(t) ? 'video' : 'image', 24)}</span>`}
              ${takeStatusBadge(t)}
              ${inUse ? '<span class="sb-inuse-pill">In use</span>' : ''}
            </div>
            <div class="sb-ls-tcard-cap">
              <span class="sb-ls-tcard-lbl" title="${esc(t.model || '')}">${esc((t.label || t.kind || 'take').slice(0, 26))}</span>
              ${canRun && isVideoTake(t) ? `<button type="button" class="sb-ls-tf" data-ls-vidset="${esc(g.id)}" title="Video generation settings">⚙</button>` : ''}
              ${canRun ? `<button type="button" class="sb-ls-tf" data-ls-run-gen="${esc(g.id)}" title="Run this staged generation now" style="color:#166c44;font-weight:600">Run</button>` : ''}
              <button type="button" class="sb-ls-tcard-more" data-ls-tmenu="${esc(t.id)}" title="Take actions">⋯</button>
            </div>
            ${t.status === 'failed' && t.error ? `<div class="sb-ls-tcard-err" title="${esc(t.error)}">${esc(t.error)}</div>` : ''}
          </div>`;
        }).join('') : `<div style="grid-column:1/-1;color:#9a9893;font-size:12px;padding:16px 0;text-align:center">No ${esc(activeFilterKey || '')} takes yet.</div>`}
      </div>
    `;

    sideTop.querySelectorAll('[data-ls-close]').forEach(b => b.addEventListener('click', closeLargeShot));
    sideTop.querySelector('#sb-ls-add-take').addEventListener('click', openAddTakeModal);
    const cmpBtn = sideTop.querySelector('#sb-ls-compare-vid');
    if (cmpBtn) cmpBtn.onclick = async () => {
      const vids = ls.takes.filter(x => isVideoTake(x) && x.status === 'succeeded' && x.asset_path).slice().sort((a, b) => (b.created_ns || 0) - (a.created_ns || 0)).slice(0, 4);
      const items = vids.map(t => {
        const meta = safeJsonObj(t.meta_json);
        return { url: mediaUrl(t.asset_path), label: meta.variant_role || t.label || 'Video take', poster: t.thumb_path ? mediaUrl(t.thumb_path) : '', nodeId: '', takeId: t.id };
      });
      try {
        const mod = await import('./video_actions.js');
        if (mod && typeof mod.openCompareVideosModal === 'function') mod.openCompareVideosModal(items);
        else toast('Compare modal is unavailable', true);
      } catch (e) { toast(e.message || 'Could not open video comparison', true, 5000); }
    };
    sideTop.querySelectorAll('[data-ls-vidset]').forEach(b => {
      b.addEventListener('click', async (e) => {
        e.stopPropagation();
        try {
          const mod = await import('./cv_video_panel.js');
          if (mod && typeof mod.openVideoGenSettings === 'function') mod.openVideoGenSettings(b.dataset.lsVidset);
          else toast('Video settings panel is unavailable', true);
        } catch (err) { toast(err.message || 'Could not open video settings', true, 5000); }
      });
    });
    sideTop.querySelectorAll('[data-ls-kf]').forEach(b => {
      b.addEventListener('click', () => {
        ls.kindFilter = b.dataset.lsKf;
        ensureSelectedTake();
        renderTakeCardsSection();
        renderStageSection();
      });
    });
    sideTop.querySelectorAll('[data-ls-take]').forEach(card => {
      card.addEventListener('click', (e) => {
        if (e.target.closest('button')) return;
        ls.selectedTakeId = card.dataset.lsTake;
        renderTakeCardsSection();
        if (ls.tab === 'takes') renderStageSection();
      });
      card.addEventListener('dblclick', (e) => {
        if (e.target.closest('button')) return;
        const t = ls.takes.find(x => x.id === card.dataset.lsTake);
        if (t) selectTakeForShot(t);
      });
    });
    sideTop.querySelectorAll('[data-ls-tmenu]').forEach(b => {
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        const t = ls.takes.find(x => x.id === b.dataset.lsTmenu);
        if (!t) return;
        ls.selectedTakeId = t.id;
        renderTakeCardsSection();
        const r = b.getBoundingClientRect();
        showExtMenu(r.left - 150, r.bottom + 4, takeMenuItems(t));
      });
    });
    sideTop.querySelectorAll('[data-ls-run-gen]').forEach(b => {
      b.addEventListener('click', async (e) => {
        e.stopPropagation();
        try {
          await api(`/api/v1/generations/${b.dataset.lsRunGen}/run`, 'POST');
          toast('Staged generation queued to run');
          if (window.__appActions && window.__appActions.triggerPoll) window.__appActions.triggerPoll();
          await refreshLsAfterDelay();
        } catch (err) { toast(err.message, true, 5000); }
      });
    });
  }

  renderSideBottom();
}

function renderSideBottom() {
  if (!ls) return;
  const el = ls.overlay.querySelector('#sb-ls-side-bottom');
  if (!el) return;
  const t = selectedTake();
  const r = ls.sv ? ls.sv.row : {};
  if (!t) {
    el.innerHTML = `<div class="sb-ls-bottom-rows">
      <div style="font-size:11.5px;color:#8b8984;margin-bottom:8px">Select a take to download or place on canvas, or click + above to generate one.</div>
      <button type="button" class="sb-ls-brow" data-ls-bot="reset-sel" ${!r.frame_take_id && !r.video_take_id ? 'disabled' : ''}>${icon('undo', 15)} Reset selection to auto</button>
    </div>`;
    el.querySelectorAll('[data-ls-bot]').forEach(b => b.addEventListener('click', resetSelection));
    return;
  }
  const inUse = isTakeInUse(t, ls.sv.row);
  const ready = t.status === 'succeeded';
  el.innerHTML = `
    <div class="sb-ls-take-actions">
      <button type="button" class="sb-ls-tact ${inUse ? 'on' : ''}" data-ls-bot="use" ${inUse || !ready ? 'disabled' : ''} title="Set this take as the shot's selected take">${inUse ? '✓ In use' : 'Use take'}</button>
      ${t.kind !== 'video' ? `<button type="button" class="sb-ls-tact" data-ls-bot="animate" title="Generate a video take starting from this frame">Animate</button>` : ''}
      <button type="button" class="sb-ls-tact" data-ls-bot="retry" title="Re-run this generation">Retry</button>
      ${isMp4Take(t) ? `<button type="button" class="sb-ls-tact" data-ls-bot="trim">Trim</button>` : ''}
      <button type="button" class="sb-ls-tact" data-ls-bot="more" title="More take actions">⋯</button>
    </div>
    <div class="sb-ls-bottom-rows">
      <button type="button" class="sb-ls-brow" data-ls-bot="download" ${t.asset_path ? '' : 'disabled'}>${icon('download', 15)} Download</button>
      <button type="button" class="sb-ls-brow" data-ls-bot="show-canvas">${icon('compass', 15)} Show on canvas</button>
    </div>
  `;
  el.querySelectorAll('[data-ls-bot]').forEach(b => {
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      const act = b.dataset.lsBot;
      if (act === 'use') selectTakeForShot(t);
      else if (act === 'animate') openAnimateTakeModal(t);
      else if (act === 'retry') {
        const rc = b.getBoundingClientRect();
        showExtMenu(rc.left, rc.bottom + 4, [
          { label: 'Retry (same seed)', icon: 'undo', action: () => retryTake(t, true) },
          { label: 'Retry (new seed)', icon: 'spark', action: () => retryTake(t, false) },
        ]);
      } else if (act === 'trim') openTrimModal(t);
      else if (act === 'more') {
        const rc = b.getBoundingClientRect();
        showExtMenu(rc.left - 80, rc.top - 10, takeMenuItems(t));
      } else if (act === 'download') downloadSelectedTake(t);
      else if (act === 'show-canvas') showTakeOnCanvas(t);
    });
  });
}

function takeMenuItems(t) {
  const inUse = isTakeInUse(t, ls.sv && ls.sv.row);
  const items = [];
  if (t.kind !== 'video') items.push({ label: 'Animate to video', icon: 'video', action: () => openAnimateTakeModal(t) });
  if (!inUse) items.push({ label: 'Use as selected take', icon: 'check', disabled: t.status !== 'succeeded', action: () => selectTakeForShot(t) });
  items.push(
    { label: 'Retry (same seed)', icon: 'undo', action: () => retryTake(t, true) },
    { label: 'Retry (new seed)', icon: 'spark', action: () => retryTake(t, false) },
  );
  if (isMp4Take(t)) items.push({ label: 'Trim video take…', icon: 'film', action: () => openTrimModal(t) });
  items.push({ label: 'Download take', icon: 'download', disabled: !t.asset_path, action: () => downloadSelectedTake(t) });
  items.push({ label: 'Show on canvas', icon: 'compass', action: () => showTakeOnCanvas(t) });
  items.push(
    { divider: true },
    { label: 'Reset shot selection to auto', icon: 'undo', action: resetSelection },
    { label: 'Detach from shot (keep asset)', icon: 'link', action: () => detachTake(t) },
    { label: 'Delete take permanently', icon: 'x', danger: true, action: () => deleteTake(t) },
  );
  return items;
}

async function refreshLsAfterDelay(ms = 450) {
  await new Promise(r => setTimeout(r, ms));
  if (!ls) return;
  try {
    await fetchCurrentData();
    renderTakeCardsSection();
    updateStageMediaIfNeeded('');
  } catch {}
}

async function selectTakeForShot(t) {
  if (!ls || !t) return;
  try {
    const kind = selKindForTake(t);
    const sv = await api(`/api/v1/shots/${ls.shotId}/select-take`, 'POST', { kind, take_id: t.id, lock: true, reassign: false });
    ls.sv = sv;
    if (ls.sv && ls.sv.row) {
      if (kind === 'video') ls.sv.row.video_take_id = t.id;
      else if (kind === 'sketch') ls.sv.row.sketch_take_id = t.id;
      else ls.sv.row.frame_take_id = t.id;
    }
    ls.takes.forEach(x => { if (selKindForTake(x) === kind) x.in_use = x.id === t.id ? 1 : 0; });
    syncSbShot(sv);
    toast('Take selected in use');
    renderAllInner();
    await fetchCurrentData();
    renderAllInner();
  } catch (e) { toast(e.message, true, 5000); }
}

async function resetSelection() {
  if (!ls) return;
  try {
    const sv = await api(`/api/v1/shots/${ls.shotId}/reset-selection`, 'POST');
    ls.sv = sv;
    syncSbShot(sv);
    toast('Selection reset to newest finished takes');
    await fetchCurrentData();
    renderAllInner();
  } catch (e) { toast(e.message, true, 5000); }
}

async function detachTake(t) {
  if (!ls) return;
  try {
    await api(`/api/v1/takes/${t.id}/detach`, 'POST');
    toast('Take detached from shot (asset kept)');
    if (ls.selectedTakeId === t.id) ls.selectedTakeId = null;
    await fetchCurrentData();
    renderAllInner();
    loadAllGensCache();
  } catch (e) { toast(e.message, true, 5000); }
}

async function deleteTake(t) {
  if (!ls) return;
  if (!confirm(`Delete this take permanently? Its asset reference and row will be removed.`)) return;
  try {
    await api(`/api/v1/takes/${t.id}`, 'DELETE');
    toast('Take deleted');
    if (ls.selectedTakeId === t.id) ls.selectedTakeId = null;
    await fetchCurrentData();
    renderAllInner();
  } catch (e) { toast(e.message, true, 5000); }
}

function downloadSelectedTake(t) {
  if (!t || !t.asset_path) { toast('Take has no rendered asset to download yet', true); return; }
  const extM = t.asset_path.match(/\.[a-zA-Z0-9]+$/);
  const ext = extM ? extM[0] : (isVideoTake(t) ? '.mp4' : '.jpg');
  downloadUrl(mediaUrl(t.asset_path), `shot-${shotLabel(ls.sv)}-${(t.kind || 'take')}-${t.id.slice(-6)}${ext}`);
}

async function showTakeOnCanvas(t) {
  if (!ls || !ls.sv || !t) return;
  const r = ls.sv.row;
  const sceneId = r.scene_id;
  const shotId = ls.shotId;
  try {
    const cv = await api(`/api/v1/canvases/by-scene/${encodeURIComponent(sceneId)}`);
    const nodes = (cv && cv.nodes) || [];
    const canvasId = (cv && cv.canvas && cv.canvas.id) || (cv && cv.id) || '';
    let node = nodes.find(n => n.ref_id === t.id && n.kind !== 'shot_card') || nodes.find(n => n.ref_id === t.id) || null;
    if (!node) {
      if (!canvasId) { toast('Scene canvas id unavailable', true, 4200); return; }
      const scNode = nodes.find(n => n.kind === 'shot_card' && n.ref_id === shotId);
      let nx = scNode ? Number(scNode.x || 0) + Number(scNode.w || 390) + 70 : 80;
      let ny = scNode ? Number(scNode.y || 0) : 80;
      const overlaps = (x, y) => nodes.some(o => x < Number(o.x || 0) + Number(o.w || 390) + 16 && x + 390 + 16 > Number(o.x || 0) && y < Number(o.y || 0) + Number(o.h || 275) + 16 && y + 275 + 16 > Number(o.y || 0));
      let guard = 0;
      while (overlaps(nx, ny) && guard < 60) { ny += 300; guard++; }
      if (guard >= 60) {
        nx = Math.max(80, ...nodes.map(o => Number(o.x || 0) + Number(o.w || 390))) + 70;
        ny = 80;
      }
      const nid = 'nd_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
      const kind = isVideoTake(t) ? 'gen_video' : 'gen_frame';
      const res = await api(`/api/v1/canvases/${encodeURIComponent(canvasId)}/batches`, 'POST', {
        base_rev: -1,
        client_op_id: 'op_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8),
        ops: [{ op: 'add', id: nid, kind, ref_id: t.id, title: t.label || (isVideoTake(t) ? 'Video take' : 'Frame take'), body: t.asset_path || '', x: nx, y: ny, w: 390, h: 275 }],
      });
      node = (res && res.nodes && res.nodes.find(n => n.id === nid)) || { id: nid, canvas_id: canvasId, scene_id: sceneId, kind, ref_id: t.id, x: nx, y: ny, w: 390, h: 275 };
      toast('Take placed on scene canvas');
    }
    closeLargeShot();
    S.activeSceneId = sceneId;
    S.canvasSel = new Set([node.id]);
    if (window.__appActions && window.__appActions.switchTab) await window.__appActions.switchTab('canvas');
    S.canvasSel = new Set([node.id]);
    window.dispatchEvent(new CustomEvent('flick:locate-node', { detail: { nodeId: node.id, sceneId, canvasId: node.canvas_id || canvasId } }));
    setTimeout(() => {
      window.dispatchEvent(new CustomEvent('flick:locate-node', { detail: { nodeId: node.id, sceneId, canvasId: node.canvas_id || canvasId } }));
      window.dispatchEvent(new CustomEvent('flick:refresh-canvas'));
    }, 180);
  } catch (e) { toast(e.message || 'Could not place take on canvas', true, 5000); }
}

async function retryTake(t, reuseSeed) {
  if (!ls) return;
  try {
    await loadAllGensCache();
    const g = findGenForTake(t.id);
    if (g) {
      const ng = await api(`/api/v1/generations/${g.id}/retry`, 'POST', { reuse_seed: !!reuseSeed, dispatch: true });
      toast(`Retry queued (${reuseSeed ? 'same' : 'new'} seed)`);
      if (window.__appActions && window.__appActions.triggerPoll) window.__appActions.triggerPoll();
      if (ng && ng.take_id) ls.selectedTakeId = ng.take_id;
      await refreshLsAfterDelay(450);
    } else {
      const sv = ls.sv;
      const r = sv.row;
      const isVid = selKindForTake(t) === 'video';
      const item = {
        kind: isVid ? 'video' : (t.kind === 'sketch' ? 'sketch' : 'frame'),
        shot_id: ls.shotId, scene_id: r.scene_id, prompt: t.prompt || '', motion_prompt: isVid ? t.prompt || '' : '',
        place_node: true,
      };
      if (!item.prompt && isVid) item.prompt = sv.motion_prompt || '';
      await submitStageBatch([item], 'Re-run take');
      await refreshLsAfterDelay(600);
    }
  } catch (e) { toast(e.message, true, 5000); }
}

function openTrimModal(t) {
  if (!t || (!isMp4Take(t) && !isVideoTake(t)) || !t.asset_path) { toast('Only rendered video takes can be trimmed', true); return; }
  openVisualTrimModal(t).catch(() => openLegacyTrimModal(t));
}

async function openVisualTrimModal(t) {
  const r = (ls && ls.sv && ls.sv.row) || {};
  const sceneId = r.scene_id || '';
  let canvasId = (ls && ls.canvasId) || '';
  if (!canvasId && sceneId) {
    try {
      const cp = await api(`/api/v1/canvases/by-scene/${encodeURIComponent(sceneId)}`);
      canvasId = (cp && cp.canvas && cp.canvas.id) || '';
    } catch {}
  }
  const mod = await import('./video_trim.js');
  if (!mod || typeof mod.openVideoTrimModal !== 'function') { openLegacyTrimModal(t); return; }
  mod.openVideoTrimModal({
    takeId: t.id,
    assetPath: mediaUrl(t.asset_path),
    durationMs: Number(t.duration_ms) || 0,
    title: t.label || 'Video',
    kind: 'video',
    projectId: S.projectId || '',
    canvasId: canvasId || '',
    sceneId: sceneId || '',
    nearNodeId: '',
    onDone: () => {
      if (ls) fetchCurrentData().then(() => { if (ls) { renderTakeCardsSection(); renderStageSection(); } }).catch(() => {});
    },
  });
}

function openLegacyTrimModal(t) {
  if (!isMp4Take(t)) { toast('Only MP4 video takes can be trimmed', true); return; }
  const maxSec = ((Number(t.duration_ms) || 5000) / 1000);
  openModal('Trim video take', `
    <div class="muted" style="font-size:12px;margin-bottom:12px">Creates a new trimmed MP4 take from “${esc(t.label || 'take')}” — the original take is kept.</div>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
      <div><label class="field-label"><span>Start (seconds)</span></label><input type="number" class="inp" id="sb-trim-in" step="0.1" min="0" value="0" style="width:100%"></div>
      <div><label class="field-label"><span>End (seconds)</span></label><input type="number" class="inp" id="sb-trim-out" step="0.1" min="0.1" value="${maxSec.toFixed(2)}" style="width:100%"></div>
    </div>
  `, `<button type="button" class="btn ghost" id="sb-trim-cancel">Cancel</button><button type="button" class="btn primary" id="sb-trim-ok">Trim take</button>`, 'light-modal sb-light-modal');
  document.getElementById('sb-trim-cancel').onclick = closeModal;
  document.getElementById('sb-trim-ok').onclick = async () => {
    const inS = parseFloat(document.getElementById('sb-trim-in').value || '0');
    const outS = parseFloat(document.getElementById('sb-trim-out').value || '0');
    if (!(inS >= 0) || !(outS > inS)) { toast('End time must be greater than start time (start ≥ 0)', true); return; }
    const btn = document.getElementById('sb-trim-ok');
    btn.disabled = true; btn.textContent = 'Trimming…';
    try {
      const nt = await api(`/api/v1/takes/${t.id}/trim`, 'POST', { trim_in_ms: Math.round(inS * 1000), trim_out_ms: Math.round(outS * 1000) });
      closeModal();
      toast('Trimmed take created');
      if (ls) {
        await fetchCurrentData();
        if (nt && nt.id) ls.selectedTakeId = nt.id;
        renderAllInner();
      }
    } catch (e) { btn.disabled = false; btn.textContent = 'Trim take'; toast(e.message, true, 5000); }
  };
}

function openAddTakeModal() {
  if (!ls || !ls.sv) return;
  openGenerateModal('frame');
}

function openAnimateTakeModal(frameTake) {
  openGenerateModal('video', frameTake);
}

function openGenerateModal(initialKind, frameTake = null) {
  ensureModelsLoaded().then(() => {
    if (!ls || !ls.sv) return;
    const r = ls.sv.row;
    let kind = initialKind === 'video' ? 'video' : 'frame';
    const frTakes = ls.takes.filter(t => selKindForTake(t) === 'frame' && t.status === 'succeeded');
    const defFrameTake = frameTake || frTakes.find(t => isTakeInUse(t, r)) || frTakes[0] || null;

    const bodyHtml = `
      <div class="seg-control" id="sb-gen-kind" style="margin-bottom:12px;background:#f3f2f0;border-color:#e2e0dc">
        <button type="button" class="seg-btn ${kind === 'frame' ? 'active' : ''}" data-gk="frame" style="background:${kind === 'frame' ? '#fff' : 'transparent'};color:#222">Frame</button>
        <button type="button" class="seg-btn ${kind === 'video' ? 'active' : ''}" data-gk="video" style="background:${kind === 'video' ? '#fff' : 'transparent'};color:#222">Video</button>
      </div>
      <label class="field-label"><span>Model</span></label>
      <select class="sel" id="sb-gen-model" style="width:100%"></select>
      <div id="sb-gen-dur-wrap" style="display:${kind === 'video' ? 'block' : 'none'};margin-top:8px">
        <label class="field-label"><span>Duration</span></label>
        <select class="sel" id="sb-gen-dur" style="width:180px"></select>
      </div>
      <label class="field-label" style="margin-top:10px"><span id="sb-gen-prompt-lbl">Prompt</span></label>
      <textarea class="txt" id="sb-gen-prompt" style="width:100%;min-height:88px;font-size:12px"></textarea>
      <div id="sb-gen-src-wrap" style="display:${kind === 'video' ? 'block' : 'none'};margin-top:8px">
        <label class="field-label"><span>Start frame take (image-to-video source)</span></label>
        <select class="sel" id="sb-gen-src" style="width:100%">
          ${defFrameTake ? `<option value="${esc(defFrameTake.id)}" selected>${esc(defFrameTake.label || 'Selected frame')} · ${defFrameTake.id.slice(-6)}</option>` : ''}
          ${frTakes.filter(t => !defFrameTake || t.id !== defFrameTake.id).map(t => `<option value="${esc(t.id)}">${esc(t.label || 'Frame')} · ${t.id.slice(-6)}</option>`).join('')}
          <option value="" ${defFrameTake ? '' : 'selected'}>Auto (shot's selected frame take)</option>
        </select>
        <div class="muted" style="font-size:11px;margin-top:6px">Source frame is passed as source_take_id so video animates this exact image.</div>
      </div>
    `;
    openModal(kind === 'video' && frameTake ? 'Animate frame to video' : 'Generate a new take', bodyHtml, `
      <span id="sb-gen-cost" style="margin-right:auto;font-size:12px;color:#666"></span>
      <button type="button" class="btn ghost" id="sb-gen-guide" style="display:${kind === 'video' ? '' : 'none'}">Motion guide</button>
      <button type="button" class="btn ghost" id="sb-gen-cancel">Cancel</button>
      <button type="button" class="btn primary" id="sb-gen-go">Stage take</button>
    `, 'light-modal sb-light-modal');

    const root = document.getElementById('modal-root');
    const mSel = root.querySelector('#sb-gen-model');
    const pTa = root.querySelector('#sb-gen-prompt');
    const pLbl = root.querySelector('#sb-gen-prompt-lbl');
    const srcWrap = root.querySelector('#sb-gen-src-wrap');
    const durWrap = root.querySelector('#sb-gen-dur-wrap');
    const durEl = root.querySelector('#sb-gen-dur');
    let durS = Number(r.duration_ms || 0) > 0 ? Math.round(Number(r.duration_ms) / 1000) : 5;

    const syncDurSelect = (keepVal) => {
      const m = (S.models || []).find(x => x.id === mSel.value);
      const prev = keepVal && durEl.value ? parseInt(durEl.value, 10) : durS;
      durEl.innerHTML = stageVideoDurationsHtml(m, prev);
      durS = parseInt(durEl.value || '5', 10) || 5;
    };
    const refreshModelOptions = (keepCurrent) => {
      const cur = keepCurrent && mSel.value ? mSel.value : defaultModelId(kind, kind === 'video' ? ((S.bundle && S.bundle.project && S.bundle.project.video_model) || '') : '');
      mSel.innerHTML = modelOptionsHtml(kind, cur, { durationMs: durS * 1000 });
      if (cur && Array.from(mSel.options).some(o => o.value === cur && !o.disabled)) mSel.value = cur;
      syncDurSelect(true);
    };

    const fillModelAndPrompt = () => {
      syncDurSelect(false);
      refreshModelOptions(false);
      pTa.value = kind === 'video' ? (ls.sv.motion_prompt || r.action || r.description || '') : (ls.sv.prompt_preview || r.description || '');
      pLbl.textContent = kind === 'video' ? 'Motion prompt' : 'Image prompt';
      srcWrap.style.display = kind === 'video' ? 'block' : 'none';
      durWrap.style.display = kind === 'video' ? 'block' : 'none';
      const guideBtn = root.querySelector('#sb-gen-guide');
      if (guideBtn) guideBtn.style.display = kind === 'video' ? '' : 'none';
      root.querySelectorAll('#sb-gen-kind .seg-btn').forEach(b => {
        const on = b.dataset.gk === kind;
        b.style.background = on ? '#fff' : 'transparent';
        b.classList.toggle('active', on);
      });
      updCost();
    };
    const updCost = () => {
      const m = (S.models || []).find(x => x.id === mSel.value);
      const cEl = root.querySelector('#sb-gen-cost');
      if (!cEl) return;
      if (!m) { cEl.textContent = ''; return; }
      if (m.provider === 'local') { cEl.textContent = 'Free · local'; return; }
      const est = estimateModelCostMicros(m, (kind === 'video' ? durS : 5) * 1000);
      if (m.kind === 'video') {
        if (est <= 0) cEl.textContent = 'Quote unavailable';
        else if (m.pricing_mode === 'hourly_pod') cEl.textContent = `${formatMoneyMicros(est)} GPU est. · ${formatMoneyMicros(Number(m.pod_hourly_rate_micros) || 1090000)}/hr pod`;
        else cEl.textContent = `~${formatMoneyMicros(est)}`;
      } else {
        cEl.textContent = modelCostRangeLabel(m);
      }
    };
    mSel.addEventListener('change', () => { syncDurSelect(true); updCost(); });
    durEl.addEventListener('change', () => { durS = parseInt(durEl.value || '5', 10) || 5; refreshModelOptions(true); updCost(); });
    root.querySelectorAll('#sb-gen-kind .seg-btn').forEach(b => {
      b.addEventListener('click', () => { kind = b.dataset.gk; fillModelAndPrompt(); });
    });
    fillModelAndPrompt();

    root.querySelector('#sb-gen-cancel').onclick = closeModal;
    root.querySelector('#sb-gen-guide').onclick = () => openVideoGuide('frame');
    root.querySelector('#sb-gen-go').onclick = async () => {
      const m = (S.models || []).find(x => x.id === mSel.value);
      if (!m) { toast('Choose an available model', true); return; }
      if (!m.available) { toast(m.kind === 'video' ? (videoUnavailableReason(m) || m.label + ' unavailable') : (m.label + ' unavailable — check Settings'), true, 5000); return; }
      if (m.provider === 'runpod_pod') {
        try {
          const prf = await import('./prompt_refine_ui.js');
          if (prf && typeof prf.ensurePodTermsForModel === 'function' && !(await prf.ensurePodTermsForModel(m.id))) return;
        } catch (e) { toast(e.message || 'Could not verify model terms', true, 5000); return; }
      }
      const promptTxt = pTa.value.trim();
      const item = {
        kind, shot_id: ls.shotId, scene_id: r.scene_id, prompt: promptTxt,
        motion_prompt: kind === 'video' ? promptTxt : '', model: m.id, provider: m.provider, place_node: true,
      };
      if (kind === 'video') {
        const srcVal = root.querySelector('#sb-gen-src').value;
        if (srcVal) item.source_take_id = srcVal;
        item.duration_s = durS || 5;
      }
      const curShotId = ls.shotId;
      closeModal();
      try {
        await submitStageBatch([item], kind === 'video' ? 'Stage video take' : 'Stage frame take');
      } catch (e) { toast(e.message, true, 5000); }
      setTimeout(() => {
        if (ls && ls.shotId === curShotId) {
          fetchCurrentData().then(() => { if (ls) { renderTakeCardsSection(); updateStageMediaIfNeeded(''); } }).catch(() => {});
        }
      }, 450);
    };
  });
}

function renderFilmstrip(shouldScroll = true) {
  if (!ls) return;
  const el = ls.overlay.querySelector('#sb-ls-filmstrip');
  if (!el) return;
  const all = orderedShots();
  const scenes = getScenes();
  const groups = [];
  const byScene = {};
  all.forEach(sv => {
    const sid = sv.row.scene_id;
    if (!byScene[sid]) { byScene[sid] = []; groups.push(sid); }
    byScene[sid].push(sv);
  });
  groups.sort((a, b) => {
    const sa = scenes.find(s => s.id === a), sb = scenes.find(s => s.id === b);
    return (Number(sa && sa.ord) || 0) - (Number(sb && sb.ord) || 0);
  });

  el.innerHTML = groups.map(sid => {
    const sc = scenes.find(s => s.id === sid) || { scene_num: '', heading: '' };
    const shots = byScene[sid];
    const scIdx = scenes.findIndex(s => s.id === sid);
    const scN = scIdx >= 0 ? String(scIdx + 1) : '1';
    return `<div class="sb-ls-fsgroup">
      <div class="sb-ls-fslbl" title="${esc(sc.heading || '')}">SCENE ${esc(scN)}</div>
      <div class="sb-ls-fsthumbs">
        ${shots.map((sv, j) => {
          const th = thumbForShot(sv);
          const num = `${scN}.${j + 1}`;
          return `<button type="button" class="sb-ls-fsitem ${sv.row.id === ls.shotId ? 'active' : ''}" data-ls-fshot="${esc(sv.row.id)}" title="${esc(num)} — ${esc(sv.row.description || '')}">
            ${th ? `<img src="${esc(th)}" loading="lazy" alt="">` : ''}
            ${sv.video_asset ? '<span class="sb-ls-fsvid">▷</span>' : ''}
            <span class="sb-ls-fsnumpill">${esc(num)}</span>
          </button>`;
        }).join('')}
      </div>
    </div>`;
  }).join('');

  el.querySelectorAll('[data-ls-fshot]').forEach(b => {
    b.addEventListener('click', () => {
      const id = b.dataset.lsFshot;
      if (id === ls.shotId) return;
      switchToShot(id);
    });
  });
  const active = el.querySelector('.sb-ls-fsitem.active');
  if (shouldScroll && active && active.scrollIntoView) {
    try { active.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' }); } catch { active.scrollIntoView(); }
  }
}

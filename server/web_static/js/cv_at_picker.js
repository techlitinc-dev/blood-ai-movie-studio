import { api, esc, icon, toast, mediaUrl } from './api.js';
import { S } from './state.js';
import { CV, isCanvasSurfaceTab } from './cv_util.js';
import { scheduleNoteSave } from './cv_nodes.js';

let popEl = null;
let isOpen = false;
let openMode = 'canvas';
let activeTa = null;
let noteNodeId = '';
let noteStartPos = -1;
let worldPt = null;
let screenPt = null;
let items = [];
let folders = [];
let filtered = [];
let query = '';
let kindFilter = '';
let sourceFilter = 'all';
let activeIdx = 0;
let loadSeq = 0;
let loading = false;
let lastPlacedCount = 0;
let initialized = false;

function isTypingEl(el) {
  if (!el || !el.tagName) return false;
  if (el.isContentEditable) return true;
  return el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT';
}

function isNoteTa(el) {
  return !!(el && el.dataset && (el.dataset.noteTa || el.dataset.labelTa));
}

function ensurePop() {
  if (popEl && document.contains(popEl)) return popEl;
  popEl = document.createElement('div');
  popEl.id = 'cv-at-asset-picker';
  popEl.className = 'cv-atp-pop';
  popEl.style.display = 'none';
  document.body.appendChild(popEl);

  popEl.addEventListener('pointerdown', e => e.stopPropagation());
  popEl.addEventListener('mousedown', e => e.stopPropagation());
  popEl.addEventListener('contextmenu', e => e.stopPropagation());

  popEl.addEventListener('input', e => {
    if (e.target && e.target.dataset && e.target.dataset.atpSearch) {
      query = e.target.value;
      activeIdx = 0;
      applyFilter();
      renderList();
    }
  });

  popEl.addEventListener('keydown', e => {
    if (openMode === 'note' && e.target !== popEl.querySelector('[data-atp-search]')) return;
    handlePickerNavKey(e, openMode !== 'note');
  });

  popEl.addEventListener('mouseover', e => {
    const row = e.target.closest('[data-atp-idx]');
    if (!row) return;
    const i = Number(row.dataset.atpIdx);
    if (i !== activeIdx && i >= 0 && i < filtered.length) {
      activeIdx = i;
      popEl.querySelectorAll('.cv-atp-row').forEach(el => el.classList.toggle('is-active', Number(el.dataset.atpIdx) === activeIdx));
    }
  });

  popEl.addEventListener('click', e => {
    const pill = e.target.closest('[data-atp-kind]');
    if (pill) {
      kindFilter = pill.dataset.atpKind || '';
      activeIdx = 0;
      renderPills();
      applyFilter();
      renderList();
      focusSearchIfCanvas();
      return;
    }
    const srcBtn = e.target.closest('[data-atp-src]');
    if (srcBtn) {
      sourceFilter = srcBtn.dataset.atpSrc || 'all';
      activeIdx = 0;
      renderSourceSeg();
      applyFilter();
      renderList();
      focusSearchIfCanvas();
      return;
    }
    const row = e.target.closest('[data-atp-idx]');
    if (row) {
      const idx = Number(row.dataset.atpIdx);
      pickAtIndex(idx, !!e.shiftKey);
    }
  });

  document.addEventListener('pointerdown', e => {
    if (!isOpen) return;
    if (popEl && popEl.contains(e.target)) return;
    if (openMode === 'note' && activeTa && activeTa.contains && e.target === activeTa) return;
    closeCanvasAtAssetPicker();
  }, true);

  window.addEventListener('resize', () => { if (isOpen) positionPop(); });
  window.addEventListener('blur', () => { if (isOpen && openMode === 'canvas') closeCanvasAtAssetPicker(); });

  document.addEventListener('input', e => {
    if (!isOpen || openMode !== 'note' || !activeTa || e.target !== activeTa) return;
    syncQueryFromNote();
  });

  document.addEventListener('click', e => {
    const btn = e.target && e.target.closest && e.target.closest('#cv-at-assets-btn');
    if (!btn) return;
    e.preventDefault();
    e.stopPropagation();
    if (isOpen) closeCanvasAtAssetPicker();
    else openCanvasAtAssetPicker({});
  }, true);

  window.addEventListener('keydown', onWindowKeyDownCapture, true);
  return popEl;
}

function focusSearchIfCanvas() {
  if (openMode !== 'canvas' || !popEl) return;
  const inp = popEl.querySelector('[data-atp-search]');
  if (inp && document.activeElement !== inp) { try { inp.focus(); } catch (_) {} }
}

function computeWorldOrigin(anchor) {
  const shell = document.getElementById('canvas-shell');
  const cam = S.canvasCam || { x: 0, y: 0, zoom: 1 };
  const z = cam.zoom || 1;
  if (anchor && anchor.world && typeof anchor.world.x === 'number') return { x: anchor.world.x, y: anchor.world.y };
  let sx = anchor && typeof anchor.screenX === 'number' ? anchor.screenX : null;
  let sy = anchor && typeof anchor.screenY === 'number' ? anchor.screenY : null;
  if (sx === null && shell) {
    const r = shell.getBoundingClientRect();
    return { x: cam.x + (r.width / 2) / z, y: cam.y + (r.height / 2) / z };
  }
  if (shell) {
    const sr = shell.getBoundingClientRect();
    if (sx !== null && (sx < sr.left || sx > sr.right || sy < sr.top || sy > sr.bottom)) {
      return { x: cam.x + (sr.width / 2) / z, y: cam.y + (sr.height / 2) / z };
    }
  }
  if (sx === null) return { x: cam.x + 400, y: cam.y + 300 };
  return { x: cam.x + (sx - shell.getBoundingClientRect().left) / z, y: cam.y + (sy - shell.getBoundingClientRect().top) / z };
}

export function isCanvasAtAssetPickerOpen() {
  return isOpen;
}

export function openCanvasAtAssetPicker(opts = {}) {
  ensurePop();
  if (!isCanvasSurfaceTab() || !S.projectId) return;
  if (isOpen) closeCanvasAtAssetPicker();

  isOpen = true;
  openMode = opts.mode === 'note' && opts.ta ? 'note' : 'canvas';
  activeTa = openMode === 'note' ? opts.ta : null;
  noteNodeId = '';
  noteStartPos = -1;
  query = opts.query || '';
  kindFilter = '';
  sourceFilter = 'all';
  activeIdx = 0;
  lastPlacedCount = 0;
  worldPt = computeWorldOrigin(opts);
  screenPt = { x: opts.screenX, y: opts.screenY };

  if (openMode === 'note' && activeTa) {
    const ta = activeTa;
    noteNodeId = ta.dataset.noteTa || ta.dataset.labelTa || '';
    const caret = typeof opts.caret === 'number' ? opts.caret : (ta.selectionStart || 0);
    noteStartPos = Math.max(0, caret - query.length - 1);
    screenPt = { x: null, y: null };
    positionPopForAnchorEl(ta);
  } else {
    positionPop();
  }

  renderShell();
  popEl.style.display = 'flex';
  positionPop();
  loadAllAssets();
  if (openMode === 'canvas') {
    setTimeout(() => { focusSearchIfCanvas(); }, 0);
  }
}

export function closeCanvasAtAssetPicker() {
  if (!isOpen) return;
  isOpen = false;
  openMode = 'canvas';
  activeTa = null;
  noteNodeId = '';
  noteStartPos = -1;
  if (popEl) { popEl.style.display = 'none'; popEl.innerHTML = ''; }
}

function positionPopForAnchorEl(el) {
  if (!popEl || !el) return;
  const r = el.getBoundingClientRect();
  popEl.style.left = '0px';
  popEl.style.top = '0px';
  requestAnimationFrame(() => {
    if (!isOpen || !popEl) return;
    const pr = popEl.getBoundingClientRect();
    let left = r.left;
    let top = r.bottom + 8;
    if (top + pr.height > window.innerHeight - 12) top = Math.max(12, r.top - pr.height - 8);
    if (left + pr.width > window.innerWidth - 12) left = Math.max(12, window.innerWidth - pr.width - 12);
    popEl.style.left = `${Math.max(12, Math.round(left))}px`;
    popEl.style.top = `${Math.round(top)}px`;
  });
}

function positionPop() {
  if (!popEl) return;
  if (openMode === 'note' && activeTa) { positionPopForAnchorEl(activeTa); return; }
  popEl.style.visibility = 'hidden';
  const shell = document.getElementById('canvas-shell');
  const sr = shell ? shell.getBoundingClientRect() : { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };
  let ax = screenPt && typeof screenPt.x === 'number' ? screenPt.x : (sr.left + sr.width * 0.5);
  let ay = screenPt && typeof screenPt.y === 'number' ? screenPt.y : (sr.top + sr.height * 0.4);
  if (ax < sr.left || ax > sr.right) ax = sr.left + sr.width * 0.5;
  if (ay < sr.top || ay > sr.bottom) ay = sr.top + sr.height * 0.4;
  const pr = popEl.getBoundingClientRect();
  let left = ax - 40;
  let top = ay + 14;
  if (left + pr.width > sr.right - 12) left = sr.right - pr.width - 12;
  if (left < sr.left + 12) left = sr.left + 12;
  if (top + pr.height > window.innerHeight - 12) top = ay - pr.height - 14;
  if (top < 12) top = Math.max(12, window.innerHeight - pr.height - 12);
  popEl.style.left = `${Math.round(left)}px`;
  popEl.style.top = `${Math.round(top)}px`;
  popEl.style.visibility = '';
}

function renderShell() {
  popEl.innerHTML = `
    <div class="cv-atp-head">
      <span class="cv-atp-badge">@</span>
      <input type="text" class="cv-atp-search" data-atp-search="1" placeholder="Search all assets, takes, folders…" value="${esc(query)}" autocomplete="off" spellcheck="false" />
      <button type="button" class="cv-atp-close" data-atp-close="1" title="Close (Esc)">×</button>
    </div>
    <div class="cv-atp-pills" data-atp-pills></div>
    <div class="cv-atp-list" data-atp-list></div>
    <div class="cv-atp-foot">
      <span data-atp-count></span>
      <span class="cv-atp-keys">↑↓ · Enter place · Shift+Enter more · Esc</span>
    </div>`;
  popEl.querySelector('[data-atp-close]').addEventListener('click', e => { e.stopPropagation(); closeCanvasAtAssetPicker(); });
  renderPills();
  renderSourceSeg();
  renderList();
}

function renderPills() {
  const wrap = popEl && popEl.querySelector('[data-atp-pills]');
  if (!wrap) return;
  const kinds = [['', 'All'], ['image', 'Images'], ['video', 'Videos'], ['audio', 'Audio']];
  wrap.innerHTML = kinds.map(([k, lbl]) => `<button type="button" class="cv-atp-pill ${kindFilter === k ? 'is-active' : ''}" data-atp-kind="${k}">${lbl}</button>`).join('') +
    `<span class="cv-atp-src-seg" data-atp-src-seg></span>`;
  renderSourceSeg();
}

function renderSourceSeg() {
  const seg = popEl && popEl.querySelector('[data-atp-src-seg]');
  if (!seg) return;
  const opts = [['all', 'All sources'], ['lib', 'Library'], ['gen', 'Generated']];
  seg.innerHTML = opts.map(([k, lbl]) => `<button type="button" class="cv-atp-src-btn ${sourceFilter === k ? 'is-active' : ''}" data-atp-src="${k}">${lbl}</button>`).join('');
}

function assetKey(a) {
  return (a.isTake ? 't:' : 'a:') + String(a.id);
}

function applyFilter() {
  const q = String(query || '').trim().toLowerCase();
  const tokens = q ? q.split(/\s+/).filter(Boolean) : [];
  const folderNames = new Map((folders || []).map(f => [f.id, f.name]));
  filtered = items.filter(a => {
    if (kindFilter && (a.kind || 'image') !== kindFilter) return false;
    if (sourceFilter === 'lib' && a.isTake) return false;
    if (sourceFilter === 'gen' && !a.isTake) return false;
    if (!tokens.length) return true;
    const hay = `${a.name || ''} ${a.prompt || ''} ${a.model || ''} ${folderNames.get(a.folder_id) || a.sourceLabel || ''}`.toLowerCase();
    return tokens.every(t => hay.includes(t));
  });
  if (activeIdx >= filtered.length) activeIdx = Math.max(0, filtered.length - 1);
}

function fmtShortDur(ms) {
  const s = Math.max(0, Math.round(Number(ms || 0) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function thumbHtml(a) {
  const kind = a.kind || 'image';
  const thumb = a.thumb_path || '';
  const path = a.asset_path || '';
  if (kind === 'video') {
    if (thumb) return `<img src="${esc(mediaUrl(thumb))}" alt="" loading="lazy">`;
    if (path) return `<video src="${esc(mediaUrl(path))}#t=0.1" muted preload="metadata" playsinline></video>`;
    return `<span class="cv-atp-glyph">${icon('video', 20)}</span>`;
  }
  if (kind === 'audio') return `<span class="cv-atp-glyph cv-atp-audio-glyph">${icon('audio', 20)}</span>`;
  if (thumb || path) return `<img src="${esc(mediaUrl(thumb || path))}" alt="" loading="lazy">`;
  return `<span class="cv-atp-glyph">${icon('image', 20)}</span>`;
}

function rowHtml(a, i) {
  const kind = a.kind || 'image';
  const folderNames = new Map((folders || []).map(f => [f.id, f.name]));
  const src = a.isTake ? 'Generated' : (folderNames.get(a.folder_id) || 'Library');
  const metaParts = [kind === 'video' ? 'Video' : kind === 'audio' ? 'Audio' : 'Image'];
  if (kind === 'video' || kind === 'audio') { if (a.duration_ms) metaParts.push(fmtShortDur(a.duration_ms)); }
  else if (a.width && a.height) metaParts.push(`${a.width}×${a.height}`);
  metaParts.push(src);
  return `<div class="cv-atp-row ${i === activeIdx ? 'is-active' : ''}" data-atp-idx="${i}" title="Place ${esc(a.name || 'asset')} on canvas">
    <div class="cv-atp-thumb cv-atp-thumb-${esc(kind)}">${thumbHtml(a)}${kind === 'video' ? '<span class="cv-atp-kind-tag">▷</span>' : ''}</div>
    <div class="cv-atp-main">
      <div class="cv-atp-name">${esc(a.name || 'Untitled')}</div>
      <div class="cv-atp-meta">${esc(metaParts.join(' · '))}</div>
    </div>
    <button type="button" class="cv-atp-add" data-atp-idx="${i}" title="Add to canvas (Enter)">+</button>
  </div>`;
}

function renderList() {
  const list = popEl && popEl.querySelector('[data-atp-list]');
  if (!list) return;
  applyFilter();
  if (loading && !items.length) {
    list.innerHTML = `<div class="cv-atp-empty">Loading all assets…</div>`;
  } else if (!filtered.length) {
    list.innerHTML = `<div class="cv-atp-empty">${items.length ? 'No assets match this search' : 'No assets found yet — upload or generate assets in this project first.'}</div>`;
  } else {
    list.innerHTML = filtered.map((a, i) => rowHtml(a, i)).join('');
  }
  const cnt = popEl.querySelector('[data-atp-count]');
  if (cnt) cnt.textContent = `${filtered.length} of ${items.length} assets`;
  const active = list.querySelector('.cv-atp-row.is-active');
  if (active && active.scrollIntoView) active.scrollIntoView({ block: 'nearest' });
}

async function loadAllAssets() {
  const seq = ++loadSeq;
  loading = true;
  renderList();
  try {
    const pid = encodeURIComponent(S.projectId || '');
    const [libRes, genRes] = await Promise.all([
      api(`/api/v1/assets?project_id=${pid}&folder_id=&filter=all&q=&kind=`).catch(() => ({ items: [], folders: [] })),
      api(`/api/v1/projects/${pid}/assets`).catch(() => []),
    ]);
    if (seq !== loadSeq || !isOpen) return;
    const libItems = Array.isArray(libRes?.items) ? libRes.items : [];
    folders = Array.isArray(libRes?.folders) ? libRes.folders : [];
    const mappedLib = libItems.filter(a => a && (a.asset_path || a.thumb_path)).map(a => Object.assign({}, a, { isTake: false }));

    const rawTakes = Array.isArray(genRes) ? genRes : (genRes && Array.isArray(genRes.items) ? genRes.items : []);
    const mappedGen = [];
    for (const t of rawTakes) {
      if (!t || !t.asset_path) continue;
      const kind = (t.kind === 'video' || /\.(mp4|webm|mov)$/i.test(t.asset_path)) ? 'video' : (t.kind === 'audio' || /\.(wav|mp3|m4a|ogg)$/i.test(t.asset_path)) ? 'audio' : 'image';
      let label = String(t.label || '').trim();
      if (!label || label.startsWith('tk_')) label = String(t.prompt || '').trim().slice(0, 56) || `Generated ${kind}`;
      mappedGen.push({
        isTake: true, takeId: t.id, id: t.id,
        nodeKind: kind === 'video' ? 'gen_video' : kind === 'audio' ? 'gen_audio' : 'gen_frame',
        kind, name: label, prompt: t.prompt || '', model: t.model || '',
        asset_path: t.asset_path, thumb_path: t.thumb_path || '',
        width: 0, height: 0, duration_ms: t.duration_ms || 0,
        folder_id: '', favorite: 0,
      });
    }
    const all = [...mappedLib, ...mappedGen];
    all.sort((a, b) => {
      const fa = Number(a.favorite) ? 0 : 1, fb = Number(b.favorite) ? 0 : 1;
      if (fa !== fb) return fa - fb;
      if (!!a.isTake !== !!b.isTake) return a.isTake ? 1 : -1;
      return String(a.name || '').localeCompare(String(b.name || ''));
    });
    items = all;
    loading = false;
    applyFilter();
    renderList();
    positionPop();
  } catch (e) {
    if (seq !== loadSeq) return;
    loading = false;
    items = [];
    const list = popEl && popEl.querySelector('[data-atp-list]');
    if (list) list.innerHTML = `<div class="cv-atp-empty">Could not load assets: ${esc(e.message || 'error')}</div>`;
  }
}

function syncQueryFromNote() {
  if (!activeTa || noteStartPos < 0) { closeCanvasAtAssetPicker(); return; }
  const val = activeTa.value || '';
  const caret = activeTa.selectionStart || 0;
  if (caret <= noteStartPos) { closeCanvasAtAssetPicker(); return; }
  const between = val.slice(noteStartPos + 1, caret);
  if (val[noteStartPos] !== '@' || /\s/.test(between)) { closeCanvasAtAssetPicker(); return; }
  query = between;
  activeIdx = 0;
  const inp = popEl && popEl.querySelector('[data-atp-search]');
  if (inp && inp.value !== query) inp.value = query;
  applyFilter();
  renderList();
}

function handlePickerNavKey(e, fromSearchInput) {
  if (!isOpen) return;
  if (e.key === 'ArrowDown' || (e.key === 'ArrowRight' && fromSearchInput)) {
    e.preventDefault(); e.stopPropagation();
    if (filtered.length) { activeIdx = (activeIdx + 1) % filtered.length; renderList(); }
  } else if (e.key === 'ArrowUp' || (e.key === 'ArrowLeft' && fromSearchInput)) {
    e.preventDefault(); e.stopPropagation();
    if (filtered.length) { activeIdx = (activeIdx - 1 + filtered.length) % filtered.length; renderList(); }
  } else if (e.key === 'Enter' || e.key === 'Tab') {
    e.preventDefault(); e.stopPropagation();
    pickAtIndex(activeIdx, e.shiftKey);
  } else if (e.key === 'Escape') {
    e.preventDefault(); e.stopPropagation();
    const prevTa = activeTa;
    closeCanvasAtAssetPicker();
    if (prevTa && document.contains(prevTa)) { try { prevTa.focus({ preventScroll: true }); } catch (_) {} }
    else if (document.activeElement && document.activeElement.blur) { try { document.activeElement.blur(); } catch (_) {} }
  }
}

async function pickAtIndex(index, keepOpen) {
  const a = filtered[index];
  if (!a || !isOpen) return;

  if (openMode === 'note' && activeTa && noteStartPos >= 0) {
    const ta = activeTa;
    const caret = ta.selectionStart || 0;
    if (ta.value[noteStartPos] === '@' && caret >= noteStartPos + 1) {
      const nextVal = ta.value.slice(0, noteStartPos) + ta.value.slice(caret);
      ta.value = nextVal;
      try { ta.setSelectionRange(noteStartPos, noteStartPos); } catch (_) {}
      scheduleNoteSave(noteNodeId, nextVal);
    }
  }

  const origin = {
    x: Math.round((worldPt ? worldPt.x : 200) - 180 + lastPlacedCount * 28),
    y: Math.round((worldPt ? worldPt.y : 200) - 120 + lastPlacedCount * 24),
  };
  lastPlacedCount++;

  const placeMod = await import('./assets_drawer.js');
  let placed = [];
  try {
    placed = await placeMod.placeAssetsOnCanvas([a], origin) || [];
  } catch (e) {
    toast(e.message || 'Could not place asset on canvas', true, 4000);
  }

  if (placed.length) {
    const ids = placed.map(n => n && n.id).filter(Boolean);
    if (ids.length && isCanvasSurfaceTab()) {
      S.canvasSel = new Set(ids);
      if (CV.hooks.syncAll) CV.hooks.syncAll();
      window.dispatchEvent(new CustomEvent('flick-canvas-redraw'));
    }
  }

  if (!isOpen) return;
  if (keepOpen) {
    worldPt = { x: (worldPt ? worldPt.x : 200), y: (worldPt ? worldPt.y : 200) };
    if (openMode === 'note') {
      closeCanvasAtAssetPicker();
      return;
    }
    query = '';
    const inp = popEl.querySelector('[data-atp-search]');
    if (inp) { inp.value = ''; inp.focus(); }
    activeIdx = 0;
    applyFilter();
    renderList();
  } else {
    const wasNote = openMode === 'note';
    const prevTa = activeTa;
    closeCanvasAtAssetPicker();
    if (!wasNote) {
      const shell = document.getElementById('canvas-shell');
      if (shell) { try { shell.focus({ preventScroll: true }); } catch (_) {} }
    } else if (prevTa && document.contains(prevTa)) {
      try { prevTa.focus({ preventScroll: true }); } catch (_) {}
    }
  }
}

function onWindowKeyDownCapture(e) {
  if (isOpen) {
    if (openMode === 'note' && activeTa) {
      const onTa = e.target === activeTa;
      const onPop = popEl && popEl.contains(e.target);
      if (!onTa && !onPop) { if (e.key === 'Escape') closeCanvasAtAssetPicker(); return; }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === 'Tab' || e.key === 'Escape') {
        if (e.isComposing) return;
        handlePickerNavKey(e, false);
        return;
      }
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        setTimeout(() => { if (isOpen) syncQueryFromNote(); }, 0);
      }
    }
    return;
  }

  if (e.key !== '@' || e.ctrlKey || e.metaKey || e.altKey || e.repeat || e.isComposing) return;
  if (!isCanvasSurfaceTab() || !S.projectId) return;
  if (!document.getElementById('canvas-shell')) return;
  if (document.getElementById('flk-stage3d-overlay') || document.getElementById('flk-perf-studio-overlay') || document.getElementById('flk-gnm-studio-overlay') || document.getElementById('flk-sketch-overlay')) return;
  if (document.querySelector('.modal-backdrop')) return;

  if (S.tab === 'inspirations' && !isNoteTa(e.target)) {
    e.preventDefault();
    e.stopPropagation();
    const shell = document.getElementById('canvas-shell');
    const sr = shell ? shell.getBoundingClientRect() : { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };
    window.dispatchEvent(new CustomEvent('flick:inspiration-at', {
      detail: {
        screenX: Math.min(Math.max(lastMouse.x || (sr.left + sr.width * 0.5), sr.left + 80), sr.right - 80),
        screenY: Math.min(Math.max(lastMouse.y || (sr.top + sr.height * 0.4), sr.top + 80), sr.bottom - 80),
      },
    }));
    return;
  }
  const t = e.target;
  if (isNoteTa(t)) {
    e.stopPropagation();
    const ta = t;
    setTimeout(() => {
      if (isOpen) return;
      const caret = ta.selectionStart || 0;
      const val = ta.value || '';
      const before = val.slice(0, caret);
      const m = before.match(/(?:^|[\s(])@([^\s@]{0,32})$/);
      if (!m) return;
      openCanvasAtAssetPicker({
        mode: 'note', ta, query: m[1], caret,
        screenX: null, screenY: null,
      });
    }, 0);
    return;
  }
  if (isTypingEl(t)) return;
  if (t && t.closest && t.closest('#cv-inspector, #cv-imgpanel, #cv-genpanel, #cv-vidpanel, #cv-video-panel, .as-drawer, .exm-pop, [data-pod-ui]')) return;

  e.preventDefault();
  e.stopPropagation();
  const shell = document.getElementById('canvas-shell');
  const sr = shell ? shell.getBoundingClientRect() : { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };
  openCanvasAtAssetPicker({
    screenX: Math.min(Math.max(lastMouse.x || (sr.left + sr.width * 0.5), sr.left + 80), sr.right - 80),
    screenY: Math.min(Math.max(lastMouse.y || (sr.top + sr.height * 0.4), sr.top + 80), sr.bottom - 80),
  });
}

const lastMouse = { x: null, y: null };
document.addEventListener('mousemove', e => {
  lastMouse.x = e.clientX;
  lastMouse.y = e.clientY;
}, { passive: true });

export function initCanvasAtPicker() {
  if (initialized) return;
  initialized = true;
  ensurePop();
}

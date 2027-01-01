import { api, esc, icon, toast, openModal, closeModal, mediaUrl, debounce, readFileAsB64 } from './api.js';
import { S } from './state.js';
import { CV, isCanvasSurfaceTab } from './cv_util.js';
import { showExtMenu, downloadUrl } from './ui_ext.js';
import { openSendToSceneModal, payloadsFromDrawerAssets, saveTakeIdToProjectAssets } from './scene_reuse.js';

let drawerOpen = false;
let drawerEl = null;
let items = [];
let folders = [];
let selectedIds = new Set();
let lastClickedAssetId = '';

let folderSel = '__all__';
let filter = 'all';
let kindFilter = '';
let searchQuery = '';
let viewMode = 'gallery';
try { viewMode = localStorage.getItem('assetsViewMode') === 'list' ? 'list' : 'gallery'; } catch {}

let newFolderOpen = false;
let uploadStatusText = '';
let loadingList = false;
let drawerProjectId = '';
let uploadTargetFolderId = '';
let placeTargetSceneId = '';
let drawerKeepTimer = null;
let loadSeq = 0;

const STANDARD_FOLDER_NAMES = ['Uploads', 'Character Sheets', 'Faces & Character Refs', 'Costumes', 'Props', 'Audio', 'Exports'];

function isSystemFolderRow(f) {
  return !!f && (String(f.id || '').startsWith('afld_sys_') || STANDARD_FOLDER_NAMES.includes(f.name));
}

function stdFolderRank(name) {
  const i = STANDARD_FOLDER_NAMES.indexOf(name);
  return i >= 0 ? i : 100;
}

function sortedLibraryFolders() {
  return (folders || []).slice().sort((a, b) => {
    const as = isSystemFolderRow(a), bs = isSystemFolderRow(b);
    if (as !== bs) return as ? -1 : 1;
    if (as && bs) {
      const ra = stdFolderRank(a.name), rb = stdFolderRank(b.name);
      if (ra !== rb) return ra - rb;
    }
    return String(a.name || '').localeCompare(String(b.name || ''));
  });
}

export function projectFolderPreview(projectName, projectId) {
  const low = String(projectName || 'film').toLowerCase();
  let slug = low.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32).replace(/-+$/g, '');
  if (!slug) slug = 'item';
  const cleanId = String(projectId || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const suffix = cleanId ? cleanId.slice(-4) : 'item';
  return `${slug}_${suffix}`;
}

export async function uploadAssetToLibrary(file, opts = {}) {
  if (!file) throw new Error('No file chosen');
  const dataB64 = await readFileAsB64(file);
  const asset = await api('/api/v1/assets/upload', 'POST', {
    project_id: opts.projectId || S.projectId || '',
    filename: file.name || 'upload.png',
    data_b64: dataB64,
    kind: 'auto',
    folder_id: opts.folderId || '',
  });
  const assetPath = (asset && asset.asset_path) || (asset && asset.asset && asset.asset.asset_path) || '';
  if (!assetPath) throw new Error('Upload returned no asset_path');
  return { asset, id: asset && asset.id || '', assetPath, path: assetPath, url: assetPath };
}

function classifyAssetForStandardFolder(a) {
  const k = String(a.kind || '').toLowerCase();
  const mime = String(a.mime || '').toLowerCase();
  const nm = String(a.name || '').toLowerCase();
  const hay = `${nm} ${String(a.asset_path || '').toLowerCase()}`;
  if (k === 'audio' || mime.startsWith('audio')) return 'Audio';
  if (nm.includes('3-panel') || nm.includes('sheet') || nm.includes('turnaround')) return 'Character Sheets';
  if (/face|headshot|expression|portrait/.test(hay)) return 'Faces & Character Refs';
  if (/costume|outfit|wardrobe/.test(hay)) return 'Costumes';
  if (k.includes('prop') || nm.includes('prop')) return 'Props';
  return '';
}

async function autoOrganizeUnfiledAssets(btn) {
  if (!S.projectId) return;
  if (btn) { btn.disabled = true; btn.textContent = 'Organizing…'; }
  try {
    const res = await api(`/api/v1/assets?project_id=${encodeURIComponent(S.projectId)}&filter=all`);
    const allAssets = Array.isArray(res) ? res : ((res && res.items) || []);
    const freshFolders = await api(`/api/v1/projects/${encodeURIComponent(S.projectId)}/folders`).catch(() => folders);
    const folderList = Array.isArray(freshFolders) ? freshFolders : ((freshFolders && freshFolders.items) || folders || []);
    const ensureFolder = async name => {
      let f = folderList.find(x => x.name === name) || folders.find(x => x.name === name);
      if (!f) {
        f = await api(`/api/v1/projects/${S.projectId}/folders`, 'POST', { name });
        folderList.push(f);
      }
      return f.id;
    };
    const unfiled = allAssets.filter(a => a && !a.isTake && !a.folder_id);
    const moves = [];
    for (const a of unfiled) {
      const targetName = classifyAssetForStandardFolder(a);
      if (targetName) moves.push({ asset: a, targetName });
    }
    const targetIds = new Map();
    for (const name of STANDARD_FOLDER_NAMES) {
      if (!moves.some(m => m.targetName === name)) continue;
      targetIds.set(name, await ensureFolder(name));
    }
    let moved = 0;
    for (let i = 0; i < moves.length; i += 4) {
      const batch = moves.slice(i, i + 4);
      const results = await Promise.all(batch.map(async m => {
        const fid = targetIds.get(m.targetName);
        if (!fid) return false;
        try {
          await api(`/api/v1/assets/${encodeURIComponent(m.asset.id)}`, 'PATCH', { folder_id: fid });
          return true;
        } catch (e) { return false; }
      }));
      moved += results.filter(Boolean).length;
    }
    const fl = await api(`/api/v1/projects/${encodeURIComponent(S.projectId)}/folders`).catch(() => null);
    if (Array.isArray(fl)) folders = fl;
    await loadAssets({ keepScroll: true });
    renderFoldersCol();
    toast(`Organized ${moved} assets into film folders`);
  } catch (e) {
    toast(e.message || 'Could not organize folders', true);
    renderFoldersCol();
  }
}

function scenesList() {
  return (S.sceneTiles || []).map(t => (t && t.row) ? t.row : t).filter(Boolean);
}

function resetForProjectIfNeeded() {
  const pid = S.projectId || '';
  if (pid !== drawerProjectId) {
    drawerProjectId = pid;
    items = [];
    folders = [];
    selectedIds = new Set();
    folderSel = '__all__';
    filter = 'all';
    kindFilter = '';
    searchQuery = '';
    newFolderOpen = false;
    uploadTargetFolderId = '';
    placeTargetSceneId = '';
    const inp = document.getElementById('as-search-inp');
    if (inp) inp.value = '';
  }
}

function currentQueryParams() {
  let folder_id = '';
  let f = filter;
  if (folderSel === '__ungrouped__') f = 'ungrouped';
  else if (folderSel !== '__all__') folder_id = folderSel;
  return `project_id=${encodeURIComponent(S.projectId || '')}&folder_id=${encodeURIComponent(folder_id)}&filter=${encodeURIComponent(f)}&q=${encodeURIComponent(searchQuery)}&kind=${encodeURIComponent(kindFilter)}`;
}

export function isAssetsDrawerOpen() { return drawerOpen; }

export function toggleAssetsDrawer(force) {
  const next = typeof force === 'boolean' ? force : !drawerOpen;
  if (next) openAssetsDrawer();
  else closeAssetsDrawer();
}

export function openAssetsDrawer() {
  resetForProjectIfNeeded();
  drawerOpen = true;
  ensureDrawerElement();
  mountDrawerInRightHost();
  if (!drawerKeepTimer) drawerKeepTimer = setInterval(() => { if (drawerOpen) mountDrawerInRightHost(); }, 900);
  renderFiltersRow();
  renderDrawerLists();
  loadAssets();
}

export function closeAssetsDrawer() {
  drawerOpen = false;
  if (drawerEl) drawerEl.style.display = 'none';
  if (drawerKeepTimer) { clearInterval(drawerKeepTimer); drawerKeepTimer = null; }
}

function ensureDrawerElement() {
  if (drawerEl && document.contains(drawerEl)) {
    drawerEl.style.display = '';
    return drawerEl;
  }
  const existing = document.getElementById('cv-assets-drawer');
  if (existing) drawerEl = existing;
  else {
    drawerEl = document.createElement('aside');
    drawerEl.id = 'cv-assets-drawer';
    drawerEl.className = 'as-drawer';
  }
  drawerEl.style.display = '';
  drawerEl.innerHTML = `
    <div class="as-head">
      <div class="as-title">${icon('folder', 15)} Assets</div>
      <button type="button" class="as-icon-btn" id="as-close-btn" title="Close assets (Esc)">×</button>
    </div>
    <div class="as-search-row">
      <input class="as-inp" id="as-search-inp" type="search" placeholder="Search assets…" autocomplete="off">
      <button type="button" class="as-btn as-btn-light" id="as-upload-btn" title="Upload images, videos or audio">Upload</button>
      <input type="file" id="as-file-inp" multiple accept="image/*,video/*,audio/*" style="display:none">
    </div>
    <div class="as-filters" id="as-filter-pills"></div>
    <div class="as-body-split">
      <div class="as-folders-col" id="as-folders-col"></div>
      <div class="as-main-col">
        <div class="as-toolbar" id="as-toolbar"></div>
        <div class="as-grid-wrap" id="as-grid-wrap"></div>
      </div>
    </div>
    <div class="as-selection-bar" id="as-selection-bar" style="display:none"></div>
    <div class="as-status-bar" id="as-status-bar"></div>
  `;
  bindDrawerShellEvents();
  mountDrawerInRightHost();
  const searchInp = document.getElementById('as-search-inp');
  if (searchInp) searchInp.value = searchQuery;
  return drawerEl;
}

function mountDrawerInRightHost() {
  if (!drawerEl) return;
  const shell = isCanvasSurfaceTab() ? document.getElementById('canvas-shell') : null;
  if (shell) {
    if (drawerEl.parentElement !== shell) shell.appendChild(drawerEl);
    drawerEl.classList.add('as-docked');
    drawerEl.classList.remove('as-overlay');
    if (drawerOpen) drawerEl.style.display = '';
  } else if (!isCanvasSurfaceTab()) {
    drawerEl.style.display = 'none';
  } else {
    if (drawerEl.parentElement !== document.body) document.body.appendChild(drawerEl);
    drawerEl.classList.remove('as-docked');
    drawerEl.classList.add('as-overlay');
  }
}

function renderFiltersRow() {
  const el = document.getElementById('as-filter-pills');
  if (!el) return;
  const isGen = folderSel === '__generated__';
  const pills = isGen ? [['all', 'All generated']] : [['all', 'All'], ['favorites', 'Favorites'], ['saved', 'Saved'], ['archived', 'Archived']];
  el.innerHTML = `${pills.map(([k, lbl]) => `<button type="button" class="as-pill ${filter === k ? 'active' : ''}" data-as-filter="${k}">${lbl}</button>`).join('')}
    <select class="as-sel" id="as-kind-sel" title="Filter by asset kind">
      <option value="" ${kindFilter === '' ? 'selected' : ''}>All kinds</option>
      <option value="image" ${kindFilter === 'image' ? 'selected' : ''}>Images</option>
      <option value="video" ${kindFilter === 'video' ? 'selected' : ''}>Video</option>
      <option value="audio" ${kindFilter === 'audio' ? 'selected' : ''}>Audio</option>
    </select>`;
}

async function loadAssets(opts = {}) {
  if (!drawerOpen || !S.projectId) return;
  const seq = ++loadSeq;
  loadingList = true;
  if (!opts.keepScroll) renderStatus('Loading…');
  try {
    if (folderSel === '__generated__') {
      const raw = await api(`/api/v1/projects/${encodeURIComponent(S.projectId)}/assets`);
      if (seq !== loadSeq) return;
      const rawList = Array.isArray(raw) ? raw : [];
      if (!folders.length) {
        const fl = await api(`/api/v1/projects/${encodeURIComponent(S.projectId)}/folders`).catch(() => []);
        folders = Array.isArray(fl) ? fl : ((fl && fl.items) || []);
      }
      const qLow = String(searchQuery || '').toLowerCase();
      const mapped = [];
      for (const t of rawList) {
        if (!t || !t.asset_path) continue;
        const kind = (t.kind === 'video' || /\.(mp4|webm|mov)$/i.test(t.asset_path)) ? 'video' : (t.kind === 'audio' || /\.(wav|mp3|m4a)$/i.test(t.asset_path)) ? 'audio' : 'image';
        if (kindFilter && kind !== kindFilter) continue;
        let label = String(t.label || '').trim();
        if (!label || label.startsWith('tk_')) label = String(t.prompt || '').trim().slice(0, 56) || `Generated ${kind}`;
        if (qLow && !(label.toLowerCase().includes(qLow) || String(t.prompt || '').toLowerCase().includes(qLow) || String(t.model || '').toLowerCase().includes(qLow))) continue;
        const te = CV.takeExtras && CV.takeExtras.get ? CV.takeExtras.get(t.id) : null;
        mapped.push({
          isTake: true, takeId: t.id, id: t.id,
          nodeKind: kind === 'video' ? 'gen_video' : kind === 'audio' ? 'gen_audio' : 'gen_frame',
          kind, name: label, asset_path: t.asset_path, thumb_path: t.thumb_path || '',
          width: te ? te.width : 0, height: te ? te.height : 0, duration_ms: t.duration_ms || 0,
          model: t.model || '', size_bytes: 0, peaks_json: '[]',
          folder_id: '', favorite: 0, saved: 0, archived: 0,
        });
      }
      items = mapped;
      const visible = new Set(items.map(a => a.id));
      selectedIds = new Set(Array.from(selectedIds).filter(id => visible.has(id)));
      renderDrawerLists();
      renderStatus(uploadStatusText || '');
      return;
    }
    const res = await api(`/api/v1/assets?${currentQueryParams()}`);
    if (seq !== loadSeq) return;
    items = Array.isArray(res?.items) ? res.items : [];
    folders = Array.isArray(res?.folders) ? res.folders : [];
    const visible = new Set(items.map(a => a.id));
    selectedIds = new Set(Array.from(selectedIds).filter(id => visible.has(id)));
    renderDrawerLists();
    renderStatus(uploadStatusText || '');
  } catch (e) {
    if (seq !== loadSeq) return;
    renderStatus(e.message || 'Could not load assets');
    toast(e.message, true);
  } finally {
    if (seq === loadSeq) loadingList = false;
  }
}

function renderDrawerLists() {
  renderFoldersCol();
  renderToolbar();
  renderGrid();
  renderSelectionBar();
}

function renderFoldersCol() {
  const col = document.getElementById('as-folders-col');
  if (!col) return;
  const folderIcon = icon('folder', 13);
  const projName = (S.bundle && S.bundle.project && S.bundle.project.name) || 'film';
  const folderPath = `data/media/projects/${projectFolderPreview(projName, S.projectId)}/`;
  const orderedFolders = sortedLibraryFolders();
  const folderRowHtml = f => {
    const sysOwned = String(f.id || '').startsWith('afld_sys_');
    return `<div class="as-folder-wrap ${folderSel === f.id ? 'active' : ''}">
      <button type="button" class="as-folder-row ${folderSel === f.id ? 'active' : ''}" data-as-folder="${esc(f.id)}" title="${esc(f.name)}${sysOwned ? ' (standard film folder)' : ''}">
        <span class="as-f-ic">${folderIcon}</span><span class="as-f-name">${esc(f.name)}</span>
      </button>
      ${sysOwned ? '' : `<button type="button" class="as-f-more" data-as-folder-more="${esc(f.id)}" title="Folder options">⋯</button>`}
    </div>`;
  };
  col.innerHTML = `
    <div class="as-col-label">Library</div>
    <div class="as-folder-path muted" title="${esc(folderPath)}" style="font-size:10px;line-height:1.35;padding:0 8px 6px;color:#6b7280;word-break:break-all">Film folder: ${esc(folderPath)}</div>
    <button type="button" class="as-folder-row ${folderSel === '__all__' ? 'active' : ''}" data-as-folder="__all__">
      <span class="as-f-ic">${icon('grid', 12)}</span><span class="as-f-name">All assets</span>
    </button>
    <button type="button" class="as-folder-row ${folderSel === '__generated__' ? 'active' : ''}" data-as-folder="__generated__" title="All images, videos & audio generated in this project (from every scene)">
      <span class="as-f-ic">${icon('spark', 12)}</span><span class="as-f-name">Generated</span>
    </button>
    ${orderedFolders.map(folderRowHtml).join('')}
    <button type="button" class="as-folder-row ${folderSel === '__ungrouped__' ? 'active' : ''}" data-as-folder="__ungrouped__">
      <span class="as-f-ic">${folderIcon}</span><span class="as-f-name">Ungrouped</span>
    </button>
    <button type="button" class="as-btn as-btn-light as-btn-xs" id="as-auto-organize-btn" style="margin:8px 6px 4px;width:calc(100% - 12px);font-size:10.5px" title="File ungrouped library assets into Character Sheets, Faces, Costumes, Props and Audio folders">Auto-organize folders</button>
    ${newFolderOpen ? `<div class="as-new-folder-box">
      <input class="as-inp" id="as-new-folder-inp" placeholder="Folder name" maxlength="80">
      <div style="display:flex;gap:4px;margin-top:5px">
        <button type="button" class="as-btn as-btn-light as-btn-xs" id="as-new-folder-save">Add</button>
        <button type="button" class="as-btn as-btn-dark as-btn-xs" id="as-new-folder-cancel">Cancel</button>
      </div>
    </div>` : `<button type="button" class="as-new-folder-btn" id="as-new-folder-btn">${icon('plus', 12)} New folder</button>`}
  `;
  if (newFolderOpen) {
    const inp = document.getElementById('as-new-folder-inp');
    if (inp) setTimeout(() => inp.focus(), 20);
  }
}

function renderToolbar() {
  const tb = document.getElementById('as-toolbar');
  if (!tb) return;
  tb.innerHTML = `
    <span class="as-count">${loadingList ? 'Loading…' : `${items.length} item${items.length === 1 ? '' : 's'}`}</span>
    <div class="as-toolbar-btns">
      <select class="as-sel" id="as-place-target-sel" title="Target scene canvas where + / double-click places items" style="max-width:130px;font-size:11px">
        <option value="">Place: Current scene</option>
        ${scenesList().slice().sort((a, b) => (a.ord || 0) - (b.ord || 0)).map(s => `<option value="${esc(s.id)}" ${placeTargetSceneId === s.id ? 'selected' : ''}>To: Sc ${esc(String(s.scene_num || ''))}</option>`).join('')}
      </select>
      ${selectedIds.size ? `<button type="button" class="as-btn as-btn-accent as-btn-xs" id="as-add-sel-btn" title="Place selected items on target scene canvas">+ Add (${selectedIds.size})</button>` : ''}
      <button type="button" class="as-view-btn ${viewMode === 'gallery' ? 'active' : ''}" data-as-view="gallery" title="Gallery view">${icon('grid', 13)}</button>
      <button type="button" class="as-view-btn ${viewMode === 'list' ? 'active' : ''}" data-as-view="list" title="List view">${icon('layers', 13)}</button>
    </div>`;
}

function fmtBytes(b) {
  if (!b) return '';
  if (b < 1024) return `${b} B`;
  if (b < 1048576) return `${(b / 1024).toFixed(0)} KB`;
  return `${(b / 1048576).toFixed(1)} MB`;
}

function fmtDurShort(ms) {
  const s = Math.max(0, Math.round((ms || 0) / 1000));
  const m = Math.floor(s / 60), r = s % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
}

function waveformHtml(peaksJson) {
  let arr = [];
  try { const p = JSON.parse(peaksJson || '[]'); if (Array.isArray(p)) arr = p.map(Number); } catch {}
  const amps = [];
  if (arr.length >= 4 && arr.length % 2 === 0) {
    for (let i = 0; i < arr.length; i += 2) amps.push(Math.abs((arr[i + 1] || 0) - (arr[i] || 0)) / 2);
  } else if (arr.length) {
    arr.forEach(v => amps.push(Math.abs(v)));
  }
  if (!amps.length) return `<div class="as-audio-fallback">${icon('audio', 26)}</div>`;
  const max = Math.max(1, ...amps);
  const barCount = 44;
  const step = Math.max(1, Math.floor(amps.length / barCount));
  const bars = [];
  for (let i = 0; i < amps.length && bars.length < barCount; i += step) {
    const h = Math.max(6, Math.min(96, Math.round((amps[i] / max) * 100)));
    bars.push(`<i style="height:${h}%"></i>`);
  }
  return `<div class="as-wave">${bars.join('')}</div>`;
}

function assetThumbInner(a) {
  const kind = a.kind || 'image';
  const thumb = a.thumb_path || '';
  if (kind === 'audio') return waveformHtml(a.peaks_json);
  if (thumb) return `<img src="${esc(mediaUrl(thumb))}" alt="" loading="lazy">`;
  if (kind === 'image' && a.asset_path) return `<img src="${esc(mediaUrl(a.asset_path))}" alt="" loading="lazy">`;
  return `<span class="as-kind-glyph">${icon(kind === 'video' ? 'video' : 'image', 24)}</span>`;
}

function assetMetaLine(a) {
  const parts = [a.kind === 'video' ? 'Video' : a.kind === 'audio' ? 'Audio' : 'Image'];
  if (a.kind === 'audio' || a.kind === 'video') {
    if (a.duration_ms) parts.push(fmtDurShort(a.duration_ms));
  } else if (a.width && a.height) parts.push(`${a.width}×${a.height}`);
  if (a.size_bytes) parts.push(fmtBytes(a.size_bytes));
  return parts.join(' · ');
}

function renderGrid() {
  const wrap = document.getElementById('as-grid-wrap');
  if (!wrap) return;
  const st = wrap.scrollTop;
  if (!items.length) {
    wrap.innerHTML = `<div class="as-empty">
      <div style="margin-bottom:8px">${icon('image', 28)}</div>
      <div>${loadingList ? 'Loading assets…' : folderSel === '__generated__' ? 'No generated media matches this view' : filter === 'archived' ? 'No archived assets' : 'No assets here yet'}</div>
      <div style="font-size:11px;opacity:0.7;margin-top:6px">${folderSel === '__generated__' ? 'Images, videos and audio generated on any scene canvas appear here automatically. Use + or drag onto a canvas to reuse.' : 'Upload reference images, video or audio — or open Generated to reuse takes from any scene.'}</div>
    </div>`;
    return;
  }
  if (viewMode === 'list') {
    wrap.className = 'as-grid-wrap as-list-wrap';
    wrap.innerHTML = items.map(a => `<div class="as-row ${selectedIds.has(a.id) ? 'selected' : ''}" data-asset-card="${esc(a.id)}" draggable="true" title="${esc(a.name)}">
      <span class="as-row-thumb">${assetThumbInner(a)}</span>
      <span class="as-row-main"><span class="as-card-name">${esc(a.name || 'Untitled')}</span><span class="as-row-meta">${esc(assetMetaLine(a))}</span></span>
      ${a.isTake ? '' : `<button type="button" class="as-star ${a.favorite ? 'on' : ''}" data-as-fav="${esc(a.id)}" title="${a.favorite ? 'Unfavorite' : 'Favorite'}">${a.favorite ? '★' : '☆'}</button>`}
      <button type="button" class="as-mini-btn" data-as-place="${esc(a.id)}" title="Add to canvas">+</button>
      <button type="button" class="as-mini-btn" data-as-more="${esc(a.id)}" title="More options">⋯</button>
    </div>`).join('');
  } else {
    wrap.className = 'as-grid-wrap as-gallery-wrap';
    wrap.innerHTML = items.map(a => {
      const kind = a.kind || 'image';
      return `<div class="as-card ${selectedIds.has(a.id) ? 'selected' : ''}" data-asset-card="${esc(a.id)}" draggable="true" title="${esc(a.name)} — double-click to add to canvas">
        <div class="as-thumb as-thumb-${esc(kind)}">
          ${assetThumbInner(a)}
          ${kind === 'video' && a.duration_ms ? `<span class="as-dur-badge">▷ ${esc(fmtDurShort(a.duration_ms))}</span>` : ''}
          ${kind === 'audio' && a.duration_ms ? `<span class="as-dur-badge">${esc(fmtDurShort(a.duration_ms))}</span>` : ''}
          ${a.saved && !a.isTake ? `<span class="as-saved-tag" title="Saved asset">Saved</span>` : ''}
          ${a.isTake ? `<span class="as-saved-tag" title="Generated take">Gen</span>` : `<button type="button" class="as-fav-btn ${a.favorite ? 'on' : ''}" data-as-fav="${esc(a.id)}" title="${a.favorite ? 'Unfavorite' : 'Add to favorites'}">${a.favorite ? '★' : '☆'}</button>`}
        </div>
        <div class="as-card-foot">
          <div class="as-card-name" title="${esc(a.name)}">${esc(a.name || 'Untitled')}</div>
          <div class="as-card-actions">
            <button type="button" class="as-mini-btn" data-as-place="${esc(a.id)}" title="Add to canvas">+</button>
            <button type="button" class="as-mini-btn" data-as-more="${esc(a.id)}" title="More options">⋯</button>
          </div>
        </div>
      </div>`;
    }).join('');
  }
  wrap.scrollTop = st;
}

function renderSelectionBar() {
  const bar = document.getElementById('as-selection-bar');
  if (!bar) return;
  if (!selectedIds.size) { bar.style.display = 'none'; bar.innerHTML = ''; return; }
  bar.style.display = 'flex';
  bar.innerHTML = `
    <span class="as-sel-count">${selectedIds.size} selected</span>
    <button type="button" class="as-btn as-btn-light as-btn-xs" data-as-add-canvas="1">${icon('plus', 11)} Add to canvas</button>
    <button type="button" class="as-btn as-btn-light as-btn-xs" data-as-send-sel="1">Send to scene…</button>
    ${folderSel === '__generated__' ? '' : '<button type="button" class="as-btn as-btn-dark as-btn-xs" data-as-mv-folder="1">Move to folder</button>'}
    <button type="button" class="as-icon-btn" data-as-clear-sel="1" title="Clear selection">×</button>`;
}

function renderStatus(text) {
  const el = document.getElementById('as-status-bar');
  if (el) { el.textContent = text || ''; el.style.display = text ? 'block' : 'none'; }
}

function bindDrawerShellEvents() {
  if (!drawerEl || drawerEl.dataset.bound === '1') return;
  drawerEl.dataset.bound = '1';

  const searchInp = drawerEl.querySelector('#as-search-inp');
  if (searchInp) searchInp.addEventListener('input', debounce(() => {
    searchQuery = searchInp.value.trim();
    loadAssets({ keepScroll: true });
  }, 250));

  drawerEl.addEventListener('change', e => {
    if (e.target && e.target.id === 'as-place-target-sel') {
      placeTargetSceneId = e.target.value || '';
      return;
    }
    if (e.target && e.target.id === 'as-kind-sel') {
      kindFilter = e.target.value;
      loadAssets({ keepScroll: true });
    }
  });

  drawerEl.addEventListener('click', async (e) => {
    const closeBtn = e.target.closest('#as-close-btn');
    if (closeBtn) { e.stopPropagation(); closeAssetsDrawer(); return; }

    const uplBtn = e.target.closest('#as-upload-btn');
    if (uplBtn) {
      uploadTargetFolderId = (folderSel !== '__all__' && folderSel !== '__ungrouped__') ? folderSel : '';
      const fi = document.getElementById('as-file-inp');
      if (fi) fi.click();
      return;
    }

    const filt = e.target.closest('[data-as-filter]');
    if (filt) {
      filter = filt.dataset.asFilter;
      if (folderSel === '__ungrouped__' && filter !== 'ungrouped') folderSel = '__all__';
      if (folderSel === '__ungrouped__' && filter === 'ungrouped') filter = 'all';
      renderFiltersRow();
      loadAssets({ keepScroll: true });
      return;
    }

    if (e.target.closest('#as-auto-organize-btn')) {
      await autoOrganizeUnfiledAssets(document.getElementById('as-auto-organize-btn'));
      return;
    }

    const fmore = e.target.closest('[data-as-folder-more]');
    if (fmore) {
      e.stopPropagation();
      const fid = fmore.dataset.asFolderMore;
      const f = folders.find(x => x.id === fid);
      if (!f || String(f.id).startsWith('afld_sys_')) return;
      const r = fmore.getBoundingClientRect();
      showExtMenu(r.right + 4, r.top, [
        { label: 'Upload into this folder', icon: 'download', action: () => {
          uploadTargetFolderId = fid;
          document.getElementById('as-file-inp')?.click();
        } },
        { label: 'Rename folder', icon: 'pen', action: () => openFolderNameModal(f, false) },
        { label: 'Delete folder (assets move to Ungrouped)', icon: 'x', danger: true, action: () => deleteFolderAction(f) },
      ]);
      return;
    }

    const frow = e.target.closest('[data-as-folder]');
    if (frow) {
      folderSel = frow.dataset.asFolder;
      if (folderSel === '__ungrouped__' || folderSel === '__generated__') filter = 'all';
      else if (filter === 'ungrouped') filter = 'all';
      selectedIds.clear();
      renderFiltersRow();
      renderDrawerLists();
      loadAssets({ keepScroll: true });
      return;
    }

    if (e.target.closest('#as-new-folder-btn')) {
      newFolderOpen = true;
      renderFoldersCol();
      return;
    }
    if (e.target.closest('#as-new-folder-cancel')) {
      newFolderOpen = false;
      renderFoldersCol();
      return;
    }
    if (e.target.closest('#as-new-folder-save')) { createFolderFromInput(); return; }

    const vbtn = e.target.closest('[data-as-view]');
    if (vbtn) {
      viewMode = vbtn.dataset.asView === 'list' ? 'list' : 'gallery';
      try { localStorage.setItem('assetsViewMode', viewMode); } catch {}
      renderToolbar();
      renderGrid();
      return;
    }

    const favBtn = e.target.closest('[data-as-fav]');
    if (favBtn) {
      e.stopPropagation();
      const a = items.find(x => x.id === favBtn.dataset.asFav);
      if (!a) return;
      try {
        const updated = await api(`/api/v1/assets/${a.id}`, 'PATCH', { favorite: a.favorite ? 0 : 1 });
        if (filter === 'favorites' && !updated.favorite) await loadAssets({ keepScroll: true });
        else { items = items.map(x => x.id === updated.id ? updated : x); renderGrid(); }
      } catch (err) { toast(err.message, true); }
      return;
    }

    const placeBtn = e.target.closest('[data-as-place]');
    if (placeBtn) {
      e.stopPropagation();
      const a = items.find(x => x.id === placeBtn.dataset.asPlace);
      if (a) await placeAssetsOnCanvas([a]);
      return;
    }

    const moreBtn = e.target.closest('[data-as-more]');
    if (moreBtn) {
      e.stopPropagation();
      const a = items.find(x => x.id === moreBtn.dataset.asMore);
      if (!a) return;
      const r = moreBtn.getBoundingClientRect();
      openAssetMenu(a, r.left - 180, r.bottom + 4);
      return;
    }

    if (e.target.closest('#as-add-sel-btn') || e.target.closest('[data-as-add-canvas]')) {
      const list = items.filter(a => selectedIds.has(a.id));
      if (list.length) await placeAssetsOnCanvas(list);
      return;
    }
    if (e.target.closest('[data-as-send-sel]')) {
      const list = items.filter(a => selectedIds.has(a.id));
      if (list.length) openSendToSceneModal(payloadsFromDrawerAssets(list));
      return;
    }
    if (e.target.closest('[data-as-mv-folder]')) {
      const r = e.target.closest('[data-as-mv-folder]').getBoundingClientRect();
      showExtMenu(r.left, Math.max(8, r.top - (folders.length + 2) * 34), moveToFolderMenuItems(Array.from(selectedIds)));
      return;
    }
    if (e.target.closest('[data-as-clear-sel]')) {
      selectedIds.clear();
      renderGrid(); renderToolbar(); renderSelectionBar();
      return;
    }

    const card = e.target.closest('[data-asset-card]');
    if (card) {
      const id = card.dataset.assetCard;
      if (e.shiftKey && lastClickedAssetId && items.some(x => x.id === lastClickedAssetId)) {
        const i1 = items.findIndex(x => x.id === lastClickedAssetId);
        const i2 = items.findIndex(x => x.id === id);
        const [lo, hi] = i1 < i2 ? [i1, i2] : [i2, i1];
        for (let i = lo; i <= hi; i++) selectedIds.add(items[i].id);
      } else if (e.ctrlKey || e.metaKey) {
        if (selectedIds.has(id)) selectedIds.delete(id); else selectedIds.add(id);
        lastClickedAssetId = id;
      } else {
        if (selectedIds.size === 1 && selectedIds.has(id)) selectedIds.clear();
        else { selectedIds = new Set([id]); lastClickedAssetId = id; }
      }
      renderGrid(); renderToolbar(); renderSelectionBar();
    }
  });

  drawerEl.addEventListener('dblclick', async (e) => {
    const card = e.target.closest('[data-asset-card]');
    if (!card || e.target.closest('button')) return;
    const a = items.find(x => x.id === card.dataset.assetCard);
    if (a) await placeAssetsOnCanvas([a]);
  });

  drawerEl.addEventListener('keydown', e => {
    if (e.target && e.target.id === 'as-new-folder-inp') {
      if (e.key === 'Enter') { e.preventDefault(); createFolderFromInput(); }
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); newFolderOpen = false; renderFoldersCol(); }
    }
  });

  drawerEl.addEventListener('dragstart', e => {
    const card = e.target.closest('[data-asset-card]');
    if (!card || !e.dataTransfer) return;
    const id = card.dataset.assetCard;
    e.dataTransfer.setData('application/x-flick-asset', id);
    const ids = selectedIds.has(id) && selectedIds.size > 1 ? Array.from(selectedIds) : [id];
    e.dataTransfer.setData('application/x-flick-assets', JSON.stringify(ids));
    e.dataTransfer.effectAllowed = 'copy';
  });

  const fileInp = drawerEl.querySelector('#as-file-inp');
  if (fileInp) fileInp.addEventListener('change', () => handleAssetFilesSelected(fileInp));
}

async function createFolderFromInput() {
  const inp = document.getElementById('as-new-folder-inp');
  const name = inp ? inp.value.trim() : '';
  if (!name) { toast('Enter a folder name', true); return; }
  try {
    const f = await api(`/api/v1/projects/${S.projectId}/folders`, 'POST', { name });
    newFolderOpen = false;
    folderSel = f.id;
    filter = 'all';
    renderFiltersRow();
    await loadAssets();
    toast(`Created folder “${name}”`);
  } catch (e) { toast(e.message, true); }
}

function openFolderNameModal(folder, isNew) {
  if (!isNew && folder && String(folder.id).startsWith('afld_sys_')) { toast('Standard film folders cannot be renamed', true); return; }
  openModal(isNew ? 'New folder' : 'Rename folder', `
    <input class="inp" id="as-folder-name-inp" maxlength="80" value="${esc(folder ? folder.name : '')}" placeholder="Folder name" style="width:100%">
  `, `<button class="btn ghost" id="as-fn-cancel">Cancel</button><button class="btn primary sh-btn-dark" id="as-fn-ok">${isNew ? 'Create' : 'Save'}</button>`, 'sh-modal flick-light-modal sh-small-modal');
  const inp = document.getElementById('as-folder-name-inp');
  if (inp) setTimeout(() => { inp.focus(); inp.select(); }, 30);
  const cancel = document.getElementById('as-fn-cancel');
  if (cancel) cancel.onclick = () => closeModal();
  const submit = async () => {
    const name = inp ? inp.value.trim() : '';
    if (!name) { toast('Folder name is required', true); return; }
    try {
      if (isNew) await api(`/api/v1/projects/${S.projectId}/folders`, 'POST', { name });
      else await api(`/api/v1/folders/${folder.id}`, 'PATCH', { name });
      closeModal();
      await loadAssets({ keepScroll: true });
      toast(isNew ? 'Folder created' : 'Folder renamed');
    } catch (e) { toast(e.message, true); }
  };
  const ok = document.getElementById('as-fn-ok');
  if (ok) ok.onclick = submit;
  if (inp) inp.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); submit(); } };
}

async function deleteFolderAction(folder) {
  if (folder && String(folder.id).startsWith('afld_sys_')) { toast('Standard film folders cannot be deleted', true); return; }
  if (!confirm(`Delete folder “${folder.name}”? Assets inside are kept and moved to Ungrouped.`)) return;
  try {
    await api(`/api/v1/folders/${folder.id}`, 'DELETE');
    if (folderSel === folder.id) { folderSel = '__all__'; filter = 'all'; }
    renderFiltersRow();
    await loadAssets({ keepScroll: true });
    toast('Folder deleted — its assets were moved to Ungrouped');
  } catch (e) { toast(e.message, true); }
}

function moveToFolderMenuItems(ids) {
  const move = fid => async () => {
    try {
      for (const id of ids) await api(`/api/v1/assets/${id}`, 'PATCH', { folder_id: fid });
      selectedIds.clear();
      await loadAssets({ keepScroll: true });
      toast(`Moved ${ids.length} asset(s)${fid ? ' to folder' : ' to Ungrouped'}`);
    } catch (e) { toast(e.message, true); loadAssets({ keepScroll: true }); }
  };
  return [
    { label: 'Ungrouped', icon: 'folder', action: move('') },
    ...sortedLibraryFolders().map(f => ({ label: f.name, icon: 'folder', action: move(f.id) })),
  ];
}

function openAssetMenu(a, x, y) {
  if (a && a.isTake) {
    showExtMenu(x, y, [
      { label: 'Add to target canvas', icon: 'plus', action: () => placeAssetsOnCanvas([a]) },
      { label: 'Add to another scene…', icon: 'layers', action: () => openSendToSceneModal(payloadsFromDrawerAssets([a])) },
      { label: 'Save to Project Assets', icon: 'folder', subtitle: 'Add to reusable Assets library (no file copy)', action: async () => {
        try { await saveTakeIdToProjectAssets(a.takeId); } catch (err) { toast(err.message || 'Could not save to Assets', true); }
      } },
      { label: 'Download', icon: 'download', action: () => downloadUrl(mediaUrl(a.asset_path), a.name) },
    ]);
    return;
  }
  showExtMenu(x, y, [
    { label: 'Add to canvas', icon: 'plus', action: () => placeAssetsOnCanvas([a]) },
    { label: 'Rename', icon: 'pen', action: () => renameAssetModal(a) },
    { label: 'Move to folder', icon: 'folder', children: moveToFolderMenuItems([a.id]) },
    { label: a.saved ? 'Unsave' : 'Save', icon: 'check', action: () => patchAssetSimple(a, { saved: a.saved ? 0 : 1 }, a.saved ? 'Removed from Saved' : 'Saved') },
    { label: a.favorite ? 'Unfavorite' : 'Favorite', icon: 'sun', action: () => patchAssetSimple(a, { favorite: a.favorite ? 0 : 1 }, '') },
    { label: a.archived ? 'Unarchive' : 'Archive', icon: 'layers', action: () => patchAssetSimple(a, { archived: a.archived ? 0 : 1 }, a.archived ? 'Unarchived' : 'Archived') },
    { label: 'Download', icon: 'download', action: () => downloadUrl(mediaUrl(a.asset_path), a.name) },
    { divider: true },
    { label: 'Delete', icon: 'x', danger: true, action: () => deleteAssetAction(a) },
  ]);
}

async function patchAssetSimple(a, body, msg) {
  try {
    const updated = await api(`/api/v1/assets/${a.id}`, 'PATCH', body);
    const stillMatches =
      (filter !== 'archived' ? !updated.archived : updated.archived) &&
      (filter !== 'favorites' || updated.favorite) &&
      (filter !== 'saved' || updated.saved);
    if (!stillMatches || ((folderSel === '__ungrouped__' || filter === 'ungrouped') && !!updated.folder_id) || (folderSel !== '__all__' && folderSel !== '__ungrouped__' && folderSel !== updated.folder_id)) {
      await loadAssets({ keepScroll: true });
    } else {
      items = items.map(x => x.id === updated.id ? updated : x);
      renderGrid();
    }
    if (msg) toast(msg);
  } catch (e) { toast(e.message, true); }
}

function renameAssetModal(a) {
  openModal('Rename asset', `
    <input class="inp" id="as-asset-name-inp" maxlength="200" value="${esc(a.name || '')}" style="width:100%">
  `, `<button class="btn ghost" id="as-an-cancel">Cancel</button><button class="btn primary sh-btn-dark" id="as-an-ok">Save</button>`, 'sh-modal flick-light-modal sh-small-modal');
  const inp = document.getElementById('as-asset-name-inp');
  if (inp) setTimeout(() => { inp.focus(); inp.select(); }, 30);
  const cancel = document.getElementById('as-an-cancel');
  if (cancel) cancel.onclick = () => closeModal();
  const submit = async () => {
    const name = inp ? inp.value.trim() : '';
    if (!name) { toast('Asset name cannot be empty', true); return; }
    try {
      const updated = await api(`/api/v1/assets/${a.id}`, 'PATCH', { name });
      items = items.map(x => x.id === updated.id ? updated : x);
      closeModal();
      renderGrid();
      toast('Asset renamed');
    } catch (e) { toast(e.message, true); }
  };
  const ok = document.getElementById('as-an-ok');
  if (ok) ok.onclick = submit;
  if (inp) inp.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); submit(); } };
}

async function deleteAssetAction(a) {
  if (!confirm(`Delete “${a.name}” from the Assets library?\n\nThis removes the asset record (and deletes its file from disk if no other asset or take still uses it). Existing canvas nodes referencing the file are left on the canvas.`)) return;
  try {
    await api(`/api/v1/assets/${a.id}`, 'DELETE');
    items = items.filter(x => x.id !== a.id);
    selectedIds.delete(a.id);
    renderDrawerLists();
    toast('Asset deleted');
  } catch (e) { toast(e.message, true, 5000); }
}

async function handleAssetFilesSelected(fileInp) {
  const files = Array.from(fileInp.files || []);
  fileInp.value = '';
  if (!files.length) return;
  let okCount = 0, failCount = 0;
  for (let i = 0; i < files.length; i++) {
    uploadStatusText = `Uploading ${i + 1} of ${files.length}: ${files[i].name}`;
    renderStatus(uploadStatusText);
    try {
      const dataB64 = await readFileAsB64(files[i]);
      await api('/api/v1/assets/upload', 'POST', {
        project_id: S.projectId, filename: files[i].name, data_b64: dataB64,
        kind: 'auto', folder_id: uploadTargetFolderId || '',
      });
      okCount++;
    } catch (err) {
      failCount++;
      toast(`${files[i].name}: ${err.message}`, true, 5000);
    }
  }
  uploadStatusText = '';
  filter = 'all';
  kindFilter = '';
  folderSel = uploadTargetFolderId || '__all__';
  uploadTargetFolderId = '';
  renderFiltersRow();
  await loadAssets();
  renderStatus(failCount ? `Uploaded ${okCount}, failed ${failCount}` : '');
  if (okCount) toast(`Uploaded ${okCount} asset(s) to library`);
}

/* ---------- Placement on canvas ---------- */

async function resolveTargetCanvas() {
  if (!placeTargetSceneId && isCanvasSurfaceTab() && S.canvasData && S.canvasData.canvas && S.canvasData.canvas.id) {
    const cv = S.canvasData.canvas;
    return {
      canvasId: cv.id,
      sceneId: cv.scene_id || S.activeSceneId,
      cam: { x: S.canvasCam?.x ?? (cv.cam_x || 0), y: S.canvasCam?.y ?? (cv.cam_y || 0), zoom: S.canvasCam?.zoom || cv.cam_zoom || 1 },
      onScreen: true,
    };
  }
  let sid = placeTargetSceneId || S.activeSceneId || '';
  if (!sid) {
    const first = scenesList()[0];
    sid = first ? first.id : '';
  }
  if (!sid) { toast('Create a scene first before placing assets on a canvas', true); return null; }
  try {
    const data = await api(`/api/v1/canvases/by-scene/${sid}`);
    const cv = data.canvas || {};
    return {
      canvasId: cv.id,
      sceneId: sid,
      cam: { x: cv.cam_x || 0, y: cv.cam_y || 0, zoom: cv.cam_zoom || 1 },
      onScreen: isCanvasSurfaceTab() && S.activeSceneId === sid,
    };
  } catch (e) { toast(e.message, true); return null; }
}

export async function placeAssetsOnCanvas(assetList, originOverride = null, forceCanvasId = '') {
  if (!assetList.length || !S.projectId) return;
  let target = await resolveTargetCanvas();
  if (!target) return;
  if (forceCanvasId) target = { ...target, canvasId: forceCanvasId };

  const cvs = document.getElementById('scene-canvas-el');
  const cam = target.cam || { x: 0, y: 0, zoom: 1 };
  const z = cam.zoom || 1;
  const w = cvs && target.onScreen ? cvs.clientWidth : 960;
  const h = cvs && target.onScreen ? cvs.clientHeight : 620;
  const baseX = originOverride ? originOverride.x : cam.x + (w / 2) / z - 180;
  const baseY = originOverride ? originOverride.y : cam.y + (h / 2) / z - 120;

  const placed = [];
  const placedImages = [];
  let failures = 0;
  for (let i = 0; i < assetList.length; i++) {
    const a = assetList[i];
    try {
      let node;
      if (a.isTake) {
        const nid = `nd_tk_${Math.random().toString(36).slice(2, 10)}_${i}`;
        const nh = a.kind === 'audio' ? 145 : 280;
        const nkind = a.nodeKind || (a.kind === 'video' ? 'gen_video' : a.kind === 'audio' ? 'gen_audio' : 'gen_frame');
        const br = await api(`/api/v1/canvases/${encodeURIComponent(target.canvasId)}/batch`, 'POST', {
          base_rev: -1,
          ops: [{ op: 'add', id: nid, kind: nkind, ref_id: a.takeId || a.id, title: a.name || 'Generated media', body: '', x: Math.round(baseX + i * 28), y: Math.round(baseY + i * 24), w: 360, h: nh }],
        });
        node = (br.nodes || []).find(n => n.id === nid) || null;
        if (!node) throw new Error('Node placement failed');
      } else {
        node = await api('/api/v1/assets/place-on-canvas', 'POST', {
          canvas_id: target.canvasId, asset_id: a.id,
          x: Math.round(baseX + i * 28), y: Math.round(baseY + i * 24), title: a.name || '',
        });
      }
      placed.push(node);
      if (a.kind === 'image') placedImages.push(node);
    } catch (err) {
      failures++;
      toast(`Could not place ${a.name}: ${err.message}`, true, 4500);
    }
  }

  if (placedImages.length >= 2) {
    try {
      const xs = placed.map(n => Number(n.x) || 0), ys = placed.map(n => Number(n.y) || 0);
      const maxX = Math.max(...placed.map(n => (Number(n.x) || 0) + (Number(n.w) || 360)));
      const maxY = Math.max(...placed.map(n => (Number(n.y) || 0) + (Number(n.h) || 240)));
      const minX = Math.min(...xs), minY = Math.min(...ys);
      await api(`/api/v1/canvases/${target.canvasId}/sections`, 'POST', {
        title: 'Reference Images',
        node_ids: placed.map(n => n.id),
        x: minX - 60, y: minY - 90, w: (maxX - minX) + 120, h: (maxY - minY) + 150,
      });
    } catch (err) {
      toast(`Assets placed, but section grouping failed: ${err.message}`, true, 5000);
    }
  }

  if (S.canvasData && S.canvasData.canvas && S.canvasData.canvas.id === target.canvasId) {
    const byId = new Map((S.canvasData.nodes || []).map(n => [n.id, n]));
    placed.forEach(n => byId.set(n.id, n));
    if (placedImages.length >= 2) {
      try {
        const fresh = await api(`/api/v1/canvases/${target.canvasId}`);
        S.canvasData = fresh;
      } catch { S.canvasData.nodes = Array.from(byId.values()); }
    } else S.canvasData.nodes = Array.from(byId.values());
  }

  window.dispatchEvent(new CustomEvent('flick:refresh-canvas'));
  window.dispatchEvent(new CustomEvent('flick-canvas-redraw'));

  selectedIds.clear();
  if (drawerOpen) renderDrawerLists();

  if (placed.length) {
    if (isCanvasSurfaceTab()) {
      await CV.hooks.loadCanvasData({ quiet: true }).catch(() => {});
      if (CV.hooks.syncAll) CV.hooks.syncAll();
      if (target.sceneId && !String(target.sceneId).startsWith('board:') && target.sceneId !== S.activeSceneId) {
        const scRow = scenesList().find(s => s.id === target.sceneId);
        toast(`Added ${placed.length} item(s) to Scene ${scRow ? scRow.scene_num : ''} canvas`);
      } else {
        toast(`Added ${placed.length} item(s) to canvas`);
      }
    }
  } else if (failures && !placed.length) {
    toast('No assets could be placed on canvas', true);
  }
  return placed;
}

document.addEventListener('dragover', (e) => {
  if (!e.dataTransfer) return;
  const types = Array.from(e.dataTransfer.types || []);
  if (!types.includes('application/x-flick-asset')) return;
  if (e.target.closest('#cv-assets-drawer')) return;
  if (e.target.closest('#scene-canvas-el, #canvas-shell')) {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  }
});

document.addEventListener('drop', async (e) => {
  if (!e.dataTransfer) return;
  const types = Array.from(e.dataTransfer.types || []);
  if (!types.includes('application/x-flick-asset')) return;
  if (e.target.closest('#cv-assets-drawer')) return;
  e.preventDefault();
  e.stopPropagation();
  e.stopImmediatePropagation();

  let ids = [];
  try {
    const raw = e.dataTransfer.getData('application/x-flick-assets');
    if (raw) ids = JSON.parse(raw);
  } catch {}
  if (!ids.length) ids = [e.dataTransfer.getData('application/x-flick-asset')].filter(Boolean);
  if (!ids.length) return;

  let list = items.filter(a => ids.includes(a.id));
  if (list.length < ids.length) {
    const fetched = await Promise.all(ids.map(id => api(`/api/v1/assets/${id}`).catch(() => null)));
    list = fetched.filter(Boolean);
  }
  if (!list.length) return;

  const cvs = document.getElementById('scene-canvas-el');
  if (cvs && isCanvasSurfaceTab()) {
    const r = cvs.getBoundingClientRect();
    const z = S.canvasCam?.zoom || 1;
    const wx = (e.clientX - r.left) / z + (S.canvasCam?.x || 0) - 180;
    const wy = (e.clientY - r.top) / z + (S.canvasCam?.y || 0) - 120;
    await placeAssetsOnCanvas(list, { x: Math.round(wx), y: Math.round(wy) });
  } else {
    await placeAssetsOnCanvas(list);
  }
}, true);

document.addEventListener('click', (e) => {
  const trig = e.target.closest('#cv-assets-btn, [data-open-assets]');
  if (!trig) return;
  e.preventDefault();
  e.stopPropagation();
  e.stopImmediatePropagation();
  toggleAssetsDrawer();
}, true);

window.addEventListener('flick:escape', () => {
  if (drawerOpen) closeAssetsDrawer();
});

window.__openAssetsDrawer = openAssetsDrawer;
window.__toggleAssetsDrawer = toggleAssetsDrawer;

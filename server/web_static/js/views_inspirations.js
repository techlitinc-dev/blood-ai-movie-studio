import { api, esc, icon, toast, openModal, closeModal, mediaUrl } from './api.js';
import { S } from './state.js';
import { CV } from './cv_util.js';
import { placeAssetsOnCanvas, uploadAssetToLibrary } from './assets_drawer.js';

const SOURCE_TABS = [
  ['movie', 'Movie Stills (HF)'],
  ['all', 'All Images'],
  ['commons', 'Wikimedia CC'],
  ['openverse', 'Openverse CC'],
  ['youtube', 'YouTube'],
  ['assets', 'My Assets'],
];

const AT_SOURCE_TABS = [
  ['movie', 'Movie Stills (HF)'],
  ['all', 'All Images'],
  ['commons', 'Wikimedia CC'],
  ['openverse', 'Openverse'],
  ['youtube', 'YouTube'],
  ['assets', 'Project Assets'],
];

const HF_PAGE_URL = 'https://huggingface.co/datasets/takara-ai/MovieStills_Captioned_SmolVLM';

let activeBoard = null;
let boardsCache = [];
let browserSource = 'movie';
let browserQuery = '';
let browserOffset = 0;
let browserItems = [];
let browserHasMore = false;
let browserLoading = false;
let browserSeq = 0;
let browserNote = '';
let selectedIds = new Set();
let importedIds = new Set();
let foldersCache = [];
let statusLabel = '';
let renderSeq = 0;
let globalBound = false;
let browserStateInitialized = false;

const AT = {
  open: false,
  source: 'movie',
  query: '',
  lastSearchedQuery: '',
  items: [],
  sel: 0,
  loading: false,
  note: '',
  mode: '',
  seq: 0,
  timer: null,
  origin: null,
  el: null,
  inputEl: null,
  onPlaced: null,
};

function projId() { return S.projectId || ''; }

function folderSelectHtml(id, selected) {
  const opts = [`<option value="" ${!selected ? 'selected' : ''}>Uploads (default)</option>`];
  for (const f of foldersCache) {
    const sel = f.id === selected ? 'selected' : '';
    opts.push(`<option value="${esc(f.id)}" ${sel}>${esc(f.name)}</option>`);
  }
  return `<select id="${id}" class="insp-folder-sel">${opts.join('')}</select>`;
}

async function loadFolders() {
  if (!projId()) return [];
  try {
    const r = await api(`/api/v1/assets?project_id=${encodeURIComponent(projId())}`);
    foldersCache = (r && r.folders) || [];
  } catch { foldersCache = []; }
  return foldersCache;
}

function currentFolderValue() {
  const el = document.getElementById('insp-browser-folder');
  return el ? el.value : '';
}

function saveActiveBoardId(id) {
  try { if (projId()) sessionStorage.setItem(`insp_active_board_${projId()}`, id || ''); } catch { /* ignore */ }
}

function readActiveBoardId() {
  try { return sessionStorage.getItem(`insp_active_board_${projId()}`) || ''; } catch { return ''; }
}

async function fetchInspirationBoards() {
  if (!projId()) return [];
  const r = await api(`/api/v1/projects/${encodeURIComponent(projId())}/boards`).catch(() => ({ items: [] }));
  boardsCache = ((r && r.items) || []).filter(b => b.kind === 'inspiration');
  return boardsCache;
}

async function ensureInspirationBoard() {
  const list = await fetchInspirationBoards();
  if (list.length) {
    const saved = readActiveBoardId();
    return list.find(b => b.id === saved) || list[0];
  }
  const created = await api(`/api/v1/projects/${encodeURIComponent(projId())}/boards`, 'POST', {
    kind: 'inspiration',
    title: 'References & Inspirations',
    category: '',
    template: 'blank',
  });
  const b = created.board || created;
  saveActiveBoardId(b.id);
  await fetchInspirationBoards();
  return b;
}

function setBoardContext(b) {
  activeBoard = b;
  saveActiveBoardId(b.id);
  S.designBoardCtx = {
    boardId: b.id,
    canvasId: b.canvas_id,
    kind: 'inspiration',
    title: b.title,
    category: b.category || '',
    inspiration: true,
  };
  S.inspBrowserOpen = S.inspBrowserOpen !== false;
  document.body.classList.add('design-node-canvas');
  CV.bundles = [];
  CV.shellEl = null;
  CV.mountedBoardKey = '';
  CV.camLoadedFor = '';
}

function boardSourceLabel(src) {
  return ({ movie: 'MovieStills', openverse: 'Openverse', commons: 'Wikimedia CC', youtube: 'YouTube', assets: 'Assets' })[src] || 'Source';
}

function cardThumbHtml(item, extraClass = '') {
  const src = item.thumb_url || item.image_url || '';
  const fb = item.image_url || '';
  const dur = item.kind === 'video' && item.duration ? `<span class="insp-dur">${esc(item.duration)}</span>` : '';
  const play = item.kind === 'video' ? `<div class="insp-play-bubble">▶</div>` : '';
  return `<div class="insp-thumb-wrap ${extraClass}" data-insp-thumb="${esc(item.id)}" data-stop-drag="1">
    ${src ? `<img loading="lazy" referrerpolicy="no-referrer" src="${esc(src)}" data-fb="${esc(fb)}" alt="" />` : `<div class="insp-thumb-ph">${esc(item.title || 'Reference')}</div>`}
    ${play}${dur}
  </div>`;
}

function bindThumbFallbacks(root) {
  if (!root) return;
  root.querySelectorAll('img[data-fb]').forEach(img => {
    if (img.dataset.fbBound) return;
    img.dataset.fbBound = '1';
    img.addEventListener('error', () => {
      const fb = img.dataset.fb;
      if (fb && img.src !== fb && !img.dataset.fbUsed) {
        img.dataset.fbUsed = '1';
        img.src = fb;
      }
    });
  });
}

export async function renderInspirationsView() {
  const host = document.getElementById('view');
  if (!host) return;
  bindGlobalOnce();
  if (!projId()) {
    host.innerHTML = `<div class="insp-empty">Open a film project first to browse References &amp; Inspirations.</div>`;
    return;
  }
  const mySeq = ++renderSeq;
  const myPid = projId();
  const b = await ensureInspirationBoard();
  if (mySeq !== renderSeq || S.tab !== 'inspirations' || projId() !== myPid) return;
  setBoardContext(b);

  host.innerHTML = `<div class="insp-shell" id="insp-shell">
    ${S.inspBrowserOpen !== false ? `<aside class="insp-browser" id="insp-browser-panel"></aside>` : ''}
    <div class="insp-cv-col"><div id="insp-cv-mount"></div></div>
  </div>`;
  const shell = document.getElementById('insp-shell');
  if (shell) {
    const topY = host.getBoundingClientRect().top || 96;
    shell.style.height = `${Math.max(460, window.innerHeight - topY - 4)}px`;
  }

  if (S.inspBrowserOpen !== false) renderBrowserShell();
  const mountEl = document.getElementById('insp-cv-mount');
  if (!mountEl) return;
  const { renderSceneCanvasView } = await import('./views_canvas.js');
  if (S.tab !== 'inspirations' || !S.designBoardCtx || S.designBoardCtx.boardId !== b.id || !mountEl.isConnected) return;
  await renderSceneCanvasView(mountEl);
  if (S.inspBrowserOpen !== false) {
    loadFolders().then(() => { if (S.tab === 'inspirations' && document.getElementById('insp-browser-panel')) renderBrowserFolderSelects(); });
    if (!browserStateInitialized) {
      browserStateInitialized = true;
      browserQuery = '';
      runBrowserSearch({ reset: true });
    } else {
      renderBrowserResults();
    }
  }
}

function renderBrowserShell() {
  const panel = document.getElementById('insp-browser-panel');
  if (!panel) return;
  panel.innerHTML = `
    <div class="insp-b-head">
      <div class="insp-b-title-row">
        <div class="insp-b-title">References &amp; Inspirations</div>
        <button type="button" class="insp-btn link sm" id="insp-b-close" title="Hide browser panel (reopen from canvas top bar → Browser)">×</button>
      </div>
      <div class="insp-b-sub">Browse movie stills, CC images and YouTube. Press <b>@</b> on the canvas to search and drop refs straight in.</div>
    </div>
    <div class="insp-src-tabs" id="insp-src-tabs">
      ${SOURCE_TABS.map(([k, label]) => `<button type="button" class="insp-src-tab ${browserSource === k ? 'active' : ''}" data-insp-src="${k}">${esc(label)}</button>`).join('')}
    </div>
    <div class="insp-b-controls">
      <div class="insp-search-row">
        <input type="text" class="insp-search-input" id="insp-b-query" value="${esc(browserQuery)}" placeholder="${browserSource === 'youtube' ? 'Search YouTube — lighting, cinematography…' : 'Describe mood, light, framing, film…'}" />
        <button type="button" class="insp-btn primary" id="insp-b-search-btn">Search</button>
      </div>
      ${browserSource === 'openverse' ? `<div class="insp-mini-row"><span>License</span><select id="insp-license-sel">
        <option value="">All licenses</option>
        <option value="cc0,pdm">Public domain / CC0</option>
        <option value="by,cc0,pdm">CC BY / Public domain</option>
        <option value="by">CC BY (attribution)</option>
      </select></div>` : ''}
      <div class="insp-mini-row">
        <span>Folder</span>
        <span id="insp-folder-wrap" style="flex:1;min-width:0;display:flex;gap:4px">${folderSelectHtml('insp-browser-folder', '')}<button type="button" class="insp-btn sm" id="insp-new-folder-btn" title="Create a folder in Assets library">+</button></span>
      </div>
      <div class="insp-mini-row" style="justify-content:space-between">
        <span class="insp-check">+ Place imports &amp; drops on board</span>
        ${browserSource !== 'assets' ? `<button type="button" class="insp-btn link sm" id="insp-open-url-import">Import URL / Upload…</button>` : ''}
      </div>
    </div>
    <div class="insp-b-status" id="insp-b-status"></div>
    <div class="insp-b-results" id="insp-b-results"></div>
    <div class="insp-b-foot spread" id="insp-b-foot"></div>`;
  bindBrowserEvents(panel);
  renderBrowserStatus();
  renderBrowserResults();
  renderBrowserFoot();
}

function bindBrowserEvents(panel) {
  panel.querySelectorAll('[data-insp-src]').forEach(btn => {
    btn.addEventListener('click', () => {
      const k = btn.dataset.inspSrc;
      if (k === browserSource) return;
      browserSource = k;
      browserItems = [];
      browserOffset = 0;
      browserHasMore = false;
      selectedIds.clear();
      statusLabel = 'Press Search or Enter to search this source';
      browserNote = '';
      renderBrowserShell();
    });
  });
  const closeBtn = document.getElementById('insp-b-close');
  if (closeBtn) closeBtn.addEventListener('click', () => toggleInspirationBrowser());
  const qEl = document.getElementById('insp-b-query');
  if (qEl) {
    qEl.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); browserQuery = qEl.value; runBrowserSearch({ reset: true }); }
    });
  }
  const sb = document.getElementById('insp-b-search-btn');
  if (sb) sb.addEventListener('click', () => { browserQuery = (qEl && qEl.value) || ''; runBrowserSearch({ reset: true }); });
  const ls = document.getElementById('insp-license-sel');
  if (ls) ls.addEventListener('change', () => runBrowserSearch({ reset: true }));
  const nf = document.getElementById('insp-new-folder-btn');
  if (nf) nf.addEventListener('click', () => openNewFolderModal());
  const urlBtn = document.getElementById('insp-open-url-import');
  if (urlBtn) urlBtn.addEventListener('click', () => openInspirationUrlImportModal());
}

function renderBrowserFolderSelects() {
  const wrap = document.getElementById('insp-folder-wrap');
  if (!wrap) return;
  const cur = document.getElementById('insp-browser-folder')?.value || '';
  wrap.innerHTML = `${folderSelectHtml('insp-browser-folder', cur)}<button type="button" class="insp-btn sm" id="insp-new-folder-btn" title="Create a folder in Assets library">+</button>`;
  const nf = document.getElementById('insp-new-folder-btn');
  if (nf) nf.addEventListener('click', () => openNewFolderModal());
}

function renderBrowserStatus() {
  const el = document.getElementById('insp-b-status');
  if (!el) return;
  if (browserLoading) {
    el.textContent = browserSource === 'youtube' ? 'Searching YouTube…' : browserSource === 'openverse' ? 'Searching Openverse…' : 'Searching captions & sources…';
    return;
  }
  const parts = [];
  if (statusLabel) parts.push(statusLabel);
  if (browserSource !== 'assets' && browserItems.length) parts.push(`${browserItems.length} loaded`);
  el.textContent = parts.join(' — ') || (browserSource === 'youtube' ? 'Enter a query and press Search.' : 'Type a query or browse loaded stills below.');
}

function renderBrowserFoot() {
  const foot = document.getElementById('insp-b-foot');
  if (!foot) return;
  foot.className = `insp-b-foot ${selectedIds.size ? '' : 'spread'}`;
  if (selectedIds.size) {
    foot.innerHTML = `<span><b>${selectedIds.size}</b> selected</span>
      <span style="display:flex;gap:4px;margin-left:auto">
        <button type="button" class="insp-btn sm primary" id="insp-b-place-sel">Place ${selectedIds.size}</button>
        <button type="button" class="insp-btn sm" id="insp-b-save-sel">Save</button>
        <button type="button" class="insp-btn link sm" id="insp-b-clear-sel">Clear</button>
      </span>`;
    document.getElementById('insp-b-place-sel')?.addEventListener('click', () => batchImportSelected(true));
    document.getElementById('insp-b-save-sel')?.addEventListener('click', () => batchImportSelected(false));
    document.getElementById('insp-b-clear-sel')?.addEventListener('click', () => { selectedIds.clear(); renderBrowserResults(); renderBrowserFoot(); });
  } else {
    const allBtn = browserItems.length ? `<button type="button" class="insp-btn link sm" id="insp-b-select-all">Select all ${browserItems.length}</button>` : '<span></span>';
    const moreBtn = (browserHasMore && browserSource !== 'youtube') ? `<button type="button" class="insp-btn sm" id="insp-b-more">Load more</button>` : '';
    foot.innerHTML = `${allBtn}${moreBtn}`;
    document.getElementById('insp-b-select-all')?.addEventListener('click', () => {
      browserItems.forEach(it => selectedIds.add(it.id));
      renderBrowserResults();
      renderBrowserFoot();
    });
    document.getElementById('insp-b-more')?.addEventListener('click', () => runBrowserSearch({ reset: false }));
  }
}

function browserCardHtml(item) {
  const isLocal = !!item.local;
  const checked = selectedIds.has(item.id) ? 'checked' : '';
  const imported = importedIds.has(item.id);
  const thumbOrContent = isLocal
    ? `<div class="insp-thumb-wrap" data-insp-local-thumb="${esc(item.id)}"><img loading="lazy" src="${esc(mediaUrl(item.thumb_path || item.asset_path || item.thumb_url || ''))}" alt="" /></div>`
    : cardThumbHtml(item);
  const sub = item.kind === 'video'
    ? `${esc(item.author || item.caption || 'YouTube')}`
    : esc(item.caption || item.license || (item.author ? `By ${item.author}` : ''));
  let actions = '';
  if (item.kind === 'video') {
    actions = `<button type="button" class="insp-btn sm primary" data-act="player">▶ Player</button>
      <button type="button" class="insp-btn sm" data-act="poster" title="Import video thumbnail image to canvas">Poster</button>`;
  } else if (isLocal) {
    actions = `<button type="button" class="insp-btn sm primary" data-act="local-place">+ Place on canvas</button>`;
  } else {
    actions = `<button type="button" class="insp-btn sm primary" data-act="place">${imported ? 'Place again' : '+ Place'}</button>
      <button type="button" class="insp-btn sm" data-act="save" title="Download to Project Assets without placing a card">Save</button>`;
  }
  return `<div class="insp-card ${imported ? 'imported' : ''}" data-card-id="${esc(item.id)}">
    <input type="checkbox" class="insp-card-check" data-act="check" ${checked} title="Select for batch import" />
    <div data-thumb-click="1">${thumbOrContent}
      <span class="insp-badge ${esc(item.source || 'movie')}">${esc(boardSourceLabel(item.source))}</span>
      ${imported ? `<span class="insp-ok-tag">Imported ✓</span>` : ''}
    </div>
    <div class="insp-card-body">
      <div class="insp-card-title" title="${esc(item.title || '')}">${esc(item.title || item.caption || 'Untitled')}</div>
      <div class="insp-card-sub">${sub}</div>
    </div>
    <div class="insp-card-actions">${actions}</div>
  </div>`;
}

function renderBrowserResults() {
  const box = document.getElementById('insp-b-results');
  if (!box) return;
  if (browserLoading && !browserItems.length) {
    box.innerHTML = `<div class="insp-empty">Loading inspirations…</div>`;
    renderBrowserStatus();
    renderBrowserFoot();
    return;
  }
  if (!browserItems.length) {
    box.innerHTML = `<div class="insp-empty">${browserSource === 'assets' ? 'No matching project assets yet — import images from MovieStills, Openverse or YouTube.' : 'No results to show yet. Try another mood, lighting, color or film keyword.'}</div>`;
  } else {
    box.innerHTML = `<div class="insp-grid">${browserItems.map(browserCardHtml).join('')}</div>
      ${(browserHasMore && browserSource !== 'youtube') ? `<button type="button" class="insp-btn insp-load-more" id="insp-b-more-inline">${browserLoading ? 'Loading…' : 'Load more inspirations'}</button>` : ''}`;
  }
  bindThumbFallbacks(box);
  document.getElementById('insp-b-more-inline')?.addEventListener('click', () => runBrowserSearch({ reset: false }));

  box.querySelectorAll('.insp-card').forEach(card => {
    const id = card.dataset.cardId;
    const item = browserItems.find(x => x.id === id);
    if (!item) return;
    card.querySelector('[data-act="check"]')?.addEventListener('change', e => {
      if (e.target.checked) selectedIds.add(id); else selectedIds.delete(id);
      renderBrowserFoot();
    });
    card.querySelector('[data-thumb-click]')?.addEventListener('click', e => {
      if (e.target.closest('[data-act="check"]')) return;
      if (item.local) { placeLocalAssets([item]); return; }
      if (item.kind === 'video') openYouTubePlayer(item);
      else openInspImagePreview(item);
    });
    card.querySelectorAll('[data-act]').forEach(btn => {
      const act = btn.dataset.act;
      if (act === 'check') return;
      btn.addEventListener('click', e => {
        e.stopPropagation();
        handleItemAction(act, item, btn);
      });
    });
  });
  renderBrowserStatus();
  renderBrowserFoot();
}

async function runBrowserSearch({ reset = true } = {}) {
  if (!projId()) return;
  if (reset) browserOffset = 0;
  browserLoading = true;
  statusLabel = '';
  renderBrowserStatus();
  renderBrowserResults();
  const mySeq = ++browserSeq;
  const source = browserSource;
  const q = browserSource === 'assets' ? browserQuery.trim().toLowerCase() : browserQuery.trim();
  try {
    if (source === 'assets') {
      const r = await api(`/api/v1/assets?project_id=${encodeURIComponent(projId())}`);
      const all = (r && r.items) || [];
      const filtered = all.filter(a => a.kind === 'image' && (!q || String(a.name || '').toLowerCase().includes(q)));
      if (mySeq !== browserSeq) return;
      const mapped = filtered.map(a => ({
        id: a.id, source: 'assets', kind: a.kind || 'image', title: a.name, caption: a.mime || 'Project asset',
        thumb_url: mediaUrl(a.thumb_path || a.asset_path), image_url: a.asset_path,
        asset_path: a.asset_path, thumb_path: a.thumb_path, local: true,
      }));
      browserItems = reset ? mapped : browserItems.concat(mapped);
      browserHasMore = false;
    } else {
      const limit = 24;
      const params = new URLSearchParams({ source, q, offset: String(browserOffset), limit: String(limit) });
      if (source === 'openverse') {
        const lic = document.getElementById('insp-license-sel')?.value || '';
        if (lic) params.set('license', lic);
      }
      const r = await api(`/api/v1/inspirations/search?${params.toString()}`);
      if (mySeq !== browserSeq) return;
      const items = (r && r.items) || [];
      browserItems = reset ? items : browserItems.concat(items);
      browserOffset = (r && r.next_offset) || (browserOffset + items.length);
      browserHasMore = !!(r && r.has_more);
      browserNote = (r && r.note) || '';
      statusLabel = `${browserItems.length} result(s)`;
      if (browserNote) statusLabel = browserNote.slice(0, 180);
    }
  } catch (err) {
    if (mySeq === browserSeq) {
      statusLabel = err.message || 'Search failed';
      toast(err.message || 'Inspiration search failed', true, 5200);
      if (reset) browserItems = [];
    }
  } finally {
    if (mySeq === browserSeq) {
      browserLoading = false;
      renderBrowserStatus();
      renderBrowserResults();
    }
  }
}

async function handleItemAction(act, item, btn) {
  if (act === 'player') { openYouTubePlayer(item); return; }
  if (act === 'local-place') { await placeLocalAssets([item]); return; }
  if (btn) btn.disabled = true;
  try {
    if (act === 'poster') {
      const asset = await importYouTubePoster(item, true, true);
      toast('Poster imported to Assets and placed on board', false, 2600);
      return asset;
    }
    if (act === 'place' || act === 'poster') {
      await importAndPlaceOne(item, true);
      return;
    }
    if (act === 'save') {
      await importOne(item, currentFolderValue());
      toast('Saved to Project Assets (find it in the Assets drawer)', false, 3000);
    }
  } catch (err) {
    toast(err.message || 'Import failed', true, 5200);
  } finally {
    if (btn && btn.isConnected) btn.disabled = false;
  }
}

async function importOne(item, folderId = '') {
  const title = (item.title || item.caption || 'Inspiration').slice(0, 110);
  const res = await api('/api/v1/inspirations/import-url', 'POST', {
    project_id: projId(),
    url: item.image_url || item.url,
    title,
    source: item.source || '',
    author: item.author || '',
    license: item.license || '',
    source_page: item.source_page || '',
    folder_id: folderId || '',
    place: false,
    row_idx: Number.isInteger(item.row_idx) ? item.row_idx : -1,
  });
  const asset = (res && res.asset) || res;
  if (!asset || !asset.id) throw new Error('Import returned no asset');
  importedIds.add(item.id);
  return asset;
}

async function importYouTubePoster(item, place = true, folderId = '') {
  const fid = folderId || currentFolderValue();
  const urls = [`https://i.ytimg.com/vi/${item.video_id}/maxresdefault.jpg`, `https://i.ytimg.com/vi/${item.video_id}/hqdefault.jpg`];
  let asset = null;
  let lastErr = null;
  for (const u of urls) {
    try {
      const res = await api('/api/v1/inspirations/import-url', 'POST', {
        project_id: projId(),
        url: u,
        title: `${item.title || 'YouTube poster'}`.slice(0, 100),
        source: 'youtube',
        folder_id: fid,
        place: false,
      });
      asset = (res && res.asset) || res;
      break;
    } catch (e) { lastErr = e; }
  }
  if (!asset) throw lastErr || new Error('Poster download failed');
  importedIds.add(item.id);
  if (place) await placeLocalAssets([asset], null);
  return asset;
}

async function importAndPlaceOne(item, place) {
  const asset = await importOne(item, currentFolderValue());
  if (place) await placeLocalAssets([asset], null);
  renderBrowserResults();
  return asset;
}

async function placeLocalAssets(assets, origin = null) {
  const clean = (assets || []).filter(a => a && a.id).map(a => (a.local ? { id: a.id, kind: a.kind || 'image', name: a.title || a.name } : a));
  if (!clean.length) return [];
  const cid = (S.designBoardCtx && S.designBoardCtx.canvasId) || (activeBoard && activeBoard.canvas_id) || '';
  await placeAssetsOnCanvas(clean, origin || null, cid || '');
  renderBrowserResults();
  return clean;
}

async function batchImportSelected(place) {
  const chosen = browserItems.filter(it => selectedIds.has(it.id));
  if (!chosen.length) return;
  if (chosen.length > 12) { toast('Import up to 12 items at a time — narrow the selection first', true, 3600); return; }
  statusLabel = `Importing ${chosen.length} item(s)…`;
  renderBrowserStatus();
  const fid = currentFolderValue();
  const results = await Promise.allSettled(chosen.map(async it => {
    if (it.local) return it;
    if (it.kind === 'video') return importYouTubePoster(it, false, fid);
    return importOne(it, fid);
  }));
  const okAssets = results.filter(r => r.status === 'fulfilled').map(r => r.value);
  const importFails = results.filter(r => r.status === 'rejected').map(r => (r.reason && r.reason.message) ? r.reason.message : 'Import failed');
  let placeErr = '';
  if (place && okAssets.length) {
    try { await placeLocalAssets(okAssets, null); }
    catch (pe) { placeErr = (pe && pe.message) || 'Could not place on board'; }
  }
  selectedIds.clear();
  renderBrowserResults();

  const shortErr = list => {
    const uniq = [...new Set(list.map(s => String(s || '').trim()).filter(Boolean))];
    const joined = uniq.slice(0, 2).join('; ');
    return joined.length > 240 ? `${joined.slice(0, 240)}…` : joined;
  };
  if (importFails.length && !okAssets.length) {
    toast(`Import failed — 0 imported, nothing placed. ${shortErr(importFails)}`, true, 7000);
  } else if (importFails.length || placeErr) {
    const parts = [];
    if (okAssets.length) parts.push(`${okAssets.length} imported${place && !placeErr ? ' and placed' : ' to Assets'}`);
    if (importFails.length) parts.push(`${importFails.length} failed: ${shortErr(importFails)}`);
    if (placeErr) parts.push(`placement error: ${shortErr([placeErr])}`);
    toast(parts.join(' · '), true, 7000);
  } else {
    toast(`${okAssets.length} imported${place ? ' and placed' : ' to Assets'}`, false, 3600);
  }
}

export function toggleInspirationBrowser() {
  S.inspBrowserOpen = !(S.inspBrowserOpen !== false);
  if (S.tab === 'inspirations') renderInspirationsView();
}

export async function switchInspirationBoard(boardId) {
  const list = await fetchInspirationBoards();
  const b = list.find(x => x.id === boardId);
  if (!b) return;
  setBoardContext(b);
  selectedIds.clear();
  await renderInspirationsView();
}

export function openNewInspirationBoardModal() {
  openModal('New inspiration board', `
    <label class="field-label"><span>Board name</span></label>
    <input type="text" id="insp-new-b-title" class="input" value="Mood & Lighting References" style="width:100%;box-sizing:border-box;padding:8px;border:1px solid #ddd8cf;border-radius:8px" />
    <div class="muted" style="font-size:12px;margin-top:8px">Uses the same Scene Canvas node engine — boards are separate from Design &amp; Mood tabs unless you switch here.</div>`,
    `<button type="button" class="btn ghost" data-modal-close="1">Cancel</button><button type="button" class="btn primary" id="insp-new-b-create">Create board</button>`);
  setTimeout(() => {
    const inp = document.getElementById('insp-new-b-title');
    inp?.focus();
    inp?.select();
    const go = async () => {
      const title = (inp?.value || '').trim() || 'References & Inspirations';
      try {
        const created = await api(`/api/v1/projects/${encodeURIComponent(projId())}/boards`, 'POST', { kind: 'inspiration', title, category: '', template: 'blank' });
        const b = created.board || created;
        saveActiveBoardId(b.id);
        closeModal();
        await renderInspirationsView();
      } catch (e) { toast(e.message || 'Could not create board', true); }
    };
    document.getElementById('insp-new-b-create')?.addEventListener('click', go);
    inp?.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); go(); } });
  }, 30);
}

function openNewFolderModal() {
  openModal('New Assets folder', `
    <label class="field-label"><span>Folder name</span></label>
    <input type="text" id="insp-new-f-name" placeholder="Inspiration — Lighting & Mood" style="width:100%;box-sizing:border-box;padding:8px;border:1px solid #ddd8cf;border-radius:8px" />`,
    `<button type="button" class="btn ghost" data-modal-close="1">Cancel</button><button type="button" class="btn primary" id="insp-new-f-go">Create folder</button>`);
  setTimeout(() => {
    const inp = document.getElementById('insp-new-f-name');
    inp?.focus();
    document.getElementById('insp-new-f-go')?.addEventListener('click', async () => {
      const name = (inp?.value || '').trim();
      if (!name) return toast('Enter a folder name', true);
      try {
        const f = await api(`/api/v1/projects/${encodeURIComponent(projId())}/folders`, 'POST', { name });
        await loadFolders();
        closeModal();
        renderBrowserFolderSelects();
        const sel = document.getElementById('insp-browser-folder');
        if (sel && f && f.id) sel.value = f.id;
        toast(`Folder "${name}" created`, false, 2400);
      } catch (e) { toast(e.message || 'Could not create folder', true); }
    });
  }, 30);
}

export function openInspirationUrlImportModal(initialUrl = '') {
  const bodyHtml = `
    <label class="field-label"><span>Public image URL (https://…)</span></label>
    <input type="text" id="insp-url-val" placeholder="https://example.com/photo.jpg" value="${esc(initialUrl)}" style="width:100%;box-sizing:border-box;padding:8px;border:1px solid #ddd8cf;border-radius:8px" />
    <label class="field-label" style="margin-top:10px"><span>Title / label (optional)</span></label>
    <input type="text" id="insp-url-title" placeholder="Neo-noir sodium light reference" style="width:100%;box-sizing:border-box;padding:8px;border:1px solid #ddd8cf;border-radius:8px" />
    <div class="insp-mini-row" style="margin-top:10px"><span>Folder</span>${folderSelectHtml('insp-url-folder', currentFolderValue())}</div>
    <div class="insp-mini-row"><label class="insp-check"><input type="checkbox" id="insp-url-place" checked /> Place on inspiration canvas</label></div>
    <div class="muted" style="font-size:11px;margin-top:8px">Images are downloaded on the server, verified as real image files (not HTML pages), saved to Project Assets and thumbnailed with ffmpeg.</div>
    <div style="margin-top:10px;display:flex;gap:8px;align-items:center">
      <button type="button" class="btn ghost" id="insp-url-open-upload">Upload from device instead</button>
    </div>`;
  openModal('Import image from internet URL', bodyHtml, `<button type="button" class="btn ghost" data-modal-close="1">Cancel</button><button type="button" class="btn primary" id="insp-url-go">Import image</button>`);
  setTimeout(() => {
    const uEl = document.getElementById('insp-url-val');
    uEl?.focus();
    document.getElementById('insp-url-open-upload')?.addEventListener('click', () => { closeModal(); triggerInspirationUpload(); });
    document.getElementById('insp-url-go')?.addEventListener('click', async () => {
      const url = (uEl?.value || '').trim();
      const title = document.getElementById('insp-url-title')?.value || 'Reference image';
      const folderId = document.getElementById('insp-url-folder')?.value || '';
      const place = document.getElementById('insp-url-place')?.checked !== false;
      if (!url) return toast('Paste an image URL first', true);
      const btn = document.getElementById('insp-url-go');
      btn.disabled = true;
      btn.textContent = 'Importing…';
      try {
        const res = await api('/api/v1/inspirations/import-url', 'POST', { project_id: projId(), url, title, folder_id: folderId, place: false });
        const asset = (res && res.asset) || res;
        if (place) await placeLocalAssets([asset], null);
        closeModal();
        toast(place ? 'Image imported and placed on canvas' : 'Image imported to Project Assets', false, 3000);
      } catch (e) {
        toast(e.message || 'Import failed', true, 5200);
        btn.disabled = false;
        btn.textContent = 'Import image';
      }
    });
  }, 30);
}

export function triggerInspirationUpload() {
  const inp = document.createElement('input');
  inp.type = 'file';
  inp.multiple = true;
  inp.accept = 'image/*,video/*,audio/*';
  inp.style.display = 'none';
  document.body.appendChild(inp);
  inp.addEventListener('change', async () => {
    const files = Array.from(inp.files || []);
    inp.remove();
    if (!files.length) return;
    toast(`Uploading ${files.length} file(s)…`, false, 2400);
    const fid = currentFolderValue();
    const ok = [];
    let fails = 0;
    for (const f of files) {
      try {
        const r = await uploadAssetToLibrary(f, { projectId: projId(), folderId: fid });
        ok.push(r.asset || r);
      } catch { fails++; }
    }
    if (ok.length) await placeLocalAssets(ok, null);
    toast(`Uploaded ${ok.length} file(s)${fails ? `, ${fails} failed` : ''} and placed on board`, fails > 0 && !ok.length, 3800);
  });
  inp.click();
}

export function openInspImagePreview(item) {
  document.getElementById('insp-preview-overlay')?.remove();
  const ov = document.createElement('div');
  ov.id = 'insp-preview-overlay';
  ov.className = 'modal-backdrop';
  ov.innerHTML = `<div class="insp-preview-panel" role="dialog" aria-modal="true">
    <div class="insp-yt-head">
      <div>
        <div class="insp-yt-title">${esc(item.title || 'Inspiration')}</div>
        <div class="insp-b-sub">${esc(item.author ? `By ${item.author} · ` : '')}${esc(item.license || '')}${item.source_page ? ` · <a href="${esc(item.source_page)}" target="_blank" rel="noopener noreferrer">Open source page ↗</a>` : ''}</div>
      </div>
      <button type="button" class="insp-btn sm" id="insp-pv-close">×</button>
    </div>
    <div class="insp-preview-stage"><img id="insp-pv-img" referrerpolicy="no-referrer" src="${esc(item.image_url || item.thumb_url)}" alt="" /></div>
    ${item.caption ? `<div style="padding:10px 16px 0;font-size:12px;color:#3d3932;line-height:1.45">${esc(item.caption)}</div>` : ''}
    <div style="padding:12px 16px;display:flex;gap:8px;justify-content:flex-end;border-top:1px solid #eeece7;margin-top:10px">
      <button type="button" class="insp-btn" id="insp-pv-save">Save to Assets</button>
      <button type="button" class="insp-btn primary" id="insp-pv-place">+ Place on canvas</button>
    </div>
  </div>`;
  document.body.appendChild(ov);
  const close = () => { document.removeEventListener('keydown', onKey, true); ov.remove(); };
  const onKey = e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } };
  document.addEventListener('keydown', onKey, true);
  ov.addEventListener('mousedown', e => { if (e.target === ov) close(); });
  ov.querySelector('#insp-pv-close')?.addEventListener('click', close);
  ov.querySelector('#insp-pv-img')?.addEventListener('error', e => {
    const img = e.target;
    if (item.thumb_url && item.thumb_url !== item.image_url && img.src !== item.thumb_url && !img.dataset.fbUsed) {
      img.dataset.fbUsed = '1';
      img.src = item.thumb_url;
      return;
    }
    if (!img.dataset.expiredNote) {
      img.dataset.expiredNote = '1';
      const note = document.createElement('div');
      note.className = 'insp-thumb-ph';
      note.style.padding = '28px';
      note.textContent = 'Preview link expired or could not be loaded — click “+ Place on canvas” or “Save to Assets” and the server will fetch a fresh copy.';
      img.replaceWith(note);
    }
  });
  ov.querySelector('#insp-pv-place')?.addEventListener('click', async e => {
    e.target.disabled = true; e.target.textContent = 'Importing…';
    try { await importAndPlaceOne(item, true); toast('Placed on inspiration canvas', false, 2200); close(); }
    catch (err) { toast(err.message || 'Import failed', true, 4500); e.target.disabled = false; e.target.textContent = '+ Place on canvas'; }
  });
  ov.querySelector('#insp-pv-save')?.addEventListener('click', async e => {
    e.target.disabled = true; e.target.textContent = 'Saving…';
    try { await importOne(item, currentFolderValue()); toast('Saved to Project Assets', false, 2400); close(); }
    catch (err) { toast(err.message || 'Import failed', true, 4500); e.target.disabled = false; e.target.textContent = 'Save to Assets'; }
  });
}

/* ---------------- @ Inspiration Search Picker ---------------- */

function computeWorldOriginFromScreen(sx, sy) {
  if (!sx || !sy) return null;
  const shell = document.getElementById('scene-canvas-el') || document.getElementById('canvas-shell');
  const rect = shell ? shell.getBoundingClientRect() : { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };
  const cam = S.canvasCam || { x: 0, y: 0, zoom: 1 };
  const z = cam.zoom || 1;
  return {
    x: Math.round(cam.x + (sx - rect.left) / z - 180),
    y: Math.round(cam.y + (sy - rect.top) / z - 110),
  };
}

export function openInspirationPicker(opts = {}) {
  if (document.getElementById('insp-at-overlay')) return;
  bindGlobalOnce();
  AT.open = true;
  AT.source = opts.source || 'movie';
  AT.query = opts.query || '';
  AT.lastSearchedQuery = '';
  AT.items = [];
  AT.sel = 0;
  AT.loading = false;
  AT.note = '';
  AT.origin = computeWorldOriginFromScreen(opts.screenX, opts.screenY);

  const ov = document.createElement('div');
  ov.id = 'insp-at-overlay';
  ov.className = 'modal-backdrop';
  ov.innerHTML = `<div class="insp-at-panel" id="insp-at-picker" role="dialog" aria-label="Search inspirations">
    <div class="insp-at-top">
      <span class="insp-at-key">@</span>
      <input type="text" class="insp-at-input" id="insp-at-query" value="${esc(AT.query)}" placeholder="Search movie stills, CC images, YouTube or project assets…" autocomplete="off" />
      <button type="button" class="insp-btn sm" id="insp-at-go">Search</button>
      <button type="button" class="insp-btn link" id="insp-at-close">×</button>
    </div>
    <div class="insp-at-tabs" id="insp-at-tabs">
      ${AT_SOURCE_TABS.map(([k, label]) => `<button type="button" class="insp-src-tab ${AT.source === k ? 'active' : ''}" data-at-src="${k}">${esc(label)}</button>`).join('')}
    </div>
    <div class="insp-b-status" id="insp-at-status" style="margin-top:6px"></div>
    <div class="insp-at-grid-wrap" id="insp-at-wrap"><div class="insp-at-grid" id="insp-at-grid"></div></div>
    <div class="insp-at-foot" id="insp-at-foot">
      <span><span class="insp-kbd">↑↓ ←→</span> select · <span class="insp-kbd">Enter</span> place (YouTube opens player) · <span class="insp-kbd">Shift+Enter</span> place more · <span class="insp-kbd">Esc</span> close</span>
      <span id="insp-at-count"></span>
    </div>
  </div>`;
  document.body.appendChild(ov);
  AT.el = ov;
  AT.inputEl = ov.querySelector('#insp-at-query');

  ov.addEventListener('mousedown', e => { if (e.target === ov) closeInspirationPicker(); });
  ov.querySelector('#insp-at-close')?.addEventListener('click', closeInspirationPicker);
  ov.querySelector('#insp-at-go')?.addEventListener('click', () => runAtSearch());
  AT.inputEl.addEventListener('input', () => {
    AT.query = AT.inputEl.value;
    clearTimeout(AT.timer);
    if (AT.source === 'movie' || AT.source === 'assets') {
      AT.timer = setTimeout(() => { if (AT.open) runAtSearch(); }, 330);
    }
  });
  ov.querySelectorAll('[data-at-src]').forEach(btn => {
    btn.addEventListener('click', () => {
      AT.source = btn.dataset.atSrc;
      ov.querySelectorAll('[data-at-src]').forEach(b => b.classList.toggle('active', b.dataset.atSrc === AT.source));
      if (AT.query.trim() || AT.source === 'movie' || AT.source === 'assets') runAtSearch();
      else { AT.items = []; AT.note = `Press Enter or Search to search ${AT.source === 'openverse' ? 'Openverse / Commons' : AT.source} for “${(AT.inputEl && AT.inputEl.value.trim()) || 'your query'}”`; renderAtResults(); AT.inputEl?.focus(); }
    });
  });
  document.addEventListener('keydown', onAtKeyDown, true);
  renderAtResults();
  setTimeout(() => { AT.inputEl?.focus(); }, 20);
  runAtSearch();
}

export function closeInspirationPicker() {
  clearTimeout(AT.timer);
  AT.open = false;
  document.removeEventListener('keydown', onAtKeyDown, true);
  AT.el?.remove();
  AT.el = null;
}

function onAtKeyDown(e) {
  if (!AT.open) return;
  if (document.getElementById('insp-yt-overlay')) return;
  if (e.key === 'Escape') {
    e.preventDefault(); e.stopPropagation();
    closeInspirationPicker();
    return;
  }
  if (e.target && e.target.closest && e.target.closest('button') && (e.key === 'Enter' || e.key === ' ')) return;
  if (e.key === 'Enter') {
    e.preventDefault(); e.stopPropagation();
    const q = (AT.inputEl ? AT.inputEl.value : AT.query).trim();
    if (q !== AT.lastSearchedQuery.trim() || AT.loading) { AT.query = q; runAtSearch(); return; }
    placeAtSelected(!!e.shiftKey);
    return;
  }
  if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
    e.preventDefault(); e.stopPropagation();
    if (AT.items.length) { AT.sel = (AT.sel + 1) % AT.items.length; highlightAtCard(); }
    return;
  }
  if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
    e.preventDefault(); e.stopPropagation();
    if (AT.items.length) { AT.sel = (AT.sel - 1 + AT.items.length * 10) % AT.items.length; highlightAtCard(); }
    return;
  }
  if ((e.key === 'p' || e.key === 'P') && AT.inputEl && document.activeElement !== AT.inputEl && AT.items[AT.sel]?.kind === 'video') {
    e.preventDefault(); e.stopPropagation();
    openYouTubePlayerFromPicker(AT.items[AT.sel]);
  }
}

function highlightAtCard() {
  if (!AT.el) return;
  AT.el.querySelectorAll('#insp-at-grid .insp-card').forEach((el, i) => {
    el.classList.toggle('selected', i === AT.sel);
    if (i === AT.sel) el.scrollIntoView({ block: 'nearest' });
  });
}

function renderAtResults() {
  if (!AT.el) return;
  const grid = AT.el.querySelector('#insp-at-grid');
  const st = AT.el.querySelector('#insp-at-status');
  const cnt = AT.el.querySelector('#insp-at-count');
  if (st) {
    if (AT.loading) st.textContent = AT.source === 'youtube' ? 'Searching YouTube…' : AT.source === 'openverse' ? 'Searching Openverse (press Enter to run next query)…' : 'Searching…';
    else if (AT.note) st.textContent = AT.note;
    else if (AT.source === 'openverse' || AT.source === 'youtube' || AT.source === 'all') st.textContent = 'Type a query and press Enter to search — Arrow keys move selection.';
    else st.textContent = 'Type to search live — Arrow keys select, Enter places.';
  }
  if (cnt) cnt.textContent = `${AT.items.length} result(s)`;
  if (!grid) return;
  if (!AT.items.length && !AT.loading) {
    grid.innerHTML = `<div class="insp-empty">No results found. Try a mood or lighting keyword like “noir rain”, “golden hour window”, “fluorescent office”, “dusk silhouette”.</div>`;
    return;
  }
  grid.innerHTML = AT.items.map((item, i) => {
    const isLocal = !!item.local;
    const sub = item.kind === 'video' ? esc(item.duration ? `${item.duration} · ` : '') + esc(item.author || item.caption || '') : esc(item.license || item.caption || '');
    let btns = '';
    if (item.kind === 'video') {
      btns = `<button type="button" class="insp-btn sm primary" data-at-act="player">▶ Player</button><button type="button" class="insp-btn sm" data-at-act="poster">Poster</button>`;
    } else if (isLocal) {
      btns = `<button type="button" class="insp-btn sm primary" data-at-act="local-place">Place</button>`;
    } else {
      btns = `<button type="button" class="insp-btn sm primary" data-at-act="place">Place</button>`;
    }
    return `<div class="insp-card ${i === AT.sel ? 'selected' : ''}" data-at-idx="${i}">
      <div class="insp-thumb-wrap" data-at-thumb="${i}" style="cursor:pointer">
        ${item.thumb_url ? `<img loading="lazy" referrerpolicy="no-referrer" src="${esc(item.thumb_url)}" data-fb="${esc(item.image_url || '')}" alt="" />` : `<div class="insp-thumb-ph">${esc(item.title || '')}</div>`}
        ${item.kind === 'video' ? `<div class="insp-play-bubble">▶</div>` : ''}
        ${item.duration ? `<span class="insp-dur">${esc(item.duration)}</span>` : ''}
        <span class="insp-badge ${esc(item.source || 'movie')}">${esc(boardSourceLabel(item.source))}</span>
      </div>
      <div class="insp-card-body"><div class="insp-card-title">${esc(item.title || 'Untitled')}</div><div class="insp-card-sub">${sub}</div></div>
      <div class="insp-card-actions">${btns}</div>
    </div>`;
  }).join('');
  bindThumbFallbacks(grid);
  grid.querySelectorAll('[data-at-thumb]').forEach(el => {
    el.addEventListener('click', () => {
      AT.sel = Number(el.dataset.atThumb) || 0;
      highlightAtCard();
      const item = AT.items[AT.sel];
      if (!item) return;
      if (item.kind === 'video') openYouTubePlayerFromPicker(item);
    });
  });
  grid.querySelectorAll('[data-at-act]').forEach(btn => {
    btn.addEventListener('click', e => {
      e.stopPropagation();
      const card = btn.closest('[data-at-idx]');
      const idx = Number(card?.dataset.atIdx) || 0;
      AT.sel = idx;
      highlightAtCard();
      const item = AT.items[idx];
      if (!item) return;
      const act = btn.dataset.atAct;
      if (act === 'player') openYouTubePlayerFromPicker(item);
      else if (act === 'poster') importYouTubePosterAndPlaceFromPicker(item, false);
      else placeAtSelected(false);
    });
  });
}

async function runAtSearch() {
  if (!AT.open) return;
  clearTimeout(AT.timer);
  AT.query = (AT.inputEl ? AT.inputEl.value : AT.query).trim();
  AT.loading = true;
  AT.note = '';
  renderAtResults();
  const mySeq = ++AT.seq;
  const src = AT.source;
  const q = AT.query;
  try {
    if (src === 'assets') {
      const r = await api(`/api/v1/assets?project_id=${encodeURIComponent(projId())}`);
      if (mySeq !== AT.seq || !AT.open) return;
      const ql = q.toLowerCase();
      const list = ((r && r.items) || []).filter(a => a.kind === 'image' && (!ql || String(a.name || '').toLowerCase().includes(ql))).slice(0, 40);
      AT.items = list.map(a => ({
        id: a.id, source: 'assets', kind: a.kind || 'image', title: a.name, caption: 'Project asset',
        thumb_url: mediaUrl(a.thumb_path || a.asset_path), image_url: a.asset_path, local: true,
      }));
      AT.mode = 'assets';
      AT.note = `${AT.items.length} project asset(s)`;
    } else {
      const lim = src === 'youtube' ? 16 : 24;
      const params = new URLSearchParams({ source: src, q, offset: '0', limit: String(lim) });
      const r = await api(`/api/v1/inspirations/search?${params.toString()}`);
      if (mySeq !== AT.seq || !AT.open) return;
      AT.items = (r && r.items) || [];
      AT.mode = (r && r.mode) || src;
      if (r && r.note) AT.note = r.note;
      else if (src === 'movie') AT.note = `MovieStills_Captioned_SmolVLM (${AT.mode === 'hf_search' ? 'HF full-text search' : 'live caption search'}) — ${AT.items.length} results`;
      else AT.note = `${AT.items.length} results — click Place or select and press Enter`;
    }
    AT.lastSearchedQuery = q;
    AT.sel = 0;
  } catch (err) {
    if (mySeq === AT.seq && AT.open) { AT.items = []; AT.note = err.message || 'Search failed'; }
  } finally {
    if (mySeq === AT.seq && AT.open) { AT.loading = false; renderAtResults(); }
  }
}

async function importYouTubePosterAndPlaceFromPicker(item, keepOpen) {
  toast('Importing poster image…', false, 1800);
  const asset = await importYouTubePoster(item, false, '');
  await placeLocalAssets([asset], AT.origin);
  if (!keepOpen) closeInspirationPicker();
}

async function placeAtSelected(keepOpen) {
  const item = AT.items[AT.sel];
  if (!item || AT.loading) return;
  if (item.kind === 'video') { openYouTubePlayerFromPicker(item); return; }
  try {
    AT.loading = true;
    renderAtResults();
    if (item.local) {
      await placeLocalAssets([item], AT.origin);
    } else {
      const asset = await importOne(item, '');
      await placeLocalAssets([asset], AT.origin);
    }
    AT.loading = false;
    if (!keepOpen) closeInspirationPicker();
    else {
      AT.note = `Placed "${(item.title || '').slice(0, 50)}" — keep picking with Shift+Enter`;
      renderAtResults();
    }
  } catch (err) {
    AT.loading = false;
    AT.note = err.message || 'Import failed — trying thumbnail URL if full image blocked';
    toast(err.message || 'Import failed', true, 4500);
    renderAtResults();
  }
}

function openYouTubePlayerFromPicker(item) {
  closeInspirationPicker();
  openYouTubePlayer(item);
}

/* ---------------- YouTube Player & Timestamp Screenshots ---------------- */

let ytApiPromise = null;

function loadYouTubeIframeApi() {
  if (window.YT && window.YT.Player) return Promise.resolve(window.YT);
  if (ytApiPromise) return ytApiPromise;
  ytApiPromise = new Promise((resolve, reject) => {
    const timer = setTimeout(() => { ytApiPromise = null; reject(new Error('YouTube player API timed out')); }, 11000);
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      if (typeof prev === 'function') { try { prev(); } catch { /* ignore */ } }
      clearTimeout(timer);
      resolve(window.YT);
    };
    if (!document.querySelector('script[data-insp-yt-api="1"]')) {
      const sc = document.createElement('script');
      sc.src = 'https://www.youtube.com/iframe_api';
      sc.async = true;
      sc.dataset.inspYtApi = '1';
      sc.onerror = () => { clearTimeout(timer); ytApiPromise = null; reject(new Error('Could not load YouTube player script')); };
      document.head.appendChild(sc);
    }
  });
  return ytApiPromise;
}

function fmtTime(sec) {
  const s = Math.max(0, Number(sec) || 0);
  const mm = Math.floor(s / 60);
  const rem = (s % 60).toFixed(1).padStart(4, '0');
  return `${mm}:${rem}`;
}

export function openYouTubePlayer(item) {
  document.getElementById('insp-yt-overlay')?.remove();
  const ov = document.createElement('div');
  ov.id = 'insp-yt-overlay';
  ov.className = 'modal-backdrop';
  ov.innerHTML = `<div class="insp-yt-panel" role="dialog" aria-modal="true" aria-label="YouTube player and screenshot capture">
    <div class="insp-yt-head">
      <div style="flex:1;min-width:0">
        <div class="insp-yt-title">${esc(item.title || 'YouTube video')}</div>
        <div class="insp-b-sub">${esc(item.author || item.caption || '')} · <a href="${esc(item.source_page || `https://www.youtube.com/watch?v=${item.video_id}`)}" target="_blank" rel="noopener noreferrer">Open on YouTube ↗</a></div>
      </div>
      <button type="button" class="insp-btn sm" id="insp-yt-close" title="Close player (Esc)">Done ×</button>
    </div>
    <div class="insp-yt-body">
      <div class="insp-yt-stage" id="insp-yt-stage"><div class="insp-yt-msg" id="insp-yt-loading">Loading YouTube player…</div><div id="insp-yt-frame-target"></div></div>
      <div class="insp-yt-bar">
        <span class="insp-yt-now" id="insp-yt-now">0:00.0</span>
        <button type="button" class="insp-btn sm" data-nudge="-10">−10s</button>
        <button type="button" class="insp-btn sm" data-nudge="-1">−1s</button>
        <button type="button" class="insp-btn sm" data-nudge="-0.04">−1 frame</button>
        <button type="button" class="insp-btn sm" data-nudge="1">+1s</button>
        <button type="button" class="insp-btn sm" data-nudge="10">+10s</button>
        <input type="number" class="insp-yt-time-in" id="insp-yt-time" min="0" step="0.04" value="${Number(item.suggestedTime || 10)}" title="Timestamp in seconds to capture" />
        <button type="button" class="insp-btn sm" id="insp-yt-seek">Seek</button>
        <button type="button" class="insp-btn sm" id="insp-yt-pause-now">Use paused time</button>
      </div>
      <div class="insp-yt-note" id="insp-yt-status-note">
        Scrub and pause on the frame you want, click <b>Use paused time</b>, then <b>Capture exact frame</b>. Because browsers cannot screenshot cross-origin YouTube iframes, FLICKLONG pulls the exact timestamp from the video stream on the server (takes ~8–15s). Keep this window open to capture multiple stills from the same video.
      </div>
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:10px">
        <input type="text" id="insp-yt-shot-title" class="insp-search-input" style="max-width:330px" value="${esc((item.title || 'YouTube frame').slice(0, 80))}" placeholder="Label for captured frame" />
        <span id="insp-yt-folder-wrap" style="display:flex;min-width:160px">${folderSelectHtml('insp-yt-folder', currentFolderValue())}</span>
        <label class="insp-check"><input type="checkbox" id="insp-yt-place-chk" checked /> Place on canvas</label>
        <button type="button" class="insp-btn primary" id="insp-yt-capture">Capture exact frame</button>
        <button type="button" class="insp-btn" id="insp-yt-poster">Import poster frame</button>
      </div>
      <div class="insp-b-sub" style="margin-top:8px"><b id="insp-yt-count">0</b> frame(s) captured from this video</div>
      <div class="insp-yt-shots" id="insp-yt-shots"></div>
    </div>
  </div>`;
  document.body.appendChild(ov);
  loadFolders().then(() => {
    if (!ov.isConnected) return;
    const w = ov.querySelector('#insp-yt-folder-wrap');
    if (w) w.innerHTML = folderSelectHtml('insp-yt-folder', currentFolderValue());
  });

  let ytPlayer = null;
  let pollTimer = null;
  let closed = false;
  let capturing = false;
  let capturedCount = 0;
  const capturedThumbs = [];
  const timeInput = ov.querySelector('#insp-yt-time');
  const nowEl = ov.querySelector('#insp-yt-now');
  const noteEl = ov.querySelector('#insp-yt-status-note');
  const baseNote = noteEl.textContent;

  const cleanup = () => {
    if (closed) return;
    closed = true;
    if (pollTimer) clearInterval(pollTimer);
    document.removeEventListener('keydown', onKey, true);
    try { if (ytPlayer && ytPlayer.destroy) ytPlayer.destroy(); } catch { /* ignore */ }
    ov.remove();
    if (S.tab === 'inspirations' && CV.hooks.loadCanvasData) CV.hooks.loadCanvasData({ quiet: true }).catch(() => {});
  };
  const onKey = e => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cleanup(); }
  };
  document.addEventListener('keydown', onKey, true);
  ov.addEventListener('mousedown', e => { if (e.target === ov) cleanup(); });
  ov.querySelector('#insp-yt-close')?.addEventListener('click', cleanup);

  const currentTimeVal = () => {
    const v = Number.parseFloat(timeInput.value);
    return Number.isFinite(v) && v >= 0 ? v : 0;
  };
  const setTimeVal = (t, seek) => {
    const val = Math.max(0, Math.round(t * 100) / 100);
    timeInput.value = String(val);
    if (nowEl) nowEl.textContent = fmtTime(val);
    if (seek && ytPlayer && ytPlayer.seekTo) {
      try { ytPlayer.seekTo(val, true); } catch { /* ignore */ }
    }
  };

  pollTimer = setInterval(() => {
    if (closed || !ytPlayer || !ytPlayer.getCurrentTime) return;
    try {
      const ct = ytPlayer.getCurrentTime();
      if (nowEl && typeof ct === 'number') nowEl.textContent = fmtTime(ct);
    } catch { /* player not ready yet */ }
  }, 250);

  ov.querySelectorAll('[data-nudge]').forEach(btn => {
    btn.addEventListener('click', () => {
      const d = Number(btn.dataset.nudge || '0');
      setTimeVal(currentTimeVal() + d, true);
    });
  });
  ov.querySelector('#insp-yt-seek')?.addEventListener('click', () => setTimeVal(currentTimeVal(), true));
  ov.querySelector('#insp-yt-pause-now')?.addEventListener('click', () => {
    if (ytPlayer && ytPlayer.getCurrentTime) {
      try {
        if (ytPlayer.pauseVideo) ytPlayer.pauseVideo();
        setTimeVal(ytPlayer.getCurrentTime(), false);
        return;
      } catch { /* fall through */ }
    }
    toast('Enter the timestamp (in seconds) from the video progress bar', false, 3200);
  });

  const appendShotPreview = (asset, label) => {
    capturedThumbs.push({ asset, label });
    const box = ov.querySelector('#insp-yt-shots');
    const cEl = ov.querySelector('#insp-yt-count');
    if (cEl) cEl.textContent = String(capturedCount);
    if (!box) return;
    box.innerHTML = capturedThumbs.map(x => `<div class="insp-yt-shot-item"><img src="${esc(mediaUrl(x.asset.thumb_path || x.asset.asset_path))}" alt="" /><div title="${esc(label)}">${esc(label)}</div></div>`).join('');
  };

  ov.querySelector('#insp-yt-capture')?.addEventListener('click', async e => {
    if (capturing) return;
    const t = currentTimeVal();
    const folderId = ov.querySelector('#insp-yt-folder')?.value || '';
    const place = ov.querySelector('#insp-yt-place-chk')?.checked !== false;
    const title = ov.querySelector('#insp-yt-shot-title')?.value || item.title || 'YouTube frame';
    capturing = true;
    const btn = e.currentTarget;
    btn.disabled = true;
    btn.textContent = 'Extracting frame…';
    noteEl.textContent = `Grabbing exact frame at ${fmtTime(t)} from video ${item.video_id} via yt-dlp + ffmpeg — keep window open…`;
    try {
      const res = await api('/api/v1/inspirations/youtube-shot', 'POST', {
        project_id: projId(),
        video_id: item.video_id,
        time_s: t,
        title,
        folder_id: folderId,
        place: false,
      });
      const asset = (res && res.asset) || res;
      if (place) await placeLocalAssets([asset], null);
      capturedCount++;
      appendShotPreview(asset, `${fmtTime(t)}${place ? ' · on board' : ' · in Assets'}`);
      noteEl.textContent = `Captured frame at ${fmtTime(t)}. Pause on another frame and click Capture exact frame to grab more from this video.`;
      toast('Frame captured and saved to Assets', false, 2600);
    } catch (err) {
      noteEl.textContent = baseNote;
      toast(err.message || 'Frame capture failed', true, 5600);
    } finally {
      capturing = false;
      btn.disabled = false;
      btn.textContent = 'Capture exact frame';
    }
  });

  ov.querySelector('#insp-yt-poster')?.addEventListener('click', async e => {
    const btn = e.currentTarget;
    if (btn.disabled) return;
    btn.disabled = true;
    btn.textContent = 'Importing…';
    try {
      const folderId = ov.querySelector('#insp-yt-folder')?.value || '';
      const place = ov.querySelector('#insp-yt-place-chk')?.checked !== false;
      const asset = await importYouTubePoster(item, place, folderId);
      capturedCount++;
      appendShotPreview(asset, `Poster${place ? ' · on board' : ''}`);
      toast('Poster frame imported', false, 2400);
    } catch (err) {
      toast(err.message || 'Poster import failed', true, 4200);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Import poster frame';
    }
  });

  const slot = ov.querySelector('#insp-yt-frame-target');
  const loadingEl = ov.querySelector('#insp-yt-loading');
  loadYouTubeIframeApi().then(YT => {
    if (closed || !slot || !slot.isConnected) return;
    if (loadingEl) loadingEl.remove();
    ytPlayer = new YT.Player('insp-yt-frame-target', {
      videoId: item.video_id,
      width: '100%',
      height: '100%',
      playerVars: { rel: 0, modestbranding: 1 },
      events: {
        onReady: () => {
          try { ytPlayer.seekTo(currentTimeVal(), true); } catch { /* ignore */ }
        },
        onStateChange: ev => {
          if (ev && ev.data === 2 && ytPlayer && ytPlayer.getCurrentTime) {
            try { setTimeVal(ytPlayer.getCurrentTime(), false); } catch { /* ignore */ }
          }
        },
        onError: () => {
          if (noteEl && !closed) noteEl.textContent = 'This video cannot be embedded by YouTube, but you can still type any timestamp (seconds) below and Capture exact frame from the server stream — or click Import poster frame.';
        },
      },
    });
  }).catch(err => {
    if (closed || !slot || !slot.isConnected) return;
    if (loadingEl) loadingEl.textContent = `${err.message} — using standard embedded player. Enter timestamp in seconds manually and click Capture exact frame.`;
    slot.innerHTML = `<iframe src="https://www.youtube.com/embed/${encodeURIComponent(item.video_id)}?rel=0" title="YouTube player" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe>`;
  });
}

function bindGlobalOnce() {
  if (globalBound) return;
  globalBound = true;
  window.addEventListener('flick:inspiration-at', e => {
    if (S.tab !== 'inspirations') return;
    openInspirationPicker({
      screenX: e.detail && e.detail.screenX,
      screenY: e.detail && e.detail.screenY,
    });
  });
}

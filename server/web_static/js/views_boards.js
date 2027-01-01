import { api, esc, icon, toast, openModal, closeModal, mediaUrl, readFileAsB64 } from './api.js';
import { S } from './state.js';
import { showExtMenu } from './ui_ext.js';
import { CV, reindexAssets, takeForNode, genForNode, shouldIgnoreCanvasPaste } from './cv_util.js';
import { openSendToSceneModal, buildReusePayloadsFromNodes } from './scene_reuse.js';
import { openSketchStudio, importStoryboarderFiles } from './sketch_studio.js';

const KIND_META = [
  { kind: 'character', label: 'Character Design', sub: 'Turnarounds, faces, outfits & character refs', icon: 'users', linkKind: 'character' },
  { kind: 'props', label: 'Props Design', sub: 'Prop designs, details & state variations', icon: 'layers', linkKind: 'prop' },
  { kind: 'environment', label: 'Environment Design', sub: 'Locations, angles, plates & palettes', icon: 'map', linkKind: 'location' },
  { kind: 'moodboard', label: 'Mood Boards', sub: 'External visual, video & audio inspiration', icon: 'spark', linkKind: '' },
];

let boards = [];
let activeBoardId = '';
let pendingOpenBoardId = '';
let data = null;
let selectedIds = new Set();
let selectedEdgeId = '';
let cam = { x: -80, y: -80, zoom: 1 };
let tagFilter = '';
let kindFilter = '';
let searchQuery = '';
let camSaveTimer = null;
let pasteDropCounter = 0;
let eventsBound = false;
let undoStack = [];
let redoStack = [];
let suppressCanvasUndo = false;

function uuidShort() {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-5);
}

function boardNodeById(id) {
  return data ? (data.nodes || []).find(n => n.id === id) || null : null;
}

function metaFor(nodeId) {
  return (data && data.metas ? data.metas : []).find(m => m.node_id === nodeId) || null;
}

function metaTags(m) {
  try { const a = JSON.parse((m && m.tags_json) || '[]'); return Array.isArray(a) ? a.map(String) : []; } catch { return []; }
}

function extraColor(nodeId) {
  const ex = (data && data.extras ? data.extras : []).find(e => e.node_id === nodeId);
  return ex ? ex.color || '' : '';
}

function takeById(id) {
  return (data && data.takes ? data.takes : []).find(t => t.id === id) || null;
}

function entityList(kind) {
  const b = S.bundle || {};
  if (kind === 'character') return (b.characters || []).map(x => x.row || x);
  if (kind === 'prop') return (b.props || []).map(x => x.row || x);
  if (kind === 'location') return (b.locations || []).map(x => x.row || x);
  return [];
}

function entityLabel(kind, id) {
  const e = entityList(kind).find(x => x.id === id);
  return e ? e.name : id.slice(0, 12);
}

function entityImageUrl(kind, id) {
  const e = entityList(kind).find(x => x.id === id);
  if (!e) return '';
  if (kind === 'character') return e.sheet_path || e.face_path || '';
  if (kind === 'prop') return e.asset_path || '';
  if (kind === 'location') {
    return e.asset_path || '';
  }
  return '';
}

function mediaInfoFor(n) {
  const t = takeById(n.ref_id) || (n.kind.startsWith('gen_') ? takeForNode(n) : null);
  if (t && t.asset_path) {
    const isVid = t.kind === 'video' || /\.(mp4|webm|mov)$/i.test(t.asset_path);
    return { kind: isVid ? 'video' : t.kind === 'audio' ? 'audio' : 'image', url: mediaUrl(t.asset_path), thumb: t.thumb_path ? mediaUrl(t.thumb_path) : '', dur: t.duration_ms || 0 };
  }
  const r = String(n.ref_id || '');
  if (n.kind === 'audio_ref' || n.kind === 'gen_audio') return { kind: 'audio', url: r.startsWith('/') || r.startsWith('http') || r.startsWith('blob:') ? mediaUrl(r) : '', thumb: '', dur: 0 };
  const isVideoKind = n.kind === 'video_ref' || n.kind === 'gen_video' || /\.(mp4|webm|mov)(\?|$)/i.test(r);
  if (!r || !r.startsWith('/') && !r.startsWith('http') && !r.startsWith('data:') && !r.startsWith('blob:')) {
    // entity-linked card with entity image
    return null;
  }
  return { kind: isVideoKind ? 'video' : 'image', url: r.startsWith('/media/') ? mediaUrl(r) : r, thumb: '', dur: 0 };
}

function cardImageFallback(n) {
  const m = metaFor(n.id);
  if (m && m.link_kind && m.link_id) {
    const u = entityImageUrl(m.link_kind, m.link_id);
    return u ? mediaUrl(u) : '';
  }
  return '';
}

function isMediaNode(n) {
  return n && ['image_ref', 'gen_frame', 'gen_image', 'video_ref', 'gen_video', 'audio_ref', 'gen_audio'].includes(n.kind);
}

function visibleFilteredNodes() {
  if (!data) return [];
  return (data.nodes || []).filter(n => {
    if (tagFilter && !metaTags(metaFor(n.id)).includes(tagFilter)) return false;
    if (kindFilter) {
      if (kindFilter === 'sections' && n.kind !== 'section') return false;
      if (kindFilter === 'notes' && !(n.kind === 'text_note' || n.kind === 'text_label')) return false;
      if (kindFilter === 'image' && !(isMediaNode(n) && (mediaInfoFor(n)?.kind || 'image') === 'image')) return false;
      if (kindFilter === 'video' && !(isMediaNode(n) && mediaInfoFor(n)?.kind === 'video')) return false;
      if (kindFilter === 'audio' && !(isMediaNode(n) && mediaInfoFor(n)?.kind === 'audio')) return false;
    }
    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      const m = metaFor(n.id);
      const hay = `${n.title || ''} ${n.body || ''} ${metaTags(m).join(' ')} ${(m && m.link_label) || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

async function apiBoard(path, method = 'GET', body = null) {
  return api(path, method, body);
}

async function boardBatch(ops) {
  if (!data || !ops.length) return null;
  return api(`/api/v1/canvases/${encodeURIComponent(data.canvas.id)}/batch`, 'POST', { base_rev: -1, ops });
}

function pushUndo(label, undoFn, redoFn) {
  undoStack.push({ label, undoFn, redoFn });
  if (undoStack.length > 50) undoStack.shift();
  redoStack = [];
}

async function doUndo() {
  const it = undoStack.pop();
  if (!it) { toast('Nothing to undo on this board'); return; }
  suppressCanvasUndo = true;
  try {
    await it.undoFn();
    redoStack.push(it);
    await reloadBoardQuiet();
  } catch (e) { toast(e.message || 'Undo failed', true); }
  finally { suppressCanvasUndo = false; }
}

async function doRedo() {
  const it = redoStack.pop();
  if (!it) return;
  try {
    await it.redoFn();
    undoStack.push(it);
    await reloadBoardQuiet();
  } catch (e) { toast(e.message || 'Redo failed', true); }
}

async function refreshBundle() {
  if (!S.projectId) return;
  try { S.bundle = await api(`/api/v1/projects/${S.projectId}`); } catch {}
}

function boardNodeMode(b) {
  if (!b) return false;
  try {
    const v = localStorage.getItem('bdNodeMode_' + b.id);
    if (v === '1') return true;
    if (v === '0') return false;
  } catch {}
  return b.kind !== 'moodboard';
}

function setDesignCtxForBoard(b) {
  if (b && boardNodeMode(b)) {
    S.designBoardCtx = { boardId: b.id, canvasId: b.canvas_id, kind: b.kind, title: b.title, category: b.category || '' };
    data = null;
    document.body.classList.add('design-node-canvas');
  } else {
    S.designBoardCtx = null;
    document.body.classList.remove('design-node-canvas');
  }
  if (document.body.classList.contains('tab-design')) {
    document.body.classList.toggle('insp-open', !!S.designBoardCtx && !!S.inspectorOpen);
  }
}

export async function renderBoardsView() {
  const host = document.getElementById('view');
  if (!host) return;
  bindGlobalEvents();
  await loadBoardsList();
  const targetId = pendingOpenBoardId || activeBoardId;
  pendingOpenBoardId = '';
  if (targetId && boards.some(b => b.id === targetId)) activeBoardId = targetId;
  else if (!activeBoardId || !boards.some(b => b.id === activeBoardId)) activeBoardId = boards.length ? boards[0].id : '';

  const activeB = boards.find(b => b.id === activeBoardId) || null;
  setDesignCtxForBoard(activeB);
  if (!activeB) data = null;
  if (S.designBoardCtx) { selectedIds = new Set(); selectedEdgeId = ''; tagFilter = ''; kindFilter = ''; searchQuery = ''; undoStack = []; redoStack = []; }

  host.innerHTML = `
    <div class="bd-shell" style="display:flex;height:100%;min-height:0;width:100%;background:#f7f6f2;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:#1d1d1f">
      <div id="bd-sidebar" style="width:236px;min-width:236px;background:#fff;border-right:1px solid #e4e2dd;display:flex;flex-direction:column;overflow-y:auto;padding:12px 10px"></div>
      <div id="bd-main-col" style="flex:1;min-width:0;display:flex;flex-direction:column;min-height:0"></div>
    </div>`;

  const shellEl = host.querySelector('.bd-shell');
  if (shellEl) {
    const topY = host.getBoundingClientRect().top || 100;
    shellEl.style.height = `${Math.max(500, window.innerHeight - topY - 6)}px`;
  }
  renderSidebar();

  const mainCol = document.getElementById('bd-main-col');
  if (!activeB || !mainCol) {
    if (mainCol) mainCol.innerHTML = `<div style="flex:1;display:flex;align-items:center;justify-content:center;color:#7a7870;font-size:13px;padding:30px;text-align:center">Select or create a board from the left panel — Character Design, Props Design and Environment Design use the full node canvas; Mood Boards use the categorized mood canvas.</div>`;
    return;
  }

  if (S.designBoardCtx) {
    mainCol.innerHTML = `<div id="bd-node-cv-mount" style="flex:1 1 auto;min-width:0;min-height:0;display:flex;flex-direction:column;overflow:hidden"></div>`;
    const mountEl = document.getElementById('bd-node-cv-mount');
    const { renderSceneCanvasView } = await import('./views_canvas.js');
    if (S.tab !== 'design' || !S.designBoardCtx || S.designBoardCtx.boardId !== activeB.id || !mountEl.isConnected) return;
    await renderSceneCanvasView(mountEl);
  } else {
    mainCol.innerHTML = `
      <div id="bd-topbar"></div>
      <div id="bd-filterbar"></div>
      <div id="bd-viewport" style="flex:1;min-height:0;position:relative;overflow:hidden;background-color:#f6f4ee;background-image:radial-gradient(#d5d1c7 1px, transparent 1px);touch-action:none;user-select:none">
        <div id="bd-world" style="position:absolute;left:0;top:0;transform-origin:0 0;width:1px;height:1px">
          <svg id="bd-svg" style="position:absolute;left:0;top:0;width:10px;height:10px;overflow:visible"></svg>
          <div id="bd-nodes"></div>
        </div>
        <div id="bd-empty-hint" style="display:none;position:absolute;left:50%;top:38%;transform:translate(-50%,-50%);text-align:center;color:#7a7870;font-size:12.5px;pointer-events:none"></div>
      </div>`;
    renderChromeBars();
    await loadBoard(activeB.id);
  }
}

function renderEmptyViewport(msg) {
  renderWorldTransform();
  const nodesEl = document.getElementById('bd-nodes');
  if (nodesEl) nodesEl.innerHTML = '';
  const svg = document.getElementById('bd-svg');
  if (svg) svg.innerHTML = '';
  const hint = document.getElementById('bd-empty-hint');
  if (hint) { hint.style.display = 'block'; hint.innerHTML = `<div style="font-size:15px;font-weight:600;margin-bottom:6px;color:#4a4944">Design & Mood Boards</div><div>${esc(msg)}</div>`; }
}

async function loadBoardsList() {
  if (!S.projectId) return;
  try {
    const r = await apiBoard(`/api/v1/projects/${encodeURIComponent(S.projectId)}/boards`);
    boards = (r && r.items) || [];
  } catch (e) {
    boards = [];
    toast(e.message || 'Could not load boards', true);
  }
}

function renderSidebar() {
  const el = document.getElementById('bd-sidebar');
  if (!el) return;
  let html = `<div style="font-size:13px;font-weight:700;margin:0 2px 10px;color:#141413">Design &amp; Mood</div>`;
  for (const km of KIND_META) {
    const list = boards.filter(b => b.kind === km.kind);
    html += `<div style="margin-bottom:12px">
      <div style="display:flex;align-items:center;justify-content:space-between;padding:4px 4px 6px">
        <span style="font-size:10.5px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;color:#6b6a65">${esc(km.label)}</span>
        <button type="button" class="bd-add-kind" data-kind="${km.kind}" title="New ${esc(km.label)} board" style="border:none;background:#f3f1ec;border-radius:5px;width:20px;height:20px;cursor:pointer;font-weight:700;color:#3a3935;line-height:1">+</button>
      </div>`;
    if (km.kind === 'moodboard') {
      const groups = new Map();
      for (const b of list) { const c = (b.category || '').trim() || 'General'; if (!groups.has(c)) groups.set(c, []); groups.get(c).push(b); }
      const cats = Array.from(groups.keys()).sort();
      for (const c of cats) {
        html += `<div style="display:flex;align-items:center;justify-content:space-between;padding:3px 4px 2px 8px;font-size:10px;font-weight:600;color:#8a5a44;text-transform:uppercase">
          <span>${esc(c)}</span>
          <button type="button" class="bd-add-cat-board" data-cat="${esc(c)}" title="New mood board in category ${esc(c)}" style="border:none;background:none;cursor:pointer;font-size:12px;color:#8a5a44">+</button>
        </div>`;
        for (const b of groups.get(c)) html += sidebarBoardRowHtml(b);
      }
      if (!list.length) html += `<div style="font-size:11px;color:#9a988f;padding:2px 6px">No mood boards yet</div>`;
      html += `<button type="button" id="bd-new-mood-cat" style="margin:4px 0 0 8px;border:1px dashed #ddd9d0;background:#fff;border-radius:6px;padding:3px 8px;font-size:10.5px;color:#6b6a65;cursor:pointer">+ New mood category</button>`;
    } else {
      for (const b of list) html += sidebarBoardRowHtml(b);
      if (!list.length) html += `<div style="font-size:11px;color:#9a988f;padding:2px 6px">None yet — click +</div>`;
    }
    html += `</div>`;
  }
  html += `<div style="margin-top:auto;padding-top:10px;border-top:1px solid #eceae5;font-size:10.5px;color:#8a887f;line-height:1.5;padding-left:4px">
    Character, Props &amp; Environment boards use the full Scene Canvas node engine — wire entities into generators, sketch, and push designs to canon bibles. Mood Boards use the categorized mood canvas.
  </div>`;
  el.innerHTML = html;

  el.querySelectorAll('.bd-add-kind').forEach(b => {
    b.onclick = () => createBoardFlow(b.dataset.kind, '', '');
  });
  el.querySelectorAll('.bd-add-cat-board').forEach(b => {
    b.onclick = () => createBoardFlow('moodboard', b.dataset.cat, '');
  });
  const mc = document.getElementById('bd-new-mood-cat');
  if (mc) mc.onclick = async () => {
    const cat = await askTextModal('New mood category', 'Category name (e.g. Color Palette, Lighting, Costumes)', '');
    if (!cat) return;
    const title = await askTextModal('New mood board in category', 'Board title', cat);
    if (title === null) return;
    await createBoardFlow('moodboard', cat, title || cat);
  };
  el.querySelectorAll('[data-board-row]').forEach(row => {
    row.onclick = async (e) => {
      if (e.target.closest('[data-board-more]')) return;
      await selectBoard(row.dataset.boardRow);
    };
  });
  el.querySelectorAll('[data-board-more]').forEach(btn => {
    btn.onclick = (e) => {
      e.stopPropagation();
      const b = boards.find(x => x.id === btn.dataset.boardMore);
      if (b) openBoardRowMenu(b, btn);
    };
  });
}

function sidebarBoardRowHtml(b) {
  const active = b.id === activeBoardId;
  return `<div data-board-row="${esc(b.id)}" style="display:flex;align-items:center;justify-content:space-between;gap:6px;padding:6px 8px;margin-bottom:2px;border-radius:7px;cursor:pointer;background:${active ? '#f0edf9' : 'transparent'};border:1px solid ${active ? '#d9cff5' : 'transparent'}">
    <span style="font-size:12px;font-weight:${active ? 600 : 500};color:${active ? '#3d2b8f' : '#2e2d29'};overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(b.title)}</span>
    <button type="button" data-board-more="${esc(b.id)}" style="border:none;background:none;cursor:pointer;color:#8a887f;padding:0 2px;flex-shrink:0">⋯</button>
  </div>`;
}

function openBoardRowMenu(b, btn) {
  const r = btn.getBoundingClientRect();
  showExtMenu(r.left - 140, r.bottom + 4, [
    { label: 'Open board', icon: 'grid', action: () => selectBoard(b.id) },
    { label: 'Rename', icon: 'pen', action: async () => {
      const name = await askTextModal('Rename board', 'Board name', b.title);
      if (!name) return;
      await apiBoard(`/api/v1/boards/${b.id}`, 'PATCH', { title: name });
      if (S.designBoardCtx && S.designBoardCtx.boardId === b.id) S.designBoardCtx.title = name;
      await loadBoardsList(); renderSidebar(); renderChromeBars();
      if (S.designBoardCtx && CV.hooks.syncAll) CV.hooks.syncAll();
    } },
    { label: boardNodeMode(b) ? 'Switch to Mood Board canvas' : 'Switch to Node canvas (Scene Canvas engine)', icon: 'grid', action: async () => {
      const nextNode = !boardNodeMode(b);
      try { localStorage.setItem('bdNodeMode_' + b.id, nextNode ? '1' : '0'); } catch {}
      if (activeBoardId === b.id) await renderBoardsView();
    } },
    { label: 'Duplicate board', icon: 'plus', action: () => duplicateBoard(b) },
    { label: 'Delete board', icon: 'x', danger: true, action: async () => {
      const ok = await confirmBoxModal(`Delete board “${b.title}”?`, 'Board cards on this board are removed from the board (your bible & media library files are kept).');
      if (!ok) return;
      await apiBoard(`/api/v1/boards/${b.id}`, 'DELETE');
      if (activeBoardId === b.id) { activeBoardId = ''; data = null; S.designBoardCtx = null; document.body.classList.remove('design-node-canvas'); undoStack = []; redoStack = []; }
      await loadBoardsList();
      await renderBoardsView();
      toast('Board deleted');
    } },
  ]);
}

async function createBoardFlow(kind, category = '', presetTitle = '') {
  const km = KIND_META.find(k => k.kind === kind) || KIND_META[3];
  let title = presetTitle;
  if (!title) {
    const defaultTitle = kind === 'moodboard' ? `${category || 'Mood'} Board` : `${km.label} Board`;
    const ans = await askTextModal(`New ${km.label} board`, 'Board name', defaultTitle);
    if (ans === null) return;
    title = ans || defaultTitle;
  }
  try {
    const bp = await apiBoard(`/api/v1/projects/${encodeURIComponent(S.projectId)}/boards`, 'POST', {
      kind, title, category, template: 'starter',
    });
    await loadBoardsList();
    activeBoardId = bp.board.id;
    undoStack = []; redoStack = [];
    selectedIds.clear();
    tagFilter = ''; kindFilter = ''; searchQuery = '';
    await renderBoardsView();
  } catch (e) {
    toast(e.message || 'Could not create board', true, 4800);
  }
}

async function duplicateBoard(srcBoard) {
  const bp = await apiBoard(`/api/v1/boards/${srcBoard.id}`);
  const created = await apiBoard(`/api/v1/projects/${encodeURIComponent(S.projectId)}/boards`, 'POST', {
    kind: srcBoard.kind, title: `${srcBoard.title} Copy`, category: srcBoard.category || '', template: 'blank',
  });
  const dstCid = created.canvas.id;
  const ops = [];
  const idMap = new Map();
  for (const n of (bp.nodes || [])) {
    const nid = `nd_${uuidShort()}_${idMap.size}`;
    idMap.set(n.id, nid);
    ops.push({ op: 'add', id: nid, kind: n.kind, ref_id: n.ref_id || '', title: n.title || '', body: n.body || '', parent_id: n.parent_id || '', x: n.x, y: n.y, w: n.w, h: n.h, locked: n.locked || 0, color: (bp.extras.find(e => e.node_id === n.id) || {}).color || undefined });
  }
  // Remap parent_id now that ids are mapped
  for (const o of ops) {
    if (o.parent_id) o.parent_id = idMap.get(o.parent_id) || '';
  }
  if (ops.length) await api(`/api/v1/canvases/${dstCid}/batch`, 'POST', { base_rev: -1, ops });
  const metaItems = [];
  for (const n of (bp.nodes || [])) {
    const m = (bp.metas || []).find(x => x.node_id === n.id);
    if (m) metaItems.push({ node_id: idMap.get(n.id), tags_json: m.tags_json, link_kind: m.link_kind, link_id: m.link_id, link_label: m.link_label });
  }
  if (metaItems.length) await apiBoard(`/api/v1/boards/${created.board.id}/meta-batch`, 'POST', { items: metaItems });
  await loadBoardsList();
  activeBoardId = created.board.id;
  await renderBoardsView();
  toast('Board duplicated');
}

async function selectBoard(boardId) {
  if (activeBoardId === boardId && (data || (S.designBoardCtx && S.designBoardCtx.boardId === boardId))) return;
  if (data && !S.designBoardCtx) await flushCamSave().catch(() => {});
  activeBoardId = boardId;
  selectedIds.clear(); selectedEdgeId = ''; tagFilter = ''; kindFilter = ''; searchQuery = '';
  undoStack = []; redoStack = [];
  if (S.designBoardCtx) {
    import('./cv_imgpanel.js').then(m => m.closeImagePanel && m.closeImagePanel()).catch(() => {});
    import('./cv_video_panel.js').then(m => m.closeVideoPanel && m.closeVideoPanel()).catch(() => {});
  }
  await renderBoardsView();
}

async function loadBoard(boardId) {
  try {
    const bp = await apiBoard(`/api/v1/boards/${encodeURIComponent(boardId)}`);
    data = bp;
    const c = bp.canvas || {};
    cam = { x: Number(c.cam_x) || 0, y: Number(c.cam_y) || 0, zoom: Number(c.cam_zoom) || 1 };
    renderChromeBars();
    renderAllBoardDom();
  } catch (e) {
    toast(e.message || 'Could not load board', true);
  }
}

async function reloadBoardQuiet() {
  if (!activeBoardId) return;
  if (S.designBoardCtx && S.designBoardCtx.boardId === activeBoardId) {
    if (CV.hooks.loadCanvasData) await CV.hooks.loadCanvasData({ quiet: true }).catch(() => {});
    if (CV.hooks.syncAll) CV.hooks.syncAll();
    return;
  }
  try {
    data = await apiBoard(`/api/v1/boards/${encodeURIComponent(activeBoardId)}`);
    renderChromeBars();
    renderAllBoardDom();
  } catch {}
}

function renderChromeBars() {
  const tb = document.getElementById('bd-topbar');
  const fb = document.getElementById('bd-filterbar');
  const b = data ? data.board : boards.find(x => x.id === activeBoardId);
  if (!b) {
    if (tb) tb.innerHTML = `<div style="padding:14px 18px;background:#fff;border-bottom:1px solid #e4e2dd;font-size:13px;color:#6b6a65">Select or create a board from the left panel — Character Design, Props Design, Environment Design or categorized Mood Boards.</div>`;
    if (fb) fb.innerHTML = '';
    return;
  }
  const km = KIND_META.find(k => k.kind === b.kind) || (b.kind === 'inspiration' ? { label: 'References & Inspirations' } : KIND_META[3]);
  if (tb) {
    tb.innerHTML = `
      <div style="background:#fff;border-bottom:1px solid #e4e2dd;padding:8px 14px;display:flex;align-items:center;gap:8px;flex-wrap:wrap">
        <span class="bd-kind-pill" style="font-size:10.5px;font-weight:700;padding:4px 9px;border-radius:999px;background:#f1eef9;color:#4a2fb5;white-space:nowrap">${esc(km.label)}</span>
        <input id="bd-title-inp" value="${esc(b.title)}" title="Board name (click to edit)" style="font-size:15px;font-weight:650;border:1px solid transparent;border-radius:6px;padding:4px 8px;min-width:140px;max-width:280px;background:transparent">
        <input id="bd-cat-inp" value="${esc(b.category || '')}" placeholder="Category / tag" title="Board category — used to group Mood Boards" style="width:130px;font-size:11.5px;border:1px solid #e4e2dd;border-radius:6px;padding:5px 8px;background:#faf9f7">
        <button type="button" class="btn sm" data-bd-act="upload" title="Upload external images, videos or audio onto this board">Upload media</button>
        <input type="file" id="bd-file-inp" multiple accept="image/*,video/*,audio/*" style="display:none">
        <button type="button" class="btn sm" data-bd-act="note" title="Add sticky note">+ Note</button>
        <button type="button" class="btn sm" data-bd-act="section" title="Add category section frame">+ Section</button>
        <button type="button" class="btn sm" data-bd-act="sketch" title="Open Sketch Studio to draw blocking sketches for AI">✎ Sketch</button>
        <button type="button" class="btn sm" data-bd-act="import-sb" title="Import a Wonder Unit Storyboarder .storyboarder folder (storyboarder.json + images/)">Import Storyboarder</button>
        <input type="file" id="bd-sb-dir-inp" webkitdirectory multiple style="display:none">
        <button type="button" class="btn sm" data-bd-act="link-entity" title="Link selected cards to a Character, Prop or Location — or place a linked entity card">Link entity</button>
        <button type="button" class="btn sm" data-bd-act="send-scene" title="Send selected media cards onto a scene canvas (same media file, $0)">Send to scene…</button>
        <button type="button" class="btn sm" data-bd-act="tidy" title="Tidy cards into a clean grid">Tidy</button>
      </div>`;
    const ti = document.getElementById('bd-title-inp');
    if (ti) ti.onchange = async () => {
      const t = ti.value.trim() || 'Board';
      try { await apiBoard(`/api/v1/boards/${b.id}`, 'PATCH', { title: t }); b.title = t; await loadBoardsList(); renderSidebar(); } catch (e) { toast(e.message, true); }
    };
    const ci = document.getElementById('bd-cat-inp');
    if (ci) ci.onchange = async () => {
      const c = ci.value.trim();
      try { await apiBoard(`/api/v1/boards/${b.id}`, 'PATCH', { category: c }); b.category = c; await loadBoardsList(); renderSidebar(); } catch (e) { toast(e.message, true); }
    };
    const fi = document.getElementById('bd-file-inp');
    if (fi) fi.onchange = async () => {
      if (fi.files && fi.files.length) await uploadFilesToBoard(Array.from(fi.files), viewportCenterWorld(), {});
      fi.value = '';
    };
    const sbDir = document.getElementById('bd-sb-dir-inp');
    if (sbDir) sbDir.onchange = async () => {
      if (sbDir.files && sbDir.files.length) await handleStoryboarderImport(Array.from(sbDir.files));
      sbDir.value = '';
    };
    tb.querySelectorAll('[data-bd-act]').forEach(btn => {
      btn.onclick = async () => {
        const act = btn.dataset.bdAct;
        if (act === 'upload') { if (fi) fi.click(); }
        else if (act === 'import-sb') { if (sbDir) sbDir.click(); }
        else if (act === 'note') await addTextCard('text_note', viewportCenterWorld(), 'Note…');
        else if (act === 'section') await addSectionCard(viewportCenterWorld());
        else if (act === 'sketch') openSketchFromBoard();
        else if (act === 'link-entity') openLinkEntityModal(Array.from(selectedIds), km.linkKind || '');
        else if (act === 'send-scene') sendSelectionToScene();
        else if (act === 'tidy') tidyBoardCards();
      };
    });
  }

  if (fb) {
    const allTags = new Set();
    for (const m of ((data && data.metas) || [])) metaTags(m).forEach(t => allTags.add(t));
    const tags = Array.from(allTags).sort().slice(0, 40);
    fb.innerHTML = `
      <div style="display:flex;align-items:center;gap:8px;padding:6px 14px;background:#faf9f7;border-bottom:1px solid #eceae5;flex-wrap:wrap;font-size:11.5px">
        <input id="bd-search-inp" placeholder="Search cards…" value="${esc(searchQuery)}" style="width:170px;border:1px solid #dcd9d2;border-radius:6px;padding:4px 8px;font-size:11.5px">
        <select id="bd-kind-filter" class="as-sel" style="font-size:11px">
          ${[['', 'All types'], ['image', 'Images'], ['video', 'Video'], ['audio', 'Audio'], ['notes', 'Notes'], ['sections', 'Sections']].map(([v, l]) => `<option value="${v}" ${kindFilter === v ? 'selected' : ''}>${l}</option>`).join('')}
        </select>
        <div style="display:flex;gap:4px;flex-wrap:wrap;align-items:center">
          ${tags.map(t => `<button type="button" data-bd-tag="${esc(t)}" style="border:1px solid ${tagFilter === t ? '#4a2fb5' : '#dedbd3'};background:${tagFilter === t ? '#efeaf9' : '#fff'};color:${tagFilter === t ? '#3d2b8f' : '#4a4944'};border-radius:999px;padding:2px 8px;font-size:10.5px;cursor:pointer">#${esc(t)}</button>`).join('')}
        </div>
        <div style="flex:1"></div>
        <button type="button" class="btn sm" data-bd-z="out" style="padding:2px 8px">−</button>
        <span style="font-size:11px;min-width:38px;text-align:center" id="bd-zoom-lbl">${Math.round(cam.zoom * 100)}%</span>
        <button type="button" class="btn sm" data-bd-z="in" style="padding:2px 8px">+</button>
        <button type="button" class="btn sm" data-bd-z="fit" style="font-size:11px">Fit</button>
        <button type="button" class="btn sm" data-bd-act="undo" title="Undo board edit (Ctrl+Z)" ${undoStack.length ? '' : 'disabled'}>↶</button>
        <button type="button" class="btn sm" data-bd-act="redo" title="Redo (Ctrl+Shift+Z)" ${redoStack.length ? '' : 'disabled'}>↷</button>
        <span style="color:#8a887f;font-size:11px">${data ? data.nodes.length : 0} cards · ${selectedIds.size} selected</span>
      </div>`;
    const si = document.getElementById('bd-search-inp');
    if (si) {
      let t = null;
      si.oninput = () => { clearTimeout(t); t = setTimeout(() => { searchQuery = si.value.trim(); applyFilterVisibilityOnly(); }, 160); };
    }
    const kf = document.getElementById('bd-kind-filter');
    if (kf) kf.onchange = () => { kindFilter = kf.value; applyFilterVisibilityOnly(); };
    fb.querySelectorAll('[data-bd-tag]').forEach(btn => {
      btn.onclick = () => { tagFilter = tagFilter === btn.dataset.bdTag ? '' : btn.dataset.bdTag; renderChromeBars(); applyFilterVisibilityOnly(); };
    });
    fb.querySelectorAll('[data-bd-z]').forEach(btn => {
      btn.onclick = () => {
        const mode = btn.dataset.bdZ;
        if (mode === 'fit') fitAllCards();
        else zoomAtCenter(mode === 'in' ? 1.15 : 1 / 1.15);
      };
    });
    const ubtn = fb.querySelector('[data-bd-act="undo"]');
    const rbtn = fb.querySelector('[data-bd-act="redo"]');
    if (ubtn) ubtn.onclick = doUndo;
    if (rbtn) rbtn.onclick = doRedo;
  }
}

function applyFilterVisibilityOnly() {
  const wrap = document.getElementById('bd-nodes');
  if (!wrap) return;
  const allowed = new Set(visibleFilteredNodes().map(n => n.id));
  // Keep children of sections hidden if filtered? Show only allowed nodes directly (sections filter independently)
  wrap.querySelectorAll('[data-bd-node]').forEach(el => {
    const id = el.dataset.bdNode;
    el.style.display = allowed.has(id) ? '' : 'none';
  });
}

function renderAllBoardDom() {
  const wrap = document.getElementById('bd-nodes');
  if (!wrap || !data) return;
  const nodes = data.nodes || [];
  const nonSec = nodes.filter(n => n.kind !== 'section');
  const hint = document.getElementById('bd-empty-hint');
  if (hint) {
    hint.style.display = nodes.length ? 'none' : 'block';
    hint.innerHTML = nodes.length ? '' : `<div style="font-size:14px;font-weight:600;margin-bottom:6px;color:#4a4944">This board is ready</div><div>Upload media, press Ctrl+V to paste references, drop files here, or click + Note / ✎ Sketch.</div>`;
  }

  const sorted = nodes.slice().sort((a, b) => (a.kind === 'section' ? 0 : 1) - (b.kind === 'section' ? 0 : 1));
  wrap.innerHTML = sorted.map(n => cardDomHtml(n)).join('');

  for (const n of sorted) {
    const el = wrap.querySelector(`[data-bd-node="${CSS.escape(n.id)}"]`);
    if (!el) continue;
    el.style.left = `${n.x}px`;
    el.style.top = `${n.y}px`;
    el.style.width = `${n.w}px`;
    el.style.height = `${n.h}px`;
    el.classList.toggle('bd-sel', selectedIds.has(n.id));
    bindCardDomEvents(el, n);
  }
  renderEdgesSvg();
  renderWorldTransform();
  applyFilterVisibilityOnly();
}

function hexToRgba(hex, alpha) {
  const m = String(hex || '').match(/^#([0-9a-f]{6})$/i);
  if (!m) return `rgba(232,229,245,${alpha})`;
  const v = parseInt(m[1], 16);
  return `rgba(${(v >> 16) & 255},${(v >> 8) & 255},${v & 255},${alpha})`;
}

function cardDomHtml(n) {
  const sel = selectedIds.has(n.id) ? 'box-shadow:0 0 0 2px #5b3df0, 0 8px 22px rgba(0,0,0,.1);' : 'box-shadow:0 2px 8px rgba(0,0,0,.07);';
  if (n.kind === 'section') {
    const col = extraColor(n.id) || '#e8e3f5';
    return `<div class="bd-card bd-sec" data-bd-node="${esc(n.id)}" style="position:absolute;border-radius:14px;border:2px solid ${hexToRgba(col, 0.65)};background:${hexToRgba(col, 0.28)};z-index:0;">
      <div style="display:flex;align-items:center;gap:6px;padding:10px 12px 4px;cursor:grab" data-bd-draghead="1">
        <span data-bd-color="${esc(n.id)}" title="Cycle section color" style="width:12px;height:12px;border-radius:50%;background:${col};border:1px solid rgba(0,0,0,.15);cursor:pointer;flex-shrink:0"></span>
        <input class="bd-sec-title" value="${esc(n.title || 'Section')}" data-sec-title="${esc(n.id)}" style="flex:1;min-width:0;border:none;background:transparent;font-size:14px;font-weight:700;color:#2e2d29;outline:none">
        <button type="button" data-bd-del="${esc(n.id)}" title="Delete section frame (cards inside stay)" style="border:none;background:none;cursor:pointer;color:#6b6a65;font-size:14px;padding:0 3px">×</button>
      </div>
    </div>`;
  }

  if (n.kind === 'text_note') {
    const col = extraColor(n.id) || '#fff7cc';
    return `<div class="bd-card bd-note" data-bd-node="${esc(n.id)}" style="position:absolute;border-radius:10px;background:${col};border:1px solid rgba(0,0,0,.08);${sel}display:flex;flex-direction:column;z-index:2;overflow:hidden">
      <div style="display:flex;align-items:center;justify-content:space-between;padding:6px 9px;cursor:grab;background:rgba(0,0,0,.035)" data-bd-draghead="1">
        <span style="font-size:10.5px;font-weight:700;color:#5a5436">⋮⋮ NOTE</span>
        <div style="display:flex;gap:4px">
          <button type="button" data-bd-tagbtn="${esc(n.id)}" title="Tags & links" style="border:none;background:none;cursor:pointer;font-size:11px;padding:0 3px">#</button>
          <button type="button" data-bd-del="${esc(n.id)}" style="border:none;background:none;cursor:pointer;font-size:13px;color:#5a5436;padding:0 2px">×</button>
        </div>
      </div>
      <textarea data-note-body="${esc(n.id)}" style="flex:1;width:100%;box-sizing:border-box;border:none;background:transparent;resize:none;padding:8px 10px;font-size:12.5px;line-height:1.45;color:#2e2b1e;outline:none;font-family:inherit">${esc(n.body || '')}</textarea>
      <div class="bd-tag-row" style="padding:0 8px 5px">${tagChipsHtml(n)}</div>
      ${portDotHtml(n)}
    </div>`;
  }

  if (n.kind === 'text_label') {
    return `<div class="bd-card bd-label" data-bd-node="${esc(n.id)}" style="position:absolute;display:flex;align-items:center;gap:4px;background:rgba(255,255,255,.75);border-radius:8px;padding:4px 8px;${sel}z-index:2">
      <span style="cursor:grab;color:#a29f96;font-size:12px" data-bd-draghead="1">⋮⋮</span>
      <input data-label-body="${esc(n.id)}" value="${esc(n.body || n.title || 'Label')}" style="flex:1;border:none;background:transparent;font-size:16px;font-weight:700;color:#1d1d1f;outline:none">
      <button type="button" data-bd-del="${esc(n.id)}" style="border:none;background:none;cursor:pointer;font-size:13px;color:#8a887f">×</button>
      ${portDotHtml(n)}
    </div>`;
  }

  // Media card
  const m = mediaInfoFor(n);
  let mediaHtml = '';
  if (m && m.kind === 'video') {
    mediaHtml = `<video src="${esc(m.url)}" ${m.thumb ? `poster="${esc(m.thumb)}"` : ''} controls muted playsinline loop preload="metadata" style="width:100%;height:100%;object-fit:contain;background:#141414;display:block"></video>`;
  } else if (m && m.kind === 'audio') {
    mediaHtml = `<div style="height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;background:#f5f3ee;padding:12px;box-sizing:border-box;gap:8px">
      <div style="font-size:11px;font-weight:700;color:#5b5a54">AUDIO REFERENCE</div>
      <audio src="${esc(m.url)}" controls style="width:95%"></audio>
    </div>`;
  } else {
    const src = (m && m.url) || cardImageFallback(n);
    mediaHtml = src
      ? `<img src="${esc(src)}" alt="" draggable="false" style="width:100%;height:100%;object-fit:contain;background:#f1f0ec;display:block">`
      : `<div style="height:100%;min-height:120px;display:flex;align-items:center;justify-content:center;background:#f4f3ef;color:#8a887f;font-size:12px">${m && m.url ? '' : 'Link media or entity image'}</div>`;
  }

  return `<div class="bd-card bd-media" data-bd-node="${esc(n.id)}" style="position:absolute;border-radius:11px;background:#fff;border:1px solid #e2dfd7;${sel}display:flex;flex-direction:column;z-index:2;overflow:hidden">
    <div class="bd-media-body" data-bd-dragbody="1" style="flex:1;min-height:0;position:relative;cursor:grab">${mediaHtml}
      <div style="position:absolute;top:6px;right:6px;display:flex;gap:4px">
        ${(m && m.kind === 'image') || cardImageFallback(n) ? `<button type="button" data-bd-sketch="${esc(n.id)}" title="Sketch over this reference (annotate for AI)" style="border:none;background:rgba(255,255,255,.92);border-radius:6px;padding:3px 7px;font-size:11px;font-weight:600;cursor:pointer;box-shadow:0 1px 4px rgba(0,0,0,.12)">✎ Sketch</button>` : ''}
        <button type="button" data-bd-del="${esc(n.id)}" title="Remove from board (keeps file)" style="border:none;background:rgba(255,255,255,.92);border-radius:6px;padding:1px 7px;font-size:13px;cursor:pointer;box-shadow:0 1px 4px rgba(0,0,0,.12)">×</button>
      </div>
    </div>
    <div style="padding:5px 8px 6px;border-top:1px solid #f0eee9;background:#fff">
      <input data-media-title="${esc(n.id)}" value="${esc(n.title || '')}" placeholder="Label…" style="width:100%;box-sizing:border-box;border:none;font-size:11.5px;font-weight:600;color:#2a2926;outline:none;background:transparent;padding:0 0 3px">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:4px;flex-wrap:wrap">
        <div class="bd-tag-row" style="display:flex;gap:3px;flex-wrap:wrap">${tagChipsHtml(n)}</div>
        <button type="button" data-bd-entitybtn="${esc(n.id)}" title="Link to Character, Prop or Location" style="border:none;background:#f3f1ec;border-radius:4px;padding:1px 5px;font-size:9.5px;color:#5b5a54;cursor:pointer">${linkedBadgeText(n)}</button>
      </div>
    </div>
    ${portDotHtml(n)}
  </div>`;
}

function linkedBadgeText(n) {
  const m = metaFor(n.id);
  if (m && m.link_kind && m.link_label) return `↔ ${m.link_label.slice(0, 16)}`;
  return '+ Link';
}

function tagChipsHtml(n) {
  const tags = metaTags(metaFor(n.id)).slice(0, 5);
  return tags.map(t => `<button type="button" data-bd-tag="${esc(t)}" style="border:none;background:#efeaf9;color:#4a2fb5;border-radius:999px;padding:0 5px;font-size:9.5px;cursor:pointer">#${esc(t)}</button>`).join('');
}

function portDotHtml(n) {
  if (n.kind === 'section') return '';
  return `<span data-bd-port="${esc(n.id)}" title="Drag to connect wire to another card" style="position:absolute;right:-6px;top:50%;width:11px;height:11px;border-radius:50%;background:#5b3df0;border:2px solid #fff;cursor:crosshair;z-index:5;transform:translateY(-50%);box-shadow:0 1px 4px rgba(0,0,0,.25)"></span>`;
}

function bindCardDomEvents(el, n) {
  el.addEventListener('pointerdown', e => {
    if (e.target.closest('[data-bd-port]') || e.target.closest('button, input, textarea, audio, video, select')) return;
    if (n.kind !== 'section' && !e.target.closest('[data-bd-dragbody], [data-bd-draghead], .bd-card')) return;
    startCardDrag(e, n.id);
  });
  el.addEventListener('click', e => {
    if (e.target.closest('button, input, textarea, audio, video')) return;
    if (e.shiftKey || e.ctrlKey || e.metaKey) {
      if (selectedIds.has(n.id)) selectedIds.delete(n.id); else selectedIds.add(n.id);
    } else if (!selectedIds.has(n.id)) {
      selectedIds = new Set([n.id]);
    }
    updateSelectionDomOnly();
  });
  el.addEventListener('contextmenu', e => {
    e.preventDefault();
    e.stopPropagation();
    if (!selectedIds.has(n.id)) selectedIds = new Set([n.id]);
    updateSelectionDomOnly();
    openCardContextMenu(n.id, e.clientX, e.clientY);
  });

  const delBtn = el.querySelector(`[data-bd-del="${CSS.escape(n.id)}"]`);
  if (delBtn) delBtn.onclick = e => { e.stopPropagation(); deleteNodesByIds([n.id]); };

  const colDot = el.querySelector(`[data-bd-color="${CSS.escape(n.id)}"]`);
  if (colDot) colDot.onclick = e => { e.stopPropagation(); cycleNodeColor(n.id); };

  const tagBtn = el.querySelector(`[data-bd-tagbtn="${CSS.escape(n.id)}"]`);
  if (tagBtn) tagBtn.onclick = e => { e.stopPropagation(); openMetaTagsModal(n.id); };

  const entBtn = el.querySelector(`[data-bd-entitybtn="${CSS.escape(n.id)}"]`);
  if (entBtn) entBtn.onclick = e => { e.stopPropagation(); openEntityChipMenu(n.id, entBtn); };

  const skBtn = el.querySelector(`[data-bd-sketch="${CSS.escape(n.id)}"]`);
  if (skBtn) skBtn.onclick = e => { e.stopPropagation(); const src = mediaInfoFor(n); openSketchOverImage(src ? src.url : '', n); };

  el.querySelectorAll('[data-bd-tag]').forEach(b => {
    b.onclick = e => { e.stopPropagation(); tagFilter = tagFilter === b.dataset.bdTag ? '' : b.dataset.bdTag; renderChromeBars(); applyFilterVisibilityOnly(); };
  });

  const secInp = el.querySelector(`[data-sec-title="${CSS.escape(n.id)}"]`);
  if (secInp) secInp.onchange = () => { const v = secInp.value.trim() || 'Section'; updateNodesSimple([n.id], { title: v }); };

  const noteTa = el.querySelector(`[data-note-body="${CSS.escape(n.id)}"]`);
  if (noteTa) {
    let t = null;
    noteTa.oninput = () => { n.body = noteTa.value; clearTimeout(t); t = setTimeout(() => updateNodesSimple([n.id], { body: noteTa.value }, false), 500); };
  }
  const lblInp = el.querySelector(`[data-label-body="${CSS.escape(n.id)}"]`);
  if (lblInp) lblInp.onchange = () => updateNodesSimple([n.id], { body: lblInp.value, title: lblInp.value });
  const titleInp = el.querySelector(`[data-media-title="${CSS.escape(n.id)}"]`);
  if (titleInp) titleInp.onchange = () => updateNodesSimple([n.id], { title: titleInp.value });

  const port = el.querySelector(`[data-bd-port="${CSS.escape(n.id)}"]`);
  if (port) port.onpointerdown = e => { e.preventDefault(); e.stopPropagation(); startWireDrag(n.id, e); };
}

function updateSelectionDomOnly() {
  const wrap = document.getElementById('bd-nodes');
  if (wrap) {
    wrap.querySelectorAll('[data-bd-node]').forEach(el => {
      el.classList.toggle('bd-sel', selectedIds.has(el.dataset.bdNode));
      const hasSel = el.classList.contains('bd-sel');
      el.style.boxShadow = hasSel ? '0 0 0 2px #5b3df0, 0 8px 22px rgba(0,0,0,.1)' : (el.classList.contains('bd-sec') ? '' : '0 2px 8px rgba(0,0,0,.07)');
    });
  }
  const countSpan = document.getElementById('bd-filterbar')?.querySelector('span:last-child');
  if (countSpan && data) countSpan.textContent = `${data.nodes.length} cards · ${selectedIds.size} selected`;
}

function renderEdgesSvg() {
  const svg = document.getElementById('bd-svg');
  if (!svg || !data) return;
  const map = new Map(data.nodes.map(n => [n.id, n]));
  let html = `<defs><marker id="bd-arr" markerWidth="9" markerHeight="9" refX="8" refY="4.5" orient="auto"><path d="M0,0 L9,4.5 L0,9 z" fill="#8b6ff0"/></marker></defs>`;
  for (const e of (data.edges || [])) {
    const a = map.get(e.src_id), b = map.get(e.dst_id);
    if (!a || !b) continue;
    const x1 = a.x + a.w, y1 = a.y + a.h / 2, x2 = b.x, y2 = b.y + b.h / 2;
    const style = (typeof localStorage !== 'undefined' && localStorage.getItem('cvWireStyle')) || 'spline';
    let d = '';
    if (style === 'straight') d = `M${x1},${y1} L${x2},${y2}`;
    else if (style === 'pipeline') { const mx = (x1 + x2) / 2; d = `M${x1},${y1} L${mx},${y1} L${mx},${y2} L${x2},${y2}`; }
    else { const c = Math.max(40, Math.abs(x2 - x1) * 0.45); d = `M${x1},${y1} C${x1 + c},${y1} ${x2 - c},${y2} ${x2},${y2}`; }
    const sel = selectedEdgeId === e.id;
    html += `<path d="${d}" fill="none" stroke="${sel ? '#5b3df0' : '#9d86e8'}" stroke-width="${sel ? 3 : 2}" data-bd-edge="${esc(e.id)}" style="pointer-events:stroke;cursor:pointer" marker-end="url(#bd-arr)"><title>Click to select wire · Delete removes it</title></path>`;
  }
  svg.innerHTML = html;
  svg.querySelectorAll('[data-bd-edge]').forEach(p => {
    p.addEventListener('click', e => { e.stopPropagation(); selectedEdgeId = p.dataset.bdEdge; selectedIds.clear(); updateSelectionDomOnly(); renderEdgesSvg(); });
  });
}

function renderWorldTransform() {
  const world = document.getElementById('bd-world');
  const vp = document.getElementById('bd-viewport');
  if (world) world.style.transform = `translate(${-cam.x * cam.zoom}px, ${-cam.y * cam.zoom}px) scale(${cam.zoom})`;
  if (vp) {
    const s = 26 * cam.zoom;
    vp.style.backgroundSize = `${s}px ${s}px`;
    vp.style.backgroundPosition = `${-cam.x * cam.zoom}px ${-cam.y * cam.zoom}px`;
  }
  const zl = document.getElementById('bd-zoom-lbl');
  if (zl) zl.textContent = `${Math.round(cam.zoom * 100)}%`;
}

function scheduleCamSave() {
  if (!activeBoardId) return;
  clearTimeout(camSaveTimer);
  camSaveTimer = setTimeout(async () => {
    if (!activeBoardId) return;
    try { await apiBoard(`/api/v1/boards/${encodeURIComponent(activeBoardId)}`, 'PATCH', { cam_x: cam.x, cam_y: cam.y, cam_zoom: cam.zoom }); } catch {}
  }, 650);
}

async function flushCamSave() {
  if (!camSaveTimer || !activeBoardId) return;
  clearTimeout(camSaveTimer); camSaveTimer = null;
  try { await apiBoard(`/api/v1/boards/${encodeURIComponent(activeBoardId)}`, 'PATCH', { cam_x: cam.x, cam_y: cam.y, cam_zoom: cam.zoom }); } catch {}
}

function screenToBoardWorld(clientX, clientY) {
  const vp = document.getElementById('bd-viewport');
  const r = vp ? vp.getBoundingClientRect() : { left: 0, top: 0 };
  return { x: (clientX - r.left) / cam.zoom + cam.x, y: (clientY - r.top) / cam.zoom + cam.y };
}

function viewportCenterWorld() {
  const vp = document.getElementById('bd-viewport');
  const r = vp ? vp.getBoundingClientRect() : { width: 900, height: 600 };
  return { x: r.width / (2 * cam.zoom) + cam.x - 180, y: r.height / (2 * cam.zoom) + cam.y - 130 };
}

function fitAllCards() {
  if (!data || !data.nodes.length) return;
  const vp = document.getElementById('bd-viewport');
  if (!vp) return;
  const r = vp.getBoundingClientRect();
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const n of data.nodes) {
    minX = Math.min(minX, n.x); minY = Math.min(minY, n.y);
    maxX = Math.max(maxX, n.x + n.w); maxY = Math.max(maxY, n.y + n.h);
  }
  const w = Math.max(200, maxX - minX), h = Math.max(200, maxY - minY);
  const z = Math.min(1.5, Math.max(0.15, Math.min((r.width - 80) / w, (r.height - 80) / h)));
  cam = { zoom: z, x: minX - (r.width / z - w) / 2, y: minY - (r.height / z - h) / 2 };
  renderWorldTransform();
  scheduleCamSave();
}

function zoomAtCenter(factor) {
  const vp = document.getElementById('bd-viewport');
  const r = vp.getBoundingClientRect();
  zoomAtPoint(r.left + r.width / 2, r.top + r.height / 2, factor);
}

function zoomAtPoint(clientX, clientY, factor) {
  const before = screenToBoardWorld(clientX, clientY);
  const nz = Math.min(2.5, Math.max(0.15, cam.zoom * factor));
  const vp = document.getElementById('bd-viewport');
  const r = vp.getBoundingClientRect();
  cam.zoom = nz;
  cam.x = before.x - (clientX - r.left) / nz;
  cam.y = before.y - (clientY - r.top) / nz;
  renderWorldTransform();
  scheduleCamSave();
}

function startCardDrag(e, primaryId) {
  if (e.button !== 0) return;
  if (!selectedIds.has(primaryId)) selectedIds = new Set([primaryId]);
  const moveIds = new Set(selectedIds);
  for (const id of Array.from(selectedIds)) {
    const n = boardNodeById(id);
    if (n && n.kind === 'section') {
      for (const ch of data.nodes) if (ch.parent_id === id) moveIds.add(ch.id);
    }
  }
  const items = [];
  for (const id of moveIds) {
    const n = boardNodeById(id);
    if (n && !n.locked) items.push({ id, x0: n.x, y0: n.y, el: document.querySelector(`[data-bd-node="${CSS.escape(id)}"]`) });
  }
  if (!items.length) return;
  const sx = e.clientX, sy = e.clientY;
  let moved = false;
  const onMove = ev => {
    const dx = (ev.clientX - sx) / cam.zoom, dy = (ev.clientY - sy) / cam.zoom;
    if (Math.hypot(dx, dy) > 3) moved = true;
    if (!moved) return;
    for (const it of items) {
      it.cx = Math.round(it.x0 + dx); it.cy = Math.round(it.y0 + dy);
      if (it.el) { it.el.style.left = `${it.cx}px`; it.el.style.top = `${it.cy}px`; }
    }
  };
  const onUp = async () => {
    window.removeEventListener('pointermove', onMove, true);
    window.removeEventListener('pointerup', onUp, true);
    updateSelectionDomOnly();
    if (moved) {
      const before = items.map(it => ({ id: it.id, x: it.x0, y: it.y0 }));
      const after = items.map(it => ({ id: it.id, x: it.cx ?? it.x0, y: it.cy ?? it.y0 }));
      for (const it of items) {
        const n = boardNodeById(it.id);
        if (n) { n.x = it.cx ?? it.x0; n.y = it.cy ?? it.y0; }
      }
      await applyPosBatch(after);
      pushUndo('Move cards', async () => { await applyPosBatch(before); for (const b of before) { const n = boardNodeById(b.id); if (n) { n.x = b.x; n.y = b.y; } } },
        async () => { await applyPosBatch(after); for (const a of after) { const n = boardNodeById(a.id); if (n) { n.x = a.x; n.y = a.y; } } });
      renderEdgesSvg();
    } else {
      updateSelectionDomOnly();
    }
  };
  window.addEventListener('pointermove', onMove, true);
  window.addEventListener('pointerup', onUp, true);
}

async function applyPosBatch(poss) {
  const ops = poss.map(p => ({ op: 'update', id: p.id, x: p.x, y: p.y }));
  if (ops.length) await boardBatch(ops);
}

function startWireDrag(srcId, e) {
  e.preventDefault();
  e.stopPropagation();
  const tempId = 'bd-temp-wire-line';
  const svg = document.getElementById('bd-svg');
  const onMove = ev => {
    const p = screenToBoardWorld(ev.clientX, ev.clientY);
    const src = boardNodeById(srcId);
    if (!src || !svg) return;
    let line = document.getElementById(tempId);
    if (!line) {
      line = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      line.id = tempId; line.setAttribute('stroke', '#5b3df0'); line.setAttribute('stroke-width', '2.5'); line.setAttribute('stroke-dasharray', '6 4'); line.setAttribute('fill', 'none');
      svg.appendChild(line);
    }
    line.setAttribute('d', `M${src.x + src.w},${src.y + src.h / 2} L${p.x},${p.y}`);
  };
  const onUp = async ev => {
    window.removeEventListener('pointermove', onMove, true);
    window.removeEventListener('pointerup', onUp, true);
    const t = document.getElementById(tempId);
    if (t) t.remove();
    const el = document.elementFromPoint(ev.clientX, ev.clientY);
    const cardEl = el && el.closest ? el.closest('[data-bd-node]') : null;
    const dstId = cardEl ? cardEl.dataset.bdNode : '';
    if (dstId && dstId !== srcId) {
      const ops = [{ op: 'edge_add', src_id: srcId, dst_id: dstId, role: 'lineage', label: '' }];
      await boardBatch(ops);
      await reloadBoardQuiet();
      const edge = (data.edges || []).find(x => x.src_id === srcId && x.dst_id === dstId);
      pushUndo('Connect cards', async () => {
        if (edge) await boardBatch([{ op: 'edge_del', id: edge.id }]);
      }, async () => { await boardBatch([{ op: 'edge_add', src_id: srcId, dst_id: dstId, role: 'lineage' }]); });
    }
  };
  window.addEventListener('pointermove', onMove, true);
  window.addEventListener('pointerup', onUp, true);
}

function bindViewportDomEvents(vp) {
  vp.addEventListener('pointerdown', e => {
    if (e.target.closest('[data-bd-node]') || e.target.closest('#bd-marquee-box')) return;
    if (e.button !== 0 && e.button !== 1) return;
    const sx = e.clientX, sy = e.clientY, camX0 = cam.x, camY0 = cam.y;
    let moved = false;
    const marquee = (e.shiftKey && e.button === 0) ? document.createElement('div') : null;
    if (marquee) {
      marquee.id = 'bd-marquee-box';
      marquee.style.cssText = 'position:fixed;border:1px solid #5b3df0;background:rgba(91,61,240,.08);pointer-events:none;z-index:20';
      document.body.appendChild(marquee);
    }
    const onMove = ev => {
      const dx = ev.clientX - sx, dy = ev.clientY - sy;
      if (Math.hypot(dx, dy) > 3) moved = true;
      if (marquee) {
        marquee.style.left = `${Math.min(sx, ev.clientX)}px`;
        marquee.style.top = `${Math.min(sy, ev.clientY)}px`;
        marquee.style.width = `${Math.abs(dx)}px`;
        marquee.style.height = `${Math.abs(dy)}px`;
      } else if (e.button === 1 || moved || e.buttons) {
        cam.x = camX0 - dx / cam.zoom;
        cam.y = camY0 - dy / cam.zoom;
        renderWorldTransform();
      }
    };
    const onUp = async ev => {
      window.removeEventListener('pointermove', onMove, true);
      window.removeEventListener('pointerup', onUp, true);
      if (marquee) {
        const box = { x0: Math.min(sx, ev.clientX), y0: Math.min(sy, ev.clientY), x1: Math.max(sx, ev.clientX), y1: Math.max(sy, ev.clientY) };
        marquee.remove();
        if (moved) {
          const next = new Set();
          for (const n of visibleFilteredNodes()) {
            if (n.kind === 'section') continue;
            const el = document.querySelector(`[data-bd-node="${CSS.escape(n.id)}"]`);
            if (!el) continue;
            const r = el.getBoundingClientRect();
            if (r.left < box.x1 && r.right > box.x0 && r.top < box.y1 && r.bottom > box.y0) next.add(n.id);
          }
          selectedIds = next;
        }
      } else if (!moved) {
        selectedIds.clear(); selectedEdgeId = '';
        renderEdgesSvg();
      }
      updateSelectionDomOnly();
      scheduleCamSave();
    };
    window.addEventListener('pointermove', onMove, true);
    window.addEventListener('pointerup', onUp, true);
  });
  vp.addEventListener('wheel', e => {
    e.preventDefault();
    if (e.ctrlKey || e.metaKey || Math.abs(e.deltaY) > 0) {
      zoomAtPoint(e.clientX, e.clientY, e.deltaY < 0 ? 1.07 : 1 / 1.07);
    }
  }, { passive: false });
  vp.addEventListener('contextmenu', e => {
    if (e.target.closest('[data-bd-node]')) return;
    e.preventDefault();
    openViewportContextMenu(e.clientX, e.clientY);
  });
}

function openViewportContextMenu(x, y, wptOpt) {
  const wpt = wptOpt || screenToBoardWorld(x, y);
  const selNodes = selectedNodesList();
  showExtMenu(x, y, [
    { label: 'Upload media here…', icon: 'image', action: () => pickFilesAt(wpt) },
    { label: 'Add note here', icon: 'type', action: () => addTextCard('text_note', wpt, 'Note…') },
    { label: 'Add section here', icon: 'layers', action: () => addSectionCard(wpt) },
    { label: 'Sketch on board', icon: 'pen', action: () => openSketchFromBoard(wpt) },
    { divider: true },
    ...(selNodes.length ? [
      { label: `Send ${selNodes.length} to scene…`, icon: 'grid', action: sendSelectionToScene },
      { label: `Link ${selNodes.length} to entity…`, icon: 'users', action: () => openLinkEntityModal(Array.from(selectedIds), '') },
      { label: `Tags for ${selNodes.length} selected…`, icon: 'type', action: () => openMultiTagsModal(Array.from(selectedIds)) },
      { label: `Delete ${selNodes.length} selected`, icon: 'x', danger: true, action: () => deleteNodesByIds(Array.from(selectedIds)) },
    ] : []),
    ...(selectedEdgeId ? [{ label: 'Delete selected wire', icon: 'x', danger: true, action: async () => { await boardBatch([{ op: 'edge_del', id: selectedEdgeId }]); selectedEdgeId = ''; await reloadBoardQuiet(); } }] : []),
  ]);
}

function pickFilesAt(wpt) {
  const inp = document.createElement('input');
  inp.type = 'file'; inp.multiple = true; inp.accept = 'image/*,video/*,audio/*';
  inp.onchange = () => { if (inp.files && inp.files.length) uploadFilesToBoard(Array.from(inp.files), wpt, {}); };
  inp.click();
}

function selectedNodesList() {
  return data ? (data.nodes || []).filter(n => selectedIds.has(n.id)) : [];
}

function bindGlobalEvents() {
  if (eventsBound) return;
  eventsBound = true;

  // Delegate viewport binding after each render via mutation check on renderBoardsView; bind once per viewport element using flag

  window.addEventListener('keydown', async e => {
    if (S.tab !== 'design' || !data || S.designBoardCtx) return;
    if (document.getElementById('flk-sketch-overlay')) return;
    if (document.querySelector('#modal-root .modal-backdrop')) return;
    const t = e.target;
    const inInput = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 'z') {
      e.preventDefault(); e.stopPropagation();
      if (e.shiftKey) await doRedo(); else await doUndo();
      return;
    }
    if (inInput) return;
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault(); e.stopPropagation();
      if (selectedIds.size) await deleteNodesByIds(Array.from(selectedIds));
      else if (selectedEdgeId) { await boardBatch([{ op: 'edge_del', id: selectedEdgeId }]); selectedEdgeId = ''; await reloadBoardQuiet(); }
      return;
    }
    if (mod && e.key.toLowerCase() === 'a') {
      e.preventDefault(); e.stopPropagation();
      selectedIds = new Set(visibleFilteredNodes().filter(n => n.kind !== 'section').map(n => n.id));
      updateSelectionDomOnly();
    }
  }, true);

  window.addEventListener('paste', async e => {
    if (S.tab !== 'design' || S.designBoardCtx || !data) return;
    if (document.getElementById('flk-sketch-overlay')) return;
    if (document.querySelector('#modal-root .modal-backdrop')) return;
    const t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
    if (shouldIgnoreCanvasPaste()) { e.preventDefault(); e.stopPropagation(); return; }
    const cd = e.clipboardData;
    if (!cd) return;
    const files = [];
    for (const item of Array.from(cd.items || [])) {
      if (item.kind === 'file') { const f = item.getAsFile(); if (f) files.push(f); }
    }
    if (files.length) {
      e.preventDefault(); e.stopPropagation();
      await uploadFilesToBoard(files, viewportCenterWorld(), {});
      return;
    }
    const txt = (cd.getData('text/plain') || '').trim();
    if (txt && (/^https?:\/\//i.test(txt) || txt.startsWith('/media/'))) {
      e.preventDefault(); e.stopPropagation();
      const wpt = viewportCenterWorld();
      await addDirectUrlCard(txt, wpt);
    }
  }, true);

  window.addEventListener('beforeunload', () => { if (data && !S.designBoardCtx) flushCamSave(); });
}

async function addDirectUrlCard(url, wpt) {
  const isVideo = /\.(mp4|webm|mov)(\?|$)/i.test(url);
  const isAudio = /\.(wav|mp3|m4a|ogg)(\?|$)/i.test(url);
  const kind = isAudio ? 'audio_ref' : isVideo ? 'video_ref' : 'image_ref';
  const nid = `nd_${uuidShort()}`;
  await boardBatch([{ op: 'add', id: nid, kind, ref_id: url, title: url.split('/').pop().slice(0, 40), body: url, x: Math.round(wpt.x), y: Math.round(wpt.y), w: 380, h: isAudio ? 150 : 280 }]);
  await reloadBoardQuiet();
  selectedIds = new Set([nid]);
  updateSelectionDomOnly();
  toast('URL reference added to board');
}

async function uploadFilesToBoard(files, wpt, opts = {}) {
  if (!data) return;
  const list = (files || []).filter(f => /^(image|video|audio)\//i.test(f.type || '') || /\.(png|jpe?g|webp|gif|mp4|webm|mov|wav|mp3|m4a|ogg)$/i.test(f.name || ''));
  if (!list.length) { toast('Drop or paste image, video or audio files to add them to this board', true); return; }
  toast(`Uploading ${list.length} reference(s)…`);
  const ops = [];
  const ids = [];
  for (let i = 0; i < list.length; i++) {
    const f = list[i];
    try {
      const b64 = await readFileAsB64(f);
      const kindGuess = (f.type || '').startsWith('video/') ? 'video' : (f.type || '').startsWith('audio/') ? 'audio' : 'image';
      const asset = await api('/api/v1/assets/upload', 'POST', { project_id: S.projectId, filename: f.name || `ref_${i}.png`, data_b64: b64, kind: kindGuess, folder_id: '' });
      const k = asset.kind || kindGuess;
      const kind = k === 'video' ? 'video_ref' : k === 'audio' ? 'audio_ref' : 'image_ref';
      let w = 360, h = 260;
      if (k === 'audio') h = 150;
      else if (asset.width && asset.height) h = Math.max(180, Math.min(380, Math.round(360 * asset.height / asset.width) + 62));
      const col = i % 3, row = Math.floor(i / 3);
      const x = Math.round(wpt.x + col * 395), y = Math.round(wpt.y + row * (h + 26));
      const id = `nd_${uuidShort()}_${i}`;
      ids.push(id);
      const title = (f.name || 'Ref').replace(/\.[^.]+$/, '').slice(0, 48);
      ops.push({ op: 'add', id, kind, ref_id: asset.asset_path, title, body: asset.asset_path, x, y, w, h });
    } catch (e) {
      toast(`${f.name}: ${e.message || 'upload failed'}`, true, 4800);
    }
  }
  if (!ops.length) return;
  await boardBatch(ops);
  if (opts.linkKind && opts.linkId) {
    const items = ids.map(id => ({ node_id: id, tags_json: JSON.stringify(opts.tags || []), link_kind: opts.linkKind, link_id: opts.linkId, link_label: opts.linkLabel || '' }));
    await apiBoard(`/api/v1/boards/${data.board.id}/meta-batch`, 'POST', { items });
  } else if (opts.tags && opts.tags.length) {
    const items = ids.map(id => ({ node_id: id, tags_json: JSON.stringify(opts.tags), link_kind: '', link_id: '', link_label: '' }));
    await apiBoard(`/api/v1/boards/${data.board.id}/meta-batch`, 'POST', { items });
  }
  try {
    const r = await api(`/api/v1/assets?project_id=${encodeURIComponent(S.projectId)}`);
    if (r && Array.isArray(r.items)) reindexAssets(r.items, r.folders || []);
  } catch {}
  await reloadBoardQuiet();
  selectedIds = new Set(ids);
  updateSelectionDomOnly();
  const createdOps = ops.map(o => ({ ...o }));
  const createdMetaItems = ids.map(id => ({ node_id: id, tags: opts.tags || [], linkKind: opts.linkKind || '', linkId: opts.linkId || '', linkLabel: opts.linkLabel || '' }));
  pushUndo('Add media cards', async () => {
    await boardBatch(createdOps.map(o => ({ op: 'delete', id: o.id, node_ids: [o.id] })));
  }, async () => {
    await boardBatch(createdOps);
  });
  toast(`Added ${ids.length} reference card(s) to board`);
}

async function addTextCard(kind, wpt, text) {
  if (!data) return;
  const id = `nd_${uuidShort()}`;
  const w = 280, h = 170;
  await boardBatch([{ op: 'add', id, kind, ref_id: '', title: '', body: text || '', x: Math.round(wpt.x), y: Math.round(wpt.y), w, h, color: kind === 'text_note' ? '#fff7cc' : undefined }]);
  await reloadBoardQuiet();
  selectedIds = new Set([id]);
  updateSelectionDomOnly();
  pushUndo('Add note', async () => { await boardBatch([{ op: 'delete', id, node_ids: [id] }]); }, async () => { await boardBatch([{ op: 'add', id, kind, body: text || '', x: Math.round(wpt.x), y: Math.round(wpt.y), w, h }]); });
}

async function addSectionCard(wpt) {
  if (!data) return;
  const title = await askTextModal('New category section', 'Section / category name on board', 'New Category');
  if (title === null) return;
  const id = `sec_${uuidShort()}`;
  await boardBatch([{ op: 'add', id, kind: 'section', title: title || 'Category', body: '', x: Math.round(wpt.x - 245), y: Math.round(wpt.y - 225), w: 490, h: 450, color: '#efe9f8' }]);
  await reloadBoardQuiet();
  pushUndo('Add section', async () => { await boardBatch([{ op: 'delete', id, node_ids: [id] }]); }, async () => { await boardBatch([{ op: 'add', id, kind: 'section', title: title || 'Category', x: Math.round(wpt.x - 245), y: Math.round(wpt.y - 225), w: 490, h: 450 }]); });
}

async function updateNodesSimple(ids, fields, pushHist = true) {
  const nodesBefore = ids.map(id => boardNodeById(id)).filter(Boolean).map(n => ({ id: n.id, title: n.title, body: n.body }));
  const ops = ids.map(id => ({ op: 'update', id, ...fields }));
  await boardBatch(ops);
  for (const id of ids) {
    const n = boardNodeById(id);
    if (n) Object.assign(n, fields);
  }
  if (pushHist) {
    pushUndo('Edit card', async () => { await boardBatch(nodesBefore.map(b => ({ op: 'update', id: b.id, title: b.title, body: b.body }))); }, async () => { await boardBatch(ops); });
  }
}

async function deleteNodesByIds(ids) {
  if (!data || !ids.length) return;
  const toDelete = [];
  const allIds = new Set(ids);
  for (const id of ids) {
    const n = boardNodeById(id);
    if (n && n.kind === 'section') {
      // Keep cards inside when deleting a section frame
    }
  }
  for (const n of data.nodes) if (allIds.has(n.id)) toDelete.push({ ...n });
  const ops = toDelete.map(n => ({ op: 'delete', id: n.id, node_ids: [n.id] }));
  await boardBatch(ops);
  for (const id of ids) selectedIds.delete(id);
  await reloadBoardQuiet();
  pushUndo('Delete cards', async () => {
    await boardBatch(toDelete.map(n => ({ op: 'add', id: n.id, kind: n.kind, ref_id: n.ref_id, title: n.title, body: n.body, parent_id: n.kind === 'section' ? '' : n.parent_id, x: n.x, y: n.y, w: n.w, h: n.h, locked: n.locked })));
  }, async () => { await boardBatch(ops); });
}

async function cycleNodeColor(id) {
  const palette = ['#efe9f8', '#fde7df', '#e3f1e8', '#e6eefb', '#fff2cc', '#f8dfe8', '#e8eeef'];
  const cur = extraColor(id);
  const next = palette[(palette.indexOf(cur) + 1) % palette.length];
  await boardBatch([{ op: 'update', id, color: next }]);
  await reloadBoardQuiet();
}

async function setNodesMeta(ids, patch, mergeTags = false) {
  const items = ids.map(id => {
    const m = metaFor(id) || {};
    let tags = metaTags(m);
    if (patch.tags !== undefined) tags = mergeTags ? Array.from(new Set([...tags, ...patch.tags])) : patch.tags;
    return {
      node_id: id,
      tags_json: JSON.stringify(tags),
      link_kind: patch.linkKind !== undefined ? patch.linkKind : (m.link_kind || ''),
      link_id: patch.linkId !== undefined ? patch.linkId : (m.link_id || ''),
      link_label: patch.linkLabel !== undefined ? patch.linkLabel : (m.link_label || ''),
    };
  });
  if (items.length) await apiBoard(`/api/v1/boards/${data.board.id}/meta-batch`, 'POST', { items });
  await reloadBoardQuiet();
}

function openMetaTagsModal(nodeId) {
  openMultiTagsModal([nodeId]);
}

function openMultiTagsModal(ids) {
  const m = metaFor(ids[0]) || {};
  const curTags = metaTags(m).join(', ');
  openModal(ids.length > 1 ? `Tags for ${ids.length} cards` : 'Card tags & category', `
    <label class="field-label">Tags (comma-separated — used to filter &amp; categorise this board)</label>
    <input class="inp" id="bd-tags-inp" value="${esc(curTags)}" placeholder="e.g. warm, dusk, lighting, costume">
    <label class="field-label" style="margin-top:10px">Tags mode</label>
    <select class="sel" id="bd-tags-mode"><option value="replace">Replace current tags</option><option value="merge">Add to existing tags</option></select>
  `, `<button class="btn ghost" data-modal-close="1">Cancel</button><button class="btn primary" id="bd-tags-save">Save tags</button>`);
  const inp = document.getElementById('bd-tags-inp');
  if (inp) setTimeout(() => inp.focus(), 30);
  const sb = document.getElementById('bd-tags-save');
  if (sb) sb.onclick = async () => {
    const tags = (inp ? inp.value : '').split(',').map(s => s.trim().replace(/^#/, '')).filter(Boolean);
    const merge = document.getElementById('bd-tags-mode')?.value === 'merge';
    closeModal();
    await setNodesMeta(ids, { tags }, merge);
    renderChromeBars();
  };
}

function openEntityChipMenu(nodeId, btn) {
  const n = boardNodeById(nodeId);
  const m = metaFor(nodeId) || {};
  const items = [];
  if (m.link_kind && m.link_id) {
    const imgUrl = mediaInfoFor(n)?.url || cardImageFallback(n) || '';
    if (m.link_kind === 'character') {
      items.push({ label: `Set as ${m.link_label} — Character Sheet`, icon: 'users', disabled: !imgUrl, action: () => pushCharacterDesign(m.link_id, imgUrl, 'sheet') });
      items.push({ label: `Set as ${m.link_label} — Face Close-up`, icon: 'image', disabled: !imgUrl, action: () => pushCharacterDesign(m.link_id, imgUrl, 'face') });
    } else if (m.link_kind === 'location') {
      items.push({ label: `Set as ${m.link_label} — Master Plate`, icon: 'map', disabled: !imgUrl, action: () => pushLocationPlate(m.link_id, imgUrl, true) });
      items.push({ label: `Add as plate to ${m.link_label}`, icon: 'plus', disabled: !imgUrl, action: () => pushLocationPlate(m.link_id, imgUrl, false) });
    } else if (m.link_kind === 'prop') {
      items.push({ label: `Set as ${m.link_label} — Main Prop Image`, icon: 'layers', disabled: !imgUrl, action: () => pushPropImage(m.link_id, imgUrl) });
      items.push({ label: `Add as Prop State (${m.link_label})`, icon: 'plus', disabled: !imgUrl, action: () => addPropStateFor(m.link_id, imgUrl, m.link_label) });
    }
    items.push({ divider: true });
    items.push({ label: 'Remove entity link', icon: 'x', action: () => setNodesMeta([nodeId], { linkKind: '', linkId: '', linkLabel: '' }).then(renderAllBoardDom) });
    items.push({ divider: true });
  }
  const preset = m.link_kind === 'character' ? 'character' : m.link_kind === 'location' ? 'location' : m.link_kind === 'prop' ? 'prop' : '';
  items.push({ label: 'Link to Character…', icon: 'users', action: () => openLinkEntityModal([nodeId], 'character') });
  items.push({ label: 'Link to Prop…', icon: 'layers', action: () => openLinkEntityModal([nodeId], 'prop') });
  items.push({ label: 'Link to Location…', icon: 'map', action: () => openLinkEntityModal([nodeId], 'location') });
  items.push({ label: 'Edit tags…', icon: 'pen', action: () => openMetaTagsModal(nodeId) });
  const r = btn.getBoundingClientRect();
  showExtMenu(Math.min(window.innerWidth - 260, r.left), r.bottom + 4, items);
}

function openCardContextMenu(nodeId, x, y) {
  const n = boardNodeById(nodeId);
  if (!n) return;
  const selIds = selectedIds.has(nodeId) && selectedIds.size > 1 ? Array.from(selectedIds) : [nodeId];
  const mediaSel = selectedNodesList().filter(isMediaNode);
  const items = [];
  if (isMediaNode(n)) {
    const mi = mediaInfoFor(n);
    if (mi && mi.kind === 'image' || cardImageFallback(n)) {
      items.push({ label: 'Sketch / annotate over this…', icon: 'pen', action: () => openSketchOverImage((mi && mi.url) || cardImageFallback(n), n) });
    }
  }
  items.push({ label: 'Tags…', icon: 'pen', action: () => openMultiTagsModal(selIds) });
  items.push({ label: 'Link entity & push actions…', icon: 'users', action: () => openLinkEntityModal(selIds, '') });
  if (isMediaNode(n)) {
    items.push({ label: 'Upload more refs linked to same entity…', icon: 'image', disabled: !(metaFor(nodeId)?.link_kind), action: () => pickFilesForEntity(metaFor(nodeId)) });
  }
  items.push({
    label: mediaSel.length > 1 ? `Send ${mediaSel.length} cards to scene…` : 'Send to scene…', icon: 'grid',
    action: () => { const list = mediaSel.length ? mediaSel : (isMediaNode(n) ? [n] : []); if (!list.length) { toast('Select image, video or audio cards to send', true); return; } openSendToSceneModal(buildReusePayloadsFromNodes(list)); },
  });
  items.push({ label: 'Duplicate card', icon: 'plus', action: () => duplicateCards(selIds) });
  items.push({ label: 'Disconnect selected wires', icon: 'link', action: async () => {
    const eops = (data.edges || []).filter(ed => selIds.includes(ed.src_id) || selIds.includes(ed.dst_id)).map(ed => ({ op: 'edge_del', id: ed.id }));
    if (eops.length) { await boardBatch(eops); await reloadBoardQuiet(); }
  } });
  items.push({ divider: true });
  items.push({ label: selIds.length > 1 ? `Delete ${selIds.length} cards` : 'Remove from board', icon: 'x', danger: true, action: () => deleteNodesByIds(selIds) });
  showExtMenu(x, y, items);
}

function pickFilesForEntity(m) {
  const inp = document.createElement('input');
  inp.type = 'file'; inp.multiple = true; inp.accept = 'image/*,video/*,audio/*';
  inp.onchange = () => {
    if (inp.files && inp.files.length) uploadFilesToBoard(Array.from(inp.files), viewportCenterWorld(), { linkKind: m.link_kind, linkId: m.link_id, linkLabel: m.link_label, tags: [] });
  };
  inp.click();
}

async function duplicateCards(ids) {
  const ops = [];
  const newIds = [];
  for (const id of ids) {
    const n = boardNodeById(id);
    if (!n || n.kind === 'section') continue;
    const nid = `nd_${uuidShort()}`;
    newIds.push(nid);
    ops.push({ op: 'add', id: nid, kind: n.kind, ref_id: n.ref_id, title: n.title, body: n.body, x: Math.round(n.x + 36), y: Math.round(n.y + 36), w: n.w, h: n.h });
  }
  if (!ops.length) return;
  await boardBatch(ops);
  const metaItems = ids.map(id => ({ n: metaFor(id), node_id: newIds[ids.indexOf(id)] })).filter(x => x.node_id && x.n);
  if (metaItems.length) await apiBoard(`/api/v1/boards/${data.board.id}/meta-batch`, 'POST', { items: metaItems.map(x => ({ node_id: x.node_id, tags_json: x.n.tags_json, link_kind: x.n.link_kind, link_id: x.n.link_id, link_label: x.n.link_label })) });
  await reloadBoardQuiet();
  selectedIds = new Set(newIds);
  updateSelectionDomOnly();
}

async function tidyBoardCards() {
  if (!data) return;
  const list = (selectedIds.size ? selectedNodesList() : (data.nodes || [])).filter(n => n.kind !== 'section');
  if (!list.length) return;
  const sorted = list.slice().sort((a, b) => (a.y - b.y) || (a.x - b.x));
  let minX = Infinity, minY = Infinity;
  for (const n of sorted) { minX = Math.min(minX, n.x); minY = Math.min(minY, n.y); }
  const before = sorted.map(n => ({ id: n.id, x: n.x, y: n.y }));
  const cols = 4;
  const after = sorted.map((n, i) => ({ id: n.id, x: Math.round(minX + (i % cols) * 405), y: Math.round(minY + Math.floor(i / cols) * 335) }));
  await applyPosBatch(after);
  for (const a of after) { const n = boardNodeById(a.id); if (n) { n.x = a.x; n.y = a.y; } }
  await reloadBoardQuiet();
  pushUndo('Tidy board', async () => { await applyPosBatch(before); }, async () => { await applyPosBatch(after); });
}

function sendSelectionToScene() {
  const list = selectedNodesList().filter(isMediaNode);
  if (!list.length) { toast('Select image, video or audio cards on this board first', true); return; }
  openSendToSceneModal(buildReusePayloadsFromNodes(list));
}

// ---------------- Link entity & bible consistency pushes ----------------

function openLinkEntityModal(nodeIds, presetKind = '') {
  let tab = presetKind || (data && KIND_META.find(k => k.kind === data.board.kind)?.linkKind) || 'character';
  if (nodeIds && nodeIds.length) {
    // set link on selected cards
  }
  const renderBody = () => {
    const b = S.bundle || {};
    const list = tab === 'character' ? (b.characters || []).map(x => x.row || x) : tab === 'location' ? (b.locations || []).map(x => x.row || x) : (b.props || []).map(x => x.row || x);
    const bodyEl = document.getElementById('bd-ent-body');
    if (!bodyEl) return;
    bodyEl.innerHTML = `
      <div style="display:flex;gap:6px;margin-bottom:12px">
        ${[['character', 'Characters'], ['prop', 'Props'], ['location', 'Locations']].map(([k, l]) => `<button type="button" data-ent-tab="${k}" class="btn sm ${tab === k ? 'primary' : ''}">${l}</button>`).join('')}
      </div>
      <div style="max-height:46vh;overflow-y:auto;display:flex;flex-direction:column;gap:5px">
        ${list.length ? list.map(e => `<button type="button" class="btn sm" data-ent-pick="${esc(e.id)}" style="justify-content:flex-start;text-align:left;padding:8px 10px;font-weight:500">
          ${esc(e.name || 'Untitled')} ${e.kind && tab === 'location' ? `<span class="muted">(${esc(e.kind)})</span>` : ''}
        </button>`).join('') : `<div class="muted" style="padding:12px">No ${tab} entries yet — create them in World &amp; Cast.</div>`}
      </div>`;
    bodyEl.querySelectorAll('[data-ent-tab]').forEach(btn => { btn.onclick = () => { tab = btn.dataset.entTab; renderBody(); }; });
    bodyEl.querySelectorAll('[data-ent-pick]').forEach(btn => {
      btn.onclick = async () => {
        const id = btn.dataset.entPick;
        const ent = list.find(x => x.id === id);
        const label = ent ? ent.name : '';
        closeModal();
        if (nodeIds && nodeIds.length) {
          await setNodesMeta(nodeIds, { linkKind: tab, linkId: id, linkLabel: label });
          renderAllBoardDom();
          toast(`Linked ${nodeIds.length} card(s) to ${label} — click + Link on card for push actions`);
        } else {
          await createLinkedEntityCard(tab, id, label);
        }
      };
    });
  };
  openModal(nodeIds && nodeIds.length ? `Link ${nodeIds.length} selected card(s) to entity` : 'Place linked entity card on board', `<div id="bd-ent-body"></div>`, `<button class="btn ghost" data-modal-close="1">Cancel</button>`);
  renderBody();
}

async function createLinkedEntityCard(kind, id, name) {
  if (!data) return;
  const wpt = viewportCenterWorld();
  const img = entityImageUrl(kind, id);
  const nid = `nd_${uuidShort()}`;
  await boardBatch([{ op: 'add', id: nid, kind: 'image_ref', ref_id: img || '', title: name, body: img || '', x: Math.round(wpt.x), y: Math.round(wpt.y), w: 360, h: 270 }]);
  await setNodesMeta([nid], { linkKind: kind, linkId: id, linkLabel: name, tags: ['entity-link'] });
  selectedIds = new Set([nid]);
  await reloadBoardQuiet();
  toast(`Linked ${name} card placed — click + Link on card to push designs into bible`);
}

export async function pushCharacterDesign(charId, imgUrl, target) {
  try {
    const ref = await api(`/api/v1/characters/${encodeURIComponent(charId)}/refs`, 'POST', {
      kind: target === 'sheet' ? 'character_sheet' : 'face_closeup', asset_path: imgUrl, label: `Design board ref`,
    });
    await api(`/api/v1/characters/${encodeURIComponent(charId)}/refs/select`, 'POST', { ref_id: ref.id, target });
    await refreshBundle();
    toast(`Updated character ${target === 'sheet' ? 'sheet' : 'face reference'} across character bible & scene character cards`);
  } catch (e) { toast(e.message || 'Could not update character reference', true, 4800); }
}

export async function pushLocationPlate(locId, imgUrl, master) {
  try {
    await api(`/api/v1/locations/${encodeURIComponent(locId)}/plates`, 'POST', {
      asset_url: imgUrl, angle_code: master ? 'master_clean' : 'board_ref', azimuth: 0, time_of_day: 'day', label: master ? 'Master location plate (from design board)' : 'Location board reference',
    });
    if (S.locPlatesCache) delete S.locPlatesCache[locId];
    await refreshBundle();
    toast(master ? 'Master location plate updated on location bible & scene location cards' : 'Location plate added to location bible');
  } catch (e) { toast(e.message || 'Could not update location plate', true, 4800); }
}

export async function pushPropImage(propId, imgUrl) {
  try {
    await api(`/api/v1/props/${encodeURIComponent(propId)}`, 'PATCH', { asset_path: imgUrl });
    await refreshBundle();
    toast('Main prop image updated on prop bible & scene prop cards');
  } catch (e) { toast(e.message || 'Could not update prop image', true, 4800); }
}

export async function addPropStateFor(propId, imgUrl, label) {
  try {
    await api(`/api/v1/props/${encodeURIComponent(propId)}/states`, 'POST', { name: label || 'Design board state', asset_path: imgUrl, prompt: `From ${data?.board?.title || 'design board'}` });
    toast('Prop state added to prop bible');
  } catch (e) { toast(e.message || 'Could not add prop state', true, 4800); }
}

export function openPushToBibleModalForNode(opts = {}) {
  const imgUrl = opts.imageUrl || '';
  if (!imgUrl) { toast('This card has no image to push — generate or add an image first', true); return; }
  let tab = opts.defaultKind === 'props' ? 'prop' : opts.defaultKind === 'environment' ? 'location' : 'character';
  const renderBody = () => {
    const b = S.bundle || {};
    const list = tab === 'character' ? (b.characters || []).map(x => x.row || x) : tab === 'location' ? (b.locations || []).map(x => x.row || x) : (b.props || []).map(x => x.row || x);
    const el = document.getElementById('bd-push-body');
    if (!el) return;
    el.innerHTML = `
      <div style="display:flex;gap:12px;margin-bottom:12px;align-items:center">
        <img src="${esc(mediaUrl(imgUrl))}" alt="" style="width:110px;height:74px;object-fit:cover;border-radius:8px;border:1px solid #e4e2dd;background:#f4f3ef">
        <div class="muted" style="font-size:12px">Pushes the selected image into canon bibles. Scene cards and AI reference pickers update immediately.</div>
      </div>
      <div style="display:flex;gap:6px;margin-bottom:10px">
        ${[['character', 'Character'], ['location', 'Location / Env'], ['prop', 'Prop']].map(([k, l]) => `<button type="button" class="btn sm ${tab === k ? 'primary' : ''}" data-push-tab="${k}">${l}</button>`).join('')}
      </div>
      <div style="max-height:42vh;overflow-y:auto;display:flex;flex-direction:column;gap:5px">
        ${list.length ? list.map(e => `<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:7px 9px;border:1px solid #eceae5;border-radius:8px">
          <span style="font-size:12.5px;font-weight:600;overflow:hidden;text-overflow:ellipsis">${esc(e.name || 'Untitled')}</span>
          <span style="display:flex;gap:5px;flex-shrink:0">
            ${tab === 'character' ? `<button type="button" class="btn sm primary" data-push-act="sheet" data-push-id="${esc(e.id)}">Set sheet</button><button type="button" class="btn sm" data-push-act="face" data-push-id="${esc(e.id)}">Set face</button>` : ''}
            ${tab === 'location' ? `<button type="button" class="btn sm primary" data-push-act="master" data-push-id="${esc(e.id)}">Set master</button><button type="button" class="btn sm" data-push-act="angle" data-push-id="${esc(e.id)}">Add plate</button>` : ''}
            ${tab === 'prop' ? `<button type="button" class="btn sm primary" data-push-act="main" data-push-id="${esc(e.id)}">Set main</button><button type="button" class="btn sm" data-push-act="state" data-push-id="${esc(e.id)}">+ State</button>` : ''}
          </span>
        </div>`).join('') : `<div class="muted" style="padding:12px">No ${tab} entries yet — create them in World &amp; Cast.</div>`}
      </div>`;
    el.querySelectorAll('[data-push-tab]').forEach(btn => { btn.onclick = () => { tab = btn.dataset.pushTab; renderBody(); }; });
    el.querySelectorAll('[data-push-act]').forEach(btn => {
      btn.onclick = async () => {
        const id = btn.dataset.pushId, act = btn.dataset.pushAct;
        closeModal();
        if (act === 'sheet') await pushCharacterDesign(id, imgUrl, 'sheet');
        else if (act === 'face') await pushCharacterDesign(id, imgUrl, 'face');
        else if (act === 'master') await pushLocationPlate(id, imgUrl, true);
        else if (act === 'angle') await pushLocationPlate(id, imgUrl, false);
        else if (act === 'main') await pushPropImage(id, imgUrl);
        else if (act === 'state') await addPropStateFor(id, imgUrl, opts.title || 'Design');
        if (S.designBoardCtx) {
          if (CV.hooks.loadCanvasData) await CV.hooks.loadCanvasData({ quiet: true }).catch(() => {});
          if (CV.hooks.syncAll) CV.hooks.syncAll();
        }
      };
    });
  };
  openModal('Push design image to Canon Bible', `<div id="bd-push-body"></div>`, `<button class="btn ghost" data-modal-close="1">Cancel</button>`, 'wide');
  renderBody();
}

// ---------------- Sketch & Storyboarder hooks ----------------

function openSketchFromBoard(wpt) {
  const vpWpt = wpt || viewportCenterWorld();
  openSketchStudio({
    projectId: S.projectId,
    boardId: activeBoardId,
    boardTitle: data ? data.board.title : 'Board',
    onSaveToBoard: async (asset, panelsMeta) => {
      await placeSketchAssetOnBoard(asset, vpWpt, panelsMeta);
    },
  });
}

async function placeSketchAssetOnBoard(asset, wpt, panelMeta = {}) {
  if (!data || !asset || !asset.asset_path) return null;
  const id = `nd_sk_${uuidShort()}`;
  const w = 420, h = 280;
  const x = wpt.x + (panelMeta.offsetX || 0), y = wpt.y + (panelMeta.offsetY || 0);
  await boardBatch([{ op: 'add', id, kind: 'image_ref', ref_id: asset.asset_path, title: panelMeta.title || 'Sketch', body: asset.asset_path, x: Math.round(x), y: Math.round(y), w, h }]);
  await setNodesMeta([id], { tags: ['sketch', ...(panelMeta.tags || [])], linkKind: panelMeta.linkKind || '', linkId: panelMeta.linkId || '', linkLabel: panelMeta.linkLabel || '' });
  await reloadBoardQuiet();
  selectedIds = new Set([id]);
  updateSelectionDomOnly();
  return id;
}

function openSketchOverImage(imageUrl, n) {
  openSketchStudio({
    projectId: S.projectId,
    boardId: activeBoardId,
    referenceUrl: imageUrl || '',
    referenceTitle: n.title || 'Reference',
    boardTitle: data ? data.board.title : 'Board',
    onSaveToBoard: async (asset, panelMeta = {}) => {
      const newId = await placeSketchAssetOnBoard(asset, { x: n.x + n.w + 40, y: n.y }, panelMeta);
      if (newId) {
        await boardBatch([{ op: 'edge_add', src_id: n.id, dst_id: newId, role: 'lineage', label: '' }]).catch(() => {});
        await reloadBoardQuiet();
      }
    },
  });
}

function handleStoryboarderImport(files) {
  const cid = S.designBoardCtx ? S.designBoardCtx.canvasId : (data && data.canvas ? data.canvas.id : '');
  return importStoryboarderFilesToCanvas(files, cid);
}

export async function importStoryboarderFilesToCanvas(files, canvasId) {
  if (!canvasId) { toast('Select a board canvas first', true); return; }
  const jsonFile = files.find(f => f.name.endsWith('.storyboarder')) || files.find(f => f.name === 'storyboarder.json');
  if (!jsonFile) {
    toast('Select the folder containing a .storyboarder file and its images/ folder (use Import Storyboarder button)', true, 5600);
    return;
  }
  let json;
  try { json = JSON.parse(await jsonFile.text()); } catch { toast('Could not parse .storyboarder JSON file', true); return; }
  const panels = Array.isArray(json.boards) ? json.boards.slice(0, 60) : [];
  if (!panels.length) { toast('No boards found in .storyboarder file', true); return; }
  const byBase = new Map();
  for (const f of files) {
    if (f.webkitRelativePath && f.webkitRelativePath.includes('/images/')) byBase.set(f.name, f);
    else if (f.name.match(/\.(png|jpg|jpeg)$/i)) byBase.set(f.name, f);
  }
  const uploaded = [];
  toast(`Importing ${panels.length} Storyboarder panels…`);
  for (const b of panels) {
    const layerDict = b.layers || {};
    const layerUrls = ['pencil', 'ink', 'notes'].map(k => layerDict[k]?.url).filter(Boolean);
    const posterName = `board-${b.number}-${b.uid}-posterframe.jpg`;
    const candidates = [b.url, posterName, layerDict.ink?.url, layerDict.pencil?.url, ...layerUrls].filter(Boolean);
    let file = null;
    for (const c of candidates) { const base = String(c).split('/').pop(); if (byBase.has(base)) { file = byBase.get(base); break; } }
    if (!file) continue;
    try {
      const b64 = await readFileAsB64(file);
      const asset = await api('/api/v1/assets/upload', 'POST', { project_id: S.projectId, filename: file.name, data_b64: b64, kind: 'image', folder_id: '' });
      uploaded.push({ asset, b });
    } catch (e) { toast(`${file.name}: upload failed`, true); }
  }
  if (!uploaded.length) { toast('No matching panel images found in images/ next to .storyboarder', true, 5600); return; }

  const ops = [];
  const metaItems = [];
  const isNodeCtx = !!(S.designBoardCtx && S.designBoardCtx.canvasId === canvasId);
  const wpt = isNodeCtx ? { x: Math.round(S.canvasCam.x + 120), y: Math.round(S.canvasCam.y + 90) } : viewportCenterWorld();
  uploaded.forEach(({ asset, b }, i) => {
    const col = i % 4, row = Math.floor(i / 4);
    const id = `nd_sb_${uuidShort()}_${i}`;
    const x = Math.round(wpt.x + col * 430), y = Math.round(wpt.y + row * 350);
    const title = `SB ${b.number || i + 1}: ${(b.action || b.notes || '').slice(0, 42)}`;
    ops.push({ op: 'add', id, kind: 'image_ref', ref_id: asset.asset_path, title, body: b.action || b.notes || '', x, y, w: 400, h: 285 });
    const tags = ['storyboarder-import'];
    if (b.shot !== undefined && b.shot !== '') tags.push(`shot-${String(b.shot).slice(0, 12)}`);
    metaItems.push({ node_id: id, tags_json: JSON.stringify(tags), link_kind: '', link_id: '', link_label: '' });
  });
  await api(`/api/v1/canvases/${encodeURIComponent(canvasId)}/batch`, 'POST', { base_rev: -1, ops });
  const bidForMeta = isNodeCtx ? S.designBoardCtx.boardId : (data && data.board ? data.board.id : '');
  if (metaItems.length && bidForMeta) await apiBoard(`/api/v1/boards/${bidForMeta}/meta-batch`, 'POST', { items: metaItems });
  if (isNodeCtx) {
    if (CV.hooks.loadCanvasData) await CV.hooks.loadCanvasData({ quiet: true });
    if (CV.hooks.syncAll) CV.hooks.syncAll();
    if (CV.hooks.fitNodes) CV.hooks.fitNodes();
  } else {
    await reloadBoardQuiet();
    selectedIds = new Set(metaItems.map(m => m.node_id));
    updateSelectionDomOnly();
    fitAllCards();
  }
  toast(`Imported ${uploaded.length} Storyboarder panels onto this board`);
}

// ---------------- Scene Canvas -> Board bridge ----------------

export async function openSendToBoardModalFromSceneNodes(nodes) {
  const payloads = buildReusePayloadsFromNodes(nodes || []);
  if (!payloads.length) { toast('Select image, video or audio cards to send to a board', true); return; }
  const allBoards = (await apiBoard(`/api/v1/projects/${encodeURIComponent(S.projectId)}/boards`).catch(() => ({ items: [] }))).items || [];
  openModal('Send media to a design or mood board', `
    <div class="muted" style="font-size:12px;margin-bottom:10px">Adds ${payloads.length} card(s) to a board pointing to the same media — no copy of files, no regeneration.</div>
    <div style="max-height:40vh;overflow-y:auto;display:flex;flex-direction:column;gap:5px;margin-bottom:14px" id="sb-send-list">
      ${allBoards.length ? allBoards.map(b => {
        const km = KIND_META.find(k => k.kind === b.kind) || (b.kind === 'inspiration' ? { label: 'References & Inspirations' } : KIND_META[3]);
        return `<div style="display:flex;align-items:center;justify-content:space-between;padding:8px 10px;border:1px solid #eceae5;border-radius:7px">
          <span style="font-size:12px"><b>${esc(b.title)}</b> <span class="muted" style="font-size:11px">· ${esc(km.label)}${b.category ? ' · ' + esc(b.category) : ''}</span></span>
          <button type="button" class="btn sm primary" data-sb2-place="${esc(b.id)}">Add to board</button>
        </div>`;
      }).join('') : '<div class="muted" style="padding:8px">No boards yet — create one below.</div>'}
    </div>
    <div style="border-top:1px solid #eceae5;padding-top:10px">
      <div style="font-size:11.5px;font-weight:600;margin-bottom:6px">Or create a new board</div>
      <div style="display:flex;gap:8px">
        <select class="sel" id="sb2-new-kind" style="width:170px">
          ${KIND_META.map(k => `<option value="${k.kind}">${k.label}</option>`).join('')}
        </select>
        <input class="inp" id="sb2-new-title" placeholder="New board name" value="${esc(KIND_META[0].label)} Board" style="flex:1">
        <button type="button" class="btn sm primary" id="sb2-new-create">Create &amp; add</button>
      </div>
    </div>`,
    `<button class="btn ghost" data-modal-close="1">Cancel</button>`, 'wide');

  const placeInto = async boardId => {
    closeModal();
    try {
      const bp = await apiBoard(`/api/v1/boards/${boardId}`);
      const cid = bp.canvas.id;
      const existing = (bp.nodes || []).filter(n => n.kind !== 'section');
      let baseX = 0, baseY = 0;
      if (existing.length) {
        let minX = Infinity, maxB = -Infinity;
        for (const n of existing) { minX = Math.min(minX, n.x); maxB = Math.max(maxB, n.y + n.h); }
        baseX = minX; baseY = maxB + 90;
      }
      const ops = payloads.map((p, i) => ({
        op: 'add', id: `nd_${uuidShort()}_${i}`, kind: p.kind, ref_id: p.ref_id, title: p.title, body: p.body,
        x: Math.round(baseX + (i % 3) * 420), y: Math.round(baseY + Math.floor(i / 3) * 330), w: p.w, h: p.h,
      }));
      await api(`/api/v1/canvases/${cid}/batch`, 'POST', { base_rev: -1, ops });
      if (S.tab === 'design' && activeBoardId === boardId) await reloadBoardQuiet();
      toast(`Added ${ops.length} card(s) to board`);
    } catch (e) { toast(e.message || 'Could not add to board', true, 4800); }
  };

  document.querySelectorAll('[data-sb2-place]').forEach(btn => { btn.onclick = () => placeInto(btn.dataset.sb2Place); });
  const createBtn = document.getElementById('sb2-new-create');
  if (createBtn) createBtn.onclick = async () => {
    const kind = document.getElementById('sb2-new-kind').value;
    const title = document.getElementById('sb2-new-title').value.trim() || 'Board';
    try {
      const created = await apiBoard(`/api/v1/projects/${encodeURIComponent(S.projectId)}/boards`, 'POST', { kind, title, template: 'starter' });
      await placeInto(created.board.id);
    } catch (e) { toast(e.message || 'Could not create board', true); }
  };
}

export async function openBoardById(boardId) {
  pendingOpenBoardId = boardId;
  if (S.tab !== 'design') {
    if (window.__appActions && window.__appActions.switchTab) await window.__appActions.switchTab('design');
    else if (window.__openBoardByIdFallback) await window.__openBoardByIdFallback(boardId);
  } else {
    await renderBoardsView();
  }
}

// Hook viewport-specific listeners after DOM mount using a wrapper on renderAllBoardDom
const _origRenderAllBoardDom = renderAllBoardDom;
renderAllBoardDom = function () {
  _origRenderAllBoardDom();
  const vp = document.getElementById('bd-viewport');
  if (vp && !vp.dataset.boundVp) {
    vp.dataset.boundVp = '1';
    bindViewportDomEvents(vp);
  }
};

function askTextModal(title, label, initial = '') {
  return new Promise(resolve => {
    let settled = false;
    const done = val => { if (!settled) { settled = true; closeModal(); resolve(val); } };
    openModal(title, `
      <label class="field-label">${esc(label || 'Name')}</label>
      <input class="inp" id="bd-ask-inp" value="${esc(initial)}" placeholder="${esc(label || '')}">
    `, `<button class="btn ghost" id="bd-ask-cancel">Cancel</button><button class="btn primary" id="bd-ask-ok">Create / Save</button>`);
    const inp = document.getElementById('bd-ask-inp');
    const ok = document.getElementById('bd-ask-ok');
    const cancel = document.getElementById('bd-ask-cancel');
    if (ok) ok.onclick = () => done((inp && inp.value.trim()) || '');
    if (cancel) cancel.onclick = () => done(null);
    if (inp) {
      setTimeout(() => { inp.focus(); inp.select(); }, 25);
      inp.onkeydown = e => {
        if (e.key === 'Enter') { e.preventDefault(); done(inp.value.trim()); }
        else if (e.key === 'Escape') { e.preventDefault(); done(null); }
      };
    }
    const bd = document.querySelector('#modal-root .modal-backdrop');
    if (bd) bd.addEventListener('mousedown', e => { if (e.target === bd) done(null); });
  });
}

function confirmBoxModal(title, bodyText) {
  return new Promise(resolve => {
    let settled = false;
    const done = v => { if (!settled) { settled = true; closeModal(); resolve(v); } };
    openModal(title, `<div style="font-size:12.5px;color:#4a4944;line-height:1.55">${esc(bodyText || '')}</div>`,
      `<button class="btn ghost" id="bd-cf-cancel">Cancel</button><button class="btn primary" id="bd-cf-ok">Confirm</button>`);
    const ok = document.getElementById('bd-cf-ok');
    const cancel = document.getElementById('bd-cf-cancel');
    if (ok) ok.onclick = () => done(true);
    if (cancel) cancel.onclick = () => done(false);
    const bd = document.querySelector('#modal-root .modal-backdrop');
    if (bd) bd.addEventListener('mousedown', e => { if (e.target === bd) done(false); });
  });
}

import { api, esc, icon, toast, openModal, closeModal, mediaUrl, SIZE_OPTS, ANGLE_OPTS, MOVE_OPTS, labelFrom, statusSelectHtml, fmtDur, showCtxMenu, hideCtxMenu, readFileAsB64 } from './api.js';
import { S } from './state.js';
import { stageItemsModal, openTakesModal, openPlanModal, openShotDetailsModal } from './views_storyboard.js';
import { openCharacterDetailModal } from './views_bibles.js';

const imgCache = new Map();
let renderItems = [];
let renderGroups = [];
let groupTabHits = [];
let runPills = [];
let rafPending = false;
let hoverNodeId = null;
let dragState = null;
let canvasAudio = null;

const collapsedGroups = new Set();

const GROUP_COLORS = {
  characters: '#4f5550',
  setting: '#4a5243',
  light: '#4c5147',
  props: '#5a4f49',
  refs: '#4f4b56',
  notes: '#545849',
  shots: '#4b5241',
  takes: '#4d504d',
  audio: '#414f4e',
  scenes: '#464b45',
};
const SCENE_FRAME_COLORS = ['#3f473c', '#46433f', '#3d454a', '#484049'];

function filters() {
  if (!S.cvFilters) {
    S.cvFilters = { actId: '', sceneMode: 'active', customSceneIds: [], shotMode: 'all', shotStatus: '', customShotIds: [], shotQuery: '', sizeFilter: '' };
  }
  return S.cvFilters;
}

function getImg(url) {
  if (!url) return null;
  if (imgCache.has(url)) return imgCache.get(url);
  const im = new Image();
  im.src = url;
  im.onload = () => requestCanvasDraw();
  imgCache.set(url, im);
  return im;
}

export function requestCanvasDraw() {
  if (rafPending) return;
  rafPending = true;
  requestAnimationFrame(() => { rafPending = false; drawBoard(); });
}

function allSceneRows() {
  return (S.sceneTiles || []).map(t => t.row || t);
}

function visibleSceneRows() {
  const f = filters();
  const all = allSceneRows();
  let list = all.slice();
  if (f.actId && f.sceneMode !== 'active') list = list.filter(s => s.act_id === f.actId);
  if (f.sceneMode === 'active') {
    const cur = all.find(s => s.id === S.activeSceneId) || all[0];
    list = cur ? [cur] : [];
  } else if (f.sceneMode === 'act') {
    const aid = f.actId || (all.find(s => s.id === S.activeSceneId) || {}).act_id || '';
    list = all.filter(s => s.act_id === aid);
  } else if (f.sceneMode === 'custom') {
    const set = new Set(f.customSceneIds || []);
    list = all.filter(s => set.has(s.id) && (!f.actId || s.act_id === f.actId));
  }
  return list.sort((a, b) => (a.ord || 0) - (b.ord || 0));
}

function passesShotFilter(sr, f) {
  if (!sr) return true;
  if (f.shotMode === 'custom' && f.customShotIds.length) {
    if (!f.customShotIds.includes(sr.id)) return false;
  } else if (f.shotMode === 'status' && f.shotStatus) {
    if (sr.status !== f.shotStatus) return false;
  }
  if (f.sizeFilter && sr.size !== f.sizeFilter) return false;
  if (f.shotQuery) {
    const q = f.shotQuery.toLowerCase();
    const hay = `${sr.shot_number} ${sr.description} ${sr.dialogue} ${sr.action} ${sr.size}`.toLowerCase();
    if (!hay.includes(q)) return false;
  }
  return true;
}

function shotMatchesNode(n, sm, f) {
  if (n.kind !== 'shot_card') return true;
  return passesShotFilter(sm[n.ref_id] && sm[n.ref_id].row, f);
}

function genMatchesTake(n, tm, f) {
  const t = tm[n.ref_id];
  if (!t) return true;
  if (f.shotMode === 'custom' && f.customShotIds.length && !f.customShotIds.includes(t.shot_id)) return false;
  if (f.shotQuery) {
    const q = f.shotQuery.toLowerCase();
    const sv = (S.canvasData && (S.canvasData.shots || []).find(s => s.row.id === t.shot_id));
    const hay = `${t.label} ${t.prompt} ${sv ? sv.row.description : ''}`.toLowerCase();
    if (!hay.includes(q)) return false;
  }
  return true;
}

async function fetchSceneCanvasBundle(sceneRow) {
  const data = await api(`/api/v1/canvases/by-scene/${sceneRow.id}`);
  const locIds = new Set(data.nodes.filter(n => n.kind === 'location_card' && n.ref_id).map(n => n.ref_id));
  await Promise.all(Array.from(locIds).map(async lid => {
    if (S.locPlatesCache[lid]) return;
    try {
      const r = await api(`/api/v1/locations/${lid}/plates`);
      S.locPlatesCache[lid] = r.plates || [];
      (r.plates || []).forEach(p => getImg(mediaUrl(p.asset_path)));
    } catch { S.locPlatesCache[lid] = []; }
  }));
  data.nodes.forEach(n => preloadNodeImgs(n, data));
  return { scene: sceneRow, data };
}

function nodeImageUrl(n, data) {
  const tm = {}; (data.takes || []).forEach(t => { tm[t.id] = t; });
  if (n.kind === 'shot_card') {
    const sv = (data.shots || []).find(s => s.row.id === n.ref_id);
    if (sv) {
      const t = tm[sv.row.frame_take_id] || tm[sv.row.sketch_take_id];
      if (t && t.thumb_path) return mediaUrl(t.thumb_path);
      return mediaUrl(sv.frame_asset || sv.video_asset);
    }
    return '';
  }
  if (n.kind === 'gen_frame' || n.kind === 'gen_video') { const t = tm[n.ref_id]; return t ? mediaUrl(t.thumb_path || t.asset_path) : ''; }
  if (n.kind === 'location_card') { const pl = S.locPlatesCache[n.ref_id] || []; const p0 = pl.find(p => p.angle_code === 'master_clean') || pl[0]; return p0 ? mediaUrl(p0.asset_path) : ''; }
  if (n.kind === 'character_card') { const c = ((S.bundle && S.bundle.characters) || []).find(c => c.id === n.ref_id); return c ? mediaUrl(c.sheet_path || c.face_path) : ''; }
  if (n.kind === 'prop_card') { const p = ((S.bundle && S.bundle.props) || []).find(p => p.id === n.ref_id); return p ? mediaUrl(p.asset_path) : ''; }
  if (n.kind === 'image_ref' || n.kind === 'sketch') return mediaUrl(n.ref_id || n.body);
  return '';
}

function preloadNodeImgs(n, data) {
  const u = nodeImageUrl(n, data);
  if (u) getImg(u);
}

async function loadMultiSceneBundles(sceneRows) {
  const bundles = await Promise.all(sceneRows.map(fetchSceneCanvasBundle));
  S.multiCanvasBundles = bundles;
  S.canvasData = bundles.length ? bundles[0].data : null;
  if (bundles.length) {
    try {
      const sd = await api(`/api/v1/scenes/${S.activeSceneId}`);
      sceneDetail = sd;
      sceneShotsCache = sd.shots || [];
    } catch {}
  }
  return bundles;
}

let sceneDetail = null;
let sceneShotsCache = [];

export async function loadCanvasData(sceneId) {
  if (sceneId) S.activeSceneId = sceneId;
  const rows = visibleSceneRows();
  await loadMultiSceneBundles(rows);
  return S.canvasData;
}

export async function renderSceneCanvasView() {
  const host = document.getElementById('view');
  const f = filters();
  if (!S.activeSceneId && S.sceneTiles.length) S.activeSceneId = S.sceneTiles[0].row.id;
  if (!S.activeSceneId) { host.innerHTML = `<div class="empty-state"><div class="empty-title">No scenes yet</div></div>`; return; }

  const scRow = allSceneRows().find(s => s.id === S.activeSceneId) || { heading: 'Scene Canvas' };
  host.innerHTML = `
    <div class="canvas-shell flick-canvas-shell" id="canvas-shell">
      <canvas id="scene-canvas-el"></canvas>

      <div class="cv-flick-rail" id="cv-flick-rail">
        <button class="cv-plus-btn" id="cv-plus-btn" title="Add to canvas">+</button>
        <div class="cv-rail-sep"></div>
        <button class="cv-rail-tool ${S.canvasTool === 'select' ? 'active' : ''}" data-ctool="select" title="Select & move">${icon('frame', 16)}</button>
        <button class="cv-rail-tool ${S.canvasTool === 'hand' ? 'active' : ''}" data-ctool="hand" title="Pan hand (or Space + drag)">${icon('hand', 16)}</button>
        <button class="cv-rail-tool" id="cv-rail-text" title="Text Note">${icon('type', 16)}</button>
        <button class="cv-rail-tool" id="cv-rail-img" title="Generate Image">${icon('image', 16)}</button>
        <button class="cv-rail-tool" id="cv-rail-audio" title="Generate Voice">${icon('mic', 16)}</button>
        <button class="cv-rail-tool ${S.linesMode !== 'none' ? 'active' : ''}" id="cv-rail-wires" title="Toggle reference wires">${icon('link', 16)}</button>
        <div class="cv-rail-spacer"></div>
        <button class="cv-rail-tool" id="cv-rail-fit" title="Fit view">${icon('layers', 14)}</button>
        <button class="cv-zoom-pct" id="cv-rail-zoom" title="Zoom options (click for 100%)">${Math.round(S.canvasCam.zoom * 100)}%</button>
      </div>

      <div class="cv-add-menu hidden" id="cv-add-menu">
        <button class="cv-menu-item" data-cm="upload">${icon('export', 15)}<span>Upload</span></button>
        <button class="cv-menu-item" data-cm="note">${icon('type', 15)}<span>Text Note</span></button>
        <button class="cv-menu-item" data-cm="image">${icon('image', 15)}<span>Generate Image</span></button>
        <button class="cv-menu-item" data-cm="video">${icon('film', 15)}<span>Generate Video</span></button>
        <button class="cv-menu-item" data-cm="voice">${icon('mic', 15)}<span style="flex:1;text-align:left">Generate Voice</span><span class="muted">›</span></button>
        <button class="cv-menu-item" data-cm="music">${icon('audio', 15)}<span>Generate Music</span></button>
        <button class="cv-menu-item" data-cm="emotion">${icon('spark', 15)}<span>Generate Emotion</span></button>
      </div>
      <input type="file" id="cv-asset-file" accept="image/*,audio/*" style="display:none">

      <div class="cv-filter-bar" id="cv-filter-bar">
        <span class="cv-filter-label">Act</span>
        <select class="cv-filter-sel" id="cv-f-act">
          <option value="">All acts</option>
          ${(S.bundle.acts || []).map(a => `<option value="${esc(a.row.id)}" ${f.actId === a.row.id ? 'selected' : ''}>${esc(a.row.title)}</option>`).join('')}
        </select>
        <span class="cv-filter-sep"></span>
        <span class="cv-filter-label">Scene</span>
        <select class="cv-filter-sel" id="cv-f-scenes">
          <option value="active" ${f.sceneMode === 'active' ? 'selected' : ''}>Current scene</option>
          <option value="act" ${f.sceneMode === 'act' ? 'selected' : ''}>All scenes in act</option>
          <option value="all" ${f.sceneMode === 'all' ? 'selected' : ''}>All scenes (film)</option>
          <option value="custom" ${f.sceneMode === 'custom' ? 'selected' : ''}>Picked scenes (${(f.customSceneIds || []).length})…</option>
        </select>
        <span class="cv-filter-sep"></span>
        <span class="cv-filter-label">Shot</span>
        <select class="cv-filter-sel" id="cv-f-shots">
          <option value="all" ${f.shotMode === 'all' ? 'selected' : ''}>All shots</option>
          <option value="status" ${f.shotMode === 'status' && f.shotStatus === 'todo' ? 'selected' : ''}>To do</option>
          <option value="status_in_progress" ${f.shotMode === 'status' && f.shotStatus === 'in_progress' ? 'selected' : ''}>In progress</option>
          <option value="status_needs_review" ${f.shotMode === 'status' && f.shotStatus === 'needs_review' ? 'selected' : ''}>Needs review</option>
          <option value="status_done" ${f.shotMode === 'status' && f.shotStatus === 'done' ? 'selected' : ''}>Done</option>
          <option value="custom" ${f.shotMode === 'custom' ? 'selected' : ''}>Picked shots (${(f.customShotIds || []).length})…</option>
        </select>
        <select class="cv-filter-sel" id="cv-f-size" style="max-width:96px">
          <option value="">All sizes</option>
          ${SIZE_OPTS.map(([k, l]) => `<option value="${k}" ${f.sizeFilter === k ? 'selected' : ''}>${l}</option>`).join('')}
        </select>
        <input class="cv-filter-input" id="cv-f-query" placeholder="Filter shots…" value="${esc(f.shotQuery)}" style="width:105px">
        <span class="cv-filter-sep"></span>
        <button class="btn ghost sm" id="cv-story-btn" title="Floating script">${icon('story', 12)} Story</button>
        <button class="btn ghost sm" id="cv-fit-btn" title="Fit all visible groups">Fit</button>
        <button class="btn ghost sm" id="cv-tidy-btn" title="Reset custom positions to tidy groups">Tidy</button>
        <button class="btn ghost sm" id="cv-2d-btn" title="Top-down blocking & lighting">2D</button>
        <button class="btn ghost sm" id="cv-board-btn" title="Stage storyboard frames for visible scenes">Board</button>
      </div>

      <div class="minimap flick-minimap" id="canvas-minimap"><canvas id="minimap-cv" width="328" height="184" style="width:100%;height:100%"></canvas></div>
      <div id="inspector-slot"></div>
    </div>`;

  await loadMultiSceneBundles(visibleSceneRows());
  bindFlickCanvasEvents();
  renderInspector();
  fitInitialCamera();
}

function fitInitialCamera(fitAll = false) {
  buildBoardModel();
  const cvs = document.getElementById('scene-canvas-el');
  if (!cvs) { requestCanvasDraw(); return; }
  const visG = renderGroups.filter(g => !g.suppressed && !g.collapsed);
  if (!visG.length) { requestCanvasDraw(); return; }
  let pool = visG.filter(g => !g.outer);
  if (!fitAll && pool.length) {
    const multiOuter = visG.filter(g => g.outer);
    if (multiOuter.length) pool = visG.filter(g => g.sceneId === multiOuter[0].sceneId);
  }
  if (!pool.length) pool = visG;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  pool.forEach(g => {
    minX = Math.min(minX, g.x); minY = Math.min(minY, g.y);
    maxX = Math.max(maxX, g.x + g.w); maxY = Math.max(maxY, g.y + g.h);
  });
  // Also include label tabs above groups
  minY -= 26;
  const W = cvs.clientWidth, H = cvs.clientHeight;
  const availW = Math.max(260, W - (S.inspectorOpen ? 340 : 0) - 105);
  const availH = Math.max(200, H - 130);
  const z = Math.min(0.92, Math.max(0.18, Math.min(availW / (maxX - minX + 40), availH / (maxY - minY + 40))));
  S.canvasCam.zoom = z;
  S.canvasCam.x = minX - 64 / z;
  S.canvasCam.y = minY - 58 / z;
  updateZoomLabels();
  requestCanvasDraw();
}

function updateZoomLabels() {
  const l = document.getElementById('cv-rail-zoom');
  if (l) l.textContent = `${Math.round(S.canvasCam.zoom * 100)}%`;
}

// ---------- Layout & group model ----------

const CATEGORY_SPECS = [
  { key: 'setting', title: 'Story Setting', kinds: ['location_card'], w: 290, h: 168, cols: 2, gap: 12, pad: 16 },
  { key: 'characters', title: 'Character Design', kinds: ['character_card'], w: 240, h: 200, cols: 3, gap: 12, pad: 16 },
  { key: 'shots', title: 'Scene Generation', kinds: ['shot_card'], w: 250, h: 140, cols: 4, gap: 12, pad: 16 },
  { key: 'light', title: 'Lighting & Blocking', kinds: ['lighting_plot', 'blocking'], w: 260, h: 180, cols: 2, gap: 12, pad: 16 },
  { key: 'props', title: 'Props', kinds: ['prop_card'], w: 230, h: 180, cols: 3, gap: 12, pad: 16 },
  { key: 'refs', title: 'References', kinds: ['image_ref', 'sketch'], w: 240, h: 165, cols: 3, gap: 12, pad: 16 },
  { key: 'notes', title: 'Notes', kinds: ['text_note'], w: 150, h: 200, cols: 4, gap: 14, pad: 16 },
  { key: 'takes', title: 'Generated Takes', kinds: ['gen_frame', 'gen_video'], w: 250, h: 148, cols: 4, gap: 12, pad: 16 },
  { key: 'audio', title: 'Audio & Music', kinds: ['audio_ref'], w: 270, h: 140, cols: 3, gap: 12, pad: 16 },
];

function customPosMap() {
  if (!S.canvasCustomPos) {
    try { S.canvasCustomPos = JSON.parse(localStorage.getItem('cv_custom_pos') || '{}') || {}; } catch { S.canvasCustomPos = {}; }
  }
  return S.canvasCustomPos;
}

function saveCustomPosMap() {
  try { localStorage.setItem('cv_custom_pos', JSON.stringify(S.canvasCustomPos || {})); } catch {}
}

function packInnerGroups(sceneRow, data, f) {
  const tm = {}; (data.takes || []).forEach(t => { tm[t.id] = t; });
  const sm = {}; (data.shots || []).forEach(sv => { sm[sv.row.id] = sv; });
  const visNodes = (data.nodes || []).filter(n => n.kind !== 'section' && !n.__hiddenByGroup);
  const groups = [];
  for (const spec of CATEGORY_SPECS) {
    const members = visNodes.filter(n => spec.kinds.includes(n.kind) && shotMatchesNode(n, sm, f) && genMatchesTake(n, tm, f));
    if (!members.length) continue;
    const collapsed = collapsedGroups.has(`inner:${sceneRow.id}:${spec.key}`);
    const count = members.length;
    const cols = Math.max(1, Math.min(spec.cols, count));
    const rows = Math.ceil(count / cols);
    const boxW = collapsed ? Math.max(250, spec.w) : (cols * spec.w + (cols - 1) * spec.gap + spec.pad * 2);
    const boxH = collapsed ? 36 : (spec.pad + 26 + rows * spec.h + (rows - 1) * spec.gap + spec.pad - 8);
    const items = members.map((n, i) => {
      const c = Math.min(i % cols, cols - 1);
      const r = Math.floor(i / cols);
      const baseX = c * (spec.w + spec.gap) + spec.pad;
      const baseY = spec.pad + 30 + r * (spec.h + spec.gap);
      const cw = customPosMap();
      const over = cw[n.id];
      const item = {
        node: n, scene: sceneRow, canvasId: data.canvas.id, data,
        x: over ? over.x : baseX, y: over ? over.y : baseY, w: spec.w, h: spec.h,
        kind: n.kind, sv: sm[n.ref_id], take: tm[n.ref_id], tm, sm, spec,
        localBaseX: baseX, localBaseY: baseY,
      };
      return item;
    });
    groups.push({ key: `inner:${sceneRow.id}:${spec.key}`, title: spec.title, color: GROUP_COLORS[spec.key] || GROUP_COLORS.props, w: boxW, h: boxH, collapsed, items, memberCount: count, spec });
  }
  return groups;
}

function buildBoardModel() {
  renderItems = [];
  renderGroups = [];
  groupTabHits = [];
  runPills = [];
  const bundles = S.multiCanvasBundles || (S.canvasData ? [{ scene: allSceneRows().find(s => s.id === S.activeSceneId) || { id: S.activeSceneId, heading: 'Scene' }, data: S.canvasData }] : []);
  const f = filters();
  if (!bundles.length) return;

  const singleScene = bundles.length === 1;
  let sceneCursorY = 0;

  bundles.forEach((b, bIdx) => {
    const inner = packInnerGroups(b.scene, b.data, f);
    if (!inner.length) return;
    const maxRowW = singleScene ? 1420 : 1340;
    const colGap = 40, rowGap = 50;
    let cx = 0, cy = 0, rowMaxH = 0, contentW = 0;

    inner.forEach(g => {
      if (cx > 0 && cx + g.w > maxRowW) { cy += rowMaxH + rowGap; cx = 0; rowMaxH = 0; }
      g.localX = cx; g.localY = cy;
      cx += g.w + colGap;
      rowMaxH = Math.max(rowMaxH, g.h);
      contentW = Math.max(contentW, g.localX + g.w);
    });
    const localH = cy + rowMaxH;

    if (singleScene) {
      inner.forEach(g => { renderGroups.push({ ...g, x: g.localX, y: g.localY, sceneId: b.scene.id, inner: true }); });
      sceneCursorY = localH + 40;
    } else {
      const ox = -22, oy = sceneCursorY - 52;
      const outerKey = `outer:${b.scene.id}`;
      const oc = collapsedGroups.has(outerKey);
      const ow = contentW + 44, oh = oc ? 34 : (localH + 52 + 22);
      const outerG = { key: outerKey, title: `Sc ${b.scene.scene_num} · ${b.scene.heading}`, color: SCENE_FRAME_COLORS[bIdx % SCENE_FRAME_COLORS.length], x: ox, y: oy, w: ow, h: oh, collapsed: oc, items: [], outer: true, sceneId: b.scene.id };
      renderGroups.push(outerG);
      inner.forEach(g => {
        renderGroups.push({ ...g, x: ox + 22 + g.localX, y: oy + 52 + g.localY, sceneId: b.scene.id, inner: true, suppressed: oc });
      });
      sceneCursorY = oy + oh + 120;
    }
  });

  // Position items and size non-collapsed inner group boxes from final item positions
  renderGroups.filter(g => !g.outer).forEach(g => {
    if (g.suppressed) return;
    if (g.collapsed) { g.items = []; return; }
    g.items.forEach(it => {
      it.x = g.x + it.localBaseX;
      it.y = g.y + it.localBaseY;
      const over = customPosMap()[it.node.id];
      if (over) { it.x = over.x; it.y = over.y; }
    });
    const hasOver = g.items.some(it => customPosMap()[it.node.id]);
    if (hasOver && g.items.length) {
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      g.items.forEach(it => { minX = Math.min(minX, it.x); minY = Math.min(minY, it.y); maxX = Math.max(maxX, it.x + it.w); maxY = Math.max(maxY, it.y + it.h); });
      g.x = minX - g.spec.pad; g.y = minY - 48; g.w = maxX - minX + g.spec.pad * 2; g.h = maxY - minY + 48 + g.spec.pad;
    }
  });

  renderItems = renderGroups.filter(g => !g.outer && !g.suppressed).flatMap(g => g.items);
}

// ---------- Drawing ----------

function drawRoundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawCoverIm(ctx, im, x, y, w, h) {
  if (!im || !im.complete || !im.naturalWidth) return false;
  const ir = im.naturalWidth / im.naturalHeight, br = w / h;
  let sw = im.naturalWidth, sh = im.naturalHeight, sx = 0, sy = 0;
  if (ir > br) { sw = im.naturalHeight * br; sx = (im.naturalWidth - sw) / 2; }
  else { sh = im.naturalWidth / br; sy = Math.max(0, (im.naturalHeight - sh) * 0.18); }
  ctx.drawImage(im, sx, sy, sw, sh, x, y, w, h);
  return true;
}

function wrapText(ctx, text, maxW) {
  const words = (text || '').split(/\s+/);
  const lines = [];
  let line = '';
  for (const w of words) {
    const t = line ? line + ' ' + w : w;
    if (ctx.measureText(t).width > maxW && line) { lines.push(line); line = w; }
    else line = t;
  }
  if (line) lines.push(line);
  return lines;
}

function drawBoard() {
  const cvs = document.getElementById('scene-canvas-el');
  if (!cvs || S.tab !== 'canvas') return;
  const dpr = window.devicePixelRatio || 1;
  const cw = cvs.clientWidth, ch = cvs.clientHeight;
  if (cvs.width !== Math.round(cw * dpr) || cvs.height !== Math.round(ch * dpr)) {
    cvs.width = Math.round(cw * dpr); cvs.height = Math.round(ch * dpr);
  }
  const ctx = cvs.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = '#1b1b1b';
  ctx.fillRect(0, 0, cw, ch);

  buildBoardModel();

  const cam = S.canvasCam, z = cam.zoom;
  ctx.save();
  ctx.translate(-cam.x * z, -cam.y * z);
  ctx.scale(z, z);

  groupTabHits = [];
  const drawOrder = [...renderGroups.filter(g => g.outer), ...renderGroups.filter(g => !g.outer)];

  // Group boxes + label tabs (outer behind inner)
  drawOrder.forEach(g => {
    if (g.suppressed) return;
    ctx.fillStyle = g.color;
    ctx.fillRect(g.x, g.y, g.w, g.h);
    ctx.strokeStyle = 'rgba(255,255,255,0.06)';
    ctx.lineWidth = 1 / z;
    ctx.strokeRect(g.x, g.y, g.w, g.h);
    drawGroupTab(ctx, g, z);
  });

  // Subtle wires (off by default like Flick)
  if (S.linesMode !== 'none' && renderItems.length) {
    const posById = {};
    renderItems.forEach(it => { posById[it.node.id] = it; });
    const edges = [];
    (S.multiCanvasBundles || []).forEach(b => (b.data.edges || []).forEach(e => edges.push(e)));
    const roleColor = { identity: '#b39df7', environment: '#6fd0c0', style: '#e2b35e', composition: '#e8ab4b', lineage: 'rgba(190,190,190,0.3)' };
    edges.forEach(e => {
      const a = posById[e.src_id], b = posById[e.dst_id];
      if (!a || !b) return;
      if (S.linesMode === 'selected' && !(S.canvasSel.has(a.node.id) || S.canvasSel.has(b.node.id))) return;
      ctx.beginPath();
      ctx.moveTo(a.x + a.w, a.y + a.h / 2);
      ctx.bezierCurveTo(a.x + a.w + 50, a.y + a.h / 2, b.x - 50, b.y + b.h / 2, b.x, b.y + b.h / 2);
      ctx.strokeStyle = roleColor[e.role] || 'rgba(200,200,200,0.3)';
      ctx.lineWidth = 1.2 / z;
      ctx.stroke();
    });
  }

  renderItems.forEach(it => drawFlickCard(ctx, it, z));

  // Empty onboarding hint on barren canvases
  if (!renderItems.length) {
    ctx.fillStyle = 'rgba(255,255,255,0.35)';
    ctx.font = '15px Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('Click + on the left to upload or generate, or tell the AI Director on the right to create a scene', cam.x + cw / 2 / z, cam.y + ch / 2 / z);
    ctx.textAlign = 'left';
  }

  ctx.restore();
  drawMinimap();
}

function drawGroupTab(ctx, g, z) {
  ctx.font = '500 12px Inter, -apple-system, sans-serif';
  const label = `${g.title}`;
  const tw = ctx.measureText(label).width + 44 + (g.collapsed ? 40 : 0);
  const th = 25;
  const tx = g.x, ty = g.y - th;
  ctx.fillStyle = '#171717';
  ctx.fillRect(tx, ty, tw, th);
  ctx.strokeStyle = 'rgba(255,255,255,0.16)';
  ctx.lineWidth = 1 / z;
  ctx.strokeRect(tx, ty, tw, th);
  ctx.fillStyle = '#cfcfcf';
  ctx.fillText(g.collapsed ? '›' : '⌄', tx + 8, ty + 17);
  ctx.fillStyle = g.outer ? '#f0e6d2' : '#d8d8d8';
  ctx.fillText(label, tx + 25, ty + 17);
  if (g.collapsed) {
    ctx.fillStyle = '#9a9a9a'; ctx.font = '10.5px Inter, sans-serif';
    ctx.fillText(`${g.memberCount !== undefined ? g.memberCount : g.items.length}`, tx + tw - 22, ty + 16.5);
  }
  groupTabHits.push({ x: tx, y: ty, w: tw, h: th, g });
}

function drawParchment(ctx, it, z) {
  const { x, y, w, h } = it;
  const n = it.node;
  ctx.fillStyle = '#d6cab4';
  ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = '#b5a78e';
  ctx.lineWidth = 1 / z;
  ctx.strokeRect(x, y, w, h);

  const inkDark = '#433927';
  ctx.fillStyle = inkDark;
  ctx.font = '600 10.5px Georgia, serif';
  const titleLines = wrapText(ctx, n.title || 'Note', w - 18).slice(0, 3);
  let ty = y + 20;
  titleLines.forEach(l => { if (ty < y + h - 16) { ctx.fillText(l, x + 9, ty); ty += 13; } });

  if (z >= 0.55) {
    ctx.fillStyle = '#4d4232';
    ctx.font = '10px Inter, sans-serif';
    const lines = wrapText(ctx, n.body || '', w - 18);
    let ly = ty + 6;
    lines.forEach(l => { if (ly < y + h - 12) { ctx.fillText(l, x + 9, ly); ly += 13; } });
  } else {
    // Flick-like dense ruled text bars when zoomed out
    const seed = (n.title || '').length + (n.body || '').length;
    let by = ty + 4;
    let k = 0;
    while (by < y + h - 12) {
      const frac = 0.5 + (((seed * 13 + k * 29) % 37) / 37) * 0.45;
      ctx.fillStyle = 'rgba(105, 90, 66, 0.42)';
      ctx.fillRect(x + 9, by, (w - 18) * frac, 1.4);
      by += 5.5; k += 1;
    }
  }
}

function cardImgUrl(it) {
  return nodeImageUrl(it.node, it.data);
}

function drawFlickCard(ctx, it, z) {
  const n = it.node, x = it.x, y = it.y, w = it.w, h = it.h;
  const selected = S.canvasSel.has(n.id);
  const hovered = hoverNodeId === n.id;

  if (it.kind === 'text_note') {
    drawParchment(ctx, it, z);
    if (selected || hovered) { ctx.strokeStyle = '#f0c76e'; ctx.lineWidth = 2.5 / z; ctx.strokeRect(x, y, w, h); }
    return;
  }

  // Lighting & blocking schematic cards
  if (it.kind === 'lighting_plot' || it.kind === 'blocking') {
    ctx.fillStyle = '#20242b'; ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = selected ? '#f0c76e' : 'rgba(255,255,255,0.1)';
    ctx.lineWidth = (selected ? 2.2 : 1) / z; ctx.strokeRect(x, y, w, h);
    drawMiniSchematic(ctx, x + 8, y + 26, w - 16, h - 34, it.kind, it.sv && it.sv.row);
    ctx.fillStyle = 'rgba(235,235,235,0.75)'; ctx.font = '10px Inter, sans-serif';
    ctx.fillText(n.title || 'Plan', x + 10, y + 17);
    return;
  }

  // Audio & Music cards
  if (it.kind === 'audio_ref') {
    ctx.fillStyle = '#20302f'; ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = selected ? '#f0c76e' : 'rgba(255,255,255,0.12)';
    ctx.lineWidth = (selected ? 2.2 : 1) / z; ctx.strokeRect(x, y, w, h);
    ctx.fillStyle = '#6fd0c0';
    for (let i = 0; i < 36; i++) {
      const bh = 8 + Math.abs(Math.sin(i * 0.7 + n.title.length)) * (h * 0.36);
      ctx.fillRect(x + 14 + i * ((w - 28) / 36), y + h / 2 - bh / 2 + 8, Math.max(1.5, (w - 28) / 72), bh);
    }
    ctx.beginPath(); ctx.moveTo(x + w - 34, y + 16); ctx.lineTo(x + w - 34, y + 34); ctx.lineTo(x + w - 20, y + 25); ctx.closePath();
    ctx.fillStyle = '#f0c76e'; ctx.fill();
    ctx.fillStyle = '#e9e4d8'; ctx.font = '600 11px Inter, sans-serif';
    ctx.fillText((n.title || 'Audio').slice(0, 28), x + 12, y + 24);
    return;
  }

  // Flat chrome-free image card (Flick style)
  ctx.fillStyle = '#111315';
  ctx.fillRect(x, y, w, h);
  const imgUrl = cardImgUrl(it);
  const im = getImg(imgUrl);
  const drew = drawCoverIm(ctx, im, x, y, w, h);
  if (!drew) {
    ctx.fillStyle = '#26292e'; ctx.fillRect(x, y, w, h);
    ctx.fillStyle = 'rgba(240,199,110,0.7)'; ctx.font = '11px Inter, sans-serif';
    const tStatus = it.take && it.take.status;
    const label = tStatus === 'staged' ? 'Staged render — click Run' : (tStatus === 'running' ? 'Rendering…' : (it.kind === 'image_ref' ? 'Loading image…' : 'Click to generate frame'));
    ctx.fillText(label, x + 14, y + h / 2);
  }

  // Subtle bottom-left label chip (shot # or name)
  let chip = '';
  if (it.kind === 'shot_card' && it.sv) chip = `S#${it.sv.row.shot_number} · ${labelFrom(SIZE_OPTS, it.sv.row.size)}`;
  else if (it.kind === 'character_card' || it.kind === 'prop_card') chip = n.title || '';
  else if (it.kind === 'gen_video' || it.kind === 'gen_frame') chip = `${it.kind === 'gen_video' ? 'Motion' : 'Take'} · ${it.take ? it.take.model : ''}`;
  if (chip) {
    ctx.font = '10px Inter, sans-serif';
    const cw = Math.min(w - 12, ctx.measureText(chip).width + 14);
    ctx.fillStyle = 'rgba(14,14,14,0.72)';
    ctx.fillRect(x + 6, y + h - 24, cw, 18);
    ctx.fillStyle = '#e8e2d5';
    ctx.fillText(chip, x + 13, y + h - 11);
  }

  // Progress bar when running
  const t = it.take;
  const running = t && (t.status === 'running' || t.status === 'queued') || (S.gens || []).some(g => t && g.take_id === t.id && ['running', 'queued', 'submitted'].includes(g.status));
  if (running) {
    ctx.fillStyle = '#65a8f2'; ctx.fillRect(x, y + h - 4, w * 0.55, 4);
  }

  // Run pill for staged generations
  if (t && t.status === 'staged' && (it.kind === 'gen_frame' || it.kind === 'gen_video')) {
    const bw = 62, bh = 24, bx = x + w - bw - 10, by = y + h - bh - 10;
    drawRoundRect(ctx, bx, by, bw, bh, 12);
    ctx.fillStyle = '#f0c76e'; ctx.fill();
    ctx.fillStyle = '#1a1306'; ctx.font = '700 11px Inter, sans-serif';
    ctx.fillText('▶ Run', bx + 13, by + 16);
    runPills.push({ x: bx, y: by, w: bw, h: bh, node: n, item: it });
  }

  ctx.strokeStyle = selected ? '#f0c76e' : hovered ? 'rgba(240,199,110,0.55)' : 'rgba(0,0,0,0.35)';
  ctx.lineWidth = (selected ? 2.5 : 1) / z;
  ctx.strokeRect(x, y, w, h);
}

function drawMiniSchematic(ctx, x, y, w, h, kind, shot) {
  ctx.save();
  if (kind === 'lighting_plot') {
    const cx = x + w * 0.45, cy = y + h * 0.52, r = Math.min(w, h) * 0.34;
    ctx.strokeStyle = 'rgba(255,255,255,0.16)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.arc(cx, cy, 5, 0, Math.PI * 2); ctx.fillStyle = '#e8e2d4'; ctx.fill();
    ctx.strokeStyle = 'rgba(255,190,102,0.65)'; ctx.lineWidth = 9;
    ctx.beginPath(); ctx.moveTo(cx - r, cy - r * 0.5); ctx.lineTo(cx, cy); ctx.stroke();
    ctx.beginPath(); ctx.arc(cx - r, cy - r * 0.5, 6, 0, Math.PI * 2); ctx.fillStyle = '#ffbe66'; ctx.fill();
    ctx.beginPath(); ctx.arc(cx + r, cy - r * 0.2, 5, 0, Math.PI * 2); ctx.fillStyle = '#6ab6e8'; ctx.fill();
    ctx.fillStyle = '#e2b35e'; ctx.font = '10px sans-serif'; ctx.fillText(`${shot ? shot.kelvin : 3200}K`, x + 4, y + h - 4);
  } else {
    ctx.strokeStyle = 'rgba(232,171,75,0.7)'; ctx.setLineDash([4, 4]); ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(x + 8, y + h * 0.42); ctx.lineTo(x + w - 8, y + h * 0.42); ctx.stroke(); ctx.setLineDash([]);
    [[-24, '#a38cf7'], [24, '#5cc4b6']].forEach(([dx, col]) => { ctx.beginPath(); ctx.arc(x + w * 0.5 + dx, y + h * 0.42, 7, 0, Math.PI * 2); ctx.fillStyle = col; ctx.fill(); });
    [-42, 0, 42].forEach(dx => { ctx.beginPath(); ctx.moveTo(x + w * 0.5 + dx, y + h * 0.76); ctx.lineTo(x + w * 0.5 + dx - 6, y + h * 0.88); ctx.lineTo(x + w * 0.5 + dx + 6, y + h * 0.88); ctx.closePath(); ctx.fillStyle = '#e2b35e'; ctx.fill(); });
  }
  ctx.restore();
}

function drawMinimap() {
  const mc = document.getElementById('minimap-cv');
  if (!mc) return;
  const ctx = mc.getContext('2d');
  ctx.fillStyle = '#141414'; ctx.fillRect(0, 0, mc.width, mc.height);
  const cvs = document.getElementById('scene-canvas-el');
  const all = renderGroups.filter(g => !g.suppressed);
  if (!all.length) return;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  all.forEach(g => { minX = Math.min(minX, g.x); minY = Math.min(minY, g.y); maxX = Math.max(maxX, g.x + g.w); maxY = Math.max(maxY, g.y + g.h); });
  const pad = 140;
  const s = Math.min(mc.width / (maxX - minX + pad * 2), mc.height / (maxY - minY + pad * 2));
  const ox = (mc.width - (maxX - minX) * s) / 2 - minX * s;
  const oy = (mc.height - (maxY - minY) * s) / 2 - minY * s;
  all.forEach(g => {
    ctx.fillStyle = g.outer ? 'rgba(200,190,160,0.16)' : 'rgba(190,190,180,0.38)';
    ctx.fillRect(g.x * s + ox, g.y * s + oy, Math.max(2, g.w * s), Math.max(2, g.h * s));
  });
  const cam = S.canvasCam;
  ctx.strokeStyle = '#e8e2d5'; ctx.lineWidth = 2.5;
  ctx.strokeRect(cam.x * s + ox, cam.y * s + oy, cvs.clientWidth * s, cvs.clientHeight * s);
  mc.__mapInfo = { s, ox, oy };
}

// ---------- Hit testing & events ----------

function screenToWorld(clientX, clientY) {
  const cvs = document.getElementById('scene-canvas-el');
  const r = cvs.getBoundingClientRect();
  return { x: (clientX - r.left) / S.canvasCam.zoom + S.canvasCam.x, y: (clientY - r.top) / S.canvasCam.zoom + S.canvasCam.y };
}

function hitTest(wx, wy) {
  for (let i = groupTabHits.length - 1; i >= 0; i--) {
    const t = groupTabHits[i];
    if (wx >= t.x && wx <= t.x + t.w && wy >= t.y && wy <= t.y + t.h) return { type: 'tab', g: t.g };
  }
  for (let i = renderItems.length - 1; i >= 0; i--) {
    const it = renderItems[i];
    if (wx >= it.x && wx <= it.x + it.w && wy >= it.y && wy <= it.y + it.h) return { type: 'card', it };
  }
  return null;
}

function closeAddMenu() {
  const m = document.getElementById('cv-add-menu');
  if (m) m.classList.add('hidden');
}

function placeNearCenterSize(w, h) {
  const cvs = document.getElementById('scene-canvas-el');
  const cx = cvs ? S.canvasCam.x + (cvs.clientWidth / 2) / S.canvasCam.zoom : 0;
  const cy = cvs ? S.canvasCam.y + (cvs.clientHeight / 2) / S.canvasCam.zoom : 0;
  return { x: Math.round(cx - w / 2 + (Math.random() * 60 - 30)), y: Math.round(cy - h / 2 + (Math.random() * 40 - 20)) };
}

async function canvasBatchFor(canvasId, ops) {
  await api(`/api/v1/canvases/${canvasId}/batch`, 'POST', { base_rev: -1, ops });
  await loadMultiSceneBundles(visibleSceneRows());
  requestCanvasDraw();
}

async function addNodeToActiveCanvas(op) {
  const targetSceneId = filters().sceneMode === 'active' ? S.activeSceneId : (visibleSceneRows()[0] || {}).id || S.activeSceneId;
  const data = await api(`/api/v1/canvases/by-scene/${targetSceneId}`);
  await canvasBatchFor(data.canvas.id, [op]);
}

function bindFlickCanvasEvents() {
  const shell = document.getElementById('canvas-shell');
  const cvs = document.getElementById('scene-canvas-el');

  // + menu toggle
  document.getElementById('cv-plus-btn').onclick = (e) => { e.stopPropagation(); document.getElementById('cv-add-menu').classList.toggle('hidden'); };
  shell.querySelectorAll('[data-cm]').forEach(b => {
    b.onclick = (e) => {
      e.stopPropagation();
      const kind = b.dataset.cm;
      if (kind === 'voice') { openVoiceSubmenu(e.clientX, e.clientY); return; }
      closeAddMenu();
      handleCreateMenu(kind);
    };
  });
  document.getElementById('cv-asset-file').onchange = async (e) => {
    const f = e.target.files[0]; if (!f) return;
    e.target.value = '';
    try {
      if (f.type.startsWith('audio/') || /\.(wav|mp3|webm|ogg|m4a)$/i.test(f.name)) {
        const dataB64 = await new Promise(r => { const fr = new FileReader(); fr.onload = () => r(String(fr.result).split(',')[1]); fr.readAsDataURL(f); });
        const res = await api('/api/v1/audio/upload', 'POST', { project_id: S.projectId, filename: f.name, data_b64: dataB64, scene_id: S.activeSceneId, character_name: '' });
        await addNodeToActiveCanvas({ op: 'add', kind: 'audio_ref', ref_id: res.take.asset_path, title: f.name, body: res.take.asset_path, w: 280, h: 150 });
        toast('Audio added to canvas — click card to play');
      } else {
        const b64 = await readFileAsB64(f);
        const up = await api('/api/v1/uploads', 'POST', { filename: f.name, data_b64: b64 });
        await addNodeToActiveCanvas({ op: 'add', kind: 'image_ref', ref_id: up.url, title: f.name, w: 280, h: 190 });
        toast('Reference image added to canvas');
      }
    } catch (err) { toast(err.message, true, 5000); }
  };

  document.querySelectorAll('[data-ctool]').forEach(b => {
    b.onclick = () => {
      S.canvasTool = b.dataset.ctool;
      shell.querySelectorAll('[data-ctool]').forEach(x => x.classList.toggle('active', x.dataset.ctool === S.canvasTool));
    };
  });
  document.getElementById('cv-rail-text').onclick = () => handleCreateMenu('note');
  document.getElementById('cv-rail-img').onclick = () => handleCreateMenu('image');
  document.getElementById('cv-rail-audio').onclick = () => openAudioStudioModalForScene();
  document.getElementById('cv-rail-wires').onclick = () => {
    S.linesMode = S.linesMode === 'none' ? 'selected' : S.linesMode === 'selected' ? 'all' : 'none';
    document.getElementById('cv-rail-wires').classList.toggle('active', S.linesMode !== 'none');
    requestCanvasDraw();
  };
  document.getElementById('cv-rail-fit').onclick = fitInitialCamera;
  document.getElementById('cv-rail-zoom').onclick = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    showCtxMenu(r.right + 6, r.top, [
      { label: 'Fit all visible groups', action: () => fitInitialCamera(true) },
      { label: '100% zoom', action: () => { zoomToFactor(1); } },
      { label: '75% zoom', action: () => { zoomToFactor(0.75); } },
      { label: '50% zoom', action: () => { zoomToFactor(0.5); } },
      { label: '25% zoom', action: () => { zoomToFactor(0.25); } },
    ]);
  };

  // Filter controls
  document.getElementById('cv-f-act').onchange = async (e) => {
    const f = filters();
    f.actId = e.target.value;
    if (f.actId) f.sceneMode = 'act';
    else if (f.sceneMode === 'act') f.sceneMode = 'active';
    S.activeActFilter = f.actId;
    document.getElementById('cv-f-scenes').value = f.sceneMode;
    await reloadForFilters(false);
  };
  document.getElementById('cv-f-scenes').onchange = async (e) => {
    const v = e.target.value;
    const f = filters();
    if (v === 'custom') { openScenePickerModal(); return; }
    f.sceneMode = v;
    await reloadForFilters(false);
  };
  document.getElementById('cv-f-shots').onchange = (e) => {
    const f = filters();
    const v = e.target.value;
    if (v === 'custom') { openShotPickerModal(); return; }
    if (v.startsWith('status_')) { f.shotMode = 'status'; f.shotStatus = v.slice('status_'.length); }
    else { f.shotMode = 'all'; f.shotStatus = ''; }
    requestCanvasDraw();
  };
  document.getElementById('cv-f-size').onchange = (e) => { filters().sizeFilter = e.target.value; requestCanvasDraw(); };
  const qInp = document.getElementById('cv-f-query');
  qInp.oninput = () => { filters().shotQuery = qInp.value; requestCanvasDraw(); };

  document.getElementById('cv-story-btn').onclick = () => window.__appActions.toggleFloatingStory();
  document.getElementById('cv-fit-btn').onclick = () => fitInitialCamera(true);
  document.getElementById('cv-tidy-btn').onclick = () => {
    S.canvasCustomPos = {}; saveCustomPosMap(); fitInitialCamera(); toast('Canvas tidied into groups');
  };
  document.getElementById('cv-2d-btn').onclick = open2DPlanModal;
  document.getElementById('cv-board-btn').onclick = async () => {
    const f = filters();
    const items = [];
    for (const b of (S.multiCanvasBundles || [])) {
      (b.data.shots || []).forEach(sv => { if (passesShotFilter(sv.row, f)) items.push({ kind: 'frame', shot_id: sv.row.id, scene_id: b.scene.id, place_node: true }); });
    }
    stageItemsModal(items, 'Storyboard — visible shots on canvas');
  };

  const mmEl = document.getElementById('canvas-minimap');
  mmEl.addEventListener('mousedown', (e) => {
    const info = mmEl.querySelector('canvas').__mapInfo; if (!info) return;
    const r = mmEl.getBoundingClientRect();
    const mx = (e.clientX - r.left) * 2, my = (e.clientY - r.top) * 2;
    S.canvasCam.x = (mx - info.ox) / info.s - cvs.clientWidth / 2 / S.canvasCam.zoom;
    S.canvasCam.y = (my - info.oy) / info.s - cvs.clientHeight / 2 / S.canvasCam.zoom;
    requestCanvasDraw();
  });

  cvs.addEventListener('wheel', (e) => {
    e.preventDefault();
    zoomAtPoint(e.clientX, e.clientY, e.deltaY < 0 ? 1.12 : 0.89);
  }, { passive: false });

  cvs.addEventListener('mousedown', (e) => {
    if (e.target !== cvs) return;
    closeAddMenu();
    const w = screenToWorld(e.clientX, e.clientY);
    if (e.button === 1 || S.canvasTool === 'hand' || window.__spaceDown) {
      dragState = { type: 'pan', sx: e.clientX, sy: e.clientY, cx: S.canvasCam.x, cy: S.canvasCam.y };
      return;
    }
    // Run pill?
    for (const rp of runPills) {
      if (w.x >= rp.x && w.x <= rp.x + rp.w && w.y >= rp.y && w.y <= rp.y + rp.h) { runStagedItem(rp); return; }
    }
    const hit = hitTest(w.x, w.y);
    if (!hit) {
      if (!e.shiftKey) S.canvasSel.clear();
      dragState = { type: 'pan', sx: e.clientX, sy: e.clientY, cx: S.canvasCam.x, cy: S.canvasCam.y };
      requestCanvasDraw();
      return;
    }
    if (hit.type === 'tab') {
      dragState = { type: 'groupTab', g: hit.g, sx: e.clientX, sy: e.clientY, moved: false, origItems: hit.g.items.map(it => ({ nodeId: it.node.id, x: it.x, y: it.y })) };
      return;
    }
    const it = hit.it;
    if (e.shiftKey) {
      if (S.canvasSel.has(it.node.id)) S.canvasSel.delete(it.node.id); else S.canvasSel.add(it.node.id);
    } else if (!S.canvasSel.has(it.node.id)) {
      S.canvasSel = new Set([it.node.id]);
    }
    if (it.kind === 'audio_ref') { playCanvasAudio(it.node.ref_id || it.node.body); }
    if (it.kind === 'shot_card') {
      S.inspectorOpen = true;
      S.inspTab = 'direction';
      renderInspector();
    }
    requestCanvasDraw();
    dragState = { type: 'move', sx: e.clientX, sy: e.clientY, origs: [{ node: it.node, x: it.x, y: it.y, item: it }], extra: Array.from(S.canvasSel).map(id => renderItems.find(r => r.node.id === id)).filter(r => r.node.id !== it.node.id).map(r => ({ node: r.node, x: r.x, y: r.y, item: r })), moved: false };
  });

  cvs.addEventListener('mousemove', (e) => {
    if (dragState) return;
    const w = screenToWorld(e.clientX, e.clientY);
    const hit = hitTest(w.x, w.y);
    const nid = hit && hit.type === 'card' ? hit.it.node.id : null;
    if (nid !== hoverNodeId) { hoverNodeId = nid; cvs.style.cursor = hit ? 'pointer' : 'default'; requestCanvasDraw(); }
  });

  cvs.addEventListener('dblclick', (e) => {
    const w = screenToWorld(e.clientX, e.clientY);
    const hit = hitTest(w.x, w.y);
    if (!hit || hit.type !== 'card') return;
    const it = hit.it;
    if (it.kind === 'shot_card' && it.node.ref_id) { openTakesModal(it.node.ref_id); return; }
    if (it.kind === 'character_card' && it.node.ref_id) { openCharacterDetailModal(it.node.ref_id); return; }
    if (it.kind === 'text_note') {
      openModal('Edit text note', `<input class="inp" id="nt-title" value="${esc(it.node.title)}" style="width:100%;margin-bottom:8px"><textarea class="txt" id="nt-body" style="width:100%;min-height:140px">${esc(it.node.body)}</textarea>`, `<button class="btn primary" id="nt-save">Save note</button>`);
      document.getElementById('nt-save').onclick = async () => {
        const t = document.getElementById('nt-title').value, b = document.getElementById('nt-body').value;
        closeModal(); await canvasBatchFor(it.canvasId, [{ op: 'update', id: it.node.id, title: t, body: b }]);
      };
    }
  });

  cvs.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    const w = screenToWorld(e.clientX, e.clientY);
    const hit = hitTest(w.x, w.y);
    if (!hit) return;
    if (hit.type === 'tab') {
      showCtxMenu(e.clientX, e.clientY, [{ label: hit.g.collapsed ? 'Expand group' : 'Collapse group', action: () => { toggleGroupCollapse(hit.g); } }]);
      return;
    }
    const it = hit.it;
    if (!S.canvasSel.has(it.node.id)) S.canvasSel = new Set([it.node.id]);
    requestCanvasDraw();
    const items = [];
    if (it.kind === 'shot_card') {
      items.push({ label: 'Open takes & alternatives', action: () => openTakesModal(it.node.ref_id) });
      items.push({ label: 'Open shot details', action: () => openShotDetailsModal(it.node.ref_id) });
      items.push({ label: 'Generate frame', action: () => stageItemsModal([{ kind: 'frame', shot_id: it.node.ref_id, scene_id: it.scene.id }], 'Generate frame') });
      items.push({ label: 'Generate motion clip', action: () => stageItemsModal([{ kind: 'video', shot_id: it.node.ref_id, scene_id: it.scene.id }], 'Generate motion clip') });
      items.push({ divider: true });
    }
    items.push({ label: 'Open on its own Scene Canvas', action: () => { filters().sceneMode = 'active'; openSceneFromCanvas(it.scene.id); } });
    if (it.kind === 'audio_ref') items.push({ label: 'Play audio', action: () => playCanvasAudio(it.node.ref_id || it.node.body) });
    if (S.canvasSel.size >= 2) {
      items.push({ label: 'Wire as identity reference', action: async () => { const s = Array.from(S.canvasSel); await canvasBatchFor(it.canvasId, [{ op: 'edge_add', src_id: s[0], dst_id: s[1], role: 'identity' }]); S.linesMode = 'selected'; toast('Identity wire added'); } });
    }
    items.push({ label: 'Remove from canvas', danger: true, action: async () => {
      if (!confirm('Remove selected card(s) from this canvas?')) return;
      await canvasBatchFor(it.canvasId, Array.from(S.canvasSel).map(id => ({ op: 'delete', id })));
      S.canvasSel.clear();
    } });
    showCtxMenu(e.clientX, e.clientY, items);
  });

  window.addEventListener('mousemove', onFlickWinMove);
  window.addEventListener('mouseup', onFlickWinUp);
  window.addEventListener('resize', requestCanvasDraw);
}

function onFlickWinMove(e) {
  if (!dragState || S.tab !== 'canvas') return;
  if (dragState.type === 'pan') {
    S.canvasCam.x = dragState.cx - (e.clientX - dragState.sx) / S.canvasCam.zoom;
    S.canvasCam.y = dragState.cy - (e.clientY - dragState.sy) / S.canvasCam.zoom;
    requestCanvasDraw();
  } else if (dragState.type === 'move') {
    const dx = (e.clientX - dragState.sx) / S.canvasCam.zoom, dy = (e.clientY - dragState.sy) / S.canvasCam.zoom;
    if (Math.abs(dx) + Math.abs(dy) > 3) dragState.moved = true;
    dragState.allOrigs || (dragState.allOrigs = dragState.origs.concat(dragState.extra || []));
    dragState.allOrigs.forEach(o => {
      o.item.x = o.x + dx; o.item.y = o.y + dy;
      o.curX = o.x + dx; o.curY = o.y + dy;
    });
    // Draw immediate without full rebuild overriding positions: temporarily write to customPos
    dragState.allOrigs.forEach(o => { customPosMap()[o.node.id] = { x: o.curX, y: o.curY }; });
    saveCustomPosMap();
    requestCanvasDraw();
  } else if (dragState.type === 'groupTab') {
    const dx = (e.clientX - dragState.sx) / S.canvasCam.zoom, dy = (e.clientY - dragState.sy) / S.canvasCam.zoom;
    if (Math.abs(dx) + Math.abs(dy) > 4) dragState.moved = true;
    if (dragState.moved) {
      const cw = customPosMap();
      dragState.origItems.forEach(o => { cw[o.nodeId] = { x: o.x + dx, y: o.y + dy }; });
      saveCustomPosMap(); requestCanvasDraw();
    }
  }
}

async function onFlickWinUp(e) {
  if (!dragState) return;
  const st = dragState;
  dragState = null;
  if (st.type === 'groupTab') {
    if (st.moved) {
      // Persist group item positions to DB per canvas
      const byCv = {};
      st.origItems.forEach(o => {
        const pos = customPosMap()[o.nodeId];
        if (!pos) return;
        const it = renderItems.find(r => r.node.id === o.nodeId);
        if (!it) return;
        (byCv[it.canvasId] = byCv[it.canvasId] || []).push({ op: 'update', id: o.nodeId, x: Math.round(pos.x), y: Math.round(pos.y) });
      });
      for (const cid of Object.keys(byCv)) await api(`/api/v1/canvases/${cid}/batch`, 'POST', { base_rev: -1, ops: byCv[cid] });
    } else {
      toggleGroupCollapse(st.g);
    }
  } else if (st.type === 'move' && st.moved) {
    const all = st.allOrigs || st.origs;
    const byCv = {};
    all.forEach(o => {
      const pos = customPosMap()[o.node.id];
      if (!pos) return;
      (byCv[o.item.canvasId] = byCv[o.item.canvasId] || []).push({ op: 'update', id: o.node.id, x: Math.round(pos.x), y: Math.round(pos.y) });
    });
    try {
      for (const cid of Object.keys(byCv)) await api(`/api/v1/canvases/${cid}/batch`, 'POST', { base_rev: -1, ops: byCv[cid] });
      await loadMultiSceneBundles(visibleSceneRows());
    } catch (err) { toast(err.message, true); }
    requestCanvasDraw();
  }
}

function toggleGroupCollapse(g) {
  const key = g.key;
  if (collapsedGroups.has(key)) collapsedGroups.delete(key); else collapsedGroups.add(key);
  requestCanvasDraw();
}

function openSceneFromCanvas(sid) {
  S.activeSceneId = sid;
  if (window.__appActions) window.__appActions.openScene(sid);
}

function zoomToFactor(zTarget) {
  const cvs = document.getElementById('scene-canvas-el');
  const r = cvs.getBoundingClientRect();
  zoomAtPoint(r.left + cvs.clientWidth / 2, r.top + cvs.clientHeight / 2, zTarget / S.canvasCam.zoom);
}

function zoomAtPoint(clientX, clientY, f) {
  const cvs = document.getElementById('scene-canvas-el');
  if (!cvs) return;
  const rect = cvs.getBoundingClientRect();
  const px = clientX - rect.left, py = clientY - rect.top;
  const cam = S.canvasCam;
  const wx = px / cam.zoom + cam.x, wy = py / cam.zoom + cam.y;
  cam.zoom = Math.max(0.08, Math.min(2.5, cam.zoom * f));
  cam.x = wx - px / cam.zoom;
  cam.y = wy - py / cam.zoom;
  updateZoomLabels();
  requestCanvasDraw();
}

function playCanvasAudio(url) {
  if (!url) return;
  if (canvasAudio) { canvasAudio.pause(); canvasAudio = null; }
  canvasAudio = new Audio(mediaUrl(url));
  canvasAudio.play().catch(e => toast('Audio play failed: ' + e.message, true));
  toast('Playing audio — click card again or another card to switch');
}

async function runStagedItem(rp) {
  try {
    let g = (S.gens || []).find(x => x.take_id === rp.node.ref_id || (x.node_id === rp.node.id && x.status === 'staged'));
    if (!g) {
      const gens = await api(`/api/v1/projects/${S.projectId}/generations`);
      g = gens.find(x => x.take_id === rp.node.ref_id || (x.node_id === rp.node.id && x.status === 'staged'));
    }
    if (!g) { toast('No staged job found', true); return; }
    await api(`/api/v1/generations/${g.id}/run`, 'POST');
    toast('Generation started');
    if (window.__appActions) window.__appActions.triggerPoll();
    requestCanvasDraw();
  } catch (e) { toast(e.message, true, 5000); }
}

async function reloadForFilters(keepCam) {
  const rows = visibleSceneRows();
  if (rows.length && !rows.some(s => s.id === S.activeSceneId)) S.activeSceneId = rows[0].id;
  await loadMultiSceneBundles(rows);
  if (!keepCam) fitInitialCamera(); else requestCanvasDraw();
}

function openScenePickerModal() {
  const f = filters();
  const chosen = new Set(f.customSceneIds.length ? f.customSceneIds : allSceneRows().map(s => s.id));
  const acts = S.bundle.acts || [];
  const html = acts.map(a => {
    const list = allSceneRows().filter(s => s.act_id === a.row.id);
    if (!list.length) return '';
    return `<div style="margin-bottom:12px"><div style="font-size:11px;color:var(--gold);font-weight:700;margin-bottom:6px">${esc(a.row.title)}</div>
      ${list.map(sc => `<label style="display:flex;gap:8px;align-items:center;padding:5px 6px;font-size:12px;color:var(--text-0);cursor:pointer"><input type="checkbox" class="sp-chk" value="${esc(sc.id)}" ${chosen.has(sc.id) ? 'checked' : ''}> <span>Sc ${sc.scene_num} — ${esc(sc.heading)}</span></label>`).join('')}</div>`;
  }).join('');
  openModal('Select scenes to show on canvas', `
    <div style="display:flex;gap:8px;margin-bottom:10px"><button class="btn sm" id="sp-all">Select all</button><button class="btn sm ghost" id="sp-none">Clear</button><span class="muted" style="font-size:11.5px;margin-left:auto">${allSceneRows().length} total scenes</span></div>
    <div style="max-height:52vh;overflow-y:auto">${html}</div>
  `, `<button class="btn ghost" id="sp-cancel">Cancel</button><button class="btn primary" id="sp-apply">Show selected on canvas</button>`, 'wide');
  document.getElementById('sp-all').onclick = () => document.querySelectorAll('.sp-chk').forEach(c => { c.checked = true; });
  document.getElementById('sp-none').onclick = () => document.querySelectorAll('.sp-chk').forEach(c => { c.checked = false; });
  document.getElementById('sp-cancel').onclick = () => { const el = document.getElementById('cv-f-scenes'); if (el) el.value = f.sceneMode; closeModal(); };
  document.getElementById('sp-apply').onclick = async () => {
    f.customSceneIds = Array.from(document.querySelectorAll('.sp-chk:checked')).map(c => c.value);
    f.sceneMode = 'custom';
    closeModal();
    if (!f.customSceneIds.length) { toast('Pick at least one scene', true); return; }
    renderSceneCanvasView();
  };
}

function openShotPickerModal() {
  const f = filters();
  const allShots = (S.multiCanvasBundles || []).flatMap(b => (b.data.shots || []).map(sv => ({ sv, scene: b.scene })));
  const chosen = new Set(f.customShotIds);
  openModal('Select shots to show on canvas', `
    <div style="display:flex;gap:8px;margin-bottom:10px">
      <input class="inp" id="shp-q" placeholder="Filter by # or text…" style="flex:1">
      <button class="btn sm" id="shp-all">Select shown</button><button class="btn sm ghost" id="shp-none">Clear</button>
    </div>
    <div id="shp-list" style="max-height:50vh;overflow-y:auto"></div>
  `, `<button class="btn ghost" id="shp-cancel">Cancel</button><button class="btn primary" id="shp-apply">Apply shot filter</button>`, 'wide');
  const drawList = () => {
    const q = (document.getElementById('shp-q').value || '').toLowerCase();
    const rows = allShots.filter(({ sv }) => `${sv.row.shot_number} ${sv.row.description} ${sv.row.dialogue}`.toLowerCase().includes(q));
    document.getElementById('shp-list').innerHTML = rows.map(({ sv, scene }) => `<label style="display:flex;gap:9px;align-items:center;padding:6px;border-bottom:1px solid var(--line);font-size:12px;cursor:pointer">
      <input type="checkbox" class="shp-chk" value="${esc(sv.row.id)}" ${chosen.has(sv.row.id) ? 'checked' : ''}>
      ${sv.frame_asset ? `<img src="${esc(mediaUrl(sv.frame_asset))}" style="width:74px;height:32px;object-fit:cover;border-radius:4px">` : ''}
      <span style="color:var(--gold);font-family:var(--font-mono)">S#${sv.row.shot_number}</span>
      <span style="color:var(--text-0);flex:1">${esc(sv.row.description.slice(0, 80))}</span>
      <span class="muted" style="font-size:10px">${esc(scene.heading.slice(0, 24))}</span>
    </label>`).join('');
    document.querySelectorAll('#shp-list .shp-chk').forEach(c => { c.onchange = () => { if (c.checked) chosen.add(c.value); else chosen.delete(c.value); }; });
  };
  drawList();
  document.getElementById('shp-q').oninput = drawList;
  document.getElementById('shp-all').onclick = () => { document.querySelectorAll('#shp-list .shp-chk').forEach(c => { c.checked = true; chosen.add(c.value); }); };
  document.getElementById('shp-none').onclick = () => { document.querySelectorAll('.shp-chk').forEach(c => { c.checked = false; }); chosen.clear(); };
  document.getElementById('shp-cancel').onclick = () => { const el = document.getElementById('cv-f-shots'); if (el) el.value = f.shotMode === 'status' ? ('status_' + f.shotStatus) : f.shotMode; closeModal(); };
  document.getElementById('shp-apply').onclick = () => {
    f.customShotIds = Array.from(chosen); f.shotMode = 'custom';
    closeModal();
    renderSceneCanvasView();
    toast(`Showing ${f.customShotIds.length} selected shots`);
  };
}

function handleCreateMenu(kind) {
  const primarySceneId = S.activeSceneId || (visibleSceneRows()[0] || {}).id;
  if (kind === 'upload') { document.getElementById('cv-asset-file').click(); return; }
  if (kind === 'note') {
    openModal('New Text Note', `<input class="inp" id="cn-title" placeholder="Note title" value="Director Note" style="width:100%;margin-bottom:8px"><textarea class="txt" id="cn-body" style="width:100%;min-height:110px" placeholder="Scene note, beat, blocking instruction…"></textarea>`, `<button class="btn primary" id="cn-ok">Place note</button>`);
    document.getElementById('cn-ok').onclick = async () => {
      const t = document.getElementById('cn-title').value || 'Note', b = document.getElementById('cn-body').value;
      closeModal();
      await addNodeToActiveCanvas({ op: 'add', kind: 'text_note', title: t, body: b, w: 150, h: 200 });
      toast('Text note placed on canvas');
    };
    return;
  }
  if (kind === 'image') {
    openModal('Generate Image on Canvas', `
      <label class="field-label">Image prompt / idea</label>
      <textarea class="txt" id="gi-prompt" style="width:100%;min-height:80px" placeholder="Wide establishing frame of the harbor in rain at blue hour…"></textarea>
      <label class="field-label">Attach to shot (optional — pick a shot to update its frames, or leave standalone)</label>
      <select class="sel" id="gi-shot" style="width:100%"><option value="">Standalone canvas image</option>${(S.multiCanvasBundles || []).flatMap(b => (b.data.shots || []).map(sv => `<option value="${esc(sv.row.id)}" data-sid="${esc(b.scene.id)}">S#${sv.row.shot_number} — ${esc(sv.row.description.slice(0, 45))}</option>`)).join('')}</select>
    `, `<button class="btn ghost" id="gi-cancel">Cancel</button><button class="btn primary" id="gi-go">Generate</button>`);
    document.getElementById('gi-cancel').onclick = closeModal;
    document.getElementById('gi-go').onclick = async () => {
      const prompt = document.getElementById('gi-prompt').value.trim() || 'Cinematic concept frame';
      const shotSel = document.getElementById('gi-shot');
      const shotId = shotSel.value;
      const sceneId = shotId ? (shotSel.options[shotSel.selectedIndex].dataset.sid || primarySceneId) : primarySceneId;
      closeModal();
      await stageItemsModal([{ kind: 'frame', shot_id: shotId, scene_id: sceneId, prompt, place_node: true }], 'Generate Image');
      setTimeout(() => loadMultiSceneBundles(visibleSceneRows()).then(requestCanvasDraw), 2500);
    };
    return;
  }
  if (kind === 'video') {
    const shots = (S.multiCanvasBundles || []).flatMap(b => (b.data.shots || []).map(sv => ({ sv, sceneId: b.scene.id })));
    if (!shots.length) { toast('Plan shots first so video has a shot to animate', true); return; }
    const defaultShot = shots.find(s => s.sv.row.id === (renderItems.find(r => S.canvasSel.has(r.node.id) && r.kind === 'shot_card') || {}).sv?.row?.id) || shots[0];
    openModal('Generate Video on Canvas', `
      <label class="field-label">Source shot (uses selected frame as start)</label>
      <select class="sel" id="gv-shot" style="width:100%">${shots.map(s => `<option value="${esc(s.sv.row.id)}" data-sid="${esc(s.sceneId)}" ${s.sv.row.id === defaultShot.sv.row.id ? 'selected' : ''}>S#${s.sv.row.shot_number} — ${esc(s.sv.row.description.slice(0, 48))}</option>`).join('')}</select>
      <label class="field-label">Motion / camera direction</label>
      <textarea class="txt" id="gv-motion" style="width:100%;min-height:70px" placeholder="Slow push in, rain drifting through lamplight, subtle eye movement…"></textarea>
    `, `<button class="btn ghost" id="gv-cancel">Cancel</button><button class="btn primary" id="gv-go">Generate video</button>`);
    document.getElementById('gv-cancel').onclick = closeModal;
    document.getElementById('gv-go').onclick = async () => {
      const sel = document.getElementById('gv-shot');
      const motion = document.getElementById('gv-motion').value;
      closeModal();
      await stageItemsModal([{ kind: 'video', shot_id: sel.value, scene_id: sel.options[sel.selectedIndex].dataset.sid, prompt: motion, motion_prompt: motion, place_node: true }], 'Generate Video');
    };
    return;
  }
  if (kind === 'music') {
    openModal('Generate Music / Ambience Cue', `
      <label class="field-label">Mood & texture</label>
      <input class="inp" id="gm-mood" value="dark tense ambient drone" style="width:100%" placeholder="warm golden hour pad, calm dream drone, tense low pulse…">
      <div class="muted" style="font-size:11px;margin-top:6px">Synthesizes a real harmonic pad / ambient bed locally via ffmpeg and places a playable Audio card on this scene's canvas.</div>
      <label class="field-label">Duration (seconds, 4–30)</label>
      <input type="number" class="inp" id="gm-dur" value="10" min="4" max="30" style="width:100px">
    `, `<button class="btn ghost" id="gm-cancel">Cancel</button><button class="btn primary" id="gm-go">Generate music cue</button>`);
    document.getElementById('gm-cancel').onclick = closeModal;
    document.getElementById('gm-go').onclick = async () => {
      const mood = document.getElementById('gm-mood').value || 'ambient';
      const dur = parseInt(document.getElementById('gm-dur').value || '10', 10);
      closeModal();
      try {
        await api('/api/v1/canvas/music-cue', 'POST', { project_id: S.projectId, scene_id: primarySceneId, mood, duration_sec: dur });
        toast('Music cue synthesized — playable card added to Audio & Music group');
        await loadMultiSceneBundles(visibleSceneRows());
        requestCanvasDraw();
      } catch (e) { toast(e.message, true, 5000); }
    };
    return;
  }
  if (kind === 'emotion') {
    const presets = [
      { name: 'Intimate & Tender', kelvin: 2700, mood: 'soft warm low contrast wrap' },
      { name: 'Dread & Isolation', kelvin: 6400, mood: 'hard directional noir deep shadow' },
      { name: 'Tense Confrontation', kelvin: 2900, mood: 'high contrast chiaroscuro' },
      { name: 'Golden Resolve', kelvin: 3600, mood: 'high-key luminous even' },
      { name: 'Cold Detachment', kelvin: 7500, mood: 'low-key cool moonlight contrast' },
    ];
    const shots = (S.multiCanvasBundles || []).flatMap(b => (b.data.shots || []).map(sv => ({ sv, sceneId: b.scene.id })));
    openModal('Generate Emotion / Performance Lighting Pass', `
      <label class="field-label">Emotional tone for scene shots</label>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:12px">${presets.map((p, i) => `<button class="style-swatch-card emo-btn ${i === 2 ? 'active' : ''}" data-ei="${i}" style="padding:10px"><b style="font-size:12px">${p.name}</b><div class="muted" style="font-size:10.5px;margin-top:3px">${p.kelvin}K · ${p.mood}</div></button>`).join('')}</div>
      <label class="field-label">Also render an emotional frame for shot (optional)</label>
      <select class="sel" id="em-shot" style="width:100%"><option value="">Lighting pass only (no new render)</option>${shots.map(s => `<option value="${esc(s.sv.row.id)}" data-sid="${esc(s.sceneId)}">S#${s.sv.row.shot_number} — ${esc(s.sv.row.description.slice(0, 45))}</option>`).join('')}</select>
    `, `<button class="btn ghost" id="em-cancel">Cancel</button><button class="btn primary" id="em-apply">Apply emotion pass</button>`);
    let ei = 2;
    document.querySelectorAll('.emo-btn').forEach(b => { b.onclick = () => { ei = parseInt(b.dataset.ei, 10); document.querySelectorAll('.emo-btn').forEach(x => x.classList.toggle('active', x === b)); }; });
    document.getElementById('em-cancel').onclick = closeModal;
    document.getElementById('em-apply').onclick = async () => {
      const p = presets[ei];
      const shotSel = document.getElementById('em-shot');
      closeModal();
      const sceneIds = visibleSceneRows().map(s => s.id);
      for (const b of (S.multiCanvasBundles || [])) {
        if (!sceneIds.includes(b.scene.id)) continue;
        for (const sv of (b.data.shots || [])) {
          await api(`/api/v1/shots/${sv.row.id}`, 'PATCH', { kelvin: p.kelvin, light_mood: p.mood, mood: p.name.toLowerCase() });
        }
      }
      toast(`Emotion pass "${p.name}" applied`);
      if (shotSel.value) {
        await stageItemsModal([{ kind: 'frame', shot_id: shotSel.value, scene_id: shotSel.options[shotSel.selectedIndex].dataset.sid, prompt: `${p.name} emotion close-up, ${p.mood}, ${p.kelvin}K` }], 'Render emotion frame');
      }
      S.sbLoadedOnce = false;
    };
  }
}

function openVoiceSubmenu(x, y) {
  closeAddMenu();
  showCtxMenu(x, y, [
    { label: 'Record voice take in Audio Studio', action: () => openAudioStudioModalForScene() },
    { label: 'Generate scratch voices for scene', action: async () => {
      try {
        const r = await api('/api/v1/audio/scratch-voices', 'POST', { project_id: S.projectId, scene_id: S.activeSceneId });
        toast(`Generated ${r.n || ''} scratch voice takes`);
      } catch (e) { toast(e.message, true); }
    } },
    { label: 'Upload voice / audio file to canvas', action: () => document.getElementById('cv-asset-file').click() },
  ]);
}

async function openAudioStudioModalForScene() {
  if (window.__appActions && window.__appActions.openAudioStudio) window.__appActions.openAudioStudio('');
}

// ---------- Inspector (opens on shot selection, docked left of right chat) ----------

function selShotId() {
  for (const it of renderItems) {
    if (it.kind === 'shot_card' && S.canvasSel.has(it.node.id)) return it.node.ref_id;
  }
  const b = (S.multiCanvasBundles || [])[0];
  return b && b.data.shots && b.data.shots[0] ? b.data.shots[0].row.id : '';
}

function currentSv() {
  const sid = selShotId();
  for (const b of (S.multiCanvasBundles || [])) {
    const sv = (b.data.shots || []).find(s => s.row.id === sid);
    if (sv) return sv;
  }
  return null;
}

function renderInspector() {
  const slot = document.getElementById('inspector-slot');
  if (!slot) return;
  document.body.classList.toggle('insp-open', !!(S.tab === 'canvas' && S.inspectorOpen));
  if (!S.inspectorOpen) {
    slot.innerHTML = `<button class="btn sm flick-insp-pill" id="insp-open-btn" title="Open shot inspector">${icon('panel', 13)} Inspector</button>`;
    document.getElementById('insp-open-btn').onclick = () => { S.inspectorOpen = true; renderInspector(); requestCanvasDraw(); };
    return;
  }
  const sv = currentSv();
  const tabs = [['direction', 'Direction'], ['lighting', 'Lighting'], ['takes', 'Takes'], ['continuity', 'Continuity']];
  slot.innerHTML = `
    <div class="inspector flick-insp">
      <div class="insp-head">
        <div style="min-width:0">
          <div class="insp-title">${sv ? `Shot #${sv.row.shot_number}` : 'Scene Inspector'}</div>
          <div class="insp-sub">${esc(sv ? labelFrom(SIZE_OPTS, sv.row.size) + ' · ' + sv.row.status : 'Select a shot card on canvas')}</div>
        </div>
        <button class="btn ghost sm" id="insp-close-btn">✕</button>
      </div>
      <div class="insp-tabs">${tabs.map(([k, l]) => `<button class="insp-tab ${S.inspTab === k ? 'active' : ''}" data-it="${k}">${l}</button>`).join('')}</div>
      <div class="insp-body" id="insp-body"></div>
    </div>`;
  document.getElementById('insp-close-btn').onclick = () => { S.inspectorOpen = false; renderInspector(); requestCanvasDraw(); };
  slot.querySelectorAll('[data-it]').forEach(b => { b.onclick = () => { S.inspTab = b.dataset.it; renderInspector(); }; });
  const body = document.getElementById('insp-body');
  if (!sv) { body.innerHTML = `<div class="muted">Click any shot card on the canvas to inspect and direct it.</div>`; return; }
  const r = sv.row;
  if (S.inspTab === 'lighting') { renderLightingTab(body, sv); return; }
  if (S.inspTab === 'takes') { renderTakesTab(body, sv); return; }
  if (S.inspTab === 'continuity') { renderContinuityTab(body, r); return; }

  body.innerHTML = `
    ${jumpSelectHtml()}
    <div style="display:flex;gap:6px;margin-bottom:6px;flex-wrap:wrap"><span class="badge teal">${esc(r.purpose)}</span><span class="badge gold">${r.focal_mm}mm</span><span class="badge">${r.duration_ms}ms</span></div>
    <label class="field-label"><span>Shot description</span></label>
    <textarea class="txt" id="id-desc" style="width:100%">${esc(r.description)}</textarea>
    <label class="field-label"><span>Action</span></label>
    <textarea class="txt" id="id-action" style="width:100%;min-height:48px">${esc(r.action)}</textarea>
    <label class="field-label"><span>Shot size</span></label>
    <div class="preset-chips">${SIZE_OPTS.map(o => `<button class="preset-chip ${r.size === o[0] ? 'active' : ''}" data-sz="${o[0]}">${o[1]}</button>`).join('')}</div>
    <label class="field-label"><span>Angle</span></label>
    <div class="preset-chips">${ANGLE_OPTS.map(o => `<button class="preset-chip ${r.angle === o[0] ? 'active' : ''}" data-ang="${o[0]}">${o[1]}</button>`).join('')}</div>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:10px">
      <div><label class="field-label">Lens mm</label><input type="number" class="inp" id="id-focal" value="${r.focal_mm}" style="width:100%"></div>
      <div><label class="field-label">Duration (s)</label><input type="number" step="0.1" class="inp" id="id-dur" value="${(r.duration_ms / 1000).toFixed(1)}" style="width:100%"></div>
      <div><label class="field-label">Move</label><select class="sel" id="id-move" style="width:100%">${MOVE_OPTS.map(o => `<option value="${o[0]}" ${r.move_kind === o[0] ? 'selected' : ''}>${o[1]}</option>`).join('')}</select></div>
      <div><label class="field-label">Status</label>${statusSelectHtml(r.status, 'id="id-status" style="width:100%"')}</div>
    </div>
    <label class="field-label"><span>Dialogue</span></label>
    <textarea class="txt" id="id-dlg" style="width:100%;min-height:44px">${esc(r.dialogue)}</textarea>
    <label class="field-label"><span>Compiled prompt</span></label>
    <div class="prompt-box" style="font-size:10.5px;max-height:120px;overflow-y:auto">${esc(r.prompt_override || sv.prompt_preview)}</div>
    <div style="display:flex;gap:6px;margin-top:12px;flex-wrap:wrap">
      <button class="btn primary sm" id="id-gen-frame">Render frame</button>
      <button class="btn sm" id="id-gen-video">Animate</button>
      <button class="btn ghost sm" id="id-save">Save</button>
    </div>`;
  bindJump(body);
  body.querySelectorAll('[data-sz]').forEach(b => b.onclick = () => patchShot(r.id, 'size', b.dataset.sz).then(() => renderInspector()));
  body.querySelectorAll('[data-ang]').forEach(b => b.onclick = () => patchShot(r.id, 'angle', b.dataset.ang).then(() => renderInspector()));
  document.getElementById('id-status').onchange = e => patchShot(r.id, 'status', e.target.value);
  document.getElementById('id-move').onchange = e => patchShot(r.id, 'move_kind', e.target.value);
  document.getElementById('id-focal').onchange = e => patchShot(r.id, 'focal_mm', parseInt(e.target.value || '35', 10));
  document.getElementById('id-dur').onchange = e => patchShot(r.id, 'duration_ms', Math.max(500, Math.round(parseFloat(e.target.value || '4') * 1000)));
  document.getElementById('id-save').onclick = async () => {
    try {
      await api(`/api/v1/shots/${r.id}`, 'PATCH', { description: document.getElementById('id-desc').value, action: document.getElementById('id-action').value, dialogue: document.getElementById('id-dlg').value });
      toast('Shot saved'); await refreshBundlesQuiet(); S.sbLoadedOnce = false;
    } catch (e) { toast(e.message, true); }
  };
  document.getElementById('id-gen-frame').onclick = () => stageItemsModal([{ kind: 'frame', shot_id: r.id, scene_id: r.scene_id }], 'Generate frame');
  document.getElementById('id-gen-video').onclick = () => stageItemsModal([{ kind: 'video', shot_id: r.id, scene_id: r.scene_id }], 'Generate motion clip');
}

function jumpSelectHtml() {
  const opts = [];
  (S.multiCanvasBundles || []).forEach(b => (b.data.shots || []).forEach(sv => opts.push(`<option value="${esc(sv.row.id)}" ${sv.row.id === selShotId() ? 'selected' : ''}>S#${sv.row.shot_number} · ${esc(sv.row.description.slice(0, 34))}</option>`)));
  return `<select class="sel" id="insp-jump" style="width:100%;margin-bottom:10px;font-size:11px">${opts.join('')}</select>`;
}
function bindJump(body) {
  const j = body.querySelector('#insp-jump');
  if (j) j.onchange = () => {
    S.canvasSel.clear();
    const it = renderItems.find(x => x.kind === 'shot_card' && x.node.ref_id === j.value);
    if (it) { S.canvasSel = new Set([it.node.id]); centerOn(it.x, it.y); }
    renderInspector(); requestCanvasDraw();
  };
}

async function patchShot(shotId, field, val) {
  try {
    await api(`/api/v1/shots/${shotId}`, 'PATCH', { [field]: val });
    S.sbLoadedOnce = false;
    await refreshBundlesQuiet();
    requestCanvasDraw();
  } catch (e) { toast(e.message, true); }
}

async function refreshBundlesQuiet() {
  S.multiCanvasBundles = await Promise.all(visibleSceneRows().map(fetchSceneCanvasBundle));
  if (S.multiCanvasBundles.length) S.canvasData = S.multiCanvasBundles[0].data;
}

function centerOn(wx, wy) {
  const cvs = document.getElementById('scene-canvas-el');
  if (!cvs) return;
  S.canvasCam.x = wx - cvs.clientWidth / 2 / S.canvasCam.zoom;
  S.canvasCam.y = wy - cvs.clientHeight / 2 / S.canvasCam.zoom;
}

function renderLightingTab(body, sv) {
  const r = sv.row;
  body.innerHTML = `
    ${jumpSelectHtml()}
    <label class="field-label"><span>Color temperature</span><b class="mono" id="lt-k">${r.kelvin}K</b></label>
    <input type="range" class="kelvin-track" id="lt-slider" min="1800" max="10000" step="100" value="${r.kelvin}">
    <label class="field-label"><span>Key direction</span></label>
    <div class="light-grid" style="grid-template-columns:repeat(4,1fr)">
      ${['camera left 10 o clock', 'camera left 45 degrees', 'camera right 45 degrees', 'back light rim', 'overhead top light', 'front soft', 'low angle underlight', 'practical side lamp'].map((d, i) => `<button class="light-dir-btn ${r.key_dir === d ? 'active' : ''}" data-kd="${d}">${['10h', 'L45', 'R45', 'Rim', 'Top', 'Front', 'Up', 'Pract'][i]}</button>`).join('')}
    </div>
    <label class="field-label"><span>Mood / contrast</span></label>
    <select class="sel" id="lt-mood" style="width:100%">
      ${['low-key deep shadow contrast', 'high contrast chiaroscuro', 'soft low contrast wrap', 'high-key luminous even', 'hard directional noir'].map(m => `<option value="${m}" ${r.light_mood === m ? 'selected' : ''}>${m}</option>`).join('')}
    </select>
    <div style="display:flex;gap:6px;margin-top:14px"><button class="btn sm primary" id="lt-apply-shot">Apply to shot</button><button class="btn sm" id="lt-apply-scene">Apply to scene</button></div>`;
  bindJump(body);
  let kdir = r.key_dir;
  const sl = document.getElementById('lt-slider');
  sl.oninput = () => document.getElementById('lt-k').textContent = sl.value + 'K';
  body.querySelectorAll('[data-kd]').forEach(b => b.onclick = () => { kdir = b.dataset.kd; body.querySelectorAll('[data-kd]').forEach(x => x.classList.toggle('active', x === b)); });
  document.getElementById('lt-apply-shot').onclick = async () => {
    await api(`/api/v1/shots/${r.id}`, 'PATCH', { kelvin: parseInt(sl.value, 10), key_dir: kdir, light_mood: document.getElementById('lt-mood').value });
    toast('Lighting saved to shot'); S.sbLoadedOnce = false;
  };
  document.getElementById('lt-apply-scene').onclick = async () => {
    for (const sv2 of (currentSvData()?.shots || [])) await api(`/api/v1/shots/${sv2.row.id}`, 'PATCH', { kelvin: parseInt(sl.value, 10), key_dir: kdir, light_mood: document.getElementById('lt-mood').value });
    toast('Lighting applied to all shots in scene'); S.sbLoadedOnce = false;
  };
}
function currentSvData() {
  const r = currentSv(); if (!r) return null;
  return (S.multiCanvasBundles || []).find(b => b.scene.id === r.scene_id)?.data || null;
}

function renderTakesTab(body, sv) {
  const r = sv.row;
  const b = (S.multiCanvasBundles || []).find(x => x.scene.id === r.scene_id);
  const takes = ((b && b.data.takes) || []).filter(t => t.shot_id === r.id);
  body.innerHTML = `
    ${jumpSelectHtml()}
    <div class="muted" style="font-size:11px;margin-bottom:10px">${takes.length} take(s) · ${takes.filter(t => t.status === 'succeeded').length} ready</div>
    <div class="takes-grid">${takes.map(t => `<div class="take-card ${(r.frame_take_id === t.id || r.video_take_id === t.id) ? 'in-use' : ''}">
      ${t.thumb_path ? `<img src="${esc(mediaUrl(t.thumb_path))}" style="cursor:pointer" data-tv="${esc(mediaUrl(t.asset_path))}" data-k="${t.kind}">` : `<div style="aspect-ratio:2.39/1;background:var(--bg-3);display:flex;align-items:center;justify-content:center;font-size:10px;color:var(--gold)">${esc(t.status)}</div>`}
      <div class="take-card-foot">${t.status === 'succeeded' ? `<button class="btn ghost sm" data-tu="${esc(t.id)}" data-tkind="${t.kind}" style="font-size:10px;color:var(--teal)">Use</button>` : `<span class="badge gold">${esc(t.status)}</span>`}<span class="mono" style="font-size:9px">${esc(t.kind)}</span></div>
    </div>`).join('')}</div>
    <div id="insp-tk-pv" style="margin-top:10px"></div>
    <div style="display:flex;gap:6px;margin-top:12px"><button class="btn primary sm" id="it-add-f">+ Frame</button><button class="btn sm" id="it-add-v">+ Video</button></div>`;
  bindJump(body);
  document.getElementById('it-add-f').onclick = () => stageItemsModal([{ kind: 'frame', shot_id: r.id, scene_id: r.scene_id }], 'New frame');
  document.getElementById('it-add-v').onclick = () => stageItemsModal([{ kind: 'video', shot_id: r.id, scene_id: r.scene_id }], 'New video');
  body.querySelectorAll('[data-tu]').forEach(btn => btn.onclick = async () => {
    const kind = btn.dataset.tkind === 'video' ? 'video' : btn.dataset.tkind === 'sketch' ? 'sketch' : 'frame';
    await api(`/api/v1/shots/${r.id}/select-take`, 'POST', { kind, take_id: btn.dataset.tu });
    toast('Take placed in cut'); await refreshBundlesQuiet(); renderInspector(); requestCanvasDraw();
  });
  body.querySelectorAll('[data-tv]').forEach(im => im.onclick = () => {
    document.getElementById('insp-tk-pv').innerHTML = im.dataset.k === 'video' || im.dataset.tv.endsWith('.mp4') ? `<video src="${esc(im.dataset.tv)}" controls autoplay loop style="width:100%;border-radius:8px"></video>` : `<img src="${esc(im.dataset.tv)}" style="width:100%;border-radius:8px">`;
  });
}

function renderContinuityTab(body, r) {
  body.innerHTML = `
    ${jumpSelectHtml()}
    <div class="muted" style="font-size:11.5px;line-height:1.5">Scene continuity notes apply across all shots of this scene.</div>
    <label class="field-label"><span>Continuity note</span></label>
    <textarea class="txt" id="ct-note" style="width:100%;min-height:120px" placeholder="Watch stopped at midnight; Ada's satchel on counter; rain outside windows…">${esc(r.scene_id && sceneDetail && sceneDetail.scene && sceneDetail.scene.id === r.scene_id ? sceneDetail.scene.cont_note || '' : '')}</textarea>
    <button class="btn primary sm" style="margin-top:10px" id="ct-save">Save note</button>
    <button class="btn ghost sm" style="margin-top:10px" id="ct-rep">Full continuity report</button>`;
  bindJump(body);
  document.getElementById('ct-save').onclick = async () => { await api(`/api/v1/scenes/${r.scene_id}`, 'PATCH', { cont_note: document.getElementById('ct-note').value }); toast('Continuity note saved'); };
  document.getElementById('ct-rep').onclick = () => window.__appActions.openContinuityModal();
}

export async function updateCanvasFromServer() {
  if (S.tab !== 'canvas') return;
  try {
    await refreshBundlesQuiet();
    drawBoard();
    const insp = document.querySelector('.inspector');
    const typingInInsp = insp && insp.contains(document.activeElement) && ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName);
    if (!typingInInsp && S.inspectorOpen) {
      // Only re-render takes/lighting counts gently, avoid overwriting direction textarea edits
      if (S.inspTab === 'takes') renderInspector();
    }
  } catch {}
}

function open2DPlanModal() {
  openModal('2D Top-Down Blocking & Lighting Plan', `
    <div class="muted" style="font-size:12px;margin-bottom:10px">Top-down schematic of cameras, subject marks, 180° axis and key/fill lighting.</div>
    <canvas id="plan2d-cv" width="1100" height="560" style="width:100%;border-radius:10px;border:1px solid var(--line-strong);background:#0d1119"></canvas>
  `, `<button class="btn ghost" id="p2d-close">Close</button><button class="btn primary" id="p2d-dl">Download PNG</button>`, 'wide');
  const cv = document.getElementById('plan2d-cv');
  const ctx = cv.getContext('2d');
  ctx.fillStyle = '#0d1119'; ctx.fillRect(0, 0, 1100, 560);
  ctx.strokeStyle = 'rgba(255,255,255,0.06)';
  for (let x = 0; x < 1100; x += 25) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, 560); ctx.stroke(); }
  for (let y = 0; y < 560; y += 25) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(1100, y); ctx.stroke(); }
  ctx.strokeStyle = 'rgba(92,196,182,0.55)'; ctx.lineWidth = 3; ctx.strokeRect(120, 90, 860, 360);
  ctx.fillStyle = '#5cc4b6'; ctx.font = '600 14px sans-serif'; ctx.fillText('STAGE FLOOR — NORTH WALL', 132, 112);
  ctx.setLineDash([10, 8]); ctx.strokeStyle = '#e8ab4b'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(180, 280); ctx.lineTo(920, 280); ctx.stroke(); ctx.setLineDash([]);
  ctx.fillStyle = '#e8ab4b'; ctx.fillText('180° ACTION AXIS', 180, 270);
  (S.bundle.characters || []).slice(0, 5).forEach((c, i) => {
    const cx = 410 + i * 80, cy = 255;
    ctx.beginPath(); ctx.arc(cx, cy, 20, 0, Math.PI * 2); ctx.fillStyle = c.color_hex || '#a38cf7'; ctx.fill();
    ctx.fillStyle = '#fff'; ctx.font = '700 13px sans-serif'; ctx.fillText(String.fromCharCode(65 + i), cx - 5, cy + 5);
    ctx.fillStyle = '#e8e5dc'; ctx.font = '12px sans-serif'; ctx.fillText(c.name, cx - 32, cy - 30);
  });
  const shots = (S.multiCanvasBundles || []).flatMap(b => b.data.shots || []);
  shots.slice(0, 8).forEach((sv, i) => {
    const cx = 230 + i * 92, cy = 345 + (i % 2) * 32;
    ctx.beginPath(); ctx.moveTo(cx, cy - 12); ctx.lineTo(cx - 13, cy + 12); ctx.lineTo(cx + 13, cy + 12); ctx.closePath(); ctx.fillStyle = '#e2b35e'; ctx.fill();
    ctx.fillStyle = '#f5dfaf'; ctx.font = '11px monospace'; ctx.fillText(`S#${sv.row.shot_number}`, cx - 12, cy + 28);
  });
  document.getElementById('p2d-close').onclick = closeModal;
  document.getElementById('p2d-dl').onclick = () => { const a = document.createElement('a'); a.href = cv.toDataURL('image/png'); a.download = 'blocking_plan.png'; a.click(); };
}

window.__cvModel = () => ({
  items: renderItems.map(it => ({ kind: it.kind, id: it.node.id, ref_id: it.node.ref_id, title: it.node.title, x: it.x, y: it.y, w: it.w, h: it.h, takeStatus: it.take ? it.take.status : '' })),
  groups: renderGroups.filter(g => !g.suppressed).map(g => ({ key: g.key, title: g.title, outer: !!g.outer, collapsed: g.collapsed, x: g.x, y: g.y, w: g.w, h: g.h, sceneId: g.sceneId })),
  cam: { ...S.canvasCam },
  runPills: runPills.map(r => ({ x: r.x, y: r.y, w: r.w, h: r.h, nodeId: r.node.id })),
});

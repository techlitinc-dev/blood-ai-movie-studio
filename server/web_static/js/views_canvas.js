import { api, esc, icon, toast, openModal, closeModal, mediaUrl, SIZE_OPTS, ANGLE_OPTS, MOVE_OPTS, labelFrom, statusSelectHtml, STATUS_META, fmtDur, showCtxMenu } from './api.js';
import { S } from './state.js';
import { stageItemsModal, openTakesModal, openPlanModal, openShotDetailsModal } from './views_storyboard.js';
import { openCharacterDetailModal } from './views_bibles.js';

const imgCache = new Map();
const nodeRects = new Map();
let collapsedSections = new Set();
let sceneShotsCache = [];
let sceneLinesCache = [];
let sceneDetail = null;
let rafPending = false;
let hoverNodeId = null;
let dragState = null;
let audioPlayer = null;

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

export async function loadCanvasData(sceneId) {
  const sid = sceneId || S.activeSceneId;
  if (!sid) return null;
  const cd = await api(`/api/v1/canvases/by-scene/${sid}`);
  S.canvasData = cd;
  S.activeSceneId = sid;
  // Preload images
  cd.nodes.forEach(n => {
    nodeImageCandidates(n, cd).forEach(u => { if (u) getImg(u); });
  });
  const locIds = new Set(cd.nodes.filter(n => n.kind === 'location_card').map(n => n.ref_id));
  await Promise.all(Array.from(locIds).map(async lid => {
    if (S.locPlatesCache[lid]) return;
    try {
      const r = await api(`/api/v1/locations/${lid}/plates`);
      S.locPlatesCache[lid] = r.plates || [];
      (r.plates || []).forEach(p => getImg(mediaUrl(p.asset_path)));
    } catch { S.locPlatesCache[lid] = []; }
  }));
  const sd = await api(`/api/v1/scenes/${sid}`).catch(() => null);
  sceneDetail = sd;
  sceneShotsCache = sd ? sd.shots || [] : [];
  sceneLinesCache = sd ? sd.lines || [] : [];
  return cd;
}

export async function renderSceneCanvasView() {
  const host = document.getElementById('view');
  if (!S.activeSceneId && S.sceneTiles && S.sceneTiles.length) S.activeSceneId = S.sceneTiles[0].row.id;
  if (!S.activeSceneId) { host.innerHTML = `<div class="empty-state"><div class="empty-title">No scenes yet</div><div class="muted">Create a scene to open its canvas.</div></div>`; return; }

  const scRow = ((S.sceneTiles || []).map(t => t.row || t).find(s => s.id === S.activeSceneId)) || {};
  host.innerHTML = `
    <div class="canvas-shell" id="canvas-shell">
      <div class="canvas-bg-glow"></div>
      <canvas id="scene-canvas-el"></canvas>
      <div class="canvas-float-bar">
        <span class="chip gold" style="max-width:300px;overflow:hidden;text-overflow:ellipsis">${icon('canvas', 13)} <span id="cv-scene-label" style="margin-left:4px">${esc(scRow.heading || 'Scene Canvas')}</span></span>
        <button class="btn ghost sm" id="cv-story-btn">${icon('story', 13)} Story</button>
        <button class="btn ghost sm" id="cv-add-ref-btn">${icon('plus', 13)} Add ref</button>
        <input type="file" id="cv-ref-file" accept="image/*" style="display:none">
        <div class="seg-control" title="Reference wires">
          ${[['selected', 'Sel wires'], ['all', 'All wires'], ['none', 'No wires']].map(([m, l]) => `<button class="seg-btn ${S.linesMode === m ? 'active' : ''}" data-lm="${m}">${l}</button>`).join('')}
        </div>
        <button class="btn ghost sm" id="cv-plan-btn">${icon('spark', 13)} Plan shots</button>
        <button class="btn primary sm" id="cv-board-btn">${icon('image', 13)} Make storyboard</button>
        <button class="btn ghost sm" id="cv-2d-btn">${icon('frame', 13)} 2D Plan</button>
      </div>
      <div class="canvas-tools">
        ${[['select', 'frame', 'Select & move (V)'], ['hand', 'hand', 'Pan hand (H or Space+drag)'], ['note', 'edit', 'Add note at center'], ['link', 'spark', 'Wire two selected cards'], ['sketch', 'draw', '2D top-down sketch note']].map(([t, ic, tip]) => `<button class="ctool ${S.canvasTool === t ? 'active' : ''}" data-tool="${t}" title="${tip}">${icon(ic, 16)}</button>`).join('')}
        <div style="height:1px;background:var(--line);margin:3px"></div>
        <button class="ctool" id="cv-snap-sel" title="Select shot on canvas">${icon('layers', 16)}</button>
      </div>
      <div class="minimap" id="canvas-minimap"><canvas id="minimap-cv" width="376" height="236" style="width:100%;height:100%"></canvas></div>
      <div class="canvas-hud-bottom">
        <button class="btn ghost sm" id="cv-fit-btn">Fit</button>
        <button class="btn ghost sm" id="cv-tidy-btn">Tidy</button>
        <div style="width:1px;height:18px;background:var(--line)"></div>
        <button class="btn ghost sm" id="cv-zoom-out">−</button>
        <span class="mono" id="cv-zoom-label" style="font-size:11px;min-width:40px;text-align:center">${Math.round(S.canvasCam.zoom * 100)}%</span>
        <button class="btn ghost sm" id="cv-zoom-in">+</button>
        <div style="width:1px;height:18px;background:var(--line)"></div>
        <button class="btn ghost sm" id="cv-undo-btn" title="Undo last director action (Ctrl+Z)">${icon('undo', 13)} Undo</button>
      </div>
      <div id="inspector-slot"></div>
    </div>`;

  await loadCanvasData(S.activeSceneId);
  renderInspector();
  bindCanvasEvents();
  requestCanvasDraw();

  // Frame nicely around content if current view is far away
  fitInitialCamera(false);
}

function fitInitialCamera(force = false) {
  const cd = S.canvasData;
  if (!cd || !cd.nodes.length) return;
  const cvs = document.getElementById('scene-canvas-el');
  if (!cvs) return;
  const W = cvs.clientWidth, H = cvs.clientHeight;
  let minX = Infinity, minY = Infinity, maxX = -Infinity;
  cd.nodes.filter(n => n.kind !== 'section' && n.kind !== 'gen_video' && n.kind !== 'gen_frame').forEach(n => {
    minX = Math.min(minX, n.x); minY = Math.min(minY, n.y);
    maxX = Math.max(maxX, n.x + n.w);
  });
  if (!isFinite(minX)) return;
  const focusW = Math.min(1780, Math.max(1200, maxX - minX));
  const availW = Math.max(360, W - (S.inspectorOpen ? 356 : 20) - 185);
  const availH = Math.max(240, H - 185);
  const z = Math.min(0.85, Math.max(0.36, Math.min(availW / focusW, availH / 1350)));
  S.canvasCam.zoom = z;
  S.canvasCam.x = minX - 155;
  S.canvasCam.y = minY - 145;
  requestCanvasDraw();
}

function updateZoomLabel() {
  const l = document.getElementById('cv-zoom-label');
  if (l) l.textContent = `${Math.round(S.canvasCam.zoom * 100)}%`;
}

function takesMap() {
  const m = {};
  ((S.canvasData && S.canvasData.takes) || []).forEach(t => { m[t.id] = t; });
  return m;
}

function shotsMap() {
  const m = {};
  ((S.canvasData && S.canvasData.shots) || []).forEach(sv => { m[sv.row.id] = sv; });
  sceneShotsCache.forEach(s => { if (!m[s.id]) m[s.id] = { row: s }; });
  return m;
}

function nodeImageCandidates(n, cd) {
  const tm = {}; (cd.takes || []).forEach(t => { tm[t.id] = t; });
  const sm = {}; (cd.shots || []).forEach(sv => { sm[sv.row.id] = sv; });
  if (n.kind === 'shot_card') {
    const sv = sm[n.ref_id];
    const t = tm[sv && sv.row ? (sv.row.video_take_id || sv.row.frame_take_id) : ''];
    return [t && t.thumb_path && mediaUrl(t.thumb_path), sv && mediaUrl(sv.frame_asset), sv && mediaUrl(sv.video_asset)];
  }
  if (n.kind === 'gen_frame' || n.kind === 'gen_video') {
    const t = tm[n.ref_id];
    return [t && t.thumb_path && mediaUrl(t.thumb_path), t && mediaUrl(t.asset_path)];
  }
  if (n.kind === 'character_card') {
    const c = ((S.bundle && S.bundle.characters) || []).find(c => c.id === n.ref_id);
    return [c && mediaUrl(c.sheet_path || c.face_path)];
  }
  if (n.kind === 'prop_card') {
    const p = ((S.bundle && S.bundle.props) || []).find(p => p.id === n.ref_id);
    return [p && mediaUrl(p.asset_path)];
  }
  if (n.kind === 'image_ref') return [mediaUrl(n.ref_id || n.body)];
  return [];
}

function cardImageUrl(n, sv, tm) {
  if (n.kind === 'shot_card') {
    const r = sv && sv.row;
    if (r) {
      const t = tm[r.frame_take_id] || tm[r.sketch_take_id];
      if (t && t.thumb_path) return mediaUrl(t.thumb_path);
      if (sv.frame_asset) return mediaUrl(sv.frame_asset);
      if (sv.video_asset) return mediaUrl(sv.video_asset);
    }
  }
  if (n.kind === 'gen_frame' || n.kind === 'gen_video') {
    const t = tm[n.ref_id];
    if (t) return mediaUrl(t.thumb_path || t.asset_path);
  }
  if (n.kind === 'character_card') {
    const c = ((S.bundle && S.bundle.characters) || []).find(c => c.id === n.ref_id);
    if (c) return mediaUrl(c.sheet_path || c.face_path);
  }
  if (n.kind === 'prop_card') {
    const p = ((S.bundle && S.bundle.props) || []).find(p => p.id === n.ref_id);
    if (p) return mediaUrl(p.asset_path);
  }
  if (n.kind === 'image_ref') return mediaUrl(n.ref_id || n.body);
  return '';
}

function isNodeHidden(n, nodesById) {
  let p = n.parent_id;
  while (p) {
    if (collapsedSections.has(p)) return true;
    const pn = nodesById[p];
    p = pn ? pn.parent_id : '';
  }
  return false;
}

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
  else { sh = im.naturalWidth / br; sy = Math.max(0, (im.naturalHeight - sh) * 0.22); }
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
  ctx.fillStyle = '#0b0e14';
  ctx.fillRect(0, 0, cw, ch);

  const cam = S.canvasCam;
  const z = cam.zoom;
  ctx.save();
  ctx.translate(-cam.x * z, -cam.y * z);
  ctx.scale(z, z);

  // Dot grid
  const step = 32;
  const gx0 = Math.floor(cam.x / step) * step, gy0 = Math.floor(cam.y / step) * step;
  ctx.fillStyle = 'rgba(255,255,255,0.055)';
  for (let gx = gx0; gx < cam.x + cw / z + step; gx += step) {
    for (let gy = gy0; gy < cam.y + ch / z + step; gy += step) {
      ctx.fillRect(gx, gy, 1.5 / z, 1.5 / z);
    }
  }

  const cd = S.canvasData;
  if (!cd) { ctx.restore(); return; }
  const tm = takesMap();
  const sm = shotsMap();
  const byId = {};
  cd.nodes.forEach(n => { byId[n.id] = n; });
  nodeRects.clear();
  const runRects = [];

  // Sections
  cd.nodes.filter(n => n.kind === 'section').forEach(s => {
    const collapsed = collapsedSections.has(s.id);
    const h = collapsed ? 40 : s.h;
    ctx.save();
    drawRoundRect(ctx, s.x, s.y, s.w, h, 14);
    ctx.fillStyle = 'rgba(24, 30, 43, 0.45)';
    ctx.fill();
    ctx.strokeStyle = s.locked ? 'rgba(226,179,94,0.28)' : 'rgba(255,255,255,0.13)';
    ctx.lineWidth = 1.4 / z;
    ctx.stroke();
    ctx.fillStyle = '#e2b35e';
    ctx.font = '600 13px Inter, system-ui, sans-serif';
    const titleTxt = (collapsed ? '▸ ' : '▾ ') + (s.locked ? '[locked] ' : '') + (s.title || 'Section');
    ctx.fillText(titleTxt, s.x + 16, s.y + 25);
    const tw = ctx.measureText(titleTxt).width;
    ctx.fillStyle = 'rgba(180,190,205,0.65)';
    ctx.font = '11px Inter, system-ui, sans-serif';
    ctx.save(); ctx.beginPath(); ctx.rect(s.x + tw + 32, s.y + 4, Math.max(0, s.w - tw - 60), 34); ctx.clip();
    ctx.fillText(s.body || '', s.x + tw + 34, s.y + 25);
    ctx.restore();
    ctx.restore();
    nodeRects.set(s.id, { n: s, w: s.w, h });
  });

  // Edges
  const visibleNodes = cd.nodes.filter(n => n.kind !== 'section' && !isNodeHidden(n, byId));
  const showEdges = S.linesMode !== 'none';
  if (showEdges) {
    const roleColor = { identity: '#a38cf7', environment: '#5cc4b6', style: '#e2b35e', composition: '#e8ab4b', audio_ref: '#f2789f', lineage: 'rgba(160,170,185,0.4)', edit_target: '#65a8f2' };
    cd.edges.forEach(e => {
      const a = byId[e.src_id], b = byId[e.dst_id];
      if (!a || !b || a.kind === 'section' || b.kind === 'section') return;
      if (S.linesMode === 'selected' && !(S.canvasSel.has(a.id) || S.canvasSel.has(b.id))) return;
      const ax = a.x + a.w, ay = a.y + Math.min(a.h, 250) * 0.5;
      const bx = b.x, by = b.y + Math.min(b.h, 250) * 0.5;
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.bezierCurveTo(ax + 90, ay, bx - 90, by, bx, by);
      ctx.strokeStyle = roleColor[e.role] || 'rgba(160,170,185,0.35)';
      ctx.lineWidth = (e.role === 'lineage' ? 1.1 : 1.6) / z;
      if (e.role === 'lineage') ctx.setLineDash([5, 5]); else ctx.setLineDash([]);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.arc(bx, by, 3.5 / z, 0, Math.PI * 2);
      ctx.fillStyle = roleColor[e.role] || 'rgba(160,170,185,0.5)';
      ctx.fill();
    });
  }

  // Cards
  visibleNodes.forEach(n => {
    drawCard(ctx, n, tm, sm, z, runRects);
    nodeRects.set(n.id, { n, w: n.w, h: n.h });
  });

  ctx.restore();
  drawMinimap(visibleNodes);
}

function drawCard(ctx, n, tm, sm, z, runRects) {
  const selected = S.canvasSel.has(n.id);
  const hovered = hoverNodeId === n.id;
  const w = n.w, h = n.h;
  ctx.save();
  ctx.shadowColor = selected ? 'rgba(226,179,94,0.25)' : 'rgba(0,0,0,0.45)';
  ctx.shadowBlur = selected ? 22 : 14;
  ctx.shadowOffsetY = 6;
  drawRoundRect(ctx, n.x, n.y, w, h, 11);
  ctx.fillStyle = n.kind === 'text_note' ? '#191e2a' : '#141923';
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.lineWidth = (selected ? 2.2 : 1.1) / z;
  ctx.strokeStyle = selected ? '#e2b35e' : hovered ? 'rgba(226,179,94,0.55)' : 'rgba(255,255,255,0.12)';
  ctx.stroke();

  const headH = 32;
  // Header
  ctx.save();
  drawRoundRect(ctx, n.x, n.y, w, headH, 11);
  ctx.fillStyle = 'rgba(255,255,255,0.035)';
  ctx.fill();
  ctx.restore();

  const sv = sm[n.ref_id];
  const sr = sv && sv.row;
  const t = tm[n.ref_id];
  const stColor = { todo: '#6e7787', in_progress: '#65a8f2', needs_review: '#e8ab4b', done: '#4cc792', succeeded: '#4cc792', staged: '#e2b35e', running: '#65a8f2' };
  let accent = '#e2b35e';
  if (n.kind === 'shot_card' || n.kind.startsWith('gen_')) accent = stColor[(sr && sr.status) || (t && t.status) || 'todo'] || accent;
  if (n.kind === 'character_card') accent = '#a38cf7';
  if (n.kind === 'location_card') accent = '#5cc4b6';
  if (n.kind === 'prop_card') accent = '#e8ab4b';
  ctx.fillStyle = accent;
  ctx.beginPath(); ctx.arc(n.x + 14, n.y + 16, 4, 0, Math.PI * 2); ctx.fill();

  ctx.fillStyle = '#e9e5dc';
  ctx.font = '600 11.5px Inter, system-ui, sans-serif';
  let title = n.title || n.kind;
  if (sr) title = `S#${sr.shot_number} · ${labelFrom(SIZE_OPTS, sr.size)}`;
  ctx.save();
  ctx.beginPath(); ctx.rect(n.x + 24, n.y, w - 80, headH); ctx.clip();
  ctx.fillText(title, n.x + 25, n.y + 20);
  ctx.restore();

  if (n.kind === 'shot_card' || n.kind.startsWith('gen_') || n.kind === 'sketch') {
    const imgUrl = cardImageUrl(n, sv, tm);
    const ix = n.x + 8, iy = n.y + headH + 4, iw = w - 16, ih = h - headH - 40;
    drawRoundRect(ctx, ix, iy, iw, ih, 7);
    ctx.fillStyle = '#090c12'; ctx.fill();
    ctx.save(); ctx.clip();
    const im = getImg(imgUrl);
    if (im && im.complete && im.naturalWidth > 0) {
      const ir = im.naturalWidth / im.naturalHeight, br = iw / ih;
      let dw = iw, dh = ih;
      if (ir > br) { dh = iw / ir; } else { dw = ih * ir; }
      ctx.drawImage(im, ix + (iw - dw) / 2, iy + (ih - dh) / 2, dw, dh);
    } else {
      ctx.fillStyle = 'rgba(226,179,94,0.35)';
      ctx.font = '11px Inter, sans-serif';
      ctx.fillText(t && t.status === 'staged' ? 'Staged — click Run' : 'No render yet', ix + 14, iy + ih / 2);
    }
    ctx.restore();

    // Footer
    ctx.fillStyle = 'rgba(200,208,222,0.72)';
    ctx.font = '10.5px Inter, sans-serif';
    const foot = sr ? `${sr.focal_mm || 35}mm · ${sr.move_kind || 'static'} · ${fmtDur(sr.duration_ms)}` : `${t ? t.model : n.kind}`;
    ctx.fillText(foot.slice(0, 42), n.x + 12, n.y + h - 12);

    if (t && t.status === 'staged') {
      const g = (S.gens || []).find(g => g.take_id === t.id || (g.node_id === n.id && g.status === 'staged'));
      const bw = 64, bh = 24, bx = n.x + w - bw - 12, by = n.y + h - bh - 7;
      drawRoundRect(ctx, bx, by, bw, bh, 12);
      ctx.fillStyle = '#e2b35e'; ctx.fill();
      ctx.fillStyle = '#1a1306'; ctx.font = '700 11px Inter, sans-serif';
      ctx.fillText('▶ Run', bx + 14, by + 16);
      runRects.push({ x: bx, y: by, w: bw, h: bh, gen: g, node: n });
      window.__canvasRunRects = runRects;
    }
    const running = (S.gens || []).find(g => (t && g.take_id === t.id && (g.status === 'running' || g.status === 'queued' || g.status === 'submitted')) || (g.node_id === n.id && (g.status === 'running' || g.status === 'submitted')));
    if (running) {
      const p = Math.max(4, Math.min(100, running.progress || 35));
      ctx.fillStyle = 'rgba(10,14,22,0.72)'; ctx.fillRect(ix, iy, iw, 26);
      ctx.fillStyle = '#65a8f2'; ctx.fillRect(ix, iy + ih - 4, iw * (p / 100), 4);
      ctx.fillStyle = '#fff'; ctx.font = '600 10.5px Inter, sans-serif';
      ctx.fillText(`Generating ${p}%`, ix + 8, iy + 17);
    }
  } else if (n.kind === 'character_card') {
    const ch = ((S.bundle && S.bundle.characters) || []).find(c => c.id === n.ref_id);
    const imgUrl = cardImageUrl(n, null, tm);
    const im = getImg(imgUrl);
    drawCoverIm(ctx, im, n.x + 8, n.y + headH + 4, w - 16, h - headH - 44);
    ctx.fillStyle = 'rgba(167,140,247,0.75)';
    ctx.font = '10.5px Inter, sans-serif';
    ctx.fillText((ch ? ch.role_tier : 'cast') + (ch && ch.age ? ' · ' + ch.age : ''), n.x + 12, n.y + h - 11);
  } else if (n.kind === 'location_card') {
    const plates = S.locPlatesCache[n.ref_id] || [];
    const p0 = plates[0];
    const imgUrl = p0 ? mediaUrl(p0.asset_path) : '';
    const im = getImg(imgUrl);
    if (!drawCoverIm(ctx, im, n.x + 8, n.y + headH + 4, w - 16, h - headH - 42)) { ctx.fillStyle = '#5cc4b6'; ctx.font = '11px Inter, sans-serif'; ctx.fillText('Environment reference', n.x + 14, n.y + 70); }
    ctx.fillStyle = 'rgba(92,196,182,0.8)';
    ctx.font = '10.5px Inter, sans-serif';
    ctx.fillText(`${plates.length} plates · compass & times of day`, n.x + 12, n.y + h - 11);
  } else if (n.kind === 'prop_card') {
    const imgUrl = cardImageUrl(n, null, tm);
    const im = getImg(imgUrl);
    drawCoverIm(ctx, im, n.x + 8, n.y + headH + 4, w - 16, h - headH - 44);
    const pr = ((S.bundle && S.bundle.props) || []).find(p => p.id === n.ref_id);
    ctx.fillStyle = 'rgba(232,171,75,0.85)'; ctx.font = '10px Inter, sans-serif';
    ctx.fillText((pr && pr.description || '').slice(0, 44), n.x + 12, n.y + h - 11);
  } else if (n.kind === 'lighting_plot') {
    drawLightingMini(ctx, n.x + 10, n.y + headH + 6, w - 20, h - headH - 12, sr || (sceneShotsCache && sceneShotsCache[0]));
  } else if (n.kind === 'blocking') {
    drawBlockingMini(ctx, n.x + 10, n.y + headH + 6, w - 20, h - headH - 12, sr || (sceneShotsCache && sceneShotsCache[0]));
  } else {
    const body = n.body || n.title || '';
    ctx.fillStyle = '#cfd6e2';
    ctx.font = '12.5px Inter, Georgia, sans-serif';
    const lines = wrapText(ctx, body, w - 26);
    lines.slice(0, Math.floor((h - 50) / 18)).forEach((ln, i) => {
      ctx.fillText(ln, n.x + 13, n.y + headH + 22 + i * 18);
    });
  }
  ctx.restore();
  n.__runRects = runRects.slice();
}

function drawLightingMini(ctx, x, y, w, h, shot) {
  ctx.save();
  ctx.strokeStyle = 'rgba(255,255,255,0.06)'; ctx.lineWidth = 1;
  for (let gx = x; gx < x + w; gx += 18) { ctx.beginPath(); ctx.moveTo(gx, y); ctx.lineTo(gx, y + h); ctx.stroke(); }
  const cx = x + w * 0.5, cy = y + h * 0.54, r = Math.min(w, h) * 0.34;
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.strokeStyle = 'rgba(226,179,94,0.35)'; ctx.stroke();
  // Subject
  ctx.beginPath(); ctx.arc(cx, cy, 7, 0, Math.PI * 2); ctx.fillStyle = '#e8e2d4'; ctx.fill();
  // Key light at 10 o'clock
  const kx = cx - r * 0.88, ky = cy - r * 0.48;
  ctx.beginPath(); ctx.moveTo(kx, ky); ctx.lineTo(cx, cy);
  const grad = ctx.createLinearGradient(kx, ky, cx, cy);
  grad.addColorStop(0, 'rgba(255,196,120,0.55)'); grad.addColorStop(1, 'rgba(255,196,120,0.03)');
  ctx.strokeStyle = grad; ctx.lineWidth = 14; ctx.stroke();
  ctx.beginPath(); ctx.arc(kx, ky, 8, 0, Math.PI * 2); ctx.fillStyle = '#ffbe66'; ctx.fill();
  ctx.fillStyle = '#fff'; ctx.font = '700 9px sans-serif'; ctx.fillText('K', kx - 3, ky + 3);
  // Fill
  ctx.beginPath(); ctx.arc(cx + r * 0.9, cy - r * 0.15, 6, 0, Math.PI * 2); ctx.fillStyle = '#6ab6e8'; ctx.fill();
  ctx.fillStyle = '#9fc9ea'; ctx.font = '9px sans-serif'; ctx.fillText('Fill', cx + r * 0.9 + 8, cy);
  // Back
  ctx.beginPath(); ctx.arc(cx + r * 0.2, cy - r * 0.95, 6, 0, Math.PI * 2); ctx.fillStyle = '#c8a4ff'; ctx.fill();
  // Camera
  ctx.beginPath(); ctx.moveTo(cx, y + h - 2); ctx.lineTo(cx - 9, y + h - 16); ctx.lineTo(cx + 9, y + h - 16); ctx.closePath();
  ctx.fillStyle = '#4cc792'; ctx.fill();
  ctx.fillStyle = '#e2b35e'; ctx.font = '10px sans-serif';
  ctx.fillText(`${shot ? shot.kelvin : 3200}K · ${(shot && shot.key_dir || 'key 10 o clock').slice(0, 18)}`, x + 4, y + 12);
  ctx.restore();
}

function drawBlockingMini(ctx, x, y, w, h, shot) {
  ctx.save();
  ctx.strokeStyle = 'rgba(255,255,255,0.14)'; ctx.lineWidth = 1;
  ctx.strokeRect(x + 4, y + 6, w - 8, h - 12);
  // 180 line
  const ax = x + w * 0.5, ay = y + h * 0.44;
  ctx.setLineDash([5, 4]); ctx.strokeStyle = '#e8ab4b'; ctx.beginPath(); ctx.moveTo(ax - w * 0.36, ay); ctx.lineTo(ax + w * 0.36, ay); ctx.stroke(); ctx.setLineDash([]);
  // Actors
  [['A', '#a38cf7', -34, 0], ['B', '#5cc4b6', 34, 0]].forEach(([lbl, col, dx]) => {
    ctx.beginPath(); ctx.arc(ax + dx, ay + 8, 9, 0, Math.PI * 2); ctx.fillStyle = col; ctx.fill();
    ctx.fillStyle = '#0b0e14'; ctx.font = '700 10px sans-serif'; ctx.fillText(lbl, ax + dx - 3.5, ay + 11.5);
  });
  // Cameras
  [[0, 36, '1'], [-56, 40, '2'], [56, 40, '3']].forEach(([dx, dy, lbl]) => {
    ctx.beginPath(); ctx.moveTo(ax + dx, ay + dy - 6); ctx.lineTo(ax + dx - 7, ay + dy + 6); ctx.lineTo(ax + dx + 7, ay + dy + 6); ctx.closePath();
    ctx.fillStyle = '#e2b35e'; ctx.fill();
    ctx.fillStyle = '#fff'; ctx.font = '8px sans-serif'; ctx.fillText(lbl, ax + dx - 2, ay + dy + 16);
  });
  ctx.fillStyle = '#5cc4b6'; ctx.font = '10px Inter, sans-serif';
  ctx.fillText(`180° axis · eyeline ${shot ? shot.axis_side : 'A'}`, x + 4, y + 12);
  ctx.restore();
}

function drawMinimap(visibleNodes) {
  const mc = document.getElementById('minimap-cv');
  if (!mc || !S.canvasData) return;
  const ctx = mc.getContext('2d');
  ctx.fillStyle = '#0f131b'; ctx.fillRect(0, 0, mc.width, mc.height);
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const all = S.canvasData.nodes;
  if (!all.length) return;
  all.forEach(n => { minX = Math.min(minX, n.x); minY = Math.min(minY, n.y); maxX = Math.max(maxX, n.x + n.w); maxY = Math.max(maxY, n.y + n.h); });
  const pad = 80;
  const s = Math.min(mc.width / (maxX - minX + pad * 2), mc.height / (maxY - minY + pad * 2));
  const ox = (mc.width - (maxX - minX) * s) / 2 - minX * s;
  const oy = (mc.height - (maxY - minY) * s) / 2 - minY * s;
  all.forEach(n => {
    ctx.fillStyle = n.kind === 'section' ? 'rgba(226,179,94,0.16)' : n.kind === 'shot_card' ? 'rgba(226,179,94,0.7)' : 'rgba(92,196,182,0.6)';
    ctx.fillRect((n.x) * s + ox, (n.y) * s + oy, Math.max(2, n.w * s), Math.max(2, n.h * s));
  });
  const cvs = document.getElementById('scene-canvas-el');
  const cam = S.canvasCam;
  const vx = cam.x * s + ox, vy = cam.y * s + oy, vw = cvs.clientWidth * s, vh = cvs.clientHeight * s;
  ctx.strokeStyle = '#e2b35e'; ctx.lineWidth = 2; ctx.strokeRect(vx, vy, vw, vh);
  mc.__mapInfo = { s, ox, oy };
}

function screenToWorld(clientX, clientY) {
  const cvs = document.getElementById('scene-canvas-el');
  const r = cvs.getBoundingClientRect();
  const cam = S.canvasCam;
  return { x: (clientX - r.left) / cam.zoom + cam.x, y: (clientY - r.top) / cam.zoom + cam.y };
}

function hitNode(wx, wy) {
  if (!S.canvasData) return null;
  const byId = {};
  S.canvasData.nodes.forEach(n => { byId[n.id] = n; });
  const list = S.canvasData.nodes.filter(n => n.kind !== 'section' && !isNodeHidden(n, byId)).slice().reverse();
  for (const n of list) {
    if (wx >= n.x && wx <= n.x + n.w && wy >= n.y && wy <= n.y + n.h) return n;
  }
  const secs = S.canvasData.nodes.filter(n => n.kind === 'section').slice().reverse();
  for (const s of secs) if (wx >= s.x && wx <= s.x + s.w && wy >= s.y && wy <= s.y + 34) return s;
  return null;
}

function bindCanvasEvents() {
  const cvs = document.getElementById('scene-canvas-el');
  const shell = document.getElementById('canvas-shell');

  shell.querySelectorAll('[data-lm]').forEach(b => { b.onclick = () => { S.linesMode = b.dataset.lm; shell.querySelectorAll('[data-lm]').forEach(x => x.classList.toggle('active', x === b)); requestCanvasDraw(); }; });
  document.getElementById('cv-story-btn').onclick = () => window.__appActions.toggleFloatingStory();
  document.getElementById('cv-add-ref-btn').onclick = () => document.getElementById('cv-ref-file').click();
  document.getElementById('cv-ref-file').onchange = async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    const reader = new FileReader();
    reader.onload = async () => {
      const b64 = String(reader.result).split(',')[1];
      try {
        const up = await api('/api/v1/uploads', 'POST', { filename: f.name, data_b64: b64 });
        await canvasBatch([{ op: 'add', kind: 'image_ref', ref_id: up.url, title: f.name, x: -80, y: -260, w: 360, h: 290 }]);
        toast('Reference added to scene canvas');
      } catch (err) { toast(err.message, true); }
    };
    reader.readAsDataURL(f);
  };
  document.getElementById('cv-plan-btn').onclick = () => openPlanModal(S.activeSceneId, async () => { await loadCanvasData(); renderInspector(); requestCanvasDraw(); toast('Shots planned on canvas'); });
  document.getElementById('cv-board-btn').onclick = async () => {
    const shots = await api(`/api/v1/scenes/${S.activeSceneId}/shots`);
    const items = (shots || []).map(s => ({ kind: 'frame', shot_id: (s.row || s).id, scene_id: S.activeSceneId, place_node: true }));
    stageItemsModal(items, 'Make storyboard — place on this scene canvas');
  };
  document.getElementById('cv-2d-btn').onclick = open2DPlanModal;

  document.getElementById('cv-fit-btn').onclick = () => { fitInitialCamera(true); updateZoomLabel(); };
  document.getElementById('cv-tidy-btn').onclick = async () => {
    try {
      await canvasBatch([{ op: 'tidy', mode: 'grid' }]);
      fitInitialCamera(true); updateZoomLabel(); toast('Canvas tidied');
    } catch (e) { toast(e.message, true); }
  };
  document.getElementById('cv-zoom-out').onclick = () => zoomAtCenter(1 / 1.2);
  document.getElementById('cv-zoom-in').onclick = () => zoomAtCenter(1.2);
  document.getElementById('cv-undo-btn').onclick = async () => { await window.__appActions.undoProject(); await loadCanvasData(); renderInspector(); requestCanvasDraw(); };

  shell.querySelectorAll('[data-tool]').forEach(b => {
    b.onclick = async () => {
      const t = b.dataset.tool;
      if (t === 'note') {
        openModal('Add note to scene canvas', `<textarea class="txt" id="cv-note-txt" style="width:100%;min-height:120px" placeholder="Director note, sound cue, blocking instruction…"></textarea>`, `<button class="btn primary" id="cv-note-save">Place note</button>`);
        document.getElementById('cv-note-save').onclick = async () => {
          closeModal();
          const pt = screenToWorld(cvs.clientWidth / 2 - 160, cvs.clientHeight / 2 - 100);
          await canvasBatch([{ op: 'add', kind: 'text_note', title: 'Director note', body: document.getElementById('cv-note-txt') ? document.getElementById('cv-note-txt').value : '' , x: Math.round(pt.x), y: Math.round(pt.y), w: 320, h: 180 }]);
        };
        return;
      }
      if (t === 'link') {
        const sel = Array.from(S.canvasSel);
        if (sel.length < 2) { toast('Select two cards first (Shift+click), then Wire', true); return; }
        await canvasBatch([{ op: 'edge_add', src_id: sel[0], dst_id: sel[1], role: 'identity' }]);
        toast('Identity reference edge added');
        return;
      }
      if (t === 'sketch') {
        await canvasBatch([{ op: 'add', kind: 'blocking', title: '2D Blocking Plan', body: '', x: -120, y: -190, w: 360, h: 260 }]);
        toast('Blocking card added');
        return;
      }
      S.canvasTool = t;
      shell.querySelectorAll('[data-tool]').forEach(x => x.classList.toggle('active', x.dataset.tool === t));
    };
  });
  document.getElementById('cv-snap-sel').onclick = () => {
    const firstShot = S.canvasData.shots && S.canvasData.shots[0];
    const card = firstShot && S.canvasData.nodes.find(n => n.kind === 'shot_card' && n.ref_id === firstShot.row.id);
    if (card) { S.canvasSel = new Set([card.id]); centerOnNode(card); S.inspTab = 'direction'; renderInspector(); requestCanvasDraw(); }
  };

  const minimapEl = document.getElementById('canvas-minimap');
  minimapEl.addEventListener('mousedown', (e) => {
    const info = minimapEl.querySelector('canvas').__mapInfo;
    if (!info) return;
    const r = minimapEl.getBoundingClientRect();
    const mx = (e.clientX - r.left) * 2, my = (e.clientY - r.top) * 2;
    S.canvasCam.x = (mx - info.ox) / info.s - cvs.clientWidth / 2 / S.canvasCam.zoom;
    S.canvasCam.y = (my - info.oy) / info.s - cvs.clientHeight / 2 / S.canvasCam.zoom;
    requestCanvasDraw();
  });

  cvs.addEventListener('wheel', (e) => {
    e.preventDefault();
    zoomAtPoint(e.clientX, e.clientY, e.deltaY < 0 ? 1.1 : 0.9);
  }, { passive: false });

  cvs.addEventListener('mousedown', (e) => {
    if (e.target !== cvs) return;
    const w = screenToWorld(e.clientX, e.clientY);
    const hit = hitNode(w.x, w.y);
    if (e.button === 1 || S.canvasTool === 'hand' || window.__spaceDown) {
      dragState = { type: 'pan', sx: e.clientX, sy: e.clientY, cx: S.canvasCam.x, cy: S.canvasCam.y };
      return;
    }
    if (!hit) {
      if (!e.shiftKey) { S.canvasSel.clear(); renderInspector(); }
      dragState = { type: 'pan', sx: e.clientX, sy: e.clientY, cx: S.canvasCam.x, cy: S.canvasCam.y, moved: false, startedEmpty: true };
      requestCanvasDraw();
      return;
    }
    // Run button hit test
    const runRects = window.__canvasRunRects || [];
    for (const rr of runRects) {
      if (w.x >= rr.x && w.x <= rr.x + rr.w && w.y >= rr.y && w.y <= rr.y + rr.h) {
        runStagedGen(rr.gen, rr.node);
        return;
      }
    }
    // Section collapse toggle
    if (hit.kind === 'section') {
      if (w.x < hit.x + 42) {
        if (collapsedSections.has(hit.id)) collapsedSections.delete(hit.id); else collapsedSections.add(hit.id);
        requestCanvasDraw();
      }
      return;
    }

    if (e.shiftKey) {
      if (S.canvasSel.has(hit.id)) S.canvasSel.delete(hit.id); else S.canvasSel.add(hit.id);
    } else if (!S.canvasSel.has(hit.id)) {
      S.canvasSel = new Set([hit.id]);
    }
    if (hit.kind === 'shot_card') S.inspTab = 'direction';
    renderInspector();
    requestCanvasDraw();

    const origs = Array.from(S.canvasSel).map(id => {
      const n = S.canvasData.nodes.find(x => x.id === id);
      return { id, x: n.x, y: n.y, kind: n.kind };
    });
    dragState = { type: 'move', sx: e.clientX, sy: e.clientY, origs, moved: false };
  });

  window.addEventListener('mousemove', onWinMouseMove);
  window.addEventListener('mouseup', onWinMouseUp);

  cvs.addEventListener('mousemove', (e) => {
    if (dragState) return;
    const w = screenToWorld(e.clientX, e.clientY);
    const hit = hitNode(w.x, w.y);
    const nid = hit ? hit.id : null;
    if (nid !== hoverNodeId) { hoverNodeId = nid; cvs.style.cursor = nid ? 'pointer' : 'default'; requestCanvasDraw(); }
  });

  cvs.addEventListener('dblclick', (e) => {
    const w = screenToWorld(e.clientX, e.clientY);
    const hit = hitNode(w.x, w.y);
    if (!hit) return;
    if (hit.kind === 'shot_card' && hit.ref_id) { openTakesModal(hit.ref_id); return; }
    if (hit.kind === 'character_card' && hit.ref_id) { openCharacterDetailModal(hit.ref_id); return; }
    if (hit.kind === 'text_note') {
      openModal('Edit note', `<textarea class="txt" id="nt-edit" style="width:100%;min-height:120px">${esc(hit.body)}</textarea>`, `<button class="btn primary" id="nt-ok">Save</button>`);
      document.getElementById('nt-ok').onclick = async () => {
        const v = document.getElementById('nt-edit').value;
        closeModal(); await canvasBatch([{ op: 'update', id: hit.id, body: v }]);
      };
    }
  });

  cvs.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    const w = screenToWorld(e.clientX, e.clientY);
    const hit = hitNode(w.x, w.y);
    if (!hit) return;
    if (!S.canvasSel.has(hit.id)) S.canvasSel = new Set([hit.id]);
    requestCanvasDraw();
    const items = [];
    if (hit.kind === 'shot_card') {
      items.push({ label: 'Open takes & alternatives', action: () => openTakesModal(hit.ref_id) });
      items.push({ label: 'Open shot details', action: () => openShotDetailsModal(hit.ref_id) });
      items.push({ label: 'Generate frame for this shot', action: () => stageItemsModal([{ kind: 'frame', shot_id: hit.ref_id, scene_id: S.activeSceneId }], 'Stage frame') });
      items.push({ label: 'Animate shot (motion clip)', action: () => stageItemsModal([{ kind: 'video', shot_id: hit.ref_id, scene_id: S.activeSceneId }], 'Stage motion clip') });
      items.push({ divider: true });
    }
    if (S.canvasSel.size >= 2) {
      items.push({ label: 'Wire as character identity', action: async () => { const s = Array.from(S.canvasSel); await canvasBatch([{ op: 'edge_add', src_id: s[0], dst_id: s[1], role: 'identity' }]); toast('Wired identity reference'); } });
      items.push({ label: 'Wire as environment plate', action: async () => { const s = Array.from(S.canvasSel); await canvasBatch([{ op: 'edge_add', src_id: s[0], dst_id: s[1], role: 'environment' }]); toast('Wired environment reference'); } });
    }
    if (hit.kind === 'audio_ref') items.push({ label: 'Play audio reference', action: () => playAudioUrl(hit.ref_id || hit.body) });
    items.push({ label: 'Focus on card', action: () => centerOnNode(hit) });
    items.push({ label: 'Delete card from canvas', danger: true, action: async () => {
      if (!confirm('Remove selected card(s) from this canvas? Media takes stay in the library.')) return;
      await canvasBatch(Array.from(S.canvasSel).map(id => ({ op: 'delete', id })));
      S.canvasSel.clear(); renderInspector();
    } });
    showCtxMenu(e.clientX, e.clientY, items);
  });
}

function onWinMouseMove(e) {
  if (!dragState || S.tab !== 'canvas') return;
  const cam = S.canvasCam;
  if (dragState.type === 'pan') {
    cam.x = dragState.cx - (e.clientX - dragState.sx) / cam.zoom;
    cam.y = dragState.cy - (e.clientY - dragState.sy) / cam.zoom;
    requestCanvasDraw();
  } else if (dragState.type === 'move') {
    const dx = (e.clientX - dragState.sx) / cam.zoom, dy = (e.clientY - dragState.sy) / cam.zoom;
    if (Math.abs(dx) + Math.abs(dy) > 3) dragState.moved = true;
    dragState.origs.forEach(o => {
      const n = S.canvasData.nodes.find(x => x.id === o.id);
      if (n && n.kind !== 'section' && !n.locked) { n.x = o.x + dx; n.y = o.y + dy; }
    });
    requestCanvasDraw();
  }
}

async function onWinMouseUp() {
  if (!dragState) return;
  const st = dragState;
  dragState = null;
  if (st.type === 'move' && st.moved) {
    const ops = st.origs.map(o => {
      const n = S.canvasData.nodes.find(x => x.id === o.id);
      return { op: 'update', id: o.id, x: Math.round(n.x), y: Math.round(n.y) };
    });
    try { await canvasBatch(ops, false); } catch (e) { toast(e.message, true); }
  }
}

function zoomAtCenter(f) {
  const cvs = document.getElementById('scene-canvas-el');
  if (!cvs) return;
  const r = cvs.getBoundingClientRect();
  zoomAtPoint(r.left + cvs.clientWidth / 2, r.top + cvs.clientHeight / 2, f);
}

function zoomAtPoint(clientX, clientY, f) {
  const cvs = document.getElementById('scene-canvas-el');
  if (!cvs) return;
  const rect = cvs.getBoundingClientRect();
  const px = clientX - rect.left, py = clientY - rect.top;
  const cam = S.canvasCam;
  const wx = px / cam.zoom + cam.x, wy = py / cam.zoom + cam.y;
  cam.zoom = Math.max(0.18, Math.min(2.2, cam.zoom * f));
  cam.x = wx - px / cam.zoom;
  cam.y = wy - py / cam.zoom;
  updateZoomLabel();
  requestCanvasDraw();
}

function centerOnNode(n) {
  const cvs = document.getElementById('scene-canvas-el');
  if (!cvs) return;
  S.canvasCam.x = n.x + n.w / 2 - (cvs.clientWidth - 340) / 2 / S.canvasCam.zoom;
  S.canvasCam.y = n.y + n.h / 2 - cvs.clientHeight / 2 / S.canvasCam.zoom;
  requestCanvasDraw();
}

async function canvasBatch(ops, redraw = true) {
  const cid = S.canvasData && S.canvasData.canvas ? S.canvasData.canvas.id : '';
  if (!cid) return;
  const res = await api(`/api/v1/canvases/${cid}/batch`, 'POST', { base_rev: -1, ops });
  await loadCanvasData(S.activeSceneId);
  if (redraw) requestCanvasDraw();
  return res;
}

async function runStagedGen(g, n) {
  let genId = g && g.id;
  if (!genId) {
    const gens = await api(`/api/v1/projects/${S.projectId}/generations`);
    const found = gens.find(x => x.node_id === n.id || (x.take_id === n.ref_id && x.status === 'staged'));
    if (found) genId = found.id;
  }
  if (!genId) { toast('No staged job found for this card', true); return; }
  try {
    await api(`/api/v1/generations/${genId}/run`, 'POST');
    toast('Generation running…');
    if (window.__appActions) window.__appActions.triggerPoll();
    requestCanvasDraw();
  } catch (e) { toast(e.message, true, 5000); }
}

function playAudioUrl(url) {
  if (!url) return;
  if (audioPlayer) audioPlayer.pause();
  audioPlayer = new Audio(mediaUrl(url));
  audioPlayer.play().catch(e => toast('Audio play failed: ' + e.message, true));
}

export async function updateCanvasFromServer() {
  if (S.tab !== 'canvas' || !S.activeSceneId) return;
  try {
    const prevTakes = (S.canvasData && S.canvasData.takes || []).filter(t => t.status === 'succeeded').length;
    await loadCanvasData(S.activeSceneId);
    drawBoard();
    const insp = document.querySelector('.inspector');
    const focusedInInsp = insp && insp.contains(document.activeElement) && ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName);
    if (!focusedInInsp) {
      const nextTakes = (S.canvasData && S.canvasData.takes || []).filter(t => t.status === 'succeeded').length;
      if (nextTakes !== prevTakes || S.inspTab === 'takes') renderInspector();
    }
  } catch {}
}

function selShotId() {
  for (const id of S.canvasSel) {
    const n = (S.canvasData.nodes || []).find(n => n.id === id);
    if (n && n.kind === 'shot_card') return n.ref_id;
  }
  const allShots = S.canvasData.shots || [];
  if (S.canvasSelectedShotId && allShots.some(s => s.row.id === S.canvasSelectedShotId)) return S.canvasSelectedShotId;
  return allShots[0] ? allShots[0].row.id : '';
}

function renderInspector() {
  const slot = document.getElementById('inspector-slot');
  if (!slot || !S.canvasData) return;
  if (!S.inspectorOpen) {
    slot.innerHTML = `<button class="btn" style="position:absolute;top:64px;right:14px;z-index:15;background:var(--glass)" id="insp-open-btn">${icon('panel', 14)} Inspector</button>`;
    document.getElementById('insp-open-btn').onclick = () => { S.inspectorOpen = true; document.body.classList.add('insp-open'); renderInspector(); requestCanvasDraw(); };
    document.body.classList.remove('insp-open');
    return;
  }
  document.body.classList.add('insp-open');
  const selectedNode = (S.canvasData.nodes || []).find(n => S.canvasSel.has(n.id));
  const shotId = selShotId();
  const sv = (S.canvasData.shots || []).find(s => s.row.id === shotId);
  const scene = sceneDetail ? sceneDetail.scene : null;
  const tabs = [['direction', 'Direction'], ['lighting', 'Lighting'], ['refs', 'Refs'], ['takes', 'Takes'], ['continuity', 'Continuity']];

  slot.innerHTML = `
    <div class="inspector">
      <div class="insp-head">
        <div style="min-width:0">
          <div class="insp-title" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${selectedNode ? esc(selectedNode.title || selectedNode.kind) : esc(scene ? scene.heading : 'Scene Inspector')}</div>
          <div class="insp-sub">${selectedNode ? esc(selectedNode.kind.replace('_', ' ')) : `${(S.canvasData.shots || []).length} shots on this scene`}</div>
        </div>
        <button class="btn ghost sm" id="insp-close-btn" title="Collapse inspector">✕</button>
      </div>
      <div class="insp-tabs">${tabs.map(([k, l]) => `<button class="insp-tab ${S.inspTab === k ? 'active' : ''}" data-it="${k}">${l}</button>`).join('')}</div>
      <div class="insp-body" id="insp-body"></div>
    </div>`;
  document.getElementById('insp-close-btn').onclick = () => { S.inspectorOpen = false; renderInspector(); requestCanvasDraw(); };
  slot.querySelectorAll('[data-it]').forEach(b => { b.onclick = () => { S.inspTab = b.dataset.it; renderInspector(); }; });

  const body = document.getElementById('insp-body');
  if (S.inspTab === 'takes') { renderInspTakes(body, sv); return; }
  if (S.inspTab === 'continuity') { renderInspContinuity(body, scene); return; }
  if (S.inspTab === 'refs') { renderInspRefs(body, scene); return; }
  if (!sv) { body.innerHTML = `<div class="muted">No shots on this scene yet. Plan shots or add one.</div><button class="btn primary" style="margin-top:12px" id="insp-plan-first">Plan shots</button>`; const pf = document.getElementById('insp-plan-first'); if (pf) pf.onclick = () => openPlanModal(S.activeSceneId); return; }
  if (S.inspTab === 'lighting') renderInspLighting(body, sv.row);
  else renderInspDirection(body, sv, selectedNode);
}

function shotSelectDropdownHtml() {
  return `<select class="sel" id="insp-shot-jump" style="width:100%;margin-bottom:10px;font-size:11.5px">${(S.canvasData.shots || []).map(s => `<option value="${esc(s.row.id)}" ${s.row.id === selShotId() ? 'selected' : ''}>#${s.row.shot_number} — ${esc((s.row.description || s.row.size).slice(0, 42))}</option>`).join('')}</select>`;
}

function bindShotJump() {
  const j = document.getElementById('insp-shot-jump');
  if (j) j.onchange = () => {
    S.canvasSelectedShotId = j.value;
    const card = S.canvasData.nodes.find(n => n.kind === 'shot_card' && n.ref_id === j.value);
    if (card) { S.canvasSel = new Set([card.id]); centerOnNode(card); } else S.canvasSel.clear();
    renderInspector(); requestCanvasDraw();
  };
}

async function patchShotField(shotId, field, val) {
  try {
    const updated = await api(`/api/v1/shots/${shotId}`, 'PATCH', { [field]: val });
    const sv = (S.canvasData.shots || []).find(s => s.row.id === shotId);
    if (sv) sv.row = updated.row || updated;
    S.sbLoadedOnce = false;
    requestCanvasDraw();
  } catch (e) { toast(e.message, true, 4500); }
}

function renderInspDirection(body, sv, node) {
  const r = sv.row;
  body.innerHTML = `
    ${shotSelectDropdownHtml()}
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">${'<span class="badge teal">' + esc(r.purpose || 'coverage') + '</span>'}<span class="mono muted" style="font-size:10.5px">#${r.shot_number}</span></div>
    <label class="field-label"><span>Shot description</span></label>
    <textarea class="txt" id="id-desc" style="width:100%">${esc(r.description)}</textarea>
    <label class="field-label"><span>Action / blocking</span></label>
    <textarea class="txt" id="id-action" style="width:100%;min-height:52px">${esc(r.action)}</textarea>
    <label class="field-label"><span>Shot size</span></label>
    <div class="preset-chips">${SIZE_OPTS.map(o => `<button class="preset-chip ${r.size === o[0] ? 'active' : ''}" data-sz="${o[0]}">${o[1].replace('Extreme ', 'E. ')}</button>`).join('')}</div>
    <label class="field-label"><span>Camera angle</span></label>
    <div class="preset-chips">${ANGLE_OPTS.map(o => `<button class="preset-chip ${r.angle === o[0] ? 'active' : ''}" data-ang="${o[0]}">${o[1]}</button>`).join('')}</div>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:9px;margin-top:10px">
      <div><label class="field-label">Lens (mm)</label><input type="number" class="inp" id="id-focal" value="${r.focal_mm}" style="width:100%"></div>
      <div><label class="field-label">Duration (s)</label><input type="number" step="0.1" class="inp" id="id-dur" value="${(r.duration_ms / 1000).toFixed(1)}" style="width:100%"></div>
      <div><label class="field-label">Move</label><select class="sel" id="id-move" style="width:100%">${MOVE_OPTS.map(o => `<option value="${o[0]}" ${r.move_kind === o[0] ? 'selected' : ''}>${o[1]}</option>`).join('')}</select></div>
      <div><label class="field-label">Status</label>${statusSelectHtml(r.status, 'id="id-status" style="width:100%"')}</div>
    </div>
    <label class="field-label"><span>Dialogue</span></label>
    <textarea class="txt" id="id-dlg" style="width:100%;min-height:46px">${esc(r.dialogue)}</textarea>
    <label class="field-label"><span>Sound</span></label>
    <input class="inp" id="id-sound" value="${esc(r.sound)}" style="width:100%">
    <label class="field-label"><span>Compiled image prompt</span><button class="btn ghost sm" id="id-copy-prompt" style="padding:1px 7px">Copy</button></label>
    <div class="prompt-box" id="id-prompt-prev" style="max-height:130px;overflow-y:auto">${esc(r.prompt_override || sv.prompt_preview)}</div>
    <label class="field-label"><span>Motion prompt (I2V)</span></label>
    <div class="prompt-box" style="font-size:11px">${esc(sv.motion_prompt || '')}</div>
    <div style="display:flex;gap:7px;margin-top:14px;flex-wrap:wrap">
      <button class="btn primary sm" id="id-gen-frame">${icon('image', 12)} Render frame</button>
      <button class="btn sm" id="id-gen-video">${icon('film', 12)} Animate</button>
      <button class="btn ghost sm" id="id-save">Save</button>
    </div>`;
  bindShotJump();
  const savePatch = async (patch) => {
    await patchShotField(r.id, Object.keys(patch)[0], patch[Object.keys(patch)[0]]);
    Object.assign(r, patch);
    if (Object.keys(patch).length > 1) {
      try { const up = await api(`/api/v1/shots/${r.id}`, 'PATCH', patch); r = up.row || up; } catch {}
    }
  };
  body.querySelectorAll('[data-sz]').forEach(b => { b.onclick = async () => { await patchShotField(r.id, 'size', b.dataset.sz); renderInspDirection(body, Object.assign({}, sv, { row: Object.assign({}, r, { size: b.dataset.sz }) }), node); }; });
  body.querySelectorAll('[data-ang]').forEach(b => { b.onclick = async () => { await patchShotField(r.id, 'angle', b.dataset.ang); renderInspDirection(body, Object.assign({}, sv, { row: Object.assign({}, r, { angle: b.dataset.ang }) }), node); }; });
  document.getElementById('id-status').onchange = e => patchShotField(r.id, 'status', e.target.value);
  document.getElementById('id-move').onchange = e => patchShotField(r.id, 'move_kind', e.target.value);
  document.getElementById('id-focal').onchange = e => patchShotField(r.id, 'focal_mm', parseInt(e.target.value || '35', 10));
  document.getElementById('id-dur').onchange = e => patchShotField(r.id, 'duration_ms', Math.max(500, Math.round(parseFloat(e.target.value || '4') * 1000)));
  document.getElementById('id-save').onclick = async () => {
    const patch = { description: document.getElementById('id-desc').value, action: document.getElementById('id-action').value, dialogue: document.getElementById('id-dlg').value, sound: document.getElementById('id-sound').value };
    try {
      const up = await api(`/api/v1/shots/${r.id}`, 'PATCH', patch);
      sv.row = up.row || up; Object.assign(r, patch);
      document.getElementById('id-prompt-prev').textContent = r.prompt_override || sv.prompt_preview;
      toast('Shot saved');
    } catch (e) { toast(e.message, true); }
  };
  document.getElementById('id-copy-prompt').onclick = () => { navigator.clipboard && navigator.clipboard.writeText(document.getElementById('id-prompt-prev').textContent); toast('Prompt copied'); };
  document.getElementById('id-gen-frame').onclick = () => stageItemsModal([{ kind: 'frame', shot_id: r.id, scene_id: r.scene_id }], 'Render frame');
  document.getElementById('id-gen-video').onclick = () => stageItemsModal([{ kind: 'video', shot_id: r.id, scene_id: r.scene_id }], 'Animate shot');
}

function renderInspLighting(body, r) {
  const angles = [
    [0, 0, 'Noon'], [90, 0, 'E'], [180, 0, 'S'], [270, 0, 'W'],
    [-45, -40, 'NW'], [45, -40, 'NE'], [-45, 40, 'SW'], [45, 40, 'SE'],
  ];
  body.innerHTML = `
    ${shotSelectDropdownHtml()}
    <label class="field-label"><span>Key light direction</span></label>
    <div class="clock-dial-wrap">
      <svg width="112" height="112" viewBox="0 0 120 120" id="light-dial-svg">
        <circle cx="60" cy="60" r="50" fill="rgba(255,255,255,0.03)" stroke="rgba(255,255,255,0.16)"/>
        <circle cx="60" cy="60" r="34" fill="none" stroke="rgba(255,255,255,0.06)"/>
        <circle cx="60" cy="60" r="6" fill="#e8e2d4"/>
        <line id="dial-key-ray" x1="22" y1="30" x2="60" y2="60" stroke="#ffbe66" stroke-width="5" stroke-linecap="round" opacity="0.75"/>
        <circle id="dial-key-dot" cx="22" cy="30" r="8" fill="#ffbe66"/>
        <text x="57" y="84" fill="#9fb0c8" font-size="9">Cam</text>
      </svg>
      <div style="flex:1">
        <div class="mono" style="font-size:20px;color:#ffbe66;font-weight:600" id="kelvin-big">${r.kelvin}K</div>
        <div class="muted" id="kelvin-desc" style="font-size:11px;margin-top:4px"></div>
        <div class="light-grid" style="grid-template-columns:repeat(4,1fr)">
          ${['camera left 10 o clock', 'camera left 45 degrees', 'camera right 45 degrees', 'camera right 10 o clock', 'back light rim', 'overhead top light', 'front soft', 'low angle underlight'].map((d, i) => `<button class="light-dir-btn ${r.key_dir === d ? 'active' : ''}" data-kdir="${d}" title="${d}">${['10h', 'L45', 'R45', '2h', 'Rim', 'Top', 'Front', 'Uplight'][i]}</button>`).join('')}
        </div>
      </div>
    </div>
    <label class="field-label"><span>Color temperature</span></label>
    <input type="range" class="kelvin-track" id="kelvin-slider" min="1800" max="10000" step="100" value="${r.kelvin}">
    <label class="field-label"><span>Contrast / lighting mood</span></label>
    <select class="sel" id="light-mood-sel" style="width:100%">
      ${['low-key deep shadow contrast', 'high contrast chiaroscuro', 'soft low contrast wrap', 'high-key luminous even', 'hard directional noir', 'practical motivated pools', 'natural overcast diffuse'].map(m => `<option value="${m}" ${r.light_mood === m ? 'selected' : ''}>${m}</option>`).join('')}
    </select>
    <label class="field-label"><span>Quality</span></label>
    <input class="inp" id="light-quality" value="${esc(r.light_quality)}" style="width:100%">
    <div style="display:flex;gap:7px;margin-top:14px"><button class="btn primary sm" id="light-apply-all">Apply to scene</button><button class="btn sm" id="light-apply-shot">Apply to shot</button></div>`;
  bindShotJump();
  const descK = (k) => k < 2600 ? 'Candlelight / sodium practical' : k < 3400 ? 'Warm tungsten practical' : k < 4600 ? 'Neutral warm halogen' : k < 6000 ? 'Daylight balance' : k < 8000 ? 'Cool overcast / moonlight' : 'Cold blue night / monitor';
  const updateDial = (kelvin, keyDir) => {
    const m = keyDir.match(/left|right/);
    const side = keyDir.includes('left') ? -1 : keyDir.includes('right') ? 1 : 0;
    const ang = keyDir.includes('back') || keyDir.includes('rim') ? -Math.PI / 2 : side * 0.85 - Math.PI / 2 + side * 0.5;
    const kx = 60 + Math.cos(ang + (side ? 0 : 0.6)) * 38, ky = 60 + Math.sin(ang) * 38;
    document.getElementById('dial-key-dot').setAttribute('cx', kx);
    document.getElementById('dial-key-dot').setAttribute('cy', ky);
    document.getElementById('dial-key-ray').setAttribute('x1', kx);
    document.getElementById('dial-key-ray').setAttribute('y1', ky);
    document.getElementById('kelvin-desc').textContent = descK(kelvin);
  };
  updateDial(r.kelvin, r.key_dir);
  const sl = document.getElementById('kelvin-slider');
  sl.oninput = () => { document.getElementById('kelvin-big').textContent = sl.value + 'K'; updateDial(parseInt(sl.value, 10), r.key_dir); };
  sl.onchange = () => patchShotField(r.id, 'kelvin', parseInt(sl.value, 10));
  body.querySelectorAll('[data-kdir]').forEach(b => { b.onclick = () => { r.key_dir = b.dataset.kdir; patchShotField(r.id, 'key_dir', r.key_dir); body.querySelectorAll('[data-kdir]').forEach(x => x.classList.toggle('active', x === b)); updateDial(r.kelvin, r.key_dir); }; });
  document.getElementById('light-mood-sel').onchange = e => patchShotField(r.id, 'light_mood', e.target.value);
  document.getElementById('light-quality').onchange = e => patchShotField(r.id, 'light_quality', e.target.value);
  document.getElementById('light-apply-shot').onclick = async () => {
    await api(`/api/v1/shots/${r.id}`, 'PATCH', { kelvin: parseInt(sl.value, 10), key_dir: r.key_dir, light_mood: document.getElementById('light-mood-sel').value, light_quality: document.getElementById('light-quality').value });
    toast('Lighting saved to shot');
  };
  document.getElementById('light-apply-all').onclick = async () => {
    const p = { kelvin: parseInt(sl.value, 10), key_dir: r.key_dir, light_mood: document.getElementById('light-mood-sel').value, light_quality: document.getElementById('light-quality').value };
    for (const s of (S.canvasData.shots || [])) await api(`/api/v1/shots/${s.row.id}`, 'PATCH', p);
    toast('Lighting applied to all shots in scene');
    S.sbLoadedOnce = false;
  };
}

function renderInspTakes(body, sv) {
  if (!sv) { body.innerHTML = `<div class="muted">Select a shot card to see its takes.</div>`; return; }
  const r = sv.row;
  const takes = ((S.canvasData && S.canvasData.takes) || []).filter(t => t.shot_id === r.id);
  body.innerHTML = `
    ${shotSelectDropdownHtml()}
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px"><span class="muted" style="font-size:11.5px">${takes.length} take(s) for shot #${r.shot_number}</span><button class="btn ghost sm" id="insp-open-takes-grid">Open grid</button></div>
    <div class="takes-grid">${takes.map(t => {
      const sel = r.frame_take_id === t.id || r.video_take_id === t.id || r.sketch_take_id === t.id;
      const isV = t.kind === 'video' || (t.asset_path || '').endsWith('.mp4');
      return `<div class="take-card ${sel ? 'in-use' : ''}">
        <div style="cursor:pointer" data-tk-view="${esc(t.id)}" data-tk-url="${esc(mediaUrl(t.asset_path))}" data-tk-v="${isV ? 1 : 0}">
          ${t.thumb_path ? `<img src="${esc(mediaUrl(t.thumb_path))}" loading="lazy">` : `<div style="aspect-ratio:2.39/1;background:var(--bg-3);display:flex;align-items:center;justify-content:center;font-size:10px;color:var(--gold)">${esc(t.status)}</div>`}
          ${isV && t.status === 'succeeded' ? `<div style="margin-top:-38px;position:relative;text-align:center;margin-bottom:20px"><span class="badge gold">▶ MP4</span></div>` : ''}
        </div>
        <div class="take-card-foot">
          ${t.status === 'succeeded' ? `<button class="btn ghost sm" data-tk-use="${esc(t.id)}" data-tk-kind="${esc(t.kind)}" style="padding:2px 6px;font-size:10px;color:var(--teal)">Use</button>` : `<span class="badge gold">${esc(t.status)}</span>`}
          <span class="mono" style="font-size:9.5px">s${String(t.seed).slice(-4)}</span>
        </div>
      </div>`;
    }).join('')}</div>
    <div id="insp-tk-player" style="margin-top:10px"></div>
    <div style="display:flex;gap:6px;margin-top:12px;flex-wrap:wrap">
      <button class="btn sm primary" id="insp-add-take">+ New frame</button>
      <button class="btn sm" id="insp-add-video">+ Video take</button>
    </div>`;
  bindShotJump();
  document.getElementById('insp-open-takes-grid').onclick = () => openTakesModal(r.id);
  document.getElementById('insp-add-take').onclick = () => stageItemsModal([{ kind: 'frame', shot_id: r.id, scene_id: r.scene_id }], 'New frame take');
  document.getElementById('insp-add-video').onclick = () => stageItemsModal([{ kind: 'video', shot_id: r.id, scene_id: r.scene_id }], 'New video take');
  body.querySelectorAll('[data-tk-use]').forEach(b => {
    b.onclick = async () => {
      const kind = b.dataset.tkKind === 'video' ? 'video' : b.dataset.tkKind === 'sketch' ? 'sketch' : 'frame';
      await api(`/api/v1/shots/${r.id}/select-take`, 'POST', { kind, take_id: b.dataset.tkUse });
      toast('Take selected');
      await loadCanvasData(S.activeSceneId);
      renderInspTakes(body, (S.canvasData.shots || []).find(s => s.row.id === r.id));
      drawBoard();
    };
  });
  body.querySelectorAll('[data-tk-view]').forEach(b => {
    b.onclick = () => {
      document.getElementById('insp-tk-player').innerHTML = b.dataset.tkV === '1' && b.dataset.tkUrl ? `<video src="${esc(b.dataset.tkUrl)}" controls autoplay loop style="width:100%;border-radius:8px"></video>` : `<img src="${esc(b.dataset.tkUrl)}" style="width:100%;border-radius:8px">`;
    };
  });
}

function renderInspRefs(body, scene) {
  const refs = (S.canvasData.nodes || []).filter(n => ['character_card', 'location_card', 'prop_card', 'image_ref', 'audio_ref', 'lighting_plot', 'blocking', 'text_note'].includes(n.kind));
  body.innerHTML = `
    <div class="muted" style="font-size:11.5px;margin-bottom:10px">Reference cards wired to this scene. Wires colored violet feed character identity; teal feeds environment; gold feeds style.</div>
    ${refs.map(n => `<div class="card-grid" style="grid-template-columns:1fr;display:block;margin-bottom:6px"><div style="display:flex;justify-content:space-between;align-items:center;padding:8px 10px;border:1px solid var(--line);border-radius:8px;background:var(--bg-2)">
      <div style="min-width:0"><div style="font-size:12px;font-weight:500">${esc(n.title || n.kind)}</div><div class="muted" style="font-size:10px">${esc(n.kind)}</div></div>
      <button class="btn ghost sm" data-ref-focus="${esc(n.id)}">Focus</button>
    </div></div>`).join('')}
    <div class="muted" style="font-size:11px;margin-top:14px">Tip: Shift+click two cards and click the Wire tool to add an identity reference edge.</div>`;
  body.querySelectorAll('[data-ref-focus]').forEach(b => {
    b.onclick = () => { const n = S.canvasData.nodes.find(x => x.id === b.dataset.refFocus); if (n) { S.canvasSel = new Set([n.id]); centerOnNode(n); } };
  });
}

function renderInspContinuity(body, scene) {
  const shots = sceneShotsCache || [];
  const sizes = shots.map(s => s.size).join(' → ');
  body.innerHTML = `
    <div class="field-label"><span>180° axis & eyeline coverage</span></div>
    <div class="prompt-box" style="font-size:11.5px">Axis sides across ${shots.length} shots: <b>${shots.filter(s => s.axis_side !== 'center').length}</b> off-axis shots.<br>Sizes: ${esc(sizes.slice(0, 140))}</div>
    <label class="field-label"><span>Scene continuity notes (props, watch, costumes, weather)</span></label>
    <textarea class="txt" id="sc-cont-note" style="width:100%;min-height:120px">${esc(scene ? scene.cont_note || '' : '')}</textarea>
    <button class="btn primary sm" style="margin-top:10px" id="sc-cont-save">Save continuity note</button>
    <button class="btn ghost sm" style="margin-top:10px" id="sc-cont-report">Run full continuity report</button>`;
  document.getElementById('sc-cont-save').onclick = async () => {
    await api(`/api/v1/scenes/${S.activeSceneId}`, 'PATCH', { cont_note: document.getElementById('sc-cont-note').value });
    toast('Continuity note saved');
  };
  document.getElementById('sc-cont-report').onclick = () => window.__appActions.openContinuityModal();
}

function open2DPlanModal() {
  const cd = S.canvasData;
  if (!cd) return;
  openModal('2D Top-Down Blocking & Lighting Plan', `
    <div class="muted" style="font-size:12px;margin-bottom:10px">Top-down schematic of cameras, subject marks, 180° axis and key/fill lighting. Click Download PNG to export the schematic.</div>
    <canvas id="plan2d-cv" width="1100" height="560" style="width:100%;border-radius:10px;border:1px solid var(--line-strong);background:#0d1119"></canvas>
  `, `<button class="btn ghost" id="p2d-close">Close</button><button class="btn primary" id="p2d-dl">Download PNG</button>`, 'wide');
  const cv = document.getElementById('plan2d-cv');
  const ctx = cv.getContext('2d');
  ctx.fillStyle = '#0d1119'; ctx.fillRect(0, 0, 1100, 560);
  ctx.strokeStyle = 'rgba(255,255,255,0.06)';
  for (let x = 0; x < 1100; x += 25) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, 560); ctx.stroke(); }
  for (let y = 0; y < 560; y += 25) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(1100, y); ctx.stroke(); }
  // Room rectangle
  ctx.strokeStyle = 'rgba(92,196,182,0.55)'; ctx.lineWidth = 3; ctx.strokeRect(120, 90, 860, 360);
  ctx.fillStyle = '#5cc4b6'; ctx.font = '600 14px sans-serif'; ctx.fillText('STAGE FLOOR — NORTH WALL (LOCATION PLATE MASTER)', 132, 112);
  // Axis
  ctx.setLineDash([10, 8]); ctx.strokeStyle = '#e8ab4b'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(180, 280); ctx.lineTo(920, 280); ctx.stroke(); ctx.setLineDash([]);
  ctx.fillStyle = '#e8ab4b'; ctx.fillText('180° ACTION AXIS — CAMERAS STAY BELOW LINE (SOUTH)', 180, 270);
  // Characters from bundle
  const chars = (S.bundle.characters || []).slice(0, 5);
  chars.forEach((c, i) => {
    const cx = 410 + i * 80, cy = 255;
    ctx.beginPath(); ctx.arc(cx, cy, 20, 0, Math.PI * 2); ctx.fillStyle = c.color_hex || '#a38cf7'; ctx.fill();
    ctx.fillStyle = '#fff'; ctx.font = '700 13px sans-serif'; ctx.fillText(String.fromCharCode(65 + i), cx - 5, cy + 5);
    ctx.fillStyle = '#e8e5dc'; ctx.font = '12px sans-serif'; ctx.fillText(c.name, cx - 32, cy - 30);
  });
  // Cameras for first 8 shots
  (S.canvasData.shots || []).slice(0, 8).forEach((sv, i) => {
    const cx = 230 + i * 92, cy = 345 + (i % 2) * 32;
    ctx.beginPath(); ctx.moveTo(cx, cy - 12); ctx.lineTo(cx - 13, cy + 12); ctx.lineTo(cx + 13, cy + 12); ctx.closePath();
    ctx.fillStyle = '#e2b35e'; ctx.fill();
    ctx.fillStyle = '#f5dfaf'; ctx.font = '11px monospace'; ctx.fillText(`S#${sv.row.shot_number}`, cx - 12, cy + 28);
  });
  // Lights
  [[190, 160, '#ffbe66', 'KEY 2900K'], [910, 180, '#6ab6e8', 'FILL'], [550, 130, '#c8a4ff', 'BACK / RIM']].forEach(([lx, ly, col, lbl]) => {
    ctx.beginPath(); ctx.arc(lx, ly, 14, 0, Math.PI * 2); ctx.fillStyle = col; ctx.fill();
    ctx.fillStyle = col; ctx.font = '12px monospace'; ctx.fillText(lbl, lx - 36, ly + 34);
  });
  document.getElementById('p2d-close').onclick = closeModal;
  document.getElementById('p2d-dl').onclick = () => {
    const a = document.createElement('a');
    a.href = cv.toDataURL('image/png'); a.download = `blocking_plan_${S.activeSceneId}.png`; a.click();
  };
}

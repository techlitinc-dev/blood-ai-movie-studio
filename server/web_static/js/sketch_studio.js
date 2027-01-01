// Clean-room Sketch & Storyboard Studio inspired by Storyboarder's workflow (layers, onion skin,
// tracing reference, sequential panels, pen/pencil/marker/shape tools) in FLICKLONG's own light UI.
// No Wonder Unit Storyboarder source code is copied or bundled (its end-user code has no open-source license).

import { api, esc, icon, toast } from './api.js';
import { S } from './state.js';
import { placePayloadsOnScene } from './scene_reuse.js';
import { CV } from './cv_util.js';

const ASPECT_PRESETS = {
  '16:9': 16 / 9,
  '2.39:1': 2.39,
  '21:9': 21 / 9,
  '1.85:1': 1.85,
  '4:3': 4 / 3,
  '1:1': 1,
  '9:16': 9 / 16,
};

const TOOL_DEFS = [
  ['pen', 'Pen', 'pen'],
  ['pencil', 'Pencil', 'pen'],
  ['marker', 'Marker', 'draw'],
  ['eraser', 'Eraser', 'x'],
  ['arrow', 'Arrow', 'export'],
  ['line', 'Line', 'link'],
  ['rect', 'Rect', 'frame'],
  ['circle', 'Circle', 'compass'],
  ['text', 'Text', 'type'],
];

const SWATCH_COLORS = ['#181818', '#4b4a46', '#e0432f', '#1f6feb', '#1b8a4c', '#8b4de8', '#ffffff'];

let overlayEl = null;
let keyHandler = null;
let closeCallback = null;

export function isSketchStudioOpen() {
  return !!overlayEl && overlayEl.isConnected;
}

export async function closeSketchStudio() {
  if (keyHandler) {
    window.removeEventListener('keydown', keyHandler, true);
    keyHandler = null;
  }
  if (overlayEl) { overlayEl.remove(); overlayEl = null; }
  if (closeCallback) { const cb = closeCallback; closeCallback = null; try { cb(); } catch {} }
}

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Image could not load'));
    img.src = src;
  });
}

function blobToB64Clean(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => { const s = String(r.result || ''); resolve(s.slice(s.indexOf(',') + 1)); };
    r.onerror = () => reject(new Error('Blob read failed'));
    r.readAsDataURL(blob);
  });
}

function dimsForAspect(arStr, widthPx = 1280) {
  const ratio = ASPECT_PRESETS[arStr] || (16 / 9);
  const w = Math.round(widthPx / 2) * 2;
  const h = Math.max(2, Math.round((widthPx / ratio) / 2) * 2);
  return { w, h };
}

export async function openSketchStudio(opts = {}) {
  if (overlayEl) await closeSketchStudio();
  closeCallback = opts.onClose || null;

  const projectId = opts.projectId || S.projectId || '';
  let aspect = opts.aspectRatio || (S.bundle && S.bundle.project && S.bundle.project.aspect_ratio) || '16:9';
  if (!ASPECT_PRESETS[aspect]) aspect = '16:9';
  let dims = dimsForAspect(aspect, 1280);
  let W = dims.w, H = dims.h;

  let layers = [];
  let activeLayerIdx = 1;
  let tool = 'pen';
  let brushColor = '#181818';
  let brushSize = 5;
  let brushOpacity = 1;
  let onionSkin = true;
  let guidesOn = true;
  let refVisible = true;
  let refOpacity = 0.35;
  let includeRefInExport = true;
  let refImg = null;
  let refUrl = opts.referenceUrl || '';
  let onionCanvas = null;
  const undoStack = [];
  const redoStack = [];
  const panels = [];
  let activePanelIdx = -1;
  let panelTitle = opts.referenceTitle ? `Sketch · ${opts.referenceTitle}` : 'Sketch 1';
  let lastPointerWorld = null;
  let drawing = false;
  let drawStart = null;
  let strokeSnapshot = null;
  let lastPt = null;

  function makeDefaultLayers() {
    return [
      { name: 'Pencil', visible: true, opacity: 1, canvas: makeCanvas(W, H) },
      { name: 'Ink', visible: true, opacity: 1, canvas: makeCanvas(W, H) },
      { name: 'Notes', visible: true, opacity: 1, canvas: makeCanvas(W, H) },
    ];
  }
  layers = makeDefaultLayers();

  overlayEl = document.createElement('div');
  overlayEl.id = 'flk-sketch-overlay';
  overlayEl.setAttribute('data-pod-ui', '1');
  overlayEl.style.cssText = 'position:fixed;inset:0;z-index:1300;background:#f7f6f3;display:flex;flex-direction:column;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color:#1d1d1f';
  overlayEl.innerHTML = `
    <div style="height:50px;min-height:50px;display:flex;align-items:center;gap:10px;padding:0 14px;background:#fff;border-bottom:1px solid #e4e2dd;flex-wrap:nowrap;overflow-x:auto">
      <span style="font-size:14px;font-weight:700;white-space:nowrap">✎ Sketch Studio</span>
      <span style="font-size:11.5px;color:#7a7870;white-space:nowrap">Draw or annotate to direct AI — Storyboarder-inspired</span>
      <input id="sk-title" value="${esc(panelTitle)}" title="Panel title" style="width:170px;border:1px solid #e4e2dd;border-radius:6px;padding:5px 8px;font-size:12px">
      <select id="sk-aspect" title="Storyboard frame aspect ratio" style="height:30px;border:1px solid #d8d5ce;border-radius:6px;background:#fff;font-size:12px;padding:0 6px">
        ${Object.keys(ASPECT_PRESETS).map(k => `<option value="${k}" ${aspect === k ? 'selected' : ''}>${k}</option>`).join('')}
      </select>
      <div style="display:flex;align-items:center;gap:4px">
        <button type="button" class="btn sm" id="sk-undo" title="Undo (Ctrl+Z)">↶ Undo</button>
        <button type="button" class="btn sm" id="sk-redo" title="Redo (Ctrl+Shift+Z)">↷ Redo</button>
      </div>
      <label style="font-size:11.5px;display:flex;align-items:center;gap:4px;cursor:pointer;white-space:nowrap"><input type="checkbox" id="sk-onion" checked> Onion skin</label>
      <label style="font-size:11.5px;display:flex;align-items:center;gap:4px;cursor:pointer;white-space:nowrap"><input type="checkbox" id="sk-guides" checked> Guides</label>
      <div style="flex:1"></div>
      <select id="sk-export-mode" title="Export format" style="height:30px;border:1px solid #d8d5ce;border-radius:6px;background:#fff;font-size:11.5px;padding:0 6px">
        <option value="composite" selected>Reference + sketch (composite)</option>
        <option value="clean">Sketch only (clean white paper)</option>
      </select>
      <button type="button" class="btn sm" id="sk-save-board">Save to board</button>
      <button type="button" class="btn sm primary" id="sk-use-ai" title="Attach this sketch to the AI Image generator as composition reference">Use sketch in AI</button>
      <button type="button" class="btn sm" id="sk-close">Close</button>
    </div>
    <div style="flex:1;min-height:0;display:flex;overflow:hidden">
      <div style="width:86px;min-width:86px;background:#fff;border-right:1px solid #e4e2dd;display:flex;flex-direction:column;padding:8px 6px;gap:4px;overflow-y:auto">
        ${TOOL_DEFS.map(([k, label, ic]) => `<button type="button" class="sk-tool-btn" data-sk-tool="${k}" style="border:1px solid ${k === tool ? '#5b3df0' : '#eceae5'};background:${k === tool ? '#f1edff' : '#fff'};border-radius:8px;padding:7px 2px;cursor:pointer;display:flex;flex-direction:column;align-items:center;gap:3px;color:#2e2d29">
          ${icon(ic, 15)}<span style="font-size:10px;font-weight:600">${label}</span>
        </button>`).join('')}
      </div>
      <div style="flex:1;min-width:0;display:flex;flex-direction:column;background:#efece6;overflow:hidden">
        <div style="display:flex;align-items:center;gap:12px;padding:7px 14px;background:#faf9f7;border-bottom:1px solid #e4e2dd;flex-wrap:wrap;font-size:11.5px">
          <span style="font-weight:600">Size</span><input type="range" id="sk-size" min="1" max="48" value="${brushSize}" style="width:100px">
          <span id="sk-size-lbl" style="min-width:22px;font-weight:600">${brushSize}px</span>
          <span style="font-weight:600;margin-left:6px">Opacity</span><input type="range" id="sk-opacity" min="10" max="100" value="${brushOpacity * 100}" style="width:80px">
          <div style="display:flex;gap:5px;align-items:center;margin-left:6px" id="sk-swatches">
            ${SWATCH_COLORS.map(c => `<button type="button" data-sk-col="${c}" title="${c}" style="width:20px;height:20px;border-radius:50%;border:2px solid ${c === brushColor ? '#1d1d1f' : '#d5d1c8'};background:${c};cursor:pointer;padding:0"></button>`).join('')}
            <input type="color" id="sk-custom-col" value="#181818" title="Custom color" style="width:26px;height:24px;border:none;padding:0;background:none;cursor:pointer">
          </div>
          <span style="font-size:11px;color:#7a7870;margin-left:8px">Shortcuts: B pen · M marker · E eraser · A arrow · L line · R rect · C circle · T text</span>
        </div>
        <div id="sk-stage-wrap" style="flex:1;min-height:0;position:relative;display:flex;align-items:center;justify-content:center;padding:22px;overflow:auto">
          <div id="sk-frame" style="position:relative;background:#fff;box-shadow:0 8px 28px rgba(0,0,0,.12);border:1px solid #d8d5ce;border-radius:3px;overflow:hidden;line-height:0">
            <canvas id="sk-view" width="${W}" height="${H}" style="display:block;width:100%;height:100%;touch-action:none;cursor:crosshair"></canvas>
          </div>
        </div>
        <div id="sk-filmstrip-wrap" style="background:#fff;border-top:1px solid #e4e2dd;padding:8px 12px;display:flex;align-items:center;gap:10px">
          <div style="display:flex;flex-direction:column;gap:3px;min-width:110px">
            <span style="font-size:11px;font-weight:700">Storyboard sequence</span>
            <div style="display:flex;gap:4px">
              <button type="button" class="btn sm" id="sk-new-panel" style="font-size:10.5px;padding:2px 7px">+ Panel</button>
              <button type="button" class="btn sm" id="sk-save-all" style="font-size:10.5px;padding:2px 7px" title="Save all sequence panels onto board">Save all</button>
            </div>
          </div>
          <div id="sk-filmstrip" style="flex:1;display:flex;gap:8px;overflow-x:auto;align-items:center;min-height:76px;padding:2px 0"></div>
        </div>
      </div>
      <div style="width:226px;min-width:226px;background:#fff;border-left:1px solid #e4e2dd;padding:12px;display:flex;flex-direction:column;gap:12px;overflow-y:auto;font-size:11.5px">
        <div>
          <div style="font-weight:700;margin-bottom:7px;font-size:12px">Layers</div>
          <div id="sk-layers-list" style="display:flex;flex-direction:column;gap:5px"></div>
          <div style="display:flex;gap:6px;margin-top:7px">
            <button type="button" class="btn sm" id="sk-add-layer" style="font-size:10.5px">+ Layer</button>
            <button type="button" class="btn sm" id="sk-dup-layer" style="font-size:10.5px">Duplicate</button>
          </div>
          <div style="margin-top:8px;display:flex;align-items:center;justify-content:space-between;gap:6px">
            <span style="color:#6b6a65">Layer opacity</span><span id="sk-layer-op-lbl">100%</span>
          </div>
          <input type="range" id="sk-layer-op" min="5" max="100" value="100" style="width:100%">
        </div>
        <div style="border-top:1px solid #eceae5;padding-top:10px">
          <div style="font-weight:700;margin-bottom:6px;font-size:12px">Tracing reference</div>
          <div style="color:#6b6a65;font-size:11px;margin-bottom:8px;line-height:1.4">By default your sketch saves together with the full reference image underneath (Reference + sketch). Choose "Sketch only" in the top-right export menu for white-paper strokes only.</div>
          <button type="button" class="btn sm" id="sk-load-ref" style="width:100%;margin-bottom:8px">Load reference image…</button>
          <input type="file" id="sk-ref-file" accept="image/*" style="display:none">
          <div style="display:flex;justify-content:space-between;color:#6b6a65;font-size:11px"><span>Reference opacity</span><span id="sk-ref-op-lbl">${Math.round(refOpacity * 100)}%</span></div>
          <input type="range" id="sk-ref-op" min="5" max="100" value="${Math.round(refOpacity * 100)}" style="width:100%">
          <div style="display:flex;gap:8px;margin-top:6px;align-items:center">
            <label style="display:flex;align-items:center;gap:4px;font-size:11px"><input type="checkbox" id="sk-ref-vis" checked> Show</label>
            <button type="button" class="btn sm" id="sk-clear-ref" style="font-size:10px;padding:2px 7px;margin-left:auto">Clear ref</button>
          </div>
        </div>
        <div style="border-top:1px solid #eceae5;padding-top:10px;display:flex;flex-direction:column;gap:6px">
          <button type="button" class="btn sm" id="sk-to-scene" title="Place this sketch as an image card directly on a scene canvas">Send sketch to scene…</button>
          <button type="button" class="btn sm" id="sk-download" title="Download current sketch PNG">Download PNG</button>
        </div>
      </div>
    </div>`;
  document.body.appendChild(overlayEl);

  const viewCanvas = overlayEl.querySelector('#sk-view');
  const ctx = viewCanvas.getContext('2d');
  const frameEl = overlayEl.querySelector('#sk-frame');
  const stageWrap = overlayEl.querySelector('#sk-stage-wrap');

  function fitFrame() {
    const r = stageWrap.getBoundingClientRect();
    const maxW = Math.max(200, r.width - 44), maxH = Math.max(150, r.height - 44);
    const ratio = W / H;
    let fw = maxW, fh = Math.round(fw / ratio);
    if (fh > maxH) { fh = maxH; fw = Math.round(fh * ratio); }
    frameEl.style.width = `${fw}px`;
    frameEl.style.height = `${fh}px`;
  }

  function drawGuides(c) {
    const x90 = W * 0.05, y90 = H * 0.05, w90 = W * 0.9, h90 = H * 0.9;
    const x80 = W * 0.1, y80 = H * 0.1, w80 = W * 0.8, h80 = H * 0.8;
    c.save();
    c.setLineDash([8, 6]);
    c.strokeStyle = 'rgba(120,120,120,0.35)'; c.lineWidth = 1.2;
    c.strokeRect(x90, y90, w90, h90);
    c.strokeStyle = 'rgba(224,90,68,0.35)';
    c.strokeRect(x80, y80, w80, h80);
    c.restore();
  }

  function renderDisplay() {
    ctx.save();
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, W, H);
    if (refImg && refVisible && refUrl) {
      ctx.globalAlpha = refOpacity;
      drawImageFitCoverContain(ctx, refImg, W, H, false);
      ctx.globalAlpha = 1;
    }
    if (onionSkin && onionCanvas) {
      ctx.globalAlpha = 0.18;
      ctx.drawImage(onionCanvas, 0, 0, W, H);
      ctx.globalAlpha = 1;
    }
    for (const l of layers) {
      if (!l.visible) continue;
      ctx.globalAlpha = l.opacity;
      ctx.drawImage(l.canvas, 0, 0, W, H);
    }
    ctx.globalAlpha = 1;
    if (guidesOn) drawGuides(ctx);
    ctx.restore();
  }

  function drawImageFitCoverContain(c, img, w, h, cover = false) {
    const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
    if (!iw || !ih) return;
    const scale = cover ? Math.max(w / iw, h / ih) : Math.min(w / iw, h / ih);
    const dw = iw * scale, dh = ih * scale;
    c.drawImage(img, (w - dw) / 2, (h - dh) / 2, dw, dh);
  }

  function composeExportCanvas(mode) {
    const c = makeCanvas(W, H);
    const g = c.getContext('2d');
    g.globalAlpha = 1;
    g.globalCompositeOperation = 'source-over';
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, W, H);
    const wantRef = mode !== 'clean' && mode !== 'composite' ? includeRefInExport : mode === 'composite';
    if (wantRef && refImg) {
      g.globalAlpha = 1;
      drawImageFitCoverContain(g, refImg, W, H, false);
    }
    for (const l of layers) {
      if (!l.visible) continue;
      g.globalAlpha = l.opacity;
      g.drawImage(l.canvas, 0, 0, W, H);
    }
    g.globalAlpha = 1;
    return c;
  }

  function copyLayerCanvas(src) {
    const c = makeCanvas(src.width, src.height);
    c.getContext('2d').drawImage(src, 0, 0);
    return c;
  }

  function pushUndoSnapshot() {
    undoStack.push({ idx: activeLayerIdx, canvas: copyLayerCanvas(layers[activeLayerIdx].canvas) });
    if (undoStack.length > 25) undoStack.shift();
    redoStack.length = 0;
    syncUndoButtons();
  }

  function restoreSnapshot(snap) {
    if (!layers[snap.idx]) return;
    const c = layers[snap.idx].canvas;
    const g = c.getContext('2d');
    g.clearRect(0, 0, c.width, c.height);
    g.drawImage(snap.canvas, 0, 0);
    renderDisplay();
    renderLayersPanel();
  }

  function doUndo() {
    const s = undoStack.pop();
    if (!s) return;
    redoStack.push({ idx: s.idx, canvas: copyLayerCanvas(layers[s.idx].canvas) });
    activeLayerIdx = s.idx;
    restoreSnapshot(s);
    renderLayersPanel();
    syncUndoButtons();
  }

  function doRedo() {
    const s = redoStack.pop();
    if (!s) return;
    undoStack.push({ idx: s.idx, canvas: copyLayerCanvas(layers[s.idx].canvas) });
    activeLayerIdx = s.idx;
    restoreSnapshot(s);
    renderLayersPanel();
    syncUndoButtons();
  }

  function syncUndoButtons() {
    overlayEl.querySelector('#sk-undo').disabled = !undoStack.length;
    overlayEl.querySelector('#sk-redo').disabled = !redoStack.length;
  }

  function renderLayersPanel() {
    const host = overlayEl.querySelector('#sk-layers-list');
    const order = layers.map((l, i) => ({ l, i })).reverse();
    host.innerHTML = order.map(({ l, i }) => `<div data-sk-layer="${i}" style="display:flex;align-items:center;gap:7px;padding:6px 7px;border-radius:7px;border:1px solid ${i === activeLayerIdx ? '#5b3df0' : '#eceae5'};background:${i === activeLayerIdx ? '#f3efff' : '#fff'};cursor:pointer">
      <canvas width="44" height="28" data-sk-thumb="${i}" style="width:44px;height:28px;border:1px solid #e4e2dd;border-radius:3px;background:#fff;flex-shrink:0"></canvas>
      <span style="flex:1;font-weight:${i === activeLayerIdx ? 700 : 500};font-size:11.5px">${esc(l.name)}</span>
      <button type="button" data-sk-eye="${i}" title="Show/hide layer" style="border:none;background:none;cursor:pointer;font-size:11px;color:${l.visible ? '#2e2d29' : '#b0ada5'}">${l.visible ? '●' : '○'}</button>
      ${layers.length > 1 ? `<button type="button" data-sk-lrm="${i}" title="Delete layer" style="border:none;background:none;cursor:pointer;font-size:11px;color:#a8a59c">×</button>` : ''}
    </div>`).join('');
    host.querySelectorAll('[data-sk-layer]').forEach(row => {
      row.onclick = e => {
        if (e.target.closest('[data-sk-eye]') || e.target.closest('[data-sk-lrm]')) return;
        activeLayerIdx = Number(row.dataset.skLayer);
        const l = layers[activeLayerIdx];
        overlayEl.querySelector('#sk-layer-op').value = Math.round(l.opacity * 100);
        overlayEl.querySelector('#sk-layer-op-lbl').textContent = `${Math.round(l.opacity * 100)}%`;
        renderLayersPanel();
      };
    });
    host.querySelectorAll('[data-sk-eye]').forEach(b => {
      b.onclick = e => { e.stopPropagation(); const l = layers[Number(b.dataset.skEye)]; l.visible = !l.visible; renderDisplay(); renderLayersPanel(); };
    });
    host.querySelectorAll('[data-sk-lrm]').forEach(b => {
      b.onclick = e => {
        e.stopPropagation();
        const idx = Number(b.dataset.skLrm);
        if (layers.length <= 1) return;
        layers.splice(idx, 1);
        activeLayerIdx = Math.min(activeLayerIdx, layers.length - 1);
        renderDisplay(); renderLayersPanel();
      };
    });
    order.forEach(({ l, i }) => {
      const tc = host.querySelector(`[data-sk-thumb="${i}"]`);
      if (tc) tc.getContext('2d').drawImage(l.canvas, 0, 0, tc.width, tc.height);
    });
  }

  async function serializePanel() {
    const thumbC = makeCanvas(240, Math.round(240 * H / W));
    thumbC.getContext('2d').drawImage(composeExportCanvas(includeRefInExport ? 'composite' : 'clean'), 0, 0, thumbC.width, thumbC.height);
    return {
      title: overlayEl.querySelector('#sk-title').value || panelTitle,
      aspect, W, H, thumb: thumbC.toDataURL('image/jpeg', 0.82),
      layers: layers.map(l => ({ name: l.name, visible: l.visible, opacity: l.opacity, data: l.canvas.toDataURL('image/png') })),
      refUrl, refOpacity, refVisible, activeLayerIdx,
    };
  }

  async function deserializePanel(p) {
    aspect = p.aspect || aspect;
    W = p.W; H = p.H;
    dims = { w: W, h: H };
    viewCanvas.width = W; viewCanvas.height = H;
    overlayEl.querySelector('#sk-aspect').value = ASPECT_PRESETS[aspect] ? aspect : '16:9';
    layers = await Promise.all(p.layers.map(async l => {
      const c = makeCanvas(W, H);
      const g = c.getContext('2d');
      const img = await loadImage(l.data);
      g.drawImage(img, 0, 0);
      return { name: l.name, visible: l.visible, opacity: l.opacity, canvas: c };
    }));
    activeLayerIdx = Math.min(p.activeLayerIdx ?? 1, layers.length - 1);
    refOpacity = p.refOpacity ?? refOpacity;
    refVisible = p.refVisible !== false;
    panelTitle = p.title || panelTitle;
    overlayEl.querySelector('#sk-title').value = panelTitle;
    overlayEl.querySelector('#sk-ref-op').value = Math.round(refOpacity * 100);
    overlayEl.querySelector('#sk-ref-op-lbl').textContent = `${Math.round(refOpacity * 100)}%`;
    overlayEl.querySelector('#sk-ref-vis').checked = refVisible;
    if (p.refUrl) { try { refImg = await loadImage(p.refUrl); refUrl = p.refUrl; } catch {} } else { refImg = null; refUrl = ''; }
    onionCanvas = makeCanvas(W, H);
    // previous layer composite for onion skin
    const g = onionCanvas.getContext('2d');
    for (const l of layers) if (l.visible) { g.globalAlpha = l.opacity; g.drawImage(l.canvas, 0, 0, W, H); }
    g.globalAlpha = 1;
    undoStack.length = 0; redoStack.length = 0;
    syncUndoButtons();
    fitFrame();
    renderDisplay();
    renderLayersPanel();
  }

  async function stashCurrentPanel() {
    const snap = await serializePanel();
    if (activePanelIdx >= 0 && activePanelIdx < panels.length) panels[activePanelIdx] = snap;
    else { panels.push(snap); activePanelIdx = panels.length - 1; }
    return snap;
  }

  function renderFilmstrip() {
    const host = overlayEl.querySelector('#sk-filmstrip');
    const curThumb = document.createElement('canvas');
    const stripItems = panels.map((p, idx) => ({ p, idx, active: idx === activePanelIdx && false }));
    host.innerHTML = panels.map((p, idx) => `<div data-sk-panel="${idx}" style="position:relative;flex-shrink:0;width:112px;border:2px solid ${idx === activePanelIdx ? '#5b3df0' : '#e4e2dd'};border-radius:7px;padding:3px;cursor:pointer;background:#fff">
      <img src="${esc(p.thumb)}" style="width:100%;height:60px;object-fit:contain;background:#fff;display:block;border-radius:4px" alt="">
      <div style="font-size:9.5px;font-weight:600;padding:2px 3px;color:#3a3935;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${idx + 1}. ${esc(p.title.slice(0, 14))}</div>
      <button type="button" data-sk-pdel="${idx}" title="Delete panel" style="position:absolute;top:2px;right:3px;border:none;background:rgba(255,255,255,.9);border-radius:4px;font-size:10px;line-height:1;padding:2px 4px;cursor:pointer;color:#666">×</button>
    </div>`).join('');
    host.querySelectorAll('[data-sk-panel]').forEach(card => {
      card.onclick = async e => {
        if (e.target.closest('[data-sk-pdel]')) return;
        const idx = Number(card.dataset.skPanel);
        if (idx === activePanelIdx) return;
        await stashCurrentPanel();
        activePanelIdx = idx;
        await deserializePanel(panels[idx]);
        renderFilmstrip();
      };
    });
    host.querySelectorAll('[data-sk-pdel]').forEach(b => {
      b.onclick = async e => {
        e.stopPropagation();
        const idx = Number(b.dataset.skPdel);
        panels.splice(idx, 1);
        if (!panels.length) { panels.push(await serializePanel()); activePanelIdx = 0; }
        else if (activePanelIdx >= panels.length || idx === activePanelIdx) { activePanelIdx = Math.min(idx, panels.length - 1); await deserializePanel(panels[activePanelIdx]); }
        renderFilmstrip();
      };
    });
  }

  async function initInitialPanel() {
    activePanelIdx = 0;
    if (refUrl) {
      try {
        refImg = await loadImage(refUrl);
        overlayEl.querySelector('#sk-ref-op').value = Math.round(refOpacity * 100);
        if (!opts.aspectRatio) {
          const iw = refImg.naturalWidth || refImg.width || 0;
          const ih = refImg.naturalHeight || refImg.height || 0;
          if (iw > 0 && ih > 0) {
            const target = Math.log(iw / ih);
            let bestK = aspect, bestD = Infinity;
            for (const [k, v] of Object.entries(ASPECT_PRESETS)) {
              const d = Math.abs(Math.log(v) - target);
              if (d < bestD) { bestD = d; bestK = k; }
            }
            aspect = bestK;
            dims = dimsForAspect(aspect, 1280);
            W = dims.w; H = dims.h;
            viewCanvas.width = W; viewCanvas.height = H;
            overlayEl.querySelector('#sk-aspect').value = aspect;
          }
        }
      } catch {}
    }
    layers = makeDefaultLayers();
    activeLayerIdx = 1;
    undoStack.length = 0; redoStack.length = 0;
    const snap = await serializePanel();
    panels.push(snap);
    fitFrame();
    renderDisplay();
    renderLayersPanel();
    renderFilmstrip();
    syncUndoButtons();
  }

  // ---------------- Tool & brush drawing ----------------

  function setTool(t) {
    tool = t;
    overlayEl.querySelectorAll('[data-sk-tool]').forEach(b => {
      const on = b.dataset.skTool === t;
      b.style.borderColor = on ? '#5b3df0' : '#eceae5';
      b.style.background = on ? '#f1edff' : '#fff';
    });
  }

  function canvasPoint(e) {
    const r = viewCanvas.getBoundingClientRect();
    return { x: (e.clientX - r.left) * (W / r.width), y: (e.clientY - r.top) * (H / r.height) };
  }

  function drawArrowHead(g, fromX, fromY, toX, toY, size) {
    const ang = Math.atan2(toY - fromY, toX - fromX);
    const head = Math.max(12, size * 2.4);
    g.beginPath();
    g.moveTo(toX, toY);
    g.lineTo(toX - head * Math.cos(ang - Math.PI / 6), toY - head * Math.sin(ang - Math.PI / 6));
    g.lineTo(toX - head * Math.cos(ang + Math.PI / 6), toY - head * Math.sin(ang + Math.PI / 6));
    g.closePath();
    g.fill();
  }

  function configureBrush(g) {
    g.globalCompositeOperation = tool === 'eraser' ? 'destination-out' : 'source-over';
    g.lineCap = 'round';
    g.lineJoin = 'round';
    g.strokeStyle = brushColor;
    g.fillStyle = brushColor;
    g.lineWidth = tool === 'eraser' ? brushSize * 3 : tool === 'marker' ? brushSize * 2.4 : tool === 'pencil' ? Math.max(1.5, brushSize * 0.75) : brushSize;
    g.globalAlpha = tool === 'eraser' ? 1 : tool === 'marker' ? Math.min(0.38, brushOpacity) : tool === 'pencil' ? Math.min(0.85, brushOpacity) : brushOpacity;
  }

  function drawShapePreview(from, to) {
    const l = layers[activeLayerIdx];
    const g = l.canvas.getContext('2d');
    // restore snapshot before re-drawing shape preview
    if (strokeSnapshot) {
      g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.globalCompositeOperation = 'copy'; g.globalAlpha = 1; g.drawImage(strokeSnapshot, 0, 0); g.restore();
    }
    configureBrush(g);
    g.beginPath();
    if (tool === 'line' || tool === 'arrow') {
      g.moveTo(from.x, from.y); g.lineTo(to.x, to.y); g.stroke();
      if (tool === 'arrow') drawArrowHead(g, from.x, from.y, to.x, to.y, g.lineWidth);
    } else if (tool === 'rect') {
      g.strokeRect(Math.min(from.x, to.x), Math.min(from.y, to.y), Math.abs(to.x - from.x), Math.abs(to.y - from.y));
    } else if (tool === 'circle') {
      g.ellipse((from.x + to.x) / 2, (from.y + to.y) / 2, Math.max(1, Math.abs(to.x - from.x) / 2), Math.max(1, Math.abs(to.y - from.y) / 2), 0, 0, Math.PI * 2);
      g.stroke();
    }
    g.globalAlpha = 1;
    renderDisplay();
  }

  viewCanvas.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    viewCanvas.setPointerCapture(e.pointerId);
    const p = canvasPoint(e);
    lastPt = p;
    if (tool === 'text') { openInlineTextEditor(e.clientX, e.clientY, p); return; }
    pushUndoSnapshot();
    strokeSnapshot = copyLayerCanvas(layers[activeLayerIdx].canvas);
    drawStart = p;
    drawing = true;
    const l = layers[activeLayerIdx];
    l.visible = true;
    configureBrush(l.canvas.getContext('2d'));
    const g = l.canvas.getContext('2d');
    g.beginPath();
    g.arc(p.x, p.y, Math.max(0.8, g.lineWidth * 0.35), 0, Math.PI * 2);
    if (tool === 'pen' || tool === 'pencil' || tool === 'marker' || tool === 'eraser') { g.fill(); }
  });

  viewCanvas.addEventListener('pointermove', e => {
    lastPointerWorld = canvasPoint(e);
    if (!drawing) return;
    const events = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
    if (tool === 'pen' || tool === 'pencil' || tool === 'marker' || tool === 'eraser') {
      const g = layers[activeLayerIdx].canvas.getContext('2d');
      configureBrush(g);
      for (const ev of events) {
        const np = canvasPoint(ev);
        g.beginPath();
        g.moveTo(lastPt.x, lastPt.y);
        g.lineTo(np.x, np.y);
        g.stroke();
        lastPt = np;
      }
      renderDisplay();
    } else {
      drawShapePreview(drawStart, canvasPoint(e));
    }
  });

  const endStroke = () => {
    if (!drawing) return;
    drawing = false;
    strokeSnapshot = null;
    renderLayersPanel();
    renderDisplay();
  };
  viewCanvas.addEventListener('pointerup', endStroke);
  viewCanvas.addEventListener('pointercancel', endStroke);

  function openInlineTextEditor(clientX, clientY, canvasPt) {
    const old = document.getElementById('sk-text-inline');
    if (old) old.remove();
    const inp = document.createElement('input');
    inp.id = 'sk-text-inline';
    inp.type = 'text';
    inp.placeholder = 'Type label & press Enter…';
    inp.style.cssText = `position:fixed;left:${clientX - 30}px;top:${clientY - 16}px;z-index:1400;border:1px solid #5b3df0;border-radius:6px;padding:6px 9px;font-size:13px;font-weight:600;background:#fff;box-shadow:0 6px 20px rgba(0,0,0,.15);min-width:190px`;
    document.body.appendChild(inp);
    setTimeout(() => inp.focus(), 20);
    const commit = () => {
      const v = inp.value.trim();
      inp.remove();
      if (v) {
        pushUndoSnapshot();
        const g = layers[activeLayerIdx].canvas.getContext('2d');
        g.globalCompositeOperation = 'source-over';
        g.globalAlpha = 1;
        g.fillStyle = brushColor;
        g.font = `700 ${Math.max(16, brushSize * 3.2)}px -apple-system, "Segoe UI", sans-serif`;
        g.textBaseline = 'top';
        g.fillText(v, canvasPt.x, canvasPt.y);
        renderDisplay();
        renderLayersPanel();
      }
    };
    inp.onkeydown = ev => {
      if (ev.key === 'Enter') { ev.preventDefault(); commit(); }
      else if (ev.key === 'Escape') { ev.preventDefault(); inp.remove(); }
      ev.stopPropagation();
    };
    inp.onblur = () => { setTimeout(() => { if (document.body.contains(inp)) inp.remove(); }, 120); };
  }

  async function loadReferenceFromUrl(url, opacityVal) {
    if (!url) return;
    try {
      refImg = await loadImage(url);
      refUrl = url;
      refVisible = true;
      includeRefInExport = true;
      if (opacityVal !== undefined) refOpacity = opacityVal;
      overlayEl.querySelector('#sk-ref-vis').checked = true;
      overlayEl.querySelector('#sk-export-mode').value = 'composite';
      overlayEl.querySelector('#sk-ref-op').value = Math.round(refOpacity * 100);
      overlayEl.querySelector('#sk-ref-op-lbl').textContent = `${Math.round(refOpacity * 100)}%`;
      renderDisplay();
    } catch (e) { toast('Could not load reference image for sketching', true); }
  }

  async function uploadCurrentSketchBlob() {
    const mode = overlayEl.querySelector('#sk-export-mode').value || 'clean';
    const c = composeExportCanvas(mode);
    const blob = await new Promise(res => c.toBlob(res, 'image/png'));
    const b64 = await blobToB64Clean(blob);
    const safeName = (overlayEl.querySelector('#sk-title').value || 'sketch').replace(/[^a-z0-9_\-]+/gi, '_').slice(0, 40) || 'sketch';
    const asset = await api('/api/v1/assets/upload', 'POST', {
      project_id: projectId, filename: `${safeName}_${Date.now().toString(36)}.png`, data_b64: b64, kind: 'image', folder_id: '',
    });
    return { asset, blob };
  }

  async function saveToBoard(indexOffset = 0, totalCount = 1) {
    const res = await uploadCurrentSketchBlob();
    const pm = { title: overlayEl.querySelector('#sk-title').value || panelTitle, tags: ['sketch'], offsetX: indexOffset * 440, offsetY: 0 };
    if (typeof opts.onSaveToBoard === 'function') {
      await opts.onSaveToBoard(res.asset, pm);
    } else {
      const tid = opts.sceneId || S.activeSceneId || '';
      if (S.designBoardCtx) {
        const cid = S.designBoardCtx.canvasId;
        await api(`/api/v1/canvases/${encodeURIComponent(cid)}/batch`, 'POST', { base_rev: -1, ops: [{ op: 'add', id: 'nd_sk_' + Math.random().toString(36).slice(2, 10), kind: 'image_ref', ref_id: res.asset.asset_path, title: pm.title, body: res.asset.asset_path, x: 120 + indexOffset * 440, y: 560, w: 420, h: 285 }] });
        if (CV.hooks.loadCanvasData) await CV.hooks.loadCanvasData({ quiet: true }).catch(() => {});
        if (CV.hooks.syncAll) CV.hooks.syncAll();
      } else if (tid) await placePayloadsOnScene(tid, [{ kind: 'image_ref', ref_id: res.asset.asset_path, title: pm.title, body: res.asset.asset_path, w: 420, h: 285 }]);
    }
    return res.asset;
  }

  // ---------------- Wire controls ----------------

  overlayEl.querySelectorAll('[data-sk-tool]').forEach(b => { b.onclick = () => setTool(b.dataset.skTool); });
  overlayEl.querySelectorAll('[data-sk-col]').forEach(b => {
    b.onclick = () => {
      brushColor = b.dataset.skCol;
      overlayEl.querySelector('#sk-custom-col').value = brushColor === '#ffffff' ? '#000000' : brushColor;
      overlayEl.querySelectorAll('[data-sk-col]').forEach(x => { x.style.borderColor = x.dataset.skCol === brushColor ? '#1d1d1f' : '#d5d1c8'; });
    };
  });
  overlayEl.querySelector('#sk-custom-col').oninput = e => { brushColor = e.target.value; };
  overlayEl.querySelector('#sk-size').oninput = e => { brushSize = Number(e.target.value) || 5; overlayEl.querySelector('#sk-size-lbl').textContent = `${brushSize}px`; };
  overlayEl.querySelector('#sk-opacity').oninput = e => { brushOpacity = Number(e.target.value) / 100; };
  overlayEl.querySelector('#sk-undo').onclick = doUndo;
  overlayEl.querySelector('#sk-redo').onclick = doRedo;
  overlayEl.querySelector('#sk-onion').onchange = e => { onionSkin = e.target.checked; renderDisplay(); };
  overlayEl.querySelector('#sk-guides').onchange = e => { guidesOn = e.target.checked; renderDisplay(); };
  overlayEl.querySelector('#sk-export-mode').onchange = e => {
    includeRefInExport = e.target.value !== 'clean';
    renderFilmstrip();
  };
  overlayEl.querySelector('#sk-title').oninput = e => { panelTitle = e.target.value || 'Sketch'; };

  overlayEl.querySelector('#sk-aspect').onchange = async e => {
    const nextAspect = e.target.value;
    if (!ASPECT_PRESETS[nextAspect] || nextAspect === aspect) return;
    // keep drawing on white stretched proportionally for simplicity
    await stashCurrentPanel();
    aspect = nextAspect;
    dims = dimsForAspect(aspect, 1280);
    const oldLayers = layers;
    W = dims.w; H = dims.h;
    viewCanvas.width = W; viewCanvas.height = H;
    layers = makeDefaultLayers();
    oldLayers.forEach((l, i) => {
      if (layers[i]) {
        layers[i].canvas.getContext('2d').drawImage(l.canvas, 0, 0, W, H);
        layers[i].opacity = l.opacity; layers[i].visible = l.visible; layers[i].name = l.name;
      }
    });
    activeLayerIdx = Math.min(activeLayerIdx, layers.length - 1);
    undoStack.length = 0; redoStack.length = 0;
    fitFrame(); renderDisplay(); renderLayersPanel(); syncUndoButtons();
  };

  overlayEl.querySelector('#sk-layer-op').oninput = e => {
    const v = Number(e.target.value) / 100;
    if (layers[activeLayerIdx]) layers[activeLayerIdx].opacity = v;
    overlayEl.querySelector('#sk-layer-op-lbl').textContent = `${Math.round(v * 100)}%`;
    renderDisplay();
  };

  overlayEl.querySelector('#sk-add-layer').onclick = () => {
    if (layers.length >= 8) { toast('Maximum 8 layers'); return; }
    layers.splice(activeLayerIdx + 1, 0, { name: `Layer ${layers.length + 1}`, visible: true, opacity: 1, canvas: makeCanvas(W, H) });
    activeLayerIdx = activeLayerIdx + 1;
    renderLayersPanel(); renderDisplay();
  };
  overlayEl.querySelector('#sk-dup-layer').onclick = () => {
    if (layers.length >= 8) return;
    const src = layers[activeLayerIdx];
    layers.splice(activeLayerIdx + 1, 0, { name: `${src.name} copy`, visible: true, opacity: src.opacity, canvas: copyLayerCanvas(src.canvas) });
    activeLayerIdx += 1;
    renderLayersPanel(); renderDisplay();
  };

  overlayEl.querySelector('#sk-ref-op').oninput = e => {
    refOpacity = Number(e.target.value) / 100;
    overlayEl.querySelector('#sk-ref-op-lbl').textContent = `${Math.round(refOpacity * 100)}%`;
    renderDisplay();
  };
  overlayEl.querySelector('#sk-ref-vis').onchange = e => { refVisible = e.target.checked; renderDisplay(); };
  overlayEl.querySelector('#sk-ref-file').onchange = async e => {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    const url = URL.createObjectURL(f);
    await loadReferenceFromUrl(url, 0.45);
  };
  overlayEl.querySelector('#sk-load-ref').onclick = () => overlayEl.querySelector('#sk-ref-file').click();
  overlayEl.querySelector('#sk-clear-ref').onclick = () => { refImg = null; refUrl = ''; renderDisplay(); };

  overlayEl.querySelector('#sk-new-panel').onclick = async () => {
    // Save current into strip and start fresh blank panel with onion skin from current
    const snap = await stashCurrentPanel();
    onionCanvas = composeExportCanvas('clean');
    const keepRef = refUrl, keepRefImg = refImg;
    layers = makeDefaultLayers();
    activeLayerIdx = 1;
    panelTitle = `Panel ${panels.length + 1}`;
    overlayEl.querySelector('#sk-title').value = panelTitle;
    undoStack.length = 0; redoStack.length = 0;
    syncUndoButtons();
    refUrl = keepRef; refImg = keepRefImg;
    panels.push(await serializePanel());
    activePanelIdx = panels.length - 1;
    fitFrame(); renderDisplay(); renderLayersPanel(); renderFilmstrip();
  };

  overlayEl.querySelector('#sk-save-board').onclick = async () => {
    try {
      await saveToBoard(0);
      await stashCurrentPanel();
      renderFilmstrip();
      toast('Sketch saved to board');
    } catch (e) { toast(e.message || 'Could not save sketch', true, 4800); }
  };

  overlayEl.querySelector('#sk-save-all').onclick = async () => {
    try {
      await stashCurrentPanel();
      for (let i = 0; i < panels.length; i++) {
        if (i !== activePanelIdx) await deserializePanel(panels[i]);
        await saveToBoard(i, panels.length);
      }
      toast(`Saved ${panels.length} sketch panels to board`);
    } catch (e) { toast(e.message || 'Could not save panels', true, 4800); }
  };

  overlayEl.querySelector('#sk-use-ai').onclick = async () => {
    try {
      const { asset } = await uploadCurrentSketchBlob();
      const targetSceneId = opts.sceneId || S.activeSceneId || '';
      const boardCid = S.designBoardCtx ? S.designBoardCtx.canvasId : '';
      await closeSketchStudio();
      if (!boardCid && S.tab !== 'canvas' && window.__appActions && window.__appActions.switchTab) await window.__appActions.switchTab('canvas');
      const { openImagePanel } = await import('./cv_imgpanel.js');
      const { CV } = await import('./cv_util.js');
      const ph = await api('/api/v1/generations/placeholder', 'POST', {
        project_id: projectId, scene_id: boardCid ? '' : targetSceneId, canvas_id: boardCid || '', model: opts.model || '', provider: '',
        title: 'Sketch to Image', aspect_ratio: ASPECT_PRESETS[aspect] ? aspect : '16:9', resolution: '1k', format: 'png',
      });
      if (ph && ph.node_id) {
        if (CV.hooks.loadCanvasData) await CV.hooks.loadCanvasData({ quiet: true }).catch(() => {});
        openImagePanel({
          nodeId: ph.node_id,
          model: opts.model || undefined,
          initialPrompt: opts.prompt || 'Render this sketch composition as a cinematic film frame: ',
          initialRefs: [{ path: asset.asset_path, role: 'composition', img: asset.asset_path, title: 'Sketch composition' }],
        });
        toast('Sketch attached to Image generator — describe the look, refine, then Generate Image');
      } else {
        toast('Sketch saved to Assets — open Image generator to use it', false, 5000);
      }
    } catch (e) { toast(e.message || 'Could not send sketch to generator', true, 5200); }
  };

  overlayEl.querySelector('#sk-to-scene').onclick = async () => {
    try {
      const { asset } = await uploadCurrentSketchBlob();
      const scenes = (S.sceneTiles || []).map(t => t.row || t).filter(Boolean).sort((a, b) => (a.ord || 0) - (b.ord || 0));
      if (!scenes.length) { toast('No scenes in project', true); return; }
      // Use quick scene choice overlay via custom small prompt list
      showScenePickMini(scenes, async sid => {
        await placePayloadsOnScene(sid, [{ kind: 'image_ref', ref_id: asset.asset_path, title: overlayEl.querySelector('#sk-title').value || 'Sketch', body: asset.asset_path, w: 420, h: Math.round(420 * H / W) + 50 }]);
        toast('Sketch placed on scene canvas');
      });
    } catch (e) { toast(e.message || 'Could not send sketch to scene', true); }
  };

  overlayEl.querySelector('#sk-download').onclick = () => {
    const c = composeExportCanvas(overlayEl.querySelector('#sk-export-mode').value);
    const a = document.createElement('a');
    a.href = c.toDataURL('image/png');
    a.download = `${(overlayEl.querySelector('#sk-title').value || 'sketch').replace(/\s+/g, '_')}.png`;
    document.body.appendChild(a); a.click(); a.remove();
  };

  overlayEl.querySelector('#sk-close').onclick = async () => {
    await closeSketchStudio();
    if (opts.onClose) { /* closeCallback handled in closeSketchStudio */ }
  };

  keyHandler = e => {
    if (!overlayEl || !overlayEl.isConnected) return;
    const t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) {
      if (e.key === 'Escape' && t.id !== 'sk-text-inline') { t.blur(); }
      return;
    }
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); e.stopPropagation(); if (e.shiftKey) doRedo(); else doUndo(); return; }
    if (e.key === 'Escape') {
      e.preventDefault(); e.stopPropagation();
      if (tool !== 'pen') setTool('pen');
      else closeSketchStudio();
      return;
    }
    const k = e.key.toLowerCase();
    const map = { b: 'pen', p: 'pencil', m: 'marker', e: 'eraser', a: 'arrow', l: 'line', r: 'rect', c: 'circle', t: 'text' };
    if (map[k]) { e.preventDefault(); setTool(map[k]); }
  };
  window.addEventListener('keydown', keyHandler, true);

  await initInitialPanel();
}

function showScenePickMini(scenes, onPick) {
  const box = document.createElement('div');
  box.style.cssText = 'position:fixed;inset:0;z-index:1500;background:rgba(0,0,0,.22);display:flex;align-items:center;justify-content:center';
  box.innerHTML = `<div style="background:#fff;border-radius:12px;padding:18px 20px;width:380px;max-width:92vw;box-shadow:0 20px 50px rgba(0,0,0,.2)">
    <div style="font-weight:700;font-size:14px;margin-bottom:10px">Send sketch to scene</div>
    <div style="max-height:50vh;overflow-y:auto;display:flex;flex-direction:column;gap:5px">
      ${scenes.map(s => `<button type="button" class="btn sm" data-sp="${esc(s.id)}" style="justify-content:flex-start">Sc ${esc(String(s.scene_num || ''))} · ${esc(String(s.heading || 'Scene').slice(0, 36))}</button>`).join('')}
    </div>
    <div style="margin-top:12px;text-align:right"><button type="button" class="btn ghost sm" id="sp-cancel">Cancel</button></div>
  </div>`;
  document.body.appendChild(box);
  box.querySelectorAll('[data-sp]').forEach(b => {
    b.onclick = async () => { const sid = b.dataset.sp; box.remove(); await onPick(sid); };
  });
  box.querySelector('#sp-cancel').onclick = () => box.remove();
}

// Exposed helper so board view can share the same file-import routine if called directly
export async function importStoryboarderFiles(files) {
  return files || [];
}

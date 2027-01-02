import { api, esc, icon, toast, openModal, closeModal, mediaUrl, readFileAsB64, STATUS_META, SIZE_OPTS, ANGLE_OPTS, MOVE_OPTS, labelFrom, fmtDur } from './api.js';
import { S, isInputFocused } from './state.js';
import { showExtMenu, showAnchoredMenu, closeExtMenus, openColorRow, closeColorRows, downloadUrl } from './ui_ext.js';
import { openTakesModal, openPlanModal, openShotDetailsModal, stageItemsModal } from './views_storyboard.js';
import { openCharacterDetailModal } from './views_bibles.js';
import {
  CV, VALID_ROLES, ROLE_LABELS, WIRE_COLORS, PRESET_COLORS, ASPECT_DIMS, ASPECT_LIST,
  uuid, nodeUid, getPrefs, setPref, cvFilters, allSceneRows, visibleSceneRows, extraFor,
  nodeColor, isSectionCollapsed, isHiddenByCollapse, isGeomLocked, descendantIds,
  takeForNode, genForNode, reindexGens, reindexAssets, modelInfo, modelLabel, modelOptionsHtml,
  pickModel, costLabel, sizeLabel, nodePrompt, nodeDisplayTitle, visibleNodesForRender,
  screenToWorld, worldToScreen, viewportCenterWorld, runBatch, runBatchAndSync,
  runBatchesByCanvas, undoCanvasLocal, toastWithUndo, openColorRowAt, copyText, copyImageToClipboard,
  downloadNodeAsset, handleStageResult, stageItems, runGenById, retryNodeGen, extractFrameFromNode,
  openCharacterModalSafe, openShotTakesSafe, openShotDetailsSafe, openPlanModalSafe, svgIconRaw,
  SVG_CURSOR, SVG_SECTION, SVG_LABEL, SVG_BUBBLE, resolveImageSrc, resolveVideoSrc, imageUrlForNode, isCanvasSurfaceTab, toLocalNodeXY, shouldIgnoreCanvasPaste,
} from './cv_util.js';
import {
  initImageStudioPanel, openImagePanel, closeImagePanel, isImagePanelOpen, imagePanelAnchorId, positionImagePanel,
  addRefsToImagePanel, syncImagePanelWiredRefs,
} from './cv_imgpanel.js';
import { openVideoGuide } from './video_guide.js';
import { openPerformanceStudio } from './performance_studio.js';
import { openStageSceneEditor, createStageSceneOnCanvas as createStageSceneOnCanvasRaw } from './stage3d_overlay.js';
import { openSendToSceneModal, buildReusePayloadsFromNodes, saveTakeIdToProjectAssets } from './scene_reuse.js';
import { openVideoPanelForNode, openVideoGenSettings, openVideoPromptModal, isVideoPanelOpen, closeVideoPanel, retryVideoGenNoAudio, openCompareForVariants, findAbcVariantGroup, estimateVideoUnitMicros } from './cv_video_panel.js';
import { formatMoneyMicros } from './cv_image_studio.js';
import { openOverlay } from './pod_common.js';
import { refinePromptModal, autoRefineImagePrompt, inlineRefineBarHtml, ensureH3ImageTermsAccepted, ensurePodTermsForModel } from './prompt_refine_ui.js';
import { openSceneInStory, openSceneInStoryboard } from './scene_links.js';
import {
  createImagePlaceholderAndOpenPanel, openSmartSettingsForNode, actionEditMerge, actionAdjustColor,
  actionInpaint, actionRemoveBg, actionChangeStyle, actionChangeAngle, actionCharacterRef, actionUpscale,
  actionSaveAsStyle, folderMenuItemsForNode, showFolderMenuForNode, openAddToStoryboardModal, addImageToTimeline, isCanvasImageRefNode,
  openCompareForNodes, openCompareRelatedForNode, attachCanvasItemToShot, pickShotForProject, markVideoAsShot,
} from './cv_imgactions.js';
import {
  syncNodesDom, syncHandles, syncMediaPositions, cleanupMediaPools, flushAllNoteSaves,
  initNodesLayerEvents, toggleAudioNode, seekAudioNode,
} from './cv_nodes.js';
import {
  renderInspector, bindInspectorEvents, toggleInspector, syncInspectorVisibility, syncGenPanel,
  openGenPanelFor, syncSelectionToolbar, syncWirePill, syncPickBanner, toggleSettingsPopover,
  bindSettingsPopover,
} from './cv_panels.js';
import {
  scheduleEnhPreview, openEnhPickerModal, enhCategoryMenuItemsForWorld, enhInsertMenuItems,
  openEnhNodeMenu, toggleEnhBypassForNodes, initPromptEnhHooks, refreshEnhCardsDom, openEnhSettingsModal,
} from './prompt_enh_ui.js';
import {
  initGuideHooks, ensureGuideCatalog, openGuidePickerModal, openGuideSettingsModal,
  guideCategoryMenuItems, guideInsertMenuItems, toggleGuideBypassForNodes,
  guideWireDefaultRole, connectTargetsMenuItems, connectGuideToTarget, createGeneratorForGuide, guideTotalCount,
  readGuideParams, getGuideDef,
} from './guide_nodes_ui.js';

let rafPending = false;
let globalListenersBound = false;
let mmRectCache = null;

const UPLOAD_IC = svgIconRaw('<path d="M12 16V4M7 9l5-5 5 5M5 16v4h14v-4"/>', 16);
const PLUS_BOX_IC = svgIconRaw('<path d="M12 5v14M5 12h14"/>', 16);
const PLAY_TRI_IC = svgIconRaw('<path d="M7.5 4.5l12 7.5-12 7.5z"/>', 16);
const SCISSOR_IC = svgIconRaw('<circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M8.6 8.6L20 20M8.6 15.4L20 4"/>', 16);
const TAG_IC = svgIconRaw('<path d="M20.6 13.4l-7.2 7.2a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8z"/><circle cx="7.5" cy="7.5" r="1.5"/>', 16);
const EXT_ARROWS_IC = svgIconRaw('<path d="M3 12h18M7 8l-4 4 4 4M17 8l4 4-4 4"/>', 16);
const NOTE_SFX_IC = svgIconRaw('<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>', 16);
const HD_IC = svgIconRaw('<rect x="2.5" y="5" width="19" height="14" rx="3"/><path d="M6 9v6M10 9v6M6 12h4M14 9v6h2a3 3 0 0 0 0-6h-2z"/>', 16);
const MOVE_IC = svgIconRaw('<path d="M12 2v20M2 12h20M9 5l3-3 3 3M9 19l3 3 3-3M5 9l-3 3 3 3M19 9l3 3-3 3"/>', 16);
const CAMERA_IC = svgIconRaw('<rect x="3" y="6" width="18" height="14" rx="2"/><circle cx="12" cy="13" r="3.5"/><path d="M8 6l1.5-2h5L16 6"/>', 14);
const DL_IC = svgIconRaw('<path d="M12 4v12M7 11l5 5 5-5M5 20h14"/>', 14);

function fmtShortScene(s) {
  if (!s) return 'Canvas';
  const h = (s.heading || '').replace(/^(INT\.|EXT\.|INT\/EXT\.|I\/E\.)\s*/i, '').slice(0, 22);
  return `Sc ${s.scene_num} · ${h || 'Scene'}`;
}

function defaultCanvasId() {
  const b = CV.bundles.find(x => x.scene && x.scene.id === S.activeSceneId) || CV.bundles[0];
  return b && b.canvas ? b.canvas.id : '';
}

async function createStageSceneOnCanvas(opts = {}) {
  const b = opts.sceneId ? CV.bundles.find(x => x.scene && x.scene.id === opts.sceneId) : null;
  const cid = opts.canvasId || (b && b.canvas && b.canvas.id) || defaultCanvasId() || '';
  const rawX = opts.x !== undefined ? opts.x : 120;
  const rawY = opts.y !== undefined ? opts.y : 120;
  const loc = toLocalNodeXY(cid, rawX, rawY);
  return createStageSceneOnCanvasRaw(Object.assign({}, opts, { canvasId: cid, x: loc.x, y: loc.y }));
}

// ---------------- Index & data loading ----------------

function rebuildIndex() {
  const nodes = new Map(), edges = new Map(), shots = new Map(), takes = new Map(), extras = new Map(), takeExtras = new Map(), stageScenes = new Map();
  if (!CV._nodeRawXY) CV._nodeRawXY = new Map();
  if (!(CV._sceneMergeOffsets instanceof Map) || CV.bundles.length <= 1) CV._sceneMergeOffsets = new Map();
  const nodeCanvasIds = new Map();
  for (const b of CV.bundles) {
    const d = b.data || {};
    for (const n of (d.nodes || [])) {
      if (n && n.id) {
        nodeCanvasIds.set(n.id, n.canvas_id || (b.canvas && b.canvas.id) || '');
        if (!CV._nodeRawXY.has(n.id)) CV._nodeRawXY.set(n.id, { x: n.x, y: n.y });
      }
      if (n && n.id && !nodes.has(n.id)) nodes.set(n.id, n);
    }
    for (const e of (d.edges || [])) if (e && e.id && !edges.has(e.id)) edges.set(e.id, e);
    for (const sv of (d.shots || [])) if (sv && sv.row && sv.row.id && !shots.has(sv.row.id)) shots.set(sv.row.id, sv);
    for (const t of (d.takes || [])) if (t && t.id && !takes.has(t.id)) takes.set(t.id, t);
    for (const ex of (d.extras || [])) if (ex && ex.node_id) extras.set(ex.node_id, ex);
    for (const te of (d.take_extras || [])) if (te && te.take_id) takeExtras.set(te.take_id, te);
    for (const ss of (d.stage_scenes || [])) if (ss && ss.id) stageScenes.set(ss.id, ss);
  }
  // Supplemental succeeded takes from /projects/{id}/assets (covers shot_id='' takes)
  for (const t of (CV.suppTakes || [])) {
    if (!t || !t.id) continue;
    if (takes.has(t.id)) {
      const cur = takes.get(t.id);
      if (!cur.asset_path && t.asset_path) takes.set(t.id, t);
    } else takes.set(t.id, t);
  }
  if (CV._sceneMergeOffsets.size) {
    for (const [id, n] of Array.from(nodes.entries())) {
      const cid = n.canvas_id || nodeCanvasIds.get(id) || '';
      const off = CV._sceneMergeOffsets.get(cid);
      if (!off || (!off.dx && !off.dy)) continue;
      const raw = CV._nodeRawXY.get(id) || { x: n.x, y: n.y };
      nodes.set(id, Object.assign({}, n, { x: raw.x + Number(off.dx || 0), y: raw.y + Number(off.dy || 0) }));
    }
  }
  CV.nodes = nodes;
  CV.allNodes = Array.from(nodes.values());
  CV.edges = Array.from(edges.values());
  CV.edgeMap = edges;
  CV.shots = shots;
  CV.takes = takes;
  CV.extras = extras;
  CV.takeExtras = takeExtras;
  CV.stageScenes = stageScenes;

  // Synthesize take views from gens for staged/fresh gen cards whose take row wasn't in payload
  for (const g of CV.gensList) {
    if (!g || !g.take_id || takes.has(g.take_id)) continue;
    takes.set(g.take_id, {
      id: g.take_id, project_id: g.project_id, shot_id: g.shot_id || '',
      kind: g.kind === 'video' ? 'video' : 'frame',
      status: g.status || 'staged', label: '', asset_path: '', thumb_path: '',
      prompt: g.prompt || '', negative_prompt: g.negative_prompt || '', seed: g.seed,
      model: g.model || '', provider: g.provider || '', cost_cents: 0,
      duration_ms: g.duration_ms || 5000, in_use: 0, error: g.error || '', created_ns: g.created_ns || 0,
      _synth: true,
    });
  }

  // Protect in-progress inline note text from stale server responses until server confirms it
  if (CV.localNoteText) {
    for (const [nid, txt] of CV.localNoteText) {
      const n = nodes.get(nid);
      if (!n) { CV.localNoteText.delete(nid); continue; }
      const hasPendingBatch = (CV.pendingNoteOps.get(n.canvas_id) && CV.pendingNoteOps.get(n.canvas_id).has(nid)) || CV.noteSaveTimers.has(nid);
      if (!hasPendingBatch && n.body === txt) CV.localNoteText.delete(nid);
      else n.body = txt;
    }
  }

  // Drop selection entries for deleted nodes
  let selChanged = false;
  for (const id of Array.from(S.canvasSel)) {
    if (!nodes.has(id)) { S.canvasSel.delete(id); selChanged = true; }
  }
  if (CV.selectedEdgeId && !edges.has(CV.selectedEdgeId)) CV.selectedEdgeId = '';

  // Publish a coherent S.canvasData for other modules (chat context etc.)
  const primary = CV.bundles.find(b => b.scene && b.scene.id === S.activeSceneId) || CV.bundles[0];
  if (primary) {
    S.canvasData = {
      canvas: primary.canvas,
      nodes: Array.from(nodes.values()),
      edges: Array.from(edges.values()),
      shots: Array.from(shots.values()),
      takes: Array.from(takes.values()),
      extras: Array.from(extras.values()),
      take_extras: Array.from(takeExtras.values()),
    };
    S.multiCanvasBundles = CV.bundles.map(b => ({ scene: b.scene, data: b.data }));
  } else {
    S.canvasData = null;
    S.multiCanvasBundles = [];
  }
}

function mergeGensList(a, b) {
  const m = new Map();
  for (const g of (b || [])) if (g && g.id) m.set(g.id, g);
  for (const g of (a || [])) if (g && g.id) m.set(g.id, g); // a = fresher S.gens first
  return Array.from(m.values());
}

let loadSeq = 0;
let lastScopeCapKey = '';
let pendingShotLinkInflight = false;

function computeSceneMergeOffsets(bundles, multiScope) {
  const offsets = new Map();
  if (!multiScope || !bundles || bundles.length <= 1) return offsets;
  const primary = bundles.find(b => b.scene && b.scene.id === S.activeSceneId) || bundles[0];
  const ordered = [primary, ...bundles.filter(b => b !== primary)];
  const boxes = ordered.map(b => {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const n of ((b.data && b.data.nodes) || [])) {
      if (!n) continue;
      const w = Number(n.w) || 300, h = Number(n.h) || 210;
      if (n.x < minX) minX = n.x;
      if (n.y < minY) minY = n.y;
      if (n.x + w > maxX) maxX = n.x + w;
      if (n.y + h > maxY) maxY = n.y + h;
    }
    if (!Number.isFinite(minX)) { minX = 0; minY = 0; maxX = 900; maxY = 600; }
    return { minX, minY, maxX, maxY, w: Math.max(800, maxX - minX), h: Math.max(480, maxY - minY) };
  });
  let colW = 0, rowH = 0;
  for (const bx of boxes) { colW = Math.max(colW, bx.w); rowH = Math.max(rowH, bx.h); }
  const anchorX = boxes[0].minX, anchorY = boxes[0].minY;
  const pcid = primary.canvas && primary.canvas.id;
  if (pcid) offsets.set(pcid, { dx: 0, dy: 0 });
  for (let j = 1; j < ordered.length; j++) {
    const slot = j;
    const slotLeft = anchorX + (slot % 2) * (colW + 240);
    const slotTop = anchorY + Math.floor(slot / 2) * (rowH + 240);
    const bx = boxes[j];
    const cid = ordered[j].canvas && ordered[j].canvas.id;
    if (cid) offsets.set(cid, { dx: slotLeft - bx.minX, dy: slotTop - bx.minY });
  }
  return offsets;
}

async function consumePendingCanvasShotLink() {
  if (pendingShotLinkInflight || !isCanvasSurfaceTab() || !document.getElementById('cv-world')) return false;
  let raw = '';
  try { raw = sessionStorage.getItem('flick:canvas-shot-pending') || ''; } catch {}
  if (!raw) return false;
  let d = null;
  try { d = JSON.parse(raw); } catch {}
  try { sessionStorage.removeItem('flick:canvas-shot-pending'); } catch {}
  if (!d || (!d.nodeId && !d.shotId)) return false;
  pendingShotLinkInflight = true;
  try {
    if (d.sceneId && !CV.bundles.some(b => b.scene && b.scene.id === d.sceneId) && cvFilters().sceneMode === 'active') {
      S.activeSceneId = d.sceneId;
      await loadCanvasData({ quiet: true });
    }
    let targetId = '';
    if (d.nodeId && CV.nodes.has(d.nodeId)) targetId = d.nodeId;
    if (!targetId && d.shotId) {
      const found = Array.from(CV.nodes.values()).find(n => n.kind === 'shot_card' && n.ref_id === d.shotId);
      if (found) targetId = found.id;
    }
    if (!targetId && d.shotId) {
      const bundle = CV.bundles.find(b => b.scene && b.scene.id === (d.sceneId || S.activeSceneId)) || CV.bundles[0];
      const targetCid = (bundle && bundle.canvas && bundle.canvas.id) || defaultCanvasId();
      const sv = CV.shots.get(d.shotId);
      const sr = sv ? (sv.row || sv) : null;
      const vc = viewportCenterWorld();
      targetId = await createNodeOfKind('shot_card', vc, {
        refId: d.shotId, canvasId: targetCid, w: 320, h: 290, center: true, edit: false, parentId: '',
        title: sr && sr.shot_number !== undefined ? `Shot ${sr.shot_number}` : 'Shot',
      });
      if (targetId) await loadCanvasData({ quiet: true });
    }
    if (!targetId && d.shotId) {
      const late = Array.from(CV.nodes.values()).find(n => n.kind === 'shot_card' && n.ref_id === d.shotId);
      if (late) targetId = late.id;
    }
    if (targetId) {
      const tf = cvFilters(); tf.query = ''; tf.shotStatus = ''; tf.sizeFilter = '';
      focusNodeById(targetId, true); syncAll();
      return true;
    }
    if (d.shotId) toast('Could not place shot card on this canvas', true);
    return false;
  } catch (err) {
    toast((err && err.message) || 'Could not focus linked shot', true, 4600);
    return false;
  } finally {
    pendingShotLinkInflight = false;
  }
}

async function loadDesignBoardCanvasData(opts, seq) {
  CV._sceneMergeOffsets = new Map();
  CV._nodeRawXY = new Map();
  const ctx = S.designBoardCtx;
  const f = cvFilters();
  f.shotStatus = ''; f.sizeFilter = ''; f.actId = '';
  const boardsP = api(`/api/v1/projects/${encodeURIComponent(S.projectId)}/boards`)
    .then(r => { CV.designBoardsList = (r && r.items) || []; }).catch(() => {});
  const gensP = api(`/api/v1/projects/${encodeURIComponent(S.projectId)}/generations`)
    .then(r => Array.isArray(r) ? r : ((r && r.items) || [])).catch(() => null);
  const assetsP = api(`/api/v1/assets?project_id=${encodeURIComponent(S.projectId)}`)
    .then(r => { reindexAssets((r && r.items) || [], (r && r.folders) || []); CV.assetsLoaded = true; CV.lastAssetsFetch = Date.now(); }).catch(() => {});
  const mediaTakesP = api(`/api/v1/projects/${encodeURIComponent(S.projectId)}/assets`)
    .then(r => { CV.suppTakes = Array.isArray(r) ? r : ((r && r.items) || []); }).catch(() => {});
  const d = await api(`/api/v1/canvases/${encodeURIComponent(ctx.canvasId)}`);
  if (seq !== loadSeq || !S.designBoardCtx || S.designBoardCtx.boardId !== ctx.boardId) return S.canvasData;
  ctx.sceneKey = d.canvas.scene_id || ('board:' + ctx.boardId);
  const sceneShim = { id: ctx.sceneKey, project_id: S.projectId, act_id: '', scene_num: 0, ord: 0, heading: ctx.title || 'Design Board' };
  CV.bundles = [{ scene: sceneShim, canvas: d.canvas, data: d }];
  const [gens] = await Promise.all([gensP, boardsP, assetsP, mediaTakesP]);
  if (seq !== loadSeq) return S.canvasData;
  if (gens) reindexGens(mergeGensList(S.gens || [], gens));
  rebuildIndex();
  const c = d.canvas || {};
  if (CV.camLoadedFor !== c.id) {
    CV.camLoadedFor = c.id;
    if (typeof c.cam_x === 'number' && typeof c.cam_y === 'number' && c.cam_zoom > 0 && (c.cam_x !== 0 || c.cam_y !== 0)) {
      S.canvasCam.x = c.cam_x; S.canvasCam.y = c.cam_y; S.canvasCam.zoom = c.cam_zoom;
    }
  }
  ensureLocationPlatesLoaded();
  scheduleEnhPreview();
  return S.canvasData;
}

export async function loadCanvasData(sceneIdOrOpts) {
  let opts = {};
  if (typeof sceneIdOrOpts === 'string') {
    if (sceneIdOrOpts) S.activeSceneId = sceneIdOrOpts;
  } else if (sceneIdOrOpts && typeof sceneIdOrOpts === 'object') {
    opts = sceneIdOrOpts;
    if (opts.sceneId) S.activeSceneId = opts.sceneId;
  }
  const seq = ++loadSeq;
  if (!S.projectId) return S.canvasData;
  if ((S.tab === 'design' || S.tab === 'inspirations') && S.designBoardCtx) return loadDesignBoardCanvasData(opts, seq);

  const allScenes = visibleSceneRows();
  const f = cvFilters();
  const multiScope = f.sceneMode === 'all' || f.sceneMode === 'act' || f.sceneMode === 'custom';
  const capTotal = allScenes.length;
  const capApplies = multiScope && capTotal > 50;
  const scenes = capApplies ? allScenes.slice(0, 50) : allScenes;
  CV.scopeCap = capApplies ? { shown: scenes.length, total: capTotal } : null;
  const capKey = capApplies ? `${S.projectId}:${f.sceneMode}:${scenes.length}/${capTotal}` : '';
  if (capApplies && (!opts.quiet || capKey !== lastScopeCapKey)) {
    toast(`Scope capped to ${scenes.length} of ${capTotal} scenes — narrow by Act or use Scenes`, false, 5200);
  }
  lastScopeCapKey = capKey;

  if (!scenes.length) {
    CV.bundles = [];
    rebuildIndex();
    if (!opts.quiet) return S.canvasData;
    return S.canvasData;
  }

  const gensP = api(`/api/v1/projects/${encodeURIComponent(S.projectId)}/generations`)
    .then(r => Array.isArray(r) ? r : ((r && r.items) || []))
    .catch(() => null);

  const hasActiveGens = (CV.gensList || []).some(g => g && ['queued', 'submitted', 'running'].includes(g.status));
  const fullPayloadFresh = Date.now() - (CV._lastFullFetchAt || 0) < 3000;
  const wantAssets = !CV.assetsLoaded || !opts.quiet || (Date.now() - CV.lastAssetsFetch > 3500 && !(fullPayloadFresh && !hasActiveGens));
  const assetsP = wantAssets
    ? api(`/api/v1/assets?project_id=${encodeURIComponent(S.projectId)}`).then(r => {
      reindexAssets((r && r.items) || [], (r && r.folders) || []);
      CV.lastAssetsFetch = Date.now();
    }).catch(() => {})
    : Promise.resolve();

  const mediaTakesP = (!opts.quiet || Date.now() - (CV.lastSuppTakesFetch || 0) > 3000)
    ? api(`/api/v1/projects/${encodeURIComponent(S.projectId)}/assets`).then(r => {
      CV.suppTakes = Array.isArray(r) ? r : ((r && r.items) || []);
      CV.lastSuppTakesFetch = Date.now();
    }).catch(() => {})
    : Promise.resolve();

  const payloads = [];
  for (let i = 0; i < scenes.length; i += 8) {
    if (seq !== loadSeq) return S.canvasData;
    const part = await Promise.all(scenes.slice(i, i + 8).map(sc =>
      api(`/api/v1/canvases/by-scene/${encodeURIComponent(sc.id)}`)
        .then(d => ({ scene: sc, canvas: d.canvas, data: d }))
        .catch(() => null)
    ));
    payloads.push(...part);
  }

  if (seq !== loadSeq) return S.canvasData; // superseded by a newer load

  CV.bundles = payloads.filter(Boolean);
  const [gens] = await Promise.all([gensP, assetsP, mediaTakesP]);
  if (seq !== loadSeq) return S.canvasData;

  if (gens) reindexGens(mergeGensList(S.gens || [], gens));
  else reindexGens(mergeGensList(S.gens || [], CV.gensList));

  // Ensure scene_id present on nodes (backend sets it on NodeRow)
  CV._sceneMergeOffsets = computeSceneMergeOffsets(CV.bundles, multiScope);
  CV._nodeRawXY = new Map();
  for (const b of CV.bundles) {
    for (const n of ((b.data && b.data.nodes) || [])) {
      if (n && n.id && !CV._nodeRawXY.has(n.id)) CV._nodeRawXY.set(n.id, { x: n.x, y: n.y });
    }
  }
  rebuildIndex();
  CV._lastFullFetchAt = Date.now();

  // Initial camera from primary canvas DB cam_* once per scene context
  const primary = CV.bundles.find(b => b.scene && b.scene.id === S.activeSceneId) || CV.bundles[0];
  if (primary && primary.canvas && CV.camLoadedFor !== primary.canvas.id) {
    CV.camLoadedFor = primary.canvas.id;
    const c = primary.canvas;
    if (!opts.keepCam && typeof c.cam_x === 'number' && typeof c.cam_y === 'number' && c.cam_zoom > 0 && (c.cam_x !== 0 || c.cam_y !== 0)) {
      S.canvasCam.x = c.cam_x; S.canvasCam.y = c.cam_y; S.canvasCam.zoom = c.cam_zoom;
    }
  }

  // Lazily fetch location plates for visible location cards
  ensureLocationPlatesLoaded();
  scheduleEnhPreview();
  if (!opts.quiet) requestAnimationFrame(() => { consumePendingCanvasShotLink().catch(() => {}); });
  return S.canvasData;
}

function ensureLocationPlatesLoaded() {
  if (!S.locPlatesCache) S.locPlatesCache = {};
  const need = [];
  for (const n of CV.nodes.values()) {
    if (n.kind !== 'location_card' || !n.ref_id) continue;
    if (S.locPlatesCache[n.ref_id]) continue;
    if (CV._locPlateInflight && CV._locPlateInflight.has(n.ref_id)) continue;
    need.push(n.ref_id);
  }
  if (!need.length) return;
  if (!CV._locPlateInflight) CV._locPlateInflight = new Set();
  Promise.all(need.map(id => {
    CV._locPlateInflight.add(id);
    return api(`/api/v1/locations/${encodeURIComponent(id)}/plates`)
      .then(r => {
        const plates = (r && r.plates) || [];
        S.locPlatesCache[id] = plates;
        if (!S.platesByLoc) S.platesByLoc = {};
        S.platesByLoc[id] = plates;
      })
      .catch(() => { S.locPlatesCache[id] = []; })
      .finally(() => { CV._locPlateInflight.delete(id); });
  })).then(() => {
    if (isCanvasSurfaceTab() && document.getElementById('cv-world')) syncNodesDom();
  });
}

export async function updateCanvasFromServer() {
  if (!isCanvasSurfaceTab()) return S.canvasData;
  const shell = document.getElementById('canvas-shell');
  if (!shell || CV.shellEl !== shell) return S.canvasData;
  // Preserve any active inline text input content (already debounce-saved); preserve camera & selection
  try {
    await loadCanvasData({ quiet: true });
    syncNodesDom();
    syncGenPanel();
    renderInspector({ force: false });
    requestCanvasDraw();
    updateTopBarMeta();
  } catch (e) {
    // polling errors are non-fatal
  }
  return S.canvasData;
}

// ---------------- Camera & zoom ----------------

let camSaveTimer = null;
let cullRafPending = false;

function scheduleViewportCullDom() {
  if (cullRafPending) return;
  cullRafPending = true;
  requestAnimationFrame(() => {
    cullRafPending = false;
    if (isCanvasSurfaceTab() && document.getElementById('cv-world')) syncNodesDom();
  });
}

export function applyCamera(opts = {}) {
  const shell = document.getElementById('canvas-shell');
  if (!shell) return;
  const cam = S.canvasCam;
  cam.zoom = Math.max(0.05, Math.min(4, cam.zoom || 1));
  const tx = -cam.x * cam.zoom, ty = -cam.y * cam.zoom;
  const tf = `translate(${tx}px, ${ty}px) scale(${cam.zoom})`;
  const world = document.getElementById('cv-world');
  if (world) world.style.transform = tf;
  const ml = document.getElementById('cv-media-layer');
  if (ml) ml.style.transform = tf;
  shell.style.setProperty('--cv-z', String(cam.zoom));
  shell.style.setProperty('--invz', String(1 / cam.zoom));
  const zp = document.getElementById('cv-zoom-pct');
  if (zp) zp.textContent = `${Math.round(cam.zoom * 100)}%`;
  syncHandles();
  syncSelectionToolbar();
  syncWirePill();
  if (CV.genPanel.open) syncGenPanel();
  positionImagePanel();
  requestCanvasDraw();
  scheduleViewportCullDom();
  if (!opts.noSave) {
    clearTimeout(camSaveTimer);
    camSaveTimer = setTimeout(() => {
      const cid = defaultCanvasId();
      if (!cid || !isCanvasSurfaceTab()) return;
      const c = S.canvasCam;
      runBatch(cid, [{ op: 'set_view', cam_x: c.x, cam_y: c.y, cam_zoom: c.zoom }]).catch(() => {});
    }, 1800);
  }
}

export function zoomAtScreen(mx, my, factor) {
  const cam = S.canvasCam;
  const wx = cam.x + mx / cam.zoom, wy = cam.y + my / cam.zoom;
  const nz = Math.max(0.06, Math.min(4, cam.zoom * factor));
  cam.zoom = nz;
  cam.x = wx - mx / nz;
  cam.y = wy - my / nz;
  applyCamera();
}

export function zoomStep(factor) {
  const shell = document.getElementById('canvas-shell');
  if (!shell) return;
  zoomAtScreen(shell.clientWidth / 2, shell.clientHeight / 2, factor);
}

export function fitNodes(nodesIn) {
  const shell = document.getElementById('canvas-shell');
  if (!shell) return;
  const list = nodesIn || visibleNodesForRender();
  if (!list.length) return;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const n of list) {
    const h = n.kind === 'section' && isSectionCollapsed(n.id) ? 48 : n.h;
    if (n.x < minX) minX = n.x;
    if (n.y < minY) minY = n.y;
    if (n.x + n.w > maxX) maxX = n.x + n.w;
    if (n.y + h > maxY) maxY = n.y + h;
  }
  const bw = Math.max(40, maxX - minX), bh = Math.max(40, maxY - minY);
  const vw = Math.max(200, shell.clientWidth - 150), vh = Math.max(160, shell.clientHeight - 170);
  const z = Math.max(0.08, Math.min(2.2, Math.min(vw / bw, vh / bh)));
  S.canvasCam.zoom = z;
  S.canvasCam.x = minX - (shell.clientWidth / z - bw) / 2 + 10;
  S.canvasCam.y = minY - (shell.clientHeight / z - bh) / 2 + 10;
  applyCamera();
}

export function centerOnWorld(wx, wy) {
  const shell = document.getElementById('canvas-shell');
  if (!shell) return;
  S.canvasCam.x = wx - shell.clientWidth / (2 * S.canvasCam.zoom);
  S.canvasCam.y = wy - shell.clientHeight / (2 * S.canvasCam.zoom);
  applyCamera();
}

export function focusNodeById(nodeId, select = true) {
  const n = CV.nodes.get(nodeId);
  if (!n) return false;
  if (select) S.canvasSel = new Set([nodeId]);
  centerOnWorld(n.x + n.w / 2, n.y + n.h / 2);
  CV.highlight = { nodeId, until: Date.now() + 2000 };
  syncNodesDom();
  runFlashLoop();
  return true;
}

function runFlashLoop() {
  if (CV._flashRaf) cancelAnimationFrame(CV._flashRaf);
  const step = () => {
    if (!CV.highlight || Date.now() > CV.highlight.until) {
      CV.highlight = null;
      CV._flashRaf = null;
      if (isCanvasSurfaceTab() && document.getElementById('cv-world')) syncNodesDom();
      requestCanvasDraw();
      return;
    }
    requestCanvasDraw();
    CV._flashRaf = requestAnimationFrame(step);
  };
  CV._flashRaf = requestAnimationFrame(step);
}

// ---------------- 2D canvas drawing (grid, wires, marquee) ----------------

function edgeEndpoints(a, b) {
  const acx = a.x + a.w / 2, bcx = b.x + b.w / 2;
  const acy = a.y + (a.kind === 'section' && isSectionCollapsed(a.id) ? 24 : a.h / 2);
  const bcy = b.y + (b.kind === 'section' && isSectionCollapsed(b.id) ? 24 : b.h / 2);
  const forward = bcx >= acx;
  const x1 = forward ? a.x + a.w : a.x;
  const x2 = forward ? b.x : b.x + b.w;
  const c = Math.max(36, Math.abs(x2 - x1) * 0.42);
  return {
    x1, y1: acy, x2, y2: bcy,
    cp1x: x1 + (forward ? c : -c), cp1y: acy,
    cp2x: x2 - (forward ? c : -c), cp2y: bcy,
  };
}

function bezPoint(t, p) {
  const mt = 1 - t;
  const mt2 = mt * mt, t2 = t * t;
  const a = mt2 * mt, b = 3 * mt2 * t, c = 3 * mt * t2, d = t2 * t;
  return {
    x: a * p.x1 + b * p.cp1x + c * p.cp2x + d * p.x2,
    y: a * p.y1 + b * p.cp1y + c * p.cp2y + d * p.y2,
  };
}

function wireStyleMode() {
  const s = getPrefs().wireStyle;
  return s === 'straight' || s === 'pipeline' ? s : 'spline';
}

function polylineMidpoint(pts) {
  if (!pts || !pts.length) return { x: 0, y: 0 };
  if (pts.length === 1) return { x: pts[0].x, y: pts[0].y };
  let total = 0;
  const segs = [];
  for (let i = 1; i < pts.length; i++) {
    const len = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    segs.push(len);
    total += len;
  }
  let target = total / 2;
  for (let i = 1; i < pts.length; i++) {
    if (segs[i - 1] >= target && segs[i - 1] > 0) {
      const t = target / segs[i - 1];
      return { x: pts[i - 1].x + (pts[i].x - pts[i - 1].x) * t, y: pts[i - 1].y + (pts[i].y - pts[i - 1].y) * t };
    }
    target -= segs[i - 1];
  }
  return { x: pts[pts.length - 1].x, y: pts[pts.length - 1].y };
}

// Traces wire path on ctx (call after ctx.beginPath()) and returns { pts, mid } for hit-test & label/dot placement.
function traceWirePath(ctx, p, style) {
  const pts = [{ x: p.x1, y: p.y1 }];
  ctx.moveTo(p.x1, p.y1);
  if (style === 'straight') {
    ctx.lineTo(p.x2, p.y2);
    pts.push({ x: p.x2, y: p.y2 });
    return { pts, mid: { x: (p.x1 + p.x2) / 2, y: (p.y1 + p.y2) / 2 } };
  }
  if (style === 'pipeline') {
    const midX = (p.x1 + p.x2) / 2 + (p.midOffset || 0);
    const corners = [{ x: midX, y: p.y1 }, { x: midX, y: p.y2 }];
    const anchors = [{ x: p.x1, y: p.y1 }, ...corners, { x: p.x2, y: p.y2 }];
    for (let i = 0; i < corners.length; i++) {
      const prev = anchors[i], c = corners[i], next = anchors[i + 2];
      const dx1 = prev.x - c.x, dy1 = prev.y - c.y, l1 = Math.hypot(dx1, dy1);
      const dx2 = next.x - c.x, dy2 = next.y - c.y, l2 = Math.hypot(dx2, dy2);
      const r = Math.min(8, l1 / 2, l2 / 2);
      if (r < 0.8 || l1 < 0.01 || l2 < 0.01) {
        ctx.lineTo(c.x, c.y);
        pts.push({ x: c.x, y: c.y });
      } else {
        const a = { x: c.x + (dx1 / l1) * r, y: c.y + (dy1 / l1) * r };
        const b = { x: c.x + (dx2 / l2) * r, y: c.y + (dy2 / l2) * r };
        ctx.lineTo(a.x, a.y);
        pts.push(a);
        ctx.quadraticCurveTo(c.x, c.y, b.x, b.y);
        for (let k = 1; k <= 5; k++) {
          const t = k / 5, mt = 1 - t;
          pts.push({ x: mt * mt * a.x + 2 * mt * t * c.x + t * t * b.x, y: mt * mt * a.y + 2 * mt * t * c.y + t * t * b.y });
        }
      }
    }
    ctx.lineTo(p.x2, p.y2);
    pts.push({ x: p.x2, y: p.y2 });
    return { pts, mid: polylineMidpoint(pts) };
  }
  ctx.bezierCurveTo(p.cp1x, p.cp1y, p.cp2x, p.cp2y, p.x2, p.y2);
  for (let i = 1; i <= 20; i++) pts.push(bezPoint(i / 20, p));
  return { pts, mid: polylineMidpoint(pts) };
}

function setWireStyle(style) {
  if (!['spline', 'straight', 'pipeline'].includes(style)) return;
  setPref('wireStyle', style);
  requestCanvasDraw();
  const names = { spline: 'Curved (spline)', straight: 'Straight line', pipeline: 'Pipeline (right-angle)' };
  toast(`Connector style: ${names[style]}`);
}

function wireStyleMenuItems() {
  const cur = wireStyleMode();
  return [
    { label: 'Straight line', subtitle: 'Direct straight connector between ports', icon: 'link', active: cur === 'straight', right: cur === 'straight' ? '✓' : '', action: () => setWireStyle('straight') },
    { label: 'Pipeline (right-angle)', subtitle: '90° horizontal-vertical pipeline with clean elbows', icon: 'grid', active: cur === 'pipeline', right: cur === 'pipeline' ? '✓' : '', action: () => setWireStyle('pipeline') },
    { label: 'Spline (curved)', subtitle: 'Smooth ComfyUI default bezier wires', icon: 'link', active: cur === 'spline', right: cur === 'spline' ? '✓' : '', action: () => setWireStyle('spline') },
  ];
}

function drawBoard() {
  const shell = document.getElementById('canvas-shell');
  const cvs = document.getElementById('scene-canvas-el');
  if (!shell || !cvs || CV.shellEl !== shell) return;
  const w = shell.clientWidth, h = shell.clientHeight;
  if (!w || !h) return;
  const dpr = window.devicePixelRatio || 1;
  const bw = Math.round(w * dpr), bh = Math.round(h * dpr);
  if (cvs.width !== bw || cvs.height !== bh) { cvs.width = bw; cvs.height = bh; }
  const ctx = cvs.getContext('2d');
  const cam = S.canvasCam, z = cam.zoom;
  const dark = getPrefs().theme === 'dark';

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = dark ? '#1b1b1b' : '#f7f6f2';
  ctx.fillRect(0, 0, w, h);

  // Dot grid
  const worldStep = 32;
  const step = worldStep * z;
  if (step >= 11) {
    const startX = ((-cam.x * z) % step + step) % step;
    const startY = ((-cam.y * z) % step + step) % step;
    ctx.fillStyle = dark ? 'rgba(255,255,255,0.10)' : 'rgba(30,28,24,0.10)';
    const r = z < 0.6 ? 0.9 : 1.2;
    for (let x = startX; x < w; x += step) {
      for (let y = startY; y < h; y += step) {
        ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
      }
    }
  }

  const vis = visibleNodesForRender();
  const visMap = new Map(vis.map(n => [n.id, n]));

  // Wires
  CV._wireHits = [];
  if (S.linesMode !== 'none') {
    for (const e of CV.edges) {
      const a = visMap.get(e.src_id), b = visMap.get(e.dst_id);
      if (!a || !b) continue;
      if (S.linesMode === 'selected' && !(S.canvasSel.has(e.src_id) || S.canvasSel.has(e.dst_id) || CV.selectedEdgeId === e.id)) continue;
      const p = edgeEndpoints(a, b);
      const sx1 = (p.x1 - cam.x) * z, sy1 = (p.y1 - cam.y) * z;
      const sx2 = (p.x2 - cam.x) * z, sy2 = (p.y2 - cam.y) * z;
      const scp1x = (p.cp1x - cam.x) * z, scp1y = (p.cp1y - cam.y) * z;
      const scp2x = (p.cp2x - cam.x) * z, scp2y = (p.cp2y - cam.y) * z;

      const isSel = CV.selectedEdgeId === e.id;
      const isHover = CV.hoverWireId === e.id;
      const col = isSel ? '#7c3aed' : (WIRE_COLORS[e.role] || (dark ? '#7d7d7d' : '#a6a39c'));
      ctx.save();
      ctx.beginPath();
      const midOffset = ((CV._wireHits.length % 7) - 3) * 10;
      const traced = traceWirePath(ctx, { x1: sx1, y1: sy1, cp1x: scp1x, cp1y: scp1y, cp2x: scp2x, cp2y: scp2y, x2: sx2, y2: sy2, midOffset }, wireStyleMode());
      if (isSel) { ctx.strokeStyle = dark ? '#1b1b1b' : '#ffffff'; ctx.lineWidth = 6; ctx.stroke(); }
      ctx.strokeStyle = col;
      ctx.lineWidth = isSel ? 2.6 : (e.role === 'prompt' ? 2.0 : 1.5);
      if (isHover && !isSel) ctx.lineWidth += 0.8;
      ctx.setLineDash([]);
      ctx.stroke();
      ctx.restore();

      CV._wireHits.push({ id: e.id, pts: traced.pts });
      const mid = traced.mid;
      if (e.role === 'prompt' || isSel || isHover || z > 0.75) {
        ctx.beginPath(); ctx.arc(mid.x, mid.y, isSel ? 5 : 3.2, 0, Math.PI * 2);
        ctx.fillStyle = col; ctx.fill();
      }
      if ((e.role === 'prompt' || isSel || isHover) && z > 0.35) {
        const label = e.label || e.role;
        ctx.font = '600 10px Inter, system-ui, sans-serif';
        const tw = ctx.measureText(label).width + 12;
        ctx.fillStyle = dark ? '#262626' : '#ffffff';
        ctx.strokeStyle = col; ctx.lineWidth = 1;
        ctx.beginPath();
        if (ctx.roundRect) ctx.roundRect(mid.x - tw / 2, mid.y + 7, tw, 17, 8); else ctx.rect(mid.x - tw / 2, mid.y + 7, tw, 17);
        ctx.fill(); ctx.stroke();
        ctx.fillStyle = dark ? '#eee' : '#333';
        ctx.textBaseline = 'middle'; ctx.textAlign = 'center';
        ctx.fillText(label, mid.x, mid.y + 16);
        ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
      }
    }
  }

  // Drop-target highlight section during move drag
  if (CV.drag && CV.drag.type === 'move' && CV.drag.hoverSecId) {
    const hs = visMap.get(CV.drag.hoverSecId);
    if (hs) {
      const rx = (hs.x - cam.x) * z, ry = (hs.y - cam.y) * z;
      ctx.save();
      ctx.strokeStyle = '#7c3aed'; ctx.lineWidth = 2; ctx.setLineDash([7, 4]);
      ctx.strokeRect(rx, ry, hs.w * z, hs.h * z);
      ctx.restore();
    }
  }

  // Wire draft from port drag or click-armed wire
  if (CV.wireDraft) {
    const src = CV.nodes.get(CV.wireDraft.srcId);
    if (src) {
      const forward = CV.wireDraft.x >= (src.x + src.w);
      const x1 = (src.x + (forward ? src.w : 0) - cam.x) * z, y1 = (src.y + src.h / 2 - cam.y) * z;
      const x2 = (CV.wireDraft.x - cam.x) * z, y2 = (CV.wireDraft.y - cam.y) * z;
      const c = Math.max(40, Math.abs(x2 - x1) * 0.45);
      ctx.save();
      ctx.strokeStyle = '#7c3aed'; ctx.lineWidth = 2.2; ctx.setLineDash([6, 4]);
      ctx.beginPath();
      traceWirePath(ctx, { x1, y1, cp1x: x1 + (forward ? c : -c), cp1y: y1, cp2x: x2 - (forward ? c : -c), cp2y: y2, x2, y2 }, wireStyleMode());
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath(); ctx.arc(x2, y2, 5, 0, Math.PI * 2); ctx.fillStyle = '#7c3aed'; ctx.fill();
      if (CV.wireHoverId && CV.wireHoverId !== src.id) {
        const t = visMap.get(CV.wireHoverId);
        if (t) {
          ctx.strokeStyle = '#7c3aed'; ctx.lineWidth = 2.5;
          ctx.strokeRect((t.x - cam.x) * z - 3, (t.y - cam.y) * z - 3, t.w * z + 6, t.h * z + 6);
        }
      }
      ctx.restore();
    }
  }

  // Marquee box
  if (CV.marquee) {
    const m = CV.marquee;
    const rx = (Math.min(m.x0, m.x1) - cam.x) * z, ry = (Math.min(m.y0, m.y1) - cam.y) * z;
    const rw = Math.abs(m.x1 - m.x0) * z, rh = Math.abs(m.y1 - m.y0) * z;
    ctx.fillStyle = 'rgba(124, 92, 255, 0.10)';
    ctx.strokeStyle = 'rgba(124, 92, 255, 0.75)';
    ctx.lineWidth = 1;
    ctx.fillRect(rx, ry, rw, rh);
    ctx.strokeRect(rx, ry, rw, rh);
  }

  // Flash ring for locate
  if (CV.highlight && Date.now() < CV.highlight.until) {
    const n = CV.nodes.get(CV.highlight.nodeId);
    if (n) {
      const rx = (n.x - cam.x) * z, ry = (n.y - cam.y) * z;
      const pulse = 0.5 + 0.5 * Math.sin(Date.now() / 140);
      ctx.save();
      ctx.strokeStyle = `rgba(124, 92, 255, ${0.55 + 0.45 * pulse})`;
      ctx.lineWidth = 4;
      ctx.strokeRect(rx - 6, ry - 6, n.w * z + 12, n.h * z + 12);
      ctx.restore();
    }
  }

  drawMinimap(vis);
}

export function requestCanvasDraw() {
  if (rafPending) return;
  rafPending = true;
  requestAnimationFrame(() => { rafPending = false; drawBoard(); });
}

// ---------------- Minimap ----------------

function minimapMetrics() {
  const cvs = document.getElementById('cv-minimap-canvas');
  if (!cvs) return null;
  const cssW = cvs.clientWidth || 200, cssH = cvs.clientHeight || 130;
  const vis = visibleNodesForRender();
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const n of vis) {
    if (n.x < minX) minX = n.x;
    if (n.y < minY) minY = n.y;
    if (n.x + n.w > maxX) maxX = n.x + n.w;
    if (n.y + n.h > maxY) maxY = n.y + n.h;
  }
  if (!isFinite(minX)) {
    minX = S.canvasCam.x; minY = S.canvasCam.y;
    maxX = minX + (cvs.parentElement.clientWidth || 800) / S.canvasCam.zoom;
    maxY = minY + (cvs.parentElement.clientHeight || 500) / S.canvasCam.zoom;
  }
  const pad = Math.max(120, Math.max(maxX - minX, maxY - minY) * 0.08);
  minX -= pad; minY -= pad; maxX += pad; maxY += pad;
  const bw = Math.max(1, maxX - minX), bh = Math.max(1, maxY - minY);
  const s = Math.min((cssW - 16) / bw, (cssH - 16) / bh);
  const ox = 8 + ((cssW - 16) - bw * s) / 2 - minX * s;
  const oy = 8 + ((cssH - 16) - bh * s) / 2 - minY * s;
  return { cvs, cssW, cssH, vis, s, ox, oy };
}

function drawMinimap(visOpt) {
  const mmEl = document.getElementById('cv-minimap');
  const p = getPrefs();
  if (mmEl) mmEl.style.display = p.minimap ? 'block' : 'none';
  const showBtn = document.getElementById('cv-mm-show');
  if (showBtn) showBtn.style.display = p.minimap ? 'none' : 'flex';
  if (!p.minimap) return;
  const m = minimapMetrics();
  if (!m) return;
  const dpr = window.devicePixelRatio || 1;
  const bw = Math.round(m.cssW * dpr), bh = Math.round(m.cssH * dpr);
  if (m.cvs.width !== bw || m.cvs.height !== bh) { m.cvs.width = bw; m.cvs.height = bh; }
  const ctx = m.cvs.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const dark = p.theme === 'dark';
  ctx.clearRect(0, 0, m.cssW, m.cssH);
  ctx.fillStyle = dark ? '#202020' : '#fbfaf8';
  ctx.fillRect(0, 0, m.cssW, m.cssH);
  const { s, ox, oy, vis } = m;

  for (const n of vis) {
    const rx = n.x * s + ox, ry = n.y * s + oy;
    const rw = Math.max(2, n.w * s), rh = Math.max(2, (n.kind === 'section' && isSectionCollapsed(n.id) ? 48 : n.h) * s);
    if (n.kind === 'section') {
      ctx.fillStyle = dark ? 'rgba(255,255,255,0.07)' : (nodeColor(n.id) || '#f4d7bf');
      ctx.globalAlpha = dark ? 1 : 0.65;
      ctx.fillRect(rx, ry, rw, rh);
      ctx.globalAlpha = 1;
    }
  }
  for (const n of vis) {
    if (n.kind === 'section') continue;
    const rx = n.x * s + ox, ry = n.y * s + oy;
    const rw = Math.max(2, n.w * s), rh = Math.max(2, n.h * s);
    ctx.fillStyle = S.canvasSel.has(n.id) ? '#7c3aed' : (dark ? '#a3a09a' : '#8d8b86');
    ctx.fillRect(rx, ry, rw, rh);
  }

  // Camera viewport rectangle: visible world size = cssSize / zoom
  const shell = document.getElementById('canvas-shell');
  const viewWorldW = (shell ? shell.clientWidth : 800) / S.canvasCam.zoom;
  const viewWorldH = (shell ? shell.clientHeight : 500) / S.canvasCam.zoom;
  const vx = S.canvasCam.x * s + ox, vy = S.canvasCam.y * s + oy;
  const vw = viewWorldW * s, vh = viewWorldH * s;
  ctx.fillStyle = 'rgba(124,92,255,0.07)';
  ctx.strokeStyle = '#6d28d9';
  ctx.lineWidth = 1.5;
  ctx.fillRect(vx, vy, vw, vh);
  ctx.strokeRect(vx, vy, vw, vh);
  mmRectCache = { vx, vy, vw, vh, s, ox, oy };
}

// ---------------- Shell HTML & render ----------------

function railHtml() {
  return `<aside class="cv-flick-rail" aria-label="Canvas tools">
    <div class="cv-rail-grip" aria-hidden="true">⋮⋮</div>
    <button type="button" class="cv-plus-btn" id="cv-plus-btn" title="Add to canvas" data-exm-anchor="1">+</button>
    <div class="cv-rail-sep"></div>
    <button type="button" class="cv-rail-tool ${S.canvasTool !== 'hand' ? 'active' : ''}" data-tool="select" title="Select / Marquee (V)">${SVG_CURSOR}</button>
    <button type="button" class="cv-rail-tool ${S.canvasTool === 'hand' ? 'active' : ''}" data-tool="hand" title="Pan hand tool (H or Space+drag)">${icon('hand', 17)}</button>
    <div class="cv-rail-sep"></div>
    <button type="button" class="cv-rail-tool" data-rail-act="add-note" title="Text Note (T / N)">${icon('type', 17)}</button>
    <button type="button" class="cv-rail-tool" data-rail-act="add-section" title="Add Section (S)">${SVG_SECTION}</button>
    <button type="button" class="cv-rail-tool" data-rail-act="add-label" title="Plain Text Label (Shift+T)">${SVG_LABEL}</button>
    <button type="button" class="cv-rail-tool" data-rail-act="wires-menu" title="Lines between nodes">${icon('link', 16)}</button>
    <div class="cv-rail-spacer"></div>
    <button type="button" class="cv-rail-tool" id="cv-at-assets-btn" title="Quick import asset with preview (type @)"><span class="cv-at-rail-glyph">@</span></button>
    <button type="button" class="cv-rail-tool" id="cv-assets-btn" title="Assets library">${icon('folder', 17)}</button>
    <button type="button" class="cv-rail-tool" id="cv-rail-insp" title="Toggle Inspector">${icon('panel', 17)}</button>
    <button type="button" class="cv-rail-tool" id="cv-rail-settings-btn" title="Canvas settings">${icon('settings', 17)}</button>
    <div class="cv-rail-sep"></div>
    <button type="button" class="cv-rail-zoom" data-zoom="out" title="Zoom out">−</button>
    <button type="button" class="cv-zoom-pct" id="cv-zoom-pct" title="Zoom & fit options">${Math.round(S.canvasCam.zoom * 100)}%</button>
    <button type="button" class="cv-rail-zoom" data-zoom="in" title="Zoom in">+</button>
  </aside>`;
}

function sceneJumpRowsOrdered() {
  return allSceneRows().slice().sort((a, b) =>
    (a.ord || 0) - (b.ord || 0) || (a.scene_num || 0) - (b.scene_num || 0) || String(a.id).localeCompare(String(b.id)));
}

function sceneJumpOptionLabel(s, idx) {
  const raw = String(s.heading || 'Scene').replace(/^(INT\.|EXT\.|INT\/EXT\.|I\/E\.)\s*/i, '').trim();
  const short = raw.length > 30 ? raw.slice(0, 29) + '…' : raw;
  return `Sc ${idx + 1} · ${short || 'Scene'}`;
}

const DESIGN_KIND_LABELS = { character: 'Character Design', props: 'Props Design', environment: 'Environment Design', moodboard: 'Mood Board', inspiration: 'References & Inspirations' };

function designBoardOptionsHtml(selId) {
  const list = CV.designBoardsList || [];
  const groups = S.tab === 'inspirations' ? [['inspiration', 'References & Inspirations']] : [['character', 'Character Design'], ['props', 'Props Design'], ['environment', 'Environment Design'], ['moodboard', 'Mood Boards']];
  let html = '';
  for (const [k, label] of groups) {
    const rows = list.filter(b => b.kind === k);
    if (!rows.length) continue;
    html += `<optgroup label="${label}">` + rows.map(b => `<option value="${esc(b.id)}" ${b.id === selId ? 'selected' : ''}>${esc(b.title)}${b.category ? ' · ' + esc(b.category) : ''}</option>`).join('') + '</optgroup>';
  }
  return html || `<option value="${esc(selId)}">${esc((S.designBoardCtx && S.designBoardCtx.title) || 'Current board')}</option>`;
}

function inspirationFilterBarHtml(ctx) {
  return `<div class="cv-filter-bar cv-top-filter-bar" id="cv-filter-bar" data-design-bar="1" data-insp-bar="1">
    <span class="cv-tb-scene-lbl" id="cv-tb-scene-lbl" style="font-weight:700">References &amp; Inspirations · ${esc(ctx.title)}</span>
    <span class="cv-tb-count" id="cv-tb-count">0</span>
    <span class="cv-filter-sep"></span>
    <select class="cv-filter-sel" id="cv-design-board-sel" title="Switch inspiration board" data-stop-drag="1">${designBoardOptionsHtml(ctx.boardId)}</select>
    <button type="button" class="cv-top-btn" id="cv-insp-at-btn" title="Search MovieStills, Openverse and YouTube — shortcut @">${icon('search', 13)} Search &amp; @</button>
    <button type="button" class="cv-top-btn" id="cv-insp-import-btn" title="Import an image from any public internet URL">${icon('link', 13)} Import URL</button>
    <button type="button" class="cv-top-btn" id="cv-insp-upload-btn" title="Upload images, video or audio files from your device">${icon('image', 13)} Upload</button>
    <button type="button" class="cv-top-btn" id="cv-design-sketch-btn" title="Draw a sketch or arrow map on this board">${icon('pen', 13)} Sketch</button>
    <button type="button" class="cv-top-btn" id="cv-insp-new-board-btn" title="Create another inspiration board">${icon('plus', 13)} Board</button>
    <button type="button" class="cv-top-btn ${S.inspBrowserOpen !== false ? 'cv-active' : ''}" id="cv-insp-browser-btn" title="Show or hide the Inspiration Browser side panel">${icon('panel', 13)} Browser</button>
    <input class="cv-filter-input" id="cv-f-query" placeholder="Filter canvas cards" title="Filter cards on this board" value="${esc(cvFilters().query || '')}" />
    <div class="cv-wires-split">
      <button type="button" class="cv-top-btn" id="cv-wires-btn" title="Show / hide wires">${icon('link', 13)} <span id="cv-wires-label">All</span></button>
      <button type="button" class="cv-top-btn cv-caret-btn" id="cv-wires-menu-btn" title="Lines mode">${icon('chevD', 11)}</button>
    </div>
    <div class="cv-wires-split">
      <button type="button" class="cv-top-btn" id="cv-tidy-btn" title="Tidy layout">${icon('grid', 13)} Tidy</button>
      <button type="button" class="cv-top-btn cv-caret-btn" id="cv-tidy-menu-btn" title="Tidy mode">${icon('chevD', 11)}</button>
    </div>
    <span class="cv-top-flex"></span>
    <button type="button" class="cv-top-btn" id="cv-local-undo" title="Undo">${icon('undo', 13)}</button>
    <button type="button" class="cv-top-btn" id="cv-fit-btn" title="Fit all nodes (0)">${icon('compass', 14)}</button>
    <button type="button" class="cv-top-btn" id="cv-focus-btn" title="Focus mode">${icon('frame', 13)}</button>
    <button type="button" class="cv-top-btn ${S.inspectorOpen ? 'cv-active' : ''}" id="cv-insp-toggle" title="Toggle Inspector">${icon('panel', 13)} <span>Inspector</span></button>
    <button type="button" class="cv-top-btn cv-icon-only" id="cv-gear-btn" title="Canvas settings">${icon('settings', 14)}</button>
  </div>`;
}

function designBoardFilterBarHtml(ctx) {
  if (ctx.kind === 'inspiration') return inspirationFilterBarHtml(ctx);
  const km = DESIGN_KIND_LABELS[ctx.kind] || 'Design Board';
  return `<div class="cv-filter-bar cv-top-filter-bar" id="cv-filter-bar" data-design-bar="1">
    <span class="cv-tb-scene-lbl" id="cv-tb-scene-lbl" style="font-weight:700">${esc(km)} · ${esc(ctx.title)}</span>
    <span class="cv-tb-count" id="cv-tb-count">0</span>
    <span class="cv-filter-sep"></span>
    <select class="cv-filter-sel" id="cv-design-board-sel" title="Switch board" data-stop-drag="1">${designBoardOptionsHtml(ctx.boardId)}</select>
    <button type="button" class="cv-top-btn" id="cv-design-add-entity" title="Add a Character, Prop or Location bible card node">${icon('users', 13)} Entity card</button>
    <button type="button" class="cv-top-btn" id="cv-design-sketch-btn" title="Draw a sketch and place it on this board">${icon('pen', 13)} Sketch</button>
    ${ctx.kind === 'character' ? `<button type="button" class="cv-top-btn" id="cv-design-3panel-btn" title="Generate a 3-panel character sheet for any character from body and face references, with optional costume and prop images">${icon('users', 13)} 3-Panel Sheet</button>` : ''}
    ${ctx.kind === 'character' ? `<button type="button" class="cv-top-btn" id="cv-design-gnm-btn" title="Open GNM 3D Expression Studio for character expression references">${icon('spark', 13)} GNM Expressions</button>` : ''}
    <button type="button" class="cv-top-btn" id="cv-design-sb-import-btn" title="Import a .storyboarder project folder onto this board">${icon('upload', 13)} Import SB</button>
    <input class="cv-filter-input" id="cv-f-query" placeholder="Search cards" title="Search cards by text or prompt" value="${esc(cvFilters().query || '')}" />
    <div class="cv-wires-split">
      <button type="button" class="cv-top-btn" id="cv-wires-btn" title="Show / hide wires">${icon('link', 13)} <span id="cv-wires-label">All</span></button>
      <button type="button" class="cv-top-btn cv-caret-btn" id="cv-wires-menu-btn" title="Lines mode">${icon('chevD', 11)}</button>
    </div>
    <div class="cv-wires-split">
      <button type="button" class="cv-top-btn" id="cv-tidy-btn" title="Tidy layout">${icon('grid', 13)} Tidy</button>
      <button type="button" class="cv-top-btn cv-caret-btn" id="cv-tidy-menu-btn" title="Tidy mode">${icon('chevD', 11)}</button>
    </div>
    <span class="cv-top-flex"></span>
    <button type="button" class="cv-top-btn" id="cv-local-undo" title="Undo">${icon('undo', 13)}</button>
    <button type="button" class="cv-top-btn" id="cv-fit-btn" title="Fit all nodes (0)">${icon('compass', 14)}</button>
    <button type="button" class="cv-top-btn" id="cv-focus-btn" title="Focus mode">${icon('frame', 13)}</button>
    <button type="button" class="cv-top-btn ${S.inspectorOpen ? 'cv-active' : ''}" id="cv-insp-toggle" title="Toggle Inspector">${icon('panel', 13)} <span>Inspector</span></button>
    <button type="button" class="cv-top-btn cv-icon-only" id="cv-gear-btn" title="Canvas settings">${icon('settings', 14)}</button>
  </div>`;
}

export function openDesignEntityCardModal(presetTab = '') {
  const kindTabMap = { character: 'character', props: 'prop', environment: 'location', prop: 'prop', location: 'location' };
  let tab = kindTabMap[presetTab] || kindTabMap[S.designBoardCtx && S.designBoardCtx.kind] || 'character';
  const renderBody = () => {
    const b = S.bundle || {};
    const list = tab === 'character' ? (b.characters || []).map(x => x.row || x) : tab === 'location' ? (b.locations || []).map(x => x.row || x) : (b.props || []).map(x => x.row || x);
    const el = document.getElementById('cv-design-ent-body');
    if (!el) return;
    el.innerHTML = `
      <div style="display:flex;gap:6px;margin-bottom:10px">
        ${[['character', 'Characters'], ['prop', 'Props'], ['location', 'Locations / Env']].map(([k, l]) => `<button type="button" class="btn sm ${tab === k ? 'primary' : ''}" data-cde-tab="${k}">${l}</button>`).join('')}
      </div>
      <div style="max-height:44vh;overflow-y:auto;display:grid;grid-template-columns:1fr 1fr;gap:6px">
        ${list.length ? list.map(e => `<button type="button" class="btn sm" data-cde-pick="${esc(e.id)}" style="justify-content:flex-start;text-align:left;padding:9px 11px;font-weight:600">${esc(e.name || 'Untitled')}</button>`).join('') : `<div class="muted" style="padding:10px">No entries yet — create them in World &amp; Cast or add text notes first.</div>`}
      </div>`;
    el.querySelectorAll('[data-cde-tab]').forEach(btn => { btn.onclick = () => { tab = btn.dataset.cdeTab; renderBody(); }; });
    el.querySelectorAll('[data-cde-pick]').forEach(btn => {
      btn.onclick = async () => {
        const e = list.find(x => x.id === btn.dataset.cdePick);
        closeModal();
        const nodeKind = tab === 'character' ? 'character_card' : tab === 'location' ? 'location_card' : 'prop_card';
        await createNodeOfKind(nodeKind, viewportCenterWorld(), { refId: btn.dataset.cdePick, title: e ? e.name : '', w: 320, h: 380, edit: false });
        toast(`Placed ${tab} bible card node — wire it into a generator or push designs to it`);
      };
    });
  };
  openModal('Add bible entity node to design canvas', `<div id="cv-design-ent-body"></div>`, `<button class="btn ghost" data-modal-close="1">Cancel</button>`);
  renderBody();
}

function openDesignSketchModal() {
  if (!S.designBoardCtx) return;
  import('./sketch_studio.js').then(m => m.openSketchStudio({
    projectId: S.projectId,
    boardId: S.designBoardCtx.boardId,
    boardTitle: S.designBoardCtx.title,
    prompt: '',
    onSaveToBoard: async (asset, pm) => {
      const wpt = viewportCenterWorld();
      await createNodeOfKind('image_ref', wpt, { refId: asset.asset_path, body: asset.asset_path, title: (pm && pm.title) || 'Sketch', w: 420, h: 285, edit: false });
    },
  })).catch(e => toast(e.message || 'Could not open Sketch Studio', true));
}

function triggerDesignStoryboarderPicker() {
  const cid = S.designBoardCtx && S.designBoardCtx.canvasId;
  if (!cid) return;
  const inp = document.createElement('input');
  inp.type = 'file';
  inp.webkitdirectory = true;
  inp.multiple = true;
  inp.style.display = 'none';
  document.body.appendChild(inp);
  inp.onchange = async () => {
    const files = Array.from(inp.files || []);
    inp.remove();
    if (!files.length) return;
    try {
      const m = await import('./views_boards.js');
      await m.importStoryboarderFilesToCanvas(files, cid);
    } catch (e) { toast(e.message || 'Storyboarder import failed', true, 5000); }
  };
  inp.click();
}

function filterBarHtml() {
  if ((S.tab === 'design' || S.tab === 'inspirations') && S.designBoardCtx) return designBoardFilterBarHtml(S.designBoardCtx);
  const acts = ((S.bundle && S.bundle.acts) || []).map(a => a.row || a);
  const f = cvFilters();
  const jumpRows = sceneJumpRowsOrdered();
  return `<div class="cv-filter-bar cv-top-filter-bar" id="cv-filter-bar">
    <span class="cv-tb-scene-lbl" id="cv-tb-scene-lbl">Scene Canvas</span>
    <span class="cv-tb-count" id="cv-tb-count">0</span>
    <span class="cv-filter-sep"></span>
    <select class="cv-filter-sel" id="cv-f-act" title="Filter by Act">
      <option value="" ${!f.actId ? 'selected' : ''}>All acts</option>
      ${acts.map(a => `<option value="${esc(a.id)}" ${f.actId === a.id ? 'selected' : ''}>${esc(a.title || 'Act')}</option>`).join('')}
    </select>
    <select class="cv-filter-sel" id="cv-f-mode" title="Scene scope">
      <option value="active" ${f.sceneMode === 'active' ? 'selected' : ''}>Current scene</option>
      <option value="act" ${f.sceneMode === 'act' ? 'selected' : ''}>All scenes in act</option>
      <option value="all" ${f.sceneMode === 'all' ? 'selected' : ''}>All scenes in film</option>
      <option value="custom" ${f.sceneMode === 'custom' ? 'selected' : ''}>Custom scenes…</option>
    </select>
    ${f.sceneMode === 'custom' ? `<button type="button" class="cv-top-btn" id="cv-custom-scenes-btn" title="Pick visible scenes">${icon('layers', 12)} <span>${(f.customSceneIds || []).length}</span></button>` : ''}
    <span class="cv-scene-jump" data-stop-drag="1">
      <button type="button" class="cv-top-btn cv-sc-step" id="cv-sc-prev" title="Previous scene">‹</button>
      <select class="cv-filter-sel cv-scene-jump-sel" id="cv-scene-jump-sel" title="Jump to scene on Canvas">
        ${jumpRows.map((s, i) => `<option value="${esc(s.id)}" ${s.id === S.activeSceneId ? 'selected' : ''}>${esc(sceneJumpOptionLabel(s, i))}</option>`).join('')}
      </select>
      <button type="button" class="cv-top-btn cv-sc-step" id="cv-sc-next" title="Next scene">›</button>
    </span>
    <button type="button" class="cv-top-btn" id="cv-jump-story" title="Open active scene in Story">Story</button>
    <button type="button" class="cv-top-btn" id="cv-jump-board" title="Open active scene in Storyboard">Board</button>
    <button type="button" class="cv-top-btn" id="cv-open-manager" title="Open Scene Manager">Scenes</button>
    <span class="cv-scope-cap-note" id="cv-scope-cap-note" style="display:none"></span>
    <select class="cv-filter-sel" id="cv-f-status" title="Shot status filter">
      <option value="" ${!f.shotStatus ? 'selected' : ''}>All statuses</option>
      ${Object.entries(STATUS_META).map(([k, m]) => `<option value="${k}" ${f.shotStatus === k ? 'selected' : ''}>${esc(m.label)}</option>`).join('')}
    </select>
    <select class="cv-filter-sel" id="cv-f-size" title="Shot size filter">
      <option value="" ${!f.sizeFilter ? 'selected' : ''}>All sizes</option>
      ${SIZE_OPTS.map(([v, l]) => `<option value="${esc(v)}" ${f.sizeFilter === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}
    </select>
    <input class="cv-filter-input" id="cv-f-query" placeholder="Search" title="Search cards by text or prompt" value="${esc(f.query || '')}" />
    <span class="cv-filter-sep"></span>
    <div class="cv-wires-split">
      <button type="button" class="cv-top-btn" id="cv-wires-btn" title="Show / hide wires (quick toggle)">${icon('link', 13)} <span id="cv-wires-label">All</span></button>
      <button type="button" class="cv-top-btn cv-caret-btn" id="cv-wires-menu-btn" title="Lines mode: All / Selected / Off">${icon('chevD', 11)}</button>
    </div>
    <div class="cv-wires-split">
      <button type="button" class="cv-top-btn" id="cv-tidy-btn" title="Tidy canvas layout">${icon('grid', 13)} Tidy</button>
      <button type="button" class="cv-top-btn cv-caret-btn" id="cv-tidy-menu-btn" title="Tidy mode">${icon('chevD', 11)}</button>
    </div>
    <span class="cv-top-flex"></span>
    <button type="button" class="cv-top-btn" id="cv-local-undo" title="Undo canvas change">${icon('undo', 13)}</button>
    <button type="button" class="cv-top-btn" id="cv-fit-btn" title="Fit all nodes in view (0)">${icon('compass', 14)}</button>
    <button type="button" class="cv-top-btn" id="cv-recover-media-btn" title="Restore any saved generated images & videos that have no card back onto this canvas">${icon('grid', 13)} <span>Saved media</span></button>
    <button type="button" class="cv-top-btn" id="cv-focus-btn" title="Focus mode (Esc exits)">${icon('frame', 13)}</button>
    <button type="button" class="cv-top-btn ${S.inspectorOpen ? 'cv-active' : ''}" id="cv-insp-toggle" title="Toggle Inspector panel">${icon('panel', 13)} <span>Inspector</span></button>
    <button type="button" class="cv-top-btn cv-icon-only" id="cv-gear-btn" title="Canvas settings">${icon('settings', 14)}</button>
  </div>`;
}

function selToolbarHtml() {
  return `<div class="cv-sel-toolbar" id="cv-sel-toolbar" data-stop-drag="1" style="display:none">
    <span class="cv-sel-count" data-sel-count>0 selected</span>
    <button type="button" class="cv-sel-btn" data-sel-act="group" title="Group selection into a section">${icon('layers', 13)} Group</button>
    <button type="button" class="cv-sel-btn" data-sel-act="tidy" title="Tidy selection">${icon('grid', 13)} Tidy</button>
    <button type="button" class="cv-sel-btn" data-sel-act="color" title="Apply color to notes/sections">${icon('sun', 13)} Color</button>
    <button type="button" class="cv-sel-btn" data-sel-act="lock" title="Lock / Unlock selected">${icon('lock', 13)} Lock</button>
    <button type="button" class="cv-sel-btn" data-sel-act="dup" title="Duplicate selection (Ctrl+D)">${icon('plus', 13)}</button>
    <button type="button" class="cv-sel-btn" data-sel-act="download" title="Download selected media">${icon('download', 13)}</button>
    <span class="cv-tb-sep"></span>
    <button type="button" class="cv-sel-btn danger" data-sel-act="del" title="Delete selected (Del)">${icon('x', 14)}</button>
    <button type="button" class="cv-sel-btn" data-sel-act="clear" title="Clear selection (Esc)">${icon('x', 11)}</button>
  </div>`;
}

function buildShellHtml() {
  return `<div class="canvas-shell flick-canvas-shell cv-shell" id="canvas-shell" data-cv-built="1">
    <canvas id="scene-canvas-el"></canvas>
    <div class="cv-world" id="cv-world"></div>
    <div class="cv-media-layer" id="cv-media-layer"></div>
    <div class="cv-handles-layer" id="cv-handles-layer"></div>
    ${railHtml()}
    ${filterBarHtml()}
    <aside class="flick-insp cv-inspector" id="cv-inspector" style="display:${S.inspectorOpen ? 'flex' : 'none'}"></aside>
    <div class="cv-genpanel" id="cv-genpanel" data-stop-drag="1" style="display:none"></div>
    ${selToolbarHtml()}
    <div class="cv-wire-pill" id="cv-wire-pill" data-stop-drag="1" style="display:none">
      ${icon('link', 13)} <span data-wire-role>Wire</span>
      <button type="button" class="cv-wire-del-btn" data-wire-act="del">Disconnect</button>
      <button type="button" class="cv-tb-btn" data-wire-act="close" title="Deselect wire">×</button>
    </div>
    <div class="cv-pick-banner" id="cv-pick-banner" data-stop-drag="1" style="display:none">
      ${icon('link', 14)} <span data-pick-text></span>
      <button type="button" class="cv-pick-cancel" data-pick-cancel="1">Cancel (Esc)</button>
    </div>
    <div class="cv-settings-pop" id="cv-settings-pop" style="display:none"></div>
    <div class="minimap flick-minimap cv-minimap-br" id="cv-minimap">
      <canvas id="cv-minimap-canvas" width="400" height="260"></canvas>
      <button type="button" class="cv-mm-hide" id="cv-mm-hide" title="Hide minimap">×</button>
    </div>
    <button type="button" class="cv-mm-show" id="cv-mm-show" style="display:none" title="Show minimap">${icon('map', 13)}</button>
    <div class="cv-drop-overlay" id="cv-drop-overlay">
      <div class="cv-drop-card">${icon('image', 30)}<b>Drop files to place on canvas</b><span>Images, videos and audio · multiple files group into a section</span></div>
    </div>
    <div class="cv-upload-status" id="cv-upload-status" style="display:none"></div>
    <div class="cv-pick-drop-hint" id="cv-empty-canvas-hint" style="display:none">Canvas is empty in this view — press <b>T</b> for a Text Note, <b>S</b> for a Section, or <b>0</b> to fit all.</div>
    <input type="file" id="cv-file-input" accept="image/*,video/*,audio/*" multiple style="display:none" />
    <div id="cv-audio-pool-host" style="display:none"></div>
  </div>`;
}

export function applyTheme() {
  const shell = document.getElementById('canvas-shell');
  const p = getPrefs();
  if (!shell) return;
  shell.classList.toggle('cv-theme-dark', p.theme === 'dark');
  shell.classList.toggle('cv-theme-light', p.theme !== 'dark');
  requestCanvasDraw();
}

function updateSelectionClassesFast() {
  for (const [id, el] of CV.domNodes) el.classList.toggle('cv-selected', S.canvasSel.has(id));
}

function updateTopBarMeta() {
  if ((S.tab === 'design' || S.tab === 'inspirations') && S.designBoardCtx) {
    const ctx = S.designBoardCtx;
    const lbl = document.getElementById('cv-tb-scene-lbl');
    if (lbl) { lbl.textContent = `${DESIGN_KIND_LABELS[ctx.kind] || 'Design'} · ${ctx.title}`; lbl.title = ctx.title; }
    const cnt = document.getElementById('cv-tb-count');
    if (cnt) cnt.textContent = `${visibleNodesForRender().length}`;
    const qInp = document.getElementById('cv-f-query');
    const fq = cvFilters().query || '';
    if (qInp && document.activeElement !== qInp && qInp.value !== fq) qInp.value = fq;
    const sel = document.getElementById('cv-design-board-sel');
    if (sel) {
      const list = CV.designBoardsList || [];
      const sig = list.map(b => b.id + b.title).join('|') + '#' + ctx.boardId;
      if (sel.dataset.sig !== sig && document.activeElement !== sel) { sel.innerHTML = designBoardOptionsHtml(ctx.boardId); sel.dataset.sig = sig; }
      if (document.activeElement !== sel && sel.value !== ctx.boardId) sel.value = ctx.boardId;
    }
    syncWiresLabel();
    const emptyHint = document.getElementById('cv-empty-canvas-hint');
    if (emptyHint) emptyHint.style.display = visibleNodesForRender().length === 0 && CV.bundles.length > 0 && !CV._loading ? 'block' : 'none';
    return;
  }
  const f = cvFilters();
  const cur = allSceneRows().find(s => s.id === S.activeSceneId) || visibleSceneRows()[0];
  const lbl = document.getElementById('cv-tb-scene-lbl');
  if (lbl) {
    if (f.sceneMode === 'all') lbl.textContent = 'All scenes';
    else if (f.sceneMode === 'act') lbl.textContent = 'Scene scope: Act';
    else if (f.sceneMode === 'custom') lbl.textContent = `Custom (${f.customSceneIds.length} scenes)`;
    else lbl.textContent = cur ? fmtShortScene(cur) : 'Scene Canvas';
    lbl.title = cur ? cur.heading : 'Scene Canvas';
  }
  const cnt = document.getElementById('cv-tb-count');
  if (cnt) cnt.textContent = `${visibleNodesForRender().length}`;
  const qInp = document.getElementById('cv-f-query');
  if (qInp && document.activeElement !== qInp && qInp.value !== (f.query || '')) qInp.value = f.query || '';

  const jumpRows = sceneJumpRowsOrdered();
  const jumpIdx = jumpRows.findIndex(s => s.id === S.activeSceneId);
  const jumpSel = document.getElementById('cv-scene-jump-sel');
  if (jumpSel && jumpIdx >= 0 && jumpSel.value !== S.activeSceneId) jumpSel.value = S.activeSceneId;
  const prevBtn = document.getElementById('cv-sc-prev');
  if (prevBtn) prevBtn.disabled = jumpIdx <= 0;
  const nextBtn = document.getElementById('cv-sc-next');
  if (nextBtn) nextBtn.disabled = jumpIdx < 0 || jumpIdx >= jumpRows.length - 1;
  const capEl = document.getElementById('cv-scope-cap-note');
  if (capEl) {
    const cap = CV.scopeCap;
    if (cap && cap.total > cap.shown) {
      const txt = `Showing first ${cap.shown} of ${cap.total} scenes — narrow by Act or use Scenes`;
      capEl.textContent = txt;
      capEl.title = txt;
      capEl.style.display = '';
    } else {
      capEl.style.display = 'none';
    }
  }
  syncWiresLabel();

  const emptyHint = document.getElementById('cv-empty-canvas-hint');
  if (emptyHint) {
    const empty = visibleNodesForRender().length === 0 && CV.bundles.length > 0 && !CV._loading;
    emptyHint.style.display = empty ? 'block' : 'none';
  }
}

function syncWiresLabel() {
  const el = document.getElementById('cv-wires-label');
  if (el) el.textContent = S.linesMode === 'all' ? 'Lines: All' : S.linesMode === 'selected' ? 'Selected' : 'Off';
}

function syncAll() {
  syncNodesDom();
  syncInspectorVisibility();
  renderInspector({ force: false });
  syncGenPanel();
  syncSelectionToolbar();
  syncWirePill();
  syncPickBanner();
  positionImagePanel();
  updateTopBarMeta();
  requestCanvasDraw();
}

export async function renderSceneCanvasView(targetHost = null) {
  const host = targetHost || document.getElementById('view');
  if (!host) return;
  bindGlobalListenersOnce();
  const mountKey = S.designBoardCtx ? S.designBoardCtx.boardId : 'scene';

  let shell = document.getElementById('canvas-shell');
  if (shell && !host.contains(shell)) shell = null;
  if (shell && CV.shellEl === shell && shell.dataset.cvBuilt === '1' && (CV.mountedBoardKey || 'scene') === mountKey) {
    // Re-entry while shell still mounted (e.g. force refresh / undo) — keep DOM & camera
    applyTheme();
    await loadCanvasData({ quiet: true, keepCam: true });
    CV._loading = false;
    applyCamera({ noSave: true });
    syncAll();
    await consumePendingCanvasShotLink();
    return;
  }

  // Fresh mount or returning from another tab
  if (CV.shellEl && CV.shellEl !== shell) cleanupMediaPools();
  else if (!shell) cleanupMediaPools();
  CV.domNodes.clear();
  CV.mountedBoardKey = mountKey;
  if (mountKey !== 'scene') { CV.camLoadedFor = ''; CV.bundles = []; rebuildIndex(); }

  if (!S.canvasData || CV.camLoadedFor === '' || !CV.bundles.length || optsFreshFilter()) {
    CV._loading = true;
  }
  host.innerHTML = buildShellHtml();
  shell = document.getElementById('canvas-shell');
  CV.shellEl = shell;
  CV.settingsOpen = false;
  CV.wireDraft = null;
  CV.marquee = null;
  CV.drag = null;

  applyTheme();
  bindShellEvents(shell);
  initNodesLayerEvents(shell);
  const insp = document.getElementById('cv-inspector');
  if (insp) bindInspectorEvents(insp);
  const pop = document.getElementById('cv-settings-pop');
  if (pop) bindSettingsPopover(pop);

  applyCamera({ noSave: true });
  syncAll();

  await loadCanvasData({ quiet: true });
  if (!isCanvasSurfaceTab() || !shell.isConnected) return;
  CV._loading = false;

  // If first time and DB cam wasn't meaningful (0,0 or default), fit nodes into view nicely
  const primary = CV.bundles.find(b => b.scene && b.scene.id === S.activeSceneId) || CV.bundles[0];
  const dbCamUsable = primary && primary.canvas && (primary.canvas.cam_x || primary.canvas.cam_y) && primary.canvas.cam_zoom > 0;
  if (!dbCamUsable && CV._fittedFor !== (primary && primary.canvas.id)) {
    CV._fittedFor = primary && primary.canvas.id;
    const vis = visibleNodesForRender();
    if (vis.length) fitNodes(vis);
    else {
      S.canvasCam.x = -200; S.canvasCam.y = -160; S.canvasCam.zoom = 1;
    }
  }
  applyCamera({ noSave: true });
  syncAll();
  await consumePendingCanvasShotLink();
}

function optsFreshFilter() {
  return false;
}

// ---------------- Geometry helpers for moves, marquee, sections ----------------

function findSectionAtPoint(wx, wy, excludeIds = null, mustUnlocked = true, canvasId = '') {
  let best = null, bestArea = Infinity;
  for (const n of CV.nodes.values()) {
    if (n.kind !== 'section') continue;
    if (canvasId && n.canvas_id !== canvasId) continue;
    if (excludeIds && excludeIds.has(n.id)) continue;
    if (mustUnlocked && Number(n.locked) === 1) continue;
    if (isHiddenByCollapse(n)) continue;
    if (wx >= n.x && wx <= n.x + n.w && wy >= n.y && wy <= n.y + n.h) {
      const area = n.w * n.h;
      if (area < bestArea) { bestArea = area; best = n; }
    }
  }
  return best;
}

function computeMovableMoveSet(selIds) {
  const exp = new Set(selIds);
  // Include descendants of any selected section
  let changed = true;
  while (changed) {
    changed = false;
    for (const n of CV.nodes.values()) {
      if (n.parent_id && exp.has(n.parent_id) && !exp.has(n.id)) { exp.add(n.id); changed = true; }
    }
  }
  // If a node has an ancestor section in set that is locked? Sections in set move; members inside a locked section
  // that is NOT itself moved must not move.
  const out = [];
  for (const id of exp) {
    const n = CV.nodes.get(id);
    if (!n) continue;
    if (n.kind === 'section') { out.push(id); continue; }
    if (Number(n.locked) === 1) continue; // locked node itself stays
    if (isGeomLocked(n, exp)) continue;   // inside an unmoved locked section
    out.push(id);
  }
  return out;
}

function computeMarqueeHits(x0, y0, x1, y1) {
  const minX = Math.min(x0, x1), maxX = Math.max(x0, x1);
  const minY = Math.min(y0, y1), maxY = Math.max(y0, y1);
  const hits = new Set();
  const vis = visibleNodesForRender();
  for (const n of vis) {
    const w = n.w, h = n.kind === 'section' && isSectionCollapsed(n.id) ? 48 : n.h;
    if (n.kind === 'section') {
      if (n.x >= minX && n.x + w <= maxX && n.y >= minY && n.y + h <= maxY) hits.add(n.id);
    } else {
      const cx = n.x + w / 2, cy = n.y + h / 2;
      if (cx >= minX && cx <= maxX && cy >= minY && cy <= maxY) hits.add(n.id);
    }
  }
  return hits;
}

function nodeAtPoint(clientX, clientY, opts = {}) {
  const shell = document.getElementById('canvas-shell');
  if (!shell) return null;
  const r = shell.getBoundingClientRect();
  const cam = S.canvasCam;
  const wx = cam.x + (clientX - r.left) / cam.zoom;
  const wy = cam.y + (clientY - r.top) / cam.zoom;
  const vis = visibleNodesForRender();
  for (let i = vis.length - 1; i >= 0; i--) {
    const n = vis[i];
    if (opts.excludeId && n.id === opts.excludeId) continue;
    if (opts.skipSection && n.kind === 'section') continue;
    if (opts.skipLocked && isGeomLocked(n)) continue;
    const h = n.kind === 'section' && isSectionCollapsed(n.id) ? 48 : n.h;
    if (wx >= n.x && wx <= n.x + n.w && wy >= n.y && wy <= n.y + h) return n;
  }
  return null;
}

function hitWireAt(clientX, clientY) {
  const shell = document.getElementById('canvas-shell');
  if (!shell || !CV._wireHits) return null;
  const r = shell.getBoundingClientRect();
  const x = clientX - r.left, y = clientY - r.top;
  let best = null, bestD = 8;
  for (const wh of CV._wireHits) {
    for (let i = 0; i < wh.pts.length - 1; i++) {
      const p1 = wh.pts[i], p2 = wh.pts[i + 1];
      const dx = p2.x - p1.x, dy = p2.y - p1.y;
      const len2 = dx * dx + dy * dy || 1;
      let t = ((x - p1.x) * dx + (y - p1.y) * dy) / len2;
      t = Math.max(0, Math.min(1, t));
      const d = Math.hypot(x - (p1.x + t * dx), y - (p1.y + t * dy));
      if (d < bestD) { bestD = d; best = wh.id; }
    }
  }
  return best;
}

// ---------------- Core node mutations ----------------

function focusTextareaForNode(id) {
  requestAnimationFrame(() => {
    const el = CV.domNodes.get(id);
    if (!el) return;
    const ta = el.querySelector('.cv-note-ta, .cv-label-ta');
    if (ta) {
      ta.focus({ preventScroll: true });
      try { ta.setSelectionRange(ta.value.length, ta.value.length); } catch {}
    }
  });
}

async function createNodeOfKind(kind, worldPos, opts = {}) {
  const canvasId = opts.canvasId || defaultCanvasId();
  if (!canvasId) { toast('No scene canvas available in current view — switch to Current scene first', true); return null; }
  flushAllNoteSaves();
  const id = opts.id || nodeUid('n');
  let w = opts.w, h = opts.h;
  if (kind === 'section') { w = w || 640; h = h || 420; }
  else if (kind === 'text_label') { w = w || 280; h = h || 64; }
  else if (kind === 'shot_card') { w = w || 320; h = h || 290; }
  else { w = w || 300; h = h || 210; }
  const x = worldPos ? worldPos.x - (opts.center === false ? 0 : w / 2) : viewportCenterWorld().x - w / 2;
  const y = worldPos ? worldPos.y - (opts.center === false ? 0 : h / 2) : viewportCenterWorld().y - h / 2;
  let parentId = opts.parentId !== undefined ? opts.parentId : '';
  if (!parentId && kind !== 'section' && opts.parentId === undefined) {
    const sec = findSectionAtPoint(x + w / 2, y + h / 2, null, true, canvasId);
    if (sec) parentId = sec.id;
  }
  const body = opts.body !== undefined ? opts.body : (kind === 'text_label' ? 'Text' : '');
  const op = {
    op: 'add', id, kind, title: opts.title || '', body,
    x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h), parent_id: parentId,
  };
  if (opts.refId !== undefined) op.ref_id = opts.refId;
  if (opts.color) op.color = opts.color;
  else if (kind === 'section') op.color = PRESET_COLORS[Math.floor(Math.random() * PRESET_COLORS.length)];
  const res = await runBatch(canvasId, [op]).catch(e => { toast(e.message || 'Could not create node', true); return null; });
  if (!res) return null;
  S.canvasSel = new Set([id]);
  syncNodesDom();
  applyCamera({ noSave: true });
  CV.hooks.loadCanvasData && CV.hooks.loadCanvasData({ quiet: true }).then(() => { syncNodesDom(); requestCanvasDraw(); }).catch(() => {});
  if (opts.edit !== false) {
    if (kind === 'section') {
      requestAnimationFrame(() => {
        const el = CV.domNodes.get(id);
        const ti = el && el.querySelector('[data-sec-title]');
        if (ti) { ti.focus({ preventScroll: true }); ti.select(); }
      });
    } else if (kind === 'text_note' || kind === 'text_label') focusTextareaForNode(id);
  }
  return id;
}

function deleteNodes(idsOpt, includeSectionContents = false) {
  const ids = (idsOpt || Array.from(S.canvasSel)).filter(id => CV.nodes.has(id));
  if (!ids.length) {
    if (CV.selectedEdgeId) {
      const e = CV.edgeMap.get(CV.selectedEdgeId);
      if (e) {
        runBatchAndSync(e.canvas_id, [{ op: 'edge_del', id: e.id }], { silentSkip: true }).then(() => {
          CV.selectedEdgeId = ''; syncAll();
        });
        toast('Wire removed');
      }
    }
    return;
  }
  flushAllNoteSaves();
  const opsByCanvas = {};
  const pushOp = (cid, op) => { if (!opsByCanvas[cid]) opsByCanvas[cid] = []; opsByCanvas[cid].push(op); };
  const nonSecIds = [];
  const secIds = [];
  let lockedSkippedCount = 0;

  for (const id of ids) {
    const n = CV.nodes.get(id);
    if (n.kind === 'section') {
      if (includeSectionContents) {
        const desc = Array.from(descendantIds(id));
        // Unlock section so its frame deletes; backend skips still-locked children which we reparent to root after
        pushOp(n.canvas_id, { op: 'update', id, locked: 0 });
        pushOp(n.canvas_id, { op: 'delete', id, node_ids: [id, ...desc] });
        pushOp(n.canvas_id, { op: 'reparent', id, node_ids: [id, ...desc], parent_id: '' });
        // Above reparent on surviving non-deleted ids: backend skips missing deleted ids automatically
      } else {
        const directKids = [];
        for (const ch of CV.nodes.values()) if (ch.parent_id === id) directKids.push(ch.id);
        pushOp(n.canvas_id, { op: 'update', id, locked: 0 });
        if (directKids.length) pushOp(n.canvas_id, { op: 'reparent', id: directKids[0], node_ids: directKids, parent_id: '' });
        pushOp(n.canvas_id, { op: 'delete', id, node_ids: [id] });
      }
      secIds.push(id);
    } else {
      if (isGeomLocked(n) || n.locked) { lockedSkippedCount++; continue; }
      nonSecIds.push(n);
    }
  }

  // Group non-section deletes per canvas into single op (node_ids)
  const byC = {};
  for (const n of nonSecIds) { if (!byC[n.canvas_id]) byC[n.canvas_id] = []; byC[n.canvas_id].push(n.id); }
  for (const [cid, idList] of Object.entries(byC)) {
    // Filter out nodes in locked sections? Backend skips them anyway and reports skipped count — keep unlocked ones to avoid noise
    pushOp(cid, { op: 'delete', id: idList[0] || '', node_ids: idList });
  }

  if (!nonSecIds.length && !secIds.length) {
    syncAll();
    if (lockedSkippedCount) toast(`${lockedSkippedCount} node(s) are locked or inside a locked section — unlock to delete`, true);
    return;
  }
  for (const id of ids) S.canvasSel.delete(id);
  syncAll();
  runBatchesByCanvas(opsByCanvas, { silentSkip: true }).then(() => {
    const delCount = nonSecIds.length + secIds.length;
    if (delCount > 0) toastWithUndo(lockedSkippedCount ? `Deleted ${delCount} item(s) · ${lockedSkippedCount} locked kept` : `Deleted ${delCount} item(s)`);
  });
}

function deleteSectionFrame(secId, withContents) {
  deleteNodes([secId], !!withContents);
}

function duplicateNodes(idsOpt) {
  const baseIds = (idsOpt || Array.from(S.canvasSel)).filter(id => CV.nodes.has(id));
  if (!baseIds.length) return;
  flushAllNoteSaves();
  // Expand with descendants of selected sections so nested structure duplicates cleanly
  const allIds = new Set(baseIds);
  for (const id of baseIds) {
    for (const did of descendantIds(id)) allIds.add(did);
  }
  const idMap = new Map();
  for (const id of allIds) idMap.set(id, nodeUid('n'));
  const opsByCanvas = {};
  const pushOp = (cid, op) => { if (!opsByCanvas[cid]) opsByCanvas[cid] = []; opsByCanvas[cid].push(op); };

  for (const oldId of allIds) {
    const n = CV.nodes.get(oldId);
    if (!n) continue;
    const newParent = n.parent_id && idMap.has(n.parent_id) ? idMap.get(n.parent_id) : (n.parent_id || '');
    const op = {
      op: 'add', id: idMap.get(oldId), kind: n.kind, ref_id: n.ref_id,
      title: n.title || '', body: n.body || '',
      parent_id: newParent, x: Math.round(n.x + 36), y: Math.round(n.y + 36),
      w: Math.round(n.w), h: Math.round(n.h),
    };
    const col = nodeColor(n.id);
    if (col) op.color = col;
    pushOp(n.canvas_id, op);
  }
  // Clone internal wires among duplicated nodes on the same canvas
  for (const e of CV.edges) {
    if (idMap.has(e.src_id) && idMap.has(e.dst_id)) {
      const a = CV.nodes.get(e.src_id), b = CV.nodes.get(e.dst_id);
      if (a && b && a.canvas_id === b.canvas_id) {
        pushOp(a.canvas_id, { op: 'edge_add', id: nodeUid('e'), src_id: idMap.get(e.src_id), dst_id: idMap.get(e.dst_id), role: e.role, label: e.label || '' });
      }
    }
  }
  const newSel = baseIds.map(id => idMap.get(id)).filter(Boolean);
  runBatchesByCanvas(opsByCanvas, { silentSkip: true }).then(async () => {
    await loadCanvasData({ quiet: true }).catch(() => {});
    S.canvasSel = new Set(newSel);
    syncAll();
    toast(`Duplicated ${newSel.length} item(s)`);
  });
}

function applyColorToNodes(nodes, hex) {
  const opsByCanvas = {};
  for (const n of nodes) {
    if (!opsByCanvas[n.canvas_id]) opsByCanvas[n.canvas_id] = [];
    opsByCanvas[n.canvas_id].push({ op: 'update', id: n.id, color: hex });
  }
  runBatchesByCanvas(opsByCanvas, { silentSkip: true });
}

function setLockForNodes(nodes, lockedVal) {
  const opsByCanvas = {};
  for (const n of nodes) {
    if (!opsByCanvas[n.canvas_id]) opsByCanvas[n.canvas_id] = [];
    opsByCanvas[n.canvas_id].push({ op: n.kind === 'section' ? 'section_props' : 'update', id: n.id, locked: lockedVal });
  }
  runBatchesByCanvas(opsByCanvas, { silentSkip: true });
}

function groupSelectionIntoSection() {
  const selIds = Array.from(S.canvasSel).filter(id => CV.nodes.has(id));
  if (!selIds.length) { toast('Select nodes first'); return; }
  // Group per canvas_id so nodes stay on their own scene canvas
  const byCanvas = new Map();
  for (const id of selIds) {
    const n = CV.nodes.get(id);
    // Skip a section if it is already inside a selected section
    byCanvas.set(n.canvas_id, [...(byCanvas.get(n.canvas_id) || []), n]);
  }
  const opsByCanvas = {};
  const newSecIds = [];
  for (const [cid, list] of byCanvas) {
    // Compute bbox over selected nodes (include direct children not already covered)
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const n of list) {
      if (n.x < minX) minX = n.x;
      if (n.y < minY) minY = n.y;
      if (n.x + n.w > maxX) maxX = n.x + n.w;
      if (n.y + n.h > maxY) maxY = n.y + n.h;
    }
    const bx = Math.round(minX - 44), by = Math.round(minY - 72);
    const bw = Math.round(maxX - minX + 88), bh = Math.round(maxY - minY + 116);
    const secId = nodeUid('sec');
    newSecIds.push(secId);
    const title = autoSectionTitle(list);
    const ops = [
      { op: 'add', id: secId, kind: 'section', title, body: '', x: bx, y: by, w: bw, h: bh, color: '#f4d7bf', parent_id: '' },
    ];
    for (const n of list) ops.push({ op: 'reparent', id: n.id, node_ids: [n.id], parent_id: secId });
    opsByCanvas[cid] = ops;
  }
  runBatchesByCanvas(opsByCanvas, { silentSkip: true }).then(async () => {
    await loadCanvasData({ quiet: true }).catch(() => {});
    S.canvasSel = new Set(newSecIds);
    syncAll();
    toast('Grouped selection into section');
  });
}

function autoSectionTitle(list) {
  const kinds = new Set(list.map(n => n.kind));
  if (kinds.size === 1) {
    const k = list[0].kind;
    if (k === 'text_note') return 'Notes';
    if (k === 'image_ref') return 'Reference Images';
    if (k === 'shot_card') return 'Shots';
    if (k === 'gen_frame' || k === 'gen_image') return 'Generated Images';
    if (k === 'gen_video' || k === 'video_ref') return 'Videos';
    if (k === 'character_card') return 'Characters';
    if (k === 'location_card') return 'Locations';
  }
  return 'Section';
}

async function runTidy(mode, nodeIds, opts = {}) {
  const m = mode || getPrefs().tidyMode || 'grid';
  setPref('tidyMode', m);
  const cids = new Set(CV.bundles.map(b => b.canvas && b.canvas.id).filter(Boolean));
  if (!cids.size) return;
  let okCount = 0;
  for (const cid of cids) {
    try {
      await api(`/api/v1/canvases/${encodeURIComponent(cid)}/tidy`, 'POST', { mode: m, node_ids: nodeIds || [] });
      okCount++;
    } catch (e) { toast(e.message || 'Tidy failed', true, 4200); }
  }
  await loadCanvasData({ quiet: true }).catch(() => {});
  syncAll();
  if (opts.fit !== false) {
    const sel = (nodeIds && nodeIds.length) ? (nodeIds || []).map(id => CV.nodes.get(id)).filter(Boolean) : visibleNodesForRender();
    fitNodes(sel);
  }
  if (okCount) toast(nodeIds && nodeIds.length ? `Tidied ${nodeIds.length} selected node(s)` : 'Tidied canvas layout');
}

function undoLocal() { undoCanvasLocal(); }

// ---------------- Upload & placement ----------------

async function refreshAssetsListOnly() {
  try {
    const r = await api(`/api/v1/assets?project_id=${encodeURIComponent(S.projectId)}`);
    reindexAssets((r && r.items) || [], (r && r.folders) || []);
    CV.lastAssetsFetch = Date.now();
  } catch {}
}

function showUploadStatus(text) {
  const el = document.getElementById('cv-upload-status');
  if (!el) return;
  if (!text) { el.style.display = 'none'; return; }
  el.style.display = 'flex';
  el.textContent = text;
}

async function handleFilesUpload(fileList, worldPoint, opts = {}) {
  const files = Array.from(fileList || []).filter(f => f && f.size >= 0);
  if (!files.length) return;
  flushAllNoteSaves();
  const canvasId = opts.canvasId || defaultCanvasId();
  if (!canvasId) { toast('Open a scene canvas before uploading', true); return; }
  // Move to single-scene canvas so batch calls target right canvas
  const b = CV.bundles.find(x => x.canvas && x.canvas.id === canvasId);
  const placed = [];
  const errs = [];
  showUploadStatus(`Uploading 0 of ${files.length}…`);

  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    showUploadStatus(`Uploading ${i + 1} of ${files.length}: ${f.name}`);
    try {
      const b64 = await readFileAsB64(f);
      const mime = f.type || '';
      const kind = mime.startsWith('video/') || /\.(mp4|mov|webm)$/i.test(f.name) ? 'video'
        : mime.startsWith('audio/') || /\.(wav|mp3|m4a|ogg|aac|flac)$/i.test(f.name) ? 'audio' : 'image';
      const asset = await api('/api/v1/assets/upload', 'POST', {
        project_id: S.projectId, filename: f.name, data_b64: b64, kind, folder_id: '',
      });
      const col = i % 3, row = Math.floor(i / 3);
      const startX = (worldPoint ? worldPoint.x : viewportCenterWorld().x) - 170;
      const startY = (worldPoint ? worldPoint.y : viewportCenterWorld().y) - 110;
      const px = startX + col * 400, py = startY + row * 340;
      const localPos = toLocalNodeXY(canvasId, px, py);
      const node = await api('/api/v1/assets/place-on-canvas', 'POST', {
        canvas_id: canvasId, asset_id: asset.id, x: Math.round(localPos.x), y: Math.round(localPos.y), title: f.name,
      });
      placed.push({ node, asset });
    } catch (e) {
      errs.push(`${f.name}: ${e.message || 'upload failed'}`);
    }
  }
  showUploadStatus(null);
  if (errs.length) toast(errs[0], true, 5200);
  if (!placed.length) return;

  await refreshAssetsListOnly();

  // Compute proper aspect-fit card heights and section wrap in ONE batch per canvas
  const nw = placed[0].node.canvas_id || canvasId;
  const nwOff = (CV._sceneMergeOffsets && CV._sceneMergeOffsets.get(nw)) || { dx: 0, dy: 0 };
  const gnAttach = opts.attachToGenId ? CV.nodes.get(opts.attachToGenId) : null;
  const ops = [];
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  let attachImgCount = 0;
  placed.forEach(({ node, asset }) => {
    const live = CV.nodes.get(node.id) || Object.assign({}, node, { x: Number(node.x || 0) + Number(nwOff.dx || 0), y: Number(node.y || 0) + Number(nwOff.dy || 0) });
    let w = live.w || 360, h = live.h || 260;
    if (asset.kind === 'audio') { w = 380; h = 150; }
    else {
      const aw = asset.width || 16, ah = asset.height || 9;
      const mediaH = Math.max(120, Math.min(440, Math.round(w * (ah / aw))));
      w = 360; h = mediaH + 96;
    }
    if (gnAttach && asset.kind === 'image') {
      const idx = attachImgCount++;
      const ax = Math.round(gnAttach.x - 430 - Math.floor(idx / 2) * 420);
      const ay = Math.round(gnAttach.y + (idx % 2) * 310);
      ops.push({ op: 'update', id: live.id, w, h, x: ax, y: ay });
      ops.push({ op: 'edge_add', src_id: live.id, dst_id: gnAttach.id, role: 'identity' });
      return;
    }
    if (live.x < minX) minX = live.x;
    if (live.y < minY) minY = live.y;
    if (live.x + w > maxX) maxX = live.x + w;
    if (live.y + h > maxY) maxY = live.y + h;
    ops.push({ op: 'update', id: live.id, w, h, x: live.x, y: live.y });
  });

  const newIds = placed.map(p => p.node.id);
  if (gnAttach) {
    S.canvasSel = new Set(newIds);
  } else if (placed.length >= 2) {
    const secId = nodeUid('sec');
    const allImages = placed.every(p => p.asset.kind === 'image');
    const secTitle = allImages ? 'Reference Images' : 'Uploaded Media';
    ops.push({ op: 'add', id: secId, kind: 'section', title: secTitle, x: Math.round(minX - 40), y: Math.round(minY - 68), w: Math.round(maxX - minX + 80), h: Math.round(maxY - minY + 108), color: '#f4d7bf' });
    for (const id of newIds) ops.push({ op: 'reparent', id, node_ids: [id], parent_id: secId });
    S.canvasSel = new Set([secId]);
  } else {
    S.canvasSel = new Set(newIds);
  }

  await runBatch(nw, ops).catch(e => toast(e.message, true));
  await loadCanvasData({ quiet: true }).catch(() => {});
  if (opts.afterAsset && placed.length) {
    const anchor = CV.nodes.get(opts.afterAsset);
    let dstNode = anchor;
    if (anchor && anchor.kind === 'text_note') {
      const pe = CV.edges.find(ed => ed.src_id === anchor.id && ed.role === 'prompt');
      dstNode = pe ? CV.nodes.get(pe.dst_id) : null;
    }
    const firstNodeId = (CV.nodes.get(placed[0].node.id) || placed[0].node).id;
    if (dstNode && dstNode.canvas_id === canvasId) {
      await api(`/api/v1/canvases/${encodeURIComponent(canvasId)}/edges`, 'POST', { src_id: firstNodeId, dst_id: dstNode.id, role: 'identity' }).catch(() => {});
      await loadCanvasData({ quiet: true }).catch(() => {});
    }
  }
  syncAll();
  if (gnAttach) {
    if (isImagePanelOpen() && imagePanelAnchorId() === gnAttach.id) syncImagePanelWiredRefs();
    toast(`Uploaded & inserted ${attachImgCount} reference image(s) into generation card`);
  } else {
    toast(`Placed ${placed.length} item(s) on canvas`);
  }
}

function triggerUploadPicker(opts = {}) {
  const inp = document.getElementById('cv-file-input');
  if (!inp) return;
  CV._uploadPickerOpts = opts;
  inp.click();
}

// ---------------- Node & selection actions for shell delegation ----------------

function startInlineRename(n, btnEl) {
  const tb = btnEl && btnEl.closest('.cv-topbar-node');
  if (!tb) { toast(n.title || nodeDisplayTitle(n)); return; }
  const titleBtn = tb.querySelector('.cv-tb-title-btn');
  if (!titleBtn || tb.querySelector('.cv-rename-input')) return;
  const inp = document.createElement('input');
  inp.type = 'text';
  inp.className = 'cv-rename-input';
  inp.dataset.nodeTitleInp = n.id;
  inp.value = n.title || nodeDisplayTitle(n);
  titleBtn.replaceWith(inp);
  inp.focus({ preventScroll: true });
  inp.select();
  inp.addEventListener('blur', () => {
    // Re-render card header back to label after commit
    setTimeout(() => { const el = CV.domNodes.get(n.id); if (el) { el.dataset.sig = ''; syncNodesDom(); } }, 80);
  }, { once: true });
}

function findTextNoteSelection() {
  for (const id of S.canvasSel) {
    const n = CV.nodes.get(id);
    if (n && n.kind === 'text_note' && n.id !== CV._menuSrcNodeId) return n;
  }
  return null;
}

async function deletePromptEdgeById(eid) {
  if (!eid) return;
  const ed = CV.edgeMap.get(eid);
  if (ed) await runBatchAndSync(ed.canvas_id, [{ op: 'edge_del', id: eid }], { silentSkip: true });
  else {
    try { await api(`/api/v1/canvas-edges/${encodeURIComponent(eid)}`, 'DELETE'); } catch (e) { toast(e.message, true); }
  }
  CV.selectedEdgeId = '';
  syncAll();
  scheduleEnhPreview();
}

async function refreshCanvasViewNow() {
  try { if (window.__appActions && window.__appActions.triggerPoll) window.__appActions.triggerPoll(); } catch {}
  await loadCanvasData({ quiet: true }).catch(() => {});
  syncAll();
}

function rawSourceAssetPath(n) {
  const t = takeForNode(n);
  if (t && t.asset_path) return t.asset_path;
  if (n && n.ref_id && CV.assetsById && CV.assetsById.get(n.ref_id)) {
    const a = CV.assetsById.get(n.ref_id);
    if (a.asset_path) return a.asset_path;
  }
  if (n && n.ref_id && (n.ref_id.startsWith('/media/') || n.ref_id.startsWith('data/'))) return n.ref_id;
  if (n && n.body && (n.body.startsWith('/media/') || n.body.startsWith('data/'))) return n.body;
  return imageUrlForNode(n) || '';
}

function wanUnavailableReasonText() {
  const st = S.settings || {};
  if (st.has_runpod === false) return 'Set RunPod API key in Settings';
  if (!st.runpod_vid_ep) return 'Set RunPod video endpoint (runpod_vid_ep) in Settings';
  return 'Key / video endpoint not configured in Settings';
}

function podVideoTermsTarget(modelId) {
  return (modelId === 'h3-pod-video-fast' || modelId === 'h3-pod-ref-video') ? 'h3-pod-video' : modelId;
}

function extractFrameAtTimeMs(n, timeMs) {
  if (!n) return Promise.resolve(false);
  const t = takeForNode(n);
  let raw = (t && t.asset_path) || '';
  if (!raw && n.ref_id && CV.assetsById && CV.assetsById.get(n.ref_id)) raw = CV.assetsById.get(n.ref_id).asset_path || '';
  if (!raw && isMediaishLocal(n.ref_id)) raw = n.ref_id;
  if (!raw && isMediaishLocal(n.body)) raw = n.body;
  const src = mediaUrl(raw || resolveVideoSrc(n));
  if (!src.startsWith('/media/')) {
    toast('Extract Frame needs a local video on this machine', true, 4500);
    return Promise.resolve(false);
  }
  const ms = Math.max(0, Math.round(Number(timeMs) || 0));
  return (async () => {
    try {
      const res = await api('/api/v1/extract-frame', 'POST', {
        project_id: S.projectId, source_url: src, video_node_id: n.id,
        canvas_id: n.canvas_id, position: 'at', time_ms: ms,
      });
      if (res && res.asset) {
        if (!CV.assets.some(a => a && a.id === res.asset.id)) CV.assets.push(res.asset);
        reindexAssets(CV.assets);
      }
      await loadCanvasData({ quiet: true }).catch(() => {});
      if (res && res.node) CV.highlight = { nodeId: res.node.id, until: Date.now() + 2400 };
      syncAll();
      setTimeout(() => { if (CV.hooks.draw) CV.hooks.draw(); }, 2300);
      toast(`Extracted frame at ${(ms / 1000).toFixed(2)}s added to canvas`);
      return true;
    } catch (e) {
      toast(e.message || 'Frame extraction failed', true, 5000);
      return false;
    }
  })();
}

function isMediaishLocal(s) {
  return typeof s === 'string' && (s.startsWith('/media/') || s.startsWith('data/media/') || /^https?:\/\//.test(s));
}

function animateMenuForNode(n, x, y) {
  const isVidSrc = n.kind === 'video_ref' || n.kind === 'gen_video';
  const doStage = async (modelId, provider) => {
    const mi = modelInfo(modelId);
    if (mi && !mi.available) { toast(`${mi.label}: ${modelId === 'wan22-i2v' ? wanUnavailableReasonText() : 'unavailable — check Settings'}`, true, 4600); return; }
    if (provider === 'runpod_pod' && !(await ensurePodTermsForModel(podVideoTermsTarget(modelId)))) return;
    const prompt = nodePrompt(n) || 'Smooth natural subject motion, gentle camera movement';
    const srcPath = rawSourceAssetPath(n);
    const item = {
      kind: 'video', scene_id: n.scene_id || S.activeSceneId || '', shot_id: (takeForNode(n) && takeForNode(n).shot_id) || (n.kind === 'shot_card' ? n.ref_id : '') || '',
      prompt, motion_prompt: prompt, model: modelId, provider,
      place_node: true, place_anchor_id: n.id,
      source_take_id: (takeForNode(n) && takeForNode(n).id) || '',
      source_node_id: n.id, start_ref_path: srcPath,
      duration_s: 5, resolution: 'preview', format: 'mp4',
      aspect_ratio: (S.bundle && S.bundle.project && S.bundle.project.aspect_ratio) || '16:9',
      generate_audio: modelId === 'h3-pod-video' || modelId === 'h3-pod-video-fast',
      seed: -1,
    };
    if (modelId === 'wan22-i2v' && isVidSrc) item.start_ref_path = srcPath;
    await stageItems([item]);
  };
  const h3M = modelInfo('h3-pod-video');
  const h3Ok = !!(h3M && h3M.available);
  const h3fM = modelInfo('h3-pod-video-fast');
  const h3fOk = !!(h3fM && h3fM.available);
  const ltxM = modelInfo('ltx-pod-video');
  const ltxOk = !!(ltxM && ltxM.available);
  const wanOk = modelAvailableFor('wan22-i2v');
  const h3Est = formatMoneyMicros(estimateVideoUnitMicros('h3-pod-video', { durationS: 5, resolution: 'preview' }));
  const h3fEst = formatMoneyMicros(estimateVideoUnitMicros('h3-pod-video-fast', { durationS: 5, resolution: 'preview' }));
  const hrRate = formatMoneyMicros((h3M && h3M.pod_hourly_rate_micros) || S.podHourlyRateMicros || 1090000);
  showExtMenu(x, y, [
    { label: 'Generate Video…', icon: PLAY_TRI_IC, subtitle: 'Frame to Video & Omni Reference settings panel', action: () => openVideoPanelForNode(n.id).catch(err => toast(err.message || 'Could not open video panel', true)) },
    { divider: true },
    { label: 'MiniMax H3 Video on Pod (with sound)', icon: 'video', subtitle: h3Ok ? `~${h3Est} est. · ${hrRate}/hr pod · 4–15s` : 'Needs RunPod API key & Pod enabled', disabled: !h3Ok, action: () => doStage('h3-pod-video', 'runpod_pod') },
    { label: 'MiniMax H3 Video Fast (4-step Pod)', icon: 'video', subtitle: h3fOk ? `Faster preview · sound on · ~${h3fEst} est.` : 'Needs RunPod API key & Pod enabled', disabled: !h3fOk, action: () => doStage('h3-pod-video-fast', 'runpod_pod') },
    { label: 'LTX 2.5 Video on Pod', icon: 'spark', subtitle: ltxOk ? 'Sound toggleable · negative prompt · up to 20s' : 'Needs RunPod key + HF token (LTX 2.5)', disabled: !ltxOk, action: () => doStage('ltx-pod-video', 'runpod_pod') },
    { label: 'Studio Motion Clip — Free · local silent', icon: 'video', subtitle: 'Offline MP4 on this machine · $0', action: () => doStage('studio_animatic', 'local') },
    { label: 'Wan 2.2 I2V (RunPod serverless)', icon: 'spark', subtitle: wanOk ? '~5s (81-frame) cap, silent · serverless billing' : wanUnavailableReasonText(), disabled: !wanOk, action: () => doStage('wan22-i2v', 'runpod') },
    { divider: true },
    { label: 'Motion prompt guide…', icon: 'spark', action: () => openVideoGuide('frame') },
  ]);
}

function modelAvailableFor(id) {
  const m = modelInfo(id);
  return m ? !!m.available : false;
}

function extractMenuItems(n) {
  const runEx = async (pos) => {
    closeExtMenus();
    await extractFrameFromNode(n, pos);
  };
  const threeBtnRow = `<div class="cv-extract-row">
    <span class="cv-extract-lbl">${icon('image', 14)} <span>Extract Frame</span></span>
    <div class="cv-extract-btns">
      <button type="button" class="cv-ex-btn" data-ex-pos="first" title="Extract first frame">${svgIconRaw('<path d="M6 5v14M19 6l-7 6 7 6"/>', 14)}</button>
      <button type="button" class="cv-ex-btn" data-ex-pos="at" title="Extract frame at current playhead">${svgIconRaw('<path d="M12 4v12M7 11l5 5 5-5M5 20h14"/>', 14)}</button>
      <button type="button" class="cv-ex-btn" data-ex-pos="last" title="Extract last frame">${svgIconRaw('<path d="M18 5v14M5 6l7 6-7 6"/>', 14)}</button>
    </div>
  </div>`;
  const items = [
    {
      rowHtml: threeBtnRow,
      bind: (el) => {
        el.querySelectorAll('[data-ex-pos]').forEach(b => {
          b.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); runEx(b.dataset.exPos); });
        });
      },
    },
    { label: 'First frame', icon: 'film', hint: '|←', action: () => runEx('first') },
    { label: 'Frame at current playhead', icon: 'frame', hint: '↓', action: () => runEx('at') },
    { label: 'Last frame', icon: 'film', hint: '→|', action: () => runEx('last') },
  ];
  return items;
}

function wireRefFromMenuOrPick(n, ev) {
  // Arm click-to-target wiring from this node (also supports drag from its right port)
  CV.pickRef = { dir: 'out', srcId: n.id, role: null };
  CV.wireDraft = { srcId: n.id, x: n.x + n.w, y: n.y + n.h / 2 };
  CV.wireSticky = true;
  syncPickBanner();
  requestCanvasDraw();
  toast('Click a target card to wire, or press Esc to cancel');
}

async function handleNodeAction(act, n, btnEl, ev) {
  if (n.kind !== 'section' || act.startsWith('sec-')) {
    // continue for non-section actions and section-* on section
  }
  if (!n) return;
  switch (act) {
    case 'del': deleteNodes([n.id]); break;
    case 'open-3d-stage': openStageSceneEditor(n.ref_id); break;
    case 'dup': duplicateNodes(n && S.canvasSel.has(n.id) && S.canvasSel.size > 1 ? undefined : [n.id]); break;
    case 'download': downloadNodeAsset(n); break;
    case 'fullscreen': openNodeFullscreen(n); break;
    case 'rename': startInlineRename(n, btnEl); break;
    case 'copy-prompt': copyText(nodePrompt(n), 'Prompt copied'); break;
    case 'toggle-prompt':
      if (CV.expandedPrompts.has(n.id)) CV.expandedPrompts.delete(n.id); else CV.expandedPrompts.add(n.id);
      syncNodesDom();
      syncMediaPositions();
      requestCanvasDraw();
      break;
    case 'run-gen': {
      const gid = btnEl.dataset.gid || (genForNode(n) && genForNode(n).id) || '';
      const gRun = gid ? (CV.gensById.get(gid) || genForNode(n)) : genForNode(n);
      if (gRun && gRun.status === 'staged' && !String(gRun.prompt || '').trim() && (n.kind === 'gen_frame' || n.kind === 'gen_image' || n.kind === 'image_ref')) {
        openImagePanel({ nodeId: n.id, genId: gRun.id });
      } else if (gid) {
        const gModel = (gRun && gRun.model) || '';
        if ((gModel === 'h3-pod-video-fast' || gModel === 'h3-pod-ref-video') && !(await ensurePodTermsForModel('h3-pod-video'))) break;
        await runGenById(gid);
      } else await retryNodeGen(n);
      break;
    }
    case 'favorite': {
      const isFav = Number(extraFor(n.id).favorite || 0) === 1;
      await runBatchAndSync(n.canvas_id, [{ op: 'update', id: n.id, favorite: isFav ? 0 : 1 }], { silentSkip: true });
      await loadCanvasData({ quiet: true });
      syncAll();
      break;
    }
    case 'folder': showFolderMenuForNode(n, btnEl); break;
    case 'open-img-panel': await openSmartSettingsForNode(n); break;
    case 'open-video-panel': openVideoPanelForNode(n.id).catch(err => toast(err.message || 'Could not open video settings', true)); break;
    case 'mark-shot': openVideoMarkAsShot(n, takeForNode(n)); break;
    case 'cancel-gen': {
      const gid = btnEl.dataset.gid;
      if (!gid) break;
      try {
        await api(`/api/v1/generations/${encodeURIComponent(gid)}/cancel`, 'POST');
        toast('Generation cancelled');
        await loadCanvasData({ quiet: true });
        syncAll();
      } catch (e) { toast(e.message || 'Cancel failed', true); }
      break;
    }
    case 'retry': await retryNodeGen(n); break;
    case 'retry-no-audio': await retryVideoGenNoAudio(n); break;
    case 'compare-takes': openCompareForVariants(n); break;
    case 'animate': {
      const r = btnEl.getBoundingClientRect();
      animateMenuForNode(n, r.left, r.bottom + 4);
      break;
    }
    case 'wire-ref': wireRefFromMenuOrPick(n, ev); break;
    case 'extract-menu': {
      const r = btnEl.getBoundingClientRect();
      showExtMenu(r.left, r.bottom + 4, extractMenuItems(n));
      break;
    }
    case 'aud-toggle': toggleAudioNode(n.id); break;
    case 'note-color':
    case 'sec-color': {
      const r = (btnEl || CV.domNodes.get(n.id) || { getBoundingClientRect: () => ({ left: 100, top: 100, right: 180, bottom: 140, width: 80, height: 40 }) }).getBoundingClientRect();
      const cur = nodeColor(n.id) || (n.kind === 'text_note' ? '#f4d7bf' : '#f4d7bf');
      openColorRowAt({ left: r.left, top: r.bottom, width: r.width, height: 20 }, cur, hex => {
        runBatchAndSync(n.canvas_id, [{ op: n.kind === 'section' ? 'section_props' : 'update', id: n.id, color: hex }], { silentSkip: true });
      });
      break;
    }
    case 'link-note': {
      // Offer instant link to staged/visible generation nodes on the same canvas, or click-pick
      const sameCv = Array.from(CV.nodes.values()).filter(x =>
        x.id !== n.id && x.canvas_id === n.canvas_id && (x.kind === 'gen_frame' || x.kind === 'gen_video' || x.kind === 'gen_image'));
      const items = [];
      const linkedIds = new Set(CV.edges.filter(e => e.src_id === n.id && e.role === 'prompt').map(e => e.dst_id));
      if (sameCv.length) {
        items.push({ label: 'Link prompt wire to generation…', disabled: true });
        for (const t of sameCv.slice(0, 14)) {
          items.push({
            label: nodeDisplayTitle(t).slice(0, 36),
            subtitle: `${t.kind.replace('_', ' ')}${linkedIds.has(t.id) ? ' · linked' : ''}`,
            icon: 'link',
            action: async () => {
              try {
                await api(`/api/v1/canvases/${encodeURIComponent(n.canvas_id)}/edges`, 'POST', { src_id: n.id, dst_id: t.id, role: 'prompt', label: '' });
                toast('Prompt wire connected — note edits now sync');
                await loadCanvasData({ quiet: true });
                syncAll();
                openGenPanelFor(n.id, t.kind === 'gen_video' ? 'video' : 'frame');
              } catch (err) { toast(err.message || 'Could not connect wire', true, 4200); }
            },
          });
        }
        items.push({ divider: true });
      }
      items.push({ label: 'Click target node on canvas…', icon: 'compass', action: () => { CV.pickRef = { dir: 'out', srcId: n.id, role: 'prompt' }; syncPickBanner(); } });
      const r = (btnEl || CV.domNodes.get(n.id)).getBoundingClientRect();
      showExtMenu(r.right + 4, r.bottom - 80, items);
      break;
    }
    case 'open-gen-panel':
      openGenPanelFor(n.id, 'frame');
      break;
    case 'gen-img':
      openGenPanelFor(n.id, 'frame');
      break;
    case 'gen-vid':
      openVideoPanelForNode(n.id).catch(err => toast(err.message || 'Could not open video panel', true));
      break;
    case 'edit-merge':
      openEditMergeModal(n);
      break;
    case 'disconnect-prompt':
      await deletePromptEdgeById(btnEl.dataset.eid);
      break;
    case 'sec-collapse':
      await runBatchAndSync(n.canvas_id, [{ op: 'section_props', id: n.id, collapsed: isSectionCollapsed(n.id) ? 0 : 1 }], { silentSkip: true });
      break;
    case 'sec-lock':
      await runBatchAndSync(n.canvas_id, [{ op: 'section_props', id: n.id, locked: n.locked ? 0 : 1 }], { silentSkip: true });
      break;
    case 'sec-del':
      deleteSectionFrame(n.id, false);
      break;
    default:
      break;
  }
}

// ---------------- Context menus ----------------

function colorSubmenuItems(nodes) {
  const first = nodes[0];
  const curCol = first ? nodeColor(first.id) : '';
  const swatches = `<div class="cv-quick-swatches">${PRESET_COLORS.map(c => `<button type="button" class="cv-qs-dot" data-qcol="${c}" style="background:${c}" title="${c}"></button>`).join('')}</div>`;
  return [
    {
      rowHtml: swatches,
      bind: (el) => {
        el.querySelectorAll('[data-qcol]').forEach(b => {
          b.addEventListener('click', e => {
            e.preventDefault(); e.stopPropagation();
            closeExtMenus();
            applyColorToNodes(nodes, b.dataset.qcol);
          });
        });
      },
    },
    {
      label: 'Custom color…', icon: 'sun', action: () => {
        const anchorN = nodes[0];
        const el = anchorN && CV.domNodes.get(anchorN.id);
        const r = el ? el.getBoundingClientRect() : { left: 200, top: 200, width: 80, height: 40 };
        openColorRowAt({ left: r.left, top: r.bottom, width: r.width, height: 20 }, curCol || '#f4d7bf', hex => applyColorToNodes(nodes, hex));
      },
    },
  ];
}

async function wireNoteToExistingPrompt(noteNode, refNode) {
  // Wire refNode -> note's linked generation as identity reference (if linked), else append prompt mention
  const pe = CV.edges.find(e => e.src_id === noteNode.id && e.role === 'prompt');
  if (pe) {
    const target = CV.nodes.get(pe.dst_id);
    if (target && target.canvas_id === refNode.canvas_id) {
      try {
        await api(`/api/v1/canvases/${encodeURIComponent(refNode.canvas_id)}/edges`, 'POST', { src_id: refNode.id, dst_id: target.id, role: 'identity', label: '' });
        toast('Reference wired into linked generation');
        await loadCanvasData({ quiet: true }); syncAll();
        return;
      } catch (e) {
        // Fall through to appending prompt text
      }
    }
  }
  const refText = nodePrompt(refNode) || nodeDisplayTitle(refNode);
  const addition = `[Ref: ${nodeDisplayTitle(refNode).slice(0, 32)}] ${refText}`.slice(0, 300);
  const newBody = (noteNode.body ? noteNode.body.trimEnd() + '\n' : '') + addition;
  await runBatchAndSync(noteNode.canvas_id, [{ op: 'update', id: noteNode.id, body: newBody }], { silentSkip: true });
  toast(`Added reference to note prompt`);
}

async function stripSoundOnNode(n, t) {
  const assetPath = resolveVideoSrc(n);
  if (!assetPath && !(t && t.id)) { toast('No local video on this card to strip sound from', true); return; }
  try {
    await api('/api/v1/video/strip-sound', 'POST', {
      project_id: S.projectId, take_id: t && t.asset_path ? t.id : '', asset_path: assetPath || '',
      canvas_id: n.canvas_id || '', scene_id: n.scene_id || '', near_node_id: n.id,
    });
    toast('Sound stripped into new clip');
    await refreshCanvasViewNow();
  } catch (e) { toast(e.message || 'Strip sound failed', true, 5200); }
}

async function toGifOnNode(n, t) {
  const assetPath = resolveVideoSrc(n);
  if (!assetPath && !(t && t.id)) { toast('No video on this card to convert to GIF', true); return; }
  try {
    const res = await api('/api/v1/video/to-gif', 'POST', {
      project_id: S.projectId, take_id: t && t.asset_path ? t.id : '', asset_path: assetPath || '',
      fps: 12, width_px: 640, canvas_id: n.canvas_id || '', scene_id: n.scene_id || '', near_node_id: n.id,
    });
    toast('Converting to GIF locally (12 fps, 640px wide)…');
    import('./video_actions.js').then(m => {
      if (m.startMediaJobsWatcher) m.startMediaJobsWatcher({
        projectId: S.projectId, jobId: res && res.job_id,
        onRefresh: () => refreshCanvasViewNow(), onJobDone: () => refreshCanvasViewNow(),
      });
      if (m.pollMediaJobs) m.pollMediaJobs({ projectId: S.projectId }).catch(() => {});
    }).catch(() => {});
    await refreshCanvasViewNow();
  } catch (e) { toast(e.message || 'GIF conversion failed', true, 5200); }
}

async function addVideoToTimelineAction(n, t) {
  const assetPath = resolveVideoSrc(n);
  try {
    await api('/api/v1/media/add-to-timeline', 'POST', {
      project_id: S.projectId, take_id: t && t.asset_path ? t.id : '', asset_path: assetPath || '',
      kind: 'video', track: 'main', start_ms: -1, title: n.title || 'Video',
    });
    toast('Added video to Main timeline');
  } catch (e) { toast(e.message || 'Could not add video to timeline', true, 5000); }
}

function updateShotViewLocalCache(updated, shotId) {
  if (!updated || !shotId) return null;
  const prev = CV.shots.get(shotId) || null;
  const nextSv = updated.row ? updated : (prev ? Object.assign({}, prev, { row: Object.assign({}, prev.row || prev, updated) }) : null);
  if (!nextSv) return null;
  CV.shots.set(shotId, nextSv);
  for (const b of CV.bundles || []) {
    const list = (b.data && b.data.shots) || [];
    const idx = list.findIndex(x => x && (x.row || x).id === shotId);
    if (idx >= 0) list[idx] = nextSv;
  }
  if (Array.isArray(S.sbShots)) {
    const s = S.sbShots.find(x => x && x.row && x.row.id === shotId);
    if (s) { const oldRow = s.row; Object.assign(s, nextSv); s.row = Object.assign({}, oldRow, nextSv.row); }
  }
  return nextSv;
}

async function handleShotCardQuickAction(act, shotId, nodeId) {
  if (!shotId) { toast('This shot card has no shot ID', true); return; }
  const n = CV.nodes.get(nodeId || '') || Array.from(CV.nodes.values()).find(x => x.kind === 'shot_card' && x.ref_id === shotId) || null;
  const sv = CV.shots.get(shotId) || null;
  const r = sv ? (sv.row || sv) : null;
  const sceneId = (r && r.scene_id) || (n && n.scene_id) || S.activeSceneId || '';
  try {
    if (act === 'frame' || act === 'video') {
      const m = await import('./sb_stage.js');
      const title = act === 'video' ? 'Generate video for shot' : 'Generate frame for shot';
      await m.stageItemsModal([{ kind: act, shot_id: shotId, scene_id: sceneId }], title);
    } else if (act === 'takes') {
      const m = await import('./views_storyboard.js');
      await m.openTakesModal(shotId);
    } else if (act === 'details') {
      const m = await import('./views_storyboard.js');
      await m.openShotDetailsModal(shotId);
    }
  } catch (err) { toast((err && err.message) || 'Could not open shot action', true, 4800); }
}

async function useTakeInShotDirect(shotId, t, kind) {
  if (!shotId || !t || !t.id) return;
  try {
    const updated = await api(`/api/v1/shots/${encodeURIComponent(shotId)}/select-take`, 'POST', { kind, take_id: t.id, lock: true, reassign: false });
    updateShotViewLocalCache(updated, shotId);
    for (const ct of CV.takes.values()) {
      if (ct && ct.shot_id === shotId && (kind === 'video' ? ct.kind === 'video' : ct.kind !== 'video')) ct.in_use = ct.id === t.id ? 1 : 0;
    }
    t.in_use = 1;
    S.sbLoadedOnce = false;
    await loadCanvasData({ quiet: true });
    syncAll();
    toast(`Take selected in shot and locked`);
  } catch (err) { toast((err && err.message) || 'Could not select take in shot', true, 5200); }
}

function takeShotContextMenuItems(n, t, isVid) {
  if (!n || !t || t._synth || !t.id || (n.kind !== 'gen_frame' && n.kind !== 'gen_video')) return [];
  const kind = isVid || t.kind === 'video' ? 'video' : 'frame';
  const sid = t.shot_id || '';
  const items = [];
  if (sid) {
    const sv = CV.shots.get(sid) || null;
    const r = sv ? (sv.row || sv) : null;
    const shotLabel = r && r.shot_number !== undefined && r.shot_number !== '' ? `Shot ${r.shot_number}` : 'shot';
    const ptr = r ? (kind === 'video' ? (r.video_take_id || '') : (r.frame_take_id || '')) : '';
    const alreadySel = ptr ? ptr === t.id : !!(t.in_use === 1 || t.in_use === true);
    items.push({
      label: `Use take in ${shotLabel}`, icon: 'check', active: alreadySel, disabled: alreadySel,
      subtitle: alreadySel ? 'Already selected in this shot' : 'Select & lock on this shot (also syncs timeline)',
      action: () => useTakeInShotDirect(sid, t, kind),
    });
  }
  if (kind === 'video') {
    items.push({
      label: 'Mark as shot…', icon: 'board',
      subtitle: 'Select a scene from the list and add this video as a new or existing shot',
      action: () => openVideoMarkAsShot(n, t),
    });
  } else {
    items.push({
      label: sid ? 'Use in another shot…' : 'Attach to shot…', icon: 'link',
      subtitle: 'Pick from every shot in the project — links this take in place',
      action: () => attachCanvasItemToShot({ nodeId: n.id, takeId: t.id, isVideo: false }),
    });
  }
  if (sid) {
    const sv = CV.shots.get(sid) || null;
    const r = sv ? (sv.row || sv) : null;
    const shotSceneId = (r && r.scene_id) || n.scene_id || S.activeSceneId || '';
    items.push({ label: 'Open in Shot (Takes)…', icon: 'film', action: () => openShotTakesSafe(sid) });
    items.push({
      label: 'Open Shot in Storyboard', icon: 'board',
      action: () => { import('./scene_links.js').then(m => m.openSceneInStoryboard(shotSceneId, sid)).catch(e => toast(e.message || 'Could not open Storyboard', true)); },
    });
    items.push({
      label: 'Show Shot Card', icon: 'compass',
      action: () => {
        const scn = Array.from(CV.nodes.values()).find(x => x.kind === 'shot_card' && x.ref_id === sid);
        if (scn) { focusNodeById(scn.id, true); syncAll(); }
        else toast('Shot card is not on the current canvas — add it with + → Shot card…', true, 4200);
      },
    });
    items.push({
      label: 'Detach from Shot', icon: 'x', subtitle: 'Keep the take card; unlink it from this shot',
      action: async () => {
        try {
          await api(`/api/v1/takes/${encodeURIComponent(t.id)}/detach`, 'POST');
          t.shot_id = ''; t.in_use = 0;
          S.sbLoadedOnce = false;
          await loadCanvasData({ quiet: true });
          syncAll();
          toast('Take detached from shot');
        } catch (err) { toast((err && err.message) || 'Could not detach take', true, 4800); }
      },
    });
  }
  items.push({ divider: true });
  return items;
}

function openShotCardPickerAt(wpt) {
  const worldPt = wpt || viewportCenterWorld();
  return pickShotForProject(async sv => {
    const r = sv.row || sv;
    if (!r || !r.id) return false;
    const existing = Array.from(CV.nodes.values()).find(n => n.kind === 'shot_card' && n.ref_id === r.id);
    if (existing) {
      focusNodeById(existing.id, true); syncAll();
      toast('Shot card is already on this canvas');
      return true;
    }
    const canvasId = defaultCanvasId();
    const id = await createNodeOfKind('shot_card', worldPt, {
      refId: r.id, canvasId, w: 320, h: 290, edit: false, parentId: '',
      title: `Shot ${r.shot_number ?? ''}`.trim(),
    });
    if (!id) return false;
    await loadCanvasData({ quiet: true });
    const fresh = CV.nodes.get(id) || Array.from(CV.nodes.values()).find(n => n.kind === 'shot_card' && n.ref_id === r.id);
    if (fresh) focusNodeById(fresh.id, true);
    syncAll();
    toast('Shot card added');
    return true;
  }, { title: 'Add shot card', subtitle: 'Place a linked shot card on this canvas', currentShotId: '' });
}

async function restoreMissingShotCards() {
  if (!S.activeSceneId || S.designBoardCtx) { toast('Open a scene canvas to restore its shot cards', true); return; }
  let list = [];
  try {
    const r = await api(`/api/v1/scenes/${encodeURIComponent(S.activeSceneId)}/shots`);
    list = Array.isArray(r) ? r : ((r && r.items) || []);
  } catch (err) { toast(err.message || 'Could not load scene shots', true); return; }
  const have = new Set();
  for (const n of CV.nodes.values()) if (n.kind === 'shot_card') have.add(n.ref_id);
  const missing = list.map(sv => sv.row || sv).filter(r => r && r.id && !have.has(r.id));
  if (!missing.length) { toast('All shot cards for this scene are already on the canvas'); return; }
  const canvasId = defaultCanvasId();
  const vc = viewportCenterWorld();
  const addedIds = [];
  const ops = missing.map((r, i) => {
    const id = nodeUid('sc');
    addedIds.push(id);
    const col = i % 4, row = Math.floor(i / 4);
    return { op: 'add', id, kind: 'shot_card', ref_id: r.id, title: `Shot ${r.shot_number ?? ''}`.trim(), body: '', x: Math.round(vc.x - 680 + col * 340), y: Math.round(vc.y - 80 + row * 305), w: 320, h: 290, parent_id: '' };
  });
  const res = await runBatch(canvasId, ops).catch(e => { toast(e.message || 'Could not restore shot cards', true); return null; });
  if (!res) return;
  await loadCanvasData({ quiet: true });
  S.canvasSel = new Set(addedIds.filter(id => CV.nodes.has(id)));
  syncAll();
  toast(`Restored ${Number(res.applied || 0) || missing.length} missing shot card(s)`);
}

function openVideoMarkAsShot(n, t) {
  const defScene = n && n.scene_id && !String(n.scene_id).startsWith('board:') ? n.scene_id : (S.activeSceneId || '');
  return markVideoAsShot({ nodeId: n ? n.id : '', take: t || null, defaultSceneId: defScene }).catch(err => {
    toast((err && err.message) || 'Could not open Mark as shot', true, 4800);
    return null;
  });
}

async function openVideoShotPickerModal(n, t) {
  const directTake = t || (n ? takeForNode(n) : null);
  if (n && directTake && !directTake._synth && directTake.id && (n.kind === 'gen_video' || directTake.kind === 'video')) {
    return openVideoMarkAsShot(n, directTake);
  }
  let shots = [];
  try {
    const r = await api(`/api/v1/projects/${encodeURIComponent(S.projectId)}/shots?limit=500`);
    const arr = Array.isArray(r) ? r : ((r && (r.items || r.shots)) || []);
    shots = arr.map(sv => sv.row || sv).filter(s => s && s.id);
  } catch (e) { toast(e.message || 'Could not load shots', true); return; }
  if (!shots.length) { toast('Create a shot on a scene first to add this video to Storyboard', true, 4200); return; }
  const scenes = (S.sceneTiles || []).map(x => x.row || x);
  const scLabel = sid => {
    const sc = scenes.find(s => s.id === sid);
    return sc ? `Sc ${sc.scene_num} · ${(sc.heading || '').replace(/^(INT\.|EXT\.)\s*/i, '').slice(0, 30)}` : 'Scene';
  };
  const ov = openOverlay({ title: 'Add video to Storyboard', subtitle: 'Creates a real video take on the chosen shot and selects it in use', zIndex: 1220, width: 'min(640px, 94vw)', maxWidth: '640px' });
  const draw = filter => {
    const q = String(filter || '').toLowerCase();
    const filtered = shots.filter(s => !q || `${scLabel(s.scene_id)} ${s.shot_number} ${s.description || s.action || ''}`.toLowerCase().includes(q)).slice(0, 120);
    ov.body.innerHTML = `<input class="vp-select" data-shot-q style="width:100%;margin-bottom:10px" placeholder="Filter by scene or shot…" value="${esc(filter || '')}" />
      <div style="max-height:52vh;overflow:auto;display:flex;flex-direction:column;gap:5px">
        ${filtered.map(s => `<button type="button" class="pc-btn" style="justify-content:flex-start;text-align:left;width:100%" data-shot-pick="${esc(s.id)}">
          <b style="min-width:135px">${esc(scLabel(s.scene_id))}</b><span class="vp-muted">Shot ${esc(String(s.shot_number ?? ''))}</span>
          <span style="font-size:11px;color:#475467;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(String(s.description || s.action || '').slice(0, 40))}</span>
        </button>`).join('') || '<div class="vp-muted" style="padding:12px">No matching shots</div>'}
      </div>`;
    const qInp = ov.body.querySelector('[data-shot-q]');
    qInp.oninput = () => { const v = qInp.value; const pos = qInp.selectionStart; draw(v); const ni = ov.body.querySelector('[data-shot-q]'); ni.focus(); try { ni.setSelectionRange(pos, pos); } catch {} };
  };
  draw('');
  ov.body.addEventListener('click', async e => {
    const b = e.target.closest('[data-shot-pick]');
    if (!b) return;
    b.disabled = true;
    try {
      await api('/api/v1/videos/add-to-shot', 'POST', {
        shot_id: b.dataset.shotPick, take_id: t ? t.id : '', asset_path: resolveVideoSrc(n) || (t && t.asset_path) || '',
        title: n.title || 'Video', select_in_use: true,
      });
      ov.close('added');
      toast('Video added to storyboard & selected in use');
      await refreshCanvasViewNow();
    } catch (err) { b.disabled = false; toast(err.message || 'Could not add to storyboard', true, 4800); }
  });
}

function fe2VideoOpts(n, t) {
  const refresh = () => refreshCanvasViewNow();
  return {
    node: n, take: t || null, sourceTakeId: t && t.asset_path ? t.id : '',
    sourceAssetPath: resolveVideoSrc(n), assetPath: resolveVideoSrc(n), projectId: S.projectId,
    canvasId: n.canvas_id || '', sceneId: n.scene_id || S.activeSceneId || '', nearNodeId: n.id,
    durationMs: (t && t.duration_ms) || 0, title: n.title || 'Video',
    onDone: refresh, onRefresh: refresh,
  };
}

function videoNodeMenuChildren(n, t) {
  const openV = opts => () => { openVideoPanelForNode(n.id, opts).catch(err => toast(err.message || 'Could not open video panel', true)); };
  const openDyn = (loader, fnName, args) => () => {
    import(loader).then(m => {
      if (typeof m[fnName] === 'function') m[fnName](args);
      else toast(`${fnName} is not available`, true);
    }).catch(err => toast(`Could not open action: ${err.message || err}`, true, 4800));
  };
  return [
    { label: 'Generate Video', icon: PLAY_TRI_IC, subtitle: 'New Frame to Video settings from this clip', action: openV({ mode: 'frame', videoAction: 'frame_to_video' }) },
    { label: 'Trim', icon: SCISSOR_IC, action: openDyn('./video_trim.js', 'openVideoTrimModal', {
      takeId: t && t.asset_path ? t.id : '', assetPath: resolveVideoSrc(n) || (t && t.asset_path) || '',
      title: n.title || 'Video', kind: 'video', projectId: S.projectId, canvasId: n.canvas_id || '',
      sceneId: n.scene_id || S.activeSceneId || '', nearNodeId: n.id, durationMs: (t && t.duration_ms) || 0,
      onDone: () => refreshCanvasViewNow(),
    }) },
    { label: 'Edit Video', icon: TAG_IC, subtitle: 'Describe one change via Omni Reference', action: openV({ mode: 'omni', videoAction: 'edit', modelId: preferredPodWfModel(['edit_video'], 'h3-pod-ref-video'), provider: 'runpod_pod' }) },
    { label: 'Extend Video', icon: EXT_ARROWS_IC, subtitle: 'Continue with frame-chain bridge', action: openDyn('./video_actions.js', 'openExtendVideoModal', fe2VideoOpts(n, t)) },
    { label: 'Generate Sound Effects', icon: NOTE_SFX_IC, subtitle: 'Local sound mix / TTS / custom SFX', action: openDyn('./video_actions.js', 'openSfxVideoModal', fe2VideoOpts(n, t)) },
    { label: 'Upscale Video', icon: HD_IC, subtitle: 'Local ffmpeg Lanczos · Free · $0', action: openDyn('./video_actions.js', 'openUpscaleVideoModal', fe2VideoOpts(n, t)) },
    { label: 'Motion Reference', icon: MOVE_IC, subtitle: 'Use motion in Omni Reference', action: openV({ mode: 'omni', videoAction: 'motion_ref', modelId: preferredPodWfModel(['motion_ref'], 'h3-pod-ref-video'), provider: 'runpod_pod' }) },
    { divider: true },
    { label: 'Strip sound (local ffmpeg · Free)', icon: 'audio', action: () => stripSoundOnNode(n, t) },
    { label: 'Convert to GIF (local ffmpeg)', icon: 'film', subtitle: '12 fps · 640px wide', action: () => toGifOnNode(n, t) },
    { label: 'Add to Timeline', icon: 'film', subtitle: 'Add real video clip to Main track', action: () => addVideoToTimelineAction(n, t) },
    { label: 'Add to Storyboard', icon: 'board', subtitle: 'Mark as shot — pick a scene and create or choose a shot', action: () => openVideoShotPickerModal(n, t) },
    { label: 'Compare A/B/C takes', icon: 'grid', subtitle: '3-up comparison of variant takes', action: () => openCompareForVariants(n) },
    { divider: true },
    { label: 'Extract first frame', icon: 'film', action: () => extractFrameFromNode(n, 'first') },
    { label: 'Extract frame at playhead', icon: 'frame', action: () => extractFrameFromNode(n, 'at') },
    { label: 'Extract last frame', icon: 'film', action: () => extractFrameFromNode(n, 'last') },
    { label: 'Motion prompt guide…', icon: 'spark', action: () => openVideoGuide('menu') },
  ];
}

export function preferredPodWfModel(capNames, fallbackId, modelsList = S.models || []) {
  const caps = Array.isArray(capNames) ? capNames : [capNames];
  for (const m of (Array.isArray(modelsList) ? modelsList : [])) {
    if (!m || typeof m.id !== 'string' || !m.id.startsWith('podwf_') || m.kind !== 'video') continue;
    if (m.available === false || m.enabled === false || Number(m.enabled) === 0) continue;
    if (caps.includes(m.wf_capability)) return m.id;
  }
  return fallbackId;
}

function imageNodeVideoMenuItems(n) {
  const openV = opts => () => { openVideoPanelForNode(n.id, opts).catch(err => toast(err.message || 'Could not open video panel', true)); };
  return [
    { label: 'Generate Video', icon: PLAY_TRI_IC, subtitle: 'Frame to Video settings panel', action: openV({ mode: 'frame' }) },
    { label: 'Character Dialogue', icon: 'mic', subtitle: 'Character image + dialogue audio (≤15s)', action: openV({ mode: 'omni', videoAction: 'dialogue', modelId: preferredPodWfModel(['dialogue'], 'h3-pod-ref-video'), provider: 'runpod_pod' }) },
    { label: 'Motion Reference', icon: MOVE_IC, subtitle: 'Follow action & camera from a reference video', action: openV({ mode: 'omni', videoAction: 'motion_ref', modelId: preferredPodWfModel(['motion_ref'], 'h3-pod-ref-video'), provider: 'runpod_pod' }) },
    { divider: true },
    { label: 'Studio Motion Clip (Local MP4)', icon: 'video', subtitle: 'Free · offline silent motion preview', action: () => stageAnimateVariant(n, 'studio_animatic', 'local') },
    { label: 'Wire as start_frame reference', icon: 'link', action: () => armWireWithRole(n.id, 'start_frame') },
    { label: 'Motion prompt guide…', icon: 'spark', action: () => openVideoGuide('frame') },
  ];
}

function openImportWorkflowFromCanvas() {
  import('./pod_workflows_ui.js').then(async m => {
    const opts = {
      projectId: S.projectId,
      kind: 'frame',
      onSaved: async () => {
        try { const models = await api('/api/v1/models'); if (Array.isArray(models)) S.models = models; } catch {}
        await refreshCanvasViewNow();
      },
    };
    if (typeof m.openImportWorkflowModal === 'function') await m.openImportWorkflowModal(opts);
    else if (typeof m.openWorkflowLibraryModal === 'function') await m.openWorkflowLibraryModal(opts);
    else toast('Workflow import UI is not available yet', true);
  }).catch(err => toast('Could not open workflow import: ' + (err && err.message ? err.message : ''), true, 4500));
}

function openEmotionFromCanvas(worldPt) {
  const c = worldPt || viewportCenterWorld();
  import('./emotion_card.js').then(m => {
    if (typeof m.openEmotionCard !== 'function') { toast('Emotion card UI is not available yet — try again shortly', true, 3600); return; }
    m.openEmotionCard({
      projectId: S.projectId, sceneId: S.activeSceneId || '',
      canvasId: defaultCanvasId(), x: c.x, y: c.y,
    });
  }).catch(err => toast('Emotion card is unavailable: ' + (err && err.message ? err.message : ''), true, 4500));
}

function openPerfStudioFromCanvas(extra = {}) {
  const sceneId = extra.sceneId || S.activeSceneId || '';
  if (!sceneId) { toast('Open a scene canvas first to record performance refs', true); return null; }
  const canvasId = extra.canvasId || defaultCanvasId();
  const wpt = (extra.world && Number.isFinite(extra.world.x) && Number.isFinite(extra.world.y)) ? extra.world : viewportCenterWorld();
  return openPerformanceStudio(Object.assign({
    projectId: S.projectId,
    sceneId,
    canvasId,
    onStaged: () => { try { window.dispatchEvent(new CustomEvent('flick:refresh-canvas')); } catch {} },
  }, extra, { world: { x: wpt.x, y: wpt.y } }));
}

function openGnmActingStudioFromCanvas(opts = {}) {
  import('./gnm_studio_acting.js').then(m => {
    m.openGnmActingEditor({
      videoUrl: opts.videoUrl || '',
      videoLabel: opts.videoLabel || '',
      sourceNodeId: opts.sourceNodeId || '',
      sceneId: opts.sceneId || S.activeSceneId || '',
      canvasId: opts.canvasId || (S.canvasData && S.canvasData.canvas && S.canvasData.canvas.id) || '',
    });
  }).catch(e => toast(e.message || 'Could not open GNM Studio', true, 5000));
}

function cleanMenuGroup(label, iconName, kids, open = false) {
  const arr = (kids || []).filter(it => it && (it.divider || it.label || it.rowHtml || it.group));
  while (arr.length && arr[0].divider) arr.shift();
  while (arr.length && arr[arr.length - 1].divider) arr.pop();
  return arr.length ? [{ group: true, label, icon: iconName, children: arr, open }] : [];
}

function openNodeContextMenu(x, y, n) {
  if (n && n.kind === 'prompt_enh') { openEnhNodeMenu(x, y, n); return; }
  const selNodes = Array.from(S.canvasSel).map(id => CV.nodes.get(id)).filter(Boolean);
  const targets = selNodes.length > 1 && selNodes.some(s => s.id === n.id) ? selNodes : [n];
  CV._menuSrcNodeId = n.id;
  const t = takeForNode(n);
  const isVid = n.kind === 'gen_video' || n.kind === 'video_ref';
  const isImgCard = n.kind === 'gen_frame' || n.kind === 'gen_image' || n.kind === 'image_ref';
  const isMedia = ['image_ref', 'gen_frame', 'gen_image', 'video_ref', 'gen_video', 'audio_ref', 'gen_audio'].includes(n.kind);
  const isPreviz = typeof n.title === 'string' && n.title.startsWith('3D Previz');

  const quickItems = [];
  const groups = [];
  const bottomItems = [];

  if (n.kind === 'guide_node') {
    const gp = readGuideParams(n);
    const gdef = getGuideDef(gp.subtype || n.ref_id);
    quickItems.push({
      label: 'Guide Node Settings…', icon: 'settings', subtitle: gdef ? `${gdef.group} · ${n.title || gdef.label}` : 'Guide prompt chain settings',
      action: () => openGuideSettingsModal(n.id),
    });
    quickItems.push({
      label: 'Generate Image with this Guide', icon: 'image', subtitle: 'Creates image generator and wires this guide chain into it',
      action: () => createGeneratorForGuide(n, 'frame'),
    });
    quickItems.push({
      label: 'Generate Video with this Guide', icon: 'video', subtitle: gdef && gdef.special === 'gnm_face' ? 'MiniMax H3 Omni with GNM video ref' : 'Creates H3 video generator wired to this guide',
      action: () => createGeneratorForGuide(n, gdef && gdef.special === 'gnm_face' ? 'h3_omni' : 'video'),
    });
    quickItems.push({
      label: gp.bypassed ? 'Enable guide (un-bypass)' : 'Bypass guide (pass upstream through)', icon: 'undo', hint: 'D',
      action: () => toggleGuideBypassForNodes([n.id]),
    });
    quickItems.push({
      label: 'Connect guide output ›', icon: 'link', subtitle: 'Wire into a generator, H3 Omni, or another guide', children: connectTargetsMenuItems(n),
    });
    quickItems.push({
      label: 'Change guide type (keep wires)…', icon: 'layers', subtitle: `Pick from all ${guideTotalCount()} guide & craft nodes`,
      action: () => openGuidePickerModal({ mode: 'replace', nodeId: n.id }),
    });
  }

  if (n.kind === 'stage_scene') {
    quickItems.push({ label: 'Open in 3D Stage', icon: 'grid', action: () => openStageSceneEditor(n.ref_id) });
  }

  if (isImgCard) {
    quickItems.push({
      label: 'Convert to 3D Previz', icon: 'grid', subtitle: 'Mannequin blocking + graybox → image composition reference',
      action: () => import('./previz_convert.js').then(m => m.openPrevizConvertModal(n.id)).catch(e => toast(e.message || 'Could not open 3D Previz converter', true)),
    });
    quickItems.push({
      label: 'Bloodshot 3D Previz → H3…', icon: 'grid', subtitle: 'Image → Bloodshot 3D previz + camera → 3D Stage edit → render to canvas',
      action: () => import('./bloodshot_previz_ui.js').then(m => m.openBloodshotPrevizModal(n.id)).catch(e => toast(e.message || 'Could not open Bloodshot previz', true)),
    });
  }
  if (isVid && t && !t._synth && t.id) {
    quickItems.push({
      label: 'Mark as shot…', icon: 'board', subtitle: 'Pick a scene and add this video as a new or existing shot',
      action: () => openVideoMarkAsShot(n, t),
    });
  }
  const gnmVidUrl = (t && t.asset_path) || (typeof n.body === 'string' && n.body.startsWith('/media/') && /\.(mp4|webm|mov|mkv)/i.test(n.body) ? n.body : '');
  if (isVid && gnmVidUrl) {
    quickItems.push({
      label: 'Change acting with GNM Studio…', icon: 'video', subtitle: 'Read face → edit acting blocks / script → clean GNM head video + maps → H3',
      action: () => openGnmActingStudioFromCanvas({ videoUrl: gnmVidUrl, videoLabel: (t && t.label) || n.title || 'Source video', sourceNodeId: n.id, sceneId: n.scene_id, canvasId: n.canvas_id }),
    });
  }
  if (isVid && t && t.model === 'stage_3d_video' && t.asset_path) {
    quickItems.push({
      label: 'Use in MiniMax H3 (motion guide)…', icon: 'video', subtitle: 'Open H3 Omni video panel with this previz clip as <Video 1>',
      action: () => import('./bloodshot_previz_ui.js').then(m => m.openH3WithPreviz({ videoTakeId: t.id, videoNodeId: n.id, videoUrl: t.asset_path, sceneId: n.scene_id, canvasId: n.canvas_id, label: (n.title || 'Previz') + ' → H3', durationMs: t.duration_ms || 0 })).catch(e => toast(e.message || 'Could not open MiniMax H3 panel', true, 6000)),
    });
  }

  // Shot & Storyboard group
  const shotKids = takeShotContextMenuItems(n, t, isVid).filter(it => it && it.label !== 'Mark as shot…');
  if (n.kind === 'shot_card') {
    shotKids.push(
      { label: 'Open Takes', icon: 'film', action: () => openTakesModal(n.ref_id) },
      { label: 'Open Shot Details', icon: 'story', action: () => openShotDetailsModal(n.ref_id) },
      { label: 'Plan scene shots', icon: 'layers', action: () => openPlanModal(n.scene_id) },
      { label: 'Stage frame generation', icon: 'spark', action: () => stageItemsModal([{ kind: 'frame', shot_id: n.ref_id, scene_id: n.scene_id }]) },
      { label: 'Stage motion clip', icon: 'video', action: () => stageItemsModal([{ kind: 'video', shot_id: n.ref_id, scene_id: n.scene_id }]) },
      { label: 'Record acting for this shot…', icon: 'video', action: () => {
        openPerfStudioFromCanvas({ shotId: n.ref_id, sceneId: n.scene_id || S.activeSceneId, canvasId: n.canvas_id, sourceNodeId: n.id, world: { x: n.x + (n.w || 320) + 40, y: n.y } });
      } },
    );
  }
  if (isImgCard) {
    shotKids.push({ divider: true });
    shotKids.push({ label: 'Add to storyboard', icon: 'board', action: () => openAddToStoryboardModal(n) });
    shotKids.push({ label: 'Add to Timeline', icon: 'film', action: () => addImageToTimeline(n) });
  }
  groups.push(...cleanMenuGroup('Shot & Storyboard', 'board', shotKids));

  // Generate & Edit group (keeps Image › and Video › submenus and order intact)
  const genKids = [];
  if (n.kind === 'text_note') {
    genKids.push(
      { label: 'Generate Image', icon: 'image', action: () => openGenPanelFor(n.id, 'frame') },
      { label: 'Edit & Merge', icon: 'layers', action: () => openEditMergeModal(n) },
      { label: 'Generate Video', icon: 'video', action: () => openVideoPanelForNode(n.id).catch(err => toast(err.message || 'Could not open video panel', true)) },
      { label: 'Link to existing generation…', icon: 'link', action: () => handleNodeAction('link-note', n, CV.domNodes.get(n.id)) },
    );
  } else if (isVid) {
    genKids.push(
      { label: 'Regenerate / Re-run', icon: 'undo', action: () => retryNodeGen(n) },
      { label: 'Image', icon: 'image', children: extractMenuItems(n) },
      { label: 'Video', icon: 'video', children: videoNodeMenuChildren(n, t) },
    );
  } else if (isImgCard) {
    genKids.push(
      { label: 'Regenerate / Re-run', icon: 'undo', action: () => retryNodeGen(n) },
      { label: 'Edit settings / new batch', icon: 'settings', action: () => openSmartSettingsForNode(n) },
      {
        label: 'Image', icon: 'image', children: [
          { label: 'Edit & Merge', icon: 'edit', action: () => actionEditMerge(n) },
          { label: 'Adjust Color & Light', icon: 'sun', action: () => actionAdjustColor(n) },
          { label: 'Inpaint', icon: 'pen', action: () => actionInpaint(n) },
          { label: 'Remove Background', icon: 'layers', action: () => actionRemoveBg(n) },
          { label: 'Change Style', icon: 'spark', action: () => actionChangeStyle(n) },
          { label: 'Change Angle', icon: 'compass', action: () => actionChangeAngle(n) },
          { label: 'Character Reference', icon: 'users', action: () => actionCharacterRef(n) },
          { label: 'Upscale Image', icon: 'frame', action: () => actionUpscale(n) },
        ],
      },
      { label: 'Video', icon: 'video', children: imageNodeVideoMenuItems(n) },
    );
  }
  if (n.kind === 'guide_node') {
    genKids.push(
      { label: 'Guide Node Settings…', icon: 'settings', action: () => openGuideSettingsModal(n.id) },
      { label: 'Chain a new guide after this…', icon: 'plus', subtitle: 'Place downstream guide wired from this node', children: guideCategoryMenuItems({ world: { x: n.x + (n.w || 304) + 40, y: n.y }, canvasId: n.canvas_id, chainFromId: n.id }) },
      { label: 'Replace guide type (keep wires)…', icon: 'layers', action: () => openGuidePickerModal({ mode: 'replace', nodeId: n.id }) },
    );
  } else if (n.kind !== 'section' && n.kind !== 'prompt_enh') {
    genKids.push({
      label: 'Add Guide / Craft Node to this…', icon: 'layers', subtitle: `${guideTotalCount()} guide nodes — chain into this prompt (Character Gen/Sheet, Env, Cinematic, Acting, Skin, Eyes)`,
      children: guideCategoryMenuItems({ world: { x: n.x - 330, y: n.y + 30 }, canvasId: n.canvas_id, connectTargetId: n.id }),
    });
  }
  groups.push(...cleanMenuGroup('Generate & Edit', 'spark', genKids));

  // References & 3D group
  const refKids = [];
  if (isMedia) {
    const mediaTargets = (targets || [n]).filter(x => x && ['image_ref', 'gen_frame', 'gen_image', 'video_ref', 'gen_video', 'audio_ref', 'gen_audio'].includes(x.kind));
    const sheetImageTargets = mediaTargets.filter(x => ['image_ref', 'gen_frame', 'gen_image'].includes(x.kind)).slice().sort((a, b) => (a.x - b.x) || (a.y - b.y));
    if (sheetImageTargets.length) {
      refKids.push({
        label: sheetImageTargets.length > 1 ? '3-Panel character sheet from first 2 cards…' : '3-Panel character sheet…',
        icon: 'users',
        subtitle: sheetImageTargets.length > 1 ? 'Leftmost = Image 1 body, 2nd = Image 2 face · costume/props optional' : 'Body & face refs for any character · optional costume & props',
        action: () => {
          import('./character_sheet_workflow.js').then(m => m.openThreePanelSheetModal({
            selectedNodeIds: sheetImageTargets.slice(0, 2).map(x => x.id),
            sceneId: S.designBoardCtx && S.designBoardCtx.boardId ? `board:${S.designBoardCtx.boardId}` : (n.scene_id || S.activeSceneId || ''),
            placeAnchorId: sheetImageTargets[0].id,
          })).catch(e => toast(e.message || 'Could not open 3-panel sheet workflow', true));
        },
      });
    }
  }
  if (isImgCard) {
    refKids.push(
      { label: 'Wire as identity reference', icon: 'link', action: () => armWireWithRole(n.id, 'identity') },
      { label: 'Sketch / annotate over this…', icon: 'pen', action: () => {
        const u = imageUrlForNode(n) || resolveImageSrc(n) || '';
        import('./sketch_studio.js').then(m => m.openSketchStudio({
          projectId: S.projectId, sceneId: n.scene_id || S.activeSceneId, referenceUrl: u, referenceTitle: n.title || 'Scene frame',
          prompt: '',
          onSaveToBoard: async (asset, pm) => {
            const nid = nodeUid('sk');
            const nx = Math.round(n.x + n.w + 40 + ((pm && pm.offsetX) || 0)), ny = Math.round(n.y + ((pm && pm.offsetY) || 0));
            await runBatchAndSync(n.canvas_id, [
              { op: 'add', id: nid, kind: 'image_ref', ref_id: asset.asset_path, title: (pm && pm.title) || 'Sketch', body: asset.asset_path, x: nx, y: ny, w: 420, h: 285 },
              { op: 'edge_add', id: nodeUid('e'), src_id: n.id, dst_id: nid, role: 'lineage', label: '' },
            ], { silentSkip: true });
          },
        })).catch(e => toast(e.message || 'Could not open Sketch Studio', true));
      } },
      { label: 'Add as reference to open image panel', icon: 'plus', action: () => addRefsToImagePanel([n.id], { wire: true }) },
    );
    if (isPreviz) {
      refKids.push({
        label: 'Generate Image with this Previz (composition ref)', icon: 'image',
        subtitle: 'Uses camera framing, layout and poses as composition reference',
        action: () => import('./previz_convert.js').then(m => m.generateFromPrevizPlaceholder(n)).catch(e => toast(e.message || 'Could not create generator', true)),
      });
    } else {
      refKids.push({
        label: S.canvasSel && S.canvasSel.size > 1 ? 'Generate Image with selected image refs' : 'Generate Image with this as reference',
        icon: 'image',
        action: () => {
          const ids = (S.canvasSel && S.canvasSel.has(n.id))
            ? Array.from(S.canvasSel).filter(id => isCanvasImageRefNode(CV.nodes.get(id)))
            : [n.id];
          createImagePlaceholderAndOpenPanel({ forceNew: true, ignoreSelectedNote: true, initialRefIds: ids, world: { x: n.x, y: n.y - 420 } });
        },
      });
    }
    refKids.push(
      { label: 'Save as Style', icon: 'spark', action: () => actionSaveAsStyle(n) },
      { label: 'GNM 3D expressions…', icon: 'users', subtitle: 'Google GNM parametric face expression sheet (local 3D)', action: () => {
        import('./gnm_studio.js').then(m => m.openGnmStudio({ boardCanvasId: n.canvas_id || defaultCanvasId() })).catch(e => toast(e.message || 'Could not open GNM Studio', true));
      } },
    );
    if (S.designBoardCtx) {
      refKids.push({ label: 'Push to Canon Bible…', icon: 'users', subtitle: 'Character sheet / face, Location plate, Prop image', action: () => {
        import('./views_boards.js').then(m => m.openPushToBibleModalForNode({
          imageUrl: (takeForNode(n) && takeForNode(n).asset_path) ? mediaUrl(takeForNode(n).asset_path) : (imageUrlForNode(n) || resolveImageSrc(n) || ''), title: n.title || 'Design image', defaultKind: S.tab === 'inspirations' ? '' : (S.designBoardCtx && S.designBoardCtx.kind),
        })).catch(e => toast(e.message || 'Could not open push dialog', true));
      } });
    }
    refKids.push(
      { divider: true },
      { label: 'Convert to 3D scene', icon: 'grid', subtitle: 'Block and shoot in local 3D Stage', action: () => createStageSceneOnCanvas({ projectId: S.projectId, sceneId: n.scene_id || S.activeSceneId, canvasId: n.canvas_id, sourceNodeId: n.id, name: `${n.title || 'Image'} 3D`, x: n.x + n.w + 100, y: n.y }).catch(e => toast(e.message || 'Could not create 3D scene', true)) },
      { label: 'Act over this reference with webcam…', icon: 'video', subtitle: 'Drive H3 facial expression from webcam take', action: () => {
        const srcPath = mediaUrl(rawSourceAssetPath(n) || imageUrlForNode(n) || '');
        openPerfStudioFromCanvas({ sourceNodeId: n.id, sceneId: n.scene_id || S.activeSceneId, canvasId: n.canvas_id, anchorImagePath: srcPath || '', anchorImageRole: n.kind === 'character_card' ? 'character' : 'scene', world: { x: n.x + (n.w || 320) + 40, y: n.y } });
      } },
    );
  }
  if (n.kind === 'character_card') {
    refKids.push(
      { label: 'Record acting for this character…', icon: 'video', subtitle: 'Drive H3 facial expression from webcam take', action: () => {
        const srcPath = mediaUrl(rawSourceAssetPath(n) || imageUrlForNode(n) || '');
        openPerfStudioFromCanvas({ characterId: n.ref_id, sourceNodeId: n.id, sceneId: n.scene_id || S.activeSceneId, canvasId: n.canvas_id, anchorImagePath: srcPath || '', anchorImageRole: 'character', world: { x: n.x + (n.w || 320) + 40, y: n.y } });
      } },
      { label: 'GNM 3D expressions for this character…', icon: 'spark', subtitle: 'Google GNM parametric facial expression sheet', action: () => {
        import('./gnm_studio.js').then(m => m.openGnmStudio({ characterId: n.ref_id, characterName: n.title || '', boardCanvasId: n.canvas_id })).catch(e => toast(e.message || 'Could not open GNM Studio', true));
      } },
    );
  }
  groups.push(...cleanMenuGroup('References & 3D', 'image', refKids));

  // Share, Assets & Export group
  const shareKids = [];
  if (isMedia) {
    const mediaTargets = (targets || [n]).filter(x => x && ['image_ref', 'gen_frame', 'gen_image', 'video_ref', 'gen_video', 'audio_ref', 'gen_audio'].includes(x.kind));
    shareKids.push({ label: mediaTargets.length > 1 ? `Send ${mediaTargets.length} items to board…` : 'Send to board (Character / Props / Mood)…', icon: 'layers',
      action: () => { const list = mediaTargets.length ? mediaTargets : [n]; import('./views_boards.js').then(m => m.openSendToBoardModalFromSceneNodes(list)).catch(e => toast(e.message || 'Could not open board picker', true)); } });
    shareKids.push({
      label: mediaTargets.length > 1 ? `Send / Copy ${mediaTargets.length} items to scene…` : 'Send / Copy to another scene…',
      icon: 'layers', subtitle: 'Reuse same media file on another scene canvas — $0',
      action: () => openSendToSceneModal(buildReusePayloadsFromNodes(mediaTargets)),
    });
    const nodeTake = takeForNode(n);
    if (nodeTake && nodeTake.asset_path) {
      shareKids.push({ label: 'Save to Project Assets', icon: 'folder', subtitle: 'Reuse from Assets library in any scene', action: () => saveTakeIdToProjectAssets(nodeTake.id).catch(e => toast(e.message || 'Could not save to Assets', true, 4800)) });
    }
  }
  const promptTxt = nodePrompt(n);
  if (promptTxt || n.kind === 'text_note') shareKids.push({ label: 'Copy prompt', icon: 'type', action: () => copyText(promptTxt || n.body, 'Prompt copied') });
  if (t || n.kind === 'image_ref') shareKids.push({ label: 'Copy image', icon: 'image', action: () => copyImageToClipboard(resolveImgForCopy(n)) });
  if (n.kind !== 'text_note' && n.kind !== 'text_label' && n.kind !== 'section' && n.kind !== 'guide_node') shareKids.push({ label: 'Download', icon: 'download', action: () => downloadNodeAsset(n) });
  if (n.kind === 'text_note') {
    shareKids.push({ label: 'Download .txt', icon: 'download', action: () => {
      import('./ui_ext.js').then(m => m.downloadTextFile(`${(n.title || 'note').replace(/\s+/g, '_')}.txt`, n.body || ''));
    } });
  }
  const selImgTargets = targets.filter(tn => imageUrlForNode(tn));
  if (selImgTargets.length >= 2) shareKids.push({ label: `Compare selected (${selImgTargets.length})`, icon: 'grid', action: () => openCompareForNodes(selImgTargets) });

  const otherNote = (() => {
    for (const id of S.canvasSel) {
      const sn = CV.nodes.get(id);
      if (sn && sn.kind === 'text_note' && sn.id !== n.id) return sn;
    }
    return null;
  })();
  if (otherNote && n.kind !== 'text_note' && n.kind !== 'section') {
    shareKids.push({ label: 'Add to prompt of selected note', icon: 'plus', subtitle: nodeDisplayTitle(otherNote).slice(0, 30), action: () => wireNoteToExistingPrompt(otherNote, n) });
  }
  if (n.kind !== 'section') {
    const secChoices = Array.from(CV.nodes.values()).filter(s => s.kind === 'section' && s.canvas_id === n.canvas_id && s.id !== n.parent_id && !s.locked);
    const secKids = [
      ...secChoices.map(s => ({ label: s.title || 'Section', icon: 'layers', action: () => runBatchAndSync(n.canvas_id, [{ op: 'reparent', id: n.id, node_ids: [n.id], parent_id: s.id }], { silentSkip: true }).then(() => toast(`Moved into "${s.title || 'Section'}"`)) })),
      ...(n.parent_id ? [{ label: 'Remove from section (move to root)', icon: 'x', action: () => runBatchAndSync(n.canvas_id, [{ op: 'reparent', id: n.id, node_ids: [n.id], parent_id: '' }], { silentSkip: true }) }] : []),
    ];
    if (secKids.length) shareKids.push({ label: 'Add to section', icon: 'layers', children: secKids });
  }
  const isCoreImageNode = n.kind === 'gen_frame' || n.kind === 'gen_image' || n.kind === 'image_ref' || imageUrlForNode(n);
  const assetRow = (function () {
    if (CV.assetsById.has(n.ref_id)) return CV.assetsById.get(n.ref_id);
    for (const a of CV.assets) if (a.asset_path && (a.asset_path === n.ref_id || a.asset_path === n.body)) return a;
    return null;
  })();
  if (isCoreImageNode) {
    shareKids.push({ label: 'Add to folder', icon: 'folder', children: folderMenuItemsForNode(n) });
  } else if (assetRow) {
    const folderKids = [
      ...CV.folders.map(fd => ({
        label: fd.name, icon: 'folder', action: async () => {
          try { await api(`/api/v1/assets/${encodeURIComponent(assetRow.id)}`, 'PATCH', { folder_id: fd.id }); toast(`Moved asset to folder "${fd.name}"`); } catch (e) { toast(e.message, true); }
        },
      })),
      { label: 'New folder…', icon: 'plus', action: () => promptNewAssetFolder(assetRow) },
      { label: 'Ungrouped (no folder)', icon: 'x', action: async () => {
        try { await api(`/api/v1/assets/${encodeURIComponent(assetRow.id)}`, 'PATCH', { folder_id: '' }); toast('Removed from folder'); } catch (e) { toast(e.message, true); }
      } },
    ];
    shareKids.push({ label: 'Add to folder', icon: 'folder', children: folderKids });
  }
  groups.push(...cleanMenuGroup('Share, Assets & Export', 'layers', shareKids));

  // Card & Layout group
  const cardKids = [
    { label: 'Center on canvas', icon: 'compass', action: () => focusNodeById(n.id, true) },
  ];
  if (n.scene_id && (cvFilters().sceneMode !== 'active' || n.scene_id !== S.activeSceneId)) {
    cardKids.push({
      label: 'Open on its Scene Canvas', icon: 'canvas', subtitle: 'Switch to this node\'s scene',
      action: async () => {
        const f = cvFilters();
        f.sceneMode = 'active'; f.query = '';
        S.activeSceneId = n.scene_id;
        await loadCanvasData({ quiet: true });
        const fresh = CV.nodes.get(n.id) || n;
        focusNodeById(fresh.id, true);
        syncAll();
      },
    });
  }
  cardKids.push({
    label: 'Locate generation', icon: 'search', subtitle: 'Highlight on canvas',
    action: () => window.dispatchEvent(new CustomEvent('flick:locate-node', { detail: { nodeId: n.id, sceneId: n.scene_id, canvasId: n.canvas_id } })),
  });
  if (n.kind === 'character_card') {
    cardKids.push({ label: 'Open character details', icon: 'users', action: () => openCharacterDetailModal(n.ref_id) });
  } else if (n.kind === 'location_card' || n.kind === 'prop_card') {
    cardKids.push({ label: n.kind === 'location_card' ? 'Open location in World & Cast' : 'Open prop in World & Cast', icon: 'users', action: () => openEntityForNode(n) });
  }
  if (n.kind === 'section') {
    cardKids.push(
      { label: 'Rename section', icon: 'edit', action: () => {
        const el = CV.domNodes.get(n.id);
        const ti = el && el.querySelector('[data-sec-title]');
        if (ti) { ti.focus({ preventScroll: true }); ti.select(); }
      } },
      { label: isSectionCollapsed(n.id) ? 'Expand section' : 'Collapse section', icon: 'chevD', action: () => runBatchAndSync(n.canvas_id, [{ op: 'section_props', id: n.id, collapsed: isSectionCollapsed(n.id) ? 0 : 1 }], { silentSkip: true }) },
      { label: 'Select contents', icon: 'layers', action: () => {
        const s = new Set([n.id]);
        for (const ch of CV.nodes.values()) if (ch.parent_id === n.id) s.add(ch.id);
        S.canvasSel = s; syncAll();
      } },
      { label: 'Add nested section', icon: 'layers', action: async () => {
        await createNodeOfKind('section', { x: n.x + 80, y: n.y + 90 }, { parentId: n.id, w: 420, h: 280, center: false });
      } },
    );
  }
  cardKids.push(
    { divider: true },
    { label: 'Color', icon: 'sun', children: colorSubmenuItems(targets) },
    { label: n.locked ? 'Unlock' : 'Lock', icon: n.locked ? 'unlock' : 'lock', action: () => {
      const newL = targets.every(tn => tn.locked) ? 0 : 1;
      setLockForNodes(targets, newL);
    } },
    { label: 'Duplicate', icon: 'plus', hint: 'Ctrl+D', action: () => duplicateNodes(targets.map(tn => tn.id)) },
  );
  groups.push(...cleanMenuGroup('Card & Layout', 'compass', cardKids));

  if (n.kind === 'section') {
    bottomItems.push(
      { label: 'Delete section only (keep nodes)', icon: 'layers', danger: true, action: () => deleteSectionFrame(n.id, false) },
      { label: 'Delete section and contents', icon: 'x', danger: true, action: () => deleteSectionFrame(n.id, true) },
    );
  } else {
    bottomItems.push({ label: 'Remove from canvas', icon: 'x', danger: true, hint: 'Del', action: () => deleteNodes(idsOfTargets(targets)) });
  }

  const items = [...quickItems];
  if (quickItems.length && groups.length) items.push({ divider: true });
  items.push(...groups);
  if (groups.length) items.push({ divider: true });
  items.push(...bottomItems);
  showExtMenu(x, y, items);
}

function idsOfTargets(arr) { return arr.map(x => x.id); }

function resolveImgForCopy(n) {
  const t = takeForNode(n);
  const raw = (t && (t.thumb_path || t.asset_path)) || n.ref_id || n.body;
  return mediaUrl(raw || '');
}

async function stageAnimateVariant(n, modelId, provider) {
  const mi = modelInfo(modelId);
  if (!modelAvailableFor(modelId)) {
    const reason = modelId === 'wan22-i2v' ? wanUnavailableReasonText() : `${(mi && mi.label) || modelId} is unavailable — check Settings`;
    toast(reason, true, 4800);
    return;
  }
  if (provider === 'runpod_pod' && !(await ensurePodTermsForModel(podVideoTermsTarget(modelId)))) return;
  const t = takeForNode(n);
  const prompt = nodePrompt(n) || 'Smooth natural motion, gentle camera movement';
  const srcPath = rawSourceAssetPath(n);
  const shotId = (t && t.shot_id) || (n.kind === 'shot_card' ? n.ref_id : '') || '';
  const sv = shotId && CV.shots ? CV.shots.get(shotId) : null;
  const durS = Math.max(2, Math.min(20, Math.round(((sv && sv.row && sv.row.duration_ms) || 5000) / 1000))) || 5;
  const useDur = (modelId === 'h3-pod-video' || modelId === 'h3-pod-video-fast' || modelId === 'h3-pod-ref-video') ? Math.max(4, durS) : (modelId === 'wan22-i2v' ? Math.min(5, durS) : durS);
  await stageItems([{
    kind: 'video', scene_id: n.scene_id || S.activeSceneId || '', shot_id: shotId,
    prompt, motion_prompt: prompt, model: modelId, provider, place_node: true, place_anchor_id: n.id,
    source_take_id: t ? t.id : '', source_node_id: n.id, start_ref_path: srcPath,
    duration_s: useDur, resolution: 'preview', format: 'mp4',
    aspect_ratio: (S.bundle && S.bundle.project && S.bundle.project.aspect_ratio) || '16:9',
    generate_audio: modelId === 'h3-pod-video' || modelId === 'h3-pod-video-fast' || modelId === 'h3-pod-ref-video',
    seed: -1,
  }]);
}

function promptNewAssetFolder(assetRow) {
  openModal('New folder', `<label class="field-label">Folder name</label><input class="inp" id="cv-folder-name" placeholder="Character looks" style="width:100%">`, `<button class="btn ghost" data-modal-close="1">Cancel</button><button class="btn primary" id="cv-folder-save">Create</button>`);
  document.getElementById('cv-folder-save').onclick = async () => {
    const nm = (document.getElementById('cv-folder-name').value || '').trim();
    if (!nm) return;
    try {
      const fd = await api(`/api/v1/projects/${encodeURIComponent(S.projectId)}/folders`, 'POST', { name: nm });
      await api(`/api/v1/assets/${encodeURIComponent(assetRow.id)}`, 'PATCH', { folder_id: fd.id });
      closeModal(); toast(`Moved to new folder "${nm}"`);
      refreshAssetsListOnly();
    } catch (e) { toast(e.message, true); }
  };
}

function armWireWithRole(srcId, role) {
  const n = CV.nodes.get(srcId);
  if (!n) return;
  CV.pickRef = { dir: 'out', srcId, role };
  CV.wireDraft = { srcId, x: n.x + n.w, y: n.y + n.h / 2 };
  CV.wireSticky = true;
  syncPickBanner();
  requestCanvasDraw();
}

function openWireContextMenu(x, y, edgeId) {
  const e = CV.edgeMap.get(edgeId);
  if (!e) return;
  CV.selectedEdgeId = edgeId;
  syncWirePill(); requestCanvasDraw();
  const roleItems = VALID_ROLES.map(r => ({
    label: ROLE_LABELS[r] || r, active: e.role === r,
    action: () => runBatchAndSync(e.canvas_id, [{ op: 'edge_del', id: e.id }, { op: 'edge_add', src_id: e.src_id, dst_id: e.dst_id, role: r, label: e.label || '' }], { silentSkip: true }).then(() => { CV.selectedEdgeId = ''; syncAll(); }),
  }));
  const isEnhWire = (CV.nodes.get(e.src_id) && (CV.nodes.get(e.src_id).kind === 'prompt_enh' || CV.nodes.get(e.src_id).kind === 'guide_node')) || (CV.nodes.get(e.dst_id) && (CV.nodes.get(e.dst_id).kind === 'prompt_enh' || CV.nodes.get(e.dst_id).kind === 'guide_node'));
  showExtMenu(x, y, [
    { label: `Wire: ${isEnhWire ? 'Prompt chain' : (ROLE_LABELS[e.role] || e.role)}`, disabled: true },
    { label: 'Disconnect wire', icon: 'x', danger: true, action: () => deletePromptEdgeById(e.id) },
    { label: 'Insert Enhancement', icon: 'spark', subtitle: isEnhWire || e.role === 'prompt' ? 'Drop a prompt enhancement node into this wire' : 'Insert prompt chain (wire becomes prompt role)', children: enhInsertMenuItems(e.id) },
    { label: 'Insert Guide / Craft Node', icon: 'layers', subtitle: isEnhWire || e.role === 'prompt' ? 'Drop one of 243 craft guide nodes into this wire' : 'Insert craft guide chain (wire becomes prompt role)', children: guideInsertMenuItems(e.id) },
    ...(isEnhWire ? [] : [{ label: 'Change role', icon: 'link', children: roleItems }]),
    { label: 'Connector style', icon: 'link', children: wireStyleMenuItems() },
  ]);
}

function buildUnifiedCanvasMenuItems(wpt, opts = {}) {
  const plusW = opts.plusWorld || wpt;
  const sceneOpts = S.designBoardCtx ? { canvasId: defaultCanvasId(), sceneId: S.designBoardCtx.sceneKey || '', world: wpt } : { world: wpt };
  const guideAddKids = guideCategoryMenuItems({ world: wpt, canvasId: defaultCanvasId() });
  const gTotal = guideTotalCount();
  const enhAddKids = [
    { label: 'Enhancement Node (90)…', icon: 'spark', subtitle: 'Search all 90 prompt enhancement nodes', action: () => openEnhPickerModal({ mode: 'create', world: wpt, canvasId: defaultCanvasId() }) },
    ...enhCategoryMenuItemsForWorld(wpt, defaultCanvasId()).map(x => x),
  ];

  const addKids = [
    { label: 'Text Note', icon: 'type', hint: 'T', action: () => createNodeOfKind('text_note', { x: wpt.x + 150, y: wpt.y + 105 }, { center: true }) },
    { label: 'Text Label', icon: 'type', hint: 'Plain T', action: () => createNodeOfKind('text_label', wpt, { center: true }) },
    { label: 'Section', icon: 'layers', hint: 'S', action: () => createNodeOfKind('section', wpt) },
    ...(S.designBoardCtx ? [{ label: 'Entity card (Bible node)', icon: 'users', subtitle: 'Character, Prop or Location card wired to canon', action: () => openDesignEntityCardModal(S.designBoardCtx.kind) }] : []),
    { label: 'Shot card…', icon: 'film', subtitle: 'Place a shot from any scene as a card', action: () => openShotCardPickerAt(wpt) },
    ...(!S.designBoardCtx ? [{ label: 'Restore missing shot cards', icon: 'layers', subtitle: 'Add shot cards for scene shots missing from this canvas', action: () => restoreMissingShotCards() }] : []),
  ];

  const genKids = [
    { label: 'Generate Image', icon: 'image', hint: 'I', action: () => createImagePlaceholderAndOpenPanel({ canvasId: defaultCanvasId(), world: { x: plusW.x, y: plusW.y - 120 } }) },
    { label: 'Generate Video', icon: 'video', subtitle: 'Frame to Video & Omni Reference panel', action: () => openVideoPromptModal(sceneOpts) },
    { label: '3-Panel Character Sheet…', icon: 'users', subtitle: 'Body & face refs · optional costume & props', action: () => {
      const sceneId = S.designBoardCtx && S.designBoardCtx.boardId ? `board:${S.designBoardCtx.boardId}` : (S.activeSceneId || '');
      import('./character_sheet_workflow.js').then(m => m.openThreePanelSheetModal({ sceneId, canvasId: defaultCanvasId() })).catch(e => toast(e.message || 'Could not open 3-panel sheet workflow', true));
    } },
    { label: 'New 3D Stage scene', icon: 'grid', subtitle: '3D blocking, cameras & motion takes', action: () => createStageSceneOnCanvas({ projectId: S.projectId, sceneId: S.activeSceneId, canvasId: defaultCanvasId(), name: '3D Scene', x: wpt.x, y: wpt.y }).catch(e => toast(e.message || 'Could not create 3D scene', true)) },
    { label: 'Generate Emotion', icon: 'spark', subtitle: 'Performance / emotion reference video', action: () => openEmotionFromCanvas(wpt) },
    { label: 'Webcam performance…', icon: 'video', subtitle: 'Record acting or dialogue (<15s segments) → H3 ref2va', action: () => openPerfStudioFromCanvas({ world: wpt }) },
    { label: 'GNM Studio — change acting…', icon: 'video', subtitle: 'Change acting in a video → GNM head video → H3', action: () => openGnmActingStudioFromCanvas({ world: wpt }) },
    { label: 'Import ComfyUI workflow…', icon: 'layers', subtitle: 'Custom ComfyUI image or video workflow on RunPod pod', action: () => openImportWorkflowFromCanvas() },
  ];

  const importKids = [
    { label: 'Upload files…', icon: UPLOAD_IC, subtitle: 'Image, video or audio', action: () => triggerUploadPicker(opts.plusAnchor ? { fromPlus: true } : {}) },
    { label: 'Insert asset by @…', icon: 'folder', hint: '@', subtitle: 'All library & generated assets with previews', action: () => import('./cv_at_picker.js').then(m => { m.initCanvasAtPicker(); m.openCanvasAtAssetPicker({ world: wpt, screenX: opts.x, screenY: opts.y }); }) },
    { label: 'Assets', icon: 'folder', subtitle: 'Open Assets library drawer', action: () => { const b = document.getElementById('cv-assets-btn'); if (b) b.click(); } },
  ];

  const layoutKids = [
    { label: 'Select all', icon: 'layers', action: selectAllVisible },
    { label: 'Fit all nodes', icon: 'compass', hint: '0', action: () => fitNodes() },
    { label: 'Tidy layout', icon: 'grid', action: () => runTidy(getPrefs().tidyMode, [], { fit: true }) },
    { label: 'Canvas settings', icon: 'settings', action: () => toggleSettingsPopover(true, document.getElementById('cv-gear-btn')) },
  ];

  const quick = [];
  if (CV.clipboard && CV.clipboard.nodes.length) {
    quick.push({ label: 'Paste copied nodes', icon: 'plus', action: () => pasteClipboardNodes(wpt) });
    quick.push({ divider: true });
  }
  quick.push(
    { label: 'Generate Image', icon: 'image', hint: 'I', action: () => createImagePlaceholderAndOpenPanel({ canvasId: defaultCanvasId(), world: { x: wpt.x, y: wpt.y - 120 } }) },
    { label: 'Text Note', icon: 'type', hint: 'T', action: () => createNodeOfKind('text_note', wpt, { center: true }) },
    { label: `Guide / Craft Node (${gTotal})…`, icon: 'spark', subtitle: 'Character sheets, environments, cinematic, camera, acting, GNM Face Guide', action: () => openGuidePickerModal({ mode: 'create', world: wpt, canvasId: defaultCanvasId() }) },
    { label: 'GNM Face Guide → H3 (special node)', icon: 'users', subtitle: 'Wire a GNM head video here to guide facial expressions on H3 Omni', action: () => {
      import('./guide_nodes_ui.js').then(m => m.createGuideNodeOnCanvas('gnm_face_guide', { x: wpt.x + 152, y: wpt.y + 170 }, { canvasId: defaultCanvasId() })).catch(e => toast(e.message || 'Could not add GNM Face Guide', true));
    } },
    { label: 'Enhancement Node (90)…', icon: 'spark', action: () => openEnhPickerModal({ mode: 'create', world: wpt, canvasId: defaultCanvasId() }) },
  );

  return [
    ...quick,
    { divider: true },
    ...cleanMenuGroup(`Craft & Guide Nodes (${gTotal})`, 'spark', guideAddKids, false),
    ...cleanMenuGroup('Prompt Enhancement (90)', 'spark', enhAddKids, false),
    ...cleanMenuGroup('Add to canvas & Shots', 'plus', addKids, false),
    ...cleanMenuGroup('Generate, Acting & 3D', 'video', genKids, false),
    ...cleanMenuGroup('Import & Assets', 'folder', importKids, false),
    ...cleanMenuGroup('View & Canvas Layout', 'grid', layoutKids, false),
  ];
}

function openCanvasContextMenu(x, y, wpt) {
  showExtMenu(x, y, buildUnifiedCanvasMenuItems(wpt, { x, y }));
}

function openRolePickerMenu(clientX, clientY, src, dst) {
  if (src.kind === 'prompt_enh' || dst.kind === 'prompt_enh') { createWireBetween(src, dst, 'prompt'); return; }
  if (src.kind === 'guide_node') { createWireBetween(src, dst, 'prompt'); return; }
  if (dst.kind === 'guide_node') { createWireBetween(src, dst, guideWireDefaultRole(src, dst)); return; }
  const roles = [];
  const pushR = (r, sub) => { if (!roles.some(x => x.r === r)) roles.push({ r, sub }); };
  if (src.kind === 'text_note') {
    pushR('prompt', 'Sync note text to staged generation');
    pushR('identity', 'Style / prompt reference');
  } else if (src.kind === 'gen_video' || src.kind === 'video_ref') {
    pushR('start_frame', 'Video from frame / reference');
    pushR('identity', 'Reference');
    pushR('motion_ref', 'Motion reference');
    pushR('lineage', 'Lineage');
  } else {
    pushR('identity', 'Visual identity reference');
    pushR('start_frame', 'Start frame input');
    pushR('style', 'Style reference');
    pushR('composition', 'Composition guide');
    pushR('environment', 'Location / environment');
    pushR('costume', 'Costume reference');
    pushR('pose', 'Pose reference');
    pushR('lighting', 'Lighting reference');
    pushR('lineage', 'Source / lineage');
  }
  for (const r of VALID_ROLES) if (!roles.some(x => x.r === r)) pushR(r, '');

  const items = roles.map(({ r, sub }) => ({
    label: ROLE_LABELS[r] || r, subtitle: sub || (r === 'prompt' ? 'Cardinality 1 per target gen' : ''),
    icon: r === 'prompt' ? 'type' : 'link',
    action: () => createWireBetween(src, dst, r),
  }));
  showExtMenu(clientX, clientY, items);
}

async function createWireBetween(src, dst, role) {
  if (!src || !dst) return;
  if (src.id === dst.id) return;
  const isEnhWire = src.kind === 'prompt_enh' || dst.kind === 'prompt_enh';
  if (isEnhWire) role = 'prompt';
  else if (src.kind === 'guide_node') role = 'prompt';
  else if (dst.kind === 'guide_node') role = guideWireDefaultRole(src, dst) || 'prompt';
  if (src.canvas_id !== dst.canvas_id) {
    toast('Wires connect nodes on the same scene canvas — switch to Current scene to wire cross-scene cards', true, 4600);
    return;
  }
  try {
    await api(`/api/v1/canvases/${encodeURIComponent(src.canvas_id)}/edges`, 'POST', { src_id: src.id, dst_id: dst.id, role, label: '' });
    toast(`Connected: ${isEnhWire ? 'Prompt chain' : (src.kind === 'guide_node' || dst.kind === 'guide_node') ? (role === 'prompt' ? 'Guide prompt chain' : 'Guide media input') : (ROLE_LABELS[role] || role)}`);
    await loadCanvasData({ quiet: true });
    syncAll();
    if (isImagePanelOpen() && imagePanelAnchorId() === dst.id) syncImagePanelWiredRefs();
  } catch (e) {
    toast(e.message || 'Wire rejected (duplicate, cycle, or cardinality)', true, 4600);
  }
}

// ---------------- Modals (fullscreen viewer, Edit & Merge, Generate prompt, Custom scenes) ----------------

function openNodeFullscreen(n) {
  if (!n) return;
  document.querySelectorAll('.vp-full-backdrop').forEach(el => { if (el._cleanupFs) el._cleanupFs(); el.remove(); });

  const t = takeForNode(n);
  const g = genForNode(n);
  const te = (t && n.ref_id && CV.takeExtras.get(n.ref_id)) || (t && CV.takeExtras.get(t.id)) || null;
  const srcImg = resolveImageSrc(n) || (t && t.asset_path && !/\.mp4/i.test(t.asset_path) ? mediaUrl(t.asset_path) : '');
  const vSrc = resolveVideoSrc(n);
  const isVid = (n.kind === 'gen_video' || n.kind === 'video_ref' || !!(t && t.kind === 'video')) && !!vSrc;
  const prompt = (g && g.prompt) || (t && t.prompt) || nodePrompt(n) || '';
  let meta = {};
  try { if (t && t.meta_json) meta = JSON.parse(t.meta_json) || {}; } catch { meta = {}; }
  let params = {};
  try { if (g && g.params_json) params = JSON.parse(g.params_json) || {}; } catch { params = {}; }

  const gcd = (a, b) => { a = Math.abs(a | 0); b = Math.abs(b | 0); while (b) { const r = a % b; a = b; b = r; } return a || 1; };
  const ratioStr = (w, h) => (w > 0 && h > 0) ? `${w / gcd(w, h)}:${h / gcd(w, h)}` : '';
  const fmtSecClean = s => {
    const num = Number(s);
    if (!isFinite(num) || num <= 0) return '—';
    const r = Math.round(num * 100) / 100;
    return `${r}s`;
  };
  const actionTitle = code => {
    const map = {
      frame_to_video: 'Frame To Video', image_to_video: 'Frame To Video', omni: 'Reference To Video',
      reference_to_video: 'Reference To Video', ref_to_video: 'Reference To Video', text_to_video: 'Text To Video',
      motion_ref: 'Motion Reference', extend: 'Extend', edit: 'Edit', dialogue: 'Dialogue',
    };
    const k = String(code || '').toLowerCase();
    return map[k] || '';
  };
  const modelRaw = (t && t.model) || (g && g.model) || params.model || '';
  const modelObj = (S.models || []).find(m => m.id === modelRaw) || null;
  const w0 = (te && te.width) || (g && g.width) || (params.width) || 0;
  const h0 = (te && te.height) || (g && g.height) || (params.height) || 0;
  const dur0 = (t && t.duration_ms) || (g && g.duration_ms) || 0;
  const actionLabel = actionTitle(meta.video_action || meta.action || params.video_action) || (g ? ((params.source_take_id || params.source_node_id) ? 'Frame To Video' : 'Text To Video') : (isVid ? 'Uploaded Video' : '—'));
  const genMs = Number(meta.gen_time_ms || (meta.render_seconds ? Number(meta.render_seconds) * 1000 : 0)) || 0;
  const genTimeStr = genMs > 0 ? (genMs < 1000 ? '<1s' : (Math.floor(genMs / 60000) > 0 ? `${Math.floor(genMs / 60000)}m ${Math.round((genMs % 60000) / 1000)}s` : `${(genMs / 1000).toFixed(1).replace(/\.0$/, '')}s`)) : '—';
  const tier = meta.resolution || meta.resolution_tier || params.resolution || '';
  const res0 = (tier === 'preview' ? 'Preview' : tier === 'standard' ? 'Standard' : tier === 'finish' ? '2-Pass Finish' : (tier || '—')) || '—';
  const wirePrompt = meta.compiled_prompt || (g && g.prompt) || (t && t.prompt) || nodePrompt(n) || '—';

  const root = document.createElement('div');
  root.className = 'vp-full-backdrop';
  root.setAttribute('data-stop-drag', '1');
  root.innerHTML = `
    <div class="vp-full-card" role="dialog" aria-modal="true">
      <div class="vp-full-topbar">
        <span class="vp-full-title">${esc(nodeDisplayTitle(n) || (isVid ? 'Video' : 'Image'))}</span>
        <button type="button" class="vp-icon-btn" data-vpfs="x" title="Close">×</button>
      </div>
      <div class="vp-full-main">
        <div class="vp-full-left">
          ${isVid ? `<video class="vp-full-video" src="${esc(vSrc)}" controls autoplay loop muted playsinline></video>` : srcImg ? `<img class="vp-full-img" src="${esc(srcImg)}" alt="" />` : `<div class="muted" style="padding:60px">No media rendered yet</div>`}
          ${isVid ? `<div class="vp-full-media-tools">
            <button type="button" class="vp-mini-btn" data-vpfs="mute">Unmute</button>
            <button type="button" class="vp-mini-btn" data-vpfs="extract2">${CAMERA_IC} Extract Frame</button>
            <select class="vp-select" data-vpfs-rate title="Playback rate"><option value="0.5">0.5x</option><option value="1" selected>1x</option><option value="1.5">1.5x</option><option value="2">2x</option></select>
          </div>` : ''}
        </div>
        <aside class="vp-full-side">
          <div class="vp-side-head"><span class="vp-side-title">${isVid ? 'Video' : 'Image'}</span><button type="button" class="vp-icon-btn" data-vpfs="x2" title="Close">×</button></div>
          ${isVid ? `<div class="vp-side-row"><span class="vp-side-lbl">Extract Frame:</span><button type="button" class="vp-side-ic" data-vpfs="extract" title="Extract frame at current playhead">${CAMERA_IC}</button></div>
          <div class="vp-side-row"><span class="vp-side-lbl">Download Video:</span><button type="button" class="vp-side-ic" data-vpfs="download" title="Download video">${DL_IC}</button></div>` : ''}
          <div class="vp-side-row"><span class="vp-side-lbl">Dimensions:</span><span class="vp-side-val" data-vpfs-dims>${w0 && h0 ? `${w0} × ${h0}px` : '—'}</span></div>
          ${isVid ? `<div class="vp-side-row"><span class="vp-side-lbl">Duration:</span><span class="vp-side-val" data-vpfs-dur>${dur0 > 0 ? fmtSecClean(dur0 / 1000) : '—'}</span></div>` : ''}
          <div class="vp-side-row"><span class="vp-side-lbl">Aspect Ratio:</span><span class="vp-side-val" data-vpfs-ar>${esc(params.aspect_ratio || ratioStr(w0, h0) || '—')}</span></div>
          <div class="vp-side-row"><span class="vp-side-lbl">Action:</span><span class="vp-side-val">${esc(actionLabel)}</span></div>
          <div class="vp-side-row"><span class="vp-side-lbl">Model:</span><span class="vp-side-val">${esc((modelObj && modelObj.label) || modelRaw || '—')}</span></div>
          ${isVid ? `<div class="vp-side-row"><span class="vp-side-lbl">Generation Time:</span><span class="vp-side-val" data-vpfs-gentime>${esc(genTimeStr)}</span></div>
          <div class="vp-side-row"><span class="vp-side-lbl">Resolution:</span><span class="vp-side-val" data-vpfs-res title="${esc(tier)}">${esc(res0)}</span></div>` : ''}
          <div class="vp-wire-lbl"><div class="vp-between"><span>${isVid ? 'Wire Prompt:' : 'Prompt:'}</span><button type="button" class="vp-link-btn" data-vpfs="copy-wire">Copy</button></div></div>
          <div class="vp-wire-box" data-vpfs-wire></div>
        </aside>
      </div>
      <div class="vp-full-foot">
        ${isVid && findAbcVariantGroup(n).filter(x => x.url).length >= 2 ? '<button type="button" class="btn" data-vpfs="cmpabc">Compare A/B/C</button>' : ''}
        <button type="button" class="btn ghost" data-vpfs="show">Show on canvas</button>
        <button type="button" class="btn" data-vpfs="compare">Compare with related</button>
        <button type="button" class="btn" data-vpfs="dl">Download</button>
        <button type="button" class="btn primary" data-vpfs="close">Close</button>
      </div>
    </div>`;
  document.body.appendChild(root);

  const v = root.querySelector('video');
  const wireBox = root.querySelector('[data-vpfs-wire]');
  wireBox.textContent = wirePrompt;
  if (t && t.id) {
    api(`/api/v1/takes/meta?take_ids=${encodeURIComponent(t.id)}`).then(res => {
      if (closed || !root.isConnected || !res || !Array.isArray(res.items) || !res.items.length) return;
      try {
        const m = JSON.parse(res.items[0].meta_json || '{}') || {};
        if (m.compiled_prompt) wireBox.textContent = m.compiled_prompt;
        const gms = Number(m.gen_time_ms || (m.render_seconds ? Number(m.render_seconds) * 1000 : 0)) || 0;
        const gtEl = root.querySelector('[data-vpfs-gentime]');
        if (gtEl && gms > 0) gtEl.textContent = gms < 1000 ? '<1s' : (Math.floor(gms / 60000) > 0 ? `${Math.floor(gms / 60000)}m ${Math.round((gms % 60000) / 1000)}s` : `${(gms / 1000).toFixed(1).replace(/\.0$/, '')}s`);
      } catch {}
    }).catch(() => {});
  }

  let closed = false;
  const onFsKey = e => {
    if (e.key !== 'Escape') return;
    if (document.querySelector('.pc-backdrop')) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    closeFs();
  };
  const closeFs = () => {
    if (closed) return;
    closed = true;
    window.removeEventListener('keydown', onFsKey, true);
    try { if (v) { v.pause(); v.removeAttribute('src'); v.load(); } } catch {}
    root.remove();
  };
  root._cleanupFs = closeFs;
  window.addEventListener('keydown', onFsKey, true);
  root.addEventListener('mousedown', e => { if (e.target === root) closeFs(); });

  if (v) {
    v.muted = true;
    const dimsEl = root.querySelector('[data-vpfs-dims]');
    const durEl = root.querySelector('[data-vpfs-dur]');
    const arEl = root.querySelector('[data-vpfs-ar]');
    const resEl = root.querySelector('[data-vpfs-res]');
    v.addEventListener('loadedmetadata', () => {
      const vw = v.videoWidth, vh = v.videoHeight;
      if (vw && vh) {
        dimsEl.textContent = `${vw} × ${vh}px`;
        if (!params.aspect_ratio) arEl.textContent = ratioStr(vw, vh) || '—';
        resEl.textContent = `${vh}p`;
        resEl.title = `${vw} × ${vh} (${tier || 'actual output'})`;
      }
      if (v.duration && isFinite(v.duration)) durEl.textContent = fmtSecClean(v.duration);
    });
    const muteBtn = root.querySelector('[data-vpfs="mute"]');
    const syncMuteBtn = () => { muteBtn.textContent = v.muted ? 'Unmute' : 'Mute'; };
    muteBtn.onclick = () => {
      v.muted = !v.muted;
      if (!v.muted && v.volume === 0) v.volume = 0.7;
      syncMuteBtn();
    };
    v.addEventListener('volumechange', syncMuteBtn);
    const rateSel = root.querySelector('[data-vpfs-rate]');
    if (rateSel) rateSel.onchange = () => { v.playbackRate = Number(rateSel.value) || 1; };
    const runExtract = async btn => {
      btn.disabled = true;
      try { await extractFrameAtTimeMs(n, Math.round((v.currentTime || 0) * 1000)); }
      finally { btn.disabled = false; }
    };
    root.querySelector('[data-vpfs="extract"]').onclick = e => runExtract(e.currentTarget);
    root.querySelector('[data-vpfs="extract2"]').onclick = e => runExtract(e.currentTarget);
  }

  root.querySelectorAll('[data-vpfs="x"], [data-vpfs="x2"]').forEach(b => { b.onclick = closeFs; });
  root.querySelector('[data-vpfs="close"]').onclick = closeFs;
  root.querySelector('[data-vpfs="show"]').onclick = () => { closeFs(); focusNodeById(n.id, true); };
  root.querySelector('[data-vpfs="compare"]').onclick = () => { closeFs(); openCompareRelatedForNode(n); };
  root.querySelector('[data-vpfs="dl"]').onclick = () => downloadNodeAsset(n);
  const dlSideBtn = root.querySelector('[data-vpfs="download"]');
  if (dlSideBtn) dlSideBtn.onclick = () => {
    const fname = `${(nodeDisplayTitle(n) || 'video').replace(/[^a-z0-9_-]/gi, '_').slice(0, 40)}.mp4`;
    downloadUrl(vSrc, fname);
  };
  root.querySelector('[data-vpfs="copy-wire"]').onclick = () => copyText(wireBox.textContent, 'Wire prompt copied');
  const cmpAbcBtn = root.querySelector('[data-vpfs="cmpabc"]');
  if (cmpAbcBtn) cmpAbcBtn.onclick = () => { openCompareForVariants(n); };
}

function openEditMergeModal(noteNode) {
  // Gather reference image nodes: wired non-prompt incoming edges to note, or selected image cards, or cards nearby
  const wired = CV.edges.filter(e => e.src_id === noteNode.id).map(e => CV.nodes.get(e.dst_id)).filter(x => x && (x.kind === 'image_ref' || x.kind === 'gen_frame'));
  const wiredSrc = CV.edges.filter(e => e.dst_id === noteNode.id).map(e => CV.nodes.get(e.src_id)).filter(x => x && (x.kind === 'image_ref' || x.kind === 'gen_frame'));
  const selImgs = Array.from(S.canvasSel).map(id => CV.nodes.get(id)).filter(x => x && x.id !== noteNode.id && (x.kind === 'image_ref' || x.kind === 'gen_frame'));
  let refs = [...new Set([...wired, ...wiredSrc, ...selImgs])];
  const allImgCandidates = Array.from(CV.nodes.values()).filter(x => x.canvas_id === noteNode.canvas_id && (x.kind === 'image_ref' || x.kind === 'gen_frame') && x.id !== noteNode.id);
  if (!refs.length) refs = allImgCandidates.slice(0, 3);
  const refPrompts = refs.map(r => nodePrompt(r)).filter(Boolean).join(' ');

  openModal('Edit & Merge — combine reference prompts', `
    <div class="muted" style="font-size:12px;margin-bottom:10px">Stages a new image generation from this note's prompt plus your reference cards, and places it beside the note with reference wires.</div>
    <label class="field-label">Prompt (merged from note + references)</label>
    <textarea class="txt" id="cv-em-prompt" style="width:100%;min-height:120px">${esc((noteNode.body || '') + (refPrompts && noteNode.body && !noteNode.body.includes(refPrompts.slice(0, 20)) ? `\n\nReference details: ${refPrompts}` : ''))}</textarea>
    <label class="field-label" style="margin-top:12px">Reference cards to wire (${refs.length})</label>
    <div class="cv-em-refs">
      ${allImgCandidates.slice(0, 40).map(r => {
        const on = refs.some(x => x.id === r.id);
        return `<label class="cv-em-ref-item"><input type="checkbox" data-em-ref="${esc(r.id)}" ${on ? 'checked' : ''}> <span>${esc(nodeDisplayTitle(r).slice(0, 32))}</span></label>`;
      }).join('') || '<div class="muted" style="font-size:12px">No image cards on this canvas yet — prompt-only image will be staged.</div>'}
    </div>
    <label class="field-label" style="margin-top:10px">Model</label>
    <select class="sel" id="cv-em-model" style="width:100%">${modelOptionsHtml('frame', pickModel('frame').model)}</select>`,
    `<button class="btn ghost" data-modal-close="1">Cancel</button><button class="btn primary" id="cv-em-run">Stage merged image</button>`, 'wide');

  document.getElementById('cv-em-run').onclick = async () => {
    const prompt = document.getElementById('cv-em-prompt').value.trim();
    if (!prompt) { toast('Write a prompt', true); return; }
    const pm = pickModel('frame', document.getElementById('cv-em-model').value);
    if (!(await ensurePodTermsForModel(pm.model))) return;
    const checkedRefs = Array.from(document.querySelectorAll('[data-em-ref]')).filter(c => c.checked).map(c => c.dataset.emRef);
    try {
      const res = await api('/api/v1/generations/stage', 'POST', {
        project_id: S.projectId, chat_id: '',
        items: [{
          kind: 'frame', scene_id: noteNode.scene_id || S.activeSceneId || '', shot_id: '',
          prompt, model: pm.model, provider: pm.provider, place_node: true,
          source_node_id: noteNode.id, seed: -1,
        }],
      });
      if (res.node_ids && res.node_ids.length && checkedRefs.length) {
        const dst = res.node_ids[0];
        const ops = checkedRefs.map(cid => ({ op: 'edge_add', src_id: cid, dst_id: dst, role: 'identity' }));
        await runBatch(noteNode.canvas_id, ops).catch(() => {});
      }
      closeModal();
      handleStageResult(res);
      setTimeout(() => loadCanvasData({ quiet: true }).then(() => syncAll()), 500);
    } catch (e) { toast(e.message || 'Stage failed', true, 4800); }
  };
}

function openStagePromptModal(kind, sourceNode) {
  if (kind === 'video') {
    openVideoPromptModal({ sourceNode: sourceNode || null, sourceNodeId: sourceNode ? sourceNode.id : '', initialPrompt: sourceNode ? (nodePrompt(sourceNode) || '') : '' });
    return;
  }
  openModal(kind === 'video' ? 'Generate Video' : 'Generate Image', `
    <div style="display:flex;align-items:center;justify-content:space-between"><label class="field-label">Prompt</label><button type="button" class="btn ghost sm" id="cv-gen-refine" style="margin-left:8px">✨ Refine</button></div>
    <textarea class="txt" id="cv-gen-prompt" style="width:100%;min-height:110px" placeholder="Describe shot, subject, lighting…">${esc(sourceNode ? (nodePrompt(sourceNode) || '') : '')}</textarea>
    <div id="cv-gen-inline-bar"></div>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-top:10px">
      <div><label class="field-label">Model</label><select class="sel" id="cv-gen-model" style="width:100%">${modelOptionsHtml(kind, pickModel(kind, sourceNode && takeForNode(sourceNode) ? takeForNode(sourceNode).model : '').model)}</select></div>
      <div><label class="field-label">Aspect ratio</label><select class="sel" id="cv-gen-ratio" style="width:100%">${ASPECT_LIST.map(r => `<option value="${r}" ${getPrefsRatioInit() === r ? 'selected' : ''}>${r}</option>`).join('')}</select></div>
    </div>`,
    `<button class="btn ghost" data-modal-close="1">Cancel</button>${kind === 'video' ? '<button type="button" class="btn ghost" id="cv-gen-guide">Motion guide</button>' : ''}<button class="btn primary" id="cv-gen-go">Generate on canvas</button>`);
  let modalRefined = false;
  const renderModalBar = bar => {
    const host = document.getElementById('cv-gen-inline-bar');
    if (!host) return;
    host.innerHTML = inlineRefineBarHtml(bar);
    const rr = host.querySelector('[data-inline-rerun-refine]');
    if (rr) rr.onclick = () => { modalRefined = false; const gb = document.getElementById('cv-gen-go'); if (gb) gb.click(); };
  };
  const guideBtn = document.getElementById('cv-gen-guide');
  if (guideBtn) guideBtn.onclick = () => openVideoGuide('frame');
  const refineBtn = document.getElementById('cv-gen-refine');
  if (refineBtn) refineBtn.onclick = () => {
    refinePromptModal({
      kind: kind === 'video' ? 'video' : 'image',
      getContext: () => {
        const ta = document.getElementById('cv-gen-prompt');
        const mEl = document.getElementById('cv-gen-model');
        const rEl = document.getElementById('cv-gen-ratio');
        return {
          prompt: ta ? ta.value : '',
          model: mEl ? mEl.value : '',
          sceneId: (sourceNode && sourceNode.scene_id) || S.activeSceneId || '',
          sourceNodeId: sourceNode ? sourceNode.id : '',
          aspectRatio: rEl ? rEl.value : '',
          projectId: S.projectId || '',
        };
      },
      onApply: next => {
        const ta = document.getElementById('cv-gen-prompt');
        if (ta) ta.value = next;
      },
    });
  };
  document.getElementById('cv-gen-go').onclick = async () => {
    const ta = document.getElementById('cv-gen-prompt');
    let prompt = (ta ? ta.value : '').trim();
    const mSel = document.getElementById('cv-gen-model');
    const chosen = pickModel(kind, mSel.value);
    const mi = modelInfo(chosen.model) || (S.models || []).find(x => x && x.id === mSel.value) || null;
    const promptlessWf = !!(mi && mi.wf_has_prompt === false);
    if (!prompt && !promptlessWf) { toast('Write a prompt first', true); return; }
    if (mi && !mi.available) { toast('Model unavailable — pick a model with key configured', true); return; }
    const ratio = document.getElementById('cv-gen-ratio').value;
    const dims = ASPECT_DIMS[ratio] || [1280, 720];

    if (kind !== 'video' && !modalRefined && !promptlessWf) {
      const goBtn = document.getElementById('cv-gen-go');
      if (goBtn) { goBtn.disabled = true; goBtn.textContent = 'Refining…'; }
      renderModalBar({ mode: 'refining', text: 'Refining prompt with AI…' });
      const ref = await autoRefineImagePrompt({
        prompt, model: chosen.model, aspectRatio: ratio,
        sceneId: (sourceNode && sourceNode.scene_id) || S.activeSceneId || '',
        sourceNodeId: sourceNode ? sourceNode.id : '',
        projectId: S.projectId || '', silent: true,
      });
      prompt = ref.prompt || prompt;
      if (ta) ta.value = prompt;
      modalRefined = true;
      renderModalBar(ref.mode === 'ai'
        ? { mode: 'refined', text: 'Prompt refined by AI — edit above, then click Generate Image.' }
        : { mode: 'warn', text: 'AI refine unavailable — edit or click Generate Image to continue with your prompt.' });
      if (goBtn) { goBtn.disabled = false; goBtn.textContent = 'Generate Image'; }
      return;
    }

    if (chosen.model === 'minimax-h3-image') {
      if (!(await ensureH3ImageTermsAccepted())) return;
    }
    if (!(await ensurePodTermsForModel(chosen.model))) return;
    closeModal();
    const t = sourceNode ? takeForNode(sourceNode) : null;
    const isNote = sourceNode && sourceNode.kind === 'text_note' && !promptlessWf;
    if (isNote) {
      try {
        const res = await api('/api/v1/text-nodes/generate', 'POST', {
          text_node_id: sourceNode.id, canvas_id: sourceNode.canvas_id, kind,
          model: chosen.model, provider: chosen.provider, aspect_ratio: ratio,
          width: dims[0], height: dims[1], prompt,
        });
        await handleStageResult(res);
      } catch (e) { toast(e.message, true, 4800); }
      return;
    }
    const item = {
      kind, scene_id: (sourceNode && sourceNode.scene_id) || S.activeSceneId || '', shot_id: sourceNode && sourceNode.kind === 'shot_card' ? sourceNode.ref_id : '',
      prompt, motion_prompt: kind === 'video' ? prompt : '', model: chosen.model, provider: chosen.provider,
      place_node: true, source_node_id: sourceNode ? sourceNode.id : '', source_take_id: t ? t.id : '',
      width: dims[0], height: dims[1], seed: -1,
    };
    await stageItems([item]);
  };
}

function getPrefsRatioInit() {
  try { const r = localStorage.getItem('cvRatio'); if (ASPECT_DIMS[r]) return r; } catch {}
  return '16:9';
}

function openGenerateModal(kind = 'frame') {
  if (kind === 'video') { openVideoPromptModal({}); return; }
  const selNote = Array.from(S.canvasSel).map(id => CV.nodes.get(id)).find(n => n && n.kind === 'text_note');
  openStagePromptModal(kind, selNote || null);
}

function openCustomScenesModal() {
  const f = cvFilters();
  const pre = (f.customSceneIds && f.customSceneIds.length) ? f.customSceneIds : (S.activeSceneId ? [S.activeSceneId] : []);
  const scenes = allSceneRows();
  openModal('Pick scenes to show on canvas', `
    <div style="margin-bottom:10px;display:flex;gap:8px;align-items:center">
      <input class="inp" id="cv-cs-search" placeholder="Filter scenes…" style="flex:1">
      <button class="btn sm" id="cv-cs-all">Select all</button>
      <button class="btn sm" id="cv-cs-none">None</button>
    </div>
    <div id="cv-cs-list" style="max-height:52vh;overflow:auto;display:flex;flex-direction:column;gap:4px">
      ${scenes.map(s => `<label class="cv-cs-row" data-hay="${esc((s.heading || '').toLowerCase())}" style="display:flex;align-items:center;gap:10px;padding:7px 8px;border-radius:6px;border:1px solid var(--line)">
        <input type="checkbox" data-cs-id="${esc(s.id)}" ${pre.includes(s.id) ? 'checked' : ''}>
        <span style="font-weight:600">Sc ${esc(s.scene_num)}</span><span style="flex:1">${esc(s.heading || 'Scene')}</span>
      </label>`).join('')}
    </div>`,
    `<button class="btn ghost" data-modal-close="1">Cancel</button><button class="btn primary" id="cv-cs-apply">Show selected scenes</button>`, 'wide');
  document.getElementById('cv-cs-search').addEventListener('input', e => {
    const q = e.target.value.toLowerCase();
    document.querySelectorAll('#cv-cs-list .cv-cs-row').forEach(r => { r.style.display = !q || r.dataset.hay.includes(q) ? 'flex' : 'none'; });
  });
  document.getElementById('cv-cs-all').onclick = () => document.querySelectorAll('[data-cs-id]').forEach(c => { if (c.closest('.cv-cs-row').style.display !== 'none') c.checked = true; });
  document.getElementById('cv-cs-none').onclick = () => document.querySelectorAll('[data-cs-id]').forEach(c => { c.checked = false; });
  document.getElementById('cv-cs-apply').onclick = async () => {
    const ids = Array.from(document.querySelectorAll('[data-cs-id]')).filter(c => c.checked).map(c => c.dataset.csId);
    if (!ids.length) { toast('Pick at least one scene', true); return; }
    f.customSceneIds = ids;
    f.sceneMode = 'custom';
    closeModal();
    S.activeSceneId = ids.includes(S.activeSceneId) ? S.activeSceneId : ids[0];
    await loadCanvasData({ quiet: true });
    refreshFilterBarOnly();
    fitNodes(visibleNodesForRender());
    syncAll();
  };
}

// ---------------- Shell event delegation ----------------

function nodeFromEvent(e) {
  const t = e.target;
  if (!t || !t.closest) return null;
  const slot = t.closest('.cv-video-slot');
  if (slot && slot.dataset.vidNode) return CV.nodes.get(slot.dataset.vidNode) || null;
  const el = t.closest('.cv-node');
  return el ? (CV.nodes.get(el.dataset.nid) || null) : null;
}

function setTool(tool) {
  S.canvasTool = tool === 'hand' ? 'hand' : 'select';
  document.querySelectorAll('[data-tool]').forEach(b => b.classList.toggle('active', b.dataset.tool === S.canvasTool));
  const cvs = document.getElementById('scene-canvas-el');
  if (cvs) cvs.style.cursor = S.canvasTool === 'hand' ? 'grab' : 'default';
}

function selectAllVisible() {
  const vis = visibleNodesForRender();
  S.canvasSel = new Set(vis.map(n => n.id));
  syncAll();
}

function openLinesMenu(x, y) {
  const cur = S.linesMode || 'all';
  showExtMenu(x, y, [
    { label: 'Connector style', icon: 'link', children: wireStyleMenuItems() },
    { divider: true },
    { label: 'All lines', subtitle: 'Show all reference & prompt wires', icon: 'link', active: cur === 'all', right: cur === 'all' ? '✓' : '', action: () => { S.linesMode = 'all'; syncWiresLabel(); requestCanvasDraw(); } },
    { label: 'Selected only', subtitle: 'Only wires touching selected nodes', icon: 'link', active: cur === 'selected', right: cur === 'selected' ? '✓' : '', action: () => { S.linesMode = 'selected'; syncWiresLabel(); requestCanvasDraw(); } },
    { label: 'Off (hide wires)', icon: 'x', active: cur === 'none', right: cur === 'none' ? '✓' : '', action: () => { S.linesMode = 'none'; syncWiresLabel(); requestCanvasDraw(); } },
  ]);
}

function openPlusMenu(btn) {
  const r = btn.getBoundingClientRect();
  const world = viewportCenterWorld();
  showExtMenu(r.right + 8, r.bottom - 8, buildUnifiedCanvasMenuItems(world, { plusWorld: world, x: r.right + 8, y: r.bottom - 8, plusAnchor: btn }));
}

function openZoomMenu(btn) {
  const r = btn.getBoundingClientRect();
  const setZ = z => {
    const shell = document.getElementById('canvas-shell');
    if (!shell) return;
    const cx = S.canvasCam.x + (shell.clientWidth / 2) / S.canvasCam.zoom;
    const cy = S.canvasCam.y + (shell.clientHeight / 2) / S.canvasCam.zoom;
    S.canvasCam.zoom = z;
    centerOnWorld(cx, cy);
  };
  showExtMenu(r.right + 8, r.top - 40, [
    { label: 'Fit all nodes', icon: 'compass', hint: '0', action: () => fitNodes() },
    { label: 'Fit selection', icon: 'frame', action: () => { const s = Array.from(S.canvasSel).map(id => CV.nodes.get(id)).filter(Boolean); fitNodes(s.length ? s : null); } },
    { divider: true },
    ...([25, 50, 75, 100, 200].map(p => ({ label: `${p}%`, active: Math.abs(S.canvasCam.zoom * 100 - p) < 3, action: () => setZ(p / 100) }))),
  ]);
}

async function recoverGeneratedMediaToCanvas() {
  let cid = '';
  const activeBundle = (CV.bundles || []).find(b => b.scene && b.scene.id === S.activeSceneId) || (CV.bundles || [])[0];
  if (activeBundle && activeBundle.canvas) cid = activeBundle.canvas.id;
  if (!cid && S.activeSceneId) {
    const d = await api(`/api/v1/canvases/by-scene/${encodeURIComponent(S.activeSceneId)}`).catch(() => null);
    if (d && d.canvas) cid = d.canvas.id;
  }
  if (!cid) { toast('No canvas open for this scene', true); return; }
  const btn = document.getElementById('cv-recover-media-btn');
  if (btn) btn.disabled = true;
  try {
    const res = await api(`/api/v1/canvases/${encodeURIComponent(cid)}/recover-media`, 'POST', {});
    await loadCanvasData({ quiet: true });
    if (res && Number(res.restored) > 0) {
      const restoredNodes = (res.node_ids || []).map(id => CV.nodes.get(id)).filter(Boolean);
      syncAll();
      if (restoredNodes.length) fitNodes(restoredNodes);
      toast(`Restored ${res.restored} saved generated media item(s) to canvas`);
    } else {
      toast('All saved generated media already has cards on this project');
    }
  } catch (e) {
    toast((e && e.message) || 'Could not restore saved media', true, 4800);
  } finally {
    const b2 = document.getElementById('cv-recover-media-btn');
    if (b2) b2.disabled = false;
  }
}

async function jumpCanvasToScene(sceneId) {
  if (!sceneId) return;
  S.activeSceneId = sceneId;
  S.canvasSel.clear();
  try {
    sessionStorage.setItem('flick:canvas-active-scene', String(sceneId));
    if (S.projectId) localStorage.setItem('flick:lastScene:' + S.projectId, String(sceneId));
  } catch {}
  if (S.projectId) api(`/api/v1/projects/${S.projectId}`, 'PATCH', { active_scene_id: sceneId }).catch(() => {});
  const f = cvFilters();
  f.sceneMode = 'active';
  f.query = '';
  await loadCanvasData({ quiet: true, keepCam: true });
  const vis = visibleNodesForRender();
  if (vis.length) fitNodes(vis);
  renderFilterModeSelectOnly();
  refreshFilterBarOnly();
  syncAll();
}

async function stepCanvasScene(delta) {
  const rows = sceneJumpRowsOrdered();
  if (!rows.length) { toast('No scenes in project', true); return; }
  let idx = rows.findIndex(s => s.id === S.activeSceneId);
  if (idx < 0) idx = delta > 0 ? -1 : 0;
  const target = idx + delta;
  if (target < 0 || target >= rows.length) {
    toast(delta < 0 ? 'Already at first scene' : 'Already at last scene');
    return;
  }
  await jumpCanvasToScene(rows[target].id);
}

function bindFilterBarEvents(shell) {
  shell.addEventListener('click', async e => {
    const t = e.target && e.target.closest ? e.target.closest('button') : null;
    if (!t) return;
    if (t.id === 'cv-design-3panel-btn') {
      const sceneId = S.designBoardCtx && S.designBoardCtx.boardId ? `board:${S.designBoardCtx.boardId}` : '';
      import('./character_sheet_workflow.js').then(m => m.openThreePanelSheetModal({ sceneId, canvasId: (S.designBoardCtx && S.designBoardCtx.canvasId) || '' })).catch(e => toast(e.message || 'Could not open 3-panel sheet workflow', true));
    } else if (t.id === 'cv-design-gnm-btn') {
      const cc = Array.from(CV.nodes.values()).find(n => n.kind === 'character_card');
      const bid = S.designBoardCtx && S.designBoardCtx.canvasId;
      import('./gnm_studio.js').then(m => m.openGnmStudio({ characterId: cc ? cc.ref_id : '', boardCanvasId: bid || defaultCanvasId() })).catch(e => toast(e.message || 'Could not open GNM Studio', true));
    } else if (t.id === 'cv-design-add-entity') { openDesignEntityCardModal(S.designBoardCtx && S.designBoardCtx.kind); }
    else if (t.id === 'cv-design-sketch-btn') { openDesignSketchModal(); }
    else if (t.id === 'cv-design-sb-import-btn') { triggerDesignStoryboarderPicker(); }
    else if (t.id === 'cv-insp-at-btn') { import('./views_inspirations.js').then(m => m.openInspirationPicker({})).catch(e => toast(e.message || 'Could not open search', true)); }
    else if (t.id === 'cv-insp-import-btn') { import('./views_inspirations.js').then(m => m.openInspirationUrlImportModal()).catch(e => toast(e.message || 'Could not open URL import', true)); }
    else if (t.id === 'cv-insp-upload-btn') { import('./views_inspirations.js').then(m => m.triggerInspirationUpload()).catch(e => toast(e.message || 'Could not open upload', true)); }
    else if (t.id === 'cv-insp-new-board-btn') { import('./views_inspirations.js').then(m => m.openNewInspirationBoardModal()).catch(e => toast(e.message || 'Could not create board', true)); }
    else if (t.id === 'cv-insp-browser-btn') { import('./views_inspirations.js').then(m => m.toggleInspirationBrowser()).catch(e => toast(e.message || 'Could not toggle browser', true)); }
    else if (t.id === 'cv-sc-prev') { await stepCanvasScene(-1); }
    else if (t.id === 'cv-sc-next') { await stepCanvasScene(1); }
    else if (t.id === 'cv-jump-story') {
      const sid = S.activeSceneId || (sceneJumpRowsOrdered()[0] || {}).id || '';
      if (!sid) { toast('No scene selected', true); return; }
      S.activeSceneId = sid;
      await openSceneInStory(sid);
    } else if (t.id === 'cv-jump-board') {
      const sid = S.activeSceneId || (sceneJumpRowsOrdered()[0] || {}).id || '';
      if (!sid) { toast('No scene selected', true); return; }
      S.activeSceneId = sid;
      await openSceneInStoryboard(sid);
    } else if (t.id === 'cv-open-manager') {
      try {
        const m = await import('./scene_manager.js');
        if (m && typeof m.openSceneManagerModal === 'function') await m.openSceneManagerModal();
        else toast('Scene Manager is not available yet', true);
      } catch (err) { toast((err && err.message) || 'Could not open Scene Manager', true, 4200); }
    }
  });
  shell.addEventListener('change', async e => {
    const t = e.target;
    if (!t || !t.id) return;
    const f = cvFilters();
    if (t.id === 'cv-design-board-sel') {
      if (!t.value) return;
      if (S.tab === 'inspirations') import('./views_inspirations.js').then(m => m.switchInspirationBoard(t.value)).catch(() => {});
      else import('./views_boards.js').then(m => m.openBoardById(t.value)).catch(() => {});
    } else if (t.id === 'cv-scene-jump-sel') {
      if (t.value) await jumpCanvasToScene(t.value);
    } else if (t.id === 'cv-f-act') {
      f.actId = t.value;
      await loadCanvasData({ quiet: true });
      fitNodes(visibleNodesForRender());
      syncAll();
    } else if (t.id === 'cv-f-mode') {
      if (t.value === 'custom') {
        openCustomScenesModal();
        renderFilterModeSelectOnly();
      } else {
        f.sceneMode = t.value;
        await loadCanvasData({ quiet: true });
        fitNodes(visibleNodesForRender());
        refreshFilterBarOnly();
        syncAll();
      }
    } else if (t.id === 'cv-f-status') {
      f.shotStatus = t.value;
      syncAll();
    } else if (t.id === 'cv-f-size') {
      f.sizeFilter = t.value;
      syncAll();
    }
  });
  let qTimer = null;
  shell.addEventListener('input', e => {
    if (e.target && e.target.id === 'cv-f-query') {
      const v = e.target.value;
      clearTimeout(qTimer);
      qTimer = setTimeout(() => {
        cvFilters().query = v;
        syncNodesDom();
        updateTopBarMeta();
        requestCanvasDraw();
      }, 120);
    }
  });
}

function renderFilterModeSelectOnly() {
  const sel = document.getElementById('cv-f-mode');
  if (sel) sel.value = cvFilters().sceneMode || 'active';
}

function refreshFilterBarOnly() {
  const bar = document.getElementById('cv-filter-bar');
  if (!bar || bar.contains(document.activeElement)) return;
  bar.outerHTML = filterBarHtml();
}

function bindShellEvents(shell) {
  bindFilterBarEvents(shell);

  // Rail mousedown should not bubble to ui_ext document mousedown that closes menus
  shell.addEventListener('mousedown', e => {
    if (!(e.target instanceof Element)) return;
    if (e.target.closest('[data-cv-shot-act]')) { e.preventDefault(); e.stopPropagation(); return; }
    if (e.target.closest('.cv-flick-rail')) e.stopPropagation();
  });

  shell.addEventListener('pointerdown', onShellPointerDown);

  shell.addEventListener('click', async e => {
    const target = e.target;
    if (!(target instanceof Element)) return;
    const shotActBtn = target.closest('[data-cv-shot-act]');
    if (shotActBtn) {
      e.preventDefault(); e.stopPropagation();
      await handleShotCardQuickAction(shotActBtn.dataset.cvShotAct || '', shotActBtn.dataset.cvShotId || '', shotActBtn.dataset.nodeId || '');
      return;
    }
    if (target.closest('#cv-assets-btn')) return; // assets_drawer.js owns this button via delegated listener

    const presetDot = target.closest('[data-note-color]');
    if (presetDot) {
      const n = nodeFromEvent(e);
      if (n) runBatchAndSync(n.canvas_id, [{ op: 'update', id: n.id, color: presetDot.dataset.noteColor }], { silentSkip: true });
      return;
    }

    const selBtn = target.closest('[data-sel-act]');
    if (selBtn) {
      const act = selBtn.dataset.selAct;
      const ids = Array.from(S.canvasSel).filter(id => CV.nodes.has(id));
      const nodes = ids.map(id => CV.nodes.get(id));
      if (act === 'group') groupSelectionIntoSection();
      else if (act === 'tidy') {
        const r = selBtn.getBoundingClientRect();
        showExtMenu(r.left, r.bottom + 6, [
          { label: 'Grid', icon: 'grid', action: () => runTidy('grid', ids, { fit: true }) },
          { label: 'Group by setup', icon: 'layers', action: () => runTidy('group_by_setup', ids, { fit: true }) },
          { label: 'Group by beat', icon: 'film', action: () => runTidy('group_by_beat', ids, { fit: true }) },
        ]);
      } else if (act === 'color') {
        const r = selBtn.getBoundingClientRect();
        openColorRowAt({ left: r.left, top: r.bottom, width: r.width, height: 20 }, '#f4d7bf', hex => applyColorToNodes(nodes, hex));
      } else if (act === 'lock') {
        const allLocked = nodes.length && nodes.every(n => n.locked);
        setLockForNodes(nodes, allLocked ? 0 : 1);
        toast(allLocked ? 'Unlocked selection' : 'Locked selection');
      } else if (act === 'dup') duplicateNodes();
      else if (act === 'download') {
        nodes.filter(n => n.kind !== 'section' && n.kind !== 'text_note').slice(0, 12).forEach((n, i) => setTimeout(() => downloadNodeAsset(n), i * 260));
      } else if (act === 'del') deleteNodes();
      else if (act === 'clear') { S.canvasSel.clear(); syncAll(); }
      return;
    }

    const wb = target.closest('[data-wire-act]');
    if (wb) {
      const act = wb.dataset.wireAct;
      if (act === 'close') { CV.selectedEdgeId = ''; syncWirePill(); requestCanvasDraw(); }
      else if (act === 'del') {
        const e = CV.selectedEdgeId ? CV.edgeMap.get(CV.selectedEdgeId) : null;
        CV.selectedEdgeId = '';
        if (e) { await runBatchAndSync(e.canvas_id, [{ op: 'edge_del', id: e.id }], { silentSkip: true }); toast('Wire disconnected'); }
        syncAll();
      }
      return;
    }

    if (target.closest('[data-pick-cancel]')) {
      cancelPickMode();
      return;
    }

    if (target.id === 'cv-mm-hide' || target.closest('#cv-mm-hide')) {
      setPref('minimap', false);
      drawMinimap();
      return;
    }
    if (target.id === 'cv-mm-show' || target.closest('#cv-mm-show')) {
      setPref('minimap', true);
      drawMinimap();
      return;
    }

    // Rail tools
    const toolBtn = target.closest('[data-tool]');
    if (toolBtn) { setTool(toolBtn.dataset.tool); return; }
    const railActBtn = target.closest('[data-rail-act]');
    if (railActBtn) {
      const ra = railActBtn.dataset.railAct;
      if (ra === 'add-note') createNodeOfKind('text_note', viewportCenterWorld());
      else if (ra === 'add-section') createNodeOfKind('section', viewportCenterWorld());
      else if (ra === 'add-label') createNodeOfKind('text_label', viewportCenterWorld());
      else if (ra === 'wires-menu') {
        const r = railActBtn.getBoundingClientRect();
        openLinesMenu(r.right + 6, r.top - 30);
      }
      return;
    }
    if (target.closest('#cv-plus-btn')) {
      if (document.querySelector('.exm-pop')) closeExtMenus();
      else openPlusMenu(document.getElementById('cv-plus-btn'));
      return;
    }
    const zoomB = target.closest('[data-zoom]');
    if (zoomB) { zoomStep(zoomB.dataset.zoom === 'in' ? 1.2 : 1 / 1.2); return; }
    if (target.closest('#cv-zoom-pct')) { openZoomMenu(document.getElementById('cv-zoom-pct')); return; }

    if (target.closest('#cv-rail-insp') || target.closest('#cv-insp-toggle')) { toggleInspector(); return; }
    if (target.closest('#cv-rail-settings-btn') || target.closest('#cv-gear-btn')) {
      toggleSettingsPopover(null, target.closest('button'));
      return;
    }
    if (target.closest('#cv-fit-btn')) {
      const s = Array.from(S.canvasSel).map(id => CV.nodes.get(id)).filter(Boolean);
      fitNodes(s.length ? s : null);
      return;
    }
    if (target.closest('#cv-recover-media-btn')) { await recoverGeneratedMediaToCanvas(); return; }
    if (target.closest('#cv-local-undo')) { undoLocal(); return; }
    if (target.closest('#cv-focus-btn')) { document.body.classList.toggle('focus-mode'); return; }
    if (target.closest('#cv-wires-btn')) {
      S.linesMode = S.linesMode === 'none' ? 'all' : 'none';
      syncWiresLabel(); requestCanvasDraw();
      return;
    }
    if (target.closest('#cv-wires-menu-btn')) {
      const r = document.getElementById('cv-wires-menu-btn').getBoundingClientRect();
      openLinesMenu(r.left, r.bottom + 6);
      return;
    }
    if (target.closest('#cv-tidy-btn')) { runTidy(getPrefs().tidyMode, [], { fit: true }); return; }
    if (target.closest('#cv-tidy-menu-btn')) {
      const r = document.getElementById('cv-tidy-menu-btn').getBoundingClientRect();
      const cur = getPrefs().tidyMode;
      showExtMenu(r.left, r.bottom + 6, [
        { label: 'Grid', icon: 'grid', active: cur === 'grid', action: () => runTidy('grid', [], { fit: true }) },
        { label: 'Group by setup', icon: 'layers', active: cur === 'group_by_setup', action: () => runTidy('group_by_setup', [], { fit: true }) },
        { label: 'Group by beat', icon: 'film', active: cur === 'group_by_beat', action: () => runTidy('group_by_beat', [], { fit: true }) },
      ]);
      return;
    }
    if (target.closest('#cv-custom-scenes-btn')) { openCustomScenesModal(); return; }

    const fileInp = document.getElementById('cv-file-input');
    // file input change handled below via change listener on shell

    const actEl = target.closest('[data-act]');
    if (actEl) {
      const n = nodeFromEvent(e);
      if (n) {
        e.stopPropagation();
        await handleNodeAction(actEl.dataset.act, n, actEl, e);
        return;
      }
    }
  });

  shell.addEventListener('change', e => {
    const t = e.target;
    if (t && t.id === 'cv-file-input') {
      const files = t.files;
      if (files && files.length) {
        const opts = CV._uploadPickerOpts || {};
        handleFilesUpload(files, viewportCenterWorld(), opts);
      }
      t.value = '';
      CV._uploadPickerOpts = null;
    }
  });

  shell.addEventListener('dblclick', e => {
    const t = e.target;
    if (!(t instanceof Element)) return;
    if (t.closest('button, input, select, textarea, [data-stop-drag], .cv-flick-rail, .cv-filter-bar, #cv-inspector')) return;
    const n = nodeFromEvent(e);
    if (n) {
      if (n.kind === 'prompt_enh') { openEnhSettingsModal(n.id); return; }
      if (n.kind === 'guide_node') { openGuideSettingsModal(n.id); return; }
      if (n.kind === 'shot_card') { openTakesModal(n.ref_id); return; }
      if (n.kind === 'stage_scene') { openStageSceneEditor(n.ref_id); return; }
      if (n.kind === 'character_card') { openCharacterDetailModal(n.ref_id); return; }
      if (n.kind === 'text_note' || n.kind === 'text_label') { focusTextareaForNode(n.id); return; }
      if (n.kind === 'section') {
        const el = CV.domNodes.get(n.id);
        const ti = el && el.querySelector('[data-sec-title]');
        if (ti) { ti.focus({ preventScroll: true }); ti.select(); }
        return;
      }
      openNodeFullscreen(n);
    } else if (t.id === 'scene-canvas-el' || t.id === 'canvas-shell') {
      const wpt = screenToWorld(e.clientX, e.clientY);
      createNodeOfKind('text_note', wpt, { center: true });
    }
  });

  shell.addEventListener('contextmenu', e => {
    if (CV.suppressCtxUntil && Date.now() < CV.suppressCtxUntil) { e.preventDefault(); return; }
    const t = e.target;
    if (!(t instanceof Element)) return;
    if (t.closest('.cv-flick-rail, .cv-filter-bar, #cv-inspector, #cv-genpanel, #cv-imgpanel, #cv-settings-pop, .minimap')) return;
    e.preventDefault();
    const n = nodeFromEvent(e);
    if (n) {
      if (!S.canvasSel.has(n.id)) S.canvasSel = new Set([n.id]);
      syncNodesDom(); requestCanvasDraw();
      openNodeContextMenu(e.clientX, e.clientY, n);
      return;
    }
    const wid = hitWireAt(e.clientX, e.clientY);
    if (wid) { openWireContextMenu(e.clientX, e.clientY, wid); return; }
    const wpt = screenToWorld(e.clientX, e.clientY);
    openCanvasContextMenu(e.clientX, e.clientY, wpt);
  });

  shell.addEventListener('wheel', e => {
    const t = e.target;
    if (!(t instanceof Element)) return;
    if (t.closest('#cv-inspector, #cv-settings-pop')) return;
    if (t.closest('#cv-genpanel, #cv-imgpanel') && !(e.ctrlKey || e.metaKey)) return;
    if (t.closest('.exm-pop')) return;
    if (t.closest('.pe-scroll, .pe-modal-scroll, .gno-scroll')) return;
    e.preventDefault();
    const r = shell.getBoundingClientRect();
    const mx = e.clientX - r.left, my = e.clientY - r.top;
    const prefs = getPrefs();
    if (e.ctrlKey || e.metaKey || prefs.scrollZoom) {
      const unit = e.deltaMode === 1 ? 0.045 : 0.0022;
      let factor = Math.exp(-e.deltaY * unit);
      factor = Math.max(0.5, Math.min(2, factor));
      zoomAtScreen(mx, my, factor);
    } else {
      let dx = e.deltaX, dy = e.deltaY;
      if (e.deltaMode === 1) { dx *= 24; dy *= 24; }
      if (e.shiftKey && !dx) { dx = dy; dy = 0; }
      S.canvasCam.x += dx / S.canvasCam.zoom;
      S.canvasCam.y += dy / S.canvasCam.zoom;
      applyCamera();
    }
  }, { passive: false });

  // Trackpad / mouse hover on canvas wires
  shell.addEventListener('pointermove', e => {
    if (CV.drag) return;
    if (e.target && e.target.id === 'scene-canvas-el') {
      const wid = hitWireAt(e.clientX, e.clientY);
      if (wid !== (CV.hoverWireId || null)) {
        CV.hoverWireId = wid || '';
        e.target.style.cursor = wid ? 'pointer' : '';
        requestCanvasDraw();
      }
    } else if (CV.hoverWireId) {
      CV.hoverWireId = '';
      requestCanvasDraw();
    }
  });

  // OS file drag & drop
  shell.addEventListener('dragenter', e => {
    if (!e.dataTransfer || !Array.from(e.dataTransfer.types || []).includes('Files')) return;
    e.preventDefault();
    CV.dragDepth = (CV.dragDepth || 0) + 1;
    const ov = document.getElementById('cv-drop-overlay');
    if (ov) ov.style.display = 'flex';
  });
  shell.addEventListener('dragover', e => {
    if (!e.dataTransfer || !Array.from(e.dataTransfer.types || []).includes('Files')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  });
  shell.addEventListener('dragleave', e => {
    CV.dragDepth = Math.max(0, (CV.dragDepth || 1) - 1);
    if (!CV.dragDepth || e.clientX <= 0 || e.clientY <= 0 || e.clientX >= window.innerWidth - 1 || e.clientY >= window.innerHeight - 1) {
      CV.dragDepth = 0;
      const ov = document.getElementById('cv-drop-overlay');
      if (ov) ov.style.display = 'none';
    }
  });
  shell.addEventListener('drop', e => {
    if (!e.dataTransfer || !e.dataTransfer.files || !e.dataTransfer.files.length) return;
    e.preventDefault();
    CV.dragDepth = 0;
    const ov = document.getElementById('cv-drop-overlay');
    if (ov) ov.style.display = 'none';
    const wpt = screenToWorld(e.clientX, e.clientY);
    const cardEl = e.target && e.target.closest ? e.target.closest('.cv-node') : null;
    const targetNode = (cardEl && CV.nodes.get(cardEl.dataset.nid)) || nodeAtPoint(e.clientX, e.clientY, { skipSection: true });
    const attachToGenId = targetNode && targetNode.kind === 'gen_frame' ? targetNode.id : '';
    handleFilesUpload(e.dataTransfer.files, wpt, attachToGenId ? { attachToGenId } : {});
  });
}

function onShellPointerDown(e) {
  if (!(e.target instanceof Element)) return;
  if (e.target.closest('[data-cv-shot-act]')) { e.preventDefault(); e.stopPropagation(); return; }
  if (e.target.closest('.cv-assets-btn') || e.target.closest('#cv-assets-btn')) return;

  // Minimap click/drag to pan camera
  if (e.target.id === 'cv-minimap-canvas') {
    if (!getPrefs().minimap) return;
    e.preventDefault(); e.stopPropagation();
    drawMinimap();
    const cvs = e.target;
    const r = cvs.getBoundingClientRect();
    const mx = e.clientX - r.left, my = e.clientY - r.top;
    const m = mmRectCache;
    if (!m) return;
    const wx = (mx - m.ox) / m.s, wy = (my - m.oy) / m.s;
    const shell = document.getElementById('canvas-shell');
    const viewW = shell.clientWidth / S.canvasCam.zoom, viewH = shell.clientHeight / S.canvasCam.zoom;
    const inRect = wx >= S.canvasCam.x && wx <= S.canvasCam.x + viewW && wy >= S.canvasCam.y && wy <= S.canvasCam.y + viewH;
    const offX = inRect ? (wx - S.canvasCam.x) : viewW / 2;
    const offY = inRect ? (wy - S.canvasCam.y) : viewH / 2;
    CV.drag = { type: 'minimap', offX, offY, mx, my };
    onGlobalPointerMove(e);
    return;
  }

  // Resize handles
  const rhEl = e.target.closest('[data-rh]');
  if (rhEl && e.button === 0) {
    const n = CV.nodes.get(rhEl.dataset.rhNode);
    if (!n) return;
    if (n.kind === 'section' ? n.locked : isGeomLocked(n)) return;
    e.preventDefault(); e.stopPropagation();
    CV.drag = { type: 'resize', id: n.id, handle: rhEl.dataset.rh, sx: e.clientX, sy: e.clientY, ox: n.x, oy: n.y, ow: n.w, oh: n.h, moved: false };
    return;
  }

  // Wire port-out drag
  const po = e.target.closest('[data-port-out]');
  if (po && e.button === 0) {
    const id = po.dataset.portOut;
    const n = CV.nodes.get(id);
    if (!n) return;
    e.preventDefault(); e.stopPropagation();
    const wpt = screenToWorld(e.clientX, e.clientY);
    CV.wireDraft = { srcId: n.id, x: wpt.x, y: wpt.y };
    CV.wireSticky = false;
    CV.drag = { type: 'wire', srcId: n.id, sx: e.clientX, sy: e.clientY, startWpt: wpt, moved: false };
    return;
  }

  // Interactive UI guards (buttons, inputs, floating panels, rail, inspector)
  if (e.target.closest('button, input, select, textarea, a, label, [contenteditable="true"], [data-stop-drag], .cv-flick-rail, .cv-filter-bar, #cv-inspector, #cv-genpanel, #cv-sel-toolbar, #cv-wire-pill, #cv-pick-banner, #cv-settings-pop, .minimap, .cv-mm-show')) return;

  // Pan via middle mouse, right drag, Space, or Hand tool
  if (e.button === 1 || e.button === 2 || CV.spaceDown || window.__spaceDown || S.canvasTool === 'hand') {
    if (CV.pickRef) { /* keep pick mode armed while panning */ }
    CV.drag = { type: 'pan', sx: e.clientX, sy: e.clientY, cx: S.canvasCam.x, cy: S.canvasCam.y, right: e.button === 2, moved: false };
    if (e.button !== 2) e.preventDefault();
    return;
  }

  if (e.button !== 0) return;

  // Pick-reference / wire pick click
  if (CV.pickRef) {
    const pn = nodeFromEvent(e) || nodeAtPoint(e.clientX, e.clientY, { skipSection: true });
    if (pn) { e.preventDefault(); handlePickTarget(pn, e); return; }
  }

  if (CV.wireSticky && CV.wireDraft) {
    const wn = nodeFromEvent(e) || nodeAtPoint(e.clientX, e.clientY, { skipSection: true });
    if (wn && wn.id !== CV.wireDraft.srcId) { handlePickTarget(wn, e); return; }
    CV.wireSticky = false; CV.wireDraft = null; syncPickBanner(); requestCanvasDraw();
  }

  const n = nodeFromEvent(e);
  if (n) {
    CV.selectedEdgeId = '';
    if (e.metaKey || e.ctrlKey) {
      const s = new Set(S.canvasSel);
      if (s.has(n.id)) s.delete(n.id); else s.add(n.id);
      S.canvasSel = s;
    } else if (e.shiftKey) {
      const s = new Set(S.canvasSel); s.add(n.id); S.canvasSel = s;
    } else if (!S.canvasSel.has(n.id)) {
      S.canvasSel = new Set([n.id]);
    }
    syncNodesDom();
    syncSelectionToolbar();
    syncWirePill();
    renderInspector({ force: false });
    requestCanvasDraw();

    const plainSingle = !e.metaKey && !e.ctrlKey && !e.shiftKey && S.canvasSel.size === 1 && S.canvasSel.has(n.id);
    const gSel = genForNode(n);
    const stagedImgCard = (n.kind === 'gen_frame' || n.kind === 'gen_image') && gSel && gSel.status === 'staged';
    if (plainSingle && stagedImgCard) {
      if (imagePanelAnchorId() !== n.id) openImagePanel({ nodeId: n.id, genId: gSel.id });
    } else if (isImagePanelOpen()) {
      closeImagePanel();
    }

    const canStart = n.kind === 'section' || !isGeomLocked(n);
    if (!canStart) return;
    const moveIds = computeMovableMoveSet(S.canvasSel);
    const origs = {};
    for (const id of moveIds) {
      const mn = CV.nodes.get(id);
      if (mn) origs[id] = { x: mn.x, y: mn.y, w: mn.w, h: mn.h, parent_id: mn.parent_id || '', locked: mn.locked };
    }
    CV.drag = { type: 'move', sx: e.clientX, sy: e.clientY, origs, ids: moveIds, moved: false, primaryId: n.id, prevSel: new Set(S.canvasSel) };
  } else {
    if (isImagePanelOpen()) closeImagePanel();
    const wpt = screenToWorld(e.clientX, e.clientY);
    CV.selectedEdgeId = '';
    CV.drag = { type: 'marquee', sx: e.clientX, sy: e.clientY, wx0: wpt.x, wy0: wpt.y, x1: wpt.x, y1: wpt.y, moved: false, additive: e.shiftKey || e.metaKey || e.ctrlKey, initialSel: new Set(S.canvasSel) };
    if (!e.shiftKey && !e.metaKey && !e.ctrlKey) {
      S.canvasSel.clear();
      updateSelectionClassesFast();
      syncHandles(); syncSelectionToolbar(); renderInspector({ force: false });
    }
    syncWirePill();
    requestCanvasDraw();
  }
}

// ---------------- Global pointer handlers (bound once) ----------------

function onGlobalPointerMove(e) {
  // Sticky rubber-band wire follow cursor when no pointer drag active
  if (!CV.drag) {
    if (CV.wireSticky && CV.wireDraft) {
      const wpt = screenToWorld(e.clientX, e.clientY);
      CV.wireDraft.x = wpt.x; CV.wireDraft.y = wpt.y;
      const hn = nodeAtPoint(e.clientX, e.clientY, { skipSection: true });
      CV.wireHoverId = hn ? hn.id : '';
      requestCanvasDraw();
    }
    return;
  }
  const d = CV.drag;
  if (!isCanvasSurfaceTab()) { CV.drag = null; return; }
  const cam = S.canvasCam;

  if (d.type === 'pan') {
    if (Math.hypot(e.clientX - d.sx, e.clientY - d.sy) > 4) d.moved = true;
    cam.x = d.cx - (e.clientX - d.sx) / cam.zoom;
    cam.y = d.cy - (e.clientY - d.sy) / cam.zoom;
    applyCamera();
    const shell = document.getElementById('canvas-shell');
    if (shell) shell.style.cursor = 'grabbing';
    return;
  }

  if (d.type === 'marquee') {
    const wpt = screenToWorld(e.clientX, e.clientY);
    if (Math.hypot(e.clientX - d.sx, e.clientY - d.sy) > 3) d.moved = true;
    if (!d.moved) return;
    d.x1 = wpt.x; d.y1 = wpt.y;
    CV.marquee = { x0: d.wx0, y0: d.wy0, x1: d.x1, y1: d.y1 };
    const hits = computeMarqueeHits(d.wx0, d.wy0, d.x1, d.y1);
    const next = d.additive ? new Set([...d.initialSel, ...hits]) : hits;
    S.canvasSel = next;
    updateSelectionClassesFast();
    syncHandles();
    syncSelectionToolbar();
    requestCanvasDraw();
    return;
  }

  if (d.type === 'move') {
    const dx = (e.clientX - d.sx) / cam.zoom, dy = (e.clientY - d.sy) / cam.zoom;
    if (Math.hypot((e.clientX - d.sx), (e.clientY - d.sy)) > 4) d.moved = true;
    if (!d.moved) return;
    for (const id of d.ids) {
      const n = CV.nodes.get(id), o = d.origs[id];
      if (!n || !o) continue;
      n.x = o.x + dx; n.y = o.y + dy;
      const el = CV.domNodes.get(id);
      if (el) { el.style.left = `${n.x}px`; el.style.top = `${n.y}px`; }
    }
    const p = CV.nodes.get(d.primaryId);
    if (p) {
      const exclude = new Set([p.id, ...descendantIds(p.id)]);
      const sec = findSectionAtPoint(p.x + p.w / 2, p.y + p.h / 2, exclude, true, p.canvas_id);
      d.hoverSecId = sec && sec.id !== p.parent_id ? sec.id : '';
    }
    syncMediaPositions();
    syncHandles();
    syncSelectionToolbar();
    requestCanvasDraw();
    return;
  }

  if (d.type === 'resize') {
    const n = CV.nodes.get(d.id);
    if (!n) return;
    const dx = (e.clientX - d.sx) / cam.zoom, dy = (e.clientY - d.sy) / cam.zoom;
    if (Math.hypot(e.clientX - d.sx, e.clientY - d.sy) > 3) d.moved = true;
    const minW = n.kind === 'section' ? 220 : n.kind === 'text_label' ? 80 : 200;
    const minH = n.kind === 'section' ? 140 : n.kind === 'text_label' ? 36 : n.kind === 'audio_ref' ? 120 : 150;
    let nx = d.ox, ny = d.oy, nw = d.ow, nh = d.oh;
    const h = d.handle;
    if (h.includes('e')) nw = Math.max(minW, d.ow + dx);
    if (h.includes('s')) nh = Math.max(minH, d.oh + dy);
    if (h.includes('w')) { nw = Math.max(minW, d.ow - dx); nx = d.ox + (d.ow - nw); }
    if (h.includes('n')) { nh = Math.max(minH, d.oh - dy); ny = d.oy + (d.oh - nh); }
    n.x = nx; n.y = ny; n.w = nw; n.h = nh;
    const el = CV.domNodes.get(d.id);
    if (el) {
      el.style.left = `${nx}px`; el.style.top = `${ny}px`;
      el.style.width = `${nw}px`; el.style.height = `${nh}px`;
    }
    syncMediaPositions();
    syncHandles();
    requestCanvasDraw();
    return;
  }

  if (d.type === 'wire') {
    const wpt = screenToWorld(e.clientX, e.clientY);
    if (Math.hypot(e.clientX - d.sx, e.clientY - d.sy) > 5) d.moved = true;
    if (CV.wireDraft) { CV.wireDraft.x = wpt.x; CV.wireDraft.y = wpt.y; }
    const t = nodeAtPoint(e.clientX, e.clientY, { skipSection: true, excludeId: d.srcId });
    CV.wireHoverId = t ? t.id : '';
    requestCanvasDraw();
    return;
  }

  if (d.type === 'minimap') {
    const cvs = document.getElementById('cv-minimap-canvas');
    if (!cvs || !mmRectCache) return;
    const r = cvs.getBoundingClientRect();
    const mx = e.clientX - r.left, my = e.clientY - r.top;
    const wx = (mx - mmRectCache.ox) / mmRectCache.s, wy = (my - mmRectCache.oy) / mmRectCache.s;
    cam.x = wx - d.offX;
    cam.y = wy - d.offY;
    applyCamera();
  }
}

async function afterMoveDropToGen(d, clientX, clientY) {
  if (!d || !Array.isArray(d.ids)) return;
  let imgNodes = d.ids.map(id => CV.nodes.get(id)).filter(isCanvasImageRefNode);
  if (!imgNodes.length) return;

  const pnl = document.getElementById('cv-imgpanel');
  if (isImagePanelOpen() && pnl && pnl.style.display !== 'none') {
    const r = pnl.getBoundingClientRect();
    if (clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom) {
      await addRefsToImagePanel(imgNodes.map(n => n.id), { wire: true });
      return;
    }
  }

  const shellEl = document.getElementById('canvas-shell');
  const sr = shellEl ? shellEl.getBoundingClientRect() : { left: 0, top: 0 };
  const cam = S.canvasCam;
  const wx = cam.x + (clientX - sr.left) / cam.zoom;
  const wy = cam.y + (clientY - sr.top) / cam.zoom;
  const prim = CV.nodes.get(d.primaryId);
  const primCx = prim ? prim.x + prim.w / 2 : wx;
  const primCy = prim ? prim.y + prim.h / 2 : wy;
  const nonDraggedGen = Array.from(CV.nodes.values()).filter(n => !d.ids.includes(n.id) && n.kind === 'gen_frame' && !n.locked);
  let target = nonDraggedGen.find(n => wx >= n.x && wx <= n.x + n.w && wy >= n.y && wy <= n.y + n.h)
    || nonDraggedGen.find(n => primCx >= n.x && primCx <= n.x + n.w && primCy >= n.y && primCy <= n.y + n.h)
    || null;
  if (!target) return;
  imgNodes = imgNodes.filter(n => n.id !== target.id);
  if (!imgNodes.length) return;

  const ops = [];
  imgNodes.forEach((n, i) => {
    if (!CV.edges.some(ed => ed.src_id === n.id && ed.dst_id === target.id && ed.role !== 'prompt')) {
      ops.push({ op: 'edge_add', src_id: n.id, dst_id: target.id, role: 'identity' });
    }
    if (!isGeomLocked(n)) {
      const col = Math.floor(i / 2);
      const row = i % 2;
      const px = target.x - 430 - col * 420;
      const py = target.y + row * 310;
      ops.push({ op: 'update', id: n.id, x: Math.round(px), y: Math.round(py) });
    }
  });
  if (ops.length) await runBatchAndSync(target.canvas_id, ops, { silentSkip: true }).catch(() => null);
  if (isImagePanelOpen() && imagePanelAnchorId() === target.id) {
    await addRefsToImagePanel(imgNodes.map(n => n.id), { wire: false, toast: false });
    syncImagePanelWiredRefs();
  }
  toast(`Added ${imgNodes.length} image(s) as references to generation card`);
}

function onGlobalPointerUp(e) {
  const d = CV.drag;
  if (!d) return;
  CV.drag = null;
  const shell = document.getElementById('canvas-shell');
  if (shell) shell.style.cursor = '';

  if (d.type === 'pan') {
    applyCamera();
    if (d.right && d.moved) CV.suppressCtxUntil = Date.now() + 260;
    return;
  }

  if (d.type === 'marquee') {
    if (d.moved) {
      const hits = computeMarqueeHits(d.wx0, d.wy0, d.x1, d.y1);
      S.canvasSel = d.additive ? new Set([...d.initialSel, ...hits]) : hits;
    } else if (e && !d.additive) {
      const wid = hitWireAt(e.clientX, e.clientY);
      if (wid && !nodeAtPoint(e.clientX, e.clientY, {})) {
        CV.selectedEdgeId = wid;
        S.canvasSel.clear();
        CV.marquee = null;
        syncAll();
        return;
      }
    }
    CV.marquee = null;
    syncAll();
    return;
  }

  if (d.type === 'move') {
    if (!d.moved) {
      if (e && !e.shiftKey && !e.ctrlKey && !e.metaKey && S.canvasSel.size > 1 && S.canvasSel.has(d.primaryId)) {
        S.canvasSel = new Set([d.primaryId]);
      }
      syncAll();
      return;
    }
    flushAllNoteSaves();
    const opsByCanvas = {};
    const pushOp = (cid, op) => { if (!opsByCanvas[cid]) opsByCanvas[cid] = []; opsByCanvas[cid].push(op); };
    const movedSectionIds = new Set(d.ids.filter(id => (CV.nodes.get(id) || {}).kind === 'section'));

    const lockedSecsMoved = new Set();
    for (const id of d.ids) {
      const n = CV.nodes.get(id);
      if (n && n.kind === 'section' && n.locked) {
        lockedSecsMoved.add(n.id);
        pushOp(n.canvas_id, { op: 'update', id: n.id, locked: 0 });
      }
    }
    for (const id of d.ids) {
      const n = CV.nodes.get(id), o = d.origs[id];
      if (!n || !o) continue;
      pushOp(n.canvas_id, { op: 'update', id: n.id, x: Math.round(n.x), y: Math.round(n.y) });
    }

    // Spatial section membership on drop (unlocked target sections only)
    for (const id of d.ids) {
      const n = CV.nodes.get(id), o = d.origs[id];
      if (!n || !o || n.kind === 'section') continue;
      // Keep children inside a section that moved together with them
      if (n.parent_id && movedSectionIds.has(n.parent_id) && d.ids.includes(n.parent_id)) continue;
      const excl = new Set([n.id, ...descendantIds(n.id)]);
      for (const msid of movedSectionIds) excl.add(msid);
      const sec = findSectionAtPoint(n.x + n.w / 2, n.y + n.h / 2, excl, true, n.canvas_id);
      const targetPid = sec ? sec.id : '';
      if (targetPid !== (o.parent_id || '')) {
        n.parent_id = targetPid;
        pushOp(n.canvas_id, { op: 'reparent', id: n.id, node_ids: [n.id], parent_id: targetPid });
      }
    }

    for (const secId of lockedSecsMoved) {
      const sn = CV.nodes.get(secId);
      if (sn) pushOp(sn.canvas_id, { op: 'update', id: secId, locked: 1 });
    }
    runBatchesByCanvas(opsByCanvas).then(() => {
      afterMoveDropToGen(d, e.clientX, e.clientY).catch(() => {});
      syncAll();
    });
    return;
  }

  if (d.type === 'resize') {
    const n = CV.nodes.get(d.id);
    if (n && d.moved) {
      runBatchAndSync(n.canvas_id, [{ op: 'update', id: n.id, x: Math.round(n.x), y: Math.round(n.y), w: Math.round(n.w), h: Math.round(n.h) }], { silentSkip: true });
    } else {
      syncAll();
    }
    return;
  }

  if (d.type === 'wire') {
    CV.wireDraft = null;
    CV.wireHoverId = '';
    requestCanvasDraw();
    if (!d.moved) {
      // Simple click on port: arm sticky click-to-target wire
      const src = CV.nodes.get(d.srcId);
      if (src) {
        CV.wireDraft = { srcId: src.id, x: src.x + src.w, y: src.y + src.h / 2 };
        CV.wireSticky = true;
        CV.pickRef = { dir: 'out', srcId: src.id, role: null };
        syncPickBanner();
        requestCanvasDraw();
      }
      return;
    }
    const target = nodeAtPoint(e.clientX, e.clientY, { skipSection: true, excludeId: d.srcId });
    const src = CV.nodes.get(d.srcId);
    if (target && src) openRolePickerMenu(e.clientX, e.clientY, src, target);
    else if (src && src.kind === 'text_note' && !target) {
      // Dropped note wire on empty canvas: offer quick linked generation creation
      const emptyOffer = [{
        label: '+ Create linked Image from note',
        icon: 'spark', subtitle: 'Uses note prompt & default image model',
        action: async () => {
          if (!(src.body || '').trim()) { toast('Write a prompt in the note first', true); return; }
          const pm = pickModel('frame');
          try {
            const res = await api('/api/v1/text-nodes/generate', 'POST', {
              text_node_id: src.id, canvas_id: src.canvas_id, kind: 'frame', model: pm.model, provider: pm.provider, aspect_ratio: getPrefsRatioInit(),
            });
            await handleStageResult(res);
          } catch (err) { toast(err.message || 'Generate failed', true); }
        },
      }];
      showExtMenu(e.clientX, e.clientY, emptyOffer);
    }
  }
}

// ---------------- Pick reference mode ----------------

function cancelPickMode() {
  CV.pickRef = null;
  CV.wireDraft = null;
  CV.wireSticky = false;
  CV.wireHoverId = '';
  syncPickBanner();
  if (S.inspectorOpen) renderInspector({ force: false });
  syncNodesDom();
  requestCanvasDraw();
}

async function handlePickTarget(targetNode, ev) {
  const pr = CV.pickRef;
  if (!pr || !targetNode) return;
  if (pr.dir === 'in') {
    if (pr.notesOnly && targetNode.kind !== 'text_note') { toast('Pick a text note for prompt sync', true); return; }
    const dst = CV.nodes.get(pr.targetId);
    const role = pr.role || 'identity';
    CV.pickRef = null; CV.wireDraft = null; CV.wireSticky = false;
    syncPickBanner();
    if (!dst) return;
    await createWireBetween(targetNode, dst, role);
    if (S.inspectorOpen) renderInspector({ force: true });
  } else {
    const src = CV.nodes.get(pr.srcId);
    const role = pr.role || null;
    CV.pickRef = null; CV.wireDraft = null; CV.wireSticky = false;
    syncPickBanner();
    if (!src) return;
    if (role) await createWireBetween(src, targetNode, role);
    else openRolePickerMenu(ev ? ev.clientX : 200, ev ? ev.clientY : 200, src, targetNode);
  }
}

// ---------------- Keyboard, paste, locate, custom events ----------------

function isTypingTarget(t) {
  if (!t || !t.tagName) return false;
  const tag = t.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || !!t.isContentEditable || !!(t.closest && t.closest('.exm-pop'));
}

function onGlobalKeyDown(e) {
  if (!isCanvasSurfaceTab()) return;
  if (document.getElementById('flk-stage3d-overlay')) return;
  if (document.getElementById('flk-perf-studio-overlay') || document.getElementById('flk-gnm-studio-overlay')) return;
  const shell = document.getElementById('canvas-shell');
  if (!shell) return;
  if (document.querySelector('.modal-backdrop')) return;

  if (e.code === 'Space' && !isTypingTarget(e.target)) {
    CV.spaceDown = true;
    e.preventDefault();
    return;
  }
  if (e.key === 'Escape') {
    if (CV.drag) {
      // Cancel active move/resize visually by reloading from server
      const d = CV.drag;
      CV.drag = null; CV.marquee = null;
      loadCanvasData({ quiet: true }).then(() => { syncAll(); });
    }
    return;
  }

  if (e.repeat) return;
  const activeEl = document.activeElement;
  const inVideoCtl = el => !!(el && el.closest && el.closest('.cv-video-slot') && !(el.tagName === 'INPUT' && !['range', 'button', 'checkbox', 'radio'].includes(String(el.type || '').toLowerCase())));
  const inInput = (isTypingTarget(e.target) || isInputFocused()) && !inVideoCtl(e.target) && !inVideoCtl(activeEl);
  const mod = e.ctrlKey || e.metaKey;

  if (mod) {
    if (e.altKey) return;
    const k = e.key.toLowerCase();
    if (k === 'z' || k === 'k' || k === 's') return; // app.js handles Ctrl+Z and Ctrl+K
    if (inInput) return;
    if (k === 'd') { e.preventDefault(); duplicateNodes(); }
    else if (k === 'a') { e.preventDefault(); selectAllVisible(); }
    else if (k === 'c') {
      if (S.canvasSel.size) { e.preventDefault(); copySelectionToClipboard(); }
    } else if (k === '0') { e.preventDefault(); setZoom100Center(); }
    else if (k === '1') { e.preventDefault(); fitNodes(); }
    return;
  }

  if (inInput || e.altKey) return;

  const k = e.key;
  const lk = k.toLowerCase();

  if (lk === 'd') {
    const selEnh = Array.from(S.canvasSel).map(id => CV.nodes.get(id)).filter(n => n && n.kind === 'prompt_enh');
    if (selEnh.length) { e.preventDefault(); toggleEnhBypassForNodes(selEnh.map(n => n.id)); return; }
    const selGuides = Array.from(S.canvasSel).map(id => CV.nodes.get(id)).filter(n => n && n.kind === 'guide_node');
    if (selGuides.length) { e.preventDefault(); toggleGuideBypassForNodes(selGuides.map(n => n.id)); return; }
  }
  if (lk === 'v') { setTool('select'); }
  else if (lk === 'h') { setTool('hand'); }
  else if (lk === 'n' || lk === 't') { e.preventDefault(); createNodeOfKind('text_note', viewportCenterWorld()); }
  else if (lk === 's') { e.preventDefault(); createNodeOfKind('section', viewportCenterWorld()); }
  else if (lk === 'i' || lk === 'g') { e.preventDefault(); createImagePlaceholderAndOpenPanel(); }
  else if (k === 'Delete' || k === 'Backspace') { e.preventDefault(); deleteNodes(); }
  else if (k === 'Enter') { runSelectedStaged(); }
  else if (k === '+' || k === '=') { e.preventDefault(); zoomStep(1.2); }
  else if (k === '-' || k === '_') { e.preventDefault(); zoomStep(1 / 1.2); }
  else if (k === '0') { e.preventDefault(); fitNodes(); }
  else if (lk === 'f') {
    e.preventDefault();
    if (e.shiftKey) document.body.classList.toggle('focus-mode');
    else {
      const s = Array.from(S.canvasSel).map(id => CV.nodes.get(id)).filter(Boolean);
      fitNodes(s.length ? s : null);
    }
  } else if (lk === 'l' && e.shiftKey) {
    createNodeOfKind('text_label', viewportCenterWorld());
  }
}

function setZoom100Center() {
  const shell = document.getElementById('canvas-shell');
  if (!shell) return;
  const cam = S.canvasCam;
  const wx = cam.x + (shell.clientWidth / 2) / cam.zoom;
  const wy = cam.y + (shell.clientHeight / 2) / cam.zoom;
  cam.zoom = 1;
  centerOnWorld(wx, wy);
}

function onGlobalKeyUp(e) {
  if (e.code === 'Space') {
    CV.spaceDown = false;
    const shell = document.getElementById('canvas-shell');
    if (shell) shell.style.cursor = '';
  }
}

async function runSelectedStaged() {
  const ids = Array.from(S.canvasSel);
  const gids = [];
  for (const id of ids) {
    const n = CV.nodes.get(id);
    if (!n) continue;
    const g = genForNode(n);
    if (g && g.status === 'staged' && !gids.includes(g.id)) gids.push(g.id);
  }
  if (!gids.length) return;
  for (const gid of gids) await runGenById(gid);
}

function copySelectionToClipboard() {
  const ids = new Set(S.canvasSel);
  for (const id of Array.from(ids)) {
    const n = CV.nodes.get(id);
    if (n && n.kind === 'section') for (const d of descendantIds(id)) ids.add(d);
  }
  const nodes = Array.from(ids).map(id => CV.nodes.get(id)).filter(Boolean).map(n => ({ ...n, _color: nodeColor(n.id) }));
  const idSet = new Set(nodes.map(n => n.id));
  const edges = CV.edges.filter(e => idSet.has(e.src_id) && idSet.has(e.dst_id)).map(e => ({ ...e }));
  CV.clipboard = { nodes, edges };
  toast(`Copied ${nodes.length} item(s) — Ctrl+V to paste`);
}

function pasteClipboardNodes(dropWorld) {
  const cb = CV.clipboard;
  if (!cb || !cb.nodes.length) return;
  const idMap = new Map();
  for (const n of cb.nodes) idMap.set(n.id, nodeUid('n'));
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const n of cb.nodes) {
    if (n.x < minX) minX = n.x;
    if (n.y < minY) minY = n.y;
    if (n.x + n.w > maxX) maxX = n.x + n.w;
    if (n.y + n.h > maxY) maxY = n.y + n.h;
  }
  const targetCid = defaultCanvasId();
  let anchorX = minX, anchorY = minY;
  if (dropWorld) { anchorX = dropWorld.x - (maxX - minX) / 2; anchorY = dropWorld.y - (maxY - minY) / 2; }
  else {
    const vc = viewportCenterWorld();
    anchorX = vc.x - (maxX - minX) / 2; anchorY = vc.y - (maxY - minY) / 2;
  }
  const opsByCanvas = {};
  const pushOp = (cid, op) => { if (!opsByCanvas[cid]) opsByCanvas[cid] = []; opsByCanvas[cid].push(op); };
  for (const n of cb.nodes) {
    const newParent = n.parent_id && idMap.has(n.parent_id) ? idMap.get(n.parent_id) : '';
    const op = {
      op: 'add', id: idMap.get(n.id), kind: n.kind, ref_id: n.ref_id || '',
      title: n.title || '', body: n.body || '', parent_id: newParent,
      x: Math.round(anchorX + (n.x - minX)), y: Math.round(anchorY + (n.y - minY)),
      w: n.w, h: n.h,
    };
    if (n._color) op.color = n._color;
    pushOp(n.canvas_id || targetCid, op);
  }
  for (const e of cb.edges) {
    if (idMap.has(e.src_id) && idMap.has(e.dst_id)) {
      pushOp(targetCid, { op: 'edge_add', id: nodeUid('e'), src_id: idMap.get(e.src_id), dst_id: idMap.get(e.dst_id), role: e.role, label: e.label || '' });
    }
  }
  const newIds = cb.nodes.map(n => idMap.get(n.id));
  runBatchesByCanvas(opsByCanvas).then(async () => {
    await loadCanvasData({ quiet: true }).catch(() => {});
    S.canvasSel = new Set(newIds);
    syncAll();
    toast(`Pasted ${newIds.length} item(s)`);
  });
}

function onGlobalPaste(e) {
  if (!isCanvasSurfaceTab()) return;
  if (document.getElementById('flk-stage3d-overlay')) return;
  if (document.getElementById('flk-perf-studio-overlay') || document.getElementById('flk-gnm-studio-overlay')) return;
  if (isInputFocused() || document.querySelector('.modal-backdrop')) return;
  if (shouldIgnoreCanvasPaste()) { e.preventDefault(); e.stopImmediatePropagation(); return; }
  const shell = document.getElementById('canvas-shell');
  if (!shell) return;
  const cd = e.clipboardData;
  if (cd && cd.files && cd.files.length) {
    e.preventDefault();
    handleFilesUpload(cd.files, viewportCenterWorld());
    return;
  }
  if (cd && cd.items) {
    const files = [];
    for (const it of cd.items) {
      if (it.kind === 'file') { const f = it.getAsFile(); if (f) files.push(f); }
    }
    if (files.length) {
      e.preventDefault();
      handleFilesUpload(files, viewportCenterWorld());
      return;
    }
  }
  if (CV.clipboard && CV.clipboard.nodes.length) {
    e.preventDefault();
    pasteClipboardNodes(viewportCenterWorld());
  }
}

async function handleLocateNodeEvent(e) {
  const d = (e && e.detail) || {};
  let nodeId = d.nodeId || '';
  if (!nodeId && d.nodeIds && d.nodeIds.length) nodeId = d.nodeIds[0];
  if (!nodeId) return;

  if (!isCanvasSurfaceTab()) {
    if (window.__appActions && window.__appActions.switchTab) await window.__appActions.switchTab('canvas');
    else return;
  }
  await renderSceneCanvasView();

  let n = CV.nodes.get(nodeId);
  if (!n || !visibleNodesForRender().some(v => v.id === nodeId)) {
    const found = await findSceneForNode(nodeId, d.sceneId, d.canvasId);
    if (!found) { toast('Node not found on project canvases', true); return; }
    if (found.realNodeId) nodeId = found.realNodeId;
    const f = cvFilters();
    f.sceneMode = 'active';
    f.query = '';
    S.activeSceneId = found.sceneId;
    n = found.payload.nodes.find(x => x.id === nodeId) || n;
    await loadCanvasData({ quiet: true });
    await renderSceneCanvasView();
  }
  const targetId = CV.nodes.has(nodeId) ? nodeId : (n && n.id);
  if (!targetId) return;
  focusNodeById(targetId, true);
  if (d.openInspector !== false) toggleInspector(true);
  setTimeout(() => { if (CV.hooks.draw) CV.hooks.draw(); }, 50);
}

async function findSceneForNode(nodeId, hintSceneId, hintCanvasId) {
  try {
    const loc = await api('/api/v1/nodes/locate', 'POST', { node_id: nodeId || '', take_id: '' });
    if (loc && loc.node_id) {
      const cid = loc.canvas_id || '';
      const p = cid ? await api(`/api/v1/canvases/${encodeURIComponent(cid)}`).catch(() => null) : null;
      if (p) {
        const realId = loc.node_id || nodeId;
        const hit = (p.nodes || []).find(n => n.id === realId);
        if (hit || !nodeId) return { sceneId: loc.scene_id || (p.canvas && p.canvas.scene_id) || hintSceneId || '', payload: p, realNodeId: realId !== nodeId ? realId : undefined };
      }
    }
  } catch {}
  // Try hinted scene/canvas first
  if (hintSceneId) {
    const p = await api(`/api/v1/canvases/by-scene/${encodeURIComponent(hintSceneId)}`).catch(() => null);
    if (p && (p.nodes || []).some(n => n.id === nodeId)) return { sceneId: hintSceneId, payload: p };
    if (p && (p.nodes || []).some(n => n.ref_id === nodeId)) {
      const real = p.nodes.find(n => n.ref_id === nodeId).id;
      nodeId = real;
      return { sceneId: hintSceneId, payload: p, realNodeId: real };
    }
  }
  if (hintCanvasId) {
    const p = await api(`/api/v1/canvases/${encodeURIComponent(hintCanvasId)}`).catch(() => null);
    if (p && (p.nodes || []).some(n => n.id === nodeId)) {
      return { sceneId: (p.canvas && p.canvas.scene_id) || hintSceneId, payload: p };
    }
  }
  const scenes = allSceneRows();
  for (let i = 0; i < scenes.length; i += 10) {
    const chunk = scenes.slice(i, i + 10);
    const res = await Promise.all(chunk.map(s => api(`/api/v1/canvases/by-scene/${encodeURIComponent(s.id)}`).then(p => ({ s, p })).catch(() => null)));
    for (const r of res) {
      if (r && r.p && (r.p.nodes || []).some(n => n.id === nodeId)) return { sceneId: r.s.id, payload: r.p };
    }
  }
  return null;
}

function openEntityForNode(n) {
  if (!n) return;
  if (n.kind === 'character_card') { openCharacterDetailModal(n.ref_id); return; }
  if (n.kind === 'location_card') {
    S.bibleTab = 'locations'; S.bibleLocId = n.ref_id;
    if (window.__appActions && window.__appActions.switchTab) window.__appActions.switchTab('bibles');
    return;
  }
  if (n.kind === 'prop_card') {
    S.bibleTab = 'props';
    if (window.__appActions && window.__appActions.switchTab) window.__appActions.switchTab('bibles');
  }
}

async function focusNodeIdByIdWithScene(nodeId) {
  if (CV.nodes.has(nodeId)) { focusNodeById(nodeId, true); return; }
  await handleLocateNodeEvent({ detail: { nodeId } });
}

// ---------------- Global once-only listeners & registration ----------------

function bindGlobalListenersOnce() {
  initImageStudioPanel();
  // Also install CV hooks & actions on every render so they always point at live functions
  CV.hooks.loadCanvasData = loadCanvasData;
  CV.hooks.syncAll = syncAll;
  CV.hooks.syncCardDom = () => { syncNodesDom(); requestCanvasDraw(); };
  CV.hooks.rebuildIndex = rebuildIndex;
  CV.hooks.draw = requestCanvasDraw;
  CV.hooks.applyCamera = applyCamera;
  CV.hooks.syncGenPanel = syncGenPanel;
  CV.hooks.drawMinimap = () => drawMinimap();
  CV.hooks.syncMinimapVisibility = () => drawMinimap();
  CV.hooks.fitNodes = (nodesIn) => fitNodes(nodesIn);
  CV.hooks.onNoteTyped = () => { if (CV.genPanel.open) syncGenPanel(); };
  CV.hooks.syncInspector = () => renderInspector({ force: false });

  initPromptEnhHooks({
    deleteNodes: ids => deleteNodes(ids),
    loadCanvasData: opts => loadCanvasData(opts || { quiet: true }),
    syncAll: () => syncAll(),
    findSectionAtPoint: (wx, wy, ex, unl, cid) => findSectionAtPoint(wx, wy, ex, unl, cid),
  });
  initGuideHooks({ syncAll: () => syncAll() });
  ensureGuideCatalog().catch(() => {});

  CV.actions = {
    createNoteAtCenter: () => createNodeOfKind('text_note', viewportCenterWorld()),
    selectAll: selectAllVisible,
    openGenPanelForNote: (id, kind) => openGenPanelFor(id, kind || 'frame'),
    focusNodeId: id => focusNodeIdByIdWithScene(id),
    duplicateSelected: ids => duplicateNodes(ids),
    deleteNodes: ids => deleteNodes(ids),
    openEntity: n => openEntityForNode(n),
    armWireFrom: id => wireRefFromMenuOrPick(CV.nodes.get(id), null),
    uploadFilesFlow: (opts) => triggerUploadPicker(opts || {}),
    applyTheme: applyTheme,
    syncWiresLabel: syncWiresLabel,
  };

  window.__cvModel = () => ({
    items: visibleNodesForRender().map(n => ({
      kind: n.kind, id: n.id, ref_id: n.ref_id, title: n.title,
      x: n.x, y: n.y, w: n.w, h: n.h, canvas_id: n.canvas_id, parent_id: n.parent_id,
      takeStatus: (takeForNode(n) || {}).status || '',
    })),
    groups: Array.from(CV.nodes.values()).filter(n => n.kind === 'section').map(n => ({
      id: n.id, title: n.title, x: n.x, y: n.y, w: n.w, h: n.h, locked: n.locked, collapsed: isSectionCollapsed(n.id), sceneId: n.scene_id,
    })),
    cam: { ...S.canvasCam },
    sel: Array.from(S.canvasSel),
  });

  if (globalListenersBound || window.__cvListenersBound) return;
  globalListenersBound = true;
  window.__cvListenersBound = true;

  window.addEventListener('pointermove', onGlobalPointerMove);
  window.addEventListener('pointerup', onGlobalPointerUp);
  window.addEventListener('pointercancel', onGlobalPointerUp);
  window.addEventListener('keydown', onGlobalKeyDown);
  window.addEventListener('keyup', onGlobalKeyUp);
  window.addEventListener('blur', () => { CV.spaceDown = false; });
  window.addEventListener('paste', onGlobalPaste);

  window.addEventListener('flick:locate-node', e => { handleLocateNodeEvent(e).catch(err => console.warn(err)); });
  window.addEventListener('flick:refresh-canvas', async () => {
    if (!isCanvasSurfaceTab() || !document.getElementById('canvas-shell')) return;
    await loadCanvasData({ quiet: true }).catch(() => {});
    syncAll();
  });
  window.addEventListener('flick:enh-changed', () => {
    if (!isCanvasSurfaceTab() || !document.getElementById('cv-world')) return;
    syncNodesDom(); requestCanvasDraw();
  });
  window.addEventListener('flick:guide-changed', () => {
    if (!isCanvasSurfaceTab() || !document.getElementById('cv-world')) return;
    syncNodesDom(); requestCanvasDraw();
  });
  window.addEventListener('flick:enh-preview-updated', () => {
    if (!isCanvasSurfaceTab() || !document.getElementById('cv-world')) return;
    refreshEnhCardsDom(); requestCanvasDraw();
  });
  window.addEventListener('flick-canvas-redraw', () => {
    if (!isCanvasSurfaceTab()) return;
    if (!document.getElementById('canvas-shell')) return;
    syncNodesDom();
    syncSelectionToolbar();
    syncWirePill();
    requestCanvasDraw();
  });
  window.addEventListener('flick:open-video-panel', e => {
    const d = (e && e.detail) || {};
    if (d.genId && !d.nodeId) openVideoGenSettings(d.genId, d).catch(err => toast(err.message || 'Could not open video settings', true));
    else if (d.nodeId) openVideoPanelForNode(d.nodeId, d).catch(err => toast(err.message || 'Could not open video panel', true));
  });
  window.addEventListener('flick:escape', () => {
    if (!isCanvasSurfaceTab()) return;
    const hadUi = !!(CV.pickRef || CV.selectedEdgeId || CV.settingsOpen || CV.genPanel.open || CV.wireDraft || CV.marquee || isImagePanelOpen() || isVideoPanelOpen());
    CV.pickRef = null; CV.wireDraft = null; CV.wireSticky = false; CV.wireHoverId = '';
    CV.selectedEdgeId = ''; CV.marquee = null; CV.drag = null;
    if (CV.settingsOpen) toggleSettingsPopover(false);
    if (isImagePanelOpen()) closeImagePanel();
    if (isVideoPanelOpen()) closeVideoPanel();
    CV.genPanel.open = false;
    syncGenPanel();
    syncPickBanner();
    syncWirePill();
    if (hadUi) { syncNodesDom(); renderInspector({ force: false }); }
    requestCanvasDraw();
  });

  document.addEventListener('mousedown', e => {
    if (!CV.settingsOpen) return;
    if (!(e.target instanceof Element)) return;
    if (e.target.closest('#cv-settings-pop') || e.target.closest('#cv-gear-btn') || e.target.closest('#cv-rail-settings-btn')) return;
    toggleSettingsPopover(false);
  });
}

// Ensure hooks are installed even before first render (e.g. early custom events)
bindGlobalListenersOnce();
import('./cv_at_picker.js').then(m => m.initCanvasAtPicker()).catch(() => {});

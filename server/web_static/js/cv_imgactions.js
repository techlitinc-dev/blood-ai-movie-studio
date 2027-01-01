import { api, esc, icon, toast, openModal, closeModal, mediaUrl, readFileAsB64 } from './api.js';
import { S } from './state.js';
import {
  CV, modelInfo, modelsForKind, modelLabel, pickModel, takeForNode, genForNode,
  nodeDims, nodePrompt, nodeDisplayTitle, imageUrlForNode, imageNodeGroups,
  loadAssetImageItems, assetByPathOrId, reindexAssets, reindexGens, ASPECT_LIST, viewportCenterWorld,
  runBatchAndSync, shotIdForNode, allSceneRows, sizeLabel, toLocalNodeXY,
} from './cv_util.js';
import { openImagePanel, openEditMergeImagePanel, scheduleGensSettle, addRefsToImagePanel } from './cv_imgpanel.js';
import { openOverlay } from './pod_common.js';
import { modelOptionsHtmlRich, modelCostRangeLabel, formatUsdMicros, estimateModelCostMicros } from './cv_image_studio.js';

export async function reloadCanvas(opts = {}) {
  if (CV.hooks.loadCanvasData) await CV.hooks.loadCanvasData({ quiet: true }).catch(() => {});
  if (opts.selectIds && opts.selectIds.length) {
    S.canvasSel = new Set(opts.selectIds);
    if (CV.hooks.syncAll) CV.hooks.syncAll();
  } else if (CV.hooks.syncAll) {
    CV.hooks.syncAll();
  }
}

function triggerPollSoon() {
  if (window.__appActions && window.__appActions.triggerPoll) window.__appActions.triggerPoll();
}

function editModelsAll() {
  return modelsForKind('frame');
}

function availableEditModelId(preferred = 'p-image-edit') {
  const list = modelsForKind('frame');
  const m = list.find(x => x.id === preferred && x.available)
    || list.find(x => x.id === 'qwen-image-edit-2511' && x.available)
    || list.find(x => x.available && x.supports_edit)
    || list.find(x => x.id === 'p-image-edit');
  return m ? m.id : preferred;
}

function defaultCanvasIdForScene(sceneId) {
  const b = CV.bundles.find(x => x.scene && x.scene.id === sceneId) || CV.bundles.find(x => x.canvas) || null;
  return b && b.canvas ? b.canvas.id : '';
}

export async function postStageEdit(body) {
  const res = await api('/api/v1/images/stage-edit', 'POST', body);
  if (res && res.model_switch_notice) toast(res.model_switch_notice, false, 5600);
  triggerPollSoon();
  if (res && res.enqueued > 0) scheduleGensSettle(res.gen_ids);
  const newIds = (res && res.node_ids) || [];
  await reloadCanvas(optsAfter(newIds));
  if (res && res.approval_id) {
    toast('Staged for approval — review in Approvals or press Run on the staged card', false, 4800);
  } else {
    toast('Running on RunPod Public Endpoints…');
  }
  return res;
}

function optsAfter(ids) {
  return ids && ids.length ? { selectIds: [ids[0]] } : {};
}

async function afterImageNodeCreated(out, msg) {
  const nid = out && out.node_id;
  await reloadCanvas(nid ? { selectIds: [nid] } : {});
  if (nid) CV.highlight = { nodeId: nid, until: Date.now() + 2000 };
  if (CV.hooks.draw) CV.hooks.draw();
  if (window.__appActions && window.__appActions.refreshBundle) window.__appActions.refreshBundle().catch(() => {});
  toast(msg);
  return out;
}

export async function createImagePlaceholder(opts = {}) {
  const center = opts.world || viewportCenterWorld();
  const sceneId = opts.sceneId || S.activeSceneId || (S.sceneTiles[0] && (S.sceneTiles[0].row || S.sceneTiles[0]).id) || '';
  const canvasId = opts.canvasId || defaultCanvasIdForScene(sceneId);
  const runpodFluxAvail = !!modelInfo('black-forest-labs-flux-1-schnell')?.available;
  const model = opts.model || (runpodFluxAvail ? 'black-forest-labs-flux-1-schnell' : 'studio_concept');
  const ratio = opts.aspectRatio || lsLastRatio() || (S.bundle && S.bundle.project && S.bundle.project.aspect_ratio) || '16:9';
  const localCenter = toLocalNodeXY(canvasId, center.x, center.y);
  const body = {
    project_id: S.projectId,
    scene_id: sceneId,
    canvas_id: canvasId,
    model,
    provider: modelInfo(model)?.provider || (model === 'studio_concept' ? 'local' : 'runpod'),
    title: opts.title || 'Image',
    edit_mode: opts.editMode || '',
    source_node_id: opts.sourceNodeId || '',
    shot_id: opts.shotId || '',
    aspect_ratio: ratio,
    x: localCenter.x,
    y: localCenter.y,
  };
  const out = await api('/api/v1/generations/placeholder', 'POST', body);
  await reloadCanvas({ selectIds: [out.node_id] });
  return out;
}

function lsLastRatio() {
  try { return localStorage.getItem('cvLastRatio') || ''; } catch { return ''; }
}

let createPhInFlight = false;
let lastPhCreated = { nodeId: '', genId: '', at: 0 };

export function isCanvasImageRefNode(n) {
  if (!n || n.kind === 'section' || n.kind === 'text_note' || n.kind === 'text_label') return false;
  return ['gen_frame', 'gen_image', 'image_ref', 'shot_card', 'character_card', 'location_card', 'prop_card'].includes(n.kind) && !!imageUrlForNode(n);
}

export async function createImagePlaceholderAndOpenPanel(opts = {}) {
  const explicitRefIds = Array.isArray(opts.initialRefIds) ? opts.initialRefIds : null;
  const selNote = Array.from(S.canvasSel || []).map(id => CV.nodes.get(id)).find(n => n && n.kind === 'text_note');
  if (selNote && !opts.ignoreSelectedNote && !explicitRefIds) {
    if (CV.actions && CV.actions.openGenPanelForNote) CV.actions.openGenPanelForNote(selNote.id, 'frame');
    return null;
  }
  if (createPhInFlight) return null;

  const selectedImgs = (explicitRefIds
    ? explicitRefIds.map(id => CV.nodes.get(id)).filter(Boolean)
    : Array.from(S.canvasSel || []).map(id => CV.nodes.get(id)).filter(Boolean)
  ).filter(isCanvasImageRefNode);

  const now = Date.now();
  if (!opts.forceNew) {
    if (lastPhCreated.nodeId && now - lastPhCreated.at < 2200 && CV.nodes.has(lastPhCreated.nodeId)) {
      const n = CV.nodes.get(lastPhCreated.nodeId);
      openImagePanel({ nodeId: n.id, genId: lastPhCreated.genId, shotId: opts.shotId || undefined });
      return { node_id: n.id, gen_id: lastPhCreated.genId, reused: true };
    }
    // Reuse a selected empty, never-run placeholder instead of stacking a duplicate on top of it
    const selEmptyPh = Array.from(S.canvasSel || []).map(id => CV.nodes.get(id)).find(n => {
      if (!n || n.kind !== 'gen_frame') return false;
      const g = genForNode(n);
      if (!g || g.status !== 'staged') return false;
      let p = {};
      try { p = g.params_json ? (JSON.parse(g.params_json) || {}) : {}; } catch {}
      return !String(p.prompt || g.prompt || '').trim();
    });
    if (selEmptyPh) {
      const sg = genForNode(selEmptyPh);
      openImagePanel({ nodeId: selEmptyPh.id, genId: sg ? sg.id : '', shotId: opts.shotId || (selectedImgs[0] ? shotIdForNode(selectedImgs[0]) : '') || undefined, initialRefs: selectedImgs.map(n => ({ node_id: n.id, role: 'reference', img: imageUrlForNode(n), title: nodeDisplayTitle(n) })) });
      if (selectedImgs.length && selectedImgs[0].canvas_id === selEmptyPh.canvas_id) {
        const ops = selectedImgs.map(sn => ({ op: 'edge_add', src_id: sn.id, dst_id: selEmptyPh.id, role: 'identity' }));
        runBatchAndSync(selEmptyPh.canvas_id, ops, { silentSkip: true }).then(() => { if (addRefsToImagePanel) addRefsToImagePanel(selectedImgs.map(n => n.id)); }).catch(() => {});
      }
      return { node_id: selEmptyPh.id, gen_id: sg ? sg.id : '', reused: true };
    }
  }

  createPhInFlight = true;
  try {
    const contextShotId = opts.shotId || (selectedImgs[0] ? shotIdForNode(selectedImgs[0]) : '');
    const out = await createImagePlaceholder({
      title: 'Image',
      canvasId: opts.canvasId || '',
      shotId: contextShotId,
      world: opts.world || { x: viewportCenterWorld().x, y: viewportCenterWorld().y - 120 },
      aspectRatio: opts.aspectRatio || lsLastRatio() || (S.bundle && S.bundle.project && S.bundle.project.aspect_ratio) || '16:9',
    });
    lastPhCreated = { nodeId: out.node_id, genId: out.gen_id, at: Date.now() };
    const node = CV.nodes.get(out.node_id);
    if (!node) { toast('Placeholder was created — select it to open settings', true); return out; }

    let refsForOpen = selectedImgs.map(n => ({ node_id: n.id, role: 'reference', img: imageUrlForNode(n), title: nodeDisplayTitle(n) }));
    if (selectedImgs.length) {
      const sameCanvas = selectedImgs.filter(sn => sn.canvas_id === node.canvas_id);
      refsForOpen = sameCanvas.map(n => ({ node_id: n.id, role: 'reference', img: imageUrlForNode(n), title: nodeDisplayTitle(n) }));
      if (sameCanvas.length) {
        const ops = sameCanvas.map(sn => ({ op: 'edge_add', src_id: sn.id, dst_id: node.id, role: 'identity' }));
        await runBatchAndSync(node.canvas_id, ops, { silentSkip: true }).catch(() => null);
      }
    }
    openImagePanel({
      nodeId: node.id,
      genId: out.gen_id,
      shotId: contextShotId || undefined,
      model: (out.gen && out.gen.model) || undefined,
      initialRefs: refsForOpen,
    });
    return out;
  } catch (e) {
    toast(e.message || 'Could not create image placeholder', true, 5000);
    return null;
  } finally {
    createPhInFlight = false;
  }
}

// Smart reopen of settings for a placeholder/image node from card gear or context menu
export async function openSmartSettingsForNode(n) {
  if (!n) return;
  const g = genForNode(n);
  let params = {};
  try { params = (g && g.params_json) ? JSON.parse(g.params_json) : {}; } catch {}
  const mode = params.edit_mode || '';
  const srcNode = (params.source_node_id && CV.nodes.get(params.source_node_id)) || lineageSourceNode(n) || null;

  if (mode === 'camera_angle' && g && g.status === 'staged') {
    const srcImg = srcNode ? imageUrlForNode(srcNode) : imageUrlForNode(n);
    openCameraPanelSession({
      phNode: n,
      sourceNode: srcNode || n,
      phGenId: g.id,
      sourceImgUrl: srcNode ? srcImg : '',
    });
    return;
  }
  if (mode === 'character_ref' && g && g.status === 'staged') {
    openCharacterRefPanelSession({
      phNode: n,
      phGenId: g.id,
      initialNode: srcNode && srcNode.id !== n.id ? srcNode : n,
    });
    return;
  }
  if (g && g.status && g.status !== 'staged' && imageUrlForNode(n)) {
    try {
      const center = { x: n.x + n.w / 2, y: n.y + n.h / 2 };
      const out = await createImagePlaceholder({
        title: 'Image', sourceNodeId: n.id, shotId: shotIdForNode(n),
        model: modelInfo(g.model)?.available ? g.model : undefined,
      });
      openImagePanel({
        nodeId: out.node_id || n.id,
        genId: out.gen_id,
        model: modelInfo(g.model)?.available ? g.model : undefined,
        initialPrompt: nodePrompt(n),
        ratio: params.aspect_ratio || undefined,
      });
      return;
    } catch (e) { toast(e.message || 'Could not open new batch panel', true); return; }
  }
  openImagePanel({ nodeId: n.id });
}

function lineageSourceNode(n) {
  const le = CV.edges.find(e => e.dst_id === n.id && (e.role === 'lineage' || e.role === 'identity') && CV.nodes.get(e.src_id));
  return le ? CV.nodes.get(le.src_id) : null;
}

// ---------------- Image › 8 actions ----------------

export function actionEditMerge(n) {
  if (!imageUrlForNode(n)) { toast('This card has no image to edit yet', true); return; }
  openEditMergeImagePanel(n);
}

export function actionAdjustColor(n) {
  const imgUrl = imageUrlForNode(n);
  if (!imgUrl) { toast('No image on this card', true); return; }
  import('./cv_image_studio.js').then(m => m.openAdjustColorModal({
    imgUrl,
    onApply: async (v) => {
      const out = await api('/api/v1/images/adjust', 'POST', {
        node_id: n.id, source_url: imgUrl, project_id: S.projectId,
        scene_id: n.scene_id || S.activeSceneId || '',
        brightness: v.brightness, contrast: v.contrast, saturation: v.saturation,
        gamma: v.gamma, warmth: v.warmth,
      });
      await afterImageNodeCreated(out, 'Applied color grade as a new node');
    },
  }));
}

export function actionInpaint(n) {
  const imgUrl = imageUrlForNode(n);
  if (!imgUrl) { toast('No image on this card', true); return; }
  import('./cv_image_studio.js').then(m => m.openInpaintModal({
    imgUrl,
    models: editModelsAll(),
    onRun: async (p) => {
      await postStageEdit({
        project_id: S.projectId, scene_id: n.scene_id || S.activeSceneId || '',
        source_node_id: n.id, source_url: imgUrl, edit_mode: 'inpaint',
        prompt: p.prompt, model: p.model, format: 'png', count: p.count || 1,
        mask_data_b64: p.mask_data_b64, resolution: '1k',
      });
    },
  }));
}

export function actionRemoveBg(n) {
  const imgUrl = imageUrlForNode(n);
  if (!imgUrl) { toast('No image on this card', true); return; }
  const list = editModelsAll().filter(m => m.supports_edit || m.kind === 'frame');
  const defId = availableEditModelId('p-image-edit');
  const modelObj = modelInfo(defId);
  openModal('Remove Background', `
    <div class="muted" style="font-size:12px;line-height:1.5;margin-bottom:12px">Isolates the subject via RunPod Public Endpoints, then cuts out a transparent PNG locally.</div>
    <label class="field-label">Edit model</label>
    <select class="sel" id="cs-rmbg-model" style="width:100%">${modelOptionsHtmlRich(list, defId, { kind: 'frame', onlyEdit: true })}</select>
    <div class="muted" style="font-size:11px;margin-top:8px">Places a transparent PNG candidate beside this image with a lineage wire.</div>
  `, `<button class="btn ghost" data-modal-close="1">Cancel</button><button class="btn primary" id="cs-rmbg-run">Run</button>`);
  const sel = document.getElementById('cs-rmbg-model');
  const runBtn = document.getElementById('cs-rmbg-run');
  const syncBtn = () => {
    const m = modelInfo(sel.value);
    const costTxt = m ? (m.provider === 'local' ? 'Free' : costLabelFor(m)) : '';
    runBtn.textContent = costTxt ? `Remove Background · ${costTxt}` : 'Remove Background';
  };
  sel.addEventListener('change', syncBtn);
  syncBtn();
  runBtn.onclick = async () => {
    runBtn.disabled = true;
    try {
      const model = sel.value || defId;
      const m = modelInfo(model);
      const res = await api('/api/v1/images/stage-edit', 'POST', {
        project_id: S.projectId, scene_id: n.scene_id || S.activeSceneId || '',
        source_node_id: n.id, source_url: imgUrl, edit_mode: 'remove_bg',
        model, provider: m ? m.provider : 'runpod', format: 'png', prompt: '',
      });
      closeModal();
      triggerPollSoon();
      await reloadCanvas({});
      if (res && res.approval_id) toast('Staged for approval — review in Approvals or press Run on the staged card');
      else toast('Removing background on RunPod Public Endpoints…');
    } catch (e) {
      runBtn.disabled = false;
      toast(e.message || 'Remove background failed', true, 5200);
    }
  };
}

function costLabelFor(m) {
  if (!m || m.provider === 'local') return 'Free';
  return formatUsdMicros(estimateModelCostMicros(m, { resolution: '1k' }), m.provider) || modelCostRangeLabel(m);
}

export function actionChangeStyle(n) {
  const imgUrl = imageUrlForNode(n);
  if (!imgUrl) { toast('No image on this card', true); return; }
  import('./cv_image_studio.js').then(m => m.openChangeStyleModal({
    projectId: S.projectId,
    imgUrl,
    models: editModelsAll(),
    projectStylePrompt: (S.bundle && S.bundle.project && S.bundle.project.style_prompt) || '',
    onRun: async (p) => {
      await postStageEdit({
        project_id: S.projectId, scene_id: n.scene_id || S.activeSceneId || '',
        source_node_id: n.id, source_url: imgUrl, edit_mode: 'style',
        model: p.model, style_prompt_override: p.stylePrompt || '',
        prompt: p.prompt || '', aspect_ratio: 'match', resolution: p.resolution || '1k',
        format: 'png', count: p.count || 1,
      });
    },
  }));
}

function sourceAspectRatio(n) {
  const t = takeForNode(n), g = genForNode(n);
  const d = nodeDims(n, t, g);
  if (d.w > 0 && d.h > 0) {
    const target = d.w / d.h;
    let best = '16:9', bestDiff = Infinity;
    const map = { '16:9': 16 / 9, '9:16': 9 / 16, '1:1': 1, '21:9': 21 / 9, '4:3': 4 / 3, '3:4': 3 / 4, '5:4': 5 / 4 };
    for (const r of ASPECT_LIST) {
      const diff = Math.abs(target - map[r]);
      if (diff < bestDiff) { bestDiff = diff; best = r; }
    }
    return best;
  }
  return '16:9';
}

export async function actionChangeAngle(n) {
  const sourceImgUrl = imageUrlForNode(n);
  try {
    const phModel = modelInfo('qwen-image-edit-2511')?.available ? 'qwen-image-edit-2511' : 'studio_concept';
    const out = await createImagePlaceholder({
      title: 'Camera Control',
      editMode: 'camera_angle',
      sourceNodeId: n.id,
      model: phModel,
      sceneId: n.scene_id || S.activeSceneId || '',
    });
    const phNode = CV.nodes.get(out.node_id);
    const anchorEl = (phNode && CV.domNodes.get(phNode.id)) || CV.domNodes.get(n.id) || null;
    openCameraPanelSession({
      phNode,
      sourceNode: n,
      phGenId: out.gen_id,
      sourceImgUrl,
      anchorEl,
      initialModel: 'qwen-image-edit-2511',
    });
  } catch (e) {
    toast(e.message || 'Could not create Camera Control node', true, 5000);
  }
}

function openCameraPanelSession({ phNode, sourceNode, phGenId, sourceImgUrl, anchorEl, initialModel }) {
  const el = anchorEl || (phNode && CV.domNodes.get(phNode.id)) || CV.domNodes.get(sourceNode.id);
  import('./cv_image_studio.js').then(m => m.openCameraPanel({
    anchorEl: el,
    sourceImgUrl: sourceImgUrl || '',
    models: editModelsAll(),
    initialModel: initialModel || 'qwen-image-edit-2511',
    onRun: async (p) => {
      const body = {
        prompt: p.prompt || '', model: p.model, count: p.count, resolution: p.resolution,
        format: p.format || 'png', seed: p.seed, edit_mode: 'camera_angle',
        source_node_id: sourceNode.id, // original source image node, NOT placeholder
        aspect_ratio: sourceAspectRatio(sourceNode),
      };
      const res = await api(`/api/v1/generations/${encodeURIComponent(phGenId)}/run-panel`, 'POST', body);
      triggerPollSoon();
      await reloadCanvas({});
      if (res && res.approval_id) toast('Staged for approval — review in Approvals or press Run on the staged card');
      else toast(`Running camera angle on RunPod Public Endpoints…`);
    },
  }));
}

export async function actionCharacterRef(n) {
  try {
    const phModel = modelInfo('seedream-v4-edit')?.available ? 'seedream-v4-edit' : 'studio_concept';
    const out = await createImagePlaceholder({
      title: 'Character Reference',
      editMode: 'character_ref',
      sourceNodeId: n.id,
      model: phModel,
      sceneId: n.scene_id || S.activeSceneId || '',
    });
    const phNode = CV.nodes.get(out.node_id);
    openCharacterRefPanelSession({
      phNode,
      phGenId: out.gen_id,
      initialNode: n,
      initialModel: 'seedream-v4-edit',
      anchorEl: (phNode && CV.domNodes.get(phNode.id)) || CV.domNodes.get(n.id),
    });
  } catch (e) {
    toast(e.message || 'Could not create Character Reference node', true, 5000);
  }
}

function openCharacterRefPanelSession({ phNode, phGenId, initialNode, initialModel, anchorEl }) {
  const list = editModelsAll();
  const defModel = (initialModel && modelInfo(initialModel)?.available) ? initialModel : (modelInfo('seedream-v4-edit')?.available ? 'seedream-v4-edit' : availableEditModelId('seedream-v4-edit'));
  const initialChars = initialNode ? [{ nodeId: initialNode.id, title: nodeDisplayTitle(initialNode), img: imageUrlForNode(initialNode) }] : [];
  import('./cv_image_studio.js').then(m => m.openCharacterRefPanel({
    anchorEl: anchorEl || (phNode && CV.domNodes.get(phNode.id)) || CV.domNodes.get(initialNode.id),
    characterItems: initialChars,
    sceneItems: [],
    models: list,
    initialModel: defModel,
    getGroups: () => imageNodeGroups(),
    loadAssetItems: () => loadAssetImageItems(),
    getItemByKey: (key) => {
      const n = CV.nodes.get(key);
      if (n) return { nodeId: n.id, title: nodeDisplayTitle(n), img: imageUrlForNode(n) };
      if (String(key).startsWith('/media/')) return { nodeId: key, title: String(key).split('/').pop(), img: key };
      return null;
    },
    onUploadFiles: async (files) => {
      const out = [];
      for (const f of Array.from(files || [])) {
        const b64 = await readFileAsB64(f);
        const up = await api('/api/v1/uploads', 'POST', { filename: f.name, data_b64: b64 });
        if (up && up.url) out.push({ nodeId: up.url, title: f.name, img: up.url });
      }
      return out;
    },
    onRun: async (p) => {
      const toRef = (id, role) => String(id).startsWith('/media/')
        ? { path: String(id), role }
        : { node_id: String(id), role };
      const refs = (p.characterIds || []).map(id => toRef(id, 'character')).concat((p.sceneIds || []).map(id => toRef(id, 'scene')));
      const res = await api(`/api/v1/generations/${encodeURIComponent(phGenId)}/run-panel`, 'POST', {
        model: p.model, provider: modelInfo(p.model)?.provider || 'runpod',
        prompt: p.prompt || '', count: p.count || 1,
        aspect_ratio: p.aspectRatio || '16:9', resolution: p.resolution || '1k', format: p.format || 'png',
        edit_mode: 'character_ref', refs,
      });
      triggerPollSoon();
      await reloadCanvas({});
      if (res && res.approval_id) toast('Staged for approval — review in Approvals or press Run on the staged card');
      else toast('Running character reference generation on RunPod Public Endpoints…');
    },
  }));
}

export function actionUpscale(n) {
  const imgUrl = imageUrlForNode(n);
  if (!imgUrl) { toast('No image on this card', true); return; }
  import('./cv_image_studio.js').then(m => m.openUpscaleModal({
    imgUrl,
    onApply: async ({ scale }) => {
      const out = await api('/api/v1/images/upscale', 'POST', {
        node_id: n.id, source_url: imgUrl, project_id: S.projectId,
        scene_id: n.scene_id || S.activeSceneId || '', scale: scale || 2,
      });
      await afterImageNodeCreated(out, `Upscaled ${scale || 2}× as a new node`);
    },
  }));
}

export function actionSaveAsStyle(n) {
  const imgUrl = imageUrlForNode(n);
  import('./cv_image_studio.js').then(m => m.openSaveAsStyleModal({
    projectId: S.projectId,
    defaultName: `${nodeDisplayTitle(n)} Style`.slice(0, 60),
    imgUrl,
    promptText: nodePrompt(n),
    onSaved: async () => {
      S.styles = await api(`/api/v1/projects/${S.projectId}/styles`).catch(() => S.styles || []);
      if (window.__appActions && window.__appActions.refreshTopbar) window.__appActions.refreshTopbar();
    },
  }));
}

// ---------------- Add to folder (works for ALL image nodes) ----------------

function findAssetRowForNode(n) {
  if (!n) return null;
  if (n.ref_id && CV.assetsById.has(n.ref_id)) return CV.assetsById.get(n.ref_id);
  const byBody = assetByPathOrId(n.body) || assetByPathOrId(n.ref_id);
  if (byBody) return byBody;
  const img = imageUrlForNode(n);
  if (img) {
    for (const a of (CV.assets || [])) {
      if (a.asset_path && (mediaUrl(a.asset_path) === img || a.asset_path === img || mediaUrl(a.thumb_path || '') === img)) return a;
    }
  }
  return null;
}

async function imageUrlToB64(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error('Could not read image file for library import');
  const blob = await r.blob();
  return await new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => {
      const s = String(fr.result || '');
      const idx = s.indexOf(',');
      resolve(idx >= 0 ? s.slice(idx + 1) : s);
    };
    fr.onerror = reject;
    fr.readAsDataURL(blob);
  });
}

async function refreshAssetsList() {
  try {
    const r = await api(`/api/v1/assets?project_id=${encodeURIComponent(S.projectId)}`);
    reindexAssets((r && r.items) || [], (r && r.folders) || []);
  } catch {}
}

export async function moveNodeToFolder(n, folderId) {
  let assetRow = findAssetRowForNode(n);
  try {
    if (!assetRow) {
      const imgUrl = imageUrlForNode(n);
      if (!imgUrl) { toast('This card has no image to add to a folder', true); return; }
      const b64 = await imageUrlToB64(mediaUrl(imgUrl));
      const extMatch = /\.(png|jpe?g|webp)(\?|$)/i.exec(imgUrl);
      const ext = extMatch ? extMatch[1].replace('jpeg', 'jpg') : 'png';
      const baseName = (nodeDisplayTitle(n) || 'image').replace(/[^a-z0-9 _-]/gi, '_').slice(0, 50);
      assetRow = await api('/api/v1/assets/upload', 'POST', {
        project_id: S.projectId, filename: `${baseName}.${ext}`, data_b64: b64,
        kind: 'image', folder_id: folderId || '',
      });
      await refreshAssetsList();
      if (folderId) { toast(`Imported to folder`); return; }
    }
    await api(`/api/v1/assets/${encodeURIComponent(assetRow.id)}`, 'PATCH', { folder_id: folderId || '' });
    await refreshAssetsList();
    toast(folderId ? 'Moved asset to folder' : 'Removed from folder');
  } catch (e) {
    toast(e.message || 'Could not update folder', true, 4500);
  }
}

async function createFolderAndAdd(n) {
  const name = window.prompt('New folder name', 'References');
  if (!name || !name.trim()) return;
  try {
    const fd = await api(`/api/v1/projects/${encodeURIComponent(S.projectId)}/folders`, 'POST', { name: name.trim() });
    if (!CV.folders.some(f => f.id === fd.id)) CV.folders.push(fd);
    await moveNodeToFolder(n, fd.id);
  } catch (e) { toast(e.message || 'Could not create folder', true); }
}

export function folderMenuItemsForNode(n) {
  const kids = (CV.folders || []).map(fd => ({
    label: fd.name, icon: 'folder',
    action: () => { moveNodeToFolder(n, fd.id); },
  }));
  kids.push({ label: 'New folder…', icon: 'plus', action: () => createFolderAndAdd(n) });
  const cur = findAssetRowForNode(n);
  if (cur && cur.folder_id) {
    kids.push({ label: 'Ungrouped (no folder)', icon: 'x', action: () => { moveNodeToFolder(n, ''); } });
  }
  return kids;
}

export function showFolderMenuForNode(n, anchorEl) {
  const r = anchorEl.getBoundingClientRect();
  import('./ui_ext.js').then(m => m.showExtMenu(r.right + 4, r.bottom - 10, folderMenuItemsForNode(n)));
}

// ---------------- Add to storyboard & Add to Timeline ----------------

async function fetchAllProjectShotsForPicker(maxPages = 20) {
  const out = [];
  let after = '';
  const seenCursors = new Set();
  for (let p = 0; p < maxPages; p++) {
    const qs = `limit=200${after ? `&after_ord=${encodeURIComponent(after)}` : ''}`;
    const r = await api(`/api/v1/projects/${encodeURIComponent(S.projectId)}/shots?${qs}`);
    const items = Array.isArray(r) ? r : ((r && (r.items || r.shots)) || []);
    out.push(...items);
    if (Array.isArray(r) || !r || !r.has_more || r.next_cursor === null || r.next_cursor === undefined || r.next_cursor === '') break;
    const nextCur = String(r.next_cursor);
    if (!nextCur || nextCur === after || seenCursors.has(nextCur)) break;
    seenCursors.add(nextCur);
    after = nextCur;
  }
  return out;
}

async function fetchPickerSceneRows() {
  const map = new Map(allSceneRows().map(s => [s.id, s]));
  for (const b of CV.bundles || []) if (b.scene && b.scene.id) map.set(b.scene.id, b.scene);
  let after = '';
  try {
    for (let p = 0; p < 5; p++) {
      const r = await api(`/api/v1/projects/${encodeURIComponent(S.projectId)}/scenes?limit=200${after ? `&after_ord=${encodeURIComponent(after)}` : ''}`);
      const items = Array.isArray(r) ? r : ((r && (r.items || r.scenes)) || []);
      for (const it of items) { const row = it.row || it; if (row && row.id) map.set(row.id, row); }
      if (Array.isArray(r) || !r || !r.has_more || r.next_cursor === null || r.next_cursor === undefined || r.next_cursor === '') break;
      const nc = String(r.next_cursor);
      if (!nc || nc === after) break;
      after = nc;
    }
  } catch {}
  return map;
}

export function pickShotForProject(onPick, opts = {}) {
  const ov = openOverlay({
    title: opts.title || 'Pick a shot',
    subtitle: opts.subtitle || 'All project scenes and shots — search by scene, shot number, or description',
    zIndex: opts.zIndex || 1150,
    width: 'min(700px, 95vw)',
    maxWidth: '700px',
  });
  const canCreateNew = opts.allowCreateNew !== false;
  const sceneOptsHtml = allSceneRows().map(sc => {
    const r = sc.row || sc;
    return `<option value="${esc(r.id)}" ${r.id === (opts.defaultSceneId || S.activeSceneId) ? 'selected' : ''}>${esc(`Scene ${r.scene_num || ''} · ${r.heading || r.location_name || r.id}`.slice(0, 64))}</option>`;
  }).join('');
  ov.body.innerHTML = `
    ${canCreateNew ? `<div style="border:1px solid #bfdbfe;background:#eff6ff;border-radius:8px;padding:8px 10px;margin-bottom:10px;display:flex;flex-direction:column;gap:6px">
      <div style="font-size:12px;font-weight:600;color:#1e3a8a">${esc(opts.createBarLabel || 'Or turn this image into a NEW shot in Storyboard')}</div>
      <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">
        <select class="sel" data-psp-new-scene style="min-width:170px;flex:1;background:#ffffff;color:#1f2937;border:1px solid #d1d5db">${sceneOptsHtml}</select>
        <input type="text" data-psp-new-desc class="txt" placeholder="Shot description (optional)" style="flex:2;min-width:160px;background:#ffffff;color:#1f2937;border:1px solid #d1d5db;padding:5px 8px;border-radius:6px" />
        <button type="button" class="btn primary sm" data-psp-new-btn style="white-space:nowrap">+ New shot</button>
      </div>
    </div>` : ''}
    <div style="display:flex;align-items:center;gap:8px;margin-bottom:8px">
      <input type="text" class="vp-select" data-psp-q placeholder="Search existing shots by scene, number, description…" style="flex:1;width:100%;background:#ffffff;color:#1f2937;border:1px solid #e5e7eb" />
      <span class="vp-muted" data-psp-count style="font-size:11px;white-space:nowrap">Loading…</span>
    </div>
    <div data-psp-list style="max-height:58vh;overflow:auto;display:flex;flex-direction:column;gap:6px;background:#ffffff">
      <div class="vp-muted" style="padding:16px;text-align:center">Loading project shots…</div>
    </div>`;
  const listEl = ov.body.querySelector('[data-psp-list]');
  const countEl = ov.body.querySelector('[data-psp-count]');
  const qInp = ov.body.querySelector('[data-psp-q]');
  const shotById = new Map();
  let shots = [], sceneMap = new Map(), busy = false, loaded = false;

  const drawList = () => {
    if (!loaded) return;
    const q = String(qInp.value || '').trim().toLowerCase();
    const matches = [];
    for (const sv of shots) {
      const r = sv.row || sv;
      if (!r || !r.id) continue;
      const sc = sceneMap.get(r.scene_id);
      const scTitle = sc ? `Scene ${sc.scene_num} · ${sc.heading || ''}` : 'Scene';
      const label = `${scTitle} · Shot ${r.shot_number ?? ''}`;
      const desc = String(r.description || r.action || r.subject || '');
      const hay = `${label} ${scTitle} ${r.shot_number ?? ''} ${desc} ${r.size || ''} ${r.label || ''} ${r.purpose || ''}`.toLowerCase();
      if (!q || hay.includes(q)) matches.push({ sv, r, scTitle, label, desc });
    }
    const shown = matches.slice(0, 400);
    countEl.textContent = matches.length > shown.length ? `${shown.length} of ${matches.length} shots` : `${matches.length} shot${matches.length === 1 ? '' : 's'}`;
    listEl.innerHTML = shown.map(it => {
      const thumbRaw = it.sv.frame_asset || it.sv.sketch_asset || it.r.frame_asset || it.r.sketch_asset || '';
      const thumb = thumbRaw ? mediaUrl(thumbRaw) : '';
      const isCur = !!(opts.currentTakeShotId && opts.currentTakeShotId === it.r.id) || !!(opts.currentShotId && opts.currentShotId === it.r.id);
      return `<button type="button" data-psp-pick="${esc(it.r.id)}" style="display:flex;align-items:center;gap:10px;width:100%;text-align:left;padding:8px 10px;border:1px solid #e5e7eb;border-radius:7px;background:#ffffff;color:#1f2937;cursor:pointer">
        <span style="width:72px;height:42px;flex:none;border-radius:5px;overflow:hidden;background:#f8fafc;border:1px solid #eef2f7;display:flex;align-items:center;justify-content:center;color:#6b7280">
          ${thumb ? `<img src="${esc(thumb)}" alt="" style="width:100%;height:100%;object-fit:cover" />` : icon('film', 18)}
        </span>
        <span style="min-width:0;flex:1">
          <span style="display:block;font-size:12px;font-weight:600;color:#111827">${esc(it.label)}${isCur ? ' <span style="color:#1d4ed8;font-weight:600">(Current)</span>' : ''}</span>
          <span style="display:block;font-size:10.5px;color:#6b7280;margin-top:2px">${it.r.size ? `${esc(sizeLabel(it.r.size))} · ` : ''}${esc(it.desc.slice(0, 110) || 'No description')}</span>
        </span>
      </button>`;
    }).join('') || '<div style="padding:18px;text-align:center;color:#6b7280;background:#f8fafc;border-radius:7px">No matching shots found</div>';
  };

  qInp.addEventListener('input', () => drawList());
  const newBtn = ov.body.querySelector('[data-psp-new-btn]');
  if (newBtn) newBtn.addEventListener('click', async () => {
    if (busy) return;
    const scSel = ov.body.querySelector('[data-psp-new-scene]');
    const descInp = ov.body.querySelector('[data-psp-new-desc]');
    const sceneId = (scSel && scSel.value) || S.activeSceneId || '';
    if (!sceneId) { toast('Choose a scene for the new shot', true, 4000); return; }
    const desc = ((descInp && descInp.value) || '').trim() || opts.defaultNewDesc || 'Shot from canvas';
    busy = true;
    newBtn.disabled = true;
    try {
      const created = await api(`/api/v1/scenes/${encodeURIComponent(sceneId)}/shots`, 'POST', { description: desc, size: opts.defaultNewSize || 'medium', duration_ms: 3000 });
      const cr = (created && created.row) || created;
      const wrapped = created && created.row ? created : { row: cr };
      if (cr && cr.id) shotById.set(cr.id, wrapped);
      if (!sceneMap.has(sceneId)) sceneMap.set(sceneId, { id: sceneId, scene_num: '', heading: '' });
      const keepOpen = await onPick(wrapped);
      if (keepOpen !== false && !ov.closed) ov.close('picked');
      else if (!ov.closed) { newBtn.disabled = false; }
    } catch (err) {
      toast((err && err.message) || 'Could not create shot', true, 5200);
      if (!ov.closed) newBtn.disabled = false;
    } finally {
      busy = false;
    }
  });
  ov.body.addEventListener('click', async e => {
    const b = e.target && e.target.closest ? e.target.closest('[data-psp-pick]') : null;
    if (!b || busy) return;
    const sv = shotById.get(b.dataset.pspPick);
    if (!sv) return;
    busy = true;
    const prevText = b.style.opacity;
    b.disabled = true;
    b.style.opacity = '0.65';
    try {
      const keepOpen = await onPick(sv);
      if (keepOpen !== false && !ov.closed) ov.close('picked');
      else if (!ov.closed) { b.disabled = false; b.style.opacity = prevText; }
    } catch (err) {
      toast((err && err.message) || 'Could not update shot', true, 5200);
      if (!ov.closed) { b.disabled = false; b.style.opacity = prevText; }
    } finally {
      busy = false;
    }
  });

  (async () => {
    try {
      const [shotList, scMap] = await Promise.all([fetchAllProjectShotsForPicker(20), fetchPickerSceneRows()]);
      if (ov.closed) return;
      shots = shotList;
      sceneMap = scMap;
      const scSelEl = ov.body.querySelector('[data-psp-new-scene]');
      if (scSelEl && sceneMap.size > 0) {
        const prevSel = scSelEl.value || opts.defaultSceneId || S.activeSceneId || '';
        const sortedSc = Array.from(sceneMap.values()).sort((a, b) => ((a.ord || 0) - (b.ord || 0)));
        scSelEl.innerHTML = sortedSc.map(r => `<option value="${esc(r.id)}" ${r.id === prevSel ? 'selected' : ''}>${esc(`Scene ${r.scene_num || ''} · ${r.heading || r.location_name || r.id}`.slice(0, 64))}</option>`).join('');
        if (!Array.from(sceneMap.keys()).includes(prevSel) && sortedSc[0]) scSelEl.value = sortedSc[0].id;
      }
      for (const sv of shots) { const r = sv.row || sv; if (r && r.id) shotById.set(r.id, sv); }
      loaded = true;
      drawList();
      setTimeout(() => { try { qInp.focus({ preventScroll: true }); } catch {} }, 30);
    } catch (err) {
      if (!ov.closed) listEl.innerHTML = `<div style="padding:16px;color:#b91c1c;background:#fef2f2;border-radius:7px">${esc((err && err.message) || 'Could not load shots')}</div>`;
    }
  })();
  return ov;
}

function updateShotViewInCache(updated, shotId) {
  if (!updated) return null;
  const prev = CV.shots.get(shotId) || null;
  const nextSv = updated.row ? updated : (prev ? Object.assign({}, prev, { row: Object.assign({}, prev.row || prev, updated) }) : null);
  if (!nextSv) return null;
  CV.shots.set(shotId, nextSv);
  for (const b of CV.bundles || []) {
    const list = (b.data && b.data.shots) || [];
    const idx = list.findIndex(x => x && (x.row || x).id === shotId);
    if (idx >= 0) list[idx] = nextSv;
  }
  return nextSv;
}

export async function attachCanvasItemToShot(opts = {}) {
  const n = (opts.nodeId && CV.nodes.get(opts.nodeId)) || null;
  const nodeTake = n ? takeForNode(n) : null;
  const takeId = opts.takeId || (n && n.ref_id && ['gen_frame', 'gen_video', 'gen_image'].includes(n.kind) ? n.ref_id : '') || (nodeTake ? nodeTake.id : '');
  const t = (takeId && CV.takes.get(takeId)) || nodeTake || null;
  if (!takeId || !t || t._synth) {
    toast('This card has no saved take to link — use Add to storyboard to place its image', true, 4400);
    return null;
  }
  const isVideo = opts.isVideo !== undefined ? !!opts.isVideo : (t.kind === 'video' || (n && n.kind === 'gen_video'));
  const kind = isVideo ? 'video' : 'frame';
  const currentShotId = t.shot_id || '';
  return pickShotForProject(async sv => {
    const r = sv.row || sv;
    const shotId = r.id;
    const reassign = !!(currentShotId && currentShotId !== shotId);
    try {
      const body = { kind, take_id: takeId, lock: true, reassign };
      let updated = null;
      try {
        updated = await api(`/api/v1/shots/${encodeURIComponent(shotId)}/select-take`, 'POST', body);
      } catch (err) {
        if (err && err.code === 'take_mismatch' && confirm('This take belongs to another shot. Move it to the selected shot?')) {
          updated = await api(`/api/v1/shots/${encodeURIComponent(shotId)}/select-take`, 'POST', Object.assign({}, body, { reassign: true }));
        } else throw err;
      }
      updateShotViewInCache(updated, shotId);
      for (const ct of CV.takes.values()) {
        if (ct && ct.shot_id === shotId && (isVideo ? ct.kind === 'video' : ct.kind !== 'video')) ct.in_use = ct.id === takeId ? 1 : 0;
      }
      const ctSelf = CV.takes.get(takeId);
      if (ctSelf) { ctSelf.shot_id = shotId; ctSelf.in_use = 1; }
      S.sbLoadedOnce = false;
      await reloadCanvas();
      toast('Linked to shot and selected as in-use take');
      if (typeof opts.onDone === 'function') await opts.onDone();
      return true;
    } catch (err) {
      toast((err && err.message) || 'Could not link take to shot', true, 5600);
      return false;
    }
  }, {
    title: opts.title || 'Assign to Storyboard',
    subtitle: 'Create a new shot with this image above, or pick an existing shot below. Links the same file — no duplicate copy.',
    currentTakeShotId: currentShotId,
    defaultSceneId: opts.defaultSceneId || (n && n.scene_id && !String(n.scene_id).startsWith('board:') ? n.scene_id : '') || S.activeSceneId || '',
    defaultNewDesc: opts.defaultNewDesc || (t && t.prompt ? String(t.prompt).slice(0, 90) : '') || 'Canvas frame',
  });
}

export async function markVideoAsShot(opts = {}) {
  const n = opts.node || (opts.nodeId && CV.nodes.get(opts.nodeId)) || null;
  const nodeTake = n ? takeForNode(n) : null;
  const t = opts.take || (opts.takeId && CV.takes.get(opts.takeId)) || nodeTake || null;
  if (!t || t._synth || !t.id) {
    toast('Render the video first — only finished videos can be marked as a shot', true, 4600);
    return null;
  }
  if (t.status !== 'succeeded' || !t.asset_path) {
    toast('This video render has not finished yet — mark it as a shot once it completes', true, 4600);
    return null;
  }
  const takeId = t.id;
  const durMs = Math.max(250, Math.round(Number(t.duration_ms || (n && genForNode(n) && genForNode(n).duration_ms) || 5000)));
  const durSec = `${(durMs / 1000).toFixed(2).replace(/\.0+$|(\.\d)0$/, '$1')}s`;
  const defaultScene = opts.defaultSceneId || (n && n.scene_id && !String(n.scene_id).startsWith('board:') ? n.scene_id : '') || S.activeSceneId || '';
  const defaultDesc = (opts.defaultDesc || (t.prompt ? String(t.prompt) : '') || (n && n.title ? String(n.title) : '') || 'Shot from canvas video').replace(/\s+/g, ' ').trim().slice(0, 140) || 'Shot from canvas video';
  const posterRaw = (t.thumb_path || (n && n.thumb_path) || '') || '';

  const ov = openOverlay({
    title: 'Mark as shot',
    subtitle: 'Choose a scene from the list, then add this rendered video as a new shot or into an existing shot',
    zIndex: 1240,
    width: 'min(680px, 95vw)',
    maxWidth: '680px',
  });

  ov.body.innerHTML = `
    <div style="display:flex;align-items:center;gap:12px;padding:10px 12px;border:1px solid #e5e7eb;border-radius:8px;background:#f8fafc;margin-bottom:14px">
      <div style="width:96px;height:56px;flex:none;border-radius:6px;overflow:hidden;background:#0f172a;display:flex;align-items:center;justify-content:center;color:#94a3b8">
        ${posterRaw ? `<img src="${esc(mediaUrl(posterRaw))}" alt="" style="width:100%;height:100%;object-fit:cover" />` : icon('film', 22)}
      </div>
      <div style="min-width:0;flex:1">
        <div style="font-size:13px;font-weight:600;color:#111827;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(n && n.title ? n.title : 'Rendered video')}</div>
        <div class="vp-muted" style="font-size:11.5px;margin-top:2px">Duration ${esc(durSec)} · links this video take directly (no file copy)</div>
        ${t.shot_id ? `<div data-mvs-cur-link style="font-size:11px;color:#1d4ed8;margin-top:3px">Currently linked to a shot — picking another shot moves this take link</div>` : ''}
      </div>
    </div>
    <label style="display:block;font-size:12px;font-weight:600;color:#1f2937;margin-bottom:5px">Scene</label>
    <select class="sel" data-mvs-scene style="width:100%;background:#ffffff;color:#1f2937;border:1px solid #d1d5db;padding:7px 9px;border-radius:6px;margin-bottom:12px">
      <option value="">Loading scenes…</option>
    </select>
    <div style="border:1px solid #bfdbfe;background:#eff6ff;border-radius:8px;padding:10px 12px;margin-bottom:14px">
      <div style="font-size:12.5px;font-weight:600;color:#1e3a8a;margin-bottom:6px">Add as a new shot in selected scene</div>
      <input type="text" class="txt" data-mvs-desc value="${esc(defaultDesc)}" placeholder="Shot description" style="width:100%;box-sizing:border-box;background:#ffffff;color:#1f2937;border:1px solid #d1d5db;padding:6px 9px;border-radius:6px;margin-bottom:8px" />
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap">
        <span class="vp-muted" style="font-size:11px">Shot duration: ${esc(durSec)} (from video) · places a Shot card on that scene canvas</span>
        <button type="button" class="btn primary sm" data-mvs-create style="white-space:nowrap">+ Create shot &amp; add video</button>
      </div>
    </div>
    <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:6px">
      <span style="font-size:12px;font-weight:600;color:#1f2937">Or add to an existing shot in this scene</span>
      <span class="vp-muted" data-mvs-count style="font-size:11px"></span>
    </div>
    <input type="text" class="vp-select" data-mvs-q placeholder="Filter shots in this scene…" style="width:100%;box-sizing:border-box;background:#ffffff;color:#1f2937;border:1px solid #e5e7eb;margin-bottom:8px" />
    <div data-mvs-list style="max-height:36vh;overflow:auto;display:flex;flex-direction:column;gap:6px">
      <div class="vp-muted" style="padding:14px;text-align:center">Loading scene shots…</div>
    </div>`;

  const sceneSel = ov.body.querySelector('[data-mvs-scene]');
  const descInp = ov.body.querySelector('[data-mvs-desc]');
  const createBtn = ov.body.querySelector('[data-mvs-create]');
  const qInp = ov.body.querySelector('[data-mvs-q]');
  const listEl = ov.body.querySelector('[data-mvs-list]');
  const countEl = ov.body.querySelector('[data-mvs-count]');

  let sceneRows = [];
  let sceneShots = [];
  let loadToken = 0;
  let busy = false;

  const sceneById = () => new Map(sceneRows.map(r => [r.id, r]));
  const sceneSeqNum = (sc) => {
    const idx = sc ? sceneRows.findIndex(r => r.id === sc.id) : -1;
    return idx >= 0 ? idx + 1 : (sc && sc.scene_num ? sc.scene_num : '');
  };
  const sceneLabel = (sc) => {
    if (!sc) return 'Scene';
    return `Scene ${sceneSeqNum(sc)}` + (sc.heading ? ` · ${sc.heading}` : '');
  };

  const drawShots = () => {
    const q = String(qInp.value || '').trim().toLowerCase();
    const matches = sceneShots.filter(sv => {
      const r = (sv && (sv.row || sv)) || {};
      const hay = `${r.shot_number || ''} ${r.size || ''} ${r.description || ''} ${r.action || ''} ${r.subject || ''}`.toLowerCase();
      return !q || hay.includes(q);
    });
    countEl.textContent = sceneShots.length ? `${sceneShots.length} shot${sceneShots.length === 1 ? '' : 's'} in scene` : '';
    listEl.innerHTML = matches.map(sv => {
      const r = sv.row || sv;
      const isCur = r.video_take_id === takeId || (t.shot_id && t.shot_id === r.id && !r.video_take_id);
      const hasOtherVideo = r.video_take_id && r.video_take_id !== takeId;
      return `<button type="button" data-mvs-pick="${esc(r.id)}" ${busy ? 'disabled' : ''} style="display:flex;align-items:center;gap:10px;width:100%;text-align:left;padding:8px 10px;border:1px solid #e5e7eb;border-radius:7px;background:#ffffff;color:#1f2937;cursor:pointer">
        <span style="min-width:0;flex:1">
          <span style="display:block;font-size:12px;font-weight:600;color:#111827">Shot ${esc(r.shot_number ?? '')}${r.size ? ` · ${esc(sizeLabel(r.size))}` : ''}</span>
          <span style="display:block;font-size:11px;color:#6b7280;margin-top:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(String(r.description || r.action || r.subject || 'No description').slice(0, 100))}</span>
        </span>
        <span style="flex:none;font-size:11px;font-weight:600;color:${isCur ? '#15803d' : hasOtherVideo ? '#b45309' : '#1d4ed8'}">${isCur ? 'Selected here ✓' : hasOtherVideo ? 'Replace video' : 'Use shot'}</span>
      </button>`;
    }).join('') || `<div class="vp-muted" style="padding:16px;text-align:center;background:#f8fafc;border-radius:7px">${sceneShots.length ? 'No matching shots in this scene' : 'No shots in this scene yet — create one above'}</div>`;
  };

  const loadSceneShots = async (sceneId) => {
    const tok = ++loadToken;
    sceneShots = [];
    if (!sceneId) { drawShots(); return; }
    listEl.innerHTML = `<div class="vp-muted" style="padding:14px;text-align:center">Loading shots…</div>`;
    try {
      const r = await api(`/api/v1/scenes/${encodeURIComponent(sceneId)}/shots`);
      if (tok !== loadToken || ov.closed) return;
      const arr = Array.isArray(r) ? r : ((r && r.items) || []);
      sceneShots = arr.filter(sv => { const row = sv && (sv.row || sv); return row && row.id; });
      for (const sv of sceneShots) {
        const row = sv.row || sv;
        if (!CV.shots.has(row.id)) CV.shots.set(row.id, sv.row ? sv : { row: sv });
      }
      drawShots();
    } catch (err) {
      if (tok !== loadToken || ov.closed) return;
      listEl.innerHTML = `<div style="padding:14px;color:#b91c1c;background:#fef2f2;border-radius:7px">${esc((err && err.message) || 'Could not load scene shots')}</div>`;
    }
  };

  const linkTakeToShot = async (shotRow) => {
    if (busy || !shotRow || !shotRow.id) return false;
    const shotId = shotRow.id;
    if (shotRow.video_take_id && shotRow.video_take_id !== takeId) {
      if (!confirm(`Shot ${shotRow.shot_number} already has a selected video. Replace it with this render?`)) return false;
    }
    busy = true;
    createBtn.disabled = true;
    drawShots();
    try {
      const prevShotId = t.shot_id || '';
      const reassign = !!(prevShotId && prevShotId !== shotId);
      const body = { kind: 'video', take_id: takeId, lock: true, reassign };
      let updated = null;
      try {
        updated = await api(`/api/v1/shots/${encodeURIComponent(shotId)}/select-take`, 'POST', body);
      } catch (err) {
        if (err && err.code === 'take_mismatch') {
          updated = await api(`/api/v1/shots/${encodeURIComponent(shotId)}/select-take`, 'POST', Object.assign({}, body, { reassign: true }));
        } else throw err;
      }
      updateShotViewInCache(updated, shotId);
      for (const ct of CV.takes.values()) {
        if (!ct) continue;
        if (ct.id === takeId) { ct.shot_id = shotId; ct.in_use = 1; }
        else if (ct.shot_id === shotId && ct.kind === 'video') ct.in_use = 0;
      }
      t.shot_id = shotId;
      t.in_use = 1;
      if (prevShotId && prevShotId !== shotId) {
        const prevSv = CV.shots.get(prevShotId);
        const prevR = prevSv && (prevSv.row || prevSv);
        if (prevR && prevR.video_take_id === takeId) prevR.video_take_id = '';
      }
      S.sbLoadedOnce = false;
      const sc = sceneById().get(shotRow.scene_id || sceneSel.value);
      const scTxt = sc ? `Scene ${sceneSeqNum(sc)}` : 'scene';
      ov.close('marked');
      await reloadCanvas();
      toast(`Marked as shot — Shot ${shotRow.shot_number ?? ''} in ${scTxt} (selected & locked)`.replace('  ', ' '));
      if (typeof opts.onDone === 'function') await opts.onDone();
      return true;
    } catch (err) {
      busy = false;
      if (!ov.closed) { createBtn.disabled = false; drawShots(); }
      toast((err && err.message) || 'Could not add video to shot', true, 5600);
      return false;
    }
  };

  sceneSel.addEventListener('change', () => {
    qInp.value = '';
    loadSceneShots(sceneSel.value);
  });
  qInp.addEventListener('input', () => drawShots());
  listEl.addEventListener('click', async e => {
    if (busy) return;
    const b = e.target && e.target.closest ? e.target.closest('[data-mvs-pick]') : null;
    if (!b) return;
    const shotId = b.dataset.mvsPick;
    const sv = sceneShots.find(x => ((x.row || x).id === shotId));
    if (sv) await linkTakeToShot(sv.row || sv);
  });

  createBtn.addEventListener('click', async () => {
    if (busy) return;
    const sceneId = sceneSel.value || defaultScene || S.activeSceneId || '';
    if (!sceneId) { toast('Choose a scene first', true, 4000); return; }
    const desc = String(descInp.value || '').trim() || defaultDesc;
    busy = true;
    createBtn.disabled = true;
    drawShots();
    let createdRow = null;
    try {
      const created = await api(`/api/v1/scenes/${encodeURIComponent(sceneId)}/shots`, 'POST', {
        description: desc, size: 'medium', duration_ms: durMs,
      });
      const cr = (created && created.row) || created;
      if (!cr || !cr.id) throw new Error('Shot creation returned no shot');
      createdRow = cr;
      updateShotViewInCache(created.row ? created : { row: cr }, cr.id);
    } catch (err) {
      busy = false;
      if (!ov.closed) { createBtn.disabled = false; drawShots(); }
      toast((err && err.message) || 'Could not create shot in scene', true, 5600);
      return;
    }
    busy = false;
    const ok = await linkTakeToShot(createdRow);
    if (!ok && !ov.closed) { busy = false; createBtn.disabled = false; loadSceneShots(sceneId); }
  });

  descInp.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); createBtn.click(); }
  });

  try {
    const scMap = await fetchPickerSceneRows();
    if (ov.closed) return ov;
    sceneRows = Array.from(scMap.values()).sort((a, b) => ((a.ord || 0) - (b.ord || 0)) || String(a.scene_num || '').localeCompare(String(b.scene_num || '')));
    const prevSel = sceneSel.value || defaultScene;
    sceneSel.innerHTML = sceneRows.map(r => `<option value="${esc(r.id)}" ${r.id === prevSel ? 'selected' : ''}>${esc(sceneLabel(r).slice(0, 90))}</option>`).join('');
    if (!sceneRows.some(r => r.id === prevSel) && sceneRows[0]) sceneSel.value = sceneRows[0].id;
    if (!sceneRows.length) {
      listEl.innerHTML = `<div style="padding:14px;color:#b91c1c;background:#fef2f2;border-radius:7px">No scenes found in this project — add a scene first.</div>`;
      createBtn.disabled = true;
      return ov;
    }
    if (!sceneSel.value) sceneSel.value = sceneRows[0].id;
    await loadSceneShots(sceneSel.value);
  } catch (err) {
    if (!ov.closed) listEl.innerHTML = `<div style="padding:14px;color:#b91c1c;background:#fef2f2;border-radius:7px">${esc((err && err.message) || 'Could not load scenes')}</div>`;
  }
  return ov;
}

export async function openAddToStoryboardModal(n) {
  const take = n ? takeForNode(n) : null;
  if (n && take && !take._synth && take.id && ['gen_frame', 'gen_video', 'gen_image'].includes(n.kind)) {
    return attachCanvasItemToShot({ nodeId: n.id, takeId: take.id, isVideo: take.kind === 'video' || n.kind === 'gen_video' });
  }
  const scenes = (S.sceneTiles || []).map(t => t.row || t);
  let shots = [];
  try {
    const pages = [];
    let after = 0;
    for (let g = 0; g < 5; g++) {
      const r = await api(`/api/v1/projects/${encodeURIComponent(S.projectId)}/shots?limit=500${after ? '&after_ord=' + encodeURIComponent(after) : ''}`);
      const items = Array.isArray(r) ? r : ((r && (r.items || r.shots)) || []);
      pages.push(...items);
      if (!r || !r.has_more || !r.next_cursor) break;
      after = r.next_cursor;
    }
    shots = pages.map(sv => sv.row || sv).filter(s => s && s.id);
  } catch (e) {
    toast(e.message || 'Could not load shots', true);
    return;
  }
  const sceneName = sid => {
    const sc = scenes.find(s => s.id === sid);
    return sc ? `Sc ${sc.scene_num} · ${(sc.heading || '').slice(0, 44)}` : 'Shots';
  };
  const groups = new Map();
  for (const sh of shots) {
    const sid = sh.scene_id || '';
    if (!groups.has(sid)) groups.set(sid, []);
    groups.get(sid).push(sh);
  }
  const orderedSids = Array.from(groups.keys()).sort((a, b) => {
    const sa = scenes.find(s => s.id === a), sb = scenes.find(s => s.id === b);
    return ((sa && sa.ord) || 0) - ((sb && sb.ord) || 0);
  });
  openModal('Add to storyboard', `
    <div class="muted" style="font-size:12px;margin-bottom:10px">Pick a shot — this frame becomes the selected storyboard frame for that shot.</div>
    <div style="max-height:56vh;overflow-y:auto;display:flex;flex-direction:column;gap:10px">
      ${orderedSids.map(sid => `<div>
        <div style="font-weight:600;font-size:12px;margin-bottom:5px">${esc(sceneName(sid))}</div>
        <div style="display:flex;flex-direction:column;gap:4px">
          ${groups.get(sid).slice(0, 30).map(sh => `<button type="button" class="btn sm" data-sb-shot="${esc(sh.id)}" style="justify-content:flex-start;text-align:left;font-weight:400">
            Shot ${esc(sh.shot_number || '')} — ${esc((sh.description || sh.subject || 'Shot').slice(0, 72))}
          </button>`).join('')}
        </div>
      </div>`).join('') || '<div class="muted">No shots found — add scenes and shots in Story or Storyboard first.</div>'}
    </div>
  `, `<button class="btn ghost" data-modal-close="1">Cancel</button>`, 'wide');
  document.querySelectorAll('[data-sb-shot]').forEach(b => {
    b.onclick = async () => {
      b.disabled = true;
      try {
        await api('/api/v1/images/add-to-shot', 'POST', {
          node_id: n.id, source_url: imageUrlForNode(n), shot_id: b.dataset.sbShot,
          select_it: true, title: nodeDisplayTitle(n),
        });
        closeModal();
        S.sbLoadedOnce = false;
        toast('Added to storyboard shot frame');
      } catch (e) { b.disabled = false; toast(e.message || 'Could not add to shot', true, 5000); }
    };
  });
}

export async function addImageToTimeline(n) {
  const key = S.timelineKey || (n.scene_id ? `scene:${n.scene_id}` : `project:${S.projectId}`);
  const imgUrl = imageUrlForNode(n);
  if (!imgUrl) { toast('This card has no image for the timeline', true); return; }
  try {
    const res = await api(`/api/v1/timeline?key=${encodeURIComponent(key)}`);
    const clips = (res && res.clips) || [];
    const mainClips = clips.filter(c => c.track === 'main');
    const start_ms = mainClips.reduce((mx, c) => Math.max(mx, Number(c.start_ms || 0) + Number(c.duration_ms || 0)), 0);
    await api('/api/v1/timeline/ops', 'POST', {
      timeline_key: key,
      ops: [{
        op: 'add', track: 'main', start_ms, duration_ms: 3000,
        title: nodeDisplayTitle(n), asset_path: (takeForNode(n) && takeForNode(n).asset_path) || imgUrl, kind: 'image',
        shot_id: n.kind === 'shot_card' ? n.ref_id : '',
      }],
    });
    toast('Added to timeline');
  } catch (e) { toast(e.message || 'Could not add to timeline', true, 4800); }
}

// ---------------- Compare ----------------

export function compareItemForNode(n) {
  const t = takeForNode(n), g = genForNode(n);
  const d = nodeDims(n, t, g);
  return {
    title: nodeDisplayTitle(n),
    img: imageUrlForNode(n),
    modelLabel: modelLabel((t && t.model) || (g && g.model) || '') || '',
    dimsText: d.w ? `${d.w} × ${d.h}px` : '',
    prompt: nodePrompt(n),
  };
}

export function openCompareForNodes(nodes) {
  const items = (nodes || []).filter(n => n && imageUrlForNode(n)).slice(0, 8).map(compareItemForNode);
  if (!items.length) { toast('Select image cards to compare', true); return; }
  import('./cv_image_studio.js').then(m => m.openCompareModal({ items }));
}

export function openCompareRelatedForNode(n) {
  const imgNodes = Array.from(CV.nodes.values()).filter(x => imageUrlForNode(x));
  const related = [];
  const seen = new Set([n.id]);
  related.push(n);
  const srcIds = new Set(CV.edges.filter(e => e.dst_id === n.id).map(e => e.src_id));
  const outTargets = new Set(CV.edges.filter(e => e.src_id === n.id).map(e => e.dst_id));
  const cand = imgNodes.filter(x => x.id !== n.id && (
    (n.parent_id && x.parent_id === n.parent_id)
    || srcIds.has(x.id)
    || outTargets.has(x.id)
    || CV.edges.some(e => e.src_id === x.id && srcIds.has(e.src_id))
    || (nodePrompt(n) && nodePrompt(x) === nodePrompt(n))
  ));
  cand.sort((a, b) => (Math.hypot(a.x - n.x, a.y - n.y) - Math.hypot(b.x - n.x, b.y - n.y)));
  for (const c of cand) {
    if (seen.has(c.id)) continue;
    seen.add(c.id);
    related.push(c);
    if (related.length >= 4) break;
  }
  openCompareForNodes(related);
}

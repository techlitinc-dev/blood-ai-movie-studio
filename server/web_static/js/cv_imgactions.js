import { api, esc, icon, toast, openModal, closeModal, mediaUrl, readFileAsB64 } from './api.js';
import { S } from './state.js';
import {
  CV, modelInfo, modelsForKind, modelLabel, pickModel, takeForNode, genForNode,
  nodeDims, nodePrompt, nodeDisplayTitle, imageUrlForNode, imageNodeGroups,
  loadAssetImageItems, assetByPathOrId, reindexAssets, reindexGens, ASPECT_LIST, viewportCenterWorld,
  runBatchAndSync,
} from './cv_util.js';
import { openImagePanel, openEditMergeImagePanel, scheduleGensSettle, addRefsToImagePanel } from './cv_imgpanel.js';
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
  const body = {
    project_id: S.projectId,
    scene_id: sceneId,
    canvas_id: canvasId,
    model,
    provider: modelInfo(model)?.provider || (model === 'studio_concept' ? 'local' : 'runpod'),
    title: opts.title || 'Image',
    edit_mode: opts.editMode || '',
    source_node_id: opts.sourceNodeId || '',
    aspect_ratio: ratio,
    x: center.x,
    y: center.y,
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
      openImagePanel({ nodeId: n.id, genId: lastPhCreated.genId });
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
      openImagePanel({ nodeId: selEmptyPh.id, genId: sg ? sg.id : '', initialRefs: selectedImgs.map(n => ({ node_id: n.id, role: 'reference', img: imageUrlForNode(n), title: nodeDisplayTitle(n) })) });
      if (selectedImgs.length && selectedImgs[0].canvas_id === selEmptyPh.canvas_id) {
        const ops = selectedImgs.map(sn => ({ op: 'edge_add', src_id: sn.id, dst_id: selEmptyPh.id, role: 'identity' }));
        runBatchAndSync(selEmptyPh.canvas_id, ops, { silentSkip: true }).then(() => { if (addRefsToImagePanel) addRefsToImagePanel(selectedImgs.map(n => n.id)); }).catch(() => {});
      }
      return { node_id: selEmptyPh.id, gen_id: sg ? sg.id : '', reused: true };
    }
  }

  createPhInFlight = true;
  try {
    const out = await createImagePlaceholder({
      title: 'Image',
      canvasId: opts.canvasId || '',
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
        title: 'Image', sourceNodeId: n.id,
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

export async function openAddToStoryboardModal(n) {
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

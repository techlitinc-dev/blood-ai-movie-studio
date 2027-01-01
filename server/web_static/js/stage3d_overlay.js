import { api, esc, icon, toast } from './api.js';
import { S } from './state.js';
import { CV } from './cv_util.js';

let manifestPromise = null;
let stageModulePromise = null;
let active = null;

function ensureStageCss() {
  if (!document.querySelector('link[data-stage3d-css="base"]')) {
    const l1 = document.createElement('link');
    l1.rel = 'stylesheet';
    l1.href = '/stage3d/styles.css';
    l1.dataset.stage3dCss = 'base';
    document.head.appendChild(l1);
  }
  if (!document.querySelector('link[data-stage3d-css="light"]')) {
    const l2 = document.createElement('link');
    l2.rel = 'stylesheet';
    l2.href = '/stage3d/integration-light.css';
    l2.dataset.stage3dCss = 'light';
    document.head.appendChild(l2);
  }
}

function loadStageModule() {
  if (!stageModulePromise) stageModulePromise = import('/stage3d/stage3d.mjs');
  return stageModulePromise;
}

function loadManifest() {
  if (!manifestPromise) {
    manifestPromise = fetch('/stage3d/builtin/manifest.json').then(r => {
      if (!r.ok) throw new Error('Failed to load 3D builtin asset manifest');
      return r.json();
    }).then(m => {
      const byKey = new Map();
      for (const it of (m.assets || [])) {
        const url = '/stage3d/builtin/' + it.file;
        if (it.key) byKey.set(it.key, url);
        if (it.file) byKey.set(it.file, url);
      }
      return { manifest: m, byKey };
    });
  }
  return manifestPromise;
}

async function ensureManifestMaps() {
  const pack = await loadManifest();
  return pack;
}

function assetUrlFor(key, byKey) {
  const k = String(key || '').trim();
  if (!k) return '';
  if (k.startsWith('/') || /^https?:\/\//i.test(k) || k.startsWith('data:')) return k;
  if (byKey && byKey.has(k)) return byKey.get(k);
  const clean = k.replace(/^\/+/, '');
  if (byKey && byKey.has(clean)) return byKey.get(clean);
  return '/stage3d/builtin/' + clean;
}

let gnmPropsCache = { projectId: '', items: null, inflight: null };

async function loadGnmStageProps(force = false) {
  const pid = S.projectId || '';
  if (!pid) return [];
  if (!force && gnmPropsCache.items && gnmPropsCache.projectId === pid) return gnmPropsCache.items;
  if (!force && gnmPropsCache.inflight && gnmPropsCache.projectId === pid) return gnmPropsCache.inflight;
  const p = (async () => {
    try {
      const d = await api(`/api/v1/gnm/stage-models/${encodeURIComponent(pid)}`);
      const items = (d.items || []).map(it => ({
        id: 'gnm_' + String(it.model_url || '').replace(/[^a-zA-Z0-9]/g, ''),
        key: it.model_url,
        file: it.model_url,
        modelUrl: it.model_url,
        name: it.name || 'GNM Model',
        cover: '',
        coverUrl: it.cover_url || '',
        kind: 'prop',
        category: 'GNM Studio',
        tags: ['gnm', 'character'],
      }));
      gnmPropsCache = { projectId: pid, items, inflight: null };
      return items;
    } catch { return (gnmPropsCache.items || []); }
  })();
  gnmPropsCache.inflight = p;
  gnmPropsCache.projectId = pid;
  return p;
}

export function refreshGnmStageProps() {
  return loadGnmStageProps(true);
}

function makeAssetProvider(byKey, manifestAssets) {
  function entryFor(q, it) {
    const coverUrl = it.coverUrl || (it.cover ? '/stage3d/builtin/' + it.cover : '');
    return {
      id: it.id,
      name: it.name,
      nameZh: it.name,
      file: it.key || it.file,
      modelUrl: it.modelUrl || ('/stage3d/builtin/' + it.file),
      cover: it.cover || '',
      coverUrl,
      category: it.category || '',
      tags: Array.isArray(it.tags) ? it.tags : [],
      rig: it.rig || 'mixamorig',
      fbx: it.file,
      gif: '',
      gifUrl: '',
    };
  }
  return {
    resolveAssetUrl(key) { return assetUrlFor(key, byKey); },
    resolveMediaUrl(ref) {
      const r = ref || {};
      const raw = String(r.sourceUrl || (r.kind === 'character' ? '' : r.sourcePath) || '').trim();
      return assetUrlFor(raw, byKey);
    },
    async searchAssets(q) {
      const kind = q.kind || 'character';
      let list = (manifestAssets || []).filter(it => it.kind === kind);
      if (kind === 'prop') list = (await loadGnmStageProps(false)).concat(list);
      if (kind === 'motion' || kind === 'primitive') list = [];
      if (q.keyword) {
        const kw = String(q.keyword).toLowerCase();
        list = list.filter(it => (it.name || '').toLowerCase().includes(kw) || (it.tags || []).some(t => String(t).toLowerCase().includes(kw)));
      }
      if (q.category) list = list.filter(it => (it.category || '') === q.category);
      if (Array.isArray(q.tags) && q.tags.length) {
        list = list.filter(it => q.tags.some(t => (it.tags || []).includes(t)));
      }
      const page = Math.max(1, q.pageNo || 1);
      const size = Math.max(1, q.pageSize || 24);
      const items = list.slice((page - 1) * size, page * size).map(it => entryFor(q, it));
      return { items, total: list.length, pageNo: page, pageSize: size };
    },
    async listAssetFacets(kind) {
      if (kind === 'motion') return { categories: [], tags: [] };
      const cats = new Map(), tags = new Map();
      const src = kind === 'prop' ? (await loadGnmStageProps(false)).concat(manifestAssets || []) : (manifestAssets || []);
      for (const it of src) {
        if (it.kind !== kind) continue;
        const c = it.category || '';
        cats.set(c, (cats.get(c) || 0) + 1);
        for (const t of (it.tags || [])) tags.set(t, (tags.get(t) || 0) + 1);
      }
      return {
        categories: Array.from(cats.entries()).map(([value, count]) => ({ value, count })),
        tags: Array.from(tags.entries()).map(([value, count]) => ({ value, count })),
      };
    },
    async loadPoseAsset(modelUrl) {
      try {
        const r = await fetch(assetUrlFor(modelUrl, byKey));
        if (!r.ok) return null;
        const j = await r.json();
        if (!j || !Array.isArray(j.hips) || !j.bones) return null;
        return { hips: j.hips, bones: j.bones, poseId: j.pose_id || undefined };
      } catch { return null; }
    },
    async loadPoseById(poseId) {
      const raw = String(poseId || '');
      const shortId = raw.replace(/^a3d_pose_/, '');
      const it = (manifestAssets || []).find(a => a.kind === 'pose' && (a.id === raw || a.id === shortId || a.id === 'a3d_pose_' + shortId));
      if (!it) return null;
      return this.loadPoseAsset('/stage3d/builtin/' + it.file);
    },
  };
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => {
      const s = String(r.result || '');
      const idx = s.indexOf(',');
      resolve(idx >= 0 ? s.slice(idx + 1) : s);
    };
    r.onerror = () => reject(new Error('Failed to read export blob'));
    r.readAsDataURL(blob);
  });
}

async function refreshCanvasQuiet() {
  try {
    if (CV.hooks.loadCanvasData) await CV.hooks.loadCanvasData({ quiet: true });
    if (CV.hooks.syncAll) CV.hooks.syncAll();
  } catch {}
}

function parseAspect(str) {
  const m = String(str || '').match(/([\d.]+)\s*:\s*([\d.]+)/);
  if (m) {
    const w = parseFloat(m[1]), h = parseFloat(m[2]);
    if (w > 0 && h > 0) return w / h;
  }
  return 16 / 9;
}

export async function createStageSceneOnCanvas(opts = {}) {
  const projectId = opts.projectId || S.projectId;
  const sceneId = opts.sceneId || S.activeSceneId || '';
  const canvasId = opts.canvasId || '';
  const name = opts.name || '3D Scene';
  const mod = await loadStageModule();
  const { manifest, byKey } = await ensureManifestMaps();
  const prov = makeAssetProvider(byKey, manifest.assets || []);
  const fps = (S.bundle && S.bundle.project && Number(S.bundle.project.fps)) || 24;
  const doc = await mod.createInitialDraft(prov, {
    name,
    fps,
    totalFrames: fps * 5,
    camera: { position: { x: 1.4, y: 1.7, z: 5.6 }, rotation: { x: 0, y: 0, z: 0 }, fov: 40, lookAt: { x: 0, y: 1.15, z: 0 } },
  });
  const ar = (S.bundle && S.bundle.project && S.bundle.project.aspect_ratio) || '16:9';
  doc.content.aspectRatio = ar && ar !== 'auto' ? ar : '16:9';
  if (doc.content.environment && doc.content.environment.background) doc.content.environment.background.skyColor = '#d5dbe3';

  const res = await api(`/api/v1/projects/${encodeURIComponent(projectId)}/stage-scenes`, 'POST', {
    scene_id: sceneId, canvas_id: canvasId, name,
    doc_json: JSON.stringify(doc), camera_count: 1,
    source_node_id: opts.sourceNodeId || '',
    x: opts.x ?? 120, y: opts.y ?? 120, w: opts.w ?? 420, h: opts.h ?? 310,
  });
  await refreshCanvasQuiet();
  if (opts.open !== false && res && res.scene && res.scene.id) {
    await openStageSceneEditor(res.scene.id);
  }
  return res;
}

export function isStageEditorOpen() {
  return !!active && !active.destroyed;
}

export function closeActiveStageEditor() {
  if (active) return active.close();
  return Promise.resolve();
}

export async function openStageSceneEditor(stageSceneId) {
  const stageId = stageSceneId;
  if (!stageSceneId) { toast('No 3D scene linked to this card', true); return null; }
  if (active && !active.destroyed) {
    if (active.stageId === stageSceneId) return active;
    await active.close();
  }

  ensureStageCss();
  const mod = await loadStageModule();
  const { manifest, byKey } = await ensureManifestMaps();
  const prov = makeAssetProvider(byKey, manifest.assets || []);
  const row = await api(`/api/v1/stage-scenes/${encodeURIComponent(stageSceneId)}`);

  const root = document.createElement('div');
  root.id = 'flk-stage3d-overlay';
  root.className = 'flk-stage3d-scope';
  root.style.cssText = 'position:fixed;inset:0;z-index:1200;background:#f7f6f3;display:flex;flex-direction:column;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color:#1d1d1f';
  root.setAttribute('data-pod-ui', '1');
  root.innerHTML = `
    <div class="stg-host-bar" style="height:50px;min-height:50px;display:flex;align-items:center;gap:10px;padding:0 14px;background:#fff;border-bottom:1px solid #e4e2dd;flex-wrap:nowrap;overflow-x:auto">
      <span style="font-size:14px;font-weight:700;white-space:nowrap">3D Stage</span>
      <span class="stg-scene-name" style="font-size:12.5px;color:#4f4e49;max-width:200px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(row.name)}</span>
      <span class="stg-status" style="font-size:11px;font-weight:600;padding:3px 9px;border-radius:999px;background:#f1f0ec;color:#55534e;white-space:nowrap">Loading 3D studio…</span>
      <div style="flex:1;min-width:8px"></div>
      <select class="stg-cam-sel" title="Camera used for Capture Still and Record Camera Take" style="height:30px;border:1px solid #d8d5ce;border-radius:7px;background:#fff;font-size:11.5px;padding:0 8px;max-width:170px"></select>
      <label style="font-size:11px;color:#3a3935;display:flex;align-items:center;gap:4px;white-space:nowrap;cursor:pointer" title="Hides character name labels during capture and restores them afterwards">
        <input type="checkbox" class="stg-clean-labels" checked />No labels</label>
      <label style="font-size:11px;color:#3a3935;display:flex;align-items:center;gap:4px;white-space:nowrap;cursor:pointer" title="Hides ground grid/floor during capture and restores them afterwards">
        <input type="checkbox" class="stg-clean-grid" />No grid</label>
      <select class="stg-res-sel" title="Export resolution height" style="height:30px;border:1px solid #d8d5ce;border-radius:7px;background:#fff;font-size:11.5px;padding:0 6px">
        <option value="540">540p (fast)</option>
        <option value="720" selected>720p</option>
        <option value="1080">1080p</option>
      </select>
      <select class="stg-dur-sel" title="Take length to record (uses camera motion & keyframes in this span)" style="height:30px;border:1px solid #d8d5ce;border-radius:7px;background:#fff;font-size:11.5px;padding:0 6px">
        <option value="timeline" selected>Full timeline</option>
        <option value="2">2s take</option>
        <option value="5">5s take</option>
        <option value="10">10s take</option>
      </select>
      <button type="button" class="btn sm" data-stg-act="still" style="white-space:nowrap">Capture Still</button>
      <button type="button" class="btn sm" data-stg-act="record" style="white-space:nowrap" title="Renders deterministic camera frames and saves an H.264 MP4 take onto the canvas">Record Camera Take</button>
      <button type="button" class="btn sm" data-stg-act="to-h3" style="white-space:nowrap" title="Records this camera take + still and opens MiniMax H3 Omni video panel preloaded with the motion guide">Send to MiniMax H3</button>
      <button type="button" class="btn sm" data-stg-act="cancel-record" style="display:none;white-space:nowrap">Cancel</button>
      <button type="button" class="btn sm primary" data-stg-act="close" style="white-space:nowrap">Save &amp; Close</button>
    </div>
    <div class="stg-body" style="flex:1;min-height:0;position:relative;background:#f7f6f3">
      <div class="stg-loading" style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font-size:13px;color:#5f5d57;z-index:5;background:#f7f6f3">Starting local 3D studio (WebGL)…</div>
      <div class="stg-mount" style="position:absolute;inset:0"></div>
    </div>
    <div style="height:22px;min-height:22px;display:flex;align-items:center;justify-content:space-between;padding:0 12px;font-size:10.5px;color:#7a7870;background:#faf9f7;border-top:1px solid #eceae5">
      <span>Saved in FLICKLONG project database · takes appear as canvas nodes wired to this 3D card</span>
      <span title="Scene3D code: Apache-2.0. Built-in character & pose assets: CC BY 4.0.">Scene3D engine (Apache-2.0) · Scene3D built-in assets © Topview, CC BY 4.0</span>
    </div>`;
  document.body.appendChild(root);

  const statusEl = root.querySelector('.stg-status');
  const camSel = root.querySelector('.stg-cam-sel');
  const resSel = root.querySelector('.stg-res-sel');
  const recordBtn = root.querySelector('[data-stg-act="record"]');
  const cancelRecordBtn = root.querySelector('[data-stg-act="cancel-record"]');
  const stillBtn = root.querySelector('[data-stg-act="still"]');
  const closeBtn = root.querySelector('[data-stg-act="close"]');

  let apiRef = null;
  let handle = null;
  let rev = row.rev;
  let lastDoc = null;
  try { lastDoc = JSON.parse(row.doc_json); } catch { lastDoc = null; }
  let lastFcurves = null;
  try { lastFcurves = row.fcurves_json ? JSON.parse(row.fcurves_json) : null; } catch { lastFcurves = null; }

  const setStatus = (text, kind = 'neutral') => {
    if (!statusEl) return;
    statusEl.textContent = text;
    statusEl.style.background = kind === 'error' ? '#fdeceb' : kind === 'ok' ? '#e6f5ec' : kind === 'busy' ? '#fff4d6' : '#f1f0ec';
    statusEl.style.color = kind === 'error' ? '#a3281d' : kind === 'ok' ? '#1b6b3d' : kind === 'busy' ? '#7a5400' : '#55534e';
  };

  const stateObj = {
    stageId, root, rev, destroyed: false, closing: false, recordAbort: null,
    async close() {
      if (!stateObj || stateObj.destroyed || stateObj.closing) return;
      stateObj.closing = true;
      setStatus('Saving before close…', 'busy');
      try {
        if (apiRef && apiRef.session) await apiRef.session.save({ captureCover: true });
      } catch {}
      stateObj.destroyed = true;
      document.removeEventListener('keydown', onKey, true);
      try { if (handle) handle.unmount(); } catch {}
      root.remove();
      if (active === stateObj) active = null;
      await refreshCanvasQuiet();
    },
  };

  const doSave = async (doc, fc) => {
    if (stateObj.destroyed) return;
    lastDoc = doc;
    if (fc !== undefined) lastFcurves = fc;
    const fcJson = lastFcurves == null ? 'null' : JSON.stringify(lastFcurves);
    const name = (doc && doc.extra && doc.extra.customDraftName) || row.name;
    const nodes = (doc && doc.content && Array.isArray(doc.content.nodes)) ? doc.content.nodes : [];
    const camCount = Math.max(1, nodes.filter(n => n && n.type === 'camera').length);
    setStatus('Saving…', 'busy');
    const payload = baseRev => ({
      base_rev: baseRev, doc_json: JSON.stringify(doc), fcurves_json: fcJson,
      name, camera_count: camCount,
    });
    try {
      const r = await api(`/api/v1/stage-scenes/${encodeURIComponent(stageSceneId)}`, 'PUT', payload(rev));
      rev = r.rev;
      stateObj.rev = rev;
      if (CV.stageScenes && CV.stageScenes.get(stageId)) {
        const m = CV.stageScenes.get(stageId);
        m.rev = rev; m.camera_count = camCount; m.name = name;
      }
      setStatus(`Saved · rev ${rev}`, 'ok');
    } catch (e) {
      if (e && e.status === 409) {
        try {
          const fresh = await api(`/api/v1/stage-scenes/${encodeURIComponent(stageSceneId)}`);
          rev = fresh.rev;
          const r = await api(`/api/v1/stage-scenes/${encodeURIComponent(stageSceneId)}`, 'PUT', payload(rev));
          rev = r.rev;
          stateObj.rev = rev;
          setStatus(`Saved · rev ${rev}`, 'ok');
          return;
        } catch (e2) {
          setStatus('Save failed', 'error');
          throw e2;
        }
      }
      setStatus('Save failed', 'error');
      throw e;
    }
  };

  const adapter = {
    ...prov,
    getNavigationHintDismissed: () => true,
    dismissNavigationHint: () => {},
    async loadDocument() { return JSON.parse(row.doc_json); },
    async loadFCurves() { return lastFcurves; },
    saveDocumentState: (id, doc, fc) => doSave(doc, fc),
    saveDocument: (id, doc) => doSave(doc, undefined),
    saveFCurves: (id, fc) => doSave(lastDoc, fc),
    async saveThumbnail(id, blob) {
      try {
        const b64 = await blobToBase64(blob);
        const r = await api(`/api/v1/stage-scenes/${encodeURIComponent(stageSceneId)}/thumbnail`, 'POST', { data_b64: b64 });
        if (CV.stageScenes && CV.stageScenes.get(stageId)) CV.stageScenes.get(stageId).thumb_path = r.thumb_path;
      } catch (e) {
        console.warn('[3d-stage] cover save failed', e);
      }
    },
    onDocumentChange(id, doc, fc) {
      lastDoc = doc;
      if (fc !== undefined) lastFcurves = fc;
      setStatus('Unsaved changes…', 'neutral');
      refreshCamListSoon();
    },
    async onExport(blob, meta) {
      await exportBlobToCanvas(blob, meta);
    },
  };

  async function uploadBlobResult(blob, label) {
    const isVideo = blob.type.startsWith('video/') || /\.(mp4|webm|mov)$/i.test(label);
    if (isVideo) {
      const b64 = await blobToBase64(blob);
      const container = blob.type.includes('mp4') || /\.mp4$/i.test(label) ? 'mp4' : 'webm';
      const h = Number(resSel.value) || 720;
      const ar = lastDoc && lastDoc.content ? parseAspect(lastDoc.content.aspectRatio) : 16 / 9;
      const w = Math.round((h * ar) / 2) * 2;
      return api(`/api/v1/stage-scenes/${encodeURIComponent(stageSceneId)}/export-video`, 'POST', {
        label, video_b64: b64, container, duration_ms: 0, width: w, height: h,
      });
    }
    const b64 = await blobToBase64(blob);
    return api(`/api/v1/stage-scenes/${encodeURIComponent(stageSceneId)}/export-still`, 'POST', {
      label, png_b64: b64, width: 1280, height: 720, frame: 0,
    });
  }

  async function exportBlobToCanvas(blob, meta) {
    setStatus('Saving export to canvas…', 'busy');
    try {
      const label = ((meta && meta.filename) || '3D export').replace(/\.[a-z0-9]+$/i, '');
      await uploadBlobResult(blob, label);
      setStatus('Saved to canvas', 'ok');
      toast('3D export placed on canvas');
      await refreshCanvasQuiet();
    } catch (e) {
      setStatus('Export failed', 'error');
      toast(e.message || '3D export failed', true, 5000);
      throw e;
    }
  }

  let camTimer = null;
  function rebuildCamOptions() {
    if (!lastDoc || !lastDoc.content || !Array.isArray(lastDoc.content.nodes)) return;
    const cams = lastDoc.content.nodes.filter(n => n && n.type === 'camera');
    const prev = camSel.value || (lastDoc.content.activeShotCameraNodeId || (cams[0] && cams[0].id) || '');
    const sig = cams.map(c => `${c.id}:${c.name}`).join('|');
    if (camSel.dataset.sig !== sig) {
      camSel.dataset.sig = sig;
      camSel.innerHTML = cams.map(c => `<option value="${esc(c.id)}">${esc(c.name || c.id)}</option>`).join('') || '<option value="">No camera</option>';
    }
    const want = cams.some(c => c.id === prev) ? prev : (cams[0] && cams[0].id) || '';
    if (want && camSel.value !== want) camSel.value = want;
  }

  function refreshCamListSoon() {
    if (camTimer) clearTimeout(camTimer);
    camTimer = setTimeout(() => { if (!stateObj.destroyed && document.activeElement !== camSel) rebuildCamOptions(); }, 900);
  }

  function selectedCam() {
    const cams = lastDoc && lastDoc.content && Array.isArray(lastDoc.content.nodes) ? lastDoc.content.nodes.filter(n => n.type === 'camera') : [];
    const id = camSel.value || (lastDoc && lastDoc.content && lastDoc.content.activeShotCameraNodeId) || (cams[0] && cams[0].id) || '';
    return cams.find(c => c.id === id) || cams[0] || null;
  }

  async function withCleanFlags(fn) {
    if (!apiRef) return fn();
    const s = apiRef.useStore.getState();
    if (s.playing) { try { s.togglePlay(); } catch {} }
    const disp = (s.doc && s.doc.content && s.doc.content.environment && s.doc.content.environment.display) || {};
    const prevLabels = disp.characterLabelsVisible !== false;
    const prevGround = disp.groundVisible !== false;
    const hideLabels = root.querySelector('.stg-clean-labels').checked;
    const hideGrid = root.querySelector('.stg-clean-grid').checked;
    try {
      if (hideLabels || hideGrid) {
        s.updateEnvironment({ characterLabelsVisible: !hideLabels, groundVisible: !hideGrid });
        await new Promise(r => setTimeout(r, 100));
      }
      return await fn();
    } finally {
      try {
        if (hideLabels || hideGrid) s.updateEnvironment({ characterLabelsVisible: prevLabels, groundVisible: prevGround });
      } catch {}
    }
  }

  async function onCaptureStill() {
    if (!apiRef || stateObj.destroyed) return;
    const cam = selectedCam();
    if (!cam) { toast('Add a camera in the 3D scene first', true); return; }
    stillBtn.disabled = true;
    setStatus('Capturing 3D still…', 'busy');
    try {
      const h = Number(resSel.value) || 720;
      const ar = lastDoc && lastDoc.content ? parseAspect(lastDoc.content.aspectRatio) : 16 / 9;
      const w = Math.round((h * ar) / 2) * 2;
      const blob = await withCleanFlags(async () => {
        const st = apiRef.useStore.getState();
        return apiRef.stage.previewFrame({
          cameraId: cam.id, label: cam.name || 'Camera', width: w, height: h,
          frame: st.frame || 0, userKeys: st.userKeys, userKeysEnabled: st.userKeysEnabled, chainCameraMotion: st.chainCameraMotion,
        });
      });
      const b64 = await blobToBase64(blob);
      const stillOut = await api(`/api/v1/stage-scenes/${encodeURIComponent(stageSceneId)}/export-still`, 'POST', {
        label: `${row.name} · ${cam.name || 'Camera'}`, png_b64: b64, width: w, height: h, frame: (apiRef.useStore.getState().frame || 0),
      });
      setStatus('Still added to canvas', 'ok');
      toast('3D camera still placed on canvas');
      await refreshCanvasQuiet();
      try { apiRef.session.save({ captureCover: true }); } catch {}
      return stillOut;
    } catch (e) {
      setStatus('Still capture failed', 'error');
      toast(e.message || 'Still capture failed', true, 5000);
    } finally {
      stillBtn.disabled = false;
    }
  }

  async function onRecordTake() {
    if (!apiRef || stateObj.destroyed) return;
    const cam = selectedCam();
    if (!cam) { toast('Add a camera in the 3D scene first', true); return; }
    const doc = lastDoc || apiRef.useStore.getState().doc;
    const tl = (doc && doc.content && doc.content.timeline) || {};
    const fps = Number(tl.fps) || 24;
    const frameStart = Number(tl.frameStart) || 0;
    const tlEnd = Number(tl.frameEnd) || (frameStart + fps * 5);
    const durSel = root.querySelector('.stg-dur-sel');
    const isFullSpan = durSel && durSel.value === 'timeline';
    const secs = durSel ? (Number(durSel.value) || 5) : 5;
    const frameEnd = isFullSpan ? Math.max(frameStart + 1, tlEnd) : Math.max(frameStart + 1, Math.min(tlEnd, frameStart + Math.round(fps * secs)));
    const h = Number(resSel.value) || 720;
    const ar = doc && doc.content ? parseAspect(doc.content.aspectRatio) : 16 / 9;
    const w = Math.round((h * ar) / 2) * 2;

    const ac = new AbortController();
    stateObj.recordAbort = ac;
    recordBtn.disabled = true;
    cancelRecordBtn.style.display = '';
    setStatus(`Rendering take 0/${frameEnd - frameStart + 1}…`, 'busy');
    let exportOut = null;
    try {
      await withCleanFlags(() => apiRef.stage.recordRange({
        cameraId: cam.id, label: cam.name || 'Camera', width: w, height: h,
        frameStart, frameEnd, fps,
        userKeys: (apiRef.useStore.getState().userKeys || {}),
        userKeysEnabled: !!apiRef.useStore.getState().userKeysEnabled,
        chainCameraMotion: !!apiRef.useStore.getState().chainCameraMotion,
        signal: ac.signal,
        onProgress: p => setStatus(`Rendering take ${p.index}/${p.total}…`, 'busy'),
        onExport: async (blob) => {
          setStatus('Transcoding MP4 & placing on canvas…', 'busy');
          const b64 = await blobToBase64(blob);
          const container = blob.type.includes('mp4') ? 'mp4' : 'webm';
          const durMs = Math.round(((frameEnd - frameStart + 1) / fps) * 1000);
          exportOut = await api(`/api/v1/stage-scenes/${encodeURIComponent(stageSceneId)}/export-video`, 'POST', {
            label: `${row.name} · ${cam.name || 'Camera'}`, video_b64: b64, container, duration_ms: durMs, width: w, height: h,
          });
        },
      }));
      if (ac.signal.aborted) {
        setStatus('Take cancelled', 'neutral');
        toast('Camera take recording cancelled');
      } else {
        setStatus('Take added to canvas', 'ok');
        toast('3D camera take MP4 placed on canvas');
        await refreshCanvasQuiet();
        try { apiRef.session.save({ captureCover: true }); } catch {}
      }
      return ac.signal.aborted ? null : exportOut;
    } catch (e) {
      setStatus(ac.signal.aborted ? 'Take cancelled' : 'Take render failed', ac.signal.aborted ? 'neutral' : 'error');
      toast(e.message || 'Camera take render failed', true, 5200);
    } finally {
      stateObj.recordAbort = null;
      recordBtn.disabled = false;
      cancelRecordBtn.style.display = 'none';
    }
  }

  async function onSendPrevizToH3() {
    if (!apiRef || stateObj.destroyed) return;
    const btn = root.querySelector('[data-stg-act="to-h3"]');
    if (btn) btn.disabled = true;
    try {
      setStatus('Capturing keyframe still…', 'busy');
      const stillOut = await onCaptureStill();
      setStatus('Recording camera motion guide…', 'busy');
      const vidOut = await onRecordTake();
      if (!vidOut || !vidOut.take_id) {
        setStatus('Recording cancelled or failed', 'neutral');
        return;
      }
      const doc = lastDoc || apiRef.useStore.getState().doc;
      const tl = (doc && doc.content && doc.content.timeline) || {};
      const fps = Number(tl.fps) || 24;
      const frames = Math.max(1, (Number(tl.frameEnd) || 0) - (Number(tl.frameStart) || 0) + 1);
      const m = await import('./bloodshot_previz_ui.js');
      await m.openH3WithPreviz({
        videoTakeId: vidOut.take_id, videoNodeId: vidOut.node_id, videoUrl: vidOut.url,
        stillTakeId: stillOut ? stillOut.take_id : '', stillNodeId: stillOut ? stillOut.node_id : '', stillUrl: stillOut ? stillOut.url : '',
        sceneId: row.scene_id || S.activeSceneId, canvasId: row.canvas_id || '',
        label: `${row.name} · Previz motion`, durationFrames: frames, fps,
      });
    } catch (e) {
      toast(e.message || 'Could not send previz to MiniMax H3', true, 6000);
      setStatus('Send to H3 failed — see message', 'error');
    } finally {
      if (btn && document.body.contains(btn)) btn.disabled = false;
    }
  }

  function onKey(e) {
    if (e.key !== 'Escape') return;
    if (!root.isConnected) return;
    const portalRoot = root.querySelector('.t3d-portal-root');
    if (portalRoot && portalRoot.childElementCount > 0) return;
    e.preventDefault();
    e.stopPropagation();
    stateObj.close();
  }

  root.querySelector('[data-stg-act="still"]').onclick = () => onCaptureStill();
  root.querySelector('[data-stg-act="record"]').onclick = () => onRecordTake();
  root.querySelector('[data-stg-act="to-h3"]').onclick = () => onSendPrevizToH3();
  root.querySelector('[data-stg-act="cancel-record"]').onclick = () => { if (stateObj.recordAbort) stateObj.recordAbort.abort(); };
  root.querySelector('[data-stg-act="close"]').onclick = () => stateObj.close();

  active = stateObj;
  document.addEventListener('keydown', onKey, true);

  try {
    handle = mod.mountStageStudio(root.querySelector('.stg-mount'), {
      adapter, documentId: stageSceneId,
      autoSaveIntervalMs: 4000,
      onReady: (a) => {
        apiRef = a;
        const loadEl = root.querySelector('.stg-loading');
        if (loadEl) loadEl.remove();
        rebuildCamOptions();
        setStatus(`Ready · rev ${rev}`, 'ok');
        setTimeout(() => { if (!stateObj.destroyed) { rebuildCamOptions(); try { a.session.save({ captureCover: true }); } catch {} } }, 1500);
      },
      onClose: () => { stateObj.close(); },
    });
  } catch (e) {
    stateObj.destroyed = true;
    root.remove();
    if (active === stateObj) active = null;
    toast(e.message || 'Could not mount 3D studio', true, 5200);
    return null;
  }
  return stateObj;
}

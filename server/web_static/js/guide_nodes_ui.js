import { api, esc, toast } from './api.js';
import { S } from './state.js';
import { CV, runBatch, runBatchAndSync, nodeUid } from './cv_util.js';
import { showExtMenu } from './ui_ext.js';

const GNM_EXPR_PRESETS = [
  ['from_video', 'Follow GNM video (auto)'],
  ['neutral', 'Neutral'], ['happy', 'Happy'], ['laugh', 'Laugh'], ['surprised', 'Surprised'],
  ['sad', 'Sad'], ['angry', 'Angry'], ['scared', 'Scared'], ['disgusted', 'Disgusted'],
  ['doubt', 'Doubt'], ['kiss', 'Kiss'], ['wink', 'Wink'], ['sleepy', 'Sleepy'],
];

let catalogCache = null;
let catalogPromise = null;
let hooksBound = false;
let hooks = { deleteNodes: null };
let settingsOverlay = null;
let pickerOverlay = null;
const saveTimers = new Map();

export function getGuideCatalogSync() { return catalogCache; }

export function guideTotalCount() {
  return catalogCache && catalogCache.defs ? catalogCache.defs.length : 423;
}

export async function ensureGuideCatalog() {
  if (catalogCache) return catalogCache;
  if (catalogPromise) return catalogPromise;
  catalogPromise = api('/api/v1/guide-nodes/catalog').then(res => {
    catalogCache = {
      groups: Array.isArray(res && res.groups) ? res.groups : [],
      defs: Array.isArray(res && res.defs) ? res.defs : [],
      bySubtype: new Map((res && res.defs || []).map(d => [d.subtype, d])),
    };
    window.dispatchEvent(new CustomEvent('flick:guide-changed'));
    return catalogCache;
  }).catch(err => {
    catalogPromise = null;
    throw err;
  });
  return catalogPromise;
}

export function getGuideDef(subtype) {
  if (!catalogCache) return null;
  return catalogCache.bySubtype.get(subtype) || null;
}

export function readGuideParams(n) {
  let raw = {};
  try { raw = JSON.parse((n && n.body) || '{}') || {}; } catch { raw = {}; }
  return {
    subtype: raw.subtype || (n && n.ref_id) || '',
    variant: raw.variant || '',
    custom: raw.custom || '',
    strength: typeof raw.strength === 'number' ? Math.max(0, Math.min(200, Math.round(raw.strength))) : 100,
    bypassed: !!raw.bypassed,
    expr: raw.expr || '',
    use_media: raw.use_media !== false,
  };
}

export function defaultGuideParams(def) {
  return {
    subtype: def.subtype,
    variant: '',
    custom: '',
    strength: 100,
    bypassed: false,
    expr: def.expr || (def.special === 'gnm_face' ? 'from_video' : ''),
    use_media: def.use_media !== false,
  };
}

function writeGuideBody(p) {
  return JSON.stringify({
    subtype: p.subtype, variant: p.variant || '', custom: p.custom || '',
    strength: typeof p.strength === 'number' ? p.strength : 100,
    bypassed: !!p.bypassed, expr: p.expr || '', use_media: p.use_media !== false,
  });
}

function guideExprPhrase(expr) {
  const k = String(expr || '').trim().toLowerCase();
  const map = {
    neutral: 'neutral calm face with relaxed brows and lips',
    happy: 'warm happy Duchenne smile with lifted cheeks and crinkled lower eyelids',
    laugh: 'joyful open-mouth laughter with raised cheeks and squinted eyes',
    surprised: 'wide-eyed surprise with high brows and dropped O-shaped jaw',
    sad: 'sad grief expression with inner brows raised, glossy eyes and downturned lips',
    angry: 'angry scowl with brows pulled down and together, intense stare and clenched jaw',
    scared: 'fearful alarm with raised pinched brows, wide eyes and tense stretched lips',
    disgusted: 'disgusted expression with wrinkled nose and raised curled upper lip',
    doubt: 'skeptical doubtful look with one raised eyebrow and crooked half-smirk',
    kiss: 'pursed puckered kiss lips pushed forward',
    wink: 'playful single-eye wink with lifted cheek and crooked smile',
    sleepy: 'sleepy drowsy half-closed heavy eyelids and slack facial muscles',
  };
  if (map[k]) return map[k];
  return `${String(expr || '').trim()} facial expression matching the connected GNM reference`;
}

function guideStrengthPhrase(group, strength) {
  const s = Math.max(0, Math.min(200, strength));
  if (group === 'Acting' || group === 'Pose') {
    if (s >= 150) return ' (very intense, exaggerated)';
    if (s >= 120) return ' (strong, pronounced)';
    if (s < 40) return ' (barely perceptible micro-expression)';
    if (s < 75) return ' (subtle, restrained)';
    return '';
  }
  if (s < 75) return ' (subtle, understated)';
  if (s >= 140) return ' (pronounced, strong emphasis)';
  return '';
}

export function guideTextForJs(def, p) {
  if (!def) return '';
  const base = String(def.text || '').trim() || String(def.label || '').trim();
  const v = String(p.variant || '').trim();
  let out = v ? `${base}, ${v}` : base;
  out += guideStrengthPhrase(def.group || '', p.strength ?? 100);
  const ex = String(p.expr || '').trim();
  if (def.special && ex && ex.toLowerCase() !== 'from_video') out += `, ${guideExprPhrase(ex)}`;
  const c = String(p.custom || '').trim();
  if (c) out += `, ${c}`;
  return out;
}

export function guideNegForJs(def) {
  return def ? String(def.neg || '').trim() : '';
}

export function guideNodeSig(n) {
  const p = readGuideParams(n);
  const inCount = CV.edges ? CV.edges.filter(e => e.dst_id === n.id && e.role === 'prompt').length : 0;
  return `${n.ref_id}|${p.variant}|${p.custom}|${p.strength}|${p.bypassed ? 1 : 0}|${p.expr}|${p.use_media ? 1 : 0}|${inCount}`;
}

function trunc(s, n) {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n - 1) + '…' : t;
}

function mediaRoleForGuideSource(srcNode) {
  if (!srcNode) return 'prompt';
  if (srcNode.kind === 'gen_video' || srcNode.kind === 'video_ref') return 'motion_ref';
  if (srcNode.kind === 'image_ref' || srcNode.kind === 'gen_frame' || srcNode.kind === 'gen_image' || srcNode.kind === 'shot_card' || srcNode.kind === 'character_card') return 'composition';
  return 'prompt';
}

export function guideWireDefaultRole(src, dst) {
  if (!src || !dst) return 'prompt';
  if (src.kind === 'guide_node') return 'prompt';
  if (dst.kind === 'guide_node') {
    const def = getGuideDef(dst.ref_id || readGuideParams(dst).subtype);
    if (def && def.special && (src.kind === 'gen_video' || src.kind === 'video_ref' || src.kind === 'image_ref' || src.kind === 'gen_frame' || src.kind === 'gen_image')) {
      return mediaRoleForGuideSource(src);
    }
    return 'prompt';
  }
  return '';
}

function exprOptionsHtml(cur) {
  return GNM_EXPR_PRESETS.map(([k, lbl]) => `<option value="${esc(k)}" ${cur === k ? 'selected' : ''}>${esc(lbl)}</option>`).join('');
}

export function guideNodeCardHtml(n) {
  ensureGuideCatalog().catch(() => {});
  const p = readGuideParams(n);
  const def = getGuideDef(p.subtype || n.ref_id);
  const color = (def && def.color) || '#6366f1';
  const label = n.title || (def && def.label) || 'Guide Node';
  const groupLabel = def ? def.group : 'Guide';
  const outText = def ? guideTextForJs(def, p) : '';
  const variantOpts = def && def.variants ? def.variants.map(v => `<option value="${esc(v)}" ${p.variant === v ? 'selected' : ''}>${esc(trunc(v, 44))}</option>`).join('') : '';
  const isGnm = !!(def && def.special);
  const inEdges = CV.edges ? CV.edges.filter(e => e.dst_id === n.id && e.role === 'prompt').length : 0;
  const mediaInEdges = CV.edges ? CV.edges.filter(e => e.dst_id === n.id && e.role !== 'prompt').length : 0;

  return `<div class="gno-card ${p.bypassed ? 'gno-bypassed' : ''}" data-gno-card="${esc(n.id)}" style="--gno-color:${esc(color)}">
    <div class="gno-hdr">
      <div class="gno-hdr-top">
        <span class="gno-dot" style="background:${esc(color)}"></span>
        <span class="gno-title" title="${esc(label)}">${esc(label)}</span>
        <button type="button" class="gno-byp ${p.bypassed ? 'is-byp' : 'is-on'}" data-ga-act="bypass" data-nid="${esc(n.id)}" data-stop-drag="1" title="Bypass guide (D)">${p.bypassed ? 'BYPASS' : 'ON'}</button>
      </div>
      <div class="gno-sub"><span>${esc(groupLabel)}</span><span class="gno-local">$0 · local chain</span></div>
    </div>
    <div class="gno-fields" data-stop-drag="1">
      ${isGnm ? `<label class="gno-fl">Expression preset</label><select class="gno-ctl" data-ga-field="expr" data-nid="${esc(n.id)}" data-stop-drag="1">${exprOptionsHtml(p.expr || 'from_video')}</select>` : ''}
      ${!isGnm && def && def.variants && def.variants.length ? `<label class="gno-fl">Variant</label><select class="gno-ctl" data-ga-field="variant" data-nid="${esc(n.id)}" data-stop-drag="1"><option value="">Default craft text</option>${variantOpts}</select>` : ''}
      <div class="gno-str-row">
        <span class="gno-fl">Strength</span>
        <input type="range" min="20" max="180" step="5" value="${p.strength}" data-ga-field="strength" data-nid="${esc(n.id)}" data-stop-drag="1">
        <b class="gno-str-val" data-ga-str-val>${p.strength}%</b>
      </div>
      ${isGnm ? `<label class="gno-check" data-stop-drag="1"><input type="checkbox" data-ga-field="use_media" data-nid="${esc(n.id)}" ${p.use_media ? 'checked' : ''} data-stop-drag="1"><span>Use wired GNM media as ref (<b>&lt;Video 1&gt;</b> / image)</span></label>
      <div class="gno-hint">${mediaInEdges ? `${mediaInEdges} media source${mediaInEdges === 1 ? '' : 's'} wired — drag a GNM video/image into input port` : 'Drag GNM video or image output port → this input port'}</div>` : ''}
      <input type="text" class="gno-inp" data-ga-field="custom" data-nid="${esc(n.id)}" value="${esc(p.custom)}" placeholder="Extra custom detail (optional)…" data-stop-drag="1">
    </div>
    <div class="gno-preview" data-stop-drag="1">
      <div class="gno-io-lbl"><span>OUT → prompt chain</span><span>${inEdges} in</span></div>
      <div class="gno-out gno-scroll" data-ga-out data-stop-drag="1">${esc(p.bypassed ? 'Bypassed — passes upstream prompt through unchanged' : (outText || 'Loading guide catalog…'))}</div>
    </div>
    <div class="gno-actions" data-stop-drag="1">
      <button type="button" class="gno-btn primary" data-ga-act="connect" data-nid="${esc(n.id)}" title="Connect output chain to a generator or next guide">Connect ›</button>
      <button type="button" class="gno-btn" data-ga-act="gen-image" data-nid="${esc(n.id)}" title="Create image generator and wire this guide chain into it">Gen Image</button>
      <button type="button" class="gno-btn" data-ga-act="settings" data-nid="${esc(n.id)}">Settings</button>
    </div>
    <div class="cv-port-in" data-port-in="${esc(n.id)}" title="Chain input — prompt / upstream guides${isGnm ? ' or GNM media' : ''}"></div>
    <div class="cv-port-out" data-port-out="${esc(n.id)}" title="Guide prompt output — drag to generator or next guide">+</div>
  </div>`;
}

function dispatchGuideChanged() {
  window.dispatchEvent(new CustomEvent('flick:guide-changed'));
}

function updateCardDomInPlace(n) {
  const el = CV.domNodes && CV.domNodes.get(n.id);
  if (!el) return;
  const p = readGuideParams(n);
  const def = getGuideDef(p.subtype || n.ref_id);
  el.classList.toggle('gno-card-byp', p.bypassed);
  const card = el.querySelector('.gno-card');
  if (card) card.classList.toggle('gno-bypassed', p.bypassed);
  const bBtn = el.querySelector('[data-ga-act="bypass"]');
  if (bBtn) { bBtn.textContent = p.bypassed ? 'BYPASS' : 'ON'; bBtn.className = `gno-byp ${p.bypassed ? 'is-byp' : 'is-on'}`; }
  const sv = el.querySelector('[data-ga-str-val]');
  if (sv) sv.textContent = `${p.strength}%`;
  const out = el.querySelector('[data-ga-out]');
  if (out) out.textContent = p.bypassed ? 'Bypassed — passes upstream prompt through unchanged' : guideTextForJs(def, p);
  const sel = el.querySelector('select[data-ga-field="variant"]');
  if (sel && sel.value !== p.variant) sel.value = p.variant;
}

function persistGuideNode(n, p, debounceMs = 260) {
  n.body = writeGuideBody(p);
  const inDom = document.querySelectorAll(`.cv-guide-node[data-nid="${CSS.escape(n.id)}"]`);
  inDom.forEach(el => {
    const card = el.querySelector('.gno-card');
    if (card) card.classList.toggle('gno-bypassed', p.bypassed);
  });
  updateCardDomInPlace(n);
  if (saveTimers.has(n.id)) clearTimeout(saveTimers.get(n.id));
  const body = n.body;
  const nid = n.id;
  const cid = n.canvas_id;
  const run = () => {
    saveTimers.delete(nid);
    runBatch(cid, [{ op: 'update', id: nid, body }], 'guide-save').then(() => dispatchGuideChanged()).catch(() => {});
  };
  if (debounceMs <= 0) run(); else saveTimers.set(nid, setTimeout(run, debounceMs));
  dispatchGuideChanged();
}

export async function toggleGuideBypassForNodes(ids) {
  const list = (ids || []).map(id => CV.nodes.get(id)).filter(n => n && n.kind === 'guide_node');
  if (!list.length) return;
  const ops = [];
  for (const n of list) {
    const p = readGuideParams(n);
    p.bypassed = !p.bypassed;
    n.body = writeGuideBody(p);
    ops.push({ op: 'update', id: n.id, body: n.body });
  }
  await runBatchAndSync(list[0].canvas_id, ops, { silentSkip: true });
  dispatchGuideChanged();
}

function wouldCreatePromptCycle(srcId, dstId) {
  if (srcId === dstId) return true;
  const seen = new Set();
  const queue = [dstId];
  while (queue.length) {
    const cur = queue.shift();
    if (cur === srcId) return true;
    if (seen.has(cur)) continue;
    seen.add(cur);
    for (const e of (CV.edges || [])) {
      if (e.src_id === cur && e.role === 'prompt') queue.push(e.dst_id);
    }
  }
  return false;
}

export async function connectGuideToTarget(guideId, targetId) {
  const src = CV.nodes.get(guideId);
  const dst = CV.nodes.get(targetId);
  if (!src || !dst || src.id === dst.id) { toast('Pick a different target node to connect', true); return false; }
  if (src.canvas_id !== dst.canvas_id) { toast('Guide and target must be on the same canvas', true); return false; }
  if (wouldCreatePromptCycle(guideId, targetId)) { toast('Cannot connect: this would create a prompt cycle', true, 4200); return false; }

  const allPromptIn = (CV.edges || []).filter(e => e.dst_id === targetId && e.role === 'prompt');
  if (allPromptIn.some(e => e.src_id === guideId)) {
    toast('Already connected to this target');
    return true;
  }
  const chainGuides = allPromptIn.map(e => CV.nodes.get(e.src_id)).filter(n => n && n.kind === 'guide_node' && n.id !== guideId);
  const nonGuidePromptEdges = allPromptIn.filter(e => { const sn = CV.nodes.get(e.src_id); return !sn || sn.kind !== 'guide_node'; });

  const ops = [];
  // Move existing prompt inputs into the new guide so nothing already wired is lost.
  for (const e of nonGuidePromptEdges) {
    ops.push({ op: 'edge_del', id: e.id });
    if (!CV.edges.some(x => x.src_id === e.src_id && x.dst_id === guideId && x.role === 'prompt')) {
      ops.push({ op: 'edge_add', id: nodeUid('ed'), src_id: e.src_id, dst_id: guideId, role: 'prompt', label: '' });
    }
  }
  for (const e of allPromptIn.filter(x => { const sn = CV.nodes.get(x.src_id); return sn && sn.kind === 'guide_node'; })) {
    ops.push({ op: 'edge_del', id: e.id });
  }
  // Chain prior guides sequentially through the new guide: prev0 -> prev1 -> ... -> newGuide -> target
  for (let i = 0; i < chainGuides.length - 1; i++) {
    const a = chainGuides[i].id, b = chainGuides[i + 1].id;
    if (a !== b && !wouldCreatePromptCycle(a, b)) {
      ops.push({ op: 'edge_add', id: nodeUid('ed'), src_id: a, dst_id: b, role: 'prompt', label: '' });
    }
  }
  if (chainGuides.length > 0) {
    const lastId = chainGuides[chainGuides.length - 1].id;
    if (!wouldCreatePromptCycle(lastId, guideId)) {
      ops.push({ op: 'edge_add', id: nodeUid('ed'), src_id: lastId, dst_id: guideId, role: 'prompt', label: '' });
    }
  }
  ops.push({ op: 'edge_add', id: nodeUid('ed'), src_id: guideId, dst_id: targetId, role: 'prompt', label: '' });

  const res = await runBatchAndSync(src.canvas_id, ops, { silentSkip: true });
  if (res) {
    const count = chainGuides.length + 1;
    toast(count > 1 ? `Guide chained (${count} guides feeding target)` : 'Guide connected — active on Generate');
    dispatchGuideChanged();
  }
  return !!res;
}

export async function createGuideNodeOnCanvas(defOrSubtype, world, opts = {}) {
  const cat = await ensureGuideCatalog().catch(() => null);
  const def = typeof defOrSubtype === 'string' ? getGuideDef(defOrSubtype) : defOrSubtype;
  if (!def) { toast('Guide node definition not found', true); return null; }
  const canvasId = opts.canvasId || worldCanvasId(opts.sceneId) || defaultCanvasIdLocal();
  const id = nodeUid('gn');
  const p = defaultGuideParams(def);
  const x = Math.round((world && world.x !== undefined ? world.x : 200) - 150);
  const y = Math.round((world && world.y !== undefined ? world.y : 200) - 110);
  const ops = [{ op: 'add', id, kind: 'guide_node', ref_id: def.subtype, title: def.label, body: writeGuideBody(p), x, y, w: 304, h: 340 }];
  if (opts.chainFromId) {
    const fromNode = CV.nodes.get(opts.chainFromId);
    if (fromNode && fromNode.canvas_id === canvasId) ops.push({ op: 'edge_add', id: nodeUid('ed'), src_id: opts.chainFromId, dst_id: id, role: 'prompt', label: '' });
  }
  if (opts.connectTargetId) {
    const target = CV.nodes.get(opts.connectTargetId);
    if (target && target.canvas_id === canvasId) ops.push({ op: 'edge_add', id: nodeUid('ed'), src_id: id, dst_id: target.id, role: 'prompt', label: '' });
  }
  if (opts.wireId) {
    const w = CV.edges.find(e => e.id === opts.wireId) || (CV.edgeMap && CV.edgeMap.get(opts.wireId));
    if (w) {
      ops.push({ op: 'edge_del', id: w.id });
      ops.push({ op: 'edge_add', id: nodeUid('ed'), src_id: w.src_id, dst_id: id, role: 'prompt', label: '' });
      ops.push({ op: 'edge_add', id: nodeUid('ed'), src_id: id, dst_id: w.dst_id, role: 'prompt', label: '' });
    }
  }
  const res = await runBatchAndSync(canvasId, ops, { silentSkip: true });
  if (!res) return null;
  dispatchGuideChanged();
  if (!opts.silentToast) toast(opts.wireId ? `Inserted "${def.label}" into wire` : `Added ${def.label}`);
  if (opts.locate === true) {
    window.dispatchEvent(new CustomEvent('flick:locate-node', { detail: { nodeId: id, canvasId, sceneId: opts.sceneId || '' } }));
  }
  return id;
}

function worldCanvasId(sceneId) {
  if (sceneId && CV.bundles) {
    const b = CV.bundles.find(x => x.scene && x.scene.id === sceneId);
    if (b && b.canvas) return b.canvas.id;
  }
  return '';
}

function defaultCanvasIdLocal() {
  if (S.designBoardCtx && S.designBoardCtx.canvasId) return S.designBoardCtx.canvasId;
  if (CV.bundles && CV.bundles.length) {
    const b = CV.bundles.find(x => x.scene && x.scene.id === S.activeSceneId && x.canvas) || CV.bundles[0];
    if (b && b.canvas) return b.canvas.id;
  }
  return (S.canvasData && S.canvasData.canvas && S.canvasData.canvas.id) || '';
}

export async function createGeneratorForGuide(n, kind) {
  if (!n) return null;
  if (kind === 'frame') {
    const out = await import('./cv_imgactions.js').then(m => m.createImagePlaceholderAndOpenPanel({ forceNew: true, ignoreSelectedNote: true, canvasId: n.canvas_id, world: { x: n.x + (n.w || 300) + 90, y: n.y } })).catch(e => { toast(e.message || 'Could not create image generator', true); return null; });
    if (out && out.node_id) {
      await connectGuideToTarget(n.id, out.node_id);
      window.dispatchEvent(new CustomEvent('flick:guide-changed'));
      return out.node_id;
    }
    return null;
  }
  try {
    const model = kind === 'h3_omni' ? 'h3-pod-ref-video' : 'h3-pod-video';
    const ph = await api('/api/v1/generations/placeholder', 'POST', {
      project_id: S.projectId, canvas_id: n.canvas_id, scene_id: S.designBoardCtx ? '' : (n.scene_id || S.activeSceneId || ''),
      kind: 'video', model, title: kind === 'h3_omni' ? 'H3 Omni (GNM/Guides)' : 'H3 Video', x: n.x + (n.w || 300) + 90, y: n.y,
    });
    const nid = ph && ph.node_id;
    if (nid) {
      await runBatchAndSync(n.canvas_id, [{ op: 'edge_add', id: nodeUid('ed'), src_id: n.id, dst_id: nid, role: 'prompt', label: '' }], { silentSkip: true });
      window.dispatchEvent(new CustomEvent('flick:guide-changed'));
      const mod = await import('./cv_video_panel.js').catch(() => null);
      if (mod && mod.openVideoPanelForNode) mod.openVideoPanelForNode(nid).catch(() => {});
      toast('Video generator created and guide chain connected');
      return nid;
    }
  } catch (e) {
    toast((e && e.message) || 'Could not create video generator (check model availability in Settings)', true, 5200);
  }
  return null;
}

export function connectTargetsMenuItems(n) {
  const onCanvas = Array.from(CV.nodes.values()).filter(x => x.canvas_id === n.canvas_id && x.id !== n.id && x.kind !== 'section' && x.kind !== 'text_label');
  const guides = onCanvas.filter(x => x.kind === 'guide_node');
  const gens = onCanvas.filter(x => x.kind !== 'guide_node' && !x.kind.endsWith('_ref') && (x.kind === 'gen_frame' || x.kind === 'gen_video' || x.kind === 'gen_image'));
  const others = onCanvas.filter(x => !guides.includes(x) && !gens.includes(x));
  const itemFor = (x, sub) => ({
    label: trunc(x.title || (getGuideDef(x.ref_id) || {}).label || x.kind, 34),
    subtitle: sub || `${x.kind} · prompt chain wire`,
    action: () => connectGuideToTarget(n.id, x.id),
  });
  return [
    { label: '+ New Image Generator wired to this guide', icon: 'image', action: () => createGeneratorForGuide(n, 'frame') },
    { label: '+ New Video Generator (H3) wired to this guide', icon: 'video', action: () => createGeneratorForGuide(n, 'video') },
    { label: '+ New MiniMax H3 Omni wired to this guide', icon: 'video', subtitle: 'h3-pod-ref-video — receives guide prompt and GNM <Video N> refs', action: () => createGeneratorForGuide(n, 'h3_omni') },
    ...(gens.length ? [{ divider: true }, { label: 'Generators on this canvas', disabled: true }] : []),
    ...gens.map(x => itemFor(x, 'Feed guide prompt into generation Run')),
    ...(guides.length ? [{ label: 'Chain into another guide', disabled: true }] : []),
    ...guides.slice(0, 20).map(x => itemFor(x, 'Chain output into another guide')),
    ...(others.length ? [{ label: 'Other cards / notes (as prompt)', disabled: true }] : []),
    ...others.slice(0, 12).map(x => itemFor(x)),
  ];
}

function openConnectTargetMenu(anchorEl, n) {
  const r = anchorEl.getBoundingClientRect();
  showExtMenu(r.left, r.bottom + 4, connectTargetsMenuItems(n));
}

export function guideCategoryMenuItems(opts = {}) {
  const cat = catalogCache;
  const world = opts.world || { x: 200, y: 200 };
  const makePick = def => ({
    label: def.label,
    action: () => createGuideNodeOnCanvas(def, world, opts),
  });
  if (!cat) {
    ensureGuideCatalog().catch(() => {});
    return [{ label: 'Loading guide catalog…', action: () => openGuidePickerModal(opts) }];
  }
  const featuredSubtypes = ['char_sheet_generator', 'char_face_closeup', 'char_expression_sheet', 'gnm_face_guide', 'env_urban_rain_night', 'cin_rembrandt_light', 'ang_low_hero', 'shot_cu_face', 'act_angry_seething', 'pose_stand_neutral'];
  const featured = featuredSubtypes.map(s => getGuideDef(s)).filter(Boolean);
  const totalCount = cat.defs.length;
  return [
    { label: `Browse & search all ${totalCount} nodes…`, icon: 'search', subtitle: 'Search prompts and preview before adding', action: () => openGuidePickerModal(opts) },
    { label: 'GNM Face Guide → H3 (special)', icon: 'spark', subtitle: 'Wire a GNM head video here to drive facial expression transfer', action: () => {
      const d = getGuideDef('gnm_face_guide');
      if (d) createGuideNodeOnCanvas(d, world, opts);
    } },
    { label: 'Popular guide nodes', icon: 'spark', children: featured.map(makePick) },
    ...cat.groups.map(g => {
      const list = cat.defs.filter(d => d.group === g.key);
      return {
        label: `${g.label} (${list.length})`,
        icon: 'folder',
        children: [
          { label: `Search ${g.label}…`, icon: 'search', action: () => openGuidePickerModal(Object.assign({}, opts, { group: g.key })) },
          { divider: true },
          ...list.map(makePick),
        ],
      };
    }),
  ];
}

export function guideInsertMenuItems(edgeId) {
  const w = CV.edges.find(e => e.id === edgeId) || (CV.edgeMap && CV.edgeMap.get(edgeId));
  const sn = w && CV.nodes.get(w.src_id);
  const dn = w && CV.nodes.get(w.dst_id);
  const world = sn && dn ? { x: (sn.x + (sn.w || 300) + dn.x) / 2, y: (sn.y + dn.y) / 2 } : { x: 200, y: 200 };
  const base = { wireId: edgeId, world };
  return [
    { label: `Browse & search all ${guideTotalCount()} craft nodes…`, icon: 'search', action: () => openGuidePickerModal(Object.assign({}, base, { mode: 'insert-wire' })) },
    { divider: true },
    ...guideCategoryMenuItems(base),
  ];
}

function closeSettingsOverlay() {
  if (settingsOverlay) {
    settingsOverlay.el.removeEventListener('keydown', settingsOverlay.onKey);
    settingsOverlay.el.remove();
    settingsOverlay = null;
  }
}

export function openGuideSettingsModal(nodeId) {
  const n = CV.nodes.get(nodeId);
  if (!n || n.kind !== 'guide_node') return;
  closeSettingsOverlay();
  ensureGuideCatalog().then(() => {
    const fresh = CV.nodes.get(nodeId);
    if (fresh) renderGuideSettingsOverlay(fresh);
  }).catch(() => {
    renderGuideSettingsOverlay(n);
  });
}

function downstreamTargetIdsForGuide(nodeId) {
  const ids = [];
  const seen = new Set([nodeId]);
  const q = [nodeId];
  while (q.length) {
    const cur = q.shift();
    for (const e of (CV.edges || [])) {
      if (e.src_id !== cur || e.role !== 'prompt') continue;
      if (seen.has(e.dst_id)) continue;
      seen.add(e.dst_id);
      ids.push(e.dst_id);
      q.push(e.dst_id);
    }
  }
  return ids;
}

function renderGuideSettingsOverlay(n) {
  const nodeId = n.id;
  const p = readGuideParams(n);
  const def = getGuideDef(p.subtype || n.ref_id);
  const color = (def && def.color) || '#6366f1';
  const el = document.createElement('div');
  el.className = 'modal-backdrop gno-modal-backdrop';
  el.style.zIndex = '1255';
  const targetsOnCanvas = Array.from(CV.nodes.values()).filter(x => x.canvas_id === n.canvas_id && x.id !== n.id && x.kind !== 'section');
  const outTargets = (CV.edges || []).filter(e => e.src_id === n.id && e.role === 'prompt').map(e => e.dst_id);
  const downTargets = downstreamTargetIdsForGuide(n.id).map(id => CV.nodes.get(id)).filter(Boolean);
  const previewAnchor = downTargets.find(x => x.kind !== 'guide_node' && x.kind !== 'text_note') || null;

  el.innerHTML = `<div class="gno-modal" role="dialog" aria-modal="true">
    <div class="gno-m-hdr" style="border-top-color:${esc(color)}">
      <div>
        <div class="gno-m-kicker" style="color:${esc(color)}">${esc((def && def.group) || 'Guide')} · Guide Node</div>
        <h3>${esc(n.title || (def && def.label) || 'Guide Node')}</h3>
      </div>
      <button type="button" class="btn ghost sm" data-gm-close="1">✕</button>
    </div>
    <div class="gno-m-body">
      <div class="gno-m-grid">
        <label>Display name</label><input class="inp" data-gm-title value="${esc(n.title || '')}">
        ${!def || !def.special ? `<label>Variant</label><select class="inp" data-gm-variant><option value="">Default craft text</option>${(def && def.variants || []).map(v => `<option value="${esc(v)}" ${p.variant === v ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select>` : ''}
        ${def && def.special === 'gnm_face' ? `<label>GNM expression bias</label><select class="inp" data-gm-expr>${exprOptionsHtml(p.expr || 'from_video')}</select>` : ''}
        <label>Strength (<b data-gm-str-lbl>${p.strength}%</b>)</label><input type="range" min="20" max="180" step="5" value="${p.strength}" data-gm-strength>
        ${def && def.special ? `<label class="gno-check-m"><input type="checkbox" data-gm-use-media ${p.use_media ? 'checked' : ''}> Send wired GNM video/image as real reference into H3 / image model</label>` : ''}
        <label>Extra custom prompt detail</label><textarea class="inp" rows="2" data-gm-custom placeholder="Appended after guide prompt…">${esc(p.custom)}</textarea>
        <label class="gno-check-m"><input type="checkbox" data-gm-bypass ${p.bypassed ? 'checked' : ''}> Bypass node (pass upstream prompt through)</label>
      </div>
      <div class="gno-m-preview-box">
        <div class="gno-m-io-head"><span>This node's prompt contribution</span><span data-gm-node-len></span></div>
        <div class="gno-m-pre" data-gm-node-out></div>
        ${(def && def.neg) ? `<div class="gno-m-io-head" style="margin-top:8px"><span>Negative prompt addition</span></div><div class="gno-m-pre neg" data-gm-node-neg></div>` : ''}
        <div class="gno-m-io-head" style="margin-top:10px"><span>Full chain prompt on target ${previewAnchor ? `(${esc(previewAnchor.title || previewAnchor.id)})` : '(not wired to a generator yet)'}</span><button type="button" class="btn sm ghost" data-gm-refresh-chain>Refresh</button></div>
        <div class="gno-m-pre" data-gm-chain-out>Wire into a generator to preview the combined chain…</div>
      </div>
      <div class="gno-m-connect">
        <div class="gno-m-sec-t">Chain output wiring (role: prompt)</div>
        <div class="gno-m-connect-row">
          <select class="inp" data-gm-target-sel>
            ${targetsOnCanvas.map(t => `<option value="${esc(t.id)}">${esc(trunc(t.title || (getGuideDef(t.ref_id) || {}).label || t.kind, 38))} — ${esc(t.kind)}</option>`).join('')}
          </select>
          <button type="button" class="btn primary sm" data-gm-connect>Connect output to selected</button>
        </div>
        <div class="gno-m-out-list">
          ${outTargets.length ? outTargets.map(tid => {
            const t = CV.nodes.get(tid);
            return `<span class="gno-chip">${esc(t ? (t.title || t.id) : tid)}<button type="button" data-gm-disconnect="${esc(tid)}" title="Disconnect prompt wire">×</button></span>`;
          }).join('') : '<span class="gno-muted">Not connected to any node yet — use Connect or drag the + port onto a generator.</span>'}
        </div>
      </div>
      <div class="gno-m-actions-row">
        <button type="button" class="btn ghost sm" data-gm-replace>Change guide type…</button>
        <span style="flex:1"></span>
        <button type="button" class="btn primary" data-gm-close="1">Done</button>
      </div>
    </div>
  </div>`;
  document.body.appendChild(el);

  const close = () => {
    window.removeEventListener('keydown', onKey, true);
    el.remove();
    if (settingsOverlay && settingsOverlay.el === el) settingsOverlay = null;
  };
  const onKey = e => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
  };
  window.addEventListener('keydown', onKey, true);
  el.addEventListener('mousedown', e => { if (e.target === el) close(); });
  settingsOverlay = { el, onKey };

  const cur = () => CV.nodes.get(nodeId) || n;
  const saveP = (patch, deb) => {
    const c = cur();
    const np = Object.assign(readGuideParams(c), patch);
    persistGuideNode(c, np, deb === undefined ? 200 : deb);
    renderLocalPreview();
  };
  const renderLocalPreview = () => {
    const c = cur();
    const cp = readGuideParams(c);
    const d = getGuideDef(cp.subtype || c.ref_id);
    const t = cp.bypassed ? '' : guideTextForJs(d, cp);
    const nOut = el.querySelector('[data-gm-node-out]');
    if (nOut) nOut.textContent = cp.bypassed ? 'Bypassed — passes upstream prompt unchanged.' : (t || '—');
    const lenEl = el.querySelector('[data-gm-node-len]');
    if (lenEl) lenEl.textContent = `${t.length} chars`;
    const negEl = el.querySelector('[data-gm-node-neg]');
    if (negEl) negEl.textContent = cp.bypassed ? '' : guideNegForJs(d);
    const sl = el.querySelector('[data-gm-str-lbl]');
    if (sl) sl.textContent = `${cp.strength}%`;
  };
  const refreshChainPreview = async () => {
    const outEl = el.querySelector('[data-gm-chain-out]');
    if (!outEl) return;
    if (!previewAnchor) {
      outEl.textContent = 'Wire into a generator (or next guide connected to a generator) to see the full chain prompt.';
      return;
    }
    try {
      const r = await api('/api/v1/guide-nodes/preview', 'POST', {
        anchor_id: previewAnchor.id, model: (previewAnchor.g || {}).model || '', kind: previewAnchor.kind === 'gen_video' ? 'video' : 'frame',
        base_prompt: '', base_neg: '', max_img_refs: 9, supports_neg: true,
      });
      outEl.textContent = (r.chain_prompt || '—') + (r.refs && r.refs.length ? `\n\n+ ${r.refs.length} GNM media reference(s) attached` : '');
    } catch (e) {
      outEl.textContent = `Preview failed: ${e.message || e}`;
    }
  };
  renderLocalPreview();
  refreshChainPreview();

  el.addEventListener('click', async e => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.hasAttribute('data-gm-close')) { close(); return; }
    if (b.hasAttribute('data-gm-refresh-chain')) { refreshChainPreview(); return; }
    if (b.hasAttribute('data-gm-connect')) {
      const sel = el.querySelector('[data-gm-target-sel]');
      const tid = sel && sel.value;
      if (tid) { await connectGuideToTarget(nodeId, tid); close(); openGuideSettingsModal(nodeId); }
      return;
    }
    if (b.dataset.gmDisconnect) {
      const tid = b.dataset.gmDisconnect;
      const eRow = (CV.edges || []).find(x => x.src_id === nodeId && x.dst_id === tid && x.role === 'prompt');
      if (eRow) {
        await runBatchAndSync(n.canvas_id, [{ op: 'edge_del', id: eRow.id }], { silentSkip: true });
        dispatchGuideChanged();
      }
      close(); openGuideSettingsModal(nodeId);
      return;
    }
    if (b.hasAttribute('data-gm-replace')) {
      close();
      openGuidePickerModal({ mode: 'replace', nodeId });
    }
  });

  el.addEventListener('input', e => {
    const t = e.target;
    if (t.hasAttribute('data-gm-strength')) saveP({ strength: Number(t.value) || 100 }, 300);
    else if (t.hasAttribute('data-gm-custom')) saveP({ custom: t.value }, 350);
    else if (t.hasAttribute('data-gm-title')) {
      const c = cur();
      c.title = t.value;
      runBatch(c.canvas_id, [{ op: 'update', id: nodeId, title: t.value }], 'guide-title').catch(() => {});
      const cardTitle = CV.domNodes.get(nodeId)?.querySelector('.gno-title');
      if (cardTitle) cardTitle.textContent = t.value || (getGuideDef(c.ref_id) || {}).label || '';
    }
  });
  el.addEventListener('change', e => {
    const t = e.target;
    if (t.hasAttribute('data-gm-variant')) saveP({ variant: t.value }, 0);
    else if (t.hasAttribute('data-gm-expr')) saveP({ expr: t.value }, 0);
    else if (t.hasAttribute('data-gm-use-media')) saveP({ use_media: !!t.checked }, 0);
    else if (t.hasAttribute('data-gm-bypass')) saveP({ bypassed: !!t.checked }, 0);
  });
}

function closePickerOverlay() {
  if (pickerOverlay) {
    window.removeEventListener('keydown', pickerOverlay.onKey, true);
    pickerOverlay.el.remove();
    pickerOverlay = null;
  }
}

export function openGuidePickerModal(opts = {}) {
  closePickerOverlay();
  ensureGuideCatalog().then(() => renderGuidePicker(opts)).catch(e => toast(e.message || 'Could not load guide catalog', true, 4500));
}

function renderGuidePicker(opts) {
  closePickerOverlay();
  const cat = catalogCache;
  if (!cat) return;
  const el = document.createElement('div');
  el.className = 'modal-backdrop gno-modal-backdrop';
  el.style.zIndex = '1265';
  let query = '';
  let groupFilter = opts.group || '';
  let selIdx = 0;
  let filtered = [];

  const pickerTotal = cat.defs.length;
  el.innerHTML = `<div class="gno-picker" role="dialog" aria-modal="true">
    <div class="gno-pk-hdr">
      <div>
        <div class="gno-m-kicker">Craft & Guide Nodes · ${pickerTotal}</div>
        <h3>${opts.mode === 'replace' ? 'Replace Guide Node Type' : (opts.wireId ? 'Insert Guide Node into Wire' : 'Add Guide / Craft Node')}</h3>
      </div>
      <button type="button" class="btn ghost sm" data-gp-close="1">✕</button>
    </div>
    <div class="gno-pk-searchbar">
      <input class="inp" data-gp-search placeholder="Search sheet, closeup, rain, GNM, Rembrandt, low angle, angry…" autocomplete="off">
    </div>
    <div class="gno-pk-chips" data-gp-chips></div>
    <div class="gno-pk-list" data-gp-list></div>
    <div class="gno-pk-foot"><span data-gp-count></span><span>Click to ${opts.mode === 'replace' ? 'replace type' : 'add'} · Enter picks highlighted · Esc closes</span></div>
  </div>`;
  document.body.appendChild(el);

  const close = () => {
    window.removeEventListener('keydown', onKey, true);
    el.remove();
    if (pickerOverlay && pickerOverlay.el === el) pickerOverlay = null;
  };
  const onKey = e => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    else if (e.key === 'Enter' && (e.target.closest('[data-gp-search]') || !e.target.closest('button'))) {
      e.preventDefault(); e.stopPropagation();
      pickAt(selIdx);
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (document.activeElement && document.activeElement.closest('[data-gp-search]')) {
        e.preventDefault(); e.stopPropagation();
        selIdx = Math.max(0, Math.min(filtered.length - 1, selIdx + (e.key === 'ArrowDown' ? 1 : -1)));
        renderList();
      }
    }
  };
  window.addEventListener('keydown', onKey, true);
  el.addEventListener('mousedown', e => { if (e.target === el) close(); });
  pickerOverlay = { el, onKey };

  const pickAt = idx => {
    const d = filtered[idx];
    if (!d) return;
    close();
    applyPick(d);
  };
  const applyPick = d => {
    if (opts.mode === 'replace' && opts.nodeId) {
      const n = CV.nodes.get(opts.nodeId);
      if (n) {
        const oldP = readGuideParams(n);
        const np = defaultGuideParams(d);
        np.custom = oldP.custom;
        np.bypassed = oldP.bypassed;
        const body = writeGuideBody(np);
        n.body = body;
        n.ref_id = d.subtype;
        n.title = d.label;
        runBatchAndSync(n.canvas_id, [{ op: 'update', id: n.id, ref_id: d.subtype, title: d.label, body }], { silentSkip: true }).then(() => {
          dispatchGuideChanged();
          toast(`Changed guide type to "${d.label}" (wires kept)`);
        });
      }
      return;
    }
    createGuideNodeOnCanvas(d, opts.world || { x: 200, y: 200 }, { canvasId: opts.canvasId, connectTargetId: opts.connectTargetId, wireId: opts.wireId, sceneId: opts.sceneId });
  };

  const renderChips = () => {
    const host = el.querySelector('[data-gp-chips]');
    const gcMap = new Map();
    for (const d of cat.defs) gcMap.set(d.group, (gcMap.get(d.group) || 0) + 1);
    const groups = [{ key: '', label: `All (${cat.defs.length})` }, ...cat.groups.map(g => ({ key: g.key, label: `${g.label} (${gcMap.get(g.key) || 0})` }))];
    if (host.dataset.built !== '1') {
      host.innerHTML = groups.map(g => `<button type="button" class="gno-chip-btn" data-gp-group="${esc(g.key)}">${esc(g.label)}</button>`).join('');
      host.dataset.built = '1';
    }
    host.querySelectorAll('[data-gp-group]').forEach(b => b.classList.toggle('active', (b.dataset.gpGroup || '') === groupFilter));
  };
  const renderList = () => {
    const q = query.trim().toLowerCase();
    filtered = cat.defs.filter(d => {
      if (groupFilter && d.group !== groupFilter) return false;
      if (!q) return true;
      return (d.label + ' ' + d.group + ' ' + d.text + ' ' + d.subtype).toLowerCase().includes(q);
    });
    selIdx = Math.min(selIdx, Math.max(0, filtered.length - 1));
    const listEl = el.querySelector('[data-gp-list]');
    listEl.innerHTML = filtered.slice(0, 200).map((d, i) => `
      <button type="button" class="gno-pk-row ${i === selIdx ? 'sel' : ''}" data-gp-idx="${i}">
        <span class="gno-pk-dot" style="background:${esc(d.color || '#6366f1')}"></span>
        <span class="gno-pk-main"><b>${esc(d.label)}</b><span>${esc(trunc(d.text, 135))}</span></span>
        <span class="gno-pk-grp">${esc(d.group)}</span>
      </button>`).join('') || `<div class="gno-pk-empty">No guide nodes match "${esc(query)}"</div>`;
    el.querySelector('[data-gp-count]').textContent = `${filtered.length} nodes`;
    const selRow = listEl.querySelector('.gno-pk-row.sel');
    if (selRow && selRow.scrollIntoView) selRow.scrollIntoView({ block: 'nearest' });
  };
  renderChips();
  renderList();
  const inp = el.querySelector('[data-gp-search]');
  setTimeout(() => inp.focus(), 20);
  inp.addEventListener('input', () => { query = inp.value; selIdx = 0; renderList(); });
  el.addEventListener('click', e => {
    const gc = e.target.closest('[data-gp-group]');
    if (gc) { groupFilter = gc.dataset.gpGroup || ''; selIdx = 0; renderChips(); renderList(); return; }
    if (e.target.closest('[data-gp-close]')) { close(); return; }
    const row = e.target.closest('[data-gp-idx]');
    if (row) pickAt(Number(row.dataset.gpIdx));
  });
}

export function initGuideHooks(opts = {}) {
  hooks = Object.assign(hooks, opts);
  ensureGuideCatalog().catch(() => {});
  if (hooksBound) return;
  hooksBound = true;

  document.addEventListener('click', e => {
    const t = e.target && e.target.closest ? e.target.closest('[data-ga-act]') : null;
    if (!t) return;
    const nid = t.dataset.nid;
    const n = nid && CV.nodes.get(nid);
    const act = t.dataset.gaAct;
    if (act === 'settings') {
      e.preventDefault(); e.stopPropagation();
      if (n) openGuideSettingsModal(n.id);
    } else if (act === 'bypass') {
      e.preventDefault(); e.stopPropagation();
      if (n) toggleGuideBypassForNodes([n.id]);
    } else if (act === 'connect') {
      e.preventDefault(); e.stopPropagation();
      if (n) openConnectTargetMenu(t, n);
    } else if (act === 'gen-image') {
      e.preventDefault(); e.stopPropagation();
      if (n) createGeneratorForGuide(n, 'frame');
    }
  });

  document.addEventListener('change', e => {
    const t = e.target;
    if (!t || !t.dataset || !t.dataset.gaField) return;
    const n = CV.nodes.get(t.dataset.nid);
    if (!n || n.kind !== 'guide_node') return;
    const field = t.dataset.gaField;
    const p = readGuideParams(n);
    if (field === 'variant') p.variant = t.value;
    else if (field === 'expr') p.expr = t.value;
    else if (field === 'custom') p.custom = t.value;
    else if (field === 'strength') p.strength = Number(t.value) || 100;
    else if (field === 'use_media') p.use_media = !!t.checked;
    persistGuideNode(n, p, field === 'custom' ? 320 : 0);
  });

  document.addEventListener('input', e => {
    const t = e.target;
    if (!t || !t.dataset || t.dataset.gaField !== 'strength' && t.dataset.gaField !== 'custom') return;
    const n = CV.nodes.get(t.dataset.nid);
    if (!n || n.kind !== 'guide_node') return;
    const p = readGuideParams(n);
    if (t.dataset.gaField === 'strength') p.strength = Number(t.value) || 100;
    else p.custom = t.value;
    persistGuideNode(n, p, 280);
  });

  window.addEventListener('flick:guide-changed', () => {
    if (!document.querySelector('.cv-guide-node')) return;
    for (const el of document.querySelectorAll('.cv-guide-node[data-nid]')) {
      const n = CV.nodes.get(el.getAttribute('data-nid'));
      if (n) updateCardDomInPlace(n);
    }
  });
}

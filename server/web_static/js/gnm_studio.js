import { api, esc, icon, toast, mediaUrl } from './api.js';
import { S } from './state.js';
import { openOverlay } from './pod_common.js';
import { CV, modelsForKind } from './cv_util.js';
import { createGnmLiveLabs } from './gnm_live_labs.js';

const PRESETS = [
  { key: 'neutral', label: 'Neutral', code: 'neutral', group: 'Core emotions', phrase: 'neutral relaxed face, calm neutral expression' },
  { key: 'happy', label: 'Happy', code: 'happy', group: 'Core emotions', phrase: 'warm genuine smile, lifted cheeks, crinkled happy eyes' },
  { key: 'smile_wide', label: 'Joyful Grin', code: 'smile_wide', group: 'Core emotions', phrase: 'broad joyful grin, bright open smile' },
  { key: 'warm_smile', label: 'Warm Smile', code: 'custom', blend: { happy: 0.65, squint: 0.35 }, group: 'Core emotions', phrase: 'soft warm smile with gently squinting amused eyes' },
  { key: 'surprise', label: 'Surprise', code: 'surprise', group: 'Core emotions', phrase: 'surprised expression, wide eyes and raised brows, open mouth' },
  { key: 'sad', label: 'Sad / Downcast', code: 'corners_down', group: 'Core emotions', phrase: 'sad sorrowful expression, downturned mouth corners' },
  { key: 'angry', label: 'Angry', code: 'custom', blend: { snarl: 0.7, compress_face: 0.3 }, group: 'Core emotions', phrase: 'angry snarl, furrowed brow, intense anger' },
  { key: 'fear', label: 'Fear / Tense', code: 'custom', blend: { surprise: 0.55, stretch_face: 0.45 }, group: 'Core emotions', phrase: 'fearful alarmed expression, tense stretched face, wide eyes' },
  { key: 'disgust', label: 'Disgust', code: 'disgust', group: 'Core emotions', phrase: 'disgusted face, nose wrinkle and curled upper lip' },
  { key: 'squint', label: 'Squint', code: 'squint', group: 'Action & subtle', phrase: 'narrowed squinting eyes, suspicious focus' },
  { key: 'wink_left', label: 'Wink Left', code: 'wink_left', group: 'Action & subtle', phrase: 'playful left-eye wink' },
  { key: 'wink_right', label: 'Wink Right', code: 'wink_right', group: 'Action & subtle', phrase: 'playful right-eye wink' },
  { key: 'pucker', label: 'Pucker', code: 'pucker', group: 'Action & subtle', phrase: 'puckered lips' },
  { key: 'funneler', label: 'Funnel Lips', code: 'funneler', group: 'Action & subtle', phrase: 'funnel-shaped pursed lips, speaking oo vowel' },
  { key: 'lips_roll_in', label: 'Lips Pressed In', code: 'lips_roll_in', group: 'Action & subtle', phrase: 'lips pressed and rolled inward, restrained tension' },
  { key: 'mouth_left', label: 'Mouth Pull Left', code: 'mouth_left', group: 'Action & subtle', phrase: 'mouth pulled asymmetrically to one side' },
  { key: 'mouth_right', label: 'Mouth Pull Right', code: 'mouth_right', group: 'Action & subtle', phrase: 'mouth pulled asymmetrically to the opposite side' },
  { key: 'platysma', label: 'Jaw & Neck Strain', code: 'platysma', group: 'Action & subtle', phrase: 'intense jaw and neck muscle strain, shouting tension' },
  { key: 'blow', label: 'Puffed Cheeks', code: 'blow', group: 'Action & subtle', phrase: 'puffed inflated cheeks' },
  { key: 'tongue_center', label: 'Tongue Out', code: 'tongue_center', group: 'Action & subtle', phrase: 'tongue pushed forward out of mouth' },
  { key: 'suck', label: 'Cheek Hollow', code: 'suck', group: 'Action & subtle', phrase: 'hollow sunken cheeks, lips sucked in' },
  { key: 'compress_face', label: 'Face Compress', code: 'compress_face', group: 'Action & subtle', phrase: 'compressed scrunched facial features' },
  { key: 'stretch_face', label: 'Face Stretch', code: 'stretch_face', group: 'Action & subtle', phrase: 'elongated stretched facial features' },
  { key: 'suppressed_anger', label: 'Suppressed Anger', code: 'custom', blend: { snarl: 0.45, lips_roll_in: 0.55 }, group: 'Blended acting', phrase: 'restrained anger, tightly pressed lips, controlled jaw tension' },
  { key: 'fierce_squint', label: 'Fierce Squint', code: 'custom', blend: { snarl: 0.4, squint: 0.6 }, group: 'Blended acting', phrase: 'fierce narrowing squint, intimidating glare' },
];

const DEFAULT_SELECTED = ['neutral', 'happy', 'warm_smile', 'smile_wide', 'surprise', 'sad', 'angry', 'fear', 'disgust'];
const SKIN_OPTS = [['porcelain', 'Porcelain'], ['light', 'Light'], ['medium', 'Medium warm'], ['tan', 'Tan'], ['deep', 'Deep']];
const IRIS_OPTS = [['brown', 'Brown'], ['hazel', 'Hazel'], ['blue', 'Blue'], ['green', 'Green'], ['dark', 'Dark brown']];
const ANGLE_OPTS = [['front', 'Front'], ['three_quarter_left', '3/4 Left'], ['three_quarter_right', '3/4 Right'], ['profile_left', 'Profile Left'], ['profile_right', 'Profile Right'], ['tilt_down', 'Head tilt down'], ['tilt_up', 'Head tilt up']];

function charHashSeed(id) {
  let h = 0;
  for (let i = 0; i < String(id || '').length; i++) h = (h * 31 + String(id).charCodeAt(i)) >>> 0;
  return (h % 900) + 1;
}

function defaultIdentityFor(charId) {
  return { gender: 'female', ethnicity: 'white', identity_seed: charHashSeed(charId), skin_tone: 'light', iris_tone: 'brown', angle: 'front' };
}

export function openGnmStudio(opts = {}) {
  const ov = openOverlay({
    title: 'GNM Parametric Studio — Head & Body',
    subtitle: 'Google Generative aNthropometric Model · live real-time 3D Head (GNM Head) & full-body (GNM Body v4) WebGL labs + AI expression sheets · Apache-2.0',
    width: 'min(1460px, 98vw)',
    maxWidth: '98vw',
    zIndex: 1160,
    onClose: (reason) => { cleanup(); if (typeof opts.onClose === 'function') opts.onClose(reason); },
  });

  const body = ov.body || ov.root.querySelector('[data-role="body"]');
  let charId = opts.characterId || '';
  const chars = () => ((S.bundle && S.bundle.characters) || []).map(c => c.row || c);
  if (!charId || !chars().some(c => c.id === charId)) charId = (chars()[0] && chars()[0].id) || '';

  let identity = defaultIdentityFor(charId);
  const selectedKeys = new Set(DEFAULT_SELECTED.slice());
  const customPresets = [];
  const renderedTiles = new Map(); // image_url -> tile info
  const checkedUrls = new Set();
  let jobId = '';
  let pollTimer = null;
  let running = false;
  let statusData = null;

  function cleanup() {
    if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
    running = false;
    if (liveLabs) { try { liveLabs.dispose(); } catch {} }
  }

  async function loadStatus() {
    try {
      statusData = await api('/api/v1/gnm/status');
      applySavedIdentity();
      renderModelPill();
    } catch (e) { renderModelPill(e.message); }
  }

  function applySavedIdentity() {
    if (!charId) return;
    let found = null;
    const list = (statusData && statusData.saved_identities) || [];
    for (const r of list) {
      if (r.k === 'gnm_identity_' + charId) {
        try { found = JSON.parse(r.v); } catch { found = null; }
      }
    }
    identity = Object.assign(defaultIdentityFor(charId), found || {});
  }

  async function saveIdentity() {
    if (!charId) return;
    try {
      await api(`/api/v1/gnm/identities/${encodeURIComponent(charId)}`, 'PUT', {
        gender: identity.gender, ethnicity: identity.ethnicity, identity_seed: Number(identity.identity_seed) || 1,
        skin_tone: identity.skin_tone, iris_tone: identity.iris_tone, angle: identity.angle,
      });
    } catch {}
  }

  function allPresets() {
    return PRESETS.concat(customPresets);
  }

  function modelPillHtml(errMsg) {
    if (!statusData) return `<span class="gnm-pill gnm-pill-muted">Checking model…${errMsg ? ' · ' + esc(errMsg) : ''}</span>`;
    if (statusData.model_cached) return `<span class="gnm-pill gnm-pill-ok">GNM Head weights cached · ready offline</span>`;
    return `<span class="gnm-pill gnm-pill-warn">Weights download on first render (53 MB, one-time, public Apache-2.0)</span>`;
  }

  function renderModelPill(errMsg) {
    const el = body.querySelector('#gnm-model-pill');
    if (el) el.innerHTML = modelPillHtml(errMsg);
  }

  function chipHtml(p) {
    const on = selectedKeys.has(p.key);
    return `<button type="button" class="gnm-chip ${on ? 'on' : ''}" data-gnm-chip="${esc(p.key)}" title="${esc(p.phrase)}">${on ? '✓ ' : ''}${esc(p.label)}</button>`;
  }

  function renderChips() {
    const el = body.querySelector('#gnm-chips');
    if (!el) return;
    const groups = ['Core emotions', 'Action & subtle', 'Blended acting', 'Custom blends'];
    const ap = allPresets();
    el.innerHTML = groups.map(g => {
      const rows = ap.filter(p => p.group === g);
      if (!rows.length) return '';
      return `<div style="margin-bottom:9px">
        <div style="font-size:11px;font-weight:700;color:#6b6862;margin-bottom:5px;text-transform:uppercase;letter-spacing:.03em">${esc(g)}</div>
        <div style="display:flex;flex-wrap:wrap;gap:5px">${rows.map(chipHtml).join('')}</div>
      </div>`;
    }).join('');
    el.querySelectorAll('[data-gnm-chip]').forEach(b => {
      b.onclick = () => {
        const k = b.dataset.gnmChip;
        if (selectedKeys.has(k)) selectedKeys.delete(k);
        else if (selectedKeys.size >= 24) { toast('Up to 24 expressions per batch — deselect some first', true); return; }
        else selectedKeys.add(k);
        renderChips();
        updateRenderCount();
      };
    });
  }

  function updateRenderCount() {
    const btn = body.querySelector('#gnm-render-btn');
    if (btn && !running) btn.textContent = `Render ${selectedKeys.size} expression${selectedKeys.size === 1 ? '' : 's'}`;
  }

  function renderTiles() {
    const el = body.querySelector('#gnm-tiles');
    if (!el) return;
    const arr = Array.from(renderedTiles.values());
    if (!arr.length) {
      el.innerHTML = `<div style="padding:26px;text-align:center;color:#85827b;font-size:12.5px">Rendered expression tiles appear here live. Each tile is a clean 3D reference image (no baked text); the composite labeled sheet is saved alongside them.</div>`;
      return;
    }
    el.innerHTML = `<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(170px,1fr));gap:10px">${arr.map(t => `
      <div style="background:#fff;border:1px solid ${checkedUrls.has(t.image_url) ? '#8b74e8' : '#e4e2dd'};border-radius:10px;overflow:hidden">
        <div style="position:relative;background:#efece7;aspect-ratio:1/1">
          <img src="${esc(mediaUrl(t.image_url))}" alt="${esc(t.label)}" style="width:100%;height:100%;object-fit:contain;display:block">
          <label style="position:absolute;top:6px;left:6px;background:rgba(255,255,255,.92);border-radius:6px;padding:2px 6px;font-size:11px;cursor:pointer;display:flex;align-items:center;gap:4px">
            <input type="checkbox" data-gnm-check="${esc(t.image_url)}" ${checkedUrls.has(t.image_url) ? 'checked' : ''}> Use
          </label>
        </div>
        <div style="padding:7px 9px">
          <div style="font-size:12px;font-weight:600;color:#262523;white-space:nowrap;overflow:hidden;text-overflow:ellipsis" title="${esc(t.label)}">${esc(t.label)}</div>
          <div style="display:flex;gap:4px;margin-top:5px;flex-wrap:wrap">
            <button type="button" class="btn sm" data-gnm-one-ref="${esc(t.image_url)}" style="font-size:10.5px;padding:2px 7px">Save to refs</button>
            ${t.obj_url ? `<a class="btn sm" href="${esc(mediaUrl(t.obj_url))}" download style="font-size:10.5px;padding:2px 7px;text-decoration:none">.obj</a>` : ''}
          </div>
        </div>
      </div>`).join('')}</div>`;
    el.querySelectorAll('[data-gnm-check]').forEach(cb => {
      cb.onchange = () => {
        const u = cb.dataset.gnmCheck;
        if (cb.checked) checkedUrls.add(u); else checkedUrls.delete(u);
        renderTiles();
      };
    });
    el.querySelectorAll('[data-gnm-one-ref]').forEach(b => {
      b.onclick = async () => {
        const u = b.dataset.gnmOneRef;
        const t = Array.from(renderedTiles.values()).find(x => x.image_url === u);
        await saveTilesToRefs(t ? [t] : [], false);
      };
    });
  }

  function selectedRenderedTiles() {
    return Array.from(renderedTiles.values()).filter(t => checkedUrls.has(t.image_url));
  }

  function setStatusBar(text, progress, isError = false) {
    const bar = body.querySelector('#gnm-status-text');
    const fill = body.querySelector('#gnm-progress-fill');
    const wrap = body.querySelector('#gnm-progress-wrap');
    if (bar) { bar.textContent = text || ''; bar.style.color = isError ? '#b42318' : '#4b4944'; }
    if (wrap) wrap.style.display = text ? 'block' : 'none';
    if (fill) fill.style.width = `${Math.max(0, Math.min(100, Number(progress) || 0))}%`;
  }

  function setRunningUi(on) {
    running = on;
    const rb = body.querySelector('#gnm-render-btn');
    const cb = body.querySelector('#gnm-cancel-btn');
    if (rb) { rb.disabled = on; rb.classList.toggle('disabled', on); }
    if (cb) cb.style.display = on ? '' : 'none';
    updateRenderCount();
  }

  async function pollJob(jid) {
    try {
      const st = await api(`/api/v1/gnm/jobs/${encodeURIComponent(jid)}`);
      for (const t of (st.completed_tiles || [])) {
        if (!renderedTiles.has(t.image_url)) {
          renderedTiles.set(t.image_url, t);
          checkedUrls.add(t.image_url);
        }
      }
      renderTiles();
      setStatusBar(st.stage_text || st.state, st.progress);
      if (st.sheet_url) {
        const link = body.querySelector('#gnm-sheet-link');
        const dl = body.querySelector('#gnm-sheet-dl');
        if (link) { link.style.display = ''; link.href = mediaUrl(st.sheet_url); link.dataset.sheetPath = st.sheet_url; }
        if (dl) { dl.style.display = ''; dl.href = mediaUrl(st.sheet_url); dl.download = `gnm_expression_sheet_${jid}.png`; }
      }
      if (st.state === 'done' || st.state === 'error' || st.state === 'cancelled') {
        cleanup();
        setRunningUi(false);
        if (st.state === 'done') toast(`GNM rendered ${(st.completed_tiles || []).length} expressions`);
        else if (st.state === 'error') toast(`GNM render failed: ${st.error || 'see job log'}`, true, 6000);
      }
    } catch (e) {
      setStatusBar(e.message || 'Status poll failed', 0, true);
    }
  }

  async function startRender() {
    if (running) return;
    if (!charId) { toast('Select a character first', true); return; }
    const ap = allPresets();
    const items = [];
    for (const p of ap) {
      if (!selectedKeys.has(p.key)) continue;
      items.push({
        key: p.key, code: p.code, label: p.label, intensity: Number(identity.intensity || 1.15),
        blend_json: p.blend ? JSON.stringify(p.blend) : '{}', prompt_phrase: p.phrase || p.label,
      });
    }
    if (!items.length) { toast('Select at least one expression chip', true); return; }
    await saveIdentity();
    try {
      setRunningUi(true);
      setStatusBar(statusData && statusData.model_cached ? 'Starting 3D render…' : 'Downloading GNM weights (first run) then rendering…', 3);
      const res = await api('/api/v1/gnm/render', 'POST', {
        project_id: S.projectId, character_id: charId, character_name: currentCharName(),
        items, gender: identity.gender, ethnicity: identity.ethnicity, identity_seed: Number(identity.identity_seed) || 1,
        skin_tone: identity.skin_tone, iris_tone: identity.iris_tone, angle: identity.angle,
        resolution: Number(identity.resolution || 512), sheet_cols: 3, export_obj: !!identity.export_obj,
      });
      jobId = res.job_id;
      if (pollTimer) clearInterval(pollTimer);
      pollTimer = setInterval(() => pollJob(jobId), 900);
      pollJob(jobId);
    } catch (e) {
      setRunningUi(false);
      setStatusBar(e.message || 'Could not start render', 0, true);
      toast(e.message || 'Could not start GNM render', true, 5000);
    }
  }

  function currentCharName() {
    const c = chars().find(x => x.id === charId);
    return (c && c.name) || 'Character';
  }

  async function saveTilesToRefs(tilesIn, includeSheet = true) {
    const tiles = tilesIn.length ? tilesIn : selectedRenderedTiles();
    if (!tiles.length) { toast('No rendered tiles selected', true); return; }
    if (!charId) { toast('No character selected', true); return; }
    let saved = 0;
    for (const t of tiles) {
      try {
        await api(`/api/v1/characters/${encodeURIComponent(charId)}/refs`, 'POST', {
          kind: 'expression', asset_path: t.image_url, label: `GNM · ${t.label}`,
        });
        saved++;
      } catch (e) { toast(`${t.label}: ${e.message || 'ref save failed'}`, true); }
    }
    const sheetLink = body.querySelector('#gnm-sheet-link');
    const sheetPath = sheetLink && sheetLink.dataset ? sheetLink.dataset.sheetPath : '';
    if (includeSheet && sheetPath) {
      try { await api(`/api/v1/characters/${encodeURIComponent(charId)}/refs`, 'POST', { kind: 'expression_sheet', asset_path: sheetPath, label: 'GNM 3D Expression Sheet' }); } catch {}
    }
    toast(`Saved ${saved} GNM expression reference(s) to ${currentCharName()} bible`);
  }

  async function targetCanvasId() {
    if (opts.boardCanvasId) return opts.boardCanvasId;
    if (S.designBoardCtx && S.designBoardCtx.canvasId) return S.designBoardCtx.canvasId;
    if (S.canvasData && S.canvasData.canvas && S.canvasData.canvas.id) return S.canvasData.canvas.id;
    if (S.activeSceneId) {
      const d = await api(`/api/v1/canvases/by-scene/${encodeURIComponent(S.activeSceneId)}`);
      return (d && d.canvas && d.canvas.id) || '';
    }
    return '';
  }

  async function placeTilesOnCanvas(tilesIn) {
    const tiles = tilesIn.length ? tilesIn : selectedRenderedTiles();
    if (!tiles.length) { toast('Select rendered tiles to place on canvas', true); return; }
    const cid = await targetCanvasId();
    if (!cid) { toast('Open a canvas first to place expression cards', true); return; }
    const d = await api(`/api/v1/canvases/${encodeURIComponent(cid)}`);
    const existing = (d.nodes || []).filter(n => n.kind !== 'section');
    let baseX = 0, baseY = 80;
    if (existing.length) {
      baseX = Math.min(...existing.map(n => Number(n.x) || 0));
      baseY = Math.max(...existing.map(n => (Number(n.y) || 0) + (Number(n.h) || 250))) + 100;
    }
    const charCard = existing.find(n => n.kind === 'character_card' && (!charId || n.ref_id === charId)) || existing.find(n => n.kind === 'character_card');
    const ops = [];
    tiles.forEach((t, i) => {
      const col = i % 4, row = Math.floor(i / 4);
      const id = `nd_gnm_${Math.random().toString(36).slice(2, 9)}_${i}`;
      ops.push({
        op: 'add', id, kind: 'image_ref', ref_id: t.image_url, title: `GNM ${t.label}`,
        body: t.prompt_phrase || t.label, x: Math.round(baseX + col * 410), y: Math.round(baseY + row * 355), w: 370, h: 305,
      });
      if (charCard) ops.push({ op: 'edge_add', id: `e_gnm_${i}_${Date.now()}`, src_id: charCard.id, dst_id: id, role: 'lineage', label: '' });
    });
    await api(`/api/v1/canvases/${encodeURIComponent(cid)}/batch`, 'POST', { base_rev: -1, ops });
    await refreshCanvasData();
    toast(`Placed ${tiles.length} GNM expression card(s) on canvas`);
    return { cid, placedIds: ops.filter(o => o.op === 'add').map(o => o.id) };
  }

  async function refreshCanvasData() {
    if (CV.hooks.loadCanvasData) await CV.hooks.loadCanvasData({ quiet: true }).catch(() => {});
    if (CV.hooks.syncAll) CV.hooks.syncAll();
    window.dispatchEvent(new CustomEvent('flick:refresh-canvas'));
  }

  async function useInImageGenerator() {
    const tiles = selectedRenderedTiles().slice(0, 4);
    if (!tiles.length) { toast('Select rendered expression tiles first', true); return; }
    if (S.tab !== 'canvas' && !(S.tab === 'design' && S.designBoardCtx)) {
      toast('Switch to Scene Canvas or a Design node canvas first so the generator opens right on that canvas', false, 4800);
      await placeTilesOnCanvas(tiles);
      return;
    }
    const cid = await targetCanvasId();
    const phrases = tiles.map(t => t.prompt_phrase || t.label.toLowerCase()).filter(Boolean).join('; ');
    const promptText = `Facial expression: ${phrases}. Keep character identity and facial proportions consistent with the reference.`;
    try {
      const editM = modelsForKind('frame').find(m => m.max_identity_refs > 0 && m.available) || modelsForKind('frame').find(m => m.max_identity_refs > 0);
      const ph = await api('/api/v1/generations/placeholder', 'POST', {
        project_id: S.projectId, canvas_id: cid, kind: 'frame', model: editM ? editM.id : '', provider: editM ? editM.provider : '',
        title: 'GNM Expression Gen', prompt: promptText, aspect_ratio: '16:9',
      });
      if (ph && ph.node_id) {
        const edgeOps = tiles.map((t, i) => {
          const srcCard = Array.from(CV.nodes.values()).find(n => n.ref_id === t.image_url && n.canvas_id === cid);
          return srcCard ? { op: 'edge_add', id: `e_gnmr_${i}_${Date.now()}`, src_id: srcCard.id, dst_id: ph.node_id, role: 'identity', label: '' } : null;
        }).filter(Boolean);
        if (edgeOps.length) await api(`/api/v1/canvases/${encodeURIComponent(cid)}/batch`, 'POST', { base_rev: -1, ops: edgeOps }).catch(() => {});
        await refreshCanvasData();
        const { openImagePanel } = await import('./cv_imgpanel.js');
        openImagePanel({
          nodeId: ph.node_id,
          initialRefs: tiles.map(t => ({ path: t.image_url, role: 'character', img: t.image_url, title: `GNM ${t.label}` })),
        });
        setTimeout(() => {
          const ta = document.querySelector('#cv-imgpanel #cs-ig-prompt');
          if (ta) { ta.value = promptText; ta.dispatchEvent(new Event('input', { bubbles: true })); }
        }, 250);
        ov.close('used-in-gen');
        toast('Expression references attached to Image generator — review prompt & click Run');
      }
    } catch (e) { toast(e.message || 'Could not open generator', true, 4800); }
  }

  function shellHtml() {
    const cOpts = chars().map(c => `<option value="${esc(c.id)}" ${c.id === charId ? 'selected' : ''}>${esc(c.name)}</option>`).join('');
    return `
      <div id="gnm-root" style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:#22201d">
        <style>
          .gnm-pill { display:inline-block;padding:4px 10px;border-radius:999px;font-size:11.5px;font-weight:600; }
          .gnm-pill-ok { background:#eaf7ef;color:#18794e;border:1px solid #cdeed8; }
          .gnm-pill-warn { background:#fff6e5;color:#946200;border:1px solid #f2dfb1; }
          .gnm-pill-muted { background:#f1f0ed;color:#6b6862; }
          .gnm-chip { border:1px solid #dcd9d2;background:#fff;color:#3a3833;border-radius:7px;padding:5px 10px;font-size:12px;cursor:pointer;font-weight:500; }
          .gnm-chip:hover { background:#f6f4ef; }
          .gnm-chip.on { background:#efeafd;border-color:#b7a4f2;color:#4c32b8;font-weight:600; }
          .gnm-lbl { font-size:11.5px;font-weight:600;color:#55524c;display:block;margin-bottom:4px; }
          .gnm-card { background:#fff;border:1px solid #e7e4de;border-radius:11px;padding:12px 14px;margin-bottom:12px; }
        </style>
        <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-bottom:12px">
          <div style="display:flex;align-items:center;gap:10px">
            <span class="gnm-lbl" style="margin:0">Character</span>
            <select id="gnm-char-sel" class="sel" style="min-width:180px">${cOpts || '<option value="">No characters</option>'}</select>
          </div>
          <div id="gnm-model-pill">${modelPillHtml()}</div>
        </div>

        <div style="display:grid;grid-template-columns:minmax(360px,1fr) minmax(360px,1fr);gap:14px;align-items:start">
          <div class="gnm-card">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
              <b style="font-size:13px">Expression presets</b>
              <span>
                <button type="button" class="btn sm ghost" id="gnm-preset-core">Core 9</button>
                <button type="button" class="btn sm ghost" id="gnm-preset-all">Select 20 GNM classes</button>
                <button type="button" class="btn sm ghost" id="gnm-preset-clear">Clear</button>
              </span>
            </div>
            <div id="gnm-chips"></div>
            <details style="margin-top:8px;border-top:1px solid #f0eee9;padding-top:8px">
              <summary style="font-size:12px;font-weight:600;cursor:pointer;color:#4b3c8a">Custom blend of two expressions</summary>
              <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:10px">
                <div><label class="gnm-lbl">Expression A</label><select id="gnm-bl-a" class="sel" style="width:100%">${allPresets().filter(p => p.code !== 'custom').map(p => `<option value="${p.code}">${esc(p.label)}</option>`).join('')}</select></div>
                <div><label class="gnm-lbl">Expression B</label><select id="gnm-bl-b" class="sel" style="width:100%">${allPresets().filter(p => p.code !== 'custom').map(p => `<option value="${p.code}" ${p.key === 'squint' ? 'selected' : ''}>${esc(p.label)}</option>`).join('')}</select></div>
                <div><label class="gnm-lbl">Weight A (<span id="gnm-wa-v">0.7</span>)</label><input type="range" id="gnm-wa" min="0.1" max="1" step="0.05" value="0.7" style="width:100%"></div>
                <div><label class="gnm-lbl">Weight B (<span id="gnm-wb-v">0.3</span>)</label><input type="range" id="gnm-wb" min="0.1" max="1" step="0.05" value="0.3" style="width:100%"></div>
              </div>
              <button type="button" class="btn sm" id="gnm-add-blend" style="margin-top:8px">+ Add custom blend to selection</button>
            </details>
          </div>

          <div class="gnm-card">
            <b style="font-size:13px;display:block;margin-bottom:9px">Identity, expression strength & camera</b>
            <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:9px">
              <div><label class="gnm-lbl">Gender</label><select id="gnm-gender" class="sel" style="width:100%"><option value="female">Female</option><option value="male">Male</option></select></div>
              <div><label class="gnm-lbl">Identity class</label><select id="gnm-ethnicity" class="sel" style="width:100%"><option value="white">White</option><option value="asian">Asian</option><option value="black">Black</option><option value="middle_eastern">Middle Eastern</option></select></div>
              <div><label class="gnm-lbl">Identity seed</label><div style="display:flex;gap:4px"><input type="number" id="gnm-seed" class="inp" style="width:100%" min="0" max="999999"><button type="button" class="btn sm" id="gnm-dice" title="Random identity seed">🎲</button></div></div>
              <div><label class="gnm-lbl">Skin tone</label><select id="gnm-skin" class="sel" style="width:100%">${SKIN_OPTS.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select></div>
              <div><label class="gnm-lbl">Iris color</label><select id="gnm-iris" class="sel" style="width:100%">${IRIS_OPTS.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select></div>
              <div><label class="gnm-lbl">Head angle</label><select id="gnm-angle" class="sel" style="width:100%">${ANGLE_OPTS.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select></div>
              <div><label class="gnm-lbl">Intensity (<span id="gnm-int-v">1.15</span>)</label><input type="range" id="gnm-int" min="0.3" max="1.9" step="0.05" value="1.15" style="width:100%"></div>
              <div><label class="gnm-lbl">Tile resolution</label><select id="gnm-res" class="sel" style="width:100%"><option value="384">384 px</option><option value="512" selected>512 px</option><option value="640">640 px</option></select></div>
              <div style="display:flex;align-items:flex-end;padding-bottom:6px"><label style="font-size:12px;display:flex;align-items:center;gap:6px;cursor:pointer"><input type="checkbox" id="gnm-obj"> Export .obj 3D meshes</label></div>
            </div>
            <div style="margin-top:6px;font-size:11.5px;color:#75726b">Same character seed + class = identical 3D skull/face identity across every expression. Settings save to this character automatically.</div>
            <div style="display:flex;align-items:center;gap:8px;margin-top:12px;flex-wrap:wrap">
              <button type="button" class="btn primary" id="gnm-render-btn">Render expressions</button>
              <button type="button" class="btn ghost" id="gnm-cancel-btn" style="display:none">Cancel</button>
            </div>
            <div id="gnm-progress-wrap" style="margin-top:10px;display:none">
              <div id="gnm-status-text" style="font-size:12px;margin-bottom:5px;color:#4b4944"></div>
              <div style="height:6px;border-radius:99px;background:#eeece7;overflow:hidden"><div id="gnm-progress-fill" style="height:100%;width:0;background:#6d4aff;border-radius:99px;transition:width .35s ease"></div></div>
            </div>
          </div>
        </div>

        <div class="gnm-card" style="margin-bottom:0">
          <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:10px">
            <b style="font-size:13px">Rendered expressions</b>
            <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">
              <button type="button" class="btn sm" id="gnm-check-all">Select all</button>
              <button type="button" class="btn sm primary" id="gnm-save-refs">Save to Character Refs</button>
              <button type="button" class="btn sm" id="gnm-place-canvas">Place on Canvas</button>
              <button type="button" class="btn sm" id="gnm-use-gen">Use in Image Generator</button>
              <a id="gnm-sheet-dl" class="btn sm" href="#" download style="display:none;text-decoration:none">Download Sheet PNG</a>
              <a id="gnm-sheet-link" class="btn sm ghost" href="#" target="_blank" style="display:none;text-decoration:none">Open Sheet</a>
            </div>
          </div>
          <div id="gnm-tiles"></div>
        </div>
      </div>`;
  }

  let liveLabs = null;
  body.innerHTML = `
    <div class="gnm-studio-modebar" style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:11px;background:#f1f5fb;padding:5px;border-radius:11px;border:1px solid #dde5f2">
      <button type="button" class="gnm-mtab btn" data-gnm-mode="head">GNM Head 3D Lab</button>
      <button type="button" class="gnm-mtab btn ghost" data-gnm-mode="body">GNM Body 3D Lab</button>
      <button type="button" class="gnm-mtab btn ghost" data-gnm-mode="sheets">Expression Sheets (AI Ref Tiles)</button>
      <button type="button" class="gnm-mtab btn ghost" id="gnm-mode-live-acting" style="background:#eff6ff;color:#1d4ed8;border-color:#bfdbfe">GNM Studio — change acting → H3</button>
      <span style="flex:1"></span>
      <span style="font-size:11.5px;color:#526077;padding-right:8px;font-weight:600">Real-time WebGL · per-character rig auto-save · Apache-2.0</span>
    </div>
    <div id="gnm-live-head-pane" style="display:none"></div>
    <div id="gnm-live-body-pane" style="display:none"></div>
    <div id="gnm-sheets-pane" style="display:none">${shellHtml()}</div>
    <style>
      .gnm-mtab { border-radius: 8px; font-size: 12.5px; }
      .gnm-mtab.is-on { background: #2563eb; color: #fff; border-color: #2563eb; }
      .gnm-mtab.is-on:hover { background: #1d4ed8; }
    </style>`;

  function setStudioMode(m) {
    body.querySelectorAll('.gnm-mtab').forEach(b => {
      const on = b.dataset.gnmMode === m;
      b.classList.toggle('is-on', on);
      b.classList.toggle('ghost', !on);
    });
    body.querySelector('#gnm-live-head-pane').style.display = m === 'head' ? 'block' : 'none';
    body.querySelector('#gnm-live-body-pane').style.display = m === 'body' ? 'block' : 'none';
    body.querySelector('#gnm-sheets-pane').style.display = m === 'sheets' ? 'block' : 'none';
    if (m === 'head' || m === 'body') liveLabs.activate(m).catch(e => toast(e.message || 'Could not load GNM 3D lab', true, 5000));
  }

  liveLabs = createGnmLiveLabs({
    getCharId: () => charId,
    setCharId: (id) => {
      charId = id;
      applySavedIdentity();
      bindIdentityInputs();
      const s = body.querySelector('#gnm-char-sel');
      if (s) s.value = id;
    },
    getChars: () => chars(),
    getHost: (v) => body.querySelector(v === 'head' ? '#gnm-live-head-pane' : '#gnm-live-body-pane'),
    targetCanvasId: () => targetCanvasId(),
    closeOverlay: (reason) => ov.close(reason),
    onSyncSheetsChar: (cid) => { const s = body.querySelector('#gnm-char-sel'); if (s) s.value = cid; },
  });
  body.querySelectorAll('[data-gnm-mode]').forEach(b => { b.onclick = () => setStudioMode(b.dataset.gnmMode); });
  const laBtn = body.querySelector('#gnm-mode-live-acting');
  if (laBtn) laBtn.onclick = () => {
    import('./gnm_studio_acting.js').then(m => m.openGnmActingEditor({ characterId: charId })).catch(e => toast(e.message || 'Could not open GNM Studio', true, 5000));
  };

  function bindIdentityInputs() {
    const setVal = (id, v) => { const el = body.querySelector('#' + id); if (el) el.value = String(v); };
    setVal('gnm-gender', identity.gender);
    setVal('gnm-ethnicity', identity.ethnicity);
    setVal('gnm-seed', identity.identity_seed);
    setVal('gnm-skin', identity.skin_tone);
    setVal('gnm-iris', identity.iris_tone);
    setVal('gnm-angle', identity.angle);
    setVal('gnm-int', identity.intensity || 1.15);
    setVal('gnm-res', identity.resolution || 512);
    const objEl = body.querySelector('#gnm-obj');
    if (objEl) objEl.checked = !!identity.export_obj;
    const iv = body.querySelector('#gnm-int-v');
    if (iv) iv.textContent = Number(identity.intensity || 1.15).toFixed(2);

    body.querySelector('#gnm-gender').onchange = e => { identity.gender = e.target.value; saveIdentity(); };
    body.querySelector('#gnm-ethnicity').onchange = e => { identity.ethnicity = e.target.value; saveIdentity(); };
    body.querySelector('#gnm-seed').onchange = e => { identity.identity_seed = Number(e.target.value) || 1; saveIdentity(); };
    body.querySelector('#gnm-skin').onchange = e => { identity.skin_tone = e.target.value; saveIdentity(); };
    body.querySelector('#gnm-iris').onchange = e => { identity.iris_tone = e.target.value; saveIdentity(); };
    body.querySelector('#gnm-angle').onchange = e => { identity.angle = e.target.value; saveIdentity(); };
    body.querySelector('#gnm-int').oninput = e => { identity.intensity = Number(e.target.value); iv.textContent = Number(identity.intensity).toFixed(2); };
    body.querySelector('#gnm-int').onchange = () => saveIdentity();
    body.querySelector('#gnm-res').onchange = e => { identity.resolution = Number(e.target.value) || 512; };
    objEl.onchange = e => { identity.export_obj = e.target.checked; };
    body.querySelector('#gnm-dice').onclick = () => {
      identity.identity_seed = Math.floor(Math.random() * 900) + 1;
      setVal('gnm-seed', identity.identity_seed);
      saveIdentity();
    };
  }

  body.querySelector('#gnm-char-sel').onchange = async e => {
    charId = e.target.value;
    applySavedIdentity();
    bindIdentityInputs();
    if (liveLabs) liveLabs.onCharChanged(charId);
  };

  body.querySelector('#gnm-preset-core').onclick = () => {
    selectedKeys.clear(); DEFAULT_SELECTED.forEach(k => selectedKeys.add(k));
    renderChips(); updateRenderCount();
  };
  body.querySelector('#gnm-preset-all').onclick = () => {
    selectedKeys.clear();
    ['neutral', 'surprise', 'disgust', 'suck', 'compress_face', 'stretch_face', 'happy', 'squint', 'platysma', 'blow', 'funneler', 'smile_wide', 'corners_down', 'pucker', 'wink_left', 'wink_right', 'mouth_left', 'mouth_right', 'lips_roll_in', 'snarl'].forEach(k => selectedKeys.add(k));
    renderChips(); updateRenderCount();
  };
  body.querySelector('#gnm-preset-clear').onclick = () => { selectedKeys.clear(); renderChips(); updateRenderCount(); };

  const wa = body.querySelector('#gnm-wa'), wb = body.querySelector('#gnm-wb');
  wa.oninput = () => { body.querySelector('#gnm-wa-v').textContent = Number(wa.value).toFixed(2); };
  wb.oninput = () => { body.querySelector('#gnm-wb-v').textContent = Number(wb.value).toFixed(2); };
  body.querySelector('#gnm-add-blend').onclick = () => {
    const aSel = body.querySelector('#gnm-bl-a'), bSel = body.querySelector('#gnm-bl-b');
    const k = 'custom_' + Date.now().toString(36);
    const lbl = `Blend ${aSel.selectedOptions[0].textContent.slice(0, 12)}+${bSel.selectedOptions[0].textContent.slice(0, 12)}`;
    customPresets.push({
      key: k, label: lbl, code: 'custom',
      blend: { [aSel.value]: Number(wa.value), [bSel.value]: Number(wb.value) },
      group: 'Custom blends', phrase: `blended ${aSel.selectedOptions[0].textContent.toLowerCase()} and ${bSel.selectedOptions[0].textContent.toLowerCase()} facial expression`,
    });
    selectedKeys.add(k);
    renderChips(); updateRenderCount();
    toast('Custom blend added to selected expressions');
  };

  body.querySelector('#gnm-render-btn').onclick = startRender;
  body.querySelector('#gnm-cancel-btn').onclick = async () => {
    if (!jobId) return;
    try { await api(`/api/v1/gnm/jobs/${encodeURIComponent(jobId)}/cancel`, 'POST', {}); } catch {}
    cleanup(); setRunningUi(false);
    setStatusBar('Cancelled', 0);
  };
  body.querySelector('#gnm-check-all').onclick = () => {
    const all = Array.from(renderedTiles.keys());
    const allChecked = all.length > 0 && all.every(u => checkedUrls.has(u));
    checkedUrls.clear();
    if (!allChecked) all.forEach(u => checkedUrls.add(u));
    renderTiles();
  };
  body.querySelector('#gnm-save-refs').onclick = () => saveTilesToRefs([]);
  body.querySelector('#gnm-place-canvas').onclick = () => placeTilesOnCanvas([]);
  body.querySelector('#gnm-use-gen').onclick = useInImageGenerator;

  renderChips();
  renderTiles();
  bindIdentityInputs();
  updateRenderCount();
  loadStatus().then(() => { bindIdentityInputs(); });
  setStudioMode(opts.tab === 'body' || opts.tab === 'sheets' ? opts.tab : 'head');

  return { close: () => ov.close('api') };
}

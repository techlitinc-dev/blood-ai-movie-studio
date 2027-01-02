import { api, esc, icon, toast, openModal, closeModal, mediaUrl, readFileAsB64, SIZE_OPTS, ANGLE_OPTS, labelFrom } from './api.js';
import { S } from './state.js';
import { stageItemsModal } from './views_storyboard.js';
import { modelInfo } from './cv_util.js';
import { openOverlay } from './pod_common.js';
import { uploadAssetToLibrary } from './assets_drawer.js';

const STYLE_PRESETS = [
  { name: '1970s Sodium Noir', colors: ['#161d24', '#c98a3d', '#2c4a52', '#e2b35e', '#0e1218'], prompt: '1970s 35mm film grain, sodium tungsten practicals against cool moonlight, muted teal and ochre palette, halation, natural skin texture, textured blacks' },
  { name: 'Blue Hour Silver Halide', colors: ['#0c1422', '#3f5f8c', '#9ab4d4', '#d9e2ef', '#1a2c47'], prompt: 'Blue hour silver halide monochrome, deep silver-gelatin blacks, crisp specular highlights, fine grain, soft atmospheric haze, classic 35mm optical look' },
  { name: 'Golden Hour Kodachrome', colors: ['#2b1a12', '#d46b32', '#f0b85a', '#4f6b53', '#7b2e2b'], prompt: 'Kodachrome 64 golden hour warmth, saturated primary reds and ochres, creamy halation, sun-flare warmth, rich filmic contrast, 35mm organic grain' },
  { name: 'Cyberpunk Neon Rain', colors: ['#070b14', '#ff2a85', '#00e5ff', '#6a2c9e', '#121d36'], prompt: 'Neo-Tokyo neon rain, cyan and magenta practical signage reflections on wet asphalt, anamorphic flares, high dynamic range, atmospheric volumetric haze' },
  { name: 'Pastoral Soft 35mm', colors: ['#2b3323', '#8aa368', '#e4d9b5', '#b88b4a', '#5b6e4f'], prompt: 'Pastoral natural light 35mm, warm wheat and sage palette, gentle highlight roll-off, soft diffusion filter, airy pastoral realism' },
];

export function refreshBundleLocal() {
  if (window.__appActions) return window.__appActions.refreshBundle();
}

const charLockCache = new Map();

async function costumePickerScenes() {
  let list = (S.sceneTiles || []).map(t => (t && t.row) ? t.row : t).filter(Boolean);
  if (!list.length) {
    const r = await api(`/api/v1/projects/${S.projectId}/scenes`).catch(() => null);
    list = (Array.isArray(r) ? r : ((r && (r.tiles || r.scenes || r.items)) || [])).map(t => (t && t.row) ? t.row : t).filter(Boolean);
  }
  if (!list.length) {
    const r2 = await api(`/api/v1/projects/${S.projectId}/scenes/index`).catch(() => null);
    list = (Array.isArray(r2) ? r2 : ((r2 && (r2.scenes || r2.items)) || [])).map(t => (t && t.row) ? t.row : t).filter(Boolean);
  }
  return list.slice().sort((a, b) => (a.ord || 0) - (b.ord || 0));
}

function openCostumeImagePicker(costume, onSaved) {
  if (!costume) return;
  const ov = openOverlay({
    title: `Costume image — ${costume.name}`,
    subtitle: 'Outfit reference attached to character shots when Character Lock is on',
    zIndex: 1180,
    width: 'min(880px, 95vw)',
    maxWidth: '880px',
  });
  ov.body.innerHTML = `
    <div style="color:#1f2937;font-size:12.5px">
      <div style="display:flex;align-items:center;gap:14px;flex-wrap:wrap;padding:10px 12px;border:1px solid #e3e6eb;border-radius:9px;background:#fafbfc">
        ${costume.sheet_path ? `<img src="${esc(mediaUrl(costume.sheet_path))}" alt="" style="width:96px;height:80px;object-fit:cover;border-radius:7px;border:1px solid #d8dce2">` : `<div style="width:96px;height:80px;border-radius:7px;background:#f1f3f5;display:flex;align-items:center;justify-content:center;color:#9ca3af">No image</div>`}
        <div style="flex:1;min-width:200px">
          <b>${esc(costume.name)}</b>
          <div class="muted" style="font-size:11.5px;margin:4px 0 8px;line-height:1.4">${esc(costume.prompt || '')}</div>
          <label class="pc-btn sm" style="cursor:pointer">Upload image file<input type="file" id="cip-file" accept="image/*" style="display:none"></label>
          <span id="cip-status" class="muted" style="font-size:11.5px;margin-left:8px"></span>
        </div>
      </div>
      <div class="field-label" style="margin-top:14px">Choose from Library</div>
      <div id="cip-lib-grid" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(120px,1fr));gap:9px;max-height:310px;overflow-y:auto;padding:2px"><div class="muted" style="font-size:11.5px">Loading library images…</div></div>
      <div style="margin-top:12px;padding:10px 12px;border:1px solid #e3e6eb;border-radius:9px;background:#f8fafc">
        <div style="font-size:11.5px;color:#4b5563;margin-bottom:7px">Scene costume override (overrides Act default for one scene &amp; this character)</div>
        <div style="display:flex;gap:7px;align-items:center;flex-wrap:wrap">
          <select class="sel" id="cip-scene" style="flex:1;min-width:180px;font-size:12px"><option value="">Loading scenes…</option></select>
          <button type="button" class="pc-btn sm" id="cip-apply-scene">Apply to scene…</button>
          <button type="button" class="pc-btn sm" id="cip-clear-scene">Clear scene override…</button>
        </div>
      </div>
      <div style="display:flex;justify-content:flex-end;margin-top:12px"><button type="button" class="pc-btn" id="cip-close">Close</button></div>
    </div>`;
  const q = s => ov.root.querySelector(s);
  const status = t => { const el = q('#cip-status'); if (el) el.textContent = t || ''; };
  q('#cip-close').onclick = () => ov.close('close');

  const saveImage = async sheetPath => {
    try {
      status('Saving costume image…');
      const updated = await api(`/api/v1/costumes/${costume.id}/image`, 'POST', { sheet_path: sheetPath });
      toast('Costume image saved — used as outfit reference on character shots');
      ov.close('saved');
      if (onSaved) await onSaved(updated);
    } catch (e) {
      status('');
      toast(e.message || 'Could not save costume image', true, 5000);
    }
  };

  q('#cip-file').onchange = async e => {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    try {
      status(`Uploading ${f.name}…`);
      const up = await uploadAssetToLibrary(f);
      await saveImage(up.assetPath);
    } catch (err) {
      status('');
      toast(err.message || 'Upload failed', true, 5000);
    }
  };

  api(`/api/v1/assets?project_id=${encodeURIComponent(S.projectId || '')}&filter=all&kind=image`).then(r => {
    const items = (Array.isArray(r) ? r : ((r && r.items) || [])).filter(a => a && a.asset_path && (!a.kind || a.kind === 'image'));
    const grid = q('#cip-lib-grid');
    if (!grid) return;
    grid.innerHTML = items.length ? items.map(a => `<button type="button" class="pc-btn" data-cip-path="${esc(a.asset_path)}" title="${esc(a.name || 'Image')}" style="display:block;padding:5px;text-align:left;height:auto">
      <img src="${esc(mediaUrl(a.thumb_path || a.asset_path))}" alt="" loading="lazy" style="width:100%;height:78px;object-fit:cover;border-radius:5px;background:#f3f4f6;display:block">
      <span style="display:block;font-size:10.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;margin-top:4px;color:#374151">${esc(a.name || 'Image')}</span>
    </button>`).join('') : '<div class="muted" style="font-size:11.5px">No image assets in the Library yet — upload an image file above.</div>';
    grid.querySelectorAll('[data-cip-path]').forEach(b => { b.onclick = () => saveImage(b.dataset.cipPath); });
  }).catch(e => {
    const grid = q('#cip-lib-grid');
    if (grid) grid.innerHTML = `<div class="muted" style="font-size:11.5px">${esc(e.message || 'Could not load Library')}</div>`;
  });

  costumePickerScenes().then(scenes => {
    const sel = q('#cip-scene');
    if (!sel) return;
    sel.innerHTML = scenes.length
      ? scenes.map((s, i) => `<option value="${esc(s.id)}" ${s.id === S.activeSceneId ? 'selected' : ''}>Scene ${esc(String(s.scene_num || i + 1))} · ${esc(String(s.location_name || s.heading || '').slice(0, 40))}</option>`).join('')
      : '<option value="">No scenes in script yet</option>';
  });
  q('#cip-apply-scene').onclick = async () => {
    const sid = q('#cip-scene').value || '';
    if (!sid) { toast('Choose a scene first', true); return; }
    try {
      await api(`/api/v1/projects/${S.projectId}/scene-wardrobe`, 'POST', { scene_id: sid, character_id: costume.character_id, costume_id: costume.id });
      toast('Scene costume override saved');
    } catch (e) { toast(e.message || 'Could not apply scene override', true, 5000); }
  };
  q('#cip-clear-scene').onclick = async () => {
    const sid = q('#cip-scene').value || '';
    if (!sid) { toast('Choose a scene first', true); return; }
    try {
      await api(`/api/v1/projects/${S.projectId}/scene-wardrobe`, 'POST', { scene_id: sid, character_id: costume.character_id, costume_id: '' });
      toast('Scene costume override removed');
    } catch (e) { toast(e.message || 'Could not clear scene override', true, 5000); }
  };
  return ov;
}

function bindCostumeImageButtons(rootEl, costumes, onSaved) {
  if (!rootEl) return;
  rootEl.querySelectorAll('[data-costimg]').forEach(btn => {
    btn.onclick = () => {
      const cs = (costumes || []).find(x => x.id === btn.dataset.costimg);
      if (cs) openCostumeImagePicker(cs, onSaved);
    };
  });
}

export async function renderBiblesView() {
  const host = document.getElementById('view');
  const tabs = [
    ['cast', 'Cast & Character Sheets', 'users'],
    ['wardrobe', 'Wardrobe Matrix', 'layers'],
    ['locations', 'Locations & Compass', 'map'],
    ['props', 'Props', 'frame'],
    ['styles', 'Visual Style Bible', 'sun'],
    ['mood', 'Mood & Image-to-Prompt', 'spark'],
    ['library', 'Reference Library', 'library'],
  ];
  host.innerHTML = `
    <div class="bibles-shell">
      <aside class="bibles-side">
        <div class="muted" style="font-size:10.5px;text-transform:uppercase;letter-spacing:.12em;padding:4px 11px 10px">World & Production Design</div>
        ${tabs.map(([k, l, ic]) => `<button class="side-link ${S.bibleTab === k ? 'active' : ''}" data-btab="${k}">${icon(ic, 15)} ${l}</button>`).join('')}
        <div class="rail-divider" style="margin:12px 8px"></div>
        <div class="muted" style="font-size:11px;padding:0 11px;line-height:1.5">Canon bibles lock identity, costume, environment and lighting references for every shot.</div>
      </aside>
      <div class="bibles-main" id="bibles-main"></div>
    </div>`;
  host.querySelectorAll('[data-btab]').forEach(b => { b.onclick = () => { S.bibleTab = b.dataset.btab; renderBiblesView(); }; });
  const m = document.getElementById('bibles-main');
  if (S.bibleTab === 'cast') renderCastTab(m);
  else if (S.bibleTab === 'wardrobe') renderWardrobeTab(m);
  else if (S.bibleTab === 'locations') renderLocationsTab(m);
  else if (S.bibleTab === 'props') renderPropsTab(m);
  else if (S.bibleTab === 'styles') renderStylesTab(m);
  else if (S.bibleTab === 'mood') renderMoodTab(m);
  else renderLibraryTab(m);
}

function renderCastTab(m) {
  const chars = (S.bundle && S.bundle.characters) || [];
  m.innerHTML = `
    <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:12px;flex-wrap:wrap">
      <div><h2 class="section-title">Cast & Character Sheets</h2><div class="section-sub">${chars.length} characters · turnaround sheets lock face, build and costume identity across shots.</div></div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button class="btn" id="cast-bootstrap-script" title="Create missing characters and locations from screenplay speaker cues and scene headings">${icon('users', 14)} Build cast from script</button>
        <button class="btn" id="cast-all-refs" title="Generate turnaround sheets, face close-ups, location plates and prop sheets">All cast &amp; world references…</button>
        <button class="btn" id="cast-gen-missing">${icon('spark', 14)} Generate missing sheets</button>
        <button class="btn primary" id="cast-add">${icon('plus', 14)} New character</button>
      </div>
    </div>
    <div class="card-grid">${chars.map(c => `
      <div class="char-card" data-char-open="${esc(c.id)}">
        <div class="char-accent-bar" style="background:${esc(c.color_hex || '#e2b35e')}"></div>
        <div class="char-hero">
          ${c.sheet_path ? `<img src="${esc(mediaUrl(c.sheet_path))}" loading="lazy">` : `<div style="height:100%;display:flex;align-items:center;justify-content:center;color:var(--text-3)">No turnaround yet</div>`}
        </div>
        <div class="char-body">
          <div style="display:flex;justify-content:space-between;align-items:center"><div class="char-name">${esc(c.name)}</div><span class="badge violet">${esc(c.role_tier)}</span></div>
          <div class="muted" style="font-size:11.5px;margin-top:4px">${esc(c.age || '')} ${c.voice_name ? '· ' + esc(c.voice_name) : ''}</div>
          <div class="muted" style="font-size:12px;margin-top:8px;line-height:1.45;height:34px;overflow:hidden">${esc(c.appearance || c.canonical_block || c.personality || '')}</div>
        </div>
      </div>`).join('')}</div>`;
  document.getElementById('cast-add').onclick = openNewCharacterModal;
  const bootBtn = document.getElementById('cast-bootstrap-script');
  if (bootBtn) bootBtn.onclick = async () => {
    bootBtn.disabled = true;
    try {
      const res = await api(`/api/v1/projects/${S.projectId}/bootstrap-from-script`, 'POST', { create_props: false });
      toast((res && res.message) || `Cast updated — ${(res && res.characters_created) || 0} new character(s)`);
      await refreshBundleLocal();
      renderBiblesView();
    } catch (e) {
      bootBtn.disabled = false;
      toast(e.message || 'Could not build cast from script', true, 5000);
    }
  };
  const allRefsBtn = document.getElementById('cast-all-refs');
  if (allRefsBtn) allRefsBtn.onclick = () => {
    import('./sb_entities.js').then(m => m.openMakeReferencesModal(async () => {
      await refreshBundleLocal();
      if (S.bibleTab === 'cast') renderBiblesView();
    })).catch(e => toast((e && e.message) || 'Could not open references modal', true));
  };
  document.getElementById('cast-gen-missing').onclick = async () => {
    const items = chars.filter(c => !c.sheet_path).map(c => ({ kind: 'character_sheet', target_id: c.id, prompt: c.canonical_block || c.appearance }));
    await stageItemsModal(items, 'Generate missing character sheets');
  };
  m.querySelectorAll('[data-char-open]').forEach(el => { el.onclick = () => openCharacterDetailModal(el.dataset.charOpen); });
}

function openNewCharacterModal() {
  openModal('Add character to Cast Bible', `
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
      <div><label class="field-label">Name</label><input class="inp" id="nc-name" style="width:100%" placeholder="Mara Voss"></div>
      <div><label class="field-label">Role tier</label><select class="sel" id="nc-tier" style="width:100%"><option value="lead">Lead</option><option value="supporting" selected>Supporting</option><option value="minor">Minor</option><option value="background">Background</option></select></div>
      <div><label class="field-label">Age</label><input class="inp" id="nc-age" style="width:100%" placeholder="34"></div>
      <div><label class="field-label">Accent color</label><input type="color" class="inp" id="nc-color" value="#6a8d92" style="width:100%;height:36px;padding:2px"></div>
    </div>
    <label class="field-label"><span>Physical appearance (face, hair, build, wardrobe)</span></label>
    <textarea class="txt" id="nc-app" style="width:100%" placeholder="Weathered cheekbones, silver-flecked dark braid, waxed canvas oilskin coat…"></textarea>
    <label class="field-label"><span>Personality & acting notes</span></label>
    <textarea class="txt" id="nc-pers" style="width:100%;min-height:52px"></textarea>
  `, `<button class="btn ghost" id="nc-cancel">Cancel</button><button class="btn primary" id="nc-create">Create character</button>`);
  document.getElementById('nc-cancel').onclick = closeModal;
  document.getElementById('nc-create').onclick = async () => {
    try {
      await api(`/api/v1/projects/${S.projectId}/characters`, 'POST', { name: document.getElementById('nc-name').value || 'Unnamed', role_tier: document.getElementById('nc-tier').value, age: document.getElementById('nc-age').value, color_hex: document.getElementById('nc-color').value, appearance: document.getElementById('nc-app').value, canonical_block: document.getElementById('nc-app').value, personality: document.getElementById('nc-pers').value });
      closeModal(); await refreshBundleLocal(); renderBiblesView(); toast('Character added');
    } catch (e) { toast(e.message, true); }
  };
}

export async function openCharacterDetailModal(charId) {
  const chars = (S.bundle && S.bundle.characters) || [];
  let c = chars.find(x => x.id === charId);
  if (!c) return;
  let costumes = await api(`/api/v1/characters/${charId}/costumes`).catch(() => []);
  if (!charLockCache.has(charId)) charLockCache.set(charId, true);
  const renderBody = () => `
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:22px">
      <div>
        <div style="border:1px solid var(--line-strong);border-radius:10px;overflow:hidden;background:var(--bg-3)">
          ${c.sheet_path ? `<img src="${esc(mediaUrl(c.sheet_path))}?t=${Date.now()}" style="width:100%;display:block">` : `<div style="padding:60px;text-align:center" class="muted">No character sheet generated</div>`}
        </div>
        <div style="display:flex;gap:7px;margin-top:10px;flex-wrap:wrap">
          <button class="btn sm primary" id="cd-gen-sheet">Generate turnaround</button>
          <button class="btn sm" id="cd-gen-3panel" title="Generate headless front, full back and close-up face sheet for any character — body and face refs plus optional costume and props">3-Panel Sheet</button>
          <button class="btn sm" id="cd-gen-face">Face close-up</button>
          <button class="btn sm" id="cd-gen-expr">Expression sheet</button>
          <button class="btn sm" id="cd-gnm-expr">GNM 3D Head Lab</button>
          <button class="btn sm" id="cd-gnm-body">GNM 3D Body Lab</button>
          <button class="btn sm primary" id="cd-gnm-act" title="Change the acting in a video with GNM Studio and transfer with one photo to MiniMax H3">GNM Acting Studio</button>
          <label class="btn sm ghost" style="cursor:pointer">Upload portrait<input type="file" id="cd-upload" accept="image/*" style="display:none"></label>
          <label class="btn sm ghost" style="cursor:pointer">Upload sheet<input type="file" id="cd-upload-sheet" accept="image/*" style="display:none"></label>
        </div>
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:10px">
          ${c.face_path
            ? `<span class="badge teal" style="font-size:11px">Face locked</span>`
            : `<span class="badge" style="font-size:11px;background:#fef3c7;color:#92400e;border:1px solid #fcd34d">No face locked — shots won't auto-attach face</span>`}
          <button type="button" class="btn sm ${charLockCache.get(charId) ? 'primary' : ''}" id="cd-lock-toggle" title="Locked characters automatically attach their face refs to shot generations (project Character Lock must also be enabled)">${charLockCache.get(charId) ? 'Character Lock: ON (toggle)' : 'Character Lock: OFF (toggle)'}</button>
        </div>
        ${c.face_path ? `<div class="muted" style="font-size:11px;margin-top:10px">Face reference:</div><img src="${esc(mediaUrl(c.face_path))}?t=${Date.now()}" style="height:96px;border-radius:8px;border:1px solid var(--line);margin-top:5px">` : ''}
        <div class="cs-char-refs-box" id="char-ref-gallery"><div class="muted" style="font-size:11px">Loading reference gallery…</div></div>
      </div>
      <div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:9px">
          <div><label class="field-label">Name</label><input class="inp" id="cd-name" value="${esc(c.name)}" style="width:100%"></div>
          <div><label class="field-label">Age</label><input class="inp" id="cd-age" value="${esc(c.age)}" style="width:100%"></div>
          <div><label class="field-label">Role</label><select class="sel" id="cd-role" style="width:100%">${['lead', 'supporting', 'minor', 'background'].map(r => `<option value="${r}" ${c.role_tier === r ? 'selected' : ''}>${r}</option>`).join('')}</select></div>
          <div><label class="field-label">Accent</label><input type="color" class="inp" id="cd-color" value="${esc(c.color_hex || '#6a7d63')}" style="width:100%;height:34px;padding:2px"></div>
        </div>
        <label class="field-label"><span>Appearance</span></label>
        <textarea class="txt" id="cd-app" style="width:100%;min-height:58px">${esc(c.appearance)}</textarea>
        <label class="field-label"><span>Canonical prompt block (injected into shots)</span></label>
        <textarea class="txt" id="cd-canon" style="width:100%;min-height:66px">${esc(c.canonical_block)}</textarea>
        <label class="field-label"><span>Personality & acting choices</span></label>
        <textarea class="txt" id="cd-pers" style="width:100%;min-height:52px">${esc(c.personality)}</textarea>
        <label class="field-label"><span>Voice name</span></label>
        <input class="inp" id="cd-voice" value="${esc(c.voice_name)}" style="width:100%">
      </div>
    </div>
    <div style="margin-top:18px;border-top:1px solid var(--line);padding-top:12px">
      <div style="display:flex;justify-content:space-between;align-items:center"><b style="font-size:13px">Costumes (${costumes.length})</b><button class="btn sm" id="cd-add-costume">+ Add costume</button></div>
      <div style="display:flex;flex-direction:column;gap:7px;margin-top:8px">${costumes.map(cs => `<div style="display:flex;align-items:center;gap:10px;padding:7px 9px;border:1px solid var(--line);border-radius:9px;background:var(--bg-1);flex-wrap:wrap">
        ${cs.sheet_path ? `<img src="${esc(mediaUrl(cs.sheet_path))}" alt="" style="width:56px;height:48px;object-fit:cover;border-radius:6px;border:1px solid var(--line)">` : `<div style="width:56px;height:48px;border-radius:6px;border:1px dashed var(--line);display:flex;align-items:center;justify-content:center;color:var(--text-3)">${icon('layers', 16)}</div>`}
        <div style="flex:1;min-width:140px"><b style="font-size:12px">${esc(cs.name)}</b><div class="muted" style="font-size:11px;line-height:1.35">${esc(cs.prompt || '')}</div></div>
        <button type="button" class="btn sm" data-costimg="${esc(cs.id)}">Costume image…</button>
      </div>`).join('') || '<span class="muted" style="font-size:11px">No costumes yet</span>'}</div>
    </div>`;
  openModal(`Character Bible — ${c.name}`, renderBody(), `<button class="btn ghost" id="cd-close">Close</button><button class="btn primary" id="cd-save">Save bible</button>`, 'xl');
  const reloadGallery = async () => {
    const host = document.getElementById('char-ref-gallery');
    if (!host) return;
    let refs = [];
    try { refs = await api(`/api/v1/characters/${charId}/refs`); } catch {}
    if (!Array.isArray(refs)) refs = (refs && refs.items) || [];
    host.innerHTML = `<div class="cs-char-refs-head"><b>Reference gallery (${refs.length})</b></div>
      ${refs.length ? `<div class="cs-char-refs-grid">${refs.map(r => `<div class="cs-char-ref-card">
        ${r.asset_path ? `<img src="${esc(mediaUrl(r.asset_path))}" alt="" loading="lazy">` : ''}
        <div class="cs-char-ref-meta">
          <div style="font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(r.label || '')}">${esc(r.label || 'Reference')}</div>
          <div class="cs-char-ref-kind">${esc(r.kind || 'ref')}</div>
          <div class="cs-char-ref-btns">
            <button type="button" class="btn" data-crefsel="${esc(r.id)}" data-target="sheet">Set as sheet</button>
            <button type="button" class="btn" data-crefsel="${esc(r.id)}" data-target="face">Set as face</button>
            <button type="button" class="btn" data-cd-bodyref="${esc(r.id)}">Body ref</button>
          </div>
        </div>
      </div>`).join('')}</div>` : '<div class="muted" style="font-size:11px">No saved references yet — upload or generate sheets to build the gallery.</div>'}`;
    host.querySelectorAll('[data-crefsel]').forEach(b => {
      b.onclick = async () => {
        b.disabled = true;
        try {
          await api(`/api/v1/characters/${charId}/refs/select`, 'POST', { ref_id: b.dataset.crefsel, target: b.dataset.target });
          await refreshBundleLocal();
          const fresh = (S.bundle && S.bundle.characters || []).find(x => x.id === charId);
          if (fresh) c = fresh;
          toast(b.dataset.target === 'sheet' ? 'Character sheet updated' : 'Face reference updated');
          closeModal(); openCharacterDetailModal(charId);
        } catch (e) { b.disabled = false; toast(e.message, true); }
      };
    });
    host.querySelectorAll('[data-cd-bodyref]').forEach(b => {
      b.onclick = async () => {
        const refRow = refs.find(r => r.id === b.dataset.cdBodyref);
        const bodyPath = refRow ? refRow.asset_path : '';
        if (!bodyPath) { toast('Selected reference has no image path', true); return; }
        b.disabled = true;
        try {
          const updated = await api(`/api/v1/characters/${charId}/canon`, 'POST', { body_ref_path: bodyPath, locked: true });
          charLockCache.set(charId, true);
          await refreshBundleLocal();
          if (updated && updated.id) {
            S.bundle.characters = (S.bundle.characters || []).map(x => x.id === updated.id ? Object.assign({}, x, updated) : x);
          }
          toast(`Saved as ${c.name}'s locked body reference`);
          closeModal(); openCharacterDetailModal(charId);
        } catch (e) { b.disabled = false; toast(e.message || 'Could not save body reference', true); }
      };
    });
  };
  setTimeout(() => reloadGallery(), 0);

  const bind = () => {
    document.getElementById('cd-close').onclick = closeModal;
    document.getElementById('cd-save').onclick = async () => {
      try {
        c = await api(`/api/v1/characters/${charId}`, 'PATCH', { name: document.getElementById('cd-name').value, age: document.getElementById('cd-age').value, role_tier: document.getElementById('cd-role').value, color_hex: document.getElementById('cd-color').value, appearance: document.getElementById('cd-app').value, canonical_block: document.getElementById('cd-canon').value, personality: document.getElementById('cd-pers').value, voice_name: document.getElementById('cd-voice').value });
        await refreshBundleLocal();
        toast('Character bible saved');
      } catch (e) { toast(e.message, true); }
    };
    document.getElementById('cd-gen-sheet').onclick = async () => {
      closeModal();
      await stageItemsModal([{ kind: 'character_sheet', target_id: c.id, prompt: document.getElementById('cd-canon') ? c.canonical_block : c.canonical_block }], 'Generate character turnaround');
    };
    const b3p = document.getElementById('cd-gen-3panel');
    if (b3p) b3p.onclick = () => {
      import('./character_sheet_workflow.js').then(m => m.openThreePanelSheetModal({
        characterId: c.id,
        sceneId: S.activeSceneId || '',
        onClose: () => { if (document.getElementById('char-ref-gallery')) reloadGallery(); },
        onSubmitted: () => { setTimeout(() => { if (document.getElementById('char-ref-gallery')) reloadGallery(); }, 2500); },
      })).catch(e => toast((e && e.message) || 'Could not open 3-panel sheet workflow', true));
    };
    document.getElementById('cd-gen-face').onclick = async () => {
      closeModal();
      await stageItemsModal([{ kind: 'face_closeup', target_id: c.id }], 'Generate face close-up');
    };
    document.getElementById('cd-gen-expr').onclick = async () => {
      closeModal();
      await stageItemsModal([{ kind: 'expression_sheet', target_id: c.id, prompt: '' }], 'Generate expression sheet');
    };
    const gnmOpen = (tab) => {
      import('./gnm_studio.js').then(m => m.openGnmStudio({
        characterId: c.id, characterName: c.name, tab,
        onClose: () => { if (document.getElementById('cd-save')) openCharacterDetailModal(charId); },
      })).catch(e => toast(e.message || 'Could not open GNM Studio', true));
    };
    const gnmBtn = document.getElementById('cd-gnm-expr');
    if (gnmBtn) gnmBtn.onclick = () => gnmOpen('head');
    const gnmBodyBtn = document.getElementById('cd-gnm-body');
    if (gnmBodyBtn) gnmBodyBtn.onclick = () => gnmOpen('body');
    const gnmActBtn = document.getElementById('cd-gnm-act');
    if (gnmActBtn) gnmActBtn.onclick = () => {
      import('./gnm_studio_acting.js').then(m => m.openGnmActingEditor({ characterId: charId, characterImageUrl: c.face_path || c.sheet_path || '' })).catch(e => toast(e.message || 'Could not open GNM Acting Studio', true));
    };
    document.getElementById('cd-upload').onchange = async (e) => {
      const f = e.target.files[0];
      if (!f) return;
      try {
        const b64 = await readFileAsB64(f);
        const up = await api('/api/v1/uploads', 'POST', { filename: f.name, data_b64: b64 });
        await api(`/api/v1/characters/${charId}/paths`, 'POST', { face_path: up.url });
        c = await api(`/api/v1/projects/${S.projectId}/characters`).then(list => list.find(x => x.id === charId) || c);
        await refreshBundleLocal();
        toast('Portrait uploaded to character bible');
        closeModal(); openCharacterDetailModal(charId);
      } catch (err) { toast(err.message, true); }
    };
    const upSheet = document.getElementById('cd-upload-sheet');
    if (upSheet) upSheet.onchange = async (e) => {
      const f = e.target.files[0];
      if (!f) return;
      try {
        const b64 = await readFileAsB64(f);
        const up = await api('/api/v1/uploads', 'POST', { filename: f.name, data_b64: b64 });
        await api(`/api/v1/characters/${charId}/paths`, 'POST', { sheet_path: up.url });
        c = await api(`/api/v1/projects/${S.projectId}/characters`).then(list => list.find(x => x.id === charId) || c);
        await refreshBundleLocal();
        toast('Turnaround sheet uploaded');
        closeModal(); openCharacterDetailModal(charId);
      } catch (err) { toast(err.message, true); }
    };
    const lockBtn = document.getElementById('cd-lock-toggle');
    if (lockBtn) lockBtn.onclick = async () => {
      const next = !charLockCache.get(charId);
      lockBtn.disabled = true;
      try {
        await api(`/api/v1/characters/${charId}/canon`, 'POST', { locked: next });
        charLockCache.set(charId, next);
        lockBtn.textContent = next ? 'Character Lock: ON (toggle)' : 'Character Lock: OFF (toggle)';
        lockBtn.classList.toggle('primary', next);
        toast(next ? `${c.name} locked — face refs auto-attach on shot generations` : `Character Lock turned off for ${c.name}`);
      } catch (e) { toast(e.message || 'Could not change Character Lock', true); }
      finally { lockBtn.disabled = false; }
    };
    bindCostumeImageButtons(document.getElementById('modal-root'), costumes, async () => {
      costumes = await api(`/api/v1/characters/${charId}/costumes`).catch(() => costumes);
      if (document.getElementById('cd-save')) { closeModal(); openCharacterDetailModal(charId); }
    });
    document.getElementById('cd-add-costume').onclick = () => {
      openModal('Add costume', `<input class="inp" id="cost-n" style="width:100%" placeholder="Costume name (e.g. Oilskin raincoat)"><input class="inp" id="cost-p" style="width:100%;margin-top:8px" placeholder="Garment details & materials">`, `<button class="btn primary" id="cost-ok">Add</button>`);
      document.getElementById('cost-ok').onclick = async () => {
        await api(`/api/v1/characters/${charId}/costumes`, 'POST', { name: document.getElementById('cost-n').value || 'Costume', prompt: document.getElementById('cost-p').value });
        closeModal(); toast('Costume added');
        openCharacterDetailModal(charId);
      };
    };
  };
  bind();
}

async function renderWardrobeTab(m) {
  m.innerHTML = `<div class="muted">Loading wardrobe matrix…</div>`;
  let wm;
  try { wm = await api(`/api/v1/projects/${S.projectId}/wardrobe`); } catch (e) { m.innerHTML = esc(e.message); return; }
  S.wardrobe = wm;
  const costByChar = {};
  (wm.costumes || []).forEach(c => { (costByChar[c.character_id] = costByChar[c.character_id] || []).push(c); });
  const cellMap = {};
  (wm.cells || []).forEach(c => { cellMap[`${c.act_id}:${c.character_id}`] = c.costume_id; });
  const acts = (wm.acts || []).sort((a, b) => (a.ord || 0) - (b.ord || 0));
  const chars = wm.characters || [];

  m.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px">
      <div><h2 class="section-title">Wardrobe Matrix</h2><div class="section-sub">Assign costume continuity per Act × Character. Cells inherit character canonical wardrobe when unset.</div></div>
      <button class="btn primary" id="wm-new-costume">${icon('plus', 13)} Add costume to character</button>
    </div>
    <div class="matrix-wrap"><table class="matrix-table">
      <thead><tr><th>Character</th>${acts.map(a => `<th>${esc(a.title)}</th>`).join('')}</tr></thead>
      <tbody>${chars.map(c => `<tr>
        <td><span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${esc(c.color_hex || '#e2b35e')};margin-right:7px"></span>${esc(c.name)}</td>
        ${acts.map(a => {
          const opts = (costByChar[c.id] || []);
          const cur = cellMap[`${a.id}:${c.id}`] || '';
          return `<td><select class="sel wm-cell-sel" data-act="${esc(a.id)}" data-char="${esc(c.id)}" style="width:100%;font-size:11px;padding:4px 6px">
            <option value="">Default outfit</option>
            ${opts.map(o => `<option value="${esc(o.id)}" ${cur === o.id ? 'selected' : ''}>${esc(o.name)}</option>`).join('')}
          </select></td>`;
        }).join('')}
      </tr>`).join('')}</tbody>
    </table></div>
    <div class="section-sub" style="margin-top:12px;font-size:12px;color:var(--text-2);line-height:1.5">Act costume applies by default; costume images are attached as outfit references when Character Lock is on. Set per-scene costume overrides from a scene's Shot inspector or via <b>Costume image… → Apply to scene…</b> below.</div>
    <div style="margin-top:16px">
      <h3 style="margin:0 0 10px;font-size:14px">Costume library &amp; outfit reference images</h3>
      <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:10px">
        ${chars.map(c => (costByChar[c.id] || []).map(o => `<div style="display:flex;gap:10px;align-items:center;padding:10px;border:1px solid var(--line);border-radius:10px;background:var(--bg-1)">
          ${o.sheet_path ? `<img src="${esc(mediaUrl(o.sheet_path))}" alt="" style="width:52px;height:64px;object-fit:cover;border-radius:7px;border:1px solid var(--line);flex:none">` : `<div style="width:52px;height:64px;border-radius:7px;border:1px dashed var(--line);display:flex;align-items:center;justify-content:center;color:var(--text-3);flex:none">${icon('layers', 18)}</div>`}
          <div style="flex:1;min-width:0">
            <b style="font-size:12.5px">${esc(o.name)}</b>
            <div class="muted" style="font-size:11px">${esc(c.name)}</div>
            <div class="muted" style="font-size:11px;line-height:1.35;margin-top:3px;max-height:30px;overflow:hidden" title="${esc(o.prompt)}">${esc(o.prompt || '')}</div>
          </div>
          <button type="button" class="btn sm" data-wm-costimg="${esc(o.id)}">Costume image…</button>
        </div>`).join('')).join('') || '<div class="muted" style="font-size:12px">No costumes yet — add one above.</div>'}
      </div>
    </div>`;
  bindCostumeImageButtons(m, wm.costumes || [], async () => { renderWardrobeTab(m); });
  m.querySelectorAll('[data-wm-costimg]').forEach(b => {
    b.onclick = () => {
      const cs = (wm.costumes || []).find(x => x.id === b.dataset.wmCostimg);
      if (cs) openCostumeImagePicker(cs, async () => { renderWardrobeTab(m); });
    };
  });
  m.querySelectorAll('.wm-cell-sel').forEach(s => {
    s.onchange = async () => {
      try { await api('/api/v1/wardrobe', 'POST', { act_id: s.dataset.act, character_id: s.dataset.char, costume_id: s.value }); toast('Wardrobe cell saved'); } catch (e) { toast(e.message, true); }
    };
  });
  document.getElementById('wm-new-costume').onclick = () => {
    const opts = chars.map(c => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('');
    openModal('Add costume', `<label class="field-label">Character</label><select class="sel" id="wc-ch" style="width:100%">${opts}</select><label class="field-label">Costume name</label><input class="inp" id="wc-n" style="width:100%" placeholder="Storm oilskin"><label class="field-label">Garment prompt</label><textarea class="txt" id="wc-p" style="width:100%"></textarea>`, `<button class="btn primary" id="wc-ok">Add costume</button>`);
    document.getElementById('wc-ok').onclick = async () => {
      const cid = document.getElementById('wc-ch').value;
      await api(`/api/v1/characters/${cid}/costumes`, 'POST', { name: document.getElementById('wc-n').value || 'Costume', prompt: document.getElementById('wc-p').value });
      closeModal(); renderWardrobeTab(m); toast('Costume added');
    };
  };
}

async function renderLocationsTab(m) {
  const locs = (S.bundle && S.bundle.locations) || [];
  if (!S.bibleLocId && locs[0]) S.bibleLocId = locs[0].id;
  m.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px">
      <div><h2 class="section-title">Locations & Compass Plates</h2><div class="section-sub">Clean plates and 360° compass angles anchor environment consistency across coverage.</div></div>
      <button class="btn primary" id="loc-add-btn">${icon('plus', 13)} Add location</button>
    </div>
    <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:12px;margin-bottom:24px">
      ${locs.map(l => {
        const plates = S.platesByLoc[l.id] || [];
        const p0 = plates.find(p => p.angle_code === 'master_clean') || plates[0];
        return `<div class="char-card" style="cursor:pointer;${S.bibleLocId === l.id ? 'border-color:var(--gold)' : ''}" data-loc-sel="${esc(l.id)}">
          <div class="char-hero" style="height:138px">${p0 ? `<img src="${esc(mediaUrl(p0.asset_path))}" loading="lazy">` : `<div style="height:100%;display:flex;align-items:center;justify-content:center" class="muted">Load plates…</div>`}</div>
          <div class="char-body"><div style="display:flex;justify-content:space-between;align-items:center"><b>${esc(l.name)}</b><span class="badge teal">${esc(l.kind)}</span></div><div class="muted plate-cnt" style="font-size:11.5px;margin-top:5px">${plates.length} plates</div></div>
        </div>`;
      }).join('')}
    </div>
    <div id="loc-detail-box"></div>`;

  for (const l of locs) {
    if (!S.platesByLoc[l.id]) {
      try { const r = await api(`/api/v1/locations/${l.id}/plates`); S.platesByLoc[l.id] = r.plates || []; } catch { S.platesByLoc[l.id] = []; }
      const card = m.querySelector(`[data-loc-sel="${l.id}"]`);
      if (card) {
        const cnt = card.querySelector('.plate-cnt');
        if (cnt) cnt.textContent = `${(S.platesByLoc[l.id] || []).length} plates`;
      }
    }
  }
  // Re-render hero thumbs now loaded
  m.querySelectorAll('[data-loc-sel]').forEach(el => {
    const l = locs.find(x => x.id === el.dataset.locSel);
    const plates = S.platesByLoc[l.id] || [];
    const p0 = plates.find(p => p.angle_code === 'master_clean') || plates[0];
    const hero = el.querySelector('.char-hero');
    if (p0 && hero) hero.innerHTML = `<img src="${esc(mediaUrl(p0.asset_path))}" loading="lazy">`;
    el.onclick = () => { S.bibleLocId = l.id; renderLocationsTab(m); };
  });
  document.getElementById('loc-add-btn').onclick = () => {
    openModal('Add location', `<input class="inp" id="nl-name" style="width:100%" placeholder="Location name"><select class="sel" id="nl-kind" style="width:100%;margin-top:8px"><option value="INT">INT — Interior</option><option value="EXT">EXT — Exterior</option></select><textarea class="txt" id="nl-block" style="width:100%;margin-top:8px" placeholder="Canonical architecture, materials, atmosphere…"></textarea>`, `<button class="btn primary" id="nl-ok">Create</button>`);
    document.getElementById('nl-ok').onclick = async () => {
      await api(`/api/v1/projects/${S.projectId}/locations`, 'POST', { name: document.getElementById('nl-name').value || 'New Location', kind: document.getElementById('nl-kind').value, canonical_block: document.getElementById('nl-block').value });
      closeModal(); await refreshBundleLocal(); renderLocationsTab(m);
    };
  };

  const sel = locs.find(l => l.id === S.bibleLocId) || locs[0];
  const box = document.getElementById('loc-detail-box');
  if (!sel) { box.innerHTML = ''; return; }
  const plates = S.platesByLoc[sel.id] || [];
  const todFilter = window.__locTod || '';
  const shown = plates.filter(p => !todFilter || p.time_of_day === todFilter);
  box.innerHTML = `
    <div style="border-top:1px solid var(--line);padding-top:18px">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:12px">
        <div><h3 style="margin:0;font-size:18px">${esc(sel.name)}</h3><div class="muted" style="font-size:12px;margin-top:4px;max-width:640px">${esc(sel.canonical_block)}</div></div>
        <div style="display:flex;gap:7px;flex-wrap:wrap">
          <button class="btn sm primary" id="loc-gen-clean">${icon('image', 12)} Generate clean plate</button>
          <button class="btn sm" id="loc-gen-compass">Generate compass angles</button>
          <label class="btn sm ghost" style="cursor:pointer">Upload plate<input type="file" id="loc-upload" accept="image/*" style="display:none"></label>
        </div>
      </div>
      <div style="display:flex;gap:6px;margin-top:12px;align-items:center;flex-wrap:wrap">
        <span class="muted" style="font-size:11.5px">Time of day:</span>
        ${[['', 'All'], ['night', 'Night'], ['dusk', 'Blue hour'], ['golden', 'Golden hour'], ['day', 'Day'], ['dawn', 'Dawn']].map(([v, l]) => `<button class="chip ${todFilter === v ? 'active' : ''}" data-ltod="${v}">${l}</button>`).join('')}
        <button class="btn ghost sm" id="loc-edit-canon" style="margin-left:auto">Edit canonical description</button>
      </div>
      <div class="plate-grid">${shown.map(p => `
        <div class="plate-card">
          <img src="${esc(mediaUrl(p.asset_path))}" loading="lazy" data-loc-cv="${esc(p.asset_path)}" style="cursor:pointer" title="Click to place on active scene canvas">
          <div class="plate-foot"><div><b>${esc(p.label || p.angle_code)}</b><div class="muted" style="font-size:10px">${esc(p.time_of_day)} · ${p.azimuth}°</div></div><span class="badge teal">${esc(p.angle_code)}</span></div>
        </div>`).join('') || '<div class="muted">No plates for this time-of-day filter.</div>'}</div>
    </div>`;
  box.querySelectorAll('[data-ltod]').forEach(b => { b.onclick = () => { window.__locTod = b.dataset.ltod; renderLocationsTab(m); }; });
  box.querySelectorAll('[data-loc-cv]').forEach(im => {
    im.onclick = async () => {
      if (!S.activeSceneId) return;
      try {
        const cv = await api(`/api/v1/canvases/by-scene/${S.activeSceneId}`);
        await api(`/api/v1/canvases/${cv.canvas.id}/batch`, 'POST', { base_rev: -1, ops: [{ op: 'add', kind: 'image_ref', ref_id: im.dataset.locCv, title: 'Location plate reference', x: -120, y: -220, w: 360, h: 280 }] });
        toast('Plate placed on active scene canvas');
      } catch (e) { toast(e.message, true); }
    };
  });
  document.getElementById('loc-gen-clean').onclick = () => stageItemsModal([{ kind: 'clean_plate', target_id: sel.id, time_of_day: 'night' }], 'Generate clean location plate');
  document.getElementById('loc-gen-compass').onclick = () => {
    const items = [['compass_e', 90], ['compass_w', -90], ['compass_s', 180], ['compass_ne', 45], ['compass_nw', -45]].map(([code, deg]) => ({ kind: 'plate_angle', target_id: sel.id, angle_code: code, angle_deg: deg, time_of_day: 'night' }));
    stageItemsModal(items, 'Generate compass environment angles');
  };
  document.getElementById('loc-upload').onchange = async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    const b64 = await readFileAsB64(f);
    const up = await api('/api/v1/uploads', 'POST', { filename: f.name, data_b64: b64 });
    await api(`/api/v1/locations/${sel.id}/plates`, 'POST', { asset_url: up.url, angle_code: 'master_clean', azimuth: 0, time_of_day: 'day', label: f.name });
    S.platesByLoc[sel.id] = null;
    toast('Plate uploaded'); renderLocationsTab(m);
  };
  document.getElementById('loc-edit-canon').onclick = () => {
    openModal('Edit canonical environment', `<textarea class="txt" id="lc-txt" style="width:100%;min-height:130px">${esc(sel.canonical_block)}</textarea>`, `<button class="btn primary" id="lc-save">Save</button>`);
    document.getElementById('lc-save').onclick = async () => {
      await api(`/api/v1/locations/${sel.id}`, 'PATCH', { canonical_block: document.getElementById('lc-txt').value });
      closeModal(); await refreshBundleLocal(); renderLocationsTab(m);
    };
  };
}

async function renderPropsTab(m) {
  const props = (S.bundle && S.bundle.props) || [];
  const statesByProp = {};
  await Promise.all(props.map(async pr => {
    try {
      const r = await api(`/api/v1/props/${pr.id}/states`);
      statesByProp[pr.id] = Array.isArray(r) ? r : ((r && r.items) || []);
    } catch { statesByProp[pr.id] = []; }
  }));
  m.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center"><div><h2 class="section-title">Props & Hero Objects</h2><div class="section-sub">Hero props with product-sheet views and named state variations (open, closed, broken, wet…).</div></div><button class="btn primary" id="prop-add">${icon('plus', 13)} Add prop</button></div>
    <div class="card-grid">${props.map(p => {
      const sts = statesByProp[p.id] || [];
      const canGenState = !!(p.asset_path && modelInfo('p-image-edit') && modelInfo('p-image-edit').available);
      return `
      <div class="char-card">
        <div class="prop-thumb">${p.asset_path ? `<img src="${esc(mediaUrl(p.asset_path))}" loading="lazy">` : `<span class="muted">No prop sheet</span>`}</div>
        <div class="char-body"><div class="char-name">${esc(p.name)}</div><div class="muted" style="font-size:12px;margin-top:6px;line-height:1.45">${esc(p.description)}</div>
          <div style="margin-top:10px;display:flex;gap:6px;flex-wrap:wrap">
            <button class="btn sm ${p.asset_path ? '' : 'primary'}" data-prop-gen="${esc(p.id)}">${p.asset_path ? 'Regenerate sheet' : 'Generate prop sheet'}</button>
            <button class="btn sm ghost" data-prop-edit="${esc(p.id)}">Edit</button>
          </div>
          <div class="cs-prop-states">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:6px">
              <b style="font-size:11px">Prop states (${sts.length})</b>
              <button class="btn sm" data-prop-addstate="${esc(p.id)}" style="font-size:10.5px;padding:2px 7px">+ Add state</button>
            </div>
            ${sts.length ? `<div class="cs-prop-states-list">${sts.map(st => `<div class="cs-prop-state-chip" title="${esc(st.prompt || st.name)}">
              ${st.asset_path ? `<img src="${esc(mediaUrl(st.asset_path))}" alt="" loading="lazy">` : `<div style="height:44px;display:flex;align-items:center;justify-content:center;color:#999">${icon('frame', 16)}</div>`}
              <button type="button" class="cs-prop-state-x" data-prop-delstate="${esc(st.id)}" data-prop-id="${esc(p.id)}" title="Delete state">×</button>
              <span>${esc(st.name)}</span>
            </div>`).join('')}</div>` : '<div class="muted" style="font-size:10.5px;margin-top:4px">No states added yet.</div>'}
          </div>
        </div>
      </div>`;
    }).join('')}</div>`;
  m.querySelectorAll('[data-prop-gen]').forEach(b => { b.onclick = () => { const p = props.find(x => x.id === b.dataset.propGen); stageItemsModal([{ kind: 'prop_sheet', target_id: p.id, prompt: p.description }], 'Generate prop sheet'); }; });
  m.querySelectorAll('[data-prop-edit]').forEach(b => {
    b.onclick = () => {
      const p = props.find(x => x.id === b.dataset.propEdit);
      if (!p) return;
      openModal(`Edit prop — ${p.name}`, `<label class="field-label">Description</label><textarea class="txt" id="pe-desc" style="width:100%;min-height:110px">${esc(p.description || '')}</textarea>`, `<button class="btn ghost" data-modal-close="1">Cancel</button><button class="btn primary" id="pe-save">Save</button>`);
      document.getElementById('pe-save').onclick = async () => {
        try {
          await api(`/api/v1/props/${p.id}`, 'PATCH', { description: document.getElementById('pe-desc').value });
          closeModal(); await refreshBundleLocal(); renderPropsTab(m); toast('Prop updated');
        } catch (e) { toast(e.message, true); }
      };
    };
  });
  m.querySelectorAll('[data-prop-delstate]').forEach(b => {
    b.onclick = async () => {
      try {
        await api(`/api/v1/prop-states/${b.dataset.propDelstate}`, 'DELETE');
        renderPropsTab(m);
        toast('Prop state deleted');
      } catch (e) { toast(e.message, true); }
    };
  });
  m.querySelectorAll('[data-prop-addstate]').forEach(b => {
    b.onclick = () => openAddPropStateModal(props.find(x => x.id === b.dataset.propAddstate), m);
  });
  document.getElementById('prop-add').onclick = () => {
    openModal('Add hero prop', `<input class="inp" id="np-n" style="width:100%" placeholder="Prop name"><textarea class="txt" id="np-d" style="width:100%;margin-top:8px" placeholder="Materials, markings, wear, dimensions…"></textarea>`, `<button class="btn primary" id="np-ok">Create</button>`);
    document.getElementById('np-ok').onclick = async () => {
      await api(`/api/v1/projects/${S.projectId}/props`, 'POST', { name: document.getElementById('np-n').value || 'Prop', description: document.getElementById('np-d').value });
      closeModal(); await refreshBundleLocal(); renderPropsTab(m);
    };
  };
}

function openAddPropStateModal(p, m) {
  if (!p) return;
  const canGen = !!(p.asset_path && modelInfo('p-image-edit')?.available);
  openModal(`Add state — ${p.name}`, `
    <label class="field-label">State name</label><input class="inp" id="ps-name" placeholder="e.g. Sheathed, Bloodied, Open" style="width:100%">
    <label class="field-label">Prompt / appearance note</label><input class="inp" id="ps-prompt" placeholder="Description of this state…" style="width:100%">
    <label class="field-label">Upload state image</label>
    <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
      <label class="btn sm" style="cursor:pointer">Choose image<input type="file" id="ps-file" accept="image/*" style="display:none"></label>
      <span class="muted" id="ps-file-name" style="font-size:11px">No file chosen</span>
    </div>
    <div class="muted" id="ps-status" style="font-size:11px;margin-top:10px">Upload a reference image offline, or generate a variation on RunPod Public Endpoints from the base prop sheet.</div>
  `, `
    ${canGen ? `<button class="btn" id="ps-gen">Generate state</button>` : ''}
    <button class="btn ghost" data-modal-close="1">Cancel</button>
    <button class="btn primary" id="ps-save">Save state</button>
  `);
  const fEl = document.getElementById('ps-file');
  fEl.onchange = () => {
    document.getElementById('ps-file-name').textContent = fEl.files && fEl.files[0] ? fEl.files[0].name : 'No file chosen';
  };
  document.getElementById('ps-save').onclick = async () => {
    const name = (document.getElementById('ps-name').value || '').trim();
    const promptTxt = document.getElementById('ps-prompt').value || '';
    if (!name) { toast('Enter a state name', true); return; }
    const f = fEl.files && fEl.files[0];
    if (!f) { toast('Choose an image file for the state, or use Generate state', true); return; }
    try {
      const b64 = await readFileAsB64(f);
      const up = await api('/api/v1/uploads', 'POST', { filename: f.name, data_b64: b64 });
      await api(`/api/v1/props/${p.id}/states`, 'POST', { name, asset_path: up.url, prompt: promptTxt });
      closeModal(); renderPropsTab(m); toast('Prop state added');
    } catch (e) { toast(e.message, true, 5000); }
  };
  const genBtn = document.getElementById('ps-gen');
  if (genBtn) genBtn.onclick = async () => {
    const name = (document.getElementById('ps-name').value || '').trim();
    const promptTxt = document.getElementById('ps-prompt').value || '';
    if (!name) { toast('Enter a state name first', true); return; }
    genBtn.disabled = true;
    const status = document.getElementById('ps-status');
    try {
      status.textContent = 'Staging prop state edit on RunPod Public Endpoints…';
      const stageRes = await api('/api/v1/images/stage-edit', 'POST', {
        project_id: S.projectId, scene_id: S.activeSceneId || '', source_url: p.asset_path,
        edit_mode: 'edit', model: 'p-image-edit', provider: 'runpod', format: 'png', resolution: '1k', count: 1,
        prompt: `${p.name}, ${name}${promptTxt ? ', ' + promptTxt : ''} — keep prop identity, proportions and markings consistent`,
      });
      const gid = stageRes.gen_ids && stageRes.gen_ids[0];
      if (stageRes.approval_id) {
        status.textContent = 'Staged for approval — approve in Approvals, then re-open and attach the result image.';
        toast('Prop state edit staged for approval');
        closeModal(); renderPropsTab(m);
        return;
      }
      let assetPath = '';
      for (let i = 0; i < 25; i++) {
        await new Promise(r => setTimeout(r, 2000));
        if (!status.isConnected) return;
        status.textContent = `Rendering prop state (${i + 1}/25)…`;
        const gens = await api(`/api/v1/projects/${S.projectId}/generations`).catch(() => []);
        const list = Array.isArray(gens) ? gens : (gens.items || []);
        const g = list.find(x => x.id === gid);
        if (g && g.status === 'failed') throw new Error(g.error || 'Prop state generation failed');
        if (g && g.status === 'succeeded') {
          const takes = await api(`/api/v1/projects/${S.projectId}/assets`).catch(() => []);
          const tl = Array.isArray(takes) ? takes : (takes.items || []);
          const tk = tl.find(x => x.id === g.take_id);
          assetPath = tk ? (tk.asset_path || tk.thumb_path) : '';
          if (assetPath) break;
        }
      }
      if (!assetPath) throw new Error('Timed out waiting for render — find the finished card on canvas and upload it as a state.');
      await api(`/api/v1/props/${p.id}/states`, 'POST', { name, asset_path: assetPath, prompt: promptTxt });
      closeModal(); renderPropsTab(m); toast('Generated prop state added');
    } catch (e) {
      genBtn.disabled = false;
      status.textContent = e.message || 'Generation failed';
      toast(e.message, true, 5000);
    }
  };
}

async function renderStylesTab(m) {
  const p = S.bundle.project;
  S.styles = await api(`/api/v1/projects/${S.projectId}/styles`).catch(() => []);
  m.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:10px">
      <div><h2 class="section-title">Visual Style Bible</h2><div class="section-sub">Stock, grain, palette, lens kit and light quality applied to every compiled prompt.</div></div>
      <div style="display:flex;gap:7px;flex-wrap:wrap"><button class="btn" id="st-clear">Clear style</button><button class="btn" id="st-save-preset">Save current as preset</button><button class="btn primary" id="st-save">Apply style to project</button></div>
    </div>
    <div class="card-grid" style="grid-template-columns:repeat(auto-fill,minmax(200px,1fr));margin-bottom:24px">
      ${STYLE_PRESETS.map((sp, i) => `<div class="style-swatch-card ${p.style_name === sp.name ? 'active' : ''}" data-sp="${i}">
        <div class="swatch-strip">${sp.colors.map(c => `<div style="background:${c}"></div>`).join('')}</div>
        <b style="font-size:12.5px">${esc(sp.name)}</b>
        <div class="muted" style="font-size:11px;margin-top:5px;line-height:1.4">${esc(sp.prompt.slice(0, 70))}…</div>
      </div>`).join('')}
    </div>
    <div style="display:grid;grid-template-columns:1.3fr 1fr;gap:24px">
      <div>
        <label class="field-label">Style name</label><input class="inp" id="st-name" value="${esc(p.style_name)}" style="width:100%">
        <label class="field-label">Style prompt recipe</label><textarea class="txt" id="st-prompt" style="width:100%;min-height:110px">${esc(p.style_prompt)}</textarea>
        <label class="field-label">Lens kit</label><input class="inp" id="st-lens" value="${esc(p.lens_kit)}" style="width:100%" placeholder="35mm / 50mm / 85mm vintage primes, T2.8">
        <label class="field-label">Genre & tone</label><input class="inp" id="st-genre" value="${esc(p.genre)}" style="width:100%">
        <label class="field-label">World rules & setting</label><textarea class="txt" id="st-world" style="width:100%;min-height:90px">${esc(p.world_summary)}</textarea>
      </div>
      <div>
        <div class="field-label"><span>Saved presets (${S.styles.length})</span></div>
        ${S.styles.map(s => `<div style="border:1px solid var(--line);border-radius:10px;padding:10px 12px;margin-bottom:8px;background:var(--bg-1);display:flex;justify-content:space-between;align-items:center">
          <div><b style="font-size:12.5px">${esc(s.name)}</b><div class="muted" style="font-size:11px;max-width:260px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(s.prompt)}</div></div>
          <button class="btn sm primary" data-apply-st="${esc(s.id)}">Apply</button>
        </div>`).join('') || '<div class="muted" style="font-size:12px">No custom saved presets yet.</div>'}
      </div>
    </div>`;
  m.querySelectorAll('[data-sp]').forEach(el => {
    el.onclick = () => {
      const sp = STYLE_PRESETS[parseInt(el.dataset.sp, 10)];
      document.getElementById('st-name').value = sp.name;
      document.getElementById('st-prompt').value = sp.prompt;
      m.querySelectorAll('[data-sp]').forEach(x => x.classList.toggle('active', x === el));
    };
  });
  const doSave = async (presetName) => {
    const body = { name: presetName ? document.getElementById('st-name').value : document.getElementById('st-name').value, style_name: document.getElementById('st-name').value, style_prompt: document.getElementById('st-prompt').value, lens_kit: document.getElementById('st-lens').value, genre: document.getElementById('st-genre').value, world_summary: document.getElementById('st-world').value };
    await api(`/api/v1/projects/${S.projectId}`, 'PATCH', body);
    if (presetName) await api(`/api/v1/projects/${S.projectId}/styles`, 'POST', { name: body.style_name, category: 'Cinematic', prompt: body.style_prompt, negative_prompt: '' });
    await refreshBundleLocal();
    toast('Style bible updated');
    renderStylesTab(m);
  };
  document.getElementById('st-save').onclick = () => doSave(false);
  document.getElementById('st-save-preset').onclick = () => doSave(true);
  document.getElementById('st-clear').onclick = async () => {
    try {
      await api(`/api/v1/projects/${S.projectId}/clear-style`, 'POST', {});
      await refreshBundleLocal();
      window.dispatchEvent(new CustomEvent('flick:style-changed'));
      toast('Style cleared — No style pinned');
      renderStylesTab(m);
    } catch (e) { toast(e.message, true); }
  };
  m.querySelectorAll('[data-apply-st]').forEach(b => {
    b.onclick = async () => { await api(`/api/v1/styles/${b.dataset.applySt}/apply`, 'POST', {}); await refreshBundleLocal(); toast('Style preset applied'); renderStylesTab(m); };
  });
}

export function openImageToPromptModal(initialAssetUrl = '') {
  openModal('Image-to-Prompt · Lighting & Palette Reconstruction', `
    <div class="muted" style="font-size:12px;margin-bottom:10px">Analyze an existing frame, still or reference to extract its 6-color palette, estimated color temperature, key-light direction and a reconstructed prompt.</div>
    <div style="display:flex;gap:8px;flex-wrap:wrap">
      <input class="inp" id="ipt-url" style="flex:1;min-width:220px" placeholder="/media/… image URL" value="${esc(initialAssetUrl)}">
      <label class="btn sm" style="cursor:pointer">Upload image<input type="file" id="ipt-file" accept="image/*" style="display:none"></label>
      <button class="btn primary sm" id="ipt-run">Analyze</button>
    </div>
    <input class="inp" id="ipt-note" style="width:100%;margin-top:8px" placeholder="Optional subject/scene note (e.g. Ferryman in ticket hall)">
    <div id="ipt-result" style="margin-top:16px"></div>
  `, '', 'wide');
  document.getElementById('ipt-file').onchange = async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    const b64 = await readFileAsB64(f);
    const up = await api('/api/v1/uploads', 'POST', { filename: f.name, data_b64: b64 });
    document.getElementById('ipt-url').value = up.url;
    runAnalyze();
  };
  const runAnalyze = async () => {
    const url = document.getElementById('ipt-url').value.trim();
    if (!url) { toast('Provide an image URL first', true); return; }
    document.getElementById('ipt-result').innerHTML = `<div class="muted"><span class="spinner"></span> Analyzing pixels…</div>`;
    try {
      const r = await api('/api/v1/image-to-prompt', 'POST', { asset_url: url, note: document.getElementById('ipt-note').value });
      document.getElementById('ipt-result').innerHTML = `
        <div style="display:grid;grid-template-columns:260px 1fr;gap:18px">
          <img src="${esc(mediaUrl(url))}" style="width:100%;border-radius:10px;border:1px solid var(--line-strong)">
          <div>
            <div class="swatch-strip" style="height:34px">${(r.palette_hex || []).map(h => `<div style="background:${esc(h)}" title="${esc(h)}"></div>`).join('')}</div>
            <div style="display:flex;gap:10px;flex-wrap:wrap;margin:10px 0">
              <span class="badge gold">${r.color_temp_estimate_k}K</span>
              <span class="badge teal">${esc(r.key_light_direction)}</span>
              <span class="badge violet">${labelFrom(SIZE_OPTS, r.shot_size)} · ${r.estimated_focal_mm}mm</span>
            </div>
            <div class="muted" style="font-size:12px">Mood: <b style="color:var(--text-0)">${esc(r.mood || 'cinematic')}</b> · ${esc(r.style_tags || '')}</div>
            <div class="prompt-box" style="margin-top:10px">${esc(r.reconstructed_prompt)}</div>
            <div style="display:flex;gap:8px;margin-top:12px;flex-wrap:wrap">
              <button class="btn primary sm" id="ipt-save-style">Save as Style</button>
              <button class="btn sm" id="ipt-apply-light">Apply lighting to scene</button>
              <button class="btn ghost sm" id="ipt-place-canvas">Place on Scene Canvas</button>
            </div>
          </div>
        </div>`;
      document.getElementById('ipt-save-style').onclick = async () => {
        await api(`/api/v1/projects/${S.projectId}/styles`, 'POST', { name: `Analyzed ${r.color_temp_estimate_k}K style`, category: 'Analyzed', prompt: r.reconstructed_prompt });
        await api(`/api/v1/projects/${S.projectId}`, 'PATCH', { style_name: `Analyzed ${r.color_temp_estimate_k}K style`, style_prompt: r.reconstructed_prompt });
        await refreshBundleLocal();
        toast('Reconstructed style saved and applied');
      };
      document.getElementById('ipt-apply-light').onclick = async () => {
        const shots = await api(`/api/v1/scenes/${S.activeSceneId}/shots`);
        for (const s of shots || []) {
          const row = s.row || s;
          await api(`/api/v1/shots/${row.id}`, 'PATCH', { kelvin: r.color_temp_estimate_k, key_dir: r.key_light_direction, light_mood: r.mood || row.light_mood });
        }
        S.sbLoadedOnce = false;
        toast('Lighting applied to active scene shots');
      };
      document.getElementById('ipt-place-canvas').onclick = async () => {
        const cv = await api(`/api/v1/canvases/by-scene/${S.activeSceneId}`);
        await api(`/api/v1/canvases/${cv.canvas.id}/batch`, 'POST', { base_rev: -1, ops: [{ op: 'add', kind: 'image_ref', ref_id: url, title: 'Analyzed reference', x: -80, y: -220, w: 360, h: 280 }] });
        closeModal(); toast('Reference placed on active scene canvas');
      };
    } catch (e) { document.getElementById('ipt-result').innerHTML = `<div class="muted" style="color:var(--red)">${esc(e.message)}</div>`; }
  };
  document.getElementById('ipt-run').onclick = runAnalyze;
  if (initialAssetUrl) runAnalyze();
}

function renderMoodTab(m) {
  m.innerHTML = `
    <h2 class="section-title">Moodboards & Image-to-Prompt</h2>
    <div class="section-sub">Turn reference photography into production-ready style prompts, palettes and lighting specs.</div>
    <div style="border:1px solid var(--line);border-radius:14px;padding:20px;background:var(--bg-1);max-width:820px">
      <div class="muted" style="font-size:12px;margin-bottom:12px">Upload a reference still or paste one of the studio's rendered frames. The Blood server samples real pixels via ffmpeg to compute palette swatches and Kelvin warmth.</div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <input class="inp" id="mood-url" style="flex:1;min-width:220px" placeholder="/media/…">
        <label class="btn sm" style="cursor:pointer">Upload<input type="file" id="mood-file" accept="image/*" style="display:none"></label>
        <button class="btn primary" id="mood-go">Analyze image</button>
      </div>
      <div class="field-label" style="margin-top:16px">Quick start — pick a rendered frame from this film</div>
      <div class="plate-grid" id="mood-pick-grid"></div>
    </div>`;
  document.getElementById('mood-file').onchange = async (e) => {
    const f = e.target.files[0]; if (!f) return;
    const b64 = await readFileAsB64(f);
    const up = await api('/api/v1/uploads', 'POST', { filename: f.name, data_b64: b64 });
    openImageToPromptModal(up.url);
  };
  document.getElementById('mood-go').onclick = () => openImageToPromptModal(document.getElementById('mood-url').value.trim());
  api(`/api/v1/projects/${S.projectId}/assets`).then(list => {
    const imgs = (list || []).filter(t => t.asset_path && !t.asset_path.endsWith('.mp4') && !t.asset_path.endsWith('.wav')).slice(0, 8);
    document.getElementById('mood-pick-grid').innerHTML = imgs.map(t => `<div class="plate-card" style="cursor:pointer" data-mpick="${esc(t.asset_path)}"><img src="${esc(mediaUrl(t.thumb_path || t.asset_path))}" loading="lazy"><div class="plate-foot"><span>${esc(t.label || t.kind)}</span></div></div>`).join('');
    document.querySelectorAll('[data-mpick]').forEach(el => { el.onclick = () => openImageToPromptModal(el.dataset.mpick); });
  });
}

async function renderLibraryTab(m) {
  const tab = window.__libTab || 'styles';
  m.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px">
      <div><h2 class="section-title">Reference Library</h2><div class="section-sub">Reusable styles, plates, character sheets, props and generated media across this film.</div></div>
      <div style="display:flex;gap:8px"><button class="btn" id="lib-ipt">${icon('spark', 13)} Image-to-Prompt</button><button class="btn primary" id="lib-upload">${icon('plus', 13)} Upload reference</button><input type="file" id="lib-file" accept="image/*" style="display:none"></div>
    </div>
    <div class="seg-control" style="margin-bottom:18px">
      ${[['styles', 'Styles'], ['plates', 'Plates'], ['chars', 'Character Sheets'], ['props', 'Props'], ['media', 'Generated Media']].map(([k, l]) => `<button class="seg-btn ${tab === k ? 'active' : ''}" data-libtab="${k}">${l}</button>`).join('')}
    </div>
    <div id="lib-content"></div>`;
  m.querySelectorAll('[data-libtab]').forEach(b => { b.onclick = () => { window.__libTab = b.dataset.libtab; renderLibraryTab(m); }; });
  document.getElementById('lib-ipt').onclick = () => openImageToPromptModal();
  document.getElementById('lib-upload').onclick = () => document.getElementById('lib-file').click();
  document.getElementById('lib-file').onchange = async (e) => {
    const f = e.target.files[0]; if (!f) return;
    const b64 = await readFileAsB64(f);
    await api('/api/v1/uploads', 'POST', { filename: f.name, data_b64: b64 });
    toast('Reference uploaded to library'); renderLibraryTab(m);
  };
  const c = document.getElementById('lib-content');
  if (tab === 'styles') {
    const styles = await api(`/api/v1/projects/${S.projectId}/styles`).catch(() => []);
    c.innerHTML = `<div class="card-grid">${STYLE_PRESETS.map(sp => `<div class="style-swatch-card"><div class="swatch-strip">${sp.colors.map(h => `<div style="background:${h}"></div>`).join('')}</div><b>${esc(sp.name)}</b><div class="muted" style="font-size:11px;margin:6px 0 10px">${esc(sp.prompt)}</div><button class="btn sm primary" data-lib-apply-preset="${esc(sp.name)}" data-sp-prompt="${esc(sp.prompt)}">Use style</button></div>`).join('')}${styles.map(s => `<div class="style-swatch-card"><b>${esc(s.name)}</b><div class="muted" style="font-size:11px;margin:6px 0 10px">${esc(s.prompt)}</div><button class="btn sm" data-lib-apply-st="${esc(s.id)}">Apply saved style</button></div>`).join('')}</div>`;
    c.querySelectorAll('[data-lib-apply-preset]').forEach(b => b.onclick = async () => {
      await api(`/api/v1/projects/${S.projectId}`, 'PATCH', { style_name: b.dataset.libApplyPreset, style_prompt: b.dataset.spPrompt });
      await refreshBundleLocal(); toast('Style applied to film');
    });
    c.querySelectorAll('[data-lib-apply-st]').forEach(b => b.onclick = async () => { await api(`/api/v1/styles/${b.dataset.libApplySt}/apply`, 'POST', {}); await refreshBundleLocal(); toast('Style applied'); });
  } else if (tab === 'plates') {
    let allPlates = [];
    for (const l of S.bundle.locations || []) {
      const r = await api(`/api/v1/locations/${l.id}/plates`).catch(() => ({ plates: [] }));
      (r.plates || []).forEach(p => allPlates.push({ ...p, locName: l.name }));
    }
    c.innerHTML = `<div class="plate-grid">${allPlates.map(p => `<div class="plate-card"><img src="${esc(mediaUrl(p.asset_path))}" loading="lazy"><div class="plate-foot"><span>${esc(p.locName)} · ${esc(p.label || p.angle_code)}</span><button class="btn sm ghost" data-lib-cv="${esc(p.asset_path)}" data-lib-t="${esc(p.label || p.angle_code)}">+ Canvas</button></div></div>`).join('')}</div>`;
    bindAddToCanvas(c);
  } else if (tab === 'chars') {
    c.innerHTML = `<div class="card-grid">${(S.bundle.characters || []).map(ch => `<div class="plate-card"><div class="prop-thumb" style="height:220px">${ch.sheet_path ? `<img src="${esc(mediaUrl(ch.sheet_path))}">` : ''}</div><div class="plate-foot"><span>${esc(ch.name)}</span><button class="btn sm ghost" data-lib-cv="${esc(ch.sheet_path)}" data-lib-t="${esc(ch.name)}">+ Canvas</button></div></div>`).join('')}</div>`;
    bindAddToCanvas(c);
  } else if (tab === 'props') {
    c.innerHTML = `<div class="card-grid">${(S.bundle.props || []).map(p => `<div class="plate-card"><div class="prop-thumb">${p.asset_path ? `<img src="${esc(mediaUrl(p.asset_path))}">` : ''}</div><div class="plate-foot"><span>${esc(p.name)}</span><button class="btn sm ghost" data-lib-cv="${esc(p.asset_path)}" data-lib-t="${esc(p.name)}">+ Canvas</button></div></div>`).join('')}</div>`;
    bindAddToCanvas(c);
  } else {
    const assets = await api(`/api/v1/projects/${S.projectId}/assets`).catch(() => []);
    c.innerHTML = `<div class="plate-grid">${assets.map(t => {
      const isV = (t.asset_path || '').endsWith('.mp4');
      return `<div class="plate-card">${isV ? `<video src="${esc(mediaUrl(t.asset_path))}" controls muted style="width:100%;aspect-ratio:2.39/1;background:#000"></video>` : `<img src="${esc(mediaUrl(t.thumb_path || t.asset_path))}" loading="lazy" style="cursor:zoom-in" data-lib-view="${esc(mediaUrl(t.asset_path))}">`}<div class="plate-foot"><span>${esc(t.label || t.kind)}</span><button class="btn sm ghost" data-lib-cv="${esc(t.thumb_path || t.asset_path)}" data-lib-t="${esc(t.label || 'Media')}">+ Canvas</button></div></div>`;
    }).join('')}</div>`;
    bindAddToCanvas(c);
    c.querySelectorAll('[data-lib-view]').forEach(im => im.onclick = () => openModal('Media preview', `<img src="${esc(im.dataset.libView)}" style="width:100%;border-radius:10px">`, '', 'wide'));
  }
}

function bindAddToCanvas(c) {
  c.querySelectorAll('[data-lib-cv]').forEach(b => {
    b.onclick = async () => {
      if (!S.activeSceneId) { toast('Select a scene first', true); return; }
      const cv = await api(`/api/v1/canvases/by-scene/${S.activeSceneId}`);
      await api(`/api/v1/canvases/${cv.canvas.id}/batch`, 'POST', { base_rev: -1, ops: [{ op: 'add', kind: 'image_ref', ref_id: b.dataset.libCv, title: b.dataset.libT, x: -100, y: -200, w: 360, h: 280 }] });
      toast(`Added "${b.dataset.libT}" to active scene canvas`);
    };
  });
}

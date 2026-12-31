import { api, esc, icon, toast, openModal, closeModal, mediaUrl } from './api.js';
import { S } from './state.js';
import { showExtMenu, showAnchoredMenu } from './ui_ext.js';
import { stageItemsModal, defaultModelId, modelOptionsHtml, ensureModelsLoaded } from './sb_stage.js';

function bundleChars() { return (S.bundle && S.bundle.characters) || []; }
function bundleLocs() { return (S.bundle && S.bundle.locations) || []; }
function bundleProps() { return (S.bundle && S.bundle.props) || []; }
function sceneRows() {
  if (S.sbScenes && S.sbScenes.length) return S.sbScenes;
  return (S.sceneTiles || []).map(t => t.row || t);
}

export function sceneIdForRefs() {
  const scenes = sceneRows();
  if (S.activeSceneId && scenes.some(s => s.id === S.activeSceneId)) return S.activeSceneId;
  return scenes.length ? scenes[0].id : '';
}

function activeSceneRow() {
  return sceneRows().find(s => s.id === S.activeSceneId) || null;
}

export function locationChipItems() {
  const locs = bundleLocs().map(l => ({ key: 'loc:' + l.id, type: 'loc', id: l.id, name: l.name, row: l }));
  const seenNames = new Set(locs.map(l => l.name.toLowerCase()));
  sceneRows().forEach(sc => {
    const nm = (sc.location_name || '').trim();
    if (nm && !seenNames.has(nm.toLowerCase())) {
      seenNames.add(nm.toLowerCase());
      locs.push({ key: 'locname:' + nm.toLowerCase(), type: 'loc', id: 'locname:' + nm, name: nm, row: null });
    }
  });
  const sc = activeSceneRow();
  if (sc && sc.location_name) {
    const ln = sc.location_name.toLowerCase();
    locs.sort((a, b) => {
      const am = a.name.toLowerCase() === ln ? 0 : 1;
      const bm = b.name.toLowerCase() === ln ? 0 : 1;
      return am - bm;
    });
  }
  return locs;
}

export function charChipItems(ctx) {
  const chars = bundleChars();
  const castSet = (ctx && ctx.castNames) || new Set();
  return chars.slice().sort((a, b) => {
    const an = castSet.has(a.name.toLowerCase()) ? 0 : 1;
    const bn = castSet.has(b.name.toLowerCase()) ? 0 : 1;
    return an - bn;
  }).map(c => ({ key: 'char:' + c.id, type: 'char', id: c.id, name: c.name, row: c }));
}

export function propChipItems() {
  return bundleProps().map(p => ({ key: 'prop:' + p.id, type: 'prop', id: p.id, name: p.name, row: p }));
}

function chipHtml(item, activeFilter) {
  const active = activeFilter && activeFilter.type === item.type && activeFilter.key === item.key;
  let media = '';
  if (item.type === 'char') {
    const imgPath = item.row.face_path || item.row.sheet_path;
    if (imgPath) media = `<img src="${esc(mediaUrl(imgPath))}" alt="" loading="lazy">`;
    else {
      const bg = item.row.color_hex || '#8a9386';
      const initials = item.name.split(/\s+/).slice(0, 2).map(w => w[0] || '').join('').toUpperCase();
      media = `<span class="sb-ent-dot" style="background:${esc(bg)}">${esc(initials)}</span>`;
    }
  } else if (item.type === 'loc') {
    media = `<span class="sb-ent-dot" style="background:${item.row ? '#e5e9ee' : '#f0efec'};color:#5c6570">${icon('map', 11)}</span>`;
  } else {
    if (item.row && item.row.asset_path) media = `<img src="${esc(mediaUrl(item.row.asset_path))}" alt="" loading="lazy">`;
    else media = `<span class="sb-ent-dot" style="background:#efeae2;color:#6b5e4b">${icon('layers', 11)}</span>`;
  }
  return `<span class="sb-ent-chip ${active ? 'active' : ''}" data-ent-key="${esc(item.key)}" data-ent-type="${esc(item.type)}" data-ent-id="${esc(item.id)}" data-ent-name="${esc(item.name)}" title="Click to filter storyboard by ${esc(item.name)} · right-click or ⋯ for actions">
    ${media}<span class="sb-ent-chip-name">${esc(item.name)}</span><button type="button" class="sb-ent-chip-more" data-ent-more="1" title="Entity actions">⋯</button>
  </span>`;
}

function barHtml(key, label, iconName, chips, activeFilter, collapsed, plusTitle) {
  const isCollapsed = collapsed && collapsed.has(key);
  return `<div class="sb-ent-col" data-ent-col="${key}">
    <div style="display:flex;align-items:center;gap:2px">
      <button type="button" class="sb-ent-hdr" data-ent-toggle="${key}" title="${isCollapsed ? 'Expand' : 'Collapse'} ${label} strip">
        ${icon(iconName, 13)}<span>${esc(label)}</span>
      </button>
      <button type="button" class="sb-ent-plus" data-ent-plus="${key}" title="${esc(plusTitle)}" aria-label="${esc(plusTitle)}">+</button>
    </div>
    <div class="sb-ent-chips" ${isCollapsed ? 'style="display:none"' : ''}>
      ${chips.length ? chips.map(c => chipHtml(c, activeFilter)).join('') : '<span class="sb-ent-nothing">Nothing yet</span>'}
    </div>
  </div>`;
}

export function renderEntityBarsHtml(ctx = {}) {
  const activeFilter = ctx.filter || null;
  const collapsed = ctx.collapsed || new Set();
  const chars = charChipItems(ctx);
  const locs = locationChipItems();
  const props = propChipItems();
  return `<div class="sb-ent-bars">
    ${barHtml('char', 'Characters', 'users', chars, activeFilter, collapsed, 'Add or filter characters')}
    ${barHtml('loc', 'Locations', 'map', locs, activeFilter, collapsed, 'Add or filter locations')}
    ${barHtml('prop', 'Props', 'layers', props, activeFilter, collapsed, 'Add or filter props')}
    <div style="display:flex;align-items:flex-start;justify-content:flex-end">
      <button type="button" class="sb-refs-btn" id="sb-make-refs-btn" title="Generate character turnaround sheets, clean location plates and prop sheets">${icon('spark', 14)} Make references</button>
    </div>
  </div>`;
}

async function refreshBundleSafe() {
  if (window.__appActions && window.__appActions.refreshBundle) {
    await window.__appActions.refreshBundle();
  } else if (S.projectId) {
    S.bundle = await api(`/api/v1/projects/${S.projectId}`);
  }
}

function openCreateCharacterModal(onDone) {
  openModal('New character', `
    <div class="field-label"><span>Name</span></div><input class="inp" id="sbc-name" style="width:100%" placeholder="e.g. Mara Voss">
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-top:4px">
      <div><label class="field-label"><span>Role tier</span></label><select class="sel" id="sbc-tier" style="width:100%"><option value="lead">Lead</option><option value="supporting" selected>Supporting</option><option value="minor">Minor</option><option value="background">Background</option></select></div>
      <div><label class="field-label"><span>Age</span></label><input class="inp" id="sbc-age" style="width:100%" placeholder="Optional"></div>
    </div>
    <label class="field-label"><span>Appearance</span></label><textarea class="txt" id="sbc-app" style="width:100%;min-height:56px" placeholder="Physical features, hair, build, distinguishing details…"></textarea>
    <label class="field-label"><span>Canonical block (prompt reference)</span></label><textarea class="txt" id="sbc-canon" style="width:100%;min-height:56px" placeholder="Concise repeatable description injected into prompts…"></textarea>
  `, `<button type="button" class="btn ghost" id="sbc-cancel">Cancel</button><button type="button" class="btn primary" id="sbc-save">Create character</button>`, 'light-modal sb-light-modal');
  document.getElementById('sbc-cancel').onclick = closeModal;
  document.getElementById('sbc-name').focus();
  document.getElementById('sbc-save').onclick = async () => {
    const name = document.getElementById('sbc-name').value.trim();
    if (!name) { toast('Character name is required', true); return; }
    try {
      await api(`/api/v1/projects/${S.projectId}/characters`, 'POST', {
        name, role_tier: document.getElementById('sbc-tier').value || 'supporting',
        age: document.getElementById('sbc-age').value.trim(), color_hex: '#6a7d63',
        appearance: document.getElementById('sbc-app').value.trim(),
        canonical_block: document.getElementById('sbc-canon').value.trim(),
      });
      closeModal();
      toast(`Character "${name}" created`);
      await refreshBundleSafe();
      if (onDone) onDone();
    } catch (e) { toast(e.message, true, 5000); }
  };
}

function openCreateLocationModal(onDone) {
  const sc = activeSceneRow();
  openModal('New location', `
    <label class="field-label"><span>Location name</span></label><input class="inp" id="sbl-name" style="width:100%" placeholder="BOARDROOM, FERRY CABIN…" value="${esc(sc && sc.location_name ? sc.location_name : '')}">
    <label class="field-label"><span>Interior / Exterior</span></label><select class="sel" id="sbl-kind" style="width:100%"><option value="INT" selected>INT — Interior</option><option value="EXT">EXT — Exterior</option></select>
    <label class="field-label"><span>Canonical visual block</span></label><textarea class="txt" id="sbl-canon" style="width:100%;min-height:70px" placeholder="Architecture, materials, lighting mood, palette…"></textarea>
  `, `<button type="button" class="btn ghost" id="sbl-cancel">Cancel</button><button type="button" class="btn primary" id="sbl-save">Create location</button>`, 'light-modal sb-light-modal');
  document.getElementById('sbl-cancel').onclick = closeModal;
  document.getElementById('sbl-save').onclick = async () => {
    const name = document.getElementById('sbl-name').value.trim();
    if (!name) { toast('Location name is required', true); return; }
    try {
      await api(`/api/v1/projects/${S.projectId}/locations`, 'POST', {
        name, kind: document.getElementById('sbl-kind').value || 'EXT',
        canonical_block: document.getElementById('sbl-canon').value.trim(), palette: '#2c4a52,#c98a3d',
      });
      closeModal();
      toast(`Location "${name}" created`);
      await refreshBundleSafe();
      if (onDone) onDone();
    } catch (e) { toast(e.message, true, 5000); }
  };
}

function openCreatePropModal(onDone) {
  openModal('New prop', `
    <label class="field-label"><span>Prop name</span></label><input class="inp" id="sbp-name" style="width:100%" placeholder="e.g. Brass ferry whistle">
    <label class="field-label"><span>Description</span></label><textarea class="txt" id="sbp-desc" style="width:100%;min-height:70px" placeholder="Materials, markings, wear, dimensions…"></textarea>
  `, `<button type="button" class="btn ghost" id="sbp-cancel">Cancel</button><button type="button" class="btn primary" id="sbp-save">Create prop</button>`, 'light-modal sb-light-modal');
  document.getElementById('sbp-cancel').onclick = closeModal;
  document.getElementById('sbp-save').onclick = async () => {
    const name = document.getElementById('sbp-name').value.trim();
    if (!name) { toast('Prop name is required', true); return; }
    try {
      await api(`/api/v1/projects/${S.projectId}/props`, 'POST', { name, description: document.getElementById('sbp-desc').value.trim() });
      closeModal();
      toast(`Prop "${name}" created`);
      await refreshBundleSafe();
      if (onDone) onDone();
    } catch (e) { toast(e.message, true, 5000); }
  };
}

function openBiblesTab(tab) {
  S.bibleTab = tab;
  if (window.__appActions && window.__appActions.switchTab) window.__appActions.switchTab('bibles');
}

function entityChipMenuItems(item, handlers) {
  const isActive = handlers.getFilter && handlers.getFilter() && handlers.getFilter().key === item.key;
  const items = [
    {
      label: isActive ? 'Clear filter' : `Filter storyboard by "${item.name}"`, icon: 'search',
      action: () => {
        if (handlers.onFilter) handlers.onFilter(isActive ? null : { type: item.type, key: item.key, id: item.id, name: item.name });
      },
    },
  ];
  const sceneId = sceneIdForRefs();
  const sc = activeSceneRow();
  const tod = sc && sc.time_of_day ? sc.time_of_day.toLowerCase().split(/\s+/)[0] : 'day';

  if (item.type === 'char') {
    items.push(
      { divider: true },
      { label: 'Make 3-view reference sheet', icon: 'image', action: () => stageItemsModal([{ kind: 'character_sheet', target_id: item.id, scene_id: sceneId, place_node: true }], `${item.name} — turnaround sheet`) },
      { label: 'Make face close-up reference', icon: 'image', action: () => stageItemsModal([{ kind: 'face_closeup', target_id: item.id, scene_id: sceneId, place_node: true }], `${item.name} — face close-up`) },
      { divider: true },
      { label: 'Open in Bibles', icon: 'users', action: () => openBiblesTab('cast') },
    );
  } else if (item.type === 'loc') {
    if (item.row) {
      items.push(
        { divider: true },
        { label: `Make clean plate (${tod})`, icon: 'image', action: () => stageItemsModal([{ kind: 'clean_plate', target_id: item.id, time_of_day: tod, scene_id: sceneId, place_node: true }], `${item.name} — clean plate`) },
        { label: 'Make plate angles (0° / 90° / 180° / 270°)', icon: 'compass', action: () => stageItemsModal([
          { kind: 'plate_angle', target_id: item.id, angle_deg: 0, angle_code: 'angle_0', time_of_day: tod, scene_id: sceneId, place_node: true },
          { kind: 'plate_angle', target_id: item.id, angle_deg: 90, angle_code: 'right_90', time_of_day: tod, scene_id: sceneId, place_node: true },
          { kind: 'plate_angle', target_id: item.id, angle_deg: 180, angle_code: 'back_180', time_of_day: tod, scene_id: sceneId, place_node: true },
          { kind: 'plate_angle', target_id: item.id, angle_deg: 270, angle_code: 'left_270', time_of_day: tod, scene_id: sceneId, place_node: true },
        ], `${item.name} — compass plates`) },
      );
    }
    items.push({ divider: true }, { label: 'Open in Bibles', icon: 'map', action: () => openBiblesTab('locations') });
  } else {
    items.push(
      { divider: true },
      { label: 'Make prop sheet', icon: 'image', action: () => stageItemsModal([{ kind: 'prop_sheet', target_id: item.id, prompt: item.row ? item.row.description || '' : '', scene_id: sceneId, place_node: true }], `${item.name} — prop sheet`) },
      { divider: true },
      { label: 'Open in Bibles', icon: 'layers', action: () => openBiblesTab('props') },
    );
  }
  return items;
}

function openEntityPlusMenu(anchorEl, key, handlers) {
  const onDone = () => { if (handlers.onEntitiesChanged) handlers.onEntitiesChanged(); };
  const filterBy = (type, id, name, k) => () => {
    if (handlers.onFilter) handlers.onFilter({ type, key: k, id, name });
  };
  let menu = [];
  if (key === 'char') {
    menu.push({ label: '+ New character…', icon: 'plus', action: () => openCreateCharacterModal(onDone) });
    const chars = charChipItems({ castNames: handlers.getCastNames ? handlers.getCastNames() : null });
    if (chars.length) {
      menu.push({ divider: true });
      chars.slice(0, 14).forEach(c => menu.push({ label: c.name, subtitle: c.row.role_tier || 'character', action: filterBy('char', c.id, c.name, c.key) }));
    }
  } else if (key === 'loc') {
    menu.push({ label: '+ New location…', icon: 'plus', action: () => openCreateLocationModal(onDone) });
    const locs = locationChipItems();
    if (locs.length) {
      menu.push({ divider: true });
      locs.slice(0, 14).forEach(l => menu.push({ label: l.name, subtitle: l.row ? (l.row.kind || 'location') : 'scene location', action: filterBy('loc', l.id, l.name, l.key) }));
    }
  } else {
    menu.push({ label: '+ New prop…', icon: 'plus', action: () => openCreatePropModal(onDone) });
    const props = propChipItems();
    if (props.length) {
      menu.push({ divider: true });
      props.slice(0, 14).forEach(p => menu.push({ label: p.name, action: filterBy('prop', p.id, p.name, p.key) }));
    }
  }
  showAnchoredMenu(anchorEl, menu, 'left');
}

function allChipItems(type) {
  if (type === 'char') return charChipItems();
  if (type === 'loc') return locationChipItems();
  return propChipItems();
}

export function bindEntityBars(root, handlers) {
  if (!root) return;
  root.querySelectorAll('[data-ent-toggle]').forEach(b => {
    b.addEventListener('click', () => { if (handlers.onToggleBar) handlers.onToggleBar(b.dataset.entToggle); });
  });
  root.querySelectorAll('[data-ent-plus]').forEach(b => {
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      openEntityPlusMenu(b, b.dataset.entPlus, handlers);
    });
  });
  const findItem = (el) => {
    const key = el.dataset.entKey;
    const type = el.dataset.entType;
    return allChipItems(type).find(x => x.key === key) || { key, type, id: el.dataset.entId, name: el.dataset.entName, row: null };
  };
  root.querySelectorAll('.sb-ent-chip').forEach(chip => {
    chip.addEventListener('click', (e) => {
      const item = findItem(chip);
      if (e.target.closest('[data-ent-more]')) {
        e.stopPropagation();
        showExtMenu(e.clientX, e.clientY, entityChipMenuItems(item, handlers));
        return;
      }
      const cur = handlers.getFilter ? handlers.getFilter() : null;
      if (handlers.onFilter) handlers.onFilter(cur && cur.key === item.key ? null : { type: item.type, key: item.key, id: item.id, name: item.name });
    });
    chip.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      const item = findItem(chip);
      showExtMenu(e.clientX, e.clientY, entityChipMenuItems(item, handlers));
    });
  });
  const mrBtn = root.querySelector('#sb-make-refs-btn');
  if (mrBtn) mrBtn.addEventListener('click', () => openMakeReferencesModal(handlers.onChanged || handlers.onEntitiesChanged));
}

function bestSheetModel(hasRefs) {
  const all = (S.models || []).filter(m => m && m.kind === 'frame');
  if (hasRefs) {
    const editPool = all.filter(m => m.available && m.provider !== 'local' && Number(m.max_identity_refs || 0) >= 1 && !String(m.id).startsWith('podwf_'));
    const pref = ['google-nano-banana-2-edit', 'nano-banana-pro-edit', 'seedream-v4-edit', 'qwen-image-edit-2511', 'minimax-h3-image', 'gpt-image-2.6-flare'];
    for (const id of pref) {
      const hit = editPool.find(m => m.id === id);
      if (hit) return { model: hit.id, provider: hit.provider };
    }
    if (editPool.length) return { model: editPool[0].id, provider: editPool[0].provider };
    const fb = defaultModelId('frame');
    const fm = all.find(m => m.id === fb) || all[0];
    return { model: fm ? fm.id : 'studio_concept', provider: fm ? fm.provider : 'local' };
  }
  const t2iPool = all.filter(m => m.available && m.provider !== 'local' && Number(m.max_identity_refs || 0) === 0);
  const prefT2i = ['black-forest-labs-flux-1-schnell', 'flux-1-schnell', 'seedream-v4-t2i', 'z-image-turbo', 'qwen-image-t2i', 'p-image-t2i'];
  for (const id of prefT2i) {
    const hit = t2iPool.find(m => m.id === id);
    if (hit) return { model: hit.id, provider: hit.provider };
  }
  if (t2iPool.length) return { model: t2iPool[0].id, provider: t2iPool[0].provider };
  const cloudAny = all.filter(m => m.available && m.provider !== 'local');
  if (cloudAny.length) {
    const defCloud = cloudAny.find(m => m.id === defaultModelId('frame'));
    if (defCloud) return { model: defCloud.id, provider: defCloud.provider };
    return { model: cloudAny[0].id, provider: cloudAny[0].provider };
  }
  const defId = defaultModelId('frame');
  const dm = all.find(m => m.id === defId);
  return { model: dm ? dm.id : 'studio_concept', provider: dm ? dm.provider : 'local' };
}

export async function openMakeReferencesModal(onDone) {
  await ensureModelsLoaded();
  const scenes = sceneRows();
  const defSceneId = sceneIdForRefs();
  const sc = activeSceneRow();
  let tod = sc && sc.time_of_day ? sc.time_of_day.toLowerCase() : 'day';
  if (!['day', 'night', 'dusk', 'dawn'].some(t => tod.includes(t))) tod = 'day';
  else tod = ['day', 'night', 'dusk', 'dawn'].find(t => tod.includes(t));

  const initialEditPick = bestSheetModel(true);
  let modelId = initialEditPick.model || defaultModelId('frame');
  let modelTouched = false;
  let anglePresets = new Set();
  const angleDefs = [
    { deg: 0, code: 'angle_0', label: '0°' },
    { deg: 90, code: 'right_90', label: '90°' },
    { deg: 180, code: 'back_180', label: '180°' },
    { deg: 270, code: 'left_270', label: '270°' },
  ];

  const manualPrompts = {};
  const checkedMap = {};

  const buildRows = () => {
    const rows = [];
    bundleChars().forEach(c => {
      const k1 = `cs:${c.id}`;
      const k2 = `fc:${c.id}`;
      if (!(k1 in checkedMap)) checkedMap[k1] = true;
      if (!(k2 in checkedMap)) checkedMap[k2] = !c.face_path;
      rows.push({ key: k1, group: 'Characters', kind: 'character_sheet', target_id: c.id, label: `${c.name} · 3-view turnaround`, hint: c.face_path ? 'Uses face ref' : 'Front / side / three-quarter', checked: checkedMap[k1], thumb: c.face_path || c.sheet_path || '', prompt: manualPrompts[k1] || '' });
      rows.push({ key: k2, group: 'Characters', kind: 'face_closeup', target_id: c.id, label: `${c.name} · face close-up`, hint: c.face_path ? 'Refines locked face' : 'Initial portrait (text)', checked: checkedMap[k2], thumb: c.face_path || '', prompt: manualPrompts[k2] || '' });
      const k3 = `ex:${c.id}`;
      if (!(k3 in checkedMap)) checkedMap[k3] = false;
      rows.push({ key: k3, group: 'Characters', kind: 'expression_sheet', target_id: c.id, label: `${c.name} · expression sheet`, hint: '6 emotion portraits grid', checked: checkedMap[k3], thumb: c.face_path || '', prompt: manualPrompts[k3] || '' });
    });
    bundleLocs().forEach(l => {
      const k0 = `cp:${l.id}`;
      if (!(k0 in checkedMap)) checkedMap[k0] = true;
      rows.push({ key: k0, group: 'Locations', kind: 'clean_plate', target_id: l.id, label: `${l.name} · master clean plate`, hint: tod, checked: checkedMap[k0], thumb: '', prompt: manualPrompts[k0] || '' });
      angleDefs.filter(a => anglePresets.has(a.deg)).forEach(a => {
        const ka = `pa:${l.id}:${a.deg}`;
        if (!(ka in checkedMap)) checkedMap[ka] = true;
        rows.push({ key: ka, group: 'Locations', kind: 'plate_angle', target_id: l.id, label: `${l.name} · ${a.label} plate`, hint: tod, angle_deg: a.deg, angle_code: a.code, time_of_day: tod, checked: checkedMap[ka], thumb: '', prompt: manualPrompts[ka] || '' });
      });
    });
    bundleProps().forEach(p => {
      const kp = `ps:${p.id}`;
      if (!(kp in checkedMap)) checkedMap[kp] = !p.asset_path;
      rows.push({ key: kp, group: 'Props', kind: 'prop_sheet', target_id: p.id, label: `${p.name} · prop sheet`, hint: 'Orthographic reference', checked: checkedMap[kp], thumb: p.asset_path || '', prompt: manualPrompts[kp] || '' });
    });
    return rows;
  };

  openModal('Make references', `
    <div class="muted" style="font-size:12px;line-height:1.5">Stage turnaround sheets, clean location plates and prop sheets as reference nodes on a scene canvas. Leave a prompt blank to use the built-in film reference spec.</div>
    <div id="sb-mr-smart-note" style="margin-top:10px;padding:8px 11px;border-radius:8px;background:#f4f7fb;border:1px solid #dde6f2;color:#334155;font-size:11.5px;line-height:1.45"></div>
    <div style="display:grid;grid-template-columns:1.25fr 1fr 0.8fr;gap:12px;margin-top:12px">
      <div><label class="field-label"><span>Frame model</span></label><select class="sel" id="sb-mr-model" style="width:100%">${modelOptionsHtml('frame', modelId)}</select></div>
      <div><label class="field-label"><span>Place on scene canvas</span></label><select class="sel" id="sb-mr-scene" style="width:100%">${scenes.map(s => `<option value="${esc(s.id)}" ${s.id === defSceneId ? 'selected' : ''}>Sc ${esc(String(s.scene_num || ''))} · ${esc((s.heading || s.location_name || '').slice(0, 42))}</option>`).join('')}</select></div>
      <div><label class="field-label"><span>Plate time of day</span></label><select class="sel" id="sb-mr-tod" style="width:100%">${['day', 'night', 'dusk', 'dawn'].map(t => `<option value="${t}" ${t === tod ? 'selected' : ''}>${t}</option>`).join('')}</select></div>
    </div>
    <div style="display:flex;align-items:center;gap:14px;flex-wrap:wrap;margin-top:12px;padding:9px 11px;background:#f7f6f4;border-radius:8px;border:1px solid #eceae6">
      <span style="font-size:12px;color:#555;font-weight:500">Add location azimuth angles:</span>
      ${angleDefs.map(a => `<label style="display:inline-flex;align-items:center;gap:5px;font-size:12px;cursor:pointer"><input type="checkbox" class="sb-check sb-mr-ang" value="${a.deg}"> ${a.label}</label>`).join('')}
    </div>
    <div class="sb-mr-list" id="sb-mr-list"></div>
  `, `
    <span id="sb-mr-cost" style="margin-right:auto;font-size:12.5px;color:#4d4b47"></span>
    <button type="button" class="btn ghost" id="sb-mr-cancel">Cancel</button>
    <button type="button" class="btn primary" id="sb-mr-go">Stage references</button>
  `, 'wide light-modal sb-light-modal');

  const root = document.getElementById('modal-root');
  const scope = root.querySelector('.modal') || root;
  const listEl = scope.querySelector('#sb-mr-list');

  const syncFromDom = () => {
    listEl.querySelectorAll('.sb-mr-row').forEach(rowEl => {
      const k = rowEl.dataset.mrKey;
      checkedMap[k] = rowEl.querySelector('.sb-mr-chk').checked;
      manualPrompts[k] = rowEl.querySelector('.sb-mr-prompt').value;
    });
  };

  const renderList = () => {
    const rows = buildRows();
    if (!rows.length) {
      listEl.innerHTML = `<div class="muted" style="padding:22px;text-align:center">No characters, locations or props yet — use the + buttons on the CHARACTERS / LOCATIONS / PROPS bars to add them first.</div>`;
    } else {
      let html = '', lastGroup = '';
      rows.forEach(r => {
        if (r.group !== lastGroup) {
          lastGroup = r.group;
          html += `<div class="sb-mr-group-lbl">${esc(r.group)}</div>`;
        }
        html += `<div class="sb-mr-row" data-mr-key="${esc(r.key)}">
          <input type="checkbox" class="sb-check sb-mr-chk" ${r.checked ? 'checked' : ''} style="margin-top:8px">
          ${r.thumb ? `<img class="sb-mr-thumb" src="${esc(mediaUrl(r.thumb))}" alt="" loading="lazy">` : `<div class="sb-mr-thumb" style="display:flex;align-items:center;justify-content:center;color:#8a8883">${icon(r.kind === 'prop_sheet' ? 'layers' : r.kind === 'clean_plate' || r.kind === 'plate_angle' ? 'map' : 'users', 16)}</div>`}
          <div style="flex:1;min-width:0">
            <div style="display:flex;justify-content:space-between;gap:8px;align-items:center">
              <span style="font-size:12px;font-weight:600">${esc(r.label)}</span>
              <span class="badge">${esc(r.hint || r.kind)}</span>
            </div>
            <input type="text" class="inp sb-mr-prompt" value="${esc(r.prompt)}" placeholder="Auto spec (${r.kind}) — type custom prompt to override" style="width:100%;font-size:11.5px;padding:5px 8px;margin-top:5px">
          </div>
        </div>`;
      });
      listEl.innerHTML = html;
    }
    listEl.querySelectorAll('.sb-mr-chk, .sb-mr-prompt').forEach(el => {
      el.addEventListener('change', updateCost);
      el.addEventListener('input', updateCost);
    });
    updateCost();
    updateSmartNote();
  };

  const updateSmartNote = () => {
    const el = scope.querySelector('#sb-mr-smart-note');
    if (!el) return;
    const editSel = bestSheetModel(true);
    const t2iSel = bestSheetModel(false);
    const editM = (S.models || []).find(x => x.id === editSel.model);
    const t2iM = (S.models || []).find(x => x.id === t2iSel.model);
    const hasFaces = bundleChars().some(c => c.face_path);
    const localOnly = !((S.models || []).some(m => m.kind === 'frame' && m.available && m.provider !== 'local'));
    if (localOnly) {
      el.textContent = 'Local concept painter draws generic shapes and ignores face refs. Add a cloud image API key in Settings for photoreal face-locked sheets.';
    } else if (modelTouched) {
      el.textContent = `Manual model override active — the selected model applies to every staged row. Default smart pairing uses ${(editM && editM.label) || editSel.model} with attached face refs and ${(t2iM && t2iM.label) || t2iSel.model} for text-only first faces.`;
    } else {
      el.textContent = hasFaces
        ? `Smart defaults: sheets & existing-face portraits attach the character's face ref and run on ${(editM && editM.label) || editSel.model}; first-time face close-ups without a face ref run text-to-image on ${(t2iM && t2iM.label) || t2iSel.model}.`
        : `Smart defaults: no saved face refs yet, so first face close-ups use ${(t2iM && t2iM.label) || t2iSel.model} from text and turnaround sheets run on ${(editM && editM.label) || editSel.model}. Once a face ref is set it auto-attaches.`;
    }
  };

  const updateCost = () => {
    syncFromDom();
    const m = (S.models || []).find(x => x.id === scope.querySelector('#sb-mr-model').value);
    const perMicros = m && m.provider !== 'local' ? Number(m.cost_usd_micros || (m.est_cost_cents || 0) * 10000) : 0;
    const n = buildRows().filter(r => checkedMap[r.key]).length;
    const totMicros = perMicros * n;
    const cEl = scope.querySelector('#sb-mr-cost');
    if (cEl) cEl.textContent = `${n} selected · est. ${totMicros > 0 ? '$' + (totMicros / 1000000).toFixed(totMicros % 10000 === 0 ? 2 : 4).replace(/0+$/, '').replace(/\.$/, '') : '$0 (local)'}`;
    const goBtn = scope.querySelector('#sb-mr-go');
    if (goBtn) { goBtn.disabled = n === 0; goBtn.textContent = n ? `Stage ${n} reference${n === 1 ? '' : 's'}` : 'Stage references'; }
  };

  scope.querySelectorAll('.sb-mr-ang').forEach(chk => {
    chk.addEventListener('change', () => {
      syncFromDom();
      const deg = Number(chk.value);
      if (chk.checked) anglePresets.add(deg); else anglePresets.delete(deg);
      renderList();
    });
  });
  scope.querySelector('#sb-mr-model').addEventListener('change', () => { modelTouched = true; updateCost(); updateSmartNote(); });
  scope.querySelector('#sb-mr-tod').addEventListener('change', (e) => {
    syncFromDom();
    tod = e.target.value;
    renderList();
  });
  scope.querySelector('#sb-mr-cancel').onclick = closeModal;
  scope.querySelector('#sb-mr-go').onclick = async () => {
    syncFromDom();
    const rows = buildRows().filter(r => checkedMap[r.key]);
    if (!rows.length) return;
    const chosenM = (S.models || []).find(x => x.id === scope.querySelector('#sb-mr-model').value);
    const sceneId = scope.querySelector('#sb-mr-scene').value || defSceneId;
    const items = rows.map(r => {
      const c = r.group === 'Characters' ? bundleChars().find(x => x.id === r.target_id) : null;
      const attachFace = !!(c && c.face_path && (r.kind === 'character_sheet' || r.kind === 'face_closeup' || r.kind === 'expression_sheet'));
      let m = chosenM;
      if (!modelTouched && r.group === 'Characters') {
        const pick = bestSheetModel(attachFace);
        m = (S.models || []).find(x => x.id === pick.model) || chosenM;
      }
      const it = {
        kind: r.kind, target_id: r.target_id, prompt: (manualPrompts[r.key] || '').trim(),
        shot_id: '', scene_id: sceneId, place_node: true,
        model: m ? m.id : 'studio_concept', provider: m ? m.provider : 'local',
        angle_deg: r.angle_deg || 0, angle_code: r.angle_code || '',
        time_of_day: (r.kind === 'clean_plate' || r.kind === 'plate_angle') ? tod : '',
      };
      if (attachFace) it.refs = [{ path: c.face_path, role: 'face', kind: 'image', label: `${c.name} (face)` }];
      return it;
    });
    closeModal();
    await stageItemsModal(items, 'Make references', { direct: true });
    if (onDone) onDone();
  };

  renderList();
}

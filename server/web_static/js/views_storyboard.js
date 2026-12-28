import { api, esc, icon, toast, openModal, closeModal, mediaUrl, SIZE_OPTS, ANGLE_OPTS, MOVE_OPTS, labelFrom, statusPill, statusSelectHtml, fmtDur, fmtTimecode, showCtxMenu } from './api.js';
import { S } from './state.js';

let sbSearch = '';
let sbActFilter = '';

export function mediaThumbForShot(sv, mode) {
  const m = mode || S.picMode;
  if (m === 'video') return mediaUrl(sv.video_asset || sv.frame_asset);
  if (m === 'sketch') return mediaUrl(sv.sketch_asset || sv.frame_asset);
  return mediaUrl(sv.frame_asset || sv.sketch_asset);
}

export async function stageItemsModal(items, title = 'Review staged generations') {
  if (!items || !items.length) { toast('Nothing to stage'); return; }
  try {
    const res = await api('/api/v1/generations/stage', 'POST', { project_id: S.projectId, items, chat_id: S.activeChatId || '' });
    if (res.approval_id) {
      const av = await api(`/api/v1/approvals/${res.approval_id}`);
      renderApprovalDecisionUI(av, title);
    } else {
      closeModal();
      toast(`Enqueued ${res.enqueued || items.length} generation(s) — running locally now`);
      if (window.__appActions) window.__appActions.triggerPoll();
    }
  } catch (e) { toast(e.message, true, 5000); }
}

export function renderApprovalDecisionUI(av, title = 'Approve generations') {
  const items = av.items || [];
  const rows = items.map((it, i) => {
    const frameModels = (S.models || []).filter(m => m.kind === 'frame' || it.kind === 'video' && m.kind === 'video');
    const models = frameModels.length ? frameModels : (S.models || []);
    const selOpts = models.map(m => `<option value="${esc(m.id)}" data-cost="${m.est_cost_cents}" ${m.id === it.model ? 'selected' : ''} ${!m.available && m.provider !== 'local' ? '' : ''}>${esc(m.label)}${m.available ? '' : ' (needs key)'} — $${(m.est_cost_cents / 100).toFixed(2)}</option>`).join('');
    return `<div class="appr-item" data-idx="${i}" style="flex-wrap:wrap;align-items:flex-start">
      <input type="checkbox" class="appr-chk" data-gid="${esc(it.gen_id)}" ${it.checked ? 'checked' : ''} style="margin-top:3px">
      <div style="flex:1;min-width:180px">
        <div style="font-weight:600;color:var(--text-0);font-size:12px">${esc(it.label || it.kind)}</div>
        <textarea class="txt appr-prompt" data-gid="${esc(it.gen_id)}" style="width:100%;min-height:42px;font-size:11px;margin-top:4px">${esc(it.prompt || '')}</textarea>
        <div style="display:flex;gap:8px;align-items:center;margin-top:4px">
          <select class="sel appr-model" data-gid="${esc(it.gen_id)}" data-kind="${esc(it.kind)}" style="flex:1;font-size:11px">${selOpts}</select>
          <span class="mono appr-cost" style="font-size:11px;color:var(--teal);min-width:48px;text-align:right">$${(it.est_cost_cents / 100).toFixed(2)}</span>
        </div>
      </div>
    </div>`;
  }).join('');
  openModal(title, `
    <div class="muted" style="font-size:12px;margin-bottom:10px">${items.length} item(s) staged. Unchecked items stay staged on the canvas — approve only what you want to run. Local Studio models cost $0.</div>
    <div style="max-height:54vh;overflow-y:auto;padding-right:4px">${rows}</div>
  `, `
    <span class="mono" id="appr-total" style="margin-right:auto;font-size:12px;color:var(--text-1)"></span>
    <button class="btn ghost" id="appr-skip-all">Skip all</button>
    <button class="btn primary" id="appr-run-sel">Run selected</button>
  `, 'wide');

  const recompute = () => {
    let tot = 0, n = 0;
    modalItemsState().forEach(it => { if (it.checked) { tot += it.cost; n++; } });
    const t = document.getElementById('appr-total');
    if (t) t.textContent = `${n} selected · est. total $${(tot / 100).toFixed(2)}`;
  };
  const modalItemsState = () => {
    const out = [];
    document.querySelectorAll('.appr-item').forEach(el => {
      const chk = el.querySelector('.appr-chk');
      const sel = el.querySelector('.appr-model');
      const opt = sel.options[sel.selectedIndex];
      const cost = opt ? parseInt(opt.dataset.cost || '0', 10) : 0;
      out.push({ checked: chk.checked, model: sel.value, cost });
    });
    return out;
  };
  document.querySelectorAll('.appr-model').forEach(sel => {
    sel.onchange = () => {
      const cost = parseInt(sel.options[sel.selectedIndex].dataset.cost || '0', 10);
      const itemEl = sel.closest('.appr-item');
      itemEl.querySelector('.appr-cost').textContent = '$' + (cost / 100).toFixed(2);
      recompute();
    };
  });
  document.querySelectorAll('.appr-chk').forEach(c => { c.onchange = recompute; });
  document.getElementById('appr-skip-all').onclick = async () => {
    try {
      await api(`/api/v1/approvals/${av.row.id}/decide`, 'POST', { skip_all: true });
      toast('Approval skipped — items remain staged');
      closeModal();
      if (window.__appActions) window.__appActions.triggerPoll();
    } catch (e) { toast(e.message, true); }
  };
  document.getElementById('appr-run-sel').onclick = async () => {
    const decisions = [];
    document.querySelectorAll('.appr-item').forEach(el => {
      const chk = el.querySelector('.appr-chk');
      const sel = el.querySelector('.appr-model');
      const ta = el.querySelector('.appr-prompt');
      decisions.push({ gen_id: chk.dataset.gid, checked: chk.checked, model: sel.value, prompt: ta.value });
    });
    try {
      await api(`/api/v1/approvals/${av.row.id}/decide`, 'POST', { decisions, skip_all: false });
      toast('Approved items started');
      closeModal();
      if (window.__appActions) window.__appActions.triggerPoll();
    } catch (e) { toast(e.message, true, 5000); }
  };
  recompute();
}

function sceneMap() {
  const m = {};
  (S.sbScenes || []).forEach(s => { m[s.id] = s; });
  return m;
}

function actMap() {
  const m = {};
  ((S.bundle && S.bundle.acts) || []).forEach(a => { m[a.row.id] = a.row; });
  return m;
}

function filteredShots() {
  return (S.sbShots || []).filter(sv => {
    const r = sv.row;
    if (sbActFilter && r.act_id !== sbActFilter) return false;
    if (S.activeActFilter && r.act_id !== S.activeActFilter) return false;
    if (S.statusFilter && r.status !== S.statusFilter) return false;
    if (sbSearch) {
      const q = sbSearch.toLowerCase();
      const txt = `${r.description} ${r.dialogue} ${r.sound} ${r.subject} ${r.action}`.toLowerCase();
      if (!txt.includes(q)) return false;
    }
    if (S.charFilter) {
      const ch = (S.bundle.characters || []).find(c => c.id === S.charFilter);
      if (ch) {
        const hay = `${r.description} ${r.dialogue} ${r.subject} ${r.action}`.toLowerCase();
        if (!hay.includes(ch.name.toLowerCase().split(' ')[0])) return false;
      }
    }
    if (S.locFilter) {
      const sc = sceneMap()[r.scene_id];
      if (sc && sc.location_name !== S.locFilter) return false;
    }
    return true;
  });
}

export async function loadStoryboardData() {
  const q = new URLSearchParams({ limit: '2000' });
  const page = await api(`/api/v1/projects/${S.projectId}/shots?${q}`);
  S.sbShots = page.items || page || [];
  const sp = await api(`/api/v1/projects/${S.projectId}/scenes?limit=1000`);
  S.sbScenes = (sp.items || []).map(t => t.row);
  S.sceneTiles = sp.items || S.sceneTiles;
  return S.sbShots;
}

export async function renderStoryboardView() {
  const host = document.getElementById('view');
  if (!S.sbShots || !S.sbShots.length && !S.sbLoadedOnce) {
    host.innerHTML = `<div class="empty-state"><span class="spinner"></span><div class="muted">Loading shot table…</div></div>`;
    try { await loadStoryboardData(); S.sbLoadedOnce = true; } catch (e) { host.innerHTML = `<div class="empty-state">Failed: ${esc(e.message)}</div>`; return; }
  } else if (!S.sbLoadedOnce) {
    await loadStoryboardData(); S.sbLoadedOnce = true;
  }
  drawStoryboard();
}

function drawStoryboard() {
  const host = document.getElementById('view');
  const acts = actMap();
  const scMap = sceneMap();
  const chars = (S.bundle && S.bundle.characters) || [];
  const filtered = filteredShots();
  const groups = {};
  filtered.forEach(sv => {
    const sc = sv.row.scene_id;
    (groups[sc] = groups[sc] || []).push(sv);
  });
  const scIds = Object.keys(groups).sort((a, b) => {
    const sa = scMap[a] || { ord: 0 }, sb = scMap[b] || { ord: 0 };
    return (sa.ord || 0) - (sb.ord || 0);
  });

  let bodyHtml = '';
  scIds.forEach(scId => {
    const sc = scMap[scId] || { heading: 'Scene', scene_num: 0 };
    const a = acts[sc.act_id] || {};
    const shots = groups[scId];
    bodyHtml += `
      <div class="sb-scene-group" data-scene="${esc(scId)}">
        <div class="sb-scene-head">
          <span class="sb-scene-num">${sc.scene_num || ''}</span>
          <span class="muted" style="font-size:10.5px;text-transform:uppercase;letter-spacing:.08em">${esc(a.title || a.name || '')}</span>
          <span class="sb-scene-heading">${esc(sc.heading || 'Scene')}</span>
          <span class="muted mono" style="font-size:11px">${shots.length} shots</span>
          <button class="btn ghost sm" data-sb-act="board" data-sid="${esc(scId)}">${icon('canvas', 12)} Open canvas</button>
          <button class="btn ghost sm" data-sb-act="plan" data-sid="${esc(scId)}">${icon('spark', 12)} Plan shots</button>
          <button class="btn ghost sm" data-sb-act="storyboard" data-sid="${esc(scId)}">${icon('image', 12)} Make storyboard</button>
          <button class="btn ghost sm" data-sb-act="add-shot" data-sid="${esc(scId)}">${icon('plus', 12)} Add shot</button>
          <button class="btn ghost sm" data-sb-act="auto-edit" data-sid="${esc(scId)}">${icon('film', 12)} Auto edit</button>
        </div>
        ${S.sbView === 'table' ? renderSceneTable(shots, sc) : renderSceneGallery(shots)}
      </div>`;
  });
  if (!bodyHtml) bodyHtml = `<div class="empty-state"><div class="empty-title">No shots match the current filter</div><div class="muted">Open a scene and click Plan shots, or ask the Director to plan coverage.</div></div>`;

  host.innerHTML = `
    <div class="sb-wrap">
      <div class="sb-toolbar">
        <div class="seg-control">
          <button class="seg-btn ${S.sbView === 'table' ? 'active' : ''}" id="sb-v-table">Table</button>
          <button class="seg-btn ${S.sbView === 'gallery' ? 'active' : ''}" id="sb-v-gallery">Gallery</button>
        </div>
        <div class="seg-control" title="Picture column source">
          ${['frame', 'sketch', 'video'].map(m => `<button class="seg-btn ${S.picMode === m ? 'active' : ''}" data-picmode="${m}">${m === 'frame' ? 'Frame' : m === 'sketch' ? 'Sketch' : 'Video'}</button>`).join('')}
        </div>
        <select class="scope-select" id="sb-act-sel">
          <option value="">All acts</option>
          ${((S.bundle && S.bundle.acts) || []).map(a => `<option value="${esc(a.row.id)}" ${sbActFilter === a.row.id ? 'selected' : ''}>${esc(a.row.title || a.row.name)}</option>`).join('')}
        </select>
        <input class="inp" id="sb-search" style="width:210px;padding:5px 10px" placeholder="Filter description, dialogue…" value="${esc(sbSearch)}">
        <button class="btn ghost sm ${S.charFilter ? 'active' : ''}" id="sb-char-chip">${icon('users', 12)} ${S.charFilter ? esc(((chars.find(c => c.id === S.charFilter)) || {}).name || 'Character') : 'Character filter'}</button>
        <div style="flex:1"></div>
        <span class="muted mono" style="font-size:11px">${filtered.length} / ${(S.sbShots || []).length} shots</span>
      </div>
      ${S.sbSelected.size ? `
        <div style="padding:8px 18px;background:var(--gold-soft);border-bottom:1px solid var(--gold-border);display:flex;align-items:center;gap:10px">
          <span style="color:var(--gold);font-weight:600;font-size:12px">${S.sbSelected.size} shots selected</span>
          <button class="btn sm primary" id="sb-bulk-board">Stage frames</button>
          <button class="btn sm" id="sb-bulk-status">Set status</button>
          <button class="btn sm ghost" id="sb-bulk-clear">Clear</button>
        </div>` : ''}
      <div class="sb-scroll" id="sb-scroll">${bodyHtml}</div>
    </div>`;

  document.getElementById('sb-v-table').onclick = () => { S.sbView = 'table'; drawStoryboard(); };
  document.getElementById('sb-v-gallery').onclick = () => { S.sbView = 'gallery'; drawStoryboard(); };
  document.querySelectorAll('[data-picmode]').forEach(b => { b.onclick = () => { S.picMode = b.dataset.picmode; drawStoryboard(); }; });
  document.getElementById('sb-act-sel').onchange = e => { sbActFilter = e.target.value; drawStoryboard(); };
  const si = document.getElementById('sb-search');
  si.oninput = () => {
    const pos = si.selectionStart;
    sbSearch = si.value;
    drawStoryboard();
    const nsi = document.getElementById('sb-search');
    nsi.focus(); nsi.setSelectionRange(pos, pos);
  };
  document.getElementById('sb-char-chip').onclick = (e) => {
    const items = [{ label: 'Clear character filter', action: () => { S.charFilter = ''; drawStoryboard(); } }, { divider: true }];
    chars.forEach(c => items.push({ label: c.name, action: () => { S.charFilter = c.id; drawStoryboard(); } }));
    showCtxMenu(e.clientX, e.clientY, items);
  };
  if (S.sbSelected.size) {
    document.getElementById('sb-bulk-clear').onclick = () => { S.sbSelected.clear(); drawStoryboard(); };
    document.getElementById('sb-bulk-board').onclick = () => {
      const items = [];
      (S.sbShots || []).forEach(sv => { if (S.sbSelected.has(sv.row.id)) items.push({ kind: 'frame', shot_id: sv.row.id, scene_id: sv.row.scene_id }); });
      S.sbSelected.clear();
      stageItemsModal(items, 'Stage storyboard frames');
    };
    document.getElementById('sb-bulk-status').onclick = (e) => {
      const ids = Array.from(S.sbSelected);
      showCtxMenu(e.clientX, e.clientY, ['todo', 'in_progress', 'needs_review', 'done'].map(st => ({
        label: labelFrom([['todo', 'To do'], ['in_progress', 'In progress'], ['needs_review', 'Needs review'], ['done', 'Done']], st),
        action: async () => {
          await api('/api/v1/shots/batch-status', 'POST', { shot_ids: ids, status: st });
          S.sbSelected.clear(); await loadStoryboardData(); drawStoryboard(); toast('Status updated');
        },
      })));
    };
  }

  host.querySelectorAll('[data-sb-act]').forEach(b => {
    b.onclick = () => handleSceneSbAction(b.dataset.sbAct, b.dataset.sid);
  });
  host.querySelectorAll('.sb-chk').forEach(c => {
    c.onchange = () => {
      if (c.checked) S.sbSelected.add(c.dataset.sid); else S.sbSelected.delete(c.dataset.sid);
      drawStoryboard();
    };
  });
  host.querySelectorAll('.sb-inline-sel, .sb-inline-input').forEach(el => {
    el.addEventListener('change', async () => {
      const id = el.dataset.shot;
      const field = el.dataset.field;
      const val = el.type === 'number' ? parseInt(el.value || '0', 10) : el.value;
      try {
        const updated = await api(`/api/v1/shots/${id}`, 'PATCH', { [field]: val });
        const found = S.sbShots.find(x => x.row.id === id);
        if (found) found.row = updated.row || updated;
        if (field === 'status' || field === 'size' || field === 'angle') drawStoryboard();
      } catch (e) { toast(e.message, true); }
    });
  });
  host.querySelectorAll('.sb-open-shot').forEach(el => {
    el.addEventListener('click', (ev) => {
      if (ev.target.closest('.sb-inline-sel,.sb-inline-input,input,button')) return;
      openShotDetailsModal(el.dataset.shot);
    });
  });
  host.querySelectorAll('.sb-thumb-click').forEach(el => {
    el.onclick = (ev) => { ev.stopPropagation(); openTakesModal(el.dataset.shot); };
  });
  host.querySelectorAll('.shot-num-handle').forEach(el => {
    el.onclick = (e) => {
      e.stopPropagation();
      openRowMenu(e.clientX, e.clientY, el.dataset.shot, el.dataset.sid);
    };
  });
}

function renderSceneTable(shots, sc) {
  const rows = shots.map(sv => {
    const r = sv.row;
    const pic = mediaThumbForShot(sv);
    return `<tr class="sb-row ${S.sbSelected.has(r.id) ? 'selected' : ''} sb-open-shot" data-shot="${esc(r.id)}" style="cursor:pointer">
      <td class="sb-cell" style="text-align:center"><span class="shot-num-handle" data-shot="${esc(r.id)}" data-sid="${esc(sc.id)}" title="Shot actions">#${r.shot_number}</span></td>
      <td class="sb-cell">
        <div class="sb-thumb sb-thumb-click" data-shot="${esc(r.id)}" style="width:128px;height:54px">
          ${pic ? `<img src="${esc(pic)}" style="width:100%;height:100%;object-fit:cover;border-radius:6px" loading="lazy">` : `<div class="sb-thumb-empty" style="width:100%;height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;font-size:10px">${icon('plus', 13)} Stage frame</div>`}
        </div>
      </td>
      <td class="sb-cell" style="width:31%">
        <div style="color:var(--text-0);line-height:1.4">${esc(r.description || r.subject || 'Shot')}</div>
        ${r.action ? `<div class="muted" style="font-size:11px;margin-top:3px">${esc(r.action)}</div>` : ''}
        <div style="display:flex;gap:5px;margin-top:5px;flex-wrap:wrap">
          ${r.focal_mm ? `<span class="badge">${r.focal_mm}mm</span>` : ''}
          ${sv.takes_count ? `<span class="badge teal">${sv.takes_count} takes</span>` : ''}
          ${r.video_asset ? `<span class="badge green">Motion</span>` : ''}
        </div>
      </td>
      <td class="sb-cell"><select class="sb-inline-sel" data-shot="${esc(r.id)}" data-field="size">${SIZE_OPTS.map(o => `<option value="${o[0]}" ${r.size === o[0] ? 'selected' : ''}>${o[1]}</option>`).join('')}</select></td>
      <td class="sb-cell">
        <select class="sb-inline-sel" data-shot="${esc(r.id)}" data-field="angle" style="margin-bottom:3px">${ANGLE_OPTS.map(o => `<option value="${o[0]}" ${r.angle === o[0] ? 'selected' : ''}>${o[1]}</option>`).join('')}</select>
        <div style="font-size:11px;color:var(--text-2)">${esc(labelFrom(MOVE_OPTS, r.move_kind))}</div>
      </td>
      <td class="sb-cell" style="font-size:11px;color:var(--text-1)">${esc(r.key_dir || 'Key')}<div style="color:var(--amber);font-family:var(--font-mono);margin-top:3px">${r.kelvin}K</div></td>
      <td class="sb-cell" style="font-size:11.5px;color:#d8d2c4">${r.dialogue ? `<span class="serif">“${esc(r.dialogue)}”</span>` : '<span class="muted">—</span>'}</td>
      <td class="sb-cell muted" style="font-size:11px">${esc(r.sound || 'ambience')}</td>
      <td class="sb-cell mono" style="font-size:11px">${fmtDur(r.duration_ms)}</td>
      <td class="sb-cell">${statusSelectHtml(r.status, `class="sb-inline-sel" data-shot="${esc(r.id)}" data-field="status"`)}</td>
    </tr>`;
  }).join('');
  return `<table class="sb-table">
    <colgroup><col style="width:38px"><col style="width:146px"><col><col style="width:118px"><col style="width:112px"><col style="width:112px"><col style="width:15%"><col style="width:12%"><col style="width:62px"><col style="width:112px"></colgroup>
    <thead><tr><th>#</th><th>Picture</th><th>Description</th><th>Shot size</th><th>Angle / Camera</th><th>Lighting</th><th>Dialogue</th><th>Sound</th><th>Length</th><th>Status</th></tr></thead>
    <tbody>${rows}</tbody></table>`;
}

function renderSceneGallery(shots) {
  return `<div class="sb-gallery">${shots.map(sv => {
    const r = sv.row;
    const pic = mediaThumbForShot(sv);
    return `<div class="sb-gcard sb-open-shot" data-shot="${esc(r.id)}" style="cursor:pointer">
      <div class="sb-thumb sb-thumb-click" data-shot="${esc(r.id)}" style="width:100%;aspect-ratio:2.39/1;border-radius:0">
        ${pic ? `<img src="${esc(pic)}" style="width:100%;height:100%;object-fit:cover" loading="lazy">` : `<div class="sb-thumb-empty" style="height:100%;display:flex;align-items:center;justify-content:center">+ Stage frame</div>`}
      </div>
      <div class="sb-gcard-body">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">
          <span class="mono" style="color:var(--gold);font-size:11px">#${r.shot_number} · ${labelFrom(SIZE_OPTS, r.size)}</span>
          ${statusPill(r.status)}
        </div>
        <div style="font-size:12.5px;color:var(--text-0);line-height:1.4">${esc(r.description || 'Shot')}</div>
        ${r.dialogue ? `<div class="serif muted" style="font-size:12px;margin-top:6px">“${esc(r.dialogue)}”</div>` : ''}
      </div>
    </div>`;
  }).join('')}</div>`;
}

async function handleSceneSbAction(act, sid) {
  try {
    if (act === 'board') { window.__appActions.openScene(sid); return; }
    if (act === 'add-shot') {
      const r = await api(`/api/v1/scenes/${sid}/shots`, 'POST', { description: 'New directed shot' });
      await loadStoryboardData(); drawStoryboard();
      if (r && r.id) openShotDetailsModal(r.id);
      return;
    }
    if (act === 'plan') {
      openPlanModal(sid);
      return;
    }
    if (act === 'storyboard') {
      const shots = await api(`/api/v1/scenes/${sid}/shots`);
      const items = (shots || []).map(s => ({ kind: 'frame', shot_id: (s.row || s).id, scene_id: sid }));
      await stageItemsModal(items, 'Make storyboard — scene frames');
      return;
    }
    if (act === 'auto-edit') {
      if (window.__appActions) window.__appActions.autoEditScene(sid);
    }
  } catch (e) { toast(e.message, true); }
}

export function openPlanModal(sid, onDone) {
  const scName = ((S.sbScenes || []).find(s => s.id === sid) || {}).heading || sid;
  openModal('Plan shots with AI Director', `
    <div class="muted" style="margin-bottom:12px;font-size:12.5px">${esc(scName)}</div>
    <label class="field-label"><span>Coverage density</span></label>
    <div class="preset-chips" id="plan-density">
      <button class="preset-chip" data-d="lean">Lean (essential)</button>
      <button class="preset-chip active" data-d="standard">Standard (film-literate)</button>
      <button class="preset-chip" data-d="rich">Rich (full coverage)</button>
    </div>
    <label class="field-label" style="margin-top:14px"><span>Shot table update</span></label>
    <select class="sel" id="plan-mode" style="width:100%"><option value="append">Add to existing shots</option><option value="replace">Replace planned shots</option></select>
    <label style="display:flex;align-items:center;gap:8px;margin-top:16px;font-size:12.5px;color:var(--text-1)"><input type="checkbox" id="plan-make-frames"> Also stage storyboard frames for the new shots</label>
    <div class="muted" style="font-size:11px;margin-top:8px">The planner reads script beats, dialogue and action, and stages master → coverage → insert shots with lens, angle, lighting and sound.</div>
  `, `<button class="btn ghost" id="plan-cancel">Cancel</button><button class="btn primary" id="plan-go">Plan shots</button>`);
  let density = 'standard';
  document.querySelectorAll('#plan-density .preset-chip').forEach(b => {
    b.onclick = () => { density = b.dataset.d; document.querySelectorAll('#plan-density .preset-chip').forEach(x => x.classList.toggle('active', x === b)); };
  });
  document.getElementById('plan-cancel').onclick = closeModal;
  document.getElementById('plan-go').onclick = async () => {
    try {
      const res = await api(`/api/v1/scenes/${sid}/plan-shots`, 'POST', { density, mode: document.getElementById('plan-mode').value, make_frames: document.getElementById('plan-make-frames').checked });
      closeModal();
      toast(`Planned ${res.shots ? res.shots.length : ''} shots`);
      await loadStoryboardData().catch(() => {});
      if (onDone) onDone(res); else drawStoryboard();
      if (res.approval_id) {
        const av = await api(`/api/v1/approvals/${res.approval_id}`);
        renderApprovalDecisionUI(av, 'Approve storyboard frames');
      }
      if (window.__appActions) window.__appActions.triggerPoll();
    } catch (e) { toast(e.message, true, 5000); }
  };
}

function openRowMenu(x, y, shotId, sceneId) {
  const shotsInSc = (S.sbShots || []).filter(s => s.row.scene_id === sceneId).map(s => s.row);
  showCtxMenu(x, y, [
    { label: 'Open shot details', hint: 'inspector', action: () => openShotDetailsModal(shotId) },
    { label: 'Takes & alternatives', hint: 'grid', action: () => openTakesModal(shotId) },
    { divider: true },
    { label: 'Insert shot above', action: async () => {
      const idx = shotsInSc.findIndex(s => s.id === shotId);
      const afterId = idx > 0 ? shotsInSc[idx - 1].id : '__start__';
      const prevShot = idx > 0 ? shotsInSc[idx - 1] : null;
      await insertShotNear(sceneId, afterId, prevShot, shotId);
    } },
    { label: 'Insert shot below', action: async () => { await insertShotNear(sceneId, shotId, shotsInSc.find(s => s.id === shotId), null); } },
    { divider: true },
    { label: 'Move to another scene…', action: () => openMoveShotModal(shotId) },
    { label: 'Delete shot', danger: true, action: async () => {
      if (!confirm('Delete this shot and unlink its takes?')) return;
      await api('/api/v1/shots/delete', 'POST', { ids: [shotId] });
      await loadStoryboardData(); drawStoryboard(); toast('Shot deleted');
    } },
  ]);
}

async function insertShotNear(sceneId, afterId, prevShot, _unused) {
  try {
    const base = prevShot || {};
    await api(`/api/v1/scenes/${sceneId}/shots`, 'POST', {
      description: base.description || 'Inserted shot', size: base.size || 'medium',
      angle: base.angle || 'eye_level', focal_mm: base.focal_mm || 35, duration_ms: 3500,
      after_shot_id: afterId === '__start__' ? '' : afterId,
    });
    await loadStoryboardData(); drawStoryboard(); toast('Shot inserted');
  } catch (e) { toast(e.message, true); }
}

function openMoveShotModal(shotId) {
  const opts = (S.sbScenes || []).map(sc => `<option value="${esc(sc.id)}">Sc ${sc.scene_num} — ${esc(sc.heading)}</option>`).join('');
  openModal('Move shot to scene', `<select class="sel" id="move-sc-sel" style="width:100%">${opts}</select>`,
    `<button class="btn ghost" onclick="document.getElementById('modal-root').innerHTML=''">Cancel</button><button class="btn primary" id="move-sc-ok">Move shot</button>`);
  document.getElementById('move-sc-ok').onclick = async () => {
    const target = document.getElementById('move-sc-sel').value;
    try {
      await api('/api/v1/shots/move-to-scene', 'POST', { shot_ids: [shotId], scene_id: target, after_shot_id: '' });
      closeModal(); await loadStoryboardData(); drawStoryboard(); toast('Shot moved');
    } catch (e) { toast(e.message, true); }
  };
}

export async function openShotDetailsModal(shotId) {
  let sv = (S.sbShots || []).find(x => x.row.id === shotId);
  if (!sv) { sv = await api(`/api/v1/shots/${shotId}`); }
  const r = sv.row;
  const sc = (S.sbScenes || []).find(s => s.id === r.scene_id) || { heading: '' };
  openModal(`Shot #${r.shot_number} — ${sc.heading}`, `
    <div style="display:grid;grid-template-columns:1.25fr 1fr;gap:20px">
      <div>
        <div id="sd-media-box" style="background:#05070b;border-radius:10px;overflow:hidden;border:1px solid var(--line-strong);aspect-ratio:2.39/1;display:flex;align-items:center;justify-content:center">
          ${sv.frame_asset ? `<img src="${esc(mediaUrl(sv.frame_asset))}" style="width:100%;height:100%;object-fit:contain">` : `<div class="muted">No frame yet</div>`}
        </div>
        <div style="display:flex;gap:7px;margin-top:10px;flex-wrap:wrap">
          <button class="btn sm primary" id="sd-gen-frame">${icon('image', 12)} Render frame</button>
          <button class="btn sm" id="sd-gen-video">${icon('film', 12)} Animate to video</button>
          <button class="btn sm ghost" id="sd-takes">All takes (${sv.takes_count})</button>
          <button class="btn sm ghost" id="sd-prompt-prev">Prompt preview</button>
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:14px">
          <div><label class="field-label">Status</label>${statusSelectHtml(r.status, 'class="sel" id="sd-status" style="width:100%"')}</div>
          <div><label class="field-label">Duration (ms)</label><input type="number" class="inp" id="sd-dur" value="${r.duration_ms}" style="width:100%"></div>
          <div><label class="field-label">Shot size</label><select class="sel" id="sd-size" style="width:100%">${SIZE_OPTS.map(o => `<option value="${o[0]}" ${r.size === o[0] ? 'selected' : ''}>${o[1]}</option>`).join('')}</select></div>
          <div><label class="field-label">Angle</label><select class="sel" id="sd-angle" style="width:100%">${ANGLE_OPTS.map(o => `<option value="${o[0]}" ${r.angle === o[0] ? 'selected' : ''}>${o[1]}</option>`).join('')}</select></div>
          <div><label class="field-label">Camera move</label><select class="sel" id="sd-move" style="width:100%">${MOVE_OPTS.map(o => `<option value="${o[0]}" ${r.move_kind === o[0] ? 'selected' : ''}>${o[1]}</option>`).join('')}</select></div>
          <div><label class="field-label">Focal length (mm)</label><input type="number" class="inp" id="sd-focal" value="${r.focal_mm}" style="width:100%"></div>
          <div><label class="field-label">Color temp (K)</label><input type="number" class="inp" id="sd-kelvin" value="${r.kelvin}" style="width:100%"></div>
          <div><label class="field-label">Key direction</label><input class="inp" id="sd-keydir" value="${esc(r.key_dir)}" style="width:100%"></div>
        </div>
      </div>
      <div>
        <label class="field-label"><span>Description</span></label>
        <textarea class="txt" id="sd-desc" style="width:100%">${esc(r.description)}</textarea>
        <label class="field-label"><span>Action (motion prompt basis)</span></label>
        <textarea class="txt" id="sd-action" style="width:100%;min-height:54px">${esc(r.action)}</textarea>
        <label class="field-label"><span>Dialogue</span></label>
        <textarea class="txt" id="sd-dlg" style="width:100%;min-height:48px">${esc(r.dialogue)}</textarea>
        <label class="field-label"><span>Sound design</span></label>
        <input class="inp" id="sd-sound" value="${esc(r.sound)}" style="width:100%">
        <label class="field-label"><span>Prompt override</span></label>
        <textarea class="txt" id="sd-pov" style="width:100%;min-height:54px" placeholder="Leave blank to use compiled prompt">${esc(r.prompt_override)}</textarea>
        <div class="prompt-box" style="margin-top:12px;font-size:11px">${esc(sv.prompt_preview || '')}</div>
      </div>
    </div>
  `, `<button class="btn ghost" id="sd-close">Close</button><button class="btn primary" id="sd-save">Save changes</button>`, 'xl');
  document.getElementById('sd-close').onclick = closeModal;
  document.getElementById('sd-takes').onclick = () => openTakesModal(shotId);
  document.getElementById('sd-prompt-prev').onclick = async () => {
    const res = await api('/api/v1/prompt-preview', 'POST', { subject: document.getElementById('sd-desc').value, action: document.getElementById('sd-action').value, size: document.getElementById('sd-size').value, angle: document.getElementById('sd-angle').value, focal_mm: parseInt(document.getElementById('sd-focal').value, 10), kelvin: parseInt(document.getElementById('sd-kelvin').value, 10), style: S.bundle.project.style_prompt || 'noir' });
    openModal('Compiled prompt preview', `<div class="prompt-box" style="font-size:13px;line-height:1.6">${esc(res.prompt || res.image_prompt || JSON.stringify(res))}</div>`, '', 'wide');
  };
  document.getElementById('sd-gen-frame').onclick = async () => {
    closeModal();
    await stageItemsModal([{ kind: 'frame', shot_id: shotId, scene_id: r.scene_id, place_node: true }], 'Generate shot frame');
  };
  document.getElementById('sd-gen-video').onclick = async () => {
    closeModal();
    await stageItemsModal([{ kind: 'video', shot_id: shotId, scene_id: r.scene_id, place_node: true }], 'Generate motion clip');
  };
  document.getElementById('sd-save').onclick = async () => {
    const patch = {
      description: document.getElementById('sd-desc').value, action: document.getElementById('sd-action').value,
      dialogue: document.getElementById('sd-dlg').value, sound: document.getElementById('sd-sound').value,
      prompt_override: document.getElementById('sd-pov').value, status: document.getElementById('sd-status').value,
      size: document.getElementById('sd-size').value, angle: document.getElementById('sd-angle').value,
      move_kind: document.getElementById('sd-move').value,
      focal_mm: parseInt(document.getElementById('sd-focal').value || '35', 10),
      kelvin: parseInt(document.getElementById('sd-kelvin').value || '3200', 10),
      key_dir: document.getElementById('sd-keydir').value,
      duration_ms: parseInt(document.getElementById('sd-dur').value || '4000', 10),
    };
    try {
      await api(`/api/v1/shots/${shotId}`, 'PATCH', patch);
      closeModal();
      S.sbLoadedOnce = false;
      await renderStoryboardView();
      toast('Shot saved');
    } catch (e) { toast(e.message, true); }
  };
}

export async function openTakesModal(shotId, focusKind = '') {
  let takes = await api(`/api/v1/shots/${shotId}/takes`);
  let sv = (S.sbShots || []).find(x => x.row.id === shotId);
  if (!sv) sv = await api(`/api/v1/shots/${shotId}`);
  const r = sv.row;
  let compareIds = [];
  const renderGrid = (kindFilter) => {
    const list = takes.filter(t => !kindFilter || t.kind === kindFilter);
    const cards = list.map(t => {
      const isVid = t.kind === 'video' || (t.asset_path || '').endsWith('.mp4');
      const inUse = (kindFilter === 'video' || (!kindFilter && t.kind === 'video')) ? r.video_take_id === t.id : (t.kind === 'sketch' ? r.sketch_take_id === t.id : r.frame_take_id === t.id);
      return `<div class="take-card ${inUse ? 'in-use' : ''}" style="display:flex;flex-direction:column">
        <div style="position:relative;cursor:pointer" data-play-take="${esc(t.id)}" data-asset="${esc(mediaUrl(t.asset_path))}" data-kind="${esc(t.kind)}">
          ${t.thumb_path ? `<img src="${esc(mediaUrl(t.thumb_path))}" loading="lazy">` : `<div style="aspect-ratio:2.39/1;display:flex;align-items:center;justify-content:center;background:var(--bg-3)">${esc(t.status)}</div>`}
          ${isVid && t.status === 'succeeded' ? `<div style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center"><span style="background:rgba(0,0,0,.55);border-radius:50%;padding:8px 10px;color:#fff">${icon('play', 18)}</span></div>` : ''}
          ${t.status !== 'succeeded' ? `<div class="badge gold" style="position:absolute;top:7px;left:7px">${esc(t.status)}</div>` : ''}
          ${inUse ? `<div class="badge green" style="position:absolute;top:7px;right:7px">In cut</div>` : ''}
        </div>
        <div style="padding:8px 9px;font-size:10.5px;color:var(--text-2);flex:1">
          <div style="color:var(--text-0);font-weight:500">${esc(t.label || t.kind)} · ${esc(t.model || '')}</div>
          <div class="mono" style="margin-top:3px">seed ${t.seed} · ${t.duration_ms || 0}ms · $${((t.cost_cents || 0) / 100).toFixed(2)}</div>
        </div>
        <div style="padding:7px 8px;border-top:1px solid var(--line);display:flex;gap:5px;flex-wrap:wrap">
          ${t.status === 'succeeded' ? `<button class="btn sm primary" data-use-take="${esc(t.id)}" data-tkind="${esc(t.kind)}">Use this take</button>` : ''}
          ${t.status === 'succeeded' && t.kind !== 'video' ? `<button class="btn sm" data-anim-take="${esc(t.id)}">Animate</button>` : ''}
          ${t.status === 'succeeded' ? `<button class="btn sm ghost" data-cmp-take="${esc(t.id)}" title="Compare side-by-side">A/B</button>` : ''}
          <button class="btn sm ghost" data-del-take="${esc(t.id)}" style="margin-left:auto;color:var(--red)">×</button>
        </div>
      </div>`;
    }).join('');
    return cards || `<div class="muted" style="padding:24px;text-align:center">No ${esc(kindFilter || '')} takes yet.</div>`;
  };

  openModal(`Takes — Shot #${r.shot_number}`, `
    <div style="display:flex;gap:6px;align-items:center;margin-bottom:14px;flex-wrap:wrap">
      <div class="seg-control" id="takes-filter">
        <button class="seg-btn active" data-tk="">All</button>
        <button class="seg-btn" data-tk="frame">Frames</button>
        <button class="seg-btn" data-tk="video">Video</button>
        <button class="seg-btn" data-tk="sketch">Sketches</button>
      </div>
      <div style="flex:1"></div>
      <button class="btn sm" id="tk-new-frame">+ New frame take</button>
      <button class="btn sm" id="tk-new-video">+ New video take</button>
    </div>
    <div id="tk-grid" class="takes-grid" style="grid-template-columns:repeat(3,1fr)"></div>
    <div id="tk-player" style="margin-top:14px"></div>
    <div id="tk-compare" style="margin-top:14px"></div>
  `, `<button class="btn ghost" id="tk-close">Close</button>`, 'xl');

  const drawGrid = (kf = '') => {
    document.getElementById('tk-grid').innerHTML = renderGrid(kf);
    document.querySelectorAll('#tk-grid [data-use-take]').forEach(b => {
      b.onclick = async () => {
        const t = takes.find(x => x.id === b.dataset.useTake);
        try {
          const kind = b.dataset.tkind === 'video' ? 'video' : b.dataset.tkind === 'sketch' ? 'sketch' : 'frame';
          await api(`/api/v1/shots/${shotId}/select-take`, 'POST', { kind, take_id: t.id });
          toast('Take placed in cut');
          closeModal();
          S.sbLoadedOnce = false;
          if (S.tab === 'storyboard') await renderStoryboardView();
          if (window.__appActions) window.__appActions.refreshCurrentView(true);
        } catch (e) { toast(e.message, true); }
      };
    });
    document.querySelectorAll('#tk-grid [data-anim-take]').forEach(b => {
      b.onclick = async () => {
        closeModal();
        await stageItemsModal([{ kind: 'video', shot_id: shotId, scene_id: r.scene_id, prompt: '', place_node: true }], 'Animate frame');
      };
    });
    document.querySelectorAll('#tk-grid [data-del-take]').forEach(b => {
      b.onclick = async () => {
        if (!confirm('Delete this take?')) return;
        try {
          await api(`/api/v1/takes/${b.dataset.delTake}`, 'DELETE');
          takes = takes.filter(t => t.id !== b.dataset.delTake);
          drawGrid(kf);
        } catch (e) { toast(e.message, true); }
      };
    });
    document.querySelectorAll('#tk-grid [data-cmp-take]').forEach(b => {
      b.onclick = () => {
        if (compareIds.includes(b.dataset.cmpTake)) compareIds = compareIds.filter(x => x !== b.dataset.cmpTake);
        else { compareIds.push(b.dataset.cmpTake); if (compareIds.length > 2) compareIds.shift(); }
        const chosen = compareIds.map(id => takes.find(t => t.id === id)).filter(Boolean);
        document.getElementById('tk-compare').innerHTML = chosen.length === 2 ? `
          <div style="font-weight:600;font-size:12px;color:var(--gold);margin-bottom:8px">A / B Compare</div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">${chosen.map((t, i) => `
            <div style="border:1px solid var(--line-strong);border-radius:9px;overflow:hidden">
              <div style="padding:6px 10px;background:var(--bg-3);font-size:11px;color:var(--text-0)">${i === 0 ? 'A' : 'B'} — ${esc(t.label || t.id)} · seed ${t.seed}</div>
              ${t.kind === 'video' || (t.asset_path || '').endsWith('.mp4') ? `<video src="${esc(mediaUrl(t.asset_path))}" controls loop style="width:100%"></video>` : `<img src="${esc(mediaUrl(t.asset_path))}" style="width:100%;display:block">`}
            </div>`).join('')}</div>` : `<div class="muted" style="font-size:11px;margin-top:4px">${chosen.length}/2 selected for comparison</div>`;
      };
    });
    document.querySelectorAll('#tk-grid [data-play-take]').forEach(b => {
      b.onclick = () => {
        if (b.dataset.kind !== 'video' && !b.dataset.asset.endsWith('.mp4')) return;
        document.getElementById('tk-player').innerHTML = `<video src="${esc(b.dataset.asset)}" controls autoplay loop style="width:100%;max-height:420px;border-radius:10px;background:#000"></video>`;
        window.__stopModalMedia = () => { const v = document.querySelector('#tk-player video'); if (v) v.pause(); };
      };
    });
  };
  drawGrid(focusKind || '');
  document.querySelectorAll('#takes-filter .seg-btn').forEach(b => {
    b.onclick = () => {
      document.querySelectorAll('#takes-filter .seg-btn').forEach(x => x.classList.toggle('active', x === b));
      drawGrid(b.dataset.tk);
    };
  });
  document.getElementById('tk-close').onclick = closeModal;
  document.getElementById('tk-new-frame').onclick = async () => {
    closeModal();
    await stageItemsModal([{ kind: 'frame', shot_id: shotId, scene_id: r.scene_id }], 'New frame take');
  };
  document.getElementById('tk-new-video').onclick = async () => {
    closeModal();
    await stageItemsModal([{ kind: 'video', shot_id: shotId, scene_id: r.scene_id }], 'New motion take');
  };
}

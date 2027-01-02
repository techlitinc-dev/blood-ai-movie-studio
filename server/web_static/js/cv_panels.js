import { api, esc, icon, toast, mediaUrl, SIZE_OPTS, ANGLE_OPTS, MOVE_OPTS, labelFrom, fmtDur, STATUS_META } from './api.js';
import { S } from './state.js';
import { showExtMenu, showAnchoredMenu, closeExtMenus } from './ui_ext.js';
import {
  CV, VALID_ROLES, ROLE_LABELS, PRESET_COLORS, nodeColor, takeForNode, genForNode, nodePrompt,
  modelLabel, modelOptionsHtml, modelInfo, modelsForKind, pickModel, ASPECT_LIST, ASPECT_DIMS,
  getRatio, setRatioPref, costLabel, nodeDisplayTitle, entityInfo, runBatchAndSync, runBatch,
  stageItems, runGenById, retryNodeGen, extractFrameFromNode, undoCanvasLocal, toastWithUndo,
  openColorRowAt, worldToScreen, isGeomLocked, nodeDims, getPrefs, setPref, genExactCostLabel, ratioDimsForResolution, isCanvasSurfaceTab,
} from './cv_util.js';
import { estimateModelCostMicros, formatUsdMicros, formatMoneyMicros, videoDurationsFor, videoDurationLabel } from './cv_image_studio.js';
import { scheduleNoteSave } from './cv_nodes.js';
import { refinePromptModal, autoRefineImagePrompt, inlineRefineBarHtml, ensureH3ImageTermsAccepted, ensurePodTermsForModel } from './prompt_refine_ui.js';
import { readGuideParams, getGuideDef, guideTextForJs } from './guide_nodes_ui.js';
function escAttr(v) { return esc(v); }

const COPY_IC = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>`;

function inspTabsValid(t) {
  if (t === 'shot' || t === 'refs' || t === 'info' || t === 'direction') return t;
  return 'direction';
}

function roleOptionsHtml(cur) {
  return VALID_ROLES.map(r => `<option value="${r}" ${r === cur ? 'selected' : ''}>${esc(ROLE_LABELS[r] || r)}</option>`).join('');
}

function miniThumb(n) {
  if (!n) return `<span class="cv-ref-ic">?</span>`;
  const src = (n.kind === 'character_card' || n.kind === 'location_card' || n.kind === 'prop_card') && entityInfo(n) ? entityInfo(n).img
    : ((takeForNode(n) && (takeForNode(n).thumb_path || takeForNode(n).asset_path)) ? mediaUrl(takeForNode(n).thumb_path || takeForNode(n).asset_path) : '');
  if (src && /\.(jpe?g|png|webp|gif)(\?|$)|\/media\//i.test(src)) return `<img src="${esc(src)}" class="cv-ref-thumb" alt="" />`;
  return `<span class="cv-ref-ic">${icon(n.kind === 'text_note' ? 'type' : n.kind === 'section' ? 'panel' : 'frame', 13)}</span>`;
}

export function syncInspectorVisibility() {
  const el = document.getElementById('cv-inspector');
  document.body.classList.toggle('insp-open', !!(isCanvasSurfaceTab() && S.inspectorOpen));
  const tgl1 = document.getElementById('cv-insp-toggle');
  if (tgl1) tgl1.classList.toggle('cv-active', !!S.inspectorOpen);
  const tgl2 = document.getElementById('cv-rail-insp');
  if (tgl2) tgl2.classList.toggle('active', !!S.inspectorOpen);
  if (!el) return;
  el.style.display = S.inspectorOpen ? 'flex' : 'none';
}

export function toggleInspector(force) {
  S.inspectorOpen = typeof force === 'boolean' ? force : !S.inspectorOpen;
  if (S.inspectorOpen && !inspTabsValid(S.inspTab)) S.inspTab = 'direction';
  S.inspTab = inspTabsValid(S.inspTab);
  syncInspectorVisibility();
  renderInspector({ force: true });
  if (CV.hooks.applyCamera) CV.hooks.applyCamera();
  if (CV.hooks.drawMinimap) CV.hooks.drawMinimap();
}

let lastInspRenderNodeId = '';

export function renderInspector(opts = {}) {
  syncInspectorVisibility();
  const box = document.getElementById('cv-inspector');
  if (!box || !S.inspectorOpen) return;
  const body = document.getElementById('cv-insp-body');
  const selIds = Array.from(S.canvasSel);
  const n = selIds.length ? CV.nodes.get(selIds[0]) : null;
  if ((n ? n.id : '') !== lastInspRenderNodeId) {
    lastInspRenderNodeId = n ? n.id : '';
    if (n && n.kind === 'shot_card') S.inspTab = 'shot';
    else if (S.inspTab === 'shot') S.inspTab = 'direction';
  }
  if (S.inspTab === 'shot' && (!n || n.kind !== 'shot_card')) S.inspTab = 'direction';
  if (body && !opts.force) {
    const ae = document.activeElement;
    if (ae && body.contains(ae) && (ae.tagName === 'TEXTAREA' || ae.tagName === 'INPUT')) return;
  }
  S.inspTab = inspTabsValid(S.inspTab);
  const t = n ? takeForNode(n) : null;
  const g = n ? genForNode(n) : null;
  const inspSv = n && n.kind === 'shot_card' ? CV.shots.get(n.ref_id) : null;
  const inspSr = inspSv ? (inspSv.row || inspSv) : null;
  const sig = JSON.stringify([
    selIds.join(','), S.inspTab, n ? n.kind : '', n ? n.title : '', n ? n.ref_id : '',
    n ? Math.round(n.x) : 0, n ? Math.round(n.y) : 0, n ? Math.round(n.w) : 0, n ? Math.round(n.h) : 0, n ? n.locked : 0,
    n ? nodeColor(n.id) : '', n ? nodePrompt(n) : '',
    t ? [t.status, t.model, t.error, t.seed, t.width, t.height] : '', g ? [g.id, g.status, g.prompt, g.model, g.negative_prompt, g.width, g.height, g.seed, g.est_cost_cents] : '',
    n ? edgesForNode(n.id).map(e => e.id + ':' + e.role).join('|') : '',
    n && S.inspTab === 'refs' ? CV.allNodes.length : 0,
    inspSr ? [inspSr.rev, inspSr.status, inspSr.size, inspSr.angle, inspSr.focal_mm, inspSr.move_kind, inspSr.duration_ms, inspSr.key_dir, inspSr.kelvin, inspSr.subject, inspSr.action, inspSr.description, inspSr.prompt_override, inspSr.lock_frame, inspSr.video_take_id, inspSr.frame_take_id] : '',
  ]);
  if (!opts.force && box.dataset.isig === sig && body) return;
  box.dataset.isig = sig;
  const title = n ? nodeDisplayTitle(n) : 'Inspector';
  box.innerHTML = `
    <div class="cv-insp-head">
      <div class="cv-insp-head-txt">
        <div class="cv-insp-title">${esc(title)}</div>
        <div class="cv-insp-sub">${n ? esc(n.kind) + (S.canvasSel.size > 1 ? ` · ${S.canvasSel.size} selected` : '') : 'Select a node on the canvas'}</div>
      </div>
      <button type="button" class="cv-tb-btn" data-insp-act="close" title="Close inspector">${icon('x', 15)}</button>
    </div>
    <div class="insp-tabs cv-insp-tabs">
      ${n && n.kind === 'shot_card' ? `<button type="button" class="insp-tab ${S.inspTab === 'shot' ? 'active' : ''}" data-insp-tab="shot">Shot</button>` : ''}
      <button type="button" class="insp-tab ${S.inspTab === 'direction' ? 'active' : ''}" data-insp-tab="direction">Prompt</button>
      <button type="button" class="insp-tab ${S.inspTab === 'refs' ? 'active' : ''}" data-insp-tab="refs">Refs${n ? ` <span class="cv-tab-cnt">${edgesForNode(n.id).length}</span>` : ''}</button>
      <button type="button" class="insp-tab ${S.inspTab === 'info' ? 'active' : ''}" data-insp-tab="info">Details</button>
    </div>
    <div class="insp-body cv-insp-body" id="cv-insp-body">${n ? inspectorBodyHtml(n) : inspectorEmptyHtml()}</div>`;
}

function edgesForNode(id) {
  return CV.edges.filter(e => e.src_id === id || e.dst_id === id);
}

function inspectorEmptyHtml() {
  return `<div class="cv-insp-empty">
    <div class="cv-empty-ic">${icon('panel', 28)}</div>
    <b>No node selected</b>
    <p>Click a card to edit its prompt, references, position and color. Shift or Ctrl-click for multi-select, or drag on empty canvas.</p>
    <div class="cv-empty-btns">
      <button type="button" class="btn sm" data-insp-act="new-note">${icon('type', 12)} New Text Note</button>
      <button type="button" class="btn sm" data-insp-act="select-all">Select all</button>
    </div>
  </div>`;
}

function inspectorBodyHtml(n) {
  if (S.inspTab === 'shot' && n.kind === 'shot_card') return shotDirectionTabHtml(n);
  if (S.inspTab === 'refs') return refsTabHtml(n);
  if (S.inspTab === 'info') return infoTabHtml(n);
  return promptTabHtml(n);
}

function shotSelKindForTake(t) {
  if (!t) return 'frame';
  return t.kind === 'video' ? 'video' : (t.kind === 'sketch' ? 'sketch' : 'frame');
}

function shotSelectedPointer(r, kind) {
  if (!r) return '';
  if (kind === 'video') return r.video_take_id || '';
  if (kind === 'sketch') return r.sketch_take_id || '';
  return r.frame_take_id || '';
}

function shotDirectionTabHtml(n) {
  const sv = CV.shots.get(n.ref_id) || null;
  const r = sv ? (sv.row || sv) : null;
  if (!r) return `<div class="cv-muted-hint">Shot data is not loaded on this canvas yet. <button type="button" class="btn sm" data-insp-act="refresh-shot-view">Reload</button></div>`;
  const shotId = r.id || n.ref_id;
  const sc = (S.sceneTiles || []).map(x => x.row || x).find(s => s.id === r.scene_id)
    || (CV.bundles.map(b => b.scene).find(s => s && s.id === r.scene_id) || null);
  const sceneTxt = sc ? `Sc ${sc.scene_num} · ${(sc.heading || '').slice(0, 32)}` : (r.scene_id || n.scene_id || '');
  const optsHtml = (opts, cur) => opts.map(o => `<option value="${esc(o[0])}" ${cur === o[0] ? 'selected' : ''}>${esc(o[1])}</option>`).join('');
  const statusHtml = Object.entries(STATUS_META).map(([k, m]) => `<option value="${esc(k)}" ${r.status === k ? 'selected' : ''}>${esc(m.label)}</option>`).join('');
  const inpStyle = 'width:100%;margin-top:2px';
  const fSel = (label, field, optionsHtml) => `<div><label class="cv-insp-label">${label}</label><select class="sel cv-insp-sel" style="${inpStyle}" data-shot-patch="${field}" data-shot-id="${esc(shotId)}">${optionsHtml}</select></div>`;
  const fNum = (label, field, val, attrs = '') => `<div><label class="cv-insp-label">${label}</label><input type="number" class="inp" style="${inpStyle}" data-shot-patch="${field}" data-shot-id="${esc(shotId)}" value="${esc(String(val ?? ''))}" ${attrs} /></div>`;
  const fTxt = (label, field, val, full = false) => `<div${full ? ' style="grid-column:1/-1"' : ''}><label class="cv-insp-label">${label}</label><input type="text" class="inp" style="${inpStyle}" data-shot-patch="${field}" data-shot-id="${esc(shotId)}" value="${esc(val || '')}" /></div>`;
  const takes = [];
  for (const t of CV.takes.values()) {
    if (t && t.shot_id === shotId && t.status === 'succeeded') takes.push(t);
  }
  takes.sort((a, b) => Number(b.created_ns || 0) - Number(a.created_ns || 0));
  const topTakes = takes.slice(0, 8);
  const takeRows = topTakes.map(t => {
    const k = shotSelKindForTake(t);
    const ptr = shotSelectedPointer(r, k);
    const selected = ptr ? ptr === t.id : !!(t.in_use === 1 || t.in_use === true);
    const thRaw = t.thumb_path || (t.kind !== 'video' ? t.asset_path : '') || '';
    return `<div style="display:flex;align-items:center;gap:7px;padding:5px;border:1px solid #e5e7eb;border-radius:6px;background:#ffffff">
      <span style="width:48px;height:28px;flex:none;border-radius:4px;background:#f8fafc;overflow:hidden;display:flex;align-items:center;justify-content:center;color:#6b7280">${thRaw ? `<img src="${esc(mediaUrl(thRaw))}" alt="" style="width:100%;height:100%;object-fit:cover" />` : icon(t.kind === 'video' ? 'video' : 'image', 14)}</span>
      <span style="min-width:0;flex:1;font-size:10.5px;color:#374151"><b>${esc(k)}</b> · ${esc(modelLabel(t.model) || t.label || t.id.slice(0, 8))}${selected ? ' <span style="color:#b45309" title="In use">★ In use</span>' : ''}</span>
      ${selected ? `<button type="button" class="btn sm" disabled style="font-size:10px;padding:2px 6px">In use</button>` : `<button type="button" class="btn sm" data-insp-act="use-shot-take" data-shot-id="${esc(shotId)}" data-take-id="${esc(t.id)}" data-take-kind="${esc(k)}" style="font-size:10px;padding:2px 6px">Use</button>`}
    </div>`;
  }).join('');
  return `
    <div style="padding:8px;border:1px solid #e5e7eb;border-radius:7px;background:#f8fafc;margin-bottom:10px">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px"><b style="font-size:12.5px;color:#111827">Shot ${esc(String(r.shot_number ?? ''))}</b><select class="sel" data-shot-patch="status" data-shot-id="${esc(shotId)}" style="font-size:11px;width:auto;padding:3px 6px">${statusHtml}</select></div>
      <div style="font-size:10.5px;color:#6b7280;margin-top:3px">${esc(sceneTxt)}</div>
      <div style="font-size:10px;color:#6b7280;margin-top:4px">${takes.length} finished take${takes.length === 1 ? '' : 's'} · changes save on blur / select</div>
    </div>
    <div class="cv-insp-2col" style="row-gap:8px">
      ${fSel('Shot size', 'size', optsHtml(SIZE_OPTS, r.size))}
      ${fSel('Angle', 'angle', optsHtml(ANGLE_OPTS, r.angle))}
      ${fNum('Focal length (mm)', 'focal_mm', r.focal_mm, 'min="8" max="400" step="1"')}
      ${fSel('Camera move', 'move_kind', optsHtml(MOVE_OPTS, r.move_kind))}
      ${fNum('Duration (s)', 'duration_ms', (Number(r.duration_ms || 0) / 1000), 'min="0.5" max="120" step="0.5"')}
      ${fNum('Kelvin', 'kelvin', r.kelvin, 'min="0" max="20000" step="100"')}
      ${fTxt('Key light direction', 'key_dir', r.key_dir, true)}
      ${fTxt('Subject', 'subject', r.subject, true)}
      ${fTxt('Action', 'action', r.action, true)}
      <div style="grid-column:1/-1"><label class="cv-insp-label">Description</label><textarea class="inp cv-insp-textarea" style="${inpStyle}" rows="2" data-shot-patch="description" data-shot-id="${esc(shotId)}">${esc(r.description || '')}</textarea></div>
      <div style="grid-column:1/-1"><label class="cv-insp-label">Prompt override <button type="button" class="cv-link-mini" data-insp-act="clear-shot-prompt-override" data-shot-id="${esc(shotId)}">Clear override</button></label><textarea class="inp cv-insp-textarea" style="${inpStyle}" rows="3" placeholder="Auto-compiled prompt (leave empty to use canon)" data-shot-patch="prompt_override" data-shot-id="${esc(shotId)}">${esc(r.prompt_override || '')}</textarea></div>
    </div>
    <div style="margin-top:10px;padding:8px;border:1px solid #e5e7eb;border-radius:7px;background:#f8fafc">
      <div style="font-size:11px;font-weight:600;color:#374151;margin-bottom:5px">Selection locks</div>
      <label style="display:flex;align-items:center;gap:6px;font-size:11px;color:#1f2937;margin:4px 0;cursor:pointer"><input type="checkbox" data-shot-lock="lock_frame" data-shot-id="${esc(shotId)}" ${Number(r.lock_frame) ? 'checked' : ''} /> Lock frame selection</label>
      <label style="display:flex;align-items:center;gap:6px;font-size:11px;color:#1f2937;margin:4px 0;cursor:pointer"><input type="checkbox" data-shot-lock="lock_video" data-shot-id="${esc(shotId)}" ${Number(r.lock_video) ? 'checked' : ''} /> Lock video selection</label>
      <div style="font-size:10px;color:#6b7280;line-height:1.35">Locked slots stay on the chosen take when newer takes finish.</div>
    </div>
    <div class="cv-insp-row-btns" style="margin-top:10px;flex-wrap:wrap">
      <button type="button" class="btn sm primary" data-insp-act="open-takes">Open Takes</button>
      <button type="button" class="btn sm" data-insp-act="stage-shot-frame">Stage Frame</button>
      <button type="button" class="btn sm" data-insp-act="stage-shot-video">Stage Motion</button>
    </div>
    <div class="cv-ref-group-label" style="margin-top:12px;margin-bottom:6px">Takes &amp; selection</div>
    <div style="display:flex;flex-direction:column;gap:5px">${takeRows || '<div class="cv-muted-hint">No finished takes yet — stage a frame above.</div>'}</div>`;
}

function applyInspectorShotUpdate(updated, shotId) {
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
  if (Array.isArray(S.sbShots)) {
    const s = S.sbShots.find(x => x && x.row && x.row.id === shotId);
    if (s) { Object.assign(s, nextSv); s.row = Object.assign({}, s.row, nextSv.row); }
  }
  return nextSv;
}

async function patchInspectorShotField(t) {
  const shotId = t.dataset.shotId || (Array.from(S.canvasSel)[0] ? (CV.nodes.get(Array.from(S.canvasSel)[0]) || {}).ref_id : '');
  const field = t.dataset.shotPatch;
  if (!shotId || !field) return;
  let body = {};
  if (field === 'duration_ms') body.duration_ms = Math.max(0, Math.round(Number(t.value || 0) * 1000));
  else if (field === 'focal_mm' || field === 'kelvin') body[field] = Math.round(Number(t.value || 0));
  else body[field] = t.value;
  const prevDisabled = !!t.disabled;
  t.disabled = true;
  try {
    const updated = await api(`/api/v1/shots/${encodeURIComponent(shotId)}`, 'PATCH', body);
    applyInspectorShotUpdate(updated, shotId);
    S.sbLoadedOnce = false;
    if (CV.hooks.syncCardDom) CV.hooks.syncCardDom();
    else if (CV.hooks.syncAll) CV.hooks.syncAll();
  } catch (err) {
    toast((err && err.message) || 'Could not save shot field', true, 4600);
  } finally {
    t.disabled = prevDisabled;
  }
}

function promptTabHtml(n) {
  const t = takeForNode(n);
  const g = genForNode(n);
  const isGen = n.kind === 'gen_frame' || n.kind === 'gen_video' || n.kind === 'gen_image';
  const kind = (t && t.kind === 'video') || n.kind === 'gen_video' ? 'video' : 'frame';
  const sv = n.kind === 'shot_card' ? (CV.shots.get(n.ref_id) || null) : null;
  const prompt = isGen ? ((g && g.prompt) || (t && t.prompt) || n.body || '') : nodePrompt(n);
  const cost = g ? genExactCostLabel(g) : '';
  const modelCur = (g && g.model) || (t && t.model) || '';
  const st = (g && g.status) || (t && t.status) || '';
  const neg = (g && g.negative_prompt) || (t && t.negative_prompt) || '';
  const seed = (g && g.seed !== undefined && g.seed !== null) ? g.seed : (t ? t.seed : '');
  const linkedIn = CV.edges.find(e => e.dst_id === n.id && e.role === 'prompt' && CV.nodes.get(e.src_id) && CV.nodes.get(e.src_id).kind === 'text_note');
  const linkedNote = linkedIn ? CV.nodes.get(linkedIn.src_id) : null;

  if (n.kind === 'text_note') {
    const outs = CV.edges.filter(e => e.src_id === n.id && e.role === 'prompt');
    return `
      ${outs.length ? `<div class="cv-linked-banner">${icon('link', 12)} Linked to ${outs.length} generation node(s) via prompt wire</div>` : '<div class="cv-muted-hint">Connect to a generation with a <b>prompt</b> wire — note text syncs automatically while staged.</div>'}
      <label class="cv-insp-label">Prompt note</label>
      <textarea class="inp cv-insp-textarea" data-insp-note-body="${esc(n.id)}" placeholder="Click to add text...">${esc(n.body || '')}</textarea>
      <div class="cv-insp-row-btns" style="margin-top:8px">
        <button type="button" class="btn sm primary" data-insp-act="gen-frame-from-note">${icon('image', 12)} Generate Image</button>
        <button type="button" class="btn sm" data-insp-act="gen-video-from-note">${icon('video', 12)} Generate Video</button>
      </div>
      <button type="button" class="btn sm ghost" style="margin-top:6px;width:100%" data-insp-act="open-gp" data-kind="frame">${icon('panel', 12)} Open generation panel beside note</button>
      ${infoSectionNoteHtml(n)}
    `;
  }

  if (n.kind === 'shot_card' && sv) {
    const r = sv.row;
    const stM = STATUS_META[r.status] || STATUS_META.todo;
    return `
      <div class="cv-insp-meta-row"><span class="badge">${esc(labelFrom(SIZE_OPTS, r.size))}</span><span class="badge">${esc(stM.label)}</span></div>
      <div class="cv-insp-kv"><span>Shot</span><b>#${esc(r.shot_number)} · ${esc(fmtDur(r.duration_ms))}</b></div>
      <div class="cv-insp-kv"><span>Camera</span><b>${esc(labelFrom(ANGLE_OPTS, r.angle))} · ${esc(labelFrom(MOVE_OPTS, r.move_kind))}</b></div>
      <label class="cv-insp-label">Description</label>
      <div class="cv-prompt-box cv-light-pbox">${esc(r.description || '—')}</div>
      ${sv.motion_prompt ? `<label class="cv-insp-label">Motion prompt</label><div class="cv-prompt-box cv-light-pbox">${esc(sv.motion_prompt)}</div>` : ''}
      <div class="cv-insp-row-btns" style="margin-top:10px">
        <button type="button" class="btn sm primary" data-insp-act="open-takes">Open Takes</button>
        <button type="button" class="btn sm" data-insp-act="stage-shot-frame">Stage Frame</button>
        <button type="button" class="btn sm" data-insp-act="stage-shot-video">Stage Motion</button>
      </div>`;
  }

  if (n.kind === 'guide_node') {
    const gp = readGuideParams(n);
    const gd = getGuideDef(gp.subtype || n.ref_id);
    const txt = gp.bypassed ? 'Bypassed — upstream prompt passes through unchanged' : guideTextForJs(gd, gp);
    const outs = (CV.edges || []).filter(e => e.src_id === n.id && e.role === 'prompt').map(e => CV.nodes.get(e.dst_id)).filter(Boolean);
    return `
      <div class="cv-insp-row-btns" style="margin-bottom:8px"><button type="button" class="btn sm primary" data-ga-act="settings" data-nid="${esc(n.id)}">Guide Node Settings</button></div>
      <div class="cv-insp-kv"><span>Guide group</span><b>${esc(gd ? gd.group : 'Guide')}</b></div>
      <div class="cv-insp-kv"><span>Strength</span><b>${gp.strength}%</b></div>
      <div class="cv-insp-kv"><span>Status</span><b>${gp.bypassed ? 'Bypassed' : 'Active ($0 local)'}</b></div>
      <label class="cv-insp-label">Prompt contribution</label><div class="cv-prompt-box cv-light-pbox">${esc(txt)}</div>
      <div class="cv-insp-kv" style="margin-top:8px"><span>Connected prompt outputs</span><b>${outs.length ? outs.map(o => esc(o.title || o.kind)).join(', ') : 'Not connected'}</b></div>
      <div class="cv-insp-row-btns" style="margin-top:10px"><button type="button" class="btn sm" data-ga-act="gen-image" data-nid="${esc(n.id)}">Create wired Image Generator</button><button type="button" class="btn sm" data-ga-act="bypass" data-nid="${esc(n.id)}">${gp.bypassed ? 'Un-bypass' : 'Bypass'}</button></div>
    `;
  }

  if (n.kind === 'prompt_enh') {
    const info = (CV.promptEnhPreview && CV.promptEnhPreview.get(n.id)) || null;
    return `
      <div class="cv-insp-row-btns" style="margin-bottom:8px"><button type="button" class="btn sm primary" data-pe-act="settings" data-nid="${esc(n.id)}">Enhancement Settings</button></div>
      <div class="cv-insp-kv"><span>Enhanced output</span><b>${esc(info && info.out ? `${info.out.length} chars` : 'Pending preview')}</b></div>
      <label class="cv-insp-label">Chain OUT</label><div class="cv-prompt-box cv-light-pbox">${esc((info && info.out) || 'Preview not computed yet — click Enhancement Settings')}</div>
      ${info && info.neg ? `<label class="cv-insp-label">Chain NEG</label><div class="cv-prompt-box cv-light-pbox">${esc(info.neg)}</div>` : ''}
    `;
  }

  if (isGen || t) {
    const editable = isGen && g && g.status === 'staged';
    const modelVal = editable && g ? (g.model || modelCur) : modelCur;
    const mInfo = modelInfo(modelVal);
    const mp = editable ? pickModel(kind, modelVal, (g && g.provider) || '') : null;
    const dimW = (g && g.width) || (t && t.width) || 0, dimH = (g && g.height) || (t && t.height) || 0;
    return `
      ${linkedNote ? `<div class="cv-linked-banner" data-stop-drag="1">${icon('link', 12)} Prompt from text note <button type="button" class="cv-link-mini" data-insp-act="focus-node" data-nid="${esc(linkedNote.id)}">View note</button></div>` : ''}
      <div class="cv-insp-meta-row">
        <span class="badge ${st === 'succeeded' ? 'green' : st === 'failed' ? 'red' : st === 'running' ? 'gold' : ''}">${esc(st || 'card')}</span>
        ${mInfo ? `<span class="badge teal">${esc(mInfo.provider)}</span>` : ''}
        ${cost ? `<span class="cv-muted-txt">~${esc(cost)}</span>` : ''}
      </div>
      ${editable ? `
        <label class="cv-insp-label">Model</label>
        <select class="sel cv-insp-sel" data-insp-model="${esc(g.id)}">${modelOptionsHtml(kind, modelVal)}</select>
        <label class="cv-insp-label">Prompt <span class="cv-save-hint">${editable ? '' : 'Saved'} </span></label>
        <textarea class="inp cv-insp-textarea" id="cv-insp-prompt-edit" data-insp-gen-prompt="${esc(g.id)}" data-orig="${escAttr(g.prompt || prompt)}">${esc(prompt)}</textarea>
        <label class="cv-insp-label">Negative prompt</label>
        <textarea class="inp cv-insp-textarea small" data-insp-gen-neg="${esc(g.id)}">${esc(neg)}</textarea>
        <div class="cv-insp-2col">
          <div><label class="cv-insp-label">Width</label><input type="number" class="inp" data-insp-gen-w="${esc(g.id)}" value="${dimW || ''}" placeholder="1280" /></div>
          <div><label class="cv-insp-label">Height</label><input type="number" class="inp" data-insp-gen-h="${esc(g.id)}" value="${dimH || ''}" placeholder="720" /></div>
        </div>
        <div class="cv-insp-kv"><span>Seed</span><b>${esc(seed)}</b></div>
        <button type="button" class="btn sm" style="width:100%;margin-top:4px" data-insp-act="save-gen-prompt" data-gid="${esc(g.id)}">${icon('check', 12)} Save prompt & settings</button>
        <button type="button" class="btn primary sm" style="width:100%;margin-top:8px" data-insp-act="run-gid" data-gid="${esc(g.id)}">${icon('play', 11)} Run generation ${cost ? `(${esc(cost)})` : ''}</button>
      ` : `
        <label class="cv-insp-label">Prompt <button type="button" class="cv-link-mini" data-insp-act="copy-insp-prompt">Copy</button></label>
        <div class="cv-prompt-box cv-light-pbox" id="cv-insp-prompt-ro">${esc(prompt || 'No prompt recorded on this take.')}</div>
        ${modelCur ? `<div class="cv-insp-kv"><span>Model</span><b>${esc(modelLabel(modelCur))}</b></div>` : ''}
        ${neg ? `<label class="cv-insp-label">Negative prompt</label><div class="cv-prompt-box cv-light-pbox small">${esc(neg)}</div>` : ''}
        ${seed !== '' && seed !== undefined && seed !== null ? `<div class="cv-insp-kv"><span>Seed</span><b>${esc(seed)}</b></div>` : ''}
        ${dimW ? `<div class="cv-insp-kv"><span>Size</span><b>${dimW} × ${dimH}px</b></div>` : ''}
        ${n.kind === 'text_note' || n.body && !isMediaBody(n) ? `<label class="cv-insp-label">Card text</label><div class="cv-prompt-box cv-light-pbox">${esc(n.body || '')}</div>` : ''}
        <div class="cv-insp-row-btns" style="margin-top:12px">
          <button type="button" class="btn sm" data-insp-act="retry-node">${icon('undo', 12)} Re-run / Regenerate</button>
          ${st === 'failed' || st === 'running' || st === 'queued' ? '' : ''}
        </div>
      `}
    `;
  }

  const ent = entityInfo(n);
  if (ent) {
    const row = n.kind === 'character_card'
      ? (S.bundle.characters || []).map(x => x.row || x).find(c => c.id === n.ref_id)
      : n.kind === 'location_card'
        ? (S.bundle.locations || []).map(x => x.row || x).find(c => c.id === n.ref_id)
        : (S.bundle.props || []).map(x => x.row || x).find(c => c.id === n.ref_id);
    return `
      ${ent.img ? `<img src="${esc(ent.img)}" style="width:100%;border-radius:8px;margin-bottom:10px" alt="" />` : ''}
      <div class="cv-insp-kv"><span>Name</span><b>${esc(ent.title)}</b></div>
      ${row && row.description ? `<label class="cv-insp-label">Description</label><div class="cv-prompt-box cv-light-pbox">${esc(row.description)}</div>` : ''}
      ${row && row.canonical_block ? `<label class="cv-insp-label">Canon block</label><div class="cv-prompt-box cv-light-pbox">${esc(row.canonical_block)}</div>` : ''}
      <div class="cv-insp-row-btns" style="margin-top:10px">
        <button type="button" class="btn sm" data-insp-act="open-entity">Open details</button>
        <button type="button" class="btn sm" data-insp-act="wire-from-sel">Use as reference</button>
      </div>`;
  }

  return `<label class="cv-insp-label">Text</label>
    <textarea class="inp cv-insp-textarea" data-insp-node-body="${esc(n.id)}">${esc(n.body || '')}</textarea>`;
}

function isMediaBody(n) {
  return n.body && (n.body.startsWith('/media/') || n.body.startsWith('data/media/'));
}

function infoSectionNoteHtml(n) {
  return `<div class="cv-insp-kv" style="margin-top:14px"><span>Size</span><b>${Math.round(n.w)} × ${Math.round(n.h)}</b></div>`;
}

function refsTabHtml(n) {
  const inc = CV.edges.filter(e => e.dst_id === n.id);
  const out = CV.edges.filter(e => e.src_id === n.id);
  const rowHtml = (e, dir) => {
    const other = CV.nodes.get(dir === 'in' ? e.src_id : e.dst_id);
    if (!other) return '';
    return `<div class="cv-ref-row" data-eid="${esc(e.id)}">
      ${miniThumb(other)}
      <div class="cv-ref-main">
        <div class="cv-ref-title"><span class="cv-ref-dir">${dir === 'in' ? '→' : '←'}</span> ${esc(nodeDisplayTitle(other))}</div>
        <div class="cv-ref-controls">
          <select class="cv-ref-role-sel" data-insp-edge-role="${esc(e.id)}">${roleOptionsHtml(e.role)}</select>
          <button type="button" class="cv-mini-ic" data-insp-del-edge="${esc(e.id)}" title="Remove wire">${icon('x', 12)}</button>
        </div>
      </div>
    </div>`;
  };
  return `
    <div class="cv-muted-hint" style="margin-bottom:10px">Wires feed prompts and references into generations. Change a wire's role with its dropdown.</div>
    ${CV.pickRef ? `<div class="cv-linked-banner cv-pick-hint" style="margin-bottom:10px">${icon('link', 12)} Pick mode active — click a node on canvas or press Esc</div>` : ''}
    <div class="cv-ref-group-label">Incoming references (${inc.length}) <span class="cv-muted-txt">from other nodes</span></div>
    ${inc.map(e => rowHtml(e, 'in')).join('') || '<div class="cv-muted-hint">None</div>'}
    <div class="cv-ref-group-label" style="margin-top:14px">Outgoing wires (${out.length}) <span class="cv-muted-txt">to other nodes</span></div>
    ${out.map(e => rowHtml(e, 'out')).join('') || '<div class="cv-muted-hint">None</div>'}
    <div class="cv-add-ref-box">
      <div class="cv-ref-group-label">Add a wire</div>
      <label class="cv-insp-label">Other node</label>
      <select class="sel cv-insp-sel" id="cv-ref-add-node">${CV.allNodes.filter(x => x.id !== n.id && x.kind !== 'section').slice(0, 600).map(x => `<option value="${esc(x.id)}">${esc(nodeDisplayTitle(x).slice(0, 42))} (${esc(x.kind)})</option>`).join('')}</select>
      <label class="cv-insp-label">Role</label>
      <select class="sel cv-insp-sel" id="cv-ref-add-role">${roleOptionsHtml(n.kind === 'text_note' ? 'prompt' : 'identity')}</select>
      <div class="cv-insp-2col" style="margin-top:8px">
        <button type="button" class="btn sm primary" data-insp-act="add-edge-in" data-nid="${esc(n.id)}" title="Other node → selected node">${icon('arrowL', 12)} Into this</button>
        <button type="button" class="btn sm" data-insp-act="add-edge-out" data-nid="${esc(n.id)}" title="Selected node → other node">${icon('arrowR', 12)} Out of this</button>
      </div>
      <button type="button" class="btn sm ghost" style="width:100%;margin-top:6px" data-insp-act="pick-ref" data-nid="${esc(n.id)}">${icon('link', 12)} Pick target on canvas instead</button>
    </div>`;
}

function infoTabHtml(n) {
  const psec = n.parent_id ? CV.nodes.get(n.parent_id) : null;
  const sc = (S.sceneTiles || []).map(t => t.row || t).find(s => s.id === n.scene_id);
  const col = nodeColor(n.id);
  const dis = isGeomLocked(n) || n.locked ? 'disabled' : '';
  return `
    <div class="cv-insp-kv"><span>Kind</span><b>${esc(n.kind)}</b></div>
    <div class="cv-insp-kv"><span>Canvas</span><b>${esc(n.canvas_id.slice(0, 14))}…</b></div>
    <div class="cv-insp-kv"><span>Scene</span><b>${esc(sc ? `Sc ${sc.scene_num} · ${sc.heading.slice(0, 26)}` : (n.scene_id || '—'))}</b></div>
    <div class="cv-insp-kv"><span>Ref ID</span><b class="cv-mono-small">${esc(n.ref_id || '—')}</b></div>
    ${psec ? `<div class="cv-insp-kv"><span>Section</span><b>${esc(psec.title || 'Section')}</b></div>` : ''}
    <div class="cv-insp-2col" style="margin-top:8px">
      <div><label class="cv-insp-label">X</label><input type="number" class="inp" data-insp-geom="x" data-nid="${esc(n.id)}" value="${Math.round(n.x)}" ${dis} /></div>
      <div><label class="cv-insp-label">Y</label><input type="number" class="inp" data-insp-geom="y" data-nid="${esc(n.id)}" value="${Math.round(n.y)}" ${dis} /></div>
      <div><label class="cv-insp-label">Width</label><input type="number" class="inp" data-insp-geom="w" data-nid="${esc(n.id)}" value="${Math.round(n.w)}" ${dis} /></div>
      <div><label class="cv-insp-label">Height</label><input type="number" class="inp" data-insp-geom="h" data-nid="${esc(n.id)}" value="${Math.round(n.h)}" ${dis} /></div>
    </div>
    <div class="cv-insp-row-btns" style="margin-top:12px">
      <button type="button" class="btn sm" data-insp-act="toggle-lock" data-nid="${esc(n.id)}">${icon(n.locked ? 'lock' : 'unlock', 12)} ${n.locked ? 'Unlock' : 'Lock'}</button>
      <button type="button" class="btn sm" data-insp-act="node-color" data-nid="${esc(n.id)}" style="display:inline-flex;align-items:center;gap:6px"><span class="cv-col-dot-inline" style="background:${col || '#f4d7bf'}"></span> Color</button>
    </div>
    <div class="cv-insp-row-btns" style="margin-top:8px">
      <button type="button" class="btn sm" data-insp-act="dup-node" data-nid="${esc(n.id)}">${icon('plus', 12)} Duplicate</button>
      <button type="button" class="btn sm danger" data-insp-act="del-node" data-nid="${esc(n.id)}">${icon('x', 12)} Delete</button>
    </div>`;
}

export function bindInspectorEvents(box) {
  box.addEventListener('click', async e => {
    const tabBtn = e.target.closest('[data-insp-tab]');
    if (tabBtn) {
      S.inspTab = inspTabsValid(tabBtn.dataset.inspTab);
      renderInspector({ force: true });
      return;
    }
    const delEdge = e.target.closest('[data-insp-del-edge]');
    if (delEdge) {
      const eid = delEdge.dataset.inspDelEdge;
      const ed = CV.edges.find(x => x.id === eid);
      if (ed) {
        await runBatchAndSync(ed.canvas_id, [{ op: 'edge_del', id: eid }], { silentSkip: true });
        renderInspector({ force: true });
      }
      return;
    }
    const b = e.target.closest('[data-insp-act]');
    if (!b) return;
    const act = b.dataset.inspAct;
    if (act === 'close') { toggleInspector(false); return; }
    const selN = Array.from(S.canvasSel).map(id => CV.nodes.get(id)).find(Boolean);
    if (act === 'new-note' && CV.actions.createNoteAtCenter) CV.actions.createNoteAtCenter();
    else if (act === 'select-all' && CV.actions.selectAll) CV.actions.selectAll();
    else if (act === 'open-takes' && selN) import('./views_storyboard.js').then(m => m.openTakesModal(selN.ref_id));
    else if (act === 'stage-shot-frame' && selN) {
      const sv = CV.shots.get(selN.ref_id);
      const scid = (sv && sv.row && sv.row.scene_id) || selN.scene_id || S.activeSceneId || '';
      import('./sb_stage.js').then(m => m.stageItemsModal([{ kind: 'frame', shot_id: selN.ref_id, scene_id: scid }], 'Generate frame for shot')).catch(err => toast(err.message || 'Could not open frame review', true));
    }
    else if (act === 'stage-shot-video' && selN) {
      const sv = CV.shots.get(selN.ref_id);
      const scid = (sv && sv.row && sv.row.scene_id) || selN.scene_id || S.activeSceneId || '';
      import('./sb_stage.js').then(m => m.stageItemsModal([{ kind: 'video', shot_id: selN.ref_id, scene_id: scid }], 'Generate video for shot')).catch(err => toast(err.message || 'Could not open video review', true));
    }
    else if (act === 'clear-shot-prompt-override') {
      const sid = b.dataset.shotId || (selN ? selN.ref_id : '');
      if (sid) {
        b.disabled = true;
        try {
          const updated = await api(`/api/v1/shots/${encodeURIComponent(sid)}`, 'PATCH', { prompt_override: '' });
          applyInspectorShotUpdate(updated, sid);
          S.sbLoadedOnce = false;
          const ta = box.querySelector('[data-shot-patch="prompt_override"]');
          if (ta) ta.value = '';
          if (CV.hooks.syncCardDom) CV.hooks.syncCardDom();
          else if (CV.hooks.syncAll) CV.hooks.syncAll();
          b.disabled = false;
          toast('Prompt override cleared — canon prompt will be used');
        } catch (err) { toast(err.message || 'Could not clear prompt override', true); b.disabled = false; }
      }
    }
    else if (act === 'use-shot-take') {
      const sid = b.dataset.shotId || (selN ? selN.ref_id : '');
      const tid = b.dataset.takeId;
      const kind = b.dataset.takeKind || 'frame';
      if (sid && tid) {
        b.disabled = true;
        try {
          const updated = await api(`/api/v1/shots/${encodeURIComponent(sid)}/select-take`, 'POST', { kind, take_id: tid, lock: true });
          applyInspectorShotUpdate(updated, sid);
          for (const ct of CV.takes.values()) {
            if (ct && ct.shot_id === sid && shotSelKindForTake(ct) === kind) ct.in_use = ct.id === tid ? 1 : 0;
          }
          S.sbLoadedOnce = false;
          if (CV.hooks.loadCanvasData) await CV.hooks.loadCanvasData({ quiet: true });
          if (CV.hooks.syncAll) CV.hooks.syncAll();
          renderInspector({ force: true });
          toast('Take selected and locked in shot');
        } catch (err) { toast(err.message || 'Could not select take', true, 4800); b.disabled = false; }
      }
    }
    else if (act === 'refresh-shot-view') {
      if (CV.hooks.loadCanvasData) { await CV.hooks.loadCanvasData({ quiet: true }); if (CV.hooks.syncAll) CV.hooks.syncAll(); renderInspector({ force: true }); }
    }
    else if (act === 'retry-node' && selN) retryNodeGen(selN);
    else if (act === 'copy-insp-prompt' && selN) {
      const txt = (document.getElementById('cv-insp-prompt-ro') || {}).textContent || nodePrompt(selN);
      if (navigator.clipboard) navigator.clipboard.writeText(txt).then(() => toast('Prompt copied')).catch(() => {});
      else toast('Clipboard unavailable');
    } else if (act === 'run-gid') runGenById(b.dataset.gid);
    else if (act === 'save-gen-prompt') {
      const gid = b.dataset.gid;
      const pt = document.getElementById('cv-insp-prompt-edit');
      const ng = box.querySelector(`[data-insp-gen-neg="${gid}"]`);
      const ws = box.querySelector(`[data-insp-gen-w="${gid}"]`);
      const hs = box.querySelector(`[data-insp-gen-h="${gid}"]`);
      const ms = box.querySelector(`[data-insp-model="${gid}"]`);
      const body = {
        prompt: pt ? pt.value : undefined,
        negative_prompt: ng ? ng.value : undefined,
      };
      if (ws && Number(ws.value) > 0) body.width = Number(ws.value);
      if (hs && Number(hs.value) > 0) body.height = Number(hs.value);
      if (ms && ms.value) { body.model = ms.value; const mi = modelInfo(ms.value); if (mi) body.provider = mi.provider; }
      try {
        await api(`/api/v1/generations/${encodeURIComponent(gid)}`, 'PATCH', body);
        toast('Staged generation updated');
        if (CV.hooks.loadCanvasData) { await CV.hooks.loadCanvasData({ quiet: true }); CV.hooks.syncAll(); renderInspector({ force: true }); }
      } catch (err) { toast(err.message || 'Could not edit generation', true); }
    } else if (act === 'gen-frame-from-note' && selN) { if (CV.actions.openGenPanelForNote) CV.actions.openGenPanelForNote(selN.id, 'frame'); }
    else if (act === 'gen-video-from-note' && selN) { if (CV.actions.openGenPanelForNote) CV.actions.openGenPanelForNote(selN.id, 'video'); }
    else if (act === 'open-gp' && selN) { if (CV.actions.openGenPanelForNote) CV.actions.openGenPanelForNote(selN.id, b.dataset.kind || 'frame'); }
    else if (act === 'focus-node') { if (CV.actions.focusNodeId) CV.actions.focusNodeId(b.dataset.nid); }
    else if (act === 'add-edge-in' || act === 'add-edge-out') {
      const nid = b.dataset.nid;
      const n = CV.nodes.get(nid);
      const otherSel = document.getElementById('cv-ref-add-node');
      const roleSel = document.getElementById('cv-ref-add-role');
      const otherId = otherSel ? otherSel.value : '';
      const role = roleSel ? roleSel.value : 'identity';
      if (!n || !otherId) { toast('Pick a node first', true); return; }
      const src = act === 'add-edge-in' ? otherId : nid;
      const dst = act === 'add-edge-in' ? nid : otherId;
      try {
        await api(`/api/v1/canvases/${encodeURIComponent(n.canvas_id)}/edges`, 'POST', { src_id: src, dst_id: dst, role, label: '' });
        toast('Wire added');
        if (CV.hooks.loadCanvasData) { await CV.hooks.loadCanvasData({ quiet: true }); CV.hooks.syncAll(); renderInspector({ force: true }); }
      } catch (err) { toast(err.message || 'Wire rejected', true, 4200); }
    } else if (act === 'pick-ref') {
      CV.pickRef = { targetId: b.dataset.nid, role: 'identity', dir: 'in' };
      syncPickBanner();
      toast('Click another node on the canvas to connect it');
    } else if (act === 'toggle-lock') {
      const n = CV.nodes.get(b.dataset.nid);
      if (n) {
        await runBatchAndSync(n.canvas_id, [{ op: 'update', id: n.id, locked: n.locked ? 0 : 1 }], { silentSkip: true });
        renderInspector({ force: true });
      }
    } else if (act === 'node-color') {
      const n = CV.nodes.get(b.dataset.nid);
      if (n) {
        const el = CV.domNodes.get(n.id);
        const r = (el || box).getBoundingClientRect();
        openColorRowAt({ left: r.left, top: r.bottom - 40, width: 60, height: 20 }, colOrDefault(n), hex => applyNodeColor(n, hex));
      }
    } else if (act === 'dup-node' && CV.actions.duplicateSelected) CV.actions.duplicateSelected([b.dataset.nid]);
    else if (act === 'del-node' && CV.actions.deleteNodes) CV.actions.deleteNodes([b.dataset.nid]);
    else if (act === 'open-entity' && selN && CV.actions.openEntity) CV.actions.openEntity(selN);
    else if (act === 'wire-from-sel' && selN && CV.actions.armWireFrom) CV.actions.armWireFrom(selN.id);
  });

  box.addEventListener('change', async e => {
    const t = e.target;
    if (t.dataset && (t.dataset.shotPatch || t.dataset.shotLock)) {
      if (t.dataset.shotLock) {
        const shotId = t.dataset.shotId;
        const field = t.dataset.shotLock;
        t.disabled = true;
        try {
          const updated = await api(`/api/v1/shots/${encodeURIComponent(shotId)}`, 'PATCH', { [field]: t.checked ? 1 : 0 });
          applyInspectorShotUpdate(updated, shotId);
          S.sbLoadedOnce = false;
          if (CV.hooks.syncCardDom) CV.hooks.syncCardDom();
          else if (CV.hooks.syncAll) CV.hooks.syncAll();
          toast(`${field === 'lock_video' ? 'Video' : 'Frame'} selection ${t.checked ? 'locked' : 'unlocked'}`);
        } catch (err) { toast(err.message || 'Could not update lock', true); renderInspector({ force: true }); }
      } else await patchInspectorShotField(t);
      return;
    }
    if (t.dataset.inspEdgeRole) {
      const eid = t.dataset.inspEdgeRole;
      const ed = CV.edges.find(x => x.id === eid);
      const role = t.value;
      if (!ed || ed.role === role) return;
      // Batch edge_del + edge_add in one undo group on same canvas
      await runBatchAndSync(ed.canvas_id, [
        { op: 'edge_del', id: eid },
        { op: 'edge_add', src_id: ed.src_id, dst_id: ed.dst_id, role, label: ed.label || '' },
      ], { silentSkip: true });
      renderInspector({ force: true });
      if (CV.hooks.draw) CV.hooks.draw();
    } else if (t.dataset.inspModel) {
      const gid = t.dataset.inspModel;
      const mi = modelInfo(t.value);
      try {
        await api(`/api/v1/generations/${encodeURIComponent(gid)}`, 'PATCH', { model: t.value, provider: mi ? mi.provider : undefined });
        toast('Model updated');
        if (CV.hooks.loadCanvasData) { await CV.hooks.loadCanvasData({ quiet: true }); CV.hooks.syncAll(); renderInspector({ force: true }); }
      } catch (err) { toast(err.message || 'Model change failed', true); renderInspector({ force: true }); }
    } else if (t.dataset.inspGeom) {
      const n = CV.nodes.get(t.dataset.nid);
      const field = t.dataset.inspGeom;
      const val = Number(t.value);
      if (!n || isNaN(val)) return;
      const op = { op: 'update', id: n.id };
      op[field] = field === 'w' || field === 'h' ? Math.max(40, val) : val;
      await runBatchAndSync(n.canvas_id, [op], { silentSkip: true });
    } else if (t.dataset.inspNodeBody) {
      const n = CV.nodes.get(t.dataset.inspNodeBody);
      if (n) await runBatchAndSync(n.canvas_id, [{ op: 'update', id: n.id, body: t.value }], { silentSkip: true });
    }
  });

  box.addEventListener('input', e => {
    const t = e.target;
    if (t.dataset && t.dataset.inspNoteBody) {
      scheduleNoteSave(t.dataset.inspNoteBody, t.value);
    }
  });
}

function colOrDefault(n) {
  return nodeColor(n.id) || (n.kind === 'text_note' ? '#f4d7bf' : '#f4d7bf');
}

async function applyNodeColor(n, hex) {
  await runBatchAndSync(n.canvas_id, [{ op: 'update', id: n.id, color: hex }], { silentSkip: true });
  renderInspector({ force: true });
}

// ---------------- Linked generation panel ----------------

function gpContext() {
  const gp = CV.genPanel;
  const anchor = gp.nodeId ? CV.nodes.get(gp.nodeId) : null;
  if (!anchor) return null;
  let note = null, targetNode = null, linkedEdge = null, targetGen = null;
  if (anchor.kind === 'text_note') {
    note = anchor;
    linkedEdge = CV.edges.find(e => e.src_id === note.id && e.role === 'prompt') || null;
    if (linkedEdge) targetNode = CV.nodes.get(linkedEdge.dst_id) || null;
  } else {
    targetNode = anchor;
    linkedEdge = CV.edges.find(e => e.dst_id === anchor.id && e.role === 'prompt' && CV.nodes.get(e.src_id) && CV.nodes.get(e.src_id).kind === 'text_note') || null;
    if (linkedEdge) note = CV.nodes.get(linkedEdge.src_id) || null;
  }
  if (targetNode) targetGen = genForNode(targetNode);
  return { anchor, note, targetNode, linkedEdge, targetGen };
}

export function openGenPanelFor(anchorNodeId, kind = 'frame', opts = {}) {
  const n = CV.nodes.get(anchorNodeId);
  if (!n) return;
  const prevNode = CV.genPanel.nodeId;
  const gp = CV.genPanel;
  gp.open = true;
  gp.refineStage = 'idle';
  gp.nodeId = anchorNodeId;
  gp.kind = kind === 'video' ? 'video' : 'frame';
  if (opts.openNote && n.kind === 'text_note') {
    // find linked target to default model from staged gen if present
  }
  const linkedGenNodeId = (() => {
    if (n.kind === 'text_note') {
      const le = CV.edges.find(e => e.src_id === n.id && e.role === 'prompt');
      return le ? le.dst_id : '';
    }
    return n.id;
  })();
  const tg = linkedGenNodeId && CV.nodes.get(linkedGenNodeId) ? genForNode(CV.nodes.get(linkedGenNodeId)) : null;
  const kindChanged = prevNode !== anchorNodeId || gp._kindWas !== gp.kind;
  gp._kindWas = gp.kind;
  if (kindChanged || !gp.model) {
    const pm = pickModel(gp.kind, (tg && tg.model) || (opts.model || ''));
    gp.model = pm.model;
    gp.provider = pm.provider;
    gp.costCents = pm.info ? pm.info.est_cost_cents : null;
    gp.etaMs = pm.info ? pm.info.eta_ms : 0;
  }
  gp.ratio = gp.ratio || getRatio();
  gp.count = gp.count || 1;
  if (!Array.isArray(gp.pendingRefs)) gp.pendingRefs = [];
  syncGenPanel();
  requestQuoteForGp();
}

function requestQuoteForGp() {
  const gp = CV.genPanel;
  if (!gp.open) return;
  clearTimeout(CV._quoteTimer);
  CV._quoteTimer = setTimeout(async () => {
    const ctx = gpContext();
    if (!ctx || !gp.open) return;
    const m = modelInfo(gp.model);
    if (!m) return;
    const seq = (CV._quoteSeq || 0) + 1;
    CV._quoteSeq = seq;
    try {
      const prompt = ctx.note ? ctx.note.body : (gp.promptDraft || nodePrompt(ctx.anchor));
      const sceneId = ctx.anchor.scene_id || S.activeSceneId || '';
      const r = await api('/api/v1/generations/quote', 'POST', {
        project_id: S.projectId,
        items: [{ kind: gp.kind, model: m.id, provider: m.provider, prompt, scene_id: sceneId, shot_id: '', ...(gp.kind === 'video' ? { duration_s: gp.durationS || 5 } : {}) }],
      });
      if (CV._quoteSeq !== seq || !CV.genPanel.open) return;
      if (r && r.items && r.items[0]) {
        gp.costCents = r.items[0].cost_cents;
        gp.etaMs = r.items[0].eta_ms;
        const costEl = document.getElementById('cv-gp-run-cost');
        const isStagedRun = ctx.targetGen && ctx.targetGen.status === 'staged' && ctx.note && ctx.linkedEdge;
        const newCostTxt = gpRunNewCostLabel(m, ctx);
        if (costEl) costEl.textContent = isStagedRun ? genExactCostLabel(ctx.targetGen) : newCostTxt;
        const etaEl = document.getElementById('cv-gp-eta');
        if (etaEl && gp.etaMs) etaEl.textContent = `~${Math.max(1, Math.round(gp.etaMs / 1000))}s`;
      }
    } catch {}
  }, 260);
}

function gpRunNewCostLabel(mInfo, ctx) {
  if (!mInfo) return 'Est. n/a';
  if (mInfo.provider === 'local') return 'Free';
  if (mInfo.kind === 'video') {
    const durMs = (Number(CV.genPanel.durationS) || 5) * 1000;
    const micros = estimateModelCostMicros(mInfo, { durationMs: durMs });
    if (micros <= 0) return 'Quote unavailable';
    return mInfo.pricing_mode === 'hourly_pod' || mInfo.provider === 'runpod_pod'
      ? `${formatMoneyMicros(micros)} GPU est.`
      : `~${formatMoneyMicros(micros)}`;
  }
  const dims = ratioDimsForResolution(CV.genPanel.ratio, '1k');
  const cnt = ctx && ctx.note ? (CV.genPanel.count || 1) : 1;
  const lbl = formatUsdMicros(estimateModelCostMicros(mInfo, { resolution: '1k', width: dims[0], height: dims[1], quality: CV.genPanel.quality || 'medium' }) * cnt, mInfo.provider);
  return mInfo.pricing_mode === 'hourly_pod' || mInfo.pricing_mode === 'token_image' ? lbl + ' est' : lbl;
}

export function syncGenPanel() {
  const panel = document.getElementById('cv-genpanel');
  if (!panel) return;
  const gp = CV.genPanel;
  const ctx = gp.open ? gpContext() : null;
  if (!ctx) {
    if (panel.style.display !== 'none') { panel.style.display = 'none'; panel.innerHTML = ''; panel.dataset.pkey = ''; }
    return;
  }
  const { note, targetNode, linkedEdge, targetGen } = ctx;
  panel.style.display = 'block';
  const isLinkedNote = !!(note && linkedEdge);
  const pkey = [ctx.anchor.id, gp.kind, targetNode ? targetNode.id : '', linkedEdge ? linkedEdge.id : '', gp.model, isLinkedNote ? 'L' : 'U'].join('|');

  const targetRefs = targetNode
    ? CV.edges.filter(e => e.dst_id === targetNode.id && e.role !== 'prompt')
    : [];
  const pendingRefs = gp.pendingRefs || [];
  const allRefIds = [...new Set([...targetRefs.map(e => e.src_id), ...pendingRefs])];

  if (panel.dataset.pkey !== pkey) {
    const promptVal = note ? (note.body || '') : (gp.promptDraft !== '' && gp._draftFor === targetNode && targetNode ? gp.promptDraft : (targetGen && targetGen.prompt) || (targetNode && targetNode.body) || '');
    if (!note) { gp.promptDraft = promptVal; gp._draftFor = targetNode; }
    const mInfo = modelInfo(gp.model);
    if (gp.kind === 'video') {
      const dList = videoDurationsFor(mInfo);
      if (!dList.includes(Number(gp.durationS))) gp.durationS = dList.includes(5) ? 5 : dList[0];
    }
    const maxRefs = mInfo && mInfo.max_identity_refs !== undefined && mInfo.max_identity_refs !== null ? Number(mInfo.max_identity_refs) : 0;
    const costTxt = gpRunNewCostLabel(mInfo, { note, targetNode });
    const headerLabel = isLinkedNote
      ? 'From connected text node'
      : note ? 'Text note prompt (creates linked generation)' : 'Independent prompt';

    panel.innerHTML = `
      <div class="cv-gp-top-row" data-stop-drag="1">
        <div class="cv-gp-sel-box cv-gp-model-box">${icon('spark', 14)}<select id="cv-gp-model" class="cv-gp-sel">${modelOptionsHtml(gp.kind, gp.model, { durationMs: (gp.durationS || 5) * 1000 })}</select></div>
        ${gp.kind === 'video' ? `<select id="cv-gp-dur" class="cv-gp-sel cv-dur" title="Video duration in seconds" style="width:auto;min-width:62px;flex-shrink:0">${videoDurationsFor(mInfo).map(d => `<option value="${d}" ${Number(d) === Number(gp.durationS || 5) ? 'selected' : ''}>${d}s</option>`).join('')}</select>` : ''}
        <div class="cv-gp-ratio-pills" id="cv-gp-ratio-pills">
          ${['16:9', '9:16', '1:1', '21:9'].map(r => `<button type="button" class="cv-gp-ratio ${gp.ratio === r ? 'active' : ''}" data-gp-ratio="${r}">${r}</button>`).join('')}
          <select id="cv-gp-ratio-more" class="cv-gp-ratio-more" title="More aspect ratios">
            ${ASPECT_LIST.map(r => `<option value="${r}" ${gp.ratio === r ? 'selected' : ''}>${r}</option>`).join('')}
          </select>
        </div>
        <span class="cv-gp-style-chip" title="Project style bible">${esc((S.bundle && S.bundle.project && S.bundle.project.style_name) || 'No style')}</span>
        <button type="button" class="cv-gp-gear" data-gp-act="gear" title="Resolution & seed settings">${icon('settings', 15)}</button>
        <button type="button" class="cv-gp-close" data-gp-act="close" title="Close panel">${icon('x', 15)}</button>
      </div>
      <div class="cv-gp-gear-row" id="cv-gp-gear-row" style="display:${gp.showGear ? 'flex' : 'none'}">
        <span>Resolution:</span>
        <span class="cv-gp-dims-info">${(ASPECT_DIMS[gp.ratio] || [1280, 720])[0]} × ${(ASPECT_DIMS[gp.ratio] || [1280, 720])[1]} px</span>
        <span>Kind:</span><b>${gp.kind === 'video' ? 'Video' : 'Image'}</b>
        ${gp.kind === 'video' ? `<div class="cv-gp-kind-toggle"><button type="button" data-gp-kind="frame" class="${gp.kind === 'frame' ? 'active' : ''}">Image</button><button type="button" data-gp-kind="video" class="active">Video</button></div>` : `<div class="cv-gp-kind-toggle"><button type="button" data-gp-kind="frame" class="active">Image</button><button type="button" data-gp-kind="video" class="${gp.kind === 'video' ? 'active' : ''}">Video</button></div>`}
      </div>
      <div class="cv-gp-body" data-stop-drag="1">
        <div class="cv-gp-refs-row">
          <span class="cv-gp-refs-lbl">Reference Image(s):</span>
          <div class="cv-gp-ref-chips" id="cv-gp-ref-chips">
            ${allRefIds.map(rid => {
              const rn = CV.nodes.get(rid);
              return rn ? `<div class="cv-gp-ref-chip" title="${escAttr(nodeDisplayTitle(rn))}">${miniThumb(rn)}</div>` : '';
            }).join('')}
            <button type="button" class="cv-gp-ref-add" data-gp-act="add-ref" title="Add reference image or wire a node">${icon('plus', 20)}</button>
          </div>
          <span class="cv-gp-ref-cnt" id="cv-gp-ref-cnt">${allRefIds.length} of ${maxRefs}</span>
        </div>
        ${maxRefs === 0 ? `<div class="cv-gp-hint cv-gp-noref-note">Model takes no reference images</div>` : ''}
        <div class="cv-gp-linked-row">
          <span class="cv-gp-from">${icon('link', 13)} <span>${esc(headerLabel)}</span></span>
          ${isLinkedNote ? `<button type="button" class="cv-gp-disconnect" data-gp-act="disconnect" data-eid="${esc(linkedEdge.id)}">Disconnect</button>` : note ? `<span class="cv-gp-hint">Will auto-link on Generate</span>` : `<button type="button" class="cv-gp-disconnect" data-gp-act="link-note">Link text note</button>`}
        </div>
        <textarea id="cv-gp-prompt" class="cv-gp-prompt ${isLinkedNote ? 'linked' : ''}" placeholder="${isLinkedNote ? 'Prompt from connected text note — edits sync to the note…' : 'Describe the shot, lighting, action…'}">${esc(promptVal)}</textarea>
        <div id="cv-gp-inline-bar"></div>
        <div class="cv-gp-bottom-row">
          <span class="cv-gp-status-note" id="cv-gp-status-note">${targetGen && targetGen.status === 'staged' && isLinkedNote ? 'Target card is staged — Run uses current prompt' : mInfo ? `${esc(mInfo.label)}` : ''} <span id="cv-gp-eta">${gp.etaMs ? `· ~${Math.max(1, Math.round(gp.etaMs / 1000))}s` : ''}</span></span>
          <div class="cv-gp-actions">
            <button type="button" class="cv-gp-new-btn cv-gp-refine-btn" data-gp-act="refine" title="Refine prompt with AI agent for selected model">✨ Refine</button>
            <input type="number" id="cv-gp-count" class="cv-gp-count" min="1" max="4" value="${gp.count}" title="Batch count" ${isLinkedNote ? 'disabled' : ''} />
            ${isLinkedNote && targetGen && targetGen.status === 'staged'
              ? `<button type="button" class="cv-gp-run-btn" data-gp-act="run-staged" title="Run the linked staged card now">${icon('play', 12)} <span>Run staged</span> <em id="cv-gp-run-cost">${esc(genExactCostLabel(targetGen))}</em></button>
                 <button type="button" class="cv-gp-new-btn" data-gp-act="run-new" title="Generate a fresh linked card beside the note">+ New</button>`
              : `<button type="button" class="cv-gp-run-btn" data-gp-act="run-new" title="Generate on canvas">
                  <span class="cv-gp-dot"></span> <em id="cv-gp-run-cost">${esc(costTxt || 'Free')}</em> ↑
                </button>`}
          </div>
        </div>
      </div>`;
    bindGpEventsOnce(panel);
  } else {
    // Update values only when not focused
    const ta = document.getElementById('cv-gp-prompt');
    if (ta && document.activeElement !== ta) {
      const want = note ? (note.body || '') : (gp.promptDraft || '');
      if (ta.value !== want) ta.value = want;
    }
    const cnt = document.getElementById('cv-gp-count');
    if (cnt && document.activeElement !== cnt) cnt.value = String(gp.count);
  }
  positionGenPanel();
}

function bindGpEventsOnce(panel) {
  if (panel.dataset.gpBound === '1') return;
  panel.dataset.gpBound = '1';

  panel.addEventListener('pointerdown', e => { e.stopPropagation(); });

  panel.addEventListener('input', e => {
    const t = e.target;
    if (t.id === 'cv-gp-prompt') {
      const ctx = gpContext();
      if (!ctx) return;
      CV.genPanel.promptDraft = t.value;
      if (ctx.note) {
        scheduleNoteSave(ctx.note.id, t.value);
      } else if (ctx.targetGen && ctx.targetGen.status === 'staged') {
        clearTimeout(CV._gpPromptTimer);
        CV._gpPromptTimer = setTimeout(async () => {
          try {
            await api(`/api/v1/generations/${encodeURIComponent(ctx.targetGen.id)}`, 'PATCH', { prompt: CV.genPanel.promptDraft });
          } catch (err) { toast(err.message || 'Prompt save failed', true); }
        }, 500);
      }
    } else if (t.id === 'cv-gp-count') {
      const v = Math.max(1, Math.min(4, parseInt(t.value || '1', 10) || 1));
      CV.genPanel.count = v;
    }
  });

  panel.addEventListener('change', async e => {
    const t = e.target;
    if (t.id === 'cv-gp-dur') {
      const gp = CV.genPanel;
      gp.durationS = Math.max(1, parseInt(t.value || '5', 10) || 5);
      const ctx = gpContext();
      const mInfo = modelInfo(gp.model);
      const costEl = document.getElementById('cv-gp-run-cost');
      if (costEl) costEl.textContent = gpRunNewCostLabel(mInfo, ctx);
      if (ctx && ctx.targetGen && ctx.targetGen.status === 'staged' && gp.kind === 'video') {
        try {
          await api(`/api/v1/generations/${encodeURIComponent(ctx.targetGen.id)}`, 'PATCH', { duration_s: gp.durationS });
          if (CV.hooks.loadCanvasData) await CV.hooks.loadCanvasData({ quiet: true });
          if (CV.hooks.syncAll) CV.hooks.syncAll();
        } catch (err) { toast(err.message || 'Duration update failed', true); }
      }
      requestQuoteForGp();
      return;
    }
    if (t.id === 'cv-gp-model') {
      const gp = CV.genPanel;
      gp.model = t.value;
      const mi = modelInfo(gp.model);
      gp.provider = mi ? mi.provider : 'local';
      gp.costCents = mi ? mi.est_cost_cents : 0;
      if (gp.kind === 'video') {
        const dl = videoDurationsFor(mi);
        if (!dl.includes(Number(gp.durationS))) gp.durationS = dl.includes(5) ? 5 : dl[0];
      }
      const ctx = gpContext();
      if (ctx && ctx.targetGen && ctx.targetGen.status === 'staged' && mi && mi.available) {
        try {
          await api(`/api/v1/generations/${encodeURIComponent(ctx.targetGen.id)}`, 'PATCH', { model: mi.id, provider: mi.provider, ...(gp.kind === 'video' ? { duration_s: gp.durationS || 5 } : {}) });
          if (CV.hooks.loadCanvasData) await CV.hooks.loadCanvasData({ quiet: true });
          if (CV.hooks.syncAll) CV.hooks.syncAll();
        } catch (err) { toast(err.message || 'Model update failed', true); }
      }
      panel.dataset.pkey = '';
      syncGenPanel();
      requestQuoteForGp();
    } else if (t.id === 'cv-gp-ratio-more') {
      CV.genPanel.ratio = t.value;
      setRatioPref(t.value);
      panel.dataset.pkey = '';
      syncGenPanel();
    }
  });

  panel.addEventListener('click', async e => {
    const rb = e.target.closest('[data-gp-ratio]');
    if (rb) {
      CV.genPanel.ratio = rb.dataset.gpRatio;
      setRatioPref(rb.dataset.gpRatio);
      panel.querySelectorAll('[data-gp-ratio]').forEach(x => x.classList.toggle('active', x.dataset.gpRatio === rb.dataset.gpRatio));
      const more = document.getElementById('cv-gp-ratio-more');
      if (more) more.value = rb.dataset.gpRatio;
      requestQuoteForGp();
      return;
    }
    const kb = e.target.closest('[data-gp-kind]');
    if (kb) {
      CV.genPanel.kind = kb.dataset.gpKind;
      const pm = pickModel(CV.genPanel.kind);
      CV.genPanel.model = pm.model; CV.genPanel.provider = pm.provider;
      CV.genPanel.costCents = pm.info ? pm.info.est_cost_cents : 0;
      panel.dataset.pkey = '';
      syncGenPanel();
      requestQuoteForGp();
      return;
    }
    const b = e.target.closest('[data-gp-act]');
    if (!b) return;
    const act = b.dataset.gpAct;
    if (act === 'close') { CV.genPanel.open = false; syncGenPanel(); return; }
    if (act === 'gear') {
      CV.genPanel.showGear = !CV.genPanel.showGear;
      const gr = document.getElementById('cv-gp-gear-row');
      if (gr) gr.style.display = CV.genPanel.showGear ? 'flex' : 'none';
      return;
    }
    if (act === 'disconnect') {
      const eid = b.dataset.eid;
      try {
        await api(`/api/v1/canvas-edges/${encodeURIComponent(eid)}`, 'DELETE');
        toast('Disconnected prompt sync');
        if (CV.hooks.loadCanvasData) await CV.hooks.loadCanvasData({ quiet: true });
        if (CV.hooks.syncAll) CV.hooks.syncAll();
      } catch (err) { toast(err.message || 'Could not disconnect', true); }
      return;
    }
    if (act === 'link-note') {
      const ctx = gpContext();
      if (!ctx || !ctx.targetNode) return;
      CV.pickRef = { targetId: ctx.targetNode.id, role: 'prompt', dir: 'in', notesOnly: true };
      syncPickBanner();
      return;
    }
    if (act === 'add-ref') {
      const ctx = gpContext();
      const r = b.getBoundingClientRect();
      showExtMenu(r.left, r.bottom + 6, [
        { label: 'Upload reference image…', icon: 'image', action: () => CV.actions.uploadFilesFlow && CV.actions.uploadFilesFlow({ placeOnCanvas: true, afterAsset: CV.genPanel.nodeId }) },
        { label: 'Pick node on canvas to wire in', icon: 'link', action: () => {
          if (!ctx || !ctx.targetNode) { toast('Generate the first card to wire extra references onto it, or pick after generating'); return; }
          CV.pickRef = { targetId: ctx.targetNode.id, role: 'identity', dir: 'in' };
          syncPickBanner();
        } },
      ]);
      return;
    }
    if (act === 'refine') {
      const gp = CV.genPanel;
      gp.refineStage = 'idle';
      await runGenPanelGenerate();
      return;
    }
    if (act === 'run-staged') {
      const ctx = gpContext();
      if (!ctx || !ctx.targetGen) return;
      const m = modelInfo(CV.genPanel.model);
      const useModel = m && m.available ? m : null;
      const effModelId = useModel ? useModel.id : ctx.targetGen.model;
      if (effModelId === 'minimax-h3-image') {
        if (!(await ensureH3ImageTermsAccepted())) return;
      }
      if (!(await ensurePodTermsForModel(effModelId))) return;
      if (ctx.targetGen.status === 'staged' && (useModel || (CV.genPanel.kind === 'video'))) {
        try { await api(`/api/v1/generations/${encodeURIComponent(ctx.targetGen.id)}`, 'PATCH', { ...(useModel ? { model: useModel.id, provider: useModel.provider } : {}), prompt: ctx.note ? ctx.note.body : CV.genPanel.promptDraft, ...(CV.genPanel.kind === 'video' ? { duration_s: CV.genPanel.durationS || 5 } : {}) }); } catch {}
      }
      await runGenById(ctx.targetGen.id);
      return;
    }
    if (act === 'run-new') {
      await runGenPanelGenerate();
    }
  });
}

async function runGenPanelGenerate() {
  const gp = CV.genPanel;
  const ctx = gpContext();
  if (!ctx) return;
  const m = modelInfo(gp.model);
  if (m && !m.available) {
    toast(`Model ${m.label} needs an API key — pick an available model (local models are Free)`, true, 5000);
    return;
  }
  const chosen = pickModel(gp.kind, gp.model, gp.provider);
  if (chosen.model === 'minimax-h3-image' || gp.model === 'minimax-h3-image') {
    if (!(await ensureH3ImageTermsAccepted())) return;
  }
  if (!(await ensurePodTermsForModel(chosen.model || gp.model))) return;
  const taInit = document.getElementById('cv-gp-prompt');
  let prompt = (taInit && taInit.value.trim()) || (ctx.note ? (ctx.note.body || '').trim() : (gp.promptDraft || '').trim());
  if (!prompt) { toast('Write a prompt first', true); return; }
  if (gp.kind !== 'video' && gp.refineStage !== 'refined') {
    if (gp.running) return;
    gp.running = true;
    const host = document.getElementById('cv-gp-inline-bar');
    if (host) {
      host.innerHTML = inlineRefineBarHtml({ mode: 'refining', text: 'Refining prompt with AI…' });
      host.onclick = e => { if (e.target.closest('[data-inline-rerun-refine]')) { gp.refineStage = 'idle'; runGenPanelGenerate(); } };
    }
    try {
      const ref = await autoRefineImagePrompt({
        prompt, model: chosen.model, aspectRatio: gp.ratio || '',
        sceneId: (ctx.anchor && ctx.anchor.scene_id) || S.activeSceneId || '',
        sourceNodeId: (ctx.anchor && ctx.anchor.id) || '',
        refs: (gp.pendingRefs || []).map(id => ({ node_id: id, role: 'reference' })),
        projectId: S.projectId || '', silent: true,
      });
      gp.refineStage = 'refined';
      prompt = (ref.mode === 'ai' && ref.prompt) ? ref.prompt : prompt;
      gp.promptDraft = prompt;
      if (ctx.note) { ctx.note.body = prompt; try { scheduleNoteSave(ctx.note.id, prompt); } catch {} }
      const ta = document.getElementById('cv-gp-prompt');
      if (ta) { ta.value = prompt; ta.dispatchEvent(new Event('input', { bubbles: true })); }
      if (host) host.innerHTML = inlineRefineBarHtml(ref.mode === 'ai'
        ? { mode: 'refined', text: 'Prompt refined by AI — edit above, then click Generate.' }
        : { mode: 'warn', text: 'AI refine unavailable — edit or click Generate to use your prompt.' });
    } catch (e) {
      gp.refineStage = 'refined';
      if (host) host.innerHTML = inlineRefineBarHtml({ mode: 'warn', text: 'AI refine failed — prompt kept. Edit or click Generate.' });
    } finally {
      gp.running = false;
    }
    return;
  }

  const count = ctx.note ? Math.max(1, Math.min(4, gp.count || 1)) : 1;
  const dims = ASPECT_DIMS[gp.ratio] || [1280, 720];

  if (ctx.note) {
    // Ensure latest note text saved before generating
    for (const [nid, t] of CV.noteSaveTimers) { clearTimeout(t); CV.noteSaveTimers.delete(nid); }
    try {
      await runBatch(ctx.note.canvas_id, [{ op: 'update', id: ctx.note.id, body: prompt }]);
    } catch {}
    const createdNodes = [];
    for (let i = 0; i < count; i++) {
      try {
        const res = await api('/api/v1/text-nodes/generate', 'POST', {
          text_node_id: ctx.note.id, canvas_id: ctx.note.canvas_id, kind: gp.kind,
          model: chosen.model, provider: chosen.provider, aspect_ratio: gp.ratio,
          width: dims[0], height: dims[1],
          prompt: i === 0 ? prompt : `${prompt}`,
          motion_prompt: gp.kind === 'video' ? prompt : '',
        });
        if (res.node_ids && res.node_ids.length) {
          const cid = ctx.note.canvas_id;
          const moveOps = res.node_ids.map((nid, j) => ({ op: 'update', id: nid, x: ctx.note.x + ctx.note.w + 90 + (i + j) * 430, y: ctx.note.y }));
          await runBatch(cid, moveOps).catch(() => {});
          for (const nid of res.node_ids) createdNodes.push(nid);
        }
        // Wire any pending reference picks onto first new gen node
        if (i === 0 && gp.pendingRefs && gp.pendingRefs.length && res.node_ids && res.node_ids[0]) {
          const dstId = res.node_ids[0];
          await api(`/api/v1/canvases/${encodeURIComponent(ctx.note.canvas_id)}/edges`, 'POST', { src_id: gp.pendingRefs[0], dst_id: dstId, role: 'identity' }).catch(() => {});
        }
        if (res.approval_id) {
          toast('Approval needed — open Approvals from the top bar to review', false, 4800);
          break;
        }
      } catch (err) {
        toast(err.message || 'Generation failed', true, 4800);
        break;
      }
    }
    gp.pendingRefs = [];
    toast(count > 1 ? `Started ${count} variations beside note` : 'Generating — new card placed beside note');
    if (window.__appActions && window.__appActions.triggerPoll) window.__appActions.triggerPoll();
    if (CV.hooks.loadCanvasData) {
      await CV.hooks.loadCanvasData({ quiet: true }).catch(() => {});
      if (CV.hooks.syncAll) CV.hooks.syncAll();
    }
    return;
  }

  // Independent gen node panel: stage beside target node
  const item = {
    kind: gp.kind, scene_id: ctx.anchor.scene_id || S.activeSceneId || '',
    shot_id: ctx.anchor.kind === 'shot_card' ? ctx.anchor.ref_id : '',
    prompt, motion_prompt: gp.kind === 'video' ? prompt : '',
    model: chosen.model, provider: chosen.provider, place_node: true,
    source_node_id: ctx.anchor.id, width: dims[0], height: dims[1], seed: -1,
    ...(gp.kind === 'video' ? { duration_s: gp.durationS || 5 } : {}),
  };
  await stageItems([item]);
}

function positionGenPanel() {
  const panel = document.getElementById('cv-genpanel');
  const shell = document.getElementById('canvas-shell');
  if (!panel || !shell || panel.style.display === 'none') return;
  const n = CV.genPanel.nodeId ? CV.nodes.get(CV.genPanel.nodeId) : null;
  if (!n) return;
  const shW = shell.clientWidth, shH = shell.clientHeight;
  const pw = panel.offsetWidth || 540, ph = panel.offsetHeight || 300;
  const sx = (n.x - S.canvasCam.x) * S.canvasCam.zoom;
  const sy = (n.y - S.canvasCam.y) * S.canvasCam.zoom;
  const sw = n.w * S.canvasCam.zoom, sh = n.h * S.canvasCam.zoom;
  // Prefer below note aligned near right edge of note like text-nodes-02 (panel overlaps bottom area)
  let left = sx + sw - pw;
  if (left < 60) left = sx;
  if (left + pw > shW - 12) left = shW - pw - 12;
  left = Math.max(52, left);
  let top = sy + sh + 14;
  if (top + ph > shH - 12) top = sy - ph - 14;
  if (top < 56) top = Math.max(56, Math.min(shH - ph - 10, sy + sh * 0.3));
  panel.style.left = `${Math.round(left)}px`;
  panel.style.top = `${Math.round(top)}px`;
}

// ---------------- Multi-select toolbar ----------------

export function syncSelectionToolbar() {
  const bar = document.getElementById('cv-sel-toolbar');
  const shell = document.getElementById('canvas-shell');
  if (!bar || !shell) return;
  const ids = Array.from(S.canvasSel).filter(id => CV.nodes.has(id));
  if (ids.length < 2) { bar.style.display = 'none'; return; }
  bar.style.display = 'flex';
  const countEl = bar.querySelector('[data-sel-count]');
  if (countEl) countEl.textContent = `${ids.length} selected`;

  let minX = Infinity, minY = Infinity, maxX = -Infinity;
  for (const id of ids) {
    const n = CV.nodes.get(id);
    if (n.x < minX) minX = n.x;
    if (n.y < minY) minY = n.y;
    if (n.x + n.w > maxX) maxX = n.x + n.w;
  }
  const cam = S.canvasCam;
  const centerSx = ((minX + maxX) / 2 - cam.x) * cam.zoom;
  const topSy = (minY - cam.y) * cam.zoom;
  let top = topSy - 48;
  if (top < 56) top = 56;
  const bw = bar.offsetWidth || 480;
  bar.style.left = `${Math.max(60, Math.min(shell.clientWidth - bw - 20, centerSx - bw / 2))}px`;
  bar.style.top = `${top}px`;
}

// ---------------- Wire selection pill ----------------

export function syncWirePill() {
  const pill = document.getElementById('cv-wire-pill');
  const shell = document.getElementById('canvas-shell');
  if (!pill || !shell) return;
  const e = CV.selectedEdgeId ? CV.edgeMap.get(CV.selectedEdgeId) : null;
  if (!e) { pill.style.display = 'none'; return; }
  const a = CV.nodes.get(e.src_id), b = CV.nodes.get(e.dst_id);
  if (!a || !b) { pill.style.display = 'none'; return; }
  const sx1 = (a.x + a.w / 2 - S.canvasCam.x) * S.canvasCam.zoom;
  const sy1 = (a.y + a.h / 2 - S.canvasCam.y) * S.canvasCam.zoom;
  const sx2 = (b.x + b.w / 2 - S.canvasCam.x) * S.canvasCam.zoom;
  const sy2 = (b.y + b.h / 2 - S.canvasCam.y) * S.canvasCam.zoom;
  const mx = (sx1 + sx2) / 2, my = (sy1 + sy2) / 2;
  pill.style.display = 'flex';
  const lbl = pill.querySelector('[data-wire-role]');
  if (lbl) lbl.textContent = ROLE_LABELS[e.role] || e.role;
  const delBtn = pill.querySelector('[data-wire-act="del"]');
  if (delBtn) delBtn.textContent = e.role === 'prompt' ? 'Disconnect' : 'Delete wire';
  pill.style.left = `${Math.max(70, Math.min(shell.clientWidth - 240, mx - 100))}px`;
  pill.style.top = `${Math.max(56, my - 44)}px`;
}

// ---------------- Pick reference banner ----------------

export function syncPickBanner() {
  const b = document.getElementById('cv-pick-banner');
  if (!b) return;
  if (!CV.pickRef) { b.style.display = 'none'; return; }
  b.style.display = 'flex';
  const txt = b.querySelector('[data-pick-text]');
  if (txt) {
    txt.textContent = CV.pickRef.notesOnly
      ? 'Click a text note to use as prompt source · Esc to cancel'
      : `Click a node on the canvas to connect (${ROLE_LABELS[CV.pickRef.role] || CV.pickRef.role}) · Esc to cancel`;
  }
}

// ---------------- Settings popover ----------------

export function toggleSettingsPopover(force, anchorBtn) {
  const pop = document.getElementById('cv-settings-pop');
  if (!pop) return;
  const want = typeof force === 'boolean' ? force : !CV.settingsOpen;
  CV.settingsOpen = want;
  if (!want) { pop.style.display = 'none'; return; }
  pop.style.display = 'block';
  renderSettingsPopover();
  const btn = anchorBtn || document.getElementById('cv-gear-btn');
  if (btn) {
    const r = btn.getBoundingClientRect();
    const sr = pop.parentElement.getBoundingClientRect();
    let left = r.right - sr.left - pop.offsetWidth;
    left = Math.max(50, Math.min(pop.parentElement.clientWidth - pop.offsetWidth - 10, left));
    pop.style.left = `${left}px`;
    pop.style.top = `${r.bottom - sr.top + 6}px`;
  }
}

function segHtml(key, cur, opts) {
  return `<div class="cv-seg" data-set-seg="${key}">${opts.map(([v, l]) => `<button type="button" class="cv-seg-btn ${cur === v ? 'active' : ''}" data-set-val="${v}">${l}</button>`).join('')}</div>`;
}

function renderSettingsPopover() {
  const pop = document.getElementById('cv-settings-pop');
  if (!pop) return;
  const p = getPrefs();
  const linesCur = S.linesMode || 'all';
  pop.innerHTML = `
    <div class="cv-set-title">Canvas settings</div>
    <div class="cv-set-row"><span>Appearance</span><span class="muted" style="font-size:11.5px">Light</span></div>
    <div class="cv-set-row"><span>Lines</span>${segHtml('lines', linesCur, [['all', 'All'], ['selected', 'Selected'], ['none', 'Off']])}</div>
    <div class="cv-set-row"><span>Connectors</span>${segHtml('wireStyle', p.wireStyle || 'spline', [['spline', 'Curved'], ['straight', 'Straight'], ['pipeline', 'Pipeline']])}</div>
    <div class="cv-set-row"><span>Minimap</span><button type="button" class="cv-switch ${p.minimap ? 'on' : ''}" data-set-tog="minimap"><span></span></button></div>
    <div class="cv-set-row"><span>Play on hover</span><button type="button" class="cv-switch ${p.playHover ? 'on' : ''}" data-set-tog="playHover"><span></span></button></div>
    <div class="cv-set-row"><span>Scroll to zoom</span><button type="button" class="cv-switch ${p.scrollZoom ? 'on' : ''}" data-set-tog="scrollZoom"><span></span></button></div>
    <div class="cv-set-div"></div>
    <div class="cv-set-row"><span>Tidy default</span>
      <select class="cv-set-sel" id="cv-set-tidy-mode">
        <option value="grid" ${p.tidyMode === 'grid' ? 'selected' : ''}>Grid</option>
        <option value="group_by_setup" ${p.tidyMode === 'group_by_setup' ? 'selected' : ''}>Group by setup</option>
        <option value="group_by_beat" ${p.tidyMode === 'group_by_beat' ? 'selected' : ''}>Group by beat</option>
      </select>
    </div>
    <div class="cv-set-sub">Scroll to zoom is off: two-finger scroll pans, Ctrl/Cmd+scroll zooms.</div>`;
}

export function bindSettingsPopover(pop) {
  pop.addEventListener('click', e => {
    const seg = e.target.closest('[data-set-seg]');
    if (seg) {
      const b = e.target.closest('[data-set-val]');
      if (!b) return;
      const key = seg.dataset.setSeg, val = b.dataset.setVal;
      if (key === 'theme') {
        setPref('theme', val);
        if (CV.actions.applyTheme) CV.actions.applyTheme();
      } else if (key === 'wireStyle') {
        setPref('wireStyle', val);
        if (CV.hooks.draw) CV.hooks.draw();
      } else if (key === 'lines') {
        S.linesMode = val;
        if (CV.hooks.draw) CV.hooks.draw();
        if (CV.actions.syncWiresLabel) CV.actions.syncWiresLabel();
      }
      renderSettingsPopover();
      return;
    }
    const tog = e.target.closest('[data-set-tog]');
    if (tog) {
      const k = tog.dataset.setTog;
      const p = getPrefs();
      setPref(k, !p[k]);
      if (k === 'minimap' && CV.hooks.syncMinimapVisibility) CV.hooks.syncMinimapVisibility();
      renderSettingsPopover();
      if (CV.hooks.draw) CV.hooks.draw();
    }
  });
  pop.addEventListener('change', e => {
    if (e.target.id === 'cv-set-tidy-mode') setPref('tidyMode', e.target.value);
  });
}

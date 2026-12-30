import { api, esc, toast, STATUS_META } from './api.js';
import { S } from './state.js';
import { openSceneInStory, openSceneInStoryboard, openSceneInCanvas } from './scene_links.js';
import { ensureH3ImageTermsAccepted, ensurePodTermsForModel } from './prompt_refine_ui.js';
import { formatMoneyMicros, modelCostRangeLabel } from './cv_image_studio.js';

// Dedicated body-level fixed light overlays — never openModal / #modal-root, so Story, Storyboard,
// Canvas, Large Shot and any parent modal stay intact underneath.
// Stack z-indices: #sm-overlay 1000 < #cont-overlay 1010 < #epm-overlay 1020.

let overlayStack = [];
let smState = null;
let epmState = null;
let contState = null;
let boardDataDirty = false;
let smInlineStylesDone = false;

function ensureSmInlineStyles() {
  if (smInlineStylesDone || document.getElementById('sm-pro-inline')) { smInlineStylesDone = true; return; }
  smInlineStylesDone = true;
  const st = document.createElement('style');
  st.id = 'sm-pro-inline';
  st.textContent = `
    #sm-overlay, #epm-overlay, #cont-overlay { position: fixed; inset: 0; display: flex; align-items: center; justify-content: center; padding: 20px; box-sizing: border-box; background: rgba(28,26,23,0.26); font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: #1d1d1f; }
    #sm-overlay { z-index: 1000; } #cont-overlay { z-index: 1010; } #epm-overlay { z-index: 1020; }
    .sm-card, .epm-card, .cont2-card { background: #fff; color: #1d1d1f; border: 1px solid #e5e3de; border-radius: 14px; box-shadow: 0 24px 64px rgba(0,0,0,0.18); display: flex; flex-direction: column; overflow: hidden; box-sizing: border-box; }
    .sm-card { width: min(1240px, 96vw); height: min(860px, 92vh); } .epm-card { width: min(1060px, 95vw); max-height: min(860px, 92vh); } .cont2-card { width: min(1140px, 95vw); max-height: min(880px, 92vh); }
    .sm-head, .epm-head, .cont2-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 13px 20px; border-bottom: 1px solid #eceae5; background: #fff; flex-shrink: 0; }
    .sm-controls, .sm-summary, .sm-bulk-wrap, .sm-pager, .cont2-filters, .cont2-summary { flex-shrink: 0; padding: 9px 18px; border-bottom: 1px solid #eceae5; background: #faf9f7; }
    .sm-controls, .sm-bulk-row, .sm-pager, .cont2-filters { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .sm-summary { display: flex; align-items: center; gap: 14px; flex-wrap: wrap; font-size: 12.5px; color: #33322e; }
    .sm-table-wrap, .epm-table-wrap, .cont2-scroll { flex: 1; min-height: 0; overflow: auto; background: #fff; }
    .sm-table, .epm-table, .cont2-ep-table { width: 100%; border-collapse: separate; border-spacing: 0; font-size: 12px; color: #1d1d1f; }
    .sm-table thead th, .epm-table thead th, .cont2-ep-table thead th { position: sticky; top: 0; z-index: 2; background: #faf9f7; text-align: left; font-weight: 600; color: #55534e; font-size: 11.5px; padding: 9px 10px; border-bottom: 1px solid #e5e3de; white-space: nowrap; }
    .sm-table tbody td, .epm-table tbody td, .cont2-ep-table tbody td { padding: 8px 10px; border-bottom: 1px solid #f0eee9; vertical-align: middle; color: #1d1d1f; }
    .sm-issues { display: inline-block; min-width: 22px; text-align: center; padding: 2px 7px; border-radius: 999px; font-size: 11.5px; font-weight: 600; background: #f4f3ef; color: #8a887f; }
    .sm-issues.has-issues { background: #fff4d6; color: #8a5a00; border: 1px solid #f0dc9e; }
    .sm-card .btn, .epm-card .btn, .cont2-card .btn { background: #fff; color: #1d1d1f; border-color: #d9d6cf; }
    .sm-card .btn.primary, .epm-card .btn.primary, .cont2-card .btn.primary { background: #181818; color: #fff; border-color: #181818; }
    .sm-card .inp, .sm-card .sel, .epm-card .inp, .epm-card .sel, .cont2-card .inp, .cont2-card .sel { background: #fff; color: #1d1d1f; border-color: #d9d6cf; }
    .sm-inline-panel { flex-shrink: 0; margin: 8px 18px 0; padding: 11px 13px; border-radius: 9px; background: #fffaf0; border: 1px solid #eedcb4; color: #5c450b; font-size: 12px; line-height: 1.5; }
    #sm-stage-panel { background: #f7f8fc; border-color: #dfe3f0; color: #2c3145; }
    .epm-body { padding: 16px 20px; overflow-y: auto; display: flex; flex-direction: column; gap: 16px; }
    .epm-kind-btn { border: 1px solid #d9d6cf; background: #fff; color: #1d1d1f; border-radius: 8px; padding: 7px 14px; font-size: 12.5px; font-weight: 500; cursor: pointer; }
    .epm-kind-btn.active { background: #f5ecd8; border-color: #d5b267; color: #4a3404; font-weight: 650; }
    .cont2-pill { border: 1px solid #dcd9d2; background: #fff; color: #45443f; border-radius: 999px; padding: 4px 11px; font-size: 12px; cursor: pointer; }
    .cont2-pill.active { background: #1d1d1f; border-color: #1d1d1f; color: #fff; font-weight: 600; }
  `;
  document.head.appendChild(st);
}

function registerOverlay(el, closeFn) {
  const entry = { el, close: closeFn, onKey: null };
  entry.onKey = (e) => {
    if (!el.isConnected) { unregisterOverlay(entry); return; }
    if (e.key !== 'Escape') return;
    const live = overlayStack.filter(o => o.el && o.el.isConnected);
    const top = live[live.length - 1];
    if (top !== entry) return;
    e.preventDefault();
    e.stopPropagation();
    closeFn();
  };
  overlayStack = overlayStack.filter(o => o.el && o.el.isConnected);
  overlayStack.push(entry);
  document.addEventListener('keydown', entry.onKey, true);
}

function unregisterOverlay(entry) {
  overlayStack = overlayStack.filter(o => o !== entry);
  document.removeEventListener('keydown', entry.onKey, true);
}

function attachOverlayCloseBehavior(overlay, closeFn) {
  let entry = overlayStack.find(o => o.el === overlay);
  if (!entry) { registerOverlay(overlay, closeFn); entry = overlayStack[overlayStack.length - 1]; }
  overlay.addEventListener('mousedown', (e) => {
    if (e.target === overlay) closeFn();
  });
}

function cleanupOverlayById(id, extraCleanup) {
  const el = document.getElementById(id);
  const entry = overlayStack.find(o => o.el && o.el.id === id);
  if (entry) unregisterOverlay(entry);
  if (el) el.remove();
  if (extraCleanup) extraCleanup();
}

function markBoardDirty() {
  boardDataDirty = true;
  S.sbLoadedOnce = false;
  try { window.dispatchEvent(new CustomEvent('flick:sb-index-dirty')); } catch {}
}

function maybeRefreshStoryboardAfterClose() {
  if (!boardDataDirty) return;
  boardDataDirty = false;
  if (S.tab === 'storyboard' && window.__appActions && window.__appActions.refreshCurrentView) {
    Promise.resolve(window.__appActions.refreshCurrentView(false)).catch(() => {});
  }
}

function safeRefreshBundle() {
  if (window.__appActions && window.__appActions.refreshBundle) {
    try { Promise.resolve(window.__appActions.refreshBundle()).catch(() => {}); } catch {}
  }
  if (window.__appActions && window.__appActions.refreshTopbar) {
    try { window.__appActions.refreshTopbar(); } catch {}
  }
}

function statusLabel(st) {
  return (STATUS_META[st] && STATUS_META[st].label) || st || 'To do';
}

function extraSceneStatuses(items) {
  const set = new Set(Object.keys(STATUS_META));
  ((S.sceneTiles || []) || []).forEach(t => {
    const r = (t && (t.row || t)) || {};
    if (r.status && !set.has(r.status)) set.add(r.status);
  });
  (items || []).forEach(r => { if (r.status && !set.has(r.status)) set.add(r.status); });
  return Array.from(set);
}

function statusOptionsHtml(selected, includeAll, items) {
  const keys = extraSceneStatuses(items);
  const allOpt = includeAll ? `<option value="" ${!selected ? 'selected' : ''}>All statuses</option>` : `<option value="" ${!selected ? 'selected' : ''}>Status…</option>`;
  return allOpt + keys.map(k => `<option value="${esc(k)}" ${selected === k ? 'selected' : ''}>${esc(statusLabel(k))}</option>`).join('');
}

function episodeOptionsHtml(eps, selected, allLabel) {
  return `<option value="" ${!selected ? 'selected' : ''}>${esc(allLabel)}</option>` + (eps || []).map(ep =>
    `<option value="${esc(ep.id)}" ${selected === ep.id ? 'selected' : ''}>Ep ${esc(String(ep.episode_num))}${ep.title ? ': ' + esc(ep.title) : ''}</option>`
  ).join('');
}

function fmtEstDur(ms) {
  const totalSec = Math.max(0, Math.round((Number(ms) || 0) / 1000));
  if (totalSec < 60) return `${totalSec}s`;
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}m ${s}s`;
}

function fmtModelCostHint(m) {
  if (!m) return 'Est. n/a';
  if (m.provider === 'local') return 'Free';
  if (m.pricing_mode === 'hourly_pod' || m.pricing_mode === 'token_image') return modelCostRangeLabel(m);
  if (m.cost_usd_micros) return formatMoneyMicros(m.cost_usd_micros);
  if (Number(m.est_cost_cents) > 0) return formatMoneyMicros(Number(m.est_cost_cents) * 10000);
  return 'Est. n/a';
}

/* ============================ Scene Manager ============================ */

export async function openSceneManagerModal(opts = {}) {
  ensureSmInlineStyles();
  closeSceneManager();
  const pid = S.projectId;
  if (!pid) { toast('Open a project first', true); return; }

  smState = {
    page: 1,
    limit: [25, 50, 100].includes(Number(opts.limit)) ? Number(opts.limit) : 50,
    q: '',
    status: opts.status || '',
    episodeId: opts.episodeId || '',
    sort: 'ord',
    onlyIssues: !!opts.onlyIssues,
    items: [],
    total: 0,
    totalPages: 1,
    totalRuntime: 0,
    targetRuntime: (S.bundle && S.bundle.target_runtime_minutes) || 120,
    openIssuesTotal: 0,
    episodes: [],
    projectKind: (S.bundle && S.bundle.project_kind) || 'feature',
    selectedIds: new Set(),
    seq: 0,
    renumberOpen: false,
    stageOpen: false,
  };
  const st = smState;

  const overlay = document.createElement('div');
  overlay.id = 'sm-overlay';
  overlay.style.zIndex = '1000';
  overlay.innerHTML = `
    <div class="sm-card" role="dialog" aria-modal="true" aria-label="Scene Manager">
      <div class="sm-head">
        <div>
          <div class="sm-title" style="font-size:16px;font-weight:650;color:#141413">Scene Manager</div>
          <div class="sm-sub" style="font-size:12px;color:#6b6a65;margin-top:2px">Browse, filter, reassign episodes and stage frames across large scripts</div>
        </div>
        <div style="display:flex;align-items:center;gap:8px">
          <button type="button" class="btn ghost sm" id="sm-open-episodes">Episodes &amp; format…</button>
          <button type="button" class="btn ghost sm" id="sm-refresh" title="Reload scene list">Refresh</button>
          <button type="button" class="btn ghost sm" id="sm-close" aria-label="Close scene manager">Close</button>
        </div>
      </div>
      <div class="sm-controls">
        <input type="text" class="inp" id="sm-q" placeholder="Search heading, location, synopsis…" style="width:230px;padding:6px 9px;font-size:12px" />
        <select class="sel" id="sm-ep" style="width:auto;max-width:230px;padding:5px 8px;font-size:12px">${episodeOptionsHtml([], st.episodeId, 'All episodes')}</select>
        <select class="sel" id="sm-status" style="width:auto;padding:5px 8px;font-size:12px">${statusOptionsHtml(st.status, true, [])}</select>
        <select class="sel" id="sm-sort" style="width:auto;padding:5px 8px;font-size:12px" title="Sort scenes">
          <option value="ord">Script order</option>
          <option value="scene_num">Scene number</option>
          <option value="runtime_desc">Runtime: longest first</option>
          <option value="shots_desc">Shots: most first</option>
          <option value="issues_desc">Issues: most first</option>
        </select>
        <label style="display:inline-flex;align-items:center;gap:6px;font-size:12px;color:#33322e;cursor:pointer;white-space:nowrap">
          <input type="checkbox" id="sm-issues-only" /> Only scenes with continuity issues
        </label>
      </div>
      <div class="sm-summary" id="sm-summary"><span class="muted">Loading scenes…</span></div>
      <div class="sm-table-wrap">
        <table class="sm-table">
          <thead><tr>
            <th style="width:36px;text-align:center"><input type="checkbox" id="sm-chk-page" title="Toggle page selection" /></th>
            <th>Scene</th><th>Episode</th><th>Location / time</th><th>Lines</th><th>Shots</th><th>Est. runtime</th><th>Status</th><th>Issues</th><th>Actions</th>
          </tr></thead>
          <tbody id="sm-tbody"></tbody>
        </table>
      </div>
      <div class="sm-inline-panel" id="sm-renumber-confirm" style="display:none">
        <div id="sm-renumber-scope-text" style="margin-bottom:8px"></div>
        <button type="button" class="btn sm primary" id="sm-renumber-go">Confirm renumber</button>
      </div>
      <div class="sm-inline-panel" id="sm-stage-panel" style="display:none">
        <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
          <label style="display:flex;align-items:center;gap:6px;font-weight:600">Frame model
            <select class="sel" id="sm-stage-model" style="width:auto;min-width:240px;padding:5px 8px;font-size:12px"></select>
          </label>
          <button type="button" class="btn primary sm" id="sm-stage-go">Stage missing frames</button>
          <span style="font-size:11.5px;color:#55534e">Uses normal approval policy &amp; daily budget cap. Selected scenes staged in batches of up to 50.</span>
        </div>
      </div>
      <div class="sm-bulk-wrap" style="border-top:1px solid #eceae5;border-bottom:0;border-top-width:1px">
        <div class="sm-bulk-row" style="margin-bottom:8px">
          <span id="sm-sel-count">0 selected</span>
          <button type="button" class="btn ghost sm" id="sm-sel-page">Select page</button>
          <button type="button" class="btn ghost sm" id="sm-sel-all" title="Select up to 500 scenes matching current filters across all pages">Select all matching</button>
          <button type="button" class="btn ghost sm" id="sm-sel-clear">Clear</button>
          <span id="sm-bulk-result"></span>
        </div>
        <div class="sm-bulk-row">
          <select class="sel" id="sm-bulk-status-val" style="width:auto;padding:5px 8px;font-size:12px">${statusOptionsHtml('', false, [])}</select>
          <button type="button" class="btn sm" id="sm-bulk-status-btn">Set status</button>
          <select class="sel" id="sm-bulk-ep-val" style="width:auto;max-width:220px;padding:5px 8px;font-size:12px">${episodeOptionsHtml([], '', 'Move to episode…')}</select>
          <button type="button" class="btn sm" id="sm-bulk-ep-btn">Move to episode</button>
          <span style="width:1px;height:20px;background:#e5e3de;margin:0 3px"></span>
          <button type="button" class="btn ghost sm" id="sm-renumber-btn">Renumber sequentially…</button>
          <button type="button" class="btn ghost sm" id="sm-stage-btn">Stage missing frames…</button>
        </div>
      </div>
      <div class="sm-pager" style="justify-content:flex-end">
        <button type="button" class="btn ghost sm" id="sm-prev">‹ Prev</button>
        <span id="sm-page-label" style="font-size:12px;font-weight:600;min-width:110px;text-align:center">Page 1 of 1</span>
        <button type="button" class="btn ghost sm" id="sm-next">Next ›</button>
        <select class="sel" id="sm-limit" style="width:auto;padding:5px 8px;font-size:12px">
          ${[25, 50, 100].map(n => `<option value="${n}" ${st.limit === n ? 'selected' : ''}>${n} per page</option>`).join('')}
        </select>
      </div>
    </div>`;
  document.body.appendChild(overlay);

  const close = () => closeSceneManager();
  attachOverlayCloseBehavior(overlay, close);
  overlay.querySelector('#sm-close').onclick = close;

  let qTimer = null;
  const qInp = overlay.querySelector('#sm-q');
  qInp.oninput = () => {
    clearTimeout(qTimer);
    qTimer = setTimeout(() => {
      st._qTimer = null;
      if (smState !== st) return;
      st.q = qInp.value;
      st.page = 1;
      loadSmData().catch(err => toast(err.message, true));
    }, 250);
    st._qTimer = qTimer;
  };

  overlay.querySelector('#sm-ep').onchange = (e) => {
    st.episodeId = e.target.value;
    st.page = 1;
    loadSmData().catch(err => toast(err.message, true));
  };
  overlay.querySelector('#sm-status').onchange = (e) => {
    st.status = e.target.value;
    st.page = 1;
    loadSmData().catch(err => toast(err.message, true));
  };
  overlay.querySelector('#sm-sort').onchange = (e) => {
    st.sort = e.target.value || 'ord';
    st.page = 1;
    loadSmData().catch(err => toast(err.message, true));
  };
  overlay.querySelector('#sm-issues-only').onchange = (e) => {
    st.onlyIssues = e.target.checked;
    st.page = 1;
    loadSmData().catch(err => toast(err.message, true));
  };
  overlay.querySelector('#sm-refresh').onclick = () => {
    loadSmEpisodesList().then(() => loadSmData()).catch(err => toast(err.message, true));
  };

  overlay.querySelector('#sm-prev').onclick = () => {
    if (st.page > 1) { st.page -= 1; loadSmData().catch(err => toast(err.message, true)); }
  };
  overlay.querySelector('#sm-next').onclick = () => {
    if (st.page < st.totalPages) { st.page += 1; loadSmData().catch(err => toast(err.message, true)); }
  };
  overlay.querySelector('#sm-limit').onchange = (e) => {
    const n = parseInt(e.target.value, 10);
    st.limit = [25, 50, 100].includes(n) ? n : 50;
    st.page = 1;
    loadSmData().catch(err => toast(err.message, true));
  };

  const chkPage = overlay.querySelector('#sm-chk-page');
  chkPage.onchange = () => {
    const on = chkPage.checked;
    st.items.forEach(r => { if (on) st.selectedIds.add(r.id); else st.selectedIds.delete(r.id); });
    renderSmTableAndCounts();
  };

  const tbody = overlay.querySelector('#sm-tbody');
  tbody.onchange = (e) => {
    const cb = e.target && e.target.closest ? e.target.closest('.sm-chk[data-sm-chk]') : null;
    if (!cb) return;
    const id = cb.dataset.smChk;
    if (cb.checked) st.selectedIds.add(id); else st.selectedIds.delete(id);
    updateSmSelUi();
  };
  tbody.onclick = (e) => {
    const btn = e.target && e.target.closest ? e.target.closest('[data-sm-jump]') : null;
    if (!btn || btn.disabled) return;
    const id = btn.dataset.id;
    const kind = btn.dataset.smJump;
    if (!id) return;
    closeSceneManagerInternal(true);
    if (kind === 'story') Promise.resolve(openSceneInStory(id)).catch(err => toast(err.message, true));
    else if (kind === 'board') Promise.resolve(openSceneInStoryboard(id)).catch(err => toast(err.message, true));
    else if (kind === 'canvas') Promise.resolve(openSceneInCanvas(id)).catch(err => toast(err.message, true));
  };

  overlay.querySelector('#sm-open-episodes').onclick = () => {
    openEpisodesModal({ onChange: () => { loadSmEpisodesList().then(() => loadSmData()).catch(() => {}); } });
  };

  overlay.querySelector('#sm-sel-page').onclick = () => {
    if (!st.items.length) return;
    const allSel = st.items.every(r => st.selectedIds.has(r.id));
    st.items.forEach(r => { if (allSel) st.selectedIds.delete(r.id); else st.selectedIds.add(r.id); });
    renderSmTableAndCounts();
  };
  overlay.querySelector('#sm-sel-clear').onclick = () => {
    st.selectedIds.clear();
    renderSmTableAndCounts();
  };
  overlay.querySelector('#sm-sel-all').onclick = async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    let added = 0;
    let capped = false;
    try {
      for (let p = 1; p <= 5; p++) {
        const q = buildSmQueryParams({ page: p, limit: 100 });
        const res = await api(`/api/v1/projects/${pid}/scene-manager?${q.toString()}`);
        const rows = res && Array.isArray(res.items) ? res.items : [];
        rows.forEach(r => { if (!st.selectedIds.has(r.id)) { st.selectedIds.add(r.id); added++; } });
        if (st.selectedIds.size >= 500 || p >= (Number(res.total_pages) || 1) || rows.length === 0) {
          if (st.selectedIds.size >= 500 && Number(res.total_pages) > p) capped = true;
          break;
        }
      }
      if (st.selectedIds.size > 500) {
        st.selectedIds = new Set(Array.from(st.selectedIds).slice(0, 500));
      }
      renderSmTableAndCounts();
      toast(capped ? 'Selected first 500 matching scenes (cap)' : `Selected ${st.selectedIds.size} matching scene(s)`);
    } catch (err) { toast(err.message, true); }
    finally { btn.disabled = false; }
  };

  const runBulk = async (body, btn) => {
    if (btn) btn.disabled = true;
    try {
      const payload = Object.assign({ scene_ids: [], action: '', value: '', episode_id: '', act_id: '', model: '', provider: '' }, body);
      const res = await api(`/api/v1/projects/${pid}/scenes/bulk-manage`, 'POST', payload);
      markBoardDirty();
      safeRefreshBundle();
      await loadSmData();
      return res;
    } finally { if (btn && btn.isConnected) btn.disabled = false; }
  };

  overlay.querySelector('#sm-bulk-status-btn').onclick = async (e) => {
    const ids = Array.from(st.selectedIds);
    if (!ids.length) { toast('Select at least one scene first', true); return; }
    const val = overlay.querySelector('#sm-bulk-status-val').value;
    if (!val) { toast('Choose a status to set', true); return; }
    try {
      const res = await runBulk({ scene_ids: ids, action: 'set_status', value: val }, e.currentTarget);
      const msg = `Updated ${Number(res.updated || 0)} scene(s) to ${statusLabel(val)}`;
      showSmResult(msg);
      toast(msg);
    } catch (err) { toast(err.message, true, 5000); }
  };

  overlay.querySelector('#sm-bulk-ep-btn').onclick = async (e) => {
    const ids = Array.from(st.selectedIds);
    if (!ids.length) { toast('Select at least one scene first', true); return; }
    const epId = overlay.querySelector('#sm-bulk-ep-val').value;
    if (!epId) { toast('Choose an episode to move scenes to', true); return; }
    try {
      const res = await runBulk({ scene_ids: ids, action: 'move_to_episode', episode_id: epId }, e.currentTarget);
      const msg = `Moved ${Number(res.updated || 0)} scene(s) to episode`;
      showSmResult(msg);
      toast(msg);
      await loadSmEpisodesList();
    } catch (err) { toast(err.message, true, 5000); }
  };

  const renumberConfirm = overlay.querySelector('#sm-renumber-confirm');
  overlay.querySelector('#sm-renumber-btn').onclick = () => {
    st.renumberOpen = !st.renumberOpen;
    renumberConfirm.style.display = st.renumberOpen ? 'block' : 'none';
    updateSmRenumberText();
  };
  overlay.querySelector('#sm-renumber-go').onclick = async (e) => {
    const epId = overlay.querySelector('#sm-ep').value || '';
    try {
      const res = await runBulk({ scene_ids: [], action: 'renumber', episode_id: epId }, e.currentTarget);
      const msg = `Renumbered ${Number(res.updated || 0)} scene(s) ${epId ? 'in selected episode' : 'across project'}`;
      showSmResult(msg);
      toast(msg);
      st.renumberOpen = false;
      renumberConfirm.style.display = 'none';
    } catch (err) { toast(err.message, true, 5000); }
  };

  const stagePanel = overlay.querySelector('#sm-stage-panel');
  overlay.querySelector('#sm-stage-btn').onclick = () => {
    st.stageOpen = !st.stageOpen;
    stagePanel.style.display = st.stageOpen ? 'block' : 'none';
    populateSmStageModels().catch(() => {});
  };

  overlay.querySelector('#sm-stage-go').onclick = async (e) => {
    const btn = e.currentTarget;
    const ids = Array.from(st.selectedIds);
    if (!ids.length) { toast('Select at least one scene to stage missing frames for', true); return; }
    const modelSel = overlay.querySelector('#sm-stage-model');
    const model = modelSel ? modelSel.value : '';
    if (!model) { toast('Choose a frame model', true); return; }
    const mInfo = (S.models || []).find(m => m.id === model);
    const opt = modelSel.selectedOptions && modelSel.selectedOptions[0];
    const provider = (mInfo && mInfo.provider) || (opt && opt.dataset.provider) || '';
    if (model === 'minimax-h3-image') {
      const ok = await ensureH3ImageTermsAccepted();
      if (!ok) return;
    }
    if (!(await ensurePodTermsForModel(model))) return;
    btn.disabled = true;
    btn.textContent = 'Staging…';
    let staged = 0, skipped = 0, totalCostCents = 0, approvalId = '';
    let batchesDone = 0;
    const batches = Math.ceil(ids.length / 50);
    try {
      for (let i = 0; i < ids.length; i += 50) {
        const chunk = ids.slice(i, i + 50);
        const res = await api(`/api/v1/projects/${pid}/scenes/bulk-manage`, 'POST', {
          scene_ids: chunk,
          action: 'stage_missing_frames',
          value: '',
          episode_id: '',
          act_id: '',
          model,
          provider,
        });
        batchesDone++;
        staged += Number(res && res.staged || 0);
        skipped += Number(res && res.skipped || 0);
        totalCostCents += Number(res && res.total_cost_cents || 0);
        if (!approvalId && res && res.approval_id) approvalId = res.approval_id;
      }
      markBoardDirty();
      safeRefreshBundle();
      if (window.__appActions && window.__appActions.triggerPoll) { try { window.__appActions.triggerPoll(); } catch {} }
      const costTxt = formatMoneyMicros(totalCostCents * 10000);
      const summary = `Staged ${staged} frame job(s) across ${batchesDone}/${batches} batch(es) · skipped ${skipped} · est. ${costTxt}${approvalId ? ` · Approval required (id: ${approvalId})` : ''}`;
      showSmResult(summary);
      toast(staged > 0 ? `Staged ${staged} missing frame job(s)${approvalId ? ' — approval requested' : ''} · est. ${costTxt}` : 'All selected scenes already have frames staged or completed');
      await loadSmData();
    } catch (err) {
      const partial = batchesDone > 0 ? `Partial: staged ${staged} before error — ` : '';
      showSmResult(partial + (err.message || 'Staging failed'));
      toast(partial + (err.message || 'Staging failed'), true, 6000);
      if (batchesDone > 0) { markBoardDirty(); await loadSmData().catch(() => {}); }
    } finally {
      if (btn.isConnected) { btn.disabled = false; btn.textContent = 'Stage missing frames'; }
    }
  };

  // Initial data + episodes + models in parallel where independent
  loadSmEpisodesList().then(() => {
    if (smState !== st) return;
    const epSel = overlay.querySelector('#sm-ep');
    epSel.innerHTML = episodeOptionsHtml(st.episodes, st.episodeId, 'All episodes');
    epSel.value = st.episodeId || '';
    const bulkEpSel = overlay.querySelector('#sm-bulk-ep-val');
    const prevBulkEp = bulkEpSel.value;
    bulkEpSel.innerHTML = episodeOptionsHtml(st.episodes, prevBulkEp, 'Move to episode…');
    bulkEpSel.value = prevBulkEp && st.episodes.some(e => e.id === prevBulkEp) ? prevBulkEp : '';
  }).catch(() => {});
  populateSmStageModels().catch(() => {});
  await loadSmData();
}

function buildSmQueryParams(overrides = {}) {
  const st = smState || {};
  const q = new URLSearchParams({
    page: String(overrides.page || st.page || 1),
    limit: String(overrides.limit || st.limit || 50),
    q: st.q || '',
    status: st.status || '',
    episode_id: st.episodeId || '',
    sort: st.sort || 'ord',
  });
  if (st.onlyIssues) q.set('only_issues', '1');
  return q;
}

async function loadSmEpisodesList() {
  if (!S.projectId) return [];
  try {
    const res = await api(`/api/v1/projects/${S.projectId}/episodes`);
    if (!smState) return [];
    smState.episodes = res && Array.isArray(res.items) ? res.items : (Array.isArray(res) ? res : []);
    if (res && res.project_kind) smState.projectKind = res.project_kind;
    return smState.episodes;
  } catch { return []; }
}

function refreshSmEpisodeSelects() {
  if (!smState) return;
  const ov = document.getElementById('sm-overlay');
  if (!ov) return;
  const st = smState;
  const epSel = ov.querySelector('#sm-ep');
  if (epSel) { epSel.innerHTML = episodeOptionsHtml(st.episodes, st.episodeId, 'All episodes'); epSel.value = st.episodeId || ''; }
  const bulkEp = ov.querySelector('#sm-bulk-ep-val');
  if (bulkEp) {
    const cur = bulkEp.value;
    bulkEp.innerHTML = episodeOptionsHtml(st.episodes, cur, 'Move to episode…');
    bulkEp.value = cur && st.episodes.some(e => e.id === cur) ? cur : '';
  }
}

async function loadSmData() {
  const st = smState;
  if (!st || !S.projectId) return;
  const pid = S.projectId;
  const seq = ++st.seq;
  const fetchOnce = async () => api(`/api/v1/projects/${pid}/scene-manager?${buildSmQueryParams().toString()}`);
  try {
    let res = await fetchOnce();
    if (smState !== st || seq !== st.seq || S.projectId !== pid) return;
    if (Number(res.total_pages) >= 1 && st.page > Number(res.total_pages)) {
      st.page = Number(res.total_pages);
      res = await fetchOnce();
      if (smState !== st || seq !== st.seq) return;
    }
    st.items = (res && Array.isArray(res.items) ? res.items : []).map(r => (r && r.row) || r).filter(Boolean);
    st.total = Number(res && res.total) || 0;
    st.totalPages = Math.max(1, Number(res && res.total_pages) || 1);
    if (res && res.page) st.page = Number(res.page) || st.page;
    st.totalRuntime = Number(res && res.total_runtime_minutes) || 0;
    st.targetRuntime = Number(res && res.target_runtime_minutes) || st.targetRuntime || 120;
    st.openIssuesTotal = Number(res && res.open_issues_total) || 0;
    renderSmTableAndCounts();
  } catch (e) {
    if (smState !== st) return;
    const tb = document.getElementById('sm-tbody');
    if (tb) tb.innerHTML = `<tr><td colspan="10" style="padding:24px;text-align:center;color:#a12c22">${esc(e.message || 'Could not load scenes')}</td></tr>`;
  }
}

function updateSmSelUi() {
  const st = smState;
  if (!st) return;
  const ov = document.getElementById('sm-overlay');
  if (!ov) return;
  const selCount = st.selectedIds.size;
  const lbl = ov.querySelector('#sm-sel-count');
  if (lbl) lbl.textContent = `${selCount} selected${selCount ? ' across pages' : ''}`;
  ov.querySelectorAll('.sm-chk[data-sm-chk]').forEach(cb => { cb.checked = st.selectedIds.has(cb.dataset.smChk); });
  const pageAll = st.items.length > 0 && st.items.every(r => st.selectedIds.has(r.id));
  const chkPage = ov.querySelector('#sm-chk-page');
  if (chkPage) { chkPage.checked = pageAll; chkPage.indeterminate = !pageAll && st.items.some(r => st.selectedIds.has(r.id)); }
  const sum = ov.querySelector('#sm-summary');
  if (sum && st.summaryHtml) sum.innerHTML = st.summaryHtml;
}

function renderSmTableAndCounts() {
  const st = smState;
  if (!st) return;
  const ov = document.getElementById('sm-overlay');
  if (!ov) return;
  const tb = ov.querySelector('#sm-tbody');
  if (!tb) return;

  const from = st.total > 0 ? (st.page - 1) * st.limit + 1 : 0;
  const to = st.total > 0 ? Math.min(st.total, from + st.items.length - 1) : 0;
  const selCount = st.selectedIds.size;
  st.summaryHtml = `
    <span>Showing <b>${from}–${to}</b> of <b>${st.total}</b> filtered scene(s)</span>
    <span>Est. runtime <b>${st.totalRuntime.toFixed(1)} min</b> vs target <b>${st.targetRuntime} min</b></span>
    <span><b>${st.openIssuesTotal}</b> open issue(s)</span>
    <span id="sm-summary-selected"><b>${selCount}</b> selected</span>`;

  tb.innerHTML = st.items.map(r => {
    const epLabel = r.episode_num ? `Ep ${r.episode_num}${r.episode_title ? ' · ' + r.episode_title : ''}` : (r.episode_id ? 'Linked episode' : '—');
    const issues = Number(r.issue_count) || 0;
    return `<tr class="sm-row" data-scene-id="${esc(r.id)}">
      <td style="text-align:center"><input type="checkbox" class="sm-chk" data-sm-chk="${esc(r.id)}" ${st.selectedIds.has(r.id) ? 'checked' : ''} /></td>
      <td style="min-width:200px">
        <div style="font-weight:650;color:#1d1d1f">#${esc(String(r.scene_num))}</div>
        <div style="color:#33322e;line-height:1.35">${esc(r.heading || r.location_name || 'Untitled scene')}</div>
      </td>
      <td style="white-space:nowrap;color:#45443f">${esc(epLabel)}</td>
      <td style="min-width:140px">
        <div>${esc(r.location_name || '—')}</div>
        <div class="muted" style="font-size:11px;color:#7a7870">${esc([r.int_ext, r.time_of_day].filter(Boolean).join(' · ') || '—')}</div>
      </td>
      <td style="font-variant-numeric:tabular-nums">${esc(String(r.line_count || 0))}</td>
      <td style="white-space:nowrap;font-variant-numeric:tabular-nums" title="Shots (${r.frame_done || 0} with frame, ${r.video_done || 0} with video)">${esc(String(r.shot_count || 0))} <span class="muted" style="font-size:11px;color:#7a7870">(${esc(String(r.frame_done || 0))}f/${esc(String(r.video_done || 0))}v)</span></td>
      <td style="white-space:nowrap;font-variant-numeric:tabular-nums">${esc(fmtEstDur(r.est_duration_ms))}</td>
      <td style="white-space:nowrap">${esc(statusLabel(r.status))}</td>
      <td><span class="sm-issues ${issues > 0 ? 'has-issues' : 'zero'}">${issues}</span></td>
      <td>
        <div class="sm-row-actions">
          <button type="button" class="btn ghost sm" data-sm-jump="story" data-id="${esc(r.id)}">Story</button>
          <button type="button" class="btn ghost sm" data-sm-jump="board" data-id="${esc(r.id)}">Board</button>
          <button type="button" class="btn ghost sm" data-sm-jump="canvas" data-id="${esc(r.id)}">Canvas</button>
        </div>
      </td>
    </tr>`;
  }).join('') || `<tr><td colspan="10" style="padding:28px;text-align:center;color:#7a7870">No scenes match the current filters.</td></tr>`;

  // Keep scene status options aware of any extra statuses present on server rows
  const statusSel = ov.querySelector('#sm-status');
  if (statusSel) {
    const keys = extraSceneStatuses(st.items);
    if (keys.length !== Array.from(statusSel.options).length - 1) {
      statusSel.innerHTML = statusOptionsHtml(st.status, true, st.items);
    }
  }

  updateSmSelUi();
  const pl = ov.querySelector('#sm-page-label');
  if (pl) pl.textContent = `Page ${st.page} of ${st.totalPages}`;
  const prev = ov.querySelector('#sm-prev');
  const next = ov.querySelector('#sm-next');
  if (prev) prev.disabled = st.page <= 1;
  if (next) next.disabled = st.page >= st.totalPages;
  updateSmRenumberText();
}

function updateSmRenumberText() {
  if (!smState) return;
  const ov = document.getElementById('sm-overlay');
  if (!ov) return;
  const el = ov.querySelector('#sm-renumber-scope-text');
  if (!el) return;
  const epId = (ov.querySelector('#sm-ep') || {}).value || '';
  if (epId) {
    const ep = smState.episodes.find(e => e.id === epId);
    el.textContent = `Scope: episode ${ep ? `Ep ${ep.episode_num}${ep.title ? ' — ' + ep.title : ''}` : 'filter'} — renumbers this episode's scenes 1..N ordered by script order (selection checkboxes not required).`;
  } else {
    el.textContent = 'Scope: entire project — renumbers all scenes in this project 1..N ordered by script order (selection checkboxes not required).';
  }
}

async function populateSmStageModels() {
  if (!Array.isArray(S.models) || !S.models.length) {
    try {
      const res = await api('/api/v1/models');
      S.models = Array.isArray(res) ? res : (res && res.items) || [];
    } catch { S.models = S.models || []; }
  }
  const ov = document.getElementById('sm-overlay');
  const sel = ov && ov.querySelector('#sm-stage-model');
  if (!sel) return;
  const cur = sel.value;
  const frameModels = (S.models || []).filter(m => m && m.kind === 'frame');
  const list = frameModels.length ? frameModels : (S.models || []).filter(m => m && m.kind !== 'video');
  sel.innerHTML = list.map(m => {
    const hint = fmtModelCostHint(m);
    const suffix = !m.available && m.provider !== 'local' ? ` — ${hint} (needs key)` : ` — ${hint}`;
    return `<option value="${esc(m.id)}" data-provider="${esc(m.provider || '')}" title="${esc(m.note || m.label || '')}">${esc((m.label || m.id) + suffix)}</option>`;
  }).join('');
  if (cur && list.some(m => m.id === cur)) sel.value = cur;
}

function showSmResult(text) {
  const ov = document.getElementById('sm-overlay');
  const el = ov && ov.querySelector('#sm-bulk-result');
  if (el) el.textContent = text;
}

function closeSceneManagerInternal(skipRefresh) {
  clearTimeout(smState && smState._qTimer);
  smState = null;
  cleanupOverlayById('sm-overlay');
  if (!skipRefresh) maybeRefreshStoryboardAfterClose();
}

export function closeSceneManager() {
  closeSceneManagerInternal(false);
}

/* ============================ Episodes & format modal ============================ */

export async function openEpisodesModal(opts = {}) {
  ensureSmInlineStyles();
  closeEpisodesModalInternal();
  const pid = S.projectId;
  if (!pid) { toast('Open a project first', true); return; }

  epmState = {
    items: [],
    project_kind: (S.bundle && S.bundle.project_kind) || 'feature',
    kind: (S.bundle && S.bundle.project_kind) || 'feature',
    target_runtime_minutes: (S.bundle && S.bundle.target_runtime_minutes) || 120,
    total_runtime_minutes: 0,
    onChange: typeof opts.onChange === 'function' ? opts.onChange : null,
  };
  const st = epmState;

  const overlay = document.createElement('div');
  overlay.id = 'epm-overlay';
  overlay.style.zIndex = '1020';
  overlay.innerHTML = `
    <div class="epm-card" role="dialog" aria-modal="true" aria-label="Episodes and format">
      <div class="epm-head">
        <div>
          <div class="epm-title-h">Format, episodes &amp; target runtime</div>
          <div class="epm-sub">Switch between Feature film and Web series. Deleting an episode never deletes its scenes.</div>
        </div>
        <button type="button" class="btn ghost sm" id="epm-close">Close</button>
      </div>
      <div class="epm-body">
        <div class="epm-format-box">
          <div class="epm-sec-lbl">Project format</div>
          <div class="epm-format-row">
            <button type="button" class="epm-kind-btn ${st.kind === 'feature' ? 'active' : ''}" id="epm-kind-feature">Feature film</button>
            <button type="button" class="epm-kind-btn ${st.kind === 'series' ? 'active' : ''}" id="epm-kind-series">Web series</button>
            <label style="display:flex;align-items:center;gap:6px;font-size:12px;color:#33322e;margin-left:6px">Target runtime (min)
              <input type="number" class="inp" id="epm-target-min" min="1" value="${esc(String(st.target_runtime_minutes || (st.kind === 'series' ? 45 : 120)))}" style="width:90px;padding:6px 8px" />
            </label>
            <button type="button" class="btn primary sm" id="epm-save-format">Save format</button>
            <span id="epm-format-note" style="font-size:12px;color:#6b6a65"></span>
          </div>
          <div class="epm-new-row">
            <span style="font-size:12px;font-weight:650">+ New episode</span>
            <input type="text" class="inp" id="epm-new-title" placeholder="Episode title" style="width:230px;padding:6px 9px;font-size:12px" />
            <input type="number" class="inp" id="epm-new-num" min="1" placeholder="Auto" title="Episode number (leave blank for Auto)" style="width:88px;padding:6px 8px;font-size:12px" />
            <label style="font-size:12px;color:#55534e;display:flex;align-items:center;gap:4px">Target min
              <input type="number" class="inp" id="epm-new-target" min="1" value="45" style="width:76px;padding:6px 8px;font-size:12px" />
            </label>
            <button type="button" class="btn sm" id="epm-new-btn">+ Add episode</button>
          </div>
        </div>
        <div>
          <div class="epm-sec-lbl" id="epm-list-lbl">Episodes</div>
          <div class="epm-table-wrap" style="border:1px solid #e5e3de;border-radius:10px;max-height:48vh;overflow:auto">
            <table class="epm-table">
              <thead><tr>
                <th>S/E</th><th>Title</th><th>Target min</th><th>Scenes</th><th>Est. runtime</th><th>Actions</th>
              </tr></thead>
              <tbody id="epm-tbody"></tbody>
            </table>
          </div>
        </div>
      </div>
    </div>`;
  document.body.appendChild(overlay);

  const close = () => closeEpisodesModal();
  attachOverlayCloseBehavior(overlay, close);
  overlay.querySelector('#epm-close').onclick = close;

  overlay.querySelector('#epm-kind-feature').onclick = () => {
    st.kind = 'feature';
    syncEpmKindUi();
    const tInp = overlay.querySelector('#epm-target-min');
    if (tInp && (!tInp.value || Number(tInp.value) === 45)) tInp.value = '120';
  };
  overlay.querySelector('#epm-kind-series').onclick = () => {
    st.kind = 'series';
    syncEpmKindUi();
    const tInp = overlay.querySelector('#epm-target-min');
    if (tInp && (!tInp.value || Number(tInp.value) === 120)) tInp.value = '45';
  };

  const applyEpListResponse = (res) => {
    if (epmState !== st) return;
    if (res) {
      if (Array.isArray(res.items)) st.items = res.items;
      if (res.project_kind) { st.project_kind = res.project_kind; st.kind = res.project_kind; }
      if (res.target_runtime_minutes !== undefined && res.target_runtime_minutes !== null) {
        st.target_runtime_minutes = Number(res.target_runtime_minutes) || st.target_runtime_minutes;
      }
      st.total_runtime_minutes = Number(res.total_runtime_minutes) || 0;
    }
    if (S.bundle) {
      S.bundle.project_kind = st.project_kind;
      S.bundle.target_runtime_minutes = st.target_runtime_minutes;
    }
    const tInp = overlay.querySelector('#epm-target-min');
    if (tInp) tInp.value = String(st.target_runtime_minutes || (st.kind === 'series' ? 45 : 120));
    syncEpmKindUi();
    renderEpmTable();
  };

  overlay.querySelector('#epm-save-format').onclick = async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    const kind = st.kind || 'feature';
    const tMin = parseInt(overlay.querySelector('#epm-target-min').value, 10) || (kind === 'series' ? 45 : 120);
    try {
      const res = await api(`/api/v1/projects/${pid}/series`, 'PATCH', { project_kind: kind, target_runtime_minutes: tMin });
      applyEpListResponse(res);
      markBoardDirty();
      safeRefreshBundle();
      const note = overlay.querySelector('#epm-format-note');
      if (note) note.textContent = 'Saved';
      toast('Format & target runtime saved');
      notifyEpmChanged(st);
    } catch (err) { toast(err.message || 'Could not save format', true, 5000); }
    finally { btn.disabled = false; }
  };

  overlay.querySelector('#epm-new-btn').onclick = async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      if (st.project_kind !== 'series') {
        const sw = await api(`/api/v1/projects/${pid}/series`, 'PATCH', { project_kind: 'series', target_runtime_minutes: 0 });
        applyEpListResponse(sw);
        toast('Switched project format to Web series');
      }
      const title = overlay.querySelector('#epm-new-title').value.trim();
      const numVal = parseInt(overlay.querySelector('#epm-new-num').value, 10) || 0;
      const targetVal = parseInt(overlay.querySelector('#epm-new-target').value, 10) || 45;
      await api(`/api/v1/projects/${pid}/episodes`, 'POST', { title, target_minutes: targetVal, episode_num: numVal });
      await loadEpmList();
      overlay.querySelector('#epm-new-title').value = '';
      overlay.querySelector('#epm-new-num').value = '';
      markBoardDirty();
      safeRefreshBundle();
      toast('Episode added');
      notifyEpmChanged(st);
    } catch (err) { toast(err.message || 'Could not create episode', true, 5000); }
    finally { btn.disabled = false; }
  };

  const tbody = overlay.querySelector('#epm-tbody');
  tbody.onchange = async (e) => {
    const t = e.target;
    if (!t || !t.dataset) return;
    const id = t.dataset.epId || (t.closest('tr.epm-row') && t.closest('tr.epm-row').dataset.epId);
    if (!id) return;
    try {
      if (t.hasAttribute('data-ep-title')) {
        await api(`/api/v1/episodes/${id}`, 'PATCH', { title: t.value });
        const ep = st.items.find(x => x.id === id);
        if (ep) ep.title = t.value;
        toast('Saved');
        notifyEpmChanged(st);
      } else if (t.hasAttribute('data-ep-target')) {
        const tm = Math.max(0, parseInt(t.value, 10) || 0);
        await api(`/api/v1/episodes/${id}`, 'PATCH', { target_minutes: tm });
        const ep = st.items.find(x => x.id === id);
        if (ep) ep.target_minutes = tm;
        toast('Saved');
        notifyEpmChanged(st);
      }
    } catch (err) { toast(err.message || 'Could not save episode', true, 4500); }
  };

  tbody.onclick = async (e) => {
    const t = e.target && e.target.closest ? e.target : null;
    if (!t) return;
    const scBtn = t.closest('[data-ep-scenes]');
    if (scBtn) {
      const epId = scBtn.dataset.epScenes;
      closeEpisodesModalInternal();
      closeSceneManagerInternal(true);
      boardDataDirty = false;
      try { sessionStorage.setItem('flick:sb-ep-filter', epId); } catch {}
      S.sbLoadedOnce = false;
      try {
        if (window.__appActions && window.__appActions.switchTab) await window.__appActions.switchTab('storyboard');
        window.dispatchEvent(new CustomEvent('flick:sb-episode-filter', { detail: { episodeId: epId } }));
      } catch (err) { toast(err.message || 'Could not open episode on Storyboard', true); }
      return;
    }
    const addBtn = t.closest('[data-ep-add-scene]');
    if (addBtn) {
      const epId = addBtn.dataset.epAddScene;
      addBtn.disabled = true;
      try {
        await api(`/api/v1/episodes/${epId}/scenes`, 'POST', { act_id: '', heading: 'INT. NEW SCENE - DAY' });
        await loadEpmList();
        markBoardDirty();
        safeRefreshBundle();
        toast('Scene added to episode');
        notifyEpmChanged(st);
      } catch (err) { toast(err.message || 'Could not add scene', true, 5000); }
      finally { if (addBtn.isConnected) addBtn.disabled = false; }
      return;
    }
    const delBtn = t.closest('[data-ep-del]');
    if (delBtn) {
      const epId = delBtn.dataset.epDel;
      if (delBtn.dataset.confirm !== '1') {
        delBtn.dataset.confirm = '1';
        delBtn.textContent = 'Confirm delete (keep scenes)';
        delBtn.style.borderColor = '#e6b980';
        delBtn.style.color = '#8a4b08';
        return;
      }
      delBtn.disabled = true;
      try {
        const res = await api(`/api/v1/episodes/${epId}`, 'DELETE');
        await loadEpmList();
        markBoardDirty();
        safeRefreshBundle();
        toast(`Episode deleted — scenes kept${res && res.unlinked_scenes ? ` (${res.unlinked_scenes} unlinked)` : ''}`);
        notifyEpmChanged(st);
      } catch (err) {
        delBtn.disabled = false;
        toast(err.message || 'Could not delete episode', true, 5000);
      }
    }
  };

  await loadEpmList();
}

function notifyEpmChanged(st) {
  if (st && epmState === st && typeof st.onChange === 'function') {
    try { st.onChange(); } catch {}
  }
}

function syncEpmKindUi() {
  if (!epmState) return;
  const ov = document.getElementById('epm-overlay');
  if (!ov) return;
  const bf = ov.querySelector('#epm-kind-feature');
  const bs = ov.querySelector('#epm-kind-series');
  if (bf) bf.classList.toggle('active', epmState.kind === 'feature');
  if (bs) bs.classList.toggle('active', epmState.kind === 'series');
}

async function loadEpmList() {
  if (!epmState || !S.projectId) return;
  const st = epmState;
  try {
    const res = await api(`/api/v1/projects/${S.projectId}/episodes`);
    if (epmState !== st) return;
    st.items = res && Array.isArray(res.items) ? res.items : (Array.isArray(res) ? res : []);
    if (res && res.project_kind) { st.project_kind = res.project_kind; st.kind = res.project_kind; }
    if (res && res.target_runtime_minutes !== undefined) st.target_runtime_minutes = Number(res.target_runtime_minutes) || st.target_runtime_minutes;
    st.total_runtime_minutes = Number(res && res.total_runtime_minutes) || 0;
    if (S.bundle) {
      S.bundle.project_kind = st.project_kind;
      S.bundle.target_runtime_minutes = st.target_runtime_minutes;
    }
    syncEpmKindUi();
    renderEpmTable();
  } catch (e) {
    const tb = document.getElementById('epm-tbody');
    if (tb) tb.innerHTML = `<tr><td colspan="6" style="text-align:center;padding:20px;color:#a12c22">${esc(e.message || 'Could not load episodes')}</td></tr>`;
  }
}

function renderEpmTable() {
  const st = epmState;
  const ov = document.getElementById('epm-overlay');
  const tb = ov && ov.querySelector('#epm-tbody');
  if (!st || !tb) return;
  const lbl = ov.querySelector('#epm-list-lbl');
  if (lbl) lbl.textContent = `Episodes (${st.items.length}) · Total est. runtime ${(Number(st.total_runtime_minutes) || 0).toFixed(1)} min`;
  tb.innerHTML = st.items.map(ep => {
    const runMin = Number(ep.runtime_minutes) || 0;
    return `<tr class="epm-row" data-ep-id="${esc(ep.id)}">
      <td style="white-space:nowrap;font-weight:600">S${esc(String(ep.season_num || 1))}/E${esc(String(ep.episode_num || 1))}</td>
      <td><input type="text" class="inp epm-title" data-ep-title="${esc(ep.id)}" data-ep-id="${esc(ep.id)}" value="${esc(ep.title || '')}" placeholder="Untitled episode" style="width:100%;min-width:170px;padding:5px 8px;font-size:12px" /></td>
      <td><input type="number" class="inp epm-target" data-ep-target="${esc(ep.id)}" data-ep-id="${esc(ep.id)}" min="1" value="${esc(String(ep.target_minutes || 45))}" style="width:80px;padding:5px 8px;font-size:12px" /></td>
      <td style="white-space:nowrap">${esc(String(ep.scene_count || 0))} scenes <span class="muted" style="font-size:11px;color:#7a7870">· ${esc(String(ep.shot_count || 0))} shots</span></td>
      <td style="white-space:nowrap">${runMin.toFixed(1) + ' min'}</td>
      <td><div style="display:flex;align-items:center;gap:5px;flex-wrap:wrap">
        <button type="button" class="btn ghost sm" data-ep-scenes="${esc(ep.id)}">Scenes</button>
        <button type="button" class="btn ghost sm" data-ep-add-scene="${esc(ep.id)}">+ Scene</button>
        <button type="button" class="btn ghost sm" data-ep-del="${esc(ep.id)}">Delete</button>
      </div></td>
    </tr>`;
  }).join('') || '<tr><td colspan="6" style="text-align:center;padding:20px;color:#7a7870">No episodes yet — click + New episode to create Episode 1.</td></tr>';
}

function closeEpisodesModalInternal() {
  epmState = null;
  cleanupOverlayById('epm-overlay');
}

function closeEpisodesModal() {
  closeEpisodesModalInternal();
}

/* ============================ Continuity report V2 ============================ */

const CONT_CATS = [
  ['all', 'All'],
  ['canon', 'Canon'],
  ['story', 'Story'],
  ['board', 'Board'],
  ['continuity', 'Continuity'],
  ['runtime', 'Runtime'],
];

function labelizeRule(rk) {
  return String(rk || 'rule').replace(/_/g, ' ').replace(/\b\w/g, ch => ch.toUpperCase());
}

export async function openContinuityModalV2() {
  ensureSmInlineStyles();
  closeContModal();
  const pid = S.projectId;
  if (!pid) { toast('Open a project first', true); return; }

  contState = {
    epId: '',
    ruleKind: '',
    cat: 'all',
    baseReport: null,
    findings: [],
    ruleKinds: [],
    byKey: new Map(),
  };
  const st = contState;

  const overlay = document.createElement('div');
  overlay.id = 'cont-overlay';
  overlay.style.zIndex = '1010';
  overlay.innerHTML = `
    <div class="cont2-card" role="dialog" aria-modal="true" aria-label="Continuity report">
      <div class="cont2-head">
        <div>
          <div class="cont2-title" style="font-size:16px;font-weight:650">Continuity &amp; Canon Report</div>
          <div class="cont2-sub" style="font-size:12px;color:#6b6a65;margin-top:2px">Canon speakers, script↔storyboard coverage, prop/location state and episode runtime pacing</div>
        </div>
        <button type="button" class="btn ghost sm" id="cont-close">Close</button>
      </div>
      <div class="cont2-summary" id="cont-summary">
        <div class="cont2-cards">
          <div class="cont2-stat"><span class="cont2-stat-lbl">Open findings</span><span class="cont2-stat-val" id="cont-open-count">0</span></div>
          <div class="cont2-stat"><span class="cont2-stat-lbl">Total runtime</span><span class="cont2-stat-val" id="cont-runtime-min">0.0 min</span></div>
          <div class="cont2-stat"><span class="cont2-stat-lbl">Target runtime</span><span class="cont2-stat-val" id="cont-target-min">—</span></div>
          <div class="cont2-stat"><span class="cont2-stat-lbl">Scenes</span><span class="cont2-stat-val" id="cont-scene-count">0</span></div>
          <div class="cont2-stat"><span class="cont2-stat-lbl">Shots</span><span class="cont2-stat-val" id="cont-shot-count">0</span></div>
        </div>
        <div id="cont-ep-summary-wrap"></div>
      </div>
      <div class="cont2-filters">
        <select class="sel" id="cont-ep-filter" style="width:auto;max-width:240px;padding:5px 8px;font-size:12px">
          <option value="">All episodes</option>
        </select>
        <select class="sel" id="cont-rule-filter" style="width:auto;max-width:240px;padding:5px 8px;font-size:12px">
          <option value="">All rules</option>
        </select>
        <div class="cont2-pills" id="cont-cat-pills">
          ${CONT_CATS.map(([k, l]) => `<button type="button" class="cont2-pill ${k === 'all' ? 'active' : ''}" data-cont-cat="${k}">${esc(l)}</button>`).join('')}
        </div>
        <span id="cont-shown-count" style="font-size:11.5px;color:#6b6a65;margin-left:auto"></span>
      </div>
      <div class="cont2-scroll">
        <div class="cont2-findings cont-findings"></div>
      </div>
    </div>`;
  document.body.appendChild(overlay);

  const close = () => closeContModal();
  attachOverlayCloseBehavior(overlay, close);
  overlay.querySelector('#cont-close').onclick = close;

  loadContEpisodesForFilter().catch(() => {});

  overlay.querySelector('#cont-ep-filter').onchange = (e) => {
    st.epId = e.target.value || '';
    loadContReport().catch(err => toast(err.message, true));
  };
  overlay.querySelector('#cont-rule-filter').onchange = (e) => {
    st.ruleKind = e.target.value || '';
    renderContFindings();
  };
  overlay.querySelector('#cont-cat-pills').onclick = (e) => {
    const p = e.target && e.target.closest ? e.target.closest('[data-cont-cat]') : null;
    if (!p) return;
    st.cat = p.dataset.contCat || 'all';
    overlay.querySelectorAll('[data-cont-cat]').forEach(b => b.classList.toggle('active', b.dataset.contCat === st.cat));
    renderContFindings();
  };

  const findingsEl = overlay.querySelector('.cont-findings');
  findingsEl.onclick = async (e) => {
    const t = e.target && e.target.closest ? e.target : null;
    if (!t) return;
    const fixBtn = t.closest('[data-cont-fix]');
    if (fixBtn && !fixBtn.disabled) {
      const key = fixBtn.dataset.fkey || fixBtn.dataset.contFix;
      const f = st.byKey.get(String(key));
      if (!f) return;
      fixBtn.disabled = true;
      try {
        await api('/api/v1/continuity/fix', 'POST', {
          rule_kind: f.rule_kind, fix_kind: f.fix_kind, scene_id: f.scene_id, shot_id: f.shot_id,
        });
        markBoardDirty();
        if (window.__appActions && window.__appActions.refreshTopbar) { try { window.__appActions.refreshTopbar(); } catch {} }
        if (window.__appActions && window.__appActions.triggerPoll) { try { window.__appActions.triggerPoll(); } catch {} }
        toast('Continuity fix applied');
        await loadContReport();
      } catch (err) {
        fixBtn.disabled = false;
        toast(err.message || 'Fix failed', true, 5000);
      }
      return;
    }
    const jumpBtn = t.closest('[data-cont-jump]');
    if (jumpBtn && !jumpBtn.disabled) {
      const key = jumpBtn.dataset.fkey || jumpBtn.dataset.id;
      const f = st.byKey.get(String(key)) || { scene_id: jumpBtn.dataset.id };
      if (!f.scene_id) return;
      closeContModal();
      if (jumpBtn.dataset.contJump === 'story') Promise.resolve(openSceneInStory(f.scene_id)).catch(err => toast(err.message, true));
      else if (jumpBtn.dataset.contJump === 'board') Promise.resolve(openSceneInStoryboard(f.scene_id, f.shot_id || '')).catch(err => toast(err.message, true));
      else if (jumpBtn.dataset.contJump === 'canvas') Promise.resolve(openSceneInCanvas(f.scene_id)).catch(err => toast(err.message, true));
    }
  };

  await loadContReport();
}

async function loadContEpisodesForFilter() {
  if (!S.projectId || !contState) return;
  try {
    const res = await api(`/api/v1/projects/${S.projectId}/episodes`);
    if (!contState) return;
    const sel = document.getElementById('cont-ep-filter');
    if (!sel) return;
    const items = res && Array.isArray(res.items) ? res.items : [];
    sel.innerHTML = episodeOptionsHtml(items, contState.epId, 'All episodes');
    sel.value = contState.epId || '';
  } catch {}
}

async function loadContReport() {
  const st = contState;
  if (!st || !S.projectId) return;
  const pid = S.projectId;
  const ep = st.epId || '';
  const rep = await api(`/api/v1/projects/${pid}/continuity?episode_id=${encodeURIComponent(ep)}&rule_kind=`);
  if (contState !== st) return;
  st.baseReport = rep || {};
  S.continuityReport = rep;
  const allF = Array.isArray(rep.findings) ? rep.findings : [];
  st.ruleKinds = Array.from(new Set(allF.map(f => f.rule_kind).filter(Boolean))).sort();

  const rSel = document.getElementById('cont-rule-filter');
  if (rSel) {
    rSel.innerHTML = `<option value="">All rules</option>` + st.ruleKinds.map(rk =>
      `<option value="${esc(rk)}" ${st.ruleKind === rk ? 'selected' : ''}>${esc(labelizeRule(rk))}</option>`
    ).join('');
    if (st.ruleKind && !st.ruleKinds.includes(st.ruleKind)) st.ruleKind = '';
    rSel.value = st.ruleKind || '';
  }

  const setTxt = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
  setTxt('cont-open-count', String(rep.open_count !== undefined ? Number(rep.open_count) : allF.length));
  setTxt('cont-runtime-min', `${(Number(rep.total_runtime_minutes) || 0).toFixed(1)} min`);
  setTxt('cont-target-min', rep.target_runtime_minutes ? `${Number(rep.target_runtime_minutes).toFixed(0)} min` : '—');
  setTxt('cont-scene-count', String(Number(rep.scene_count) || 0));
  setTxt('cont-shot-count', String(Number(rep.shot_count) || 0));

  const badge = document.getElementById('tb-cont-badge');
  if (badge) {
    const n = Number(rep.open_count) || 0;
    badge.style.display = n ? 'flex' : 'none';
    badge.textContent = n > 999 ? '999+' : String(n);
  }

  const epWrap = document.getElementById('cont-ep-summary-wrap');
  if (epWrap) {
    const sums = Array.isArray(rep.episode_summaries) ? rep.episode_summaries : [];
    if (sums.length) {
      epWrap.innerHTML = `<table class="cont2-ep-table cont-ep-table" style="margin-top:2px">
        <thead><tr><th>Episode</th><th>Scenes</th><th>Est. runtime</th><th>Target</th><th>Pacing</th></tr></thead>
        <tbody>${sums.map(s => {
          const run = Number(s.runtime_minutes) || 0;
          const tgt = Number(s.target_minutes) || 0;
          let chipCls = 'cont2-chip-ok', chipTxt = 'On target';
          if (tgt > 0) {
            const tol = Math.max(2, tgt * 0.1);
            if (run > tgt + tol) { chipCls = 'cont2-chip-warn'; chipTxt = 'Over'; }
            else if (run < tgt - tol) { chipCls = 'cont2-chip-info'; chipTxt = 'Under'; }
          }
          return `<tr>
            <td>Ep ${esc(String(s.episode_num))} — ${esc(s.title || 'Untitled')}</td>
            <td>${esc(String(s.scene_count || 0))}</td>
            <td>${run.toFixed(1)} min</td>
            <td>${tgt ? tgt + ' min' : '—'}</td>
            <td><span class="${chipCls}">${chipTxt}</span></td>
          </tr>`;
        }).join('')}</tbody>
      </table>`;
    } else epWrap.innerHTML = '';
  }

  renderContFindings();
}

function renderContFindings() {
  const st = contState;
  if (!st) return;
  const listEl = document.querySelector('#cont-overlay .cont-findings');
  if (!listEl) return;
  const allF = (st.baseReport && Array.isArray(st.baseReport.findings)) ? st.baseReport.findings : [];
  const filtered = allF.filter(f => {
    if (st.ruleKind && f.rule_kind !== st.ruleKind) return false;
    if (st.cat !== 'all' && (f.category || '') !== st.cat) return false;
    return true;
  });
  st.byKey.clear();
  const shownEl = document.getElementById('cont-shown-count');
  if (shownEl) shownEl.textContent = `Showing ${filtered.length} of ${allF.length} finding(s)`;

  listEl.innerHTML = filtered.map((f, i) => {
    const key = f.id ? String(f.id) : `idx-${i}`;
    st.byKey.set(key, f);
    const sev = String(f.severity || 'info').toLowerCase();
    const sevCls = ['high', 'critical', 'error'].includes(sev) ? 'high' : (sev === 'warn' || sev === 'warning' ? 'warn' : 'info');
    const cat = f.category || 'continuity';
    const noScene = !f.scene_id;
    return `<div class="cont2-item cont-item" data-fid="${esc(f.id || key)}" data-fkey="${esc(key)}">
      <div class="cont2-item-main">
        <div class="cont2-item-top">
          <span class="cont2-sev ${sevCls}">${esc(sev === 'warn' ? 'warning' : sev)}</span>
          <span class="cont2-rule">${esc(labelizeRule(f.rule_kind))}</span>
          <span class="cont2-cat-tag">${esc(cat)}</span>
        </div>
        <div class="cont2-msg">${esc(f.message || '')}</div>
      </div>
      <div class="cont2-acts">
        ${f.fix_kind ? `<button type="button" class="btn primary sm" data-cont-fix="${esc(key)}" data-fkey="${esc(key)}">Fix</button>` : ''}
        <button type="button" class="btn ghost sm" data-cont-jump="story" data-id="${esc(f.scene_id || '')}" data-fkey="${esc(key)}" ${noScene ? 'disabled' : ''}>Story</button>
        <button type="button" class="btn ghost sm" data-cont-jump="board" data-id="${esc(f.scene_id || '')}" data-fkey="${esc(key)}" ${noScene ? 'disabled' : ''}>Board</button>
        <button type="button" class="btn ghost sm" data-cont-jump="canvas" data-id="${esc(f.scene_id || '')}" data-fkey="${esc(key)}" ${noScene ? 'disabled' : ''}>Canvas</button>
      </div>
    </div>`;
  }).join('') || `<div class="muted" style="padding:30px 16px;text-align:center;color:#6b6a65;font-size:13px;background:#fff;border:1px dashed #e2e0da;border-radius:10px">No continuity issues found for this filter</div>`;
}

function closeContModal() {
  contState = null;
  cleanupOverlayById('cont-overlay');
}

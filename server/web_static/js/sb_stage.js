import { api, esc, icon, toast, openModal, closeModal } from './api.js';
import { S } from './state.js';

export const genCache = { list: [], loadedAt: 0 };
let sbRefreshHook = null;
let modalScopeCleanup = null;

export function setSbStageRefresh(fn) {
  sbRefreshHook = typeof fn === 'function' ? fn : null;
}

export async function ensureModelsLoaded() {
  if (!S.models || !S.models.length) {
    S.models = await api('/api/v1/models').catch(() => []);
  }
  return S.models || [];
}

export async function loadAllGensCache() {
  if (!S.projectId) return genCache.list;
  try {
    const list = await api(`/api/v1/projects/${S.projectId}/generations`);
    genCache.list = Array.isArray(list) ? list : (list && list.items) || [];
    genCache.loadedAt = Date.now();
  } catch {}
  return genCache.list;
}

export function findGenForTake(takeId) {
  if (!takeId) return null;
  const lists = [genCache.list, S.gens || []];
  for (const list of lists) {
    for (const g of list) if (g.take_id === takeId) return g;
  }
  return null;
}

export function normalizeStageKind(kind) {
  if (kind === 'image') return 'frame';
  if (kind === 'motion' || kind === 'mp4') return 'video';
  return kind || 'frame';
}

export function modelKindForStageKind(k) {
  return normalizeStageKind(k) === 'video' ? 'video' : 'frame';
}

export function defaultModelId(kind, preferId) {
  const mk = kind === 'video' ? 'video' : 'frame';
  const list = (S.models || []).filter(m => m.kind === mk);
  if (preferId) {
    const p = list.find(m => m.id === preferId);
    if (p && p.available) return p.id;
  }
  const localId = mk === 'video' ? 'studio_animatic' : 'studio_concept';
  if (list.some(m => m.id === localId && m.available)) return localId;
  const avail = list.find(m => m.available);
  return avail ? avail.id : (list[0] ? list[0].id : '');
}

export function modelOptionsHtml(kind, selectedId) {
  const mk = kind === 'video' ? 'video' : 'frame';
  const list = (S.models || []).filter(m => m.kind === mk);
  const opts = list.map(m => {
    const sel = m.id === selectedId ? ' selected' : '';
    const dis = !m.available ? ' disabled' : '';
    const suffix = !m.available ? ' (needs key / endpoint)' : (m.est_cost_cents ? ` — ${m.est_cost_cents}¢` : ' — free');
    const tip = !m.available ? (m.note || 'API key or endpoint not configured in Settings') : (m.note || m.label);
    return `<option value="${esc(m.id)}" data-cost="${m.est_cost_cents || 0}" data-provider="${esc(m.provider)}" title="${esc(tip)}"${sel}${dis}>${esc(m.label + suffix)}</option>`;
  });
  if (selectedId && !list.some(m => m.id === selectedId)) {
    opts.unshift(`<option value="${esc(selectedId)}" selected>${esc(selectedId)}</option>`);
  }
  return opts.join('');
}

function fmtMoney(cents) {
  const c = Number(cents) || 0;
  return c === 0 ? '$0.00' : '$' + (c / 100).toFixed(2);
}

function findModelById(id) {
  return (S.models || []).find(m => m.id === id) || null;
}

async function refreshAfterStageOrApprove(opts = {}) {
  if (window.__appActions && window.__appActions.triggerPoll) window.__appActions.triggerPoll();
  window.dispatchEvent(new CustomEvent('flick:refresh-canvas'));
  if (window.__appActions && window.__appActions.refreshBundle) {
    try { await window.__appActions.refreshBundle(); } catch {}
  }
  if (sbRefreshHook) {
    try { await sbRefreshHook(opts); } catch {}
  }
}

export function renderApprovalDecisionUI(av, title = 'Approve generations') {
  if (!av) { toast('No approval data available', true); return; }
  const avId = (av.row && av.row.id) || av.id || '';
  const avStatus = (av.row && av.row.status) || av.status || 'pending';
  const items = (av.items || []).map(it => ({
    gen_id: it.gen_id,
    label: it.label || it.kind || 'Generation',
    model: it.model || '',
    prompt: it.prompt || '',
    est_cost_cents: Number(it.est_cost_cents || 0),
    checked: it.checked !== false,
    kind: it.kind || 'frame',
  }));

  const rowsHtml = items.map((it, i) => {
    const mk = modelKindForStageKind(it.kind);
    return `<div class="sb-appr-item" data-appr-i="${i}">
      <input type="checkbox" class="sb-check sb-appr-chk" data-i="${i}" ${it.checked ? 'checked' : ''} style="margin-top:3px">
      <div style="flex:1;min-width:0">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
          <div style="font-weight:600;font-size:12.5px;color:#181818;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(it.label)}<span class="sb-appr-kind">${esc(it.kind)}</span></div>
          <span class="sb-appr-cost" style="font-size:11.5px;color:#5e5c58;font-variant-numeric:tabular-nums;flex-shrink:0">${it.est_cost_cents ? fmtMoney(it.est_cost_cents) : 'free'}</span>
        </div>
        <textarea class="txt sb-appr-prompt" data-i="${i}" style="width:100%;min-height:46px;font-size:11.5px;margin-top:6px;line-height:1.4">${esc(it.prompt)}</textarea>
        <div style="display:flex;align-items:center;gap:8px;margin-top:6px">
          <select class="sel sb-appr-model" data-i="${i}" title="Generation model (unavailable models need API keys or RunPod endpoints in Settings)" style="flex:1;font-size:12px;padding:5px 8px">${modelOptionsHtml(mk, it.model)}</select>
        </div>
      </div>
    </div>`;
  }).join('');

  openModal(title, `
    <div class="muted" style="font-size:12px;margin-bottom:12px;line-height:1.5">
      ${items.length} item(s) staged.${avId ? '' : ' (Preview — missing approval id)'} Unchecked items stay staged on the canvas without running. Local Studio models cost $0 and run on this machine.
      ${avStatus !== 'pending' ? `<div style="margin-top:4px;color:#a3641b">Approval status: ${esc(avStatus)}</div>` : ''}
    </div>
    <div class="sb-appr-list">${rowsHtml || '<div class="muted" style="padding:20px;text-align:center">No items in this batch.</div>'}</div>
  `, `
    <span id="sb-appr-total" style="margin-right:auto;font-size:12.5px;color:#4d4b47"></span>
    <button type="button" class="btn ghost" id="sb-appr-skip">Skip all</button>
    <button type="button" class="btn primary sb-btn-dark" id="sb-appr-run">Approve &amp; run</button>
  `, 'wide light-modal sb-light-modal');

  const modalRoot = document.getElementById('modal-root');
  const scope = modalRoot.querySelector('.modal') || modalRoot;

  const readRowState = () => {
    return Array.from(scope.querySelectorAll('.sb-appr-item')).map((el, i) => {
      const chk = el.querySelector('.sb-appr-chk');
      const sel = el.querySelector('.sb-appr-model');
      const ta = el.querySelector('.sb-appr-prompt');
      const opt = sel.options[sel.selectedIndex];
      const modelInfo = findModelById(sel.value);
      const cost = opt ? Number(opt.dataset.cost || 0) : items[i].est_cost_cents;
      const m = items[i];
      return { gen_id: m.gen_id, checked: chk.checked, model: sel.value, provider: modelInfo ? modelInfo.provider : (opt ? opt.dataset.provider : ''), prompt: ta.value, cost, el };
    });
  };

  const recompute = () => {
    const st = readRowState();
    let total = 0, n = 0;
    st.forEach(r => {
      r.el.classList.toggle('unchecked', !r.checked);
      const costEl = r.el.querySelector('.sb-appr-cost');
      if (costEl) costEl.textContent = r.cost ? fmtMoney(r.cost) : 'free';
      if (r.checked) { total += r.cost; n++; }
    });
    const totEl = scope.querySelector('#sb-appr-total');
    if (totEl) totEl.textContent = `${n} of ${st.length} selected · est. total ${total ? fmtMoney(total) : '$0 (local)'}`;
  };

  scope.querySelectorAll('.sb-appr-model').forEach(sel => {
    sel.addEventListener('change', recompute);
  });
  scope.querySelectorAll('.sb-appr-chk').forEach(chk => {
    chk.addEventListener('change', recompute);
  });

  scope.querySelector('#sb-appr-skip').addEventListener('click', async () => {
    if (!avId) { closeModal(); return; }
    try {
      await api(`/api/v1/approvals/${avId}/decide`, 'POST', { decisions: [], skip_all: true });
      toast('Approval skipped — items stay staged on canvas');
      closeModal();
      await refreshAfterStageOrApprove({ reload: true });
    } catch (e) { toast(e.message, true, 5000); }
  });

  const runBtn = scope.querySelector('#sb-appr-run');
  runBtn.addEventListener('click', async () => {
    if (!avId) { toast('Approval id missing', true); return; }
    const st = readRowState();
    const decisions = st.map(r => ({ gen_id: r.gen_id, checked: r.checked, model: r.model, prompt: r.prompt }));
    const checkedCount = decisions.filter(d => d.checked).length;
    if (!checkedCount) { toast('Check at least one item to run, or use Skip all'); return; }
    runBtn.disabled = true;
    try {
      await api(`/api/v1/approvals/${avId}/decide`, 'POST', { decisions, skip_all: false });
      const total = st.filter(r => r.checked).reduce((a, r) => a + r.cost, 0);
      toast(`${checkedCount} generation(s) queued${total ? ' · est. ' + fmtMoney(total) : ' · free local'}`);
      closeModal();
      await refreshAfterStageOrApprove({ reload: true });
    } catch (e) {
      runBtn.disabled = false;
      toast(e.message, true, 5500);
    }
  });

  if (modalScopeCleanup) modalScopeCleanup();
  modalScopeCleanup = null;
  recompute();
}

export async function submitStageBatch(items, title = 'Review staged generations') {
  if (!items || !items.length) { toast('Nothing to stage'); return null; }
  const clean = items.map(raw => {
    const it = Object.assign({}, raw);
    it.kind = normalizeStageKind(it.kind);
    if (it.place_node === undefined) it.place_node = true;
    return it;
  });
  const res = await api('/api/v1/generations/stage', 'POST', { project_id: S.projectId, items: clean, chat_id: '' });
  if (res && res.approval_id) {
    const av = await api(`/api/v1/approvals/${res.approval_id}`);
    renderApprovalDecisionUI(av, title);
    return res;
  }
  closeModal();
  const staged = res ? Number(res.staged || 0) : 0;
  const enqueued = res ? Number(res.enqueued || 0) : 0;
  const cost = res ? Number(res.total_cost_cents || 0) : 0;
  if (enqueued > 0) {
    toast(`${enqueued} job${enqueued === 1 ? '' : 's'} queued${cost ? ' · ' + cost + '¢ est.' : ' (free local)'} — background worker renders them`);
  } else if (staged > 0) {
    toast(`${staged} item${staged === 1 ? '' : 's'} staged on canvas`);
  } else {
    toast('No jobs were enqueued');
  }
  await refreshAfterStageOrApprove({ reload: true });
  return res;
}

export async function stageItemsModal(items, title = 'Review staged generations', opts = null) {
  const o = opts || {};
  if (!items || !items.length) { toast('Nothing to stage'); return; }
  await ensureModelsLoaded();

  // Already-staged ApprovalItem objects passed directly (contain gen_id).
  if (items[0] && items[0].gen_id) {
    try {
      let av = null;
      if (o.approvalId) {
        av = await api(`/api/v1/approvals/${o.approvalId}`);
      } else {
        const list = await api(`/api/v1/projects/${S.projectId}/approvals`);
        const gids = new Set(items.map(x => x.gen_id));
        av = (list || []).find(v => (v.items || []).some(it => gids.has(it.gen_id))) || (list || [])[0] || null;
      }
      if (av) { renderApprovalDecisionUI(av, title); return; }
      toast('These items are already staged; no pending approval batch found for them', true, 4500);
    } catch (e) { toast(e.message, true, 5000); }
    return;
  }

  if (o.direct) {
    try {
      return await submitStageBatch(items, title);
    } catch (e) { toast(e.message, true, 5500); return; }
  }

  const norm = items.map(raw => Object.assign({}, raw, { kind: normalizeStageKind(raw.kind) }));
  const hasVideo = norm.some(it => it.kind === 'video');
  const hasStill = norm.some(it => it.kind !== 'video');
  const firstVid = norm.find(it => it.kind === 'video');
  const firstStill = norm.find(it => it.kind !== 'video');
  const vidInit = defaultModelId('video', firstVid && firstVid.model);
  const stillInit = defaultModelId('frame', firstStill && firstStill.model);
  const mixed = hasVideo && hasStill;

  const modelSelectHtml = (id, kind, selected) => `<select class="sel" id="${id}" style="width:100%">${modelOptionsHtml(kind, selected)}</select>`;

  const kindSummary = {};
  norm.forEach(it => { kindSummary[it.kind] = (kindSummary[it.kind] || 0) + 1; });
  const kindBadges = Object.entries(kindSummary).map(([k, n]) => `<span class="badge" style="padding:3px 8px;font-size:11px">${esc(k)} × ${n}</span>`).join(' ');

  openModal(title, `
    <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:14px">${kindBadges}<span class="muted" style="font-size:12px;margin-left:auto">${norm.length} item(s)</span></div>
    ${hasVideo && !mixed ? `<label class="field-label"><span>Video model</span></label>${modelSelectHtml('sb-stg-model-v', 'video', vidInit)}` : ''}
    ${hasStill && !mixed ? `<label class="field-label"><span>Model for stills &amp; reference sheets</span></label>${modelSelectHtml('sb-stg-model-f', 'frame', stillInit)}` : ''}
    ${mixed ? `<div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
      <div><label class="field-label"><span>Video model</span></label>${modelSelectHtml('sb-stg-model-v', 'video', vidInit)}</div>
      <div><label class="field-label"><span>Frame model</span></label>${modelSelectHtml('sb-stg-model-f', 'frame', stillInit)}</div>
    </div>` : ''}
    ${o.promptField ? `<div style="margin-top:12px"><label class="field-label"><span>${esc(o.promptLabel || 'Prompt override (applied to all items)')}</span></label><textarea class="txt" id="sb-stg-prompt" style="width:100%;min-height:74px;font-size:12px" placeholder="Leave blank to keep each item's compiled prompt">${esc(o.promptValue || '')}</textarea></div>` : ''}
    <div id="sb-stg-note" class="muted" style="font-size:11.5px;line-height:1.5;margin-top:10px"></div>
    <div id="sb-stg-preview" style="margin-top:12px;border:1px solid #e7e5e1;border-radius:8px;background:#faf9f8;padding:9px 11px;font-size:11.5px;color:#4f4d48;max-height:150px;overflow-y:auto">
      ${norm.slice(0, 8).map(it => `<div style="padding:2px 0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">• ${esc(it.prompt || it.description || (it.target_id ? 'Target ' + it.target_id : (it.shot_id ? 'Shot ' + (it.shot_number || '') : it.kind)))}</div>`).join('')}
      ${norm.length > 8 ? `<div class="muted" style="margin-top:3px">…and ${norm.length - 8} more</div>` : ''}
    </div>
  `, `
    <span id="sb-stg-cost" style="margin-right:auto;font-size:12.5px;color:#4d4b47"></span>
    <button type="button" class="btn ghost" id="sb-stg-cancel">Cancel</button>
    <button type="button" class="btn primary sb-btn-dark" id="sb-stg-go">Stage &amp; run</button>
  `, 'wide light-modal sb-light-modal');

  const root = document.getElementById('modal-root');
  const scope = root.querySelector('.modal') || root;
  const vSel = scope.querySelector('#sb-stg-model-v');
  const fSel = scope.querySelector('#sb-stg-model-f');
  let quoteTimer = null;

  const chosenFor = (kind) => {
    const sel = kind === 'video' ? vSel : fSel;
    return (sel && sel.value) || (kind === 'video' ? vidInit : stillInit);
  };

  const buildMergedItems = () => {
    const promptTa = scope.querySelector('#sb-stg-prompt');
    const pOverride = promptTa ? promptTa.value.trim() : '';
    return norm.map(it => {
      const mk = modelKindForStageKind(it.kind);
      const mid = chosenFor(mk);
      const m = findModelById(mid);
      const out = Object.assign({}, it, {
        model: m ? m.id : (it.model || ''),
        provider: m ? m.provider : (it.provider || ''),
      });
      if (pOverride) {
        out.prompt = pOverride;
        if (out.kind === 'video') out.motion_prompt = pOverride;
      }
      return out;
    });
  };

  const updateEstimate = () => {
    const merged = buildMergedItems();
    let est = 0;
    merged.forEach(it => {
      const mk = modelKindForStageKind(it.kind);
      const m = findModelById(chosenFor(mk));
      est += m ? Number(m.est_cost_cents || 0) : 0;
    });
    const costEl = scope.querySelector('#sb-stg-cost');
    if (costEl) costEl.textContent = `${merged.length} item(s) · est. ${est ? fmtMoney(est) : '$0 (local)'}`;

    const noteEl = scope.querySelector('#sb-stg-note');
    if (noteEl) {
      const vModel = findModelById(chosenFor('video'));
      let msg = 'Jobs may ask for approval below or queue immediately depending on project approval policy. Local models run via the studio background worker.';
      if (hasVideo && vModel && vModel.id === 'wan22-i2v') {
        const noFrame = new Set(merged.filter(it => it.kind === 'video' && !it.source_take_id).map(it => it.shot_id)).size;
        if (noFrame) msg = `Note: wan22-i2v is image-to-video and needs a start frame — ${noFrame} selected shot(s) may not have a selected frame take. Studio Motion Clip (Local MP4) works without one.`;
      }
      noteEl.textContent = msg;
    }
  };

  const onChange = () => {
    updateEstimate();
    clearTimeout(quoteTimer);
    quoteTimer = setTimeout(async () => {
      if (!scope.isConnected) return;
      try {
        const q = await api('/api/v1/generations/quote', 'POST', { project_id: S.projectId, items: buildMergedItems() });
        if (scope.isConnected && q && Array.isArray(q.items) && q.items.length) {
          const tot = q.items.reduce((a, x) => a + Number(x.cost_cents || 0), 0);
          const costEl = scope.querySelector('#sb-stg-cost');
          if (costEl) costEl.textContent = `${q.items.length} item(s) · quote ${tot ? fmtMoney(tot) : '$0 (local)'}`;
        }
      } catch {}
    }, 260);
  };
  if (vSel) vSel.addEventListener('change', onChange);
  if (fSel) fSel.addEventListener('change', onChange);
  const pTa = scope.querySelector('#sb-stg-prompt');
  if (pTa) pTa.addEventListener('input', updateEstimate);
  updateEstimate();

  scope.querySelector('#sb-stg-cancel').addEventListener('click', closeModal);
  scope.querySelector('#sb-stg-go').addEventListener('click', async (ev) => {
    const btn = ev.currentTarget;
    btn.disabled = true;
    try {
      await submitStageBatch(buildMergedItems(), title);
    } catch (e) {
      btn.disabled = false;
      toast(e.message, true, 5500);
    }
  });
}

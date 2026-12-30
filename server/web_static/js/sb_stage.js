import { api, esc, icon, toast, openModal, closeModal } from './api.js';
import { S } from './state.js';
import { modelCostRangeLabel, estimateModelCostMicros, formatUsdMicros, formatMoneyMicros, modelUnavailableHint, videoDurationsFor, videoDurationLabel, videoUnavailableReason } from './cv_image_studio.js';
import { refinePromptModal, ensureH3ImageTermsAccepted, ensurePodTermsForModel } from './prompt_refine_ui.js';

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
  if (mk === 'video') {
    const h3 = list.find(m => m.id === 'h3-pod-video' && m.available);
    if (h3) return h3.id;
  }
  const localId = mk === 'video' ? 'studio_animatic' : 'studio_concept';
  if (list.some(m => m.id === localId && m.available)) return localId;
  const avail = list.find(m => m.available);
  return avail ? avail.id : (list[0] ? list[0].id : '');
}

export function modelOptionsHtml(kind, selectedId, opts = {}) {
  if (typeof opts === 'number') opts = { durationMs: opts };
  const mk = kind === 'video' ? 'video' : 'frame';
  const list = (S.models || []).filter(m => m.kind === mk);
  let effective = selectedId && list.some(m => m.id === selectedId) ? selectedId : '';
  if (!effective) effective = defaultModelId(mk, '');
  const durMs = Number(opts.durationMs) > 0 ? Number(opts.durationMs) : 5000;
  const optsHtml = list.map(m => {
    const sel = m.id === effective ? ' selected' : '';
    const dis = !m.available ? ' disabled' : '';
    let suffix = '';
    let micros = 0;
    if (mk === 'video') {
      micros = estimateModelCostMicros(m, { durationMs: durMs });
      const durLbl = videoDurationLabel(durMs);
      if (m.provider === 'local') suffix = ' — Free · local';
      else if (m.pricing_mode === 'hourly_pod' || m.provider === 'runpod_pod') suffix = micros > 0 ? ` — ~${formatMoneyMicros(micros)}/job est. (${durLbl})` : ` — Quote unavailable (${durLbl})`;
      else suffix = micros > 0 ? ` — ~${formatMoneyMicros(micros)} (${durLbl})` : ` — Quote unavailable (${durLbl})`;
      if (!m.available && m.provider !== 'local') suffix += ` (${videoUnavailableReason(m)})`;
    } else {
      micros = m.pricing_mode === 'hourly_pod' ? estimateModelCostMicros(m, {}) : (m.cost_usd_micros || (m.price_per_mp_micros ? estimateModelCostMicros(m, { resolution: '1k' }) : (m.est_cost_cents || 0) * 10000));
      const costTxt = modelCostRangeLabel(m);
      suffix = !m.available ? (m.provider === 'local' ? '' : ` (${modelUnavailableHint(m)})`) : (m.provider === 'local' ? ' — Free' : ` — ${costTxt}`);
    }
    const reason = !m.available && mk === 'video' ? videoUnavailableReason(m) : '';
    const tip = !m.available ? (reason || m.note || 'Configure provider in Settings') : (m.note || m.label);
    return `<option value="${esc(m.id)}" data-cost="${m.est_cost_cents || 0}" data-micros="${micros}" data-provider="${esc(m.provider)}" title="${esc(tip)}"${sel}${dis}>${esc(m.label + suffix)}</option>`;
  });
  if (selectedId && !list.some(m => m.id === selectedId)) {
    optsHtml.unshift(`<option value="${esc(selectedId)}" selected>${esc(selectedId)}</option>`);
  }
  return optsHtml.join('');
}

function fmtMoney(cents) {
  const c = Number(cents) || 0;
  return c === 0 ? '$0.00' : '$' + (c / 100).toFixed(2);
}

function itemUnitMicros(m, fallbackCents = 0, durMs = 0) {
  if (!m) return (Number(fallbackCents) || 0) * 10000;
  if (m.provider === 'local') return 0;
  if (m.kind === 'video') return estimateModelCostMicros(m, { durationMs: Number(durMs) > 0 ? Number(durMs) : 5000 });
  if (m.cost_usd_micros || m.price_per_mp_micros) return estimateModelCostMicros(m, { resolution: '1k' });
  return (Number(m.est_cost_cents) || 0) * 10000;
}

export function stageVideoDurationsHtml(m, selectedDurS = 0) {
  const list = videoDurationsFor(m);
  const def = list.includes(Number(selectedDurS)) ? Number(selectedDurS) : (list.includes(5) ? 5 : list[0]);
  return list.map(d => `<option value="${d}" ${Number(d) === Number(def) ? 'selected' : ''}>${d}s</option>`).join('');
}

function fmtMicrosTotal(micros) {
  const v = Number(micros) || 0;
  if (v <= 0) return S.currencyDisplay === 'USD' ? '$0 (local)' : '₹0 (local)';
  return formatMoneyMicros(v);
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
  const unitMicFor = (mInfo, curModelId, origModel, serverMic, estCents, durMs) => {
    if (serverMic > 0 && curModelId === origModel) return serverMic;
    if (mInfo) return itemUnitMicros(mInfo, estCents, durMs);
    return estCents * 10000;
  };
  const rowCostLabel = (mInfo, unitMic) => {
    if (mInfo && mInfo.provider === 'local') return 'Free';
    if (unitMic > 0) return formatMoneyMicros(unitMic);
    return 'Quote unavailable';
  };

  const items = (av.items || []).map(it => {
    const m0 = findModelById(it.model || '');
    const estCents = Number(it.est_cost_cents || it.cost_cents || 0) || 0;
    const serverMic = Number(it.cost_usd_micros || 0) || 0;
    const durMs = Number(it.duration_ms || 0) > 0 ? Number(it.duration_ms) : (Number(it.duration_s) > 0 ? Number(it.duration_s) * 1000 : 5000);
    const unitMic = unitMicFor(m0, it.model || '', it.model || '', serverMic, estCents, durMs);
    return {
      gen_id: it.gen_id,
      label: it.label || it.kind || 'Generation',
      model: it.model || '',
      origModel: it.model || '',
      serverMicros: serverMic,
      durMs,
      prompt: it.prompt || '',
      est_cost_cents: estCents,
      micros: unitMic,
      costLabel: rowCostLabel(m0, unitMic),
      checked: it.checked !== false,
      kind: it.kind || 'frame',
      scene_id: it.scene_id || '',
    };
  });

  const rowsHtml = items.map((it, i) => {
    const mk = modelKindForStageKind(it.kind);
    return `<div class="sb-appr-item" data-appr-i="${i}">
      <input type="checkbox" class="sb-check sb-appr-chk" data-i="${i}" ${it.checked ? 'checked' : ''} style="margin-top:3px">
      <div style="flex:1;min-width:0">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
          <div style="font-weight:600;font-size:12.5px;color:#181818;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(it.label)}<span class="sb-appr-kind">${esc(it.kind)}</span></div>
          <span class="sb-appr-cost" style="font-size:11.5px;color:#5e5c58;font-variant-numeric:tabular-nums;flex-shrink:0">${esc(it.costLabel)}</span>
        </div>
        <div style="display:flex;align-items:center;justify-content:flex-end;gap:6px;margin-top:4px">
          ${it.gen_id && mk === 'video' ? `<button type="button" class="btn ghost sm sb-appr-vidset" data-appr-vidset="${i}" title="Video generation settings (model, duration, seed, references)">Settings</button>` : ''}
          <button type="button" class="btn ghost sm sb-appr-refine" data-appr-refine="${i}" title="Refine this prompt with the model-aware prompt agent">✨ Refine</button>
        </div>
        <textarea class="txt sb-appr-prompt" data-i="${i}" style="width:100%;min-height:46px;font-size:11.5px;margin-top:4px;line-height:1.4">${esc(it.prompt)}</textarea>
        <div style="display:flex;align-items:center;gap:8px;margin-top:6px">
          <select class="sel sb-appr-model" data-i="${i}" title="Generation model (unavailable models need API keys or RunPod endpoints in Settings)" style="flex:1;font-size:12px;padding:5px 8px">${modelOptionsHtml(mk, it.model, { durationMs: it.durMs })}</select>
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
      const m = items[i];
      const fallbackCents = Number(opt ? opt.dataset.cost || 0 : m.est_cost_cents) || 0;
      const micros = unitMicFor(modelInfo, sel.value, m.origModel, m.serverMicros, fallbackCents || m.est_cost_cents, m.durMs);
      return { gen_id: m.gen_id, checked: chk.checked, model: sel.value, provider: modelInfo ? modelInfo.provider : (opt ? opt.dataset.provider : ''), prompt: ta.value, micros, el };
    });
  };

  const recompute = () => {
    const st = readRowState();
    let totalMicros = 0, n = 0;
    st.forEach(r => {
      r.el.classList.toggle('unchecked', !r.checked);
      const costEl = r.el.querySelector('.sb-appr-cost');
      const mInfo = findModelById(r.model);
      if (costEl) costEl.textContent = rowCostLabel(mInfo, r.micros);
      if (r.checked) { totalMicros += r.micros; n++; }
    });
    const totEl = scope.querySelector('#sb-appr-total');
    const anyNonLocal = st.some(r => r.checked && (findModelById(r.model)?.provider || '') !== 'local');
    if (totEl) totEl.textContent = `${n} of ${st.length} selected · est. total ${totalMicros === 0 && anyNonLocal ? 'Quote unavailable' : fmtMicrosTotal(totalMicros)}`;
  };

  scope.querySelectorAll('.sb-appr-model').forEach(sel => {
    sel.addEventListener('change', async () => {
      recompute();
      const idx = parseInt(sel.dataset.i, 10) || 0;
      const m = items[idx];
      const mi = findModelById(sel.value);
      if (m && m.gen_id && mi && mi.available) {
        try {
          await api(`/api/v1/generations/${encodeURIComponent(m.gen_id)}`, 'PATCH', { model: mi.id, provider: mi.provider });
          m.model = mi.id;
        } catch (err) {
          toast(err.message || 'Model change rejected for staged item', true, 5000);
        }
      }
    });
  });

  scope.querySelectorAll('[data-appr-vidset]').forEach(btn => {
    btn.onclick = async () => {
      const i = parseInt(btn.dataset.apprVidset, 10) || 0;
      const gid = items[i] && items[i].gen_id;
      if (!gid) { toast('No staged generation id on this item', true); return; }
      try {
        const mod = await import('./cv_video_panel.js');
        if (mod && typeof mod.openVideoGenSettings === 'function') mod.openVideoGenSettings(gid);
        else toast('Video settings panel is unavailable', true);
      } catch (e) { toast(e.message || 'Could not open video settings', true, 5000); }
    };
  });
  scope.querySelectorAll('.sb-appr-chk').forEach(chk => {
    chk.addEventListener('change', recompute);
  });

  scope.querySelectorAll('.sb-appr-refine').forEach(btn => {
    btn.onclick = () => {
      const i = parseInt(btn.dataset.apprRefine, 10) || 0;
      const itemEl = btn.closest('.sb-appr-item') || scope.querySelector(`.sb-appr-item[data-appr-i="${i}"]`);
      if (!itemEl) return;
      const ta = itemEl.querySelector('.sb-appr-prompt');
      const rowModelSel = itemEl.querySelector('.sb-appr-model');
      if (!ta) return;
      const selModelInfo = rowModelSel ? findModelById(rowModelSel.value) : null;
      const rKind = (items[i] && normalizeStageKind(items[i].kind) === 'video') || (selModelInfo && selModelInfo.kind === 'video') ? 'video' : 'image';
      const g = genCache.list.find(x => x && x.id === items[i].gen_id);
      const sceneId = items[i].scene_id || (g && g.scene_id) || '';
      refinePromptModal({
        kind: rKind,
        getContext: () => ({
          prompt: ta.value,
          model: rowModelSel ? rowModelSel.value : '',
          sceneId,
          projectId: S.projectId,
        }),
        onApply: next => {
          ta.value = next;
          ta.dispatchEvent(new Event('input', { bubbles: true }));
          recompute();
        },
      });
    };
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
      const totalMicros = st.filter(r => r.checked).reduce((a, r) => a + r.micros, 0);
      toast(`${checkedCount} generation(s) queued${totalMicros ? ' · est. ' + fmtMicrosTotal(totalMicros) : ' · free local'}`);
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
  const podModels = Array.from(new Set(items.map(it => it && it.model).filter(Boolean)));
  for (const mid of podModels) {
    if (!(await ensurePodTermsForModel(mid))) return null;
  }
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
    toast(`${enqueued} job${enqueued === 1 ? '' : 's'} queued${cost ? ' · ' + formatMoneyMicros(cost * 10000) + ' est.' : ' (local)'} — background worker renders them`);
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
      if (items.some(it => it && it.model === 'minimax-h3-image')) {
        if (!(await ensureH3ImageTermsAccepted())) return;
      }
      return await submitStageBatch(items, title);
    } catch (e) { toast(e.message, true, 5500); return; }
  }

  const norm = items.map(raw => Object.assign({}, raw, { kind: normalizeStageKind(raw.kind) }));
  const hasVideo = norm.some(it => it.kind === 'video');
  const hasStill = norm.some(it => it.kind !== 'video');
  const firstVid = norm.find(it => it.kind === 'video');
  const firstStill = norm.find(it => it.kind !== 'video');
  const projVidModel = (S.bundle && S.bundle.project && S.bundle.project.video_model) || '';
  const vidInit = defaultModelId('video', (firstVid && firstVid.model) || projVidModel || '');
  const stillInit = defaultModelId('frame', firstStill && firstStill.model);
  let durSelInit = Number((firstVid && (firstVid.duration_s || (firstVid.duration_ms ? Math.round(firstVid.duration_ms / 1000) : 0))) || 0) || 0;
  const mixed = hasVideo && hasStill;
  const itemPromptEdits = new Map();
  const MAX_ITEM_BLOCKS = 40;

  const modelSelectHtml = (id, kind, selected) => `<select class="sel" id="${id}" style="width:100%">${modelOptionsHtml(kind, selected)}</select>`;

  const kindSummary = {};
  norm.forEach(it => { kindSummary[it.kind] = (kindSummary[it.kind] || 0) + 1; });
  const kindBadges = Object.entries(kindSummary).map(([k, n]) => `<span class="badge" style="padding:3px 8px;font-size:11px">${esc(k)} × ${n}</span>`).join(' ');

  const itemLabelFor = (it, i) => it.label || (it.shot_id ? `Shot ${it.shot_number || i + 1}` : (it.target_id ? `Target ${it.target_id}` : `Item ${i + 1}`));
  const initModelLabelFor = it => {
    const mid = it.model || (modelKindForStageKind(it.kind) === 'video' ? vidInit : stillInit);
    const m = findModelById(mid);
    return m ? m.label : (mid || 'default model');
  };
  const itemBlocksHtml = norm.slice(0, MAX_ITEM_BLOCKS).map((it, i) => `
    <div class="sb-stg-item-box" style="border-top:1px solid #ebe9e4;padding:9px 0">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:4px;flex-wrap:wrap">
        <div style="font-size:12px;font-weight:600;color:#222">${esc(itemLabelFor(it, i))}<span class="sb-appr-kind">${esc(it.kind)}</span><span class="sb-stg-item-model-hint" data-stg-item-model="${i}" style="font-weight:400;color:#777;font-size:11px;margin-left:6px">${esc(initModelLabelFor(it))}</span></div>
        <button type="button" class="btn ghost sm sb-stg-item-refine" data-stg-item-refine="${i}" title="Refine this item's prompt with the prompt agent">✨ Refine</button>
      </div>
      <textarea class="txt sb-stg-item-prompt" data-stg-item-p="${i}" rows="3" style="width:100%;min-height:62px;font-size:12px">${esc(it.prompt || '')}</textarea>
    </div>`).join('');

  openModal(title, `
    <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:14px">${kindBadges}<span class="muted" style="font-size:12px;margin-left:auto">${norm.length} item(s)</span></div>
    ${hasVideo && !mixed ? `<label class="field-label"><span>Video model</span></label>${modelSelectHtml('sb-stg-model-v', 'video', vidInit)}` : ''}
    ${hasStill && !mixed ? `<label class="field-label"><span>Model for stills &amp; reference sheets</span></label>${modelSelectHtml('sb-stg-model-f', 'frame', stillInit)}` : ''}
    ${mixed ? `<div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
      <div><label class="field-label"><span>Video model</span></label>${modelSelectHtml('sb-stg-model-v', 'video', vidInit)}</div>
      <div><label class="field-label"><span>Frame model</span></label>${modelSelectHtml('sb-stg-model-f', 'frame', stillInit)}</div>
    </div>` : ''}
    ${hasVideo ? `<div id="sb-stg-dur-wrap" style="margin-top:10px;max-width:${mixed ? '100%' : '220px'}"><label class="field-label"><span>Video duration</span></label><select class="sel" id="sb-stg-dur-v"></select></div>` : ''}
    ${o.promptField ? `<div style="margin-top:12px"><label class="field-label"><span>${esc(o.promptLabel || 'Prompt override (applied to all items)')}</span></label><textarea class="txt" id="sb-stg-prompt" style="width:100%;min-height:74px;font-size:12px" placeholder="Leave blank to keep each item's compiled prompt">${esc(o.promptValue || '')}</textarea></div>` : ''}
    <div id="sb-stg-note" class="muted" style="font-size:11.5px;line-height:1.5;margin-top:10px"></div>
    <details class="sb-stg-items-details" style="margin-top:12px;border:1px solid #e5e3de;border-radius:8px;background:#fff;padding:8px 12px" ${items.length <= 12 ? 'open' : ''}>
      <summary style="cursor:pointer;font-size:12.5px;font-weight:600;color:#1d1d1f">Individual prompts &amp; AI refine (${items.length})</summary>
      <div class="muted" style="font-size:11.5px;margin-top:6px;line-height:1.45">Per-item edits override batch prompt override above. Model selector above still applies to each item kind.</div>
      ${itemBlocksHtml}
      ${norm.length > MAX_ITEM_BLOCKS ? `<div class="muted" style="font-size:11.5px;padding:8px 0">Showing first ${MAX_ITEM_BLOCKS} of ${norm.length} — batch override applies to rest</div>` : ''}
    </details>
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
  const durSel = scope.querySelector('#sb-stg-dur-v');
  let quoteTimer = null;

  const chosenDurS = () => {
    if (durSel && durSel.value) return Math.max(1, parseInt(durSel.value, 10) || 5);
    return durSelInit || 5;
  };
  const syncDurOptions = () => {
    if (!durSel) return;
    const m = findModelById(chosenFor('video'));
    const prev = durSel.value ? parseInt(durSel.value, 10) : durSelInit;
    durSel.innerHTML = stageVideoDurationsHtml(m, prev);
  };
  syncDurOptions();

  const chosenFor = (kind) => {
    const sel = kind === 'video' ? vSel : fSel;
    return (sel && sel.value) || (kind === 'video' ? vidInit : stillInit);
  };

  const buildMergedItems = () => {
    const promptTa = scope.querySelector('#sb-stg-prompt');
    const pOverride = promptTa ? promptTa.value.trim() : '';
    const out = norm.map(it => {
      const mk = modelKindForStageKind(it.kind);
      const mid = chosenFor(mk);
      const m = findModelById(mid);
      const item = Object.assign({}, it, {
        model: m ? m.id : (it.model || ''),
        provider: m ? m.provider : (it.provider || ''),
      });
      if (item.kind === 'video') item.duration_s = chosenDurS();
      if (pOverride) {
        item.prompt = pOverride;
        if (item.kind === 'video') item.motion_prompt = pOverride;
      }
      return item;
    });
    itemPromptEdits.forEach((val, idx) => {
      const i = Number(idx);
      if (i >= 0 && i < out.length && val !== undefined && val !== null) {
        out[i].prompt = String(val);
        if (out[i].kind === 'video') out[i].motion_prompt = String(val);
      }
    });
    return out;
  };

  const updateEstimate = () => {
    const merged = buildMergedItems();
    let estMicros = 0;
    merged.forEach(it => {
      const mk = modelKindForStageKind(it.kind);
      const m = findModelById(chosenFor(mk));
      estMicros += itemUnitMicros(m, m ? m.est_cost_cents : 0, mk === 'video' ? chosenDurS() * 1000 : 0);
    });
    const costEl = scope.querySelector('#sb-stg-cost');
    if (costEl) costEl.textContent = `${merged.length} item(s) · est. ${fmtMicrosTotal(estMicros)}`;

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

  const refreshItemModelHints = () => {
    norm.forEach((it, i) => {
      const hint = scope.querySelector(`[data-stg-item-model="${i}"]`);
      if (!hint) return;
      const mid = chosenFor(modelKindForStageKind(it.kind));
      const m = findModelById(mid);
      hint.textContent = m ? m.label : (mid || '');
    });
  };

  const onChange = () => {
    updateEstimate();
    refreshItemModelHints();
    clearTimeout(quoteTimer);
    quoteTimer = setTimeout(async () => {
      if (!scope.isConnected) return;
      try {
        const q = await api('/api/v1/generations/quote', 'POST', { project_id: S.projectId, items: buildMergedItems() });
        if (scope.isConnected && q && Array.isArray(q.items) && q.items.length) {
          const totMicros = q.items.reduce((a, x) => a + (x.cost_usd_micros !== undefined ? Number(x.cost_usd_micros) : Number(x.cost_cents || 0) * 10000), 0);
          const costEl = scope.querySelector('#sb-stg-cost');
          if (costEl) costEl.textContent = `${q.items.length} item(s) · quote ${fmtMicrosTotal(totMicros)}`;
        }
      } catch {}
    }, 260);
  };
  if (vSel) vSel.addEventListener('change', () => { syncDurOptions(); onChange(); });
  if (durSel) durSel.addEventListener('change', onChange);
  if (fSel) fSel.addEventListener('change', onChange);
  const pTa = scope.querySelector('#sb-stg-prompt');
  if (pTa) pTa.addEventListener('input', updateEstimate);

  scope.querySelectorAll('[data-stg-item-p]').forEach(ta => {
    ta.oninput = () => {
      const i = parseInt(ta.dataset.stgItemP, 10);
      if (Number.isFinite(i)) itemPromptEdits.set(i, ta.value);
    };
  });
  scope.querySelectorAll('[data-stg-item-refine]').forEach(btn => {
    btn.onclick = () => {
      const i = parseInt(btn.dataset.stgItemRefine, 10);
      const it = norm[i];
      const ta = scope.querySelector(`[data-stg-item-p="${i}"]`);
      if (!it || !ta) return;
      const kind = normalizeStageKind(it.kind) === 'video' ? 'video' : 'image';
      refinePromptModal({
        kind,
        getContext: () => ({
          prompt: ta.value,
          model: chosenFor(modelKindForStageKind(it.kind)) || it.model || '',
          sceneId: it.scene_id || '',
          projectId: S.projectId,
        }),
        onApply: next => {
          ta.value = next;
          itemPromptEdits.set(i, next);
          ta.dispatchEvent(new Event('input', { bubbles: true }));
          updateEstimate();
        },
      });
    };
  });

  updateEstimate();

  scope.querySelector('#sb-stg-cancel').addEventListener('click', closeModal);
  scope.querySelector('#sb-stg-go').addEventListener('click', async (ev) => {
    const btn = ev.currentTarget;
    btn.disabled = true;
    try {
      const merged = buildMergedItems();
      if (merged.some(it => it.model === 'minimax-h3-image')) {
        const ok = await ensureH3ImageTermsAccepted();
        if (!ok) { btn.disabled = false; return; }
      }
      await submitStageBatch(merged, title);
    } catch (e) {
      btn.disabled = false;
      toast(e.message, true, 5500);
    }
  });
}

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
  if (!av) { toast('No approval data available', true); return Promise.resolve(); }
  const approvalId = (av.row && av.row.id) || av.id || av.approval_id || '';
  const hasItemsOrRow = Array.isArray(av.items) || !!av.row;
  const batch = hasItemsOrRow ? av : null;
  return import('./director_review.js')
    .then(m => m.openDirectorReview({
      approvalId,
      batch,
      title: title || 'Approve generations',
      onDone: async () => { await refreshAfterStageOrApprove({ reload: true }); },
    }))
    .catch(e => { toast(e.message || 'Could not open approval review', true, 5000); });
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

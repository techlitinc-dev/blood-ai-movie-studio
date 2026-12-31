import { api, esc, toast } from './api.js';
import { S } from './state.js';
import { openOverlay } from './pod_common.js';
import {
  modelCostRangeLabel, estimateModelCostMicros, formatMoneyMicros,
  modelUnavailableHint, videoDurationsFor, videoUnavailableReason,
} from './cv_image_studio.js';
import { refinePromptModal } from './prompt_refine_ui.js';

function normKind(kind) {
  if (kind === 'image') return 'frame';
  if (kind === 'motion' || kind === 'mp4') return 'video';
  return kind || 'frame';
}

function modelKindFor(kind) {
  return normKind(kind) === 'video' ? 'video' : 'frame';
}

function findModel(id) {
  return (S.models || []).find(m => m.id === id) || null;
}

function defaultAvailableModel(kind, preferId = '') {
  const mk = modelKindFor(kind);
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
  return avail ? avail.id : '';
}

async function ensureModels() {
  if (!S.models || !S.models.length) {
    S.models = await api('/api/v1/models').catch(() => []);
  }
  return S.models || [];
}

function durSForRaw(it) {
  if (Number(it.duration_s) > 0) return Number(it.duration_s);
  if (Number(it.duration_ms) > 0) return Math.max(1, Math.round(Number(it.duration_ms) / 1000));
  return 5;
}

function itemUnitMicros(it, modelId, durS) {
  const m = findModel(modelId);
  if (!m) {
    return (it.serverMicros > 0 && modelId === it.origModel) ? it.serverMicros : (it.est_cost_cents || 0) * 10000;
  }
  if (m.provider === 'local') return 0;
  if (m.kind === 'video') return estimateModelCostMicros(m, { durationMs: (Number(durS) || 5) * 1000 });
  if (m.cost_usd_micros || m.price_per_mp_micros) return estimateModelCostMicros(m, { resolution: '1k' });
  return (Number(m.est_cost_cents) || 0) * 10000;
}

function costLabelFor(it, modelId, durS) {
  const m = findModel(modelId);
  if (m && m.provider === 'local') return 'Free';
  const mic = itemUnitMicros(it, modelId, durS);
  if (mic > 0) return formatMoneyMicros(mic);
  if (m && m.est_cost_cents) return formatMoneyMicros(m.est_cost_cents * 10000);
  return 'Quote unavailable';
}

function totalLabel(micros) {
  if (Number(micros) > 0) return formatMoneyMicros(micros);
  return S.currencyDisplay === 'USD' ? '$0 (local)' : '₹0 (local)';
}

function modelSelectOptionsHtml(it) {
  const mk = modelKindFor(it.kind);
  const pool = (S.models || []).filter(m => m.kind === mk);
  const durMs = (Number(it.durS) || 5) * 1000;
  const curId = it.model || '';
  let html = '';
  if (curId && !pool.some(m => m.id === curId)) {
    html += `<option value="${esc(curId)}" selected disabled data-unavail="1">${esc(curId)} — unavailable (choose a model below)</option>`;
  }
  for (const m of pool) {
    const isCur = m.id === curId;
    const sel = isCur ? ' selected' : '';
    const dis = !m.available ? ' disabled' : '';
    let suffix = '';
    if (mk === 'video') {
      const est = m.provider === 'local' ? 0 : estimateModelCostMicros(m, { durationMs: durMs });
      if (!m.available) suffix = ` — Unavailable (${videoUnavailableReason(m)})`;
      else if (m.provider === 'local') suffix = ' — Free · local';
      else suffix = est > 0 ? ` — ~${formatMoneyMicros(est)}` : ' — Quote unavailable';
    } else {
      if (!m.available) suffix = ` — Unavailable (${modelUnavailableHint(m)})`;
      else if (m.provider === 'local') suffix = ' — Free';
      else suffix = ` — ${modelCostRangeLabel(m)}`;
    }
    const tip = !m.available ? (m.note || 'Configure provider in Settings') : (m.note || m.label);
    html += `<option value="${esc(m.id)}" title="${esc(tip)}"${sel}${dis}>${esc(m.label + suffix)}</option>`;
  }
  return html;
}

function durationOptionsHtml(it) {
  const m = findModel(it.model);
  const list = videoDurationsFor(m);
  const cur = Number(it.durS) || 5;
  const all = list.includes(cur) ? list.slice() : [cur, ...list].sort((a, b) => a - b);
  return all.map(d => `<option value="${d}" ${d === cur ? 'selected' : ''}>${d}s</option>`).join('');
}

function normalizeBatch(raw) {
  const r = raw || {};
  const row = r.row || (r.id || r.status || r.project_id ? r : {});
  return {
    id: row.id || r.id || r.approval_id || '',
    status: row.status || r.status || 'pending',
    items: Array.isArray(r.items) ? r.items : null,
    row,
  };
}

async function loadBatches(opts) {
  const out = [];
  const seen = new Set();
  const pushUnique = (b) => {
    if (!b) return;
    const key = b.id || ('anon_' + out.length);
    if (seen.has(key)) return;
    seen.add(key);
    out.push(b);
  };
  const fetchView = async (id) => {
    try { return await api(`/api/v1/approvals/${encodeURIComponent(id)}`); } catch { return null; }
  };

  if (Array.isArray(opts.batches) && opts.batches.length) {
    for (const raw of opts.batches) {
      const nb = normalizeBatch(raw);
      if (!nb.items && nb.id) {
        const v = await fetchView(nb.id);
        if (v) nb.items = Array.isArray(v.items) ? v.items : [];
      }
      pushUnique(nb);
    }
  } else if (opts.batch) {
    const nb = normalizeBatch(opts.batch);
    if (!nb.items && nb.id) {
      const v = await fetchView(nb.id);
      if (v) { nb.items = Array.isArray(v.items) ? v.items : []; nb.status = (v.row && v.row.status) || nb.status; nb.row = v.row || nb.row; }
    }
    pushUnique(nb);
  } else {
    const res = await api(`/api/v1/projects/${S.projectId}/approvals?pending=1`);
    const list = Array.isArray(res) ? res : [];
    if (opts.approvalId && !list.some(v => ((v.row && v.row.id) || v.id) === opts.approvalId)) {
      const one = await fetchView(opts.approvalId);
      if (one) pushUnique(normalizeBatch(one));
    }
    for (const raw of list) pushUnique(normalizeBatch(raw));
    if (opts.approvalId) {
      const idx = out.findIndex(b => b.id === opts.approvalId);
      if (idx > 0) { const [b] = out.splice(idx, 1); out.unshift(b); }
    }
  }
  for (const b of out) {
    if (!b.items && b.id) {
      const v = await fetchView(b.id);
      b.items = v && Array.isArray(v.items) ? v.items : [];
      if (v && v.row) { b.row = v.row; b.status = v.row.status || b.status; }
    }
    if (!b.items) b.items = [];
  }
  return out;
}

function toItemState(raw) {
  const estCents = Number(raw.est_cost_cents || raw.cost_cents || 0) || 0;
  const kind = normKind(raw.kind);
  return {
    gen_id: raw.gen_id || '',
    label: raw.label || raw.kind || 'Generation',
    kind,
    rawKind: raw.kind || kind,
    model: raw.model || '',
    origModel: raw.model || '',
    serverMicros: Number(raw.cost_usd_micros || 0) || 0,
    durS: durSForRaw(raw),
    prompt: raw.prompt || '',
    est_cost_cents: estCents,
    checked: raw.checked !== false,
    scene_id: raw.scene_id || '',
  };
}

function sceneTag(sid) {
  if (!sid) return '';
  const sc = (S.sceneTiles || []).map(t => (t && t.row) || t).find(s => s && s.id === sid);
  return sc ? `SC ${sc.scene_num}` : '';
}

function itemRowHtml(it, i) {
  const isVid = modelKindFor(it.kind) === 'video';
  const scLbl = sceneTag(it.scene_id);
  return `<div class="dr-item" data-dr-i="${i}">
    <input type="checkbox" class="sb-check dr-chk" data-i="${i}" ${it.checked ? 'checked' : ''}>
    <div class="dr-item-main">
      <div class="dr-item-head">
        <div class="dr-item-title" title="${esc(it.label)}">${esc(it.label)}<span class="dr-kind">${esc(it.rawKind || it.kind)}</span>${scLbl ? `<span class="dr-sc-tag">${esc(scLbl)}</span>` : ''}</div>
        <span class="dr-cost" data-dr-cost="${i}"></span>
      </div>
      <div class="dr-warn" data-dr-warn="${i}" style="display:none"></div>
      <textarea class="txt dr-prompt" data-i="${i}" placeholder="Prompt…">${esc(it.prompt)}</textarea>
      <div class="dr-controls">
        <select class="sel dr-model" data-i="${i}" title="Generation model — unavailable models are disabled">${modelSelectOptionsHtml(it)}</select>
        ${isVid ? `<select class="sel dr-dur" data-i="${i}" title="Duration (seconds)" style="width:78px;flex-shrink:0">${durationOptionsHtml(it)}</select>` : ''}
        ${it.gen_id && isVid ? `<button type="button" class="btn ghost sm" data-dr-vidset="${i}" title="Video generation settings (start/end frames, references, seed, audio)">Settings</button>` : ''}
        <button type="button" class="btn ghost sm" data-dr-refine="${i}" title="Refine this prompt with the model-aware prompt agent">✨ Refine</button>
      </div>
    </div>
  </div>`;
}

export async function openDirectorReview(opts = {}) {
  const o = opts || {};
  await ensureModels();
  const batches = await loadBatches(o);
  if (!batches.length) {
    toast(o.approvalId ? 'This approval batch was already resolved' : 'No pending approvals — batches will run automatically per policy');
    return null;
  }

  let curIdx = 0;
  const itemStatesByBatch = new Map();
  const getItems = (b) => {
    if (!itemStatesByBatch.has(b)) itemStatesByBatch.set(b, (b.items || []).map(toItemState));
    return itemStatesByBatch.get(b);
  };

  const ov = openOverlay({
    title: o.title || 'Review & approve',
    subtitle: 'Review prompts, models and duration — unchecked items stay staged on the canvas',
    zIndex: 950,
    width: 'min(1100px, 96vw)',
    maxWidth: '1100px',
    flat: true,
  });

  const root = ov.root;
  const modalEl = root.querySelector('.pc-modal') || root;
  const body = ov.body;
  body.style.padding = '0';

  const footer = document.createElement('div');
  footer.className = 'dr-footer';
  footer.innerHTML = `
    <span id="dr-total" class="dr-total"></span>
    <button type="button" class="btn ghost" id="dr-close">Close</button>
    <button type="button" class="btn ghost" id="dr-skip">Skip all</button>
    <button type="button" class="btn primary sb-btn-dark" id="dr-run">Approve &amp; run</button>`;
  modalEl.appendChild(footer);
  footer.querySelector('#dr-close').onclick = () => ov.close('close');

  let busy = false;
  let badState = { anyBadChecked: false, n: 0 };
  let videoPollTimer = null;
  let videoMod = null;

  const stopVideoWatch = (restoreOverlay = true, closePanel = false) => {
    if (videoPollTimer) { clearInterval(videoPollTimer); videoPollTimer = null; }
    if (restoreOverlay && root.style.display === 'none') root.style.display = '';
    if (closePanel && videoMod && typeof videoMod.closeVideoPanel === 'function') {
      try { videoMod.closeVideoPanel(); } catch {}
    }
  };
  ov.onCleanup(() => stopVideoWatch(false, true));

  const patchGen = async (genId, bodyObj) => {
    if (!genId) return true;
    try {
      await api(`/api/v1/generations/${encodeURIComponent(genId)}`, 'PATCH', bodyObj);
      return true;
    } catch (e) {
      toast(e.message || 'Could not update staged generation', true, 5000);
      return false;
    }
  };

  const refreshApprovalsState = async () => {
    try {
      if (S.projectId) {
        const list = await api(`/api/v1/projects/${S.projectId}/approvals?pending=1`);
        S.approvals = Array.isArray(list) ? list : S.approvals;
      }
    } catch {}
    const ab = document.getElementById('tb-appr-badge');
    if (ab) { const n = (S.approvals || []).length; ab.style.display = n ? 'flex' : 'none'; ab.textContent = n; }
    if (window.__appActions && window.__appActions.triggerPoll) window.__appActions.triggerPoll();
    window.dispatchEvent(new CustomEvent('flick:refresh-canvas'));
    window.dispatchEvent(new CustomEvent('flick:refresh-story'));
    window.dispatchEvent(new CustomEvent('flick:approvals-updated'));
  };

  const renderBatch = () => {
    const b = batches[curIdx];
    if (!b) { ov.close(); return; }
    const items = getItems(b);
    const avId = b.id;

    body.innerHTML = `
      ${batches.length > 1 ? `<div class="dr-tabs" role="tablist">${batches.map((bb, i) => `<button type="button" class="dr-tab ${i === curIdx ? 'active' : ''}" data-dr-tab="${i}">Batch ${i + 1} (${(getItems(bb) || []).length})</button>`).join('')}</div>` : ''}
      <div class="dr-scroll">
        <div class="dr-top-note">
          <div class="muted" style="font-size:12px;line-height:1.5">
            ${items.length} item(s) staged.${avId ? '' : ' (Preview — missing approval id)'} Unchecked items stay staged on the canvas without running. Local Studio models cost $0 and run on this machine.
            ${b.status !== 'pending' ? `<div style="margin-top:4px;color:#a3641b;font-weight:600">Approval status: ${esc(b.status)}</div>` : ''}
          </div>
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
            <button type="button" class="btn sm" id="dr-fix-unavail" style="display:none">Fix unavailable models</button>
            <button type="button" class="btn ghost sm" id="dr-sel-all">Select all</button>
            <button type="button" class="btn ghost sm" id="dr-sel-none">Select none</button>
          </div>
        </div>
        <div class="dr-list">${items.map((it, i) => itemRowHtml(it, i)).join('') || '<div class="muted" style="padding:28px;text-align:center">No items in this batch.</div>'}</div>
      </div>`;

    const scope = body;
    const runBtn = footer.querySelector('#dr-run');
    const skipBtn = footer.querySelector('#dr-skip');

    const recompute = () => {
      let totalMicros = 0, n = 0, anyBadChecked = false, anyUnavail = false;
      const rows = Array.from(scope.querySelectorAll('.dr-item'));
      rows.forEach((el) => {
        const i = parseInt(el.dataset.drI, 10) || 0;
        const m = items[i];
        if (!m) return;
        m.checked = !!el.querySelector('.dr-chk')?.checked;
        m.prompt = el.querySelector('.dr-prompt')?.value ?? m.prompt;
        m.model = el.querySelector('.dr-model')?.value || '';
        const durEl = el.querySelector('.dr-dur');
        if (durEl) m.durS = Number(durEl.value) || m.durS || 5;
        const mi = findModel(m.model);
        const avail = !!(mi && mi.available);
        el.classList.toggle('unchecked', !m.checked);
        el.classList.toggle('unavail', m.checked && !avail);
        const costEl = el.querySelector('[data-dr-cost]');
        if (costEl) costEl.textContent = costLabelFor(m, m.model, m.durS);
        const warnEl = el.querySelector('[data-dr-warn]');
        if (!avail || m.model !== m.origModel && !m.model) {
          if (warnEl) {
            warnEl.style.display = 'inline-flex';
            warnEl.textContent = !m.model ? 'Model missing — pick an available model below' : `⚠ Model unavailable (${m.model}) — choose an available model below or click Fix unavailable models`;
          }
        } else if (warnEl) warnEl.style.display = 'none';
        if (!avail) anyUnavail = true;
        if (m.checked) {
          totalMicros += itemUnitMicros(m, m.model, m.durS);
          n++;
          if (!avail) anyBadChecked = true;
        }
      });
      const totEl = footer.querySelector('#dr-total');
      const anyNonLocalChecked = rows.some((el) => {
        const i = parseInt(el.dataset.drI, 10) || 0;
        const mi = items[i] && findModel(el.querySelector('.dr-model')?.value || '');
        return items[i] && items[i].checked && (!mi || mi.provider !== 'local');
      });
      if (totEl) totEl.textContent = `${n} of ${items.length} selected · est. total ${totalMicros === 0 && anyNonLocalChecked ? 'Quote unavailable' : totalLabel(totalMicros)}${anyBadChecked ? ' · unavailable model selected' : ''}`;
      if (runBtn) runBtn.disabled = busy || !avId || n === 0 || anyBadChecked || b.status !== 'pending';
      if (skipBtn) skipBtn.disabled = busy || !avId || b.status !== 'pending';
      const fixBtn = scope.querySelector('#dr-fix-unavail');
      if (fixBtn) fixBtn.style.display = anyUnavail ? '' : 'none';
      badState = { anyBadChecked, n };
    };

    scope.querySelectorAll('[data-dr-tab]').forEach(btn => {
      btn.onclick = () => { if (busy) return; curIdx = parseInt(btn.dataset.drTab, 10) || 0; renderBatch(); };
    });

    scope.querySelectorAll('.dr-chk, .dr-prompt').forEach(el => {
      el.addEventListener('change', recompute);
      el.addEventListener('input', recompute);
    });

    scope.querySelectorAll('.dr-model').forEach(sel => {
      sel.addEventListener('change', async () => {
        const i = parseInt(sel.dataset.i, 10) || 0;
        const m = items[i];
        if (!m) return;
        m.model = sel.value;
        const mi = findModel(m.model);
        const rowEl = scope.querySelector(`.dr-item[data-dr-i="${i}"]`);
        if (rowEl && modelKindFor(m.kind) === 'video') {
          const list = videoDurationsFor(mi);
          if (!list.includes(m.durS)) m.durS = list.includes(5) ? 5 : (list[0] || 5);
          const durEl = rowEl.querySelector('.dr-dur');
          if (durEl) durEl.innerHTML = durationOptionsHtml(m);
        }
        recompute();
        if (m.gen_id && mi && mi.available) {
          const ok = await patchGen(m.gen_id, { model: mi.id, provider: mi.provider, ...(modelKindFor(m.kind) === 'video' ? { duration_s: m.durS } : {}) });
          if (ok) m.origModel = m.model;
        }
      });
    });

    scope.querySelectorAll('.dr-dur').forEach(dsel => {
      dsel.addEventListener('change', async () => {
        const i = parseInt(dsel.dataset.i, 10) || 0;
        const m = items[i];
        if (!m) return;
        m.durS = Number(dsel.value) || 5;
        const mi = findModel(m.model);
        const rowEl = scope.querySelector(`.dr-item[data-dr-i="${i}"]`);
        if (rowEl) {
          const msel = rowEl.querySelector('.dr-model');
          if (msel && mi) msel.innerHTML = modelSelectOptionsHtml(m);
        }
        recompute();
        if (m.gen_id && mi && mi.available) {
          await patchGen(m.gen_id, { duration_s: m.durS, model: mi.id, provider: mi.provider });
        }
      });
    });

    const selAll = scope.querySelector('#dr-sel-all');
    if (selAll) selAll.onclick = () => { scope.querySelectorAll('.dr-chk').forEach(c => { c.checked = true; }); recompute(); };
    const selNone = scope.querySelector('#dr-sel-none');
    if (selNone) selNone.onclick = () => { scope.querySelectorAll('.dr-chk').forEach(c => { c.checked = false; }); recompute(); };

    const fixBtn = scope.querySelector('#dr-fix-unavail');
    if (fixBtn) fixBtn.onclick = async () => {
      let changed = 0;
      items.forEach((m) => {
        const mi = findModel(m.model);
        if (!mi || !mi.available) {
          const rep = defaultAvailableModel(m.kind, '');
          if (rep) { m.model = rep; m.durS = videoDurationsFor(findModel(rep)).includes(m.durS) ? m.durS : (videoDurationsFor(findModel(rep))[0] || 5); changed++; }
        }
      });
      if (!changed) { toast('No replacement available model found for these items', true); return; }
      scope.querySelectorAll('.dr-item').forEach((el, i) => {
        const m = items[i];
        const msel = el.querySelector('.dr-model');
        if (msel) msel.innerHTML = modelSelectOptionsHtml(m);
        const dsel = el.querySelector('.dr-dur');
        if (dsel) dsel.innerHTML = durationOptionsHtml(m);
      });
      recompute();
      toast(`Switched ${changed} item(s) to available default models`);
    };

    scope.querySelectorAll('[data-dr-refine]').forEach(btn => {
      btn.onclick = () => {
        const i = parseInt(btn.dataset.drRefine, 10) || 0;
        const itemEl = btn.closest('.dr-item') || scope.querySelector(`.dr-item[data-dr-i="${i}"]`);
        if (!itemEl || !items[i]) return;
        const ta = itemEl.querySelector('.dr-prompt');
        const rowModelSel = itemEl.querySelector('.dr-model');
        if (!ta) return;
        const selModelInfo = rowModelSel ? findModel(rowModelSel.value) : null;
        const rKind = (normalizeStageKindForRefine(items[i].kind) === 'video') || (selModelInfo && selModelInfo.kind === 'video') ? 'video' : 'image';
        const sceneId = items[i].scene_id || '';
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
            items[i].prompt = next;
            ta.dispatchEvent(new Event('input', { bubbles: true }));
            recompute();
          },
        });
      };
    });

    scope.querySelectorAll('[data-dr-vidset]').forEach(btn => {
      btn.onclick = async () => {
        const i = parseInt(btn.dataset.drVidset, 10) || 0;
        const it = items[i];
        const gid = it && it.gen_id;
        if (!gid) { toast('No staged generation id on this item', true); return; }
        try {
          const mod = await import('./cv_video_panel.js');
          if (!mod || typeof mod.openVideoGenSettings !== 'function') { toast('Video settings panel is unavailable', true); return; }
          videoMod = mod;
          const h = await mod.openVideoGenSettings(gid);
          if (!h) return;
          stopVideoWatch(false, false);
          videoMod = mod;
          root.style.display = 'none';
          toast('Video settings opened — close its panel to return to this review', false, 3500);
          videoPollTimer = setInterval(async () => {
            const p = document.getElementById('cv-vidpanel');
            if (p && p.isConnected && p.classList.contains('open') && p.style.display !== 'none') return;
            stopVideoWatch(true, false);
            try {
              const genList = await api(`/api/v1/projects/${S.projectId}/generations`);
              const g = (Array.isArray(genList) ? genList : ((genList && genList.items) || [])).find(x => x && x.id === gid);
              if (g && !ov.isOpen()) return;
              if (g && it) {
                it.prompt = g.prompt != null ? g.prompt : it.prompt;
                it.model = g.model || it.model;
                it.origModel = it.model;
                if (Number(g.duration_ms) > 0) it.durS = Math.max(1, Math.round(Number(g.duration_ms) / 1000));
                const rowEl = scope.querySelector(`.dr-item[data-dr-i="${i}"]`);
                if (rowEl && document.contains(rowEl)) {
                  const ta = rowEl.querySelector('.dr-prompt');
                  if (ta) ta.value = it.prompt;
                  const msel = rowEl.querySelector('.dr-model');
                  if (msel) msel.innerHTML = modelSelectOptionsHtml(it);
                  const dsel = rowEl.querySelector('.dr-dur');
                  if (dsel) dsel.innerHTML = durationOptionsHtml(it);
                }
              }
            } catch {}
            recompute();
          }, 600);
        } catch (e) { toast(e.message || 'Could not open video settings', true, 5000); }
      };
    });

    const showDone = (headline, sub, extraBatchLeft = 0) => {
      body.innerHTML = `
        <div style="flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:48px 24px;text-align:center;min-height:260px;background:#ffffff">
          <div style="font-size:20px;font-weight:650;color:#1f2937;margin-bottom:8px">${esc(headline)}</div>
          <div class="muted" style="font-size:13px;max-width:520px;line-height:1.6">${esc(sub)}</div>
        </div>`;
      footer.innerHTML = `
        <span class="dr-total">${extraBatchLeft ? `${extraBatchLeft} other batch(es) still pending` : ''}</span>
        <button type="button" class="btn primary sb-btn-dark" id="dr-done-close">${extraBatchLeft ? 'Close' : 'Done'}</button>
        ${extraBatchLeft ? '<button type="button" class="btn" id="dr-next-batch">Review next batch</button>' : ''}`;
      footer.querySelector('#dr-done-close').onclick = () => ov.close('done');
      const nb = footer.querySelector('#dr-next-batch');
      if (nb) nb.onclick = () => { renderBatch(); };
    };

    skipBtn.onclick = async () => {
      if (!avId || busy) return;
      busy = true;
      skipBtn.disabled = true;
      try {
        const res = await api(`/api/v1/approvals/${encodeURIComponent(avId)}/decide`, 'POST', { decisions: [], skip_all: true });
        await refreshApprovalsState();
        if (o.onDone) { try { await o.onDone(res); } catch {} }
        toast('Approval skipped — items stay staged on canvas');
        batches.splice(curIdx, 1);
        if (!batches.length) { ov.close('skip'); return; }
        if (curIdx >= batches.length) curIdx = 0;
        showDone('Batch skipped', 'Items remain staged on the canvas and were not run.', batches.length);
      } catch (e) { busy = false; recompute(); toast(e.message, true, 5000); return; }
      busy = false;
    };

    runBtn.onclick = async () => {
      if (!avId || busy) return;
      recompute();
      if (!badState.n) { toast('Check at least one item to run, or use Skip all'); return; }
      if (badState.anyBadChecked) { toast('Some selected items use unavailable models — pick an available model or click Fix unavailable models', true, 5000); return; }
      const decisions = items.map(it => ({ gen_id: it.gen_id, checked: !!it.checked, model: it.model, prompt: it.prompt }));
      busy = true;
      runBtn.disabled = true;
      skipBtn.disabled = true;
      try {
        for (const it of items) {
          if (!it.checked || modelKindFor(it.kind) !== 'video' || !it.gen_id) continue;
          const mi = findModel(it.model);
          await patchGen(it.gen_id, { duration_s: it.durS, ...(mi && mi.available ? { model: mi.id, provider: mi.provider } : {}) });
        }
        await api(`/api/v1/approvals/${encodeURIComponent(avId)}/decide`, 'POST', { decisions, skip_all: false });
      } catch (e) {
        busy = false;
        runBtn.disabled = false;
        skipBtn.disabled = false;
        toast(e.message, true, 5500);
        return;
      }
      const totalMicros = items.filter(it => it.checked).reduce((a, it) => a + itemUnitMicros(it, it.model, it.durS), 0);
      const queuedN = decisions.filter(d => d.checked).length;
      toast(`${queuedN} generation(s) queued${totalMicros ? ' · est. ' + totalLabel(totalMicros) : ' · free local'}`);
      await refreshApprovalsState();
      let onDoneRes = null;
      if (o.onDone) { try { onDoneRes = await o.onDone({ queued: queuedN, approvalId: avId }); } catch {} }
      batches.splice(curIdx, 1);
      if (!batches.length) { ov.close('done'); return; }
      if (curIdx >= batches.length) curIdx = 0;
      showDone(`Started ${queuedN} job(s)`, `Generation jobs are now running in the background.${onDoneRes ? '' : ' Unchecked items stay staged on the canvas.'}`, batches.length);
      busy = false;
    };

    recompute();
  };

  renderBatch();
  return ov;
}

function normalizeStageKindForRefine(k) {
  return normKind(k) === 'video' ? 'video' : 'image';
}

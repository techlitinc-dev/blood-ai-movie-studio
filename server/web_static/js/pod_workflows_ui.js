import { api, esc, icon, toast } from './api.js';
import { S } from './state.js';
import { jfetch, openOverlay, confirmOverlay } from './pod_common.js';

const CAP_OPTIONS = [
  ['general', 'general — general model list'],
  ['frame_to_video', 'frame_to_video — Frame to Video'],
  ['omni', 'omni — Omni / multi-reference'],
  ['motion_ref', 'motion_ref — Motion Reference menu'],
  ['edit_video', 'edit_video — Edit Video menu'],
  ['extend', 'extend — Extend Video menu'],
  ['dialogue', 'dialogue — Character Dialogue'],
  ['sfx', 'sfx — Sound Effects menu'],
];
const CAP_VALUES = new Set(CAP_OPTIONS.map(c => c[0]));
const RESERVED_TOKENS = new Set(['prompt', 'negative', 'seed', 'width', 'height', 'length']);

function parseJsonSafe(text, fallback) {
  if (typeof text !== 'string' || !text.trim()) return fallback;
  try { const v = JSON.parse(text); return v === null || v === undefined ? fallback : v; } catch { return fallback; }
}

function asArray(v) { return Array.isArray(v) ? v : []; }

function mEntryName(m) { return String((m && (m.name || m.match)) || ''); }
function mFolder(m) { return String((m && (m.folder || m.category)) || 'diffusion_models'); }

function sizeLabelBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n <= 0) return '';
  const gb = n / 1073741824;
  return gb >= 1 ? `${gb.toFixed(2)} GB` : `${(n / 1048576).toFixed(0)} MB`;
}

async function refreshModels() {
  try {
    const ms = await api('/api/v1/models');
    if (Array.isArray(ms)) S.models = ms;
  } catch {}
  return S.models || [];
}

async function copyTextValue(text) {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {}
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch { return false; }
}

function capOptionsHtml(cur) {
  const c = String(cur || 'general');
  const list = CAP_VALUES.has(c) ? CAP_OPTIONS.slice() : [[c, `${c} (custom)`], ...CAP_OPTIONS];
  return list.map(([v, lbl]) => `<option value="${esc(v)}" ${v === c ? 'selected' : ''}>${esc(lbl)}</option>`).join('');
}

function capLabelText(cap) {
  const hit = CAP_OPTIONS.find(c => c[0] === cap);
  return hit ? hit[1] : (cap || 'general');
}

function loaderRelTarget(relPath, fallbackName) {
  const p = String(relPath || '').replace(/\\/g, '/').replace(/^models\//, '');
  const slash = p.indexOf('/');
  if (slash >= 0 && slash < p.length - 1) return p.slice(slash + 1);
  return String(fallbackName || p || '');
}

// ────────────────────────────────────────────────────────────────────────────
// Workflow Library
// ────────────────────────────────────────────────────────────────────────────

export function openWorkflowLibraryModal(opts = {}) {
  const state = {
    rows: [],
    loaded: false,
    loading: true,
    loadErr: '',
    openModels: new Set(opts.openModelsFor ? [String(opts.openModelsFor)] : []),
    openEdit: new Set(),
    preflight: new Map(),
    preflightBusy: new Set(),
    volumeCache: new Map(),
  };
  const timers = new Map();

  const clearTimer = (id) => {
    if (timers.has(id)) { clearTimeout(timers.get(id)); timers.delete(id); }
  };
  const clearAllTimers = () => { for (const k of Array.from(timers.keys())) clearTimer(k); };

  const ov = openOverlay({
    title: 'Workflow Library — Custom ComfyUI Models',
    subtitle: 'Enabled workflows appear in image/video model dropdowns as podwf_<id> · Saved studio-wide across films',
    zIndex: opts.zIndex || 1160,
    width: 'min(1180px, 96vw)',
    maxWidth: '1180px',
    headExtraHtml: `<button type="button" class="pc-btn primary sm" data-wf-import-top>Import ComfyUI workflow…</button>`,
    onClose: () => { clearAllTimers(); if (typeof opts.onClose === 'function') opts.onClose(); },
  });
  ov.onCleanup(() => clearAllTimers());

  const cardHtml = (row) => {
    const id = row.id;
    const models = asArray(parseJsonSafe(row.models_json, []));
    const aliases = parseJsonSafe(row.filename_aliases_json, {}) || {};
    const packs = asArray(parseJsonSafe(row.node_packs_json, []));
    const unresolved = models.filter(m => {
      const mn = mEntryName(m);
      const hasAlias = !!(mn && aliases[mn]);
      return !hasAlias && !(m.auto_download && m.url);
    }).length;
    const modelId = `podwf_${row.id}`;
    const capOpen = state.openModels.has(id);
    const editOpen = state.openEdit.has(id);
    const pf = state.preflight.get(id);
    const pfBusy = state.preflightBusy.has(id);

    let pfHtml = '';
    if (pf) {
      const stKind = pf.state === 'ready' ? 'ok' : (pf.state === 'preparing' ? 'info' : (pf.state === 'error' ? 'err' : 'warn'));
      const pct = Math.max(0, Math.min(100, Number(pf.percent) || 0));
      pfHtml = `<div class="pc-note ${pf.state === 'ready' ? 'ok' : (pf.state === 'error' ? 'err' : (pf.state === 'preparing' ? '' : 'warn'))}" data-pwf-pf="${esc(id)}" style="margin-bottom:0">
        <div class="pc-between"><span class="pc-pill ${stKind}">${esc(pf.state || 'unknown')}</span><b>${pct}%</b></div>
        <div class="pc-prog"><i style="width:${pct}%"></i></div>
        <div style="margin-top:6px">${esc(pf.detail || '')}</div>
        ${Array.isArray(pf.unresolved_models) && pf.unresolved_models.length ? `<div style="margin-top:5px">Unresolved: ${esc(pf.unresolved_models.join(', '))}</div>` : ''}
      </div>`;
    }

    const editPanel = editOpen ? `<div class="pwf-subpanel" data-wf-edit-panel="${esc(id)}">
      <div class="pc-grid2">
        <div>
          <label class="pc-lbl">Workflow name</label>
          <input class="pc-inp" style="width:100%" data-wf-name-inp value="${esc(row.name || '')}" maxlength="120" />
        </div>
        <div>
          <label class="pc-lbl">Frame length mode</label>
          <input class="pc-inp" style="width:100%" value="${esc(row.frame_mode || 'literal')}" disabled title="frame_mode is set on import" />
        </div>
      </div>
      <label class="pc-lbl">Extra exposed parameters (extra_params JSON array)</label>
      <textarea class="pc-inp pwf-ta-code" rows="3" data-wf-extra-inp>${esc(row.extra_params_json || '[]')}</textarea>
      <div class="pc-row" style="margin-top:8px;justify-content:flex-end">
        <button type="button" class="pc-btn primary sm" data-wf-save-edit="${esc(id)}">Save details</button>
      </div>
    </div>` : '';

    let modelsPanel = '';
    if (capOpen) {
      const itemsHtml = models.length ? models.map((m, idx) => {
        const mn = mEntryName(m);
        const folder = mFolder(m);
        const alias = aliases[mn] || '';
        const auto = !!(m.auto_download && m.url);
        const sz = sizeLabelBytes(m.size);
        const folderKey = folder.split('/')[0];
        const stBadge = alias
          ? `<span class="pc-pill ok">Aliased</span>`
          : (auto ? `<span class="pc-pill info">Auto-downloads once</span>` : `<span class="pc-pill warn">Needs resolution</span>`);
        return `<div class="pwf-model-item" data-m-idx="${idx}">
          <div class="pc-between">
            <div class="pc-row" style="gap:6px">
              <code style="font-size:12px;color:#1f2937">${esc(mn)}</code>
              <span class="pc-pill">models/${esc(folder)}</span>
              ${sz ? `<span class="pc-muted">${esc(sz)}</span>` : ''}
              ${stBadge}
            </div>
            ${alias ? `<span class="pc-pill ok" title="Alias target">→ ${esc(alias)} <button type="button" class="pc-btn sm" data-wf-clear-alias="${idx}" style="padding:1px 6px;margin-left:4px">×</button></span>` : ''}
          </div>
          <div class="pwf-model-grid">
            <div>
              <div class="pwf-mini-label">Alias existing volume file</div>
              <div class="pc-row" style="flex-wrap:nowrap">
                <input class="pc-inp" style="flex:1;min-width:0" list="pwf-dl-${esc(id)}-${idx}" data-alias-inp value="${esc(alias)}" placeholder="e.g. flux1-dev.safetensors" />
                <button type="button" class="pc-btn sm" data-wf-alias-save="${idx}" title="Map graph filename to a file already on the volume">Save Alias</button>
              </div>
              <datalist id="pwf-dl-${esc(id)}-${idx}" data-dl-folder="${esc(folderKey)}" data-dl-cat="${esc(folder)}"></datalist>
            </div>
            <div>
              <div class="pwf-mini-label">Or direct download URL (https)</div>
              <div class="pc-row" style="flex-wrap:nowrap;margin-bottom:5px">
                <input class="pc-inp" style="flex:1;min-width:0" data-url-inp value="${esc(m.auto_download ? (m.url || '') : '')}" placeholder="https://huggingface.co/…/resolve/main/file.safetensors" />
                <button type="button" class="pc-btn primary sm" data-wf-url-save="${idx}">Save URL</button>
              </div>
              <div class="pc-row" style="flex-wrap:nowrap">
                <input class="pc-inp" style="width:145px" data-folder-inp value="${esc(folder)}" title="Category folder under models/" placeholder="diffusion_models" />
                <input class="pc-inp" style="flex:1;min-width:0" data-sha-inp value="${esc(m.sha256 || '')}" placeholder="Optional SHA-256" />
              </div>
            </div>
          </div>
        </div>`;
      }).join('') : `<div class="pc-muted">No model weight loaders detected in this graph (pure math/audio-graph or custom loader classes).</div>`;

      modelsPanel = `<div class="pwf-subpanel" data-wf-models-panel="${esc(id)}">
        <div class="pc-note" style="margin-top:0">Upload large <code>.safetensors</code> weights from your computer in <b>Pod Studio → Files</b> tab (into <code>models/&lt;category&gt;</code>), then choose or type them as an <b>Alias</b> here. Alias targets are loader-relative paths inside the category folder.</div>
        ${itemsHtml}
      </div>`;
    }

    return `<div class="pc-card" data-wf-card="${esc(id)}" style="margin-bottom:11px;${String(opts.highlightId || '') === id ? 'border-color:#7cb0f5;box-shadow:0 0 0 3px rgba(59,130,246,0.10)' : ''}">
      <div class="pwf-wf-card-head">
        <label class="pc-row" style="gap:5px;font-size:12px;color:#374151;cursor:pointer" title="Enabled workflows show up in model dropdowns">
          <input type="checkbox" data-wf-enabled="${esc(id)}" ${Number(row.enabled) === 1 ? 'checked' : ''} /> Enabled
        </label>
        <b style="font-size:14px;color:#111827">${esc(row.name || '')}</b>
        <span class="pc-pill ${row.kind === 'video' ? 'info' : ''}">${row.kind === 'video' ? 'Video' : 'Image'}</span>
        <select class="pc-sel" data-wf-cap-sel="${esc(id)}" title="Capability tag controls which menus find this workflow" style="padding:4px 8px;font-size:11.5px">${capOptionsHtml(row.capability)}</select>
        <span class="pc-row" style="gap:4px;margin-left:auto">
          <code style="font-size:11.5px;background:#f4f5f7;padding:3px 7px;border-radius:5px;color:#344054">${esc(modelId)}</code>
          <button type="button" class="pc-btn sm" data-wf-copy="${esc(id)}" title="Copy model id podwf_${esc(id)}">Copy</button>
        </span>
      </div>
      <div class="pc-muted" style="margin-top:7px">
        ${models.length} weight file${models.length === 1 ? '' : 's'} · ${unresolved} unresolved · ${packs.length} custom node pack${packs.length === 1 ? '' : 's'} · capability: <b title="${esc(capLabelText(row.capability))}">${esc(row.capability || 'general')}</b> · Studio-wide
      </div>
      <div class="pc-row" style="margin-top:9px;gap:6px">
        <button type="button" class="pc-btn sm ${capOpen ? 'teal' : ''}" data-wf-toggle-models="${esc(id)}">Resolve models</button>
        <button type="button" class="pc-btn sm" data-wf-preflight="${esc(id)}" ${pfBusy ? 'disabled' : ''}>${pfBusy ? 'Preflight running…' : 'Preflight'}</button>
        <button type="button" class="pc-btn sm" data-wf-toggle-edit="${esc(id)}">${editOpen ? 'Close edit' : 'Edit details'}</button>
        <button type="button" class="pc-btn danger sm" data-wf-del="${esc(id)}" style="margin-left:auto">Delete</button>
      </div>
      ${pfHtml ? `<div style="margin-top:10px">${pfHtml}</div>` : ''}
      ${editPanel}
      ${modelsPanel}
    </div>`;
  };

  function renderList() {
    const body = ov.body;
    const cardsEl = body.querySelector('[data-wf-cards]');
    const statusEl = body.querySelector('[data-wf-lib-status]');
    if (!cardsEl) return;
    if (statusEl) {
      if (state.loading) statusEl.textContent = 'Loading saved workflows…';
      else if (state.loadErr) statusEl.textContent = state.loadErr;
      else statusEl.textContent = `${state.rows.length} saved workflow${state.rows.length === 1 ? '' : 's'} · Model IDs (podwf_…) update immediately on save, toggle, and delete.`;
    }
    cardsEl.innerHTML = state.rows.length
      ? state.rows.map(cardHtml).join('')
      : (!state.loading && !state.loadErr ? `<div class="pc-card" style="text-align:center;padding:32px"><div style="font-weight:650;font-size:14px;color:#1f2937;margin-bottom:6px">No custom workflows yet</div><div class="pc-muted">Click <b>Import ComfyUI workflow…</b> to export an API-format workflow from ComfyUI and add it to model dropdowns.</div></div>` : '');
  }

  async function loadList() {
    state.loading = true; state.loadErr = '';
    renderList();
    try {
      const res = await jfetch('/api/v1/pod/workflows', null, 'GET');
      state.rows = asArray(res && res.items);
      state.loaded = true;
    } catch (e) {
      state.loadErr = e.message || 'Failed to load workflows';
    } finally {
      state.loading = false;
      renderList();
      if (opts.highlightId) {
        const c = ov.body.querySelector(`[data-wf-card]`);
        const target = Array.from(ov.body.querySelectorAll('[data-wf-card]')).find(el => el.getAttribute('data-wf-card') === String(opts.highlightId));
        if (target) { (target || c).scrollIntoView({ block: 'start', behavior: 'smooth' }); }
      }
    }
  }

  function replaceRow(updated) {
    if (!updated || !updated.id) return;
    const i = state.rows.findIndex(r => r.id === updated.id);
    if (i >= 0) state.rows[i] = updated;
    renderList();
  }

  async function loadVolumeDatalists(row) {
    const models = asArray(parseJsonSafe(row.models_json, []));
    const folders = Array.from(new Set(models.map(m => mFolder(m))));
    const byCat = new Map();
    for (const folder of folders) {
      const qPath = folder.startsWith('models/') ? folder : `models/${folder}`;
      try {
        const res = await jfetch(`/api/v1/runpod-pod/files?path=${encodeURIComponent(qPath)}&show_all=true`, null, 'GET');
        const entries = asArray(res && res.entries).filter(e => !e.is_dir);
        byCat.set(folder, entries.map(e => {
          const rp = e.rel_path || e.name || '';
          const afterModels = rp.startsWith('models/') ? rp.slice('models/'.length) : rp;
          const sl = afterModels.indexOf('/');
          const relToCat = sl >= 0 ? afterModels.slice(sl + 1) : (e.name || rp);
          return { val: relToCat, label: e.name || relToCat, size: sizeLabelBytes(e.size_bytes) };
        }));
      } catch {
        byCat.set(folder, []);
      }
    }
    if (!ov.isOpen()) return;
    const panel = ov.body.querySelector('[data-wf-models-panel]');
    void panel;
    models.forEach((m, idx) => {
      const folder = mFolder(m);
      const vals = byCat.get(folder) || [];
      const cardRoot = Array.from(ov.body.querySelectorAll('[data-wf-card]')).find(el => el.getAttribute('data-wf-card') === String(row.id));
      const dl = cardRoot ? cardRoot.querySelector(`[data-wf-models-panel] [id="pwf-dl-${CSS.escape(row.id)}-${idx}"]`) : null;
      if (dl) dl.innerHTML = vals.map(v => `<option value="${esc(v.val)}">${esc(v.label)}${v.size ? ' · ' + esc(v.size) : ''}</option>`).join('');
    });
  }

  async function runPreflight(id, schedulePoll = true) {
    clearTimer(id);
    state.preflightBusy.add(id);
    renderList();
    try {
      const out = await jfetch(`/api/v1/pod/workflows/${encodeURIComponent(id)}/preflight`, {}, 'POST');
      state.preflight.set(id, out || { state: 'error', detail: 'Empty preflight response' });
    } catch (e) {
      state.preflight.set(id, { state: 'error', percent: 0, detail: e.message || 'Preflight failed', unresolved_models: [] });
    } finally {
      state.preflightBusy.delete(id);
      renderList();
    }
    const cur = state.preflight.get(id);
    if (schedulePoll && cur && cur.state === 'preparing' && ov.isOpen()) {
      timers.set(id, setTimeout(() => runPreflight(id, true), 2500));
    }
  }

  ov.body.innerHTML = `
    <div class="pc-note" style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-top:0">
      <div>Custom workflow models are studio-wide. Model weights stay on the shared network volume even if you delete a workflow here.</div>
      <button type="button" class="pc-btn sm" data-wf-open-pod>Open Pod Studio (upload weights in Files)…</button>
    </div>
    <div class="pc-muted" data-wf-lib-status>Loading…</div>
    <div data-wf-cards style="margin-top:10px"></div>
  `;

  ov.root.addEventListener('click', async (e) => {
    const t = e.target;
    const topImp = t.closest('[data-wf-import-top]');
    if (topImp) {
      openImportWorkflowModal({
        projectId: opts.projectId,
        openLibraryOnSave: false,
        onSaved: async (row) => {
          await loadList();
          if (typeof opts.onSaved === 'function') { try { await opts.onSaved(row); } catch {} }
        },
      });
      return;
    }
    const openPodBtn = t.closest('[data-wf-open-pod]');
    if (openPodBtn) {
      try {
        const m = await import('./pod_studio.js');
        if (m && m.openPodStudio) m.openPodStudio({ tab: 'files', zIndex: 1220 });
      } catch (err) { toast(err.message || 'Could not open Pod Studio', true); }
      return;
    }

    const copyBtn = t.closest('[data-wf-copy]');
    if (copyBtn) {
      const id = copyBtn.getAttribute('data-wf-copy');
      if (await copyTextValue(`podwf_${id}`)) toast('Model ID copied');
      else toast('Copy failed — select the model id manually', true);
      return;
    }
    const tmBtn = t.closest('[data-wf-toggle-models]');
    if (tmBtn) {
      const id = tmBtn.getAttribute('data-wf-toggle-models');
      if (state.openModels.has(id)) state.openModels.delete(id);
      else {
        state.openModels.add(id);
        const row = state.rows.find(r => r.id === id);
        if (row) loadVolumeDatalists(row);
      }
      renderList();
      return;
    }
    const teBtn = t.closest('[data-wf-toggle-edit]');
    if (teBtn) {
      const id = teBtn.getAttribute('data-wf-toggle-edit');
      if (state.openEdit.has(id)) state.openEdit.delete(id); else state.openEdit.add(id);
      renderList();
      return;
    }
    const pfBtn = t.closest('[data-wf-preflight]');
    if (pfBtn) {
      runPreflight(pfBtn.getAttribute('data-wf-preflight'));
      return;
    }
    const delBtn = t.closest('[data-wf-del]');
    if (delBtn) {
      const id = delBtn.getAttribute('data-wf-del');
      const row = state.rows.find(r => r.id === id);
      const ok = await confirmOverlay({
        title: 'Delete custom workflow?',
        html: `<div>Delete <b>${esc(row ? row.name : id)}</b> from Workflow Library and remove <code>podwf_${esc(id)}</code> from model dropdowns?</div><div class="pc-note" style="margin-bottom:0"><b>Model weight files stay on the shared network volume</b> and are not deleted. Any nodes already placed on canvases using this model will no longer have a matching catalog entry.</div>`,
        okText: 'Delete workflow',
        danger: true,
        zIndex: 1210,
      });
      if (!ok) return;
      clearTimer(id);
      try {
        await jfetch(`/api/v1/pod/workflows/${encodeURIComponent(id)}`, null, 'DELETE');
        state.rows = state.rows.filter(r => r.id !== id);
        state.preflight.delete(id);
        renderList();
        await refreshModels();
        if (typeof opts.onSaved === 'function') { try { await opts.onSaved(null); } catch {} }
        toast('Workflow deleted — model weights kept on volume');
      } catch (err) { toast(err.message || 'Delete failed', true, 5000); }
      return;
    }

    const cardEl = t.closest('[data-wf-card]');
    if (!cardEl) return;
    const id = cardEl.getAttribute('data-wf-card');
    const row = state.rows.find(r => r.id === id);
    if (!row) return;

    const saveEdit = t.closest('[data-wf-save-edit]');
    if (saveEdit) {
      const nameInp = cardEl.querySelector('[data-wf-name-inp]');
      const extraInp = cardEl.querySelector('[data-wf-extra-inp]');
      const name = nameInp ? nameInp.value.trim() : '';
      if (!name) { toast('Workflow name cannot be empty', true); return; }
      const extraRaw = extraInp ? extraInp.value.trim() : '[]';
      const parsedExtra = parseJsonSafe(extraRaw, null);
      if (!Array.isArray(parsedExtra)) { toast('Extra parameters must be a valid JSON array', true); return; }
      saveEdit.disabled = true;
      try {
        const updated = await jfetch(`/api/v1/pod/workflows/${encodeURIComponent(id)}`, {
          name,
          extra_params_json: JSON.stringify(parsedExtra),
        }, 'PATCH');
        replaceRow(updated);
        await refreshModels();
        if (typeof opts.onSaved === 'function') { try { await opts.onSaved(updated); } catch {} }
        toast('Workflow details saved');
      } catch (err) {
        saveEdit.disabled = false;
        toast(err.message || 'Save failed', true, 5000);
      }
      return;
    }

    const clearAlias = t.closest('[data-wf-clear-alias]');
    if (clearAlias) {
      const models = asArray(parseJsonSafe(row.models_json, []));
      const m = models[Number(clearAlias.getAttribute('data-wf-clear-alias'))];
      if (!m) return;
      const aliases = Object.assign({}, parseJsonSafe(row.filename_aliases_json, {}) || {});
      delete aliases[mEntryName(m)];
      try {
        const updated = await jfetch(`/api/v1/pod/workflows/${encodeURIComponent(id)}`, { filename_aliases_json: JSON.stringify(aliases) }, 'PATCH');
        replaceRow(updated);
        await refreshModels();
        toast('Alias cleared');
      } catch (err) { toast(err.message || 'Could not clear alias', true, 5000); }
      return;
    }

    const aliasSave = t.closest('[data-wf-alias-save]');
    if (aliasSave) {
      const itemEl = aliasSave.closest('.pwf-model-item');
      const models = asArray(parseJsonSafe(row.models_json, []));
      const m = models[Number(aliasSave.getAttribute('data-wf-alias-save'))];
      const inp = itemEl && itemEl.querySelector('[data-alias-inp]');
      const target = inp ? inp.value.trim() : '';
      const mn = m ? mEntryName(m) : '';
      if (!mn) { toast('Missing model filename on workflow entry', true); return; }
      if (!target || target.includes('..') || target.startsWith('/')) {
        toast('Alias target must be a safe loader filename/path without ".." and not starting with "/"', true, 5000);
        return;
      }
      aliasSave.disabled = true;
      try {
        const updated = await jfetch(`/api/v1/pod/workflows/${encodeURIComponent(id)}/resolve-model`, {
          filename: mn, mode: 'alias', target, url: '', folder: '', sha256: '', size: 0,
        }, 'POST');
        replaceRow(updated);
        if (state.openModels.has(id)) loadVolumeDatalists(updated);
        await refreshModels();
        if (typeof opts.onSaved === 'function') { try { await opts.onSaved(updated); } catch {} }
        toast('Alias saved');
      } catch (err) {
        aliasSave.disabled = false;
        toast(err.message || 'Alias failed', true, 5000);
      }
      return;
    }

    const urlSave = t.closest('[data-wf-url-save]');
    if (urlSave) {
      const itemEl = urlSave.closest('.pwf-model-item');
      const models = asArray(parseJsonSafe(row.models_json, []));
      const m = models[Number(urlSave.getAttribute('data-wf-url-save'))];
      const mn = m ? mEntryName(m) : '';
      const url = (itemEl.querySelector('[data-url-inp]')?.value || '').trim();
      const folder = (itemEl.querySelector('[data-folder-inp]')?.value || mFolder(m)).trim();
      const sha256 = (itemEl.querySelector('[data-sha-inp]')?.value || '').trim();
      if (!mn || mn.includes('/') || mn.includes('\\')) {
        toast(`URL download needs a bare filename (no subfolders). Alias a file for loader path "${mn}" instead.`, true, 6000);
        return;
      }
      if (!(url.startsWith('https://') || url.startsWith('http://127.0.0.1') || url.startsWith('http://localhost'))) {
        toast('Model URL must use https:// (http://127.0.0.1 or localhost for local tests)', true, 5000);
        return;
      }
      if (sha256 && !/^[0-9a-fA-F]{64}$/.test(sha256)) {
        toast('SHA-256 must be exactly 64 hex characters (or blank)', true, 4500);
        return;
      }
      urlSave.disabled = true;
      try {
        const updated = await jfetch(`/api/v1/pod/workflows/${encodeURIComponent(id)}/resolve-model`, {
          filename: mn, mode: 'url', target: '', url, folder, sha256, size: Number(m && m.size) || 0,
        }, 'POST');
        replaceRow(updated);
        await refreshModels();
        if (typeof opts.onSaved === 'function') { try { await opts.onSaved(updated); } catch {} }
        toast('Download URL saved — weight downloads once to volume');
      } catch (err) {
        urlSave.disabled = false;
        toast(err.message || 'Save URL failed', true, 5000);
      }
    }
  });

  ov.root.addEventListener('change', async (e) => {
    const t = e.target;
    const enChk = t.closest && t.closest('[data-wf-enabled]');
    if (enChk) {
      const id = enChk.getAttribute('data-wf-enabled');
      const checked = !!enChk.checked;
      try {
        const updated = await jfetch(`/api/v1/pod/workflows/${encodeURIComponent(id)}`, { enabled: checked }, 'PATCH');
        const row = state.rows.find(r => r.id === id);
        if (row && updated) Object.assign(row, updated); else if (row) row.enabled = checked ? 1 : 0;
        await refreshModels();
        if (typeof opts.onSaved === 'function') { try { await opts.onSaved(updated); } catch {} }
        toast(checked ? 'Workflow enabled — added to model dropdowns' : 'Workflow disabled — hidden from model dropdowns');
      } catch (err) {
        enChk.checked = !checked;
        toast(err.message || 'Could not update enabled state', true, 5000);
      }
      return;
    }
    const capSel = t.closest && t.closest('[data-wf-cap-sel]');
    if (capSel) {
      const id = capSel.getAttribute('data-wf-cap-sel');
      const prev = (state.rows.find(r => r.id === id) || {}).capability || 'general';
      try {
        const updated = await jfetch(`/api/v1/pod/workflows/${encodeURIComponent(id)}`, { capability: capSel.value }, 'PATCH');
        const row = state.rows.find(r => r.id === id);
        if (row) Object.assign(row, updated || { capability: capSel.value });
        await refreshModels();
        if (typeof opts.onSaved === 'function') { try { await opts.onSaved(updated); } catch {} }
        toast('Capability tag updated');
      } catch (err) {
        capSel.value = prev;
        toast(err.message || 'Could not update capability', true, 5000);
      }
    }
  });

  loadList();
  return { root: ov.root, body: ov.body, close: ov.close, refresh: loadList };
}

// ────────────────────────────────────────────────────────────────────────────
// Import Wizard — 3 steps inside one stack-safe light overlay
// ────────────────────────────────────────────────────────────────────────────

function nodeSortKey(a, b) {
  const na = Number(a), nb = Number(b);
  if (Number.isFinite(na) && Number.isFinite(nb) && String(na) === String(a) && String(nb) === String(b)) return na - nb;
  return String(a).localeCompare(String(b));
}

function slotArrayKeys() {
  return [
    ['image_slots', 'Image slots (LoadImage)', 'img_'],
    ['video_slots', 'Video slots (LoadVideo / VHS_LoadVideo)', 'vid_'],
    ['audio_slots', 'Audio slots (LoadAudio)', 'aud_'],
  ];
}

export function openImportWorkflowModal(opts = {}) {
  const preGraph = typeof opts.prefillGraphJson === 'string' ? opts.prefillGraphJson : (typeof opts.graphJson === 'string' ? opts.graphJson : '');
  const W = {
    step: 1,
    graphJsonText: preGraph,
    graphParsed: null,
    fileName: opts.prefillName || '',
    name: opts.name || opts.prefillName || '',
    _nameAuto: !(opts.name || opts.prefillName),
    kind: 'video',
    capability: opts.capability || 'general',
    capabilityTouched: false,
    capabilityFromOpts: !!opts.capability,
    analysis: null,
    bindings: null,
    extraParams: [],
    refTokenStyle: 'at_typed',
    frameMode: 'literal',
    outputIds: [],
    modelsList: [],
    aliases: {},
    customPacks: [],
    ackUnknown: false,
    candidateQuery: '',
    analyzing: false,
    saving: false,
    errorInfo: null,
    saveError: '',
    projectId: opts.projectId || '',
  };

  const ov = openOverlay({
    title: 'Import ComfyUI Workflow',
    subtitle: 'Export API-format JSON from ComfyUI (Dev mode → Workflow → Export (API)), bind inputs, resolve weights and save to model dropdowns',
    zIndex: opts.zIndex || 1180,
    width: 'min(1180px, 96vw)',
    maxWidth: '1180px',
    closeOnBackdrop: false,
    onClose: () => { if (typeof opts.onClose === 'function') opts.onClose(); },
  });

  function errorCardHtml() {
    if (!W.errorInfo) return '';
    const code = W.errorInfo.code || '';
    const detail = W.errorInfo.detail || '';
    if (code === 'workflow_ui_format') {
      return `<div class="pwf-err-card" data-pwf-err="workflow_ui_format" role="alert">
        <h4>This file is in ComfyUI UI format — API format is required</h4>
        <div>${esc(detail || 'ComfyUI UI workflow format is not supported. Enable Dev mode in ComfyUI and export API format.')}</div>
        <ol>
          <li>Open your workflow in <b>ComfyUI</b>.</li>
          <li>Open ComfyUI <b>Settings</b> (gear icon) → <b>Dev mode Options</b> → enable <b>Enable Dev mode</b>.</li>
          <li>Open the top <b>Workflow</b> menu (or right-click canvas menu, depending on ComfyUI version).</li>
          <li>Choose <b>Export (API)</b> — <i>not</i> plain <code>Export</code> — to save the API-format JSON.</li>
          <li>Drop or paste that exported API JSON here. You can also use the Load button after pasting.</li>
        </ol>
      </div>`;
    }
    return `<div class="pc-note err" data-pwf-err="${esc(code || 'error')}" role="alert" style="margin:10px 0;font-size:12.5px">
      <b>${esc(code ? code + ': ' : '')}Workflow could not be analyzed.</b> ${esc(detail)}
      <div style="margin-top:4px;font-size:11.5px">Fix the graph in ComfyUI or edit the JSON below, then click Analyze &amp; continue.</div>
    </div>`;
  }

  function step1Html() {
    return `
      <div class="pc-card">
        <div class="pc-card-title"><span>1 · ComfyUI API graph JSON</span><span class="pc-pill info">8 MB max · API format</span></div>
        <div class="pwf-drop" id="pwf-drop">
          <div style="font-weight:650;font-size:13px">Drop ComfyUI <b>API</b> workflow JSON here, or click to choose a <code>.json</code> file</div>
          <div class="pc-muted" style="margin-top:4px">Choose the file exported via <b>Workflow → Export (API)</b> (requires ComfyUI Dev mode)</div>
        </div>
        <input type="file" id="pwf-file" accept=".json,application/json" style="display:none" />
        <label class="pc-lbl">Or paste API JSON directly</label>
        <textarea class="pc-inp pwf-ta-code" id="pwf-graph-json" rows="9" placeholder='{"1":{"class_type":"UNETLoader","inputs":{...}}, ...}'>${esc(W.graphJsonText)}</textarea>
        <div class="pc-row" style="margin-top:8px">
          <button type="button" class="pc-btn sm" id="pwf-load-json" ${W.analyzing ? 'disabled' : ''}>Load pasted JSON</button>
          <span class="pc-muted">${W.analyzing ? 'Analyzing workflow with pod_graph_tool.py…' : ''}</span>
        </div>
        ${errorCardHtml()}
      </div>

      <div class="pc-card">
        <div class="pc-card-title"><span>Name, type &amp; where it appears</span></div>
        <label class="pc-lbl">Workflow name (shown in model dropdowns)</label>
        <input class="pc-inp" id="pwf-name" style="width:100%" maxlength="120" value="${esc(W.name)}" placeholder="e.g. LTX Custom Fast I2V / Wan Motion Transfer" />

        <label class="pc-lbl" style="margin-top:12px">Type</label>
        <div class="pc-row" style="gap:16px">
          <label class="pc-row" style="gap:6px;font-size:12.5px;color:#1f2937;cursor:pointer"><input type="radio" name="pwf-kind" value="frame" ${W.kind === 'frame' ? 'checked' : ''} /> Image</label>
          <label class="pc-row" style="gap:6px;font-size:12.5px;color:#1f2937;cursor:pointer"><input type="radio" name="pwf-kind" value="video" ${W.kind !== 'frame' ? 'checked' : ''} /> Video</label>
          <span class="pc-muted">Auto-selected from output node class after analysis; override here if needed.</span>
        </div>

        <label class="pc-lbl" style="margin-top:12px">Capability tag</label>
        <select class="pc-sel" id="pwf-cap" style="width:100%">${capOptionsHtml(W.capability)}</select>
        <div class="pc-hint">Tags control where menu entries find this workflow: <code>motion_ref</code> → Motion Reference, <code>edit_video</code> → Edit Video, <code>extend</code> → Extend Video, <code>sfx</code> → Sound Effects, <code>omni</code> / <code>frame_to_video</code> / <code>general</code> → general model lists.</div>
        <div class="pc-note" style="margin-bottom:0">Scope: <b>Saved studio-wide (works across all films)</b>.</div>
      </div>

      <div class="pc-note">${esc('You are responsible for model & LoRA licences of custom workflows. Gated Hugging Face models require your own HF token and accepting each model\'s licence on Hugging Face.')}</div>
      <div class="pwf-wizard-foot">
        <button type="button" class="pc-btn primary" id="pwf-continue" ${W.analyzing ? 'disabled' : ''}>${W.analyzing ? 'Analyzing…' : 'Analyze & continue →'}</button>
      </div>
    `;
  }

  function boundCheckboxList(kindAttr, list, labelFn, defaultValKey) {
    if (!list.length) return `<div class="pc-muted">None detected in graph.</div>`;
    return `<div class="pwf-row-list">${list.map((s, i) => `
      <div class="pwf-bind-row">
        <label><input type="checkbox" ${kindAttr}="${i}" ${s.bound !== false ? 'checked' : ''} /> Bound</label>
        <span>${esc(labelFn(s))}</span>
        ${defaultValKey ? `<span class="pc-muted" style="margin-left:auto">default: <code>${esc(String(s[defaultValKey] ?? ''))}</code></span>` : ''}
      </div>`).join('')}</div>`;
  }

  function candidates() {
    const g = W.graphParsed || {};
    const b = W.bindings || {};
    const boundByNode = new Map();
    const mark = (nid, key) => {
      if (!nid || !key) return;
      if (!boundByNode.has(nid)) boundByNode.set(nid, new Set());
      boundByNode.get(nid).add(key);
    };
    asArray(b.prompt_nodes).forEach(p => mark(p.node_id, p.input_key || 'text'));
    asArray(b.negative_nodes).forEach(p => mark(p.node_id, p.input_key || 'text'));
    asArray(b.seed_nodes).forEach(p => mark(p.node_id, p.input_key || 'seed'));
    asArray(b.length_nodes).forEach(p => mark(p.node_id, p.input_key || 'length'));
    asArray(b.size_nodes).forEach(s => { mark(s.node_id, s.width_key || 'width'); mark(s.node_id, s.height_key || 'height'); });
    slotArrayKeys().forEach(([arr]) => asArray(b[arr]).forEach(s => mark(s.node_id, s.input_key)));
    const expSet = new Set(W.extraParams.map(ep => `${ep.node_id}::${ep.input_key}`));

    const out = [];
    Object.keys(g).sort(nodeSortKey).forEach(nid => {
      const node = g[nid];
      if (!node || typeof node !== 'object') return;
      const ins = node.inputs || {};
      const ct = String(node.class_type || '');
      const skipKeys = boundByNode.get(nid) || new Set();
      Object.keys(ins).forEach(k => {
        const v = ins[k];
        if (skipKeys.has(k) || expSet.has(`${nid}::${k}`)) return;
        if (Array.isArray(v)) return;
        if (typeof v !== 'number' && typeof v !== 'string') return;
        if (typeof v === 'number' && !Number.isFinite(v)) return;
        if (['image', 'file', 'video', 'audio'].includes(k.toLowerCase())) return;
        const s = String(v);
        if (/\.(safetensors|ckpt|pt|pth|gguf|bin|sft)(\?|$)/i.test(s)) return;
        out.push({
          key: `${nid}::${k}`,
          node_id: String(nid),
          input_key: k,
          class_type: ct,
          kind: typeof v === 'number' ? 'num' : 'str',
          val: v,
          label: `node ${nid} (${ct}) — ${k}`,
        });
      });
    });
    return out;
  }

  function candidateOptionsHtml(cands, keepKey) {
    const q = W.candidateQuery.trim().toLowerCase();
    const filtered = cands.filter(c => !q || c.label.toLowerCase().includes(q) || String(c.val).toLowerCase().includes(q)).slice(0, 300);
    if (!filtered.length) return `<option value="">No matching scalar inputs</option>`;
    const targetKey = keepKey && filtered.some(c => c.key === keepKey) ? keepKey : filtered[0].key;
    return filtered.map(c => `<option value="${esc(c.key)}" ${c.key === targetKey ? 'selected' : ''}>${esc(c.label)} = ${esc(typeof c.val === 'string' ? (c.val.slice(0, 40) || '""') : String(c.val))}</option>`).join('');
  }

  function slotGroupHtml(arrKey, title, prefix) {
    const list = asArray(W.bindings[arrKey]);
    return `<div style="margin-top:10px">
      <div class="pc-lbl" style="margin-top:0">${esc(title)} <span class="pc-muted">(${list.length} · tokens ${esc(prefix)}0…)</span></div>
      ${list.length ? `<div class="pwf-row-list">${list.map((s, i) => `
        <div class="pwf-bind-row" data-slot-kind="${arrKey}" data-slot-idx="${i}">
          <label title="When bound, this slot accepts attached reference media; when unbound it keeps the default value"><input type="checkbox" data-pwf-slot-b="${arrKey}:${i}" ${s.bound !== false ? 'checked' : ''} /> Bound</label>
          <span class="pwf-tok" title="Fixed template token — preserved even if other slots are unchecked">${esc(s.token || `${prefix}${i}`)}</span>
          <span>node <b>${esc(String(s.node_id))}</b> · <code>${esc(s.input_key || '')}</code>${s.label && s.label !== s.input_key ? ` · ${esc(s.label)}` : ''}</span>
          <label style="margin-left:auto" title="Require caller to supply a reference for this slot (blocks Run with needs_image/needs_video/needs_audio before GPU render)">
            <input type="checkbox" data-pwf-slot-r="${arrKey}:${i}" ${s.required ? 'checked' : ''} /> Required input
          </label>
          <div style="flex:1 1 100%;font-size:11px;color:#6b7280">Default value when unbound/omitted: <code>${esc(String(s.default_value ?? '') || '—')}</code></div>
        </div>`).join('')}</div>` : `<div class="pc-muted">None detected.</div>`}
    </div>`;
  }

  function step2Html() {
    const b = W.bindings || {};
    const pList = asArray(b.prompt_nodes);
    const prim = pList.find(p => p.is_primary) || pList[0] || null;
    const allPromptsBound = pList.length > 0 && pList.every(p => p.bound !== false);
    const nList = asArray(b.negative_nodes);
    const sList = asArray(b.seed_nodes);
    const szList = asArray(b.size_nodes);
    const lList = asArray(b.length_nodes);
    const outIds = W.outputIds || [];
    const cands = candidates();
    const extraList = W.extraParams;

    return `
      <div class="pc-card">
        <div class="pc-card-title"><span>Positive &amp; negative prompt slots</span><span class="pc-pill">${pList.length} positive box${pList.length === 1 ? '' : 'es'}</span></div>
        ${prim ? `<div style="font-size:12.5px;margin-bottom:8px">Primary prompt box: <b>node ${esc(String(prim.node_id))} · <code>${esc(prim.input_key)}</code></b> (receives the generation prompt)</div>` : `<div class="pc-note warn">No positive prompt text box auto-detected — bind a prompt input below or add one in ComfyUI.</div>`}
        ${pList.length ? `<label class="pc-row" style="font-size:12.5px;color:#1f2937;cursor:pointer;margin-bottom:8px" title="Checked: prompt text updates every checked positive prompt box together. Unchecked: only the primary prompt box is updated.">
          <input type="checkbox" id="pwf-all-prompts" ${allPromptsBound ? 'checked' : ''} /> Update all positive prompt boxes together
        </label>
        <div class="pwf-row-list">${pList.map((p, i) => `<div class="pwf-bind-row"><label><input type="checkbox" data-pwf-pb="${i}" ${p.bound !== false ? 'checked' : ''} /> Bound</label><span>node <b>${esc(String(p.node_id))}</b> · <code>${esc(p.input_key)}</code></span>${p.is_primary ? '<span class="pc-pill info">primary</span>' : ''}</div>`).join('')}</div>` : ''}
        <div style="margin-top:10px;border-top:1px solid #edf0f4;padding-top:9px">
          ${nList.length ? `<div class="pc-lbl" style="margin-top:0">Detected negative prompt slot (${nList.length})</div>${boundCheckboxList('data-pwf-nb', nList, s => `node ${s.node_id} · ${s.input_key}`)}` : `<div class="pc-muted">Negative prompt: <b>None</b> — model has no negative input (e.g. H3) or no negative link found on sampler.</div>`}
        </div>
      </div>

      <div class="pc-card">
        <div class="pc-card-title"><span>Seed, size &amp; frame length</span></div>
        <div class="pc-grid2">
          <div>
            <label class="pc-lbl" style="margin-top:0">Seed slots (${sList.length})</label>
            ${boundCheckboxList('data-pwf-seed-b', sList, s => `node ${s.node_id} · ${s.input_key}`)}
            <div class="pc-hint">Bound seeds shift together on retry/new-seed runs.</div>
          </div>
          <div>
            <label class="pc-lbl" style="margin-top:0">Size slots — width &amp; height (${szList.length})</label>
            ${boundCheckboxList('data-pwf-size-b', szList, s => `node ${s.node_id} · ${s.width_key || 'width'} / ${s.height_key || 'height'}`)}
          </div>
        </div>
        <div style="margin-top:10px">
          <label class="pc-lbl">Length slots (${lList.length})</label>
          ${boundCheckboxList('data-pwf-len-b', lList, s => `node ${s.node_id} · ${s.input_key}`, 'default_value')}
          <div class="pc-row" style="margin-top:8px;gap:8px;align-items:center">
            <label class="pc-lbl" style="margin:0" for="pwf-frame-mode">Length semantics</label>
            <select class="pc-sel" id="pwf-frame-mode">
              <option value="fps_grid" ${W.frameMode === 'fps_grid' ? 'selected' : ''}>Frames per duration (frame grid — length follows requested duration)</option>
              <option value="literal" ${W.frameMode === 'literal' ? 'selected' : ''}>Literal frame count (fixed frame count per duration)</option>
            </select>
          </div>
        </div>
      </div>

      <div class="pc-card">
        <div class="pc-card-title"><span>Reference media slots</span><span class="pc-muted" style="font-size:11px">Tokens never renumber on uncheck</span></div>
        ${slotArrayKeys().map(([k, title, prefix]) => slotGroupHtml(k, title, prefix)).join('')}
        <div class="pc-hint">Bound slots receive attached references in slot order (sorted by node id); their fixed <code>token</code> (<code>img_0</code>, <code>vid_0</code>, <code>aud_0</code>…) matches both the Python template placeholders and the Blood runtime. Unbound slots keep their default filename.</div>
      </div>

      <div class="pc-card">
        <div class="pc-card-title"><span>Output nodes &amp; reference tag style</span></div>
        ${outIds.length ? `<div class="pwf-scroll-box">${Object.keys(W.graphParsed || {}).sort(nodeSortKey).map(nid => ({ nid, ct: (W.graphParsed[nid] || {}).class_type || '' })).filter(x => outIds.includes(String(x.nid)) || outIds.includes(x.nid)).map(x => `
          <label class="pwf-bind-row" style="border:0;background:transparent;padding:5px 4px"><input type="checkbox" data-pwf-out-id="${esc(String(x.nid))}" ${outIds.includes(String(x.nid)) ? 'checked' : ''} /> <span>node <b>${esc(String(x.nid))}</b> · <code>${esc(String(x.ct))}</code></span></label>`).join('') || outIds.map(oid => `<div class="pwf-bind-row"><span>node <b>${esc(String(oid))}</b></span></div>`).join('')}</div>
          <div class="pc-hint">Only final output nodes become takes (<code>SaveImage</code> / <code>VHS_VideoCombine</code> / <code>SaveVideo</code>).</div>` : `<div class="pc-note warn" style="margin:6px 0">No SaveImage/VHS_VideoCombine/SaveVideo output node found in graph — add an output node before running.</div>`}
        <div class="pc-grid2" style="margin-top:10px">
          <div>
            <label class="pc-lbl" style="margin-top:0" for="pwf-ref-style">Reference tag style in prompt</label>
            <select class="pc-sel" id="pwf-ref-style" style="width:100%">
              <option value="at_typed" ${W.refTokenStyle === 'at_typed' ? 'selected' : ''}>@Image1 / @Video1 / @Audio1 (default)</option>
              <option value="picture_n" ${W.refTokenStyle === 'picture_n' ? 'selected' : ''}>H3 &lt;Picture N&gt; — for MiniMax H3 custom graphs</option>
            </select>
          </div>
          <div>
            <label class="pc-lbl" style="margin-top:0">Audio mux in graph</label>
            <div style="font-size:12px;padding-top:8px">${b.audio_mux ? '<span class="pc-pill ok">Audio track muxed into video</span>' : '<span class="pc-pill">No audio mux (silent output)</span>'}</div>
          </div>
        </div>
      </div>

      <div class="pc-card">
        <div class="pc-card-title"><span>Extra exposed parameters (${extraList.length})</span><span class="pc-muted" style="font-size:11px">Rendered as controls in the generation panel sliders popover</span></div>
        <div class="pc-muted" style="font-size:11.5px">Expose scalar node inputs (steps, cfg, denoise, shift, guidance, fps…) that aren't already bound above. Model weight filenames and media filenames are excluded here.</div>
        <div style="margin-top:8px">
          <input class="pc-inp" id="pwf-cand-q" style="width:100%" placeholder="Search node inputs (e.g. steps, cfg, denoise)…" value="${esc(W.candidateQuery)}" />
          <div class="pc-row" style="margin-top:6px;flex-wrap:nowrap;align-items:flex-start">
            <select class="pc-sel" id="pwf-cand-sel" size="4" style="flex:1;min-width:0">${candidateOptionsHtml(cands)}</select>
            <button type="button" class="pc-btn primary sm" id="pwf-add-extra" style="height:32px">+ Expose</button>
          </div>
        </div>
        ${extraList.length ? `<div class="pwf-table-wrap" style="margin-top:10px"><table class="pc-table">
          <thead><tr><th>Token</th><th>Label</th><th>Node input</th><th>Type</th><th>Min</th><th>Max</th><th>Default</th><th></th></tr></thead>
          <tbody>${extraList.map((ep, i) => {
            const badTok = !isValidExtraToken(ep.token) || !isTokenUniqueOk(ep.token, i);
            return `<tr data-ep-row="${i}">
              <td><input class="pc-inp ${badTok ? 'pwf-input-err' : ''}" style="width:110px" data-ep-field="token" data-ep-i="${i}" value="${esc(ep.token)}" /></td>
              <td><input class="pc-inp" style="width:150px" data-ep-field="label" data-ep-i="${i}" value="${esc(ep.label || '')}" /></td>
              <td class="pc-muted" style="font-size:11px">${esc(ep.node_id)} · ${esc(ep.input_key)}</td>
              <td><span class="pc-pill">${esc(ep.kind)}</span></td>
              <td><input class="pc-inp" type="number" step="any" style="width:68px" data-ep-field="min" data-ep-i="${i}" value="${ep.min === null || ep.min === undefined ? '' : esc(ep.min)}" /></td>
              <td><input class="pc-inp" type="number" step="any" style="width:68px" data-ep-field="max" data-ep-i="${i}" value="${ep.max === null || ep.max === undefined ? '' : esc(ep.max)}" /></td>
              <td class="pc-muted" style="font-size:11px;max-width:140px;overflow:hidden;text-overflow:ellipsis" title="${esc(ep.default_raw_json)}">${esc(ep.default_raw_json)}</td>
              <td><button type="button" class="pc-btn sm" data-ep-del="${i}">Remove</button></td>
            </tr>`;
          }).join('')}</tbody>
        </table></div>` : `<div class="pc-muted" style="margin-top:8px">No extra parameters exposed yet — optional.</div>`}
        <div class="pc-hint">Token rules: letters, digits and underscore only (<code>[a-zA-Z0-9_]+</code>), unique, and not reserved (<code>prompt</code>, <code>negative</code>, <code>seed</code>, <code>width</code>, <code>height</code>, <code>length</code>) or an existing slot token.</div>
      </div>
      <div class="pwf-wizard-foot">
        <button type="button" class="pc-btn" id="pwf-back1">← Back to graph</button>
        <button type="button" class="pc-btn primary" id="pwf-to3">Continue to models &amp; packs →</button>
      </div>
    `;
  }

  function allUsedTokens(excludeExtraIdx = -1) {
    const set = new Set(RESERVED_TOKENS);
    slotArrayKeys().forEach(([arr]) => asArray(W.bindings && W.bindings[arr]).forEach(s => { if (s.token) set.add(s.token); }));
    W.extraParams.forEach((ep, idx) => { if (idx !== excludeExtraIdx && ep.token) set.add(ep.token); });
    return set;
  }
  function isValidExtraToken(tok) { return /^[a-zA-Z0-9_]+$/.test(String(tok || '')); }
  function isTokenUniqueOk(tok, idx) { return !allUsedTokens(idx).has(tok); }

  function uniqueToken(base, nodeId) {
    let slug = String(base || 'param').replace(/[^a-zA-Z0-9_]/g, '_').replace(/_+/g, '_').replace(/^_+|_+$/g, '');
    if (!slug || /^\d/.test(slug)) slug = 'p_' + slug;
    const used = allUsedTokens(-1);
    if (!used.has(slug)) return slug;
    const withNode = `${slug}_${String(nodeId).replace(/[^a-zA-Z0-9_]/g, '')}`;
    if (!used.has(withNode)) return withNode;
    let n = 2;
    while (used.has(`${slug}_${n}`)) n++;
    return `${slug}_${n}`;
  }

  function validateExtras() {
    const seen = new Set();
    for (const ep of W.extraParams) {
      if (!isValidExtraToken(ep.token)) return `Invalid token "${ep.token}" — use letters, digits and underscores only.`;
      if (RESERVED_TOKENS.has(ep.token)) return `Token "${ep.token}" is reserved (use a different name).`;
      if (seen.has(ep.token) || allSlotTokens().has(ep.token)) return `Token "${ep.token}" duplicates a slot or another parameter token.`;
      seen.add(ep.token);
      if (!ep.node_id || !ep.input_key) return `Extra parameter "${ep.token}" is missing node_id/input_key.`;
    }
    return '';
  }

  function allSlotTokens() {
    const s = new Set();
    slotArrayKeys().forEach(([arr]) => asArray(W.bindings && W.bindings[arr]).forEach(sl => { if (sl.token) s.add(sl.token); }));
    return s;
  }

  function mergedPacks() {
    const out = [];
    const seen = new Set();
    for (const p of [...asArray(W.analysis && W.analysis.missing_packs), ...W.customPacks]) {
      if (!p) continue;
      const key = String(p.dir || p.id || p.git || '');
      if (!key || seen.has(key)) continue;
      seen.add(key);
      out.push({ id: String(p.id || p.dir || key), dir: String(p.dir || p.id || key), git: String(p.git || ''), commit: String(p.commit || '') });
    }
    return out;
  }

  function modelUnresolvedList() {
    const aliases = W.aliases || {};
    return W.modelsList.filter(m => {
      const mn = mEntryName(m);
      if (mn && aliases[mn]) return false;
      return !(m.auto_download && m.url);
    });
  }

  function step3Html() {
    const a = W.analysis || {};
    const mp = asArray(a.missing_packs);
    const uc = asArray(a.unknown_classes);
    const packs = mergedPacks();
    const unres = modelUnresolvedList();
    const autoModels = W.modelsList.filter(m => {
      const mn = mEntryName(m);
      return !W.aliases[mn] && m.auto_download && m.url;
    });
    const autoBytes = autoModels.reduce((acc, m) => acc + (Number(m.size) || 0), 0);
    const autoGb = (autoBytes / 1073741824).toFixed(2);
    const missingGitPacks = mp.filter(p => !p.git);
    const needAck = uc.length > 0 || missingGitPacks.length > 0;

    return `
      <div class="pc-card">
        <div class="pc-card-title"><span>Model weights &amp; first-run downloads</span><span class="pc-pill info">Auto-download once to volume: ${esc(autoGb)} GB${autoBytes === 0 && autoModels.length ? ' (sizes reported by server)' : ''}</span></div>
        <div class="pc-muted">${autoModels.length} weight file(s) auto-download once to the network volume, ${W.modelsList.length - autoModels.length - unres.length} aliased to existing volume files, and ${unres.length} need alias or URL resolution. You can also finish resolving after Save in <b>Workflow Library → Resolve models</b>.</div>
        ${unres.length ? `<div class="pc-note warn" style="margin-bottom:8px">Unresolved weight files (${esc(unres.map(mEntryName).join(', '))}) will stop the job before GPU render until resolved in Workflow Library (never burns GPU on missing files). Saving is still allowed.</div>` : `<div class="pc-note ok" style="margin-bottom:8px">All ${W.modelsList.length} weight entries are either auto-downloadable or aliased — preflight checks actual volume presence before Run.</div>`}

        ${W.modelsList.length ? `<div style="display:flex;flex-direction:column;gap:10px;margin-top:10px">${W.modelsList.map((m, idx) => {
          const mn = mEntryName(m);
          const folder = mFolder(m);
          const alias = W.aliases[mn] || '';
          const auto = !alias && m.auto_download && m.url;
          return `<div class="pwf-model-item" data-m3-idx="${idx}">
            <div class="pc-between">
              <div class="pc-row" style="gap:6px"><code style="font-size:12px">${esc(mn)}</code><span class="pc-pill">models/${esc(folder)}</span>${m.size ? `<span class="pc-muted">${esc(sizeLabelBytes(m.size))}</span>` : ''}</div>
              ${alias ? `<span class="pc-pill ok">Alias → ${esc(alias)}</span>` : (auto ? `<span class="pc-pill info">Auto-downloads once to volume</span>` : `<span class="pc-pill warn">Needs resolution</span>`)}
            </div>
            <div class="pwf-model-grid">
              <div>
                <div class="pwf-mini-label">Alias existing volume file ${alias ? `<button type="button" class="pc-btn sm" data-m3-clearalias="${idx}" style="margin-left:4px;padding:0 6px">Clear</button>` : ''}</div>
                <div class="pc-row" style="flex-wrap:nowrap">
                  <input class="pc-inp" style="flex:1;min-width:0" data-m3-alias value="${esc(alias)}" placeholder="Loader filename on volume (no ..)" />
                  <button type="button" class="pc-btn sm" data-m3-setalias="${idx}">Set alias</button>
                </div>
              </div>
              <div>
                <div class="pwf-mini-label">Or direct https download URL</div>
                <div class="pc-row" style="flex-wrap:nowrap;margin-bottom:4px">
                  <input class="pc-inp" style="flex:1;min-width:0" data-m3-url value="${esc(m.url || '')}" placeholder="https://huggingface.co/…/model.safetensors" />
                  <button type="button" class="pc-btn primary sm" data-m3-seturl="${idx}">Use URL</button>
                </div>
                <div class="pc-row" style="flex-wrap:nowrap">
                  <input class="pc-inp" style="width:140px" data-m3-folder value="${esc(folder)}" title="models/ category folder scanned by this loader" />
                  <input class="pc-inp" style="flex:1;min-width:0" data-m3-sha value="${esc(m.sha256 || '')}" placeholder="Optional SHA-256" />
                </div>
              </div>
            </div>
          </div>`;
        }).join('')}</div>` : `<div class="pc-muted" style="margin-top:8px">No model weight loaders detected by analyzer.</div>`}
      </div>

      <div class="pc-card">
        <div class="pc-card-title"><span>Custom node packs</span><span class="pc-pill">${mp.length} known custom pack${mp.length === 1 ? '' : 's'} · ${uc.length} unknown class(es)</span></div>
        <div class="pc-muted" style="margin-bottom:8px">Node classes in graph: <b>${(a.node_classes || []).length}</b>. These ComfyUI node packs will be installed automatically on the pod volume at first run via <code>/flk/prepare</code> (and before workflow render).</div>
        ${mp.length ? `<div style="margin-bottom:10px">${mp.map(p => `<div class="pwf-bind-row" style="margin-bottom:4px"><span class="pwf-tok">${esc(p.dir || p.id)}</span><span class="pc-muted" style="font-size:11px">${p.git ? esc(p.git) : 'No auto-git URL known'}</span>${p.commit ? `<span class="pc-muted" style="font-size:11px">@${esc(String(p.commit).slice(0, 10))}</span>` : ''}${p.git ? '<span class="pc-pill ok" style="margin-left:auto">auto-install</span>' : '<span class="pc-pill warn" style="margin-left:auto">manual install</span>'}</div>`).join('')}</div>` : `<div class="pc-muted" style="margin-bottom:10px">Only core / built-in ComfyUI classes (or packs already mapped) — nothing extra to install for known packs.</div>`}

        ${uc.length ? `<div class="pc-note warn"><div style="font-weight:650;margin-bottom:4px">Unknown node classes (no pack mapping):</div><div>${uc.map(c => `<span class="pwf-chip">${esc(c)}</span>`).join('')}</div><div style="margin-top:6px">Install their node pack on the pod manually (Pod Studio / <code>custom_nodes</code>) or add its git URL below.</div></div>` : ''}
        ${missingGitPacks.length ? `<div class="pc-note warn">Pack(s) without auto-download git URL: <b>${esc(missingGitPacks.map(p => p.dir || p.id).join(', '))}</b> — install them on the pod manually or supply git URLs below.</div>` : ''}

        <div style="margin-top:10px">
          <label class="pc-lbl" style="margin-top:0">Add custom git node pack (GitHub https URL)</label>
          <div class="pc-row" style="flex-wrap:nowrap">
            <input class="pc-inp" id="pwf-pack-url" style="flex:1;min-width:0" placeholder="https://github.com/author/ComfyUI-Pack" />
            <input class="pc-inp" id="pwf-pack-commit" style="width:170px" placeholder="commit / branch (optional)" />
            <button type="button" class="pc-btn sm" id="pwf-add-pack">+ Add git pack</button>
          </div>
        </div>
        ${W.customPacks.length ? `<div style="margin-top:8px">${W.customPacks.map((p, i) => `<div class="pwf-bind-row" style="margin-bottom:4px"><span class="pwf-tok">${esc(p.dir)}</span><span class="pc-muted" style="font-size:11px">${esc(p.git)}${p.commit ? ' · ' + esc(p.commit) : ''}</span><button type="button" class="pc-btn sm" data-pwf-pack-del="${i}" style="margin-left:auto">Remove</button></div>`).join('')}</div>` : ''}
        ${needAck ? `<label class="pc-row" style="margin-top:10px;font-size:12.5px;color:#7c4a03;background:#fffbeb;border:1px solid #f5dfa4;border-radius:8px;padding:9px 11px;cursor:pointer">
          <input type="checkbox" id="pwf-ack-unknown" ${W.ackUnknown ? 'checked' : ''} /> Save anyway — I will install missing node packs myself
        </label>` : ''}
      </div>

      ${W.saveError ? `<div class="pc-note err" role="alert">${esc(W.saveError)}</div>` : ''}
      <div class="pwf-wizard-foot">
        <span class="pc-muted" style="margin-right:auto;font-size:11.5px">Saves into studio-wide model catalog as <code>podwf_…</code> · enabled immediately</span>
        <button type="button" class="pc-btn" id="pwf-back2" ${W.saving ? 'disabled' : ''}>← Back to bindings</button>
        <button type="button" class="pc-btn primary" id="pwf-save" ${W.saving || (needAck && !W.ackUnknown) ? 'disabled' : ''}>${W.saving ? 'Saving workflow…' : 'Save workflow'}</button>
      </div>
    `;
  }

  function renderWizard() {
    if (!ov.isOpen()) return;
    const maxStep = W.analysis ? 3 : 1;
    const cur = Math.min(W.step, maxStep);
    const stepsHtml = `
      <div class="pwf-steps">
        <button type="button" class="pwf-step ${cur === 1 ? 'active' : ''}" data-pwf-goto="1">1. Graph &amp; name</button>
        <button type="button" class="pwf-step ${cur === 2 ? 'active' : ''}" data-pwf-goto="2" ${W.analysis ? '' : 'disabled'}>2. Bindings &amp; inputs</button>
        <button type="button" class="pwf-step ${cur === 3 ? 'active' : ''}" data-pwf-goto="3" ${W.analysis ? '' : 'disabled'}>3. Models &amp; packs</button>
      </div>`;
    const bodyHtml = cur === 1 ? step1Html() : (cur === 2 ? step2Html() : step3Html());
    ov.body.innerHTML = stepsHtml + bodyHtml;
  }

  function syncStep1FromDom() {
    const ta = ov.body.querySelector('#pwf-graph-json');
    if (ta) W.graphJsonText = ta.value;
    const nm = ov.body.querySelector('#pwf-name');
    if (nm) W.name = nm.value;
    const kr = ov.body.querySelector('input[name="pwf-kind"]:checked');
    if (kr) W.kind = kr.value === 'frame' ? 'frame' : 'video';
    const cap = ov.body.querySelector('#pwf-cap');
    if (cap) W.capability = cap.value || 'general';
  }

  function initWorkingFromAnalysis(a) {
    const b = JSON.parse(JSON.stringify(a.bindings || {}));
    const markBound = (arr) => {
      if (!Array.isArray(b[arr])) { b[arr] = []; return; }
      b[arr] = b[arr].map(item => Object.assign({ bound: true }, item, { bound: item && item.bound !== undefined ? !!item.bound : true }));
    };
    ['prompt_nodes', 'negative_nodes', 'seed_nodes', 'size_nodes', 'length_nodes', 'image_slots', 'video_slots', 'audio_slots'].forEach(markBound);
    b.ref_token_style = b.ref_token_style || 'at_typed';
    W.bindings = b;
    W.kind = a.kind === 'video' ? 'video' : 'frame';
    W.refTokenStyle = b.ref_token_style === 'picture_n' ? 'picture_n' : 'at_typed';
    W.frameMode = Array.isArray(b.length_nodes) && b.length_nodes.length ? 'fps_grid' : 'literal';
    W.outputIds = Array.isArray(b.output_node_ids) ? b.output_node_ids.slice() : [];
    W.modelsList = asArray(a.models).map(m => Object.assign({}, m));
    W.extraParams = [];
    W.aliases = {};
    W.customPacks = [];
    W.ackUnknown = false;
    W.saveError = '';
    if (!W.name.trim()) W.name = (W.fileName ? stemOf(W.fileName) : '') || 'Custom ComfyUI workflow';
    if (!W.capabilityTouched && !W.capabilityFromOpts) {
      const boundImgs = asArray(b.image_slots).filter(s => s.bound !== false).length;
      W.capability = W.kind === 'video' && boundImgs > 0 ? 'frame_to_video' : 'general';
    }
  }

  function stemOf(fn) {
    return String(fn || '').replace(/\\/g, '/').split('/').pop().replace(/\.(api\.)?json$/i, '').replace(/[-_]+/g, ' ').trim();
  }

  async function runAnalyze(advanceOnSuccess = true) {
    if (W.analyzing) return false;
    syncStep1FromDom();
    const txt = String(W.graphJsonText || '').trim();
    if (!txt) {
      W.errorInfo = { code: 'bad_workflow_graph', detail: 'Paste or drop a ComfyUI API workflow JSON first.' };
      W.step = 1;
      renderWizard();
      return false;
    }
    let parsed = null;
    try { parsed = JSON.parse(txt); } catch (e) {
      W.errorInfo = { code: 'invalid_json', detail: `Graph JSON is not valid JSON: ${e.message}` };
      W.step = 1;
      renderWizard();
      return false;
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      W.errorInfo = { code: 'bad_workflow_graph', detail: 'Graph JSON must be a JSON object mapping node ids to {"class_type", "inputs"} (ComfyUI API export).' };
      W.step = 1;
      renderWizard();
      return false;
    }
    W.analyzing = true;
    W.errorInfo = null;
    renderWizard();
    try {
      const res = await jfetch('/api/v1/pod/workflows/analyze', { graph_json: W.graphJsonText }, 'POST');
      W.analysis = res;
      W.graphParsed = parsed;
      initWorkingFromAnalysis(res);
      if (advanceOnSuccess) W.step = 2;
      return true;
    } catch (err) {
      W.analysis = null;
      W.errorInfo = { code: (err && err.code) || '', detail: (err && err.message) || 'Analysis failed' };
      W.step = 1;
      return false;
    } finally {
      W.analyzing = false;
      renderWizard();
    }
  }

  async function loadFileOrText(text, filename) {
    W.graphJsonText = String(text || '');
    if (filename) W.fileName = filename;
    if (filename && W._nameAuto) W.name = stemOf(filename);
    const ta = ov.body.querySelector('#pwf-graph-json');
    if (ta) ta.value = W.graphJsonText;
    const nm = ov.body.querySelector('#pwf-name');
    if (nm) nm.value = W.name;
    await runAnalyze(true);
  }

  async function saveWorkflow() {
    if (W.saving) return;
    W.saveError = '';
    const name = String(W.name || '').trim();
    if (!name) {
      toast('Enter a workflow name in step 1', true);
      W.step = 1;
      renderWizard();
      setTimeout(() => { const n = ov.body.querySelector('#pwf-name'); if (n) n.focus(); }, 20);
      return;
    }
    const tokErr = validateExtras();
    if (tokErr) {
      toast(tokErr, true, 5500);
      W.step = 2;
      renderWizard();
      return;
    }
    const needAck = (asArray(W.analysis && W.analysis.unknown_classes).length > 0) || asArray(W.analysis && W.analysis.missing_packs).some(p => !p.git);
    if (needAck && !W.ackUnknown) {
      toast('Check "Save anyway — I will install missing node packs myself" or add a git pack URL first', true, 5000);
      renderWizard();
      return;
    }

    const bindingsToSave = JSON.parse(JSON.stringify(W.bindings || {}));
    bindingsToSave.ref_token_style = W.refTokenStyle || 'at_typed';
    bindingsToSave.output_node_ids = Array.isArray(W.outputIds) ? W.outputIds.slice() : (bindingsToSave.output_node_ids || []);
    const cleanExtras = W.extraParams.map(ep => ({
      token: ep.token,
      label: String(ep.label || ep.input_key || ep.token),
      kind: ep.kind === 'num' ? 'num' : 'str',
      default_raw_json: String(ep.default_raw_json !== undefined ? ep.default_raw_json : (ep.kind === 'num' ? '0' : '""')),
      node_id: String(ep.node_id),
      input_key: String(ep.input_key),
      min: ep.min === '' || ep.min === undefined ? null : ep.min,
      max: ep.max === '' || ep.max === undefined ? null : ep.max,
    }));
    const boundImgCount = asArray(bindingsToSave.image_slots).filter(s => s.bound !== false).length;
    const payload = {
      name,
      project_id: W.projectId || '',
      kind: W.kind === 'frame' ? 'frame' : 'video',
      capability: W.capability || 'general',
      graph_json: W.graphJsonText,
      bindings_json: JSON.stringify(bindingsToSave),
      extra_params_json: JSON.stringify(cleanExtras),
      models_json: JSON.stringify(W.modelsList || []),
      filename_aliases_json: JSON.stringify(W.aliases || {}),
      node_packs_json: JSON.stringify(mergedPacks()),
      ref_token_style: W.refTokenStyle || 'at_typed',
      max_refs: boundImgCount,
      frame_mode: W.frameMode === 'fps_grid' ? 'fps_grid' : 'literal',
    };

    W.saving = true;
    renderWizard();
    try {
      const row = await jfetch('/api/v1/pod/workflows', payload, 'POST');
      toast('Workflow added to model dropdowns');
      await refreshModels();
      if (typeof opts.onSaved === 'function') { try { await opts.onSaved(row); } catch {} }
      ov.close('saved');
      if (opts.openLibraryOnSave !== false) {
        openWorkflowLibraryModal({ highlightId: row && row.id, openModelsFor: row && row.id, onSaved: opts.onSaved });
      }
      return row;
    } catch (err) {
      W.saving = false;
      W.saveError = (err && err.message) || 'Failed to save workflow';
      toast(W.saveError, true, 6000);
      renderWizard();
      return null;
    }
  }

  ov.body.addEventListener('dragover', (e) => {
    const dz = e.target.closest && e.target.closest('#pwf-drop');
    if (dz) { e.preventDefault(); dz.classList.add('pwf-drag'); }
  });
  ov.body.addEventListener('dragleave', (e) => {
    const dz = e.target.closest && e.target.closest('#pwf-drop');
    if (dz) dz.classList.remove('pwf-drag');
  });
  ov.body.addEventListener('drop', async (e) => {
    const dz = e.target.closest && e.target.closest('#pwf-drop');
    if (!dz) return;
    e.preventDefault();
    e.stopPropagation();
    dz.classList.remove('pwf-drag');
    const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (f) {
      const text = await f.text();
      await loadFileOrText(text, f.name);
    }
  });

  ov.root.addEventListener('click', async (e) => {
    const t = e.target;
    if (!t || !t.closest) return;

    const goBtn = t.closest('[data-pwf-goto]');
    if (goBtn && !goBtn.disabled) {
      const target = Number(goBtn.getAttribute('data-pwf-goto'));
      if (target > 1 && !W.analysis) return;
      if (W.step === 1) syncStep1FromDom();
      W.step = target;
      renderWizard();
      return;
    }

    if (t.closest('#pwf-drop')) {
      const fi = ov.body.querySelector('#pwf-file');
      if (fi) fi.click();
      return;
    }
    if (t.closest('#pwf-load-json')) {
      syncStep1FromDom();
      await runAnalyze(true);
      return;
    }
    if (t.closest('#pwf-continue')) {
      await runAnalyze(true);
      return;
    }
    if (t.closest('#pwf-back1')) {
      W.step = 1;
      renderWizard();
      return;
    }
    if (t.closest('#pwf-back2')) {
      W.step = 2;
      renderWizard();
      return;
    }
    if (t.closest('#pwf-to3')) {
      W.step = 3;
      renderWizard();
      return;
    }

    if (t.closest('#pwf-add-extra')) {
      const sel = ov.body.querySelector('#pwf-cand-sel');
      const key = sel ? sel.value : '';
      const cands = candidates();
      const c = cands.find(x => x.key === key) || cands[0];
      if (!c) { toast('Choose a scalar input to expose', true); return; }
      if (W.extraParams.some(ep => ep.node_id === c.node_id && ep.input_key === c.input_key)) {
        toast('That input is already exposed', true);
        return;
      }
      W.extraParams.push({
        token: uniqueToken(c.input_key, c.node_id),
        label: c.input_key.replace(/_/g, ' '),
        node_id: c.node_id,
        input_key: c.input_key,
        kind: c.kind,
        default_raw_json: c.kind === 'num' ? String(c.val) : JSON.stringify(String(c.val)),
        min: null,
        max: null,
      });
      renderWizard();
      return;
    }

    const epDel = t.closest('[data-ep-del]');
    if (epDel) {
      const idx = Number(epDel.getAttribute('data-ep-del'));
      if (Number.isInteger(idx) && idx >= 0 && idx < W.extraParams.length) {
        W.extraParams.splice(idx, 1);
        renderWizard();
      }
      return;
    }

    const setAliasBtn = t.closest('[data-m3-setalias]');
    if (setAliasBtn) {
      const itemEl = setAliasBtn.closest('.pwf-model-item');
      const idx = Number(setAliasBtn.getAttribute('data-m3-setalias'));
      const m = W.modelsList[idx];
      if (!m) return;
      const target = ((itemEl && itemEl.querySelector('[data-m3-alias]')) || {}).value || '';
      const clean = target.trim();
      if (!clean || clean.includes('..') || clean.startsWith('/')) {
        toast('Alias target must be a non-empty loader path without ".." and not starting with "/"', true, 5000);
        return;
      }
      W.aliases[mEntryName(m)] = clean;
      renderWizard();
      return;
    }

    const clearAliasBtn = t.closest('[data-m3-clearalias]');
    if (clearAliasBtn) {
      const m = W.modelsList[Number(clearAliasBtn.getAttribute('data-m3-clearalias'))];
      if (m) delete W.aliases[mEntryName(m)];
      renderWizard();
      return;
    }

    const setUrlBtn = t.closest('[data-m3-seturl]');
    if (setUrlBtn) {
      const itemEl = setUrlBtn.closest('.pwf-model-item');
      const idx = Number(setUrlBtn.getAttribute('data-m3-seturl'));
      const m = W.modelsList[idx];
      if (!m || !itemEl) return;
      const mn = mEntryName(m);
      const url = ((itemEl.querySelector('[data-m3-url]') || {}).value || '').trim();
      const folder = ((itemEl.querySelector('[data-m3-folder]') || {}).value || mFolder(m)).trim();
      const sha256 = ((itemEl.querySelector('[data-m3-sha]') || {}).value || '').trim();
      if (mn.includes('/') || mn.includes('\\')) {
        toast('Direct download URL needs a bare filename (no subfolders) — use Alias for this entry instead', true, 6000);
        return;
      }
      if (!(url.startsWith('https://') || url.startsWith('http://127.0.0.1') || url.startsWith('http://localhost'))) {
        toast('Download URL must use https:// (http://127.0.0.1/localhost allowed for local tests)', true, 5000);
        return;
      }
      if (!folder || folder.includes('..') || folder.startsWith('/') || folder.includes('\\')) {
        toast('Folder must be a relative category folder under models/ (e.g. diffusion_models, loras, vae)', true, 5000);
        return;
      }
      if (sha256 && !/^[0-9a-fA-F]{64}$/.test(sha256)) {
        toast('SHA-256 must be 64 hex characters or blank', true, 4500);
        return;
      }
      const updated = {
        match: mn,
        name: mn,
        category: m.category || folder,
        folder,
        url,
        size: Number(m.size) || 0,
        sha256,
        auto_download: true,
        registry_id: m.registry_id || '',
        node_id: m.node_id || '',
        input_key: m.input_key || '',
      };
      W.modelsList[idx] = updated;
      renderWizard();
      toast('URL staged for save — check auto-download folder matches loader category');
      return;
    }

    if (t.closest('#pwf-add-pack')) {
      const urlInp = ov.body.querySelector('#pwf-pack-url');
      const commitInp = ov.body.querySelector('#pwf-pack-commit');
      const url = (urlInp ? urlInp.value : '').trim().replace(/\/+$/, '');
      const commit = (commitInp ? commitInp.value : '').trim();
      if (!/^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(\.git)?$/.test(url)) {
        toast('Enter a valid https://github.com/owner/repo URL (http or other hosts rejected)', true, 5000);
        return;
      }
      const repoBase = url.split('/').pop().replace(/\.git$/, '');
      if (mergedPacks().some(p => p.dir === repoBase || p.id === repoBase)) {
        toast('That pack directory is already in the pack list', true);
        return;
      }
      W.customPacks.push({ id: repoBase, dir: repoBase, git: url, commit });
      renderWizard();
      return;
    }

    const packDel = t.closest('[data-pwf-pack-del]');
    if (packDel) {
      const i = Number(packDel.getAttribute('data-pwf-pack-del'));
      if (Number.isInteger(i) && i >= 0 && i < W.customPacks.length) W.customPacks.splice(i, 1);
      renderWizard();
      return;
    }

    if (t.closest('#pwf-save')) {
      await saveWorkflow();
    }
  });

  ov.root.addEventListener('change', async (e) => {
    const t = e.target;
    if (!t) return;
    if (t.id === 'pwf-file') {
      const f = t.files && t.files[0];
      if (f) {
        const text = await f.text();
        await loadFileOrText(text, f.name);
      }
      return;
    }
    if (t.name === 'pwf-kind') { W.kind = t.value === 'frame' ? 'frame' : 'video'; return; }
    if (t.id === 'pwf-cap') { W.capability = t.value; W.capabilityTouched = true; return; }
    if (t.id === 'pwf-frame-mode') { W.frameMode = t.value === 'literal' ? 'literal' : 'fps_grid'; return; }
    if (t.id === 'pwf-ref-style') { W.refTokenStyle = t.value === 'picture_n' ? 'picture_n' : 'at_typed'; return; }
    if (t.id === 'pwf-all-prompts') {
      const list = asArray(W.bindings && W.bindings.prompt_nodes);
      const primIdx = Math.max(0, list.findIndex(p => p.is_primary));
      list.forEach((p, i) => { p.bound = t.checked ? true : i === primIdx; });
      ov.body.querySelectorAll('[data-pwf-pb]').forEach((cb, i) => { if (list[i]) cb.checked = list[i].bound; });
      t.checked = t.checked || list.every(p => p.bound !== false);
      return;
    }
    if (t.dataset && t.dataset.pwfPb !== undefined) {
      const i = Number(t.dataset.pwfPb);
      const list = asArray(W.bindings && W.bindings.prompt_nodes);
      if (list[i]) list[i].bound = !!t.checked;
      const allChk = ov.body.querySelector('#pwf-all-prompts');
      if (allChk) allChk.checked = list.length > 0 && list.every(p => p.bound !== false);
      return;
    }
    if (t.dataset) {
      const boundMap = [
        ['pwfNb', 'negative_nodes'], ['pwfSeedB', 'seed_nodes'], ['pwfSizeB', 'size_nodes'], ['pwfLenB', 'length_nodes'],
      ];
      for (const [ds, arrKey] of boundMap) {
        if (t.dataset[ds] !== undefined) {
          const item = asArray(W.bindings && W.bindings[arrKey])[Number(t.dataset[ds])];
          if (item) item.bound = !!t.checked;
          return;
        }
      }
      if (t.dataset.pwfSlotB !== undefined) {
        const [arrKey, idxStr] = String(t.dataset.pwfSlotB).split(':');
        const item = asArray(W.bindings && W.bindings[arrKey])[Number(idxStr)];
        if (item) item.bound = !!t.checked;
        return;
      }
      if (t.dataset.pwfSlotR !== undefined) {
        const [arrKey, idxStr] = String(t.dataset.pwfSlotR).split(':');
        const item = asArray(W.bindings && W.bindings[arrKey])[Number(idxStr)];
        if (item) item.required = !!t.checked;
        return;
      }
      if (t.dataset.pwfOutId !== undefined) {
        const oid = t.getAttribute('data-pwf-out-id');
        const cur = new Set(W.outputIds || []);
        if (t.checked) cur.add(oid); else cur.delete(oid);
        W.outputIds = Array.from(cur);
        return;
      }
    }
    if (t.id === 'pwf-ack-unknown') {
      W.ackUnknown = !!t.checked;
      const sb = ov.body.querySelector('#pwf-save');
      if (sb) sb.disabled = W.saving || !W.ackUnknown;
      return;
    }
  });

  ov.root.addEventListener('input', (e) => {
    const t = e.target;
    if (!t) return;
    if (t.id === 'pwf-graph-json') { W.graphJsonText = t.value; return; }
    if (t.id === 'pwf-name') { W.name = t.value; W._nameAuto = false; return; }
    if (t.id === 'pwf-cand-q') {
      W.candidateQuery = t.value;
      const sel = ov.body.querySelector('#pwf-cand-sel');
      if (sel) sel.innerHTML = candidateOptionsHtml(candidates(), sel.value);
      return;
    }
    if (t.dataset && t.dataset.epField !== undefined && t.dataset.epI !== undefined) {
      const i = Number(t.dataset.epI);
      const ep = W.extraParams[i];
      if (!ep) return;
      const field = t.dataset.epField;
      if (field === 'min' || field === 'max') ep[field] = t.value === '' ? null : Number(t.value);
      else ep[field] = t.value;
      if (field === 'token') {
        const bad = !isValidExtraToken(t.value) || RESERVED_TOKENS.has(t.value) || !isTokenUniqueOk(t.value, i);
        t.classList.toggle('pwf-input-err', bad);
      }
    }
  });

  renderWizard();

  if (preGraph.trim()) {
    // Auto-analyze prefilled graph (e.g. from caller passing graph JSON or file text)
    runAnalyze(true);
  }

  return { root: ov.root, body: ov.body, close: ov.close, state: W, analyze: runAnalyze };
}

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
const RESERVED_TOKENS = new Set(['prompt', 'negative', 'seed', 'width', 'height', 'length', 'generate_audio']);
const MODEL_CATEGORY_ROOTS = new Set(['loras', 'diffusion_models', 'unet', 'checkpoints', 'text_encoders', 'clip', 'vae', 'latent_upscale_models', 'upscale_models', 'controlnet', 'clip_vision', 'embeddings', 'vae_approx', 'audio_encoders', 'model_patches']);

function validGitPackUrl(url) {
  const s = String(url || '').trim();
  if (!/^https:\/\/[^/@\s]+\/[^@\s?#]+$/i.test(s) || s.includes('..')) return false;
  try {
    const u = new URL(s);
    return u.protocol === 'https:' && !u.username && !u.password && !u.pathname.split('/').includes('..');
  } catch { return false; }
}

function validGitCommitOrRef(commit) {
  const c = String(commit || '').trim();
  if (!c) return true;
  if (c.includes('..') || c.endsWith('/')) return false;
  return /^([0-9a-fA-F]{7,40}|[A-Za-z0-9][A-Za-z0-9._/-]{0,99})$/.test(c);
}

function isSafeRelModelName(name, exts) {
  const s = String(name || '');
  if (!s || s.length > 200 || s.includes('\\') || s.startsWith('/')) return false;
  if (s.split('/').some(seg => !seg || seg === '.' || seg === '..')) return false;
  const lower = s.toLowerCase();
  const list = Array.isArray(exts) && exts.length ? exts : ['.safetensors', '.gguf'];
  return list.some(ext => lower.endsWith(ext));
}

function extraRowKind(ep) {
  if (ep && (ep.kind === 'num' || ep.kind === 'bool' || ep.kind === 'combo' || ep.kind === 'str')) return ep.kind;
  return 'str';
}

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
    sourceGraphs: {},
  };
  const timers = new Map();

  const clearTimer = (id) => {
    if (timers.has(id)) { clearTimeout(timers.get(id)); timers.delete(id); }
  };
  const clearAllTimers = () => { for (const k of Array.from(timers.keys())) clearTimer(k); };

  const libZ = opts.zIndex || 1160;
  const ov = openOverlay({
    title: 'Workflow Library — Custom ComfyUI Models',
    subtitle: 'Enabled workflows appear in image/video model dropdowns as podwf_<id> · Saved studio-wide across films',
    zIndex: libZ,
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
        ${pf.state === 'pod_not_ready' ? `<div class="pc-row" style="margin-top:8px;gap:6px">
          <button type="button" class="pc-btn primary sm" data-wf-wake-pf="${esc(id)}" ${pf._wakeActive ? 'disabled' : ''}>${pf._wakeActive ? 'Pod waking / booting…' : 'Wake / start pod'}</button>
          <button type="button" class="pc-btn sm" data-wf-pf-retry="${esc(id)}">Retry Preflight</button>
        </div>` : (pf.state === 'error' || pf.state === 'timeout' ? `<div class="pc-row" style="margin-top:8px"><button type="button" class="pc-btn sm" data-wf-pf-retry="${esc(id)}">Retry Preflight</button></div>` : '')}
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
      <details style="margin-top:8px">
        <summary style="font-size:11.5px;color:#475467;cursor:pointer">Advanced: extra_params JSON (tokens must stay unchanged — prefer Edit bindings &amp; params…)</summary>
        <textarea class="pc-inp pwf-ta-code" style="margin-top:6px" rows="3" data-wf-extra-inp>${esc(row.extra_params_json || '[]')}</textarea>
      </details>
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
        <select class="pc-sel" data-wf-cap-sel="${esc(id)}" title="Capability tag controls Video › menu routing and SFX modal" style="padding:4px 8px;font-size:11.5px">${capOptionsHtml(row.capability)}</select>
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
        <button type="button" class="pc-btn sm teal" data-wf-open-setup="${esc(id)}" title="Auto-create/attach volume, install helper, node packs and models on your selected pod">Setup &amp; install</button>
        <button type="button" class="pc-btn sm" data-wf-preflight="${esc(id)}" ${pfBusy ? 'disabled' : ''}>${pfBusy ? 'Preflight running…' : 'Preflight'}</button>
        <button type="button" class="pc-btn primary sm" data-wf-edit-bindings="${esc(id)}">Edit bindings &amp; params…</button>
        <button type="button" class="pc-btn sm" data-wf-toggle-edit="${esc(id)}">${editOpen ? 'Close details' : 'Edit details'}</button>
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
      const sgMap = {};
      for (const sg of asArray(res && res.source_graphs)) {
        const wid = sg && (sg.id || sg.workflow_id);
        if (wid && typeof sg.graph_json === 'string') sgMap[wid] = sg.graph_json;
      }
      state.sourceGraphs = sgMap;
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
    clearTimer(`wake_${id}`);
    const prevPf = state.preflight.get(id);
    if (prevPf) prevPf._wakeActive = false;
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

  async function startWakeAndPreflight(id) {
    clearTimer(`wake_${id}`);
    try {
      await jfetch('/api/v1/runpod-pod/wake', { allow_manual_start: true }, 'POST');
      toast('Pod wake requested — preflight resumes automatically once pod is Ready', false, 5200);
    } catch (e) {
      toast(e.message || 'Could not wake pod', true, 6000);
      return;
    }
    const prev = state.preflight.get(id) || { state: 'pod_not_ready', detail: '' };
    prev._wakeActive = true;
    prev.detail = 'Waking / starting pod — polling overview every 5s until Ready (10 min timeout)…';
    state.preflight.set(id, prev);
    renderList();
    const startedAt = Date.now();
    const tick = async () => {
      timers.delete(`wake_${id}`);
      if (!ov.isOpen()) return;
      if (Date.now() - startedAt > 10 * 60 * 1000) {
        prev._wakeActive = false;
        prev.state = 'timeout';
        prev.detail = 'Pod is still booting after 10 minutes. Click Retry Preflight to check again once Ready.';
        renderList();
        return;
      }
      try {
        const ovRes = await jfetch('/api/v1/runpod-pod/overview', null, 'GET');
        const pc = (ovRes && ovRes.pod_cloud) || {};
        if (pc.status === 'ready') {
          prev._wakeActive = false;
          await runPreflight(id, true);
          return;
        }
        prev.detail = `Pod status: ${pc.status || 'booting'}${pc.stage ? ' · ' + pc.stage : ''} — preflight resumes automatically when Ready…`;
        renderList();
      } catch {}
      if (ov.isOpen()) timers.set(`wake_${id}`, setTimeout(tick, 5000));
    };
    timers.set(`wake_${id}`, setTimeout(tick, 3000));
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
        zIndex: libZ + 80,
        openLibraryOnSave: false,
        onSaved: async (row) => {
          await loadList();
          if (typeof opts.onSaved === 'function') { try { await opts.onSaved(row); } catch {} }
        },
      });
      return;
    }
    const setupWfBtn = t.closest('[data-wf-open-setup]');
    if (setupWfBtn) {
      const wid = setupWfBtn.getAttribute('data-wf-open-setup');
      const row = state.rows.find(r => String(r.id) === String(wid));
      if (row) {
        openWorkflowSetupModal({
          workflow: row,
          projectId: opts.projectId,
          zIndex: libZ + 75,
          beforeUse: () => { try { ov.close('used-in-gen'); } catch {} },
          onSaved: opts.onSaved,
        });
      }
      return;
    }
    const openPodBtn = t.closest('[data-wf-open-pod]');
    if (openPodBtn) {
      try {
        const m = await import('./pod_studio.js');
        if (m && m.openPodStudio) m.openPodStudio({ tab: 'files', zIndex: libZ + 90 });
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
    const pfRetryBtn = t.closest('[data-wf-pf-retry]');
    if (pfRetryBtn) {
      runPreflight(pfRetryBtn.getAttribute('data-wf-pf-retry'));
      return;
    }
    const wakePfBtn = t.closest('[data-wf-wake-pf]');
    if (wakePfBtn) {
      startWakeAndPreflight(wakePfBtn.getAttribute('data-wf-wake-pf'));
      return;
    }
    const ebBtn = t.closest('[data-wf-edit-bindings]');
    if (ebBtn) {
      const id = ebBtn.getAttribute('data-wf-edit-bindings');
      const w = state.rows.find(r => r.id === id);
      if (!w) return;
      openImportWorkflowModal({
        projectId: opts.projectId,
        zIndex: libZ + 80,
        openLibraryOnSave: false,
        editRow: w,
        sourceGraphJson: state.sourceGraphs[w.id] || '',
        onSaved: async (row) => {
          await loadList();
          await refreshModels();
          if (typeof opts.onSaved === 'function') { try { await opts.onSaved(row); } catch {} }
        },
      });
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
        zIndex: Math.max(1210, libZ + 50),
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
      if (!isSafeRelModelName(mn)) {
        toast('Workflow model filename must be a safe relative path ending .safetensors or .gguf', true, 5000);
        return;
      }
      if (!isSafeRelModelName(target)) {
        toast('Alias target must be a safe relative path ending .safetensors or .gguf (no "..", "\\" or leading "/")', true, 5000);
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
      if (!isSafeRelModelName(mn)) {
        toast('URL download filename must be a safe relative path ending .safetensors or .gguf (no "..", "\\" or leading "/")', true, 6000);
        return;
      }
      if (!folder || folder.split('/').some(seg => !seg || seg === '.' || seg === '..') || folder.startsWith('/') || folder.includes('\\')) {
      if (!MODEL_CATEGORY_ROOTS.has(folder.split('/')[0])) {
        toast('Folder must start with a ComfyUI model category (loras, diffusion_models, checkpoints, text_encoders, vae, controlnet, …)', true, 6000);
        return;
      }
        toast('Folder must be a relative category folder under models/ (e.g. diffusion_models, loras, vae)', true, 5000);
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
          filename: mn, mode: 'url', target: '', url, folder, sha256, size: 0,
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
  const editRow = opts.editRow || null;
  const preGraph = typeof opts.sourceGraphJson === 'string' && opts.sourceGraphJson
    ? opts.sourceGraphJson
    : (typeof opts.prefillGraphJson === 'string' ? opts.prefillGraphJson : (typeof opts.graphJson === 'string' ? opts.graphJson : ''));
  const priorBindings = editRow ? parseJsonSafe(editRow.bindings_json, {}) : null;
  const priorExtras = editRow ? asArray(parseJsonSafe(editRow.extra_params_json, [])) : [];
  const initKind = (editRow && editRow.kind === 'video') || (!editRow && opts.kind === 'video') ? 'video' : 'frame';
  const W = {
    id: editRow && editRow.id ? editRow.id : '',
    isEdit: !!editRow,
    missingSourceGraph: !!(editRow && !String(preGraph || '').trim()),
    step: 1,
    graphJsonText: preGraph,
    graphParsed: null,
    fileName: opts.prefillName || (editRow ? `${editRow.name || 'workflow'}.json` : ''),
    name: opts.name || opts.prefillName || (editRow ? editRow.name || '' : ''),
    _nameAuto: !(opts.name || opts.prefillName || (editRow && editRow.name)),
    kind: initKind,
    kindManual: !!editRow,
    capability: opts.capability || (editRow && editRow.capability) || 'general',
    capabilityTouched: false,
    capabilityFromOpts: !!opts.capability || !!(editRow && editRow.capability),
    analysis: null,
    bindings: null,
    priorBindings,
    priorExtras,
    extraParams: [],
    refTokenStyle: (priorBindings && priorBindings.ref_token_style) || 'at_typed',
    frameMode: (editRow && editRow.frame_mode) || 'literal',
    outputIds: [],
    outputCandidates: [],
    modelsList: [],
    aliases: editRow ? Object.assign({}, parseJsonSafe(editRow.filename_aliases_json, {}) || {}) : {},
    customPacks: editRow ? asArray(parseJsonSafe(editRow.node_packs_json, [])).map(p => ({ id: String(p.id || p.dir || ''), dir: String(p.dir || p.id || ''), git: String(p.git || ''), commit: String(p.commit || ''), _classes: asArray(p._classes && p._classes.length ? p._classes : p.classes).map(String) })).filter(p => p.dir) : [],
    _autoExposedDone: false,
    ackUnknown: false,
    candidateQuery: '',
    analyzing: false,
    saving: false,
    errorInfo: null,
    saveError: '',
    projectId: opts.projectId || (editRow && editRow.project_id) || '',
  };

  const ov = openOverlay({
    title: editRow ? `Edit ComfyUI Workflow — ${editRow.name || editRow.id}` : 'Import ComfyUI Workflow',
    subtitle: editRow ? 'Edit bindings, extra parameters and packs for this existing workflow — saving updates it in place' : 'Export API-format JSON from ComfyUI (Dev mode → Workflow → Export (API)), bind inputs, resolve weights and save to model dropdowns',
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
      ${W.missingSourceGraph ? `<div class="pc-note warn" style="margin-top:0"><b>Original JSON not stored for this older workflow</b> — drop or paste its API JSON to edit bindings. Name, kind and capability are prefilled; saving without graph JSON keeps the existing template.</div>` : ''}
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
          <span class="pc-muted">Auto-selected from output node class after analysis; manual override is kept on re-analyze.</span>
        </div>

        <label class="pc-lbl" style="margin-top:12px">Capability tag</label>
        <select class="pc-sel" id="pwf-cap" style="width:100%">${capOptionsHtml(W.capability)}</select>
        <div class="pc-hint">Tags route matching features: <code>sfx</code> tags the SFX modal; <code>motion_ref</code>, <code>edit_video</code>, <code>dialogue</code> tags route matching canvas Video › actions; enabled video workflows also appear in the matching Video panel tab (Frame to Video or Omni Reference).</div>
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
    const aExtras = asArray(W.analysis && (W.analysis.extra_candidates || W.analysis.extra_params));
    const byNodeKey = new Map();
    aExtras.forEach(e => { if (e && e.node_id !== undefined) byNodeKey.set(`${e.node_id}::${e.input_key}`, e); });

    const out = [];
    Object.keys(g).sort(nodeSortKey).forEach(nid => {
      const node = g[nid];
      if (!node || typeof node !== 'object') return;
      const ins = node.inputs || {};
      const ct = String(node.class_type || '');
      const skipKeys = boundByNode.get(nid) || new Set();
      Object.keys(ins).forEach(k => {
        const v = ins[k];
        if (skipKeys.has(k) || expSet.has(`${nid}::${k}`) || k === 'generate_audio') return;
        if (Array.isArray(v)) return;
        const isBool = typeof v === 'boolean';
        if (!isBool && typeof v !== 'number' && typeof v !== 'string') return;
        if (typeof v === 'number' && !Number.isFinite(v)) return;
        if (['image', 'file', 'video', 'audio'].includes(k.toLowerCase())) return;
        const s = String(v);
        if (/\.(safetensors|ckpt|pt|pth|gguf|bin|sft)(\?|$)/i.test(s)) return;
        const meta = byNodeKey.get(`${nid}::${k}`);
        const kind = meta && meta.kind ? meta.kind : (isBool ? 'bool' : (typeof v === 'number' ? 'num' : 'str'));
        let optsJson = (meta && meta.options_json) || '[]';
        if (kind === 'combo' && (!optsJson || optsJson === '[]') && typeof v === 'string') optsJson = JSON.stringify([v]);
        out.push({
          key: `${nid}::${k}`,
          node_id: String(nid),
          input_key: k,
          class_type: ct,
          kind,
          val: v,
          label: (meta && meta.label) ? `node ${nid} · ${meta.label}` : `node ${nid} (${ct}) — ${k}`,
          has_min: meta ? !!meta.has_min : false,
          has_max: meta ? !!meta.has_max : false,
          min: meta && meta.has_min ? meta.min : null,
          max: meta && meta.has_max ? meta.max : null,
          options_json: optsJson,
          default_raw_json: (meta && meta.default_raw_json) ? String(meta.default_raw_json) : JSON.stringify(v),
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
    let boundPos = 0;
    const rowsHtml = list.map((s, i) => {
      const isB = s.bound !== false;
      const posBadge = arrKey === 'image_slots'
        ? (isB ? `<span class="pc-pill info" title="Receives attached reference image #${boundPos + 1} in Ref order">Ref ${++boundPos}</span>` : '<span class="pc-pill" style="opacity:.75">Unbound (static)</span>')
        : '';
      return `
        <div class="pwf-bind-row" data-slot-kind="${arrKey}" data-slot-idx="${i}" style="flex-wrap:wrap">
          <label title="When bound, this slot accepts attached reference media; when unbound it keeps the default value"><input type="checkbox" data-pwf-slot-b="${arrKey}" data-token="${esc(String(s.token || ''))}" ${isB ? 'checked' : ''} /> Bound</label>
          ${posBadge}
          <span class="pwf-tok" title="Fixed template token — stays attached to this slot even when reordered">${esc(s.token || `${prefix}${i}`)}</span>
          <span>node <b>${esc(String(s.node_id))}</b> · <code>${esc(s.input_key || '')}</code></span>
          <input class="pc-inp" style="width:165px;padding:3px 6px;font-size:11.5px" data-pwf-slot-label="${esc(String(s.token || ''))}" data-slot-arr="${arrKey}" value="${esc(s.label || (arrKey === 'image_slots' ? 'Reference image' : ''))}" placeholder="Slot label" title="Editable slot label" />
          <span style="margin-left:auto" class="pc-row">
            <button type="button" class="pc-btn sm" data-pwf-slot-up="1" data-token="${esc(String(s.token || ''))}" data-slot-arr="${arrKey}" ${i === 0 ? 'disabled' : ''} title="Move up (reorder reference slots)">↑</button>
            <button type="button" class="pc-btn sm" data-pwf-slot-down="1" data-token="${esc(String(s.token || ''))}" data-slot-arr="${arrKey}" ${i === list.length - 1 ? 'disabled' : ''} title="Move down (reorder reference slots)">↓</button>
          </span>
          <label title="Require caller to supply a reference for this slot (blocks Run before GPU render)">
            <input type="checkbox" data-pwf-slot-r="${arrKey}" data-token="${esc(String(s.token || ''))}" ${s.required ? 'checked' : ''} /> Required input
          </label>
          <div style="flex:1 1 100%;font-size:11px;color:#6b7280">Default value when unbound/omitted: <code>${esc(String(s.default_value ?? '') || '—')}</code></div>
        </div>`;
    }).join('');
    return `<div style="margin-top:10px">
      <div class="pc-lbl" style="margin-top:0">${esc(title)} <span class="pc-muted">(${list.length} · tokens ${esc(prefix)}0…)</span></div>
      ${arrKey === 'image_slots' ? '<div class="pc-hint" style="margin:2px 0 4px">Bound slots receive your attached reference images in Ref 1, Ref 2… order (use ↑↓ to reorder). Unfilled optional slots get a blank image automatically.</div>' : ''}
      ${list.length ? `<div class="pwf-row-list">${rowsHtml}</div>` : `<div class="pc-muted">None detected.</div>`}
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
        <div class="pwf-row-list">${pList.map((p, i) => `<div class="pwf-bind-row"><label><input type="checkbox" data-pwf-pb="${i}" ${p.bound !== false ? 'checked' : ''} /> Bound</label><span>node <b>${esc(String(p.node_id))}</b> · <code>${esc(p.input_key)}</code></span><label style="margin-left:auto;display:flex;align-items:center;gap:4px;font-size:11.5px;cursor:pointer"><input type="radio" name="pwf-primary-prompt" data-pwf-primary-p="${i}" ${p.is_primary ? 'checked' : ''} /> primary</label></div>`).join('')}</div>` : ''}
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
        ${W.kind === 'video' ? `<div style="margin-top:10px">
          <label class="pc-lbl">Length slots (${lList.length})</label>
          ${boundCheckboxList('data-pwf-len-b', lList, s => `node ${s.node_id} · ${s.input_key}`, 'default_value')}
          <div class="pc-row" style="margin-top:8px;gap:8px;align-items:center">
            <label class="pc-lbl" style="margin:0" for="pwf-frame-mode">Length semantics</label>
            <select class="pc-sel" id="pwf-frame-mode">
              <option value="fps_grid" ${W.frameMode === 'fps_grid' ? 'selected' : ''}>fps_grid — Frames per duration (length follows requested duration)</option>
              <option value="h3_grid" ${W.frameMode === 'h3_grid' ? 'selected' : ''}>h3_grid — H3 17n+5 frame grid</option>
              <option value="ltx_grid" ${W.frameMode === 'ltx_grid' ? 'selected' : ''}>ltx_grid — LTX 8n+1 frame grid</option>
              <option value="literal" ${W.frameMode === 'literal' ? 'selected' : ''}>literal — Literal frame count (fixed frame count)</option>
            </select>
          </div>
        </div>` : ''}
      </div>

      <div class="pc-card">
        <div class="pc-card-title"><span>Reference media slots</span><span class="pc-muted" style="font-size:11px">Tokens never renumber on uncheck</span></div>
        ${slotArrayKeys().map(([k, title, prefix]) => slotGroupHtml(k, title, prefix)).join('')}
        <div class="pc-hint">Fixed <code>token</code>s (<code>img_0</code>, <code>vid_0</code>, <code>aud_0</code>…) stay attached to their slot when reordered. Attached references are mapped positionally to bound slots in the order shown above; unbound slots keep their default filename.</div>
      </div>

      <div class="pc-card">
        <div class="pc-card-title"><span>Output nodes &amp; reference tag style</span></div>
        ${(() => {
          const candList = outputCandidateList();
          const listHtml = candList.length ? `<div class="pwf-scroll-box">${candList.map(c => {
            const cid = String(c.id);
            const checked = outIds.includes(cid);
            return `<label class="pwf-bind-row" style="border:0;background:transparent;padding:5px 4px"><input type="checkbox" data-pwf-out-id="${esc(cid)}" ${checked ? 'checked' : ''} /> <span>node <b>${esc(cid)}</b> · <code>${esc(String(c.class_type || ''))}</code>${c.label ? ` · ${esc(String(c.label))}` : ''}</span></label>`;
          }).join('')}</div>` : `<div class="pc-muted">No candidate output nodes detected.</div>`;
          const warnHtml = outIds.length ? `<div class="pc-hint">Only checked final output nodes become takes (<code>SaveImage</code> / <code>VHS_VideoCombine</code> / <code>SaveVideo</code>). Uncheck or re-check any candidate above.</div>` : `<div class="pc-note warn" style="margin:6px 0">No output node selected — check at least one output node above so generation produces takes.</div>`;
          return listHtml + warnHtml;
        })()}
        <div class="pc-grid2" style="margin-top:10px">
          <div>
            <label class="pc-lbl" style="margin-top:0" for="pwf-ref-style">Reference tag style in prompt</label>
            <select class="pc-sel" id="pwf-ref-style" style="width:100%">
              <option value="at_typed" ${W.refTokenStyle === 'at_typed' ? 'selected' : ''}>@Image1 / @Video1 / @Audio1 (default)</option>
              <option value="picture_n" ${W.refTokenStyle === 'picture_n' ? 'selected' : ''}>H3 &lt;Picture N&gt; — for MiniMax H3 custom graphs</option>
              <option value="none" ${W.refTokenStyle === 'none' ? 'selected' : ''}>None (no @ tag mapping)</option>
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
          <thead><tr><th>Token</th><th>Label</th><th>Node input</th><th>Type</th><th>Min</th><th>Max</th><th>Default / options</th><th></th></tr></thead>
          <tbody>${extraList.map((ep, i) => {
            const kind = extraRowKind(ep);
            const badTok = !isValidExtraToken(ep.token) || !isTokenUniqueOk(ep.token, i);
            const parsedDef = parseJsonSafe(ep.default_raw_json, kind === 'bool' ? false : (kind === 'num' ? 0 : ''));
            let defHtml = '';
            if (kind === 'bool') {
              defHtml = `<select class="pc-sel" style="width:80px;padding:4px 6px" data-ep-field="bool_default" data-ep-i="${i}"><option value="false" ${parsedDef !== true ? 'selected' : ''}>false</option><option value="true" ${parsedDef === true ? 'selected' : ''}>true</option></select>`;
            } else if (kind === 'combo') {
              const opts = asArray(parseJsonSafe(ep.options_json, []));
              const optsText = opts.join(', ');
              defHtml = `<input class="pc-inp" style="width:150px" data-ep-field="options_text" data-ep-i="${i}" value="${esc(optsText)}" title="Allowed combo options (comma-separated)" placeholder="option A, option B" />
                <input class="pc-inp" style="width:110px;margin-top:3px" data-ep-field="default_text" data-ep-i="${i}" value="${esc(parsedDef === null || parsedDef === undefined ? '' : String(parsedDef))}" title="Default combo value" placeholder="default value" />`;
            } else if (kind === 'num') {
              defHtml = `<input class="pc-inp" type="number" step="any" style="width:80px" data-ep-field="num_default" data-ep-i="${i}" value="${esc(parsedDef)}" />`;
            } else {
              defHtml = `<input class="pc-inp" style="width:120px" data-ep-field="default_text" data-ep-i="${i}" value="${esc(parsedDef === null || parsedDef === undefined ? '' : String(parsedDef))}" />`;
            }
            const isNum = kind === 'num';
            return `<tr data-ep-row="${i}">
              <td><input class="pc-inp ${badTok ? 'pwf-input-err' : ''}" style="width:110px" data-ep-field="token" data-ep-i="${i}" value="${esc(ep.token)}" /></td>
              <td><input class="pc-inp" style="width:150px" data-ep-field="label" data-ep-i="${i}" value="${esc(ep.label || '')}" /></td>
              <td class="pc-muted" style="font-size:11px">${esc(ep.node_id)} · ${esc(ep.input_key)}</td>
              <td><span class="pc-pill">${esc(kind)}</span></td>
              <td>${isNum ? `<input class="pc-inp" type="number" step="any" style="width:68px" data-ep-field="min" data-ep-i="${i}" value="${ep.min === null || ep.min === undefined ? '' : esc(ep.min)}" />` : '<span class="pc-muted">—</span>'}</td>
              <td>${isNum ? `<input class="pc-inp" type="number" step="any" style="width:68px" data-ep-field="max" data-ep-i="${i}" value="${ep.max === null || ep.max === undefined ? '' : esc(ep.max)}" />` : '<span class="pc-muted">—</span>'}</td>
              <td>${defHtml}</td>
              <td><button type="button" class="pc-btn sm" data-ep-del="${i}">Remove</button></td>
            </tr>`;
          }).join('')}</tbody>
        </table></div>` : `<div class="pc-muted" style="margin-top:8px">No extra parameters exposed yet — optional.</div>`}
        <div class="pc-hint">Token rules: letters, digits and underscore only (<code>[a-zA-Z0-9_]+</code>), unique, and not reserved (<code>prompt</code>, <code>negative</code>, <code>seed</code>, <code>width</code>, <code>height</code>, <code>length</code>, <code>generate_audio</code>) or an existing slot token. Numbers, booleans and combos pass typed JSON values to the workflow.</div>
      </div>
      <div class="pwf-wizard-foot">
        <button type="button" class="pc-btn" id="pwf-back1">← Back to graph</button>
        <button type="button" class="pc-btn primary" id="pwf-to3">Continue to models &amp; packs →</button>
      </div>
    `;
  }

  function outputCandidateList() {
    if (Array.isArray(W.outputCandidates) && W.outputCandidates.length) return W.outputCandidates;
    const out = [];
    const seen = new Set();
    for (const oid of asArray(W.outputIds)) {
      const k = String(oid);
      if (!seen.has(k)) { seen.add(k); out.push({ id: k, class_type: (W.graphParsed && W.graphParsed[k] && W.graphParsed[k].class_type) || '', label: '' }); }
    }
    const g = W.graphParsed || {};
    Object.keys(g).sort(nodeSortKey).forEach(nid => {
      const ct = String((g[nid] || {}).class_type || '');
      if (!/SaveImage|SaveVideo|VHS_VideoCombine|PreviewImage|PreviewVideo/i.test(ct)) return;
      if (!seen.has(String(nid))) { seen.add(String(nid)); out.push({ id: String(nid), class_type: ct, label: '' }); }
    });
    return out;
  }

  function unmappedUnknownClasses() {
    const raw = W.analysis && (W.analysis.unmapped_classes || W.analysis.unknown_classes);
    const uc = asArray(raw).map(String).filter(Boolean);
    if (!uc.length) return [];
    const covered = new Set();
    for (const p of mergedPacks()) asArray(p.classes).forEach(c => { if (c) covered.add(String(c)); });
    W.customPacks.forEach(p => {
      asArray(p && p._classes).forEach(c => { if (c) covered.add(String(c)); });
      asArray(p && p.classes).forEach(c => { if (c) covered.add(String(c)); });
    });
    return uc.filter(c => !covered.has(c));
  }

  function needAckRequired() {
    return unmappedUnknownClasses().length > 0;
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
      if (extraRowKind(ep) === 'combo') {
        const opts = asArray(parseJsonSafe(ep.options_json, []));
        if (!opts.length) return `Combo parameter "${ep.token}" needs at least one comma-separated option.`;
      }
    }
    return '';
  }

  function allSlotTokens() {
    const s = new Set();
    slotArrayKeys().forEach(([arr]) => asArray(W.bindings && W.bindings[arr]).forEach(sl => { if (sl.token) s.add(sl.token); }));
    return s;
  }

  function mergedPacks() {
    const byDir = new Map();
    const add = (p) => {
      if (!p) return;
      const git = String(p.git || '').trim();
      if (!git.startsWith('https://')) return;
      const dir = String(p.dir || p.id || '').trim();
      if (!dir) return;
      const classes = Array.from(new Set([...asArray(p.classes), ...asArray(p._classes)].map(String).map(s => s.trim()).filter(Boolean)));
      if (byDir.has(dir)) {
        const prev = byDir.get(dir);
        byDir.set(dir, {
          id: String(p.id || prev.id || dir),
          dir,
          git,
          commit: String(p.commit || prev.commit || ''),
          classes: Array.from(new Set([...prev.classes, ...classes])),
        });
      } else {
        byDir.set(dir, { id: String(p.id || dir), dir, git, commit: String(p.commit || ''), classes });
      }
    };
    asArray(W.analysis && W.analysis.missing_packs).forEach(add);
    asArray(W.customPacks).forEach(add);
    return Array.from(byDir.values());
  }

  function exposeCandidateRow(c) {
    return {
      token: uniqueToken(c.input_key, c.node_id),
      label: String(c.input_key || c.token || '').replace(/_/g, ' '),
      node_id: c.node_id,
      input_key: c.input_key,
      kind: extraRowKind(c),
      default_raw_json: c.default_raw_json || JSON.stringify(c.val),
      min: c.min !== null && c.min !== undefined ? c.min : 0,
      max: c.max !== null && c.max !== undefined ? c.max : 0,
      has_min: !!c.has_min,
      has_max: !!c.has_max,
      options_json: c.options_json || '[]',
    };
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
    const ucRem = unmappedUnknownClasses();
    const needAck = needAckRequired();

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
              ${alias ? `<span class="pc-pill ok">Alias → ${esc(alias)}</span>` : (auto ? (m.gated ? `<span class="pc-pill warn" title="Accept the model license on Hugging Face and save your HF token in Flick Settings">Auto-download · needs HF license &amp; token</span>` : `<span class="pc-pill info">Auto-downloads once to volume</span>`) : `<span class="pc-pill warn">Needs resolution</span>`)}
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

        ${ucRem.length ? `<div class="pc-note warn"><div style="font-weight:650;margin-bottom:4px">Unmapped unknown node classes:</div><div>${ucRem.map(c => `<span class="pwf-chip">${esc(c)}</span>`).join('')}</div><div style="margin-top:6px">Add their git pack below and list these class names in <b>For classes</b> so they no longer need manual ack — or tick Save anyway to install manually.</div></div>` : (uc.length ? '<div class="pc-note ok">All unknown node classes are covered by added custom git packs.</div>' : '')}
        ${missingGitPacks.length ? `<div class="pc-note warn">Pack(s) without auto-download git URL: <b>${esc(missingGitPacks.map(p => p.dir || p.id).join(', '))}</b> — install them on the pod manually or supply git URLs below.</div>` : ''}

        <div style="margin-top:10px">
          <label class="pc-lbl" style="margin-top:0">Add custom git node pack (any https:// git URL)</label>
          <div class="pc-row" style="flex-wrap:nowrap">
            <input class="pc-inp" id="pwf-pack-url" style="flex:1;min-width:0" placeholder="https://github.com/author/ComfyUI-Pack" />
            <input class="pc-inp" id="pwf-pack-commit" style="width:210px" placeholder="commit SHA or branch/tag (optional)" />
            <button type="button" class="pc-btn sm" id="pwf-add-pack">+ Add git pack</button>
          </div>
          <input class="pc-inp" id="pwf-pack-classes" style="width:100%;margin-top:6px" placeholder="For classes (comma-separated, optional — maps these unknown classes to this pack)" />
          <div class="pc-hint" id="pwf-pack-hint">URL must be https:// without credentials or "..". Commit may be a hex SHA or safe branch/tag (no spaces, shell chars or "..").</div>
        </div>
        ${W.customPacks.length ? `<div style="margin-top:8px">${W.customPacks.map((p, i) => `<div class="pwf-bind-row" style="margin-bottom:4px;flex-wrap:wrap"><span class="pwf-tok">${esc(p.dir)}</span><span class="pc-muted" style="font-size:11px">${esc(p.git)}${p.commit ? ' · ' + esc(p.commit) : ''}</span><button type="button" class="pc-btn sm" data-pwf-pack-del="${i}" style="margin-left:auto">Remove</button><div style="flex:1 1 100%;display:flex;align-items:center;gap:6px"><span class="pc-muted" style="font-size:11px">For classes:</span><input class="pc-inp" style="flex:1;min-width:120px;padding:3px 6px;font-size:11px" data-pack-classes="${i}" value="${esc(asArray(p._classes).join(', '))}" placeholder="Comma-separated class names this pack provides" /></div></div>`).join('')}</div>` : ''}
        ${needAck ? `<label class="pc-row" style="margin-top:10px;font-size:12.5px;color:#7c4a03;background:#fffbeb;border:1px solid #f5dfa4;border-radius:8px;padding:9px 11px;cursor:pointer">
          <input type="checkbox" id="pwf-ack-unknown" ${W.ackUnknown ? 'checked' : ''} /> Save anyway — I will install missing node packs myself
        </label>` : ''}
      </div>

      ${W.saveError ? `<div class="pc-note err" role="alert">${esc(W.saveError)}</div>` : ''}
      <div class="pwf-wizard-foot">
        <span class="pc-muted" style="margin-right:auto;font-size:11.5px">Saves as <code>podwf_…</code> and can auto-create volume, helper, packs &amp; models on your pod</span>
        <button type="button" class="pc-btn" id="pwf-back2" ${W.saving ? 'disabled' : ''}>← Back to bindings</button>
        <button type="button" class="pc-btn teal" id="pwf-save-setup" ${W.saving || (needAck && !W.ackUnknown) ? 'disabled' : ''}>Save &amp; set up on my pod</button>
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

  function normExtraRow(ep) {
    const kind = extraRowKind(ep);
    let def = ep.default_raw_json;
    if (kind === 'bool') def = (def === true || def === 'true') ? 'true' : 'false';
    else if (kind === 'num') def = JSON.stringify(Number(def) || 0);
    else if (typeof def !== 'string' || parseJsonSafe(def, undefined) === undefined) def = JSON.stringify(def === null || def === undefined ? '' : String(def));
    const hasMin = ep.has_min !== undefined ? !!ep.has_min : (ep.min !== null && ep.min !== undefined && ep.min !== '' && kind === 'num');
    const hasMax = ep.has_max !== undefined ? !!ep.has_max : (ep.max !== null && ep.max !== undefined && ep.max !== '' && kind === 'num');
    return {
      token: String(ep.token || ''),
      label: String(ep.label || ep.input_key || ep.token || ''),
      kind,
      default_raw_json: def,
      node_id: String(ep.node_id),
      input_key: String(ep.input_key),
      min: hasMin && ep.min !== null && ep.min !== undefined && ep.min !== '' ? Number(ep.min) : 0,
      max: hasMax && ep.max !== null && ep.max !== undefined && ep.max !== '' ? Number(ep.max) : 0,
      has_min: kind === 'num' && hasMin,
      has_max: kind === 'num' && hasMax,
      options_json: kind === 'combo' ? JSON.stringify(asArray(parseJsonSafe(ep.options_json, Array.isArray(ep.options) ? ep.options : [])).map(String)) : '[]',
    };
  }

  function initWorkingFromAnalysis(a) {
    const b = JSON.parse(JSON.stringify(a.bindings || {}));
    const markBound = (arr) => {
      if (!Array.isArray(b[arr])) { b[arr] = []; return; }
      b[arr] = b[arr].map(item => {
        const it = Object.assign({}, item);
        it.bound = item && typeof item.bound === 'boolean' ? item.bound : true;
        return it;
      });
    };
    ['prompt_nodes', 'negative_nodes', 'seed_nodes', 'size_nodes', 'length_nodes', 'image_slots', 'video_slots', 'audio_slots'].forEach(markBound);

    const pb = W.priorBindings || {};
    const findPrior = (arrKey, it) => {
      const priorArr = asArray(pb[arrKey]);
      if (!priorArr.length) return null;
      if (it.token) {
        const byTok = priorArr.find(p => p && p.token && String(p.token) === String(it.token));
        if (byTok) return byTok;
      }
      const keyB = it.input_key || it.width_key || '';
      const byNode = priorArr.find(p => p && String(p.node_id) === String(it.node_id) && String(p.input_key || p.width_key || '') === String(keyB));
      return byNode || null;
    };
    if (W.priorBindings) {
      for (const arrKey of ['prompt_nodes', 'negative_nodes', 'seed_nodes', 'size_nodes', 'length_nodes', 'image_slots', 'video_slots', 'audio_slots']) {
        for (const it of asArray(b[arrKey])) {
          const pr = findPrior(arrKey, it);
          if (!pr) continue;
          if (pr.bound !== undefined) it.bound = !!pr.bound;
          if (pr.required !== undefined) it.required = !!pr.required;
          if (pr.label !== undefined) it.label = String(pr.label);
          if (pr.is_primary !== undefined) it.is_primary = !!pr.is_primary;
        }
      }
    }
    const pNorm = asArray(b.prompt_nodes);
    if (pNorm.length && pNorm.filter(p => p.is_primary).length !== 1) {
      pNorm.forEach((p, i) => { p.is_primary = i === 0; });
    }

    b.ref_token_style = b.ref_token_style || 'at_typed';
    W.bindings = b;
    if (!W.kindManual) W.kind = a.kind === 'video' ? 'video' : 'frame';
    const styleCandidate = (pb && pb.ref_token_style) || b.ref_token_style;
    W.refTokenStyle = ['at_typed', 'picture_n', 'none'].includes(styleCandidate) ? styleCandidate : 'at_typed';
    const fmCandidate = (W.isEdit && W.frameMode) || a.frame_mode || (Array.isArray(b.length_nodes) && b.length_nodes.length ? 'fps_grid' : 'literal');
    W.frameMode = ['h3_grid', 'ltx_grid', 'fps_grid', 'literal'].includes(fmCandidate) ? fmCandidate : 'literal';
    if (pb && Array.isArray(pb.output_node_ids) && pb.output_node_ids.length) W.outputIds = pb.output_node_ids.map(String);
    else W.outputIds = Array.isArray(b.output_node_ids) ? b.output_node_ids.map(String) : [];
    W.outputCandidates = asArray(a.output_candidates).map(c => ({ id: String(c && (c.id !== undefined ? c.id : c.node_id) || ''), class_type: (c && c.class_type) || '', label: (c && c.label) || '' })).filter(c => c.id);
    W.modelsList = asArray(a.models).map(m => Object.assign({}, m));
    if (!W._extrasMerged) {
      W.extraParams = asArray(W.priorExtras).map(normExtraRow).filter(ep => ep.token && ep.node_id && ep.input_key);
      W._extrasMerged = true;
    }
    if (W.kind === 'frame' && !editRow && !W._autoExposedDone) {
      const pool = candidates().concat(asArray(W.analysis && W.analysis.extra_candidates));
      for (const key of ['steps', 'cfg']) {
        if (allUsedTokens().has(key) || W.extraParams.some(ep => ep.token === key)) continue;
        const c = pool.find(x => x && x.input_key === key && (x.kind ? x.kind === 'num' : true)
          && !W.extraParams.some(ep => String(ep.node_id) === String(x.node_id) && ep.input_key === key));
        if (!c) continue;
        const row = exposeCandidateRow(c);
        if (key === 'steps') { row.has_min = true; row.min = 1; }
        else { row.has_min = false; }
        W.extraParams.push(row);
      }
      W._autoExposedDone = true;
    }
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
    W.missingSourceGraph = false;
    W.kindManual = false;
    W.aliases = {};
    W.customPacks = [];
    W.priorExtras = [];
    W.priorBindings = null;
    W._extrasMerged = false;
    W._autoExposedDone = false;
    if (filename) W.fileName = filename;
    if (filename && W._nameAuto) W.name = stemOf(filename);
    const ta = ov.body.querySelector('#pwf-graph-json');
    if (ta) ta.value = W.graphJsonText;
    const nm = ov.body.querySelector('#pwf-name');
    if (nm) nm.value = W.name;
    await runAnalyze(true);
  }

  async function saveWorkflow(mode = 'default') {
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
    const needAck = needAckRequired();
    if (needAck && !W.ackUnknown) {
      toast('Map custom git packs to their classes or check "Save anyway — I will install missing node packs myself"', true, 5000);
      renderWizard();
      return;
    }

    const bindingsToSave = JSON.parse(JSON.stringify(W.bindings || {}));
    bindingsToSave.ref_token_style = W.refTokenStyle || 'at_typed';
    bindingsToSave.output_node_ids = Array.isArray(W.outputIds) ? W.outputIds.slice() : (bindingsToSave.output_node_ids || []);
    const cleanExtras = W.extraParams.map(normExtraRow);
    const boundImgCount = asArray(bindingsToSave.image_slots).filter(s => s.bound !== false).length;
    const hasGraphSrc = !!String(W.graphJsonText || '').trim();
    const payload = {
      name,
      kind: W.kind === 'frame' ? 'frame' : 'video',
      capability: W.capability || 'general',
      frame_mode: ['h3_grid', 'ltx_grid', 'fps_grid', 'literal'].includes(W.frameMode) ? W.frameMode : 'literal',
    };
    if (!W.isEdit) {
      payload.project_id = W.projectId || '';
      payload.graph_json = W.graphJsonText;
      payload.template = '';
      payload.ref_token_style = W.refTokenStyle || 'at_typed';
      payload.max_refs = boundImgCount;
      payload.static_images_json = '[]';
    }
    if (hasGraphSrc || !W.isEdit) {
      payload.graph_json = W.graphJsonText;
      payload.bindings_json = JSON.stringify(bindingsToSave);
      payload.extra_params_json = JSON.stringify(cleanExtras);
      payload.models_json = JSON.stringify(W.modelsList || []);
      payload.filename_aliases_json = JSON.stringify(W.aliases || {});
      payload.node_packs_json = JSON.stringify(mergedPacks());
      payload.ref_token_style = W.refTokenStyle || 'at_typed';
      payload.max_refs = boundImgCount;
    } else {
      toast('Original graph JSON not available — saved name & capability only; paste original JSON to update bindings/params', false, 5200);
    }

    W.saving = true;
    renderWizard();
    try {
      const isEdit = W.isEdit && W.id;
      const row = isEdit
        ? await jfetch(`/api/v1/pod/workflows/${encodeURIComponent(W.id)}`, payload, 'PATCH')
        : await jfetch('/api/v1/pod/workflows', payload, 'POST');
      toast(isEdit ? 'Workflow updated — model catalog refreshed' : 'Workflow added to model dropdowns');
      await refreshModels();
      if (typeof opts.onSaved === 'function') { try { await opts.onSaved(row); } catch {} }
      if (mode === 'setup') {
        W.saving = false;
        ov.close('setup-open');
        openWorkflowSetupModal({
          workflow: row,
          projectId: W.projectId,
          zIndex: (opts.zIndex || 1180) + 40,
          onUseWorkflow: opts.onUseWorkflow,
          onSaved: opts.onSaved,
        });
        return row;
      }
      if (!isEdit && opts.openLibraryOnSave !== false) {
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
      W.extraParams.push(exposeCandidateRow(c));
      renderWizard();
      return;
    }

    const slotUp = t.closest('[data-pwf-slot-up]');
    const slotDown = t.closest('[data-pwf-slot-down]');
    if (slotUp || slotDown) {
      const btn = slotUp || slotDown;
      if (btn.disabled) return;
      const arrKey = btn.getAttribute('data-slot-arr') || 'image_slots';
      const tok = btn.getAttribute('data-token') || '';
      const list = asArray(W.bindings && W.bindings[arrKey]);
      const i = list.findIndex(s => s && String(s.token || '') === tok);
      const j = slotUp ? i - 1 : i + 1;
      if (i >= 0 && j >= 0 && j < list.length) {
        const tmp = list[i]; list[i] = list[j]; list[j] = tmp;
        renderWizard();
      }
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
      if (!isSafeRelModelName(clean)) {
        toast('Alias target must be a safe relative path ending .safetensors or .gguf (no "..", "\\" or leading "/")', true, 5000);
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
      if (!isSafeRelModelName(mn)) {
        toast('Filename must be a safe relative path ending .safetensors or .gguf (no "..", "\\" or leading "/")', true, 6000);
        return;
      }
      if (!(url.startsWith('https://') || url.startsWith('http://127.0.0.1') || url.startsWith('http://localhost'))) {
        toast('Download URL must use https:// (http://127.0.0.1/localhost allowed for local tests)', true, 5000);
        return;
      }
      if (!folder || folder.split('/').some(seg => !seg || seg === '.' || seg === '..') || folder.startsWith('/') || folder.includes('\\')) {
      if (!MODEL_CATEGORY_ROOTS.has(folder.split('/')[0])) {
        toast('Folder must start with a ComfyUI model category (loras, diffusion_models, checkpoints, text_encoders, vae, controlnet, …)', true, 6000);
        return;
      }
        toast('Folder must be a relative category folder under models/ (e.g. diffusion_models, loras, vae)', true, 5000);
        return;
      }
      if (sha256 && !/^[0-9a-fA-F]{64}$/.test(sha256)) {
        toast('SHA-256 must be 64 hex characters or blank', true, 4500);
        return;
      }
      const ft = folder.replace(/^\/+|\/+$/g, '');
      let rawClean = mn.replace(/^models\//, '');
      if (ft && rawClean.startsWith(`${ft}/`)) rawClean = rawClean.slice(ft.length + 1);
      const parts = rawClean.split('/').filter(Boolean);
      const bare = parts.pop() || mn;
      const sub = parts.join('/');
      const dlFolder = sub ? (ft ? `${ft}/${sub}` : sub) : ft;
      const updated = {
        ...m,
        url,
        folder: dlFolder,
        match: bare,
        name: bare,
        auto_download: true,
        sha256: sha256 || m.sha256 || '',
        size: 0,
      };
      W.modelsList[idx] = updated;
      renderWizard();
      toast('URL staged for save — check auto-download folder matches loader category');
      return;
    }

    if (t.closest('#pwf-add-pack')) {
      const urlInp = ov.body.querySelector('#pwf-pack-url');
      const commitInp = ov.body.querySelector('#pwf-pack-commit');
      const classesInp = ov.body.querySelector('#pwf-pack-classes');
      const url = (urlInp ? urlInp.value : '').trim().replace(/\/+$/, '');
      const commit = (commitInp ? commitInp.value : '').trim();
      if (!validGitPackUrl(url)) {
        toast('Enter a valid https:// git repo URL (no credentials/@, no ".." or http://)', true, 5000);
        return;
      }
      if (!validGitCommitOrRef(commit)) {
        toast('Commit must be a hex SHA or safe branch/tag (letters, digits, . _ / -, no ".." or spaces)', true, 5000);
        return;
      }
      const repoBase = url.split('/').filter(Boolean).pop().replace(/\.git$/, '');
      const classes = (classesInp ? classesInp.value : '').split(',').map(s => s.trim()).filter(Boolean);
      const existing = W.customPacks.find(p => p.dir === repoBase);
      if (existing) {
        existing.git = url;
        if (commit) existing.commit = commit;
        existing._classes = Array.from(new Set([...asArray(existing._classes), ...classes]));
      } else {
        W.customPacks.push({ id: repoBase, dir: repoBase, git: url, commit, _classes: classes });
      }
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

    if (t.closest('#pwf-save-setup')) {
      await saveWorkflow('setup');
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
    if (t.name === 'pwf-kind') { W.kind = t.value === 'frame' ? 'frame' : 'video'; W.kindManual = true; return; }
    if (t.id === 'pwf-cap') { W.capability = t.value; W.capabilityTouched = true; return; }
    if (t.id === 'pwf-frame-mode') { W.frameMode = ['h3_grid', 'ltx_grid', 'fps_grid', 'literal'].includes(t.value) ? t.value : 'literal'; return; }
    if (t.id === 'pwf-ref-style') { W.refTokenStyle = ['at_typed', 'picture_n', 'none'].includes(t.value) ? t.value : 'at_typed'; return; }
    if (t.id === 'pwf-all-prompts') {
      const list = asArray(W.bindings && W.bindings.prompt_nodes);
      const primIdx = Math.max(0, list.findIndex(p => p.is_primary));
      list.forEach((p, i) => { p.bound = t.checked ? true : i === primIdx; });
      ov.body.querySelectorAll('[data-pwf-pb]').forEach((cb, i) => { if (list[i]) cb.checked = list[i].bound; });
      t.checked = t.checked || list.every(p => p.bound !== false);
      return;
    }
    if (t.dataset && t.dataset.pwfPrimaryP !== undefined) {
      const i = Number(t.dataset.pwfPrimaryP);
      const list = asArray(W.bindings && W.bindings.prompt_nodes);
      list.forEach((p, j) => { p.is_primary = j === i; });
      if (list[i]) list[i].bound = true;
      renderWizard();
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
        const arrKey = String(t.dataset.pwfSlotB);
        const tok = t.getAttribute('data-token') || '';
        const item = asArray(W.bindings && W.bindings[arrKey]).find(s => s && String(s.token || '') === tok);
        if (item) item.bound = !!t.checked;
        if (arrKey === 'image_slots') renderWizard();
        return;
      }
      if (t.dataset.pwfSlotR !== undefined) {
        const arrKey = String(t.dataset.pwfSlotR);
        const tok = t.getAttribute('data-token') || '';
        const item = asArray(W.bindings && W.bindings[arrKey]).find(s => s && String(s.token || '') === tok);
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
      ov.body.querySelectorAll('#pwf-save, #pwf-save-setup').forEach(sb => {
        sb.disabled = W.saving || (needAckRequired() && !W.ackUnknown);
      });
      return;
    }
    if (t.dataset && t.dataset.epField !== undefined && t.dataset.epI !== undefined) {
      applyExtraFieldInput(t);
      return;
    }
    if (t.dataset && t.dataset.packClasses !== undefined) { renderWizard(); return; }
  });

  function applyExtraFieldInput(t) {
    const i = Number(t.dataset.epI);
    const ep = W.extraParams[i];
    if (!ep) return;
    const field = t.dataset.epField;
    if (field === 'min' || field === 'max') {
      ep[field] = t.value === '' ? 0 : Number(t.value);
      ep[field === 'min' ? 'has_min' : 'has_max'] = t.value !== '';
    } else if (field === 'bool_default') {
      ep.default_raw_json = t.value === 'true' ? 'true' : 'false';
    } else if (field === 'num_default') {
      ep.default_raw_json = JSON.stringify(t.value === '' ? 0 : Number(t.value));
    } else if (field === 'default_text') {
      ep.default_raw_json = JSON.stringify(t.value);
    } else if (field === 'options_text') {
      ep.options_json = JSON.stringify(t.value.split(',').map(s => s.trim()).filter(Boolean));
    } else {
      ep[field] = t.value;
    }
    if (field === 'token') {
      const bad = !isValidExtraToken(t.value) || RESERVED_TOKENS.has(t.value) || !isTokenUniqueOk(t.value, i);
      t.classList.toggle('pwf-input-err', bad);
    }
  }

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
    if (t.dataset && t.dataset.packClasses !== undefined) {
      const p = W.customPacks[Number(t.dataset.packClasses)];
      if (p) p._classes = t.value.split(',').map(s => s.trim()).filter(Boolean);
      ov.body.querySelectorAll('#pwf-save, #pwf-save-setup').forEach(sb => {
        sb.disabled = W.saving || (needAckRequired() && !W.ackUnknown);
      });
      return;
    }
    if (t.dataset && t.dataset.pwfSlotLabel !== undefined) {
      const arrKey = t.dataset.slotArr || 'image_slots';
      const item = asArray(W.bindings && W.bindings[arrKey]).find(s => s && String(s.token || '') === String(t.dataset.pwfSlotLabel));
      if (item) item.label = t.value;
      return;
    }
    if (t.id === 'pwf-pack-commit') {
      const hint = ov.body.querySelector('#pwf-pack-hint');
      if (hint) hint.textContent = validGitCommitOrRef(t.value.trim()) ? 'Commit/ref looks valid (or leave blank for default branch).' : 'Invalid commit/ref: use hex SHA or branch/tag without spaces or "..".';
      return;
    }
    if (t.dataset && t.dataset.epField !== undefined && t.dataset.epI !== undefined) {
      applyExtraFieldInput(t);
    }
  });

  renderWizard();

  if (preGraph.trim()) {
    // Auto-analyze prefilled graph (e.g. from caller passing graph JSON or file text)
    runAnalyze(true);
  }

  return { root: ov.root, body: ov.body, close: ov.close, state: W, analyze: runAnalyze };
}


async function useWorkflowInGenerator(row, opts = {}, ov = null) {
  const modelId = 'podwf_' + row.id;
  if (typeof opts.beforeUse === 'function') { try { opts.beforeUse(); } catch {} }
  if (typeof opts.onUseWorkflow === 'function') {
    try { if (ov) ov.close('launched'); await opts.onUseWorkflow(row); return; }
    catch (e) { toast(e.message || 'Could not open generator', true); return; }
  }
  try {
    await refreshModels();
    if (window.__appActions && typeof window.__appActions.switchTab === 'function' && S.tab !== 'canvas' && !S.designBoardCtx) {
    }
    if (window.__appActions && typeof window.__appActions.switchTab === 'function' && S.tab !== 'canvas' && !S.designBoardCtx) {
      await window.__appActions.switchTab('canvas');
    }
    if (row.kind === 'video') {
      const ph = await api('/api/v1/generations/placeholder', 'POST', {
        project_id: S.projectId || '', kind: 'video', model: modelId, provider: 'runpod_pod',
        title: row.name || 'Workflow video', prompt: '', duration_s: 5, generate_audio: true, shot_id: '',
      });
      window.dispatchEvent(new CustomEvent('flick:refresh-canvas'));
      window.dispatchEvent(new CustomEvent('flick:locate-node', { detail: { nodeId: ph.node_id } }));
      const { CV } = await import('./cv_util.js');
      if (CV.hooks && CV.hooks.loadCanvasData) await CV.hooks.loadCanvasData({ quiet: true });
      const m = await import('./cv_video_panel.js');
      await m.openVideoPanelForNode(ph.node_id, { gen: ph.gen || undefined, genId: ph.gen_id || '' });
      if (ov) ov.close('launched');
      toast('Video workflow selected in generator — review prompt/refs and click Generate');
    } else {
      const { createImagePlaceholder } = await import('./cv_imgactions.js');
      const out = await createImagePlaceholder({ model: modelId, title: row.name || 'Workflow image' });
      if (ov) ov.close('launched');
      const m = await import('./cv_imgpanel.js');
      m.openImagePanel({ nodeId: out.node_id, model: modelId });
      toast('Workflow model selected in Image generator — review prompt/refs and click Run');
    }
  } catch (e) {
    toast((e && e.message) || 'Could not open generator with this workflow', true, 6000);
  }
}

export function openWorkflowSetupModal(opts = {}) {
  const row = opts.workflow || null;
  if (!row || !row.id) { toast('Save workflow first before setting it up on a pod', true); return null; }
  const suZ = opts.zIndex || 1190;
  const SU = {
    out: null, error: '', busy: false, actionBusy: false, timer: null, closed: false,
    confirmName: '', showPicker: false, pods: [], podsLoading: false,
  };
  const ov = openOverlay({
    title: `Setup on pod · ${row.name || row.id}`,
    subtitle: `podwf_${row.id} · auto volume, Flick helper, node packs & model downloads`,
    zIndex: suZ,
    width: 'min(860px, 95vw)',
    closeOnBackdrop: false,
    onClose: () => { SU.closed = true; if (SU.timer) clearTimeout(SU.timer); },
  });

  function stageFlags() {
    const st = (SU.out && SU.out.state) || '';
    const volDone = ['helper_setup', 'preparing', 'ready'].includes(st) || (st === 'pod_stopped' && !!(SU.out && SU.out.mount_path));
    const helpDone = ['preparing', 'ready'].includes(st);
    return { volDone, helpDone, modelsDone: st === 'ready' };
  }

  function pickerHtml() {
    const optsHtml = SU.pods.map(p => {
      const id = String(p.id || '');
      const label = `${p.name || id} · ${p.gpu_id || ''} · ${p.status || ''} · ${p.data_center || ''}`;
      return `<option value="${esc(id)}">${esc(label)}</option>`;
    }).join('');
    return `<div class="pc-card" style="margin-top:10px;background:#f8fafc">
      <div class="pc-between" style="margin-bottom:6px"><b>Select a manual pod from your RunPod account</b><button type="button" class="pc-btn sm" data-su-load-pods ${SU.podsLoading ? 'disabled' : ''}>${SU.podsLoading ? 'Fetching…' : 'Refresh list'}</button></div>
      ${SU.pods.length ? `<div class="pc-row" style="flex-wrap:nowrap"><select class="pc-sel" id="su-pod-select" style="flex:1">${optsHtml}</select><button type="button" class="pc-btn primary" data-su-select-pod>Select pod</button></div>` : `<div class="pc-muted">${SU.podsLoading ? 'Loading account pods…' : 'Click Refresh list to fetch your RunPod pods.'}</div>`}
    </div>`;
  }

  function statePanelHtml() {
    const o = SU.out;
    if (!o) return `<div class="pc-note">Checking pod, network volume and workflow requirements…</div>`;
    const st = o.state || 'idle';
    const pct = Math.max(0, Math.min(100, Number(o.percent) || 0));
    if (st === 'no_pod_selected') {
      return `<div class="pc-note warn"><b>No pod selected yet.</b> ${esc(o.detail || '')}</div>${pickerHtml()}`;
    }
    if (st === 'need_mount_confirm') {
      const wrongName = SU.confirmName && SU.confirmName !== (o.pod_name || '');
      return `<div class="pc-card" style="border-color:#f2c98a;background:#fffbeb">
        <div style="font-weight:700;margin-bottom:6px">Confirm volume &amp; port attachment (container reset)</div>
        <div class="pc-muted" style="margin-bottom:10px">${esc(o.detail || '')}</div>
        <label class="pc-lbl">Type exact pod name to confirm: <code>${esc(o.pod_name || '')}</code></label>
        <div class="pc-row" style="flex-wrap:nowrap">
          <input class="pc-inp" id="su-mount-name" style="flex:1" value="${esc(SU.confirmName)}" placeholder="Exact pod name" />
          <button type="button" class="pc-btn primary" data-su-confirm-mount ${SU.busy ? 'disabled' : ''}>Confirm &amp; attach</button>
        </div>
        ${wrongName ? '<div class="pc-note err" style="margin-top:6px">Entered name does not match pod name above.</div>' : ''}
      </div>`;
    }
    if (st === 'pod_stopped') {
      return `<div class="pc-card" style="border-color:#c7d7fe;background:#f5f8ff">
        <div style="font-weight:700;margin-bottom:6px">Selected pod is stopped (compute billing is off)</div>
        <div class="pc-muted" style="margin-bottom:12px">${esc(o.detail || '')}</div>
        <div class="pc-row">
          <button type="button" class="pc-btn primary" data-su-start-pod ${SU.actionBusy ? 'disabled' : ''}>${SU.actionBusy ? 'Starting pod…' : 'Start selected pod'}</button>
          <span class="pc-hint">Flick never auto-starts a manual pod for you. Once started, it auto-stops compute after 10 min idle.</span>
        </div>
      </div>`;
    }
    if (st === 'volume_mounting' || st === 'helper_setup' || st === 'preparing') {
      const bd = Number(o.bytes_done) || 0, bt = Number(o.bytes_total) || 0;
      const bTxt = bd > 0 ? `<div class="pc-muted" style="margin-top:4px">Downloaded: ${sizeLabelBytes(bd)}${bt > 0 ? ' of ' + sizeLabelBytes(bt) : ''}</div>` : '';
      return `<div class="pc-card">
        <div class="pc-between"><b>${st === 'volume_mounting' ? 'Attaching network volume & restarting pod…' : (st === 'helper_setup' ? 'Setting up Flick helper on pod…' : 'Installing workflow node packs & model weights…')}</b><span class="pc-pill info">${pct}%</span></div>
        <div class="pc-prog" style="margin-top:8px"><i style="width:${pct}%"></i></div>
        <div class="pc-muted" style="margin-top:6px">${esc(o.detail || 'Working…')}</div>
        ${bTxt}
      </div>`;
    }
    if (st === 'ready') {
      const isVid = row.kind === 'video';
      return `<div class="pc-card" style="border-color:#86d9a8;background:#f2fcf6">
        <div style="font-weight:700;color:#166534;margin-bottom:6px">Workflow is ready on your pod</div>
        <div class="pc-muted" style="margin-bottom:12px">${esc(o.detail || 'Weights and node classes verified.')}</div>
        <button type="button" class="pc-btn primary" data-su-use-gen>${isVid ? 'Open in Video Generator' : 'Open in Image Generator'}</button>
        <div class="pc-hint" style="margin-top:8px">Also saved in your model dropdowns under “My ComfyUI workflows (RunPod Pod)” as <code>podwf_${esc(row.id)}</code>.</div>
      </div>`;
    }
    return `<div class="pc-note err"><b>Setup stopped:</b> ${esc(o.detail || 'Unknown setup error')}
      ${asArray(o.unresolved_models).length ? `<div style="margin-top:6px">Items: <code>${esc(asArray(o.unresolved_models).join(', '))}</code></div>` : ''}
    </div>`;
  }

  function render() {
    if (SU.closed || !ov.isOpen()) return;
    const o = SU.out || {};
    const st = o.state || '';
    if (st === 'no_pod_selected' && !SU.podListInit) { SU.showPicker = true; SU.podListInit = true; loadPodsList(); }
    const f = stageFlags();
    const dot = ok => `<span class="pc-pill ${ok ? 'ok' : ''}" style="font-size:11px">${ok ? '✓' : '…'}</span>`;
    const podTxt = o.pod_name ? `${o.pod_name} (${o.pod_id || ''})` : (o.pod_id || 'No pod selected');
    ov.body.innerHTML = `
      <div class="pc-card">
        <div class="pc-between">
          <div><b style="font-size:14px">${esc(row.name || row.id)}</b><div class="pc-muted" style="font-size:11.5px">Model ID: <code>podwf_${esc(row.id)}</code> · ${row.kind === 'video' ? 'Video' : 'Image'} workflow</div></div>
          <button type="button" class="pc-btn sm" data-su-toggle-picker>${SU.showPicker ? 'Hide pod picker' : 'Choose / change pod'}</button>
        </div>
        <div class="pc-row" style="margin-top:8px;font-size:12px;gap:14px">
          <span>Pod: <b>${esc(podTxt)}</b></span>
          ${o.volume_id ? `<span>Volume: <code>${esc(o.volume_id)}</code> (${esc(o.volume_data_center || '')}) ${o.volume_created ? '<span class="pc-pill ok">Newly created</span>' : ''}</span>` : ''}
        </div>
      </div>
      ${SU.showPicker ? pickerHtml() : ''}
      <div class="pc-card" style="margin-top:10px;padding:8px 12px">
        <div class="pc-row" style="gap:12px;flex-wrap:wrap;font-size:12px">
          <span>${dot(f.volDone)} 1. Volume</span>
          <span>${dot(f.helpDone)} 2. Flick helper</span>
          <span>${dot(f.modelsDone)} 3. Packs &amp; models</span>
          <span>${dot(st === 'ready')} 4. Ready in generator</span></div>
      </div>
      <div style="margin-top:10px">${statePanelHtml()}</div>
      ${st === 'error' ? `<div class="mt" style="margin-top:10px;display:flex;gap:8px"><button type="button" class="pc-btn primary" data-su-refresh>Retry setup</button><button type="button" class="pc-btn" data-su-open-lib>Open Resolve models / Library</button></div>` : ''}
      <div class="pc-row" style="margin-top:10px;border-top:1px solid #eef0f3;padding-top:10px">
        <button type="button" class="pc-btn sm" data-su-open-pod>Open Pod &amp; Pod Studio</button>
        <button type="button" class="pc-btn sm" data-su-refresh ${SU.busy || SU.actionBusy ? 'disabled' : ''}>${SU.busy ? 'Checking…' : 'Refresh status'}</button>
        <button type="button" class="pc-btn sm" data-su-close style="margin-left:auto">Close</button>
      </div>`;
  }

  async function tick() {
    if (SU.closed || SU.busy) return;
    SU.busy = true;
    try {
      const res = await jfetch(`/api/v1/pod/workflows/${encodeURIComponent(row.id)}/setup`, {
        confirm_mount: !!SU.confirmName,
        confirm_pod_name: SU.confirmName,
      }, 'POST');
      SU.out = res || { state: 'error', detail: 'Empty response from setup' };
      if (SU.out.state !== 'need_mount_confirm') SU.confirmName = SU.confirmName && ['volume_mounting', 'helper_setup', 'preparing', 'ready'].includes(SU.out.state) ? SU.confirmName : '';
    } catch (e) {
      SU.out = { state: 'error', detail: (e && e.message) || 'Setup request failed', unresolved_models: [] };
    } finally {
      SU.busy = false;
    }
    const ae = document.activeElement;
    const typing = ae && ov.body.contains(ae) && ['INPUT', 'TEXTAREA', 'SELECT'].includes(ae.tagName);
    if (!typing) render();
    const st = (SU.out && SU.out.state) || '';
    if (SU.closed) return;
    if (['volume_mounting', 'helper_setup', 'preparing'].includes(st)) {
      SU.timer = setTimeout(tick, 2500);
    } else if (st === 'pod_stopped') {
      SU.timer = setTimeout(tick, 5000);
    }
  }

  async function loadPodsList() {
    if (SU.podsLoading || SU.closed) return;
    SU.podsLoading = true;
    try {
      const r = await jfetch('/api/v1/runpod-pod/pods', null, 'GET');
      SU.pods = asArray(r && r.items);
    } catch (e) { toast(e.message || 'Could not list RunPod pods', true, 5000); }
    SU.podsLoading = false;
    if (!SU.closed) render();
  }

  ov.root.addEventListener('click', async (e) => {
    const t = e.target;
    if (!t || !t.closest) return;
    if (t.closest('[data-su-close]')) { ov.close('closed'); return; }
    if (t.closest('[data-su-refresh]')) { if (SU.timer) clearTimeout(SU.timer); tick(); return; }
    if (t.closest('[data-su-toggle-picker]')) { SU.showPicker = !SU.showPicker; render(); if (SU.showPicker) loadPodsList(); return; }
    if (t.closest('[data-su-load-pods]')) { loadPodsList(); return; }
    if (t.closest('[data-su-open-pod]')) {
      try {
        const m = await import('./pod_studio.js');
        m.openPodStudio({ tab: 'select', zIndex: suZ + 60 });
      } catch (err) { toast(err.message || 'Could not open Pod Studio', true); }
      return;
    }
    if (t.closest('[data-su-confirm-mount]')) {
      const inp = ov.body.querySelector('#su-mount-name');
      SU.confirmName = ((inp && inp.value) || '').trim();
      if (!SU.confirmName) { toast('Type the exact pod name to confirm container reset', true); return; }
      if (SU.timer) clearTimeout(SU.timer);
      tick();
      return;
    }
    if (t.closest('[data-su-start-pod]')) {
      SU.actionBusy = true;
      render();
      try {
        await jfetch('/api/v1/runpod-pod/wake', { allow_manual_start: true, pod_id: (SU.out && SU.out.pod_id) || '' });
        toast('Start sent to RunPod — pod and helper setup will continue automatically');
      } catch (err) { toast(err.message || 'Could not start pod', true, 6000); }
      SU.actionBusy = false;
      render();
      if (SU.timer) clearTimeout(SU.timer);
      tick();
      return;
    }
    if (t.closest('[data-su-select-pod]')) {
      const sel = ov.body.querySelector('#su-pod-select');
      const pid = ((sel && sel.value) || '').trim();
      if (!pid) return;
      try {
        await jfetch('/api/v1/runpod-pod/select', { pod_id: pid }, 'POST');
      } catch (err) {
        if (err && err.code === 'reset_confirmation_required' || (err && err.status === 409)) {
          const p = SU.pods.find(x => String(x.id) === String(pid)) || {};
          const ok = await confirmOverlay({
            title: `Attach volume / port 8189 to ${p.name || pid}?`,
            html: `${esc(err.message || 'Container update required')}<br/><br/><b>This resets non-volume files on ${esc(p.name || pid)}.</b>`,
            okText: 'Confirm & select pod',
          });
          if (!ok) return;
          await jfetch('/api/v1/runpod-pod/select', { pod_id: pid, confirm_reset_name: (p && p.name) || '' }, 'POST');
        } else { toast(err.message || 'Could not select pod', true, 6000); return; }
      }
      SU.out = null;
      SU.showPicker = false;
      SU.confirmName = '';
      if (SU.timer) clearTimeout(SU.timer);
      render();
      tick();
      return;
    }
    if (t.closest('[data-su-use-gen]')) {
      await useWorkflowInGenerator(row, opts, ov);
      return;
    }
    if (t.closest('[data-su-open-lib]')) {
      openWorkflowLibraryModal({ highlightId: row.id, openModelsFor: row.id, zIndex: suZ + 40 });
      return;
    }
  });

  tick();
  return { close: ov.close, root: ov.root };
}

import {
  ensurePodStyles, jfetch, patchSettings, reloadSettings, openOverlay, confirmOverlay, typedConfirmOverlay,
  sleep, sha256Hex, fmtBytes, familyLabel, esc, icon, toast, S,
} from './pod_common.js';
import { formatMoneyMicros } from './cv_image_studio.js';

export const FILE_CATEGORIES = [
  { label: 'LoRAs', path: 'models/loras', hint: 'Uploads appear in the LoRA library and generation LoRA stack picker after tagging.' },
  { label: 'Diffusion / UNET', path: 'models/diffusion_models', hint: 'UNET / diffusion weights for custom workflows on the pod.' },
  { label: 'Checkpoints', path: 'models/checkpoints', hint: 'Standard CheckpointLoaderSimple models (used by custom workflows), not loaded by H3 UNETLoader graphs.' },
  { label: 'Text encoders', path: 'models/text_encoders', hint: 'Mapped to text_encoders and clip in ComfyUI extra_model_paths.yaml.' },
  { label: 'VAE', path: 'models/vae', hint: 'VAE weights for custom workflows.' },
  { label: 'Latent upscalers', path: 'models/latent_upscale_models', hint: 'Latent-space upscaler models (e.g. LTX latent upsampler).' },
  { label: 'Image upscalers', path: 'models/upscale_models', hint: 'Pixel-space image upscaler models.' },
  { label: 'ControlNet', path: 'models/controlnet', hint: 'ControlNet weights for custom workflows.' },
  { label: 'CLIP Vision', path: 'models/clip_vision', hint: 'CLIP Vision encoders for custom workflows.' },
];

const uploadTasks = new Map();
const mountedBrowsers = new Set();
const queueListeners = new Set();
let serverUploadRows = [];
let chipEl = null;
let chipBound = false;

function isLoraDir(dir) {
  const p = String(dir || '').replace(/\/+$/, '');
  return p === 'models/loras' || p.startsWith('models/loras/');
}

function notifyQueue() {
  for (const fn of Array.from(queueListeners)) {
    try { fn(); } catch {}
  }
  syncUploadChip();
}

function activeTaskCount() {
  let n = 0;
  for (const t of uploadTasks.values()) {
    if (['queued', 'uploading', 'paused', 'completing'].includes(t.status)) n++;
  }
  return n;
}

function syncUploadChip() {
  if (typeof document === 'undefined') return;
  const n = activeTaskCount();
  const openBrowser = document.querySelector('.pf-browser-overlay');
  if (!n || openBrowser) {
    if (chipEl) { chipEl.remove(); chipEl = null; }
    return;
  }
  if (!chipEl) {
    chipEl = document.createElement('div');
    chipEl.id = 'pf-upload-chip';
    chipEl.title = 'Open Network Volume File Browser';
    chipEl.onclick = () => { openPodFilesBrowser({ initialPath: 'models/loras' }); };
    document.body.appendChild(chipEl);
    if (!chipBound) {
      chipBound = true;
      window.addEventListener('flick:open-uploads', () => openPodFilesBrowser());
    }
  }
  let pctSum = 0, cnt = 0;
  for (const t of uploadTasks.values()) {
    if (['queued', 'uploading', 'paused', 'completing'].includes(t.status)) {
      cnt++;
      pctSum += t.sizeBytes > 0 ? Math.min(100, (t.bytesUploaded || t.bytesStaged || 0) / t.sizeBytes * 100) : 0;
    }
  }
  const pct = cnt ? Math.round(pctSum / cnt) : 0;
  chipEl.innerHTML = `<div class="pc-between"><b>Volume uploads · ${n} active</b><span>${pct}%</span></div><div class="pc-prog"><i style="width:${pct}%"></i></div><div class="pc-hint">Click to view queue · uploads continue while closed</div>`;
}

export function mountS3Card(container, opts = {}) {
  let dead = false;
  let testing = false;
  let statusMsg = '';
  let statusErr = false;

  async function render() {
    if (dead || !container.isConnected) return;
    let st = S.settings || {};
    try { st = await reloadSettings(); } catch {}
    if (dead || !container.isConnected) return;
    const hasKeys = !!(st.has_runpod_s3_access && st.has_runpod_s3_secret);
    container.innerHTML = `
      <div class="pc-card" style="margin-bottom:${opts.compact ? '0' : '12px'}">
        <div class="pc-card-title">
          <span>RunPod S3 API keys (browse &amp; upload with pod OFF)</span>
          ${hasKeys ? `<span class="pc-pill ok">S3 configured${st.runpod_s3_access_hint ? ' · ' + esc(st.runpod_s3_access_hint) : ''}</span>` : '<span class="pc-pill warn">S3 keys not set</span>'}
        </div>
        <div class="pc-muted">
          RunPod S3 API keys let the file browser and uploads read/write your shared network volume directly while the pod is stopped ($0 GPU compute). This key is <strong>separate</strong> from your RunPod API key. Team accounts require Admin permission on the key.
          <div style="margin-top:4px"><a href="https://console.runpod.io/user/credentials" target="_blank" rel="noopener" style="color:#1d5bb8">Open RunPod Settings → Credentials → S3 API keys ↗</a> (create key → copy Access key <code>user_…</code> and Secret <code>rps_…</code>, shown once).</div>
        </div>
        <div class="pc-grid2" style="margin-top:8px">
          <div>
            <label class="pc-lbl">Access key (user_…)</label>
            <input type="password" class="pc-inp" style="width:100%" data-s3-acc placeholder="${esc(st.has_runpod_s3_access ? (st.runpod_s3_access_hint || 'Saved — leave blank to keep') : 'user_…')}" autocomplete="off" />
          </div>
          <div>
            <label class="pc-lbl">Secret key (rps_…)</label>
            <input type="password" class="pc-inp" style="width:100%" data-s3-sec placeholder="${st.has_runpod_s3_secret ? 'Saved — leave blank to keep' : 'rps_…'}" autocomplete="off" />
          </div>
        </div>
        <div class="pc-row" style="margin-top:10px">
          <button type="button" class="pc-btn primary" data-s3-save>Save S3 keys</button>
          <button type="button" class="pc-btn" data-s3-test ${testing ? 'disabled' : ''}>${testing ? 'Testing…' : 'Test S3 connection'}</button>
          ${hasKeys ? '<button type="button" class="pc-btn danger" data-s3-clear>Clear S3 keys</button>' : ''}
          ${opts.extraHtml || ''}
        </div>
        ${statusMsg ? `<div class="pc-note ${statusErr ? 'err' : 'ok'}" style="margin-bottom:0">${esc(statusMsg)}</div>` : ''}
      </div>`;

    container.querySelector('[data-s3-save]').onclick = async () => {
      const acc = container.querySelector('[data-s3-acc]').value.trim();
      const sec = container.querySelector('[data-s3-sec]').value.trim();
      const body = {};
      if (acc) body.runpod_s3_access_key = acc;
      if (sec) body.runpod_s3_secret_key = sec;
      if (!acc && !sec) { toast('Enter an Access key and/or Secret key to save (or use Test)', true); return; }
      try {
        await patchSettings(body);
        statusErr = false;
        statusMsg = 'S3 keys saved to local studio Settings.';
        toast('RunPod S3 keys saved');
        await render();
        if (opts.onChange) opts.onChange();
      } catch (e) {
        toast(e.message || 'Could not save S3 keys', true, 5200);
      }
    };
    container.querySelector('[data-s3-test]').onclick = async () => {
      testing = true;
      statusMsg = '';
      await render();
      try {
        const r = await jfetch('/api/v1/runpod-pod/volume', { action: 's3_test' });
        testing = false;
        statusErr = !r.s3_ok && !r.ok;
        statusMsg = r.s3_ok ? 'S3 connection OK — ListObjects/HeadBucket succeeded on your shared volume. You can now browse & upload with the pod off.' : (r.message || 'S3 test returned without confirmation');
        toast(statusMsg, statusErr);
      } catch (e) {
        testing = false;
        statusErr = true;
        statusMsg = e.message || 'S3 connection failed';
      }
      await render();
    };
    const clearBtn = container.querySelector('[data-s3-clear]');
    if (clearBtn) clearBtn.onclick = async () => {
      const ok = await confirmOverlay({
        title: 'Clear RunPod S3 keys?',
        html: 'Removes the stored S3 Access and Secret keys from Flick Settings. Your files on the RunPod network volume are not deleted.',
        okText: 'Clear S3 keys',
        danger: true,
      });
      if (!ok) return;
      try {
        await patchSettings({ clear_runpod_s3_keys: true });
        statusErr = false;
        statusMsg = 'S3 keys cleared.';
        toast('S3 keys cleared');
        await render();
        if (opts.onChange) opts.onChange();
      } catch (e) { toast(e.message || 'Could not clear S3 keys', true); }
    };
  }
  render();
  return { refresh: render, destroy: () => { dead = true; } };
}

function baseName(p) {
  const parts = String(p || '').split('/');
  return parts[parts.length - 1] || p || '';
}

function fmtModified(iso) {
  if (!iso) return '';
  try {
    const d = new Date(iso);
    if (!Number.isNaN(d.getTime())) return d.toLocaleString();
  } catch {}
  return String(iso).slice(0, 19).replace('T', ' ');
}

export function mountFileBrowser(container, opts = {}) {
  ensurePodStyles();
  const B = {
    path: opts.initialPath || opts.path || 'models/loras',
    transport: opts.transport || 'auto',
    transportPref: opts.transportPref || 'auto',
    loraFamily: opts.loraFamily || 'auto',
    showAll: false,
    q: '',
    data: null,
    error: null,
    loading: false,
    showS3: false,
    showQueue: true,
    dead: false,
    zIndex: opts.zIndex || 1000,
    listSeq: 0,
  };
  let s3Mounted = null;

  const loadS3Inline = async () => {
    if (s3Mounted) { s3Mounted.destroy(); s3Mounted = null; }
  };

  async function loadList(keepScroll = false) {
    if (B.dead || !container.isConnected) return;
    B.loading = true;
    B.error = null;
    const seq = ++B.listSeq;
    const prevScroll = keepScroll ? container.scrollTop : 0;
    try {
      const q = `?path=${encodeURIComponent(B.path)}&transport=${encodeURIComponent(B.transport)}&show_all=${B.showAll ? 'true' : 'false'}`;
      const data = await jfetch('/api/v1/runpod-pod/files' + q, null, 'GET');
      if (B.dead || seq !== B.listSeq) return;
      B.data = data;
      B.loading = false;
      if (data && data.transport && data.transport !== B.transport && B.transport === 'auto') {
        B.resolvedTransport = data.transport;
      } else if (B.transport !== 'auto') {
        B.resolvedTransport = B.transport;
      } else {
        B.resolvedTransport = data ? data.transport : '';
      }
    } catch (e) {
      if (B.dead || seq !== B.listSeq) return;
      B.loading = false;
      B.data = null;
      B.error = e;
    }
    render();
    if (keepScroll) container.scrollTop = prevScroll;
  }

  async function restoreServerUploads() {
    try {
      const res = await jfetch('/api/v1/runpod-pod/files/upload-status', null, 'GET');
      serverUploadRows = (res && Array.isArray(res.items)) ? res.items : [];
      notifyQueue();
    } catch {}
  }

  function crumbsHtml() {
    const parts = B.path.split('/').filter(Boolean);
    let acc = '';
    const btns = parts.map((p, i) => {
      acc = acc ? acc + '/' + p : p;
      const full = acc;
      return `<button type="button" data-pf-crumb="${esc(full)}">${esc(p)}</button>`;
    }).join('<span>/</span>');
    return `<div class="pf-crumb"><button type="button" data-pf-crumb="">Volume root</button><span>/</span>${btns}</div>`;
  }

  function transportBadgeHtml() {
    const t = B.resolvedTransport || (B.data && B.data.transport) || B.transport;
    const rateTxt = formatMoneyMicros(Number(S.podHourlyRateMicros) || 1090000);
    if (t === 'gate') return `<span class="pc-pill ok">Via pod gate (pod running · ${esc(rateTxt)}/hr GPU active)</span>`;
    if (t === 's3') return `<span class="pc-pill info">Via RunPod S3 (pod off · $0 GPU compute)</span>`;
    return `<span class="pc-pill">Transport: ${esc(B.transport)}</span>`;
  }

  function queueHtml() {
    const local = Array.from(uploadTasks.values()).slice().reverse();
    const localIds = new Set(local.map(t => t.uploadId).filter(Boolean));
    const remoteOnly = serverUploadRows.filter(r => r.upload_id && !localIds.has(r.upload_id));
    if (!local.length && !remoteOnly.length) {
      return '<div class="pc-muted" style="padding:10px 2px">No uploads in queue. Choose <code>.safetensors</code> files or drop them onto the file list.</div>';
    }
    const rows = local.map(t => {
      const stgPct = t.sizeBytes > 0 ? Math.min(100, (t.bytesStaged || 0) / t.sizeBytes * 100) : 0;
      const uplPct = t.sizeBytes > 0 ? Math.min(100, (t.bytesUploaded || 0) / t.sizeBytes * 100) : 0;
      const speed = t.speedBps > 0 ? (t.speedBps / 1048576).toFixed(1) + ' MB/s' : '';
      const remBytes = Math.max(0, (t.sizeBytes || 0) - (t.bytesStaged || 0));
      const eta = t.speedBps > 0 && t.status === 'uploading' ? Math.round(remBytes / t.speedBps) + 's left' : '';
      const famChip = t.isLora ? `<span class="pc-pill info">${esc(familyLabel(t.family === 'auto' ? '' : t.family, true) || 'Auto LoRA')}</span>` : '';
      const statusLine = t.status === 'done'
        ? `<span class="pc-pill ok">Uploaded to network volume</span>`
        : t.status === 'error'
          ? `<span class="pc-pill err">Error</span> <span style="color:#b42318">${esc(t.error || 'Upload failed')}</span>`
          : t.status === 'aborted'
            ? `<span class="pc-pill">Cancelled</span>`
            : t.status === 'completing'
              ? `<span class="pc-pill info">Finalizing on volume…</span>`
              : t.status === 'paused'
                ? `<span class="pc-pill warn">Paused</span>`
                : `<span class="pc-pill info">${esc(t.transportUsed === 's3' ? 'S3 multipart' : (t.transportUsed === 'gate' ? 'Pod gate' : 'Uploading'))}</span>`;
      const controls = [];
      if (t.status === 'uploading') controls.push(`<button type="button" class="pc-btn sm" data-pf-pause="${esc(t.id)}">Pause</button>`);
      if (t.status === 'paused') controls.push(`<button type="button" class="pc-btn sm primary" data-pf-resume="${esc(t.id)}">Resume</button>`);
      if (t.status === 'error') controls.push(`<button type="button" class="pc-btn sm primary" data-pf-retry="${esc(t.id)}">Retry / resume</button>`);
      if (['queued', 'uploading', 'paused', 'completing'].includes(t.status)) controls.push(`<button type="button" class="pc-btn sm danger" data-pf-cancel="${esc(t.id)}">Cancel</button>`);
      if (t.status === 'done') {
        controls.push(`<button type="button" class="pc-btn sm" data-pf-dismiss="${esc(t.id)}">Dismiss</button>`);
      }
      return `<div class="pf-upload-row">
        <div class="pc-between">
          <div style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap"><b>${esc(t.fileName)}</b> <span class="pc-muted">→ ${esc(t.targetRelpath || t.targetDir)}</span> ${famChip}</div>
          <span class="pc-muted">${esc(fmtBytes(t.sizeBytes))}</span>
        </div>
        <div style="margin-top:5px;font-size:11px;color:#475467">
          Uploading to Flick… ${stgPct.toFixed(1)}% · Writing to network volume… ${uplPct.toFixed(1)}% ${speed ? ' · ' + speed : ''} ${eta ? ' · ' + eta : ''}
        </div>
        <div class="pc-prog"><i style="width:${stgPct}%"></i></div>
        <div class="pc-between" style="margin-top:6px">
          <div>${statusLine}</div>
          <div class="pc-row">${controls.join('')}</div>
        </div>
      </div>`;
    });
    for (const r of remoteOnly) {
      if (['done', 'aborted'].includes(r.status)) continue;
      const pct = r.size_bytes > 0 ? Math.min(100, (Number(r.bytes_uploaded || 0) || Number(r.bytes_staged || 0)) / r.size_bytes * 100) : 0;
      rows.push(`<div class="pf-upload-row">
        <div class="pc-between"><b>${esc(r.file_name)}</b><span class="pc-pill ${r.status === 'error' ? 'err' : 'info'}">${esc(r.status)}</span></div>
        <div class="pc-hint">${esc(r.target_relpath)} · ${pct.toFixed(1)}% (server session — keep original browser open to send remaining chunks)</div>
        <div class="pc-prog"><i style="width:${pct}%"></i></div>
        ${r.status === 'error' && r.error ? `<div class="pc-hint" style="color:#b42318">${esc(r.error)}</div>` : ''}
        <div class="pc-row" style="justify-content:flex-end;margin-top:4px"><button type="button" class="pc-btn sm danger" data-pf-abort-remote="${esc(r.upload_id)}">Abort session</button></div>
      </div>`);
    }
    return rows.join('');
  }

  function rowsHtml() {
    const entries = (B.data && Array.isArray(B.data.entries)) ? B.data.entries : [];
    const q = B.q.trim().toLowerCase();
    const filtered = entries.filter(e => !q || String(e.name || '').toLowerCase().includes(q));
    if (!filtered.length) {
      return `<tr><td colspan="5" style="text-align:center;padding:26px;color:#667085">${B.loading ? 'Loading folder…' : (q ? 'No files match this search in the current folder.' : 'This folder is empty or does not exist yet.')}</td></tr>`;
    }
    return filtered.map(e => {
      const isLoraFile = !e.is_dir && String(e.rel_path || '').startsWith('models/loras/') && String(e.name || '').endsWith('.safetensors');
      const loaderRel = String(e.rel_path || '').replace(/^models\//, '');
      const famChip = e.is_dir ? '' : (e.lora_family
        ? `<span class="pc-pill info">${esc(familyLabel(e.lora_family, true))}</span>`
        : (isLoraFile && !e.lora_id ? '<span class="pc-pill warn">Untagged LoRA</span>' : ''));
      const loraState = e.lora_status === 'ready' ? '<span class="pc-pill ok">In LoRA library</span>' : (e.lora_status ? `<span class="pc-pill">${esc(e.lora_status)}</span>` : '');
      const nameCell = e.is_dir
        ? `<button type="button" class="pc-btn sm" data-pf-open="${esc(e.rel_path)}" style="font-weight:600">${icon('folder', 14)} ${esc(e.name)}</button>`
        : `<span style="display:inline-flex;align-items:center;gap:6px">${icon('layers', 14)} <span style="word-break:break-all">${esc(e.name)}</span></span>`;
      const actions = [];
      if (isLoraFile) {
        actions.push(`<button type="button" class="pc-btn sm teal" data-pf-tag="${esc(e.rel_path)}">${e.lora_id ? 'Tag / retag' : 'Import / Tag'}</button>`);
      }
      if (!e.is_dir) {
        actions.push(`<button type="button" class="pc-btn sm" data-pf-dl="${esc(e.rel_path)}" data-name="${esc(e.name)}">Download</button>`);
        if (!e.is_core_model) {
          actions.push(`<button type="button" class="pc-btn sm" data-pf-copy="${esc(loaderRel)}" title="Copy ComfyUI loader-relative name">Copy name</button>`);
        }
      }
      if (e.is_dir || !e.is_core_model) {
        actions.push(`<button type="button" class="pc-btn sm danger" data-pf-del="${esc(e.rel_path)}" data-name="${esc(e.name)}" data-dir="${e.is_dir ? '1' : '0'}">Delete</button>`);
      }
      return `<tr>
        <td>${nameCell} <div style="margin-top:3px;display:flex;gap:4px;flex-wrap:wrap">${e.is_core_model ? '<span class="pc-pill">Core model</span>' : ''}${famChip}${loraState}</div></td>
        <td style="white-space:nowrap">${e.is_dir ? '—' : esc(fmtBytes(e.size_bytes))}</td>
        <td style="white-space:nowrap;color:#667085;font-size:11px">${esc(fmtModified(e.modified_iso))}</td>
        <td><span class="pc-muted" style="font-size:11px">${esc(loaderRel)}</span></td>
        <td><div class="pc-row" style="gap:4px">${actions.join('')}</div></td>
      </tr>`;
    }).join('');
  }

  function render() {
    if (B.dead || !container.isConnected) return;
    if (s3Mounted) { s3Mounted.destroy(); s3Mounted = null; }

    const vol = B.data || {};
    const freeBytes = Number(vol.free_bytes) || 0;
    const totalBytes = Number(vol.total_bytes) || (Number(vol.volume_size_gb) ? Number(vol.volume_size_gb) * 1073741824 : 0);
    const usedBytes = Math.max(0, totalBytes - freeBytes);
    const usedPct = totalBytes > 0 ? Math.min(100, usedBytes / totalBytes * 100) : 0;
    const catHint = (FILE_CATEGORIES.find(c => B.path === c.path || B.path.startsWith(c.path + '/')) || {}).hint || '';
    const gpuRateTxt = formatMoneyMicros(Number(S.podHourlyRateMicros) || 1090000);
    const st = S.settings || {};

    container.innerHTML = `
      <div style="padding:${opts.inTab ? '0' : '2px'}">
        <div class="pc-card">
          <div class="pc-between" style="margin-bottom:8px">
            ${crumbsHtml()}
            <div class="pc-row">${transportBadgeHtml()}</div>
          </div>
          ${vol.volume_name ? `<div class="pc-hint" style="margin-bottom:6px">Volume: <b>${esc(vol.volume_name)}</b>${vol.data_center ? ' · ' + esc(vol.data_center) : ''}</div>` : ''}
          ${totalBytes > 0 ? `<div class="pc-hint" style="margin-bottom:4px">Used ${(usedBytes / 1073741824).toFixed(1)} GB of ${(totalBytes / 1073741824).toFixed(1)} GB · ~${(freeBytes / 1073741824).toFixed(1)} GB free</div>
          <div class="pc-prog"><i style="width:${usedPct}%"></i></div>` : '<div class="pc-hint">Free space will be confirmed on completion (S3 mode).</div>'}
        </div>

        ${B.error ? `
          <div class="pc-note warn" style="margin-bottom:12px">
            <div style="font-weight:600;margin-bottom:4px">Could not list files via current transport (${esc(B.error.code || ('HTTP ' + (B.error.status || '')))})</div>
            <div>${esc(B.error.message || 'Volume file transport unavailable.')}</div>
            <div style="margin-top:8px" class="pc-row">
              <button type="button" class="pc-btn sm primary" data-pf-wake-pod>Start pod to browse via gate</button>
              <button type="button" class="pc-btn sm" data-pf-config-s3>Configure S3 key below</button>
              <button type="button" class="pc-btn sm" data-pf-force-trans="s3">Try S3</button>
              <button type="button" class="pc-btn sm" data-pf-force-trans="gate">Try pod gate</button>
            </div>
            <div class="pc-hint" style="margin-top:6px">Starting the pod bills GPU time (${esc(gpuRateTxt)}/hr while running). S3 browsing/uploading works with the pod OFF ($0 GPU).</div>
          </div>` : ''}

        <div class="pc-grid2" style="grid-template-columns:190px 1fr;align-items:start">
          <div class="pc-card" style="padding:8px">
            <div class="pc-hint" style="padding:2px 6px 8px;font-weight:600">Categories</div>
            ${FILE_CATEGORIES.map(c => `<button type="button" class="pc-tab ${B.path === c.path ? 'active' : ''}" data-pf-cat="${esc(c.path)}" style="width:100%;margin-bottom:2px;font-size:12px;padding:7px 8px">${esc(c.label)}</button>`).join('')}
          </div>
          <div class="pc-card pf-drop" data-pf-drop="1" style="padding:10px">
            <div class="pc-row" style="margin-bottom:8px">
              <input type="file" multiple accept=".safetensors" data-pf-file-input style="display:none" />
              <button type="button" class="pc-btn primary sm" data-pf-upload-btn>Upload files</button>
              <button type="button" class="pc-btn sm" data-pf-mkdir>New folder</button>
              <button type="button" class="pc-btn sm" data-pf-refresh>${B.loading ? 'Loading…' : 'Refresh'}</button>
              <label class="pc-muted" style="display:inline-flex;align-items:center;gap:4px;font-size:11.5px"><input type="checkbox" data-pf-show-all ${B.showAll ? 'checked' : ''} /> Show non-safetensors</label>
              <input type="text" class="pc-inp" data-pf-q placeholder="Filter name…" value="${esc(B.q)}" style="margin-left:auto;padding:4px 8px;font-size:11.5px;width:140px" />
            </div>
            <div class="pc-row" style="margin-bottom:8px;gap:10px;font-size:11.5px;color:#475467">
              <label>Transport for uploads:
                <select class="pc-sel" data-pf-tpref style="padding:3px 6px;font-size:11.5px">
                  <option value="auto" ${B.transportPref === 'auto' ? 'selected' : ''}>Automatic (S3 when pod off, gate when running)</option>
                  <option value="s3" ${B.transportPref === 's3' ? 'selected' : ''} ${!st.has_runpod_s3_access || !st.has_runpod_s3_secret ? 'disabled title="Save S3 keys below first"' : ''}>Force S3 (no GPU)</option>
                  <option value="gate" ${B.transportPref === 'gate' ? 'selected' : ''}>Via pod gate</option>
                </select>
              </label>
              ${isLoraDir(B.path) ? `<label>LoRA family tag:
                <select class="pc-sel" data-pf-family style="padding:3px 6px;font-size:11.5px">
                  <option value="auto" ${B.loraFamily === 'auto' ? 'selected' : ''}>Auto-identify (Civitai SHA-256)</option>
                  <option value="h3" ${B.loraFamily === 'h3' ? 'selected' : ''}>MiniMax H3</option>
                  <option value="h3image" ${B.loraFamily === 'h3image' ? 'selected' : ''}>MiniMax H3 Image</option>
                  <option value="ltx" ${B.loraFamily === 'ltx' ? 'selected' : ''}>LTX 2.5</option>
                </select>
              </label>` : ''}
            </div>
            ${catHint ? `<div class="pc-hint" style="margin-bottom:8px">${esc(catHint)}</div>` : ''}
            <div style="overflow-x:auto;max-height:360px;overflow-y:auto;border:1px solid #edf0f4;border-radius:8px">
              <table class="pc-table">
                <thead><tr><th>Name</th><th>Size</th><th>Modified</th><th>Loader / path</th><th>Actions</th></tr></thead>
                <tbody data-pf-rows>${rowsHtml()}</tbody>
              </table>
            </div>
            <div class="pc-hint" style="margin-top:6px">Drop <code>.safetensors</code> files anywhere in this panel to upload. Pickle formats (.ckpt/.pt) are rejected for pod safety.</div>
          </div>
        </div>

        <div class="pc-card" style="margin-top:12px;padding:0;overflow:hidden">
          <div class="pc-between" style="padding:10px 12px;cursor:pointer;background:#f6f7f9" data-pf-toggle-q>
            <b style="font-size:12.5px">Upload queue ${activeTaskCount() ? '(' + activeTaskCount() + ' active)' : ''}</b>
            <span class="pc-muted">${B.showQueue ? 'Hide ▾' : 'Show ▸'}</span>
          </div>
          ${B.showQueue ? `<div data-pf-queue-list>${queueHtml()}</div>` : ''}
        </div>

        <div class="pc-row" style="margin:10px 0">
          <button type="button" class="pc-btn sm" data-pf-s3-toggle>${B.showS3 ? 'Hide S3 API key settings' : 'S3 API keys (browse/upload with pod off)'}</button>
        </div>
        <div data-pf-s3-slot style="display:${B.showS3 ? 'block' : 'none'}"></div>
      </div>`;

    if (B.showS3) {
      const slot = container.querySelector('[data-pf-s3-slot]');
      s3Mounted = mountS3Card(slot, { compact: true, onChange: () => { restoreServerUploads(); } });
    }
    bindEvents();
  }

  function bindEvents() {
    container.querySelectorAll('[data-pf-crumb]').forEach(b => {
      b.onclick = () => { B.path = b.dataset.pfCrumb || 'models'; loadList(); };
    });
    container.querySelectorAll('[data-pf-cat]').forEach(b => {
      b.onclick = () => { B.path = b.dataset.pfCat; loadList(); };
    });
    container.querySelectorAll('[data-pf-open]').forEach(b => {
      b.onclick = () => { B.path = b.dataset.pfOpen; loadList(); };
    });
    const refreshBtn = container.querySelector('[data-pf-refresh]');
    if (refreshBtn) refreshBtn.onclick = () => { loadList(true); restoreServerUploads(); };
    const s3Toggle = container.querySelector('[data-pf-s3-toggle]');
    if (s3Toggle) s3Toggle.onclick = () => { B.showS3 = !B.showS3; render(); };
    const cfgS3 = container.querySelector('[data-pf-config-s3]');
    if (cfgS3) cfgS3.onclick = () => {
      B.showS3 = true;
      render();
      const slot = container.querySelector('[data-pf-s3-slot]');
      if (slot) slot.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    };
    container.querySelectorAll('[data-pf-force-trans]').forEach(b => {
      b.onclick = () => { B.transport = b.dataset.pfForceTrans; loadList(); };
    });
    const wakeBtn = container.querySelector('[data-pf-wake-pod]');
    if (wakeBtn) wakeBtn.onclick = async () => {
      wakeBtn.disabled = true;
      wakeBtn.textContent = 'Starting pod…';
      try {
        await jfetch('/api/v1/runpod-pod/wake', {});
        toast('Pod wake requested — GPU billing applies while running. Retry Files in a minute once Ready.', false, 6000);
        setTimeout(() => { if (!B.dead) { B.transport = 'gate'; loadList(); } }, 15000);
      } catch (e) {
        toast(e.message || 'Could not wake pod', true, 5200);
        wakeBtn.disabled = false;
        wakeBtn.textContent = 'Start pod to browse via gate';
      }
    };
    const tpSel = container.querySelector('[data-pf-tpref]');
    if (tpSel) tpSel.onchange = () => { B.transportPref = tpSel.value; };
    const famSel = container.querySelector('[data-pf-family]');
    if (famSel) famSel.onchange = () => { B.loraFamily = famSel.value; };
    const showAllCb = container.querySelector('[data-pf-show-all]');
    if (showAllCb) showAllCb.onchange = () => { B.showAll = showAllCb.checked; loadList(true); };
    const qInp = container.querySelector('[data-pf-q]');
    if (qInp) qInp.oninput = () => {
      B.q = qInp.value;
      const tb = container.querySelector('[data-pf-rows]');
      if (tb) tb.innerHTML = rowsHtml();
      bindRowButtons();
    };
    const upBtn = container.querySelector('[data-pf-upload-btn]');
    const fileInp = container.querySelector('[data-pf-file-input]');
    if (upBtn && fileInp) {
      upBtn.onclick = () => fileInp.click();
      fileInp.onchange = () => { if (fileInp.files && fileInp.files.length) startFilesUpload(Array.from(fileInp.files)); };
    }
    const mkdirBtn = container.querySelector('[data-pf-mkdir]');
    if (mkdirBtn) mkdirBtn.onclick = async () => {
      const name = await typedConfirmOverlay({
        title: 'New folder', expectedName: '', inputLabel: 'Folder name (letters, numbers, dash, underscore)',
        html: `Create a subfolder inside <code>${esc(B.path)}</code>.`, okText: 'Create folder',
      });
      if (!name) return;
      if (!/^[\w.-]+$/.test(name) || name === '.' || name === '..') { toast('Use a simple folder name (no slashes or ..)', true); return; }
      try {
        await jfetch('/api/v1/runpod-pod/files/mkdir', { path: B.path + '/' + name, transport: 'auto' });
        toast('Folder created');
        loadList(true);
      } catch (e) { toast(e.message || 'Could not create folder', true, 5200); }
    };
    const togQ = container.querySelector('[data-pf-toggle-q]');
    if (togQ) togQ.onclick = () => { B.showQueue = !B.showQueue; render(); };

    const dropEl = container.querySelector('[data-pf-drop]');
    if (dropEl) {
      dropEl.addEventListener('dragover', e => { e.preventDefault(); e.stopPropagation(); dropEl.classList.add('pf-dragover'); });
      dropEl.addEventListener('dragleave', e => { if (!dropEl.contains(e.relatedTarget)) dropEl.classList.remove('pf-dragover'); });
      dropEl.addEventListener('drop', e => {
        e.preventDefault();
        e.stopPropagation();
        dropEl.classList.remove('pf-dragover');
        const files = e.dataTransfer && e.dataTransfer.files ? Array.from(e.dataTransfer.files) : [];
        if (files.length) startFilesUpload(files);
      });
    }
    bindQueueButtons();
    bindRowButtons();
  }

  function bindRowButtons() {
    container.querySelectorAll('[data-pf-copy]').forEach(b => {
      b.onclick = async () => {
        const txt = b.dataset.pfCopy || '';
        try {
          await navigator.clipboard.writeText(txt);
          toast('Copied loader name: ' + txt, false, 2400);
        } catch {
          toast('Loader name: ' + txt, false, 4500);
        }
      };
    });
    container.querySelectorAll('[data-pf-dl]').forEach(b => {
      b.onclick = async () => {
        const rel = b.dataset.pfDl;
        const nm = b.dataset.name || baseName(rel);
        b.disabled = true;
        try {
          await downloadFile(rel, nm, pct => { if (!B.dead && b.isConnected) b.textContent = pct !== null ? `Preparing ${pct}%` : 'Preparing…'; });
          b.textContent = 'Downloaded';
          setTimeout(() => { if (b.isConnected) { b.textContent = 'Download'; b.disabled = false; } }, 2500);
        } catch (e) {
          b.textContent = 'Download';
          b.disabled = false;
          toast(e.message || 'Download failed', true, 5600);
        }
      };
    });
    container.querySelectorAll('[data-pf-del]').forEach(b => {
      b.onclick = async () => {
        const rel = b.dataset.pfDel;
        const nm = b.dataset.name || baseName(rel);
        const isDir = b.dataset.dir === '1';
        const typed = await typedConfirmOverlay({
          title: isDir ? 'Delete folder?' : 'Delete file from volume?',
          danger: true,
          expectedName: nm,
          okText: 'Delete permanently',
          inputLabel: `Type "${nm}" to confirm`,
          html: isDir
            ? `Deletes the folder <code>${esc(rel)}</code> only if it is empty (never recursive). Files inside are never removed by this action.`
            : `<div class="pc-note warn">This permanently deletes <b>${esc(rel)}</b> from the shared network volume on RunPod. This cannot be undone.</div>`,
        });
        if (!typed) return;
        try {
          const r = await jfetch('/api/v1/runpod-pod/files/delete', { path: rel, confirm_name: typed, allow_core_model: false, transport: 'auto' });
          toast(r.message || 'Deleted from volume');
          loadList(true);
        } catch (e) {
          toast(e.message || 'Delete failed (folder may not be empty or file protected)', true, 6000);
        }
      };
    });
    container.querySelectorAll('[data-pf-tag]').forEach(b => {
      b.onclick = () => openTagLoraOverlay(b.dataset.pfTag, () => loadList(true));
    });
  }

  function bindQueueButtons() {
    container.querySelectorAll('[data-pf-pause]').forEach(b => {
      b.onclick = () => {
        const t = uploadTasks.get(b.dataset.pfPause);
        if (t) { t.paused = true; t.status = 'paused'; notifyQueue(); }
      };
    });
    container.querySelectorAll('[data-pf-resume]').forEach(b => {
      b.onclick = () => {
        const t = uploadTasks.get(b.dataset.pfResume);
        if (t && t.status === 'paused') { t.paused = false; t.status = 'uploading'; notifyQueue(); }
      };
    });
    container.querySelectorAll('[data-pf-cancel]').forEach(b => {
      b.onclick = async () => {
        const t = uploadTasks.get(b.dataset.pfCancel);
        if (!t) return;
        t.cancelled = true;
        t.paused = false;
        t.status = 'aborted';
        notifyQueue();
        try {
          await jfetch('/api/v1/runpod-pod/files/upload-abort', { upload_id: t.uploadId });
          toast('Upload cancelled and server staging cleaned up');
        } catch (e) { toast(e.message || 'Could not abort server upload cleanly', true); }
      };
    });
    container.querySelectorAll('[data-pf-retry]').forEach(b => {
      b.onclick = async () => {
        const t = uploadTasks.get(b.dataset.pfRetry);
        if (!t || t.retrying) return;
        t.retrying = true;
        try {
          const begin = await jfetch('/api/v1/runpod-pod/files/upload-begin', {
            target_dir: t.targetDir, file_name: t.fileName, size_bytes: t.sizeBytes,
            transport_preference: t.transportPref || 'auto', lora_family: t.loraFamily || 'auto',
            overwrite: true, allow_core_overwrite: false, resume_existing: true,
          });
          t.uploadId = begin.upload_id;
          t.chunkSize = Number(begin.chunk_size) || 16777216;
          t.targetRelpath = begin.target_relpath || t.targetRelpath;
          t.transportUsed = begin.transport || t.transportUsed;
          t.nextIdx = Math.floor((Number(begin.next_offset) || 0) / t.chunkSize);
          t.bytesStaged = Number(begin.next_offset) || 0;
          t.error = '';
          t.cancelled = false;
          t.paused = false;
          t.status = 'uploading';
          t.retrying = false;
          notifyQueue();
          runUploadLoop(t);
        } catch (e) {
          t.retrying = false;
          toast(e.message || 'Could not resume upload', true, 5200);
        }
      };
    });
    container.querySelectorAll('[data-pf-dismiss]').forEach(b => {
      b.onclick = () => { uploadTasks.delete(b.dataset.pfDismiss); notifyQueue(); };
    });
    container.querySelectorAll('[data-pf-abort-remote]').forEach(b => {
      b.onclick = async () => {
        try {
          await jfetch('/api/v1/runpod-pod/files/upload-abort', { upload_id: b.dataset.pfAbortRemote });
          toast('Server upload session aborted');
          await restoreServerUploads();
        } catch (e) { toast(e.message || 'Could not abort session', true); }
      };
    });
  }

  async function chooseExistingAction(fileName) {
    const exists = B.data && Array.isArray(B.data.entries) && B.data.entries.some(e => !e.is_dir && e.name === fileName);
    if (!exists) return { overwrite: false, skip: false };
    return new Promise(resolve => {
      const ov = openOverlay({
        title: `File already exists: ${fileName}`,
        zIndex: B.zIndex + 20,
        width: 'min(460px, 92vw)',
        maxWidth: '460px',
        onClose: () => resolve(null),
      });
      ov.body.innerHTML = `
        <div class="pc-muted" style="margin-bottom:10px">A file named <b>${esc(fileName)}</b> already exists in <code>${esc(B.path)}</code>. Choose what to do:</div>
        <label style="display:flex;gap:8px;margin-bottom:8px;font-size:12.5px;cursor:pointer"><input type="radio" name="pf-ovw" value="rename" checked /> Rename automatically (keeps both, e.g. <code>name_2.safetensors</code>) — safest</label>
        <label style="display:flex;gap:8px;margin-bottom:8px;font-size:12.5px;cursor:pointer"><input type="radio" name="pf-ovw" value="overwrite" /> Replace existing file</label>
        <label style="display:flex;gap:8px;margin-bottom:14px;font-size:12.5px;cursor:pointer"><input type="radio" name="pf-ovw" value="skip" /> Skip this file</label>
        <div class="pc-row" style="justify-content:flex-end"><button type="button" class="pc-btn" data-ovw-cancel>Cancel</button><button type="button" class="pc-btn primary" data-ovw-ok>Continue</button></div>`;
      let done = false;
      const finish = val => { if (done) return; done = true; ov.close(); resolve(val); };
      ov.root.addEventListener('mousedown', e => { if (e.target === ov.root) { e.stopPropagation(); finish(null); } });
      ov.root.querySelector('[data-ovw-cancel]').onclick = () => finish(null);
      ov.root.querySelector('[data-ovw-ok]').onclick = () => {
        const checked = ov.root.querySelector('input[name="pf-ovw"]:checked');
        const v = checked ? checked.value : 'rename';
        finish(v === 'skip' ? { overwrite: false, skip: true } : { overwrite: v === 'overwrite', skip: false });
      };
    });
  }

  async function startFilesUpload(files) {
    const targetDir = B.path || 'models/loras';
    const isLora = isLoraDir(targetDir);
    const loraFamily = isLora ? (B.loraFamily || 'auto') : '';
    for (const file of files) {
      if (!/\.safetensors$/i.test(file.name)) {
        toast(`Skipped ${file.name}: only .safetensors uploads are allowed (PyTorch pickle formats are unsafe on pod).`, true, 6000);
        continue;
      }
      const choice = await chooseExistingAction(file.name);
      if (!choice) continue;
      if (choice.skip) { toast('Skipped ' + file.name); continue; }
      try {
        await beginAndRun(file, targetDir, loraFamily, choice.overwrite);
      } catch (e) {
        if (e && (e.code === 'core_model_protected' || /core model/i.test(e.message || ''))) {
          await handleCoreProtected(file, loraFamily);
        } else if (e && (e.code === 'volume_full' || e.status === 507)) {
          toast(`Volume is full — free space on the network volume or grow it in Pod Studio. (${e.message})`, true, 7000);
        } else {
          toast(`Upload failed for ${file.name}: ${e.message || e}`, true, 6500);
        }
      }
    }
  }

  async function handleCoreProtected(file, loraFamily) {
    return new Promise(resolve => {
      const ov = openOverlay({
        title: 'Core model protected',
        zIndex: B.zIndex + 25,
        width: 'min(500px, 94vw)',
        maxWidth: '500px',
        onClose: () => resolve(),
      });
      ov.body.innerHTML = `
        <div class="pc-note warn">Protected core model files cannot be overwritten from the file browser. Your file <b>${esc(file.name)}</b> can still be uploaded to a custom subfolder on the volume.</div>
        <div class="pc-row" style="justify-content:flex-end;margin-top:12px">
          <button type="button" class="pc-btn" data-cp-cancel>Cancel</button>
          <button type="button" class="pc-btn" data-cp-diff>Upload to models/diffusion_models/custom/</button>
          <button type="button" class="pc-btn primary" data-cp-lora>Upload to models/loras/</button>
        </div>`;
      ov.root.querySelector('[data-cp-cancel]').onclick = () => ov.close();
      ov.root.querySelector('[data-cp-diff]').onclick = async () => {
        ov.close();
        try { await beginAndRun(file, 'models/diffusion_models/custom', '', false); }
        catch (e) { toast(e.message || 'Upload failed', true, 5600); }
        resolve();
      };
      ov.root.querySelector('[data-cp-lora]').onclick = async () => {
        ov.close();
        try { await beginAndRun(file, 'models/loras', loraFamily || 'auto', false); }
        catch (e) { toast(e.message || 'Upload failed', true, 5600); }
        resolve();
      };
    });
  }

  async function beginAndRun(file, targetDir, loraFamily, overwrite) {
    const begin = await jfetch('/api/v1/runpod-pod/files/upload-begin', {
      target_dir: targetDir,
      file_name: file.name,
      size_bytes: file.size,
      transport_preference: B.transportPref || 'auto',
      lora_family: loraFamily || 'auto',
      overwrite: !!overwrite,
      allow_core_overwrite: false,
      resume_existing: false,
    });
    const chunkSize = Number(begin.chunk_size) || 16777216;
    const nextOff = Number(begin.next_offset) || 0;
    const task = {
      id: 'ut-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7),
      uploadId: begin.upload_id,
      file,
      fileName: begin.file_name || file.name,
      targetDir,
      targetRelpath: begin.target_relpath || (targetDir.replace(/\/+$/, '') + '/' + (begin.file_name || file.name)),
      isLora: isLoraDir(targetDir),
      family: loraFamily || '',
      loraFamily: loraFamily || 'auto',
      transportPref: B.transportPref || 'auto',
      transportUsed: begin.transport || '',
      sizeBytes: file.size,
      chunkSize,
      nextIdx: Math.floor(nextOff / chunkSize),
      bytesStaged: nextOff,
      bytesUploaded: 0,
      status: 'uploading',
      error: '',
      paused: false,
      cancelled: false,
      hashRetries: 0,
      lastSampleBytes: nextOff,
      lastSampleTime: Date.now(),
      speedBps: 0,
    };
    uploadTasks.set(task.id, task);
    notifyQueue();
    toast(task.transportUsed === 's3' ? `Uploading ${task.fileName} via S3 (pod stays off)` : `Uploading ${task.fileName} via pod gate`);
    runUploadLoop(task);
    return task;
  }

  async function runUploadLoop(task) {
    const tickSample = () => {
      const now = Date.now();
      const dt = (now - task.lastSampleTime) / 1000;
      if (dt >= 0.8) {
        task.speedBps = Math.max(0, (task.bytesStaged - task.lastSampleBytes) / dt);
        task.lastSampleBytes = task.bytesStaged;
        task.lastSampleTime = now;
      }
    };
    while (!task.cancelled) {
      while (task.paused && !task.cancelled) await sleep(300);
      if (task.cancelled) return;
      const start = task.nextIdx * task.chunkSize;
      if (start >= task.sizeBytes) break;
      const end = Math.min(task.sizeBytes, start + task.chunkSize);
      const slice = task.file.slice(start, end);
      let buf = null, hex = '';
      try {
        buf = await slice.arrayBuffer();
        hex = await sha256Hex(buf);
      } catch (e) {
        task.status = 'error';
        task.error = 'Could not read/hash local file chunk';
        toast(task.error, true);
        notifyQueue();
        return;
      }
      let r, j = {};
      try {
        r = await fetch('/api/v1/runpod-pod/files/upload-chunk?upload_id=' + encodeURIComponent(task.uploadId), {
          method: 'POST',
          headers: { 'Content-Type': 'application/octet-stream', 'X-Chunk-Index': String(task.nextIdx), 'X-Chunk-SHA256': hex },
          body: slice,
        });
        try { j = await r.json(); } catch { j = {}; }
      } catch (e) {
        task.status = 'error';
        task.error = 'Network error while uploading chunk: ' + (e.message || 'offline');
        toast(task.error, true, 5600);
        notifyQueue();
        return;
      }
      if (task.cancelled) return;
      if (r.status === 200) {
        if (j.code === 'ok' || j.code === 'already_staged' || !j.code) {
          task.hashRetries = 0;
          task.bytesStaged = Number(j.bytes_staged) || end;
          task.nextIdx = Number(j.next_chunk_index) > task.nextIdx ? Number(j.next_chunk_index) : task.nextIdx + 1;
          tickSample();
          notifyQueue();
          continue;
        }
      } else if (r.status === 409) {
        if (j.code === 'chunk_out_of_order') {
          task.nextIdx = Number(j.next_chunk_index) || 0;
          task.bytesStaged = Number(j.bytes_staged) || task.nextIdx * task.chunkSize;
          notifyQueue();
          continue;
        }
        if (j.code === 'upload_buffer_full') {
          notifyQueue();
          await sleep(Number(j.retry_after_ms) || 500);
          continue;
        }
        if (j.code === 'chunk_offset_conflict') {
          task.paused = true;
          task.status = 'error';
          task.error = 'Chunk offset conflict on server — click "Retry / resume" to re-sync cleanly from server offset.';
          toast(task.error, true, 7000);
          notifyQueue();
          return;
        }
      } else {
        if (j.code === 'chunk_hash_mismatch' && task.hashRetries < 2) {
          task.hashRetries++;
          await sleep(300);
          continue;
        }
        task.status = 'error';
        task.error = j.detail || j.message || `Chunk upload failed (HTTP ${r.status})`;
        toast(task.fileName + ': ' + task.error, true, 6200);
        notifyQueue();
        return;
      }
      task.status = 'error';
      task.error = j.detail || j.message || `Chunk upload returned unexpected status HTTP ${r.status}`;
      toast(task.fileName + ': ' + task.error, true, 6200);
      notifyQueue();
      return;
    }
    if (task.cancelled) return;

    task.status = 'completing';
    notifyQueue();
    try {
      const row = await jfetch('/api/v1/runpod-pod/files/upload-complete', { upload_id: task.uploadId });
      if (row && Number(row.bytes_uploaded)) task.bytesUploaded = Number(row.bytes_uploaded);
    } catch {}
    notifyQueue();

    const deadline = Date.now() + 15 * 60 * 1000;
    while (!task.cancelled && Date.now() < deadline) {
      await sleep(1500);
      try {
        const row = await jfetch('/api/v1/runpod-pod/files/upload-status?upload_id=' + encodeURIComponent(task.uploadId), null, 'GET');
        if (!row) continue;
        if (Number(row.bytes_uploaded)) task.bytesUploaded = Number(row.bytes_uploaded);
        if (Number(row.bytes_staged)) task.bytesStaged = Math.max(task.bytesStaged, Number(row.bytes_staged));
        if (row.status === 'done') {
          task.status = 'done';
          task.bytesUploaded = task.sizeBytes;
          task.bytesStaged = task.sizeBytes;
          toast(task.isLora ? 'Uploaded to network volume — importing/tagging into LoRA library' : 'Uploaded to network volume', false, 4600);
          if (task.isLora && String(task.targetRelpath || '').startsWith('models/loras/') && task.targetRelpath.endsWith('.safetensors')) {
            try {
              const imp = await jfetch('/api/v1/runpod-pod/files/import-lora', {
                path: task.targetRelpath,
                family: task.family && task.family !== 'auto' ? task.family : '',
                name: '',
                trigger_words: [],
                auto_civitai: true,
              });
              if (imp && imp.ok === false && imp.message) toast('Uploaded — ' + imp.message, false, 6200);
            } catch {}
          }
          window.dispatchEvent(new CustomEvent('flick:loras-changed'));
          for (const b of mountedBrowsers) { if (!b.dead) b.refreshList(); }
          notifyQueue();
          return;
        }
        if (row.status === 'error' || row.status === 'aborted') {
          task.status = row.status === 'aborted' ? 'aborted' : 'error';
          task.error = row.error || (row.status === 'aborted' ? 'Upload aborted' : 'Volume commit failed');
          toast(task.fileName + ': ' + task.error, true, 6500);
          notifyQueue();
          return;
        }
        task.status = 'completing';
        notifyQueue();
      } catch {}
    }
    if (!task.cancelled && task.status === 'completing') {
      task.status = 'error';
      task.error = 'Still finalizing on server after 15 min — check Upload status before retrying to avoid duplicate work.';
      notifyQueue();
    }
  }

  async function openTagLoraOverlay(relPath, onDone) {
    const ov = openOverlay({
      title: 'Import / Tag LoRA',
      subtitle: relPath,
      zIndex: B.zIndex + 15,
      width: 'min(500px, 94vw)',
      maxWidth: '500px',
    });
    ov.body.innerHTML = `
      <div class="pc-muted">Saves this <code>.safetensors</code> into the LoRA library. Flick hashes the file and queries Civitai (<code>by-hash</code>) for trained words and base model when reachable.</div>
      <label class="pc-lbl">Model family</label>
      <select class="pc-sel" style="width:100%" data-tag-fam>
        <option value="">Auto-detect from hash (or keep current)</option>
        <option value="h3">MiniMax H3 (video / pod still)</option>
        <option value="h3image">MiniMax H3 Image</option>
        <option value="ltx">LTX 2.5</option>
      </select>
      <label class="pc-lbl">Display name (optional)</label>
      <input type="text" class="pc-inp" style="width:100%" data-tag-name placeholder="Leave blank for filename / Civitai name" />
      <label class="pc-lbl">Trigger words (comma separated, optional)</label>
      <input type="text" class="pc-inp" style="width:100%" data-tag-words placeholder="character, red hair" />
      <div class="pc-note" data-tag-msg style="display:none"></div>
      <div class="pc-row" style="justify-content:flex-end;margin-top:12px">
        <button type="button" class="pc-btn" data-tag-cancel>Cancel</button>
        <button type="button" class="pc-btn primary" data-tag-ok>Import &amp; tag</button>
      </div>`;
    ov.root.querySelector('[data-tag-cancel]').onclick = () => ov.close();
    const okBtn = ov.root.querySelector('[data-tag-ok]');
    okBtn.onclick = async () => {
      const family = ov.root.querySelector('[data-tag-fam]').value;
      const name = ov.root.querySelector('[data-tag-name]').value.trim();
      const words = ov.root.querySelector('[data-tag-words]').value.split(',').map(s => s.trim()).filter(Boolean);
      okBtn.disabled = true;
      okBtn.textContent = 'Hashing / importing…';
      const msgEl = ov.root.querySelector('[data-tag-msg]');
      try {
        const res = await jfetch('/api/v1/runpod-pod/files/import-lora', {
          path: relPath, family: family || '', name, trigger_words: words, auto_civitai: true,
        });
        if (res && res.ok === false) {
          msgEl.style.display = 'block';
          msgEl.className = 'pc-note warn';
          msgEl.textContent = (res.message || 'Could not auto-identify this LoRA.') + ' — Pick a model family explicitly above and click Import & tag again.';
          okBtn.disabled = false;
          okBtn.textContent = 'Import & tag';
          return;
        }
        msgEl.style.display = 'none';
        toast(res.message || (res.status === 'importing' ? 'Imported — hashing and Civitai lookup running in background' : 'LoRA imported into library'), false, 5200);
        window.dispatchEvent(new CustomEvent('flick:loras-changed'));
        ov.close();
        if (onDone) onDone();
      } catch (e) {
        msgEl.style.display = 'block';
        msgEl.className = 'pc-note err';
        msgEl.textContent = e.message || 'Import failed';
        okBtn.disabled = false;
        okBtn.textContent = 'Import & tag';
      }
    };
  }

  async function downloadFile(relPath, fileName, onPct) {
    const url = '/api/v1/runpod-pod/files/download?path=' + encodeURIComponent(relPath) + '&transport=auto';
    const deadline = Date.now() + 10 * 60 * 1000;
    onPct(null);
    while (Date.now() < deadline) {
      if (B.dead) throw new Error('File browser closed — download cancelled');
      const r = await fetch(url, { credentials: 'same-origin' });
      if (r.status === 202) {
        const j = await r.json().catch(() => ({}));
        onPct(Math.round(Number(j.percent) || 0));
        await sleep(1200);
        continue;
      }
      if (r.ok) {
        const blob = await r.blob();
        const objUrl = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = objUrl;
        a.download = fileName || baseName(relPath);
        document.body.appendChild(a);
        a.click();
        setTimeout(() => { try { a.remove(); URL.revokeObjectURL(objUrl); } catch {} }, 5000);
        onPct(null);
        return;
      }
      const j = await r.json().catch(() => ({}));
      throw new Error(j.detail || j.message || `Download failed (HTTP ${r.status})`);
    }
    throw new Error('Download preparation timed out after 10 minutes');
  }

  const mountedHandle = {
    get dead() { return B.dead; },
    refreshList: () => loadList(true),
    refreshQueueOnly: () => {
      if (B.dead || !container.isConnected) return;
      const ql = container.querySelector('[data-pf-queue-list]');
      if (ql) { ql.innerHTML = queueHtml(); bindQueueButtons(); }
    },
  };
  mountedBrowsers.add(mountedHandle);
  const queueListener = () => mountedHandle.refreshQueueOnly();
  queueListeners.add(queueListener);

  restoreServerUploads();
  loadList();

  return {
    refresh: () => loadList(true),
    destroy: () => {
      B.dead = true;
      queueListeners.delete(queueListener);
      mountedBrowsers.delete(mountedHandle);
      if (s3Mounted) { s3Mounted.destroy(); s3Mounted = null; }
      syncUploadChip();
    },
    browse: (path, fam) => { B.path = path; if (fam) B.loraFamily = fam; loadList(); },
  };
}

export function openPodFilesBrowser(opts = {}) {
  ensurePodStyles();
  const z = opts.zIndex || 1000;
  const ov = openOverlay({
    title: opts.title || 'Network Volume Files',
    subtitle: 'Browse and upload .safetensors to your shared RunPod network volume — uploads keep running if you close this window.',
    zIndex: z,
    width: 'min(1180px, 96vw)',
    maxWidth: '1240px',
    flat: true,
    modalClass: 'pf-browser-overlay',
    onClose: () => {
      if (m) m.destroy();
      if (typeof opts.onClose === 'function') { try { opts.onClose(); } catch {} }
    },
  });
  const m = mountFileBrowser(ov.body, { ...opts, zIndex: z });
  ov.body.style.overflowY = 'auto';
  ov.body.style.padding = '14px 16px';
  syncUploadChip();
  return { close: () => ov.close(), refresh: () => m.refresh() };
}

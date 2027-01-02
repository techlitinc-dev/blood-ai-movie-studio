import { api } from './api.js';
import {
  ensurePodStyles, jfetch, patchSettings, reloadSettings, openOverlay, confirmOverlay, typedConfirmOverlay,
  esc, icon, toast, S,
} from './pod_common.js';
import { formatMoneyMicros } from './cv_image_studio.js';
import { showH3VideoTermsModal } from './prompt_refine_ui.js';
import { mountFileBrowser } from './pod_files.js';
import { mountLoraStudio } from './lora_picker.js';

const CURATED_GPUS = [
  ['NVIDIA L40S', 'L40S (48 GB VRAM — default)'],
  ['NVIDIA RTX 6000 Ada Generation', 'RTX 6000 Ada (48 GB VRAM)'],
  ['NVIDIA GeForce RTX 4090', 'RTX 4090 (24 GB VRAM)'],
  ['NVIDIA GeForce RTX 5090', 'RTX 5090 (32 GB VRAM)'],
  ['NVIDIA L40', 'L40 (48 GB VRAM)'],
  ['NVIDIA RTX A6000', 'RTX A6000 (48 GB VRAM)'],
  ['NVIDIA RTX PRO 5000 Blackwell', 'RTX PRO 5000 Blackwell (48 GB VRAM)'],
  ['NVIDIA A100 80GB PCIe', 'A100 80GB PCIe (80 GB VRAM)'],
];

const TABS = [
  ['pod', 'Pod & Volume'],
  ['select', 'Select Pod'],
  ['gpu', 'GPU Offers'],
  ['files', 'Files'],
  ['loras', 'LoRAs & Civitai'],
];

let activeStudio = null;

export function isPodStudioOpen() {
  return !!(activeStudio && activeStudio.isOpen());
}

export function closePodStudio() {
  if (activeStudio) activeStudio.close('programmatic');
}

function isTrue(v) {
  return v === true || Number(v) === 1;
}

function fmtRatePerHr(usdMicros) {
  return formatMoneyMicros(Number(usdMicros) > 0 ? Number(usdMicros) : (S.podHourlyRateMicros || 1090000)) + '/hr';
}

function statusMeta(pc) {
  const st = (pc && pc.status) || 'idle';
  if (st === 'ready') return { label: 'Ready', cls: 'ok' };
  if (st === 'volume') return { label: 'Creating network volume', cls: 'info' };
  if (st === 'creating') return { label: 'Creating pod', cls: 'info' };
  if (st === 'booting') return { label: 'Installing / Starting', cls: 'info' };
  if (st === 'deleting') return { label: 'Shutting down', cls: 'warn' };
  if (st === 'error') return { label: 'Error', cls: 'err' };
  return { label: 'Stopped', cls: '' };
}

export function openPodStudio(opts = {}) {
  ensurePodStyles();
  if (activeStudio && activeStudio.isOpen()) {
    if (opts.zIndex && activeStudio.setZIndex) activeStudio.setZIndex(opts.zIndex);
    else if (activeStudio.overlay && activeStudio.overlay.root) document.body.appendChild(activeStudio.overlay.root);
    if (opts.tab) activeStudio.switchTab(opts.tab);
    activeStudio.refreshOverview();
    return activeStudio;
  }

  let studioZ = opts.zIndex || 1000;
  const V = {
    tab: opts.tab || 'pod',
    overview: null,
    ovLoading: false,
    ovError: '',
    settings: S.settings || {},
    clockOffsetMs: 0,
    createGpu: (S.settings && S.settings.runpod_pod_gpu) || 'NVIDIA L40S',
    pods: [],
    podsLoading: false,
    podsError: '',
    podsLoadedOnce: false,
    podFilter: 'all',
    podShowStopped: true,
    podSearch: '',
    gpuData: null,
    gpuLoading: false,
    gpuError: '',
    gpuCapCents: Number((S.settings && S.settings.runpod_pod_max_hour_cents) || 120) || 120,
    gpuShowAboveCap: false,
    busy: false,
  };

  const ov = openOverlay({
    title: 'RunPod Pod Studio',
    subtitle: 'Managed Minimax GPU pod on one persistent network volume — H3 Video, H3 Image, LTX 2.5, LoRAs and files.',
    zIndex: studioZ,
    width: 'min(1220px, 97vw)',
    maxWidth: '1260px',
    flat: true,
    modalClass: 'pc-studio-overlay',
    onClose: () => cleanup(),
  });

  let closed = false;
  let childMounts = [];
  let tickTimer = null;
  let pollTimer = null;

  function cleanup() {
    closed = true;
    if (tickTimer) { clearInterval(tickTimer); tickTimer = null; }
    if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
    destroyChildren();
    if (activeStudio && activeStudio.overlay === ov) activeStudio = null;
  }

  function destroyChildren() {
    for (const c of childMounts.splice(0)) {
      try { c.destroy(); } catch {}
    }
  }

  function nowServerMs() {
    return Date.now() + (V.clockOffsetMs || 0);
  }

  async function refreshOverview(silent = false) {
    if (closed) return;
    if (!silent) { V.ovLoading = true; renderMain(); }
    try {
      const data = await jfetch('/api/v1/runpod-pod/overview', null, 'GET');
      if (closed) return;
      V.overview = data;
      V.ovError = '';
      S.podOverview = data;
      const pc = data.pod_cloud || {};
      if (Number(pc.gpu_per_hour_micros) > 0) S.podHourlyRateMicros = Number(pc.gpu_per_hour_micros);
      if (data.currency_display) S.currencyDisplay = data.currency_display === 'USD' ? 'USD' : 'INR';
      if (Number(data.fx_inr_milli) > 0) S.usdInrMilli = Number(data.fx_inr_milli);
      if (data.fx_source_time) S.fxSourceTime = data.fx_source_time;
      if (Number(data.server_now_wall_ns) > 0) {
        V.clockOffsetMs = Number(data.server_now_wall_ns) / 1e6 - Date.now();
      }
    } catch (e) {
      if (closed) return;
      V.ovError = e.message || 'Could not load pod overview';
    }
    V.ovLoading = false;
    const mainEl = ov.body.querySelector('[data-ps-main]');
    const ae = document.activeElement;
    const editing = mainEl && ae && mainEl.contains(ae) && ['INPUT', 'SELECT', 'TEXTAREA'].includes(ae.tagName);
    if (!editing && (V.tab === 'pod' || !silent)) renderMain();
    else if (!editing) {
      const nav = ov.body.querySelector('.pc-nav');
      if (nav) {
        nav.querySelectorAll('[data-ps-tab]').forEach(b => b.classList.toggle('active', b.dataset.psTab === V.tab));
      }
    }
    syncOverviewPolling();
  }

  function syncOverviewPolling() {
    if (closed) return;
    if (!pollTimer) {
      pollTimer = setInterval(() => {
        if (closed || !ov.root.isConnected) { clearInterval(pollTimer); pollTimer = null; return; }
        refreshOverview(true);
      }, 4000);
    }
  }

  function computeCountdownText() {
    const ov = V.overview;
    const pc = ov && ov.pod_cloud;
    if (!pc) return 'Pod state not loaded yet.';
    if (pc.status !== 'ready') return 'Idle countdown runs once pod is Ready.';
    const nowMs = nowServerMs();
    const pinMs = Number(pc.pin_until_ns) > 0 ? Number(pc.pin_until_ns) / 1e6 : 0;
    const prewarmMs = Number(pc.prewarm_until_ns) > 0 ? Number(pc.prewarm_until_ns) / 1e6 : 0;
    if (pinMs > nowMs) {
      return `Pinned until ${new Date(pinMs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} — pod stays awake`;
    }
    if (prewarmMs > nowMs) {
      return `Prewarm hold until ${new Date(prewarmMs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
    }
    if (Number(ov.running_pod_jobs || 0) > 0 || Number(ov.rendering_pod_jobs || 0) > 0 || Number(ov.lora_jobs_active || 0) > 0) {
      return 'Active work — staying awake (render or LoRA download running)';
    }
    const rawIdle = Number(V.settings.runpod_pod_idle_seconds) || 1200;
    const manualLimit = Number(ov.manual_idle_seconds) || 600;
    const idleSec = pc.mode !== 'auto' ? Math.min(rawIdle, manualLimit) : rawIdle;
    const lastActMs = Number(pc.last_activity_ns) > 0 ? Number(pc.last_activity_ns) / 1e6 : nowMs;
    const remSec = Math.max(0, Math.floor((lastActMs + idleSec * 1000 - nowMs) / 1000));
    const mm = String(Math.floor(remSec / 60)).padStart(2, '0');
    const ss = String(remSec % 60).padStart(2, '0');
    if (pc.mode !== 'auto') {
      return `Auto-stops compute in ${mm}:${ss} if idle · 10-min RunPod lease + pod watchdog keep this active even if Flick is closed`;
    }
    return `Auto-stops compute in ${mm}:${ss} (if idle; pod kept, volume kept)`;
  }

  function shellHtml() {
    return `<div class="pc-shell" style="flex:1;min-height:0">
      <div class="pc-nav">
        ${TABS.map(([k, label]) => `<button type="button" class="pc-tab ${V.tab === k ? 'active' : ''}" data-ps-tab="${k}"><span>${esc(label)}</span>${k === 'pod' && V.overview && V.overview.pod_cloud && V.overview.pod_cloud.status === 'ready' ? '<span class="pc-pill ok" style="padding:1px 6px;font-size:10px">●</span>' : ''}</button>`).join('')}
        <div style="margin-top:auto;padding:10px 6px 2px" class="pc-hint">
          Currency: <b data-ps-nav-cur>${esc(S.currencyDisplay || 'INR')}</b><br/><span data-ps-nav-fx>USD → INR: ₹${(S.usdInrMilli / 1000).toFixed(2)}</span>
        </div>
      </div>
      <div class="pc-main" data-ps-main></div>
    </div>`;
  }

  function renderMain(opts = {}) {
    if (closed || !ov.root.isConnected) return;
    if (!ov.body.dataset.shellReady) {
      ov.body.innerHTML = shellHtml();
      ov.body.dataset.shellReady = '1';
    }
    destroyChildren();
    const navCur = ov.body.querySelector('[data-ps-nav-cur]');
    if (navCur) navCur.textContent = S.currencyDisplay || 'INR';
    const navFx = ov.body.querySelector('[data-ps-nav-fx]');
    if (navFx) navFx.textContent = `USD → INR: ₹${(S.usdInrMilli / 1000).toFixed(2)}`;
    ov.body.querySelectorAll('[data-ps-tab]').forEach(b => {
      b.classList.toggle('active', b.dataset.psTab === V.tab);
      b.onclick = () => switchTab(b.dataset.psTab);
    });
    const main = ov.body.querySelector('[data-ps-main]');
    if (!main) return;
    if (V.tab === 'pod') renderPodTab(main);
    else if (V.tab === 'select') renderSelectTab(main);
    else if (V.tab === 'gpu') renderGpuTab(main);
    else if (V.tab === 'files') renderFilesTab(main);
    else if (V.tab === 'loras') renderLorasTab(main);
  }

  function switchTab(tab) {
    if (!TABS.some(t => t[0] === tab)) tab = 'pod';
    V.tab = tab;
    if (tab === 'select' && !V.podsLoadedOnce && !V.podsLoading) loadPods();
    if (tab === 'gpu' && !V.gpuData && !V.gpuLoading) loadGpuOffers();
    renderMain();
  }

  // ── Pod & Volume tab ────────────────────────────────────────────────────

  function currencyCardHtml() {
    const ov = V.overview || {};
    const rateInr = (S.usdInrMilli / 1000).toFixed(2);
    const src = ov.fx_source_time || S.fxSourceTime || 'default reference rate';
    return `<div class="pc-card">
      <div class="pc-card-title"><span>Currency &amp; Rupee display</span><span class="pc-pill ${S.currencyDisplay === 'INR' ? 'ok' : 'info'}">${S.currencyDisplay === 'INR' ? '₹ INR' : '$ USD'} active</span></div>
      <div class="pc-grid2">
        <div>
          <label class="pc-lbl" style="margin-top:0">Display currency</label>
          <select class="pc-sel" style="width:100%" data-ps-currency>
            <option value="INR" ${(S.currencyDisplay || 'INR') === 'INR' ? 'selected' : ''}>₹ INR (Indian Rupees)</option>
            <option value="USD" ${S.currencyDisplay === 'USD' ? 'selected' : ''}>$ USD (US Dollars)</option>
          </select>
        </div>
        <div>
          <label class="pc-lbl" style="margin-top:0">Current exchange rate</label>
          <div style="font-size:13px;font-weight:650;padding:6px 0">₹${esc(rateInr)} per $1</div>
          <div class="pc-hint" style="margin-top:0">Source: ${esc(src)} · ${S.fxAutoUpdate ? 'auto daily' : 'manual'}</div>
        </div>
      </div>
      <div class="pc-row" style="margin-top:8px;gap:12px">
        <label style="display:inline-flex;align-items:center;gap:6px;font-size:12px;cursor:pointer">
          <input type="checkbox" data-ps-fx-auto ${S.fxAutoUpdate ? 'checked' : ''} /> Auto-update USD→INR rate daily
        </label>
      </div>
      <div class="pc-row" style="margin-top:8px">
        <label style="font-size:12px;color:#475467">Manual rate (₹ per $1)</label>
        <input type="number" class="pc-inp" step="0.01" min="1" style="width:110px" data-ps-manual-rate value="${esc(rateInr)}" />
        <button type="button" class="pc-btn sm" data-ps-save-rate>Save manual rate</button>
        <button type="button" class="pc-btn sm primary" data-ps-fx-refresh>Refresh live rate</button>
      </div>
      <div class="pc-hint" style="margin-top:8px">Estimates convert USD billing from OpenAI / RunPod to ₹. Final card charge may vary with bank FX margin and applicable taxes.</div>
    </div>`;
  }

  function volumeCardHtml() {
    const ov = V.overview || {};
    const pv = ov.pod_volume || {};
    const hasVol = !!(pv && pv.volume_id);
    const sizeGb = hasVol && Number(pv.size_gb) > 0 ? Number(pv.size_gb) : (Number(V.settings.runpod_pod_volume_gb) || 150);
    const perGb = Number(pv.std_price_per_gb_month_micros) > 0 ? Number(pv.std_price_per_gb_month_micros) : 90000;
    const monthly = sizeGb * perGb;
    return `<div class="pc-card">
      <div class="pc-card-title">
        <span>Shared Network Volume</span>
        <span class="pc-row">
          ${ov.volume_s3_supported ? '<span class="pc-pill ok">S3 supported in DC</span>' : '<span class="pc-pill warn">S3 not reported in DC</span>'}
          <span class="pc-pill info">${esc(sizeGb)} GB</span>
        </span>
      </div>
      ${hasVol ? `<div class="pc-muted" style="font-size:12.5px">
        <b>${esc(pv.volume_name || pv.volume_id)}</b> · ID <code>${esc(pv.volume_id)}</code><br/>
        Data center: <b>${esc(pv.data_center || '—')}</b> · Type: ${esc(pv.volume_type || 'network volume')} · Size: ${esc(sizeGb)} GB
      </div>` : '<div class="pc-muted">No shared network volume selected yet — click <b>Create / Ensure volume</b> to create or find one for your pod lane.</div>'}
      <div class="pc-row" style="margin-top:10px;align-items:baseline">
        <span class="pc-metric">~${esc(formatMoneyMicros(monthly))}/month</span>
        <span class="pc-muted">storage (${sizeGb} GB)</span>
      </div>
      <div class="pc-hint" style="margin-top:2px">Bills every month while volume exists — pod auto-stop never deletes or shrinks it. Volume is never deleted automatically.</div>
      <div class="pc-divider"></div>
      <div class="pc-row">
        <button type="button" class="pc-btn primary sm" data-vol-ensure>${hasVol ? 'Ensure / find volume' : 'Create / Ensure volume'}</button>
        <input type="text" class="pc-inp" style="width:190px;padding:5px 8px;font-size:11.5px" data-vol-select-id placeholder="Existing network volume ID" />
        <button type="button" class="pc-btn sm" data-vol-select>Use by ID</button>
      </div>
      <div class="pc-row" style="margin-top:8px">
        <input type="number" class="pc-inp" style="width:110px;padding:5px 8px;font-size:11.5px" min="1" data-vol-grow-gb placeholder="New GB" value="${hasVol ? sizeGb + 50 : ''}" />
        <button type="button" class="pc-btn sm" data-vol-grow>Grow volume…</button>
      </div>
      ${hasVol ? `<details style="margin-top:10px">
        <summary style="font-size:11.5px;color:#9b1c1c;cursor:pointer;font-weight:600">Danger zone — delete network volume</summary>
        <div class="pc-note err">Deleting the network volume permanently deletes all model weights and LoRAs stored on it from RunPod storage. Network volume storage bills monthly while it exists.</div>
        <button type="button" class="pc-btn danger sm" data-vol-delete>Delete network volume…</button>
      </details>` : ''}
    </div>`;
  }

  function termsHtml() {
    const t = (V.overview && V.overview.terms) || {};
    return `<div class="pc-card">
      <div class="pc-card-title"><span>Model licenses &amp; token readiness</span></div>
      <div class="pc-row" style="gap:10px;align-items:center">
        <span class="pc-pill ${t.h3_video_accepted ? 'ok' : 'warn'}">MiniMax H3 Video terms: ${t.h3_video_accepted ? 'accepted ✓' : 'not accepted'}</span>
        ${!t.h3_video_accepted ? '<button type="button" class="pc-btn sm" data-term-h3v>Review &amp; accept</button>' : ''}
        <span class="pc-pill ${t.ltx_hf_confirmed && t.has_hf_token ? 'ok' : 'warn'}">LTX 2.5 (HF token &amp; license): ${t.ltx_hf_confirmed && t.has_hf_token ? 'ready ✓' : 'setup needed'}</span>
      </div>
      <details style="margin-top:10px" ${t.ltx_hf_confirmed && t.has_hf_token ? '' : 'open'}>
        <summary style="font-size:12px;font-weight:600;color:#374151;cursor:pointer">Hugging Face token &amp; LTX 2.5 license</summary>
        <div class="pc-hint" style="margin-top:6px">LTX 2.5 weights are gated on Hugging Face by Lightricks. Save an HF token from an account that accepted the model license (also editable in main Settings).</div>
        <div class="pc-row" style="margin-top:8px">
          <input type="password" class="pc-inp" style="flex:1;min-width:220px" data-ltx-hf-inp placeholder="${t.has_hf_token ? 'HF token saved — enter new token only to replace' : 'hf_… Hugging Face access token'}" autocomplete="off" />
          <button type="button" class="pc-btn sm" data-ltx-hf-save>Save HF token</button>
        </div>
        <div class="pc-row" style="margin-top:8px;justify-content:space-between">
          <a href="https://huggingface.co/Lightricks/LTX-2.5" target="_blank" rel="noopener" style="font-size:12px;color:#1d5bb8">Accept LTX-2.5 license on Hugging Face ↗</a>
          <label style="display:inline-flex;align-items:center;gap:6px;font-size:12px;cursor:pointer">
            <input type="checkbox" data-ltx-hf-cb /> I accepted LTX-2.5 license on Hugging Face
          </label>
          <button type="button" class="pc-btn sm primary" data-ltx-hf-confirm>Confirm license</button>
        </div>
      </details>
    </div>`;
  }

  function podCardHtml() {
    const ov = V.overview || {};
    const pc = ov.pod_cloud || {};
    const sm = statusMeta(pc);
    const autoTerm = isTrue(pc.auto_terminate);
    const isAuto = pc.mode === 'auto';
    const gpuId = pc.gpu_id || V.settings.runpod_pod_gpu || 'NVIDIA L40S';
    const gpuOpts = CURATED_GPUS.slice();
    if (gpuId && !gpuOpts.some(g => g[0] === gpuId)) gpuOpts.unshift([gpuId, gpuId]);
    const pinned = Number(pc.pin_until_ns) > 0 && Number(pc.pin_until_ns) / 1e6 > nowServerMs();
    const manualNeedsSetup = !isAuto && (pc.status !== 'ready' || !pc.gate_url);

    return `<div class="pc-card">
      <div class="pc-card-title">
        <span>Minimax Pod (one GPU lane)</span>
        <div class="pc-row">
          <span class="pc-pill ${sm.cls}">${esc(sm.label)}</span>
          ${isAuto ? '<span class="pc-pill info">Auto-managed by Flick (owned)</span><span class="pc-pill ok">Auto-terminate ON</span>'
            : '<span class="pc-pill">Manually selected</span>'}
        </div>
      </div>
      ${pc.stage ? `<div class="pc-muted" style="font-size:12px">Stage: <b>${esc(pc.stage)}</b>${pc.detail ? ' — ' + esc(pc.detail) : ''}</div>` : (pc.detail ? `<div class="pc-muted">${esc(pc.detail)}</div>` : '')}
      ${Number(pc.percent) > 0 && pc.status !== 'ready' ? `<div class="pc-prog"><i style="width:${Math.min(100, Number(pc.percent))}%"></i></div><div class="pc-hint">${Number(pc.percent)}%</div>` : ''}
      ${pc.status === 'error' || pc.error ? `<div class="pc-note err">${esc(pc.error || pc.detail || 'Pod error — check RunPod console or retry wake/create')}</div><div style="margin-top:4px"><button type="button" class="pc-btn sm primary" data-pod-open-gpu>Choose GPU offer / raise hourly cap →</button><span class="pc-hint" style="margin-left:8px">Or use Select Pod tab to start an existing pod manually.</span></div>` : ''}
      ${ov.auto_terminate_warning ? `<div class="pc-note warn">${esc(ov.auto_terminate_warning)}</div>` : ''}

      <div class="pc-grid3" style="margin-top:8px">
        <div><div class="pc-metric">${esc(gpuId.replace('NVIDIA ', ''))}</div><div class="pc-metric-sub">GPU model</div></div>
        <div><div class="pc-metric">${esc(fmtRatePerHr(pc.gpu_per_hour_micros))}</div><div class="pc-metric-sub">GPU rate (USD billed, shown in ${S.currencyDisplay === 'USD' ? '$' : '₹'})</div></div>
        <div><div class="pc-metric" style="font-size:14px">${esc(pc.volume_mount_path || '/workspace')}</div><div class="pc-metric-sub">Volume mount path</div></div>
      </div>

      <div class="pc-note ${pc.status === 'ready' ? 'ok' : ''}" data-ps-idle-countdown style="font-weight:600">${esc(computeCountdownText())}</div>

      <div class="pc-row" style="gap:14px;font-size:12px;color:#374151;margin-bottom:10px">
        <span>Mode: <b>${isAuto ? 'Auto (Flick-managed)' : (pc.mode || 'manual')}</b></span>
        ${pc.pod_id ? `<span>Pod ID: <code>${esc(pc.pod_id)}</code></span>` : ''}
        ${pc.pod_name ? `<span>Name: <code>${esc(pc.pod_name)}</code></span>` : ''}
      </div>

      ${pc.pod_id ? `
        <div class="pc-row" style="margin-bottom:10px;font-size:12px;background:#f6f7f9;border:1px solid #e6e9ee;border-radius:8px;padding:8px 10px">
          ${isAuto ? `<label style="display:inline-flex;align-items:center;gap:6px;cursor:pointer">
            <input type="checkbox" data-pod-autoterm ${autoTerm ? 'checked' : ''} /> Auto-stop on idle
          </label>` : '<span><b>Auto-stop compute after 10 min idle: Always ON</b></span>'}
          <span class="pc-muted">${!isAuto
            ? 'Stops compute only — pod & network volume are kept. RunPod stopAt + pod watchdog enforce it even when Flick is closed. Use Keep awake above to pin longer.'
            : (autoTerm ? 'ON — owned Flick pod stops when idle (PID 1 20-min controller lease also protects owned pods)' : 'OFF — controller lease still bounds owned pod lifetime')}</span>
        </div>` : ''}

      <div class="pc-row" style="margin-bottom:8px">
        <select class="pc-sel" data-pod-create-gpu title="GPU type for automatic creation">
          ${gpuOpts.map(([id, label]) => `<option value="${esc(id)}" ${V.createGpu === id ? 'selected' : ''}>${esc(label)}</option>`).join('')}
        </select>
        <button type="button" class="pc-btn primary" data-pod-create>Create pod automatically</button>
        <button type="button" class="pc-btn" data-pod-fetch-pods>Fetch available pods</button>
        <button type="button" class="pc-btn" data-pod-browse-files>Browse volume files</button>
        <button type="button" class="pc-btn teal" data-pod-import-wf>Import ComfyUI workflow…</button>
      </div>
      <div class="pc-row">
        <button type="button" class="pc-btn" data-pod-wake>Wake / Pre-warm</button>
        <button type="button" class="pc-btn ${pinned ? 'teal' : ''}" data-pod-pin>${pinned ? 'Unpin (release keep-awake)' : 'Keep awake 30 min'}</button>
        <input type="number" class="pc-inp" style="width:78px;padding:5px 8px" min="5" max="720" step="5" value="60" data-pod-pin-mins title="Custom keep-awake minutes (5–720)" />
        <button type="button" class="pc-btn sm" data-pod-pin-custom>Pin custom</button>
      </div>
      ${pc.pod_id || pc.status !== 'idle' ? `<div class="pc-row" style="margin-top:10px;padding-top:10px;border-top:1px solid #eef0f3">
        <button type="button" class="pc-btn ${!isAuto ? 'primary' : ''}" data-pod-stop title="Stop compute (pod exits, compute billing stops, pod & volume preserved)">Stop compute (keep pod)</button>
        <button type="button" class="pc-btn" data-pod-restart title="Restart pod container — network volume data kept">Restart pod</button>
        <button type="button" class="pc-btn danger" data-pod-shutdown title="RunPod DELETE — permanently removes pod object (volume data kept)">Terminate pod (delete)</button>
        ${!isAuto && pc.pod_id ? '<button type="button" class="pc-btn sm" data-pod-unassign>Unassign from Flick</button>' : ''}
        ${manualNeedsSetup ? '<button type="button" class="pc-btn primary" data-pod-adopt>Set up Flick helper on this pod</button>' : ''}
      </div>` : `<div class="pc-row" style="margin-top:10px">
        ${!isAuto && pc.pod_id ? '<button type="button" class="pc-btn" data-pod-unassign>Unassign from Flick</button>' : ''}
        ${manualNeedsSetup ? '<button type="button" class="pc-btn primary" data-pod-adopt>Set up Flick helper on this pod</button>' : ''}
      </div>`}
      <div class="pc-hint" style="margin-top:6px"><b>Stop compute</b> stops GPU billing and keeps the pod object (EXITED). <b>Restart pod</b> restarts the container (volume kept). <b>Terminate pod</b> calls RunPod DELETE and permanently removes the pod object; network volume data is kept.</div>
      ${manualNeedsSetup ? '<div class="pc-hint" style="margin-top:6px">The Flick helper (ComfyUI gate on port 8189 + auth + downloader) is needed for LoRA downloads, pod generation jobs and idle management on a manually selected pod.</div>' : ''}
      <div class="pc-hint" style="margin-top:8px">First setup takes ~20–40 min on GPU (you are billed for GPU time while it installs). Later auto-starts on this volume take ~2–5 min. Models stay on your network volume after the pod is destroyed.</div>
    </div>`;
  }

  function limitsCardHtml() {
    const st = V.settings || {};
    const idle = Number(st.runpod_pod_idle_seconds) || 1200;
    const lease = Number(st.runpod_pod_lease_seconds) || 1200;
    const maxRender = Number(st.pod_max_render_seconds) || 1800;
    const srvTimeout = Number(st.runpod_serverless_timeout_seconds) || 1800;
    const prof = st.runpod_pod_setup_profile === 'image_only' ? 'image_only' : 'video';
    const enabled = st.runpod_pod_enabled !== false;
    const capCentsVal = Number(st.runpod_pod_max_hour_cents) || 120;
    const capUsdVal = (capCentsVal / 100).toFixed(2);
    return `<div class="pc-card">
      <div class="pc-card-title"><span>Pod &amp; generation limits</span><span class="pc-pill ${enabled ? 'ok' : 'warn'}">${enabled ? 'Pod models enabled' : 'Pod models disabled'}</span></div>
      <label style="display:inline-flex;align-items:center;gap:7px;font-size:12.5px;font-weight:600;cursor:pointer;margin-bottom:6px">
        <input type="checkbox" data-lim-enabled ${enabled ? 'checked' : ''} /> Enable RunPod GPU pod models
      </label>
      <div class="pc-grid3">
        <div>
          <label class="pc-lbl">Idle auto-shutdown seconds</label>
          <input type="number" class="pc-inp" style="width:100%" min="60" max="7200" step="10" data-lim-idle value="${esc(idle)}" />
          <div class="pc-hint">Default 1200 = 20 min (60–7200 s)</div>
        </div>
        <div>
          <label class="pc-lbl">Controller lease seconds</label>
          <input type="number" class="pc-inp" style="width:100%" min="120" max="7200" step="10" data-lim-lease value="${esc(lease)}" />
          <div class="pc-hint">Default 1200 — Flick refreshes stopAt lease (≥ 120 s)</div>
        </div>
        <div>
          <label class="pc-lbl">Boot model profile (next pod create)</label>
          <select class="pc-sel" style="width:100%" data-lim-profile>
            <option value="video" ${prof === 'video' ? 'selected' : ''}>video</option>
            <option value="image_only" ${prof === 'image_only' ? 'selected' : ''}>image_only</option>
          </select>
          <div class="pc-hint">Applies to next created pod</div>
        </div>
        <div>
          <label class="pc-lbl">Max pod render seconds</label>
          <input type="number" class="pc-inp" style="width:100%" min="60" max="86400" step="60" data-lim-max-render value="${esc(maxRender)}" />
          <div class="pc-hint">60–86400 s per pod render job</div>
        </div>
        <div>
          <label class="pc-lbl">Max serverless job seconds</label>
          <input type="number" class="pc-inp" style="width:100%" min="60" max="86400" step="60" data-lim-srv-timeout value="${esc(srvTimeout)}" />
          <div class="pc-hint">60–86400 s per serverless job</div>
        </div>
      </div>
      <div class="pc-row" style="margin-top:10px;align-items:center;gap:12px">
        <label style="display:inline-flex;align-items:center;gap:8px;font-size:12.5px;font-weight:600">Max GPU hourly cap ($/hr)
          <input type="number" class="pc-inp" style="width:100px" min="0.2" max="1000" step="0.05" data-lim-cap-usd value="${esc(capUsdVal)}" />
        </label>
        <span class="pc-muted" style="font-size:12px" data-lim-cap-hint>≈ ${esc(formatMoneyMicros(Math.round(capCentsVal * 10000)))}/hr — auto GPU fallback never exceeds this cap</span>
      </div>
      <div class="pc-row" style="margin-top:10px">
        <button type="button" class="pc-btn primary sm" data-lim-save>Save pod &amp; generation limits</button>
      </div>
    </div>`;
  }

  function renderPodTab(main) {
    const st = V.settings || {};
    const ovData = V.overview || {};
    const rateTxt = fmtRatePerHr(ovData.pod_cloud && ovData.pod_cloud.gpu_per_hour_micros);
    const balTxt = ovData.has_balance_scope
      ? `${formatMoneyMicros(Math.round(Number(ovData.balance_usd || 0) * 1e6))} (RunPod balance)`
      : 'Balance scope not granted on key';
    main.innerHTML = `
      ${V.ovLoading && !V.overview ? '<div class="pc-note">Loading pod status…</div>' : ''}
      ${V.ovError ? `<div class="pc-note ${V.overview ? 'warn' : 'err'}">${esc(V.ovError)} <button type="button" class="pc-btn sm" data-ov-retry style="margin-left:8px">Retry</button></div>` : ''}
      <div class="pc-card" style="background:#ffffff">
        <div class="pc-card-title">
          <span>Connection &amp; live billing</span>
          <a href="https://console.runpod.io/pods" target="_blank" rel="noopener" style="font-size:12px;color:#1d5bb8;font-weight:500">RunPod Pods console ↗</a>
        </div>
        <div class="pc-row" style="margin-bottom:10px">
          <span class="pc-pill ${st.has_runpod ? 'ok' : 'warn'}">${st.has_runpod ? 'RunPod key saved · ' + esc(st.runpod_mask || '') : 'RunPod API key not saved'}</span>
          <input type="password" class="pc-inp" style="flex:1;min-width:200px;padding:5px 9px;font-size:11.5px" data-ps-rp-key placeholder="New RunPod API key (rpa_… — leave blank to test saved key)" autocomplete="off" />
          <button type="button" class="pc-btn primary sm" data-ps-connect>Connect / Test RunPod</button>
        </div>
        <div class="pc-grid3">
          <div><div class="pc-metric" style="font-size:14px">${esc(balTxt.split(' (')[0])}</div><div class="pc-metric-sub">${esc(ovData.has_balance_scope ? '(RunPod balance)' : 'Balance scope not granted on key')}</div></div>
          <div><div class="pc-metric">${esc(formatMoneyMicros(Number(ovData.burn_hourly_usd_micros) || 0))}/hr</div><div class="pc-metric-sub">Live GPU burn across running pods</div></div>
          <div><div class="pc-metric">${esc(formatMoneyMicros(Number((ovData.pod_cloud && ovData.pod_cloud.session_est_cost_micros) || 0)))}</div><div class="pc-metric-sub">Estimated GPU session spend</div></div>
        </div>
        <div class="pc-hint" style="margin-top:6px">Pod lane rate: ${esc(rateTxt)} · Active uploads: ${Number(ovData.active_uploads && ovData.active_uploads.length || 0)} · LoRA downloads: ${Number(ovData.lora_jobs_active || 0)} · Pod jobs: ${Number(ovData.running_pod_jobs || 0)}</div>
      </div>
      ${currencyCardHtml()}
      ${limitsCardHtml()}
      ${volumeCardHtml()}
      ${podCardHtml()}
      ${termsHtml()}
    `;
    bindPodTabEvents(main);

    if (tickTimer) clearInterval(tickTimer);
    tickTimer = setInterval(() => {
      if (closed || !ov.root.isConnected || V.tab !== 'pod') return;
      const el = ov.root.querySelector('[data-ps-idle-countdown]');
      if (el) el.textContent = computeCountdownText();
    }, 1000);
    ov.onCleanup(() => { if (tickTimer) { clearInterval(tickTimer); tickTimer = null; } });
  }

  function bindPodTabEvents(main) {
    const rtry = main.querySelector('[data-ov-retry]');
    if (rtry) rtry.onclick = () => refreshOverview();

    const limCapInp = main.querySelector('[data-lim-cap-usd]');
    if (limCapInp) limCapInp.oninput = () => {
      const h = main.querySelector('[data-lim-cap-hint]');
      if (h) h.textContent = `≈ ${formatMoneyMicros(Math.round((Number(limCapInp.value) || 0) * 1e6))}/hr — auto GPU fallback never exceeds this cap`;
    };
    const ogBtn = main.querySelector('[data-pod-open-gpu]');
    if (ogBtn) ogBtn.onclick = () => switchTab('gpu');

    const limSave = main.querySelector('[data-lim-save]');
    if (limSave) limSave.onclick = async () => {
      const enabled = !!main.querySelector('[data-lim-enabled]').checked;
      const idle = Math.round(Number(main.querySelector('[data-lim-idle]').value));
      const lease = Math.round(Number(main.querySelector('[data-lim-lease]').value));
      const maxRender = Math.round(Number(main.querySelector('[data-lim-max-render]').value));
      const srvTimeout = Math.round(Number(main.querySelector('[data-lim-srv-timeout]').value));
      const profile = main.querySelector('[data-lim-profile]').value;
      if (!(idle >= 60 && idle <= 7200)) { toast('Idle auto-shutdown seconds must be 60–7200', true); return; }
      if (!(lease >= 120 && lease <= 7200)) { toast('Controller lease seconds must be at least 120 (max 7200)', true); return; }
      if (!(maxRender >= 60 && maxRender <= 86400)) { toast('Max pod render seconds must be 60–86400', true); return; }
      if (!(srvTimeout >= 60 && srvTimeout <= 86400)) { toast('Max serverless job seconds must be 60–86400', true); return; }
      const capUsdInpVal = Number((main.querySelector('[data-lim-cap-usd]') || {}).value);
      if (!(capUsdInpVal >= 0.2 && capUsdInpVal <= 1000)) { toast('Max GPU hourly cap must be $0.20–$1000 per hour', true); return; }
      const capCentsNew = Math.round(capUsdInpVal * 100);
      limSave.disabled = true;
      try {
        await patchSettings({
          runpod_pod_enabled: enabled,
          runpod_pod_idle_seconds: idle,
          runpod_pod_lease_seconds: lease,
          runpod_pod_setup_profile: profile === 'image_only' ? 'image_only' : 'video',
          pod_max_render_seconds: maxRender,
          runpod_serverless_timeout_seconds: srvTimeout,
          runpod_pod_max_hour_cents: capCentsNew,
        });
        V.settings = S.settings || V.settings;
        try { S.models = await api('/api/v1/models'); } catch {}
        toast('Pod & generation limits saved');
        await refreshOverview(true);
        if (!closed && V.tab === 'pod') renderMain();
      } catch (e) {
        toast(e.message || 'Could not save pod limits', true, 6000);
        limSave.disabled = false;
      }
    };

    const curSel = main.querySelector('[data-ps-currency]');
    if (curSel) curSel.onchange = async () => {
      try {
        await patchSettings({ currency_display: curSel.value });
        V.settings = S.settings || V.settings;
        await refreshOverview(true);
        renderMain();
        toast(`Currency switched to ${curSel.value}`);
      } catch (e) { toast(e.message || 'Could not switch currency', true); renderMain(); }
    };
    const fxAuto = main.querySelector('[data-ps-fx-auto]');
    if (fxAuto) fxAuto.onchange = async () => {
      try { await patchSettings({ fx_auto_update: !!fxAuto.checked }); V.settings = S.settings; renderMain(); toast(fxAuto.checked ? 'FX auto-update enabled' : 'FX auto-update disabled'); }
      catch (e) { toast(e.message || 'Could not save FX setting', true); renderMain(); }
    };
    const fxSave = main.querySelector('[data-ps-save-rate]');
    if (fxSave) fxSave.onclick = async () => {
      const val = Number(main.querySelector('[data-ps-manual-rate]').value);
      if (!(val >= 10 && val <= 10000)) { toast('Enter a valid ₹ per $1 rate (10–10,000)', true); return; }
      try {
        await patchSettings({ usd_inr_milli: Math.round(val * 1000), fx_auto_update: false });
        V.settings = S.settings;
        await refreshOverview(true);
        renderMain();
        toast(`Manual exchange rate saved: ₹${val.toFixed(2)}/$ (auto-update off)`);
      } catch (e) { toast(e.message || 'Could not save rate', true, 5200); }
    };
    const fxRef = main.querySelector('[data-ps-fx-refresh]');
    if (fxRef) fxRef.onclick = async () => {
      fxRef.disabled = true;
      fxRef.textContent = 'Refreshing…';
      try {
        const r = await api('/api/v1/settings/fx-refresh', 'POST', {});
        await reloadSettings();
        if (r && r.source_time) S.fxSourceTime = r.source_time;
        V.settings = S.settings || {};
        try { window.dispatchEvent(new CustomEvent('flick:currency-changed')); } catch {}
        toast(r && r.message ? r.message : (r && r.ok ? 'Exchange rate refreshed' : 'Using last saved exchange rate'), !(r && r.ok), 5200);
        await refreshOverview(true);
        renderMain();
      } catch (e) {
        toast(e.message || 'FX refresh failed — keeping previous rate', true, 5200);
        fxRef.disabled = false;
        fxRef.textContent = 'Refresh live rate';
      }
    };

    const conBtn = main.querySelector('[data-ps-connect]');
    if (conBtn) conBtn.onclick = async () => {
      const keyInp = main.querySelector('[data-ps-rp-key]');
      const typed = keyInp ? keyInp.value.trim() : '';
      conBtn.disabled = true;
      conBtn.textContent = 'Testing…';
      try {
        if (typed) await patchSettings({ runpod_key: typed });
        const r = await jfetch('/api/v1/runpod-pod/connect', { runpod_key: '' });
        V.settings = S.settings || {};
        if (r && r.ok) {
          toast(r.message || `Connected — ${r.volumes_count || 0} volumes, ${r.pods_count || 0} pods`, false, 4500);
          if (keyInp) keyInp.value = '';
        } else {
          toast((r && r.message) || 'Connection test did not succeed', true, 6000);
        }
        await refreshOverview(true);
        renderMain();
        try { S.models = await api('/api/v1/models'); } catch {}
      } catch (e) {
        conBtn.disabled = false;
        conBtn.textContent = 'Connect / Test RunPod';
        toast(e.code === 'runpod_key_invalid' ? 'RunPod API key is invalid or lacks permissions: ' + e.message : (e.message || 'RunPod connection failed'), true, 6500);
      }
    };

    const volEnsure = main.querySelector('[data-vol-ensure]');
    if (volEnsure) volEnsure.onclick = async () => {
      const pv = (V.overview && V.overview.pod_volume) || {};
      const sizeGb = Number(pv.size_gb) || Number(V.settings.runpod_pod_volume_gb) || 150;
      const perGb = Number(pv.std_price_per_gb_month_micros) || 90000;
      const dcIds = (V.gpuData && Array.isArray(V.gpuData.data_centers)) ? V.gpuData.data_centers.map(d => d && d.id).filter(Boolean) : [];
      const ok = await confirmOverlay({
        title: 'Create / Ensure shared network volume',
        width: 'min(560px, 95vw)',
        maxWidth: '560px',
        zIndex: studioZ + 20,
        html: `<p>Find or create your shared network volume (~<b>${esc(formatMoneyMicros(sizeGb * perGb))}/month</b> at ${esc(String(sizeGb))} GB). Existing volumes are matched first.</p>
          <label class="pc-lbl">Initial size (GB)</label>
          <input type="number" class="pc-inp" style="width:140px" min="10" max="4096" step="1" data-vol-new-size value="${esc(sizeGb)}" />
          <div class="pc-hint">Minimum 10 GB (150 GB recommended for full video profile); only used when creating a new volume.</div>
          <label class="pc-lbl">Data center (optional)</label>
          <input type="text" class="pc-inp" style="width:180px" data-vol-new-dc list="ps-vol-dc-list" placeholder="Leave blank for auto-pick" />
          <datalist id="ps-vol-dc-list">${dcIds.map(id => `<option value="${esc(id)}"></option>`).join('')}</datalist>
          <div class="pc-hint">Leave blank for auto-pick best DC — e.g. <code>US-TX-3</code>. Volume DC must match future pod DC.</div>
          <label class="pc-lbl">Volume type</label>
          <select class="pc-sel" style="width:100%" data-vol-new-type>
            <option value="STANDARD" selected>STANDARD — standard network volume (lower cost)</option>
            <option value="HIGH_PERFORMANCE">HIGH_PERFORMANCE — faster I/O (costs more per GB)</option>
          </select>
          <div class="pc-note">First setup takes ~20–40 min on GPU (you are billed for GPU time while it installs). Later auto-starts on this volume take ~2–5 min. Volume is never deleted automatically.</div>`,
        okText: 'Create / Ensure volume',
        onOk: async (bodyEl) => {
          const sz = Math.round(Number(bodyEl.querySelector('[data-vol-new-size]').value));
          const dc = bodyEl.querySelector('[data-vol-new-dc]').value.trim();
          const vt = bodyEl.querySelector('[data-vol-new-type]').value === 'HIGH_PERFORMANCE' ? 'HIGH_PERFORMANCE' : 'STANDARD';
          if (!(sz >= 10 && sz <= 4096)) { toast('Initial volume size must be 10–4096 GB', true); return false; }
          const r = await jfetch('/api/v1/runpod-pod/volume', { action: 'ensure', size_gb: sz, data_center: dc, volume_type: vt });
          toast(r.message || 'Network volume ready', false, 4800);
          return true;
        },
      });
      if (ok) { await refreshOverview(true); renderMain(); }
    };
    const volSelBtn = main.querySelector('[data-vol-select]');
    if (volSelBtn) volSelBtn.onclick = async () => {
      const vid = main.querySelector('[data-vol-select-id]').value.trim();
      if (!vid) { toast('Enter a network volume ID first', true); return; }
      volSelBtn.disabled = true;
      try {
        const r = await jfetch('/api/v1/runpod-pod/volume', { action: 'select', volume_id: vid });
        toast(r.message || 'Network volume selected');
        await refreshOverview(true);
        renderMain();
      } catch (e) { toast(e.message || 'Could not select volume', true, 6000); volSelBtn.disabled = false; }
    };
    const volGrow = main.querySelector('[data-vol-grow]');
    if (volGrow) volGrow.onclick = async () => {
      const pv = (V.overview && V.overview.pod_volume) || {};
      const curSize = Number(pv.size_gb) || 0;
      const newSize = Math.round(Number(main.querySelector('[data-vol-grow-gb]').value));
      if (!newSize || newSize < curSize) { toast(`New size must be at least current ${curSize} GB (volumes cannot shrink)`, true); return; }
      if (newSize === curSize) { toast('New size equals current volume size — enter a larger GB value', true); return; }
      const perGb = Number(pv.std_price_per_gb_month_micros) || 90000;
      const ok = await confirmOverlay({
        title: 'Grow network volume?',
        html: `Grow from <b>${curSize} GB</b> to <b>${newSize} GB</b>. New monthly storage cost: <b>~${esc(formatMoneyMicros(newSize * perGb))}/month</b> (up from ~${esc(formatMoneyMicros(curSize * perGb))}/month). Network volume growth is permanent (cannot shrink later).`,
        okText: `Grow to ${newSize} GB`,
        onOk: async () => {
          const r = await jfetch('/api/v1/runpod-pod/volume', { action: 'grow', size_gb: newSize });
          toast(r.message || 'Volume grow requested');
          return true;
        },
      });
      if (ok) { await refreshOverview(true); renderMain(); }
    };
    const volDel = main.querySelector('[data-vol-delete]');
    if (volDel) volDel.onclick = async () => {
      const pv = (V.overview && V.overview.pod_volume) || {};
      const vname = pv.volume_name || pv.volume_id || '';
      const typed = await typedConfirmOverlay({
        title: 'Delete network volume permanently?',
        danger: true,
        expectedName: vname,
        okText: 'Delete network volume',
        inputLabel: `Type volume name "${vname}" to confirm`,
        html: `<div class="pc-note err">All model weights, checkpoints and LoRAs stored on this volume will be <b>permanently deleted</b> from RunPod storage. This action cannot be undone.</div>`,
      });
      if (!typed) return;
      try {
        const r = await jfetch('/api/v1/runpod-pod/volume', { action: 'delete', confirm_name: typed });
        toast(r.message || 'Network volume delete requested', false, 5200);
        await refreshOverview(true);
        renderMain();
      } catch (e) {
        if (e.code === 'volume_in_use' || e.status === 409) toast('Volume is attached to a pod — shut down or unassign the pod first, then retry. (' + e.message + ')', true, 7000);
        else toast(e.message || 'Could not delete volume', true, 6000);
      }
    };

    const cGpu = main.querySelector('[data-pod-create-gpu]');
    if (cGpu) cGpu.onchange = () => { V.createGpu = cGpu.value; };
    const cBtn = main.querySelector('[data-pod-create]');
    if (cBtn) cBtn.onclick = async () => {
      cBtn.disabled = true;
      try {
        await jfetch('/api/v1/runpod-pod/create', { gpu_id: cGpu ? cGpu.value : '', size_gb: Number(V.settings.runpod_pod_volume_gb) || 150 });
        toast('Pod creation started — tracking progress below', false, 4500);
        await refreshOverview(true);
      } catch (e) {
        toast(e.message || 'Could not start pod creation', true, 6500);
        if (e.code === 'h3_terms_required') toast('Accept MiniMax H3 video terms in the licenses card below first.', true, 6500);
      }
    };
    const fpBtn = main.querySelector('[data-pod-fetch-pods]');
    if (fpBtn) fpBtn.onclick = () => switchTab('select');
    const bfBtn = main.querySelector('[data-pod-browse-files]');
    if (bfBtn) bfBtn.onclick = () => switchTab('files');
    const iwBtn = main.querySelector('[data-pod-import-wf]');
    if (iwBtn) iwBtn.onclick = async () => {
      try {
        const m = await import('./pod_workflows_ui.js');
        m.openImportWorkflowModal({
          projectId: S.projectId || '',
          zIndex: studioZ + 60,
          openLibraryOnSave: true,
          onSaved: async () => { try { await refreshOverview(true); } catch {} },
        });
      } catch (e) { toast(e.message || 'Could not open workflow import', true, 5000); }
    };

    const wakeBtn = main.querySelector('[data-pod-wake]');
    if (wakeBtn) wakeBtn.onclick = async () => {
      wakeBtn.disabled = true;
      try {
        let allowManual = false;
        const pc = (V.overview && V.overview.pod_cloud) || {};
        if (pc.mode !== 'auto' && pc.pod_id) {
          try {
            const pl = await jfetch('/api/v1/runpod-pod/pods', null, 'GET');
            const item = pl && Array.isArray(pl.items) ? pl.items.find(p => p.id === pc.pod_id) : null;
            if (item && item.status === 'EXITED') {
              const ok = await confirmOverlay({
                title: 'Restart stopped manual pod?',
                html: `Pod <b>${esc(item.name || item.id)}</b> is currently EXITED (not deleted). Restarting on RunPod may <strong>not get the same GPU model</strong> if your original host has no free stock.`,
                okText: 'Restart pod anyway',
              });
              if (!ok) { wakeBtn.disabled = false; return; }
              allowManual = true;
            }
          } catch {}
        }
        const body = allowManual ? { allow_manual_start: true } : {};
        await jfetch('/api/v1/runpod-pod/wake', body);
        toast('Pod wake / pre-warm requested');
        await refreshOverview(true);
      } catch (e) {
        if (/EXITED|manual.*start|allow_manual_start/i.test(e.message || '')) {
          const ok = await confirmOverlay({
            title: 'Start manual pod?',
            html: `${esc(e.message)}<br/><br/>Restarting a manual pod may not get the same GPU model.`,
            okText: 'Start pod',
          });
          if (ok) {
            try { await jfetch('/api/v1/runpod-pod/wake', { allow_manual_start: true }); await refreshOverview(true); }
            catch (e2) { toast(e2.message || 'Wake failed', true); }
          }
        } else {
          toast(e.message || 'Wake failed', true, 6000);
        }
      }
      if (!closed && V.tab === 'pod') renderMain();
    };

    const pinBtn = main.querySelector('[data-pod-pin]');
    if (pinBtn) pinBtn.onclick = async () => {
      const pc = (V.overview && V.overview.pod_cloud) || {};
      const pinned = Number(pc.pin_until_ns) > 0 && Number(pc.pin_until_ns) / 1e6 > nowServerMs();
      pinBtn.disabled = true;
      try {
        await jfetch('/api/v1/runpod-pod/pin', { minutes: pinned ? 0 : 30 });
        toast(pinned ? 'Keep-awake pin cleared' : 'Pod pinned awake for 30 minutes');
        await refreshOverview(true);
      } catch (e) { toast(e.message || 'Pin failed', true); pinBtn.disabled = false; }
    };

    const doShutdownAction = async (action, btn) => {
      if (btn) btn.disabled = true;
      const labelMap = {
        stop: { busyTitle: 'A render is running — force stop compute anyway?', busyOk: 'Force stop compute', okToast: 'Stop compute requested — pod kept (EXITED), compute billing stops', errToast: 'Stop compute failed' },
        restart: { busyTitle: 'A render is running — force restart pod anyway?', busyOk: 'Force restart pod', okToast: 'Restart pod requested — container restarting, volume data kept', errToast: 'Restart pod failed' },
        terminate: { busyTitle: 'A render is running — force terminate pod anyway?', busyOk: 'Force terminate pod', okToast: 'Terminate pod requested — RunPod pod object deleted (volume data kept)', errToast: 'Terminate pod failed' },
      };
      const lm = labelMap[action] || labelMap.terminate;
      const send = force => jfetch('/api/v1/runpod-pod/shutdown', { force, action });
      try {
        await send(false);
        toast(lm.okToast, false, 5200);
        await refreshOverview(true);
        if (!closed && V.tab === 'pod') renderMain();
      } catch (e) {
        if (btn) btn.disabled = false;
        if (e.status === 409 && (e.code === 'pod_busy' || /busy|running/i.test(e.message || ''))) {
          const ok = await confirmOverlay({
            title: lm.busyTitle,
            zIndex: studioZ + 40,
            html: `${esc(e.message || 'Pod has running jobs.')}<br/><br/>Your network volume and all downloaded models are kept safely on RunPod storage.`,
            okText: lm.busyOk,
            danger: action !== 'restart',
          });
          if (ok) {
            try {
              await send(true);
              toast('Force ' + action + ' requested', false, 5200);
              await refreshOverview(true);
              if (!closed && V.tab === 'pod') renderMain();
            } catch (e2) { toast(e2.message || lm.errToast, true, 6000); }
          }
        } else {
          toast(e.message || lm.errToast, true, 6000);
        }
      }
    };

    const stopBtn = main.querySelector('[data-pod-stop]');
    if (stopBtn) stopBtn.onclick = () => doShutdownAction('stop', stopBtn);
    const restartBtn = main.querySelector('[data-pod-restart]');
    if (restartBtn) restartBtn.onclick = async () => {
      const ok = await confirmOverlay({
        title: 'Restart pod container?',
        zIndex: studioZ + 40,
        html: 'RunPod restarts the pod container. <b>Network volume data is kept</b>, but anything outside the volume in the container filesystem is lost and any active render is interrupted.',
        okText: 'Restart pod',
      });
      if (ok) doShutdownAction('restart', restartBtn);
    };
    const sdBtn = main.querySelector('[data-pod-shutdown]');
    if (sdBtn) sdBtn.onclick = async () => {
      const ok = await confirmOverlay({
        title: 'Terminate pod (delete pod object)?',
        zIndex: studioZ + 40,
        danger: true,
        okText: 'Terminate pod (delete)',
        html: 'This calls <b>RunPod DELETE</b> and permanently removes the pod object on RunPod. Compute billing for this pod stops. <b>Network volume data is kept</b>. Use <b>Stop compute</b> instead if you want to keep and resume this pod later.',
      });
      if (ok) doShutdownAction('terminate', sdBtn);
    };

    const pinCustomBtn = main.querySelector('[data-pod-pin-custom]');
    if (pinCustomBtn) pinCustomBtn.onclick = async () => {
      const inp = main.querySelector('[data-pod-pin-mins]');
      const mins = Math.round(Number(inp && inp.value));
      if (!(mins >= 5 && mins <= 720)) { toast('Pin minutes must be 5–720', true); return; }
      pinCustomBtn.disabled = true;
      try {
        await jfetch('/api/v1/runpod-pod/pin', { minutes: mins });
        toast(`Pod pinned awake for ${mins} minutes`);
        await refreshOverview(true);
      } catch (e) { toast(e.message || 'Pin failed', true); pinCustomBtn.disabled = false; }
    };

    const unBtn = main.querySelector('[data-pod-unassign]');
    if (unBtn) unBtn.onclick = async () => {
      const ok = await confirmOverlay({
        title: 'Unassign manual pod from Flick?',
        html: 'Disconnects Flick from this pod — the pod is <strong>NOT deleted</strong> and keeps running on RunPod until you stop it in your RunPod console. Its storage/compute billing continues until you stop it.',
        okText: 'Unassign pod',
      });
      if (!ok) return;
      try {
        await jfetch('/api/v1/runpod-pod/unassign', {});
        toast('Unassigned from Flick — pod was not deleted');
        await refreshOverview(true);
      } catch (e) { toast(e.message || 'Unassign failed', true); }
    };

    const atCb = main.querySelector('[data-pod-autoterm]');
    if (atCb) atCb.onchange = async () => {
      const pc = (V.overview && V.overview.pod_cloud) || {};
      atCb.disabled = true;
      try {
        await jfetch('/api/v1/runpod-pod/select', {
          pod_id: pc.pod_id,
          allow_auto_terminate_set: true,
          allow_auto_terminate: atCb.checked,
        });
        await refreshOverview(true);
        toast(atCb.checked ? 'Auto-stop on idle enabled (stops compute, keeps pod)' : 'Auto-stop on idle disabled', false, 3600);
      } catch (e) { toast(e.message || 'Could not update auto-terminate', true); atCb.checked = autoTerm; atCb.disabled = false; }
    };

    const adBtn = main.querySelector('[data-pod-adopt]');
    if (adBtn) adBtn.onclick = async () => {
      adBtn.disabled = true;
      try {
        await adoptFlow();
        await refreshOverview(true);
      } catch (e) {
        toast(e.message || 'Helper setup failed to start', true, 6500);
        adBtn.disabled = false;
      }
    };

    const h3vBtn = main.querySelector('[data-term-h3v]');
    if (h3vBtn) h3vBtn.onclick = async () => {
      const ok = await showH3VideoTermsModal(studioZ + 60);
      if (ok) { toast('MiniMax H3 video terms accepted'); await refreshOverview(true); }
    };
    const hfSave = main.querySelector('[data-ltx-hf-save]');
    if (hfSave) hfSave.onclick = async () => {
      const inp = main.querySelector('[data-ltx-hf-inp]');
      const tok = inp ? inp.value.trim() : '';
      if (!tok) { toast('Paste a Hugging Face token first', true); return; }
      try {
        await patchSettings({ hf_token: tok });
        V.settings = S.settings || V.settings;
        if (inp) inp.value = '';
        toast('Hugging Face token saved');
        await refreshOverview(true);
      } catch (e) { toast(e.message || 'Could not save HF token', true); }
    };
    const hfConf = main.querySelector('[data-ltx-hf-confirm]');
    if (hfConf) hfConf.onclick = async () => {
      const cb = main.querySelector('[data-ltx-hf-cb]');
      const inp = main.querySelector('[data-ltx-hf-inp]');
      if (!cb || !cb.checked) { toast('Tick the confirmation box after accepting LTX-2.5 license on Hugging Face', true); return; }
      hfConf.disabled = true;
      try {
        const tok = inp ? inp.value.trim() : '';
        if (tok) await patchSettings({ hf_token: tok });
        await jfetch('/api/v1/runpod-pod/terms', { kind: 'ltx_hf' });
        toast('LTX 2.5 Hugging Face license confirmed');
        await refreshOverview(true);
      } catch (e) {
        toast(e.message || 'Could not confirm LTX license', true, 6500);
        hfConf.disabled = false;
        if (e.code === 'hf_token_missing' && inp) inp.focus();
      }
    };
  }

  async function selectWithResetConfirm(podId, extra = {}, knownName = '') {
    try {
      return await jfetch('/api/v1/runpod-pod/select', { pod_id: podId, ...extra });
    } catch (e) {
      if (e.status === 409 && e.code === 'reset_confirmation_required') {
        const pc = (V.overview && V.overview.pod_cloud) || {};
        const podName = knownName || pc.pod_name || pc.pending_pod_name || '';
        const typed = await typedConfirmOverlay({
          title: 'Reset pod container to attach volume & port 8189',
          expectedName: podName || undefined,
          okText: 'Reset pod & attach',
          inputLabel: podName ? `Type pod name "${podName}" to confirm` : 'Type the exact pod name to confirm',
          zIndex: studioZ + 30,
          html: `<div class="pc-note warn">${esc(e.message)}</div>
            <div style="font-size:12px;color:#374151;line-height:1.55">RunPod will reset the pod container filesystem (ephemeral/non-volume data is erased). Your shared network volume data is preserved. Port <code>8189/http</code> and the volume mount will be attached during the reset.</div>`,
        });
        if (!typed) throw new Error('Selection cancelled — reset confirmation not entered');
        return await jfetch('/api/v1/runpod-pod/select', { pod_id: podId, ...extra, confirm_reset_name: typed });
      }
      throw e;
    }
  }

  async function adoptFlow() {
    const pc = (V.overview && V.overview.pod_cloud) || {};
    try {
      const r = await jfetch('/api/v1/runpod-pod/adopt-setup', { step: 'auto' });
      V.adoptActive = true;
      toast('Helper setup started — tracking progress in the pod status card', false, 5200);
      syncOverviewPolling();
      return r;
    } catch (e) {
      if (e.status === 409 && e.code === 'reset_confirmation_required') {
        const podName = pc.pod_name || pc.pending_pod_name || '';
        const typed = await typedConfirmOverlay({
          title: 'Reset pod to install Flick helper?',
          expectedName: podName || undefined,
          okText: 'Confirm reset & install helper',
          inputLabel: podName ? `Type pod name "${podName}" to confirm` : 'Type exact pod name to confirm',
          zIndex: studioZ + 30,
          html: `<div class="pc-note warn">${esc(e.message)}</div>
            <div style="font-size:12px;color:#374151;line-height:1.55">Helper setup needs the volume mounted and port <code>8189/http</code> open. Confirming resets the pod container (non-volume data erased) and installs the Flick gate/bootstrap scripts.</div>`,
        });
        if (!typed) throw new Error('Helper setup cancelled');
        const r = await jfetch('/api/v1/runpod-pod/adopt-setup', { confirm_pod_name: typed });
        V.adoptActive = true;
        toast('Helper setup started — tracking progress', false, 5200);
        syncOverviewPolling();
        return r;
      }
      throw e;
    }
  }

  // ── Select Pod tab ──────────────────────────────────────────────────────

  async function loadPods() {
    V.podsLoading = true;
    V.podsError = '';
    if (V.tab === 'select') renderMain();
    try {
      const res = await jfetch('/api/v1/runpod-pod/pods', null, 'GET');
      V.pods = (res && Array.isArray(res.items)) ? res.items : [];
      V.podsLoadedOnce = true;
    } catch (e) {
      V.podsError = e.message || 'Could not fetch pods from RunPod';
    }
    V.podsLoading = false;
    if (!closed && V.tab === 'select') renderMain();
  }

  function podRowsFiltered() {
    const q = V.podSearch.trim().toLowerCase();
    return V.pods.filter(p => {
      if (V.podFilter === 'compatible' && !p.compatible) return false;
      if (!V.podShowStopped && String(p.status || '').toUpperCase() !== 'RUNNING') return false;
      if (q) {
        const hay = `${p.name || ''} ${p.gpu_id || ''} ${p.id || ''} ${p.data_center || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function podRowsHtml() {
    const list = podRowsFiltered();
    if (!list.length) {
      return `<tr><td colspan="9" style="text-align:center;padding:24px;color:#667085">${V.podsLoading ? 'Fetching pods from RunPod…' : (V.podsLoadedOnce ? 'No pods match these filters.' : 'Click "Fetch available pods" to list your RunPod account pods.')}</td></tr>`;
    }
    return list.map(p => {
      const running = String(p.status || '').toUpperCase() === 'RUNNING';
      const rateMicros = Math.round(Number(p.cost_usd_per_hour || 0) * 1e6);
      const reason = p.reason || p.incompatible_reason || '';
      const acts = Array.isArray(p.actions) ? p.actions.map(a => String(a || '').toLowerCase()) : [];
      const rowActBtns = [];
      if (acts.includes('stop')) rowActBtns.push(`<button type="button" class="pc-btn sm" data-ps-row-act="stop" data-pod-id="${esc(p.id)}" title="Stop compute — pod kept (EXITED)">Stop</button>`);
      if (acts.includes('start')) rowActBtns.push(`<button type="button" class="pc-btn sm" data-ps-row-act="start" data-pod-id="${esc(p.id)}" title="Start this stopped pod">Start</button>`);
      if (acts.includes('restart')) rowActBtns.push(`<button type="button" class="pc-btn sm" data-ps-row-act="restart" data-pod-id="${esc(p.id)}" title="Restart pod container (volume kept)">Restart</button>`);
      return `<tr>
        <td><b>${esc(p.name || p.id)}</b><div class="pc-hint" style="margin:1px 0 0;font-family:monospace;font-size:10px">${esc(p.id)}</div></td>
        <td style="font-size:11.5px">${esc(p.gpu_id || '—')}</td>
        <td style="font-size:11.5px">${esc(p.cloud || (p.is_secure ? 'SECURE' : ''))}</td>
        <td style="font-size:11.5px">${esc(p.data_center || '—')}</td>
        <td style="white-space:nowrap;font-weight:600">${esc(formatMoneyMicros(rateMicros))}/hr</td>
        <td><span class="pc-pill ${running ? 'ok' : ''}">${esc(p.status || '—')}</span><div class="pc-hint" style="margin:3px 0 0">${running ? 'GPU billing active' : (String(p.status).toUpperCase() === 'EXITED' ? 'Stopped — storage only' : '')}</div></td>
        <td style="font-size:11px">${p.volume_mounted ? '<span class="pc-pill info">Shared volume</span>' : '<span class="pc-pill">Other/no volume</span>'}</td>
        <td style="font-size:11px;max-width:210px">${p.compatible ? '<span class="pc-pill ok">Compatible</span>' : `<span class="pc-pill">Incompatible</span><div class="pc-hint" style="margin:3px 0 0">${esc(reason)}</div>`}</td>
        <td><div style="display:flex;flex-direction:column;gap:4px;align-items:flex-start">
          <button type="button" class="pc-btn sm ${p.compatible ? 'primary' : ''}" data-ps-sel-pod="${esc(p.id)}" data-name="${esc(p.name || '')}" ${p.compatible ? '' : 'disabled'} title="${esc(reason || (p.compatible ? 'Select this pod for the Minimax lane' : 'Incompatible'))}">Select</button>
          ${rowActBtns.length ? `<div style="display:flex;gap:4px;flex-wrap:wrap">${rowActBtns.join('')}</div>` : ''}
        </div></td>
      </tr>`;
    }).join('');
  }

  function renderSelectTab(main) {
    main.innerHTML = `
      <div class="pc-card">
        <div class="pc-between" style="margin-bottom:8px">
          <b style="font-size:13.5px">Select an existing RunPod pod</b>
          <div class="pc-row">
            <a href="https://console.runpod.io/pods" target="_blank" rel="noopener" style="font-size:11.5px;color:#1d5bb8">Manage on RunPod ↗</a>
            <button type="button" class="pc-btn primary sm" data-pl-fetch ${V.podsLoading ? 'disabled' : ''}>${V.podsLoading ? 'Fetching…' : 'Fetch available pods'}</button>
          </div>
        </div>
        <div class="pc-row" style="font-size:12px;color:#374151;gap:14px">
          <label style="display:inline-flex;align-items:center;gap:5px">Show
            <select class="pc-sel" data-pl-filter style="padding:4px 8px">
              <option value="all" ${V.podFilter === 'all' ? 'selected' : ''}>All pods</option>
              <option value="compatible" ${V.podFilter === 'compatible' ? 'selected' : ''}>Compatible only</option>
            </select>
          </label>
          <label style="display:inline-flex;align-items:center;gap:5px;cursor:pointer"><input type="checkbox" data-pl-stopped ${V.podShowStopped ? 'checked' : ''} /> Show stopped (EXITED)</label>
          <input type="text" class="pc-inp" data-pl-search placeholder="Search name / GPU / DC…" value="${esc(V.podSearch)}" style="margin-left:auto;padding:4px 8px;width:210px" />
        </div>
        <div class="pc-hint" style="margin-top:8px">Only <b>Secure Cloud</b> pods in the shared volume's data center can attach your network volume. Selecting a pod without port <code>8189/http</code> or the shared volume prompts for explicit name-confirmed container reset. External manual pods default to <b>Auto-terminate OFF</b> unless you opt in.</div>
      </div>
      ${V.podsError ? `<div class="pc-note err">${esc(V.podsError)}</div>` : ''}
      <div class="pc-card" style="padding:0;overflow:hidden">
        <div style="overflow:auto;max-height:56vh">
          <table class="pc-table">
            <thead><tr><th>Name / ID</th><th>GPU</th><th>Cloud</th><th>DC</th><th>Rate</th><th>Status</th><th>Volume</th><th>Compatibility</th><th></th></tr></thead>
            <tbody data-pl-rows>${podRowsHtml()}</tbody>
          </table>
        </div>
      </div>
    `;
    main.querySelector('[data-pl-fetch]').onclick = () => loadPods();
    main.querySelector('[data-pl-filter]').onchange = e => { V.podFilter = e.target.value; refreshPodRows(); };
    main.querySelector('[data-pl-stopped]').onchange = e => { V.podShowStopped = e.target.checked; refreshPodRows(); };
    const qInp = main.querySelector('[data-pl-search]');
    qInp.oninput = () => { V.podSearch = qInp.value; refreshPodRows(); };
    bindPodSelectButtons(main);
  }

  function refreshPodRows() {
    const tb = ov.root.querySelector('[data-pl-rows]');
    if (tb) { tb.innerHTML = podRowsHtml(); bindPodSelectButtons(ov.root); }
  }

  function bindPodSelectButtons(rootEl) {
    rootEl.querySelectorAll('[data-ps-row-act]').forEach(b => {
      b.onclick = async () => {
        const act = b.dataset.psRowAct;
        const pid = b.dataset.podId || '';
        if (!pid) return;
        if (act === 'restart') {
          const ok = await confirmOverlay({
            title: 'Restart this pod?',
            zIndex: studioZ + 40,
            html: 'RunPod restarts the container. Network volume data is kept.',
            okText: 'Restart pod',
          });
          if (!ok) return;
        }
        b.disabled = true;
        try {
          if (act === 'start') {
            await jfetch('/api/v1/runpod-pod/wake', { allow_manual_start: true, pod_id: pid });
            toast('Start / wake requested for pod');
          } else {
            try {
              await jfetch('/api/v1/runpod-pod/shutdown', { force: false, action: act, pod_id: pid });
            } catch (e1) {
              if (e1.status === 409) {
                const okF = await confirmOverlay({ title: 'Pod is busy — force ' + act + '?', zIndex: studioZ + 40, okText: 'Force ' + act, danger: true, html: esc(e1.message || 'Pod has running jobs.') });
                if (!okF) { b.disabled = false; return; }
                await jfetch('/api/v1/runpod-pod/shutdown', { force: true, action: act, pod_id: pid });
              } else throw e1;
            }
            toast(act === 'stop' ? 'Stop compute requested — pod kept (EXITED)' : 'Restart pod requested');
          }
          await refreshOverview(true);
          await loadPods();
        } catch (e) {
          toast(e.message || `Could not ${act} pod`, true, 6000);
          b.disabled = false;
        }
      };
    });
    rootEl.querySelectorAll('[data-ps-sel-pod]').forEach(b => {
      b.onclick = async () => {
        const id = b.dataset.psSelPod;
        const name = b.dataset.name || '';
        b.disabled = true;
        try {
          await selectWithResetConfirm(id, {}, name);
          toast('Pod selected for Minimax lane', false, 4200);
          await refreshOverview(true);
          switchTab('pod');
        } catch (e) {
          if (e.message !== 'Selection cancelled — reset confirmation not entered') {
            toast(e.message || 'Could not select pod', true, 6500);
          }
          b.disabled = false;
        }
      };
    });
  }

  // ── GPU Offers tab ──────────────────────────────────────────────────────

  async function loadGpuOffers() {
    V.gpuLoading = true;
    V.gpuError = '';
    if (V.tab === 'gpu') renderMain();
    try {
      const res = await jfetch('/api/v1/runpod-pod/gpu-offers', null, 'GET');
      V.gpuData = res || { gpus: [], data_centers: [] };
      try { await reloadSettings(); V.settings = S.settings || V.settings; } catch {}
    } catch (e) {
      V.gpuError = e.message || 'Could not fetch GPU offers';
    }
    V.gpuLoading = false;
    if (!closed && V.tab === 'gpu') renderMain();
  }

  function gpuFiltered() {
    const gpus = (V.gpuData && Array.isArray(V.gpuData.gpus)) ? V.gpuData.gpus : [];
    const capUsd = (Number(V.gpuCapCents) || 120) / 100;
    return gpus.filter(g => Number(g.price_secure_usd) > 0 && (V.gpuShowAboveCap || Number(g.price_secure_usd) <= capUsd + 1e-9))
      .slice().sort((a, b) => Number(a.price_secure_usd) - Number(b.price_secure_usd));
  }

  function gpuRowsHtml() {
    const list = gpuFiltered();
    if (!list.length) {
      return `<tr><td colspan="6" style="text-align:center;padding:24px;color:#667085">${V.gpuLoading ? 'Loading GPU offers…' : 'No GPUs under this hourly cap. Raise the max hourly cap above or tick "Show GPUs above cap".'}</td></tr>`;
    }
    const dcs = (V.gpuData && Array.isArray(V.gpuData.data_centers)) ? V.gpuData.data_centers : [];
    return list.map(g => {
      const availDcs = dcs.filter(d => Array.isArray(d.available_gpu_ids) && d.available_gpu_ids.includes(g.id));
      const s3Dcs = availDcs.filter(d => d.s3_supported).length;
      const dcIds = Array.isArray(g.dc_ids) && g.dc_ids.length ? g.dc_ids : availDcs.map(d => d.id);
      const dcSummary = dcIds.slice(0, 4).map(esc).join(', ') + (dcIds.length > 4 ? ` +${dcIds.length - 4} more` : '');
      return `<tr>
        <td><b>${esc(g.name || g.id)}</b><div class="pc-hint" style="margin:1px 0 0;font-family:monospace;font-size:10px">${esc(g.id)}</div></td>
        <td>${esc(g.memory_gb || '—')} GB</td>
        <td style="font-weight:600;white-space:nowrap">${esc(formatMoneyMicros(Math.round(Number(g.price_secure_usd || 0) * 1e6)))}/hr</td>
        <td>${esc(g.availability || (availDcs.length ? availDcs.length + ' DCs' : '—'))}</td>
        <td style="font-size:11px">${dcSummary || '—'}<div class="pc-hint" style="margin:2px 0 0">${s3Dcs} DC(s) with GPU stock &amp; S3 support</div></td>
        <td><button type="button" class="pc-btn sm primary" data-gpu-create="${esc(g.id)}">Create pod with this GPU</button></td>
      </tr>`;
    }).join('');
  }

  function renderGpuTab(main) {
    const capUsd = (Number(V.gpuCapCents) / 100).toFixed(2);
    main.innerHTML = `
      <div class="pc-card">
        <div class="pc-card-title">
          <span>GPU offers (Secure Cloud with hourly cap)</span>
          <button type="button" class="pc-btn sm" data-gpu-refresh ${V.gpuLoading ? 'disabled' : ''}>${V.gpuLoading ? 'Loading…' : 'Refresh offers'}</button>
        </div>
        <div class="pc-row" style="font-size:12px;color:#374151">
          <label style="display:inline-flex;align-items:center;gap:6px">Max hourly cap ($/hr)
            <input type="number" class="pc-inp" step="0.05" min="0.1" style="width:90px;padding:4px 7px" data-gpu-cap-usd value="${esc(capUsd)}" />
          </label>
          <span class="pc-muted">≈ ${esc(formatMoneyMicros(Math.round(Number(V.gpuCapCents) * 10000)))}/hr at current FX</span>
          <button type="button" class="pc-btn sm" data-gpu-cap-save>Save cap</button>
          <label style="display:inline-flex;align-items:center;gap:5px;margin-left:auto;cursor:pointer"><input type="checkbox" data-gpu-show-above ${V.gpuShowAboveCap ? 'checked' : ''} /> Show GPUs above cap</label>
        </div>
        <div class="pc-hint" style="margin-top:6px">Flick's automatic GPU fallback never picks a pod above this hourly price cap. Rates below are Secure Cloud prices converted from USD to ${esc(S.currencyDisplay || 'INR')}.</div>
      </div>
      ${V.gpuError ? `<div class="pc-note err">${esc(V.gpuError)}</div>` : ''}
      <div class="pc-card" style="padding:0;overflow:hidden">
        <div style="overflow:auto;max-height:56vh">
          <table class="pc-table">
            <thead><tr><th>GPU</th><th>VRAM</th><th>Secure ${S.currencyDisplay === 'USD' ? '$' : '₹'}/hr</th><th>Availability</th><th>Data centers</th><th></th></tr></thead>
            <tbody data-gpu-rows>${gpuRowsHtml()}</tbody>
          </table>
        </div>
      </div>
    `;
    main.querySelector('[data-gpu-refresh]').onclick = () => loadGpuOffers();
    const capInp = main.querySelector('[data-gpu-cap-usd]');
    capInp.onchange = () => { V.gpuCapCents = Math.round(Number(capInp.value) * 100); const b = main.querySelector('[data-gpu-rows]'); if (b) b.innerHTML = gpuRowsHtml(); bindGpuRows(); };
    main.querySelector('[data-gpu-show-above]').onchange = e => { V.gpuShowAboveCap = e.target.checked; const b = main.querySelector('[data-gpu-rows]'); if (b) b.innerHTML = gpuRowsHtml(); bindGpuRows(); };
    main.querySelector('[data-gpu-cap-save]').onclick = async () => {
      const cents = Math.round(Number(main.querySelector('[data-gpu-cap-usd]').value) * 100);
      if (!(cents > 0)) { toast('Enter a positive hourly cap in USD', true); return; }
      try {
        await patchSettings({ runpod_pod_max_hour_cents: cents });
        V.gpuCapCents = cents;
        V.settings = S.settings || V.settings;
        renderMain();
        toast(`Saved max hourly GPU cap ${formatMoneyMicros(cents * 10000)}/hr`);
      } catch (e) { toast(e.message || 'Could not save cap', true); }
    };
    bindGpuRows();
  }

  function bindGpuRows() {
    ov.root.querySelectorAll('[data-gpu-create]').forEach(b => {
      b.onclick = async () => {
        b.disabled = true;
        try {
          await jfetch('/api/v1/runpod-pod/create', { gpu_id: b.dataset.gpuCreate, size_gb: Number(V.settings.runpod_pod_volume_gb) || 150 });
          toast('Pod creation started with selected GPU — tracking progress', false, 4800);
          await refreshOverview(true);
          switchTab('pod');
        } catch (e) { toast(e.message || 'Could not create pod with this GPU', true, 6500); b.disabled = false; }
      };
    });
  }

  // ── Files & LoRAs tabs ──────────────────────────────────────────────────

  function renderFilesTab(main) {
    const fbHost = document.createElement('div');
    main.appendChild(fbHost);
    const fb = mountFileBrowser(fbHost, { inTab: true, zIndex: studioZ, initialPath: 'models/loras', loraFamily: 'auto' });
    childMounts.push(fb);
  }

  function renderLorasTab(main) {
    const wrap = document.createElement('div');
    main.appendChild(wrap);
    const m = mountLoraStudio(wrap, { inTab: true, zIndex: studioZ, loraFamily: 'h3image' });
    childMounts.push(m);
  }

  tickTimer = null;
  activeStudio = {
    overlay: ov,
    isOpen: () => !closed && ov.root.isConnected,
    close: (r) => ov.close(r || 'programmatic'),
    switchTab: (t) => switchTab(t),
    setZIndex: (z) => {
      if (!(Number(z) > 0)) return;
      studioZ = Number(z);
      ov.root.style.zIndex = String(studioZ);
      document.body.appendChild(ov.root);
    },
    refreshOverview: () => refreshOverview(true),
  };

  ov.body.innerHTML = shellHtml();
  ov.body.dataset.shellReady = '1';
  renderMain();
  reloadSettings().then(() => {
    V.settings = S.settings || {};
    if (!closed && V.tab === 'pod') renderMain();
  }).catch(() => {});
  refreshOverview(false);

  return activeStudio;
}

import { api, esc, toast, mediaUrl, readFileAsB64 } from './api.js';
import { S } from './state.js';
import { CURATED_STYLES } from './curated_styles.js';

// Self-contained Image Studio UI module. Injects its own stylesheet link once so callers
// do not have to touch index.html (safe even if index.html also links it later).
if (typeof document !== 'undefined' && !document.querySelector('link[data-cs-image-studio]')) {
  const hasCss = Array.from(document.querySelectorAll('link[rel="stylesheet"]')).some(l =>
    (l.getAttribute('href') || '').includes('styles_ext_image_studio.css'));
  if (!hasCss) {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = '/styles_ext_image_studio.css';
    link.setAttribute('data-cs-image-studio', '1');
    document.head.appendChild(link);
  }
}

const CATEGORIES = ['Cinematic', 'Cartoon', 'Anime', 'Drawing', 'Illustration', 'Painting', '3D'];
const CATEGORY_PILLS = ['All', ...CATEGORIES];
let __csUid = 0;
function uid(prefix = 'cs') {
  __csUid += 1;
  return `${prefix}-${Date.now().toString(36)}-${__csUid}`;
}

const ICON_UPLOAD = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 16V4m0 0l-4 4m4-4l4 4M4 16v3a1 1 0 001 1h14a1 1 0 001-1v-3"/></svg>';
const ICON_IMAGE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9.5" r="1.6"/><path d="M21 16l-5-5-6 6-3-3-4 4"/></svg>';
const ICON_PALETTE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3a9 9 0 100 18c1.5 0 2-1 1.6-2.2-.4-1.3.4-2.3 1.8-2.3H18a3 3 0 003-3c0-5.8-4-10.5-9-10.5z"/><circle cx="7.5" cy="10.5" r="1"/><circle cx="10.5" cy="7" r="1"/><circle cx="15" cy="7.5" r="1"/></svg>';

// ────────────────────────────────────────────────────────────────────────────
// Cost helpers
// ────────────────────────────────────────────────────────────────────────────

const OPENAI_SIZE_TABLE = {
  '1:1':    { '1k': [1024, 1024], '2k': [1536, 1536], '4k': [2880, 2880] },
  '16:9':   { '1k': [1360, 768],  '2k': [2064, 1152], '4k': [3840, 2160] },
  '9:16':   { '1k': [768, 1360],  '2k': [1152, 2064], '4k': [2160, 3840] },
  '4:3':    { '1k': [1168, 880],  '2k': [1776, 1328], '4k': [3312, 2480] },
  '3:4':    { '1k': [880, 1168],  '2k': [1328, 1776], '4k': [2480, 3312] },
  '21:9':   { '1k': [1552, 656],  '2k': [2352, 1008], '4k': [3840, 1648] },
  '2.39:1': { '1k': [1584, 656],  '2k': [2384, 992],  '4k': [3840, 1600] },
};
const OPENAI_TOK_SQ = { low: 824, medium: 1449, high: 1756, xhigh: 3122, max: 7024 };
const OPENAI_TOK_WIDE = { low: 664, medium: 1132, high: 1372, xhigh: 2459, max: 5488 };

export function openaiSizeDimsJs(aspectRatio, resolution) {
  const ar = String(aspectRatio || '16:9');
  const res = String(resolution || '1k').toLowerCase();
  const rKey = ['1k', '2k', '4k'].includes(res) ? res : '1k';
  if (OPENAI_SIZE_TABLE[ar]) return OPENAI_SIZE_TABLE[ar][rKey].slice();
  const parts = ar.split(':').map(Number);
  const ratio = parts.length === 2 && parts[1] > 0 ? parts[0] / parts[1] : 16 / 9;
  let bestKey = '16:9';
  let bestDist = Infinity;
  for (const k of Object.keys(OPENAI_SIZE_TABLE)) {
    const [kw, kh] = k.split(':').map(Number);
    const d = Math.abs(Math.log(ratio / (kw / kh)));
    if (d < bestDist) { bestDist = d; bestKey = k; }
  }
  return OPENAI_SIZE_TABLE[bestKey][rKey].slice();
}

export function openaiSizeJs(aspectRatio, resolution) {
  const [w, h] = openaiSizeDimsJs(aspectRatio, resolution);
  return `${w}x${h}`;
}

function podHourlyRateMicros(opts = {}) {
  if (Number(opts.hourlyRateMicros) > 0) return Number(opts.hourlyRateMicros);
  if (Number(S.podHourlyRateMicros) > 0) return Number(S.podHourlyRateMicros);
  const lane = S.podOverview && S.podOverview.pod_cloud;
  if (lane && Number(lane.gpu_per_hour_micros) > 0) return Number(lane.gpu_per_hour_micros);
  return 1090000;
}

export function videoDurationsFor(model, fallback = [2, 3, 4, 5, 8, 10]) {
  if (!model) return fallback.slice();
  const raw = model.video_durations_s;
  if (Array.isArray(raw)) {
    const nums = raw.map(Number).filter(n => Number.isFinite(n) && n > 0);
    if (nums.length) return nums;
  }
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const arr = JSON.parse(raw);
      if (Array.isArray(arr)) {
        const nums = arr.map(Number).filter(n => Number.isFinite(n) && n > 0);
        if (nums.length) return nums;
      }
    } catch {}
    const nums = raw.split(',').map(s => Number(s.trim())).filter(n => Number.isFinite(n) && n > 0);
    if (nums.length) return nums;
  }
  return fallback.slice();
}

export function videoDurationLabel(durMs) {
  const s = Math.max(0, Number(durMs) || 0) / 1000;
  return (Number(s.toFixed(1))).toString() + 's';
}

export function wanFramesForDurationMs(durMs) {
  const d = Number(durMs) < 1000 ? 3000 : Number(durMs);
  const raw = Math.floor(d * 16 / 1000);
  const snapped = Math.floor(raw / 4) * 4 + 1;
  if (snapped < 17) return 17;
  if (snapped > 81) return 81;
  return snapped;
}

export function wanQuoteMicros(durMs = 5000) {
  const frames = wanFramesForDurationMs(durMs);
  const c = Math.max(10, Math.min(45, Math.floor((45 * frames + 80) / 81)));
  return c * 10000;
}

function clampInt(n, lo, hi) {
  return Math.max(lo, Math.min(hi, Math.trunc(n)));
}

export function podJobEstMicros(model, durMs = 5000, w = 0, h = 0) {
  const id = typeof model === 'string' ? model : (model && model.id) || '';
  const width = Number(w) || 0, height = Number(h) || 0;
  const ms = Number(durMs) || 0;
  let baseSec = 100;
  if (id === 'h3-pod-image' || id === 'h3-pod-still') {
    baseSec = 60;
  } else if (id === 'h3-pod-video' || id === 'h3-pod-video-fast' || id === 'h3-pod-ref-video') {
    const durS = clampInt(ms > 0 ? ms / 1000 : 5, 4, 15);
    const b0 = clampInt(durS * 18, 45, 300);
    const px = width > 0 && height > 0 ? width * height : 864 * 480;
    const scalePct = px >= 600000 ? 140 : (px >= 500000 ? 120 : 100);
    const h3s = clampInt(Math.trunc(b0 * scalePct / 100), 45, 360);
    if (id === 'h3-pod-video-fast') baseSec = clampInt(Math.trunc(h3s * 55 / 100), 30, 300);
    else if (id === 'h3-pod-ref-video') baseSec = clampInt(Math.trunc(h3s * 170 / 100), 90, 600);
    else baseSec = h3s;
  } else if (ms > 0) {
    baseSec = clampInt(Math.trunc(ms / 1000) * 20, 45, 400);
  }
  const hourly = (model && Number(model.pod_hourly_rate_micros) > 0) ? Number(model.pod_hourly_rate_micros) : 1090000;
  return Math.trunc(hourly * baseSec / 3600);
}

export function videoUnavailableReason(m) {
  if (!m) return 'Model unavailable';
  if (m.available || m.provider === 'local') return '';
  const st = S.settings || {};
  const hasKey = !!(st.has_runpod || st.has_runpod_key);
  const hasVidEp = !!(st.runpod_vid_ep || st.has_runpod_vid_ep);
  const hasHf = !!st.has_hf_token;
  if (m.provider === 'runpod') {
    if (!hasKey) return 'Set RunPod API key in Settings';
    if (m.id === 'wan22-i2v') return hasVidEp ? 'RunPod video endpoint unavailable — check Settings' : 'Set RunPod video endpoint (runpod_vid_ep) in Settings';
    return hasVidEp ? 'RunPod endpoint unavailable — check Settings' : 'Set RunPod video endpoint (runpod_vid_ep) in Settings';
  }
  if (m.provider === 'runpod_pod') {
    if (!hasKey) return 'Set RunPod API key in Settings';
    if (st.runpod_pod_enabled === false) return 'Pod generation disabled in Settings';
    if (m.id === 'ltx-pod-video' || m.id === 'ltx-pod-image') {
      if (!hasHf) return 'Needs Hugging Face token & LTX license in Settings';
      return 'Needs Hugging Face token & LTX license in Settings';
    }
    return 'Pod generation disabled in Settings';
  }
  if (m.provider === 'openai') return 'Set OpenAI API key in Settings';
  return 'Model unavailable';
}

export function estimateModelCostMicros(model, opts = {}, durMs = 0) {
  if (!model) return 0;
  if (typeof opts === 'number') opts = { durationMs: opts };
  opts = opts || {};
  if (model.provider === 'local') return 0;
  if (model.kind === 'video') {
    const dMs = Number(opts.durationMs || opts.durMs || durMs) > 0 ? Number(opts.durationMs || opts.durMs || durMs) : 5000;
    if (model.id === 'wan22-i2v' || model.provider === 'runpod') return wanQuoteMicros(dMs);
    if (model.pricing_mode === 'hourly_pod' || model.provider === 'runpod_pod') {
      const est = podJobEstMicros(model, dMs, opts.width, opts.height);
      const mult = Number(model.video_audio_cost_mult_permille) || 1000;
      return opts.generateAudio === false || mult === 1000 || mult <= 0 ? est : Math.trunc(est * mult / 1000);
    }
    const baseV = Number(model.cost_usd_micros) || 0;
    const centV = Number(model.est_cost_cents) || 0;
    return baseV > 0 ? baseV : centV * 10000;
  }
  const base = Number(model.cost_usd_micros) || 0;
  const mp = Number(model.price_per_mp_micros) || 0;
  if (model.pricing_mode === 'hourly_pod') {
    const hourly = podHourlyRateMicros(opts);
    const sec = Number(model.est_job_gpu_seconds) > 0 ? Number(model.est_job_gpu_seconds) : (Number(opts.estSeconds) > 0 ? Number(opts.estSeconds) : 60);
    return Math.max(1, Math.round((sec / 3600) * hourly));
  }
  if (model.pricing_mode === 'token_image') {
    let w = Number(opts.width) > 0 ? Math.round(Number(opts.width)) : 0;
    let h = Number(opts.height) > 0 ? Math.round(Number(opts.height)) : 0;
    if (!w || !h) [w, h] = openaiSizeDimsJs(opts.aspect_ratio || opts.aspectRatio || '16:9', opts.resolution || '1k');
    const q = OPENAI_TOK_SQ[opts.quality] !== undefined ? opts.quality : 'medium';
    const logR = Math.log(w / h);
    const useSq = Math.abs(logR) <= Math.abs(logR - Math.log(1.5));
    const table = useSq ? OPENAI_TOK_SQ : OPENAI_TOK_WIDE;
    const refPixels = useSq ? (1024 * 1024) : (1536 * 1024);
    const outTokens = Math.round(table[q] * (w * h) / refPixels);
    const plRaw = opts.promptLength !== undefined ? Number(opts.promptLength) : (opts.prompt_len !== undefined ? Number(opts.prompt_len) : 200);
    const textTokens = Math.max(10, Math.floor((Number.isFinite(plRaw) ? plRaw : 200) / 4));
    const refCount = Math.max(0, Number(opts.refCount) || 0);
    return outTokens * 30 + textTokens * 5 + refCount * 1200 * 8;
  }
  if (base === 0 && mp === 0) return 0;
  if (mp > 0) {
    const w = Number(opts.width) > 0 ? Number(opts.width) : 1024;
    const h = Number(opts.height) > 0 ? Number(opts.height) : 1024;
    return Math.round((w * h / 1000000) * mp);
  }
  const res = String(opts.resolution || '1k').toLowerCase();
  if (res === '2k' && Number(model.price_2k_micros) > 0) return Number(model.price_2k_micros);
  if (res === '4k' && Number(model.price_4k_micros) > 0) return Number(model.price_4k_micros);
  return base;
}

function groupIndianDigits(digits) {
  const s = String(digits || '0');
  if (s.length <= 3) return s;
  const last3 = s.slice(-3);
  const rest = s.slice(0, -3);
  const pairs = rest.match(/.{1,2}/g) || [];
  return pairs.join(',') + ',' + last3;
}

export function formatUsdOnlyMicros(micros) {
  const m = Number(micros);
  if (!(m > 0)) return '$0.00';
  if (m % 10000 === 0) {
    const totalCents = Math.round(m / 10000);
    const dollars = Math.floor(totalCents / 100);
    const cents = totalCents % 100;
    return '$' + dollars + '.' + String(cents).padStart(2, '0');
  }
  const units = Math.round(m / 100);
  const whole = Math.floor(units / 10000);
  const frac = String(units % 10000).padStart(4, '0').replace(/0+$/, '');
  return frac ? '$' + whole + '.' + frac : '$' + whole;
}

export function formatMoneyMicros(usdMicros, opts = {}) {
  const currency = opts.currency || (S.currencyDisplay || 'INR');
  const m = Number(usdMicros) || 0;
  if (opts.provider === 'local') return 'Free';
  if (currency === 'USD') return formatUsdOnlyMicros(m);
  if (m <= 0) return '₹0.00';
  const rateMilli = Number(opts.usdInrMilli) > 0 ? Number(opts.usdInrMilli) : (Number(S.usdInrMilli) > 0 ? Number(S.usdInrMilli) : 93631);
  const paise = Math.round(m * rateMilli / 1e7);
  if (paise < 1) return '<₹0.01';
  const rupees = Math.floor(paise / 100);
  const frac = String(paise % 100).padStart(2, '0');
  return '₹' + groupIndianDigits(String(rupees)) + '.' + frac;
}

export function formatUsdMicros(micros, provider = '') {
  const m = Number(micros);
  if (provider === 'local') return 'Free';
  if (!(m > 0)) return 'Est. n/a';
  return formatMoneyMicros(m, { provider });
}

function formatUsdTrimmed(micros, provider) {
  const m = Number(micros);
  if (provider === 'local') return 'Free';
  if (!(m > 0)) return 'Est. n/a';
  if ((S.currencyDisplay || 'INR') !== 'USD') return formatMoneyMicros(m);
  return formatUsdOnlyMicros(m);
}

export function modelUnavailableHint(m) {
  if (!m) return '';
  if (m.kind === 'video') return videoUnavailableReason(m);
  if (m.provider === 'openai') return 'needs OpenAI key';
  if (m.provider === 'runpod_pod') return m.id === 'ltx-pod-video' ? 'needs RunPod key + HF token' : 'needs RunPod key / pod enabled';
  return 'needs RunPod key';
}

export function modelCostRangeLabel(model, opts = {}) {
  if (!model) return 'Est. n/a';
  if (typeof opts === 'number') opts = { durationMs: opts };
  opts = opts || {};
  if (model.kind === 'video') {
    if (model.provider === 'local') return opts.compact ? 'Free' : 'Free · local';
    if (model.pricing_mode === 'hourly_pod' || model.provider === 'runpod_pod') {
      const unitEst = estimateModelCostMicros(model, { ...opts, durationMs: Number(opts.durationMs) > 0 ? Number(opts.durationMs) : 5000 });
      if (opts.withHourly) {
        const hr = Number(model.pod_hourly_rate_micros) > 0 ? Number(model.pod_hourly_rate_micros) : podHourlyRateMicros(opts);
        return `~${formatMoneyMicros(unitEst)}/job est. · ${formatMoneyMicros(hr)}/hr pod`;
      }
      return unitEst > 0 ? `${formatMoneyMicros(unitEst)}/job est.` : 'Quote unavailable';
    }
    if (model.id === 'wan22-i2v' || model.provider === 'runpod') {
      const dMs = Number(opts.durationMs) > 0 ? Number(opts.durationMs) : 5000;
      return '~' + formatMoneyMicros(wanQuoteMicros(dMs));
    }
    const vEst = estimateModelCostMicros(model, opts);
    return vEst > 0 ? '~' + formatMoneyMicros(vEst) : 'Quote unavailable';
  }
  if (model.provider === 'local') return 'Free';
  if (model.pricing_mode === 'hourly_pod') {
    const hourly = podHourlyRateMicros(opts);
    const est = estimateModelCostMicros(model, { ...opts, hourlyRateMicros: hourly });
    return formatMoneyMicros(hourly) + '/hr pod · ~' + formatMoneyMicros(est) + ' est';
  }
  if (model.pricing_mode === 'token_image') {
    if (opts.quality) {
      const est = estimateModelCostMicros(model, opts);
      return '~' + formatMoneyMicros(est) + ' est' + (Number(opts.refCount) > 0 ? ' + ref tokens' : '');
    }
    return '~' + formatMoneyMicros(19920) + '–' + formatMoneyMicros(210720) + ' est';
  }
  const mp = Number(model.price_per_mp_micros) || 0;
  const base = Number(model.cost_usd_micros) || 0;
  if (mp > 0) {
    return '~' + formatUsdMicros(estimateModelCostMicros(model, { resolution: '1k', width: 1024, height: 1024 }), model.provider) + '/img';
  }
  if (model.supports_resolution) {
    const supported = String(model.resolutions || '').toLowerCase().split(',').map(s => s.trim()).filter(Boolean);
    const resList = supported.length ? ['1k', '2k', '4k'].filter(r => supported.includes(r)) : ['1k', '2k', '4k'];
    const costs = (resList.length ? resList : ['1k']).map(r => estimateModelCostMicros(model, { resolution: r }));
    const min = Math.min(...costs, base);
    const max = Math.max(...costs, base);
    if (max !== min) {
      return formatUsdTrimmed(min, model.provider) + '–' + formatUsdTrimmed(max, model.provider) + '/img';
    }
  }
  const centBase = (Number(model.est_cost_cents) || 0) * 10000;
  if (base === 0) {
    if (centBase > 0) return '~' + formatMoneyMicros(centBase);
    return 'Est. n/a';
  }
  return formatUsdMicros(base, model.provider) + '/img';
}

export function modelOptionsHtmlRich(models, selectedId, opts = {}) {
  const kind = opts.kind || '';
  const onlyEdit = !!opts.onlyEdit;
  const allowLocal = opts.allowLocal !== false;
  const list = (Array.isArray(models) ? models : []).filter(m => {
    if (!m) return false;
    if (kind && m.kind !== kind) return false;
    if (onlyEdit && !m.supports_edit) return false;
    if (!allowLocal && m.provider === 'local') return false;
    return true;
  });
  const optHtml = m => {
    const label = String(m.label || m.id) + ' — ' + modelCostRangeLabel(m) + (!m.available ? ' (' + modelUnavailableHint(m) + ')' : '');
    const sel = m.id === selectedId ? ' selected' : '';
    const dis = m.available ? '' : ' disabled';
    const micros = estimateModelCostMicros(m, { resolution: '1k', quality: opts.quality || 'medium', aspect_ratio: opts.aspect_ratio });
    return `<option value="${esc(m.id)}" data-micros="${micros}"${sel}${dis}>${esc(label)}</option>`;
  };
  const regular = list.filter(m => !String(m.id || '').startsWith('podwf_'));
  const wfModels = list.filter(m => String(m.id || '').startsWith('podwf_'));
  const html = regular.map(optHtml);
  if (selectedId && !list.some(m => m.id === selectedId)) {
    const orig = (models || []).find(m => m && m.id === selectedId);
    const label = orig ? String(orig.label || orig.id) + ' — ' + modelCostRangeLabel(orig) : String(selectedId);
    const micros = estimateModelCostMicros(orig || null, { resolution: '1k' });
    html.push(`<option value="${esc(selectedId)}" data-micros="${micros}" selected>${esc(label)}</option>`);
  }
  if (wfModels.length) html.push(`<optgroup label="My ComfyUI workflows (RunPod Pod)">${wfModels.map(optHtml).join('')}</optgroup>`);
  return html.join('');
}

export function pickerLabelForCost(micros, provider) {
  return formatUsdMicros(micros, provider);
}

// ────────────────────────────────────────────────────────────────────────────
// Layer stack (stack-safe Esc / outside click / backdrop click, zero leaked listeners)
// ────────────────────────────────────────────────────────────────────────────

const layers = [];

function onGlobalKeyDown(e) {
  if (e.key !== 'Escape' || !layers.length) return;
  const top = layers[layers.length - 1];
  e.preventDefault();
  e.stopPropagation();
  top.close('escape');
}

function onGlobalPointerDown(e) {
  const t = e.target;
  const snap = layers.slice().reverse();
  for (const L of snap) {
    if (!layers.includes(L)) continue;
    const inSelf = (L.el && L.el.contains(t)) || (L.anchorEl && L.anchorEl.contains(t));
    if (inSelf) return;
    if (L.kind !== 'modal') L.close('outside');
  }
}

function syncGlobalListeners() {
  if (typeof document === 'undefined') return;
  if (layers.length) {
    if (!syncGlobalListeners.bound) {
      window.addEventListener('keydown', onGlobalKeyDown, true);
      document.addEventListener('pointerdown', onGlobalPointerDown, true);
      syncGlobalListeners.bound = true;
    }
  } else if (syncGlobalListeners.bound) {
    window.removeEventListener('keydown', onGlobalKeyDown, true);
    document.removeEventListener('pointerdown', onGlobalPointerDown, true);
    syncGlobalListeners.bound = false;
  }
}

function pushLayer({ kind, el, backdropEl = null, anchorEl = null, baseZ = 220, onClose = null }) {
  const entry = {
    kind, el, backdropEl, anchorEl,
    closed: false,
    cleanups: [],
    close(reason = 'programmatic') {
      if (entry.closed) return;
      entry.closed = true;
      const idx = layers.indexOf(entry);
      if (idx >= 0) layers.splice(idx, 1);
      try { el.remove(); } catch {}
      if (backdropEl) { try { backdropEl.remove(); } catch {} }
      for (const fn of entry.cleanups.splice(0)) {
        try { fn(); } catch {}
      }
      syncGlobalListeners();
      if (typeof onClose === 'function') {
        try { onClose(reason); } catch {}
      }
    },
  };
  const z = baseZ + layers.length * 2;
  if (backdropEl) backdropEl.style.zIndex = String(z);
  else el.style.zIndex = String(z);
  layers.push(entry);
  syncGlobalListeners();
  return entry;
}

// Full-screen modal overlay; returns { layer, modal, backdrop, close }.
function openModalShell({ cls = '', baseZ = 220, title = '', subtitle = '', onClose = null }) {
  const backdrop = document.createElement('div');
  backdrop.className = 'cs-backdrop';
  const modal = document.createElement('div');
  modal.className = ('cs-modal ' + cls).trim();
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');
  const head = document.createElement('div');
  head.className = 'cs-modal-head' + (subtitle ? '' : ' cs-modal-head-borderless');
  head.innerHTML = `<div class="cs-modal-head-text"><div class="cs-modal-title">${esc(title)}</div>${subtitle ? `<div class="cs-modal-sub">${esc(subtitle)}</div>` : ''}</div>` +
    `<div class="cs-head-right"><button type="button" class="cs-icon-btn cs-modal-x cs-x" aria-label="Close">×</button></div>`;
  modal.appendChild(head);
  backdrop.appendChild(modal);
  document.body.appendChild(backdrop);

  const layer = pushLayer({ kind: 'modal', el: modal, backdropEl: backdrop, baseZ, onClose });
  const close = (reason = 'programmatic') => layer.close(reason);
  head.querySelector('.cs-modal-x').addEventListener('click', () => close('close-button'));
  backdrop.addEventListener('click', (e) => { if (e.target === backdrop) close('backdrop'); });
  return { layer, modal, head, close };
}

function chosenModel(models, modelId) {
  const list = Array.isArray(models) ? models : [];
  return list.find(m => m && m.id === modelId) || list.find(m => m && m.available) || list[0] || null;
}

function pickInitialModelId(models, preferred, fallbackId) {
  const list = Array.isArray(models) ? models : [];
  if (preferred && list.some(m => m && m.id === preferred)) return preferred;
  if (fallbackId && list.some(m => m && m.id === fallbackId)) return fallbackId;
  const avail = list.find(m => m && m.available && m.supports_edit);
  return (avail || list[0] || {}).id || preferred || '';
}

function resolutionOptionsFor(model, current = '1k') {
  const csv = model && model.resolutions ? String(model.resolutions) : '';
  const parts = csv.split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
  const list = parts.length ? parts : ['1k'];
  const selected = list.includes(current) ? current : list[0];
  const html = list.map(r => `<option value="${esc(r)}"${r === selected ? ' selected' : ''}>${esc(r.toUpperCase())}</option>`).join('');
  return { html, selected };
}

function runBtnHtml(costText, disabled, running = false, label = '') {
  if (running) return `<span class="cs-run-dot"></span><span>Working…</span>`;
  const prefix = label ? esc(label) + ' ' : '';
  return `<span class="cs-run-dot"></span><span>${prefix}${esc(costText)}</span><span class="cs-run-arrow">↑</span>`;
}

function parseSavedRefPaths(s) {
  let urls = [];
  try {
    const parsed = JSON.parse(s.ref_paths_json || '[]');
    if (Array.isArray(parsed)) urls = parsed.filter(u => typeof u === 'string' && u);
  } catch { urls = []; }
  if (!urls.length && s.ref_path) urls = [s.ref_path];
  return urls;
}

function softGradientFor(name = '') {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) % 360;
  return `linear-gradient(135deg, hsl(${h}, 32%, 90%), hsl(${(h + 45) % 360}, 36%, 78%))`;
}

function harvestGroups(getGroups, knownMap) {
  const groups = (typeof getGroups === 'function' ? getGroups() : []) || [];
  groups.forEach(g => (g.items || []).forEach(it => {
    const id = it.key ?? it.nodeId;
    if (id !== undefined && id !== null) {
      knownMap.set(String(it.key ?? id), { nodeId: it.nodeId ?? it.key, title: it.title || String(it.key), img: it.img || '' });
    }
  }));
  return groups;
}

// ────────────────────────────────────────────────────────────────────────────
// Reference picker popover
// ────────────────────────────────────────────────────────────────────────────

/**
 * openRefPicker(opts)
 * opts: { anchorEl, x, y, max = 10, title = 'Reference Image(s)', getGroups,
 *         loadAssetItems?, selectedKeys = [], onPick(keys), onUpload?(files), addAllLabel = 'Add all' }
 * Behavior:
 *  - Non-modal popover appended to document.body (z-index 260+), closes on Esc and outside pointerdown.
 *  - `onPick` fires IMMEDIATELY on every selection change with the full array of currently selected keys
 *    (initial `selectedKeys` pre-checked and included; clicking a checked row removes its key; clicking an
 *    unchecked row adds it if total selected < max; Add all appends up to remaining capacity).
 *  - Done button simply closes the popover without firing an extra onPick.
 *  - `onUpload(files)` may resolve to an array of keys (or {key}/{nodeId} objects), which are auto-selected;
 *    the group list is always re-read from `getGroups()` afterwards.
 * Returns { close }.
 */
export function openRefPicker(opts) {
  const max = Number(opts.max) > 0 ? Number(opts.max) : 10;
  const title = opts.title || 'Reference Image(s)';
  const addAllLabel = opts.addAllLabel || 'Add all';
  const chosen = [];
  (opts.selectedKeys || []).forEach(k => {
    const s = String(k);
    if (!chosen.includes(s)) chosen.push(s);
  });

  const pop = document.createElement('div');
  pop.className = 'cs-ref-pop';
  const hasAssetLib = typeof opts.loadAssetItems === 'function';
  pop.innerHTML = `
    <div class="cs-rp-head">
      <span>${esc(title)}</span>
      <button type="button" class="cs-icon-btn cs-x" data-act="close" aria-label="Close">×</button>
    </div>
    <div class="cs-rp-search-wrap"><input class="cs-input" data-role="search" placeholder="Search assets" /></div>
    ${hasAssetLib ? `<div class="cs-rp-tabs"><button type="button" class="cs-rp-tab cs-rp-tab-active" data-tab="canvas">Canvas</button><button type="button" class="cs-rp-tab" data-tab="assets">Assets library</button></div>` : ''}
    <div class="cs-rp-subhead">
      <span>Pick an image to fill Reference Image(s)</span>
      ${opts.onUpload ? `<button type="button" class="cs-icon-btn" data-act="upload" title="Upload images" aria-label="Upload images">${ICON_UPLOAD}</button>` : ''}
    </div>
    <div class="cs-rp-list" data-role="list"></div>
    <div class="cs-rp-foot">
      <span data-role="count">${chosen.length} of ${max}</span>
      <button type="button" class="cs-btn-pill-black" data-act="done" style="padding:5px 14px;font-size:12px">Done</button>
    </div>
    <input type="file" accept="image/*" multiple class="cs-hidden" data-role="file" />
  `;

  document.body.appendChild(pop);
  const listEl = pop.querySelector('[data-role="list"]');
  const searchEl = pop.querySelector('[data-role="search"]');
  const countEl = pop.querySelector('[data-role="count"]');
  const fileEl = pop.querySelector('[data-role="file"]');

  const state = {
    tab: 'canvas',
    query: '',
    assetsCache: null,
    collapsed: new Set(),
  };

  const layer = pushLayer({
    kind: 'popover',
    el: pop,
    anchorEl: opts.anchorEl || null,
    baseZ: 260,
    onClose: () => {},
  });
  const close = (reason) => layer.close(reason || 'programmatic');

  function currentGroups() {
    if (state.tab === 'assets' && hasAssetLib) {
      const items = state.assetsCache || [];
      return [{ groupId: '__assets_lib', name: 'Assets library', items }];
    }
    return typeof opts.getGroups === 'function' ? (opts.getGroups() || []) : [];
  }

  function emitPick() {
    countEl.textContent = `${chosen.length} of ${max}`;
    if (typeof opts.onPick === 'function') opts.onPick(chosen.slice());
  }

  function toggleKey(key) {
    const k = String(key);
    const idx = chosen.indexOf(k);
    if (idx >= 0) {
      chosen.splice(idx, 1);
    } else {
      if (chosen.length >= max) {
        toast(`Maximum ${max} reference images`);
        return;
      }
      chosen.push(k);
    }
    emitPick();
    renderList();
  }

  function addAll(group, visibleItems) {
    let added = 0;
    for (const it of visibleItems) {
      const k = String(it.key);
      if (!chosen.includes(k)) {
        if (chosen.length >= max) break;
        chosen.push(k);
        added += 1;
      }
    }
    if (added > 0) emitPick();
    renderList();
  }

  function matches(it) {
    if (!state.query) return true;
    const q = state.query.toLowerCase();
    return String(it.title || '').toLowerCase().includes(q) || String(it.sub || '').toLowerCase().includes(q);
  }

  function renderList() {
    countEl.textContent = `${chosen.length} of ${max}`;
    const groups = currentGroups();
    let html = '';
    for (const g of groups) {
      const items = (g.items || []).filter(matches);
      if (!items.length && state.query) continue;
      const gid = String(g.groupId || g.name || 'group');
      const isCollapsed = state.collapsed.has(gid);
      const chosenInGroup = (g.items || []).filter(it => chosen.includes(String(it.key))).length;
      const unpicked = items.filter(it => !chosen.includes(String(it.key))).length;
      const addDisabled = chosen.length >= max || unpicked === 0;
      html += `<div class="cs-rp-group" data-gid="${esc(gid)}">
        <div class="cs-rp-group-head">
          <button type="button" class="cs-rp-collapse${isCollapsed ? ' cs-rp-collapsed' : ''}" data-collapse="${esc(gid)}" aria-label="Collapse group">⌄</button>
          <span class="cs-rp-gname" title="${esc(g.name || '')}">${esc(g.name || 'Group')}</span>
          <span class="cs-rp-badge" title="Selected in group">▧ <span>${chosenInGroup}/${max}</span></span>
          <button type="button" class="cs-rp-addall" data-addall="${esc(gid)}"${addDisabled ? ' disabled' : ''}>${esc(addAllLabel)}</button>
        </div>
        <div class="cs-rp-group-items"${isCollapsed ? ' style="display:none"' : ''}>
          ${items.map(it => {
            const k = String(it.key);
            const isSel = chosen.includes(k);
            const isFull = !isSel && chosen.length >= max;
            const img = it.img ? `<img class="cs-rp-thumb" src="${esc(mediaUrl(it.img))}" alt="" />` : `<div class="cs-rp-thumb-empty">▧</div>`;
            return `<div class="cs-rp-item${isSel ? ' cs-rp-item-selected' : ''}${isFull ? ' cs-rp-item-full' : ''}" data-key="${esc(k)}">
              ${img}
              <div class="cs-rp-item-txt">
                <div class="cs-rp-item-title" title="${esc(it.title || '')}">${esc(it.title || 'Untitled')}</div>
                <div class="cs-rp-item-sub">${esc(it.sub || '')}</div>
              </div>
              <span class="cs-rp-check${isSel ? ' cs-rp-check-on' : ''}">✓</span>
            </div>`;
          }).join('')}
          ${!items.length && !state.query ? `<div class="cs-note" style="padding:4px 10px 8px">No images in this group yet.</div>` : ''}
        </div>
      </div>`;
    }
    if (opts.onUpload) {
      html += `<div class="cs-rp-upload-row" data-act="upload-row">+ Upload image(s) from computer</div>`;
    }
    if (!groups.some(g => (g.items || []).some(matches))) {
      html += `<div class="cs-note" style="padding:14px 10px;text-align:center">No matching images found.</div>`;
    }
    if (state.tab === 'assets' && !state.assetsCache) {
      html = `<div class="cs-note" style="padding:18px;text-align:center">Loading assets…</div>`;
    }
    listEl.innerHTML = html;
  }

  function positionPop() {
    const w = pop.offsetWidth || 360;
    const h = pop.offsetHeight || 400;
    let left, top;
    if (opts.x != null) {
      left = Number(opts.x);
      top = opts.y != null ? Number(opts.y) : 80;
    } else if (opts.anchorEl && opts.anchorEl.getBoundingClientRect) {
      const r = opts.anchorEl.getBoundingClientRect();
      left = r.left;
      top = r.bottom + 6;
      if (top + h > window.innerHeight - 8 && r.top - h - 6 >= 8) {
        top = r.top - h - 6;
      }
    } else {
      left = (window.innerWidth - w) / 2;
      top = Math.max(12, (window.innerHeight - h) / 2);
    }
    left = Math.max(8, Math.min(left, window.innerWidth - w - 8));
    top = Math.max(8, Math.min(top, window.innerHeight - Math.min(h, 480) - 8));
    pop.style.left = left + 'px';
    pop.style.top = top + 'px';
  }

  searchEl.addEventListener('input', () => {
    state.query = searchEl.value.trim();
    renderList();
  });

  pop.querySelectorAll('.cs-rp-tab').forEach(btn => {
    btn.addEventListener('click', async () => {
      state.tab = btn.dataset.tab;
      pop.querySelectorAll('.cs-rp-tab').forEach(b => b.classList.toggle('cs-rp-tab-active', b === btn));
      renderList();
      if (state.tab === 'assets' && !state.assetsCache) {
        try {
          state.assetsCache = (await opts.loadAssetItems()) || [];
          if (state.tab === 'assets') renderList();
        } catch (e) {
          state.assetsCache = [];
          toast(e && e.message ? e.message : 'Could not load assets');
          renderList();
        }
      }
    });
  });

  pop.addEventListener('click', (e) => {
    const closeBtn = e.target.closest('[data-act="close"]');
    if (closeBtn) { close('close-button'); return; }
    const doneBtn = e.target.closest('[data-act="done"]');
    if (doneBtn) { close('done'); return; }
    const upBtn = e.target.closest('[data-act="upload"], [data-act="upload-row"]');
    if (upBtn) { fileEl.click(); return; }
    const colBtn = e.target.closest('[data-collapse]');
    if (colBtn) {
      const gid = colBtn.dataset.collapse;
      if (state.collapsed.has(gid)) state.collapsed.delete(gid);
      else state.collapsed.add(gid);
      renderList();
      return;
    }
    const addBtn = e.target.closest('[data-addall]');
    if (addBtn && !addBtn.disabled) {
      const gid = addBtn.dataset.addall;
      const g = currentGroups().find(gr => String(gr.groupId || gr.name) === gid);
      if (g) addAll(g, (g.items || []).filter(matches));
      return;
    }
    const row = e.target.closest('.cs-rp-item[data-key]');
    if (row) toggleKey(row.dataset.key);
  });

  if (fileEl) {
    fileEl.addEventListener('change', async () => {
      const files = fileEl.files;
      if (!files || !files.length || !opts.onUpload) return;
      try {
        const res = await opts.onUpload(files);
        if (Array.isArray(res) && res.length) {
          for (const entry of res) {
            const k = typeof entry === 'string' ? entry : String(entry && (entry.key ?? entry.nodeId) || '');
            if (k && !chosen.includes(k) && chosen.length < max) chosen.push(k);
          }
          emitPick();
        }
      } catch (err) {
        toast(err && err.message ? err.message : 'Upload failed');
      }
      fileEl.value = '';
      renderList();
    });
  }

  renderList();
  positionPop();
  return { close };
}

// ────────────────────────────────────────────────────────────────────────────
// Explore Styles modal
// ────────────────────────────────────────────────────────────────────────────

/**
 * openExploreStylesModal({ projectId, onApplied = null, onPickStyle = null })
 *
 * Callback contract (read this when wiring the main integration!):
 *  - Clicking a SAVED DB style calls POST /api/v1/styles/{id}/apply with `{}`.
 *      • onPickStyle (if given) is called with { name, prompt, negative_prompt }.
 *      • onApplied (if given) is awaited and receives the endpoint result = a ProjectRow
 *        (the backend `apply_style_to_project` returns `get_project(pid)`).
 *      • Toast: `Style applied: <name>`, modal closes.
 *  - Clicking a CURATED preset calls POST /api/v1/projects/{projectId}/styles with
 *      `{ name, category, prompt, negative_prompt, ref_path: '', ref_paths: [], apply_to_project: true }`.
 *    That endpoint (`save_style_full`) returns a **StyleRow** (NOT a ProjectRow — although the backend
 *    updates projects.style_name/style_prompt in place when apply_to_project is true).
 *      • onPickStyle (if given) is called with { name, prompt, negative_prompt } (stable style payload).
 *      • onApplied (if given) is awaited and receives that **StyleRow** (pass `null` handling/refetch in integrator:
 *        integrator's onApplied receives ProjectRow OR StyleRow — safest integrator pattern is to ignore the arg
 *        or check `arg.style_prompt !== undefined` vs `arg.prompt` and refetch the project bundle).
 *      • Toast: `Style applied: <name>`, modal closes.
 *  - Create My Style saves to Saved Styles with `apply_to_project: false` and switches back to the Saved Styles tab.
 */
export function openExploreStylesModal(opts) {
  const projectId = opts.projectId || '';
  let savedList = [];
  const state = { tab: 'all', category: 'All', sort: 'recommended', search: '' };
  let applying = false;

  const shell = openModalShell({ cls: 'cs-styles-modal', title: 'Explore Styles' });
  const { modal, head, layer, close } = shell;

  const gallery = document.createElement('div');
  gallery.style.cssText = 'display:flex;flex-direction:column;flex:1;min-height:0';
  gallery.innerHTML = `
    <div class="cs-styles-top">
      <div class="cs-tabs">
        <button type="button" class="cs-tab" data-tab="all">All (<span data-role="all-count">${CURATED_STYLES.length}</span>)</button>
        <button type="button" class="cs-tab" data-tab="saved">Saved Styles (<span data-role="saved-count">0</span>)</button>
      </div>
      <div class="cs-styles-top-right">
        <button type="button" class="cs-btn" data-act="no-style" title="Clear pinned style — use no project style">No style</button>
        <button type="button" class="cs-btn" data-act="create">+ Create My Style</button>
        <div class="cs-search-wrap">
          <span class="cs-search-icon">🔍</span>
          <input class="cs-input cs-search-input" data-role="search" placeholder="Search styles by name, description, or tag" />
        </div>
      </div>
    </div>
    <div class="cs-styles-cats">
      <div class="cs-cat-pills" data-role="cats">
        ${CATEGORY_PILLS.map(c => `<button type="button" class="cs-pill" data-cat="${esc(c)}">${esc(c)}</button>`).join('')}
      </div>
      <div class="cs-sort-group">
        <button type="button" class="cs-sort-btn" data-sort="latest">Latest</button>
        <button type="button" class="cs-sort-btn cs-sort-active" data-sort="recommended">Recommended</button>
      </div>
    </div>
    <div class="cs-styles-grid" data-role="grid"></div>
  `;
  modal.appendChild(gallery);

  const createWrap = document.createElement('div');
  createWrap.className = 'cs-create-wrap cs-hidden';
  modal.appendChild(createWrap);

  const gridEl = gallery.querySelector('[data-role="grid"]');
  const searchInput = gallery.querySelector('[data-role="search"]');
  const headRight = head.querySelector('.cs-head-right');
  const headTitle = head.querySelector('.cs-modal-title');
  const origHeadRightHtml = headRight.innerHTML;

  function restoreHeadForGallery() {
    headTitle.textContent = 'Explore Styles';
    headRight.innerHTML = origHeadRightHtml;
    headRight.querySelector('.cs-modal-x').addEventListener('click', () => close('close-button'));
  }

  function thumbHtmlForSaved(s) {
    const urls = parseSavedRefPaths(s);
    const img = urls[0] || s.ref_path || '';
    if (img) {
      return `<div class="cs-style-thumb-wrap"><img class="cs-style-thumb" src="${esc(mediaUrl(img))}" alt="${esc(s.name)}" loading="lazy" /></div>`;
    }
    return `<div class="cs-style-thumb-wrap"><div class="cs-style-thumb-ph" style="background:${softGradientFor(s.name)}">${esc(s.name)}</div></div>`;
  }

  function thumbHtmlForCurated(sp) {
    return `<div class="cs-style-thumb-wrap"><img class="cs-style-thumb" src="${esc(sp.thumb)}" alt="${esc(sp.name)}" loading="lazy" /></div>`;
  }

  function filteredItems() {
    const q = state.search.toLowerCase();
    const matchText = (name, prompt, cat, tags) => {
      if (state.category !== 'All' && cat !== state.category) return false;
      if (!q) return true;
      return String(name || '').toLowerCase().includes(q) ||
        String(prompt || '').toLowerCase().includes(q) ||
        (tags || []).join(' ').toLowerCase().includes(q);
    };
    let saved = savedList.filter(s => matchText(s.name, s.prompt, s.category || 'Cinematic', [s.category]));
    saved = saved.slice().sort((a, b) => {
      if (state.sort === 'latest') return (Number(b.created_ns) || 0) - (Number(a.created_ns) || 0);
      return (Number(b.created_ns) || 0) - (Number(a.created_ns) || 0);
    });
    if (state.tab === 'saved') {
      return saved.map(s => ({ kind: 'saved', raw: s }));
    }
    const curated = CURATED_STYLES.filter(sp => matchText(sp.name, sp.description + ' ' + sp.prompt, sp.category, sp.tags))
      .map((sp, i) => ({ kind: 'curated', raw: sp, idx: CURATED_STYLES.indexOf(sp) }));
    return saved.map(s => ({ kind: 'saved', raw: s })).concat(curated);
  }

  function renderGallery() {
    gallery.querySelector('[data-role="all-count"]').textContent = String(CURATED_STYLES.length + savedList.length);
    gallery.querySelector('[data-role="saved-count"]').textContent = String(savedList.length);
    gallery.querySelectorAll('.cs-tab').forEach(t => t.classList.toggle('cs-tab-active', t.dataset.tab === state.tab));
    gallery.querySelectorAll('[data-cat]').forEach(b => b.classList.toggle('cs-pill-active', b.dataset.cat === state.category));
    gallery.querySelectorAll('[data-sort]').forEach(b => b.classList.toggle('cs-sort-active', b.dataset.sort === state.sort));

    const items = filteredItems();
    if (!items.length) {
      gridEl.innerHTML = `<div class="cs-empty">${state.tab === 'saved' ? 'No saved styles match. Try All styles or Create My Style.' : 'No styles match your search or category filter.'}</div>`;
      return;
    }
    gridEl.innerHTML = items.map((entry, i) => {
      if (entry.kind === 'saved') {
        const s = entry.raw;
        return `<div class="cs-style-card" data-idx="${i}" data-kind="saved" data-id="${esc(s.id)}">
          ${thumbHtmlForSaved(s)}
          <div class="cs-style-body">
            <div class="cs-style-name">${esc(s.name)}</div>
            <div><span class="cs-style-badge">${esc(s.category || 'Saved')}</span></div>
            <div class="cs-style-prompt">${esc(s.prompt || '')}</div>
          </div>
        </div>`;
      }
      const sp = entry.raw;
      return `<div class="cs-style-card" data-idx="${i}" data-kind="curated" data-cid="${esc(sp.id)}">
        ${thumbHtmlForCurated(sp)}
        <div class="cs-style-body">
          <div class="cs-style-name">${esc(sp.name)}</div>
          <div><span class="cs-style-badge">${esc(sp.category)}</span></div>
          <div class="cs-style-prompt">${esc(sp.description || sp.prompt)}</div>
        </div>
      </div>`;
    }).join('');
  }

  function showGallery(tab) {
    if (tab) state.tab = tab;
    restoreHeadForGallery();
    createWrap.classList.add('cs-hidden');
    gallery.style.display = '';
    renderGallery();
  }

  async function applyEntry(entry, cardEl) {
    if (applying) return;
    applying = true;
    if (cardEl) cardEl.classList.add('cs-style-applying');
    try {
      if (entry.kind === 'saved') {
        const s = entry.raw;
        const projectRow = await api(`/api/v1/styles/${encodeURIComponent(s.id)}/apply`, 'POST', {});
        close('applied');
        toast(`Style applied: ${s.name}`);
        if (typeof opts.onPickStyle === 'function') {
          try { opts.onPickStyle({ name: s.name, prompt: s.prompt || '', negative_prompt: s.negative_prompt || '' }); } catch {}
        }
        if (typeof opts.onApplied === 'function') {
          try { await opts.onApplied(projectRow); } catch (err) { toast(err && err.message ? err.message : 'Style applied (refresh failed)'); }
        }
      } else {
        const sp = entry.raw;
        const row = await api(`/api/v1/projects/${encodeURIComponent(projectId)}/styles`, 'POST', {
          name: sp.name,
          category: sp.category,
          prompt: sp.prompt,
          negative_prompt: sp.negative || '',
          ref_path: '',
          ref_paths: [],
          apply_to_project: true,
        });
        close('applied');
        toast(`Style applied: ${sp.name}`);
        if (typeof opts.onPickStyle === 'function') {
          try { opts.onPickStyle({ name: sp.name, prompt: sp.prompt || '', negative_prompt: sp.negative || '' }); } catch {}
        }
        if (typeof opts.onApplied === 'function') {
          try { await opts.onApplied(row); } catch (err) { toast(err && err.message ? err.message : 'Style applied (refresh failed)'); }
        }
      }
    } catch (e) {
      applying = false;
      if (cardEl) cardEl.classList.remove('cs-style-applying');
      toast(e && e.message ? e.message : 'Could not apply style');
    }
  }

  gallery.addEventListener('click', (e) => {
    const tabBtn = e.target.closest('[data-tab]');
    if (tabBtn) { state.tab = tabBtn.dataset.tab; renderGallery(); return; }
    const catBtn = e.target.closest('[data-cat]');
    if (catBtn) { state.category = catBtn.dataset.cat; renderGallery(); return; }
    const sortBtn = e.target.closest('[data-sort]');
    if (sortBtn) { state.sort = sortBtn.dataset.sort; renderGallery(); return; }
    if (e.target.closest('[data-act="no-style"]')) {
      (async () => {
        try {
          const row = await api(`/api/v1/projects/${encodeURIComponent(projectId)}/clear-style`, 'POST', {});
          close('no-style');
          toast('Style cleared — No style pinned');
          if (typeof opts.onPickStyle === 'function') { try { opts.onPickStyle({ name: '', prompt: '', negative_prompt: '' }); } catch {} }
          if (typeof opts.onApplied === 'function') { try { await opts.onApplied(row); } catch (err) { toast(err && err.message ? err.message : 'Style cleared'); } }
        } catch (err) { toast(err && err.message ? err.message : 'Could not clear style'); }
      })();
      return;
    }
    if (e.target.closest('[data-act="create"]')) { showCreate(); return; }
    const card = e.target.closest('.cs-style-card');
    if (card) {
      const entry = filteredItems()[Number(card.dataset.idx)];
      if (entry) applyEntry(entry, card);
    }
  });
  searchInput.addEventListener('input', () => {
    state.search = searchInput.value.trim();
    renderGallery();
  });

  // ── Create My Style sub-view ──
  const upFiles = [];
  const upUrls = [];
  let saving = false;

  function revokeAllPreviews() {
    upUrls.splice(0).forEach(u => { try { URL.revokeObjectURL(u); } catch {} });
    upFiles.splice(0);
  }
  layer.cleanups.push(revokeAllPreviews);

  function renderCreateFields() {
    const previewsEl = createWrap.querySelector('[data-role="up-previews"]');
    if (!previewsEl) return;
    previewsEl.innerHTML = upFiles.map((f, i) => `
      <div class="cs-up-thumb">
        <img src="${esc(upUrls[i] || '')}" alt="${esc(f.name)}" />
        <button type="button" class="cs-up-remove" data-rm="${i}" aria-label="Remove image">×</button>
      </div>
    `).join('');
    const nameVal = createWrap.querySelector('[data-role="style-name"]').value.trim();
    const btn = createWrap.querySelector('[data-act="save-style"]');
    btn.disabled = saving || upFiles.length === 0 || !nameVal;
    btn.textContent = saving ? 'Saving…' : 'Save My Style';
  }

  function addStyleFiles(fileList) {
    const incoming = Array.from(fileList || []).filter(f => !f.type || f.type.startsWith('image/'));
    if (!incoming.length) return;
    const remaining = 5 - upFiles.length;
    if (incoming.length > remaining) toast('You can upload up to 5 style reference images');
    incoming.slice(0, Math.max(0, remaining)).forEach(f => {
      upFiles.push(f);
      upUrls.push(URL.createObjectURL(f));
    });
    renderCreateFields();
  }

  function showCreate() {
    headTitle.textContent = 'Create My Style';
    headRight.innerHTML = `<button type="button" class="cs-btn" data-cs="back">‹ Back</button><button type="button" class="cs-icon-btn cs-x" data-cs="close-all" aria-label="Close">×</button>`;
    headRight.querySelector('[data-cs="back"]').addEventListener('click', () => showGallery(state.tab));
    headRight.querySelector('[data-cs="close-all"]').addEventListener('click', () => close('close-button'));
    gallery.style.display = 'none';
    createWrap.classList.remove('cs-hidden');

    createWrap.innerHTML = `
      <div class="cs-create-cards">
        <div class="cs-create-card cs-create-active">
          <span class="cs-badge-start">Start Here</span>
          <span class="cs-radio-on"></span>
          <div class="cs-create-icon-circle">${ICON_IMAGE}</div>
          <div class="cs-create-title">Upload Style Reference</div>
          <div><span class="cs-grey-pill">Upload up to 5 images</span></div>
          <p class="cs-muted-p">Upload reference images to guide your generations. Perfect for existing artwork or photos.</p>
          <div class="cs-dropzone" data-role="dropzone">Drag or click to upload</div>
          <div class="cs-upload-previews" data-role="up-previews"></div>
          <input type="file" accept="image/*" multiple class="cs-hidden" data-role="up-input" />
          <div class="cs-create-fields">
            <div>
              <label class="cs-field-label">Style name</label>
              <input class="cs-input" data-role="style-name" placeholder="Name your style" />
            </div>
            <div>
              <label class="cs-field-label">Style notes (optional)</label>
              <input class="cs-input" data-role="style-notes" placeholder="Describe palette, texture, or mood" />
            </div>
          </div>
          <button type="button" class="cs-btn-pill-black cs-save-style-btn" data-act="save-style" disabled>Save My Style</button>
        </div>
        <div class="cs-create-card cs-create-disabled" aria-disabled="true">
          <span class="cs-badge-soon">Coming Soon</span>
          <span class="cs-radio-off"></span>
          <div class="cs-create-icon-circle">${ICON_PALETTE}</div>
          <div class="cs-create-title">Create My LoRA</div>
          <div><span class="cs-grey-pill">Requires 10+ images</span></div>
          <p class="cs-muted-p">Train a custom model for maximum control over artistic styles and character designs.</p>
        </div>
      </div>
    `;

    const dz = createWrap.querySelector('[data-role="dropzone"]');
    const upInput = createWrap.querySelector('[data-role="up-input"]');
    const nameInput = createWrap.querySelector('[data-role="style-name"]');

    dz.addEventListener('click', () => upInput.click());
    dz.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('cs-dropzone-over'); });
    dz.addEventListener('dragenter', (e) => { e.preventDefault(); dz.classList.add('cs-dropzone-over'); });
    dz.addEventListener('dragleave', () => dz.classList.remove('cs-dropzone-over'));
    dz.addEventListener('drop', (e) => {
      e.preventDefault();
      e.stopPropagation();
      dz.classList.remove('cs-dropzone-over');
      if (e.dataTransfer && e.dataTransfer.files) addStyleFiles(e.dataTransfer.files);
    });
    upInput.addEventListener('change', () => {
      addStyleFiles(upInput.files);
      upInput.value = '';
    });
    nameInput.addEventListener('input', renderCreateFields);

    createWrap.querySelector('[data-role="up-previews"]').addEventListener('click', (e) => {
      const rm = e.target.closest('[data-rm]');
      if (!rm) return;
      const idx = Number(rm.dataset.rm);
      try { URL.revokeObjectURL(upUrls[idx]); } catch {}
      upUrls.splice(idx, 1);
      upFiles.splice(idx, 1);
      renderCreateFields();
    });

    createWrap.querySelector('[data-act="save-style"]').addEventListener('click', async () => {
      const name = nameInput.value.trim();
      const notes = createWrap.querySelector('[data-role="style-notes"]').value.trim();
      if (saving || !upFiles.length || !name) return;
      saving = true;
      renderCreateFields();
      try {
        const urls = [];
        for (const f of upFiles.slice(0, 5)) {
          const b64 = await readFileAsB64(f);
          const u = await api('/api/v1/uploads', 'POST', { filename: f.name, data_b64: b64 });
          const url = (u && (u.url || u.thumb_url)) || '';
          if (url) urls.push(url);
        }
        const row = await api(`/api/v1/projects/${encodeURIComponent(projectId)}/styles`, 'POST', {
          name,
          category: 'Cinematic',
          prompt: notes || `${name} reference-matched visual style — match palette, lighting, texture and medium from the style reference images`,
          negative_prompt: '',
          ref_path: urls[0] || '',
          ref_paths: urls,
          apply_to_project: false,
        });
        const cached = Object.assign({}, row, {
          ref_path: row.ref_path || urls[0] || '',
          ref_paths_json: JSON.stringify(urls),
        });
        savedList = [cached].concat(savedList);
        toast('Style saved to Saved Styles');
        saving = false;
        revokeAllPreviews();
        showGallery('saved');
        if (typeof opts.onSaved === 'function') {
          try { opts.onSaved(row); } catch {}
        }
      } catch (e) {
        saving = false;
        renderCreateFields();
        toast(e && e.message ? e.message : 'Could not save style');
      }
    });

    renderCreateFields();
  }

  renderGallery();
  (async () => {
    try {
      const rows = await api(`/api/v1/projects/${encodeURIComponent(projectId)}/styles`);
      savedList = Array.isArray(rows) ? rows : (rows && Array.isArray(rows.items) ? rows.items : []);
      if (!layer.closed) renderGallery();
    } catch (e) {
      toast(e && e.message ? e.message : 'Could not load saved styles');
    }
  })();

  return { close };
}

// ────────────────────────────────────────────────────────────────────────────
// Save as Style from image node
// ────────────────────────────────────────────────────────────────────────────

export function openSaveAsStyleModal(opts) {
  const projectId = opts.projectId || '';
  const imgUrl = opts.imgUrl || '';
  const shell = openModalShell({ cls: 'cs-sm-modal', title: 'Save as Style' });
  const { modal, close } = shell;

  const body = document.createElement('div');
  body.className = 'cs-sm-body';
  body.innerHTML = `
    ${imgUrl ? `<img class="cs-sm-preview" src="${esc(mediaUrl(imgUrl))}" alt="Style preview" />` : ''}
    <div>
      <label class="cs-field-label">Style name</label>
      <input class="cs-input" data-role="name" value="${esc(opts.defaultName || '')}" placeholder="Name your style" />
    </div>
    <div>
      <label class="cs-field-label">Category</label>
      <select class="cs-select" data-role="category">
        ${CATEGORIES.map(c => `<option value="${esc(c)}"${c === 'Cinematic' ? ' selected' : ''}>${esc(c)}</option>`).join('')}
      </select>
    </div>
    <label class="cs-check-row"><input type="checkbox" data-role="apply" /> <span>Apply to project now</span></label>
  `;
  modal.appendChild(body);

  const foot = document.createElement('div');
  foot.className = 'cs-modal-foot';
  foot.innerHTML = `<button type="button" class="cs-btn" data-act="cancel">Cancel</button><button type="button" class="cs-btn-pill-black" data-act="save">Save Style</button>`;
  modal.appendChild(foot);

  const nameInput = body.querySelector('[data-role="name"]');
  const catSel = body.querySelector('[data-role="category"]');
  const applyChk = body.querySelector('[data-role="apply"]');
  const saveBtn = foot.querySelector('[data-act="save"]');
  const syncDisabled = () => { saveBtn.disabled = !nameInput.value.trim(); };
  nameInput.addEventListener('input', syncDisabled);
  syncDisabled();
  foot.querySelector('[data-act="cancel"]').addEventListener('click', () => close('cancel'));

  saveBtn.addEventListener('click', async () => {
    const name = nameInput.value.trim();
    if (!name) return;
    saveBtn.disabled = true;
    saveBtn.textContent = 'Saving…';
    try {
      const applyNow = applyChk.checked;
      const styleRow = await api(`/api/v1/projects/${encodeURIComponent(projectId)}/styles`, 'POST', {
        name,
        category: catSel.value,
        prompt: opts.promptText || `${name} photographic visual style`,
        negative_prompt: '',
        ref_path: imgUrl,
        ref_paths: imgUrl ? [imgUrl] : [],
        apply_to_project: applyNow,
      });
      close('saved');
      toast(applyNow ? 'Saved and applied' : 'Saved to Saved Styles');
      if (typeof opts.onSaved === 'function') {
        try { opts.onSaved(styleRow); } catch {}
      }
    } catch (e) {
      saveBtn.disabled = false;
      saveBtn.textContent = 'Save Style';
      toast(e && e.message ? e.message : 'Could not save style');
    }
  });

  return { close };
}

// ────────────────────────────────────────────────────────────────────────────
// Camera Control panel
// ────────────────────────────────────────────────────────────────────────────

function positionFloatRoot(root, anchorEl, bottomBias = true) {
  const w = root.offsetWidth || 640;
  const h = root.offsetHeight || 600;
  let left, top;
  if (anchorEl && anchorEl.getBoundingClientRect) {
    const r = anchorEl.getBoundingClientRect();
    left = r.left + r.width / 2 - w / 2;
    top = r.bottom + 8;
    if (top + h > window.innerHeight - 10) {
      const above = r.top - h - 8;
      top = above >= 8 ? above : Math.max(8, window.innerHeight - h - 10);
    }
  } else {
    left = (window.innerWidth - w) / 2;
    top = bottomBias ? Math.max(10, window.innerHeight - h - 20) : Math.max(10, (window.innerHeight - h) / 2);
  }
  left = Math.max(8, Math.min(left, window.innerWidth - Math.min(w, window.innerWidth) - 8));
  root.style.left = left + 'px';
  root.style.top = Math.max(8, top) + 'px';
}

function rotationPositionLabel(r) {
  if (r < -40) return 'Left';
  if (r <= -15) return 'Front-Left';
  if (r <= 14) return 'Front';
  if (r <= 40) return 'Front-Right';
  return 'Right';
}

function tiltPositionLabel(t) {
  if (t < -10) return 'Low angle';
  if (t <= 15) return 'Eye-level';
  return 'High angle';
}

function forwardPositionLabel(f) {
  if (f < 2.5) return 'Close';
  if (f <= 7.5) return 'Medium';
  return 'Wide';
}

export function openCameraPanel(opts) {
  const sourceImgUrl = opts.sourceImgUrl || '';
  const models = Array.isArray(opts.models) ? opts.models : [];
  const state = {
    modelId: pickInitialModelId(models, opts.initialModel, 'qwen-image-edit-2511'),
    rotation: -30,
    tilt: 15,
    forward: 5.0,
    prompt: '',
    count: 1,
    resolution: '1k',
    running: false,
  };

  const root = document.createElement('div');
  root.className = 'cs-float-root';
  const sphereGradId = uid('cs-cam-g');
  const clipId = uid('cs-cam-clip');

  const latLines = [-60, -30, 0, 30, 60].map(lat => {
    const rad = lat * Math.PI / 180;
    const cy = (120 - 86 * Math.sin(rad)).toFixed(2);
    const rx = (86 * Math.cos(rad)).toFixed(2);
    const ry = (86 * Math.cos(rad) * 0.24).toFixed(2);
    return `<ellipse cx="120" cy="${cy}" rx="${rx}" ry="${ry}" fill="none" stroke="#d5d3ce" stroke-width="1"/>`;
  }).join('');
  const lonLines = [0, 30, 60, 90, 120, 150].map(deg => {
    const rx = Math.max(0.4, 86 * Math.abs(Math.cos(deg * Math.PI / 180))).toFixed(2);
    return `<ellipse cx="120" cy="120" rx="${rx}" ry="86" fill="none" stroke="#d5d3ce" stroke-width="1"/>`;
  }).join('');

  root.innerHTML = `
    <div class="cs-cam-sphere-card" data-role="sphere-card">
      <div class="cs-cam-sphere-body">
        <svg viewBox="0 0 240 240">
          <defs>
            <clipPath id="${clipId}"><circle cx="120" cy="120" r="30" /></clipPath>
          </defs>
          <circle cx="120" cy="120" r="86" fill="none" stroke="#c9c6be" stroke-width="1.2" />
          ${latLines}
          ${lonLines}
          <line data-role="sight" x1="70" y1="95" x2="120" y2="120" stroke="#9c9a94" stroke-width="1.2" stroke-dasharray="3 3" />
          <circle cx="120" cy="120" r="30" fill="#f0efec" stroke="#e2dfd9" stroke-width="1" />
          ${sourceImgUrl ? `<image href="${esc(mediaUrl(sourceImgUrl))}" x="90" y="90" width="60" height="60" clip-path="url(#${clipId})" preserveAspectRatio="xMidYMid slice" />` : ''}
          <g data-role="cam-icon" transform="translate(70,95)">
            <rect x="-11" y="-8" width="16" height="16" rx="3" fill="#141412" stroke="#ffffff" stroke-width="1.4" />
            <polygon points="5,-5 14,-9 14,9 5,5" fill="#141412" stroke="#ffffff" stroke-width="1.2" />
          </g>
        </svg>
        <button type="button" class="cs-sphere-step cs-sphere-prev" data-act="rot-prev" title="Rotate left (-15°)">&lt;</button>
        <button type="button" class="cs-sphere-step cs-sphere-next" data-act="rot-next" title="Rotate right (+15°)">&gt;</button>
      </div>
      <button type="button" class="cs-cam-collapse" data-act="collapse-sphere" title="Collapse preview">⌄</button>
    </div>
    <div class="cs-panel-card">
      <div class="cs-panel-head">
        <select class="cs-select" data-role="model">${modelOptionsHtmlRich(models, state.modelId, { onlyEdit: true })}</select>
        <button type="button" class="cs-btn" data-act="toggle-settings" title="Generation settings" style="padding:6px 10px">⚙ ⌄</button>
        <button type="button" class="cs-icon-btn cs-x" data-act="close" aria-label="Close">×</button>
      </div>
      <div class="cs-panel-body">
        <div class="cs-settings-row cs-hidden" data-role="settings">
          <div class="cs-settings-field">
            <label class="cs-field-label">Seed</label>
            <input type="number" class="cs-input" data-role="seed" value="-1" />
          </div>
          <div class="cs-settings-field">
            <label class="cs-field-label">Resolution</label>
            <select class="cs-select" data-role="resolution"></select>
          </div>
        </div>
        <div>
          <div class="cs-sliders-grid">
            <div>
              <div class="cs-slider-top"><span>Rotation</span><span class="cs-slider-val" data-role="rot-val">-30°</span></div>
              <input type="range" class="cs-range" data-role="rot" min="-60" max="60" value="-30" />
              <div class="cs-slider-sub" data-role="rot-sub">Front-Left</div>
            </div>
            <div>
              <div class="cs-slider-top"><span>Tilt</span><span class="cs-slider-val" data-role="tilt-val">15°</span></div>
              <input type="range" class="cs-range" data-role="tilt" min="-45" max="45" value="15" />
              <div class="cs-slider-sub" data-role="tilt-sub">Eye-level</div>
            </div>
            <div>
              <div class="cs-slider-top"><span>Forward</span><span class="cs-slider-val" data-role="fwd-val">5.0</span></div>
              <input type="range" class="cs-range" data-role="fwd" min="0" max="10" step="0.1" value="5.0" />
              <div class="cs-slider-sub" data-role="fwd-sub">Medium</div>
            </div>
          </div>
          <div class="cs-reset-row"><button type="button" class="cs-reset-btn" data-act="reset">⟳ Reset</button></div>
        </div>
        <div class="cs-source-row">
          ${sourceImgUrl
            ? `<img class="cs-source-thumb" src="${esc(mediaUrl(sourceImgUrl))}" alt="Source" />`
            : `<div class="cs-source-empty">▧</div>`}
          <div class="cs-source-info">
            <span style="font-size:12px;font-weight:600">Source Image:</span>
            ${sourceImgUrl ? '' : `<div class="cs-warn-banner">Not Supported: connect one image</div>`}
          </div>
        </div>
        <textarea class="cs-textarea" data-role="prompt" placeholder="Describe the desired angle or perspective..."></textarea>
      </div>
      <div class="cs-panel-foot">
        <select class="cs-select cs-count-select" data-role="count" title="Number of images">
          <option value="1" selected>1x</option><option value="2">2x</option><option value="3">3x</option><option value="4">4x</option>
        </select>
        <button type="button" class="cs-run-pill" data-act="run"></button>
      </div>
    </div>
  `;

  document.body.appendChild(root);
  const layer = pushLayer({
    kind: 'panel',
    el: root,
    anchorEl: opts.anchorEl || null,
    baseZ: 210,
    onClose: () => { if (typeof opts.onClose === 'function') { try { opts.onClose(); } catch {} } },
  });
  const close = (reason) => layer.close(reason || 'programmatic');

  const q = (sel) => root.querySelector(sel);
  const modelSel = q('[data-role="model"]');
  const resSel = q('[data-role="resolution"]');
  const rotIn = q('[data-role="rot"]');
  const tiltIn = q('[data-role="tilt"]');
  const fwdIn = q('[data-role="fwd"]');
  const countSel = q('[data-role="count"]');
  const runBtn = q('[data-act="run"]');

  const model = () => models.find(m => m && m.id === state.modelId) || chosenModel(models, state.modelId);

  function syncResolutionOptions() {
    const { html, selected } = resolutionOptionsFor(model(), state.resolution);
    resSel.innerHTML = html;
    state.resolution = selected;
    resSel.value = selected;
  }

  function syncSliders() {
    rotIn.value = String(state.rotation);
    tiltIn.value = String(state.tilt);
    fwdIn.value = state.forward.toFixed(1);
    q('[data-role="rot-val"]').textContent = `${state.rotation}°`;
    q('[data-role="rot-sub"]').textContent = rotationPositionLabel(state.rotation);
    q('[data-role="tilt-val"]').textContent = `${state.tilt}°`;
    q('[data-role="tilt-sub"]').textContent = tiltPositionLabel(state.tilt);
    q('[data-role="fwd-val"]').textContent = state.forward.toFixed(1);
    q('[data-role="fwd-sub"]').textContent = forwardPositionLabel(state.forward);

    const theta = state.rotation * Math.PI / 180;
    const tRad = state.tilt * Math.PI / 180;
    const cx = 120 + 98 * Math.sin(theta);
    const cy = Math.max(24, Math.min(216, 120 - 98 * Math.sin(tRad)));
    const ang = Math.atan2(120 - cy, 120 - cx) * 180 / Math.PI;
    q('[data-role="cam-icon"]').setAttribute('transform', `translate(${cx.toFixed(1)},${cy.toFixed(1)}) rotate(${ang.toFixed(1)})`);
    const sight = q('[data-role="sight"]');
    sight.setAttribute('x1', cx.toFixed(1));
    sight.setAttribute('y1', cy.toFixed(1));
  }

  function syncRunButton() {
    const m = model();
    const cost = estimateModelCostMicros(m, { resolution: state.resolution }) * state.count;
    const costText = formatUsdMicros(cost, m && m.provider);
    const disabled = !sourceImgUrl || !m || !m.available || state.running;
    runBtn.classList.toggle('cs-run-disabled', disabled && !state.running);
    runBtn.disabled = state.running;
    runBtn.innerHTML = runBtnHtml(costText, disabled, state.running);
  }

  syncResolutionOptions();
  syncSliders();
  syncRunButton();
  positionFloatRoot(root, opts.anchorEl || null, true);

  rotIn.addEventListener('input', () => { state.rotation = Number(rotIn.value); syncSliders(); });
  tiltIn.addEventListener('input', () => { state.tilt = Number(tiltIn.value); syncSliders(); });
  fwdIn.addEventListener('input', () => { state.forward = Number(fwdIn.value); syncSliders(); });
  countSel.addEventListener('change', () => { state.count = parseInt(countSel.value, 10) || 1; syncRunButton(); });
  resSel.addEventListener('change', () => { state.resolution = resSel.value; syncRunButton(); });
  q('[data-role="prompt"]').addEventListener('input', (e) => { state.prompt = e.target.value; });
  modelSel.addEventListener('change', () => { state.modelId = modelSel.value; syncResolutionOptions(); syncRunButton(); });

  root.addEventListener('click', (e) => {
    const stepPrev = e.target.closest('[data-act="rot-prev"]');
    const stepNext = e.target.closest('[data-act="rot-next"]');
    if (stepPrev) { state.rotation = Math.max(-60, state.rotation - 15); syncSliders(); return; }
    if (stepNext) { state.rotation = Math.min(60, state.rotation + 15); syncSliders(); return; }
    if (e.target.closest('[data-act="collapse-sphere"]')) {
      const card = q('[data-role="sphere-card"]');
      card.classList.toggle('cs-cam-sphere-collapsed');
      const collapsed = card.classList.contains('cs-cam-sphere-collapsed');
      q('[data-act="collapse-sphere"]').textContent = collapsed ? '⌃' : '⌄';
      return;
    }
    if (e.target.closest('[data-act="toggle-settings"]')) {
      q('[data-role="settings"]').classList.toggle('cs-hidden');
      return;
    }
    if (e.target.closest('[data-act="reset"]')) {
      state.rotation = -30; state.tilt = 15; state.forward = 5.0;
      syncSliders();
      return;
    }
    if (e.target.closest('[data-act="close"]')) { close('close-button'); return; }
  });

  runBtn.addEventListener('click', async () => {
    if (state.running) return;
    const m = model();
    if (!m || !m.available) {
      toast('Select an available model — add RunPod API key in Settings');
      return;
    }
    if (!sourceImgUrl) {
      toast('Not Supported: connect one image');
      return;
    }
    const seedRaw = parseInt(q('[data-role="seed"]').value, 10);
    const seed = Number.isFinite(seedRaw) ? seedRaw : -1;
    const params = {
      model: state.modelId,
      rotation: state.rotation,
      tilt: state.tilt,
      forward: Number(state.forward.toFixed(1)),
      prompt: state.prompt,
      count: state.count,
      resolution: state.resolution,
      format: 'png',
      seed,
    };
    state.running = true;
    syncRunButton();
    try {
      await opts.onRun(params);
      close('ran');
    } catch (e) {
      state.running = false;
      syncRunButton();
      toast(e && e.message ? e.message : 'Camera generation failed');
    }
  });

  return { close, el: root };
}

// ────────────────────────────────────────────────────────────────────────────
// Character Reference panel
// ────────────────────────────────────────────────────────────────────────────

/**
 * openCharacterRefPanel(opts)
 * opts: { anchorEl, characterItems, sceneItems, models, initialModel,
 *         getGroups: () => [{ groupId, name, items: [{ key, title, sub, img }] }],
 *         loadAssetItems?: async () => [{ key, title, sub, img }],
 *         getItemByKey?: (key) => ({ nodeId, title, img } | null),
 *         onPickNodeIds?: (characterIds, sceneIds) => void,
 *         onUploadFiles?: async (files, slotName) => [{ nodeId, title, img }],
 *         onRun: async (params) => void, onClose?: () => void }
 *
 * Mapping requirement: items returned by `getGroups()` / `loadAssetItems()` use `key` === the canvas
 * `nodeId` (string). `openRefPicker` keys picked from those groups are mapped back to `{ nodeId, title, img }`
 * automatically via a cached lookup built from `getGroups()`/`loadAssetItems()` items, with `opts.getItemByKey(key)`
 * used as an extra fallback resolver. `slotName` is `'character'` or `'scene'`.
 */
export function openCharacterRefPanel(opts) {
  const models = Array.isArray(opts.models) ? opts.models : [];
  const chars = (opts.characterItems || []).filter(Boolean).slice(0, 5).map(it => ({ nodeId: it.nodeId, title: it.title || '', img: it.img || '' }));
  const scenes = (opts.sceneItems || []).filter(Boolean).slice(0, 5).map(it => ({ nodeId: it.nodeId, title: it.title || '', img: it.img || '' }));
  const RATIOS = ['16:9', '21:9', '9:16', '1:1', '4:3', '3:4'];
  const state = {
    modelId: pickInitialModelId(models, opts.initialModel, 'qwen-image-edit-2511'),
    prompt: '',
    count: 1,
    aspectRatio: '16:9',
    running: false,
  };
  const knownMap = new Map();
  (chars.concat(scenes)).forEach(it => knownMap.set(String(it.nodeId), it));

  function harvestList(items) {
    (items || []).forEach(it => {
      if (!it || it.key === undefined || it.key === null) return;
      knownMap.set(String(it.key), { nodeId: it.nodeId ?? it.key, title: it.title || '', img: it.img || '' });
    });
  }

  const trackedGetGroups = () => {
    const groups = typeof opts.getGroups === 'function' ? (opts.getGroups() || []) : [];
    groups.forEach(g => harvestList(g.items || []));
    return groups;
  };
  const trackedLoadAssetItems = typeof opts.loadAssetItems === 'function' ? async () => {
    const items = (await opts.loadAssetItems()) || [];
    harvestList(items);
    return items;
  } : undefined;

  // Seed lookup map up front with whatever groups are immediately available.
  trackedGetGroups();

  const root = document.createElement('div');
  root.className = 'cs-float-root';
  root.innerHTML = `
    <div class="cs-panel-card cs-char-card">
      <div class="cs-panel-head">
        <select class="cs-select" data-role="model">${modelOptionsHtmlRich(models, state.modelId, { onlyEdit: true })}</select>
        <button type="button" class="cs-icon-btn cs-x" data-act="close" aria-label="Close">×</button>
      </div>
      <div class="cs-panel-body">
        <div>
          <div class="cs-slot-head"><span>Character:</span><span class="cs-slot-count" data-role="char-count"></span></div>
          <div class="cs-slot-row" data-role="char-row"></div>
        </div>
        <div>
          <div class="cs-slot-head"><span>Reference Scene:</span><span class="cs-slot-count" data-role="scene-count"></span></div>
          <div class="cs-slot-row" data-role="scene-row"></div>
        </div>
        <textarea class="cs-textarea" data-role="prompt" placeholder="Describe the scene to place your character in..."></textarea>
      </div>
      <div class="cs-panel-foot">
        <button type="button" class="cs-btn cs-ratio-btn" data-act="ratio">▭ <span data-role="ratio-label">16:9</span></button>
        <select class="cs-select cs-count-select" data-role="count" title="Number of images">
          <option value="1" selected>1x</option><option value="2">2x</option><option value="3">3x</option><option value="4">4x</option>
        </select>
        <button type="button" class="cs-run-pill" data-act="run"></button>
      </div>
      <input type="file" accept="image/*" multiple class="cs-hidden" data-role="slot-file" />
    </div>
  `;

  document.body.appendChild(root);
  const layer = pushLayer({
    kind: 'panel',
    el: root,
    anchorEl: opts.anchorEl || null,
    baseZ: 210,
    onClose: () => { if (typeof opts.onClose === 'function') { try { opts.onClose(); } catch {} } },
  });
  const close = (reason) => layer.close(reason || 'programmatic');

  const q = (sel) => root.querySelector(sel);
  const modelSel = q('[data-role="model"]');
  const countSel = q('[data-role="count"]');
  const runBtn = q('[data-act="run"]');
  const slotFileEl = q('[data-role="slot-file"]');
  let pendingUploadSlot = 'character';

  const model = () => models.find(m => m && m.id === state.modelId) || chosenModel(models, state.modelId);

  function listFor(slotName) { return slotName === 'character' ? chars : scenes; }

  function notifyPicked() {
    if (typeof opts.onPickNodeIds === 'function') {
      try { opts.onPickNodeIds(chars.map(c => c.nodeId), scenes.map(s => s.nodeId)); } catch {}
    }
  }

  function slotRowsHtml(slotName, arr) {
    const thumbs = arr.map((it, i) => `
      <div class="cs-slot-thumb">
        ${it.img ? `<img src="${esc(mediaUrl(it.img))}" alt="${esc(it.title)}" title="${esc(it.title)}" />` : `<div class="cs-source-empty" style="width:56px;height:56px">▧</div>`}
        <button type="button" class="cs-slot-rm" data-slot="${slotName}" data-idx="${i}" title="Remove">×</button>
      </div>
    `).join('');
    const addTile = `<button type="button" class="cs-slot-add" data-add-slot="${slotName}" title="Pick from canvas or assets">
      <span class="cs-slot-plus">+</span><span class="cs-slot-opt">Optional</span>
    </button>`;
    const upLink = opts.onUploadFiles ? `<button type="button" class="cs-slot-upload" data-upload-slot="${slotName}">Upload</button>` : '';
    return thumbs + addTile + upLink;
  }

  function syncRun() {
    q('[data-role="char-count"]').textContent = `${chars.length} of 5`;
    q('[data-role="scene-count"]').textContent = `${scenes.length} of 5`;
    q('[data-role="char-row"]').innerHTML = slotRowsHtml('character', chars);
    q('[data-role="scene-row"]').innerHTML = slotRowsHtml('scene', scenes);
    q('[data-role="ratio-label"]').textContent = state.aspectRatio;

    const m = model();
    const cost = estimateModelCostMicros(m, { resolution: '1k' }) * state.count;
    const costText = formatUsdMicros(cost, m && m.provider);
    const disabled = !state.prompt.trim() || chars.length < 1 || !m || !m.available || state.running;
    runBtn.classList.toggle('cs-run-disabled', disabled && !state.running);
    runBtn.disabled = state.running;
    runBtn.innerHTML = runBtnHtml(costText, disabled, state.running);
  }

  async function handleSlotFiles(files, slotName) {
    if (!opts.onUploadFiles || !files || !files.length) return [];
    try {
      const uploaded = await opts.onUploadFiles(files, slotName);
      const arr = listFor(slotName);
      const addedKeys = [];
      if (Array.isArray(uploaded)) {
        uploaded.forEach(u => {
          if (!u || u.nodeId === undefined) return;
          const item = { nodeId: u.nodeId, title: u.title || '', img: u.img || '' };
          knownMap.set(String(item.nodeId), item);
          if (!arr.some(x => String(x.nodeId) === String(item.nodeId)) && arr.length < 5) {
            arr.push(item);
            addedKeys.push(String(item.nodeId));
          }
        });
      }
      syncRun();
      notifyPicked();
      return addedKeys;
    } catch (e) {
      toast(e && e.message ? e.message : 'Upload failed');
      return [];
    }
  }

  function openSlotPicker(slotName, anchorBtn) {
    const currentArr = listFor(slotName);
    openRefPicker({
      anchorEl: anchorBtn || root,
      max: 5,
      title: slotName === 'character' ? 'Character Reference' : 'Reference Scene',
      getGroups: trackedGetGroups,
      loadAssetItems: trackedLoadAssetItems,
      selectedKeys: currentArr.map(it => String(it.nodeId)),
      onUpload: opts.onUploadFiles ? (files) => handleSlotFiles(files, slotName) : undefined,
      onPick: (keys) => {
        const resolved = [];
        keys.forEach(k => {
          if (resolved.length >= 5) return;
          const ks = String(k);
          let item = knownMap.get(ks) || null;
          if (!item && typeof opts.getItemByKey === 'function') {
            const r = opts.getItemByKey(ks);
            if (r) item = { nodeId: r.nodeId ?? ks, title: r.title || '', img: r.img || '' };
          }
          if (!item) item = { nodeId: ks, title: '', img: '' };
          if (!resolved.some(x => String(x.nodeId) === String(item.nodeId))) resolved.push(item);
        });
        if (slotName === 'character') chars.splice(0, chars.length, ...resolved);
        else scenes.splice(0, scenes.length, ...resolved);
        syncRun();
        notifyPicked();
      },
    });
  }

  syncRun();
  positionFloatRoot(root, opts.anchorEl || null, true);

  modelSel.addEventListener('change', () => { state.modelId = modelSel.value; syncRun(); });
  countSel.addEventListener('change', () => { state.count = parseInt(countSel.value, 10) || 1; syncRun(); });
  q('[data-role="prompt"]').addEventListener('input', (e) => { state.prompt = e.target.value; syncRun(); });

  slotFileEl.addEventListener('change', async () => {
    const files = slotFileEl.files;
    slotFileEl.value = '';
    await handleSlotFiles(files, pendingUploadSlot);
  });

  root.addEventListener('click', (e) => {
    if (e.target.closest('[data-act="close"]')) { close('close-button'); return; }
    const rm = e.target.closest('.cs-slot-rm');
    if (rm) {
      const arr = listFor(rm.dataset.slot);
      arr.splice(Number(rm.dataset.idx), 1);
      syncRun();
      notifyPicked();
      return;
    }
    const add = e.target.closest('[data-add-slot]');
    if (add) { openSlotPicker(add.dataset.addSlot, add); return; }
    const up = e.target.closest('[data-upload-slot]');
    if (up) { pendingUploadSlot = up.dataset.uploadSlot; slotFileEl.click(); return; }
    if (e.target.closest('[data-act="ratio"]')) {
      openRatioMenu();
    }
  });

  let activeRatioLayer = null;
  layer.cleanups.push(() => { if (activeRatioLayer) activeRatioLayer.close('parent-closed'); });

  function openRatioMenu() {
    if (activeRatioLayer) activeRatioLayer.close('reopen');
    const menu = document.createElement('div');
    menu.className = 'cs-ratio-menu';
    menu.innerHTML = RATIOS.map(r => `<button type="button" class="cs-ratio-opt${r === state.aspectRatio ? ' cs-ratio-on' : ''}" data-r="${r}">${r}</button>`).join('');
    document.body.appendChild(menu);
    const ratioLayer = pushLayer({
      kind: 'popover',
      el: menu,
      anchorEl: q('[data-act="ratio"]'),
      baseZ: 270,
      onClose: () => { if (activeRatioLayer === ratioLayer) activeRatioLayer = null; },
    });
    activeRatioLayer = ratioLayer;
    const rBtn = q('[data-act="ratio"]');
    const rr = rBtn.getBoundingClientRect();
    menu.style.left = Math.max(8, Math.min(rr.left, window.innerWidth - 130)) + 'px';
    menu.style.top = Math.max(8, rr.top - menu.offsetHeight - 6) + 'px';
    menu.addEventListener('click', (e) => {
      const b = e.target.closest('[data-r]');
      if (!b) return;
      state.aspectRatio = b.dataset.r;
      ratioLayer.close('picked');
      syncRun();
    });
  }

  runBtn.addEventListener('click', async () => {
    if (state.running) return;
    const m = model();
    if (!m || !m.available) {
      toast('Select an available model — add RunPod API key in Settings');
      return;
    }
    if (!state.prompt.trim()) {
      toast('Describe the scene to place your character in');
      return;
    }
    if (chars.length < 1) {
      toast('Add at least one character reference image');
      return;
    }
    const params = {
      model: state.modelId,
      characterIds: chars.map(c => c.nodeId),
      sceneIds: scenes.map(s => s.nodeId),
      prompt: state.prompt.trim(),
      aspectRatio: state.aspectRatio,
      count: state.count,
      resolution: '1k',
      format: 'png',
    };
    state.running = true;
    syncRun();
    try {
      await opts.onRun(params);
      close('ran');
    } catch (e) {
      state.running = false;
      syncRun();
      toast(e && e.message ? e.message : 'Generation failed');
    }
  });

  return { close, el: root };
}

// ────────────────────────────────────────────────────────────────────────────
// Inpaint modal
// ────────────────────────────────────────────────────────────────────────────

export function openInpaintModal(opts) {
  const imgUrl = opts.imgUrl || '';
  const models = Array.isArray(opts.models) ? opts.models : [];
  const editModels = models.filter(m => m && m.supports_edit);
  const defaultModelId = editModels.some(m => m.id === 'qwen-image-edit')
    ? 'qwen-image-edit'
    : ((editModels.find(m => m.available) || editModels[0] || models[0] || {}).id || 'qwen-image-edit');

  const shell = openModalShell({ cls: 'cs-inpaint-modal', title: 'Inpaint — edit painted area' });
  const { modal, layer, close } = shell;

  const body = document.createElement('div');
  body.className = 'cs-inpaint-body';
  body.innerHTML = `
    <div class="cs-inpaint-stage" data-role="stage">
      <div class="cs-inpaint-wrap" data-role="wrap">
        <img class="cs-inpaint-img" data-role="img" src="${esc(mediaUrl(imgUrl))}" alt="Inpaint source" draggable="false" />
        <canvas class="cs-inpaint-canvas" data-role="overlay"></canvas>
      </div>
    </div>
    <div class="cs-inpaint-side">
      <div>
        <div class="cs-slider-top"><span>Brush size</span><span class="cs-slider-val" data-role="brush-val">36</span></div>
        <input type="range" class="cs-range" data-role="brush" min="8" max="120" value="36" />
      </div>
      <div class="cs-seg">
        <button type="button" class="cs-seg-btn cs-seg-on" data-mode="paint">Paint</button>
        <button type="button" class="cs-seg-btn" data-mode="erase">Erase</button>
      </div>
      <button type="button" class="cs-btn" data-act="clear">Clear mask</button>
      <div>
        <label class="cs-field-label">Prompt</label>
        <textarea class="cs-textarea" data-role="prompt" placeholder="Describe what to change inside the painted area..."></textarea>
      </div>
      <div>
        <label class="cs-field-label">Model</label>
        <select class="cs-select" data-role="model">${modelOptionsHtmlRich(models, defaultModelId, { onlyEdit: true })}</select>
      </div>
      <div class="cs-side-run-row">
        <button type="button" class="cs-run-pill" data-act="run"></button>
      </div>
      <p class="cs-note" style="margin:0">Only the painted region is replaced; the rest stays pixel-identical.</p>
    </div>
  `;
  modal.appendChild(body);

  const q = (sel) => body.querySelector(sel);
  const stage = q('[data-role="stage"]');
  const wrapEl = q('[data-role="wrap"]');
  const img = q('[data-role="img"]');
  const overlay = q('[data-role="overlay"]');
  const octx = overlay.getContext('2d');
  const maskCanvas = document.createElement('canvas');
  const mctx = maskCanvas.getContext('2d');
  const tintCanvas = document.createElement('canvas');
  const tctx = tintCanvas.getContext('2d');
  const runBtn = q('[data-act="run"]');
  const modelSel = q('[data-role="model"]');

  let initialized = false;
  let brushSize = 36;
  let paintMode = true;
  let drawing = false;
  let lastPt = null;
  let strokeCount = 0;
  let running = false;

  const model = () => models.find(m => m && m.id === modelSel.value) || null;

  function syncCost() {
    const m = model();
    const cost = estimateModelCostMicros(m, { resolution: '1k' });
    runBtn.innerHTML = runBtnHtml(formatUsdMicros(cost, m && m.provider), false, running);
    runBtn.disabled = running;
  }

  function fitDisplay() {
    if (!img.naturalWidth || !img.naturalHeight) return;
    const nw = img.naturalWidth;
    const nh = img.naturalHeight;
    const maxW = Math.max(140, stage.clientWidth - 32);
    const maxH = Math.max(200, Math.round(window.innerHeight * 0.52));
    const scale = Math.min(maxW / nw, maxH / nh, 1);
    const dw = Math.max(1, Math.round(nw * scale));
    const dh = Math.max(1, Math.round(nh * scale));
    wrapEl.style.width = dw + 'px';
    wrapEl.style.height = dh + 'px';
    img.style.width = dw + 'px';
    img.style.height = dh + 'px';
    overlay.style.width = dw + 'px';
    overlay.style.height = dh + 'px';
  }

  function initBuffers() {
    if (initialized || !img.naturalWidth) return;
    initialized = true;
    overlay.width = img.naturalWidth;
    overlay.height = img.naturalHeight;
    maskCanvas.width = img.naturalWidth;
    maskCanvas.height = img.naturalHeight;
    tintCanvas.width = img.naturalWidth;
    tintCanvas.height = img.naturalHeight;
    mctx.globalCompositeOperation = 'source-over';
    mctx.fillStyle = '#000000';
    mctx.fillRect(0, 0, maskCanvas.width, maskCanvas.height);
    fitDisplay();
  }

  img.addEventListener('load', () => { initBuffers(); fitDisplay(); });
  if (img.complete && img.naturalWidth > 0) initBuffers();

  const onResize = () => { if (initialized) fitDisplay(); };
  window.addEventListener('resize', onResize);
  layer.cleanups.push(() => window.removeEventListener('resize', onResize));

  function pointFrom(e) {
    const r = overlay.getBoundingClientRect();
    if (!r.width || !r.height) return { x: 0, y: 0 };
    return {
      x: (e.clientX - r.left) * (overlay.width / r.width),
      y: (e.clientY - r.top) * (overlay.height / r.height),
    };
  }

  function paintSeg(p0, p1) {
    const r = brushSize / 2;
    mctx.save();
    mctx.globalCompositeOperation = 'source-over';
    mctx.strokeStyle = paintMode ? '#ffffff' : '#000000';
    mctx.fillStyle = paintMode ? '#ffffff' : '#000000';
    mctx.lineCap = 'round';
    mctx.lineJoin = 'round';
    mctx.lineWidth = brushSize;
    mctx.beginPath();
    mctx.moveTo(p0.x, p0.y);
    mctx.lineTo(p1.x, p1.y);
    mctx.stroke();
    mctx.beginPath();
    mctx.arc(p1.x, p1.y, r, 0, Math.PI * 2);
    mctx.fill();
    mctx.restore();

    tctx.save();
    tctx.globalCompositeOperation = paintMode ? 'source-over' : 'destination-out';
    tctx.strokeStyle = '#ff3c3c';
    tctx.fillStyle = '#ff3c3c';
    tctx.lineCap = 'round';
    tctx.lineJoin = 'round';
    tctx.lineWidth = brushSize;
    tctx.beginPath();
    tctx.moveTo(p0.x, p0.y);
    tctx.lineTo(p1.x, p1.y);
    tctx.stroke();
    tctx.beginPath();
    tctx.arc(p1.x, p1.y, r, 0, Math.PI * 2);
    tctx.fill();
    tctx.restore();

    octx.save();
    octx.globalCompositeOperation = 'source-over';
    octx.clearRect(0, 0, overlay.width, overlay.height);
    octx.globalAlpha = 0.42;
    octx.drawImage(tintCanvas, 0, 0);
    octx.restore();
  }

  overlay.addEventListener('pointerdown', (e) => {
    if (e.button !== undefined && e.button !== 0) return;
    e.preventDefault();
    initBuffers();
    drawing = true;
    try { overlay.setPointerCapture(e.pointerId); } catch {}
    lastPt = pointFrom(e);
    paintSeg(lastPt, lastPt);
    if (paintMode) strokeCount += 1;
  });
  overlay.addEventListener('pointermove', (e) => {
    if (!drawing || !lastPt) return;
    if (e.pointerType === 'mouse' && !(e.buttons & 1)) { drawing = false; return; }
    const p = pointFrom(e);
    paintSeg(lastPt, p);
    lastPt = p;
  });
  const endStroke = () => { drawing = false; lastPt = null; };
  overlay.addEventListener('pointerup', endStroke);
  overlay.addEventListener('pointercancel', endStroke);
  overlay.addEventListener('contextmenu', (e) => e.preventDefault());

  q('[data-role="brush"]').addEventListener('input', (e) => {
    brushSize = Number(e.target.value) || 36;
    q('[data-role="brush-val"]').textContent = String(brushSize);
  });
  body.querySelectorAll('[data-mode]').forEach(btn => {
    btn.addEventListener('click', () => {
      paintMode = btn.dataset.mode === 'paint';
      body.querySelectorAll('[data-mode]').forEach(b => b.classList.toggle('cs-seg-on', b === btn));
    });
  });
  q('[data-act="clear"]').addEventListener('click', () => {
    initBuffers();
    mctx.fillStyle = '#000000';
    mctx.fillRect(0, 0, maskCanvas.width, maskCanvas.height);
    tctx.clearRect(0, 0, tintCanvas.width, tintCanvas.height);
    octx.clearRect(0, 0, overlay.width, overlay.height);
    strokeCount = 0;
  });
  modelSel.addEventListener('change', syncCost);
  syncCost();

  runBtn.addEventListener('click', async () => {
    if (running) return;
    const prompt = q('[data-role="prompt"]').value.trim();
    if (!prompt) { toast('Describe what to change inside the painted area'); return; }
    if (strokeCount <= 0) { toast('Paint over the area to change first'); return; }
    initBuffers();
    const dataUrl = maskCanvas.toDataURL('image/png');
    const commaIdx = dataUrl.indexOf(',');
    const maskB64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
    running = true;
    syncCost();
    try {
      await opts.onRun({
        prompt,
        model: modelSel.value,
        mask_data_b64: maskB64,
        count: 1,
      });
      close('ran');
    } catch (e) {
      running = false;
      syncCost();
      toast(e && e.message ? e.message : 'Inpaint failed');
    }
  });

  return { close };
}

// ────────────────────────────────────────────────────────────────────────────
// Adjust Color & Light modal
// ────────────────────────────────────────────────────────────────────────────

export function openAdjustColorModal(opts) {
  const imgUrl = opts.imgUrl || '';
  const DEF = { brightness: 0, contrast: 1, saturation: 1, gamma: 1, warmth: 0 };
  const SLIDERS = [
    { key: 'brightness', label: 'Brightness', min: -0.5, max: 0.5, step: 0.01 },
    { key: 'contrast', label: 'Contrast', min: 0.5, max: 2, step: 0.01 },
    { key: 'saturation', label: 'Saturation', min: 0, max: 2, step: 0.01 },
    { key: 'gamma', label: 'Gamma', min: 0.5, max: 2, step: 0.05 },
    { key: 'warmth', label: 'Warmth', min: -1, max: 1, step: 0.01 },
  ];
  const state = Object.assign({}, DEF);
  const shell = openModalShell({ cls: 'cs-grade-modal', title: 'Adjust Color & Light' });
  const { modal, close } = shell;

  const body = document.createElement('div');
  body.className = 'cs-grade-body';
  body.innerHTML = `
    <div class="cs-preview-stage">
      <div class="cs-grade-preview">
        <img data-role="preview" src="${esc(mediaUrl(imgUrl))}" alt="Preview" />
        <div class="cs-tint" data-role="tint"></div>
      </div>
    </div>
    <div class="cs-grade-ctrl">
      ${SLIDERS.map(s => `
        <div>
          <div class="cs-grade-row-top"><span>${s.label}</span><span class="cs-slider-val" data-val="${s.key}"></span></div>
          <input type="range" class="cs-range" data-key="${s.key}" min="${s.min}" max="${s.max}" step="${s.step}" value="${s.def}" />
        </div>
      `).join('')}
    </div>
  `;
  modal.appendChild(body);

  const note = document.createElement('div');
  note.className = 'cs-note-bar';
  note.textContent = 'Local ffmpeg pixel grade · Free · adds a new image node (original untouched)';
  modal.appendChild(note);

  const foot = document.createElement('div');
  foot.className = 'cs-modal-foot';
  foot.innerHTML = `<button type="button" class="cs-btn" data-act="reset">Reset</button><button type="button" class="cs-btn-pill-black" data-act="apply">Apply grade · Free</button>`;
  modal.appendChild(foot);

  const previewImg = body.querySelector('[data-role="preview"]');
  const tintEl = body.querySelector('[data-role="tint"]');

  function refresh() {
    SLIDERS.forEach(s => {
      const val = state[s.key];
      body.querySelector(`input[data-key="${s.key}"]`).value = String(val);
      body.querySelector(`[data-val="${s.key}"]`).textContent = val.toFixed(2);
    });
    const b = Math.round((1 + state.brightness) * 100) / 100;
    const c = Math.round(state.contrast * 100) / 100;
    const sat = Math.round(state.saturation * 100) / 100;
    previewImg.style.filter = `brightness(${b}) contrast(${c}) saturate(${sat})`;
    tintEl.style.backgroundColor = state.warmth >= 0 ? '#ff9a3c' : '#4aa8ff';
    tintEl.style.opacity = String(Math.abs(state.warmth) * 0.25);
  }

  body.querySelectorAll('input[data-key]').forEach(inp => {
    inp.addEventListener('input', () => {
      state[inp.dataset.key] = Number(inp.value);
      refresh();
    });
  });

  foot.querySelector('[data-act="reset"]').addEventListener('click', () => {
    Object.assign(state, DEF);
    refresh();
  });

  foot.querySelector('[data-act="apply"]').addEventListener('click', async () => {
    try {
      await opts.onApply({
        brightness: state.brightness,
        contrast: state.contrast,
        saturation: state.saturation,
        gamma: state.gamma,
        warmth: state.warmth,
      });
      close('applied');
    } catch (e) {
      toast(e && e.message ? e.message : 'Color grade failed');
    }
  });

  refresh();
  return { close };
}

// ────────────────────────────────────────────────────────────────────────────
// Upscale modal
// ────────────────────────────────────────────────────────────────────────────

export function openUpscaleModal(opts) {
  const imgUrl = opts.imgUrl || '';
  const radioName = uid('cs-upscale');
  const shell = openModalShell({ cls: 'cs-sm-modal', title: 'Upscale Image' });
  const { modal, close } = shell;

  const body = document.createElement('div');
  body.className = 'cs-sm-body';
  body.innerHTML = `
    ${imgUrl ? `<img class="cs-sm-preview" src="${esc(mediaUrl(imgUrl))}" alt="Preview" />` : ''}
    <div class="cs-radio-cards">
      <label class="cs-radio-card cs-radio-card-on">
        <input type="radio" name="${radioName}" value="2" checked />
        <span>2×<span class="cs-radio-card-sub">Local Lanczos 2× scale</span></span>
      </label>
      <label class="cs-radio-card">
        <input type="radio" name="${radioName}" value="4" />
        <span>4×<span class="cs-radio-card-sub">Local Lanczos 4× scale</span></span>
      </label>
    </div>
    <div class="cs-note-bar" style="margin:0">Local Lanczos resampling · Free · runs on this machine</div>
  `;
  modal.appendChild(body);

  const foot = document.createElement('div');
  foot.className = 'cs-modal-foot';
  foot.innerHTML = `<button type="button" class="cs-btn" data-act="cancel">Cancel</button><button type="button" class="cs-btn-pill-black" data-act="upscale">Upscale image</button>`;
  modal.appendChild(foot);

  body.querySelectorAll('input[type="radio"]').forEach(r => {
    r.addEventListener('change', () => {
      body.querySelectorAll('.cs-radio-card').forEach(card => {
        card.classList.toggle('cs-radio-card-on', card.querySelector('input').checked);
      });
    });
  });

  foot.querySelector('[data-act="cancel"]').addEventListener('click', () => close('cancel'));
  foot.querySelector('[data-act="upscale"]').addEventListener('click', async () => {
    const checked = body.querySelector('input[type="radio"]:checked');
    const scale = checked ? Number(checked.value) : 2;
    const btn = foot.querySelector('[data-act="upscale"]');
    btn.disabled = true;
    try {
      await opts.onApply({ scale });
      close('applied');
    } catch (e) {
      btn.disabled = false;
      toast(e && e.message ? e.message : 'Upscale failed');
    }
  });

  return { close };
}

// ────────────────────────────────────────────────────────────────────────────
// Change Style modal
// ────────────────────────────────────────────────────────────────────────────

export function openChangeStyleModal(opts) {
  const projectId = opts.projectId || '';
  const models = Array.isArray(opts.models) ? opts.models : [];
  const projectStylePrompt = opts.projectStylePrompt || '';
  const modelId = pickInitialModelId(models, 'p-image-edit', 'p-image-edit');

  const shell = openModalShell({
    cls: 'cs-change-modal',
    title: 'Change Style',
    subtitle: 'Change the visual medium while keeping content, framing and character identity.',
  });
  const { modal, close } = shell;

  const body = document.createElement('div');
  body.className = 'cs-change-body';
  body.innerHTML = `
    <div class="cs-change-left">
      ${opts.imgUrl ? `<img class="cs-change-src" src="${esc(mediaUrl(opts.imgUrl))}" alt="Source" />` : ''}
      <div class="cs-note">Content, framing and character identity stay matched to this image.</div>
    </div>
    <div class="cs-change-right">
      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
        ${projectStylePrompt ? `<button type="button" class="cs-chip" data-act="project-style">✦ Use current project style</button>` : ''}
        <span class="cs-note" data-role="selected-label">Select a style below</span>
      </div>
      <input class="cs-input" data-role="search" placeholder="Search styles..." />
      <div class="cs-mini-grid" data-role="grid"></div>
      <textarea class="cs-textarea" data-role="prompt" placeholder="Optional extra note (e.g. keep red sweater)..."></textarea>
    </div>
  `;
  modal.appendChild(body);

  const foot = document.createElement('div');
  foot.className = 'cs-modal-foot cs-modal-foot-between';
  foot.innerHTML = `<span class="cs-foot-left">Visual medium restyle · keeps original framing</span>
    <div style="display:flex;align-items:center;gap:8px;min-width:280px;flex:1;max-width:440px;justify-content:flex-end">
      <select class="cs-select" data-role="model" style="max-width:270px">${modelOptionsHtmlRich(models, modelId, { onlyEdit: true })}</select>
      <button type="button" class="cs-run-pill" data-act="run"></button>
    </div>`;
  modal.appendChild(foot);

  const q = (sel) => body.querySelector(sel);
  const gridEl = q('[data-role="grid"]');
  const searchEl = q('[data-role="search"]');
  const selLabelEl = q('[data-role="selected-label"]');
  const modelSel = foot.querySelector('[data-role="model"]');
  const runBtn = foot.querySelector('[data-act="run"]');

  let allStyles = CURATED_STYLES.map(sp => ({
    key: 'curated:' + sp.id,
    name: sp.name,
    category: sp.category,
    prompt: sp.prompt,
    negative_prompt: sp.negative || '',
    img: sp.thumb,
  }));
  let selected = null;
  let query = '';
  let running = false;

  const model = () => models.find(m => m && m.id === modelSel.value) || null;

  function renderCards() {
    const qstr = query.toLowerCase();
    const list = allStyles.filter(s => !qstr || s.name.toLowerCase().includes(qstr) || (s.prompt || '').toLowerCase().includes(qstr));
    if (!list.length) {
      gridEl.innerHTML = `<div class="cs-note" style="grid-column:1/-1;padding:12px">No styles match.</div>`;
      return;
    }
    gridEl.innerHTML = list.map(s => {
      const on = selected && selected.key === s.key;
      const imgSrc = s.key.startsWith('saved:') ? mediaUrl(s.img) : s.img;
      return `<div class="cs-mini-card${on ? ' cs-mini-card-on' : ''}" data-key="${esc(s.key)}" title="${esc(s.prompt)}">
        ${imgSrc ? `<img src="${esc(imgSrc)}" alt="" loading="lazy" />` : `<div class="cs-mini-ph"></div>`}
        <div class="cs-mini-name">${esc(s.name)}</div>
      </div>`;
    }).join('');
  }

  function syncRun() {
    const m = model();
    const cost = estimateModelCostMicros(m, { resolution: '1k' });
    runBtn.classList.toggle('cs-run-disabled', !selected || running);
    runBtn.disabled = running;
    runBtn.innerHTML = runBtnHtml(formatUsdMicros(cost, m && m.provider), !selected, running);
    selLabelEl.textContent = selected ? `Selected: ${selected.name}` : 'Select a style below';
  }

  modelSel.addEventListener('change', syncRun);
  searchEl.addEventListener('input', () => { query = searchEl.value.trim(); renderCards(); });

  gridEl.addEventListener('click', (e) => {
    const card = e.target.closest('.cs-mini-card[data-key]');
    if (!card) return;
    const item = allStyles.find(s => s.key === card.dataset.key);
    if (!item) return;
    selected = { key: item.key, name: item.name, prompt: item.prompt || '', negative_prompt: item.negative_prompt || '' };
    const chip = q('[data-act="project-style"]');
    if (chip) chip.classList.remove('cs-chip-on');
    renderCards();
    syncRun();
  });

  const projChip = q('[data-act="project-style"]');
  if (projChip) {
    projChip.addEventListener('click', () => {
      selected = { key: '__project_style', name: 'Current Project Style', prompt: projectStylePrompt, negative_prompt: '' };
      projChip.classList.add('cs-chip-on');
      renderCards();
      syncRun();
    });
  }

  runBtn.addEventListener('click', async () => {
    if (running) return;
    if (!selected) { toast('Choose a style first'); return; }
    running = true;
    syncRun();
    try {
      await opts.onRun({
        model: modelSel.value,
        styleName: selected.name,
        stylePrompt: selected.prompt,
        prompt: q('[data-role="prompt"]').value,
        aspectRatio: 'match',
        resolution: '1k',
        format: 'png',
        count: 1,
      });
      close('ran');
    } catch (e) {
      running = false;
      syncRun();
      toast(e && e.message ? e.message : 'Change Style failed');
    }
  });

  renderCards();
  syncRun();

  (async () => {
    if (!projectId) return;
    try {
      const rows = await api(`/api/v1/projects/${encodeURIComponent(projectId)}/styles`);
      const list = Array.isArray(rows) ? rows : [];
      const mapped = list.map(s => {
        const urls = parseSavedRefPaths(s);
        return {
          key: 'saved:' + s.id,
          name: s.name,
          category: s.category || 'Cinematic',
          prompt: s.prompt || '',
          negative_prompt: s.negative_prompt || '',
          img: urls[0] || s.ref_path || '',
        };
      });
      allStyles = mapped.concat(allStyles);
      renderCards();
    } catch {}
  })();

  return { close };
}

// ────────────────────────────────────────────────────────────────────────────
// Side-by-side Compare modal
// ────────────────────────────────────────────────────────────────────────────

export function openCompareModal(opts) {
  const items = Array.isArray(opts.items) ? opts.items : [];
  const title = opts.title || 'Compare shots side by side';
  const shell = openModalShell({ cls: 'cs-compare-modal', title, baseZ: 220 });
  const { modal, close } = shell;

  if (items.length < 2) {
    const hint = document.createElement('div');
    hint.className = 'cs-compare-hint';
    hint.textContent = 'Select at least two image nodes to compare side by side.';
    modal.appendChild(hint);
  }

  const scroll = document.createElement('div');
  scroll.className = 'cs-compare-scroll';
  const cols = Math.min(Math.max(items.length, 1), 4);
  const grid = document.createElement('div');
  grid.className = 'cs-compare-grid';
  grid.style.gridTemplateColumns = `repeat(${cols}, minmax(0, 1fr))`;
  if (items.length > 4) grid.style.minWidth = `${items.length * 300}px`;

  grid.innerHTML = items.map(it => {
    const meta = [it.dimsText, it.modelLabel].filter(Boolean).map(x => esc(x)).join(' · ');
    return `<div class="cs-compare-col">
      <div class="cs-compare-col-head">
        <div class="cs-compare-title">${esc(it.title || 'Untitled')}</div>
        ${meta ? `<div class="cs-compare-meta">${meta}</div>` : ''}
      </div>
      <img src="${esc(mediaUrl(it.img || ''))}" alt="${esc(it.title || '')}" style="width:100%;height:auto;max-height:64vh;object-fit:contain;background:#f2f1ee" />
      <div class="cs-compare-prompt" title="${esc(it.prompt || '')}">${esc(it.prompt || '')}</div>
      <div class="cs-compare-actions"><a class="cs-btn cs-dl-link" href="${esc(mediaUrl(it.img || ''))}" download>Download</a></div>
    </div>`;
  }).join('');
  scroll.appendChild(grid);
  modal.appendChild(scroll);

  return { close };
}

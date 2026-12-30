import { esc, icon, toast, mediaUrl, readFileAsB64 } from './api.js';
import { S } from './state.js';
import { jfetch, openOverlay } from './pod_common.js';

let moneyFmt = null;
let moneyFmtLoading = null;

function localFormatMoney(usdMicros) {
  const m = Number(usdMicros) || 0;
  if ((S.currencyDisplay || 'INR') === 'USD') return `$${(m / 1e6).toFixed(2)}`;
  const rateMilli = Number(S.usdInrMilli) > 0 ? Number(S.usdInrMilli) : 93631;
  const paise = Math.round(m * rateMilli / 1e7);
  if (paise < 1) return '<₹0.01';
  const rs = String(Math.floor(paise / 100)).replace(/\B(?=(\d{2})+(?!\d))/g, ',');
  return `₹${rs}.${String(paise % 100).padStart(2, '0')}`;
}

function getMoneyFormatter() {
  if (moneyFmt) return Promise.resolve(moneyFmt);
  if (!moneyFmtLoading) {
    moneyFmtLoading = import('./cv_image_studio.js')
      .then(m => { if (typeof m.formatMoneyMicros === 'function') moneyFmt = m.formatMoneyMicros; return moneyFmt || localFormatMoney; })
      .catch(() => localFormatMoney);
  }
  return moneyFmtLoading;
}

function moneyLabel(micros) {
  return moneyFmt ? moneyFmt(micros) : localFormatMoney(micros);
}

function errMsg(err, fallback = 'Operation failed') {
  return (err && (err.detail || (err.data && err.data.detail) || err.message)) || fallback;
}

function projectIdFrom(opts, src) {
  return opts.projectId || (src && src.projectId) || S.projectId || S.activeProjectId || '';
}

function canvasIdFrom(opts, src) {
  return opts.canvasId || (src && src.canvasId) || (S.canvasData && S.canvasData.canvas && S.canvasData.canvas.id) || '';
}

function sceneIdFrom(opts, src) {
  return opts.sceneId || (src && src.sceneId) || S.activeSceneId || '';
}

export function resolveSrc(opts = {}) {
  const o = opts || {};
  const n = o.node && typeof o.node === 'object' ? o.node : null;
  const t = o.take && typeof o.take === 'object' ? o.take : null;
  const mediaish = v => typeof v === 'string' && (v.startsWith('/media/') || v.startsWith('data/media/') || /^https?:\/\//.test(v) || /\.(mp4|mov|webm)(\?|$)/i.test(v));
  const rawAssetPath = o.sourceAssetPath || o.assetPath || o.asset_path
    || (t && t.asset_path) || (t && t.video_path)
    || (n && mediaish(n.ref_id) ? n.ref_id : '')
    || (n && mediaish(n.body) ? n.body : '') || '';
  let takeId = o.sourceTakeId || o.takeId || o.take_id || (t && t.id) || '';
  if (!takeId && n && typeof n.ref_id === 'string' && !mediaish(n.ref_id)) takeId = n.ref_id;
  return {
    takeId: takeId || '',
    assetPath: rawAssetPath || '',
    title: o.title || (t && (t.label || t.title)) || (n && n.title) || 'Clip',
    projectId: o.projectId || (t && t.project_id) || '',
    canvasId: o.canvasId || (n && n.canvas_id) || '',
    sceneId: o.sceneId || (n && n.scene_id) || '',
    nodeId: o.nearNodeId || (n && n.id) || o.nodeId || '',
    url: rawAssetPath ? mediaUrl(rawAssetPath) : '',
    kind: o.kind || (t && t.kind) || 'video',
    durationMs: Number(o.durationMs || (t && t.duration_ms) || 0) || 0,
    width: Number(o.width || 0) || 0,
    height: Number(o.height || (t && t.height) || 0) || 0,
    sizeBytes: Number(o.sizeBytes || (t && t.size_bytes) || 0) || 0,
  };
}

async function ensureModels() {
  if (Array.isArray(S.models) && S.models.length) return S.models;
  try {
    const r = await jfetch('/api/v1/models', null, 'GET');
    const list = Array.isArray(r) ? r : ((r && (r.models || r.items)) || []);
    if (list.length && (!Array.isArray(S.models) || !S.models.length)) S.models = list;
    return list;
  } catch { return []; }
}

async function fetchSettings() {
  try { return await jfetch('/api/v1/settings', null, 'GET'); }
  catch { return S.settings || {}; }
}

function aspectValue(ar) {
  const s = String(ar || '16:9');
  const parts = s.split(':');
  if (parts.length === 2) {
    const a = Number(parts[0]), b = Number(parts[1]);
    if (a > 0 && b > 0) return a / b;
  }
  const n = Number(s);
  return Number.isFinite(n) && n > 0.2 && n < 10 ? n : 16 / 9;
}

function mp32Size(aspectStr, mp) {
  const ar = aspectValue(aspectStr);
  const m = Math.max(0.25, Math.min(20, mp));
  const px = m * 1048576;
  const w = Math.round(Math.sqrt(px * ar) / 32) * 32;
  const h = Math.round(Math.sqrt(px / ar) / 32) * 32;
  return { w, h, px: w * h };
}

function podEstCostMicros(model, width, height, durationMs) {
  let baseSeconds = 100;
  if (model === 'h3-pod-video') {
    const durS = Math.max(4, Math.min(15, Math.round(durationMs / 1000)));
    const b0 = Math.max(45, Math.min(300, durS * 18));
    const px = width > 0 && height > 0 ? width * height : 864 * 480;
    const scalePct = px >= 600000 ? 140 : (px >= 500000 ? 120 : 100);
    baseSeconds = Math.max(45, Math.min(360, Math.round(b0 * scalePct / 100)));
  } else if (durationMs > 0) {
    baseSeconds = Math.max(45, Math.min(400, Math.round(durationMs / 1000) * 20));
  }
  const hourly = Number(S.podHourlyRateMicros) > 0 ? Number(S.podHourlyRateMicros) : 1090000;
  return Math.round(hourly * baseSeconds / 3600);
}

function emitCanvasRefresh() {
  try { window.dispatchEvent(new CustomEvent('flick:refresh-canvas')); } catch {}
}

const jobWatcher = {
  timer: null,
  running: false,
  busy: false,
  projectIds: new Set(),
  activeIds: new Set(),
  seenJobIds: new Set(),
  explicitJobs: new Set(),
  primedProjects: new Set(),
  notifiedJobs: new Set(),
  genWatch: new Map(),
  notifiedGens: new Set(),
  listeners: new Set(),
  lastBusyAt: 0,
  startedAt: 0,
  ticks: 0,
};

function jobParams(j) {
  try { return JSON.parse(j.params_json || '{}') || {}; } catch { return {}; }
}

function jobBaseLabel(j) {
  const p = jobParams(j);
  const raw = p.title || p.base_label || p.base_name || '';
  return String(raw || '').trim() || '';
}

function jobDoneMessage(j) {
  if (j.kind === 'join_extend') return 'Extended clip joined on canvas';
  if (j.kind === 'to_gif') return 'GIF placed on canvas';
  if (j.kind === 'emotion_import') return 'Clay puppet clip ready';
  const lbl = jobBaseLabel(j);
  const fallback = { trim: 'Trimmed clip', upscale: 'Upscaled clip', mix_sound: 'Sound-mixed clip' }[j.kind] || 'Media job';
  return `${lbl || fallback} ready`;
}

function processJobTransitions(items, fromExplicitPoll = false) {
  const now = Date.now();
  let refresh = false;
  for (const j of items) {
    if (!j || !j.id) continue;
    const st = String(j.status || '');
    const isActive = st === 'queued' || st === 'running';
    const wasActive = jobWatcher.activeIds.has(j.id);
    const isNewRow = jobWatcher.primedProjects.has(j.project_id || '') && !jobWatcher.seenJobIds.has(j.id);
    jobWatcher.seenJobIds.add(j.id);

    if (isActive) {
      if (!wasActive) {
        jobWatcher.activeIds.add(j.id);
        jobWatcher.lastBusyAt = now;
        emitCanvasRefresh();
      }
      jobWatcher.lastBusyAt = now;
      continue;
    }

    jobWatcher.activeIds.delete(j.id);
    if (st === 'done' || st === 'failed') {
      const shouldNotify = !jobWatcher.notifiedJobs.has(j.id) && (wasActive || jobWatcher.explicitJobs.has(j.id) || isNewRow);
      jobWatcher.notifiedJobs.add(j.id);
      if (shouldNotify) {
        jobWatcher.explicitJobs.delete(j.id);
        refresh = true;
        if (st === 'failed') {
          toast(`${jobBaseLabel(j) || j.kind || 'Media job'} failed: ${j.error || 'media job failed'}`, true, 6000);
        } else {
          toast(jobDoneMessage(j), false, 4200);
        }
        for (const l of Array.from(jobWatcher.listeners)) {
          try { if (typeof l.onJobDone === 'function') l.onJobDone(j); } catch {}
        }
      }
    }
  }
  for (const j of items) {
    if (j && j.project_id) jobWatcher.primedProjects.add(j.project_id);
  }
  if (refresh) {
    emitCanvasRefresh();
    if (window.__appActions && window.__appActions.triggerPoll) { try { window.__appActions.triggerPoll(); } catch {} }
    for (const l of Array.from(jobWatcher.listeners)) {
      try { if (typeof l.onRefresh === 'function') l.onRefresh(items); } catch {}
    }
  }
  return refresh;
}

function genIsActive(g) {
  return g && ['queued', 'running', 'working', 'rendering'].includes(String(g.status || ''));
}
function genIsTerminal(g) {
  return g && ['succeeded', 'done', 'failed', 'canceled', 'cancelled'].includes(String(g.status || ''));
}

function pendingWatchedGens() {
  const now = Date.now();
  let pending = 0;
  const gens = Array.isArray(S.gens) ? S.gens : [];
  for (const [gid, entry] of Array.from(jobWatcher.genWatch.entries())) {
    if (jobWatcher.notifiedGens.has(gid)) { jobWatcher.genWatch.delete(gid); continue; }
    const g = gens.find(x => x && x.id === gid);
    if (!g) {
      if (now - entry.since < 8 * 60 * 1000) pending++;
      else jobWatcher.genWatch.delete(gid);
      continue;
    }
    if (genIsActive(g)) { pending++; jobWatcher.lastBusyAt = now; continue; }
    if (genIsTerminal(g)) {
      jobWatcher.notifiedGens.add(gid);
      jobWatcher.genWatch.delete(gid);
      emitCanvasRefresh();
      if (g.status === 'failed') toast(`Generation failed: ${g.error || 'pod workflow failed'}`, true, 6000);
      for (const l of Array.from(jobWatcher.listeners)) {
        try { if (typeof l.onGenDone === 'function') l.onGenDone(g); } catch {}
      }
    }
  }
  return pending;
}

async function watcherTick() {
  if (!jobWatcher.running || jobWatcher.busy) return;
  jobWatcher.busy = true;
  jobWatcher.ticks++;
  const now = Date.now();
  try {
    const pids = Array.from(jobWatcher.projectIds);
    const lists = await Promise.all(pids.map(pid =>
      jfetch(`/api/v1/media/jobs?project_id=${encodeURIComponent(pid)}`, null, 'GET')
        .then(r => (r && r.items) || [])
        .catch(() => [])
    ));
    const items = lists.flat();
    processJobTransitions(items, false);
    const pendingGens = pendingWatchedGens();
    if (jobWatcher.ticks % 4 === 0 && (jobWatcher.activeIds.size > 0 || pendingGens > 0)) {
      emitCanvasRefresh();
      if (window.__appActions && window.__appActions.triggerPoll) { try { window.__appActions.triggerPoll(); } catch {} }
    }
    if (jobWatcher.activeIds.size > 0) jobWatcher.lastBusyAt = Date.now();
    const idleLongEnough = Date.now() - jobWatcher.lastBusyAt >= 15000 && jobWatcher.activeIds.size === 0 && pendingGens === 0;
    const hardTimeout = Date.now() - jobWatcher.startedAt >= 10 * 60 * 1000;
    if (idleLongEnough || hardTimeout) stopJobWatcher();
  } finally {
    jobWatcher.busy = false;
  }
}

function stopJobWatcher() {
  if (jobWatcher.timer) clearInterval(jobWatcher.timer);
  jobWatcher.timer = null;
  jobWatcher.running = false;
  jobWatcher.listeners.clear();
}

export async function pollMediaJobs(opts = {}) {
  const pid = opts.projectId || S.projectId || S.activeProjectId || '';
  const url = `/api/v1/media/jobs?project_id=${encodeURIComponent(pid)}`;
  const res = await jfetch(url, null, 'GET');
  const items = (res && res.items) || [];
  if (opts.process !== false) processJobTransitions(items, true);
  return items;
}

export function startMediaJobsWatcher(opts = {}) {
  const o = opts || {};
  const pid = o.projectId || S.projectId || S.activeProjectId || '';
  if (pid) jobWatcher.projectIds.add(String(pid));
  if (o.jobId) {
    jobWatcher.explicitJobs.add(String(o.jobId));
    jobWatcher.projectIds.add(String(pid));
  }
  for (const jid of (Array.isArray(o.jobIds) ? o.jobIds : [])) if (jid) jobWatcher.explicitJobs.add(String(jid));
  for (const gid of (Array.isArray(o.genIds) ? o.genIds : [])) {
    if (gid && !jobWatcher.genWatch.has(String(gid))) jobWatcher.genWatch.set(String(gid), { since: Date.now() });
  }
  if (typeof o.onRefresh === 'function' || typeof o.onJobDone === 'function' || typeof o.onGenDone === 'function') {
    jobWatcher.listeners.add(o);
  }
  jobWatcher.lastBusyAt = Date.now();
  if (!jobWatcher.running) {
    jobWatcher.running = true;
    jobWatcher.startedAt = Date.now();
    jobWatcher.ticks = 0;
    watcherTick().catch(() => {});
    jobWatcher.timer = setInterval(() => { watcherTick().catch(() => {}); }, 1500);
  } else {
    jobWatcher.startedAt = Date.now();
  }
  return {
    stop: stopJobWatcher,
    poll: (extra = {}) => pollMediaJobs({ projectId: pid, ...extra }),
  };
}

function triggerAppPoll() {
  try { if (window.__appActions && window.__appActions.triggerPoll) window.__appActions.triggerPoll(); } catch {}
}

export function openExtendVideoModal(opts = {}) {
  const src = resolveSrc(opts);
  if (!src.url) { toast('Extend Video needs a source video on canvas or a take', true, 4200); return null; }
  const pid = projectIdFrom(opts, src);
  let models = Array.isArray(S.models) ? S.models.slice() : [];
  let modelId = 'ltx-pod-video';
  let srcDurMs = src.durationMs || 5000;
  let srcW = src.width || 0;
  let srcH = src.height || 0;
  let ltxAudioChoice = true;
  let llmReady = false;
  let closed = false;
  let metaListener = null;

  const ov = openOverlay({
    title: 'Extend Video',
    subtitle: `${src.title} · Add continuation footage and join locally`,
    modalClass: 'va-modal',
    zIndex: 1200,
    width: 'min(780px, 95vw)',
    maxWidth: '780px',
    onClose: () => { closed = true; },
  });
  const body = ov.body;

  const modelEntry = id => models.find(m => m && m.id === id) || null;
  const ltxOk = () => !!(modelEntry('ltx-pod-video') && modelEntry('ltx-pod-video').available);
  const h3Ok = () => !!(modelEntry('h3-pod-video') && modelEntry('h3-pod-video').available);

  function render() {
    const defaultModel = ltxOk() ? 'ltx-pod-video' : (h3Ok() ? 'h3-pod-video' : 'ltx-pod-video');
    if (!opts.model) modelId = defaultModel;
    else modelId = opts.model;

    body.innerHTML = `
      <div class="va-card" style="padding:10px;margin-bottom:10px">
        <video class="va-src-preview" id="ve-src-vid" src="${esc(src.url)}" controls muted playsinline preload="metadata"></video>
        <div class="va-meta-line"><span id="ve-src-meta">Source clip${srcDurMs ? ` · ${(srcDurMs / 1000).toFixed(1)}s` : ''}</span><span>Original stays untouched</span></div>
      </div>
      <div class="va-banner" id="ve-banner">
        <b id="ve-banner-title">Continue from last frame (new generation — seam may show)</b>
        <span>H3 and LTX continue from an extracted keyframe and are joined with a 0.5s picture &amp; sound crossfade locally. This is not a native audio-continuous extend.</span>
      </div>
      <div class="va-card">
        <div class="va-grid2">
          <div>
            <label class="va-lbl" for="ve-model">Model</label>
            <select class="va-sel" id="ve-model"></select>
            <div class="va-muted" id="ve-model-note" style="margin-top:5px"></div>
          </div>
          <div>
            <label class="va-lbl" for="ve-by">Extend by</label>
            <select class="va-sel" id="ve-by"></select>
            <div class="va-muted" id="ve-by-note" style="margin-top:5px">Longer options that exceed the 45s joined cap are hidden</div>
          </div>
        </div>
        <div class="va-grid2" style="margin-top:10px">
          <div>
            <label class="va-lbl" for="ve-dir">Extend direction</label>
            <select class="va-sel" id="ve-dir">
              <option value="after">After the clip</option>
              <option value="before">Before the clip</option>
            </select>
          </div>
          <div>
            <label class="va-lbl" for="ve-res">Resolution</label>
            <select class="va-sel" id="ve-res">
              <option value="preview">Preview (lower GPU seconds)</option>
              <option value="standard">Standard (higher pass resolution)</option>
            </select>
          </div>
        </div>
        <label class="va-lbl" for="ve-prompt">New footage prompt</label>
        <textarea class="va-ta" id="ve-prompt" placeholder="Describe what happens in the new footage only — avoid re-describing setting"></textarea>
        <label class="va-check" id="ve-audio-wrap"><input type="checkbox" id="ve-audio" checked><span id="ve-audio-label">Generate Audio — Same pod rate either way</span></label>
        <label class="va-check"><input type="checkbox" id="ve-improve" checked><span id="ve-improve-label">Improve Prompt</span></label>
        <div class="va-muted" id="ve-custom-note">Custom extend workflows run via Video › Generate Video with an Extend workflow selected.</div>
        <div class="va-note err" id="ve-err" style="display:none"></div>
      </div>
      <div class="va-runbar">
        <div class="va-est">New footage GPU est. <b id="ve-cost">—</b><div class="va-muted">Hourly pod GPU estimate for new footage</div></div>
        <button type="button" class="va-btn run" id="ve-run">Run Extend</button>
      </div>`;

    const modelSel = body.querySelector('#ve-model');
    const bySel = body.querySelector('#ve-by');
    const dirSel = body.querySelector('#ve-dir');
    const resSel = body.querySelector('#ve-res');
    const promptEl = body.querySelector('#ve-prompt');
    const audioChk = body.querySelector('#ve-audio');
    const improveChk = body.querySelector('#ve-improve');
    const runBtn = body.querySelector('#ve-run');
    const vid = body.querySelector('#ve-src-vid');

    metaListener = () => {
      if (closed) return;
      if (Number.isFinite(vid.duration) && vid.duration > 0) srcDurMs = vid.duration * 1000;
      srcW = vid.videoWidth || srcW;
      srcH = vid.videoHeight || srcH;
      body.querySelector('#ve-src-meta').textContent = `${srcW && srcH ? `${srcW} × ${srcH}px | ` : ''}${(srcDurMs / 1000).toFixed(1)}s`;
      populateByOptions();
      syncUi();
    };
    vid.addEventListener('loadedmetadata', metaListener);

    function populateModels() {
      const ltx = modelEntry('ltx-pod-video');
      const h3 = modelEntry('h3-pod-video');
      const ltxDisabled = ltx ? !ltx.available : true;
      const h3Disabled = h3 ? !h3.available : true;
      modelSel.innerHTML = `
        <option value="ltx-pod-video" ${modelId === 'ltx-pod-video' ? 'selected' : ''} ${ltxDisabled ? 'disabled' : ''}>LTX 2.5 Video (Pod) — +2s to +20s extension${ltxDisabled ? ' (unavailable)' : ''}</option>
        <option value="h3-pod-video" ${modelId === 'h3-pod-video' ? 'selected' : ''} ${h3Disabled ? 'disabled' : ''}>MiniMax H3 Video (Pod) — +4s to +15s continuation${h3Disabled ? ' (unavailable)' : ''}</option>`;
    }

    function populateByOptions() {
      const isH3 = modelId === 'h3-pod-video';
      const modelMax = isH3 ? 15 : 20;
      const minAdd = isH3 ? 4 : 2;
      const maxAdd = Math.min(modelMax, Math.floor(45 - srcDurMs / 1000));
      const steps = (isH3 ? [4, 5, 6, 8, 10, 12, 15] : [2, 3, 4, 5, 6, 8, 10, 12, 15, 20]).filter(s => s >= minAdd && s <= maxAdd);
      const prev = Number(bySel.value) || 0;
      if (!steps.length) {
        bySel.innerHTML = `<option value="">No valid duration</option>`;
      } else {
        bySel.innerHTML = steps.map(s => `<option value="${s}">+${s}s</option>`).join('');
        const target = steps.includes(prev) ? prev : steps[Math.min(steps.length - 1, 0)];
        bySel.value = String(target);
      }
      const note = body.querySelector('#ve-by-note');
      if (note) note.textContent = steps.length ? 'Longer options that exceed the 45s joined cap are hidden' : 'Source clip too long for further extension';
    }

    function estimateMicros() {
      const ar = (S.bundle && S.bundle.project && S.bundle.project.aspect_ratio) || opts.aspectRatio || '16:9';
      const byS = Number(bySel.value) || (modelId === 'h3-pod-video' ? 4 : 2);
      const dims = modelId === 'h3-pod-video'
        ? mp32Size(ar, resSel.value === 'standard' ? 0.6 : 0.4)
        : mp32Size(ar, resSel.value === 'standard' ? 0.5 : 0.25);
      const m = modelEntry(modelId);
      let micros = podEstCostMicros(modelId, dims.w, dims.h, byS * 1000);
      if (m && Number(m.pod_hourly_rate_micros) > 0 && Number(S.podHourlyRateMicros) <= 0) {
        micros = Math.round(m.pod_hourly_rate_micros * (modelId === 'ltx-pod-video' ? Math.max(45, byS * 20) : Math.max(45, Math.min(360, byS * 18))) / 3600);
      }
      const mult = Number(m && m.video_audio_cost_mult_permille) || 1000;
      if (audioChk.checked && mult > 0 && mult !== 1000) micros = Math.round(micros * mult / 1000);
      return micros;
    }

    function syncUi() {
      const isH3 = modelId === 'h3-pod-video';
      audioChk.checked = isH3 ? true : ltxAudioChoice;
      audioChk.disabled = isH3;
      body.querySelector('#ve-audio-label').textContent = isH3 ? 'MiniMax H3 always generates sound' : 'Generate Audio — Same pod rate either way';
      const llmLabel = llmReady ? 'Improve Prompt (LLM rewrite to new-footage-only action)' : 'Improve Prompt (template cleanup — add LLM key for AI rewrite)';
      body.querySelector('#ve-improve-label').textContent = llmLabel;
      body.querySelector('#ve-banner-title').textContent = dirSel.value === 'before'
        ? 'Continue from first frame backward (new generation — seam may show)'
        : 'Continue from last frame (new generation — seam may show)';
      const m = modelEntry(modelId);
      const mn = body.querySelector('#ve-model-note');
      if (!ltxOk() && !h3Ok()) mn.textContent = 'No pod model is enabled — save your RunPod key (and HF token for LTX) in Settings.';
      else if (isH3) mn.textContent = m && !m.available ? (m.note || 'H3 unavailable — check RunPod key in Settings') : 'Hourly pod GPU · MiniMax H3 video terms apply.';
      else mn.textContent = m && !m.available ? (m.note || 'LTX unavailable — needs RunPod key + HF token with Lightricks/LTX-2.5 license') : 'Hourly pod GPU · LTX 2.5 needs HF token & accepted license on account.';

      const errs = [];
      const durSec = srcDurMs / 1000;
      const rawLower = src.assetPath.toLowerCase().split('?')[0];
      if (rawLower && !/\.(mp4|mov|webm)$/.test(rawLower)) errs.push('Extend Bridge accepts MP4, MOV or WebM source clips.');
      if (durSec > 60.05) errs.push(`Source clip is ${durSec.toFixed(1)}s — bridge continuation requires a source up to 60s (trim it first).`);
      if (src.sizeBytes > 200 * 1024 * 1024) errs.push('Source clip exceeds the 200 MB Extend Bridge limit.');
      if (!Number(bySel.value)) errs.push('Source clip too long for further extension');
      if (!modelId || (m && !m.available) || (!ltxOk() && !h3Ok())) errs.push('Selected model is unavailable — check RunPod / HF keys in Settings.');
      const errBox = body.querySelector('#ve-err');
      if (errs.length) { errBox.style.display = 'block'; errBox.textContent = errs[0]; }
      else { errBox.style.display = 'none'; errBox.textContent = ''; }
      runBtn.disabled = errs.length > 0 || !promptSourceOk();
      body.querySelector('#ve-cost').textContent = moneyLabel(estimateMicros());
    }

    function promptSourceOk() {
      return !!(src.assetPath || src.takeId);
    }

    populateModels();
    populateByOptions();
    syncUi();
    getMoneyFormatter().then(() => { if (!closed) syncUi(); });
    ensureModels().then(list => {
      if (closed || !list || !list.length) return;
      models = list;
      if (opts.model) modelId = opts.model;
      else if (!modelEntry(modelId)?.available) modelId = ltxOk() ? 'ltx-pod-video' : (h3Ok() ? 'h3-pod-video' : modelId);
      populateModels();
      populateByOptions();
      syncUi();
    });
    fetchSettings().then(st => {
      if (closed) return;
      llmReady = !!(st && (st.has_llm || st.has_llm_key) && st.llm_mode !== 'local_only');
      syncUi();
    });

    modelSel.onchange = () => { modelId = modelSel.value; populateByOptions(); syncUi(); };
    bySel.onchange = syncUi;
    resSel.onchange = syncUi;
    dirSel.onchange = syncUi;
    audioChk.onchange = () => { if (modelId !== 'h3-pod-video') ltxAudioChoice = audioChk.checked; syncUi(); };
    improveChk.onchange = syncUi;

    runBtn.onclick = async () => {
      if (runBtn.disabled) return;
      runBtn.disabled = true;
      runBtn.textContent = 'Starting…';
      const isH3 = modelId === 'h3-pod-video';
      const payload = {
        project_id: pid,
        source_take_id: src.takeId || '',
        source_asset_path: src.assetPath || '',
        model: modelId,
        provider: 'runpod_pod',
        extend_by_s: Number(bySel.value) || (isH3 ? 4 : 2),
        extend_direction: dirSel.value === 'before' ? 'before' : 'after',
        prompt: promptEl.value.trim(),
        resolution: resSel.value === 'standard' ? 'standard' : 'preview',
        generate_audio: isH3 ? true : !!audioChk.checked,
        improve_prompt: !!improveChk.checked,
        aspect_ratio: (S.bundle && S.bundle.project && S.bundle.project.aspect_ratio) || '',
        canvas_id: canvasIdFrom(opts, src),
        scene_id: sceneIdFrom(opts, src),
        near_node_id: src.nodeId || '',
        quality: 'medium',
      };
      try {
        const res = await jfetch('/api/v1/video/extend-bridge', payload);
        ov.close('started');
        if (res && res.approval_id) toast('Sent to approvals');
        else toast('Extending from keyframe — combined clip will appear on canvas');
        triggerAppPoll();
        emitCanvasRefresh();
        startMediaJobsWatcher({ projectId: pid, genIds: (res && res.gen_ids) || [] });
        if (typeof opts.onDone === 'function') { try { opts.onDone(res); } catch {} }
      } catch (err) {
        if (!closed) {
          runBtn.textContent = 'Run Extend';
          syncUi();
        }
        toast(errMsg(err, 'Extend failed'), true, 6500);
      }
    };
  }

  render();
  return { close: (r) => ov.close(r || 'api'), isOpen: () => !closed };
}

export function openUpscaleVideoModal(opts = {}) {
  const src = resolveSrc(opts);
  if (!src.url) { toast('Upscale Video needs a source video', true, 4200); return null; }
  const pid = projectIdFrom(opts, src);
  let sourceH = src.height || 0;
  let targetH = 1080;
  let closed = false;

  const ov = openOverlay({
    title: 'Upscale Video',
    subtitle: `${src.title} · Create an upscaled copy beside the original`,
    modalClass: 'va-modal',
    zIndex: 1200,
    width: 'min(620px, 94vw)',
    maxWidth: '620px',
    onClose: () => { closed = true; },
  });
  const body = ov.body;
  body.innerHTML = `
    <div class="va-card">
      <video class="va-src-preview" id="vu-vid" src="${esc(src.url)}" controls muted playsinline preload="metadata"></video>
      <div class="va-meta-line"><span id="vu-meta">Reading source dimensions…</span><span>Original untouched</span></div>
    </div>
    <div class="va-note">Local ffmpeg Lanczos upscale — resamples pixels, does not synthesize new detail ($0).<br>Local ffmpeg upscale (no AI detail synthesis) — $0, runs on this machine.</div>
    <div class="va-card">
      <div class="va-title">Target resolution</div>
      <div class="va-radio-row" id="vu-radios">
        <label class="va-radio-pill selected" data-h="1080"><input type="radio" name="vu-target" value="1080" checked><span><b>1080p</b><div class="va-muted">Full HD</div></span></label>
        <label class="va-radio-pill" data-h="1440"><input type="radio" name="vu-target" value="1440"><span><b>1440p</b><div class="va-muted">2K</div></span></label>
        <label class="va-radio-pill" data-h="2160"><input type="radio" name="vu-target" value="2160"><span><b>2160p</b><div class="va-muted">4K</div></span></label>
      </div>
      <div class="va-muted" id="vu-note" style="margin-top:8px">Choices at or below the source height are disabled.</div>
    </div>
    <div class="va-runbar">
      <div class="va-est"><b>$0</b><div class="va-muted">Runs locally via ffmpeg Lanczos + light unsharp mask</div></div>
      <button type="button" class="va-btn run" id="vu-run">Upscale</button>
    </div>`;

  const runBtn = body.querySelector('#vu-run');
  const vid = body.querySelector('#vu-vid');

  function syncTargets() {
    const pills = Array.from(body.querySelectorAll('.va-radio-pill'));
    let firstEnabled = null;
    pills.forEach(p => {
      const h = Number(p.dataset.h);
      const dis = sourceH > 0 && h <= sourceH;
      p.classList.toggle('disabled', dis);
      const inp = p.querySelector('input');
      inp.disabled = dis;
      if (!dis && !firstEnabled) firstEnabled = h;
    });
    const curPill = pills.find(p => Number(p.dataset.h) === targetH && !p.classList.contains('disabled'));
    const chosen = curPill ? targetH : (firstEnabled || targetH);
    targetH = chosen;
    pills.forEach(p => {
      const active = Number(p.dataset.h) === targetH && !p.classList.contains('disabled');
      p.classList.toggle('selected', active);
      p.querySelector('input').checked = active;
    });
    body.querySelector('#vu-meta').textContent = sourceH
      ? `${vid.videoWidth || src.width || ''}${vid.videoWidth ? ' × ' : ''}${sourceH}px source height`
      : 'Source height unknown until metadata loads';
    body.querySelector('#vu-note').textContent = sourceH
      ? (firstEnabled ? `Source is ${sourceH}px tall — presets ≤ ${sourceH}px are disabled.` : `Source is already ${sourceH}px tall — no listed preset is taller than source.`)
      : 'Source height not read yet — 1080p available by default.';
    runBtn.disabled = !firstEnabled || !(src.assetPath || src.takeId);
  }

  vid.addEventListener('loadedmetadata', () => {
    if (closed) return;
    sourceH = vid.videoHeight || sourceH;
    if (vid.duration > 0) body.querySelector('#vu-meta').textContent = `${vid.videoWidth} × ${vid.videoHeight}px · ${vid.duration.toFixed(1)}s`;
    syncTargets();
  });
  body.querySelector('#vu-radios').addEventListener('change', (e) => {
    if (e.target && e.target.value) { targetH = Number(e.target.value); syncTargets(); }
  });
  runBtn.onclick = async () => {
    if (runBtn.disabled) return;
    runBtn.disabled = true;
    runBtn.textContent = 'Queuing…';
    const payload = {
      project_id: pid,
      take_id: src.takeId || '',
      asset_path: src.assetPath || '',
      target_height: targetH,
      canvas_id: canvasIdFrom(opts, src),
      scene_id: sceneIdFrom(opts, src),
      near_node_id: src.nodeId || '',
    };
    try {
      const res = await jfetch('/api/v1/video/upscale', payload);
      ov.close('started');
      toast(`Upscaling to ${targetH}p locally — new clip will appear on canvas`);
      startMediaJobsWatcher({ projectId: pid, jobId: (res && res.job_id) || '' });
      if (typeof opts.onDone === 'function') { try { opts.onDone(res); } catch {} }
    } catch (err) {
      if (!closed) { runBtn.disabled = false; runBtn.textContent = 'Upscale'; }
      toast(errMsg(err, 'Upscale failed to start'), true, 6000);
    }
  };
  syncTargets();
  return { close: (r) => ov.close(r || 'api'), isOpen: () => !closed };
}

async function uploadAudioFile(file, pid) {
  const dataB64 = await readFileAsB64(file);
  return jfetch('/api/v1/assets/upload', {
    project_id: pid, filename: file.name || 'audio.wav', data_b64: dataB64, kind: 'audio', folder_id: '',
  });
}

async function loadAudioChoices(pid) {
  const out = [];
  const seen = new Set();
  if (pid) {
    try {
      const r = await jfetch(`/api/v1/assets?project_id=${encodeURIComponent(pid)}&kind=audio`, null, 'GET');
      const items = (r && r.items) || [];
      for (const a of items) {
        if (!a || (!a.asset_path)) continue;
        if (a.kind !== 'audio' && !(a.mime || '').startsWith('audio/')) continue;
        if (seen.has(a.asset_path)) continue;
        seen.add(a.asset_path);
        out.push({ label: a.name || 'Audio asset', assetId: a.id, takeId: '', audioPath: a.asset_path, durationMs: Number(a.duration_ms) || 0 });
      }
    } catch {}
  }
  if (Array.isArray(S.takes)) {
    for (const t of S.takes) {
      if (t && t.kind === 'audio' && t.asset_path && !seen.has(t.asset_path)) {
        seen.add(t.asset_path);
        out.push({ label: t.label || 'Audio take', assetId: '', takeId: t.id, audioPath: t.asset_path, durationMs: Number(t.duration_ms) || 0 });
      }
    }
  }
  return out;
}

function sfxCustomModels(models) {
  return (models || []).filter(m => m && typeof m.id === 'string' && m.id.startsWith('podwf_') && m.provider === 'runpod_pod' && m.wf_capability === 'sfx');
}

async function openWorkflowImporter(opts = {}) {
  try {
    const m = await import('./pod_workflows_ui.js');
    const fn = m.openImportWorkflowModal || m.openWorkflowImportModal || m.openWorkflowLibraryModal || m.openPodWorkflowsModal || m.openWorkflowLibrary;
    if (typeof fn === 'function') {
      await fn({
        projectId: opts.projectId || S.projectId || '',
        capability: 'sfx',
        onSaved: async () => { if (typeof opts.onSaved === 'function') await opts.onSaved(); },
      });
      if (typeof opts.onSaved === 'function') await opts.onSaved();
      return;
    }
    throw new Error('importer not exported');
  } catch {
    toast('Open Workflow Library from the Video panel to import a ComfyUI SFX workflow', false, 5200);
  }
}

export function openSfxVideoModal(opts = {}) {
  const src = resolveSrc(opts);
  if (!src.url) { toast('Sound Effects needs a source video clip', true, 4200); return null; }
  const pid = projectIdFrom(opts, src);
  let models = Array.isArray(S.models) ? S.models.slice() : [];
  let mode = 'local';
  let audioSourceKind = 'upload';
  let selAudio = null;
  let srcDurMs = src.durationMs || 0;
  let durationKnown = !!src.durationMs;
  let hasEleven = false;
  let settingsLoaded = false;
  let closed = false;
  let audioChoices = [];

  const ov = openOverlay({
    title: 'Generate Sound Effects',
    subtitle: 'Add or replace sound on a new copy — original clip untouched',
    modalClass: 'va-modal',
    zIndex: 1200,
    width: 'min(760px, 95vw)',
    maxWidth: '760px',
    onClose: () => {
      closed = true;
      body.querySelectorAll('audio, video').forEach(m => { try { m.pause(); } catch {} });
    },
  });
  const body = ov.body;

  body.innerHTML = `
    <div class="va-card" style="padding:10px">
      <video class="va-src-preview" id="vs-vid" src="${esc(src.url)}" controls muted playsinline preload="metadata"></video>
      <div class="va-meta-line"><span id="vs-meta">Source: ${esc(src.title)}</span><span>Spec: 1–60s · ≤100MB · MP4 / MOV / WebM</span></div>
    </div>
    <div class="va-seg" id="vs-mode-seg">
      <button type="button" class="va-seg-btn active" data-mode="local">Local audio mix / replace ($0)</button>
      <button type="button" class="va-seg-btn" id="vs-mode-wf-btn" data-mode="wf">AI video-synced SFX workflow (on pod)</button>
    </div>
    <div class="va-muted" id="vs-wf-avail-note" style="margin:-4px 0 10px"></div>

    <div id="vs-local-pane">
      <div class="va-card">
        <div class="va-title">Sound source</div>
        <div class="va-seg" id="vs-srckind-seg">
          <button type="button" class="va-seg-btn active" data-srckind="upload">Upload audio</button>
          <button type="button" class="va-seg-btn" data-srckind="project">Project audio</button>
          <button type="button" class="va-seg-btn" data-srckind="tts">Text-to-speech (ElevenLabs)</button>
        </div>
        <div id="vs-sub-upload">
          <label class="va-btn" style="cursor:pointer">Choose audio file<input type="file" accept="audio/*" id="vs-file" style="display:none"></label>
          <span class="va-muted" id="vs-file-status" style="margin-left:8px">WAV, MP3, M4A or OGG — uploads to project Assets</span>
        </div>
        <div id="vs-sub-project" style="display:none">
          <select class="va-sel" id="vs-asset-sel"><option value="">Loading project audio…</option></select>
        </div>
        <div id="vs-sub-tts" style="display:none">
          <div class="va-tts-box">
            <textarea class="va-ta" id="vs-tts-text" placeholder="Type dialogue, a shout, or an ambient vocal line…" style="min-height:64px"></textarea>
            <div class="va-grid2" style="margin-top:8px">
              <div><label class="va-lbl" for="vs-tts-voice">Voice ID (optional)</label><input class="va-inp" id="vs-tts-voice" placeholder="Saved voice in Settings (or 21m00Tcm4TlvDq8ikWAM)"></div>
              <div style="display:flex;align-items:flex-end"><button type="button" class="va-btn" id="vs-tts-btn" disabled>Generate speech</button></div>
            </div>
            <div class="va-muted" id="vs-tts-note">Checking ElevenLabs key…</div>
          </div>
        </div>
        <div id="vs-audio-preview" style="margin-top:10px"></div>
        <div class="va-note err" id="vs-audio-err" style="display:none"></div>
      </div>
      <div class="va-card">
        <label class="va-check"><input type="checkbox" id="vs-keep" checked><span>Keep original sound (mix underneath)</span></label>
        <label class="va-lbl" for="vs-vol">New audio volume: <b id="vs-vol-val">100%</b></label>
        <input type="range" id="vs-vol" min="0" max="200" step="1" value="100" style="width:100%;accent-color:#1f2937">
        <div class="va-muted" style="margin-top:10px">Exclude filters require an AI SFX model; local mixing simply adds or replaces the track.</div>
        <label class="va-check" id="vs-override-wrap" style="display:none"><input type="checkbox" id="vs-override"><span>Run local mix anyway (outside 1–60s spec range)</span></label>
        <div id="vs-local-warn"></div>
      </div>
    </div>

    <div id="vs-wf-pane" style="display:none">
      <div class="va-card">
        <div id="vs-wf-empty">
          <div class="va-note warn">Needs SFX workflow — import a ComfyUI SFX workflow in Workflow Library. SFX runs are marked with <code>wf_capability: "sfx"</code> on import.</div>
          <button type="button" class="va-btn" id="vs-open-wf-import">Import SFX workflow…</button>
        </div>
        <div id="vs-wf-fields" style="display:none">
          <label class="va-lbl" for="vs-wf-sel">SFX workflow</label>
          <select class="va-sel" id="vs-wf-sel"></select>
          <label class="va-lbl" for="vs-wf-prompt">Sound description (empty = model decides)</label>
          <textarea class="va-ta" id="vs-wf-prompt" placeholder="Describe sound effects… footsteps on wet concrete, distant thunder"></textarea>
          <label class="va-check"><input type="checkbox" id="vs-wf-keep" checked><span>Keep Dialogue (pass original audio for mixing in workflow)</span></label>
          <label class="va-lbl" for="vs-wf-neg">Negative Prompt (comma-separated sounds)</label>
          <input class="va-inp" id="vs-wf-neg" placeholder="music, voices, reverb wash">
          <div class="va-muted" style="margin-top:8px">Source validation for AI SFX is strict: 1–60s, ≤100MB, MP4/MOV/WebM. Keep Dialogue is passed as <code>keep_original_audio</code> plus source audio/video references; final mix depends on the imported graph's audio output.</div>
        </div>
      </div>
      <div id="vs-wf-err"></div>
    </div>

    <div class="va-runbar">
      <div class="va-est" id="vs-est">$0 local ffmpeg mix on a new copy</div>
      <button type="button" class="va-btn run" id="vs-run">Mix sound onto new clip</button>
    </div>`;

  const runBtn = body.querySelector('#vs-run');
  const vid = body.querySelector('#vs-vid');

  function formatOk() {
    const raw = (src.assetPath || src.url || '').toLowerCase().split('?')[0];
    return /\.(mp4|mov|webm)$/.test(raw);
  }
  function durationOutOfSpec() {
    if (!durationKnown || !(srcDurMs > 0)) return false;
    return srcDurMs < 1000 || srcDurMs > 60000;
  }

  function setPreviewAudio(url) {
    const box = body.querySelector('#vs-audio-preview');
    box.querySelectorAll('audio').forEach(a => { try { a.pause(); } catch {} });
    box.innerHTML = url ? `<div class="va-meta-line"><span>${esc(selAudio?.label || 'Selected audio')}</span><span>${selAudio?.durationMs ? (selAudio.durationMs / 1000).toFixed(1) + 's' : ''}</span></div><audio controls src="${esc(mediaUrl(url))}" style="width:100%;margin-top:5px"></audio>` : '';
  }

  function populateAssetSelect() {
    const sel = body.querySelector('#vs-asset-sel');
    if (!audioChoices.length) {
      sel.innerHTML = `<option value="">No project audio assets yet — upload a file or generate TTS</option>`;
      return;
    }
    sel.innerHTML = `<option value="">Select an audio asset…</option>` + audioChoices.map((c, i) =>
      `<option value="${i}">${esc(c.label)}${c.durationMs ? ` (${(c.durationMs / 1000).toFixed(1)}s)` : ''}</option>`).join('');
  }

  function syncSfxUi() {
    const wfModels = sfxCustomModels(models);
    const wfAvail = wfModels.filter(m => m.available !== false);
    const wfBtn = body.querySelector('#vs-mode-wf-btn');
    wfBtn.disabled = wfAvail.length === 0;
    wfBtn.classList.toggle('active', mode === 'wf');
    body.querySelector('[data-mode="local"]').classList.toggle('active', mode === 'local');
    body.querySelector('#vs-wf-avail-note').textContent = wfAvail.length
      ? `${wfAvail.length} SFX workflow(s) ready${wfModels.length > wfAvail.length ? ' (some unavailable on pod)' : ''}`
      : 'Needs SFX workflow — import a ComfyUI SFX workflow in Workflow Library';

    body.querySelector('#vs-local-pane').style.display = mode === 'local' ? '' : 'none';
    body.querySelector('#vs-wf-pane').style.display = mode === 'wf' ? '' : 'none';
    for (const k of ['upload', 'project', 'tts']) {
      body.querySelector(`#vs-sub-${k}`).style.display = audioSourceKind === k ? '' : 'none';
      body.querySelector(`[data-srckind="${k}"]`).classList.toggle('active', audioSourceKind === k);
    }

    const ttsBtn = body.querySelector('#vs-tts-btn');
    ttsBtn.disabled = !settingsLoaded || !hasEleven || !!ttsBtn.dataset.busy;
    body.querySelector('#vs-tts-note').textContent = !settingsLoaded ? 'Checking ElevenLabs key…' : (hasEleven
      ? 'Generates real speech via ElevenLabs and saves an audio asset in the project.'
      : 'Save ElevenLabs key in Settings');

    body.querySelector('#vs-override-wrap').style.display = durationOutOfSpec() ? 'flex' : 'none';
    const warnParts = [];
    if (durationOutOfSpec()) warnParts.push(`<div class="va-note warn">Source is ${(srcDurMs / 1000).toFixed(1)}s — outside the 1–60s SFX spec range. Local ffmpeg mixing can still run if you check the override above.</div>`);
    else if (src.sizeBytes > 100 * 1024 * 1024) warnParts.push(`<div class="va-note warn">Source exceeds 100MB SFX guideline.</div>`);
    if (!formatOk()) warnParts.push(`<div class="va-note err" style="margin:6px 0 0">Source format must be MP4, MOV or WebM.</div>`);
    body.querySelector('#vs-local-warn').innerHTML = warnParts.join('');
    body.querySelector('#vs-meta').textContent = `Source: ${(srcDurMs / 1000 || 0).toFixed(1)}s · ${src.title}`;

    const wfSel = body.querySelector('#vs-wf-sel');
    const prevWf = wfSel.value;
    wfSel.innerHTML = wfAvail.map(m => `<option value="${esc(m.id)}">${esc(m.label || m.id)}</option>`).join('');
    if (wfAvail.some(m => m.id === prevWf)) wfSel.value = prevWf;
    body.querySelector('#vs-wf-empty').style.display = wfAvail.length ? 'none' : '';
    body.querySelector('#vs-wf-fields').style.display = wfAvail.length ? '' : 'none';

    const wfErr = body.querySelector('#vs-wf-err');
    if (mode === 'wf') {
      const errs = [];
      if (!formatOk()) errs.push('SFX input must be MP4, MOV or WebM.');
      if (!durationKnown || srcDurMs < 1000 || srcDurMs > 60000) errs.push(`AI SFX workflow requires a 1–60s source clip (current: ${(srcDurMs / 1000).toFixed(1)}s). Trim it first.`);
      if (src.sizeBytes > 100 * 1024 * 1024) errs.push('SFX source exceeds 100 MB.');
      if (!wfAvail.length) errs.push('No available SFX workflow imported.');
      wfErr.innerHTML = errs.length ? `<div class="va-note err">${errs.map(esc).join('<br>')}</div>` : '';
      runBtn.textContent = 'Generate SFX on pod';
      runBtn.disabled = !!runBtn.dataset.busy || errs.length > 0;
      body.querySelector('#vs-est').innerHTML = `Hourly pod GPU workflow run<div class="va-muted">Output lands as a new video node on canvas</div>`;
    } else {
      const localBlocked = !formatOk() || !selAudio || (durationOutOfSpec() && !body.querySelector('#vs-override').checked) || (src.sizeBytes > 100 * 1024 * 1024 && durationOutOfSpec());
      runBtn.textContent = 'Mix sound onto new clip';
      runBtn.disabled = !!runBtn.dataset.busy || localBlocked;
      body.querySelector('#vs-est').innerHTML = `<b>$0</b> local mix<div class="va-muted">Keep original: ${body.querySelector('#vs-keep').checked ? 'yes' : 'no'} · New audio ${body.querySelector('#vs-vol').value}%</div>`;
    }
  }

  vid.addEventListener('loadedmetadata', () => {
    if (closed) return;
    if (Number.isFinite(vid.duration) && vid.duration > 0) { srcDurMs = vid.duration * 1000; durationKnown = true; }
    syncSfxUi();
  });

  body.querySelector('#vs-mode-seg').addEventListener('click', (e) => {
    const b = e.target.closest('[data-mode]');
    if (!b || b.disabled) return;
    mode = b.dataset.mode;
    syncSfxUi();
  });
  body.querySelector('#vs-srckind-seg').addEventListener('click', (e) => {
    const b = e.target.closest('[data-srckind]');
    if (!b) return;
    audioSourceKind = b.dataset.srckind;
    if (audioSourceKind === 'project') {
      selAudio = null;
      setPreviewAudio('');
    }
    syncSfxUi();
  });
  body.querySelector('#vs-file').addEventListener('change', async (e) => {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    const status = body.querySelector('#vs-file-status');
    status.textContent = `Uploading ${f.name}…`;
    try {
      const asset = await uploadAudioFile(f, pid);
      selAudio = { audio_path: asset.asset_path || '', audio_asset_id: asset.id || '', audio_take_id: '', label: asset.name || f.name, durationMs: Number(asset.duration_ms) || 0 };
      status.textContent = `Uploaded: ${asset.name || f.name}`;
      setPreviewAudio(selAudio.audio_path);
      syncSfxUi();
    } catch (err) {
      status.textContent = 'Upload failed';
      toast(errMsg(err, 'Audio upload failed'), true, 5000);
    }
  });
  body.querySelector('#vs-asset-sel').addEventListener('change', (e) => {
    const idx = Number(e.target.value);
    const c = audioChoices[idx];
    if (!e.target.value || !c) { selAudio = null; setPreviewAudio(''); }
    else {
      selAudio = { audio_path: c.audioPath, audio_asset_id: c.assetId || '', audio_take_id: c.takeId || '', label: c.label, durationMs: c.durationMs };
      setPreviewAudio(c.audioPath);
    }
    syncSfxUi();
  });
  body.querySelector('#vs-tts-btn').addEventListener('click', async () => {
    const btn = body.querySelector('#vs-tts-btn');
    const text = body.querySelector('#vs-tts-text').value.trim();
    if (!text) { toast('Enter speech text first', true); return; }
    btn.dataset.busy = '1';
    btn.textContent = 'Generating…';
    btn.disabled = true;
    try {
      const res = await jfetch('/api/v1/audio/eleven-tts', {
        text,
        voice_id: body.querySelector('#vs-tts-voice').value.trim(),
        project_id: pid,
        model_id: 'eleven_multilingual_v2',
        stability: 0.5,
      });
      selAudio = {
        audio_path: res.asset_path || res.url || '',
        audio_asset_id: res.id || '',
        audio_take_id: '',
        label: 'Generated speech',
        durationMs: Number(res.duration_ms) || 0,
      };
      setPreviewAudio(selAudio.audio_path);
      toast('Speech generated — preview below or mix it onto the clip');
    } catch (err) {
      const msg = errMsg(err, 'ElevenLabs speech failed');
      body.querySelector('#vs-audio-err').style.display = 'block';
      body.querySelector('#vs-audio-err').textContent = msg;
      toast(msg, true, 6500);
    } finally {
      delete btn.dataset.busy;
      btn.textContent = 'Generate speech';
      syncSfxUi();
    }
  });
  body.querySelector('#vs-keep').addEventListener('change', syncSfxUi);
  body.querySelector('#vs-vol').addEventListener('input', () => {
    body.querySelector('#vs-vol-val').textContent = `${body.querySelector('#vs-vol').value}%`;
    syncSfxUi();
  });
  body.querySelector('#vs-override').addEventListener('change', syncSfxUi);
  body.querySelector('#vs-wf-prompt').addEventListener('input', () => {});
  body.querySelector('#vs-open-wf-import').addEventListener('click', () => openWorkflowImporter({
    projectId: pid,
    onSaved: async () => {
      try {
        const r = await jfetch('/api/v1/models', null, 'GET');
        const list = Array.isArray(r) ? r : ((r && r.models) || []);
        if (list.length) { models = list; S.models = list; syncSfxUi(); }
      } catch {}
    },
  }));

  runBtn.addEventListener('click', async () => {
    if (runBtn.disabled) return;
    runBtn.dataset.busy = '1';
    runBtn.disabled = true;
    runBtn.textContent = mode === 'local' ? 'Queuing mix…' : 'Staging workflow…';
    try {
      if (mode === 'local') {
        const keep = body.querySelector('#vs-keep').checked;
        const volumePct = Math.max(0, Math.min(200, Math.round(Number(body.querySelector('#vs-vol').value) || 100)));
        const payload = {
          project_id: pid,
          take_id: src.takeId || '',
          asset_path: src.assetPath || '',
          audio_path: selAudio.audio_path || '',
          audio_asset_id: selAudio.audio_asset_id || '',
          audio_take_id: selAudio.audio_take_id || '',
          keep_dialogue: keep,
          volume_pct: volumePct,
          canvas_id: canvasIdFrom(opts, src),
          scene_id: sceneIdFrom(opts, src),
          near_node_id: src.nodeId || '',
          title: '',
        };
        const res = await jfetch('/api/v1/video/mix-sound', payload);
        ov.close('started');
        toast('Mixing sound onto a new clip — original untouched');
        startMediaJobsWatcher({ projectId: pid, jobId: (res && res.job_id) || '' });
        if (typeof opts.onDone === 'function') { try { opts.onDone(res); } catch {} }
      } else {
        const keep = body.querySelector('#vs-wf-keep').checked;
        const promptTxt = body.querySelector('#vs-wf-prompt').value.trim();
        const model = body.querySelector('#vs-wf-sel').value;
        const item = {
          kind: 'video',
          model,
          provider: 'runpod_pod',
          prompt: promptTxt || 'Synchronized film sound effects matching the action on screen',
          motion_prompt: promptTxt,
          negative_prompt: body.querySelector('#vs-wf-neg').value.trim(),
          video_action: 'sfx',
          source_take_id: src.takeId || '',
          start_ref_path: src.assetPath || '',
          source_node_id: src.nodeId || '',
          refs: src.assetPath ? [{ path: src.assetPath, role: 'motion_ref', kind: 'video' }] : [],
          extend_source_path: src.assetPath || '',
          extend_source_take_id: src.takeId || '',
          keep_original_audio: keep,
          keep_dialogue: keep,
          generate_audio: true,
          duration_s: Math.max(1, Math.min(60, Math.round(srcDurMs / 1000))),
          scene_id: sceneIdFrom(opts, src),
          place_node: true,
          place_anchor_id: src.nodeId || '',
          seed: -1,
          count: 1,
        };
        const mod = await import('./cv_util.js');
        const res = await mod.stageItems([item], 'Sound effects');
        if (!res) {
          delete runBtn.dataset.busy;
          runBtn.textContent = 'Generate SFX on pod';
          syncSfxUi();
          return;
        }
        ov.close('started');
        toast('SFX workflow staged — new video will appear on canvas when the pod finishes');
        emitCanvasRefresh();
        triggerAppPoll();
        startMediaJobsWatcher({ projectId: pid, genIds: (res && res.gen_ids) || [] });
        if (typeof opts.onDone === 'function') { try { opts.onDone(res); } catch {} }
      }
    } catch (err) {
      delete runBtn.dataset.busy;
      runBtn.textContent = mode === 'local' ? 'Mix sound onto new clip' : 'Generate SFX on pod';
      syncSfxUi();
      toast(errMsg(err, 'Sound job failed to start'), true, 6500);
    }
  });

  syncSfxUi();
  fetchSettings().then(st => {
    if (closed) return;
    hasEleven = !!(st && (st.has_eleven || st.has_eleven_key));
    settingsLoaded = true;
    if (st && st.eleven_voice) body.querySelector('#vs-tts-voice').value = st.eleven_voice;
    syncSfxUi();
  });
  loadAudioChoices(pid).then(list => {
    if (closed) return;
    audioChoices = list;
    populateAssetSelect();
  });
  ensureModels().then(list => {
    if (closed || !list) return;
    models = list;
    syncSfxUi();
  });
  return { close: (r) => ov.close(r || 'api'), isOpen: () => !closed };
}

function fmtTimeShort(sec) {
  const s = Math.max(0, Number(sec) || 0);
  const m = Math.floor(s / 60);
  const rem = (s % 60).toFixed(1).padStart(4, '0');
  return `${m}:${rem}`;
}

export function openCompareVideosModal(items, opts = {}) {
  const raw = Array.isArray(items) ? items.slice(0, 4) : [];
  if (!raw.length) { toast('Select at least one video to compare', true); return null; }
  const norm = raw.map((it, i) => {
    const o = it || {};
    const rawPath = o.url || o.asset_path || '';
    const label = o.label || o.title || `Take ${String.fromCharCode(65 + i)}`;
    return {
      url: mediaUrl(rawPath),
      rawPath,
      label,
      genericLabel: !o.label && !o.title || /^Take [A-Z]$/.test(String(label)),
      poster: mediaUrl(o.poster || o.thumb_path || ''),
      nodeId: o.nodeId || '',
      takeId: o.takeId || '',
      model: o.model || '',
      canvasId: o.canvas_id || o.canvasId || '',
    };
  });
  const pid = projectIdFrom(opts, {});
  let playing = false;
  let mutedAll = true;
  let masterTime = 0;
  let rafId = 0;
  let loop = true;
  let closed = false;
  let maxDur = 0;

  const ov = openOverlay({
    title: opts.title || `Compare ${norm.length === 3 ? '3-up' : `${norm.length}-up`} — Synced Takes`,
    subtitle: 'Shared transport, playhead sync and frame extraction',
    modalClass: 'va-modal',
    zIndex: 1250,
    width: 'min(1440px, 95vw)',
    maxWidth: '95vw',
    onClose: () => {
      closed = true;
      if (rafId) cancelAnimationFrame(rafId);
      rafId = 0;
      body.querySelectorAll('video').forEach(v => {
        try { v.pause(); v.removeAttribute('src'); v.load(); } catch {}
      });
    },
  });
  const body = ov.body;
  body.innerHTML = `
    <div class="va-cmp-grid" id="vc-grid" style="grid-template-columns:repeat(${norm.length}, minmax(0, 1fr))">
      ${norm.map((n, i) => `
        <div class="va-cmp-card">
          <div class="va-cmp-head">
            <div class="va-cmp-label">${esc(n.label)}</div>
            <div class="va-cmp-sub"><span>${esc(n.model || `Video ${i + 1}`)}</span><span data-meta="${i}">Loading…</span></div>
          </div>
          <video class="va-cmp-video" data-idx="${i}" src="${esc(n.url)}" ${n.poster ? `poster="${esc(n.poster)}"` : ''} playsinline preload="auto" muted></video>
        </div>`).join('')}
    </div>
    <div class="va-cmp-transport">
      <button type="button" class="va-btn" id="vc-play">${icon('play', 14)} Play all</button>
      <input type="range" id="vc-scrub" min="0" max="1000" step="1" value="0">
      <span class="mono" id="vc-time" style="font-size:12px;min-width:92px">0:00.0 / 0:00.0</span>
      <button type="button" class="va-btn" id="vc-mute">Sound off (unmute)</button>
      <select class="va-sel" id="vc-speed" style="width:auto"><option value="0.5">0.5x</option><option value="1" selected>1x</option><option value="2">2x</option></select>
      <label class="va-check" style="margin:0"><input type="checkbox" id="vc-loop" checked>Loop</label>
      <button type="button" class="va-btn" id="vc-extract">${icon('frame', 14)} Extract frames at playhead</button>
    </div>
    <div class="va-muted" style="margin-top:9px">Review checklist — compare the same moment across takes (scrub is capped to the shortest clip so every frame exists):</div>
    <div class="va-checklist">
      ${['Same character face', 'Action happened', 'Nothing warps', 'Camera move matches', 'Usable cut point'].map(t => `<label class="va-chip-check"><input type="checkbox">${esc(t)}</label>`).join('')}
    </div>`;

  const vids = Array.from(body.querySelectorAll('.va-cmp-video'));
  vids.forEach(v => { v.muted = true; v.volume = 1; });

  const takeIds = norm.map(n => n.takeId).filter(Boolean);
  if (takeIds.length) {
    jfetch(`/api/v1/takes/meta?take_ids=${encodeURIComponent(takeIds.join(','))}`, null, 'GET')
      .then(res => {
        if (closed || !res || !Array.isArray(res.items)) return;
        const metaById = new Map(res.items.map(r => [r.take_id, r.meta_json]));
        norm.forEach((n, i) => {
          if (!n.genericLabel || !n.takeId) return;
          try {
            const meta = JSON.parse(metaById.get(n.takeId) || '{}');
            if (meta && meta.variant_role) {
              n.label = meta.variant_role;
              const el = body.querySelectorAll('.va-cmp-label')[i];
              if (el) el.textContent = n.label;
            }
          } catch {}
        });
      })
      .catch(() => {});
  }
  const playBtn = body.querySelector('#vc-play');
  const scrub = body.querySelector('#vc-scrub');
  const timeEl = body.querySelector('#vc-time');
  const muteBtn = body.querySelector('#vc-mute');
  const speedSel = body.querySelector('#vc-speed');
  const extractBtn = body.querySelector('#vc-extract');

  function durationsSec() {
    const ds = vids.map(v => Number.isFinite(v.duration) && v.duration > 0 ? v.duration : 0);
    const known = ds.filter(d => d > 0);
    return { min: known.length ? Math.min(...ds) : 0, max: known.length ? Math.max(...ds) : 0 };
  }

  vids.forEach((v, i) => {
    v.addEventListener('loadedmetadata', () => {
      if (closed) return;
      const el = body.querySelector(`[data-meta="${i}"]`);
      if (el) el.textContent = `${v.videoWidth}×${v.videoHeight} · ${v.duration.toFixed(1)}s`;
      maxDur = durationsSec().min || durationsSec().max || 0;
      updateTimeUi();
    });
  });

  function updateTimeUi() {
    const dur = durationsSec().min || maxDur || 0;
    if (!playing) {
      const cur = vids[0] ? vids[0].currentTime : masterTime;
      if (Math.abs(cur - masterTime) > 0.001) masterTime = cur;
    }
    timeEl.textContent = `${fmtTimeShort(masterTime)} / ${fmtTimeShort(dur)}`;
    if (dur > 0) scrub.value = String(Math.round((masterTime / dur) * 1000));
  }

  function syncAllTo(sec) {
    vids.forEach(v => { try { v.currentTime = Math.max(0, sec); } catch {} });
    masterTime = sec;
    updateTimeUi();
  }

  function pauseAll() {
    playing = false;
    vids.forEach(v => { try { v.pause(); } catch {} });
    playBtn.innerHTML = `${icon('play', 14)} Play all`;
    if (rafId) cancelAnimationFrame(rafId);
    rafId = 0;
  }

  async function playAll() {
    if (playing) { pauseAll(); return; }
    const dur = durationsSec().min || durationsSec().max || 0;
    if (dur > 0 && masterTime >= dur - 0.05) masterTime = 0;
    vids.forEach(v => {
      v.muted = mutedAll;
      v.playbackRate = Number(speedSel.value) || 1;
      try { v.currentTime = masterTime; } catch {}
    });
    try {
      await Promise.all(vids.map(v => v.play()));
      playing = true;
      playBtn.innerHTML = `${icon('pause', 14)} Pause all`;
      const tick = () => {
        if (closed || !playing) return;
        const m = vids[0].currentTime;
        masterTime = m;
        for (const v of vids) if (Math.abs(v.currentTime - m) > 0.06) { try { v.currentTime = m; } catch {} }
        const d = durationsSec().min || durationsSec().max || 0;
        if (d > 0 && m >= d - 0.03) {
          if (loop) syncAllTo(0);
          else { pauseAll(); updateTimeUi(); return; }
        }
        updateTimeUi();
        rafId = requestAnimationFrame(tick);
      };
      rafId = requestAnimationFrame(tick);
    } catch (e) {
      toast('Browser blocked playback — click Play again', true);
    }
  }

  playBtn.onclick = playAll;
  scrub.addEventListener('input', () => {
    const d = durationsSec().min || maxDur || 0;
    if (d > 0) syncAllTo((Number(scrub.value) / 1000) * d);
  });
  muteBtn.onclick = () => {
    mutedAll = !mutedAll;
    vids.forEach(v => { v.muted = mutedAll; });
    muteBtn.textContent = mutedAll ? 'Sound off (unmute)' : 'Sound on (mute)';
  };
  speedSel.onchange = () => { vids.forEach(v => { v.playbackRate = Number(speedSel.value) || 1; }); };
  body.querySelector('#vc-loop').onchange = (e) => { loop = e.target.checked; };

  extractBtn.onclick = async () => {
    extractBtn.disabled = true;
    const prevHtml = extractBtn.innerHTML;
    extractBtn.textContent = 'Extracting…';
    const timeMs = Math.round(masterTime * 1000);
    const defaultCanvas = opts.canvasId || (S.canvasData && S.canvasData.canvas && S.canvasData.canvas.id) || '';
    let okCount = 0;
    const errs = [];
    for (const n of norm) {
      try {
        await jfetch('/api/v1/extract-frame', {
          project_id: pid,
          source_url: mediaUrl(n.rawPath),
          video_node_id: n.nodeId || '',
          canvas_id: n.canvasId || defaultCanvas,
          position: 'at',
          time_ms: timeMs,
        });
        okCount++;
      } catch (e) { errs.push(errMsg(e, 'extract failed')); }
    }
    extractBtn.disabled = false;
    extractBtn.innerHTML = prevHtml;
    if (okCount) {
      toast(`Extracted ${okCount} frame(s) at ${(timeMs / 1000).toFixed(1)}s — added to canvas / Assets`);
      emitCanvasRefresh();
    }
    if (errs.length) toast(errs[0], true, 6000);
  };

  return { close: (r) => ov.close(r || 'api'), isOpen: () => !closed };
}

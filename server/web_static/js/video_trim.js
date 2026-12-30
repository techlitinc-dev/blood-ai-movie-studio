import { esc, icon, toast, mediaUrl } from './api.js';
import { S } from './state.js';
import { jfetch, openOverlay } from './pod_common.js';
import { startMediaJobsWatcher } from './video_actions.js';

const openTrims = [];

function baseNameOf(title, fallback = 'Clip') {
  const clean = String(title || '').split('?')[0].split('/').pop().replace(/\.[^.]+$/, '').trim();
  return clean || fallback;
}

function isAudioSource(path, kind) {
  if (kind === 'audio') return true;
  return /\.(wav|mp3|m4a|ogg|aac|flac)(\?|$)/i.test(path || '');
}

async function findTakeById(takeId, projectId) {
  if (!takeId) return null;
  const lists = [];
  if (Array.isArray(S.takes)) lists.push(S.takes);
  if (S.canvasData && Array.isArray(S.canvasData.takes)) lists.push(S.canvasData.takes);
  for (const list of lists) {
    const hit = list.find(t => t && t.id === takeId);
    if (hit) return hit;
  }
  try {
    const m = await import('./cv_util.js');
    const t = m.CV && m.CV.takes instanceof Map ? m.CV.takes.get(takeId) : null;
    if (t) return t;
  } catch {}
  const pid = projectId || S.projectId;
  if (pid) {
    try {
      const rows = await jfetch(`/api/v1/projects/${encodeURIComponent(pid)}/assets`, null, 'GET');
      const arr = Array.isArray(rows) ? rows : ((rows && rows.items) || []);
      const hit = arr.find(t => t && t.id === takeId);
      if (hit) return hit;
    } catch {}
  }
  return null;
}

export function openVideoTrimModal(opts = {}) {
  const fps = Number(opts.fps) > 0 ? Number(opts.fps) : (Number(S.bundle?.project?.fps) > 0 ? Number(S.bundle.project.fps) : 24);
  let inMs = 0;
  let outMs = Number(opts.durationMs) > 0 ? Number(opts.durationMs) : 0;
  let durationMs = outMs || 5000;
  let playheadMs = 0;
  let minSpanMs = Math.max(42, Math.round(1000 / fps));
  let snapped = false;
  let metaReady = false;
  let closed = false;
  let stripToken = 0;
  let audioPeaks = null;
  let media = null;
  let rafId = 0;
  let drag = null;
  let objectUrls = [];
  let decodeCtx = null;
  let filmstripVideo = null;
  let dragMoveFn = null;
  let dragEndFn = null;
  let keyDownFn = null;

  const ov = openOverlay({
    title: '',
    modalClass: 'vtr-modal',
    zIndex: 1300,
    width: 'min(1120px, 95vw)',
    maxWidth: '1120px',
    flat: true,
    closeOnBackdrop: false,
    onClose: () => cleanup(),
  });
  const body = ov.body;
  body.classList.add('vtr-body');
  body.innerHTML = `<div class="vtr-clip-label">Loading source media…</div>`;

  const inst = { close: (r) => ov.close(r || 'programmatic') };
  openTrims.push(inst);

  function cleanup() {
    if (closed) return;
    closed = true;
    const idx = openTrims.indexOf(inst);
    if (idx >= 0) openTrims.splice(idx, 1);
    stripToken++;
    if (rafId) cancelAnimationFrame(rafId);
    rafId = 0;
    if (dragMoveFn) window.removeEventListener('pointermove', dragMoveFn, true);
    if (dragEndFn) {
      window.removeEventListener('pointerup', dragEndFn, true);
      window.removeEventListener('pointercancel', dragEndFn, true);
    }
    if (keyDownFn) window.removeEventListener('keydown', keyDownFn, true);
    if (media) {
      try { media.pause(); } catch {}
      media.removeAttribute('src');
      try { media.load(); } catch {}
      media = null;
    }
    if (filmstripVideo) {
      try { filmstripVideo.pause(); } catch {}
      filmstripVideo.removeAttribute('src');
      filmstripVideo.remove();
      filmstripVideo = null;
    }
    if (decodeCtx) {
      try { decodeCtx.close(); } catch {}
      decodeCtx = null;
    }
    objectUrls.forEach(u => { if (String(u).startsWith('blob:')) { try { URL.revokeObjectURL(u); } catch {} } });
    objectUrls = [];
  }

  async function init() {
    let rawPath = opts.assetPath || '';
    let take = null;
    let kind = opts.kind || '';
    if (!rawPath && opts.takeId) {
      take = await findTakeById(opts.takeId, opts.projectId);
      if (take) {
        rawPath = take.asset_path || '';
        if (!kind) kind = take.kind === 'audio' ? 'audio' : '';
        if (opts.projectId == null || opts.projectId === '') opts.projectId = take.project_id || '';
      }
    }
    if (closed) return;
    if (!rawPath) {
      toast('Could not resolve source media path for Trim', true, 4500);
      ov.close('unresolved');
      return;
    }
    const isAudio = isAudioSource(rawPath, kind);
    const kindVal = isAudio ? 'audio' : 'video';
    const assetUrl = mediaUrl(rawPath);
    if (outMs <= 0) durationMs = Number(opts.durationMs) > 0 ? Number(opts.durationMs) : 5000;
    outMs = durationMs;

    const title = opts.title || (take && (take.label || take.title)) || baseNameOf(rawPath, isAudio ? 'Audio clip' : 'Clip');
    body.innerHTML = `
      <div class="vtr-clip-label">${esc(title)}${isAudio ? ' · Audio' : ''}</div>
      <div class="vtr-stage ${isAudio ? 'vtr-audio-stage' : ''}">
        ${isAudio
          ? `<canvas class="vtr-audio-wave" id="vtr-audio-wave"></canvas><div class="vtr-audio-name">${esc(baseNameOf(rawPath, 'Audio'))}</div>`
          : `<video class="vtr-video" id="vtr-video" src="${esc(assetUrl)}" playsinline muted preload="auto"></video>`}
      </div>
      <div class="vtr-transport-row">
        <button type="button" class="vtr-play-btn" id="vtr-play" title="Play / pause (Space)" aria-label="Play">${icon('play', 15)}</button>
        <div class="vtr-dur-label">Clip duration <b id="vtr-dur-val">0.0s</b><span class="vtr-dur-source" id="vtr-dur-of" style="display:none"></span></div>
        <button type="button" class="vtr-sound-btn" id="vtr-sound" title="Toggle preview sound">Preview muted</button>
      </div>
      <div class="vtr-strip" id="vtr-strip">
        ${isAudio ? `<canvas class="vtr-strip-wave" id="vtr-strip-wave"></canvas>` : `<div class="vtr-tiles" id="vtr-tiles"></div>`}
        <div class="vtr-dim" id="vtr-dim-l"></div>
        <div class="vtr-dim" id="vtr-dim-r"></div>
        <div class="vtr-sel-border" id="vtr-sel"></div>
        <div class="vtr-grip l" id="vtr-grip-l" data-grip="in" title="Trim start (I)"><span class="vtr-grip-notch out-l"></span><span class="vtr-grip-notch out-r"></span></div>
        <div class="vtr-grip r" id="vtr-grip-r" data-grip="out" title="Trim end (O)"></div>
        <div class="vtr-playhead" id="vtr-playhead"></div>
        <div class="vtr-ph-hit" id="vtr-ph-hit" title="Drag playhead"></div>
      </div>
      <div class="vtr-foot">
        <div class="vtr-hints">Space play · I/O set in/out · ←/→ frame · Shift+←/→ 1s · Enter save · Esc cancel</div>
        <div class="vtr-actions">
          <button type="button" class="vtr-cancel" id="vtr-cancel">Cancel</button>
          <button type="button" class="vtr-save" id="vtr-save" disabled>Save as new clip</button>
        </div>
      </div>`;

    const strip = body.querySelector('#vtr-strip');
    const playBtn = body.querySelector('#vtr-play');
    const soundBtn = body.querySelector('#vtr-sound');
    const saveBtn = body.querySelector('#vtr-save');
    media = isAudio
      ? (() => { const a = document.createElement('audio'); a.preload = 'auto'; a.muted = true; a.src = assetUrl; return a; })()
      : body.querySelector('#vtr-video');

    if (isAudio) {
      media.style.display = 'none';
      document.body.appendChild(media);
    }

    const paintRange = () => {
      if (closed || !strip) return;
      const dur = Math.max(1, durationMs);
      const inPct = Math.max(0, Math.min(100, (inMs / dur) * 100));
      const outPct = Math.max(0, Math.min(100, (outMs / dur) * 100));
      body.querySelector('#vtr-dim-l').style.cssText = `left:0;width:${inPct}%`;
      body.querySelector('#vtr-dim-r').style.cssText = `left:${outPct}%;width:${100 - outPct}%`;
      body.querySelector('#vtr-sel').style.cssText = `left:${inPct}%;width:${Math.max(0.4, outPct - inPct)}%`;
      body.querySelector('#vtr-grip-l').style.left = `${inPct}%`;
      body.querySelector('#vtr-grip-r').style.left = `${outPct}%`;
      const phPct = Math.max(0, Math.min(100, (playheadMs / dur) * 100));
      body.querySelector('#vtr-playhead').style.left = `${phPct}%`;
      body.querySelector('#vtr-playhead').classList.toggle('snapped', snapped);
      body.querySelector('#vtr-ph-hit').style.left = `${phPct}%`;
      body.querySelector('#vtr-dur-val').textContent = `${(Math.max(0, outMs - inMs) / 1000).toFixed(1)}s`;
      const ofEl = body.querySelector('#vtr-dur-of');
      if (ofEl) {
        const trimmed = !(inMs <= 1 && outMs >= durationMs - 1);
        ofEl.style.display = trimmed ? '' : 'none';
        ofEl.textContent = `(of ${(durationMs / 1000).toFixed(1)}s)`;
      }
      const dirty = !(inMs <= 1 && outMs >= durationMs - 1);
      saveBtn.disabled = !dirty;
      drawWaveCanvases();
    };

    const seekPreviewTo = (ms) => {
      if (!media) return;
      const target = Math.max(0, Math.min(durationMs / 1000, ms / 1000));
      try { media.currentTime = target; } catch {}
      playheadMs = ms;
    };

    const togglePlay = async () => {
      if (!media || closed) return;
      if (!media.paused) {
        media.pause();
        return;
      }
      const cur = media.currentTime * 1000;
      if (cur >= outMs - 10 || cur < inMs - 60) {
        try { media.currentTime = inMs / 1000; } catch {}
        playheadMs = inMs;
      }
      try { await media.play(); } catch (e) { toast(e.message || 'Could not play preview', true); }
    };

    media.addEventListener('loadedmetadata', () => {
      if (closed) return;
      const d = Number(media.duration);
      durationMs = Number.isFinite(d) && d > 0 ? d * 1000 : (Number(opts.durationMs) > 0 ? Number(opts.durationMs) : 5000);
      minSpanMs = Math.min(durationMs, Math.max(42, Math.round(1000 / fps)));
      if (!metaReady) {
        inMs = 0;
        outMs = durationMs;
        playheadMs = 0;
        metaReady = true;
      } else {
        inMs = Math.max(0, Math.min(inMs, durationMs - minSpanMs));
        outMs = Math.max(inMs + minSpanMs, Math.min(durationMs, outMs));
      }
      paintRange();
    });
    media.addEventListener('play', () => {
      if (!closed) playBtn.innerHTML = icon('pause', 15);
    });
    media.addEventListener('pause', () => {
      if (!closed) playBtn.innerHTML = icon('play', 15);
    });
    media.addEventListener('ended', () => {
      if (!closed && media) { try { media.currentTime = inMs / 1000; } catch {} }
    });
    if (!isAudio) media.addEventListener('error', () => {
      if (!closed) toast('Preview could not decode this video — trim band still available if metadata loads', true, 4800);
    });

    playBtn.addEventListener('click', togglePlay);
    soundBtn.addEventListener('click', () => {
      if (!media) return;
      media.muted = !media.muted;
      soundBtn.textContent = media.muted ? 'Preview muted' : 'Sound on';
    });
    body.querySelector('#vtr-cancel').addEventListener('click', () => ov.close('cancel'));
    saveBtn.addEventListener('click', doSave);

    function msAtClientX(clientX) {
      const r = strip.getBoundingClientRect();
      const w = Math.max(1, r.width);
      return Math.max(0, Math.min(durationMs, ((clientX - r.left) / w) * durationMs));
    }

    strip.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || closed) return;
      e.preventDefault();
      e.stopPropagation();
      const g = e.target.closest('.vtr-grip');
      const onPh = e.target.closest('.vtr-ph-hit');
      const ms = msAtClientX(e.clientX);
      snapped = false;
      if (g) {
        pauseIfPlaying();
        drag = { mode: g.dataset.grip === 'in' ? 'in' : 'out', startX: e.clientX, bandWidth: Math.max(1, strip.getBoundingClientRect().width), origIn: inMs, origOut: outMs, clickMs: ms, moved: false };
      } else if (onPh) {
        drag = { mode: 'playhead', startX: e.clientX, bandWidth: Math.max(1, strip.getBoundingClientRect().width), origIn: inMs, origOut: outMs, clickMs: ms, moved: true };
        playheadMs = Math.max(inMs, Math.min(outMs, ms));
        seekPreviewTo(playheadMs);
        paintRange();
      } else if (ms > inMs && ms < outMs) {
        drag = { mode: 'window', startX: e.clientX, bandWidth: Math.max(1, strip.getBoundingClientRect().width), origIn: inMs, origOut: outMs, clickMs: ms, moved: false };
      } else {
        playheadMs = Math.max(inMs, Math.min(outMs, ms));
        seekPreviewTo(playheadMs);
        paintRange();
      }
    });

    function pauseIfPlaying() {
      if (media && !media.paused) media.pause();
    }

    function onDragMove(e) {
      if (!drag || closed) return;
      e.preventDefault();
      const dx = e.clientX - drag.startX;
      const deltaMs = (dx / drag.bandWidth) * durationMs;
      if (drag.mode === 'in') {
        let cand = Math.max(0, Math.min(outMs - minSpanMs, drag.origIn + deltaMs));
        if (Math.abs(cand - playheadMs) <= 40 && playheadMs >= 0 && playheadMs <= outMs - minSpanMs) {
          cand = playheadMs;
          snapped = true;
        } else snapped = false;
        inMs = cand;
        paintRange();
      } else if (drag.mode === 'out') {
        let cand = Math.max(inMs + minSpanMs, Math.min(durationMs, drag.origOut + deltaMs));
        if (Math.abs(cand - playheadMs) <= 40 && playheadMs >= inMs && playheadMs <= durationMs) {
          cand = playheadMs;
          snapped = true;
        } else snapped = false;
        outMs = cand;
        paintRange();
      } else if (drag.mode === 'playhead') {
        playheadMs = Math.max(inMs, Math.min(outMs, msAtClientX(e.clientX)));
        seekPreviewTo(playheadMs);
        snapped = false;
        paintRange();
      } else if (drag.mode === 'window') {
        if (Math.abs(dx) > 3) drag.moved = true;
        if (drag.moved) {
          const span = Math.max(minSpanMs, drag.origOut - drag.origIn);
          const ni = Math.max(0, Math.min(durationMs - span, drag.origIn + deltaMs));
          inMs = ni;
          outMs = ni + span;
          playheadMs = Math.max(inMs, Math.min(outMs, playheadMs));
          snapped = false;
          paintRange();
        }
      }
    }

    function onDragEnd() {
      if (!drag || closed) return;
      const d = drag;
      drag = null;
      if (d.mode === 'window' && !d.moved) {
        playheadMs = Math.max(inMs, Math.min(outMs, d.clickMs));
        seekPreviewTo(playheadMs);
      } else if ((d.mode === 'in' || d.mode === 'out') && !media.paused) {
        try { media.currentTime = inMs / 1000; } catch {}
      }
      paintRange();
    }

    function drawWaveCanvases() {
      if (!isAudio || closed) return;
      drawWave(body.querySelector('#vtr-audio-wave'), false);
      drawWave(body.querySelector('#vtr-strip-wave'), true);
    }

    function drawWave(cv, compact) {
      if (!cv || !cv.isConnected) return;
      const rect = cv.getBoundingClientRect();
      const w = Math.max(80, Math.floor(rect.width || (compact ? strip.clientWidth : 700)));
      const h = Math.max(20, Math.floor(rect.height || (compact ? 70 : 180)));
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      if (cv.width !== Math.floor(w * dpr) || cv.height !== Math.floor(h * dpr)) {
        cv.width = Math.floor(w * dpr);
        cv.height = Math.floor(h * dpr);
      }
      const ctx = cv.getContext('2d');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      const mid = h / 2;
      const n = compact ? 180 : 220;
      const bw = w / n;
      const peaks = audioPeaks || [];
      for (let i = 0; i < n; i++) {
        const x = i * bw;
        const ms = (i / n) * durationMs;
        const inRange = ms >= inMs && ms <= outMs;
        let amp = 0.08;
        if (peaks.length) {
          const p = peaks[Math.min(peaks.length - 1, Math.floor((i / n) * peaks.length))];
          amp = Math.max(0.04, Math.min(1, (Math.abs(p.min) + Math.abs(p.max)) * 0.65));
        } else {
          amp = 0.15 + 0.25 * Math.abs(Math.sin(i * 0.43) * Math.cos(i * 0.17));
        }
        const bh = Math.max(2, amp * (h * 0.84));
        const phRatio = (ms / Math.max(1, durationMs));
        ctx.fillStyle = inRange ? (ms <= playheadMs ? '#f66' : '#8b93a4') : '#cfd3dc';
        ctx.fillRect(x + bw * 0.2, mid - bh / 2, Math.max(1, bw * 0.6), bh);
      }
      ctx.fillStyle = '#e11d48';
      ctx.fillRect((playheadMs / Math.max(1, durationMs)) * w - 1, 0, 2, h);
    }

    async function loadAudioWave() {
      try {
        const res = await fetch(assetUrl);
        if (!res.ok) return;
        const buf = await res.arrayBuffer();
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC || closed) return;
        decodeCtx = new AC();
        const decoded = await decodeCtx.decodeAudioData(buf.slice(0));
        if (closed) return;
        const data = decoded.getChannelData(0);
        const buckets = 360;
        const step = Math.max(1, Math.floor(data.length / buckets));
        const peaks = [];
        for (let b = 0; b < buckets; b++) {
          let mn = 0, mx = 0;
          const start = b * step;
          const end = Math.min(data.length, start + step);
          for (let k = start; k < end; k += 2) {
            const v = data[k];
            if (v < mn) mn = v;
            if (v > mx) mx = v;
          }
          peaks.push({ min: mn, max: mx });
        }
        audioPeaks = peaks;
        drawWaveCanvases();
      } catch {
        drawWaveCanvases();
      }
    }

    function buildFilmstrip() {
      if (isAudio) return;
      const holder = body.querySelector('#vtr-tiles');
      if (!holder) return;
      const N = 14;
      holder.innerHTML = Array.from({ length: N }, (_, i) => `<div class="vtr-tile-fallback" id="vtr-tile-${i}">${i + 1}</div>`).join('');
      filmstripVideo = document.createElement('video');
      filmstripVideo.muted = true;
      filmstripVideo.preload = 'auto';
      filmstripVideo.playsInline = true;
      filmstripVideo.style.cssText = 'position:fixed;left:-10000px;top:0;width:160px;height:90px;pointer-events:none;opacity:0.01;';
      document.body.appendChild(filmstripVideo);
      const myToken = ++stripToken;
      filmstripVideo.src = assetUrl;

      const seekTile = (sec) => new Promise((resolve) => {
        const v = filmstripVideo;
        if (!v || closed || myToken !== stripToken) { resolve(false); return; }
        let done = false;
        const finish = (ok) => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          v.removeEventListener('seeked', onSeeked);
          v.removeEventListener('error', onErr);
          resolve(ok);
        };
        const onSeeked = () => finish(v.readyState >= 2);
        const onErr = () => finish(false);
        const timer = setTimeout(() => finish(false), 2000);
        v.addEventListener('seeked', onSeeked);
        v.addEventListener('error', onErr);
        try { v.currentTime = Math.max(0, sec); } catch { finish(false); }
      });

      (async () => {
        await new Promise((resolve) => {
          const v = filmstripVideo;
          if (!v) { resolve(); return; }
          const t = setTimeout(resolve, 8000);
          if (v.readyState >= 1) { clearTimeout(t); resolve(); return; }
          v.addEventListener('loadedmetadata', () => { clearTimeout(t); resolve(); }, { once: true });
          v.addEventListener('error', () => { clearTimeout(t); resolve(); }, { once: true });
        });
        for (let i = 0; i < N; i++) {
          if (closed || myToken !== stripToken || !filmstripVideo) return;
          const targetMs = durationMs * (i + 0.5) / N;
          const ok = await seekTile(Math.max(0, Math.min(durationMs / 1000 - 0.02, targetMs / 1000)));
          const slot = body.querySelector(`#vtr-tile-${i}`);
          if (ok && slot) {
            try {
              const c = document.createElement('canvas');
              c.width = 128; c.height = 72;
              const ctx = c.getContext('2d');
              ctx.drawImage(filmstripVideo, 0, 0, 128, 72);
              const url = c.toDataURL('image/jpeg', 0.7);
              const img = document.createElement('img');
              img.className = 'vtr-tile';
              img.alt = '';
              img.src = url;
              slot.replaceWith(img);
            } catch {}
          }
        }
      })();
    }

    if (isAudio) loadAudioWave();
    buildFilmstrip();
    paintRange();

    function tick() {
      if (closed) return;
      if (media && !media.paused && media.readyState >= 1) {
        const cur = media.currentTime * 1000;
        if (cur >= outMs || cur < inMs - 60) {
          try { media.currentTime = inMs / 1000; } catch {}
          playheadMs = inMs;
        } else {
          playheadMs = Math.max(inMs, Math.min(outMs, cur));
        }
      }
      const dur = Math.max(1, durationMs);
      const ph = body.querySelector('#vtr-playhead');
      const hit = body.querySelector('#vtr-ph-hit');
      const pct = Math.max(0, Math.min(100, (playheadMs / dur) * 100));
      if (ph) { ph.style.left = `${pct}%`; ph.classList.toggle('snapped', snapped); }
      if (hit) hit.style.left = `${pct}%`;
      if (isAudio) drawWaveCanvases();
      rafId = requestAnimationFrame(tick);
    }
    rafId = requestAnimationFrame(tick);

    function doSave() {
      if (closed || saveBtn.disabled) return;
      inMs = Math.max(0, Math.min(inMs, Math.max(0, outMs - minSpanMs)));
      outMs = Math.max(inMs + 1, Math.min(durationMs, outMs));
      const trimIn = Math.round(inMs);
      const trimOut = Math.round(Math.min(durationMs, outMs));
      if (trimOut <= trimIn) { toast('Trim range must have positive duration', true); return; }
      const payload = {
        project_id: opts.projectId || (take && take.project_id) || S.projectId || '',
        take_id: opts.takeId || (take && take.id) || '',
        asset_path: rawPath || '',
        trim_in_ms: trimIn,
        trim_out_ms: trimOut,
        canvas_id: opts.canvasId || (S.canvasData && S.canvasData.canvas && S.canvasData.canvas.id) || '',
        scene_id: opts.sceneId || S.activeSceneId || '',
        near_node_id: opts.nearNodeId || '',
        base_label: baseNameOf(title, isAudio ? 'Audio' : 'Clip'),
        kind: kindVal,
      };
      const doneCb = opts.onDone;
      ov.close('save');
      jfetch('/api/v1/media/trim', payload).then((res) => {
        toast('Trimming into new clip on canvas…');
        startMediaJobsWatcher({ projectId: payload.project_id, jobId: (res && res.job_id) || '' });
        if (typeof doneCb === 'function') { try { doneCb(res); } catch {} }
      }).catch((err) => {
        toast(err.detail || err.message || 'Trim failed', true, 6500);
      });
    }

    dragMoveFn = onDragMove;
    dragEndFn = onDragEnd;
    keyDownFn = onKeyDown;
    window.addEventListener('pointermove', dragMoveFn, true);
    window.addEventListener('pointerup', dragEndFn, true);
    window.addEventListener('pointercancel', dragEndFn, true);
    window.addEventListener('keydown', keyDownFn, true);

    function onKeyDown(e) {
      if (closed || openTrims[openTrims.length - 1] !== inst) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        ov.close('escape');
        return;
      }
      const ae = document.activeElement;
      if (ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA' || ae.tagName === 'SELECT' || ae.isContentEditable)) return;
      const frameMs = 1000 / fps;
      if (e.key === ' ') {
        e.preventDefault(); e.stopPropagation(); togglePlay();
      } else if (e.key === 'i' || e.key === 'I') {
        e.preventDefault(); e.stopPropagation();
        inMs = Math.max(0, Math.min(outMs - minSpanMs, Math.max(0, playheadMs)));
        snapped = Math.abs(inMs - playheadMs) < 1;
        paintRange();
      } else if (e.key === 'o' || e.key === 'O') {
        e.preventDefault(); e.stopPropagation();
        outMs = Math.max(inMs + minSpanMs, Math.min(durationMs, playheadMs));
        snapped = Math.abs(outMs - playheadMs) < 1;
        paintRange();
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault(); e.stopPropagation();
        pauseIfPlaying();
        const step = e.shiftKey ? 1000 : frameMs;
        playheadMs = Math.max(inMs, Math.min(outMs, playheadMs + (e.key === 'ArrowRight' ? step : -step)));
        seekPreviewTo(playheadMs);
        snapped = false;
        paintRange();
      } else if (e.key === 'Enter') {
        e.preventDefault(); e.stopPropagation();
        if (!saveBtn.disabled) doSave();
      }
    }
  }

  init().catch((err) => {
    if (!closed) {
      toast(err.detail || err.message || 'Could not open Trim editor', true, 5000);
      ov.close('error');
    }
  });

  return { close: (reason) => ov.close(reason || 'api'), isOpen: () => !closed };
}

export function openVideoTrimModalForNode(node, take) {
  const n = node || {};
  const t = take || {};
  return openVideoTrimModal({
    takeId: t.id || '',
    assetPath: t.asset_path || (typeof n.ref_id === 'string' && n.ref_id.startsWith('/media/') ? n.ref_id : ''),
    title: n.title || t.label || 'Clip',
    kind: t.kind === 'audio' ? 'audio' : 'video',
    projectId: t.project_id || S.projectId || '',
    canvasId: n.canvas_id || '',
    sceneId: n.scene_id || S.activeSceneId || '',
    nearNodeId: n.id || '',
  });
}

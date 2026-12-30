import { esc, icon, toast, mediaUrl } from './api.js';
import { S } from './state.js';
import { jfetch, openOverlay } from './pod_common.js';
import { startMediaJobsWatcher } from './video_actions.js';

function stemOf(name, fallback = 'Emotion') {
  const s = String(name || '').split('?')[0].split('/').pop().replace(/\.[^.]+$/, '').trim();
  return s || fallback;
}

async function blobToB64(blob) {
  const buf = await blob.arrayBuffer();
  const bytes = new Uint8Array(buf);
  const parts = [];
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    const end = Math.min(bytes.length, i + step);
    let chunk = '';
    const sub = bytes.subarray(i, end);
    for (let j = 0; j < sub.length; j += 4096) chunk += String.fromCharCode.apply(null, sub.subarray(j, Math.min(sub.length, j + 4096)));
    parts.push(chunk);
  }
  return btoa(parts.join(''));
}

function pickRecorderMime() {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') return '';
  for (const m of ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']) {
    try { if (MediaRecorder.isTypeSupported(m)) return m; } catch {}
  }
  return '';
}

function fmtClock(sec) {
  const s = Math.max(0, Number(sec) || 0);
  const m = Math.floor(s / 60);
  const r = Math.floor(s % 60);
  return `${m}:${String(r).padStart(2, '0')}`;
}

function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

export function openEmotionCard(opts = {}) {
  const o = opts || {};
  const pid = o.projectId || S.projectId || S.activeProjectId || '';
  const sceneId = o.sceneId || S.activeSceneId || '';
  const canvasId = o.canvasId || (S.canvasData && S.canvasData.canvas && S.canvasData.canvas.id) || '';
  const nearNodeId = o.nearNodeId || (o.node && o.node.id) || o.nodeId || '';
  let takeIdx = Number(o.takeIdx) > 0 ? Number(o.takeIdx) : 1;

  const canCapture = !!(typeof HTMLCanvasElement !== 'undefined' && HTMLCanvasElement.prototype.captureStream && typeof MediaRecorder !== 'undefined');

  const ov = openOverlay({
    title: 'Generate Emotion',
    subtitle: 'Local clay puppet (motion-energy + XY mix pad — no ML face tracker)',
    modalClass: 'emo-modal',
    zIndex: 1300,
    width: 'min(1080px, 96vw)',
    maxWidth: '1080px',
    closeOnBackdrop: false,
    onClose: () => cleanup(),
  });
  const body = ov.body;

  body.innerHTML = `
    <div class="emo-wrap">
      <div class="emo-top">
        <span class="emo-badge">Local clay puppet (motion-energy + XY mix pad — no ML face tracker)</span>
        <span class="va-muted">Raw performance stays in memory only — only the rendered clay WebM is uploaded</span>
      </div>
      <div class="emo-grid">
        <div>
          <div class="emo-col-label"><span>Performance</span><button type="button" class="va-btn" id="emo-menu-toggle" style="padding:4px 9px;font-size:11px">Source ▾</button></div>
          <div class="emo-perf-box">
            <div class="emo-drop" id="emo-drop" role="button" tabindex="0">
              <div class="emo-drop-plus">+</div>
              <div class="emo-drop-title">Performance</div>
              <div class="emo-drop-sub">Best with faces toward the camera</div>
            </div>
            <div class="emo-menu" id="emo-menu" style="display:none">
              <button type="button" id="emo-opt-upload">${icon('export', 15)} Upload</button>
              <button type="button" id="emo-opt-canvas">${icon('frame', 15)} Select from Canvas</button>
              <button type="button" id="emo-opt-live"><span style="width:12px;height:12px;border-radius:50%;background:#1f2329;display:inline-block;margin:0 2px"></span> Record live</button>
            </div>
            <div class="emo-stage-box" id="emo-left-stage" style="display:none;background:#111215">
              <video class="emo-src-video" id="emo-src-video" playsinline muted preload="auto"></video>
            </div>
            <div class="emo-live-actions" id="emo-live-controls" style="display:none">
              <button type="button" class="va-btn" id="emo-rec-btn">● Record</button>
              <button type="button" class="va-btn" id="emo-cam-cancel">Cancel camera</button>
            </div>
          </div>
          <div class="va-pick-list" id="emo-canvas-picker" style="display:none;margin-top:8px"></div>
          <div class="emo-person-note">Single-person / single-face framing works best — multi-person tracking not included in local puppet mode.</div>
          <input type="file" accept="video/*" id="emo-file" style="display:none">
        </div>

        <div>
          <div class="emo-col-label"><span>Clay puppet</span><span style="font-weight:400;font-size:10.5px;color:#8b9099">Motion proxy from frame differences</span></div>
          <div class="emo-stage-box">
            <canvas class="emo-clay-canvas" id="emo-clay-canvas" width="360" height="360"></canvas>
          </div>
          <div class="emo-scrub-row">
            <button type="button" class="vtr-play-btn" id="emo-play" title="Play / pause" disabled>${icon('play', 14)}</button>
            <input type="range" id="emo-scrub" min="0" max="1000" step="1" value="0" disabled>
            <span class="emo-time" id="emo-time">0:00 / 0:00</span>
          </div>
        </div>

        <div>
          <div class="emo-col-label"><span>Emotion mix pad</span><span style="font-weight:400;font-size:10.5px;color:#8b9099">2D offset</span></div>
          <div class="emo-pad-outer">
            <div class="emo-pad" id="emo-pad" tabindex="0" role="slider" aria-label="Emotion mix pad">
              <span class="emo-axis joy">JOY</span>
              <span class="emo-axis anger">ANGER</span>
              <span class="emo-axis fear">FEAR</span>
              <span class="emo-axis sadness">SADNESS</span>
              <div class="emo-pad-dot" id="emo-pad-dot" style="left:50%;top:50%"></div>
            </div>
            <div class="emo-pad-axis-note">x: Fear left ↔ Sadness right · y: Anger down ↔ Joy up</div>
          </div>
          <div class="emo-mix-caption" id="emo-mix-caption">Drag to mix in a second emotion</div>
          <div class="emo-baseline">Center = neutral baseline</div>
        </div>
      </div>

      <div class="va-note err" id="emo-err" style="display:none"></div>

      <div class="emo-bottom">
        <div style="flex:1;min-width:220px">
          <div class="va-muted" id="emo-status">Load a video performance or record live to enable Generate.</div>
          <div class="va-prog" id="emo-progress-wrap" style="display:none;max-width:320px"><i id="emo-progress-bar" style="width:0%"></i></div>
        </div>
        <button type="button" class="emo-gen-pill" id="emo-generate" disabled>Generate ↑</button>
      </div>
      <div class="emo-hint">To drive a character with this clay clip: open Video › Omni Reference on MiniMax H3 ref2va (<code>h3-pod-ref-video</code>) and attach the clay video in the Video slot (native <code>ref_videos</code>, up to 3 video refs, 2–15s), or import a motion-transfer workflow.</div>
    </div>`;

  const video = body.querySelector('#emo-src-video');
  const drop = body.querySelector('#emo-drop');
  const menu = body.querySelector('#emo-menu');
  const leftStage = body.querySelector('#emo-left-stage');
  const liveControls = body.querySelector('#emo-live-controls');
  const recBtn = body.querySelector('#emo-rec-btn');
  const canvasPicker = body.querySelector('#emo-canvas-picker');
  const fileInput = body.querySelector('#emo-file');
  const clayCanvas = body.querySelector('#emo-clay-canvas');
  const clayCtx = clayCanvas.getContext('2d');
  const pad = body.querySelector('#emo-pad');
  const padDot = body.querySelector('#emo-pad-dot');
  const mixCaption = body.querySelector('#emo-mix-caption');
  const playBtn = body.querySelector('#emo-play');
  const scrub = body.querySelector('#emo-scrub');
  const timeLabel = body.querySelector('#emo-time');
  const genBtn = body.querySelector('#emo-generate');
  const statusEl = body.querySelector('#emo-status');
  const progWrap = body.querySelector('#emo-progress-wrap');
  const progBar = body.querySelector('#emo-progress-bar');
  const errBox = body.querySelector('#emo-err');

  const sampleCanvas = document.createElement('canvas');
  sampleCanvas.width = 64;
  sampleCanvas.height = 64;
  const sampleCtx = sampleCanvas.getContext('2d', { willReadFrequently: true });

  let closed = false;
  let rafId = 0;
  let lastFrameTs = performance.now();
  let lastSampleAt = 0;
  let prevPixels = null;
  let samplingFailed = false;
  let sourceLoaded = false;
  let baseName = 'Emotion';
  let blobUrls = [];
  let rawBlob = null;
  let cameraStream = null;
  let liveRecording = false;
  let liveRecorder = null;
  let liveChunks = [];
  let liveMode = false;
  let rendering = false;
  let abortRender = false;
  let renderSafetyTimer = null;
  let captureStream = null;
  let genRecorder = null;
  let padX = 0, padY = 0;
  let padDragging = false;
  let motion = { energy: 0, brow: 0, mouth: 0 };
  const cur = { browLift: 0, browInner: 0, eyeOpen: 0.62, mouthOpen: 0.08, mouthCurve: 0, tilt: 0, jaw: 0 };

  function showErr(msg) {
    errBox.style.display = msg ? 'block' : 'none';
    errBox.textContent = msg || '';
  }

  function syncGenerateBtn() {
    const ok = sourceLoaded && canCapture && !rendering && !liveMode && !liveRecording;
    genBtn.disabled = !ok;
    genBtn.textContent = rendering ? 'Rendering…' : 'Generate ↑';
    genBtn.title = !canCapture ? 'This browser does not support HTMLCanvasElement.captureStream / MediaRecorder'
      : liveMode ? 'Finish or cancel live recording first'
      : !sourceLoaded ? 'Load a performance first' : 'Render clay puppet and import to canvas';
  }

  function stopCameraTracks() {
    if (cameraStream) {
      cameraStream.getTracks().forEach(t => { try { t.stop(); } catch {} });
      cameraStream = null;
    }
  }

  function revokeBlobs() {
    blobUrls.forEach(u => { try { URL.revokeObjectURL(u); } catch {} });
    blobUrls = [];
  }

  function cleanup() {
    if (closed) return;
    closed = true;
    abortRender = true;
    if (rafId) cancelAnimationFrame(rafId);
    rafId = 0;
    if (renderSafetyTimer) clearTimeout(renderSafetyTimer);
    renderSafetyTimer = null;
    if (liveRecorder && liveRecorder.state !== 'inactive') { try { liveRecorder.stop(); } catch {} }
    if (genRecorder && genRecorder.state !== 'inactive') { try { genRecorder.stop(); } catch {} }
    if (captureStream) { captureStream.getTracks().forEach(t => { try { t.stop(); } catch {} }); captureStream = null; }
    stopCameraTracks();
    try {
      video.pause();
      video.srcObject = null;
      video.removeAttribute('src');
      video.load();
    } catch {}
    revokeBlobs();
    rawBlob = null;
    prevPixels = null;
  }

  function updateMixUi() {
    const leftPx = ((padX + 1) / 2) * 100;
    const topPx = ((1 - padY) / 2) * 100;
    padDot.style.left = `${leftPx}%`;
    padDot.style.top = `${topPx}%`;
    const raw = [
      ['sadness', Math.max(0, padX)],
      ['fear', Math.max(0, -padX)],
      ['joy', Math.max(0, padY)],
      ['anger', Math.max(0, -padY)],
    ];
    const total = raw.reduce((s, r) => s + r[1], 0);
    if (total < 0.06) {
      mixCaption.classList.toggle('active', false);
      mixCaption.textContent = sourceLoaded ? 'Mixed in: neutral (center baseline)' : 'Drag to mix in a second emotion';
      return { joy: 0, sadness: 0, anger: 0, fear: 0 };
    }
    const w = { joy: raw[2][1] / total, sadness: raw[0][1] / total, fear: raw[1][1] / total, anger: raw[3][1] / total };
    const sorted = Object.entries(w).filter(([, v]) => v > 0.01).sort((a, b) => b[1] - a[1]).slice(0, 2);
    const topSum = sorted.reduce((s, e) => s + e[1], 0) || 1;
    const pcts = sorted.map(e => Math.round((e[1] / topSum) * 100));
    if (pcts.length === 2 && pcts[0] + pcts[1] !== 100) pcts[0] = 100 - pcts[1];
    const txt = sorted.map((e, i) => `${pcts[i]}% ${e[0]}`).join(' + ');
    mixCaption.classList.toggle('active', sourceLoaded);
    mixCaption.textContent = `Mixed in: ${txt}`;
    return w;
  }

  function padFromEvent(e) {
    const r = pad.getBoundingClientRect();
    const half = Math.max(1, r.width / 2);
    padX = clamp((e.clientX - (r.left + half)) / half, -1, 1);
    padY = clamp(((r.top + half) - e.clientY) / half, -1, 1);
    updateMixUi();
  }

  pad.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    padDragging = true;
    try { pad.setPointerCapture(e.pointerId); } catch {}
    padFromEvent(e);
  });
  pad.addEventListener('pointermove', (e) => { if (padDragging) padFromEvent(e); });
  const endPadDrag = () => { padDragging = false; };
  pad.addEventListener('pointerup', endPadDrag);
  pad.addEventListener('pointercancel', endPadDrag);
  pad.addEventListener('dblclick', () => { padX = 0; padY = 0; updateMixUi(); });
  pad.addEventListener('keydown', (e) => {
    const step = 0.1;
    if (e.key === 'ArrowLeft') { padX = clamp(padX - step, -1, 1); e.preventDefault(); updateMixUi(); }
    else if (e.key === 'ArrowRight') { padX = clamp(padX + step, -1, 1); e.preventDefault(); updateMixUi(); }
    else if (e.key === 'ArrowUp') { padY = clamp(padY + step, -1, 1); e.preventDefault(); updateMixUi(); }
    else if (e.key === 'ArrowDown') { padY = clamp(padY - step, -1, 1); e.preventDefault(); updateMixUi(); }
  });

  function sampleMotion() {
    if (samplingFailed || !sourceLoaded || video.readyState < 2 || video.videoWidth === 0) return;
    try {
      sampleCtx.drawImage(video, 0, 0, 64, 64);
      const data = sampleCtx.getImageData(0, 0, 64, 64).data;
      if (prevPixels && prevPixels.length === data.length) {
        let allSum = 0, allN = 0, upSum = 0, upN = 0, loSum = 0, loN = 0;
        for (let y = 0; y < 64; y += 2) {
          for (let x = 0; x < 64; x += 2) {
            const idx = (y * 64 + x) * 4;
            const d = (Math.abs(data[idx] - prevPixels[idx]) + Math.abs(data[idx + 1] - prevPixels[idx + 1]) + Math.abs(data[idx + 2] - prevPixels[idx + 2])) / 3;
            allSum += d; allN++;
            if (y < 22) { upSum += d; upN++; }
            else if (y >= 42) { loSum += d; loN++; }
          }
        }
        motion = {
          energy: clamp((allSum / Math.max(1, allN)) / 32, 0, 1),
          brow: clamp((upSum / Math.max(1, upN)) / 28, 0, 1),
          mouth: clamp((loSum / Math.max(1, loN)) / 26, 0, 1),
        };
      }
      prevPixels = data;
    } catch {
      samplingFailed = true;
    }
  }

  video.addEventListener('loadedmetadata', () => {
    if (closed || liveMode) return;
    sourceLoaded = true;
    scrub.disabled = false;
    playBtn.disabled = false;
    const dur = Number(video.duration) || 0;
    statusEl.textContent = `${dur > 60 ? `Source ${fmtClock(dur)} — clay render records first 60s. ` : ''}Performance loaded — press Play to preview puppet response or Generate to record.`;
    updateMixUi();
    syncGenerateBtn();
  });
  video.addEventListener('loadeddata', () => {
    if (!closed && !liveMode && !sourceLoaded && Number.isFinite(video.duration)) {
      sourceLoaded = true;
      scrub.disabled = false;
      playBtn.disabled = false;
      syncGenerateBtn();
      updateMixUi();
    }
  });
  video.addEventListener('seeked', () => {
    if (closed || liveMode || !sourceLoaded) return;
    prevPixels = null;
    motion = { energy: 0, brow: 0, mouth: 0 };
    sampleMotion();
    syncScrubUi();
  });
  video.addEventListener('play', () => { if (!closed) playBtn.innerHTML = icon('pause', 14); });
  video.addEventListener('pause', () => {
    if (closed) return;
    playBtn.innerHTML = icon('play', 14);
    if (!rendering) motion = { energy: 0, brow: 0, mouth: 0 };
  });

  function syncScrubUi() {
    const dur = Number(video.duration);
    if (Number.isFinite(dur) && dur > 0) {
      const pct = clamp(video.currentTime / dur, 0, 1);
      scrub.value = String(Math.round(pct * 1000));
      timeLabel.textContent = `${fmtClock(video.currentTime)} / ${fmtClock(dur)}`;
    } else {
      timeLabel.textContent = '0:00 / 0:00';
    }
  }

  playBtn.addEventListener('click', () => {
    if (!sourceLoaded || liveMode) return;
    if (video.paused) video.play().catch(() => toast('Could not play this video in browser', true));
    else video.pause();
  });
  scrub.addEventListener('input', () => {
    const dur = Number(video.duration);
    if (!sourceLoaded || !Number.isFinite(dur) || dur <= 0) return;
    try { video.currentTime = (Number(scrub.value) / 1000) * dur; } catch {}
    syncScrubUi();
  });

  function loadSourceUrl(url, name, isBlob) {
    if (closed) return;
    stopCameraTracks();
    liveMode = false;
    liveRecording = false;
    liveControls.style.display = 'none';
    sourceLoaded = false;
    prevPixels = null;
    motion = { energy: 0, brow: 0, mouth: 0 };
    padX = 0; padY = 0;
    baseName = name === 'Live performance' ? 'Emotion' : stemOf(name, 'Emotion');
    try { video.pause(); } catch {}
    video.srcObject = null;
    video.muted = true;
    video.src = url;
    video.load();
    drop.style.display = 'none';
    leftStage.style.display = '';
    canvasPicker.style.display = 'none';
    menu.style.display = 'none';
    showErr('');
    statusEl.textContent = `Loaded: ${name || 'performance'}. Motion proxy from frame differences — no ML face tracker.`;
    updateMixUi();
    syncGenerateBtn();
    try { isBlob && blobUrls.push(url); } catch {}
  }

  async function listCanvasVideos() {
    canvasPicker.style.display = canvasPicker.style.display === 'none' ? '' : 'none';
    if (canvasPicker.style.display === 'none') return;
    canvasPicker.innerHTML = `<div class="va-muted" style="padding:10px">Loading canvas videos…</div>`;
    const found = [];
    const seen = new Set();
    const pushVid = (url, label) => {
      const u = url ? mediaUrl(url) : '';
      if (!u || seen.has(u)) return;
      seen.add(u);
      found.push({ url: u, label: label || 'Canvas video' });
    };
    try {
      const m = await import('./cv_util.js');
      if (m.CV && m.CV.nodes instanceof Map) {
        for (const n of m.CV.nodes.values()) {
          if (!n || (n.kind !== 'gen_video' && n.kind !== 'video_ref')) continue;
          const t = m.CV.takes instanceof Map ? m.CV.takes.get(n.ref_id) : null;
          pushVid((t && t.asset_path) || (n.ref_id && n.ref_id.startsWith('/media/') ? n.ref_id : '') || n.body, n.title || (t && t.label));
        }
      }
    } catch {}
    try {
      const rows = await jfetch(`/api/v1/projects/${encodeURIComponent(pid)}/assets`, null, 'GET');
      const arr = Array.isArray(rows) ? rows : ((rows && rows.items) || []);
      for (const t of arr) if (t && t.kind === 'video' && t.asset_path) pushVid(t.asset_path, t.label);
    } catch {}
    if (closed || canvasPicker.style.display === 'none') return;
    if (!found.length) {
      canvasPicker.innerHTML = `<div class="va-muted" style="padding:10px">No video nodes on the current canvas — use Upload or Record live.</div>`;
      return;
    }
    canvasPicker.innerHTML = '';
    found.slice(0, 30).forEach(v => {
      const row = document.createElement('div');
      row.className = 'va-pick-item';
      row.innerHTML = `<span>${esc(v.label)}</span><span class="va-muted">Use</span>`;
      row.addEventListener('click', () => loadSourceUrl(v.url, v.label, false));
      canvasPicker.appendChild(row);
    });
  }

  async function startLiveCamera() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      toast('Live recording needs browser camera/microphone access (getUserMedia)', true, 5000);
      return;
    }
    if (!canCapture) {
      toast('This browser does not support MediaRecorder — use Upload instead', true, 5000);
      return;
    }
    try {
      stopCameraTracks();
      const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
      if (closed) { stream.getTracks().forEach(t => t.stop()); return; }
      cameraStream = stream;
      sourceLoaded = false;
      liveMode = true;
      video.srcObject = stream;
      video.muted = true;
      await video.play().catch(() => {});
      drop.style.display = 'none';
      canvasPicker.style.display = 'none';
      menu.style.display = 'none';
      leftStage.style.display = '';
      liveControls.style.display = 'flex';
      recBtn.textContent = '● Record';
      statusEl.textContent = 'Camera preview live — click ● Record to capture a temporary performance (raw video never uploaded).';
      syncGenerateBtn();
    } catch (err) {
      toast(`Could not open camera/mic: ${err && err.message ? err.message : err}`, true, 5500);
    }
  }

  function cancelLiveCamera() {
    if (liveRecorder && liveRecorder.state !== 'inactive') { try { liveRecorder.stop(); } catch {} }
    liveRecording = false;
    liveMode = false;
    stopCameraTracks();
    try { video.pause(); video.srcObject = null; video.removeAttribute('src'); video.load(); } catch {}
    liveControls.style.display = 'none';
    leftStage.style.display = 'none';
    drop.style.display = '';
    statusEl.textContent = 'Load a video performance or record live to enable Generate.';
    syncGenerateBtn();
  }

  recBtn.addEventListener('click', () => {
    if (!liveMode || !cameraStream) return;
    if (!liveRecording) {
      try {
        const mime = pickRecorderMime();
        liveRecorder = new MediaRecorder(cameraStream, mime ? { mimeType: mime } : undefined);
      } catch (err) {
        toast(`Could not start MediaRecorder: ${err.message || err}`, true, 5000);
        return;
      }
      liveChunks = [];
      liveRecorder.ondataavailable = ev => { if (ev.data && ev.data.size) liveChunks.push(ev.data); };
      liveRecorder.onstop = () => {
        if (closed) return;
        const chunks = liveChunks.splice(0);
        liveRecording = false;
        liveRecorder = null;
        if (!chunks.length) { toast('Live recording was empty — nothing captured', true); return; }
        const blob = new Blob(chunks, { type: liveRecorderMimeType(chunks) });
        rawBlob = blob;
        stopCameraTracks();
        try { video.pause(); video.srcObject = null; } catch {}
        const url = URL.createObjectURL(blob);
        blobUrls.push(url);
        loadSourceUrl(url, 'Live performance', false);
        blobUrls.push(url);
      };
      liveRecorder.start(200);
      liveRecording = true;
      recBtn.textContent = '■ Stop recording';
      statusEl.textContent = 'Recording performance live… click Stop recording when finished.';
    } else if (liveRecorder && liveRecorder.state !== 'inactive') {
      liveRecorder.stop();
    }
  });

  function liveRecorderMimeType(chunks) {
    return (chunks[0] && chunks[0].type) || 'video/webm';
  }

  body.querySelector('#emo-menu-toggle').addEventListener('click', (e) => {
    e.stopPropagation();
    menu.style.display = menu.style.display === 'none' ? '' : 'none';
  });
  drop.addEventListener('click', (e) => {
    e.stopPropagation();
    menu.style.display = menu.style.display === 'none' ? '' : 'none';
  });
  drop.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); menu.style.display = menu.style.display === 'none' ? '' : 'none'; }
  });
  body.querySelector('#emo-opt-upload').addEventListener('click', () => { menu.style.display = 'none'; fileInput.click(); });
  body.querySelector('#emo-opt-canvas').addEventListener('click', () => { menu.style.display = 'none'; listCanvasVideos(); });
  body.querySelector('#emo-opt-live').addEventListener('click', () => { menu.style.display = 'none'; startLiveCamera(); });
  body.querySelector('#emo-cam-cancel').addEventListener('click', cancelLiveCamera);
  fileInput.addEventListener('change', () => {
    const f = fileInput.files && fileInput.files[0];
    if (!f) return;
    const url = URL.createObjectURL(f);
    blobUrls.push(url);
    loadSourceUrl(url, f.name, false);
  });

  function drawClayHead() {
    const W = clayCanvas.width, H = clayCanvas.height;
    const bg = clayCtx.createRadialGradient(W * 0.42, H * 0.38, 20, W * 0.5, H * 0.5, W * 0.72);
    bg.addColorStop(0, '#2e2f36');
    bg.addColorStop(1, '#191a1f');
    clayCtx.fillStyle = bg;
    clayCtx.fillRect(0, 0, W, H);

    const cx = W / 2, cy = H / 2 - 6;
    clayCtx.save();
    clayCtx.translate(cx + cur.tilt * 40, cy + cur.browLift * 3);
    clayCtx.rotate(cur.tilt * 0.7);

    const jd = cur.jaw * 16;

    clayCtx.save();
    clayCtx.fillStyle = 'rgba(0,0,0,0.36)';
    clayCtx.beginPath();
    clayCtx.ellipse(6, 14, 108, 126, 0, 0, Math.PI * 2);
    clayCtx.filter = 'blur(10px)';
    clayCtx.fill();
    clayCtx.restore();

    clayCtx.beginPath();
    clayCtx.moveTo(0, -120);
    clayCtx.bezierCurveTo(70, -120, 98, -72, 96, -12);
    clayCtx.bezierCurveTo(94, 42 + jd * 0.25, 68, 110 + jd, 0, 114 + jd);
    clayCtx.bezierCurveTo(-68, 110 + jd, -94, 42 + jd * 0.25, -96, -12);
    clayCtx.bezierCurveTo(-98, -72, -70, -120, 0, -120);
    clayCtx.closePath();

    const skin = clayCtx.createRadialGradient(-30, -50, 12, -6, -6, 150);
    skin.addColorStop(0, '#f1f1f4');
    skin.addColorStop(0.42, '#d4d4d8');
    skin.addColorStop(0.78, '#a4a5ae');
    skin.addColorStop(1, '#7d7e88');
    clayCtx.fillStyle = skin;
    clayCtx.fill();
    clayCtx.strokeStyle = 'rgba(70,72,82,0.35)';
    clayCtx.lineWidth = 1.5;
    clayCtx.stroke();

    const cheekL = clayCtx.createRadialGradient(-46, 22, 3, -46, 22, 30);
    cheekL.addColorStop(0, 'rgba(238,238,242,0.45)');
    cheekL.addColorStop(1, 'rgba(238,238,242,0)');
    clayCtx.fillStyle = cheekL;
    clayCtx.beginPath(); clayCtx.arc(-46, 22, 30, 0, Math.PI * 2); clayCtx.fill();
    const cheekR = clayCtx.createRadialGradient(46, 22, 3, 46, 22, 30);
    cheekR.addColorStop(0, 'rgba(232,232,238,0.35)');
    cheekR.addColorStop(1, 'rgba(232,232,238,0)');
    clayCtx.fillStyle = cheekR;
    clayCtx.beginPath(); clayCtx.arc(46, 22, 30, 0, Math.PI * 2); clayCtx.fill();

    clayCtx.save();
    const noseGrad = clayCtx.createLinearGradient(-10, 0, 12, 30);
    noseGrad.addColorStop(0, 'rgba(245,245,248,0.72)');
    noseGrad.addColorStop(1, 'rgba(150,151,160,0.55)');
    clayCtx.fillStyle = noseGrad;
    clayCtx.beginPath();
    clayCtx.moveTo(-7, -8);
    clayCtx.quadraticCurveTo(-9, 16, -12, 24);
    clayCtx.quadraticCurveTo(0, 31, 12, 24);
    clayCtx.quadraticCurveTo(9, 16, 7, -8);
    clayCtx.quadraticCurveTo(0, -12, -7, -8);
    clayCtx.fill();
    clayCtx.fillStyle = 'rgba(85,86,96,0.55)';
    clayCtx.beginPath();
    clayCtx.ellipse(-6, 24, 4, 2, -0.2, 0, Math.PI * 2);
    clayCtx.ellipse(6, 24, 4, 2, 0.2, 0, Math.PI * 2);
    clayCtx.fill();
    clayCtx.restore();

    const browLiftPx = cur.browLift * 22;
    for (const s of [-1, 1]) {
      const ex = s * 36, ey = -24;
      clayCtx.fillStyle = 'rgba(120,121,132,0.38)';
      clayCtx.beginPath();
      clayCtx.ellipse(ex, ey + 1, 23, 13, 0, 0, Math.PI * 2);
      clayCtx.fill();

      const open = clamp(cur.eyeOpen, 0.12, 1);
      const lidHalf = 10 * open;
      clayCtx.save();
      clayCtx.beginPath();
      clayCtx.ellipse(ex, ey, 20, lidHalf, 0, 0, Math.PI * 2);
      clayCtx.fillStyle = '#ececf1';
      clayCtx.fill();
      clayCtx.clip();
      clayCtx.fillStyle = '#26272e';
      clayCtx.beginPath();
      clayCtx.arc(ex, ey + (1 - open) * 3, 7.5, 0, Math.PI * 2);
      clayCtx.fill();
      clayCtx.fillStyle = 'rgba(255,255,255,0.75)';
      clayCtx.beginPath();
      clayCtx.arc(ex - 2.5, ey - 2.5, 2, 0, Math.PI * 2);
      clayCtx.fill();
      clayCtx.restore();

      clayCtx.strokeStyle = '#34353d';
      clayCtx.lineWidth = 3.2;
      clayCtx.lineCap = 'round';
      clayCtx.beginPath();
      clayCtx.moveTo(ex - 19, ey - lidHalf + (s < 0 ? -1 : 1) * cur.mouthCurve * 3);
      clayCtx.quadraticCurveTo(ex, ey - lidHalf - 3, ex + 19, ey - lidHalf + (s < 0 ? 1 : -1) * cur.browInner * 3);
      clayCtx.stroke();

      const outerY = -57 - browLiftPx + (s < 0 ? -1 : 1) * cur.tilt * 12;
      const iy = -54 - browLiftPx - cur.browInner * 14;
      clayCtx.strokeStyle = '#3a3b44';
      clayCtx.lineWidth = 8.5;
      clayCtx.lineCap = 'round';
      clayCtx.beginPath();
      clayCtx.moveTo(ex - 24, outerY);
      clayCtx.quadraticCurveTo(ex, outerY - 4, s < 0 ? -12 : 12, iy);
      clayCtx.stroke();
    }

    const mx = 0, my = 58 + jd * 0.62;
    const mw = 24 + Math.abs(cur.mouthCurve) * 5;
    const mh = 4 + cur.mouthOpen * 40;
    const cornerLift = -cur.mouthCurve * 13;
    clayCtx.beginPath();
    clayCtx.moveTo(mx - mw, my + cornerLift);
    clayCtx.quadraticCurveTo(mx, my - mh * 0.36 - Math.max(0, cur.mouthCurve) * 4, mx + mw, my + cornerLift);
    clayCtx.quadraticCurveTo(mx, my + mh + cornerLift * 0.4 + cur.mouthOpen * 10, mx - mw, my + cornerLift);
    clayCtx.closePath();
    clayCtx.fillStyle = cur.mouthOpen > 0.06 || cur.mouthCurve < -0.08 ? '#462930' : 'rgba(92,70,76,0.42)';
    clayCtx.fill();
    clayCtx.strokeStyle = 'rgba(155,155,165,0.9)';
    clayCtx.lineWidth = 3;
    clayCtx.stroke();

    if (cur.mouthOpen > 0.2 && cur.mouthCurve > 0.25) {
      clayCtx.fillStyle = 'rgba(246,246,250,0.85)';
      clayCtx.beginPath();
      clayCtx.moveTo(mx - mw * 0.72, my + cornerLift * 0.6 - 1);
      clayCtx.quadraticCurveTo(mx, my - mh * 0.3, mx + mw * 0.72, my + cornerLift * 0.6 - 1);
      clayCtx.quadraticCurveTo(mx, my + 5, mx - mw * 0.72, my + cornerLift * 0.6 - 1);
      clayCtx.fill();
    }
    clayCtx.restore();
  }

  function targetPose(w) {
    const joy = w.joy, sad = w.sadness, anger = w.anger, fear = w.fear;
    const activeMotion = (!video.paused && !video.ended && sourceLoaded) || rendering ? 1 : 0;
    return {
      browLift: 0.12 * joy + 0.3 * sad - 0.45 * anger + 0.55 * fear + motion.brow * 0.5 * activeMotion,
      browInner: 0.2 * joy + 0.4 * sad - 0.6 * anger + 0.55 * fear,
      eyeOpen: clamp(0.62 + 0.34 * fear - 0.24 * joy - 0.22 * anger + motion.energy * 0.12 * activeMotion, 0.14, 1),
      mouthOpen: clamp(0.08 + 0.24 * joy + 0.08 * sad + 0.05 * anger + 0.3 * fear + motion.mouth * 0.72 * activeMotion, 0.03, 0.95),
      mouthCurve: clamp(0.95 * joy - 0.55 * sad - 0.35 * anger - 0.05 * fear, -1, 1),
      tilt: -0.07 * sad + 0.06 * joy + motion.energy * 0.07 * activeMotion,
      jaw: clamp(motion.mouth * activeMotion * 0.7 + 0.15 * joy, 0, 1),
    };
  }

  function loop(ts) {
    if (closed) return;
    const dt = Math.min(0.1, Math.max(0.001, (ts - lastFrameTs) / 1000));
    lastFrameTs = ts;
    if (sourceLoaded && !video.paused && !video.ended && ts - lastSampleAt >= 80) {
      lastSampleAt = ts;
      sampleMotion();
    }
    if (video.paused || !sourceLoaded) {
      motion.energy *= Math.pow(0.08, dt);
      motion.brow *= Math.pow(0.08, dt);
      motion.mouth *= Math.pow(0.08, dt);
    }
    const weights = updateMixUiThrottled(ts);
    const tgt = targetPose(weights);
    const k = Math.min(1, dt * 12);
    for (const key of Object.keys(cur)) cur[key] += (tgt[key] - cur[key]) * k;
    drawClayHead();

    if (!liveMode && sourceLoaded) {
      syncScrubUi();
      if (rendering) {
        const capSec = Number(genBtn.dataset.capSec) || 4;
        const pct = clamp((video.currentTime / capSec) * 100, 0, 100);
        statusEl.textContent = `Rendering clay ${Math.round(pct)}%…`;
        progBar.style.width = `${pct}%`;
        if (!video.paused && (video.currentTime >= capSec - 0.02 || video.ended)) finishClayRecording();
      }
    }
    rafId = requestAnimationFrame(loop);
  }

  let lastMixUpdate = 0;
  function updateMixUiThrottled(ts) {
    if (ts - lastMixUpdate > 90) {
      lastMixUpdate = ts;
      return updateMixUi();
    }
    const raw = [
      ['joy', Math.max(0, padY)],
      ['sadness', Math.max(0, padX)],
      ['fear', Math.max(0, -padX)],
      ['anger', Math.max(0, -padY)],
    ];
    const total = raw.reduce((s, r) => s + r[1], 0) || 1;
    return { joy: raw[0][1] / total, sadness: raw[1][1] / total, fear: raw[2][1] / total, anger: raw[3][1] / total };
  }

  async function startClayRecording() {
    if (!sourceLoaded || !canCapture || rendering || liveMode) return;
    showErr('');
    rendering = true;
    abortRender = false;
    progWrap.style.display = '';
    progBar.style.width = '0%';
    statusEl.textContent = 'Rendering clay 0%…';
    syncGenerateBtn();

    const dur = Number(video.duration);
    const capSec = Number.isFinite(dur) && dur > 0 ? Math.min(dur, 60) : 4;
    genBtn.dataset.capSec = String(capSec);

    video.pause();
    try { video.currentTime = 0; } catch {}
    prevPixels = null;
    await new Promise(resolve => {
      const t = setTimeout(resolve, 600);
      const done = () => { clearTimeout(t); resolve(); };
      video.addEventListener('seeked', done, { once: true });
    });
    if (closed || abortRender) return;

    try {
      captureStream = clayCanvas.captureStream(24);
      const mime = pickRecorderMime();
      genRecorder = new MediaRecorder(captureStream, mime ? { mimeType: mime } : undefined);
    } catch (err) {
      toast(`MediaRecorder could not start: ${err.message || err}`, true, 5500);
      resetRenderUi();
      return;
    }

    const chunks = [];
    genRecorder.ondataavailable = ev => { if (ev.data && ev.data.size) chunks.push(ev.data); };
    genRecorder.onstop = () => { onClayRecorded(chunks); };

    const onEnded = () => finishClayRecording();
    video.addEventListener('ended', onEnded);
    genBtn.dataset.endedListener = '1';
    genBtn._onEnded = onEnded;

    try {
      drawClayHead();
      genRecorder.start(250);
      await video.play();
    } catch (err) {
      toast(`Could not play source for clay render: ${err.message || err}`, true, 5000);
      abortRender = true;
      rendering = false;
      if (genRecorder && genRecorder.state !== 'inactive') { try { genRecorder.stop(); } catch {} }
      if (captureStream) { captureStream.getTracks().forEach(t => { try { t.stop(); } catch {} }); captureStream = null; }
      resetRenderUi();
      return;
    }
    renderSafetyTimer = setTimeout(() => finishClayRecording(), capSec * 1000 + 1200);
  }

  function finishClayRecording() {
    if (!rendering) return;
    rendering = false;
    if (renderSafetyTimer) clearTimeout(renderSafetyTimer);
    renderSafetyTimer = null;
    if (genBtn._onEnded) {
      video.removeEventListener('ended', genBtn._onEnded);
      genBtn._onEnded = null;
    }
    try { video.pause(); } catch {}
    if (genRecorder && genRecorder.state !== 'inactive') {
      try { genRecorder.stop(); } catch {}
    } else {
      onClayRecorded([]);
    }
  }

  function resetRenderUi() {
    rendering = false;
    progWrap.style.display = 'none';
    statusEl.textContent = 'Performance ready — Generate to render clay puppet.';
    syncGenerateBtn();
  }

  async function onClayRecorded(chunks) {
    if (genBtn._onEnded) { video.removeEventListener('ended', genBtn._onEnded); genBtn._onEnded = null; }
    if (captureStream) { captureStream.getTracks().forEach(t => { try { t.stop(); } catch {} }); captureStream = null; }
    const capSec = Number(genBtn.dataset.capSec) || 4;
    const durMs = Math.max(200, Math.min(capSec * 1000, Math.round((video.currentTime || capSec) * 1000)));
    if (closed || abortRender) return;
    if (!chunks.length) {
      toast('Clay recording produced no frames — try a different browser', true, 5500);
      resetRenderUi();
      return;
    }
    try {
      const blob = new Blob(chunks, { type: genRecorder?.mimeType || 'video/webm' });
      if (blob.size > 64 * 1024 * 1024) throw new Error('Clay WebM exceeds 64 MB limit — record a shorter performance');
      statusEl.textContent = `Uploading clay WebM (${(blob.size / 1048576).toFixed(1)} MB)…`;
      genBtn.textContent = 'Uploading…';
      const b64 = await blobToB64(blob);
      if (closed || abortRender) return;
      const bodyPayload = {
        project_id: pid,
        scene_id: sceneId,
        canvas_id: canvasId,
        base_name: baseName || 'Emotion',
        take_idx: takeIdx,
        webm_base64: b64,
        duration_ms: Math.round(durMs),
        near_node_id: nearNodeId,
      };
      takeIdx += 1;
      const res = await jfetch('/api/v1/emotion/import', bodyPayload);
      if (closed) return;
      ov.close('generated');
      toast('Clay puppet rendering — video and first frame will appear on canvas');
      startMediaJobsWatcher({ projectId: pid, jobId: (res && res.job_id) || '' });
      window.dispatchEvent(new CustomEvent('flick:refresh-canvas'));
      if (typeof o.onDone === 'function') { try { o.onDone(res); } catch {} }
    } catch (err) {
      if (closed || abortRender) return;
      const msg = err.detail || err.message || 'Clay puppet import failed';
      showErr(msg);
      toast(msg, true, 6500);
      resetRenderUi();
    }
  }

  genBtn.addEventListener('click', startClayRecording);

  updateMixUi();
  drawClayHead();
  if (!canCapture) {
    statusEl.textContent = 'Browser does not support HTMLCanvasElement.captureStream / MediaRecorder — use desktop Chrome or Firefox.';
  }
  rafId = requestAnimationFrame(loop);

  return { close: (r) => ov.close(r || 'api'), isOpen: () => !closed };
}

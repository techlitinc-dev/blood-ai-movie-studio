import { api, esc, icon, toast, openModal, closeModal, mediaUrl, fmtDur, readFileAsB64 } from './api.js';
import { S } from './state.js';

let audioCtx = null;
let playSource = null;
let activeAudioEl = null;
let recStream = null;
let mediaRecorder = null;
let recChunks = [];
let recTimer = null;
let meterRaf = null;
let analyser = null;
let audioPanelState = null;

function ensureCtx() {
  if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
  return audioCtx;
}

function stopAllAudio() {
  if (playSource) { try { playSource.stop(); } catch {} playSource = null; }
  if (activeAudioEl) { activeAudioEl.pause(); activeAudioEl = null; }
}

async function loadSceneAudioData(sceneId) {
  const detail = await api(`/api/v1/scenes/${sceneId}`);
  const assets = await api(`/api/v1/projects/${S.projectId}/assets`).catch(() => []);
  const allLines = detail.lines || [];
  let lastSpk = '';
  for (const l of allLines) {
    if (l.kind === 'scene') { lastSpk = ''; continue; }
    if (l.kind === 'character') { lastSpk = l.speaker || l.text; continue; }
    if (!l.speaker && lastSpk && l.kind === 'dialogue') l.speaker = lastSpk;
  }
  const lines = allLines.filter(l => l.kind === 'dialogue' || l.audio_path);
  return { detail, scene: detail.scene, lines, assets, peaksCache: {} };
}

export async function renderAudioView() {
  const host = document.getElementById('view');
  const scenes = ((S.sceneTiles || []).map(t => t.row || t));
  if (!S.audioSceneId || !scenes.some(s => s.id === S.audioSceneId)) S.audioSceneId = S.activeSceneId || (scenes[0] && scenes[0].id) || '';
  host.innerHTML = `
    <div class="audio-shell">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:18px">
        <div><h2 class="section-title">Audio Studio — Dialogue & Voice Direction</h2><div class="section-sub" style="margin-bottom:0">Record live takes against a teleprompter, audition EQ voicings, or lay down scratch voices before final casting.</div></div>
        <div style="display:flex;gap:8px;align-items:center">
          <select class="sel" id="audio-scene-sel" style="min-width:280px">${scenes.map(s => `<option value="${esc(s.id)}" ${s.id === S.audioSceneId ? 'selected' : ''}>Sc ${s.scene_num} — ${esc(s.heading)}</option>`).join('')}</select>
          <button class="btn" id="audio-scratch-btn">${icon('audio', 14)} Generate scratch voices</button>
        </div>
      </div>
      <div class="audio-grid">
        <div id="audio-lines-list"></div>
        <div id="audio-main-panel"></div>
      </div>
    </div>`;
  document.getElementById('audio-scene-sel').onchange = async (e) => {
    S.audioSceneId = e.target.value;
    audioPanelState = null;
    await mountAudioInto(document.getElementById('audio-lines-list'), document.getElementById('audio-main-panel'), S.audioSceneId, '', renderAudioView);
  };
  document.getElementById('audio-scratch-btn').onclick = () => genScratchVoices(S.audioSceneId, () => renderAudioView());
  await mountAudioInto(document.getElementById('audio-lines-list'), document.getElementById('audio-main-panel'), S.audioSceneId, '', renderAudioView);
}

async function genScratchVoices(sceneId, after) {
  if (!sceneId) { toast('Choose a scene first', true); return; }
  try {
    const n = await api('/api/v1/audio/scratch-voices', 'POST', { project_id: S.projectId, scene_id: sceneId });
    toast(`Generated ${n || ''} scratch voice line(s) — press play on any line to audition`);
    if (after) after();
    if (window.__appActions) window.__appActions.refreshBundleThen();
  } catch (e) { toast(e.message, true, 5000); }
}

export async function openAudioStudio(lineId) {
  const sceneId = await findSceneForLine(lineId);
  openModal('Audio Studio — Line Recording & Teleprompter', `
    <div style="display:grid;grid-template-columns:290px 1fr;gap:18px" id="as-modal-root">
      <div id="as-lines"></div>
      <div id="as-main"></div>
    </div>
  `, `<button class="btn ghost" id="as-close">Close</button>`, 'xl');
  document.getElementById('as-close').onclick = () => { cleanupRecording(); stopAllAudio(); closeModal(); };
  window.__stopModalMedia = () => { cleanupRecording(); stopAllAudio(); };
  const data = await loadSceneAudioData(sceneId);
  const defaultLine = lineId || (data.lines.find(l => l.kind === 'dialogue') || {}).id || '';
  audioPanelState = null;
  await mountAudioInto(document.getElementById('as-lines'), document.getElementById('as-main'), sceneId, defaultLine, async () => {
    const fresh = await loadSceneAudioData(sceneId);
    await mountAudioInto(document.getElementById('as-lines'), document.getElementById('as-main'), sceneId, audioPanelState ? audioPanelState.curLineId : '', null);
  });
}

async function findSceneForLine(lineId) {
  if (!lineId) return S.activeSceneId || (S.sceneTiles[0] && S.sceneTiles[0].row.id);
  const scenes = S.sceneTiles.map(t => t.row || t);
  for (const s of scenes) {
    const d = await api(`/api/v1/scenes/${s.id}`);
    if ((d.lines || []).some(l => l.id === lineId)) { S.activeSceneId = s.id; return s.id; }
  }
  return S.activeSceneId;
}

function cleanupRecording() {
  if (mediaRecorder && mediaRecorder.state !== 'inactive') { try { mediaRecorder.stop(); } catch {} }
  if (recStream) { recStream.getTracks().forEach(t => t.stop()); recStream = null; }
  if (recTimer) { clearInterval(recTimer); recTimer = null; }
  if (meterRaf) { cancelAnimationFrame(meterRaf); meterRaf = null; }
}

async function mountAudioInto(listHost, mainHost, sceneId, preferredLineId, onRefresh) {
  const data = await loadSceneAudioData(sceneId);
  const curLineId = preferredLineId && data.lines.some(l => l.id === preferredLineId) ? preferredLineId : ((data.lines.find(l => l.kind === 'dialogue')) || data.lines[0] || {}).id || '';
  audioPanelState = { data, curLineId, peaks: [], eq: 'dry' };

  const charMap = {};
  (S.bundle.characters || []).forEach(c => { charMap[c.name.toUpperCase().split(' ')[0]] = c; });

  const drawList = () => {
    listHost.innerHTML = `
      <div style="font-size:11px;color:var(--text-2);margin-bottom:8px" class="mono">${data.scene.heading}</div>
      ${data.lines.map(l => `
        <div class="audio-line-card ${l.id === audioPanelState.curLineId ? 'active' : ''}" data-aline="${esc(l.id)}">
          <div style="display:flex;justify-content:space-between;font-size:10.5px"><span style="color:${l.kind === 'character' ? '#88c5ff' : l.kind === 'parenthetical' ? '#b6a8e8' : 'var(--gold)'}">${esc(l.speaker || (l.kind === 'dialogue' ? 'Dialogue' : l.kind.toUpperCase()))}</span><span class="mono muted">${l.audio_duration_ms ? (l.audio_duration_ms / 1000).toFixed(1) + 's' : 'no audio yet'}</span></div>
          <div class="serif" style="font-size:12.5px;color:var(--text-0);margin-top:4px;line-height:1.4">${l.kind === 'character' ? '' : esc(l.text.slice(0, 90))}</div>
          ${l.audio_path ? `<div class="badge green" style="margin-top:5px">♪ Audio take attached</div>` : ''}
        </div>`).join('') || '<div class="muted" style="font-size:12px">No dialogue or spoken lines in this scene yet.</div>'}
      <div class="muted" style="font-size:11px;margin-top:10px;line-height:1.5">Tip: Lines recorded on the script page also appear here. Only dialogue lines and lines with audio are shown.</div>`;
    listHost.querySelectorAll('[data-aline]').forEach(el => {
      el.onclick = () => { stopAllAudio(); audioPanelState.curLineId = el.dataset.aline; drawMain(); drawList(); };
    });
  };

  const drawWave = (peaks, progress = -1) => {
    const cv = document.getElementById('aw-canvas');
    if (!cv) return;
    const ctx = cv.getContext('2d');
    ctx.fillStyle = '#f4f2ed'; ctx.fillRect(0, 0, cv.width, cv.height);
    const n = (peaks || []).length || 80;
    const bw = cv.width / n;
    const maxP = Math.max(8, ...(peaks || [100]));
    for (let i = 0; i < n; i++) {
      const v = peaks && peaks[i] ? peaks[i] / maxP : 0.08 + ((i * 37) % 11) / 60;
      const h = Math.max(2, v * (cv.height - 12));
      ctx.fillStyle = progress >= 0 && i / n <= progress ? '#c98d2a' : '#3f6d72';
      ctx.fillRect(i * bw + 1, (cv.height - h) / 2, Math.max(1, bw - 2), h);
    }
  };

  const playWavWithEq = async (url, eqMode, onEnd) => {
    stopAllAudio();
    try {
      const ctx = ensureCtx();
      const buf = await fetch(mediaUrl(url)).then(r => r.arrayBuffer());
      const ab = await ctx.decodeAudioData(buf.slice(0));
      const src = ctx.createBufferSource();
      src.buffer = ab;
      const filt = ctx.createBiquadFilter();
      const gain = ctx.createGain();
      if (eqMode === 'radio') { filt.type = 'bandpass'; filt.frequency.value = 1700; filt.Q.value = 1.6; gain.gain.value = 1.4; }
      else if (eqMode === 'phone') { filt.type = 'highpass'; filt.frequency.value = 420; gain.gain.value = 1.2; }
      else if (eqMode === 'muffled') { filt.type = 'lowpass'; filt.frequency.value = 650; gain.gain.value = 1.3; }
      else { filt.type = 'allpass'; filt.frequency.value = 1000; }
      src.connect(filt); filt.connect(gain); gain.connect(ctx.destination);
      src.start(0);
      playSource = src;
      src.onended = () => { playSource = null; onEnd && onEnd(); };
    } catch (e) {
      // Fallback HTMLAudio
      const a = new Audio(mediaUrl(url));
      a.play(); activeAudioEl = a;
      a.onended = () => { activeAudioEl = null; onEnd && onEnd(); };
    }
  };

  const drawMain = async () => {
    const line = data.lines.find(l => l.id === audioPanelState.curLineId);
    if (!line) { mainHost.innerHTML = `<div class="empty-state"><div class="empty-title">No dialogue selected</div><div class="muted">Pick a line on the left or generate scratch voices.</div></div>`; return; }
    const dlgLines = data.lines.filter(l => l.kind === 'dialogue');
    const curIdx = dlgLines.findIndex(l => l.id === line.id);
    const prevT = curIdx > 0 ? dlgLines[curIdx - 1].text : '—';
    const nextT = curIdx >= 0 && curIdx < dlgLines.length - 1 ? dlgLines[curIdx + 1].text : '—';
    const spk = line.speaker || 'NARRATION';
    const chObj = charMap[spk.toUpperCase().split(' ')[0]];

    mainHost.innerHTML = `
      <div style="background:var(--bg-1);border:1px solid var(--line);border-radius:14px;padding:18px">
        <div class="tp-stage">
          <div class="tp-prev">${esc(prevT)}</div>
          <div class="tp-main">${esc(line.text || (line.kind === 'character' ? '(Character cue — record performance)' : line.text))}</div>
          <div class="tp-next">${esc(nextT)}</div>
          <div style="font-size:11px;color:var(--gold);font-weight:600;letter-spacing:.12em;margin-top:6px">${esc(spk)}${chObj && chObj.voice_name ? ' · ' + esc(chObj.voice_name) : ''}</div>
        </div>
        <div class="wave-box">
          <div style="display:flex;justify-content:space-between;align-items:center;font-size:11px;margin-bottom:6px">
            <span class="muted" id="aw-status">${line.audio_path ? `Attached take · ${(line.audio_duration_ms / 1000).toFixed(2)}s` : 'No audio recorded yet'}</span>
            <span class="mono muted" id="aw-timer">00.0s</span>
          </div>
          <canvas id="aw-canvas" width="900" height="86" style="width:100%;height:86px;border-radius:8px;display:block"></canvas>
        </div>
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
          <button class="btn sm" id="aw-play" ${!line.audio_path ? 'disabled' : ''}>${icon('play', 13)} Play take</button>
          <select class="sel" id="aw-eq" style="width:135px;padding:5px 8px;font-size:11px">
            ${[['dry', 'Dry close mic'], ['radio', 'Vintage radio'], ['phone', 'Telephone'], ['muffled', 'Behind door / wall']].map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select>
          <div style="width:1px;height:22px;background:var(--line);margin:0 4px"></div>
          <button class="btn sm mic-btn" id="aw-rec">${icon('mic', 14)} Record take</button>
          <button class="btn sm ghost" id="aw-countin">3-2-1 Count-in rec</button>
          <label class="btn sm ghost" style="cursor:pointer">Import audio<input type="file" id="aw-file" accept="audio/*" style="display:none"></label>
          <div style="flex:1"></div>
          <label style="font-size:11px;color:var(--text-2);display:flex;gap:5px;align-items:center"><input type="checkbox" id="aw-auto-next" checked> Auto-advance</label>
        </div>
        <div class="muted" style="font-size:11px;margin-top:10px">Audio converts to 48 kHz mono WAV via ffmpeg. Each line's speech estimate updates script timing and shot minimum durations automatically.</div>
      </div>`;

    const eqSel = document.getElementById('aw-eq');
    eqSel.value = audioPanelState.eq;
    eqSel.onchange = () => { audioPanelState.eq = eqSel.value; };

    // Load peaks if audio exists
    if (line.audio_path) {
      const t = data.assets.find(x => x.asset_path === line.audio_path) || data.assets.find(x => x.thumb_path === line.audio_path);
      if (t) {
        try {
          const ar = await api(`/api/v1/audio/${t.id}`);
          if (audioPanelState.curLineId === line.id && ar.peaks) audioPanelState.peaks = ar.peaks.map(p => Number(p));
        } catch {}
      }
    }
    drawWave(audioPanelState.peaks || []);

    document.getElementById('aw-play').onclick = () => {
      if (playSource || activeAudioEl) { stopAllAudio(); return; }
      playWavWithEq(line.audio_path, eqSel.value, () => drawWave(audioPanelState.peaks || []));
    };

    const uploadBlob = async (blob, ext) => {
      const b64 = await new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result).split(',')[1]);
        r.onerror = reject;
        r.readAsDataURL(blob);
      });
      const res = await api('/api/v1/audio/upload', 'POST', {
        project_id: S.projectId, filename: `rec.${ext}`, data_b64: b64,
        line_id: line.id, scene_id: sceneId, character_name: spk,
      });
      audioPanelState.peaks = (res.peaks || []).map(Number);
      toast(`Recorded ${(res.take.duration_ms / 1000).toFixed(1)}s take`);
      line.audio_path = res.take.asset_path;
      line.audio_duration_ms = res.take.duration_ms;
      if (onRefresh && document.getElementById('aw-auto-next') && document.getElementById('aw-auto-next').checked) {
        const nextDlg = dlgLines.find(l => dlgLines.indexOf(l) > dlgLines.findIndex(x => x.id === line.id));
        if (nextDlg) audioPanelState.curLineId = nextDlg.id;
      }
      drawList();
      drawMain();
    };

    document.getElementById('aw-file').onchange = async (e) => {
      const f = e.target.files[0];
      if (!f) return;
      try { await uploadBlob(f, f.name.split('.').pop() || 'wav'); } catch (err) { toast(err.message, true, 5000); }
    };

    const startRecording = async () => {
      try {
        recStream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false } });
      } catch (err) { toast('Microphone permission denied: ' + err.message, true, 5000); return; }
      const ac = ensureCtx();
      const srcNode = ac.createMediaStreamSource(recStream);
      analyser = ac.createAnalyser();
      analyser.fftSize = 256;
      srcNode.connect(analyser);
      recChunks = [];
      mediaRecorder = new MediaRecorder(recStream);
      mediaRecorder.ondataavailable = ev => { if (ev.data && ev.data.size) recChunks.push(ev.data); };
      mediaRecorder.onstop = async () => {
        if (recStream) { recStream.getTracks().forEach(t => t.stop()); recStream = null; }
        if (meterRaf) { cancelAnimationFrame(meterRaf); meterRaf = null; }
        const blob = new Blob(recChunks, { type: mediaRecorder.mimeType || 'audio/webm' });
        try { await uploadBlob(blob, 'webm'); } catch (err) { toast(err.message, true, 6000); }
      };
      mediaRecorder.start(200);
      const t0 = performance.now();
      const timerEl = document.getElementById('aw-timer');
      const btn = document.getElementById('aw-rec');
      if (btn) { btn.classList.add('rec'); btn.innerHTML = `${icon('pause', 14)} Stop recording`; }
      const st = document.getElementById('aw-status'); if (st) st.textContent = '● Recording — speak now (click Stop when done)';
      const meterLoop = () => {
        const buf = new Uint8Array(analyser.fftSize);
        analyser.getByteTimeDomainData(buf);
        let peak = 0;
        for (const v of buf) peak = Math.max(peak, Math.abs(v - 128));
        const cv = document.getElementById('aw-canvas');
        if (cv) {
          const ctx = cv.getContext('2d');
          ctx.fillStyle = '#f4f2ed'; ctx.fillRect(0, 0, cv.width, cv.height);
          ctx.strokeStyle = peak > 95 ? '#c93838' : '#c98d2a'; ctx.lineWidth = 2; ctx.beginPath();
          for (let i = 0; i < buf.length; i++) {
            const x = (i / buf.length) * cv.width;
            const y = cv.height / 2 + ((buf[i] - 128) / 128) * (cv.height * 0.44);
            if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
          }
          ctx.stroke();
        }
        if (timerEl) timerEl.textContent = ((performance.now() - t0) / 1000).toFixed(1) + 's';
        meterRaf = requestAnimationFrame(meterLoop);
      };
      meterLoop();
      recTimer = setTimeout(() => {}, 1000);
      const stopRec = () => {
        clearInterval(recTimer);
        if (mediaRecorder && mediaRecorder.state !== 'inactive') mediaRecorder.stop();
        const b2 = document.getElementById('aw-rec');
        if (b2) { b2.classList.remove('rec'); b2.innerHTML = `${icon('mic', 14)} Record take`; }
        const st2 = document.getElementById('aw-status'); if (st2) st2.textContent = 'Encoding WAV via ffmpeg…';
      };
      btn.onclick = stopRec;
      const ci = document.getElementById('aw-countin'); if (ci) ci.onclick = stopRec;
    };

    document.getElementById('aw-rec').onclick = startRecording;
    document.getElementById('aw-countin').onclick = async () => {
      try {
        const ac = ensureCtx();
        for (let i = 3; i >= 1; i--) {
          const st = document.getElementById('aw-status');
          if (st) st.textContent = `Count-in: ${i}…`;
          const osc = ac.createOscillator(), g = ac.createGain();
          osc.frequency.value = i === 1 ? 1200 : 800; g.gain.value = 0.08;
          osc.connect(g); g.connect(ac.destination); osc.start(); osc.stop(ac.currentTime + 0.12);
          await new Promise(r => setTimeout(r, 650));
        }
      } catch {}
      startRecording();
    };
  };

  drawList();
  await drawMain();
}

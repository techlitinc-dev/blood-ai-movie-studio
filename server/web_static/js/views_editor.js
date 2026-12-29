import { api, esc, icon, toast, openModal, closeModal, mediaUrl, fmtTimecode, fmtDur } from './api.js';
import { S } from './state.js';

let tlRaf = null;
let tlLastTick = 0;
let activeTlAudio = new Map();
const clipImgs = new Map();
let scope = 'scene';
let scopeId = '';
let useSketches = true;

function defaultKey() {
  scopeId = scope === 'scene' ? (S.activeSceneId || '') : scope === 'act' ? (S.activeActFilter || (S.bundle.acts[0] && S.bundle.acts[0].row.id) || '') : S.projectId;
  return `${scope}:${scopeId}`;
}

export async function loadTimeline(key) {
  S.timelineKey = key || S.timelineKey || defaultKey();
  const res = await api(`/api/v1/timeline?key=${encodeURIComponent(S.timelineKey)}`);
  S.timeline = res;
  S.timeline.clips = (res.clips || []).map(c => ({ ...c, start_ms: Number(c.start_ms), duration_ms: Number(c.duration_ms), source_in_ms: Number(c.source_in_ms) }));
  S.tlDuration = S.timeline.clips.reduce((m, c) => Math.max(m, c.start_ms + c.duration_ms), 20000);
  return S.timeline;
}

export async function renderEditorView() {
  const host = document.getElementById('view');
  if (!S.timelineKey || S.editorScope !== scope) {
    scopeId = '';
    S.timelineKey = defaultKey();
    S.editorScope = scope;
    S.tlPlayhead = 0;
  }
  const scenes = (S.sceneTiles || []).map(t => t.row || t);
  host.innerHTML = `
    <div class="ed-shell">
      <div class="ed-top">
        <div class="ed-preview-wrap">
          <div class="ed-monitor"><canvas id="ed-preview-canvas" width="1280" height="536"></canvas></div>
          <div class="ed-transport">
            <button class="btn primary sm" id="tl-play-btn">${icon('play', 14)} Play</button>
            <button class="btn ghost sm" id="tl-stop-btn">Stop</button>
            <span class="mono" id="tl-tc-label" style="color:var(--gold);font-size:14px;margin-left:8px">00:00:00:00</span>
            <span class="mono muted" style="font-size:11px" id="tl-total-label"></span>
            <div style="flex:1"></div>
            <span class="muted" style="font-size:11px">${scenes.find(s => s.id === S.activeSceneId) ? 'Sc ' + scenes.find(s => s.id === S.activeSceneId).scene_num : ''}</span>
          </div>
        </div>
        <div class="ed-inspector" id="tl-inspector"></div>
      </div>
      <div class="ed-timeline-zone">
        <div class="ed-tl-toolbar">
          <span class="chip gold">Timeline</span>
          <div class="seg-control" id="tl-scope-seg">
            ${[['scene', 'Scene'], ['act', 'Act'], ['project', 'Film']].map(([v, l]) => `<button class="seg-btn ${scope === v ? 'active' : ''}" data-tlscope="${v}">${l}</button>`).join('')}
          </div>
          <select class="scope-select" id="tl-scope-sub">
            ${scope === 'scene' ? scenes.map(s => `<option value="${esc(s.id)}" ${s.id === (scopeId || S.activeSceneId) ? 'selected' : ''}>Sc ${s.scene_num} — ${esc(s.heading.slice(0, 34))}</option>`).join('') : scope === 'act' ? S.bundle.acts.map(a => `<option value="${esc(a.row.id)}" ${a.row.id === scopeId ? 'selected' : ''}>${esc(a.row.title)}</option>`).join('') : `<option value="${esc(S.projectId)}">${esc(S.bundle.project.name)}</option>`}
          </select>
          <label style="font-size:11px;color:var(--text-2);display:flex;gap:4px;align-items:center"><input type="checkbox" id="tl-use-sketch" ${useSketches ? 'checked' : ''}> Include sketches</label>
          <button class="btn sm primary" id="tl-auto-edit">${icon('spark', 12)} Auto edit</button>
          <div style="width:1px;height:20px;background:var(--line);margin:0 4px"></div>
          <button class="btn ghost sm" id="tl-split-btn">Split at playhead</button>
          <button class="btn ghost sm" id="tl-pack-btn">Pack gaps</button>
          <button class="btn ghost sm" id="tl-title-btn">+ Title card</button>
          <button class="btn ghost sm danger" id="tl-del-btn">Delete clip</button>
          <div style="flex:1"></div>
          <button class="btn primary sm" id="tl-export-open">${icon('export', 13)} Export MP4</button>
        </div>
        <div class="ed-tl-scroll" id="tl-scroll">
          <div class="ed-tl-inner" id="tl-inner">
            <div class="ed-ruler" id="tl-ruler" style="width:100%"></div>
            <div id="tl-tracks"></div>
          </div>
        </div>
      </div>
    </div>`;

  if (S.tlPlayhead > 0) { /* keep */ } else S.tlPlayhead = 0;
  await loadTimeline(S.timelineKey);
  S.exports = await api(`/api/v1/projects/${S.projectId}/exports`).catch(() => []);

  document.querySelectorAll('[data-tlscope]').forEach(b => {
    b.onclick = async () => {
      scope = b.dataset.tlscope; scopeId = ''; S.timelineKey = defaultKey(); S.tlPlayhead = 0; S.editorScope = scope;
      renderEditorView();
    };
  });
  document.getElementById('tl-scope-sub').onchange = async (e) => {
    scopeId = e.target.value;
    S.timelineKey = `${scope}:${scopeId}`;
    S.tlPlayhead = 0;
    await loadTimeline(S.timelineKey);
    drawTracks(); renderTlInspector(); drawPreviewFrame();
  };
  document.getElementById('tl-use-sketch').onchange = e => { useSketches = e.target.checked; };
  document.getElementById('tl-auto-edit').onclick = () => autoEditTimeline();
  document.getElementById('tl-split-btn').onclick = splitAtPlayhead;
  document.getElementById('tl-pack-btn').onclick = packGaps;
  document.getElementById('tl-title-btn').onclick = addTitleClip;
  document.getElementById('tl-del-btn').onclick = deleteSelectedClip;
  document.getElementById('tl-export-open').onclick = openExportModal;
  document.getElementById('tl-play-btn').onclick = togglePlay;
  document.getElementById('tl-stop-btn').onclick = () => { stopTimelinePlayback(); S.tlPlayhead = 0; drawTracks(); drawPreviewFrame(); };

  document.getElementById('tl-ruler').onmousedown = (e) => {
    stopTimelinePlayback();
    seekFromEvent(e);
    const mm = (ev) => seekFromEvent(ev);
    const mu = () => { window.removeEventListener('mousemove', mm); window.removeEventListener('mouseup', mu); };
    window.addEventListener('mousemove', mm); window.addEventListener('mouseup', mu);
  };

  drawTracks();
  renderTlInspector();
  drawPreviewFrame();
}

function seekFromEvent(e) {
  const ruler = document.getElementById('tl-ruler');
  if (!ruler) return;
  const r = ruler.getBoundingClientRect();
  const x = e.clientX - r.left + document.getElementById('tl-scroll').scrollLeft;
  S.tlPlayhead = Math.max(0, Math.min(S.tlDuration, Math.round(x / S.tlZoom)));
  drawTracks(); drawPreviewFrame();
}

export async function autoEditTimeline(customScopeId) {
  const sc = scope;
  const sid = customScopeId || (sc === 'scene' ? (S.activeSceneId || scopeId) : sc === 'act' ? (scopeId || S.activeActFilter) : S.projectId);
  const key = `${sc}:${sid}`;
  scopeId = sid; S.timelineKey = key;
  try {
    await api('/api/v1/timeline/auto-edit', 'POST', { project_id: S.projectId, timeline_key: key, scope: sc, scope_id: sid, use_sketches: useSketches });
    S.tlPlayhead = 0;
    await loadTimeline(key);
    if (S.tab === 'editor') { drawTracks(); renderTlInspector(); drawPreviewFrame(); }
    toast(`Auto edit assembled — ${(S.timeline.clips || []).length} clips`);
  } catch (e) { toast(e.message, true, 5000); }
}

export async function autoEditCurrentScene() {
  scope = 'scene'; scopeId = S.activeSceneId; S.timelineKey = `scene:${scopeId}`;
  await api('/api/v1/timeline/auto-edit', 'POST', { project_id: S.projectId, timeline_key: S.timelineKey, scope: 'scene', scope_id: scopeId, use_sketches: true });
  S.tab = 'editor';
  S.tlPlayhead = 0;
  if (window.__appActions) window.__appActions.switchTab('editor');
}

function clipToOp(c, extra = {}) {
  return { op: 'update', id: c.id, track: c.track, start_ms: Math.round(c.start_ms), duration_ms: Math.round(c.duration_ms), source_in_ms: Math.max(0, Math.round(c.source_in_ms)), volume: c.volume, title: c.title, asset_path: c.asset_path, kind: c.kind, shot_id: c.shot_id, scale_from: c.scale_from, scale_to: c.scale_to, ...extra };
}

async function sendOps(ops) {
  const res = await api('/api/v1/timeline/ops', 'POST', { timeline_key: S.timelineKey, ops });
  S.timeline = res;
  S.timeline.clips = (res.clips || []).map(c => ({ ...c, start_ms: Number(c.start_ms), duration_ms: Number(c.duration_ms), source_in_ms: Number(c.source_in_ms) }));
  S.tlDuration = Math.max(10000, S.timeline.clips.reduce((m, c) => Math.max(m, c.start_ms + c.duration_ms), 0));
  drawTracks(); renderTlInspector(); drawPreviewFrame();
}

function drawTracks() {
  const tracksEl = document.getElementById('tl-tracks');
  if (!tracksEl || !S.timeline) return;
  const z = S.tlZoom;
  const dur = Math.max(10000, S.tlDuration + 5000);
  const width = Math.max(document.getElementById('tl-scroll').clientWidth, dur * z + 400);
  document.getElementById('tl-inner').style.width = width + 'px';
  document.getElementById('tl-ruler').style.width = width + 'px';

  // Ruler ticks
  let rulerHtml = '';
  for (let ms = 0; ms < dur; ms += 1000) {
    const major = ms % 5000 === 0;
    rulerHtml += `<div style="position:absolute;left:${ms * z}px;top:0;bottom:0;border-left:1px solid rgba(20,20,20,${major ? '0.18' : '0.07'});padding-left:4px;font-size:9px;color:${major ? '#6a6e77' : 'transparent'};padding-top:5px" class="mono">${fmtTimecode(ms)}</div>`;
  }
  document.getElementById('tl-ruler').innerHTML = rulerHtml;

  const tracks = [['main', 'MAIN · Picture'], ['title', 'TITLE'], ['dialogue', 'DIALOGUE'], ['music', 'MUSIC']];
  tracksEl.innerHTML = tracks.map(([tk, label]) => {
    const clips = (S.timeline.clips || []).filter(c => c.track === tk);
    return `<div class="timeline-track" data-track="${tk}" style="min-height:${tk === 'main' ? 66 : 50}px">
      <div style="position:sticky;left:0;width:0;z-index:4"><div style="position:absolute;left:6px;top:4px;font-size:9px;color:var(--text-2);pointer-events:none;white-space:nowrap;background:rgba(255,255,255,0.94);color:#3c3f46;padding:1px 5px;border-radius:4px">${label}</div></div>
      ${clips.map(c => {
        const x = c.start_ms * z, w = Math.max(4, c.duration_ms * z);
        const sel = S.tlSelectedClip === c.id;
        const isVid = c.kind === 'video' || (c.asset_path || '').endsWith('.mp4');
        const bg = tk === 'main' ? (isVid ? 'linear-gradient(135deg,#e3f2ec,#d3ebe1)' : 'linear-gradient(135deg,#fbf0d8,#f3e3bf)') : tk === 'title' ? 'linear-gradient(135deg,#eee8fa,#e3daf6)' : 'linear-gradient(135deg,#e0f3f4,#d1ebee)';
        return `<div class="tl-clip ${tk === 'main' ? 'main' : 'audio'} trim-l trim-r ${sel ? 'selected' : ''}" data-clip="${esc(c.id)}" style="position:absolute;left:${x}px;width:${w}px;top:${tk === 'main' ? 18 : 4}px;height:${tk === 'main' ? 44 : 42}px;background:${bg};border-color:${sel ? 'var(--gold)' : undefined};box-shadow:${sel ? '0 0 0 1px var(--gold)' : 'none'};cursor:grab">
          <div class="ed-clip-label">${esc(c.title || (c.kind === 'title' ? 'Title' : 'Shot clip'))}</div>
          <div class="ed-clip-meta">${fmtDur(c.duration_ms)}${c.scale_to !== c.scale_from ? ' · zoom' : ''}</div>
        </div>`;
      }).join('')}
    </div>`;
  }).join('') + `<div class="tl-playhead" style="left:${S.tlPlayhead * z}px"></div>`;
  document.getElementById('tl-tc-label').textContent = fmtTimecode(S.tlPlayhead);
  document.getElementById('tl-total-label').textContent = `of ${fmtTimecode(S.tlDuration)}`;

  tracksEl.querySelectorAll('.tl-clip').forEach(el => {
    el.addEventListener('mousedown', (e) => {
      e.stopPropagation();
      const cid = el.dataset.clip;
      S.tlSelectedClip = cid;
      const c = S.timeline.clips.find(x => x.id === cid);
      if (!c) return;
      renderTlInspector();
      drawTracks();
      const startX = e.clientX;
      const orig = { start_ms: c.start_ms, duration_ms: c.duration_ms, source_in_ms: c.source_in_ms };
      const isLeft = e.target.classList.contains('trim-l') && e.offsetX < 10 || (e.clientX - el.getBoundingClientRect().left < 7);
      const isRight = el.getBoundingClientRect().right - e.clientX < 7;
      const mode = isRight ? 'trimR' : isLeft ? 'trimL' : 'move';
      const mm = (ev) => {
        const dms = Math.round((ev.clientX - startX) / S.tlZoom / 100) * 100;
        if (mode === 'move') c.start_ms = Math.max(0, orig.start_ms + dms);
        else if (mode === 'trimR') c.duration_ms = Math.max(500, orig.duration_ms + dms);
        else if (mode === 'trimL') { const nd = Math.max(500, orig.duration_ms - dms); c.source_in_ms = Math.max(0, orig.source_in_ms + (orig.duration_ms - nd)); c.duration_ms = nd; c.start_ms = orig.start_ms + (orig.duration_ms - nd); }
        c._dirty = true;
        drawTracks();
        drawPreviewFrame();
      };
      const mu = async () => {
        window.removeEventListener('mousemove', mm); window.removeEventListener('mouseup', mu);
        if (c._dirty) { delete c._dirty; try { await sendOps([clipToOp(c)]); } catch (err) { toast(err.message, true); } }
      };
      window.addEventListener('mousemove', mm); window.addEventListener('mouseup', mu);
    });
    el.addEventListener('dblclick', () => { S.tlPlayhead = S.timeline.clips.find(x => x.id === cidSafe(el)).start_ms; drawPreviewFrame(); });
  });
}
function cidSafe(el) { return el.dataset.clip; }

function renderTlInspector() {
  const box = document.getElementById('tl-inspector');
  if (!box || !S.timeline) return;
  const c = (S.timeline.clips || []).find(x => x.id === S.tlSelectedClip);
  if (!c) {
    box.innerHTML = `
      <div class="muted" style="font-size:10.5px;text-transform:uppercase;letter-spacing:.12em">Program Monitor & Cuts</div>
      <h3 style="margin:8px 0 6px;font-size:16px">Timeline Inspector</h3>
      <div class="muted" style="font-size:12px;line-height:1.55">Click a clip to trim, retime or apply a slow push-in. Drag clips on Main to reorder cuts; drag edges to trim.</div>
      <div class="field-label" style="margin-top:18px">Recent exports</div>
      ${(S.exports || []).slice(0, 6).map(e => `<div style="border:1px solid var(--line);border-radius:8px;padding:8px 10px;margin-bottom:6px;background:var(--bg-2)">
        <div style="display:flex;justify-content:space-between;font-size:11.5px"><b>${esc(e.label || 'Export')}</b><span class="badge ${e.status === 'succeeded' ? 'green' : e.status === 'failed' ? 'gold' : ''}">${esc(e.status)}</span></div>
        <div class="muted" style="font-size:10px;margin-top:3px">${e.progress || 0}% · ${esc(e.resolution || '1080p')}</div>
        ${e.status === 'succeeded' && e.video_path ? `<div style="display:flex;gap:8px;margin-top:5px"><a href="${esc(e.video_path)}" download class="chip teal" style="font-size:10px;padding:2px 7px">MP4</a><a href="${esc(e.video_path.replace('.mp4', '_shots.csv'))}" class="chip" style="font-size:10px;padding:2px 7px">CSV</a><a href="${esc(e.video_path.replace('.mp4', '.edl'))}" class="chip" style="font-size:10px;padding:2px 7px">EDL</a></div>` : ''}
      </div>`).join('') || '<div class="muted" style="font-size:11px">No exports yet.</div>'}`;
    return;
  }
  box.innerHTML = `
    <div class="muted" style="font-size:10.5px;text-transform:uppercase;letter-spacing:.12em">Selected Clip</div>
    <h3 style="margin:6px 0 10px;font-size:15px">${esc(c.title || c.kind)}</h3>
    <label class="field-label">Start (s)</label><input type="number" step="0.1" class="inp" id="ci-start" value="${(c.start_ms / 1000).toFixed(2)}" style="width:100%">
    <label class="field-label">Duration (s)</label><input type="number" step="0.1" class="inp" id="ci-dur" value="${(c.duration_ms / 1000).toFixed(2)}" style="width:100%">
    <label class="field-label">Title / label</label><input class="inp" id="ci-title" value="${esc(c.title)}" style="width:100%">
    <label class="field-label">Scale motion from → to</label>
    <div style="display:flex;gap:6px"><input type="number" step="0.02" class="inp" id="ci-sfrom" value="${c.scale_from}" style="width:50%"><input type="number" step="0.02" class="inp" id="ci-sto" value="${c.scale_to}" style="width:50%"></div>
    <label class="field-label">Audio volume</label><input type="range" id="ci-vol" min="0" max="2" step="0.05" value="${c.volume}" style="width:100%">
    <div style="display:flex;gap:6px;margin-top:14px"><button class="btn primary sm" id="ci-save">Apply</button><button class="btn sm" id="ci-anim-push">Slow push-in</button></div>`;
  document.getElementById('ci-save').onclick = async () => {
    await sendOps([clipToOp(c, {
      start_ms: Math.round(parseFloat(document.getElementById('ci-start').value) * 1000),
      duration_ms: Math.max(500, Math.round(parseFloat(document.getElementById('ci-dur').value) * 1000)),
      title: document.getElementById('ci-title').value,
      scale_from: parseFloat(document.getElementById('ci-sfrom').value),
      scale_to: parseFloat(document.getElementById('ci-sto').value),
      volume: parseFloat(document.getElementById('ci-vol').value),
    })]);
    toast('Clip updated');
  };
  document.getElementById('ci-anim-push').onclick = () => { document.getElementById('ci-sfrom').value = '1.0'; document.getElementById('ci-sto').value = '1.09'; };
}

async function splitAtPlayhead() {
  const c = (S.timeline.clips || []).find(x => x.track === 'main' && S.tlPlayhead > x.start_ms + 200 && S.tlPlayhead < x.start_ms + x.duration_ms - 200);
  if (!c) { toast('Move playhead inside a Main clip to split', true); return; }
  await sendOps([{ op: 'split', id: c.id, at_ms: Math.round(S.tlPlayhead) }]);
  toast('Clip split at playhead');
}

async function packGaps() {
  const mainClips = (S.timeline.clips || []).filter(c => c.track === 'main').sort((a, b) => a.start_ms - b.start_ms);
  const ops = [];
  let cursor = 0;
  mainClips.forEach(c => { ops.push(clipToOp(c, { start_ms: cursor })); cursor += c.duration_ms; });
  await sendOps(ops);
  toast('Gaps packed');
}

async function addTitleClip() {
  openModal('Add title card', `<input class="inp" id="title-txt" style="width:100%" value="${esc(S.bundle.project.name)}">`, `<button class="btn primary" id="title-add-ok">Insert at playhead</button>`);
  document.getElementById('title-add-ok').onclick = async () => {
    const title = document.getElementById('title-txt').value || 'Title';
    closeModal();
    await sendOps([{ op: 'add', track: 'title', kind: 'title', title, asset_path: '', start_ms: Math.round(S.tlPlayhead), duration_ms: 3500, scale_from: 1, scale_to: 1, volume: 1 }]);
    toast('Title card added');
  };
}

async function deleteSelectedClip() {
  if (!S.tlSelectedClip) { toast('Select a clip first', true); return; }
  await sendOps([{ op: 'delete', id: S.tlSelectedClip }]);
  S.tlSelectedClip = null;
}

function getClipImg(url) {
  if (!url) return null;
  if (!clipImgs.has(url)) {
    const im = new Image(); im.src = url;
    im.onload = () => { if (!S.tlPlaying) drawPreviewFrame(); };
    clipImgs.set(url, im);
  }
  return clipImgs.get(url);
}

function drawPreviewFrame() {
  const cv = document.getElementById('ed-preview-canvas');
  if (!cv || !S.timeline) return;
  const ctx = cv.getContext('2d');
  ctx.fillStyle = '#050608'; ctx.fillRect(0, 0, cv.width, cv.height);
  const t = S.tlPlayhead;
  const main = (S.timeline.clips || []).filter(c => c.track === 'main').find(c => t >= c.start_ms && t < c.start_ms + c.duration_ms);
  if (main) {
    const prog = Math.max(0, Math.min(1, (t - main.start_ms) / Math.max(1, main.duration_ms)));
    const scale = (main.scale_from || 1) + ((main.scale_to || main.scale_from || 1) - (main.scale_from || 1)) * prog;
    const isV = main.kind === 'video' || (main.asset_path || '').endsWith('.mp4');
    if (isV) {
      let vid = activeTlAudio.get('vid_' + main.id);
      if (!vid) {
        vid = document.createElement('video');
        vid.src = mediaUrl(main.asset_path); vid.muted = true; vid.preload = 'auto';
        activeTlAudio.set('vid_' + main.id, vid);
      }
      const targetTime = Math.max(0, (main.source_in_ms + (t - main.start_ms)) / 1000);
      if (Math.abs(vid.currentTime - targetTime) > 0.18) { try { vid.currentTime = targetTime; } catch {} }
      const drawV = () => {
        if (vid.readyState >= 2) drawVideoCover(ctx, vid, cv.width, cv.height, scale);
        else drawPlaceholder(ctx, cv, main);
      };
      drawV();
    } else {
      const im = getClipImg(mediaUrl(main.asset_path));
      if (im && im.complete && im.naturalWidth) drawImgCover(ctx, im, cv.width, cv.height, scale);
      else drawPlaceholder(ctx, cv, main);
    }
  } else {
    ctx.fillStyle = '#8e97a8'; ctx.font = '20px Inter, sans-serif';
    ctx.fillText('Black — between cuts', 40, cv.height / 2);
  }
  const titles = (S.timeline.clips || []).filter(c => c.track === 'title' && t >= c.start_ms && t < c.start_ms + c.duration_ms);
  titles.forEach(tc => {
    ctx.save();
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = '600 56px Georgia, serif';
    ctx.shadowColor = 'rgba(0,0,0,0.8)'; ctx.shadowBlur = 22;
    ctx.fillStyle = '#f7edd8';
    ctx.fillText(tc.title || '', cv.width / 2, cv.height / 2);
    ctx.restore();
  });
  if (!main) {
    // Show nearest image faintly
    const next = (S.timeline.clips || []).filter(c => c.track === 'main' && c.start_ms >= t).sort((a, b) => a.start_ms - b.start_ms)[0];
    if (next && !next.asset_path.endsWith('.mp4')) {
      const im = getClipImg(mediaUrl(next.asset_path));
      if (im && im.complete && im.naturalWidth) { ctx.globalAlpha = 0.22; drawImgCover(ctx, im, cv.width, cv.height, 1); ctx.globalAlpha = 1; }
    }
  }
}

function drawImgCover(ctx, im, W, H, scale) {
  const ir = im.naturalWidth / im.naturalHeight, cr = W / H;
  let dw = W, dh = H;
  if (ir > cr) dw = H * ir; else dh = W / ir;
  dw *= scale; dh *= scale;
  ctx.drawImage(im, (W - dw) / 2, (H - dh) / 2, dw, dh);
}
function drawVideoCover(ctx, vid, W, H, scale) {
  const ir = (vid.videoWidth || 1280) / (vid.videoHeight || 536), cr = W / H;
  let dw = W, dh = H;
  if (ir > cr) dw = H * ir; else dh = W / ir;
  dw *= scale; dh *= scale;
  ctx.drawImage(vid, (W - dw) / 2, (H - dh) / 2, dw, dh);
}
function drawPlaceholder(ctx, cv, c) {
  ctx.fillStyle = '#151c28'; ctx.fillRect(0, 0, cv.width, cv.height);
  ctx.fillStyle = '#e2b35e'; ctx.font = '24px sans-serif';
  ctx.fillText(c.title || 'Loading frame…', 40, cv.height / 2);
}

function togglePlay() {
  if (S.tlPlaying) { stopTimelinePlayback(); return; }
  S.tlPlaying = true;
  tlLastTick = performance.now();
  document.getElementById('tl-play-btn').innerHTML = `${icon('pause', 14)} Pause`;
  const tick = (now) => {
    if (!S.tlPlaying || S.tab !== 'editor') return;
    const dt = now - tlLastTick; tlLastTick = now;
    S.tlPlayhead += dt;
    if (S.tlPlayhead >= S.tlDuration) { stopTimelinePlayback(); S.tlPlayhead = 0; drawTracks(); drawPreviewFrame(); return; }
    const ph = document.querySelector('.tl-playhead');
    if (ph) ph.style.left = `${S.tlPlayhead * S.tlZoom}px`;
    document.getElementById('tl-tc-label').textContent = fmtTimecode(S.tlPlayhead);
    syncTimelineAudio();
    drawPreviewFrame();
    tlRaf = requestAnimationFrame(tick);
  };
  tlRaf = requestAnimationFrame(tick);
}

function syncTimelineAudio() {
  const t = S.tlPlayhead;
  const want = (S.timeline.clips || []).filter(c => ['dialogue', 'music'].includes(c.track) && c.asset_path && t >= c.start_ms && t < c.start_ms + c.duration_ms);
  const wantIds = new Set(want.map(c => c.id));
  activeTlAudio.forEach((a, key) => {
    if (key.startsWith('au_') && !wantIds.has(key.slice(3))) { a.pause(); activeTlAudio.delete(key); }
  });
  want.forEach(c => {
    if (!activeTlAudio.has('au_' + c.id)) {
      const a = new Audio(mediaUrl(c.asset_path));
      a.volume = Math.min(1, Math.max(0, c.volume || 1));
      try { a.currentTime = Math.max(0, (t - c.start_ms) / 1000); } catch {}
      a.play().catch(() => {});
      activeTlAudio.set('au_' + c.id, a);
    }
  });
}

function stopTimelinePlayback() {
  S.tlPlaying = false;
  if (tlRaf) { cancelAnimationFrame(tlRaf); tlRaf = null; }
  activeTlAudio.forEach((v, k) => { try { v.pause(); } catch {} });
  const b = document.getElementById('tl-play-btn');
  if (b) b.innerHTML = `${icon('play', 14)} Play`;
}

export function openExportModal() {
  const key = S.timelineKey || defaultKey();
  openModal('Export Film Cut — Master MP4 & Post Deliverables', `
    <div class="muted" style="font-size:12px;margin-bottom:12px">Renders timeline Main track to an H.264/AAC scope master (<b>1280×536 · 2.39:1 · 24 fps</b>, conforming 1080p scope ratio) with dialogue/music mix, CMX3600 EDL and shot manifest CSV sidecars.</div>
    <label class="field-label">Export label</label>
    <input class="inp" id="ex-label" value="Director Cut — ${new Date().toLocaleTimeString()}" style="width:100%">
    <div style="margin-top:14px" id="ex-progress-area">
      <div style="display:flex;justify-content:space-between;font-size:11px;margin-bottom:5px"><span id="ex-status">Ready to render</span><span class="mono" id="ex-pct">0%</span></div>
      <div class="progress-track" style="height:6px"><div class="progress-fill" id="ex-bar" style="width:0%"></div></div>
    </div>
    <div id="ex-result" style="margin-top:14px"></div>
  `, `<button class="btn ghost" id="ex-cancel">Close</button><button class="btn primary" id="ex-start">${icon('export', 13)} Start Export</button>`, '');
  document.getElementById('ex-cancel').onclick = closeModal;
  document.getElementById('ex-start').onclick = async () => {
    const label = document.getElementById('ex-label').value || 'Director Cut';
    const btn = document.getElementById('ex-start');
    btn.disabled = true; btn.textContent = 'Rendering…';
    try {
      await api(`/api/v1/exports?project_id=${S.projectId}`, 'POST', { timeline_key: key, resolution: '1080p', label });
      const pollFast = async () => {
        if (!document.getElementById('ex-status')) return; // modal closed
        try {
          const p = await api(`/api/v1/poll?project_id=${S.projectId}`);
          const exportsList = (p.exports || []).slice().sort((a, b) => (b.created_ns || 0) - (a.created_ns || 0));
          const ex = exportsList.find(e => e.label === label) || exportsList[0];
          S.exports = await api(`/api/v1/projects/${S.projectId}/exports`).catch(() => S.exports);
          if (ex) {
            document.getElementById('ex-status').textContent = ex.status === 'failed' ? `Failed: ${ex.error}` : ex.status === 'succeeded' ? 'Export complete' : `Rendering master MP4 (${ex.status})…`;
            document.getElementById('ex-pct').textContent = `${ex.progress || 0}%`;
            document.getElementById('ex-bar').style.width = `${ex.progress || 0}%`;
            if (ex.status === 'succeeded') {
              btn.textContent = 'Exported';
              document.getElementById('ex-result').innerHTML = `
                <div style="border:1px solid rgba(76,199,146,0.35);background:rgba(76,199,146,0.08);border-radius:11px;padding:12px 14px">
                  <b style="color:var(--green);font-size:13px">✓ Master render complete</b>
                  <div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap">
                    <a class="btn primary sm" href="${esc(ex.video_path)}" download id="ex-dl-link">Download MP4</a>
                    <a class="btn sm" href="${esc(ex.video_path.replace('.mp4', '_shots.csv'))}" target="_blank">Shot manifest CSV</a>
                    <a class="btn sm" href="${esc(ex.video_path.replace('.mp4', '.edl'))}" target="_blank">CMX3600 EDL</a>
                    <button class="btn sm ghost" id="ex-watch-btn">Play master</button>
                  </div>
                  <video id="ex-video-el" src="${esc(ex.video_path)}" controls style="width:100%;max-height:280px;border-radius:8px;margin-top:12px;background:#000;display:none"></video>
                </div>`;
              document.getElementById('ex-watch-btn').onclick = () => { const v = document.getElementById('ex-video-el'); v.style.display = 'block'; v.play(); };
              if (S.tab === 'editor') renderTlInspector();
              return;
            }
            if (ex.status === 'failed') { btn.disabled = false; btn.textContent = 'Retry Export'; return; }
          }
          setTimeout(pollFast, 350);
        } catch (e) { setTimeout(pollFast, 900); }
      };
      pollFast();
    } catch (e) { btn.disabled = false; btn.textContent = 'Start Export'; toast(e.message, true, 5000); }
  };
}

import { api, esc, icon, toast, openModal, closeModal, mediaUrl, fmtTimecode, fmtDur, readFileAsB64 } from './api.js';
import { S } from './state.js';
import { jfetch, openOverlay } from './pod_common.js';
import { showExtMenu, closeExtMenus } from './ui_ext.js';

let tlRaf = null;
let tlLastTick = 0;
const activeTlAudio = new Map();
const clipImgs = new Map();
let scope = 'scene';
let scopeId = '';
let useSketches = true;
let previewMuted = false;

const TRACK_LABELS = {
  main: 'MAIN · Picture',
  title: 'TITLE',
  dialogue: 'DIALOGUE',
  music: 'MUSIC',
  sfx: 'SFX',
};

function defaultKey() {
  const acts = (S.bundle && S.bundle.acts) || [];
  scopeId = scope === 'scene' ? (S.activeSceneId || '') : scope === 'act' ? (S.activeActFilter || (acts[0] && acts[0].row.id) || '') : S.projectId;
  return `${scope}:${scopeId}`;
}

function applyTimelinePayload(res, minDuration = 10000) {
  const src = res || {};
  S.timeline = Object.assign({}, src, {
    clips: (src.clips || []).map(c => ({
      ...c,
      start_ms: Number(c.start_ms) || 0,
      duration_ms: Number(c.duration_ms) || 0,
      source_in_ms: Number(c.source_in_ms) || 0,
      volume: c.volume == null ? 1 : Number(c.volume),
    })),
    muted_tracks: Array.isArray(src.muted_tracks) ? src.muted_tracks.slice() : [],
    detached_clip_ids: Array.isArray(src.detached_clip_ids) ? src.detached_clip_ids.slice() : [],
    tracks: Array.isArray(src.tracks) && src.tracks.length ? src.tracks.slice() : ['main', 'title', 'dialogue', 'music', 'sfx'],
  });
  S.tlDuration = Math.max(minDuration, S.timeline.clips.reduce((m, c) => Math.max(m, c.start_ms + c.duration_ms), 0));
  return S.timeline;
}

export async function loadTimeline(key) {
  S.timelineKey = key || S.timelineKey || defaultKey();
  const res = await api(`/api/v1/timeline?key=${encodeURIComponent(S.timelineKey)}`);
  applyTimelinePayload(res, 20000);
  return S.timeline;
}

export async function renderEditorView() {
  stopTimelinePlayback();
  clearMediaPool();
  const host = document.getElementById('view');
  if (!S.timelineKey || S.editorScope !== scope) {
    scopeId = '';
    S.timelineKey = defaultKey();
    S.editorScope = scope;
    S.tlPlayhead = 0;
  }
  const scenes = (S.sceneTiles || []).map(t => t.row || t);
  const acts = (S.bundle && S.bundle.acts) || [];
  const projName = (S.bundle && S.bundle.project && S.bundle.project.name) || 'Project';
  host.innerHTML = `
    <div class="ed-shell">
      <div class="ed-top">
        <div class="ed-preview-wrap">
          <div class="ed-monitor"><canvas id="ed-preview-canvas" width="1280" height="536"></canvas></div>
          <div class="ed-transport">
            <button class="btn primary sm" id="tl-play-btn">${icon('play', 14)} Play</button>
            <button class="btn ghost sm" id="tl-stop-btn">Stop</button>
            <button class="btn ghost sm" id="tl-sound-btn" title="Toggle program preview sound">${icon('audio', 13)} ${previewMuted ? 'Muted' : 'Sound on'}</button>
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
            ${scope === 'scene' ? scenes.map(s => `<option value="${esc(s.id)}" ${s.id === (scopeId || S.activeSceneId) ? 'selected' : ''}>Sc ${s.scene_num} — ${esc((s.heading || '').slice(0, 34))}</option>`).join('') : scope === 'act' ? acts.map(a => `<option value="${esc(a.row.id)}" ${a.row.id === scopeId ? 'selected' : ''}>${esc(a.row.title)}</option>`).join('') : `<option value="${esc(S.projectId)}">${esc(projName)}</option>`}
          </select>
          <label style="font-size:11px;color:var(--text-2);display:flex;gap:4px;align-items:center"><input type="checkbox" id="tl-use-sketch" ${useSketches ? 'checked' : ''}> Include sketches</label>
          <button class="btn sm primary" id="tl-auto-edit">${icon('spark', 12)} Auto edit</button>
          <div style="width:1px;height:20px;background:var(--line);margin:0 4px"></div>
          <button class="btn ghost sm" id="tl-split-btn">Split at playhead</button>
          <button class="btn ghost sm" id="tl-pack-btn">Pack gaps</button>
          <button class="btn ghost sm" id="tl-title-btn">+ Title card</button>
          <button class="btn ghost sm" id="tl-add-audio">${icon('plus', 12)} Add audio</button>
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

  if (!(S.tlPlayhead > 0)) S.tlPlayhead = 0;
  await loadTimeline(S.timelineKey);
  S.exports = await api(`/api/v1/projects/${S.projectId}/exports`).catch(() => []);

  document.querySelectorAll('[data-tlscope]').forEach(b => {
    b.onclick = async () => {
      closeExtMenus();
      stopTimelinePlayback();
      scope = b.dataset.tlscope; scopeId = ''; S.timelineKey = defaultKey(); S.tlPlayhead = 0; S.editorScope = scope;
      renderEditorView();
    };
  });
  document.getElementById('tl-scope-sub').onchange = async (e) => {
    scopeId = e.target.value;
    S.timelineKey = `${scope}:${scopeId}`;
    S.tlPlayhead = 0;
    stopTimelinePlayback();
    await loadTimeline(S.timelineKey);
    drawTracks(); renderTlInspector(); drawPreviewFrame();
  };
  document.getElementById('tl-use-sketch').onchange = e => { useSketches = e.target.checked; };
  document.getElementById('tl-auto-edit').onclick = () => autoEditTimeline();
  document.getElementById('tl-split-btn').onclick = splitAtPlayhead;
  document.getElementById('tl-pack-btn').onclick = packGaps;
  document.getElementById('tl-title-btn').onclick = addTitleClip;
  document.getElementById('tl-add-audio').onclick = openAddAudioModal;
  document.getElementById('tl-del-btn').onclick = deleteSelectedClip;
  document.getElementById('tl-export-open').onclick = openExportModal;
  document.getElementById('tl-play-btn').onclick = togglePlay;
  document.getElementById('tl-sound-btn').onclick = togglePreviewMute;
  document.getElementById('tl-stop-btn').onclick = () => { stopTimelinePlayback(); S.tlPlayhead = 0; drawTracks(); drawPreviewFrame(); };

  document.getElementById('tl-ruler').onmousedown = (e) => {
    if (e.button !== 0) return;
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
  applyTimelinePayload(res, 10000);
  drawTracks(); renderTlInspector(); drawPreviewFrame();
}

function mutedTrackSet() {
  return new Set((S.timeline && S.timeline.muted_tracks) || []);
}

function detachedClipSet() {
  return new Set((S.timeline && S.timeline.detached_clip_ids) || []);
}

function speakerSvg(muted) {
  return muted
    ? `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M11 5L6 9H3v6h3l5 4V5zM22 9l-6 6M16 9l6 6"/></svg>`
    : `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M11 5L6 9H3v6h3l5 4V5zM15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14"/></svg>`;
}

async function runAudioOp(body) {
  try {
    const res = await jfetch('/api/v1/timeline/audio-op', {
      action: body.action,
      clip_id: body.clip_id || '',
      timeline_key: body.timeline_key || S.timelineKey || '',
      track: body.track || '',
      muted: !!body.muted,
    });
    applyTimelinePayload(res, 10000);
    pruneOrphanedAudioElements();
    drawTracks();
    renderTlInspector();
    if (S.tlPlaying) syncTimelineAudio();
    else { pauseAllElements(); drawPreviewFrame(); }
    return res;
  } catch (e) {
    toast(e.detail || e.message || 'Audio operation failed', true, 5200);
    return null;
  }
}

async function toggleTrackMute(tk) {
  const isMuted = mutedTrackSet().has(tk);
  await runAudioOp({
    action: isMuted ? 'unmute_track' : 'mute_track',
    clip_id: '',
    timeline_key: S.timelineKey,
    track: tk,
    muted: !isMuted,
  });
}

function clipHasDetachableMedia(c) {
  if (!c || !c.asset_path) return false;
  return isVideoClip(c) || /\.(mp3|wav|m4a|aac|ogg|flac)(\?|$)/i.test(c.asset_path || '');
}

function openTrackContextMenu(x, y, tk, clipTarget = null) {
  const muted = mutedTrackSet().has(tk);
  const items = [
    {
      label: muted ? 'Unmute Track' : 'Mute Track',
      subtitle: muted ? 'Enable preview and export sound on this track' : 'Silence this track in preview and export',
      action: () => toggleTrackMute(tk),
    },
  ];
  if (tk === 'main') {
    const mainClip = clipTarget && clipTarget.track === 'main'
      ? clipTarget
      : ((S.timeline.clips || []).find(c => c.id === S.tlSelectedClip && c.track === 'main') || (S.timeline.clips || []).find(c => c.track === 'main' && S.tlPlayhead >= c.start_ms && S.tlPlayhead < c.start_ms + c.duration_ms));
    if (mainClip) {
      const detached = detachedClipSet().has(mainClip.id);
      items.push(
        { divider: true },
        {
          label: 'Detach Audio',
          subtitle: detached ? 'Audio is already detached to Dialogue' : (clipHasDetachableMedia(mainClip) ? `Extract audio from ${mainClip.title || 'clip'}` : 'Clip has no media file to extract audio from'),
          disabled: detached || !clipHasDetachableMedia(mainClip),
          action: () => runAudioOp({ action: 'detach_audio', clip_id: mainClip.id, timeline_key: S.timelineKey }),
        },
        {
          label: 'Restore Original Audio',
          subtitle: detached ? 'Remove detached clip and restore original volume' : 'Original audio is not currently detached',
          disabled: !detached,
          action: () => runAudioOp({ action: 'restore_audio', clip_id: mainClip.id, timeline_key: S.timelineKey }),
        },
      );
    }
  }
  showExtMenu(x, y, items);
}

function openClipContextMenu(x, y, c) {
  if (!c) return;
  if (c.track === 'main') {
    openTrackContextMenu(x, y, 'main', c);
  } else {
    const muted = mutedTrackSet().has(c.track);
    showExtMenu(x, y, [
      { label: muted ? 'Unmute Track' : 'Mute Track', subtitle: TRACK_LABELS[c.track] || c.track, action: () => toggleTrackMute(c.track) },
    ]);
  }
}

function trackOrder() {
  const base = Array.isArray(S.timeline && S.timeline.tracks) && S.timeline.tracks.length
    ? S.timeline.tracks.slice() : ['main', 'title', 'dialogue', 'music', 'sfx'];
  if (!base.includes('main')) base.unshift('main');
  for (const tk of ['title', 'dialogue', 'music', 'sfx']) if (!base.includes(tk)) base.push(tk);
  return base;
}

function drawTracks() {
  const tracksEl = document.getElementById('tl-tracks');
  if (!tracksEl || !S.timeline) return;
  const z = S.tlZoom;
  const dur = Math.max(10000, S.tlDuration + 5000);
  const width = Math.max(document.getElementById('tl-scroll').clientWidth, dur * z + 400);
  document.getElementById('tl-inner').style.width = width + 'px';
  document.getElementById('tl-ruler').style.width = width + 'px';

  let rulerHtml = '';
  for (let ms = 0; ms < dur; ms += 1000) {
    const major = ms % 5000 === 0;
    rulerHtml += `<div style="position:absolute;left:${ms * z}px;top:0;bottom:0;border-left:1px solid rgba(20,20,20,${major ? '0.18' : '0.07'});padding-left:4px;font-size:9px;color:${major ? '#6a6e77' : 'transparent'};padding-top:5px" class="mono">${fmtTimecode(ms)}</div>`;
  }
  document.getElementById('tl-ruler').innerHTML = rulerHtml;

  const mutedSet = mutedTrackSet();
  const detSet = detachedClipSet();
  const tracks = trackOrder().map(tk => [tk, TRACK_LABELS[tk] || tk.toUpperCase()]);
  tracksEl.innerHTML = tracks.map(([tk, label]) => {
    const clips = (S.timeline.clips || []).filter(c => c.track === tk);
    const trMuted = mutedSet.has(tk);
    return `<div class="timeline-track ${trMuted ? 'tl-track-muted-row' : ''}" data-track="${tk}" style="min-height:${tk === 'main' ? 66 : 50}px">
      <div style="position:sticky;left:0;width:0;z-index:12;flex:none"><div style="position:absolute;left:6px;top:4px;white-space:nowrap"><div class="tl-track-badge" data-track-head="${tk}" title="Right-click for track audio controls"><button type="button" class="tl-mute-btn ${trMuted ? 'muted' : ''}" data-mute-track="${tk}" title="${trMuted ? 'Unmute Track' : 'Mute Track'}">${speakerSvg(trMuted)}</button><span class="tl-track-badge-text">${label}</span></div></div></div>
      ${clips.map(c => {
        const x = c.start_ms * z, w = Math.max(4, c.duration_ms * z);
        const sel = S.tlSelectedClip === c.id;
        const isVid = isVideoClip(c);
        const bg = tk === 'main' ? (isVid ? 'linear-gradient(135deg,#e3f2ec,#d3ebe1)' : 'linear-gradient(135deg,#fbf0d8,#f3e3bf)') : tk === 'title' ? 'linear-gradient(135deg,#eee8fa,#e3daf6)' : tk === 'sfx' ? 'linear-gradient(135deg,#fde8ef,#f7d8e4)' : 'linear-gradient(135deg,#e0f3f4,#d1ebee)';
        return `<div class="tl-clip ${tk === 'main' ? 'main' : 'audio'} trim-l trim-r ${sel ? 'selected' : ''}" data-clip="${esc(c.id)}" style="position:absolute;left:${x}px;width:${w}px;top:${tk === 'main' ? 18 : 4}px;height:${tk === 'main' ? 44 : 42}px;background:${bg};border-color:${sel ? 'var(--gold)' : undefined};box-shadow:${sel ? '0 0 0 1px var(--gold)' : 'none'};cursor:grab">
          <div class="ed-clip-label">${esc(c.title || (c.kind === 'title' ? 'Title' : 'Shot clip'))}</div>
          <div class="ed-clip-meta">${fmtDur(c.duration_ms)}${c.scale_to !== c.scale_from ? ' · zoom' : ''}${detSet.has(c.id) ? ' · audio detached' : ''}${trMuted ? ' · muted' : ''}</div>
        </div>`;
      }).join('')}
    </div>`;
  }).join('') + `<div class="tl-playhead" style="left:${S.tlPlayhead * z}px"></div>`;
  document.getElementById('tl-tc-label').textContent = fmtTimecode(S.tlPlayhead);
  document.getElementById('tl-total-label').textContent = `of ${fmtTimecode(S.tlDuration)}`;

  tracksEl.querySelectorAll('[data-mute-track]').forEach(btn => {
    btn.addEventListener('click', (e) => { e.stopPropagation(); toggleTrackMute(btn.dataset.muteTrack); });
  });
  tracksEl.querySelectorAll('[data-track-head]').forEach(badge => {
    badge.addEventListener('contextmenu', (e) => {
      e.preventDefault(); e.stopPropagation();
      const tk = badge.dataset.trackHead;
      const under = (S.timeline.clips || []).find(c => c.track === tk && S.tlPlayhead >= c.start_ms && S.tlPlayhead < c.start_ms + c.duration_ms) || null;
      openTrackContextMenu(e.clientX, e.clientY, tk, under);
    });
  });
  tracksEl.querySelectorAll('.timeline-track').forEach(row => {
    row.addEventListener('contextmenu', (e) => {
      if (e.target.closest('[data-clip]')) return;
      e.preventDefault();
      openTrackContextMenu(e.clientX, e.clientY, row.dataset.track);
    });
  });

  tracksEl.querySelectorAll('.tl-clip').forEach(el => {
    el.addEventListener('contextmenu', (e) => {
      e.preventDefault(); e.stopPropagation();
      const cid = el.dataset.clip;
      S.tlSelectedClip = cid;
      const c = S.timeline.clips.find(x => x.id === cid);
      if (!c) return;
      renderTlInspector();
      openClipContextMenu(e.clientX, e.clientY, c);
    });
    el.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      const cid = el.dataset.clip;
      S.tlSelectedClip = cid;
      const c = S.timeline.clips.find(x => x.id === cid);
      if (!c) return;
      renderTlInspector();
      drawTracks();
      const startX = e.clientX;
      const orig = { start_ms: c.start_ms, duration_ms: c.duration_ms, source_in_ms: c.source_in_ms };
      const isLeft = (e.target.classList.contains('trim-l') && e.offsetX < 10) || (e.clientX - el.getBoundingClientRect().left < 7);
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
      <div class="muted" style="font-size:12px;line-height:1.55">Click a clip to trim, retime or apply a slow push-in. Drag clips on Main to reorder cuts; drag edges to trim. Right-click track headers to mute or detach main-clip audio.</div>
      <div class="field-label" style="margin-top:18px">Recent exports</div>
      ${(S.exports || []).slice(0, 6).map(e => `<div style="border:1px solid var(--line);border-radius:8px;padding:8px 10px;margin-bottom:6px;background:var(--bg-2)">
        <div style="display:flex;justify-content:space-between;font-size:11.5px"><b>${esc(e.label || 'Export')}</b><span class="badge ${e.status === 'succeeded' ? 'green' : e.status === 'failed' ? 'gold' : ''}">${esc(e.status)}</span></div>
        <div class="muted" style="font-size:10px;margin-top:3px">${e.progress || 0}% · ${esc(e.resolution || '1080p')}</div>
        ${e.status === 'succeeded' && e.video_path ? `<div style="display:flex;gap:8px;margin-top:5px"><a href="${esc(e.video_path)}" download class="chip teal" style="font-size:10px;padding:2px 7px">MP4</a><a href="${esc(e.video_path.replace('.mp4', '_shots.csv'))}" class="chip" style="font-size:10px;padding:2px 7px">CSV</a><a href="${esc(e.video_path.replace('.mp4', '.edl'))}" class="chip" style="font-size:10px;padding:2px 7px">EDL</a></div>` : ''}
      </div>`).join('') || '<div class="muted" style="font-size:11px">No exports yet.</div>'}`;
    return;
  }
  const detSet = detachedClipSet();
  const isDet = detSet.has(c.id);
  box.innerHTML = `
    <div class="muted" style="font-size:10.5px;text-transform:uppercase;letter-spacing:.12em">Selected Clip · ${esc(c.track)}</div>
    <h3 style="margin:6px 0 10px;font-size:15px">${esc(c.title || c.kind)}</h3>
    <label class="field-label">Start (s)</label><input type="number" step="0.1" class="inp" id="ci-start" value="${(c.start_ms / 1000).toFixed(2)}" style="width:100%">
    <label class="field-label">Duration (s)</label><input type="number" step="0.1" class="inp" id="ci-dur" value="${(c.duration_ms / 1000).toFixed(2)}" style="width:100%">
    <label class="field-label">Title / label</label><input class="inp" id="ci-title" value="${esc(c.title)}" style="width:100%">
    <label class="field-label">Scale motion from → to</label>
    <div style="display:flex;gap:6px"><input type="number" step="0.02" class="inp" id="ci-sfrom" value="${c.scale_from}" style="width:50%"><input type="number" step="0.02" class="inp" id="ci-sto" value="${c.scale_to}" style="width:50%"></div>
    <label class="field-label">Audio volume <span id="ci-vol-val">${Math.round((c.volume == null ? 1 : c.volume) * 100)}%</span></label>
    <input type="range" id="ci-vol" min="0" max="2" step="0.05" value="${c.volume == null ? 1 : c.volume}" style="width:100%">
    ${c.track === 'main' ? `
      <div style="display:flex;gap:6px;margin-top:8px;flex-wrap:wrap">
        <button type="button" class="btn ghost sm" id="ci-det-audio" ${isDet || !clipHasDetachableMedia(c) ? 'disabled' : ''}>Detach Audio</button>
        <button type="button" class="btn ghost sm" id="ci-rest-audio" ${isDet ? '' : 'disabled'}>Restore Original Audio</button>
      </div>
      <div class="muted" style="font-size:10.5px;margin-top:4px;line-height:1.4">${isDet ? 'Original sound is silenced and plays from the detached Dialogue clip. Restore removes that clip.' : 'Extract this clip’s sound to a Dialogue track clip and mute the original picture clip.'}</div>
    ` : ''}
    <div style="display:flex;gap:6px;margin-top:14px;flex-wrap:wrap"><button class="btn primary sm" id="ci-save">Apply</button><button class="btn sm" id="ci-anim-push">Slow push-in</button></div>`;
  document.getElementById('ci-vol').addEventListener('input', (e) => {
    const v = parseFloat(e.target.value);
    c.volume = Number.isFinite(v) ? v : 1;
    const lbl = document.getElementById('ci-vol-val');
    if (lbl) lbl.textContent = `${Math.round(c.volume * 100)}%`;
    if (!S.tlPlaying) syncTimelineAudio();
  });
  if (c.track === 'main') {
    const detBtn = document.getElementById('ci-det-audio');
    const restBtn = document.getElementById('ci-rest-audio');
    if (detBtn) detBtn.onclick = () => runAudioOp({ action: 'detach_audio', clip_id: c.id, timeline_key: S.timelineKey });
    if (restBtn) restBtn.onclick = () => runAudioOp({ action: 'restore_audio', clip_id: c.id, timeline_key: S.timelineKey });
  }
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
  openModal('Add title card', `<input class="inp" id="title-txt" style="width:100%" value="${esc(S.bundle && S.bundle.project ? S.bundle.project.name : 'Title')}">`, `<button class="btn primary" id="title-add-ok">Insert at playhead</button>`);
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

function isVideoClip(c) {
  return c.kind === 'video' || /\.(mp4|mov|webm|mkv|m4v)(\?|$)/i.test(c.asset_path || '');
}

function clamp01(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return 1;
  return Math.max(0, Math.min(1, n));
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

function getPooledMainVideo(main) {
  const key = 'vid_' + main.id;
  let vid = activeTlAudio.get(key);
  const url = mediaUrl(main.asset_path);
  if (!vid || vid.tagName !== 'VIDEO') {
    vid = document.createElement('video');
    vid.playsInline = true;
    vid.preload = 'auto';
    vid.muted = true;
    vid.src = url;
    vid.dataset.url = url;
    vid._pendingTarget = null;
    vid.addEventListener('seeked', () => {
      vid._pendingTarget = null;
      if (!S.tlPlaying) drawPreviewCanvasOnly();
    });
    activeTlAudio.set(key, vid);
  } else if (vid.dataset.url !== url) {
    vid.pause();
    vid.src = url;
    vid.dataset.url = url;
    vid._pendingTarget = null;
  }
  return vid;
}

function syncMainVideoForTime() {
  const t = S.tlPlayhead;
  const main = (S.timeline.clips || []).filter(c => c.track === 'main').find(c => t >= c.start_ms && t < c.start_ms + c.duration_ms);
  const mainIsVid = main && isVideoClip(main) && main.asset_path;
  for (const [key, el] of Array.from(activeTlAudio.entries())) {
    if (key.startsWith('vid_') && (!mainIsVid || key !== 'vid_' + main.id)) {
      try { el.pause(); el.removeAttribute('src'); } catch {}
      activeTlAudio.delete(key);
    }
  }
  if (!mainIsVid) return null;
  const vid = getPooledMainVideo(main);
  const mutedSet = mutedTrackSet();
  const detSet = detachedClipSet();
  const vol = cVol(main);
  const m = previewMuted || mutedSet.has('main') || detSet.has(main.id) || vol <= 0.001;
  vid.muted = m;
  try { vid.volume = clamp01(vol); } catch {}
  vid.playbackRate = 1;
  const targetSec = Math.max(0, ((main.source_in_ms || 0) + (t - main.start_ms)) / 1000);

  if (S.tlPlaying && S.tab === 'editor' && document.getElementById('ed-preview-canvas')) {
    if (Math.abs(vid.currentTime - targetSec) > 0.12) {
      try { vid.currentTime = targetSec; } catch {}
    }
    if (vid.paused && !vid.ended) {
      vid.play().catch(() => {
        if (!previewMuted) {
          previewMuted = true;
          vid.muted = true;
          updateSoundBtn();
          vid.play().catch(() => {});
        }
      });
    }
  } else {
    if (!vid.paused) vid.pause();
    if (vid.readyState >= 1 && Math.abs(vid.currentTime - targetSec) > 0.05 && vid._pendingTarget !== targetSec) {
      vid._pendingTarget = targetSec;
      try { vid.currentTime = targetSec; } catch {}
    }
  }
  return vid;
}

function cVol(c) {
  return c && c.volume != null && Number.isFinite(Number(c.volume)) ? Number(c.volume) : 1;
}

function pruneOrphanedAudioElements() {
  const liveIds = new Set((S.timeline && S.timeline.clips || []).map(c => c.id));
  for (const [key, a] of Array.from(activeTlAudio.entries())) {
    if (key.startsWith('au_') && !liveIds.has(key.slice(3))) {
      try { a.pause(); a.src = ''; } catch {}
      activeTlAudio.delete(key);
    }
  }
}

function syncTimelineAudio() {
  if (!S.timeline) return;
  const t = S.tlPlayhead;
  syncMainVideoForTime();
  const mutedSet = mutedTrackSet();
  const want = (S.timeline.clips || []).filter(c =>
    c.track !== 'main' && c.track !== 'title' && c.asset_path && t >= c.start_ms && t < c.start_ms + c.duration_ms
  );
  const wantIds = new Set(want.map(c => c.id));
  activeTlAudio.forEach((a, key) => {
    if (key.startsWith('au_') && !wantIds.has(key.slice(3))) {
      try { a.pause(); a.src = ''; } catch {}
      activeTlAudio.delete(key);
    }
  });
  want.forEach(c => {
    const key = 'au_' + c.id;
    let a = activeTlAudio.get(key);
    if (!a) {
      a = new Audio(mediaUrl(c.asset_path));
      a.preload = 'auto';
      activeTlAudio.set(key, a);
    }
    const trackMuted = previewMuted || mutedSet.has(c.track);
    const v = cVol(c);
    a.muted = trackMuted || v <= 0.001;
    try { a.volume = clamp01(v); } catch {}
    a.playbackRate = 1;
    const expectedSec = Math.max(0, ((c.source_in_ms || 0) + (t - c.start_ms)) / 1000);
    if (!S.tlPlaying || trackMuted || v <= 0.001) {
      if (!a.paused) a.pause();
      return;
    }
    if (a.paused) {
      if (a.ended || (a.duration && Number.isFinite(a.duration) && expectedSec >= a.duration - 0.05)) return;
      try { if (Math.abs(a.currentTime - expectedSec) > 0.05) a.currentTime = expectedSec; } catch {}
      a.play().catch(() => {});
    } else if (Math.abs(a.currentTime - expectedSec) > 0.15) {
      try { a.currentTime = expectedSec; } catch {}
    }
  });
}

function drawPreviewFrame() {
  drawPreviewCanvasOnly();
}

function drawPreviewCanvasOnly() {
  const cv = document.getElementById('ed-preview-canvas');
  if (!cv || !S.timeline) return;
  const ctx = cv.getContext('2d');
  ctx.fillStyle = '#050608'; ctx.fillRect(0, 0, cv.width, cv.height);
  const t = S.tlPlayhead;
  const main = (S.timeline.clips || []).filter(c => c.track === 'main').find(c => t >= c.start_ms && t < c.start_ms + c.duration_ms);
  if (main) {
    const prog = Math.max(0, Math.min(1, (t - main.start_ms) / Math.max(1, main.duration_ms)));
    const scale = (main.scale_from || 1) + ((main.scale_to || main.scale_from || 1) - (main.scale_from || 1)) * prog;
    if (isVideoClip(main) && main.asset_path) {
      const vid = syncMainVideoForTime() || getPooledMainVideo(main);
      if (vid.readyState >= 2) drawVideoCover(ctx, vid, cv.width, cv.height, scale);
      else drawPlaceholder(ctx, cv, main);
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
    const next = (S.timeline.clips || []).filter(c => c.track === 'main' && c.start_ms >= t).sort((a, b) => a.start_ms - b.start_ms)[0];
    if (next && !isVideoClip(next)) {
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

function updateSoundBtn() {
  const b = document.getElementById('tl-sound-btn');
  if (b) b.innerHTML = `${icon('audio', 13)} ${previewMuted ? 'Muted' : 'Sound on'}`;
}

function togglePreviewMute() {
  previewMuted = !previewMuted;
  updateSoundBtn();
  syncTimelineAudio();
  if (!S.tlPlaying) drawPreviewFrame();
}

function togglePlay() {
  if (S.tlPlaying) { stopTimelinePlayback(); return; }
  S.tlPlaying = true;
  tlLastTick = performance.now();
  document.getElementById('tl-play-btn').innerHTML = `${icon('pause', 14)} Pause`;
  syncTimelineAudio();
  const tick = (now) => {
    if (!S.tlPlaying) return;
    if (S.tab !== 'editor' || !document.getElementById('ed-preview-canvas')) { stopTimelinePlayback(); return; }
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

function pauseAllElements() {
  activeTlAudio.forEach((v) => { try { v.pause(); } catch {} });
}

function clearMediaPool() {
  activeTlAudio.forEach((v) => {
    try { v.pause(); if (v.tagName === 'VIDEO') v.removeAttribute('src'); else v.src = ''; } catch {}
  });
  activeTlAudio.clear();
}

function stopTimelinePlayback() {
  S.tlPlaying = false;
  if (tlRaf) { cancelAnimationFrame(tlRaf); tlRaf = null; }
  pauseAllElements();
  const b = document.getElementById('tl-play-btn');
  if (b) b.innerHTML = `${icon('play', 14)} Play`;
}

async function insertAudioAtPlayhead({ assetPath, takeId = '', title, durationMs = 0, track }) {
  const body = {
    project_id: S.projectId || '',
    timeline_key: S.timelineKey,
    take_id: takeId || '',
    asset_path: mediaUrl(assetPath),
    kind: 'audio',
    track: track || 'sfx',
    start_ms: Math.max(0, Math.round(S.tlPlayhead || 0)),
    duration_ms: Math.max(0, Math.round(Number(durationMs) || 0)),
    title: title || 'Audio clip',
  };
  await jfetch('/api/v1/media/add-to-timeline', body);
  await loadTimeline(S.timelineKey);
  drawTracks();
  renderTlInspector();
  drawPreviewFrame();
}

export function openAddAudioModal() {
  const pid = S.projectId || '';
  const ov = openOverlay({
    title: 'Add audio to timeline',
    subtitle: `Timeline: ${S.timelineKey} · Inserts at playhead`,
    modalClass: 'va-modal tl-au-modal',
    zIndex: 1200,
    width: 'min(720px, 94vw)',
    maxWidth: '720px',
    closeOnBackdrop: true,
    onClose: () => {
      closed = true;
      ov.body.querySelectorAll('audio').forEach(a => { try { a.pause(); } catch {} });
    },
  });
  let closed = false;
  let tab = 'project';
  let track = 'sfx';
  let projectItems = [];
  let selIdx = -1;
  let ttsResult = null;
  let uploaded = null;
  let hasEleven = false;
  let settingsLoaded = false;

  ov.body.innerHTML = `
    <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:12px">
      <div class="va-seg" style="margin:0" id="aua-tabs">
        <button type="button" class="va-seg-btn active" data-aua-tab="project">Project audio</button>
        <button type="button" class="va-seg-btn" data-aua-tab="tts">Voice (TTS)</button>
        <button type="button" class="va-seg-btn" data-aua-tab="upload">Upload audio</button>
      </div>
      <label style="font-size:12px;color:#475467;display:flex;align-items:center;gap:6px">Track
        <select class="va-sel" id="aua-track" style="width:auto">
          <option value="sfx" selected>SFX</option>
          <option value="music">Music</option>
          <option value="dialogue">Dialogue</option>
        </select>
      </label>
    </div>
    <div class="va-muted" id="aua-pos" style="margin-bottom:10px"></div>
    <div id="aua-pane-project">
      <div class="va-pick-list" id="aua-list" style="max-height:250px"></div>
      <div id="aua-proj-preview" style="margin-top:8px"></div>
      <div class="va-muted" style="margin-top:6px">Includes library audio assets, uploads and script-line audio. Generated timing placeholders are scratch voices — never final cast takes.</div>
      <div style="display:flex;justify-content:flex-end;margin-top:12px"><button type="button" class="va-btn run" id="aua-add-project" disabled>Add at playhead</button></div>
    </div>
    <div id="aua-pane-tts" style="display:none">
      <textarea class="va-ta" id="aua-tts-text" placeholder="Type the line to speak with ElevenLabs…"></textarea>
      <div class="va-grid2" style="margin-top:8px">
        <div><label class="va-lbl" for="aua-tts-voice">Voice ID (optional)</label><input class="va-inp" id="aua-tts-voice" placeholder="Saved voice in Settings"></div>
        <div style="display:flex;align-items:flex-end"><button type="button" class="va-btn" id="aua-tts-gen">Generate voice</button></div>
      </div>
      <div class="va-muted" id="aua-tts-note" style="margin-top:6px">Checking ElevenLabs key…</div>
      <div id="aua-tts-prev" style="margin-top:8px"></div>
      <div style="display:flex;justify-content:flex-end;margin-top:12px"><button type="button" class="va-btn run" id="aua-add-tts" disabled>Add to timeline at playhead</button></div>
    </div>
    <div id="aua-pane-upload" style="display:none">
      <div class="va-card">
        <label class="va-btn" style="cursor:pointer">Choose audio file<input type="file" accept="audio/*" id="aua-file" style="display:none"></label>
        <span class="va-muted" id="aua-up-status" style="margin-left:8px">Uploaded to project Assets before adding to timeline.</span>
        <div id="aua-up-prev" style="margin-top:8px"></div>
      </div>
      <div style="display:flex;justify-content:flex-end"><button type="button" class="va-btn run" id="aua-add-upload" disabled>Add uploaded audio at playhead</button></div>
    </div>
    <div style="display:flex;justify-content:flex-end;margin-top:14px"><button type="button" class="va-btn" id="aua-close">Done</button></div>`;

  const body = ov.body;
  body.querySelector('#aua-close').onclick = () => ov.close('done');
  body.querySelector('#aua-track').onchange = (e) => { track = e.target.value; };

  function syncTabs() {
    for (const k of ['project', 'tts', 'upload']) {
      body.querySelector(`#aua-pane-${k}`).style.display = tab === k ? '' : 'none';
      body.querySelector(`[data-aua-tab="${k}"]`).classList.toggle('active', tab === k);
    }
    body.querySelector('#aua-pos').textContent = `Playhead: ${(Math.round(S.tlPlayhead || 0) / 1000).toFixed(2)}s · Target track: ${track.toUpperCase()} · Key: ${S.timelineKey}`;
  }

  body.querySelector('#aua-tabs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-aua-tab]');
    if (!b) return;
    tab = b.dataset.auaTab;
    if (tab === 'tts') {
      const tsel = body.querySelector('#aua-track');
      if (tsel.value === 'sfx') tsel.value = 'dialogue';
      track = tsel.value;
    }
    syncTabs();
  });

  function renderProjectList() {
    const list = body.querySelector('#aua-list');
    if (!projectItems.length) {
      list.innerHTML = `<div class="va-muted" style="padding:14px">No audio assets in this project yet — use Upload audio or Voice (TTS).</div>`;
      return;
    }
    list.innerHTML = projectItems.map((it, i) => `<div class="tl-au-item ${i === selIdx ? 'sel' : ''}" data-aua-idx="${i}"><span>${esc(it.label)}</span><span class="va-muted">${it.durationMs ? (it.durationMs / 1000).toFixed(1) + 's' : ''}</span></div>`).join('');
    list.querySelectorAll('[data-aua-idx]').forEach(row => {
      row.addEventListener('click', () => {
        selIdx = Number(row.dataset.auaIdx);
        const it = projectItems[selIdx];
        body.querySelectorAll('.tl-au-item').forEach(r => r.classList.toggle('sel', Number(r.dataset.auaIdx) === selIdx));
        body.querySelector('#aua-proj-preview').innerHTML = `<audio controls src="${esc(mediaUrl(it.assetPath))}" style="width:100%"></audio>`;
        body.querySelector('#aua-add-project').disabled = false;
      });
    });
  }

  async function loadProjectAudio() {
    const items = [];
    const seen = new Set();
    if (pid) {
      try {
        const r = await jfetch(`/api/v1/assets?project_id=${encodeURIComponent(pid)}&kind=audio`, null, 'GET');
        for (const a of ((r && r.items) || [])) {
          if (!a || !a.asset_path) continue;
          if (a.kind !== 'audio' && !(a.mime || '').startsWith('audio/')) continue;
          if (seen.has(a.asset_path)) continue;
          seen.add(a.asset_path);
          items.push({ label: a.name || 'Audio asset', assetPath: a.asset_path, durationMs: Number(a.duration_ms) || 0 });
        }
      } catch {}
    }
    if (Array.isArray(S.takes)) {
      for (const t of S.takes) {
        if (t && t.kind === 'audio' && t.asset_path && !seen.has(t.asset_path)) {
          seen.add(t.asset_path);
          items.push({ label: t.label || 'Audio take', assetPath: t.asset_path, durationMs: Number(t.duration_ms) || 0, takeId: t.id });
        }
      }
    }
    for (const sd of (S.storyData || [])) {
      for (const ln of (sd.lines || [])) {
        if (ln && ln.audio_path && !seen.has(ln.audio_path)) {
          seen.add(ln.audio_path);
          items.push({ label: `Line audio · ${ln.speaker || 'Dialogue'} — ${(ln.text || '').slice(0, 38)}`, assetPath: ln.audio_path, durationMs: Number(ln.audio_duration_ms) || 0 });
        }
      }
    }
    if (closed) return;
    projectItems = items;
    renderProjectList();
  }

  body.querySelector('#aua-add-project').onclick = async (e) => {
    const it = projectItems[selIdx];
    if (!it) return;
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      await insertAudioAtPlayhead({ assetPath: it.assetPath, takeId: it.takeId || '', title: it.label, durationMs: it.durationMs, track });
      toast(`Added to ${track} track at playhead`);
    } catch (err) { toast(err.detail || err.message || 'Could not add audio', true, 5000); }
    btn.disabled = false;
    syncTabs();
  };

  const ttsGenBtn = body.querySelector('#aua-tts-gen');
  function syncTtsUi() {
    ttsGenBtn.disabled = !settingsLoaded || !hasEleven || !!ttsGenBtn.dataset.busy;
    body.querySelector('#aua-tts-note').textContent = !settingsLoaded
      ? 'Checking ElevenLabs key…'
      : hasEleven
        ? 'Uses your saved ElevenLabs API key — real speech (not a scratch voice).'
        : 'Save ElevenLabs API key in Settings first';
  }
  ttsGenBtn.onclick = async () => {
    const text = body.querySelector('#aua-tts-text').value.trim();
    if (!text) { toast('Enter text for speech', true); return; }
    ttsGenBtn.dataset.busy = '1';
    ttsGenBtn.textContent = 'Generating…';
    syncTtsUi();
    try {
      const res = await jfetch('/api/v1/audio/eleven-tts', {
        text,
        voice_id: body.querySelector('#aua-tts-voice').value.trim(),
        project_id: pid,
        model_id: 'eleven_multilingual_v2',
        stability: 0.5,
      });
      ttsResult = { assetPath: res.asset_path || res.url, durationMs: Number(res.duration_ms) || 0, label: `TTS · ${text.slice(0, 40)}` };
      body.querySelector('#aua-tts-prev').innerHTML = `<audio controls src="${esc(mediaUrl(ttsResult.assetPath))}" style="width:100%"></audio>`;
      body.querySelector('#aua-add-tts').disabled = false;
      if (tab !== 'tts') body.querySelector('#aua-track').value = track;
      toast('Speech generated — preview it or add it to the timeline');
    } catch (err) {
      toast(err.detail || err.message || 'ElevenLabs speech failed', true, 6500);
    } finally {
      delete ttsGenBtn.dataset.busy;
      ttsGenBtn.textContent = 'Generate voice';
      syncTtsUi();
    }
  };
  body.querySelector('#aua-add-tts').onclick = async (e) => {
    if (!ttsResult) return;
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      const useTrack = body.querySelector('#aua-track').value || 'dialogue';
      track = useTrack;
      await insertAudioAtPlayhead({ assetPath: ttsResult.assetPath, title: ttsResult.label, durationMs: ttsResult.durationMs, track: useTrack });
      toast(`Added speech to ${useTrack} track at playhead`);
    } catch (err) { toast(err.detail || err.message || 'Could not add TTS clip', true, 5000); }
    btn.disabled = false;
    syncTabs();
  };

  body.querySelector('#aua-file').addEventListener('change', async (e) => {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    body.querySelector('#aua-up-status').textContent = `Uploading ${f.name}…`;
    try {
      const dataB64 = await readFileAsB64(f);
      const asset = await jfetch('/api/v1/assets/upload', { project_id: pid, filename: f.name, data_b64: dataB64, kind: 'audio', folder_id: '' });
      uploaded = { assetPath: asset.asset_path, durationMs: Number(asset.duration_ms) || 0, label: asset.name || f.name };
      body.querySelector('#aua-up-status').textContent = `Uploaded: ${uploaded.label}`;
      body.querySelector('#aua-up-prev').innerHTML = `<audio controls src="${esc(mediaUrl(uploaded.assetPath))}" style="width:100%"></audio>`;
      body.querySelector('#aua-add-upload').disabled = false;
      loadProjectAudio();
    } catch (err) {
      body.querySelector('#aua-up-status').textContent = 'Upload failed';
      toast(err.detail || err.message || 'Audio upload failed', true, 5000);
    }
  });
  body.querySelector('#aua-add-upload').onclick = async (e) => {
    if (!uploaded) return;
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      await insertAudioAtPlayhead({ assetPath: uploaded.assetPath, title: uploaded.label, durationMs: uploaded.durationMs, track });
      toast(`Added uploaded audio to ${track} track at playhead`);
    } catch (err) { toast(err.detail || err.message || 'Could not add audio', true, 5000); }
    btn.disabled = false;
    syncTabs();
  };

  syncTabs();
  loadProjectAudio();
  jfetch('/api/v1/settings', null, 'GET').then(st => {
    if (closed) return;
    hasEleven = !!(st && (st.has_eleven || st.has_eleven_key));
    settingsLoaded = true;
    if (st && st.eleven_voice) body.querySelector('#aua-tts-voice').value = st.eleven_voice;
    syncTtsUi();
  }).catch(() => { settingsLoaded = true; syncTtsUi(); });
  syncTtsUi();
  return { close: (r) => ov.close(r || 'api'), isOpen: () => !closed };
}

export function openExportModal() {
  const key = S.timelineKey || defaultKey();
  openModal('Export Film Cut — Master MP4 & Post Deliverables', `
    <div class="muted" style="font-size:12px;margin-bottom:12px">Renders timeline Main track to an H.264/AAC master with dialogue/music/SFX mix and CMX3600 EDL + shot manifest CSV sidecars. Audio respects track mutes and main clip volume.</div>
    <label class="field-label">Export label</label>
    <input class="inp" id="ex-label" value="Director Cut — ${new Date().toLocaleTimeString()}" style="width:100%">
    <label class="field-label" style="margin-top:10px">Resolution (height fit)</label>
    <select class="scope-select" id="ex-resolution" style="width:100%">
      <option value="720p">720p (height 720px, project aspect)</option>
      <option value="1080p" selected>1080p (height 1080px, project aspect)</option>
      <option value="1440p">1440p / 2K (height 1440px, project aspect)</option>
      <option value="2160p">2160p / 4K (height 2160px, project aspect)</option>
    </select>
    <div class="muted" style="font-size:11px;margin-top:5px">Fits project aspect with black bars — no cropping. Uses project fps (default 24 fps).</div>
    <div style="margin-top:14px" id="ex-progress-area">
      <div style="display:flex;justify-content:space-between;font-size:11px;margin-bottom:5px"><span id="ex-status">Ready to render</span><span class="mono" id="ex-pct">0%</span></div>
      <div class="progress-track" style="height:6px"><div class="progress-fill" id="ex-bar" style="width:0%"></div></div>
    </div>
    <div id="ex-result" style="margin-top:14px"></div>
  `, `<button class="btn ghost" id="ex-cancel">Close</button><button class="btn primary" id="ex-start">${icon('export', 13)} Start Export</button>`, '');
  document.getElementById('ex-cancel').onclick = closeModal;
  document.getElementById('ex-start').onclick = async () => {
    const label = document.getElementById('ex-label').value || 'Director Cut';
    const resolution = document.getElementById('ex-resolution').value || '1080p';
    const btn = document.getElementById('ex-start');
    btn.disabled = true; btn.textContent = 'Rendering…';
    try {
      await api(`/api/v1/exports?project_id=${S.projectId}`, 'POST', { timeline_key: key, resolution, label });
      const pollFast = async () => {
        if (!document.getElementById('ex-status')) return;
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

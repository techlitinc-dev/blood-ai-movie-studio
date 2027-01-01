// Acting Studio pure timeline/math/prompt helpers + Segment Timeline DOM renderer.
// Zero imports and zero top-level DOM/window/navigator access: safe for plain Node `import()`.
//
// Canonical JS segment object (used by performance_studio.js and renderSegmentTimeline):
// {
//   id: string, order: number, label: string,          // 'seg_…', 0-based order, 'S1', 'S2', …
//   text: string, speaker: string, characterId: string, shotId: string,
//   targetMs: number, sceneStartMs: number,            // planned/estimated ms and cumulative scene start ms
//   plannedInMs: number, plannedOutMs: number,         // source-MP3 offsets ms (MP3 slices) or 0 / targetMs for text
//   sliceLenMs: number,                                // original MP3 slice span (0 for non-slice segments)
//   trimInMs: number, trimOutMs: number,               // trim window relative to take source start (or slice origin)
//   recorded: boolean, trimmed: boolean, segReady: boolean,
//   status: 'pending'|'countdown'|'recording'|'review'|'importing'|'recorded'|'staged'|'error',
//   selectedTakeId: string, takes: PerfTake[],
//   actingNote: string, cameraPhrase: string, sliceVoiceWavUrl: string
// }
// PerfTake: { localId, label, takeId, videoUrl, silentVideoUrl, voiceWavUrl, posterUrl, hasAudio,
//   durationMs (full source duration), importedDurationMs, inMs, outMs (source window ms for MP3 slices),
//   status: 'importing'|'ready'|'error', error, isAudioOnly, isMp3Slice, sourceBlob?, objectUrl? }

export const PERF_MIN_MS = 500;
export const PERF_MAX_MS = 14000;
export const PERF_DEFAULT_TARGET_MS = 12000;

export function clampNum(v, lo, hi) {
  const n = Number(v);
  if (!Number.isFinite(n)) return lo;
  return Math.min(hi, Math.max(lo, n));
}

export function targetLengthForMs(ms) {
  const m = Number(ms);
  const safeMs = Number.isFinite(m) ? m : 0;
  const nRaw = safeMs <= 0 ? 0 : Math.floor((safeMs * 24 + 999) / 1000);
  const k = nRaw <= 5 ? 0 : Math.floor((nRaw - 5 + 16) / 17);
  const l0 = 17 * k + 5;
  return l0 < 124 ? 124 : (l0 > 345 ? 345 : l0);
}

export function outSecondsForLength(length) {
  return Number(length) / 24;
}

export function estimateSpeechMs(text) {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean).length;
  const commas = (String(text || '').match(/[,;]/g) || []).length;
  const stops = (String(text || '').match(/[.!?]/g) || []).length;
  return Math.max(800, words * 330 + commas * 180 + stops * 320);
}

export function segmentDurationMs(seg) {
  if (!seg) return 0;
  const ti = seg.trimInMs;
  const to = seg.trimOutMs;
  if (ti !== null && ti !== undefined && to !== null && to !== undefined && Number(to) > Number(ti)) {
    return Math.max(0, Math.round(Number(to) - Number(ti)));
  }
  return Math.max(0, Math.round(seg.targetMs || seg.target_ms || seg.durationMs || seg.duration_ms || 0));
}

function segHasReadyTake(seg) {
  if (!seg) return false;
  if (seg.segReady !== undefined) return !!seg.segReady;
  if (seg.sliceVoiceWavUrl) return true;
  const takes = Array.isArray(seg.takes) ? seg.takes : [];
  const active = takes.find(t => t.localId === seg.selectedTakeId) || takes[takes.length - 1];
  return !!(active && active.status === 'ready' && (active.videoUrl || active.voiceWavUrl));
}

export function validateSegment(seg, opts = {}) {
  const errors = [];
  const warnings = [];
  const durationMs = opts.durationMs !== undefined
    ? Math.round(opts.durationMs)
    : segmentDurationMs(seg);
  if (durationMs < PERF_MIN_MS) {
    errors.push(`Segment duration is ${(durationMs / 1000).toFixed(2)}s — minimum is 0.5s (500 ms)`);
  } else if (durationMs > PERF_MAX_MS) {
    errors.push(`Segment duration is ${(durationMs / 1000).toFixed(2)}s — exceeds the 14.0s limit; split it into shorter segments`);
  } else if (durationMs < 800) {
    warnings.push('Short exclamation (<0.8s) — leave a natural breath so timing reads clearly');
  }
  const charImageUrl = opts.charImageUrl !== undefined ? opts.charImageUrl : (seg && seg.charImageUrl) || '';
  if (opts.requireChar !== false && !String(charImageUrl || '').trim()) {
    errors.push('Choose a character with a face ref, or upload/snapshot a face');
  }
  if (opts.requireReady !== false) {
    const ready = opts.ready !== undefined ? opts.ready : segHasReadyTake(seg);
    if (!ready) errors.push('Record or import a take for this segment first');
  }
  const refs = Array.isArray(opts.refs) ? opts.refs : (seg && Array.isArray(seg.refs) ? seg.refs : null);
  if (refs) {
    const imgs = refs.filter(r => r.kind === 'image').length;
    const vids = refs.filter(r => r.kind === 'video').length;
    const auds = refs.filter(r => r.kind === 'audio').length;
    if (imgs > 9) errors.push('Too many image refs (max 9 for H3 ref2va)');
    if (vids > 3) errors.push('Too many video refs (max 3 for H3 ref2va)');
    if (auds > 3) errors.push('Too many audio refs (max 3 for H3 ref2va)');
  }
  if (seg && !String(seg.text || '').trim()) {
    warnings.push('No spoken line — silent facial performance (voice ref used for prosody only)');
  }
  return { ok: errors.length === 0, errors, warnings };
}

export function splitLongAudioDuration(totalMs, targetMs = PERF_DEFAULT_TARGET_MS) {
  const total = Math.round(Number(totalMs) || 0);
  if (total <= 0) return [];
  if (total < PERF_MIN_MS) return [{ inMs: 0, outMs: PERF_MIN_MS, durMs: PERF_MIN_MS }];
  if (total <= PERF_MAX_MS) return [{ inMs: 0, outMs: total, durMs: total }];
  const target = Math.round(clampNum(targetMs || PERF_DEFAULT_TARGET_MS, PERF_MIN_MS, PERF_MAX_MS));
  let n = Math.max(1, Math.ceil(total / target));
  while (Math.ceil(total / n) > PERF_MAX_MS) n += 1;
  while (n > 1 && Math.floor(total / n) < PERF_MIN_MS) n -= 1;
  const out = [];
  for (let i = 0; i < n; i += 1) {
    const inMs = i === 0 ? 0 : Math.round((total * i) / n);
    const outMs = i + 1 === n ? total : Math.round((total * (i + 1)) / n);
    out.push({ inMs, outMs, durMs: outMs - inMs });
  }
  return out;
}

export function applySilenceSnaps(slices, silenceHintsMs, minMs = PERF_MIN_MS, maxMs = PERF_MAX_MS) {
  const src = Array.isArray(slices) ? slices : [];
  if (!src.length) return [];
  const hints = (Array.isArray(silenceHintsMs) ? silenceHintsMs : [])
    .map(h => Number(h)).filter(h => Number.isFinite(h)).sort((a, b) => a - b);
  const out = src.map(s => ({ ...s }));
  const minS = Math.round(minMs);
  const maxS = Math.round(maxMs);
  for (let i = 1; i < out.length; i += 1) {
    const left = out[i - 1];
    const right = out[i];
    const origB = Number(right.inMs);
    const leftIn = Number(left.inMs);
    const rightOut = Number(right.outMs);
    if (rightOut - leftIn < 2 * minS) continue;
    let lo = Math.max(origB - 600, leftIn + minS, rightOut - maxS);
    let hi = Math.min(origB + 600, rightOut - minS, leftIn + maxS);
    if (lo > hi) { lo = leftIn + minS; hi = rightOut - minS; }
    if (lo > hi) continue;
    let best = null;
    for (const h of hints) {
      if (h < lo || h > hi) continue;
      if (best === null || Math.abs(h - origB) < Math.abs(best - origB)) best = h;
    }
    const nextB = Math.round(best !== null ? best : clampNum(origB, lo, hi));
    left.outMs = nextB;
    left.inMs = leftIn;
    left.durMs = nextB - leftIn;
    right.inMs = nextB;
    right.outMs = rightOut;
    right.durMs = rightOut - nextB;
  }
  return out;
}

export function snapInOutMs(durMs, trimInMs, trimOutMs) {
  const dur = Math.max(0, Math.round(Number(durMs) || 0));
  const minSpan = Math.min(PERF_MIN_MS, dur);
  const maxSpan = Math.min(PERF_MAX_MS, dur);
  let inMs = Math.round(clampNum(trimInMs, 0, dur));
  let outMs = Math.round(clampNum(trimOutMs, 0, dur));
  if (outMs < inMs) { const t = inMs; inMs = outMs; outMs = t; }
  if (outMs - inMs < minSpan) {
    outMs = Math.min(dur, inMs + minSpan);
    inMs = Math.max(0, outMs - minSpan);
  }
  if (outMs - inMs > maxSpan) {
    outMs = Math.min(dur, inMs + maxSpan);
    inMs = Math.max(0, outMs - maxSpan);
  }
  return { inMs, outMs };
}

export function computePeaks(samples, buckets = 240) {
  const n = Math.max(0, Math.floor(Number(buckets) || 0));
  if (n === 0) return [];
  const out = new Array(n).fill(0);
  if (!samples) return out;
  let arr = samples;
  if (typeof ArrayBuffer !== 'undefined' && samples instanceof ArrayBuffer) {
    arr = samples.byteLength % 4 === 0 ? new Float32Array(samples) : new Uint8Array(samples);
  }
  const len = arr.length || 0;
  if (!len) return out;
  const raw = new Array(n).fill(0);
  let globalMax = 0;
  for (let i = 0; i < n; i += 1) {
    const start = Math.floor((i * len) / n);
    const end = Math.max(start + 1, Math.floor(((i + 1) * len) / n));
    let m = 0;
    for (let j = start; j < Math.min(len, end); j += 1) {
      const v = Math.abs(Number(arr[j]) || 0);
      if (v > m) m = v;
    }
    raw[i] = m;
    if (m > globalMax) globalMax = m;
  }
  if (globalMax > 0) {
    for (let i = 0; i < n; i += 1) out[i] = Math.min(1, raw[i] / globalMax);
  }
  return out;
}

export function findSilenceHints(pcm, sampleRate = 48000, winMs = 50) {
  if (!pcm || !pcm.length || !(sampleRate > 0)) return [];
  const win = Math.max(1, Math.round((sampleRate * winMs) / 1000));
  const count = Math.floor(pcm.length / win);
  if (count < 2) return [];
  const rms = [];
  let maxR = 0;
  for (let w = 0; w < count; w += 1) {
    const start = w * win;
    let sum = 0;
    for (let j = 0; j < win; j += 1) {
      const v = Number(pcm[start + j]) || 0;
      sum += v * v;
    }
    const r = Math.sqrt(sum / win);
    rms.push(r);
    if (r > maxR) maxR = r;
  }
  if (maxR <= 1e-7) return [Math.round(((pcm.length / sampleRate) * 1000) / 2)];
  const sorted = rms.slice().sort((a, b) => a - b);
  const p15 = sorted[Math.floor(sorted.length * 0.15)] || 0;
  const minR = sorted[0];
  const thresh = Math.min(p15, Math.max(minR * 1.5, maxR * 0.12));
  const hints = [];
  let runStart = -1;
  const flushRun = (endW) => {
    if (runStart < 0) return;
    const startMs = (runStart * win * 1000) / sampleRate;
    const endMs = (endW * win * 1000) / sampleRate;
    hints.push(Math.round((startMs + endMs) / 2));
    runStart = -1;
  };
  for (let w = 0; w < count; w += 1) {
    if (rms[w] <= thresh) {
      if (runStart < 0) runStart = w;
    } else {
      flushRun(w);
    }
  }
  flushRun(count);
  const spaced = [];
  for (const h of hints) {
    if (!spaced.length || h - spaced[spaced.length - 1] >= 400) spaced.push(h);
  }
  return spaced;
}

function cleanTagText(s, fallback) {
  const clean = String(s === null || s === undefined ? '' : s).replace(/[<>]/g, '').replace(/\s+/g, ' ').trim();
  return clean || fallback;
}

export function buildActingPrompt({
  characterName = 'Character',
  dialogue = '',
  hasScene = false,
  hasVideo = true,
  mode = 'separate',
  cameraPhrase = '',
  note = '',
} = {}) {
  const name = cleanTagText(characterName, 'Character');
  const cam = cleanTagText(cameraPhrase, 'steady medium close-up at eye level, subtle natural handheld breathing, no cuts');
  const cleanNote = cleanTagText(note, '').replace(/[.]+$/, '');
  const line = String(dialogue || '').trim().replace(/"/g, "'");
  const paired = mode === 'paired';
  const sceneClause = hasScene ? ' The setting and lighting match <Picture 2>.' : '';

  let videoClause = '';
  if (hasVideo && paired) {
    videoClause = ` Follow the facial performance in <Video 1> and keep the voice and expression paired in <Video 1>: brow tension, eye blinks and gaze shifts, mouth shape, head tilts and the timing of emotional reactions, while keeping the identity, facial proportions, hair and costume of <Picture 1> consistent.`;
  } else if (hasVideo) {
    videoClause = ` Follow the facial performance in <Video 1>: brow tension, eye blinks and gaze shifts, mouth shape, head tilts and the timing of emotional reactions, while keeping the identity, facial proportions, hair and costume of <Picture 1> consistent.`;
  } else {
    videoClause = ` Match the facial expression and lip movement to the voice and emotional delivery in <Audio 1>, while keeping the identity, facial proportions, hair and costume of <Picture 1> consistent.`;
  }

  let voiceLine = '';
  if (paired && hasVideo) {
    if (line) {
      voiceLine = `${name} speaks "${line}" in sync with the soundtrack <Audio 1> paired with <Video 1>, matching its syllable timing, pauses, breath and emotional delivery. Do not add extra dialogue, words or cuts.`;
    } else {
      voiceLine = `Act with natural facial micro-expressions in sync with the soundtrack <Audio 1> paired with <Video 1> with no spoken dialogue.`;
    }
  } else if (line) {
    voiceLine = `${name} speaks "${line}" in sync with the voice in <Audio 1>, matching its syllable timing, pauses, breath and emotional delivery. Do not add extra dialogue, words or cuts.`;
  } else if (hasVideo) {
    voiceLine = `Act with natural facial micro-expressions following <Video 1> with no spoken dialogue.`;
  } else {
    voiceLine = `Act with natural facial micro-expressions matching the voice in <Audio 1> with no spoken dialogue.`;
  }

  const cameraLine = `Camera: ${cam}. The room, lighting and character identity stay the same throughout.${cleanNote ? ` Performance direction: ${cleanNote}.` : ''}`;
  return `<Picture 1> is ${name}.${sceneClause}${videoClause}\n${voiceLine}\n${cameraLine}`;
}

export function buildActingSlotPlan(opts = {}) {
  const {
    charImageUrl = '', sceneImageUrl = '', perfVideoUrl = '', voiceWavUrl = '',
    characterName = '', voiceWavLabel = '',
  } = opts;
  const refs = [];
  refs.push({ node_id: '', path: charImageUrl || '', role: 'character', kind: 'image', label: characterName || 'Character face' });
  if (sceneImageUrl) refs.push({ node_id: '', path: sceneImageUrl, role: 'scene', kind: 'image', label: 'Scene plate' });
  if (perfVideoUrl) refs.push({ node_id: '', path: perfVideoUrl, role: 'motion_ref', kind: 'video', label: 'Performance video' });
  if (voiceWavUrl) refs.push({ node_id: '', path: voiceWavUrl, role: 'audio_ref', kind: 'audio', label: voiceWavLabel || 'Dialogue voice' });
  return {
    refs,
    perf_img_paths: refs.filter(r => r.kind === 'image').map(r => r.path),
    perf_vid_paths: refs.filter(r => r.kind === 'video').map(r => r.path),
    perf_aud_paths: refs.filter(r => r.kind === 'audio').map(r => r.path),
  };
}

export function buildActingStageItem({
  projectId = '',
  sceneId = '',
  shotId = '',
  aspectRatio = '16:9',
  resolution = 'preview',
  characterName = 'Character',
  charImageUrl = '',
  sceneImageUrl = '',
  perfVideoUrl = '',
  voiceWavUrl = '',
  originalAudioUrl = '',
  voiceWavLabel = '',
  mode = 'separate',
  voiceMode = 'original',
  targetMs = 0,
  dialogue = '',
  cameraPhrase = '',
  note = '',
} = {}) {
  const paired = mode === 'paired';
  const hasVideo = !!perfVideoUrl;
  const slotPlan = buildActingSlotPlan({
    charImageUrl, sceneImageUrl, perfVideoUrl,
    voiceWavUrl: (!paired || !hasVideo) ? voiceWavUrl : '',
    characterName, voiceWavLabel,
  });
  const prompt = buildActingPrompt({
    characterName, dialogue, hasScene: !!sceneImageUrl, hasVideo,
    mode: paired ? 'paired' : 'separate', cameraPhrase, note,
  });
  const effVoiceMode = !paired ? (voiceMode === 'h3_native' ? 'h3_native' : 'original') : 'h3_native';
  const origAudio = effVoiceMode === 'original' ? (originalAudioUrl || voiceWavUrl || '') : '';
  const ms = Math.max(0, Number(targetMs) || 0);
  return {
    kind: 'video',
    shot_id: shotId || '',
    scene_id: sceneId || '',
    model: 'h3-pod-ref-video',
    provider: 'runpod_pod',
    prompt,
    motion_prompt: prompt,
    place_node: true,
    aspect_ratio: aspectRatio || '16:9',
    resolution: resolution || 'preview',
    format: 'mp4',
    refs: slotPlan.refs,
    duration_s: Math.max(1, Math.ceil(ms / 1000)),
    mention_map_json: '',
    ref_target_length: targetLengthForMs(ms),
    voice_mode: effVoiceMode,
    original_audio_path: origAudio,
    perf_preset: 'acting',
    video_action: 'omni',
    count: 1,
  };
}

export const PERF_CLIP_PALETTE = [
  { bg: '#e8eefc', border: '#9db4e6', accent: '#2b4c9b' },
  { bg: '#fdeedd', border: '#e3b47e', accent: '#8f5511' },
  { bg: '#e4f5ec', border: '#8ccfa8', accent: '#1d6b42' },
  { bg: '#f2e8fb', border: '#bda0e2', accent: '#5b35a5' },
  { bg: '#e2f1f8', border: '#8fc4dc', accent: '#1c617e' },
  { bg: '#fbe8ec', border: '#e3a1af', accent: '#9c2f46' },
];

export function timelinePositions(segments, rulerMode = 'scene') {
  let cursor = 0;
  return (segments || []).map((seg) => {
    const dur = segmentDurationMs(seg);
    let start = cursor;
    if (rulerMode === 'source') {
      start = Number(seg.plannedInMs) || 0;
      cursor = Math.max(cursor, start + dur);
    } else {
      start = cursor;
      cursor += dur;
    }
    return { startMs: start, durMs: dur, endMs: start + dur };
  });
}

function fmtTickSec(sec) {
  return Number.isInteger(sec) ? `${sec}s` : `${sec.toFixed(1)}s`;
}

function pickTickStep(pxPerSec) {
  const steps = [0.5, 1, 2, 5, 10, 15, 30, 60];
  for (const s of steps) if (s * pxPerSec >= 58) return s;
  return 60;
}

// DOM renderer for the Segment Timeline card. `container` is a persistent host element.
// state: { segments, selectedId, inputMode, rulerMode ('scene'|'source'), pxPerSec, mp3Peaks,
//          trimInMs, trimOutMs, trimLocked, trimLockNote, tagSummary, canMerge }
// handlers: { onSelect(id), onReorder(from, to), onSplitMid(id), onMergeNext(id), onMove(from, to),
//             onTrimChange(inMs, outMs), onMarkIn(), onMarkOut(), onTogglePlayKept(), onBoundaryChange(idx, ms),
//             onInstruction(text) }
export function renderSegmentTimeline(container, state = {}, handlers = {}) {
  if (!container || typeof document === 'undefined') return null;
  const segs = Array.isArray(state.segments) ? state.segments : [];
  const selectedId = state.selectedId || '';
  const selIdx = Math.max(0, segs.findIndex(s => s.id === selectedId));
  const sel = segs[selIdx] || null;
  const rulerMode = state.rulerMode || (state.inputMode === 'mp3' ? 'source' : 'scene');
  const pxPerSec = clampNum(state.pxPerSec || 64, 12, 400);
  const positions = timelinePositions(segs, rulerMode);
  const lastEnd = positions.length ? Math.max(...positions.map(p => p.endMs)) : 10000;
  const spanMs = Math.max(4000, lastEnd + 1000);
  const trackWidth = Math.max(480, Math.ceil((spanMs / 1000) * pxPerSec) + 48);
  const tickStep = pickTickStep(pxPerSec);

  const clipHtml = positions.map((p, i) => {
    const seg = segs[i];
    const pal = PERF_CLIP_PALETTE[i % PERF_CLIP_PALETTE.length];
    const left = (p.startMs / 1000) * pxPerSec;
    const width = Math.max(18, (p.durMs / 1000) * pxPerSec - 2);
    const over = p.durMs > PERF_MAX_MS;
    const isSel = seg.id === selectedId;
    const durS = (p.durMs / 1000).toFixed(1);
    let statusLabel = 'Estimated';
    if (seg.status === 'recording' || seg.status === 'countdown') statusLabel = 'Recording';
    else if (seg.status === 'importing') statusLabel = 'Importing…';
    else if (seg.status === 'staged') statusLabel = 'Staged';
    else if (seg.segReady || seg.recorded) statusLabel = 'Take ✓';
    return `<div class="perf-tl-clip${isSel ? ' is-selected' : ''}${over ? ' is-over' : ''}" role="button" tabindex="0"
      data-seg-id="${escAttr(seg.id)}" data-index="${i}"
      style="left:${left.toFixed(1)}px;width:${width.toFixed(1)}px;background:${pal.bg};border-color:${pal.border};color:${pal.accent}"
      title="${escAttr(seg.label + ': ' + (seg.text || 'Audio slice') + ' (' + durS + 's)')}">
      <span class="perf-tl-clip-top"><strong>${escHtml(seg.label || 'S' + (i + 1))}</strong><span class="perf-tl-clip-dur">${over ? '&gt;14s' : durS + 's'}</span></span>
      <span class="perf-tl-clip-sub"><i class="perf-tl-dot" style="background:${pal.accent}"></i>${statusLabel}</span>
    </div>`;
  }).join('');

  const boundaryHtml = rulerMode === 'source' ? positions.slice(0, -1).map((p, i) => {
    const left = (p.endMs / 1000) * pxPerSec;
    return `<div class="perf-tl-boundary" data-boundary-index="${i}" style="left:${left.toFixed(1)}px" title="Drag to adjust split on pause (0.5s–14.0s per slice)"></div>`;
  }).join('') : '';

  let ticksHtml = '';
  for (let t = 0; t <= Math.ceil(spanMs / 1000); t += tickStep) {
    const left = (t / 1000) * pxPerSec * 1000;
    if (left > trackWidth) break;
    ticksHtml += `<div class="perf-tl-tick" style="left:${left.toFixed(1)}px"><span>${fmtTickSec(t)}</span></div>`;
  }

  let trimHtml = '';
  if (sel) {
    const maxDur = state.trimMaxDurMs || Math.max(1000, (sel.trimOutMs || 0), (sel.targetMs || 0), (sel.sliceLenMs || 0));
    const snapped = snapInOutMs(maxDur, state.trimInMs ?? sel.trimInMs ?? 0, state.trimOutMs ?? sel.trimOutMs ?? maxDur);
    const keptS = ((snapped.outMs - snapped.inMs) / 1000).toFixed(2);
    const len = targetLengthForMs(snapped.outMs - snapped.inMs);
    const outS = outSecondsForLength(len).toFixed(2);
    const dis = state.trimLocked ? ' disabled' : '';
    trimHtml = `<div class="perf-tl-trim" data-role="trim-strip">
      <span class="perf-tl-trim-title">Trim selected take</span>
      <button type="button" class="perf-btn perf-btn-xs" data-tl-act="mark-in" title="Set In to preview playhead (I)"${dis}>[I]</button>
      <button type="button" class="perf-btn perf-btn-xs" data-tl-act="mark-out" title="Set Out to preview playhead (O)"${dis}>[O]</button>
      <label class="perf-tl-num">In (ms) <input type="number" min="0" step="50" data-role="trim-in-ms" id="perf-trim-in-ms" value="${snapped.inMs}"${dis}></label>
      <label class="perf-tl-num">Out (ms) <input type="number" min="0" step="50" data-role="trim-out-ms" id="perf-trim-out-ms" value="${snapped.outMs}"${dis}></label>
      <button type="button" class="perf-btn perf-btn-xs${state.reviewLoopKept ? ' is-active' : ''}" data-tl-act="play-kept" data-role="play-kept">Play kept range</button>
      <button type="button" class="perf-btn perf-btn-xs" data-tl-act="reset-trim"${dis}>Reset trim</button>
      <span class="perf-tl-kept" data-role="trim-summary">Kept ${keptS}s → H3 ${outS}s (${len}f, &lt;15s ✓)</span>
      ${state.trimLocked ? `<span class="perf-tl-locknote" data-role="trim-lock-note">${escHtml(state.trimLockNote || 'Trim locked for restored take — record a new take or upload file to trim again')}</span>` : ''}
    </div>`;
  }

  const next = sel ? segs[selIdx + 1] : null;
  const combined = sel && next ? segmentDurationMs(sel) + segmentDurationMs(next) : 0;
  const mergeDisabled = !sel || !next || combined > 12000;
  const mergeTitle = !next ? 'No next segment to merge with'
    : combined > 14000 ? `Combined line is ${(combined / 1000).toFixed(1)}s — over the 14.0s hard cap (merge target ≤12.0s)`
      : combined > 12000 ? `Combined line is ${(combined / 1000).toFixed(1)}s — merge is capped at the 12.0s auto target (14.0s hard cap)`
        : `Merge ${sel.label} and ${next.label} into one <15s segment`;
  const selDur = sel ? segmentDurationMs(sel) : 0;
  const canSplit = sel && selDur >= 1000 && selDur / 2 <= PERF_MAX_MS;

  container.innerHTML = `
    <div class="perf-tl-ruler-wrap" data-role="timeline-scroll">
      <div class="perf-tl-track" style="width:${trackWidth}px">
        <div class="perf-tl-ruler" data-role="timeline-ruler">
          <span class="perf-tl-axis-label">${rulerMode === 'source' ? 'MP3 source position' : 'Scene assembly time'}</span>
          ${ticksHtml}
        </div>
        <div class="perf-tl-lane" data-role="timeline-lane" style="width:${trackWidth}px">
          ${rulerMode === 'source' && state.mp3Peaks && state.mp3Peaks.length ? `<canvas class="perf-tl-wave" width="${Math.min(6000, trackWidth)}" height="56"></canvas>` : ''}
          ${clipHtml}
          ${boundaryHtml}
        </div>
      </div>
    </div>
    <div class="perf-tl-selected">
      ${sel ? `<div class="perf-tl-sel-info">
          <span class="perf-tl-sel-badge">${escHtml(sel.label)}</span>
          <span class="perf-tl-sel-tags">${escHtml(state.tagSummary || '')}</span>
          <span class="perf-tl-sel-actions">
            <button type="button" class="perf-btn perf-btn-xs" data-tl-act="move-left"${selIdx === 0 ? ' disabled' : ''}>◂ Move</button>
            <button type="button" class="perf-btn perf-btn-xs" data-tl-act="move-right"${selIdx >= segs.length - 1 ? ' disabled' : ''}>Move ▸</button>
            <button type="button" class="perf-btn perf-btn-xs" data-tl-act="merge" title="${escAttr(mergeTitle)}"${mergeDisabled ? ' disabled' : ''}>Merge with next</button>
            <button type="button" class="perf-btn perf-btn-xs" data-tl-act="split-mid" title="${canSplit ? 'Split into two halves ≥0.5s each' : 'Segment too short to split into two ≥0.5s halves'}"${canSplit ? '' : ' disabled'}>Split at midpoint</button>
          </span>
        </div>` : '<div class="perf-tl-empty">Add or split a script to create &lt;15s segments on the timeline.</div>'}
      ${trimHtml}
    </div>`;

  if (rulerMode === 'source' && state.mp3Peaks && state.mp3Peaks.length) {
    const canvas = container.querySelector('.perf-tl-wave');
    if (canvas && typeof canvas.getContext === 'function') {
      const ctx = canvas.getContext('2d');
      if (ctx) {
        const w = canvas.width, h = canvas.height;
        ctx.clearRect(0, 0, w, h);
        ctx.fillStyle = 'rgba(71, 95, 135, 0.26)';
        const peaks = state.mp3Peaks;
        const mp3TotalMs = state.mp3DurationMs || spanMs;
        for (let x = 0; x < w; x += 2) {
          const tMs = (x / pxPerSec) * 1000;
          if (tMs > mp3TotalMs) break;
          const idx = Math.min(peaks.length - 1, Math.floor((tMs / mp3TotalMs) * peaks.length));
          const amp = Math.max(2, (peaks[idx] || 0) * (h - 8));
          ctx.fillRect(x, (h - amp) / 2, 1.5, amp);
        }
      }
    }
  }

  const notify = (text) => {
    if (typeof handlers.onInstruction === 'function' && text) handlers.onInstruction(text);
  };

  container.onclick = (e) => {
    const actEl = e.target.closest('[data-tl-act]');
    if (actEl && container.contains(actEl)) {
      if (actEl.disabled) return;
      const act = actEl.getAttribute('data-tl-act');
      if (act === 'move-left' && selIdx > 0) handlers.onMove && handlers.onMove(selIdx, selIdx - 1);
      else if (act === 'move-right' && selIdx < segs.length - 1) handlers.onMove && handlers.onMove(selIdx, selIdx + 1);
      else if (act === 'merge' && sel) handlers.onMergeNext && handlers.onMergeNext(sel.id);
      else if (act === 'split-mid' && sel) handlers.onSplitMid && handlers.onSplitMid(sel.id);
      else if (act === 'mark-in') handlers.onMarkIn && handlers.onMarkIn();
      else if (act === 'mark-out') handlers.onMarkOut && handlers.onMarkOut();
      else if (act === 'play-kept') handlers.onTogglePlayKept && handlers.onTogglePlayKept();
      else if (act === 'reset-trim' && sel) handlers.onTrimChange && handlers.onTrimChange(0, state.trimMaxDurMs || selDur);
      return;
    }
    const clipEl = e.target.closest('.perf-tl-clip');
    if (clipEl && container.contains(clipEl) && !container.__perfSuppressClick) {
      const id = clipEl.getAttribute('data-seg-id');
      if (id) handlers.onSelect && handlers.onSelect(id);
    }
  };

  container.onchange = (e) => {
    const t = e.target;
    if (!sel || !t || t.disabled) return;
    const role = t.getAttribute && t.getAttribute('data-role');
    if (role === 'trim-in-ms' || role === 'trim-out-ms') {
      const inEl = container.querySelector('[data-role="trim-in-ms"]');
      const outEl = container.querySelector('[data-role="trim-out-ms"]');
      const inMs = inEl ? Number(inEl.value) : sel.trimInMs;
      const outMs = outEl ? Number(outEl.value) : sel.trimOutMs;
      handlers.onTrimChange && handlers.onTrimChange(inMs, outMs);
    }
  };

  container.onkeydown = (e) => {
    const clipEl = e.target.closest && e.target.closest('.perf-tl-clip');
    if (clipEl && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      handlers.onSelect && handlers.onSelect(clipEl.getAttribute('data-seg-id'));
    }
  };

  // Pointer interactions: horizontal clip drag reorder (>5px threshold) and MP3 slice boundary drag.
  container.onpointerdown = (e) => {
    if (e.button !== 0) return;
    const boundaryEl = e.target.closest && e.target.closest('.perf-tl-boundary');
    const clipEl = e.target.closest && e.target.closest('.perf-tl-clip');
    if (!boundaryEl && !clipEl) return;
    const startX = e.clientX;
    const lane = container.querySelector('.perf-tl-lane');
    if (!lane) return;
    const laneRect = lane.getBoundingClientRect();
    const bIdx = boundaryEl ? Number(boundaryEl.getAttribute('data-boundary-index')) : -1;
    const fromIndex = clipEl ? Number(clipEl.getAttribute('data-index')) : -1;
    let moved = false;
    let lastTarget = fromIndex;
    let lastBoundaryMs = bIdx >= 0 ? positions[bIdx].endMs : 0;

    const onMove = (ev) => {
      const dx = ev.clientX - startX;
      if (Math.abs(dx) > 5) moved = true;
      if (!moved) return;
      if (boundaryEl && bIdx >= 0) {
        const orig = positions[bIdx].endMs;
        const prevStart = positions[bIdx].startMs;
        const nextEnd = positions[bIdx + 1] ? positions[bIdx + 1].endMs : orig + 2000;
        const nextStartForMax = positions[bIdx + 1] ? positions[bIdx + 1].startMs : orig;
        const lo = Math.max(orig - 6000, prevStart + PERF_MIN_MS, (positions[bIdx + 1] ? positions[bIdx + 1].endMs : nextEnd) - PERF_MAX_MS);
        const hi = Math.min(orig + 6000, nextEnd - PERF_MIN_MS, prevStart + PERF_MAX_MS, nextStartForMax + PERF_MAX_MS - PERF_MIN_MS);
        const cand = clampNum(orig + (dx / pxPerSec) * 1000, Math.min(lo, hi), hi);
        lastBoundaryMs = Math.round(cand);
        boundaryEl.style.left = `${((lastBoundaryMs / 1000) * pxPerSec).toFixed(1)}px`;
        notify(`Boundary at ${(lastBoundaryMs / 1000).toFixed(2)}s — release to re-slice adjacent clips`);
      } else if (clipEl) {
        clipEl.classList.add('is-dragging');
        const pointerMs = ((ev.clientX - laneRect.left) / pxPerSec) * 1000;
        let bestIdx = 0;
        let bestDist = Infinity;
        positions.forEach((p, idx) => {
          if (idx === fromIndex) return;
          const center = p.startMs + p.durMs / 2;
          const d = Math.abs(pointerMs - center);
          if (d < bestDist) { bestDist = d; bestIdx = idx; }
        });
        lastTarget = bestIdx;
        segs.forEach((s, idx) => {
          const el = lane.querySelector(`.perf-tl-clip[data-index="${idx}"]`);
          if (el) el.classList.toggle('is-drop-target', idx === lastTarget && lastTarget !== fromIndex);
        });
      }
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      lane.querySelectorAll('.is-drop-target').forEach(el => el.classList.remove('is-drop-target'));
      if (clipEl) clipEl.classList.remove('is-dragging');
      if (moved) {
        container.__perfSuppressClick = true;
        setTimeout(() => { container.__perfSuppressClick = false; }, 50);
        if (boundaryEl && bIdx >= 0) handlers.onBoundaryChange && handlers.onBoundaryChange(bIdx, lastBoundaryMs);
        else if (clipEl && lastTarget !== fromIndex && fromIndex >= 0) handlers.onReorder && handlers.onReorder(fromIndex, lastTarget);
      }
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  return { trackWidth, tickStep, positions };
}

function escHtml(s) {
  return String(s === null || s === undefined ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function escAttr(s) { return escHtml(s); }

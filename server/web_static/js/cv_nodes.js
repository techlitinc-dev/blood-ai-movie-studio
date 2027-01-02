import { api, esc, icon, toast, mediaUrl, fmtDur, STATUS_META } from './api.js';
import { S } from './state.js';
import { downloadTextFile } from './ui_ext.js';
import {
  CV, extraFor, nodeColor, isSectionCollapsed, isDarkHex, tintHex, takeForNode, genForNode,
  entityInfo, nodeDims, isDraftTake, nodePrompt, nodeDisplayTitle, shotForNode, sizeLabel,
  visibleNodesForRender, isGeomLocked, resolveImageSrc, resolveVideoSrc, resolveAudioInfo,
  modelLabel, modelInfo, costLabel, genExactCostLabel, runBatchAndSync, runBatch, toastWithUndo, getPrefs, undoCanvasLocal,
  openColorRowAt, svgIconRaw, isMediaUrl,
} from './cv_util.js';
import { formatMoneyMicros } from './cv_image_studio.js';
import { podProgressInfo, podSigTag, findAbcVariantGroup } from './cv_video_panel.js';
import { promptEnhCardHtml, enhNodePreviewSig, refreshEnhCardsDom } from './prompt_enh_ui.js';
import { guideNodeCardHtml, guideNodeSig } from './guide_nodes_ui.js';

const COPY_IC = svgIconRaw('<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>', 12);
const HEART_IC = svgIconRaw('<path d="M12 20s-7-4.3-7-9.5A3.5 3.5 0 0 1 12 8a3.5 3.5 0 0 1 7 2.5C19 15.7 12 20 12 20z"/>', 14);
const DUP_IC = svgIconRaw('<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>', 14);
const EXPAND_IC = svgIconRaw('<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/>', 13);
const DOWN_IC = svgIconRaw('<path d="M12 4v12M7 11l5 5 5-5M5 20h14"/>', 14);
const CIRCLE_CHECK = svgIconRaw('<circle cx="12" cy="12" r="8"/><path d="M9 12l2 2 4-4"/>', 20);
const PENCIL_IC = svgIconRaw('<path d="M4 20l4-1L19 8l-3-3L5 16z"/>', 12);
const LOOP_IC = svgIconRaw('<path d="M17 2l4 4-4 4"/><path d="M3 11V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4"/><path d="M21 13v2a3 3 0 0 1-3 3H3"/>', 12);
const STEP_PREV_IC = svgIconRaw('<path d="M6 5v14M19 6l-9 6 9 6z"/>', 12);
const STEP_NEXT_IC = svgIconRaw('<path d="M18 5v14M5 6l9 6-9 6z"/>', 12);
const FULLSCREEN_IC = svgIconRaw('<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/>', 11);

if (typeof document !== 'undefined' && !document.getElementById('cv-shot-unified-style')) {
  const st = document.createElement('style');
  st.id = 'cv-shot-unified-style';
  st.textContent = `
    .cv-shot-acts { display:flex; gap:4px; margin-top:6px; padding:0; cursor:default; }
    .cv-shot-acts button { flex:1; min-width:0; font-size:10.5px; font-weight:600; line-height:1.2; padding:4px 3px; border:1px solid #e5e7eb; border-radius:5px; background:#f8fafc; color:#1f2937; cursor:pointer; }
    .cv-shot-acts button:hover { background:#eff6ff; border-color:#bfdbfe; color:#1e40af; }
    .cv-shot-st-pill { padding:2px 7px !important; font-size:10px; font-weight:600; color:#1f2937; gap:4px; }
    .cv-shot-meta-sub { display:flex; align-items:center; gap:5px; flex-wrap:wrap; font-size:10px; color:#4b5563; margin-top:3px; }
    .cv-shot-lock-pill { background:#fef3c7; color:#92400e; border:1px solid #fde68a; border-radius:4px; padding:1px 5px; font-weight:600; }
    .cv-take-shot-line { display:flex; align-items:center; gap:5px; margin-bottom:3px; }
    .cv-take-shot-badge { display:inline-flex; align-items:center; gap:4px; font-size:10px; font-weight:600; line-height:1.2; padding:2px 6px; border-radius:4px; background:#eff6ff; color:#1e40af; border:1px solid #bfdbfe; max-width:100%; }
    .cv-take-sel-star { color:#b45309; font-size:12px; line-height:1; }
    button.cv-take-shot-badge, button.cv-mark-shot-btn { cursor:pointer; font-family:inherit; }
    button.cv-take-shot-badge:hover { background:#dbeafe; border-color:#93c5fd; }
    .cv-mark-shot-btn { display:inline-flex; align-items:center; gap:4px; font-size:10.5px; font-weight:600; line-height:1.2; padding:3px 8px; border-radius:5px; background:#eff6ff; color:#1d4ed8; border:1px solid #bfdbfe; }
    .cv-mark-shot-btn:hover { background:#dbeafe; border-color:#93c5fd; }
  `;
  document.head.appendChild(st);
}

let takeCountCacheSource = null;
let takeCountByShot = new Map();
function succeededTakeCountForShot(shotId) {
  if (takeCountCacheSource !== CV.takes) {
    takeCountCacheSource = CV.takes;
    takeCountByShot = new Map();
    for (const t of CV.takes.values()) {
      if (t && t.shot_id && t.status === 'succeeded') takeCountByShot.set(t.shot_id, (takeCountByShot.get(t.shot_id) || 0) + 1);
    }
  }
  return takeCountByShot.get(shotId) || 0;
}

function selectedTakeIdForShotRow(r, kind) {
  if (!r) return '';
  if (kind === 'video') return r.video_take_id || '';
  if (kind === 'sketch') return r.sketch_take_id || '';
  return r.frame_take_id || '';
}

function isVideoUrlStr(s) {
  return /\.(mp4|webm|mov|mkv)(\?|$)/i.test(String(s || ''));
}

function placeholderCostLabel(g) {
  const m = g && modelInfo(g.model);
  if ((g && g.provider === 'local') || (m && m.provider === 'local') || (g && g.model === 'studio_animatic')) return 'Free · local';
  const cents = (g && Number(g.est_cost_cents)) || 0;
  if (cents > 0) return formatMoneyMicros(cents * 10000) + ' est.';
  if (m && Number(m.cost_usd_micros) > 0) return formatMoneyMicros(Number(m.cost_usd_micros)) + ' est.';
  return 'Est. n/a';
}

function escAttr(v) { return esc(v); }

function isImageNodeKind(n) {
  return n.kind === 'gen_frame' || n.kind === 'gen_image' || n.kind === 'image_ref';
}

function isVideoNodeKind(n) {
  return n.kind === 'gen_video' || n.kind === 'video_ref';
}

function isMediaNodeKind(n) {
  return isImageNodeKind(n) || isVideoNodeKind(n);
}

function isAudioNodeKind(n, t) {
  return n.kind === 'audio_ref' || n.kind === 'gen_audio' || !!(t && t.kind === 'audio');
}

function isPromptLinkedNote(n) {
  if (n.kind !== 'text_note') return false;
  return CV.edges.some(e => e.src_id === n.id && e.role === 'prompt');
}

function promptEdgeForNote(n) {
  return CV.edges.find(e => e.src_id === n.id && e.role === 'prompt') || null;
}

function genStateForCard(n) {
  const t = takeForNode(n);
  const g = genForNode(n);
  const gSt = g ? g.status : '';
  const tSt = t ? t.status : '';
  const status = gSt || tSt || '';
  const active = ['queued', 'submitted', 'running'].includes(status);
  const staged = (status === 'staged') || (!status && !t && (n.kind === 'gen_frame' || n.kind === 'gen_image' || n.kind === 'gen_video'));
  const failed = status === 'failed' || status === 'cancelled' || (tSt === 'failed' && !t.asset_path);
  const hasImg = isImageNodeKind(n) ? !!resolveImageSrc(n) : false;
  return { t, g, status, active, staged: staged && !(t && t.asset_path && t.status === 'succeeded') && !hasImg, failed, hasImg };
}

function metaLine(n) {
  const t = takeForNode(n);
  const g = genForNode(n);
  const modelRaw = (t && t.model) || (g && g.model) || '';
  const ml = modelLabel(modelRaw);
  const d = nodeDims(n, t, g);
  const w = d.w || 1280, h = d.h || 720;
  const durMs = (t && t.duration_ms) || (g && g.duration_ms) || 0;
  const parts = [];
  if (ml) parts.push(`<span class="cv-meta-model">${esc(ml)}</span>`);
  parts.push(`<span class="cv-meta-dims" data-meta-dims="${esc(n.id)}">${w} × ${h}px</span>`);
  if (isVideoNodeKind(n) || durMs > 0 && (t && t.kind === 'video')) parts.push(`<span class="cv-meta-dur" data-meta-dur="${esc(n.id)}">${esc(fmtDur(durMs))}</span>`);
  return parts.join('<span class="cv-meta-pipe">|</span>');
}

function promptBlockHtml(n, promptText) {
  if (!promptText) return '';
  const open = CV.expandedPrompts.has(n.id);
  const isLong = promptText.length > 150 || promptText.split('\n').length > 3;
  return `<div class="cv-prompt-wrap">
    <div class="cv-prompt-row">
      <div class="cv-prompt-txt ${open ? 'open' : ''}" title="${escAttr(promptText)}">${esc(promptText)}</div>
      <button type="button" class="cv-mini-ic cv-copy-prompt" data-act="copy-prompt" title="Copy prompt">${COPY_IC}</button>
    </div>
    ${isLong ? `<button type="button" class="cv-show-more" data-act="toggle-prompt">${open ? 'Show less' : 'Show more'} ${icon(open ? 'chevD' : 'chevD', 11)}</button>` : ''}
  </div>`;
}

function nodeTopToolbarHtml(n, titleText) {
  const isFav = Number(extraFor(n.id).favorite || 0) === 1;
  const heartSvg = `<svg width="14" height="14" viewBox="0 0 24 24" fill="${isFav ? '#e5484d' : 'none'}" stroke="${isFav ? '#e5484d' : 'currentColor'}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20s-7-4.3-7-9.5A3.5 3.5 0 0 1 12 8a3.5 3.5 0 0 1 7 2.5C19 15.7 12 20 12 20z"/></svg>`;
  const showFolder = !isAudioNodeKind(n, takeForNode(n)) && n.kind !== 'section' && n.kind !== 'text_label';
  return `<div class="cv-topbar-node" data-stop-drag="1">
    <button type="button" class="cv-tb-btn cv-fav-btn ${isFav ? 'is-fav' : ''}" data-act="favorite" title="${isFav ? 'Remove from favorites' : 'Favorite'}">${heartSvg}</button>
    <span class="cv-tb-kind-ic">${icon(n.kind === 'gen_video' || n.kind === 'video_ref' ? 'video' : 'image', 14)}</span>
    <button type="button" class="cv-tb-title-btn" data-act="rename" title="Rename card">${esc(titleText.slice(0, 34))}</button>
    <span class="cv-tb-pencil" data-act="rename" title="Rename card">${PENCIL_IC}</span>
    <span class="cv-tb-flex"></span>
    ${showFolder ? `<button type="button" class="cv-tb-btn" data-act="folder" title="Add to folder">${icon('folder', 14)}</button>` : ''}
    <button type="button" class="cv-tb-btn" data-act="download" title="Download">${DOWN_IC}</button>
    <button type="button" class="cv-tb-btn" data-act="fullscreen" title="Fullscreen view">${EXPAND_IC}</button>
    <button type="button" class="cv-tb-btn" data-act="dup" title="Duplicate (Ctrl+D)">${DUP_IC}</button>
    <span class="cv-tb-sep"></span>
    <button type="button" class="cv-tb-btn" data-act="del" title="Remove from canvas">${icon('x', 14)}</button>
  </div>`;
}

function hoverActionsHtml(n) {
  const isVid = isVideoNodeKind(n);
  const btns = [];
  if (!isVid) btns.push(`<button type="button" class="cv-ha-btn" data-act="animate" title="Generate video from this frame">${icon('video', 13)}<span>Animate</span></button>`);
  btns.push(`<button type="button" class="cv-ha-btn" data-act="wire-ref" title="Use as reference — drag or click to wire">${icon('link', 13)}<span>Use ref</span></button>`);
  btns.push(`<button type="button" class="cv-ha-btn" data-act="download" title="Download">${icon('download', 13)}</button>`);
  if (isVid) btns.push(`<button type="button" class="cv-ha-btn" data-act="extract-menu" title="Extract frame">${icon('frame', 13)}<span>Frame</span></button>`);
  if (isVid && findAbcVariantGroup(n).some(it => it.url)) btns.push(`<button type="button" class="cv-ha-btn" data-act="compare-takes" title="Compare A/B/C variant takes"><span>A/B/C</span></button>`);
  if (isVid) btns.push(`<button type="button" class="cv-ha-btn" data-act="open-video-panel" title="Video settings">${icon('settings', 13)}<span>Video</span></button>`);
  btns.push(`<button type="button" class="cv-ha-btn" data-act="retry" title="Re-run / Regenerate">${icon('undo', 13)}</button>`);
  return `<div class="cv-hover-actions" data-stop-drag="1">${btns.join('')}</div>`;
}

function mediaCardHtml(n) {
  const st = genStateForCard(n);
  const { t, g } = st;
  const isVid = isVideoNodeKind(n);
  let srcImg = isVid ? ((t && t.thumb_path) ? mediaUrl(t.thumb_path) : (resolveImageSrc(n) || '')) : resolveImageSrc(n);
  if (srcImg && isVideoUrlStr(srcImg)) srcImg = '';
  const titleText = nodeDisplayTitle(n);
  const promptText = nodePrompt(n);
  const draft = isDraftTake(n, t, g) || (g && modelLabel(g.model).toLowerCase().includes('draft'));
  const busy = CV.busyNodes.get(n.id);
  let boxInner = '';
  if (srcImg) boxInner += `<img class="cv-media-img" src="${escAttr(srcImg)}" draggable="false" alt="" />`;
  else if (isVideoNodeKind(n) && resolveVideoSrc(n)) boxInner = `<div class="cv-vid-poster-fallback"></div>`;

  if (draft) boxInner += `<span class="cv-draft-badge">Draft</span>`;
  if (t && t.in_use) boxInner += `<span class="cv-inuse-badge">In cut</span>`;
  let shotBadgeHtml = '';
  const canMarkVideoShot = n.kind === 'gen_video' && t && !t._synth && t.id && t.status === 'succeeded' && !!t.asset_path;
  if ((n.kind === 'gen_frame' || n.kind === 'gen_video') && t && t.shot_id) {
    const tShot = CV.shots.get(t.shot_id) || null;
    const tRow = tShot ? (tShot.row || tShot) : null;
    const shotNumLabel = tRow && tRow.shot_number !== undefined && tRow.shot_number !== '' ? `Shot ${tRow.shot_number}` : 'Shot';
    const ptr = selectedTakeIdForShotRow(tRow, t.kind || (isVid ? 'video' : 'frame'));
    const isSelInShot = tRow ? (!!ptr && ptr === t.id) : !!(t.in_use === 1 || t.in_use === true);
    const tip = isSelInShot ? 'Selected take in shot' : 'Candidate take — click to assign or move shot';
    const inner = `${esc(shotNumLabel)}${isSelInShot ? '<span class="cv-take-sel-star" title="Selected take in shot">★</span>' : ''}`;
    const badgeInner = canMarkVideoShot
      ? `<button type="button" class="cv-take-shot-badge" data-act="mark-shot" data-stop-drag="1" title="${escAttr(tip)} — click to change shot">${inner}</button>`
      : `<span class="cv-take-shot-badge" title="${escAttr(tip)}">${inner}</span>`;
    shotBadgeHtml = `<div class="cv-take-shot-line" data-stop-drag="1">${badgeInner}</div>`;
  } else if (canMarkVideoShot) {
    shotBadgeHtml = `<div class="cv-take-shot-line" data-stop-drag="1"><button type="button" class="cv-mark-shot-btn" data-act="mark-shot" data-stop-drag="1" title="Mark as shot — choose a scene and add this video as a shot">${icon('board', 11)}<span>Mark as shot</span></button></div>`;
  }

  if (busy) {
    boxInner += `<div class="cv-state-overlay cv-busy-ov"><div class="cv-spinner"></div><b>${esc(busy)}</b></div>`;
  } else if (st.active) {
    const isPodGen = !!(g && (g.provider === 'runpod_pod' || g.provider_job_id === 'pod_wait'));
    const podInfo = isPodGen ? podProgressInfo(g) : null;
    let lbl = ((g && (g.status === 'queued' || g.status === 'submitted')) || (t && t.status === 'queued')) && (!g || g.provider_job_id !== 'pod_wait') ? 'Queued…' : 'Rendering…';
    if (podInfo) lbl = podInfo.label;
    const p = g && g.progress ? (g.progress > 1 ? g.progress : g.progress * 100) : 0;
    boxInner += `<div class="cv-state-overlay cv-running-ov">
      <div class="cv-run-state-card">
        <div class="cv-spinner"></div><b>${esc(lbl)}</b>
        ${podInfo && podInfo.sub ? `<div class="vp-pod-sub">${esc(podInfo.sub)}</div>` : ''}
        ${p > 0 ? `<div class="cv-prog-track"><div class="cv-prog-fill" style="width:${Math.min(100, Math.max(2, p))}%"></div></div><span class="cv-prog-pct">${Math.round(p)}%</span>` : '<div class="cv-shimmer-bar"></div>'}
        ${g ? `<button type="button" class="cv-cancel-link" data-act="cancel-gen" data-gid="${esc(g.id)}">Cancel</button>` : ''}
      </div>
    </div>`;
  } else if (st.failed && (!srcImg || (isVid && !(t && t.status === 'succeeded' && t.asset_path)))) {
    const err = (g && g.error) || (t && t.error) || 'Generation failed';
    const errStr = String(err);
    const mdl = modelInfo((g && g.model) || (t && t.model) || '');
    const amode = (mdl && mdl.video_audio_mode) || '';
    const modLike = /flag|blocked|safety|moderation|audio/i.test(errStr);
    const noAudioBtn = modLike && amode.startsWith('toggle_')
      ? `<button type="button" class="cv-run-pill small vp-noaudio-btn" data-act="retry-no-audio" title="Retry with generate_audio=false">Turn sound off &amp; retry</button>` : '';
    const alwaysHint = modLike && amode === 'always'
      ? `<div class="vp-fail-hint">H3 sound cannot be turned off — strip sound after render once picture succeeds or try different prompt.</div>` : '';
    const toggleHint = noAudioBtn ? `<div class="vp-fail-hint">Audio/moderation flag — retry with sound off to isolate picture.</div>` : '';
    boxInner += `<div class="cv-state-overlay cv-fail-ov">
      <div class="cv-fail-card"><div class="cv-fail-title">Generation failed</div><div class="cv-fail-msg vp-fail-msg" title="${escAttr(errStr)}">${esc(errStr.slice(0, isVid ? 420 : 180))}</div>
      ${toggleHint}${alwaysHint}
      <div class="cv-fail-btns vp-fail-btns"><button type="button" class="cv-run-pill small" data-act="retry">Retry</button>${noAudioBtn}</div></div>
    </div>`;
  } else if (st.staged || (!st.hasImg && isImageNodeKind(n) && !t && !srcImg)) {
    const cost = g ? (isVid ? placeholderCostLabel(g) : genExactCostLabel(g)) : 'Free';
    const canImgPanel = !isVid && isImageNodeKind(n) && (!t || t.kind !== 'video');
    if (isVid) {
      const vpTitle = (n.title || '').trim() || ((g && g.model === 'h3-pod-ref-video') ? 'Omni Reference' : 'Image to Video');
      const vpSub = (n.body && n.body.trim()) || 'Ready to generate video';
      const ml = modelLabel((g && g.model) || (t && t.model) || '') || 'Video model';
      const d = nodeDims(n, t, g);
      const durMs = (g && g.duration_ms) || (t && t.duration_ms) || 5000;
      const durTxt = `${(durMs / 1000).toFixed(2).replace(/\.00$/, '')}s`;
      const summary = `${ml} · ${durTxt}${d.w && d.h ? ` · ${d.w}×${d.h}` : ''}`;
      boxInner += `<div class="cv-staged-box vp-staged-box">
        <div class="vp-placeholder-card">
          <div class="vp-ph-icon">${CIRCLE_CHECK}</div>
          <div class="vp-ph-title">${esc(vpTitle)}</div>
          <div class="vp-ph-sub">${esc(vpSub)}</div>
          <div class="vp-ph-meta" title="${escAttr(summary)}">${esc(summary)}</div>
          ${promptText ? `<div class="vp-ph-prompt" title="${escAttr(promptText)}">${esc(promptText)}</div>` : ''}
          <div class="vp-ph-actions" data-stop-drag="1">
            <button type="button" class="vp-ph-run" data-act="run-gen" data-gid="${esc(g ? g.id : '')}" data-stop-drag="1" title="Run staged video generation">${icon('play', 11)} <span>Run</span><em>${esc(cost)}</em></button>
            <button type="button" class="vp-ph-gear" data-act="open-video-panel" title="Video settings — Frame to Video / Omni Reference" data-stop-drag="1">${icon('settings', 15)}</button>
          </div>
          <button type="button" class="vp-ph-settings-link" data-act="open-video-panel" data-stop-drag="1">Frame / Omni settings</button>
        </div>
      </div>`;
    } else {
      const kindTitle = n.title || 'Image';
      const subTitle = n.title && n.title.includes('Camera') ? 'Ready to change camera angle' : 'Ready to generate image';
      boxInner += `<div class="cv-staged-box ${srcImg ? 'over-img' : ''}">
        <div class="cv-staged-center">
          <div class="cv-staged-ic">${icon('image', 24)}</div>
          <b>${esc(kindTitle)}</b>
          <span>${esc(subTitle)}</span>
          <div class="cv-staged-run-row">
            <button type="button" class="cv-run-pill" data-act="run-gen" data-gid="${esc(g ? g.id : '')}" data-stop-drag="1">${icon('play', 11)} <span>Run</span><em>${esc(cost)}</em></button>
            ${canImgPanel ? `<button type="button" class="cv-staged-set-btn" data-act="open-img-panel" title="Image generation settings" data-stop-drag="1">${icon('settings', 14)}</button>` : ''}
          </div>
        </div>
      </div>`;
    }
  } else if (!srcImg && isImageNodeKind(n) && (t && t.status === 'succeeded')) {
    boxInner += `<div class="cv-state-overlay"><div class="muted">Image unavailable</div><button type="button" class="btn sm" data-act="retry">Retry</button></div>`;
  }

  if (!st.staged && !st.active && !busy && (srcImg || (isVid && resolveVideoSrc(n)))) boxInner += hoverActionsHtml(n);

  const footMeta = isImageNodeKind(n) && !promptText
    ? `<div class="cv-img-foot-title" title="${escAttr(titleText)}">${esc(titleText)}</div><div class="cv-meta-line">${metaLine(n)}</div>`
    : `<div class="cv-meta-line">${metaLine(n)}</div>`;
  const foot = isVid && st.staged ? '' : `<div class="cv-media-footer">${shotBadgeHtml}${footMeta}${promptBlockHtml(n, promptText)}</div>`;
  const linkedBadge = n.kind === 'gen_frame' || n.kind === 'gen_video'
    ? (CV.edges.some(e => e.dst_id === n.id && e.role === 'prompt' && CV.nodes.get(e.src_id) && CV.nodes.get(e.src_id).kind === 'text_note') ? `<div class="cv-linked-pill" title="Prompt linked from text note">${icon('link', 11)} Linked</div>` : '') : '';

  return `${nodeTopToolbarHtml(n, titleText)}
    <div class="cv-media-card">
      <div class="cv-media-box">${boxInner}${linkedBadge}</div>
      ${foot}
    </div>
    <div class="cv-port-in" data-port-in="${esc(n.id)}" title="Input reference wire"></div>
    <div class="cv-port-out" data-port-out="${esc(n.id)}" title="Drag to connect wire">${icon('plus', 11)}</div>`;
}

function noteHtml(n) {
  const col = nodeColor(n.id) || '#f0efbd';
  const dark = isDarkHex(col);
  const fg = dark ? '#ffffff' : '#191919';
  const bg = col;
  const sel = S.canvasSel.has(n.id);
  const presetDots = `<div class="cv-note-swatches" data-stop-drag="1">${['#f4d7bf', '#d2ecec', '#eab3c4', '#b6dc6c', '#f0efbd'].map(c =>
    `<button type="button" class="cv-nsw ${col.toLowerCase() === c.toLowerCase() ? 'active' : ''}" data-note-color="${c}" style="background:${c}" title="Note color"></button>`).join('')}
    <button type="button" class="cv-nsw cv-nsw-plus" data-act="note-color" title="Custom color…">+</button></div>`;
  const link = promptEdgeForNote(n);
  const linkedNoteHtml = link
    ? `<div class="cv-note-linked-line" data-stop-drag="1">${icon('link', 11)} <span>Prompt linked</span> <button type="button" data-act="disconnect-prompt" data-eid="${esc(link.id)}">Disconnect</button></div>`
    : '';
  return `<div class="cv-note-box" style="background:${bg};color:${fg};border-color:${dark ? 'rgba(255,255,255,0.25)' : 'rgba(20,20,20,0.28)'}">
    <div class="cv-note-drag-bar" title="Drag note to move · drag card edges too"><span>⋮⋮</span></div>
    <button type="button" class="cv-note-x" data-act="del" title="Remove note">×</button>
    ${n.title ? `<div class="cv-note-heading" style="color:${fg}">${esc(n.title)}</div>` : ''}
    <textarea class="cv-note-ta" data-note-ta="${esc(n.id)}" placeholder="Click to add text..." spellcheck="true" style="color:${fg}">${esc(CV.localNoteText && CV.localNoteText.has(n.id) ? CV.localNoteText.get(n.id) : (n.body || ''))}</textarea>
    ${linkedNoteHtml}
    <div class="cv-note-foot-tools" data-stop-drag="1">
      <button type="button" class="cv-note-tool" data-act="note-color" title="Color">${icon('sun', 13)}</button>
      <button type="button" class="cv-note-tool" data-act="dup" title="Duplicate note">${DUP_IC}</button>
      <button type="button" class="cv-note-tool" data-act="link-note" title="Connect prompt wire to a generation">${icon('link', 13)}</button>
      <button type="button" class="cv-note-tool" data-act="open-gen-panel" title="Generation settings panel">${icon('panel', 13)}</button>
    </div>
  </div>
  ${presetDots}
  <div class="cv-note-hovermenu" data-stop-drag="1">
    <button type="button" class="cv-nh-item" data-act="gen-img">${icon('image', 16)}<span>Generate Image</span></button>
    <button type="button" class="cv-nh-item" data-act="edit-merge">${icon('layers', 16)}<span>Edit &amp; Merge</span></button>
    <button type="button" class="cv-nh-item" data-act="gen-vid">${icon('play', 16)}<span>Generate Video</span></button>
  </div>
  <div class="cv-port-out" data-port-out="${esc(n.id)}" title="Drag to connect prompt / reference">${icon('plus', 11)}</div>
  <div class="cv-port-in" data-port-in="${esc(n.id)}"></div>`;
}

function labelHtml(n) {
  const darkTheme = getPrefs().theme === 'dark';
  return `<div class="cv-label-box" style="color:${darkTheme ? '#f5f3ee' : '#191919'}">
    <div class="cv-label-grip" title="Drag to move label">⠿</div>
    <textarea class="cv-label-ta" data-label-ta="${esc(n.id)}" placeholder="Text" spellcheck="false" style="color:${darkTheme ? '#f5f3ee' : '#191919'}">${esc(n.body || n.title || '')}</textarea>
  </div>
  <div class="cv-port-out" data-port-out="${esc(n.id)}"></div>`;
}

function shotCardHtml(n) {
  const sv = shotForNode(n);
  const r = sv && (sv.row || sv);
  let src = '';
  if (sv) src = sv.frame_asset || sv.sketch_asset || '';
  if (!src) {
    for (const t of CV.takes.values()) {
      if (t.shot_id === n.ref_id && t.status === 'succeeded' && (t.thumb_path || t.asset_path) && t.kind !== 'video') { src = t.thumb_path || t.asset_path; break; }
    }
  }
  const url = src ? mediaUrl(src) : '';
  const stMeta = STATUS_META[r && r.status] || STATUS_META.todo;
  const scene = CV.shots.size && r ? (S.sceneTiles || []).map(x => x.row || x).find(s => s.id === r.scene_id) : null;
  const scNum = scene ? scene.scene_num : '';
  const shotNum = r ? r.shot_number : '?';
  const titleText = n.title || (scNum ? `Sc ${scNum} · Shot ${shotNum}` : `Shot ${shotNum}`);
  const sz = r ? sizeLabel(r.size) : '';
  const takeCount = succeededTakeCountForShot(n.ref_id);
  const locked = !!(r && (Number(r.lock_frame) || Number(r.lock_video)));
  const shotAttrs = `data-cv-shot-id="${esc(n.ref_id)}" data-node-id="${esc(n.id)}" data-stop-drag="1"`;
  return `${nodeTopToolbarHtml(n, titleText)}
    <div class="cv-media-card cv-shot-card">
      <div class="cv-media-box">
        ${url ? `<img class="cv-media-img" src="${escAttr(url)}" draggable="false" loading="lazy" alt="" />` : `<div class="cv-ent-placeholder">${icon('film', 30)}</div>`}
        <div class="cv-shot-badges">
          <span class="cv-shot-num-pill">${esc(scNum ? `${scNum}.${shotNum}` : `#${shotNum}`)}</span>
          <span class="cv-shot-st-pill" title="${esc(stMeta.label)}"><span class="status-dot ${stMeta.cls}"></span></span>
        </div>
      </div>
      <div class="cv-media-footer">
        <div class="cv-shot-title-line"><b>Sc ${esc(scNum || '—')} · Shot ${esc(shotNum)}</b>${sz ? `<span class="cv-muted-sep">·</span><span>${esc(sz)}</span>` : ''}</div>
        <div class="cv-shot-meta-sub"><span>${esc(stMeta.label)}</span><span>·</span><span>${takeCount} take${takeCount === 1 ? '' : 's'}</span>${locked ? '<span class="cv-shot-lock-pill">Locked</span>' : ''}</div>
        ${r && r.description ? `<div class="cv-shot-desc">${esc(r.description)}</div>` : ''}
        <div class="cv-shot-dbl-hint">Double-click for Takes</div>
        <div class="cv-shot-acts" data-stop-drag="1">
          <button type="button" data-cv-shot-act="frame" ${shotAttrs} title="Generate frame candidates for this shot">Frame</button>
          <button type="button" data-cv-shot-act="video" ${shotAttrs} title="Generate video candidates for this shot">Video</button>
          <button type="button" data-cv-shot-act="takes" ${shotAttrs} title="Open takes for this shot">Takes</button>
          <button type="button" data-cv-shot-act="details" ${shotAttrs} title="Open shot details">Details</button>
        </div>
      </div>
    </div>
    <div class="cv-port-in" data-port-in="${esc(n.id)}"></div>
    <div class="cv-port-out" data-port-out="${esc(n.id)}"></div>`;
}

function entityCardHtml(n) {
  const ent = entityInfo(n) || { title: n.title || n.kind, sub: n.kind, img: '' };
  const titleText = ent.title || nodeDisplayTitle(n);
  return `${nodeTopToolbarHtml(n, titleText)}
    <div class="cv-media-card cv-ent-card">
      <div class="cv-media-box">
        ${ent.img ? `<img class="cv-media-img" src="${escAttr(ent.img)}" draggable="false" loading="lazy" alt="" />` : `<div class="cv-ent-placeholder">${icon(n.kind === 'prop_card' ? 'frame' : n.kind === 'location_card' ? 'map' : 'users', 34)}<span>${esc(titleText.slice(0, 1).toUpperCase())}</span></div>`}
        <span class="cv-ent-kind-badge">${esc(ent.sub.split(' · ')[0])}</span>
      </div>
      <div class="cv-media-footer">
        <div class="cv-ent-name">${esc(titleText)}</div>
        <div class="cv-ent-sub">${esc(ent.sub)}</div>
      </div>
    </div>
    <div class="cv-port-in" data-port-in="${esc(n.id)}"></div>
    <div class="cv-port-out" data-port-out="${esc(n.id)}"></div>`;
}

function audioCardHtml(n) {
  const info = resolveAudioInfo(n);
  const title = n.title || (info.asset && info.asset.name) || 'Audio';
  return `<div class="cv-aud-card">
    <div class="cv-aud-top">
      <span class="cv-aud-title" title="${escAttr(title)}">${esc(title)}</span>
      <button type="button" class="cv-tb-btn" data-act="download" title="Download audio">${icon('download', 13)}</button>
    </div>
    <div class="cv-wave-wrap" data-wave-wrap="${esc(n.id)}" data-stop-drag="1" title="Click or drag to scrub audio">
      <canvas class="cv-wave-cv" width="640" height="120"></canvas>
    </div>
    <div class="cv-aud-bottom" data-stop-drag="1">
      <button type="button" class="cv-aud-play" data-act="aud-toggle" title="Play / pause">${icon('play', 13)}</button>
      <span class="cv-aud-time" data-aud-time="${esc(n.id)}">0:00 / ${esc(shortDur(info.durationMs))}</span>
      <span class="cv-aud-spacer"></span>
      <button type="button" class="cv-tb-btn" data-act="del" title="Remove audio card">${icon('x', 13)}</button>
    </div>
  </div>
  <div class="cv-port-out" data-port-out="${esc(n.id)}"></div>`;
}

function shortDur(ms) {
  if (!ms) return '0:00';
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function stageSceneCardHtml(n) {
  const s = (CV.stageScenes && CV.stageScenes.get(n.ref_id)) || null;
  const title = n.title || (s && s.name) || '3D Scene';
  const thumb = (s && s.thumb_path) || '';
  const cams = (s && s.camera_count) || 1;
  const poster = thumb
    ? `<img class="cv-media-img" src="${escAttr(mediaUrl(thumb))}" draggable="false" alt="" style="object-fit:cover;background:#eef0f4" />`
    : `<div style="display:flex;flex-direction:column;align-items:center;justify-content:center;height:180px;background:linear-gradient(135deg,#eef1f6,#dfe5ee);color:#394150"><div style="font-size:34px;font-weight:700;letter-spacing:-1px">3D</div><div style="font-size:11.5px;color:#5b6575;margin-top:2px">Stage blockout</div></div>`;
  return `${nodeTopToolbarHtml(n, title)}
    <div class="cv-media-card" style="position:relative">
      <div class="cv-media-box" style="position:relative;background:#eef1f6">${poster}
        <div style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;background:linear-gradient(to bottom,rgba(255,255,255,0.06),rgba(20,24,30,0.2));pointer-events:none">
          <div style="text-align:center;pointer-events:auto" data-stop-drag="1">
            <div style="font-size:13px;font-weight:700;color:#fff;text-shadow:0 1px 4px rgba(0,0,0,.5);margin-bottom:6px">Direct Scene</div>
            <button type="button" class="btn sm primary" data-act="open-3d-stage" data-stop-drag="1" style="box-shadow:0 4px 14px rgba(0,0,0,.24)">Open in 3D Stage</button>
          </div>
        </div>
      </div>
      <div class="cv-media-footer cv-fb-body" style="display:flex;align-items:center;justify-content:space-between;gap:6px">
        <span class="cv-kind-chip">3D Stage</span>
        <span style="font-size:10.5px;color:#5b6575">${cams} camera${cams === 1 ? '' : 's'} · rev ${s ? s.rev : 1}</span>
      </div>
    </div>
    <div class="cv-port-out" data-port-out="${esc(n.id)}"></div>`;
}

function fallbackCardHtml(n) {
  const rawImg = resolveImageSrc(n);
  const img = rawImg && !isVideoUrlStr(rawImg) ? rawImg : '';
  const bodyTxt = n.body && !isMediaUrl(n.body) ? n.body : '';
  return `${nodeTopToolbarHtml(n, n.title || n.kind)}
    <div class="cv-media-card cv-fallback-card">
      ${img ? `<div class="cv-media-box"><img class="cv-media-img" src="${escAttr(img)}" draggable="false" alt="" /></div>` : ''}
      <div class="cv-media-footer cv-fb-body">
        <span class="cv-kind-chip">${esc(n.kind)}</span>
        ${n.title ? `<div class="cv-ent-name">${esc(n.title)}</div>` : ''}
        ${bodyTxt ? `<div class="cv-fb-text">${esc(bodyTxt)}</div>` : ''}
      </div>
    </div>
    <div class="cv-port-out" data-port-out="${esc(n.id)}"></div>`;
}

function sectionHtml(n, collapsed, memberCount) {
  const rawCol = nodeColor(n.id) || '#f4d7bf';
  const bg = tintHex(rawCol, isDarkHex(rawCol) ? 0.35 : (collapsed ? 0.95 : 0.78));
  const title = n.title || 'Section';
  return `<div class="cv-sec-frame" style="background:${bg};height:${collapsed ? 48 : Math.max(80, n.h)}px"></div>
    <div class="cv-sec-pill" style="background:${collapsed ? tintHex(rawCol, 0.95) : '#ffffff'}">
      <span class="cv-sec-grip" title="Drag section">⠿</span>
      <button type="button" class="cv-sec-btn" data-act="sec-collapse" title="${collapsed ? 'Expand section' : 'Collapse section'}">${icon(collapsed ? 'chevR' : 'chevD', 15)}</button>
      <input type="text" class="cv-sec-title" data-sec-title="${esc(n.id)}" value="${escAttr(title)}" maxlength="140" spellcheck="false" title="Click to rename section" />
      ${collapsed ? `<span class="cv-sec-count">${memberCount}</span>` : ''}
      <button type="button" class="cv-sec-dot" data-act="sec-color" style="background:${rawCol}" title="Section color"></button>
      <button type="button" class="cv-sec-btn" data-act="sec-lock" title="${n.locked ? 'Unlock section' : 'Lock section'}">${icon(n.locked ? 'lock' : 'unlock', 14)}</button>
      <button type="button" class="cv-sec-btn cv-sec-x" data-act="sec-del" title="Remove section frame (keeps nodes)">×</button>
    </div>`;
}

function nodeSig(n) {
  const t = takeForNode(n);
  const g = genForNode(n);
  const te = n.ref_id ? CV.takeExtras.get(n.ref_id) : null;
  const ent = entityInfo(n);
  const a = isAudioNodeKind(n, t) ? resolveAudioInfo(n) : null;
  const sv = n.kind === 'shot_card' ? shotForNode(n) : null;
  const pe = n.kind === 'text_note' ? promptEdgeForNote(n) : null;
  const stg = n.kind === 'stage_scene' && CV.stageScenes ? CV.stageScenes.get(n.ref_id) : null;
  return JSON.stringify([
    n.kind, n.ref_id, n.parent_id, n.locked, n.title || '',
    nodeColor(n.id), isSectionCollapsed(n.id), Number(extraFor(n.id).favorite || 0),
    t ? [t.id, t.status, t.asset_path, t.thumb_path, t.prompt, t.model, t.error, t.duration_ms, t.label, t.in_use, t.shot_id || '',
      (t.shot_id && CV.shots.get(t.shot_id)) ? [((CV.shots.get(t.shot_id).row || {}).frame_take_id || ''), ((CV.shots.get(t.shot_id).row || {}).video_take_id || ''), ((CV.shots.get(t.shot_id).row || {}).sketch_take_id || ''), ((CV.shots.get(t.shot_id).row || {}).shot_number || '')] : ''] : '',
    te ? [te.width, te.height, te.is_draft] : '',
    g ? [g.id, g.status, g.progress, g.error, g.model, g.prompt, g.est_cost_cents, g.params_json || '', g.provider_job_id || '', podSigTag(g)] : '',
    n.body || '', isVideoNodeKind(n) ? findAbcVariantGroup(n).filter(x => x.url).length : 0,
    resolveImageSrc(n), isVideoNodeKind(n) ? resolveVideoSrc(n) : '',
    a ? [a.src, a.durationMs, a.asset ? a.asset.peaks_json : ''] : '',
    ent ? [ent.title, ent.img, ent.sub] : '',
    sv ? [sv.row.status, sv.row.size, sv.row.description, sv.frame_asset, sv.sketch_asset, sv.row.lock_frame, sv.row.lock_video, succeededTakeCountForShot(n.ref_id)] : '',
    CV.expandedPrompts.has(n.id), CV.busyNodes.get(n.id) || '', pe ? pe.id : '',
    n.kind === 'prompt_enh' ? enhNodePreviewSig(n.id) + '|' + CV.edges.filter(e => e.dst_id === n.id && e.role === 'prompt').map(e => e.src_id).join(',') : '',
    n.kind === 'guide_node' ? guideNodeSig(n) : '',
    stg ? [stg.rev, stg.thumb_path, stg.camera_count, stg.name] : '',
  ]);
}

function countDirectMembers(secId) {
  let c = 0;
  for (const n of CV.nodes.values()) if (n.parent_id === secId) c++;
  return c;
}

function ensureCardClass(el, n) {
  let cls = 'cv-node';
  if (n.kind === 'section') cls += ' cv-sec';
  else if (n.kind === 'text_note') cls += ' cv-note';
  else if (n.kind === 'text_label') cls += ' cv-label';
  else if (n.kind === 'prompt_enh') cls += ' cv-card cv-prompt-enh';
  else if (n.kind === 'guide_node') cls += ' cv-card cv-guide-node';
  else if (isAudioNodeKind(n, takeForNode(n))) cls += ' cv-audio';
  else if (isMediaNodeKind(n) || n.kind === 'shot_card' || entityInfo(n) || n.kind === 'stage_scene') cls += ' cv-card';
  else cls += ' cv-fallback';
  el.className = cls;
}

function syncNodeTextFields(el, n) {
  const ta = el.querySelector('.cv-note-ta, .cv-label-ta');
  if (ta && document.activeElement !== ta) {
    const want = n.kind === 'text_label' ? (n.body || n.title || '') : (n.body || '');
    if (ta.value !== want) ta.value = want;
  }
  const ti = el.querySelector('[data-sec-title]');
  if (ti && document.activeElement !== ti && ti.value !== (n.title || 'Section')) ti.value = n.title || 'Section';
}

function viewportCullNodes(vis) {
  const shell = CV.shellEl || document.getElementById('canvas-shell');
  if (!shell) return vis;
  const cam = S.canvasCam || { x: 0, y: 0, zoom: 1 };
  const z = cam.zoom || 1;
  const vw = (shell.clientWidth || window.innerWidth || 1200) / z;
  const vh = (shell.clientHeight || window.innerHeight || 800) / z;
  const marginX = vw * 0.6, marginY = vh * 0.6;
  const x0 = cam.x - marginX, y0 = cam.y - marginY;
  const x1 = cam.x + vw + marginX, y1 = cam.y + vh + marginY;

  const exemptIds = new Set();
  const drag = CV.drag;
  if (drag) {
    if (Array.isArray(drag.ids)) for (const id of drag.ids) if (id) exemptIds.add(id);
    for (const k of ['id', 'nodeId', 'primaryId']) {
      if (typeof drag[k] === 'string' && drag[k]) exemptIds.add(drag[k]);
    }
  }
  if (S.canvasSel && S.canvasSel.size <= 50) {
    for (const id of S.canvasSel) exemptIds.add(id);
  }
  const activeEl = document.activeElement;

  return vis.filter(n => {
    if (exemptIds.has(n.id)) return true;
    const el = CV.domNodes.get(n.id);
    if (el && activeEl && el.contains(activeEl)) return true;
    const w = Number(n.w) || 280;
    const h = (n.kind === 'section' && isSectionCollapsed(n.id)) ? 48 : (Number(n.h) || 180);
    return (n.x + w >= x0 && n.x <= x1 && n.y + h >= y0 && n.y <= y1);
  });
}

export function syncNodesDom() {
  const world = document.getElementById('cv-world');
  if (!world) return;
  const domVis = viewportCullNodes(visibleNodesForRender());
  const domIds = new Set(domVis.map(n => n.id));
  const seenDom = new Set();

  // Remove stale nodes
  for (const [id, el] of CV.domNodes) {
    if (!domIds.has(id) || !el.isConnected) {
      if (el.parentNode) el.parentNode.removeChild(el);
      CV.domNodes.delete(id);
    }
  }

  const ordered = [];
  for (const n of domVis) {
    let el = CV.domNodes.get(n.id);
    if (!el || !el.isConnected) {
      el = document.createElement('div');
      el.dataset.nid = n.id;
      el.dataset.sig = '';
      world.appendChild(el);
      CV.domNodes.set(n.id, el);
    }
    seenDom.add(n.id);
    ordered.push(el);

    const sel = S.canvasSel.has(n.id);
    const hl = CV.highlight && CV.highlight.nodeId === n.id && Date.now() < CV.highlight.until;
    ensureCardClass(el, n);
    if (sel) el.classList.add('cv-selected');
    if (n.locked) el.classList.add('cv-locked');
    if (n.kind === 'section' && isSectionCollapsed(n.id)) el.classList.add('cv-collapsed');
    if (hl) el.classList.add('cv-flash');
    if (CV.pickRef) el.classList.add('cv-pickable');

    el.style.left = `${n.x}px`;
    el.style.top = `${n.y}px`;
    el.style.width = `${Math.max(24, n.w)}px`;
    el.style.height = `${n.kind === 'section' && isSectionCollapsed(n.id) ? 48 : Math.max(30, n.h)}px`;
    el.dataset.locked = n.locked ? '1' : '0';

    const sig = nodeSig(n);
    if (el.dataset.sig !== sig) {
      // Preserve focused input/textarea inside node if innerHTML rebuild is unavoidable
      const ae = document.activeElement;
      let focusInfo = null;
      if (ae && el.contains(ae) && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA')) {
        focusInfo = { cls: ae.className, start: ae.selectionStart, end: ae.selectionEnd };
      }
      if (n.kind === 'section') el.innerHTML = sectionHtml(n, isSectionCollapsed(n.id), countDirectMembers(n.id));
      else if (n.kind === 'text_note') el.innerHTML = noteHtml(n);
      else if (n.kind === 'text_label') el.innerHTML = labelHtml(n);
      else if (isAudioNodeKind(n, takeForNode(n))) el.innerHTML = audioCardHtml(n);
      else if (isMediaNodeKind(n)) el.innerHTML = mediaCardHtml(n);
      else if (n.kind === 'shot_card') el.innerHTML = shotCardHtml(n);
      else if (entityInfo(n)) el.innerHTML = entityCardHtml(n);
      else if (n.kind === 'stage_scene') el.innerHTML = stageSceneCardHtml(n);
      else if (n.kind === 'prompt_enh') el.innerHTML = promptEnhCardHtml(n);
      else if (n.kind === 'guide_node') el.innerHTML = guideNodeCardHtml(n);
      else el.innerHTML = fallbackCardHtml(n);
      el.dataset.sig = sig;
      if (focusInfo) {
        const target = el.querySelector('.' + String(focusInfo.cls).split(' ').filter(Boolean).join('.'));
        if (target) {
          target.focus({ preventScroll: true });
          try { target.setSelectionRange(focusInfo.start, focusInfo.end); } catch {}
        }
      }
    }
    syncNodeTextFields(el, n);
    if (n.kind === 'audio_ref' || n.kind === 'gen_audio' || isAudioNodeKind(n, takeForNode(n))) {
      drawAudioWave(n.id);
    }
  }

  // Maintain DOM order matching z-order (sections bottom, cards on top) with minimal moves so focused editors stay put
  for (let i = 0; i < ordered.length; i++) {
    const el = ordered[i];
    if (world.children[i] !== el) world.insertBefore(el, world.children[i] || null);
  }

  // Clean pooled video entries for nodes no longer mounted
  for (const [id] of CV.videoPool) {
    if (!domIds.has(id)) removeVideoEntry(id);
  }
  for (const [id, entry] of CV.audioPool) {
    if (!CV.nodes.has(id)) { try { entry.audio.pause(); } catch {} entry.audio.remove(); CV.audioPool.delete(id); }
  }

  syncVideoPool(domVis);
  syncHandles();
  syncMediaPositions();
  if (CV.nodes.size) {
    let hasPe = false;
    for (const n of CV.nodes.values()) if (n.kind === 'prompt_enh') { hasPe = true; break; }
    if (hasPe) refreshEnhCardsDom();
  }
}

function handlesHtmlFor(n) {
  const corners = ['nw', 'ne', 'sw', 'se'];
  return corners.map(c => `<div class="cv-handle cv-h-${c}" data-rh="${c}" data-rh-node="${esc(n.id)}"></div>`).join('');
}

export function syncHandles() {
  const layer = document.getElementById('cv-handles-layer');
  const shell = document.getElementById('canvas-shell');
  if (!layer || !shell) return;
  const want = new Map();
  for (const id of S.canvasSel) {
    const n = CV.nodes.get(id);
    if (!n) continue;
    if (n.kind === 'section') {
      if (n.locked) continue;
    } else if (isGeomLocked(n)) continue;
    // Skip if hidden by collapsed parent section
    const el = CV.domNodes.get(id);
    if (!el) continue;
    want.set(id, n);
  }
  for (const child of Array.from(layer.children)) {
    if (!want.has(child.dataset.rhNodeWrap)) child.remove();
  }
  const rShell = shell.getBoundingClientRect();
  for (const [id, n] of want) {
    let wrap = Array.from(layer.children).find(c => c.dataset.rhNodeWrap === id);
    const sx = (n.x - S.canvasCam.x) * S.canvasCam.zoom;
    const sy = (n.y - S.canvasCam.y) * S.canvasCam.zoom;
    const sw = n.w * S.canvasCam.zoom;
    const sh = (n.kind === 'section' && isSectionCollapsed(n.id) ? 48 : n.h) * S.canvasCam.zoom;
    if (!wrap) {
      wrap = document.createElement('div');
      wrap.className = 'cv-handle-wrap';
      wrap.dataset.rhNodeWrap = id;
      wrap.innerHTML = handlesHtmlFor(n);
      layer.appendChild(wrap);
    }
    wrap.style.left = `${sx}px`;
    wrap.style.top = `${sy}px`;
    wrap.style.width = `${sw}px`;
    wrap.style.height = `${sh}px`;
  }
}

// ---------------- Video pool ----------------

function videoPoolHost() {
  return document.getElementById('cv-media-layer');
}

function buildVideoEntry(n, src) {
  const slot = document.createElement('div');
  slot.className = 'cv-video-slot';
  slot.dataset.vidNode = n.id;
  slot.innerHTML = `
    <video class="cv-pooled-video" muted loop playsinline preload="metadata"></video>
    ${isDraftBadgeSlot(n) ? `<span class="cv-draft-badge cv-vslot-draft">Draft</span>` : ''}
    <button type="button" class="cv-vid-center-play" title="Play / pause">${icon('play', 22)}</button>
    <div class="cv-vid-extra-bar">
      <div class="cv-vx-group">
        <input type="range" class="cv-vx-vol" min="0" max="1" step="0.05" value="0" title="Volume (slide above 0 to unmute)" />
        <button type="button" class="cv-vx-btn on" data-vx="loop" title="Loop playback (on)">${LOOP_IC}</button>
        <button type="button" class="cv-vx-btn" data-vx="prev" title="Previous frame (-1/24s)">${STEP_PREV_IC}</button>
        <button type="button" class="cv-vx-btn" data-vx="next" title="Next frame (+1/24s)">${STEP_NEXT_IC}</button>
        <select class="cv-vx-rate" title="Playback speed"><option value="0.5">0.5x</option><option value="1" selected>1x</option><option value="1.5">1.5x</option><option value="2">2x</option></select>
        <button type="button" class="cv-vx-btn" data-vx="fs" title="Fullscreen video">${FULLSCREEN_IC}</button>
      </div>
    </div>
    <div class="cv-vid-controls">
      <button type="button" class="cv-vc-play" title="Play / pause">${icon('play', 11)}</button>
      <input type="range" class="cv-vc-scrub" min="0" max="1000" step="1" value="0" />
      <span class="cv-vc-time">0:00</span>
      <button type="button" class="cv-vc-mute" title="Mute / unmute">${icon('audio', 12)}</button>
    </div>
    <div class="cv-vid-err" style="display:none">Can't play video</div>`;
  const video = slot.querySelector('video');
  const centerBtn = slot.querySelector('.cv-vid-center-play');
  const playBtn = slot.querySelector('.cv-vc-play');
  const scrub = slot.querySelector('.cv-vc-scrub');
  const muteBtn = slot.querySelector('.cv-vc-mute');
  const timeEl = slot.querySelector('.cv-vc-time');
  const errEl = slot.querySelector('.cv-vid-err');
  const volInput = slot.querySelector('.cv-vx-vol');
  const loopBtn = slot.querySelector('[data-vx="loop"]');
  const rateSel = slot.querySelector('.cv-vx-rate');

  const entry = { slot, video, src, autoPlaying: false, userPaused: false, scrubbing: false, nodeId: n.id, loop: true };

  const refreshChrome = () => {
    const playing = !video.paused && !video.ended;
    centerBtn.style.display = playing ? 'none' : 'flex';
    playBtn.innerHTML = icon(playing ? 'pause' : 'play', 11);
    muteBtn.style.opacity = video.muted ? '0.55' : '1';
    if (volInput && document.activeElement !== volInput) volInput.value = String(video.muted ? 0 : video.volume);
    if (loopBtn) {
      loopBtn.classList.toggle('on', !!video.loop);
      loopBtn.title = video.loop ? 'Loop playback (on)' : 'Loop playback (off)';
    }
    if (!entry.scrubbing && video.duration && isFinite(video.duration)) {
      scrub.value = String(Math.round((video.currentTime / video.duration) * 1000));
    }
    const durSec = video.duration && isFinite(video.duration) ? video.duration * 1000 : 0;
    timeEl.textContent = shortDur(video.currentTime * 1000) + (durSec ? '/' + shortDur(durSec) : '');
    updateVideoCardMeta(n.id, video);
  };

  const togglePlay = () => {
    if (video.paused || video.ended) {
      entry.userPaused = false;
      video.play().catch(() => {});
    } else {
      entry.userPaused = true;
      entry.autoPlaying = false;
      video.pause();
    }
  };

  centerBtn.addEventListener('click', e => { e.stopPropagation(); togglePlay(); });
  playBtn.addEventListener('click', e => { e.stopPropagation(); togglePlay(); });
  muteBtn.addEventListener('click', e => {
    e.stopPropagation();
    video.muted = !video.muted;
    if (!video.muted && video.volume === 0) video.volume = 0.5;
    refreshChrome();
  });
  if (volInput) {
    volInput.addEventListener('input', e => {
      e.stopPropagation();
      const v = Math.max(0, Math.min(1, Number(volInput.value) || 0));
      video.volume = v;
      video.muted = v <= 0;
      muteBtn.style.opacity = video.muted ? '0.55' : '1';
    });
    volInput.addEventListener('click', e => e.stopPropagation());
  }
  if (loopBtn) loopBtn.addEventListener('click', e => {
    e.stopPropagation();
    entry.loop = !video.loop;
    video.loop = entry.loop;
    refreshChrome();
  });
  const stepFrame = dir => {
    const doStep = () => {
      entry.userPaused = true;
      entry.autoPlaying = false;
      video.pause();
      const maxT = video.duration && isFinite(video.duration) ? Math.max(0, video.duration - 0.001) : 3600;
      const cur = Number(video.currentTime) || 0;
      video.currentTime = Math.max(0, Math.min(maxT, cur + dir / 24));
      refreshChrome();
    };
    if (video.readyState >= 1) doStep();
    else { video.load(); video.addEventListener('loadedmetadata', doStep, { once: true }); }
  };
  const prevBtn = slot.querySelector('[data-vx="prev"]');
  const nextBtn = slot.querySelector('[data-vx="next"]');
  const fsBtn = slot.querySelector('[data-vx="fs"]');
  if (prevBtn) prevBtn.addEventListener('click', e => { e.stopPropagation(); stepFrame(-1); });
  if (nextBtn) nextBtn.addEventListener('click', e => { e.stopPropagation(); stepFrame(1); });
  if (rateSel) rateSel.addEventListener('change', e => {
    e.stopPropagation();
    video.playbackRate = Number(rateSel.value) || 1;
  });
  if (fsBtn) fsBtn.addEventListener('click', e => {
    e.stopPropagation();
    try {
      const p = video.requestFullscreen ? video.requestFullscreen() : (slot.requestFullscreen ? slot.requestFullscreen() : null);
      if (p && typeof p.catch === 'function') p.catch(() => {});
    } catch {}
  });
  video.addEventListener('volumechange', refreshChrome);
  video.addEventListener('click', e => {
    e.stopPropagation();
    if (slotDownPos && Math.hypot(e.clientX - slotDownPos.x, e.clientY - slotDownPos.y) > 5) return;
    togglePlay();
  });
  scrub.addEventListener('input', () => {
    entry.scrubbing = true;
    if (video.duration && isFinite(video.duration)) video.currentTime = (Number(scrub.value) / 1000) * video.duration;
  });
  scrub.addEventListener('change', () => { entry.scrubbing = false; });
  video.addEventListener('play', refreshChrome);
  video.addEventListener('pause', refreshChrome);
  video.addEventListener('timeupdate', refreshChrome);
  video.addEventListener('loadedmetadata', () => { refreshChrome(); syncMediaPositions(); });
  video.addEventListener('error', () => { errEl.style.display = 'block'; });

  let slotDownPos = null;
  slot.addEventListener('pointerdown', e => {
    const inCtl = e.target && e.target.closest && e.target.closest('button, input, select, .cv-vid-controls, .cv-vid-extra-bar');
    if (inCtl) {
      e.stopPropagation();
      return;
    }
    slotDownPos = { x: e.clientX, y: e.clientY };
    if (document.activeElement && slot.contains(document.activeElement) && document.activeElement.blur) {
      try { document.activeElement.blur(); } catch {}
    }
  });
  slot.addEventListener('dblclick', e => { e.stopPropagation(); });
  slot.addEventListener('mouseenter', () => {
    if (getPrefs().playHover && video.paused && !entry.userPaused) {
      entry.autoPlaying = true;
      video.play().catch(() => {});
    }
  });
  slot.addEventListener('mouseleave', () => {
    if (entry.autoPlaying && !video.paused) {
      video.pause();
      entry.autoPlaying = false;
    }
  });

  video.src = src;
  video.muted = true;
  video.loop = true;
  refreshChrome();
  return entry;
}

function isDraftBadgeSlot(n) {
  return isDraftTake(n, takeForNode(n), genForNode(n));
}

function updateVideoCardMeta(nodeId, video) {
  const el = CV.domNodes.get(nodeId);
  if (!el) return;
  const vw = video.videoWidth, vh = video.videoHeight;
  const d = nodeDims(CV.nodes.get(nodeId) || {}, takeForNode(CV.nodes.get(nodeId) || {}), genForNode(CV.nodes.get(nodeId) || {}));
  const w = vw || d.w, h = vh || d.h;
  const dimsEl = el.querySelector('[data-meta-dims]');
  if (dimsEl && w && h) dimsEl.textContent = `${w} × ${h}px`;
  const durEl = el.querySelector('[data-meta-dur]');
  if (durEl && video.duration && isFinite(video.duration)) durEl.textContent = fmtDur(video.duration * 1000);
}

function removeVideoEntry(id) {
  const entry = CV.videoPool.get(id);
  if (!entry) return;
  try { entry.video.pause(); } catch {}
  try { entry.video.removeAttribute('src'); entry.video.load(); } catch {}
  entry.slot.remove();
  CV.videoPool.delete(id);
}

function syncVideoPool(vis) {
  const host = videoPoolHost();
  if (!host) return;
  for (const n of vis) {
    if (!isVideoNodeKind(n)) continue;
    const src = resolveVideoSrc(n);
    if (!src) { removeVideoEntry(n.id); continue; }
    let entry = CV.videoPool.get(n.id);
    if (!entry) {
      entry = buildVideoEntry(n, src);
      host.appendChild(entry.slot);
      CV.videoPool.set(n.id, entry);
    } else if (entry.src !== src) {
      entry.src = src;
      entry.video.src = src;
      entry.video.load();
    }
    const sel = S.canvasSel.has(n.id);
    entry.slot.classList.toggle('cv-sel', sel);
    // Keep visible even while paused; hide only when media box hidden
    entry.slot.style.display = '';
  }
}

export function syncMediaPositions() {
  if (!CV.videoPool.size) return;
  for (const [id, entry] of CV.videoPool) {
    const el = CV.domNodes.get(id);
    const n = CV.nodes.get(id);
    if (!el || !n) { entry.slot.style.display = 'none'; continue; }
    const box = el.querySelector('.cv-media-box');
    if (!box || el.querySelector('.cv-staged-box, .cv-state-overlay')) { entry.slot.style.display = 'none'; continue; }
    const collapsed = n.kind === 'section' && isSectionCollapsed(n.id);
    if (collapsed || !box.offsetWidth || !box.offsetHeight) {
      entry.slot.style.display = 'none';
      continue;
    }
    entry.slot.style.display = '';
    entry.slot.style.left = `${n.x + box.offsetLeft}px`;
    entry.slot.style.top = `${n.y + box.offsetTop}px`;
    entry.slot.style.width = `${box.offsetWidth}px`;
    entry.slot.style.height = `${box.offsetHeight}px`;
  }
}

// ---------------- Audio pool & waveforms ----------------

function getAudioEntry(n) {
  const info = resolveAudioInfo(n);
  if (!info.src) return null;
  let entry = CV.audioPool.get(n.id);
  if (!entry) {
    const audio = new Audio();
    audio.preload = 'metadata';
    const host = document.getElementById('cv-audio-pool-host') || document.body;
    audio.style.display = 'none';
    host.appendChild(audio);
    entry = { audio, src: info.src, durationMs: info.durationMs };
    audio.addEventListener('timeupdate', () => updateAudioUi(n.id));
    audio.addEventListener('play', () => updateAudioUi(n.id));
    audio.addEventListener('pause', () => updateAudioUi(n.id));
    audio.addEventListener('loadedmetadata', () => {
      if (entry.durationMs === 0 && isFinite(audio.duration)) {
        entry.durationMs = audio.duration * 1000;
        updateAudioUi(n.id);
      }
    });
    CV.audioPool.set(n.id, entry);
  }
  if (entry.src !== info.src) {
    entry.audio.pause();
    entry.src = info.src;
  }
  if (entry.audio.getAttribute('src') !== info.src) entry.audio.src = info.src;
  return entry;
}

function parsePeaks(peaksJson) {
  if (!peaksJson) return null;
  try {
    const arr = typeof peaksJson === 'string' ? JSON.parse(peaksJson) : peaksJson;
    if (Array.isArray(arr) && arr.length >= 4) return arr;
  } catch {}
  return null;
}

function drawAudioWave(nodeId) {
  const n = CV.nodes.get(nodeId);
  const el = CV.domNodes.get(nodeId);
  if (!n || !el) return;
  const canvas = el.querySelector('.cv-wave-cv');
  if (!canvas) return;
  const info = resolveAudioInfo(n);
  const peaks = parsePeaks(info.asset && info.asset.peaks_json);
  const ctx = canvas.getContext && canvas.getContext('2d');
  if (!ctx) return;
  const W = canvas.width || 640, H = canvas.height || 120;
  ctx.clearRect(0, 0, W, H);
  const mid = Math.round(H / 2);
  const accent = getPrefs().theme === 'dark' ? '#e8e4da' : '#262523';
  const silentCol = getPrefs().theme === 'dark' ? 'rgba(255,255,255,0.25)' : 'rgba(30,30,30,0.28)';

  if (!peaks || peaks.length < 4) {
    // Flat honest baseline + small neutral ticks — never fake random bars
    ctx.strokeStyle = silentCol;
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(4, mid); ctx.lineTo(W - 4, mid); ctx.stroke();
    for (let x = 12; x < W - 8; x += 16) {
      ctx.fillStyle = silentCol;
      ctx.fillRect(x, mid - 2, 2, 4);
    }
  } else {
    const pairs = Math.floor(peaks.length / 2);
    const bars = Math.min(210, Math.max(24, Math.floor(W / 4)));
    const colW = W / bars;
    let maxAbs = 1000;
    for (let i = 0; i < peaks.length; i++) { const v = Math.abs(Number(peaks[i]) || 0); if (v > maxAbs) maxAbs = v; }
    for (let b = 0; b < bars; b++) {
      const p0 = Math.floor((b / bars) * pairs);
      const p1 = Math.max(p0 + 1, Math.floor(((b + 1) / bars) * pairs));
      let lo = 0, hi = 0;
      for (let p = p0; p < p1 && p < pairs; p++) {
        const mn = Number(peaks[2 * p]) || 0, mx = Number(peaks[2 * p + 1]) || 0;
        if (mn < lo) lo = mn;
        if (mx > hi) hi = mx;
      }
      const yTop = mid - (hi / maxAbs) * (mid - 6);
      const yBot = mid - (lo / maxAbs) * (mid - 6);
      const x = Math.floor(b * colW + 0.5);
      const h = Math.max(2, yBot - yTop);
      ctx.fillStyle = 'rgba(35,35,35,0.42)';
      ctx.fillRect(x, yTop, Math.max(1.5, colW * 0.48), h);
    }
  }

  const entry = CV.audioPool.get(nodeId);
  const audio = entry ? entry.audio : null;
  const dur = (audio && isFinite(audio.duration) && audio.duration) ? audio.duration : (info.durationMs / 1000);
  const cur = audio ? audio.currentTime : 0;
  if (dur > 0 && cur > 0) {
    const px = Math.min(W - 2, Math.max(1, (cur / dur) * W));
    ctx.fillStyle = '#1f1e1c';
    ctx.fillRect(px - 1.5, 0, 3, H);
  }
  updateAudioTimeLabelOnly(nodeId, cur, dur);
}

function updateAudioTimeLabelOnly(nodeId, curSec, durSec) {
  const el = CV.domNodes.get(nodeId);
  if (!el) return;
  const tl = el.querySelector('[data-aud-time]');
  if (tl) tl.textContent = `${shortDur((curSec || 0) * 1000)} / ${shortDur((durSec || 0) * 1000)}`;
}

function updateAudioUi(nodeId) {
  const entry = CV.audioPool.get(nodeId);
  const n = CV.nodes.get(nodeId);
  const el = CV.domNodes.get(nodeId);
  if (!entry || !n || !el) return;
  drawAudioWave(nodeId);
  const btn = el.querySelector('[data-act="aud-toggle"]');
  if (btn) {
    const playing = !entry.audio.paused && !entry.audio.ended;
    const curIc = playing ? 'pause' : 'play';
    if (btn.dataset.ic !== curIc) { btn.innerHTML = icon(curIc, 13); btn.dataset.ic = curIc; }
  }
}

export function toggleAudioNode(nodeId) {
  const n = CV.nodes.get(nodeId);
  if (!n) return;
  const entry = getAudioEntry(n);
  if (!entry) { toast('Audio file not found yet', true); return; }
  // Pause other canvas audios for clean single playback
  for (const [id, other] of CV.audioPool) {
    if (id !== nodeId && !other.audio.paused) other.audio.pause();
  }
  if (entry.audio.paused || entry.audio.ended) entry.audio.play().catch(e => toast('Cannot play audio: ' + (e.message || ''), true));
  else entry.audio.pause();
  updateAudioUi(nodeId);
}

export function seekAudioNode(nodeId, fraction) {
  const n = CV.nodes.get(nodeId);
  if (!n) return;
  const entry = getAudioEntry(n);
  if (!entry) return;
  const apply = () => {
    if (entry.audio.duration && isFinite(entry.audio.duration)) {
      entry.audio.currentTime = Math.max(0, Math.min(entry.audio.duration - 0.05, fraction * entry.audio.duration));
    }
  };
  if (entry.audio.readyState >= 1) apply();
  else { entry.audio.load(); entry.audio.addEventListener('loadedmetadata', apply, { once: true }); }
  entry.audio.play().then(() => updateAudioUi(nodeId)).catch(() => {});
  updateAudioUi(nodeId);
}

// ---------------- Cleanup & inline note edits ----------------

export function cleanupMediaPools() {
  for (const id of Array.from(CV.videoPool.keys())) removeVideoEntry(id);
  for (const [, entry] of CV.audioPool) {
    try { entry.audio.pause(); } catch {}
    entry.audio.remove();
  }
  CV.audioPool.clear();
  for (const [, t] of CV.noteSaveTimers) clearTimeout(t);
  CV.noteSaveTimers.clear();
  CV.domNodes.clear();
  const ml = document.getElementById('cv-media-layer');
  if (ml) ml.innerHTML = '';
  const ah = document.getElementById('cv-audio-pool-host');
  if (ah) ah.innerHTML = '';
  const hl = document.getElementById('cv-handles-layer');
  if (hl) hl.innerHTML = '';
}

export function saveNoteBodyNow(nodeId, body) {
  const n = CV.nodes.get(nodeId);
  if (!n) return;
  n.body = body;
  if (!CV.localNoteText) CV.localNoteText = new Map();
  CV.localNoteText.set(nodeId, body);
  const cid = n.canvas_id;
  if (!CV.pendingNoteOps.has(cid)) CV.pendingNoteOps.set(cid, new Map());
  CV.pendingNoteOps.get(cid).set(nodeId, body);
}

export function scheduleNoteSave(nodeId, body) {
  saveNoteBodyNow(nodeId, body);
  const key = nodeId;
  if (CV.noteSaveTimers.has(key)) clearTimeout(CV.noteSaveTimers.get(key));
  CV.noteSaveTimers.set(key, setTimeout(() => {
    CV.noteSaveTimers.delete(key);
    flushNoteNode(nodeId);
  }, 500));
}

async function flushNoteNode(nodeId) {
  const n = CV.nodes.get(nodeId);
  if (!n) return;
  const cid = n.canvas_id;
  const map = CV.pendingNoteOps.get(cid);
  const body = map && map.has(nodeId) ? map.get(nodeId) : n.body;
  if (map) map.delete(nodeId);
  await runBatchAndSync(cid, [{ op: 'update', id: nodeId, body }], { silentSkip: true });
  // If linked generation panel open on this note, update its prompt display softly
  if (CV.hooks.syncGenPanel) CV.hooks.syncGenPanel();
}

export function flushAllNoteSaves() {
  for (const [nid, timer] of CV.noteSaveTimers) {
    clearTimeout(timer);
    CV.noteSaveTimers.delete(nid);
    flushNoteNode(nid);
  }
}

export function initNodesLayerEvents(shell) {
  shell.addEventListener('load', e => {
    const img = e.target;
    if (img && img.tagName === 'IMG' && img.naturalWidth) {
      CV.imgDims[img.src] = { w: img.naturalWidth, h: img.naturalHeight };
      const nodeEl = img.closest('.cv-node');
      if (nodeEl) {
        const n = CV.nodes.get(nodeEl.dataset.nid);
        if (n) {
          const t = takeForNode(n), g = genForNode(n);
          const d = nodeDims(n, t, g);
          const dimsEl = nodeEl.querySelector('[data-meta-dims]');
          if (dimsEl && d.w) dimsEl.textContent = `${d.w} × ${d.h}px`;
        }
      }
    }
  }, true);

  shell.addEventListener('input', e => {
    const ta = e.target;
    if (ta && ta.dataset && (ta.dataset.noteTa || ta.dataset.labelTa)) {
      const id = ta.dataset.noteTa || ta.dataset.labelTa;
      scheduleNoteSave(id, ta.value);
      // Live update open linked gen panel prompt if not editing it
      if (CV.hooks.onNoteTyped) CV.hooks.onNoteTyped(id, ta.value);
    }
  });

  shell.addEventListener('change', e => {
    const t = e.target;
    if (!t || !t.dataset) return;
    if (t.dataset.secTitle) {
      const id = t.dataset.secTitle;
      const val = t.value.trim() || 'Section';
      t.value = val;
      const n = CV.nodes.get(id);
      if (n && n.title !== val) {
        n.title = val;
        runBatchAndSync(n.canvas_id, [{ op: 'section_props', id, title: val }], { silentSkip: true });
      }
    } else if (t.dataset.nodeTitleInp) {
      const id = t.dataset.nodeTitleInp;
      const n = CV.nodes.get(id);
      const val = t.value;
      if (n && n.title !== val) {
        n.title = val;
        runBatchAndSync(n.canvas_id, [{ op: 'update', id, title: val }], { silentSkip: true });
      }
    }
  });

  shell.addEventListener('keydown', e => {
    const t = e.target;
    if (!t || !t.dataset) return;
    if (t.dataset.secTitle || t.dataset.nodeTitleInp) {
      e.stopPropagation();
      if (e.key === 'Enter') { e.preventDefault(); t.blur(); }
    }
    if (t.dataset.noteTa || t.dataset.labelTa) {
      e.stopPropagation();
      if (e.key === 'Escape') t.blur();
    }
  });

  shell.addEventListener('pointerdown', e => {
    const wave = e.target.closest && e.target.closest('[data-wave-wrap]');
    if (wave) {
      e.stopPropagation();
      e.preventDefault();
      const nid = wave.dataset.waveWrap;
      const scrubTo = ev => {
        const r = wave.getBoundingClientRect();
        seekAudioNode(nid, Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width)));
      };
      scrubTo(e);
      const move = ev => scrubTo(ev);
      const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
    }
  }, true);

}

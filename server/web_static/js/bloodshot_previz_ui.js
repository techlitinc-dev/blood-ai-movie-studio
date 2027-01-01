import { api, esc, toast, mediaUrl } from './api.js';
import { S } from './state.js';
import { CV } from './cv_util.js';

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

function findNode(id) {
  if (!id) return null;
  if (CV.nodes && CV.nodes.get(id)) return CV.nodes.get(id);
  const arr = (S.canvasData && Array.isArray(S.canvasData.nodes)) ? S.canvasData.nodes : [];
  return arr.find(n => n && n.id === id) || null;
}

function thumbForNode(n) {
  if (!n) return '';
  const t = (n.ref_id && CV.takes) ? CV.takes.get(n.ref_id) : null;
  let u = t ? (t.thumb_path || t.asset_path || '') : '';
  if (!u && typeof n.body === 'string' && n.body.startsWith('/media/')) u = n.body;
  if (!u && typeof n.ref_id === 'string' && n.ref_id.startsWith('/media/')) u = n.ref_id;
  return u ? mediaUrl(u) : '';
}

async function loadCharacterImageRefs(maxCount, characterIds) {
  if (maxCount <= 0 || !Array.isArray(characterIds) || !characterIds.length) return [];
  const idSet = new Set(characterIds.map(String));
  let b = S.bundle;
  if ((!b || !Array.isArray(b.characters)) && S.projectId) {
    b = await api('/api/v1/projects/' + encodeURIComponent(S.projectId)).catch(() => null);
  }
  const arr = (b && Array.isArray(b.characters)) ? b.characters : [];
  const refs = [];
  for (const it of arr) {
    const c = (it && it.row) || it || {};
    if (!idSet.has(String(c.id || ''))) continue;
    const img = String(c.face_path || c.sheet_path || '').trim();
    const name = String(c.name || '').trim();
    if (!img) continue;
    refs.push({ node_id: '', path: img, role: 'character', kind: 'image', label: name || ('Character ' + (refs.length + 1)) });
    if (refs.length >= maxCount) break;
  }
  return refs;
}

export function buildH3PrevizPrompt(hasStill, charNames, extraPrompt = '') {
  const parts = ['<Video 1> = 3D previz camera and blocking motion guide'];
  if (hasStill) parts.push('<Picture 1> = keyframe composition layout');
  charNames.forEach((nm, j) => {
    const pic = (hasStill ? 2 : 1) + j;
    parts.push(`<Picture ${pic}> = ${nm}`);
  });
  const legend = parts.join('; ') + '.';
  let renderLine;
  if (charNames.length) {
    const compTail = hasStill ? ' and matching the composition of <Picture 1>' : '';
    renderLine = `Render photoreal cinematic live-action footage with exact faces and outfits from the character reference pictures${compTail}.`;
  } else {
    const compTail = hasStill ? ' and composition of <Picture 1>' : '';
    renderLine = `Render photoreal cinematic live-action footage faithful to the blocking and camera framing of <Video 1>${compTail}, with natural film lighting, realistic textures and believable human proportions.`;
  }
  const base = `Reference legend: ${legend} Use <Video 1> ONLY for camera movement, framing changes, character positions and action timing — never copy the simplified mannequins, plastic surfaces or blockout colors. ${renderLine}`;
  const ex = String(extraPrompt || '').trim();
  return ex ? `${base} ${ex}` : base;
}

function normalizeAspectLabel(raw) {
  const s = String(raw || '').trim();
  const allowed = [['16:9', 16 / 9], ['9:16', 9 / 16], ['1:1', 1], ['4:3', 4 / 3], ['21:9', 21 / 9]];
  for (const [lbl] of allowed) { if (lbl === s) return lbl; }
  const m = s.match(/([\d.]+)\s*:\s*([\d.]+)/);
  const r = m && Number(m[2]) > 0 ? Number(m[1]) / Number(m[2]) : (Number(s) || 16 / 9);
  let best = '16:9';
  let bestD = 999;
  for (const [lbl, ar] of allowed) {
    const d = Math.abs(r - ar);
    if (d < bestD) { bestD = d; best = lbl; }
  }
  return best;
}

export async function openH3WithPreviz(opts = {}) {
  if (!S.projectId) { toast('Open a project first', true); return null; }
  if (!opts.videoUrl && !opts.videoNodeId) { toast('A previz motion video is needed as the H3 motion guide', true); return null; }

  try {
    const stg = await import('./stage3d_overlay.js');
    if (stg.isStageEditorOpen && stg.isStageEditorOpen()) await stg.closeActiveStageEditor();
  } catch (e) {
    console.warn('close stage before H3 prefill:', e);
  }

  if (S.tab !== 'canvas') {
    const tb = document.querySelector('[data-tab="canvas"]');
    if (tb) tb.click();
    await sleep(900);
  }

  const hasStill = !!(opts.stillUrl || opts.stillNodeId);
  const maxCharRefs = hasStill ? 8 : 9;
  const charRefs = await loadCharacterImageRefs(maxCharRefs, opts.characterIds || []);
  const charNames = charRefs.map(r => r.label);

  const videoRef = {
    node_id: opts.videoNodeId || '',
    path: opts.videoUrl || '',
    role: 'motion_ref',
    kind: 'video',
    label: '3D previz motion guide',
  };
  const imgRefs = [];
  if (hasStill) {
    imgRefs.push({ node_id: opts.stillNodeId || '', path: opts.stillUrl || '', role: 'composition', kind: 'image', label: '3D previz keyframe' });
  }
  imgRefs.push(...charRefs);

  const prompt = buildH3PrevizPrompt(hasStill, charNames, opts.extraPrompt || '');
  const fps = Number(opts.fps) || 24;
  const frames = Number(opts.durationFrames) || 0;
  const durSec = opts.durationMs > 0 ? Math.round(Number(opts.durationMs) / 1000) : (frames > 0 ? Math.round(frames / fps) : 5);
  const rtLen = (frames >= 124 && frames <= 345 && (frames - 5) % 17 === 0) ? frames : 0;

  const ar = normalizeAspectLabel(opts.aspectRatio || (S.bundle && S.bundle.project && S.bundle.project.aspect_ratio) || '16:9');
  const anchorNode = (opts.stillNodeId && findNode(opts.stillNodeId)) || (opts.videoNodeId && findNode(opts.videoNodeId)) || null;
  const anchorId = anchorNode ? anchorNode.id : (opts.videoNodeId || opts.stillNodeId || '');

  const body = {
    project_id: S.projectId,
    scene_id: opts.sceneId || S.activeSceneId || '',
    canvas_id: opts.canvasId || (anchorNode && anchorNode.canvas_id) || '',
    model: 'h3-pod-ref-video',
    provider: 'runpod_pod',
    kind: 'video',
    title: opts.label || '3D Previz → H3 Shot',
    prompt,
    motion_prompt: prompt,
    aspect_ratio: ar,
    resolution: 'preview',
    format: 'mp4',
    duration_s: Math.max(2, Math.min(15, durSec || 5)),
    video_action: 'omni',
    generate_audio: true,
    refs: [videoRef, ...imgRefs],
    shot_id: opts.shotId || '',
    anchor_node_id: anchorId,
    ref_target_length: rtLen,
    mention_map_json: '',
  };

  const ph = await api('/api/v1/generations/placeholder', 'POST', body);
  try { window.dispatchEvent(new CustomEvent('flick:refresh-canvas')); } catch {}
  try {
    window.dispatchEvent(new CustomEvent('flick:locate-node', {
      detail: { nodeId: ph.node_id, sceneId: (ph.gen && ph.gen.scene_id) || body.scene_id, canvasId: (ph.gen && ph.gen.canvas_id) || body.canvas_id },
    }));
  } catch {}

  let found = false;
  for (let i = 0; i < 30; i += 1) {
    if (findNode(ph.node_id)) { found = true; break; }
    await sleep(200);
  }
  if (!found) {
    toast('H3 previz placeholder staged — open its card on canvas to Run', false, 5000);
    return ph;
  }

  await sleep(300);
  const m = await import('./cv_video_panel.js');
  const vopts = ph.gen ? { gen: ph.gen, mode: 'omni' } : { genId: ph.gen_id, mode: 'omni' };
  await m.openVideoPanelForNode(ph.node_id, vopts);
  toast('Opened MiniMax H3 Omni panel — check <Video 1> motion guide and <Picture> refs, then Generate', false, 5200);
  return ph;
}

const WATCHER_COLORS = {
  ok: '#1b6b3d', okBg: '#e6f5ec',
  busy: '#7a5400', busyBg: '#fff4d6',
  err: '#a3281d', errBg: '#fdeceb',
  neutral: '#55534e', neutralBg: '#f1f0ec',
};

function startPrevizWatcher(jobId, startInfo, ctx) {
  const old = document.getElementById('bp-pv-float-' + jobId);
  if (old) old.remove();

  const el = document.createElement('div');
  el.id = 'bp-pv-float-' + jobId;
  el.className = 'bp-pv-float';
  el.style.cssText = 'position:fixed;left:16px;bottom:54px;width:348px;max-width:calc(100vw - 32px);z-index:1360;background:#fff;border:1px solid #ddd9d0;border-radius:12px;box-shadow:0 10px 30px rgba(20,24,35,0.14);padding:12px 13px;font-family:inherit;color:#1f2937;';
  document.body.appendChild(el);

  const t0 = Date.now();
  let closedByUser = false;
  let doneShown = false;
  let netErrs = 0;

  let lastProg = Number(ctx && ctx.startProgress) || 0;
  const progressBarHtml = (pct, color) => {
    const p = Math.max(0, Math.min(100, Math.round(pct || 0)));
    return `<div style="display:flex;align-items:center;gap:8px;margin-bottom:7px">
      <div style="flex:1;height:9px;background:#e5e7eb;border-radius:999px;overflow:hidden">
        <div data-bpf-bar style="height:100%;width:${p}%;background:${color || 'linear-gradient(90deg,#3b82f6,#2563eb)'};transition:width .4s ease;border-radius:999px"></div>
      </div>
      <span data-bpf-pct style="font-size:11.5px;font-weight:700;color:#1f2937;min-width:34px;text-align:right">${p}%</span>
    </div>`;
  };
  const renderShell = (title, badgeHtml, bodyHtml, buttonsHtml, accent, pct, barColor) => {
    const barBlock = (typeof pct === 'number') ? progressBarHtml(pct, barColor) : '';
    el.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:7px">
        <div style="font-weight:700;font-size:13px;color:#111827">${esc(title)}</div>
        <button type="button" data-bpf="hide" title="${closedByUser ? 'Dismiss' : 'Hide card (render keeps running in background)'}" style="border:none;background:transparent;color:#6b7280;font-size:16px;line-height:1;cursor:pointer;padding:0 2px">×</button>
      </div>
      <div style="margin-bottom:8px">${badgeHtml}</div>
      ${barBlock}
      ${bodyHtml ? `<div style="font-size:12px;color:#374151;line-height:1.45;margin-bottom:9px">${bodyHtml}</div>` : ''}
      <div style="display:flex;flex-wrap:wrap;gap:6px">${buttonsHtml}</div>
    `;
    el.style.borderLeft = `4px solid ${accent}`;
    el.querySelector('[data-bpf="hide"]').onclick = () => {
      el.style.display = 'none';
      if (doneShown || closedByUser) el.remove();
    };
  };

  const pill = (txt, k) => {
    const c = WATCHER_COLORS[k] || WATCHER_COLORS.neutral;
    return `<span style="display:inline-block;font-size:11px;font-weight:600;padding:2px 8px;border-radius:999px;background:${c.okBg};color:${c.ok}">${esc(txt)}</span>`;
  };

  const openStageBtn = `<button type="button" data-bpf="stage" class="btn sm" style="font-size:11.5px">Open 3D Stage</button>`;
  const bindCommon = () => {
    const b = el.querySelector('[data-bpf="stage"]');
    if (b) b.onclick = () => {
      const sid = startInfo.stage_scene_id || b.getAttribute('data-stage-id') || '';
      if (sid) import('./stage3d_overlay.js').then(m => m.openStageSceneEditor(sid)).catch(e => toast(e.message || 'Could not open 3D Stage', true));
    };
    const h3 = el.querySelector('[data-bpf="h3"]');
    if (h3) h3.onclick = () => {
      doneShown = true;
      el.remove();
    };
  };

  let timer = null;
  const stop = () => { if (timer) { clearTimeout(timer); timer = null; } };

  const poll = async () => {
    if (!document.body.contains(el)) { stop(); return; }
    try {
      const st = await api('/api/v1/bloodshot-previz/status', 'POST', { job_id: jobId, ingest: true });
      netErrs = 0;
      const elapsed = Math.round((Date.now() - t0) / 1000);
      const sceneHint = `<div style="color:#6b7280;font-size:11.5px">3D Stage scene is ready and editable while Bloodshot renders. Use <b>Full timeline</b> in 3D Stage to record all frames.</div>`;

      if (st.state === 'rendering' || st.state === 'queued' || st.state === 'analyzing') {
        lastProg = Math.max(lastProg, Number(st.progress) || 0);
        const stgLabel = st.stage_detail
          || (st.stage_name === 'build' ? 'Preparing / building Bloodshot previz program…'
          : st.stage_name === 'stills' ? 'Rendering keyframe stills…'
          : st.stage_name === 'video' ? 'Rendering Bloodshot motion guide video…'
          : st.state === 'analyzing' ? 'Analyzing image and building 3D layout…' : 'Working…');
        const sumLine = st.analysis_summary ? `<div style="color:#4b5563;font-size:11px;margin-bottom:5px;max-height:48px;overflow:hidden">${esc(st.analysis_summary.slice(0, 220))}</div>` : '';
        renderShell('Bloodshot 3D Previz', pill(st.state === 'analyzing' ? `Building layout · ${elapsed}s` : `Rendering · ${elapsed}s`, 'busy'), `${sumLine}<div style="margin-bottom:5px">${esc(stgLabel)}</div>${st.stage_scene_id ? sceneHint : ''}`,
          `${startInfo.stage_scene_id || st.stage_scene_id ? openStageBtn : ''}<button type="button" data-bpf="cancel" class="btn sm" style="font-size:11.5px">Cancel</button>`, '#f59e0b', lastProg);
        bindCommon();
        const cb = el.querySelector('[data-bpf="cancel"]');
        if (cb) cb.onclick = () => api('/api/v1/bloodshot-previz/cancel', 'POST', { job_id: jobId }).catch(() => {});
      } else if (st.state === 'done') {
        doneShown = true;
        stop();
        try { window.dispatchEvent(new CustomEvent('flick:refresh-canvas')); } catch {}
        const ns = st.bs_stills ? st.bs_stills.length : 0;
        const first = (st.bs_stills && st.bs_stills[0]) || null;
        const msg = `${ns} keyframe still${ns === 1 ? '' : 's'}${st.has_video ? ' + Bloodshot motion MP4' : ''} placed on canvas.`;
        const h3Btn = st.has_video ? `<button type="button" data-bpf="h3" class="btn sm primary" style="font-size:11.5px;background:#2563eb;color:#fff;border-color:#2563eb">Use in MiniMax H3</button>` : '';
        renderShell('Bloodshot Previz Ready', pill('Complete', 'ok'), `<div>${esc(msg)}</div><div style="color:#6b7280;font-size:11.5px;margin-top:4px">Cards are wired beside your 3D Stage card. In 3D Stage click <b>Send to MiniMax H3</b> after animating the camera further.</div>`,
          `${h3Btn}${openStageBtn}`, '#1b6b3d', 100, '#16a34a');
        bindCommon();
        const h3 = el.querySelector('[data-bpf="h3"]');
        if (h3) {
          h3.onclick = () => {
            el.remove();
            openH3WithPreviz({
              videoTakeId: st.bs_video.take_id, videoNodeId: st.bs_video.node_id, videoUrl: st.bs_video.url,
              stillTakeId: first ? first.take_id : '', stillNodeId: first ? first.node_id : '', stillUrl: first ? first.url : '',
              sceneId: ctx.scene_id || S.activeSceneId, canvasId: ctx.canvas_id || '',
              label: 'Bloodshot previz → H3', durationFrames: st.frames, fps: st.fps || 24,
              extraPrompt: ctx.instruction || '', characterIds: ctx.characterIds || [], aspectRatio: st.aspect || '',
            }).catch(e => toast(e.message || 'Could not open MiniMax H3 panel', true, 6000));
          };
        }
        toast('Bloodshot previz stills and video placed on canvas');
        return;
      } else if (st.state === 'stage_only') {
        stop();
        renderShell('3D Stage Scene Ready', pill('3D Stage ready', 'ok'), esc(st.error || 'Bloodshot render skipped — edit and render from the 3D Stage scene.'),
          openStageBtn, '#2563eb');
        bindCommon();
        return;
      } else {
        stop();
        renderShell(st.state === 'cancelled' ? 'Previz Render Cancelled' : 'Bloodshot Render Error',
          pill(st.state === 'cancelled' ? 'Cancelled' : 'Error', 'err'),
          esc(st.error || 'Bloodshot render stopped') + '<div style="margin-top:4px;color:#6b7280">The 3D Stage scene is still available to edit and render.</div>',
          openStageBtn, '#dc2626');
        bindCommon();
        if (st.state !== 'cancelled') toast(st.error || 'Bloodshot previz render failed', true, 6000);
        return;
      }
    } catch (e) {
      netErrs += 1;
      if (netErrs >= 6) {
        renderShell('Previz Status Disconnected', pill('Connection error', 'err'), esc((e && e.message) || 'Status check failed'), openStageBtn, '#dc2626');
        bindCommon();
        stop();
        return;
      }
    }
    timer = setTimeout(poll, 2000);
  };

  renderShell('Bloodshot 3D Previz', pill('Starting', 'busy'), 'Building 3D scene and starting render…', startInfo.stage_scene_id ? openStageBtn : '', '#f59e0b', lastProg);
  bindCommon();
  timer = setTimeout(poll, 1500);
}

async function loadAllProjectCharOptions() {
  let b = S.bundle;
  if ((!b || !Array.isArray(b.characters)) && S.projectId) {
    b = await api('/api/v1/projects/' + encodeURIComponent(S.projectId)).catch(() => null);
  }
  const arr = (b && Array.isArray(b.characters)) ? b.characters : [];
  const out = [];
  for (const it of arr) {
    const c = (it && it.row) || it || {};
    if (!String(c.face_path || c.sheet_path || '').trim()) continue;
    out.push(`<option value="${esc(String(c.id))}">${esc(c.name || String(c.id))}</option>`);
  }
  return out.join('');
}

export function openBloodshotPrevizModal(sourceNodeId, opts = {}) {
  const n = findNode(sourceNodeId);
  if (!n) { toast('Select an image card on canvas first', true); return null; }
  const prev = document.getElementById('bp-pv-backdrop');
  if (prev) prev.remove();

  const thumb = thumbForNode(n);
  const backdrop = document.createElement('div');
  backdrop.id = 'bp-pv-backdrop';
  backdrop.className = 'modal-backdrop';
  backdrop.style.cssText = 'position:fixed;inset:0;z-index:1245;background:rgba(17,24,39,0.28);display:flex;align-items:center;justify-content:center;padding:20px;';
  backdrop.innerHTML = `
    <div class="modal" style="width:780px;max-width:96vw;max-height:92vh;overflow:auto;background:#fff;color:#1f2937;border-radius:14px;box-shadow:0 24px 60px rgba(0,0,0,0.2);padding:0" role="dialog" aria-label="Bloodshot 3D Previz">
      <div style="display:flex;align-items:center;justify-content:space-between;padding:15px 20px;border-bottom:1px solid #eceae5">
        <div>
          <div style="font-size:16px;font-weight:700">Bloodshot 3D Previz for MiniMax H3</div>
          <div style="font-size:12px;color:#6b7280;margin-top:2px">Image → Bloodshot 3D previz + camera animation → 3D Stage to edit &amp; animate camera → render video to canvas</div>
        </div>
        <button type="button" data-bp-close class="btn sm" aria-label="Close" style="font-size:15px">✕</button>
      </div>
      <div data-bp-form-wrap style="padding:18px 20px">
        <div style="display:flex;gap:16px;align-items:flex-start;flex-wrap:wrap">
          <div style="width:200px;flex:0 0 200px">
            <div style="border:1px solid #e5e7eb;border-radius:8px;overflow:hidden;background:#f3f4f6;aspect-ratio:16/10;display:flex;align-items:center;justify-content:center">
              ${thumb ? `<img src="${esc(thumb)}" alt="Source reference" style="width:100%;height:100%;object-fit:contain;display:block">` : '<span style="font-size:12px;color:#9ca3af">Source image</span>'}
            </div>
            <div style="font-size:11.5px;color:#4b5563;margin-top:6px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis" title="${esc(n.title || '')}">${esc(n.title || 'Source image')}</div>
          </div>
          <div style="flex:1;min-width:280px">
            <label class="lbl" style="font-weight:600;font-size:12px;color:#374151;display:block;margin-bottom:4px">Camera move for previz</label>
            <select id="bp-pv-motion" style="width:100%;padding:7px 9px;border:1px solid #d1d5db;border-radius:7px;background:#fff;font-size:13px;margin-bottom:11px">
              <option value="auto">AI picks best camera move for image</option>
              <option value="dolly_in" selected>Slow dolly / push in</option>
              <option value="dolly_out">Slow pull back (dolly out)</option>
              <option value="orbit_left">Orbit left</option>
              <option value="orbit_right">Orbit right</option>
              <option value="pan_left">Truck / pan left</option>
              <option value="pan_right">Truck / pan right</option>
              <option value="rise">Crane / pedestal up</option>
              <option value="drop">Drop down</option>
              <option value="handheld">Subtle handheld drift</option>
              <option value="static">Locked camera (no camera move)</option>
            </select>

            <label class="lbl" style="font-weight:600;font-size:12px;color:#374151;display:block;margin-bottom:4px">Duration (H3 17n+5 frame grid @ 24 fps)</label>
            <select id="bp-pv-frames" style="width:100%;padding:7px 9px;border:1px solid #d1d5db;border-radius:7px;background:#fff;font-size:13px;margin-bottom:11px">
              <option value="124" selected>5.17s · 124 frames (standard)</option>
              <option value="141">5.88s · 141 frames</option>
              <option value="158">6.58s · 158 frames</option>
              <option value="175">7.29s · 175 frames</option>
              <option value="209">8.71s · 209 frames</option>
              <option value="260">10.83s · 260 frames</option>
              <option value="345">14.38s · 345 frames (max &lt;15s)</option>
            </select>

            <label class="lbl" style="font-weight:600;font-size:12px;color:#374151;display:block;margin-bottom:4px">Layout hint (optional)</label>
            <textarea id="bp-pv-instr" rows="3" placeholder="e.g. Mara on left pointing toward ferry, keep ferry on right; medium close-up from low angle" style="width:100%;padding:8px 9px;border:1px solid #d1d5db;border-radius:7px;font-size:12.5px;resize:vertical;box-sizing:border-box"></textarea>

            <div style="display:flex;align-items:center;justify-content:space-between;margin-top:9px;margin-bottom:4px">
              <label class="lbl" style="font-weight:600;font-size:12px;color:#374151">Pin character faces/outfits (optional)</label>
              <span style="font-size:11px"><a href="#" data-bp-chars-all style="color:#2563eb;margin-right:6px">all</a><a href="#" data-bp-chars-none style="color:#6b7280">none</a></span>
            </div>
            <select id="bp-pv-chars" multiple size="3" style="width:100%;padding:4px;border:1px solid #d1d5db;border-radius:7px;background:#fff;font-size:12px"></select>
            <div style="font-size:11px;color:#6b7280;margin-top:3px">Default none = H3 uses only <b>&lt;Video 1&gt;</b> motion guide + <b>&lt;Picture 1&gt;</b> layout still (cleanest for generic references). Select characters above to add <b>&lt;Picture 2…&gt;</b> identity refs. Ctrl/Cmd-click for multiple.</div>

            <label style="display:flex;align-items:flex-start;gap:7px;font-size:12px;color:#374151;margin-top:10px;cursor:pointer">
              <input type="checkbox" id="bp-pv-bsvid" checked style="margin-top:2px">
              <span>Also render <b>Bloodshot motion guide MP4</b> on CPU in the background (~1–3 min). Still keyframes and the 3D Stage scene are always produced.</span>
            </label>
          </div>
        </div>

        <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:10px 12px;font-size:12px;color:#334155;line-height:1.5;margin-top:14px">
          <b>What happens:</b> AI vision reconstructs mannequins, poses and graybox set + camera motion from the image. Flick creates an editable <b>3D Stage</b> card on canvas (camera keyframes preloaded) and renders keyframe stills + previz clip with <b>Bloodshot</b>. In <b>3D Stage</b> edit poses/set or animate the camera further, then click <b>Record Camera Take</b> or <b>Send to MiniMax H3</b> to place the video on canvas and open H3 Omni Reference.
        </div>
        <div data-bp-err style="display:none;margin-top:10px;background:#fef2f2;border:1px solid #fecaca;color:#b91c1c;border-radius:8px;padding:9px 11px;font-size:12.5px;white-space:pre-wrap"></div>
      </div>
      <div data-bp-progress-panel style="display:none;padding:0 20px 18px">
        <div style="border:1px solid #dbe4f0;background:#f8fbff;border-radius:12px;padding:18px">
          <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px">
            <div data-bp-ptitle style="font-size:14px;font-weight:700;color:#1e293b">Analyzing reference image…</div>
            <div data-bp-ppct style="font-size:18px;font-weight:800;color:#2563eb">0%</div>
          </div>
          <div style="height:12px;background:#e2e8f0;border-radius:999px;overflow:hidden;margin-bottom:10px">
            <div data-bp-pfill style="height:100%;width:0%;background:linear-gradient(90deg,#3b82f6,#2563eb);border-radius:999px;transition:width .4s ease"></div>
          </div>
          <div data-bp-pstage style="font-size:12.5px;color:#475569;margin-bottom:8px">Starting vision worker…</div>
          <div data-bp-psummary style="display:none;background:#fff;border:1px solid #e2e8f0;border-radius:8px;padding:9px 11px;font-size:12px;color:#334155;line-height:1.5;max-height:130px;overflow:auto;white-space:pre-wrap;margin-bottom:10px"></div>
          <div data-bp-perr style="display:none;background:#fef2f2;border:1px solid #fecaca;color:#b91c1c;border-radius:8px;padding:9px 11px;font-size:12.5px;white-space:pre-wrap;margin-bottom:10px"></div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:6px">
            <button type="button" data-bp-popenstage class="btn primary" style="display:none;background:#2563eb;color:#fff;border-color:#2563eb">Open 3D Stage now</button>
            <button type="button" data-bp-pcancel class="btn">Cancel build</button>
            <button type="button" data-bp-pretry class="btn" style="display:none">Back &amp; retry</button>
          </div>
          <div style="font-size:11.5px;color:#64748b;margin-top:10px">3D Stage opens automatically as soon as the 3D scene is built. Bloodshot stills &amp; motion video keep rendering in the background and land on canvas.</div>
        </div>
      </div>
      <div style="display:flex;justify-content:flex-end;gap:8px;padding:13px 20px;border-top:1px solid #eceae5;background:#fafaf9;border-radius:0 0 14px 14px">
        <button type="button" data-bp-close class="btn">Cancel</button>
        <button type="button" data-bp-cancel-footer style="display:none" class="btn">Cancel build</button>
        <button type="button" data-bp-start class="btn primary" style="background:#2563eb;color:#fff;border-color:#2563eb;padding:7px 16px">Build 3D Previz</button>
      </div>
    </div>
  `;
  document.body.appendChild(backdrop);

  const charSel = backdrop.querySelector('#bp-pv-chars');
  (async () => {
    const optsHtml = await loadAllProjectCharOptions();
    if (charSel && document.body.contains(charSel)) charSel.innerHTML = optsHtml || '<option value="" disabled>No characters with face images yet</option>';
  })();
  backdrop.querySelector('[data-bp-chars-all]').onclick = (e) => {
    e.preventDefault();
    for (const o of charSel.options) { if (o.value) o.selected = true; }
  };
  backdrop.querySelector('[data-bp-chars-none]').onclick = (e) => {
    e.preventDefault();
    for (const o of charSel.options) o.selected = false;
  };

  const onKey = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      cancelPoll();
      close();
    }
  };
  const close = () => {
    document.removeEventListener('keydown', onKey, true);
    backdrop.remove();
  };
  document.addEventListener('keydown', onKey, true);
  backdrop.querySelectorAll('[data-bp-close]').forEach(b => { b.onclick = close; });
  backdrop.addEventListener('mousedown', (e) => { if (e.target === backdrop) { cancelPoll(); close(); } });

  const startBtn = backdrop.querySelector('[data-bp-start]');
  let pollTimer = null;
  let handedOff = false;
  const cancelPoll = () => { if (pollTimer) { clearTimeout(pollTimer); pollTimer = null; } };
  const closeClean = () => { cancelPoll(); close(); };
  backdrop.querySelectorAll('[data-bp-close]').forEach(b => { b.onclick = closeClean; });

  startBtn.onclick = async () => {
    const motion = backdrop.querySelector('#bp-pv-motion').value || 'auto';
    const frames = Number(backdrop.querySelector('#bp-pv-frames').value) || 124;
    const instruction = backdrop.querySelector('#bp-pv-instr').value || '';
    const renderBsVideo = backdrop.querySelector('#bp-pv-bsvid').checked;
    const characterIds = Array.from(charSel.selectedOptions || []).map(o => o.value).filter(Boolean);
    const errBox = backdrop.querySelector('[data-bp-err]');
    errBox.style.display = 'none';
    startBtn.disabled = true;
    startBtn.textContent = 'Starting…';
    try {
      const res = await api('/api/v1/bloodshot-previz/start', 'POST', {
        source_node_id: sourceNodeId,
        motion,
        frames,
        instruction,
        render_bs_video: renderBsVideo,
        spawn_worker: true,
      });
      const jobId = res.job_id;
      backdrop.querySelector('[data-bp-form-wrap]').style.display = 'none';
      startBtn.style.display = 'none';
      backdrop.querySelector('[data-bp-cancel-footer]').style.display = 'none';
      const panel = backdrop.querySelector('[data-bp-progress-panel]');
      panel.style.display = '';
      const pfill = panel.querySelector('[data-bp-pfill]');
      const ppct = panel.querySelector('[data-bp-ppct]');
      const ptitle = panel.querySelector('[data-bp-ptitle]');
      const pstage = panel.querySelector('[data-bp-pstage]');
      const psum = panel.querySelector('[data-bp-psummary]');
      const perr = panel.querySelector('[data-bp-perr]');
      const popen = panel.querySelector('[data-bp-popenstage]');
      const pcancel = panel.querySelector('[data-bp-pcancel]');
      const pretry = panel.querySelector('[data-bp-pretry]');
      let lastProg = 0;
      let currentStageId = res.stage_scene_id || '';

      const handoffToStage = (st) => {
        if (handedOff) return;
        handedOff = true;
        cancelPoll();
        const sid = (st && st.stage_scene_id) || currentStageId;
        try { window.dispatchEvent(new CustomEvent('flick:refresh-canvas')); } catch {}
        closeClean();
        if (sid) {
          import('./stage3d_overlay.js')
            .then(m => m.openStageSceneEditor(sid))
            .catch(e => toast(e.message || '3D Stage scene created — open its card to edit', true, 5000));
        }
        startPrevizWatcher(jobId, { job_id: jobId, stage_scene_id: sid, state: (st && st.state) || 'rendering' }, {
          scene_id: n.scene_id || S.activeSceneId,
          canvas_id: n.canvas_id || '',
          instruction,
          characterIds,
          startProgress: (st && st.progress) || lastProg || 65,
        });
      };

      const cancelJob = async () => {
        pcancel.disabled = true;
        try { await api('/api/v1/bloodshot-previz/cancel', 'POST', { job_id: jobId }); } catch {}
        closeClean();
      };
      pcancel.onclick = cancelJob;
      backdrop.querySelector('[data-bp-cancel-footer]').onclick = cancelJob;
      pretry.onclick = () => {
        cancelPoll();
        panel.style.display = 'none';
        backdrop.querySelector('[data-bp-form-wrap]').style.display = '';
        startBtn.style.display = '';
        startBtn.disabled = false;
        startBtn.textContent = 'Retry Build 3D Previz';
      };
      popen.onclick = () => handoffToStage({ stage_scene_id: currentStageId, progress: lastProg });

      const setProgress = (pct, detail, title) => {
        lastProg = Math.max(lastProg, Math.min(100, Number(pct) || 0));
        pfill.style.width = lastProg + '%';
        ppct.textContent = Math.round(lastProg) + '%';
        if (detail) pstage.textContent = detail;
        if (title) ptitle.textContent = title;
      };
      setProgress(5, 'Vision worker starting — reading characters, props and camera geometry…', 'Analyzing reference image…');

      const tick = async () => {
        if (!document.body.contains(backdrop) || handedOff) return;
        try {
          const st = await api('/api/v1/bloodshot-previz/status', 'POST', { job_id: jobId, ingest: false });
          if (st.stage_scene_id) {
            currentStageId = st.stage_scene_id;
            popen.style.display = '';
          }
          if (st.analysis_summary) {
            psum.textContent = st.analysis_summary;
            psum.style.display = '';
          }
          if (st.state === 'error' || st.state === 'cancelled') {
            perr.textContent = st.error || (st.state === 'cancelled' ? 'Cancelled by user' : 'Previz analysis failed');
            perr.style.display = '';
            pcancel.style.display = 'none';
            pretry.style.display = '';
            setProgress(lastProg, st.error || 'Stopped', st.state === 'cancelled' ? 'Cancelled' : 'Error');
            return;
          }
          const stLabel = st.state === 'analyzing' ? 'Analyzing image & reconstructing 3D layout…'
            : st.state === 'rendering' ? '3D Stage scene ready — Bloodshot rendering stills & motion video…'
            : (st.stage_detail || st.state || 'Working…');
          setProgress(st.progress, st.stage_detail || stLabel, st.state === 'analyzing' ? 'Analyzing reference image…' : 'Building 3D Previz');
          if (st.stage_scene_id) {
            handoffToStage(st);
            return;
          }
          if (st.state === 'stage_only') {
            handoffToStage({ stage_scene_id: currentStageId, progress: 100 });
            return;
          }
        } catch (e) {
          pstage.textContent = 'Status poll error: ' + ((e && e.message) || 'retrying…');
        }
        pollTimer = setTimeout(tick, 1200);
      };
      pollTimer = setTimeout(tick, 700);
    } catch (e) {
      errBox.textContent = (e && e.message) ? e.message : 'Could not build Bloodshot previz';
      errBox.style.display = '';
      startBtn.disabled = false;
      startBtn.textContent = 'Retry Build 3D Previz';
    }
  };

  return { close, el: backdrop };
}

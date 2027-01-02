import { api, esc, toast } from './api.js';

// Shared AI prompt refinement preview UI. Uses its own fixed overlay (never #modal-root / openModal)
// so it works above Canvas panels, #modal-root modals, Large Shot, and Image Studio `cs-` overlays (z<=270).
// Overlay z-index: 1000 (below .exm-pop menus at 10000 so menus/menus inside stay clickable on top).

const PRF_Z = 1000;

function ensureStyles() {
  if (document.getElementById('prf-styles')) return;
  const st = document.createElement('style');
  st.id = 'prf-styles';
  st.textContent = `
    #prf-overlay { position: fixed; inset: 0; z-index: ${PRF_Z}; background: rgba(22,22,22,0.24); display: flex; align-items: center; justify-content: center; padding: 24px; box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: #1d1d1f; }
    .prf-card { background: #fff; border: 1px solid #e4e2dd; border-radius: 14px; width: min(980px, 100%); max-height: 90vh; display: flex; flex-direction: column; overflow: hidden; box-shadow: 0 24px 64px rgba(0,0,0,0.18); }
    .prf-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 14px 20px; border-bottom: 1px solid #eceae5; background: #fff; }
    .prf-title { font-size: 16px; font-weight: 650; color: #141413; }
    .prf-sub { font-size: 12px; color: #6b6a65; margin-top: 2px; }
    .prf-body { padding: 18px 22px; overflow-y: auto; }
    .prf-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; }
    @media (max-width: 860px) { .prf-grid { grid-template-columns: 1fr; } }
    .prf-lbl { display: block; font-size: 11px; font-weight: 600; color: #55534e; margin: 0 0 6px; text-transform: uppercase; letter-spacing: .03em; }
    .prf-ta { width: 100%; box-sizing: border-box; border: 1px solid #dcd9d2; border-radius: 8px; padding: 10px 12px; font-size: 12.5px; line-height: 1.55; font-family: inherit; background: #faf9f7; color: #1d1d1f; resize: vertical; }
    .prf-ta.out { background: #fff; border-color: #b9d8c6; }
    .prf-ta.instr { min-height: 38px; font-size: 12px; background: #fff; border-color: #dcd9d2; }
    .prf-mode { display: inline-flex; align-items: center; gap: 6px; font-size: 11px; font-weight: 600; padding: 3px 10px; border-radius: 999px; }
    .prf-mode.ai { background: #ece8fb; color: #4a2fb5; }
    .prf-mode.local { background: #fff4d6; color: #7a5400; }
    .prf-changes { margin: 6px 0 0; padding-left: 18px; font-size: 12px; color: #3a3935; line-height: 1.55; }
    .prf-note { font-size: 12px; line-height: 1.5; color: #6b6a65; background: #f7f6f3; border: 1px solid #eceae5; border-radius: 8px; padding: 9px 12px; margin-bottom: 14px; }
    .prf-note.warn { background: #fffaf0; border-color: #f0e1bc; color: #6a4a08; }
    .prf-foot { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 13px 20px; border-top: 1px solid #eceae5; background: #faf9f7; flex-wrap: wrap; }
    .prf-load { display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 46px 20px; gap: 12px; color: #4a4944; font-size: 13px; }
    .prf-spin { width: 26px; height: 26px; border: 3px solid #e6e3dc; border-top-color: #222; border-radius: 50%; animation: prfSpin 0.85s linear infinite; }
    @keyframes prfSpin { to { transform: rotate(360deg); } }
    .prf-err { background: #fdf0ef; border: 1px solid #f3cfcb; color: #8a2820; padding: 10px 12px; border-radius: 8px; font-size: 12px; line-height: 1.5; margin-bottom: 10px; }
    .prf-btn { display: inline-flex; align-items: center; justify-content: center; gap: 6px; border: 1px solid #d9d6cf; background: #fff; color: #1d1d1f; border-radius: 8px; padding: 7px 14px; font-size: 12px; font-weight: 500; cursor: pointer; }
    .prf-btn:hover { background: #f4f3ef; }
    .prf-btn.primary { background: #181818; border-color: #181818; color: #fff; }
    .prf-btn.primary:hover { background: #2e2e2e; }
    .prf-btn:disabled { opacity: .5; cursor: default; }
  `;
  document.head.appendChild(st);
}

let inlineBarStyleDone = false;
function ensureInlineBarStyle() {
  if (inlineBarStyleDone || document.getElementById('flk-inline-refine-style')) return;
  inlineBarStyleDone = true;
  const st = document.createElement('style');
  st.id = 'flk-inline-refine-style';
  st.textContent = '@keyframes flkInlineRefineSlide { 0% { transform: translateX(-110%); } 100% { transform: translateX(285%); } }';
  document.head.appendChild(st);
}

export function inlineRefineBarHtml(bar) {
  if (!bar || !bar.text) return '';
  ensureInlineBarStyle();
  const active = bar.mode === 'refining' || bar.mode === 'generating';
  const bg = bar.mode === 'warn' ? '#fff8eb' : bar.mode === 'error' ? '#fdf0ef' : (bar.mode === 'refined' || bar.mode === 'done') ? '#eef8f2' : '#f7f6f3';
  const bd = bar.mode === 'warn' ? '#f0dfb4' : bar.mode === 'error' ? '#f3cfcb' : (bar.mode === 'refined' || bar.mode === 'done') ? '#cde8d6' : '#e4e2dd';
  const btnStyle = 'border:1px solid #d8d5ce;background:#fff;border-radius:5px;font-size:10px;padding:2px 7px;cursor:pointer;white-space:nowrap;color:#1f2937';
  const actionHtml = bar.mode === 'refined'
    ? `<button type="button" data-inline-rerun-refine="1" style="${btnStyle}">Re-refine</button>`
    : (bar.mode === 'warn' || bar.mode === 'error')
      ? `<span style="display:inline-flex;gap:5px;flex-shrink:0"><button type="button" data-inline-rerun-refine="1" style="${btnStyle}">Retry AI refine</button><button type="button" data-inline-local-refine="1" style="${btnStyle}">Local refine</button></span>`
      : '';
  return `<div class="cs-ig-inline-bar" data-mode="${esc(bar.mode)}" style="margin:6px 0 4px;padding:7px 10px;border-radius:7px;background:${bg};border:1px solid ${bd};box-sizing:border-box">
    <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:8px;font-size:11.5px;line-height:1.45;color:#2e2d29">
      <span style="flex:1;min-width:0">${esc(bar.text)}</span>
      ${actionHtml}
    </div>
    ${active ? `<div style="margin-top:6px;height:4px;border-radius:999px;background:#e5e3dc;overflow:hidden"><div style="height:100%;width:38%;border-radius:999px;background:#e05a44;animation:flkInlineRefineSlide 1.1s ease-in-out infinite"></div></div>` : ''}
  </div>`;
}

export async function ensureH3ImageTermsAccepted() {
  let st;
  try { st = await api('/api/v1/h3-image/status'); }
  catch (e) { toast(e.message || 'Could not check MiniMax H3 Image status', true); return false; }
  if (!st.has_key || !st.model_available) {
    toast(st.note || 'MiniMax H3 Image needs a RunPod API key and H3 Image endpoint ID in Settings', true, 6000);
    return false;
  }
  if (st.terms_accepted) return true;
  ensureStyles();
  return new Promise(resolve => {
    const overlay = document.createElement('div');
    overlay.id = 'prf-terms-overlay';
    overlay.style.cssText = `position:fixed;inset:0;z-index:${PRF_Z + 20};background:rgba(22,22,22,.28);display:flex;align-items:center;justify-content:center;padding:24px;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color:#1d1d1f`;
    overlay.innerHTML = `
      <div style="background:#fff;border:1px solid #e4e2dd;border-radius:14px;max-width:580px;width:100%;padding:22px 24px;box-shadow:0 24px 64px rgba(0,0,0,.18)">
        <div style="font-size:16px;font-weight:650;margin-bottom:6px">MiniMax H3 Image — licence & terms</div>
        <p style="font-size:12.5px;line-height:1.6;color:#45443f;margin:0 0 10px">MiniMax H3 Image runs on <strong>your RunPod Serverless ComfyUI endpoint</strong> and is governed by the <strong>MiniMax H3 Image Community License</strong> (separate from MiniMax H3 video weights). Review the licence and acceptable-use terms before generating.</p>
        <p style="font-size:12px;line-height:1.55;color:#55534e;margin:0 0 14px">Commercial product/service use above $20M USD annual revenue may require prior written authorization from MiniMax. Keep <strong>MiniMax H3</strong> attribution visible in UI labels.</p>
        <a href="https://huggingface.co/MiniMaxAI" target="_blank" rel="noopener noreferrer" style="font-size:12px;color:#2b6fc2">MiniMax AI on Hugging Face — review H3 Image model card & licence ↗</a>
        <label style="display:flex;gap:8px;align-items:flex-start;font-size:12px;margin:14px 0 18px;cursor:pointer">
          <input type="checkbox" id="prf-h3-agree" style="margin-top:2px" />
          <span>I have reviewed the MiniMax H3 Image licence and confirm my use complies with its terms and local law.</span>
        </label>
        <div style="display:flex;justify-content:flex-end;gap:8px">
          <button type="button" class="prf-btn" id="prf-h3-cancel">Cancel</button>
          <button type="button" class="prf-btn primary" id="prf-h3-ok" disabled>Agree & continue</button>
        </div>
      </div>`;
    overlay.setAttribute('data-pod-ui', '1');
    document.body.appendChild(overlay);
    const onKey = e => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      done(false);
    };
    const done = v => {
      window.removeEventListener('keydown', onKey, true);
      overlay.remove();
      resolve(v);
    };
    window.addEventListener('keydown', onKey, true);
    const cb = overlay.querySelector('#prf-h3-agree');
    const ok = overlay.querySelector('#prf-h3-ok');
    cb.onchange = () => { ok.disabled = !cb.checked; };
    overlay.querySelector('#prf-h3-cancel').onclick = () => done(false);
    overlay.addEventListener('mousedown', e => { if (e.target === overlay) done(false); });
    ok.onclick = async () => {
      ok.disabled = true;
      try {
        await api('/api/v1/h3-image/terms', 'POST', { accept: true, version: st.terms_version || '2026-12-30' });
        done(true);
      } catch (e) {
        toast(e.message || 'Could not record terms acceptance', true);
        ok.disabled = false;
      }
    };
  });
}

function podTermsOverlay({ title, bodyHtml, zIndex = 1200, onMount }) {
  ensureStyles();
  return new Promise(resolve => {
    const overlay = document.createElement('div');
    overlay.setAttribute('data-pod-ui', '1');
    overlay.style.cssText = `position:fixed;inset:0;z-index:${zIndex};background:rgba(22,22,22,.28);display:flex;align-items:center;justify-content:center;padding:24px;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color:#1f2328`;
    overlay.innerHTML = `
      <div style="background:#fff;border:1px solid #e2e5ea;border-radius:14px;max-width:600px;width:100%;max-height:90vh;overflow-y:auto;padding:22px 24px;box-shadow:0 24px 64px rgba(0,0,0,.18)">
        <div style="font-size:16px;font-weight:650;margin-bottom:8px;color:#141413">${esc(title)}</div>
        ${bodyHtml}
      </div>`;
    document.body.appendChild(overlay);
    let settled = false;
    const onKey = e => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      done(false);
    };
    const done = v => {
      if (settled) return;
      settled = true;
      window.removeEventListener('keydown', onKey, true);
      overlay.remove();
      resolve(v);
    };
    window.addEventListener('keydown', onKey, true);
    overlay.addEventListener('mousedown', e => { if (e.target === overlay) done(false); });
    overlay.querySelector('[data-pt-cancel]').onclick = () => done(false);
    if (onMount) onMount(overlay, done);
  });
}

function showH3VideoTermsModal(zIndex = 1200) {
  const bodyHtml = `
    <p style="font-size:12.5px;line-height:1.6;color:#45443f;margin:0 0 10px">MiniMax H3 video &amp; still weights on your RunPod Pod are governed by the <strong>MiniMax H3 Community License</strong> (separate from the H3 Image license).</p>
    <ul style="font-size:12px;line-height:1.6;color:#3a3935;margin:0 0 12px;padding-left:18px">
      <li><strong>Excluded territories:</strong> the license does not apply in the US, EU, UK, or South Korea (Republic of Korea).</li>
      <li><strong>Commercial ceiling:</strong> commercial product/service use above <strong>$20M USD</strong> annual revenue requires prior written authorization from MiniMax.</li>
      <li><strong>Attribution:</strong> commercial user interfaces must prominently display <strong>"MiniMax H3"</strong>.</li>
      <li><strong>Acceptable use &amp; disclosure:</strong> no military/malware/high-risk uses, no training other AI models on H3 or its outputs, and AI-content disclosure on public posts.</li>
    </ul>
    <a href="https://huggingface.co/MiniMaxAI/MiniMax-H3" target="_blank" rel="noopener noreferrer" style="font-size:12px;color:#2b6fc2">Read the MiniMax H3 license on Hugging Face ↗</a>
    <label style="display:flex;gap:8px;align-items:flex-start;font-size:12px;margin:12px 0 6px;cursor:pointer">
      <input type="checkbox" data-pt-terr style="margin-top:2px" />
      <span>I confirm I am not in an excluded territory (US, EU, UK, or South Korea) and my use of the model complies with applicable territorial restrictions.</span>
    </label>
    <label style="display:flex;gap:8px;align-items:flex-start;font-size:12px;margin:6px 0 16px;cursor:pointer">
      <input type="checkbox" data-pt-agree style="margin-top:2px" />
      <span>I have reviewed and agree to the MiniMax H3 license and acceptable-use terms.</span>
    </label>
    <div style="display:flex;justify-content:flex-end;gap:8px">
      <button type="button" class="prf-btn" data-pt-cancel>Cancel</button>
      <button type="button" class="prf-btn primary" data-pt-ok disabled>Accept terms &amp; continue</button>
    </div>`;
  return podTermsOverlay({
    title: 'MiniMax H3 Video — license & terms',
    bodyHtml,
    zIndex,
    onMount: (overlay, done) => {
      const terr = overlay.querySelector('[data-pt-terr]');
      const cb = overlay.querySelector('[data-pt-agree]');
      const ok = overlay.querySelector('[data-pt-ok]');
      const sync = () => { ok.disabled = !(terr.checked && cb.checked); };
      terr.onchange = sync;
      cb.onchange = sync;
      ok.onclick = async () => {
        ok.disabled = true;
        try {
          await api('/api/v1/runpod-pod/terms', 'POST', { kind: 'h3_video' });
          done(true);
        } catch (e) {
          toast(e.message || 'Could not record H3 video terms acceptance', true);
          ok.disabled = false;
        }
      };
    },
  });
}

function showLtxTermsModal(initialTerms, zIndex = 1200) {
  const needToken = !(initialTerms && initialTerms.has_hf_token);
  const bodyHtml = `
    <p style="font-size:12.5px;line-height:1.6;color:#45443f;margin:0 0 10px">LTX 2.5 weights are gated by Lightricks on Hugging Face. They download to your pod only with <strong>your Hugging Face access token</strong> for an account that has accepted the <strong>Lightricks/LTX-2.5</strong> license.</p>
    ${needToken ? `<label class="prf-lbl" for="pt-ltx-hf">Hugging Face token (stored in local studio Settings)</label>
    <input type="password" id="pt-ltx-hf" class="prf-ta" style="margin-bottom:10px" placeholder="hf_…" autocomplete="off" />` : '<p style="font-size:12px;color:#1b7a4a;margin:0 0 10px">✓ A Hugging Face token is already saved in Settings.</p>'}
    <div style="margin-bottom:12px"><a href="https://huggingface.co/Lightricks/LTX-2.5" target="_blank" rel="noopener noreferrer" style="font-size:12px;color:#2b6fc2">Open Lightricks/LTX-2.5 on Hugging Face &amp; accept license ↗</a></div>
    <label style="display:flex;gap:8px;align-items:flex-start;font-size:12px;margin:0 0 16px;cursor:pointer">
      <input type="checkbox" data-pt-agree style="margin-top:2px" />
      <span>I confirmed on Hugging Face that I accepted the Lightricks/LTX-2.5 license for this Hugging Face account.</span>
    </label>
    <div style="display:flex;justify-content:flex-end;gap:8px">
      <button type="button" class="prf-btn" data-pt-cancel>Cancel</button>
      <button type="button" class="prf-btn primary" data-pt-ok ${needToken ? 'disabled' : ''} data-need-token="${needToken ? '1' : '0'}">Confirm &amp; continue</button>
    </div>`;
  return podTermsOverlay({
    title: 'LTX 2.5 — Hugging Face license & token',
    bodyHtml,
    zIndex,
    onMount: (overlay, done) => {
      const cb = overlay.querySelector('[data-pt-agree]');
      const inp = overlay.querySelector('#pt-ltx-hf');
      const ok = overlay.querySelector('[data-pt-ok]');
      const sync = () => {
        const tokOk = needToken ? !!(inp && inp.value.trim()) : true;
        ok.disabled = !(cb.checked && tokOk);
      };
      cb.onchange = sync;
      if (inp) inp.oninput = sync;
      ok.onclick = async () => {
        ok.disabled = true;
        try {
          if (inp && inp.value.trim()) {
            await api('/api/v1/settings', 'POST', { hf_token: inp.value.trim() });
          }
          await api('/api/v1/runpod-pod/terms', 'POST', { kind: 'ltx_hf' });
          done(true);
        } catch (e) {
          toast(e.message || 'Could not confirm LTX license', true);
          ok.disabled = false;
        }
      };
    },
  });
}

function showH3ImagePodTermsModal(zIndex = 1200) {
  const bodyHtml = `
    <p style="font-size:12.5px;line-height:1.6;color:#45443f;margin:0 0 10px">This accepts the <strong>MiniMax H3 Image Community License</strong> used for MiniMax H3 Image on <strong>both your RunPod Pod and RunPod Serverless</strong>. You only need to accept it once.</p>
    <p style="font-size:12px;line-height:1.55;color:#55534e;margin:0 0 12px">Commercial product/service use above $20M USD annual revenue may require prior written authorization from MiniMax. Keep <strong>MiniMax H3</strong> attribution visible in UI labels and follow the model's acceptable-use policy.</p>
    <a href="https://huggingface.co/MiniMaxAI/MiniMax-H3-Image" target="_blank" rel="noopener noreferrer" style="font-size:12px;color:#2b6fc2">Review MiniMax-H3-Image model card &amp; license on Hugging Face ↗</a>
    <label style="display:flex;gap:8px;align-items:flex-start;font-size:12px;margin:14px 0 18px;cursor:pointer">
      <input type="checkbox" data-pt-agree style="margin-top:2px" />
      <span>I have reviewed and agree to the MiniMax H3 Image Community License terms and confirm my use complies with applicable law.</span>
    </label>
    <div style="display:flex;justify-content:flex-end;gap:8px">
      <button type="button" class="prf-btn" data-pt-cancel>Cancel</button>
      <button type="button" class="prf-btn primary" data-pt-ok disabled>Accept terms &amp; continue</button>
    </div>`;
  return podTermsOverlay({
    title: 'MiniMax H3 Image terms',
    bodyHtml,
    zIndex,
    onMount: (overlay, done) => {
      const cb = overlay.querySelector('[data-pt-agree]');
      const ok = overlay.querySelector('[data-pt-ok]');
      cb.onchange = () => { ok.disabled = !cb.checked; };
      ok.onclick = async () => {
        ok.disabled = true;
        try {
          await api('/api/v1/runpod-pod/terms', 'POST', { kind: 'h3_image' });
          done(true);
        } catch (e) {
          toast(e.message || 'Could not record H3 Image terms acceptance', true);
          ok.disabled = false;
        }
      };
    },
  });
}

export async function ensurePodTermsForModel(model) {
  if (!model) return true;
  if (model === 'h3-pod-image' || model === 'h3-pod-image-edit') {
    try {
      const st = await api('/api/v1/runpod-pod/terms');
      if (st && st.h3_image_accepted) return true;
    } catch (e) {
      toast(e.message || 'Could not check H3 Image terms status', true);
      return false;
    }
    return showH3ImagePodTermsModal(1200);
  }
  if (model === 'h3-pod-video' || model === 'h3-pod-still') {
    try {
      const st = await api('/api/v1/runpod-pod/terms');
      if (st && st.h3_video_accepted) return true;
    } catch (e) {
      toast(e.message || 'Could not check RunPod pod terms', true);
      return false;
    }
    return showH3VideoTermsModal(1200);
  }
  if (model === 'ltx-pod-video') {
    let st = null;
    try {
      st = await api('/api/v1/runpod-pod/terms');
      if (st && st.ltx_hf_confirmed && st.has_hf_token) return true;
    } catch (e) {
      toast(e.message || 'Could not check LTX license status', true);
      return false;
    }
    return showLtxTermsModal(st, 1200);
  }
  return true;
}

export { showH3VideoTermsModal, showH3ImagePodTermsModal };

export async function autoRefineImagePrompt(opts = {}) {
  const prompt = String(opts.prompt || '').trim();
  const silent = !!opts.silent;
  if (!prompt) return { prompt: '', negativePrompt: opts.negativePrompt || '', mode: 'skip', errorMsg: '' };
  if (!silent) toast('✦ Refining prompt with AI…');
  try {
    const res = await api('/api/v1/prompts/refine', 'POST', {
      project_id: opts.projectId || '',
      kind: 'image',
      prompt,
      negative_prompt: opts.negativePrompt || '',
      model: opts.model || '',
      edit_mode: opts.editMode || '',
      aspect_ratio: opts.aspectRatio || '',
      scene_id: opts.sceneId || '',
      source_node_id: opts.sourceNodeId || '',
      refs: Array.isArray(opts.refs) ? opts.refs.map(r => ({
        node_id: r.node_id || r.nodeId || '',
        path: typeof r.path === 'string' ? r.path : '',
        role: r.role || 'reference',
      })) : [],
      extra_context: opts.extraContext || '',
      use_local: !!opts.useLocal,
    });
    const out = res && typeof res.prompt === 'string' ? res.prompt.trim() : '';
    const okMode = res && (res.mode === 'ai' || (opts.useLocal && res.mode === 'local'));
    if (okMode && out) {
      if (!silent) toast(res.mode === 'local' ? '✦ Prompt expanded with local craft' : '✦ Prompt refined with AI');
      return { prompt: out, negativePrompt: res.negative_prompt || '', mode: res.mode, errorMsg: '' };
    }
    if (!silent) toast('AI prompt refinement unavailable — continuing with your prompt', false, 5200);
    return { prompt, negativePrompt: opts.negativePrompt || '', mode: (res && res.mode) || 'original', errorMsg: (res && res.note) || '' };
  } catch (e) {
    const msg = (e && e.message) || 'error';
    if (!silent) toast(`AI prompt refine failed (${msg})`, true, 5200);
    return { prompt, negativePrompt: opts.negativePrompt || '', mode: 'error', errorMsg: msg };
  }
}

export function refinePromptModal(opts = {}) {
  ensureStyles();
  const kind = opts.kind === 'video' ? 'video' : 'image';
  const old = document.getElementById('prf-overlay');
  if (old) old.remove();

  let currentCtx = null;
  const readCtx = () => {
    let base = {};
    if (typeof opts.getContext === 'function') {
      try { base = opts.getContext() || {}; } catch { base = {}; }
    } else {
      base = {
        prompt: opts.prompt || '', negativePrompt: opts.negativePrompt || '', model: opts.model || '',
        refs: opts.refs || [], sceneId: opts.sceneId || '', editMode: opts.editMode || '', aspectRatio: opts.aspectRatio || '',
      };
    }
    return {
      project_id: base.projectId || (opts.projectId || ''),
      kind,
      prompt: String(base.prompt ?? base.promptText ?? '').trim(),
      negative_prompt: base.negativePrompt || base.negative_prompt || '',
      model: base.model || '',
      edit_mode: base.editMode || base.edit_mode || '',
      aspect_ratio: base.aspectRatio || base.aspect_ratio || '',
      scene_id: base.sceneId || base.scene_id || '',
      source_node_id: base.sourceNodeId || base.source_node_id || '',
      refs: Array.isArray(base.refs) ? base.refs.map(r => ({
        node_id: r.node_id || r.nodeId || '',
        path: typeof r.path === 'string' ? r.path : '',
        role: r.role || 'reference',
      })) : [],
    };
  };

  const overlay = document.createElement('div');
  overlay.id = 'prf-overlay';
  overlay.innerHTML = `
    <div class="prf-card" role="dialog" aria-modal="true" aria-label="Refine prompt">
      <div class="prf-head">
        <div>
          <div class="prf-title">Refine ${kind === 'video' ? 'motion' : 'image'} prompt</div>
          <div class="prf-sub">Model-aware prompt agent using attached reference roles, notes and canon bibles</div>
        </div>
        <button type="button" class="prf-btn" id="prf-close">Close</button>
      </div>
      <div class="prf-body" id="prf-body"></div>
      <div class="prf-foot" id="prf-foot"></div>
    </div>`;
  document.body.appendChild(overlay);

  const body = overlay.querySelector('#prf-body');
  const foot = overlay.querySelector('#prf-foot');
  const close = () => { overlay.remove(); };
  overlay.querySelector('#prf-close').onclick = close;
  overlay.addEventListener('mousedown', e => { if (e.target === overlay) close(); });

  const onKey = e => {
    if (!overlay.isConnected) { document.removeEventListener('keydown', onKey, true); return; }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
  };
  document.addEventListener('keydown', onKey, true);

  let lastResult = null;
  let savedInstr = '';

  const run = async (useLocal = false) => {
    const ctx = readCtx();
    if (!ctx.prompt) { toast('Write a prompt first — even a rough one-line idea works', true); return; }
    const instrEl = overlay.querySelector('#prf-instr');
    const instruction = instrEl ? instrEl.value.trim() : savedInstr;
    savedInstr = instruction;
    currentCtx = ctx;
    body.innerHTML = `<div class="prf-load"><div class="prf-spin"></div><div>${useLocal ? 'Building local craft expansion…' : 'AI agent is refining prompt for the selected model…'}</div><div style="font-size:11.5px;color:#8a887f">Incorporating model grammar, style bible and attached reference roles</div></div>`;
    foot.innerHTML = `<span style="font-size:11.5px;color:#7a7870">This never runs a generation — it only prepares prompt text.</span><button type="button" class="prf-btn" id="prf-cancel-load">Cancel</button>`;
    overlay.querySelector('#prf-cancel-load').onclick = close;
    try {
      const res = await api('/api/v1/prompts/refine', 'POST', {
        project_id: ctx.project_id,
        kind: ctx.kind,
        prompt: ctx.prompt,
        negative_prompt: ctx.negative_prompt,
        model: ctx.model,
        edit_mode: ctx.edit_mode,
        aspect_ratio: ctx.aspect_ratio,
        scene_id: ctx.scene_id,
        source_node_id: ctx.source_node_id,
        refs: ctx.refs,
        extra_context: instruction,
        use_local: useLocal,
      });
      if (!overlay.isConnected) return;
      lastResult = res;
      renderPreview(instruction);
    } catch (e) {
      if (!overlay.isConnected) return;
      const msg = e.message || 'Prompt refinement failed';
      body.innerHTML = `
        <div class="prf-err">${esc(msg)}</div>
        <div class="prf-note ${e.code === 'llm_refine_failed' ? 'warn' : ''}">If AI agent failed, check your LLM base URL, model name and API key in Settings (OpenRouter works with base <code>https://openrouter.ai/api/v1</code>). You can still generate a model-aware local craft expansion below.</div>
        <label class="prf-lbl">Original prompt</label>
        <div class="prf-ta" style="white-space:pre-wrap">${esc(ctx.prompt)}</div>`;
      foot.innerHTML = `
        <button type="button" class="prf-btn" id="prf-cancel-err">Cancel</button>
        <div style="display:flex;gap:8px">
          <button type="button" class="prf-btn" id="prf-local-err">Use local craft expansion</button>
          <button type="button" class="prf-btn primary" id="prf-retry-err">Retry AI refine</button>
        </div>`;
      overlay.querySelector('#prf-cancel-err').onclick = close;
      overlay.querySelector('#prf-local-err').onclick = () => run(true);
      overlay.querySelector('#prf-retry-err').onclick = () => run(false);
    }
  };

  const renderPreview = instruction => {
    const r = lastResult || {};
    const isAi = r.mode === 'ai';
    body.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:12px">
        <span class="prf-mode ${isAi ? 'ai' : 'local'}" id="prf-mode-badge">${isAi ? '✦ AI agent · ' + esc(r.model_used || 'LLM') : 'Local craft expansion · template'}</span>
        <span style="font-size:11.5px;color:#6f6d66">${r.used_refs ? `${r.used_refs} reference(s) considered` : 'No reference images attached'}${r.used_characters && r.used_characters.length ? ' · Cast: ' + esc(r.used_characters.join(', ')) : ''}</span>
      </div>
      ${r.note ? `<div class="prf-note ${isAi ? '' : 'warn'}">${esc(r.note)}</div>` : ''}
      <div style="display:grid;grid-template-columns:1fr auto;gap:10px;align-items:end;margin-bottom:12px">
        <div>
          <label class="prf-lbl" for="prf-instr">Extra direction for AI (optional — e.g. “moodier lighting, emphasize rain on window”)</label>
          <input type="text" class="prf-ta instr" id="prf-instr" value="${esc(instruction || '')}" placeholder="Add specific direction for the next refine pass…" />
        </div>
        <button type="button" class="prf-btn" id="prf-rerun-note" style="height:38px">Refine again</button>
      </div>
      <div class="prf-grid">
        <div>
          <label class="prf-lbl">Original</label>
          <textarea class="prf-ta" id="prf-orig" rows="8" readonly>${esc((currentCtx && currentCtx.prompt) || '')}</textarea>
        </div>
        <div>
          <label class="prf-lbl" for="prf-out-prompt">Refined prompt (editable before applying)</label>
          <textarea class="prf-ta out" id="prf-out-prompt" rows="8">${esc(r.prompt || '')}</textarea>
        </div>
      </div>
      ${r.negative_prompt ? `<div style="margin-top:12px"><label class="prf-lbl" for="prf-out-neg">Negative prompt</label><input type="text" class="prf-ta" id="prf-out-neg" value="${esc(r.negative_prompt)}" /></div>` : ''}
      ${Array.isArray(r.changes) && r.changes.length ? `<div style="margin-top:14px"><label class="prf-lbl">What changed</label><ul class="prf-changes">${r.changes.slice(0, 8).map(c => `<li>${esc(c)}</li>`).join('')}</ul></div>` : ''}`;
    const rerun = overlay.querySelector('#prf-rerun-note');
    if (rerun) rerun.onclick = () => run(false);
    const instrInput = overlay.querySelector('#prf-instr');
    if (instrInput) instrInput.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); run(false); } };

    foot.innerHTML = `
      <span style="font-size:11.5px;color:#6f6d66">${isAi ? 'Generated by your configured LLM endpoint. Preview before applying.' : 'Set an LLM API key in Settings for AI agent rewriting (OpenRouter / OpenAI / Kimi compatible).'}</span>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button type="button" class="prf-btn" id="prf-cancel">Cancel</button>
        ${isAi ? `<button type="button" class="prf-btn" id="prf-try-local">Compare local version</button>` : ''}
        <button type="button" class="prf-btn primary" id="prf-apply">Apply to prompt</button>
      </div>`;
    overlay.querySelector('#prf-cancel').onclick = close;
    const tl = overlay.querySelector('#prf-try-local');
    if (tl) tl.onclick = () => run(true);
    overlay.querySelector('#prf-apply').onclick = () => {
      const nextText = overlay.querySelector('#prf-out-prompt').value;
      const negEl = overlay.querySelector('#prf-out-neg');
      const nextNeg = negEl ? negEl.value : ((currentCtx && currentCtx.negative_prompt) || '');
      try {
        if (typeof opts.onApply === 'function') opts.onApply(nextText, nextNeg, r);
        close();
      } catch (e) {
        toast(e.message || 'Could not apply refined prompt', true);
      }
    };
  };

  run(!!opts.forceLocal);
}

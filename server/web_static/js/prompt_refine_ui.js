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
    document.body.appendChild(overlay);
    const done = v => { overlay.remove(); resolve(v); };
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

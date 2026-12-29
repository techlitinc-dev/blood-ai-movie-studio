import { api, esc, toast } from './api.js';
import { S } from './state.js';

const SKILLS_KEY = 'flickStorySkills.v1';
const DEFAULT_SKILLS = ['director', 'acting', 'dialogue'];
const SCOPE_KINDS = ['action', 'character', 'dialogue', 'parenthetical', 'transition'];

const FALLBACK_SKILLS = [
  { id: 'director', label: 'Director & Dramaturgy', description: 'Scene formula (desire + obstacle + geometry), physical details, value turns, Murch editing priority, enter late / leave early.', source_label: 'visual-skills + screenwriting-skills', source_url: 'https://github.com/smixs/visual-skills', license: 'CC-BY-4.0 / MIT' },
  { id: 'acting', label: 'Acting & Performance', description: 'Playable objectives, tactics, micro-actions (breath, gaze, jaw, hands), listening beats, subtext and silence instead of emotion labels.', source_label: 'roletrace + screenwriting-skills', source_url: 'https://github.com/LCnKeo/roletrace', license: 'MIT' },
  { id: 'dialogue', label: 'Dialogue & Subtext', description: 'Dialogue as action, said/unsaid/unsayable layers, cut throat-clearing and on-the-nose exposition, distinct character voices.', source_label: 'screenwriting-skills', source_url: 'https://github.com/jtydhr88/screenwriting-skills', license: 'MIT' },
  { id: 'series', label: 'Series Showrunner', description: 'Cold open / teaser hooks, act-out turns and cliffhangers, A/B/C plot weaving, episode target runtime pacing, season vs episodic engine.', source_label: 'screenwriting-skills (series)', source_url: 'https://github.com/jtydhr88/screenwriting-skills', license: 'MIT' },
  { id: 'continuity', label: 'Continuity & Bible Guardian', description: 'Canon evidence priority, character knowledge boundaries, prop/costume/time tracking, flags canon conflicts without silent retcons.', source_label: 'roletrace', source_url: 'https://github.com/LCnKeo/roletrace', license: 'MIT' },
];

let skillsPromise = null;

function ensureStyles() {
  if (document.getElementById('sr-styles')) return;
  const st = document.createElement('style');
  st.id = 'sr-styles';
  st.textContent = `
    #sr-overlay { position: fixed; inset: 0; z-index: 1000; background: rgba(22, 22, 22, 0.26); display: flex; align-items: center; justify-content: center; padding: 22px; box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, sans-serif; color: #1d1d1f; }
    #sr-overlay *, #sr-overlay *::before, #sr-overlay *::after { box-sizing: border-box; }
    .sr-card { background: #ffffff; border: 1px solid #e4e2dd; border-radius: 14px; width: min(1060px, 100%); max-height: 92vh; display: flex; flex-direction: column; overflow: hidden; box-shadow: 0 24px 64px rgba(0, 0, 0, 0.18); }
    .sr-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; padding: 14px 20px; border-bottom: 1px solid #eceae5; background: #ffffff; }
    .sr-title { font-size: 16px; font-weight: 650; color: #141413; }
    .sr-sub { font-size: 12px; color: #6b6a65; margin-top: 3px; }
    .sr-body { padding: 16px 20px 18px; overflow-y: auto; }
    .sr-cfg { background: #faf9f7; border: 1px solid #eceae5; border-radius: 10px; padding: 12px 14px; margin-bottom: 16px; }
    .sr-cfg-row { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
    .sr-lbl { display: block; font-size: 11px; font-weight: 600; color: #55534e; margin: 0 0 6px; text-transform: uppercase; letter-spacing: .03em; }
    .sr-scope-seg { display: inline-flex; border: 1px solid #dcd9d2; border-radius: 8px; overflow: hidden; background: #fff; }
    .sr-scope-btn { border: 0; background: #fff; color: #3a3935; padding: 6px 13px; font-size: 12px; cursor: pointer; border-right: 1px solid #eceae5; }
    .sr-scope-btn:last-child { border-right: 0; }
    .sr-scope-btn:hover { background: #f5f4f1; }
    .sr-scope-btn.active { background: #181818; color: #fff; font-weight: 600; }
    .sr-scope-info { font-size: 12px; color: #4a4944; flex: 1; min-width: 180px; }
    .sr-skills-head { display: flex; align-items: center; justify-content: space-between; margin: 11px 0 6px; cursor: pointer; user-select: none; font-size: 12px; font-weight: 600; color: #2d2c29; }
    .sr-skills-head span.sr-muted { font-weight: 400; color: #7a7872; font-size: 11.5px; }
    .sr-skills-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(230px, 1fr)); gap: 8px; }
    .sr-skill-card { display: flex; align-items: flex-start; gap: 8px; background: #fff; border: 1px solid #e5e3de; border-radius: 8px; padding: 8px 10px; cursor: pointer; transition: border-color .12s, background .12s; }
    .sr-skill-card:hover { border-color: #cfcbc2; background: #fdfdfb; }
    .sr-skill-card.checked { border-color: #b7a8e8; background: #fbf9ff; }
    .sr-skill-card input[type="checkbox"] { margin: 3px 0 0; accent-color: #5b3fd1; flex-shrink: 0; }
    .sr-skill-body { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px; }
    .sr-skill-top { display: flex; align-items: center; justify-content: space-between; gap: 6px; flex-wrap: wrap; font-size: 12px; color: #1d1d1f; }
    .sr-skill-link { font-size: 10.5px; font-weight: 400; color: #4f6fb2; text-decoration: none; }
    .sr-skill-link:hover { text-decoration: underline; }
    .sr-skill-desc { font-size: 11px; line-height: 1.4; color: #66645e; }
    .sr-instr-row { display: grid; grid-template-columns: 1fr auto; gap: 10px; align-items: end; margin-top: 11px; }
    .sr-instr { width: 100%; border: 1px solid #dcd9d2; border-radius: 8px; padding: 8px 10px; font-size: 12.5px; line-height: 1.45; background: #fff; color: #1d1d1f; resize: vertical; font-family: inherit; min-height: 40px; }
    .sr-instr:focus { outline: none; border-color: #9b8be0; box-shadow: 0 0 0 2px rgba(91, 63, 209, 0.12); }
    .sr-btn { display: inline-flex; align-items: center; justify-content: center; gap: 6px; border: 1px solid #d9d6cf; background: #fff; color: #1d1d1f; border-radius: 8px; padding: 8px 14px; font-size: 12.5px; font-weight: 500; cursor: pointer; white-space: nowrap; }
    .sr-btn:hover:not(:disabled) { background: #f4f3ef; }
    .sr-btn.primary { background: #181818; border-color: #181818; color: #fff; }
    .sr-btn.primary:hover:not(:disabled) { background: #2e2e2e; }
    .sr-btn:disabled { opacity: .5; cursor: default; }
    .sr-mode { display: inline-flex; align-items: center; gap: 6px; font-size: 11.5px; font-weight: 600; padding: 4px 11px; border-radius: 999px; }
    .sr-mode.ai { background: #ece8fb; color: #4a2fb5; }
    .sr-mode.local { background: #fff4d6; color: #7a5400; }
    .sr-note { font-size: 12px; line-height: 1.5; color: #5a5852; background: #f7f6f3; border: 1px solid #eceae5; border-radius: 8px; padding: 8px 11px; margin: 10px 0; }
    .sr-note.warn { background: #fffaf0; border-color: #f0e1bc; color: #6a4a08; }
    .sr-summary { font-size: 13px; font-weight: 600; color: #22211e; margin: 8px 0 4px; }
    .sr-changes { margin: 6px 0 10px; padding-left: 18px; font-size: 12px; color: #3a3935; line-height: 1.55; }
    .sr-skill-chips { display: flex; flex-wrap: wrap; gap: 5px; margin: 8px 0 0; }
    .sr-skill-chip { font-size: 10.5px; background: #f2f0fa; color: #4a359e; border-radius: 10px; padding: 2px 8px; }
    .sr-grid { display: grid; grid-template-columns: 1fr 1.25fr; gap: 14px; margin-top: 12px; }
    @media (max-width: 820px) { .sr-grid { grid-template-columns: 1fr; } .sr-instr-row { grid-template-columns: 1fr; } }
    .sr-orig { margin: 0; white-space: pre-wrap; word-break: break-word; background: #faf9f7; border: 1px solid #e6e4df; border-radius: 8px; padding: 10px 12px; font-family: 'Courier New', Courier, monospace; font-size: 12px; line-height: 1.5; color: #2b2a27; max-height: 440px; overflow-y: auto; min-height: 160px; }
    .sr-refined-block { width: 100%; border: 1px solid #b9d8c6; border-radius: 8px; background: #fff; color: #1d1d1f; padding: 10px 12px; font-family: 'Courier New', Courier, monospace; font-size: 12.5px; line-height: 1.55; resize: vertical; }
    .sr-lines-ed { display: flex; flex-direction: column; gap: 5px; max-height: 440px; overflow-y: auto; border: 1px solid #e5e3de; background: #fdfdfc; border-radius: 8px; padding: 8px; }
    .sr-line-row { display: grid; grid-template-columns: 108px 112px 1fr 26px; gap: 5px; align-items: center; }
    .sr-line-row select, .sr-line-row input, .sr-line-row textarea { width: 100%; border: 1px solid #dcd9d2; border-radius: 6px; background: #fff; color: #1d1d1f; font-size: 11.5px; padding: 5px 6px; font-family: inherit; }
    .sr-line-row textarea { resize: vertical; line-height: 1.35; min-height: 29px; }
    .sr-line-row.sr-k-character .sr-sp { font-weight: 600; text-transform: uppercase; border-color: #c7bff0; }
    .sr-line-row.sr-k-dialogue .sr-sp { color: #444; }
    .sr-line-row.sr-k-action .sr-sp, .sr-line-row.sr-k-parenthetical .sr-sp, .sr-line-row.sr-k-transition .sr-sp { background: #f7f6f3; color: #8a887f; }
    .sr-line-row select:focus, .sr-line-row input:focus, .sr-line-row textarea:focus { outline: none; border-color: #8f7de0; }
    .sr-del { border: 0; background: transparent; color: #9a9690; font-size: 15px; cursor: pointer; border-radius: 4px; line-height: 1; padding: 4px 0; }
    .sr-del:hover { background: #fdf0ef; color: #b33328; }
    .sr-add-line { align-self: flex-start; margin-top: 4px; border: 1px dashed #d5d2ca; background: #fff; color: #444; border-radius: 6px; padding: 4px 10px; font-size: 11.5px; cursor: pointer; }
    .sr-add-line:hover { background: #f5f4f1; }
    .sr-err { background: #fdf0ef; border: 1px solid #f3cfcb; color: #8a2820; padding: 11px 13px; border-radius: 8px; font-size: 12.5px; line-height: 1.5; margin-bottom: 12px; }
    .sr-err-acts { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 8px; }
    .sr-empty { padding: 34px 20px; text-align: center; color: #7d7b74; font-size: 12.5px; background: #faf9f7; border: 1px dashed #e2dfd8; border-radius: 10px; line-height: 1.6; }
    .sr-load { display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 40px 20px; gap: 10px; color: #4a4944; font-size: 13px; background: #faf9f7; border-radius: 10px; }
    .sr-load-sub { font-size: 11.5px; color: #8a887f; }
    .sr-spin { width: 26px; height: 26px; border: 3px solid #e6e3dc; border-top-color: #222; border-radius: 50%; animation: srSpin 0.85s linear infinite; }
    @keyframes srSpin { to { transform: rotate(360deg); } }
    .sr-foot { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 12px 20px; border-top: 1px solid #eceae5; background: #faf9f7; flex-wrap: wrap; }
    .sr-foot-hint { font-size: 11.5px; color: #6f6d66; }
    .sr-foot-btns { display: flex; gap: 8px; flex-wrap: wrap; }
  `;
  document.head.appendChild(st);
}

function loadSkills() {
  if (skillsPromise) return skillsPromise;
  skillsPromise = api('/api/v1/skills')
    .then(r => {
      const items = (r && Array.isArray(r.items)) ? r.items : [];
      const byId = new Map(items.map(s => [s.id, s]));
      return FALLBACK_SKILLS.map(f => Object.assign({}, f, byId.get(f.id) || {}));
    })
    .catch(() => FALLBACK_SKILLS.slice());
  return skillsPromise;
}

function isSeriesProject() {
  const kind = (S.bundle && S.bundle.project_kind) || (S.bundle && S.bundle.project && S.bundle.project.project_kind) || '';
  return kind === 'series';
}

function defaultSelectedSkills() {
  try {
    const raw = localStorage.getItem(SKILLS_KEY);
    if (raw) {
      const arr = JSON.parse(raw);
      if (Array.isArray(arr)) return arr.filter(x => typeof x === 'string');
    }
  } catch { /* ignore */ }
  const base = DEFAULT_SKILLS.slice();
  if (isSeriesProject()) base.push('series');
  return base;
}

function persistSkills(ids) {
  try { localStorage.setItem(SKILLS_KEY, JSON.stringify(ids)); } catch { /* ignore */ }
}

function skillCardHtml(s, checked) {
  const url = s.source_url || '';
  return `<label class="sr-skill-card ${checked ? 'checked' : ''}" data-sr-skill-card="${esc(s.id)}">
    <input type="checkbox" class="sr-skill-cb" value="${esc(s.id)}" ${checked ? 'checked' : ''}>
    <span class="sr-skill-body">
      <span class="sr-skill-top">
        <strong>${esc(s.label || s.id)}</strong>
        ${url ? `<a class="sr-skill-link" href="${esc(url)}" target="_blank" rel="noopener noreferrer" title="${esc((s.source_label || 'Source') + (s.license ? ' · ' + s.license : ''))}">Source ↗</a>` : ''}
      </span>
      <span class="sr-skill-desc">${esc(s.description || '')}</span>
      ${s.license ? `<span style="font-size:10px;color:#7a7872">${esc(s.license)}</span>` : ''}
    </span>
  </label>`;
}

function lineRowHtml(ln) {
  const kind = SCOPE_KINDS.includes(ln.kind) ? ln.kind : 'action';
  const speaker = ln.speaker || (kind === 'character' ? String(ln.text || '').trim().toUpperCase() : '');
  const opts = SCOPE_KINDS.map(k => `<option value="${k}" ${k === kind ? 'selected' : ''}>${k.charAt(0).toUpperCase() + k.slice(1)}</option>`).join('');
  return `<div class="sr-line-row sr-k-${kind}" data-sr-row data-delivery="${esc(ln.delivery || '')}">
    <select data-sr-kind title="Line type">${opts}</select>
    <input type="text" data-sr-speaker value="${esc(speaker)}" placeholder="Speaker" title="Speaker cue / dialogue owner">
    <textarea data-sr-text rows="${kind === 'action' ? 2 : 1}" placeholder="${kind === 'character' ? 'CHARACTER' : kind === 'dialogue' ? 'Dialogue…' : kind === 'parenthetical' ? '(beat)' : 'Line text…'}">${esc(ln.text || '')}</textarea>
    <button type="button" class="sr-del" data-sr-del title="Remove row">×</button>
  </div>`;
}

export function openStoryRefineDialog(opts = {}) {
  ensureStyles();
  const old = document.getElementById('sr-overlay');
  if (old) old.remove();

  const initialScope = ['scene', 'lines', 'block'].includes(opts.scope) ? opts.scope : 'scene';
  const state = {
    scope: initialScope,
    sceneId: opts.sceneId || '',
    blockId: opts.blockId || '',
    lineIds: Array.isArray(opts.lineIds) ? opts.lineIds.slice() : [],
    instruction: opts.instruction || '',
    selectedSkills: defaultSelectedSkills(),
    running: false,
    applying: false,
    lastResult: null,
    skillsCatalog: FALLBACK_SKILLS.slice(),
  };

  const overlay = document.createElement('div');
  overlay.id = 'sr-overlay';
  overlay.innerHTML = `
    <div class="sr-card" role="dialog" aria-modal="true" aria-label="Refine story with AI">
      <div class="sr-head">
        <div>
          <div class="sr-title">✨ Refine Story with AI</div>
          <div class="sr-sub">Apply craft skills to a scene, selected line(s), or story block — preview and edit before applying</div>
        </div>
        <button type="button" class="sr-btn" data-sr-close>Close</button>
      </div>
      <div class="sr-body">
        <div class="sr-cfg">
          <div class="sr-cfg-row">
            <span class="sr-lbl" style="margin:0">Scope</span>
            <div class="sr-scope-seg">
              <button type="button" class="sr-scope-btn" data-sr-scope="scene">Scene</button>
              <button type="button" class="sr-scope-btn" data-sr-scope="lines">Line(s)</button>
              <button type="button" class="sr-scope-btn" data-sr-scope="block">Block</button>
            </div>
            <div class="sr-scope-info" data-sr-scope-info></div>
          </div>
          <div class="sr-skills-head" data-sr-skills-toggle>
            <span>Craft skills <span class="sr-muted" data-sr-skill-count></span></span>
            <span class="sr-muted" data-sr-skills-arrow>▾</span>
          </div>
          <div class="sr-skills-grid" id="sr-skills-sec"></div>
          <div class="sr-instr-row">
            <div>
              <label class="sr-lbl" for="sr-instr">Direction for the rewrite (optional)</label>
              <textarea class="sr-instr" id="sr-instr" rows="2" placeholder="e.g. Tighten dialogue, add subtext, keep confrontation in kitchen…">${esc(state.instruction)}</textarea>
            </div>
            <button type="button" class="sr-btn primary" id="sr-run">Run refine</button>
          </div>
        </div>
        <div id="sr-preview"></div>
      </div>
      <div class="sr-foot">
        <span class="sr-foot-hint">Nothing is changed until you click Apply. Top-bar Undo reverts applied changes.</span>
        <div class="sr-foot-btns">
          <button type="button" class="sr-btn" data-sr-close>Cancel</button>
          <button type="button" class="sr-btn primary" id="sr-apply" style="display:none">Apply changes</button>
        </div>
      </div>
    </div>`;
  document.body.appendChild(overlay);

  const previewEl = overlay.querySelector('#sr-preview');
  const applyBtn = overlay.querySelector('#sr-apply');
  const runBtn = overlay.querySelector('#sr-run');
  const scopeInfoEl = overlay.querySelector('[data-sr-scope-info]');

  const close = () => {
    document.removeEventListener('keydown', onKey, true);
    overlay.remove();
  };
  const onKey = e => {
    if (!overlay.isConnected) { document.removeEventListener('keydown', onKey, true); return; }
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopImmediatePropagation();
      close();
    }
  };
  document.addEventListener('keydown', onKey, true);

  overlay.addEventListener('mousedown', e => { if (e.target === overlay) close(); });

  const scopeSummaryText = () => {
    const scLabel = opts.sceneLabel || (state.sceneId ? `scene ${String(state.sceneId).slice(0, 8)}…` : 'no scene selected');
    if (state.scope === 'scene') return `Target: ${scLabel} (all non-heading lines in scene)`;
    if (state.scope === 'lines') return `Target: ${state.lineIds.length} line(s) in ${scLabel}`;
    const snippet = (opts.blockLabel || opts.blockPreview || (state.blockId ? `block ${String(state.blockId).slice(0, 8)}…` : 'no block selected'));
    return `Target block: ${String(snippet).slice(0, 90)}`;
  };

  const renderScopeState = () => {
    overlay.querySelectorAll('[data-sr-scope]').forEach(b => b.classList.toggle('active', b.dataset.srScope === state.scope));
    scopeInfoEl.textContent = scopeSummaryText();
  };

  const renderSkills = () => {
    const sec = overlay.querySelector('#sr-skills-sec');
    const chosen = new Set(state.selectedSkills);
    sec.innerHTML = state.skillsCatalog.map(s => skillCardHtml(s, chosen.has(s.id))).join('');
    const cnt = overlay.querySelector('[data-sr-skill-count]');
    if (cnt) cnt.textContent = `· ${chosen.size} selected`;
  };

  const renderEmptyPreview = () => {
    applyBtn.style.display = 'none';
    previewEl.innerHTML = `<div class="sr-empty">Pick your craft skills and optional direction above, then click <strong>Run refine</strong>.<br>You will get a side-by-side preview to edit before applying anything.</div>`;
  };

  const run = async useLocal => {
    if (state.running) return;
    const instrEl = overlay.querySelector('#sr-instr');
    state.instruction = instrEl ? instrEl.value : state.instruction;
    if (state.scope === 'scene' && !state.sceneId) { toast('No scene target — pick a scene scope or focus a scene first', true); return; }
    if (state.scope === 'lines' && (!state.sceneId || !state.lineIds.length)) { toast('Focus a script line first so Line(s) scope knows which lines to refine (or switch to Scene)', true); return; }
    if (state.scope === 'block' && !state.blockId) { toast('Focus a story block first (or switch scope to Scene)', true); return; }
    state.running = true;
    runBtn.disabled = true;
    applyBtn.disabled = true;
    const skillNames = state.skillsCatalog.filter(s => state.selectedSkills.includes(s.id)).map(s => s.label);
    previewEl.innerHTML = `<div class="sr-load"><div class="sr-spin"></div><div>${useLocal ? 'Running local tidy…' : `Refining ${state.scope === 'block' ? 'block' : state.scope === 'lines' ? 'selected line(s)' : 'scene'}…`}</div><div class="sr-load-sub">Skills: ${esc(skillNames.join(', ') || 'default craft rules')}</div></div>`;
    try {
      const body = {
        project_id: S.projectId || '',
        scope: state.scope,
        scene_id: state.scope === 'block' ? '' : state.sceneId,
        block_id: state.scope === 'block' ? state.blockId : '',
        line_ids: state.scope === 'lines' ? state.lineIds.slice() : [],
        instruction: state.instruction,
        skills: state.selectedSkills.slice(),
        use_local: !!useLocal,
      };
      const res = await api('/api/v1/story/refine', 'POST', body);
      if (!overlay.isConnected) return;
      state.lastResult = res || {};
      renderPreview();
    } catch (e) {
      if (!overlay.isConnected) return;
      applyBtn.style.display = 'none';
      const msg = (e && e.message) || 'Story refine failed';
      previewEl.innerHTML = `<div class="sr-err"><strong>Refine failed:</strong> ${esc(msg)}</div>
        <div class="sr-note warn">If the AI agent failed, check your LLM key, base URL and model in Settings — or run the offline formatting & speaker-name tidy which never calls an external model.</div>
        <div class="sr-err-acts">
          <button type="button" class="sr-btn primary" data-sr-retry>Retry</button>
          <button type="button" class="sr-btn" data-sr-use-local>Use local tidy</button>
        </div>`;
      previewEl.querySelector('[data-sr-retry]').onclick = () => run(false);
      previewEl.querySelector('[data-sr-use-local]').onclick = () => run(true);
    } finally {
      state.running = false;
      runBtn.disabled = false;
      applyBtn.disabled = false;
    }
  };

  const renderPreview = () => {
    const r = state.lastResult || {};
    const isAi = r.mode === 'ai';
    applyBtn.style.display = '';
    applyBtn.disabled = false;
    const labelById = {};
    state.skillsCatalog.forEach(s => { labelById[s.id] = s.label || s.id; });
    const used = Array.isArray(r.skills_used) ? r.skills_used.filter(Boolean) : [];
    const isBlock = state.scope === 'block';
    const refinedRows = Array.isArray(r.lines) ? r.lines : [];
    previewEl.innerHTML = `
      <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
        <span class="sr-mode ${isAi ? 'ai' : 'local'}">${isAi ? '✦ AI agent · ' + esc(r.model_used || 'LLM') : 'Local tidy — no LLM key'}</span>
        ${used.length ? `<div class="sr-skill-chips">${used.map(id => `<span class="sr-skill-chip">${esc(labelById[id] || id)}</span>`).join('')}</div>` : ''}
      </div>
      ${r.summary ? `<div class="sr-summary">${esc(r.summary)}</div>` : ''}
      ${Array.isArray(r.changes) && r.changes.length ? `<ul class="sr-changes">${r.changes.map(c => `<li>${esc(c)}</li>`).join('')}</ul>` : ''}
      ${r.note ? `<div class="sr-note ${isAi ? '' : 'warn'}">${esc(r.note)}</div>` : ''}
      <div class="sr-grid">
        <div>
          <label class="sr-lbl">Original</label>
          <pre class="sr-orig">${esc(r.original_text || "(scene body is empty — new lines below are draft suggestions)")}</pre>
        </div>
        <div>
          <label class="sr-lbl">Refined (editable before applying)</label>
          ${isBlock
            ? `<textarea class="sr-refined-block" rows="14">${esc(r.refined_text || '')}</textarea>`
            : `<div class="sr-lines-ed" data-sr-lines-ed>${refinedRows.map(lineRowHtml).join('') || '<div class="sr-empty" style="border:0;background:transparent">No lines returned — add lines manually or run refine again.</div>'}<button type="button" class="sr-add-line" data-sr-add-line>+ Add line</button></div>`}
        </div>
      </div>`;
    setTimeout(() => { try { previewEl.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch {} }, 30);
  };

  const cascadeSpeakersFrom = rowEl => {
    const rows = Array.from(overlay.querySelectorAll('[data-sr-row]'));
    const idx = rows.indexOf(rowEl);
    if (idx < 0 || rowEl.querySelector('[data-sr-kind]').value !== 'character') return;
    const spInp = rowEl.querySelector('[data-sr-speaker]');
    const txInp = rowEl.querySelector('[data-sr-text]');
    let speaker = String(spInp.value || '').trim();
    if (!speaker && txInp) { speaker = String(txInp.value || '').trim().toUpperCase(); spInp.value = speaker; }
    if (!speaker) return;
    for (let j = idx + 1; j < rows.length; j++) {
      const kind = rows[j].querySelector('[data-sr-kind]').value;
      if (kind === 'character') break;
      if (kind === 'dialogue') {
        const dsp = rows[j].querySelector('[data-sr-speaker]');
        if (dsp) dsp.value = speaker;
      }
    }
  };

  const collectLines = () => {
    const out = [];
    let lastCharSpeaker = '';
    for (const row of overlay.querySelectorAll('[data-sr-row]')) {
      const kindRaw = row.querySelector('[data-sr-kind]').value;
      const kind = SCOPE_KINDS.includes(kindRaw) ? kindRaw : 'action';
      const spInp = row.querySelector('[data-sr-speaker]');
      const txInp = row.querySelector('[data-sr-text]');
      const rawText = txInp ? txInp.value : '';
      if (!String(rawText).trim()) continue;
      let text = rawText;
      let speaker = spInp ? String(spInp.value || '').trim() : '';
      if (kind === 'character') {
        if (!speaker) speaker = String(text).trim().toUpperCase();
        speaker = speaker.toUpperCase();
        text = speaker;
        lastCharSpeaker = speaker;
      } else if (kind === 'dialogue') {
        if (!speaker) speaker = lastCharSpeaker;
      }
      out.push({ kind, speaker, text, delivery: row.dataset.delivery || '' });
    }
    return out;
  };

  const applyChanges = async () => {
    if (state.applying || !state.lastResult) return;
    const isBlock = state.scope === 'block';
    let refinedText = '';
    let lines = [];
    if (isBlock) {
      const ta = overlay.querySelector('.sr-refined-block');
      refinedText = ta ? ta.value : '';
      if (!refinedText.trim()) { toast('Refined block text is empty — nothing to apply', true); return; }
    } else {
      lines = collectLines();
      if (!lines.length) { toast('No non-empty lines to apply', true); return; }
    }
    state.applying = true;
    applyBtn.disabled = true;
    try {
      const res = await api('/api/v1/story/apply-refine', 'POST', {
        project_id: S.projectId || '',
        scope: state.scope,
        scene_id: isBlock ? '' : state.sceneId,
        block_id: isBlock ? state.blockId : '',
        refined_text: refinedText,
        lines,
        line_ids: state.lineIds.slice(),
      });
      close();
      toast('Applied — top-bar Undo reverts this change');
      if (typeof opts.onApplied === 'function') {
        try { await opts.onApplied(res || {}); } catch (err) { toast((err && err.message) || 'Applied, but view refresh failed', true); }
      }
    } catch (e) {
      state.applying = false;
      applyBtn.disabled = false;
      toast((e && e.message) || 'Could not apply refined story changes', true, 6000);
    }
  };

  overlay.addEventListener('click', e => {
    const aLink = e.target.closest('a.sr-skill-link');
    if (aLink) {
      e.preventDefault();
      e.stopPropagation();
      try { window.open(aLink.href, '_blank', 'noopener'); } catch { /* ignore */ }
      return;
    }
    if (e.target.closest('[data-sr-close]')) { close(); return; }
    const scBtn = e.target.closest('[data-sr-scope]');
    if (scBtn) {
      state.scope = scBtn.dataset.srScope;
      if (state.scope === 'lines' && !state.lineIds.length && Array.isArray(opts.fallbackLineIds)) state.lineIds = opts.fallbackLineIds.slice();
      if (state.scope === 'scene' && !state.sceneId && opts.fallbackSceneId) state.sceneId = opts.fallbackSceneId;
      if (state.scope === 'block' && !state.blockId && opts.fallbackBlockId) state.blockId = opts.fallbackBlockId;
      renderScopeState();
      return;
    }
    const skHead = e.target.closest('[data-sr-skills-toggle]');
    if (skHead) {
      const grid = overlay.querySelector('#sr-skills-sec');
      const hidden = grid.style.display === 'none';
      grid.style.display = hidden ? '' : 'none';
      overlay.querySelector('[data-sr-skills-arrow]').textContent = hidden ? '▾' : '▸';
      return;
    }
    if (e.target.closest('#sr-run')) { run(false); return; }
    if (e.target.closest('#sr-apply')) { applyChanges(); return; }
    if (e.target.closest('[data-sr-add-line]')) {
      const wrap = previewEl.querySelector('[data-sr-lines-ed]');
      if (wrap) {
        wrap.querySelectorAll('.sr-empty').forEach(x => x.remove());
        const btn = wrap.querySelector('[data-sr-add-line]');
        const tmp = document.createElement('div');
        tmp.innerHTML = lineRowHtml({ kind: 'action', text: '', speaker: '', delivery: '' }).trim();
        btn.insertAdjacentElement('beforebegin', tmp.firstElementChild);
        const rows = wrap.querySelectorAll('[data-sr-text]');
        if (rows.length) rows[rows.length - 1].focus();
      }
      return;
    }
    const delBtn = e.target.closest('[data-sr-del]');
    if (delBtn) { const row = delBtn.closest('[data-sr-row]'); if (row) row.remove(); return; }
  });

  overlay.addEventListener('change', e => {
    if (e.target.classList.contains('sr-skill-cb')) {
      const id = e.target.value;
      const set = new Set(state.selectedSkills);
      if (e.target.checked) set.add(id); else set.delete(id);
      state.selectedSkills = Array.from(set);
      const card = e.target.closest('[data-sr-skill-card]');
      if (card) card.classList.toggle('checked', e.target.checked);
      persistSkills(state.selectedSkills);
      const cnt = overlay.querySelector('[data-sr-skill-count]');
      if (cnt) cnt.textContent = `· ${state.selectedSkills.length} selected`;
      return;
    }
    if (e.target.hasAttribute('data-sr-kind')) {
      const row = e.target.closest('[data-sr-row]');
      if (!row) return;
      row.className = `sr-line-row sr-k-${e.target.value}`;
      if (e.target.value === 'character') cascadeSpeakersFrom(row);
    }
  });

  overlay.addEventListener('input', e => {
    if (e.target.hasAttribute('data-sr-speaker')) {
      const row = e.target.closest('[data-sr-row]');
      if (row && row.querySelector('[data-sr-kind]').value === 'character') cascadeSpeakersFrom(row);
    }
  });

  overlay.querySelector('#sr-instr').addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); run(false); }
  });

  renderScopeState();
  renderEmptyPreview();

  loadSkills().then(list => {
    if (!overlay.isConnected) return;
    state.skillsCatalog = list;
    renderSkills();
    if (opts.focusSkills) {
      const sec = overlay.querySelector('#sr-skills-sec');
      if (sec) sec.scrollIntoView({ block: 'nearest' });
    } else {
      const instr = overlay.querySelector('#sr-instr');
      if (instr) { try { instr.focus({ preventScroll: true }); } catch { /* ignore */ } }
    }
  });
}

export function openStorySkillsMenu(anchorEl) {
  openStoryRefineDialog({ scope: 'scene', focusSkills: true });
}

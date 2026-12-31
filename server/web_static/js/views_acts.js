import { api, esc, icon, toast, openModal, closeModal, mediaUrl, fmtDur, readFileAsB64 } from './api.js';
import { S } from './state.js';
import { openPlanModal } from './views_storyboard.js';
import { openOverlay } from './pod_common.js';
import { runScriptImportForProject } from './story_import.js';

export async function renderStudioHome() {
  const host = document.getElementById('view');
  S.projects = await api('/api/v1/projects').catch(() => S.projects || []);
  const b = S.bundle || {};
  const p = b.project || {};
  const stDone = (S.gens || []).filter(g => g.status === 'succeeded').length;
  host.innerHTML = `
    <div class="studio-home">
      <div class="studio-hero">
        <div class="hero-kicker">FLICKLONG · Feature-Scale AI Film Studio</div>
        <div class="hero-title">${esc(p.name || 'Your Next Film')}</div>
        <div class="hero-sub">${esc(p.logline || p.style_prompt || 'Write screenplays, design worlds, direct coverage on scene canvases, record dialogue and cut a feature with an AI director crew.')}</div>
        <div style="display:flex;gap:9px;margin-top:22px;flex-wrap:wrap">
          <button class="btn primary" id="home-open-canvas">${icon('canvas', 14)} Open active Scene Canvas</button>
          <button class="btn" id="home-open-story">${icon('story', 14)} Write in Story</button>
          <button class="btn" id="home-new-film">${icon('plus', 14)} New Film</button>
          <button class="btn" id="sh-import-script-btn">${icon('export', 14)} Import screenplay</button>
          <button class="btn ghost" id="home-style-btn">Style: ${esc(p.style_name || 'Default')}</button>
        </div>
        <div class="stat-strip">
          <div class="stat-box"><div class="stat-num">${b.total_scenes || 0}</div><div class="stat-lbl">Scenes</div></div>
          <div class="stat-box"><div class="stat-num">${b.total_shots || 0}</div><div class="stat-lbl">Planned Shots</div></div>
          <div class="stat-box"><div class="stat-num">${b.done_shots || 0}</div><div class="stat-lbl">Approved Shots</div></div>
          <div class="stat-box"><div class="stat-num">${(b.characters || []).length}</div><div class="stat-lbl">Cast</div></div>
          <div class="stat-box"><div class="stat-num">${(b.acts || []).length}</div><div class="stat-lbl">Acts</div></div>
        </div>
      </div>

      <div style="display:flex;justify-content:space-between;align-items:baseline;margin-top:34px;margin-bottom:14px">
        <h2 class="section-title" style="margin:0">Your Films</h2>
        <span class="muted" style="font-size:12px">One canvas per scene · Canon-locked character & location bibles</span>
      </div>
      <div class="card-grid" style="grid-template-columns:repeat(auto-fill,minmax(280px,1fr))">
        ${S.projects.map(sp => {
          const r = sp.row || sp;
          const act = r.id === S.projectId;
          return `<div class="film-card ${act ? 'active' : ''}" data-film="${esc(r.id)}">
            <div class="film-poster">${sp.cover_asset ? `<img src="${esc(mediaUrl(sp.cover_asset))}" loading="lazy">` : `<div style="padding:28px 20px"><div style="font-family:var(--font-serif);font-size:22px;color:#8f6110">${esc(r.name)}</div></div>`}<div style="position:absolute;inset:0;background:linear-gradient(180deg,transparent 40%,rgba(255,253,248,0.92))"></div><div style="position:absolute;left:14px;bottom:12px;right:14px;font-family:var(--font-serif);font-size:19px;font-weight:600;color:#17181a">${esc(r.name)}</div>${act ? `<span class="badge gold" style="position:absolute;top:10px;right:10px">Active project</span>` : ''}</div>
            <div style="padding:12px 14px;display:flex;justify-content:space-between;font-size:11.5px" class="muted"><span>${sp.act_count || 0} acts · ${sp.scene_count || 0} scenes · ${sp.shot_count || 0} shots</span><span style="color:var(--teal)">${esc(r.genre || '')}</span></div>
          </div>`;
        }).join('')}
        <div class="film-card" id="film-add-card" style="display:flex;flex-direction:column;align-items:center;justify-content:center;min-height:240px;border-style:dashed;gap:12px">
          <div style="width:44px;height:44px;border-radius:50%;background:var(--gold-soft);color:var(--gold);display:flex;align-items:center;justify-content:center">${icon('plus', 22)}</div>
          <b style="font-size:15px">Start a new feature</b>
          <span class="muted" style="font-size:12px;max-width:200px;text-align:center">Choose acts (3, 5, custom or 100+), visual style and aspect ratio.</span>
        </div>
      </div>
    </div>`;

  document.getElementById('home-open-canvas').onclick = () => window.__appActions.openScene(S.activeSceneId);
  document.getElementById('home-open-story').onclick = () => window.__appActions.switchTab('story');
  document.getElementById('home-new-film').onclick = () => openCreateProjectModal();
  document.getElementById('sh-import-script-btn').onclick = () => openCreateProjectModal({ initialMode: 'import' });
  document.getElementById('film-add-card').onclick = () => openCreateProjectModal();
  document.getElementById('home-style-btn').onclick = () => { S.bibleTab = 'styles'; window.__appActions.switchTab('bibles'); };
  host.querySelectorAll('[data-film]').forEach(el => {
    el.onclick = async () => {
      const pid = el.dataset.film;
      if (pid !== S.projectId) { await window.__appActions.switchProject(pid); }
      window.__appActions.switchTab('studio');
    };
  });
}

export async function renderActBoard() {
  const host = document.getElementById('view');
  host.innerHTML = `<div class="act-board-scroll"><div class="muted"><span class="spinner"></span> Loading scene board…</div></div>`;
  const actQ = S.activeActFilter ? `?act_id=${encodeURIComponent(S.activeActFilter)}` : '';
  const page = await api(`/api/v1/projects/${S.projectId}/scenes?limit=2000${S.activeActFilter ? '&act_id=' + encodeURIComponent(S.activeActFilter) : ''}`);
  const tiles = page.items || [];
  S.sceneTiles = tiles;
  const acts = (S.bundle.acts || []).map(a => a.row);
  const visibleActs = S.activeActFilter ? acts.filter(a => a.id === S.activeActFilter) : acts;
  const chars = S.bundle.characters || [];

  host.innerHTML = `
    <div class="act-board-scroll">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:18px">
        <div><h2 class="section-title" style="margin-bottom:3px">${S.activeActFilter ? esc((acts.find(a => a.id === S.activeActFilter) || {}).title || 'Act') : 'Act Board — All Acts'}</h2><div class="muted" style="font-size:12.5px">${tiles.length} scene(s) · each scene owns a dedicated 1:1 canvas</div></div>
        <button class="btn primary" id="board-add-scene">${icon('plus', 14)} Add scene${S.activeActFilter ? ' to Act' : ''}</button>
      </div>
      ${visibleActs.map(a => {
        const list = tiles.filter(t => t.row.act_id === a.id).sort((x, y) => x.row.ord - y.row.ord);
        return `<div class="act-section-block">
          <div class="act-section-head">
            <span class="act-kicker sb-act-kicker">ACT</span>
            <span class="act-title sb-act-title">${esc(a.title)}</span>
            <span class="muted" style="font-size:12px">${esc(a.logline || a.mood || '')}</span>
            <span class="badge gold">${list.length} scenes</span>
            <div style="flex:1"></div>
            <button class="btn ghost sm" data-act-add-scene="${esc(a.id)}">+ Scene</button>
          </div>
          <div class="tiles-grid">${list.map(t => {
            const s = t.row;
            const pct = t.shots_total ? Math.round((t.shots_done / t.shots_total) * 100) : 0;
            const stCol = { todo: '#6e7787', in_progress: '#65a8f2', needs_review: '#e8ab4b', done: '#4cc792' }[s.status] || '#6e7787';
            return `<div class="tile-card" data-open-board-sc="${esc(s.id)}">
              <div class="tile-cover">
                ${t.cover_asset ? `<img src="${esc(mediaUrl(t.cover_asset))}" loading="lazy">` : ''}
                <div class="tile-cover-shade"></div>
                <div class="tile-badges"><span class="badge gold">Sc ${s.scene_num}</span><span class="badge" style="background:rgba(255,255,255,0.92);color:#1d1d1b">● ${esc((s.status || 'todo').replace('_', ' '))}</span></div>
              </div>
              <div class="tile-body">
                <div class="tile-heading">${esc(s.heading)}</div>
                <div class="tile-syn">${esc(s.synopsis || s.mood || '')}</div>
                <div style="display:flex;justify-content:space-between;align-items:center;font-size:11px" class="muted">
                  <span>${t.shots_done}/${t.shots_total} shots done</span><span>${esc(s.mood || s.time_of_day || '')}</span>
                </div>
                <div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div>
                <div style="display:flex;gap:6px;margin-top:11px">
                  <button class="btn primary sm" data-tile-cv="${esc(s.id)}">${icon('canvas', 11)} Scene Canvas</button>
                  <button class="btn sm" data-tile-plan="${esc(s.id)}">Plan shots</button>
                </div>
              </div>
            </div>`;
          }).join('') || '<div class="muted" style="padding:14px">No scenes in this act yet — add one or write a scene heading in Story.</div>'}</div>
        </div>`;
      }).join('')}
    </div>`;

  document.getElementById('board-add-scene').onclick = () => openAddSceneModal(S.activeActFilter || (acts[0] && acts[0].id) || '');
  host.querySelectorAll('[data-act-add-scene]').forEach(b => { b.onclick = () => openAddSceneModal(b.dataset.actAddScene); });
  host.querySelectorAll('[data-open-board-sc]').forEach(card => {
    card.onclick = (e) => {
      if (e.target.closest('button')) return;
      window.__appActions.openScene(card.dataset.openBoardSc);
    };
  });
  host.querySelectorAll('[data-tile-cv]').forEach(b => b.onclick = () => window.__appActions.openScene(b.dataset.tileCv));
  host.querySelectorAll('[data-tile-plan]').forEach(b => b.onclick = () => openPlanModal(b.dataset.tilePlan, () => renderActBoard()));
}

export const NEW_STYLE_PRESETS = [
  { name: '1970s Sodium Noir', prompt: '1970s 35mm film grain, sodium tungsten practicals against cool moonlight, muted teal and ochre palette, halation, natural skin texture, textured blacks', colors: ['#161d24', '#c98a3d', '#2c4a52', '#e2b35e', '#0e1218'] },
  { name: 'Blue Hour Silver Halide', prompt: 'Blue hour silver halide monochrome, deep silver-gelatin blacks, crisp specular highlights, fine grain, soft atmospheric haze, classic 35mm optical look', colors: ['#0c1422', '#3f5f8c', '#9ab4d4', '#d9e2ef', '#1a2c47'] },
  { name: 'Golden Hour Kodachrome', prompt: 'Kodachrome 64 golden hour warmth, saturated primary reds and ochres, creamy halation, sun-flare warmth, rich filmic contrast, 35mm organic grain', colors: ['#2b1a12', '#d46b32', '#f0b85a', '#4f6b53', '#7b2e2b'] },
  { name: 'Cyberpunk Neon Rain', prompt: 'Neo-Tokyo neon rain, cyan and magenta practical signage reflections on wet asphalt, anamorphic flares, high dynamic range, atmospheric volumetric haze', colors: ['#070b14', '#ff2a85', '#00e5ff', '#6a2c9e', '#121d36'] },
  { name: 'Pastoral Soft 35mm', prompt: 'Pastoral natural light 35mm, warm wheat and sage palette, gentle highlight roll-off, soft diffusion filter, airy pastoral realism', colors: ['#2b3323', '#8aa368', '#e4d9b5', '#b88b4a', '#5b6e4f'] },
];

function openPostImportNextOverlay({ importRes = {}, bootRes = null, bootstrapError = '' } = {}) {
  const ov = openOverlay({
    title: 'Script imported — build your world next',
    subtitle: 'Script, cast and locations are saved. Choose how to continue — nothing auto-runs generation jobs.',
    zIndex: 980,
    width: 'min(680px, 96vw)',
    maxWidth: '680px',
  });
  const charsCreated = bootRes ? (bootRes.characters_created || 0) : 0;
  const locsCreated = bootRes ? (bootRes.locations_created || 0) : 0;
  ov.body.innerHTML = `
    <div style="background:#ffffff;border:1px solid #e5e7eb;border-radius:11px;padding:14px 16px;margin-bottom:12px">
      <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:10px;text-align:center">
        <div style="background:#f8fafc;border:1px solid #e5e7eb;border-radius:9px;padding:10px">
          <div style="font-size:20px;font-weight:650;color:#1f2937">${importRes.scenes_created || 0}</div>
          <div class="muted" style="font-size:11.5px">scenes imported (${importRes.lines_created || 0} lines)</div>
        </div>
        <div style="background:#f8fafc;border:1px solid #e5e7eb;border-radius:9px;padding:10px">
          <div style="font-size:20px;font-weight:650;color:#1f2937">${bootRes ? `${bootRes.characters_total ?? 0}` : '—'}</div>
          <div class="muted" style="font-size:11.5px">characters in Bibles${charsCreated ? ` (+${charsCreated} new)` : ''}</div>
        </div>
        <div style="background:#f8fafc;border:1px solid #e5e7eb;border-radius:9px;padding:10px">
          <div style="font-size:20px;font-weight:650;color:#1f2937">${bootRes ? `${bootRes.locations_total ?? 0}` : '—'}</div>
          <div class="muted" style="font-size:11.5px">locations in Bibles${locsCreated ? ` (+${locsCreated} new)` : ''}</div>
        </div>
      </div>
      ${importRes.blocks_created ? `<div class="muted" style="font-size:12px;margin-top:10px">Also imported ${importRes.blocks_created} story block(s) as Markdown notes.</div>` : ''}
      ${bootstrapError ? `<div style="margin-top:10px;font-size:12px;color:#92400e;background:#fffbeb;border:1px solid #fde68a;border-radius:7px;padding:8px 10px">Script imported, but automatic cast/location creation hit an error: ${esc(bootstrapError)}</div>` : ''}
    </div>
    <div class="muted" style="font-size:12px;line-height:1.55;margin-bottom:14px">Next steps run one at a time with your approval. Reference generation uses your default image model and opens a review batch before rendering.</div>
    <div style="display:flex;flex-direction:column;gap:8px">
      <button type="button" class="btn primary" id="pi-next-refs" style="justify-content:flex-start;padding:10px 14px">${icon('cast', 15)} Generate cast &amp; location references</button>
      <button type="button" class="btn" id="pi-next-plan" style="justify-content:flex-start;padding:10px 14px">${icon('spark', 15)} Plan shots across script</button>
      <button type="button" class="btn" id="pi-next-story" style="justify-content:flex-start;padding:10px 14px">${icon('story', 15)} Open script (Story)</button>
    </div>
    <div style="display:flex;justify-content:flex-end;margin-top:14px;border-top:1px solid #e5e7eb;padding-top:12px">
      <button type="button" class="btn ghost" id="pi-next-close">Close</button>
    </div>`;

  const rBtn = ov.body.querySelector('#pi-next-refs');
  rBtn.onclick = async () => {
    ov.close('refs');
    try {
      const m = await import('./sb_entities.js');
      m.openMakeReferencesModal(async () => {
        try { if (window.__appActions && window.__appActions.refreshBundle) await window.__appActions.refreshBundle(); } catch {}
      });
    } catch (e) { toast(e.message || 'Could not open reference generator', true, 5000); }
  };
  const pBtn = ov.body.querySelector('#pi-next-plan');
  pBtn.onclick = async () => {
    ov.close('plan');
    try {
      if (window.__appActions && window.__appActions.switchTab) await window.__appActions.switchTab('storyboard');
      const m = await import('./views_storyboard.js');
      if (typeof m.openPlanAllModal === 'function') m.openPlanAllModal();
    } catch (e) { toast(e.message || 'Could not open shot planner', true, 5000); }
  };
  const sBtn = ov.body.querySelector('#pi-next-story');
  sBtn.onclick = async () => {
    ov.close('story');
    if (window.__appActions && window.__appActions.switchTab) await window.__appActions.switchTab('story');
  };
  ov.body.querySelector('#pi-next-close').onclick = () => ov.close('close');
  return ov;
}

export function openCreateProjectModal(opts = {}) {
  const initialMode = (opts && typeof opts.initialMode === 'string' && ['import', 'blank', 'quick'].includes(opts.initialMode))
    ? opts.initialMode : 'import';
  let mode = initialMode;

  openModal('New Feature Film or Web Series', `
    <div class="seg-control" id="npj-mode-tabs" style="display:flex;margin-bottom:12px">
      <button type="button" class="seg-btn ${mode === 'import' ? 'active' : ''}" data-nf-mode="import" style="flex:1">Import screenplay</button>
      <button type="button" class="seg-btn ${mode === 'blank' ? 'active' : ''}" data-nf-mode="blank" style="flex:1">Write from blank</button>
      <button type="button" class="seg-btn ${mode === 'quick' ? 'active' : ''}" data-nf-mode="quick" style="flex:1">Quick first scene</button>
    </div>
    <div id="npj-import-panel" style="display:${mode === 'import' ? 'block' : 'none'};margin-bottom:12px;padding:12px;background:#fafbfc;border:1px solid var(--line);border-radius:10px">
      <div class="st-dropzone" id="npj-drop" style="cursor:pointer">
        ${icon('export', 22)}
        <div class="st-drop-title" id="npj-drop-title">Drop a screenplay here, or click to browse</div>
        <div class="st-drop-sub">.fountain · .fdx · .txt · .pdf · .docx · .md</div>
        <input type="file" id="npj-file" accept=".fountain,.fdx,.txt,.pdf,.docx,.md" style="display:none">
      </div>
      <div id="npj-file-row" style="display:none;margin-top:6px" class="st-file-pill"><span id="npj-file-name"></span><button type="button" id="npj-clear-file" title="Remove file">×</button></div>
      <div id="npj-md-warn" style="display:none;margin-top:8px;padding:8px 10px;border-radius:7px;background:#fffbeb;border:1px solid #fde68a;color:#92400e;font-size:11.5px;line-height:1.45">
        Markdown files import as Story blocks (headings, lists, tables) rather than screenplay scenes. To import scenes, convert to Fountain (.fountain/.txt) with INT./EXT. headings first.
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:10px">
        <div>
          <label class="field-label" for="npj-import-act">Target act</label>
          <select class="sel" id="npj-import-act" style="width:100%"><option value="">Auto (map ACT lines from script, else Act I)</option></select>
        </div>
        <div>
          <label class="field-label" for="npj-paste-fmt">Paste format</label>
          <select class="sel" id="npj-paste-fmt" style="width:100%">
            <option value="auto">Auto (Fountain screenplay)</option>
            <option value="fountain">Fountain</option>
            <option value="txt">Plain text layout (indented PDF text)</option>
            <option value="fdx">Final Draft XML (.fdx)</option>
            <option value="md">Markdown (story blocks)</option>
          </select>
        </div>
      </div>
      <label class="field-label" for="npj-paste-text" style="margin-top:8px">Or paste screenplay text (used when no file is chosen)</label>
      <textarea class="txt" id="npj-paste-text" style="width:100%;min-height:110px" placeholder="INT. PLATFORM 9 - NIGHT&#10;&#10;Rain needles the canopy.&#10;&#10;ADA&#10;(low)&#10;We are late."></textarea>
    </div>
    <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:12px;padding:10px 12px;background:var(--bg-2);border:1px solid var(--line);border-radius:10px">
      <div class="seg-control" id="npj-pkind" style="margin:0">
        <button type="button" class="seg-btn active" data-pk="feature">Feature film</button>
        <button type="button" class="seg-btn" data-pk="series">Web series (episodes)</button>
      </div>
      <div style="display:flex;align-items:center;gap:6px"><label class="field-label" style="margin:0">Target runtime (min)</label><input type="number" class="inp" id="npj-target-min" min="5" max="600" value="120" style="width:82px"></div>
      <div id="npj-eps-wrap" style="display:none;align-items:center;gap:6px"><label class="field-label" style="margin:0">Initial episodes</label><input type="number" class="inp" id="npj-ep-count" min="1" max="200" value="8" style="width:76px"></div>
    </div>
    <label class="field-label">Film title</label>
    <input class="inp" id="npj-name" style="width:100%" placeholder="The Lighthouse at the End of Winter" value="">
    <label class="field-label">Logline</label>
    <textarea class="txt" id="npj-logline" style="width:100%;min-height:56px" placeholder="A disgraced ferryman must cross a frozen strait before midnight to return a stolen watch…"></textarea>
    <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:10px;margin-top:4px">
      <div><label class="field-label">Genre</label><input class="inp" id="npj-genre" value="Neo-noir thriller" style="width:100%"></div>
      <div><label class="field-label">Aspect ratio</label><select class="sel" id="npj-ar" style="width:100%"><option value="2.39:1">2.39:1 Scope</option><option value="1.85:1">1.85:1 Flat</option><option value="1.33:1">1.33:1 Academy</option></select></div>
      <div><label class="field-label">Frame rate</label><select class="sel" id="npj-fps" style="width:100%"><option value="24">24 fps</option><option value="25">25 fps</option><option value="30">30 fps</option></select></div>
    </div>
    <label class="field-label">Structure — Acts</label>
    <div class="seg-control" id="npj-actmode">
      <button class="seg-btn active" data-am="preset3">Classic 3 Acts</button>
      <button class="seg-btn" data-am="count">Custom count</button>
      <button class="seg-btn" data-am="titles">Named acts</button>
    </div>
    <div id="npj-actdetail" style="margin-top:10px"></div>
    <label class="field-label">Visual style preset</label>
    <div class="card-grid" id="npj-styles" style="grid-template-columns:repeat(5,1fr);gap:8px">
      ${NEW_STYLE_PRESETS.map((sp, i) => `<div class="style-swatch-card ${i === 0 ? 'active' : ''}" data-nps="${i}" style="padding:9px">
        <div class="swatch-strip" style="height:18px;margin-bottom:7px">${sp.colors.map(c => `<div style="background:${c}"></div>`).join('')}</div>
        <b style="font-size:11px">${esc(sp.name)}</b></div>`).join('')}
    </div>
  `, `<button class="btn ghost" id="npj-cancel">Cancel</button><button class="btn primary" id="npj-create">Create Film &amp; Import Script</button>`, 'wide');

  let am = 'preset3', styleIdx = 0, pk = 'feature';
  let importFile = null, importFileB64 = '', importFileText = '';

  const root = document.getElementById('modal-root');
  const scope = root.querySelector('.modal') || root;

  const updatePrimaryLabel = () => {
    const noun = pk === 'series' ? 'Series' : 'Film';
    const btn = document.getElementById('npj-create');
    if (!btn) return;
    if (mode === 'import') btn.textContent = `Create ${noun} & Import Script`;
    else if (mode === 'blank') btn.textContent = `Create ${noun} & Open Story`;
    else btn.textContent = `Create ${noun} & Add First Scene`;
  };

  const syncModeUi = () => {
    scope.querySelectorAll('[data-nf-mode]').forEach(b => b.classList.toggle('active', b.dataset.nfMode === mode));
    const panel = document.getElementById('npj-import-panel');
    if (panel) panel.style.display = mode === 'import' ? 'block' : 'none';
    updatePrimaryLabel();
  };

  const syncMdWarn = () => {
    const fmt = document.getElementById('npj-paste-fmt')?.value || 'auto';
    const isMd = (importFile && importFile.name.toLowerCase().endsWith('.md')) || (!importFile && fmt === 'md');
    const warn = document.getElementById('npj-md-warn');
    if (warn) warn.style.display = isMd ? 'block' : 'none';
  };

  const renderImportActOptions = () => {
    const sel = document.getElementById('npj-import-act');
    if (!sel) return;
    const prev = sel.value || '';
    let titles = [];
    if (am === 'titles') {
      const ta = document.getElementById('npj-acttitles');
      titles = (ta ? ta.value : '').split('\n').map(s => s.trim()).filter(Boolean);
    } else if (am === 'preset3') {
      titles = ['Act I', 'Act II', 'Act III'];
    } else {
      const cnt = Math.min(20, Math.max(1, parseInt(document.getElementById('npj-actcount')?.value || '8', 10) || 8));
      for (let i = 0; i < cnt; i++) titles.push(`Act ${i + 1}`);
    }
    sel.innerHTML = `<option value="">Auto (map ACT lines from script, else Act I)</option>` +
      titles.map((t, i) => `<option value="${i}">Place all in ${esc(t)}</option>`).join('');
    if (prev && Array.from(sel.options).some(o => o.value === prev)) sel.value = prev;
  };

  const onPickWizardFile = async (f) => {
    if (!f) return;
    const lower = f.name.toLowerCase();
    if (!['.fountain', '.fdx', '.txt', '.pdf', '.docx', '.md'].some(x => lower.endsWith(x))) {
      toast('Choose a .fountain, .fdx, .txt, .pdf, .docx or .md file', true);
      return;
    }
    try {
      importFile = f;
      importFileB64 = '';
      importFileText = '';
      if (lower.endsWith('.pdf') || lower.endsWith('.docx')) importFileB64 = await readFileAsB64(f);
      else importFileText = await f.text();
      if (importFile !== f) return;
      const dropTitle = document.getElementById('npj-drop-title');
      if (dropTitle) dropTitle.textContent = f.name;
      const row = document.getElementById('npj-file-row');
      const fn = document.getElementById('npj-file-name');
      if (row) row.style.display = 'inline-flex';
      if (fn) fn.textContent = `${f.name} · ${(f.size / 1024).toFixed(1)} KB`;
      syncMdWarn();
    } catch (e) { toast(e.message || 'Could not read file', true, 5000); }
  };

  const buildWizardImportBody = () => {
    if (importFile) {
      return { text: importFileText, filename: importFile.name, format: 'auto', file_b64: importFileB64 };
    }
    const ta = document.getElementById('npj-paste-text');
    const txt = ta ? ta.value : '';
    if (!txt.trim()) return null;
    const pf = document.getElementById('npj-paste-fmt').value || 'auto';
    const fn = pf === 'md' ? 'pasted.md' : pf === 'fdx' ? 'pasted.fdx' : pf === 'txt' ? 'pasted.txt' : 'pasted.fountain';
    return { text: txt, filename: fn, format: pf, file_b64: '' };
  };

  scope.querySelectorAll('[data-nf-mode]').forEach(b => {
    b.onclick = () => { mode = b.dataset.nfMode || 'import'; syncModeUi(); };
  });

  const drop = document.getElementById('npj-drop');
  const fi = document.getElementById('npj-file');
  if (drop && fi) {
    drop.onclick = () => fi.click();
    fi.onchange = () => { if (fi.files && fi.files[0]) onPickWizardFile(fi.files[0]); };
    drop.ondragover = e => { e.preventDefault(); drop.classList.add('drag'); };
    drop.ondragleave = () => drop.classList.remove('drag');
    drop.ondrop = e => {
      e.preventDefault(); drop.classList.remove('drag');
      const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) onPickWizardFile(f);
    };
  }
  const clrFile = document.getElementById('npj-clear-file');
  if (clrFile) clrFile.onclick = (e) => {
    e.stopPropagation();
    importFile = null; importFileB64 = ''; importFileText = '';
    if (fi) fi.value = '';
    const row = document.getElementById('npj-file-row');
    if (row) row.style.display = 'none';
    const dropTitle = document.getElementById('npj-drop-title');
    if (dropTitle) dropTitle.textContent = 'Drop a screenplay here, or click to browse';
    syncMdWarn();
  };
  const fmtSel = document.getElementById('npj-paste-fmt');
  if (fmtSel) fmtSel.onchange = syncMdWarn;

  document.querySelectorAll('[data-pk]').forEach(b => {
    b.onclick = () => {
      pk = b.dataset.pk;
      document.querySelectorAll('[data-pk]').forEach(x => x.classList.toggle('active', x === b));
      document.getElementById('npj-eps-wrap').style.display = pk === 'series' ? 'flex' : 'none';
      document.getElementById('npj-target-min').value = pk === 'series' ? '45' : '120';
      updatePrimaryLabel();
    };
  });
  const renderActDetail = () => {
    const box = document.getElementById('npj-actdetail');
    if (am === 'preset3') box.innerHTML = `<div class="muted" style="font-size:12px">Act I — Setup & Inciting Incident · Act II — Confrontation & Reversal · Act III — Resolution</div>`;
    else if (am === 'count') box.innerHTML = `<input type="number" class="inp" id="npj-actcount" min="1" max="200" value="8" style="width:140px"><div class="muted" style="font-size:11px;margin-top:4px">Supports 1–200 acts (e.g. chaptered films with 50+ acts).</div>`;
    else box.innerHTML = `<textarea class="txt" id="npj-acttitles" style="width:100%;min-height:72px" placeholder="One act title per line:&#10;Act I — Arrival&#10;Act II — The Crossing&#10;Act III — Return"></textarea>`;
    renderImportActOptions();
    const countEl = document.getElementById('npj-actcount');
    if (countEl) countEl.oninput = renderImportActOptions;
    const titlesEl = document.getElementById('npj-acttitles');
    if (titlesEl) titlesEl.oninput = renderImportActOptions;
  };
  renderActDetail();
  syncModeUi();
  document.querySelectorAll('[data-am]').forEach(b => {
    b.onclick = () => { am = b.dataset.am; document.querySelectorAll('[data-am]').forEach(x => x.classList.toggle('active', x === b)); renderActDetail(); };
  });
  document.querySelectorAll('[data-nps]').forEach(el => {
    el.onclick = () => { styleIdx = parseInt(el.dataset.nps, 10); document.querySelectorAll('[data-nps]').forEach(x => x.classList.toggle('active', x === el)); };
  });
  document.getElementById('npj-cancel').onclick = closeModal;
  document.getElementById('npj-create').onclick = async () => {
    const name = document.getElementById('npj-name').value.trim() || 'Untitled Feature';
    const sp = NEW_STYLE_PRESETS[styleIdx];
    let act_count = 3, act_titles = [];
    if (am === 'count') act_count = Math.min(200, Math.max(1, parseInt(document.getElementById('npj-actcount').value || '5', 10)));
    if (am === 'titles') act_titles = document.getElementById('npj-acttitles').value.split('\n').map(s => s.trim()).filter(Boolean);

    let importBody = null;
    let targetActId = '';
    if (mode === 'import') {
      importBody = buildWizardImportBody();
      if (!importBody) { toast('Choose a script file or paste text to import — or switch to Write from blank', true, 5500); return; }
      const actSelVal = document.getElementById('npj-import-act')?.value || '';
      if (actSelVal !== '') targetActId = actSelVal;
    }

    const createBtn = document.getElementById('npj-create');
    if (createBtn) { createBtn.disabled = true; createBtn.textContent = 'Creating…'; }
    try {
      const row = await api('/api/v1/projects', 'POST', {
        name, logline: document.getElementById('npj-logline').value, genre: document.getElementById('npj-genre').value,
        aspect_ratio: document.getElementById('npj-ar').value, fps: parseInt(document.getElementById('npj-fps').value, 10),
        style_name: sp.name, style_prompt: sp.prompt, act_mode: am, act_count, act_titles,
      });
      const targetMin = Math.max(1, parseInt(document.getElementById('npj-target-min').value || '120', 10) || 120);
      let epCount = 0;
      if (pk === 'series') {
        epCount = Math.min(200, Math.max(1, parseInt(document.getElementById('npj-ep-count').value || '8', 10) || 8));
        await api(`/api/v1/projects/${row.id}/series`, 'PATCH', { project_kind: 'series', target_runtime_minutes: targetMin });
        for (let i = 2; i <= epCount; i += 1) {
          await api(`/api/v1/projects/${row.id}/episodes`, 'POST', { episode_num: i, title: `Episode ${i}`, target_minutes: 45 });
        }
      }
      closeModal();
      await window.__appActions.switchProject(row.id);
      const createdToast = pk === 'series' ? `Series "${name}" created with ${epCount} episode(s)` : `Film "${name}" created`;

      if (mode === 'blank') {
        toast(createdToast);
        if (window.__appActions && window.__appActions.switchTab) await window.__appActions.switchTab('story');
        return;
      }
      if (mode === 'quick') {
        openAddSceneModal('', pk === 'series' ? `Create scene in Episode 1 of ${name}` : `Create first scene in ${name}`);
        toast(createdToast);
        return;
      }

      let resolvedTargetAct = '';
      if (targetActId !== '') {
        const acts = (S.bundle && S.bundle.acts) || [];
        const a = acts[parseInt(targetActId, 10)];
        if (a) resolvedTargetAct = (a.row ? a.row.id : a.id) || '';
      }
      let out;
      try {
        out = await runScriptImportForProject(row.id, importBody, { targetActId: resolvedTargetAct, skipPreview: false, bootstrap: true });
      } catch (impErr) {
        toast(`Film created, but script import failed: ${impErr.message || impErr} — use Story → Import script to retry`, true, 8500);
        return;
      }
      const r = out.result || {};
      try { if (window.__appActions && window.__appActions.refreshBundle) await window.__appActions.refreshBundle(); } catch {}
      window.dispatchEvent(new CustomEvent('flick:refresh-story'));
      window.dispatchEvent(new CustomEvent('flick:refresh-canvas'));
      const sumMsg = r.blocks_created
        ? `Imported ${r.blocks_created} story blocks${out.bootstrap ? ` · ${out.bootstrap.characters_total || 0} cast, ${out.bootstrap.locations_total || 0} locations in Bibles` : ''}`
        : `Imported ${r.scenes_created || 0} scenes, ${r.lines_created || 0} lines${out.bootstrap ? ` · Found ${out.bootstrap.characters_total || 0} cast, ${out.bootstrap.locations_total || 0} locations` : ''}`;
      toast(sumMsg, false, 6500);
      openPostImportNextOverlay({ importRes: r, bootRes: out.bootstrap, bootstrapError: out.bootstrapError });
    } catch (e) {
      if (createBtn) { createBtn.disabled = false; updatePrimaryLabel(); }
      toast(e.message, true, 5000);
    }
  };
}

export function openAddSceneModal(defaultActId, customTitle = '') {
  const acts = (S.bundle && S.bundle.acts) || [];
  if (!acts.length) { toast('Add an act first (or create a film with acts)', true); return; }
  const actId = defaultActId || (acts.find(a => a.id === S.activeActFilter) || acts[0]).id;
  const locs = (S.bundle.locations || []).map(l => l.name);
  openModal(customTitle || 'Add scene(s) to film', `
    <div style="display:grid;grid-template-columns:1.4fr 1fr;gap:12px">
      <div><label class="field-label">Scene heading (Fountain style)</label><input class="inp" id="ns-heading" style="width:100%" value="EXT. HARBOR LIGHTHOUSE - DUSK"></div>
      <div><label class="field-label">Act</label><select class="sel" id="ns-act" style="width:100%">${acts.map(a => `<option value="${esc(a.id)}" ${a.id === actId ? 'selected' : ''}>${esc(a.title)}</option>`).join('')}</select></div>
      <div><label class="field-label">Time of day</label><select class="sel" id="ns-tod" style="width:100%">${['night', 'dusk', 'dawn', 'golden', 'day', 'overcast'].map(t => `<option value="${t}">${t}</option>`).join('')}</select></div>
      <div><label class="field-label">Weather</label><select class="sel" id="ns-wx" style="width:100%">${['clear', 'rain', 'fog', 'storm', 'snow', 'haze'].map(w => `<option value="${w}">${w}</option>`).join('')}</select></div>
    </div>
    <label class="field-label">Location (links to Location Bible if matched)</label>
    <input class="inp" id="ns-loc" list="loc-dl" style="width:100%" placeholder="Harbor Lighthouse"><datalist id="loc-dl">${locs.map(l => `<option value="${esc(l)}">`).join('')}</datalist>
    <label class="field-label">Synopsis / scene purpose</label>
    <textarea class="txt" id="ns-syn" style="width:100%;min-height:58px" placeholder="What changes for the protagonist by the end of this scene?"></textarea>
    <div style="display:flex;gap:14px;align-items:center;margin-top:10px">
      <label style="font-size:12px" class="muted">How many scenes to add (batch)</label>
      <input type="number" class="inp" id="ns-count" value="1" min="1" max="50" style="width:80px">
    </div>
  `, `<button class="btn ghost" id="ns-cancel">Cancel</button><button class="btn primary" id="ns-create">Create & Open Canvas</button>`, 'wide');
  document.getElementById('ns-cancel').onclick = closeModal;
  document.getElementById('ns-create').onclick = async () => {
    const heading = document.getElementById('ns-heading').value.trim() || 'INT. NEW SCENE - NIGHT';
    const first = heading.split(/[-—]/).slice(1).join(' ').trim() || heading;
    const loc = document.getElementById('ns-loc').value.trim() || first;
    const count = Math.min(50, Math.max(1, parseInt(document.getElementById('ns-count').value || '1', 10)));
    const firstHeadingMatch = heading.match(/^(INT\.|EXT\.|INT\/EXT\.)\s*/i);
    const suffix = firstHeadingMatch ? heading.slice(firstHeadingMatch[0].length) : heading;
    const tod = document.getElementById('ns-tod').value, wx = document.getElementById('ns-wx').value;
    try {
      const row = await api(`/api/v1/projects/${S.projectId}/scenes`, 'POST', {
        act_id: document.getElementById('ns-act').value, heading: suffix && !heading.includes('-') ? `${firstHeadingMatch ? firstHeadingMatch[0] : 'INT. '}${loc} - ${tod.toUpperCase()}` : heading,
        location_name: loc, time_of_day: tod, weather: wx, synopsis: document.getElementById('ns-syn').value,
        mood: 'dramatic', count,
      });
      closeModal();
      await window.__appActions.refreshBundleThen();
      window.__appActions.openScene(row.id);
      toast(`Created ${count > 1 ? count + ' scenes' : 'scene'}`);
    } catch (e) { toast(e.message, true, 5000); }
  };
}

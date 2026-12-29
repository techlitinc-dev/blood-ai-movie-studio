import { api, esc, icon, toast, openModal, closeModal, mediaUrl, fmtDur } from './api.js';
import { S } from './state.js';
import { openPlanModal } from './views_storyboard.js';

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
  document.getElementById('home-new-film').onclick = openCreateProjectModal;
  document.getElementById('film-add-card').onclick = openCreateProjectModal;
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

export function openCreateProjectModal() {
  openModal('New Feature Film or Web Series', `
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
  `, `<button class="btn ghost" id="npj-cancel">Cancel</button><button class="btn primary" id="npj-create">Create Film & Open Canvas</button>`, 'wide');

  let am = 'preset3', styleIdx = 0, pk = 'feature';
  document.querySelectorAll('[data-pk]').forEach(b => {
    b.onclick = () => {
      pk = b.dataset.pk;
      document.querySelectorAll('[data-pk]').forEach(x => x.classList.toggle('active', x === b));
      document.getElementById('npj-eps-wrap').style.display = pk === 'series' ? 'flex' : 'none';
      document.getElementById('npj-target-min').value = pk === 'series' ? '45' : '120';
      document.getElementById('npj-create').textContent = pk === 'series' ? 'Create Series & Open' : 'Create Film & Open Canvas';
    };
  });
  const renderActDetail = () => {
    const box = document.getElementById('npj-actdetail');
    if (am === 'preset3') box.innerHTML = `<div class="muted" style="font-size:12px">Act I — Setup & Inciting Incident · Act II — Confrontation & Reversal · Act III — Resolution</div>`;
    else if (am === 'count') box.innerHTML = `<input type="number" class="inp" id="npj-actcount" min="1" max="200" value="8" style="width:140px"><div class="muted" style="font-size:11px;margin-top:4px">Supports 1–200 acts (e.g. chaptered films with 50+ acts).</div>`;
    else box.innerHTML = `<textarea class="txt" id="npj-acttitles" style="width:100%;min-height:72px" placeholder="One act title per line:&#10;Act I — Arrival&#10;Act II — The Crossing&#10;Act III — Return"></textarea>`;
  };
  renderActDetail();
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
      openAddSceneModal('', pk === 'series' ? `Create scene in Episode 1 of ${name}` : `Create first scene in ${name}`);
      toast(pk === 'series' ? `Series "${name}" created with ${epCount} episode(s)` : `Film "${name}" created`);
    } catch (e) { toast(e.message, true, 5000); }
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

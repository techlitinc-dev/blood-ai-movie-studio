import { api, esc, icon, toast, openModal, closeModal, showCtxMenu, hideCtxMenu, mediaUrl, debounce } from './api.js';
import { S, isInputFocused, applySettingsToState } from './state.js';
import { renderStoryView, toggleFloatingStory, refreshFloatingStory, loadStoryData } from './views_story.js';
import { renderStoryboardView, loadStoryboardData, openTakesModal, openPlanModal, stageItemsModal } from './views_storyboard.js';
import { renderSceneCanvasView, updateCanvasFromServer } from './views_canvas.js';
import { CV, isCanvasSurfaceTab } from './cv_util.js';
import { renderBoardsView } from './views_boards.js';
import { renderBiblesView, openImageToPromptModal } from './views_bibles.js';
import { renderAudioView, openAudioStudio } from './views_audio.js';
import { renderEditorView, openExportModal, autoEditTimeline } from './views_editor.js';
import { initChatsForProject, renderChatDock, pollChatMessages } from './views_chat.js';
import { renderStudioHome, renderActBoard, openCreateProjectModal, openAddSceneModal } from './views_acts.js';
import './ui_ext.js';
import './share_shell.js';
import { openExploreStylesModal } from './cv_image_studio.js';
import { openPodStudio } from './pod_studio.js';

window.__appCtxMenu = showCtxMenu;

const TABS = [
  ['studio', 'Studio'], ['story', 'Story'], ['storyboard', 'Storyboard'], ['canvas', 'Scene Canvas'],
  ['design', 'Design & Mood'], ['inspirations', 'References & Inspirations'], ['acts', 'Act Board'], ['bibles', 'World & Cast'], ['audio', 'Audio'], ['editor', 'Video Editor'],
];

const RAIL_ITEMS = [
  ['studio', 'studio', 'Studio Home'], ['story', 'story', 'Screenplay'], ['storyboard', 'board', 'Storyboard'],
  ['canvas', 'canvas', 'Scene Canvas'], ['design', 'grid', 'Design & Mood Boards'], ['inspirations', 'image', 'References & Inspirations'], ['acts', 'acts', 'Act Board'], ['bibles', 'cast', 'Cast & World Bibles'],
  ['library', 'library', 'Reference Library'], ['audio', 'audio', 'Audio Studio'], ['editor', 'film', 'Video Editor'],
];

function setBodyClasses() {
  document.body.classList.remove(...TABS.map(([t]) => 'tab-' + t));
  document.body.classList.add('tab-' + S.tab);
  document.body.classList.toggle('design-node-canvas', (S.tab === 'design' || S.tab === 'inspirations') && !!S.designBoardCtx);
  document.body.classList.toggle('insp-open', !!(isCanvasSurfaceTab() && S.inspectorOpen));
  document.body.classList.toggle('flk-simple-shell', !!(S.directorPrefs && S.directorPrefs.view_mode === 'simple'));
}

let directorPrefsPid = '';

export async function loadDirectorPrefs(force = false) {
  if (!S.projectId) { S.directorPrefs = null; directorPrefsPid = ''; setBodyClasses(); return null; }
  const pid = S.projectId;
  if (!force && S.directorPrefs && directorPrefsPid === pid) return S.directorPrefs;
  try {
    const p = await api(`/api/v1/projects/${pid}/director-prefs`);
    if (S.projectId !== pid) return null;
    S.directorPrefs = p && typeof p === 'object' ? p : null;
    directorPrefsPid = S.directorPrefs ? pid : '';
  } catch {
    if (S.projectId === pid && directorPrefsPid !== pid) S.directorPrefs = null;
  }
  setBodyClasses();
  return S.directorPrefs;
}

export async function loadBundleAndScenes() {
  const pid = S.projectId;
  const [bundle, sp] = await Promise.all([
    api(`/api/v1/projects/${pid}`),
    api(`/api/v1/projects/${pid}/scenes?limit=500`),
  ]);
  S.bundle = bundle;
  const tiles = (sp.items || []).slice();
  let guard = 0;
  while (sp && sp.has_more && sp.next_cursor !== null && sp.next_cursor !== undefined && guard < 40) {
    guard += 1;
    const nextSp = await api(`/api/v1/projects/${pid}/scenes?limit=500&after_ord=${encodeURIComponent(sp.next_cursor)}`).catch(() => null);
    if (!nextSp || !nextSp.items || !nextSp.items.length) break;
    tiles.push(...nextSp.items);
    sp.has_more = nextSp.has_more;
    sp.next_cursor = nextSp.next_cursor;
  }
  S.sceneTiles = tiles;
  if (!S.activeSceneId || !S.sceneTiles.some(t => t.row.id === S.activeSceneId)) {
    const projActive = bundle.project && bundle.project.active_scene_id;
    let lastScene = '';
    try { lastScene = localStorage.getItem('flick:lastScene:' + pid) || ''; } catch {}
    const pickId = (lastScene && S.sceneTiles.some(t => t.row.id === lastScene)) ? lastScene
      : ((projActive && S.sceneTiles.some(t => t.row.id === projActive)) ? projActive : (S.sceneTiles[0] ? S.sceneTiles[0].row.id : ''));
    S.activeSceneId = pickId;
  }
  const savedStyles = await api(`/api/v1/projects/${pid}/styles`).catch(() => []);
  S.styles = savedStyles;
  return bundle;
}

export async function switchProject(pid) {
  S.projectId = pid;
  localStorage.setItem('flickPid', pid);
  S.activeSceneId = null;
  S.canvasData = null; S.storyData = null; S.sbLoadedOnce = false; S.sbShots = [];
  S.gens = [];
  S.directorPrefs = null; directorPrefsPid = '';
  S.cvFilters = { actId: '', sceneMode: 'active', customSceneIds: [], shotStatus: '', sizeFilter: '', query: '' };
  S.timelineKey = ''; S.timeline = null; S.tlPlayhead = 0; S.tlSelectedClip = null;
  S.activeChatId = null; S.chatMessages = []; S.locPlatesCache = {}; S.platesByLoc = {}; S.canvasSel = new Set();
  await Promise.all([
    loadBundleAndScenes(),
    api(`/api/v1/projects/${pid}/director-prefs`).then(p => {
      if (S.projectId === pid) { S.directorPrefs = p; directorPrefsPid = pid; }
    }).catch(() => {}),
  ]);
  await initChatsForProject();
  renderChrome();
  renderChatDock();
}

export async function switchTab(tab) {
  if (S.designBoardCtx && tab !== S.tab) {
    S.designBoardCtx = null;
    CV.bundles = [];
    CV.shellEl = null;
    CV.camLoadedFor = '';
    CV.mountedBoardKey = '';
    if (CV.hooks.rebuildIndex) CV.hooks.rebuildIndex();
  }
  S.tab = tab;
  if (!(S.directorPrefs && S.directorPrefs.keep_chat_open !== false)) {
    S.chatCollapsed = true;
  }
  renderChatDock();
  S.sbLoadedOnce = S.sbLoadedOnce && tab === 'storyboard' ? true : S.sbLoadedOnce;
  if (tab === 'library') S.bibleTab = 'library';
  if (tab === 'bibles' && S.bibleTab === 'library') S.bibleTab = 'cast';
  if (tab !== 'editor' && S.tlPlaying) {
    S.tlPlaying = false;
    const v = document.getElementById('ed-preview-canvas');
  }
  renderChrome();
  setBodyClasses();
  await renderCurrentView();
  requestCanvasLayoutSync();
}

function requestCanvasLayoutSync() {
  document.body.classList.toggle('insp-open', isCanvasSurfaceTab() && S.inspectorOpen);
}

export async function renderCurrentView(force = false) {
  const host = document.getElementById('view');
  try {
    if (S.tab === 'studio') await renderStudioHome();
    else if (S.tab === 'story') { await loadStoryData().catch(() => {}); await renderStoryView(); }
    else if (S.tab === 'storyboard') { if (force) { S.sbLoadedOnce = false; } await renderStoryboardView(); }
    else if (S.tab === 'canvas') await renderSceneCanvasView();
    else if (S.tab === 'design') await renderBoardsView();
    else if (S.tab === 'inspirations') { const m = await import('./views_inspirations.js'); await m.renderInspirationsView(); }
    else if (S.tab === 'acts') await renderActBoard();
    else if (S.tab === 'bibles' || S.tab === 'library') await renderBiblesView();
    else if (S.tab === 'audio') await renderAudioView();
    else if (S.tab === 'editor') { S.timelineKey = ''; await renderEditorView(); }
    setBodyClasses();
  } catch (e) {
    console.error(e);
    if (host && !isInputFocused()) host.innerHTML = `<div class="empty-state"><div class="empty-title">View error</div><div class="muted">${esc(e.message)}</div><button class="btn" onclick="location.reload()">Reload</button></div>`;
  }
}

async function openScene(sceneId) {
  if (sceneId) S.activeSceneId = sceneId;
  if (S.cvFilters) { S.cvFilters.sceneMode = 'active'; S.cvFilters.query = ''; }
  const sc = S.sceneTiles.map(t => t.row || t).find(s => s.id === sceneId);
  if (sc && sc.act_id) S.projectLastAct = sc.act_id;
  S.canvasSel.clear();
  if (sceneId && S.projectId) api(`/api/v1/projects/${S.projectId}`, 'PATCH', { active_scene_id: sceneId }).catch(() => {});
  if (S.tab === 'canvas') {
    renderChrome();
    await renderSceneCanvasView();
  } else {
    await switchTab('canvas');
  }
}

async function openContinuitySmart() {
  try {
    const m = await import('./scene_manager.js');
    await m.openContinuityModalV2();
  } catch (e) {
    console.warn('Continuity V2 load failed, using classic modal', e);
    await openContinuityModal();
  }
}

function openStudioSceneManager() {
  import('./scene_manager.js').then(m => m.openSceneManagerModal()).catch(e => toast(e.message || 'Could not open Scene Manager', true));
}

function openStudioEpisodesModal() {
  import('./scene_manager.js').then(m => m.openEpisodesModal()).catch(e => toast(e.message || 'Could not open Episodes modal', true));
}

function renderRail() {
  const rail = document.getElementById('icon-rail');
  rail.innerHTML = `
    <div class="rail-logo" title="FLICKLONG">FL</div>
    ${RAIL_ITEMS.map(([t, ic, tip]) => `<button class="rail-btn ${S.tab === t || (t === 'bibles' && S.tab === 'library') ? 'active' : ''}" data-rail="${t}" title="${tip}">${icon(ic, 19)}</button>`).join('')}
    <div class="rail-spacer"></div>
    <button class="rail-btn" id="rail-mcp" title="MCP / Automation endpoints">${icon('link', 17)}</button>
    <button class="rail-btn" id="rail-help" title="Shortcuts & About">${icon('help', 18)}</button>
    <button class="rail-btn" id="rail-settings" title="Settings & API Keys">${icon('settings', 19)}</button>`;
  rail.querySelectorAll('[data-rail]').forEach(b => { b.onclick = () => switchTab(b.dataset.rail); });
  document.getElementById('rail-settings').onclick = openSettingsModal;
  document.getElementById('rail-help').onclick = openHelpModal;
  document.getElementById('rail-mcp').onclick = () => {
    openModal('Automation & MCP Endpoint', `
      <div class="muted" style="font-size:12.5px;line-height:1.6">This studio speaks JSON-RPC 2.0 MCP at <code class="mono" style="color:var(--gold)">POST /mcp</code> for external agents, plus a full REST API under <code class="mono">/api/v1/*</code>.</div>
      <pre class="prompt-box" style="margin-top:12px">{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}</pre>
    `, '', '');
  };
}

function renderTopbar() {
  const p = (S.bundle && S.bundle.project) || { name: 'FLICKLONG' };
  const tb = document.getElementById('topbar');
  tb.innerHTML = `
    <div class="brand-crumb">
      <button class="proj-pill" id="proj-switcher" title="Switch film">${icon('studio', 14)} <span class="proj-title" style="max-width:150px">${esc(p.name)}</span> <span class="muted">▾</span></button>
    </div>
    <nav class="tabs-bar" style="margin-left:4px">
      ${TABS.map(([k, l]) => `<button class="tab-btn ${S.tab === k ? 'active' : ''}" data-tab="${k}">${l}</button>`).join('')}
    </nav>
    <div class="topbar-spacer"></div>
    <button class="chip gold" id="style-chip" style="max-width:145px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex-shrink:1" title="${p.style_name ? `Default style: ${esc(p.style_name)} — click to change visual style` : 'No style — click to choose a visual style'}">${icon('sun', 12)} <span>${esc(p.style_name || 'No style')}</span></button>
    <button class="btn ghost sm" id="tb-chat" title="Open or close AI Director chat (floating panel — not docked)" style="flex-shrink:0">${icon('spark', 14)}<span>AI Director</span></button>
    <button class="btn ghost sm" id="tb-share" title="Share project & links" style="flex-shrink:0">Share</button>
    <button class="btn ghost sm nav-badge" id="tb-continuity" title="Continuity report across film / episodes" style="flex-shrink:0">${icon('compass', 14)}<span class="notif-badge" id="tb-cont-badge" style="display:none">!</span></button>
    <button class="btn ghost sm nav-badge" id="tb-approvals" title="Pending generation approvals" style="flex-shrink:0">${icon('bell', 14)}<span class="notif-badge" id="tb-appr-badge" style="display:none">0</span></button>
    <button class="btn ghost sm" id="tb-undo" title="Undo last change (Ctrl+Z)" style="flex-shrink:0">${icon('undo', 14)}</button>
    <button class="btn ghost sm" id="tb-search" title="Command palette (Ctrl+K)" style="flex-shrink:0">${icon('search', 14)}</button>
    <button class="btn ghost sm" id="tb-settings" title="Settings & API Keys (RunPod, LLM brain, models)" style="flex-shrink:0">${icon('settings', 14)}<span>Settings</span></button>
    <button class="btn primary sm" id="tb-export" style="flex-shrink:0">${icon('export', 12)} Export</button>
    <button class="btn ghost sm" id="tb-logout" title="Sign out (signed in as TechLIT)" aria-label="Sign out" style="flex-shrink:0">${icon('logout', 14)}</button>`;

  document.getElementById('proj-switcher').onclick = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    const items = S.projects.map(sp => ({ label: `${(sp.row || sp).name}${(sp.row || sp).id === S.projectId ? '  ✓' : ''}`, action: () => switchProject((sp.row || sp).id).then(() => renderCurrentView(true)) }));
    items.push({ divider: true });
    items.push({ label: 'Scenes manager (all scenes)…', action: () => openStudioSceneManager() });
    items.push({ label: 'Episodes & web series format…', action: () => openStudioEpisodesModal() });
    items.push({ label: '+ New feature film or series…', action: openCreateProjectModal });
    showCtxMenu(r.left, r.bottom + 6, items);
  };
  tb.querySelectorAll('[data-tab]').forEach(b => { b.onclick = () => switchTab(b.dataset.tab); });
  document.getElementById('style-chip').onclick = () => {
    openExploreStylesModal({
      projectId: S.projectId,
      onApplied: async () => {
        await refreshStyleStateLocal();
        renderTopbar();
        window.dispatchEvent(new CustomEvent('flick:style-changed'));
      },
    });
  };
  document.getElementById('tb-share').onclick = () => {
    if (window.__openShareModal) window.__openShareModal();
    else window.dispatchEvent(new CustomEvent('flick:open-share'));
  };
  document.getElementById('tb-continuity').onclick = () => openContinuitySmart();
  const tbChat = document.getElementById('tb-chat');
  tbChat.onclick = () => {
    S.chatCollapsed = !S.chatCollapsed;
    tbChat.classList.toggle('active', !S.chatCollapsed);
    tbChat.style.background = S.chatCollapsed ? '' : '#e9e7e2';
    renderChatDock();
  };
  document.getElementById('tb-settings').onclick = openSettingsModal;
  document.getElementById('tb-approvals').onclick = async () => {
    if ((S.approvals || []).length) { const m = await import('./views_chat.js'); m.openApprovalsModal(); }
    else toast('No pending generation approvals');
  };
  document.getElementById('tb-undo').onclick = () => window.__appActions.undoProject();
  document.getElementById('tb-search').onclick = openCommandPalette;
  document.getElementById('tb-export').onclick = openExportModal;
  const tbLogout = document.getElementById('tb-logout');
  if (tbLogout) tbLogout.onclick = async () => {
    tbLogout.disabled = true;
    try { await fetch('/api/v1/auth/logout', { method: 'POST', credentials: 'same-origin' }); } catch {}
    window.location.assign('/');
  };
}

async function refreshStyleStateLocal() {
  if (!S.projectId) return;
  try {
    const res = await api(`/api/v1/projects/${encodeURIComponent(S.projectId)}`);
    if (res && res.project) S.bundle = res;
    else if (res && res.id) S.bundle = Object.assign({}, S.bundle || {}, { project: res });
    S.styles = await api(`/api/v1/projects/${S.projectId}/styles`).catch(() => S.styles || []);
  } catch {}
}

function renderScopebar() {
  const sb = document.getElementById('scopebar');
  if (S.tab === 'studio' || S.tab === 'library' || S.tab === 'canvas' || S.tab === 'design' || S.tab === 'inspirations') { sb.style.display = 'none'; return; }
  sb.style.display = 'flex';
  const acts = (S.bundle && S.bundle.acts) || [];
  const locs = Array.from(new Set(S.sceneTiles.map(t => (t.row || t).location_name).filter(Boolean)));
  const scenesInAct = S.sceneTiles.map(t => t.row || t).filter(s => !S.activeActFilter || s.act_id === S.activeActFilter);
  const stChips = [['todo', 'To do', 'st-todo'], ['in_progress', 'In progress', 'st-in_progress'], ['needs_review', 'Review', 'st-needs_review'], ['done', 'Done', 'st-done']];

  sb.innerHTML = `
    <select class="scope-select" id="sc-act-filter">
      <option value="">All acts</option>
      ${acts.map(a => `<option value="${esc(a.row.id)}" ${S.activeActFilter === a.row.id ? 'selected' : ''}>${esc(a.row.title)}</option>`).join('')}
    </select>
    <div style="display:flex;gap:4px;margin-left:8px">
      ${stChips.map(([k, l, cls]) => `<button class="chip ${S.statusFilter === k ? 'active' : ''}" data-stf="${k}"><span class="status-dot ${cls}"></span>${l}</button>`).join('')}
    </div>
    <select class="scope-select" id="sc-loc-filter" style="margin-left:8px">
      <option value="">All locations</option>
      ${locs.map(l => `<option value="${esc(l)}" ${S.locFilter === l ? 'selected' : ''}>${esc(l)}</option>`).join('')}
    </select>
    <div class="topbar-spacer"></div>
    <div style="display:flex;align-items:center;gap:5px">
      <button class="btn ghost sm" id="sc-prev" title="Previous scene">←</button>
      <select class="scope-select" id="sc-scene-jump" style="max-width:270px">
        ${scenesInAct.map(s => `<option value="${esc(s.id)}" ${s.id === S.activeSceneId ? 'selected' : ''}>Sc ${s.scene_num} · ${esc(s.heading.slice(0, 30))}</option>`).join('')}
      </select>
      <button class="btn ghost sm" id="sc-next" title="Next scene">→</button>
    </div>`;

  document.getElementById('sc-act-filter').onchange = (e) => {
    S.activeActFilter = e.target.value;
    const scenesF = S.sceneTiles.map(t => t.row || t).filter(s => !S.activeActFilter || s.act_id === S.activeActFilter);
    if (scenesF.length && !scenesF.some(s => s.id === S.activeSceneId)) S.activeSceneId = scenesF[0].id;
    S.storyData = null; S.sbLoadedOnce = false; S.canvasData = null;
    renderScopebar();
    renderCurrentView(true);
  };
  sb.querySelectorAll('[data-stf]').forEach(b => {
    b.onclick = () => { S.statusFilter = S.statusFilter === b.dataset.stf ? '' : b.dataset.stf; S.storyData = null; renderScopebar(); renderCurrentView(true); };
  });
  document.getElementById('sc-loc-filter').onchange = (e) => { S.locFilter = e.target.value; renderCurrentView(true); };
  document.getElementById('sc-scene-jump').onchange = (e) => { switchActiveSceneInPlace(e.target.value).catch(err => toast(err.message || 'Could not switch scene', true)); };
  document.getElementById('sc-prev').onclick = () => stepScene(-1);
  document.getElementById('sc-next').onclick = () => stepScene(1);
}

async function switchActiveSceneInPlace(sceneId) {
  if (!sceneId || !S.projectId) return;
  const allScenes = S.sceneTiles.map(t => t.row || t);
  const target = allScenes.find(s => s.id === sceneId);
  S.activeSceneId = sceneId;
  S.canvasSel.clear();
  try { localStorage.setItem('flick:lastScene:' + S.projectId, sceneId); } catch {}
  let filterChanged = false;
  if (target && target.act_id && S.activeActFilter && S.activeActFilter !== target.act_id) {
    S.activeActFilter = target.act_id;
    S.storyData = null;
    filterChanged = true;
  }
  if (sceneId) api(`/api/v1/projects/${S.projectId}`, 'PATCH', { active_scene_id: sceneId }).catch(() => {});
  renderScopebar();

  if (S.tab === 'story') {
    const payload = { sceneId: String(sceneId), lineId: '', ts: Date.now() };
    try { sessionStorage.setItem('flick:story-jump-pending', JSON.stringify(payload)); } catch {}
    window.dispatchEvent(new CustomEvent('flick:story-jump', { detail: payload }));
    setTimeout(() => renderScopebar(), 250);
    return;
  }
  if (S.tab === 'storyboard') {
    const payload = { sceneId: String(sceneId), shotId: '', ts: Date.now() };
    try { sessionStorage.setItem('flick:sb-jump-pending', JSON.stringify(payload)); } catch {}
    window.dispatchEvent(new CustomEvent('flick:sb-jump', { detail: payload }));
    setTimeout(() => { renderScopebar(); }, 250);
    return;
  }
  if (S.tab === 'editor') {
    const m = await import('./views_editor.js');
    if (typeof m.openEditorWithTimelineKey === 'function') {
      await m.openEditorWithTimelineKey('scene:' + sceneId, 'scene', sceneId);
    } else {
      S.timelineKey = 'scene:' + sceneId;
      if (typeof m.loadTimeline === 'function') await m.loadTimeline(S.timelineKey);
      await m.renderEditorView();
    }
    renderScopebar();
    return;
  }
  if (filterChanged) S.storyData = null;
  await renderCurrentView(true);
  renderScopebar();
}

function stepScene(dir) {
  const list = S.sceneTiles.map(t => t.row || t).filter(s => !S.activeActFilter || s.act_id === S.activeActFilter);
  const idx = list.findIndex(s => s.id === S.activeSceneId);
  const next = list[idx + dir];
  if (next) switchActiveSceneInPlace(next.id).catch(e => toast(e.message || 'Could not switch scene', true));
}

function renderChrome() {
  renderRail();
  renderTopbar();
  renderScopebar();
  setBodyClasses();
}

async function pollNow() {
  if (S.pollBusy || !S.projectId) return;
  S.pollBusy = true;
  try {
    const p = await api(`/api/v1/poll?project_id=${S.projectId}`);
    const prevActive = (S.gens || []).filter(g => ['running', 'queued', 'submitted'].includes(g.status)).map(g => g.id).join(',');
    const nextGens = p.gens || [];
    const nextActive = nextGens.filter(g => ['running', 'queued', 'submitted'].includes(g.status)).map(g => g.id).join(',');
    S.gens = nextGens;
    S.approvals = p.approvals || [];
    S.exports = p.exports || S.exports;

    const ab = document.getElementById('tb-appr-badge');
    if (ab) { const n = S.approvals.length; ab.style.display = n ? 'flex' : 'none'; ab.textContent = n; }
    const pb = document.getElementById('chat-appr-bell');

    if (prevActive !== nextActive && (!isInputFocused() || isCanvasSurfaceTab())) {
      S.sbLoadedOnce = false;
      if (S.tab === 'story') { loadStoryData().catch(() => {}); }
      if (isCanvasSurfaceTab()) await updateCanvasFromServer();
      else if (S.tab === 'storyboard') { await loadStoryboardData().catch(() => {}); }
    }
    // Refresh canvas periodically while local renders progress so staged -> running -> done cards animate
    if (isCanvasSurfaceTab() && S.gens.some(g => ['running', 'queued', 'submitted'].includes(g.status))) {
      await updateCanvasFromServer();
    }
    pollChatMessages();
  } catch (e) {
    // transient poll errors are ignored
  } finally { S.pollBusy = false; }
}

export async function undoProject() {
  try {
    const r = await api(`/api/v1/projects/${S.projectId}/undo`, 'POST');
    if (r && r.reverted !== undefined && r.reverted === 0 && r.label === undefined) toast('Nothing to undo');
    else toast(`Undo: ${r.label || 'reverted last change'} (${r.reverted || 0} items)`);
    await loadBundleAndScenes();
    await loadStoryData().catch(() => {}); S.sbLoadedOnce = false; S.canvasData = null;
    await renderCurrentView(true);
  } catch (e) { toast(e.message || 'Nothing to undo', true); }
}

async function openContinuityModal() {
  let rep;
  try { rep = await api(`/api/v1/projects/${S.projectId}/continuity${S.activeActFilter ? '?act_id=' + encodeURIComponent(S.activeActFilter) : ''}`); }
  catch (e) { toast(e.message, true); return; }
  S.continuityReport = rep;
  const badge = document.getElementById('tb-cont-badge');
  if (badge) { badge.style.display = rep.open_count ? 'flex' : 'none'; badge.textContent = rep.open_count > 999 ? '999+' : String(rep.open_count); }
  const findings = rep.findings || [];
  openModal('Continuity & 180° Axis Report', `
    <div style="display:flex;gap:10px;margin-bottom:14px;align-items:center">
      <span class="chip ${rep.open_count ? 'gold' : 'green'}">${rep.open_count} open findings</span>
      <span class="chip">${rep.high_count} high severity</span>
      <div style="flex:1"></div>
      ${findings.some(f => f.fix_kind) ? '<button class="btn primary sm" id="cont-fix-all">Apply all safe fixes</button>' : ''}
    </div>
    <div style="max-height:55vh;overflow-y:auto">
      ${findings.map((f, i) => {
        const sevCls = f.severity === 'high' ? 'red' : (f.severity === 'medium' || f.severity === 'warn' ? 'gold' : 'teal');
        return `<div style="border:1px solid var(--line);border-radius:9px;padding:10px 12px;margin-bottom:8px;background:var(--bg-2);display:flex;align-items:flex-start;gap:10px">
        <span class="badge ${sevCls}" style="margin-top:2px">${esc(f.rule_kind)}</span>
        <div style="flex:1;font-size:12.5px;line-height:1.45">${esc(f.message)}</div>
        ${f.fix_kind ? `<button class="btn sm" data-cfix="${i}">Apply fix</button>` : '<span class="muted" style="font-size:11px;margin-top:4px">Manual review</span>'}
      </div>`;
      }).join('') || '<div class="muted" style="padding:20px;text-align:center">✓ No continuity issues found in this scope.</div>'}
    </div>
  `, `<button class="btn ghost" id="cont-close">Close</button>`, 'wide');
  document.getElementById('cont-close').onclick = closeModal;
  const fixOne = async (f) => api('/api/v1/continuity/fix', 'POST', { rule_kind: f.rule_kind, fix_kind: f.fix_kind, scene_id: f.scene_id, shot_id: f.shot_id });
  document.querySelectorAll('[data-cfix]').forEach(b => {
    b.onclick = async () => {
      try { await fixOne(findings[parseInt(b.dataset.cfix, 10)]); toast('Fix applied'); closeModal(); openContinuityModal(); }
      catch (e) { toast(e.message || 'Fix failed', true); }
    };
  });
  const fixAllBtn = document.getElementById('cont-fix-all');
  if (fixAllBtn) fixAllBtn.onclick = async () => {
    const fixable = findings.filter(f => f.fix_kind);
    let okN = 0;
    for (const f of fixable) { try { await fixOne(f); okN += 1; } catch {} }
    toast(`Applied ${okN} of ${fixable.length} continuity fixes`, okN < fixable.length);
    closeModal(); openContinuityModal();
  };
}

async function openDirectorPrefsModal() {
  if (!S.projectId) { toast('Open a project first', true); return; }
  const p = await loadDirectorPrefs(true) || S.directorPrefs || {};
  const ck = (v) => (v !== false ? 'checked' : '');
  const inrLabel = (cents) => `₹${((Number(cents) || 0) * 0.01 * ((Number(S.usdInrMilli) || 93631) / 1000)).toFixed(2)}`;
  openModal('Director Preferences — Approvals & Workspace', `
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:14px">
      <div style="border:1px solid var(--line);border-radius:10px;padding:12px;background:var(--bg-1)">
        <b style="color:var(--teal)">Workspace & chat</b>
        <label class="field-label">Workspace view mode</label>
        <select class="sel" id="dp-view-mode" style="width:100%">
          <option value="full" ${p.view_mode !== 'simple' ? 'selected' : ''}>Full — all tools and icon rail</option>
          <option value="simple" ${p.view_mode === 'simple' ? 'selected' : ''}>Simple — top tabs only (hide left icon rail outside Canvas)</option>
        </select>
        <label style="display:flex;gap:8px;margin-top:12px;font-size:12.5px;align-items:center"><input type="checkbox" id="dp-keep-chat" ${ck(p.keep_chat_open)}> Keep AI Director chat open when switching tabs</label>
        <label style="display:flex;gap:8px;margin-top:8px;font-size:12.5px;align-items:center"><input type="checkbox" id="dp-char-lock" ${ck(p.character_lock)}> Lock character canon references</label>
        <label style="display:flex;gap:8px;margin-top:8px;font-size:12.5px;align-items:center"><input type="checkbox" id="dp-auto-select" ${p.auto_select_new_takes ? 'checked' : ''}> Auto-select newly finished takes into shot</label>
      </div>
      <div style="border:1px solid var(--line);border-radius:10px;padding:12px;background:var(--bg-1)">
        <b style="color:var(--teal)">Approvals & auto-batch</b>
        <label style="display:flex;gap:8px;margin-top:10px;font-size:12.5px;align-items:center"><input type="checkbox" id="dp-free-local" ${ck(p.approve_free_local)}> Auto-run free local renders without approval</label>
        <label style="display:flex;gap:8px;margin-top:8px;font-size:12.5px;align-items:center"><input type="checkbox" id="dp-auto-refine" ${p.auto_refine_before_generate ? 'checked' : ''}> Auto-refine prompts before generation</label>
        <label style="display:flex;gap:8px;margin-top:8px;font-size:12.5px;align-items:center"><input type="checkbox" id="dp-ask-videos" ${ck(p.ask_for_videos)}> Ask approval for video generations</label>
        <label style="display:flex;gap:8px;margin-top:8px;font-size:12.5px;align-items:center"><input type="checkbox" id="dp-overcap" ${ck(p.overcap_to_approval)}> Over-cap batches go to approval instead of failing</label>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:10px">
          <div><label class="field-label">Max auto batch</label><input type="number" class="inp" id="dp-max-batch" min="1" max="100" value="${Number(p.max_auto_batch) || 4}"></div>
          <div><label class="field-label">Max autopilot batch</label><input type="number" class="inp" id="dp-max-auto" min="1" max="200" value="${Number(p.max_autopilot_batch) || 12}"></div>
        </div>
        <label class="field-label">Auto-run cost cap (USD cents) · <span id="dp-cost-inr">${inrLabel(Number(p.max_auto_cost_cents) || 200)}</span></label>
        <input type="number" class="inp" id="dp-cost-cap" min="0" max="100000" value="${Number(p.max_auto_cost_cents ?? 200)}" style="width:100%">
      </div>
    </div>
  `, `<button class="btn ghost" id="dp-cancel">Cancel</button><button class="btn primary" id="dp-save">Save preferences</button>`, 'wide');
  document.getElementById('dp-cost-cap').oninput = (e) => { document.getElementById('dp-cost-inr').textContent = inrLabel(Number(e.target.value)); };
  document.getElementById('dp-cancel').onclick = closeModal;
  document.getElementById('dp-save').onclick = async () => {
    const patch = {
      view_mode: document.getElementById('dp-view-mode').value === 'simple' ? 'simple' : 'full',
      keep_chat_open: document.getElementById('dp-keep-chat').checked,
      character_lock: document.getElementById('dp-char-lock').checked,
      auto_select_new_takes: document.getElementById('dp-auto-select').checked,
      approve_free_local: document.getElementById('dp-free-local').checked,
      auto_refine_before_generate: document.getElementById('dp-auto-refine').checked,
      ask_for_videos: document.getElementById('dp-ask-videos').checked,
      overcap_to_approval: document.getElementById('dp-overcap').checked,
      max_auto_batch: Math.max(1, Number(document.getElementById('dp-max-batch').value) || 4),
      max_autopilot_batch: Math.max(1, Number(document.getElementById('dp-max-auto').value) || 12),
      max_auto_cost_cents: Math.max(0, Number(document.getElementById('dp-cost-cap').value) || 0),
    };
    try {
      const body = Object.assign({}, p || {}, patch);
      delete body.__pid;
      const saved = await api(`/api/v1/projects/${S.projectId}/director-prefs`, 'POST', body);
      S.directorPrefs = saved;
      directorPrefsPid = S.projectId;
      setBodyClasses();
      closeModal();
      toast('Director preferences saved');
    } catch (e) { toast(e.message || 'Could not save preferences', true, 5000); }
  };
}

function openSettingsModal() {
  const st = S.settings || {};
  const defProv = st.default_provider === 'local' || st.default_provider === 'runpod'
    ? st.default_provider
    : (st.default_provider === 'openai' || st.default_provider === 'gemini' || st.default_provider === 'bfl' ? 'runpod' : 'local');
  openModal('Studio Settings — Providers & API Keys', `
    <div class="muted" style="font-size:12px;margin-bottom:14px;line-height:1.5">Local preview (<b>Studio Concept Art</b> &amp; <b>Studio Motion Clip</b>) runs on this machine at $0 with no keys. Add a <b>RunPod Public Endpoints</b> key for cloud AI image generation and editing, and a Wan 2.2 I2V endpoint for RunPod video.</div>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:20px">
      <div style="border:1px solid var(--line);border-radius:12px;padding:14px;background:var(--bg-1)">
        <div style="display:flex;justify-content:space-between;align-items:center"><b style="color:var(--teal)">RunPod Public Endpoints</b><span class="badge ${st.has_runpod ? 'green' : ''}">${st.has_runpod ? 'Key saved ' + esc(st.runpod_mask) : 'Not configured'}</span></div>
        <label class="field-label">RunPod Public Endpoints API key (image generation &amp; editing)</label><input type="password" class="inp" id="set-rp-key" placeholder="rpa_… (leave blank to keep saved)" style="width:100%">
        <div style="font-size:11px;margin-top:4px"><a href="https://console.runpod.io/hub?tabSelected=public_endpoints" target="_blank" rel="noopener" style="color:var(--teal);text-decoration:underline">Open RunPod Public Endpoints Hub ↗</a></div>
        <label class="field-label">MiniMax H3 Image serverless endpoint ID (ComfyUI on RunPod)</label><input class="inp" id="set-rp-h3" value="${esc(st.runpod_h3_ep || '')}" placeholder="Endpoint ID for MiniMax H3 Image (blank = use image endpoint)" style="width:100%">
        <div style="font-size:11px;color:var(--text-2);margin-top:3px;line-height:1.45">Leave blank to use your main image endpoint below — it must have MiniMax H3 Image weights installed. <a href="https://www.runpod.io/blog/minimax-h3-image-runpod-comfyui" target="_blank" rel="noopener" style="color:var(--teal);text-decoration:underline">H3 Image on RunPod guide ↗</a></div>
        <label class="field-label">Main ComfyUI image serverless endpoint ID (fallback for H3 Image)</label><input class="inp" id="set-rp-img" value="${esc(st.runpod_img_ep || '')}" placeholder="Optional image ComfyUI endpoint ID" style="width:100%">
        <label class="field-label">Video (Wan 2.2 I2V) serverless endpoint ID</label><input class="inp" id="set-rp-vid" value="${esc(st.runpod_vid_ep || '')}" placeholder="Wan 2.2 I2V serverless video endpoint ID" style="width:100%">
        <div style="display:flex;gap:8px;align-items:center;margin-top:12px">
          <button class="btn sm" id="set-test-rp">Test RunPod connection</button>
          <span id="set-rp-test-out" class="muted" style="font-size:11px"></span>
        </div>
        <div style="margin-top:12px;border-top:1px solid var(--line);padding-top:10px">
          <div><b style="color:var(--teal)">RunPod Pod lane (H3 Video / H3 Image / LTX 2.5)</b></div>
          <div class="muted" style="font-size:11px;line-height:1.5;margin-top:3px">Managed GPU pod on one persistent network volume — hourly GPU billing with auto-stop, LoRAs and volume files.</div>
          <button type="button" class="btn sm primary" id="set-open-pod-studio" style="margin-top:8px">RunPod Pod Studio…</button>
          <div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:8px">
            <button type="button" class="btn sm" id="set-open-wf-library">Workflow library…</button>
            <button type="button" class="btn sm" id="set-import-wf">Import ComfyUI workflow…</button>
          </div>
          <div style="font-size:11px;color:var(--text-2);margin-top:4px;line-height:1.45">Import ComfyUI API-format JSON workflows to add custom image/video models to model dropdowns. Resolve weights and run preflight from the Workflow library.</div>
          <label class="field-label">Hugging Face token (for LTX 2.5 gated weights)</label>
          <div style="display:flex;gap:6px;align-items:center">
            <input type="password" class="inp" id="set-hf-token" placeholder="${st.has_hf_token ? 'Saved — leave blank to keep' : 'Not saved — hf_…'}" style="flex:1;min-width:0" autocomplete="off">
            ${st.has_hf_token ? '<button type="button" class="btn sm" id="set-clear-hf" title="Clear saved Hugging Face token">Clear</button>' : ''}
          </div>
          <div style="font-size:11px;color:var(--text-2);margin-top:3px;line-height:1.45">Needed for LTX 2.5 weights from Lightricks — accept the license on Hugging Face for your HF account.</div>
          <label class="field-label">Civitai API key (LoRA downloads on pod)</label>
          <div style="display:flex;gap:6px;align-items:center">
            <input type="password" class="inp" id="set-civitai-key" placeholder="${st.has_civitai_key ? 'Saved — leave blank to keep' : 'Not saved — Civitai API key'}" style="flex:1;min-width:0" autocomplete="off">
            ${st.has_civitai_key ? '<button type="button" class="btn sm" id="set-clear-civ" title="Clear saved Civitai API key">Clear</button>' : ''}
          </div>
          <div style="font-size:11px;color:var(--text-2);margin-top:3px;line-height:1.45">Required to download Civitai LoRAs — free from Civitai account settings → API keys.</div>
        </div>
      </div>
      <div style="border:1px solid var(--line);border-radius:12px;padding:14px;background:var(--bg-1)">
        <div><b style="color:#1b7a6f">Image generation &amp; editing</b></div>
        <div class="muted" style="font-size:12px;line-height:1.6;margin-top:10px">Image generation uses <b>RunPod Public Endpoints</b> (Flux, Qwen, Seedream, Nano Banana, P-Image, Z-Image) plus <b>MiniMax H3 Image</b> on your RunPod Serverless ComfyUI endpoint (T2I &amp; multi-reference edit up to 16 refs, native audio-free stills, 4 MP grid). Model costs are shown in every model dropdown.</div>
        <div class="muted" style="font-size:11.5px;line-height:1.6;margin-top:10px">Studio Concept Art (Local preview) stays available offline at $0. Adjust Color and Upscale also run locally at $0.</div>
        <div style="margin-top:14px;border-top:1px solid var(--line);padding-top:10px">
          <div class="pc-between" style="display:flex;justify-content:space-between;align-items:center"><b style="color:#1b7a6f">OpenAI GPT Image 2.6 (Flare &amp; Sunburst)</b><span class="badge ${st.has_openai ? 'green' : ''}">${st.has_openai ? 'Key saved ' + esc(st.openai_mask || '') : 'OpenAI key needed'}</span></div>
          <label class="field-label">OpenAI API key (image generation &amp; edits, billed in USD)</label><input type="password" class="inp" id="set-openai-key" placeholder="${st.has_openai ? 'Saved — leave blank to keep' : 'sk-…'}" style="width:100%" autocomplete="off">
          <label class="field-label">OpenAI image model</label><select class="sel" id="set-openai-model" style="width:100%">
            <option value="gpt-image-2.6-flare" ${(st.openai_model || 'gpt-image-2.6-flare') === 'gpt-image-2.6-flare' ? 'selected' : ''}>GPT Image 2.6 Flare — Fast (default)</option>
            <option value="gpt-image-2.6-sunburst" ${st.openai_model === 'gpt-image-2.6-sunburst' ? 'selected' : ''}>GPT Image 2.6 Sunburst — Detailed</option>
          </select>
          <div style="font-size:11px;color:var(--text-2);margin-top:3px;line-height:1.45">OpenAI organization verification may be required before GPT Image API calls succeed (<a href="https://platform.openai.com/settings/organization/general" target="_blank" rel="noopener" style="color:var(--teal);text-decoration:underline">OpenAI org settings ↗</a>). Token prices are estimated in ₹ at the current FX rate.</div>
          <label class="field-label">ElevenLabs API key (voice, optional)</label><input type="password" class="inp" id="set-eleven-key" placeholder="${st.has_eleven ? esc(st.eleven_mask || 'Saved — leave blank to keep') : 'Leave blank to skip'}" style="width:100%">
          <div style="font-size:11px;color:var(--text-2);margin-top:3px;line-height:1.45">Used for real TTS speech generation in Video Editor <b>Add audio</b> and the video Sound panel.</div>
        </div>
      </div>
      <div style="border:1px solid var(--line);border-radius:12px;padding:14px;background:var(--bg-1)">
        <div><b style="color:var(--violet)">LLM Director Brain</b> <span class="muted" style="font-size:11px">(OpenAI-compatible)</span></div>
        <div class="muted" style="font-size:11px;margin-top:4px">Powers AI prompt refinement (image &amp; motion prompts, model-aware with references) and Story refinement with Director / Acting / Dialogue skills. Works with OpenAI-compatible endpoints including <b>OpenRouter</b> (base <code>https://openrouter.ai/api/v1</code>) for Kimi etc. ${st.has_llm ? 'Saved: ' + esc(st.llm_mask) : ''}</div>
        <label class="field-label">LLM API key</label><input type="password" class="inp" id="set-llm-key" placeholder="sk-…" style="width:100%">
        <label class="field-label">LLM mode</label><select class="sel" id="set-llm-mode" style="width:100%">
          <option value="auto" ${(st.llm_mode || 'auto') === 'auto' ? 'selected' : ''}>Auto — use AI when key saved, local fallback otherwise</option>
          <option value="ai_only" ${st.llm_mode === 'ai_only' ? 'selected' : ''}>AI only — always call LLM (error if no key)</option>
          <option value="local_only" ${st.llm_mode === 'local_only' ? 'selected' : ''}>Local only — offline brain &amp; craft templates (never call LLM API)</option>
        </select>
        <label class="field-label">Base URL</label><input class="inp" id="set-llm-base" list="set-llm-base-presets" value="${esc(st.llm_base || '')}" style="width:100%">
        <datalist id="set-llm-base-presets">
          <option value="https://api.kimi.com/coding/v1">Kimi Coding (sk-kimi-… keys)</option>
          <option value="https://api.moonshot.ai/v1">Moonshot AI global</option>
          <option value="https://api.moonshot.cn/v1">Moonshot AI China</option>
          <option value="https://openrouter.ai/api/v1">OpenRouter</option>
          <option value="https://api.openai.com/v1">OpenAI</option>
          <option value="http://127.0.0.1:11434/v1">Ollama local</option>
        </datalist>
        <label class="field-label">Model</label><input class="inp" id="set-llm-model" value="${esc(st.llm_model || '')}" style="width:100%">
      </div>
      <div style="border:1px solid var(--line);border-radius:12px;padding:14px;background:var(--bg-1)">
        <div><b>Default Generation Provider</b></div>
        <label class="field-label">Route new generations to</label>
        <select class="sel" id="set-def-prov" style="width:100%">
          ${[['local', 'Studio Local (offline preview, $0)'], ['runpod', 'RunPod Public Endpoints (AI images)']].map(([v, l]) => `<option value="${v}" ${defProv === v ? 'selected' : ''}>${l}</option>`).join('')}
        </select>
        <div style="margin-top:10px"><button type="button" class="btn sm" id="set-open-director-prefs">Director preferences & view mode…</button></div>
        <label class="field-label" style="margin-top:12px">Price display currency</label>
        <select class="sel" id="set-currency" style="width:100%">
          <option value="INR" ${(st.currency_display || 'INR') === 'INR' ? 'selected' : ''}>₹ INR — Indian Rupees (converted at ₹${((Number(st.usd_inr_milli) || 93631) / 1000).toFixed(2)}/$)</option>
          <option value="USD" ${st.currency_display === 'USD' ? 'selected' : ''}>$ USD — US Dollars (billing currency)</option>
        </select>
        <div class="muted" style="font-size:11px;margin-top:10px">Keys are stored locally in the studio database and only sent to the provider you choose.</div>
        <button class="btn sm danger" id="set-clear-keys" style="margin-top:14px">Clear saved API keys</button>
      </div>
    </div>
  `, `<button class="btn ghost" id="set-cancel">Cancel</button><button class="btn primary" id="set-save">Save settings</button>`, 'wide');

  document.getElementById('set-cancel').onclick = closeModal;
  const dpBtn = document.getElementById('set-open-director-prefs');
  if (dpBtn) dpBtn.onclick = () => { closeModal(); openDirectorPrefsModal().catch(e => toast(e.message, true)); };
  const podStudioBtn = document.getElementById('set-open-pod-studio');
  if (podStudioBtn) podStudioBtn.onclick = () => {
    try { openPodStudio({ zIndex: 1000 }); }
    catch (e) { toast(e.message || 'Could not open Pod Studio', true); }
  };
  const refreshModelsAfterWf = async () => {
    S.models = await api('/api/v1/models').catch(() => S.models);
  };
  const wfLibBtn = document.getElementById('set-open-wf-library');
  if (wfLibBtn) wfLibBtn.onclick = () => {
    import('./pod_workflows_ui.js')
      .then(m => m.openWorkflowLibraryModal({ onSaved: refreshModelsAfterWf }))
      .catch(e => toast(e.message || 'Could not open Workflow library', true));
  };
  const wfImpBtn = document.getElementById('set-import-wf');
  if (wfImpBtn) wfImpBtn.onclick = () => {
    import('./pod_workflows_ui.js')
      .then(m => m.openImportWorkflowModal({ onSaved: refreshModelsAfterWf }))
      .catch(e => toast(e.message || 'Could not open Import workflow', true));
  };
  const clearHfBtn = document.getElementById('set-clear-hf');
  if (clearHfBtn) clearHfBtn.onclick = async () => {
    if (!confirm('Clear the saved Hugging Face token and revoke LTX license acceptance? LTX 2.5 pod weights cannot download until a new token and license confirmation are saved.')) return;
    try {
      const saved = await api('/api/v1/settings', 'POST', { clear_hf_token: true });
      applySettingsToState(saved);
      S.models = await api('/api/v1/models').catch(() => S.models);
      closeModal(); openSettingsModal();
      toast('Hugging Face token cleared — re-enter in Settings and Save to restore');
    } catch (e) { toast(e.message || 'Could not clear Hugging Face token', true, 5000); }
  };
  const clearCivBtn = document.getElementById('set-clear-civ');
  if (clearCivBtn) clearCivBtn.onclick = async () => {
    if (!confirm('Clear the saved Civitai API key? LoRA downloads will require entering it again in Settings.')) return;
    try {
      const saved = await api('/api/v1/settings', 'POST', { clear_civitai_key: true });
      applySettingsToState(saved);
      S.models = await api('/api/v1/models').catch(() => S.models);
      closeModal(); openSettingsModal();
      toast('Civitai API key cleared — re-enter in Settings and Save to restore');
    } catch (e) { toast(e.message || 'Could not clear Civitai API key', true, 5000); }
  };
  document.getElementById('set-save').onclick = async () => {
    try {
      const saved = await api('/api/v1/settings', 'POST', {
        runpod_key: document.getElementById('set-rp-key').value,
        runpod_h3_ep: document.getElementById('set-rp-h3').value,
        clear_runpod_h3_ep: !document.getElementById('set-rp-h3').value.trim(),
        runpod_img_ep: document.getElementById('set-rp-img').value,
        clear_runpod_img_ep: !document.getElementById('set-rp-img').value.trim(),
        runpod_vid_ep: document.getElementById('set-rp-vid').value,
        clear_runpod_vid_ep: !document.getElementById('set-rp-vid').value.trim(),
        openai_key: document.getElementById('set-openai-key').value,
        openai_model: document.getElementById('set-openai-model').value,
        hf_token: document.getElementById('set-hf-token').value,
        civitai_key: document.getElementById('set-civitai-key').value,
        currency_display: document.getElementById('set-currency').value || 'INR',
        eleven_key: document.getElementById('set-eleven-key').value,
        llm_key: document.getElementById('set-llm-key').value,
        llm_base: document.getElementById('set-llm-base').value,
        llm_model: document.getElementById('set-llm-model').value,
        llm_mode: document.getElementById('set-llm-mode').value,
        default_provider: document.getElementById('set-def-prov').value,
      });
      applySettingsToState(saved);
      S.models = await api('/api/v1/models').catch(() => S.models);
      try { window.dispatchEvent(new CustomEvent('flick:currency-changed')); } catch {}
      closeModal(); toast('Settings saved');
    } catch (e) { toast(e.message, true, 5000); }
  };
  document.getElementById('set-test-rp').onclick = async () => {
    const out = document.getElementById('set-rp-test-out');
    out.textContent = 'Testing…';
    try {
      const saved = await api('/api/v1/settings', 'POST', {
        runpod_key: document.getElementById('set-rp-key').value,
        runpod_h3_ep: document.getElementById('set-rp-h3').value,
        clear_runpod_h3_ep: !document.getElementById('set-rp-h3').value.trim(),
        runpod_img_ep: document.getElementById('set-rp-img').value,
        clear_runpod_img_ep: !document.getElementById('set-rp-img').value.trim(),
        runpod_vid_ep: document.getElementById('set-rp-vid').value,
        clear_runpod_vid_ep: !document.getElementById('set-rp-vid').value.trim(),
      });
      applySettingsToState(saved);
      S.models = await api('/api/v1/models').catch(() => S.models);
      const r = await api('/api/v1/runpod/test', 'POST', {});
      const isOk = !!(r && (r.ok !== false && (r.ok || r.jobs || r.workers || r.status || Object.keys(r).length)));
      if (r && typeof r.detail_summary === 'string' && r.detail_summary.trim()) {
        out.textContent = r.detail_summary.trim();
      } else if (isOk) {
        const q = (r.jobs && (r.jobs.inQueue ?? r.jobs.inProgress)) ?? r.queue ?? null;
        out.textContent = q !== null && r.jobs ? `Connected · queue ${q}` : 'Connected to RunPod Public Endpoints';
      } else {
        out.textContent = `Response: ${JSON.stringify(r).slice(0, 90)}`;
      }
      out.style.color = isOk ? 'var(--green)' : 'var(--amber)';
    } catch (e) { out.textContent = e.message; out.style.color = 'var(--red)'; }
  };
  document.getElementById('set-clear-keys').onclick = async () => {
    if (!confirm('Clear ALL saved API keys and tokens? This clears RunPod (public & pod), OpenAI, Gemini, BFL, ElevenLabs, LLM, Hugging Face, Civitai and RunPod S3 keys/tokens, and revokes LTX license acceptance. Local models keep working.')) return;
    const saved = await api('/api/v1/settings', 'POST', { clear_keys: true });
    applySettingsToState(saved);
    S.models = await api('/api/v1/models').catch(() => S.models);
    closeModal(); openSettingsModal();
  };
}

function openHelpModal() {
  openModal('FLICKLONG — Keyboard Shortcuts & Architecture', `
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:18px;font-size:12.5px;line-height:1.65">
      <div>
        <b style="color:var(--gold)">Keyboard</b>
        <div><kbd class="chip">Ctrl+K</kbd> Command palette</div>
        <div><kbd class="chip">Ctrl+Z</kbd> Undo last project change</div>
        <div><kbd class="chip">Alt+← / →</kbd> Previous / next scene canvas</div>
        <div><kbd class="chip">Space + drag</kbd> Pan infinite canvas</div>
        <div><kbd class="chip">Wheel</kbd> Zoom canvas at cursor</div>
        <div><kbd class="chip">Enter</kbd> Save line & insert next (Story)</div>
        <div><kbd class="chip">Tab</kbd> Cycle line kind (Story)</div>
        <div><kbd class="chip">Esc</kbd> Close modals / exit focus mode</div>
      </div>
      <div>
        <b style="color:var(--teal)">Built in Blood</b>
        <div class="muted">Backend is 100% Blood (SQLite store, procedural cinema art renderer, ffmpeg motion & master encode, RunPod/OpenAI/Gemini HTTP adapters, local & LLM Director agent, MCP endpoint). Scene canvases are isolated per scene, with cross-scene identity from canon bibles.</div>
      </div>
    </div>
  `, `<button class="btn primary" id="help-ok">Got it</button>`);
  document.getElementById('help-ok').onclick = closeModal;
}

function openCommandPalette() {
  const cmds = [];
  TABS.forEach(([k, l]) => cmds.push({ label: `Go to ${l}`, act: () => switchTab(k) }));
  S.sceneTiles.map(t => t.row || t).forEach(sc => cmds.push({ label: `Open Scene Canvas — Sc ${sc.scene_num} ${sc.heading}`, act: () => openScene(sc.id) }));
  cmds.push(
    { label: 'Plan shots for active scene', act: () => openPlanModal(S.activeSceneId) },
    { label: 'Make storyboard for active scene', act: async () => { const shots = await api(`/api/v1/scenes/${S.activeSceneId}/shots`); stageItemsModal((shots || []).map(s => ({ kind: 'frame', shot_id: (s.row || s).id, scene_id: S.activeSceneId })), 'Storyboard frames'); } },
    { label: 'Auto edit active scene in Video Editor', act: () => window.__appActions.autoEditScene(S.activeSceneId) },
    { label: 'Open Export MP4', act: openExportModal },
    { label: 'Image-to-Prompt tool', act: () => openImageToPromptModal() },
    { label: 'Continuity report', act: openContinuityModal },
    { label: 'New feature film', act: openCreateProjectModal },
    { label: 'Add scene', act: () => openAddSceneModal() },
    { label: 'Toggle floating Story panel', act: () => toggleFloatingStory() },
    { label: 'Settings & API keys', act: openSettingsModal },
    { label: 'RunPod Pod Studio (volumes, pods, LoRAs, files)', act: () => openPodStudio({ zIndex: 1000 }) },
    { label: 'Undo last change', act: undoProject },
  );
  openModal('Command Palette', `
    <input class="inp" id="cmdk-input" placeholder="Type a command or scene…" style="width:100%;padding:11px 14px;font-size:14px" autocomplete="off">
    <div class="cmdk-list" id="cmdk-list"></div>
  `, '');
  const inp = document.getElementById('cmdk-input');
  inp.focus();
  const draw = () => {
    const q = inp.value.toLowerCase();
    const list = cmds.filter(c => c.label.toLowerCase().includes(q)).slice(0, 18);
    document.getElementById('cmdk-list').innerHTML = list.map((c, i) => `<div class="cmdk-item" data-ci="${i}">${icon('chevR', 14)} ${esc(c.label)}</div>`).join('');
    document.querySelectorAll('#cmdk-list [data-ci]').forEach(el => {
      el.onclick = () => { const c = list[parseInt(el.dataset.ci, 10)]; closeModal(); c.act(); };
    });
  };
  inp.oninput = draw;
  inp.onkeydown = (e) => {
    if (e.key === 'Enter') { const first = document.querySelector('#cmdk-list .cmdk-item'); if (first) first.click(); }
  };
  draw();
}

// Global hooks used by Story and other modules
window.__appActions = {
  openScene,
  addSceneModal: () => openAddSceneModal(),
  openAudioStudio: (lineId) => openAudioStudio(lineId),
  refreshBundleThen: async (cb) => { await loadBundleAndScenes(); renderScopebar(); if (cb) await cb(); },
  refreshBundle: () => loadBundleAndScenes().then(() => { renderChrome(); }),
  refreshTopbar: () => renderTopbar(),
  refreshFloatingStory: () => refreshFloatingStory(),
  toggleFloatingStory: () => toggleFloatingStory(),
  refreshCurrentView: (force) => renderCurrentView(force),
  triggerPoll: () => { pollNow(); setTimeout(pollNow, 500); },
  undoProject,
  openContinuityModal,
  openHelp: openHelpModal,
  openImageToPrompt: openImageToPromptModal,
  autoEditScene: async (sid) => {
    S.activeSceneId = sid;
    const m = await import('./views_editor.js');
    if (S.tab !== 'editor') await switchTab('editor');
    if (typeof m.autoSyncEditorForScene === 'function') await m.autoSyncEditorForScene(sid);
    else if (typeof autoEditTimeline === 'function') await autoEditTimeline();
  },
  openDirectorPrefs: () => openDirectorPrefsModal(),
  loadDirectorPrefs,
  switchTab,
  switchProject,
  openSceneManager: openStudioSceneManager,
  openEpisodesModal: openStudioEpisodesModal,
  toggleChat: () => { S.chatCollapsed = !S.chatCollapsed; renderChatDock(); },
  refreshAfterAgent: async () => {
    try {
      await loadBundleAndScenes();
      S.sbLoadedOnce = false; await loadStoryData().catch(() => {});
      renderChrome();
      if (!isInputFocused()) await renderCurrentView(true);
      else if (S.tab === 'canvas') await updateCanvasFromServer();
    } catch (e) { console.error(e); }
  },
};

// Global event wiring
document.addEventListener('keydown', (e) => {
  if (document.getElementById('flk-perf-studio-overlay') || document.getElementById('flk-gnm-studio-overlay')) return;
  if (e.code === 'Space' && !isInputFocused() && !document.querySelector('.modal-backdrop')) {
    window.__spaceDown = true;
    const c = document.getElementById('scene-canvas-el'); if (c) c.style.cursor = 'grab';
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    if (!document.getElementById('cmdk-input')) openCommandPalette();
    return;
  }
  if (e.key === 'Escape') {
    if (document.querySelector('[data-pod-ui]')) return;
    if (document.querySelector('.modal-backdrop')) { closeModal(); return; }
    hideCtxMenu();
    const fst = document.getElementById('floating-story');
    if (fst && !fst.classList.contains('hidden')) { toggleFloatingStory(false); return; }
    document.body.classList.remove('focus-mode');
    document.getElementById('story-layout')?.classList.remove('focus-mode');
    document.body.classList.remove('story-focus');
    window.dispatchEvent(new CustomEvent('flick:escape'));
    if (S.canvasSel.size) { S.canvasSel.clear(); if (isCanvasSurfaceTab()) window.dispatchEvent(new CustomEvent('flick-canvas-redraw')); }
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !isInputFocused() && !document.querySelector('.modal-backdrop')) {
    if (e.shiftKey) return;
    e.preventDefault(); undoProject();
  }
  if (e.altKey && e.key === 'ArrowRight' && !isInputFocused()) { e.preventDefault(); stepScene(1); }
  if (e.altKey && e.key === 'ArrowLeft' && !isInputFocused()) { e.preventDefault(); stepScene(-1); }
});
document.addEventListener('keyup', (e) => { if (e.code === 'Space') { window.__spaceDown = false; const c = document.getElementById('scene-canvas-el'); if (c) c.style.cursor = ''; } });
document.addEventListener('mousedown', (e) => {
  const cm = document.getElementById('context-menu');
  if (cm && !cm.classList.contains('hidden') && !cm.contains(e.target)) hideCtxMenu();
});

// Floating Story panel drag
let fsDrag = null;
document.addEventListener('mousedown', (e) => {
  const h = e.target.closest('#fs-drag-handle');
  if (h && !e.target.closest('button')) {
    const p = document.getElementById('floating-story');
    const r = p.getBoundingClientRect();
    fsDrag = { sx: e.clientX, sy: e.clientY, ox: r.left, oy: r.top, p };
  }
});
document.addEventListener('mousemove', (e) => {
  if (!fsDrag) return;
  fsDrag.p.style.left = Math.max(8, fsDrag.ox + (e.clientX - fsDrag.sx)) + 'px';
  fsDrag.p.style.top = Math.max(70, fsDrag.oy + (e.clientY - fsDrag.sy)) + 'px';
});
document.addEventListener('mouseup', () => { fsDrag = null; });

let resizeTimer = null;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => { if (isCanvasSurfaceTab()) window.dispatchEvent(new Event('flick-canvas-redraw')); }, 150);
});

async function boot() {
  try {
    const [projects, models, settings] = await Promise.all([
      api('/api/v1/projects'), api('/api/v1/models'), api('/api/v1/settings'),
    ]);
    S.projects = projects || [];
    S.models = models || [];
    applySettingsToState(settings || {});
    if (!S.projects.length) {
      // No project — create starter film
      const p = await api('/api/v1/projects', 'POST', { name: 'My First Feature', logline: '', genre: 'Cinematic drama' });
      S.projects = [{ row: p }];
    }
    const shareToken = new URLSearchParams(location.search).get('share');
    if (shareToken) {
      try {
        const shared = await api(`/api/v1/shared/${encodeURIComponent(shareToken)}`);
        const spid = (shared.project && shared.project.id) || shared.id;
        if (spid) {
          await switchProject(spid);
          if (shared.link_access === 'view') { document.body.classList.add('link-readonly-view'); toast('Opened via shared link (view access)'); }
          else toast('Opened via shared link (edit access)');
        }
      } catch (e) { toast('Share link: ' + e.message, true, 5000); }
    }
    if (!S.projectId) {
      const saved = localStorage.getItem('flickPid');
      const chosen = S.projects.find(sp => (sp.row || sp).id === saved) || S.projects[0];
      await switchProject(chosen.row ? chosen.row.id : chosen.id);
    }
    S.tab = 'canvas';
    S.chatCollapsed = true;
    renderChrome();
    renderChatDock();
    await renderCurrentView(true);
    setTimeout(pollNow, 400);
    setInterval(pollNow, 1300);
    // Preload storyboard in background so first switch is instant
    setTimeout(() => loadStoryboardData().then(() => { S.sbLoadedOnce = true; }).catch(() => {}), 1500);
  } catch (e) {
    document.getElementById('view').innerHTML = `<div class="empty-state"><div class="empty-title">Could not connect to Blood studio server</div><div class="muted">${esc(e.message)}</div></div>`;
  }
}

boot();

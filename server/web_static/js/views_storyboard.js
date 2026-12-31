import {
  api, esc, icon, toast, openModal, closeModal, mediaUrl,
  SIZE_OPTS, ANGLE_OPTS, MOVE_OPTS, STATUS_META, labelFrom, fmtDur,
} from './api.js';
import { S } from './state.js';
import { showExtMenu, showAnchoredMenu, closeExtMenus, downloadTextFile } from './ui_ext.js';
import {
  stageItemsModal, renderApprovalDecisionUI, setSbStageRefresh,
  loadAllGensCache,
} from './sb_stage.js';
import { renderEntityBarsHtml, bindEntityBars, sceneIdForRefs } from './sb_entities.js';
import { openLargeShot, closeLargeShot, configureLargeShot, isLargeShotOpen } from './sb_large_shot.js';
import { openSceneInStory, openSceneInCanvas, consumePendingJump, clearPendingJump } from './scene_links.js';
import { openSceneManagerModal } from './scene_manager.js';

export { stageItemsModal, renderApprovalDecisionUI };

let activeSbRoot = null;
let standaloneMode = true;
let sbSearch = '';
let sbActFilter = '';
let sbEntityFilter = null; // {type:'char'|'loc'|'prop', key, id, name}
const collapsedScenes = new Set();
const collapsedEntBars = new Set();
let sbCamClipboard = [];
let sbTimer = null;
let sbLastLoadAt = 0;
let sbMetaPid = null;
let sbMetaPromise = null;
let scriptLineCount = 0;
let projectCastNames = new Set();
let lastChkIdx = -1;
let dragShotId = null;
let viewObserver = null;
let sbBoundRoot = null;
let sbDeferredRedraw = false;
let sbLastFocusShotId = null;
let lastDragEndAt = 0;
const textPatchMap = new Map();
const lastSentText = new Map();

// Server-paged Storyboard state for large (>50 scene) projects
let sbAllSceneIndex = [];
let sbSceneIndexPid = null;
let sbSceneIndexAt = 0;
let sbSceneIndexDirty = false;
let sbIndexPromise = null;
const sbSceneNumMap = new Map();
const sbSceneEpisodeMap = new Map();
let sbEpisodeId = '';
let sbPage = 1;
let sbPageSize = 25;
let sbTotalScenes = 0;
let sbTotalPages = 1;
let sbPageStartIndex = 0;
let sbPageTotalShots = 0;
let sbEpisodes = [];
let sbProjectKind = 'feature';
let sbEpisodesAt = 0;
let sbForcePaged = false;
let sbLastPaged = false;
let sbDataPid = null;
let sbLoadSeq = 0;
let sbPagerLastHtml = '';
let sbSearchTimer = null;
let sbJumpBound = false;
let lastSbJumpKey = '';
let sbJumpInFlightKey = '';

function isSbPaged() {
  if (sbForcePaged || (typeof window !== 'undefined' && window.__sbForcePaged === true)) return true;
  if (typeof window !== 'undefined' && window.__sbForcePaged === false) return false;
  return Array.isArray(sbAllSceneIndex) && sbAllSceneIndex.length > 50;
}

configureLargeShot({
  onClose: () => {
    if (activeSbRoot && activeSbRoot.isConnected && (activeSbRoot === document.getElementById('view') || standaloneMode)) {
      if (S.tab === 'storyboard' || !standaloneMode) renderTableArea({ force: true });
    }
  },
  getOrderedShots: () => allShotsOrdered(),
  getScenes: () => orderedScenes(),
});

setSbStageRefresh(async () => {
  if (!S.projectId) return;
  await loadStoryboardData().catch(() => {});
  safeBackgroundTableRender();
});

if (typeof window !== 'undefined' && !window.__sbExtBound) {
  window.__sbExtBound = true;
  window.addEventListener('flick:open-takes', (e) => {
    const sid = e.detail && e.detail.shotId;
    if (sid) openTakesModal(sid);
  });
}

export function mediaThumbForShot(sv, mode) {
  const m = mode || S.picMode || 'frame';
  if (!sv) return '';
  if (m === 'video') return mediaUrl(sv.video_asset || sv.frame_asset || sv.sketch_asset || '');
  if (m === 'sketch') return mediaUrl(sv.sketch_asset || sv.frame_asset || '');
  return mediaUrl(sv.frame_asset || sv.sketch_asset || '');
}

export async function openTakesModal(shotId, focusKind = '') {
  if (!shotId) return;
  if (!S.sbScenes || !S.sbScenes.length || !S.sbShots || !S.sbShots.length) {
    await loadStoryboardData().catch(() => {});
  }
  return openLargeShot(shotId, 'takes', focusKind || '');
}

export async function openShotDetailsModal(shotId) {
  if (!shotId) return;
  if (!S.sbScenes || !S.sbScenes.length || !S.sbShots || !S.sbShots.length) {
    await loadStoryboardData().catch(() => {});
  }
  return openLargeShot(shotId, 'details', '');
}

async function ensureSceneLinesMeta() {
  const pid = S.projectId;
  if (sbMetaPid === pid && scriptLineCount >= 0) return;
  if (sbMetaPromise) return sbMetaPromise;
  sbMetaPromise = (async () => {
    const scenes = orderedScenes();
    const cast = new Set();
    let lineCnt = 0;
    const cap = scenes.slice(0, 96);
    for (let i = 0; i < cap.length; i += 16) {
      if (S.projectId !== pid) return;
      const batch = cap.slice(i, i + 16);
      const bundles = await Promise.all(batch.map(sc => api(`/api/v1/scenes/${sc.id}`).catch(() => null)));
      for (const b of bundles) {
        if (!b) continue;
        for (const l of b.lines || []) {
          const txt = (l.text || '').trim();
          if (l.kind !== 'scene' && txt) lineCnt++;
          if (l.kind === 'character') {
            const rawCue = (l.speaker || l.text || '').replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim();
            if (rawCue) cast.add(rawCue.toLowerCase());
          } else if (l.kind === 'dialogue' && l.speaker) {
            cast.add(l.speaker.trim().toLowerCase());
          }
        }
      }
    }
    if (S.projectId === pid) {
      scriptLineCount = lineCnt;
      projectCastNames = cast;
      sbMetaPid = pid;
    }
  })().finally(() => { sbMetaPromise = null; });
  return sbMetaPromise;
}

async function ensureSceneIndex(pid, force = false) {
  if (!force && !sbSceneIndexDirty && sbSceneIndexPid === pid && Date.now() - sbSceneIndexAt < 30000 && sbAllSceneIndex.length) return sbAllSceneIndex;
  if (sbIndexPromise && sbSceneIndexPid === pid) return sbIndexPromise;
  sbSceneIndexPid = pid;
  sbIndexPromise = (async () => {
    try {
      const res = await api(`/api/v1/projects/${pid}/scenes/index`);
      if (S.projectId !== pid) return sbAllSceneIndex;
      const items = (res && Array.isArray(res.items) ? res.items : []).map(it => (it && it.row) || it).filter(it => it && it.id);
      items.sort((a, b) => {
        const ao = Number(a.ord) || 0, bo = Number(b.ord) || 0;
        if (ao !== bo) return ao - bo;
        const an = Number(a.scene_num) || 0, bn = Number(b.scene_num) || 0;
        if (an !== bn) return an - bn;
        return String(a.id).localeCompare(String(b.id));
      });
      sbAllSceneIndex = items;
      sbSceneNumMap.clear();
      sbSceneEpisodeMap.clear();
      items.forEach((it, i) => {
        sbSceneNumMap.set(it.id, i + 1);
        sbSceneEpisodeMap.set(it.id, it.episode_id || '');
      });
      sbSceneIndexAt = Date.now();
      sbSceneIndexDirty = false;
    } catch {
      if (!sbAllSceneIndex.length && Array.isArray(S.sceneTiles)) {
        sbAllSceneIndex = S.sceneTiles.map(t => (t && t.row) || t).filter(Boolean);
      }
    }
    try {
      const epRes = await api(`/api/v1/projects/${pid}/episodes`);
      if (S.projectId !== pid) return sbAllSceneIndex;
      sbEpisodes = epRes && Array.isArray(epRes.items) ? epRes.items : (Array.isArray(epRes) ? epRes : []);
      if (epRes && epRes.project_kind) sbProjectKind = epRes.project_kind;
      sbEpisodesAt = Date.now();
    } catch {}
    return sbAllSceneIndex;
  })().finally(() => { sbIndexPromise = null; });
  return sbIndexPromise;
}

function normalizeShotViews(list) {
  return (Array.isArray(list) ? list : []).map(sv => {
    const row = sv && (sv.row || sv);
    return sv && sv.row ? sv : Object.assign({ row: sv }, sv);
  }).filter(sv => sv.row && sv.row.id).sort((a, b) => (Number(a.row.film_ord) || 0) - (Number(b.row.film_ord) || 0));
}

export async function loadStoryboardData(opts = {}) {
  const o = opts || {};
  const pid = S.projectId;
  if (!pid) {
    S.sbShots = [];
    S.sbScenes = [];
    sbLastPaged = false;
    sbTotalScenes = 0;
    sbTotalPages = 1;
    return { shots: [], scenes: [] };
  }

  if (sbDataPid !== pid) {
    sbDataPid = pid;
    sbPage = 1;
    sbEpisodeId = '';
    sbAllSceneIndex = [];
    sbSceneNumMap.clear();
    sbSceneEpisodeMap.clear();
    sbSceneIndexPid = null;
    sbSceneIndexDirty = true;
  }
  if (o.invalidateIndex) sbSceneIndexDirty = true;
  await ensureSceneIndex(pid, !!o.forceIndex).catch(() => {});

  const paged = isSbPaged();
  sbLastPaged = paged;
  if (paged) {
    if (!sbEpisodes.length || sbEpisodesAt === 0 || Date.now() - sbEpisodesAt > 30000) {
      try {
        const epRes = await api(`/api/v1/projects/${pid}/episodes`);
        if (S.projectId !== pid) return { shots: S.sbShots, scenes: S.sbScenes };
        sbEpisodes = epRes && Array.isArray(epRes.items) ? epRes.items : (Array.isArray(epRes) ? epRes : []);
        if (epRes && epRes.project_kind) sbProjectKind = epRes.project_kind;
        sbEpisodesAt = Date.now();
      } catch {}
    }
    const fetchPage = async () => {
      const q = new URLSearchParams({
        page: String(sbPage),
        page_size: String(sbPageSize),
        episode_id: sbEpisodeId || '',
        act_id: sbActFilter || S.activeActFilter || '',
        status: S.statusFilter || '',
        q: sbSearch || '',
      });
      return api(`/api/v1/projects/${pid}/storyboard/page?${q.toString()}`);
    };
    const seq = ++sbLoadSeq;
    let res = await fetchPage();
    if (seq !== sbLoadSeq || S.projectId !== pid) return { shots: S.sbShots, scenes: S.sbScenes, stale: true };
    if (res && Number(res.total_pages) >= 1 && sbPage > Number(res.total_pages)) {
      sbPage = Number(res.total_pages);
      res = await fetchPage();
      if (seq !== sbLoadSeq || S.projectId !== pid) return { shots: S.sbShots, scenes: S.sbScenes, stale: true };
    }
    S.sbShots = normalizeShotViews(res && res.shots);
    S.sbScenes = ((res && Array.isArray(res.scenes) ? res.scenes : []) || []).map(t => (t && t.row) || t).filter(Boolean);
    // Never overwrite global S.sceneTiles with the current page subset — Canvas uses S.sceneTiles globally.
    S.sbLoadedOnce = true;
    sbLastLoadAt = Date.now();
    sbTotalScenes = Number(res && res.total_scenes) || 0;
    sbTotalPages = Math.max(1, Number(res && res.total_pages) || 1);
    sbPageStartIndex = Number(res && res.start_scene_index) || 0;
    sbPageTotalShots = Number(res && res.total_shots) || 0;
    if (res && res.page && Number(res.page) >= 1) sbPage = Number(res.page);
    projectCastNames = new Set((((S.bundle && S.bundle.characters) || []).map(c => String(c.name || '').trim().toLowerCase()).filter(Boolean)));
    if (sbMetaPid !== pid) { scriptLineCount = 0; }
    loadAllGensCache();
    return { shots: S.sbShots, scenes: S.sbScenes };
  }

  sbLoadSeq++;
  const shotMap = new Map();
  let afterOrd = '';
  for (let p = 0; p < 60; p++) {
    const q = new URLSearchParams({ limit: '400' });
    if (afterOrd !== '') q.set('after_ord', String(afterOrd));
    const page = await api(`/api/v1/projects/${pid}/shots?${q.toString()}`);
    const items = page && Array.isArray(page.items) ? page.items : (Array.isArray(page) ? page : []);
    for (const sv of items) {
      const row = sv && (sv.row || sv);
      const id = row && row.id;
      if (id && !shotMap.has(id)) shotMap.set(id, sv.row ? sv : Object.assign({ row: sv }, sv));
    }
    if (!page || !page.has_more || page.next_cursor === null || page.next_cursor === undefined || items.length === 0) break;
    const nextC = String(page.next_cursor);
    if (nextC === String(afterOrd)) break;
    afterOrd = nextC;
  }

  const scMap = new Map();
  const tiles = [];
  let scAfter = '';
  for (let p = 0; p < 60; p++) {
    const q = new URLSearchParams({ limit: '500' });
    if (scAfter !== '') q.set('after_ord', String(scAfter));
    const sp = await api(`/api/v1/projects/${pid}/scenes?${q.toString()}`).catch(() => null);
    if (!sp) break;
    const items = Array.isArray(sp.items) ? sp.items : (Array.isArray(sp) ? sp : []);
    for (const t of items) {
      const row = t && (t.row || t);
      if (row && row.id && !scMap.has(row.id)) {
        scMap.set(row.id, row);
        tiles.push(t.row ? t : row);
      }
    }
    if (!sp.has_more || sp.next_cursor === null || sp.next_cursor === undefined || items.length === 0) break;
    const nc = String(sp.next_cursor);
    if (nc === String(scAfter)) break;
    scAfter = nc;
  }

  const shots = Array.from(shotMap.values()).sort((a, b) => (Number(a.row.film_ord) || 0) - (Number(b.row.film_ord) || 0));
  const scenes = Array.from(scMap.values()).sort((a, b) => {
    const ao = Number(a.ord), bo = Number(b.ord);
    if (!Number.isNaN(ao) && !Number.isNaN(bo) && ao !== bo) return ao - bo;
    return (Number(a.scene_num) || 0) - (Number(b.scene_num) || 0);
  });

  S.sbShots = shots;
  S.sbScenes = scenes;
  if (tiles.length || !S.sceneTiles || !S.sceneTiles.length) S.sceneTiles = tiles;
  S.sbLoadedOnce = true;
  sbLastLoadAt = Date.now();
  sbTotalScenes = scenes.length;
  sbTotalPages = 1;
  sbPageStartIndex = 0;
  sbPageTotalShots = shots.length;
  loadAllGensCache();
  ensureSceneLinesMeta().then(() => {
    if (!sbLastPaged && !(S.sbShots || []).length && activeSbRoot && activeSbRoot.isConnected) renderTableArea();
  }).catch(() => {});
  return { shots: S.sbShots, scenes: S.sbScenes };
}

function orderedScenes() {
  const src = sbLastPaged ? (S.sbScenes || []) : (S.sbScenes && S.sbScenes.length ? S.sbScenes : (S.sceneTiles || []).map(t => t.row || t)) || [];
  return src.map(t => t.row || t).filter(Boolean).sort((a, b) => {
    const ao = Number(a.ord), bo = Number(b.ord);
    if (!Number.isNaN(ao) && !Number.isNaN(bo) && ao !== bo) return ao - bo;
    return (Number(a.scene_num) || 0) - (Number(b.scene_num) || 0);
  });
}

function sceneMapById() {
  const m = {};
  orderedScenes().forEach(s => { m[s.id] = s; });
  return m;
}

function actRows() {
  return ((S.bundle && S.bundle.acts) || []).map(a => a.row || a);
}

function allShotsOrdered() {
  const sOrd = {};
  orderedScenes().forEach((s, i) => { sOrd[s.id] = i; });
  const list = (S.sbShots || []).slice();
  return list.sort((a, b) => {
    const ao = sOrd[a.row.scene_id] !== undefined ? sOrd[a.row.scene_id] : 99999;
    const bo = sOrd[b.row.scene_id] !== undefined ? sOrd[b.row.scene_id] : 99999;
    if (ao !== bo) return ao - bo;
    return (Number(a.row.film_ord) || 0) - (Number(b.row.film_ord) || 0);
  });
}

function sceneNumOf(sc) {
  if (!sc || !sc.id) return sc && sc.scene_num !== undefined && sc.scene_num !== null ? sc.scene_num : 1;
  if (sbLastPaged && sbSceneNumMap.has(sc.id)) return sbSceneNumMap.get(sc.id);
  const list = orderedScenes();
  const idx = list.findIndex(s => s.id === sc.id);
  if (idx >= 0) return sbLastPaged ? (sbPageStartIndex || 0) + idx + 1 : idx + 1;
  return sc.scene_num || 1;
}

function shotNumLabel(sv, idxInScene, sc) {
  const sn = sceneNumOf(sc);
  const num = Number.isFinite(idxInScene) ? idxInScene + 1 : (sv.row.shot_number || 1);
  return `${sn || 1}.${num}`;
}

function entityFilterMatch(sv, sc, f) {
  if (!f) return true;
  const r = sv.row;
  const hay = `${r.description || ''} ${r.subject || ''} ${r.action || ''}`.toLowerCase();
  const dlgHay = `${hay} ${r.dialogue || ''}`.toLowerCase();
  const nm = (f.name || '').toLowerCase().trim();
  if (!nm) return true;
  if (f.type === 'char') {
    if (dlgHay.includes(nm)) return true;
    const first = nm.split(/\s+/)[0];
    if (first && first.length >= 3 && dlgHay.includes(first)) return true;
    if (S.charFilter === f.id) return true;
    return false;
  }
  if (f.type === 'loc') {
    const locNm = ((sc && sc.location_name) || '').toLowerCase();
    return locNm === nm || hay.includes(nm) || (sc && sc.id === f.id);
  }
  return hay.includes(nm);
}

function passesFilters(sv, sc) {
  const r = sv.row;
  if (!sbLastPaged && sbEpisodeId && sc && sbSceneEpisodeMap.has(sc.id) && sbSceneEpisodeMap.get(sc.id) !== sbEpisodeId) return false;
  const actF = sbActFilter || S.activeActFilter;
  if (actF && r.act_id !== actF) return false;
  if (S.statusFilter && r.status !== S.statusFilter) return false;
  if (sbEntityFilter && !entityFilterMatch(sv, sc, sbEntityFilter)) return false;
  if (S.charFilter && !(sbEntityFilter && sbEntityFilter.type === 'char' && sbEntityFilter.id === S.charFilter)) {
    const ch = ((S.bundle && S.bundle.characters) || []).find(c => c.id === S.charFilter);
    if (ch && !entityFilterMatch(sv, sc, { type: 'char', name: ch.name })) return false;
  }
  if (S.locFilter) {
    const locNm = ((sc && sc.location_name) || '').toLowerCase();
    if (locNm !== String(S.locFilter).toLowerCase() && !(r.description || '').toLowerCase().includes(String(S.locFilter).toLowerCase())) return false;
  }
  if (sbSearch.trim() && !sbLastPaged) {
    const q = sbSearch.trim().toLowerCase();
    const locTxt = sc ? `${sc.location_name || ''} ${sc.heading || ''} ${sc.synopsis || ''}` : '';
    const txt = `${r.description || ''} ${r.dialogue || ''} ${r.sound || ''} ${r.subject || ''} ${r.action || ''} ${labelFrom(SIZE_OPTS, r.size) || ''} ${locTxt}`.toLowerCase();
    if (!txt.includes(q)) return false;
  }
  return true;
}

function shortKeyDir(kd) {
  if (!kd) return '';
  return kd.replace('camera ', '').replace(' degrees', '');
}

function lightCellInnerHtml(r) {
  const top = r.kelvin ? `${r.kelvin}K` : '';
  const sub = r.key_dir ? shortKeyDir(r.key_dir) : '';
  if (!top && !sub) return '<span class="dim">—</span>';
  if (top && sub) return `${esc(top)}<span class="sub">${esc(sub)}</span>`;
  return esc(top || sub);
}

function fmtPillSec(ms) {
  const s = (Number(ms) || 0) / 1000;
  if (!s) return '';
  return (Number.isInteger(s) ? String(s) : s.toFixed(1)) + 's';
}

function speechSvg() {
  return '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a8 8 0 0 1-8 8H5l-3 2 1-5a9 9 0 1 1 18-5z"/></svg>';
}
function musicSvg() {
  return '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>';
}

function dotStyle(st) {
  const m = STATUS_META[st] || STATUS_META.todo;
  return m.color || '#6e7787';
}

/* ============================ Render shell & areas ============================ */

function toolbarHtml(scenesCount, shotsCount) {
  const picMode = S.picMode || 'frame';
  const acts = actRows();
  return `<div class="sb-topbar">
    ${standaloneMode ? `<div class="sb-switch" role="tablist">
      <button type="button" class="sb-switch-tab" data-sb-switch="script" role="tab" aria-selected="false">Script</button>
      <button type="button" class="sb-switch-tab active" data-sb-switch="storyboard" role="tab" aria-selected="true">Storyboard</button>
    </div>` : ''}
    <span class="sb-top-count" id="sb-top-count">${shotsCount} shot${shotsCount === 1 ? '' : 's'}${scenesCount !== null ? ` · ${scenesCount} scene${scenesCount === 1 ? '' : 's'}` : ''}</span>
    <div style="flex:1"></div>
    ${acts.length > 1 ? `<select class="sel" id="sb-act-select" title="Filter by act" style="width:auto;font-size:12px;padding:4px 8px;background:#faf9f8;border-color:#e4e2de">
      <option value="">All acts</option>
      ${acts.map(a => `<option value="${esc(a.id)}" ${(sbActFilter || S.activeActFilter) === a.id ? 'selected' : ''}>${esc(a.title || a.name || 'Act')}</option>`).join('')}
    </select>` : ''}
    <div class="sb-seg" title="Picture column source">
      ${['frame', 'sketch', 'video'].map(m => `<button type="button" class="${picMode === m ? 'active' : ''}" data-picmode="${m}">${m === 'frame' ? 'Frame' : m === 'sketch' ? 'Sketch' : 'Video'}</button>`).join('')}
    </div>
    <input type="text" class="inp sb-search-inp" id="sb-search-inp" placeholder="${isSbPaged() ? 'Search all scenes & shots…' : 'Filter shots…'}" value="${esc(sbSearch)}" title="Search description, dialogue, sound or size">
    <button type="button" class="btn ghost sm" id="sb-manage-scenes-btn" data-sb-open-manager title="Manage scenes, episodes and bulk status">Scenes</button>
    <button type="button" class="btn sm" id="sb-plan-top-btn" title="Plan shots across all script scenes">${icon('spark', 12)} Plan all scenes</button>
    <button type="button" class="btn ghost sm" id="sb-plan-scene-top-btn" title="Plan shots for the active or first visible scene">Plan scene shots</button>
    <button type="button" class="btn ghost sm" id="sb-export-top-btn" title="Export visible shots as CSV">${icon('download', 13)}</button>
    <button type="button" class="btn ghost sm" id="sb-refresh-btn" title="Refresh storyboard">${icon('undo', 13)}</button>
  </div>`;
}

function activeFilterStripHtml() {
  const pills = [];
  if (sbEntityFilter) {
    pills.push({ key: 'entity', label: `${sbEntityFilter.type === 'char' ? 'Character' : sbEntityFilter.type === 'loc' ? 'Location' : 'Prop'}: ${sbEntityFilter.name}` });
  }
  if (S.charFilter) {
    const ch = ((S.bundle && S.bundle.characters) || []).find(c => c.id === S.charFilter);
    if (ch) pills.push({ key: 'schar', label: `Cast filter: ${ch.name}` });
  }
  if (S.locFilter) pills.push({ key: 'sloc', label: `Location filter: ${S.locFilter}` });
  if (S.statusFilter) pills.push({ key: 'status', label: `Status: ${(STATUS_META[S.statusFilter] || {}).label || S.statusFilter}` });
  if (sbEpisodeId) {
    const ep = (sbEpisodes || []).find(e => e.id === sbEpisodeId);
    pills.push({ key: 'ep', label: `Episode: ${ep ? 'Ep ' + ep.episode_num + (ep.title ? ' ' + ep.title : '') : 'Filtered'}` });
  }
  const actF = sbActFilter || S.activeActFilter;
  if (actF) {
    const a = actRows().find(x => x.id === actF);
    if (a) pills.push({ key: 'act', label: `Act: ${a.title || a.name || ''}` });
  }
  if (!pills.length && !sbSearch.trim()) return '';
  return `<div style="display:flex;align-items:center;gap:7px;flex-wrap:wrap">
    ${pills.map(p => `<span class="sb-filter-pill">${esc(p.label)}<button type="button" data-clear-f="${esc(p.key)}" title="Clear filter">×</button></span>`).join('')}
    ${sbSearch.trim() ? `<span class="muted" style="font-size:11.5px">Search: “${esc(sbSearch.trim())}”</span>` : ''}
    ${pills.length || sbSearch.trim() ? `<button type="button" class="sb-scene-mini-btn" data-clear-f="all">Clear all filters</button>` : ''}
  </div>`;
}

function isFilteringActive() {
  return !!(sbEntityFilter || S.charFilter || S.locFilter || S.statusFilter || sbSearch.trim() || sbActFilter || S.activeActFilter || sbEpisodeId);
}

function sbPagedEmptyHtml(scenes) {
  const filtered = isFilteringActive() || !!sbSearch.trim() || !!sbEpisodeId;
  let title = 'No shots on this page match the current filters';
  let sub = `${scenes.length} scene${scenes.length === 1 ? '' : 's'} on this page · try another page or clear filters.`;
  if (!scenes.length) {
    title = filtered ? 'No scenes match the current filter' : 'No scenes in this view yet';
    sub = filtered ? 'The server-wide scene search found no matching scene heading, location or shot text.' : 'Write scenes in Story or add scenes from Scene Manager.';
  }
  return `<div class="sb-table-scroll" style="display:flex;align-items:center;justify-content:center">
    <div style="text-align:center;padding:40px">
      <div style="font-size:16px;color:#333;margin-bottom:8px">${esc(title)}</div>
      <div class="muted" style="font-size:12.5px;margin-bottom:16px">${esc(sub)}</div>
      ${filtered ? `<button type="button" class="btn sm" data-clear-f="all" style="margin-right:8px">Clear all filters</button>` : ''}
      <button type="button" class="btn ghost sm" data-sb-open-manager>Manage scenes</button>
    </div>
  </div>`;
}

function tableHtml() {
  const ordScenes = orderedScenes();
  const actF = sbActFilter || S.activeActFilter;
  const scenes = ordScenes.filter(sc => !actF || sc.act_id === actF);
  const scMap = {};
  ordScenes.forEach(s => { scMap[s.id] = s; });
  const ordShots = allShotsOrdered();
  const shotsByScene = new Map();
  ordShots.forEach(sv => {
    const sid = sv.row.scene_id;
    if (!shotsByScene.has(sid)) shotsByScene.set(sid, []);
    shotsByScene.get(sid).push(sv);
  });
  const visible = ordShots.filter(sv => passesFilters(sv, scMap[sv.row.scene_id]));
  const visibleSceneIds = new Set(visible.map(sv => sv.row.scene_id));
  const totalShots = (S.sbShots || []).length;
  const visScenes = scenes.filter(sc => visibleSceneIds.has(sc.id));

  const topCount = activeSbRoot && activeSbRoot.querySelector('#sb-top-count');
  if (topCount && activeSbRoot.contains(topCount)) {
    const nSc = isFilteringActive() ? visScenes.length : scenes.length;
    topCount.textContent = `${visible.length} shot${visible.length === 1 ? '' : 's'}${scenes.length || sbLastPaged ? ` · ${nSc} scene${nSc === 1 ? '' : 's'}` : ''}`;
  }

  if (totalShots === 0) return sbLastPaged ? sbPagedEmptyHtml(scenes) : emptyStateHtml(scenes);
  if (visible.length === 0) {
    return `<div class="sb-table-scroll" style="display:flex;align-items:center;justify-content:center">
      <div style="text-align:center;padding:40px">
        <div style="font-size:16px;color:#333;margin-bottom:8px">No shots match the current filter</div>
        <div class="muted" style="font-size:12.5px;margin-bottom:16px">Try clearing entity chips, search text or act/status filters.</div>
        <button type="button" class="btn sm" data-clear-f="all">Clear all filters</button>
      </div>
    </div>`;
  }

  const colgroup = `<colgroup>
    <col style="width:34px"><col style="width:58px"><col style="width:192px"><col>
    <col style="width:126px"><col style="width:142px"><col style="width:114px"><col style="width:138px">
    <col style="width:138px"><col style="width:76px"><col style="width:132px"><col style="width:76px">
  </colgroup>`;

  const thead = `<thead><tr>
    <th style="text-align:center;padding-left:0;padding-right:0"><input type="checkbox" class="sb-chk" id="sb-chk-all" title="Select all visible shots"></th>
    <th title="Shot number — click handle for menu, drag to reorder">#</th>
    <th><span class="sb-th-in">${icon('image', 13)} Picture</span></th>
    <th><span class="sb-th-in">${icon('type', 13)} Description</span></th>
    <th><span class="sb-th-in">${icon('frame', 13)} Shot size</span></th>
    <th><span class="sb-th-in">${icon('video', 13)} Camera</span></th>
    <th><span class="sb-th-in">${icon('sun', 13)} Lighting</span></th>
    <th><span class="sb-th-in">${speechSvg()} Dialogue</span></th>
    <th><span class="sb-th-in">${icon('audio', 13)} Sound</span></th>
    <th><span class="sb-th-in">${icon('clock', 13)} Length</span></th>
    <th><span class="sb-th-in">${icon('check', 13)} Status</span></th>
    <th><span class="sb-th-in">${icon('layers', 13)} Takes</span></th>
  </tr></thead>`;

  let rowsHtml = '';
  const orderedScList = isFilteringActive() ? scenes.filter(sc => visibleSceneIds.has(sc.id)) : scenes;
  orderedScList.forEach(sc => {
    const allScShots = shotsByScene.get(sc.id) || [];
    const shots = allScShots.filter(sv => passesFilters(sv, sc));
    if (!shots.length && isFilteringActive()) return;
    const scN = sceneNumOf(sc);
    const collapsed = collapsedScenes.has(sc.id);
    const nLabel = `${shots.length} shot${shots.length === 1 ? '' : 's'}`;
    rowsHtml += `<tr class="sb-scene-hdr" data-scene-hdr="${esc(sc.id)}">
      <td colspan="12" class="sb-scene-cell">
        <div class="sb-scene-hdr-inner">
          <div class="sb-scene-hdr-left" data-sc-toggle="${esc(sc.id)}" title="${collapsed ? 'Expand scene rows' : 'Collapse scene rows'}">
            <span class="sb-scene-chev ${collapsed ? 'closed' : ''}">${icon('chevD', 15)}</span>
            <span class="sb-scene-tag">SCENE ${esc(String(scN))}</span>
            <span class="sb-scene-heading">${esc(sc.heading || sc.location_name || 'Untitled scene')}</span>
            <button type="button" class="sb-scene-mini-btn sb-sc-link-btn" data-sc-story="${esc(sc.id)}" title="Open linked script scene in Story">Script</button>
            <button type="button" class="sb-scene-mini-btn sb-sc-link-btn" data-sc-canvas="${esc(sc.id)}" title="Open this scene on its Scene Canvas">Canvas</button>
          </div>
          <div class="sb-scene-hdr-right">
            <span class="sb-scene-count">${nLabel}</span>
            <button type="button" class="sb-scene-mini-btn" data-sc-plan="${esc(sc.id)}" title="Plan AI coverage shots for this scene">Plan shots</button>
            <button type="button" class="sb-scene-make-btn" data-sc-board="${esc(sc.id)}" title="Stage storyboard frames for this scene's shots">${icon('spark', 13)} Make storyboard</button>
            <button type="button" class="sb-scene-mini-btn" data-sc-menu="${esc(sc.id)}" title="Scene storyboard options" style="font-size:15px;padding:2px 8px">⋯</button>
          </div>
        </div>
      </td>
    </tr>`;
    if (collapsed) return;

    if (!shots.length) {
      rowsHtml += `<tr class="sb-shot-row"><td colspan="12" class="sb-cell sb-empty-scene-cell">No shots in this scene yet — use Plan shots above or + Add shot below.</td></tr>`;
    }

    shots.forEach(sv => {
      const idxInSc = allScShots.indexOf(sv);
      rowsHtml += shotRowHtml(sv, idxInSc, sc);
    });

    rowsHtml += `<tr class="sb-add-shot-row" data-drop-scene="${esc(sc.id)}">
      <td colspan="12" class="sb-add-shot-cell"><button type="button" class="sb-add-shot-btn" data-add-shot="${esc(sc.id)}">${icon('plus', 13)} Add shot</button></td>
    </tr>`;
  });

  return `<div class="sb-table-scroll" id="sb-table-scroll">
    <table class="sb-table sb-table-flick">${colgroup}${thead}<tbody>${rowsHtml}</tbody></table>
  </div>`;
}

function shotRowHtml(sv, idxInScene, sc) {
  const r = sv.row;
  const selected = S.sbSelected.has(r.id);
  const numLabel = shotNumLabel(sv, idxInScene, sc);
  const pic = mediaThumbForShot(sv);
  const picMode = S.picMode || 'frame';
  const vUrl = picMode === 'video' ? (sv.video_url || '') : '';
  const hasVideo = !!(sv.video_url || sv.video_asset || r.video_take_id || sv.video_duration_ms);
  const realDurMs = Number(sv.video_duration_ms || 0) > 0 ? Number(sv.video_duration_ms) : Number(r.duration_ms || 0);
  const realDurTxt = realDurMs > 0 ? (realDurMs / 1000).toFixed(1).replace(/\.0$/, '') + 's' : '';
  const durPill = picMode === 'video' && hasVideo ? (realDurTxt ? `▷ ${realDurTxt}` : '▷') : '';

  const camTxt = `${labelFrom(ANGLE_OPTS, r.angle) || r.angle || 'Eye Level'} · ${labelFrom(MOVE_OPTS, r.move_kind) || r.move_kind || 'Static'}`;
  const secVal = Number(r.duration_ms || 0) > 0 ? +(Number(r.duration_ms) / 1000).toFixed(2) : '';

  return `<tr class="sb-shot-row ${selected ? 'selected' : ''}" data-shot-row="${esc(r.id)}" data-scene-row="${esc(sc.id)}">
    <td class="sb-cell" style="text-align:center;padding-left:0;padding-right:0"><input type="checkbox" class="sb-chk sb-row-chk" data-sid="${esc(r.id)}" ${selected ? 'checked' : ''} title="Select shot"></td>
    <td class="sb-cell">
      <div class="sb-num-cell-wrap">
        <span class="sb-num-handle" draggable="true" data-num-handle="${esc(r.id)}" title="Shot ${esc(numLabel)} — click for menu, drag to reorder"><span style="font-size:11px;opacity:.45">⠿</span> ${esc(numLabel)}</span>
      </div>
    </td>
    <td class="sb-cell">
      <div class="sb-thumb-wrap">
        <div class="sb-thumb-box" data-preview-shot="${esc(r.id)}" title="Open Large Shot details">
          ${vUrl ? `<video class="sb-thumb-video" src="${esc(mediaUrl(vUrl))}"${sv.video_thumb || pic ? ` poster="${esc(mediaUrl(sv.video_thumb || pic))}"` : ''} muted playsinline preload="metadata"></video>` : (pic ? `<img src="${esc(pic)}" loading="lazy" alt="">` : `<div class="sb-thumb-empty">${icon('image', 22)}<span>${picMode === 'video' ? '+ Add video' : '+ Add frame'}</span></div>`)}
          ${durPill ? `<span class="sb-dur-pill">${esc(durPill)}</span>` : ''}
        </div>
        <div class="sb-thumb-actions">
          <button type="button" class="sb-takes-link" data-takes-shot="${esc(r.id)}" title="Open Takes tab">${sv.takes_count || 0} take${(sv.takes_count || 0) === 1 ? '' : 's'}</button>
          ${!pic ? `<button type="button" class="sb-row-mini-btn" data-quick-frame="${esc(r.id)}" title="Generate storyboard frame">Stage</button>` : `<span>${esc(labelFrom(SIZE_OPTS, r.size) || '')}</span>`}
        </div>
      </div>
    </td>
    <td class="sb-cell">
      <textarea class="sb-cell-ta sb-auto-ta" rows="2" data-shot="${esc(r.id)}" data-field="description" placeholder="Shot description…">${esc(r.description || '')}</textarea>
    </td>
    <td class="sb-cell">
      <select class="sb-sel-clean sb-inline-sel" data-shot="${esc(r.id)}" data-field="size" title="Shot size">
        ${SIZE_OPTS.map(o => `<option value="${esc(o[0])}" ${r.size === o[0] ? 'selected' : ''}>${esc(o[1])}</option>`).join('')}
      </select>
    </td>
    <td class="sb-cell">
      <button type="button" class="sb-pop-btn" data-cam-pop="${esc(r.id)}" title="Edit angle, camera movement and focal length">
        ${esc(camTxt)}<span class="sub">${r.focal_mm || 35}mm</span>
      </button>
    </td>
    <td class="sb-cell">
      <button type="button" class="sb-pop-btn" data-light-pop="${esc(r.id)}" title="Edit lighting kelvin &amp; key direction">
        ${lightCellInnerHtml(r)}
      </button>
    </td>
    <td class="sb-cell">
      <textarea class="sb-cell-ta" rows="2" data-shot="${esc(r.id)}" data-field="dialogue" placeholder="—">${esc(r.dialogue || '')}</textarea>
    </td>
    <td class="sb-cell">
      <div class="sb-sound-wrap">
        <input type="text" class="sb-cell-inp" data-shot="${esc(r.id)}" data-field="sound" value="${esc(r.sound || '')}" placeholder="—" title="${esc(r.sound || '')}">
        <button type="button" class="sb-sound-btn" data-sound-menu="${esc(r.id)}" title="Quick sound cue presets">${musicSvg()}</button>
      </div>
    </td>
    <td class="sb-cell">
      <div class="sb-len-wrap">
        <input type="number" class="sb-cell-inp" data-shot="${esc(r.id)}" data-field="duration_ms" step="0.5" min="0.5" value="${secVal}" title="Duration in seconds">
        <span class="sb-len-sfx">s</span>
      </div>
    </td>
    <td class="sb-cell">
      <div class="sb-status-cell" data-status-wrap="${esc(r.id)}">
        <span class="status-dot" style="background:${dotStyle(r.status)}"></span>
        <select class="sb-sel-clean sb-inline-sel" data-shot="${esc(r.id)}" data-field="status" title="Shot status">
          ${Object.entries(STATUS_META).map(([k, m]) => `<option value="${k}" ${r.status === k ? 'selected' : ''}>${esc(m.label)}</option>`).join('')}
        </select>
      </div>
    </td>
    <td class="sb-cell">
      <div style="display:flex;flex-direction:column;align-items:flex-start;gap:2px">
        <button type="button" class="sb-row-mini-btn" data-row-takes="${esc(r.id)}" title="Open takes in Large Shot" style="font-weight:600;color:#333">${sv.takes_count || 0}</button>
        <button type="button" class="sb-row-mini-btn" data-row-more="${esc(r.id)}" title="Shot actions menu" style="font-size:14px">⋯</button>
      </div>
    </td>
  </tr>`;
}

function emptyStateHtml(scenes) {
  const scCount = scenes.length;
  const scNoun = scCount === 1 ? '1 scene' : `${scCount} scenes`;
  const hasScript = scriptLineCount > 0 || sbMetaPid !== S.projectId;
  const sceneSelect = scenes.map(sc => `<option value="${esc(sc.id)}" ${sc.id === (S.activeSceneId || (scenes[0] && scenes[0].id)) ? 'selected' : ''}>Sc ${esc(String(sceneNumOf(sc)))} · ${esc((sc.heading || '').slice(0, 50))}</option>`).join('');

  if (scCount === 0 || (!hasScript && scriptLineCount === 0 && sbMetaPid === S.projectId)) {
    return `<div class="sb-empty-state">
      <p class="sb-empty-msg">${scCount === 0 ? 'Your project does not have any scenes yet.' : `Your script has ${scNoun}.`} Write or import a screenplay first — or let the Director agent draft an opening scene from your idea.</p>
      <div style="display:flex;gap:10px;justify-content:center;flex-wrap:wrap">
        <button type="button" class="sb-plan-my-btn" data-empty-act="write-story" style="min-width:0;font-size:13.5px;padding:10px 18px">Write in Story</button>
        <button type="button" class="btn" data-empty-act="import-script" style="padding:10px 18px;font-size:13.5px">Import script…</button>
        <button type="button" class="btn" data-empty-act="ask-agent" style="padding:10px 18px;font-size:13.5px">${icon('spark', 14)} Ask Director agent to write the script</button>
      </div>
      <div style="margin-top:24px">
        <button type="button" class="sb-by-hand-btn" data-empty-act="by-hand">or plan / add shots anyway</button>
      </div>
      <div class="sb-noscript-card">
        <div style="font-size:12.5px;color:#666;line-height:1.5">The planner needs a scene heading and a few action or dialogue lines to break coverage into shots.</div>
      </div>
    </div>`;
  }

  return `<div class="sb-empty-state">
    <p class="sb-empty-msg">Your script has ${scNoun}. Agent can<br>break it into shots for you to edit.</p>
    <button type="button" class="sb-plan-my-btn" id="sb-empty-plan-btn" data-empty-act="plan-my">Plan my shots</button>
    <button type="button" class="sb-by-hand-btn" data-empty-act="by-hand">or add shots by hand</button>
    <div class="muted" style="margin-top:28px;font-size:11.5px">
      ${scCount > 0 ? `<span>Manual shot goes to: <select class="sel" id="sb-empty-sc-sel" style="width:auto;display:inline-block;font-size:11px;padding:2px 6px">${sceneSelect}</select></span>` : ''}
      <button type="button" class="sb-scene-mini-btn" id="sb-empty-plan-opts" style="margin-left:8px">Plan options…</button>
    </div>
  </div>`;
}

function renderTableArea(opts = {}) {
  if (!activeSbRoot || !activeSbRoot.isConnected) return;
  const mount = activeSbRoot.querySelector('#sb-table-mount');
  if (!mount) return;
  const oldScroll = activeSbRoot.querySelector('#sb-table-scroll');
  const st = oldScroll ? oldScroll.scrollTop : 0;
  const sl = oldScroll ? oldScroll.scrollLeft : 0;

  mount.innerHTML = tableHtml();
  mount.querySelectorAll('.sb-auto-ta').forEach(ta => autoSizeTa(ta));

  if (opts.preserveScroll !== false && oldScroll) {
    const nScroll = activeSbRoot.querySelector('#sb-table-scroll');
    if (nScroll) { nScroll.scrollTop = st; nScroll.scrollLeft = sl; }
  }
  if (sbLastFocusShotId) {
    const target = activeSbRoot.querySelector(`textarea[data-shot="${CSS.escape(sbLastFocusShotId)}"][data-field="description"]`);
    sbLastFocusShotId = null;
    if (target) {
      setTimeout(() => {
        try { target.focus(); target.select(); target.scrollIntoView({ block: 'nearest' }); } catch {}
      }, 30);
    }
  }
  renderPagerArea();
  syncSelectAllCheckbox();
  renderBulkBar();
  renderFilterStrip();
}

function fmtNum(n) {
  return (Number(n) || 0).toLocaleString('en-US');
}

function pagerHtml() {
  const eps = sbEpisodes || [];
  const showEpSel = eps.length > 0 || sbProjectKind === 'series' || (S.bundle && S.bundle.project_kind === 'series');
  const from = sbTotalScenes > 0 ? (sbPageStartIndex || 0) + 1 : 0;
  const to = sbTotalScenes > 0 ? Math.min(sbTotalScenes, (sbPageStartIndex || 0) + (S.sbScenes || []).length) : 0;
  const rangeTxt = from > 0 ? `${fmtNum(from)}–${fmtNum(to)}` : '0';
  const epOpts = showEpSel ? `<label class="sb-pager-lbl">Episode
      <select class="sel sb-pager-sel" id="sb-ep-select">
        <option value="" ${!sbEpisodeId ? 'selected' : ''}>All episodes</option>
        ${eps.map(ep => `<option value="${esc(ep.id)}" ${sbEpisodeId === ep.id ? 'selected' : ''}>Ep ${esc(String(ep.episode_num))}${ep.title ? ': ' + esc(ep.title) : ''}</option>`).join('')}
      </select></label>` : '';
  const totalNote = sbAllSceneIndex.length > 50 || (sbAllSceneIndex.length > 0 && sbAllSceneIndex.length !== sbTotalScenes)
    ? `<span class="sb-pager-note">${fmtNum(sbAllSceneIndex.length)} scenes total</span>` : '';
  return `<div class="sb-pager-bar" id="sb-pager-bar">
    ${epOpts}
    <span class="sb-pager-info" id="sb-pager-label">Scenes ${rangeTxt} of ${fmtNum(sbTotalScenes)} · Page ${sbPage} of ${sbTotalPages}</span>
    ${totalNote}
    <button type="button" class="btn ghost sm" data-sb-page="prev" ${sbPage <= 1 ? 'disabled' : ''}>‹ Prev</button>
    <button type="button" class="btn ghost sm" data-sb-page="next" ${sbPage >= sbTotalPages ? 'disabled' : ''}>Next ›</button>
    <input type="number" class="inp sb-pager-num" id="sb-page-num" min="1" max="${sbTotalPages}" value="${sbPage}" title="Page number">
    <button type="button" class="btn ghost sm" id="sb-page-go">Go</button>
    <select class="sel sb-pager-sel" id="sb-page-size" title="Scenes per page">
      ${[10, 25, 50, 100].map(n => `<option value="${n}" ${sbPageSize === n ? 'selected' : ''}>${n} / page</option>`).join('')}
    </select>
    <button type="button" class="btn sm" data-sb-open-manager>Manage scenes</button>
  </div>`;
}

function renderPagerArea() {
  if (!activeSbRoot || !activeSbRoot.isConnected) return;
  const mount = activeSbRoot.querySelector('#sb-pager-mount');
  if (!mount) return;
  if (!sbLastPaged) {
    if (mount.innerHTML) mount.innerHTML = '';
    mount.style.display = 'none';
    sbPagerLastHtml = '';
    return;
  }
  mount.style.display = '';
  const html = pagerHtml();
  if (sbPagerLastHtml !== html) {
    mount.innerHTML = html;
    sbPagerLastHtml = html;
  }
}

async function goSbPage(targetPage) {
  const maxP = Math.max(1, sbTotalPages || 1);
  let next = parseInt(targetPage, 10);
  if (!Number.isFinite(next) || next < 1) next = 1;
  if (next > maxP) next = maxP;
  const pn = activeSbRoot && activeSbRoot.querySelector('#sb-page-num');
  if (pn && next === sbPage) pn.value = String(sbPage);
  if (next === sbPage) return;
  sbPage = next;
  try {
    await loadStoryboardData({ quiet: true });
    if (!activeSbRoot || !activeSbRoot.isConnected) return;
    renderTableArea({ preserveScroll: false });
  } catch (e) { toast(e.message || 'Could not load page', true); }
}

function renderFilterStrip() {
  if (!activeSbRoot) return;
  const el = activeSbRoot.querySelector('#sb-filter-strip');
  if (!el) return;
  const html = activeFilterStripHtml();
  el.innerHTML = html;
  el.style.display = html ? 'flex' : 'none';
  el.style.paddingBottom = html ? '10px' : '0';
}

function renderEntityBarsArea() {
  if (!activeSbRoot) return;
  const wrap = activeSbRoot.querySelector('#sb-ent-wrap');
  if (!wrap) return;
  wrap.innerHTML = renderEntityBarsHtml({
    filter: sbEntityFilter, collapsed: collapsedEntBars, castNames: projectCastNames,
  });
  bindEntityBars(wrap, {
    getFilter: () => sbEntityFilter,
    getCastNames: () => projectCastNames,
    onFilter: (f) => {
      sbEntityFilter = f;
      renderEntityBarsArea();
      renderTableArea({ force: true });
    },
    onToggleBar: (key) => {
      if (collapsedEntBars.has(key)) collapsedEntBars.delete(key); else collapsedEntBars.add(key);
      renderEntityBarsArea();
    },
    onEntitiesChanged: () => {
      renderEntityBarsArea();
      renderTableArea({ force: true });
    },
    onChanged: () => {
      renderEntityBarsArea();
      renderTableArea({ force: true });
    },
  });
}

function autoSizeTa(ta) {
  if (!ta) return;
  ta.style.height = 'auto';
  ta.style.height = Math.max(34, Math.min(190, ta.scrollHeight + 2)) + 'px';
}

function syncSelectAllCheckbox() {
  if (!activeSbRoot) return;
  const allBox = activeSbRoot.querySelector('#sb-chk-all');
  if (!allBox) return;
  const visIds = visibleShotIds();
  const selVis = visIds.filter(id => S.sbSelected.has(id)).length;
  allBox.checked = visIds.length > 0 && selVis === visIds.length;
  allBox.indeterminate = selVis > 0 && selVis < visIds.length;
}

function visibleShotIds() {
  const scMap = sceneMapById();
  return allShotsOrdered().filter(sv => passesFilters(sv, scMap[sv.row.scene_id])).map(sv => sv.row.id);
}

export async function renderStoryboardView(targetEl = null) {
  const isEl = targetEl && typeof targetEl.querySelector === 'function';
  standaloneMode = !isEl || targetEl === document.getElementById('view');
  const host = isEl ? targetEl : document.getElementById('view');
  if (!host) return;

  const viewEl = document.getElementById('view');
  if (viewEl && host !== viewEl) viewEl.classList.remove('flick-light', 'sb-page', 'sb-embedded');

  const storedEp = consumeStoredSbEpisodeFilter();
  if (storedEp !== null && storedEp !== sbEpisodeId) {
    sbEpisodeId = storedEp;
    sbPage = 1;
    S.sbLoadedOnce = false;
  }

  if (sbTimer) { clearInterval(sbTimer); sbTimer = null; }
  activeSbRoot = host;
  activeSbRoot.classList.add('flick-light', 'sb-page');
  activeSbRoot.classList.toggle('sb-embedded', !standaloneMode);
  activeSbRoot.dataset.sbMounted = '';
  bindRootDelegates(activeSbRoot);
  ensureViewObserver();

  const wantPaged = isSbPaged();
  const hasCache = !!(S.sbLoadedOnce && Array.isArray(S.sbShots) && (S.sbShots.length || S.sbScenes.length) && wantPaged === sbLastPaged);
  if (!hasCache) {
    activeSbRoot.innerHTML = `${standaloneMode ? toolbarHtml(0, 0) : ''}<div class="sb-empty-state"><span class="muted">Loading shot table…</span></div>`;
    try {
      await loadStoryboardData();
    } catch (e) {
      if (activeSbRoot === host && host.isConnected) host.innerHTML = `<div class="empty-state"><div class="empty-title">Failed to load storyboard</div><div class="muted">${esc(e.message)}</div></div>`;
      return;
    }
    if (activeSbRoot !== host || !host.isConnected) return;
  } else if (Date.now() - sbLastLoadAt > 4000) {
    loadStoryboardData({ quiet: true }).then(() => {
      if (activeSbRoot === host && host.isConnected) {
        safeBackgroundTableRender();
        renderEntityBarsArea();
      }
    }).catch(() => {});
  }

  drawShellAndTable(host);
  checkPendingSbJump();

  sbTimer = setInterval(async () => {
    if (!activeSbRoot || activeSbRoot !== host || !host.isConnected) {
      clearInterval(sbTimer); sbTimer = null;
      cleanupOrphanClasses();
      return;
    }
    if (standaloneMode && S.tab !== 'storyboard') {
      clearInterval(sbTimer); sbTimer = null;
      host.classList.remove('flick-light', 'sb-page', 'sb-embedded');
      return;
    }
    if (isLargeShotOpen() || document.hidden) return;
    const activeGens = (S.gens || []).some(g => ['queued', 'running', 'submitted'].includes(g.status));
    if (activeGens && Date.now() - sbLastLoadAt > 3500) {
      await loadStoryboardData({ quiet: true }).catch(() => {});
      safeBackgroundTableRender();
    }
  }, 3500);
}

function drawShellAndTable(host) {
  sbPagerLastHtml = '';
  host.innerHTML = `${toolbarHtml(null, 0)}
    <div class="sb-ent-wrap" id="sb-ent-wrap"></div>
    <div class="sb-filter-strip" id="sb-filter-strip" style="display:none"></div>
    <div id="sb-pager-mount" class="sb-pager-mount"></div>
    <div id="sb-table-mount" style="flex:1;min-height:0;display:flex;flex-direction:column"></div>
    <div id="sb-bulk-mount"></div>`;
  host.dataset.sbMounted = '1';
  host.querySelector('#sb-act-select') && (host.querySelector('#sb-act-select').value = sbActFilter || S.activeActFilter || '');
  renderEntityBarsArea();
  renderTableArea({ preserveScroll: false });
}

function ensureViewObserver() {
  if (viewObserver || typeof MutationObserver === 'undefined') return;
  const viewEl = document.getElementById('view');
  if (!viewEl) return;
  viewObserver = new MutationObserver(() => { cleanupOrphanClasses(); });
  viewObserver.observe(viewEl, { childList: true });
}

function cleanupOrphanClasses() {
  const viewEl = document.getElementById('view');
  if (!viewEl) return;
  const stillHere = viewEl.querySelector('#sb-table-mount');
  if (!stillHere) {
    viewEl.classList.remove('flick-light', 'sb-page', 'sb-embedded');
    if (sbTimer) { clearInterval(sbTimer); sbTimer = null; }
  }
}

/* ============================ Event delegation ============================ */

function bindRootDelegates(root) {
  if (sbBoundRoot === root) return;
  sbBoundRoot = root;
  root.onclick = onRootClick;
  root.onchange = onRootChange;
  root.oninput = onRootInput;
  root.onkeydown = onRootKeydown;
  root.onfocusout = onRootFocusOut;
  root.ondragstart = onRootDragStart;
  root.ondragover = onRootDragOver;
  root.ondragleave = onRootDragLeave;
  root.ondrop = onRootDrop;
  root.ondragend = onRootDragEnd;
}

function onRootClick(e) {
  if (!activeSbRoot || activeSbRoot !== e.currentTarget) return;
  const t = e.target;
  if (!t || !t.closest) return;

  const clearF = t.closest('[data-clear-f]');
  if (clearF) {
    clearFilterByKey(clearF.dataset.clearF);
    return;
  }

  const sw = t.closest('[data-sb-switch]');
  if (sw) {
    if (sw.dataset.sbSwitch === 'script') {
      if (window.__appActions && window.__appActions.switchTab) window.__appActions.switchTab('story');
    }
    return;
  }

  const picBtn = t.closest('[data-picmode]');
  if (picBtn) {
    S.picMode = picBtn.dataset.picmode;
    activeSbRoot.querySelectorAll('[data-picmode]').forEach(b => b.classList.toggle('active', b.dataset.picmode === S.picMode));
    renderTableArea({ force: true });
    return;
  }

  if (t.closest('[data-sb-open-manager]')) { openSceneManagerModal(); return; }
  const pgBtn = t.closest('[data-sb-page]');
  if (pgBtn) {
    if (!pgBtn.disabled) goSbPage(pgBtn.dataset.sbPage === 'prev' ? sbPage - 1 : sbPage + 1);
    return;
  }
  if (t.closest('#sb-page-go')) {
    const pn = activeSbRoot.querySelector('#sb-page-num');
    goSbPage(pn ? pn.value : sbPage);
    return;
  }

  if (t.closest('#sb-plan-top-btn')) { openPlanAllModal(); return; }
  if (t.closest('#sb-plan-scene-top-btn')) {
    const visScenes = orderedScenes().filter(sc => !S.activeActFilter || sc.act_id === S.activeActFilter);
    const sid = S.activeSceneId || (visScenes[0] && visScenes[0].id) || (orderedScenes()[0] && orderedScenes()[0].id) || '';
    openPlanModal(sid);
    return;
  }
  if (t.closest('#sb-export-top-btn')) { exportShotsCsv(visibleShotIds()); return; }
  if (t.closest('#sb-refresh-btn')) {
    const wasPaged = sbLastPaged;
    loadStoryboardData({ invalidateIndex: true }).then(() => {
      if (!activeSbRoot || !activeSbRoot.isConnected) return;
      if (wasPaged !== sbLastPaged) drawShellAndTable(activeSbRoot);
      else { renderEntityBarsArea(); renderTableArea({ force: true }); }
      toast('Storyboard refreshed');
    }).catch(err => toast(err.message, true));
    return;
  }

  const emptyBtn = t.closest('[data-empty-act]');
  if (emptyBtn) { handleEmptyAction(emptyBtn.dataset.emptyAct, emptyBtn); return; }
  if (t.closest('#sb-empty-plan-opts')) { openPlanAllModal({ mode: 'append', make_frames: false }); return; }

  // Scene header action buttons run BEFORE [data-sc-toggle] so clicks inside .sb-scene-hdr-left never collapse the scene.
  const scStory = t.closest('[data-sc-story]');
  if (scStory) {
    e.stopPropagation();
    e.preventDefault();
    openSceneInStory(scStory.dataset.scStory);
    return;
  }
  const scCanvasBtn = t.closest('[data-sc-canvas]');
  if (scCanvasBtn) {
    e.stopPropagation();
    e.preventDefault();
    openSceneInCanvas(scCanvasBtn.dataset.scCanvas);
    return;
  }
  const scPlan = t.closest('[data-sc-plan]');
  if (scPlan) { e.stopPropagation(); openPlanModal(scPlan.dataset.scPlan); return; }
  const scBoard = t.closest('[data-sc-board]');
  if (scBoard) {
    e.stopPropagation();
    makeSceneStoryboard(scBoard.dataset.scBoard);
    return;
  }
  const scMenu = t.closest('[data-sc-menu]');
  if (scMenu) {
    e.stopPropagation();
    openSceneMenu(e.clientX, e.clientY, scMenu.dataset.scMenu);
    return;
  }
  const scTog = t.closest('[data-sc-toggle]');
  if (scTog) {
    const sid = scTog.dataset.scToggle;
    if (collapsedScenes.has(sid)) collapsedScenes.delete(sid); else collapsedScenes.add(sid);
    renderTableArea();
    return;
  }
  const addBtn = t.closest('[data-add-shot]');
  if (addBtn) {
    const sid = addBtn.dataset.addShot;
    const list = shotsInScene(sid);
    const afterId = list.length ? list[list.length - 1].row.id : '';
    addShotToScene(sid, afterId, {}, true).catch(err => toast(err.message, true));
    return;
  }

  const prevBox = t.closest('[data-preview-shot]');
  if (prevBox) { openShotDetailsModal(prevBox.dataset.previewShot); return; }
  const takesLink = t.closest('[data-takes-shot]');
  if (takesLink) { openTakesModal(takesLink.dataset.takesShot); return; }
  const quickFrame = t.closest('[data-quick-frame]');
  if (quickFrame) {
    const id = quickFrame.dataset.quickFrame;
    const sv = (S.sbShots || []).find(x => x.row.id === id);
    if (sv) stageItemsModal([{ kind: 'frame', shot_id: id, scene_id: sv.row.scene_id }], 'Stage frame');
    return;
  }
  const rowTakes = t.closest('[data-row-takes]');
  if (rowTakes) { openTakesModal(rowTakes.dataset.rowTakes); return; }
  const moreBtn = t.closest('[data-row-more]') || t.closest('[data-num-handle]');
  if (moreBtn) {
    if (moreBtn.dataset.numHandle && Date.now() - lastDragEndAt < 280) return;
    const id = moreBtn.dataset.rowMore || moreBtn.dataset.numHandle;
    const sv = (S.sbShots || []).find(x => x.row.id === id);
    if (sv) openRowMenu(e.clientX, e.clientY, id, sv.row.scene_id);
    return;
  }

  const camBtn = t.closest('[data-cam-pop]');
  if (camBtn) { openCameraPopover(camBtn, camBtn.dataset.camPop); return; }
  const lightBtn = t.closest('[data-light-pop]');
  if (lightBtn) { openLightingPopover(lightBtn, lightBtn.dataset.lightPop); return; }
  const sndBtn = t.closest('[data-sound-menu]');
  if (sndBtn) { openSoundMenu(sndBtn, sndBtn.dataset.soundMenu); return; }

  const chk = t.closest('.sb-row-chk');
  if (chk) {
    handleRowCheckbox(chk, e.shiftKey);
  }
}

function clearFilterByKey(key) {
  if (key === 'all') {
    sbEntityFilter = null; sbSearch = ''; sbActFilter = ''; sbEpisodeId = '';
    S.charFilter = ''; S.locFilter = ''; S.statusFilter = ''; S.activeActFilter = '';
    clearTimeout(sbSearchTimer);
    const si = activeSbRoot && activeSbRoot.querySelector('#sb-search-inp');
    if (si) si.value = '';
    const asel = activeSbRoot && activeSbRoot.querySelector('#sb-act-select');
    if (asel) asel.value = '';
    const epSel = activeSbRoot && activeSbRoot.querySelector('#sb-ep-select');
    if (epSel) epSel.value = '';
  } else if (key === 'entity') sbEntityFilter = null;
  else if (key === 'ep') { sbEpisodeId = ''; const epSel = activeSbRoot && activeSbRoot.querySelector('#sb-ep-select'); if (epSel) epSel.value = ''; }
  else if (key === 'schar') S.charFilter = '';
  else if (key === 'sloc') S.locFilter = '';
  else if (key === 'status') S.statusFilter = '';
  else if (key === 'act') { sbActFilter = ''; S.activeActFilter = ''; const asel = activeSbRoot.querySelector('#sb-act-select'); if (asel) asel.value = ''; }
  if (sbLastPaged && key !== 'entity' && key !== 'schar' && key !== 'sloc') {
    sbPage = 1;
    loadStoryboardData({ quiet: true }).then(() => {
      if (!activeSbRoot || !activeSbRoot.isConnected) return;
      renderEntityBarsArea();
      renderTableArea();
    }).catch(err => toast(err.message, true));
    return;
  }
  renderEntityBarsArea();
  renderTableArea();
}

function onRootChange(e) {
  const t = e.target;
  if (!t || !activeSbRoot || !activeSbRoot.contains(t)) return;
  if (t.id === 'sb-chk-all') {
    const ids = visibleShotIds();
    if (t.checked) ids.forEach(id => S.sbSelected.add(id)); else ids.forEach(id => S.sbSelected.delete(id));
    activeSbRoot.querySelectorAll('.sb-row-chk').forEach(c => {
      c.checked = S.sbSelected.has(c.dataset.sid);
      const tr = c.closest('tr');
      if (tr) tr.classList.toggle('selected', c.checked);
    });
    renderBulkBar();
    return;
  }
  if (t.id === 'sb-act-select') {
    sbActFilter = t.value;
    if (sbLastPaged) {
      sbPage = 1;
      loadStoryboardData({ quiet: true }).then(() => {
        if (activeSbRoot && activeSbRoot.isConnected) renderTableArea({ preserveScroll: false });
      }).catch(err => toast(err.message, true));
    } else renderTableArea();
    return;
  }
  if (t.id === 'sb-ep-select') {
    sbEpisodeId = t.value;
    sbPage = 1;
    try { sessionStorage.removeItem('flick:sb-ep-filter'); } catch {}
    loadStoryboardData({ quiet: true }).then(() => {
      if (activeSbRoot && activeSbRoot.isConnected) renderTableArea({ preserveScroll: false });
    }).catch(err => toast(err.message, true));
    return;
  }
  if (t.id === 'sb-page-size') {
    const n = parseInt(t.value, 10);
    sbPageSize = [10, 25, 50, 100].includes(n) ? n : 25;
    sbPage = 1;
    loadStoryboardData({ quiet: true }).then(() => {
      if (activeSbRoot && activeSbRoot.isConnected) renderTableArea({ preserveScroll: false });
    }).catch(err => toast(err.message, true));
    return;
  }
  if (t.id === 'sb-empty-sc-sel') {
    S.activeSceneId = t.value;
    return;
  }
  if (t.id && t.id.startsWith('sb-bulk-')) {
    handleBulkControlChange(t);
    return;
  }
  const id = t.dataset.shot;
  const field = t.dataset.field;
  if (id && field) {
    if (field === 'duration_ms') {
      const sec = Math.max(0.5, parseFloat(t.value || '4') || 4);
      t.value = String(+(Math.round(sec * 1000) / 1000).toFixed(2));
      applyShotPatch(id, { duration_ms: Math.round(sec * 1000) }, false);
      return;
    }
    if (t.tagName === 'SELECT') {
      applyShotPatch(id, { [field]: t.value }, false, () => {
        if (field === 'status') {
          const wrap = t.closest('.sb-status-cell');
          const dot = wrap && wrap.querySelector('.status-dot');
          if (dot) dot.style.background = dotStyle(t.value);
        }
      });
      return;
    }
    if (t.dataset.field === 'sound') scheduleTextPatch(id, field, t.value, true);
  }
}

function onRootInput(e) {
  const t = e.target;
  if (!t || !activeSbRoot || !activeSbRoot.contains(t)) return;
  if (t.id === 'sb-search-inp') {
    sbSearch = t.value;
    if (sbLastPaged) {
      clearTimeout(sbSearchTimer);
      clearTimeout(t._sbDeb);
      t._sbDeb = setTimeout(() => {
        sbPage = 1;
        loadStoryboardData({ quiet: true }).then(() => {
          if (activeSbRoot && activeSbRoot.isConnected) renderTableArea({ preserveScroll: true });
        }).catch(err => toast(err.message, true));
      }, 250);
    } else {
      clearTimeout(t._sbDeb);
      t._sbDeb = setTimeout(() => { renderTableArea(); }, 140);
    }
    return;
  }
  if (t.classList.contains('sb-auto-ta')) autoSizeTa(t);
  const id = t.dataset.shot;
  const field = t.dataset.field;
  if (id && field && t.tagName === 'TEXTAREA') scheduleTextPatch(id, field, t.value, false);
}

function onRootKeydown(e) {
  const t = e.target;
  if (!t || !activeSbRoot || !activeSbRoot.contains(t)) return;
  if (t.id === 'sb-page-num' && e.key === 'Enter') {
    e.preventDefault();
    goSbPage(t.value);
    return;
  }
  if (t.dataset && t.dataset.field === 'sound' && e.key === 'Enter') {
    e.preventDefault();
    scheduleTextPatch(t.dataset.shot, 'sound', t.value, true);
    t.blur();
  }
}

function safeBackgroundTableRender() {
  if (!activeSbRoot || !activeSbRoot.isConnected) return;
  const ae = document.activeElement;
  if (ae && activeSbRoot.contains(ae) && ((ae.closest && ae.closest('tbody')) || ae.id === 'sb-page-num' || ae.id === 'sb-search-inp')) {
    sbDeferredRedraw = true;
    return;
  }
  renderTableArea({ force: true });
}

function onRootFocusOut(e) {
  if (!sbDeferredRedraw) return;
  const next = e.relatedTarget;
  if (next && activeSbRoot && activeSbRoot.contains(next) && next.closest && next.closest('tbody')) return;
  sbDeferredRedraw = false;
  setTimeout(() => { if (activeSbRoot && activeSbRoot.isConnected) renderTableArea({ force: true }); }, 80);
}

function handleRowCheckbox(chk, shiftKey) {
  const ids = visibleShotIds();
  const id = chk.dataset.sid;
  const idx = ids.indexOf(id);
  const targetChecked = chk.checked;
  if (shiftKey && lastChkIdx >= 0 && lastChkIdx < ids.length && idx >= 0) {
    const a = Math.min(lastChkIdx, idx), b = Math.max(lastChkIdx, idx);
    for (let i = a; i <= b; i++) {
      if (targetChecked) S.sbSelected.add(ids[i]); else S.sbSelected.delete(ids[i]);
    }
    activeSbRoot.querySelectorAll('.sb-row-chk').forEach(c => {
      const on = S.sbSelected.has(c.dataset.sid);
      c.checked = on;
      const tr = c.closest('tr');
      if (tr) tr.classList.toggle('selected', on);
    });
  } else {
    if (targetChecked) S.sbSelected.add(id); else S.sbSelected.delete(id);
    const tr = chk.closest('tr');
    if (tr) tr.classList.toggle('selected', targetChecked);
  }
  lastChkIdx = idx;
  syncSelectAllCheckbox();
  renderBulkBar();
}

/* ============================ Inline PATCH helpers ============================ */

async function applyShotPatch(shotId, patchBody, redraw = false, afterFn = null, forceFields = null) {
  try {
    const updated = await api(`/api/v1/shots/${shotId}`, 'PATCH', patchBody);
    const sv = (S.sbShots || []).find(x => x.row.id === shotId);
    if (sv && updated) {
      const oldRow = sv.row;
      if (updated.row) {
        Object.assign(sv, updated);
        sv.row = Object.assign({}, oldRow, updated.row);
      } else {
        sv.row = Object.assign({}, oldRow, updated);
      }
      if (forceFields) Object.assign(sv.row, forceFields);
    }
    if (afterFn) afterFn(updated);
    if (redraw) renderTableArea();
  } catch (e) {
    toast(e.message, true, 4500);
  }
}

function scheduleTextPatch(shotId, field, value, immediate) {
  const key = `${shotId}:${field}`;
  const cur = textPatchMap.get(key);
  if (cur && cur.timer) clearTimeout(cur.timer);
  const sv = (S.sbShots || []).find(x => x.row.id === shotId);
  const baseVal = lastSentText.has(key) ? lastSentText.get(key) : (sv && sv.row ? (sv.row[field] || '') : '');
  if (value === baseVal) {
    textPatchMap.delete(key);
    return;
  }
  const run = async () => {
    textPatchMap.delete(key);
    lastSentText.set(key, value);
    if (sv && sv.row) sv.row[field] = value;
    await applyShotPatch(shotId, { [field]: value }, false, null, { [field]: value });
  };
  if (immediate) {
    run().catch(() => {});
    return;
  }
  const timer = setTimeout(() => { run().catch(() => {}); }, 520);
  textPatchMap.set(key, { timer, value });
}

/* ============================ Camera / Lighting / Sound popovers ============================ */

function openCameraPopover(anchorEl, shotId) {
  const sv = (S.sbShots || []).find(x => x.row.id === shotId);
  if (!sv) return;
  const r = sv.row;
  const rowHtml = `<div class="sb-pop-card">
    <h4>Camera · ${esc(labelFrom(SIZE_OPTS, r.size) || r.size)}</h4>
    <label>Angle<select data-c-angle>${ANGLE_OPTS.map(o => `<option value="${esc(o[0])}" ${r.angle === o[0] ? 'selected' : ''}>${esc(o[1])}</option>`).join('')}</select></label>
    <label style="margin-top:6px">Movement<select data-c-move>${MOVE_OPTS.map(o => `<option value="${esc(o[0])}" ${r.move_kind === o[0] ? 'selected' : ''}>${esc(o[1])}</option>`).join('')}</select></label>
    <label style="margin-top:6px">Focal length (mm)<input type="number" data-c-focal value="${r.focal_mm || 35}" min="8" max="600" step="1"></label>
    <div class="sb-pop-chips">${[18, 24, 28, 35, 50, 85].map(f => `<button type="button" class="sb-pop-chip ${r.focal_mm === f ? 'active' : ''}" data-c-fchip="${f}">${f}mm</button>`).join('')}</div>
    <div class="sb-pop-foot"><button type="button" class="sb-pop-btn-dark" data-c-done>Done</button></div>
  </div>`;
  showExtMenu(anchorEl.getBoundingClientRect().left, anchorEl.getBoundingClientRect().bottom + 4, [
    { rowHtml, bind: (card) => {
      const refreshBtn = () => {
        if (!activeSbRoot) return;
        const btn = activeSbRoot.querySelector(`[data-cam-pop="${CSS.escape(shotId)}"]`);
        const svNow = (S.sbShots || []).find(x => x.row.id === shotId);
        if (btn && svNow) {
          btn.innerHTML = `${esc(labelFrom(ANGLE_OPTS, svNow.row.angle))} · ${esc(labelFrom(MOVE_OPTS, svNow.row.move_kind))}<span class="sub">${svNow.row.focal_mm || 35}mm</span>`;
        }
      };
      const patchField = (body) => {
        applyShotPatch(shotId, body, false).then(refreshBtn);
      };
      card.querySelector('[data-c-angle]').addEventListener('change', (e) => patchField({ angle: e.target.value }));
      card.querySelector('[data-c-move]').addEventListener('change', (e) => patchField({ move_kind: e.target.value }));
      const focInp = card.querySelector('[data-c-focal]');
      focInp.addEventListener('change', () => {
        const v = Math.max(8, Math.min(600, parseInt(focInp.value || '35', 10) || 35));
        focInp.value = String(v);
        card.querySelectorAll('[data-c-fchip]').forEach(c => c.classList.toggle('active', Number(c.dataset.cFchip) === v));
        patchField({ focal_mm: v });
      });
      card.querySelectorAll('[data-c-fchip]').forEach(chip => {
        chip.addEventListener('click', (e) => {
          e.stopPropagation();
          const v = Number(chip.dataset.cFchip);
          focInp.value = String(v);
          card.querySelectorAll('[data-c-fchip]').forEach(c => c.classList.toggle('active', c === chip));
          patchField({ focal_mm: v });
        });
      });
      card.querySelector('[data-c-done]').addEventListener('click', (e) => { e.stopPropagation(); closeExtMenus(); });
    } },
  ]);
}

function openLightingPopover(anchorEl, shotId) {
  const sv = (S.sbShots || []).find(x => x.row.id === shotId);
  if (!sv) return;
  const r = sv.row;
  const kelvinPresets = [[2700, '2700K warm tungsten'], [3200, '3200K tungsten'], [4300, '4300K neutral'], [5600, '5600K daylight'], [6500, '6500K overcast']];
  const dirPresets = ['front', 'side left', 'side right', 'back', 'top', 'practical'];
  const rowHtml = `<div class="sb-pop-card" style="min-width:284px">
    <h4>Lighting</h4>
    <label>Color temperature (K)<input type="number" data-l-kelvin value="${r.kelvin || ''}" placeholder="e.g. 5600" step="100" min="0" max="20000"></label>
    <div class="sb-pop-chips">${kelvinPresets.map(([k, lbl]) => `<button type="button" class="sb-pop-chip" data-l-kchip="${k}" title="${esc(lbl)}">${k}K</button>`).join('')}</div>
    <label>Key direction<input type="text" data-l-keydir value="${esc(r.key_dir || '')}" placeholder="e.g. camera left 45 degrees"></label>
    <div class="sb-pop-chips">${dirPresets.map(d => `<button type="button" class="sb-pop-chip" data-l-dchip="${esc(d)}">${esc(d)}</button>`).join('')}</div>
    <label>Light mood / contrast<input type="text" data-l-mood value="${esc(r.light_mood || '')}" placeholder="low-key / high-key"></label>
    <div class="sb-pop-foot"><button type="button" class="sb-pop-btn-light" data-l-clear>Clear</button><button type="button" class="sb-pop-btn-dark" data-l-done>Done</button></div>
  </div>`;
  showExtMenu(anchorEl.getBoundingClientRect().left, anchorEl.getBoundingClientRect().bottom + 4, [
    { rowHtml, bind: (card) => {
      const patchLight = (body) => {
        applyShotPatch(shotId, body, false).then(() => {
          if (!activeSbRoot) return;
          const svNow = (S.sbShots || []).find(x => x.row.id === shotId);
          const btn = activeSbRoot.querySelector(`[data-light-pop="${CSS.escape(shotId)}"]`);
          if (btn && svNow) btn.innerHTML = lightCellInnerHtml(svNow.row);
        });
      };
      const kel = card.querySelector('[data-l-kelvin]');
      const kd = card.querySelector('[data-l-keydir]');
      const mood = card.querySelector('[data-l-mood]');
      kel.addEventListener('change', () => patchLight({ kelvin: Math.max(0, parseInt(kel.value || '0', 10) || 0) }));
      kd.addEventListener('change', () => patchLight({ key_dir: kd.value.trim() }));
      mood.addEventListener('change', () => patchLight({ light_mood: mood.value.trim() }));
      card.querySelectorAll('[data-l-kchip]').forEach(b => b.addEventListener('click', (e) => {
        e.stopPropagation();
        kel.value = b.dataset.lKchip;
        patchLight({ kelvin: Number(b.dataset.lKchip) });
      }));
      card.querySelectorAll('[data-l-dchip]').forEach(b => b.addEventListener('click', (e) => {
        e.stopPropagation();
        kd.value = b.dataset.lDchip;
        patchLight({ key_dir: b.dataset.lDchip });
      }));
      card.querySelector('[data-l-clear]').addEventListener('click', (e) => {
        e.stopPropagation();
        kel.value = ''; kd.value = ''; mood.value = '';
        patchLight({ kelvin: 0, key_dir: '', light_mood: '' });
      });
      card.querySelector('[data-l-done]').addEventListener('click', (e) => { e.stopPropagation(); closeExtMenus(); });
    } },
  ]);
}

function openSoundMenu(anchorBtn, shotId) {
  const sv = (S.sbShots || []).find(x => x.row.id === shotId);
  if (!sv) return;
  const cues = ['Silence', 'Room tone', 'Wind', 'Footsteps', 'Rain', 'Score swell', 'Distant traffic', 'Door creak'];
  const items = cues.map(c => ({
    label: c, icon: 'audio',
    action: () => {
      const inp = activeSbRoot && activeSbRoot.querySelector(`input[data-shot="${CSS.escape(shotId)}"][data-field="sound"]`);
      if (inp) inp.value = c;
      scheduleTextPatch(shotId, 'sound', c, true);
    },
  }));
  items.push({ divider: true }, {
    label: 'Clear sound text', action: () => {
      const inp = activeSbRoot && activeSbRoot.querySelector(`input[data-shot="${CSS.escape(shotId)}"][data-field="sound"]`);
      if (inp) inp.value = '';
      scheduleTextPatch(shotId, 'sound', '', true);
    },
  });
  const r = anchorBtn.getBoundingClientRect();
  showExtMenu(r.right - 210, r.bottom + 4, items);
}

/* ============================ Drag & drop + shot CRUD ============================ */

function shotsInScene(sid) {
  return allShotsOrdered().filter(sv => sv.row.scene_id === sid);
}

function cleanDragIndicators() {
  if (!activeSbRoot) return;
  activeSbRoot.querySelectorAll('.drop-before, .drop-after, .sb-dragging').forEach(el => {
    el.classList.remove('drop-before', 'drop-after', 'sb-dragging');
  });
}

function onRootDragStart(e) {
  const h = e.target && e.target.closest ? e.target.closest('[data-num-handle]') : null;
  if (!h) return;
  dragShotId = h.dataset.numHandle;
  try {
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', dragShotId);
  } catch {}
  const tr = h.closest('tr');
  if (tr) setTimeout(() => tr.classList.add('sb-dragging'), 0);
}

function onRootDragOver(e) {
  if (!dragShotId) return;
  const t = e.target && e.target.closest ? e.target.closest('tr[data-shot-row], tr[data-drop-scene]') : null;
  if (!t) return;
  e.preventDefault();
  try { e.dataTransfer.dropEffect = 'move'; } catch {}
  activeSbRoot.querySelectorAll('.drop-before, .drop-after').forEach(el => el.classList.remove('drop-before', 'drop-after'));
  if (t.dataset.shotRow === dragShotId) return;
  if (t.classList.contains('sb-add-shot-row')) {
    t.classList.add('drop-before');
  } else {
    const rect = t.getBoundingClientRect();
    t.classList.add(e.clientY < rect.top + rect.height / 2 ? 'drop-before' : 'drop-after');
  }
}

function onRootDragLeave(e) {
  const t = e.target && e.target.closest ? e.target.closest('tr[data-shot-row], tr[data-drop-scene]') : null;
  if (t && (!e.relatedTarget || !t.contains(e.relatedTarget))) t.classList.remove('drop-before', 'drop-after');
}

async function onRootDrop(e) {
  if (!dragShotId) return;
  const t = e.target && e.target.closest ? e.target.closest('tr[data-shot-row], tr[data-drop-scene]') : null;
  if (!t) { cleanDragIndicators(); return; }
  e.preventDefault();
  e.stopPropagation();

  const draggedId = dragShotId;
  const draggedSv = (S.sbShots || []).find(x => x.row.id === draggedId);
  if (!draggedSv) { dragShotId = null; cleanDragIndicators(); return; }
  const srcScene = draggedSv.row.scene_id;
  const targetScene = t.dataset.shotRow ? t.dataset.sceneRow : t.dataset.dropScene;
  if (!targetScene) { dragShotId = null; cleanDragIndicators(); return; }

  let orderedIds = shotsInScene(targetScene).map(sv => sv.row.id).filter(id => id !== draggedId);
  let insertIdx = orderedIds.length;
  if (t.dataset.shotRow && t.dataset.shotRow !== draggedId) {
    const tid = t.dataset.shotRow;
    const baseIdx = orderedIds.indexOf(tid);
    if (baseIdx >= 0) {
      const rect = t.getBoundingClientRect();
      const after = e.clientY >= rect.top + rect.height / 2;
      insertIdx = baseIdx + (after ? 1 : 0);
    }
  }
  orderedIds.splice(insertIdx, 0, draggedId);

  dragShotId = null;
  lastDragEndAt = Date.now();
  cleanDragIndicators();
  try {
    if (srcScene !== targetScene) {
      const prevId = insertIdx > 0 ? orderedIds[insertIdx - 1] : '';
      await api('/api/v1/shots/move-to-scene', 'POST', { shot_ids: [draggedId], scene_id: targetScene, after_shot_id: prevId });
    }
    await api('/api/v1/shots/reorder', 'POST', { project_id: S.projectId, scene_id: targetScene, ordered_ids: orderedIds });
    await loadStoryboardData();
    renderTableArea();
    toast(srcScene !== targetScene ? 'Shot moved & ordered' : 'Shot order updated');
  } catch (err) {
    toast(err.message, true, 5000);
    loadStoryboardData().then(() => renderTableArea()).catch(() => {});
  }
}

function onRootDragEnd() {
  if (dragShotId) lastDragEndAt = Date.now();
  dragShotId = null;
  cleanDragIndicators();
}

async function addShotToScene(sceneId, afterShotId = '', overrides = {}, focusAfter = true) {
  if (!sceneId) { toast('No scene available — create a scene first', true); return null; }
  const body = Object.assign({
    description: 'New shot', purpose: 'coverage', size: 'medium', angle: 'eye_level',
    focal_mm: 35, move_kind: 'static', move_speed: 'slow', duration_ms: 4000, after_shot_id: afterShotId || '',
  }, overrides, { after_shot_id: afterShotId || '' });
  const res = await api(`/api/v1/scenes/${sceneId}/shots`, 'POST', body);
  collapsedScenes.delete(sceneId);
  await loadStoryboardData();
  const newRow = res && (res.row || res);
  const newId = newRow && newRow.id;
  if (focusAfter && newId) sbLastFocusShotId = newId;
  if (activeSbRoot && activeSbRoot.isConnected) renderTableArea();
  return res;
}

async function reorderWithinScene(sceneId, ids) {
  try {
    await api('/api/v1/shots/reorder', 'POST', { project_id: S.projectId, scene_id: sceneId, ordered_ids: ids });
    await loadStoryboardData();
    renderTableArea();
  } catch (e) { toast(e.message, true, 5000); }
}

async function moveShotIdsToScene(ids, targetSceneId) {
  try {
    await api('/api/v1/shots/move-to-scene', 'POST', { shot_ids: ids, scene_id: targetSceneId, after_shot_id: '' });
    ids.forEach(id => S.sbSelected.delete(id));
    await loadStoryboardData();
    renderTableArea({ force: true });
    toast(`${ids.length} shot${ids.length === 1 ? '' : 's'} moved`);
  } catch (e) { toast(e.message, true, 5000); }
}

async function deleteShotIds(ids, labelCount) {
  if (!ids.length) return;
  try {
    const res = await api('/api/v1/shots/delete', 'POST', { ids });
    const n = res && res.n !== undefined ? res.n : ids.length;
    ids.forEach(id => S.sbSelected.delete(id));
    await loadStoryboardData();
    renderTableArea({ force: true });
    toast(`${labelCount || n} shot${(labelCount || n) === 1 ? '' : 's'} deleted (Ctrl+Z to undo)`);
  } catch (e) { toast(e.message, true, 5000); }
}

async function makeSceneStoryboard(sid) {
  const list = shotsInScene(sid);
  if (!list.length) { toast('No shots in this scene yet — plan or add shots first', true); return; }
  const items = list.map(sv => ({ kind: 'frame', shot_id: sv.row.id, scene_id: sid, place_node: true }));
  const sc = orderedScenes().find(s => s.id === sid);
  await stageItemsModal(items, `Make storyboard — SC ${sc ? sceneNumOf(sc) : ''} frames`);
}

function openSceneMenu(x, y, sid) {
  showExtMenu(x, y, [
    { label: 'Plan shots with Director…', icon: 'spark', action: () => openPlanModal(sid) },
    { label: '+ Add shot', icon: 'plus', action: () => { const l = shotsInScene(sid); addShotToScene(sid, l.length ? l[l.length - 1].row.id : '', {}, true); } },
    { label: 'Make storyboard frames', icon: 'image', action: () => makeSceneStoryboard(sid) },
    { label: 'Open scene canvas', icon: 'canvas', action: () => { openSceneInCanvas(sid); } },
    { divider: true },
    { label: 'Expand all scenes', action: () => { collapsedScenes.clear(); renderTableArea(); } },
    { label: 'Collapse all scenes', action: () => { orderedScenes().forEach(s => collapsedScenes.add(s.id)); renderTableArea(); } },
  ]);
}

function openRowMenu(x, y, shotId, sceneId) {
  const list = shotsInScene(sceneId);
  const idx = list.findIndex(s => s.row.id === shotId);
  const sv = idx >= 0 ? list[idx] : (S.sbShots || []).find(x => x.row.id === shotId);
  if (!sv) return;
  const r = sv.row;
  const scenes = orderedScenes();

  const insertAbove = () => {
    const prevId = idx > 0 ? list[idx - 1].row.id : '';
    return addShotToScene(sceneId, prevId, {}, true).catch(e => toast(e.message, true));
  };
  const insertBelow = () => addShotToScene(sceneId, shotId, {}, true).catch(e => toast(e.message, true));
  const duplicate = () => addShotToScene(sceneId, shotId, {
    description: r.description || 'Shot copy', purpose: r.purpose || 'coverage', size: r.size || 'medium',
    angle: r.angle || 'eye_level', focal_mm: r.focal_mm || 35, move_kind: r.move_kind || 'static', duration_ms: r.duration_ms || 4000,
  }, false).then(() => toast('Shot duplicated')).catch(e => toast(e.message, true));

  const moveBy = async (delta) => {
    const ids = list.map(s => s.row.id);
    const j = idx + delta;
    if (j < 0 || j >= ids.length || idx < 0) return;
    const tmp = ids[idx]; ids[idx] = ids[j]; ids[j] = tmp;
    await reorderWithinScene(sceneId, ids);
  };

  const copyCam = () => {
    const cam = { size: r.size, angle: r.angle, move_kind: r.move_kind, focal_mm: r.focal_mm, kelvin: r.kelvin, key_dir: r.key_dir };
    sbCamClipboard = [cam];
    if (navigator.clipboard) navigator.clipboard.writeText(JSON.stringify(cam, null, 2)).catch(() => {});
    toast('Camera settings copied');
  };
  const pasteCam = async () => {
    if (!sbCamClipboard.length) return;
    const c = sbCamClipboard[0];
    const body = { shot_ids: [shotId], size: c.size, angle: c.angle, move_kind: c.move_kind, focal_mm: c.focal_mm, kelvin: c.kelvin };
    await api('/api/v1/shots/batch-patch', 'POST', body);
    await loadStoryboardData();
    renderTableArea();
    toast('Camera settings pasted');
  };

  showExtMenu(x, y, [
    { label: 'Open shot details', icon: 'frame', action: () => openShotDetailsModal(shotId) },
    { label: 'Open takes', icon: 'layers', action: () => openTakesModal(shotId) },
    { label: 'Open on canvas', icon: 'canvas', action: () => { openSceneInCanvas(sceneId || (sv.row && sv.row.scene_id) || '', shotId); } },
    { divider: true },
    { label: 'Insert shot above', icon: 'plus', action: insertAbove },
    { label: 'Insert shot below', icon: 'plus', action: insertBelow },
    { label: 'Move up', icon: 'chevD', disabled: idx <= 0, action: () => moveBy(-1) },
    { label: 'Move down', icon: 'chevD', disabled: idx < 0 || idx >= list.length - 1, action: () => moveBy(1) },
    { label: 'Duplicate shot', icon: 'studio', action: duplicate },
    { label: 'Move to scene…', icon: 'map', disabled: scenes.length <= 1, children: scenes.filter(s => s.id !== sceneId).map(s => ({
      label: `Sc ${sceneNumOf(s)} · ${(s.heading || '').slice(0, 32)}`,
      action: () => moveShotIdsToScene([shotId], s.id),
    })) },
    { divider: true },
    { label: 'Copy camera settings', icon: 'film', action: copyCam },
    { label: 'Paste camera settings', icon: 'film', disabled: !sbCamClipboard.length, action: () => pasteCam().catch(e => toast(e.message, true)) },
    { divider: true },
    { label: 'Stage storyboard frame', icon: 'image', action: () => stageItemsModal([{ kind: 'frame', shot_id: shotId, scene_id: sceneId }], 'Stage storyboard frame') },
    { label: 'Stage video', icon: 'video', action: () => stageItemsModal([{ kind: 'video', shot_id: shotId, scene_id: sceneId }], 'Stage shot video') },
    { label: 'Reset take selection to auto', icon: 'undo', action: async () => {
      try {
        await api(`/api/v1/shots/${shotId}/reset-selection`, 'POST');
        await loadStoryboardData();
        renderTableArea();
        toast('Take selection reset to newest finished takes');
      } catch (e) { toast(e.message, true, 4000); }
    } },
    { divider: true },
    { label: 'Delete shot', icon: 'x', danger: true, action: () => {
      if (!confirm('Delete this shot? Takes are unlinked (Ctrl+Z undo is available).')) return;
      deleteShotIds([shotId]);
    } },
  ]);
}

/* ============================ Bulk bar ============================ */

function renderBulkBar() {
  if (!activeSbRoot) return;
  const mount = activeSbRoot.querySelector('#sb-bulk-mount');
  if (!mount) return;
  const n = S.sbSelected.size;
  if (!n) { mount.innerHTML = ''; mount.style.display = 'none'; return; }
  mount.style.display = 'block';
  const scenes = orderedScenes();
  mount.innerHTML = `<div class="sb-bulk-bar" role="toolbar" aria-label="Bulk shot actions">
    <span class="sb-bulk-count">${n} selected</span>
    <button type="button" data-bulk="clear" title="Clear selection" style="padding:4px 8px">×</button>
    <span class="sb-bulk-sep"></span>
    <select id="sb-bulk-status" title="Set status for selected shots"><option value="">Status…</option>${Object.entries(STATUS_META).map(([k, m]) => `<option value="${k}">${esc(m.label)}</option>`).join('')}</select>
    <select id="sb-bulk-size" title="Set shot size for selected shots"><option value="">Shot size…</option>${SIZE_OPTS.map(o => `<option value="${esc(o[0])}">${esc(o[1])}</option>`).join('')}</select>
    <select id="sb-bulk-angle" title="Set camera angle"><option value="">Angle…</option>${ANGLE_OPTS.map(o => `<option value="${esc(o[0])}">${esc(o[1])}</option>`).join('')}</select>
    <select id="sb-bulk-move" title="Set camera movement"><option value="">Move…</option>${MOVE_OPTS.map(o => `<option value="${esc(o[0])}">${esc(o[1])}</option>`).join('')}</select>
    <span class="sb-bulk-sep"></span>
    <button type="button" data-bulk="stage-frames">Stage frames</button>
    <button type="button" data-bulk="stage-videos">Stage videos</button>
    <button type="button" data-bulk="copy-cam">Copy camera</button>
    <button type="button" data-bulk="paste-cam" ${sbCamClipboard.length ? '' : 'disabled'} title="Apply first copied camera settings to selected shots">Paste camera</button>
    <span class="sb-bulk-sep"></span>
    <select id="sb-bulk-move-scene" title="Move selected shots to another scene"><option value="">Move to scene…</option>${scenes.map(s => `<option value="${esc(s.id)}">Sc ${esc(String(sceneNumOf(s)))} · ${esc((s.heading || '').slice(0, 26))}</option>`).join('')}</select>
    <button type="button" data-bulk="export" title="Export selected shots to CSV">Export CSV</button>
    <button type="button" class="sb-bulk-danger" data-bulk="delete">Delete</button>
  </div>`;

  mount.querySelectorAll('[data-bulk]').forEach(b => {
    b.addEventListener('click', async () => {
      const act = b.dataset.bulk;
      const ids = Array.from(S.sbSelected);
      if (!ids.length && act !== 'clear') return;
      if (act === 'clear') { S.sbSelected.clear(); renderTableArea(); return; }
      if (act === 'stage-frames') {
        const items = ids.map(id => { const sv = (S.sbShots || []).find(x => x.row.id === id); return { kind: 'frame', shot_id: id, scene_id: sv ? sv.row.scene_id : '' }; });
        await stageItemsModal(items, `Stage storyboard frames (${ids.length} shots)`);
      } else if (act === 'stage-videos') {
        const items = ids.map(id => { const sv = (S.sbShots || []).find(x => x.row.id === id); return { kind: 'video', shot_id: id, scene_id: sv ? sv.row.scene_id : '' }; });
        await stageItemsModal(items, `Stage videos (${ids.length} shots)`);
      } else if (act === 'copy-cam') {
        const cams = ids.map(id => {
          const r = ((S.sbShots || []).find(x => x.row.id === id) || { row: {} }).row;
          return { shot_id: id, size: r.size, angle: r.angle, move_kind: r.move_kind, focal_mm: r.focal_mm, kelvin: r.kelvin, key_dir: r.key_dir };
        });
        sbCamClipboard = cams;
        if (navigator.clipboard) navigator.clipboard.writeText(JSON.stringify(cams, null, 2)).catch(() => {});
        toast(`Copied camera for ${ids.length} shots`);
        renderBulkBar();
      } else if (act === 'paste-cam') {
        if (!sbCamClipboard.length) return;
        const c = sbCamClipboard[0];
        try {
          await api('/api/v1/shots/batch-patch', 'POST', { shot_ids: ids, size: c.size, angle: c.angle, move_kind: c.move_kind, focal_mm: c.focal_mm, kelvin: c.kelvin });
          await loadStoryboardData();
          renderTableArea();
          toast(`Camera settings pasted to ${ids.length} shot(s) (Ctrl+Z to undo)`);
        } catch (e) { toast(e.message, true, 4500); }
      } else if (act === 'export') {
        exportShotsCsv(ids);
      } else if (act === 'delete') {
        if (!confirm(`Delete ${ids.length} selected shots? Undo is available via Ctrl+Z.`)) return;
        await deleteShotIds(ids, ids.length);
      }
    });
  });
}

async function handleBulkControlChange(sel) {
  const ids = Array.from(S.sbSelected);
  const v = sel.value;
  if (!ids.length || !v) return;
  sel.value = '';
  if (sel.id === 'sb-bulk-status') await bulkPatch(ids, { status: v });
  else if (sel.id === 'sb-bulk-size') await bulkPatch(ids, { size: v });
  else if (sel.id === 'sb-bulk-angle') await bulkPatch(ids, { angle: v });
  else if (sel.id === 'sb-bulk-move') await bulkPatch(ids, { move_kind: v });
  else if (sel.id === 'sb-bulk-move-scene') await moveShotIdsToScene(ids, v);
}

async function bulkPatch(ids, body) {
  if (!ids.length) return;
  try {
    await api('/api/v1/shots/batch-patch', 'POST', Object.assign({ shot_ids: ids }, body));
    await loadStoryboardData();
    renderTableArea();
    toast(`Updated ${ids.length} shot${ids.length === 1 ? '' : 's'} (Ctrl+Z to undo)`);
  } catch (e) { toast(e.message, true, 4500); }
}

function csvCell(v) {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

function exportShotsCsv(ids) {
  const idSet = ids ? new Set(ids) : null;
  const scMap = sceneMapById();
  const list = allShotsOrdered().filter(sv => (!idSet || idSet.has(sv.row.id)));
  if (!list.length) { toast('No shots to export'); return; }
  const head = ['scene_num', 'shot_number', 'description', 'size', 'angle', 'move_kind', 'focal_mm', 'kelvin', 'key_dir', 'dialogue', 'sound', 'duration_ms', 'status'];
  const lines = [head.join(',')];
  list.forEach(sv => {
    const r = sv.row;
    const sc = scMap[r.scene_id] || {};
    lines.push([
      sceneNumOf(sc), r.shot_number, r.description || '', r.size || '', r.angle || '', r.move_kind || '',
      r.focal_mm || 0, r.kelvin || 0, r.key_dir || '', r.dialogue || '', r.sound || '', r.duration_ms || 0, r.status || '',
    ].map(csvCell).join(','));
  });
  downloadTextFile('storyboard-shots.csv', '\ufeff' + lines.join('\n'), 'text/csv;charset=utf-8');
  toast(`Exported ${list.length} shots to CSV`);
}

/* ============================ Empty state & planning modals ============================ */

async function handleEmptyAction(act, btn) {
  if (act === 'write-story') {
    if (window.__appActions && window.__appActions.switchTab) window.__appActions.switchTab('story');
    return;
  }
  if (act === 'import-script') {
    const m = await import('./views_story.js').catch(() => null);
    if (m && m.openImportModal) m.openImportModal();
    return;
  }
  if (act === 'ask-agent') {
    if (window.__appActions && window.__appActions.switchTab) {
      await window.__appActions.switchTab('canvas');
      setTimeout(() => {
        const ta = document.getElementById('chat-textarea');
        if (ta) {
          ta.value = 'Help me write the opening scene of my film in screenplay format from my idea. ';
          ta.focus();
        }
      }, 250);
    }
    return;
  }
  if (act === 'by-hand') {
    const scenes = orderedScenes();
    const sel = activeSbRoot && activeSbRoot.querySelector('#sb-empty-sc-sel');
    const sid = (sel && sel.value) || S.activeSceneId || (scenes[0] && scenes[0].id);
    if (!sid) { toast('Create a scene in Story first to add a shot', true); return; }
    try {
      collapsedScenes.clear();
      await addShotToScene(sid, '', {}, true);
      toast('Added a shot — type its description below Picture');
    } catch (e) { toast(e.message, true, 5000); }
    return;
  }
  if (act === 'plan-my') {
    btn.disabled = true;
    btn.textContent = 'Planning shots…';
    try {
      const res = await api('/api/v1/storyboard/plan-all', 'POST', {
        project_id: S.projectId, mode: 'append', make_frames: false, density: 'standard',
      });
      toast(`Planned ${res.shots_created || 0} shots across ${res.scenes_planned || 0} scenes`);
      await loadStoryboardData();
      if (activeSbRoot && activeSbRoot.isConnected) {
        drawShellAndTable(activeSbRoot);
      }
      if (window.__appActions && window.__appActions.triggerPoll) window.__appActions.triggerPoll();
    } catch (e) {
      toast(e.message, true, 5000);
      btn.disabled = false;
      btn.textContent = 'Plan my shots';
    }
  }
}

export function openPlanModal(sid, onDone) {
  const scenes = orderedScenes();
  sid = sid || S.activeSceneId || (scenes[0] && scenes[0].id);
  if (!sid) { toast('No scene found — add a scene in Story first', true); return; }
  const sc = scenes.find(s => s.id === sid) || { heading: 'Scene', scene_num: '' };
  const existingCount = (S.sbShots || []).filter(sv => sv.row.scene_id === sid).length;

  openModal(`Plan shots — SC ${sceneNumOf(sc) || ''}`, `
    <div class="muted" style="font-size:12.5px;margin-bottom:12px">${esc(sc.heading || 'Scene')} · currently ${existingCount} shot(s)</div>
    <label class="field-label"><span>Coverage density</span></label>
    <div class="preset-chips" id="sb-plan-density">
      <button type="button" class="preset-chip" data-d="lean">Lean (essential)</button>
      <button type="button" class="preset-chip active" data-d="standard">Standard (film-literate)</button>
      <button type="button" class="preset-chip" data-d="rich">Rich (full coverage)</button>
    </div>
    <label class="field-label" style="margin-top:14px"><span>Shot table update</span></label>
    <select class="sel" id="sb-plan-mode" style="width:100%">
      <option value="append">Add to existing shots (append)</option>
      <option value="replace">Replace existing shots</option>
    </select>
    <div id="sb-plan-replace-warn" style="display:none;margin-top:9px;padding:9px 11px;border-radius:7px;background:#fff7ed;border:1px solid #fed7aa;color:#9a3412;font-size:12px;line-height:1.45">
      Replace existing ${existingCount} shots (undoable) — planned shots will atomically replace this scene's current shots. Press Ctrl+Z to undo.
    </div>
    <label style="display:flex;align-items:center;gap:8px;margin-top:14px;font-size:12.5px;color:#333;cursor:pointer">
      <input type="checkbox" class="sb-check" id="sb-plan-make-frames"> Also stage storyboard frames for the newly planned shots
    </label>
    <div class="muted" style="font-size:11.5px;margin-top:8px;line-height:1.5">The film-literate planner reads script beats, dialogue and action and lays out coverage with lens, angle, lighting and sound. Storyboard frames follow your approval policy.</div>
  `, `<button type="button" class="btn ghost" id="sb-plan-cancel">Cancel</button><button type="button" class="btn primary sb-btn-dark" id="sb-plan-go">Plan shots</button>`, 'wide light-modal sb-light-modal');

  const root = document.getElementById('modal-root');
  const scope = root.querySelector('.modal') || root;
  let density = 'standard';
  scope.querySelectorAll('#sb-plan-density .preset-chip').forEach(b => {
    b.addEventListener('click', () => {
      density = b.dataset.d;
      scope.querySelectorAll('#sb-plan-density .preset-chip').forEach(x => x.classList.toggle('active', x === b));
    });
  });
  scope.querySelector('#sb-plan-mode').addEventListener('change', (e) => {
    scope.querySelector('#sb-plan-replace-warn').style.display = e.target.value === 'replace' ? 'block' : 'none';
  });
  scope.querySelector('#sb-plan-cancel').onclick = closeModal;
  scope.querySelector('#sb-plan-go').onclick = async () => {
    const btn = scope.querySelector('#sb-plan-go');
    btn.disabled = true;
    btn.textContent = 'Planning…';
    const mode = scope.querySelector('#sb-plan-mode').value;
    const make_frames = scope.querySelector('#sb-plan-make-frames').checked;
    try {
      const res = await api(`/api/v1/scenes/${sid}/plan-shots`, 'POST', { density, mode, make_frames });
      closeModal();
      const nMade = (res.shots || []).length;
      const extraMsg = make_frames && !res.approval_id && res.enqueued ? ` · ${res.enqueued} frame job(s) queued` : '';
      toast(`Planned ${nMade} shot${nMade === 1 ? '' : 's'}${mode === 'replace' ? ' (replaced previous)' : ''}${extraMsg}`);
      await loadStoryboardData().catch(() => {});
      if (activeSbRoot && activeSbRoot.isConnected) renderTableArea({ force: true });
      if (onDone) { try { onDone(res); } catch {} }
      if (window.__appActions && window.__appActions.triggerPoll) window.__appActions.triggerPoll();
      if (res.approval_id) {
        const av = await api(`/api/v1/approvals/${res.approval_id}`);
        renderApprovalDecisionUI(av, `Approve storyboard frames — SC ${sceneNumOf(sc)}`);
      }
    } catch (e) {
      btn.disabled = false;
      btn.textContent = 'Plan shots';
      toast(e.message, true, 5500);
    }
  };
}

export function openPlanAllModal(preset = null) {
  const scenes = orderedScenes();
  const p = preset || {};
  const initMode = p.mode || 'append';
  const totalShots = (S.sbShots || []).length;

  openModal('Plan shots across script', `
    <div class="muted" style="font-size:12.5px;margin-bottom:12px">Breaks ${scenes.length} scene(s) into shot coverage using the film-literate planner.</div>
    <label class="field-label"><span>Coverage density</span></label>
    <div class="preset-chips" id="sb-pall-density">
      <button type="button" class="preset-chip" data-d="lean">Lean</button>
      <button type="button" class="preset-chip active" data-d="standard">Standard</button>
      <button type="button" class="preset-chip" data-d="rich">Rich</button>
    </div>
    <label class="field-label" style="margin-top:12px"><span>Mode</span></label>
    <select class="sel" id="sb-pall-mode" style="width:100%">
      <option value="append" ${initMode === 'append' ? 'selected' : ''}>Append to existing shots</option>
      <option value="replace" ${initMode === 'replace' ? 'selected' : ''}>Replace existing planned shots</option>
    </select>
    <div id="sb-pall-warn" style="display:${initMode === 'replace' ? 'block' : 'none'};margin-top:8px;padding:9px 11px;border-radius:7px;background:#fff7ed;border:1px solid #fed7aa;color:#9a3412;font-size:12px">
      Replaces current shots in scenes that get planned (undoable with Ctrl+Z). Existing total: ${totalShots} shots.
    </div>
    <label style="display:flex;align-items:center;gap:8px;margin-top:14px;font-size:12.5px;color:#333;cursor:pointer">
      <input type="checkbox" class="sb-check" id="sb-pall-frames" ${p.make_frames ? 'checked' : ''}> Also stage storyboard frames for newly planned shots
    </label>
  `, `<button type="button" class="btn ghost" id="sb-pall-cancel">Cancel</button><button type="button" class="btn primary sb-btn-dark" id="sb-pall-go">Plan all shots</button>`, 'wide light-modal sb-light-modal');

  const scope = document.getElementById('modal-root').querySelector('.modal');
  let density = 'standard';
  scope.querySelectorAll('#sb-pall-density .preset-chip').forEach(b => {
    b.addEventListener('click', () => {
      density = b.dataset.d;
      scope.querySelectorAll('#sb-pall-density .preset-chip').forEach(x => x.classList.toggle('active', x === b));
    });
  });
  scope.querySelector('#sb-pall-mode').addEventListener('change', (e) => {
    scope.querySelector('#sb-pall-warn').style.display = e.target.value === 'replace' ? 'block' : 'none';
  });
  scope.querySelector('#sb-pall-cancel').onclick = closeModal;
  scope.querySelector('#sb-pall-go').onclick = async () => {
    const btn = scope.querySelector('#sb-pall-go');
    btn.disabled = true; btn.textContent = 'Planning…';
    const mode = scope.querySelector('#sb-pall-mode').value;
    const make_frames = scope.querySelector('#sb-pall-frames').checked;
    try {
      const res = await api('/api/v1/storyboard/plan-all', 'POST', { project_id: S.projectId, mode, make_frames, density });
      closeModal();
      toast(`Planned ${res.shots_created || 0} shots across ${res.scenes_planned || 0} scenes${res.approval_id ? '' : make_frames ? ' — storyboard frame jobs handled by approval policy' : ''}`);
      await loadStoryboardData().catch(() => {});
      if (activeSbRoot && activeSbRoot.isConnected) renderTableArea({ force: true });
      if (window.__appActions && window.__appActions.triggerPoll) window.__appActions.triggerPoll();
      if (res.approval_id) {
        const av = await api(`/api/v1/approvals/${res.approval_id}`);
        renderApprovalDecisionUI(av, 'Approve planned storyboard frames');
      }
    } catch (e) {
      btn.disabled = false; btn.textContent = 'Plan all shots';
      toast(e.message, true, 5500);
    }
  };
}


/* ============================ Cross-view scene jump & episode filter ============================ */

function consumeStoredSbEpisodeFilter() {
  try {
    const v = sessionStorage.getItem('flick:sb-ep-filter');
    if (v !== null) { sessionStorage.removeItem('flick:sb-ep-filter'); return v; }
  } catch {}
  return null;
}

function checkPendingSbJump() {
  const pending = consumePendingJump('flick:sb-jump-pending');
  if (pending && pending.sceneId) handleSbJump(pending).catch(() => {});
}

async function applySbEpisodeFilter(epId) {
  try { sessionStorage.removeItem('flick:sb-ep-filter'); } catch {}
  const id = epId || '';
  const changed = sbEpisodeId !== id;
  sbEpisodeId = id;
  if (changed) sbPage = 1;
  if (!activeSbRoot || !activeSbRoot.isConnected) return;
  if (isSbPaged() || sbLastPaged) {
    if (changed || sbLastPaged !== isSbPaged()) await loadStoryboardData({ quiet: true }).catch(() => {});
  }
  renderEntityBarsArea();
  renderTableArea({ preserveScroll: false });
}

async function handleSbJump(detail) {
  const d = detail || {};
  const sceneId = d.sceneId ? String(d.sceneId) : '';
  const shotId = d.shotId ? String(d.shotId) : '';
  const ts = d.ts || '';
  if (!sceneId) return;
  const key = `${sceneId}:${shotId}:${ts}`;
  clearPendingJump('flick:sb-jump-pending', ts);
  if (key === lastSbJumpKey || key === sbJumpInFlightKey) return;
  sbJumpInFlightKey = key;
  try {
    if ((S.tab !== 'storyboard' || !activeSbRoot || !activeSbRoot.isConnected) && window.__appActions && window.__appActions.switchTab) {
      await window.__appActions.switchTab('storyboard');
    }
    if (!activeSbRoot || !activeSbRoot.isConnected) {
      const viewHost = document.getElementById('view');
      if (S.tab === 'storyboard' && viewHost) await renderStoryboardView(viewHost);
    }
    if (!activeSbRoot || !activeSbRoot.isConnected) return;

    if (S.projectId && (sbSceneIndexPid !== S.projectId || !sbAllSceneIndex.some(x => x.id === sceneId))) {
      await ensureSceneIndex(S.projectId, true).catch(() => {});
    }

    sbEpisodeId = '';
    sbActFilter = '';
    sbSearch = '';
    sbEntityFilter = null;
    S.statusFilter = '';
    S.activeActFilter = '';
    S.locFilter = '';
    clearTimeout(sbSearchTimer);

    const si = activeSbRoot.querySelector('#sb-search-inp');
    if (si) si.value = '';
    const asel = activeSbRoot.querySelector('#sb-act-select');
    if (asel) asel.value = '';
    const epSel = activeSbRoot.querySelector('#sb-ep-select');
    if (epSel) epSel.value = '';
    const scopeAct = document.getElementById('sc-act-filter');
    if (scopeAct) scopeAct.value = '';
    const scopeLoc = document.getElementById('sc-loc-filter');
    if (scopeLoc) scopeLoc.value = '';
    document.querySelectorAll('#scopebar [data-stf].active').forEach(b => b.classList.remove('active'));

    S.activeSceneId = sceneId;
    collapsedScenes.delete(sceneId);

    if (isSbPaged()) {
      const idx = sbAllSceneIndex.findIndex(x => x.id === sceneId);
      sbPage = Math.floor(Math.max(0, idx) / sbPageSize) + 1;
      await loadStoryboardData({ quiet: true });
      if (activeSbRoot && activeSbRoot.isConnected) drawShellAndTable(activeSbRoot);
    } else {
      sbLastPaged = false;
      if (!(S.sbScenes || []).some(s => s.id === sceneId)) await loadStoryboardData({ quiet: true });
      if (!activeSbRoot || !activeSbRoot.isConnected) return;
      renderEntityBarsArea();
      renderTableArea({ preserveScroll: true });
    }

    clearPendingJump('flick:sb-jump-pending', ts);
    const rootNow = activeSbRoot;
    setTimeout(() => {
      if (!rootNow || !rootNow.isConnected || rootNow !== activeSbRoot) return;
      let target = null;
      if (shotId) {
        const rows = Array.from(rootNow.querySelectorAll('tr.sb-shot-row[data-shot-row]'));
        target = rows.find(el => el.getAttribute('data-shot-row') === shotId || el.dataset.shotRow === shotId) || null;
      }
      if (!target) {
        const hdrs = Array.from(rootNow.querySelectorAll('tr.sb-scene-hdr[data-scene-hdr]'));
        target = hdrs.find(el => el.getAttribute('data-scene-hdr') === sceneId || el.dataset.sceneHdr === sceneId) || null;
      }
      if (target) {
        try { target.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch { try { target.scrollIntoView(); } catch {} }
        target.classList.remove('sb-flash-target');
        try { void target.offsetWidth; } catch {}
        target.classList.add('sb-flash-target');
        setTimeout(() => { try { target.classList.remove('sb-flash-target'); } catch {} }, 1800);
      }
    }, 80);
  } catch (e) {
    toast(e.message || 'Could not open scene in Storyboard', true);
  } finally {
    sbJumpInFlightKey = '';
    lastSbJumpKey = key;
    setTimeout(() => { if (lastSbJumpKey === key) lastSbJumpKey = ''; }, 1500);
  }
}

function bindSbGlobalListeners() {
  if (sbJumpBound || typeof window === 'undefined') return;
  sbJumpBound = true;
  window.addEventListener('flick:sb-jump', (e) => {
    const d = (e && e.detail) || {};
    if (d.sceneId) handleSbJump(d).catch(() => {});
  });
  window.addEventListener('flick:sb-episode-filter', (e) => {
    const epId = (e && e.detail && e.detail.episodeId !== undefined) ? e.detail.episodeId : '';
    applySbEpisodeFilter(epId).catch(() => {});
  });
  window.addEventListener('flick:sb-index-dirty', () => {
    sbSceneIndexDirty = true;
    sbEpisodesAt = 0;
    sbSceneIndexAt = 0;
  });
  window.__sbSetForcePaged = (v) => { sbForcePaged = !!v; };
}

bindSbGlobalListeners();

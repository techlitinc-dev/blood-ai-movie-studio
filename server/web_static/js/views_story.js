import { api, esc, icon, toast, openModal, closeModal, readFileAsB64, debounce, STATUS_META, labelFrom } from './api.js';
import { S } from './state.js';
import { showExtMenu, showAnchoredMenu, closeExtMenus, downloadUrl, downloadTextFile } from './ui_ext.js';
import {
  BLOCK_KINDS, BLOCK_DEFS, SLASH_ITEMS, LINE_LABELS, LINE_TYPE_MENU, LINE_TAB_ORDER, LINE_NEXT_KIND,
  linePlaceholder, defaultTableData, parseTableJson, tableJsonString, markdownTextToBlocks,
  matchMdShortcutPrefix, isSceneHeadingText, parseScreenplayPaste, findLineInData, nonSceneLines, computeNumberMarkers,
  rebuildLineLookupCache,
} from './story_blocks.js';
import { openImportModal as openStoryImportModal } from './story_import.js';
import {
  promptTextModal, openGlobalMemoryFallbackModal, openCharacterRenameModal, openCharacterMergeModal,
} from './story_dialogs.js';
import { openSceneInCanvas, openSceneInStoryboard, consumePendingJump, clearPendingJump } from './scene_links.js';
import { openStoryRefineDialog } from './story_refine_ui.js';

export function autoSize(ta) {
  if (!ta) return;
  ta.style.height = 'auto';
  const min = ta.classList.contains('st-h1') ? 40 : ta.classList.contains('st-h2') ? 34 : ta.classList.contains('st-h3') ? 30 : 28;
  ta.style.height = Math.max(min, ta.scrollHeight) + 'px';
}

const FS_GEOM_KEY = 'fsGeom';
const FONT_KEY = 'storyFont';
const FONT_MAP = {
  inter: { label: 'Inter', css: "Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif" },
  helvetica: { label: 'Helvetica Neue', css: "'Helvetica Neue', Helvetica, Arial, sans-serif" },
  arial: { label: 'Arial', css: "Arial, Helvetica, sans-serif" },
  courier: { label: 'Courier', css: "'Courier New', Courier, monospace" },
};

let docBundle = null;
let docBundlePid = '';
let docLoadSeq = 0;
let storyLoadSeq = 0;
let pageMode = 'script';
let allSceneIndex = [];
let allSceneIndexPid = '';
const sceneNumLabelMap = new Map();
const sceneGlobalIdxMap = new Map();
const sceneWindow = { startIndex: 0, limit: 40, totalScenes: 0 };
let storyEpisodeId = '';
let episodesInfo = { items: [], project_kind: 'feature', target_runtime_minutes: 120, total_runtime_minutes: 0 };
let episodesInfoPid = '';
let outlineSearchQuery = '';
let lastFocusLineId = '';
let lastFocusBlockId = '';
let lastFocusSceneId = '';
let lastFocusTarget = null;
const inFlightSaves = new Set();
let floatMode = 'script';
let fontPref = 'inter';
try { const f = localStorage.getItem(FONT_KEY); if (f && FONT_MAP[f]) fontPref = f; } catch { /* ignore */ }

const blockSaveTimers = new Map();
const blockDirty = new Map();
const lineSaveTimers = new Map();
const lineDirty = new Map();
const tableSaveTimers = new Map();
const pendingFocusByRoot = new WeakMap();

let slashState = null;
let slashMenuEl = null;
let outlineDrag = null;
let blockDragId = '';
let blockDragUntil = 0;
let outlineHoverTimer = null;
let outlinePinned = false;
let lastLocalEditTs = 0;
let memWarnedHigh = false;

try { if (!localStorage.getItem(FONT_KEY)) fontPref = 'inter'; } catch { /* ignore */ }

function markEdit() { lastLocalEditTs = Date.now(); }

function qByData(rootEl, selector, attr, val) {
  if (!rootEl) return null;
  const all = rootEl.querySelectorAll(selector);
  for (const el of all) { if (el.getAttribute(attr) === val) return el; }
  return null;
}

function lineDocMap() {
  const m = {};
  for (const ld of ((docBundle && docBundle.line_docs) || [])) m[ld.line_id] = ld.doc_id;
  return m;
}

function blocksSorted() {
  const arr = ((docBundle && docBundle.blocks) || []).slice();
  arr.sort((a, b) => (Number(a.ord) - Number(b.ord)) || String(a.id).localeCompare(String(b.id)));
  return arr;
}

function scriptDocs() {
  const docs = ((docBundle && docBundle.script_docs) || []).slice();
  docs.sort((a, b) => (Number(a.ord) - Number(b.ord)) || String(a.id).localeCompare(String(b.id)));
  if (!docs.length) docs.push({ id: '', title: 'Script', ord: 1000 });
  return docs;
}

async function loadStoryDoc(force = false) {
  const pid = S.projectId;
  if (!pid) return null;
  if (!force && docBundle && docBundlePid === pid) return docBundle;
  const seq = ++docLoadSeq;
  const r = await api(`/api/v1/projects/${pid}/story-doc`);
  if (seq === docLoadSeq || !docBundle || docBundlePid !== pid) {
    docBundle = {
      blocks: (r && r.blocks) || [],
      script_docs: (r && r.script_docs) || [],
      line_docs: (r && r.line_docs) || [],
      block_scenes: (r && r.block_scenes) || [],
    };
    docBundlePid = pid;
    S.storyDoc = docBundle;
  }
  return docBundle;
}

function trackInFlight(p) {
  if (!p || typeof p.then !== 'function') return p;
  inFlightSaves.add(p);
  p.finally(() => inFlightSaves.delete(p)).catch(() => {});
  return p;
}

async function flushAllDirtyStoryEdits() {
  const ae = document.activeElement;
  if (ae && typeof ae.blur === 'function' && (ae.closest('.story-root') || ae.closest('#floating-story'))) {
    try { ae.blur(); } catch { /* ignore */ }
  }
  const tasks = [];
  for (const id of Array.from(blockDirty.keys())) tasks.push(flushBlockSave(id));
  for (const id of Array.from(lineDirty.keys())) tasks.push(flushLineSave(id));
  for (const id of Array.from(sceneHeadingDirty.keys())) tasks.push(flushSceneHeading(id));
  for (const id of Array.from(boxTitleDirty.keys())) tasks.push(flushBoxTitle(id));
  if (tasks.length) await Promise.allSettled(tasks);
  if (inFlightSaves.size) await Promise.allSettled(Array.from(inFlightSaves));
}

function sortSceneIndexRows(list) {
  // Backend returns canonical film order (act ord, then scene ord); preserve it verbatim so window offsets match /script-window.
  return list;
}

function rebuildSceneNumMaps() {
  sceneNumLabelMap.clear();
  sceneGlobalIdxMap.clear();
  allSceneIndex.forEach((s, i) => {
    sceneNumLabelMap.set(s.id, String(i + 1));
    sceneGlobalIdxMap.set(s.id, i);
  });
}

async function fetchAllSceneIndex() {
  const pid = S.projectId;
  if (!pid) { allSceneIndex = []; rebuildSceneNumMaps(); return allSceneIndex; }
  const res = await api(`/api/v1/projects/${pid}/scenes/index`);
  const raw = Array.isArray(res) ? res : ((res && res.items) || []);
  const list = raw.map(x => (x && x.row) || x).filter(Boolean);
  sortSceneIndexRows(list);
  allSceneIndex = list;
  allSceneIndexPid = pid;
  S.storySceneIndex = allSceneIndex;
  rebuildSceneNumMaps();
  return allSceneIndex;
}

function sceneNumLabelOf(sid, fallbackIdx) {
  return sceneNumLabelMap.get(sid) || String(Number(fallbackIdx || 0) + 1);
}

function filteredSceneSequence(epId = storyEpisodeId, actId = S.activeActFilter) {
  return allSceneIndex.filter(s => (!epId || s.episode_id === epId) && (!actId || s.act_id === actId));
}

export async function loadStoryData(opts = {}) {
  const pid = S.projectId;
  if (!pid) { S.storyData = []; allSceneIndex = []; rebuildSceneNumMaps(); return []; }
  if (allSceneIndexPid !== pid) {
    allSceneIndexPid = pid;
    allSceneIndex = [];
    sceneWindow.startIndex = 0;
    sceneWindow.totalScenes = 0;
    storyEpisodeId = '';
  }
  if (opts.flushEdits) await flushAllDirtyStoryEdits();
  const seq = ++storyLoadSeq;
  const indexP = fetchAllSceneIndex().catch(() => allSceneIndex);
  const epP = api(`/api/v1/projects/${pid}/episodes`).then(r => ({
    items: (r && r.items) || [],
    project_kind: (r && r.project_kind) || 'feature',
    target_runtime_minutes: (r && r.target_runtime_minutes) || 120,
    total_runtime_minutes: (r && r.total_runtime_minutes) || 0,
  })).catch(() => episodesInfo);
  const [ , epInfo ] = await Promise.all([indexP, epP]);
  if (seq !== storyLoadSeq) return S.storyData || [];
  episodesInfo = epInfo;
  episodesInfoPid = pid;
  if (!storyEpisodeId || !episodesInfo.items.some(e => e.id === storyEpisodeId)) {
    if (storyEpisodeId && !episodesInfo.items.length && episodesInfo.project_kind !== 'series') storyEpisodeId = '';
  }

  const limit = Number(sceneWindow.limit) || 40;
  sceneWindow.limit = limit;
  let startIndex = Math.max(0, Number(sceneWindow.startIndex) || 0);
  const buildWinUrl = start => {
    const p = new URLSearchParams();
    p.set('start_index', String(start));
    p.set('limit', String(limit));
    if (storyEpisodeId) p.set('episode_id', storyEpisodeId);
    if (S.activeActFilter) p.set('act_id', S.activeActFilter);
    return `/api/v1/projects/${pid}/script-window?${p.toString()}`;
  };
  let res = await api(buildWinUrl(startIndex));
  if (seq !== storyLoadSeq) return S.storyData || [];
  let totalScenes = Number(res && res.total_scenes != null ? res.total_scenes : 0) || 0;
  const gotCount = (res && Array.isArray(res.scenes)) ? res.scenes.length : 0;
  if (totalScenes > 0 && (startIndex >= totalScenes || (gotCount === 0 && startIndex > 0))) {
    startIndex = Math.floor((totalScenes - 1) / limit) * limit;
    res = await api(buildWinUrl(startIndex));
    if (seq !== storyLoadSeq) return S.storyData || [];
    totalScenes = Number(res && res.total_scenes != null ? res.total_scenes : 0) || 0;
  } else if (totalScenes === 0) {
    startIndex = 0;
  }
  sceneWindow.startIndex = Number(res && res.start_index != null ? res.start_index : startIndex) || 0;
  if (totalScenes > 0 && sceneWindow.startIndex >= totalScenes) sceneWindow.startIndex = startIndex;
  sceneWindow.totalScenes = totalScenes;

  const scenesArr = (res && Array.isArray(res.scenes)) ? res.scenes : [];
  const linesArr = (res && Array.isArray(res.lines)) ? res.lines : [];
  const linesByScene = new Map();
  for (const ln of linesArr) {
    if (!ln || !ln.scene_id) continue;
    if (!linesByScene.has(ln.scene_id)) linesByScene.set(ln.scene_id, []);
    linesByScene.get(ln.scene_id).push(ln);
  }
  const canvasByScene = new Map();
  for (const cl of ((res && res.canvas_links) || [])) {
    if (cl && cl.scene_id) canvasByScene.set(cl.scene_id, cl.canvas_id || '');
  }
  let entries = scenesArr.map(sc => ({
    scene: sc,
    lines: linesByScene.get(sc.id) || [],
    shots: [],
    canvas_id: canvasByScene.get(sc.id) || '',
  }));
  if (S.statusFilter) entries = entries.filter(e => e.scene && e.scene.status === S.statusFilter);
  S.storyData = entries;
  rebuildLineLookupCache(S.storyData);
  for (const d of entries) {
    const tile = (S.sceneTiles || []).find(t => ((t.row || t).id) === d.scene.id);
    if (tile && tile.row) tile.row = d.scene;
  }
  if (!docBundle || docBundlePid !== pid) {
    try { await loadStoryDoc(); } catch (e) { console.error('story-doc load failed', e); }
  }
  return S.storyData;
}

function isTextInput(el) {
  if (!el) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
}

function rootHasFocusedInput(rootEl) {
  if (!rootEl) return false;
  const a = document.activeElement;
  return !!(a && rootEl.contains(a) && isTextInput(a) && a.type !== 'checkbox' && a.type !== 'button');
}

function dispatchCanvasRefresh() {
  window.dispatchEvent(new CustomEvent('flick:refresh-canvas'));
}

function dispatchStoryRefreshEvent() {
  window.dispatchEvent(new CustomEvent('flick:refresh-story'));
}

export async function openImportModal(opts = {}) {
  const o = (opts && typeof opts === 'object') ? opts : {};
  openStoryImportModal({
    ...o,
    onImported: o.onImported || (async () => {
      try {
        if (window.__appActions && window.__appActions.refreshBundle) await window.__appActions.refreshBundle();
      } catch (e) { console.error(e); }
      await Promise.allSettled([loadStoryData(), loadStoryDoc(true)]);
      renderOpenStorySurfaces({ force: false });
      dispatchCanvasRefresh();
    }),
  });
}

async function afterScreenplayStructureChange(msg, focusSpec = null, originRoot = null) {
  try {
    if (window.__appActions && window.__appActions.refreshBundle) await window.__appActions.refreshBundle();
  } catch (e) { console.error(e); }
  await Promise.allSettled([loadStoryData(), loadStoryDoc(true)]);
  renderOpenStorySurfaces({ force: true, originRoot, focusSpec });
  dispatchCanvasRefresh();
  if (msg) toast(msg);
}

function scheduleRefreshBundleSoft() {
  clearTimeout(scheduleRefreshBundleSoft._t);
  scheduleRefreshBundleSoft._t = setTimeout(() => {
    try { if (window.__appActions && window.__appActions.refreshBundle) window.__appActions.refreshBundle().catch(() => {}); } catch { /* ignore */ }
  }, 900);
}

// ---------------- HTML builders ----------------

function slidersSvg() {
  return `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><line x1="4" y1="7" x2="20" y2="7"/><circle cx="9" cy="7" r="2.3" fill="#fff"/><line x1="4" y1="17" x2="20" y2="17"/><circle cx="15" cy="17" r="2.3" fill="#fff"/></svg>`;
}

function modeSwitchHtml(activeMode) {
  return `<div class="st-mode-switch">
    <button type="button" class="st-mode-tab ${activeMode === 'script' ? 'active' : ''}" data-mode="script">Script</button>
    <button type="button" class="st-mode-tab ${activeMode === 'storyboard' ? 'active' : ''}" data-mode="storyboard">Storyboard</button>
  </div>`;
}

function memoryCardHtml() {
  const p = (S.bundle && S.bundle.project) || {};
  const val = p.memory_text || '';
  return `<div class="st-mem-card" data-mem-card>
    <div class="st-mem-head">
      <span class="st-mem-title">${icon('spark', 13)} Project memory</span>
      <span class="st-mem-status" data-mem-status>Saved</span>
      <span class="st-mem-count" data-mem-count>${val.length.toLocaleString()} / 16,000</span>
    </div>
    <textarea class="st-mem-ta" rows="3" maxlength="16000" data-mem-ta placeholder="Standing rules for style, characters, props and sound — read by the Director agent…">${esc(val)}</textarea>
    <div class="st-mem-foot">
      <button type="button" class="st-link-btn" data-mem-global>Agent memory for all projects</button>
      <span class="st-mem-hint">Applied on every agent turn</span>
    </div>
  </div>`;
}

function premiseHtml() {
  const p = (S.bundle && S.bundle.project) || {};
  return `<div class="st-premise-wrap">
    <input type="text" class="st-logline" data-logline value="${esc(p.logline || '')}" maxlength="500" placeholder="Logline / premise — one sentence…">
  </div>`;
}

function blockShellOpen(b, innerHtml, extraClass = '') {
  return `<div class="st-blk st-bk-${esc(b.kind)} ${extraClass}" data-blk="${esc(b.id)}" data-blk-kind="${esc(b.kind)}" data-anchor-id="blk:${esc(b.id)}">
    <div class="st-blk-gutter" contenteditable="false">
      <button type="button" class="st-g-btn" data-blk-add="${esc(b.id)}" title="Add block below">${icon('plus', 12)}</button>
      <button type="button" class="st-g-btn st-g-grip" draggable="true" data-blk-grip="${esc(b.id)}" title="Drag to reorder · click for menu">⠿</button>
    </div>
    ${innerHtml}
  </div>`;
}

function blockHtml(b, num, instKey) {
  const lvl = Math.max(0, Math.min(4, Number(b.level) || 0));
  const indent = (b.kind === 'bullet' || b.kind === 'numbered') ? lvl * 22 : 0;
  if (b.kind === 'divider') {
    return blockShellOpen(b, `<div class="st-div-box" tabindex="0" data-blk-div="${esc(b.id)}"><hr class="st-div-hr"></div>`);
  }
  if (b.kind === 'project_memory') {
    return blockShellOpen(b, memoryCardHtml(), 'st-bk-memwrap');
  }
  if (b.kind === 'table') {
    return blockShellOpen(b, tableHtml(b), 'st-bk-tablewrap');
  }
  const kind = BLOCK_DEFS[b.kind] ? b.kind : 'paragraph';
  const cls = { heading1: 'st-h1', heading2: 'st-h2', heading3: 'st-h3' }[kind] || '';
  const ta = `<textarea rows="1" class="st-blk-ta ${cls}" data-blk-ta="${esc(b.id)}" data-kind="${kind}" placeholder="${esc((BLOCK_DEFS[kind] || BLOCK_DEFS.paragraph).placeholder)}">${esc(b.text || '')}</textarea>`;
  let content = ta;
  if (kind === 'bullet' || kind === 'numbered') {
    content = `<div class="st-list-wrap" style="padding-left:${indent}px"><span class="st-list-mark">${kind === 'bullet' ? '•' : `${num || 1}.`}</span><div style="flex:1;min-width:0">${ta}</div></div>`;
  }
  if (kind === 'note') content = `<div class="st-note-box"><div class="st-note-tag">Note</div>${ta}</div>`;
  return blockShellOpen(b, content);
}

function tableHtml(b) {
  const t = parseTableJson(b);
  const rowsHtml = t.rows.map((row, ri) => {
    const isH = t.header && ri === 0;
    return `<tr class="${isH ? 'st-tr-hdr' : ''}" data-trow="${ri}">
      <td class="st-td-gutter">
        <button type="button" class="st-row-plus" data-tbl-rowadd="${ri}" data-tbl-id="${esc(b.id)}" title="Insert row below">+</button>
        <button type="button" class="st-row-menu" data-tbl-rowmenu="${ri}" data-tbl-id="${esc(b.id)}" title="Row options">⠿</button>
      </td>
      ${row.map((cell, ci) => `<td class="st-td"><input type="text" class="st-tbl-inp ${isH ? 'st-tbl-th-inp' : ''}" data-tcell="${esc(b.id)}" data-r="${ri}" data-c="${ci}" value="${esc(cell)}" placeholder="${isH ? `Header ${ci + 1}` : ''}"></td>`).join('')}
    </tr>`;
  }).join('');
  return `<div class="st-tbl-wrap" data-tbl="${esc(b.id)}">
    <div class="st-tbl-bar">
      <label class="st-tbl-hcheck"><input type="checkbox" data-tbl-header="${esc(b.id)}" ${t.header ? 'checked' : ''}> Header row</label>
      <button type="button" class="st-tbl-tool" data-tbl-act="add-row" data-tbl-id="${esc(b.id)}">+ Add row</button>
      <button type="button" class="st-tbl-tool" data-tbl-act="add-col" data-tbl-id="${esc(b.id)}">+ Add column</button>
      <span style="flex:1"></span>
      <button type="button" class="st-tbl-tool st-danger-quiet" data-tbl-act="del-table" data-tbl-id="${esc(b.id)}">Delete table</button>
    </div>
    <div class="st-tbl-flex">
      <div class="st-tbl-scroll"><table class="st-tbl"><tbody>${rowsHtml}</tbody></table></div>
      <button type="button" class="st-tbl-colstrip" data-tbl-act="add-col" data-tbl-id="${esc(b.id)}" title="Add column">+</button>
    </div>
  </div>`;
}

let renderedNoteSceneIds = new Set();

function blockSceneLinkMaps() {
  const links = (docBundle && docBundle.block_scenes) || [];
  const byBlock = new Map();
  const byScene = new Map();
  for (const lk of links) {
    if (!lk || !lk.block_id || !lk.scene_id) continue;
    byBlock.set(lk.block_id, lk.scene_id);
    if (!byScene.has(lk.scene_id)) byScene.set(lk.scene_id, []);
    byScene.get(lk.scene_id).push(lk.block_id);
  }
  return { byBlock, byScene };
}

function linkedSceneNotesHtml(entry, instKey) {
  const sid = entry.scene.id;
  if (renderedNoteSceneIds.has(sid)) return '';
  renderedNoteSceneIds.add(sid);
  const { byScene } = blockSceneLinkMaps();
  const ids = byScene.get(sid) || [];
  if (!ids.length) return '';
  const allBlocks = blocksSorted();
  const byId = new Map(allBlocks.map(b => [b.id, b]));
  const notes = ids.map(id => byId.get(id)).filter(Boolean);
  if (!notes.length) return '';
  const nums = computeNumberMarkers(allBlocks);
  return `<div class="st-sc-notes" data-sc-notes="${esc(sid)}">
    <div class="st-sc-notes-head"><span>Scene notes</span><span class="st-sc-notes-hint">Linked to scene ${esc(sceneNumLabelMap.get(sid) || '')}</span></div>
    ${notes.map(b => `<div class="st-sc-note-item" data-sc-note-item="${esc(b.id)}">
      <div class="st-sc-note-tools"><button type="button" class="st-sc-note-unlink" data-blk-unlink-sc="${esc(b.id)}" title="Detach note from this scene">Unlink</button></div>
      ${blockHtml(b, nums[b.id], instKey)}
    </div>`).join('')}
  </div>`;
}

function sceneInBoxHtml(entry, boxLines, numLabel, docId, instKey = 'full') {
  const sc = entry.scene;
  const sid = sc.id;
  const linesHtml = boxLines.map(ln => lineRowHtml(ln)).join('');
  return `<div class="st-scene" data-scene-block="${esc(sid)}" data-sc-anchor="${esc(sid)}">
    <div class="st-scene-head" data-anchor-id="scene:${esc(sid)}">
      <span class="st-sc-num" title="Scene ${esc(numLabel)}">${esc(numLabel)}</span>
      <input type="text" class="st-sc-heading" data-sc-heading="${esc(sid)}" value="${esc(sc.heading || '')}" placeholder="INT. LOCATION - DAY" spellcheck="false">
      <span class="st-sc-quick-group">
        <button type="button" class="st-sc-quick st-sc-ai" data-sc-refine="${esc(sid)}" title="Refine this scene with AI">AI</button>
        <button type="button" class="st-sc-quick" data-sc-jump-board="${esc(sid)}" title="Open in Storyboard">Board</button>
        <button type="button" class="st-sc-quick" data-sc-jump-canvas="${esc(sid)}" title="Open on Scene Canvas">Canvas</button>
        <button type="button" class="st-sc-quick" data-sc-note="${esc(sid)}" title="Attach a note to this scene">Note</button>
      </span>
      <button type="button" class="st-sc-menu" data-exm-anchor="1" data-sc-menu="${esc(sid)}" title="Scene options">⋯</button>
    </div>
    <div class="st-lines">${linesHtml}</div>
    <div class="st-sc-foot">
      <button type="button" class="st-quiet-act" data-sc-addline="${esc(sid)}" data-doc-id="${esc(docId || '')}" data-add-kind="action">${icon('plus', 11)} Line</button>
      <button type="button" class="st-quiet-act" data-sc-addline="${esc(sid)}" data-doc-id="${esc(docId || '')}" data-add-kind="character">+ Character</button>
      <button type="button" class="st-quiet-act" data-sc-open="${esc(sid)}">Open canvas ↗</button>
    </div>
    ${linkedSceneNotesHtml(entry, instKey)}
  </div>`;
}

function scriptSectionHtml(doc, docIndex, data, instKey) {
  const map = lineDocMap();
  const docId = doc.id || '';
  const sceneBlocks = [];
  (data || []).forEach((entry, idx) => {
    const allNs = nonSceneLines(entry);
    const inBox = allNs.filter(l => {
      const m = map[l.id] || '';
      if (docIndex === 0) return !m || (docId && m === docId);
      return docId && m === docId;
    });
    if (inBox.length > 0 || (allNs.length === 0 && docIndex === 0)) {
      sceneBlocks.push(sceneInBoxHtml(entry, inBox, sceneNumLabelOf(entry.scene.id, idx), docId, instKey));
    }
  });
  const bodyInner = sceneBlocks.length ? sceneBlocks.join('') : `
    <div class="st-box-empty">
      <div class="st-box-empty-txt">${docIndex === 0 ? 'No scenes in the script yet. Start with an INT./EXT. scene heading or import a screenplay.' : 'No lines in this script box yet. Lines added here stay in this box.'}</div>
      <button type="button" class="st-btn st-btn-dark st-btn-sm" data-sc-newbox="${esc(docId)}" data-doc-idx="${docIndex}">${icon('plus', 13)} New scene in ${esc(doc.title || 'Script')}</button>
    </div>`;
  return `<div class="st-script-sec" data-script-sec="${esc(docId)}" data-doc-idx="${docIndex}">
    <div class="st-box-head">
      <input type="text" class="st-box-title" data-box-title="${esc(docId)}" value="${esc(doc.title || 'Script')}" placeholder="Script" maxlength="120" ${docId ? '' : 'disabled'} title="Script box name — click to rename">
      <div class="st-box-tools">
        <button type="button" class="st-box-tool" data-box-act="upload" title="Import screenplay from file">Upload</button>
        <button type="button" class="st-box-tool" data-exm-anchor="1" data-box-act="download" title="Download screenplay">Download ▾</button>
        <button type="button" class="st-box-tool st-box-dots" data-exm-anchor="1" data-box-act="menu" data-doc-id="${esc(docId)}" data-doc-idx="${docIndex}" title="Script box menu">⋯</button>
        ${docIndex === 0 ? `<button type="button" class="st-box-tool st-box-plus" data-box-act="addbox" title="Add script box">+</button>` : ''}
      </div>
    </div>
    <div class="st-script-box">
      ${bodyInner}
      ${sceneBlocks.length ? `<div class="st-box-bottom"><button type="button" class="st-quiet-act" data-sc-newbox="${esc(docId)}" data-doc-idx="${docIndex}">${icon('plus', 11)} Add scene</button></div>` : ''}
    </div>`;
}

function extraScriptAnchorHtml(b) {
  return blockShellOpen(b, `<div class="st-extra-anchor">
    <span class="st-extra-lbl">Script anchor</span>
    <input type="text" class="st-extra-inp" data-blk-ta="${esc(b.id)}" data-kind="script" value="${esc(b.text || 'Script')}" placeholder="Script section name">
    <button type="button" class="st-box-tool" data-box-act="addbox">+ New script box</button>
  </div>`, 'st-bk-anchor');
}

function scriptBoxStackHtml(data, instKey) {
  const docs = scriptDocs();
  let html = premiseHtml();
  html += docs.map((d, i) => scriptSectionHtml(d, i, data, instKey)).join('');
  return html;
}

function documentHtml(instKey) {
  renderedNoteSceneIds = new Set();
  const blocks = blocksSorted();
  const nums = computeNumberMarkers(blocks);
  const data = S.storyData || [];
  const { byBlock } = blockSceneLinkMaps();
  const windowSceneIds = new Set(data.map(e => e.scene && e.scene.id).filter(Boolean));
  const hasScriptBlock = blocks.some(b => b.kind === 'script');
  const hasMemBlock = blocks.some(b => b.kind === 'project_memory');
  let html = '';
  if (!hasMemBlock) html += memoryCardHtml();
  let si = 0;
  for (const b of blocks) {
    const lsid = byBlock.get(b.id);
    if (lsid && windowSceneIds.has(lsid)) continue;
    if (b.kind === 'script') {
      if (si === 0) html += scriptBoxStackHtml(data, instKey);
      else html += extraScriptAnchorHtml(b);
      si++;
    } else {
      html += blockHtml(b, nums[b.id], instKey);
    }
  }
  if (!hasScriptBlock) html += `<div class="st-noanchor-hint">Script anchor block was removed — screenplay still shown below. Undo to restore the block.</div>` + scriptBoxStackHtml(data, instKey);
  const offWinLinked = blocks.filter(b => {
    const lsid = byBlock.get(b.id);
    return lsid && !windowSceneIds.has(lsid);
  });
  if (offWinLinked.length) {
    html += `<div class="st-offwin-notes"><div class="st-sc-notes-head"><span>Notes linked to scenes outside this window</span></div>
      ${offWinLinked.map(b => {
        const sid = byBlock.get(b.id);
        const sn = sceneNumLabelMap.get(sid) || '?';
        return `<div class="st-sc-note-item" data-offwin-note="${esc(b.id)}">
          <div class="st-sc-note-chipbar">
            <span class="st-sc-link-chip">Scene ${esc(sn)}</span>
            <button type="button" class="st-sc-note-jump" data-blk-jump-sc="${esc(sid)}">Open scene</button>
            <button type="button" class="st-sc-note-unlink" data-blk-unlink-sc="${esc(b.id)}">Unlink</button>
          </div>
          ${blockHtml(b, nums[b.id], instKey)}
        </div>`;
      }).join('')}
    </div>`;
  }
  html += `<div class="st-doc-tail">
    <button type="button" class="st-quiet-act" data-tail-add="paragraph">${icon('plus', 11)} Add block at end</button>
  </div>`;
  return html;
}

function lineRowHtml(ln) {
  const kind = LINE_LABELS[ln.kind] ? ln.kind : 'action';
  const label = LINE_LABELS[ln.kind] || ln.kind || 'Action';
  const audioBtn = ln.audio_path
    ? `<button type="button" class="st-line-mini" data-play-audio="${esc(ln.audio_path)}" title="Play recorded audio">${icon('play', 11)}</button>`
    : '';
  return `<div class="st-line st-lk-${esc(kind)}" data-line-id="${esc(ln.id)}" data-kind="${esc(ln.kind || kind)}" data-scene-id="${esc(ln.scene_id)}">
    <div class="st-line-side">
      <button type="button" class="st-line-chip" data-line-chip="${esc(ln.id)}" data-exm-anchor="1" title="Line type — click to change">${esc(label)}</button>
    </div>
    <div class="st-line-main">
      <textarea rows="1" class="st-line-ta" data-line-ta="${esc(ln.id)}" data-kind="${esc(kind)}" placeholder="${esc(linePlaceholder(kind))}" spellcheck="true">${esc(ln.text || '')}</textarea>
      <div class="st-line-hints" data-line-hints="${esc(ln.id)}"></div>
    </div>
    <div class="st-line-right">${audioBtn}</div>
  </div>`;
}

function outlineItems() {
  const items = [];
  const blocks = blocksSorted();
  const data = S.storyData || [];
  const seenScenes = new Set();
  const pushScenes = () => {
    data.forEach((entry, idx) => {
      const sid = entry.scene.id;
      if (seenScenes.has(sid)) return;
      seenScenes.add(sid);
      items.push({ type: 'scene', id: sid, label: entry.scene.heading || 'Scene', num: sceneNumLabelOf(sid, idx), level: 1, anchorId: `scene:${sid}` });
    });
  };
  const hasScript = blocks.some(b => b.kind === 'script');
  for (const b of blocks) {
    if (b.kind === 'script') {
      pushScenes();
    } else if ((b.kind === 'heading1' || b.kind === 'heading2' || b.kind === 'heading3') && (b.text || '').trim()) {
      items.push({ type: 'block', id: b.id, label: b.text.trim(), num: '', level: Number(b.kind.slice(-1)) || 1, anchorId: `blk:${b.id}` });
    }
  }
  if (!hasScript || !seenScenes.size) pushScenes();
  return items;
}

function railTicksHtml() {
  const items = outlineItems();
  if (!items.length) return `<div class="st-rail-empty"></div>`;
  return items.map(it => `<button type="button" class="st-rail-tick t-${it.type} lvl-${it.level}" data-rail-anchor="${esc(it.anchorId)}" title="${esc(it.label)}"></button>`).join('');
}

function matchingSceneIndexEntries(query, limitN = 80) {
  const q = String(query || '').trim().toLowerCase();
  const out = [];
  for (let i = 0; i < allSceneIndex.length; i++) {
    const s = allSceneIndex[i];
    const numStr = String(i + 1);
    if (!q
      || numStr.includes(q)
      || String(s.scene_num || '') === q
      || String(s.heading || '').toLowerCase().includes(q)
      || String(s.location_name || '').toLowerCase().includes(q)
      || String(s.synopsis || '').toLowerCase().includes(q)) {
      out.push({ item: s, globalNum: numStr });
      if (out.length >= limitN) break;
    }
  }
  return out;
}

function flyoutRowsHtml(query) {
  const q = String(query || '').trim();
  if (q) {
    const matches = matchingSceneIndexEntries(q, 80);
    if (!matches.length) return `<div class="st-ol-empty">No scenes match “${esc(q)}”.</div>`;
    return matches.map(({ item, globalNum }) => `<div class="st-ol-row ol-scene st-ol-srch-row" data-ol-search-sc="${esc(item.id)}" title="${esc((item.heading || '') + (item.location_name ? ' · ' + item.location_name : '') + (item.synopsis ? '\n' + item.synopsis : ''))}">
      <span class="st-ol-num">#${esc(globalNum)}</span>
      <span class="st-ol-text">${esc(item.heading || 'Untitled scene')}</span>
      <span class="st-ol-status">${esc(item.status || '')}</span>
    </div>`).join('');
  }
  const items = outlineItems();
  if (!items.length) return `<div class="st-ol-empty">No headings or scenes in this window.</div>`;
  return items.map(it => `<div class="st-ol-row ${it.active ? 'active' : ''} ol-${it.type} lvl-${it.level}" draggable="true" data-ol-type="${it.type}" data-ol-id="${esc(it.id)}" data-ol-anchor="${esc(it.anchorId)}" title="${esc(it.label)}">
    <span class="st-ol-dash">—</span>
    <span class="st-ol-num">${esc(it.num || '')}</span>
    <span class="st-ol-text">${esc(it.label)}</span>
    <span class="st-ol-grip">⠿</span>
  </div>`).join('');
}

function flyoutHtml() {
  return `<div class="st-ol-card-head"><span>Outline</span><span class="st-ol-hint">${outlineSearchQuery.trim() ? 'Search results' : 'Window scenes · drag to reorder'}</span><button type="button" class="st-ol-pin ${outlinePinned ? 'active' : ''}" data-ol-pin="1" title="Pin outline open">${outlinePinned ? 'Pinned' : 'Pin'}</button></div>
    <div class="st-ol-search-wrap"><input type="text" class="st-ol-search" data-ol-search placeholder="Jump to any scene (1–1000)…" value="${esc(outlineSearchQuery)}" autocomplete="off" spellcheck="false"></div>
    <div class="st-ol-list" data-ol-list>${flyoutRowsHtml(outlineSearchQuery)}</div>`;
}

function projectKindLabel() {
  const fresh = episodesInfoPid === S.projectId;
  const k = (fresh && episodesInfo.project_kind) || (S.bundle && S.bundle.project_kind) || 'feature';
  return k === 'series' ? 'series' : 'feature';
}

function episodeSelectHtml() {
  const fresh = episodesInfoPid === S.projectId;
  const items = (fresh && episodesInfo.items) ? episodesInfo.items : [];
  const isSeries = projectKindLabel() === 'series';
  if (!isSeries && !items.length) return '';
  const cur = storyEpisodeId || '';
  const opts = [`<option value="" ${cur ? '' : 'selected'}>All episodes</option>`]
    .concat(items.map(e => `<option value="${esc(e.id)}" ${cur === e.id ? 'selected' : ''}>Ep ${esc(e.episode_num)} · ${esc(e.title || 'Untitled')}</option>`));
  return `<select class="st-top-btn st-ep-select" data-story-ep-sel title="Filter Story script window by episode">${opts.join('')}</select>`;
}

function windowBarHtml() {
  const total = Number(sceneWindow.totalScenes) || 0;
  const start = Number(sceneWindow.startIndex) || 0;
  const end = total > 0 ? Math.min(total, start + sceneWindow.limit) : 0;
  const first = total > 0 ? start + 1 : 0;
  const prevDis = start <= 0 ? 'disabled' : '';
  const nextDis = start + sceneWindow.limit >= total ? 'disabled' : '';
  return `<div class="st-window-bar" data-window-bar>
    <div class="st-win-pager">
      <span class="st-win-label" data-win-label>Scenes ${first}–${end} of ${total}</span>
      <button type="button" class="st-top-btn st-win-btn" data-tact="win-prev" ${prevDis}>‹ Prev</button>
      <button type="button" class="st-top-btn st-win-btn" data-tact="win-next" ${nextDis}>Next ›</button>
      <select class="st-top-btn st-win-size-sel" data-story-win-size title="Scenes per window">${[20, 40, 80].map(n => `<option value="${n}" ${sceneWindow.limit === n ? 'selected' : ''}>${n} scenes</option>`).join('')}</select>
      <button type="button" class="st-top-btn st-win-jump-btn" data-tact="win-jump" title="Jump to scene by number or heading text">Jump to scene</button>
      ${storyEpisodeId ? `<span class="st-win-ep-chip">Episode filter <button type="button" class="st-win-ep-x" data-tact="win-clear-ep" title="Clear episode filter">×</button></span>` : ''}
    </div>
  </div>`;
}

function refreshWindowBar(root) {
  if (!root) return;
  const bar = root.querySelector('[data-window-bar]');
  if (bar) bar.outerHTML = windowBarHtml();
}

// ---------------- Surfaces & mounting ----------------

function sizeAllTextareas(scopeEl) {
  scopeEl.querySelectorAll('textarea').forEach(autoSize);
}

export async function renderStoryView() {
  const host = document.getElementById('view');
  if (!host) return;
  if (!S.bundle || !S.projectId) {
    host.innerHTML = `<div class="flick-light story-root" style="flex:1;min-height:0;overflow-y:auto;position:relative"><div class="st-loading">Open a project to edit its Story.</div></div>`;
    return;
  }
  outlinePinned = false;
  outlineSearchQuery = '';
  closeSlashMenu();
  if (!S.storyData) await loadStoryData().catch(e => toast(e.message, true));
  try { await loadStoryDoc(true); } catch (e) { toast(e.message, true); }
  const kindLabel = projectKindLabel() === 'series' ? 'Series' : 'Feature';
  host.innerHTML = `<div class="flick-light story-root st-font-${fontPref}" id="story-layout" data-inst="full" style="flex:1;min-height:0;overflow-y:auto;position:relative">
    <div class="st-topbar">
      ${modeSwitchHtml(pageMode)}
      <div class="st-top-actions">
        ${episodeSelectHtml()}
        <button type="button" class="st-top-btn" data-tact="refine-ai" title="Refine story with AI agent and craft skills">✨ <span>Refine</span></button>
        <button type="button" class="st-top-btn" data-tact="skills" title="Assign craft skills for AI story refinement">Skills</button>
        <button type="button" class="st-top-btn" data-tact="format" title="Project format (Feature / Series) and episodes">${kindLabel}</button>
        <button type="button" class="st-top-btn" data-tact="scene-manager" title="Open Scene Manager">Scenes</button>
        <button type="button" class="st-top-btn" data-tact="add-scene" title="Add a new scene">${icon('plus', 14)}<span>Add scene</span></button>
        <button type="button" class="st-top-btn ${document.body.classList.contains('focus-mode') ? 'active' : ''}" data-tact="focus" title="Focus mode — Esc to exit">${icon('frame', 14)}<span>Focus mode</span></button>
        <button type="button" class="st-top-btn" data-tact="float" title="Open floating Story panel">${icon('panel', 14)}<span>Open floating panel</span></button>
        <button type="button" class="st-top-btn st-doc-menu-btn" data-exm-anchor="1" data-tact="docmenu" title="Document menu" aria-label="Document menu">${slidersSvg()}</button>
      </div>
    </div>
    <button type="button" class="st-exit-focus" data-tact="focus">Exit focus · Esc</button>
    <div class="st-main-area" data-main-area></div>
  </div>`;
  const root = host.querySelector('.story-root');
  bindFullInstanceEvents(root);
  await renderFullMainArea(root);
  recoverPendingStoryJump();
}

async function renderFullMainArea(root) {
  const area = root.querySelector('[data-main-area]');
  if (!area) return;
  const seq = (root._sbSeq = (root._sbSeq || 0) + 1);
  if (pageMode === 'storyboard') {
    area.innerHTML = `<div id="story-sb-embed" class="story-sb-embed" data-sb-mount></div>`;
    await renderEmbeddedStoryboard(area.querySelector('[data-sb-mount]'), root, seq);
    return;
  }
  area.innerHTML = `${windowBarHtml()}<div class="st-body-layout">
    <aside class="st-outline-rail" data-outline-rail title="Outline — hover to expand, click a tick to jump">
      <div class="st-rail-ticks" data-rail-ticks>${railTicksHtml()}</div>
    </aside>
    <div class="st-doc-col">
      <div class="st-doc-body" data-doc-body></div>
    </div>
    <div class="st-outline-flyout hidden" data-outline-flyout></div>
  </div>`;
  renderDocBodyInRoot(root);
  bindOutlineRail(root);
}

async function renderEmbeddedStoryboard(mountEl, root, seq) {
  if (!mountEl) return;
  try {
    const m = await import('./views_storyboard.js');
    if (!mountEl.isConnected || !root.contains(mountEl) || (root._sbSeq !== undefined && seq !== undefined && root._sbSeq !== seq)) return;
    if (typeof m.renderStoryboardView === 'function') await m.renderStoryboardView(mountEl);
  } catch (e) {
    console.error('Embedded storyboard failed', e);
    if (mountEl.isConnected) mountEl.innerHTML = `<div class="st-loading">Could not load Storyboard: ${esc(e.message)}</div>`;
  }
}

function renderDocBodyInRoot(root) {
  if (!root) return;
  const docEl = root.querySelector('[data-doc-body]');
  if (!docEl) return;
  docEl.innerHTML = documentHtml(root.dataset.inst || 'full');
  sizeAllTextareas(docEl);
  const ticks = root.querySelector('[data-rail-ticks]');
  if (ticks) ticks.innerHTML = railTicksHtml();
  ensureDatalistAndAttach(root);
  const fly = root.querySelector('[data-outline-flyout]');
  if (fly && !fly.classList.contains('hidden') && !outlineDrag && !fly.contains(document.activeElement)) {
    const wasPinned = outlinePinned;
    fly.innerHTML = flyoutHtml();
    if (wasPinned) fly.classList.remove('hidden');
    const rail = root.querySelector('[data-outline-rail]');
    if (rail) positionFlyout(root, rail, fly);
  }
  refreshWindowBar(root);
  refreshActiveOutline(root);
}

function scrollPositions(root) {
  const docEl = root.querySelector('[data-doc-body]');
  return { rootTop: root.scrollTop, docTop: docEl ? docEl.scrollTop : 0 };
}

function restoreScrollPositions(root, sp) {
  if (!sp) return;
  root.scrollTop = sp.rootTop;
  const docEl = root.querySelector('[data-doc-body]');
  if (docEl) docEl.scrollTop = sp.docTop;
}

function allOpenStoryRoots() {
  const list = [];
  const full = document.querySelector('#view .story-root');
  if (full && full.isConnected) list.push({ root: full, kind: 'full', active: pageMode === 'script' });
  const panel = document.getElementById('floating-story');
  if (panel && !panel.classList.contains('hidden')) list.push({ root: panel, kind: 'float', active: floatMode === 'script' });
  return list;
}

function renderOpenStorySurfaces(opts = {}) {
  const { force = false, originRoot = null, focusSpec = null, focusRoot = null } = opts;
  const open = allOpenStoryRoots().filter(i => i.active);
  let focusTargetRoot = focusRoot || originRoot;
  if (focusSpec && !focusTargetRoot && open.length) focusTargetRoot = open[0].root;
  for (const item of open) {
    const { root } = item;
    const editingHere = rootHasFocusedInput(root);
    const willReceiveFocus = !!(focusSpec && root === focusTargetRoot);
    if (editingHere && !willReceiveFocus) {
      root.dataset.stPendingSync = '1';
      continue;
    }
    const sp = scrollPositions(root);
    renderDocBodyInRoot(root);
    delete root.dataset.stPendingSync;
    restoreScrollPositions(root, sp);
    if (willReceiveFocus) {
      applyFocusSpec(root, focusSpec);
      setTimeout(() => applyFocusSpec(root, focusSpec), 25);
    }
  }
}

function applyFocusSpec(root, spec) {
  if (!root || !spec) return;
  let el = null;
  if (spec.type === 'block') {
    el = qByData(root, '[data-blk-ta]', 'data-blk-ta', spec.id);
  } else if (spec.type === 'div') {
    el = qByData(root, '[data-blk-div]', 'data-blk-div', spec.id);
  } else if (spec.type === 'line') {
    el = qByData(root, '[data-line-ta]', 'data-line-ta', spec.id);
  } else if (spec.type === 'scene') {
    el = qByData(root, '[data-sc-heading]', 'data-sc-heading', spec.id);
  } else if (spec.type === 'boxtitle') {
    el = qByData(root, '[data-box-title]', 'data-box-title', spec.id);
  } else if (spec.type === 'cell') {
    const blk = qByData(root, '[data-blk]', 'data-blk', spec.blockId || spec.id);
    el = blk ? (qByData(blk, '[data-tcell]', 'data-r', String(spec.r ?? 0)) || null) : null;
    if (blk && spec.r !== undefined) {
      const cells = Array.from(blk.querySelectorAll('[data-tcell]')).filter(c => Number(c.dataset.c) === Number(spec.c || 0));
      el = cells.find(c => Number(c.dataset.r) === Number(spec.r)) || cells[0] || el;
    }
  }
  if (!el) return;
  try { el.focus({ preventScroll: false }); } catch { el.focus(); }
  if (el.tagName === 'TEXTAREA') autoSize(el);
  if (spec.select && typeof el.select === 'function') {
    try { el.select(); return; } catch { /* ignore */ }
  }
  if (typeof el.setSelectionRange === 'function' && spec.type !== 'cell') {
    const len = el.value.length;
    const p = spec.pos === 'end' || spec.pos === undefined ? len : Math.max(0, Math.min(len, Number(spec.pos)));
    try { el.setSelectionRange(p, p); } catch { /* ignore */ }
  } else if (spec.select) {
    try { el.select(); } catch { /* ignore */ }
  }
}

function syncTextAcrossSurfaces(sourceRoot, attr, id, value) {
  for (const item of allOpenStoryRoots()) {
    if (item.root === sourceRoot || !item.active) continue;
    const el = qByData(item.root, `[${attr}]`, attr, id);
    if (el && document.activeElement !== el && el.value !== value) {
      el.value = value;
      if (el.tagName === 'TEXTAREA') autoSize(el);
    }
  }
}

function findLocalBlock(id) {
  return ((docBundle && docBundle.blocks) || []).find(b => b.id === id) || null;
}

function replaceLocalTableDom(root, blockId) {
  const b = findLocalBlock(blockId);
  if (!b) return;
  for (const item of allOpenStoryRoots()) {
    if (!item.active) continue;
    const wrap = qByData(item.root, '[data-tbl]', 'data-tbl', blockId);
    if (!wrap) continue;
    const active = document.activeElement;
    const focusedCell = active && wrap.contains(active) && active.dataset && active.dataset.tcell ? { r: Number(active.dataset.r), c: Number(active.dataset.c), start: active.selectionStart, end: active.selectionEnd } : null;
    wrap.outerHTML = tableHtml(b);
    if (focusedCell && item.root === root) {
      const nw = qByData(item.root, '[data-tbl]', 'data-tbl', blockId);
      if (nw) {
        const cells = Array.from(nw.querySelectorAll('[data-tcell]')).filter(c => Number(c.dataset.r) === focusedCell.r && Number(c.dataset.c) === focusedCell.c);
        if (cells[0]) { cells[0].focus(); try { cells[0].setSelectionRange(focusedCell.start, focusedCell.end); } catch { /* ignore */ } }
      }
    }
  }
}

// ---------------- Slash menu ----------------

const SLASH_ICONS = { paragraph: 'type', heading1: 'type', heading2: 'type', heading3: 'type', bullet: 'layers', numbered: 'layers', quote: 'pen', divider: 'panel', table: 'grid', note: 'bell', project_memory: 'spark', script: 'story' };

function openSlashMenu(root, blockId) {
  closeSlashMenu();
  const ta = qByData(root, '[data-blk-ta]', 'data-blk-ta', blockId);
  if (!ta) return;
  slashState = { root, blockId, query: ta.value.replace(/^\//, ''), index: 0, items: SLASH_ITEMS.slice() };
  filterSlashItems(slashState.query);
  slashMenuEl = document.createElement('div');
  slashMenuEl.className = 'st-slash-menu';
  slashMenuEl.innerHTML = `<div class="st-slash-head">Insert block</div><div class="st-slash-list" data-slash-list></div>`;
  document.body.appendChild(slashMenuEl);
  drawSlashList();
  positionSlashMenu(ta);
  slashMenuEl.addEventListener('mousedown', e => e.preventDefault());
  slashMenuEl.addEventListener('click', e => {
    const b = e.target.closest('[data-slash-kind]');
    if (b) chooseSlashItem(b.dataset.slashKind).catch(err => toast(err.message, true));
  });
}

function positionSlashMenu(ta) {
  if (!slashMenuEl || !ta) return;
  const r = ta.getBoundingClientRect();
  const mh = Math.min(360, slashMenuEl.offsetHeight || 320);
  slashMenuEl.style.maxHeight = '360px';
  const left = Math.max(8, Math.min(r.left + 24, window.innerWidth - 296));
  let top = r.bottom + 4;
  if (top + mh > window.innerHeight - 10) top = Math.max(10, r.top - mh - 4);
  slashMenuEl.style.left = left + 'px';
  slashMenuEl.style.top = top + 'px';
}

function filterSlashItems(q) {
  if (!slashState) return;
  const query = String(q || '').trim().toLowerCase();
  slashState.query = query;
  slashState.items = !query ? SLASH_ITEMS.slice() : SLASH_ITEMS.filter(it => it.label.toLowerCase().includes(query) || it.kind.includes(query) || (it.hint || '').toLowerCase().includes(query));
  if (slashState.index >= slashState.items.length) slashState.index = Math.max(0, slashState.items.length - 1);
}

function drawSlashList() {
  if (!slashMenuEl || !slashState) return;
  const list = slashMenuEl.querySelector('[data-slash-list]');
  list.innerHTML = slashState.items.length ? slashState.items.map((it, i) => `<button type="button" class="st-slash-item ${i === slashState.index ? 'active' : ''}" data-slash-kind="${it.kind}" data-si="${i}">
    <span class="st-slash-ic">${icon(SLASH_ICONS[it.kind] || 'type', 15)}</span>
    <span class="st-slash-lbl">${esc(it.label)}</span>
    <span class="st-slash-hint">${esc(it.hint || '')}</span>
  </button>`).join('') : `<div class="st-slash-none">No matching block type</div>`;
  list.querySelectorAll('.st-slash-item').forEach(btn => {
    btn.addEventListener('mouseenter', () => {
      if (!slashState) return;
      slashState.index = Number(btn.dataset.si);
      drawSlashList();
    });
  });
}

function closeSlashMenu() {
  if (slashMenuEl) { slashMenuEl.remove(); slashMenuEl = null; }
  slashState = null;
}

async function chooseSlashItem(kind) {
  if (!slashState) return;
  const { root, blockId } = slashState;
  const b = findLocalBlock(blockId);
  closeSlashMenu();
  if (!b) return;
  const def = BLOCK_DEFS[kind] || BLOCK_DEFS.paragraph;
  const table_json = kind === 'table' ? tableJsonString(defaultTableData()) : (b.table_json || '');
  const text = '';
  const level = def.level || 0;
  const textEl = qByData(root, '[data-blk-ta]', 'data-blk-ta', blockId);
  if (textEl) textEl.value = '';
  b.kind = kind; b.text = text; b.level = level; b.table_json = table_json;
  try {
    const body = { kind, text, level };
    if (kind === 'table') body.table_json = table_json;
    const upd = await api(`/api/v1/story-blocks/${blockId}`, 'PATCH', body);
    if (upd && upd.id) Object.assign(b, upd);
    await loadStoryDoc(true);
    const focusSpec = kind === 'table' ? { type: 'cell', blockId, r: 0, c: 0 } : (kind === 'divider' ? { type: 'div', id: blockId } : { type: 'block', id: blockId, pos: 0 });
    renderOpenStorySurfaces({ force: true, originRoot: root, focusSpec, focusRoot: root });
  } catch (e) { toast(e.message, true); renderOpenStorySurfaces({ force: true }); }
}

// ---------------- Outline ----------------

function bindOutlineRail(root) {
  const rail = root.querySelector('[data-outline-rail]');
  const fly = root.querySelector('[data-outline-flyout]');
  if (!rail || !fly) return;
  const openFly = () => {
    clearTimeout(outlineHoverTimer);
    if (fly.classList.contains('hidden')) {
      fly.innerHTML = flyoutHtml();
      bindFlyoutEvents(root, fly);
    }
    fly.classList.remove('hidden');
    positionFlyout(root, rail, fly);
    refreshActiveOutline(root);
  };
  const scheduleClose = () => {
    if (outlinePinned || outlineDrag) return;
    clearTimeout(outlineHoverTimer);
    outlineHoverTimer = setTimeout(() => {
      if (!outlinePinned && !outlineDrag && !fly.matches(':hover') && !rail.matches(':hover')) fly.classList.add('hidden');
    }, 240);
  };
  rail.addEventListener('mouseenter', openFly);
  rail.addEventListener('mouseleave', scheduleClose);
  rail.addEventListener('click', e => {
    const tick = e.target.closest('[data-rail-anchor]');
    if (tick) { jumpToAnchor(root, tick.dataset.railAnchor); return; }
    if (e.target.closest('[data-outline-rail]')) {
      outlinePinned = !outlinePinned || fly.classList.contains('hidden');
      if (outlinePinned) openFly(); else fly.classList.add('hidden');
    }
  });
  fly.addEventListener('mouseenter', () => clearTimeout(outlineHoverTimer));
  fly.addEventListener('mouseleave', scheduleClose);
  let ticking = false;
  root.addEventListener('scroll', () => {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(() => { ticking = false; refreshActiveOutline(root); });
  }, { passive: true, capture: true });
  refreshActiveOutline(root);
}

function positionFlyout(root, rail, fly) {
  const r = rail.getBoundingClientRect();
  fly.style.left = Math.min(r.right + 4, window.innerWidth - 360) + 'px';
  fly.style.top = Math.max(8, Math.min(r.top + 30, window.innerHeight - Math.min(fly.offsetHeight || 300, window.innerHeight * 0.74) - 16)) + 'px';
}

function refreshActiveOutline(root) {
  if (!root) return;
  const heads = Array.from(root.querySelectorAll('[data-anchor-id]'));
  if (!heads.length) return;
  const rootTop = root.getBoundingClientRect().top;
  let currentId = heads[0].dataset.anchorId;
  for (const el of heads) {
    const top = el.getBoundingClientRect().top;
    if (top <= rootTop + 150) currentId = el.dataset.anchorId;
    else break;
  }
  root.querySelectorAll('[data-rail-anchor]').forEach(t => t.classList.toggle('active', t.dataset.railAnchor === currentId));
  root.querySelectorAll('[data-ol-anchor]').forEach(r => r.classList.toggle('active', r.dataset.olAnchor === currentId));
}

function jumpToAnchor(root, anchorId) {
  const el = qByData(root, '[data-anchor-id]', 'data-anchor-id', anchorId);
  if (!el) return;
  try { el.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch { el.scrollIntoView(); }
  const card = el.closest('.st-blk') || el.closest('.st-scene') || el;
  card.classList.remove('st-flash');
  void card.offsetWidth;
  card.classList.add('st-flash');
  setTimeout(() => card.classList.remove('st-flash'), 1300);
  root.querySelectorAll('[data-rail-anchor]').forEach(t => t.classList.toggle('active', t.dataset.railAnchor === anchorId));
}

function bindFlyoutEvents(root, fly) {
  if (!fly || fly.dataset.olBound) return;
  fly.dataset.olBound = '1';
  fly.addEventListener('input', e => {
    if (!e.target || !e.target.hasAttribute('data-ol-search')) return;
    outlineSearchQuery = e.target.value;
    const list = fly.querySelector('[data-ol-list]');
    if (list) list.innerHTML = flyoutRowsHtml(outlineSearchQuery);
    const hint = fly.querySelector('.st-ol-hint');
    if (hint) hint.textContent = outlineSearchQuery.trim() ? 'Search results' : 'Window scenes · drag to reorder';
  });
  fly.addEventListener('keydown', e => {
    if (e.target && e.target.hasAttribute('data-ol-search') && e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (e.target.value) {
        e.target.value = '';
        outlineSearchQuery = '';
        const list = fly.querySelector('[data-ol-list]');
        if (list) list.innerHTML = flyoutRowsHtml('');
      } else {
        fly.classList.add('hidden');
        outlinePinned = false;
      }
    }
  });
  fly.addEventListener('click', e => {
    const pin = e.target.closest('[data-ol-pin]');
    if (pin) { outlinePinned = !outlinePinned; pin.classList.toggle('active', outlinePinned); pin.textContent = outlinePinned ? 'Pinned' : 'Pin'; return; }
    const srch = e.target.closest('[data-ol-search-sc]');
    if (srch) {
      const sid = srch.dataset.olSearchSc;
      outlineSearchQuery = '';
      if (!outlinePinned) fly.classList.add('hidden');
      jumpToSceneInWindow(sid, root, { flashOnlyIfOffWindow: false }).catch(err => toast(err.message, true));
      return;
    }
    const row = e.target.closest('[data-ol-anchor]');
    if (row) {
      jumpToAnchor(root, row.dataset.olAnchor);
      if (!outlinePinned) fly.classList.add('hidden');
    }
  });
  fly.addEventListener('dragstart', e => {
    const row = e.target.closest('[data-ol-type]');
    if (!row) return;
    outlineDrag = { type: row.dataset.olType, id: row.dataset.olId };
    e.dataTransfer.effectAllowed = 'move';
    try { e.dataTransfer.setData('text/plain', row.dataset.olId); } catch { /* ignore */ }
    setTimeout(() => row.classList.add('ol-dragging'), 0);
  });
  fly.addEventListener('dragend', () => {
    outlineDrag = null;
    fly.querySelectorAll('.ol-drop-before, .ol-drop-after, .ol-dragging').forEach(el => el.classList.remove('ol-drop-before', 'ol-drop-after', 'ol-dragging'));
  });
  fly.addEventListener('dragover', e => {
    if (!outlineDrag) return;
    const row = e.target.closest('[data-ol-type]');
    if (!row || row.dataset.olType !== outlineDrag.type || row.dataset.olId === outlineDrag.id) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    fly.querySelectorAll('.ol-drop-before, .ol-drop-after').forEach(el => el.classList.remove('ol-drop-before', 'ol-drop-after'));
    const r = row.getBoundingClientRect();
    const before = e.clientY < r.top + r.height / 2;
    row.classList.add(before ? 'ol-drop-before' : 'ol-drop-after');
    row.dataset.dropBefore = before ? '1' : '';
  });
  fly.addEventListener('drop', async e => {
    if (!outlineDrag) return;
    const row = e.target.closest('[data-ol-type]');
    if (!row || row.dataset.olType !== outlineDrag.type || row.dataset.olId === outlineDrag.id) return;
    e.preventDefault();
    const drag = outlineDrag;
    outlineDrag = null;
    const before = row.dataset.dropBefore === '1';
    fly.querySelectorAll('.ol-drop-before, .ol-drop-after, .ol-dragging').forEach(el => el.classList.remove('ol-drop-before', 'ol-drop-after', 'ol-dragging'));
    try {
      if (drag.type === 'scene') await reorderSceneByDrop(drag.id, row.dataset.olId, before);
      else await reorderBlockByDrop(drag.id, row.dataset.olId, before);
      if (fly.isConnected && root.contains(fly)) { fly.innerHTML = flyoutHtml(); bindFlyoutEvents(root, fly); refreshActiveOutline(root); positionFlyout(root, root.querySelector('[data-outline-rail]'), fly); }
    } catch (err) { toast(err.message, true); }
  });
}

async function reorderSceneByDrop(movingId, targetSceneId, before) {
  let allIds = allSceneIndex.map(s => s.id).filter(Boolean);
  if (!allIds.length || !allIds.includes(movingId) || !allIds.includes(targetSceneId)) {
    if (!allIds.length) allIds = (S.storyData || []).map(e => e.scene.id).filter(Boolean);
  }
  const ids = allIds.filter(id => id !== movingId);
  const tIdx = ids.indexOf(targetSceneId);
  if (tIdx < 0) return;
  const insertAt = before ? tIdx : tIdx + 1;
  ids.splice(insertAt, 0, movingId);
  await api(`/api/v1/projects/${S.projectId}/scenes/reorder`, 'POST', { ordered_ids: ids });
  await afterScreenplayStructureChange('Scene order updated');
}

async function reorderBlockByDrop(movingId, targetBlockId, before) {
  const blocks = blocksSorted();
  const ids = blocks.map(b => b.id).filter(id => id !== movingId);
  const tIdx = ids.indexOf(targetBlockId);
  if (tIdx < 0) return;
  ids.splice(before ? tIdx : tIdx + 1, 0, movingId);
  const res = await api('/api/v1/story-blocks/move', 'POST', { project_id: S.projectId, ordered_ids: ids });
  if (Array.isArray(res)) docBundle.blocks = res;
  else await loadStoryDoc(true);
  renderOpenStorySurfaces({ force: true });
}

// ---------------- Menus & appearance ----------------

function setFont(key) {
  if (!FONT_MAP[key]) return;
  fontPref = key;
  try { localStorage.setItem(FONT_KEY, key); } catch { /* ignore */ }
  for (const item of allOpenStoryRoots()) {
    const r = item.root;
    Object.keys(FONT_MAP).forEach(k => r.classList.remove(`st-font-${k}`));
    r.classList.add(`st-font-${key}`);
  }
}

function toggleFocusMode() {
  const on = !document.body.classList.contains('focus-mode');
  document.body.classList.toggle('focus-mode', on);
  const full = document.getElementById('story-layout');
  if (full) full.classList.toggle('focus-mode', on);
  for (const item of allOpenStoryRoots()) {
    item.root.querySelectorAll('[data-tact="focus"]').forEach(b => b.classList.toggle('active', on));
  }
}

function exportSubmenuItems() {
  const pid = S.projectId;
  return [
    { label: 'Fountain (.fountain)', action: () => downloadUrl(`/api/v1/projects/${pid}/script-export?format=fountain`, 'screenplay.fountain') },
    { label: 'Plain text (.txt)', action: () => downloadUrl(`/api/v1/projects/${pid}/script-export?format=txt`, 'screenplay.txt') },
    { label: 'Final Draft (.fdx)', action: () => downloadUrl(`/api/v1/projects/${pid}/script-export?format=fdx`, 'screenplay.fdx') },
  ];
}

function openDocumentMenu(btn) {
  const fontKeys = ['inter', 'helvetica', 'arial'];
  const agRow = `<div class="st-font-row">${fontKeys.map(k => `<button type="button" class="st-font-pick" data-fkey="${k}" style="font-family:${esc(FONT_MAP[k].css)};color:${fontPref === k ? '#181818' : '#a3a19d'}"><span class="st-ag">Ag</span><span class="st-fname">${esc(FONT_MAP[k].label)}</span></button>`).join('')}</div>`;
  const glasses = `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><circle cx="7" cy="13" r="3.5"/><circle cx="17" cy="13" r="3.5"/><path d="M10.5 13h3M2 11l1.5-3M22 11l-1.5-3"/></svg>`;
  const items = [
    { rowHtml: agRow, bind: el => {
      el.querySelectorAll('.st-font-pick').forEach(b => b.addEventListener('click', ev => { ev.stopPropagation(); setFont(b.dataset.fkey); closeExtMenus(); }));
    } },
    { divider: true },
    { label: 'Font', icon: 'type', children: Object.keys(FONT_MAP).map(k => ({ label: FONT_MAP[k].label, active: fontPref === k, action: () => setFont(k) })) },
    { divider: true },
    { label: 'Import script…', icon: 'folder', action: () => openImportModal() },
    { label: 'Import Markdown…', icon: 'export', action: () => openImportModal({ markdown: true }) },
    { divider: true },
    { label: 'Download as PDF', icon: 'download', action: () => downloadUrl(`/api/v1/projects/${S.projectId}/script-pdf`, 'screenplay.pdf') },
    { label: 'Download as Markdown', icon: 'download', action: () => downloadUrl(`/api/v1/projects/${S.projectId}/script-export?format=md`, 'story.md') },
    { label: 'Export', icon: 'export', children: exportSubmenuItems() },
    { label: 'Print screenplay', icon: 'type', action: () => window.print() },
    { divider: true },
    { label: 'Focus mode', icon: glasses, active: document.body.classList.contains('focus-mode'), action: () => toggleFocusMode() },
  ];
  showAnchoredMenu(btn, items, 'right');
}

async function moveBlocksOrder(orderedIds, focusSpec = null, root = null) {
  const res = await api('/api/v1/story-blocks/move', 'POST', { project_id: S.projectId, ordered_ids: orderedIds });
  if (Array.isArray(res)) docBundle.blocks = res;
  else await loadStoryDoc(true);
  renderOpenStorySurfaces({ force: true, originRoot: root, focusSpec, focusRoot: root });
}

function openBlockHandleMenu(anchorEl, blockId) {
  const b = findLocalBlock(blockId);
  if (!b) return;
  const root = anchorEl.closest('.story-root') || anchorEl.closest('#floating-story');
  const blocks = blocksSorted();
  const idx = blocks.findIndex(x => x.id === blockId);
  const turnKinds = ['paragraph', 'heading1', 'heading2', 'heading3', 'bullet', 'numbered', 'quote', 'divider', 'table', 'note', 'project_memory', 'script'];
  const items = [
    { label: 'Move up', disabled: idx <= 0, action: async () => {
      const ids = blocks.map(x => x.id); [ids[idx - 1], ids[idx]] = [ids[idx], ids[idx - 1]];
      await moveBlocksOrder(ids, null, root);
    } },
    { label: 'Move down', disabled: idx < 0 || idx >= blocks.length - 1, action: async () => {
      const ids = blocks.map(x => x.id); [ids[idx + 1], ids[idx]] = [ids[idx], ids[idx + 1]];
      await moveBlocksOrder(ids, null, root);
    } },
    { divider: true },
    { label: 'Turn into', icon: 'type', children: turnKinds.map(k => ({
      label: (BLOCK_DEFS[k] || { label: k }).label, active: b.kind === k,
      action: () => turnBlockInto(blockId, k, root).catch(err => toast(err.message, true)),
    })) },
    { label: 'Insert paragraph above', action: () => insertBlockRelative(blockId, true, 'paragraph', '').then(r => { renderOpenStorySurfaces({ force: true, originRoot: root, focusSpec: { type: 'block', id: r.id, pos: 0 }, focusRoot: root }); }).catch(err => toast(err.message, true)) },
    { label: 'Insert paragraph below', action: () => insertBlockRelative(blockId, false, 'paragraph', '').then(r => { renderOpenStorySurfaces({ force: true, originRoot: root, focusSpec: { type: 'block', id: r.id, pos: 0 }, focusRoot: root }); }).catch(err => toast(err.message, true)) },
    { divider: true },
    { label: 'Duplicate', icon: 'layers', action: async () => {
      try {
        const created = await api(`/api/v1/projects/${S.projectId}/story-blocks`, 'POST', { kind: b.kind, text: b.text || '', level: b.level || 0, table_json: b.table_json || '', after_block_id: b.id });
        await loadStoryDoc(true);
        renderOpenStorySurfaces({ force: true, originRoot: root, focusSpec: { type: 'block', id: created.id, pos: 'end' }, focusRoot: root });
      } catch (e) { toast(e.message, true); }
    } },
    { divider: true },
    { label: 'Delete block', danger: true, action: () => deleteBlockById(blockId, root).catch(err => toast(err.message, true)) },
  ];
  showAnchoredMenu(anchorEl, items, 'left');
}

async function turnBlockInto(blockId, kind, root) {
  const b = findLocalBlock(blockId);
  if (!b || !BLOCK_KINDS.includes(kind)) return;
  clearTimeout(blockSaveTimers.get(blockId));
  const def = BLOCK_DEFS[kind] || BLOCK_DEFS.paragraph;
  const level = def.level || 0;
  const table_json = kind === 'table' ? (b.table_json && b.table_json !== '{}' ? b.table_json : tableJsonString(defaultTableData())) : (b.table_json || '');
  const text = kind === 'divider' ? '' : (b.text || '');
  const body = { kind, text, level };
  if (kind === 'table') body.table_json = table_json;
  const upd = await api(`/api/v1/story-blocks/${blockId}`, 'PATCH', body);
  Object.assign(b, upd && upd.id ? upd : { kind, text, level, table_json });
  tableDrafts.delete(blockId);
  await loadStoryDoc(true);
  const focusSpec = kind === 'table' ? { type: 'cell', blockId, r: 0, c: 0 } : { type: 'block', id: blockId, pos: 'end' };
  renderOpenStorySurfaces({ force: true, originRoot: root, focusSpec, focusRoot: root });
}

async function insertBlockAfter(afterId, kind = 'paragraph', text = '', level = 0, table_json = '') {
  const payload = { kind, text, level, table_json: kind === 'table' ? (table_json || tableJsonString(defaultTableData())) : table_json, after_block_id: afterId || '' };
  const created = await api(`/api/v1/projects/${S.projectId}/story-blocks`, 'POST', payload);
  if (!afterId) {
    // Empty after_block_id appends at end; explicitly move to index 0 when inserting above first block.
    await api('/api/v1/story-blocks/move', 'POST', { project_id: S.projectId, block_id: created.id, after_block_id: '' });
  }
  await loadStoryDoc(true);
  return created;
}

async function insertBlockRelative(blockId, before, kind = 'paragraph', text = '') {
  const blocks = blocksSorted();
  const idx = blocks.findIndex(b => b.id === blockId);
  if (before) {
    const prevId = idx > 0 ? blocks[idx - 1].id : '';
    const created = await api(`/api/v1/projects/${S.projectId}/story-blocks`, 'POST', { kind, text, level: (BLOCK_DEFS[kind] || {}).level || 0, table_json: kind === 'table' ? tableJsonString(defaultTableData()) : '', after_block_id: prevId });
    if (!prevId) await api('/api/v1/story-blocks/move', 'POST', { project_id: S.projectId, block_id: created.id, after_block_id: '' });
    await loadStoryDoc(true);
    return created;
  }
  return insertBlockAfter(blockId, kind, text);
}

function prevFocusableSpecForBlock(blockId) {
  const blocks = blocksSorted();
  const idx = blocks.findIndex(b => b.id === blockId);
  for (let i = idx - 1; i >= 0; i--) {
    const b = blocks[i];
    if (b.kind === 'script') {
      const data = S.storyData || [];
      for (let s = data.length - 1; s >= 0; s--) {
        const ls = nonSceneLines(data[s]);
        if (ls.length) return { type: 'line', id: ls[ls.length - 1].id, pos: 'end' };
      }
      if (data.length) return { type: 'scene', id: data[data.length - 1].scene.id, pos: 'end' };
      continue;
    }
    if (b.kind === 'project_memory') continue;
    if (b.kind === 'divider') return { type: 'div', id: b.id };
    if (b.kind === 'table') return { type: 'cell', blockId: b.id, r: 0, c: 0 };
    return { type: 'block', id: b.id, pos: 'end' };
  }
  return null;
}

async function deleteBlockById(blockId, root, overrideSpec = null) {
  const prevSpec = overrideSpec || prevFocusableSpecForBlock(blockId);
  clearTimeout(blockSaveTimers.get(blockId));
  blockDirty.delete(blockId);
  blockSaveTimers.delete(blockId);
  tableDrafts.delete(blockId);
  await api(`/api/v1/story-blocks/${blockId}`, 'DELETE');
  await loadStoryDoc(true);
  renderOpenStorySurfaces({ force: true, originRoot: root, focusSpec: prevSpec, focusRoot: root });
  toast('Block deleted — Undo restores it');
}

// ---------------- Tables ----------------

const tableDrafts = new Map();

function getTableDraft(b) {
  let d = tableDrafts.get(b.id);
  if (!d) { d = parseTableJson(b); tableDrafts.set(b.id, d); }
  return d;
}

function scheduleTableSave(b, immediate = false) {
  clearTimeout(tableSaveTimers.get(b.id));
  b.table_json = tableJsonString(getTableDraft(b));
  const run = async () => {
    tableSaveTimers.delete(b.id);
    try { await api(`/api/v1/story-blocks/${b.id}`, 'PATCH', { table_json: b.table_json }); } catch (e) { toast(e.message, true); }
  };
  if (immediate) return run();
  tableSaveTimers.set(b.id, setTimeout(run, 450));
  return Promise.resolve();
}

async function mutateTable(b, root, fn, focusRC = null) {
  const d = getTableDraft(b);
  fn(d);
  d.rows = d.rows.map(r => (r || []).map(c => String(c ?? '')));
  await scheduleTableSave(b, true);
  replaceLocalTableDom(root, b.id);
  for (const item of allOpenStoryRoots()) {
    if (item.root !== root && item.active) replaceLocalTableDom(item.root, b.id);
  }
  if (focusRC) {
    const nw = qByData(root, '[data-tbl]', 'data-tbl', b.id);
    if (nw) {
      const cell = Array.from(nw.querySelectorAll('[data-tcell]')).find(c => Number(c.dataset.r) === focusRC.r && Number(c.dataset.c) === focusRC.c);
      if (cell) { cell.focus(); try { cell.setSelectionRange(cell.value.length, cell.value.length); } catch { /* ignore */ } }
    }
  }
}

function openTableRowMenu(anchorEl, blockId, ri) {
  const b = findLocalBlock(blockId);
  if (!b) return;
  const root = anchorEl.closest('.story-root') || anchorEl.closest('#floating-story');
  const d = getTableDraft(b);
  const cols = d.rows[0] ? d.rows[0].length : 2;
  const blank = () => Array(cols).fill('');
  const items = [
    { label: 'Insert row above', action: () => mutateTable(b, root, t => t.rows.splice(ri, 0, blank()), { r: ri, c: 0 }).catch(e => toast(e.message, true)) },
    { label: 'Insert row below', action: () => mutateTable(b, root, t => t.rows.splice(ri + 1, 0, blank()), { r: ri + 1, c: 0 }).catch(e => toast(e.message, true)) },
    { label: 'Duplicate row', action: () => mutateTable(b, root, t => t.rows.splice(ri + 1, 0, (t.rows[ri] || blank()).slice()), { r: ri + 1, c: 0 }).catch(e => toast(e.message, true)) },
    { divider: true },
    { label: 'Move row up', disabled: ri <= 0, action: () => mutateTable(b, root, t => { const r = t.rows.splice(ri, 1)[0]; t.rows.splice(ri - 1, 0, r); }, { r: ri - 1, c: 0 }).catch(e => toast(e.message, true)) },
    { label: 'Move row down', disabled: ri >= d.rows.length - 1, action: () => mutateTable(b, root, t => { const r = t.rows.splice(ri, 1)[0]; t.rows.splice(ri + 1, 0, r); }, { r: ri + 1, c: 0 }).catch(e => toast(e.message, true)) },
    { divider: true },
    { label: 'Clear row', action: () => mutateTable(b, root, t => { if (t.rows[ri]) t.rows[ri] = t.rows[ri].map(() => ''); }, { r: ri, c: 0 }).catch(e => toast(e.message, true)) },
    { label: 'Delete row', danger: true, disabled: d.rows.length <= 1, action: () => mutateTable(b, root, t => t.rows.splice(ri, 1), { r: Math.max(0, ri - 1), c: 0 }).catch(e => toast(e.message, true)) },
  ];
  showAnchoredMenu(anchorEl, items, 'left');
}

// ---------------- Script boxes, scenes, lines CRUD ----------------

function boxMenuItems(btn, docId, docIndex, root) {
  const doc = scriptDocs().find(d => d.id === docId) || { id: docId, title: 'Script' };
  return [
    { label: 'Rename script box', icon: 'edit', action: () => {
      const inp = qByData(root, '[data-box-title]', 'data-box-title', docId);
      if (inp) { inp.focus(); inp.select(); }
      else promptTextModal({ title: 'Rename script box', value: doc.title, onOk: async v => { await api(`/api/v1/script-docs/${doc.id}`, 'PATCH', { title: v }); await loadStoryDoc(true); renderOpenStorySurfaces({ force: true }); } });
    } },
    { label: 'Add script box', icon: 'plus', action: () => createScriptBox(root) },
    { divider: true },
    { label: 'Delete script box', danger: true, action: async () => {
      if (!docId) { toast('Cannot delete the default script box', true); return; }
      try {
        await api(`/api/v1/script-docs/${docId}`, 'DELETE');
        await loadStoryDoc(true);
        renderOpenStorySurfaces({ force: true });
        toast('Script box removed — its unmapped lines moved to the main Script box');
      } catch (e) { toast(e.message, true); }
    } },
  ];
}

async function createScriptBox(root) {
  try {
    const docs = scriptDocs();
    const title = `Script ${docs.length + 1}`;
    const created = await api(`/api/v1/projects/${S.projectId}/script-docs`, 'POST', { title });
    await loadStoryDoc(true);
    renderOpenStorySurfaces({ force: true, originRoot: root, focusSpec: { type: 'boxtitle', id: created.id }, focusRoot: root });
    toast(`Added ${created.title || title}`);
  } catch (e) { toast(e.message, true); }
}

function findCharBySpeaker(name) {
  const chars = (S.bundle && S.bundle.characters) || [];
  const u = String(name || '').trim().toLowerCase();
  if (!u) return null;
  return chars.find(c => c.name.toLowerCase() === u) || null;
}

async function onCharactersChanged() {
  try { if (window.__appActions && window.__appActions.refreshBundle) await window.__appActions.refreshBundle(); } catch (e) { console.error(e); }
  await Promise.allSettled([loadStoryData(), loadStoryDoc(true)]);
  renderOpenStorySurfaces({ force: true });
  dispatchCanvasRefresh();
}

function lineTypeMenuItems(lineId) {
  const found = findLineInData(S.storyData, lineId);
  const curKind = found ? found.line.kind : 'action';
  const items = LINE_TYPE_MENU.map(t => ({
    label: t.label, active: curKind === t.kind,
    action: () => changeLineKind(lineId, t.kind).catch(e => toast(e.message, true)),
  }));
  items.push({ label: 'Scene heading (split scene)', active: curKind === 'scene', action: () => promptSceneSplit(lineId).catch(e => toast(e.message, true)) });
  return items;
}

function openLineTypeMenu(anchorEl, lineId) {
  showAnchoredMenu(anchorEl, lineTypeMenuItems(lineId), 'left');
}

function activeRootForNode(el) {
  return (el && (el.closest('.story-root') || el.closest('#floating-story'))) || null;
}

async function changeLineKind(lineId, nextKind) {
  const found = findLineInData(S.storyData, lineId);
  if (!found) return;
  if (nextKind === 'scene') { await promptSceneSplit(lineId); return; }
  const ln = found.line;
  clearTimeout(lineSaveTimers.get(lineId));
  lineDirty.delete(lineId);
  let text = ln.text || '';
  let speaker = ln.speaker || '';
  if (nextKind === 'character') { text = text.toUpperCase(); speaker = text.trim() || speaker; }
  const upd = await api(`/api/v1/script-lines/${lineId}`, 'PATCH', { kind: nextKind, text, speaker });
  const row = upd && upd.updated ? upd.updated : upd;
  ln.kind = nextKind; ln.text = text; ln.speaker = speaker;
  if (row && row.rev) ln.rev = row.rev;
  for (const item of allOpenStoryRoots()) {
    if (!item.active) continue;
    const rowEl = qByData(item.root, '[data-line-id]', 'data-line-id', lineId);
    if (!rowEl) continue;
    rowEl.className = `st-line st-lk-${nextKind}`;
    rowEl.dataset.kind = nextKind;
    const chip = rowEl.querySelector('.st-line-chip');
    if (chip) chip.textContent = LINE_LABELS[nextKind] || nextKind;
    const ta = rowEl.querySelector('.st-line-ta');
    if (ta) {
      const hadFocus = document.activeElement === ta;
      const pos = ta.selectionStart;
      ta.dataset.kind = nextKind;
      ta.placeholder = linePlaceholder(nextKind);
      if (!hadFocus || ta.value !== text) { ta.value = text; autoSize(ta); }
      if (hadFocus) { try { ta.setSelectionRange(Math.min(pos, text.length), Math.min(pos, text.length)); } catch { /* ignore */ } }
      if (nextKind === 'character' && !ta.getAttribute('list')) {
        const dl = item.root.querySelector('[data-cast-list]');
        if (dl) ta.setAttribute('list', dl.id);
      } else if (nextKind !== 'character') ta.removeAttribute('list');
    }
  }
}

async function promptSceneSplit(lineId) {
  const found = findLineInData(S.storyData, lineId);
  if (!found) return;
  const curText = (found.line.text || '').trim();
  if (isSceneHeadingText(curText)) { await splitSceneAtLine(lineId, curText.toUpperCase()); return; }
  promptTextModal({
    title: 'Scene heading (split scene)',
    label: 'This line becomes the new scene heading; following lines move into the new scene',
    value: curText && /^[A-Z0-9 .\-/]+$/.test(curText) && curText.length < 50 ? curText.toUpperCase() : 'INT. NEW LOCATION - DAY',
    placeholder: 'INT. LOCATION - DAY',
    okLabel: 'Split scene',
    onOk: v => { splitSceneAtLine(lineId, v.toUpperCase()).catch(e => toast(e.message, true)); },
  });
}

async function splitSceneAtLine(lineId, headingText) {
  const foundBefore = findLineInData(S.storyData, lineId);
  const prevDocId = foundBefore ? (lineDocMap()[lineId] || '') : '';
  clearTimeout(lineSaveTimers.get(lineId));
  lineDirty.delete(lineId);
  const res = await api(`/api/v1/script-lines/${lineId}`, 'PATCH', { kind: 'scene', text: headingText || 'INT. NEW SCENE - DAY' });
  const row = (res && res.updated) ? res.updated : res;
  const newSid = row && row.scene_id;
  try { if (window.__appActions && window.__appActions.refreshBundle) await window.__appActions.refreshBundle(); } catch (e) { console.error(e); }
  await Promise.allSettled([loadStoryData(), loadStoryDoc(true)]);
  let focusSpec = null;
  const entry = newSid ? (S.storyData || []).find(e => e.scene.id === newSid) : null;
  if (entry) {
    const ls = nonSceneLines(entry);
    if (ls.length) focusSpec = { type: 'line', id: ls[0].id, pos: 0 };
    else {
      const r = await api(`/api/v1/projects/${S.projectId}/lines`, 'POST', { scene_id: newSid, after_line_id: '', lines: [{ kind: 'action', text: '', speaker: '', delivery: '' }], doc_id: prevDocId });
      if (r.lines && r.lines[0]) {
        entry.lines.push(r.lines[0]);
        if (prevDocId && docBundle) docBundle.line_docs.push({ line_id: r.lines[0].id, doc_id: prevDocId });
        focusSpec = { type: 'line', id: r.lines[0].id, pos: 0 };
      }
    }
  }
  if (!focusSpec && newSid) focusSpec = { type: 'scene', id: newSid, pos: 'end' };
  renderOpenStorySurfaces({ force: true, focusSpec });
  dispatchCanvasRefresh();
  toast('Split into new scene — Undo in top bar to revert');
}

async function deleteLineById(lineId, overrideSpec = null, originRoot = null) {
  const found = findLineInData(S.storyData, lineId);
  if (!found) return;
  const { entry } = found;
  const ls = nonSceneLines(entry);
  const idx = ls.findIndex(l => l.id === lineId);
  const prevLn = idx > 0 ? ls[idx - 1] : null;
  clearTimeout(lineSaveTimers.get(lineId));
  lineDirty.delete(lineId);
  await api(`/api/v1/script-lines/${lineId}`, 'DELETE');
  entry.lines = entry.lines.filter(l => l.id !== lineId);
  const root = originRoot || (document.activeElement ? activeRootForNode(document.activeElement) : null);
  const focusSpec = overrideSpec || (prevLn ? { type: 'line', id: prevLn.id, pos: 'end' } : { type: 'scene', id: entry.scene.id, pos: 'end' });
  renderOpenStorySurfaces({ force: true, originRoot: root, focusSpec, focusRoot: root });
  toast('Line deleted — Undo restores it');
}

async function appendLineToScene(sceneId, afterLineId, kind, docId = '', text = '') {
  const found = findLineInData(S.storyData, afterLineId);
  const sceneEntry = (S.storyData || []).find(e => e.scene.id === sceneId) || (found && found.entry);
  const targetSceneId = sceneEntry ? sceneEntry.scene.id : sceneId;
  const r = await api(`/api/v1/projects/${S.projectId}/lines`, 'POST', {
    scene_id: targetSceneId, after_line_id: afterLineId || '',
    lines: [{ kind, text, speaker: kind === 'character' ? text.toUpperCase() : '', delivery: '' }],
    doc_id: docId || '',
  });
  const createdLines = (r && r.lines) || [];
  if (sceneEntry && createdLines.length) {
    const at = afterLineId ? sceneEntry.lines.findIndex(l => l.id === afterLineId) : sceneEntry.lines.length - 1;
    sceneEntry.lines.splice(at + 1, 0, ...createdLines);
    if (docId && docBundle) {
      for (const l of createdLines) if (!docBundle.line_docs.some(x => x.line_id === l.id)) docBundle.line_docs.push({ line_id: l.id, doc_id: docId });
    }
  }
  return createdLines;
}

function openLineContextMenu(x, y, lineId) {
  const found = findLineInData(S.storyData, lineId);
  if (!found) return;
  const ln = found.line;
  const name = (ln.text || ln.speaker || '').trim();
  const ch = findCharBySpeaker(name) || findCharBySpeaker(ln.speaker);
  const items = [
    { label: 'Convert to', icon: 'type', children: lineTypeMenuItems(lineId) },
    { label: 'Split scene from here', action: () => promptSceneSplit(lineId) },
  ];
  if (ln.kind === 'character' || ln.speaker) {
    items.push({ divider: true });
    items.push({ label: `Rename ${name || 'character'} everywhere…`, icon: 'edit', action: () => openCharacterRenameModal(ch, name || ln.speaker, onCharactersChanged) });
    if (ch) items.push({ label: 'Merge character into…', icon: 'users', action: () => openCharacterMergeModal(ch, name, onCharactersChanged) });
    if (ch) items.push({ label: 'Open character bible', icon: 'cast', action: async () => { try { const m = await import('./views_bibles.js'); if (m.openCharacterDetailModal) m.openCharacterDetailModal(ch.id); } catch (e) { toast(e.message, true); } } });
    if (!ch && name) items.push({ label: `Add ${name} to Cast bible`, icon: 'plus', action: () => addCharacterToCast(name) });
  }
  items.push({ divider: true });
  items.push({ label: 'Audio studio for line', icon: 'mic', action: () => { if (window.__appActions && window.__appActions.openAudioStudio) window.__appActions.openAudioStudio(lineId); } });
  if (ln.audio_path) items.push({ label: 'Play line audio', icon: 'play', action: () => { new Audio(ln.audio_path).play().catch(() => {}); } });
  items.push({ divider: true });
  items.push({ label: 'Delete line', danger: true, action: () => deleteLineById(lineId).catch(e => toast(e.message, true)) });
  showExtMenu(x, y, items);
}

async function addCharacterToCast(rawName) {
  const name = rawName.trim();
  if (!name) return;
  try {
    await api(`/api/v1/projects/${S.projectId}/characters`, 'POST', { name, role_tier: 'supporting' });
    try { if (window.__appActions && window.__appActions.refreshBundle) await window.__appActions.refreshBundle(); } catch { /* ignore */ }
    renderOpenStorySurfaces({ force: false });
    toast(`Added ${name} to Cast bible`);
  } catch (e) { toast(e.message, true); }
}

function openSceneMenu(anchorEl, sceneId, docId) {
  const sc = ((S.storyData || []).find(e => e.scene.id === sceneId) || {}).scene;
  if (!sc) return;
  const items = [
    { label: 'Open Scene Canvas', icon: 'canvas', action: () => window.__appActions && window.__appActions.openScene(sceneId) },
    { label: 'Plan shots', icon: 'spark', action: async () => {
      try { const m = await import('./views_storyboard.js'); if (m.openPlanModal) m.openPlanModal(sceneId); } catch (e) { toast(e.message, true); }
    } },
    { divider: true },
    { label: 'Add scene below', icon: 'plus', action: () => addSceneAfter(sceneId, docId).catch(e => toast(e.message, true)) },
    { label: 'Split scene at line…', action: () => {
      const entry = (S.storyData || []).find(e => e.scene.id === sceneId);
      const ls = entry ? nonSceneLines(entry) : [];
      if (ls.length) promptSceneSplit(ls[0].id);
      else toast('Scene has no lines to split yet', true);
    } },
    { divider: true },
    { label: 'Delete scene', danger: true, action: async () => {
      if (!window.confirm(`Delete scene "${sc.heading}" and its script lines? This does not use the line Undo stack.`)) return;
      try {
        await api(`/api/v1/scenes/${sceneId}`, 'DELETE');
        await afterScreenplayStructureChange('Scene deleted');
      } catch (e) { toast(e.message, true); }
    } },
  ];
  showAnchoredMenu(anchorEl, items, 'left');
}

async function ensureWindowIncludesScene(sceneId) {
  if (!sceneId) return false;
  await fetchAllSceneIndex().catch(() => null);
  const seqList = filteredSceneSequence(storyEpisodeId, S.activeActFilter);
  const idx = seqList.findIndex(s => s.id === sceneId);
  if (idx < 0) return false;
  sceneWindow.startIndex = Math.floor(idx / sceneWindow.limit) * sceneWindow.limit;
  return true;
}

function rootOfActiveStory() {
  return document.getElementById('story-layout') || document.querySelector('.story-root');
}

function scrollAndFlashNewScene(sceneId, rootEl) {
  if (!sceneId) return;
  setTimeout(() => {
    const r = rootEl && rootEl.isConnected ? rootEl : rootOfActiveStory();
    if (!r) return;
    const cards = Array.from(r.querySelectorAll('[data-scene-block]'));
    const el = cards.find(x => x.getAttribute('data-scene-block') === sceneId);
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el.classList.add('st-flash');
    setTimeout(() => el.classList.remove('st-flash'), 1800);
  }, 80);
}

async function addSceneAfter(sceneId, docId = '') {
  const entry = (S.storyData || []).find(e => e.scene.id === sceneId);
  const actId = entry ? entry.scene.act_id : (((S.bundle.acts || [])[0] || {}).row || {}).id || '';
  const created = await api(`/api/v1/projects/${S.projectId}/scenes`, 'POST', { act_id: actId, heading: 'INT. NEW SCENE - DAY', after_scene_id: sceneId || '' });
  await api(`/api/v1/projects/${S.projectId}/lines`, 'POST', { scene_id: created.id, after_line_id: '', lines: [{ kind: 'action', text: '', speaker: '', delivery: '' }], doc_id: docId || '' });
  await ensureWindowIncludesScene(created.id);
  await afterScreenplayStructureChange('', { type: 'scene', id: created.id, pos: 'end', select: true });
  scrollAndFlashNewScene(created.id, rootOfActiveStory());
  dispatchCanvasRefresh();
}

async function addFirstSceneForBox(docId, docIndex) {
  const data = S.storyData || [];
  const lastScene = data.length ? data[data.length - 1].scene : null;
  const actId = (lastScene && lastScene.act_id) || (((S.bundle.acts || [])[0] || {}).row || {}).id || '';
  try {
    const created = await api(`/api/v1/projects/${S.projectId}/scenes`, 'POST', { act_id: actId, heading: 'INT. NEW SCENE - DAY', after_scene_id: lastScene ? lastScene.id : '' });
    await api(`/api/v1/projects/${S.projectId}/lines`, 'POST', { scene_id: created.id, after_line_id: '', lines: [{ kind: 'action', text: '', speaker: '', delivery: '' }], doc_id: docId || '' });
    await ensureWindowIncludesScene(created.id);
    await afterScreenplayStructureChange('', { type: 'scene', id: created.id, pos: 'end', select: true });
  } catch (e) { toast(e.message, true); }
}

async function addSceneInCurrentEpisode(root) {
  await flushAllDirtyStoryEdits();
  const created = await api(`/api/v1/episodes/${storyEpisodeId}/scenes`, 'POST', { act_id: '', heading: 'INT. NEW SCENE - DAY' });
  if (window.__appActions && window.__appActions.refreshBundle) {
    try { await window.__appActions.refreshBundle(); } catch { /* ignore */ }
  }
  await fetchAllSceneIndex().catch(() => null);
  const seqList = filteredSceneSequence(storyEpisodeId, S.activeActFilter);
  const idx = seqList.findIndex(s => s.id === (created && created.id));
  if (idx >= 0) sceneWindow.startIndex = Math.floor(idx / sceneWindow.limit) * sceneWindow.limit;
  else sceneWindow.startIndex = Math.max(0, (sceneWindow.totalScenes || seqList.length) - sceneWindow.limit);
  S.storyData = null;
  await loadStoryData();
  if (root && root.isConnected) {
    await renderFullMainArea(root);
    const sid = created && created.id;
    if (sid) {
      applyFocusSpec(root, { type: 'scene', id: sid, pos: 'end', select: true });
      scrollAndFlashNewScene(sid, root);
    }
  }
  dispatchCanvasRefresh();
  toast('Scene added to episode');
}

function scrollAndFlashSceneInRoot(root, sceneId, lineId = '') {
  if (!root || !sceneId) return false;
  const scEl = qByData(root, '[data-scene-block]', 'data-scene-block', sceneId);
  const lnEl = lineId ? qByData(root, '[data-line-id]', 'data-line-id', lineId) : null;
  const target = lnEl || scEl;
  if (!target) return false;
  try { target.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch { target.scrollIntoView(); }
  const card = scEl || target.closest('.st-scene') || target;
  card.classList.remove('st-flash');
  void card.offsetWidth;
  card.classList.add('st-flash');
  setTimeout(() => card.classList.remove('st-flash'), 1400);
  return true;
}

async function jumpToSceneInWindow(sceneId, root = null, opts = {}) {
  root = root || document.querySelector('#view .story-root');
  if (!sceneId) return false;
  if (!allSceneIndex.length || !allSceneIndex.some(s => s.id === sceneId)) {
    await fetchAllSceneIndex().catch(() => null);
  }
  if (storyEpisodeId) {
    const inEp = filteredSceneSequence(storyEpisodeId, '').some(s => s.id === sceneId);
    if (!inEp) storyEpisodeId = '';
  }
  if (S.activeActFilter) {
    const targetRow = allSceneIndex.find(s => s.id === sceneId);
    if (targetRow && targetRow.act_id !== S.activeActFilter) {
      S.activeActFilter = '';
      const sel = document.getElementById('sc-act-filter');
      if (sel) sel.value = '';
    }
  }
  const seqList = filteredSceneSequence(storyEpisodeId, S.activeActFilter);
  let idx = seqList.findIndex(s => s.id === sceneId);
  if (idx < 0) {
    idx = allSceneIndex.findIndex(s => s.id === sceneId);
    if (idx >= 0) { storyEpisodeId = ''; S.activeActFilter = ''; }
  }
  if (idx < 0) { toast('Scene not found in this project', true); return false; }
  const inSeqIdx = seqList.length ? seqList.findIndex(s => s.id === sceneId) : idx;
  const relIdx = inSeqIdx >= 0 ? inSeqIdx : 0;
  const startIndex = Math.floor(relIdx / sceneWindow.limit) * sceneWindow.limit;
  await flushAllDirtyStoryEdits();
  sceneWindow.startIndex = startIndex;
  S.activeSceneId = sceneId;
  const targetLineId = opts.lineId || '';
  const onFloat = !!(root && root.id === 'floating-story');
  const fullRoot = onFloat ? null : (root || document.querySelector('#view .story-root'));
  if (onFloat) {
    await loadStoryData();
    if (root && root.isConnected) {
      floatMode = 'script';
      renderFloatingContent({ preserveScroll: false });
      scrollAndFlashSceneInRoot(root, sceneId, targetLineId);
    }
    return true;
  }
  pageMode = 'script';
  await loadStoryData();
  const liveRoot = document.querySelector('#view .story-root') || fullRoot;
  if (!liveRoot) return false;
  if (opts.fullRender) {
    await renderStoryView();
    const r2 = document.querySelector('#view .story-root');
    if (r2) setTimeout(() => scrollAndFlashSceneInRoot(r2, sceneId, targetLineId), 60);
    return true;
  }
  await renderFullMainArea(liveRoot);
  liveRoot.querySelectorAll('.st-mode-tab').forEach(t => t.classList.toggle('active', t.dataset.mode === 'script'));
  const epSel = liveRoot.querySelector('[data-story-ep-sel]');
  if (epSel) epSel.value = storyEpisodeId || '';
  setTimeout(() => scrollAndFlashSceneInRoot(liveRoot, sceneId, targetLineId), 60);
  return true;
}

let lastHandledStoryJumpKey = '';
let lastHandledStoryJumpAt = 0;
const storyJumpInFlightKeys = new Set();

async function handleStoryJump(detail) {
  const d = detail || {};
  const sceneId = String(d.sceneId || '');
  const lineId = String(d.lineId || '');
  const ts = d.ts || 0;
  const key = `${sceneId}:${lineId}:${ts}`;
  if (!sceneId) return;
  if (S.tab !== 'story') { clearPendingJump('flick:story-jump-pending', ts); return; }
  if (storyJumpInFlightKeys.has(key)) return;
  if (lastHandledStoryJumpKey === key) { clearPendingJump('flick:story-jump-pending', ts); return; }
  if (!ts && lastHandledStoryJumpKey.startsWith(`${sceneId}:${lineId}:`) && Date.now() - lastHandledStoryJumpAt < 700) return;
  storyJumpInFlightKeys.add(key);
  try {
    S.activeSceneId = sceneId;
    await jumpToSceneInWindow(sceneId, document.querySelector('#view .story-root'), { lineId, fullRender: true });
  } catch (e) {
    toast(e.message || 'Could not jump to scene in Story', true);
  } finally {
    storyJumpInFlightKeys.delete(key);
    lastHandledStoryJumpKey = key;
    lastHandledStoryJumpAt = Date.now();
    clearPendingJump('flick:story-jump-pending', ts);
  }
}

function recoverPendingStoryJump() {
  if (S.tab !== 'story') return;
  const p = consumePendingJump('flick:story-jump-pending');
  if (p && p.sceneId) handleStoryJump(p).catch(() => {});
}

function openStoryJumpDialog(root) {
  const old = document.getElementById('st-jump-overlay');
  if (old) old.remove();
  const overlay = document.createElement('div');
  overlay.id = 'st-jump-overlay';
  overlay.className = 'st-lite-overlay';
  overlay.innerHTML = `<div class="st-lite-card st-jump-card" role="dialog" aria-modal="true" aria-label="Jump to scene">
    <div class="st-lite-head"><span>Jump to scene</span><button type="button" class="st-lite-x" data-st-jump-close aria-label="Close">×</button></div>
    <div class="st-jump-body">
      <input type="text" id="st-jump-q" data-st-jump-q placeholder="Scene number (e.g. 42) or heading, location, synopsis…" autocomplete="off" spellcheck="false">
      <div class="st-jump-results" data-st-jump-results></div>
    </div>
  </div>`;
  document.body.appendChild(overlay);
  const close = () => { document.removeEventListener('keydown', onKey, true); overlay.remove(); };
  const onKey = e => {
    if (!overlay.isConnected) { document.removeEventListener('keydown', onKey, true); return; }
    if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); close(); }
  };
  document.addEventListener('keydown', onKey, true);
  overlay.addEventListener('mousedown', e => { if (e.target === overlay) close(); });
  overlay.querySelector('[data-st-jump-close]').onclick = close;

  const renderResults = q => {
    const list = q.trim() ? matchingSceneIndexEntries(q, 80) : matchingSceneIndexEntries('', 80);
    const box = overlay.querySelector('[data-st-jump-results]');
    box.innerHTML = list.length ? list.map(({ item, globalNum }) => `<button type="button" class="st-jump-row" data-st-jump-sc="${esc(item.id)}">
      <span class="st-jump-num">${esc(globalNum)}</span>
      <span class="st-jump-hd">${esc(item.heading || 'Untitled scene')}</span>
      <span class="st-jump-loc">${esc(item.location_name || item.status || '')}</span>
    </button>`).join('') : `<div class="st-jump-empty">No matching scenes.</div>`;
  };
  const goTo = sid => {
    close();
    jumpToSceneInWindow(sid, root, { flashOnlyIfOffWindow: false }).catch(err => toast(err.message, true));
  };
  const inp = overlay.querySelector('#st-jump-q');
  inp.addEventListener('input', () => renderResults(inp.value));
  inp.addEventListener('keydown', e => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const first = overlay.querySelector('[data-st-jump-sc]');
      if (first) goTo(first.dataset.stJumpSc);
    }
  });
  overlay.addEventListener('click', e => {
    const row = e.target.closest('[data-st-jump-sc]');
    if (row) goTo(row.dataset.stJumpSc);
  });
  renderResults('');
  setTimeout(() => { try { inp.focus(); } catch { /* ignore */ } }, 20);
}

function watchOverlayCloseAndRefresh(sel, cb) {
  if (!document.querySelector(sel)) { cb(); return; }
  const obs = new MutationObserver(() => {
    if (!document.querySelector(sel)) { obs.disconnect(); cb(); }
  });
  obs.observe(document.body, { childList: true, subtree: true });
  setTimeout(() => obs.disconnect(), 600000);
}

async function refreshFormatToolbarAfterClose(root) {
  if (!root || !root.isConnected) return;
  try {
    const r = await api(`/api/v1/projects/${S.projectId}/episodes`);
    episodesInfo = {
      items: (r && r.items) || [],
      project_kind: (r && r.project_kind) || 'feature',
      target_runtime_minutes: (r && r.target_runtime_minutes) || 120,
      total_runtime_minutes: (r && r.total_runtime_minutes) || 0,
    };
    episodesInfoPid = S.projectId;
    if (S.bundle) S.bundle.project_kind = episodesInfo.project_kind;
    if (storyEpisodeId && !episodesInfo.items.some(e => e.id === storyEpisodeId)) {
      storyEpisodeId = '';
      sceneWindow.startIndex = 0;
      await loadStoryData();
    } else {
      await fetchAllSceneIndex().catch(() => null);
    }
  } catch { /* ignore */ }
  const kindLabel = projectKindLabel() === 'series' ? 'Series' : 'Feature';
  const fmtBtn = root.querySelector('[data-tact="format"]');
  if (fmtBtn) fmtBtn.textContent = kindLabel;
  const actions = root.querySelector('.st-top-actions');
  if (actions) {
    const oldSel = actions.querySelector('[data-story-ep-sel]');
    const tmp = document.createElement('div');
    tmp.innerHTML = episodeSelectHtml();
    const newSel = tmp.firstElementChild;
    if (oldSel) { if (newSel) oldSel.replaceWith(newSel); else oldSel.remove(); }
    else if (newSel) actions.prepend(newSel);
  }
  if (pageMode === 'script') {
    await loadStoryData().catch(() => {});
    if (root.isConnected) await renderFullMainArea(root);
  }
}

async function addLinkedSceneNote(sid, root) {
  if (!sid) return;
  await flushAllDirtyStoryEdits();
  const created = await api(`/api/v1/projects/${S.projectId}/story-blocks`, 'POST', { kind: 'note', text: '', scene_id: sid, after_block_id: '' });
  await loadStoryDoc(true);
  if (docBundle && created && created.id) {
    if (!Array.isArray(docBundle.block_scenes)) docBundle.block_scenes = [];
    if (!docBundle.block_scenes.some(l => l.block_id === created.id && l.scene_id === sid)) {
      docBundle.block_scenes.push({ block_id: created.id, scene_id: sid });
    }
  }
  renderOpenStorySurfaces({ force: true, originRoot: root, focusSpec: { type: 'block', id: created.id, pos: 'end' }, focusRoot: root });
  toast('Scene note added');
}

async function unlinkBlockFromScene(blockId, root) {
  if (!blockId) return;
  await flushAllDirtyStoryEdits();
  await api(`/api/v1/story-blocks/${blockId}/scene-link`, 'POST', { scene_id: '' });
  await loadStoryDoc(true);
  if (docBundle && Array.isArray(docBundle.block_scenes)) {
    docBundle.block_scenes = docBundle.block_scenes.filter(l => l.block_id !== blockId);
  }
  renderOpenStorySurfaces({ force: true, originRoot: root });
  toast('Note unlinked from scene');
}

function openStoryRefineFromContext(opts = {}) {
  const root = opts.root || document.querySelector('#view .story-root');
  const firstEntry = (S.storyData || [])[0] || null;
  const fallbackSceneId = lastFocusSceneId || (firstEntry ? firstEntry.scene.id : '');
  const fallbackBlockId = lastFocusBlockId || (((blocksSorted().find(b => b.kind !== 'script' && b.kind !== 'project_memory') || {}).id) || '');
  let scope = opts.scope || '';
  let sceneId = opts.sceneId || '';
  let blockId = opts.blockId || '';
  let lineIds = Array.isArray(opts.lineIds) ? opts.lineIds.slice() : [];
  if (!scope) {
    if (lastFocusTarget && lastFocusTarget.type === 'line') {
      scope = 'lines';
      lineIds = [lastFocusTarget.id];
      const f = findLineInData(S.storyData, lastFocusTarget.id);
      sceneId = f ? f.line.scene_id : fallbackSceneId;
    } else if (lastFocusTarget && lastFocusTarget.type === 'block') {
      scope = 'block';
      blockId = lastFocusTarget.id;
    } else {
      scope = 'scene';
    }
  }
  if (!sceneId) sceneId = fallbackSceneId;
  if (scope === 'scene' && !sceneId && firstEntry) sceneId = firstEntry.scene.id;
  const sceneEntry = (S.storyData || []).find(e => e.scene.id === sceneId);
  const sceneHeading = sceneEntry ? sceneEntry.scene.heading : ((allSceneIndex.find(s => s.id === sceneId) || {}).heading || '');
  const snLabel = sceneNumLabelMap.get(sceneId) || '';
  const sceneLabel = `Scene ${snLabel ? snLabel + ' — ' : ''}${sceneHeading || (sceneId ? 'selected scene' : 'none')}`;
  const fallbackLineIds = sceneEntry ? nonSceneLines(sceneEntry).map(l => l.id) : [];
  const blockObj = blockId ? findLocalBlock(blockId) : null;
  openStoryRefineDialog({
    scope,
    sceneId,
    blockId,
    lineIds,
    sceneLabel,
    blockLabel: blockObj && blockObj.text ? blockObj.text.slice(0, 90) : '',
    fallbackSceneId: sceneId || fallbackSceneId,
    fallbackBlockId: blockId || fallbackBlockId,
    fallbackLineIds: fallbackLineIds.length ? fallbackLineIds : ((sceneId && lineIds.length) ? lineIds.slice() : (lastFocusLineId ? [lastFocusLineId] : [])),
    focusSkills: !!opts.focusSkills,
    onApplied: async () => {
      await Promise.allSettled([loadStoryData(), loadStoryDoc(true)]);
      for (const item of allOpenStoryRoots()) {
        if (!item.active) continue;
        const pos = scrollPositions(item.root);
        renderDocBodyInRoot(item.root);
        restoreScrollPositions(item.root, pos);
      }
      if (root && root.isConnected) refreshWindowBar(root);
      dispatchCanvasRefresh();
    },
  });
}

async function changeStoryWindowByPage(dir, root) {
  await flushAllDirtyStoryEdits();
  const cur = Number(sceneWindow.startIndex) || 0;
  let next = cur;
  if (dir < 0) next = Math.max(0, cur - sceneWindow.limit);
  else {
    const total = Number(sceneWindow.totalScenes) || 0;
    if (cur + sceneWindow.limit >= total) return;
    next = cur + sceneWindow.limit;
  }
  if (next === cur) return;
  sceneWindow.startIndex = next;
  await loadStoryData();
  if (root && root.isConnected) {
    await renderFullMainArea(root);
    root.scrollTop = 0;
  }
}

async function changeStoryWindowSize(newLimit, root) {
  const lim = [20, 40, 80].includes(Number(newLimit)) ? Number(newLimit) : 40;
  const firstEntry = (S.storyData || [])[0];
  const firstSid = firstEntry ? firstEntry.scene.id : '';
  const seqList = filteredSceneSequence(storyEpisodeId, S.activeActFilter);
  await flushAllDirtyStoryEdits();
  sceneWindow.limit = lim;
  const idx = firstSid ? seqList.findIndex(s => s.id === firstSid) : 0;
  sceneWindow.startIndex = idx >= 0 ? Math.floor(idx / lim) * lim : 0;
  await loadStoryData();
  if (root && root.isConnected) {
    await renderFullMainArea(root);
    root.scrollTop = 0;
  }
}

async function changeStoryEpisode(epId, root) {
  await flushAllDirtyStoryEdits();
  storyEpisodeId = epId || '';
  sceneWindow.startIndex = 0;
  await loadStoryData();
  if (root && root.isConnected) {
    await renderFullMainArea(root);
    const epSel = root.querySelector('[data-story-ep-sel]');
    if (epSel) epSel.value = storyEpisodeId || '';
    root.scrollTop = 0;
  }
}

// ---------------- Debounced saves & flushes ----------------

function scheduleBlockSave(id) {
  clearTimeout(blockSaveTimers.get(id));
  blockSaveTimers.set(id, setTimeout(() => flushBlockSave(id), 450));
}

async function flushBlockSave(id) {
  clearTimeout(blockSaveTimers.get(id));
  blockSaveTimers.delete(id);
  if (!blockDirty.has(id)) return;
  const text = blockDirty.get(id);
  blockDirty.delete(id);
  const b = findLocalBlock(id);
  try {
    const res = await trackInFlight(api(`/api/v1/story-blocks/${id}`, 'PATCH', { text }));
    if (b && res && res.rev) { b.rev = res.rev; b.text = text; }
  } catch (e) { toast(e.message, true); }
}

function scheduleLineSave(ln, text, kind, speaker) {
  const prev = lineDirty.get(ln.id) || {};
  lineDirty.set(ln.id, {
    kind: kind || ln.kind || 'action', text,
    speaker: speaker !== undefined ? speaker : prev.speaker,
  });
  clearTimeout(lineSaveTimers.get(ln.id));
  lineSaveTimers.set(ln.id, setTimeout(() => flushLineSave(ln.id), 500));
}

async function flushLineSave(id) {
  clearTimeout(lineSaveTimers.get(id));
  lineSaveTimers.delete(id);
  if (!lineDirty.has(id)) return;
  const d = lineDirty.get(id);
  lineDirty.delete(id);
  const body = { text: d.text, kind: d.kind };
  if (d.speaker !== undefined) body.speaker = d.speaker;
  try {
    const res = await trackInFlight(api(`/api/v1/script-lines/${id}`, 'PATCH', body));
    const row = res && res.updated ? res.updated : res;
    const found = findLineInData(S.storyData, id);
    if (found && row && row.rev) found.line.rev = row.rev;
  } catch (e) { toast(e.message, true); }
}

const sceneHeadingTimers = new Map();
const sceneHeadingDirty = new Map();
function scheduleSceneHeadingSave(sid, heading) {
  sceneHeadingDirty.set(sid, heading);
  clearTimeout(sceneHeadingTimers.get(sid));
  sceneHeadingTimers.set(sid, setTimeout(() => flushSceneHeading(sid), 650));
}

async function flushSceneHeading(sid) {
  clearTimeout(sceneHeadingTimers.get(sid));
  sceneHeadingTimers.delete(sid);
  if (!sceneHeadingDirty.has(sid)) return;
  const heading = sceneHeadingDirty.get(sid);
  sceneHeadingDirty.delete(sid);
  try {
    const upd = await trackInFlight(api(`/api/v1/scenes/${sid}`, 'PATCH', { heading }));
    const entry = (S.storyData || []).find(e => e.scene.id === sid);
    if (entry && upd) { entry.scene = Object.assign({}, entry.scene, upd); }
    const tile = (S.sceneTiles || []).find(t => (t.row || t).id === sid);
    if (tile && tile.row) tile.row.heading = upd && upd.heading ? upd.heading : heading;
    scheduleRefreshBundleSoft();
  } catch (e) { toast(e.message, true); }
}

const boxTitleTimers = new Map();
const boxTitleDirty = new Map();
function scheduleBoxTitleSave(docId, title) {
  if (!docId) return;
  boxTitleDirty.set(docId, title);
  clearTimeout(boxTitleTimers.get(docId));
  boxTitleTimers.set(docId, setTimeout(() => flushBoxTitle(docId), 600));
}

async function flushBoxTitle(docId) {
  clearTimeout(boxTitleTimers.get(docId));
  boxTitleTimers.delete(docId);
  if (!boxTitleDirty.has(docId)) return;
  const title = boxTitleDirty.get(docId);
  boxTitleDirty.delete(docId);
  if (!title.trim()) return;
  try {
    await trackInFlight(api(`/api/v1/script-docs/${docId}`, 'PATCH', { title }));
    const d = (docBundle && docBundle.script_docs || []).find(x => x.id === docId);
    if (d) d.title = title;
  } catch (e) { toast(e.message, true); }
}

const memSaveTimers = new Map();
const memSaveSeq = new Map();
function scheduleMemorySave(root) {
  const pid = S.projectId;
  clearTimeout(memSaveTimers.get(pid));
  memSaveTimers.set(pid, setTimeout(async () => {
    const val = (S.bundle && S.bundle.project ? S.bundle.project.memory_text : '') || '';
    const seq = (memSaveSeq.get(pid) || 0) + 1;
    memSaveSeq.set(pid, seq);
    try {
      const updated = await api(`/api/v1/projects/${pid}`, 'PATCH', { memory_text: val });
      if (S.bundle && S.projectId === pid) {
        S.bundle.project = updated || S.bundle.project;
        if (S.bundle.project) S.bundle.project.memory_text = val;
      }
      if (memSaveSeq.get(pid) === seq) setMemStatus('Saved');
    } catch (e) { setMemStatus('Save failed'); toast(e.message, true); }
  }, 600));
}

function setMemStatus(txt) {
  for (const item of allOpenStoryRoots()) item.root.querySelectorAll('[data-mem-status]').forEach(el => { el.textContent = txt; });
}

function syncSimpleField(sourceRoot, selector, value) {
  for (const item of allOpenStoryRoots()) {
    if (item.root === sourceRoot) continue;
    item.root.querySelectorAll(selector).forEach(el => {
      if (document.activeElement !== el && el.value !== value) { el.value = value; if (el.tagName === 'TEXTAREA') autoSize(el); }
    });
  }
}

// ---------------- Event binding & dispatch ----------------

function bindFullInstanceEvents(root) {
  bindSharedInstanceEvents(root);
  bindDragReorderEvents(root);
}


function bindSharedInstanceEvents(root) {
  root.addEventListener('click', e => handleRootClick(root, e));
  root.addEventListener('contextmenu', e => {
    const lineRow = e.target.closest('.st-line');
    if (lineRow && root.contains(lineRow)) {
      e.preventDefault();
      openLineContextMenu(e.clientX, e.clientY, lineRow.dataset.lineId);
    }
  });
  root.addEventListener('mousedown', e => {
    if (e.target.closest('.st-hint-btn') || e.target.closest('.st-cast-chip')) e.preventDefault();
  });
  root.addEventListener('input', e => handleRootInput(root, e));
  root.addEventListener('change', e => handleRootChange(root, e));
  root.addEventListener('keydown', e => handleRootKeydown(root, e));
  root.addEventListener('paste', e => handleRootPaste(root, e));
  root.addEventListener('focusin', e => handleFocusIn(root, e));
  root.addEventListener('focusout', e => handleFocusOut(root, e));
}

async function handleRootClick(root, e) {
  const modeBtn = e.target.closest('[data-mode]');
  if (modeBtn && root.contains(modeBtn)) {
    const m = modeBtn.dataset.mode === 'storyboard' ? 'storyboard' : 'script';
    closeExtMenus();
    closeSlashMenu();
    if (root.id === 'floating-story') {
      if (floatMode !== m) { floatMode = m; renderFloatingContent(); }
      return;
    }
    if (pageMode !== m) {
      pageMode = m;
      root.querySelectorAll('.st-mode-tab').forEach(t => t.classList.toggle('active', t.dataset.mode === m));
      await renderFullMainArea(root);
    }
    return;
  }

  const tact = e.target.closest('[data-tact]');
  if (tact && root.contains(tact)) {
    const k = tact.dataset.tact;
    if (k === 'add-scene') {
      if (storyEpisodeId && root.id !== 'floating-story') {
        addSceneInCurrentEpisode(root).catch(err => toast(err.message, true));
      } else {
        const data = S.storyData || [];
        const lastSid = data.length ? data[data.length - 1].scene.id : '';
        addSceneAfter(lastSid, '').catch(err => toast(err.message, true));
      }
    } else if (k === 'refine-ai') openStoryRefineFromContext({ root });
    else if (k === 'skills') openStoryRefineFromContext({ root, focusSkills: true });
    else if (k === 'format') {
      (async () => {
        try {
          const m = await import('./scene_manager.js');
          if (typeof m.openEpisodesModal !== 'function') throw new Error('Episodes dialog is unavailable');
          await m.openEpisodesModal();
          watchOverlayCloseAndRefresh('#epm-overlay', () => { refreshFormatToolbarAfterClose(root).catch(() => {}); });
        } catch (err) {
          toast((err && err.message) || 'Could not open format & episodes dialog', true);
        }
      })();
    } else if (k === 'scene-manager') {
      (async () => {
        try {
          const m = await import('./scene_manager.js');
          if (typeof m.openSceneManagerModal !== 'function') throw new Error('Scene Manager is unavailable');
          await m.openSceneManagerModal();
        } catch (err) {
          toast((err && err.message) || 'Could not open Scene Manager', true);
        }
      })();
    }
    else if (k === 'win-prev') changeStoryWindowByPage(-1, root).catch(err => toast(err.message, true));
    else if (k === 'win-next') changeStoryWindowByPage(1, root).catch(err => toast(err.message, true));
    else if (k === 'win-jump') openStoryJumpDialog(root);
    else if (k === 'win-clear-ep') changeStoryEpisode('', root).catch(err => toast(err.message, true));
    else if (k === 'focus') toggleFocusMode();
    else if (k === 'float') toggleFloatingStory(true);
    else if (k === 'fs-close') toggleFloatingStory(false);
    else if (k === 'fs-open-tab') { if (window.__appActions && window.__appActions.switchTab) window.__appActions.switchTab('story'); }
    else if (k === 'fs-reload') refreshFloatingStory().catch(() => {});
    else if (k === 'docmenu') openDocumentMenu(tact);
    return;
  }

  const blkJumpSc = e.target.closest('[data-blk-jump-sc]');
  if (blkJumpSc) {
    jumpToSceneInWindow(blkJumpSc.dataset.blkJumpSc, root).catch(err => toast(err.message, true));
    return;
  }
  const blkUnlinkSc = e.target.closest('[data-blk-unlink-sc]');
  if (blkUnlinkSc) {
    unlinkBlockFromScene(blkUnlinkSc.dataset.blkUnlinkSc, root).catch(err => toast(err.message, true));
    return;
  }

  const memG = e.target.closest('[data-mem-global]');
  if (memG) { if (window.__openGlobalMemory) window.__openGlobalMemory(); else openGlobalMemoryFallbackModal(); return; }

  const blkAdd = e.target.closest('[data-blk-add]');
  if (blkAdd) {
    try {
      const created = await insertBlockRelative(blkAdd.dataset.blkAdd, false, 'paragraph', '');
      renderOpenStorySurfaces({ force: true, originRoot: root, focusSpec: { type: 'block', id: created.id, pos: 0 }, focusRoot: root });
    } catch (err) { toast(err.message, true); }
    return;
  }

  const grip = e.target.closest('[data-blk-grip]');
  if (grip) {
    if (Date.now() > blockDragUntil) openBlockHandleMenu(grip, grip.dataset.blkGrip);
    return;
  }

  const tailAdd = e.target.closest('[data-tail-add]');
  if (tailAdd) {
    try {
      const created = await insertBlockAfter('', 'paragraph', '');
      renderOpenStorySurfaces({ force: true, originRoot: root, focusSpec: { type: 'block', id: created.id, pos: 0 }, focusRoot: root });
    } catch (err) { toast(err.message, true); }
    return;
  }

  const tblAct = e.target.closest('[data-tbl-act]');
  if (tblAct) {
    const b = findLocalBlock(tblAct.dataset.tblId);
    if (!b) return;
    const act = tblAct.dataset.tblAct;
    if (act === 'del-table') { deleteBlockById(b.id, root).catch(err => toast(err.message, true)); return; }
    const d = getTableDraft(b);
    const cols = (d.rows[0] && d.rows[0].length) || 2;
    try {
      if (act === 'add-row') {
        await mutateTable(b, root, t => t.rows.push(Array(cols).fill('')), { r: d.rows.length, c: 0 });
      } else if (act === 'add-col') {
        await mutateTable(b, root, t => { if (!t.rows.length) t.rows.push(['']); t.rows = t.rows.map(r => [...r, '']); }, { r: 0, c: cols });
      }
    } catch (err) { toast(err.message, true); }
    return;
  }

  const rowAdd = e.target.closest('[data-tbl-rowadd]');
  if (rowAdd) {
    const b = findLocalBlock(rowAdd.dataset.tblId);
    if (!b) return;
    const ri = Number(rowAdd.dataset.tblRowadd);
    const cols = (getTableDraft(b).rows[0] || []).length || 2;
    try { await mutateTable(b, root, t => t.rows.splice(ri + 1, 0, Array(cols).fill('')), { r: ri + 1, c: 0 }); } catch (err) { toast(err.message, true); }
    return;
  }

  const rowMenu = e.target.closest('[data-tbl-rowmenu]');
  if (rowMenu) { openTableRowMenu(rowMenu, rowMenu.dataset.tblId, Number(rowMenu.dataset.tblRowmenu)); return; }

  const boxAct = e.target.closest('[data-box-act]');
  if (boxAct) {
    const act = boxAct.dataset.boxAct;
    if (act === 'upload') { openImportModal(); return; }
    if (act === 'addbox') { createScriptBox(root); return; }
    if (act === 'download') {
      const pid = S.projectId;
      showAnchoredMenu(boxAct, [
        { label: 'Download as PDF', action: () => downloadUrl(`/api/v1/projects/${pid}/script-pdf`, 'screenplay.pdf') },
        { label: 'Download as Markdown', action: () => downloadUrl(`/api/v1/projects/${pid}/script-export?format=md`, 'story.md') },
        ...exportSubmenuItems(),
      ], 'left');
      return;
    }
    if (act === 'menu') {
      const sec = boxAct.closest('[data-script-sec]');
      const docId = boxAct.dataset.docId || (sec ? sec.dataset.scriptSec : '');
      const idx = Number(sec ? sec.dataset.docIdx : 0);
      showAnchoredMenu(boxAct, boxMenuItems(boxAct, docId, idx, root), 'left');
      return;
    }
  }

  const scRefineBtn = e.target.closest('[data-sc-refine]');
  if (scRefineBtn) {
    e.stopPropagation();
    openStoryRefineFromContext({ root, scope: 'scene', sceneId: scRefineBtn.dataset.scRefine });
    return;
  }
  const scJumpBoard = e.target.closest('[data-sc-jump-board]');
  if (scJumpBoard) {
    e.stopPropagation();
    openSceneInStoryboard(scJumpBoard.dataset.scJumpBoard).catch(err => toast(err.message, true));
    return;
  }
  const scJumpCanvas = e.target.closest('[data-sc-jump-canvas]');
  if (scJumpCanvas) {
    e.stopPropagation();
    openSceneInCanvas(scJumpCanvas.dataset.scJumpCanvas);
    return;
  }
  const scNoteBtn = e.target.closest('[data-sc-note]');
  if (scNoteBtn) {
    e.stopPropagation();
    addLinkedSceneNote(scNoteBtn.dataset.scNote, root).catch(err => toast(err.message, true));
    return;
  }

  const scMenu = e.target.closest('[data-sc-menu]');
  if (scMenu) { openSceneMenu(scMenu, scMenu.dataset.scMenu, ''); return; }
  const scOpen = e.target.closest('[data-sc-open]');
  if (scOpen) { if (window.__appActions && window.__appActions.openScene) window.__appActions.openScene(scOpen.dataset.scOpen); return; }

  const scAddLine = e.target.closest('[data-sc-addline]');
  if (scAddLine) {
    const sid = scAddLine.dataset.scAddline;
    const kind = scAddLine.dataset.addKind || 'action';
    const docId = scAddLine.dataset.docId || '';
    const entry = (S.storyData || []).find(x => x.scene.id === sid);
    if (!entry) return;
    const map = lineDocMap();
    const docIndex = docId ? (scriptDocs().findIndex(d => d.id === docId)) : 0;
    const boxLines = nonSceneLines(entry).filter(l => {
      const m = map[l.id] || '';
      if (docIndex <= 0) return !m || (docId && m === docId);
      return docId && m === docId;
    });
    const afterId = boxLines.length ? boxLines[boxLines.length - 1].id : '';
    try {
      const created = await appendLineToScene(sid, afterId, kind, docId, '');
      const nl = created && created[0];
      renderOpenStorySurfaces({ force: true, originRoot: root, focusSpec: nl ? { type: 'line', id: nl.id, pos: 0 } : { type: 'scene', id: sid, pos: 'end' }, focusRoot: root });
    } catch (err) { toast(err.message, true); }
    return;
  }

  const scNewBox = e.target.closest('[data-sc-newbox]');
  if (scNewBox) { addFirstSceneForBox(scNewBox.dataset.scNewbox || '', Number(scNewBox.dataset.docIdx || 0)); return; }

  const addCast = e.target.closest('[data-add-cast]');
  if (addCast) { addCharacterToCast(addCast.dataset.addCast || ''); return; }

  const splitBtn = e.target.closest('[data-split-line]');
  if (splitBtn) { splitSceneAtLine(splitBtn.dataset.splitLine, splitBtn.dataset.heading || '').catch(err => toast(err.message, true)); return; }

  const chip = e.target.closest('[data-line-chip]');
  if (chip) { openLineTypeMenu(chip, chip.dataset.lineChip); return; }

  const play = e.target.closest('[data-play-audio]');
  if (play) { new Audio(play.dataset.playAudio).play().catch(() => {}); return; }
}

function handleRootInput(root, e) {
  const t = e.target;
  if (t.hasAttribute('data-mem-ta')) {
    const val = t.value.slice(0, 16000);
    if (t.value !== val) t.value = val;
    autoSize(t);
    if (S.bundle && S.bundle.project) S.bundle.project.memory_text = val;
    for (const item of allOpenStoryRoots()) {
      item.root.querySelectorAll('[data-mem-count]').forEach(el => { el.textContent = `${val.length.toLocaleString()} / 16,000`; });
      item.root.querySelectorAll('[data-mem-status]').forEach(el => { el.textContent = 'Saving…'; });
    }
    if (val.length >= 15500 && !memWarnedHigh) { memWarnedHigh = true; toast('Project memory is approaching the 16,000 character limit'); }
    if (val.length < 15000) memWarnedHigh = false;
    syncSimpleField(root, '[data-mem-ta]', val);
    scheduleMemorySave(root);
    return;
  }
  if (t.hasAttribute('data-logline')) {
    if (S.bundle && S.bundle.project) S.bundle.project.logline = t.value;
    syncSimpleField(root, '[data-logline]', t.value);
    clearTimeout(handleRootInput._lgT);
    handleRootInput._lgT = setTimeout(async () => {
      try { await api(`/api/v1/projects/${S.projectId}`, 'PATCH', { logline: t.value }); } catch (err) { toast(err.message, true); }
    }, 600);
    return;
  }

  const blkId = t.dataset ? t.dataset.blkTa : null;
  if (blkId) {
    const b = findLocalBlock(blkId);
    if (b) b.text = t.value;
    autoSize(t);
    if (t.dataset.kind === 'script') { blockDirty.set(blkId, t.value); scheduleBlockSave(blkId); return; }
    if (t.value === '/' && !slashState) { openSlashMenu(root, blkId); return; }
    if (slashState && slashState.root === root && slashState.blockId === blkId) {
      filterSlashItems(t.value.replace(/^\//, ''));
      drawSlashList();
      positionSlashMenu(t);
      return;
    }
    blockDirty.set(blkId, t.value);
    scheduleBlockSave(blkId);
    syncTextAcrossSurfaces(root, 'data-blk-ta', blkId, t.value);
    return;
  }

  const cellAttr = t.dataset ? t.dataset.tcell : null;
  if (cellAttr) {
    const b = findLocalBlock(cellAttr);
    if (!b) return;
    const d = getTableDraft(b);
    const r = Number(t.dataset.r), c = Number(t.dataset.c);
    while (d.rows.length <= r) d.rows.push([]);
    while (d.rows[r].length <= c) d.rows[r].push('');
    d.rows[r][c] = t.value;
    scheduleTableSave(b);
    return;
  }

  const boxTitleId = t.dataset ? t.dataset.boxTitle : null;
  if (boxTitleId) {
    scheduleBoxTitleSave(boxTitleId, t.value);
    syncTextAcrossSurfaces(root, 'data-box-title', boxTitleId, t.value);
    return;
  }

  const scId = t.dataset ? t.dataset.scHeading : null;
  if (scId) {
    const entry = (S.storyData || []).find(x => x.scene.id === scId);
    if (entry) entry.scene.heading = t.value;
    const tile = (S.sceneTiles || []).find(x => (x.row || x).id === scId);
    if (tile && tile.row) tile.row.heading = t.value;
    scheduleSceneHeadingSave(scId, t.value);
    syncTextAcrossSurfaces(root, 'data-sc-heading', scId, t.value);
    return;
  }

  const lineId = t.dataset ? t.dataset.lineTa : null;
  if (lineId) {
    const found = findLineInData(S.storyData, lineId);
    if (!found) return;
    const ln = found.line;
    ln.text = t.value;
    autoSize(t);
    const isChar = (t.dataset.kind || ln.kind) === 'character';
    const speaker = isChar ? t.value.trim().toUpperCase() : ln.speaker;
    if (isChar) ln.speaker = speaker;
    scheduleLineSave(ln, t.value, t.dataset.kind || ln.kind, isChar ? speaker : undefined);
    syncTextAcrossSurfaces(root, 'data-line-ta', lineId, t.value);
    const slot = qByData(root, '[data-line-hints]', 'data-line-hints', lineId);
    if (slot) {
      if (ln.kind !== 'scene' && isSceneHeadingText(t.value)) {
        slot.innerHTML = `<button type="button" class="st-hint-btn st-split-hint" data-split-line="${esc(lineId)}" data-heading="${esc(t.value.trim().toUpperCase())}" title="Turn this into a new scene (⌘/Ctrl+Enter)">↳ New scene from ${esc(t.value.trim().slice(0, 34).toUpperCase())}</button>`;
      } else slot.innerHTML = '';
    }
  }
}

function handleRootChange(root, e) {
  const t = e.target;
  if (t.hasAttribute && t.hasAttribute('data-story-ep-sel')) {
    changeStoryEpisode(t.value || '', root).catch(err => toast(err.message, true));
    return;
  }
  if (t.hasAttribute && t.hasAttribute('data-story-win-size')) {
    changeStoryWindowSize(Number(t.value) || 40, root).catch(err => toast(err.message, true));
    return;
  }
  if (t.dataset && t.dataset.tblHeader) {
    const b = findLocalBlock(t.dataset.tblHeader);
    if (!b) return;
    const d = getTableDraft(b);
    d.header = t.checked;
    scheduleTableSave(b, true).then(() => {
      for (const item of allOpenStoryRoots()) if (item.active) replaceLocalTableDom(item.root, b.id);
    }).catch(err => toast(err.message, true));
  }
}

function handleFocusIn(root, e) {
  const t = e.target;
  if (t && t.dataset) {
    const scEl = t.closest ? t.closest('[data-scene-block]') : null;
    if (scEl && scEl.dataset.sceneBlock) lastFocusSceneId = scEl.dataset.sceneBlock;
    if (t.dataset.lineTa) {
      lastFocusLineId = t.dataset.lineTa;
      if (scEl) lastFocusSceneId = scEl.dataset.sceneBlock;
      lastFocusTarget = { type: 'line', id: t.dataset.lineTa };
    } else if (t.dataset.blkTa) {
      lastFocusBlockId = t.dataset.blkTa;
      if (scEl) lastFocusSceneId = scEl.dataset.sceneBlock;
      lastFocusTarget = { type: 'block', id: t.dataset.blkTa };
    } else if (t.dataset.scHeading) {
      lastFocusSceneId = t.dataset.scHeading;
      lastFocusTarget = { type: 'scene', id: t.dataset.scHeading };
    }
  }
  const lineRow = e.target && e.target.closest ? e.target.closest('.st-line, .st-scene') : null;
  if (lineRow && root.contains(lineRow)) {
    const sc = lineRow.closest('.st-scene') || lineRow;
    root.querySelectorAll('.st-scene.st-scene-active').forEach(el => { if (el !== sc) el.classList.remove('st-scene-active'); });
    sc.classList.add('st-scene-active');
  }
}

function handleFocusOut(root, e) {
  const t = e.target;
  if (!t || !t.dataset) return;
  if (t.dataset.blkTa) {
    const id = t.dataset.blkTa;
    flushBlockSave(id);
    if (slashState && slashState.root === root && slashState.blockId === id) {
      setTimeout(() => {
        if (slashState && slashState.blockId === id && !rootHasFocusedInput(root)) { closeSlashMenu(); flushBlockSave(id); }
        else if (slashState && slashState.blockId === id && slashMenuEl && !slashMenuEl.contains(document.activeElement) && document.activeElement !== t) { closeSlashMenu(); flushBlockSave(id); }
      }, 120);
    }
    const b = findLocalBlock(id);
    if (b && (b.kind === 'heading1' || b.kind === 'heading2' || b.kind === 'heading3')) {
      clearTimeout(handleFocusOut._hlT);
      handleFocusOut._hlT = setTimeout(() => {
        const ticks = root.querySelector('[data-rail-ticks]');
        if (ticks && !rootHasFocusedInput(root)) { ticks.innerHTML = railTicksHtml(); }
        const fly = root.querySelector('[data-outline-flyout]');
        if (fly && !fly.classList.contains('hidden') && !outlineDrag && !fly.contains(document.activeElement)) fly.innerHTML = flyoutHtml();
      }, 200);
    }
  }
  if (t.dataset.lineTa) {
    const id = t.dataset.lineTa;
    flushLineSave(id);
    const found = findLineInData(S.storyData, id);
    if (found && (found.line.kind === 'character' || t.dataset.kind === 'character')) {
      const name = t.value.trim();
      const slots = [];
      for (const item of allOpenStoryRoots()) {
        const s = qByData(item.root, '[data-line-hints]', 'data-line-hints', id);
        if (s) slots.push(s);
      }
      if (name && !findCharBySpeaker(name)) {
        slots.forEach(s => { s.innerHTML = `<button type="button" class="st-cast-chip" data-add-cast="${esc(name)}" title="Add ${esc(name)} to Cast bible">+ Add to Cast</button>`; });
        setTimeout(() => slots.forEach(s => { if (s.isConnected) s.innerHTML = ''; }), 9000);
      }
    }
  }
  if (t.dataset.scHeading) flushSceneHeading(t.dataset.scHeading);
  if (t.dataset.boxTitle) flushBoxTitle(t.dataset.boxTitle);
  if (t.dataset.tcell) {
    const b = findLocalBlock(t.dataset.tcell);
    setTimeout(() => {
      const tbl = t.closest('[data-tbl]');
      if (b && (!tbl || !tbl.contains(document.activeElement))) scheduleTableSave(b, true).catch(() => {});
      for (const item of allOpenStoryRoots()) {
        if (item.root !== root && item.active && !rootHasFocusedInput(item.root)) replaceLocalTableDom(item.root, t.dataset.tcell);
      }
    }, 0);
  }
  setTimeout(() => {
    if (root.dataset.stPendingSync === '1' && !rootHasFocusedInput(root)) {
      delete root.dataset.stPendingSync;
      renderDocBodyInRoot(root);
    }
  }, 180);
}

// ---------------- Keyboard & paste ----------------

function focusableFieldsInRoot(root) {
  return Array.from(root.querySelectorAll('[data-blk-ta], [data-line-ta], [data-blk-div], [data-sc-heading], [data-box-title]'));
}

function specForFieldEl(el) {
  if (!el) return null;
  if (el.dataset.lineTa) return { type: 'line', id: el.dataset.lineTa, pos: 'end' };
  if (el.dataset.blkTa) return { type: 'block', id: el.dataset.blkTa, pos: 'end' };
  if (el.dataset.blkDiv) return { type: 'div', id: el.dataset.blkDiv };
  if (el.dataset.scHeading) return { type: 'scene', id: el.dataset.scHeading, pos: 'end' };
  if (el.dataset.boxTitle) return { type: 'boxtitle', id: el.dataset.boxTitle };
  return null;
}

function moveFocusAdjacent(root, currentEl, delta) {
  const list = focusableFieldsInRoot(root);
  const idx = list.indexOf(currentEl);
  if (idx < 0) return false;
  const next = list[idx + delta];
  if (!next) return false;
  next.focus();
  if (next.tagName === 'TEXTAREA' || next.tagName === 'INPUT') {
    const len = next.value.length;
    try { next.setSelectionRange(delta < 0 ? len : 0, delta < 0 ? len : 0); } catch { /* ignore */ }
    if (next.tagName === 'TEXTAREA') autoSize(next);
  }
  return true;
}

async function convertBlockShortcut(b, kind, level, text, root, pos = 0) {
  clearTimeout(blockSaveTimers.get(b.id));
  blockDirty.delete(b.id);
  const body = { kind, text: kind === 'divider' ? '' : text, level: level || 0 };
  if (kind === 'table') body.table_json = tableJsonString(defaultTableData());
  const upd = await api(`/api/v1/story-blocks/${b.id}`, 'PATCH', body);
  Object.assign(b, upd && upd.id ? upd : body);
  tableDrafts.delete(b.id);
  await loadStoryDoc(true);
  const focusSpec = kind === 'divider' ? { type: 'div', id: b.id } : { type: 'block', id: b.id, pos };
  renderOpenStorySurfaces({ force: true, originRoot: root, focusSpec, focusRoot: root });
}

async function rerenderSingleBlockDom(b, root, focusSpec) {
  const num = computeNumberMarkers(blocksSorted())[b.id];
  for (const item of allOpenStoryRoots()) {
    if (!item.active) continue;
    const el = qByData(item.root, '[data-blk]', 'data-blk', b.id);
    if (!el) continue;
    el.outerHTML = b.kind === 'script' ? extraScriptAnchorHtml(b) : blockHtml(b, num);
    const nw = qByData(item.root, '[data-blk]', 'data-blk', b.id);
    if (nw) sizeAllTextareas(nw);
  }
  if (root && focusSpec) applyFocusSpec(root, focusSpec);
}

function handleRootKeydown(root, e) {
  if (e.defaultPrevented) return;
  const t = e.target;
  if (!t) return;
  const isCtrlEnter = (e.ctrlKey || e.metaKey) && e.key === 'Enter';

  if (t.dataset && t.dataset.blkTa && slashState && slashState.root === root && slashState.blockId === t.dataset.blkTa) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault(); e.stopPropagation();
      const n = slashState.items.length || 1;
      slashState.index = (slashState.index + (e.key === 'ArrowDown' ? 1 : -1) + n) % n;
      drawSlashList();
      const act = slashMenuEl && slashMenuEl.querySelector('.st-slash-item.active');
      if (act) act.scrollIntoView({ block: 'nearest' });
      return;
    }
    if (e.key === 'Enter' || (e.key === 'Tab' && !e.shiftKey)) {
      e.preventDefault(); e.stopPropagation();
      const it = slashState.items[slashState.index];
      if (it) chooseSlashItem(it.kind).catch(err => toast(err.message, true));
      else { closeSlashMenu(); flushBlockSave(t.dataset.blkTa); }
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault(); e.stopPropagation();
      closeSlashMenu();
      flushBlockSave(t.dataset.blkTa);
      return;
    }
  }

  if (t.dataset && t.dataset.blkDiv) {
    if (e.key === 'Backspace' || e.key === 'Delete') { e.preventDefault(); deleteBlockById(t.dataset.blkDiv, root).catch(err => toast(err.message, true)); }
    else if (e.key === 'Enter') {
      e.preventDefault();
      insertBlockRelative(t.dataset.blkDiv, false, 'paragraph', '').then(r => renderOpenStorySurfaces({ force: true, originRoot: root, focusSpec: { type: 'block', id: r.id, pos: 0 }, focusRoot: root })).catch(err => toast(err.message, true));
    }
    return;
  }

  if (t.dataset && t.dataset.blkTa) {
    const id = t.dataset.blkTa;
    const b = findLocalBlock(id);
    if (!b) return;
    if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey && t.dataset.kind !== 'script') {
      if (t.value === '') {
        e.preventDefault();
        openSlashMenu(root, id);
        return;
      }
    }
    if (e.key === 'Enter' && !e.shiftKey && !isCtrlEnter) {
      e.preventDefault();
      if (t.dataset.kind === 'script') { t.blur(); return; }
      if (t.value.trim() === '---') {
        convertBlockShortcut(b, 'divider', 0, '', root).then(async () => {
          const created = await insertBlockAfter(id, 'paragraph', '');
          renderOpenStorySurfaces({ force: true, originRoot: root, focusSpec: { type: 'block', id: created.id, pos: 0 }, focusRoot: root });
        }).catch(err => toast(err.message, true));
        return;
      }
      if ((b.kind === 'bullet' || b.kind === 'numbered') && t.value.trim() === '') {
        turnBlockInto(id, 'paragraph', root).catch(err => toast(err.message, true));
        return;
      }
      const start = t.selectionStart, end = t.selectionEnd, val = t.value;
      const before = val.slice(0, start), after = val.slice(end);
      const nextKind = (b.kind === 'bullet' || b.kind === 'numbered') ? b.kind : 'paragraph';
      const nextLevel = (b.kind === 'bullet' || b.kind === 'numbered') ? (Number(b.level) || 0) : 0;
      (async () => {
        clearTimeout(blockSaveTimers.get(id)); blockDirty.delete(id);
        b.text = before;
        await api(`/api/v1/story-blocks/${id}`, 'PATCH', { text: before });
        const created = await api(`/api/v1/projects/${S.projectId}/story-blocks`, 'POST', { kind: nextKind, text: after, level: nextLevel, after_block_id: id });
        markEdit();
        await loadStoryDoc(true);
        renderOpenStorySurfaces({ force: true, originRoot: root, focusSpec: { type: 'block', id: created.id, pos: 0 }, focusRoot: root });
      })().catch(err => toast(err.message, true));
      return;
    }
    if (e.key === ' ' && !e.ctrlKey && !e.metaKey && !e.altKey && t.dataset.kind !== 'script') {
      const prefix = t.value.slice(0, t.selectionStart);
      if (prefix === t.value.slice(0, t.selectionStart) && t.selectionStart === t.selectionEnd) {
        const m = matchMdShortcutPrefix(prefix + ' ');
        if (m) {
          e.preventDefault();
          const rest = t.value.slice(t.selectionEnd);
          convertBlockShortcut(b, m.kind, m.level, rest, root, m.kind === 'divider' ? 0 : 0).catch(err => toast(err.message, true));
          return;
        }
      }
    }
    if (e.key === 'Backspace' && t.value === '' && t.dataset.kind !== 'script') {
      const list = focusableFieldsInRoot(root);
      const idx = list.indexOf(t);
      const prev = idx > 0 ? list[idx - 1] : null;
      const prevSpec = specForFieldEl(prev);
      e.preventDefault();
      deleteBlockById(id, root, prevSpec).catch(err => toast(err.message, true));
      return;
    }
    if (e.key === 'Tab' && (b.kind === 'bullet' || b.kind === 'numbered')) {
      e.preventDefault();
      const lvl = Math.max(0, Math.min(4, (Number(b.level) || 0) + (e.shiftKey ? -1 : 1)));
      b.level = lvl;
      const pos = t.selectionStart;
      api(`/api/v1/story-blocks/${id}`, 'PATCH', { level: lvl }).catch(err => toast(err.message, true));
      rerenderSingleBlockDom(b, root, { type: 'block', id: b.id, pos }).catch(() => {});
      return;
    }
    if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey && t.dataset.kind !== 'script') {
      const s = t.selectionStart, val = t.value;
      const atEdge = e.key === 'ArrowUp' ? (val.slice(0, s).lastIndexOf('\n') === -1) : (val.slice(t.selectionEnd).indexOf('\n') === -1);
      if (atEdge) {
        if (moveFocusAdjacent(root, t, e.key === 'ArrowUp' ? -1 : 1)) e.preventDefault();
      }
    }
    return;
  }

  if (t.dataset && t.dataset.lineTa) {
    const lineId = t.dataset.lineTa;
    const found = findLineInData(S.storyData, lineId);
    if (!found) return;
    const ln = found.line;
    if (isCtrlEnter) { e.preventDefault(); promptSceneSplit(lineId).catch(err => toast(err.message, true)); return; }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      const start = t.selectionStart, end = t.selectionEnd, val = t.value;
      const before = val.slice(0, start), after = val.slice(end);
      const curKind = t.dataset.kind || ln.kind;
      const nextKind = LINE_NEXT_KIND[curKind] || 'action';
      const docId = lineDocMap()[lineId] || '';
      (async () => {
        clearTimeout(lineSaveTimers.get(lineId)); lineDirty.delete(lineId);
        const body = { kind: curKind, text: before };
        if (curKind === 'character') body.speaker = before.trim().toUpperCase();
        await api(`/api/v1/script-lines/${lineId}`, 'PATCH', body);
        ln.text = before; ln.kind = curKind;
        const created = await appendLineToScene(ln.scene_id, lineId, nextKind, docId, after);
        markEdit();
        const nl = created && created[0];
        const fs = nl ? { type: 'line', id: nl.id, pos: 0 } : null;
        renderOpenStorySurfaces({ force: true, originRoot: root, focusSpec: fs, focusRoot: root });
      })().catch(err => toast(err.message, true));
      return;
    }
    if (e.key === 'Tab') {
      e.preventDefault();
      const curKind = t.dataset.kind || ln.kind;
      let idx = LINE_TAB_ORDER.indexOf(curKind);
      if (idx < 0) idx = 0;
      const nextIdx = (idx + (e.shiftKey ? -1 : 1) + LINE_TAB_ORDER.length) % LINE_TAB_ORDER.length;
      ln.text = t.value;
      changeLineKind(lineId, LINE_TAB_ORDER[nextIdx]).catch(err => toast(err.message, true));
      return;
    }
    if (e.key === 'Backspace' && t.value === '' && t.selectionStart === 0 && t.selectionEnd === 0) {
      const list = focusableFieldsInRoot(root);
      const idx = list.indexOf(t);
      const prev = idx > 0 ? list[idx - 1] : null;
      const prevSpec = specForFieldEl(prev);
      e.preventDefault();
      deleteLineById(lineId, prevSpec, root).catch(err => {
        if (err && err.status === 422) toast(err.message, true); else toast((err && err.message) || 'Could not delete line', true);
      });
      return;
    }
    if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey) {
      const s = t.selectionStart, val = t.value;
      const atEdge = e.key === 'ArrowUp' ? (val.slice(0, s).lastIndexOf('\n') === -1) : (val.slice(t.selectionEnd).indexOf('\n') === -1);
      if (atEdge && moveFocusAdjacent(root, t, e.key === 'ArrowUp' ? -1 : 1)) e.preventDefault();
    }
    return;
  }

  if (t.dataset && t.dataset.scHeading) {
    if (e.key === 'Enter') {
      e.preventDefault();
      flushSceneHeading(t.dataset.scHeading);
      const entry = (S.storyData || []).find(x => x.scene.id === t.dataset.scHeading);
      if (!entry) return;
      const ls = nonSceneLines(entry);
      if (ls.length) {
        const target = qByData(root, '[data-line-ta]', 'data-line-ta', ls[0].id);
        if (target) { target.focus(); autoSize(target); }
      } else {
        const docId = '';
        appendLineToScene(entry.scene.id, '', 'action', docId, '').then(created => {
          const nl = created && created[0];
          renderOpenStorySurfaces({ force: true, originRoot: root, focusSpec: nl ? { type: 'line', id: nl.id, pos: 0 } : { type: 'scene', id: entry.scene.id, pos: 'end' }, focusRoot: root });
        }).catch(err => toast(err.message, true));
      }
    }
    return;
  }

  if (t.dataset && t.dataset.boxTitle) {
    if (e.key === 'Enter') { e.preventDefault(); flushBoxTitle(t.dataset.boxTitle); t.blur(); }
    else if (e.key === 'Escape') { e.stopPropagation(); flushBoxTitle(t.dataset.boxTitle); t.blur(); }
    else if (e.key !== 'Tab') scheduleBoxTitleSave(t.dataset.boxTitle, t.value);
    return;
  }

  if (t.dataset && t.dataset.tcell) {
    const blockId = t.dataset.tcell;
    const r = Number(t.dataset.r), c = Number(t.dataset.c);
    const focusCellAt = (nr, nc) => {
      const tbl = qByData(root, '[data-tbl]', 'data-tbl', blockId);
      if (!tbl) return;
      const cell = Array.from(tbl.querySelectorAll('[data-tcell]')).find(x => Number(x.dataset.r) === nr && Number(x.dataset.c) === nc);
      if (cell) { cell.focus(); try { cell.setSelectionRange(cell.value.length, cell.value.length); } catch { /* ignore */ } }
    };
    const tblEl = t.closest('[data-tbl]');
    if (e.key === 'Tab') {
      e.preventDefault();
      const cells = tblEl ? Array.from(tblEl.querySelectorAll('[data-tcell]')) : [];
      const idx = cells.indexOf(t);
      if (e.shiftKey) { if (idx > 0) cells[idx - 1].focus(); return; }
      if (idx >= 0 && idx < cells.length - 1) { cells[idx + 1].focus(); return; }
      const b = findLocalBlock(blockId);
      if (b) {
        const d = getTableDraft(b);
        const cols = (d.rows[0] || []).length || 2;
        mutateTable(b, root, tt => tt.rows.push(Array(cols).fill('')), { r: d.rows.length, c: 0 }).catch(err => toast(err.message, true));
      }
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      const b = findLocalBlock(blockId);
      if (!b) return;
      const d = getTableDraft(b);
      if (e.shiftKey) { focusCellAt(Math.max(0, r - 1), c); return; }
      if (r < d.rows.length - 1) focusCellAt(r + 1, c);
      else {
        const cols = (d.rows[0] || []).length || 2;
        mutateTable(b, root, tt => tt.rows.push(Array(cols).fill('')), { r: r + 1, c }).catch(err => toast(err.message, true));
      }
      return;
    }
    if (e.key === 'ArrowDown') { e.preventDefault(); focusCellAt(r + 1, c); return; }
    if (e.key === 'ArrowUp') { e.preventDefault(); focusCellAt(Math.max(0, r - 1), c); return; }
  }
}

function handleRootPaste(root, e) {
  const t = e.target;
  const cd = e.clipboardData;
  if (!cd) return;
  const text = cd.getData('text/plain') || '';
  if (!text) return;

  if (t.dataset && t.dataset.blkTa) {
    const nonEmptyLines = text.split(/\r?\n/).filter(l => l.trim());
    const isTsv = nonEmptyLines.length >= 2 && nonEmptyLines.some(l => l.includes('\t'));
    if (nonEmptyLines.length < 2 && !isTsv) return;
    const b = findLocalBlock(t.dataset.blkTa);
    if (!b || t.dataset.kind === 'script') return;
    e.preventDefault();
    (async () => {
      clearTimeout(blockSaveTimers.get(b.id)); blockDirty.delete(b.id);
      let parsed;
      if (isTsv && !text.trim().startsWith('|')) {
        const rows = nonEmptyLines.map(l => l.split('\t').map(c => c.trim()));
        parsed = [{ kind: 'table', text: '', level: 0, table_json: JSON.stringify({ header: true, rows }) }];
      } else parsed = markdownTextToBlocks(text);
      if (!parsed.length) return;
      let lastId = b.id;
      const lastFocusPos = 'end';
      if (t.value.trim() === '') {
        const first = parsed[0];
        const body = { kind: first.kind, text: first.text || '', level: first.level || 0 };
        if (first.kind === 'table') body.table_json = first.table_json || tableJsonString(defaultTableData());
        const upd = await api(`/api/v1/story-blocks/${b.id}`, 'PATCH', body);
        if (upd && upd.id) Object.assign(b, upd);
        const rest = parsed.slice(1);
        if (rest.length) {
          const rb = await api('/api/v1/story-docs/blocks-batch', 'POST', { project_id: S.projectId, after_block_id: b.id, blocks: rest });
          const rows = (rb && rb.blocks) || [];
          if (rows.length) lastId = rows[rows.length - 1].id;
        }
      } else {
        const rb = await api('/api/v1/story-docs/blocks-batch', 'POST', { project_id: S.projectId, after_block_id: b.id, blocks: parsed });
        const rows = (rb && rb.blocks) || [];
        if (rows.length) lastId = rows[rows.length - 1].id;
      }
      tableDrafts.delete(b.id);
      markEdit();
      await loadStoryDoc(true);
      const lastBlock = findLocalBlock(lastId);
      let fs = { type: 'block', id: lastId, pos: lastFocusPos };
      if (lastBlock && lastBlock.kind === 'table') fs = { type: 'cell', blockId: lastId, r: 0, c: 0 };
      else if (lastBlock && lastBlock.kind === 'divider') fs = { type: 'div', id: lastId };
      renderOpenStorySurfaces({ force: true, originRoot: root, focusSpec: fs, focusRoot: root });
      toast(`Pasted ${parsed.length} block${parsed.length === 1 ? '' : 's'}`);
    })().catch(err => toast(err.message, true));
    return;
  }

  if (t.dataset && t.dataset.tcell) {
    if (!text.includes('\n') && !text.includes('\t')) return;
    e.preventDefault();
    const b = findLocalBlock(t.dataset.tcell);
    if (!b) return;
    const lines = text.replace(/\r\n?/g, '\n').split('\n').filter((l, i, arr) => !(i === arr.length - 1 && !l.trim()));
    let grid;
    if (lines.some(l => l.trim().startsWith('|')) && lines.length > 1) {
      grid = lines.filter(l => !/^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/.test(l)).map(l => l.trim().replace(/^\||\|$/g, '').split('|').map(s => s.trim()));
    } else grid = lines.map(l => l.split('\t'));
    const startR = Number(t.dataset.r), startC = Number(t.dataset.c);
    (async () => {
      try {
        await mutateTable(b, root, d => {
          for (let r = 0; r < grid.length; r++) {
            const rr = startR + r;
            while (d.rows.length <= rr) d.rows.push([]);
            for (let c = 0; c < grid[r].length; c++) {
              while (d.rows[rr].length <= startC + c) d.rows[rr].push('');
              d.rows[rr][startC + c] = grid[r][c];
            }
          }
          const maxCols = Math.max(...d.rows.map(r => r.length), 1);
          d.rows = d.rows.map(r => { const c = r.slice(); while (c.length < maxCols) c.push(''); return c; });
        }, { r: startR, c: startC });
        toast(`Pasted ${grid.length} row${grid.length === 1 ? '' : 's'} into table`);
      } catch (err) { toast(err.message, true); }
    })();
    return;
  }

  if (t.dataset && t.dataset.lineTa) {
    const nonEmpty = text.split(/\r?\n/).filter(l => l.trim());
    if (nonEmpty.length < 2) return;
    e.preventDefault();
    const lineId = t.dataset.lineTa;
    const found = findLineInData(S.storyData, lineId);
    if (!found) return;
    const ln = found.line;
    const items = parseScreenplayPaste(text);
    if (!items.length) return;
    const docId = lineDocMap()[lineId] || '';
    (async () => {
      clearTimeout(lineSaveTimers.get(lineId)); lineDirty.delete(lineId);
      let lastCreated = [];
      if (t.value.trim() === '' && items[0].kind !== 'scene') {
        const first = items[0];
        const body = { kind: first.kind, text: first.text, speaker: first.speaker || '' };
        const upd = await api(`/api/v1/script-lines/${lineId}`, 'PATCH', body);
        ln.kind = first.kind; ln.text = first.text; ln.speaker = body.speaker;
        if (upd && upd.rev) ln.rev = upd.rev;
        const rest = items.slice(1);
        if (rest.length) {
          const r = await api(`/api/v1/projects/${S.projectId}/lines`, 'POST', { scene_id: ln.scene_id, after_line_id: lineId, lines: rest, doc_id: docId });
          lastCreated = (r && r.lines) || [];
        }
      } else {
        const r = await api(`/api/v1/projects/${S.projectId}/lines`, 'POST', { scene_id: ln.scene_id, after_line_id: lineId, lines: items, doc_id: docId });
        lastCreated = (r && r.lines) || [];
      }
      markEdit();
      const focusLine = lastCreated.length ? lastCreated[lastCreated.length - 1] : ln;
      try { if (window.__appActions && window.__appActions.refreshBundle) await window.__appActions.refreshBundle(); } catch (e) { console.error(e); }
      await Promise.allSettled([loadStoryData(), loadStoryDoc(true)]);
      renderOpenStorySurfaces({ force: true, focusSpec: { type: 'line', id: focusLine.id, pos: 0 } });
      dispatchCanvasRefresh();
      toast(`Added ${items.length} script lines`);
    })().catch(err => toast(err.message, true));
  }
}

// ---------------- Block drag & drop ----------------

function bindDragReorderEvents(root) {
  root.addEventListener('dragstart', e => {
    const grip = e.target.closest('[data-blk-grip]');
    if (!grip || !root.contains(grip)) return;
    blockDragId = grip.dataset.blkGrip;
    e.dataTransfer.effectAllowed = 'move';
    try { e.dataTransfer.setData('text/plain', blockDragId); } catch { /* ignore */ }
    const wrap = grip.closest('[data-blk]');
    if (wrap) setTimeout(() => wrap.classList.add('st-dragging'), 0);
  });
  root.addEventListener('dragend', e => {
    const grip = e.target.closest('[data-blk-grip]');
    if (!grip) return;
    blockDragUntil = Date.now() + 250;
    blockDragId = '';
    root.querySelectorAll('.st-blk.st-dragging, .st-blk.drop-before, .st-blk.drop-after').forEach(el => el.classList.remove('st-dragging', 'drop-before', 'drop-after'));
  });
  root.addEventListener('dragover', e => {
    if (!blockDragId) return;
    const target = e.target.closest('.st-blk[data-blk]');
    if (!target || !root.contains(target) || target.dataset.blk === blockDragId) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    root.querySelectorAll('.st-blk.drop-before, .st-blk.drop-after').forEach(el => el.classList.remove('drop-before', 'drop-after'));
    const r = target.getBoundingClientRect();
    target.classList.add(e.clientY < r.top + r.height / 2 ? 'drop-before' : 'drop-after');
  });
  root.addEventListener('dragleave', e => {
    if (!blockDragId) return;
    if (e.relatedTarget && root.contains(e.relatedTarget)) return;
    root.querySelectorAll('.st-blk.drop-before, .st-blk.drop-after').forEach(el => el.classList.remove('drop-before', 'drop-after'));
  });
  root.addEventListener('drop', async e => {
    if (!blockDragId) return;
    const target = e.target.closest('.st-blk[data-blk]');
    if (!target || target.dataset.blk === blockDragId) return;
    e.preventDefault();
    const movingId = blockDragId;
    blockDragId = '';
    const before = target.classList.contains('drop-before');
    root.querySelectorAll('.st-blk.drop-before, .st-blk.drop-after, .st-blk.st-dragging').forEach(el => el.classList.remove('drop-before', 'drop-after', 'st-dragging'));
    try { await reorderBlockByDrop(movingId, target.dataset.blk, before); } catch (err) { toast(err.message, true); }
  });
}

// ---------------- Datalist & floating panel ----------------

function ensureDatalistAndAttach(root) {
  if (!root) return;
  let dl = root.querySelector('datalist[data-cast-list]');
  const id = root.id === 'floating-story' ? 'st-cast-list-float' : 'st-cast-list-full';
  const names = new Set();
  ((S.bundle && S.bundle.characters) || []).forEach(c => { if (c.name) names.add(c.name.toUpperCase()); });
  for (const entry of (S.storyData || [])) {
    for (const l of (entry.lines || [])) if (l.kind === 'character' && (l.speaker || l.text)) names.add(String(l.speaker || l.text).trim().toUpperCase());
  }
  const optsHtml = Array.from(names).filter(Boolean).sort().map(n => `<option value="${esc(n)}"></option>`).join('');
  if (!dl) {
    dl = document.createElement('datalist');
    dl.dataset.castList = '1';
    dl.id = id;
    root.appendChild(dl);
  }
  dl.id = id;
  dl.innerHTML = optsHtml;
  root.querySelectorAll('[data-line-ta]').forEach(ta => {
    if ((ta.dataset.kind || '') === 'character') ta.setAttribute('list', dl.id);
    else if (ta.getAttribute('list') === dl.id) ta.removeAttribute('list');
  });
}

function defaultFsGeom() {
  return {
    width: Math.min(600, Math.max(480, Math.round(window.innerWidth * 0.34))),
    height: Math.min(780, Math.max(440, Math.round(window.innerHeight * 0.74))),
    left: Math.max(72, Math.min(140, window.innerWidth - 660)),
    top: 86,
  };
}

function clampFsGeom(g) {
  const vw = window.innerWidth || 1200, vh = window.innerHeight || 800;
  const minW = Math.min(360, vw - 16), minH = Math.min(300, vh - 24);
  const w = Math.max(minW, Math.min(Number(g.width) || 560, vw - 12));
  const h = Math.max(minH, Math.min(Number(g.height) || 560, vh - 16));
  let left = Number(g.left); if (!Number.isFinite(left)) left = defaultFsGeom().left;
  let top = Number(g.top); if (!Number.isFinite(top)) top = 86;
  left = Math.max(4, Math.min(left, vw - w - 4));
  top = Math.max(4, Math.min(top, vh - h - 4));
  return { left: Math.round(left), top: Math.round(top), width: Math.round(w), height: Math.round(h) };
}

function loadFsGeom() {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(FS_GEOM_KEY) || '{}') || {}; } catch { saved = {}; }
  return clampFsGeom({ ...defaultFsGeom(), ...saved });
}

function applyFsGeom(panel, g) {
  panel.style.left = g.left + 'px';
  panel.style.top = g.top + 'px';
  panel.style.width = g.width + 'px';
  panel.style.height = g.height + 'px';
  panel.style.right = 'auto';
  panel.style.bottom = 'auto';
  panel.style.transform = 'none';
}

function saveFsGeom(panel) {
  if (!panel || panel.classList.contains('hidden')) return;
  const r = panel.getBoundingClientRect();
  if (!r.width || !r.height) return;
  try { localStorage.setItem(FS_GEOM_KEY, JSON.stringify(clampFsGeom({ left: r.left, top: r.top, width: r.width, height: r.height }))); } catch { /* ignore */ }
}

function ensureFloatingPanel() {
  let panel = document.getElementById('floating-story');
  if (!panel) {
    panel = document.createElement('div');
    panel.id = 'floating-story';
    document.body.appendChild(panel);
  }
  panel.classList.add('floating-panel', 'story-float', 'flick-light', 'floating-story');
  if (!panel.dataset.stShell) {
    panel.dataset.stShell = '1';
    panel.innerHTML = `
      <div class="fs-drag-bar" id="fs-drag-handle">
        <span class="fs-grip-dots" aria-hidden="true">⠿</span>
        <span class="fs-drag-title">Story</span>
        <span style="flex:1"></span>
        <button type="button" class="fs-hbtn" data-tact="fs-reload" title="Reload Story">↻</button>
        <button type="button" class="fs-hbtn" data-tact="fs-open-tab" title="Open full Story tab" aria-label="Open full Story tab">${icon('story', 14)}</button>
        <button type="button" class="fs-hbtn" data-tact="fs-close" title="Close floating Story" aria-label="Close">${icon('x', 14)}</button>
      </div>
      <div class="fs-body-wrap" data-fs-body></div>
      ${['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'].map(d => `<div class="fs-rs fs-rs-${d}" data-rs="${d}" aria-hidden="true"></div>`).join('')}
    `;
    bindSharedInstanceEvents(panel);
    bindDragReorderEvents(panel);
    panel.querySelectorAll('.fs-rs').forEach(rs => {
      rs.addEventListener('pointerdown', e => startFsResize(panel, e, rs.dataset.rs));
    });
  }
  return panel;
}

function startFsResize(panel, e, dir) {
  e.preventDefault();
  e.stopPropagation();
  if (dir === 'n' || dir === 's' || dir === 'e' || dir === 'w') e.preventDefault();
  const r = panel.getBoundingClientRect();
  const start = { x: e.clientX, y: e.clientY, l: r.left, t: r.top, w: r.width, h: r.height };
  const vw = window.innerWidth, vh = window.innerHeight;
  const minW = Math.min(360, vw - 16), minH = Math.min(300, vh - 24);
  panel.classList.add('fs-resizing');

  const onMove = ev => {
    const dx = ev.clientX - start.x, dy = ev.clientY - start.y;
    let l = start.l, t = start.t, w = start.w, h = start.h;
    if (dir.includes('e')) w = Math.max(minW, Math.min(start.w + dx, vw - start.l - 4));
    if (dir.includes('s')) h = Math.max(minH, Math.min(start.h + dy, vh - start.t - 4));
    if (dir.includes('w')) { w = Math.max(minW, Math.min(start.w - dx, start.l + start.w - 4)); l = start.l + (start.w - w); }
    if (dir.includes('n')) { h = Math.max(minH, Math.min(start.h - dy, start.t + start.h - 4)); t = start.t + (start.h - h); }
    applyFsGeom(panel, { left: l, top: t, width: w, height: h });
  };
  const onUp = () => {
    window.removeEventListener('pointermove', onMove, true);
    window.removeEventListener('pointerup', onUp, true);
    window.removeEventListener('pointercancel', onUp, true);
    panel.classList.remove('fs-resizing');
    saveFsGeom(panel);
  };
  window.addEventListener('pointermove', onMove, true);
  window.addEventListener('pointerup', onUp, true);
  window.addEventListener('pointercancel', onUp, true);
}

function renderFloatingContent(opts = {}) {
  const panel = ensureFloatingPanel();
  const host = panel.querySelector('[data-fs-body]');
  if (!host) return;
  const prevScroller = host.querySelector('.fs-doc-scroll');
  const prevTop = prevScroller ? prevScroller.scrollTop : 0;
  const seq = (panel._sbSeq = (panel._sbSeq || 0) + 1);
  let inner = `<div class="fs-switch-row">
    ${modeSwitchHtml(floatMode)}
    <div class="st-top-actions">
      <button type="button" class="st-top-btn st-doc-menu-btn" data-exm-anchor="1" data-tact="docmenu" title="Document menu" aria-label="Document menu">${slidersSvg()}</button>
    </div>
  </div>`;
  if (floatMode === 'storyboard') {
    inner += `<div class="story-sb-embed fs-sb-embed" data-sb-mount></div>`;
    host.innerHTML = inner;
    renderEmbeddedStoryboard(host.querySelector('[data-sb-mount]'), panel, seq);
    return;
  }
  inner += `<div class="fs-doc-scroll st-doc-body" data-doc-body></div>`;
  host.innerHTML = inner;
  renderDocBodyInRoot(panel);
  ensureDatalistAndAttach(panel);
  const scroller = host.querySelector('.fs-doc-scroll');
  if (scroller && opts.preserveScroll !== false) scroller.scrollTop = prevTop;
}

export async function toggleFloatingStory(forceShow) {
  const panel = ensureFloatingPanel();
  const show = forceShow !== undefined ? !!forceShow : panel.classList.contains('hidden');
  if (!show) {
    saveFsGeom(panel);
    panel.classList.add('hidden');
    closeSlashMenu();
    return;
  }
  applyFsGeom(panel, loadFsGeom());
  panel.classList.remove('hidden');
  if (!S.storyData || !docBundle || docBundlePid !== S.projectId) {
    await Promise.allSettled([loadStoryData(), loadStoryDoc(true)]);
  }
  applyFsGeom(panel, loadFsGeom());
  renderFloatingContent();
}

export async function refreshFloatingStory() {
  const panel = document.getElementById('floating-story');
  if (!panel || panel.classList.contains('hidden')) return;
  await Promise.allSettled([loadStoryData(), loadStoryDoc(true)]);
  if (floatMode !== 'script') return;
  if (rootHasFocusedInput(panel)) { panel.dataset.stPendingSync = '1'; return; }
  renderFloatingContent({ preserveScroll: true });
}

// ---------------- Global story events (bound once) ----------------

function initGlobalStoryListeners() {
  if (window.__storyBound) return;
  window.__storyBound = true;

  let refreshTimer = null;
  window.addEventListener('flick:refresh-story', () => {
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(async () => {
      if (!S.projectId) return;
      await Promise.allSettled([loadStoryData(), loadStoryDoc(true)]);
      renderOpenStorySurfaces({ force: false });
    }, 800);
  });

  window.addEventListener('flick:open-story-import', () => { openImportModal(); });

  window.addEventListener('flick:story-jump', e => {
    const d = (e && e.detail) || {};
    handleStoryJump(d).catch(() => {});
  });

  window.addEventListener('flick:escape', () => {
    closeSlashMenu();
    closeExtMenus();
    outlinePinned = false;
    document.querySelectorAll('.st-outline-flyout').forEach(el => el.classList.add('hidden'));
    const on = document.body.classList.contains('focus-mode');
    document.querySelectorAll('[data-tact="focus"]').forEach(b => b.classList.toggle('active', on));
  });

  document.addEventListener('mousedown', e => {
    if (slashMenuEl && !slashMenuEl.contains(e.target)) {
      if (slashState) flushBlockSave(slashState.blockId);
      closeSlashMenu();
    }
  });

  window.addEventListener('mouseup', () => {
    const panel = document.getElementById('floating-story');
    if (panel && !panel.classList.contains('hidden')) saveFsGeom(panel);
  });

  let winResizeT = null;
  window.addEventListener('resize', () => {
    clearTimeout(winResizeT);
    winResizeT = setTimeout(() => {
      const panel = document.getElementById('floating-story');
      if (panel && !panel.classList.contains('hidden')) applyFsGeom(panel, loadFsGeom());
    }, 120);
  });
}

initGlobalStoryListeners();

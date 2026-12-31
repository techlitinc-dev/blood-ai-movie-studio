import { api, esc, icon, toast, openModal, closeModal, mediaUrl, readFileAsB64 } from './api.js';
import { S } from './state.js';
import { showExtMenu } from './ui_ext.js';
import { openGlobalMemoryModal } from './share_shell.js';
import { modelCostRangeLabel, estimateModelCostMicros, formatUsdMicros, formatMoneyMicros, modelUnavailableHint, openExploreStylesModal } from './cv_image_studio.js';
import { CURATED_STYLES } from './curated_styles.js';
import { CV, imageUrlForNode } from './cv_util.js';
import { openSceneInCanvas, openSceneInStoryboard, openSceneInStory } from './scene_links.js';

let chatFetchBusy = false;
let lastMsgSig = '';
let pendingMsgDraw = false;
const approvalDetailCache = {};

let extraContextNodeIds = new Set();
let excludedNodeIds = S.chatCtxExcluded instanceof Set ? S.chatCtxExcluded : new Set();
let extraAssetRefs = [];
let lastChipSig = '';
let lastBadgeCount = -1;

const nodeCache = new Map();
let cacheProjectId = '';
const sceneCanvasCache = new Map();
const gensCache = new Map();
let gensFetchPromise = null;
let gensFetchTs = 0;

let mentionState = null;
let mentionNodes = [];
let mentionNodesScene = '';
let mentionFlat = [];
let mentionFocusIdx = 0;
let mentionSubMenu = null;
let changeStyleMode = false;
let changeStylePresetId = (CURATED_STYLES[0] && CURATED_STYLES[0].id) || '';

const PERSONAS = [
  ['director', 'Film Director'], ['storybuilder', 'Storybuilder'], ['dp', 'Director of Photography'],
  ['production_designer', 'Production Designer'], ['acting', 'Acting Coach'], ['editor', 'Film Editor'],
];

function ensureProjectScopedCaches() {
  const pid = S.projectId || '';
  if (pid !== cacheProjectId) {
    cacheProjectId = pid;
    nodeCache.clear();
    sceneCanvasCache.clear();
    gensCache.clear();
    gensFetchPromise = null;
    extraContextNodeIds = new Set();
    excludedNodeIds = new Set();
    S.chatCtxExcluded = excludedNodeIds;
    extraAssetRefs = [];
    mentionNodes = [];
    mentionNodesScene = '';
  }
  if (!(S.chatCtxExcluded instanceof Set)) S.chatCtxExcluded = new Set();
  if (excludedNodeIds !== S.chatCtxExcluded) {
    S.chatCtxExcluded.forEach(id => excludedNodeIds.add(id));
    S.chatCtxExcluded = excludedNodeIds;
  }
}

function parseMeta(m) {
  try {
    const v = m && m.meta_json ? JSON.parse(m.meta_json) : {};
    return v && typeof v === 'object' ? v : {};
  } catch { return {}; }
}

function msgSignature(list) {
  return (list || []).map(m => `${m.id}:${m.status}:${(m.text || '').length}:${(m.meta_json || '').length}`).join('|');
}

function scenesList() {
  return (S.sceneTiles || []).map(t => (t && t.row) ? t.row : t).filter(Boolean);
}

function sceneShortLabel(sid) {
  const sc = scenesList().find(s => s.id === sid);
  return sc ? `Scene ${sc.scene_num}` : 'Scene';
}

function cacheNodes(nodes) {
  (nodes || []).forEach(n => { if (n && n.id) nodeCache.set(n.id, n); });
}

function allCachedNodes() {
  const out = new Map(nodeCache);
  if (S.canvasData && Array.isArray(S.canvasData.nodes)) {
    S.canvasData.nodes.forEach(n => { if (n && n.id) out.set(n.id, n); });
  }
  sceneCanvasCache.forEach(entry => {
    (entry.data?.nodes || []).forEach(n => { if (n && n.id && !out.has(n.id)) out.set(n.id, n); });
  });
  return Array.from(out.values());
}

function findNodeById(nid) {
  if (!nid) return null;
  return nodeCache.get(nid) || (S.canvasData?.nodes || []).find(n => n.id === nid) || null;
}

function findTakeById(tid) {
  if (!tid) return null;
  const local = (S.canvasData?.takes || []).find(t => t.id === tid);
  if (local) return local;
  for (const entry of sceneCanvasCache.values()) {
    const t = (entry.data?.takes || []).find(x => x.id === tid);
    if (t) return t;
  }
  return null;
}

function findShotById(shotId) {
  if (!shotId) return null;
  const s = (S.canvasData?.shots || []).find(x => (x.row || x).id === shotId);
  return s ? (s.row || s) : null;
}

function nodeThumbUrl(n) {
  if (!n) return '';
  const direct = n.thumb_path || n.asset_path || '';
  if (direct && !String(direct).startsWith('data:')) return mediaUrl(direct);
  if (n.kind === 'shot_card') {
    const svRaw = (S.canvasData?.shots || []).find(x => (x.row || x).id === n.ref_id);
    const svRow = svRaw ? (svRaw.row || svRaw) : null;
    const t = svRow ? (findTakeById(svRow.frame_take_id) || findTakeById(svRow.sketch_take_id)) : null;
    if (t && (t.thumb_path || t.asset_path)) return mediaUrl(t.thumb_path || t.asset_path);
    if (svRaw && (svRaw.frame_asset || svRaw.video_asset)) return mediaUrl(svRaw.frame_asset || svRaw.video_asset);
    if (svRow && (svRow.frame_asset || svRow.video_asset)) return mediaUrl(svRow.frame_asset || svRow.video_asset);
    return '';
  }
  if (n.kind === 'gen_frame' || n.kind === 'gen_video') {
    const t = findTakeById(n.ref_id);
    if (t && (t.thumb_path || t.asset_path)) return mediaUrl(t.thumb_path || t.asset_path);
  }
  if (n.kind === 'character_card') {
    const c = ((S.bundle && S.bundle.characters) || []).find(c => c.id === n.ref_id);
    return c ? mediaUrl(c.sheet_path || c.face_path) : '';
  }
  if (n.kind === 'prop_card') {
    const p = ((S.bundle && S.bundle.props) || []).find(p => p.id === n.ref_id);
    return p ? mediaUrl(p.asset_path) : '';
  }
  if (n.kind === 'location_card') {
    const pl = S.locPlatesCache[n.ref_id] || S.platesByLoc[n.ref_id] || [];
    const p0 = pl.find(p => p.angle_code === 'master_clean') || pl[0];
    return p0 ? mediaUrl(p0.asset_path) : '';
  }
  if (n.kind === 'image_ref' || n.kind === 'sketch') {
    const p = n.ref_id || n.body || '';
    if (p.startsWith('/media/') || p.startsWith('data/media/') || p.startsWith('http')) return mediaUrl(p);
  }
  return '';
}

function nodeIconName(n) {
  const k = n ? n.kind : '';
  if (k === 'section') return 'folder';
  if (k === 'text_note') return 'type';
  if (k === 'character_card') return 'cast';
  if (k === 'location_card') return 'map';
  if (k === 'prop_card') return 'image';
  if (k === 'shot_card') return 'film';
  if (k === 'gen_video' || k === 'video_ref') return 'video';
  if (k === 'audio_ref') return 'audio';
  return 'image';
}

function nodeShortTitle(n, maxLen = 18) {
  if (!n) return 'Canvas node';
  let t = (n.title || '').trim();
  if (!t) {
    t = (n.body || '').replace(/\s+/g, ' ').trim();
  }
  if (!t) t = n.kind === 'shot_card' ? 'Shot card' : n.kind === 'section' ? 'Section' : 'Canvas node';
  return t.length > maxLen ? t.slice(0, maxLen - 1) + '…' : t;
}

function nodeKindLabel(n) {
  const map = {
    section: 'Section', text_note: 'Note', character_card: 'Character', location_card: 'Location',
    prop_card: 'Prop', shot_card: 'Shot', gen_frame: 'Image', gen_video: 'Video',
    image_ref: 'Reference', video_ref: 'Video ref', audio_ref: 'Audio',
  };
  return (n && map[n.kind]) || 'Canvas node';
}

function effectiveContextNodeIds() {
  ensureProjectScopedCaches();
  const selected = Array.from(S.canvasSel || []);
  const activeSelected = selected.filter(id => !excludedNodeIds.has(id));
  const extras = Array.from(extraContextNodeIds).filter(id => !excludedNodeIds.has(id) && !activeSelected.includes(id));
  return { selected, activeSelected, extras, all: [...activeSelected, ...extras] };
}

async function fetchSceneCanvas(sceneId, force = false) {
  if (!sceneId) return null;
  const cached = sceneCanvasCache.get(sceneId);
  if (!force && cached && Date.now() - cached.ts < 60000) return cached.data;
  const data = await api(`/api/v1/canvases/by-scene/${sceneId}`);
  sceneCanvasCache.set(sceneId, { ts: Date.now(), data });
  cacheNodes(data?.nodes || []);
  return data;
}

async function ensureGensFetched(force = false) {
  if (!S.projectId) return [];
  if (!force && Date.now() - gensFetchTs < 15000) return Array.from(gensCache.values());
  if (gensFetchPromise) return gensFetchPromise;
  gensFetchPromise = api(`/api/v1/projects/${S.projectId}/generations`).then(list => {
    (Array.isArray(list) ? list : (list?.items || [])).forEach(g => gensCache.set(g.id, g));
    gensFetchTs = Date.now();
    gensFetchPromise = null;
    return Array.from(gensCache.values());
  }).catch(() => { gensFetchPromise = null; return Array.from(gensCache.values()); });
  return gensFetchPromise;
}

export async function initChatsForProject() {
  ensureProjectScopedCaches();
  S.chats = await api(`/api/v1/projects/${S.projectId}/chats`).catch(() => []);
  const threads = Array.isArray(S.chats) ? S.chats : (S.chats?.items || []);
  S.chats = threads;
  if (threads.length && (!S.activeChatId || !threads.some(c => c.id === S.activeChatId))) {
    S.activeChatId = threads[threads.length - 1].id;
  }
  if (!threads.length) S.activeChatId = null;
  lastMsgSig = '';
  pendingMsgDraw = false;
  S.chatMessages = [];
  if (S.activeChatId) {
    try {
      const ms = await api(`/api/v1/chats/${S.activeChatId}/messages`);
      S.chatMessages = Array.isArray(ms) ? ms : (ms?.items || []);
    } catch { S.chatMessages = []; }
    lastMsgSig = msgSignature(S.chatMessages);
  }
  lastBadgeCount = -1;
  updateApprovalBadges();
}

function bellInnerHtml() {
  const n = (S.approvals || []).length;
  return `${icon('bell', 14)}${n ? `<span class="notif-badge">${n}</span>` : ''}`;
}

function updateApprovalBadges() {
  const n = (S.approvals || []).length;
  const bell = document.getElementById('chat-appr-bell');
  if (bell && n !== lastBadgeCount) bell.innerHTML = bellInnerHtml();
  lastBadgeCount = n;
  const tb = document.getElementById('tb-appr-badge');
  if (tb) {
    tb.style.display = n ? 'flex' : 'none';
    tb.textContent = String(n);
  }
}

function composerHtml(isSide, mode) {
  const taStyle = isSide
    ? 'width:100%;background:transparent;border:none;color:#e8e5df;font-size:12.5px;min-height:38px;max-height:110px;resize:none;outline:none;font-family:inherit'
    : 'width:100%;background:transparent;border:none;color:var(--text-0);font-size:12.5px;min-height:44px;max-height:110px;resize:none;outline:none;font-family:inherit';
  const quickChipsHtml = isSide ? '' : `<div class="chat-quick-row" role="group" aria-label="Quick actions">
      <button type="button" class="chat-qa-chip" data-qa="cast-script" title="Create Character and Location bible rows from script speakers and scene headings">Build cast from script</button>
      <button type="button" class="chat-qa-chip" data-qa="sync-cards" title="Fix Scene References character cards on the active scene canvas to actual scene cast">Sync cast cards on canvas</button>
      <button type="button" class="chat-qa-chip" data-qa="sync-cut" title="Non-destructively sync the active scene's cut in the timeline">Sync scene cut</button>
      <button type="button" class="chat-qa-chip" data-qa="continuity" title="Open Continuity & 180° Axis report">Check continuity</button>
      <button type="button" class="chat-qa-chip" data-qa="plan-shots" title="Ask Director to plan shots for this scene">Plan shots</button>
      <button type="button" class="chat-qa-chip" data-qa="make-frames" title="Ask Director to make storyboard frames">Make frames</button>
    </div>`;
  return `<div id="chat-composer-zone" class="ag-composer-zone ${isSide ? 'flick-side-input' : 'chat-input-area'}">
    ${quickChipsHtml}
    <div id="chat-chips-strip" class="ag-chips-strip"></div>
    ${changeStyleMode ? changeStyleBannerHtml() : ''}
    <div class="chat-box ${isSide ? 'flick-chat-box' : ''}">
      <textarea id="chat-textarea" placeholder="${isSide ? 'Direct a shot, write a scene… @ to mention' : 'Direct the film… @ to mention a scene or character'}" style="${taStyle}"></textarea>
    </div>
    <div class="chat-tools-row" style="align-items:center;margin-top:5px;gap:3px">
      <button class="cv-plain-btn" id="chat-attach-btn" title="Attach node or file reference" style="padding:4px 6px"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M21.4 11.05l-9.19 9.19a6 6 0 01-8.49-8.49l9.19-9.19a4 4 0 015.66 5.66l-9.2 9.19a2 2 0 01-2.83-2.83l8.49-8.48"/></svg></button>
      <input type="file" id="chat-attach-file" accept="image/*,video/*,audio/*" style="display:none">
      <button class="cv-plain-btn" id="chat-at-btn" title="Mention section, node, scene or Agent memory" style="font-size:15px;padding:3px 7px">@</button>
      <button class="cv-plain-btn ${changeStyleMode ? 'active' : ''}" id="chat-style-mode-btn" title="Change Style mode" style="padding:4px 6px">${icon('draw', 15)}</button>
      <button class="cv-plain-btn" id="chat-memory-btn" title="Agent memory" style="padding:4px 6px"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/><path d="M9 7h7M9 11h5"/></svg></button>
      ${isSide ? `<button class="cv-plain-btn" id="chat-persona-btn" title="Agent persona (${esc(S.chatPersona)})" style="padding:4px 6px">${icon('spark', 15)}</button>` : ''}
      ${!isSide ? `<select class="sel" id="chat-mode-sel" style="width:auto;font-size:10.5px;padding:2px 6px" title="Approval policy">${approvalModeOpts(mode)}</select>` : ''}
      <div style="flex:1"></div>
      ${isSide ? `<select class="chat-auto-sel" id="chat-mode-sel" title="Approval policy">${approvalModeOpts(mode)}</select>
      <button class="chat-send-round" id="chat-send-btn" title="Send (Enter)" style="background:#181818;color:#ffffff">↑</button>
      <button class="chat-mic-round" id="chat-mic-btn" title="Speak your idea" style="width:32px;height:32px;margin:4px -2px -4px 2px"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#111" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg></button>` : `<button class="btn primary sm" id="chat-send-btn" title="Send (Enter)">Send ⏎</button>`}
    </div>
  </div>`;
}

function changeStyleBannerHtml() {
  return `<div class="cs-chat-style-banner" id="chat-cs-banner">
    <span class="cs-chat-style-badge">Change Style Mode</span>
    <select id="chat-cs-style-sel" class="sel" title="Style preset to apply">
      ${CURATED_STYLES.map(s => `<option value="${esc(s.id)}" ${s.id === changeStylePresetId ? 'selected' : ''}>${esc(s.name)} · ${esc(s.category)}</option>`).join('')}
    </select>
    <button type="button" class="btn ghost sm" id="chat-cs-browse-btn" style="font-size:10.5px;padding:2px 6px">Browse…</button>
    <button type="button" class="btn ghost sm" id="chat-cs-off-btn" title="Exit Change Style mode" style="font-size:11px;padding:1px 5px">×</button>
    <div class="cs-chat-style-hint">Attach or select an image on canvas, optionally describe tweaks, then Send</div>
  </div>`;
}

function syncStyleModeBanner() {
  const zone = document.getElementById('chat-composer-zone');
  if (zone) {
    const old = zone.querySelector('#chat-cs-banner');
    if (old) old.remove();
    if (changeStyleMode) {
      const tmp = document.createElement('div');
      tmp.innerHTML = changeStyleBannerHtml();
      const el = tmp.firstElementChild;
      const chips = zone.querySelector('#chat-chips-strip');
      if (chips && chips.nextSibling) zone.insertBefore(el, chips.nextSibling);
      else zone.insertBefore(el, zone.firstChild);
    }
  }
  const btn = document.getElementById('chat-style-mode-btn');
  if (btn) btn.classList.toggle('active', changeStyleMode);
  bindStyleModeControls();
}

function bindStyleModeControls() {
  const btn = document.getElementById('chat-style-mode-btn');
  if (btn) btn.onclick = (e) => { e.stopPropagation(); changeStyleMode = !changeStyleMode; syncStyleModeBanner(); };
  const sel = document.getElementById('chat-cs-style-sel');
  if (sel) sel.onchange = () => { changeStylePresetId = sel.value; };
  const off = document.getElementById('chat-cs-off-btn');
  if (off) off.onclick = (e) => { e.stopPropagation(); changeStyleMode = false; syncStyleModeBanner(); };
  const br = document.getElementById('chat-cs-browse-btn');
  if (br) br.onclick = (e) => {
    e.stopPropagation();
    openExploreStylesModal({ projectId: S.projectId, onApplied: async () => { toast('Project style updated'); } });
  };
}

async function runQuickAction(kind, btn) {
  if (!S.projectId && kind !== 'continuity') { toast('Open a project first', true); return; }
  const setBusy = (on) => { if (btn) { btn.disabled = on; btn.classList.toggle('busy', on); } };
  if (kind === 'cast-script') {
    setBusy(true);
    try {
      const r = await api(`/api/v1/projects/${S.projectId}/bootstrap-from-script`, 'POST', { create_props: false });
      toast(r.message || `Cast & locations ready: ${r.characters_created || 0} new characters, ${r.locations_created || 0} new locations`, false, 6000);
      if (window.__appActions && window.__appActions.refreshBundle) await window.__appActions.refreshBundle();
      else S.bundle = await api(`/api/v1/projects/${S.projectId}`);
      window.dispatchEvent(new CustomEvent('flick:refresh-canvas'));
    } catch (e) { toast(e.message || 'Cast bootstrap failed', true, 5000); }
    finally { setBusy(false); }
    return;
  }
  if (kind === 'sync-cards') {
    if (!S.activeSceneId) { toast('Select an active scene first', true); return; }
    setBusy(true);
    try {
      await api(`/api/v1/scenes/${S.activeSceneId}/sync-reference-cards`, 'POST');
      toast('Updated scene reference cards to actual scene cast');
      window.dispatchEvent(new CustomEvent('flick:refresh-canvas'));
      if (window.__appActions && window.__appActions.triggerPoll) window.__appActions.triggerPoll();
    } catch (e) { toast(e.message || 'Could not sync cast cards', true, 5000); }
    finally { setBusy(false); }
    return;
  }
  if (kind === 'sync-cut') {
    if (!S.activeSceneId) { toast('Select an active scene first', true); return; }
    setBusy(true);
    try {
      const r = await api(`/api/v1/projects/${S.projectId}/timeline/sync`, 'POST', {
        scope: 'scene', scope_id: S.activeSceneId, use_sketches: true, include_manually_trimmed_media: false,
      });
      toast(`Cut synced: ${r.updated || 0} updated, ${r.added || 0} added — manual tracks kept${r.skipped_manual ? ` (${r.skipped_manual} manual skipped)` : ''}`, false, 5500);
    } catch (e) { toast(e.message || 'Could not sync scene cut', true, 5000); }
    finally { setBusy(false); }
    return;
  }
  if (kind === 'continuity') {
    try {
      const m = await import('./scene_manager.js');
      await m.openContinuityModalV2();
    } catch {
      if (window.__appActions && window.__appActions.openContinuityModal) await window.__appActions.openContinuityModal();
    }
    return;
  }
  if (kind === 'plan-shots') { await sendChatText('Plan shots for this scene'); return; }
  if (kind === 'make-frames') { await sendChatText('Make storyboard frames'); return; }
}

function approvalModeOpts(mode) {
  return [['manual', 'Manual'], ['auto', 'Auto'], ['autopilot', 'Autopilot']]
    .map(([v, l]) => `<option value="${v}" ${mode === v ? 'selected' : ''}>${l}</option>`).join('');
}

export function renderChatDock() {
  ensureProjectScopedCaches();
  closeMentionMenu();
  const prevTa = document.getElementById('chat-textarea');
  const prevDraft = prevTa ? prevTa.value : '';
  const prevFocus = document.activeElement === prevTa;
  const prevCaret = prevTa && prevFocus ? prevTa.selectionStart : null;

  const isSide = false;
  const expandedSide = false;
  document.body.classList.toggle('chat-open', !S.chatCollapsed);
  document.body.classList.toggle('chat-side-open', expandedSide);
  document.body.classList.toggle('chat-collapsed', S.chatCollapsed);
  const dock = document.getElementById('chat-dock');
  if (!dock) return;
  dock.className = isSide ? `chat-dock flick-side ${S.chatCollapsed ? 'collapsed' : ''}` : `chat-dock ${S.chatCollapsed ? 'collapsed' : ''}`;
  const mode = (S.bundle && S.bundle.project && S.bundle.project.approval_mode) || 'auto';
  const curThread = (S.chats || []).find(c => c.id === S.activeChatId) || { title: 'New chat' };

  if (isSide) {
    if (S.chatCollapsed) {
      dock.innerHTML = `
        <div class="chat-head" id="chat-head-bar" style="cursor:pointer;height:38px;padding:6px 12px" title="Open AI Director">
          <span class="chat-title-dot"></span><b style="font-size:12px;color:#e6e2da">AI Director</b>
          <div style="flex:1"></div>
          <button class="cv-plain-btn" id="chat-appr-bell" title="Pending approvals">${bellInnerHtml()}</button>
          <button class="cv-plain-btn" id="chat-collapse-btn" title="Expand chat">«</button>
        </div>`;
    } else {
      dock.innerHTML = `
        <div class="chat-head flick-side-head" id="chat-head-bar" style="cursor:default">
          <button class="cv-plain-btn" id="chat-collapse-btn" title="Collapse chat" style="font-size:14px;letter-spacing:-2px;padding:2px 6px">»</button>
          <button class="chat-new-label" id="chat-title-btn" title="Switch chat thread">${esc(curThread.title || 'New chat')} ▾</button>
          <button class="cv-plain-btn" id="chat-new-btn" title="New chat" style="font-size:16px">+</button>
          <div style="flex:1"></div>
          <button class="cv-plain-btn ${S.hideStarters ? 'active' : ''}" id="chat-starters-btn" title="Show/hide starter ideas" style="font-size:13px">✦</button>
          <button class="cv-plain-btn" id="chat-threads-btn" title="Chat history" style="font-size:14px">↺</button>
          <button class="cv-plain-btn" id="chat-appr-bell" title="Pending approvals" style="position:relative;padding:3px 6px">${bellInnerHtml()}</button>
        </div>
        <div class="chat-body-wrap flick-side-body">
          <div id="chat-welcome"></div>
          <div class="chat-scroll" id="chat-scroll-area"></div>
          <div style="padding:2px 14px 0;background:#ffffff"><button class="chat-help-link" id="chat-help-link">${icon('help', 13)} Need help</button></div>
          ${composerHtml(true, mode)}
        </div>`;
    }
  } else {
    dock.innerHTML = `
      <div class="chat-head" id="chat-head-bar" style="cursor:${S.chatCollapsed ? 'pointer' : 'default'}" title="${S.chatCollapsed ? 'Click to open AI Director' : 'AI Director'}">
        <span class="chat-title-dot"></span>
        <b style="font-size:12.5px">AI Director</b>
        ${S.chatCollapsed
          ? '<span class="muted" style="font-size:11px">Ask for scenes, shots, rewrites…</span><div style="flex:1"></div><button class="btn ghost sm" id="chat-appr-bell" title="Pending approvals" style="position:relative;padding:4px 7px">' + bellInnerHtml() + '</button><button class="btn ghost sm" id="chat-collapse-btn" title="Expand">▲</button>'
          : `<select class="sel" id="chat-persona-sel" style="width:126px;padding:3px 6px;font-size:11px;margin-left:4px" title="Agent persona">
          ${PERSONAS.map(([k, l]) => `<option value="${k}" ${S.chatPersona === k ? 'selected' : ''}>${l}</option>`).join('')}
        </select>
        <div style="flex:1"></div>
        <button class="btn ghost sm" id="chat-appr-bell" title="Pending approvals" style="position:relative;padding:4px 7px">${bellInnerHtml()}</button>
        <button class="btn ghost sm" id="chat-collapse-btn" title="Minimize">—</button>`}
      </div>
      ${S.chatCollapsed ? '' : `<div class="chat-body-wrap">
        <div class="chat-tabs" id="chat-tabs-bar">
          ${(S.chats || []).slice(-6).map(t => `<button class="chat-tab ${t.id === S.activeChatId ? 'active' : ''}" data-th="${esc(t.id)}" style="border:none;text-align:left" title="${esc(t.title)}">${esc(t.title)}</button>`).join('')}
          <button class="chat-tab" id="chat-new-btn-non" title="New chat">+</button>
        </div>
        <div class="chat-scroll" id="chat-scroll-area"></div>
        ${composerHtml(false, mode)}
      </div>`}`;
  }

  bindDockEvents(dock);
  if (prevDraft && !S.chatCollapsed) {
    const ta = document.getElementById('chat-textarea');
    if (ta) {
      ta.value = prevDraft;
      if (prevFocus) {
        ta.focus();
        const pos = Math.min(prevCaret ?? prevDraft.length, prevDraft.length);
        ta.setSelectionRange(pos, pos);
      }
    }
  }
  updateComposerChips(true);
  drawWelcomeSide();
  drawMessages(true);
  setTimeout(() => window.dispatchEvent(new Event('resize')), 30);
}

function updateThreadChrome() {
  const cur = (S.chats || []).find(c => c.id === S.activeChatId);
  const tb = document.getElementById('chat-title-btn');
  if (tb) tb.textContent = `${cur ? (cur.title || 'New chat') : 'New chat'} ▾`;
  document.querySelectorAll('#chat-tabs-bar [data-th]').forEach(b => b.classList.toggle('active', b.dataset.th === S.activeChatId));
}

function bindDockEvents(dock) {
  const expand = () => {
    S.chatCollapsed = false;
    renderChatDock();
  };
  const cb = document.getElementById('chat-collapse-btn');
  if (cb) cb.onclick = (e) => { e.stopPropagation(); S.chatCollapsed = !S.chatCollapsed; renderChatDock(); };
  const hb = document.getElementById('chat-head-bar');
  if (hb) hb.onclick = (e) => {
    if (!S.chatCollapsed) return;
    if (e.target.closest('button, select')) return;
    expand();
  };
  const ps = document.getElementById('chat-persona-sel');
  if (ps) ps.onchange = (e) => { S.chatPersona = e.target.value; };
  const bell = document.getElementById('chat-appr-bell');
  if (bell) bell.onclick = (e) => { e.stopPropagation(); openApprovalsModal(); };

  const newThread = async () => {
    try {
      const t = await api(`/api/v1/projects/${S.projectId}/chats`, 'POST', { title: `New chat ${(S.chats || []).length + 1}`, persona: S.chatPersona });
      S.chats = Array.isArray(S.chats) ? S.chats : [];
      S.chats.push(t); S.activeChatId = t.id; S.chatMessages = []; lastMsgSig = '';
      S.hideStarters = true;
      renderChatDock();
    } catch (e) { toast(e.message, true); }
  };
  const nb1 = document.getElementById('chat-new-btn'); if (nb1) nb1.onclick = (e) => { e.stopPropagation(); newThread(); };
  const nb2 = document.getElementById('chat-new-btn-non'); if (nb2) nb2.onclick = newThread;

  const switchThread = async (tid) => {
    if (tid === S.activeChatId) return;
    S.activeChatId = tid; lastMsgSig = ''; S.chatMessages = []; pendingMsgDraw = false;
    updateThreadChrome();
    drawMessages(true);
    try {
      const ms = await api(`/api/v1/chats/${S.activeChatId}/messages`);
      if (S.activeChatId !== tid) return;
      S.chatMessages = Array.isArray(ms) ? ms : (ms?.items || []);
      lastMsgSig = msgSignature(S.chatMessages);
      drawMessages(true);
    } catch {}
  };
  dock.querySelectorAll('[data-th]').forEach(b => { b.onclick = () => switchThread(b.dataset.th); });

  const showThreadMenu = (x, y) => {
    const items = (S.chats || []).slice().reverse().map(t => ({
      label: t.title || 'Chat', active: t.id === S.activeChatId,
      action: () => switchThread(t.id),
    }));
    items.push({ divider: true }, { label: 'New chat', icon: 'plus', action: newThread });
    showExtMenu(x, y, items);
  };
  const ttb = document.getElementById('chat-title-btn');
  if (ttb) ttb.onclick = (e) => { e.stopPropagation(); const r = ttb.getBoundingClientRect(); showThreadMenu(r.left, r.bottom + 4); };
  const trb = document.getElementById('chat-threads-btn');
  if (trb) trb.onclick = (e) => { e.stopPropagation(); const r = trb.getBoundingClientRect(); showThreadMenu(Math.max(8, r.right - 240), r.bottom + 4); };
  const stb = document.getElementById('chat-starters-btn');
  if (stb) stb.onclick = (e) => { e.stopPropagation(); S.hideStarters = !S.hideStarters; S.showStarters = false; stb.classList.toggle('active', !S.hideStarters); drawWelcomeSide(); };

  const ms = document.getElementById('chat-mode-sel');
  if (ms) ms.onchange = async (e) => {
    try {
      await api(`/api/v1/projects/${S.projectId}`, 'PATCH', { approval_mode: e.target.value });
      if (S.bundle && S.bundle.project) S.bundle.project.approval_mode = e.target.value;
      toast(`Approval mode: ${e.target.value}`);
    } catch (err) { toast(err.message, true); }
  };

  const ta = document.getElementById('chat-textarea');
  if (ta) {
    ta.addEventListener('keydown', (e) => {
      if (mentionState) {
        if (e.key === 'ArrowDown') { e.preventDefault(); moveMentionFocus(1); return; }
        if (e.key === 'ArrowUp') { e.preventDefault(); moveMentionFocus(-1); return; }
        if (e.key === 'Enter' && mentionFlat.length) { e.preventDefault(); chooseMentionItem(mentionFocusIdx); return; }
        if (e.key === 'Escape') { e.preventDefault(); closeMentionMenu(); return; }
      }
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendChatFromInput(); }
    });
    ta.addEventListener('input', () => { autoGrowTextarea(ta); maybeShowMentionMenu(ta); });
    ta.addEventListener('blur', () => { setTimeout(() => { if (!document.querySelector('.ag-mention-pop:hover')) closeMentionMenu(); }, 140); });
  }
  const sb = document.getElementById('chat-send-btn'); if (sb) sb.onclick = () => sendChatFromInput();

  const ab = document.getElementById('chat-attach-btn');
  if (ab) ab.onclick = (e) => {
    e.stopPropagation();
    const r = ab.getBoundingClientRect();
    showExtMenu(r.left, Math.max(8, r.top - 130), [
      { label: 'Attach canvas node…', icon: 'canvas', action: () => openNodeAttachPicker() },
      { label: 'Upload file reference…', icon: 'download', action: () => document.getElementById('chat-attach-file')?.click() },
    ]);
  };
  const af = document.getElementById('chat-attach-file');
  if (af) af.onchange = async (e) => {
    const f = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!f) return;
    try {
      toast(`Uploading ${f.name}…`);
      const b64 = await readFileAsB64(f);
      const up = await api('/api/v1/assets/upload', 'POST', { project_id: S.projectId, filename: f.name, data_b64: b64, kind: 'auto', folder_id: '' });
      const path = mediaUrl(up.asset_path || '');
      extraAssetRefs.push({ id: up.id || f.name, name: up.name || f.name, path });
      if (ta) {
        ta.value = `${ta.value}${ta.value && !ta.value.endsWith(' ') ? ' ' : ''}[Attached asset: ${up.name || f.name} — ${path}] `;
        ta.focus();
      }
      updateComposerChips(true);
      toast('Asset uploaded to library and referenced in message (agent receives text/path, not pixels)', false, 4600);
    } catch (err) { toast(err.message, true, 5000); }
  };
  const atb = document.getElementById('chat-at-btn');
  if (atb) atb.onclick = (e) => {
    e.stopPropagation();
    if (!ta) return;
    ta.focus();
    const pos = ta.selectionStart ?? ta.value.length;
    ta.value = ta.value.slice(0, pos) + '@' + ta.value.slice(pos);
    ta.selectionStart = ta.selectionEnd = pos + 1;
    openMentionMenu(ta, '', pos);
  };
  bindStyleModeControls();
  dock.querySelectorAll('[data-qa]').forEach(btn => {
    btn.onclick = (e) => { e.stopPropagation(); runQuickAction(btn.dataset.qa, btn).catch(err => toast(err.message || 'Quick action failed', true, 4500)); };
  });
  const mb = document.getElementById('chat-memory-btn');
  if (mb) mb.onclick = (e) => {
    e.stopPropagation();
    const r = mb.getBoundingClientRect();
    showExtMenu(r.left, Math.max(8, r.top - 105), memoryMenuItems());
  };
  const pbb = document.getElementById('chat-persona-btn');
  if (pbb) pbb.onclick = (e) => {
    e.stopPropagation();
    const r = pbb.getBoundingClientRect();
    showExtMenu(r.left, Math.max(8, r.top - 250), PERSONAS.map(([k, l]) => ({
      label: l, active: S.chatPersona === k,
      action: () => { S.chatPersona = k; pbb.title = `Agent persona (${l})`; toast(`Persona: ${l}`); },
    })));
  };
  const micb = document.getElementById('chat-mic-btn');
  if (micb) micb.onclick = () => {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) { if (window.__appActions) window.__appActions.openAudioStudio(''); toast('Recording voice in Audio Studio — or type in chat'); return; }
    const rec = new SR();
    rec.lang = 'en-US'; rec.interimResults = false;
    toast('Listening… speak your direction');
    rec.onresult = (ev) => { if (ta) ta.value = (ta.value + ' ' + ev.results[0][0].transcript).trim(); };
    rec.onerror = () => toast('Speech capture error');
    rec.start();
  };
  const hl = document.getElementById('chat-help-link');
  if (hl) hl.onclick = () => window.__appActions?.openHelp?.();
}

function autoGrowTextarea(ta) {
  ta.style.height = 'auto';
  ta.style.height = Math.min(ta.scrollHeight || 44, 120) + 'px';
}

function drawWelcomeSide() {
  const box = document.getElementById('chat-welcome');
  if (!box) return;
  const show = S.tab === 'canvas' && !S.chatCollapsed && !S.hideStarters && !(S.chatMessages || []).length;
  if (!show) { box.innerHTML = ''; return; }
  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const thumbs = (S.sceneTiles || []).map(t => (t.cover_asset || (t.row && t.cover_asset)) || '').filter(Boolean);
  const charThumb = ((S.bundle && S.bundle.characters) || []).map(c => c.sheet_path).find(Boolean) || '';
  const t0 = thumbs[0] || '', t1 = thumbs[1] || thumbs[0] || '', t3 = thumbs[2] || thumbs[0] || '';
  const card = (id, label, img) => `<button class="flick-starter" data-starter="${id}">${img ? `<img src="${esc(mediaUrl(img))}" alt="">` : `<span class="starter-dot"></span>`}<span>${esc(label)}</span></button>`;

  box.innerHTML = `
    <div class="flick-welcome">
      <div class="filmstrip-art">
        <svg width="118" height="46" viewBox="0 0 118 46" fill="none">
          <rect x="1" y="4" width="116" height="38" rx="4" stroke="#e8e2d4" stroke-width="2.5" fill="#202020"/>
          ${[0,1,2,3,4,5,6,7,8].map(i => `<rect x="${5+i*12.2}" y="7" width="5" height="3" fill="#e8e2d4"/><rect x="${5+i*12.2}" y="36" width="5" height="3" fill="#e8e2d4"/>`).join('')}
          <rect x="8" y="13" width="30" height="20" fill="#2b2b2b"/><rect x="44" y="13" width="30" height="20" fill="#2b2b2b"/><rect x="80" y="13" width="30" height="20" fill="#2b2b2b"/>
          <circle cx="21" cy="19" r="3" stroke="#eee" stroke-width="1.6"/><path d="M21 22v8m-4-6l4-2 4 2" stroke="#eee" stroke-width="1.5"/>
          <path d="M54 20c3 7 10 6 11 0" stroke="#e2b35e" stroke-width="2"/>
          <circle cx="95" cy="19" r="3" stroke="#eee" stroke-width="1.6"/><path d="M95 22v8m-4-6l4-2 4 2" stroke="#eee" stroke-width="1.5"/>
        </svg>
      </div>
      <div class="flick-greet">${greeting}, Director</div>
      <div class="flick-greet-sub">Here are a few things I can do for you</div>
      <div class="flick-starters">
        ${card('script', 'Script to film', t0)}
        ${card('scratch', 'Scratch to film', t1)}
        ${card('character', 'Character design', charThumb)}
        ${card('inspo', 'Get inspiration', t3)}
      </div>
    </div>`;
  box.querySelectorAll('[data-starter]').forEach(b => {
    b.onclick = () => {
      const k = b.dataset.starter;
      if (k === 'character') { S.bibleTab = 'cast'; window.__appActions?.switchTab('bibles'); return; }
      if (k === 'inspo') { window.__appActions?.openImageToPrompt?.(); return; }
      const ta = document.getElementById('chat-textarea');
      if (k === 'script') { sendChatText('Plan shots for this scene and make storyboard'); return; }
      if (k === 'scratch' && ta) { ta.value = 'Write a scene about '; ta.focus(); toast('Finish the idea and press Enter'); }
    };
  });
}

function chipsStateSignature() {
  ensureProjectScopedCaches();
  const eff = effectiveContextNodeIds();
  const titles = eff.all.map(id => {
    const n = findNodeById(id);
    return `${id}:${n ? nodeShortTitle(n) + (nodeThumbUrl(n) || '') : ''}`;
  }).join(',');
  return `${eff.selected.join(',')}|${eff.extras.join(',')}|${titles}|${S.chatSceneCtx || ''}|${extraAssetRefs.map(a => a.id).join(',')}`;
}

function updateComposerChips(force = false) {
  const strip = document.getElementById('chat-chips-strip');
  if (!strip) return;
  ensureProjectScopedCaches();
  const eff = effectiveContextNodeIds();
  const hasScene = !!S.chatSceneCtx;
  if (!force && eff.all.length === 0 && !hasScene && extraAssetRefs.length === 0) {
    if (strip.innerHTML !== '') strip.innerHTML = '';
    strip.style.display = 'none';
    lastChipSig = chipsStateSignature();
    return;
  }
  strip.style.display = 'flex';
  const parts = [];
  if (hasScene) {
    parts.push(`<span class="ag-chip ag-chip-scene" title="Pinned scene context">${icon('story', 12)}<span>${esc(sceneShortLabel(S.chatSceneCtx))}</span><button type="button" class="ag-chip-x" data-rm-scene="1" title="Unpin scene">×</button></span>`);
  }
  for (const id of eff.all) {
    const n = findNodeById(id);
    const title = nodeShortTitle(n, 18);
    const thumb = n ? nodeThumbUrl(n) : '';
    const isExtra = eff.extras.includes(id);
    const inner = thumb ? `<img class="ag-chip-thumb" src="${esc(thumb)}" alt="">` : `<span class="ag-chip-ic">${icon(nodeIconName(n), 12)}</span>`;
    parts.push(`<span class="ag-chip" title="${esc(n ? (n.title || nodeKindLabel(n)) : id)}${isExtra ? ' (attached)' : ''}">${inner}<span class="ag-chip-lbl">${esc(title)}</span>${isExtra ? icon('link', 10) : ''}<button type="button" class="ag-chip-x" data-rm-node="${esc(id)}" title="Remove from context">×</button></span>`);
  }
  for (const a of extraAssetRefs) {
    parts.push(`<span class="ag-chip ag-chip-asset" title="Uploaded asset reference">${icon('link', 11)}<span class="ag-chip-lbl">${esc(a.name.slice(0, 18))}</span><button type="button" class="ag-chip-x" data-rm-asset="${esc(a.id)}" title="Remove reference">×</button></span>`);
  }
  const nodeCount = eff.all.length;
  if (nodeCount > 0) {
    parts.unshift(`<span class="ag-chips-hint">${eff.selected.length ? 'Selected nodes' : 'Context'} (${nodeCount})</span>`);
  }
  if (nodeCount > 1 || (nodeCount === 1 && (eff.selected.length || hasScene || extraAssetRefs.length > 1))) {
    parts.push(`<button type="button" class="ag-chip ag-chip-clear" data-clear-ctx="1" title="Clear context chips">Clear ×</button>`);
  }
  const html = parts.join('');
  if (force || strip.dataset.sigHtml !== html) {
    strip.innerHTML = html;
    strip.dataset.sigHtml = html;
    strip.querySelectorAll('[data-rm-node]').forEach(b => {
      b.onclick = (e) => {
        e.stopPropagation();
        const id = b.dataset.rmNode;
        excludedNodeIds.add(id);
        extraContextNodeIds.delete(id);
        S.chatCtxExcluded = excludedNodeIds;
        updateComposerChips(true);
      };
    });
    strip.querySelectorAll('[data-rm-asset]').forEach(b => {
      b.onclick = (e) => {
        e.stopPropagation();
        extraAssetRefs = extraAssetRefs.filter(a => String(a.id) !== String(b.dataset.rmAsset));
        updateComposerChips(true);
      };
    });
    const rms = strip.querySelector('[data-rm-scene]');
    if (rms) rms.onclick = (e) => { e.stopPropagation(); S.chatSceneCtx = ''; updateComposerChips(true); };
    const clr = strip.querySelector('[data-clear-ctx]');
    if (clr) clr.onclick = (e) => {
      e.stopPropagation();
      (S.canvasSel || new Set()).forEach(id => excludedNodeIds.add(id));
      extraContextNodeIds.clear();
      extraAssetRefs = [];
      updateComposerChips(true);
    };
  }
  lastChipSig = chipsStateSignature();
}

function userCtxHtml(m) {
  const cm = parseMeta(m);
  const ids = Array.isArray(cm.node_ids) ? cm.node_ids.filter(Boolean) : [];
  const sid = cm.scene_id || '';
  const label = cm.context_label || '';
  if (!ids.length && !sid && !label) return '';
  const chips = [];
  if (sid) chips.push(`<span class="ag-ctx-mini">${icon('story', 10)} ${esc(sceneShortLabel(sid))}</span>`);
  ids.slice(0, 8).forEach(id => {
    const n = findNodeById(id);
    chips.push(`<button type="button" class="ag-ctx-mini ag-ctx-btn" data-uchip-node="${esc(id)}" title="Locate node on canvas">${esc(n ? nodeShortTitle(n, 16) : 'Node')}</button>`);
  });
  if (ids.length > 8) chips.push(`<span class="ag-ctx-mini">+${ids.length - 8}</span>`);
  if (!chips.length && label) chips.push(`<span class="ag-ctx-mini">${esc(label.slice(0, 60))}</span>`);
  return `<div class="ag-msg-ctx">${chips.join('')}</div>`;
}

function genThumbFor(g, node) {
  if (node) {
    const u = nodeThumbUrl(node);
    if (u) return u;
  }
  const t = g && g.take_id ? findTakeById(g.take_id) : null;
  if (t && (t.thumb_path || t.asset_path)) return mediaUrl(t.thumb_path || t.asset_path);
  if (g && g.asset_path) return mediaUrl(g.asset_path);
  return '';
}

function modelLabelFor(g) {
  const m = (S.models || []).find(m => m.id === g.model);
  return (m && m.label) || g.model || (g.kind === 'video' ? 'Video' : 'Auto');
}

function buildPillsData(meta) {
  const pills = [];
  const seenNodes = new Set();
  const genIds = Array.isArray(meta.gen_ids) ? meta.gen_ids : [];
  const nodeIds = Array.isArray(meta.node_ids) ? meta.node_ids : [];
  for (const gid of genIds) {
    const g = gensCache.get(gid) || (S.gens || []).find(x => x.id === gid);
    let node = null;
    if (g) {
      if (g.node_id) node = findNodeById(g.node_id);
      if (!node && g.take_id) node = allCachedNodes().find(n => n.ref_id === g.take_id) || null;
      if (node && node.id) seenNodes.add(node.id);
    }
    const label = (node && nodeShortTitle(node, 26)) || (g && g.label) || (g && g.kind === 'video' ? 'Motion clip' : 'Shot frame');
    pills.push({
      nodeId: node ? node.id : (g && g.node_id) || '',
      sceneId: (node && node.scene_id) || (g && g.scene_id) || '',
      canvasId: (node && node.canvas_id) || (g && g.canvas_id) || '',
      takeId: (g && g.take_id) || '',
      label,
      modelLabel: g ? modelLabelFor(g) : '',
      thumb: g ? genThumbFor(g, node) : '',
    });
  }
  for (const nid of nodeIds) {
    if (seenNodes.has(nid)) continue;
    const n = findNodeById(nid);
    seenNodes.add(nid);
    pills.push({
      nodeId: nid,
      sceneId: n ? n.scene_id || '' : '',
      canvasId: n ? n.canvas_id || '' : '',
      takeId: n ? n.ref_id || '' : '',
      label: nodeShortTitle(n, 26),
      kind: n ? n.kind : '',
      modelLabel: '',
      thumb: n ? nodeThumbUrl(n) : '',
    });
  }
  return pills;
}

let lastRenderedPillsByMsg = new Map();

function pillsHtmlFor(pills) {
  return `<div class="ag-results-row">${pills.map((p, i) => `<button type="button" class="ag-result-pill" data-pill-i="${i}" title="Click to locate on canvas">
    <span class="ag-pill-thumb">${p.thumb ? `<img src="${esc(p.thumb)}" alt="">` : icon('image', 15)}</span>
    <span class="ag-pill-txt"><span class="ag-pill-label"><span class="ag-pill-check">${icon('check', 10)}</span>${esc(p.label)}</span>${p.modelLabel ? `<span class="ag-pill-model">Model · ${esc(p.modelLabel)}</span>` : `<span class="ag-pill-model">${esc(p.kind ? nodeKindLabel({ kind: p.kind }) : 'On canvas')}</span>`}<span class="ag-pill-locate">Click to locate on canvas</span></span>
  </button>`).join('')}</div>`;
}

function isSelectingInside(el) {
  const sel = window.getSelection ? window.getSelection() : null;
  if (!sel || sel.isCollapsed || !sel.rangeCount) return false;
  const r = sel.getRangeAt(0).commonAncestorContainer;
  return el.contains(r.nodeType === 3 ? r.parentNode : r);
}

function drawMessages(forceScroll) {
  const box = document.getElementById('chat-scroll-area') || document.getElementById('chat-scroll');
  if (!box) return;
  if (!forceScroll && isSelectingInside(box)) { pendingMsgDraw = true; return; }
  pendingMsgDraw = false;
  const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 140;
  const list = S.chatMessages || [];
  const msgMap = new Map(list.map(m => [m.id, m]));
  lastRenderedPillsByMsg = new Map();

  box.innerHTML = list.length ? list.map(m => {
    if (m.role === 'user') {
      return `<div class="msg user"><div class="msg-bubble">${esc(m.text)}</div>${userCtxHtml(m)}</div>`;
    }
    const meta = parseMeta(m);
    const working = m.status === 'working';
    const pills = buildPillsData(meta);
    if (pills.length) lastRenderedPillsByMsg.set(m.id, pills);
    return `<div class="msg assistant">
      <div style="font-size:10px;color:var(--text-2);margin-left:4px">${esc(labelForPersona(m.persona))}${working ? ' · thinking…' : ''}</div>
      <div class="msg-bubble" style="max-width:100%">
        ${esc(m.text || (working ? 'Directing the crew…' : ''))}
        ${working ? '<div style="margin-top:6px"><span class="spinner"></span></div>' : ''}
        ${(meta.actions || []).length ? `<div class="action-list">${meta.actions.map(a => `<div class="action-item"><span style="color:var(--green)">✓</span><span>${esc(a)}</span></div>`).join('')}</div>` : ''}
        ${(meta.diffs || []).map(d => `<div class="diff-card-inline">
          ${d.label ? `<div class="diff-label">${esc(d.label)}</div>` : ''}
          <div class="diff-old">− ${esc(d.old_text || '')}</div>
          <div class="diff-new">+ ${esc(d.new_text || '')}</div>
        </div>`).join('')}
        ${meta.node_ids || meta.gen_ids ? `<div class="ag-pill-host" data-pill-host="${esc(m.id)}">${pills.length ? pillsHtmlFor(pills) : (meta.gen_ids.length ? '<div class="muted" style="font-size:11px;padding-top:4px">Loading generation results…</div>' : '')}</div>` : ''}
        ${meta.approval_id ? `<div class="approval-card" id="in-appr-${esc(meta.approval_id)}" data-appr-id="${esc(meta.approval_id)}"><div class="muted" style="font-size:11px">Loading approval items…</div></div>` : ''}
        ${(meta.suggestions || []).length ? `<div class="chat-suggest-row">${meta.suggestions.map(s => `<button class="preset-chip" data-sug="${esc(s)}">${esc(s)}</button>`).join('')}</div>` : ''}
        ${(meta.links || []).length ? `<div class="chat-suggest-row">${meta.links.map((l, i) => `<button class="chip teal" data-lnk-idx="${i}" data-mid="${esc(m.id)}">${esc(l.label)}</button>`).join('')}</div>` : ''}
        ${(meta.op_group_id || (meta.diffs && meta.diffs.length)) ? `<div style="margin-top:8px;display:flex;justify-content:flex-end"><button class="btn ghost sm" data-undo-grp="${esc(meta.op_group_id || '')}" style="font-size:10.5px;color:var(--text-2)">Revert this change</button></div>` : ''}
      </div>
    </div>`;
  }).join('') : `<div class="muted" style="font-size:12px;padding:14px;line-height:1.6">Welcome to the Director's room.<br>Try:<br>• “Plan shots for this scene”<br>• “Write a scene about the lighthouse keeper at dawn and plan shots”<br>• “Tighten Ada's last line”<br>• “remember no score, environmental sound only”</div>`;

  box.onclick = (e) => {
    const sug = e.target.closest('[data-sug]');
    if (sug) { sendChatText(sug.dataset.sug); return; }
    const undo = e.target.closest('[data-undo-grp]');
    if (undo) { revertGroup(undo.dataset.undoGrp); return; }
    const lnk = e.target.closest('[data-lnk-idx]');
    if (lnk) {
      const m = msgMap.get(lnk.dataset.mid);
      if (!m) return;
      const mm = parseMeta(m);
      const l = (mm.links || [])[parseInt(lnk.dataset.lnkIdx, 10)];
      if (l) handleMetaLink(l, mm).catch(e => toast(e.message || 'Could not open link', true, 4500));
      return;
    }
    const pillBtn = e.target.closest('[data-pill-i]');
    if (pillBtn) {
      const host = pillBtn.closest('[data-pill-host]');
      const arr = host ? lastRenderedPillsByMsg.get(host.dataset.pillHost) : null;
      const p = arr ? arr[parseInt(pillBtn.dataset.pillI, 10)] : null;
      if (p) locatePillNode(p);
      return;
    }
    const uc = e.target.closest('[data-uchip-node]');
    if (uc) { locateNodeOnCanvas(uc.dataset.uchipNode, '', ''); return; }
    const iaChk = e.target.closest('[data-ia-run]');
    if (iaChk) { runInlineApproval(iaChk.dataset.iaRun, iaChk.closest('[data-appr-id]')); return; }
    const iaRev = e.target.closest('[data-ia-review]');
    if (iaRev) { openApprovalsModal(iaRev.dataset.iaReview); return; }
  };

  box.querySelectorAll('[data-appr-id]').forEach(el => hydrateInlineApproval(el, el.dataset.apprId));

  const needGens = list.some(m => m.role !== 'user' && ((parseMeta(m).gen_ids || []).length));
  const needThumbs = list.some(m => m.role !== 'user' && ((parseMeta(m).gen_ids || []).length || (parseMeta(m).node_ids || []).length));
  if (needGens || needThumbs) hydrateVisiblePills(list);

  if (forceScroll || nearBottom) box.scrollTop = box.scrollHeight;
}

let pillHydrateRunning = false;
async function hydrateVisiblePills(list) {
  if (pillHydrateRunning) return;
  pillHydrateRunning = true;
  try {
    const genIdsNeeded = new Set();
    const sceneIdsNeeded = new Set();
    for (const m of list) {
      if (m.role === 'user') continue;
      const meta = parseMeta(m);
      (meta.gen_ids || []).forEach(id => { if (!gensCache.has(id)) genIdsNeeded.add(id); });
      (meta.node_ids || []).forEach(id => { const n = findNodeById(id); if (!n && S.activeSceneId) sceneIdsNeeded.add(S.activeSceneId); });
    }
    if (genIdsNeeded.size) await ensureGensFetched(false);
    for (const g of gensCache.values()) {
      if (genIdsNeeded.has(g.id) && g.scene_id) sceneIdsNeeded.add(g.scene_id);
    }
    const scenes = Array.from(sceneIdsNeeded).slice(0, 4);
    await Promise.all(scenes.map(sid => fetchSceneCanvas(sid, false).catch(() => null)));
    const box = document.getElementById('chat-scroll-area');
    if (!box || isSelectingInside(box)) return;
    let changed = false;
    for (const m of list) {
      if (m.role === 'user') continue;
      const meta = parseMeta(m);
      const has = (Array.isArray(meta.gen_ids) && meta.gen_ids.length) || (Array.isArray(meta.node_ids) && meta.node_ids.length);
      if (!has) continue;
      const host = box.querySelector(`[data-pill-host="${CSS.escape(m.id)}"]`);
      if (!host) continue;
      const pills = buildPillsData(meta);
      if (pills.length) {
        lastRenderedPillsByMsg.set(m.id, pills);
        const next = pillsHtmlFor(pills);
        if (host.dataset.lastPills !== next) { host.innerHTML = next; host.dataset.lastPills = next; changed = true; }
      }
    }
    if (changed && box.scrollHeight - box.scrollTop - box.clientHeight < 120) box.scrollTop = box.scrollHeight;
  } finally { pillHydrateRunning = false; }
}

async function locatePillNode(p) {
  if (p.nodeId) {
    await locateNodeOnCanvas(p.nodeId, p.sceneId, p.canvasId);
    return;
  }
  if (p.takeId) {
    let n = allCachedNodes().find(x => x.ref_id === p.takeId);
    if (!n && p.sceneId) {
      const data = await fetchSceneCanvas(p.sceneId, false).catch(() => null);
      n = (data?.nodes || []).find(x => x.ref_id === p.takeId);
    }
    if (n) { await locateNodeOnCanvas(n.id, n.scene_id || p.sceneId, n.canvas_id || p.canvasId); return; }
  }
  toast(p.sceneId ? 'Result node not on canvas yet — opening its scene canvas' : 'Result node is not on a scene canvas', false, 4000);
  if (p.sceneId) {
    S.activeSceneId = p.sceneId;
    if (window.__appActions?.switchTab) await window.__appActions.switchTab('canvas');
  }
}

export async function locateNodeOnCanvas(nodeId, sceneId = '', canvasId = '') {
  if (!nodeId) return;
  let node = findNodeById(nodeId);
  let targetScene = sceneId || (node && node.scene_id) || '';
  if (!node && targetScene) {
    const data = await fetchSceneCanvas(targetScene, false).catch(() => null);
    node = (data?.nodes || []).find(n => n.id === nodeId) || null;
  }
  if (node && node.scene_id) targetScene = node.scene_id;
  if (node) { nodeCache.set(node.id, node); targetScene = node.scene_id || targetScene; }
  const wasSame = S.tab === 'canvas' && (!targetScene || targetScene === S.activeSceneId);
  if (targetScene) S.activeSceneId = targetScene;
  if (S.tab !== 'canvas') {
    if (window.__appActions?.switchTab) await window.__appActions.switchTab('canvas');
  } else if (targetScene && !wasSame) {
    if (window.__appActions?.switchTab) await window.__appActions.switchTab('canvas');
  }
  const start = Date.now();
  while (Date.now() - start < 2000) {
    if (document.getElementById('canvas-shell') && document.getElementById('scene-canvas-el')) break;
    await new Promise(r => setTimeout(r, 50));
  }
  if (!wasSame) await new Promise(r => setTimeout(r, 350));
  const detail = {
    nodeId,
    sceneId: targetScene || S.activeSceneId || '',
    canvasId: canvasId || (node && node.canvas_id) || S.canvasData?.canvas?.id || '',
  };
  window.dispatchEvent(new CustomEvent('flick:locate-node', { detail }));
}

async function handleMetaLink(l, meta = {}) {
  const kind = l.kind || '';
  const sceneId = l.scene_id || l.sceneId || (l.id && scenesList().some(s => s.id === l.id) ? l.id : '');
  const shotId = l.shot_id || l.shotId || '';
  const timelineKey = l.timeline_key || l.timelineKey || (meta && meta.timeline_key) || '';
  if (kind === 'storyboard') {
    if (sceneId) await openSceneInStoryboard(sceneId, shotId);
    else await window.__appActions?.switchTab('storyboard');
  } else if (kind === 'editor') {
    const m = await import('./views_editor.js');
    if (typeof m.openEditorWithTimelineKey === 'function') {
      await m.openEditorWithTimelineKey(timelineKey || '', 'scene', sceneId || l.id || '');
    } else {
      if (S.tab !== 'editor') await window.__appActions?.switchTab('editor');
      const key = timelineKey || (sceneId ? `scene:${sceneId}` : '');
      if (key && typeof m.loadTimeline === 'function') { await m.loadTimeline(key); await m.renderEditorView(); }
    }
    if (S.tab !== 'editor') await window.__appActions?.switchTab('editor');
  } else if (kind === 'continuity') {
    window.__appActions?.openContinuityModal();
  } else if (kind === 'story') {
    if (sceneId) await openSceneInStory(sceneId, l.line_id || '');
    else await window.__appActions?.switchTab('story');
  } else if (kind === 'node') {
    await locateNodeOnCanvas(l.id, sceneId || l.scene_id || '', '');
  } else if (kind === 'shot') {
    const sv = (S.sbShots || []).find(s => (s.row || s).id === l.id);
    const scid = sceneId || (sv && (sv.row || sv).scene_id) || '';
    if (scid) await openSceneInCanvas({ sceneId: scid, shotId: shotId || l.id || '' });
    else await window.__appActions?.switchTab('storyboard');
  } else if (kind === 'bibles') await window.__appActions?.switchTab('bibles');
  else if (kind === 'library') await window.__appActions?.switchTab('library');
  else if (kind === 'studio') await window.__appActions?.switchTab('studio');
  else if (kind === 'audio') await window.__appActions?.switchTab('audio');
  else if (kind === 'scene' || kind === 'canvas') {
    if (sceneId) await openSceneInCanvas({ sceneId, shotId });
    else await window.__appActions?.switchTab('canvas');
  } else {
    if (sceneId) await openSceneInCanvas({ sceneId, shotId });
    else if (l.id) window.__appActions?.openScene(l.id);
  }
}

async function revertGroup(gid) {
  try {
    const r = await api(`/api/v1/undo/${gid}`, 'POST');
    toast(`Reverted ${r.reverted || 0} item(s)${r.skipped ? `, skipped ${r.skipped} (edited since)` : ''}`);
    if (window.__appActions) window.__appActions.refreshAfterAgent();
  } catch (e) { toast(e.message, true, 5000); }
}

function labelForPersona(p) {
  const f = PERSONAS.find(x => x[0] === p);
  return f ? f[1] : (p || 'Director');
}

async function hydrateInlineApproval(el, aid) {
  if (approvalDetailCache[aid] && Date.now() - approvalDetailCache[aid].ts < 5000) {
    drawInlineApproval(el, approvalDetailCache[aid].val);
    return;
  }
  try {
    const av = await api(`/api/v1/approvals/${aid}`);
    approvalDetailCache[aid] = { val: av, ts: Date.now() };
    if (document.contains(el)) drawInlineApproval(el, av);
  } catch { el.innerHTML = `<span class="muted" style="font-size:11px">Approval details unavailable</span>`; }
}

function drawInlineApproval(el, av) {
  if (!el || !document.contains(el)) return;
  const decided = av.row.status && av.row.status !== 'pending';
  if (decided) {
    el.innerHTML = `<div class="approval-head"><span>Generation batch</span><span class="badge teal">${esc(av.row.status)}</span></div>`;
    return;
  }
  const items = av.items || [];
  const modelOk = (it) => { const m = (S.models || []).find(x => x.id === it.model); return !!(m && m.available); };
  const anyUnavail = items.some(it => it.checked !== false && !modelOk(it));
  el.innerHTML = `
    <div class="approval-head"><span>Staged generation (${items.length})</span><span class="mono" style="font-size:11px">${esc(formatMoneyMicros(Number(av.row.est_cost_cents || items.reduce((s, i) => s + i.est_cost_cents, 0)) * 10000))}</span></div>
    ${items.slice(0, 7).map(it => `<label class="appr-item"><input type="checkbox" data-ia-chk="${esc(it.gen_id)}" ${it.checked ? 'checked' : ''}><span style="flex:1">${esc(it.label || it.kind)}</span>${!modelOk(it) ? '<span class="badge" style="background:#fef3c7;color:#92400e;font-size:9.5px" title="Model needs API keys or endpoint setup — click Edit models…">model unavailable</span>' : ''}<span class="muted mono" style="font-size:10px">${esc(it.model)}</span></label>`).join('')}
    ${items.length > 7 ? `<div class="muted" style="font-size:10.5px;padding-top:4px">+${items.length - 7} more in full review</div>` : ''}
    ${anyUnavail ? '<div style="font-size:10.5px;color:#92400e;margin-top:5px">Some selected items use unavailable models — use Edit models… to choose available ones.</div>' : ''}
    <div style="display:flex;gap:6px;margin-top:9px;justify-content:flex-end">
      <button class="btn ghost sm" data-ia-review="${esc(av.row.id)}">Edit models…</button>
      <button class="btn primary sm" data-ia-run="${esc(av.row.id)}">Run selected</button>
    </div>`;
}

async function runInlineApproval(aid, el) {
  if (!el) return;
  const cached = approvalDetailCache[aid]?.val;
  if (!cached) { openApprovalsModal(aid); return; }
  const items = cached.items || [];
  const checkedIds = new Set(Array.from(el.querySelectorAll('[data-ia-chk]:checked')).map(c => c.dataset.iaChk));
  const badItem = items.find(it => {
    if (!checkedIds.has(it.gen_id)) return false;
    const m = (S.models || []).find(x => x.id === it.model);
    return !m || !m.available;
  });
  if (badItem) {
    toast(`Model "${badItem.model || 'unset'}" on ${badItem.label || 'a selected item'} is unavailable — use Edit models… to choose an available model`, true, 5500);
    return;
  }
  const decisions = items.map(it => ({
    gen_id: it.gen_id, checked: checkedIds.has(it.gen_id), model: it.model || '', prompt: it.prompt || '',
  }));
  try {
    await api(`/api/v1/approvals/${aid}/decide`, 'POST', { decisions, skip_all: false });
    await afterApprovalDecided(aid, false);
    el.innerHTML = `<div class="approval-head"><span>Approved</span><span class="badge green">queued</span></div>`;
  } catch (e) { toast(e.message, true, 5000); }
}

function modelSelectionForItem(it) {
  const wantKind = it.kind === 'video' ? 'video' : 'frame';
  const models = (S.models || []).filter(m => m.kind === wantKind);
  const pool = models.length ? models : (S.models || []);
  const avail = pool.filter(m => m.available);
  const cur = pool.find(m => m.id === it.model);
  const selected = cur && cur.available ? cur.id : (avail.length ? avail[0].id : (cur ? cur.id : (pool[0] ? pool[0].id : (it.model || ''))));
  return { pool, selected };
}

function modelOptionsHtml(it, selected) {
  const { pool } = modelSelectionForItem(it);
  const opts = pool.slice().sort((a, b) => Number(b.available) - Number(a.available)).map(m => {
    const dis = !m.available ? 'disabled' : '';
    const sel = m.id === selected ? 'selected' : '';
    const note = m.note || '';
    const naTxt = m.available || m.provider === 'local' ? '' : ` (${modelUnavailableHint(m)})`;
    const durMs = Number(it.duration_ms || 0) > 0 ? Number(it.duration_ms) : (Number(it.duration_s) > 0 ? Number(it.duration_s) * 1000 : 5000);
    const isVid = m.kind === 'video';
    const costTxt = isVid
      ? (m.provider === 'local' ? 'Free · local' : (() => { const vm = estimateModelCostMicros(m, durMs); return vm > 0 ? `${m.pricing_mode === 'hourly_pod' ? '' : '~'}${formatMoneyMicros(vm)}${m.pricing_mode === 'hourly_pod' ? '/job est.' : ''}` : 'Quote unavailable'; })())
      : (m.pricing_mode === 'hourly_pod' ? modelCostRangeLabel(m) : (m.est_cost_cents ? `~${formatMoneyMicros((m.est_cost_cents || 0) * 10000)}` : (m.provider === 'local' ? 'Free' : 'Est. n/a')));
    const micros = m.provider === 'local' ? 0 : (isVid ? estimateModelCostMicros(m, durMs) : (m.cost_usd_micros || (m.est_cost_cents || 0) * 10000));
    return `<option value="${esc(m.id)}" data-cost="${m.est_cost_cents || 0}" data-micros="${micros}" data-provider="${esc(m.provider)}" data-avail="${m.available ? 1 : 0}" ${dis} ${sel} title="${esc(note)}">${esc(m.label)}${esc(naTxt)} — ${esc(costTxt)}</option>`;
  }).join('');
  if (!pool.some(m => m.id === selected) && selected) {
    return `<option value="${esc(selected)}" data-avail="0" data-cost="0" selected disabled>${esc(selected)} — unavailable</option>` + opts;
  }
  return opts;
}

let approvalModalViews = [];
let approvalModalIdx = 0;
let approvalModalBusy = false;

export async function openApprovalsModal(approvalId = '') {
  try {
    const m = await import('./director_review.js');
    await m.openDirectorReview({
      approvalId: approvalId || '',
      title: 'Approvals',
      onDone: async () => {
        if (approvalId) delete approvalDetailCache[approvalId];
        try { S.approvals = await api(`/api/v1/projects/${S.projectId}/approvals?pending=1`); } catch {}
        lastBadgeCount = -1;
        updateApprovalBadges();
        document.querySelectorAll('.approval-card[data-appr-id]').forEach(el => {
          const aid = el.dataset.apprId;
          delete approvalDetailCache[aid];
          hydrateInlineApproval(el, aid).catch(() => {});
        });
      },
    });
  } catch (e) { toast(e.message || 'Could not open approvals', true, 5000); }
}

function renderApprovalModalBatch() {
  const host = document.getElementById('ag-appr-modal-body');
  if (!host) return;
  const av = approvalModalViews[approvalModalIdx];
  if (!av) { closeModal(); return; }
  const items = av.items || [];
  const rows = items.map((it, i) => {
    const selModel = modelSelectionForItem(it).selected;
    return `<div class="appr-item ag-appr-row" data-idx="${i}" data-gen="${esc(it.gen_id)}" style="flex-wrap:wrap;align-items:flex-start">
      <input type="checkbox" class="appr-chk" data-gid="${esc(it.gen_id)}" ${it.checked ? 'checked' : ''} style="margin-top:3px">
      <div style="flex:1;min-width:200px">
        <div style="font-weight:600;color:var(--text-0);font-size:12px">${esc(it.label || it.kind)} <span class="muted" style="font-weight:400;font-size:10.5px">· ${it.kind === 'video' ? 'video' : 'frame'}</span></div>
        <textarea class="txt appr-prompt" data-gid="${esc(it.gen_id)}" style="width:100%;min-height:42px;font-size:11px;margin-top:4px">${esc(it.prompt || '')}</textarea>
        <div style="display:flex;gap:8px;align-items:center;margin-top:4px">
          <select class="sel appr-model" data-gid="${esc(it.gen_id)}" data-kind="${it.kind === 'video' ? 'video' : 'frame'}" style="flex:1;font-size:11px">${modelOptionsHtml(it, selModel)}</select>
          <span class="mono appr-cost" style="font-size:11px;color:var(--teal);min-width:48px;text-align:right"></span>
        </div>
      </div>
    </div>`;
  }).join('');

  host.innerHTML = `
    ${approvalModalViews.length > 1 ? `<div style="display:flex;gap:6px;align-items:center;margin-bottom:10px;flex-wrap:wrap">${approvalModalViews.map((v, i) => `<button class="chip ${i === approvalModalIdx ? 'gold' : ''}" data-appr-tab="${i}" style="cursor:pointer">Batch ${i + 1} (${(v.items || []).length})</button>`).join('')}</div>` : ''}
    <div class="muted" style="font-size:12px;margin-bottom:10px">${items.length} item(s) staged. Unchecked items stay staged on the canvas — approve only what you want to run. Only models matching this item's frame/video kind and available credentials can be chosen. Local Studio models cost $0.</div>
    <div style="max-height:52vh;overflow-y:auto;padding-right:4px">${rows}</div>`;

  const recompute = () => {
    let tot = 0, n = 0, anyBad = false;
    host.querySelectorAll('.ag-appr-row').forEach(el => {
      const chk = el.querySelector('.appr-chk');
      const sel = el.querySelector('.appr-model');
      const opt = sel.options[sel.selectedIndex];
      const micros = opt ? Number(opt.dataset.micros || 0) : 0;
      const prov = opt ? opt.dataset.provider || '' : '';
      const cents = opt ? Number(opt.dataset.cost || 0) : 0;
      const costTxt = prov === 'local' ? 'Free' : (micros > 0 ? formatMoneyMicros(micros, { provider: prov }) : (cents > 0 ? formatMoneyMicros(cents * 10000) : 'Est. n/a'));
      el.querySelector('.appr-cost').textContent = costTxt;
      if (chk.checked) {
        tot += micros > 0 ? micros : cents * 10000; n++;
        if (opt && opt.dataset.avail === '0') anyBad = true;
      }
    });
    const t = document.getElementById('appr-total');
    if (t) t.textContent = `${n} selected · est. total ${tot > 0 ? formatMoneyMicros(tot) : (S.currencyDisplay === 'USD' ? '$0 (local)' : '₹0 (local)')}${anyBad ? ' · model unavailable' : ''}`;
    const runBtn = document.getElementById('appr-run-sel');
    if (runBtn) runBtn.disabled = approvalModalBusy || n === 0 || anyBad;
  };

  host.querySelectorAll('[data-appr-tab]').forEach(b => {
    b.onclick = () => { approvalModalIdx = parseInt(b.dataset.apprTab, 10) || 0; renderApprovalModalBatch(); };
  });
  host.querySelectorAll('.appr-model').forEach(sel => { sel.onchange = recompute; });
  host.querySelectorAll('.appr-chk').forEach(c => { c.onchange = recompute; });

  const skipBtn = document.getElementById('appr-skip-all');
  const runBtn = document.getElementById('appr-run-sel');
  if (skipBtn) skipBtn.onclick = () => decideApprovalModal(true);
  if (runBtn) runBtn.onclick = () => decideApprovalModal(false);
  recompute();
}

async function decideApprovalModal(skipAll) {
  if (approvalModalBusy) return;
  const av = approvalModalViews[approvalModalIdx];
  const host = document.getElementById('ag-appr-modal-body');
  if (!av || !host) return;
  const items = av.items || [];
  const decisions = items.map(it => {
    const row = host.querySelector(`.ag-appr-row[data-gen="${CSS.escape(it.gen_id)}"]`);
    if (!row) return { gen_id: it.gen_id, checked: false, model: it.model, prompt: it.prompt || '' };
    return {
      gen_id: it.gen_id,
      checked: !!row.querySelector('.appr-chk')?.checked,
      model: row.querySelector('.appr-model')?.value || it.model || '',
      prompt: row.querySelector('.appr-prompt')?.value ?? (it.prompt || ''),
    };
  });
  approvalModalBusy = true;
  try {
    await api(`/api/v1/approvals/${av.row.id}/decide`, 'POST', { decisions, skip_all: !!skipAll });
    await afterApprovalDecided(av.row.id, !!skipAll);
    approvalModalViews.splice(approvalModalIdx, 1);
    if (approvalModalIdx >= approvalModalViews.length) approvalModalIdx = Math.max(0, approvalModalViews.length - 1);
    if (!approvalModalViews.length || !document.getElementById('ag-appr-modal-body')) closeModal();
    else {
      const mt = document.querySelector('#modal-root .modal-title');
      if (mt) mt.textContent = `Pending Approvals (${approvalModalViews.length})`;
      renderApprovalModalBatch();
    }
  } catch (e) { toast(e.message, true, 5000); }
  finally { approvalModalBusy = false; }
}

async function afterApprovalDecided(aid, skipAll) {
  delete approvalDetailCache[aid];
  toast(skipAll ? 'Skipped staged batch' : 'Approved — jobs queued');
  try {
    S.approvals = await api(`/api/v1/projects/${S.projectId}/approvals?pending=1`);
  } catch {}
  updateApprovalBadges();
  lastBadgeCount = -1;
  updateApprovalBadges();
  if (window.__appActions) window.__appActions.triggerPoll();
}

export function pollChatMessages() {
  if (lastBadgeCount !== (S.approvals || []).length) updateApprovalBadges();
  const curSig = chipsStateSignature();
  if (curSig !== lastChipSig) updateComposerChips();

  if (!S.activeChatId || chatFetchBusy) {
    if (pendingMsgDraw && !S.chatCollapsed) drawMessages(false);
    return;
  }
  const pollingCid = S.activeChatId;
  chatFetchBusy = true;
  api(`/api/v1/chats/${pollingCid}/messages`).then(res => {
    chatFetchBusy = false;
    if (S.activeChatId !== pollingCid) return;
    const list = Array.isArray(res) ? res : (res?.items || []);
    const sig = msgSignature(list);
    const prevMsgs = S.chatMessages || [];
    const prevWorking = new Set(prevMsgs.filter(m => m.status === 'working').map(m => m.id));
    const completedNow = list.some(m => prevWorking.has(m.id) && m.status !== 'working');
    if (sig !== lastMsgSig || pendingMsgDraw) {
      S.chatMessages = list;
      if (!S.chatCollapsed) drawMessages(false);
      lastMsgSig = msgSignature(S.chatMessages);
      drawWelcomeSide();
    }
    if (completedNow && window.__appActions) window.__appActions.refreshAfterAgent();
  }).catch(() => { chatFetchBusy = false; });
}

export async function sendChatFromInput() {
  const ta = document.getElementById('chat-textarea');
  if (!ta) return;
  const txt = ta.value.trim();
  if (!txt) return;
  ta.value = '';
  autoGrowTextarea(ta);
  closeMentionMenu();
  await sendChatText(txt);
}

export async function sendChatText(text) {
  ensureProjectScopedCaches();
  S.hideStarters = true; S.showStarters = false;
  drawWelcomeSide();
  const eff = effectiveContextNodeIds();
  const nodeIds = eff.all;
  const sceneId = S.chatSceneCtx || (S.tab === 'canvas' ? (S.activeSceneId || '') : '');
  if (changeStyleMode) {
    await runChatChangeStyle(text, nodeIds, sceneId);
    return;
  }
  const chipTitles = nodeIds.map(id => { const n = findNodeById(id); return n ? nodeShortTitle(n, 40) : ''; }).filter(Boolean);
  const labelParts = chipTitles.slice(0, 10);
  if (chipTitles.length > 10) labelParts.push(`+${chipTitles.length - 10} more nodes`);
  if (extraAssetRefs.length) labelParts.push(extraAssetRefs.map(a => a.name).join(', '));
  const ctxLabel = labelParts.join(', ') || (sceneId ? sceneShortLabel(sceneId) : '');
  try {
    const res = await api(`/api/v1/projects/${S.projectId}/chat`, 'POST', {
      thread_id: S.activeChatId || '', text, persona: S.chatPersona,
      scene_id: sceneId, node_ids: nodeIds, context_label: ctxLabel,
    });
    S.activeChatId = res.thread_id;
    S.chats = await api(`/api/v1/projects/${S.projectId}/chats`).catch(() => S.chats || []);
    if (!Array.isArray(S.chats)) S.chats = S.chats?.items || [];
    if (!document.getElementById('chat-title-btn') && !document.getElementById('chat-tabs-bar')) renderChatDock();
    else updateThreadChrome();
    S.chatMessages = await api(`/api/v1/chats/${S.activeChatId}/messages`).catch(() => []);
    if (!Array.isArray(S.chatMessages)) S.chatMessages = S.chatMessages?.items || [];
    lastMsgSig = msgSignature(S.chatMessages);
    if (!S.chatCollapsed) drawMessages(true);
    updateComposerChips(true);
    if (window.__appActions) window.__appActions.triggerPoll();
  } catch (e) {
    const ta = document.getElementById('chat-textarea');
    if (ta && !ta.value) { ta.value = text; autoGrowTextarea(ta); }
    toast(e.message, true, 5000);
  }
}

async function runChatChangeStyle(text, attachedIds, sceneId) {
  const resolveImgNode = (id) => {
    const n = CV.nodes.get(id) || findNodeById(id);
    if (!n) return null;
    const url = imageUrlForNode(n);
    return url ? { n, url } : null;
  };
  let target = null;
  for (const id of (attachedIds || [])) { const r = resolveImgNode(id); if (r) { target = r; break; } }
  if (!target) {
    for (const id of Array.from(S.canvasSel || [])) { const r = resolveImgNode(id); if (r) { target = r; break; } }
  }
  if (!target) {
    const ta = document.getElementById('chat-textarea');
    if (ta && !ta.value) ta.value = text;
    toast('Select or attach an image node on canvas first', true, 4200);
    return;
  }
  const st = CURATED_STYLES.find(s => s.id === changeStylePresetId) || CURATED_STYLES[0] || { name: 'Style', prompt: '' };
  const box = document.getElementById('chat-scroll-area') || document.getElementById('chat-scroll');
  const bubbleId = 'cs-msg-' + Date.now().toString(36);
  if (box) {
    box.insertAdjacentHTML('beforeend',
      `<div class="msg user"><div class="msg-bubble">${esc(text)}</div></div>` +
      `<div class="msg assistant" id="${bubbleId}"><div style="font-size:10px;color:var(--text-2);margin-left:4px">Change Style Mode</div><div class="msg-bubble" data-role="cs-body">Starting style change (${esc(st.name)}) on RunPod Public Endpoints… <span class="spinner"></span></div></div>`);
    box.scrollTop = box.scrollHeight;
  }
  const sb = document.getElementById('chat-send-btn');
  if (sb) sb.disabled = true;
  try {
    const res = await api('/api/v1/images/stage-edit', 'POST', {
      source_node_id: target.n.id, source_url: target.url,
      project_id: S.projectId, scene_id: sceneId || target.n.scene_id || S.activeSceneId || '',
      edit_mode: 'style', model: 'p-image-edit', provider: 'runpod',
      style_prompt_override: st.prompt, prompt: text || '',
      aspect_ratio: 'match', format: 'png', resolution: '1k', count: 1,
    });
    const msg = res && res.approval_id
      ? `Style change (${st.name}) staged for approval — review in Approvals or press Run on the staged card.`
      : `Style change started on RunPod Public Endpoints — applying "${st.name}"${text ? ' with your tweaks' : ''} and placing a new candidate card beside the source image.`;
    const bodyEl = document.querySelector(`#${bubbleId} [data-role="cs-body"]`);
    if (bodyEl) bodyEl.textContent = msg;
    toast(res && res.approval_id ? 'Staged for approval' : 'Style change started on RunPod Public Endpoints');
    window.dispatchEvent(new CustomEvent('flick:refresh-canvas'));
    if (window.__appActions && window.__appActions.triggerPoll) window.__appActions.triggerPoll();
  } catch (e) {
    const ta = document.getElementById('chat-textarea');
    if (ta && !ta.value) ta.value = text;
    const bodyEl = document.querySelector(`#${bubbleId} [data-role="cs-body"]`);
    if (bodyEl) bodyEl.textContent = `Style change failed: ${e.message || 'error'}`;
    toast(e.message || 'Style change failed', true, 5200);
  } finally {
    if (sb) sb.disabled = false;
  }
}

/* ---------- @ mention menu & node attach picker ---------- */

function memoryMenuItems() {
  return [
    { label: 'Project memory', icon: 'studio', subtitle: 'Rules & preferences for this film', action: () => openProjectMemoryModal() },
    { label: 'Agent memory for all projects', icon: 'layers', subtitle: 'Shared rules across every film', action: () => openGlobalMemoryModal() },
  ];
}

function closeMentionMenu() {
  mentionState = null;
  mentionFlat = [];
  mentionFocusIdx = 0;
  const m = document.getElementById('mention-menu-pop');
  if (m) m.remove();
  closeMentionSubmenu();
}

function closeMentionSubmenu() {
  if (mentionSubMenu) { mentionSubMenu.remove(); mentionSubMenu = null; }
}

function maybeShowMentionMenu(ta) {
  const pos = ta.selectionStart ?? ta.value.length;
  const before = ta.value.slice(0, pos);
  const m = before.match(/(?:^|\s)@([^\s@]{0,30})$/);
  if (!m) { closeMentionMenu(); return; }
  openMentionMenu(ta, m[1], pos - m[1].length - 1);
}

function openMentionMenu(ta, query, atStart) {
  closeMentionMenu();
  mentionState = { ta, query, start: atStart };
  if (Array.isArray(S.canvasData?.nodes)) mentionNodes = S.canvasData.nodes.slice();
  if (S.activeSceneId && mentionNodesScene !== S.activeSceneId) {
    const sid = S.activeSceneId;
    fetchSceneCanvas(sid, true).then(data => {
      if (!mentionState || mentionState.query !== query) return;
      if (data && Array.isArray(data.nodes)) {
        mentionNodes = data.nodes.slice();
        mentionNodesScene = sid;
        renderMentionMenu();
      }
    }).catch(() => {});
  }
  mentionNodesScene = S.activeSceneId || mentionNodesScene;
  renderMentionMenu();
}

function renderMentionMenu() {
  if (!mentionState) return;
  const ta = mentionState.ta;
  if (!document.contains(ta)) { closeMentionMenu(); return; }
  const q = (mentionState.query || '').trim().toLowerCase();
  const nodes = (mentionNodes.length ? mentionNodes : (S.canvasData?.nodes || [])).slice();
  const match = s => !q || String(s || '').toLowerCase().includes(q);

  const sections = nodes.filter(n => n.kind === 'section' && match(n.title || 'Section')).slice(0, 6);
  const otherNodes = nodes.filter(n => n.kind !== 'section' && match(n.title || n.body || nodeKindLabel(n))).slice(0, 10);
  const chars = ((S.bundle && S.bundle.characters) || []).filter(c => match(c.name)).slice(0, 6);
  const scenes = scenesList().filter(sc => match(`scene ${sc.scene_num}`) || match(sc.heading)).slice(0, 6);

  const groups = [];
  const flat = [];
  const addGroup = (title, entries) => {
    if (!entries.length) return;
    const mapped = entries.map(e => {
      const idx = flat.length;
      flat.push(e);
      return `<button type="button" class="ag-mention-item" data-mi="${idx}" data-mi-row="${esc(e.key)}">${e.html}</button>`;
    }).join('');
    groups.push(`<div class="ag-mention-group">${esc(title)}</div>${mapped}`);
  };

  addGroup('Sections', sections.map(n => ({
    key: 'node:' + n.id, kind: 'section', node: n,
    html: `<span class="ag-mi-ic">${icon('folder', 14)}</span><span class="ag-mi-txt">${esc(n.title || 'Section')}<small>${nCountChildren(n, nodes)} nodes inside · carries section into context</small></span>`,
  })));
  addGroup('Canvas nodes', otherNodes.map(n => ({
    key: 'node:' + n.id, kind: 'node', node: n,
    html: `<span class="ag-mi-ic">${icon(nodeIconName(n), 14)}</span><span class="ag-mi-txt">${esc(n.title || nodeKindLabel(n))}<small>${esc(nodeKindLabel(n))}</small></span>`,
  })));
  addGroup('Characters', chars.map(c => ({
    key: 'char:' + c.id, kind: 'char', char: c,
    html: `<span class="ag-mi-ic">${icon('cast', 14)}</span><span class="ag-mi-txt">${esc(c.name)}<small>Cast character</small></span>`,
  })));
  addGroup('Scenes', scenes.map(sc => ({
    key: 'scene:' + sc.id, kind: 'scene', scene: sc,
    html: `<span class="ag-mi-ic">${icon('story', 14)}</span><span class="ag-mi-txt">Sc ${sc.scene_num} · ${esc(sc.heading || '')}<small>Pin scene as chat context</small></span>`,
  })));

  const tail = [];
  if (match('Agent memory') || match('Project memory') || match('Agent memory for all projects')) {
    tail.push({
      key: 'mem-root', kind: 'mem-root',
      html: `<span class="ag-mi-ic">${icon('layers', 14)}</span><span class="ag-mi-txt">Agent memory</span><span class="ag-mi-chev">›</span>`,
    });
  }
  if (!q || match('Attach canvas node')) {
    tail.push({
      key: 'attach-node', kind: 'attach',
      html: `<span class="ag-mi-ic">${icon('link', 14)}</span><span class="ag-mi-txt">Attach canvas node…</span>`,
    });
  }
  if (!q || match('Pin active scene')) {
    tail.push({
      key: 'pin-scene', kind: 'pin-scene',
      html: `<span class="ag-mi-ic">${icon('story', 14)}</span><span class="ag-mi-txt">Pin active scene (${esc(sceneShortLabel(S.activeSceneId))})</span>`,
    });
  }
  addGroup('Tools & memory', tail);

  mentionFlat = flat;
  if (mentionFocusIdx >= flat.length) mentionFocusIdx = Math.max(0, flat.length - 1);

  let menu = document.getElementById('mention-menu-pop');
  if (!menu) {
    menu = document.createElement('div');
    menu.id = 'mention-menu-pop';
    menu.className = 'mention-menu ag-mention-menu ag-mention-pop';
    menu.addEventListener('mousedown', e => { e.preventDefault(); });
    document.body.appendChild(menu);
  }
  menu.innerHTML = groups.join('') || '<div class="ag-mention-empty">No matches — try a node, scene or Agent memory</div>';
  positionMentionMenu(menu, ta);

  menu.querySelectorAll('[data-mi]').forEach(btn => {
    const idx = parseInt(btn.dataset.mi, 10);
    btn.classList.toggle('focused', idx === mentionFocusIdx);
    btn.addEventListener('mouseenter', () => {
      mentionFocusIdx = idx;
      menu.querySelectorAll('[data-mi]').forEach(b => b.classList.toggle('focused', b === btn));
      const it = mentionFlat[idx];
      if (it && it.kind === 'mem-root') openMentionMemorySubmenu(btn);
      else closeMentionSubmenu();
    });
    btn.onclick = (e) => {
      e.preventDefault(); e.stopPropagation();
      chooseMentionItem(idx);
    };
  });
}

function nCountChildren(sec, nodes) {
  return nodes.filter(n => n.kind !== 'section' && (n.parent_id === sec.id || (!n.parent_id && insideRect(n, sec)))).length;
}

function insideRect(n, sec) {
  const x = Number(n.x) || 0, y = Number(n.y) || 0;
  return x >= (Number(sec.x) || 0) && y >= (Number(sec.y) || 0) && x < (Number(sec.x) || 0) + (Number(sec.w) || 0) && y < (Number(sec.y) || 0) + (Number(sec.h) || 0);
}

function positionMentionMenu(menu, ta) {
  const r = ta.getBoundingClientRect();
  menu.style.width = Math.min(340, window.innerWidth - 16) + 'px';
  const mw = menu.offsetWidth || 320, mh = menu.offsetHeight || 260;
  menu.style.left = Math.max(8, Math.min(r.left, window.innerWidth - mw - 8)) + 'px';
  menu.style.top = Math.max(8, Math.min(r.top - mh - 6, window.innerHeight - mh - 8)) + 'px';
  menu.style.bottom = 'auto';
}

function openMentionMemorySubmenu(anchorRow) {
  closeMentionSubmenu();
  const r = anchorRow.getBoundingClientRect();
  const sub = document.createElement('div');
  sub.className = 'ag-mention-sub exm-pop';
  sub.innerHTML = `
    <button type="button" class="exm-item" data-ms="proj"><span class="exm-ic">${icon('studio', 15)}</span><span class="exm-txt"><span class="exm-lbl">Project memory</span><span class="exm-sub">For this film only</span></span></button>
    <button type="button" class="exm-item" data-ms="glob"><span class="exm-ic">${icon('layers', 15)}</span><span class="exm-txt"><span class="exm-lbl">Agent memory for all projects</span><span class="exm-sub">Shared across every film</span></span></button>`;
  sub.addEventListener('mousedown', e => e.preventDefault());
  document.body.appendChild(sub);
  const w = sub.offsetWidth || 250;
  sub.style.left = Math.max(4, Math.min(r.right + 4, window.innerWidth - w - 8)) + 'px';
  sub.style.top = Math.max(4, Math.min(r.top - 6, window.innerHeight - (sub.offsetHeight || 100) - 8)) + 'px';
  sub.querySelector('[data-ms="proj"]').onclick = (e) => { e.stopPropagation(); closeMentionMenu(); openProjectMemoryModal(); };
  sub.querySelector('[data-ms="glob"]').onclick = (e) => { e.stopPropagation(); closeMentionMenu(); openGlobalMemoryModal(); };
  mentionSubMenu = sub;
}

function moveMentionFocus(delta) {
  if (!mentionFlat.length) return;
  mentionFocusIdx = (mentionFocusIdx + delta + mentionFlat.length) % mentionFlat.length;
  document.querySelectorAll('#mention-menu-pop [data-mi]').forEach(b => {
    const on = parseInt(b.dataset.mi, 10) === mentionFocusIdx;
    b.classList.toggle('focused', on);
    if (on) b.scrollIntoView({ block: 'nearest' });
  });
}

function chooseMentionItem(idx) {
  const it = mentionFlat[idx];
  if (!it || !mentionState) return;
  const { ta, start } = mentionState;
  const end = ta.selectionStart ?? ta.value.length;
  const insertAtCaret = (text) => {
    ta.value = ta.value.slice(0, start) + text + ta.value.slice(end);
    const caret = start + text.length;
    ta.focus();
    ta.setSelectionRange(caret, caret);
  };
  if (it.kind === 'mem-root') {
    const row = document.querySelector(`#mention-menu-pop [data-mi="${idx}"]`);
    if (row && !mentionSubMenu) openMentionMemorySubmenu(row);
    return;
  }
  if (it.kind === 'section') {
    const sec = it.node;
    const kids = allCachedNodes().filter(n => n.kind !== 'section' && (n.parent_id === sec.id || (!n.parent_id && insideRect(n, sec))));
    extraContextNodeIds.add(sec.id); excludedNodeIds.delete(sec.id);
    kids.forEach(k => { extraContextNodeIds.add(k.id); excludedNodeIds.delete(k.id); });
    insertAtCaret(`@${nodeShortTitle(sec, 30)} `);
  } else if (it.kind === 'node') {
    extraContextNodeIds.add(it.node.id); excludedNodeIds.delete(it.node.id);
    insertAtCaret(`@${nodeShortTitle(it.node, 30)} `);
  } else if (it.kind === 'char') {
    const c = it.char;
    insertAtCaret(`@${c.name} `);
    const cardNode = allCachedNodes().find(n => n.kind === 'character_card' && n.ref_id === c.id);
    if (cardNode) { extraContextNodeIds.add(cardNode.id); excludedNodeIds.delete(cardNode.id); }
  } else if (it.kind === 'scene') {
    S.chatSceneCtx = it.scene.id;
    insertAtCaret(`@Scene ${it.scene.scene_num} `);
  } else if (it.kind === 'attach') {
    closeMentionMenu();
    openNodeAttachPicker();
    return;
  } else if (it.kind === 'pin-scene') {
    if (S.activeSceneId) S.chatSceneCtx = S.activeSceneId;
    closeMentionMenu();
    updateComposerChips(true);
    return;
  }
  closeMentionMenu();
  updateComposerChips(true);
}

function documentClickCloseMention(e) {
  if (!mentionState) return;
  if (e.target.closest('#mention-menu-pop') || e.target.closest('.ag-mention-sub') || e.target.closest('#chat-at-btn')) return;
  closeMentionMenu();
}
document.addEventListener('mousedown', documentClickCloseMention);
window.addEventListener('scroll', () => { if (mentionState) closeMentionMenu(); }, true);
document.addEventListener('selectionchange', () => {
  if (pendingMsgDraw) {
    const box = document.getElementById('chat-scroll-area');
    if (box && !isSelectingInside(box)) drawMessages(false);
  }
});

function openNodeAttachPicker() {
  const pid = S.projectId;
  if (!pid) { toast('Open a project first', true); return; }
  const defaultScene = S.activeSceneId || (scenesList()[0] && scenesList()[0].id) || '';
  openModal('Attach canvas node…', `
    <div style="display:flex;gap:8px;margin-bottom:10px">
      <select class="sel" id="ag-pick-scene" style="flex:1">${scenesList().map(sc => `<option value="${esc(sc.id)}" ${sc.id === defaultScene ? 'selected' : ''}>Scene ${sc.scene_num} · ${esc((sc.heading || '').slice(0, 42))}</option>`).join('')}</select>
      <input class="inp" id="ag-pick-q" placeholder="Filter nodes…" style="width:170px">
    </div>
    <div id="ag-pick-list" style="max-height:46vh;overflow-y:auto;display:flex;flex-direction:column;gap:4px"><div class="muted" style="padding:14px;font-size:12px">Loading canvas nodes…</div></div>
  `, `<button class="btn ghost" data-modal-close="1">Done</button>`, 'sh-modal flick-light-modal');
  // Wire Cancel/Done buttons added via openModal foot (openModal only binds head close buttons)
  document.querySelectorAll('#modal-foot [data-modal-close]').forEach(b => b.onclick = () => closeModal());

  let pickerNodes = [];
  const sceneSel = document.getElementById('ag-pick-scene');
  const qInp = document.getElementById('ag-pick-q');
  const listEl = document.getElementById('ag-pick-list');
  const renderList = () => {
    if (!listEl) return;
    const q = (qInp.value || '').toLowerCase();
    const filtered = pickerNodes.filter(n => !q || `${n.title || ''} ${nodeKindLabel(n)} ${n.kind}`.toLowerCase().includes(q));
    if (!filtered.length) { listEl.innerHTML = '<div class="muted" style="padding:14px;font-size:12px">No nodes on this canvas match.</div>'; return; }
    listEl.innerHTML = filtered.slice(0, 120).map((n, i) => {
      const idx = pickerNodes.indexOf(n);
      const thumb = nodeThumbUrl(n);
      return `<button type="button" class="ag-pick-row" data-pick-node="${esc(n.id)}" data-idx="${idx}">
        <span class="ag-pick-thumb">${thumb ? `<img src="${esc(thumb)}" alt="">` : icon(nodeIconName(n), 16)}</span>
        <span style="flex:1;min-width:0;text-align:left"><b style="font-size:12.5px">${esc(n.title || nodeShortTitle(n, 40))}</b><div class="muted" style="font-size:11px">${esc(nodeKindLabel(n))}</div></span>
        ${icon('plus', 14)}
      </button>`;
    }).join('');
    listEl.querySelectorAll('[data-pick-node]').forEach(b => {
      b.onclick = () => {
        const n = pickerNodes.find(x => x.id === b.dataset.pickNode);
        if (!n) return;
        extraContextNodeIds.add(n.id);
        excludedNodeIds.delete(n.id);
        nodeCache.set(n.id, n);
        closeModal();
        updateComposerChips(true);
        toast(`Attached "${nodeShortTitle(n, 30)}" to next message`);
      };
    });
  };
  const loadForScene = async (sid) => {
    listEl.innerHTML = '<div class="muted" style="padding:14px;font-size:12px">Loading canvas nodes…</div>';
    const data = await fetchSceneCanvas(sid, true).catch(() => null);
    pickerNodes = (data?.nodes || []).slice();
    renderList();
  };
  if (sceneSel) sceneSel.onchange = () => loadForScene(sceneSel.value);
  if (qInp) qInp.oninput = renderList;
  loadForScene(defaultScene);
}

/* ---------- Project memory modal ---------- */

export function openProjectMemoryModal() {
  const p = (S.bundle && S.bundle.project) || {};
  const pid = S.projectId;
  const initial = p.memory_text || '';
  openModal('Project memory', `
    <div class="muted" style="font-size:12.5px;line-height:1.55;margin-bottom:10px">Standing rules and preferences for <b>${esc(p.name || 'this project')}</b>. Added to the Director agent's context for this project — style rules, “Never” rules, character continuity and sound rules.</div>
    <textarea class="inp ag-mem-textarea" id="ag-proj-mem-ta" maxlength="16000" rows="10" placeholder="e.g. No musical score — environmental sound only. Keep Ada's red scarf in every exterior night shot.">${esc(initial)}</textarea>
    <div style="display:flex;justify-content:space-between;align-items:center;margin-top:6px;font-size:11.5px">
      <span id="ag-proj-mem-status" class="muted">Autosaves while you type</span>
      <span class="mono muted" id="ag-proj-mem-count">${initial.length.toLocaleString()} / 16,000</span>
    </div>
  `, `<button class="btn ghost" id="ag-pm-cancel">Cancel</button><button class="btn primary" id="ag-pm-save">Save memory</button>`, 'sh-modal flick-light-modal ag-mem-modal');

  const ta = document.getElementById('ag-proj-mem-ta');
  const cnt = document.getElementById('ag-proj-mem-count');
  const st = document.getElementById('ag-proj-mem-status');
  let timer = null;
  let dirty = false;
  const save = async (closeAfter) => {
    if (!document.getElementById('ag-proj-mem-ta') && !closeAfter) return;
    const text = ta ? ta.value : '';
    if (st) st.textContent = 'Saving…';
    try {
      const updated = await api(`/api/v1/projects/${pid}`, 'PATCH', { memory_text: text });
      if (S.projectId === pid && S.bundle && S.bundle.project) S.bundle.project = updated;
      dirty = false;
      if (st) st.textContent = 'Saved';
      if (closeAfter) { clearTimeout(timer); closeModal(); toast('Project memory saved'); }
    } catch (e) {
      if (st) st.textContent = 'Save failed — retry';
      toast(e.message, true);
    }
  };
  if (ta) ta.addEventListener('input', () => {
    dirty = true;
    cnt.textContent = `${ta.value.length.toLocaleString()} / 16,000`;
    if (st) st.textContent = 'Unsaved changes…';
    clearTimeout(timer);
    timer = setTimeout(() => { if (document.getElementById('ag-proj-mem-ta') && dirty) save(false); }, 900);
  });
  const cancelB = document.getElementById('ag-pm-cancel');
  if (cancelB) cancelB.onclick = () => { clearTimeout(timer); closeModal(); };
  const saveB = document.getElementById('ag-pm-save');
  if (saveB) saveB.onclick = () => { clearTimeout(timer); save(true); };
}

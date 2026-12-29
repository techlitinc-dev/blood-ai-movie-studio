import './assets_drawer.js';
import { api, esc, icon, toast, openModal, closeModal } from './api.js';
import { S } from './state.js';
import { showExtMenu } from './ui_ext.js';

let shareState = null;
let shareBusy = false;

function projectNameFor(pid) {
  const found = (S.projects || []).find(sp => ((sp && sp.row) ? sp.row : sp).id === pid);
  const row = found ? (found.row || found) : null;
  if (row && row.name) return row.name;
  if (S.projectId === pid && S.bundle && S.bundle.project) return S.bundle.project.name || 'Untitled film';
  return 'Project';
}

function shareUrlFor(token) {
  return `${location.origin}${location.pathname}?share=${token}`;
}

function sharingOn(s) {
  return !!(s && s.is_shared && s.link_access && s.link_access !== 'none');
}

function accessLabelFor(la) {
  return la === 'view' ? 'can view' : la === 'edit' ? 'can edit' : 'has no access';
}

export async function openShareModal(pid = S.projectId) {
  if (!pid) { toast('No project selected to share', true); return; }
  try {
    const [sharing] = await Promise.all([
      api(`/api/v1/projects/${pid}/sharing`),
      (S.projects || []).some(sp => ((sp && sp.row) ? sp.row : sp).id === pid)
        ? Promise.resolve()
        : api(`/api/v1/projects`).then(list => { if (Array.isArray(list)) S.projects = list; }).catch(() => {}),
    ]);
    let name = projectNameFor(pid);
    if (name === 'Project') {
      const p = await api(`/api/v1/projects/${pid}`).catch(() => null);
      if (p && p.name) name = p.name;
    }
    shareState = {
      pid,
      projectName: name,
      is_shared: !!sharing.is_shared,
      link_access: sharing.link_access || 'none',
      share_token: sharing.share_token || '',
    };
    renderShareModalShell();
    renderShareBody();
  } catch (e) { toast(e.message || 'Could not load sharing settings', true); }
}

function renderShareModalShell() {
  if (!shareState) return;
  openModal(`Share "${shareState.projectName}"`, '<div id="sh-modal-body-inner"></div>', `
    <span class="muted" id="sh-modal-status" style="margin-right:auto;font-size:11.5px"></span>
    <button class="btn ghost" id="sh-modal-done">Done</button>
  `, 'sh-modal flick-light-modal');
  const done = document.getElementById('sh-modal-done');
  if (done) done.onclick = () => closeModal();
}

function renderShareBody() {
  const host = document.getElementById('sh-modal-body-inner');
  if (!host || !shareState) return;
  const s = shareState;
  const on = sharingOn(s);
  const url = shareUrlFor(s.share_token);
  const statusSub = !on ? 'Link sharing is off' : s.link_access === 'edit' ? 'Anyone with link can edit' : 'Anyone with link can view';
  const badge = on ? '<span class="sh-badge sh-badge-shared"><span class="sh-dot"></span>Shared</span>' : '<span class="sh-badge sh-badge-private">Private</span>';

  host.innerHTML = `
    <div class="sh-invite-row">
      <input class="inp sh-email-input" type="email" placeholder="Email address" disabled aria-disabled="true" title="Email invites require multi-user accounts">
      <select class="sel sh-perm-select" disabled aria-disabled="true" title="Email invites unavailable in local single-user studio">
        <option value="edit">can edit</option>
        <option value="view">can view</option>
      </select>
      <button type="button" class="btn sh-invite-btn" disabled title="Email invites aren't available on a single-user local server">Invite</button>
    </div>
    <div class="sh-caption muted">Single-user local studio — email invites aren't available offline. Link sharing below is real and works for anyone who can reach this server.</div>

    <div class="sh-divider"></div>

    <div class="sh-link-row">
      <div class="sh-link-info">
        <div class="sh-link-title">Anyone with the link ${badge}</div>
        <div class="sh-link-sub muted">${esc(statusSub)}</div>
      </div>
      <div class="sh-link-actions">
        <button type="button" class="sh-access-btn" id="sh-access-btn" aria-haspopup="menu" title="Change link access">${esc(accessLabelFor(s.link_access))} ${icon('chevD', 15)}</button>
        <button type="button" class="sh-copy-btn" id="sh-copy-btn" title="Copy public link">${icon('link', 15)} Copy link</button>
      </div>
    </div>

    <div class="sh-divider"></div>

    <div class="sh-who-label muted">Who has access</div>
    <div class="sh-owner-row">
      <span class="sh-avatar">${icon('users', 16)}</span>
      <div class="sh-owner-txt"><b>Local studio owner</b><span class="muted">Owner · Full access</span></div>
      <span class="sh-badge sh-badge-private">You</span>
    </div>

    <div class="sh-link-tools">
      <input class="inp sh-url-preview" readonly value="${on ? esc(url) : ''}" placeholder="${on ? '' : 'Link URL appears here when sharing is on'}" title="${esc(url)}" aria-label="Share link URL">
      <button type="button" class="btn ghost" id="sh-rotate-btn" title="Issue a new link and invalidate the current URL">Rotate link</button>
      ${on ? '<button type="button" class="btn ghost sh-private-btn" id="sh-private-btn">Make private</button>' : ''}
    </div>
    <div class="sh-caption muted" style="margin-top:10px">Link guests open this project through its share token — <b>can view</b> opens a view-mode link session and <b>can edit</b> allows editing. No separate account login is required on this local server.</div>
  `;

  const accessBtn = document.getElementById('sh-access-btn');
  if (accessBtn) accessBtn.onclick = (e) => {
    e.stopPropagation();
    if (shareBusy) return;
    const r = accessBtn.getBoundingClientRect();
    const la = shareState.link_access;
    const el = showExtMenu(r.left, r.bottom + 6, [
      { label: 'has no access', subtitle: 'Link sharing is off', icon: 'lock', active: la === 'none' || !on, action: () => patchShareAccess('none', false) },
      { label: 'can view', subtitle: 'Read and comment', icon: 'story', active: on && la === 'view', action: () => patchShareAccess('view', true) },
      { label: 'can edit', subtitle: 'Full editing access', icon: 'pen', active: on && la === 'edit', action: () => patchShareAccess('edit', true) },
    ]);
    if (el) el.style.minWidth = '230px';
  };

  const copyBtn = document.getElementById('sh-copy-btn');
  if (copyBtn) copyBtn.onclick = copyShareLink;
  const rotBtn = document.getElementById('sh-rotate-btn');
  if (rotBtn) rotBtn.onclick = rotateShareLink;
  const privBtn = document.getElementById('sh-private-btn');
  if (privBtn) privBtn.onclick = () => patchShareAccess('none', false);
}

async function patchShareBody(body) {
  const res = await api(`/api/v1/projects/${shareState.pid}/sharing`, 'PATCH', body);
  shareState = {
    ...shareState,
    is_shared: !!res.is_shared,
    link_access: res.link_access || 'none',
    share_token: res.share_token || shareState.share_token,
  };
  return shareState;
}

async function patchShareAccess(la, enabled) {
  if (!shareState || shareBusy) return;
  shareBusy = true;
  setShareStatus('Updating link access…');
  try {
    await patchShareBody({ link_access: la, is_shared: !!enabled && la !== 'none' });
    renderShareBody();
    setShareStatus(la === 'none' || !enabled ? 'Link sharing is off — project is private via link' : `Link access set to “can ${la}”`);
  } catch (e) {
    setShareStatus('');
    toast(e.message, true);
  } finally { shareBusy = false; }
}

async function copyTextToClipboard(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(text); return true; }
  } catch {}
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.cssText = 'position:fixed;left:-9999px;top:-9999px;opacity:0';
    document.body.appendChild(ta);
    ta.focus(); ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch { return false; }
}

async function copyShareLink() {
  if (!shareState || shareBusy) return;
  shareBusy = true;
  try {
    if (!sharingOn(shareState)) {
      await patchShareBody({ link_access: 'view', is_shared: true });
      renderShareBody();
      const ok = await copyTextToClipboard(shareUrlFor(shareState.share_token));
      setShareStatus('Link sharing enabled (view only)');
      if (ok) toast('Link sharing enabled (view only) — link copied');
      else toast('Link sharing enabled (view only) — select the URL below to copy');
    } else {
      const ok = await copyTextToClipboard(shareUrlFor(shareState.share_token));
      if (ok) { setShareStatus('Share link copied to clipboard'); toast('Share link copied'); }
      else { toast('Clipboard blocked by browser — copy the link from the URL field below', true, 4500); }
    }
  } catch (e) { toast(e.message, true); }
  finally { shareBusy = false; }
}

async function rotateShareLink() {
  if (!shareState || shareBusy) return;
  shareBusy = true;
  setShareStatus('Rotating share link…');
  try {
    await patchShareBody({ rotate_token: true });
    renderShareBody();
    setShareStatus('New share token issued');
    toast('Share link rotated — old link no longer works');
  } catch (e) {
    setShareStatus('');
    toast(e.message, true);
  } finally { shareBusy = false; }
}

function setShareStatus(text) {
  const el = document.getElementById('sh-modal-status');
  if (el) el.textContent = text || '';
}

/* ---------- Global agent memory modal ---------- */

export async function openGlobalMemoryModal() {
  try {
    const res = await api('/api/v1/memory/global');
    const initial = (res && typeof res.text === 'string') ? res.text : (typeof res === 'string' ? res : '');
    openModal('Agent memory for all projects', `
      <div class="muted" style="font-size:12.5px;line-height:1.6;margin-bottom:10px">Saved rules and preferences here are added to the Director agent's context in every project on this server whenever this field is non-empty. (Injected into the LLM Director's system prompt under “Global rules across all films”.)</div>
      <textarea class="inp ag-mem-textarea" id="sh-global-mem-ta" maxlength="8000" rows="10" placeholder="Rules that apply to every film — e.g. Always give shots explicit camera height and lens notes. Never use slow-motion unless asked.">${esc(initial)}</textarea>
      <div style="display:flex;justify-content:space-between;align-items:center;margin-top:6px;font-size:11.5px">
        <span class="muted">Plain text rules apply directly when non-empty — no separate switch needed.</span>
        <span class="mono muted" id="sh-global-mem-count">${initial.length.toLocaleString()} / 8,000</span>
      </div>
    `, `<button class="btn ghost" id="sh-gm-cancel">Cancel</button><button class="btn primary sh-btn-dark" id="sh-gm-save">Save memory</button>`, 'sh-modal flick-light-modal ag-mem-modal');

    const ta = document.getElementById('sh-global-mem-ta');
    const cnt = document.getElementById('sh-global-mem-count');
    if (ta && cnt) ta.addEventListener('input', () => { cnt.textContent = `${ta.value.length.toLocaleString()} / 8,000`; });
    const cancel = document.getElementById('sh-gm-cancel');
    if (cancel) cancel.onclick = () => closeModal();
    const save = document.getElementById('sh-gm-save');
    if (save) save.onclick = async () => {
      save.disabled = true;
      try {
        const out = await api('/api/v1/memory/global', 'POST', { text: ta ? ta.value : '' });
        if (cnt && typeof out?.text === 'string') cnt.textContent = `${out.text.length.toLocaleString()} / 8,000`;
        closeModal();
        toast('Global agent memory saved');
      } catch (e) {
        save.disabled = false;
        toast(e.message, true);
      }
    };
    if (ta) setTimeout(() => ta.focus(), 40);
  } catch (e) { toast(e.message || 'Could not load global agent memory', true); }
}

/* ---------- Studio Home project card ⋯ menus ---------- */

function cardProjectName(card, pid) {
  const found = (S.projects || []).find(sp => ((sp && sp.row) ? sp.row : sp).id === pid);
  if (found) return ((found.row || found).name) || projectNameFor(pid);
  const el = card ? card.querySelector('.film-poster') : null;
  return el ? (el.textContent || '').replace('Active project', '').trim() || 'Project' : 'Project';
}

function openProjectCardMenu(x, y, pid, card) {
  const name = cardProjectName(card, pid);
  showExtMenu(x, y, [
    { label: 'Rename', icon: 'pen', action: () => openRenameProjectModal(pid, name) },
    { label: 'Duplicate', icon: 'layers', action: () => duplicateProjectById(pid) },
    { label: 'Share…', icon: 'link', action: () => openShareModal(pid) },
    { divider: true },
    { label: 'Delete', icon: 'x', danger: true, action: () => confirmDeleteProject(pid, name) },
  ]);
}

function bindFilmCardsOnce() {
  document.querySelectorAll('.film-card[data-film]').forEach(card => {
    if (card.dataset.cmBound === '1') return;
    card.dataset.cmBound = '1';
    const poster = card.querySelector('.film-poster') || card;
    if (!poster.querySelector('.film-card-more')) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'film-card-more';
      btn.title = 'Project options';
      btn.setAttribute('aria-label', 'Project options');
      btn.textContent = '⋯';
      poster.appendChild(btn);
    }
  });
}

let cardScanTimer = null;
const cardObserver = new MutationObserver(() => {
  if (cardScanTimer) return;
  cardScanTimer = setTimeout(() => { cardScanTimer = null; bindFilmCardsOnce(); }, 60);
});

function startCardObserver() {
  if (!document.body || cardObserver.__started) return;
  cardObserver.__started = true;
  cardObserver.observe(document.body, { childList: true, subtree: true });
  bindFilmCardsOnce();
}
startCardObserver();
document.addEventListener('DOMContentLoaded', startCardObserver);

document.addEventListener('click', (e) => {
  const btn = e.target.closest('.film-card-more');
  if (!btn) return;
  const card = btn.closest('.film-card[data-film]');
  if (!card) return;
  e.preventDefault();
  e.stopPropagation();
  e.stopImmediatePropagation();
  openProjectCardMenu(e.clientX, e.clientY, card.dataset.film, card);
}, true);

document.addEventListener('contextmenu', (e) => {
  const card = e.target.closest('.film-card[data-film]');
  if (!card) return;
  e.preventDefault();
  e.stopPropagation();
  openProjectCardMenu(e.clientX, e.clientY, card.dataset.film, card);
});

function openRenameProjectModal(pid, currentName) {
  openModal('Rename project', `
    <label style="display:block;font-size:12px;color:#333;margin-bottom:6px;font-weight:500">Project name</label>
    <input class="inp" id="sh-ren-inp" maxlength="200" value="${esc(currentName)}" placeholder="Project name" style="width:100%">
  `, `<button class="btn ghost" id="sh-ren-cancel">Cancel</button><button class="btn primary sh-btn-dark" id="sh-ren-ok">Rename</button>`, 'sh-modal flick-light-modal sh-small-modal');
  const inp = document.getElementById('sh-ren-inp');
  if (inp) { setTimeout(() => { inp.focus(); inp.select(); }, 40); }
  const cancel = document.getElementById('sh-ren-cancel');
  if (cancel) cancel.onclick = () => closeModal();
  const submit = async () => {
    const name = inp ? inp.value.trim() : '';
    if (!name) { toast('Project name cannot be empty', true); return; }
    try {
      await api(`/api/v1/projects/${pid}`, 'PATCH', { name });
      closeModal();
      S.projects = await api('/api/v1/projects').catch(() => S.projects || []);
      if (pid === S.projectId) {
        if (S.bundle && S.bundle.project) S.bundle.project.name = name;
        if (window.__appActions?.refreshBundle) await window.__appActions.refreshBundle();
      }
      if (S.tab === 'studio' && window.__appActions?.refreshCurrentView) await window.__appActions.refreshCurrentView(true);
      toast('Renamed project');
    } catch (e) { toast(e.message, true); }
  };
  const ok = document.getElementById('sh-ren-ok');
  if (ok) ok.onclick = submit;
  if (inp) inp.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); submit(); } };
}

async function duplicateProjectById(pid) {
  try {
    toast('Duplicating project…');
    const res = await api(`/api/v1/projects/${pid}/duplicate`, 'POST', {});
    const newRow = (res && (res.id || res.project?.id || res.row?.id)) ? (res.id ? res : (res.project || res.row)) : null;
    S.projects = await api('/api/v1/projects').catch(() => S.projects || []);
    if (S.tab === 'studio' && window.__appActions?.refreshCurrentView) await window.__appActions.refreshCurrentView(true);
    toast(newRow && newRow.name ? `Duplicated project as “${newRow.name}”` : 'Duplicated project');
  } catch (e) { toast(e.message, true, 5000); }
}

function confirmDeleteProject(pid, name) {
  openModal('Delete project?', `
    <div style="font-size:13.5px;line-height:1.6;color:#242424">Delete <b>${esc(name)}</b> and all its scenes, shots and generations?</div>
    <div class="muted" style="font-size:12px;margin-top:8px">This permanently removes the project's story, storyboard, canvas and chat records on this server and cannot be undone.</div>
  `, `<button class="btn ghost" id="sh-del-cancel">Cancel</button><button class="btn sh-btn-danger" id="sh-del-ok">Delete project</button>`, 'sh-modal flick-light-modal sh-small-modal');
  const cancel = document.getElementById('sh-del-cancel');
  if (cancel) cancel.onclick = () => closeModal();
  const ok = document.getElementById('sh-del-ok');
  if (ok) ok.onclick = async () => {
    ok.disabled = true;
    try {
      await api(`/api/v1/projects/${pid}`, 'DELETE');
      closeModal();
      toast('Deleted project');
      const wasActive = pid === S.projectId;
      if (wasActive) localStorage.removeItem('flickPid');
      S.projects = await api('/api/v1/projects').catch(() => []);
      if (!Array.isArray(S.projects)) S.projects = [];
      if (!S.projects.length) {
        const p = await api('/api/v1/projects', 'POST', { name: 'My First Feature', logline: '', genre: 'Cinematic drama' });
        S.projects = [{ row: p }];
      }
      if (wasActive) {
        const first = S.projects[0].row || S.projects[0];
        if (window.__appActions?.switchProject) await window.__appActions.switchProject(first.id);
        if (window.__appActions?.switchTab) await window.__appActions.switchTab('studio');
      } else if (S.tab === 'studio' && window.__appActions?.refreshCurrentView) {
        await window.__appActions.refreshCurrentView(true);
      }
    } catch (e) {
      ok.disabled = false;
      toast(e.message, true, 5000);
    }
  };
}

window.addEventListener('flick:open-share', (e) => {
  openShareModal(e.detail && e.detail.pid);
});

window.__openShareModal = openShareModal;
window.__openGlobalMemory = openGlobalMemoryModal;

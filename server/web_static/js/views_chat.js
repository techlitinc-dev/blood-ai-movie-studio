import { api, esc, icon, toast, openModal, closeModal, showCtxMenu } from './api.js';
import { S } from './state.js';
import { renderApprovalDecisionUI } from './views_storyboard.js';

let chatFetchBusy = false;
let lastMsgSig = '';
let inlineApprovalCache = {};
const approvalDetailCache = {};

const PERSONAS = [
  ['director', 'Film Director'], ['storybuilder', 'Storybuilder'], ['dp', 'Director of Photography'],
  ['production_designer', 'Production Designer'], ['acting', 'Acting Coach'], ['editor', 'Film Editor'],
];

function parseMeta(m) {
  try { return m.meta_json ? JSON.parse(m.meta_json) : {}; } catch { return {}; }
}

function msgSignature(list) {
  return list.map(m => `${m.id}:${m.status}:${(m.text || '').length}`).join('|');
}

export async function initChatsForProject() {
  S.chats = await api(`/api/v1/projects/${S.projectId}/chats`).catch(() => []);
  if (S.chats.length && (!S.activeChatId || !S.chats.some(c => c.id === S.activeChatId))) {
    S.activeChatId = S.chats[S.chats.length - 1].id;
  }
  lastMsgSig = '';
  if (S.activeChatId) {
    try { S.chatMessages = await api(`/api/v1/chats/${S.activeChatId}/messages`); } catch { S.chatMessages = []; }
    lastMsgSig = msgSignature(S.chatMessages);
  }
}

export function renderChatDock() {
  document.body.classList.toggle('chat-open', S.chatOpen);
  document.body.classList.toggle('chat-collapsed', S.chatCollapsed);
  const dock = document.getElementById('chat-dock');
  dock.className = `chat-dock ${S.chatCollapsed ? 'collapsed' : ''}`;
  const scene = S.sceneTiles.map(t => t.row || t).find(s => s.id === S.activeSceneId) || {};
  const mode = (S.bundle && S.bundle.project && S.bundle.project.approval_mode) || 'auto';

  dock.innerHTML = `
    <div class="chat-head" id="chat-head-bar" style="cursor:pointer" title="Click to ${S.chatCollapsed ? 'open' : 'collapse'} AI Director">
      <span class="chat-title-dot"></span>
      <b style="font-size:12.5px">AI Director</b>
      ${S.chatCollapsed
        ? '<span class="muted" style="font-size:11px">Ask for scenes, shots, rewrites…</span><div style="flex:1"></div><button class="btn ghost sm" id="chat-appr-bell" title="Pending approvals" style="position:relative;padding:4px 7px">' + icon('bell', 14) + ((S.approvals || []).length ? `<span class="notif-badge">${S.approvals.length}</span>` : '') + '</button><button class="btn ghost sm" id="chat-collapse-btn" title="Expand">▲</button>'
        : `<select class="sel" id="chat-persona-sel" style="width:126px;padding:3px 6px;font-size:11px;margin-left:4px" title="Agent persona">
        ${PERSONAS.map(([k, l]) => `<option value="${k}" ${S.chatPersona === k ? 'selected' : ''}>${l}</option>`).join('')}
      </select>
      <div style="flex:1"></div>
      <button class="btn ghost sm" id="chat-appr-bell" title="Pending approvals" style="position:relative;padding:4px 7px">${icon('bell', 14)}${(S.approvals || []).length ? `<span class="notif-badge">${S.approvals.length}</span>` : ''}</button>
      <button class="btn ghost sm" id="chat-collapse-btn" title="Minimize">—</button>`}
    </div>
    <div class="chat-body-wrap">
      <div class="chat-tabs" id="chat-tabs-bar">
        ${(S.chats || []).slice(-6).map(t => `<button class="chat-tab ${t.id === S.activeChatId ? 'active' : ''}" data-th="${esc(t.id)}" style="border:none;text-align:left" title="${esc(t.title)}"><span style="overflow:hidden;text-overflow:ellipsis">${esc(t.title)}</span>${t.id === S.activeChatId ? '<span class="x-close" data-delth="" style="opacity:.5">·</span>' : ''}</button>`).join('')}
        <button class="chat-tab" id="chat-new-btn" title="New thread">+</button>
      </div>
      <div class="chat-scroll" id="chat-scroll"></div>
      <div class="chat-ctx-tray" id="chat-ctx-tray"></div>
      <div class="chat-input-area">
        <div class="chat-box" style="position:relative">
          <textarea id="chat-textarea" placeholder="Direct the film… @ to mention a scene or character" style="width:100%;background:transparent;border:none;color:var(--text-0);font-size:12.5px;min-height:44px;max-height:110px;resize:none;outline:none;font-family:inherit"></textarea>
        </div>
        <div class="chat-tools-row">
          <select class="sel" id="chat-mode-sel" title="Generation approval policy" style="width:auto;font-size:10.5px;padding:2px 6px">
            ${[['manual', 'Manual'], ['auto', 'Auto'], ['autopilot', 'Autopilot']].map(([v, l]) => `<option value="${v}" ${mode === v ? 'selected' : ''}>${l}</option>`).join('')}
          </select>
          <button class="btn ghost sm" id="chat-attach-btn" title="Attach reference image" style="padding:4px 6px">${icon('plus', 14)}</button>
          <input type="file" id="chat-attach-file" accept="image/*" style="display:none">
          <button class="btn ghost sm" id="chat-mic-btn" title="Dictate (browser speech recognition)" style="padding:4px 6px">${icon('mic', 14)}</button>
          <div style="flex:1"></div>
          <button class="btn primary sm" id="chat-send-btn">Send ⏎</button>
        </div>
      </div>
    </div>`;

  document.getElementById('chat-collapse-btn').onclick = (e) => { e.stopPropagation(); S.chatCollapsed = !S.chatCollapsed; renderChatDock(); drawMessages(true); };
  document.getElementById('chat-head-bar').onclick = (e) => {
    if (e.target.closest('button') || e.target.closest('select')) return;
    S.chatCollapsed = !S.chatCollapsed; renderChatDock(); drawMessages(true);
  };
  const ps = document.getElementById('chat-persona-sel');
  if (ps) ps.onchange = (e) => { S.chatPersona = e.target.value; };
  document.getElementById('chat-appr-bell').onclick = openApprovalsModal;
  document.getElementById('chat-new-btn').onclick = async () => {
    try {
      const t = await api(`/api/v1/projects/${S.projectId}/chats`, 'POST', { title: `Chat ${(S.chats || []).length + 1}`, persona: S.chatPersona });
      S.chats.push(t); S.activeChatId = t.id; S.chatMessages = []; lastMsgSig = '';
      renderChatDock(); drawMessages(true);
    } catch (e) { toast(e.message, true); }
  };
  dock.querySelectorAll('[data-th]').forEach(b => {
    b.onclick = async () => {
      S.activeChatId = b.dataset.th;
      lastMsgSig = ''; S.chatMessages = [];
      try { S.chatMessages = await api(`/api/v1/chats/${S.activeChatId}/messages`); } catch {}
      lastMsgSig = msgSignature(S.chatMessages);
      renderChatDock(); drawMessages(true);
    };
  });
  document.getElementById('chat-mode-sel').onchange = async (e) => {
    await api(`/api/v1/projects/${S.projectId}`, 'PATCH', { approval_mode: e.target.value });
    if (S.bundle) S.bundle.project.approval_mode = e.target.value;
    toast(`Approval mode: ${e.target.value}`);
  };

  const ta = document.getElementById('chat-textarea');
  ta.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendChatFromInput(); }
  });
  ta.addEventListener('input', () => { maybeShowMentionMenu(ta); });
  document.getElementById('chat-send-btn').onclick = sendChatFromInput;

  document.getElementById('chat-attach-btn').onclick = () => document.getElementById('chat-attach-file').click();
  document.getElementById('chat-attach-file').onchange = async (e) => {
    const f = e.target.files[0]; if (!f) return;
    const b64 = await new Promise(r => { const fr = new FileReader(); fr.onload = () => r(String(fr.result).split(',')[1]); fr.readAsDataURL(f); });
    try {
      const up = await api('/api/v1/uploads', 'POST', { filename: f.name, data_b64: b64 });
      ta.value = (ta.value + ` Reference image: ${up.url}`).trim();
      toast('Reference image attached — add instruction and press Send');
    } catch (err) { toast(err.message, true); }
  };
  document.getElementById('chat-mic-btn').onclick = () => {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) { toast('Browser speech dictation unavailable — use Audio Studio (rail mic icon) to record line takes'); return; }
    const rec = new SR();
    rec.lang = 'en-US'; rec.interimResults = false;
    toast('Listening… speak your direction');
    rec.onresult = (ev) => { ta.value = (ta.value + ' ' + ev.results[0][0].transcript).trim(); };
    rec.onerror = () => toast('Speech capture error');
    rec.start();
  };

  drawCtxTray();
  drawMessages(true);
}

function drawCtxTray() {
  const tray = document.getElementById('chat-ctx-tray');
  if (!tray) return;
  const chips = [];
  const sid = S.chatSceneCtx || S.activeSceneId;
  if (sid) {
    const sc = S.sceneTiles.map(t => t.row || t).find(s => s.id === sid);
    chips.push(`<span class="ctx-chip">${icon('story', 10)} ${esc(sc ? `Sc ${sc.scene_num}` : 'Scene')}${!S.chatSceneCtx ? '' : ' (pinned)'}${S.chatSceneCtx ? `<span data-rmctx="scene" style="cursor:pointer;font-weight:700">×</span>` : ''}</span>`);
  }
  if (S.canvasSel && S.canvasSel.size) chips.push(`<span class="ctx-chip">${icon('canvas', 10)} ${S.canvasSel.size} canvas node(s)</span>`);
  tray.innerHTML = chips.join('');
  tray.querySelectorAll('[data-rmctx]').forEach(x => x.onclick = () => { S.chatSceneCtx = ''; drawCtxTray(); });
}

function drawMessages(forceScroll) {
  const box = document.getElementById('chat-scroll');
  if (!box) return;
  const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 140;
  const list = S.chatMessages || [];
  box.innerHTML = list.length ? list.map(m => {
    if (m.role === 'user') {
      return `<div class="msg user"><div class="msg-bubble">${esc(m.text)}</div></div>`;
    }
    const meta = parseMeta(m);
    const working = m.status === 'working';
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
        ${meta.approval_id ? `<div class="approval-card" id="in-appr-${esc(meta.approval_id)}" data-appr-id="${esc(meta.approval_id)}"><div class="muted" style="font-size:11px">Loading approval items…</div></div>` : ''}
        ${(meta.suggestions || []).length ? `<div class="chat-suggest-row">${meta.suggestions.map(s => `<button class="preset-chip" data-sug="${esc(s)}">${esc(s)}</button>`).join('')}</div>` : ''}
        ${(meta.links || []).length ? `<div class="chat-suggest-row">${meta.links.map((l, i) => `<button class="chip teal" data-lnk-idx="${i}" data-mid="${esc(m.id)}">${esc(l.label)}</button>`).join('')}</div>` : ''}
        ${(meta.op_group_id || (meta.diffs && meta.diffs.length)) ? `<div style="margin-top:8px;display:flex;justify-content:flex-end"><button class="btn ghost sm" data-undo-grp="${esc(meta.op_group_id || '')}" style="font-size:10.5px;color:var(--text-2)">Revert this change</button></div>` : ''}
      </div>
    </div>`;
  }).join('') : `<div class="muted" style="font-size:12px;padding:14px;line-height:1.6">Welcome to the Director's room.<br>Try:<br>• “Plan shots for this scene”<br>• “Write a scene about the lighthouse keeper at dawn and plan shots”<br>• “Tighten Ada's last line”</div>`;

  // Bind actions
  box.querySelectorAll('[data-sug]').forEach(b => { b.onclick = () => sendChatText(b.dataset.sug); });
  box.querySelectorAll('[data-undo-grp]').forEach(b => {
    b.onclick = async () => {
      try {
        const r = await api(`/api/v1/undo/${b.dataset.undoGrp}`, 'POST');
        toast(`Reverted ${r.reverted || 0} item(s)${r.skipped ? `, skipped ${r.skipped} (edited since)` : ''}`);
        if (window.__appActions) window.__appActions.refreshAfterAgent();
      } catch (e) { toast(e.message, true, 5000); }
    };
  });
  box.querySelectorAll('[data-lnk-idx]').forEach(b => {
    b.onclick = () => {
      const m = list.find(x => x.id === b.dataset.mid);
      if (!m) return;
      const l = parseMeta(m).links[parseInt(b.dataset.lnkIdx, 10)];
      if (!l) return;
      if (l.kind === 'storyboard') window.__appActions.switchTab('storyboard');
      else if (l.kind === 'editor') window.__appActions.switchTab('editor');
      else if (l.kind === 'continuity') window.__appActions.openContinuityModal();
      else { if (l.id) S.activeSceneId = l.id; window.__appActions.openScene(l.id || S.activeSceneId); }
    };
  });

  box.querySelectorAll('[data-appr-id]').forEach(el => {
    hydrateInlineApproval(el, el.dataset.apprId);
  });

  if (forceScroll || nearBottom) box.scrollTop = box.scrollHeight;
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
  el.innerHTML = `
    <div class="approval-head"><span>Staged generation (${items.length})</span><span class="mono" style="font-size:11px">$${((av.row.est_cost_cents || items.reduce((s, i) => s + i.est_cost_cents, 0)) / 100).toFixed(2)}</span></div>
    ${items.slice(0, 7).map(it => `<label class="appr-item"><input type="checkbox" data-ia-chk="${esc(it.gen_id)}" ${it.checked ? 'checked' : ''}><span style="flex:1">${esc(it.label || it.kind)}</span><span class="muted mono" style="font-size:10px">${esc(it.model)}</span></label>`).join('')}
    ${items.length > 7 ? `<div class="muted" style="font-size:10.5px;padding-top:4px">+${items.length - 7} more in full review</div>` : ''}
    <div style="display:flex;gap:6px;margin-top:9px;justify-content:flex-end">
      <button class="btn ghost sm" data-ia-review="${esc(av.row.id)}">Edit models…</button>
      <button class="btn primary sm" data-ia-run="${esc(av.row.id)}">Run selected</button>
    </div>`;
  el.querySelector('[data-ia-review]').onclick = () => renderApprovalDecisionUI(av, 'Review staged generations');
  el.querySelector('[data-ia-run]').onclick = async () => {
    const checkedIds = new Set(Array.from(el.querySelectorAll('[data-ia-chk]:checked')).map(c => c.dataset.iaChk));
    const decisions = items.map(it => ({ gen_id: it.gen_id, checked: checkedIds.has(it.gen_id), model: it.model, prompt: it.prompt }));
    try {
      await api(`/api/v1/approvals/${av.row.id}/decide`, 'POST', { decisions, skip_all: false });
      delete approvalDetailCache[av.row.id];
      toast('Selected generations started');
      el.innerHTML = `<div class="approval-head"><span>Approved</span><span class="badge green">running</span></div>`;
      if (window.__appActions) window.__appActions.triggerPoll();
    } catch (e) { toast(e.message, true, 5000); }
  };
}

export function pollChatMessages() {
  if (!S.activeChatId || chatFetchBusy) return;
  chatFetchBusy = true;
  api(`/api/v1/chats/${S.activeChatId}/messages`).then(list => {
    chatFetchBusy = false;
    const sig = msgSignature(list || []);
    if (sig !== lastMsgSig) {
      const hadWorking = (S.chatMessages || []).some(m => m.status === 'working');
      S.chatMessages = list;
      lastMsgSig = sig;
      if (S.chatCollapsed) return;
      drawMessages(false);
      if (hadWorking && !(list || []).some(m => m.status === 'working')) {
        if (window.__appActions) window.__appActions.refreshAfterAgent();
      }
    }
  }).catch(() => { chatFetchBusy = false; });
}

export async function sendChatFromInput() {
  const ta = document.getElementById('chat-textarea');
  if (!ta) return;
  const txt = ta.value.trim();
  if (!txt) return;
  ta.value = '';
  closeMentionMenu();
  await sendChatText(txt);
}

export async function sendChatText(text) {
  const nodeIds = S.canvasSel && S.canvasSel.size ? Array.from(S.canvasSel) : [];
  const ctxLabel = S.activeSceneId ? `Active scene canvas` : '';
  try {
    const res = await api(`/api/v1/projects/${S.projectId}/chat`, 'POST', {
      thread_id: S.activeChatId || '', text, persona: S.chatPersona,
      scene_id: S.chatSceneCtx || S.activeSceneId || '', node_ids: nodeIds, context_label: ctxLabel,
    });
    S.activeChatId = res.thread_id;
    S.chats = await api(`/api/v1/projects/${S.projectId}/chats`).catch(() => S.chats);
    // Render tabs without losing input focus
    renderChatDock();
    S.chatMessages = await api(`/api/v1/chats/${S.activeChatId}/messages`).catch(() => []);
    lastMsgSig = msgSignature(S.chatMessages);
    drawMessages(true);
    if (window.__appActions) window.__appActions.triggerPoll();
  } catch (e) { toast(e.message, true, 5000); }
}

export async function openApprovalsModal() {
  const list = S.approvals && S.approvals.length ? S.approvals : await api(`/api/v1/projects/${S.projectId}/approvals?pending=1`).catch(() => []);
  if (!list.length) { toast('No pending approvals — batches will run automatically per policy'); return; }
  try {
    const av = await api(`/api/v1/approvals/${list[0].id}`);
    renderApprovalDecisionUI(av, `Pending Approvals (${list.length})`);
  } catch (e) { toast(e.message, true); }
}

function maybeShowMentionMenu(ta) {
  closeMentionMenu();
  const pos = ta.selectionStart;
  const before = ta.value.slice(0, pos);
  const m = before.match(/(?:^|\s)@([\w ]*)$/);
  if (!m) return;
  const q = m[1].toLowerCase();
  const cands = [];
  S.sceneTiles.map(t => t.row || t).forEach(sc => { if (sc.heading.toLowerCase().includes(q)) cands.push({ label: `Sc ${sc.scene_num} · ${sc.heading}`, val: sc.heading, sceneId: sc.id }); });
  (S.bundle.characters || []).forEach(c => { if (c.name.toLowerCase().includes(q)) cands.push({ label: `Cast · ${c.name}`, val: c.name, sceneId: '' }); });
  if (!cands.length) return;
  const r = ta.getBoundingClientRect();
  const menu = document.createElement('div');
  menu.className = 'mention-menu';
  menu.id = 'mention-menu-pop';
  menu.style.left = Math.min(window.innerWidth - 270, r.left) + 'px';
  menu.style.bottom = (window.innerHeight - r.top + 6) + 'px';
  menu.innerHTML = cands.slice(0, 8).map((c, i) => `<div class="mention-item" data-mi="${i}"><span style="overflow:hidden;text-overflow:ellipsis">${esc(c.label)}</span></div>`).join('');
  document.body.appendChild(menu);
  menu.querySelectorAll('[data-mi]').forEach(el => {
    el.onmousedown = (e) => {
      e.preventDefault();
      const chosen = cands[parseInt(el.dataset.mi, 10)];
      const nextPos = before.length - m[1].length - 1;
      ta.value = ta.value.slice(0, nextPos) + chosen.val + ' ' + ta.value.slice(pos);
      ta.focus();
      if (chosen.sceneId) { S.chatSceneCtx = chosen.sceneId; drawCtxTray(); }
      closeMentionMenu();
    };
  });
}
function closeMentionMenu() {
  const m = document.getElementById('mention-menu-pop');
  if (m) m.remove();
}

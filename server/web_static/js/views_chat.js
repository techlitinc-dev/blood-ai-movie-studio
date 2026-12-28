import { api, esc, icon, toast, openModal, closeModal, showCtxMenu, mediaUrl } from './api.js';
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
  const isSide = S.tab === 'canvas';
  const expandedSide = isSide && !S.chatCollapsed;
  document.body.classList.toggle('chat-open', !S.chatCollapsed);
  document.body.classList.toggle('chat-side-open', expandedSide);
  document.body.classList.toggle('chat-collapsed', S.chatCollapsed);
  const dock = document.getElementById('chat-dock');
  dock.className = isSide ? `chat-dock flick-side ${S.chatCollapsed ? 'collapsed' : ''}` : `chat-dock ${S.chatCollapsed ? 'collapsed' : ''}`;
  const mode = (S.bundle && S.bundle.project && S.bundle.project.approval_mode) || 'auto';
  const curThread = (S.chats || []).find(c => c.id === S.activeChatId) || { title: 'New chat' };
  const bellHtml = `${icon('bell', 14)}${(S.approvals || []).length ? `<span class="notif-badge">${S.approvals.length}</span>` : ''}`;

  if (isSide) {
    if (S.chatCollapsed) {
      dock.innerHTML = `
        <div class="chat-head" id="chat-head-bar" style="cursor:pointer;height:38px;padding:6px 12px" title="Open AI Director">
          <span class="chat-title-dot"></span><b style="font-size:12px;color:#e6e2da">AI Director</b>
          <div style="flex:1"></div>
          <button class="cv-plain-btn" id="chat-appr-bell" title="Pending approvals">${bellHtml}</button>
          <button class="cv-plain-btn" id="chat-collapse-btn" title="Expand chat">«</button>
        </div>`;
    } else {
      dock.innerHTML = `
        <div class="chat-head flick-side-head" id="chat-head-bar" style="cursor:default">
          <button class="cv-plain-btn" id="chat-collapse-btn" title="Collapse chat" style="font-size:14px;letter-spacing:-2px;padding:2px 6px">»</button>
          <button class="chat-new-label" id="chat-title-btn" title="Switch chat thread">${esc(curThread.title || 'New chat')} ▾</button>
          <button class="cv-plain-btn" id="chat-new-btn" title="New chat" style="font-size:16px">+</button>
          <div style="flex:1"></div>
          <button class="cv-plain-btn ${S.showStarters ? 'active' : ''}" id="chat-starters-btn" title="Show/hide starter ideas" style="font-size:13px">✦</button>
          <button class="cv-plain-btn" id="chat-threads-btn" title="Chat history" style="font-size:14px">↺</button>
          <button class="cv-plain-btn" id="chat-appr-bell" title="Pending approvals" style="position:relative;padding:3px 6px">${bellHtml}</button>
        </div>
        <div class="chat-body-wrap flick-side-body">
          <div id="chat-welcome"></div>
          <div class="chat-scroll" id="chat-scroll"></div>
          <div class="chat-ctx-tray" id="chat-ctx-tray"></div>
          <div style="padding:4px 14px 0"><button class="chat-help-link" id="chat-help-link">${icon('help', 13)} Need help</button></div>
          <div class="chat-input-area flick-side-input">
            <div class="chat-box flick-chat-box">
              <textarea id="chat-textarea" placeholder="Direct a shot, write a scene… @ to mention" style="width:100%;background:transparent;border:none;color:#e8e5df;font-size:12.5px;min-height:38px;max-height:100px;resize:none;outline:none;font-family:inherit"></textarea>
            </div>
            <div class="chat-tools-row" style="align-items:center;margin-top:4px">
              <button class="cv-plain-btn" id="chat-attach-btn" title="Attach reference image" style="padding:4px 6px"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M21.4 11.05l-9.19 9.19a6 6 0 01-8.49-8.49l9.19-9.19a4 4 0 015.66 5.66l-9.2 9.19a2 2 0 01-2.83-2.83l8.49-8.48"/></svg></button>
              <input type="file" id="chat-attach-file" accept="image/*" style="display:none">
              <button class="cv-plain-btn" id="chat-at-btn" title="Mention scene or character" style="font-size:15px;padding:3px 7px">@</button>
              <button class="cv-plain-btn" id="chat-persona-btn" title="Agent persona (${esc(S.chatPersona)})" style="padding:4px 6px">${icon('spark', 15)}</button>
              <div style="flex:1"></div>
              <select class="chat-auto-sel" id="chat-mode-sel" title="Approval policy">
                ${[['manual', 'Manual'], ['auto', 'Auto'], ['autopilot', 'Autopilot']].map(([v, l]) => `<option value="${v}" ${mode === v ? 'selected' : ''}>${l}</option>`).join('')}
              </select>
              <button class="chat-send-round" id="chat-send-btn" title="Send (Enter)" style="background:#2c2c2c;color:#ddd">↑</button>
              <button class="chat-mic-round" id="chat-mic-btn" title="Speak your idea"><svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="#111" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg></button>
            </div>
          </div>
        </div>`;
    }
  } else {
    // Compact floating dock on non-canvas tabs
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
          ${(S.chats || []).slice(-6).map(t => `<button class="chat-tab ${t.id === S.activeChatId ? 'active' : ''}" data-th="${esc(t.id)}" style="border:none;text-align:left" title="${esc(t.title)}">${esc(t.title)}</button>`).join('')}
          <button class="chat-tab" id="chat-new-btn-non">+</button>
        </div>
        <div class="chat-scroll" id="chat-scroll"></div>
        <div class="chat-ctx-tray" id="chat-ctx-tray"></div>
        <div class="chat-input-area">
          <div class="chat-box">
            <textarea id="chat-textarea" placeholder="Direct the film… @ to mention a scene or character" style="width:100%;background:transparent;border:none;color:var(--text-0);font-size:12.5px;min-height:44px;max-height:110px;resize:none;outline:none;font-family:inherit"></textarea>
          </div>
          <div class="chat-tools-row">
            <select class="sel" id="chat-mode-sel" style="width:auto;font-size:10.5px;padding:2px 6px">${[['manual', 'Manual'], ['auto', 'Auto'], ['autopilot', 'Autopilot']].map(([v, l]) => `<option value="${v}" ${mode === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
            <button class="btn ghost sm" id="chat-attach-btn" style="padding:4px 6px">${icon('plus', 14)}</button>
            <input type="file" id="chat-attach-file" accept="image/*" style="display:none">
            <div style="flex:1"></div>
            <button class="btn primary sm" id="chat-send-btn">Send ⏎</button>
          </div>
        </div>
      </div>`;
  }

  const cb = document.getElementById('chat-collapse-btn');
  if (cb) cb.onclick = (e) => { e.stopPropagation(); S.chatCollapsed = !S.chatCollapsed; renderChatDock(); drawMessages(true); drawWelcomeSide(); };
  const hb = document.getElementById('chat-head-bar');
  if (hb) hb.onclick = (e) => {
    if (!S.chatCollapsed) return;
    if (e.target.closest('button')) return;
    S.chatCollapsed = false; renderChatDock(); drawMessages(true); drawWelcomeSide();
  };
  const ps = document.getElementById('chat-persona-sel');
  if (ps) ps.onchange = (e) => { S.chatPersona = e.target.value; };
  const bell = document.getElementById('chat-appr-bell');
  if (bell) bell.onclick = (e) => { e.stopPropagation(); openApprovalsModal(); };

  const newThread = async () => {
    try {
      const t = await api(`/api/v1/projects/${S.projectId}/chats`, 'POST', { title: `New chat ${(S.chats || []).length + 1}`, persona: S.chatPersona });
      S.chats.push(t); S.activeChatId = t.id; S.chatMessages = []; lastMsgSig = '';
      S.hideStarters = false;
      renderChatDock(); drawMessages(true); drawWelcomeSide();
    } catch (e) { toast(e.message, true); }
  };
  const nb1 = document.getElementById('chat-new-btn'); if (nb1) nb1.onclick = (e) => { e.stopPropagation(); newThread(); };
  const nb2 = document.getElementById('chat-new-btn-non'); if (nb2) nb2.onclick = newThread;

  const switchThread = async (tid) => {
    S.activeChatId = tid; lastMsgSig = ''; S.chatMessages = [];
    try { S.chatMessages = await api(`/api/v1/chats/${S.activeChatId}/messages`); } catch {}
    lastMsgSig = msgSignature(S.chatMessages);
    renderChatDock(); drawMessages(true); drawWelcomeSide();
  };
  dock.querySelectorAll('[data-th]').forEach(b => { b.onclick = () => switchThread(b.dataset.th); });

  const showThreadMenu = (x, y) => {
    showCtxMenu(x, y, (S.chats || []).map(t => ({ label: `${t.title}${t.id === S.activeChatId ? '  ✓' : ''}`, action: () => switchThread(t.id) })));
  };
  const ttb = document.getElementById('chat-title-btn');
  if (ttb) ttb.onclick = (e) => { const r = ttb.getBoundingClientRect(); showThreadMenu(r.left, r.bottom + 4); };
  const trb = document.getElementById('chat-threads-btn');
  if (trb) trb.onclick = (e) => { const r = trb.getBoundingClientRect(); showThreadMenu(r.right - 240, r.bottom + 4); };
  const stb = document.getElementById('chat-starters-btn');
  if (stb) stb.onclick = (e) => { e.stopPropagation(); S.hideStarters = !S.hideStarters; S.showStarters = false; renderChatDock(); drawMessages(true); drawWelcomeSide(); };

  const ms = document.getElementById('chat-mode-sel');
  if (ms) ms.onchange = async (e) => {
    await api(`/api/v1/projects/${S.projectId}`, 'PATCH', { approval_mode: e.target.value });
    if (S.bundle) S.bundle.project.approval_mode = e.target.value;
    toast(`Approval mode: ${e.target.value}`);
  };

  const ta = document.getElementById('chat-textarea');
  if (ta) {
    ta.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendChatFromInput(); }
    });
    ta.addEventListener('input', () => { maybeShowMentionMenu(ta); });
  }
  const sb = document.getElementById('chat-send-btn'); if (sb) sb.onclick = sendChatFromInput;

  const ab = document.getElementById('chat-attach-btn');
  if (ab) ab.onclick = () => document.getElementById('chat-attach-file').click();
  const af = document.getElementById('chat-attach-file');
  if (af) af.onchange = async (e) => {
    const f = e.target.files[0]; if (!f) return;
    const b64 = await new Promise(r => { const fr = new FileReader(); fr.onload = () => r(String(fr.result).split(',')[1]); fr.readAsDataURL(f); });
    try {
      const up = await api('/api/v1/uploads', 'POST', { filename: f.name, data_b64: b64 });
      if (ta) ta.value = (ta.value + ` Reference image: ${up.url}`).trim();
      toast('Reference image attached — add instruction and press Send');
    } catch (err) { toast(err.message, true); }
  };
  const atb = document.getElementById('chat-at-btn');
  if (atb && ta) atb.onclick = () => { ta.value = ta.value + '@'; ta.focus(); ta.dispatchEvent(new Event('input')); };
  const pbb = document.getElementById('chat-persona-btn');
  if (pbb) pbb.onclick = (e) => {
    const r = pbb.getBoundingClientRect();
    showCtxMenu(r.left, r.top - 10, PERSONAS.map(([k, l]) => ({ label: `${l}${S.chatPersona === k ? '  ✓' : ''}`, action: () => { S.chatPersona = k; renderChatDock(); drawMessages(true); drawWelcomeSide(); } })));
  };
  const mb = document.getElementById('chat-mic-btn');
  if (mb) mb.onclick = () => {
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
  if (hl) hl.onclick = () => window.__appActions.openHelp();

  drawCtxTray();
  drawWelcomeSide();
  drawMessages(true);
  setTimeout(() => window.dispatchEvent(new Event('resize')), 30);
}

function drawWelcomeSide() {
  const box = document.getElementById('chat-welcome');
  if (!box) return;
  const show = S.tab === 'canvas' && !S.chatCollapsed && !S.hideStarters;
  if (!show) { box.innerHTML = ''; return; }
  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const thumbs = (S.sceneTiles || []).map(t => t.cover_asset).filter(Boolean);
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
      if (k === 'character') { S.bibleTab = 'cast'; window.__appActions.switchTab('bibles'); return; }
      if (k === 'inspo') { window.__appActions.openImageToPrompt(); return; }
      const ta = document.getElementById('chat-textarea');
      if (k === 'script') { sendChatText('Plan shots for this scene and make storyboard'); return; }
      if (k === 'scratch' && ta) { ta.value = 'Write a scene about '; ta.focus(); toast('Finish the idea and press Enter'); }
    };
  });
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
  S.hideStarters = true; S.showStarters = false;
  if (S.tab === 'canvas') drawWelcomeSide();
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

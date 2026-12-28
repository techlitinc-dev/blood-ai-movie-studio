import { api, esc, icon, toast, openModal, closeModal, debounce, downloadText, statusSelectHtml, STATUS_META } from './api.js';
import { S } from './state.js';

const KIND_LABEL = {
  act: 'Act', scene: 'Scene', action: 'Action', character: 'Character',
  dialogue: 'Dialogue', parenthetical: 'Parenth.', transition: 'Transition', shot: 'Shot',
};
const NEXT_KIND = { scene: 'action', character: 'dialogue', parenthetical: 'dialogue', dialogue: 'action', transition: 'scene', act: 'scene', action: 'action', shot: 'action' };
const KIND_ORDER = ['scene', 'action', 'character', 'dialogue', 'shot', 'parenthetical', 'transition', 'act'];
const FULL_TYPES = ['scene', 'action', 'character', 'dialogue', 'parenthetical', 'transition', 'shot', 'act'];

function stepKind(kind, forward) {
  const idx = Math.max(0, KIND_ORDER.indexOf(kind));
  const next = (idx + (forward ? 1 : -1) + KIND_ORDER.length) % KIND_ORDER.length;
  return KIND_ORDER[next];
}

export function autoSize(ta) {
  ta.style.height = 'auto';
  ta.style.height = Math.max(28, ta.scrollHeight) + 'px';
}

export async function loadStoryData() {
  const pid = S.projectId;
  const actQ = S.activeActFilter ? `&act_id=${encodeURIComponent(S.activeActFilter)}` : '';
  const page = await api(`/api/v1/projects/${pid}/scenes?limit=500${actQ}`);
  const scenes = (page.items || []).map(t => t.row);
  const filtered = S.statusFilter ? scenes.filter(s => s.status === S.statusFilter) : scenes;
  const details = [];
  for (let i = 0; i < filtered.length; i += 16) {
    const batch = filtered.slice(i, i + 16);
    const res = await Promise.all(batch.map(sc => api(`/api/v1/scenes/${sc.id}`)));
    details.push(...res);
  }
  S.storyData = details;
  return details;
}

export async function renderStoryView() {
  const host = document.getElementById('view');
  if (!S.bundle) return;
  const data = S.storyData || await loadStoryData();
  const p = S.bundle.project;
  host.innerHTML = `
    <div class="story-layout" id="story-layout">
      <div class="outline-strip" id="outline-strip" title="Outline — hover to expand"></div>
      <div class="story-doc-wrap" id="story-doc-wrap">
        <div class="story-doc" id="story-doc">
          <div class="story-toolbar" style="display:flex;align-items:center;gap:8px;margin-bottom:18px;flex-wrap:wrap">
            <span class="chip gold" style="color:var(--gold);border-color:var(--gold-border)">${icon('story', 13)} Story & Screenplay</span>
            <button class="btn ghost sm" id="story-import-btn">${icon('download', 13)} Import</button>
            <button class="btn ghost sm" id="story-export-btn">${icon('export', 13)} Export .fountain</button>
            <button class="btn ghost sm" id="story-add-scene-btn">${icon('plus', 13)} Add scene</button>
            <button class="btn ghost sm" id="story-scratch-voice-btn">${icon('audio', 13)} Scratch voices</button>
            <div style="flex:1"></div>
            <button class="btn ghost sm" id="story-focus-btn" title="Hide chrome (Esc to exit)">${icon('frame', 13)} Focus mode</button>
          </div>

          <div class="memory-card">
            <div class="memory-head">
              <span>${icon('spark', 14)} Project memory — read by the Director agent on every turn</span>
              <span class="mono" id="memory-counter" style="font-size:11px">${(p.memory_text || '').length} / 16,000</span>
            </div>
            <textarea class="memory-text" id="memory-textarea" maxlength="16000" placeholder="Standing rules for style, character identity, props and sound (e.g. 'no score, environmental sound only')">${esc(p.memory_text || '')}</textarea>
          </div>

          <label class="field-label"><span>Brief & Premise</span></label>
          <textarea class="prose-block prose-h1" data-proj-field="logline" placeholder="One-sentence premise or story brief…">${esc(p.logline || '')}</textarea>
          <label class="field-label" style="margin-top:14px"><span>World, genre & creative direction</span></label>
          <textarea class="prose-block" data-proj-field="world_summary" placeholder="World rules, era, tone and creative direction…">${esc(p.world_summary || '')}</textarea>
          <label class="field-label" style="margin-top:10px"><span>Visual style recipe (medium, stock, palette, lens look)</span></label>
          <textarea class="prose-block" data-proj-field="style_prompt" placeholder="Visual style prompt applied to new shots…">${esc(p.style_prompt || '')}</textarea>

          <div class="script-box" id="story-script-root"></div>
        </div>
      </div>
    </div>`;

  const memTa = document.getElementById('memory-textarea');
  const saveMem = debounce(async () => {
    try {
      const updated = await api(`/api/v1/projects/${S.projectId}`, 'PATCH', { memory_text: memTa.value });
      S.bundle.project = updated;
      document.getElementById('memory-counter').textContent = `${memTa.value.length.toLocaleString()} / 16,000`;
    } catch (e) { toast(e.message, true); }
  }, 600);
  memTa.addEventListener('input', () => {
    document.getElementById('memory-counter').textContent = `${memTa.value.length.toLocaleString()} / 16,000`;
    saveMem();
  });

  document.querySelectorAll('[data-proj-field]').forEach(ta => {
    autoSize(ta);
    ta.addEventListener('input', () => autoSize(ta));
    const save = debounce(async () => {
      try {
        const key = ta.dataset.projField;
        S.bundle.project = await api(`/api/v1/projects/${S.projectId}`, 'PATCH', { [key]: ta.value });
      } catch (e) { toast(e.message, true); }
    }, 700);
    ta.addEventListener('input', save);
  });

  renderOutlineStrip();
  buildScriptEditor(document.getElementById('story-script-root'), false);

  document.getElementById('story-import-btn').onclick = openImportModal;
  document.getElementById('story-export-btn').onclick = async () => {
    try {
      const txt = await (await fetch(`/api/v1/projects/${S.projectId}/export-fountain`)).text();
      downloadText('screenplay.fountain', txt, 'text/plain');
      toast('Downloaded screenplay .fountain');
    } catch (e) { toast(e.message, true); }
  };
  document.getElementById('story-add-scene-btn').onclick = () => window.__appActions.addSceneModal();
  document.getElementById('story-scratch-voice-btn').onclick = async () => {
    const sid = S.activeSceneId || (data[0] && data[0].scene.id);
    if (!sid) return toast('Select a scene first', true);
    try {
      const r = await api('/api/v1/audio/scratch-voices', 'POST', { project_id: S.projectId, scene_id: sid });
      toast(`Generated scratch voice tracks for ${r.n} dialogue lines`);
      await loadStoryData();
      renderStoryView();
    } catch (e) { toast(e.message, true); }
  };
  document.getElementById('story-focus-btn').onclick = () => {
    document.body.classList.toggle('focus-mode');
    if (!document.getElementById('focus-style')) {
      const st = document.createElement('style');
      st.id = 'focus-style';
      st.textContent = '.focus-mode .icon-rail,.focus-mode .topbar,.focus-mode .scopebar,.focus-mode #chat-dock,.focus-mode .outline-strip{display:none!important}';
      document.head.appendChild(st);
    }
  };
}

function renderOutlineStrip() {
  const strip = document.getElementById('outline-strip');
  if (!strip || !S.storyData) return;
  const acts = S.bundle.acts.map(a => a.row);
  let html = '';
  for (const entry of S.storyData) {
    const act = acts.find(a => a.id === entry.scene.act_id);
    const prevEntry = S.storyData[S.storyData.indexOf(entry) - 1];
    if (act && (!prevEntry || prevEntry.scene.act_id !== act.id)) {
      html += `<div class="outline-tick act-tick"></div><button class="outline-label serif" style="color:var(--gold);font-weight:600" data-jump="sc_${entry.scene.id}">${esc(act.title)}</button>`;
    }
    html += `<div class="outline-tick"></div><button class="outline-label" data-jump="sc_${entry.scene.id}" title="${esc(entry.scene.heading)}">${entry.scene.scene_num}. ${esc(entry.scene.location_name || entry.scene.heading)}</button>`;
  }
  strip.innerHTML = html || '<span class="muted" style="font-size:11px">Outline</span>';
  strip.querySelectorAll('[data-jump]').forEach(b => {
    b.onclick = () => {
      const el = document.getElementById(b.dataset.jump);
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    };
  });
}

function buildScriptEditor(rootEl, compact) {
  const renderLinesHtml = () => {
    const data = S.storyData || [];
    if (!data.length) {
      return `<div class="empty-state"><div class="empty-title">No scenes in this scope</div><div>Write a scene heading starting with INT. or EXT., or add your first scene.</div>
        <button class="btn primary" data-act="add-scene">${icon('plus', 14)} Add first scene</button></div>`;
    }
    return data.map((entry, scIdx) => {
      const sc = entry.scene;
      const stMeta = STATUS_META[sc.status] || STATUS_META.todo;
      const actTitle = (((S.bundle && S.bundle.acts) || []).find(a => a.row.id === sc.act_id) || { row: {} }).row.title || '';
      return `<div class="scene-block" id="sc_${sc.id}" style="margin-bottom:24px;border-left:1px solid rgba(226,179,94,0.28);padding-left:16px;border-radius:2px">
        <div style="display:flex;align-items:center;gap:10px;margin-bottom:4px;opacity:0.98;flex-wrap:wrap">
          <span class="sb-scene-num">SC ${scIdx + 1}</span>
          <span class="serif" style="font-weight:700;color:#f0d8a8;font-size:15.5px;letter-spacing:.02em">${esc(sc.heading)}</span>
          <span class="muted mono" style="font-size:10.5px;text-transform:uppercase">${esc(actTitle)}</span>
          <span class="muted" style="font-size:11px">${esc(sc.time_of_day)} · ${esc(sc.weather)}</span>
          <span style="flex:1"></span>
          <button class="btn ghost sm" data-sc-act="plan" data-sid="${sc.id}" title="Plan shots for this scene">${icon('spark', 12)} Plan shots</button>
          <button class="btn ghost sm" data-sc-act="board" data-sid="${sc.id}" title="Open this scene's separate canvas">${icon('canvas', 12)} Board</button>
          <button class="btn ghost sm" data-sc-act="insert-below" data-sid="${sc.id}" data-act-id="${sc.act_id}" title="Create new scene after this one">${icon('plus', 12)} Scene</button>
        </div>
        ${entry.lines.map(ln => lineRowHtml(ln)).join('')}
        <div style="margin:6px 0 4px"><button class="btn ghost sm" data-sc-act="add-line" data-sid="${sc.id}" data-last="${entry.lines.length ? entry.lines[entry.lines.length - 1].id : ''}">${icon('plus', 12)} Add line</button></div>
      </div>`;
    }).join('');
  };

  const draw = () => {
    rootEl.innerHTML = `<div class="script-toolbar">
        <span class="muted" style="font-size:12px;font-weight:600;letter-spacing:0.06em;text-transform:uppercase">Script</span>
        <span class="badge">Enter next line</span><span class="badge">Tab line type</span><span class="badge">INT./EXT. = scene heading</span>
      </div><div class="lines-host">${renderLinesHtml()}</div>`;
    rootEl.querySelectorAll('.line-input').forEach(autoSize);
  };
  draw();

  rootEl.onclick = async e => {
    const chip = e.target.closest('[data-chip-line]');
    if (chip) {
      const ln = findLine(chip.dataset.chipLine);
      if (!ln) return;
      await changeLineKind(ln, stepKind(ln.kind, true), rootEl);
      return;
    }
    const b = e.target.closest('[data-sc-act]');
    if (!b) return;
    const act = b.dataset.scAct;
    const sid = b.dataset.sid;
    try {
      if (act === 'board') { window.__appActions.openScene(sid); return; }
      if (act === 'plan') {
        const r = await api(`/api/v1/scenes/${sid}/plan-shots`, 'POST', { density: 'standard', mode: 'append', make_frames: false });
        toast(`Planned ${r.shots.length} shots — see Storyboard and Scene Canvas`);
        if (S.tab === 'story') renderStoryView();
        return;
      }
      if (act === 'insert-below') {
        const targetAct = b.dataset.actId;
        const created = await api(`/api/v1/projects/${S.projectId}/scenes`, 'POST', { act_id: targetAct, heading: 'INT. NEW SCENE - NIGHT', after_scene_id: sid });
        toast(`Created Scene with its own canvas`);
        await loadStoryData();
        window.__appActions.openScene(created.id);
        return;
      }
      if (act === 'add-scene') { window.__appActions.addSceneModal(); return; }
      if (act === 'add-line') {
        const last = b.dataset.last;
        const r = await api(`/api/v1/scenes/${sid}/lines`, 'POST', { scene_id: sid, after_line_id: last, lines: [{ kind: 'action', text: '', speaker: '', delivery: '' }] });
        await loadStoryData();
        draw();
        if (r.lines && r.lines.length) focusLineInput(rootEl, r.lines[r.lines.length - 1].id);
        return;
      }
      const delBtn = e.target.closest('[data-del-line]');
      if (delBtn) {
        await api(`/api/v1/script-lines/${delBtn.dataset.delLine}`, 'DELETE');
        await loadStoryData();
        draw();
      }
    } catch (err) { toast(err.message, true); }
  };

  rootEl.onkeydown = async e => {
    const ta = e.target.closest('.line-input');
    if (!ta) return;
    const scBlock = ta.closest('.scene-block');
    const ln = findLine(ta.dataset.lineId) || { id: ta.dataset.lineId, scene_id: scBlock ? scBlock.id.slice(3) : S.activeSceneId, text: ta.value, kind: ta.dataset.lineKind || 'action', speaker: '', rev: 1 };
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      try {
        const newKind = NEXT_KIND[ln.kind] || 'action';
        await api(`/api/v1/script-lines/${ln.id}`, 'PATCH', { text: ta.value, kind: ln.kind });
        ln.text = ta.value;
        const r = await api(`/api/v1/scenes/${ln.scene_id}/lines`, 'POST', {
          scene_id: ln.scene_id, after_line_id: ln.id,
          lines: [{ kind: newKind, text: '', speaker: newKind === 'character' ? ln.speaker || '' : '', delivery: '' }],
        });
        const prevIds = new Set();
        for (const e0 of (S.storyData || [])) for (const l0 of e0.lines) prevIds.add(l0.id);
        const newLn = (r.lines || []).find(l => !prevIds.has(l.id)) || (r.lines || [])[0];
        await loadStoryData();
        draw();
        if (newLn) focusLineInput(rootEl, newLn.id);
      } catch (err) { toast(err.message, true); }
    } else if (e.key === 'Tab') {
      e.preventDefault();
      const nextKind = stepKind(ln.kind, !e.shiftKey);
      ln.text = ta.value;
      await changeLineKind(ln, nextKind, rootEl, ta);
    }
  };

  rootEl.oninput = e => {
    const ta = e.target.closest('.line-input');
    if (!ta) return;
    autoSize(ta);
    const scBlock = ta.closest('.scene-block');
    const ln = findLine(ta.dataset.lineId) || { id: ta.dataset.lineId, scene_id: scBlock ? scBlock.id.slice(3) : S.activeSceneId, text: ta.value, kind: ta.dataset.lineKind || 'action', speaker: '', rev: 1 };
    if (ta.value.startsWith('INT.') || ta.value.startsWith('EXT.')) {
      if (ln.kind !== 'scene') {
        ln.kind = 'scene';
        applyLineClasses(ta, ln);
      }
    }
    ln.text = ta.value;
    scheduleLineSave(ln, ta.value, ln.kind);
  };

  rootEl.onfocusout = async e => {
    const ta = e.target.closest('.line-input');
    if (!ta) return;
    const scBlock = ta.closest('.scene-block');
    const ln = findLine(ta.dataset.lineId) || { id: ta.dataset.lineId, scene_id: scBlock ? scBlock.id.slice(3) : S.activeSceneId, text: ta.value, kind: ta.dataset.lineKind || 'action', speaker: '', rev: 1 };
    const cleanKind = ln.kind === 'character' ? ln.kind : ln.kind;
    try {
      await api(`/api/v1/script-lines/${ln.id}`, 'PATCH', { text: ta.value, kind: cleanKind });
      if (ln.kind === 'scene' && S.bundle) {
        const entry = (S.storyData || []).find(d => d.scene.id === ln.scene_id);
        if (entry) entry.scene.heading = ta.value;
        renderOutlineStrip();
      }
    } catch (err) { toast(err.message, true); }
  };

  rootEl.addEventListener('contextmenu', e => {
    const row = e.target.closest('[data-line-wrap]');
    if (!row) return;
    e.preventDefault();
    const lid = row.dataset.lineWrap;
    const menuItems = FULL_TYPES.map(k => ({
      label: (findLine(lid).kind === k ? '✓ ' : '') + KIND_LABEL[k],
      action: () => changeLineKind(findLine(lid), k, rootEl),
    }));
    menuItems.push({ divider: true }, { label: 'Delete line', danger: true, action: async () => {
      try {
        await api(`/api/v1/script-lines/${lid}`, 'DELETE');
        await loadStoryData();
        draw();
        toast('Line deleted — use Undo in top bar to restore');
      } catch (err) { toast(err.message, true); }
    } });
    window.__appCtxMenu(e.clientX, e.clientY, menuItems);
  });
}

function findLine(lid) {
  for (const entry of (S.storyData || [])) {
    const f = entry.lines.find(l => l.id === lid);
    if (f) return f;
  }
  return null;
}

function findNewLine(createdOrAll) {
  if (!createdOrAll || !createdOrAll.length) return null;
  const known = new Set();
  for (const entry of (S.storyData || [])) {
    for (const l of entry.lines) known.add(l.id);
  }
  const novel = createdOrAll.find(l => !known.has(l.id));
  return novel || createdOrAll[createdOrAll.length - 1];
}

function focusLineInput(rootEl, lid) {
  setTimeout(() => {
    const ta = rootEl.querySelector(`.line-input[data-line-id="${lid}"]`);
    if (ta) { ta.focus(); const len = ta.value.length; ta.setSelectionRange(len, len); autoSize(ta); }
  }, 20);
}

function lineRowHtml(ln) {
  const extraAudio = ln.audio_path
    ? `<button class="line-audio-badge" data-play-audio="${esc(ln.audio_path)}" title="Play recorded audio on this line">${icon('play', 11)} ${(ln.audio_duration_ms / 1000).toFixed(1)}s</button>`
    : `<button class="btn ghost sm" data-record-line="${ln.id}" title="Record or import voice for this line" style="padding:2px 6px;font-size:10px">${icon('mic', 11)}</button>`;
  const boardBtn = ln.kind === 'scene' ? `<button class="btn ghost sm" data-board-scene="${ln.scene_id}" style="font-size:10px;padding:3px 7px">${icon('canvas', 11)} Canvas</button>` : '';
  return `<div class="line-row" data-line-wrap="${ln.id}">
    <button class="line-chip lk-${ln.kind}" data-chip-line="${ln.id}" title="Click to cycle line type">${KIND_LABEL[ln.kind] || ln.kind}</button>
    <textarea class="line-input lk-${ln.kind}" rows="1" data-line-id="${ln.id}" data-line-kind="${ln.kind}" placeholder="${placeholderFor(ln.kind)}">${esc(ln.text)}</textarea>
    ${ln.kind === 'dialogue' ? extraAudio : ''}
    ${boardBtn}
    <button class="btn ghost sm" data-del-btn="${ln.id}" title="Delete line" style="opacity:0.35;padding:2px 5px;font-size:11px">×</button>
  </div>`;
}

// Delegate audio/record/delete/board clicks inside story & floating story containers via global handler
document.addEventListener('click', async e => {
  const playBtn = e.target.closest('[data-play-audio]');
  if (playBtn) { new Audio(playBtn.dataset.playAudio).play(); return; }
  const recBtn = e.target.closest('[data-record-line]');
  if (recBtn) { window.__appActions.openAudioStudio(recBtn.dataset.recordLine); return; }
  const bBoard = e.target.closest('[data-board-scene]');
  if (bBoard) { window.__appActions.openScene(bBoard.dataset.boardScene); return; }
  const delB = e.target.closest('[data-del-btn]');
  if (delB) {
    try {
      await api(`/api/v1/script-lines/${delB.dataset.delBtn}`, 'DELETE');
      await loadStoryData();
      if (S.tab === 'story') renderStoryView();
      window.__appActions.refreshFloatingStory();
    } catch (err) { toast(err.message, true); }
  }
});

function placeholderFor(kind) {
  return {
    act: 'ACT I — Title', scene: 'INT. LOCATION - TIME OF DAY', action: 'Describe what the audience sees…',
    character: 'CHARACTER NAME', dialogue: 'Spoken line…', parenthetical: '(delivery direction)',
    transition: 'CUT TO:', shot: 'Camera note / insert description',
  }[kind] || '';
}

function applyLineClasses(ta, ln) {
  ta.className = `line-input lk-${ln.kind}`;
  const chip = ta.parentElement.querySelector('.line-chip');
  if (chip) { chip.className = `line-chip lk-${ln.kind}`; chip.textContent = KIND_LABEL[ln.kind] || ln.kind; }
}

const saveTimers = {};
function scheduleLineSave(ln, text, kind) {
  clearTimeout(saveTimers[ln.id]);
  saveTimers[ln.id] = setTimeout(async () => {
    try { await api(`/api/v1/script-lines/${ln.id}`, 'PATCH', { text, kind }); } catch (e) { toast(e.message, true); }
  }, 650);
}

async function changeLineKind(ln, nextKind, rootEl, keepFocusTa = null) {
  const cursorPos = keepFocusTa ? keepFocusTa.selectionStart : null;
  ln.kind = nextKind;
  if (nextKind === 'character' && ln.text) ln.text = ln.text.toUpperCase();
  const id = ln.id;
  if (keepFocusTa) {
    keepFocusTa.value = ln.text;
    applyLineClasses(keepFocusTa, ln);
    keepFocusTa.focus();
    if (cursorPos !== null) keepFocusTa.setSelectionRange(keepFocusTa.value.length, keepFocusTa.value.length);
    autoSize(keepFocusTa);
  } else {
    rootEl.querySelectorAll(`[data-line-id="${id}"]`).forEach(t => {
      t.value = ln.text;
      applyLineClasses(t, ln);
      autoSize(t);
    });
  }
  try {
    const updated = await api(`/api/v1/script-lines/${id}`, 'PATCH', { kind: nextKind, text: ln.text });
    ln.rev = updated.rev;
  } catch (e) { toast(e.message, true); }
}

export function openImportModal() {
  openModal('Import', `
    <div class="field-label"><span>Paste screenplay text or upload .fountain / .txt / Markdown</span></div>
    <div style="display:flex;gap:8px;margin-bottom:10px">
      <input type="file" id="imp-file" accept=".fountain,.txt,.md,text/plain" style="color:var(--text-2)">
    </div>
    <textarea class="txt" id="imp-text" rows="12" placeholder="ACT I — ARRIVAL\n\nINT. PLATFORM 9 - NIGHT\n\nRain needles the canopy.\n\nADA\n(low)\nWe are late."></textarea>
    <div class="field-label" style="margin-top:12px"><span>Act mapping</span></div>
    <select class="sel" id="imp-act">
      <option value="">Map ACT lines in script, or place scenes in default Act I</option>
      ${S.bundle.acts.map(a => `<option value="${a.row.id}">All imported scenes into ${esc(a.row.title)}</option>`).join('')}
    </select>
    <div class="muted" style="margin-top:12px;font-size:12px;line-height:1.5">Creates Acts, Scenes, script lines and a separate Scene Canvas for every scene heading automatically.</div>
  `, `<button class="btn ghost" data-modal-close="1">Cancel</button><button class="btn primary" id="imp-run">Import scenes</button>`, 'wide');

  document.getElementById('imp-file').onchange = async e => {
    const f = e.target.files[0];
    if (!f) return;
    document.getElementById('imp-text').value = await f.text();
  };
  document.getElementById('imp-run').onclick = async () => {
    const text = document.getElementById('imp-text').value;
    if (!text.trim()) return toast('Paste or choose a screenplay file first', true);
    try {
      const r = await api(`/api/v1/projects/${S.projectId}/import-fountain`, 'POST', { text, target_act_id: document.getElementById('imp-act').value });
      closeModal();
      toast(`Imported ${r.scenes_created} scenes and ${r.lines_created} lines (${r.acts_created} new acts)`);
      window.__appActions.refreshBundleThen(renderStoryView);
    } catch (e) { toast(e.message, true); }
  };
}

let floatingStoryLoaded = false;
export async function toggleFloatingStory(forceShow) {
  const panel = document.getElementById('floating-story');
  const show = forceShow !== undefined ? forceShow : panel.classList.contains('hidden');
  if (!show) { panel.classList.add('hidden'); return; }
  panel.classList.remove('hidden');
  if (!S.storyData) await loadStoryData();
  renderFloatingStoryInner();
}

export async function refreshFloatingStory() {
  const panel = document.getElementById('floating-story');
  if (panel.classList.contains('hidden')) return;
  await loadStoryData();
  renderFloatingStoryInner();
}

function renderFloatingStoryInner() {
  const panel = document.getElementById('floating-story');
  panel.innerHTML = `
    <div class="insp-head" id="fs-drag-handle" style="cursor:move;background:rgba(255,255,255,0.03)">
      <div><div class="insp-title">Story & Script</div><div class="insp-sub">Edits sync live with Story, Storyboard and Scene Canvases</div></div>
      <div style="display:flex;gap:6px">
        <button class="btn ghost sm" id="fs-reload">↻</button>
        <button class="btn ghost sm" id="fs-close">${icon('x', 14)}</button>
      </div>
    </div>
    <div style="flex:1;overflow-y:auto;padding:12px 16px 24px" id="fs-body"></div>`;
  panel.querySelector('#fs-close').onclick = () => panel.classList.add('hidden');
  panel.querySelector('#fs-reload').onclick = async () => { await loadStoryData(); renderFloatingStoryInner(); };
  const body = panel.querySelector('#fs-body');
  const mount = document.createElement('div');
  body.appendChild(mount);
  buildScriptEditor(mount, true);

  // Drag support
  const handle = panel.querySelector('#fs-drag-handle');
  handle.addEventListener('pointerdown', ev => {
    if (ev.target.closest('button')) return;
    const rect = panel.getBoundingClientRect();
    const ox = ev.clientX - rect.left, oy = ev.clientY - rect.top;
    panel.style.transform = 'none';
    const mv = e2 => {
      panel.style.left = Math.max(0, Math.min(window.innerWidth - 300, e2.clientX - ox)) + 'px';
      panel.style.top = Math.max(54, Math.min(window.innerHeight - 100, e2.clientY - oy)) + 'px';
      panel.style.right = 'auto';
    };
    const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', mv);
    window.addEventListener('pointerup', up);
  });
}

import { api, esc, toast, openModal, closeModal } from './api.js';
import { S } from './state.js';

export function promptTextModal(opts) {
  const title = opts.title || 'Edit';
  openModal(title, `
    <div class="st-modal-field">
      ${opts.label ? `<label class="st-modal-label">${esc(opts.label)}</label>` : ''}
      <input type="text" class="st-m-inp" id="stp-inp" value="${esc(opts.value || '')}" placeholder="${esc(opts.placeholder || '')}" maxlength="${opts.maxlength || 300}">
      ${opts.hint ? `<div class="st-modal-hint">${esc(opts.hint)}</div>` : ''}
    </div>
  `, `<button type="button" class="st-btn st-btn-ghost" data-modal-close="1">Cancel</button><button type="button" class="st-btn st-btn-dark" id="stp-ok">${esc(opts.okLabel || 'Save')}</button>`, 'flick-light-modal');
  const inp = document.getElementById('stp-inp');
  const submit = () => {
    const val = inp.value.trim();
    if (opts.required !== false && !val) { toast(opts.emptyMessage || 'Enter a value first', true); inp.focus(); return; }
    closeModal();
    if (opts.onOk) opts.onOk(val);
  };
  document.getElementById('stp-ok').onclick = submit;
  inp.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); submit(); } };
  setTimeout(() => { inp.focus(); inp.select(); }, 20);
}

export function openGlobalMemoryFallbackModal() {
  openModal('Agent memory for all projects', `
    <div class="st-modal-field">
      <p class="st-modal-hint" style="margin-top:0">Standing rules and preferences the Director agent reads on every project (up to 8,000 characters).</p>
      <textarea class="st-m-ta" id="sgm-ta" rows="10" maxlength="8000" placeholder="Global rules across all films…">Loading…</textarea>
      <div style="display:flex;justify-content:space-between;margin-top:6px;font-size:12px;color:#6d6b67">
        <span id="sgm-status"></span><span id="sgm-count">0 / 8,000</span>
      </div>
    </div>
  `, `<button type="button" class="st-btn st-btn-ghost" data-modal-close="1">Cancel</button><button type="button" class="st-btn st-btn-dark" id="sgm-save" disabled>Save memory</button>`, 'flick-light-modal');
  const ta = document.getElementById('sgm-ta');
  const cnt = document.getElementById('sgm-count');
  const saveBtn = document.getElementById('sgm-save');
  const updCount = () => { cnt.textContent = `${ta.value.length.toLocaleString()} / 8,000`; };
  ta.addEventListener('input', updCount);
  api('/api/v1/memory/global').then(r => {
    ta.value = (r && r.text) || '';
    saveBtn.disabled = false;
    updCount();
  }).catch(e => { ta.value = ''; updCount(); toast(e.message, true); });
  saveBtn.onclick = async () => {
    saveBtn.disabled = true;
    try {
      await api('/api/v1/memory/global', 'POST', { text: ta.value });
      closeModal();
      toast('Global agent memory saved');
    } catch (e) { saveBtn.disabled = false; toast(e.message, true); }
  };
}

export function openCharacterRenameModal(charObj, speakerName, onDone) {
  const chars = (S.bundle && S.bundle.characters) || [];
  const match = charObj || chars.find(c => c.name.toLowerCase() === String(speakerName || '').toLowerCase());
  if (!match) { toast('Character is not in Cast bible — add them to Cast first', true); return; }
  promptTextModal({
    title: `Rename ${match.name} everywhere`,
    label: 'New character name (updates script cues, speakers and shot descriptions)',
    value: match.name,
    okLabel: 'Rename everywhere',
    onOk: async val => {
      try {
        const r = await api(`/api/v1/characters/${match.id}/rename-everywhere`, 'POST', { new_name: val });
        toast(`Renamed to ${r.renamed_to || val} (${r.lines_updated ?? 0} script lines updated)`);
        if (onDone) await onDone();
      } catch (e) { toast(e.message, true); }
    },
  });
}

export function openCharacterMergeModal(charObj, speakerName, onDone) {
  const chars = (S.bundle && S.bundle.characters) || [];
  const match = charObj || chars.find(c => c.name.toLowerCase() === String(speakerName || '').toLowerCase());
  if (!match) { toast('Character is not in Cast bible — add them to Cast first', true); return; }
  const others = chars.filter(c => c.id !== match.id);
  if (!others.length) { toast('No other characters to merge into', true); return; }
  openModal(`Merge ${match.name} into…`, `
    <p class="st-modal-hint" style="margin-top:0">${esc(match.name)}'s script cues and speakers will be rewritten to the target character. ${esc(match.name)}'s Cast bible card will be merged in and removed. Undo is available.</p>
    <select class="st-m-sel" id="scm-sel">${others.map(c => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('')}</select>
  `, `<button type="button" class="st-btn st-btn-ghost" data-modal-close="1">Cancel</button><button type="button" class="st-btn st-btn-dark" id="scm-ok">Merge character</button>`, 'flick-light-modal');
  document.getElementById('scm-ok').onclick = async () => {
    const targetId = document.getElementById('scm-sel').value;
    try {
      await api(`/api/v1/characters/${match.id}/merge-into`, 'POST', { target_character_id: targetId });
      closeModal();
      toast(`Merged ${match.name} into target character`);
      if (onDone) await onDone();
    } catch (e) { toast(e.message, true); }
  };
}

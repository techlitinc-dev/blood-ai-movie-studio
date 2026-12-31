import { api, esc, icon, toast, openModal, closeModal, readFileAsB64 } from './api.js';
import { S } from './state.js';

const LINE_SAMPLE_LABEL = {
  action: 'Action', character: 'Character', dialogue: 'Dialogue',
  parenthetical: 'Parenth.', transition: 'Transition', scene: 'Scene', act: 'Act',
};

function escPreview(s) { return esc(s || ''); }

export async function runScriptImportForProject(projectId, body, opts = {}) {
  const o = opts || {};
  const targetActId = o.targetActId || o.target_act_id || '';
  let preview = null;
  if (!o.skipPreview) {
    preview = await api(`/api/v1/projects/${projectId}/import-script/preview`, 'POST', body);
    const hasAny = preview && ((preview.scene_count || 0) > 0 || (preview.block_count || 0) > 0 || (preview.line_count || 0) > 0);
    if (!hasAny) {
      const err = new Error('No screenplay scenes or Markdown blocks were detected in this file/text');
      err.preview = preview;
      throw err;
    }
  }
  const result = await api(`/api/v1/projects/${projectId}/import-script`, 'POST', Object.assign({}, body, { target_act_id: targetActId }));
  let bootstrap = null;
  let bootstrapError = '';
  if (o.bootstrap !== false) {
    try {
      bootstrap = await api(`/api/v1/projects/${projectId}/bootstrap-from-script`, 'POST', { create_props: o.createProps !== undefined ? !!o.createProps : false });
    } catch (e) {
      bootstrapError = e.message || 'Bootstrap failed';
      console.warn('bootstrap-from-script after import failed (import succeeded):', e);
    }
  }
  return { result, preview, bootstrap, bootstrapError };
}

export function showImportNextBanner({ importRes = {}, bootRes = null, bootstrapError = '' } = {}) {
  if (typeof document === 'undefined') return null;
  const old = document.getElementById('story-import-next-banner');
  if (old) old.remove();
  const isBlocks = Number(importRes.blocks_created || 0) > 0;
  const parts = [];
  if (isBlocks) parts.push(`${importRes.blocks_created} story block${importRes.blocks_created === 1 ? '' : 's'}`);
  else {
    parts.push(`${importRes.scenes_created || 0} scene${(importRes.scenes_created || 0) === 1 ? '' : 's'}`);
    parts.push(`${importRes.lines_created || 0} line${(importRes.lines_created || 0) === 1 ? '' : 's'}`);
  }
  const summaryMain = `Imported ${parts.join(' · ')}`;
  const castPart = bootRes
    ? ` · ${bootRes.characters_total ?? 0} characters & ${bootRes.locations_total ?? 0} locations in Bibles${(bootRes.characters_created || bootRes.locations_created) ? ` (${bootRes.characters_created || 0} new cast, ${bootRes.locations_created || 0} new locations auto-created)` : ''}`
    : (bootstrapError ? ` · Auto-cast skipped (${bootstrapError})` : '');
  const text = summaryMain + castPart;

  const el = document.createElement('div');
  el.id = 'story-import-next-banner';
  el.className = 'flk-import-banner';
  el.innerHTML = `
    <div class="flk-import-banner-txt">${icon('check', 15)} <span>${esc(text)}</span></div>
    <div class="flk-import-banner-actions">
      <button type="button" class="btn sm primary" data-sib-act="refs">Make cast &amp; location references</button>
      <button type="button" class="btn sm" data-sib-act="bibles">Review Cast &amp; World</button>
      <button type="button" class="btn sm" data-sib-act="plan">Plan shots</button>
      <button type="button" class="btn ghost sm" data-sib-act="close" title="Dismiss" style="padding:4px 8px">×</button>
    </div>`;

  const place = () => {
    const view = document.getElementById('view');
    if (S.tab === 'story' && view) {
      el.classList.remove('flk-import-banner-fixed');
      if (view.firstElementChild !== el) view.insertBefore(el, view.firstChild);
    } else {
      el.classList.add('flk-import-banner-fixed');
      if (el.parentElement !== document.body) document.body.appendChild(el);
    }
  };
  place();
  setTimeout(() => {
    if (!document.getElementById('story-import-next-banner') && !el.isConnected) place();
  }, 450);

  el.querySelectorAll('[data-sib-act]').forEach(btn => {
    btn.onclick = async () => {
      const act = btn.dataset.sibAct;
      if (act === 'close') { el.remove(); return; }
      if (act === 'bibles') {
        el.remove();
        if (window.__appActions && window.__appActions.switchTab) await window.__appActions.switchTab('bibles');
        return;
      }
      if (act === 'plan') {
        el.remove();
        if (window.__appActions && window.__appActions.switchTab) await window.__appActions.switchTab('storyboard');
        try {
          const m = await import('./views_storyboard.js');
          if (typeof m.openPlanAllModal === 'function') m.openPlanAllModal();
        } catch (e) { toast(e.message || 'Could not open plan-all modal', true); }
        return;
      }
      if (act === 'refs') {
        el.remove();
        try {
          const m = await import('./sb_entities.js');
          m.openMakeReferencesModal(async () => {
            try { if (window.__appActions && window.__appActions.refreshBundle) await window.__appActions.refreshBundle(); } catch {}
          });
        } catch (e) { toast(e.message || 'Could not open Make References modal', true, 5000); }
      }
    };
  });
  return el;
}

export function openImportModal(opts = {}) {
  const pid = S.projectId;
  if (!pid) { toast('Open a project first', true); return; }
  const acts = (S.bundle && S.bundle.acts) || [];
  let tab = 'file';
  let file = null;
  let fileB64 = '';
  let fileText = '';
  let pasteFormat = opts.markdown ? 'md' : 'auto';
  let pasteText = '';
  let preview = null;
  let lastPreviewBody = null;
  let previewing = false;
  let previewError = '';
  let seq = 0;
  let committing = false;
  let pasteTimer = null;
  let warnDismissed = false;

  openModal('Import script', `
    <div class="st-imp-wrap flick-light-modal-inner">
      <div class="st-imp-tabs">
        <button type="button" class="st-imp-tab active" data-itab="file">Upload file</button>
        <button type="button" class="st-imp-tab" data-itab="paste">Paste text</button>
        <span class="st-imp-tab-hint">${opts.markdown ? 'Markdown mode — imports headings, lists & tables as story blocks' : 'Fountain, Final Draft (.fdx), PDF, Word (.docx) or Markdown (.md)'}</span>
      </div>
      <div id="si-input-pane"></div>
      <div class="st-imp-act-row">
        <label class="st-modal-label" for="si-act">Target act</label>
        <select class="st-m-sel" id="si-act">
          <option value="">Map acts from script (default Act I if none)</option>
          ${acts.map(a => `<option value="${esc(a.row.id)}">Place all imported scenes into ${esc(a.row.title)}</option>`).join('')}
        </select>
      </div>
      <div id="si-preview"></div>
    </div>
  `, `
    <button type="button" class="st-btn st-btn-ghost" data-modal-close="1">Cancel</button>
    <button type="button" class="st-btn st-btn-outline" id="si-preview-btn">Preview</button>
    <button type="button" class="st-btn st-btn-dark" id="si-commit" disabled>Import</button>
  `, 'wide flick-light-modal');

  const pane = document.getElementById('si-input-pane');
  const prevHost = document.getElementById('si-preview');
  const commitBtn = document.getElementById('si-commit');
  const previewBtn = document.getElementById('si-preview-btn');

  function updateCommitBtn() {
    const hasAnything = !!preview && ((preview.scene_count || 0) > 0 || (preview.block_count || 0) > 0 || (preview.line_count || 0) > 0);
    commitBtn.disabled = previewing || committing || !preview || !lastPreviewBody || !hasAnything;
    if (!preview) { commitBtn.textContent = 'Import'; return; }
    if (preview.block_count) commitBtn.textContent = `Import ${preview.block_count} block${preview.block_count === 1 ? '' : 's'}`;
    else if (preview.scene_count) commitBtn.textContent = `Import ${preview.scene_count} scene${preview.scene_count === 1 ? '' : 's'}`;
    else commitBtn.textContent = 'Import';
  }

  async function buildBody() {
    if (tab === 'file') {
      if (!file) return null;
      return { text: fileText, filename: file.name, format: 'auto', file_b64: fileB64 };
    }
    const liveTa = document.getElementById('si-text');
    if (liveTa) pasteText = liveTa.value;
    if (!pasteText.trim()) return null;
    const fn = pasteFormat === 'md' ? 'pasted.md' : pasteFormat === 'fdx' ? 'pasted.fdx' : pasteFormat === 'txt' ? 'pasted.txt' : 'pasted.fountain';
    return { text: pasteText, filename: fn, format: pasteFormat || 'auto', file_b64: '' };
  }

  function renderPreview() {
    if (previewing) {
      prevHost.innerHTML = `<div class="st-imp-status"><span class="st-spinner"></span> Reading and parsing ${tab === 'file' && file ? esc(file.name) : 'text'}…</div>`;
    } else if (previewError) {
      prevHost.innerHTML = `<div class="st-imp-warn err">${icon('bell', 15)}<div><strong>Could not parse import</strong><div>${esc(previewError)}</div></div></div>`;
    } else if (!preview) {
      prevHost.innerHTML = `<div class="st-imp-empty">Choose a file or paste text above to preview what will be added — nothing is written to the project until you click Import.</div>`;
    } else {
      const isBlocks = (preview.block_count || 0) > 0 || preview.format === 'md';
      const badge = `<span class="st-imp-badge">${esc((preview.format || 'script').toUpperCase())}</span>`;
      const counts = isBlocks
        ? `${preview.block_count || 0} story block${preview.block_count === 1 ? '' : 's'}`
        : `${preview.scene_count || 0} scene${preview.scene_count === 1 ? '' : 's'} · ${preview.line_count || 0} line${preview.line_count === 1 ? '' : 's'}`;
      let bodyHtml = '';
      if (isBlocks) {
        const kinds = {};
        for (const b of (preview.blocks || [])) kinds[b.kind] = (kinds[b.kind] || 0) + 1;
        const summary = Object.entries(kinds).map(([k, n]) => `<span class="st-imp-kchip">${esc(k)} ×${n}</span>`).join('');
        const items = (preview.blocks || []).slice(0, 40).map(b => `
          <div class="st-imp-brow">
            <span class="st-imp-bkind">${esc(b.kind)}</span>
            <span class="st-imp-btxt">${b.kind === 'table' ? esc(tableSummary(b.table_json)) : escPreview(b.text || '(empty)')}</span>
          </div>`).join('');
        bodyHtml = `<div class="st-imp-kinds">${summary}</div><div class="st-imp-list">${items || '<div class="st-imp-empty">No non-empty Markdown blocks found.</div>'}</div>`;
      } else {
        const scenesHtml = (preview.scenes || []).map((sc, idx) => `
          <div class="st-imp-sc">
            <div class="st-imp-sc-head">
              <span class="st-imp-sc-num">${idx + 1}</span>
              <span class="st-imp-sc-title">${escPreview(sc.heading)}</span>
              <span class="st-imp-sc-meta">${sc.line_count} line${sc.line_count === 1 ? '' : 's'}</span>
            </div>
            ${sc.act_title ? `<div class="st-imp-sc-act">${escPreview(sc.act_title)}</div>` : ''}
            <div class="st-imp-samples">
              ${(sc.sample || []).map(l => `<div class="st-imp-ln lk-${esc(l.kind)}">${l.speaker && l.kind !== 'character' ? `<b>${escPreview(l.speaker)}</b> ` : ''}${escPreview(l.text)}</div>`).join('')}
            </div>
          </div>`).join('');
        bodyHtml = `<div class="st-imp-list">${scenesHtml || '<div class="st-imp-empty">No scenes detected — check that headings start with INT. or EXT.</div>'}</div>`;
      }
      const warningsHtml = (preview.warnings || []).length && !warnDismissed ? `
        <div class="st-imp-warn">
          ${icon('bell', 14)}
          <div style="flex:1">${preview.warnings.map(w => `<div>${esc(w)}</div>`).join('')}</div>
          <button type="button" class="st-imp-wclose" id="si-wclose" title="Dismiss warnings">×</button>
        </div>` : '';
      prevHost.innerHTML = `
        <div class="st-imp-phead">${badge}<span class="st-imp-counts">${esc(counts)}</span><span class="st-imp-nowrite">Preview only · no changes saved yet</span></div>
        ${warningsHtml}
        ${bodyHtml}
      `;
      const wc = document.getElementById('si-wclose');
      if (wc) wc.onclick = () => { warnDismissed = true; renderPreview(); };
    }
    updateCommitBtn();
  }

  function tableSummary(tj) {
    try { const o = JSON.parse(tj || '{}'); return `${(o.rows || []).length} rows × ${(o.rows && o.rows[0] ? o.rows[0].length : 0)} cols`; } catch { return 'Table'; }
  }

  async function runPreview() {
    clearTimeout(pasteTimer);
    let body;
    try { body = await buildBody(); } catch (e) { toast(e.message, true); return; }
    if (!body) { toast(tab === 'file' ? 'Choose a file first' : 'Paste text first', true); return; }
    const mySeq = ++seq;
    previewing = true;
    previewError = '';
    renderPreview();
    try {
      const r = await api(`/api/v1/projects/${pid}/import-script/preview`, 'POST', body);
      if (mySeq !== seq) return;
      preview = r;
      lastPreviewBody = body;
      previewing = false;
      renderPreview();
    } catch (e) {
      if (mySeq !== seq) return;
      previewing = false;
      preview = null;
      lastPreviewBody = null;
      previewError = e.message || 'Import preview failed';
      renderPreview();
    }
  }

  function renderPane() {
    prevHost.innerHTML = '';
    preview = null;
    lastPreviewBody = null;
    previewError = '';
    updateCommitBtn();
    pane.querySelectorAll('[data-itab]').forEach(b => b.classList.toggle('active', b.dataset.itab === tab));
    if (tab === 'file') {
      pane.innerHTML = `
        <div class="st-dropzone" id="si-drop">
          ${icon('export', 24)}
          <div class="st-drop-title">${file ? esc(file.name) : 'Drop a screenplay or document here, or click to browse'}</div>
          <div class="st-drop-sub">${file ? `${(file.size / 1024).toFixed(1)} KB · click or drop to replace` : '.fountain · .txt · .fdx · .pdf · .docx · .md'}</div>
          <input type="file" id="si-file" accept=".fountain,.txt,.fdx,.pdf,.docx,.md" style="display:none">
        </div>
        ${file ? `<div class="st-file-pill"><span>${esc(file.name)}</span><button type="button" id="si-clear-file" title="Clear file">×</button></div>` : ''}
      `;
      const drop = document.getElementById('si-drop');
      const fi = document.getElementById('si-file');
      drop.onclick = () => fi.click();
      fi.onchange = () => { if (fi.files && fi.files[0]) onPickFile(fi.files[0]); };
      drop.ondragover = e => { e.preventDefault(); drop.classList.add('drag'); };
      drop.ondragleave = () => drop.classList.remove('drag');
      drop.ondrop = e => {
        e.preventDefault(); drop.classList.remove('drag');
        const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
        if (f) onPickFile(f);
      };
      const clr = document.getElementById('si-clear-file');
      if (clr) clr.onclick = e => { e.stopPropagation(); file = null; fileB64 = ''; fileText = ''; renderPane(); renderPreview(); };
    } else {
      pane.innerHTML = `
        <div class="st-paste-bar">
          <label class="st-modal-label" for="si-fmt">Format</label>
          <select class="st-m-sel" id="si-fmt" style="max-width:280px">
            <option value="auto" ${pasteFormat === 'auto' ? 'selected' : ''}>Auto (Fountain screenplay)</option>
            <option value="fountain" ${pasteFormat === 'fountain' ? 'selected' : ''}>Fountain</option>
            <option value="txt" ${pasteFormat === 'txt' ? 'selected' : ''}>Plain text layout (indented PDF text)</option>
            <option value="fdx" ${pasteFormat === 'fdx' ? 'selected' : ''}>Final Draft XML (.fdx)</option>
            <option value="md" ${pasteFormat === 'md' ? 'selected' : ''}>Markdown (story blocks)</option>
          </select>
        </div>
        <textarea class="st-m-ta" id="si-text" rows="10" placeholder="INT. PLATFORM 9 - NIGHT&#10;&#10;Rain needles the canopy.&#10;&#10;ADA&#10;(low)&#10;We are late.">${esc(pasteText)}</textarea>
      `;
      const ta = document.getElementById('si-text');
      ta.addEventListener('input', () => {
        pasteText = ta.value;
        clearTimeout(pasteTimer);
        if (pasteText.trim().length >= 8) pasteTimer = setTimeout(runPreview, 850);
      });
      document.getElementById('si-fmt').onchange = e => { pasteFormat = e.target.value; runPreview().catch(() => {}); };
    }
  }

  async function onPickFile(f) {
    const lower = f.name.toLowerCase();
    const okExt = ['.fountain', '.txt', '.fdx', '.pdf', '.docx', '.md'].some(x => lower.endsWith(x));
    if (!okExt) { toast('Choose a .fountain, .txt, .fdx, .pdf, .docx or .md file', true); return; }
    file = f;
    fileB64 = '';
    fileText = '';
    renderPane();
    renderPreview();
    try {
      if (lower.endsWith('.pdf') || lower.endsWith('.docx')) {
        fileB64 = await readFileAsB64(f);
      } else {
        fileText = await f.text();
      }
      if (file !== f) return;
      await runPreview();
    } catch (e) { toast(e.message, true); }
  }

  document.querySelectorAll('[data-itab]').forEach(b => {
    b.onclick = () => { if (tab !== b.dataset.itab) { tab = b.dataset.itab; renderPane(); renderPreview(); } };
  });
  previewBtn.onclick = () => runPreview().catch(() => {});
  commitBtn.onclick = async () => {
    if (committing || !lastPreviewBody || !preview) return;
    committing = true;
    updateCommitBtn();
    commitBtn.textContent = 'Importing…';
    try {
      const targetAct = document.getElementById('si-act').value || '';
      const out = await runScriptImportForProject(pid, lastPreviewBody, { targetActId: targetAct, skipPreview: true, bootstrap: true });
      const r = out.result;
      closeModal();
      if (r.blocks_created) toast(`Imported ${r.blocks_created} story block${r.blocks_created === 1 ? '' : 's'}`);
      else toast(`Imported ${r.scenes_created} scene${r.scenes_created === 1 ? '' : 's'} and ${r.lines_created} line${r.lines_created === 1 ? '' : 's'}${r.acts_created ? ` (${r.acts_created} new act${r.acts_created === 1 ? '' : 's'})` : ''}`);
      if (opts.onImported) await opts.onImported(r);
      else {
        if (window.__appActions && window.__appActions.refreshBundle) await window.__appActions.refreshBundle();
        window.dispatchEvent(new CustomEvent('flick:refresh-story'));
        window.dispatchEvent(new CustomEvent('flick:refresh-canvas'));
      }
      if (out.bootstrap && window.__appActions && window.__appActions.refreshBundle && !opts.onImported) {
        try { await window.__appActions.refreshBundle(); } catch {}
      }
      showImportNextBanner({ importRes: r, bootRes: out.bootstrap, bootstrapError: out.bootstrapError });
    } catch (e) {
      committing = false;
      updateCommitBtn();
      toast(e.message, true);
    }
  };

  renderPane();
  renderPreview();
}

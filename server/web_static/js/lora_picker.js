import {
  ensurePodStyles, jfetch, patchSettings, reloadSettings, openOverlay, confirmOverlay,
  familyLabel, fmtBytes, esc, toast, S,
} from './pod_common.js';
import { openPodFilesBrowser } from './pod_files.js';

const KNOWN_FAMILIES = ['h3', 'h3image', 'ltx'];

export function clampLoraStrength(v, fallback = 1) {
  let n = Number(v);
  if (!Number.isFinite(n)) n = Number(fallback);
  if (!Number.isFinite(n)) n = 1;
  return Math.max(-2, Math.min(2, n));
}

export function loraStatusMeta(row) {
  const st = (row && row.status) || '';
  const pct = Math.min(100, Math.max(0, Number(row && row.progress) || 0));
  if (st === 'ready') {
    if (row && Number(row.on_volume) === 0) return { label: 'Ready (not on volume)', cls: 'warn' };
    return { label: 'ready', cls: 'ok' };
  }
  if (st === 'downloading') return { label: `Downloading ${pct}%`, cls: 'info' };
  if (st === 'importing') {
    const unv = row && typeof row.error === 'string' && row.error.startsWith('Unverified');
    return { label: unv ? 'Pending verify' : `Importing ${pct}%`, cls: 'info' };
  }
  if (st === 'waiting_pod') return { label: 'Queued — starts pod on wake', cls: 'warn' };
  if (st === 'missing') return { label: 'Missing on volume', cls: 'warn' };
  if (st === 'cancelled') return { label: 'Cancelled', cls: 'neutral' };
  if (st === 'needs_tag') return { label: 'Needs family tag', cls: 'warn' };
  if (st === 'error') return { label: 'error', cls: 'err' };
  return { label: st || 'unknown', cls: 'neutral' };
}

export function loraBrowseButtonMeta(row) {
  if (!row) return { label: 'Download to pod', disabled: false, action: 'download' };
  const st = row.status || '';
  if (st === 'ready') {
    if (Number(row.on_volume) === 1) return { label: 'In library ✓', disabled: true, action: 'none' };
    return { label: 'Download to pod', disabled: false, action: 'download' };
  }
  if (st === 'downloading') {
    const pct = Math.min(100, Math.max(0, Number(row.progress) || 0));
    return { label: `Downloading ${pct}%…`, disabled: true, action: 'none' };
  }
  if (st === 'waiting_pod') return { label: 'Queued — starting pod…', disabled: true, action: 'none' };
  if (st === 'importing') return { label: 'Importing…', disabled: true, action: 'none' };
  if (st === 'error') return { label: 'Retry download', disabled: false, action: 'retry' };
  if (st === 'cancelled' || st === 'missing') return { label: 'Download again', disabled: false, action: 'retry' };
  return { label: 'Download to pod', disabled: false, action: 'download' };
}

function loraStatusBadge(row) {
  const m = loraStatusMeta(row);
  const cls = m.cls === 'neutral' ? 'pc-pill' : `pc-pill ${m.cls}`;
  return `<span class="${cls}">${esc(m.label)}</span>`;
}

function familyPill(f) {
  const known = KNOWN_FAMILIES.includes(f);
  return `<span class="pc-pill ${known ? 'info' : 'warn'}">${esc(familyLabel(f))}</span>`;
}

function parseWords(json) {
  if (Array.isArray(json)) return json.map(String).filter(Boolean);
  try {
    const a = JSON.parse(json || '[]');
    return Array.isArray(a) ? a.map(String).filter(Boolean) : [];
  } catch { return []; }
}

async function patchLoraRow(id, body) {
  return jfetch('/api/v1/runpod-pod/loras/' + encodeURIComponent(id) + '/update', body);
}

export function mountLoraStudio(container, opts = {}) {
  ensurePodStyles();
  const baseZ = opts.zIndex || 1000;
  const tabOpt = opts.initialTab || opts.tab || '';
  const famOpt = opts.loraFamily || opts.family || '';
  const L = {
    tab: tabOpt === 'browse' ? 'browse' : 'library',
    rows: [],
    libLoading: false,
    libError: '',
    q: '',
    family: KNOWN_FAMILIES.includes(famOpt) ? famOpt : '',
    cursor: '1',
    nextCursor: '',
    results: [],
    searching: false,
    browseLoaded: false,
    browseError: '',
    matureBlock: false,
    urlInput: '',
    urlFamily: '',
    urlBusy: false,
    urlResult: null,
    urlMaturePrompt: false,
    mature: !!(S.settings && S.settings.civitai_mature),
    dead: false,
    showKeyInput: !(S.settings && S.settings.has_civitai_key),
    dlBusy: {},
    matureErr: {},
  };

  const interval = setInterval(() => {
    if (L.dead || !container.isConnected) { clearInterval(interval); return; }
    if (L.rows.some(r => ['waiting_pod', 'downloading', 'importing'].includes(r.status))) {
      loadLibrary(true);
    }
  }, 3000);

  const onLorasChanged = () => { if (!L.dead) loadLibrary(true); };
  window.addEventListener('flick:loras-changed', onLorasChanged);

  async function init() {
    try {
      await reloadSettings();
      L.mature = !!(S.settings && S.settings.civitai_mature);
      if (!(S.settings && S.settings.has_civitai_key)) L.showKeyInput = true;
    } catch {}
    render();
    await loadLibrary(true);
    if (L.tab === 'browse' && !L.browseLoaded) loadSearch(false);
  }

  async function loadLibrary(silent = false) {
    if (L.dead || !container.isConnected) return;
    if (!silent) { L.libLoading = true; renderLibraryList(); }
    try {
      const res = await jfetch('/api/v1/runpod-pod/loras' + (opts.familyFilter ? `?family=${encodeURIComponent(opts.familyFilter)}` : ''), null, 'GET');
      L.rows = Array.isArray(res) ? res : ((res && res.items) || []);
      L.libError = '';
    } catch (e) {
      L.libError = e.message || 'Could not load LoRA library';
    }
    L.libLoading = false;
    const ae = document.activeElement;
    const editingInside = silent && ae && container.contains(ae) && (ae.tagName === 'INPUT' || ae.tagName === 'SELECT') && ae.closest('[data-lora-lib-list]');
    if (!editingInside) renderLibraryList();
    syncBrowseButtons();
  }

  async function loadSearch(append = false) {
    if (L.dead) return;
    L.searching = true;
    L.browseError = '';
    L.matureBlock = false;
    if (!append) { L.cursor = '1'; L.results = []; L.nextCursor = ''; }
    renderBrowseResults();
    try {
      const site = L.mature ? 'mature' : 'safe';
      const params = new URLSearchParams({
        q: L.q || '',
        family: L.family || '',
        site,
        limit: '20',
        cursor: L.cursor || '1',
      });
      if (L.mature) params.set('mature_confirm', 'true');
      const res = await jfetch('/api/v1/runpod-pod/loras/search?' + params.toString(), null, 'GET');
      const items = (res && Array.isArray(res.items)) ? res.items : [];
      L.results = append ? L.results.concat(items) : items;
      L.nextCursor = res && res.next_cursor ? String(res.next_cursor) : '';
      L.browseLoaded = true;
    } catch (e) {
      if (e && (e.code === 'mature_mode_off' || (e.status === 400 && /mature/i.test(e.message || '')))) {
        L.matureBlock = true;
      } else {
        L.browseError = e.message || 'Civitai search failed';
      }
    }
    L.searching = false;
    renderBrowseResults();
  }

  function findRow(id) {
    return L.rows.find(r => r.id === id) || null;
  }

  function findLibRowForItem(it) {
    if (!it) return null;
    const site = L.mature ? 'mature' : 'safe';
    const vid = Number(it.version_id) || 0;
    if (vid <= 0) return null;
    const exactId = `cv_${site}_${vid}`;
    let r = L.rows.find(x => x.id === exactId);
    if (!r) r = L.rows.find(x => Number(x.version_id) === vid && x.site === site);
    if (!r) r = L.rows.find(x => Number(x.version_id) === vid);
    return r || null;
  }

  function libListHtml() {
    if (L.libLoading) return '<div class="pc-muted" style="padding:18px;text-align:center">Loading LoRA library…</div>';
    if (L.libError) return `<div class="pc-note err">${esc(L.libError)}</div>`;
    if (!L.rows.length) {
      return `<div class="pc-card" style="text-align:center;padding:26px 18px">
        <div style="font-weight:600;margin-bottom:6px">No LoRAs in your library yet</div>
        <div class="pc-muted">Browse Civitai on the right tab, import a Civitai URL, or upload a local <code>.safetensors</code> LoRA to your shared volume.</div>
      </div>`;
    }
    return L.rows.map(r => {
      const words = parseWords(r.trigger_words_json);
      const sizeMb = r.size_bytes ? (Number(r.size_bytes) / 1048576).toFixed(1) + ' MB' : '';
      const active = ['downloading', 'importing'].includes(r.status);
      const rel = String(r.rel_path || '').replace(/^models\/loras\//, '');
      const canCancel = r.status === 'downloading' || r.status === 'waiting_pod';
      const canRetry = r.status === 'error' || r.status === 'cancelled' || r.status === 'missing';
      const retryLabel = r.status === 'missing' ? 'Download again' : 'Retry';
      return `<div class="pc-card" data-lora-row="${esc(r.id)}">
        <div class="pc-between" style="margin-bottom:6px">
          <div style="min-width:0">
            <b style="font-size:13px;color:#1f2937">${esc(r.name || r.file_name || r.id)}</b>
            ${r.version_name ? `<span class="pc-muted"> · ${esc(r.version_name)}</span>` : ''}
          </div>
          <div class="pc-row">${familyPill(r.family)}${loraStatusBadge(r)}</div>
        </div>
        ${r.base_model ? `<div class="pc-hint" style="margin-top:0">Base model: ${esc(r.base_model)}</div>` : ''}
        ${active && r.progress ? `<div class="pc-prog" style="margin:6px 0"><i style="width:${Math.min(100, Number(r.progress) || 0)}%"></i></div>` : ''}
        ${(r.status === 'error' || r.status === 'importing') && r.error ? `<div class="pc-note ${r.status === 'error' ? 'err' : 'warn'}" style="margin:6px 0">${esc(r.error)}</div>` : ''}
        ${r.status === 'needs_tag' ? `<div class="pc-note warn" style="margin:6px 0">Choose a family tag below (or Auto to identify) so this LoRA can be used in model stacks.</div>` : ''}
        <div class="pc-row pc-muted" style="font-size:11px;gap:10px;margin:4px 0">
          ${sizeMb ? `<span>${sizeMb}</span>` : ''}
          <span>${Number(r.on_volume) === 1 ? 'On shared volume' : 'Not on volume yet'}</span>
          ${r.file_name ? `<span style="font-family:monospace">${esc(r.file_name)}</span>` : ''}
        </div>
        <div class="pc-row" style="margin:6px 0">
          ${words.length ? words.map(w => `<span class="pc-pill">${esc(w)}</span>`).join('') : '<span class="pc-hint" style="margin:0">No trigger words set</span>'}
        </div>
        <div class="pc-row" style="margin:6px 0;gap:10px;font-size:11.5px;color:#374151">
          <label style="display:inline-flex;align-items:center;gap:5px">Strength
            <input type="number" class="pc-inp" style="width:72px;padding:4px 6px" min="-2" max="2" step="0.05" data-ls-strength="${esc(r.id)}" value="${esc(r.default_strength !== undefined ? r.default_strength : 1)}" />
          </label>
          <label style="display:inline-flex;align-items:center;gap:4px;cursor:pointer">
            <input type="checkbox" data-ls-auto="${esc(r.id)}" ${Number(r.auto_trigger) !== 0 ? 'checked' : ''} /> Auto-trigger
          </label>
          <label style="display:inline-flex;align-items:center;gap:5px;flex:1;min-width:180px">Tags
            <input type="text" class="pc-inp" style="flex:1;padding:4px 7px;font-size:11px" data-ls-trig="${esc(r.id)}" value="${esc(words.join(', '))}" placeholder="comma separated trigger words" />
          </label>
          <button type="button" class="pc-btn sm" data-ls-save-trig="${esc(r.id)}">Save tags</button>
        </div>
        <div class="pc-between" style="margin-top:8px;padding-top:8px;border-top:1px solid #f0f2f5;flex-wrap:wrap;gap:8px">
          <div class="pc-row" style="font-size:11.5px;color:#4b5563;flex-wrap:wrap">
            <span>Family tag:</span>
            <select class="pc-sel" style="padding:3px 7px;font-size:11.5px" data-ls-fam="${esc(r.id)}" data-rel="${esc(rel)}">
              <option value="" ${r.family === 'unknown' ? 'selected' : ''}>Auto / identify via Civitai</option>
              <option value="h3" ${r.family === 'h3' ? 'selected' : ''}>MiniMax H3</option>
              <option value="h3image" ${r.family === 'h3image' ? 'selected' : ''}>MiniMax H3 Image</option>
              <option value="ltx" ${r.family === 'ltx' ? 'selected' : ''}>LTX 2.5</option>
            </select>
            <span class="pc-hint" style="margin:0">Changes library family tag only; file location on volume is unchanged</span>
          </div>
          <div class="pc-row" style="gap:6px">
            ${r.status === 'needs_tag' ? `<button type="button" class="pc-btn sm" data-ls-tagfocus="${esc(r.id)}">Tag family</button>` : ''}
            ${canCancel ? `<button type="button" class="pc-btn sm" data-ls-cancel="${esc(r.id)}">Cancel</button>` : ''}
            ${canRetry ? `<button type="button" class="pc-btn sm primary" data-ls-retry="${esc(r.id)}">${retryLabel}</button>` : ''}
            <button type="button" class="pc-btn sm danger" data-ls-forget="${esc(r.id)}">Forget from library</button>
          </div>
        </div>
      </div>`;
    }).join('');
  }

  function renderLibraryList() {
    if (L.dead || !container.isConnected) return;
    const box = container.querySelector('[data-lora-lib-list]');
    if (!box || L.tab !== 'library') return;
    box.innerHTML = libListHtml();
    bindLibraryRowEvents(box);
  }

  function bindLibraryRowEvents(box) {
    if (!box) return;
    box.querySelectorAll('[data-ls-strength]').forEach(inp => {
      inp.onchange = async () => {
        const row = findRow(inp.dataset.lsStrength);
        if (!row) return;
        const v = clampLoraStrength(inp.value, Number(row.default_strength) || 1);
        inp.value = String(v);
        try {
          const updated = await patchLoraRow(row.id, { default_strength: v });
          if (updated && updated.id) Object.assign(row, updated);
          else row.default_strength = v;
        } catch (e) { toast(e.message || 'Could not save LoRA strength', true); inp.value = String(row.default_strength); }
      };
    });
    box.querySelectorAll('[data-ls-auto]').forEach(cb => {
      cb.onchange = async () => {
        const row = findRow(cb.dataset.lsAuto);
        if (!row) return;
        try {
          const updated = await patchLoraRow(row.id, { auto_trigger: !!cb.checked });
          if (updated && updated.id) Object.assign(row, updated);
          else row.auto_trigger = cb.checked ? 1 : 0;
        } catch (e) { toast(e.message || 'Could not update auto-trigger', true); cb.checked = Number(row.auto_trigger) !== 0; }
      };
    });
    box.querySelectorAll('[data-ls-save-trig]').forEach(btn => {
      btn.onclick = async () => {
        const id = btn.dataset.lsSaveTrig;
        const row = findRow(id);
        const inp = box.querySelector(`[data-ls-trig="${CSS.escape(id)}"]`);
        if (!row || !inp) return;
        const words = inp.value.split(',').map(s => s.trim()).filter(Boolean);
        btn.disabled = true;
        try {
          const updated = await patchLoraRow(row.id, { trigger_words: words });
          if (updated && updated.id) Object.assign(row, updated);
          toast('Trigger words updated');
          renderLibraryList();
        } catch (e) { toast(e.message || 'Could not save trigger words', true); btn.disabled = false; }
      };
    });
    box.querySelectorAll('[data-ls-fam]').forEach(sel => {
      sel.onchange = async () => {
        const row = findRow(sel.dataset.lsFam);
        const fam = sel.value;
        if (!row) { renderLibraryList(); return; }
        const origFam = row.family === 'unknown' ? '' : row.family;
        sel.disabled = true;
        try {
          const res = fam
            ? await patchLoraRow(row.id, { action: 'set_family', family: fam })
            : await patchLoraRow(row.id, { action: 'retag', family: '' });
          if (res && res.id) Object.assign(row, res);
          if (fam) {
            toast(`Family tag set to ${familyLabel(fam)} (library tag only)`, false, 4200);
          } else {
            const msg = res && res.status === 'importing'
              ? 'Re-identifying LoRA via volume hash — family tag updates shortly'
              : `Auto-identify finished: ${familyLabel((res && res.family) || 'unknown')}`;
            toast(msg, false, 4600);
          }
          window.dispatchEvent(new CustomEvent('flick:loras-changed'));
          await loadLibrary(true);
          if (!fam) setTimeout(() => loadLibrary(true), 2000);
        } catch (e) {
          toast(e.message || 'Could not change family tag', true, 5600);
          sel.value = origFam;
          sel.disabled = false;
          renderLibraryList();
        }
      };
    });
    box.querySelectorAll('[data-ls-tagfocus]').forEach(btn => {
      btn.onclick = () => {
        const sel = box.querySelector(`[data-ls-fam="${CSS.escape(btn.dataset.lsTagfocus)}"]`);
        if (sel) { sel.focus(); sel.click(); }
      };
    });
    box.querySelectorAll('[data-ls-cancel]').forEach(btn => {
      btn.onclick = async () => {
        const row = findRow(btn.dataset.lsCancel);
        if (!row) return;
        btn.disabled = true;
        try {
          const updated = await patchLoraRow(row.id, { action: 'cancel' });
          if (updated && updated.id) Object.assign(row, updated);
          await loadLibrary(true);
          window.dispatchEvent(new CustomEvent('flick:loras-changed'));
          toast('LoRA download cancelled');
        } catch (e) { toast(e.message || 'Could not cancel download', true); btn.disabled = false; }
      };
    });
    box.querySelectorAll('[data-ls-retry]').forEach(btn => {
      btn.onclick = async () => {
        const row = findRow(btn.dataset.lsRetry);
        if (!row) return;
        btn.disabled = true;
        const origLabel = btn.textContent;
        btn.textContent = 'Retrying…';
        try {
          const updated = await patchLoraRow(row.id, { action: 'retry' });
          if (updated && updated.id) Object.assign(row, updated);
          await loadLibrary(true);
          window.dispatchEvent(new CustomEvent('flick:loras-changed'));
          toast(updated && updated.status === 'waiting_pod' ? 'Requeued for pod download' : 'Retry started');
        } catch (e) {
          toast(e.message || 'Could not retry LoRA', true, 6000);
          btn.disabled = false;
          btn.textContent = origLabel;
        }
      };
    });
    box.querySelectorAll('[data-ls-forget]').forEach(btn => {
      btn.onclick = async () => {
        const row = findRow(btn.dataset.lsForget);
        if (!row) return;
        const choice = await confirmOverlay({
          title: 'Forget this LoRA?',
          zIndex: baseZ + 40,
          html: `<div>Removes <b>${esc(row.name || row.file_name)}</b> from library; file stays on volume.</div>
            <label style="display:flex;align-items:center;gap:6px;margin-top:12px;cursor:pointer">
              <input type="checkbox" data-forget-del-file /> Also delete .safetensors from volume (requires running pod or S3 configured)
            </label>`,
          okText: 'Forget LoRA',
          danger: true,
          onOk: (bodyEl) => {
            const cb = bodyEl && bodyEl.querySelector('[data-forget-del-file]');
            return cb && cb.checked ? 'delete' : 'keep';
          },
        });
        if (!choice) return;
        const removeFile = choice === 'delete';
        try {
          await patchLoraRow(row.id, { action: 'forget', remove_file: removeFile });
          L.rows = L.rows.filter(r => r.id !== row.id);
          renderLibraryList();
          window.dispatchEvent(new CustomEvent('flick:loras-changed'));
          toast(removeFile ? 'Removed from library; requested volume file deletion' : 'Removed from LoRA library (volume file kept)');
        } catch (e) { toast(e.message || 'Could not forget LoRA', true); }
      };
    });
  }

  function browseButtonView(it) {
    if (!it) return { label: 'Download to pod', disabled: true };
    const key = `${L.mature ? 'mature' : 'safe'}:${Number(it.version_id) || 0}`;
    if (L.dlBusy[key]) return { label: 'Starting…', disabled: true };
    if (L.matureErr[key]) return { label: 'Enable mature & retry', disabled: false };
    const bm = loraBrowseButtonMeta(findLibRowForItem(it));
    return { label: bm.label, disabled: !!bm.disabled || it.compatible === false };
  }

  function browseResultsHtml() {
    if (L.matureBlock) {
      return `<div class="pc-note warn">Mature mode is off. Enable <code>civitai_mature</code> in Settings (or with the button below) to search mature Civitai content on <code>civitai.red</code>.
        <div style="margin-top:8px"><button type="button" class="pc-btn sm primary" data-b-enable-mature>Enable mature (18+) mode</button></div></div>`;
    }
    if (L.browseError) return `<div class="pc-note err">${esc(L.browseError)}</div>`;
    if (L.searching && !L.results.length) return '<div class="pc-muted" style="padding:16px;text-align:center">Searching Civitai…</div>';
    if (!L.results.length) return '<div class="pc-muted" style="padding:14px 2px">Enter a search term (or leave blank for popular LoRAs) and click <b>Search</b>, or paste a Civitai model URL above.</div>';
    const html = L.results.map((it, i) => {
      const mb = it.size_bytes ? (Number(it.size_bytes) / 1048576).toFixed(0) + ' MB' : '';
      const words = Array.isArray(it.trained_words) ? it.trained_words.slice(0, 8) : [];
      const thumb = it.preview_url
        ? `<img src="${esc(it.preview_url)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.style.display='none'" style="width:92px;height:96px;max-height:100px;object-fit:cover;border-radius:7px;border:1px solid #e5e8ee;background:#f2f4f7;flex-shrink:0" />`
        : '';
      const canDl = it.compatible !== false;
      const bv = browseButtonView(it);
      const libRow = findLibRowForItem(it);
      const errNote = libRow && libRow.status === 'error' && libRow.error ? esc(libRow.error) : '';
      return `<div class="pc-card" style="display:flex;gap:12px;align-items:flex-start;margin-bottom:10px">
        ${thumb}
        <div style="flex:1;min-width:0">
          <div class="pc-between">
            <div><b style="font-size:12.5px">${esc(it.name || 'Untitled')}</b> <span class="pc-muted">· ${esc(it.version_name || '')}${it.creator ? ' · by ' + esc(it.creator) : ''}</span></div>
            <div class="pc-row">${familyPill(it.family)}${mb ? `<span class="pc-pill">${mb}</span>` : ''}</div>
          </div>
          <div class="pc-hint" style="margin-top:3px">Base model: <b>${esc(it.base_model || 'unknown')}</b>${it.version_id ? ' · version ' + esc(String(it.version_id)) : ''}</div>
          ${words.length ? `<div class="pc-hint">Triggers: ${esc(words.join(', '))}</div>` : ''}
          <div class="pc-between" style="margin-top:8px">
            <div>
              ${!canDl ? `<span class="pc-pill warn">Unsupported base model: ${esc(it.base_model || 'unknown')}</span>` : (it.commercial_use ? `<span class="pc-hint" style="margin:0">${esc(String(it.commercial_use))}</span>` : '')}
            </div>
            <button type="button" class="pc-btn sm primary" data-b-dl="${i}" ${bv.disabled ? 'disabled' : ''}>${esc(canDl ? bv.label : 'Download (unsupported)')}</button>
          </div>
          <div class="pc-hint" data-b-dl-msg="${i}">${errNote}</div>
        </div>
      </div>`;
    }).join('');
    const more = L.nextCursor && L.nextCursor !== '0'
      ? `<div style="text-align:center;margin:12px 0"><button type="button" class="pc-btn" data-b-more ${L.searching ? 'disabled' : ''}>${L.searching ? 'Loading…' : 'Load more results'}</button></div>`
      : '';
    return html + more;
  }

  function renderBrowseResults() {
    if (L.dead || !container.isConnected) return;
    const box = container.querySelector('[data-b-results]');
    if (!box) return;
    box.innerHTML = browseResultsHtml();
    bindBrowseResultButtons(box);
  }

  function bindBrowseResultButtons(box) {
    if (!box) return;
    box.querySelectorAll('[data-b-dl]').forEach(btn => {
      btn.onclick = () => {
        const idx = Number(btn.dataset.bDl);
        const it = L.results[idx];
        if (!it) return;
        const key = `${L.mature ? 'mature' : 'safe'}:${Number(it.version_id) || 0}`;
        if (L.matureErr[key]) enableMatureAndRetryDownload(idx);
        else downloadSearchItem(idx);
      };
    });
    const moreBtn = box.querySelector('[data-b-more]');
    if (moreBtn) moreBtn.onclick = () => { L.cursor = L.nextCursor || String(Number(L.cursor || '1') + 1); loadSearch(true); };
    const enMat = box.querySelector('[data-b-enable-mature]');
    if (enMat) enMat.onclick = async () => {
      try {
        await patchSettings({ civitai_mature: true });
        L.mature = true;
        render();
        loadSearch(false);
      } catch (e) { toast(e.message || 'Could not enable mature mode', true); }
    };
  }

  function syncBrowseButtons() {
    if (L.dead || !container.isConnected || L.tab !== 'browse') return;
    const box = container.querySelector('[data-b-results]');
    if (!box) return;
    box.querySelectorAll('[data-b-dl]').forEach(btn => {
      const idx = Number(btn.dataset.bDl);
      const it = L.results[idx];
      if (!it) return;
      const canDl = it.compatible !== false;
      const bv = browseButtonView(it);
      const label = canDl ? bv.label : 'Download (unsupported)';
      btn.disabled = bv.disabled;
      if (btn.textContent !== label) btn.textContent = label;
      const msgEl = box.querySelector(`[data-b-dl-msg="${idx}"]`);
      if (msgEl) {
        const libRow = findLibRowForItem(it);
        const nextMsg = bv.label === 'Enable mature & retry'
          ? 'Mature (18+) mode is off — enable mature mode to download from civitai.red.'
          : (libRow && libRow.status === 'error' && libRow.error ? String(libRow.error) : '');
        if (msgEl.textContent !== nextMsg) msgEl.textContent = nextMsg;
      }
    });
  }

  async function enableMatureAndRetryDownload(idx) {
    const it = L.results[idx];
    if (!it) return;
    const key = `${L.mature ? 'mature' : 'safe'}:${Number(it.version_id) || 0}`;
    try {
      await patchSettings({ civitai_mature: true });
      L.mature = true;
      delete L.matureErr[key];
      render();
      await loadLibrary(true);
      await downloadSearchItem(idx);
    } catch (e) {
      toast(e.message || 'Could not enable mature mode', true, 5200);
      renderBrowseResults();
    }
  }

  async function downloadSearchItem(idx) {
    const it = L.results[idx];
    if (!it || it.compatible === false) return;
    const site = L.mature ? 'mature' : 'safe';
    const key = `${site}:${Number(it.version_id) || 0}`;
    if (L.dlBusy[key]) return;
    L.dlBusy[key] = true;
    delete L.matureErr[key];
    syncBrowseButtons();
    try {
      const row = await jfetch('/api/v1/runpod-pod/loras/download', {
        model_id: Number(it.model_id),
        version_id: Number(it.version_id) || 0,
        family: KNOWN_FAMILIES.includes(it.family) ? it.family : '',
        site,
        mature_confirm: L.mature ? true : false,
        auto_start_pod: true,
      });
      if (row && row.id) {
        const pos = L.rows.findIndex(r => r.id === row.id);
        if (pos >= 0) L.rows[pos] = row;
        else L.rows.unshift(row);
      }
      const st = (row && row.status) || 'queued';
      if (st === 'error') {
        toast(row.error || 'Download failed', true, 6500);
      } else if (st === 'downloading') {
        toast('Downloading LoRA to shared volume via pod gate');
      } else if (st === 'waiting_pod') {
        toast('Queued — Minimax pod will start to download LoRA to shared volume, then auto-stop when idle. GPU is billed while pod runs.', false, 6500);
      } else if (st === 'ready') {
        toast('LoRA is ready in your library on the shared volume');
      } else {
        toast('LoRA added to library (' + st + ')');
      }
      await loadLibrary(true);
      window.dispatchEvent(new CustomEvent('flick:loras-changed'));
    } catch (e) {
      if (e && (e.code === 'mature_mode_off' || (e.status === 400 && /mature/i.test(e.message || '')))) {
        L.matureErr[key] = true;
        toast(e.message || 'Mature mode is off — enable 18+ mode to download this LoRA', true, 5600);
      } else {
        toast(e.message || 'Could not start LoRA download', true, 6500);
      }
    } finally {
      delete L.dlBusy[key];
      syncBrowseButtons();
    }
  }

  async function importFromUrl(retryUrl) {
    const url = (retryUrl || L.urlInput || '').trim();
    if (!url) { toast('Paste a Civitai model URL first', true); return; }
    let host = '';
    try { host = new URL(url).hostname.toLowerCase(); } catch { toast('Enter a full https:// URL from civitai.com or civitai.red', true); return; }
    if (host === 'civit.red' || host.endsWith('.civit.red')) {
      toast('Unsupported domain civit.red — use https://civitai.red/models/… instead.', true, 6500);
      return;
    }
    if (host !== 'civitai.com' && !host.endsWith('.civitai.com') && host !== 'civitai.red' && !host.endsWith('.civitai.red')) {
      toast('Only civitai.com and civitai.red URLs are supported', true, 5200);
      return;
    }
    L.urlInput = url;
    L.urlBusy = true;
    L.urlMaturePrompt = false;
    renderUrlBanner();
    const body = { url, auto_start_pod: true };
    if (L.urlFamily) body.family = L.urlFamily;
    if (host === 'civitai.red' && L.mature) body.mature_confirm = true;
    try {
      const row = await jfetch('/api/v1/runpod-pod/loras/import-url', body);
      L.urlBusy = false;
      L.urlResult = row;
      if (row && row.status === 'error') {
        toast(row.error || 'Import failed on row', true, 6500);
      } else {
        const st = (row && row.status) || 'queued';
        const msg = st === 'waiting_pod'
          ? 'Queued — Minimax pod will start to download LoRA to shared volume, then auto-stop when idle. GPU is billed while pod runs.'
          : `LoRA ${st === 'downloading' ? 'download started' : st} — added to library`;
        toast(msg, false, st === 'waiting_pod' ? 6500 : 4000);
      }
      loadLibrary(true);
      window.dispatchEvent(new CustomEvent('flick:loras-changed'));
      renderUrlBanner();
    } catch (e) {
      L.urlBusy = false;
      if (e && (e.code === 'mature_mode_off' || (e.status === 400 && /mature/i.test(e.message || '')))) {
        L.urlMaturePrompt = true;
        renderUrlBanner();
      } else {
        L.urlResult = { status: 'error', error: e.message || 'Import URL failed', name: url };
        toast(e.message || 'Import URL failed', true, 6500);
        renderUrlBanner();
      }
    }
  }

  function renderUrlBanner() {
    if (L.dead || !container.isConnected) return;
    const box = container.querySelector('[data-b-url-banner]');
    if (!box) return;
    let html = '';
    if (L.urlMaturePrompt) {
      html = `<div class="pc-note warn" style="margin-top:8px">This is a mature <code>civitai.red</code> URL and mature mode (<code>civitai_mature</code>) is currently off.
        <label style="display:flex;align-items:center;gap:6px;margin-top:8px;cursor:pointer"><input type="checkbox" data-b-um-check /> Enable mature (18+) content from <code>civitai.red</code> for my account</label>
        <div class="pc-row" style="margin-top:8px"><button type="button" class="pc-btn sm primary" data-b-um-retry disabled>Enable mature &amp; retry import</button></div></div>`;
    } else if (L.urlResult) {
      const r = L.urlResult;
      const isErr = r.status === 'error';
      html = `<div class="pc-note ${isErr ? 'err' : 'ok'}" style="margin-top:8px">
        <b>${esc(r.name || L.urlInput)}</b> — ${isErr ? esc(r.error || 'Import failed') : esc(r.status)}
        ${!isErr ? `<div style="margin-top:6px"><button type="button" class="pc-btn sm" data-b-view-lib>View in library</button></div>` : ''}
      </div>`;
    }
    box.innerHTML = html;
    const cb = box.querySelector('[data-b-um-check]');
    const rbtn = box.querySelector('[data-b-um-retry]');
    if (cb && rbtn) {
      cb.onchange = () => { rbtn.disabled = !cb.checked; };
      rbtn.onclick = async () => {
        rbtn.disabled = true;
        try {
          await patchSettings({ civitai_mature: true });
          L.mature = true;
          const matureCb = container.querySelector('[data-ls-mature-toggle]');
          if (matureCb) matureCb.checked = true;
          L.urlMaturePrompt = false;
          await importFromUrl();
        } catch (e) { toast(e.message || 'Could not enable mature mode', true); rbtn.disabled = false; }
      };
    }
    const vbtn = box.querySelector('[data-b-view-lib]');
    if (vbtn) vbtn.onclick = () => { L.tab = 'library'; render(); loadLibrary(true); };
  }

  function render() {
    if (L.dead || !container.isConnected) return;
    const st = S.settings || {};
    container.innerHTML = `
      <div class="pc-card" style="padding:11px 13px">
        <div class="pc-between">
          <div class="pc-row" style="gap:10px">
            <b style="font-size:12.5px">Civitai API key</b>
            ${st.has_civitai_key ? '<span class="pc-pill ok">Saved in Settings</span>' : '<span class="pc-pill warn">Not set — required for downloads</span>'}
            <button type="button" class="pc-btn sm" data-ls-key-toggle>${L.showKeyInput ? 'Hide key field' : (st.has_civitai_key ? 'Show key field' : 'Add Civitai key')}</button>
          </div>
          <label style="display:inline-flex;align-items:center;gap:6px;font-size:12px;color:#374151;cursor:pointer" title="Enables mature 18+ search on civitai.red; safe mode searches civitai.com with NSFW filters">
            <input type="checkbox" data-ls-mature-toggle ${L.mature ? 'checked' : ''} /> Show mature (18+) on civitai.red
          </label>
        </div>
        <div data-ls-key-row style="display:${L.showKeyInput ? 'flex' : 'none'};margin-top:8px;gap:8px;align-items:center;flex-wrap:wrap">
          <input type="password" class="pc-inp" data-ls-civ-key placeholder="Civitai API key (from Civitai → Account settings → API keys)" style="flex:1;min-width:220px" autocomplete="off" />
          <button type="button" class="pc-btn sm primary" data-ls-civ-save>Save Civitai key</button>
        </div>
        <div class="pc-hint" style="margin-top:5px">Downloads require your own Civitai API key — it is stored locally in Flick Settings and never exposed to other clients. Current site for search: <b>${L.mature ? 'civitai.red (mature)' : 'civitai.com (safe)'}</b>.</div>
      </div>

      <div class="pc-row" style="gap:6px;margin:10px 0 12px">
        <button type="button" class="pc-btn ${L.tab === 'library' ? 'primary' : ''}" data-ls-tab="library">Library (${L.rows.length})</button>
        <button type="button" class="pc-btn ${L.tab === 'browse' ? 'primary' : ''}" data-ls-tab="browse">Civitai Browse &amp; Import</button>
        <span style="flex:1"></span>
        <button type="button" class="pc-btn sm" data-ls-upload-lora>Upload local .safetensors LoRA…</button>
        <button type="button" class="pc-btn sm" data-ls-open-files>Volume files</button>
      </div>

      ${L.tab === 'library' ? `
        <div class="pc-row" style="margin-bottom:10px;flex-wrap:wrap">
          <button type="button" class="pc-btn sm" data-ls-refresh>Refresh library</button>
          <button type="button" class="pc-btn sm" data-ls-sync title="Checks ready files on volume (marks missing ones Missing on volume without re-downloading), imports new volume LoRAs, and retries error rows with known family. Never touches Missing or Cancelled rows.">Sync volume &amp; status</button>
          <span class="pc-hint" style="margin:0">Sync checks volume files, imports new ones and retries errors — Missing/Cancelled stay untouched. Ready tagged LoRAs appear in stack pickers.</span>
        </div>
        <div data-lora-lib-list>${libListHtml()}</div>
      ` : `
        <div class="pc-card">
          <div class="pc-card-title">Import by Civitai URL</div>
          <div class="pc-row">
            <input type="text" class="pc-inp" style="flex:1;min-width:240px" data-b-url placeholder="https://civitai.red/models/... or https://civitai.com/models/...?modelVersionId=..." value="${esc(L.urlInput)}" />
            <select class="pc-sel" data-b-ufam>
              <option value="" ${!L.urlFamily ? 'selected' : ''}>Auto-detect family</option>
              <option value="h3" ${L.urlFamily === 'h3' ? 'selected' : ''}>MiniMax H3</option>
              <option value="h3image" ${L.urlFamily === 'h3image' ? 'selected' : ''}>MiniMax H3 Image</option>
              <option value="ltx" ${L.urlFamily === 'ltx' ? 'selected' : ''}>LTX 2.5</option>
            </select>
            <button type="button" class="pc-btn primary" data-b-url-go ${L.urlBusy ? 'disabled' : ''}>${L.urlBusy ? 'Importing…' : 'Import URL'}</button>
          </div>
          <div class="pc-hint">Use <code>civitai.red</code> for mature links (not <code>civit.red</code>). Downloads start on a running pod or auto-start the Minimax pod and stop it when idle.</div>
          <div data-b-url-banner></div>
        </div>

        <div class="pc-card">
          <div class="pc-row">
            <input type="text" class="pc-inp" style="flex:1;min-width:180px" data-b-q placeholder="Search Civitai LoRAs (e.g. character, style, lighting)…" value="${esc(L.q)}" />
            <select class="pc-sel" data-b-fam>
              <option value="" ${!L.family ? 'selected' : ''}>All supported families</option>
              <option value="h3" ${L.family === 'h3' ? 'selected' : ''}>MiniMax H3</option>
              <option value="h3image" ${L.family === 'h3image' ? 'selected' : ''}>MiniMax H3 Image</option>
              <option value="ltx" ${L.family === 'ltx' ? 'selected' : ''}>LTX 2.5</option>
            </select>
            <button type="button" class="pc-btn primary" data-b-search ${L.searching ? 'disabled' : ''}>${L.searching ? 'Searching…' : 'Search'}</button>
          </div>
          <div class="pc-hint" style="margin-top:6px">Only models matching a supported base model (MiniMax H3, MiniMax H3 Image, LTX 2.5) are downloadable here — Flux / SDXL / Krea LoRAs are shown disabled so they cannot be attached to the wrong graph.</div>
        </div>
        <div data-b-results>${browseResultsHtml()}</div>
      `}`;
    bindEvents();
    renderUrlBanner();
    if (L.tab === 'browse') {
      bindBrowseResultButtons(container.querySelector('[data-b-results]'));
      syncBrowseButtons();
    }
  }

  function bindEvents() {
    container.querySelectorAll('[data-ls-tab]').forEach(b => {
      b.onclick = () => {
        L.tab = b.dataset.lsTab;
        render();
        if (L.tab === 'library') loadLibrary(true);
        else if (!L.browseLoaded && !L.searching) loadSearch(false);
        else syncBrowseButtons();
      };
    });
    const keyTog = container.querySelector('[data-ls-key-toggle]');
    if (keyTog) keyTog.onclick = () => { L.showKeyInput = !L.showKeyInput; render(); };
    const keySave = container.querySelector('[data-ls-civ-save]');
    if (keySave) keySave.onclick = async () => {
      const inp = container.querySelector('[data-ls-civ-key]');
      const key = inp ? inp.value.trim() : '';
      if (!key) { toast('Enter your Civitai API key first', true); return; }
      keySave.disabled = true;
      try {
        await patchSettings({ civitai_key: key });
        toast('Civitai API key saved');
        L.showKeyInput = false;
        render();
      } catch (e) { toast(e.message || 'Could not save Civitai key', true); keySave.disabled = false; }
    };
    const matCb = container.querySelector('[data-ls-mature-toggle]');
    if (matCb) matCb.onchange = async () => {
      if (matCb.checked) {
        const ok = await confirmOverlay({
          title: 'Enable mature (18+) Civitai browsing?',
          zIndex: baseZ + 40,
          html: 'This switches Civitai searches to <code>civitai.red</code> and enables explicit adult (NSFW) model results on the pod LoRA browser. Only enable if you are of legal age in your jurisdiction and want mature content shown.',
          okText: 'Enable mature mode',
        });
        if (!ok) { matCb.checked = false; return; }
        try {
          await patchSettings({ civitai_mature: true });
          L.mature = true;
          toast('Mature mode enabled');
          render();
          if (L.tab === 'browse') loadSearch(false);
        } catch (e) { toast(e.message || 'Could not enable mature mode', true); matCb.checked = false; }
      } else {
        try {
          await patchSettings({ civitai_mature: false });
          L.mature = false;
          toast('Switched back to safe Civitai browsing (civitai.com)');
          render();
          if (L.tab === 'browse') loadSearch(false);
        } catch (e) { toast(e.message || 'Could not disable mature mode', true); matCb.checked = true; }
      }
    };
    const upBtn = container.querySelector('[data-ls-upload-lora]');
    if (upBtn) upBtn.onclick = () => {
      openPodFilesBrowser({
        zIndex: baseZ + 20,
        initialPath: 'models/loras',
        loraFamily: L.family || opts.loraFamily || 'auto',
        onClose: () => { loadLibrary(true); },
      });
    };
    const vfBtn = container.querySelector('[data-ls-open-files]');
    if (vfBtn) vfBtn.onclick = () => {
      openPodFilesBrowser({ zIndex: baseZ + 20, initialPath: 'models/loras', loraFamily: L.family || 'auto', onClose: () => loadLibrary(true) });
    };

    if (L.tab === 'library') {
      const rBtn = container.querySelector('[data-ls-refresh]');
      if (rBtn) rBtn.onclick = () => loadLibrary(false);
      const sBtn = container.querySelector('[data-ls-sync]');
      if (sBtn) sBtn.onclick = async () => {
        sBtn.disabled = true;
        sBtn.textContent = 'Syncing…';
        try {
          const res = await jfetch('/api/v1/runpod-pod/loras/sync-volume', {});
          if (res && Array.isArray(res.items)) L.rows = res.items;
          else await loadLibrary(true);
          toast(res && res.message ? res.message : 'LoRA library synced with volume', false, 6500);
          renderLibraryList();
          window.dispatchEvent(new CustomEvent('flick:loras-changed'));
        } catch (e) { toast(e.message || 'Volume sync failed', true, 5200); }
        sBtn.disabled = false;
        sBtn.textContent = 'Sync volume & status';
      };
      bindLibraryRowEvents(container.querySelector('[data-lora-lib-list]') || container);
    } else {
      const urlInp = container.querySelector('[data-b-url]');
      if (urlInp) urlInp.oninput = () => { L.urlInput = urlInp.value; };
      const uFam = container.querySelector('[data-b-ufam]');
      if (uFam) uFam.onchange = () => { L.urlFamily = uFam.value; };
      const uGo = container.querySelector('[data-b-url-go]');
      if (uGo) uGo.onclick = () => importFromUrl();
      if (urlInp) urlInp.onkeydown = e => { if (e.key === 'Enter') importFromUrl(); };
      const qInp = container.querySelector('[data-b-q]');
      if (qInp) {
        qInp.oninput = () => { L.q = qInp.value; };
        qInp.onkeydown = e => { if (e.key === 'Enter') loadSearch(false); };
      }
      const fSel = container.querySelector('[data-b-fam]');
      if (fSel) fSel.onchange = () => { L.family = fSel.value; loadSearch(false); };
      const sBtn = container.querySelector('[data-b-search]');
      if (sBtn) sBtn.onclick = () => loadSearch(false);
    }
  }

  init();
  return {
    refresh: () => loadLibrary(false),
    openTab: (t) => {
      L.tab = t === 'browse' ? 'browse' : 'library';
      render();
      if (L.tab === 'library') loadLibrary(true);
      else if (!L.browseLoaded && !L.searching) loadSearch(false);
    },
    destroy: () => {
      L.dead = true;
      clearInterval(interval);
      window.removeEventListener('flick:loras-changed', onLorasChanged);
    },
  };
}

export function openLoraStudio(opts = {}) {
  ensurePodStyles();
  const z = opts.zIndex || 1000;
  const ov = openOverlay({
    title: opts.title || 'LoRA Manager & Civitai',
    subtitle: 'Civitai LoRAs on your shared RunPod volume — compatible with MiniMax H3, H3 Image and LTX 2.5 pod graphs.',
    zIndex: z,
    width: 'min(1060px, 96vw)',
    maxWidth: '1100px',
    onClose: () => {
      if (m) m.destroy();
      if (opts.onClose) { try { opts.onClose(); } catch {} }
    },
  });
  const m = mountLoraStudio(ov.body, { ...opts, zIndex: z, initialTab: opts.initialTab || opts.tab || 'library' });
  return { close: () => ov.close(), refresh: () => m.refresh(), openTab: t => m.openTab(t) };
}

export function openLoraStackPicker(currentFamily, currentStack, onChange, opts = {}) {
  ensurePodStyles();
  const z = opts.zIndex || 1010;
  const fam = currentFamily || 'h3image';
  const cap = fam === 'h3image' ? 4 : 3;
  let stack = Array.isArray(currentStack) ? currentStack.map(s => ({ ...s, strength: clampLoraStrength(s.strength, 1) })) : [];
  let lib = [];
  let loading = true;
  let error = '';

  const ov = openOverlay({
    title: `Add LoRA to stack (${familyLabel(fam)})`,
    subtitle: `Up to ${cap} ready ${familyLabel(fam)} LoRAs can be chained on this generation. Strength is per-model (-2 to 2).`,
    zIndex: z,
    width: 'min(720px, 95vw)',
    maxWidth: '760px',
    onClose: () => {
      window.removeEventListener('flick:loras-changed', onChangeEvt);
    },
  });

  const emit = () => {
    const clean = stack.map(s => ({ lora_id: s.lora_id, strength: clampLoraStrength(s.strength, 1), family: s.family || fam, ...(s.name ? { name: s.name } : {}) }));
    if (typeof onChange === 'function') onChange(clean);
  };

  async function load() {
    loading = true;
    error = '';
    renderList();
    try {
      const res = await jfetch('/api/v1/runpod-pod/loras', null, 'GET');
      lib = Array.isArray(res) ? res : ((res && res.items) || []);
    } catch (e) {
      error = e.message || 'Could not load LoRA library';
    }
    loading = false;
    renderList();
  }

  function renderList() {
    const body = ov.body;
    if (!body.isConnected) return;
    const matching = lib.filter(r => r.status === 'ready' && r.family === fam);
    const unknown = lib.filter(r => (r.status === 'ready' || r.status === 'needs_tag') && (r.family === 'unknown' || !r.family));
    let html = `<div class="pc-row" style="margin-bottom:10px">
      <button type="button" class="pc-btn sm primary" data-sp-browse>Browse Civitai / Upload…</button>
      <button type="button" class="pc-btn sm" data-sp-open-studio>Open LoRA Studio</button>
      <span style="flex:1"></span>
      <span class="pc-muted" style="font-size:11.5px">${stack.length} / ${cap} selected</span>
    </div>`;
    if (loading) html += '<div class="pc-muted" style="padding:20px;text-align:center">Loading ready LoRAs…</div>';
    else if (error) html += `<div class="pc-note err">${esc(error)}</div>`;
    else {
      if (!matching.length) {
        html += `<div class="pc-note">No <b>ready</b> LoRAs tagged <b>${esc(familyLabel(fam))}</b> in your library yet. Download one from Civitai or import/tag one from Volume Files — downloads run on your pod.</div>`;
      }
      for (const r of matching) {
        const inStack = stack.some(s => s.lora_id === r.id);
        const sItem = inStack ? stack.find(s => s.lora_id === r.id) : null;
        const words = parseWords(r.trigger_words_json).slice(0, 6);
        html += `<div class="pc-card" style="margin-bottom:8px;padding:10px 12px">
          <div class="pc-between">
            <div style="min-width:0"><b style="font-size:12.5px">${esc(r.name || r.file_name)}</b> ${r.version_name ? `<span class="pc-muted">· ${esc(r.version_name)}</span>` : ''}</div>
            <div class="pc-row">
              ${inStack
                ? `<label style="display:inline-flex;align-items:center;gap:5px;font-size:11.5px;color:#374151">Strength
                     <input type="number" class="pc-inp" style="width:76px;padding:3px 6px" min="-2" max="2" step="0.05" data-sp-strength="${esc(r.id)}" value="${esc(String(sItem ? sItem.strength : 1))}" />
                   </label><span class="pc-pill ok">Added ✓</span><button type="button" class="pc-btn sm" data-sp-remove="${esc(r.id)}">Remove</button>`
                : `<button type="button" class="pc-btn sm primary" data-sp-add="${esc(r.id)}">+ Add</button>`}
            </div>
          </div>
          ${words.length ? `<div class="pc-hint">Triggers: ${esc(words.join(', '))} · default strength ${esc(String(r.default_strength ?? 1))}</div>` : `<div class="pc-hint">Default strength ${esc(String(r.default_strength ?? 1))}</div>`}
        </div>`;
      }
      if (unknown.length) {
        html += `<div class="pc-divider"></div><div class="pc-muted" style="margin-bottom:6px;font-weight:600">Untagged / unknown base family</div>`;
        for (const r of unknown) {
          html += `<div class="pc-card" style="margin-bottom:6px;padding:8px 12px;opacity:.72;background:#f8f9fa">
            <div class="pc-between"><b style="font-size:12px;color:#4b5563">${esc(r.name || r.file_name)}</b><span class="pc-pill warn">Tag family first in LoRA Studio</span></div>
          </div>`;
        }
      }
    }
    html += `<div class="pc-row" style="justify-content:flex-end;margin-top:12px"><button type="button" class="pc-btn primary" data-sp-done>Done</button></div>`;
    body.innerHTML = html;
    body.querySelectorAll('[data-sp-add]').forEach(b => {
      b.onclick = () => {
        const r = lib.find(x => x.id === b.dataset.spAdd);
        if (!r) return;
        if (stack.some(s => s.lora_id === r.id)) { toast('Already in the LoRA stack'); return; }
        if (stack.length >= cap) { toast(`Maximum ${cap} LoRAs allowed in the stack for ${familyLabel(fam)}`, true); return; }
        const ds = Number(r.default_strength ?? 1);
        const defStrength = Number.isFinite(ds) ? Math.max(0, Math.min(2, ds)) : 1;
        stack.push({ lora_id: r.id, strength: defStrength, family: fam, name: r.name || r.file_name });
        emit();
        renderList();
      };
    });
    body.querySelectorAll('[data-sp-strength]').forEach(inp => {
      inp.onchange = () => {
        const it = stack.find(s => s.lora_id === inp.dataset.spStrength);
        if (!it) return;
        const v = clampLoraStrength(inp.value, Number(it.strength));
        inp.value = String(v);
        it.strength = v;
        emit();
      };
    });
    body.querySelectorAll('[data-sp-remove]').forEach(b => {
      b.onclick = () => {
        stack = stack.filter(s => s.lora_id !== b.dataset.spRemove);
        emit();
        renderList();
      };
    });
    const br = body.querySelector('[data-sp-browse]');
    if (br) br.onclick = () => openLoraStudio({ zIndex: z + 10, loraFamily: fam, initialTab: 'browse', tab: 'browse', onClose: () => load() });
    const os = body.querySelector('[data-sp-open-studio]');
    if (os) os.onclick = () => openLoraStudio({ zIndex: z + 10, initialTab: 'library', tab: 'library', onClose: () => load() });
    const done = body.querySelector('[data-sp-done]');
    if (done) done.onclick = () => ov.close();
  }

  const onChangeEvt = () => load();
  window.addEventListener('flick:loras-changed', onChangeEvt);
  load();
  return { close: () => ov.close() };
}

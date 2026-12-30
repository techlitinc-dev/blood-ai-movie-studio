import { api, esc, icon, toast } from './api.js';
import { S, applySettingsToState } from './state.js';

export function ensurePodStyles() {
  if (typeof document === 'undefined' || document.getElementById('pod-ui-styles')) return;
  const st = document.createElement('style');
  st.id = 'pod-ui-styles';
  st.textContent = `
    .pc-backdrop { position: fixed; inset: 0; background: rgba(20,24,32,0.28); display: flex; align-items: center; justify-content: center; padding: 20px; box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: #1f2328; }
    .pc-modal { background: #ffffff; border: 1px solid #e2e5ea; border-radius: 14px; box-shadow: 0 24px 64px rgba(15,23,42,0.18); display: flex; flex-direction: column; overflow: hidden; max-height: 92vh; width: 100%; }
    .pc-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; padding: 14px 18px; border-bottom: 1px solid #e6e8ec; background: #ffffff; flex-shrink: 0; }
    .pc-title { font-size: 15.5px; font-weight: 650; color: #14181f; }
    .pc-sub { font-size: 12px; color: #667085; margin-top: 2px; }
    .pc-body { flex: 1; overflow: auto; padding: 16px 18px; background: #f8f9fb; min-height: 0; }
    .pc-body.flat { padding: 0; background: #ffffff; overflow: hidden; display: flex; flex-direction: column; }
    .pc-close { border: 1px solid transparent; background: transparent; color: #4b5563; border-radius: 8px; width: 30px; height: 30px; cursor: pointer; display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; }
    .pc-close:hover { background: #f0f2f5; color: #111827; }
    .pc-shell { display: flex; min-height: 560px; height: calc(88vh - 64px); overflow: hidden; }
    .pc-nav { width: 196px; flex-shrink: 0; background: #f4f5f7; border-right: 1px solid #e2e5ea; padding: 12px 10px; display: flex; flex-direction: column; gap: 4px; }
    .pc-tab { text-align: left; border: 1px solid transparent; background: transparent; color: #374151; font-size: 12.5px; font-weight: 550; padding: 9px 11px; border-radius: 8px; cursor: pointer; display: flex; align-items: center; justify-content: space-between; gap: 6px; }
    .pc-tab:hover { background: #eceef2; }
    .pc-tab.active { background: #ffffff; border-color: #dfe3e9; color: #111827; box-shadow: 0 1px 3px rgba(16,24,40,.06); }
    .pc-main { flex: 1; min-width: 0; overflow-y: auto; padding: 16px 18px; background: #f8f9fb; }
    .pc-card { background: #ffffff; border: 1px solid #e2e5ea; border-radius: 11px; padding: 14px 15px; margin-bottom: 12px; box-shadow: 0 1px 2px rgba(16,24,40,.03); }
    .pc-card-title { font-size: 13px; font-weight: 650; color: #1f2937; margin-bottom: 8px; display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
    .pc-muted { font-size: 12px; color: #667085; line-height: 1.5; }
    .pc-hint { font-size: 11px; color: #6b7280; line-height: 1.45; margin-top: 4px; }
    .pc-grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
    .pc-grid3 { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; }
    @media (max-width: 900px) { .pc-grid2, .pc-grid3 { grid-template-columns: 1fr; } .pc-nav { width: 150px; } }
    .pc-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .pc-between { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
    .pc-lbl { display: block; font-size: 11.5px; font-weight: 600; color: #475467; margin: 8px 0 4px; }
    .pc-inp, .pc-sel { border: 1px solid #d5dae2; background: #ffffff; color: #1f2328; border-radius: 8px; padding: 7px 10px; font-size: 12px; font-family: inherit; box-sizing: border-box; outline: none; }
    .pc-inp:focus, .pc-sel:focus { border-color: #6aa5e8; box-shadow: 0 0 0 3px rgba(59,130,246,0.10); }
    .pc-btn { display: inline-flex; align-items: center; justify-content: center; gap: 6px; border: 1px solid #d5dae2; background: #ffffff; color: #1f2937; border-radius: 8px; padding: 7px 12px; font-size: 12px; font-weight: 550; cursor: pointer; font-family: inherit; }
    .pc-btn:hover:not(:disabled) { background: #f4f6f9; border-color: #bfc7d3; }
    .pc-btn.primary { background: #1f2937; border-color: #1f2937; color: #ffffff; }
    .pc-btn.primary:hover:not(:disabled) { background: #374151; }
    .pc-btn.teal { background: #eaf6f3; border-color: #b8e0d5; color: #136a58; }
    .pc-btn.danger { background: #fff5f5; border-color: #f3c8c8; color: #b42318; }
    .pc-btn.danger:hover:not(:disabled) { background: #fee8e8; }
    .pc-btn.sm { padding: 4px 9px; font-size: 11px; border-radius: 6px; }
    .pc-btn:disabled { opacity: 0.5; cursor: default; }
    .pc-pill { display: inline-flex; align-items: center; gap: 4px; font-size: 11px; font-weight: 600; padding: 3px 9px; border-radius: 999px; background: #f0f2f5; color: #4b5563; border: 1px solid #e4e7ec; }
    .pc-pill.ok { background: #e9f8ef; color: #16733e; border-color: #bfe8cc; }
    .pc-pill.warn { background: #fef5e7; color: #935c0b; border-color: #f2d9a4; }
    .pc-pill.err { background: #fdecec; color: #b42318; border-color: #f5c2c0; }
    .pc-pill.info { background: #ebf3fe; color: #1d5bb8; border-color: #c4dcfb; }
    .pc-note { font-size: 12px; line-height: 1.5; color: #475467; background: #f6f7f9; border: 1px solid #e6e9ee; border-radius: 8px; padding: 9px 11px; margin: 8px 0; }
    .pc-note.warn { background: #fffbeb; border-color: #f5dfa4; color: #7c4a03; }
    .pc-note.err { background: #fef2f2; border-color: #f6c9c7; color: #9b1c1c; }
    .pc-note.ok { background: #ecfdf3; border-color: #bbe8c8; color: #166534; }
    .pc-table { width: 100%; border-collapse: collapse; font-size: 12px; background: #ffffff; }
    .pc-table th { text-align: left; font-size: 11px; font-weight: 650; color: #667085; text-transform: uppercase; letter-spacing: .03em; padding: 8px 9px; border-bottom: 1px solid #e2e5ea; background: #f6f7f9; position: sticky; top: 0; z-index: 1; }
    .pc-table td { padding: 9px; border-bottom: 1px solid #eef0f3; color: #26303d; vertical-align: middle; }
    .pc-table tr:hover td { background: #fafbfd; }
    .pc-prog { height: 6px; border-radius: 99px; background: #e9edf2; overflow: hidden; margin-top: 5px; }
    .pc-prog > i { display: block; height: 100%; background: #3b82f6; border-radius: 99px; transition: width .2s; }
    .pc-metric { font-size: 17px; font-weight: 700; color: #111827; font-variant-numeric: tabular-nums; }
    .pc-metric-sub { font-size: 11px; color: #667085; margin-top: 2px; }
    .pc-divider { height: 1px; background: #e8ebef; margin: 12px 0; }
    .lora-chip { display: inline-flex; align-items: center; gap: 6px; background: #f2f5fa; border: 1px solid #dce3ef; color: #273449; border-radius: 8px; padding: 4px 7px; font-size: 11.5px; }
    .lora-chip input[type="number"] { width: 56px; border: 1px solid #cfd8e6; border-radius: 5px; padding: 2px 4px; font-size: 11px; background: #fff; color: #1f2937; }
    .pf-drop.pf-dragover { outline: 2px dashed #3b82f6; outline-offset: -6px; background: #eff6ff; }
    .pf-crumb { display: inline-flex; align-items: center; gap: 4px; font-size: 12px; color: #475467; }
    .pf-crumb button { border: none; background: none; color: #1d5bb8; cursor: pointer; font-size: 12px; padding: 2px 4px; border-radius: 4px; }
    .pf-crumb button:hover { background: #e8f0fe; }
    .pf-upload-row { padding: 9px 11px; border-bottom: 1px solid #edf0f4; font-size: 12px; }
    .pf-upload-row:last-child { border-bottom: none; }
    #pf-upload-chip { position: fixed; right: 20px; bottom: 20px; z-index: 960; background: #ffffff; border: 1px solid #d8dfe9; border-radius: 12px; box-shadow: 0 10px 30px rgba(15,23,42,.14); padding: 10px 14px; font-size: 12px; color: #1f2937; cursor: pointer; max-width: 340px; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
  `;
  document.head.appendChild(st);
}

export async function jfetch(path, body = null, method = 'POST') {
  const opts = { method, headers: { 'X-Requested-With': 'fetch' } };
  if (body !== null && body !== undefined) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  const res = await fetch(path, opts);
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : {}; } catch { data = { detail: text }; }
  if (!res.ok) {
    const err = new Error((data && (data.detail || data.message)) || `HTTP ${res.status}`);
    err.status = res.status;
    err.code = (data && data.code) || '';
    err.data = data;
    throw err;
  }
  return data;
}

export async function patchSettings(body) {
  const st = await api('/api/v1/settings', 'POST', body);
  applySettingsToState(st);
  try { window.dispatchEvent(new CustomEvent('flick:currency-changed')); } catch {}
  return st;
}

export async function reloadSettings() {
  const st = await api('/api/v1/settings');
  applySettingsToState(st);
  return st;
}

const overlayStack = [];
let globalEscBound = false;

function onOverlayEsc(e) {
  if (e.key !== 'Escape' || !overlayStack.length) return;
  const top = overlayStack[overlayStack.length - 1];
  if (top.closed) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  top.close('escape');
}

function syncEscListener() {
  if (overlayStack.length && !globalEscBound) {
    window.addEventListener('keydown', onOverlayEsc, true);
    globalEscBound = true;
  } else if (!overlayStack.length && globalEscBound) {
    window.removeEventListener('keydown', onOverlayEsc, true);
    globalEscBound = false;
  }
}

export function openOverlay(opts = {}) {
  ensurePodStyles();
  const zIndex = opts.zIndex || 1000;
  const root = document.createElement('div');
  root.className = 'pc-backdrop ' + (opts.className || '');
  root.setAttribute('data-pod-ui', '1');
  root.style.zIndex = String(zIndex);
  root.innerHTML = `
    <div class="pc-modal ${esc(opts.modalClass || '')}" role="dialog" aria-modal="true" style="max-width:${opts.maxWidth || '1180px'};width:${opts.width || 'min(1180px, 96vw)'}">
      <div class="pc-head">
        <div style="min-width:0">
          <div class="pc-title">${esc(opts.title || '')}</div>
          ${opts.subtitle ? `<div class="pc-sub">${esc(opts.subtitle)}</div>` : ''}
        </div>
        <div class="pc-row" data-role="head-extra" style="flex-wrap:nowrap">${opts.headExtraHtml || ''}
          <button type="button" class="pc-close" title="Close" data-role="x">${icon('x', 17)}</button>
        </div>
      </div>
      <div class="pc-body ${opts.flat ? 'flat' : ''}" data-role="body"></div>
    </div>`;
  document.body.appendChild(root);

  let closed = false;
  const cleanups = [];
  const entry = {
    root, closed: false,
    close(reason = 'programmatic') {
      if (closed) return;
      closed = true;
      entry.closed = true;
      const idx = overlayStack.indexOf(entry);
      if (idx >= 0) overlayStack.splice(idx, 1);
      for (const fn of cleanups.splice(0)) { try { fn(); } catch {} }
      root.remove();
      syncEscListener();
      if (opts.onClose) { try { opts.onClose(reason); } catch {} }
    },
    onCleanup(fn) { if (typeof fn === 'function') cleanups.push(fn); },
  };
  overlayStack.push(entry);
  syncEscListener();

  root.querySelector('[data-role="x"]').onclick = () => entry.close('button');
  root.addEventListener('mousedown', e => {
    if (opts.closeOnBackdrop === false) return;
    if (e.target === root && overlayStack[overlayStack.length - 1] === entry) entry.close('backdrop');
  });
  return {
    root,
    body: root.querySelector('[data-role="body"]'),
    headExtra: root.querySelector('[data-role="head-extra"]'),
    close: (reason) => entry.close(reason),
    onCleanup: (fn) => entry.onCleanup(fn),
    isOpen: () => !closed,
  };
}

export function confirmOverlay(opts = {}) {
  const z = opts.zIndex || 1100;
  return new Promise(resolve => {
    let result = false;
    const ov = openOverlay({
      title: opts.title || 'Confirm',
      subtitle: opts.subtitle || '',
      zIndex: z,
      width: opts.width || 'min(520px, 94vw)',
      maxWidth: opts.maxWidth || '520px',
      closeOnBackdrop: opts.closeOnBackdrop !== false,
      onClose: () => resolve(result),
      bodyClass: '',
    });
    ov.body.style.padding = '16px 18px';
    ov.body.innerHTML = `
      <div style="font-size:12.5px;line-height:1.6;color:#374151">${opts.html || ''}</div>
      <div class="pc-row" style="justify-content:flex-end;margin-top:18px">
        <button type="button" class="pc-btn" data-c-cancel>${esc(opts.cancelText || 'Cancel')}</button>
        <button type="button" class="pc-btn ${opts.danger ? 'danger' : 'primary'}" data-c-ok>${esc(opts.okText || 'Confirm')}</button>
      </div>`;
    ov.root.querySelector('[data-c-cancel]').onclick = () => ov.close();
    const okBtn = ov.root.querySelector('[data-c-ok]');
    okBtn.onclick = async () => {
      okBtn.disabled = true;
      try {
        if (opts.onOk) {
          const r = await opts.onOk(ov.body, okBtn);
          if (r === false) { okBtn.disabled = false; return; }
          if (typeof r === 'string') result = r;
          else result = true;
        } else result = true;
        ov.close('ok');
      } catch (e) {
        toast(e.message || 'Action failed', true, 5200);
        okBtn.disabled = false;
      }
    };
    if (opts.onMount) opts.onMount(ov.body, okBtn);
  });
}

export function typedConfirmOverlay(opts = {}) {
  const z = opts.zIndex || 1110;
  return new Promise(resolve => {
    let value = null;
    const ov = openOverlay({
      title: opts.title || 'Type name to confirm',
      zIndex: z,
      width: 'min(500px, 94vw)',
      maxWidth: '500px',
      onClose: () => resolve(value),
    });
    ov.body.innerHTML = `
      <div style="font-size:12.5px;line-height:1.6;color:#374151;margin-bottom:12px">${opts.html || ''}</div>
      <label class="pc-lbl">${esc(opts.inputLabel || `Type "${opts.expectedName || ''}" to confirm`)}</label>
      <input type="text" class="pc-inp" style="width:100%" data-t-inp placeholder="${esc(opts.expectedName || '')}" autocomplete="off" />
      <div class="pc-hint" data-t-err style="color:#b42318"></div>
      <div class="pc-row" style="justify-content:flex-end;margin-top:16px">
        <button type="button" class="pc-btn" data-t-cancel>Cancel</button>
        <button type="button" class="pc-btn ${opts.danger ? 'danger' : 'primary'}" data-t-ok disabled>${esc(opts.okText || 'Confirm')}</button>
      </div>`;
    const inp = ov.root.querySelector('[data-t-inp]');
    const ok = ov.root.querySelector('[data-t-ok]');
    const errEl = ov.root.querySelector('[data-t-err]');
    const check = () => {
      const v = inp.value.trim();
      const matches = opts.expectedName ? v === opts.expectedName : v.length > 0;
      ok.disabled = !matches;
      errEl.textContent = v && !matches ? `Must match exactly: ${opts.expectedName || '(non-empty)'}` : '';
    };
    inp.oninput = check;
    inp.onkeydown = e => { if (e.key === 'Enter' && !ok.disabled) ok.click(); };
    setTimeout(() => { try { inp.focus(); } catch {} }, 30);
    ov.root.querySelector('[data-t-cancel]').onclick = () => ov.close();
    ok.onclick = () => {
      if (ok.disabled) return;
      value = inp.value.trim();
      ov.close('ok');
    };
  });
}

export function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

export async function sha256Hex(buf) {
  const digest = await crypto.subtle.digest('SHA-256', buf);
  const bytes = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < bytes.length; i++) hex += bytes[i].toString(16).padStart(2, '0');
  return hex;
}

export function fmtBytes(n) {
  const v = Number(n) || 0;
  if (v <= 0) return '0 B';
  if (v < 1024) return v.toFixed(0) + ' B';
  if (v < 1048576) return (v / 1024).toFixed(1) + ' KB';
  if (v < 1073741824) return (v / 1048576).toFixed(1) + ' MB';
  return (v / 1073741824).toFixed(2) + ' GB';
}

export function familyLabel(f, short = false) {
  if (f === 'h3') return short ? 'H3' : 'MiniMax H3';
  if (f === 'h3image') return short ? 'H3 Image' : 'MiniMax H3 Image';
  if (f === 'ltx') return short ? 'LTX 2.5' : 'LTX 2.5';
  return short ? 'Untagged' : 'Unknown base model';
}

export { esc, icon, toast, S };

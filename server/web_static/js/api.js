import { S } from './state.js';

export async function api(path, method = 'GET', body = null) {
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
    const msg = (data && (data.detail || data.message || data.title)) || `HTTP ${res.status}`;
    const err = new Error(msg);
    err.status = res.status;
    err.code = data && data.code;
    throw err;
  }
  return data;
}

export function esc(s) {
  if (s === null || s === undefined) return '';
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

const ICONS = {
  studio: '<path d="M3 5h7v7H3zM14 5h7v7h-7zM3 16h7v5H3zM14 16h7v5h-7z"/>',
  story: '<path d="M4 4h7v16H4zM13 4h7v16h-7zM7 8h1M7 11h1M16 8h1M16 11h1"/>',
  board: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  canvas: '<path d="M12 12c-2.5-4-8-4-8 0s5.5 4 8 0c2.5-4 8-4 8 0s-5.5 4-8 0z"/>',
  acts: '<path d="M4 6l8-3 8 3-8 3-8-3zM4 12l8 3 8-3M4 17l8 3 8-3"/>',
  cast: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c0-3.6 3-5.5 6.5-5.5s6.5 1.9 6.5 5.5M16 4.5a3.2 3.2 0 0 1 0 6.2M18.5 15c2 .8 3 2.3 3 4.5"/>',
  film: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 4v16M17 4v16M3 9h4M3 15h4M17 9h4M17 15h4"/>',
  library: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="3"/><path d="M12 3v3M21 12h-3M12 21v-3M3 12h3"/>',
  audio: '<path d="M4 10v4M7 7v10M10 4v16M13 8v8M16 6v12M19 10v4"/>',
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3M9 21h6"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .34 1.88l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.88-.34 1.7 1.7 0 0 0-1 1.55V21a2 2 0 1 1-4 0v-.09a1.7 1.7 0 0 0-1.11-1.55 1.7 1.7 0 0 0-1.88.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-1.55-1H3a2 2 0 1 1 0-4h.09A1.7 1.7 0 0 0 4.64 8.9a1.7 1.7 0 0 0-.34-1.88l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.7 1.7 0 0 0 9 4.6 1.7 1.7 0 0 0 10 3.05V3a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1 1.51 1.7 1.7 0 0 0 1.88-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.7 1.7 0 0 0 19.4 9v.09a1.7 1.7 0 0 0 1.55 1H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.51 1z"/>',
  spark: '<path d="M12 3l2.2 6.1L20 11l-5.8 1.9L12 19l-2.2-6.1L4 11l5.8-1.9z"/>',
  play: '<path d="M6 4l14 8-14 8z" fill="currentColor" stroke="none"/>',
  pause: '<path d="M7 4h4v16H7zM14 4h4v16h-4z" fill="currentColor" stroke="none"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  check: '<path d="M4 12.5l5 5L20 6.5"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>',
  unlock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 7.8-1.3"/>',
  chevD: '<path d="M6 9l6 6 6-6"/>',
  chevR: '<path d="M9 6l6 6-6 6"/>',
  arrowL: '<path d="M15 5l-7 7 7 7"/>',
  arrowR: '<path d="M9 5l7 7-7 7"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M16 16l5 5"/>',
  bell: '<path d="M6 9a6 6 0 0 1 12 0c0 7 3 7 3 9H3c0-2 3-2 3-9M10 21h4"/>',
  undo: '<path d="M9 14L4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3"/>',
  export: '<path d="M12 3v12M8 7l4-4 4 4M5 15v5h14v-5"/>',
  hand: '<path d="M8 11V6a1.5 1.5 0 0 1 3 0v5m0-4a1.5 1.5 0 0 1 3 0v4m0-3a1.5 1.5 0 0 1 3 0v5m0-3a1.5 1.5 0 0 1 3 0v4c0 4-3 6-6 6s-5-2-6-5l-2-4c-.6-1.4 1.3-2.4 2.4-1.2L8 11"/>',
  type: '<path d="M5 5h14M12 5v14M8 19h8"/>',
  pen: '<path d="M4 20l4-1L19 8l-3-3L5 16l-1 4zM14 7l3 3"/>',
  frame: '<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/>',
  link: '<path d="M10 13a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-1 1M14 11a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l1-1"/>',
  map: '<path d="M3 6l6-3 6 3 6-3v15l-6 3-6-3-6 3V6zM9 3v15M15 6v15"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M19.1 4.9L17 7M7 17l-2.1 2.1"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9" r="1.5"/><path d="M4 18l5-5 4 4 3-3 4 4"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.8.4-1 .9-1 1.7M12 17h.01"/>',
  download: '<path d="M12 3v12M8 11l4 4 4-4M4 19h16"/>',
  layers: '<path d="M12 3l9 5-9 5-9-5 9-5zM3 12l9 5 9-5M3 16l9 5 9-5"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c0-3.6 3-5.5 6.5-5.5s6.5 1.9 6.5 5.5M16 4.5a3.2 3.2 0 0 1 0 6.2M18.5 15c2 .8 3 2.3 3 4.5"/>',
  edit: '<path d="M4 20l4-1L19 8l-3-3L5 16l-1 4zM14 7l3 3"/>',
  draw: '<path d="M4 20l4-1L19 8l-3-3L5 16l-1 4zM14 7l3 3"/>',
  panel: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M15 4v16"/>',
  compass: '<circle cx="12" cy="12" r="9"/><path d="M15 9l-2 6-4-2 2-6z"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  video: '<rect x="3" y="5" width="13" height="14" rx="2"/><path d="M16 10l5-3v10l-5-3z"/>',
  movie: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 4v16M17 4v16M3 9h4M3 15h4M17 9h4M17 15h4"/>',
  folder: '<path d="M3 6h7l2 2h9v11H3z"/>',
  grid: '<rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/>',
};

export function icon(name, size = 16) {
  const body = ICONS[name] || ICONS.spark;
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
}

let toastCounter = 0;
export function toast(msg, isErr = false, ms = 3200) {
  const host = document.getElementById('toasts');
  const el = document.createElement('div');
  el.className = 'toast' + (isErr ? ' err' : '');
  el.dataset.toastId = String(++toastCounter);
  el.innerHTML = `${isErr ? icon('bell', 14) : icon('check', 14)}<span>${esc(msg)}</span>`;
  host.appendChild(el);
  setTimeout(() => { el.style.opacity = '0'; el.style.transition = 'opacity 0.25s'; setTimeout(() => el.remove(), 260); }, ms);
}

export function openModal(title, bodyHtml, footHtml = '', size = '') {
  const root = document.getElementById('modal-root');
  root.innerHTML = `<div class="modal-backdrop" data-close="1">
    <div class="modal ${size}" role="dialog" aria-modal="true">
      <div class="modal-head"><div class="modal-title">${esc(title)}</div><button class="btn ghost sm" data-modal-close="1" title="Close">${icon('x', 15)}</button></div>
      <div class="modal-body" id="modal-body">${bodyHtml}</div>
      ${footHtml ? `<div class="modal-foot" id="modal-foot">${footHtml}</div>` : '<div class="modal-foot hidden" id="modal-foot"></div>'}
    </div>
  </div>`;
  root.querySelectorAll('[data-modal-close]').forEach(b => b.addEventListener('click', closeModal));
  root.querySelector('.modal-backdrop').addEventListener('mousedown', e => {
    if (e.target.dataset.close === '1') closeModal();
  });
}

export function closeModal() {
  const root = document.getElementById('modal-root');
  root.innerHTML = '';
  if (window.__stopModalMedia) {
    try { window.__stopModalMedia(); } catch {}
    window.__stopModalMedia = null;
  }
}

export function showCtxMenu(x, y, items) {
  const menu = document.getElementById('context-menu');
  menu.innerHTML = items.map((it, i) => {
    if (it.divider) return '<div class="rail-divider" style="width:100%;margin:4px 0"></div>';
    return `<button class="ctx-item ${it.danger ? 'danger' : ''}" data-idx="${i}"><span>${esc(it.label)}</span>${it.hint ? `<span class="muted mono" style="font-size:10px">${esc(it.hint)}</span>` : ''}</button>`;
  }).join('');
  menu.classList.remove('hidden');
  const mw = 230, mh = items.length * 32 + 16;
  menu.style.left = Math.min(x, window.innerWidth - mw - 8) + 'px';
  menu.style.top = Math.min(y, window.innerHeight - mh - 8) + 'px';
  menu.querySelectorAll('.ctx-item').forEach(btn => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.idx);
      hideCtxMenu();
      const it = items[idx];
      if (it && it.action) it.action();
    });
  });
}

export function hideCtxMenu() {
  document.getElementById('context-menu').classList.add('hidden');
}

document.addEventListener('mousedown', e => {
  const m = document.getElementById('context-menu');
  if (m && !m.classList.contains('hidden') && !m.contains(e.target)) hideCtxMenu();
});

export const STATUS_META = {
  todo: { label: 'To do', cls: 'st-todo', color: '#6e7787' },
  in_progress: { label: 'In progress', cls: 'st-in_progress', color: '#65a8f2' },
  needs_review: { label: 'Needs review', cls: 'st-needs_review', color: '#e8ab4b' },
  done: { label: 'Done', cls: 'st-done', color: '#4cc792' },
};

export const SIZE_OPTS = [
  ['extreme_wide', 'Extreme Wide'], ['wide', 'Wide'], ['full', 'Full'], ['medium_wide', 'Medium Wide'],
  ['medium', 'Medium'], ['medium_close', 'Medium Close'], ['close_up', 'Close-Up'], ['extreme_close_up', 'Extreme Close-Up'],
  ['insert', 'Insert'], ['two_shot', 'Two-Shot'],
];

export const ANGLE_OPTS = [
  ['eye_level', 'Eye Level'], ['low', 'Low'], ['high', 'High'], ['overhead', 'Overhead'], ['dutch', 'Dutch'],
  ['over_shoulder', 'OTS'], ['pov', 'POV'], ['aerial', 'Aerial'],
];

export const MOVE_OPTS = [
  ['static', 'Static'], ['push_in', 'Push In'], ['pull_out', 'Pull Out'], ['pan_left', 'Pan Left'], ['pan_right', 'Pan Right'],
  ['tilt_up', 'Tilt Up'], ['tilt_down', 'Tilt Down'], ['truck_left', 'Truck Left'], ['truck_right', 'Truck Right'],
  ['orbit', 'Orbit'], ['crane', 'Crane'], ['handheld', 'Handheld'], ['follow', 'Follow'], ['zoom_in', 'Zoom In'], ['arc_cross', 'Arc Across'],
];

export function labelFrom(opts, val) {
  const f = opts.find(o => o[0] === val);
  return f ? f[1] : val;
}

export function statusPill(st) {
  const m = STATUS_META[st] || STATUS_META.todo;
  return `<span class="status-pill"><span class="status-dot ${m.cls}"></span>${esc(m.label)}</span>`;
}

export function statusSelectHtml(st, attrs = '') {
  return `<select class="sb-inline-sel" ${attrs}>${Object.entries(STATUS_META).map(([k, m]) =>
    `<option value="${k}" ${k === st ? 'selected' : ''}>${m.label}</option>`).join('')}</select>`;
}

export function fmtDur(ms) {
  const s = (ms || 0) / 1000;
  return (Math.round(s * 10) / 10).toFixed(1) + 's';
}

export function fmtTimecode(ms, fps = 24) {
  const totalFrames = Math.max(0, Math.floor((ms || 0) * fps / 1000));
  const f = totalFrames % fps;
  const secs = Math.floor(totalFrames / fps);
  const s = secs % 60, m = Math.floor(secs / 60) % 60, h = Math.floor(secs / 3600);
  const p = n => String(n).padStart(2, '0');
  return `${p(h)}:${p(m)}:${p(s)}:${p(f)}`;
}

export function debounce(fn, ms = 450) {
  let t = null;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
}

export function downloadText(filename, text, mime = 'text/plain') {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 500);
}

export function readFileAsB64(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => {
      const s = String(r.result || '');
      const idx = s.indexOf(',');
      resolve(idx >= 0 ? s.slice(idx + 1) : s);
    };
    r.onerror = reject;
    r.readAsDataURL(file);
  });
}

export function mediaUrl(p) {
  if (!p) return '';
  if (p.startsWith('http://') || p.startsWith('https://') || p.startsWith('/media/') || p.startsWith('data:') || p.startsWith('blob:')) return p;
  if (p.startsWith('data/media/')) return '/media/' + p.slice('data/media/'.length);
  return '/media/' + p.replace(/^\.?\//, '');
}

export function allScenesList() {
  if (S.sceneTiles && S.sceneTiles.length) return S.sceneTiles.map(t => t.row || t);
  return S.allScenesCache || [];
}

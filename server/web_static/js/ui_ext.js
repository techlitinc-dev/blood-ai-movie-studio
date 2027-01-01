import { esc, icon, toast } from './api.js';

let menuLayer = null;
let openStack = [];

function ensureMenuLayer() {
  if (!menuLayer) {
    menuLayer = document.createElement('div');
    menuLayer.id = 'ext-menu-root';
    document.body.appendChild(menuLayer);
  }
  return menuLayer;
}

export function closeExtMenus() {
  openStack.forEach(el => el.remove());
  openStack = [];
}

function renderMenuItems(items) {
  return items.map((it, i) => {
    if (!it) return '';
    if (it.divider) return `<div class="exm-div"></div>`;
    if (it.group) {
      const open = !!it.open;
      const kids = Array.isArray(it.children) ? it.children : [];
      const count = kids.filter(k => k && !k.divider).length;
      return `<div class="exm-group ${open ? 'open' : ''}" data-g="${i}">
        <button type="button" class="exm-group-hdr" data-g="${i}" aria-expanded="${open ? 'true' : 'false'}">
          <span class="exm-ic">${it.icon ? (it.icon.startsWith('<') ? it.icon : icon(it.icon, 14)) : ''}</span>
          <span class="exm-glbl">${esc(it.label)}</span>
          <span class="exm-gcount">${count}</span>
          <span class="exm-chev">›</span>
        </button>
        <div class="exm-group-body">${renderMenuItems(kids)}</div>
      </div>`;
    }
    if (it.rowHtml) return `<div class="exm-custom" data-i="${i}">${it.rowHtml}</div>`;
    const hasKids = Array.isArray(it.children) && it.children.length > 0;
    return `<button type="button" class="exm-item ${it.danger ? 'danger' : ''} ${it.disabled ? 'disabled' : ''} ${it.active ? 'active' : ''}" data-i="${i}" ${it.disabled ? 'disabled' : ''}>
      <span class="exm-ic">${it.icon ? (it.icon.startsWith('<') ? it.icon : icon(it.icon, 16)) : ''}</span>
      <span class="exm-txt"><span class="exm-lbl">${esc(it.label)}</span>${it.subtitle ? `<span class="exm-sub">${esc(it.subtitle)}</span>` : ''}</span>
      ${it.right ? `<span class="exm-right">${esc(it.right)}</span>` : ''}
      ${it.hint ? `<span class="exm-right mono">${esc(it.hint)}</span>` : ''}
      ${hasKids ? `<span class="exm-chev">›</span>` : ''}
    </button>`;
  }).join('');
}

function positionPopup(el, x, y, widthHint) {
  el.style.visibility = 'hidden';
  document.body.appendChild(el);
  const w = el.offsetWidth || widthHint || 230;
  const h = el.offsetHeight || 200;
  el.style.left = Math.max(4, Math.min(x, window.innerWidth - w - 8)) + 'px';
  el.style.top = Math.max(4, Math.min(y, window.innerHeight - h - 8)) + 'px';
  el.style.visibility = '';
}

function keepPopupInViewport(el) {
  if (!el || !el.isConnected) return;
  const w = el.offsetWidth || 240;
  const h = el.offsetHeight || 200;
  const curLeft = parseFloat(el.style.left) || 4;
  const curTop = parseFloat(el.style.top) || 4;
  el.style.left = Math.max(4, Math.min(curLeft, window.innerWidth - w - 8)) + 'px';
  el.style.top = Math.max(4, Math.min(curTop, window.innerHeight - h - 8)) + 'px';
}

function closeDeeperPopups(level) {
  openStack.slice(level + 1).forEach(x => x && x.remove());
  openStack.length = level + 1;
}

function openSubmenu(parentRow, subItems, level) {
  closeDeeperPopups(level - 1);
  const r = parentRow.getBoundingClientRect();
  const el = document.createElement('div');
  el.className = 'exm-pop';
  el.style.zIndex = String(10000 + level * 10);
  el.innerHTML = renderMenuItems(subItems);
  positionPopup(el, r.right + 4, r.top - 4, 240);
  openStack[level] = el;
  bindMenuRows(el, subItems, level);
}

function bindMenuRows(pop, items, level) {
  pop.querySelectorAll(':scope > .exm-group').forEach(gEl => {
    const gIt = items[Number(gEl.dataset.g)];
    if (!gIt || !Array.isArray(gIt.children)) return;
    const hdr = gEl.querySelector(':scope > .exm-group-hdr');
    if (hdr) {
      hdr.addEventListener('mouseenter', () => closeDeeperPopups(level));
      hdr.addEventListener('click', e => {
        e.preventDefault();
        e.stopPropagation();
        const isOpen = gEl.classList.toggle('open');
        hdr.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
        closeDeeperPopups(level);
        keepPopupInViewport(openStack[0] || pop);
      });
    }
    const body = gEl.querySelector(':scope > .exm-group-body');
    if (body) bindMenuRows(body, gIt.children, level);
  });
  pop.querySelectorAll(':scope > .exm-item').forEach(btn => {
    const idx = Number(btn.dataset.i);
    const it = items[idx];
    if (!it) return;
    btn.addEventListener('mouseenter', () => {
      closeDeeperPopups(level);
      if (it.children && it.children.length && !it.group) openSubmenu(btn, it.children, level + 1);
    });
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (it.disabled) return;
      if (it.children && it.children.length) {
        if (!openStack[level + 1]) openSubmenu(btn, it.children, level + 1);
        return;
      }
      closeExtMenus();
      if (it.action) it.action();
    });
  });
  pop.querySelectorAll(':scope > .exm-custom').forEach(div => {
    const it = items[Number(div.dataset.i)];
    if (it && it.bind) it.bind(div);
  });
}

export function showExtMenu(x, y, items) {
  closeExtMenus();
  const el = document.createElement('div');
  el.className = 'exm-pop';
  el.style.zIndex = '10000';
  const groupCount = (items || []).filter(it => it && it.group).length;
  const toolsHtml = groupCount >= 2
    ? `<div class="exm-tools"><span class="exm-tools-title">Groups</span><button type="button" class="exm-tool-btn" data-x="expand">Expand all</button><button type="button" class="exm-tool-btn" data-x="collapse">Collapse all</button></div>`
    : '';
  el.innerHTML = toolsHtml + renderMenuItems(items);
  positionPopup(el, x, y, 250);
  openStack = [el];
  bindMenuRows(el, items, 0);
  el.addEventListener('scroll', () => closeDeeperPopups(0), { passive: true });
  if (toolsHtml) {
    el.querySelectorAll('.exm-tool-btn').forEach(btn => {
      btn.addEventListener('click', e => {
        e.preventDefault();
        e.stopPropagation();
        const open = btn.dataset.x === 'expand';
        el.querySelectorAll('.exm-group').forEach(gEl => {
          gEl.classList.toggle('open', open);
          const h = gEl.querySelector(':scope > .exm-group-hdr');
          if (h) h.setAttribute('aria-expanded', open ? 'true' : 'false');
        });
        closeDeeperPopups(0);
        keepPopupInViewport(el);
      });
    });
  }
  return el;
}

export function showAnchoredMenu(anchorEl, items, align = 'left') {
  const r = anchorEl.getBoundingClientRect();
  const el = showExtMenu(r.left, r.bottom + 4, items);
  if (align === 'right') {
    const w = el.offsetWidth || 230;
    el.style.left = Math.max(4, Math.min(r.right - w, window.innerWidth - w - 8)) + 'px';
  }
  return el;
}

document.addEventListener('mousedown', e => {
  if (!e.target.closest('.exm-pop') && !e.target.closest('[data-exm-anchor]')) closeExtMenus();
});
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeExtMenus(); });
window.addEventListener('resize', () => closeExtMenus());

export const COLOR_PRESETS = ['#f4d7bf', '#d2ecec', '#eab3c4', '#b6dc6c', '#f0efbd'];

export function getRecentColors() {
  try { return JSON.parse(localStorage.getItem('flickRecentColors') || '[]').slice(0, 5); } catch { return []; }
}

function pushRecentColor(hex) {
  let list = getRecentColors().filter(c => c.toLowerCase() !== hex.toLowerCase());
  list.unshift(hex);
  list = list.slice(0, 5);
  localStorage.setItem('flickRecentColors', JSON.stringify(list));
  return list;
}

function removeRecentColor(hex) {
  const list = getRecentColors().filter(c => c.toLowerCase() !== hex.toLowerCase());
  localStorage.setItem('flickRecentColors', JSON.stringify(list));
  return list;
}

function normHex(v) {
  let s = String(v || '').trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{3}$/.test(s)) s = s.split('').map(ch => ch + ch).join('');
  if (!/^[0-9a-fA-F]{6}$/.test(s)) return null;
  return '#' + s.toLowerCase();
}

function hslToHex(h, s, l) {
  s /= 100; l /= 100;
  const k = n => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = n => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  const to = x => Math.round(x * 255).toString(16).padStart(2, '0');
  return '#' + to(f(0)) + to(f(8)) + to(f(4));
}

function hexToHsl(hex) {
  const c = hex.replace('#', '');
  const r = parseInt(c.slice(0, 2), 16) / 255, g = parseInt(c.slice(2, 4), 16) / 255, b = parseInt(c.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  let h = 0, s = 0; const l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
  }
  return [h, s * 100, l * 100];
}

export function openColorRow(anchorEl, currentColor, onPick, opts = {}) {
  closeColorRows();
  const bar = document.createElement('div');
  bar.className = 'col-row-bar' + (opts.className ? ' ' + opts.className : '');
  bar.dataset.colorBar = '1';
  document.body.appendChild(bar);
  let liveColor = normHex(currentColor) || currentColor || COLOR_PRESETS[0];
  let pickerEl = null;

  const commit = (hex, addRecent) => {
    const nh = normHex(hex);
    if (!nh) return;
    liveColor = nh;
    if (addRecent) pushRecentColor(nh);
    onPick(nh);
    drawSwatches();
  };

  let dragBase = currentColor || '';
  function drawSwatches() {
    const recents = getRecentColors();
    bar.innerHTML = `
      ${COLOR_PRESETS.map(c => `<button type="button" class="col-sw ${c.toLowerCase() === liveColor.toLowerCase() ? 'active' : ''}" data-pc="${c}" style="background:${c}" title="Preset"></button>`).join('')}
      <div class="col-sep"></div>
      ${recents.map(c => `<button type="button" class="col-sw rec ${c.toLowerCase() === liveColor.toLowerCase() ? 'active' : ''}" data-rc="${c}" style="background:${c}" title="${c}"><span class="col-rm" data-rm="${c}" title="Remove from recent">×</span></button>`).join('')}
      <button type="button" class="col-plus" title="Custom color">+</button>`;
    bar.querySelectorAll('[data-pc]').forEach(b => {
      b.onclick = () => { commit(b.dataset.pc, false); closeColorRows(); };
    });
    bar.querySelectorAll('[data-rc]').forEach(b => {
      b.onclick = e => {
        if (e.target.closest('[data-rm]')) return;
        commit(b.dataset.rc, false);
        closeColorRows();
      };
    });
    bar.querySelectorAll('[data-rm]').forEach(x => {
      x.onclick = e => {
        e.stopPropagation();
        removeRecentColor(x.dataset.rm);
        drawSwatches();
      };
    });
    bar.querySelector('.col-plus').onclick = e => { e.stopPropagation(); togglePicker(); };
  }

  function togglePicker() {
    if (pickerEl) { pickerEl.remove(); pickerEl = null; return; }
    pickerEl = document.createElement('div');
    pickerEl.className = 'col-picker-card';
    const [initH] = hexToHsl(liveColor);
    let hue = initH, cur = liveColor;
    pickerEl.innerHTML = `
      <div class="col-sv"><div class="col-sv-dot"></div></div>
      <input type="range" class="col-hue" min="0" max="360" step="1" value="${Math.round(hue)}" style="--hue-bg:linear-gradient(to right,hsl(0,100%,50%),hsl(60,100%,50%),hsl(120,100%,50%),hsl(180,100%,50%),hsl(240,100%,50%),hsl(300,100%,50%),hsl(360,100%,50%))" />
      <div class="col-hexbox"><span class="col-hexdot"></span><input class="col-hexinp" value="${cur}" maxlength="7" spellcheck="false" /></div>`;
    bar.appendChild(pickerEl);
    const sv = pickerEl.querySelector('.col-sv');
    const svDot = pickerEl.querySelector('.col-sv-dot');
    const hueInp = pickerEl.querySelector('.col-hue');
    const hexInp = pickerEl.querySelector('.col-hexinp');
    const hexDot = pickerEl.querySelector('.col-hexdot');
    let svPos = hexToHsl(cur)[2];

    function applyPreview(h, s, l, push) {
      cur = hslToHex(h, s, l);
      hue = h;
      hexInp.value = cur;
      hexDot.style.background = cur;
      hueInp.style.background = 'transparent';
      sv.style.background = `linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, hsl(${h}, 100%, 50%))`;
      svDot.style.left = (100 - s) + '%';
      svDot.style.top = (100 - l) + '%';
      if (push) {
        commit(cur, true);
      } else {
        liveColor = cur;
        onPick(cur);
      }
    }

    function svPointer(e) {
      const r = sv.getBoundingClientRect();
      const sx = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
      const sy = Math.max(0, Math.min(1, (e.clientY - r.top) / r.height));
      const s = sx * 100;
      const l = (1 - sy) * (1 - s / 200) * 100;
      applyPreview(hue, s, Math.max(2, l), false);
      return [s, l];
    }
    let svDragging = false;
    sv.addEventListener('pointerdown', e => {
      e.preventDefault(); svDragging = true;
      dragBase = liveColor;
      const [s, l] = svPointer(e);
      const move = ev => { const r2 = sv.getBoundingClientRect(); const nx = Math.max(0, Math.min(1, (ev.clientX - r2.left) / r2.width)); const ny = Math.max(0, Math.min(1, (ev.clientY - r2.top) / r2.height)); const ss = nx * 100; const ll = (1 - ny) * (1 - ss / 200) * 100; applyPreview(hue, ss, Math.max(2, ll), false); };
      const up = () => {
        window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up);
        if (svDragging) { pushRecentColor(cur); commit(cur, true); }
        svDragging = false;
      };
      window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
    });
    hueInp.addEventListener('pointerdown', () => { dragBase = liveColor; });
    hueInp.addEventListener('input', () => {
      applyPreview(Number(hueInp.value), hexToHsl(cur)[1] || 60, 60, false);
      sv.style.background = `linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, hsl(${hueInp.value}, 100%, 50%))`;
    });
    hueInp.addEventListener('change', () => { commit(cur, true); });
    hexInp.addEventListener('keydown', e => {
      if (e.key === 'Enter') { const nh = normHex(hexInp.value); if (nh) commit(nh, true); }
      e.stopPropagation();
    });
    applyPreview(hue, 30, svPos || 60, false);
    applyPreview(hue, hexToHsl(liveColor)[1] || 50, hexToHsl(liveColor)[2] || 80, false);
    liveColor = currentColor || liveColor;
  }

  drawSwatches();
  const r = anchorEl.getBoundingClientRect();
  bar.style.left = Math.max(4, Math.min(r.left, window.innerWidth - 340)) + 'px';
  bar.style.top = Math.min(r.bottom + 6, window.innerHeight - 60) + 'px';
  setTimeout(() => { bar.style.top = Math.min(r.bottom + 6, window.innerHeight - (pickerEl ? pickerEl.offsetHeight : 0) - bar.offsetHeight - 16) + 'px'; }, 0);
  return bar;
}

export function closeColorRows() {
  document.querySelectorAll('[data-color-bar]').forEach(el => el.remove());
}

document.addEventListener('mousedown', e => {
  if (!e.target.closest('[data-color-bar]')) closeColorRows();
});

export function downloadTextFile(name, text, mime = 'text/plain;charset=utf-8') {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function downloadUrl(url, name = '') {
  const a = document.createElement('a');
  a.href = url; if (name) a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
}

window.__extMenu = showExtMenu;
window.__colorRow = openColorRow;
window.__closeColorRows = closeColorRows;
window.__downloadText = downloadTextFile;
window.__downloadUrl = downloadUrl;

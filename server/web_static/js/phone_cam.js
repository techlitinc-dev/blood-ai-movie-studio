import { api, esc, toast } from './api.js';

let qrLibPromise = null;

function loadQrLib() {
  if (window.qrcode) return Promise.resolve(window.qrcode);
  if (qrLibPromise) return qrLibPromise;
  qrLibPromise = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = '/vendor/qrcode/qrcode.min.js';
    s.onload = () => { if (window.qrcode) resolve(window.qrcode); else reject(new Error('QR library missing')); };
    s.onerror = () => reject(new Error('Could not load QR generator'));
    document.head.appendChild(s);
  }).catch(e => { qrLibPromise = null; throw e; });
  return qrLibPromise;
}

async function makeQrDataUrl(text) {
  try {
    const q = await loadQrLib();
    const qr = q(0, 'M');
    qr.addData(String(text || ''));
    qr.make();
    return qr.createDataURL(6, 8);
  } catch {
    return '';
  }
}

export function createPhoneCamSessionWidget(opts = {}) {
  const mount = opts.mount;
  const kind = opts.kind === 'gnm_acting' ? 'gnm_acting' : 'performance';
  let disposed = false;
  let token = '';
  let baselineSeq = -1;
  let lastAppliedSeq = 0;
  let urls = [];
  let chosenUrlIdx = 0;
  let pollTimer = null;
  let qrImgHtml = '<div class="pcam-qr-ph">Generating QR…</div>';

  mount.innerHTML = `<div class="pcam-box" style="background:#ffffff;border:1px solid #dbe2ea;border-radius:12px;padding:12px;color:#0f172a;font-family:Inter,system-ui,sans-serif">
    <div style="display:flex;gap:14px;flex-wrap:wrap;align-items:flex-start">
      <div style="width:172px;flex-shrink:0;text-align:center" data-pcam-qr-wrap>${qrImgHtml}</div>
      <div style="flex:1 1 220px;min-width:190px">
        <div style="font-size:13px;font-weight:700;color:#0f172a;margin-bottom:4px">Scan with your phone camera</div>
        <div style="font-size:11.5px;color:#475569;line-height:1.4;margin-bottom:8px">Phone and computer must be on the same Wi-Fi. Tap <b>Open Phone Camera to Record</b> on the phone page — it works over plain Wi-Fi HTTP.</div>
        <div style="font-size:11px;font-weight:600;color:#475569;margin-bottom:3px">Phone link (same Wi-Fi):</div>
        <select class="inp" data-pcam-url-sel style="width:100%;font-size:11px;padding:4px 6px;margin-bottom:6px"><option>Starting session…</option></select>
        <div style="display:flex;gap:6px;flex-wrap:wrap">
          <button type="button" class="btn sm" data-pcam-copy style="font-size:11px;padding:3px 8px">Copy link</button>
          <button type="button" class="btn sm ghost" data-pcam-new style="font-size:11px;padding:3px 8px" title="Generate a fresh phone session / QR">New QR code</button>
        </div>
      </div>
    </div>
    <div data-pcam-status style="margin-top:10px;padding:7px 10px;border-radius:8px;background:#f1f5f9;font-size:12px;font-weight:600;color:#334155">Creating phone pairing session…</div>
    <div data-pcam-vidwrap style="display:none;margin-top:8px"><video data-pcam-prev controls playsinline loop muted style="width:100%;max-height:180px;border-radius:8px;background:#0f172a"></video></div>
  </div>`;

  const $ = sel => mount.querySelector(sel);
  const statusEl = $('[data-pcam-status]');
  const urlSel = $('[data-pcam-url-sel]');
  const qrWrap = $('[data-pcam-qr-wrap]');

  async function renderQr() {
    if (!urls.length) return;
    const url = urls[Math.min(chosenUrlIdx, urls.length - 1)];
    qrWrap.innerHTML = `<div class="pcam-qr-ph">Loading QR…</div>`;
    const d = await makeQrDataUrl(url);
    if (disposed) return;
    if (d) {
      qrWrap.innerHTML = `<img src="${d}" alt="QR code for phone camera" data-pcam-qr-img style="width:168px;height:168px;display:block;margin:0 auto;background:#fff;border:1px solid #e2e8f0;border-radius:8px">`;
    } else {
      qrWrap.innerHTML = `<div class="pcam-qr-ph" style="font-size:10px;word-break:break-all">${esc(url)}</div>`;
    }
  }

  function populateUrls(nextUrls) {
    urls = nextUrls || [];
    urlSel.innerHTML = urls.length
      ? urls.map((u, i) => `<option value="${i}" ${i === chosenUrlIdx ? 'selected' : ''}>${esc(u.replace('/phone-cam.html?t=', '/phone-cam?t=').slice(0, 56))}</option>`).join('')
      : '<option value="0">Using current origin</option>';
    chosenUrlIdx = Math.min(chosenUrlIdx, Math.max(0, urls.length - 1));
    urlSel.value = String(chosenUrlIdx);
  }

  async function startNewSession() {
    if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
    token = '';
    baselineSeq = -1;
    statusEl.textContent = 'Creating phone pairing session…';
    try {
      const s = await api('/api/v1/phone-cam/session', 'POST', { token: '', kind, origin: window.location.origin });
      if (disposed) return;
      token = s.token || '';
      baselineSeq = Number(s.upload_seq || 0);
      lastAppliedSeq = baselineSeq;
      populateUrls(s.urls || (s.primary_url ? [s.primary_url] : []));
      statusEl.textContent = 'Waiting for phone recording… Scan QR with your phone.';
      renderQr();
      pollTimer = setInterval(pollOnce, 1500);
    } catch (e) {
      statusEl.textContent = 'Could not create phone session: ' + ((e && e.message) || e);
    }
  }

  async function pollOnce() {
    if (disposed || !token) return;
    try {
      const r = await fetch(`/api/v1/phone-cam/session/${encodeURIComponent(token)}`);
      if (disposed) return;
      if (!r.ok) {
        if (r.status === 404) statusEl.textContent = 'Phone session expired — click "New QR code" to reconnect.';
        return;
      }
      const s = await r.json();
      if (disposed) return;
      const seq = Number(s.upload_seq || 0);
      if (baselineSeq < 0) baselineSeq = seq;
      if (seq > lastAppliedSeq && s.status === 'uploaded' && s.video_url) {
        lastAppliedSeq = seq;
        statusEl.textContent = `Received "${s.filename || 'phone clip'}" (${((s.duration_ms || 0) / 1000).toFixed(1)}s) ✓ — ready! You can record another on your phone.`;
        statusEl.style.background = '#dcfce7';
        statusEl.style.color = '#166534';
        const vwrap = $('[data-pcam-vidwrap]');
        const v = $('[data-pcam-prev]');
        if (vwrap && v) { v.src = s.video_url; vwrap.style.display = 'block'; }
        if (opts.onVideo) {
          try { await opts.onVideo(s.video_url, s); } catch (err) { toast('Phone video apply failed: ' + ((err && err.message) || err), true, 5000); }
        }
      } else if (seq === baselineSeq) {
        statusEl.textContent = 'Waiting for phone recording… Scan QR, then tap "Open Phone Camera to Record" on your phone.';
      }
    } catch {}
  }

  urlSel.addEventListener('change', () => {
    chosenUrlIdx = Number(urlSel.value) || 0;
    renderQr();
  });
  $('[data-pcam-copy]').addEventListener('click', async () => {
    const u = urls[Math.min(chosenUrlIdx, urls.length - 1)] || '';
    try { await navigator.clipboard.writeText(u); toast('Phone link copied'); }
    catch { toast(u, false, 7000); }
  });
  $('[data-pcam-new]').addEventListener('click', () => { statusEl.style.background = '#f1f5f9'; statusEl.style.color = '#334155'; startNewSession(); });

  startNewSession();

  return {
    getToken: () => token,
    getLastSeq: () => lastAppliedSeq,
    dispose() {
      disposed = true;
      if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
      mount.innerHTML = '';
    },
  };
}

export function openPhoneCamCapture(opts = {}) {
  const zIndex = opts.zIndex || 1380;
  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';
  backdrop.style.zIndex = String(zIndex);
  backdrop.style.display = 'flex';
  backdrop.style.alignItems = 'center';
  backdrop.style.justifyContent = 'center';
  backdrop.style.background = 'rgba(15, 23, 42, 0.36)';
  backdrop.innerHTML = `<div class="pcam-modal" role="dialog" aria-modal="true" style="width:min(620px, 95vw);background:#ffffff;border-radius:14px;border:1px solid #e2e8f0;box-shadow:0 24px 64px rgba(15,23,42,0.28);padding:16px 18px;color:#0f172a;font-family:Inter,system-ui,sans-serif">
    <div style="display:flex;align-items:flex-start;justify-content:space-between;margin-bottom:10px">
      <div>
        <h3 style="margin:0;font-size:17px;font-weight:700">Use Phone Camera (Scan QR)</h3>
        <div style="font-size:12px;color:#64748b;margin-top:3px">Record acting on your phone camera — clips transfer straight to ${opts.kind === 'gnm_acting' ? 'GNM Studio' : 'Performance Studio'}.</div>
      </div>
      <button type="button" class="btn ghost sm" data-pcam-close title="Close phone camera panel">✕</button>
    </div>
    <div data-pcam-modal-host></div>
    <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:12px">
      <button type="button" class="btn primary" data-pcam-close2>Done</button>
    </div>
  </div>`;
  document.body.appendChild(backdrop);

  let widget = null;
  const close = () => {
    if (widget) { widget.dispose(); widget = null; }
    window.removeEventListener('keydown', onKey, true);
    backdrop.remove();
  };
  const onKey = e => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopImmediatePropagation();
      close();
    }
  };
  window.addEventListener('keydown', onKey, true);
  backdrop.addEventListener('mousedown', e => { if (e.target === backdrop) close(); });
  backdrop.querySelector('[data-pcam-close]').onclick = close;
  backdrop.querySelector('[data-pcam-close2]').onclick = close;

  widget = createPhoneCamSessionWidget({
    kind: opts.kind || 'performance',
    mount: backdrop.querySelector('[data-pcam-modal-host]'),
    onVideo: opts.onVideo,
  });

  return { close, getToken: () => (widget ? widget.getToken() : '') };
}

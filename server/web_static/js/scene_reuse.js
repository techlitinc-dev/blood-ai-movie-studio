import { api, esc, toast, openModal, closeModal } from './api.js';
import { S } from './state.js';
import { CV, reindexAssets } from './cv_util.js';
import { openSceneInCanvas } from './scene_links.js';

const MEDIA_NODE_KINDS = ['image_ref', 'gen_frame', 'gen_image', 'video_ref', 'gen_video', 'audio_ref', 'gen_audio'];

export function isReusableMediaNode(n) {
  return !!(n && MEDIA_NODE_KINDS.includes(n.kind) && n.ref_id);
}

export function buildReusePayloadsFromNodes(nodes) {
  const out = [];
  for (const n of (nodes || [])) {
    if (!isReusableMediaNode(n)) continue;
    const isAudio = n.kind === 'audio_ref' || n.kind === 'gen_audio';
    const isTakeBacked = (n.kind === 'gen_frame' || n.kind === 'gen_video' || n.kind === 'gen_audio') || String(n.ref_id).startsWith('tk_');
    if (isTakeBacked) {
      out.push({
        kind: n.kind === 'gen_image' ? 'gen_frame' : (MEDIA_NODE_KINDS.includes(n.kind) && n.kind.startsWith('gen_') ? n.kind : (isAudio ? 'gen_audio' : 'gen_frame')),
        ref_id: String(n.ref_id),
        title: n.title || 'Generated media',
        body: '',
        w: Number(n.w) || 390,
        h: isAudio ? 155 : (Number(n.h) || 280),
      });
    } else {
      const kind = isAudio ? 'audio_ref' : (n.kind === 'video_ref' ? 'video_ref' : 'image_ref');
      out.push({
        kind,
        ref_id: String(n.ref_id),
        title: n.title || 'Reference media',
        body: n.body || String(n.ref_id),
        w: Number(n.w) || 360,
        h: isAudio ? 145 : (Number(n.h) || 250),
      });
    }
  }
  return out;
}

export function payloadsFromDrawerAssets(assetList) {
  return (assetList || []).map(a => {
    if (a.isTake) {
      const nk = a.nodeKind || (a.kind === 'video' ? 'gen_video' : a.kind === 'audio' ? 'gen_audio' : 'gen_frame');
      return { kind: nk, ref_id: a.takeId || a.id, title: a.name || 'Generated media', body: '', w: a.kind === 'audio' ? 360 : 380, h: a.kind === 'audio' ? 155 : 280 };
    }
    const nk = a.kind === 'video' ? 'video_ref' : a.kind === 'audio' ? 'audio_ref' : 'image_ref';
    return { kind: nk, ref_id: a.asset_path, title: a.name || 'Asset', body: a.asset_path || '', w: 360, h: a.kind === 'audio' ? 145 : 250 };
  });
}

export async function placePayloadsOnScene(sceneId, payloads) {
  if (!sceneId || !payloads || !payloads.length) throw new Error('Choose a scene and media to place');
  const d = await api(`/api/v1/canvases/by-scene/${encodeURIComponent(sceneId)}`);
  const canvas = d && d.canvas;
  if (!canvas || !canvas.id) throw new Error('Could not open target scene canvas');
  const cid = canvas.id;
  const existing = (d.nodes || []).filter(n => n && n.kind !== 'section');
  let baseX = 0, baseY = 0;
  if (existing.length) {
    let minX = Infinity, maxBottom = -Infinity;
    for (const n of existing) {
      if (n.x < minX) minX = n.x;
      if (n.y + (n.h || 200) > maxBottom) maxBottom = n.y + (n.h || 200);
    }
    baseX = minX;
    baseY = maxBottom + 120;
  }

  const ops = [];
  const ids = [];
  payloads.forEach((p, i) => {
    const col = i % 3, row = Math.floor(i / 3);
    const id = `nd_sr_${Math.random().toString(36).slice(2, 10)}_${Date.now().toString(36).slice(-5)}_${i}`;
    ids.push(id);
    ops.push({
      op: 'add', id, kind: p.kind || 'image_ref', ref_id: p.ref_id || '',
      title: p.title || 'Media', body: p.body || '',
      x: Math.round(baseX + col * 420), y: Math.round(baseY + row * 330),
      w: p.w || 380, h: p.h || 280, locked: 0,
    });
  });

  await api(`/api/v1/canvases/${encodeURIComponent(cid)}/batch`, 'POST', { base_rev: -1, ops });
  if (CV.bundles && CV.bundles.some(b => b.canvas && b.canvas.id === cid) && CV.hooks.loadCanvasData) {
    await CV.hooks.loadCanvasData({ quiet: true }).catch(() => {});
    if (CV.hooks.syncAll) CV.hooks.syncAll();
  } else {
    window.dispatchEvent(new CustomEvent('flick:refresh-canvas'));
  }
  return { canvasId: cid, nodeIds: ids };
}

export async function openSendToSceneModal(payloads, opts = {}) {
  if (!payloads || !payloads.length) { toast('Select image, video or audio cards to send to a scene', true); return; }
  let scenes = (S.sceneTiles || []).map(t => (t && t.row) ? t.row : t).filter(Boolean);
  if (!scenes.length && S.projectId) {
    const r = await api(`/api/v1/projects/${encodeURIComponent(S.projectId)}/scenes?limit=500`).catch(() => null);
    scenes = ((r && r.items) || []).map(t => (t && t.row) ? t.row : t).filter(Boolean);
  }
  scenes = scenes.slice().sort((a, b) => (a.ord || 0) - (b.ord || 0));
  if (!scenes.length) { toast('No scenes in project yet', true); return; }

  const title = opts.title || 'Send media to a scene';
  openModal(title, `
    <div class="muted" style="font-size:12px;margin-bottom:12px;line-height:1.5">
      Places <b>${payloads.length}</b> media card(s) on the target scene's canvas pointing to the <b>same saved media file</b> — no regeneration, no duplicate file on disk, $0 cost.
    </div>
    <div style="max-height:56vh;overflow-y:auto;display:flex;flex-direction:column;gap:6px">
      ${scenes.map(s => {
        const cur = s.id === S.activeSceneId;
        const label = `Sc ${s.scene_num || ''} · ${(s.heading || 'Scene').slice(0, 54)}`;
        return `<div style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:9px 11px;border:1px solid ${cur ? '#cbb6f2' : '#eceae5'};border-radius:8px;background:${cur ? '#faf7ff' : '#fff'}">
          <div style="min-width:0;flex:1">
            <div style="font-weight:600;font-size:12.5px;color:#1d1d1f;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(label)}</div>
            ${cur ? '<div style="font-size:11px;color:#6b4bb8;margin-top:2px">Current scene</div>' : ''}
          </div>
          <div style="display:flex;gap:6px;flex-shrink:0">
            <button type="button" class="btn sm" data-sr-place="${esc(s.id)}" data-sr-num="${esc(String(s.scene_num || ''))}">Add</button>
            <button type="button" class="btn sm primary" data-sr-open="${esc(s.id)}" data-sr-num="${esc(String(s.scene_num || ''))}">Add &amp; open</button>
          </div>
        </div>`;
      }).join('')}
    </div>`,
    `<button class="btn ghost" data-modal-close="1">Cancel</button>`, 'wide');

  let busy = false;
  const bindRowBtns = () => {
    document.querySelectorAll('[data-sr-place], [data-sr-open]').forEach(btn => {
      btn.onclick = async () => {
        if (busy) return;
        busy = true;
        document.querySelectorAll('[data-sr-place], [data-sr-open]').forEach(b => { b.disabled = true; });
        const sid = btn.dataset.srPlace || btn.dataset.srOpen;
        const openAfter = !!btn.dataset.srOpen;
        const scNum = btn.dataset.srNum || '';
        try {
          await placePayloadsOnScene(sid, payloads);
          closeModal();
          if (openAfter) {
            try { localStorage.setItem('flick:lastScene:' + S.projectId, sid); } catch {}
            await openSceneInCanvas(sid);
            toast(`Placed ${payloads.length} item(s) on Scene ${scNum}`);
          } else {
            toast(`Added ${payloads.length} item(s) to Scene ${scNum} — switch scene to view`);
          }
        } catch (e) {
          busy = false;
          toast((e && e.message) || 'Could not place on scene', true, 4800);
          document.querySelectorAll('[data-sr-place], [data-sr-open]').forEach(b => { b.disabled = false; });
        }
      };
    });
  };
  bindRowBtns();
}

export async function saveTakeIdToProjectAssets(takeId, opts = {}) {
  if (!takeId) throw new Error('Missing take id');
  const asset = await api(`/api/v1/takes/${encodeURIComponent(takeId)}/save-to-assets`, 'POST', {
    name: opts.name || '', folder_id: opts.folder_id || '',
  });
  if (S.projectId) {
    try {
      const r = await api(`/api/v1/assets?project_id=${encodeURIComponent(S.projectId)}`);
      if (r && Array.isArray(r.items)) reindexAssets(r.items, r.folders || []);
    } catch {}
  }
  if (!opts.silent) toast('Saved to Project Assets — now available in the Assets library of every scene');
  return asset;
}

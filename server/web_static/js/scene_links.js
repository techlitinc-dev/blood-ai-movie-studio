import { S } from './state.js';

// Shared cross-view navigation contracts (Story <-> Storyboard <-> Scene Canvas).
// Pending sessionStorage payloads carry a `ts` so listeners can de-dupe live events vs cold-load recovery.

export function openSceneInCanvas(sceneId, opts = {}) {
  if (!sceneId) return Promise.resolve();
  if (S.cvFilters) {
    S.cvFilters.sceneMode = 'active';
    S.cvFilters.query = '';
  }
  S.activeSceneId = sceneId;
  try { sessionStorage.setItem('flick:canvas-active-scene', String(sceneId)); } catch {}
  const act = window.__appActions || {};
  if (act.openScene) {
    const r = act.openScene(sceneId);
    return Promise.resolve(r);
  }
  return Promise.resolve();
}

export async function openSceneInStoryboard(sceneId, shotId = '') {
  if (!sceneId) return;
  const payload = { sceneId: String(sceneId), shotId: shotId ? String(shotId) : '', ts: Date.now() };
  try { sessionStorage.setItem('flick:sb-jump-pending', JSON.stringify(payload)); } catch {}
  if (S.tab !== 'storyboard' && window.__appActions && window.__appActions.switchTab) {
    await window.__appActions.switchTab('storyboard');
  }
  window.dispatchEvent(new CustomEvent('flick:sb-jump', { detail: payload }));
}

export async function openSceneInStory(sceneId, lineId = '') {
  if (!sceneId) return;
  const payload = { sceneId: String(sceneId), lineId: lineId ? String(lineId) : '', ts: Date.now() };
  try { sessionStorage.setItem('flick:story-jump-pending', JSON.stringify(payload)); } catch {}
  if (S.tab !== 'story' && window.__appActions && window.__appActions.switchTab) {
    await window.__appActions.switchTab('story');
  }
  window.dispatchEvent(new CustomEvent('flick:story-jump', { detail: payload }));
}

export function consumePendingJump(key) {
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return null;
    const obj = JSON.parse(raw);
    return obj && obj.sceneId ? obj : null;
  } catch {
    return null;
  }
}

export function clearPendingJump(key, ts) {
  try {
    if (!ts) { sessionStorage.removeItem(key); return; }
    const raw = sessionStorage.getItem(key);
    if (!raw) return;
    const obj = JSON.parse(raw);
    if (obj && Number(obj.ts) === Number(ts)) sessionStorage.removeItem(key);
  } catch {}
}

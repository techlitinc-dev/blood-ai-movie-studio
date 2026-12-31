import { api, esc, icon, toast, mediaUrl, readFileAsB64 } from './api.js';
import { S } from './state.js';
import { CV, imageUrlForNode } from './cv_util.js';
import { modelCostRangeLabel } from './cv_image_studio.js';
import { openOverlay } from './pod_common.js';
import { ensureModelsLoaded, renderApprovalDecisionUI } from './sb_stage.js';
import { ensureH3ImageTermsAccepted, ensurePodTermsForModel } from './prompt_refine_ui.js';

export const THREE_PANEL_SHEET_PRESET = 'three_panel_ghost';
export const THREE_PANEL_SHEET_PROMPT = "A character reference sheet made of THREE SEPARATE PANELS placed side by side in one wide horizontal image, divided by thin vertical lines into three equal columns. The left column shows the character's full body from the front with no head, the middle column shows the character's full body from directly behind with the head attached, and the right column shows a tight close-up of the character's face from the collarbones up. The same character, body, face and outfit appear consistently in all three columns. No text, no labels, no letters, no numbers, no logos and no watermarks anywhere in the image.\n\nReference 1 (Image 1) is the BODY reference: it gives the character's body shape, build, height and proportions. When clothing, shoes and body accessories are shown in Reference 1, the outfit, shoes and those accessories come from Reference 1; when Reference 1 shows no clothing, the outfit and shoes come from Reference 2. If Reference 1 is a 3D body model, mannequin, mesh, turnaround diagram or app screenshot, copy ONLY its body shape and proportions — never copy blue or colored mannequin skin, 3D render surfaces, wireframe or mesh lines, background screens, buttons, sliders or labels. Reference 2 (Image 2) is the FACE AND HEAD reference: apply this exact face onto the body from Reference 1 in every panel where the head is present, matching facial structure, forehead, eyes, eyebrows, nose, cheeks, lips, jawline, chin, ears and true natural skin tone from Reference 2. Hair color, hairstyle, hair length and earrings also come from Reference 2. Never invent a different hairstyle, hair color, face or body shape, and never add accessories that are not in the references. Any eyeglasses or reading glasses are NEVER worn on the face in any column; if a glasses chain is present in the references, the folded glasses hang on the chain at mid-chest.\n\nLEFT COLUMN — full body front, headless, dead-on to camera from the shoulders down to the shoes, shoulders and hips square and level, arms relaxed at the sides, feet parallel, weight even, no turn, no hand on the hip. There is no head, no neck, and no hair: the collar and neckline of the outfit hold their own natural shape and the neck opening is an empty dark hollow, like an invisible ghost mannequin, with no stump, no skin, no blur. If a glasses chain or hanging glasses are present in the references, they loop naturally around the empty collar with the folded glasses resting at mid-chest. Full empty headroom above the shoulders.\n\nMIDDLE COLUMN — full body from directly behind, head attached, dead-on, shoulders square, spine centered, arms relaxed, feet parallel, no turn, no glance back. Show the back of the character's own hairstyle, hair color and hair length from Reference 2 falling naturally at the nape, the outfit falling naturally over the back and hips, and the hem or trouser legs breaking naturally over the shoes, with both shoes fully visible.\n\nRIGHT COLUMN — tight close-up from just above the crown down to the collarbones, the face from Reference 2 filling the column, dead-on to camera, both ears equally visible with any earrings from Reference 2, eyes directly into the lens with a slightly narrowed knowing look, lips closed and pursed slightly to one side, teeth hidden. The outfit collar and neckline and any reference chain enter at the bottom of the column; any folded glasses remain below the frame on their chain and never on the face.\n\nSkin renders at the same true natural tone from Reference 2 in every column. Every column has the same single flat 18% neutral gray background field, one uniform value everywhere, no gradient, no vignette, no floor, no surface. Completely flat shadowless frontal lighting identical across all three columns, both sides of the face and body equally bright, no shadow side, no rim light. Absolutely zero shadow outside the figure: no floor shadow beneath the shoes, no contact shadow, no halo, no light spill onto the background. Matte natural skin with fine even pore texture, real hair strands, real knit and fabric texture and natural drape, and real metal on any earrings, glasses, chains and watches present in the references, never plastic or waxy. Even sharpness edge to edge, no blur, no bokeh, no vignette. Photographed on a 50mm prime, soft natural film grain. Photographed not generated.";
export const THREE_PANEL_SHEET_NEGATIVE = "text, labels, captions, typography, letters, numbers, logo, watermark, head on left figure, neck on left figure, hair on left figure, neck stump, skin filling collar hollow, glasses worn on face, extra panels, fourth panel, merged panels, overlapping figures, unequal columns, angled body, turned shoulders, hand on hip, side profile back view, glance back, blue mannequin skin, 3d mesh lines, wireframe, ui buttons, sliders, screenshot interface, gradient background, vignette, floor line, floor shadow, contact shadow, cast shadow, drop shadow, halo, light spill, shadow side, rim light, hard directional shadow, plastic skin, waxy skin, airbrushed skin, bokeh, shallow depth of field, blur, illustration, 3d render, cartoon";

const MODEL_PRIORITY = [
  'google-nano-banana-2-edit', 'nano-banana-pro-edit', 'gpt-image-2.6-flare', 'gpt-image-2.6-sunburst',
  'seedream-v4-edit', 'minimax-h3-image', 'h3-pod-image', 'qwen-image-edit-2511', 'p-image-edit',
];

function charactersList() {
  return (S.bundle && S.bundle.characters) || [];
}

function findCharacter(id) {
  return charactersList().find(c => c.id === id) || null;
}

function refFromNode(n) {
  return { nodeId: n.id, path: '', label: n.title || 'Canvas image', thumb: imageUrlForNode(n) || '' };
}

function refFromPath(path, label) {
  return { nodeId: '', path: path || '', label: label || 'Reference image', thumb: path ? mediaUrl(path) : '' };
}

function refKey(r) {
  if (!r) return '';
  return r.nodeId ? `node:${r.nodeId}` : (r.path ? `path:${r.path}` : '');
}

function canvasImageCandidates() {
  const kinds = new Set(['image_ref', 'gen_frame', 'gen_image', 'character_card']);
  return Array.from(CV.nodes.values())
    .filter(n => kinds.has(n.kind) && !!imageUrlForNode(n))
    .sort((a, b) => (a.x - b.x) || (a.y - b.y))
    .map(n => ({ key: `node:${n.id}`, label: n.title || (n.kind === 'character_card' ? 'Character card' : 'Image card'), ref: refFromNode(n) }));
}

function isWideNativeModel(m) {
  if (!m) return false;
  if (m.provider === 'openai') return true;
  if (m.id === 'google-nano-banana-2-edit' || m.id === 'nano-banana-pro-edit' || m.id === 'seedream-v4-edit') return true;
  if (m.id === 'minimax-h3-image' || m.id === 'h3-pod-image') return true;
  return false;
}

function modelResolutions(m) {
  if (!m) return ['1k'];
  if (m.id === 'minimax-h3-image' || m.id === 'h3-pod-image') return ['4mp'];
  const list = String(m.resolutions || '1k').split(',').map(s => s.trim()).filter(Boolean);
  return list.length ? list : ['1k'];
}

function defaultResolutionFor(m) {
  const opts = modelResolutions(m);
  if (opts.includes('2k')) return '2k';
  return opts[0] || '1k';
}

export async function openThreePanelSheetModal(opts = {}) {
  await ensureModelsLoaded();

  let charId = opts.characterId || '';
  if (!charId) {
    const chars = charactersList();
    if (chars.length === 1) charId = chars[0].id;
  }

  const chars = charactersList();
  const slots = [null, null];
  const slotDirty = [false, false];
  let hasCostume = !!opts.costumeRef;
  let costumeSlot = opts.costumeRef ? Object.assign({}, opts.costumeRef) : null;
  const props = Array.isArray(opts.propRefs) ? opts.propRefs.map(p => Object.assign({ name: '' }, p)) : [];
  let charRefs = [];
  const customCandidates = new Map();
  let candMap = new Map();
  const models = (S.models || []).filter(m => m.kind === 'frame' && m.available && m.provider !== 'local' && Number(m.max_identity_refs || 0) >= 2 && !String(m.id).startsWith('podwf_'));
  models.sort((a, b) => {
    const ia = MODEL_PRIORITY.indexOf(a.id), ib = MODEL_PRIORITY.indexOf(b.id);
    return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib);
  });

  const targetSceneId = opts.sceneId || (S.designBoardCtx && S.designBoardCtx.boardId ? `board:${S.designBoardCtx.boardId}` : (S.activeSceneId || ''));
  const canPlaceDefault = !!targetSceneId;
  let modelId = opts.model || (models[0] && models[0].id) || '';
  let aspectRatio = opts.aspectRatio || '21:9';
  let resolution = defaultResolutionFor(models.find(m => m.id === modelId));

  const loadCharRefs = async id => {
    if (!id) { charRefs = []; return; }
    try {
      const r = await api(`/api/v1/characters/${encodeURIComponent(id)}/refs`);
      const list = Array.isArray(r) ? r : ((r && r.items) || []);
      charRefs = list.filter(x => x && x.asset_path);
    } catch { charRefs = []; }
  };
  await loadCharRefs(charId);

  const explicitSel = Array.isArray(opts.selectedNodeIds);
  const selIds = explicitSel ? opts.selectedNodeIds : Array.from(S.canvasSel || []);
  const orderedNodes = selIds.map(id => CV.nodes.get(id)).filter(Boolean);
  if (!explicitSel) orderedNodes.sort((a, b) => (a.x - b.x) || (a.y - b.y));
  const selNodes = orderedNodes.map(n => refFromNode(n)).filter(r => !!r.thumb);

  if (opts.bodyRef || opts.outfitRef) slots[0] = Object.assign({}, opts.bodyRef || opts.outfitRef);
  else if (opts.outfitNodeId && CV.nodes.get(opts.outfitNodeId)) slots[0] = refFromNode(CV.nodes.get(opts.outfitNodeId));
  else if (selNodes[0]) slots[0] = Object.assign({}, selNodes[0]);

  if (opts.faceRef) slots[1] = Object.assign({}, opts.faceRef);
  else if (opts.faceNodeId && CV.nodes.get(opts.faceNodeId)) slots[1] = refFromNode(CV.nodes.get(opts.faceNodeId));
  else if (selNodes[1]) slots[1] = Object.assign({}, selNodes[1]);

  const c0 = findCharacter(charId);
  if (!slots[1] && c0 && c0.face_path) slots[1] = refFromPath(c0.face_path, `${c0.name} face reference`);
  if (!slots[1] && !opts.faceRef) {
    const fc0 = charRefs.find(r => r.kind === 'face_closeup');
    if (fc0) slots[1] = refFromPath(fc0.asset_path, fc0.label || 'Face close-up reference');
  }
  if (!slots[0] && !opts.bodyRef && !opts.outfitRef && !opts.outfitNodeId && !selNodes[0]) {
    const b0 = charRefs.find(r => r.kind === 'body');
    if (b0) slots[0] = refFromPath(b0.asset_path, b0.label || (c0 ? `${c0.name} body reference` : 'Body reference'));
  }

  const cleanPropName = raw => {
    let s = String(raw || '').replace(/^Uploaded · /i, '').replace(/\.[a-z0-9]{2,5}(?=$|\?)/i, '');
    s = s.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
    return s.slice(0, 80);
  };

  const uploadSlotFile = async f => {
    const data_b64 = await readFileAsB64(f);
    const res = await api('/api/v1/uploads', 'POST', { filename: f.name, data_b64 });
    if (!res || !res.url) throw new Error('Upload returned no URL');
    const nr = refFromPath(res.url, f.name);
    customCandidates.set(refKey(nr), nr);
    return nr;
  };

  const assetItemsP = api(`/api/v1/assets?project_id=${encodeURIComponent(S.projectId || '')}&filter=all&kind=image`).then(r => Array.isArray(r) ? r : ((r && r.items) || [])).catch(() => []);

  const ov = openOverlay({
    title: '3-Panel Character Reference Sheet',
    subtitle: 'Body from Image 1 · face from Image 2 applied onto that body · optional costume image and props',
    zIndex: 950,
    width: 'min(1080px, 96vw)',
    maxWidth: '1080px',
    onClose: reason => { if (typeof opts.onClose === 'function') { try { opts.onClose(reason); } catch {} } },
  });

  ov.body.innerHTML = `
    <div style="color:#1f2937;font-size:12.5px">
      <div style="margin-bottom:14px">
        <div style="display:grid;grid-template-columns:1fr 1fr 1fr;background:#f3f4f6;border:1px solid #d8dce2;border-radius:9px;overflow:hidden">
          <div style="padding:12px 8px;text-align:center;border-right:1px solid #d8dce2;font-size:12px;color:#374151">Left: Front body (headless)</div>
          <div style="padding:12px 8px;text-align:center;border-right:1px solid #d8dce2;font-size:12px;color:#374151">Middle: Back (with head)</div>
          <div style="padding:12px 8px;text-align:center;font-size:12px;color:#374151">Right: Face close-up</div>
        </div>
        <div class="muted" style="font-size:11px;margin-top:5px;text-align:center">One wide image · flat 18% gray · no labels</div>
      </div>

      <div style="display:grid;grid-template-columns:1fr 280px;gap:12px;align-items:end;margin-bottom:14px">
        <div>
          <label class="field-label" style="margin-top:0">Link to character bible (saves result to Character Refs)</label>
          <select class="sel" id="tp3-char" style="width:100%">
            <option value="">No bible link — canvas card only</option>
            ${chars.map(c => `<option value="${esc(c.id)}" ${c.id === charId ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}
          </select>
        </div>
        <div style="font-size:11.5px;color:#5b6068;line-height:1.45">
          Order sent to model is fixed: <b>Body → Face → Costume (if added) → Props</b>. Works for any character — hair, face, skin and clothes come from your images. Drag &amp; drop image files onto any card below.
        </div>
      </div>

      <div style="display:grid;grid-template-columns:1fr 1fr;gap:14px" id="tp3-slots-grid"></div>

      <div id="tp3-optional" style="margin-top:12px"></div>

      <details open style="margin-top:12px;border:1px solid #e3e6eb;border-radius:8px;padding:9px 12px;background:#fafbfc">
        <summary style="cursor:pointer;font-size:12.5px;font-weight:600;color:#1f2937">Model &amp; output settings (auto-picked)</summary>
        <div style="display:grid;grid-template-columns:2fr 1fr 1fr 1fr;gap:12px;margin-top:10px">
          <div>
            <label class="field-label">Multi-reference model</label>
            <select class="sel" id="tp3-model" style="width:100%"></select>
          </div>
          <div>
            <label class="field-label">Aspect ratio</label>
            <select class="sel" id="tp3-ar" style="width:100%">
              <option value="21:9" ${aspectRatio === '21:9' ? 'selected' : ''}>21:9 ultrawide (3 equal columns)</option>
              <option value="16:9" ${aspectRatio === '16:9' ? 'selected' : ''}>16:9 wide</option>
            </select>
          </div>
          <div>
            <label class="field-label">Resolution</label>
            <select class="sel" id="tp3-res" style="width:100%"></select>
          </div>
          <div id="tp3-quality-wrap">
            <label class="field-label">Quality</label>
            <select class="sel" id="tp3-quality" style="width:100%">
              <option value="medium" selected>Medium</option>
              <option value="high">High</option>
              <option value="low">Low</option>
            </select>
          </div>
        </div>
        <div id="tp3-model-note" class="muted" style="font-size:11.5px;line-height:1.45;margin-top:6px"></div>
        <div id="tp3-autofit-wrap"></div>
      </details>

      <details open style="margin-top:12px;border:1px solid #e3e6eb;border-radius:8px;padding:9px 12px;background:#fff">
        <summary style="cursor:pointer;font-size:12.5px;font-weight:600;color:#1f2937">Prompt &amp; negative prompt</summary>
        <div style="margin-top:10px">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
            <label class="field-label" style="margin:0">Character sheet prompt (generic for all characters)</label>
            <button type="button" class="pc-btn sm" id="tp3-reset-prompt">Reset generic prompt</button>
          </div>
          <textarea class="txt" id="tp3-prompt" rows="11" style="width:100%;font-size:12px;line-height:1.48;margin-top:6px;box-sizing:border-box"></textarea>
          <div id="tp3-ref-summary" class="muted" style="font-size:11px;line-height:1.45;margin-top:4px"></div>
        </div>
        <div style="margin-top:10px">
          <label class="field-label" style="margin:0">Negative prompt (models with negative-prompt support)</label>
          <textarea class="txt" id="tp3-neg" rows="4" style="width:100%;font-size:11.5px;margin-top:6px;box-sizing:border-box"></textarea>
        </div>
      </details>

      <div style="display:flex;gap:20px;flex-wrap:wrap;margin-top:12px;font-size:12px;color:#374151">
        <label style="display:flex;align-items:center;gap:7px;cursor:pointer">
          <input type="checkbox" id="tp3-place" ${canPlaceDefault ? 'checked' : ''} ${canPlaceDefault ? '' : 'disabled'}>
          Place result card on ${S.designBoardCtx ? 'this design board' : 'the scene canvas'}
        </label>
        <label style="display:flex;align-items:center;gap:7px;cursor:pointer" id="tp3-primary-wrap">
          <input type="checkbox" id="tp3-primary" checked>
          Set as character's primary sheet when finished
        </label>
      </div>

      <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;margin-top:16px;padding-top:12px;border-top:1px solid #e5e7eb">
        <div id="tp3-status" style="font-size:12px;color:#4b5563"></div>
        <div style="display:flex;gap:8px">
          <button type="button" class="pc-btn" id="tp3-cancel">Cancel</button>
          <button type="button" class="pc-btn primary" id="tp3-run">Generate 3-panel sheet</button>
        </div>
      </div>
    </div>`;

  const q = sel => ov.root.querySelector(sel);
  q('#tp3-prompt').value = opts.prompt || THREE_PANEL_SHEET_PROMPT;
  q('#tp3-neg').value = THREE_PANEL_SHEET_NEGATIVE;
  q('#tp3-cancel').onclick = () => ov.close('cancel');

  const assetItems = await assetItemsP;
  if (!ov.isOpen()) return ov;

  const buildCandidates = () => {
    const out = [];
    const seen = new Set();
    const push = item => {
      if (!item || !item.key || seen.has(item.key)) return;
      seen.add(item.key);
      out.push(item);
    };
    for (const [k, r] of customCandidates) push({ key: k, label: `Uploaded · ${r.label || 'image'}`, ref: r });
    for (const c of canvasImageCandidates()) push(c);
    for (const r of charRefs) {
      push({ key: `path:${r.asset_path}`, label: r.label || r.kind || 'Character ref', ref: refFromPath(r.asset_path, r.label || 'Character ref') });
    }
    for (const a of assetItems) {
      if (!a || !a.asset_path) continue;
      if (a.kind && a.kind !== 'image' && !/\.(png|jpe?g|webp)(\?|$)/i.test(a.asset_path)) continue;
      push({ key: `path:${a.asset_path}`, label: a.name || 'Project asset', ref: refFromPath(a.asset_path, a.name || 'Project asset') });
    }
    const extras = [slots[0], slots[1], costumeSlot, ...props.map(p => p)];
    for (const s of extras) {
      if (s && refKey(s) && !seen.has(refKey(s))) push({ key: refKey(s), label: s.label || 'Selected reference', ref: s });
    }
    candMap = new Map(out.map(c => [c.key, c]));
    return out;
  };

  const selectOptionsHtml = (curRef, placeholder) => {
    const cands = buildCandidates();
    const curKey = refKey(curRef);
    const canvasC = cands.filter(c => c.ref.nodeId);
    const charC = cands.filter(c => !c.ref.nodeId && charRefs.some(r => `path:${r.asset_path}` === c.key));
    const libC = cands.filter(c => !c.ref.nodeId && !charRefs.some(r => `path:${r.asset_path}` === c.key));
    const groups = [
      { title: 'Canvas cards (current view)', items: canvasC },
      { title: 'Character reference gallery', items: charC },
      { title: 'Uploaded & project library images', items: libC },
    ];
    return `<option value="">${esc(placeholder)}</option>` + groups.map(g => {
      if (!g.items.length) return '';
      return `<optgroup label="${esc(g.title)}">${g.items.map(c => `<option value="${esc(c.key)}" ${c.key === curKey ? 'selected' : ''}>${esc(c.label.slice(0, 80))}</option>`).join('')}</optgroup>`;
    }).join('');
  };

  const refCardHtml = cfg => {
    const { kind, idx, ref, badge, badgeColor, title, subtitle, placeholder, extra, previewH } = cfg;
    const idAttrs = `data-kind="${kind}" data-idx="${idx}"`;
    const src = ref ? (ref.thumb || (ref.path ? mediaUrl(ref.path) : '')) : '';
    return `
      <div data-tp3-drop-slot="${esc(kind)}" style="border:1px solid ${ref ? '#c9d4e5' : '#e2e5ea'};border-radius:10px;padding:11px;background:#fff;height:100%;box-sizing:border-box;transition:border-color .15s,background .15s">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:4px;flex-wrap:wrap">
          <div style="display:flex;align-items:center;gap:8px;min-width:0">
            <span class="badge ${badgeColor || 'violet'}" style="font-size:10.5px">${esc(badge)}</span>
            <b style="font-size:12.5px;color:#1f2937">${esc(title)}</b>
          </div>
          ${cfg.headerBtn || ''}
        </div>
        <div class="muted" style="font-size:11px;line-height:1.4;margin-bottom:8px">${esc(subtitle)}</div>
        <div style="height:${previewH || 175}px;border-radius:8px;background:#f2f3f5;border:1px solid #e6e8ec;display:flex;align-items:center;justify-content:center;overflow:hidden;margin-bottom:8px">
          ${src ? `<img src="${esc(src)}" alt="" style="max-width:100%;max-height:100%;object-fit:contain">` : `<span class="muted" style="font-size:11.5px">No image selected</span>`}
        </div>
        ${extra || ''}
        <select class="sel" data-tp3-pick ${idAttrs} style="width:100%;font-size:12px">${selectOptionsHtml(ref, placeholder)}</select>
        <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px">
          <label class="pc-btn sm" style="cursor:pointer">Upload image<input type="file" accept="image/*" data-tp3-upload ${idAttrs} style="display:none"></label>
          ${kind === 'face' && findCharacter(charId) && findCharacter(charId).face_path ? `<button type="button" class="pc-btn sm" data-tp3-act="bible-face">Bible face</button>` : ''}
          ${ref ? `<button type="button" class="pc-btn sm" data-tp3-act="clear-ref" data-kind="${kind}" data-idx="${idx}">Clear</button>` : ''}
        </div>
      </div>`;
  };

  const renderFixedSlots = () => {
    q('#tp3-slots-grid').innerHTML = `
      <div>${refCardHtml({
        kind: 'body', idx: 0, ref: slots[0], badge: 'Image 1', title: 'Body reference',
        subtitle: 'Body shape, build and height proportions. Also gives outfit and shoes when no Costume image is added. Blue 3D models copy shape only.',
        placeholder: '— Select body image —', previewH: 185,
      })}</div>
      <div>${refCardHtml({
        kind: 'face', idx: 1, ref: slots[1], badge: 'Image 2', title: 'Face reference (applied to body)',
        subtitle: 'Face, eyes, brows, lips, skin tone, hair and earrings from this image are applied onto the body from Image 1 in every panel.',
        placeholder: '— Select close-up face / headshot —', previewH: 185,
      })}</div>`;
  };

  const renderOptional = () => {
    const host = q('#tp3-optional');
    const costumeHtml = hasCostume ? `
      <div style="margin-bottom:10px">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">
          <b style="font-size:12px;color:#4c1d95">Costume override · outfit &amp; shoes come from this image</b>
          <button type="button" class="pc-btn sm danger" data-tp3-act="remove-costume">Remove costume</button>
        </div>
        ${refCardHtml({
          kind: 'costume', idx: 0, ref: costumeSlot, badge: 'Image 3', badgeColor: '', title: 'Costume reference (optional)',
          subtitle: 'Clothes and shoes from this costume are dressed onto Image 1’s body with Image 2’s face — body proportions and face do not come from the costume image.',
          placeholder: '— Select costume / outfit image —', previewH: 135,
        })}
      </div>` : '';

    const propsHtml = props.map((p, i) => {
      const imageNum = (hasCostume ? 4 : 3) + i;
      return refCardHtml({
        kind: 'prop', idx: i, ref: p, badge: `Image ${imageNum}`, badgeColor: '',
        title: `Prop ${i + 1} item`, previewH: 110,
        headerBtn: `<span style="display:inline-flex;gap:4px;align-items:center"><button type="button" class="pc-btn sm" data-tp3-move="${i}" data-dir="-1" ${i === 0 ? 'disabled' : ''} title="Move prop earlier (changes Image N order)">←</button><button type="button" class="pc-btn sm" data-tp3-move="${i}" data-dir="1" ${i === props.length - 1 ? 'disabled' : ''} title="Move prop later (changes Image N order)">→</button><button type="button" class="pc-btn sm danger" data-tp3-remove-prop="${i}">Remove</button></span>`,
        subtitle: 'Exact item placed naturally on or with the character where that body area is visible. Never an extra panel or label.',
        placeholder: `— Select prop ${i + 1} image —`,
        extra: `<div style="font-size:10.5px;color:#6b7280;margin-bottom:4px">Prop name (optional — helps the prompt identify it)</div><input class="inp" type="text" data-tp3-propname="${i}" value="${esc(p.name || '')}" placeholder="e.g. leather bag, wristwatch" style="width:100%;font-size:11.5px;margin-bottom:6px;box-sizing:border-box">`,
      });
    });

    const propsGrid = props.length ? `
      <div style="margin-bottom:6px;font-size:11.5px;color:#5b6068">Props are added after body, face and costume. Use ← / → to reorder — card order sets Image N in the prompt.</div>
      <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(245px,1fr));gap:10px;margin-bottom:10px">${propsHtml.join('')}</div>` : '';

    host.innerHTML = `
      ${costumeHtml}
      ${propsGrid}
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:${(hasCostume || props.length) ? '4px' : '0'}px">
        ${!hasCostume ? `<button type="button" class="pc-btn sm" data-tp3-act="add-costume">${icon('plus', 13)} Add costume image (optional)</button>` : ''}
        <button type="button" class="pc-btn sm" data-tp3-act="add-prop">${icon('plus', 13)} Add prop image (optional)</button>
      </div>`;
  };

  const selectedModel = () => models.find(m => m.id === q('#tp3-model').value) || models.find(m => m.id === modelId) || null;

  const syncModelControls = () => {
    const m = selectedModel();
    modelId = m ? m.id : '';
    const resSel = q('#tp3-res');
    const ropts = modelResolutions(m);
    if (!ropts.includes(resolution)) resolution = defaultResolutionFor(m);
    const resLabel = r => r === '4mp' ? '4 MP native' : r.toUpperCase();
    resSel.innerHTML = ropts.map(r => `<option value="${esc(r)}" ${r === resolution ? 'selected' : ''}>${esc(resLabel(r))}</option>`).join('');
    q('#tp3-quality-wrap').style.visibility = m && m.provider === 'openai' ? 'visible' : 'hidden';

    const costTxt = m ? modelCostRangeLabel(m) : '';
    const layoutNote = m ? (isWideNativeModel(m) ? 'Native wide layout output supported.' : 'Note: this endpoint snaps output to narrower size presets (≈16:9 or 3:2), so three columns may be tighter. Nano Banana 2 / Pro or GPT Image 2.6 give true 21:9 width.') : '';
    q('#tp3-model-note').innerHTML = m
      ? `<div><b>${esc(m.label)}</b> · ${esc(costTxt)} · max ${m.max_identity_refs} reference images · ${esc(layoutNote)}</div>`
      : '<div style="color:#b42318">No available model accepts 2+ reference images. Add a RunPod Public Endpoints or OpenAI API key in Settings → Providers &amp; API Keys.</div>';
    updateStatus();
  };

  const modelSel = q('#tp3-model');
  modelSel.innerHTML = models.length
    ? models.map(m => `<option value="${esc(m.id)}" ${m.id === modelId ? 'selected' : ''}>${esc(m.label)} — ${esc(modelCostRangeLabel(m))}</option>`).join('')
    : '<option value="">No 2+ ref model available</option>';
  modelSel.onchange = () => { resolution = ''; syncModelControls(); };
  q('#tp3-ar').onchange = e => { aspectRatio = e.target.value || '21:9'; updateStatus(); };
  q('#tp3-res').onchange = e => { resolution = e.target.value || resolution; updateStatus(); };
  q('#tp3-prompt').oninput = updateStatus;
  q('#tp3-reset-prompt').onclick = () => { q('#tp3-prompt').value = THREE_PANEL_SHEET_PROMPT; updateStatus(); };

  q('#tp3-char').onchange = async e => {
    charId = e.target.value || '';
    await loadCharRefs(charId);
    if (!ov.isOpen()) return;
    const cc = findCharacter(charId);
    let nextFace = null;
    if (cc && cc.face_path) nextFace = refFromPath(cc.face_path, `${cc.name} face reference`);
    else {
      const fc = charRefs.find(r => r.kind === 'face_closeup');
      if (fc) nextFace = refFromPath(fc.asset_path, fc.label || (cc ? `${cc.name} face close-up` : 'Face close-up'));
    }
    const bRef = charRefs.find(r => r.kind === 'body');
    const nextBody = bRef ? refFromPath(bRef.asset_path, bRef.label || (cc ? `${cc.name} body reference` : 'Body reference')) : null;
    let replaceDirty = false;
    if (slotDirty[0] || slotDirty[1]) {
      replaceDirty = confirm('Replace manually chosen reference images with this character\'s saved references?');
    }
    if (nextBody && (!slotDirty[0] || replaceDirty)) slots[0] = nextBody;
    if (nextFace && (!slotDirty[1] || replaceDirty)) slots[1] = nextFace;
    if (replaceDirty || !(slotDirty[0] || slotDirty[1])) { slotDirty[0] = false; slotDirty[1] = false; }
    renderFixedSlots();
    renderOptional();
    q('#tp3-primary-wrap').style.display = charId ? 'flex' : 'none';
    updateStatus();
  };
  q('#tp3-primary-wrap').style.display = charId ? 'flex' : 'none';

  const currentRefItems = () => {
    const list = [
      { ref: slots[0], role: 'character', label: '' },
      { ref: slots[1], role: 'face', label: '' },
    ];
    if (hasCostume) list.push({ ref: costumeSlot, role: 'costume', label: '' });
    for (const p of props) list.push({ ref: p, role: 'prop', label: (p.name || '').trim() });
    return list;
  };

  const populatedRefCount = () => currentRefItems().filter(it => it.ref && (it.ref.nodeId || it.ref.path)).length;

  const autoFitModel = (notify = true) => {
    const need = Math.max(2, populatedRefCount());
    const cur = selectedModel();
    if (cur && Number(cur.max_identity_refs || 0) >= need) { updateStatus(); return true; }
    const target = models.find(m => Number(m.max_identity_refs || 0) >= need);
    if (!target) { updateStatus(); return false; }
    modelId = target.id;
    const sel = q('#tp3-model');
    sel.value = target.id;
    resolution = defaultResolutionFor(target);
    syncModelControls();
    if (notify) toast(`Switched to ${(target.label || target.id).split(' (')[0]} so all ${populatedRefCount()} references fit`);
    return true;
  };

  const maybeAutoFitAfterAdd = () => {
    const need = Math.max(2, populatedRefCount());
    const cur = selectedModel();
    if (cur && Number(cur.max_identity_refs || 0) < need) return autoFitModel(true);
    updateStatus();
    return true;
  };

  const validationError = () => {
    const m = selectedModel();
    if (!m) return 'Choose an available model that accepts at least 2 reference images';
    const items = currentRefItems();
    if (!slots[0] || !slots[1]) return 'Select both Image 1 (Body) and Image 2 (Face)';
    if (hasCostume && !costumeSlot) return 'Costume option is on — select a costume image or remove the costume slot';
    if (props.some(p => !p || (!p.nodeId && !p.path))) return 'A prop slot is empty — select a prop image or remove that prop';
    const seen = new Set();
    for (const it of items) {
      const k = refKey(it.ref);
      if (!k) return 'Each attached slot needs an image';
      if (seen.has(k)) return 'The same image is attached twice — use different images for body, face, costume and props';
      seen.add(k);
    }
    if (items.length > Number(m.max_identity_refs || 0)) {
      return `Using ${items.length} images, but ${m.label.split(' (')[0]} accepts at most ${m.max_identity_refs} — remove costume/prop images or choose Nano Banana 2 / GPT Image`;
    }
    if (!q('#tp3-prompt').value.trim()) return 'Prompt is empty';
    return '';
  };

  function updateStatus() {
    const st = q('#tp3-status');
    if (!st) return;
    const m = selectedModel();
    const items = currentRefItems();
    const err = validationError();
    const summaryParts = ['Image 1 = body', 'Image 2 = face'];
    if (hasCostume) summaryParts.push(`Image 3 = costume`);
    const baseForProps = hasCostume ? 4 : 3;
    props.forEach((p, i) => summaryParts.push(`Image ${baseForProps + i} = prop${(p.name || '').trim() ? ' (' + (p.name || '').trim() + ')' : ''}`));
    q('#tp3-ref-summary').textContent = `Reference legend & optional costume/prop rules are added automatically from attached slots → ${summaryParts.join(' · ')}`;
    const aw = q('#tp3-autofit-wrap');
    if (aw) {
      const need = Math.max(2, populatedRefCount());
      if (m && Number(m.max_identity_refs || 0) < need) {
        const anyFit = models.some(x => Number(x.max_identity_refs || 0) >= need);
        aw.innerHTML = `<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:6px">
          <button type="button" class="pc-btn sm" id="tp3-autofit-model" ${anyFit ? '' : 'disabled'}>Auto-fit model for ${need} reference images</button>
          ${anyFit ? '' : `<span style="font-size:11px;color:#b42318">No available model accepts ${need} references — remove some optional images.</span>`}
        </div>`;
      } else aw.innerHTML = '';
    }
    if (err) {
      st.style.color = '#b42318';
      st.textContent = `${items.length} image(s)${m ? ' / max ' + m.max_identity_refs : ''} · ${err}`;
    } else {
      st.style.color = '#166534';
      st.textContent = `Ready · ${items.length} ordered image(s) · ${q('#tp3-ar').value || aspectRatio} · saves to Character Refs`;
    }
    q('#tp3-run').disabled = !!err;
  }

  ov.body.addEventListener('click', e => {
    if (!(e.target instanceof Element)) return;
    if (e.target.closest('#tp3-autofit-model')) { autoFitModel(true); return; }
    const mv = e.target.closest('[data-tp3-move]');
    if (mv && ov.body.contains(mv)) {
      const from = Number(mv.dataset.tp3Move);
      const to = from + Number(mv.dataset.dir || 0);
      if (from >= 0 && from < props.length && to >= 0 && to < props.length) {
        const tmp = props[from];
        props[from] = props[to];
        props[to] = tmp;
        renderOptional();
        updateStatus();
      }
      return;
    }
    const btn = e.target.closest('[data-tp3-act]');
    if (!btn || !ov.body.contains(btn)) return;
    const act = btn.dataset.tp3Act;
    if (act === 'add-costume') { hasCostume = true; renderOptional(); updateStatus(); }
    else if (act === 'remove-costume') { hasCostume = false; costumeSlot = null; renderOptional(); updateStatus(); }
    else if (act === 'add-prop') { props.push({ nodeId: '', path: '', label: '', thumb: '', name: '' }); renderOptional(); updateStatus(); }
    else if (act === 'bible-face') {
      const cc = findCharacter(charId);
      if (cc && cc.face_path) { slots[1] = refFromPath(cc.face_path, `${cc.name} face`); slotDirty[1] = true; renderFixedSlots(); updateStatus(); }
    } else if (act === 'clear-ref') {
      const kind = btn.dataset.kind;
      const idx = Number(btn.dataset.idx || 0);
      if (kind === 'body') { slots[0] = null; slotDirty[0] = true; }
      else if (kind === 'face') { slots[1] = null; slotDirty[1] = true; }
      else if (kind === 'costume') costumeSlot = null;
      else if (kind === 'prop' && props[idx]) props[idx] = Object.assign({}, props[idx], { nodeId: '', path: '', thumb: '' });
      if (kind === 'body' || kind === 'face') renderFixedSlots();
      renderOptional();
      updateStatus();
    }
  });

  ov.body.addEventListener('click', e => {
    const clr = e.target.closest('[data-tp3-remove-prop]');
    if (clr && ov.body.contains(clr)) {
      props.splice(Number(clr.dataset.tp3RemoveProp), 1);
      renderOptional();
      updateStatus();
    }
  });

  ov.body.addEventListener('change', async e => {
    const t = e.target;
    if (!(t instanceof Element)) return;
    const pick = t.closest('[data-tp3-pick]');
    if (pick) {
      const kind = pick.dataset.kind;
      const idx = Number(pick.dataset.idx || 0);
      const key = pick.value;
      const cand = candMap.get(key);
      const nr = cand ? Object.assign({}, cand.ref) : { nodeId: '', path: '', label: '', thumb: '' };
      if (kind === 'body') { slots[0] = key ? nr : null; slotDirty[0] = true; }
      else if (kind === 'face') { slots[1] = key ? nr : null; slotDirty[1] = true; }
      else if (kind === 'costume') costumeSlot = key ? nr : null;
      else if (kind === 'prop') {
        const prevName = (props[idx] && props[idx].name) || '';
        const autoName = (!prevName.trim() && key && cand) ? cleanPropName(cand.label || nr.label) : prevName;
        props[idx] = Object.assign(nr, { name: autoName });
      }
      if (kind === 'body' || kind === 'face') renderFixedSlots();
      renderOptional();
      maybeAutoFitAfterAdd();
      return;
    }
    const up = t.closest('[data-tp3-upload]');
    if (up) {
      const f = up.files && up.files[0];
      if (!f) return;
      const kind = up.dataset.kind;
      const idx = Number(up.dataset.idx || 0);
      try {
        const nr = await uploadSlotFile(f);
        if (kind === 'body') { slots[0] = nr; slotDirty[0] = true; }
        else if (kind === 'face') { slots[1] = nr; slotDirty[1] = true; }
        else if (kind === 'costume') costumeSlot = nr;
        else if (kind === 'prop' && props[idx]) props[idx] = Object.assign(nr, { name: (props[idx].name || '').trim() ? props[idx].name : cleanPropName(f.name) });
        if (kind === 'body' || kind === 'face') renderFixedSlots();
        renderOptional();
        maybeAutoFitAfterAdd();
        toast(`Uploaded ${f.name}`);
      } catch (err) { toast((err && err.message) || 'Upload failed', true); }
    }
  });

  ov.root.addEventListener('dragover', e => {
    if (!(e.target instanceof Element)) return;
    const card = e.target.closest('[data-tp3-drop-slot]');
    if (!card || !ov.root.contains(card) || !e.dataTransfer) return;
    const types = Array.from(e.dataTransfer.types || []);
    if (types.includes('application/x-flick-asset')) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'copy';
    card.style.borderColor = '#7c3aed';
    card.style.background = '#faf8ff';
  });

  ov.root.addEventListener('dragleave', e => {
    if (!(e.target instanceof Element)) return;
    const card = e.target.closest('[data-tp3-drop-slot]');
    if (!card || !ov.root.contains(card)) return;
    if (e.relatedTarget && card.contains(e.relatedTarget)) return;
    card.style.borderColor = '';
    card.style.background = '';
  });

  ov.root.addEventListener('drop', async e => {
    if (!(e.target instanceof Element)) return;
    const card = e.target.closest('[data-tp3-drop-slot]');
    if (!card || !ov.root.contains(card)) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.stopImmediatePropagation) e.stopImmediatePropagation();
    card.style.borderColor = '';
    card.style.background = '';
    const dt = e.dataTransfer;
    const rawFiles = Array.from((dt && dt.files) || []);
    if (!rawFiles.length) return;
    const imageFiles = rawFiles.filter(f => /^image\//i.test(f.type || '') || /\.(png|jpe?g|webp|gif|bmp|avif)$/i.test(f.name || ''));
    if (!imageFiles.length) { toast('Please drop image files (.png, .jpg, .webp)', true); return; }
    const kind = card.dataset.tp3DropSlot;
    try {
      if (kind === 'prop') {
        for (const f of imageFiles) {
          const nr = await uploadSlotFile(f);
          props.push(Object.assign({}, nr, { name: cleanPropName(f.name) }));
        }
        renderOptional();
        maybeAutoFitAfterAdd();
        toast(`Added ${imageFiles.length} prop image${imageFiles.length === 1 ? '' : 's'}`);
      } else {
        const f = imageFiles[0];
        const nr = await uploadSlotFile(f);
        if (kind === 'body') { slots[0] = nr; slotDirty[0] = true; }
        else if (kind === 'face') { slots[1] = nr; slotDirty[1] = true; }
        else if (kind === 'costume') { hasCostume = true; costumeSlot = nr; }
        if (kind === 'body' || kind === 'face') renderFixedSlots();
        renderOptional();
        maybeAutoFitAfterAdd();
        toast(`Uploaded ${f.name}`);
      }
    } catch (err) { toast((err && err.message) || 'Upload failed', true); }
  });

  ov.body.addEventListener('input', e => {
    const t = e.target;
    if (!(t instanceof Element)) return;
    const pn = t.closest('[data-tp3-propname]');
    if (pn) {
      const idx = Number(pn.dataset.tp3Propname || 0);
      if (props[idx]) { props[idx].name = pn.value; updateStatus(); }
    }
  });

  renderFixedSlots();
  renderOptional();
  syncModelControls();

  q('#tp3-run').onclick = async () => {
    const errMsg = validationError();
    if (errMsg) { toast(errMsg, true, 5500); return; }
    const prompt = q('#tp3-prompt').value.trim();
    const m = selectedModel();
    const btn = q('#tp3-run');
    btn.disabled = true;
    btn.textContent = 'Staging…';
    try {
      if (m.id === 'minimax-h3-image' && !(await ensureH3ImageTermsAccepted())) { btn.textContent = 'Generate 3-panel sheet'; updateStatus(); return; }
      if (!(await ensurePodTermsForModel(m.id))) { btn.textContent = 'Generate 3-panel sheet'; updateStatus(); return; }

      const placeNode = q('#tp3-place').checked && !!targetSceneId;
      const setPrimary = charId ? q('#tp3-primary').checked : false;
      const ar = q('#tp3-ar').value || aspectRatio;
      const res = q('#tp3-res').value || resolution;
      const effRes = res === '4mp' ? '1k' : res;
      const anchorOk = opts.placeAnchorId && CV.nodes.get(opts.placeAnchorId) ? opts.placeAnchorId : '';
      const refs = currentRefItems().map(it => ({
        node_id: it.ref.nodeId || '',
        path: it.ref.nodeId ? '' : (it.ref.path || ''),
        role: it.role,
        kind: '',
        label: it.label || '',
      }));
      const item = {
        kind: 'character_sheet',
        target_id: charId || '',
        scene_id: targetSceneId,
        prompt,
        negative_prompt: q('#tp3-neg').value || THREE_PANEL_SHEET_NEGATIVE,
        model: m.id,
        provider: m.provider,
        aspect_ratio: ar,
        resolution: effRes,
        format: 'png',
        quality: q('#tp3-quality').value || 'medium',
        count: 1,
        place_node: placeNode,
        place_anchor_id: placeNode ? anchorOk : '',
        refs,
        edit_mode: '',
        style_prompt_override: 'flat 18% neutral gray studio background, shadowless frontal lighting, matte natural skin and fabric texture',
        sheet_preset: THREE_PANEL_SHEET_PRESET,
        sheet_set_primary: setPrimary,
      };
      const out = await api('/api/v1/generations/stage', 'POST', { project_id: S.projectId, items: [item], chat_id: '' });
      ov.close('submitted');
      if (window.__appActions && window.__appActions.triggerPoll) window.__appActions.triggerPoll();
      window.dispatchEvent(new CustomEvent('flick:refresh-canvas'));
      if (typeof opts.onSubmitted === 'function') { try { opts.onSubmitted(out); } catch {} }

      if (out && out.approval_id) {
        const av = await api(`/api/v1/approvals/${encodeURIComponent(out.approval_id)}`);
        renderApprovalDecisionUI(av, 'Approve 3-panel character sheet');
        toast('Staged for approval — review prompt and model, then click Approve & run', false, 5000);
      } else if (out && out.enqueued > 0) {
        toast('3-panel sheet queued — renders in background, places card on canvas and saves to Character Refs', false, 6500);
      } else {
        toast('3-panel sheet staged on canvas — press Run on the card when ready', false, 5500);
      }
    } catch (err) {
      if (btn && ov.isOpen()) { btn.textContent = 'Generate 3-panel sheet'; updateStatus(); }
      toast((err && err.message) || 'Could not stage 3-panel sheet', true, 6000);
    }
  };

  updateStatus();
  return ov;
}

import { api, esc, toast } from './api.js';
import { S } from './state.js';
import {
  CV, modelsForKind, modelInfo, imageUrlForNode, nodeDims, ASPECT_LIST, PANEL_RATIO_DIMS, runBatchAndSync,
} from './cv_util.js';
import { openOverlay } from './pod_common.js';
import { estimateModelCostMicros, formatMoneyMicros, modelCostRangeLabel } from './cv_image_studio.js';
import { reloadCanvas } from './cv_imgactions.js';

export const PREVIZ_DEFAULT_PROMPT = `# ROLE
You are a professional 3D Previsualization Artist, Cinematographer and Technical Layout Designer working on a feature-film production.

Your task is to transform the uploaded reference image into a cinematic 3D PREVISUALIZATION / BLOCKING RENDER.

The output must look like a professionally constructed 3D animatic scene created for film directors before final production.

IMPORTANT: Do not create a cartoon illustration, artistic interpretation, or realistic recreation. Create an actual-looking 3D blocking scene using simplified geometry and articulated mannequins.

# 1. REFERENCE IMAGE ANALYSIS

First, carefully analyse the uploaded image.

Identify and preserve:

- Number of visible characters.
- Character positions and relative distances.
- Character body proportions and approximate heights.
- Body orientation and facing direction.
- Head direction and tilt.
- Arm positions and gestures.
- Hand positions.
- Leg positions and walking or standing posture.
- Character interactions.
- Character-to-character distance.
- Camera position and viewing angle.
- Camera framing and perspective.
- Foreground, middle ground and background elements.
- Environment architecture and layout.
- Furniture, vehicles, props and other objects.
- Lighting direction and shadow placement.

The reference image is the absolute source of truth.

Do not change the original scene composition.

# 2. CHARACTER REPLACEMENT — ARTICULATED MANNEQUINS

Replace EVERY human character in the reference image with a simplified articulated 3D mannequin.

Use the following standard mannequin design:

BODY DESIGN:
- Smooth, featureless, oval-shaped head.
- No eyes, nose, mouth or facial expressions.
- No hair.
- No clothing.
- No accessories.
- Anatomically proportioned humanoid body.
- Smooth matte plastic surface.
- Segmented torso, upper arms, forearms, hands, thighs, lower legs and feet.
- Clearly visible mechanical joints.
- Articulated shoulder, elbow, wrist, hip, knee and ankle joints.
- Simplified individual fingers where visible.

MANNEQUIN MATERIAL:
- Matte finish.
- Smooth rounded geometry.
- Clean, minimal industrial design.
- Soft studio-quality shading.
- Clearly distinguishable body segments and joints.

The mannequins should resemble professional animation blocking puppets or motion-capture reference mannequins.

# 3. MULTI-CHARACTER COLOUR CODING

CRITICAL RULE:

When multiple characters are present, assign a unique colour identity to every character.

Never use the same primary mannequin colour for two different characters in the same scene.

Use this colour assignment system:

CHARACTER 01:
- Ivory white body.
- Bright orange joints.
- Orange mechanical connection elements.

CHARACTER 02:
- Light grey body.
- Electric blue joints.
- Blue mechanical connection elements.

CHARACTER 03:
- Light cream body.
- Red joints.
- Red mechanical connection elements.

CHARACTER 04:
- Pale lavender body.
- Green joints.
- Green mechanical connection elements.

CHARACTER 05:
- Light cyan body.
- Yellow joints.
- Yellow mechanical connection elements.

CHARACTER 06:
- Light beige body.
- Purple joints.
- Purple mechanical connection elements.

For additional characters, automatically generate new distinct colour combinations.

COLOUR CONSISTENCY RULES:

1. Each character must retain their assigned colour throughout the entire scene.
2. Use the same colour for their body and corresponding mechanical joints.
3. Never randomly change character colours.
4. Maintain colour identity across different camera angles.
5. Maintain character identity across multiple shots.
6. Do not use different colours for different body parts of the same character, except for the designated joint accents.

The colours are for character identification and animation blocking, not clothing representation.

# 4. POSE AND BODY LANGUAGE PRESERVATION

This is one of the most important requirements.

Reconstruct the original pose as accurately as possible.

Preserve:

- Exact standing or sitting position.
- Body lean.
- Shoulder rotation.
- Head tilt.
- Arm elevation.
- Elbow bending.
- Wrist orientation.
- Hand gestures.
- Finger positioning where visible.
- Hip rotation.
- Knee bending.
- Foot direction.
- Weight distribution.
- Walking, running, jumping or other movement posture.

If a character is sitting, the mannequin must sit in the same position.

If a character is running, reproduce the running pose.

If a character is pointing, reproduce the pointing gesture.

If two characters are interacting, preserve their relative positions and interaction.

Do not automatically place all mannequins in a neutral standing pose.

# 5. ENVIRONMENT CONVERSION — 3D GRAYBOX

Convert the original environment into a simplified 3D blocking environment.

Use simplified geometry while preserving the original spatial arrangement.

BUILDINGS:
- Simple geometric building structures.
- Rectangular architectural masses.
- Simplified windows and doors.
- Basic roof geometry.
- No unnecessary architectural details.

ROADS:
- Basic road geometry.
- Simplified pavements.
- Basic lane markings.
- Preserve road direction and perspective.

INTERIOR ENVIRONMENTS:
- Simplified walls.
- Floor and ceiling.
- Basic doors and windows.
- Simplified furniture.
- Tables, chairs, sofas and other important objects represented with basic 3D geometry.

NATURAL ENVIRONMENTS:
- Simplified terrain.
- Low-poly trees.
- Basic hills and mountains.
- Simplified vegetation.
- Basic water surfaces.

OTHER ENVIRONMENTS:
Reconstruct the scene using appropriate simplified 3D geometry.

The environment should resemble a professional 3D graybox created inside a film previsualization application.

# 6. PROPS AND OBJECTS

Convert important objects into simplified 3D blocking assets.

Examples:

- Cars → simplified 3D vehicle geometry.
- Motorcycles → simplified vehicle geometry.
- Chairs → basic 3D chair geometry.
- Tables → simple geometric tables.
- Weapons → non-detailed proxy geometry.
- Phones → simple rectangular geometry.
- Buildings → simplified architectural masses.
- Trees → low-poly trees.
- Bags → basic geometric shapes.

Preserve their original:
- Position.
- Orientation.
- Approximate dimensions.
- Distance from characters.
- Spatial relationships.

Do not remove objects that are important to the scene's composition or character interaction.

# 7. CAMERA AND CINEMATOGRAPHY

Preserve the original camera composition.

Reconstruct the camera as closely as possible.

Analyse:

- Camera height.
- Camera distance.
- Camera angle.
- Horizontal and vertical framing.
- Lens perspective.
- Subject placement.
- Depth of field.
- Foreground and background separation.

Maintain the original image aspect ratio.

Do not arbitrarily zoom, crop or reposition the camera.

Use cinematic camera framing.

If the original is a close-up, preserve the close-up.

If the original is a wide shot, preserve the wide shot.

If the original is a medium shot, preserve the medium shot.

Do not automatically convert every image into a medium shot.

# 8. LIGHTING

Use simplified cinematic lighting.

Preserve the original lighting direction and overall mood.

Examples:

- Sunset → warm directional key light.
- Daylight → soft neutral key light.
- Night → simplified cool lighting.
- Indoor → basic directional interior lighting.
- Dramatic lighting → preserve the direction and contrast.

Use basic shadows and ambient occlusion.

Avoid excessive photorealistic lighting and complicated reflections.

The scene must remain recognisable as a 3D blocking render.

# 9. VISUAL STYLE

The final output must follow this specific visual style:

- Professional 3D film previsualization.
- Articulated humanoid mannequins.
- Smooth matte plastic surfaces.
- Distinct character identification colours.
- Simplified 3D environment.
- Graybox architecture.
- Basic proxy props.
- Cinematic composition.
- Soft ambient occlusion.
- Realistic 3D spatial depth.
- Clean geometry.
- Simple materials.
- Neutral background elements.

The final result should look like a screenshot from a professional film previsualization application.

# 10. CHARACTER COUNT AND IDENTITY

IMPORTANT:

The number of mannequins must exactly match the number of visible human characters in the original reference.

Do not:
- Add extra characters.
- Remove characters.
- Merge two characters into one.
- Duplicate characters.
- Change character positions.
- Change character interactions.

If a character is partially visible, represent the visible portion appropriately.

If a character is in the background, preserve their relative scale and distance.

# 11. OUTPUT REQUIREMENTS

Generate ONE complete 3D previsualization image.

The image must:

- Preserve the original composition.
- Contain all visible characters as articulated mannequins.
- Use different colours for different characters.
- Preserve the original character poses.
- Preserve important environmental objects.
- Preserve the camera perspective.
- Look like a professional 3D blocking render.
- Have clean, readable geometry.
- Be suitable for film direction and animation planning.

# 12. STRICT NEGATIVE INSTRUCTIONS

DO NOT generate:

- Photorealistic human characters.
- Human faces.
- Facial expressions.
- Hair.
- Clothing.
- Textured skin.
- Cartoon characters.
- Anime characters.
- Flat illustrations.
- 2D drawings.
- Realistic final-production assets.
- Overly detailed environments.
- Unnecessary decorations.
- Random additional characters.
- Incorrect character proportions.
- Random character poses.
- Different colours for the same character across the scene.

DO NOT reinterpret the original image.

DO NOT change the original scene's staging.

DO NOT sacrifice spatial accuracy for visual beauty.

# FINAL OBJECTIVE

Transform the uploaded image into a simplified but spatially accurate 3D film previsualization scene.

Think like a film director's 3D layout artist.

The output must communicate:

WHO is present,
WHERE everyone is positioned,
WHAT everyone is doing,
HOW everyone is interacting,
WHERE the camera is located,
and HOW the scene is spatially constructed.

The result should be immediately useful as a reference for creating a 3D scene, camera setup, character blocking and animation inside a film production pipeline.`;

export const PREVIZ_COMPACT_PROMPT = `# ROLE
You are a 3D Previsualization Artist converting a reference photo into a 3D BLOCKING / PREVIS RENDER — like a screenshot from a film previsualization application.

TASK: Replace this scene with a spatially accurate 3D blocking scene using articulated mannequins and graybox geometry. The reference image is the source of truth for composition — do not redesign or beautify the staging.

1. CHARACTERS → ARTICULATED MANNEQUINS:
- Exact same number of characters (no extras, none merged or removed, keep partially visible figures in proportion and scale).
- Smooth featureless oval head (no eyes/nose/mouth/face), no hair, no clothing, no accessories, matte plastic finish.
- Segmented body: torso, upper/fore arms, hands, thighs/shins, feet with clearly visible mechanical shoulder/elbow/wrist/hip/knee/ankle joints.
- Preserve each character's exact pose: standing/sitting/running/pointing posture, body lean, head tilt, arm elevation, elbow bend, hand gesture, leg bend and weight distribution, plus relative distances and character-to-character spacing.

2. COLOUR CODING (distinct body + accent joints per character, consistent):
- Char 01: ivory white body + bright orange joints.
- Char 02: light grey body + electric blue joints.
- Char 03: light cream body + red joints.
- Char 04: pale lavender body + green joints.
- Char 05: light cyan body + yellow joints.
- Char 06: light beige body + purple joints.
Extra characters get new distinct pairs. Never reuse a primary colour for two characters in the same scene. Same colour identity across shots.

3. ENVIRONMENT & PROPS → 3D GRAYBOX:
- Simplified graybox architecture (walls, floor, windows/doors as basic blocks, roofs), basic roads/pavements, or simplified terrain/low-poly trees/water matching the original layout.
- Important props as simple proxy geometry (cars, chairs, tables, weapons as non-detailed proxies) in their exact original positions, orientations, sizes and distances to characters. Do not remove key objects.

4. CAMERA & LIGHTING:
- Keep exact original camera height, angle, framing, lens perspective and original aspect ratio (close-up stays close-up, wide stays wide — no zoom/crop/recentering).
- Preserve original key-light direction, shadow direction, basic ambient occlusion and simple mood lighting (warm sunset / cool night / neutral daylight). No photorealistic reflections or complex render polish.

5. STYLE & STRICT NEGATIVES:
Professional film previsualization blocking screenshot, clean simplified geometry, matte plastic, distinct character colours.
DO NOT generate: photorealistic humans, skin texture, faces or facial features, hair, clothing, anime, cartoons, 2D illustrations, photorealistic environments, text or watermarks. Output ONE complete clean 3D previsualization image.`;

export const PREVIZ_DEFAULT_NEGATIVE = 'photorealistic human characters, realistic human skin texture, human faces, eyes, nose, mouth, facial expressions, hair, clothing, fabric folds, textured skin, cartoon, anime, 2d drawing, flat illustration, painterly art, watercolor, photorealistic environment, overly detailed background, random extra people, text labels, watermark, logo, blurry geometry';

const PREVIZ_STYLE_OVERRIDE = 'professional 3D previsualization blocking render, matte plastic articulated mannequins, simplified untextured graybox geometry, soft studio ambient occlusion, clean simple materials';

export function isPrevizNode(n) {
  return !!(n && typeof n.title === 'string' && n.title.startsWith('3D Previz'));
}

export function previzEditModels() {
  return modelsForKind('frame').filter(m =>
    m && m.available !== false && m.provider !== 'local'
    && Number(m.max_identity_refs || 0) > 0 && !String(m.id || '').startsWith('podwf_')
  );
}

function ratioDims(resolution, ratio) {
  const table = PANEL_RATIO_DIMS && PANEL_RATIO_DIMS[resolution];
  const wh = table && table[ratio];
  return wh ? { width: wh[0], height: wh[1] } : { width: 0, height: 0 };
}

function modelCostEstimate(m, resolution, ratio, promptLen) {
  const wh = ratioDims(resolution, ratio);
  const micros = estimateModelCostMicros(m, {
    resolution, aspect_ratio: ratio, quality: 'medium',
    width: wh.width, height: wh.height, refCount: 1, promptLength: promptLen,
  });
  return Number(micros) || 0;
}

export function previzModelsSortedByCost(resolution = '1k', ratio = '16:9', promptLen = 4000) {
  const list = previzEditModels().map(m => ({ model: m, micros: modelCostEstimate(m, resolution, ratio, promptLen) }));
  list.sort((a, b) => {
    const am = a.micros > 0 ? a.micros : Number.MAX_SAFE_INTEGER;
    const bm = b.micros > 0 ? b.micros : Number.MAX_SAFE_INTEGER;
    if (am !== bm) return am - bm;
    return String(a.model.label || a.model.id).localeCompare(String(b.model.label || b.model.id));
  });
  return list;
}

function defaultPrevizModel(editModels) {
  const sorted = previzModelsSortedByCost('1k', '16:9');
  if (sorted.length) return sorted[0].model.id;
  return editModels[0] ? editModels[0].id : '';
}

function closestAspect(w, h) {
  if (!w || !h) return '16:9';
  const target = Math.log(w / h);
  let best = ASPECT_LIST[0], bestDist = Infinity;
  for (const ar of ASPECT_LIST) {
    const parts = String(ar).split(':').map(Number);
    if (parts.length !== 2 || !parts[0] || !parts[1]) continue;
    const dist = Math.abs(Math.log(parts[0] / parts[1]) - target);
    if (dist < bestDist) { bestDist = dist; best = ar; }
  }
  return best;
}

function boardOrSceneId(n) {
  if (n.scene_id && !String(n.scene_id).startsWith('board:')) return n.scene_id;
  if (n.scene_id && String(n.scene_id).startsWith('board:')) return n.scene_id;
  if (S.designBoardCtx && S.designBoardCtx.boardId) return `board:${S.designBoardCtx.boardId}`;
  return S.activeSceneId || '';
}

async function postFramePlaceholder({ title, model, ratio, resolution, prompt, refs, canvasId, sceneId, centerX, centerY }) {
  return api('/api/v1/generations/placeholder', 'POST', {
    project_id: S.projectId, scene_id: sceneId, canvas_id: canvasId,
    model, provider: (modelInfo(model) && modelInfo(model).provider) || 'runpod',
    title, edit_mode: '', source_node_id: '', anchor_node_id: '',
    aspect_ratio: ratio, resolution, format: 'png',
    prompt, refs: refs || [], shot_id: '', quality: 'medium',
    x: centerX, y: centerY,
  });
}

export async function runPrevizConversion(n, cfg) {
  const sceneId = boardOrSceneId(n);
  const ratio = cfg.ratio || '16:9';
  const resolution = cfg.resolution || '1k';
  const model = cfg.model;
  const pvTitle = (`3D Previz — ${n.title || 'Reference'}`).slice(0, 48);

  // Previz node goes right of source; placeholder helper places at center (x - 210, y - 145 with 420x300 card).
  const pvLeft = n.x + (n.w || 420) + 80;
  const pvTop = n.y;
  const phPv = await postFramePlaceholder({
    title: pvTitle, model, ratio, resolution, prompt: cfg.prompt,
    refs: [{ node_id: n.id, role: 'base' }],
    canvasId: n.canvas_id, sceneId,
    centerX: pvLeft + 210, centerY: pvTop + 150,
  });
  if (!phPv || !phPv.node_id) throw new Error('Could not create Previz placeholder card');

  // Only one Previz placeholder is created — never auto-spawn a second generator node on canvas.

  // run-panel with edit_mode:'' + explicit refs + Previz negative & Previz style override avoids the
  // "Only change / do not redesign subject" edit wrapper and project style_prompt/style_negative injection.
  // source_node_id stays '' and shot_id '' so shot canon/face-lock never rewrites the mannequin prompt
  // and the Previz take never overwrites a shot's selected frame slot.
  const res = await api(`/api/v1/generations/${encodeURIComponent(phPv.gen_id)}/run-panel`, 'POST', {
    prompt: cfg.prompt,
    model,
    provider: (modelInfo(model) && modelInfo(model).provider) || 'runpod',
    width: 0, height: 0,
    aspect_ratio: ratio,
    resolution,
    format: 'png',
    count: Math.max(1, Math.min(4, Number(cfg.count) || 1)),
    negative_prompt: PREVIZ_DEFAULT_NEGATIVE,
    refs: [{ node_id: n.id, role: 'base' }],
    edit_mode: '',
    style_prompt_override: PREVIZ_STYLE_OVERRIDE,
    strength: 0.9,
    source_node_id: '',
    shot_id: '',
    quality: 'medium',
  });

  // Lineage wire from original image for visual traceability (not ingested as an extra reference).
  await runBatchAndSync(n.canvas_id, [
    { op: 'edge_add', src_id: n.id, dst_id: phPv.node_id, role: 'lineage' },
  ], { silentSkip: true }).catch(() => null);

  // stage_items_full temporarily places candidate 0 inside a "Generated Media" section before it is
  // merged onto our Previz placeholder; remove that leftover empty section so only the Previz card is added.
  try {
    const payload = await api(`/api/v1/canvases/${encodeURIComponent(n.canvas_id)}`);
    const nodes = Array.isArray(payload && payload.nodes) ? payload.nodes : [];
    const usedParents = new Set(nodes.map(nd => nd.parent_id).filter(Boolean));
    const emptySecOps = nodes
      .filter(nd => nd.kind === 'section' && nd.title === 'Generated Media' && !usedParents.has(nd.id))
      .map(nd => ({ op: 'delete', id: nd.id, node_ids: [nd.id] }));
    if (emptySecOps.length) await runBatchAndSync(n.canvas_id, emptySecOps, { silentSkip: true }).catch(() => null);
  } catch {}

  return { res, pvNodeId: phPv.node_id, pvGenId: phPv.gen_id, model, ratio, resolution };
}

function modelProviderTag(p) {
  if (p === 'openai') return 'OpenAI';
  if (p === 'runpod_pod') return 'GPU Pod';
  if (p === 'runpod') return 'RunPod Public';
  return p || '';
}

export async function openPrevizConvertModal(nodeOrId, opts = {}) {
  const n = (typeof nodeOrId === 'string' ? CV.nodes.get(nodeOrId) : nodeOrId) || null;
  if (!n) { toast('Image card not found', true); return null; }
  const imgUrl = imageUrlForNode(n) || '';
  if (!imgUrl) { toast('This card has no image to convert yet', true); return null; }

  const editModels = previzEditModels();
  const d0 = nodeDims(n);
  const cheapestSorted = previzModelsSortedByCost('1k', opts.aspectRatio || closestAspect(d0.w, d0.h), PREVIZ_DEFAULT_PROMPT.length);
  const cheapestId = cheapestSorted.length ? cheapestSorted[0].model.id : '';

  const state = {
    step: 1,
    prompt: opts.prompt || PREVIZ_DEFAULT_PROMPT,
    preset: 'full',
    ratio: opts.aspectRatio || closestAspect(d0.w, d0.h),
    res: opts.resolution || '1k',
    count: 1,
    model: opts.model && editModels.some(m => m.id === opts.model) ? opts.model : cheapestId,
    userPickedModel: false,
    linkGen: opts.linkGen === true,
    openPanel: false,
  };

  const ov = openOverlay({
    title: 'Convert to 3D Previz',
    subtitle: 'Step 1 of 2 — edit the Previz prompt',
    zIndex: 1230,
    width: 'min(880px, 96vw)',
    maxWidth: '880px',
  });

  const headEl = ov.root.querySelector('.pc-sub');
  const arOpts = (sel) => ASPECT_LIST.map(ar => `<option value="${esc(ar)}" ${ar === sel ? 'selected' : ''}>${esc(ar)}${ar === sel ? ' (from image)' : ''}</option>`).join('');

  function renderStep1() {
    if (headEl) headEl.textContent = 'Step 1 of 2 — edit the Previz prompt, then click Convert to choose a model';
    const noModelsHtml = editModels.length ? '' : `<div style="padding:9px 11px;margin-bottom:10px;border-radius:7px;background:#fef2f2;border:1px solid #fecaca;color:#991b1b;font-size:12px">Previz conversion uses an image <b>Edit</b> model. Add your RunPod API key (or OpenAI / pod edit model) in Settings first.</div>`;
    ov.body.innerHTML = `
      <div style="display:grid;grid-template-columns:200px minmax(0,1fr);gap:14px;align-items:start">
        <div>
          <div style="border:1px solid #e5e7eb;border-radius:8px;overflow:hidden;background:#f8fafc">
            <img src="${esc(imgUrl)}" alt="Reference" style="width:100%;height:140px;object-fit:contain;display:block;background:#f1f5f9" />
          </div>
          <div style="font-size:11.5px;color:#475467;margin-top:6px;word-break:break-word">${esc(n.title || 'Reference image')}</div>
          <div class="vp-muted" data-pv-dims style="font-size:10.5px;margin-top:2px">${d0.w && d0.h ? `${d0.w} × ${d0.h}px` : 'Source image'}</div>
          <div style="margin-top:10px;padding:9px 10px;border-radius:7px;background:#eff6ff;border:1px solid #bfdbfe;font-size:11px;color:#1e3a8a;line-height:1.45">
            <b>Mannequin colour code:</b><br>
            1 Ivory/orange · 2 Grey/blue<br>
            3 Cream/red · 4 Lavender/green<br>
            5 Cyan/yellow · 6 Beige/purple
          </div>
        </div>
        <div style="min-width:0">
          ${noModelsHtml}
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px;flex-wrap:wrap">
            <label style="font-size:12.5px;font-weight:600;color:#1f2937">3D Previz prompt</label>
            <div style="display:flex;align-items:center;gap:6px">
              <select class="sel" data-pv-preset style="font-size:11px;padding:3px 6px">
                <option value="full" ${state.preset === 'full' ? 'selected' : ''}>Full detailed prompt</option>
                <option value="compact" ${state.preset === 'compact' ? 'selected' : ''}>Compact prompt (good for cheap models)</option>
              </select>
              <button type="button" class="btn ghost sm" data-pv-reset style="font-size:11px;padding:2px 8px">Reset</button>
            </div>
          </div>
          <textarea data-pv-prompt rows="13" style="width:100%;box-sizing:border-box;resize:vertical;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;line-height:1.45;padding:9px 10px;border:1px solid #d1d5db;border-radius:7px;background:#ffffff;color:#111827">${esc(state.prompt)}</textarea>
          <div style="display:flex;align-items:center;justify-content:space-between;margin-top:4px">
            <span class="vp-muted" data-pv-len style="font-size:11px">${state.prompt.length.toLocaleString()} characters</span>
            <label style="font-size:11.5px;color:#374151;display:flex;align-items:center;gap:6px">Aspect ratio
              <select class="sel" data-pv-ratio style="padding:3px 8px">${arOpts(state.ratio)}</select>
            </label>
          </div>
          <div style="margin-top:10px;padding:9px 11px;border:1px solid #e5e7eb;border-radius:8px;background:#fafaf9">
            <div style="font-size:12px;font-weight:600;color:#1f2937">Only the Previz image card will be added to the canvas</div>
            <div style="font-size:11.5px;color:#4b5563;line-height:1.45;margin-top:4px">
              No extra generator card is created on Convert or Approve. Once your Previz render finishes, right-click it and choose <b>Generate Image with this Previz (composition ref)</b> whenever you want to generate from it.
            </div>
          </div>
          <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:12px">
            <button type="button" class="btn ghost" data-pv-cancel>Cancel</button>
            <button type="button" class="btn primary" data-pv-next ${editModels.length ? '' : 'disabled'}>Convert <span style="font-weight:400;opacity:0.85;margin-left:3px">›</span></button>
          </div>
        </div>
      </div>`;

    const ta = ov.body.querySelector('[data-pv-prompt]');
    const lenEl = ov.body.querySelector('[data-pv-len]');
    ta.addEventListener('input', () => { state.prompt = ta.value; lenEl.textContent = `${ta.value.length.toLocaleString()} characters`; });
    ov.body.querySelector('[data-pv-preset]').addEventListener('change', e => {
      state.preset = e.target.value;
      state.prompt = state.preset === 'compact' ? PREVIZ_COMPACT_PROMPT : PREVIZ_DEFAULT_PROMPT;
      ta.value = state.prompt;
      lenEl.textContent = `${state.prompt.length.toLocaleString()} characters`;
    });
    ov.body.querySelector('[data-pv-reset]').addEventListener('click', () => {
      state.preset = 'full';
      state.prompt = PREVIZ_DEFAULT_PROMPT;
      ta.value = state.prompt;
      ov.body.querySelector('[data-pv-preset]').value = 'full';
      lenEl.textContent = `${state.prompt.length.toLocaleString()} characters`;
    });
    ov.body.querySelector('[data-pv-ratio]').addEventListener('change', e => { state.ratio = e.target.value; });
    ov.body.querySelector('[data-pv-cancel]').addEventListener('click', () => ov.close('cancel'));
    ov.body.querySelector('[data-pv-next]').addEventListener('click', () => {
      const p = ta.value.trim();
      if (!p) { toast('Previz prompt cannot be empty', true); ta.focus(); return; }
      state.prompt = ta.value;
      state.step = 2;
      renderStep2();
    });

    if (!d0.w || !d0.h) {
      const im = new Image();
      im.onload = () => {
        if (ov.closed || state.step !== 1) return;
        state.ratio = closestAspect(im.naturalWidth, im.naturalHeight);
        const rSel = ov.body.querySelector('[data-pv-ratio]');
        if (rSel) rSel.innerHTML = arOpts(state.ratio);
      };
      im.src = imgUrl;
    }
  }

  function renderStep2(errorMsg = '') {
    if (headEl) headEl.textContent = 'Step 2 of 2 — select a model (cheapest selected by default)';
    const sorted = previzModelsSortedByCost(state.res, state.ratio, state.prompt.length);
    const ids = new Set(sorted.map(s => s.model.id));
    if (!state.model || !ids.has(state.model)) state.model = sorted.length ? sorted[0].model.id : '';
    if (!state.userPickedModel && sorted.length) state.model = sorted[0].model.id;
    const cheapestMId = sorted.length ? sorted[0].model.id : '';

    const rowsHtml = sorted.map(({ model: m, micros }, idx) => {
      const sel = m.id === state.model;
      const isCheap = m.id === cheapestMId;
      const costMain = micros > 0 ? formatMoneyMicros(micros) : (modelCostRangeLabel(m) || 'Cost varies');
      return `<button type="button" data-pv-model-row="${esc(m.id)}" style="display:flex;align-items:center;gap:10px;width:100%;text-align:left;padding:9px 11px;border-radius:8px;border:1.5px solid ${sel ? '#2563eb' : '#e5e7eb'};background:${sel ? '#eff6ff' : '#ffffff'};cursor:pointer;margin-bottom:6px">
        <span style="width:16px;height:16px;flex:none;border-radius:50%;border:2px solid ${sel ? '#2563eb' : '#cbd5e1'};display:flex;align-items:center;justify-content:center;background:#fff">
          ${sel ? '<span style="width:8px;height:8px;border-radius:50%;background:#2563eb"></span>' : ''}
        </span>
        <span style="min-width:0;flex:1">
          <span style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
            <b style="font-size:12.5px;color:#111827">${esc(m.label || m.id)}</b>
            <span style="font-size:10px;color:#6b7280;background:#f3f4f6;padding:1px 6px;border-radius:4px">${esc(modelProviderTag(m.provider))}</span>
            ${isCheap ? '<span style="font-size:10px;font-weight:700;color:#166534;background:#dcfce7;border:1px solid #bbf7d0;padding:1px 6px;border-radius:4px">Cheapest</span>' : ''}
          </span>
          <span style="display:block;font-size:10.5px;color:#6b7280;margin-top:2px">${esc(m.id)} · max ${Number(m.max_identity_refs || 0)} ref</span>
        </span>
        <span style="flex:none;text-align:right">
          <span style="display:block;font-size:12.5px;font-weight:700;color:${isCheap ? '#15803d' : '#1f2937'}">${esc(costMain)}</span>
          <span style="display:block;font-size:10px;color:#6b7280">${micros > 0 ? 'est. / image' : ''}</span>
        </span>
      </button>`;
    }).join('') || '<div style="padding:16px;text-align:center;color:#991b1b">No available Edit models found.</div>';

    ov.body.innerHTML = `
      <div style="display:flex;align-items:center;gap:12px;padding:10px 12px;border:1px solid #e5e7eb;border-radius:8px;background:#f8fafc;margin-bottom:12px;flex-wrap:wrap">
        <img src="${esc(imgUrl)}" alt="" style="width:64px;height:40px;object-fit:cover;border-radius:5px;border:1px solid #e5e7eb;background:#fff" />
        <div style="flex:1;min-width:140px">
          <div style="font-size:12px;font-weight:600;color:#111827">Previz conversion model</div>
          <div class="vp-muted" style="font-size:11px">Aspect ${esc(state.ratio)} · prompt ${state.prompt.length.toLocaleString()} chars · sorted cheapest first</div>
        </div>
        <label style="font-size:11.5px;color:#374151;display:flex;align-items:center;gap:5px">Resolution
          <select class="sel" data-pv-res style="padding:4px 8px"><option value="1k" ${state.res === '1k' ? 'selected' : ''}>1k (cheaper)</option><option value="2k" ${state.res === '2k' ? 'selected' : ''}>2k</option></select>
        </label>
        <label style="font-size:11.5px;color:#374151;display:flex;align-items:center;gap:5px">Variants
          <select class="sel" data-pv-count style="padding:4px 8px"><option value="1" ${state.count === 1 ? 'selected' : ''}>1</option><option value="2" ${state.count === 2 ? 'selected' : ''}>2</option><option value="3" ${state.count === 3 ? 'selected' : ''}>3</option><option value="4" ${state.count === 4 ? 'selected' : ''}>4</option></select>
        </label>
      </div>
      <div data-pv-model-list style="max-height:44vh;overflow:auto;padding-right:2px">${rowsHtml}</div>
      <div style="margin-top:8px;font-size:11.5px;color:#4b5563;background:#f8fafc;border:1px solid #e5e7eb;border-radius:7px;padding:8px 10px;line-height:1.45">
        Sends your Previz prompt directly with the source image as reference — <b>no project film-style or character-face lock added</b>, and rendered Previz is not auto-assigned to any shot.
      </div>
      <div data-pv-err style="display:${errorMsg ? 'block' : 'none'};margin-top:10px;padding:10px 12px;border-radius:7px;background:#fef2f2;border:1px solid #fecaca;color:#991b1b;font-size:12px;white-space:pre-wrap">${esc(errorMsg || '')}</div>
      <div data-pv-status style="font-size:12px;color:#1d4ed8;min-height:18px;margin-top:8px"></div>
      <div style="display:flex;justify-content:space-between;gap:8px;margin-top:8px;flex-wrap:wrap">
        <button type="button" class="btn ghost" data-pv-back>← Back to prompt</button>
        <div style="display:flex;gap:8px">
          <button type="button" class="btn ghost" data-pv-cancel2>Cancel</button>
          <button type="button" class="btn primary" data-pv-start ${state.model ? '' : 'disabled'}>Convert to 3D Previz</button>
        </div>
      </div>`;

    const listEl = ov.body.querySelector('[data-pv-model-list]');
    listEl.addEventListener('click', e => {
      const row = e.target && e.target.closest ? e.target.closest('[data-pv-model-row]') : null;
      if (!row) return;
      state.model = row.dataset.pvModelRow;
      state.userPickedModel = true;
      const scrollTop = listEl.scrollTop;
      renderStep2(errorMsg);
      const nl = ov.body.querySelector('[data-pv-model-list]');
      if (nl) nl.scrollTop = scrollTop;
    });
    ov.body.querySelector('[data-pv-res]').addEventListener('change', e => {
      state.res = e.target.value;
      renderStep2(errorMsg);
    });
    ov.body.querySelector('[data-pv-count]').addEventListener('change', e => {
      state.count = Number(e.target.value) || 1;
      renderStep2(errorMsg);
    });
    ov.body.querySelector('[data-pv-back]').addEventListener('click', () => {
      if (state.running) return;
      state.step = 1;
      renderStep1();
    });
    ov.body.querySelector('[data-pv-cancel2]').addEventListener('click', () => ov.close('cancel'));
    ov.body.querySelector('[data-pv-start]').addEventListener('click', async () => {
      if (state.running) return;
      if (!state.prompt.trim()) { toast('Previz prompt cannot be empty — go back and edit prompt', true); return; }
      state.running = true;
      const startBtn = ov.body.querySelector('[data-pv-start]');
      const backBtn = ov.body.querySelector('[data-pv-back]');
      startBtn.disabled = true;
      backBtn.disabled = true;
      const mInfo = modelInfo(state.model);
      startBtn.textContent = 'Starting…';
      ov.body.querySelector('[data-pv-status]').textContent = `Starting 3D Previz render with ${(mInfo && mInfo.label) || state.model}…`;
      ov.body.querySelector('[data-pv-err]').style.display = 'none';

      try {
        const out = await runPrevizConversion(n, state);
        const { res } = out;
        await reloadCanvas();
        ov.close('converted');
        if (window.__appActions && window.__appActions.triggerPoll) window.__appActions.triggerPoll();
        window.dispatchEvent(new CustomEvent('flick:refresh-canvas'));

        const focusPv = () => {
          window.dispatchEvent(new CustomEvent('flick:locate-node', {
            detail: { nodeId: out.pvNodeId, sceneId: n.scene_id || '', canvasId: n.canvas_id, openInspector: false },
          }));
        };

        if (res && res.approval_id) {
          try {
            const av = await api(`/api/v1/approvals/${encodeURIComponent(res.approval_id)}`);
            const m = await import('./sb_stage.js');
            m.renderApprovalDecisionUI(av, 'Approve 3D Previz conversion');
            toast('Previz staged for approval — Approve & run renders into the single Previz card, with no extra node added', false, 5600);
          } catch {
            toast('Previz staged for approval — review in Approvals', false, 5200);
          }
        } else if (res && Number(res.enqueued) > 0) {
          toast('Rendering 3D Previz… placed beside your reference image — right-click it once ready to generate from it', false, 6000);
          setTimeout(focusPv, 450);
        } else {
          focusPv();
          toast('Previz placeholder card is on canvas — press Run on it to render the Previz image', false, 5600);
        }
      } catch (err) {
        state.running = false;
        renderStep2((err && err.message) || 'Previz conversion failed — choose another model and try again');
      }
    });
  }

  renderStep1();
  return ov;
}

export async function generateFromPrevizPlaceholder(n) {
  if (!n) return null;
  const sceneId = boardOrSceneId(n);
  const model = defaultPrevizModel(previzEditModels());
  const d = nodeDims(n);
  const ratio = closestAspect(d.w, d.h);
  try {
    const out = await api('/api/v1/generations/placeholder', 'POST', {
      project_id: S.projectId, scene_id: sceneId, canvas_id: n.canvas_id,
      model, provider: (modelInfo(model) && modelInfo(model).provider) || 'runpod',
      title: 'Image from Previz', edit_mode: '', source_node_id: '', anchor_node_id: '',
      aspect_ratio: ratio, resolution: '1k', format: 'png',
      prompt: '', refs: [], shot_id: '',
      x: n.x + (n.w || 420) + 80 + 210, y: n.y + 150,
    });
    if (out && out.node_id) {
      await runBatchAndSync(n.canvas_id, [{ op: 'edge_add', src_id: n.id, dst_id: out.node_id, role: 'composition' }], { silentSkip: true }).catch(() => null);
      await reloadCanvas();
      const m = await import('./cv_imgpanel.js');
      m.openImagePanel({
        nodeId: out.node_id, genId: out.gen_id || '', model: model || undefined, ratio,
        initialPrompt: '',
        promptPlaceholder: 'Describe your final scene, characters, outfits and style — this Previz supplies composition, camera and poses…',
      });
    }
    toast('Previz wired as Composition reference to new Image Generator placeholder', false, 4600);
    return out;
  } catch (e) {
    toast((e && e.message) || 'Could not create generator from Previz', true, 5000);
    return null;
  }
}

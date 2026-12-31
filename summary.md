# FLICKLONG Studio — Release Summary (Media Persistence, Inline AI Refine, 3D Stage, Reuse, Design & Mood Boards, Sketch Studio)

**Repository:** `https://github.com/techlitinc-dev/blood-ai-movie-studio` (`main`)

This release is delivered in two pushed commits on `main`:

1. **`262baa028ce74925f71da67511d14c75c70f3911`** — `Add embedded 3D Stage, inline two-step prompt refine, canvas reference auto-insert and media persistence fixes`
2. **`72ba02471eb81bd974e42417968f5ec896f8ec3a`** — `Add Design & Mood boards, Sketch Studio with Storyboarder import, cross-scene media reuse and connector styles` plus follow-up commits: `8a4e675` (`summary.md`), `8572ccc` (node-based Scene-Canvas-engine design boards), and the Google GNM 3D Expression Studio commit on `main` described below.

The live server on `http://127.0.0.1:8080` runs the rebuilt binary with migrations applied through **v13** (plus a follow-up commit for node-based Design canvases on top). Refresh the browser (`Ctrl+R` / `Ctrl+F5`) to load the new ES modules.

---

## 1. Every request and what was delivered

### A. "Refine the prompt with AI and then continue" + inline progress + no popup
- **Two-step inline flow in the Image Generator (`#cv-imgpanel`):**
  1. Clicking the inline **Refine** action shows a small **progress bar inside the generator panel** reading that the prompt is being refined.
  2. When refinement finishes, the **refined prompt is written directly into the generator's own prompt textarea** — **no popup/modal opens**. A small status line shows whether it came from the AI agent or the offline local craft expansion.
  3. You review/edit that refined prompt right there, then click **Generate Image** to run generation with the text you approved. Refining never silently submits a job.
- **LLM `HTTP 401 — Invalid Authentication` fixed:**
  - Root cause: Kimi Coding keys (`sk-kimi-…`) were pointed at the wrong base URL / model or rejected the default sampling temperature.
  - Fix in `server/ai_refine.blood` + Settings UI: Kimi Coding endpoint preset `https://api.kimi.com/coding/v1`, `temperature: 1` for Kimi Coding models with an **automatic retry on HTTP 400 temperature errors**, and Settings base-URL presets (`https://openrouter.ai/api/v1` for OpenRouter, `https://api.kimi.com/coding/v1` for Kimi Coding, plus custom localhost/Ollama base URLs — allowed via `allow_http: true, allow_private_ips: true`).
  - If an AI provider still returns 401/502, the error message is explicit and you can still run the clearly-labeled offline local craft expansion. `llm_mode = local_only` forces local refinement without calling any cloud LLM.

### B. "When I reopen the project, generated images and videos are missing"
Root causes were addressed together in `262baa0` (backend + storage):
- **Scene/shot deletes no longer destroy generated media:** deleting a scene or shot unlinks `takes.shot_id` instead of deleting takes/files, and scene delete moves generated `gen_*` cards onto a surviving canvas.
- **Canvas payload completeness:** `canvas_payload.takes` now includes **every take referenced by canvas nodes' `ref_id` or node-linked gens** (not only takes whose `shot_id` matches the current shot), and asset-linked takes limit was raised. Reloading a project or scene therefore re-resolves cards and their media URLs.
- **Project restore & last-scene memory:** reopening a project restores its last open scene and canvas reliably; `bin/data` is unified with repo `data/` via symlink and existing media was merged so previously generated files under `bin/data` and `data/media` resolve on one path.
- **Recovery safety net for cards already lost earlier:**
  - New route `POST /api/v1/canvases/{id}/recover-media` (rid 309, `recover_media_to_canvas_full`) finds project `succeeded` takes with a real `asset_path` that have **no card on any project canvas** and places them into a `Saved Generated Media` section.
  - UI button `#cv-recover-media-btn` on Scene Canvas runs recovery in one click.

### C. Canvas image references auto-insert & no duplicate nodes
- **Auto-insert references into the image generation node:**
  - Wiring an image card into an image generator card (`identity` / ref edge) immediately adds it to `#cv-imgpanel` references (and `run-panel` backend `wired_image_refs_for_node` also merges incoming non-`prompt` image wires into `child_refs`, deduped and capped to model limits).
  - **Drag-and-drop:** dropping an image card onto a `gen_frame` node auto-wires it as a reference (and tidies dropped cards left of the target); dropping OS image files onto a generator card uploads and attaches them; dropping files onto `#cv-imgpanel` uploads and attaches them.
  - Chip `×` suppresses that wired chip for the current panel session (`suppressedWired`) without breaking the canvas wire; clicking a chip opens its reference-role menu; `+ Selected cards` wires selected canvas images; when refs are attached to a model with `max_identity_refs === 0`, the panel offers/auto-switches to an available Edit-capable model (`ensureRefCapableModelForRefs`).
- **No duplicate nodes:**
  - `createImagePlaceholderAndOpenPanel` reuses rapid repeat calls (`< 2.2s`) or an already-selected empty staged placeholder and guards concurrent calls.
  - Global keyboard handler ignores `e.repeat` so holding `I`/`G` never spawns stacked cards.
  - **First candidate binds to the original card:** `run-panel` (`bind_first_candidate_to_anchor`) puts candidate 0's new take and generation directly onto the original placeholder node and removes the redundant separate child card (extra candidates for count > 1 still sit beside it). Candidate-0 binding also runs when an approval record is present; the image panel no longer auto-opens an Approvals popup.
  - Prompt edges sync linked note bodies only into `staged` template generations.

### D. Connector styles like ComfyUI (straight pipeline)
- Three persisted connector modes (`cvWireStyle` in localStorage via `getPrefs().wireStyle` / `setPref('wireStyle', …)`):
  - `spline` — smooth curved bezier (default)
  - `straight` — direct straight lines
  - `pipeline` — right-angle 90° elbows with rounded corners and slight per-wire `midOffset` fan-out so parallel pipelines stay legible
- All wires, live wire-draft previews and polyline hit-testing follow the mode (`traceWirePath` in `views_canvas.js`).
- Change it from **three places**: top-bar **Lines → Connector style** submenu, **wire right-click → Connector style**, or **Canvas settings → Connectors** segmented row (`Curved / Straight / Pipeline`).

### E. Reuse images/videos/audio from one scene in another scene
Implemented in `server/web_static/js/scene_reuse.js` + `scene_reuse` backend support:
1. **Direct card copy/link:** right-click any image/video/audio card (or multi-selection) on Scene Canvas → **`Send / Copy to another scene…`** → pick target scene and `Add` (stay) or `Add & open`. The target scene's canvas gets cards pointing to the **same take `ref_id` or `/media/` URL** — **no file copy and no regeneration cost** ($0 reuse).
2. **Save into Project Assets and place anywhere:** right-click → **`Save to Project Assets`** (`POST /api/v1/takes/{id}/save-to-assets`, rid 342 → `save_take_as_asset_full` in `store_assets.blood`; idempotently creates a `reference_assets` row with `saved=1` pointing to the take's existing `asset_path`, zero file copy).
3. **Assets drawer `Generated` tab + target-scene picker:** the Assets drawer has a **`Generated`** folder row listing all project takes, plus a **target-scene dropdown** (`#as-place-target-sel`) and selection-bar **`Send to scene…`** so you can pull generated media into any scene without opening its canvas first.
4. Boards and Sketch Studio also reuse this exact pipeline (`Send to scene…`, `Send sketch to scene…`).

### F. Embedded 3D Stage from `topview-3d-builder` (Phase 1, local & $0)
- Full research and architecture doc: `topview-3d-integration.md`. Upstream pinned at commit `631c08c8fd352b4ff83df33aa9a74a4563f4674b` (`@topview/3d-builder` 1.0.12).
- **Integration choice:** prebundled React `<DirectorStudio>` to a self-contained static ESM (`server/web_static/stage3d/stage3d.mjs`, rebuilt via `node scripts/build_stage3d.mjs`), mounted same-origin in a FLICKLONG light overlay `#flk-stage3d-overlay` via `js/stage3d_overlay.js`. No Topview Next.js server, no iframe, no Topview OAuth/cloud MCP, **zero non-local requests during 3D work**.
- **Persistence:** new `stage_scenes` table (migration **v12**, 15 columns) + Blood routes **rids 520–526** (`stage_api.blood`, `dispatch_stage_ext`). `FlickHostAdapter` saves `DirectorDocument` + FCurves via `PUT /api/v1/stage-scenes/{id}` with `rev` optimistic concurrency (409 re-sync) and saves cover thumbnails.
- **Canvas integration:** `canvas_nodes.kind = 'stage_scene'`, `ref_id = stage_scenes.id`. Entry points: `+ → 3D Stage Scene`, blank-canvas right-click `New 3D Stage scene`, image card right-click `Convert to 3D scene` (links `lineage` wire), and card `Open in 3D Stage` / double-click. Host bar has camera selector, clean-capture toggles (`No labels`, `No grid`), resolution (`540p/720p/1080p`) and duration presets.
- **Into the film pipeline:**
  - **Capture Still** → PNG uploaded and stored as a `frame` take + `gen_frame` card on canvas with `lineage` wire.
  - **Record Camera Take** → camera motion recorded (WebCodecs MP4/WebM fallback) and transcoded by backend ffmpeg into an **H.264 MP4 video take** (`gen_video` card on canvas with `lineage` wire), ready for Storyboard, Video Editor, or video-to-video references.

### G. Separate Design boards + categorized Mood Boards ("Design & Mood" tab)
New top tab **`Design & Mood`** (left rail + top tabs in `app.js`) with `js/views_boards.js` and `boards_api.blood` (migration **v13**: `boards` + `board_item_meta`; routes **rids 535–541**, `dispatch_boards_ext`):

- **Four separate board types** in the left sidebar, each with its own `+` button and its own persistent infinite canvas:
  - **Character Design** — starter sections: Costume & Silhouette, Face & Hair, Expression & Turnaround (customizable section frames with color dot and inline title).
  - **Props Design** — starter sections for hero props, details/states, wear & materials.
  - **Environment Design** — starter sections: Wide & Establishing, Angles & Plates, Palette & Light.
  - **Mood Boards** — **categorized by user-defined categories** (`+ New mood category` and per-category `+` create boards grouped under headings like `Lighting Mood`, `Color Palette`, `Costumes`), plus per-card tags and a tag filter bar.
- **Canvas-like Mood & Design boards (unified light theme):**
  - Infinite pan/zoom viewport with dot grid, zoom controls, `Fit`, marquee & shift multi-select, drag/multi-drag cards, resizable cards, sticky notes, text labels, colored section frames.
  - SVG wires with port-dot drag-to-connect honoring the chosen `cvWireStyle` (curved / straight / pipeline).
  - **Upload** (button or file input), **`Ctrl+V` paste** directly from clipboard (screenshots, copied image files, and image URLs), and **OS drag-and-drop** of image, video and audio files — rendered as real `<img>`, `<video controls>` and `<audio controls>` cards. Files are stored once via `/api/v1/assets/upload` and also appear in Project Assets.
  - Board organization: search box, type filter (`All types`, `Images`, `Video`, `Audio`, `Notes`, `Sections`), tag chips + tag filter, card tagging modal, board rename, category edit, duplicate board, delete board, `Tidy` layout, board camera position persistence, and a **client inverse-op Undo/Redo stack** (`Ctrl+Z` / `Ctrl+Y` and toolbar buttons).

### G2. Node-based Design Canvases (same engine as Scene Canvas)
- **Character Design, Props Design and Environment Design boards now run on the real Scene Canvas engine** (`views_canvas.js` + `cv_nodes.js` + `cv_panels.js` + `cv_imgpanel.js` + `cv_video_panel.js`), mounted directly inside the `Design & Mood` view next to the board sidebar. **Mood Boards** keep the categorized mood canvas by default and can be switched to/from node canvas from the board's `⋯` menu (`Switch to Node canvas (Scene Canvas engine)`).
- Everything available on Scene Canvas works on these design canvases: native nodes (`gen_frame` image generator cards, `gen_video` video cards, `image_ref`/`video_ref`/`audio_ref`, `text_note`, `section` frames, and native `character_card` / `prop_card` / `location_card` bible nodes added via **`+ Entity card`** or `+` menu / blank-canvas right-click), full wire roles (`identity`, `costume`, `style`, `composition`, `environment`, `pose`, `lighting`, `prompt`, `start_frame`, `end_frame`, `lineage`…), connector styles, left `+` rail, Inspector, Minimap, Assets drawer docked inside the canvas, local/server undo (`Ctrl+Z`), and auto-insert of wired/dropped image refs into `#cv-imgpanel`.
- **Two-step inline prompt refine & generation inside Design Canvas:** Run #1 shows the inline progress bar (`Refining prompt with AI…`) and writes the refined prompt into the panel's own textarea with no popup; you review/edit it and click Run / Generate Image again to generate on the board canvas. Local Studio Concept Art and cloud models all resolve takes and thumbnails on board nodes after reopening the project (`canvas_payload` rid 131 returns board takes). Video prompt modal / video panel creates placeholders on the board canvas.
- **Smooth canon flow:** entity bible card nodes read live bible images (`sheet_path`/`face_path`, location master plate, `props.asset_path`); right-click any generated/uploaded image on a design node canvas → **`Push to Canon Bible…`** pushes full-resolution media into Character sheet/face, Location master plate/additional plate, or Prop main image/state and immediately updates bible + canvas cards. Sketch Studio (`Sketch` top button or `✎ Sketch` on image cards) saves native `image_ref` sketch cards onto the board canvas with `lineage` wires, and `Use sketch in AI` stays on the board canvas. `Import SB` imports `.storyboarder` folders directly onto the board node canvas.
- Backend: board `scene_id` values (`board:<boardId>`) are tolerated in ref time-of-day lookup, staged placement and `resolve_canvas_id` (matches existing board `canvases` row before falling back to scene canvas lookup). Switching back to `Scene Canvas` tab cleanly restores real scene bundles; switching boards via top bar dropdown or sidebar mounts the selected board's canvas with its own saved viewport.

### H. Professional, smooth data flow & consistency between bibles, scenes, mood and AI
The system keeps one source of truth (SQLite `canvases` / `canvas_nodes` / `takes` / `reference_assets` / canon tables) and links every layer without duplicating media files:

- **Board → Canon Bible (one-click push from a linked card's `Link` chip):**
  - Link a card to a **Character** (`link_kind = 'character'`) → actions **Set as … Character Sheet** (`POST /characters/{id}/refs` kind `character_sheet` + `POST /characters/{id}/refs/select` target `sheet`) and **Set as … Face Close-up** (`face_closeup` / `face`). This immediately drives `character_card` art on every scene canvas (`characters.sheet_path || face_path`) and character reference pickers.
  - Link a card to a **Location / Environment** → **Set as … Master Plate** (`POST /locations/{id}/plates` with `angle_code: 'master_clean'`, replacing the master plate so scene `location_card` uses it) or **Add as plate to …** for alternate angles / times of day.
  - Link a card to a **Prop** → **Set as … Main Prop Image** (`PATCH /api/v1/props/{id}` with `asset_path` — `PatchPropBody` now supports `asset_path`, directly updating `props.asset_path` used by scene `prop_card`) or **Add as Prop State** for story-state variations.
- **Canon/Scene → Board:** `Link entity` toolbar button creates entity-linked cards pulling their current bible image; on any scene canvas right-click media → **`Send to board (Character / Props / Mood)…`** (`openSendToBoardModalFromSceneNodes`) adds it to an existing board or creates a new board in the same flow.
- **Board/Sketch → AI generation & scenes:** any board media card's **`✎ Sketch`** button opens Sketch Studio over that reference; `Send to scene…` or `Use sketch in AI` feeds boards and sketches straight back into scene canvases and `#cv-imgpanel` as role-labeled references (`composition`, etc.), so refined prompts, references, canon bibles, RunPod/OpenAI/pod image models and H3/LTX video models all draw from the same consistent visual canon.

### I. Sketch Studio & `wonderunit/storyboarder` integration (clean-room, license-respecting)
- **Why we did NOT copy Storyboarder source code:** we cloned `https://github.com/wonderunit/storyboarder` (v3.0.0) and verified it has **no LICENSE file**, `"license": "None"` in `package.json`, and Wonder Unit's own public statement ([thoughts on free and open source](https://wonderunit.com/thoughts-on-free-and-open-source/)) explicitly notes its end-user application code was never released under an open-source license grant (source-available only). Its code is also tightly coupled to Electron (`ipcRenderer`, Node `fs`, Electron menu APIs). Bundling or adapting its JS into a proprietary-connected web app would violate copyright and break architecture.
- **What we built instead — `js/sketch_studio.js` (`#flk-sketch-overlay`, z-index 1300, same FLICKLONG light UI):**
  - Clean-room Storyboarder-*style* drawing studio built from scratch: canvas layers (**Pencil / Ink / Notes**, add/duplicate/delete layers), tools **Pen, Pencil, Marker, Eraser, Arrow, Line, Rect, Circle, Text** with keyboard shortcuts, size/color/opacity, stroke-level undo/redo, **onion skin** across panels, composition **guides**, and **tracing reference image** (imported image shown under drawing layers with adjustable opacity).
  - **Export modes:** `clean` (pure drawing) vs `composite` (drawing composited over reference).
  - **Sequence filmstrip:** multiple sketch panels side-by-side, `+ Panel` (optionally pre-filled with reference or previous panel for iterative shot blocking), and **`Save all`** to place the whole sequence on canvas/board.
  - **Three outputs:** `Save to board` (on a Design/Mood board), **`Send sketch to scene…`** (any scene canvas), and **`Use sketch in AI`** — uploads the PNG to `/api/v1/assets/upload`, closes the sketch overlay, switches to Scene Canvas, creates an image placeholder and opens `#cv-imgpanel` with the sketch attached as a **`composition`** reference so an AI image model can follow your drawn blocking/layout while rendering it in film style.
  - Scene Canvas image context menu also includes **`Sketch / annotate over this…`** so you can draw arrows/blocking directly over any generated frame and send the annotated sketch straight back to AI.
- **Real Wonder Unit `.storyboarder` project import:** on Design & Mood boards, **`Import Storyboarder`** (`#bd-sb-dir-inp`, directory picker) reads a real Storyboarder project folder (`.storyboarder` JSON manifest + `images/*.png` rendered panel files, using only the user's own files), matches panel images to board numbers/actions/notes, uploads panel images as project assets and lays them out as labeled cards with `storyboarder-import` and `shot-*` tags. Verified against Wonder Unit's own repository test fixture (`Scene-3-EXT-HOUSE-DAY-3-0VAZK.storyboarder` → 4 panel cards imported with exact action text).

---

## GNM 3D Expressions — Google Generative aNthropometric Model integration

**Upstream:** `https://github.com/google/GNM` — **Apache-2.0** (`Copyright 2026 Google LLC`). GNM (pronounced "genome") is Google's **Generative aNthropometric Model**: a statistical parametric 3D human head model (`GNM Head` v3: 17,821 vertices, 35,324 triangles, 253 identity PCA components, 383 expression components, 4-joint skinning rig for neck/head/eyes) plus pure-NumPy CVAE semantic identity and expression decoders. It is a **3D geometry engine, not a diffusion image generator** — it produces exact 3D facial geometry for a given identity and facial expression, which FLICKLONG renders locally on CPU into studio-lit reference images.

### What was integrated (no TensorFlow, GPU, Mitsuba or Kaggle needed)
- **Vendored minimal NumPy SDK (`server/gnm_sdk/`, ~3 MB):** pure-NumPy backend files, `semantic_sampler.py` with its bundled `expression_decoder_model.npz` and `identity_decoder_model.npz` CVAE weights, Apache-2.0 `LICENSE` and `NOTICE`. Heavy optional frameworks (`tensorflow`, `jax`, `torch`, `mitsuba`, `ai-edge-litert`) are deliberately excluded so installation stays light on this 8 GB RAM / CPU machine.
- **Weights & dependency self-bootstrap (`server/gnm_worker.py`):**
  - Downloads `gnm_head.npz` (53 MB) once from Google's public Hugging Face CDN (`https://huggingface.co/google/gnm-v3/resolve/main/v3_0/gnm_head.npz`) into gitignored `data/gnm_models/v3_0/` with atomic `.part` rename (also pre-cached on this machine — first user render works immediately offline). Subsequent renders reuse the cached file and make zero network requests.
  - Self-bootstraps four tiny pure-Python packages (`etils`, `immutabledict`, `absl-py`, `jaxtyping`) into gitignored `data/gnm_models/pydeps/` via a local `get-pip.py` target install only if they are missing from system Python (works on minimal system Pythons that have no pip — verified on this machine's Python 3.14). System Python is never modified.
- **Clean-room NumPy/PIL software 3D studio renderer (`server/gnm_worker.py`):**
  - Studio three-point lighting (warm key, cool fill, rim) in linear space with subsurface-like wrap diffuse shading on skin, Blinn-Phong highlights, gamma-correct sRGB output, soft gradient light backdrop and anti-aliasing.
  - Material-aware rendering by GNM UDIM triangle tiles: skin (`1001`), eye interiors (`1002`/`1004`) shaded per pixel from interpolated tile-local UV for dark pupil, colored iris ring, white sclera and catchlight; outer cornea shells (`1003`/`1005`) skipped so eyes are never occluded; teeth (`1006`) and tongue (`1007`) colored accurately.
  - Exact visibility via 3D face-normal backface culling and perspective portrait projection (~27° vertical FOV).
- **Canonical expressions + deterministic character identity:**
  - Every expression class uses a **deterministic mean-of-8 CVAE prototype** (seeded by class code) instead of a random latent draw, so `Happy`, `Surprise`, `Angry`, `Sad` etc. are consistent and recognizable every render.
  - Character identity comes from `IdentitySampler` with `{gender, ethnicity, identity_seed}` — **same character seed + class produces the identical 3D skull/face geometry across every expression and angle**. Identity settings auto-save per character in server `settings_kv` (`gnm_identity_<charId>`) and reload when you reopen the Studio.

### GNM 3D Expression Studio UI (`server/web_static/js/gnm_studio.js`) and entry points
Open it from any of four places:
1. **Character Bible detail modal** → **`GNM 3D Head Lab`** and **`GNM 3D Body Lab`** buttons (next to `Expression sheet`). Closing Studio refreshes the character's reference gallery automatically.
2. **Character Design board (node canvas)** → top-bar **`GNM Expressions`** button (uses the board's character card by default and targets that board canvas).
3. **Character card right-click** → **`GNM 3D expressions for this character…`** (opens Studio preselected to that character).
4. **Any image card right-click** → **`GNM 3D expressions…`** (on Scene Canvas or Design boards).

Inside Studio (unified light theme, stack-safe nested overlay):
- **25 curated presets** covering all 20 GNM expression classes plus cinematic blends (`Warm Smile`, `Angry`, `Fear / Tense`, `Suppressed Anger`, `Fierce Squint`), grouped into Core emotions, Action & subtle, Blended acting — with quick buttons `Core 9`, `Select 20 GNM classes`, `Clear`.
- **Custom blend builder:** mix any two GNM classes with weight sliders and add the blend to your batch.
- **Identity & look controls:** gender, identity class (Asian / White / Black / Middle Eastern), identity seed + randomizer, 5 skin tones, 5 iris colors, 7 head angles (`Front`, `3/4 Left`, `3/4 Right`, `Profile Left`, `Profile Right`, `Tilt Down`, `Tilt Up`), intensity slider (`0.3–1.9`), tile resolution (`384/512/640`), and optional **`.obj` 3D mesh export** per expression.
- **Non-blocking background jobs with live progress and cancel:** Blood routes spawn a detached Python process (`nohup setsid python3 …`) per render job; UI polls status every 0.9s, shows download/render stage and progress bar, streams each rendered tile into the grid as soon as it finishes, and supports `Cancel`.

### Outputs & smooth data flow
- **Save to Character Refs:** saves selected clean (unlabeled) tiles into the character's existing reference gallery as `kind: 'expression'` refs labeled `GNM · <Expression>` and the composite labeled `sheet.png` as `kind: 'expression_sheet'`. Each existing gallery card already has `Set as face` / `Set as sheet` buttons. Individual tile `Save to refs` saves one tile.
- **Place on Canvas:** places selected expressions as native `image_ref` cards on the current Design/Scene node canvas in a tidy grid, with `lineage` wires from the matching `character_card` node. Persisted in SQLite and canvas payloads, so they reload on project reopen.
- **Use in Image Generator:** creates an image placeholder on the current canvas preselected to an available multi-ref edit model (`max_identity_refs > 0`), attaches selected GNM expression renders as `character` reference chips, wires source cards to the generator, and writes a matching `Facial expression: …` phrase into the generator's prompt textarea — ready to refine and run on RunPod / OpenAI / pod models so your character's real likeness adopts the exact 3D-blocked expression. (Without cloud API keys configured, `openImagePanel` keeps its existing offline local-model fallback.)
- **Downloads:** `Download Sheet PNG` (labeled sheet with character name, angle and Google GNM attribution) and per-tile `.obj` 3D mesh download.

### Backend routes (rids 560–564 batch/identity; rids 565–569 added for the live labs below — `server/gnm_api.blood`, `dispatch_gnm_ext`)
- `GET /api/v1/gnm/status` (560) → `{sdk_present, model_cached, model_url, model_dir, saved_identities}`
- `POST /api/v1/gnm/render` (561) → validated job creation (`201 {job_id}`; 400 on empty items, >24 items, unknown expression codes, bad intensity/angle/blend, character-project mismatch)
- `GET /api/v1/gnm/jobs/{jobId}` (562) → job status struct (strict job-id sanitization against path traversal; 400 bad id, 404 missing)
- `POST /api/v1/gnm/jobs/{jobId}/cancel` (563) → kills worker PID and marks status `cancelled`
- `PUT /api/v1/gnm/identities/{charId}` (564) → saves per-character identity preset to `settings_kv`

### Honest scope & limitations
- GNM 3D renders are **clean parametric 3D head sculptures** (skin + eyes + teeth + tongue geometry, no hair or photographic skin texture). They are designed as **3D expression/blocking references** for AI image models and layout/acting reference, not photoreal final portraits on their own.
- Character facial identity in GNM is controlled by parametric seed + class rather than reconstructed from a character's uploaded photo: GNM's monocular photo-fitting package (`gnm.prediction`, requiring LiteRT/JAX/optimization checkpoints) is **not** bundled because of its heavy dependencies and this machine's 8 GB RAM constraint. Pair GNM expression refs with your character's identity/face references in the Image Generator to transfer the expression onto your character's likeness.
- `ExpressionSampler` / `IdentitySampler` CVAE decoders are trained for GNM **v3** (`gnm/shape/semantic_sampler.py` `_EXPRESSION_DECODER_PATHS` keyed `V3`), which is why the integration pins **GNM Head v3** weights.
- The live WebGL labs use Google's interactive browser bundles which expose the leading interactive PCs/offsets (Head: 10 identity / 21 expression PCs; Body v4: 8 bone-scale groups + 8 skeletal PCA + build/face/hand modes and 16 expression modes) for 60 fps browser interaction, not the full 253/383 or 291 linear bases. Per Google's GNM specification, **GNM Head and GNM Body identity bases are independent** (they share facial expression semantics, not identity coefficients), so Head Lab and Body Lab keep separate identity sliders per character. GNM meshes are clean geometric mannequins without hair/clothing; pair them with character face/style references in Image Generator for final dressed likeness.

---

---

## GNM Parametric Studio — Real-Time 3D Head & Body Labs (Head sec5 + Body sec4)

Implemented from `ref/ss/face.png` (`https://google.github.io/GNM/head/index.html#sec5`) and `ref/ss/body.png` (`https://google.github.io/GNM/body/index.html#sec4`), using Google's official **Apache-2.0** interactive WebGL solvers and model data vendored **locally** under `server/web_static/vendor/gnm/` (zero external CDN calls; works offline). Opening `GNM 3D expressions` (or the new `GNM 3D Head Lab` / `GNM 3D Body Lab` buttons in the Character Bible) now opens **GNM Parametric Studio — Head & Body** with three modes in a unified light theme:
1. **GNM Head 3D Lab** (default) — exact official `sec5` real-time 3D explorer:
   - Shading/internal HUD: **Edgeflow / Wireframe** and **Solid / X-Ray / Cutaway**, blue edgeflow-textured 17,821-vertex GNM Head with eyeballs, teeth and tongue.
   - **Identity (10 PCs):** Skin/Head 5 PCs (`Head PC 1–5`), Teeth 3 PCs, Eyeballs 2 PCs, `Reset Identity` (linear basis β in σ units).
   - **Expression (21 PCs):** Left Eye Region 5 PCs with `Mirror Eyes`, Right Eye Region 5 PCs, Lower Face Region 5 PCs, Tongue Mean + 4 PCs, Pupil Dilation (blendshapes φ in σ units).
   - **Pose (10 DoF):** Neck Pitch/Yaw/Roll, Head Pitch/Yaw/Roll, Left/Right Eye Pitch/Yaw with `Couple Eye Gaze` (axis-angle LBS joint rotations).
   - **Double-click any slider resets to zero**; mouse orbit/zoom/pan; `Reset View` / `Reset All`.
   - FLICKLONG camera chips: `Front`, `3/4 L`, `3/4 R`, `Profile L`, `Profile R`, plus `Randomize Identity` and `Reset All`.
2. **GNM Body 3D Lab** — exact official `sec4` real-time full-body explorer (GNM Body v4.0, 37,105-vertex topology, 64 control joints + 24 twist helpers = 88 LBS joints):
   - Part & shading pills: **Full Body / Head / Left Hand**, **Edgeflow / Smooth / Wireframe**, `Focus Body` / `Focus Head` / `Focus Hand` buttons.
   - Tabs `Skel`, `Body`, `Head`, `Hand`, `Expr`, `Pose`:
     - **Bone-Scale Offsets (`skel_*`)** 8 groups (`Spine Length`, `Neck Length`, `Shoulder Width`, `Upper Arm Length`, `Forearm Length`, `Hip Width`, `Thigh Length`, `Shin Length`) + **Skeletal PCA** Top 8 mapped additively over the same 61 bones.
     - **Residual Body Deltas** (`body_000..007`), **Head/Face Identity Deltas** (`face_000..009`), **Hand Identity Deltas** (`hand_000..007`).
     - **Expr:** Left/Right Eye Expression PCs with `Mirror Left & Right Eye Expressions`, Lower Face, Tongue Mean/PC, Pupil Dilation.
     - **Pose:** Torso Twist/Bend, Head Yaw/Pitch/Tilt, L/R Arm Raise/Forward/Elbow Flex/Forearm Twist (swing-twist rig), L/R Finger Curl, Hip/Knee Flex, with `A-Pose`, `T-Pose`, `Wave`, `Stride` presets (also surfaced in the FLICKLONG bar) and `Randomize Build` / `Reset All`.
3. **Expression Sheets (AI Ref Tiles)** — the existing Python GNM v3 batch expression renderer, 25 presets, blend builder and cached v3 CVAE pipeline, fully preserved as the third tab.

### Per-character rig persistence, character consistency & downstream flow
- **Per-character auto-save & restore:** Both Head and Body slider/pose states auto-save per character on the server (`settings_kv` keys `gnm_rig_head_<charId>` and `gnm_rig_body_<charId>` via `PUT /api/v1/gnm/rigs/{charId}`), debounced after slider changes. Switching characters loads that character's own Head and Body rigs (or resets to neutral if never saved), so two characters never share slider drift. Closing and reopening the project or refreshing the browser restores exact sliders, modes and toggles. Character selection is synced across all tabs and with the Expression Sheets tab.
- **Capture to Character Refs:** Renders a clean high-resolution white-background PNG offscreen at 1000×1050 (head) or 900×1200 (body) without disturbing the interactive camera, stores it persistently on disk in `data/media/gnm_captures/` and adds a `character_refs` row (`kind: 'face_closeup'` for head — also fills canonical `face_path` when empty — or `'body'` for body). Files live under gitignored `data/media/` so they survive project reopen.
- **Turnaround Sheet (6 views):** Renders 6 canonical angles from the live morphed mesh and composites a labeled white studio sheet in-browser:
  - Head: 3×2 grid (`Front`, `3/4 Left`, `Profile Left`, `Back`, `Profile Right`, `3/4 Right`) at `1680×1370` PNG, saved as `expression_sheet` ref.
  - Body: 6-column full-body strip at `2520×824` PNG, saved as `character_sheet` ref (fills canonical `sheet_path` if empty).
- **Recent Captures tray:** Every capture and turnaround sheet appears with a thumbnail in the lab's session tray — click to preview full-size, download PNG, send to Image Generator, or place on canvas.
- **Use in Image Generator / Place on Canvas:**
  - Places `image_ref` cards on the active Scene Canvas or Design node canvas (deduped by URL), creates an image placeholder on an available edit-capable model (`max_identity_refs > 0`), wires `identity` edges from the reference cards into the generator, and opens the inline `#cv-imgpanel` with `initialRefs` and a prompt describing the active parametric settings (`describeRig` translates non-zero PCs, bone scales, pose angles and head yaw/pitch/gaze into natural language directions plus σ values). Off-canvas use still places the wired reference and generator cards on the target canvas.
- **3D mesh export (.glb / .obj):** Pure-browser exporters build the currently morphed & LBS-posed mesh (`getMeshData()`), with smooth vertex normals and vertex colors (head skin blue + anatomy, body GNM blue) into a valid binary glTF 2.0 `.glb` or Wavefront `.obj` download — usable in Blender or any DCC.
- **Send to 3D Stage (seamless Topview integration):** Uploads the exported `.glb` and a rendered cover thumbnail to the project via `POST /api/v1/gnm/stage-models` (`data/media/stage_models/`), refreshes the 3D Stage prop provider cache, and opens a new 3D Stage scene on the canvas with the Stage editor. In Topview's left rail **Props** browser, a native **`GNM Studio`** category tab now lists all saved GNM models with their thumbnails (powered by `searchAssets({kind:'prop'})` and `listAssetFacets` merging in `stage3d_overlay.js`); clicking a model loads the `.glb` into the 3D scene graph with transform gizmos and Material/Transform inspector.

### New backend routes (rids 565–569, same `dispatch_gnm_ext` band `560–569`)
- `GET /api/v1/gnm/rigs/{charId}` (565) → `{ head_json, body_json }` (`"{}"` defaults; `_default` owner allowed when project has no characters).
- `PUT /api/v1/gnm/rigs/{charId}` (566) → validates character/id and JSON object shape/size (≤200 KB each) and stores to KV.
- `POST /api/v1/gnm/captures` (567) → validates PNG magic and size (≤25 MB b64), writes `data/media/gnm_captures/gnmcap_*.png`, optionally inserts `character_refs` row (whitelisted kinds), returns `{ id, image_url, ref_id }` (`201`).
- `POST /api/v1/gnm/stage-models` (568) → validates glTF `glTF` magic bytes and project, writes `data/media/stage_models/gm_*.glb`, prepends `{ name, model_url, cover_url, created_ns }` to KV list (capped at 100), returns updated list (`201`).
- `GET /api/v1/gnm/stage-models/{projectId}` (569) → returns saved stage model list `{ items }`.

---

## 2. Backend & schema reference (added in this release)

- **Migrations (`server/schema.blood`):**
  - `v12` → `stage_scenes` (15 columns, 3D scene documents + rev + camera/cover metadata).
  - `v13` → `boards` (9 columns: `id, project_id, kind, category, title, canvas_id, linked_entity_id, created_ns, updated_ns`) and `board_item_meta` (6 columns: `node_id, board_id, tags_json, link_kind, link_id, link_label`). Board backing `canvases` rows store `scene_id = 'board:' + boardId` so board nodes never collide with scene queries; node CRUD/rev reuse `apply_canvas_batch`.
- **Routes:**
  - Rids `309` (`recover-media`) in `ext_canvas_api.blood`; rid `342` (`takes/{id}/save-to-assets`) in `ext_assets_api.blood`.
  - Rids `520–526` in `stage_api.blood` (`dispatch_stage_ext`, band `520–534` in `api_ext.blood`).
  - Rids `535–541` in `boards_api.blood` (`dispatch_boards_ext`, band `535–559` in `api_ext.blood`):
    - `535 GET /api/v1/projects/{id}/boards` → `{items}`
    - `536 POST /api/v1/projects/{id}/boards` → full `BoardPayload` (`board, canvas, nodes, edges, extras, takes, metas`) with starter sections
    - `537 GET /api/v1/boards/{id}` → `BoardPayload` (includes takes referenced by board cards' `ref_id`)
    - `538 PATCH /api/v1/boards/{id}` (`title, category, linked_entity_id, cam_x, cam_y, cam_zoom`) → `BoardRow`
    - `539 DELETE /api/v1/boards/{id}` → deletes board, its canvas nodes/edges/extras/meta and board row
    - `540 PUT /api/v1/boards/{id}/items/{nodeId}/meta` and `541 POST /api/v1/boards/{id}/meta-batch` → card tags and entity links
  - `PATCH /api/v1/props/{id}` (rid 451) now also updates `props.asset_path` (`PatchPropBody.asset_path`).

---

## 3. Verification performed

All backend gates were run from the repo root with `PATH="$HOME/.local/bin:$HOME/.blood/bin:$PATH"` and `BLOOD_JOBS=1 BLOOD_THREADS=2`:

- `blood check .` — **passed**
- `blood lint .` — **exit 0** (advice-only findings only; no `warning lint`)
- `blood test` — **passed** (includes `stage_api_tests.blood` 3D still/export + `save_take_as_asset_full` idempotency test, and `boards_api_tests.blood` board CRUD/meta/canvas node isolation tests)
- `blood build server.main -o bin/flicklong-server` — **passed**; live server restarted on port `8080` with migration v13 applied to `data/flicklong.db`.

Browser E2E runs (headless Chromium via Playwright, isolated server on port `8095` with isolated SQLite DB and symlinked temp `data/`, so real `data/` was not touched by test uploads):

- **Design & Mood + Sketch + Storyboarder E2E: PASS**
  - Sidebar exposes all 4 kinds; Character board created with 3 starter sections.
  - Real `ClipboardEvent` paste uploaded PNG and added a `.bd-media` card.
  - Linked card to character NEHA and pushed via UI menu → character `sheet_path` updated to the new `/media/assets/...` path.
  - Custom mood category `Lighting Mood` → board `Dusk References` grouped in sidebar under category; tags modal produced working `#warm` filter chip.
  - Sketch pen stroke + arrow drawn, `Save to board` added uploaded sketch card tagged `sketch`; `Use sketch in AI` switched to Scene Canvas and opened `#cv-imgpanel` with 1 sketch reference attached.
  - Imported real `.storyboarder` fixture directory via `#bd-sb-dir-inp` → 4 Storyboarder panel cards created with correct captions.
- **Environment & Prop canon push E2E: PASS**
  - Environment board upload → linked to Location `Ferry Terminal` → `Set as Ferry Terminal — Master Plate` created/updated `location_plates` row with `angle_code = 'master_clean'` and new `asset_path`.
  - Props board upload → linked to Prop `Brass Compass` → `Set as … Main Prop Image` updated `props.asset_path` to the uploaded `/media/assets/...` URL.
- **Scene → Board bridge E2E: PASS**
  - `openSendToBoardModalFromSceneNodes` from Scene Canvas listed boards and placed the media card onto `Ferry Env Verify 3` (verified in `GET /api/v1/boards/{id}` nodes), without copying the media file.
- **Earlier session E2E (`262baa0`) verified:** inline two-step prompt refine writes refined text into `#cv-imgpanel` textarea with progress bar and no modal; canvas wire/drop auto-insert into `P.refs` with role chips and model auto-switch; no duplicate placeholders on rapid clicks/key-repeat; candidate 0 bound onto original card; recover-media restores unreferenced succeeded takes; embedded 3D Stage loads `<DirectorStudio>`, saves to SQLite `stage_scenes` with rev checks, captures PNG still and records H.264 MP4 take onto canvas with `lineage` wires and 0 external network requests.
- **GNM 3D Expressions verification:**
  - `blood check .` passed, `blood lint .` exit 0, `blood test` **146/146 passed** (includes `gnm_api_tests.blood` covering status, identity save/load KV, all render validation errors without spawning jobs, strict job-id rejection/404, and status JSON decoding; test fake files cleaned), `blood build server.main` passed.
  - Offline Python render verified visually (front, 3/4-left and profile-left sheets; 6- and 9-tile composites — crisp iris/pupil/catchlight eyes, teeth/tongue, distinct expressions, deterministic identity).
  - Full browser E2E on isolated server passed (`GNM FULL E2E PASS`): Character Bible `#cd-gnm-expr` entry, cached-model badge, default 9-expression render via UI with 9 HTTP-200 images, `Save to Character Refs` (9 `expression` + 1 `expression_sheet` rows verified via API), identity seed `777` persisted in server KV and restored after close/reopen, job `Cancel` reaching `cancelled`, `.obj` mesh export valid and HTTP 200, Design board `GNM Expressions` button, `Place on Canvas` adding native `image_ref` cards to board canvas, `Use in Image Generator` opening `#cv-imgpanel` with expression refs and `Facial expression:` prompt phrase, and character-card context menu entry with preselected character — 0 page errors.
  - Live server `http://127.0.0.1:8080` API render job tested directly: 2-tile render completed `done` 100% in ~5s via detached worker and both tile PNGs + composite `sheet.png` returned HTTP 200 on `/media/gnm/…` (test job files then removed without touching character refs).
  - **GNM Live Head & Body Labs E2E (`GNM HEAD+BODY LIVE LABS FULL E2E PASS`, isolated server port 8098 + fresh temp DB, Playwright Chromium SwiftShader WebGL, 0 page errors):**
    - Real Character Bible `#cd-gnm-expr` entry loaded local vendor bundles offline and mounted `.gnm-s5-root` WebGL canvas with Edgeflow/Wireframe, Solid/X-Ray/Cutaway, Identity 10 / Expression 21 / Pose 10 tabs and all expected slider cards.
    - Moving `Head PC 1` to `1.25` auto-saved to `GET /rigs/{charId}` `identity[0] = 1.25`; double-click on `Head PC 2` reset it to `0`.
    - `Capture to Character Refs` added a `face_closeup` row and served a 670 KB PNG HTTP 200; 6-view head turnaround produced a `1680×1370` PNG.
    - Body Lab `.gb4-root` mounted with Bone-Scale Offsets 8 groups and Skeletal PCA; `Spine Length` `1.4` + `Wave` preset persisted (`identity[8] = 1.4`, `poseVals.l_arm_lift = 74`).
    - `.glb` (2.2 MB, `glTF` magic) and `.obj` (4.88 MB) downloaded via browser downloads and validated.
    - Full browser `page.reload()` restored `Head PC 1 = 1.25` and Body `Spine Length = 1.4` from server KV; switching to character 2 reset to neutral `0` and switching back restored `1.25`.
    - `Send to 3D Stage` saved GLB + cover (`201`, both served HTTP 200) and opened Topview 3D Stage editor. Separate follow-up browser check confirmed `GNM Studio` category tab in Topview Props browser listing `Ada Voss (Body)`, and clicking it fetched the GLB (`200`), placed the posed GNM mesh in the viewport with transform gizmos and saved the stage doc at `rev 2` with 0 page errors.
    - Visual screenshots compared against `ref/ss/face.png` and `ref/ss/body.png` — matching geometry, edgeflow texture, shading HUD and slider panels, plus FLICKLONG character/export bars.

- **JS module graph check:** `vm.SourceTextModule` + `link()` from `js/app.js` links **41 ES modules** cleanly with all named imports/exports resolved.

---

## 4. Attribution & licensing

- **Topview 3D Builder / Scene3D (`@topview/3d-builder`):**
  - Code bundled under **Apache-2.0** (`server/web_static/stage3d/LICENSE` and `NOTICE` included).
  - Built-in 3D assets, mannequins, pose covers and bundled fonts carry their own licenses in `server/web_static/stage3d/builtin/` — built-in assets credited as `Scene3D built-in assets © Topview, CC BY 4.0`; fonts under **SIL Open Font License**; Mediabunny muxer under **MPL-2.0** (bundled unmodified as part of the Apache-2.0 build).
  - Full analysis, upstream commit pin and rebuild instructions: `topview-3d-integration.md` and `scripts/build_stage3d.mjs`.
- **Google GNM WebGL Head & Body explorers & model data (`https://github.com/google/GNM`):**
  - `server/web_static/vendor/gnm/` contains Google's Apache-2.0 GNM Head/Body interactive WebGL model bundles (`gnm_head_data.js`, `gnm_body_data.js`, `edgeflow_body_4k.png`) and widget solvers derived from `sec5_widget.js` / `sec4_widget.js`, with `LICENSE` (Apache-2.0), `NOTICE` and modification notices included. FLICKLONG extensions only add state export/import, camera preset/capture helpers and mesh-data access for export.
  - Three.js `r134` (`three.min.js`, `OrbitControls.js`) vendored locally under **MIT License** (`LICENSE-three.txt` included).
- **Wonder Unit Storyboarder (`https://github.com/wonderunit/storyboarder`):**
  - Referenced for product/workflow concepts and `.storyboarder` JSON file-format interoperability only.
  - **No Storyboarder source code, styles or icons are copied or redistributed.** Sketch Studio is an original clean-room implementation in FLICKLONG's own UI. Users import `.storyboarder` folders they already own locally at runtime. Storyboarder remains a project of Wonder Unit; see its repository and Wonder Unit's licensing statement for its terms.

---

## 5. Known limitations & next steps (honest list)

- **3D Stage (Phase 1):**
  - Topview's 5 procedural primitives and 4 built-in mannequins are bundled by default; GNM Studio exports custom `.glb` prop models into `searchAssets({kind:'prop'})` under the native `GNM Studio` category. A general-purpose arbitrary `.glb` file upload button (non-GNM models) into that prop library remains a clean future hook.
  - Built-in mannequins ship **121 static poses** and 0 walk/run animation clips; motion comes from root FCurve keyframes or host-supplied Mixamo-rig FBX clips (FBX ingest UI is Phase 2).
  - Lighting is Topview's fixed 3-light rig + solid sky color (no HDRI/time-of-day dial in stock package).
  - `Convert to 3D scene` currently creates a blockout scene beside the source image with lineage (manual blocking); an automated VLM image→3D-operations compiler (using the server's Kimi LLM key so it never touches browser JS) is Phase 2.
- **Storyboarder:** `.storyboarder` **import** (folder → boards/canvas) is implemented; writing back a full `.storyboarder` folder round-trip export is not implemented. Sketch Studio natively persists/exports PNG panels into FLICKLONG assets, boards and takes. Because Storyboarder is Electron-only with unlicensed source, embedding its Electron window inside the browser SPA is not possible — the clean-room Sketch Studio is the supported drawing experience.
- **Cloud generation credentials:** local Studio Concept Art, Studio Motion Clip, 3D Stage, Sketch Studio, local craft prompt expansion, boards and media persistence all work offline at $0. Cloud refine / RunPod / OpenAI image & video models still require valid API keys and endpoints in **Settings** (Kimi Coding keys use base URL `https://api.kimi.com/coding/v1`).

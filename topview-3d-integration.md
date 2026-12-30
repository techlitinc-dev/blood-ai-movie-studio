# Integrating Topview 3D Builder (Scene3D) with FLICKLONG Studio

Date: 2026-12-31 · Upstream: `https://github.com/topviewai/topview-3d-builder` · Inspected commit: `631c08c8fd352b4ff83df33aa9a74a4563f4674b` (`@topview/3d-builder` `1.0.12`).

This document explains **what Topview 3D Builder actually is**, compares the integration options, documents **the working Phase-1 integration already built into FLICKLONG**, and lays out the concrete roadmap to close the remaining gap with Flick's 3D Stage (`3d.md`).

---

## 1. What `topview-3d-builder` actually is (verified from source)

It is **not** a standalone cloud API or a local MCP server. The repo has four parts:

| Part | Location | What it does |
|---|---|---|
| **`@topview/3d-builder`** (library) | `editor/packages/builder/` | Embeddable **React 18 + Three.js r184 + MobX 6** studio component `<DirectorStudio>` plus engine-only (`./engine`), headless (`./headless`) and pure math (`./evaluate`) entry points. Zod schema `DirectorDocument` (`type: "biz/scene3d-director-document"`), Draco-compressed GLB characters, pose controls, camera motion clips (30 presets), paths, keyframe FCurves, editorial cut list (`recordSequence`). Uses **WebCodecs + Mediabunny** for CFR H.264 MP4 (fallback VP9 WebM) export. |
| **Local Studio** (debug host) | `editor/apps/studio/` | Next.js 15 app on port `3002` with file-backed drafts and a `LocalHostAdapter`. Good reference implementation — not needed at runtime when embedding `<DirectorStudio>` directly. |
| **Python / Node local CLI** | `agent/topview_3d_cli/`, `editor/packages/director-cli/` | `topview-3d-cli` CLI: `project init/adopt`, `node batch` (primitives, characters, cameras, update, pose apply), `evaluate` (pure Node frustum checks), `inspect nodes/views` (grounding, overlap checks in Chromium), `render` (1–9 PNG frames per call + contact sheet, ≤1024 px long edge), `asset import` (`.glb`/`.gltf`/pose `.json` only — **not `.fbx`**). Renders **stills only** (video is stitched offline via ffmpeg per skill docs). |
| **Skills + remote `.mcp.json`** | `skills/`, `.mcp.json` | Skill teaches an external coding agent how to call the local CLI. **`.mcp.json` is a remote hosted OAuth MCP client config** (`https://mcp-3d.topview.ai`), not a server in this repo — we do **not** use it. |

### Key properties that matter for FLICKLONG
- **100% local & free for 3D:** building, posing, camera paths, editing and rendering run locally in the browser with **no account, no API key, no uploads**. Verified in headless Chromium: **0 non-local HTTP requests** during a full 3D session (GLB decode, PNG still export, WebCodecs MP4 render).
- **Programmatic API is first-class:** `<DirectorStudio adapter={...} documentId={...} onReady onClose ...>` takes a `HostAdapter` (`src/host/types.ts:101–150`). Everything about storage, assets and exports flows through the host adapter — the package itself does **no `fetch` or `localStorage`**. Omitting `listTopviewCanvases` / `uploadToTopviewCanvas` removes all Topview Canvas sign-in / cloud export UI.
- **No `postMessage` protocol exists** in the editor. Cross-origin iframe embedding is therefore awkward (stock Studio only exposes `window.__stage` / `window.__store` when opened same-origin). Direct component embedding via a `HostAdapter` is much cleaner than iframe glue.
- **Package is not published on public npm** (`@topview/3d-builder` 404s on npm registry), so we vendor a prebuilt bundle from pinned GitHub source.

### Honest feature gaps vs Flick's 3D Stage (`3d.md`)
1. **No animation clips bundled.** The 4 skinned mannequins (`Female`, `Male/Man`, `Youth`, `Child`, Mixamo rig, Draco GLB) contain **0 animation clips**; library has **121 static poses** (sit/stand/action/move snapshots). Walk/run cycles need root transform FCurve keyframes or external **FBX** motion clips supplied by the host (`engine` loads FBX via `FBXLoader` + Mixamo retargeting; GLB clip libraries aren't consumed by Topview's `motionClips` path).
2. **No prop GLBs bundled.** Only 5 procedural primitives (Box, Sphere, Cylinder, Cone, Plane) + 4 characters + poses. Custom props must be imported/supplied by the host via `searchAssets({kind:'prop'})` + `resolveAssetUrl` / `resolveMediaUrl`. Engine supports custom prop GLBs (`metadata.modelUrl`).
3. **Fixed 3-light rig & solid sky color.** Hemisphere + directional + ambient lights are hardcoded; no Light time-of-day dial, no Spotlights, no HDRI skybox texture. Sky is solid hex (`environment.background.skyColor`).
4. **No phone controller / WebRTC rig.** `DirectorEngine` does expose `beginCameraPilot`, `applyLiveCameraPose`, `applyLiveCameraFov` — so phone control can be built on top of our own HTTP/WebRTC bridge.
5. **No local text-to-3D or image-to-3D model.** Topview's "AI builds the scene" is an **external LLM agent** emitting primitive/character/pose/camera operations (guided by `skills/topview-3d-cli/references/*`). In FLICKLONG we can drive that with our already-configured Kimi LLM (`llm_key` on Blood — never exposed to browser JS).
6. **Dark-by-default stock chrome & grid/labels in exports.** Stock package tokens are dark; we override tokens to light. Exports include ground grid lines and character label sprites by default (`exportCameraLayerMask` excludes `EDITOR_LAYER` but enables `GRID_LAYER`); our overlay's `No labels` / `No grid` clean-capture toggles suppress and restore them around captures.
7. **Lenses & aspect ratios:** vertical FOV stored in degrees; UI mm uses fixed **24 mm vertical sensor height** (`f_mm = 12 / tan(fovY/2)` — use Topview's formula, not Flick's width-based approximation, when matching preview to lens mm). FOV clamped 12–120° (~3.2–113.5 mm) in UI; baked motion presets clamp FOV to 18–85°. Menu lacks `2.39:1`/`1.85:1` but `parseAspectRatio` accepts arbitrary `W:H` strings — setting `content.aspectRatio = "2.39:1"` works cleanly (verified: render exported at `1290×540` for `2.39:1` @ 540p).
8. **No GLB scene export** (GLB import only) and **no optical DOF / motion blur** — clean, unblurred blockout frames are actually ideal as composition/motion references for video models.

---

## 2. Integration options compared

| Option | How it works | Verdict |
|---|---|---|
| **A. Embedded `<DirectorStudio>` prebundled to static ESM (CHOSEN — implemented)** | Bundle `<DirectorStudio>` + React 18 + Three r184 + MobX + Mediabunny with `esbuild` at build time into one self-contained ESM file under `server/web_static/stage3d/`. Lazy-load with dynamic `import('/stage3d/stage3d.mjs')` inside a light FLICKLONG overlay; implement a `FlickHostAdapter` talking to Blood SQLite APIs. | **Seamless.** Same-origin (no CORS, untainted WebGL textures), FLICKLONG owns UI shell, SQLite storage & `rev` concurrency, light theme, CC BY attribution, zero runtime Node/pnpm/Next server needed, zero Topview cloud calls. |
| **B. Sidecar Next.js Studio in an iframe** | Run Topview's Next standalone server on `127.0.0.1:3002`, iframe `/?draft=...`. | Not recommended: separate process to supervise, separate draft storage outside FLICKLONG project DB, stock workbench has dark Topview chrome + Topview Canvas login buttons + devtools dock, and cross-origin iframe has **no postMessage API** to control it (would need a patched bridge). |
| **C. Headless `topview-3d-cli` subprocess on Blood** | Blood spawns `python -m topview_3d_cli ...` (stdlib `argv_command`) to build `.topview-3d/` projects and render PNG contact sheets. | Useful **complement** for agent-driven scene generation & offline batch verification (`evaluate`, `inspect views`), **not** for interactive manual blocking (renders only 1–9 PNGs per call, ≤1024 px, CPU SwiftShader slow; no interactive UI). |
| **D. Remote Topview cloud MCP / OAuth export** | Connect to `https://mcp-3d.topview.ai` / `mcp-browser.topview.ai`. | Avoid: requires external accounts/OAuth, uploads user scenes to third-party cloud, unnecessary when our own RunPod/OpenAI/pod pipelines already do image & video generation. |

---

## 3. Phase-1 integration — what is implemented and live now

### 3.1 Entry points on Canvas
- **`+` rail menu → `3D Stage Scene`** — creates a default blockout scene (1 main camera + 1 mannequin character at origin, 5s timeline @ project fps, project aspect ratio, light neutral sky) and opens the 3D editor.
- **Blank canvas right-click → `New 3D Stage scene`** — same, placed at cursor world position.
- **Image card right-click → `Convert to 3D scene`** — creates a `stage_scene` card beside the image card, stores `source_node_id`, and draws a `lineage` wire from the source image to the 3D card. Opens the 3D editor. (This is the manual-entry equivalent of Flick's Convert to 3D; automated VLM image→ops is Phase 2 below.)
- **`stage_scene` canvas card** — light poster card (`stageSceneCardHtml` in `cv_nodes.js`), shows cover thumbnail (saved automatically by `<DirectorStudio>` via `adapter.saveThumbnail`), `Direct Scene` + **`Open in 3D Stage`** button, camera count & `rev`. Opens on **double-click**, the **Open in 3D Stage** button, or context menu **Open in 3D Stage**.

### 3.2 Editor overlay (`server/web_static/js/stage3d_overlay.js`)
- Full-viewport light overlay `#flk-stage3d-overlay` (`z-index: 1200`, `data-pod-ui`), lazy-loads `/stage3d/stage3d.mjs` + `/stage3d/styles.css` + `/stage3d/integration-light.css`.
- Top host bar (light):
  - Status pill: `Ready · rev N`, `Saving…`, `Saved · rev N`, `Unsaved changes…`, progress % during render, or error reason.
  - **Camera dropdown** — pick which camera `Capture Still` and `Record Camera Take` use.
  - **`No labels`** (default checked) and **`No grid`** (optional) — temporarily call `store.updateEnvironment({ characterLabelsVisible, groundVisible })` during render and restore your viewport settings in `finally`.
  - **Resolution** (`540p` fast, `720p` default, `1080p`) and **take duration** (`2s`, `5s` default, `10s`).
  - **`Capture Still`** — calls `stage.previewFrame({ cameraId, width, height, frame, userKeys, userKeysEnabled, chainCameraMotion })` → returns PNG Blob directly → posts to Blood `POST /api/v1/stage-scenes/{id}/export-still` → saves full-resolution PNG (no 1600 px downscale) under `data/media/stage_takes/`, creates a **`takes` row (`kind='frame', status='succeeded', model='stage_3d_render', shot_id=''`)** + `take_extras` + `meta_json`, and places a **`gen_frame` node on canvas beside the 3D card with a `lineage` wire in one undo group**.
  - **`Record Camera Take`** — calls `stage.recordRange(...)` over the chosen frame span → deterministic CFR render via WebCodecs → Blob (`video/mp4` H.264 in Chrome with WebCodecs, fallback `video/webm` VP9) → posts to Blood `export-video` → Blood runs `ffmpeg` to **universal H.264 `yuv420p` `+faststart` MP4** (probes duration with `ffprobe`), extracts poster JPEG, creates a **`takes` row (`kind='video', status='succeeded', model='stage_3d_video'`)** and places a **`gen_video` node on canvas with a `lineage` wire** in one undo group. Includes a **Cancel** button backed by `AbortController`.
  - **`Save & Close`** — flushes `session.save({ captureCover: true })` (which persists document + FCurves and uploads cover thumbnail), unmounts React root (disposing WebGL contexts), removes overlay and refreshes canvas data so new takes and cover poster appear immediately.
- **Autosave:** `autoSaveIntervalMs: 4000` → `adapter.saveDocumentState` → `PUT /api/v1/stage-scenes/{id}` with `base_rev` optimistic concurrency. Stale rev returns `409 stage_rev_conflict`; adapter refetches latest `rev` and retries once (safe for single-user multi-tab). Reopening any card later loads the exact saved `doc_json` + `fcurves_json` from SQLite.
- **Persistence & privacy:** document JSON is stored in `stage_scenes.doc_json`, **never** in `canvas_nodes.body` (so `nodePrompt`, search and inspector never show raw JSON). Zero Topview cloud routes or UI (`listTopviewCanvases`, `uploadToTopviewCanvas`, `topviewCanvasAuthorized` omitted).
- **Keyboard isolation:** while `#flk-stage3d-overlay` exists, FLICKLONG's global canvas `keydown`/`paste` handlers return early so typing, gizmo shortcuts or `WASD` camera moves never create/delete canvas nodes. Escape closes the 3D overlay only when no inner Topview dialog/menu portal is open.

### 3.3 Blood & database surface
- **Migration v12** (`schema.blood`): `stage_scenes` (15 columns: `id, project_id, scene_id, canvas_id, canvas_node_id, name, doc_json, fcurves_json, rev, thumb_path, cover_take_id, source_node_id, camera_count, created_ns, updated_ns`). `CanvasPayload` gains optional `stage_scenes: Vec<StageSceneMetaRow>` (metadata only — heavy `doc_json` never sent on canvas polls).
- **Routes** (`server/stage_api.blood`, rids `520–526`, `dispatch_stage_ext` in `api_ext.blood` band `520–534` before `rid >= 440`):
  - `520 GET /api/v1/projects/{id}/stage-scenes`
  - `521 POST /api/v1/projects/{id}/stage-scenes` (creates row + `stage_scene` canvas node + optional source `lineage` edge)
  - `522 GET /api/v1/stage-scenes/{id}`
  - `523 PUT /api/v1/stage-scenes/{id}` (rev check, syncs `canvas_nodes.title` on rename)
  - `524 POST /api/v1/stage-scenes/{id}/thumbnail`
  - `525 POST /api/v1/stage-scenes/{id}/export-still`
  - `526 POST /api/v1/stage-scenes/{id}/export-video`
- **MIME additions** (`mime_for_path`): `.wasm` → `application/wasm`, `.glb` → `model/gltf-binary`, `.woff2` → `font/woff2` (needed for Draco WASM, character GLBs and fonts).
- **Vendored static bundle:** `server/web_static/stage3d/` (~6.9 MB total: `stage3d.mjs` ~2.86 MB lazy-loaded only on open, `styles.css` ~127 KB, fonts, Draco decoder, builtin CC-BY assets ~1.8 MB, `LICENSE`, `NOTICE`, `BUILD-INFO.json`).

### 3.4 Rebuilding the prebundled 3D bundle
Runtime stays zero-build; you only rebuild the vendor bundle when upgrading Topview:
```bash
export PATH="$HOME/.local/node/bin:$PATH"
node scripts/build_stage3d.mjs            # clones pinned commit into data/tmp/stage3d-src
# or: node scripts/build_stage3d.mjs /path/to/topview-3d-builder
```
- `scripts/stage3d_entry.jsx` — React mount wrapper exporting `mountStageStudio`, `createInitialDraft`, `makeEmptyDraft`, `setDefaultDracoDecoderPath('/stage3d/draco/')`.
- `scripts/stage3d_light.css` — copied to `integration-light.css` (edit + `cp` to `server/web_static/stage3d/` for instant CSS-only tweaks).
- Build deps and clone live under gitignored `data/tmp/` (`stage3d-build-deps`, `stage3d-src`); npm packages pinned (`react@18.3.1`, `three@0.184.0`, `mediabunny@1.56.3`, etc.).

### 3.5 How 3D outputs plug into FLICKLONG's AI pipeline today
Once exported, 3D stills and videos are **ordinary FLICKLONG `takes` on canvas**, so every existing tool works without new generation code:
1. **3D still (`gen_frame` node) → photoreal restyle:** right-click still → **Edit & Merge / Change Style / Inpaint / Adjust Color & Light** (`stage-edit`) or wire still into an Image panel (`identity` wire — our auto-ref-insert attaches it!). The 3D blockout locks composition, poses and perspective; the image model supplies real characters, set dressing, lighting and film look.
2. **3D still → image-to-video start frame:** use the still as **Start Frame** in the Video panel (`h3-pod-video`, `ltx-pod-video` etc. — `start_ref_path` / `source_take_id` / `start_frame` edge). Tip: pass `start_ref_path` or `start_frame` edge explicitly because `start_frame` has cardinality 1 per target node.
3. **3D camera MP4 (`gen_video` node) → motion reference for video models (`h3-pod-ref-video` Omni):** the 3D render supplies exact camera movement and character blocking while the AI model renders real visuals.
   - **Code-verified gotcha:** `resolve_video_media_refs` only reads **`p.refs`**, not `motion_ref` canvas wires. Always pass explicit `refs` in the video panel / run body: `[{ node_id: videoNodeId, path: "", role: "motion_ref", kind: "video" }]` (or open the video node's `Video ›` / Motion Reference flow which populates refs). Only `h3-pod-ref-video` accepts video refs (`400 video_refs_unsupported` on others). Pod Omni refs hard-limit to 15 s max / 0.25 s min — our default 2–5 s takes fit cleanly.
4. **Canvas hygiene:** because exported stills are normal `gen_frame` nodes, our existing "wire/drop image into image gen auto-adds refs" and "AI refine inline two-step" features compose with 3D captures naturally.

---

## 4. Licensing & attribution (verified in `LICENSE` / `NOTICE` / `builtin-assets/NOTICE`)

- **Code, schemas, docs:** Apache License 2.0 — commercial use and modification allowed, no copyleft. We ship `LICENSE` and `NOTICE` inside `server/web_static/stage3d/` and `BUILD-INFO.json` with commit/version. Keep them when redistributing.
- **Trademarks (Apache §6):** no right to brand our product with "Topview" as our trademark. Our UI brands the feature **FLICKLONG `3D Stage`** (FLICKLONG light theme, FLICKLONG card styling); "3D Builder" inside library chrome or origin mentions ("Scene3D engine (Apache-2.0)") are descriptive origin/use permitted by §6. Hide/omit Topview cloud buttons (`listTopviewCanvases` omitted) and external tutorial link (hidden in light CSS).
- **Built-in assets (4 mannequin GLBs, 121 pose JSONs, 121 covers, manifest): CC BY 4.0.** Required attribution string is **visibly rendered in our overlay footer** and shipped in files:
  `Scene3D built-in assets © Topview, CC BY 4.0` (link `https://creativecommons.org/licenses/by/4.0/`). If we modify or repack poses/models, mark changes. Keeping CC BY attribution is a small, clean requirement; replacing with CC0 Kenney/Quaternius props & rigs (Phase 2) further reduces attribution surface on props.
- **Fonts:** Instrument Sans & Darker Grotesque (SIL OFL 1.1) — OFL `.txt` license files copied into `server/web_static/stage3d/fonts/`.
- **Mediabunny:** MPL-2.0 (bundled by builder, unmodified upstream code) — covered by builder `NOTICE` + our shipped `NOTICE`.

---

## 5. Recommended next phases (ranked by value vs effort)

### Phase 2A — LLM "Build scene from text" and true Image → 3D (high value, medium size)
Topview's local "AI builds scenes" is just an LLM writing primitive/character/camera operations — we already have a working LLM (`kimi-k3.2-flash` on `https://api.kimi.com/coding/v1` with `temperature: 1`).
- **Keep `llm_key` on Blood** (never browser). Add `POST /api/v1/stage-scenes/{id}/ai-build` on Blood (`stage_llm` helper or extend `ai_refine` LLM call):
  - Input: `{ instruction, source_image_url? (for Convert to 3D from image), current_summary, apply_mode: 'replace'|'add' }`.
  - Prompt model to emit **strict JSON ops** from a small whitelist, using catalog IDs from `builtin/manifest.json` (4 character ids, 121 pose ids, 5 primitive kinds) — never free-form code or Three JS expressions:
    - `add_primitive { kind, size:[w,h,d], color, position:[x,y,z], rotationDeg:[x,y,z] }`
    - `add_character { library_id | preset, position:[x,y,z], rotationYDeg, color, pose_id? }`
    - `add_box_group` / furniture helpers (table = box top + 4 box legs — builds chairs/tables/walls/desks out of primitives)
    - `add_camera { name, position, lookAt, fov }` + `camera_motion { preset_id }` or FCurve keyframe track
    - `move` / `remove` / `set_pose` for incremental "add a second camera behind him" refinements.
  - Validate on Blood (whitelist, ≤80 nodes, positions clamped to ±100 m, finite numbers only, valid manifest ids) and write into `stage_scenes.doc_json` (rev-guarded SQL transaction) — or translate ops in browser into Topview `DraftNode` JSON + FCurves (share one pure ops translator module tested against golden samples in `editor/docs/samples/*.json` or `docs/topview-3d-cli.md` entity ops format).
  - Optionally run `topview-3d-cli evaluate` / `inspect nodes` as an **optional offline verifier** (`pip install ./agent` into a venv under `data/`, only if user enables it — core integration stays dependency-free).
  - For **Image → 3D**: send source image (`data/media/...` local disk path → base64 data URL, same-origin — never external URL fetch) to a **vision-capable LLM**. *Verify first:* check whether the configured Kimi Coding endpoint/model supports `image_url` vision inputs (text refine was verified; vision support on that endpoint is untested — fall back to OpenRouter/OpenAI vision key in Settings or local Qwen-VL via Ollama if needed). Emit grey proxy boxes first (instant feedback on canvas card), then refine to named primitives/poses — mirrors Flick's progressive blockout flow (`3d.md` §3.7) without copying Flick's Modal service.

### Phase 2B — Rich CC0 prop library + custom GLB upload (medium value, small–medium size)
- Download verified **CC0** furniture/architecture/prop GLBs (Kenney furniture/city kits, Poly Haven props) into `server/web_static/stage3d/props/` (with `props_manifest.json` + `CREDITS`), extend `makeAssetProvider` in `stage3d_overlay.js` so `searchAssets({kind:'prop'})` returns `PropLibEntry` items with `file`/`modelUrl` pointing to local prop GLB URLs and `coverUrl` thumbnails. Note non-Draco GLBs load through `GLTFLoader` directly; if any prop uses Draco, `/stage3d/draco/` is already served.
- User custom GLB upload: extend `kind_for_asset_file` (`store_assets.blood:108`) to accept `.glb` (`kind = "model"`) with `glTF` v2 magic-byte + size check and `model/gltf-binary` MIME, store under `data/media/stage_models/`, and merge user models into adapter `searchAssets` / `resolveAssetUrl`. Set `metadata.rig: "mixamorig"` explicitly on custom character nodes (builder defaults `assetSource: 'user'` to `ual1` rig otherwise — verified gotcha).

### Phase 2C — Skeletal walk/run/idle motion + Multi-camera takes + Editorial cut export (medium)
- **Motion FBX library:** source permissively licensed Mixamo-format FBX walk/run/idle clips, serve under `/stage3d/motions/` (static), include `motion` entries in `searchAssets({kind:'motion'})` and `resolveAssetUrl`. Engine's `MotionPlayer` (`FBXLoader` + Mixamo retarget) already plays them via `timeline.animation.motionClips` + `asset.motionPath`. Confirm `listAssetFacets('motion')` returns categories so motion browser populates.
- **Multi-camera batch button** in our overlay header (`Record all cameras`): loop `stage.recordRange` over each camera node sequentially and insert each MP4 on canvas as `Camera 1 / Camera 2 …` — gives Flick's multi-camera result as separate cards (FLICKLONG style).
- **`Record Cut Sequence` button** using `api.stage.recordSequence` with `content.editorial.sequences` — exports Flick-like edited multi-shot video straight to one canvas video node.

### Phase 3 — Camera rigs & phone control (larger)
- Add Flick-style `cam-path` helpers (path curve → `camera.lookAt` FCurve track + `pathMotionClips` or baked `cameraMotionClips` preset ops).
- Phone control: `/cameraman` mobile page (served by SPA/static fallback) + Blood HTTP session state (`stage_cam_sessions` KV or table) + phone posts orientation/joystick deltas → desktop overlay polls & calls `api.stage.beginCameraPilot` / `applyLiveCameraPose` / `applyLiveCameraFov` (or `beginFollow` for walk paths) → record to takes. HTTP polling at 10–15 Hz is simpler than WebRTC signaling and works over LAN without STUN.

---

## 6. Verification summary (all actually run on this machine)

- **Blood gates:** `blood check .` ok; `blood lint .` exit 0 (advice-only); `blood test` **142 passed / 0 failed** (including `server/stage_api_tests.blood` covering CRUD, `rev` 409 conflict via HTTP `PUT`, thumbnail route, `export-still` PNG take + `gen_frame` node + `lineage` wire + `canvas_payload` inclusion). `blood build server.main` succeeded and was deployed to `bin/flicklong-server` and restarted on port `8080` (migration v12 applied cleanly to `data/flicklong.db`).
- **Real headless Chromium E2E (isolated server & DB, zero cloud spend):**
  - Created 3D scene → `stage_scene` card created and editor overlay mounted `<DirectorStudio>` → reached Ready.
  - **0 external (non-localhost) network requests** during entire 3D session.
  - `Capture Still` → PNG take (`status='succeeded'`) + `gen_frame` canvas node; PNG served HTTP 200 (`image/png`) and visually verified clean (no character label with `No labels` checked).
  - `Record Camera Take` (2 s @ 540p) → WebCodecs render + Blood ffmpeg transcode → H.264 `.mp4` take (`duration_ms ≈ 2041`), `gen_video` canvas node, HTTP 200 `video/mp4`.
  - `Save & Close` → cover thumbnail saved to `stage_thumbs/`, `Save` flushed to SQLite; full browser reload → card present with poster thumbnail and camera count; DB persisted scene loads cleanly.
  - Screenshots inspected visually to confirm light theme chrome (white top bar, left rail, right inspector, coral accents).

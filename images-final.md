# Images Final — Image Generation, Story AI Skills, Linking & Scale for a 2-Hour Feature or Web Series

> **Scope decision from the user:** Focus on **image generation** now. Also fix how **Story, Storyboard and Scene Canvas** link to one another, add **management features for 1,000 scenes and many shots**, support **Hollywood-style 2-hour features and web series (with episodes)** with end-to-end continuity, use **AI agent prompt refinement** (model-aware, reference-aware, adding creativity & detail), refine **Story** with assigned **Director / Acting / Dialogue skills** researched from GitHub, remove the **rightmost vertical toolbar**, and put **Settings** in the top bar.
>
> **What runs image generation in this release:**
> 1. **RunPod Public Endpoints (Model APIs)** — existing 14 image models (Flux Schnell/Dev, Kontext, Qwen T2I/Edit/Edit-2511, Seedream 4 T2I/Edit, Nano Banana Pro/2 edit, P-Image T2I/Edit, Z-Image Turbo, Wan 2.6 T2I), keeping the earlier requirement: per-image cost visible in model dropdowns and on Run.
> 2. **MiniMax H3 Image on RunPod Serverless** — runs on **your RunPod Serverless ComfyUI endpoint** with our built-in H3 Image ComfyUI graph (native T2I and multi-reference edit with up to **16 reference images**, 4 MP 32-aligned grid). It is **not** a RunPod Public Endpoint slug, so it uses RunPod's Serverless `/run` + `/status` API on an endpoint ID you configure in Settings (`runpod_h3_ep`, falling back to `runpod_img_ep`).
> 3. **Local offline models** stay as honest `$0` previews (`Studio Concept Art`) and local post-ops (Adjust Color & Light, Lanczos Upscale, chromakey Remove Background).

> **What is intentionally deferred (per user instruction "we will implement video and runpod features later"):**
> - Video *generation* execution upgrades and the **auto-provisioned RunPod Pod lifecycle / network volume / idle auto-delete** machinery from `runpod-integration.md` (Slices 1–4) are **not implemented in this pass**.
> - Video **prompt text refinement** *is* included now, because you asked: *"when I write prompt in image or video generation use AI agent to refine it."* It refines prompt text only — clicking it never submits a video job.
> - A working `minimax-h3-image` render requires a RunPod Serverless endpoint whose container actually contains ComfyUI `v0.44.1` (or newer with H3 Image core nodes), the H3 Image weights (`minimax_h3_image_pruned_int8_convrot.safetensors`, `qwen3vl_32b_minimax_h3_int4_convrot.safetensors`, `minimax_h3_image_vae_fp16.safetensors`), and enough VRAM (RunPod's official guide uses an **80 GB GPU** for 16 MP; our default is the 4 MP grid). Until an endpoint ID + RunPod API key are saved in Settings, the H3 model appears in the dropdown with its cost and a clear `Set RunPod key / H3 endpoint` unavailable label rather than silently falling back to another model.

---

## Part A — Audited gaps: Story, Storyboard & Scene Canvas linkage

Before this work, the three views shared a project and a `scene_id` key in SQL, but behaved like three partially disconnected apps.

### A.1 What already existed (kept intact)

- **Scene ↔ Canvas:** 1:1 link (`canvases.scene_id`, `get_canvas_by_scene`, `GET /api/v1/canvases/by-scene/{sid}`). `create_scene_full` auto-creates the canvas. Story scene menus had an `Open canvas` action, and `window.__appActions.openScene(sceneId)` switched to the Canvas tab.
- **Scene ↔ Story script:** `script_lines.scene_id` and a hidden `kind: 'scene'` script line synced with `scenes.heading` (`sync_heading_script_line`, `split_scene_at_line`). Story renders scene cards `.st-scene[data-scene-block]` with editable `.st-sc-heading` inputs and script lines `.st-line[data-line-id][data-scene-id]`.
- **Scene ↔ Storyboard:** `shots.scene_id`, Storyboard `<tr class="sb-scene-hdr" data-scene-hdr>` group headers, sequential scene index labels (`1`, `2`…) so shot numbers `1.1` never collide even when seed scenes share `scene_num` across acts.

### A.2 Linkage gaps that were missing or broken (now addressed)

| Gap | Evidence (pre-implementation audit) | What this release adds |
|---|---|---|
| **L1 — Story had no scene-linked note blocks** (`story_blocks` lacked any `scene_id` field or join) | `CreateBlockBody` had `{kind, text, level, table_json, after_block_id}` only (`store_story_blocks.blood`); a note sat before/after the global `script` anchor block and could not belong to Scene 47. | New side table `story_block_scenes(block_id PK, project_id, scene_id)`; `CreateBlockBody.scene_id`; `StoryDocOut.block_scenes` list; `POST /api/v1/story-blocks/{id}/scene-link` to link/unlink. Story renders a scene's linked notes **inside that scene card** as normal editable block textareas (reusing existing debounced save + undo) and `+ Note` quick button on every scene header. Blocks linked to scenes outside the current Story window stay visible at top level with a scene jump chip so notes never vanish. |
| **L2 — No bidirectional Story ↔ Storyboard jumps** | Storyboard scene header had only `Plan shots`, `Make storyboard`, `⋯`; Story scene menu opened Canvas but not the corresponding Storyboard scene; Storyboard could not open the linked script location. | Story scene headers get **`Board`** and **`Canvas`** buttons; Storyboard scene headers get **`Script`** and **`Canvas`** buttons. All three views use shared `scene_links.js` (`openSceneInStory`, `openSceneInStoryboard`, `openSceneInCanvas`), which handle cross-tab switching, pending handoff via `sessionStorage` + CustomEvents (`flick:story-jump`, `flick:sb-jump`) with timestamp de-duplication, expanding the target Story window or Storyboard page, and scrolling + flashing the exact scene/line/shot row. |
| **L3 — Canvas could not reliably open "this one scene" when in multi-scene scope** | `openScene` in `app.js` set `S.activeSceneId` but **did not reset `cvFilters().sceneMode`** — if user had selected `All scenes in film` or `Custom scenes`, clicking `Open canvas` landed back in multi-scene scope. Canvas filter bar also had **no active-scene dropdown** (`#cv-tb-scene-lbl` was read-only text), and `flick:locate-node` ignored `sceneId`-only events without a `nodeId`. | `app.js` `openScene` now resets `S.cvFilters.sceneMode = 'active'` and clears `query`, persists `active_scene_id` best-effort, and refreshes Canvas directly when already on the Canvas tab (previously calling `switchTab('canvas')` always re-rendered via tab switch — now both paths work cleanly). Canvas `#cv-filter-bar` gains an **active-scene `<select>`**, `‹` / `›` prev/next scene buttons, and **`Story`** and **`Board`** jump buttons plus **`Scenes`** (Scene Manager). |
| **L4 — Story dropped `canvas_id` and fetched heavy data it never used** | `loadStoryData` fetched `SceneDetailBundle` per scene (returning `shots: Vec<ShotView>` + `coverage` + heavy prompt compilation) and then **discarded** `canvas_id` and `coverage`, keeping only `{scene, lines, shots}`. Script mode never rendered `shots`. | New lightweight `/script-window` endpoint returns `SceneRow`s + `script_lines` for a scene window in **one HTTP request** plus `canvas_links` (`scene_id → canvas_id` map from one `canvases` query). Story keeps `canvas_id` on each `S.storyData` entry. |
| **L5 — Storyboard text/entity filters searched only loaded pages in paged mode** | Previously Storyboard loaded *everything* client-side so client filters worked only by brute force; naive client-side pagination would make search find only page 1. | Paged Storyboard sends `q` (scene heading/location/synopsis **and** shot text match via preloaded shot rows grouped by scene) plus `episode_id` and `act_id` to `/storyboard/page`, so search and filters run across **all 1,000+ scenes on the server**, not just the visible page. |
| **L6 — Global scene numbers drifted when filtering or paging** | `scene_num` is not unique across acts in seed data (audit), and `scriptSectionHtml` computed label as `String(idx + 1)` from the array passed in. Naive windowing would renumber page 2's scenes `1..40` again. | Global scene label map built from full ordered `sceneIndex` (`ord, scene_num, id`) is used for Story scene numbers in windowed mode and Storyboard film-global scene labels in paged mode, so Scene 41 on page 2 is labeled **41**, never **1** again. Reorder operations always build `ordered_ids` from the **full** scene index, never the window subset. |

---

## Part B — Audited scale gaps for 1,000 scenes and many shots (and management architecture)

A Hollywood feature script typically has 60–120 scenes, but production boards, coverage passes, multi-unit shoots, pre-visualization boards, and multi-episode series (e.g. 10 seasons × 10 episodes × 40 scenes = **4,000 scenes**) easily reach **1,000+ scenes and 20,000–50,000 shots** inside one shared canon project. Audit measurements showed current code breaks well before that:

### B.1 Measured bottlenecks before this release

1. **Story load was O(N) HTTP fan-out + O(N×lines) DOM bloat:**
   - `loadStoryData` fetched scene pages (`limit=500`), then called **`GET /api/v1/scenes/{id}` for every scene** in batches of 12. For 1,000 scenes that's **84 sequential batches of detail requests** (~83 batches after first two list pages), each computing `ShotView`s and coverage server-side (each `ShotView` itself runs 10+ SQL queries — `build_shot_view` calls `get_project`, `get_scene`, 3× `take_asset_path_or_latest` (each up to 2 queries), `COUNT(*) takes`, and `shot_prompt_text` which queries characters, costumes and locations).
   - DOM: ~`12·S + 7·N_lines + T_ticks` elements → for 1,000 scenes and 20,000 lines = **~153,000 elements**, then `sizeAllTextareas` does `scrollHeight` layout reads on **20,000 textareas** synchronously. Outline rendered 1,000 tick buttons and called `getBoundingClientRect` on every anchor per scroll frame.
   - `findLineInData` scanned all scenes and lines linearly **on every keystroke**.
2. **Storyboard loaded and rendered everything before showing a single row:**
   - Sequential cursor loops fetched up to 60 pages of shots (`limit=400`, max ~24,000 shots) and scenes (`limit=500`) before first paint, plus up to 96 `/scenes/{id}` detail calls for line-count metadata.
   - `list_shots_view_page` cursor uses `film_ord > after_ord` with **no `(film_ord, id)` tie-break** — if two shots share `film_ord`, shots at page boundaries can be **skipped**.
   - `tableHtml` repeatedly re-sorted all shots (`allShotsOrdered()`) inside per-scene/per-shot loops, and the 3.5s active-job interval re-ran the whole download loop.
3. **Canvas multi-scene scope fired up to 1,000 parallel requests and loaded every node into DOM & video pool:**
   - `loadCanvasData` ran unbounded `Promise.all` of `/canvases/by-scene/{id}` over all `visibleSceneRows()`.
   - Each `CanvasPayload` also queried **`take_extras` for the entire project** per canvas (`store_canvas.blood`) — multiplying payload size by scene count in multi-canvas view.
   - `applyCamera` only applied CSS transforms and never culled DOM nodes; all cards and pooled `<video>` elements stayed mounted even when thousands of nodes were offscreen.
4. **List/aggregate N+1 in `/scenes` tile endpoint:**
   - `scene_tiles_page` runs 3 SQL queries per returned scene tile (shot count, done count, cover take), so `loadBundleAndScenes` fetching 1,000–3,000 scene tiles executes thousands of SQL queries.

### B.2 Scale architecture implemented in this release

| Layer | Design & guarantees |
|---|---|
| **Side tables only for new metadata** | Zero `ALTER TABLE` on existing tables and zero new fields on `ProjectRow`/`SceneRow`/`StoryBlockRow` — all SQL `@derive(sql.Row)` structs keep exact `SELECT` column matches (Blood's strict `sql.Row` rule). New tables in **migration v9**: `episodes`, `scene_episodes`, `story_block_scenes`, `project_series_meta`, with indexes on `(project_id, ord)`, `episode_id`, `scene_id`. |
| **Lightweight scene index (`rid 470`)** | `GET /api/v1/projects/{id}/scenes/index` returns compact scene metadata (`id, act_id, episode_id, ord, scene_num, heading, location_name, time_of_day, status, synopsis`) with **zero shot/cover queries** (`total`, `total_all`). Used by Story outline/jump/search, Storyboard jump paging, and Canvas navigation. 1,000 rows of small JSON is tiny (~150 KB) and fast. |
| **Story windowed script (`rid 471`)** | `/script-window?start_index=&limit=&episode_id=&act_id=` slices the ordered scene list in Blood and returns `scenes` + `lines` (queried only for the window's scenes — default **40 scenes/window**, selectable **20/40/80**) + `canvas_links` in **one HTTP response**. Story toolbar shows `Scenes X–Y of N` with Prev/Next, window-size selector, episode filter, Jump-to-scene dialog, and an outline flyout **search box that searches all 1,000 scenes** and jumps straight to the right window. `S.storyData` keeps full save compatibility (`lineDirty`/`blockDirty` maps + `focusout` flush before window change). |
| **Storyboard scene-page pagination (`rid 472`)** | `/storyboard/page?page=1&page_size=25&episode_id=&act_id=&status=&q=` paginates by **scenes** (page sizes `10 / 25 / 50 / 100` scenes), returning `scenes` plus full `ShotView` objects built by a **batch `ShotView` builder** (`build_shot_views_batch` in `store_shots.blood` — preloads project, scenes, characters, locations and takes once per page instead of per shot). Returns `total_scenes`, `total_pages`, `page`, `start_scene_index`. Used automatically when project has **> 50 scenes** (≤ 50 scenes keep the existing full-load path so small projects behave identically). Storyboard never overwrites global `S.sceneTiles` with a page subset. Page-number pagination avoids `film_ord` cursor tie-skips. |
| **Scene Manager (`rid 473` + UI `scene_manager.js`)** | Dedicated full-screen light manager (`Scenes` button on Story, Storyboard and Canvas toolbars, project menu, command palette). Server-side search, episode/status filters, sort (`ord`, `scene_num`, `runtime_desc`, `shots_desc`, `issues_desc`), "Only scenes with continuity issues" toggle, page sizes 25/50/100, summary totals across **all filtered scenes** (not just page): total runtime vs target runtime and open issue count. Columns show lines, shot count, frame/video completion counts, real estimated duration, issue badge, and one-click **`Story` / `Board` / `Canvas`** open buttons per row. Bulk actions: `Set status`, `Move to episode` (also updates `act_id` to episode's act so Act and Episode filters never disagree), `Renumber sequentially` (scoped to selected episode or entire project — eliminates duplicate `scene_num` across 1,000 scenes), and `Stage missing frames` (max 50 scenes per request, chunked automatically by UI, uses existing `stage_items_full` so **approval policies and daily budget caps apply**, skips shots that already have frames or non-failed in-flight frame jobs so re-clicking never duplicates work). |
| **Canvas bounded multi-scene load + DOM viewport culling** | `loadCanvasData` loads scene payloads in **chunks of 8 concurrent requests** instead of unbounded `Promise.all` and caps multi-scene scopes (`all`/`act`/`custom`) to **50 scenes per load** with a visible filter-bar notice and pointer to Act filter / Scene Manager — so switching to `All scenes in film` on a 1,200-scene project never fires 1,200 simultaneous requests or freezes the browser. Separately, `syncNodesDom()` performs **DOM-only viewport culling** (0.6-viewport margin, exempting focused inputs, active drags and small selections): offscreen cards and pooled `<video>` entries are removed from DOM on pan/zoom via a coalesced `requestAnimationFrame` pass. Crucially, `visibleNodesForRender()` is **not** culled, so minimap, fit-to-screen, marquee/wire drawing and `flick:locate-node` still see the full loaded index. |

---

## Part C — Feature film vs Web series (episodes) and full-movie continuity

### C.1 Why episodes live inside one project (not separate projects)

Hollywood continuity across a series requires **one shared canon**: the same cast bibles (`characters` with `appearance`, `canonical_block`, `personality`), costume wardrobe matrix per Act/Episode, location bibles and compass plates, prop bibles and prop states, visual style presets, palette, lens kit, and agent memory. Putting episodes as entities **inside one `project_id`** means every episode inherits that single canon automatically — no cross-project bible copying or drift.

Model:
- `project_series_meta(project_id PK, project_kind 'feature'|'series', target_runtime_minutes)` — default `feature` / `120` minutes. Feature films track total film runtime against a 120 min target; web series track per-episode targets (`episodes.target_minutes`, default 45 min) plus season/series totals.
- `episodes(id, project_id, season_num, episode_num, title, logline, status, target_minutes, act_id, ord, rev, created_ns)` — each episode has its own `act_id` (auto-created home Act named `Episode N` on creation if caller didn't supply an act) so **existing Act-based ordering, Storyboard grouping and Act filters keep working**, while `scenes` are linked via `scene_episodes(scene_id PK, project_id, episode_id)`.
- **Single effective episode membership rule** (used identically in episode scene counts, `/scenes/index`, `/script-window`, `/storyboard/page`, `/scene-manager`, and continuity filtering): a scene belongs to `scene_episodes.episode_id` when an explicit link exists; otherwise (no explicit link row) a scene falls back to the episode whose `act_id == scene.act_id`. Scenes in an episode's home Act therefore show up under that episode even if created via an older Add-scene flow.
- Deleting an episode **never deletes scenes, shots, script lines or canvases** — it unlinks them (or reassigns to a `move_to_episode_id` you choose) and leaves scenes safe. Creating a scene inside an episode (`POST /episodes/{id}/scenes`) uses the episode's act, creates its 1:1 canvas automatically, and links it to the episode. Switching a feature project to `series` via `PATCH /projects/{id}/series` automatically creates **Episode 1** and links unlinked scenes in the first Act so existing material appears under Episode 1 immediately rather than disappearing.
- UI entry points:
  - **New Project modal** now has **Feature film / Web series (episodes)** format buttons, target runtime input, and initial episode count input (default 8 for series, up to 200). Series creation sets series meta and creates episodes 1..N in one flow.
  - **`Episodes & web series format…`** modal (project menu, Scene Manager `Episodes…` button, Story `Series/Feature` toolbar button): switch feature/series kind, edit target runtime, create/rename/retarget episodes inline (saved on change), add scenes directly into an episode, view scene count & estimated runtime vs target per episode, delete episodes with two-click confirmation (label explicitly promises scenes are kept), and jump to an episode's scenes on Storyboard. Episode title/episode-number filter dropdowns also appear in Story and Storyboard when episodes exist.

### C.2 Continuity & consistency across a complete 2-hour movie or multi-season series

Existing continuity (`continuity_svc.blood`) had only four rules (`dialogue_fit`, 180° `axis` crossing, `missing_media` on done shots, adjacent-scene `time_of_day` on same location). It also didn't filter by episode and its findings had no navigation to the three views.

Expanded report & rules (all set-based / preloaded maps, bounded output at 1,500 findings so 1,000-scene projects never return multi-megabyte JSON):

| Rule kind | Category | Severity | What it catches across a full feature/series |
|---|---|---|---|
| `dialogue_fit` (existing) | `continuity` | `warn` (`high_count` legacy semantics preserved for test compatibility) | Shot too short to speak its dialogue naturally |
| `axis` (existing) | `continuity` | `info` | Unbridged 180° eyeline/axis flips between over-the-shoulder shots |
| `missing_media` (existing) | `continuity` | `warn` | Shot marked `done` with no frame or video take attached |
| `time_of_day` (existing) | `continuity` | `info` | Adjacent scenes in same location with different time of day and `cont_note != "time jump"` |
| **`canon_speaker`** (new) | `canon` | `warn` | Script speaker cue (`kind: 'character'`) with no matching name in the project's Cast bible (case-insensitive, ignoring parenthetical suffixes) — catches typos, unrenamed speakers, or uncast names |
| **`canon_location`** (new) | `canon` | `info` | Scene `location_name` not linked to a `locations` bible entry — offers `match_location` one-click auto-fix when a case-insensitive location name match exists |
| **`duplicate_scene_num`** (new) | `continuity` | `warn` | Duplicate `scene_num` values within the same act — offers **`renumber_scenes`** one-click fix that renumbers project scenes sequentially 1..N by `ord` |
| **`missing_board_shots`** (new) | `board` | `warn` | Scene has script text in Story but **0 shots on Storyboard** — Story/Board linkage drift surfaced directly, with `Board` jump button |
| **`missing_story_text`** (new) | `story` | `info` | Scene on Storyboard/Canvas with shots but **no script body lines** — surfaces board-only orphans to write in Story |
| **`episode_runtime`** (new) | `runtime` | `warn` | Episode estimated shot runtime deviates from its target by **> 20%** — catches pacing drift in web-series episodes (checked when scene/act filter not narrowed; also summarized per episode in `episode_summaries`) |

> **Honest boundary on continuity (unchanged principle):** metadata/script continuity checks catch canon name drift, scene numbering, missing script↔board links, axis/time-of-day flags, dialogue fit and runtime budget drift. Automated *pixel-level* face/costume identity QA scoring (VLM grading of generated frames against character sheets) is still not implemented; human take selection, character reference slots and `prop_states`/wardrobe bibles remain the visual consistency tools.

---

## Part D — MiniMax H3 Image on RunPod Serverless (architecture & graph)

### D.1 Why Serverless ComfyUI instead of Public Endpoints or Pods right now

- RunPod **Public Endpoints** (`api.runpod.ai/v2/{slug}/run` with `{input: {prompt, ...}}` Model API schema) are a fixed hosted catalog of 14 image slugs in FLICKLONG; MiniMax H3 Image is not one of those public slugs.
- RunPod's official guide for MiniMax H3 Image runs it on a **RunPod GPU with ComfyUI**. The fastest way to use that **without** building the auto-pod lifecycle now is a **RunPod Serverless ComfyUI endpoint** (your endpoint ID on RunPod Serverless, billed per GPU-second while workers run). Later, `runpod-integration.md`'s pod integration can target the **exact same graph JSON** via its gate proxy — so writing a clean `build_h3_image_api_workflow` now is reusable when pod work lands.
- Existing FLICKLONG ComfyUI serverless transport (`runpod_submit_with_images` in `gen_providers_http.blood`) already posts:
  ```json
  { "input": { "workflow": { "...API format ComfyUI graph..." }, "images": [{"name": "h3_ref_1.jpg", "image": "<base64 JPEG>"}] } }
  ```
  and polls `GET https://api.runpod.ai/v2/{endpoint}/status/{job_id}` with Bearer key, returning `RunPodJobReply` (`status`, `output.images[]` with `type: "s3_url" | "base64"`, `executionTime` ms). Our H3 graph's `LoadImage` inputs reference the exact `images[].name` values.

### D.2 Model catalog entry & cost display

- `id: "minimax-h3-image"`, `label: "MiniMax H3 Image (RunPod Serverless)"`, `provider: "runpod"`, `kind: "frame"`.
- Capabilities: `supports_t2i: true`, `supports_edit: true`, `max_identity_refs: 16`, `supports_start_frame: false`, `supports_negative: false` (H3 graph uses `ConditioningZeroOut` — never pass a negative prompt or fold "no X" prohibitions into positive text), `supports_seed: true`, `formats: "png,jpeg"`, 4 MP grid (`resolutions: "4mp"` — ratio dimensions come from H3's 4 MP preset table below rather than misleading `1k/2k` labels).
- Availability: `runpod_key` non-empty AND effective endpoint non-empty (`runpod_h3_ep` or fallback `runpod_img_ep`). Unavailable label explains what is missing. It is selectable in model dropdowns at all times (so user sees its cost & settings), and server rejects staging unavailable models with `400 model_unavailable` as with existing cloud models.
- **Cost shown in model selection & Run:**
  - Dropdown shows estimated per-image GPU cost (`~$0.06` from `cost_usd_micros: 60000`, `price_detail` `"~$0.06 GPU est. · per-second serverless GPU billing"`). It never displays `Free`.
  - On job completion, backend computes a better estimate from actual serverless `executionTime` (ms) × GPU hourly rate (`h3_gpu_hour_cents` in `settings_kv`, default `179` = $1.79/hr for A100 80 GB class per RunPod's H3 Image blog) and stores `cost_micros` on `take_extras` and `cost_basis: "gpu_seconds_estimate"` + `execution_ms` in `takes.meta_json`. It is labeled an estimate because RunPod serverless bills per GPU-second on the endpoint's chosen GPU tier and includes worker cold-start/boot time outside graph execution.

### D.3 Exact ComfyUI API graph (adapted from `runpod-integration.md` §8.2 / IV Studio `h3image`)

- Base nodes:
  - `UNETLoader` → `unet_name: "minimax_h3_image_pruned_int8_convrot.safetensors"`, `weight_dtype: "default"`
  - `CLIPLoader` → `clip_name: "qwen3vl_32b_minimax_h3_int4_convrot.safetensors"`, `type: "minimax"`, `device: "default"`
  - `VAELoader` → `vae_name: "minimax_h3_image_vae_fp16.safetensors"` (**image VAE**, not video VAE)
  - `MiniMaxH3ImageConditioning` → `clip`, `vae`, `prompt` (with `<Picture N>` legend when refs present), `width`, `height`
  - `ConditioningZeroOut` (`conditioning` = cond) for negative conditioning (no negative text)
  - `KSampler` → `steps: 6, cfg: 1.0, sampler_name: "euler", scheduler: "simple", denoise: 1.0`, `seed` from job, `batch_size` remains default 1 (multi-image `count` expands into N separate jobs in `stage_items_full` — H3 Image expects batch 1 and separate jobs give N distinct takes/seeds cleanly)
  - `VAEDecode` (samples from KSampler, VAE = image VAE) → `SaveImage` (`filename_prefix` per generation ID). Output ingested from `output.images` (base64 or `s3_url` download) and converted with `ffmpeg` to PNG (default) or JPG plus a 480 px thumbnail before `finalize_gen_success`.
- Multi-reference edit (up to **16** refs):
  - For ref `i` (1-based): upload JPEG bytes in `images` with `name = "h3_ref_<i>.jpg"`; `LoadImage` node with `image: "h3_ref_<i>.jpg"` → `ImageScaleToTotalPixels` (`megapixels: 4, resolution_steps: 32, upscale_method: "area"`) → `cond.inputs["images.image_<i>"]`.
  - Ordering: base image to edit first when `edit_mode` non-empty (or `base`/`edit_target` role), then character/identity refs, then style/environment/other refs. Prompt legend explicitly names `<Picture 1>` as base/edit target and describes each reference's role so edits preserve face/pose/identity (`<Picture 1>'s ... is preserved` pattern from IV Studio's H3 Image prompt guidance). Server also resolves explicit `StageItemIn.refs` (node_id / path) so panel refs reach the graph even when not wired as canvas edges.

### D.4 4 MP 32-aligned dimension presets

IV Studio / Comfy notes H3 Image is weak below 4 MP — so the graph defaults to 4 MP (32-multiples) and upscales reference inputs to 4 MP internally:

| Aspect | Width × Height |
|---|---|
| `16:9` | `2720 × 1536` |
| `9:16` | `1536 × 2720` |
| `1:1` | `2048 × 2048` |
| `4:3` | `2368 × 1760` |
| `3:4` | `1760 × 2368` |
| `21:9` | `3136 × 1344` |
| `2.39:1` (FLICKLONG default scope) | `3088 × 1280` |
| `2.35:1` | `3072 × 1312` |

Server snaps H3 jobs to these presets by `aspect_ratio` (or nearest ratio from requested W/H) so a caller passing 1280×536 doesn't accidentally stretch or send unsupported dimensions. H3 Image has its **own separate licence** from H3 video weights (`MiniMax-H3-Image Community License` — do not reuse video `fl2va` territory assumptions blindly). Before the first H3 Image generation, UI shows a one-time licence modal (`ensureH3ImageTermsAccepted()` in `prompt_refine_ui.js`) linking MiniMax's Hugging Face org, summarizing attribution (`MiniMax H3` label always shown) and commercial terms, and records acceptance version in `settings_kv` (`h3_image_terms_version`) via `POST /api/v1/h3-image/terms`. Server also enforces terms acceptance at `run-panel` and at job enqueue/run so API callers cannot bypass it.

---

## Part E — AI agent prompt refinement (image & motion prompt text)

### E.1 Behavior & honesty rules

- One shared UI entry: **`✨ Refine`** on:
  - Canvas Image Studio panel (`#cv-imgpanel` — `data-ig-act="refine"`, linked-note-safe because it sets `#cs-ig-prompt` value and dispatches bubbling `input` so linked text-note prompt sync & save all run normally);
  - Canvas legacy/linked generation panel (`#cv-genpanel` `#cv-gp-prompt` — `data-gp-act="refine"`);
  - Canvas `Generate Image` / `Generate Video` modal (`#cv-gen-refine` updating `#cv-gen-prompt` without closing modal — uses separate overlay at `z-index: 1000`, above `cs-` overlays which max out at `270`);
  - Storyboard `stageItemsModal` per-item prompt editors and approval decision rows (`.sb-appr-prompt` using that row's selected model dropdown value).
- `POST /api/v1/prompts/refine` **never stages or runs a generation** — it returns text preview only.
- **Model-aware rules:**
  - MiniMax H3 Image: plain-English finished-picture prompt, single clear focal point, concrete materials/lighting/texture detail, `<Picture 1>…` reference addressing with explicit preservation clauses, `negative_prompt` always returned `""` (positive phrasing instead of "no X" lists).
  - RunPod Public slugs: Flux natural descriptive prose; Qwen spatial placement & exact quoted text for typography; Seedream/Nano Banana/Kontext edit prompts stating explicitly what changes vs what is preserved; Z-Image Turbo crisp detail; P-Image concise composition.
  - Video `kind: "video"` (prompt text only): 3-sentence structure — subject action with pace word, one camera instruction (or `Static camera, locked framing`), what stays unchanged — plus model fit (H3 note on always-on sound so sound cues belong in positive prompt rather than unreliable "no dialogue" text; local motion clip camera preset awareness).
- **Reference-aware & canon-aware context sent to the LLM:**
  - Attached refs from the panel (`refs` with node_id/path/role) plus incoming canvas reference edges on source node — numbered in model ref order with their roles, node titles, and text note bodies when a ref is a text note (up to 400 chars). Text notes linked as `prompt` edges contribute their body text.
  - Project visual style (`style_prompt`, `palette`, `lens_kit`), world summary and memory (capped length), scene heading/time-of-day/weather/mood/synopsis, matching character canon (`appearance`, `canonical_block`, `personality`) for cast names present in prompt/scene (up to 8), and matching location bible (`canonical_block`, `palette`).
  - **Honest vision boundary:** the LLM receives reference **roles, titles, text-note descriptions and canon bible descriptions** — the current LLM transport sends text messages, not base64 vision `image_url` parts (documented in README). UI tooltip/copy says reference roles & notes are used, never claims the model "saw pixels" when it didn't. (If a future pass enables vision `image_url` for vision-capable OpenRouter models, it should be opt-in per model capability.)
- **LLM Mode dropdown in Settings (`#set-llm-mode`):** `Auto` / `AI only` / `Local only` (persisted as `llm_mode` on `GenKeys`, defaults to `auto`). It governs both refinement endpoints (prompt & story) and the Director creative LLM brain — so `Local only` guarantees zero LLM API calls even with a saved key, while `AI only` prevents silent local fallback on prompt/story refinement.

- **Two clearly labeled modes in preview modal (`prompt_refine_ui.js`):**
  - `mode: "ai"` (badge `✦ AI agent · <model>`): used when `llm_key` configured and `use_local` false. Calls OpenAI-compatible `/chat/completions` (normalized `llm_base` + `/chat/completions`, bearer key, temperature from creativity clamped 0.2–1.2, JSON-only output instruction parsed leniently after stripping markdown code fences — falls back to plain text as prompt if model returns plain text). **LLM HTTP/transport errors return `502 llm_refine_failed` with upstream error message — never silently substitute a local template and call it AI.** The error view offers `Retry AI refine` and an explicit `Use local craft expansion` button.
  - `mode: "local"` (badge `Local craft expansion · template`, amber/warning note): used offline with zero keys or when user clicks `Compare local version`. Deterministic model-aware craft layer builder (preserves user idea, layers lighting matched to time/weather/mood, palette, lens/depth language, material/texture micro-details, atmosphere and color grade, plus `<Picture N>` ref preservation clauses for H3). Copy explicitly states it is rule-based local craft layering, not generative AI.
- **Preview before applying:** modal shows Original vs editable Refined prompt, negative prompt (only when non-empty and model supports it), bullet list of what changed, reference/cast counts considered, an optional instruction box (`Refine again` re-runs with extra direction), and `Apply to prompt` which invokes caller's `onApply` callback. User stays in full control; nothing auto-overwrites silently.

---

## Part F — Story AI refinement with Director / Acting / Dialogue skills (GitHub-researched)

### F.1 GitHub research & sources chosen

We searched GitHub for film-directing, screenwriting, acting, and dialogue agent skills (`SKILL.md` packs) and cloned/read candidates to distill real craft methodology rather than generic "make it better" prompts:

| Repo | What it provides (verified from cloned files) | License | How we use it |
|---|---|---|---|
| [`smixs/visual-skills`](https://github.com/smixs/visual-skills) (1,070+ stars at search time) | AI film director & image/video prompt skills: `video/references/dramaturgy.md` (scene formula = desire + obstacle + space geometry + controlled gaze + editing rhythm; three physical details law — environmental pressure, physical micro-action, sound/visual motif; Murch Rule of Six; blocking as choreography of desire; staging subtext; motivated camera), `image/references/prompt-framework.md` (universal prompt elements, model lens-number caveats, edit vs T2I task types). | **CC-BY-4.0** — attribution: **Serge Shima** (`github.com/smixs/visual-skills`) | Distilled into our **`director`** skill and cinematic image prompt refinement rules. Rewritten/condensed in English for FLICKLONG (CC-BY-4.0 adaptation notice below). |
| [`jtydhr88/screenwriting-skills`](https://github.com/jtydhr88/screenwriting-skills) | 27 `SKILL.md` skills distilled from craft books & published scripts: `sw-dialogue` (McKee *Dialogue*, Richard Walter, Neill Hicks, Lajos Egri, Blake Snyder cover-the-names test), `sw-scene-craft` (value turn, enter late/leave early, location choice, prop/detail work, suspense & delay), `sw-series-structure` (teasers/cold opens, act-outs, cliffhanger taxonomy, A/B/C weaving, Oberg information tools, streaming pacing). | **MIT** — copyright **(c) 2026 Terry Jia** | Distilled into **`dialogue`**, **`series`** (Series Showrunner) and parts of **`director`**. |
| [`LCnKeo/roletrace`](https://github.com/LCnKeo/roletrace) | Character Decision & Identity Engine: character before dialogue (what character wants now, knows vs misreads, fears losing, tactic), distinct cognition rather than forced catchphrases, evidence priority (author instruction > formal canon bible > prior chapters > current text > inference — report conflicts instead of picking silently), preserve lines that already work. | **MIT** — see repo `LICENSE` | Distilled into **`acting`** (inner motivation/tactics driving physical action) and **`continuity`** (Continuity & Bible Guardian). |

Other repos surfaced in search (reviewed as candidates, not needed in prompts): `LCnKeo/roletrace` alternatives like `matthewksc1219/muse-skill-scriptwriter` (MIT) and `jamesltr0701-cell/Playwright` (playable shifts/blocking) — our chosen three cover directing, scene/value turns, acting/motivation, dialogue, series structure, and canon continuity cleanly with clear licenses. `shanyin-screenwriting-master` (listed in search comparisons) was secondary to the better-documented 27-skill repo.

We deliberately **distill and rewrite** principles into compact (~250–450 word) English system prompts rather than copying long passages — better prompt performance and clean license hygiene. Full license notices are in [Appendix A](#appendix-a--skill-sources-attribution--license-notices).

### F.2 The 5 assignable skills (`GET /api/v1/skills`)

Users can assign any combination (checkboxes in the Story Refine dialog; choices persisted in `localStorage` under `flickStorySkills.v1`; default `director` + `acting` + `dialogue`, plus `series` default-checked for series projects):

1. **`director` — Director & Dramaturgy**: scene value turn (start value vs end value; cut or re-purpose scenes that only deliver exposition), scene formula (desire + obstacle + space geometry + controlled gaze + editing rhythm), 3 concrete physical details per beat (environmental pressure, body micro-action, sound/visual motif), Murch cut priorities (emotion → story → rhythm → eye-trace → 2D plane → 3D space), blocking as choreography of power/desire, motivated camera only (static by default when movement has no dramatic purpose), enter late / leave early, staging subtext through space geometry, axis/eyeline/wardrobe/light-direction continuity across shots, Hollywood 2-hour feature act pacing vs episodic act-outs.
2. **`acting` — Acting & Performance**: playable objective, obstacle and tactic in every moment; translate abstract feelings into physical body action (breath catch, gaze fixation/avoidance, jaw tension, finger grip, weight shift); listening and reaction beats (a line lands on the listener); status shifts & power dynamics; calm baseline before emotional spikes; subtext and meaningful silence; natural prop business with cause-and-effect; one clear primary performance beat per short shot rather than 5 stacked actions.
3. **`dialogue` — Dialogue & Subtext**: dialogue is action (every line pursues a tactic toward a want); three layers — said, unsaid (consciously withheld), unsayable (unconsciously repressed); cut small talk and throat-clearing; exposition only as ammunition in conflict (characters never explain facts both already know); cover-the-names voice test (distinct vocabulary, syntax length, rhythm from character biography & cognition — not forced slang/catchphrases on every line); interruptions, overlaps and silence used intentionally; preserve canonical speaker names and plot facts; keep lines that already work (don't rewrite for novelty's sake).
4. **`series` — Series Showrunner**: cold open / teaser hook in first pages, act-out turns at act breaks, cliffhanger variety (revelation, reversal, decision, danger, moral dilemma — not every episode ending on the same cheap shock), A/B/C plot & runner weaving with scene-count balance, season arc advancement vs episodic engine (episode must satisfy standalone tension while turning season question), target runtime budget awareness (22/45/60 min), continuity of character knowledge & relationships across episodes (Episode 6 character cannot know a secret revealed in Episode 7).
5. **`continuity` — Continuity & Bible Guardian**: strict evidence priority (`author instruction > project/character canon bible > confirmed prior scenes > current scene text > inference`), character knowledge boundaries (never write a character acting on information they haven't witnessed or been told — RoleTrace core principle), prop/costume/time-of-day/weather state tracking scene-to-scene and episode-to-episode, report any canon conflict explicitly in `changes` rather than silently retconning bible facts, preserve lines that already work, cross-scene time/location/wardrobe consistency for long-form features.

### F.3 Story refinement flow — preview-first and undo-safe

- **Where triggered in Story UI:**
  - Top bar **`✨ Refine`** button — uses last focused textarea (`focusin` tracking of line/block/scene) to preselect scope (`Focused line`, `Story block`, or `Whole scene`) and lets user switch scope in dialog.
  - Top bar **`Skills`** button — opens same dialog focused on the skills checkboxes so user can pre-assign skills without running a job.
  - Scene header **`AI`** (`data-sc-refine`) button — opens dialog pre-scoped to that exact scene.
- **Request (`POST /api/v1/story/refine`):**
  - Body `{ project_id, scope: 'scene'|'block'|'lines', scene_id, block_id, line_ids, instruction, skills, use_local }`.
  - Server builds context from: project format (`feature` vs `series`) + episode title/number, logline, genre, style, `world_summary` and `memory_text` (capped), Cast bibles (names, tiers, appearance, canonical blocks, personality), Location bibles, and — for scene scope — **previous scene** (heading, synopsis and last few script lines) and **next scene** (heading and synopsis) so the AI doesn't rewrite a scene in isolation from surrounding continuity.
  - For scene/line scope the LLM returns strict JSON `{"summary","changes":[...],"lines":[{"kind","speaker","text","delivery"}]}` following FLICKLONG's exact script-line storage convention (verified from code — **important**, because Story stores `character` cue rows separately from `dialogue` rows, not Fountain's two-line text block in one row):
    - `kind: "character"` has `text` = speaker name in caps and `speaker` = speaker name;
    - following `kind: "dialogue"` rows contain spoken `text` and carry the same `speaker` name;
    - allowed kinds limited to `action, character, dialogue, parenthetical, transition` — **`scene` heading rows are never returned or deleted**, so the scene heading (`INT. LOCATION - DAY`) and its synced `scenes.heading` stay untouched.
    - Server validates kinds, drops empty rows, fills missing `dialogue` speakers from the preceding character cue, caps line count (≤200), and computes `refined_text` **from the validated `lines` array** so the preview text and what gets applied can never diverge. If LLM output parses to 0 lines for a non-empty scene, server fails `502 llm_refine_invalid` instead of ever returning an empty replacement.
  - For block scope (`note`, `paragraph`, `heading*` etc.) LLM returns `{"summary","changes","text"}` and server returns `refined_text`.
  - Without LLM key (or `use_local: true`), server returns `mode: "local"` doing **honest non-AI formatting/speaker-name tidy** (whitespace normalization, case-insensitive speaker canonicalization against Cast bible names, dialogue speaker inheritance, parenthetical cleanup) with `summary` explicitly saying *"Local formatting & speaker-name tidy (LLM not configured — no AI story rewrite performed)"*, plus skill-derived craft checklist questions in `changes` (e.g. *"Craft check (Dialogue): Does each speaker pass the cover-the-names test?"*). Local mode never invents plot or dialogue and never claims to be AI.
- **Editable preview before Apply:**
  - Dialog shows mode badge (`✦ AI agent · <model>` vs `Local tidy`), summary, changes bullets, notes, original text alongside **editable target lines** (each line row has kind dropdown, speaker input and text input; `+ Add line` button to insert a line) — so the director can tweak the AI's suggestion before it touches the script. Block scope shows an editable `refined_text` textarea.
- **Apply (`POST /api/v1/story/apply-refine`) — single transaction, single undo group:**
  - Preserves the scene's `kind: 'scene'` heading line. Replaces non-scene lines in one `run_queries_tx` transaction (or updates the targeted line subset for `lines` scope / single block `text` for `block` scope).
  - New lines inherit the scene's original `script_line_docs.doc_id` mapping so refined lines appear **inside the same Script box** on Story (not orphaned outside it). Old `script_line_docs` rows for original IDs are left intact and original line IDs are restored on undo, so original document mappings survive Undo too. `line_ord` and `scene_line_ord` normalized so script export order and scene order remain correct.
  - Records **one `save_undo_group`** with `UndoStep`s ordered for Blood's reverse-order undo (`delete_row` for new rows run before `reinsert_row` for original rows on undo — verified by native roundtrip test calling `apply_undo_group`). Clicking top-bar **Undo** reverts the entire scene AI edit in one click. Native tests verify exact original rows are restored.
  - After Apply, Story refreshes the current window in place (preserving scroll/window position and dirty-save discipline) and toasts that Undo is available.

---

## Part G — Rightmost vertical toolbar removal & Settings in top bar

- **Audit finding (verified in live headless Chromium DOM on port 8080):** there was no separate narrow icon rail on the far right edge. The element occupying the entire right edge from `top:54px` to `bottom:0` on Canvas was the **right-docked AI Director chat panel** (`#chat-dock.chat-dock.flick-side`, width `332px`, with header `✦` starters, approvals `bell`, history `↺` icons — icons that also exist on the top bar like `#tb-approvals` — and `body.tab-canvas.chat-side-open #view { margin-right: 332px }` pushing the canvas). `switchTab` forced it open whenever switching to Canvas (`S.chatCollapsed = tab !== 'canvas'`), and boot set `S.chatCollapsed = false` on Canvas. Meanwhile **Studio Settings** lived only on the bottom of the left rail (`#rail-settings`) and Command Palette.
- **Changes made:**
  - Chat is now **never right-docked** (`views_chat.js` renders floating bottom-right `.chat-dock` layout on all tabs, never `flick-side`; `chat-side-open` margin override disabled). It **starts collapsed** on boot and on every tab switch (`S.chatCollapsed = true` default), so no full-height right bar occupies screen space. A compact bottom-right floating bar remains for one-click access, and the new top-bar **`AI Director`** button toggles it open/closed as a floating panel (`width: 392px`, `max-height: calc(100vh - 90px)`), preserving chat composer draft/focus, approvals bell and `@` mention behavior. All existing exports (`initChatsForProject`, `renderChatDock`, `pollChatMessages`, `openApprovalsModal`) are unchanged.
  - **Top bar `Settings` button (`#tb-settings`)** added with gear icon + `Settings` label, directly calling `openSettingsModal` (bound inside `renderTopbar` on every re-render so handler never goes stale). Top-bar spacing tightened (`gap: 8px`, reduced inline margins) so nothing overflows at 1440px; below 1280px the text labels on `Settings`/`AI Director` collapse to icons cleanly while keeping `title` tooltips. Left-rail Settings gear also still works.
  - **Settings modal updates:** added **MiniMax H3 Image serverless endpoint ID** (`#set-rp-h3`, saved as `runpod_h3_ep` with `clear_runpod_h3_ep` support so clearing the field clears the setting), main ComfyUI image endpoint fallback input (`runpod_img_ep`), updated copy describing RunPod Public Endpoints + MiniMax H3 Image for images, and OpenRouter/Kimi-compatible `llm_base` guidance for AI prompt/story refinement.
  - New **`Scenes manager…`**, **`Episodes & web series format…`**, and **`+ New feature film or series…`** entries added to the project switcher menu and `window.__appActions` hooks.

---

## Part H — Files & routes map (implemented in this change)

### New backend modules (Blood `server` package — auto-compiled via package namespace, tests auto-discovered via `test` blocks)

| File | Responsibility |
|---|---|
| `server/gen_h3_image.blood` | MiniMax H3 Image ComfyUI API graph builder, 4 MP 32-grid aspect snap, H3 terms helpers (`settings_kv`), serverless submit/poll/ingest executor `step_h3_image_gen`, cost-from-execution-time estimate, `dispatch_h3_ext` (rids 456–457). |
| `server/h3_image_tests.blood` | Graph/validation/cost/catalog tests + stubbed RunPod Serverless `/run`→`/status`→download→finalize native test. |
| `server/agent_skills.blood` | 5 craft skills (`director`, `acting`, `dialogue`, `series`, `continuity`) with distilled original English system prompts and GitHub source/license metadata. |
| `server/ai_refine.blood` | OpenAI-compatible temperature LLM call with upstream error detail, model-aware prompt refinement (`kind: image|video`) with ref/canon context + honest local craft fallback, skill-based story refinement + context assembly (prev/next scene, cast/location canon, episode) + local tidy fallback, transactional single-undo-group apply, `dispatch_ai_refine_ext` (rids 460–463). |
| `server/ai_refine_tests.blood` | Offline local refine tests, stubbed AI prompt refine test, stubbed AI story refine → apply → `apply_undo_group` roundtrip test, block apply/undo test. |
| `server/studio_scale.blood` | Side-table helpers (`get_project_series_meta_or`, effective episode membership), episode CRUD views, lightweight `/scenes/index`, `/script-window`, `/storyboard/page` (using batch `ShotView` builder), `/scene-manager` set-based aggregates & filters/sort, `/scenes/bulk-manage` actions. |
| `server/studio_ext_api.blood` | `dispatch_studio_ext` HTTP route dispatcher for rids 466–477. |
| `server/studio_scale_tests.blood` | In-memory SQLite integration tests via `StudioApp.Root` HTTP calls covering episodes, series meta, scene-linked blocks, script window, storyboard page, scene manager, bulk manage, and new continuity rules/fixes. |

### Modified backend files

- `server/schema.blood` — **migration v9** creating `episodes`, `scene_episodes`, `story_block_scenes`, `project_series_meta` + indexes (side tables only; `EpisodeRow` etc.).
- `server/api.blood`, `server/api_ext.blood` — route registrations rids 456–457, 460–463, 466–477 and `route_ext` branches (image branch narrowed to `rid >= 440 && rid < 456` so H3 routes don't collide).
- `server/gen_providers.blood`, `server/gen_jobs.blood`, `server/image_ext_api.blood` (and `image_tools.blood` if needed) — `runpod_h3_ep` key plumbing, `minimax-h3-image` catalog/cost/capabilities, staging & `run-panel`/`stage-edit` acceptance (not restricted to Public slugs, up to 16 refs), `step_runpod_gen` routing to H3 step, terms enforcement at enqueue, H3 cancel support.
- `server/store_story_blocks.blood` — `CreateBlockBody.scene_id`, `story_block_scenes` link insert, `StoryDocOut.block_scenes`.
- `server/store_story_ops.blood` — `CreateSceneBody.episode_id` and linking in `create_scene_full`.
- `server/store_shots.blood` — batch `ShotView` builder with preloaded context (eliminates per-shot N+1 queries for paged boards).
- `server/continuity_svc.blood` — expanded rules, episode/runtime fields, filtered runner; `server/api_routes_c.blood` rid 187 query params.
- `server/api_helpers.blood` — `ProjectBundle.project_kind` & `target_runtime_minutes`.

### Frontend modules

| File | Role |
|---|---|
| `js/prompt_refine_ui.js` (new, main agent) | Shared `refinePromptModal` overlay (`z-index: 1000`, never `openModal`) + `ensureH3ImageTermsAccepted` licence modal. |
| `js/scene_links.js` (new, main agent) | Shared `openSceneInCanvas`, `openSceneInStoryboard`, `openSceneInStory` with pending sessionStorage + CustomEvent handoff. |
| `js/video_guide.js` (from earlier turn) | Video Motion Guide remains linked and untouched in behavior. |
| `js/cv_imgpanel.js`, `cv_panels.js`, `cv_nodes.js`, `views_canvas.js` (F1) | `#cv-imgpanel` ✨ Refine + H3 terms gate + H3 model compatibility, `#cv-genpanel` Refine, modal `#cv-gen-refine`, Canvas active-scene dropdown + prev/next + Story/Board links + Scene Manager button, chunked/capped multi-scene loading, DOM viewport culling in `syncNodesDom`. |
| `js/views_story.js`, `story_blocks.js`, `story_refine_ui.js` (new, F2) | Windowed Story loading via `/script-window` & `/scenes/index`, global numbering & safe reorder IDs, outline search across all scenes, scene-linked notes inside scene cards, scene header `AI` / `Board` / `Canvas` / `Note` buttons, toolbar `✨ Refine` / `Skills` / episode selector / Format (`EpisodesModal`) / `Scenes` / window pager, `'flick:story-jump'` handling. |
| `js/views_storyboard.js`, `sb_stage.js` (F3) | Paged `/storyboard/page` mode for >50 scenes with server search/filters & pager UI, episode filter, memoized table helpers, scene header `Script` & `Canvas` buttons, `'flick:sb-jump'` handling, per-item prompt editors + Refine in stage modal & approval rows, H3 terms pre-check on stage Run. |
| `js/scene_manager.js` (new, F3) | `openSceneManagerModal` (server-paged search/filter/sort/bulk table + Story/Board/Canvas jump buttons), `openEpisodesModal` (format toggle + episode CRUD with scenes kept safe), `openContinuityModalV2` (episode/rule/category filters, runtime summary & episode tables, Fix + Story/Board/Canvas jumps). |
| `js/app.js`, `state.js`, `views_chat.js`, `views_acts.js`, `styles.css`, `index.html` (main agent) | Right-docked chat removed → floating chat toggled by top-bar `AI Director` button (starts collapsed); top-bar `Settings` button & H3 endpoint settings fields; continuity V2 wired to `#tb-continuity`; `openScene` resets canvas scope and refreshes when already on Canvas; Feature/Web-series choice in `openCreateProjectModal`; new CSS links. |

---

## Verification results & honest status

All gates and browser E2E runs below were executed on the final code. Blood subagent slices were written without parallel Blood invocations; all Blood gates were then run sequentially by the main agent.

### Blood finish gates (repo root, Blood 0.0.25)

| Gate | Result |
|---|---|
| `blood test` | **exit 0** (re-run after final LLM-mode and film-order changes) — `picked=48 executed=34 passed=48 failed=0 skipped=0 refused=0` (native SQL/render/HTTP-stub tests + VM core tests; includes 6 new H3 Image tests, 7 new AI refine/skills/LLM-mode tests, 4 new episodes/scale/continuity tests, and updated catalog count test) |
| `blood check .` | **exit 0** — `ok: check` |
| `blood lint .` | **exit 0** — zero lint errors/warnings (advice-only items on pre-existing helpers do not fail lint) |
| `blood build server.main -o bin/flicklong-server` | **exit 0** — `ok: built server.main -> bin/flicklong-server` |

### Native test coverage added (all passing)

- **H3 Image (`server/h3_image_tests.blood`):** graph JSON validity with image VAE (`minimax_h3_image_vae_fp16.safetensors`), 0–16 ref `LoadImage` + `ImageScaleToTotalPixels` slots and **no negative prompt** on `MiniMaxH3ImageConditioning`; 4 MP 32-grid snapping (`16:9` 2720×1536, `2.39:1` 3088×1280 and all presets); model in `models_catalog()` (`provider: "runpod"`, `max_identity_refs: 16`, `cost_usd_micros: 60000`) and terms routes 456/457 + `runpod_h3_ep` settings/clear roundtrip; terms-gate rejection on `enqueue_generation_ids`, `run_panel_full` and worker `advance_jobs`; **stubbed end-to-end submit/poll/ingest with 2 explicit `refs`** asserting `input.images` names match `LoadImage` filenames in submitted `input.workflow`, `s3_url` output download path, GPU cost from `executionTime` and take `succeeded` metadata; best-effort serverless cancel call.
- **Skills & AI refine (`server/ai_refine_tests.blood`):** 5-skill catalog metadata & prompt lengths; local H3 prompt refine layering `<Picture 1>`/`<Picture 2>` preservation and linked text-note content; **stubbed AI prompt refine over HTTP** asserting `mode: "ai"`, bearer auth header sent, and LLM HTTP 502 failing cleanly as `502 llm_refine_failed` **without** silent local fallback; **stubbed AI scene refine → apply → `apply_undo_group`** verifying DB replacement, heading row preserved, `script_line_docs` mappings preserved on original and new lines, and exact restoration of original line IDs/texts/revs after one-step undo; subset line patch undo, block refine/apply/undo, speaker canonicalization; LLM returning only `scene` rows rejected with `502 llm_refine_invalid` without touching DB.
- **Episodes / scale / continuity (`server/studio_scale_tests.blood`):** migration v9 tables/indexes & `ProjectBundle` fields; full HTTP roundtrip across all 12 new studio routes (series switch auto-Episode-1, episode CRUD with scenes-kept delete, scene create in episode, effective episode membership incl. Act fallback, `block_scenes` links & cross-project 400, `script-window` paging & canvas links, `scenes/index` filters, `storyboard/page` non-overlap & clamping, `scene-manager` totals, bulk status/renumber/move-episode); `stage_missing_frames` 50-scene cap & skipping active/succeeded frame jobs; `build_shot_views_batch` equality against single-shot `build_shot_view` on every field; new continuity rules, `match_location` & `renumber_scenes` fixes, episode/rule query filters.

### JavaScript syntax & module link checks

- Node 22 `vm.SourceTextModule` syntax + full named import/export linking (`link()`, non-evaluating) passed for 9 entry points (`app.js`, `video_guide.js`, `scene_manager.js`, `story_refine_ui.js`, `prompt_refine_ui.js`, `scene_links.js`, `views_story.js`, `views_storyboard.js`, `views_canvas.js`) — full app graph links **32 ES modules** cleanly.
- `oxlint` is not installed on this machine (noted in `AGENTS.md`), so named-import linking + Chromium runtime checks covered `no-undef` style integration failures (0 page errors in all live runs below).

### Live headless Chromium E2E (Playwright `chrome-headless-shell`, isolated servers only)

**Setup:** real freshly built Blood server on `127.0.0.1:8095` with `FLICK_DB_PATH=/tmp/flick-final-e2e/data/e2e.db` and working directory `data` isolated under `/tmp` (`server/` symlinked to repo). Real local **mock OpenAI-compatible LLM HTTP server** on `127.0.0.1:8791/v1/chat/completions` configured via Settings (`llm_base`, `llm_key`, `llm_model`) — exercised real Blood `http.Client` transport rather than mocks in browser E2E. User's server on port 8080 and real `data/` were never touched by E2E writes. The user's 8080 server was restarted on the new binary **after** E2E passed (see `summary.md`).

**Stage 1 — feature E2E (small dataset, real Blood HTTP routes): all assertions passed, 0 page errors and 0 console errors.**
- Shell: top-bar `Settings` visible inside viewport; `AI Director` top button present; chat starts collapsed (46 px floating bar at bottom, no `flick-side` class, no full-height right strip); top-bar rightmost element at x=1426 of 1440px (no overflow). Top `Settings` opens Settings modal with H3 endpoint input.
- Models & cost: `minimax-h3-image` appears in `GET /api/v1/models` and becomes `available` after saving RunPod key + H3 endpoint; dropdown option label reads `MiniMax H3 Image (RunPod Serverless) — $0.06/img` and Run pill shows `$0.06`.
- Prompt Refine UI: opened `#cv-imgpanel` via `+` → `Generate Image`, selected H3, typed rough prompt, clicked `✨ Refine` → overlay showed `✦ AI agent · kimi-k3.2-e2e` badge and mock-refined text; `Apply to prompt` updated `#cs-ig-prompt` and closed overlay. Also verified API-level `kind: "video"` prompt refine (`mode: "ai"`) and `use_local: true` local fallback (`mode: "local"`). Refine never staged or ran a generation.
- Story AI refine → Apply → Undo: scene `AI` button opened dialog with **5 skill cards** (`Director`, `Acting`, `Dialogue` pre-checked); `Run refine` returned `mode: "ai"` preview; `Apply changes` persisted LLM-refined lines to DB (scene heading row preserved); clicking **top-bar Undo** restored the exact original `BEFORE_REFINE_ALPHA` lines and removed AI lines in **one undo group**. Scene `Note` button created a scene-linked note rendered inside the scene card.
- Cross-view linking: Story `Board` → Storyboard with target `data-scene-hdr` present; Storyboard `Canvas` → Canvas with `#cv-scene-jump-sel` equal to target scene and scope `active`; Canvas `Story` → Story with target `[data-scene-block]` rendered.
- Episodes modal: switched project to Web series (target 42 min), created 2 named episodes via modal inputs (3 episode rows), added scene via episode row button; `#epm-overlay` removed from DOM on close; backend confirmed `project_kind == "series"`. Scene Manager rendered rows; Continuity V2 opened with summary counts.

**Stage 2 — 1,000+ scene scale E2E (seeded 1,200 additional scenes via direct SQL fixture → 1,205 scenes, 9,617 shots, 1,200 episode links across 3 episodes): all assertions passed, 0 page errors.**

Backend API timings measured directly over HTTP on that 1,205-scene / 9,617-shot DB (measured once; indicative single-run timings):

| Endpoint | Time | Payload summary |
|---|---:|---|
| `GET /scenes/index` | **31.8 ms** | all 1,205 lightweight scene items (`total_all=1205`) |
| `GET /script-window?start_index=0&limit=40` | **8.4 ms** | 40 scenes, 279 lines, canvas links |
| `GET /storyboard/page?page=1&page_size=25` | **67.8 ms** | 25 scenes, 177 full `ShotView` objects, `total_pages=49` |
| `GET /scene-manager?page=1&limit=50` | **~140 ms** | 50 rows with per-scene shot/frame/video/line counts + runtime + issue counts |
| `GET /continuity` | **~81 ms** | 1,500 capped findings across 9,617 shots + episode summaries + total runtime |

Browser UI measurements at that scale:
- **Story:** window loaded in **397 ms**, rendered **40 scene cards** and only **2,598 DOM elements** inside `#view` (versus ~153,000 estimated unwindowed). Window 2 label `Scenes 41–80 of 1205` with first scene number **`41`** (global numbering intact). Jump dialog searched by unique synopsis for item at index 1100 and rendered that exact scene with global label **1101**.
- **Storyboard:** paged mode loaded in **1,095 ms** with label `Scenes 1–25 of 1,205 · Page 1 of 49`, **25 scene headers** and **177 shot rows** (instead of ~9,600 rows). Next page label `Scenes 26–50 of 1,205 · Page 2 of 49`. Server-wide search for an exact late shot description (`Shot 6096.1 at doorway with rain`) returned `Scenes 1–1 of 1 · Page 1 of 1` with that exact scene present and search input value preserved.
- **Scene Manager:** search by unique synopsis filtered server-side to **1 row**; selecting it and bulk `Set status → Needs review` persisted to backend (`GET /scenes/{id}` returned `needs_review`); row `Story` button closed overlay and jumped to target scene on Story.
- **Canvas:** active-scene dropdown rendered with **1,205 options** in **~1.6 s** and jumped to selected late scene. Selecting `All scenes in film` fired **exactly 50** `/canvases/by-scene/` requests (capped, not 1,205) and showed visible cap note `Showing first 50 of 1205 scenes — narrow by Act or use Scenes`.
- **Continuity V2 & floating chat at scale:** Continuity V2 rendered summary totals, episode runtime table and findings with `999+` top-bar badge cap; `AI Director` chat opened from top bar as a **floating panel (~370×477 px, no `flick-side` class)**, leaving the right edge of the canvas completely clear.
- Screenshots of Settings modal, prompt refine preview, Story skill/refine dialog, Storyboard paged scale, Scene Manager, Continuity V2 and floating chat were visually inspected — all use the unified light theme with white/off-white surfaces and consistent primary dark buttons.

### What was NOT verified live (honest boundaries)

1. **Live RunPod H3 Image cloud generation against a real RunPod Serverless endpoint** was not executed — requires the user's RunPod API key, a serverless ComfyUI endpoint with H3 Image weights installed, and real GPU spend. H3 submit/poll/ingest/terms/cost/cancel logic is verified via Blood `http.ClientStubCtrl` tests with exact URL matchers and real `ffmpeg` image conversion.
2. **Real OpenRouter / Kimi / OpenAI hosted LLM calls** were not billed/tested — AI paths were tested through (a) Blood `http.ClientStubCtrl` native tests asserting bearer headers and JSON request/response handling, and (b) real local HTTP transport to a mock OpenAI-compatible server in browser E2E. To use a hosted model, enter its `llm_base` (e.g. `https://openrouter.ai/api/v1`), `llm_key` and `llm_model` in top-bar **Settings**. Local Ollama / localhost `http://` base URLs are supported because `main` wraps `http.Client.Reactor` with `allow_http: true, allow_private_ips: true` (Blood's default `http.Client.Host` fails closed on cleartext/private IPs — a real integration bug caught by live E2E).
3. **Video generation & auto-managed RunPod pod lifecycle** (network volume creation, pod auto-create/idle auto-delete, custom ComfyUI pod packs/models provisioning) are intentionally **deferred** per your instruction; designs remain in `runpod-integration.md` and `gap-videos.md`. Video prompt *text* refinement is implemented and tested now.
4. **Pixel-level VLM visual continuity scoring** (face/wardrobe image similarity grading on generated takes) is still not implemented; continuity checks are canon/script/shot-metadata/axis/runtime rules linked to all three views, plus existing character reference and wardrobe/prop-state tools.

### Post-audit fixes requested after first E2E pass (all verified & included)

1. **`API route not found` on Story (`port 8080`):** root cause was the server process on port 8080 still running the old pre-change binary while serving updated JS from disk (Story called new routes `/scenes/index` and `/episodes` which old binary lacked). Resolved by restarting port 8080 on the rebuilt binary (real DB backed up consistently via SQLite online backup to `/tmp/flicklong_db_pre_v9_backup.db` before additive v9 migration). Post-restart live headless Chromium check on port 8080: Story rendered `.story-root` with `Add scene` button, `/scenes/index`, `/script-window`, `/episodes`, `/skills` all returned 200, Settings LLM Mode dropdown present — **0 failed API calls and 0 page errors** (read-only smoke on real data).
2. **Canonical film order & Story `Add scene`:** fixed a genuine ordering bug where scale endpoints re-sorted `scenes` by act-local `scenes.ord` instead of preserving canonical film order (`act.ord` then `scenes.ord`) returned by `list_all_scenes`. Removed those re-sorts (and aligned default Scene Manager sort and `renumber` to the same canonical order), and made Story keep `/scenes/index` array order verbatim so window slices, global scene numbers and `after_scene_id` placement agree. Also added explicit scroll-into-view + `.st-flash` highlight on the newly created scene. Verified on isolated 1,208+ scene DB in headless Chromium:
   - `/script-window` window 1 & window 2 `scene_ids` match `/scenes/index` slices **verbatim**.
   - Clicking Story `+ Add scene` created a scene right after scene 40 (`Scenes 1–40 of 1209` → window `Scenes 41–80`) with the new scene card present in DOM, and episode-filtered `Add scene` also created and rendered the new scene — **0 failed API calls, 0 page errors**.
3. **LLM Mode selector in Settings (`#set-llm-mode`):** three persisted modes stored in `GenKeys.llm_mode` (`auto` default, `ai_only`, `local_only`) and exposed in `PublicSettings.llm_mode` / `SettingsPatchBody.llm_mode` (invalid values rejected with `400 bad_llm_mode`):
   - `auto` — AI when `llm_key` saved, local fallback otherwise (original behavior).
   - `ai_only` — prompt & story refinement require an LLM key and fail with `400 llm_key_required` when missing (never silently fall back to local templates).
   - `local_only` — forces `mode: "local"` for prompt and story refinement **even when an LLM key is saved** (zero LLM HTTP calls) and switches Director creative chat (`creative_answer_turn` in `agent_craft.blood`) to the offline local brain (never calls LLM API — useful for privacy or offline work while keeping key saved).
   - Verified by native test (`LLM mode setting controls auto, AI-only and local-only behavior with persistence` — part of the 48/48 passing suite) and headless browser E2E saving/reloading `local_only` and `auto` via top-bar Settings modal (`#set-llm-mode`), all passing with 0 page errors.


---

## Appendix A — Skill sources, attribution & license notices

### Sources & modifications statement (CC-BY-4.0 compliance)

Material from **Serge Shima — `smixs/visual-skills`** ([repository](https://github.com/smixs/visual-skills), licensed under [Creative Commons Attribution 4.0 International](https://creativecommons.org/licenses/by/4.0/)) was **adapted**: principles from its `dramaturgy.md`, `prompt-framework.md` and related reference docs were selected, translated/condensed, rewritten in English, and restructured into FLICKLONG's system prompt strings and JSON output contracts. No verbatim full files are redistributed here. Changes were made for adaptation to FLICKLONG's data schema and UI.

Material from **`jtydhr88/screenwriting-skills`** ([repository](https://github.com/jtydhr88/screenwriting-skills), MIT license) and **`LCnKeo/roletrace`** ([repository](https://github.com/LCnKeo/roletrace), MIT license) was distilled into original English craft summaries and system prompts; these are derivative/adapted works using those ideas with attribution to the repositories and the underlying published authors/methods named in the source skill descriptions (Robert McKee's *Dialogue* and scene design, Richard Walter, Neill Hicks, Lajos Egri, Blake Snyder, Syd Field, Neill Hicks, Calvisi, Oberg, Douglas, Landau and others — book/method names cited for attribution, not implying endorsement).

### MIT license notice (Terry Jia — `screenwriting-skills`)

```text
MIT License

Copyright (c) 2026 Terry Jia

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

`LCnKeo/roletrace` is MIT licensed (`Copyright (c) 2026 RoleTrace contributors`); the same standard MIT license text and conditions above apply to it with that copyright holder. Prompts in `server/agent_skills.blood` are original English summaries of craft concepts and do not reproduce its text verbatim.

### MiniMax H3 Image references & licence reminder

- RunPod official guide referenced for hardware/weights context: [How to run MiniMax H3-Image on Runpod with ComfyUI](https://www.runpod.io/blog/minimax-h3-image-runpod-comfyui) (RunPod blog; INT8 build on 80 GB GPU with ComfyUI, 6 steps; notes H3 Image's distinct model card & license).
- H3 Image ComfyUI graph topology from `runpod-integration.md` §8.2, itself derived from IV Studio (`hollisorg/iv-studio`, `src/service/images.js`) analysis.
- Users must review `MiniMax H3 Image Community License` on the [MiniMax AI Hugging Face organization](https://huggingface.co/MiniMaxAI) model card; our one-time terms modal requires explicit checkbox acknowledgement and stores the accepted version locally. Flick's hosted model names and credit prices in reference screenshots/docs belong to Flick and are used in docs only for gap comparison, never as our billing labels.

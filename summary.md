# Release Summary — H3 Image on RunPod, AI Refinement & Skills, Linking, Scale Management & Continuity

**Main implementation commit:** `8c72c055409efce1654e5abe4dd281546ee1e416` (`Add RunPod H3 Image, AI prompt/story skill refine, episodes, scene scale management and unified light UI`) — pushed to `origin/main` on `https://github.com/techlitinc-dev/blood-ai-movie-studio.git` together with this summary commit.

**Scope honored:** Image generation focused and implemented now. **Video generation and RunPod auto-managed Pod lifecycle** (network volume creation, pod auto-create, idle auto-delete, pod pack/model provisioning) are **deferred** per your instruction — their designs remain in `runpod-integration.md` and `gap-videos.md`. Motion prompt *text* refinement is included now because you asked for AI refinement on both image and video prompts.

Detailed gap analysis, architecture, API contracts, skill attributions and full verification log are in [`images-final.md`](images-final.md).

---

## 1. What was implemented

### A. Image generation — RunPod APIs + MiniMax H3 Image from RunPod

- **RunPod Public Endpoints (14 image models)** retained and integrated: Flux Schnell/Dev/Kontext, Qwen Image T2I/Edit/Edit-2511, Seedream 4 T2I/Edit, Nano Banana Pro/2 edit, P-Image T2I/Edit, Z-Image Turbo, Wan 2.6 T2I — with per-image cost labels in every model dropdown and on Run buttons, reference-role prompt composition, and local post-ops (Adjust Color & Light, Lanczos Upscale, chromakey Remove Background, inpaint mask merge).
- **MiniMax H3 Image (`minimax-h3-image`) on RunPod Serverless ComfyUI** (new `server/gen_h3_image.blood`):
  - Runs on your RunPod Serverless ComfyUI endpoint via `input.workflow` (raw API-format graph) + base64 `input.images` matching `LoadImage` node names (`h3_ref_1.jpg` … `h3_ref_16.jpg`).
  - Graph: `MiniMaxH3ImageConditioning` + H3 image UNET, Qwen3-VL 32B text encoder, **image VAE** (`minimax_h3_image_vae_fp16.safetensors`), `ConditioningZeroOut` negative (`supports_negative: false` — panel hides negative input with a note instead), 6-step `KSampler` at `cfg 1.0` (`euler`/`simple`), `SaveImage`. Batch size 1; multi-count expands to separate jobs.
  - T2I **and** multi-reference edit up to **16 reference images** via `ImageScaleToTotalPixels` and `<Picture 1>` … `<Picture N>` role legend + explicit preservation instructions.
  - 4 MP 32-aligned dimensions per aspect (`16:9` 2720×1536, `2.39:1` 3088×1280, plus 9:16, 1:1, 4:3, 3:4, 21:9, 2.35:1), snapped server-side so callers can’t stretch or pass invalid sizes.
  - Endpoint configuration: top-bar **Settings → RunPod → MiniMax H3 Image serverless endpoint ID** (`runpod_h3_ep`, falling back to main `runpod_img_ep`) + `runpod_key`. Without key/endpoint the dropdown shows `$0.06/img` cost with a clear unavailable hint — never silently falls back to another provider.
  - Cost: dropdown & Run pill show `~$0.06` GPU estimate (`cost_usd_micros: 60000`, `$0.06/img` label); on completion cost is computed from real serverless `executionTime` ms × hourly GPU rate (`h3_gpu_hour_cents` default 179 = $1.79/hr) into `take_extras.cost_micros`, with `cost_basis: "gpu_seconds_estimate"` stored in `takes.meta_json`. Uses actual `executionTime` rather than pretending a flat per-image invoice.
  - One-time **MiniMax H3 Image licence modal** before first generation (`GET/POST /api/v1/h3-image/status` and `/terms`, rids 456–457), separate from H3 video licence; enforced at run-panel, job enqueue and worker step. Cancel support hits RunPod serverless `/cancel/{job}`.
- **Required endpoint setup by user for live H3 renders:** a RunPod Serverless endpoint running ComfyUI with MiniMax H3 Image weights installed (`minimax_h3_image_pruned_int8_convrot.safetensors`, `qwen3vl_32b_minimax_h3_int4_convrot.safetensors`, `minimax_h3_image_vae_fp16.safetensors`); RunPod’s official guide uses an 80 GB GPU (`https://www.runpod.io/blog/minimax-h3-image-runpod-comfyui`).

### B. AI agent prompt refinement (image & motion prompt text)

- **`✨ Refine` buttons** added to Canvas Image Studio panel (`#cv-imgpanel`, linked-note safe — dispatches `input` so prompt-edge note sync & saves still run), `#cv-genpanel`, Canvas Generate Image modal (`#cv-gen-prompt`), Storyboard `stageItemsModal` per-item prompt editors, and Storyboard approval rows (using each row’s selected model).
- Backend `POST /api/v1/prompts/refine` (rid 461, `server/ai_refine.blood`) is **model-aware** (H3 `<Picture N>` & positive preservation/no-negative rules; Flux, Qwen, Seedream, Nano Banana/Kontext, Z-Image, P-Image grammars; motion 3-sentence subject/camera/keep rules for `kind: "video"`) and **reference/canon-aware** (attached ref roles, node titles, linked text-note bodies, incoming ref edges, project style/palette/lens kit/memory, scene time/weather/mood, matching character & location canon bibles).
- Preview-first shared overlay (`server/web_static/js/prompt_refine_ui.js`, `z-index: 1000` so it never wipes open modals or panels): shows mode badge (`✦ AI agent · <model>` vs `Local craft expansion · template`), Original vs editable Refined text, changes bullets, optional extra-direction input (`Refine again`), `Compare local version`, and `Apply to prompt`. Refine **never** submits a generation job.
- LLM HTTP errors fail clearly with upstream error detail (`502 llm_refine_failed`) rather than silently pretending a template is AI. Local craft fallback works offline at $0 and is explicitly labeled template-based, not generative AI.

### C. Story AI refinement with GitHub-researched craft skills

- Researched GitHub `SKILL.md` packs and cloned/distilled three strong sources (full attribution and license notices in `server/SKILLS_ATTRIBUTION.md`, `images-final.md` Appendix A and `agent_skills.blood`):
  - [`smixs/visual-skills`](https://github.com/smixs/visual-skills) — **CC-BY-4.0 · Serge Shima** (dramaturgy, scene formula, three physical details, Murch editing priority, blocking, prompt framework).
  - [`jtydhr88/screenwriting-skills`](https://github.com/jtydhr88/screenwriting-skills) — **MIT · Terry Jia** (`sw-dialogue`, `sw-scene-craft`, `sw-series-structure` distilled from McKee, Walter, Hicks, Egri, Snyder, Calvisi, Oberg, Douglas, Landau and others).
  - [`LCnKeo/roletrace`](https://github.com/LCnKeo/roletrace) — **MIT · RoleTrace contributors** (character decision/identity, knowledge boundaries, evidence hierarchy, preserve strong lines).
- **5 assignable skills** (`GET /api/v1/skills`, rid 460): `director` (Director & Dramaturgy), `acting` (Acting & Performance), `dialogue` (Dialogue & Subtext), `series` (Series Showrunner — episode hooks/act-outs/cliffhangers/A-B-C weaving), `continuity` (Continuity & Bible Guardian — canon evidence & character knowledge limits). Checked skills persist in `localStorage` and show GitHub source links + license tags.
- Story UI: top-bar `✨ Refine`, `Skills` buttons and per-scene header `AI` button open `#sr-overlay` dialog; choose scope (`Scene`, `Line(s)`, `Block`), assign skills, add optional direction, run, then edit the preview (per-line kind/speaker/text editor with speaker cascade and `+ Add line`, or block textarea) **before** clicking `Apply changes`. Local offline fallback only normalizes formatting/speaker casing and clearly says it is not an AI rewrite.
- `POST /api/v1/story/apply-refine` (rid 463) applies scene lines or block text in one transaction, keeps `kind: "scene"` heading rows, keeps new lines inside the same Script box (`script_line_docs`), and records **one `save_undo_group`** — top-bar **Undo** reverts an entire AI scene edit in a single click. Native tests and live browser E2E verified undo restores original lines byte-for-byte.

### D. LLM Mode dropdown in Settings (added on your follow-up)

Top-bar **Settings → LLM Director Brain → LLM mode** (`#set-llm-mode`), persisted as `llm_mode` on `GenKeys` and returned in `PublicSettings` (`auto` default):

- **`auto` — Auto:** uses LLM when an API key is saved, local fallback otherwise.
- **`ai_only` — AI only:** prompt and story refinement require a key and fail with `400 llm_key_required` when missing — never silently use local templates.
- **`local_only` — Local only:** forces `mode: "local"` for prompt & story refinement even with a key saved (zero LLM HTTP requests) and switches Director creative chat (`creative_answer_turn` in `agent_craft.blood`) to the offline local brain — no LLM API calls while keeping your key stored.

Also fixed a real transport limitation: Blood’s default `http.Client.Host` fails closed on cleartext `http://` and private/loopback IPs, which blocked Ollama/local LLM base URLs. `main.blood` now nests `http.Client.Reactor` with `allow_http: true, allow_private_ips: true` so `http://127.0.0.1:...` and Ollama endpoints work (and report real `ClientError` details in `llm_refine_failed` messages instead of a generic message).

### E. Story ↔ Storyboard ↔ Scene Canvas linking

- Shared navigation helpers (`js/scene_links.js` using `sessionStorage` pending keys + timestamp-deduped `flick:story-jump` / `flick:sb-jump` events, and `app.js` `openScene` resetting Canvas to `sceneMode = 'active'` and refreshing when already on Canvas).
- Buttons in every view:
  - Story scene headers: **`AI`**, **`Board`**, **`Canvas`**, **`Note`** (creates scene-linked note block via new `story_block_scenes` side table, rendered inside the scene card with normal save/undo; off-window linked notes remain visible at bottom with Open/Unlink).
  - Storyboard scene headers: **`Script`** (opens linked scene in Story), **`Canvas`** (opens exact scene on Scene Canvas).
  - Canvas filter bar: active-scene dropdown + `‹`/`›` prev/next scene buttons + **`Story`** and **`Board`** jump buttons + **`Scenes`** manager button.
  - Scene Manager & Continuity V2 rows: **`Story` / `Board` / `Canvas`** jump buttons on every row/finding (close overlay first so destination is unobstructed).
- Verified end-to-end in headless Chromium: Story → Board → Canvas → Story lands on the exact scene each time, with filters/episode windows expanded to include target and flash highlight applied.

### F. Web series episodes & 2-hour feature continuity

- Migration **v9** adds side tables only (`episodes`, `scene_episodes`, `story_block_scenes`, `project_series_meta`) — zero alterations to existing table column lists and zero `sql.Row` struct mismatches.
- Project format **Feature film** (default 120 min target) or **Web series (episodes)** selectable in **New Project modal** (with target runtime and initial episode count, default 8) and **`Episodes & format…` modal** (project menu, Story `Format` button, Scene Manager `Episodes…` button).
- Each episode has its own home Act (`act_id`) so existing Act ordering/Storyboard grouping keep working, plus `scene_episodes` links with one documented effective-membership rule (explicit link first, else Act fallback) shared by every endpoint so counts never disagree. Deleting an episode **never deletes scenes, shots, script lines or canvases** (reassigns or unlinks; UI uses two-click confirmation).
- All episodes inside one project share **one canon**: characters/appearance/personality, wardrobe matrix per Act, location bibles/plates, props and prop states, style/palette/lens kit, memory.
- Expanded continuity report (`GET /projects/{id}/continuity` rid 187 extended, `continuity_svc.blood`) keeps the 4 original rules and adds `canon_speaker`, `canon_location` (with `match_location` fix), `duplicate_scene_num` (with `renumber_scenes` fix), `missing_board_shots` (script exists but 0 board shots), `missing_story_text` (board shots but no script), and `episode_runtime` (>20% off target), plus film/series total runtime vs target, scene/shot totals and per-episode runtime summaries. Capped at 1,500 findings for bounded payloads; set-based queries run in ~81 ms on 1,205 scenes / 9,617 shots.
- **Continuity V2 dashboard** on top-bar compass button (`#tb-continuity`) shows summary cards, per-episode pacing table, episode/rule/category filters, `Fix` buttons and `Story` / `Board` / `Canvas` jump buttons per finding.

### G. Management for 1,000 scenes & many shots (tested at 1,205 scenes / 9,617 shots)

- **Story windowing:** loads `/scenes/index` (all-scene lightweight index) + **one** `/script-window` call (default 40 scenes per window, selectable 20/40/80) instead of 1,000 scene-detail calls — eliminating the estimated ~150k DOM nodes. Window pager (`Scenes X–Y of N` Prev/Next/window-size/Jump-to-scene dialog) + episode filter + outline flyout search across **all** scenes. Global scene numbers stay `41`, `42`… on window 2, reorder sends full ID list, dirty edits flushed before window changes, linked notes stay visible, `findLineInData` cached in a WeakMap for O(1) keystroke lookups.
- **Storyboard server pagination (`/storyboard/page`)** automatic when project has >50 scenes (≤50 keep legacy full load): page sizes 10/25/50/100 scenes with pager bar, episode filter and **server-wide search/filter** across all scenes. Scene headers use film-global numbering (`26.1` on page 2, not restarting at 1). Batch `ShotView` builder (`build_shot_views_batch` in `store_shots.blood`) produces identical fields to single-shot builder with preloaded takes/cast/locations/costumes. Global `S.sceneTiles` is never overwritten with page subsets. Search input never loses focus on page turns.
- **Scene Manager modal (`scene_manager.js`)**: server-paged search, episode/status filters, sorting, “Only issues” filter, totals across all filtered scenes (runtime vs target and open issues), per-row Story/Board/Canvas jumps, bulk `Set status`, `Move to episode` (syncs `act_id` too), `Renumber sequentially` (canonical film order, project or episode scope, with confirmation), and `Stage missing frames` (chunked ≤50 scenes/request, normal approvals & budget caps apply, skips existing/in-flight frames).
- **Canvas scale protection:** multi-scene loads batched 8 concurrent requests and capped at **50 scenes per load** with visible cap note; DOM-only viewport culling in `syncNodesDom` (focused/dragging/selected exempt) driven by coalesced `requestAnimationFrame` on camera moves while `visibleNodesForRender()` stays full-index for minimap, fit and wires.
- **Canonical film order fix (after follow-up check):** scale endpoints and Story client now all use `list_all_scenes` canonical film order (`act.ord` then `scenes.ord`) rather than sorting by act-local `scenes.ord`. Renumber operations also follow this canonical order.

### H. Rightmost vertical toolbar removed & Settings moved to top

- Verified in live DOM that the full-height element on the right edge was the right-docked AI chat dock (`.flick-side`, 332 px wide, auto-expanded on Canvas by `switchTab`). Chat now renders as a **floating bottom-right panel** (no `flick-side` class on any tab, `chat-side-open` margin removed), **starts collapsed** on boot and every tab switch, and is toggled from a new top-bar **`AI Director`** button or the compact bottom bar. Existing chat exports and composer isolation are preserved.
- Added top-bar **`Settings`** button (`#tb-settings`) wired on every top-bar render to `openSettingsModal` (left-rail gear also kept). Tightened top-bar gaps so Settings, AI Director and all existing buttons fit at 1440px; below 1280px Settings/AI Director text labels collapse to icon-only cleanly.

---

## 2. Verification performed (all passing)

- **Blood gates on final code:** `blood test` **exit 0** (`picked=48 executed=34 passed=48 failed=0 skipped=0 refused=0`, including 6 H3 Image tests, 7 AI/skills/LLM-mode tests, 4 scale/episode/continuity tests); `blood check .` **exit 0**; `blood lint .` **exit 0**; `blood build server.main -o bin/flicklong-server` **exit 0**.
- **JS linking:** Node 22 `vm.SourceTextModule` link checks passed for 9 entry modules (32 modules in full app graph). `oxlint` is not installed on this machine; browser E2E confirmed 0 runtime/undefined-variable errors.
- **Headless Chromium E2E (Playwright `chrome-headless-shell`, isolated servers & `/tmp` DBs):**
  - Feature pass: shell Settings/chat/no-right-dock assertions, H3 `$0.06/img` dropdown & Run labels, real local mock-LLM HTTP AI prompt refine & Apply into `#cs-ig-prompt`, AI motion prompt refine, local fallback, Story AI refine with 5 skill cards → preview → Apply → top-bar Undo, Story↔Board↔Canvas bidirectional jumps, Episodes modal create series/episodes/add scene, Scene Manager, Continuity V2 — **all passed, 0 page errors**.
  - Scale pass at **1,205 scenes and 9,617 shots**:
    - Story window loaded in **397 ms** with **40 scene cards** and **2,598 DOM elements** (vs ~153,000 unwindowed); page 2 first number `41`; jump dialog to index 1100 rendered scene **1101**.
    - Storyboard paged loaded in **1,095 ms** (`Scenes 1–25 of 1,205 · Page 1 of 49`, **177 shot rows** instead of ~9,600); cross-page server search found exact late scene (`Scenes 1–1 of 1`) with input preserved.
    - Scene Manager server filter narrowed to 1 row; bulk `Set status` persisted to DB; `Story` jump closed overlay and landed on target scene.
    - Canvas dropdown had **1,205 options**; `All scenes in film` fired **exactly 50** canvas requests with cap notice visible; Continuity V2 rendered findings + episode table; floating chat opened at ~370×477 without docking.
  - Post-follow-up pass on isolated server: `/script-window` slices match `/scenes/index` order verbatim; normal `Add scene` inserts immediately after window end and renders the new card on screen; episode-filtered `Add scene` also renders the new scene; `LLM Mode` dropdown saves/reloads `local_only` and `auto` — all passed with **0 failed API calls and 0 page errors**.
- **Live server on port 8080 restarted on rebuilt binary** (real DB migrated additively to v9; SQLite online backup before restart saved at `/tmp/flicklong_db_pre_v9_backup.db`). Read-only live smoke on port 8080 confirmed `/healthz`, `/skills` (5), `/episodes`, `/script-window`, Settings LLM Mode dropdown and Story view — **0 failed API calls, 0 page errors**. Your real project data was not modified by smoke tests.

## 3. Honest boundaries / what still needs your keys or later work

- **Live cloud H3 Image generation** on a real RunPod Serverless endpoint was not run here (needs your RunPod API key and H3-Image-equipped serverless endpoint; H3 pipeline was verified with stubbed HTTP + real `ffmpeg` conversion tests). One-time H3 Image licence acceptance is required on first Run in the UI.
- **Hosted LLM APIs (OpenRouter/Kimi/OpenAI)** were not billed during verification — tested with Blood `http.ClientStubCtrl` stubs and a real local HTTP mock OpenAI-compatible server. Set `llm_base` (e.g. `https://openrouter.ai/api/v1`), `llm_key` and `llm_model` in Settings and LLM Mode `Auto` or `AI only` to use Kimi on OpenRouter.
- **Prompt/story refinement context is text-based** (reference roles, note bodies, canon bibles) — not vision `image_url` pixel input, so the LLM is not told it “saw” image pixels. Local mode is clearly labeled template/craft tidy, never AI.
- **Video generation and RunPod auto-pod creation/volume/idle-delete features remain deferred** per your instruction (`runpod-integration.md` Slices 1–4, `gap-videos.md` roadmap). Canvas `Video › → Motion prompt guide…` read-only guide from the previous turn remains available.
- Pixel-level VLM visual QA on rendered frames is not implemented (canon/script/axis/runtime continuity rules are implemented and linked to Story/Board/Canvas).

## 4. Running & using

- Server is already running on **`http://127.0.0.1:8080`** with the rebuilt binary and new routes live.
- To start manually from repo root: `./run.sh` (supports `FLICK_PORT`, `FLICK_DB_PATH`, `SKIP_BUILD=1`, `RUN_TESTS=1`).
- Where to find the new UI:
  - **Settings** (top bar, gear) → RunPod H3 Image endpoint ID and **LLM Mode** dropdown; Save refreshes model availability.
  - **Image panel** (`+` → `Generate Image` or image node `Image ›`): pick `MiniMax H3 Image (RunPod Serverless)` or a RunPod Public model → `✨ Refine` → review/apply → Run.
  - **Story:** top-bar `✨ Refine` / `Skills` / `Scenes` / episode dropdown, window pager, scene header `AI` / `Board` / `Canvas` / `Note` buttons; `Series`/`Feature` button opens Episodes & format modal.
  - **Storyboard:** pager bar with Episode dropdown, `Manage scenes`, scene header `Script` / `Canvas` buttons; stage modal `Individual prompts & AI refine` and approval row `✨ Refine`.
  - **Canvas:** filter bar scene dropdown + prev/next + `Story` / `Board` / `Scenes` buttons; top-bar compass icon opens Continuity V2.

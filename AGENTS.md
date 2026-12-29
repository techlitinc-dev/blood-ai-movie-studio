# FLICKLONG Studio

Feature-film AI director's studio written in **Blood 0.0.25** (backend, SQL store, migrations, prompt compilers, shot planner, continuity checks, procedural cinema concept renderer, RunPod/OpenAI/Gemini HTTP adapters, local + LLM Director agent, timeline & ffmpeg MP4 master export) with a zero-build vanilla ES-module browser UI served from `server/web_static/`.

## Layout

- `workspace.blood` — workspace manifest (`core`, `server`). `package.lock` is committed/locked.
- `core/` — pure film domain types, image/motion prompt compilers, continuity math (`core/continuity.blood`), Fountain parser, film-literate shot planner (`core/planner.blood`) + VM tests (`core/core_tests.blood`).
- `server/` — Blood HTTP server (`api.blood`, `api_routes_*.blood`, `StudioApp.Root`; ext route dispatch through `api_ext.blood` → `ext_canvas_api.blood` rids 301–308, `ext_assets_api.blood` 330–341, `ext_story_api.blood` 370–386, `ext_gen_api.blood` 400–409, `ext_proj_api.blood` 430–434), SQLite migrations v1–v7 & repositories (`schema.blood`, `store_*.blood`, `store_story_blocks.blood`, `store_assets.blood`, `store_projects_ext.blood`), script I/O & PDF builder (`script_io.blood`, `script_import_ext.blood` — `pdftotext`/`unzip` subprocesses and pure-Blood PDF 1.4 writer), generation jobs/approvals/refs (`gen_jobs.blood`, `gen_policy.blood`, `gen_refs.blood`, `gen_providers*.blood`), background tick worker (`worker_tick.blood` called by `http.serve_with` `tick_ms: 1500` — advances jobs, exports and agent messages; `/api/v1/poll` only reads state), procedural art renderer (`art*.blood`), audio processing (`audio_proc.blood`), timeline & export (`timeline_svc.blood`, `export_worker.blood`), agent brain (`agent_director.blood`, `agent_craft.blood`, `agent_ext_tools.blood` LLM tool loop + local intents + memory context), demo seed (`seed.blood`), native tests (`integration_tests.blood`, `ext_features_tests.blood`).
- `server/web_static/` — zero-build vanilla ES-module SPA (`index.html`, `styles.css` plus `styles_ext_canvas.css`, `styles_ext_story.css`, `styles_ext_sb.css`, `styles_ext_shell.css`). Keep the shared helper modules in mind before adding duplicate UI:
  - `js/api.js` (`api`, `esc`, `icon`, `toast`, `openModal` — replaces `#modal-root` so nested modals must be separate fixed overlays, `mediaUrl`, `readFileAsB64`, option/label constants) and `js/state.js` (`S`).
  - `js/ui_ext.js` — `showExtMenu`/`showAnchoredMenu`/`closeExtMenus` (white flyout submenus, `subtitle` two-line rows, `rowHtml`+`bind` custom rows like the Extract Frame 3-icon row), `openColorRow`/`closeColorRows` (5 presets, Recent 5 with `×`, custom picker), `downloadUrl`, `downloadTextFile`. Also exposed on `window` (`__extMenu`, `__colorRow`, etc.).
  - Canvas: `views_canvas.js` + `cv_util.js`/`cv_nodes.js`/`cv_panels.js` (keyed DOM diff sync + pooled `<video>`/`<audio>` so polling and camera pans never reset playback or focused textareas; sections sorted first in DOM as background). Listens for `'flick:locate-node'` (`detail: {nodeId, sceneId, canvasId}`), `'flick:refresh-canvas'`, `'flick-canvas-redraw'`, `'flick:escape'`. `#cv-assets-btn` is bound ONLY by `assets_drawer.js` via delegated click — never bind it in canvas code too.
  - Story: `views_story.js` + `story_blocks.js`/`story_dialogs.js`/`story_import.js`. Exports `renderStoryView, toggleFloatingStory, refreshFloatingStory, loadStoryData, openImportModal` (+ `autoSize`); embeds Storyboard via dynamic `import('./views_storyboard.js')` + `renderStoryboardView(mountEl)`.
  - Storyboard & Large Shot: `views_storyboard.js` (`renderStoryboardView(targetEl = null)` — non-null `targetEl` ≠ `#view` means embedded in Story with no duplicate switch; `stageItemsModal`, `renderApprovalDecisionUI`, `openPlanModal`, `openTakesModal`, `openShotDetailsModal`, `loadStoryboardData`, `mediaThumbForShot`) + `sb_stage.js`/`sb_entities.js`/`sb_large_shot.js`. Large Shot is a fixed overlay at `z-index: 90` so `.modal-backdrop` (`100`) and menus stack above it.
  - Chat, Share, Assets: `views_chat.js` (preserve `initChatsForProject, renderChatDock, pollChatMessages, openApprovalsModal`; composer isolated from poll), `share_shell.js` (sets `window.__openShareModal`, `window.__openGlobalMemory`, handles `'flick:open-share'`, Studio Home `.film-card` `⋯` menus via MutationObserver; side-effect imports `./assets_drawer.js` which `app.js` loads transitively through `share_shell.js`).

## Commands (run from repo root)

Toolchain PATH on this machine:
```bash
export PATH="$HOME/.local/bin:$HOME/.blood/bin:$PATH"
```

Finish gates (all must pass):
```bash
blood test          # full workspace tests (native SQL/render/export tests + VM core tests)
blood check .       # type & effect check across all definitions (including uncalled helpers)
blood lint .        # exits 0 on advice-only output; blood-lint.json configures allowed rules
mkdir -p bin && blood build server.main -o bin/flicklong-server
```

Run the studio (SQLite DB defaults to `data/flicklong.db`; first start on an empty DB seeds the demo film *The Last Ferry*):
```bash
./bin/flicklong-server                 # http://127.0.0.1:8080
FLICK_PORT=8090 FLICK_DB_PATH=data/test.db ./bin/flicklong-server
```

## Blood v0.0.25 gotchas to respect when editing

- `let` (mutable by default — never `let mut`), no semicolons, no ternary, no `+` string concat (use `"${a}"`), no `as`. No `.to_str()` on ints (`"${n}"`), no `str.slice` (`s[a..b].clone()`), no `.as_bytes()`, no `.Ok/.Err` pattern access on Results/Options (`try/catch` and `??` instead; `s.find(sub)` fails `NotFound` so use `s.find(sub) ?? std.u64.MAX`). Array literals `["a","b"]` are fixed `[str; N]` (no `.contains` on slices — `Vec` has it, or pass slice to `to_vec()`).
- Copy `.clone()` strings in struct literals and loop/vector values (`for x in vec` binds a borrowed view); `.len()` returns `u64`; `.to_i64()` converts `u64 → i64`; bare read params returned from a fn need `.clone()` (or `move` param + `move` at call sites); `(opt ?? fallback).clone()`. Clone before `with_header` inside `try`.
- Never run parallel Edit and `blood build`/`check`/`test` on the same files: `blood build` snapshots sources when it starts, so editing `.blood` in parallel produces a binary that silently lacks the last edit (and leaves the old process serving if you didn't restart it). Also run parallel Edits on different files only, never the same file.
- **`ffmpeg` argv:** `std.sys.argv_command(["ffmpeg", ...])` runs the full argv reliably (used by `run_cmd_args` and `run_ffmpeg_try` — never build `command("ffmpeg")` and then also append `"ffmpeg"` from `args`, which produced `ffmpeg ffmpeg ...` and silently broke thumbnails/posters/peaks/Extract Frame). `std.sys.argv_command` sets `stdout = Stream.Null`; use `std.sys.command(...)` + `std.sys.arg(...)` (default `Stream.Capture`) when stdout must be captured (`unzip -p`, etc.), and note `pdftotext` writes to an output file path argument.
- `sql` raw `BEGIN/COMMIT` fails — batch `sql.Query` lists through `run_queries_tx` (`sql.tx_write`).
- `@derive(sql.Row)` structs must have EXACTLY the columns in every `SELECT` list — never add columns to `NodeRow`, `TakeRow`, etc.; read extra side-table fields (`node_extras`, `take_extras`, `project_extras`) into their own row structs (`NodeExtraRow`, `TakeExtraRow`) or expose them via `CanvasPayload.extras` / `take_extras`. Never add `project_id` to `canvas_nodes` queries (it only has `canvas_id`/`scene_id`).
- Undo (`store_undo.blood`): `UndoStep` of `kind: "delete_row"` carries `data_json: "{}"` and `target_rev` — match `kind` and table BEFORE `jdec` (decoding `"{}"` into defaultless `NodeRow` silently failed undo of node creation). `apply_steps_undo` runs steps in reverse order and marks the group `undone` once `reverted > 0`. `restore` uses `WHERE rev = target_rev`, so store `orig.rev + 1` after an update increments rev.
- Common response wrappers (read keys, don't assume bare rows): `GET /projects/{id}` → `ProjectBundle` `{project, acts, characters, locations, props, ...}`; `GET /scenes/{id}` → `SceneDetailBundle` `{scene, lines, shots, canvas_id, coverage}`; `GET /locations/{id}/plates` → `{location, plates}`; `GET /assets` → `{items, folders}`; `SharingView` is `{is_shared: bool, link_access, share_token, path}` with `rotate_token` on `PATCH`. Seed scenes can share `scene_num` across acts — order by `ord` and display sequential scene index (`1, 2, 3…`) so shot numbers `1.1` never collide. `table_json` is `{"header": bool, "rows": [[str,...]]}`. Story block kinds are a fixed whitelist (`heading1..3`, `paragraph`, `bullet`, `numbered`, `quote`, `divider`, `table`, `script`, `project_memory`, `note`) — `after_block_id: ""` appends at end on create (`move` treats `""` as start). Prompt edges (`role: "prompt"`, cardinality 1 per dst) sync linked note bodies only into `status = 'staged'` generations.
- Local storage honesty: `@std.Json(rename: ...)` works on structs; do NOT use `@std.Json(raw)` when JSON field names differ from Blood field names (caused the old MCP wire-format bug).
- Tests with SQLite (`sql.sqlite.Memory`/`Open`) require native engine; `render_local_take_now` / `advance_jobs` need `http.Client` in scope (`http.Client.Stub(http.ClientStubConfig.empty())` works offline for local jobs). External `pdftotext`, `unzip` and `ffmpeg`/`ffprobe` must be on `PATH` for PDF/DOCX import and media transcode/peaks/extract endpoints.

## Local vs cloud generation honesty

- **Offline out of the box ($0):** Studio Concept Art painter (RGBA pixel renderer → JPEG via `image` package) and Studio Motion Clip (`ffmpeg` Ken-Burns/motion MP4 at 1280×536 24fps) plus `ffmpeg` master MP4 export with CMX3600 EDL and CSV sidecars. UI labels these `Studio Concept Art (Local)` and `Studio Motion Clip (Local MP4)`.
- **Cloud adapters (need user keys in Settings):** RunPod Serverless ComfyUI workflows (`build_flux_api_workflow`, `build_wan_api_workflow`, `/run` + `/status` polling, S3/base64 output ingest), OpenAI Images API (`/images/edits` multipart when reference images wired, `/images/generations` otherwise), Gemini image API (`inlineData` parts for reference images), Black Forest Labs Flux Pro (`bfl` provider, `bfl-flux-pro` model, `bfl_key`), and OpenAI-compatible `/chat/completions` LLM brain with real tool loop for the Director agent. Keys live in `settings_kv` (`gen_keys`); unavailable cloud models are disabled in UI dropdowns and rejected by the server with 400 `model_unavailable` rather than silently falling back to local renders.

## UI verification notes on this machine

- Firefox Snap on this machine fails headless `--screenshot` (`RenderCompositorSWGL failed mapping default framebuffer`) and wastes timeouts; geckodriver headless Firefox and Chrome for Testing `chrome-headless-shell` (via Puppeteer with `--no-sandbox`) both work for real browser DOM/E2E runs. Standalone Node 22 (`node --experimental-vm-modules` with `vm.SourceTextModule`) checks ES module syntax and links all named imports/exports; `oxlint` with `no-undef` catches missing imports that linking alone cannot see. Always run live browser checks against an isolated server (`FLICK_PORT` ≠ 8080, `FLICK_DB_PATH` in `/tmp`, working directory with `server` symlinked to the repo `server/` and `data` symlinked to a temp dir so smoke uploads/media never touch real `data/`).

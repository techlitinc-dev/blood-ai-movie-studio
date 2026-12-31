# Separate Folder Per Project + Asset Manager Organization

Status: plan only (not yet implemented)
Owner request: one separate folder for each project (film) on disk, with the Asset Manager (Reference Library, Assets drawer, and image pickers) organized around that per-project folder — covering everything.

## 1. Goal and what is true today

- Every film (project) gets its own readable folder on disk under `data/media/projects/`, with fixed subfolders by purpose.
- All new files belonging to a film are saved inside that film's folder: uploads, character sheets, face/body references, costumes, props, generated takes, audio, and exports.
- The Asset Manager shows each film's items grouped into standard folders automatically, so existing items also look organized without moving any old files on disk.
- Cross-film mixing never happens by default: Library views and image pickers open on the current film's folders only. Borrowing from another film requires an explicit switch.

Current state verified in the codebase:

- `data/media/` holds ~680 loose files at one level (`face_ch_*.jpg`, `clip_gn_*.mp4`, etc.) plus `assets/`, `audio/`, `edits/`, `exports/`, `gnm/`, `stage_models/`.
- Nested directories under `data/media/` are already served at `/media/...` (for example `data/media/gnm/<jobId>/` is served at `/media/gnm/<jobId>/...`, and `data/media/stage_models/` at `/media/stage_models/...`). No new static file route is needed for `data/media/projects/...`.
- Asset tables already exist in `server/store_assets.blood`:
  - `reference_assets` has `project_id`, `kind`, `folder_id`, `favorite`, `archived`, `saved`, `name`, `asset_path`, `thumb_path`, etc.
  - `asset_folders` has `id`, `project_id`, `name`, `created_ns`.
  - `query_assets_filtered(project_id, folder_id, filter, q, kind)` already filters by `project_id` and `folder_id`, plus special filters (`ungrouped`, `favorite`, `archived`, `saved`).
- The Asset Manager UI is `server/web_static/js/assets_drawer.js`, opened via the left rail `library` ("Reference Library", `app.js`) and canvas assets button. Its folder column currently shows `__all__` (All assets), `__generated__` (Generated), `__ungrouped__` (Ungrouped), and custom `asset_folders` rows, with New / Rename / Delete folder and Move to folder.
- `app.js` `TABS` has no separate top-level Assets tab; `library` in `RAIL_ITEMS` opens the Reference Library surface.

## 2. Folder layout on disk

For a project with title `Pastoral Soft 35mm` and id `prj_00000eb65b559bd1`:

```
data/media/projects/
  pastoral-soft-35mm_eb65/
    uploads/                 uploaded files (images, videos, audio)
    character_sheets/        3-panel sheets and turnaround sheets
    characters/              face/body refs, expressions (subfolder per character)
      neha/
        face_01.png
        body_01.png
    costumes/                costume reference images
    props/                   prop reference images
    takes/                   generated image and video takes
    audio/                   voice lines, TTS, music, sound mixes
    exports/                 final MP4s, CMX3600 EDL, CSV sidecars, stage exports
```

Rules:

- Folder name is `<slugified-project-title>_<id-tail>` (lowercase ASCII slug of title, non-`[a-z0-9]` runs collapsed to `-`, plus the last 4 hex/alphanumeric characters of the project id, with a fallback of sanitized id when too short).
  - Two films with identical titles still get distinct folders.
  - Renaming a film never renames its folder, so saved paths never break.
- Character subfolders under `characters/` use `<slugified-character-name>_<char-id-tail>/` for the same collision-safe reason.
- Corresponding browser URL for a disk file `data/media/projects/<dir>/<sub>/<file>` is `/media/projects/<dir>/<sub>/<file>`.
- Subfolders are created lazily (`mkdir -p` equivalent via Blood `std.sys.Fs`) when the first file is written into them, and can be ensured on project creation.

## 3. Backend design

### 3.1 One shared path helper (Blood)

Add small pure helper functions (kept in `server/store_assets.blood` or a new `server/project_media.blood`):

- `project_media_dir_name(project_id: str) -> str` — computes the stable `<slug>_<tail>` directory name.
  - Note: pure function from `project_id` (or `project_id` + optional slug hint passed in) so helpers in hot workers do not need extra SQL lookups if a slug is stored.
  - Recommended: compute from `project_id` alone (for example `film_<id-suffix>` or `<slug>` cached in `project_extras`), so any caller with only `project_id` gets the exact same folder without a project query. Simplest reliable choice: `proj_<id-tail>` or `<slug>-<id-tail>` resolved once and cached in `project_extras` KV `media_folder_name`. Decision to lock at implementation start: store `media_folder_name` once in `project_extras` on first use; fallback to `film_<sanitized-id-tail>` if `project_extras` is unavailable in a context. Folder names must be deterministic and immutable once written to DB rows.
- `project_media_rel_dir(project_id: str, category: str, character_id: str = "") -> str` — returns the relative directory under `data/media`, e.g. `projects/pastoral-soft-35mm_eb65/character_sheets` (plus creates the directory on disk in an effectful wrapper `ensure_project_media_dir`).
- `project_media_paths(project_id, category, filename, character_id = "") -> (disk_path, url_path)` — creates the directory and returns both `data/media/...` and `/media/projects/...` strings.
- Allowed `category` values map 1:1 to the fixed subfolder names (`uploads`, `character_sheets`, `characters`, `costumes`, `props`, `takes`, `audio`, `exports`). Unknown category falls back to `uploads`.

### 3.2 Where new writes route through the helper

Only places that write final persisted files change; temporary staging stays in `data/tmp/`:

1. Asset uploads (`/api/v1/uploads` handling and `store_assets.blood` asset creation, `save_take_as_asset_full`): uploads save into `uploads/` (or caller-specified category such as `costumes`, `props`, `character_sheets` passed from UI, validated against the allowed list).
2. Generation success ingest (`finalize_gen_success` in `server/gen_jobs.blood` and the model-specific workers/ingest paths in `gen_runpod_public.blood`, `gen_h3_image.blood`, `gen_openai_image.blood`, `gen_runpod_pod.blood`):
   - `kind == "character_sheet"` saves final image into `character_sheets/`.
   - Other frame generations save into `takes/`.
   - Character ref / sheet saves (`characters.face_path`, `characters.sheet_path`, `character_refs` inserts in `finalize_gen_success`, `gnm_api` captures, canvas ref saves) save into `characters/<char-folder>/` when a `character_id` is known.
3. Audio / TTS / sound mix outputs and media-job outputs that belong to a project (`audio_proc.blood`, `video_ext_api.blood` TTS, `video_media_ops.blood` where `project_id` is known): save into `audio/` (or `takes/` for video ops). Items whose `project_id` is unknown keep their existing location.
4. Exports (`export_worker.blood`, `stage_api.blood` MP4/PNG export): save into `exports/`.

Existing files and rows are never moved or rewritten by this change. Every old `asset_path` (`/media/...`) continues to resolve to the old file location.

### 3.3 Optional one-click "Tidy files on disk" (deferred / separate step)

Moving existing files on disk is the only risky operation because file paths are referenced from multiple tables:

- `reference_assets.asset_path`, `reference_assets.thumb_path`
- `takes.asset_path`, `takes.thumb_path`
- `characters.face_path`, `characters.sheet_path`
- `character_refs.asset_path` (and related ref columns)
- `location_plates` / `props.asset_path` (if they reference project media)

Therefore default organization does not move any files. An optional explicit action can later copy/move a film's files into its folder and update all referencing columns in one transaction (never deleting the source file until DB commit and verification succeed). This is intentionally separate from the main feature.

## 4. Asset Manager changes (UI + filtering)

Applies to `server/web_static/js/assets_drawer.js` and the shared picker components.

### 4.1 Current film banner and scope

- Top of Asset Manager shows: current film title + its folder path (`data/media/projects/<folder>/`).
- Default scope is `S.projectId` only (this is already how `/assets` queries work — keep it strict; never send empty `project_id`).
- A deliberate "Borrow from another film…" option (in pickers only, never default Library browsing) lets the user switch to another project's folders read-only; chosen images still get added as refs/assets to the current film as appropriate.

### 4.2 Standard folders in every film

The folder column always shows these built-in folders first (above custom `asset_folders`), even when empty:

1. All Media (`__all__`)
2. Generated Media (`__generated__` — existing view preserved)
3. Uploads (items uploaded via upload endpoints / Library upload)
4. Character Sheets (`character_sheet` takes / saved sheets)
5. Faces & Character Refs (face/headshot/full-body/turnaround refs, `character_refs` gallery items saved as assets)
6. Costumes
7. Props
8. Audio
9. Exports
10. Custom folders (`asset_folders` rows for this project, unchanged: New, Rename, Delete, Move to folder)
11. Ungrouped (only items that genuinely match none of the above)

### 4.3 How an item is classified without a DB migration (or with optional tag)

Classification uses fields that already exist on `reference_assets` / Library pseudo-assets, avoiding schema migration where possible:

- Uploads: assets created through the upload endpoint (identified by upload origin — store an explicit marker or folder category tag in `name`/metadata or side table; cleanest minimal backend addition is an optional `category` field on upload/save requests mapped to a real `folder_id` of an auto-created per-project folder, OR a small `asset_categories` mapping keyed by asset/take id if we want zero writes into `folder_id` for custom folders).
  - Preferred clean implementation: **auto-create hidden/system-owned folder rows per category in `asset_folders`** (fixed deterministic ids, e.g. `afld_sys_<projectTail>_sheets`), and set `reference_assets.folder_id` to that category folder on auto-save. Then existing `query_assets_filtered`, `Move to folder`, `PATCH /assets/{id}` and folder counts all work with zero SQL changes, and moving an item to another folder just updates `folder_id` as today. Keep `__generated__` virtual view working for all takes regardless of folder.
  - Category folder rows are recognized by reserved id prefix or exact reserved name so the UI labels them cleanly and prevents accidental name collisions with user folders.
- Classification precedence when auto-filing a newly saved asset/take:
  - Explicit category passed by the saving flow (e.g. `category: "costumes"` from Costume upload) wins.
  - Otherwise `kind: "character_sheet"` (or preset `three_panel_ghost` sheet) → Character Sheets.
  - Otherwise costume save action → Costumes; prop save action → Props.
  - Otherwise character ref kinds (`face_closeup`, `expression`, `expression_sheet`, `body`, `character_sheet`, turnaround kinds) → Faces & Character Refs (or Character Sheets for full sheets).
  - Otherwise uploaded file → Uploads (or the currently open custom folder when uploading inside a custom folder, as today).
  - Otherwise generated take → Generated Media (and `takes/` folder on disk).
- Existing items created before this feature: matched into standard category views when they are not in a user custom folder, by `kind` and known take kinds — without changing their rows. Items the user already placed into custom `asset_folders` stay where the user put them.

### 4.4 Asset Manager actions preserved

Keep all existing working behavior: New folder, Rename folder, Delete folder (items return to ungrouped, never deleted from disk by folder deletion), Move to folder, Favorite, Archive, Search, kind filter, multi-select, place on canvas, Send to scene, and Generated view (`isTake` handling — never PATCH favorite/delete takes via `/assets/{id}`).

## 5. Pickers share the folder view

One reusable visual thumbnail picker (replacing long text `<select>` dropdowns in the 3-Panel modal and reusable for generator refs later) has:

- Folder sidebar/tabs showing the standard folders of the current film (Uploads, Character Sheets, Faces & Character Refs, Costumes, Props, Generated Media, custom folders).
- Source tabs alongside folders: `This film's library` (default), `On this canvas`, `Character's refs`, and explicit `Other films…` switch at the bottom.
- Multi-select for Props, single-select for Body / Face / Costume.
- Upload button inside the picker uploads directly into the current film's matching disk subfolder (`uploads/`, `costumes/`, `props/`, or `characters/<name>/`) and auto-files the asset into the matching Asset Manager folder.
- Thumbnails, filename/label, and a checkmark on selected items.

## 6. How the simplified 3-Panel workflow plugs in

1. Entry points use one label **Create 3-Panel Sheet** (Character Bible, `character_card` context menu `"Create 3-Panel Sheet for <Name>"`, Character Design board top bar); 1–2 selected image cards offer `"Make 3-Panel Sheet from selected images"`.
2. Picking a character auto-fills:
   - Face (Image 2) from `face_path` or best matching Character Ref (`face_closeup` / headshot), overridable from a thumbnail strip.
   - Body (Image 1) from a full-body ref / turnaround in this film's assets or Character Refs.
   - Switching character asks before replacing manually edited slots.
3. Slots support drag-and-drop from canvas cards, drag-and-drop of files from the computer, and one-click thumbnail picker browsing **this film's folders** (Costume opens `Costumes` folder first; Props opens `Props` folder first and supports multi-select / multi-drop).
4. Props have corner delete `×`, left/right reorder arrows, and name pre-filled from source title/filename (editable).
5. Model auto-picked to fit ref count and wide aspect; Model / Aspect / Resolution / Quality / Prompt / Negative prompt collapsed under **Advanced settings**; live 3-column mini diagram at top.
6. Generate button shows estimated cost when known, and says **Send for approval** when project approval policy is manual.
7. Result is saved into `data/media/projects/<this-film>/character_sheets/`, placed on canvas, linked in the character's Reference Gallery, and auto-filed into Asset Manager's **Character Sheets** folder for this film.

## 7. Backward compatibility and safety rules

- Never move or rename an existing file under `data/media/` as part of normal operation.
- Never rewrite existing `takes.asset_path`, `characters.face_path`, `characters.sheet_path`, or `reference_assets.asset_path` for old rows.
- Never cross-write files or DB rows into another project: `project_id` always comes from the project owning the generation/upload/asset, never from client-supplied arbitrary folder paths (server computes all folder paths from `project_id` and allowlisted category strings — no path traversal; reject `..`, slashes in filenames).
- Keep unified light theme; pickers/overlays stack-safe (`openOverlay` / self-contained fixed overlays, never nested `openModal`).

## 8. Implementation order

1. Blood path helpers (`project_media_dir_name` / `project_media_rel_dir` / `project_media_paths`) + `project_extras` cached folder name (or deterministic id-only folder name — lock choice at step 1).
2. Route new upload, character sheet, character ref, take, audio and export writes through the helper; pass optional `category` from upload/save requests (allowlisted server-side).
3. System category folders in `asset_folders` + auto-filing on asset save; include `category_folders` or standard folder metadata in `GET /assets` response (`folders` list extended with `system: true, key: "sheets"` flags so UI renders clean labels).
4. Update `assets_drawer.js` folder column and banner to render standard folders + custom folders while preserving all existing actions and `isTake` rules.
5. Build shared visual folder thumbnail picker and wire it into `character_sheet_workflow.js`, plus Phase 1–3 3-panel simplification (entry labels in `views_canvas.js` and `views_bibles.js`).
6. Optional separate step later: explicit "Tidy files on disk" migration with transactional DB path updates.

## 9. Verification plan

- Blood finish gates (from repo root, with `export PATH="$HOME/.local/bin:$HOME/.blood/bin:$PATH"`):
  - `BLOOD_JOBS=1 BLOOD_THREADS=2 blood test`
  - `BLOOD_JOBS=1 BLOOD_THREADS=2 blood check .`
  - `blood lint .` (no warning-level lint)
  - `BLOOD_JOBS=1 BLOOD_THREADS=2 blood build server.main -o bin/flicklong-server`
- New native Blood tests:
  - Folder naming deterministic per `project_id`, distinct for two projects with the same title, no `/`, `\`, `..` or spaces.
  - URL path matches `/media/<relative path>` for every category; category allowlist rejects invalid categories and traversal filenames.
  - Saving a `three_panel_ghost` `character_sheet` and uploading a costume/prop file produces `data/media/projects/<folder>/...` paths and files land on disk there; old asset rows keep their exact paths.
  - Auto-filing places new sheet asset in Character Sheets folder and costume upload in Costumes folder for project A, with zero rows leaking into project B.
- JS ES-module link check with standalone Node 22 (`--experimental-vm-modules`).
- Isolated Playwright E2E (`playwright-core` + `chrome-headless-shell`, `--no-sandbox`, isolated port, `/tmp` DB, temp `data` dir — never touching real `data/`):
  - Create two projects A and B; upload/generate into A → lands in A's disk folder and Asset Manager folders; switching to B shows none of A's assets and creates B's separate folder.
  - Old seed assets still render and remain in their folders.
  - 3-Panel flow: character prefill fills Body & Face; picker browses project folders; costume & prop uploads land in `costumes/` and `props/`; reorder arrows change ref order sent to `/generations/stage`.
- Live user server on port 8080 is not killed or restarted by the agent; remind user to restart and hard-refresh after build.

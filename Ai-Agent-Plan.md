# AI Agent External Authoring — Film Pack & Story-Lock Plan

**Working name:** Flick Film Pack (`flickpack/1`) + External AI Studio Kit + Story-Lock Prompt Engine
**Format file in repo root:** `Ai-Agent-Plan.md`
**Status:** Plan (no production code written yet)
**Goal:** An **external AI agent** (Claude Code, Codex, OpenCode, Cursor, or any web LLM like Claude/ChatGPT/Gemini/Kimi) writes the **entire film** — story bible, visual style arc, screenplay dialogue, scene/shot breakdown, character/costume/location/prop canon, image prompts, style prompts, video/motion prompts, negative prompts, sound and music cues — into one portable file. The user exports context/brief from Flick (or connects over MCP), hands it to that AI, and drops the result back into Flick. One click **validates, previews, and creates everything**: Acts, Scenes, Script/Story lines, Characters + Costumes + Wardrobe, Locations, Props, Shots with cast and dialogue links, Image/Video/Negative prompts, per-act/per-scene Styles, Shot cards on Scene Canvas, and Storyboard-ready specs — **without spending a single cloud generation dollar until the user approves.**

---

## 1. Why this must be built carefully (verified gaps in current code)

These are concrete facts checked against the repo; they explain why a naive "JSON → insert shots" importer would silently break the user's requirement that *image prompts, styles, dialogues and video prompts must follow the story*:

1. **Camera enum parsers fail silently.**
   `core.parse_size`, `core.parse_angle`, and `core.parse_move` (`core/domain.blood:91-201`) fall back to `.Medium`, `.EyeLevel`, and `.Static` on unrecognized strings. If an external AI writes `"wide_angle"` or `"dolly_zoom"`, Flick silently stores Medium / Eye level / Static. Our validator must check **strict canonical codes** (plus an explicit alias normalizer that records every auto-fix in a receipt), never raw `parse_*` fallbacks.
2. **Image prompt path is good — and already supports verbatim prompts.**
   `shots.prompt_override` is returned verbatim by `shot_prompt_compose` (`server/store_shots.blood:125`), flows through `shot_prompt_text` → `compile_item_prompt` (`server/gen_jobs.blood:1275`), and is editable via `PATCH /shots/{id}` (`PatchShotBody.prompt_override`) and the Inspector. When `prompt_override` is empty, Flick composes from `subject/action`, character canon + costumes, location block, weather, camera/lens, lighting, and **`proj.style_prompt` only** (`store_shots.blood:126-154`).
   - Gap: `style` and `palette` and `lens_kit` are project-global (`ProjectRow.style_prompt`, `palette`, `lens_kit`). There is **no per-act or per-scene style override** on `ActRow`/`SceneRow`, so a story-driven visual style progression ("Act I warm Kodak honey → Act III cold steel teal") cannot currently reach `shot_prompt_compose` or video prompts.
   - Gap: `video_item_prompt_canon` (`gen_jobs.blood:230-247`) appends wardrobe only when prompt is empty; custom `prompt_override` on image also bypasses the automatic character/costume style weave unless our pack prompt layering or canon guard handles it.
3. **Custom per-shot video prompts have nowhere persistent to live.**
   `shots` has **no `motion_prompt` column** (`ShotRow` in `server/schema.blood:448-488`).
   - `shot_motion_text(s)` (`store_shots.blood:156-159`) always builds a heuristic string from `s.action`, `cam.move_kind`, and `duration_ms`.
   - `compile_item_prompt` (`gen_jobs.blood:1276`) returns `shot_motion_text(s)` for `kind == "video"` with `it.shot_id`, **ignoring `it.motion_prompt` and `it.prompt`**.
   - `video_item_prompt` (`gen_jobs.blood:200-228`) uses `it.motion_prompt` or `it.prompt` when non-empty, else falls back to heuristic `s.action` text. `PatchShotBody` (`store_shots.blood:25-51`) cannot patch a video prompt at all.
   - Therefore we **must** add a side-table store for per-shot `video_prompt` and wire every stage/run path to read it (Section 5). Without this, Storyboard / Canvas Run would silently regenerate heuristic video prompts and ignore the external AI's work.
4. **Dialogue and subtitles depend on `script_lines` and `shots.line_ids_json`.**
   - `script_lines` rows store `kind` (`action`, `character`, `parenthetical`, `dialogue`, `transition`, `note`; headings live as scenes/acts), `speaker`, `text`, `delivery`. Verified convention in the DB: a `character` cue row has `speaker = text = NAME`, optional `parenthetical` row has `speaker = ''`, and the `dialogue` row has `speaker = NAME` and `text` = spoken line.
   - Story's script view links lines to documents through `script_line_docs(line_id, doc_id)` and `script_docs` (`server/store_story_blocks.blood:223`). Reusable write helpers: `create_scene_full` (`store_story_ops.blood:292`), `insert_lines_inner` (via `append_lines_to_scene_pub` in `store_story_edit.blood:220`), `ensure_starter_blocks_and_doc` and `normalize_story_queries` (`store_fountain.blood:72` calls `run_queries_tx(normalize_story_queries(project_id)?)`).
   - `shots.dialogue` and `shots.line_ids_json` drive SRT subtitle export (`server/export_worker.blood:558-560`) and shot dialogue context in `canon_refs.blood:259`. **`line_ids_json` should contain the covered spoken (`dialogue`) line IDs** so exported `.srt` files contain dialogue, not action lines. `shots.dialogue` holds the matching `"NAME: text"` summary string.
   - Useful provenance columns/tables: `story_block_scenes` links Story blocks to scenes (`schema.blood:105`); `shot_cast` stores per-shot cast (used by `resolve_shot_cast_characters` in `canon_refs.blood`, with manual override flag `shot_cast_manual_<shotId>` in `settings_kv`); `costumes`, `wardrobe` (act-level), and `scene_wardrobe` (scene-level override from migration v14) control effective outfit per scene (`effective_costume_prompt_for_scene`); `character_canon` (v14) stores `locked` and `body_ref_path`.
5. **Existing reusable pieces we should build on, not duplicate:**
   - `core.FountainLine` parser / `import_fountain_full` (`server/store_fountain.blood:10`) and `export_fountain_full` (`:87`) for optional `.fountain` sidecar export.
   - `lint_video_motion_prompt(prompt, duration_s)` in `server/agent_craft.blood:400` — already flags contradictory camera moves (`"static ... push in"`), mood-only prompts, and action stacks, and has native tests (`agent_video_tests.blood:113`).
   - `ensure_canon_blocks_in_prompt` (`ai_refine.blood`) and canon guard logic — reuse dedupe ideas so canon blocks are never duplicated in `layered` prompt mode.
   - `CURATED_STYLES` (42 styles with `id`, `name`, `category`, `prompt`, `negative`, `colors` in `server/web_static/js/curated_styles.js`) — client-side only today. Server needs a generated Blood mirror to validate `curated_style_id` and resolve prompts offline.
   - `POST /mcp` (rid 18 → `handle_mcp_jsonrpc` → `handle_mcp_body` in `server/api.blood:526`) — existing JSON-RPC MCP server with `initialize`, `tools/list` (`mcp_tool_catalog_json()`), `tools/call` (already handles `list_projects`, `get_project_summary`, `read_story`, video tools in `mcp_video_tools.blood`). Perfect hook for live external coding agents.
   - Auth: `/mcp` is inside the authenticated path prefix (`server/auth_api.blood:204`); session middleware accepts session cookie or `Authorization: Bearer <token>`. `POST /api/v1/auth/login` returns `token` for MCP headers. HTTP `max_body` is already `256 MB` (`server/main.blood:26`), so large packs are not body-capped (we will still self-cap imports at 32 MB JSON for RAM safety on this 7.6 GB laptop).

---

## 2. Creative vision: not just a script importer — a **Story DNA** contract

Most script-to-storyboard tools import scene headings and action text, then run a generic template per shot. Our external agent writes **story-traceable cinema**: every style choice, camera decision, image prompt, motion prompt, and line of dialogue carries its reason from the story.

Five signature ideas:

### 2.1 Story Spine (`bible`)
The soul of the film, stored on project fields + a pack metadata side table:
- `title`, `logline`, `genre`, `aspect_ratio`, `fps`, `world_summary` (world rules, era, setting logic).
- `visual_thesis`: one paragraph describing how visual language expresses the theme.
- `style_name`, `style_prompt`, `style_negative`, `palette`, `lens_kit` → written directly to `ProjectRow` columns on create.
- `sound_rules` / `music_policy` (e.g. *"no score until Scene 8; only diegetic rain, engine hum and breath"*) → stored in pack side table and injected into scene `sound` fields and AI Director context (so Director's chat and staged video sound prompts respect it).
- `treatment_notes` → written into Story as non-script `story_blocks` (`heading1` / `paragraph` / `note` kinds only — never invent new block kinds, which are a strict whitelist) linked to scenes via `story_block_scenes`.

### 2.2 Color & Style Script (`style_arc`) — styles that follow the story
An ordered array of visual movements mapped to acts or scenes:
```json
{
  "key": "arc_cold_realization",
  "scope": "act",               // "act" | "scene" | "project"
  "act_key": "act_2",
  "scene_key": "",
  "curated_style_id": "neo-noir-anamorphic",
  "label": "The cold after the betrayal",
  "story_reason": "Ada realizes the ferryman lied; warm sodium light disappears into rain-blue steel.",
  "palette": "#0e222b, #1d4e5f, #7a8b99",
  "style_prompt": "",            // optional custom override; empty = use curated style's prompt
  "style_negative": "",          // optional extra negative terms
  "lens_kit": "anamorphic 35mm vintage primes, 1.8-2.8 aperture feel"
}
```
- Each style entry resolves deterministically to concrete `style_prompt`, `style_negative`, `palette`, `lens_kit` strings at import time and is stored in `style_overrides` side table (`scope = 'project' | 'act' | 'scene'`).
- Resolution order in the prompt engine: **shot override → scene style override → act style override → project `style_prompt`**.
- Prompt-engine style text is stored as **resolved strings**, so offline native generation, RunPod public, pod H3, and OpenAI paths all get identical style language without needing JS.

### 2.3 Character voiceprints & dialogue subtext — dialogue that follows character & story
Characters include `voiceprint` and `arc`:
- `voiceprint`: vocabulary, sentence rhythm, interruptions, things they would *never* say.
- `arc`: how the character changes across the film (stored with canon metadata and included in context re-exports).
- `appearance` + `canonical_block` (strict visual identity block reused in every prompt: face, age markers, build, hair, signature wardrobe base).
- `costumes[]` with `key`, `name`, `prompt`, and assignment per `act_key` (`wardrobe` table) or per `scene_key` (`scene_wardrobe` table — migration v14 side table already exists!). That means a character's prompt automatically uses the *right costume for that story moment*, including a mid-scene costume change if two adjacent scenes have different scene overrides.

Each scene's `lines[]` use an ergonomic structure the importer expands into Flick's native `script_lines` convention:
```json
{ "key": "l_12", "type": "dialogue", "speaker": "ada", "parenthetical": "barely audible", "delivery": "tight, controlled grief", "text": "You should have let the river keep it." }
{ "key": "l_13", "type": "action", "text": "ADA turns the locket over. Her thumb stops on the scratched clasp." }
```
- Importer expands a `dialogue` item into: optional `character` cue row (`kind='character', speaker='ADA', text='ADA'`, linked by parent cue logic) + optional `parenthetical` row + `dialogue` row (`kind='dialogue', speaker='ADA', text=..., delivery=delivery`) — matching verified Flick rows and keeping `speaker` populated on dialogue rows.
- Returns map `line_key ("l_12") → dialogue script_line id` so shots referencing `line_keys: ["l_12"]` get exact `shots.line_ids_json` (spoken IDs for SRT/TTS) and `shots.dialogue` (`"ADA: You should have let the river keep it."`).

### 2.4 Beat Graph & line provenance — shots that follow the story beats
Every scene defines `beats[]` and every shot points to the beat and exact script lines it covers:
```json
"beats": [
  { "key": "b3_choice", "label": "Ada refuses the ferryman's offer", "turn": "She steps away from the gunwale — fear turns to defiance.", "line_keys": ["l_12"] }
]
```
Shot fields `beat_key`, `line_keys`, `dramatic_purpose` (`establish | action | reaction | insert | dialogue_coverage | turn | transition | climax`), and `subtext` are stored in `shot_story_links` side table. This gives Flick three superpowers:
1. **Coverage map (deterministic, no LLM needed):** which dialogue/action lines have shots, which have none, and which shots reference lines that no shot should show (or overlap across incompatible locations).
2. **Story-Lock verification:** warn when a shot's `image_prompt` names a character who is not in that shot's `cast`, or omits the scene's weather/time anchor, or when a beat has dialogue lines whose speakers are absent from all shots covering that beat.
3. **AI Director awareness:** Director chat can answer *"Which beats of Scene 4 have no close-up coverage?"* or *"Reframe the shots covering the betrayal beat to feel more isolated"* using real shot-to-beat links rather than guessing from text.

### 2.5 Story-Lock prompt layers (default `prompt_mode: "layered"`)
External AI prompts are treated as the **creative shot core**, and Flick deterministically layers story context around them **with deduplication** so nothing essential is dropped when an LLM forgets a costume detail or hex palette:

- **Image prompt (`prompt_mode = "layered"`):**
  `<agent image_prompt>` + (if not already present: effective style prompt + palette/lens kit, scene location canonical block + time of day + weather, shot cast `canonical_block` / face anchor + effective costume prompts) → stored/resolved as the shot's effective image prompt.
- **Image prompt (`prompt_mode = "verbatim"`):**
  `<agent image_prompt>` + effective style prompt (unless shot explicitly sets `style_prompt: "none"`) — power-user escape hatch, never silently rewritten with heuristic framing words.
- **Video prompt (`prompt_mode = "layered"` default):**
  `<agent video_prompt>` (motion + camera move + continuity hold) → passed through existing `video_user_prompt_with_dur` duration wrapper so `duration_ms` is respected and `Keep the scene, lighting, and character design consistent.` tail stays intact. Effective style prompt is woven into the stored prompt (or appended once with dedupe) so video models match the scene's visual style arc instead of drifting to generic cinematic look. Effective costume summary can be appended (preserving current `video_item_prompt_canon` intent) when not already in text.
- **Negative prompt:**
  shot `negative_prompt` + style `style_negative` (merged with comma dedupe, capped length) → effective `negative_prompt` fallback when `StageItemIn.negative_prompt` is empty. `prompt_override` on `shots` stays the image prompt source (synced from resolved image prompt on import) so Inspector's prompt box and `PATCH /shots/{id}` keep working natively.

**Important exclusions (do not inject style/canon layers into):**
- 3-panel character sheet preset (`is_three_panel_sheet(it)` / `sheet_preset == "three_panel_ghost"`) — strict reference-order prompt contract.
- Frame custom ComfyUI workflows (`podwf_` image workflows) — AGENTS contract: exact `it.prompt`, no canon/style/negative injection.
- Acting Studio ref2va runs (`perf_preset == "acting"`) — strict `<Picture i>` / `<Video k>` / `<Audio j>` slot-order legend prompts; do not mutate their tag structure. (Pack-authored prompts are for standard shot T2I/I2V/omni shots.)

---

## 3. File formats: `.json` everywhere, `.flickpack` bundle when richer

1. **Plain JSON (`*.flickpack.json` or any `.json`):** canonical, diffable, paste-friendly. Any web chat LLM can output it in a code block; user clicks Copy → Paste into Flick. Also supports `external_references` by `https://` URL (downloaded only on explicit user opt-in during import via existing SSRF-guarded URL import logic from `refs_insp_api.blood`, byte-magic checked).
2. **Bundle (`.flickpack`, a standard ZIP):** for coding agents and binary assets:
   ```
   manifest.json                 # required — flickpack/1 JSON document
   screenplay.fountain           # optional human-readable Fountain export of lines
   agent-notes.md                # optional author's director notes / open questions for the user
   references/<ref_id>.jpg       # optional images keyed in manifest.references[].pack_path
   ```
   - Security for `.flickpack` zip: unpack on server via `unzip` subprocess into a fresh `data/tmp/film_packs/<uuid>/` directory (same subprocess pattern as `script_import_ext.blood`); reject entries containing `..`, absolute paths, or symlinks; cap uncompressed total at 256 MB and entry count at 500; always clean temp dir in `finally`. Never trust `pack_path` without resolving inside the extraction root.
   - Client `.flickpack` zip creation for "Export current project as pack bundle" or "Download Agent Kit (.zip)": do **not** assume an npm library exists (zero-build vanilla UI rule). Use a tiny pure-JS **store-only (no compression) ZIP writer** (~90 lines, CRC32 table + local file headers + central directory — standard format readable by every unzip tool), plus single `.json` download fallback that needs no zip at all.

---

## 4. `flickpack/1` manifest specification

### 4.1 Top-level structure

```json
{
  "schema": "flickpack/1",
  "pack_key": "the-ferryman-returns-v1",
  "version": 1,
  "prompt_mode": "layered",
  "bible": {
    "title": "The Ferryman Returns",
    "logline": "A debt collector crosses a flooded river only to find the ferryman she buried.",
    "genre": "folk noir thriller",
    "aspect_ratio": "2.39:1",
    "fps": 24,
    "world_summary": "Rain-drowned river country, 1980s analogue machines, no cell service, superstition over law.",
    "visual_thesis": "Warm human memory is literally squeezed out of the palette as truth comes to light.",
    "style_name": "Neo-Noir Anamorphic",
    "style_prompt": "Shot on 35mm anamorphic lenses... (or filled from curated style)",
    "style_negative": "flat lighting, oversaturated cartoon colors, watermark, text",
    "palette": "#0e222b, #1d4e5f, #e39b3b",
    "lens_kit": "vintage anamorphic 35/50/85mm primes",
    "music_policy": "no non-diegetic score in Act 1; river sound, hull knocks, breath only",
    "curated_style_id": "neo-noir-anamorphic"
  },
  "style_arc": [],
  "characters": [
    {
      "key": "ada",
      "name": "Ada Venn",
      "role_tier": "lead",
      "age": "34",
      "color_hex": "#c8642d",
      "appearance": "angular face, sharp cheekbones, rain-darkened auburn hair cut above jaw, old scar through left eyebrow, tired grey eyes",
      "canonical_block": "34-year-old woman with angular face, sharp cheekbones, auburn jaw-length hair, thin pale scar through left eyebrow, grey eyes",
      "voiceprint": "short declarative sentences, dry irony, never explains her fear directly; stops mid-sentence when angry",
      "arc": "from controlled detachment to openly risking herself",
      "personality": "guarded, observant, stubbornly loyal",
      "costumes": [
        { "key": "ada_oilskin", "name": "Yellow oilskin coat", "prompt": "worn ochre-yellow oilskin raincoat over dark wool sweater, brass buckles tarnished with salt" },
        { "key": "ada_shirt", "name": "Rolled shirtsleeves", "prompt": "soaked white cotton work shirt with rolled sleeves, dark wool trousers, scar on left forearm" }
      ],
      "act_costumes": { "act_1": "ada_oilskin", "act_2": "ada_shirt" }
    }
  ],
  "locations": [
    { "key": "loc_gunwale", "name": "Ferry deck gunwale", "kind": "exterior", "canonical_block": "rusted iron ferry deck, peeling green paint, coiled hemp rope, diesel skiffs lashed aft, black river water", "palette": "#23382e, #8a6d3b, #10181f" }
  ],
  "props": [
    { "key": "prop_locket", "name": "Brass locket", "description": "oval dented brass locket with a scratched wave engraving, broken hinge" }
  ],
  "acts": [
    {
      "key": "act_1", "title": "Act I — The Crossing", "logline": "Ada hires the boat that never docks.", "mood": "ominous", "target_minutes": 12,
      "wardrobe_defaults": { "ada": "ada_oilskin" },
      "scenes": [
        {
          "key": "sc_1_1",
          "heading": "EXT. FERRY DECK - NIGHT",
          "int_ext": "EXT",
          "location_key": "loc_gunwale",
          "location_name": "Ferry deck gunwale",
          "time_of_day": "night",
          "weather": "heavy rain, wind",
          "synopsis": "Ada recognizes the ferryman by the brass whistle at his belt.",
          "mood": "dread",
          "cont_note": "Rain continuously soaks Ada's shoulders from camera left; whistle stays on right hip.",
          "style_arc_key": "arc_cold_realization",
          "wardrobe_overrides": { "ada": "ada_shirt" },
          "story_notes": ["Opening image must establish Ada alone in frame before the ferryman speaks."],
          "beats": [
            { "key": "b1_recognition", "label": "Recognition at the gunwale", "turn": "Routine fare becomes a ghost encounter", "line_keys": ["l_1", "l_2"] }
          ],
          "lines": [
            { "key": "l_0", "type": "action", "text": "Rain hammers the iron deck. ADA grips the rusted rail, locket clenched in her fist." },
            { "key": "l_1", "type": "dialogue", "speaker": "ada", "parenthetical": "quiet, not looking up", "delivery": "hushed, disbelieving", "text": "That whistle. I buried that whistle." }
          ],
          "shots": [
            {
              "key": "sh_1_1_01",
              "purpose": "establish",
              "beat_key": "b1_recognition",
              "line_keys": [],
              "dramatic_purpose": "establish",
              "subtext": "The river has memory; Ada is small inside a place she thought she escaped.",
              "size": "wide",
              "angle": "eye_level",
              "focal_mm": 35,
              "aperture_tenths": 28,
              "move_kind": "push_in",
              "move_speed": "slow",
              "duration_ms": 5000,
              "composition": "Ada on left third, dark funneling river ahead on right, deep leading lines of rail",
              "axis_side": "a",
              "key_dir": "camera left 10 o'clock",
              "kelvin": 2900,
              "light_mood": "low-key high contrast",
              "light_quality": "hard tungsten practical under rain hood",
              "mood": "dread",
              "subject": "Ada Venn alone at the ferry rail",
              "action": "Ada steps to the rail and stops as lantern light swings toward her face",
              "cast": ["ada"],
              "props": ["prop_locket"],
              "costume_hints": { "ada": "ada_oilskin" },
              "sound": "heavy rain on iron, diesel knock, distant chain rattle, no music",
              "image_prompt": "Wide 35mm anamorphic frame on a rain-lashed ferry deck at night: Ada Venn in a worn ochre oilskin coat stands rigid at the rusted green gunwale, brass locket clenched in her right hand...",
              "video_prompt": "Slow push in over 5s along the rain-slick rail toward Ada as lantern light swings from the right and catches her face; her coat flaps once in the wind, her fist tightens around the locket; camera settles on her widening eyes without cutting.",
              "negative_prompt": "cartoon, anime, plastic skin, extra fingers, dry deck, bright daylight"
            }
          ]
        }
      ]
    }
  ],
  "references": [
    { "key": "ref_ada_face", "kind": "character_face", "target_key": "ada", "url": "", "pack_path": "", "prompt": "tight neutral studio close-up of Ada Venn..." }
  ]
}
```

Note: `line_keys` on shot #1 is intentionally `[]` in example for an establishing shot before dialogue; validator allows shots with zero `line_keys` when `dramatic_purpose` is `establish` / `insert` / `transition` and warns on dialogue coverage shots with no lines.

### 4.2 Canonical enum codes (strict validator contract)

Use exact canonical code strings (`*_code` outputs in `core/domain.blood`, which also round-trip through `parse_*`):

| Field | Allowed canonical values |
|---|---|
| `size` | `extreme_wide`, `wide`, `full`, `medium_wide`, `medium`, `medium_close`, `close_up`, `extreme_close_up`, `insert`, `two_shot` |
| `angle` | `eye_level`, `low`, `high`, `overhead`, `dutch`, `over_shoulder`, `pov`, `aerial` |
| `move_kind` | `static`, `push_in`, `pull_out`, `pan_left`, `pan_right`, `tilt_up`, `tilt_down`, `truck_left`, `truck_right`, `orbit`, `crane`, `handheld`, `follow`, `zoom_in`, `arc_cross` |
| `line.type` (input) | `action`, `dialogue`, `parenthetical`, `transition`, `note` (`scene`/`act` come from `acts`/`scenes` structure, not line rows) |
| `role_tier` | `lead`, `supporting`, `background` |
| `int_ext` | `INT`, `EXT`, `INT/EXT`, `EXT/INT` (normalized uppercase) |
| `axis_side` | `a`, `b` (screen-direction axis side per `ShotRow.axis_side` convention) |
| `location.kind` | `interior`, `exterior` |

Forgiving normalizer (explicit, logged, never silent):
- Known human aliases normalize **before** validation and each emits an `auto_fixes[]` entry in the report, e.g. `"Medium Close-Up"` / `"MCU"` → `"medium_close"`, `"close-up"` → `"close_up"`, `"OTS"` / `"over-the-shoulder"` → `"over_shoulder"`, `"dolly in"` → `"push_in"`, `"handheld tracking"` → `"handheld"`.
- Anything outside canonical + alias table is a **hard lint error with JSON path** (e.g. `acts[0].scenes[0].shots[3].size: unknown size "aerial_wide" (did you mean "wide"?)`) — never silently coerced to `medium`/`static`.

### 4.3 Runtime / story realism warnings (non-blocking, surfaced in preview)
- **Dialogue duration fit:** rough speech duration estimate `words * 360ms + 500ms` (≈165 wpm + breath). If total spoken text in a shot's `line_keys` exceeds `duration_ms` significantly (e.g. `> duration_ms * 1.25`), warn: `"Shot sh_... has 8.2s of dialogue in a 4s shot"` and offer auto-suggestion (extend `duration_ms` to model-snapped fit or split shot).
- **Model frame grids (informational at import):** actual H3 (`17n+5`) and LTX (`8n+1`) snapping happens at stage time per selected model; store exact authored `duration_ms` on the shot and snap during stage as today.
- **Video prompt quality:** run existing `lint_video_motion_prompt(video_prompt, duration_s)` (`agent_craft.blood:400`) and surface its warnings on the shot row in the preview UI (contradictory moves like `"static handheld push in"`, mood-only prompts without subject/camera action, or >2 sequential actions crammed into short duration). Errors vs warnings: contradictions with `move_kind` = warning (or error if `strict_lint: true` set on pack).
- **Axis & continuity hints:** consecutive dialogue shots on opposite `axis_side` without a neutral establishing/over-shoulder bridge → informational warning; missing `location_key` on a scene → warning.

---

## 5. Storage (Migration v15 — side tables ONLY)

Follow the project's hard rule: **never add columns to `shots`, `scenes`, `characters`, `takes`, or `canvas_nodes`**, and never change `ShotRow`/`TakeRow` column counts. Add `v15` in `schema_migrations()` (`server/schema.blood`, currently ends at `version: 14` around line 303).

```sql
CREATE TABLE IF NOT EXISTS film_packs(
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  pack_key TEXT NOT NULL DEFAULT '',
  schema_version TEXT NOT NULL DEFAULT 'flickpack/1',
  title TEXT NOT NULL DEFAULT '',
  content_hash TEXT NOT NULL DEFAULT '',
  source_kind TEXT NOT NULL DEFAULT 'json',     -- json | zip | mcp | ui
  mode TEXT NOT NULL DEFAULT 'create',          -- create | merge
  prompt_mode TEXT NOT NULL DEFAULT 'layered',
  status TEXT NOT NULL DEFAULT 'applied',       -- applied | rolled_back
  receipt_json TEXT NOT NULL DEFAULT '{}',      -- created IDs, updated prev snapshots, mappings, lint summary
  created_ns INTEGER NOT NULL DEFAULT 0,
  updated_ns INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS film_pack_entities(
  project_id TEXT NOT NULL,
  entity_kind TEXT NOT NULL,                    -- scene | shot | line | character | location | prop | costume | beat
  external_key TEXT NOT NULL,                   -- stable key inside pack, e.g. sh_1_1_01
  flick_id TEXT NOT NULL,                       -- current Flick row ID
  pack_id TEXT NOT NULL DEFAULT '',
  updated_ns INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(project_id, entity_kind, external_key)
);
CREATE INDEX IF NOT EXISTS idx_fpe_flick ON film_pack_entities(flick_id);

CREATE TABLE IF NOT EXISTS shot_gen_prompts(
  shot_id TEXT PRIMARY KEY,
  video_prompt TEXT NOT NULL DEFAULT '',
  negative_prompt TEXT NOT NULL DEFAULT '',
  style_prompt TEXT NOT NULL DEFAULT '',        -- optional shot-level style override
  style_negative TEXT NOT NULL DEFAULT '',
  prompt_mode TEXT NOT NULL DEFAULT 'layered',  -- layered | verbatim
  updated_ns INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS style_overrides(
  scope TEXT NOT NULL,                          -- project | act | scene (also shot handled via shot_gen_prompts)
  scope_id TEXT NOT NULL,                       -- project_id, act_id or scene_id
  style_name TEXT NOT NULL DEFAULT '',
  curated_style_id TEXT NOT NULL DEFAULT '',
  style_prompt TEXT NOT NULL DEFAULT '',
  style_negative TEXT NOT NULL DEFAULT '',
  palette TEXT NOT NULL DEFAULT '',
  lens_kit TEXT NOT NULL DEFAULT '',
  story_reason TEXT NOT NULL DEFAULT '',
  arc_key TEXT NOT NULL DEFAULT '',
  updated_ns INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(scope, scope_id)
);

CREATE TABLE IF NOT EXISTS shot_story_links(
  shot_id TEXT PRIMARY KEY,
  scene_id TEXT NOT NULL,
  beat_key TEXT NOT NULL DEFAULT '',
  beat_label TEXT NOT NULL DEFAULT '',
  dramatic_purpose TEXT NOT NULL DEFAULT '',
  subtext TEXT NOT NULL DEFAULT '',
  line_keys_json TEXT NOT NULL DEFAULT '[]',
  spoken_line_ids_json TEXT NOT NULL DEFAULT '[]',
  updated_ns INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS scene_style_state(   -- compact story context for Director & coverage tools
  scene_id TEXT PRIMARY KEY,
  pack_id TEXT NOT NULL DEFAULT '',
  voiceprint_notes_json TEXT NOT NULL DEFAULT '{}',
  sound_policy TEXT NOT NULL DEFAULT '',
  cont_anchor TEXT NOT NULL DEFAULT ''
);
```

Note: `scene_style_state` can be folded into `style_overrides`/KV if reviewers prefer fewer tables; 6 focused side tables is clear and each is cheap.

### Why `shots.prompt_override` still holds the effective image prompt
Storing resolved image prompt into `shots.prompt_override` gives immediate compatibility with:
- `shot_prompt_compose` verbatim branch (`store_shots.blood:125`),
- `compile_item_prompt` shot branch (`gen_jobs.blood:1275`),
- Storyboard / Inspector prompt display and `PATCH /shots/{id}` (`prompt_override`),
- existing prompt preview endpoints (`api_helpers.blood:211`).

When `prompt_mode == "layered"`, `shot_gen_prompts` stores the *raw agent-authored core prompt* too? Keep an `image_core_prompt TEXT NOT NULL DEFAULT ''` column in `shot_gen_prompts` so re-imports and re-linting can distinguish what the AI wrote vs Flick's layered result, and user edits to `prompt_override` still win (`prompt_override` remains authoritative at generation time).

---

## 6. Prompt & style engine wiring (the "must follow the story" guarantee)

Touch points and exact behavior after change:

1. **`shot_prompt_compose` (`server/store_shots.blood:124`)**
   - Keep `if !s.prompt_override.is_empty() { return ... }` verbatim return for image overrides. For composed (non-override) prompts, resolve style via a new helper `effective_style_for_shot(s, proj)`:
     `shot_gen_prompts.style_prompt` (if non-empty) → `style_overrides('scene', s.scene_id)` → `style_overrides('act', s.act_id)` → `proj.style_prompt`.
   - Same chain for `palette` (`style_overrides.palette` fallback `proj.palette`) and `lens_kit`.
   - Also make effective negative prompt helper `effective_negative_for_shot(s)` (`shot_gen_prompts.negative_prompt` merged with resolved style `style_negative`) and wire into `stage_items_full` where `it.negative_prompt` is empty (preserve project `style_negative` fallback for non-pack shots by storing project default or keeping fallback `if none: proj.style_negative`).
2. **`shot_motion_text` / `build_shot_view` (`store_shots.blood:156, 200`)**
   - Keep pure `shot_motion_text(s)` signature or add `shot_motion_text_full(s)` that reads `shot_gen_prompts.video_prompt`:
     - If `video_prompt` non-empty → return `video_user_prompt_with_dur` or base string (check callers: `ShotView.motion_prompt` should be the clean editable prompt string, while `GenRow` prompt at stage time gets duration wrapper via `video_item_prompt`). Cleanest split:
       - `shot_motion_text(s)` stays heuristic fallback only.
       - New `effective_video_prompt_for_shot(s) needs { sql.Db }`: returns stored `shot_gen_prompts.video_prompt` (in `layered` mode already woven with effective style at import/update time, or woven deterministically in helper with dedupe) else `shot_motion_text(s)`.
       - `build_shot_view` sets `motion_prompt` to `shot_gen_prompts.video_prompt` when non-empty else existing `shot_motion_text(s)`. `ShotView` derives `std.Json` only (not `sql.Row`), and `motion_prompt` field already exists — zero struct migration issues.
3. **`compile_item_prompt` (`server/gen_jobs.blood:1269`)**
   - Video branch (`if it.kind == "video"` with `shot_id`): return `effective_video_prompt_for_shot(s)` (instead of unconditional `shot_motion_text(s)`) — but remember `stage_items_full` line 1055 uses `it.prompt` when non-empty before calling `compile_item_prompt`, and `StageItemIn.motion_prompt` is separate. So inspect both:
     - `stage_items_full` (`gen_jobs.blood:1055` area): when `it.kind == "video"` and `it.motion_prompt` non-empty, ensure staged `GenRow` / item prompt uses `it.motion_prompt` (not `compile_item_prompt` ignoring it). Current line 1055 checks `it.prompt` and falls into `compile_item_prompt` (which returns `shot_motion_text`) — check how video `p_ap` sets `prompt` vs `motion_prompt` (around lines 1040-1070 and 1505-1520). Wire explicitly: for video shot items, effective prompt = `it.motion_prompt` (explicit non-empty) → `it.prompt` (explicit non-empty) → `effective_video_prompt_for_shot(s)`.
     - `video_item_prompt` (`gen_jobs.blood:200`): unchanged when `it.motion_prompt`/`it.prompt` supplied; its fallback for shot items should call `effective_video_prompt_for_shot(s)` instead of raw `s.action` heuristic when non-empty stored prompt exists.
4. **`PatchShotBody` + `patch_shot_full` (`store_shots.blood:25`)**
   - Add optional fields `video_prompt: Option<str> = .None`, `negative_prompt: Option<str> = .None` (stored into `shot_gen_prompts` via upsert, not `shots` columns). Update `rev` / cache cleanly and sync timeline/coverage caches as today.
   - Update `update_shot_spec` tool (`agent_ext_tools.blood:540` + schema JSON line 841) to accept `video_prompt` and `negative_prompt` so Director and Inspector can edit imported video prompts.
5. **Run-panel & Canvas video panel prefill**
   - `run-panel` uses the gen row's stored `prompt` / `motion_prompt` from stage time; make sure placeholder creation for a shot-bound video (`POST /generations/placeholder` with `shot_id`) initializes `GenRow.prompt`/`motion_prompt` from `effective_video_prompt_for_shot(s)` and image placeholder `prompt` from `shot_prompt_text` (unless explicit prompt passed). That way `#cv-vidpanel` and `#cv-imgpanel` open showing the pack-authored prompt and Run uses it.
   - Verify `run_panel_full` (`image_ext_api.blood:720`) and video placeholder branch so `motion_prompt` isn't wiped to `""` when panel opens (`image_ext_api.blood:564-565` has `vmotion` fallback logic — preserve imported `motion_prompt` when user didn't clear it).

---

## 7. Importer design (atomic, bulk, idempotent, non-destructive to renders)

New modules (all `namespace server`):
- `server/film_pack_schema.blood` — input structs (`@derive(std.Json)` with defaults) **plus strict pre-decode checks**. Blood gotcha: `@derive(std.Json)` default values make missing keys indistinguishable from explicitly empty strings. Lint must therefore inspect decoded JSON object keys (`std.json` value DOM / key-existence helper) or require non-empty after decode for required fields (`schema == "flickpack/1"`, `bible.title` non-empty, `acts` non-empty, each scene `heading` non-empty, each shot `image_prompt` and `video_prompt` non-empty unless explicit `allow_blank_prompts: true`).
- `server/film_pack_lint.blood` — pure validation + SQL-backed reference checks (for merge targets), returns `FilmPackLintReport { ok, errors, warnings, auto_fixes, summary, coverage, scenes_preview }`. Reusable by HTTP `/validate`, import (always re-lints on commit; refuses `ok == false`), and MCP `validate_film_pack`.
- `server/curated_styles_catalog.blood` — generated from `curated_styles.js` via `scripts/sync_curated_styles.mjs` (Node one-liner script reading JS export or JSON snapshot — zero external deps). Exposes `curated_style_find(id) -> Option<CuratedStyleEntry>` with `prompt`, `negative`, `palette` (joined `colors`). Also export this catalog in Agent Kit so external LLM picks real IDs (`curated_style_id`).
- `server/film_pack_import.blood` — core import engine.

### 7.1 Modes
- **`create` (default, safest):** creates a **brand-new project** from `bible` (using existing project creation store fn — locate `create_project_full` / store fn used by `POST /api/v1/projects` rid 41 so defaults like `approval_mode = "auto"` and `approval_mode`/prefs stay consistent), then populates everything inside it. Never touches an existing film.
- **`merge` (into existing `target_project_id`):**
  - Uses `film_pack_entities(project_id, entity_kind, external_key)` to match pack `key`s to existing Flick row IDs, falling back to conservative natural match (case-insensitive character `name` for characters; scene `heading` + act `ord` only if exactly one match and user chose `match_by_heading: true`; otherwise create new).
  - Default update policy on matched entities: update fields from pack **only when entity was previously created/managed by this `pack_key`** OR user explicitly enables **"Allow updating matched existing rows"** checkbox. Never silently overwrite a user's hand-edited script/prompts: record `rev` before update and store previous row snapshot (`prev_json`) in `receipt_json` for rollback. If `rev` changed mid-import (409 conflict), fail cleanly before transaction commits.
  - `merge` **never deletes** scenes, shots, lines, or takes that are absent from the pack unless user explicitly selects a destructive option we keep OFF by default (or exclude from v1 entirely — v1 never deletes user content on import).

### 7.2 Transaction & write strategy (avoid O(N²) and partial imports)
- Do **not** loop `create_manual_shot_full` for hundreds of shots: each call lists scene shots, runs `normalize_shot_order_queries` for the whole project, relayouts cards, and populates cast (`store_shots.blood:546-583`). With 400 shots that is quadratic work.
- Instead build one `qs: Vec<sql.Query>` list of SQL statements and execute via `run_queries_tx(qs)` (`sql.tx_write` — never raw `BEGIN/COMMIT`, per Blood/AGENTS rules):
  1. Resolve target `project_id` (for `create`, create project row via existing insert query helper or create inside same tx and set `projects` bible columns).
  2. **Acts:** insert `ActRow`s with sequential `ord = (index+1)*1000` (`act_id` pre-generated with `new_id("act")` or helper prefix). Map `act.key → act.id` in memory and record `film_pack_entities` rows.
  3. **Characters / Locations / Props / Costumes:**
     - Insert `CharacterRow`s (`canonical_block`, `appearance`, `personality` combining personality + voiceprint label or keep voiceprint in `scene_style_state`/pack meta — `CharacterRow.personality` is a natural fit for personality + short voiceprint note; keep full structured voiceprint in `film_pack_meta`/side JSON so `canonical_block` stays purely visual for image prompts!). **Do NOT put voiceprint text into `canonical_block` or `appearance`** — those feed image prompts and would put "never explains her fear" into visual prompts! (Important detail.)
     - Insert `CostumeRow`s per character (`costumes`), `wardrobe` act rows (`act_id, character_id, costume_id`) and `scene_wardrobe` rows (v14 table).
     - Insert `character_canon` rows (`locked = 1` when `lock_identity` default true) — remember canonical face stays `face_path` else `face_closeup` ref; never point `face_path` at a 3-panel sheet.
     - Insert `LocationRow`s (`canonical_block`, `palette`, `kind`), set `SceneRow.location_id` / `location_name` to resolved IDs.
     - Insert `PropRow`s (`name`, `description`).
  4. **Scenes:** insert `SceneRow`s with `act_id` resolved from `act_key`, `ord` sequential `(idx+1)*1000`, `scene_num` sequential **1..N globally across the project** (avoids duplicate shot labels like multiple `Scene 1` from seed), `location_id` resolved from `location_key`, `cont_note` preserved (`cont_note` is an existing column — great for story continuity notes!).
  5. **Script lines:** resolve default `script_doc` for the project (ensure `script_docs` + starter `story_blocks` exist via `ensure_starter_blocks_and_doc`), expand each pack `line` into native `LineInput` rows (`character` cue + `parenthetical` + `dialogue` with `speaker` on cue and dialogue rows — or direct `script_lines` insert query builder so we also set `delivery` cleanly, since `LineInput` has `delivery` field confirmed in `store_fountain.blood:57`!). Use the existing `insert_lines_inner` builder or write explicit `script_lines` + `script_line_docs` insert queries into `qs` with pre-generated line IDs (pre-generating IDs lets us build `line_key → dialogue_line_id` map in the same pass before executing tx!). Link every line to default `script_doc` in `script_line_docs(line_id, doc_id)` and add `normalize_story_queries(project_id)` / story normalization query builders to `qs`.
  6. **Shots:** build `ShotRow` with all fields explicit (`size_code(parse_size(size))` *after* strict whitelist check so enum and string are guaranteed consistent, `angle_code`, `move_code`, `prompt_override` = resolved layered/verbatim image prompt, `dialogue` from referenced `dialogue` lines, `line_ids_json` = JSON array of spoken `dialogue` `script_line` IDs, `status = "todo"`, `lock_* = 0` — never lock empty slots — `film_ord` and `shot_number` sequential). Add `insert_shot_row_q(row)` to `qs` + `shot_cast` rows for `cast` character IDs + `shot_cast_manual_<shotId>` manual flags (use `canon_refs.blood`'s manual cast setter helper or replicate exact `shot_cast` + KV convention in same tx/KV writes). Write `shot_gen_prompts`, `shot_story_links`, and `film_pack_entities` rows. After all shots: add `normalize_shot_order_queries(project_id)?` (returns `Vec<sql.Query>` — flatten into `qs`) and per-scene `shot_card` node seed queries (`node_seed_q` like `store_shots.blood:579` — dedupe check not needed on fresh scenes; on merge scenes check existing `(canvas_id, kind='shot_card', ref_id)` so never duplicate shot cards) + `relayout_scene_shot_cards` for affected scenes.
  7. **Styles:** upsert `style_overrides` for project/act/scene scopes; project `style_prompt`/`style_negative`/`palette`/`lens_kit`/`style_name` updated via `PATCH` store fn or SQL in `qs`.
  8. **Receipt:** write `film_packs` row with `receipt_json` containing every inserted row ID by table, every matched-row prior snapshot (`prev_json`) for merge updates, `external_key → flick_id` maps, and lint/auto-fix summary. Commit once via `run_queries_tx`. If SQL fails mid-transaction, SQLite rolls the whole batch back — **zero half-imported projects**.
  9. Post-commit lightweight cache invalidation (no external network calls): client sets `S.sbLoadedOnce = false`, reloads project list/story/boards, and opens target view.

### 7.3 Canvas population (Scene Canvas that looks intentionally laid out)
- Every shot gets a native `shot_card` (`kind = 'shot_card'`, `ref_id = shot_id`) on its scene's canvas — placed inside an auto-managed `"Shots"` section via `relayout_scene_shot_cards` (existing layout helper used by `create_manual_shot_full`).
- Optional import option **"Place Bible reference cards on canvas"** (default ON): place `character_card`, `location_card`, `prop_card` nodes (`ref_id` set) in a tidy left-hand or top `"Bible & Cast"` section so directors immediately see cast + world next to shots. Keep `canvas_nodes.body` clean (never dump giant JSON into `body` — AGENTS warns `nodePrompt` leaks `body` into prompts!).
- Do **not** auto-create placeholder generations or takes during default import (keeps canvas clean and avoids fake "staged" clutter). Offer explicit post-import buttons: **"Stage character/location reference prompts"** and **"Stage storyboard frame prompts"** (both go through normal `stage_items_full` / `stage_preflight_still_refs` / approval policy — zero auto-enqueue unless approval policy already says `auto` and user explicitly confirmed run).

### 7.4 Optional reference images (canon visuals from pack)
`references[]` items can supply:
- `pack_path` (inside `.flickpack` zip): copy image into `project_media_dir(project_id)` uploads dir and run existing `upload_reference_asset` / character ref add path with byte-magic check (JPEG/PNG/WebP).
- `url` (`https://` only): reuse SSRF-guarded download helper from `refs_insp_api.blood` (`import-url` flow: http(s) check, domain checks, port checks, byte-magic check, timeout, size cap) **only when user opts in** (`download_references: true` default OFF — never surprise network fetches during import!). Download after structural tx commits, each failure recorded in receipt warnings without failing the already-committed structure, and `image_ref` nodes placed on canvas or attached as character refs via `add_character_ref_full` (`face` → `face_path` only when empty / `set_primary_face`; never multi-panel sheet into `face_path` per AGENTS).

### 7.5 Export & round-trip ("Re-brief") — seamless by design
`export_film_pack_full(project_id, opts)` reads live Flick tables and produces a **100% valid `flickpack/1` manifest**:
- Uses `film_pack_entities` (`external_key`) when present so re-importing after AI edits maps back to the exact same scenes/shots/lines.
- For projects not created from a pack, generates deterministic keys from row IDs (`sc_<idtail>`, `sh_<idtail>`, `l_<idtail>`) and records them in `film_pack_entities` at export time so round-trip keys are stable from that moment on.
- Exports `lines` in ergonomic format (merging native `character` cue + `parenthetical` + `dialogue` back into `{ type: "dialogue", speaker, parenthetical, delivery, text }` so external AI reads natural screenplay rather than triple rows — round-trip importer expands back to native rows cleanly), `line_keys` per shot from `line_ids_json` mapped back to line keys, `style_arc` from `style_overrides`, `image_prompt` from `shots.prompt_override` (or raw core prompt from `shot_gen_prompts.image_core_prompt`), `video_prompt` from `shot_gen_prompts.video_prompt` else `shot_motion_text`, `negative_prompt` from `shot_gen_prompts.negative_prompt`, cast `character.key` list, `location_key`, costumes, `wardrobe_overrides`, `story_notes` (synopsis/cont_note).
- Optional `.fountain` sidecar via `export_fountain_full(project_id)` so external coding agents can edit standard Fountain screenplay too (v1 import authority remains structured `manifest.json` lines so `line_keys` provenance never breaks; `screenplay.fountain` is a reference aid, or if user imports `.fountain` alone we use existing `import_fountain_full` and then run heuristic prompt derivation — clearly labeled "basic screenplay import" vs full Film Pack).

---

## 8. External Agent Kit ("Export → AI → Import" UX without MCP)

Goal: user with **only a browser and a web-chat AI** can do this in 3 minutes.

### 8.1 What Flick gives the user to copy/download
Button **"Export for External AI"** in the External AI Studio modal offers:

**A. Copy Brief to Clipboard (one click — zero files):**
Copies a self-contained instruction prompt containing:
- Role: *"You are an award-winning showrunner, cinematographer, prompt director, and sound designer writing a FLICKLONG Film Pack."*
- Hard rules:
  - Output **ONLY** one JSON object (`flickpack/1`) inside a single `json` code block (no markdown commentary outside).
  - Canonical enum codes table (`size`, `angle`, `move_kind`, `int_ext`, `line.type`).
  - Every shot must have non-empty `image_prompt` and `video_prompt` grounded in scene action, location, weather, lighting, cast wardrobe, and dramatic beat.
  - Video prompt rules: **one camera move matching `move_kind`**, continuous subject motion with a clear endpoint, what remains consistent (identity, lighting direction), duration realistic (`duration_ms`), no contradictory words (`static` + `push in`), pass `lint_video_motion_prompt` spirit.
  - Image prompt rules: state framing/size consistency, subject appearance anchors + costume for this scene, setting canonical details, lighting direction/Kelvin/mood, composition, lens/film stock palette — visual words only (never include `voiceprint` or inner monologue adjectives like "feels betrayed" as standalone visual descriptors; translate subtext into visible behavior: jaw tight, avoided eye contact).
  - Style arc rules: `curated_style_id` values chosen from the supplied list of 42 IDs (or custom `style_prompt`), style changes must attach to a beat or act shift with `story_reason`.
  - Dialogue rules: character `key` speakers only; distinct voiceprints; subtext over exposition; every dialogue line has a unique `key` referenced in `line_keys` of covering shots; realistic duration per line.
  - Stability rule: use short, unique lowercase snake_case `key` strings everywhere (`act_1`, `sc_1_2`, `sh_1_2_03`, `ada`, `l_17`); re-use the exact `pack_key` and entity `key`s when revising a pack so Flick can merge updates without duplicates.
- User's brief parameters (from form fields) OR serialized `context.json` of the existing project to rewrite/extend.
- Full JSON Schema (or compact structural spec + golden example if prompt budget tight — offer two copy modes: **"Compact Brief (~12 KB)"** and **"Full Brief + JSON Schema (~40 KB)"**).

**B. Download Agent Kit (`.json` bundle or `.zip`):**
Files inside:
1. `AGENT_BRIEF.md` — full brief + craft guidelines + schema rules + common mistakes table (e.g. *"Don't write 'static handheld push-in'"*, *"Don't put camera model names inside image_prompt in place of framing"*, *"Don't forget style prompt on custom scenes"*, *"Never reference a line_key you didn't define"*).
2. `flickpack.schema.json` — real JSON Schema (Draft 2020-12) with `enum` arrays generated from the same canonical lists as Blood validator (test that schema enums == Blood lint enums!).
3. `context.json` — current project snapshot (`mode: "polish_existing" | "extend"` with existing `pack_key` and `key`s) or blank seed brief (`title`, `logline`, `genre`, `aspect_ratio`, `target_minutes`, desired `style_ref`).
4. `curated_styles.json` — all 42 styles (`id`, `name`, `category`, `description`, `tags`, `prompt`, `negative`, `colors`) exported from `CURATED_STYLES` so agent chooses real styles and can harmonize custom prompts with them.
5. `example.flickpack.json` — golden 2-scene, 2-character, 8–10 shot mini-pack that passes `film_pack_lint` with zero errors and zero warnings (also used in native Blood tests so docs and validator can never drift apart!).
6. `validate_flickpack.py` — **stdlib-only Python 3 validator** (no `pip install` needed) shipped at `scripts/validate_flickpack.py` and embedded in kit. Local coding agents (Claude Code / Codex / OpenCode) run:
   ```bash
   python3 validate_flickpack.py manifest.json --strict
   ```
   It checks schema, enums, cross-references (`key` uniqueness, `line_keys`, `speaker` exists in `characters`, `location_key`, `costume` keys, `style_arc` refs, `curated_style_id` against `curated_styles.json` if present), duration/words heuristics, and motion-prompt contradiction checks — prints errors as JSON paths with line/column where available and exits non-zero until clean. External coding agent loops **write → run validator → fix → repeat** until exit 0 *before* giving the file to the user. That is the same self-verification philosophy Bloodshot uses (`--lint --json`), applied to story packs.

### 8.2 Back in Flick: Import with Film Preview Board + AI Fix Loop
User drops `.json` / `.flickpack` or pastes JSON:
- Flick runs `POST /api/v1/film-packs/validate` (pure dry-run, zero writes) → renders a rich visual preview (Section 10).
- If errors exist: red banner lists errors by readable location (`Scene 2 · Shot 4 · size`) and a primary button **`Copy errors for AI to fix`** copies:
  > "Your previous Film Pack failed Flick's validator with N errors and M warnings. Return the COMPLETE corrected `flickpack/1` JSON (do not omit unchanged scenes/shots, keep all `key` values stable). Errors: [JSON array with path, code, message, allowed values]"
  User pastes into their external AI chat, gets fixed JSON, pastes back — seamless closed loop with no manual debugging.

---

## 9. Live external agents via MCP (`POST /mcp`)

Flick already implements MCP JSON-RPC (`handle_mcp_body` in `server/api.blood:526`, `tools/list` from `mcp_tool_catalog_json()`, `tools/call` string dispatch + `mcp_video_tools.blood` pattern). Adding 4 Film Pack MCP tools lets Claude Code / OpenCode / Codex talk directly to the local running studio with no manual file copying:

| MCP tool | Args | Returns | Side effects |
|---|---|---|---|
| `export_film_pack_context` | `project_id` (optional — empty = blank project brief template), `mode` (`new` \| `polish` \| `extend`) | `{ brief_markdown, schema_json, context_json, curated_styles }` (or token-cheap summary + instruct to read full kit via HTTP if > context budget; default return `context_json` + `schema_json` and compact brief rules) | Read-only |
| `validate_film_pack` | `manifest_json` (string) or `manifest` (object), `target_project_id` (optional) | `FilmPackLintReport` JSON (`ok`, `errors[]` with JSON paths, `warnings[]`, `summary`, `diff_preview`) | Read-only |
| `import_film_pack` | `manifest_json`, `mode` (`create` \| `merge`), `target_project_id`, `confirm_token` (from `validate_film_pack` when `ok:true` — token binds `content_hash` + `target_project_id` in KV for 15 min so an agent cannot import a mutated/unvalidated pack by accident!) | Import receipt `{ pack_id, project_id, counts, warnings, auto_fixes }` | Structural DB write (undoable via rollback; **zero generations enqueued, zero cloud cost**) |
| `export_film_pack` | `project_id` | `flickpack/1` manifest JSON (plus optional Fountain text) | Read-only |

Design details:
- Reuse `mcp_tool_catalog_json()` and dispatch chain (locate `mcp_tool_catalog_json` alongside `handle_mcp_body` and add `film_pack_mcp_tools_json()` + `handle_mcp_film_pack_call(name, args_json)` — mirror `mcp_video_tools.blood` structure so `api.blood` diff stays tiny).
- **Auth with real server (port 8080):** auth gate is enabled on real startup. External MCP client sends `Authorization: Bearer <token>` obtained from `POST /api/v1/auth/login` (`{username, password}` → `token`, 7-day session). UI "MCP connection" box shows ready-to-copy config with a button **"Generate session token for agent"** (calls `/api/v1/auth/login`? Browser already has HttpOnly cookie so JS can't read raw token from cookie — for token display, add a small authenticated route or re-login prompt in Settings that returns a Bearer token once; simplest v1: instructions show `curl` login command to get token + Claude Code `claude mcp add --transport http ... --header "Authorization: Bearer ..."` snippet; in ungated local dev no token needed). Mention `/mcp` session requirement in docs so users aren't confused by 401.
- MCP import keeps `mode: "merge"` non-destructive and `create` isolated — same store function as HTTP/UI so behavior is byte-identical across entry points.

---

## 10. Backend HTTP routes & rids

Reserve rids **610–619** inside band `610–<630` in `server/api_ext.blood` routed via `dispatch_film_pack_ext` in `server/film_pack_api.blood` (insert before the `440` band, matching how `600–<610` inspirations band is ordered before `440`; verify band placement when editing `api_ext.blood` and add route registrations in `server/api.blood`):
- `610` — `GET /api/v1/film-packs/context?project_id=&mode=` → context JSON + schema metadata (used by Export Kit and MCP).
- `611` — `POST /api/v1/film-packs/validate` → body `{ manifest_json (or structured manifest), target_project_id, mode }` → `FilmPackLintReport` + `diff_preview` (counts of create/update/unchanged, style arc list, per-scene preview rows with resolved image/video prompts and per-shot lint badges, total runtime estimate). **Zero DB writes.**
- `612` — `POST /api/v1/film-packs/import` → body `{ manifest_json (string — avoids nested decode issues, supports 32 MB cap), source_kind: "json"|"zip", mode, target_project_id, prompt_mode_override, import_options: { lock_identity: true, place_bible_cards: true, match_by_heading: false, update_matched: true, download_references: false } }`. Also accept multipart/zip upload path or `{ zip_b64 }` (base64 `.flickpack` zip up to ~40 MB) → extracts safely, runs lint, imports, returns `{ pack_id, project_id, receipt, warnings, auto_fixes, lint_summary }`. Error `422 film_pack_invalid` with `{ errors, warnings }` when lint fails — transaction never runs.
- `613` — `POST /api/v1/projects/{id}/film-pack/export` (body `{ bundle_zip: bool, include_references_manifest: bool }`) → returns `manifest` JSON (and `fountain` text; if `bundle_zip` requested server can write zip into temp and return download URL or client builds zip from JSON parts). Use `POST` or `GET` download endpoint with `Content-Disposition: attachment` for clean browser download via `downloadUrl` helper in `ui_ext.js`.
- `614` — `GET /api/v1/film-packs?project_id=` and `GET /api/v1/film-packs/{id}/receipt` (can share rid with `GET` dispatch or allocate 614 + 615 cleanly) → lists applied packs for a project and receipt details.
- `615` — `POST /api/v1/film-packs/{id}/rollback` → rolls back a single import safely:
  - `create` mode: deletes only entities listed as `created` in receipt **that still exist and whose `rev` is unchanged (or user confirms cascade for new shots/lines created since)**; never deletes rows not in receipt. Default strict mode deletes only unmodified imported rows and detaches/deletes their new canvas nodes (nodes created by import), keeping any generated takes (`takes.shot_id` set to `''` rather than deleting takes — per AGENTS rule that scene/shot deletes unlink takes instead of deleting takes! Reuse existing `delete_shots_full` / `delete_scene` store logic so all cleanup rules match app behavior). If shots have generated takes, warn user in confirm dialog: *"Takes rendered since import will be kept in Project Takes (unlinked) or can be kept with shots"* — rollback defaults to detaching takes (`shot_id=''`, `in_use=0`) rather than destroying renders.
  - `merge` mode: restores prior field values from `prev_json` snapshots where current `rev` matches the post-import rev (refuses/overwrites nothing silently on conflict; reports skipped rows).

---

## 11. UI design — "External AI Studio" (`js/film_pack.js`)

Follows all project UI invariants:
- Unified **light theme**, body-appended fixed overlay `#flk-film-pack-overlay` at `z-index: 1180` (stack-safe above Storyboard Large Shot `90` and below character-sheet modals if opened from inside; never `openModal` because `openModal` replaces `#modal-root` and nested modals need separation — use our own overlay root like `openOverlay` from `pod_common.js` at `zIndex: 1180`, which already handles Escape stack cleanly!).
- Entry points:
  - Studio Home top action row / project menu: **"Import AI Film Pack…"** (`#fp-open-import-btn`).
  - Story Home header next to `#sh-import-script-btn`: **"External AI Pack…"** (`#sh-import-pack-btn`).
  - Scene Canvas `+` menu (bottom of menu, not disturbing pinned items) and `AI Director` chat header: **"Film Pack…"**.
  - Chat slash command `/pack` handled client-side in chat composer to open this modal (no LLM call needed).

Modal layout: wide (`min(1180px, 96vw)`), clean light cards, three tabs across top:

**Tab 1 — Brief an external AI**
- Cards for source:
  - `From a story idea` (fields: Title, Logline / rough premise textarea, Genre, Tone keywords, Aspect ratio dropdown from project aspect options, Target runtime minutes, Preferred visual style picker showing swatch thumbnails of `CURATED_STYLES` + "Let AI choose" + max scenes hint).
  - `Polish / rewrite an existing project` (project selector defaulting to `S.projectId`, scope selector: Whole project / Selected act / Selected scenes multi-pick, checkboxes: `Include current shots & prompts`, `Allow rewrites of dialogue`, `Keep existing cast/locations`, `Export current reference notes`).
  - `Continue / extend this project` (appends new acts/scenes using existing cast & location keys).
- Live generated brief preview (collapsible `<details open>` showing exact prompt text).
- Primary buttons:
  - **`Copy brief to clipboard`** (`navigator.clipboard.writeText` with textarea fallback)
  - **`Download Agent Kit (.zip)`** (pure-JS store-only zip) and **`Download context.json`**
  - **`Download schema + validator`** (small links)
- Collapsible "Use a local coding agent via MCP instead" panel with exact commands and port note.

**Tab 2 — Import & preview a pack**
- Drag-and-drop zone (accept `.json`, `.flickpack.json`, `.flickpack`) + `<input type="file">` + **"Paste JSON"** expandable textarea with `Load pasted JSON` button. For `.flickpack` binary file: read as ArrayBuffer → base64 → POST to `/validate` / `/import` with `source_kind: "zip"`.
- Once loaded, calls `/film-packs/validate` and shows **Film Preview Board**:
  - Header strip: Film title, logline, genre badge, aspect ratio, style count, runtime estimate (`sum(duration_ms)` formatted `mm:ss`), and counts grid (`Acts`, `Scenes`, `Shots`, `Dialogue lines`, `Cast`, `Locations`, `Props`, `Costumes`).
  - Summary banner: green `Ready to import` if 0 errors, or amber/red `Needs fixes` with counts of errors, warnings, and auto-fixes.
  - Filter pills: `All` / `Errors (n)` / `Warnings (n)` / `Uncovered lines (n)` + scene filter dropdown + search input.
  - Split view:
    - Left column (300px): Act → Scene tree with each scene's **style swatch dots** (`style_overrides.palette` colors), shot count, and runtime; clicking filters shots on right.
    - Right column: Shot cards in a clean storyboard-like grid, each showing:
      - `Scene N · Shot X.Y` badge, size/angle/lens/move chips, duration, beat label chip, style chip,
      - Image prompt block (expandable, resolved preview as it will be staged),
      - Video prompt block (expandable, with motion-lint badge if `lint_video_motion_prompt` flags anything),
      - Dialogue snippet (`ADA: That whistle...`) with speaker color dot,
      - Cast chips + per-shot warnings/errors inline.
  - If errors: prominent **`Copy validation report for AI`** button (green-accent secondary) + inline "What to do" hint (*"Paste your pack and these errors back into your AI — it only needs to fix the listed paths."*).
- **Import settings bar** (bottom, sticky):
  - Destination: `Create new project` (name input prefilled from `bible.title`) | `Import into existing project` (project dropdown, merge options).
  - `Lock character identities` (checked), `Place cast/location cards on canvases` (checked), `Download reference URLs` (unchecked, disabled if no `references[].url`).
  - Primary CTA: **`Create film in Flick`** (or `Merge into project`) — disabled while errors > 0; runs import with progress state, then swaps to **Receipt view** with big buttons:
    - `Open Storyboard` / `Open Scene Canvas` / `Open Story` (using `scene_links.js` / tab switch + `S.projectId` switch helpers — verify project switch flow `openProject` or project select in `app.js` so all project-scoped state reloads cleanly when a new project is created!)
    - `Stage cast & location reference prompts` (explicit user click → opens normal approvals or staged flow — respects `approval_mode`, model availability, daily cap)
    - `Download import receipt` / `Undo this import` (with explicit confirmation dialog showing what will be removed/kept).

**Tab 3 — Packs & story coverage (nice small addition, ships with Phase 2 data):**
- Lists previously imported packs in the current project (`pack_key`, date, counts, status) with `Export updated pack`, `Re-import / sync v2…` (preloads merge mode targeted at this project), `Rollback`.
- Shows **Story Coverage summary** from `shot_story_links` + `script_lines`: uncovered dialogue/action beats listed with scene jump links — direct payoff of story-first prompts.

---

## 12. AI Director integration (internal chat Director, once packs exist)

- When active project/scene has pack data, include a compact **Story Spine block** in Director system prompt (`run_llm_agent_loop`): pack `bible.logline`, `visual_thesis`, active scene's style override label + `story_reason`, `music_policy`/`sound_policy`, and shot's `dramatic_purpose`/`subtext` in `list_scene_shots` output.
- New internal chat tools (or extended `update_shot_spec` / `list_scene_shots`):
  - `get_story_coverage(scene_id)` → uncovered `line_keys`/lines, beat coverage, prompt-missing counts (cheap SQL, no LLM cost).
  - `apply_shot_prompts(shot_id, image_prompt, video_prompt, negative_prompt)` → updates `prompt_override` and `shot_gen_prompts` cleanly (better than reusing `update_shot_spec` with 18 optional fields for prompt-only rewrites).
  - MCP-import confirmation: chat Director itself should **never** auto-import a whole 300-shot pack without user clicking Import in modal — chat can offer "Open in External AI Studio to review & import" link button that opens the modal preloaded with the candidate pack JSON! This keeps human-in-the-loop on bulk changes while still allowing chat-only authoring if user explicitly asks ("Import this pack now") with a confirm token.

---

## 13. Phased implementation plan & verification gates

Every phase is independently shippable, tested, and leaves existing projects untouched. Follow Blood 0.0.25 rules from `AGENTS.md` (`BLOOD_JOBS=1 BLOOD_THREADS=2`, `FLICK_CM_NO_NETWORK=1` and temp `FLICK_CM_NODE_MAP_PATH` for `blood test`, never run parallel Edits with `blood build`, run builds/tests serially on this 7.6 GB machine).

### Phase 1 — Prompt & style engine backbone (Story-Lock plumbing)
- Migration **v15** side tables (`shot_gen_prompts`, `style_overrides`, plus `film_packs` & `film_pack_entities` — create all v15 tables in one migration so later phases don't need v16 immediately; `shot_story_links` too).
- Generate `server/curated_styles_catalog.blood` from `curated_styles.js` via `scripts/sync_curated_styles.mjs` and commit both script and generated `.blood`.
- Wire effective style chain (`shot → scene → act → project`) into `shot_prompt_compose` (`palette`, `lens_kit`, `style_prompt`) and negative prompt fallback in `stage_items_full` (keeping non-pack projects byte-identical because no `style_overrides` rows exist → exact legacy outputs!).
- Add `effective_video_prompt_for_shot(s)` and wire `compile_item_prompt` video branch, `stage_items_full` video prompt resolution, `video_item_prompt` shot fallback, `build_shot_view.motion_prompt`, and `PatchShotBody` (`video_prompt`, `negative_prompt`) + placeholder creation for shot video prompts.
- Extend `update_shot_spec` tool args & schema with `video_prompt` / `negative_prompt`.
- **Native tests** (`server/film_pack_prompt_tests.blood`): non-pack shot prompts unchanged byte-for-byte; `shot_gen_prompts.video_prompt` wins over heuristic in `shot_prompt_text`/`build_shot_view`/`stage_items_full` video prompt builder; scene style overrides act style, shot style overrides scene style; style negative merges without duplicates; 3-panel preset & `podwf_` frame exact prompts unaffected.

### Phase 2 — Schema, linter, transactional importer, exporter, rollback
- `film_pack_schema.blood`, `film_pack_lint.blood`, `film_pack_import.blood`, `film_pack_export.blood` (single `.json` manifest round-trip first).
- Canonical enum strict whitelist + logged aliases; reference graph validation; `line_ids_json` spoken-line linking; `shots.dialogue` derivation; character `canonical_block` kept visual-only; costumes + `wardrobe` + `scene_wardrobe`; `shot_cast` + manual flags; bulk `Vec<sql.Query>` → `run_queries_tx` single atomic commit; `normalize_shot_order_queries` once; `shot_card` dedupe on merge + `relayout_scene_shot_cards` once per affected scene; `script_line_docs` linked to default `script_docs` + `normalize_story_queries`; `film_packs` receipt & `film_pack_entities` mappings.
- Export (`export_film_pack_full`) with deterministic stable keys for non-pack projects and natural round-trip keys for pack projects.
- Rollback using receipt (`delete_shots_full` / scene delete helpers that unlink takes instead of deleting takes; `rev` guards on merge restores).
- HTTP rids `610–615` (`dispatch_film_pack_ext`) for validate/import/export/receipt/rollback. (UI can land in Phase 3; routes tested natively with `http.call` first.)
- **Native tests** (`server/film_pack_tests.blood`) using in-memory SQLite + `http.Client.Stub` (offline, no network):
  - Golden example validates with 0 errors / 0 warnings.
  - Invalid enums rejected (never silently `medium`), bad `line_keys` / `speaker` / `cast` / `location_key` rejected with exact JSON paths, missing `image_prompt`/`video_prompt` rejected.
  - Create import builds expected acts/scenes/lines (`character`+`parenthetical`+`dialogue` speaker convention + `script_line_docs` links)/characters/costumes/wardrobe/scene_wardrobe/shots/cast/`line_ids_json` (SRT spoken lines only)/shot cards/styles.
  - Imported image and video prompts appear verbatim/effectively in `stage_items_full` prompt compilation (the core user requirement!).
  - Export → re-import into a **new** project produces identical structural counts and prompt strings; export → **merge re-import** after changing one shot's prompt updates exactly 1 shot, creates 0 duplicates, and preserves existing rendered `takes` and `in_use` pointers.
  - Rollback after `create` removes imported structure and unlinks (does not delete) takes rendered afterward.
  - `ShotRow` exact-column invariant untouched (`blood check` + SQL SELECT tests pass).

### Phase 3 — External AI Studio UI + Agent Kit + local validator script
- `scripts/validate_flickpack.py` (stdlib Python 3, zero third-party deps) + shared JSON fixture tests (same valid/invalid fixture files validated by both Python script and native Blood linter with matching verdicts!).
- `server/web_static/js/film_pack.js` + `styles_ext_film_pack.css` linked in `index.html` (light theme, `#flk-film-pack-overlay` via `openOverlay` `zIndex: 1180` or self-contained fixed overlay with proper Escape handling and canvas key guard: ensure `views_canvas.js` `onGlobalKeyDown` / `onGlobalPaste` ignore events while `.pc-backdrop` or `[data-pod-ui]` modal is open — `openOverlay` from `pod_common.js` uses `.pc-backdrop[data-pod-ui]` and stack Escape handling, verify canvas global keydown already ignores `.pc-backdrop` like other pod overlays; if not, add early return for `[data-pod-ui]` to be safe).
- Pure-JS store-only zip writer for `.zip` Agent Kit download (unit-tested in browser by unzipping with `unzip -t` during E2E!).
- Entry points on Studio Home / Story Home (`#sh-import-pack-btn`) / Scene Canvas `+` menu, drag-drop + paste, server dry-run validation, Film Preview Board (scene tree with palette dots, shot prompt cards, filter pills, coverage count), **Copy validation report for AI**, Import settings & confirm, Receipt view with navigation, Rollback, and "Packs & coverage" tab.
- Project switching on `create` import: verify `app.js` open-project flow (`S.projectId` + project bundle load + `loadCanvasData`) so clicking "Open Scene Canvas" after importing a new project actually loads the new project (not stale previous `CV.bundles`).
- **Isolated Playwright E2E** on `FLICK_PORT=809x`, `/tmp` DB and temp `data/` symlink setup (never port 8080, never real `data/`):
  1. Brief tab → click Copy Brief → clipboard contains `flickpack/1` and canonical codes; download Agent Kit zip → `unzip -t` passes and contains all 6 files.
  2. Load golden `example` pack via paste → validate → Film Preview Board renders shots & prompts with 0 errors → Import as new project → lands in Storyboard/Canvas of new project with scenes, shot cards, characters in Cast, lines in Story, shot prompts on cards and in Storyboard stage modal.
  3. Paste pack with deliberate invalid `size: "aerial_wide"` and unknown speaker → red error badges → click Copy report → fixed JSON via test fixture → Import succeeds.
  4. Export current project → modify a video prompt → re-import merge → shot count unchanged, video prompt updated.
  5. Open `#cv-vidpanel` or Storyboard Run on imported shot (dry inspection without paid cloud) → staged prompt body shows imported video prompt (can stage free local `studio_animatic` or inspect staged placeholder before run).

### Phase 4 — Live MCP tools + Director awareness + optional reference automation
- `film_pack_mcp.blood` with 4 MCP tools registered in `mcp_tool_catalog_json` + `handle_mcp_body` (`confirm_token` KV binding `content_hash` for `import_film_pack`), Bearer token setup instructions in UI. Native MCP JSON-RPC tests using `handle_mcp_body` directly (pattern of `agent_video_tests.blood:211-246`).
- Internal Director context (story spine, scene style reason, sound policy) + `get_story_coverage` and `apply_shot_prompts` tools (with undo grouping via existing `AgentMeta`/`undo_ids`).
- Post-import one-click canon reference staging wizard (uses existing 3-panel sheet modal or `stage_items_full` with character sheet / `face_closeup` / `clean_plate` kinds and model preflight, inside normal Approvals UI — never auto-spends). Optional URL reference download with opt-in checkbox and SSRF-guarded helper reuse.

---

## 14. Risks & edge cases to respect during implementation

1. **Project switching state (`S.projectId`, `CV.bundles`, `S.activeSceneId`):** importing a new project changes project context. Use the app's existing open-project function rather than mutating `S.projectId` alone (find how Studio Home `.film-card` opens a project in `views_acts.js`/`app.js` and call that exact path), then dispatch `flick:refresh-canvas` or navigate via `scene_links.js`.
2. **`script_line_docs` & Story blocks:** confirm `insert_lines_inner` (or our explicit `script_lines` inserts) populates `script_line_docs` for the default `script_docs` row — otherwise lines exist in `script_lines` but Story tab's document view could appear empty (check `store_story_edit.blood` `insert_lines_inner` `doc_id` parameter behavior when `""` vs explicit `doc_id`). Plan: always pass explicit default `doc_id` and assert in native test that `story_doc_bundle_full` exposes all imported lines.
3. **Character cue rows vs `line_keys`:** when expanding one pack dialogue item into `character` + `parenthetical` + `dialogue` rows, `line_key` must map to the **`dialogue` row ID** (not the cue row), and `shots.line_ids_json` should include only spoken line IDs so SRT exports dialogue cleanly. If a shot wants action lines in provenance too, keep them in `shot_story_links.spoken_line_ids_json` / a separate `covered_line_ids_json` while `shots.line_ids_json` stays dialogue-only. (Verify `canon_refs.blood` expectations around `line_ids_json` — it reads lines to gather dialogue context, so dialogue IDs are right.)
4. **No JSON dumps in `canvas_nodes.body`:** `body` becomes node prompt in `nodePrompt` for some kinds; keep `body` empty on `shot_card` and short human text only on notes.
5. **Import performance & memory:** preallocate maps, avoid `get_shot`/`get_scene` inside loops over thousands of rows; keep all SQL in query builders collected into `qs` and run `run_queries_tx(qs)` in bounded batches inside one logical import with rollback-on-error receipt if not one tx (test `run_queries_tx` handles thousands of `sql.Query` items — each is its own prepared statement so SQLite's per-statement variable limit is not hit; if `run_queries_tx` has an item cap, chunk into sequential txs *after* full pre-validation + pre-generated IDs so failure recovery is deterministic via receipt). Prefer one `run_queries_tx` call per table batch within a single wrapper transaction helper if available (inspect `sql.tx_write` helper used by `run_queries_tx` in codebase).
6. **Lint module purity & `blood lint`:** keep pure lint rules free of `sql.Db` effects (only pass pre-fetched lookup maps into pure functions); DB-dependent lint functions declare `needs { sql.Db }` explicitly. Mark test-only functions `priv` (avoid `unwired_export` warning exit 1); never use `Option` `.Ok`/`.Err` access, `.to_str()` on ints, `str.slice`, or `as` casts.
7. **Costs & honesty:** importing a pack costs **$0** and makes **zero network calls** by default (curated styles resolved locally; external image URLs not downloaded unless user opts in; reference generation and storyboard frame staging are separate explicit user clicks governed by `approval_mode`, budget caps, model availability and H3/LTX terms gates).
8. **Schema stability across external LLMs:** `schema: "flickpack/1"` is a hard contract; reject other major schema values with a clear message. Export includes `schema` always. Store `schema_json` generation from a single source-of-truth constant file (`server/web_static/schema/flickpack-1.schema.json` served statically **and** read by Blood tests, or generated JSON string in Blood shared with JS via endpoint) so Python validator, JS brief, MCP tool schema, and Blood linter never drift on enum values. Recommended single source: `server/web_static/flickpack/flickpack-1.schema.json` (served as static asset, read by Python validator and `validate` endpoint comparisons, loaded into Blood native tests via `std.sys.Fs` — note tests run from repo root so relative path `server/web_static/flickpack/...` resolves cleanly).

---

## 15. Deliverables checklist (when we implement)

New files:
- `server/film_pack_schema.blood`
- `server/film_pack_lint.blood`
- `server/film_pack_import.blood`
- `server/film_pack_export.blood`
- `server/film_pack_api.blood`
- `server/film_pack_mcp.blood` (Phase 4)
- `server/curated_styles_catalog.blood` (generated from `curated_styles.js`)
- `server/film_pack_prompt_tests.blood`
- `server/film_pack_tests.blood`
- `scripts/sync_curated_styles.mjs`
- `scripts/validate_flickpack.py`
- `server/web_static/flickpack/flickpack-1.schema.json` + `example.flickpack.json`
- `server/web_static/js/film_pack.js` + `server/web_static/styles_ext_film_pack.css`

Edited files:
- `server/schema.blood` (migration v15 side tables)
- `server/api.blood` (routes 610–615 + `api_ext.blood` band dispatch + MCP tool catalog/dispatch hooks for Phase 4)
- `server/api_ext.blood` (rid band `610–<630` dispatch)
- `server/store_shots.blood` (`PatchShotBody` optional `video_prompt`/`negative_prompt`, effective style/negative resolution in `shot_prompt_compose`, `build_shot_view.motion_prompt` override)
- `server/gen_jobs.blood` (`compile_item_prompt` video branch, `stage_items_full` video prompt selection, `video_item_prompt` fallback, effective negative fallback)
- `server/image_ext_api.blood` (placeholder prompt prefill / `run_panel_full` preservation check)
- `server/agent_ext_tools.blood` (`update_shot_spec` tool support for `video_prompt`/`negative_prompt`; Phase 4 Director context & coverage tools)
- `server/web_static/js/curated_styles.js` (export untouched — script imports it read-only; possibly helper export for sync script)
- `server/web_static/index.html` (stylesheet link + lazy module load)
- `server/web_static/js/views_story.js` / `views_acts.js` (entry buttons), `server/web_static/js/views_canvas.js` (`+` menu item), `server/web_static/js/app.js` (wire module init + open project callback)
- `AGENTS.md` (document Film Pack format, rids 610–615, v15 side tables, prompt resolution chain, MCP tools, UI overlay ID — per repo rule to update `AGENTS.md` whenever documented behavior changes)

---

## Summary of the experience we want to ship

A director has a story idea (or an unfinished film in Flick). They click **External AI Studio → Brief an AI → Copy brief / Download Kit**. They paste that into Claude, ChatGPT, Codex, or Claude Code. That external AI thinks deeply about theme, color arc, character voices, dialogue subtext, shot grammar, lighting, image composition, motion choreography, and sound — writing hundreds of story-grounded prompts and every line of dialogue — and self-validates its JSON until clean. The director drops the file into Flick, sees a **visual preview of the entire film with palette arcs and beat-linked shots**, and clicks **Create film in Flick**. Seconds later, Flick has complete Acts, Scenes, Story/Script lines, Cast & Costumes, Locations, Props, Shots, style overrides, and every image, video, negative, and dialogue prompt wired into Flick's real generation pipeline — ready to stage refs and storyboard frames under normal approvals. Next week they click **Export updated pack**, send v2 back to their AI for a revision pass, and merge it back **without duplicating a single scene or losing a single rendered take**.

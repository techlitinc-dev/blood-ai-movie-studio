# FLICKLONG — User Workflows

Companion to [`design.md`](./design.md) (architecture) and [`specifications.md`](./specifications.md) (APIs, schemas, work packages). This document describes **what the user sees, clicks, types, and hears**, screen by screen and flow by flow, so product engineers and AI coding agents build one coherent product.

---

## 1. Who Uses FLICKLONG (Personas & Roles)

| Persona | Primary goal | Home screen | Key permissions |
|---|---|---|---|
| **Storybuilder / Showrunner** | Write in-depth stories, worlds, 100+ acts, scenes, deep characters, dialogue and action; restructure narrative without losing boards | **Story** (or **World & Cast**) | Create/edit Story, scripts, bibles, scenes, acts, propose shot plans; run text/image tools per project policy |
| **Film Director (the user at center)** | Act as film director across every scene: coverage, acting, mood, lens, lighting, blocking, character & background consistency, approve takes and the cut | **Scene Canvas** (per scene) or **Act Board** | Full creative control, approve generations, lock takes, edit all boards and timeline |
| **DP / Visual Director** | Lens kits, lighting plots, color scripts, visual style, composition, environment plates | **Scene Canvas** (Lighting/Lens inspector) or **Style Studio** | Edit VisualBible, LocationPlates, LightingSpec, LensSpec, style presets |
| **Production Designer** | Locations, clean plates, maps, props, costumes by act, concept art, moodboards | **World & Cast → Locations / Props** | Edit locations, props, costume schedule, moodboards |
| **Acting & Voice Director** | Cast voices, record/import actor performances, direction of delivery, TTS, lip-sync, soundscape | **Audio Studio / Teleprompter** (per scene) | Record, import, clone voices (with consent), generate dialogue TTS, wire audio to video |
| **Editor** | Assemble scene cuts from takes, animatics, pacing, J/L cuts, sound mix, titles, captions, export to MP4 or NLE | **Video Editor** (scene / act / film timeline) | Full timeline and export controls |
| **Producer** | Budget control, team seats, cost per scene/act/member, schedule & completion status | **Production Dashboard** (approvals, spend, progress) | Approve budgets, manage members/keys, view all projects per policy |
| **Guest / Client Reviewer** | Review a scene or cut, leave timecoded comments, approve or request changes without touching layout | Shared review link (read-only cut + comment pins) | View shared cut/boards, comment; cannot spend credits or delete |
| **External AI App (Claude, ChatGPT, Cursor, Codex)** | Read script/boards, write scenes, generate frames/voices onto scene boards via `/mcp` | External chat client calling our MCP server | Scoped OAuth token; rate-limited; cannot delete |

Roles map to workspace/project permissions in `design.md` §16. Multiple hats can be held by one person (solo filmmaker = all roles).

---

## 2. Information Architecture & Global Chrome

### 2.1 Top-level areas (signed-in home)

Top bar persistent across the app:

```text
[◉ FLICKLONG]  [SCREENING ROOM]  [MY STUDIO]  [REFERENCE LIBRARY]   [🔍 Search scenes, shots, people…  ⌘K]   [Budget $ / Credits]  [Create ▾]  [🔔]  [Avatar ▾]
```

- **SCREENING ROOM:** showcase of published films & director cuts from the studio/community. Each film page can optionally show **"How this was made"** (behind-the-scenes drawer: original sketch → prompt → reference sheet → storyboard grid → final clip side-by-side, opt-in per project by owner).
- **MY STUDIO:** the user's projects.
  - Grid of project cards (poster/key art, title, `Film` or `Series` badge, act count / scene count / shot completion bar, last edited time, `⋯` menu: Open, Rename, Duplicate project, Move to team, Export `.flickpack` backup, Archive, Delete — always confirms).
  - **Your day strip** above the grid: `12 jobs running` · `3 approvals waiting for you` · `4 continuity flags in scenes you touched` — click jumps straight to pending approval cards. Essential when running thousands of shots across sessions.
  - **Create ▾** menu: `New film` · `New series` · `Import screenplay (.fountain, .fdx, .txt, .md, .pdf)` · `New empty scene board`.
- **REFERENCE LIBRARY (our curated inspiration library, analogous to Flickpedia):**
  - Categories: `Film styles`, `Visual styles` (Cinematic, Cartoon, Anime, Drawing, Illustration, Painting, 3D), `Lighting setups`, `Lens & format looks`, `Architecture & Environments`, `Costume & Wardrobe eras`, `Mood palettes`, `Camera moves (video clips)`, `Sound effects`, `Music cues`, `3D sets`, `Public-domain film still packs`.
  - Search by text tags (`rainy neon alley low key teal orange`), color swatch filter (click a color chip to find matching palette!), `Shot size` filter (`Wide`, `CloseUp`...), era filter, and **Find similar visually** on any item.
  - Item detail drawer: preview image/clip, style tags, extracted lighting recipe (Image-to-prompt cached!), license/source label, and buttons `Add to project` (choose target board/scene/moodboard) or `Save as Style` (for style presets).
  - Every asset carries `license` + `source` metadata. Packs included by default are studio-created, public-domain, or properly licensed — never scraped copyrighted frames.
- **Profile menu:** `Account settings`, `API keys & RunPod pools`, `Voice library`, `Connected AI apps` (MCP), `Personalize agent`, `Team & workspaces`, `Billing / Usage` (in hosted mode), `Sign out`.

### 2.2 Inside a Project — top navigation and global filter bar

Opening a project lands on the last view the user had open (defaults to **Act Board** of first act for new films, or **Scene Canvas** of last-open scene for returning users).

```text
Row 1: [← Projects]  Project Title ▾   [STORY] [STORYBOARD] [SCENE CANVAS] [ACT BOARD] [WORLD & CAST] [3D STAGE] [VIDEO EDITOR]
                     [Style: 1970s Noir ▾]   [🔍 in project ⌘K]   [Continuity ✓/⚠]   [Cost today $14.20]   [👥 avatars] [Share] [Export ▾]
Row 2 (Act & Scope Filter Bar):
  Scope: [All acts ▾] [Act I — Arrival ▾]   Act range [ 1 ]—[ 12 ] (clear)   Filter: (All) (To do) (In progress) (Needs review) (Done)
  Chips: [@ Character ▾] [📍 Location ▾] [Status ▾]   View toggles depend on tab…       [← Scene 141] [Scene 142 of 480] [Scene 143 →]
```

- **Act filter behavior by tab:**
  - `All acts` on **Storyboard** shows all scenes grouped under Act headers (virtualized scroll — only visible rows mounted). Selecting a specific Act shows only that Act's scenes; Act range `1—12` scopes across a sequence of acts.
  - **Story** highlights active Act in outline strip and scrolls Story to selected Act heading (optional `Follow scope` toggle).
  - **Act Board** shows the selected Act's board (or paged strip of Act boards if range > 1).
  - **Scene Canvas** opens one specific Scene's separate canvas. Row 2's `[← Scene 141] [Scene 143 →]` steps scene-to-scene **in filtered story order** (skipping scenes hidden by status/character/location filters — so a director reviewing only Ada's scenes presses `]` and visits only Ada's scenes!). Breadcrumb shows `Act II › Sequence: The Heist › Scene 142` and a scene dropdown for instant fuzzy jump by scene number or heading (`Jump to Scene… ⌘J`).
- **Style chip** (`Style: 1970s Noir ▾`): opens `Explore Styles` modal showing project default style + scene-level style overrides; changing project style affects *new* images (existing images changed via `Change Style` batch command, just like Flick).

### 2.3 Scene Canvas chrome (the main director workspace)

Each Scene Canvas is an independent infinite 2D board belonging to exactly one Scene.

```text
┌──────────────────────────────────────────────────────────────────────────────────────────────┐
│ Left toolbar (floating)   Top-left board label                    Right inspector (toggleable) │
│  ↖ Select (V)             Act III › Scene 142                     [Shot #03 | Shot #04]       │
│  ✋ Hand (H / Space)        INT. PLATFORM 9 TICKET HALL - NIGHT    Description  [..........]   │
│  ▣ Shot card              [Filter status ▾] [Fit all] [Minimap]   Picture: [thumb] [Use this] │
│  T  Text note             ─────────────────────────────────      Shot size   [CloseUp ▾]      │
│  ✎ Sketch (D)                                                           Angle      [Low ▾]   │
│  S  Section               [Floating panels: Story | Storyboard]    Lens        [50mm ▾] T[2.0]│
│  🖼 Ref library           (open beside canvas, draggable,          Move        [Push In ▾]   │
│  ♫ Audio tools             resizable, remembered position)         Lighting    [Low-key ▾] ⚙ │
│  🎭 Character ref                                                  Mood        [tense ▾]     │
│  📍 Location ref                                                     [Prompt preview ▾]     │
│  ☰ Layers / Sections                                               [Run ▶  $0.18]            │
│  ⚙ Canvas settings                                                 Tabs: Direction | Lighting│
│                                                                       Refs | Takes | Continuity│
│                                                                                               │
│ Bottom strip: [▶ Scene timeline] (collapsible Player + timeline strip)  zoom [100%] [−] [+] [Fit]│
│ Bottom-right: AI Director chat dock (floating, collapsible, tabs)                                │
└──────────────────────────────────────────────────────────────────────────────────────────────┘
```

- **Left rail items:**
  - **Story** button opens the floating Story panel (same document as Story tab, editable live — updates sync to Story tab instantly). Draggable by top bar, resizable by edges; position remembered per user.
  - **Storyboard** button opens floating Storyboard table/gallery panel for quick row edits beside the board.
  - **Assets** drawer: folders of uploaded/generated media for this project (`Folders`, `Favorites`, `Saved`, `Archived`, `Ungrouped` filters; list or gallery; search). Drag an asset from Assets onto Scene Canvas → creates `image_ref` / `video_ref` / `audio_ref` node (into a section if dropped inside one; dropped groups of >1 image auto-wrap into a section named `Reference Images`).
  - **Bibles** buttons (Character ref, Location ref, Prop) open searchable picker to place live-linked `character_card` / `location_card` / `prop_card` nodes. Live-linked means updating the character's name or default sheet updates cards everywhere unless overridden.
  - **Layers / Sections** drawer: outline tree of sections and named nodes on this scene canvas (click to select & center; visibility eye toggle; lock icon). Makes selecting a node buried under another trivial, and gives keyboard/screen-reader access.
  - **Canvas settings** popover:
    - `Lines between nodes`: `All` | `Selected` | `Off` (default `Selected` on dense scenes to keep boards clean — Flick's tip!).
    - `Snap to grid` (on/off, grid size), `Show rule-of-thirds overlay on selected card` (on/off), `Show axis-cross warnings` (on/off), `Auto-open take previews on hover` (off by default to save bandwidth).
    - `Tidy layout`: `Tidy in story order`, `Group by beat`, `Group by setup (same location angle)` (layout algorithm groups shots sharing camera azimuth so coverage sets stay together visually!).

- **Right inspector** adapts to selection:
  - **Shot card or `gen_frame`/`gen_video` node selected:** tabs `Direction`, `Lighting`, `Refs` (wired reference list with role dropdowns and slot counts), `Takes` (grid of candidate takes with status, QA badge, `In use` button), `Continuity` (entry costume/props/emotion vs scene exit, flags).
  - **Section selected:** name field (editable — used for `@` mentions and agent targeting!), Lock/Unlock button, Collapse/Expand, Color swatch, Member count, `Run all staged in section` button (with cost summary & approval mode awareness), `Export contact sheet` (renders a printable storyboard sheet PDF/image of just this section's shots — directors love printable boards for set work!).
  - **Audio node selected:** waveform with playhead & loop region, transcript / script line text, volume dB slider, fade in/out, `Voice` badge, `Assign to line` dropdown, `Send to Lip-sync` button, `Download WAV`.
  - **Character/Location card selected:** summary + `Open in World & Cast` link + `Select alternate variant/plate` dropdown (switch this scene's character card from `Costume A` to `Costume B` — updates downstream prompt compilation).

- **Canvas node interactions (Flick parity + film scale):**
  - Multi-select: click node, `Shift+click` or `Cmd/Ctrl+click` add/remove from selection; lasso tool (`L` or toolbar) or drag on empty background with Select tool draws box selection.
  - Toolbar above multi-selection: `Create section` · `Group` · `Download all` · `Add to folder` · `Duplicate` · `Archive` · `Tidy up` · `Stage generate from selection` (batch stage frames/videos).
  - Duplicate (`Cmd/Ctrl+D`), Copy/Paste (`Cmd/Ctrl+C/V` — pastes nodes with internal edges preserved, cross-canvas copy keeps references by asset ID rather than duplicating files in S3), Copy style (`Alt+C`) / Paste style (`Alt+V`) for shot camera/lighting specs (copy Shot 3's lens & lighting onto Shots 4–8 in one click — very useful for coverage!).
  - Pan: `Space+drag`, middle-mouse drag, two-finger trackpad scroll; zoom: `Cmd/Ctrl+wheel` or pinch toward cursor; `=`/`−` zoom step; `0` Fit all (to sections summary LOD); `1` 100%; `F` Zoom to selection.
  - Double-click a text note or script block edits inline; double-click an image node opens full-screen viewer with zoom pan and onion-skin compare against its reference image (hold `O` to overlay reference at 50% opacity aligned to frame — instant check of whether framing matched the storyboard sketch!).

### 2.4 Storyboard Table & Gallery view

Switch `Script | Storyboard` at top-left of Story tab/panel, or full page under **STORYBOARD** tab (recommended for 10,000+ shots because it adds Act filter and bulk tools).

- **Above the table:**
  - `Script | Storyboard` switch.
  - `Table` | `Gallery` toggle (Gallery shows large panel cards grouped by scene with same editable fields in cards).
  - Entity quick chips row: `Characters (N)` `Locations (M)` `Props (K)` — clicking opens filter chips to narrow shots featuring that entity (`Cast in shot` multi-select so directors can list every shot containing both Ada and Ferryman).
  - Bulk bar (appears when rows selected): `Set status ▾` · `Set shot size ▾` · `Copy camera from shot` · `Stage frames` · `Stage videos` · `Assign to scene ▾` · `Add to folder` · `Export CSV` · `Delete` (confirms).
  - Top-right: column visibility toggle (hide `Sound` or `Lighting` on small laptop screens), search within shot description/dialogue, sort order (`Story order` default; `Status`; `Duration`), density (`Compact` row 56px / `Comfortable` row 112px).
- **Scene group header row** per scene:
  - Scene number & heading (`SCENE 142 — INT. PLATFORM 9 - NIGHT`), Act badge (`Act II`), shot count, status summary bar (`4/12 done`), mini location clean-plate thumbnail.
  - Buttons: `Open scene canvas ↗` · `Make storyboard` (stages/generates frames for this scene's shots) · `Plan shots for this scene` (asks agent to fill shot list if empty or missing coverage) · `Add shot` · `Add dialogue audio to all shots` · `Auto edit scene`.
- **Shot row columns** (matches Flick plus the film controls user asked for):

| Column | Content & inline editing |
|---|---|
| `#` (number handle) | Row index in scene (`1..N` computed). Click opens row menu: `Open` (Shot Details modal), `Insert shot above`, `Insert shot below`, `Duplicate shot`, `Copy setup from previous`, `Move to scene…`, `Add to storyboard asset link`, `Delete`. Drag handle to reorder within scene or drag onto another scene header / row to move across scenes. |
| **Picture** | In-use preview (sketch → frame → video, whichever slot user pins in view selector `Sketch / Frame / Video`). Hover video plays muted preview. Click opens Shot Details + Takes drawer. Small `N` badge shows how many takes exist; amber dot if failed latest take. |
| **Description** | Rich short text of visible action & purpose chip (`Establish`, `Reaction`, `Insert`, etc.). Editable inline. |
| **Shot size** | Dropdown: Extreme Wide, Wide, Full, Medium Wide, Medium, Medium Close, Close-Up, Extreme Close-Up, Insert, Two-Shot. |
| **Angle** | Eye Level, Low, High, Overhead, Dutch, OTS Left/Right, POV, Aerial. |
| **Lens / Camera** | Combined camera cell like Flick's `Camera` column (or split columns `Lens` and `Move` toggleable): lens mm dropdown (`24, 28, 35, 50, 85, 135`), move dropdown (`Static, Push In, Pull Out, Pan L, Pan R, Truck L, Truck R, Orbit, Crane, Handheld`), speed tag (`slow`). |
| **Lighting** | Short preset chip + key direction (`Low-key • key L 10:30`, `Golden rim • backlight`), click opens lighting quick editor. |
| **Dialogue** | Linked script dialogue lines for this shot: speaker name colored + line snippet (truncated, full text tooltip). Click `+` to link lines from this scene; inline voice indicator (`♫ recorded`, `TTS`, or `text only` grey). |
| **Sound** | Ambience + SFX cues summary (`rain bed; distant train horn`); click edits or links audio nodes. |
| **Length** | Duration `4.0s` (editable numeric stepper in `0.5s` or 1-frame increments respecting fps, or auto-derived from selected video clip duration when clip linked). |
| **Status** | Dropdown with 4 exact statuses: **To do** (grey), **In progress** (blue), **Needs review** (amber), **Done** (green). Keyboard shortcut `Shift+1..4` on selected row(s). |
| **Prompt / Cost** (optional column, on by default in Comfortable view) | `✓ Prompt ready` or `Custom prompt` indicator; sum of takes cost for this shot (`$1.84`). |

- **Virtualized scrolling:** table body renders only visible row window (~60 rows + overscan) so a 50,000-shot project scrolls smoothly. Row updates arrive over WS and patch in place without resetting scroll position or active text-field caret (editing rows are locally dirty until blur/save — never overwrite text while user types; show tiny "Updated elsewhere" pill if conflict).

### 2.5 Chat with the AI Crew (persistent bottom-right dock)

- **Header:** persona selector pill (`Director` default, or `Storybuilder`, `DP`, `Production Designer`, `Acting/Voice`, `Editor`, or `Auto-route` where model delegates to specialist sub-personas per request), `New chat +`, `History` (searchable past chats), collapse chevron.
- **Tabs:** each chat is a tab at top of panel. Status icons per Flick: spinner (working), amber dot (waiting for your approval/choice), blue dot (new reply while tab inactive). Double-click tab to rename. Chats keep running when switching tabs or closing browser — reopening project shows completed replies and pending approvals intact.
- **Context tray above input:** thumbnails/chips of currently selected canvas nodes (`[Shot #3 img] [Ada turnaround img] ×`), `@`-mentioned assets/sections/scenes, attached files. Click `×` on a chip to exclude it from next message without deselecting on canvas (useful when selecting 20 shots for layout but only asking about 2 — just uncheck 18 chips!). Paperclip attaches files; `Record voice` mic records spoken prompt and transcribes to input box for review before sending (never auto-sends without showing transcript — user confirms).
- **Memory button (`@` → `Agent memory`):** shows `Project memory (3)` and `All projects memory (2)` with quick `Add a memory` input and count badge. Memories also editable in Story's Project memory card.
- **Approval mode menu** next to mic:
  - `Autopilot` — generates without asking; still asks before deleting; still enforces project daily budget cap & auto-run spend circuit breaker.
  - `Auto` (default) — asks before generating video and before batches above `auto_threshold` (default $2.00 per batch; stills below threshold run automatically).
  - `Manual` — asks before anything that costs credits or GPU time.
- **Approval card inside chat** (when agent wants to run paid actions):
  - Header: `"Ready to generate 12 storyboard frames — est. $2.16 (Flux dev on RunPod L40S)"`.
  - List of runs: checkbox (checked by default), thumbnail/ref summary, target label (`S142 · Shot 03`), **Model dropdown** (switching model updates price live, e.g. switching Flux dev → Flux schnell updates total from `$2.16` to `$0.48`), and prompt text — editable inline when run has no `@`-referenced variable bindings, or with a "Edit spec" expander when references are wired (so user never edits a template token string accidentally — prompt text shown is the compiled prompt preview, editable as `prompt_override` override on that shot).
  - Buttons: `Run selected (12)` · `Skip all` (leaves staged placeholders on canvas so they can be run later from node `Run` button — exact Flick behavior!) · `Adjust prompts` (opens batch prompt review). Switching a checked run's model or prompt recomputes total price live.
- **Diff & Action Report cards after agent edits:**
  - Text changes render inline diff: removed words struck-through red/grey, new words green background. Click any diff hunk → scrolls Story/script editor to exact line. `Show all changes` expands full patch list.
  - `Revert` button on the reply undoes that reply's operation group — **leaving untouched any line you have edited since**. If 2 of 15 lines were manually edited since, toast says `"Reverted 13 lines. Kept your edits in lines 4 and 9."`
  - Media/canvas action report shows real linked results (clickable chips to created sections, shots, takes, approvals) generated from committed DB ops, never model-hallucinated claims.

---

## 3. End-to-End Workflows

### Workflow 1 — Connect RunPod ComfyUI pods and external APIs (first-run setup)

**Goal:** link RunPod serverless endpoints and/or external APIs before generating.

1. Open Avatar menu → **API keys & RunPod pools** (or `Settings → Generation`).
2. **RunPod connection:**
   - Paste `RUNPOD_API_KEY` into password field → click **Verify key** (server calls RunPod health/list endpoints, returns account/team label — never displays full key again, shows `••••7f2a` masked).
   - Server shows **Endpoint mapping table** mapping our logical pools to user's RunPod Serverless Endpoint IDs:

     | Logical pool | Purpose | Endpoint ID input | GPU $/sec rate (auto-filled or edit) | Network volume models check | Test |
     |---|---|---|---|---|---|
     | `image_fast` | Draft frames | `[____________]` | `$0.00034` | Checked on Test | `Test` |
     | `image_hero` | Final stills | `[____________]` | `$0.00034` | Checked on Test | `Test` |
     | `image_ref_lora` | Character/ref consistency | `[____________]` | `$0.00044` | Checked on Test | `Test` |
     | `image_inpaint` | Plate inpainting | `[____________]` | `$0.00034` | Checked on Test | `Test` |
     | `video_i2v` | Animate frames | `[____________]` | `$0.00120` | Checked on Test | `Test` |
     | `video_omni` | Omni ref / lip-sync | `[____________]` | `$0.00160` | Checked on Test | `Test` |
     | `audio_gen` | TTS / SFX | `[____________]` | `$0.00034` | Checked on Test | `Test` |
     | `audio_stems` | Stem separation | `[____________]` | `$0.00034` | Checked on Test | `Test` |

   - Clicking **Test** on a pool does two safe checks: `GET https://api.runpod.ai/v2/{endpoint_id}/health` (shows `Workers: idle=1, running=0`, `Queue: 0` and verifies auth — costs nothing!) and checks endpoint template's configured Docker image tag matches minimum supported worker format (warns if `<5.0.0` old output format configured — user can still choose `Legacy base64 format` toggle, or upgrade image).
   - Optional **Send $0.02 test job** button runs a tiny 512×512 4-step test prompt through that endpoint and displays the returned image + `executionTime` + actual billed estimate — verifies end-to-end ComfyUI workflow compatibility and S3 output before trusting a big batch!
   - **Model volume manifest check:** paste/upload `models.lock.json` (or point server to network volume model directory listing uploaded by user) — server compares against `workflows/templates/*/manifest.toml` expected checkpoints/LoRAs and shows green checkmarks or amber `"Missing on volume: flux1-dev-fp8.safetensors — run download script"` with exact `huggingface-cli download ...` command to run on a pod.
3. **External APIs (optional alongside RunPod):**
   - Cards for `OpenAI (GPT-Image & LLM)`, `Google Gemini (Nano Banana & VLM)`, `Black Forest Labs (Flux API)`, `ElevenLabs (voices/TTS)`, `Anthropic (Director agent LLM)`, `OpenAI-compatible LLM endpoint` (custom base URL + model name for vLLM/Ollama/OpenRouter).
   - Each has `Save` → encrypted/mode-protected storage, `Verify` (runs cheapest non-destructive models/list or tiny token call), and **Default roles routing**:
     - `Storybuilder & Director brain:` dropdown (`claude-...` / `gpt-...` / custom).
     - `Image-to-Prompt vision model:` dropdown (defaults to fast cheap VLM).
     - `Default image engine:` radio (`RunPod ComfyUI` vs `GPT-Image` vs `Nano Banana` per action — user can set default: `Draft frames → RunPod image_fast`, `Character Reference → Nano Banana (multi-ref strength)`, `Location concepts → RunPod image_hero`).
     - `Default TTS / voice clone:` dropdown (`ElevenLabs` vs `RunPod TTS pool` vs `OpenAI TTS`).
4. Budget safety defaults on same page: `Daily budget limit ($)` (default e.g. `$50` self-hosted — editable or `Unlimited`), `Auto-approve stills under ($)` (`0.25`), `Require approval for video` (checkbox on by default), `Warm pools when I click Shoot Session` button explained.

### Workflow 2 — Create a film and define its World, Genre, and Visual Style

1. Click **Create ▾ → New film** (or New series). Wizard modal:
   - **Basics:** Title (`The Last Ferry`), Type (`Feature film` / `Limited series` / `Episodic series` / `Short`), logline / one-sentence premise (`A ferryman discovers his last passenger is carrying the watch that stops time for everyone except her.`), target runtime (`110` min for film, or `8 episodes × 45 min` for series), language of script & dialogue (`English`).
   - **Structure preset:** `Classic 3-Act` | `5-Act drama` | `8-Sequence` | `12-Act epic` | `Custom act count: [___]` | `Import script with its own acts`. Choosing Custom lets a user immediately create **100 acts** (names auto-generated `Act 1`..`Act 100` or from a pasted list of 100 act titles — supports pasted newline-separated act title list!).
   - **Format:** Aspect ratio (`2.39:1` CinemaScope default, `1.85:1` Flat, `1.66:1` European widescreen, `16:9`, `4:3` Academy, `1:1`, `9:16` vertical — changing later updates timeline frame & crop guides with confirmation), Frame rate (`24`, `23.976`, `25`, `29.97`, `30`, `60` — default 24), Master resolution target (`1080p` or `4K`).
   - **Genre & Mood tags:** multi-select chips (`Neo-noir`, `Crime thriller`, `Sci-fi`, `Fantasy`, `Period drama`, `Horror`, `Romance`, `Comedy`, `Anime`, `Documentary style`, `Stop-motion`) + free text tone (`quietly devastating, rain-soaked, patient pacing`) + Reference moods (3–5 tags: `tense`, `melancholic`, `intimate`, `epic scale`).
   - **Visual Style:** `Browse Explore Styles` (pick curated preset card with preview swatches, e.g. *1970s Eastmancolor Noir*, *Soft 35mm Pastoral*, *Neo-Tokyo Cyberpunk Anime*, *Watercolor Storybook*, *Stop-Motion Clay*) OR `Create from my reference image` (upload image → runs Image-to-Prompt right in wizard → shows extracted style recipe & palette → `Use as project style`) OR `Skip for now` (set later).
   - `Create project` → creates project, acts, visual/world bible, Master Canvas, Act Boards, and opens **Story** tab with starter template blocks: `Brief`, `Narrative`, `Creative direction`, `Project memory` card (pre-filled with genre/style/lens/tone defaults — user can edit or clear), and an empty `Script` box ready to type.

2. **World & Visual Bible refinement** (top bar `Style:` chip or **World & Cast → World**):
   - **World tab fields:** `Era & time period`, `Geography & key regions` (with button `Generate world map` → opens map preview → `Place on Master Canvas` and auto-pins major location regions on click), `Society, factions & culture`, `Technology / magic rules (hard limits)` (agent Storybuilder checks plot ideas against hard rules — e.g. `"Time-stop cannot move living things without touching them"`), `History & timeline anchor dates`, `Sensory & texture palette` (sounds, weather, materials), `Taboos / what must never happen in this world` (agent standing negative rules).
   - **Visual tab fields:** `Medium & film stock` (`35mm Kodak Vision3 500T`, `16mm documentary grain`, `digital clean 8K Alexa`, `hand-painted gouache`), `Lens kit` (preset cards: Cooke S4, Zeiss Ultra Prime, Anamorphic 2x, Vintage Helios swirly bokeh, Custom — sets default lens prompt texture words & available mm favorites), `Lighting signature` (`low-key sodium & moonlight`, `soft natural window light`), `Color palette` (5–8 hex swatches with lock icons — director can lock teal `#2C4A52` & amber `#C98A3D` and leave other swatches auto), `Aspect & framing rules` (e.g., `"Keep generous headroom in isolation scenes; tight headroom when threatened"` — agent applies by dramatic context!), `Negative style rules` (`no lens flare overload, no plastic skin, no modern LED signage`).
   - Every change auto-saves (debounced 500ms, `Saving… / Saved` indicator top-right of panel). Changing these updates **new** prompts immediately; existing shots show `"Style updated"` subtle badge with optional `Re-compile prompts` button (updates prompts of staged/unshot shots only, never approved shots).

### Workflow 3 — Plan 100+ Acts and Tens of Thousands of Scenes

1. **Open Act structure planner:** click **ACT BOARD** → switch view toggle `Board tiles` / `Act outline list` / `Structure table`.
   - **Structure table** is a spreadsheet-like overview of all acts (`#`, `Title`, `Dramatic function` (`Setup`, `Confrontation`, `Midpoint reversal`, `All is lost`, `Climax`...), `Logline`, `Target pages / minutes`, `Scenes count`, `Est. runtime` summed from scenes/shots, `Status`). Add 10 acts at once (`+ Add 10 acts` input asks how many → appends `Act 13`..`Act 22` or AI generates titles+summaries from outline). Drag reorder acts (updates `ordinal` and offers `Renumber scene headings by act?` toggle — heading numbering policy below).
   - **Scene numbering policy:** projects choose `Sequential film-wide scene numbers` (`Scene 1`..`Scene 14500` continuous across all 100 acts — standard feature film production numbering, never breaks `Scene 42` when Act III is edited!) OR `Act-scoped numbers` (`A3-S014` — great for 100-act series/revision workflows where renumbering later acts is disruptive!). Setting lives in Project Settings → Script (`scene_numbering_mode`), default **`film_wide` for films** and **`act_scoped` for series/epics**. This avoids one of the nastiest real-world screenwriting pains.
2. **Batch-generate scenes from an outline:**
   - Paste a table/CSV from Excel/Notion (`Act, Scene heading, Synopsis`) into **Import outline table** modal → preview parses rows into Acts (matched by title or `Act N` number; unknown acts created) and Scenes → button `Create 640 scenes` → creates `acts` (if new), `scenes`, and 1:1 Scene Canvases in background batches of 200 inside transactions with progress bar (`Creating 640 scenes… 400/640`). Runs as an async job so importing 10,000 scenes from a giant master spreadsheet never times out the browser HTTP request.
   - Or click **Plan story with Storybuilder** in chat: `"Break this 120-minute thriller into 12 acts and about 180 scenes. Write 1–2 line synopses per scene, give each act a clear turn, and create the acts and scenes with their boards. Do not write dialogue yet."` → agent calls `create_act`/`create_scene` batch tools → act headers and scene cards appear on Act Boards in seconds (no images generated, zero GPU cost).
3. **Scene Canvas creation rule (invariant):** every `scene` row created — whether by typing a scene heading in Story, importing `.fountain`, pasting an outline CSV, or agent tool — automatically gets **exactly one** `scene` canvas (`canvas.scene_id = scene.id`) initialized with the **Starter Scene Canvas template** (see §4.1). Users can optionally auto-populate each scene canvas with initial character/location cards on creation (default `On` — put linked cast & location cards into a small locked `Scene References` section at top-left of new Scene Canvas so every canvas starts useful and consistent).

### Workflow 4 — Write in-depth Stories, Screenplays, and Dialogue (Storybuilder flow)

1. **Story page layout:**
   - Full page under **STORY** tab (or floating Story panel from Scene Canvas — same document, both stay in sync live).
   - Top bar: font selector (`Courier Prime` / `Courier` for script; `Inter` / `Helvetica Neue` for prose blocks), `Import Markdown`, `Import screenplay…` (`.fountain`, `.fdx`, `.txt`, `.pdf`), `Download` (`Markdown .md`, `Screenplay .fountain`, `Final Draft .fdx`, `PDF screenplay`), `Focus mode` button (`Esc` exits — hides rails, inspector, and chat).
   - Left margin **outline strip**: thin vertical tick per heading and Scene/Act line; hover expands outline panel listing `Act I` → `Scene 1 INT. HALL - DAY`, `Scene 2 EXT. STREET - NIGHT` with active line highlighted. Click jumps; drag reorders scenes (crossing an Act header asks `"Move Scene 12 into Act II?"` — updates `scene.act_id` and reorders `ordinal` cleanly in one undoable transaction).
2. **Typing screenplay:**
   - Click inside `Script` box. Each line has a left chip showing its type (`Scene`, `Action`, `Character`, `Dialogue`, `Shot`, `Parenthetical`, `Transition`, `Act`).
   - Type `INT. TRAIN STATION - NIGHT` → pressing Space after `INT.` (or blur/Enter) converts line to **Scene** type and **creates a new `Scene` record + 1:1 Scene Canvas** attached under the nearest preceding `Act` line (or default Act if none yet). The line chip turns dark/gold with a `Board ↗` hover button — clicking jumps straight to that scene's separate canvas!
   - Press `Enter` after Scene heading → new **Action** line. Type `ADA` (or pick from autocomplete of existing character names as you type) → `Enter` → line becomes **Dialogue** with left margin indented; above it user can insert **Parenthetical** (`Tab` from Character first or `/` menu → parenthetical: `(quietly, not looking up)`).
   - Press `Enter` after Dialogue → next line defaults to **Action**; press `Tab` once → switches to **Character** for next speaker's cue. `Shift+Tab` steps backward. Clicking left chip opens type menu with all 8 types and keyboard mnemonics.
   - `Act` lines (`ACT II — THE SIEGE`) map directly to `acts` rows: creating an `Act` line creates an Act record + Act Board; moving a block of scenes above an `Act` line reassigns their `act_id`.
3. **Import an existing screenplay** (`.fountain` / `.fdx` / `.txt` / `.pdf`):
   - Upload in Script box → preview modal shows counts: `Detected: 4 Act headings, 128 Scene headings, 1,840 Action lines, 960 Dialogue cues`. Shows first 15 parsed lines with colored line-type badges so user can spot misclassified character cues; offers toggle `All-caps lines followed by lowercase text are Character cues` (default on).
   - **Scene → Act mapping options** when script has `ACT` lines: `Use script's Act lines as Acts (4 acts)` or `Split into N acts at scene intervals` (e.g. divide 128 scenes into 12 acts of ~10–11 scenes each — checkbox `Preserve explicit ACT breaks where present`).
   - Click `Import` → background import job creates acts, scenes, Scene Canvases, `script_lines`, and populates Story blocks. Once done, banner: `"Imported 128 scenes across 4 acts. Plan shots now? [Open Storyboard] [Stay in Story]"` — Storyboard already knows there are 128 scenes without a single AI call.
4. **Co-writing with Storybuilder agent:**
   - Select 6 script lines (drag margin or click chips while holding Shift) → click floating `Ask agent about selection` or press `Cmd/Ctrl+J` → chat opens with selected lines pinned as context chip `"Lines 44–49 (Scene 12)"`.
   - Type: `"Keep Ada's cold tone. Give the ferryman one line that hints he recognizes the watch. Make it tenser, max 20 words per line. Edit the script only — do not generate images."`
   - Agent calls `revise_script_lines` → Story shows inline strike-throughs and green insertions with margin gutter markers; chat reply lists summary + `Show all changes` + `Revert`.
   - Click `Revert` after manually editing line 46: reverts lines 44,45,47…49, leaves your manual line 46 untouched, toast confirms.
   - **Character rename across 100 acts:** select character name or ask `"Rename every Kaspar to Vasily throughout all acts and character cues"` → agent tool `rename_character_everywhere` updates `characters.name`, all `speaker_character_id` links remain intact (linked by ID — so renaming character in Character Bible never breaks dialogue links; plain-text cue strings are updated transactionally across `script_lines` and shots descriptions via background job with progress & undo group). Also fixes Flick's "character appears twice with two spellings" problem by offering `"Merge duplicate character 'KASPAR' into 'Kaspar'"` button in Cast Bible which relinks all dialogue lines by `character_id`.

### Workflow 5 — Cast 100+ Actors (Character Bible, Turnarounds, Costumes by Act, Voices)

1. Open **WORLD & CAST → Cast** tab. Two views: `Cast Cards` (gallery) and `Cast Table` (compact spreadsheet for managing 100s of characters: `Portrait`, `Name`, `Story role` (`lead`, `supporting`, `recurring`, `day player`, `crowd/background`), `Age`, `Voice` chip, `Costumes` count, `Scenes count` (auto-counted from script lines & shot cast links!), `Identity QA` badge, `LoRA` status pill).
2. **Create a single hero character:**
   - Click `+ New character` → form: `Name` (`Ada Voss`), `Role` (`lead`), `Age` (`late 30s`), `Appearance canonical description` (age, build, skin, hair, eyes, face shape, distinguishing marks — with a `Help me describe` button), `One signature detail` (`scar through left eyebrow`, `missing brass button on left lapel`), `Personality & inner wound` (for acting & dialogue), `Speech style` (vocabulary, cadence, accent, verbal tic — used by Storybuilder when writing their dialogue), `Signature gestures` (used by Acting Director), `Canonical prompt block` (auto-built from appearance fields — locked preview; user can edit directly and lock `manual_override` so canonical tokens never change unless user edits them).
   - Click **Generate reference set** → panel shows options: model (`RunPod image_ref_lora` Flux + turnaround template, or `Nano Banana`, or `GPT-Image`), views included (checked defaults: `[✓] Three-view turnaround (front, side, 3/4)  [✓] Full-body outfit  [✓] Face close-up (neutral light)  [ ] Expression sheet (6 emotions)`), background (`Plain neutral grey — recommended`), cost estimate on button (`Generate 4 sheets · ~$1.20`).
   - Approves → staged nodes appear on **Character's own reference canvas** (each character has a reference board, accessible from `Board ↗` on their page) grouped in section named `Ada Voss — Reference v1`. Once generated, review thumbnails → click **Set as primary reference** on the cleanest turnaround & face close-up. Pin a second close-up crop of face for high-detail identity.
   - **Lock the reference section** (`Lock section` on section header, as Flick recommends) so later test generations never alter membership.
3. **Batch-creating many supporting / background characters (for 100+ cast):**
   - In Cast Table click `Bulk add characters` → paste spreadsheet rows (`Name | Role | Age | Build/look | Costume`) OR click `Generate cast from story` (Storybuilder scans all `Character` script cues across every act, deduplicates them — linking cues to canonical character IDs — and proposes 1 row per unique speaking character with suggested role, age, and 1-line look based on context!). Review table → `Create N characters` creates all Character records (and Voice placeholders) without images yet.
   - Select 30 background characters → `Generate turnarounds` batch button → runs through queue on RunPod `image_fast` or `image_hero` pool in controlled concurrency (respecting project image concurrency cap so 30 jobs queue smoothly without hammering endpoint), each character's reference board auto-populated and primary turnaround assigned when first finished. No manual copy-paste per actor!
4. **Costume Variants & the Act × Character Wardrobe Matrix** (critical for long films):
   - On Character page → `Costumes` tab: `+ New costume variant` per variant (`Name: Harbor worker coat`, `Description`, `Generate variant sheet` — uses existing turnaround via Character Reference / edit workflow: *"Keep face and hair identical, change outfit to oil-stained wool harbor coat, full-body three-view on neutral grey background"* → saves variant turnaround + close-up).
   - **Wardrobe Matrix table:** rows = Characters (searchable/pinned leads on top), columns = Acts (`Act I` … `Act XX` … `Act 100+` horizontally scrollable with frozen character name column!). Each cell is a dropdown of that character's costume variants (or `—` if character not in that act). Setting cell updates default costume for all scenes in that Act — individual scenes can override via `CharacterSceneState` (`Override costume in this scene` dropdown on scene Continuity strip).
   - Story reason tracking: cell note tooltip (`"Changed after harbor arrest in Scene 88"`) — script supervisor and prompt compiler both read this schedule so Ada never wears her Act II uniform in Act I without an explicit override.
5. **Voice casting & cloning for characters** (see Workflow 10 for full voice studio):
   - On Character page `Voice` field → pick from library or clone. Assigning sets `character.voice_profile_id` and shows color-coded waveform preview (`Play sample` button speaks a line of Ada's dialogue from script). Also optional `pronunciation_hint` field (`"Ada" = "AY-dah"`).

### Workflow 6 — Locations, Clean Plates, Background Consistency, Maps, and Props

1. **Locations hierarchy page** (**World & Cast → Locations**):
   - Tree sidebar mirrors geography (`World → Region → City/Settlement → Site → Interior room`) with search. Parent-child links mean `INT. TICKET HALL` and `EXT. PLATFORM 9` can both belong to parent location `Central Station` — **Environments compass/plate sets are per-specific set space** (Ticket Hall interior has its own plates; Station exterior has its own exterior plates), while geographic map pins belong to parent site. `Location.kind` = `exterior_set | interior_set | region_map_scope` — clearly modeled so interior and exterior plates never mix.
2. **Building a Location's consistent environment pack:**
   - Create Location `Platform 9` (`kind = exterior_set`, link `parent_id = Central Station`): fill `Canonical environment prompt block` (era, architecture, materials, signage, weathering, dimensions/scale, fixed landmarks like `"clock tower over platform canopy"`, `"brass departure board on north wall"`), `Default time of day` (`night`), `Palette` (swatches), `Negative environment rules` (`no modern digital screens, no plastic trash bins`).
   - **Step A — Generate Master Establishing Wide:** button generates wide establishing frame with default lens (`24mm` or `28mm` — wide lens chosen on purpose for geography!). User picks best candidate via `Set as Master Wide`.
   - **Step B — Generate Clean Plate (empty set):** button `Generate clean plate` runs clean-plate workflow with prompt `"Same architecture, same light, same camera, completely empty location with no people, no crowds, no figures, clean ground plane."` Result stored as `LocationPlate` with `angle_code = 'master_clean'`, `time_of_day = 'night'`. Clean plate thumbnail shown prominently as **Background master**. (If master already has people and user has a great frame with people they love, offer `Remove people / Clean plate inpaint` button which auto-masks human boxes on GPU and inpaints clean background from surrounding architecture — produces clean plate directly from their favorite master frame!)
   - **Step C — Generate Angle Set (compass views):** button `Generate compass views` → modal picks azimuths (default all 8: `N, NE, E, SE, S, SW, W, NW` at eye-level `0°` elevation; optional add `High 30°` and `Low -20°` sets). Runs Change Angle / multi-ref environment edit workflows anchored to clean plate so set landmarks stay in fixed spatial positions around the room (prompt includes explicit spatial rule: `"The departure board stays on the north wall; camera rotates to face northeast from same platform mark"`). Results appear as 8 compass tiles around a rose diagram on Location page — user clicks any compass direction to preview its plate, regenerate one direction if weak, or upload their own real set photo to replace a compass tile! Uploading real location photos for plates is fully supported and tagged `source = upload`.
   - **Step D — Time of Day & Weather variants:** tabs `Day | Golden | Dusk | Night` and `Weather: Clear | Rain | Fog | Snow | Storm`. Click `Generate missing time-of-day clean plates` → generates clean plates for selected time/weather combos from master clean plate (keeping geometry, changing sun/moon position, sky, wet reflections, snow cover). Now a Scene set in `Location = Platform 9, Time of day = Dusk, Weather = Rain` automatically pulls the exact **Dusk + Rain compass plate** matching its camera azimuth.
3. **Set Floor Plan (2D Map) and World Map:**
   - On Location page `Floor plan` tab: draw walls with line tool (snaps 90°/45°, grid in meters with ruler scale), draw doors/windows arcs, label fixed landmarks (`Ticket booth`, `North exit`, `Clock`), place furniture blocks. Or `Trace over background image` (upload site sketch/floor plan PNG, set opacity, trace vectors). Save → stored in `set_plan_json`, shared with every Scene in this Location.
   - `World map` canvas on Master Board: place map image(s) (world map generated via cartography preset from World Bible, or uploaded real map), click `Drop location pin` → pick Location → pin placed at `(x,y)` with icon by kind (city, ruin, port, station). Clicking pin jumps to Location page. On Act Board, optional `"Geographic layout"` toggle arranges scene tiles by their location's map pin positions (so scenes physically closer on the world map sit closer on the Act Board — directors visualize geography while sequencing!). Toggle back to `"Story order layout"` anytime without losing custom pinned positions.

### Workflow 7 — Preparing One Scene: Brief, References, Beats, Continuity

1. From Act Board or breadcrumb jump, open **Scene 142** → its **separate Scene Canvas**.
2. Default layout (`Starter Scene Canvas template`, detailed positions in §4.1) already placed:
   - `Scene Brief` card at left (heading, location, time of day, weather, synopsis, beat list). Clicking synopsis edits scene summary; `Edit in Story` opens scene lines in floating Story panel scrolled to this scene's heading.
   - Top-left **Locked section `"Scene References"`** containing:
     - `character_card` for every character linked to this scene (auto-detected from dialogue `speaker_character_id` + scene cast list, or added manually via `+ Cast in scene`), each card showing **that scene's active costume variant** thumbnail (computed from Wardrobe Matrix + scene override) and a green `voice` badge if voice assigned.
     - `location_card` showing clean plate for current time-of-day/weather, plus 2–3 key compass plate thumbnails tucked behind it (click card to swap displayed plate or drag specific compass plate out as separate `image_ref` node).
     - `prop_card` for scene's hero props.
     - `style` reference card for project/scene style preset.
   - Middle area: `script_block` beat spine — scene's script lines laid out as a tidy vertical column of beat cards (grouped by script beats — action chunks and dialogue exchanges separated into beats automatically or user adds beat dividers) along left side, so shot cards placed beside a beat visually sit next to the action they cover! Users who prefer clean grid can click `Tidy in story order` to arrange pure shot grid instead (Beat spine is one of 3 default layout modes selectable per scene: `Beat flow`, `Shot grid`, `Free canvas` — setting saved per canvas `layout_mode`).
3. **Scene settings bar (top-left inspector when nothing selected):**
   - `Heading`, `Int/Ext`, `Location` picker, `Time of day` dropdown (`Day`, `Golden`, `Dusk`, `Night` — changing it swaps default location clean plate on canvas & updates lighting default Kelvin with user confirm if custom lighting already edited), `Weather`, `Scene time label` (`"11:42 PM, same night, 4 minutes after Scene 141"` — feeds prompt and continuity), `Emotional turn` (`"Ada goes from guarded hope to quiet dread"` — feeds Acting Director and shot planner).
   - `Continuity strip` (collapsible right side of Scene Brief): shows entry state vs exit state for scene's characters (`Ada: enters wet coat from rain outside → exits with brass watch in right coat pocket, right sleeve torn`). Auto-filled from previous scene's exit state when `continuous_from_previous` toggle is on — director can edit either side, and `Run continuity check` button validates against previous/next scene immediately.

### Workflow 8 — Planning Shots (Storyboard & Coverage)

1. On Scene Canvas or Storyboard tab, click **Plan shots for this scene** (or in chat: `"Plan shots for Scene 142: open wide establishing, OTS both ways on the watch exchange, close-up on Ada's eyes when she hears the name, insert of stopped watch, pull-back ending."`).
2. **Storybuilder/Director produces structured shot rows** via `plan_shots_batch` tool (strict JSON schema, chunked at ≤60 shots per call for huge action scenes — tool loops per scene page). Each row includes: `description`, `story_purpose` (`establish`/`master`/`coverage_ots`/`single_close`/`insert`/`reaction`/`transition`), `size`, `angle`, `lens_focal_mm`, `move_kind` + `camera_speed`, `duration_ms`, `lighting` (partial LightingSpec overrides), `dialogue_line_ids` (linked to actual script line IDs — never made-up text!), `sound_cues` strings, `cast` (`character_id` + `blocking_note` + `action` + `emotion` + `gaze_target`), `axis_side` (`A` or `B` relative to scene axis).
3. **Before first frame is made, you edit everything in Storyboard** (exact Flick behavior + our lens/angle extras):
   - Change Shot size from `Medium` to `Close-Up`, lens to `85mm`, camera from `Static` to `Push In` — updates shot row immediately and recompiles prompt preview.
   - Row drag reorder moves shot on Storyboard, on Scene Canvas (in tidy/story-sync mode), and on Scene Timeline (if auto-edit sync enabled) all via one transaction.
   - `Move to scene` row menu item: searchable dropdown of all scenes (shows Act + heading) → moves shot to that scene (spaced `ordinal` appended or inserted), moves its canonical `shot_card` node onto **that scene's Scene Canvas** (and removes from old scene canvas), relinks dialogue lines via dialog (`Also move linked dialogue lines to target scene? [Keep links as cross-scene voiceover] [Move lines] [Unlink]` — supports cross-scene VO!). Everything undoable as one step.
4. **Coverage checklist** (panel on right of Storyboard scene group or `Coverage` badge on Scene Brief): checks shot list against classic coverage grammar and shows ticks:
   - `✓ Establishing / wide geography shot (1)` · `✓ Master two-shot / master angle (2)` · `✓ OTS coverage for Ada & Ferryman (4)` · `✓ Close-ups on turning points (3)` · `✓ Insert of hero prop: brass watch (1)` · `✓ Clean scene-out / pull-back (1)`.
   - Clicking a missing item (`+ Add insert for brass watch`) inserts a well-specified shot row at a sensible spot (after current action line, before reaction) with lens/lighting inherited from scene's look.
   - **Line-crossing audit icon:** if shots mix `axis_side A` and `axis_side B` without a marked intentional crossing/neutral-on-axis shot between them, badge `⚠ Axis cross between Shots 7 & 8` appears — hover explains and offers `"Insert neutral on-axis bridging shot"` or `"Mark intentional axis cross"`.

### Workflow 9 — Scene Canvas Director Work: Lenses, Lights, Mood, Angles, Sketches, References

Detailed continuation of the noir example — **Scene 142, Shot 3** on its Scene Canvas:

1. **Directing Shot 3 in Inspector (`Direction` tab):**
   - `Description` field: `"Ada studies the cracked brass watch in her wet palm; her breath catches as she realizes the hands are moving backward."`
   - Shot Size `Close-Up`, Angle `Low` (makes watch/hands monumental from below, or user switches `EyeLevel`), Lens `50mm` (slider + preset chips `24 / 35 / 50 / 85 / 135`), Aperture `T2.0` (slider shows a tiny aperture iris icon that closes as T-number rises, plus text `Shallow depth of field — watch sharp, platform soft bokeh`), Camera move `Push In` + speed `slow` (`Duration: 5.0s` — motion prompt timing hint).
   - `Composition` fold-out: template buttons (`Rule of thirds`, `Centered`, `Symmetry`, `Negative space right`, `Frame within frame`, `Dirty OTS`) + `Eyeline / Lead room` direction toggle (`Looking frame-left → leave lead room left` auto-hint chip!) + `Character screen size` field (`hands & watch fill lower-left third; face in upper right third` or `scale %` preset). Toggling `Show thirds grid` overlays thirds & horizon line on shot card thumbnail at all times while selected.
   - `Mood` fold-out: chips (`tense`, `reverent`, `dread`, `fragile hope`) — selecting sets tone adjectives in compiler's mood segment without touching lens or framing.
2. **Lighting (`Lighting` tab or Lighting Plot node on canvas):**
   - Pick preset chip or customize: `Key direction` clock-dial handle (drag handle around clock face — top = 12 o'clock behind camera, 9 o'clock = camera left; label shows `Key: 10:00 (camera left high 45°)`), `Quality` (`Hard shaft through canopy slats` / `Soft diffused`), `Color temp` Kelvin slider with blue-to-orange gradient track (`3200K` tungsten warm vs `5600K` moonlight cool — moving slider updates prompt `3200K warm` or `5600K cool`), `Contrast ratio` buttons (`1:1 Flat`, `2:1 Soft`, `4:1 Classic`, `8:1 Low-key`, `16:1 Noir`), `Practicals in frame` text (`"warm tungsten platform lamp glowing through rain haze in background bokeh"`), `Back/rim` toggle (`Yes — cool moonlight rim on hair and raindrops`), `Atmosphere` dropdown (`light rain haze`).
   - Click `Open lighting plot` (or double-click `lighting_plot` node on Scene Canvas) → top-down mini canvas opens with set outline, Ada marker and Ferryman marker (draggable), light fixture icons (`+ Key`, `+ Fill`, `+ Rim`, `+ Practical` — drag around set). Prompt compiler translates fixture positions relative to Ada's facing direction into camera-relative directions (`Key from camera left 45°`) — **so moving the light in the floor plan updates the prompt's key direction automatically**! Link fixture to Location's `SetPlan` north/wall reference so key direction stays physically consistent across Shot 2 (wide) and Shot 3 (close-up) even when camera angle changes! (Huge real-director feature: light stays motivated by the same window on set even when camera reverses.)
3. **Sketches on canvas:**
   - Click left rail **Sketch (`D`)** → drag a rectangle on canvas (defaults to project aspect ratio `2.39:1`, or hold `Shift` for freeform) → opens drawing surface on node. Choose Pencil / Brush / Marker fill / Eraser, color swatches (3-tone value sketching preset: dark `#222`, mid `#888`, light `#DDD` — great for value/lighting blocking sketches!), opacity.
   - Draw rough composition: diagonal platform line, dark silhouette of Ada at left third, bright rectangle of doorway at right, round blob for pocket watch close to camera. Use `Frame lines overlay` toggle to see thirds while drawing.
   - Connect this `sketch` node via wire to Shot 3's `gen_frame` node → edge role defaults to **`composition`** (sketch-to-frame logic recognizes sketch source type and sets role `composition` automatically).
4. **Connecting references with meaningful wires:**
   - Drag wires from `Ada character_card` → role `identity`; `Ferryman character_card` (if present in background) → role `identity`; `Platform clean plate location_card` → role `environment`; `Brass watch prop_card` → role `identity` (prop identity); `sketch` → role `composition`.
   - In Inspector `Refs` tab see tidy ordered list:
     - `Image 1 · Ada Voss (turnaround + face)` — role `[identity ▾]` · `sheet v2` (green dot = latest)
     - `Image 2 · Ferryman (turnaround)` — role `[identity ▾]`
     - `Image 3 · Platform 9 clean plate (night)` — role `[environment ▾]`
     - `Image 4 · Brass watch (prop sheet)` — role `[identity ▾]`
     - `Image 5 · Sketch S3 (composition)` — role `[composition ▾]`
     - Slot meter: `5 / 9 reference images` (for Nano Banana limit 9) or warning if chosen RunPod template supports max 3 `identity` refs: red warning `"Template flux_char_ref supports 3 identity images; you wired 3 character/prop refs — OK (3/3), plus environment & composition handled via separate slots"` — capability slots calculated per workflow template's slot definition, not just total count! Switching model dropdown immediately re-checks compatibility and highlights what needs adjusting before Run is enabled.
   - Compiler automatically prepends reference-role legend when using instruction-following ref models (`Image 1 is Ada's identity... Image 5 is a rough composition sketch only — do not render sketch lines or grid.`).
5. **Prompt preview & image-to-prompt handoff:**
   - `Prompt preview` collapsible in inspector shows exact final prompt text (compiled by Blood backend `POST /v1/prompts/preview`, 120ms debounce). Negative prompt shown below (editable project/scene defaults). Edit final prompt directly → creates `prompt_override` on staged node (`Prompt overridden` badge with reset icon to clear override and return to canonical compiled prompt).
   - If user had an inspiration still from Reference Library (say a Caravaggio chiaroscuro light painting): drag into Scene Canvas → right-click → `Use as lighting & mood reference` (draws edge `role = style` or `role = lighting` — add explicit `lighting` edge role alias to `style` handled in compiler as light/mood reference with prompt note `"Image 6 sets lighting direction and color mood only"`). This prevents style ref from contaminating character's face — edge role separation is key.

### Workflow 10 — Image-to-Prompt & Moodboard Recipes (turning references into repeatable looks)

1. **Upload or pick any reference image** (canvas node, moodboard tile, or Reference Library item) → right-click → **`Analyze / Image-to-Prompt`**.
2. Background job sends image to `VisionPromptService` (fast VLM layer) → placeholder `Prompt analysis` node on canvas flips to filled analysis card in ~3–8s:
   - Extracted fields displayed in structured collapsible groups, each with its own include checkbox:
     - `[✓] Subject & pose description` (text — *unchecked by default* when user wants to use their own cast!)
     - `[✓] Framing & camera` (`Medium close-up, slightly low angle, ~50mm lens, shallow DOF`)
     - `[✓] Composition` (`subject centered-left on thirds, dark doorframe framing right edge`)
     - `[✓] Lighting & color` (`hard side key from frame left 35°, warm 3000K sodium, deep crushed blacks 8:1 ratio, teal shadows`)
     - `[✓] Palette swatches` (6 hex chips with `Apply to scene palette` mini-button)
     - `[✓] Style, medium & texture` (`1970s 35mm film still, fine grain, Kodak 500T halation around highlights, muted ochre/teal grade`)
     - `[✓] Mood` (`lonely, nocturnal, suspense`)
     - `[ ] Setting / architecture` (unchecked by default unless user wants to copy location)
     - Full reconstructed prompt textarea at bottom (editable).
3. Three action buttons on analysis card:
   - **Save as Style preset** → names preset (`Chiaroscuro Platform`), saves selected style+lighting+palette segments & reference thumbnail into `style_presets`, sets project style or scene style per confirmation dialog (`Set as project default?` checkbox).
   - **Apply look to…** → pick target (`This scene's staged frames`, `Selected 12 shots`, or `Specific shots`) → writes `lighting` + `mood` + `palette` (and optional `style` segments) into those shots' specs — **their own character and location references stay untouched**. Toast offers Undo for whole batch as one op group.
   - **Create generation node** → creates staged `gen_image` / `gen_frame` node next to source reference, draws edges from source reference (`style` or `composition` per user's checked role dropdown), pre-fills prompt, cost quote on Run button — never auto-runs until user clicks Run (or approvals allow).
4. **Video reference analysis (`Motion-to-Prompt`):** on a reference video clip node → right-click `Analyze motion / camera move` → backend extracts 4 evenly spaced frames via `ffmpeg` (`fps=4/duration` or exact frame timestamps) → VLM receives 4 ordered frames → returns `{ camera_move: "slow dolly push in with slight pan right", speed: "measured", framing_progression: "starts medium wide on doorway, ends medium close on face", pacing_notes, suggested_motion_prompt }` → `Apply to selected video generation nodes` writes clean single-move motion prompt (or warns if VLM saw two distinct moves and suggests splitting into two shots).
5. **Building a Moodboard:** select 15 reference assets in Assets or Reference Library → `Create moodboard` → creates `moodboard` record and canvas (`kind='moodboard'`) tiled in story/mood grid with dominant color palette strip on header and auto-grouped sections by color temperature or tag if chosen (`Auto-group by palette` button — pure clustering on 6-swatch hex distance). Moodboard can be embedded onto a Scene Canvas as `moodboard_embed` node, or its chosen 1–3 key images dragged out as `image_ref` with `style` edge into generation nodes.

---

### Workflow 11 — Acting, Recording Audio, Importing Audio, Voices, and Lip-Sync

1. **Casting & Cloning Voices:**
   - Open Character → `Voice` (or top rail `+` on canvas → `Audio → Generate Voice` / `Create or Clone Voice`).
   - Voice library modal has tabs `Explore` (filter by accent, age, tone, gender presentation; play 5-second sample; heart icon saves to `Saved` in `My voices` — free), `My voices` (`Created` tab shows cloned/designed voices + slot usage bar e.g. `4 / 10 slots`; `Saved` tab shows library favorites), and button `Create or Clone Voice`.
   - `Create or Clone Voice` dialog, three tabs + description option (matching Flick's 4 entry methods):
     - `Upload` (audio or video file ≤ 10 MB or larger if pre-trimmed — guide user to trim via built-in waveform trimmer; server transcodes to clean 48k mono WAV and runs Blood `audio` VAD: speech meter reads `18.4s of detected speech` — green above 10s, amber `"Better: 30–60s"` above 10s, red below 10s with `Next` disabled).
     - `Select from canvas` (click audio nodes already on canvas — combined speech duration summed by VAD).
     - `Record` (in-modal mic recorder with live speech-length meter and sound-quality tips `"One speaker, no music, little echo"` — hit `Stop`, meter shows `34.0s speech`; `Re-record` or `Next`).
     - `Generate from text` (describe voice in words → click `Describe` → generates 3 preview candidates speaking the sample line `"The last ferry leaves at midnight. Try not to look back."` → pick favorite).
   - Click `Next` after upload/record → preview voice speaking sample line (before saving!), input `Name` (`Ada Voss — main`) and optional `Description` → **required rights checkbox** (`I confirm I have the rights and consent to clone this voice`) → `Save voice` enabled only when consent ticked and (for clone) speech ≥10s. Saving creates `VoiceProfile` and `voice_consents` record and auto-assigns to character if launched from character page.
2. **Recording live acting in the Teleprompter Studio:**
   - From Scene Canvas click bottom Soundscape strip `🎙 Record dialogue` (or node menu `Audio → Record lines`).
   - Teleprompter Studio drawer opens (right side or full modal):
     - Top bar: `Scene 142 · Lines for: [All speakers ▾ | Ada Voss]`, `Mic: [Default headset ▾]`, live input level meter (`-18 dB` green zone, `-1 dB` red clip light), `Check mic` 2s meter test, toggles: `Count-in: 3 beats` / `None`, `Auto-advance after stop` (default on), `Loop record` (default off).
     - Main script pane: current line large centered in speaker color with parenthetical & delivery note above (`"(low, barely above breath — she is lying)"` editable inline) and prev/next lines dimmed above/below. Optional `Scroll with speech` auto-scroll toggle.
     - Bottom take shelf for current line: cards `T1 (3.2s)`, `T2 (3.5s)`, `T3 (3.1s)` with waveform mini-strip and star/rating; click card + `Space` plays it through headphones immediately (looping current line while recording off).
     - Controls: big round red `● Record (R)` button (or hold `Space` push-to-talk option in settings — push-to-talk great for fast scratch ADR!), `Space` play/stop selected take, `←`/`→` previous/next line, `1`–`9` play recent takes.
     - Workflow: press `R` → 3 short beeps in headphones → recording indicator + elapsed timer → actor performs line with expression → press `R` to stop → take auto-saved (uploaded WAV directly to S3 presigned URL from browser — no giant base64 through JSON API; small takes <5MB can also POST directly) → Blood `audio` computes loudness and peaks in background (peaks appear on waveform in <1s) → selection cursor auto-advances to next dialogue line. Continue `R` line after line like recording an audiobook or ADR session!
   - Takes saved on the **script line** (`script_lines` / `audio_items`) and also automatically visible in the `Sound`/`Dialogue` columns of Storyboard and as `audio_ref` nodes placed in an `"Audio — Dialogue"` section on the Scene Canvas (or linked inside shot card's speaker badge so canvas isn't spammed by 200 tiny audio cards — configurable placement: default `Embed in shot card + list in section on demand`, toggle `"Place audio nodes on canvas"` in recorder settings). Explicitly placing selected line takes on canvas via right-click `Place on canvas` draws them onto Scene Canvas as `audio_ref` nodes ready to wire `audio_ref` edges into video nodes.
3. **Importing audio files & long session auto-splitting:**
   - Drag `.wav`/`.mp3`/`.flac`/`.m4a` files onto Scene Canvas → creates `audio_ref` nodes in dropped `Reference Images`/import group. Click node → `Assign to…` dropdown:
     - `Script line` (search by text or speaker — pick line → attaches as new take for that line),
     - `Scene ambience / Soundscape` (adds to scene's ambience strip, marks loopable toggle),
     - `Hero prop / sound cue` (SFX cue linked to beat or time offset),
     - `Voice sample for cloning` (opens voice clone dialog preloaded with this asset!).
   - Drop a **15-minute full-character session recording** (`Kaspar all lines take A.wav`) → inspector button **`Auto-split to script lines`** → server worker extracts WAV, runs `ffmpeg`/Blood `audio` VAD to find speech segments + STT timestamps to align segments to Kaspar's script lines in order (alignment prefers monotonic order matching script order so a repeated `"No"` on line 40 isn't mismatched to line 3's `"No"`!). Opens review modal listing lines side-by-side with audio segment player, match score (`99% match`), and red flags on low-confidence lines. User nudges any segment start/end handles on mini waveform → clicks `Assign N takes to lines` → fills line audio takes and offers `Set best take as active on all lines`.
4. **Generating Dialogue TTS (batch and per line):**
   - On any script line or Storyboard row `Dialogue` cell click `♫ Generate` (or select many lines → `Generate dialogue`). Panel shows each speaker's assigned `VoiceProfile` (change inline for a line if needed — override stored per generation, character default unchanged), model (`ElevenLabs` / `RunPod F5-TTS/Chatterbox` / `OpenAI TTS`), `Delivery` preset dropdown (`Neutral`, `Soft & intimate`, `Urgent`, `Weary`, `Cold anger`, `Whisper`) + free delivery note (mapped to provider style/exaggeration/speed settings where supported, or prepended prompt for prompt-driven TTS models).
   - Shows cost estimate and runs per approval mode. Each generated take:
     - converted to 48kHz WAV master + waveform peaks via `audio` package,
     - loudness-normalized to dialogue target (`-16 LUFS` streaming / configurable) using measured gain so one loud TTS engine and one quiet TTS engine sit at the same level in the mix,
     - checked by STT word similarity against expected line text → badge `✓ words verified` or amber `⚠ heard: "Kaspar stopped the ferry"` vs expected `"Ada stopped the ferry"` with one-click `Re-run with phonetic hint`.
   - TTS audio automatically uses Character's `pronunciation_hint` dictionary in preprocessing where provider supports phonetic/respelling hints.
5. **Making Characters Act & Speak in Video (Lip-sync & Omni Reference):**
   - On Scene Canvas select an approved **Frame take** (or `start_frame` image node) and the **Dialogue audio node** for that line → right-click → **`Create speaking shot`** (shortcut `Shift+L` in shot context).
   - Creates `gen_video` node between/beside them wired with:
     - `start_frame` edge ← approved frame image node,
     - `identity` edges ← Ada's character ref cards (only for models supporting extra identity refs — auto-pruned with note when model only takes start frame + audio),
     - `audio_ref` edge ← dialogue WAV node (or TTS WAV asset).
   - Inspector `gen_video` panel shows `Dialogue mode`:
     - `Silent performance + Lip-sync pass` (default recommended when dialogue WAV present — first generates visual performance then lip-sync pass on RunPod workflow `wan_omni_audio_lipsync` / dedicated lipsync template),
     - `Native model audio & speech` (for models with `supports_native_audio` — compiles prompt with timed dialogue line: `"0:01.2–0:03.8 Ada speaks low and tight: 'The ferry already left.'"` and before/after reaction beats, or attaches `audio_ref` where model accepts voice conditioning).
   - Motion prompt field pre-filled: `"Slow dolly push in (slow). Ada looks up from the watch toward the ferryman. 0.0–1.2s: she draws a breath, lips part slightly. 1.2–3.8s: she speaks the line quietly, holding his gaze. 3.8–5.0s: her jaw tightens; she looks back down at the watch. One camera move only. Preserve face and coat from reference."` (Timing auto-fills around the dialogue WAV's actual measured duration + 0.6s pre-beat + 1.2s post-beat — so shot `duration_ms` auto-adjusts to fit speech plus acting beats! Show duration change in UI: `"Length set to 5.0s to fit dialogue take (2.6s speech) + acting beats"`).
   - After generation, if lip-sync looks slightly off or director wants a **different reading**: click existing video take's `Replace dialogue audio` → pick a newly recorded actor take of same/similar wording → runs **only the lip-sync pass** on the already-generated video (`Re-sync lips only — ~$0.12` instead of full video regen). True film ADR!
6. **Soundscape, SFX, Music & Stems on Scene Canvas:**
   - Bottom `Soundscape` strip on Scene Canvas has 3 lanes: `Ambience`, `Spot SFX & Foley`, `Music`.
   - Click `Ambience` lane `✨ Generate matching ambience` → compiles from Location + weather + time (`distant rain on corrugated roof, occasional metallic drips into puddle, low tunnel hum, no music`) → runs SFX/ambience model on RunPod `audio_gen` (or user uploads their own ambience file) → adds loopable ambience audio node to `Ambience` lane with crossfade-loop button (`Make seamless loop` uses Blood `audio` crossfade ends / loop bounce so loop point is click-free!).
   - `Sound Designer` agent (or `Plan sound for scene` button) reads scene action lines and populates Spot SFX markers (`[line 18] brass watch clicks open`, `[line 24] heavy boots on platform` — placed as SFX cue chips along the scene's script beat spine, each clickable to search library SFX or generate custom SFX and audition).
   - `Music` lane: add track from library or generate cue with mood/instrument tags & target duration = scene runtime; toggle `Auto-duck under dialogue` (on by default) → server runs Blood `audio` VAD over active dialogue clips on scene timeline and generates **volume keyframes** on Music track (smooth ramp down `-12 dB` 0.25s before speech starts, hold, ramp back up 0.4s after speech ends — real film mixing curve).
   - **Split into stems:** right-click any music/video audio node → `Audio → Split into stems` → RunPod `audio_stems` job → returns `Dialogue/Vocals`, `Music`, `Other/SFX` audio nodes grouped in a collapsible section under source node; button `Apply stems to timeline` replaces original clip on timeline with stem tracks on parallel lanes (non-destructive — undo brings back single clip).

---

### Workflow 12 — Animating Shots: Storyboard-to-Video, Draft-to-Finish, Change Angle, Extend

1. **Path A — One panel per shot (maximum cut control — recommended default):**
   - In Storyboard select shots (or on Scene Canvas select 12 `shot_card` nodes whose `selected_frame_take_id` is set — shots without frames highlighted `"3 shots still need frames"` with button `Generate missing frames first`).
   - Click **Animate selected** (`Make storyboard` → `Animate` in scene header menu, or node menu `Video → Animate`).
   - Modal lists each shot with its **Start frame** thumbnail (auto = `selected_frame_take_id`), optional **End frame** picker (choose another take or upload — for controlled transformation shots like `"camera pulls back from close-up of watch to wide station"` or `"door opens from closed in start to open in end"`), Model family & exact model dropdown (filtered by wired inputs — if End frame attached, dropdown hides models that don't support end frames and shows lock reason on hover!), duration options (model-dependent `4s, 5s, 6s, 8s, 10s, 15s...`), resolution (`480p/720p` draft default vs `1080p`), native audio checkbox (only if `supports_native_audio`), motion prompt preview (compiled from `CameraMove` + action beats, one move rule enforced).
   - Run → `gen_video` nodes placed on Scene Canvas right next to their `shot_card`s connected via `lineage` edge and linked to Shot `video` take slot. Each video take appears on Storyboard `Picture` column switchable to `Video` and in Shot's `Takes` drawer.
   - When take finishes, review in Shot Details: video player + loop toggle + trim sliders (set exact `in`/`out` points of best action within clip — non-destructive trim! `Take trim` stored on take/clip so one 8s generated clip's best 3.5 seconds can be selected without re-generating). Click `Use this take` → sets `selected_video_take_id` and updates Scene Timeline clip.
2. **Path B — Whole storyboard sheet to one multi-beat clip (fast sequence exploration):**
   - Select 4–12 shot cards in story order on Scene Canvas → toolbar `Multi-panel sequence` (`Board to video`).
   - Server `image` package composes a clean contact sheet (`grid 2x5` etc., each panel labeled with shot size & short action caption or numbered with legend in prompt — note: numbers on sheet avoided inside visual if model tends to render text; better clean thin borders with no text burned in, legend in prompt `"Panel 1 (top-left): wide platform... Panel 2: Ada's hands..."` — specify prompt legend clearly and tell model **not to render panel grid borders**!).
   - Prompt template includes Flick's proven wording: `"The attached board is a sequential storyboard plan, NOT the literal first frame and NOT an image to reproduce as a grid. Create a living, moving cinematic scene flowing through these moments in order: 1) ... 2) ..."` + explicit scale anchors (`Ada is a full-grown woman of average height, about 1.68m`) + camera and character continuity notes + dialogue timing.
   - Output video take attached to a group `sequence_take` or scene; user can either place whole clip on timeline (covering multiple shots — splits shots or links clip spans to multiple shot rows with shared take reference) OR click **`Auto-split at cuts`** (worker runs `ffmpeg` `scdet` scene-change detection to find cut timestamps, proposes split points on waveform/frame thumbnails timeline, user confirms/adjusts → slices into individual per-shot video takes attached to Shots 1..N!). Slicing uses stream-copy keyframe re-encode precise frame cuts (`-ss`/`-to` re-encoded segment trim for frame accuracy).
3. **Draft → Finish workflow (save money at scale):**
   - Director runs all 800 shots of Act II on cheap draft model/resolution (`image_fast` schnell for frames, `video_i2v` 480p fast LTX/Wan turbo draft for motion). Marks 500 good takes `Use this take` (status `Done` or `Needs review`).
   - On Storyboard or Act Board click **Finish approved takes…** → filter modal: `Scope: Approved takes using draft models` (count auto-computed: `512 shots`) → choose target finish model (`Wan 2.2 full quality` on A100/H100 pool, or `Kling` / `Seedance` API) and resolution (`1080p`).
   - Review cost estimate summary (`512 clips × 5s ≈ $420.00 — proceed?` with warning if above budget cap), choose finish fidelity mode:
     - `Re-animate exact same start frame` (keeps `selected_frame_take_id` as start frame — **recommended** so character, set and framing don't change from draft to finish! Only motion is regenerated at higher fidelity), or
     - `Upgrade frame first, then animate` (re-renders still at hero quality from draft's refs/prompt — warns that composition may shift slightly unless using low-denoise img2img / reference lock; offers low-denoise refine workflow default `0.25`).
   - Runs as background batch with priority lane below interactive single-shot work so user can keep directing new scenes while 512 finish jobs trickle through GPU pools. Progress bar on Production Dashboard. Approved draft takes are **never deleted or unlinked** — finish clips appear as additional takes labeled `FINAL · 1080p`; user can `Auto-replace draft selections with finished versions as they complete` toggle (off by default — or on for hands-off pipeline with one-click Revert batch).
4. **Change Angle (Camera Control) workflow:**
   - Select any single image node → menu `Image → Change Angle` (Flick parity) → Camera Control node appears connected to source via `edit_target` edge.
   - Panel shows interactive **camera orbit sphere**: drag on sphere to set Rotation (`azimuth` `-60°..+60°` with preset position labels `Left 30°`, `Right 45°`, `Behind` etc. — larger angles warned `"Large angles may invent unseen set areas; try under 45° or use Location compass plate"`), Tilt slider (`-30°` low up to `+30°` high — maps to high/low camera angle), Forward slider (`closer`/`farther` — slider label reminds `"Moving closer is not a crop: choose Medium/Close framing in prompt"` with framing dropdown).
   - Prompt field optional override; cost shown on Run; run produces new image node and if launched from a shot offers `Attach as new take to Shot #N` checkbox (checked by default). Great for getting reverse angle of Ferryman matching Ada's OTS lighting and background!
5. **Edit Image & Extend Video:**
   - `Edit image` on any image node → staged `gen_image` node wired `edit_target` + optional extra refs (`identity` etc.) → prompt describes only the change (`"Change her coat to black leather; keep face, pose, camera and platform lighting exactly unchanged"`). `Keep` field (auto-suggested lock phrases `Keep face and identity`, `Keep composition`, `Keep lighting direction` — quick toggle chips that append explicit keep clauses to prompt) ensures one-thing-at-a-time iteration as Flick's guides advise.
   - `Extend video` on a video take node → `gen_video` (`extend` action on RunPod Wan extension workflow or external video extend API — capability flagged per model) wired from end of clip + prompt describing next action (`"The ferry's horn sounds; Ada turns her head sharply toward the water"`). Returned extended take replaces or appends to timeline clip via user choice (`Extend clip to full length` default on if `Use this take` clicked). Chain multiple extensions for longer continuous shots (4s → 8s → 12s) — model support table notes max extend length.

---

### Workflow 13 — Blocking, 180° Rule, 2D Plan and 3D Stage

1. **2D Blocking on Scene Canvas (`blocking_plan` node):**
   - Scene Canvas auto-includes a `blocking_plan` node inside `Scene Blocking` section (or add via left toolbar / scene inspector `Open blocking plan`).
   - Double-click expands interactive 2D floor plan view (floating large modal or full tab `Plan view`): shows Location's `SetPlan` walls/doors/landmarks, character tokens (colored circles with initials & facing nose arrow — `A` for Ada, `K` for Kaspar), and camera triangles with FOV cones (`cam.A` 35mm, `cam.B` 50mm).
   - Drag tokens on plan to set positions; drag nose arrow to set facing direction; select character → Inspector `Blocking` tab shows `Position (m)` exact X/Y inputs (type exact numbers to match positions across scenes — Flick's tip!), `Eyeline target` (`Keep looking at: [Kaspar ▾]`), and `Movement path` (`Add path keyframe` records token position at scene time `0s, 2s, 5s` — path curve drawn with waypoints draggable on floor plan, curve handles adjustable like Flick's path edit).
   - Place cameras (`+ Camera` button or drag from camera tray) → place `Camera A` wide, `Camera B` OTS Ada, `Camera C` reverse OTS Kaspar. Select camera: Inspector `Shot` panel shows `Height` (`1.55m` eye level / presets `knee`, `waist`, `chest`, `eye`, `high crane`), `Lens` (`35mm`), `Keep on someone` (`Kaspar` search dropdown — camera FOV cone and azimuth automatically rotates on plan so its center ray hits Kaspar's position!), and links camera to a `Shot` (`Link to shot #` — sets shot's azimuth & camera plot coordinates).
   - **180° Axis line:** drawn automatically between primary interacting pair (select two characters → `Set axis between these two`) as bold red-white dashed line. Cameras on same side share blue `Axis A` tag; camera on opposite side shows orange `Axis B (cross)` tag. Shot cards corresponding to linked cameras inherit `axis_side` so Storyboard badges reflect axis side live. Moving camera A in 2D plan immediately recalculates axis tags on linked shots!
2. **3D Stage Lite (full tab `3D STAGE`):**
   - Opens set for selected scene (or scene's Location default stage; dropdown top bar switches between stage tabs if multiple sets open — each stage tab has `Send to canvas`, `Duplicate scene`, `Delete scene` like Flick).
   - Components library (`+` left toolbar or right `Components` panel `Add Component` library): Basics (`Figure` box stand-in with white front-facing chevrons so you always see which way it faces — cheap and perfect when AI video prompt handles acting, `Human` mannequin with jointed limbs & animation clips `Stand`, `Walk`, `Sit`, `Point`, `Turn head`, `Look up` — `Rig Transform` for manual pose keyframes, `Camera`, `Target` empty aim point, `Spotlight`, walls/boxes/cylinders/ramps), Library (furniture/set pieces/props/vehicle shapes), and `Project Cast` section listing project's actual Characters (drag Ada into set → creates a linked `Figure` or `Human` named `Ada Voss` — name in properties drives agent prompts!).
   - Navigation modes on first open dialog: `Default` (left-drag on ground to travel, right-drag orbit, WASD to walk/fly, Q/E down/up, Shift fast) vs `Unreal, Unity` (left-drag orbit, middle-drag pan, right-hold fly with WASD; `W/E/R` move/rotate/scale gizmos in Unreal mode, `Z/X/C` in Default mode — matching Flick's exact mapping). Gear icon `Preferences` lets switching control mode, input device (`Mouse`/`Trackpad` sensitivity), and picture quality (`Full` / `Faster`).
   - Camera Properties panel: `Focal length` (`14–200mm`), `Sensor/aspect` (project ratio or custom), `Camera height`, `Focal target` (`Keep on: [Ada Voss ▾]` — target tracks character even as character walks along path!), `Handheld shake` slider, `Aspect ratio`. Bottom-right **live camera monitor** shows what camera sees (or tab `Cameras` shows multi-view monitor wall of all cameras — director monitors!).
   - Bottom **Stage Timeline:** tracks for each character and camera. Add actions by dragging from Actions panel onto character track (`Walk to (x,z)` — draws path on ground, `Turn to face camera`, `Play: Point` on Human) or onto camera track (`Move to mark` with keyframed position & focal length — animate dolly push from wide to close over 6s). `Rehearse` button plays the stage without recording; `Record` (top bar) records selected camera's take over `take range` set on timeline (`R` record, stop at range end — or exact range render offline for deterministic 24fps frames regardless of machine speed!).
   - `Light` button opens Flick-style **time-of-day dial**: outer ring drag sets azimuth direction of sun/moon; inner arc height sets time (`Day` → `Golden` → `Dusk` → `Night` presets buttons) — changes 3D directional light angle/color/ambient immediately and writes scene's `time_of_day` back when user confirms.
   - `2D` button switches to top-down plan (same view-cone / camera list / `Height`, `Lens`, `Keep on someone` Shot properties layout Flick uses in 2D).
   - **Send to canvas:**
     - Click camera monitor `Save screenshot to canvas` → renders still at chosen resolution → lands on Scene Canvas as image node (with `Send to storyboard` option and metadata `focal_mm`, `height`, `azimuth` prefilled into shot's `CameraSpec`! So a 3D-framed shot becomes a Shot row with exact lens/angle/focal specs filled automatically).
     - Click `Record` / `Render camera take` → browser deterministic frame render (or worker render job for heavy sets) → MP4 video node lands on Scene Canvas (`video_ref` with `source = '3d_stage'` and `camera_spec` metadata). Connect this video via `motion_ref` edge to a `gen_video` node (plus a rendered still as `start_frame` and character sheet as `identity`) → prompt compiler writes `"Reference @Video1 for camera language and blocking only; keep Ada's face and wardrobe from @Image1"` — exact Flick 3D Stage route for real controlled camera movement!

---

### Workflow 14 — Animatics, Video Editor, Keyframes, and Sound Mix

1. **Scene Animatic (fast, zero-GPU-cost pacing check):**
   - On Scene Canvas click bottom strip **`▶ Scene timeline`** → floating Player panel pops up (movable/resizable like Story panel) and timeline strip expands across bottom of canvas with Player preview above.
   - Click **`Auto edit`** on scene timeline toolbar:
     - Creates one clip on `Main` video track per Shot in story order, using `selected_video_take_id` if set, else `selected_frame_take_id` (or sketch take if `Use sketches for unshot panels` toggle enabled — default ON so animatic works from pure sketches!).
     - For frame/sketch stills: sets clip duration = `shot.duration_ms` (or default from dialogue length when dialogue present: speech duration + 1.2s), and applies subtle default motion preset from `MOTIONS` (`Slow push 100%→108%` on `scale` keyframes — gives life to still panels; user can switch preset to `Static` per project setting).
     - Places linked dialogue audio clips on `dialogue` track starting at each shot's timeline start + small dialogue offset (`0.25s` after cut — avoids words starting on exact frame of cut like real editing!). Uses active line take (user's starred/selected audio take for that line, else newest succeeded TTS/recorded take).
     - Lays scene's chosen `Ambience` clip across full scene duration on `ambience` track, and Music bed on `music` track if added.
   - Press **`Space`** to watch. Scrub playhead by dragging; hold `Shift` while scrubbing to snap to clip edges. `Home` to start; `Left/Right` step 1 frame; `Shift+Left/Right` step 5 frames; `Up/Down` jump to previous/next cut.
2. **Full Video Editor tab (`VIDEO EDITOR`):**
   - Three-panel layout: Left Assets (`ASSETS`, `EFFECTS`, `TRANSITIONS`, `MOTIONS`, `SFX`, `MUSIC` tabs — `ASSETS` shows project folders & media filtered by scope selector `This scene` / `This act` / `All assets`), Center Preview player (aspect ratio selector `2.39:1` etc., quality badge, fullscreen, timecode display, loop range toggle), Right Properties (`PROPERTIES`, `COLOR`, `EFFECTS` tabs).
   - Timeline toolbar (left to right): `?` shortcuts · zoom slider (`+`/`-`, zoom to fit `Shift+Z`) · aspect ratio dropdown · Play button + timecode `00:00:12:08` · Fullscreen · **Select `V`** · **Razor `C`** · **Delete left of playhead `Q`** · **Split `S`** (or razor click directly on clip at point — with tool active click anywhere on clips to slice at click point, or `S` splits selected clips at playhead — support both Flick semantics: `Split (S)` splits at playhead; `Razor (C)` cursor slices where clicked!) · **Delete right of playhead `W`** · **Magnet toggle** (closes gaps on Main track when moving/deleting clips; toggled on by default) · **Snapping `N`** (hold `Alt` temporarily disables) · **Generate captions** · **Add audio** · **Add text `T`** · **Auto edit** · **Export**.
   - Track headers on left of track area: track name & kind icon, `Mute` (`M` per track — note shortcut only in track header click to avoid conflict with minimap or global — define `M` mute selected track when timeline focused), `Solo` (`S` conflict with Split — so mute/solo via clickable `M`/`S` small buttons on track header, keyboard `Shift+M` / `Shift+S` when timeline focused — document unambiguously in shortcut table: clicking buttons always works), track lock icon (prevents accidental edits to finished score track), track height expand (for keyframe lanes and larger waveforms), add/remove track (`+` dropdown by track kind).
   - Basic editing gestures:
     - Drag clip body along track to move (snaps to edges/playhead/markers when `N` on). On Main magnet track, dragging past neighbors ripples shifts neighbors and closes gaps; on other tracks, overlapping clips either overwrite or push depending on overwrite/insert mode toggle on toolbar (default `Overwrite` like standard NLE with visible overlap highlight — or restrict timeline model to non-overlapping main track and free-position overlay tracks: simplest and clearest! Keep **Main track strictly sequential non-overlapping with magnet closing gaps**, while `overlay`, audio tracks allow free placement & overlap. This removes 50% of NLE overlap edge cases while behaving exactly as editors expect for assembly cutting!).
     - Drag left/right clip edge to trim (`Trim on canvas` option also exists on video node in canvas — right-click video node → `Trim clip` opens inline trim bar under video on canvas setting `source_in`/`source_out` used on timeline, matching Flick's `trim-on-canvas` feature!).
     - Split (`S`): splits selected clips at playhead (or all unlocked tracks under playhead when no selection — standard blade behavior, state which in tooltip: `Split selected clips (or all at playhead if none selected)`).
     - Linked selection: video and its detached/embedded audio move together when `Link selection` chain icon enabled (`Shift+L` toggles); `Detach Audio` button in Properties breaks clip's audio into separate audio clip on dialogue/sfx track (and moves volume keys onto the new audio clip per Flick keyframe rule!).
     - Speed & Reverse in `PROPERTIES`: Speed dropdown/input (`0.25x`, `0.5x`, `0.75x`, `1x`, `1.25x`, `1.5x`, `2x`, custom rational), `Reverse` toggle. Changing speed adjusts clip timeline duration automatically (`new_duration = source_span / speed`) and stretches/flips keyframes with footage. Audio pitch correction checkbox `Preserve pitch` (uses Blood `audio` phase vocoder / PSOLA or ffmpeg `atempo` chain in render — Blood `audio` `psola_shift` and `phase_vocoder_stretch` exist natively for offline WAV processing!).
     - Transitions: open `TRANSITIONS` tab left panel, drag `Cross dissolve` between two adjacent clips on Main (creates centered overlap blend rendered via ffmpeg `xfade`/`acrossfade` with exact frame alignment — model transition stored on boundary record with duration_ns `800ms` so segments remain deterministic). Or select clip edge handle to add fade-in/fade-out handles on preview.
3. **Keyframes workflow (exact Flick behavior):**
   - Select clip → `PROPERTIES` tab → find property row (`Position`, `Scale`, `Rotation`, `Opacity`, `Crop`, `Volume`):
     - Initially shows current value field + `◆` diamond button on label line (grey diamond = no keyframes, edits whole clip statically).
     - Move playhead over clip (`Property keys can only be set while playhead is over the clip` tooltip + `Jump playhead to clip start` one-click link if playhead outside clip). Click `◆` → diamond turns solid/red, first key added at playhead at current value.
     - Move playhead to later time (e.g. end of clip), type `130` in `Scale` (`%`) and press Enter → second key auto-added at playhead at `130%` (once a property is keyed, every value change via field, slider, or dragging clip in preview adds/updates a key at playhead instead of changing whole clip — show hint banner `"Scale is keyframed — changes set keys at playhead"` so user isn't surprised, plus `Delete all keys` button).
     - Press `Space` to watch smooth 100%→130% push-in (default curve eases smoothly with **no overshoot**).
     - Cluster buttons: `◀` previous key · `◆` add/remove key at playhead (red when playhead sits exactly on a key) · `▶` next key · curve icon opens **curve editor** below field:
       - Plot X = source footage time, Y = value; smooth cubic bezier curve line with diamond key points and tangent handles.
       - Click line to add key; drag key to move value/time (snaps to whole frames!); drag handle to shape ease in/out speed (`Alt` drag moves one handle independently); double-click key or `Delete key` button removes key; `Reset to auto` returns key to default smooth curve.
     - **Timeline key lanes:** when a clip is selected on timeline, thin keyframe rows open beneath it labeled `Scale`, `Volume` etc. with red/white diamonds you can Shift-click to multi-select, drag together (lands on whole frames), or press `Delete` to remove (one `Delete` = one undo step). Collapsed clip bar shows tiny `◆` before clip name when any keyframes exist.
     - **Verify footage anchoring in UI test:** trim left edge of clip inward past a key → hidden key row point dims/disappears from visible span; drag clip edge back out → key reappears at exact original curve position.
4. **COLOR & EFFECTS tabs:**
   - `COLOR`: `Exposure`, `Contrast`, `Saturation`, `Temperature` (cool↔warm), `Tint` (green↔magenta), `Lift/Gamma/Gain` simple wheels (or sliders for shadows/mids/highlights), `LUT` dropdown (built-in film emulsion LUT presets or upload `.cube` LUT file) + `Intensity` slider (`0–100%`), and **`Match color to plate` button** — computes histogram/mean-std statistics of selected reference plate image vs current clip's first frame in Blood `image` (pure pixel math!) and sets lift/gamma/gain offset so coverage clips match the clean plate's color temperature and brightness. Apply to selected clips button applies same color preset to all checked shots (`Copy color grade` / `Paste color grade` across shots — essential when 10 generated frames from different batches have slightly different exposure!).
   - `EFFECTS`: lens vignette, film grain overlay strength, letterbox bars (custom matte), sharpen/soften, blur (`Gaussian` radius), black-and-white, sepia — stored as structured effect list on clip rendered via ffmpeg filters.
5. **Titles, Captions, and Act assembly:**
   - `MOTIONS` tab presets: `Title Card` (centered classic serif font), `Act Card` (small tracked caps `ACT II` above large title — auto-styled from project theme), `Lower Third` (name + subtitle fade/slide in, e.g. `ADA VOSS` / `The Last Ferryman`), `Location Stamp`, `End Credits Roll` (reads cast list from Character Bible with `importance = principal` automatically — generates end credits text block from 100+ cast names!). Double-click title on preview to edit text directly or edit `Text` textarea in Properties; font family, size, tracking, line height, color, background box opacity controls.
   - `Generate captions` button: transcribes timeline dialogue audio or uses exact linked `script_lines` text mapped to active dialogue clips (preferred — **100% accurate script words** with timing from clip placement, and uses STT word timestamps inside clip when dialogue audio duration differs from line estimate so caption chunks stay aligned with actual speech!). Preview captions list editable (text, start/end time); export sidecar `.srt`/`.vtt` or burn-in.
   - **Scope dropdown at top-left of timeline:** `Scene 142` → `Act II (Scenes 120–189)` → `Full Film`. `Build Act timeline` compiles all scenes of Act in story order (skipping scenes with 0 shots unless `Include scene title cards` enabled — auto-inserts optional scene/sequence slate only in rough-cut workprint mode, never in final export!). Master Film timeline shows colored **Act divider markers** on top ruler so editors navigate 100+ acts quickly (`Jump to Act ▾` dropdown jumps playhead straight to Act 47 without dragging a 2-hour timeline scrollbar by pixel!).

---

### Workflow 15 — Continuity Review, QA, and Exporting the Film

1. **Run Continuity & Pre-Export Check** (button on Scene Canvas `Continuity` badge, Storyboard top, or Export dialog pre-flight):
   - Pure Blood `core/continuity.blood` rules + optional VLM check produce a grouped report:
     - `Costume mismatch` (`Ada wears variant 'Hurt coat' at Scene 88 exit, but 'Clean coat' at Scene 89 entry — no time passage marked`). Buttons: `Open Scene 89` · `Auto-fix to 'Hurt coat'` (updates `CharacterSceneState` + marks prompts dirty on unshot frames in scene) · `Mark intentional (time passed — add bridge note)`.
     - `Prop hand-state mismatch` (brass watch in Ferryman's hand at exit, Ada holding at next scene entry with no exchange action).
     - `Time of day / weather jump` between scenes marked `continuous` (e.g. `Night, Rain` → `Day, Clear` inside continuous sequence — flag `Rain` stopped abruptly or `Time of day` changed).
     - `Axis cross` warnings between adjacent shots in same scene (count and list clickable shot numbers).
     - `Dialogue fit warnings` (`Line 88: 34 words in 4.0s shot — needs ~10s at natural speech rate` with `Extend shot duration to 10s` one-click fix or `Open recorder to check pace`).
     - `Unfinished placeholders on Main track` (`Shot #14 has no video or frame take — will render as slate/grey card` with toggle `Render slate with shot number & description` default on in workprints vs `Block export` option for finals; missing takes listed with `Open on canvas` links).
     - `Unassigned voices on generated lines` or `Removed voice used on TTS lines` (blocks affected TTS jobs, links to line).
   - Each fixable item has a one-click fix or explicit `Ignore for export` checkbox (recorded per project so ignored warnings don't nag every export).
2. **Final Watch-Through tools (Flick's practice: watch without sound, listen without picture):**
   - Preview toolbar toggles: `Mute picture` (`B` — black screen, plays audio only so director hears dialogue clarity, music balance and room tone flow!) and `Mute sound` (`V` conflict — use toolbar button `Play silent` or shortcut `Shift+M` when player focused — document in shortcut table!). Playing silent shows body acting/camera pacing; playing audio-only shows soundtrack storytelling.
3. **Export Video dialog (`Export` button at right end of timeline toolbar, or Project `Export ▾ → Export cut`):**
   - Scope selector (`Scene 142 cut`, `Act II cut`, `Full film timeline` — must pick Master Film for full movie or Act timelines for acts).
   - `Resolution`: `720p` | `1080p` (default) | `4K` (dropdown; note text `Higher export resolution cannot repair soft source clips` per Flick guidance).
   - `Codec / Format`: `MP4 H.264` (default compatible) · `MP4 H.265` · `ProRes 422 (master .mov)`.
   - `Aspect ratio`: read-only display of timeline's ratio (`2.39:1`) with link `Change in Video Editor` (so framing review happens in editor, matching Flick's rule).
   - `Audio loudness`: `Web / YouTube (-14 LUFS)` (default), `Dialogue / Streaming (-16 LUFS)`, `Broadcast (-24 LKFS)`, `Off`.
   - `Captions`: `None` | `Sidecar .srt` | `Sidecar .vtt` | `Burn into picture`.
   - `Include watermark` switch: disabled & ON on free hosted tier (explained inline `Included on Free plan`); toggleable on paid/self-hosted tiers.
   - `Workprint extras` fold-out (optional film-crew cuts!): `Burn shot numbers & timecode bottom-left` (`SC 142 SH 03 · 00:01:12:04`), `Show storyboard slates for unshot panels`, `Include prompts & seed in metadata`. Real production feature — directors share workprints with shot burn-ins to crew every day!
   - Shows **Estimated render time** (from timeline duration & resolution & worker speed benchmark) and GPU/CPU cost if hosted. Click **Export** → `Exporting…` progress view:
     - Progress bar + current segment (`Rendering segment 14 of 80 (shot 512 of 2,400)…`), audio mixing stage, loudness normalization pass, verifying output (`ffprobe` check), upload stage. Can close dialog — export continues on server and browser gets notification + email/in-app bell when ready; `Recent exports` list inside dialog shows status of prior exports and `Download again` buttons.
     - On completion: browser starts download automatically (server returns direct pre-signed URL with `response-content-disposition` attachment filename `The_Last_Ferry_v3_1080p.mp4`) and dialog shows `Downloaded` + `Download again` (if timeline unchanged since this export — if user edited timeline, shows `"Timeline changed since last export — Export new version"` button).
   - **Cache hit:** if exact same timeline state + settings already exported, `Export` skips straight to `Download` immediately (dialog flashes `Reusing unchanged render` badge).
   - **Next-step links below progress** (Flick's pattern): `Publish to Screening Room` (opens publish form: title, description, poster frame picker, visibility `Public` / `Unlisted link` / `Private studio only`, optional `Include behind-the-scenes page` toggle showing Storyboard/Canvas workflow to viewers — Flick TV style!), and **`Continue in another editor`** (opens External Editor dialog).
4. **`Continue in another editor` dialog:**
   - Buttons for formats: `DaVinci Resolve (.otio / .fcpxml)` · `Premiere Pro (.xml / .fcpxml / .otio)` · `Final Cut Pro (.fcpxml)` · `Universal (.edl CMX3600)` — format defaults pre-selected per button with radio confirmation.
   - Toggle `Include source originals` (`Full-res media files (large)` vs `Proxies only` vs `Manifest only — download from S3 links`) and checkbox `Include dialogue stems` (pre-separated clean dialogue, music, SFX WAV stems aligned from timeline — preps a real sound mix in Pro Tools/Resolve Fairlight!). Toggle `Include prompts & seed CSV`.
   - Click `Prepare package` → background job bundles media + timeline XML/OTIO + `.srt` captions + `shot_manifest.csv` into one `.zip` in S3 → download link with brief instructions shown in modal (`In DaVinci Resolve: File → Import Timeline → select the .fcpxml or .otio file inside the unzipped folder. All media files are in ./media/.`). Keyframes baked as sampled linear keys at dense intervals (Flick's approach for external editor curves — bake e.g. every 4 frames where curvature > epsilon so curves match visually in Premiere/Final Cut/Resolve).

---

### Workflow 16 — Team Collaboration, Roles, and Budget Control

1. **Team & Workspace management** (Avatar → `Team & workspaces`):
   - Left list shows `Personal workspace` and team workspaces user belongs to. Owner sees `Invite member` (email + role — `Member` default, `Admin`/`Owner` transfer separately), pending invites table (`Resend`, `Revoke`), members table with per-member **credit/USD spend this month and total** (`Flick's member usage attribution`) and role badges.
   - Rename workspace; move project between teams via project card `⋯` → `Move to team` → lands as **Private** in destination team (matching Flick), with hint toast `"Moved to Acme Films. Use Share on the project to share it with the team."`
2. **Sharing a project:**
   - Top-right **Share** button inside project opens Share modal:
     - Team visibility radio: `Private (only me)` vs `Shared with workspace` (subtext: `Private projects stay hidden even from workspace owner`).
     - Invite guests by email or `Copy review link` (choose permission: `Can view cut & boards` / `Can comment` / `Can edit canvas & shots` — default `Can comment`; optional expiry date `7 days`, `30 days`, `Never`; `Revoke link` button).
     - Spend permission checkbox for guest editors: `Allow this guest to run paid generations using workspace budget` — default **unchecked** so an outside client never accidentally burns studio GPU budget!
     - `Story editing policy` selector (for workspace projects): `Storybuilders & Directors can edit` (default) or `Only owner and Storybuilders` (or strict `Owner only` matching Flick's default restriction if user prefers).
   - Real-time presence: other open users' avatars appear in top bar with colored rings. Inside a Scene Canvas, other users currently on **this** scene's canvas show colored cursors with name pills when moving mouse (and subtle colored outline on nodes they currently have selected — helps Storybuilder and Director co-edit one scene without stepping on each other). Two people on different scenes never see each other's cursors — prevents visual chaos.
3. **Producer Approval Gate for budgets (optional studio policy):**
   - Project Settings → Budget rules: `Require Producer approval for batches above $[25]` (in addition to agent approval mode). Even in Autopilot, batches above threshold enter `awaiting_producer` and notify workspace Owners in bell/approvals page — Director sees card in chat `"Waiting for Producer approval ($42.00 batch — Film Act II batch 4)"`, Producer gets approval card with exact spend breakdown by model/endpoint, can click Approve (runs) or Reply with note (`Ask agent to switch these 40 wide shots to draft pool — saves $28` — one click `Ask Director agent to revise` sends note back into agent chat!). Lets a studio scale to 10,000s of shots without runaway GPU bills.

---

### Workflow 17 — Connecting External AI Apps via MCP (Claude, ChatGPT, Cursor, Codex)

1. Click Avatar → **Connect an AI app**. Modal lists Claude (`Connect` one-click deep link or manual instructions), ChatGPT (`Copy connector URL` + `Open ChatGPT`), Cursor (`Install` deep link / config snippet), Claude Code & Codex (terminal command snippets with our domain filled in, e.g. `claude mcp add --transport http flicklong https://your-host/mcp`).
2. Clicking `Connect` opens our `/oauth/authorize` consent page: shows signed-in account, requested scopes (`Read projects & scripts`, `Write Story & boards`, `Generate media`, `Download originals`), `Allow` / `Cancel`. Allow redirects with code → external app receives OAuth token bound to that user. (In local self-hosted mode with `AUTH_MODE=local_single_user`, consent page auto-shows local profile and issues token on Allow — one click.)
   - Or user clicks `Create API token` manually → names token (`My Claude Desktop`) → gets scoped token shown once (`Copy` button) for custom MCP client headers. Token rows in `Settings → Connected apps` show `Last used`, scope, `Disconnect` (revokes immediately — active MCP sessions rejected within seconds).
3. **What external app can do:**
   - Example user prompts to try (shown in Connect modal with `Copy` buttons):
     - `"List my FLICKLONG projects and summarize Act II of The Last Ferry."`
     - `"Read Scene 142's script, plan 8 shots with a noir lens kit, and stage the frame prompts on Scene 142's board — do not run them yet."`
     - `"Create a new scene under Act II called EXT. HARBOR WALL - DAWN with a 6-shot storyboard of frames and run them on my RunPod image pool."`
     - `"Find scenes where Ada's voice lines haven't been recorded yet and list them."`
   - When external app generates onto a board: placeholder `shot_card` and `gen_frame` nodes appear **in story order on that Scene's separate Scene Canvas**, wired to character/environment references via `canvas_edges` (lines drawn on board as normal — Flick's exact behavior). If user has that Scene Canvas open in browser, nodes appear within a second via WebSocket and fill in live as RunPod jobs complete. If canvas is closed, next open loads finished results cleanly from DB.
   - Rate limits enforced per token: `30 generation requests/min`, `3 video jobs at once` (configurable in Settings for self-hosted), daily generation caps per workspace budget rules. Errors return clean structured MCP `isError` responses telling external app *why* (`"approval required by project budget rule"` or `"model max_identity_refs is 3, provided 6"`).
   - `Disconnect` in Settings → Connected apps immediately invalidates token & closes any active SSE/stream sessions for that token.

---

### Workflow 18 — Repairing Drift, Re-Styling Shots & Recovering Stuck Jobs (Long-Form Survival Tools)

Long films will hit drift and infrastructure hiccups. These are the built-in escape hatches:

1. **Character or background drifted in a shot:**
   - Select take → `Takes` tab → QA badge (`Identity 0.48 ⚠`) and `Provenance` list (see exact character `sheet_rev` and refs used). Button **Compare to sheet** opens side-by-side/onion-skin alignment overlay with canonical face close-up — toggle onion-skin slider `0–100%` to see brow/eye/jaw drift immediately.
   - Click **Re-stage with canonical refs**: stages a fresh `gen_frame` node pre-wired to current canonical character sheet (`identity`), canonical costume for scene, clean plate (`environment`), and same `composition` sketch/ref, with original seed offered (`Keep seed` toggle on/off — for fixing face while keeping composition, default `Keep seed = on` + prompt strengthened with identity block + optional character LoRA enabled at suggested weight). Never overwrites original take — new candidate appears alongside old ones.
2. **Batch re-style a whole act or character without losing approved work:**
   - Filter Storyboard by `Act II` + `Character: Ferryman` + `Style preset: Old Noir v1` (shots generated before style v2 upgrade carry `style_preset_version` in provenance so filter `"Outdated style version"` finds them precisely!).
   - Select rows → right-click **`Re-stage with current style (creates new candidates)`** → creates new staged `gen_frame` nodes linked to old takes by `lineage` edges, reusing old sketches/start compositions if desired (checkbox `Lock composition to current In-use frame` — uses low-denoise reference/inpaint so new style keeps approved framing!). Runs after approval; new takes arrive as candidates — old `In use` takes remain selected until director explicitly clicks `Switch In-use to new batch` (or filters take compare view to pick best batch).
3. **RunPod queue stuck or GPU out of capacity:**
   - Generation node shows status `Queued on RunPod` for >60s with amber info icon. Click icon opens diagnostics tooltip: `Endpoint: image_hero (us-ks-2) · Jobs ahead in queue: 18 · Active workers: 0 · Initializing: 2` (fetched from RunPod `/health`).
   - Buttons: `Keep waiting` · `Switch pool / model` (opens Model dropdown of compatible alternate endpoints e.g. `image_hero` → external `GPT-Image` or alternate RunPod endpoint ID `image_hero_backup` in another datacenter — re-quotes cost live before dispatching — only staged/queued-not-yet-running jobs can switch instantly without cancelling; if already `IN_PROGRESS` on a worker, offers `Cancel & resubmit on alternate pool` with confirmation and credit hold re-settlement).
   - Admin `Production Dashboard → Pools` tab shows all configured pools' queue depth, worker states, cold-start delay averages and recent error breakdown (`OOM: 2`, `Timeout: 0`, `Model missing: 1` — clicking `Model missing: 1` shows exact checkpoint filename expected on network volume and which `models.lock.json` entry to download).

---

## 4. Layout Templates, Shortcuts, and Worked Example

### 4.1 Starter Scene Canvas template (default positions, in world units)

When a new Scene is created, its 1:1 Scene Canvas initializes with this clean deterministic layout (units = world px, origin `(0, 0)`):

```text
(-120, -720)  ┌──────────────────────────────────────────────────────────────────────┐
              │ SECTION: "Scene References" (LOCKED by default)   w=2000, h=340      │
              │  character_card(s) x=-80,64... (each 260x280, pitch 300)              │
              │  location_card (clean plate, 320x280)  | prop_card(s) | style card    │
              └──────────────────────────────────────────────────────────────────────┘
(-120, -320)  ┌────────────────────────────┐   ┌────────────────────────────────────┐
              │ Scene Brief (script_block) │   │ blocking_plan (lighting/blocking)  │
              │ w=420, h=480               │   │ w=560, h=400                       │
              │ heading, synopsis,         │   │ floor plan + cast + axis line       │
              │ continuity entry/exit      │   │ (position can be collapsed)        │
              └────────────────────────────┘   └────────────────────────────────────┘
(480, -320)   Shots working area begins (grid origin x=480, y=-320; pitch dx=400, dy=340)
              ┌─ shot_card #1 (360x260) ─┐   ┌─ shot_card #2 ─┐   ┌─ shot_card #3 ─┐
              │ [panel] size/lens/status │   │ ...            │   │ ...            │
              └──────────────────────────┘   └────────────────┘   └────────────────┘
              (Below each row or in linked sub-grid: staged gen_frame / gen_video nodes
               when "Auto-place staged gen nodes" setting enabled — default places gen nodes
               in a section "Generation drafts" to the right at x = 480 + cols*400 so shot
               cards stay in a clean storyboard strip! Per-canvas toggle `Show gen nodes inline`.)
(-120, 320)   ┌─ Soundscape strip section (Ambience | SFX cues | Dialogue audio row) ──────┐
              │ w=1800, h=220                                                       │
              └─────────────────────────────────────────────────────────────────────┘
```

- Canvas remembers pan/zoom per user per scene (`user_canvas_views` last `(center_x, center_y, zoom)`), opening back to the shot you were last looking at (or shot #1 for first visit).
- Section colors: References neutral slate, Shots neutral dark with status border accents, Audio deep violet accent, Continuity/warnings amber accent.

### 4.2 Keyboard shortcut reference (scope-scoped — no ambiguity)

Shortcuts below apply only when their listed **context** is focused (typing into any text input disables single-letter shortcuts; `Cmd/Ctrl` combos work everywhere unless noted).

**Global (inside project)**
| Key | Action |
|---|---|
| `Cmd/Ctrl+K` | Global command palette & entity search (jump to scene by number/heading, character, location, shot text, run commands like "Tidy scene", "Export") |
| `Cmd/Ctrl+J` | Ask agent about current selection (opens/focuses chat with context chips) |
| `Cmd/Ctrl+Z` / `Cmd/Ctrl+Shift+Z` | Undo / Redo (per-user command stack; label shown in Edit menu/toast e.g. `Undo move 3 nodes` / `Undo agent shot plan`) |
| `Cmd/Ctrl+S` | Save now (when manual save state pending; edits normally autosave) |
| `Esc` | Close modal / exit Focus mode / clear lasso selection / close floating panel |
| `Alt+←` / `Alt+→` | Previous / Next scene in current filtered order |
| `[` / `]` (outside text inputs) | Previous / Next shot (or Scene on Act Board) in filtered order |

**Story / Script editor**
| Key | Action |
|---|---|
| `Enter` | Next line with predicted type (scene→action, character→dialogue, dialogue→action, parenthetical→dialogue) |
| `Tab` / `Shift+Tab` | Next / previous line type on current line (also navigates cells inside Tables) |
| `Cmd/Ctrl+B`, `I` | Bold / italic on prose blocks |
| `# `, `## `, `### `, `- `, `1. ` at line start | Markdown block shortcuts (headings, lists) |
| `/` at start of empty block | Block menu (Script, Table, Divider, Project memory, Heading, Image strip…) |
| `Cmd/Ctrl+Shift+V` | Paste plain text without formatting |
| `Cmd/Ctrl+Z` after paste | Undo whole paste as one step |
| `Esc` | Exit Focus mode |

**Scene Canvas**
| Key | Action |
|---|---|
| `V` | Select tool |
| `H` or hold `Space` + drag | Hand / pan tool (Space+drag works from any tool) |
| `T` | Place Text note |
| `D` | Sketch tool (draw new sketch node on drag; or draw inside selected sketch) |
| `S` | Add Section (drag rectangle to create frame; selected nodes wrapped when clicking `Create section` or via `Cmd/Ctrl+G` style shortcut — Section tool `S` draws new section like Flick) |
| `L` | Lasso selection mode |
| `F` | Zoom to fit selection (or current scene if nothing selected) |
| `Shift+F` | Fit whole Scene Canvas (`Fit all` — also key `0`) |
| `1` | Zoom to 100% |
| `=` / `-` | Zoom in / out |
| `Cmd/Ctrl+D` | Duplicate selected nodes (placed offset +32, +32) |
| `Cmd/Ctrl+C` / `V` | Copy / paste nodes & internal edges |
| `Alt+C` / `Alt+V` | Copy shot camera+lighting setup / Paste onto selected shots |
| `Delete` / `Backspace` | Remove selected nodes from canvas (non-destructive: removes canvas node, never deletes underlying media asset from library; removing a shot_card asks `Also delete shot from storyboard? [Keep shot, remove card only] [Delete shot (undoable)]` — always explicit, even in Autopilot!) |
| `O` (hold while inspecting image) | Onion-skin overlay reference image at 50% |

**Storyboard Table**
| Key | Action |
|---|---|
| `↑` / `↓` (`j` / `k` outside edit) | Move active row selection up/down |
| `Enter` | Edit active cell / open row Shot Details when on Picture cell |
| `Shift+1` … `Shift+4` | Set Status to To do / In progress / Needs review / Done on selected rows |
| `Cmd/Ctrl+A` (table focused) | Select all currently filtered rows (banner offers `Select all N matching across pages`) |
| `Shift+click` row `#` | Range select rows |

**Audio Teleprompter / Recorder**
| Key | Action |
|---|---|
| `R` | Start / stop recording take on current line |
| `Space` (not holding to record) | Play / stop selected take |
| `←` / `→` | Previous / next dialogue line |
| `1`–`9` | Audition 1st–9th recent take on current line |
| `Cmd/Ctrl+Enter` | Mark current take as `In use` for line and advance |

**Video Editor / Timeline (when timeline focused and not typing text)**
| Key | Action |
|---|---|
| `Space` / `K` | Play / pause |
| `J` / `L` | Shuttle reverse / forward (press `J` or `L` repeatedly to cycle 1x → 2x → 4x speed; `K` stops) |
| `Home` | Playhead to start of timeline |
| `←` / `→` | Step 1 frame left/right (`Shift` = 5 frames) |
| `↑` / `↓` | Jump to previous / next cut on active track |
| `I` / `O` | Set loop In / Out point at playhead |
| `V` | Select tool |
| `C` | Razor (blade) tool — click clips to slice at click point |
| `S` | Split selected clips at playhead (or all unlocked clips under playhead if none selected) |
| `Q` / `W` | Delete everything left / right of playhead on targeted tracks (ripple if Magnet on for Main track) |
| `N` (hold `Alt` to invert temporarily) | Toggle snapping |
| `T` | Add text/title clip at playhead |
| `Delete` | Delete selected clips (respects Magnet ripple on Main track) |
| `◆` shortcuts: `Alt+←` / `Alt+→` (inspector focused) | Jump to previous / next keyframe on selected property |

**Chat**
| Key | Action |
|---|---|
| `Enter` | Send message (when setting `Send with Enter` on — default `Enter` sends, `Shift+Enter` newline; configurable in Personalize) |
| `@` | Mention picker (scenes, shots, characters, locations, sections, assets, Agent memory) |
| `/` at message start | Quick prompt shortcuts / slash persona switch (`/story`, `/dp`, `/acting`, `/editor`) |

**3D Stage**
| Key | Action |
|---|---|
| `W A S D` | Move / fly through scene (all modes; Unreal mode requires holding right mouse to fly) |
| `Q` / `E` | Fly down / up |
| `Shift` (hold with WASD) | Fly faster |
| `Z` `X` `C` (Default mode) / `W` `E` `R` (Unreal mode) | Move / Rotate / Scale gizmo tools |
| `Cmd/Ctrl+Z` | Undo stage edit |
| `Cmd/Ctrl+D` / `Cmd/Ctrl+C` / `Cmd/Ctrl+V` | Duplicate / Copy / Paste selected component |
| `Cmd/Ctrl+G` | Group selected components |
| `Delete` | Remove selected stage components (in stage session — `Send to canvas` creates board items only when requested) |

### 4.3 Worked mini-example (shared reference fixture for tests and onboarding)

This exact scenario can be used by coding agents as a seeded demo fixture and end-to-end test story (`fixtures/stopped_watch/`):

**Project:** *The Last Ferry* — Film, 2.39:1, 24 fps, Visual style `1970s Neon-Free Noir` (35mm grain, sodium tungsten 2900K practicals + cool 5600K moonlight, muted teal/ochre palette), Lens kit `Vintage Cooke S4` (defaults `35mm` master, `50mm` medium, `85mm` close-up).

- **World:** Rain-drenched coastal city, 1960s alternate history; one rule: the brass watch stops mechanical clocks within 3 meters, never living minds. Character `Ada Voss` (canonical ref `sheet_rev=2`: chestnut bob, scar left brow, olive trench coat, `pronunciation_hint = "AY-dah"`). Character `Old Ferryman` (`gray beard, oilskin hat, left hand two fingers missing` — prompt detail used for prop continuity on hands). Location `Platform 9` with master wide + clean plate (`master_clean`) + 8 compass plates at night/rain (`compass_nw` etc.) + 2D floor plan.
- **Act I — The Platform:**
  - Scene 141: `EXT. PLATFORM 9 - NIGHT` (rain, fog). Ada arrives from ferry. Exit state: coat rain-soaked, holds leather satchel, watch still in ferryman's pocket.
  - Scene 142: `INT. PLATFORM 9 TICKET HALL - NIGHT` (continuous 2 minutes later — exit state of 141 feeds entry state of 142: wet coat matches!).
    - Script lines (12 lines): Action (establishes Ada shaking rain off hat), Character `FERRYMAN` + Dialogue `"Ticket's no good after midnight."`, Character `ADA` + Parenthetical `(eyes on his pocket watch chain)` + Dialogue `"Then you'll want what's inside it."`, Action (Ferryman opens brass watch — hands run backward), Character `FERRYMAN` + Dialogue `"It stopped at the exact minute she left."`, etc.
    - Storybuilder plans 10 shots in Scene 142:
      - `SH01` Extreme Wide · EyeLevel · 28mm · Static · 4.0s — establishes ticket hall geography & wet coats (prompt compiled from clean plate compass azimuth `315°` → uses `compass_nw` clean plate edge!).
      - `SH02` Medium Two-Shot · EyeLevel · 35mm · Slow Push In · 5.0s — two-shot on bench counter, axis A.
      - `SH03` Over-Shoulder (on Ferryman, Ada in focus foreground back) · 50mm · Slow Push In · 4.5s — links Dialogue `"Then you'll want what's inside it."` (recorded by user in Teleprompter Studio or generated via cloned voice).
      - `SH04` Insert Extreme Close-Up · Low angle on hands · 85mm · Static · 4.0s — pocket watch opens, hands run backward (uses hero prop `brass_watch` sheet as `identity` edge, costume sleeve continuity `wet olive wool` text).
      - `SH05` Close-Up · Low · 85mm · Static · 5.0s — Ada's face reaction: restrained dread (`acting_json.micro_expression = "pupils widen slightly, nostrils flare once"`, `subtext = "she has seen this watch before"`).
      - `SH06` OTS reverse on Ferryman · 50mm · Static · 5.0s — dialogue `"It stopped at the exact minute she left."` (lip-sync pass wired with TTS/recorded audio).
      - `SH07` Insert Cutaway · High angle · 35mm · Pan Right slow · 3.0s — hall clock hands twitch backward in sympathy (world rule visualized!).
      - `SH08` Medium Close Ada · EyeLevel · 50mm · Handheld subtle · 4.0s — she grabs watch back.
      - `SH09` Overhead Top-Down · 28mm · Crane Pull Out · 6.0s — overhead plan shot on floor plan (camera position in `blocking_plan` top of set → axis neutral `on_line`).
      - `SH10` Wide Pull Back · 35mm · Pull Out slow · 5.0s — camera pulls back down hall, ferry bell rings in SFX lane, scene-out.
    - Takes generated on RunPod pools; background consistency held via compass clean plate references / clean-plate inpaint; `SH03` and `SH05` use Ada's canonical turnaround `identity` edge + LoRA v1.
    - `Auto edit scene` builds 47.0s scene animatic with recorded Ada audio take on `SH03`, TTS Ferryman voice on `SH06`, rain ambience loop and watch-tick foley cues, music bed auto-ducked `-12 dB` under dialogue lines. Director trims `SH09` from 6.0s to 4.0s and sets J-cut on `SH08` audio (ferry bell starts 0.8s before cut to `SH10`).
    - Export produces `The_Last_Ferry_Scene142_1080p.mp4` (verified by `ffprobe` duration ≈ sum of trimmed clip lengths within one frame) and `.fcpxml` handoff package. Every take keeps full provenance so 3 months later a producer asks `"What prompt made the watch insert?"` and one click on `SH04` shows exact prompt, seed, workflow JSON and reference images.

End of `user-workflow.md`.

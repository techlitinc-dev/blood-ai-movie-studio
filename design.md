# FLICKLONG — Long-Form AI Film Studio
## System & Architecture Design

- **Status:** Build specification for AI coding agents
- **Target platform:** Web application backed by a native **Blood** server (`v0.0.25`), PostgreSQL/SQLite via Blood `sql`, S3-compatible object storage, **ComfyUI on RunPod Serverless**, and external generation/LLM/voice APIs.
- **Companion documents:**
  - [`user-workflow.md`](./user-workflow.md) — personas, screen layouts, and step-by-step user journeys.
  - [`specifications.md`](./specifications.md) — exact schemas, REST/WS contracts, ComfyUI template slot specs, Blood coding rules, acceptance tests, and agent work packages.

---

## 1. Research: What flick.art Does and How We Adapt It

### 1.1 Flick.art feature inventory (researched from official site, docs, and blog)

Flick (YC F25) describes itself as *"AI filmmaking on an infinite canvas"* — a node-based workspace combining an AI chat agent, script/story editor, storyboard, reference tools, a 3D stage, and a timeline editor.

| Flick area | What Flick actually does (from official docs) | Source |
|---|---|---|
| **Infinite Canvas** | Open node-based board: scripts, scenes, characters, images, video, audio, text notes as nodes; connect nodes with lines to feed references into generations; non-linear organization. Lines display mode (`All`, `Selected`, `Off`) in Canvas settings. | [flick.art](https://flick.art/), [Sections & folders](https://flick.art/docs/sections-and-folders) |
| **Sections & Folders** | **Sections** are canvas frames that group nodes (move together, lock membership/layout, collapse/expand; generations landing inside a section become members). **Folders** organize media files in the Assets browser (list/gallery, Favorites/Archived/Saved filters) without changing canvas position. Named sections are addressable by the agent via `@`. | [Sections & folders](https://flick.art/docs/sections-and-folders) |
| **Story** | Document with Markdown-style blocks (`/`, H1–H3, lists, divider, Table, **Script**, **Project memory**). Outline strip on left (jump/reorder headings & scenes). Script box line types: **Scene, Action, Character, Dialogue, Shot, Parenthetical, Transition, Act**; `Enter` predicts next type, `Tab`/`Shift+Tab` cycles type, `INT.`/`EXT.` starts a scene. Import `.fountain`, `.txt`, `.fdx` (Final Draft), `.pdf`, `.docx`, Markdown; export PDF/Markdown. Project memory card (~16,000 chars read limit) read by the agent every turn. Inline agent revisions shown as struck-through deletions + green insertions, one reply = one undo step, Revert preserves lines edited since. Story tab is owner-only in Flick. | [Script view basics](https://flick.art/docs/script-view-basics) |
| **Storyboard** | Script switch (`Script` / `Storyboard`) inside Story. Shots grouped by scene, shown as **Table** or **Gallery**. Columns: **Picture, Description, Shot size, Camera, Lighting, Dialogue, Sound, Length, Status**. Status values: **To do, In progress, Needs review, Done**. Row menu: Open, Insert above/below, Move to scene, Delete; drag row number to reorder/move. `Add shot`, `Plan shots for this scene`, `Make storyboard`. Characters, Locations, Props bars above table. **Takes:** every image/video attached to a shot is a take; `Use this take` marks one **In use** (else newest finished is shown). Media node menu can `Add to storyboard` (attach existing canvas media to a scene/shot). | [Storyboard](https://flick.art/docs/storyboard) |
| **AI Director / Chat Agent** | Chat with tabs (parallel chats keep running in background; status spinners/approval dot/unread dot), History search, rename/close. `@` mentions nodes, named sections, characters, assets, memory; paperclip file attach; mic voice input. Sees **selected nodes** (thumbnails shown above input). Capabilities: generate images/edits/video/voices/music/GIFs, extend/upscale video, write Story & plan Storyboard shots, create/name sections & boards, search Flickpedia, edit staged (not-yet-run) generation nodes (`Edit action`), edit timeline (add/move/trim/speed/volume/fades/transitions/captions/detach audio), navigate. Approval modes: **Autopilot** (never asks to generate, still asks before deleting), **Auto** (default — asks before video), **Manual** (asks before anything that costs credits). Approval card shows cost, model dropdown (cost updates live), prompt edit (when no references mentioned), per-run checkboxes to exclude runs, `Skip` declines all. | [Talking to the agent](https://flick.art/docs/talking-to-the-agent) |
| **Agent memory** | Two tiers: project memory (cards in Story) and user-level memory (`Agent memory for all projects`), plus per-chat `Personalize` preferences. Always loaded. | [Talking to the agent](https://flick.art/docs/talking-to-the-agent), [Agent memory](https://flick.art/docs/agent-memory) |
| **Character Reference & consistency** | Generates a **three-view turnaround sheet** (front/side/three-quarter, plus optional full-body and expression sheets) on a plain background; store in a named **locked section**. Character Reference panel attaches up to **5 Character images** and up to **5 Reference Scene images**. Prompt says *preserve identity* and describes only the change (scene, pose, light). Best practices: one stable reference across shots, consistent model within a scene, describe light so character isn't "pasted in". | [Character Reference](https://flick.art/docs/character-reference) |
| **Omni Reference (video)** | Video from multiple typed references with explicit jobs: **Start frame** (exact first frame), **End frame** (where supported), **Reference image** (character identity/appearance), **Reference video** (camera movement/blocking from 3D Stage, Blender, or footage), **Audio** (speech & lip sync). Models: Gemini, Seedance, Wan, MiniMax, MiniMax H3 Max, Kling families — each family exposes a subset of inputs; panel enforces per-model limits. Prompt must mention references by name (`@Image1`, `@Video1`) with roles. | [Omni Reference](https://flick.art/docs/omni-reference) |
| **Storyboard to Video** | Two routes: (1) whole board sheet as reference to a long multi-shot video model (prompt explicitly says reference *is not* literal first frame), or (2) **one panel per shot** → finished frame (`Composition 100% exactly matches the provided storyboard sketch`) → image-to-video clip. Lock phrasing: `Camera position 100% unchanged`, `Character scale 100% unchanged`, name scale of characters explicitly, one camera move + speed at start of video prompt. | [Storyboard to video](https://flick.art/tools/storyboard-to-video) |
| **Camera Control (Change Angle)** | Sliders for **Rotation** (around subject), **Tilt**, **Forward** (closer/farther) with a camera sphere preview. Generates a new angle of an existing image for coverage/reverse shots. Small angle changes preserve identity better; no separate character-ref input on that node. | [Camera Control](https://flick.art/docs/camera-control) |
| **Visual Styles & Flickpedia** | Project-level style (`Explore Styles` categories: Cinematic, Cartoon, Anime, Drawing, Illustration, Painting, 3D) guides new images; changing it does not restyle existing images (`Change Style` in Edit Image does that). `Save as Style` from your own frame. Flickpedia: curated visual styles, **1M+ classical film scenes** searchable for reference, 3D scenes, SFX, music. Flick TV for published films with behind-the-scenes workflows. | [Visual Styles](https://flick.art/docs/visual-styles), [Welcome](https://flick.art/docs/welcome) |
| **3D Stage** | Walkable 3D set: `+` components (Figure box-stand-in vs Human rigged mannequin, Camera, Target, Spotlight, shapes, library). Two nav modes (Default vs Unreal/Unity WASD), 3D view and **2D top-down plan view** showing camera view cone, height, lens, and `Keep on someone` aim target. **Light** dial sets time of day (`Day`, `Golden`, `Dusk`, `Night`) and sun direction. Per-camera and per-character timeline tracks with actions/paths. `Record` renders camera take → canvas as reference video (or screenshot → start frame); can film camera from a phone; `Convert to 3D scene` from a 2D image and Blender-to-AI-clip route. | [3D Stage basics](https://flick.art/docs/3D-stage-basic), [3D Stage docs](https://flick.art/docs/3D-stage-canvas) |
| **Models & generation** | Per-action model pickers (Image, Video, Audio), `Auto` router model for cheap initial tests, Draft/Flash variants for cheap iteration then finish at 1080p, credit ranges in dropdown, exact cost on Run button, per-model limits on duration/resolution/audio/refs/native audio. | [Choosing a model](https://flick.art/docs/choosing-a-model), [Tools](https://flick.art/tools) |
| **Audio & voices** | Import audio, record microphone, Text to Voice speaker library (`Explore`/`My voices`/`Saved`), Create or Clone Voice (upload, select from canvas, or record; ≥10s speech, 30–60s better; rights confirmation checkbox; or describe a voice from text), voice slots per plan, voice consistency per character, character dialogue & emotion guides, sound effects, music, `Split into stems` (dialogue/music/SFX separation), extend/detach audio, control video sound. | [Create or clone voice](https://flick.art/docs/create-or-clone-voice), [docs index](https://flick.art/docs/text-to-voice) |
| **Video Editor & Keyframes** | Two entry modes: full **Video Editor** tab (Assets / preview / Properties) or floating **Player + timeline strip** on canvas. Tabs in left panel: `ASSETS, EFFECTS, TRANSITIONS, MOTIONS, SFX, MUSIC`. Tracks: Main (magnet closes gaps), Music, text tracks. Tools: Select `V`, Razor `C`, Delete left `Q` / right `W` of playhead, Split `S`, snapping `N`, Auto edit, captions, aspect ratio. Properties tabs: `PROPERTIES, COLOR, EFFECTS`. **Keyframes** on Position, Scale, Rotation, Opacity, Crop, Volume with bezier curve editor, red diamond indicator, and **source-footage anchoring** (keys stay on footage frames across trim/split/speed/reverse). | [Timeline basics](https://flick.art/docs/timeline-basics), [Keyframes](https://flick.art/docs/keyframes) |
| **Export & external editors** | Export MP4 at **720p / 1080p / 4K** matching timeline aspect ratio; watermark enforced on Free/Casual; caches unchanged exports for instant re-download. `Continue in another editor` (Premiere Pro, Final Cut Pro, DaVinci Resolve) — external XML/EDL style handoff; publish to Flick TV. | [Export your film](https://flick.art/docs/export-your-film), [Export to another editor](https://flick.art/docs/export-to-another-editor) |
| **Workspaces, sharing, credits** | Personal workspace + team workspaces. Roles: **Owner** (billing, members, delete), **Member**, **Guest** (link/email access to one project only). Projects are **Private** (creator-only, even hidden from team owner) or **Shared**. One team credit pool, spend attributed per member. | [Workspaces](https://flick.art/docs/workspaces) |
| **Connect AI apps (MCP)** | Remote MCP endpoint (`https://flick.art/mcp`) with OAuth so Claude, ChatGPT, Cursor, Claude Code, Codex can read projects/story/boards/shots (with previews, frames, timed transcripts), generate images/video/voices/music onto boards in story order as placeholders that fill in live, edit Story, organize boards, download originals. Rate limits (e.g. 30 gen/min, 3 concurrent videos). Deletion, timeline, and 3D Stage not exposed over MCP. | [Connect AI apps](https://flick.art/docs/connect-ai-apps) |

Sources consulted also include: [AI Director](https://flick.art/blog/ai-director), [AI Storyboard tools](https://flick.art/tools/ai-storyboard-generator), [RunPod worker-comfyui](https://github.com/runpod-workers/worker-comfyui), and RunPod serverless documentation.

### 1.2 Where we intentionally differ from Flick (the user's requirements)

1. **Feature films and series scale, not short films.** Designed for **hundreds of acts** (target ≥ 200 acts), **tens of thousands of scenes** (target ≥ 50,000 scenes/project), **hundreds of thousands to a million shots** (target ≥ 1,000,000 shots/project, with individual films comfortably holding 10,000–50,000+ shots), and **hundreds of cast members** (≥ 500 characters).
2. **A separate canvas for every scene — filtered by acts.** Flick puts scene sections inside shared boards. Here:
   - Every **Scene** owns **one dedicated infinite Scene Canvas** (1:1, `scene_id` is the primary partition key).
   - Every **Act** has an **Act Board** showing its scene cards (virtualized — never materializes 50,000 raw nodes in one DOM/GL draw).
   - A project has a **Master Story Map** (acts, world geography, major threads).
   - Top-level **Act filter**, sequence filter, status filter, character/location filter, and story-order scrubber switch views without losing spatial layout or selection context.
3. **First-class Storybuilder and multi-role film crew.** Unlike Flick's owner-only Story tab, roles include **Storybuilder** (can write Story/scripts/scenes/dialogue), **Director**, **DP/Visual Designer**, **Sound/Voice Director**, **Editor**, **Producer**, and **Guest**.
4. **Open generation backend on your own RunPod serverless pods + external APIs.** Flick is closed models billed in Flick credits. We support **ComfyUI workflows running on RunPod Serverless endpoints** (Flux/SDXL/Wan/IPAdapter/PuLID/ControlNet/LoRA/custom nodes/audio nodes you choose) **and** external APIs (OpenAI GPT-Image, Google Gemini/Nano Banana, BFL Flux, Seedance/Kling/Veo where configured, ElevenLabs etc.). Users bring RunPod + API keys or use a hosted credit pool.
5. **Deterministic provenance.** Every generated take records exact workflow JSON, node slot values, seed, checkpoint/LoRA versions, reference asset IDs and roles, prompt segments, and actual GPU execution time — so any frame in a 1,000,000-shot film can be reproduced or batch-repaired when a LoRA is upgraded.

---

## 2. Product Scope & Quantified Scale Targets

| Dimension | Design target per project | Notes |
|---|---|---|
| Acts | ≥ 200 acts | Ordered `(project_id, ordinal)`; Act Boards |
| Scenes | ≥ 50,000 scenes | Indexed `(project_id, act_id, ordinal)` |
| Shots | ≥ 1,000,000 shots (10k–250k typical per film) | Indexed `(scene_id, ordinal)` and `(project_id, status)` |
| Script lines | ≥ 5,000,000 lines | Typed screenplay lines; FTS indexed |
| Characters / Cast | ≥ 500 characters, ≥ 20 wardrobe variants each | Turnaround/expression/wardrobe reference sets |
| Locations / Props | ≥ 2,000 locations, ≥ 10,000 props | Clean plates, compass angles, time-of-day variants |
| Takes per shot | Unbounded; typically 4–40 | Separate image/frame takes, video takes, audio takes, sketch takes |
| Nodes per Scene Canvas | 50–2,000 active nodes | Canvas is per-scene so this stays bounded |
| Nodes on Act / Master views | Aggregated scene tiles (max ~500 rendered at once, virtualized) | SQL aggregation, not 50,000 client objects |
| Generation throughput | Up to 500 concurrent RunPod jobs across endpoints (configurable per endpoint & per project) | Server-side scheduler + rate limits, never browser-submitted |
| API latency (excluding external AI calls) | p95 < 50 ms for paginated reads; p95 < 100 ms for mutations | Keyset pagination, covering indexes, pre-signed URLs |
| Scene Canvas initial paint | < 1 s at 300 nodes on broadband | First viewport chunk only (~40–80 nodes) + lazy thumbnails |

---

## 3. High-Level System Architecture

```
                                 BROWSER CLIENT (Web)
  ┌───────────────────────────────────────────────────────────────────────────┐
  │ Story/Script editor │ Storyboard Table/Gallery │ Scene Canvas (infinite 2D) │
  │ Act Board / Map     │ World & Cast Bibles      │ 2D Blocking Plan / 3D Stage│
  │ Video Editor + NLE  │ Audio Teleprompter / Rec │ AI Director Chat + Approve │
  │ Thin TS/Canvas2D/WebGL/WebAudio host  <──calls──>  Blood API + WS/SSE        │
  │ (Optional shared pure Blood logic compiled to WASM: timeline/continuity)    │
  └───────────────────────────────────┬───────────────────────────────────────┘
                                      │ HTTPS + WSS (TLS terminated at proxy)
                          ┌───────────▼───────────┐
                          │ Caddy / Nginx /       │  <-- Blood TLS/crypto is pre-alpha;
                          │ Cloudflare            │      terminate public TLS here.
                          └───────────┬───────────┘
                                      │ plain HTTP on private loopback/VPC
        ┌─────────────────────────────▼──────────────────────────────┐
        │ BLOOD SERVER (native binary built with `blood build`)       │
        │  pkg/http: REST (`@derive(http.Api)`), WebSocket, SSE       │
        │  pkg/mcp + pkg/jsonrpc: `/mcp` endpoint for external AI apps │
        │  auth/rbac, rate limits, config (secrets redacted)          │
        │  ┌──────────────────────────────────────────────────────┐  │
        │  │ Core services (Blood `service` + `layer`, DI via       │  │
        │  │ `needs` / `provide`):                                │  │
        │  │  StoryService │ CanvasService │ ShotService │ BibleSvc │  │
        │  │  PromptCompiler │ ContinuityEngine │ AgentOrchestrator │  │
        │  │  JobScheduler │ TemplateEngine │ EditCompiler          │  │
        │  │  External ports: sql.Db, http.Client, BlobStore,       │  │
        │  │  ImageGen, VideoGen, VoiceGen, LlmClient, Stt, VisionQa │  │
        │  └──────────────────────────────────────────────────────┘  │
        │  Background workers (fork tasks / separate worker process):│
        │   Outbox dispatcher │ Job poller │ Asset ingest (thumbs)    │
        │   Render exporter (ffmpeg) │ Continuity auditor             │
        └───────┬─────────────────────┬────────────────────┬─────────┘
                │ sql.Db              │ http.Client        │ std.sys.Process
        ┌───────▼────────┐   ┌────────▼─────────┐   ┌──────▼──────────────┐
        │ PostgreSQL     │   │ S3 / Cloudflare  │   │ Render Worker host  │
        │ (sql.pg)       │   │ R2 / MinIO       │   │ (ffmpeg/ffprobe,    │
        │ prod / dev     │   │ Originals,       │   │  OTIO/XML export)   │
        │                │   │ proxies, thumbs, │   └─────────────────────┘
        │ SQLite via     │   │ waveforms,       │
        │ sql.sqlite for │   │ renders          │   ┌─────────────────────┐
        │ unit tests     │   └──────────────────┘   │ Redis (optional)    │
        └────────────────┘                          │ rate limit/cache/   │
                                                    │ WS pubsub fanout    │
                                                    └─────────────────────┘

        EXTERNAL COMPUTE (reached via http.Client by Blood workers)
  ┌──────────────────────────────────┐  ┌───────────────────────────────────┐
  │ RunPod Serverless (ComfyUI)      │  │ External APIs                     │
  │ Pool 1: Image base + LoRA/ref    │  │ Image: OpenAI GPT-Image, Google   │
  │ Pool 2: Character/location edit  │  │        Gemini (Nano Banana), BFL  │
  │ Pool 3: Sketch/pose/depth locked │  │        Flux, Seedream             │
  │ Pool 4: Video I2V / start+end    │  │ Video: Seedance, Kling, Veo, Wan  │
  │ Pool 5: Omni ref / lip-sync      │  │        (official APIs where used) │
  │ Pool 6: Audio TTS/clone/SFX/stem │  │ Voice: ElevenLabs, OpenAI TTS     │
  │ Pool 7: LoRA training (optional) │  │ LLM/VLM: OpenAI / Anthropic /     │
  │ Models on Network Volume (/run- │  │        Gemini / OpenAI-compat     │
  │ pod-volume) + S3 outputs         │  │        endpoints for agent/VLM    │
  └──────────────────────────────────┘  └───────────────────────────────────┘
```

### 3.1 Why this split for Blood

- **Blood is the source of truth and brain.** All domain rules, database access, prompt compilation, continuity checks, agent orchestration, RunPod job scheduling, and ffmpeg command planning run in native Blood. Blood's effect system (`needs` / `fails` / `provide`) is ideal for this: `ImageGen` can be `ImageGen.RunPodComfy` in production and an in-memory stub in tests without changing business logic.
- **Browser view layer is a thin TypeScript shell over Canvas2D/WebGL, Web Audio, and MediaRecorder.** Blood v0.0.25's `ui.web` is an early host adapter that mirrors `ui.App` frame snapshots through JS modules; it is not yet a turnkey WebGL infinite-canvas + NLE + 3D editor. Writing the high-frequency pointer/render surface (pan/zoom 2D canvas, lasso, WebGL thumbnails, 3D blocking viewport, NLE playhead, waveform scrubbing, mic capture) in TypeScript while **Blood owns every state mutation, API, job, and pure domain rule** is the fastest reliable path. Blood pure modules (`domain`, `prompt`, `continuity`, `editplan`) have zero host dependencies (`caps: []`) so they can also compile to WebAssembly later for offline validation.
- **Media bytes never flow through the Blood API process.** Browser uploads directly to S3/R2 using pre-signed multipart URLs; video playback and scrubbing use pre-signed CDN URLs with HTTP `Range` requests; RunPod workers write outputs directly to S3 (`s3_url` output mode) and Blood records metadata + builds thumbnails asynchronously.

---

## 4. Blood Workspace & Package Layout

Pinned toolchain: **Blood 0.0.25** (`toolchain: "0.0.25"` in `workspace.blood`). Use `blood pkg add ...` and paste the exact `Dep`, `Grant`, and `--allow-ffi`/`--allow-callback` lines it prints, then `blood pkg lock` and commit `package.lock`. First-party packages used (sources in Blood's release tag):

- `http` (server, `@derive(http.Api)` router/client, SSE, WebSocket, HTTP client with connection pooling/retry/redirect helpers)
- `sql` + `sql.pg` (production Postgres) + `sql.sqlite` (`bsqlite`, dev/unit tests via `provide { sql.sqlite.Memory }`)
- `image` (pure-Blood decode, Lanczos resample, JPEG/WebP/PNG thumbnail encode — zero FFI)
- `audio` (pure-Blood WAV decode/encode/resample, LUFS loudness, VAD, declick, FFT)
- `timeline` (exact integer nanosecond timebase: `Fps`, `frame_to_ns`, `ns_to_frame`, `EditClock`, `TimeRamp`, `ShotWindow`)
- `xml` (`.fdx` Final Draft XML and `.fcpxml` parsing), `md` (Markdown import/export), `pdf` (extract text from imported PDF scripts), `toml` / `yaml` / `config` (workflow manifests, `.env` config with secret redaction)
- `schedule` (retry backoff with jitter), `ratelimit` (endpoint/user quotas), `cache` (LRU/TTL), `log`, `metrics`, `otel` (tracing), `mcp` + `jsonrpc` (remote `/mcp` server core — sans-I/O session loop fits HTTP easily).

### 4.1 Suggested workspace tree

```text
flicklong/
  workspace.blood                 # Workspace { members, toolchain: "0.0.25", grants }
  package.blood                   # root runner package or deploy scripts
  server/                         # package "server" — HTTP/WS/MCP entry (`blood build server.main`)
    package.blood
    main.blood
    routes_*.blood
    web_static/                   # built frontend static assets served by `http` (or separate CDN)
  core/                           # package "core" — pure domain types, enums, prompt compiler (caps: [])
    domain_*.blood                # Shot, CameraSpec, LightingSpec, LensSpec, Character, Location, Style...
    prompt.blood                  # deterministic prompt + negative prompt compiler
    continuity.blood              # continuity rules (wardrobe/prop/time-of-day/axis checks)
    script.blood                  # screenplay line types, Fountain/FDX parsing helpers
    edit.blood                    # clip math, keyframe interpolation, timeline invariants
  db/                             # package "db" — repositories over `needs { sql.Db }`
    migrations.blood              # sql.Migration[] list, sql.migrate(...)
    shots_repo.blood              # keyset pagination, storyboard queries, ordinal rebalancing
    canvas_repo.blood             # nodes, edges, sections, viewport slices, op log
    takes_repo.blood, jobs_repo.blood, bible_repo.blood, timeline_repo.blood, ...
  gen/                            # package "gen" — ImageGen / VideoGen / VoiceGen services & layers
    services.blood                # service ImageGen, VideoGen, VoiceGen, LlmClient, BlobStore...
    runpod.blood                  # RunPod /run, /runsync, /status, /cancel, webhook verification
    comfy_templates.blood         # slot registry + JSON Pointer patching on parsed workflow JSON
    openai_image.blood, gemini_image.blood, bfl_image.blood, elevenlabs.blood, llm_openai.blood...
  worker/                         # package "worker" — outbox dispatcher, RunPod poller, ingest, exporter
    main.blood                    # separate `blood build worker.main -o ./worker` binary
  web/                            # TypeScript frontend (built with Vite/TS, output copied into server/web_static)
  workflows/                      # ComfyUI API JSON templates + manifest.toml (see §10 and specifications.md)
  deploy/                         # Dockerfile(s), compose.yaml (postgres, minio, caddy, server, worker), Caddyfile
```

Workspace members: `["server", "core", "db", "gen", "worker"]`. Set explicit `caps` on each package (`core` uses `caps: []`; `db` uses `caps: [.Clock]` — `sql.Db` itself is a service; `server` and `worker` hold `entry` and `caps` needed for host + `std.sys.Host` wiring). Put shared `Grant` lines for transitive deps (`http -> tls`, `sql.sqlite -> bsqlite`, etc.) in `workspace.blood`.

---

## 5. Domain Model

### 5.1 Hierarchy (strict tree, with cross-links)

```
Workspace (team or personal)
 └── Project (a Film, Series season, or Anthology)
      ├── ProjectMemoryCard[]          (agent standing rules, ≤16k chars read)
      ├── VisualBible                  (genre, medium, stock/LUT, lens kit, palette, style refs)
      ├── WorldBible                   (geography, rules/magic, history, factions, culture, maps)
      ├── Season[] (optional)          (only needed for episodic series; default single implicit season)
      │    └── Act[] (100s)            (ordinal, title, dramatic function, emotional arc, color script)
      │         └── Sequence[] (optional grouping of scenes within an act) OR Act → Scene directly
      │              └── Scene[]       (1..N; canonical order via `ordinal` or `lex_rank`)
      │                   ├── SceneScriptLine[]  (typed lines: Scene heading, Action, Character, Parenthetical, Dialogue, Transition, Shot)
      │                   ├── Beat[]             (performance/story beats inside the scene)
      │                   ├── SceneContinuity    (time of day, weather, elapsed story time, lighting state, props moved)
      │                   ├── CharacterSceneState[] (per cast member: entry & exit costume, injuries, props held, emotion, knowledge)
      │                   ├── SceneCanvas  (1:1 — separate infinite canvas for this scene)
      │                   │    ├── CanvasNode[] (shot cards, refs, sections, notes, gen nodes, audio, sketches, maps, lighting plots)
      │                   │    ├── CanvasEdge[] (typed reference/lineage links between nodes)
      │                   │    └── SketchStroke[] / Layer[] (non-destructive drawing layers)
      │                   ├── Shot[] (10s–1000s per scene in heavy action; ordinal order)
      │                   │    ├── ShotDirection   (size, angle, lens mm/aperture/filter, move + speed, height, composition, camera plot pos)
      │                   │    ├── ShotLighting    (key direction, Kelvin, contrast ratio, practicals, mood, shadow behavior)
      │                   │    ├── ShotCast[]      (characters present, blocking marks, eyeline target, action, emotion, subtext)
      │                   │    ├── ShotDialogue[]  (links to script_lines with overlap/J-cut/L-cut flags)
      │                   │    ├── ShotSound[]     (ambience, SFX, foley, music cue notes)
      │                   │    └── Take[]          (sketch takes, frame takes, video takes, audio takes, QA reports)
      │                   └── Timeline (scene animatic / scene cut, auto-built from In-use takes)
      ├── Character[] (500+) + CharacterSheet[] (turnarounds, expressions, closeups, LoRA info, voice_profile_id)
      │      └── CostumeVariant[] (per act or scene range: outfit description, sheet asset ids, ref images)
      ├── Location[] + LocationPlate[] (master wide, clean plate, compass views N/NE/E/SE/S/SW/W/NW, day/golden/dusk/night, weather)
      │      └── SetPlan (2D floor plan geometry: walls, doors, windows, landmarks, dimensions, axis lines)
      ├── Prop[] + PropSheet[] (multi-angle sheets, scale reference, owner character)
      ├── StylePreset[] (project styles & "Save as Style" recipes, prompt fragments + negative tags + ref images)
      ├── Moodboard[] (standalone reference boards scoped to project, act, character, location, or scene)
      ├── ReferenceAsset[] (universal media registry: images, video, audio; sha256, S3 keys, thumbnails, tags, embeddings, role tags)
      ├── VoiceProfile[] (library preset, cloned voice + consent record, TTS provider voice id, sample audio)
      ├── ActBoard (one per Act — virtual scene-tile canvas) & MasterCanvas (one per project)
      └── Timeline (Act assembly timelines and Master Film timeline, multi-track NLE)
```

### 5.2 Statuses & lifecycles

- **ShotStatus:** `Todo` (`To do`), `InProgress` (`In progress`), `NeedsReview` (`Needs review`), `Done` (`Done`) — matches Flick, stored as snake_case strings in DB for readable SQL (`'todo'`, `'in_progress'`, `'needs_review'`, `'done'`). Canonical SQL ordinal uses explicit integer `ordinal` (`i64` multiples of 1024 for gap inserts, rebalanced in a transaction when a gap closes) plus UI drag reorder.

  *Why `lex_rank` or spaced integers instead of raw row position?* Reordering shot #5 between #400 and #401 in a 10,000-shot scene must not rewrite 10,000 rows. Use `ordinal: i64` spaced by 1000 (`1000, 2000, ...`) for story order; inserting between two ordinals uses midpoint `(a+b)/2`, and a background/inline rebalance re-spaces that scene's ordinals inside `sql.tx_write` only when adjacent gap = 1. Display numbers (`1, 2, 3...`) are computed by `ROW_NUMBER() OVER (ORDER BY ordinal)` only on the fetched page — never stored.

- **Take status:** `staged` (placeholder on canvas/board, editable, not yet run) → `queued` → `running` → `succeeded` | `failed` | `cancelled` | `rejected_by_moderation`.
- **Take selection ("In use"):** A shot has three independent selected slots:
  - `selected_sketch_take_id` (approved sketch / composition layout)
  - `selected_frame_take_id` (approved key frame / start frame)
  - `selected_video_take_id` (approved moving clip)
  - plus `in_use_audio_take_id` per dialogue line / per scene ambience.
  "In use" defaults to newest `succeeded` take until the director clicks **Use this take** (explicit override flag so new takes don't silently bump the locked edit!). Flick defaults to newest unless marked; for 10,000+ shots, **auto-advance only shots whose selection mode is `AutoNewest`** (default per project, switchable to `LockApproved` so batch tests never alter an approved cut). This is a crucial long-form workflow detail.

---

## 6. Database Design (PostgreSQL primary; SQLite-compatible query subset)

Blood's `sql` package gives one query interface (`needs { sql.Db }`) with `sql.pg.Pooled` / `sql.pg.Open` in production and `sql.sqlite.Memory` / `sql.sqlite.Open` for tests and single-user local mode. Write SQL that works on both for core CRUD (`TEXT` primary keys as UUIDv7/ULID strings — time-ordered so inserts append to B-tree indexes, avoiding UUIDv4 page fragmentation at 1M+ rows). Use `i64` epoch milliseconds (`created_at_ms`, `updated_at_ms`) rather than `now()` so tests with `std.sys.Clock.Fixed` are deterministic. Store structured sub-specs as canonical JSON strings in `TEXT` columns (`spec_json`) with promoted hot filter columns (`status`, `size`, `scene_id`, `act_id`, `ordinal`) so both SQLite and Postgres index them identically. Keep Postgres-only extras (FTS `tsvector` column + GIN index, `pgvector` embedding column) in **Postgres-only migration scripts applied conditionally by backend dialect**, with `ILIKE`/`LIKE` fallback for SQLite tests.

### 6.1 Core tables and indexes (condensed DDL sketch — full column dictionary in `specifications.md`)

```sql
CREATE TABLE projects (
    id TEXT PRIMARY KEY,                 -- uuidv7 text
    workspace_id TEXT NOT NULL,
    owner_user_id TEXT NOT NULL,
    title TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'film',    -- film | series
    story_edit_policy TEXT NOT NULL DEFAULT 'story_editors', -- owner_only | story_editors
    aspect_ratio TEXT NOT NULL DEFAULT '2.39:1',
    fps_num INTEGER NOT NULL DEFAULT 24,
    fps_den INTEGER NOT NULL DEFAULT 1,
    visual_bible_json TEXT NOT NULL DEFAULT '{}',
    world_bible_json TEXT NOT NULL DEFAULT '{}',
    style_preset_id TEXT,
    is_shared INTEGER NOT NULL DEFAULT 0,
    rev INTEGER NOT NULL DEFAULT 1,
    created_at_ms INTEGER NOT NULL,
    updated_at_ms INTEGER NOT NULL
);
CREATE INDEX projects_ws_idx ON projects(workspace_id, updated_at_ms DESC);

CREATE TABLE acts (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id),
    ordinal INTEGER NOT NULL,            -- spaced by 1000
    title TEXT NOT NULL,
    logline TEXT NOT NULL DEFAULT '',
    summary TEXT NOT NULL DEFAULT '',
    emotional_arc TEXT NOT NULL DEFAULT '',
    color_script_json TEXT NOT NULL DEFAULT '{}',
    rev INTEGER NOT NULL DEFAULT 1,
    UNIQUE(project_id, id)
);
CREATE UNIQUE INDEX acts_order_idx ON acts(project_id, ordinal);

CREATE TABLE scenes (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id),
    act_id TEXT NOT NULL REFERENCES acts(id),
    sequence_label TEXT NOT NULL DEFAULT '',
    ordinal INTEGER NOT NULL,
    heading TEXT NOT NULL,               -- INT. PLATFORM 9 - NIGHT
    int_ext TEXT NOT NULL DEFAULT 'INT',
    location_id TEXT,
    time_of_day TEXT NOT NULL DEFAULT 'night',
    weather TEXT NOT NULL DEFAULT '',
    synopsis TEXT NOT NULL DEFAULT '',
    story_text TEXT NOT NULL DEFAULT '', -- screenplay plaintext of scene for fast read/diff
    mood TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'todo', -- todo | in_progress | needs_review | done
    continuity_json TEXT NOT NULL DEFAULT '{}',
    rev INTEGER NOT NULL DEFAULT 1,
    created_at_ms INTEGER NOT NULL,
    updated_at_ms INTEGER NOT NULL
);
CREATE INDEX scenes_act_order_idx ON scenes(project_id, act_id, ordinal);
CREATE INDEX scenes_project_status_idx ON scenes(project_id, status, ordinal);
CREATE INDEX scenes_location_idx ON scenes(project_id, location_id);

CREATE TABLE script_lines (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    scene_id TEXT NOT NULL REFERENCES scenes(id),
    line_ordinal INTEGER NOT NULL,
    kind TEXT NOT NULL,                  -- act|scene|action|character|dialogue|parenthetical|shot|transition
    speaker_character_id TEXT,
    text TEXT NOT NULL,
    delivery_note TEXT NOT NULL DEFAULT '', -- pace, pitch, subtext, emotion direction
    rev INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX script_lines_scene_idx ON script_lines(scene_id, line_ordinal);
CREATE INDEX script_lines_char_idx ON script_lines(project_id, speaker_character_id);

CREATE TABLE shots (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    act_id TEXT NOT NULL,
    scene_id TEXT NOT NULL REFERENCES scenes(id),
    ordinal INTEGER NOT NULL,            -- spaced integer (gap=1000)
    description TEXT NOT NULL DEFAULT '',
    story_purpose TEXT NOT NULL DEFAULT '', -- establish | reveal | reaction | insert | transition
    status TEXT NOT NULL DEFAULT 'todo',
    duration_ms INTEGER NOT NULL DEFAULT 4000,
    spec_json TEXT NOT NULL DEFAULT '{}', -- CameraSpec + LensSpec + LightingSpec + composition + mood
    prompt_override TEXT NOT NULL DEFAULT '',
    negative_prompt TEXT NOT NULL DEFAULT '',
    selected_sketch_take_id TEXT,
    selected_frame_take_id TEXT,
    selected_video_take_id TEXT,
    selection_modes_json TEXT NOT NULL DEFAULT '{"sketch":"auto_newest","frame":"auto_newest","video":"auto_newest"}', -- per slot auto_newest | lock_approved
    board_node_id TEXT,                  -- canonical shot card node on its Scene Canvas
    rev INTEGER NOT NULL DEFAULT 1,
    created_at_ms INTEGER NOT NULL,
    updated_at_ms INTEGER NOT NULL
);
-- Non-unique on purpose: midpoint/rebalance updates inside tx must not hit transient UNIQUE collisions
CREATE INDEX shots_scene_order_idx ON shots(scene_id, ordinal);
CREATE INDEX shots_project_act_idx ON shots(project_id, act_id, scene_id);
CREATE INDEX shots_project_status_idx ON shots(project_id, status);
CREATE INDEX shots_updated_idx ON shots(project_id, updated_at_ms DESC);
```

Further tables (full schemas in `specifications.md`):

- `bibles`: `characters`, `character_sheets` (`kind`: turnaround/expression/full_body/face/wardrobe, `costume_variant_id`, `asset_ids_json`, `sheet_rev`, `lora_path`, `trigger_word`), `costume_variants`, `locations` (`parent_id` self-FK, `set_plan_json`, `time_of_day_default`), `location_plates` (`angle_code` e.g. `master_clean`, `compass_ne`, `elev_view`, `time_of_day`, `weather`, `asset_id`, `plate_rev`), `props`, `prop_sheets`, `style_presets`, `reference_assets` (`sha256`, `s3_bucket`, `s3_key`, `thumb_key`, `proxy_key`, `width`, `height`, `duration_ms`, `mime`, `tags_json`, `role_tags_json`, `peaks_json` for audio, `embedding` bytea/pgvector), `reference_links` (typed many-to-many between any board/character/location/scene and assets).
- `continuity_states`: `(project_id, scene_id, character_id, entry_costume_variant_id, exit_costume_variant_id, entry_props_json, exit_props_json, entry_condition, exit_condition, entry_emotion, exit_emotion, notes)` with `UNIQUE(scene_id, character_id)` — powers automatic exit→entry continuity validation across 50,000 scenes.
- `canvas_nodes` (`id`, `canvas_id`, `project_id`, `scene_id` nullable, `kind`, `ref_id` — points to shot/asset/take/generation/note, `section_node_id`, `x`, `y`, `w`, `h` stored as `f64`/`REAL` canvas world units, `z`, `locked`, `payload_json`, `rev`), indexes `(canvas_id, x, y)` and `(canvas_id, section_node_id)`; `canvas_edges` (`id`, `canvas_id`, `src_node_id`, `dst_node_id`, `role` — see typed edge roles below, `label`, `UNIQUE(src_node_id, dst_node_id, role)`).
- `canvas_ops` (`canvas_id`, `seq INTEGER` monotonic per canvas, `op_group_id`, `actor_id`, `kind`, `payload_json`, `inverse_json`, `created_at_ms`) — append-only operation journal for WebSocket catch-up (`since_seq`), presence recovery, and server-verified undo.
- `takes` (`id`, `project_id`, `shot_id` nullable for loose assets, `kind` — `sketch|frame|video|audio`, `status`, `asset_id`, `in_use_source` — explicit bool, `prompt_final`, `negative_prompt`, `seed`, `provider`, `model_id`, `workflow_template_id`, `workflow_template_version`, `resolved_workflow_json`, `references_json` (ordered `{asset_id, role, slot_index}` list), `params_json`, `qa_json` — face similarity, composition score, reviewer notes, `cost_micros` `i64`, `execution_ms` `i64`, `created_by_agent_run_id`, `rev`).
- `generations` (`id`, `project_id`, `take_id`, `provider`, `endpoint_id`, `model_id`, `provider_job_id` UNIQUE nullable until assigned, `idempotency_key` UNIQUE, `priority_lane`, `state` — `staged|awaiting_approval|approved|queued|dispatching|in_flight|succeeded|failed|cancelled`, `approval_id`, `input_json`, `estimated_cost_micros`, `actual_cost_micros`, `retry_count`, `next_attempt_at_ms`, `timeout_at_ms`, `created_at_ms`, `updated_at_ms`) — index `(state, priority_lane, next_attempt_at_ms)` for the scheduler poll and `(provider, provider_job_id)` for webhook/poller matching.
- `outbox_events` (`id` monotonic integer, `kind`, `aggregate_id`, `payload_json`, `created_at_ms`, `published_at_ms` nullable) — written **in the same `sql.tx_write` transaction** as any business mutation that requires async work (generation enqueue, WS broadcast trigger, search index update). Dispatcher polls unpublished rows — guarantees no lost jobs on crash between commit and publish.
- `timelines`, `timeline_tracks`, `timeline_clips` (`id`, `track_id`, `start_ns`, `duration_ns`, `source_in_ns`, `source_asset_id` — footage anchor for keyframes!, `speed_num`, `speed_den`, `reverse`, `volume`, `fade_in_ns`, `fade_out_ns`, `transform_json`, `text_json`, `take_id`), `keyframes` (`clip_id`, `property`, `source_time_ns` — anchored to source footage per Flick's rule!, `value`, `ease` bezier control points `cx1,cy1,cx2,cy2`).
- `audio_items` (`id`, `project_id`, `script_line_id` nullable, `character_id` nullable, `voice_profile_id` nullable, `kind` — `dialogue|ambience|sfx|music|foley|voiceover|acting_ref`, `selected_take_id`), plus takes with `kind='audio'` reused from `takes`.
- `voices`, `voice_consents` (`voice_id`, `user_id`, `consent_checked`, `sample_asset_ids_json`, `rights_attestation_text`, `created_at_ms`), `tts_jobs`.
- `agent_chats`, `agent_messages` (`role`, `content_json` — text + tool calls + image attachments, `token_usage_json`, `cost_micros`), `agent_runs` (`chat_id`, `status`, `model`, `prompt_tokens`, `completion_tokens`), `approvals` (`id`, `project_id`, `agent_run_id`, `mode`, `items_json` — each staged gen with cost/model/editable prompt, `status` — `pending|approved|partially_approved|rejected|expired`, `expires_at_ms`), `memory_cards` (`scope` — `project|user`, `project_id` nullable, `user_id`, `body`, `ordinal`, `char_limit` enforced at context build).
- `op_groups` + `op_group_items` (undo/redo: `id`, `project_id`, `actor_id` or `agent_run_id`, `label`, `inverse_json`, `post_versions_json` — map of `entity_id -> rev` after op, `undone`, `created_at_ms`) — enables Flick-style **Revert that leaves alone lines edited since**: on revert, only restore rows where current `rev` still equals `post_versions_json[entity_id]`; report skipped rows to user.
- `memberships` (`workspace_id`, `user_id`, `role` — `owner|member`), `project_guests` (`project_id`, `user_id` nullable, `invite_email`, `role` — `editor|viewer|storybuilder`, `token_hash`), `credit_ledger` (`workspace_id`, `delta_credits`, `cost_usd_micros`, `project_id`, `member_user_id` (attribution per spend, like Flick), `reason`, `reference_id` — generation/export id, `created_at_ms`).

### 6.2 Keyset pagination (mandatory — never deep `OFFSET`)

Deep `OFFSET 500000` scans and discards half a million rows in Postgres and SQLite alike. All list endpoints use **keyset cursors** (`ordinal` or `(updated_at_ms, id)` tuple encoded base64url in an opaque `cursor` query param).

The following Blood code was compiled, unit-tested (inserting 12,000 shots inside `sql.tx_write` and walking 24 pages of 500 with zero drift), and passed `blood check` and `blood lint` with **0 findings** on Blood 0.0.25:

```blood
namespace flick_verify

@derive(sql.Row, std.Json)
pub struct ShotListItem {
    pub id: str,
    pub scene_id: str,
    pub ordinal: i64,
    pub status: str,
    pub prompt: str,
}

pub fn init_shot_tables() -> () needs { sql.Db } fails { sql.Error } {
    sql.exec_script("CREATE TABLE shots(id TEXT PRIMARY KEY, scene_id TEXT NOT NULL, ordinal INTEGER NOT NULL, status TEXT NOT NULL, prompt TEXT NOT NULL)")?
    sql.exec_script("CREATE INDEX shots_scene_ordinal ON shots(scene_id, ordinal)")?
}

priv fn insert_q(scene_id: str, ord: i64) -> sql.Query {
    let id = "sh_${scene_id}_$ord"
    sql"INSERT INTO shots(id, scene_id, ordinal, status, prompt) VALUES(${id}, ${scene_id}, ${ord}, 'Todo', 'a shot prompt')"
}

pub fn insert_shot(scene_id: str, ord: i64) -> () needs { sql.Db } fails { sql.Error } {
    let _ = insert_q(scene_id, ord).exec()?
}

pub fn seed_batch(scene_id: str, base: i64, count: i64) -> () needs { sql.Db } fails { sql.Error } {
    sql.tx_write { mut tx =>
        for i in 0..count {
            let _ = tx.exec(insert_q(scene_id, base + i))?
        }
    }?
}

pub fn page_shots(scene_id: str, after_ordinal: i64, page_size: i64) -> Vec<ShotListItem> needs { sql.Db } fails { sql.Error } {
    sql"SELECT id, scene_id, ordinal, status, prompt FROM shots WHERE scene_id = ${scene_id} AND ordinal > ${after_ordinal} ORDER BY ordinal ASC LIMIT ${page_size}".query_as<ShotListItem>()?
}
```

Corresponding test (also verified passing — loop variables in Blood are scoped inside `loop`, so accumulate via `continue` and return a tuple with `break`):

```blood
test "keyset pagination walks 12000 shots without offset drift" {
    provide { std.sys.Clock.Live, sql.sqlite.Memory } {
        init_shot_tables()?
        seed_batch("sc1", 0, 12000)?
        let result = loop (c: i64 = -1, p: u64 = 0, s: u64 = 0) {
            let rows = page_shots("sc1", c, 500)?
            if rows.len() == 0 { break (p, s) }
            let last = rows[rows.len() - 1].ordinal
            assert last > c
            continue(last, p + 1, s + rows.len())
        }
        assert result.0 == 24
        assert result.1 == 12000
    }
}
```

---

## 7. Canvas Architecture (Separate Canvas per Scene, Filtered by Acts)

### 7.1 Four board levels — never mix them into one giant graph

| Level | Backing record | What it contains | Scale behavior |
|---|---|---|---|
| **Master Story Map** | `canvas` row `kind='master'` per project | Act nodes (linked to Act Boards), world map image with location pins, main character-thread ribbons | Fixed small node count (1 per act + map pins) |
| **Act Board** | `canvas` row `kind='act'` per Act | **Virtual scene tiles** (cover plate, scene heading, location/time-of-day chip, status pill, shot counts `done/total`, mini color-script strip) arranged spatially by story order or by physical set geography | Tiles are **computed projections**, not editable raw nodes. Server returns `SceneTile` aggregates (`SELECT ... COUNT(shots) FILTER (WHERE status='done')`); client renders only tiles inside viewport. Supports "Send to Act Board" for arbitrary pinned refs/notes via lightweight `board_pins` rows. |
| **Scene Canvas (the core unit)** | `canvas` row `kind='scene'` with `scene_id` UNIQUE (1:1 with Scene) | Full infinite node canvas for **one scene** only: shot cards, script beat notes, character ref cards, environment plate cards, prop cards, lighting plot diagram, blocking/floor-plan diagram, moodboard section, sketch layers, audio clips (dialogue, ambience, SFX), staged generation nodes, video takes, sticky notes, group sections, reference wires | Bounded (typically 50–2,000 nodes). Spatially indexed server + client; viewport-chunked fetch; LOD rendering. |
| **Auxiliary Boards** | `canvas` rows `kind='moodboard'|'character'|'location'|'world_map'` | Moodboards scoped to film/act/character/location; character reference sheets board; location environment board | Independent infinite canvases; can copy/reference assets into a Scene Canvas without moving them |

**Act filter UX (global bar under project header):**
- `All acts` | `Act I` | `Act II` | ... dropdown with search + jump-to-act, plus Act range slider (`Acts 1–12`), plus status chip filters (`All`, `To do`, `In progress`, `Needs review`, `Done`), character chip (`@Ada` shows only scenes with Ada), location chip, and story-order next/previous scene buttons (`[` / `]`).
- On **Act Board**, filtering narrows visible scene tiles. On **Scene Canvas**, Act filter drives the **Scene switcher breadcrumb** (`Act III › Scene 142 › INT. TRAIN CAR - NIGHT`) so directors can step scene-to-scene with `Alt+←/→` without leaving canvas context, and supports **Compare with neighboring scene's lighting/continuity strip** (dock showing previous scene exit frame and next scene planned frame to judge shot-to-shot cut flow).

### 7.2 Canvas node types (`NodeKind`)

| `kind` | Purpose | Key fields in `payload_json` / `ref_id` |
|---|---|---|
| `shot_card` | Canonical card for one Shot on its scene canvas. Shows panel image (sketch/frame/video thumb), shot number badge, size/angle/lens badge, duration, dialogue snippet, status dot. | `ref_id = shot.id`; `auto_pos` flag for tidy layout |
| `gen_frame` | Staged image generation node (prompt, negative prompt, model, settings, refs, cost, Run button, approval state). When it runs, its outputs attach as Takes to the target shot. | `ref_id = generation.id` (or inline draft spec before first run) |
| `gen_video` | Staged video generation node (model family, duration, resolution, start/end frame refs, motion prompt, camera move preset, native audio/lip-sync toggle, refs, cost). | `ref_id = generation.id` |
| `gen_audio` | Staged voice/TTS/SFX/music generation node. | `ref_id = generation.id` |
| `gen_image` | Generic image edit / Character Reference / Change Angle / Style transfer / Inpaint node (matches Flick's node menu). | `ref_id = generation.id` |
| `image_ref` | Reference image or moodboard still (can have explicit `role` tags). | `ref_id = reference_asset.id` |
| `video_ref` | Video reference or take clip (trim range for motion reference). | `ref_id = reference_asset.id` or `take.id` |
| `audio_ref` | Audio clip node with waveform, play button, transcript snippet, speaker color. | `ref_id = reference_asset.id` or `take.id` |
| `character_card` | Live link to Character bible entry (shows turnaround thumbnail, costume variant in this scene, voice name). | `ref_id = character.id` |
| `location_card` | Live link to Location environment (shows clean plate / compass plate for scene's time of day). | `ref_id = location.id` |
| `prop_card` | Live link to Prop bible entry. | `ref_id = prop.id` |
| `script_block` | Snapshot or linked slice of script lines for this beat/shot (editable inline → edits Story line). | `payload_json.line_ids` |
| `beat_note` | Performance/story beat card (objective, conflict, turn, subtext). | `payload_json.beat` |
| `lighting_plot` | Interactive lighting diagram thumbnail (key/fill/back/rim/practicals positions + Kelvin + ratios; double-click opens Lighting Plot editor). | `ref_id` or embedded `lighting_id` |
| `blocking_plan` | Top-down 2D set floor plan with character blocking marks, movement arrows, camera triangles + FOV cones, 180° axis line, eyelines. | `ref_id = scene.id` (embedded blocking state in `blocking_json`) |
| `map_node` | World map, region map, or set plan with pins. | `ref_id = map.id` / asset id |
| `sketch` | Non-destructive drawing layer node (vector strokes + optional raster backing) for hand sketching composition. | `strokes_json` or stroke layer asset id |
| `text_note` | Sticky note / markdown text node. | `payload_json.text`, `color` |
| `section` | Grouping frame (like Flick Sections): collapsible, lockable (`locked` prevents moving/resizing members, adding/removing membership, resizing/deleting section — still movable as whole and its nodes usable as refs), colored header, name addressable by `@` and agent. | `payload_json.title`, `color`, `collapsed` |
| `moodboard_embed` | Embedded moodboard card (click opens full moodboard or expands on canvas). | `ref_id = moodboard.id` |

### 7.3 Typed edges — wires carry semantic generation roles, not just decoration

Flick uses lines to connect references into generation nodes. For a ComfyUI + API backend, **edge `role` is what binds a source node into a specific workflow slot** — removing guesswork:

| Edge `role` | Meaning | Slot it fills on a generation node |
|---|---|---|
| `identity` | Character face/turnaround identity reference | `character_refs[]` (capped by model's character limit) |
| `costume` | Specific outfit/wardrobe reference | `wardrobe_refs[]` or included in character prompt block |
| `environment` | Background / clean location plate reference | `environment_ref` |
| `style` | Visual style / palette / moodboard reference | `style_refs[]` |
| `composition` | Sketch / layout / storyboard panel for framing | `sketch_ref` → ControlNet scribble/canny/depth or composition-edit ref |
| `pose` | Pose/depth/blocking guide | `pose_ref` (OpenPose/depth ControlNet image) |
| `start_frame` | Exact first frame of video clip | `start_frame_ref` |
| `end_frame` | Exact last frame of video clip | `end_frame_ref` |
| `motion_ref` | Reference video for camera movement & blocking | `motion_video_ref` |
| `audio_ref` | Dialogue speech or performance audio for lip-sync / timing | `dialogue_audio_ref` / `audio_ref` |
| `edit_target` | The base image being edited / Change-Angle source / inpaint canvas | `base_image_ref` (required for edit/angle workflows) |
| `lineage` | Informational provenance link (derived from shot/board; does not inject pixels) | none (shown as dashed subtle line; toggled off by line filter) |

Rules enforced server-side on `POST /canvas-edges`:
- Validate target node's selected model supports that input role (capability matrix check, e.g., a model without end-frame support rejects `end_frame` edge with a clear error listing allowed roles).
- Enforce per-role cardinality (at most 1 `start_frame`, 1 `end_frame`, 1 `environment` for clean-plate workflows unless model supports multi-plate blend, 1 `edit_target`; up to N `identity` refs per model max, default 5). Multiple `identity` refs beyond 1 per character require user confirmation or auto-collage (deterministic side-by-side composite sheet builder via `image` package so N refs fit model slots).
- `identity`/`costume`/`environment`/`style`/`composition`/`pose`/`start_frame`/`end_frame`/`motion_ref`/`audio_ref` edges feed **only** generation nodes (`gen_frame`, `gen_video`, `gen_image`, `gen_audio`) or intermediate character/composite builders. Canvas edge cycles among generation nodes are rejected (topological check) so graph expansion never loops.

### 7.4 Canvas server model: spatial indexing, viewport slices, op journal

- **Coordinate space:** world units `f64` (1 unit ≈ 1 CSS px at 100% zoom). Default shot card size `360 × 260` units; tidy grid pitch `400 × 320`.
- **Spatial index:**
  - On the **server**, cache the currently open Scene Canvas's bounding boxes in an in-memory spatial hash (`cell_size = 1024` world units) inside `Shared<Mutex<SceneIndex>>` keyed by `canvas_id`, loaded on first touch and invalidated by `rev`. Also store `(x, y)` indexed columns in Postgres so cold reads and bounding-box queries (`x+w >= min_x AND x <= max_x AND y+h >= min_y AND y <= max_y`) work directly from DB (`btree` index on `(canvas_id, x, y)`).
  - On the **client**, a spatial hash grid (or `rbush` R-tree in the TS host) indexes loaded node rects for O(1) viewport culling, hit testing, marquee/lasso selection, and connection-line endpoints.
- **Viewport endpoint:** `GET /v1/canvases/{id}/viewport?min_x=&min_y=&max_x=&max_y=&zoom=&limit=200&cursor=`. Returns `{ nodes: Vec<ViewportNode>, edges: Vec<Edge>, sections: Vec<SectionMeta>, next_cursor, canvas_rev, presence_summary }`. `ViewportNode` is a **lightweight projection** (no giant base64 or full script text — URLs to `256w` and `512w` WebP thumbnails, truncated prompt preview, badges). Full payload fetched only for selected node via `GET /v1/nodes/{id}`.
- **Out-of-viewport / off-screen nodes:** When a user clicks "Fit all" (zoomed far out), client fetches lightweight `CanvasSummary` (total counts per kind, bounding boxes per section, section thumbnails) and renders section rects + representative cover images rather than 10,000 individual DOM nodes.
- **LOD rendering on Scene Canvas:**
  - `zoom < 0.25`: colored blocks with shot number + status dot only; edges off.
  - `0.25 ≤ zoom < 0.6`: `256w` thumbnails + title bar.
  - `zoom ≥ 0.6`: `512w` thumbnails, badges (size, lens mm, duration), inline prompt snippet, handles.
  - Selected/hovered node: live mini-video preview on hover (muted loop from proxy MP4) toggled by user preference.
- **Two-way order binding (explicit rule):**
  - Story order is `shots.ordinal`. Canvas `(x, y)` is spatial position. **Dragging a card never silently rewrites script order.**
  - `Storyboard` row drag reorder → updates `shots.ordinal` AND moves the corresponding `shot_card` node into the matching tidy slot (if section is locked, node moves only after unlock prompt, or card order badge updates without position move — define setting `sync_storyboard_to_canvas_pos` default `true` for unlocked sections).
  - Canvas command **`Tidy in story order`** arranges nodes into neat columns/rows sorted by `ordinal` (shot grid) or beat groups.
  - Canvas command **`Renumber from layout (reading order)`** explicitly rewrites `shots.ordinal` by sorting `shot_card` nodes by `(round(y / row_band_h), x)` — asks confirmation and is a single undoable op group.
- **Op journal, concurrency, and undo/redo:**
  - Every mutation to a Scene Canvas (move, add, delete, connect, edit text, lock section, tidy, agent change) is submitted as a `CanvasBatch { canvas_id, base_rev, client_op_id (UUID), op_group_id, ops: Vec<CanvasOp> }`.
  - Server validates permissions (e.g., locked section rejects member moves), validates node references and edge roles, applies inside `sql.tx_write` with `UPDATE canvases SET rev = rev + 1 WHERE id = $1 AND rev = $2` compare-and-swap (on mismatch: return `409 Conflict { current_rev }` so client re-fetches delta from `canvas_ops` and replays cleanly).
  - Append `canvas_ops` rows (`seq` = monotonic bigserial or per-canvas counter computed in tx, `inverse_json` stored per op). Insert `outbox_events` row for WS broadcast — all in the **same transaction**.
  - Broadcast compact `canvas.patch` WS message `{ canvas_id, from_rev, to_rev, actor_id, op_group_id, ops }` to room subscribers; clients with `from_rev != local_rev` fetch `/canvas-ops?since_seq=` to fill gaps before applying.
  - Undo/redo is **per-user command-based** (like Figma/Flick, not global timeline rewind): each user keeps stack of `op_group_id`s they executed. Undo applies stored `inverse_json` ops **only to entities whose `rev` still matches the post-state of that group** (skipped items reported in a toast, matching Flick's "leaves alone any line you have edited since"). Agent replies run as one `op_group_id` per reply/step so one click reverts an entire agent revision cleanly.

---

## 8. Consistency Engine (Characters, Backgrounds, Props, Style, Light, Voice)

Consistency across 10,000+ shots cannot rely on prompt wording alone ("words such as keep and unchanged guide the model but do not lock the result" — Flick's own doc). We use a **four-layer stack**:

### Layer 1 — Canonical Identity & Style Tokens (deterministic text)
Every Character, Location, CostumeVariant, Prop, and VisualBible has a **locked canonical prompt fragment** (`canonical_prompt_block` + `negative_block`), written once and versioned — never paraphrased per-shot by an LLM. The prompt compiler concatenates exact strings. Example for a character:

> `ADA_V2 (canonical): woman, late 30s, sharp cheekbones, narrow scar through left eyebrow, dark chestnut bob tucked behind right ear, grey-green eyes, olive trench coat with brass button missing on left lapel, weathered leather satchel.`

Scene-specific deltas (wet coat, dirt on cheek, hat on) are appended as **explicit per-scene continuity modifiers** from `continuity_states`, so base identity text never drifts.

### Layer 2 — Reference Conditioning & Sheets (zero-training speed)
- **Character reference packs:** per character maintain:
  - `turnaround_3view` (front, side, 3/4 plain neutral grey background, even lighting, no dramatic shadows),
  - `face_closeup` (well-lit neutral face, front + 3/4),
  - `full_body_outfit` (specific to `CostumeVariant`),
  - `expression_sheet` (neutral, anger, grief, fear, joy, resolve — 4–6 panels on one sheet),
  - `props_in_hand` (hero prop interaction sheet).
  Up to 5 character refs + 5 scene refs (matching Flick's panel limits for multi-ref APIs like Nano Banana / GPT-Image) or mapped to ComfyUI PuLID/InstantID/IPAdapter slots on RunPod.
- **Background / environment consistency — Clean Plates & Compass Angles:**
  - Each Location generates **clean plates** (environment **with no principal actors in frame**) and **master establishing wides** first. Clean plates are the gold background source.
  - Pre-generate a standard **compass view set** around a location (`N, NE, E, SE, S, SW, W, NW` — 8 camera azimuths at eye level, plus `high` and `low` elevation presets) from a master reference using Change Angle / multi-view LoRA / location LoRA. Store `LocationPlate` rows tagged `(location_id, azimuth_deg, elevation_code, time_of_day, weather, plate_rev, asset_id)`.
  - Given a shot's camera azimuth and time of day, **select the nearest matching LocationPlate automatically** (`abs(angle_diff(shot_azimuth, plate_azimuth))` minimal, tie-break by time_of_day and weather match). That plate is fed as `environment` reference (or used directly as the **base image for regional inpainting** — see next bullet).
- **Pixel-locked background method (Inpaint into Plate):** For maximum background consistency (dialogue coverage shot/reverse-shot on the same set), a dedicated ComfyUI workflow takes the **clean plate image + character bounding box / soft mask + character identity ref** and **inpaints only the masked character region** (masked denoise / differential diffusion / Flux Fill / SDXL inpaint). Unmasked background pixels remain bit-identical (outside mask blur). Same trick with a `wardrobe_mask` swaps costumes while keeping face and background intact. This is the single strongest background-consistency tool and we make it a one-click node action: **"Place character in this clean plate"**.
- **Prop consistency:** hero props get multi-angle sheets + scale reference; prop reference passed via `prop_ref` / identity edge when story-critical (Flick's pocket watch example).

### Layer 3 — LoRA Fine-Tuning on RunPod (for 100s of shots per hero character/location)
When a character appears in >50 shots or a location recurs across acts:
- User clicks **Train Character LoRA** (or **Train Location LoRA**) on the character/location page.
- Pipeline gathers 12–25 curated reference images (approved generated frames + uploaded photos, diverse angles/expressions/crops — selected by user with QA filter for face variance), captions each with trigger token (e.g. `chr_ada_7f3a person`) + variable attributes (outfit, pose, lighting) while omitting fixed identity features (standard LoRA captioning rule so fixed traits bind to trigger token), uploads training archive to S3/network volume, and dispatches a training job to the RunPod **LoRA training endpoint pool** (ai-toolkit or Kohya SS container — custom serverless worker or persistent pod triggered on demand).
- Output `.safetensors` saved to `/runpod-volume/models/loras/characters/{character_id}/v{N}.safetensors` (and backed up to S3 so other datacenter volumes can sync it).
- `character_sheets.lora_path` + `lora_trigger_word` + `default_lora_weight` (default 0.8, tunable) automatically attach a `LoraLoader` / LoRA slot in character workflows for new scenes (with user toggle `Use character LoRA` on/off — off keeps pure reference mode). Old takes record the exact LoRA version used, so upgrading LoRA never silently mixes looks inside a locked sequence without warning (Continuity UI shows "Generated with LoRA v1 — current is v3" badge!).

### Layer 4 — QA Scoring & Continuity Audit (automated + human)
- Every generated frame take can run an optional **QA pass** (fast on RunPod QA pool or local CPU/GPU worker):
  - **Face identity similarity:** embedding cosine similarity between detected face(s) and character's canonical `face_closeup` (InsightFace / ArcFace node on RunPod). Stored in `takes.qa_json.identity_scores`. Flag `< 0.55` threshold (configurable) with amber badge "Identity drift?".
  - **Background similarity:** perceptual embedding / SSIM check against target clean plate for non-camera-move locked shots.
  - **Anatomy/artifact basic flags** (optional VLM judge pass: structured `{"hands_ok":bool,"face_drift":bool,"extra_objects":str[],"verdict":"pass|review|fail"}` via vision LLM on a sample or all hero shots — user chooses cost tier).
- **Continuity Engine (pure Blood functions in `core`, unit/property tested):**
  - Script/scene order validator checks `CharacterSceneState` pairs across consecutive scenes featuring same character & location timeline: costume variant mismatch, disappearing injury/bruise, wrong prop held (`prop_watch` left in pocket in Scene 12 exit but in hand at Scene 13 entry without action line mentioning it), time-of-day jump within continuous sequence (`Day → Night` between scenes marked `continuous = true`), weather jump, and **180° axis cross** (shots in same scene marked `crosses_axis = true` without an intentional transition flag).
  - Continuity report panel lists findings with clickable jumps to exact scene/shot on canvas; **one-click "Propose fix"** asks the agent to suggest either a dialogue/action patch or a re-shot prompt with corrected continuity token.

---

## 9. Director's Toolset Design

Everything a live-action film director uses to plan a shoot, mapped to concrete features and data structures:

### 9.1 Lens library & camera specs
- **Preset lens kits** (editable): Vintage Cooke S4 (warm skin, soft roll-off, mild flares), Zeiss Ultra Prime (clinical sharp, neutral contrast), Anamorphic 2x (oval bokeh, horizontal blue flares, widescreen squeeze), Spherical 35mm academy (classic 1.37/1.85 look), Cinematic large-format/IMAX (65mm/15-perf expansive scale, shallow DOF on wide lenses), Handheld documentary zoom, Anime/painted perspective lens equivalents.
- **Lens fields per shot** (`LensSpec`): `focal_mm` (12–200mm+; presets `14, 18, 21, 24, 28, 32, 35, 40, 50, 65, 75, 85, 100, 135`), `aperture_tenths` (`T1.4` stored as `14`, `T2` as `20`, `T2.8` as `28`, `T4` as `40`, `T5.6` as `56`, `T8` as `80`, `T11` as `110`, `T16` as `160` — integers avoid float rounding in prompts and tests!), `sensor_format` (`full_frame`, `super35`, `large_format`, `anamorphic_s35`), `shutter_deg` (`45`–`270`, default `180` — wired to `timeline.ShutterDeg` concepts), `filtration` (Black Pro-Mist 1/8, 1/4, 1/2, diffusion, polarizer), `anamorphic` (`none`, `2x`, `1.8x`, `1.33x`), `lens_set_id` (for prompt texture words).
- **Shot size & angle & composition vocabularies** (canonical prompt word mappings — tested pure functions):
  - `ShotSize`: ExtremeWide (EWS), Wide (WS), Full (FS), MediumWide (Cowboy/Two-shot context), Medium (MS), MediumClose (MCU), CloseUp (CU), ExtremeCloseUp (ECU), Insert (object detail), TwoShot, OverShoulder (stored angle flag + size).
  - `CameraAngle`: EyeLevel, Low, High, Overhead/TopDown, Dutch/Canted, OverShoulder (left/right shoulder specified), POV, Aerial/Drone, Worm'sEye, GroundLevel.
  - `Composition`: `rule_of_thirds`, `center_symmetry`, `leading_lines`, `negative_space_left/right`, `frame_within_frame` (doorway/window framing), `deep_focus_foreground_midground_background`, `profile_two_shot`, `dirty_ots` (foreground shoulder blurred). Include `headroom` / `lead_room` notes and `character_screen_scale_pct` (Flick's tip: specify explicit character scale so model knows how big they are relative to frame).
- **Camera movement (`CameraMove`) + speed:**
  - Moves: Static/Locked, PushIn (dolly in), PullOut (dolly out), PanLeft/Right, TiltUp/Down, TruckLeft/Right (lateral tracking), PedestalUp/Down (vertical boom without angle change — explicitly distinguished from Tilt in prompts!), CraneUp/Down, JibDescend, OrbitLeft/Right (arc), ZoomIn/Out (optical — distinct from dolly push, explicitly written as `optical zoom in, camera position fixed` vs `camera physically dollies forward`), FollowBehind (tracking character from back), WalkWithProfile (lateral tracking shot), HandheldFloat, SteadicamGlide, WhipPan, DutchRoll, CrashZoom.
  - Speeds: `very slow`, `slow`, `measured`, `moderate`, `brisk`, `sudden/fast`. Video prompt rule (verified in Flick docs): **name one move + its speed at the very start** of the motion prompt, then action. Compiler warns if LLM-written motion prompt requests two conflicting moves (`pan right while dollying in and orbiting`) — `MotionPromptValidator` flags >1 primary move token so model doesn't average moves.

### 9.2 Lighting design studio
- **LightingSpec fields:** `key_direction` (clock degrees on clock-face diagram: `10:30`, `9:00`, `camera left 45°`, `backlight 5 o'clock`, `top light`, `practical motivated`), `key_quality` (`hard direct sun`, `soft diffused octabox`, `overcast soft`, `bounce`, `book light`, `neon tube`, `practical bulb`), `key_color_temp_k` (`1800`–`12000` K), `fill_ratio` (expressed as classic ratios `1:1`, `2:1`, `4:1`, `8:1`, `16:1` → low-key/high-key contrast labels), `back_rim_light` (yes/no + color gel hex), `practicals` (visible lamps/windows/neon signs in frame with color temps), `ambient_bounce`, `atmosphere` (`clean air`, `haze`, `dust motes`, `rain mist`, `smoke`), `shadow_behavior` (`crushed blacks`, `milky lifted shadows`, `deep velvety shadow`), `motivation` (where light physically comes from in the set — door, window, fire, neon sign, moon).
- **Lighting Plot node & editor:** interactive top-down schematic on Scene Canvas showing set rectangle, character positions (initials + facing arrow), light fixture icons with beam cones and colors (Key yellow, Fill pale blue, Back red-orange, Practical amber dot), and time-of-day sun angle arc. Auto-generates the text prompt block from the schematic so light direction matches blocking.

### 9.3 Blocking, floor plans, maps, and 180° rule
- **2D Set Plan (`SetPlan`):** vector walls/doors/windows/furniture primitives (drawn with lines/rectangles or imported as PNG floor plan traced over), scale in meters, north marker, exit/entrance labels. Each Scene referencing a Location inherits its `SetPlan` + can place per-scene prop positions.
- **Blocking editor on Scene Canvas (`blocking_plan` node) and 3D Plan view:**
  - Place character markers with facing direction (`CharacterBlock { character_id, x_m, y_m, facing_deg, path: [(x,y,t_s), ...] }`) and camera markers (`CameraPlot { label: "A".."Z", x_m, y_m, height_m, azimuth_deg, focal_mm, keep_on_character_id, shot_id }`).
  - Render camera **view cones** computed exactly from focal length and sensor width (`hfov = 2 * atan(sensor_w / (2*f))`) on the 2D plan (same as Flick's 2D view-cone plan).
  - **Axis of action line:** drawn from primary character pair's relative positions (line between character A and B, or camera action direction vector). Each camera marker computes which side of the line it sits on (`cross_product` sign). Shots whose cameras sit on the opposite side get amber axis-cross badges; shot/reverse-shot pairs are auto-suggested with **matched OTS framing, reversed focal length warnings, and consistent screen direction** (`Character A looks frame-right in shot 3, so shot 4 reverse must have Character B looking frame-left`). Pure geometric predicate → easy Blood unit + property tests.
- **3D Blocking Stage ("Stage Lite"):**
  - Browser WebGL/Three.js stage (or simple mesh primitive engine — boxes/capsules/cylinders like Flick's `Figure` vs `Human`, textured with location plate projected on room planes via simple room-box mapping or skybox sphere for depth!). One-click **"Convert location plate to 360° environment sphere / box room"** (equirectangular panorama generated from clean plate via Flux/SD outpaint workflow or depth-projected 3D room mesh from single image depth estimation on RunPod). Even simple room walls + location plate projection gives real parallax for camera moves!
  - Add Character stand-ins linked to `Character` (color-tinted with portrait badge) and props; add Cameras with `focal_mm`, `height_m`, `Keep on character_id` target tracking, handheld shake amplitude; animate simple blocking (walk paths, turn head, sit, gesture beats — keyframe positions/rotations on timeline tracks like Flick's 3D Stage timeline).
  - **Time-of-day light dial** (`Day`, `Golden`, `Dusk`, `Night` + azimuth dial rotating directional sun/moon light + hemisphere ambient color) matching Flick's Light control.
  - **Record camera take:** browser renders camera's view deterministically frame-by-frame (WebGL readPixels or WebCodecs `VideoEncoder` → MP4/WebM) OR offloads to headless Chromium/Blender render worker for crisp offline render → returns MP4 to canvas as `video_ref` (`motion_ref` edge) and frame 0 PNG as `start_frame` — exact Flick 3D Stage route (`start frame` anchors look, `reference video` supplies camera language & blocking).

### 9.4 Concept design, sketches, and maps
- **Concept Art generator presets:** one-click presets wired into prompt compiler:
  - Key Art / Poster (composition space for title typography),
  - Environment Concept Painting (establishing vista, atmospheric perspective, scale cues — tiny human silhouettes for scale),
  - Character Concept Sheet (costume fabric swatches, material callouts, side detail insets),
  - Prop / Vehicle / Creature Design (orthographic turnaround on blueprint grid),
  - Color Script Strip (16-panel grid summarizing palette & light progression across an Act — generated per act to guide mood arc).
- **Sketch tools on canvas:**
  - `sketch` node with pressure-sensitive pointer events (`PointerEvent.pressure`), brush/pencil/marker/eraser, stroke color & width, undo per stroke, layers (rough thumbnail layer + lighting tonal wash layer), snap to rule-of-thirds grid overlay, aspect-ratio crop guides (`2.39:1`, `1.85:1`, `16:9`, `4:3`, `9:16`).
  - Upload hand-drawn paper storyboard scans → auto-perspective-deskew/crop into individual `sketch` nodes (or manual quad crop) placed in story order on Scene Canvas.
  - **Sketch → Finished Frame:** connect sketch node via `composition` edge to `gen_frame` (`Sketch to Frame` workflow). Uses ControlNet Scribble/Canny/Lineart + depth or high-denoise img2img with prompt lock phrase (`Composition 100% exactly matches the provided storyboard sketch. Camera position 100% unchanged. Character scale 100% unchanged.`) + character refs via `identity` edge. Denoise strength slider controls fidelity to sketch (`0.45` tight layout lock → `0.75` loose inspiration).
- **Maps:**
  - World/region maps (generated fantasy/realistic cartography + hand-drawn coastline sketches converted to styled maps), pins linked to Location records. Click pin → open Location board → open linked scenes.
  - Scene floor plan maps (from §9.3) and **set geography mini-map** in Act Board side panel showing which location each scene occurs in and travel transitions between sets.

### 9.5 Moodboards & Image-to-Prompts (reference intelligence)

- **Moodboards:** scoped boards (`project | act | scene | character | location | free`) with masonry/infinite-canvas toggle, color palette extractor strip (median-cut dominant 6 swatches in hex extracted client-side via canvas pixel sampling and stored on asset), tag filter, and **Lock section** on character/style reference clusters so batch generations never pollute them.
- **Reference library (Flickpedia equivalent):**
  - Global searchable library of user-imported references and studio-owned/licensed/public-domain reference packs (style tags, era, medium, lens look, lighting setup, color mood, shot size, camera move). **Rights rule for agents:** never instruct an agent to scrape copyrighted movie stills at scale; ingest user uploads, user-licensed packs, and public-domain/CC0 collections with source & license metadata stored per asset (`license`, `source_url`).
  - Semantic search (text query → embedding similarity over caption/tags/CLIP-style image embedding) and visual similarity ("find more references like this frame" via image embedding cosine).
- **Image-to-Prompt (Reference → Structured Prompt):**
  - Click any image node → **Analyze / Image-to-Prompt**. Sends image (resized `1024px` JPEG) to a vision LLM via `VisionPromptService` with a strict JSON schema (`std.json` decode into `PromptDecomposition`):
    - `subjects`, `action_pose`, `setting`, `era_world`, `shot_size`, `camera_angle`, `estimated_focal_mm` (nullable + `confidence`), `depth_of_field`, `composition_notes`, `key_light_direction`, `key_quality`, `color_temp_estimate_k`, `palette_hex[6]`, `contrast`, `medium_style`, `film_stock_or_render`, `mood`, `negative_prompt_suggestions`, `reconstructed_prompt`, `reconstructed_motion_prompt` (for video refs: sampled 4 frames across clip analyzed to infer camera movement & motion!).
  - Result opens as an **editable prompt draft card** on canvas (not auto-run!): user checks boxes for what to extract — `[✓] Composition & camera  [✓] Lighting & color  [ ] Subject identity (use my character ref instead)  [✓] Style & medium  [ ] Setting` — and clicks:
    - **Create Style Preset** (saves style/medium/lighting segments → `Save as Style`),
    - **Apply to Shot(s)** (writes selected segments into target shot's spec, recompiles canonical prompt using target character/environment refs — *takes the look without stealing the wrong character's face!*),
    - **Create Generation Node** with pre-wired edges (`style`, `composition` pointing at source reference).

---

## 10. Prompt Compiler & Generation Provenance

### 10.1 Deterministic prompt assembly

The compiler is **pure Blood code** (`core` package, `caps: []`, no `needs`, no randomness — takes seed and all resolved fragments as inputs). LLM agents are allowed to *propose* `description`, `action`, `mood`, and `lighting` fields, but the compiler owns assembly order and canonical fragments so a model or mood change never drops character/lighting rules.

Assembly order for **image prompts**:
1. Framing & angle (`medium close-up shot, low angle looking up`)
2. Composition & camera geometry (`rule of thirds, subject left third, 50mm lens, natural perspective, T2 aperture, shallow depth of field`)
3. Subject canonical identity + costume variant + scene continuity modifiers (`Ada ... olive trench coat, rain-soaked lapel ...`)
4. Action & performance (`gazes at the brass pocket watch, jaw tight, restrained grief`)
5. Other cast / spatial blocking (`elderly ferryman out of focus at frame right`)
6. Setting / environment plate context (`rainy train platform at night, sodium lamps reflecting on wet concrete, steam from locomotive`)
7. Lighting & atmosphere (exact LightingSpec phrases + Kelvin + contrast ratio)
8. Mood & visual style recipe (medium, film stock, grain, palette words)
9. Provider-specific reference role instruction (only for multi-ref edit models that read instructions, appended as clear directive: e.g., `"Reference image 1 defines the character's face and identity. Reference image 2 defines the background location and architecture. Reference image 3 sets composition only."`).

For **motion/video prompts**:
1. Camera move + speed at start (`slow dolly push in`)
2. Duration and continuity lock (`5s continuous shot. Camera position and framing consistent with start frame.`)
3. Subject action with physical causality and micro-beats timed (`0–2s: she turns the watch over in her palm. 2–5s: her thumb stops on the cracked glass; her breath catches.`) — timestamped beats reduce model rushing.
4. Scale anchors where needed (`the robot stands about knee-high to a human`) — Flick's finding.
5. Identity & lighting preservation clause (`preserve exact facial identity and wardrobe from reference; keep light direction unchanged`).
6. Dialogue & audio cue block when supported (`Ada whispers (0:02.1–0:04.4): "It stopped at midnight."` with timing) or explicit audio input note.

Negative prompt (for ComfyUI / models supporting negative): combines project negative rules (`no text, no watermark, no subtitles, no extra fingers, no face morph` — project configurable so cartoon/anime projects can customize) + character-specific exclusions (e.g. `no beard, no blonde hair`) + shot-specific exclusions. Models without negative prompt parameter (e.g., GPT-Image API) get critical negative constraints rewritten into affirmative positive phrasing by the provider formatter.

### 10.2 Verified Blood reference code

This exact module was compiled and passed `blood test`, `blood check`, and `blood lint` (0 findings) on Blood 0.0.25. Coding agents can drop it into `core/` (namespace `core` or `flick_verify` — note `blood lint` requires public functions to be reachable from production `main` code, so wire the compiler into your prompt service before running the finish gate):

```blood
namespace flick_verify

@derive(Copy, Eq, Hash, std.Json, Show)
pub enum ShotSize { ExtremeWide, Wide, Full, MediumWide, Medium, MediumClose, CloseUp, ExtremeCloseUp, Insert }

@derive(Copy, Eq, Hash, std.Json, Show)
pub enum CameraAngle { EyeLevel, Low, High, Overhead, Dutch, OverShoulder, Pov, Aerial }

@derive(Copy, Eq, Hash, std.Json, Show)
pub enum CameraMove { Static, PushIn, PullOut, PanLeft, PanRight, TiltUp, TiltDown, TruckLeft, TruckRight, Orbit, Crane, Handheld }

@derive(Copy, Eq, Hash, std.Json, Show)
pub enum ShotStatus { Todo, InProgress, NeedsReview, Done }

@derive(Eq, std.Json)
pub struct CameraSpec {
    pub size: ShotSize = .Medium,
    pub angle: CameraAngle = .EyeLevel,
    pub move_kind: CameraMove = .Static, // `move` is a Blood keyword — do not name fields `move`
    pub focal_mm: u64 = 35,
    pub aperture_tenths: u64 = 28,       // T2.8 = 28, avoids floats
    pub camera_speed: str = "slow",
}

@derive(Eq, std.Json)
pub struct LightingSpec {
    pub key_direction: str = "camera left 45 degrees",
    pub quality: str = "soft diffused",
    pub color_temp_k: u64 = 4500,
    pub contrast: str = "low-key",
    pub practicals: str = "warm tungsten lamp behind subject",
}

@derive(Eq, std.Json)
pub struct ShotPromptInput {
    pub subject: str,
    pub action: str,
    pub style: str,
    pub world: str,
    pub cam: CameraSpec,
    pub light: LightingSpec,
}

pub fn size_words(size: ShotSize) -> str {
    match size {
        .ExtremeWide => "extreme wide establishing shot",
        .Wide => "wide shot",
        .Full => "full body shot",
        .MediumWide => "medium wide cowboy shot",
        .Medium => "medium shot",
        .MediumClose => "medium close-up",
        .CloseUp => "close-up shot",
        .ExtremeCloseUp => "extreme close-up macro shot",
        .Insert => "insert detail shot",
    }
}

pub fn angle_words(angle: CameraAngle) -> str {
    match angle {
        .EyeLevel => "eye-level",
        .Low => "low angle looking up",
        .High => "high angle looking down",
        .Overhead => "top-down overhead bird's-eye",
        .Dutch => "Dutch tilt canted angle",
        .OverShoulder => "over-the-shoulder shot",
        .Pov => "point-of-view subjective camera",
        .Aerial => "high-altitude aerial drone view",
    }
}

priv fn move_words(m: CameraMove) -> str {
    match m {
        .Static => "locked-off static tripod camera",
        .PushIn => "slow dolly push in toward subject",
        .PullOut => "slow dolly pull back revealing space",
        .PanLeft => "smooth pan left",
        .PanRight => "smooth pan right",
        .TiltUp => "tilt up",
        .TiltDown => "tilt down",
        .TruckLeft => "lateral truck left tracking",
        .TruckRight => "lateral truck right tracking",
        .Orbit => "smooth arc orbit around subject",
        .Crane => "crane boom rising shot",
        .Handheld => "subtle handheld documentary shake",
    }
}

priv fn lens_words(cam: CameraSpec) -> str {
    let fov = if cam.focal_mm <= 24 { "wide-angle perspective" } else if cam.focal_mm >= 85 { "telephoto compression" } else { "natural perspective" }
    "shot on ${cam.focal_mm}mm lens, ${fov}, T${cam.aperture_tenths / 10} aperture"
}

pub fn compile_image_prompt(input: ShotPromptInput) -> str {
    let cam = input.cam
    let light = input.light
    let framing = "${size_words(cam.size)}, ${angle_words(cam.angle)}"
    "${framing}: ${input.subject} ${input.action}. Setting: ${input.world}. Lighting: ${light.quality} key light from ${light.key_direction}, ${light.color_temp_k}K, ${light.contrast} contrast, ${light.practicals}. Camera/lens: ${lens_words(cam)}. Visual style: ${input.style}."
}

pub fn compile_motion_prompt(action: str, cam: CameraSpec, duration_ms: u64) -> str {
    "${move_words(cam.move_kind)} (${cam.camera_speed}), ${duration_ms / 1000}s continuous shot. Action: ${action}. One camera move only; keep subject identity and lighting direction unchanged."
}
```

Tested companion unit test (JSON round-trip included):

```blood
test "compiles director prompt and survives json roundtrip" {
    let cam = CameraSpec { size: .CloseUp, angle: .Low, move_kind: .PushIn, focal_mm: 50, aperture_tenths: 20 }
    let input = ShotPromptInput { subject: "Ada", action: "studies the brass watch", style: "1970s noir film grain", world: "rainy train platform at night", cam, light: LightingSpec {} }
    let p = compile_image_prompt(input)
    assert p.contains("close-up shot, low angle looking up")
    assert p.contains("50mm lens")
    assert p.contains("rainy train platform")
    let m = compile_motion_prompt(input.action, input.cam, 5000)
    assert m.starts_with("slow dolly push in")
    let json = std.json.encode(cam)
    let back = std.json.decode<CameraSpec>(json)?
    assert back.focal_mm == 50
    assert back.size == .CloseUp
}
```
*(In production code extend `lens_words` to format `aperture_tenths` with decimal point, e.g. `T2.8` instead of `T28` — handle `aperture_tenths % 10` and whole-stop trailing zero trim in a pure helper with unit tests.)*

### 10.3 Provenance record (stored on every `Take`)

`resolved_workflow_json` holds the exact ComfyUI API graph sent (after slot patching, before RunPod wraps it in `{"input": ...}`), plus:
- `workflow_template_id` and `version` (template semantic version + SHA-256 of canonical template file),
- `model_stack_json` (base checkpoint name + file SHA-256 manifest version from network volume manifest, text encoder, VAE, LoRA `[{path, weight}]`, ControlNet/IPAdapter weights),
- `seed` (`i64` unsigned-safe positive 63-bit value, user-visible and editable — re-roll button generates fresh seed via `std.sys.Random`; "Lock seed" toggle for controlled edits),
- `references_json` (ordered array `{ slot: "image_1"|"start_frame"|..., asset_id, sha256, edge_role }` — the `sha256` guarantees we know *exact bytes* referenced even if asset record metadata changed later),
- `prompt_segments_json` (every named segment + source entity version, so editing a character's costume in Act III highlights all shots in Act I whose prompt still references old `sheet_rev` — "Outdated reference version" badge!).

---

## 11. Generation Backend: ComfyUI on RunPod Serverless + External APIs

### 11.1 Unified generation service interfaces in Blood

All external media generation goes through Blood `service` interfaces (`service` / `layer` / `provide`) so business code declares `needs { gen.ImageGen }` (or `VideoGen`, `VoiceGen`) and never imports provider HTTP code directly.

Conceptual interface contract (exact Blood service syntax follows the guide rules — `needs`/`fails` on methods, layers in `gen` package):

- `service ImageGen` methods:
  - `submit(req: ImageGenRequest) -> GenHandle fails { GenError }`
  - `poll(handle: GenHandle) -> GenStatus fails { GenError }`
  - `cancel(handle: GenHandle) -> () fails { GenError }`
- `service VideoGen` — same 3 methods with `VideoGenRequest` (start/end frames, motion ref, duration, audio/lip-sync options).
- `service VoiceGen` — `speak(req: TtsRequest) -> GenHandle`, `clone_voice(req: VoiceCloneRequest) -> VoiceCloneResult` (sync for short clone ops or async job handle), `poll`, `cancel`.
- Production layers:
  - `ImageGen.RunPodComfy(endpoint_cfg)` — builds workflow from template, submits to RunPod endpoint.
  - `ImageGen.OpenAI`, `ImageGen.Gemini`, `ImageGen.Bfl` — external REST adapters.
  - `VideoGen.RunPodComfy` (Wan/LTX/Hunyuan etc. on ComfyUI), `VideoGen.HttpApi` (Kling/Seedance/Veo REST adapters).
  - `VoiceGen.ElevenLabs`, `VoiceGen.OpenAI`, `VoiceGen.RunPodTts` (F5-TTS/Chatterbox/XTTS on own pods).
- Test layers: `ImageGen.Stub` (pure scripted queue of canned `GenStatus` results — tests never touch network or GPU), plus `http.Client.Stub` for testing the real HTTP layer's request URLs, headers, JSON body, and error mapping.

`GenHandle` is stored immediately in `generations` table (`provider`, `provider_job_id` if sync/immediate, or internal job id for polled `/run` jobs). Business code never blocks a browser HTTP request thread waiting on GPU — `submit` returns in milliseconds after queue insert, and a **background scheduler + poller** advances job state, updating canvas nodes via WebSocket/SSE.

### 11.2 RunPod endpoint pools (separate endpoints per model/VRAM profile)

**Critical ComfyUI lesson:** putting Flux + SDXL + Wan + PuLID + ControlNet all on one endpoint forces model unload/reload on every job (massive latency + VRAM fragmentation OOMs). Partition RunPod Serverless endpoints by **model stack and GPU class**, so workers warm up one model family and stay resident:

| Pool name (env key) | Typical workloads | Suggested GPU class | Models / custom nodes | `min_workers` / `max_workers` | `idle_timeout` | `execution_timeout` |
|---|---|---|---|---|---|---|
| `image_fast` | Draft frames, sketches, fast concept thumbnails | RTX 4090 / L40S (24–48 GB) | Flux.1-schnell FP8, SDXL Lightning, Z-Image/SDXL turbo | `0` (prod `1` during shoot hours) / `16` | `5s`–`15s` (higher to reduce cold starts during active sessions) | `120s` |
| `image_hero` | Final frames, turnaround sheets, expression sheets | L40S / RTX 6000 Ada / A100 40–80GB | Flux.1-dev FP8 (or BF16), Flux Kontext / edit model | `0`–`1` / `12` | `30s` | `300s` |
| `image_ref_lora` | Character Reference, wardrobe swap, style transfer with LoRAs | L40S / RTX 6000 Ada (48GB) | Flux-dev + Redux/IPAdapter-Plus + PuLID/InstantID + character LoRAs | `1` (shared warm pool per active production) / `20` | `60s` | `300s` |
| `image_inpaint` | Clean-plate character inpainting, wardrobe mask edits, environment extension | L40S / RTX 6000 Ada | Flux Fill dev / SDXL inpaint + ControlNet | `0` / `10` | `30s` | `300s` |
| `video_i2v` | Animate key frames (4–10s clips), start+end frame interpolation | A100 80GB / H100 / RTX 6000 Ada (48GB for quantized GGUF) | Wan 2.2 I2V / Wan 2.1, HunyuanVideo, LTX-Video | `0` / `16` | `60s`–`120s` | `900s`–`1800s` (video gen is slow!) |
| `video_omni` | Multi-ref character video, motion-ref transfer, native audio video | H100 80GB / A100 80GB | Wan Animate / VACE / custom ComfyUI video pipelines | `0` / `8` | `120s` | `1800s` |
| `video_upscale` | Video/ frame upscale & frame interpolation (Bytedance/Ultimate SD Upscale, RIFE) | L40S / RTX 4090 | Upscale models + RIFE / GIMM-VFI | `0` / `8` | `30s` | `600s` |
| `audio_gen` | TTS/voice clone (F5-TTS/Chatterbox/XTTS), SFX/ambience (Stable Audio Open / MMAudio) | RTX 4090 / L40S (24GB) | Custom ComfyUI audio nodes OR dedicated Python handler | `0` / `10` | `60s` | `300s` |
| `audio_stems` | Split dialogue/music/SFX stems on imported audio/video | RTX 4090 (16–24GB) | Demucs / BS-RoFormer via custom worker handler | `0` / `6` | `60s` | `600s` |
| `qa_vision` | Face embedding cosine similarity, CLIP image embeddings for similarity search | L4 / RTX 4000 / A10G | InsightFace / ArcFace + OpenCLIP service | `0` / `8` | `60s` | `60s` |
| `lora_train` | Optional per-character/location LoRA training | A100 40/80GB / H100 | ai-toolkit or Kohya SS (custom serverless training worker — long jobs, use async `/run`) | `0` / `2` (user-triggered only) | `0s` | `7200s` |

**RunPod operational constraints agents MUST respect (write these into infra validation checks):**
1. **Network volumes are pinned to a single datacenter and mount at `/runpod-volume`.** An endpoint attached to a network volume in `US-KS-2` can only schedule workers on GPUs available in `US-KS-2`. If L40S is unavailable there, jobs sit `IN_QUEUE` forever despite `max_workers: 20`.
   - **Mitigation:** create **one network volume per primary datacenter** (or mirror models via S3 → worker entrypoint sync at boot), keep endpoint `allowed_cuda_versions`/GPU priority lists set to 2–3 interchangeable GPU SKUs available in that datacenter (e.g., `L40S,RTX6000Ada` fallback), and surface RunPod queue depth + `jobsInQueue` from `GET https://api.runpod.ai/v2/{endpoint_id}/health` into admin dashboard so stuck queues are visible. Health endpoint returns counts (`jobs.inQueue`, `jobs.inProgress`, `workers.idle`, `workers.initializing`, `workers.running`).
2. **Request body size limits:** RunPod `/run` and `/runsync` enforce request payload caps (commonly ~10 MB for `/run`, ~20 MB for `/runsync`, lower on some gateway paths). Sending 5 base64 4K PNG reference images easily exceeds 30 MB.
   - **Rule:** Blood uploads/keys all reference images in our own S3 bucket first (usually already there from canvas!). For RunPod, prefer:
     - `s3_url` outputs (set `BUCKET_ENDPOINT_URL`, `BUCKET_ACCESS_KEY_ID`, `BUCKET_SECRET_ACCESS_KEY`, `BUCKET_NAME` on endpoint env so worker uploads outputs to S3 and returns URLs instead of megabytes of base64).
     - For inputs, use a **thin custom worker wrapper** on top of `runpod-worker-comfyui`'s handler that accepts an extra optional field `input.image_urls: [{ "name": "ref_1.png", "url": "https://presigned..." }]` — downloads each URL into ComfyUI's `input/` folder before running `workflow` (about 20 lines of Python in a custom Dockerfile layer), referenced in workflow `LoadImage` nodes by `name`.
     - Fallback when using stock `runpod/worker-comfyui` image without custom wrapper: Blood worker downloads S3 object, downsizes reference to ≤1536px JPEG quality 85 via `image` package, base64-encodes into `input.images` (`{ name, image }` with raw base64 or data URI — worker accepts both), and asserts serialized request `< 8 MiB` before `/run` (shedding or shrinking refs if above budget, logging warning on generation record).
3. **Cold starts:** worker image should be pre-built and pushed to Docker Hub/GHCR (not rebuilt at cold start), base container starts fast; big models load from network volume (`/runpod-volume` read cache or local NVMe cache `/tmp/models` synced once per worker lifetime — custom entrypoint copies hot `.safetensors` from network volume to local disk if faster, avoiding repeated network mount reads). Keep `min_workers = 0` overnight to save money and provide a **"Warm up pools"** button on project dashboard before a heavy shooting session that sends a tiny warm-up ping job to each selected pool.
4. **Workflow export format:** ComfyUI's **API format** (`Workflow → Export (API)` — a JSON object keyed by node ID strings `"6"` with `"class_type"` and `"inputs"`), **never** the UI canvas workflow JSON (which has `nodes`/`links` arrays and cannot be POSTed to `/run`). Enforce validation in `blood` template registry tests: every workflow template JSON must be an object whose values each have `class_type` and `inputs`.

### 11.3 Verified RunPod request/response structs in Blood

These structs match `runpod-worker-comfyui` **v5.0.0+** output (`output.images` array of `{filename, type, data}` with `type` = `"base64"` or `"s3_url"`, plus `delayTime` and `executionTime` on the RunPod envelope). They were compiled and JSON round-trip tested with `blood test`, `blood check`, and `blood lint` (0 findings) on Blood 0.0.25:

```blood
namespace flick_verify

@derive(Eq, std.Json)
pub struct RunPodInputImage {
    pub name: str,
    pub image: str,
}

@derive(std.Json)
@std.Json(rename_all: "camelCase")
pub struct RunPodComfyInput {
    @std.Json(raw)
    pub workflow: str,
    @std.Json(omit_empty: true)
    pub images: Vec<RunPodInputImage>,
}

@derive(std.Json)
pub struct RunPodRunBody {
    pub input: RunPodComfyInput,
}

@derive(std.Json)
@std.Json(rename_all: "camelCase")
pub struct RunPodOutputImage {
    pub filename: str,
    @std.Json(rename: "type")
    pub kind: str,
    pub data: str,
}

@derive(std.Json)
pub struct RunPodOutput {
    pub images: Vec<RunPodOutputImage>,
}

@derive(std.Json)
@std.Json(rename_all: "camelCase")
pub struct RunPodJobReply {
    pub id: str,
    pub status: str,
    pub output: Option<RunPodOutput> = .None,
    pub delayTime: Option<u64> = .None,
    pub executionTime: Option<u64> = .None,
}
```

Round-trip test (verified):

```blood
test "runpod v5 response decodes s3 urls and execution time" {
    let raw = r#"{"id":"sync-1","status":"COMPLETED","delayTime":120,"executionTime":3400,"output":{"images":[{"filename":"a.png","type":"s3_url","data":"https://s3.example/a.png"}]}}"#
    let reply = std.json.decode<RunPodJobReply>(raw)?
    assert reply.status == "COMPLETED"
    assert reply.executionTime == .Some(3400)
    let out = reply.output.unwrap_or(RunPodOutput { images: [] })
    assert out.images[0].kind == "s3_url"
    let body = RunPodRunBody { input: RunPodComfyInput { workflow: r#"{"6":{"class_type":"CLIPTextEncode"}}"#, images: [] } }
    let encoded = std.json.encode(body)
    assert encoded.contains("\"workflow\":{\"6\"")
}
```

Notes for `gen/runpod.blood` built on these:
- Add `webhook: Option<str>` field with `@std.Json(omit_empty: true)` on a wrapper struct (RunPod `/run` accepts top-level `"webhook": "https://..."` URL) — verify against `worker-comfyui` README's webhook note and RunPod docs.
- `RunPodRunBody` above wraps `workflow` via `@std.Json(raw)` so it embeds the patched workflow JSON object verbatim without double-quoting (verified in the round-trip test: output contains `"workflow":{"6"` not an escaped string!).
- `status` strings from RunPod: `IN_QUEUE`, `IN_PROGRESS`, `COMPLETED`, `FAILED`, `CANCELLED`, `TIMED_OUT`. Map unknown status strings to `GenError.Protocol("unknown status ...")` via explicit `if/else` or exhaustive check (don't panic on unexpected upstream values).
- On `COMPLETED`: check `output.errors` if present (add `errors: Vec<str>` default `[]` to `RunPodOutput` with `@std.Json(omit_empty: true)` when constructing empty default, or a separate decode struct with defaults — remember non-defaulted `Vec` fields in Blood JSON decode must be present in incoming JSON; RunPod omits `errors` on clean success, so give it a default `= []`). For every `images` item with `kind == "s3_url"`, download/verify bytes via pre-signed GET or S3 API, compute sha256 and pixel dimensions (`image.inspect`), store under canonical app S3 key `projects/{pid}/takes/{take_id}/{index}.{ext}` so we are immune to RunPod temp bucket lifecycle deletion. For `kind == "base64"`, decode base64 and write bytes to S3 directly.

### 11.4 Workflow Template Engine (safe, deterministic ComfyUI graph patching)

LLMs and users never write raw ComfyUI node graphs at runtime. A template author builds a workflow in ComfyUI visually, tests it, exports **API JSON**, and checks it into `workflows/templates/<template_id>/<version>/`:

```text
workflows/templates/
  flux_txt2img_base/
    v1/
      workflow.api.json
      manifest.toml
  flux_char_ref_redux_pulid/
    v1/
      workflow.api.json
      manifest.toml
  flux_clean_plate_inpaint/
    v1/
      workflow.api.json
      manifest.toml
  sketch_to_frame_scribble/
    v1/
      workflow.api.json
      manifest.toml
  change_angle_view/
    v1/
      workflow.api.json
      manifest.toml
  wan_i2v_start_end/
    v1/
      workflow.api.json
      manifest.toml
  wan_omni_audio_lipsync/
    v1/
      workflow.api.json
      manifest.toml
  turn_sheet_3view/
    v1/
      workflow.api.json
      manifest.toml
```

**`manifest.toml` defines named logical slots → JSON Pointer paths in `workflow.api.json`:**

```toml
template_id = "flux_char_ref_redux_pulid"
version = 1
pool = "image_ref_lora"
class_type_expectations = [
  { node = "6", class_type = "CLIPTextEncode" },
  { node = "27", class_type = "KSampler" },
  { node = "30", class_type = "LoadImage" },
]

[capabilities]
supports_seed = true
supports_negative = true
supports_character_lora = true
max_identity_refs = 3
supports_start_frame = false
supports_end_frame = false
min_width_multiple = 16
max_pixels = 2073600       # 1920x1080 ceiling; 2MP default cap to prevent VRAM OOM

[slots.prompt_pos]         # JSON Pointer (RFC 6901) into workflow.api.json
pointer = "/6/inputs/text"
type = "str"
required = true

[slots.seed]
pointer = "/27/inputs/seed"
type = "i64"
required = true

[slots.steps]
pointer = "/27/inputs/steps"
type = "i64"
required = true
min = 4
max = 50
default = 28

[slots.ref_image_0]
pointer = "/30/inputs/image"   # LoadImage filename string patched AFTER image uploaded
type = "str"
required = false               # if null/missing optional ref, template post-rule bypasses or uses placeholder black node per manifest rule
```

`slots` in manifest also handle **optional reference pruning**: ComfyUI graphs fail if a `LoadImage` points to a nonexistent filename. So optional reference groups in `manifest.toml` declare `group_id` (e.g., `identity_slot_2`) with a list of node IDs to **delete or bypass** when that reference isn't supplied (and a `bypass_list` of dependent nodes that must have their input link re-pointed or removed). Simpler and safer initial rule for v1 templates: build fixed-cardinality variants or use **ComfyUI built-in bypass/mute convention + explicit `prune_rules` in manifest** declaring exact node IDs to remove and replacement link strings (e.g. `rewire: { "/52/inputs/model": ["27", 0] }`) — deterministic, unit-testable, no guessing.

Patching algorithm in Blood (`gen/comfy_templates.blood`):
1. Parse `workflow.api.json` text into JSON AST (`std.json` parser — never string-replace because prompt text can contain quotes, braces, or strings matching node IDs).
2. For each bound slot `(name, JsonPointer, value)`, walk object/array tokens by path segments (`6` → object key `"6"`, `inputs` → key, `text` → key) and set scalar value (string for prompt/image filename, integer for seed/steps/width/height — check ComfyUI expects ints for `width`/`height`/`seed`/`steps`, floats for `cfg`/`denoise`/`strength`).
3. Validate every `class_type_expectations` node still has matching `class_type` (guards template version drift).
4. Apply `prune_rules` for unsupplied optional refs (delete nodes + rewire listed consumer inputs) and assert every remaining input link `["N", output_index]` refers to an **existing node ID `N`** in the pruned map — *a 10-line post-patch invariant that catches 100% of dangling ComfyUI link errors before submitting a job!*
5. Serialize AST back to JSON string → embed via `@std.Json(raw)` into `RunPodComfyInput`. Save exact serialized string on `takes.resolved_workflow_json`.

### 11.5 Job lifecycle, scheduling, retries, and cost control

**States:** `staged` → `awaiting_approval` (if required by approval mode) → `approved` → `queued` → `dispatching` → `in_flight` → `succeeded` | `failed` | `cancelled`.

1. **Staging:** creating a `gen_*` node on canvas (by user click or agent tool `stage_image_generation`) writes `generations` row `state='staged'` + placeholder `takes` row `status='staged'`. Nothing is submitted to RunPod yet. Placeholder appears on Scene Canvas in story position with dashed border and **Run** button showing exact estimated cost. Agent tool edits to a staged node use `PATCH /generations/{id}` (`Edit action` — updates prompt/model/refs in place, never creates duplicate nodes).
2. **Approval check** (enforced in Blood code, never by LLM prompt alone):
   - Mode `Manual`: all `spend` jobs wait for approval.
   - Mode `Auto`: `video` jobs and jobs with `estimated_cost_usd >= project.video_approval_threshold` (default $0.25) wait; cheap stills under threshold auto-run.
   - Mode `Autopilot`: all `spend` jobs auto-run within workspace/project **spend cap** (`project.daily_spend_limit_micros` and `auto_run_per_batch_limit` — hard circuit breakers), still **never auto-delete** assets/canvas nodes/scripts.
   - Deletions always require explicit user confirmation (even in Autopilot — matches Flick).
3. **Cost estimation before enqueue:**
   - ComfyUI on RunPod: `estimated_cost = (gpu_rate_per_sec * expected_execution_seconds + cold_start_buffer_sec * gpu_rate_per_sec * (is_pool_cold ? 1 : 0)) + network_overhead`. Read live `gpu_rate_per_sec` from a config table (`RUNPOD_GPU_RATES_JSON`, defaults from RunPod public pricing, user-overridable; user edits rates when RunPod prices change). Expected seconds per template stored in `manifest.toml` measured from benchmark runs on target GPU.
   - External API: price table per `(provider, model, resolution, quality, n_images, duration_s)` stored in versioned config (never hardcoded stale numbers without a single source file — keep `gen/pricing.blood` table with effective date + config override).
4. **Atomic credit/budget hold:** before moving to `queued`, inside one `sql.tx_write` transaction:
   - insert `credit_ledger` debit hold row (or USD budget hold), check remaining workspace/project budget (`SUM(delta_credits)` balance cannot go negative unless workspace allows postpaid overage), and update `generations` state to `queued`.
   - Unique `idempotency_key` (`client generated UUID` per Run click or agent batch item) means double-clicking Run or retrying an agent tool never double-spends.
5. **Dispatcher (background loop in `worker` binary):**
   - Claims due `queued` rows in small batches using `SELECT ... FOR UPDATE SKIP LOCKED` on Postgres (wrapped in `sql.tx_write` with raw SQL via `sql"..."` — mark dialect-specific lock SQL in pg-only repo function; SQLite dev uses single-process claim via state CAS `UPDATE ... WHERE state='queued'` checking rows-affected == 1).
   - Enforces per-pool concurrency caps (e.g., max in-flight `video_i2v` jobs = `max_workers` budget set in app config, default 16; per-project concurrent video jobs default 3, images default 12).
   - Submits via `http.Client` (`http.ClientRequest.post(url).with_bearer(api_key)?` — note `with_bearer` returns `ClientRequest` and can `fail InvalidHeader`, so handle/propagate `http.InvalidHeader` in `fails` row, `.with_json(body)` non-failing, `.with_timeout(http.ClientTimeout { connect_ms: 10000, headers_ms: 30000, total_ms: 120000 })`, `.with_max_response_bytes(32 * 1024 * 1024)` because base64 fallback images can be tens of MB — or even better pass S3 URLs so bodies stay small). Note: verify `ClientTimeout` field defaults via `blood show http.ClientTimeout` when writing `gen/runpod.blood`.
   - Uses `http.Client.execute_all(reqs, max_in_flight)` for batching status polls (`GET /status/{id}` for N running jobs) efficiently from one task instead of spawning thousands of pollers.
6. **Webhook + poller dual safety:**
   - Submit with `webhook = "https://app.internal/webhooks/runpod/{webhook_token}"` (per-workspace random unguessable token stored hashed, or HMAC-signed path).
   - On webhook POST: parse `RunPodJobReply`, look up `generations` by `id` (`provider_job_id`) — **never trust webhook payload as authoritative on its own**: trigger (or enqueue high-priority poll for) a `GET /status/{id}` call to RunPod API with our Bearer key and apply state transitions only from that verified response. This prevents anyone who learns a URL from forging `COMPLETED` jobs or injecting fake S3 URLs. Rate-limit webhook endpoint via `ratelimit`.
   - Poller fallback runs every 5s for jobs `in_flight` older than 10s (staggered so no thundering herd), and reconciles stuck `IN_QUEUE` jobs with exponential poll intervals (10s → 30s → 60s), alerting on stuck queue > 5 min (surface RunPod `/health` worker counts to admin).
7. **Retries & circuit breaker:**
   - Retryable: HTTP 429 (respect `Retry-After` header — parse via `http` helpers), 500/502/503/504, network timeout, `WORKER_ERROR` / worker OOM restarts (retry max 2 times; second OOM auto-reduces resolution or batch size via manifest fallback policy only if user enables `auto_downscale_on_oom`, otherwise fail cleanly with actionable message "Reduce resolution or switch endpoint to A100 80GB").
   - Non-retryable: prompt flagged by moderation (`flagged` / `safety`), invalid workflow (`Syntax`/`bad input` 400), missing model file on network volume (`Value not in list` from ComfyUI validation error string — classify and show exact missing checkpoint path to admin!), credit/budget exhausted. Use `schedule` package retry policy with jitter; never blind-retry non-idempotent paid API calls without provider idempotency keys (`OpenAI-Idempotency-Key` header or internal dedupe table).
   - Circuit breaker per RunPod endpoint: if >50% of last 20 dispatches failed with infra errors, pause dispatch for that endpoint for 60s and show banner "RunPod pool image_hero is degraded" rather than burning retries on 200 queued jobs.
8. **On completion:** download/verify media to canonical S3 key → generate derivatives asynchronously (`256w` and `512w` WebP thumbs via Blood `image` package, video `480p` faststart MP4 proxy + 4s/4s sprite or filmstrip JPEG via `ffmpeg`, audio waveform peaks JSON + 16kHz mono PCM preview via `audio` package / `ffmpeg`) → insert `takes` metadata (`succeeded`), update `shot.selected_*_take_id` according to shot's `selection_modes_json` for that slot kind (`auto_newest` advances selection; `lock_approved` keeps the pinned take) → settle credit ledger hold to actual cost (refund difference immediately) → update generation `state='succeeded'` → emit `outbox_events` (`take.ready` + `job.progress`) → WebSocket/SSE pushes thumbnail URL to browser so the node fills in live on its Scene Canvas and Storyboard row.
9. **Failure path:** mark take `failed` with human-readable `error_message` + `provider_error_code`, release full credit/budget hold to `credit_ledger` (net cost $0 to user for failed generations — standard Flick-like behavior and user-friendly for self-hosted budgets), keep failed take visible in Take drawer ("failed — prompt too complex / VRAM" with one-click **Retry with same seed** or **Lower res & retry**) and keep staged node on canvas.

### 11.6 External Image & Video APIs (alongside RunPod)

Implement behind the same `ImageGen` / `VideoGen` service layers, selected per node from unified Model Picker. Model Picker shows per-model capability matrix from `gen/models_registry.blood` (exact table fields in `specifications.md`):

- **OpenAI Images (`ImageGen.OpenAI`):**
  - Text-to-image: `POST https://api.openai.com/v1/images/generations` JSON `{ model, prompt, size, quality, n, background? }`.
  - Multi-ref edit / Character Reference: `POST https://api.openai.com/v1/images/edits` **multipart/form-data** (`image[]` file parts for each reference image, `prompt`, `model`, `size`). Build multipart body in Blood `std.bytes.Bytes` with random boundary and `.with_header("Content-Type", "multipart/form-data; boundary=...")?.with_bytes_body(move body)`; use `.with_bearer(api_key)?`. Max 10 refs on models that support it (verify per model ID in registry config — make max_refs configurable, never hardcode model names in UI logic).
  - Response `data[]` holds `b64_json` or `url` (handle both).
- **Google Gemini image / Nano Banana family (`ImageGen.Gemini`):**
  - `POST https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent` with `x-goog-api-key` header (or query key — header safer against URL logs) and `contents: [{ role: "user", parts: [{ text: prompt_with_ref_roles }, { inline_data: { mime_type, data: base64 } }, ...] }]` + `generationConfig: { responseModalities: ["TEXT","IMAGE"], imageConfig?: { aspectRatio, imageSize } }` — make field casing match Gemini REST (`inlineData`, `mimeType`, `responseModalities` — use `@std.Json(rename_all: "camelCase")` like RunPod structs!). Decode `candidates[0].content.parts[]` inlineData back out.
  - Strength: up to 9–10 references, strong character consistency and multi-image placement ("place character from Image 1 into location from Image 2"). Use for Character Reference node type by default when configured.
- **BFL Flux API (`ImageGen.Bfl`):**
  - Async pattern: `POST https://api.bfl.ai/v1/{endpoint_slug}` with `x-key` header → returns `{ id: request_id }` → poll `GET https://api.bfl.ai/v1/get_result?id=...` until `status == "Ready"` → `result.sample` URL (expire URLs quickly — download to S3 immediately!). Fits our existing poll loop cleanly.
- **External Video APIs (`VideoGen.HttpApi`):**
  - Adapters for Seedance (BytePlus/Volcengine Ark content generation tasks API), Kling (official API JWT or third-party provider — if JWT uses `std.crypto` HMAC/HS256, flag unaudited crypto caveat and support via gateway proxy or self-hosted sidecar signer), Veo (Gemini/Vertex long-running operation `:predictLongRunning` + `operations/{id}` poll). Because JWT signing in `std.crypto` is flagged pre-alpha by Blood, prefer providers with static API key headers or route JWT-based APIs through a tiny vetted signing sidecar on localhost — documented explicitly in security notes.
- **Universal capability registry** (`ModelInfo` struct):
  - `id`, `label`, `provider`, `kind` (`image_t2i | image_edit | character_ref | change_angle | video_i2v | video_t2v | omni_ref | tts | voice_clone | sfx | music`), `max_identity_refs`, `max_total_refs`, `supports_negative_prompt`, `supports_seed`, `supports_start_frame`, `supports_end_frame`, `supports_motion_ref_video`, `supports_audio_ref`, `supports_native_audio`, `supported_durations_ms: Vec<u64>`, `supported_resolutions: Vec<str>`, `allowed_aspect_ratios: Vec<str>`, `min_est_cost_usd_micros` / `max_est_cost_usd_micros` (shown in dropdown range like Flick), `is_draft_variant`, `finish_model_id` (for Draft → Finish upgrade button that re-runs same prompt/refs/seed on the final model).
  - **Rule:** UI controls (Start Frame slot, End Frame slot, Seed input, Negative Prompt field, Audio reference input, Duration slider options) render only when `ModelInfo` enables them — directly implementing Flick's model-family behavior and preventing users submitting invalid inputs.

---

## 12. Audio & Acting System (Imported or Recorded, Voice, Lip-Sync, Sound)

Audio is a first-class citizen on the Scene Canvas, Storyboard (`Sound` and `Dialogue` columns), and Timeline — never an afterthought bolted on at export.

### 12.1 Audio object model

- `AudioItem` (editable logical slot) + `Take(kind='audio')` (one recorded or generated performance take). A script dialogue line can have many takes from many voices (actor's own recorded voice, cloned character voice, scratch temp voice, foreign-language dub).
- Kinds (`AudioKind`): `dialogue`, `voiceover` (narration), `ambience` (room tone, rain, train clatter loop), `sfx` (door slam, watch tick, gunshot), `foley` (footsteps on gravel, fabric rustle, cup on saucer), `music` (score cue, motif per character — character leitmotif tag in `Character` bible!), `acting_ref` (live-action actor's scratch performance recorded to drive lip-sync & facial expression timing in video models, not necessarily in final mix — flag `is_scratch_audio: bool` so exporter knows to mute it when final dub replaces it!).
- Fields per dialogue audio take: `script_line_id`, `character_id`, `voice_profile_id`, `duration_ms`, `sample_rate`, `lufs_i` (integrated loudness measured via Blood `audio` package!), `true_peak_db`, `transcript` (optional STT verification for generated TTS — checks spoken words match script line; mismatched TTS flagged `transcript_mismatch` so wrong TTS words are caught before video lip-sync!), `delivery_note`.

### 12.2 Recording in browser (Studio Recorder drawer & modal)

- **Two modes:**
  - **Director quick memo:** mic button in chat box or canvas toolbar — record voice instruction to the agent ("Agent, make shot 12 darker and have Ada whisper"), or scratch audio note pinned on Scene Canvas. Speech-to-text transcription via `SttProvider` (`ElevenLabs Scribe` or `OpenAI Whisper` `/v1/audio/transcriptions` or local Whisper on RunPod) inserts text with audio attachment.
  - **Line-by-Line Acting Recorder (Teleprompter Studio):** opens a focused panel for one scene's dialogue (or one character's lines across the scene / across an act for batch ADR!):
    - Left: script lines filtered by speaker (`All speakers` or select character), current line highlighted big with character cue, `Parenthetical` direction above, previous/next lines dimmed for context, `Delivery note` editable (`soft, breathless, close to mic, slight rasp`).
    - Controls: `Count-in` (1 bar click at project tempo or 3-2-1 beep), `Pre-roll` (0.5s ambient handles), `Loop` toggle (keeps rolling new takes every N seconds — classic ADR loop recording!), `Punch-in on selected line` (click a line → start recording immediately at that line), keyboard shortcuts (`R` start/stop take, `Space` playback selected take, `←/→` prev/next line, `1..9` compare last 9 takes).
    - Capture path: Web Audio API `AudioWorkletNode` capturing raw float PCM at `48 kHz` (mono or stereo toggle) — encodes uncompressed 24-bit PCM WAV in browser (or Float32 raw posted to server and encoded via Blood `audio` package which supports 32-bit IEEE float WAV decode + 24-bit PCM encode!). Also fallback `MediaRecorder` (webm/opus) converted on ingest by `ffmpeg` to canonical WAV 48kHz master + Ogg/Opus or AAC browser preview. Raw uncompressed master avoids double-lossy encoding when models need clean speech!
    - Live meter (peak/RMS in dBFS with red clip indicator at `-1 dBFS`, target speaking level `-18` to `-12 dBFS` peaks), noise gate hint, mic device selector (`enumerateDevices`), input gain slider.
- **Import audio & video:**
  - Drag audio files (`wav`, `mp3`, `flac`, `m4a`, `aac`, `ogg`, `aiff`) or video files (extract dialogue/acting track via `ffmpeg -vn -ac 1 -ar 48000`) onto Scene Canvas or `Audio` button.
  - Server ingest runs Blood `audio` decoder where WAV, else `ffmpeg` to normalized 48kHz WAV master, measures loudness with Blood `audio` LUFS analyzer, runs VAD (`vad.blood` / `SpeechFramer` from `pkg/audio`!) to detect line boundaries — **auto-slice a single recorded voiceover session into per-line audio takes** matched against script lines via STT + fuzzy diff! (Feature: *"Import one long voice take and auto-split to script lines"* — massive time-saver for a storybuilder/director recording all dialogue in one pass.)

### 12.3 Voice assignment, cloning, and TTS generation

- `VoiceProfile` types: `builtin` (provider library voice with preview sample + tags: gender presentation, age, accent, timbre, tone — searchable & filterable), `cloned` (user-cloned voice), `designed` (generated from text description of voice, e.g. "weathered gravelly bass, slow cadence, slight northern accent" — via providers/models supporting voice design, e.g. ElevenLabs Voice Design or prompt-conditioned TTS on RunPod).
- **Cloning flow (mirrors Flick's + consent hardening):**
  - Sources: Upload audio/video (≥10s speech enforced — Blood `audio` VAD counts speech seconds and rejects `<10s` with message `"Need at least 10s of clear speech (30–60s recommended); found 6.2s"`), Select from canvas (pick audio nodes), Record microphone (live speech-length meter shows progress toward 10s and sweet spot 30s), or Generate from text (voice design).
  - Mandatory unchecked checkbox: *"I confirm I have the right and consent to clone this voice, and this is not an unauthorized celebrity/public figure voice."* Saving requires checking it → writes immutable `voice_consents` row (`user_id`, `timestamp`, sample sha256 hashes, exact attestation string). Both stored and re-verified if re-cloning.
  - Preview before saving (TTS synthesizes sample sentence `"The last ferry leaves at midnight."` in the candidate voice — plays inline before `Save voice` commits).
  - Voice slots quota per workspace (configurable in self-hosted mode; default unlimited or plan-based in SaaS mode). Removing a voice sets `voice_profile.deleted_at` (soft delete); lines assigned to it show badge `"Voice removed — choose another voice"` and refuse to run until reassigned (exact Flick behavior).
- **Voice consistency rule:** each Character has one default `voice_profile_id` per language. Any new dialogue TTS defaults to that voice; `CharacterSceneState` or scene-level override only when story demands (flashback child voice, hallucination echo, radio filter effect — applied as post-processing DSP preset tag, e.g. `radio_bandpass` or `intercom` filter applied via Blood `audio` SVF filters or ffmpeg `highpass`/`lowpass`/`acompressor` on render!). Include built-in **voice filter effects** (`radio`, `phone`, `intercom`, `interior_car_muffled`, `megaphone`, `deep_reverb`) implemented via `audio` DSP (`LadderFilter`, `Convolver` for room reverb!) — unique advantage of having `pkg/audio` in pure Blood.

### 12.4 Connecting audio to acting and lip-sync

- Connect `audio` node to a `gen_video` node with edge `role = "audio_ref"` (or attach inside Generation node panel `Dialogue Audio` slot).
- Two paths depending on model capability:
  - **Native audio & speech video models** (Seedance 2.5 / Veo 3.1 / Kling with native audio / Wan audio variants — via external API or ComfyUI native-audio workflows on RunPod): pass dialogue script text + delivery note + speaker voice sample/character ref + audio clip if model accepts it; prompt compiler writes lines with timing (`0:01.5–0:04.2 Ada: "..."`). Note per Flick's guide: write what happens **before** and **after** the line so mouth/expression acts around speech.
  - **Silent first, lip-sync pass second (recommended controllable studio pipeline):**
    1. Generate base performance video clip from `start_frame` + `motion_ref` / motion prompt (without speech motion constraints, just facial emotion & eye direction toward scene partner).
    2. Run dedicated **Lip-Sync workflow** on RunPod (`video_omni` or `lipsync` pool: e.g., LatentSync / MuseTalk / Sonic / SyncNet-style ComfyUI workflow) taking `base_video` + `dialogue_audio_wav` → produces mouth-synced video preserving head motion and lighting better than re-rolling the whole generation!
  - UI toggle on `gen_video` node: `Dialogue mode: ( ) Native model audio  (•) Generate silent performance → Lip-sync pass`. Keeps failed lip-sync from destroying a great camera performance — re-run only lip-sync pass (cheap, fast on GPU) without regenerating video!
- **Acting direction for image & video models:**
  - Per-shot `acting_json` per cast member: `objective` (what character wants in beat), `obstacle`, `tactic` (charm, threaten, deflect, conceal), `emotion_surface` vs `subtext` (express what audience sees vs what character hides — e.g., surface: calm smile; subtext: terrified), `micro_expression` (`eyes dart to door before answering`, `jaw tightens`, `swallows hard`), `body_business` (`turns ring on finger`, `wipes condensation off glass`, `stands abruptly then forces self back into chair`), `gaze_target` (character or prop ID — feeds both prompt wording and blocking eyeline check), `stillness_level` (models over-act when prompt lists 10 gestures — director tool enforces **"One primary physical action per shot"** rule via `ActionComplexityCheck` linter badge: `✓ Single clear action` or `⚠ 3 actions packed into 4s — simplify or extend duration`).

### 12.5 Sound design: ambience, SFX, foley, music, stems

- Scene `Soundscape` template (auto-generated on Scene Canvas as an audio strip):
  - `Ambience bed` (loopable 10–30s environmental texture matched to Location + time_of_day + weather, crossfaded at edges via `pkg/audio` crossfade or loop bounce),
  - `Spot SFX / Foley cues` attached to script timestamps or shot start frames (linked to action words in `script_lines` — agent `Sound Designer` proposes cues for `door closes`, `footsteps approach`, `train whistle`, `glass shatters`),
  - `Music / Score` (mood + key/BPM + leitmotif tag; loopable bed via `pkg/audio` `LoopSpec`/`bounce_loop` for procedural temp score, or external/RunPod music gen for rich score; `duck under dialogue` sidechain compression — Blood `audio` LUFS/VAD-driven envelope generator computes music ducking automation curve from dialogue audio waveform VAD! Pure Blood DSP → generates volume keyframes on Music track automatically under speech — huge NLE feature, matches Flick's keyframed music dipping but automated).
- **Split into stems** (matching Flick's `Split into stems`): select any audio or video node → `Audio → Split into stems` → RunPod `audio_stems` endpoint (Demucs / BS-RoFormer) returns `vocals` (dialogue), `music`, `drums/bass/other` or `sfx` stems as separate `audio` nodes placed neatly below source in a section, wired to replace original clip on timeline if user clicks **Use stems** (or mute original and insert stems on parallel tracks — non-destructive!).

---

## 13. Timeline, Keyframes, Animatics, and Export

### 13.1 Exact timebase via Blood's `timeline` package

Use `timeline` (`caps: []`, zero FFI) rather than hand-rolled float seconds:
- Frame-exact math: `timeline.frame_to_ns(frame, timeline.Fps(fps_num))` (and den handling via project `Timebase` for 23.976 = `24000/1001`), `timeline.ns_to_frame`, `timeline.total_frames_for`, `timeline.ShotWindow`, `timeline.EditClock`, `timeline.TimeRamp` for speed ramps (`TimePin` monotone curves for non-linear retiming).
- Project frame rate set at project creation (default `24` fps; support `23.976` via rational `24000/1001`, `25`, `29.97` = `30000/1001`, `30`, `60`); timecode display `HH:MM:SS:FF` computed by integer frame math.

### 13.2 Timeline scopes and tracks

Three timeline scopes, all stored identically (`timelines.scope`: `scene | act | project`):
1. **Scene Timeline (Animatic / Scene Cut):** every Scene Canvas has a collapsible bottom **Timeline strip** (just like Flick's canvas Player + timeline strip) plus full Video Editor tab. **Auto-edit scene** (`Auto edit` button) lays out shots in `ordinal` order using `In use` video take if present, else `In use` frame take held for shot's `duration_ms` (animatic mode — still panels moving with keyframe push + dialogue audio + ambience!). This means directors can watch a **fully voiced animatic of an entire Act with zero video-generation spend**, judge pacing, trim shots, re-record lines, and only then click **Generate approved video clips**!
2. **Act Timeline:** concatenates scene cuts (references scene timelines or materializes flattened clips with `scene_id` tag — materialize flattened snapshot for easy cross-scene J/L cut editing, with `Rebuild from scene cuts` button preserving manual overrides flagged `manual_override = true`).
3. **Master Film Timeline:** full movie assembly across all Acts (filtered play/seek by Act).

**Tracks:**
- `main_video` (Magnet track — ripple closes gaps on reorder/delete when magnet on, matching Flick's main-track magnet),
- `overlay_1`, `overlay_2` (B-roll / insert overlays / VFX plates with alpha/opacity),
- `dialogue` (per-speaker color-coded clips — one or multiple dialogue tracks for overlapping speech),
- `voiceover`,
- `sfx` (multiple lanes for simultaneous effects),
- `ambience` (bed tracks),
- `music` (Music track),
- `title` (text & motion title clips — presets: Lower Third, Chapter/Act Card (`ACT I`), Opening Title, End Credits crawl, Location stamp (`BERLIN — 1968`), Handwritten note overlay),
- `subtitle` / captions (generated from dialogue lines aligned to dialogue audio clips via STT timestamps or known line timing offsets; export `.srt` / `.vtt` sidecar + burn-in option!).

**Clip operations:** Trim (drag edges with ripple option), Split at playhead (`S`), Razor (`C`), Delete left/right of playhead (`Q`/`W` — ripple on magnet track), Move/drag with **snapping** (`N` toggle, `Alt` hold to bypass temporarily — snaps to clip edges, playhead, markers), speed change (constant rational speed `speed_num/speed_den` with pitch-preserving audio flag or pitch-shift via Blood `audio` `psola_shift`/`phase_vocoder_pitch_shift` for non-integer rate artifacts!), Reverse clip, Volume dB + fades in/out (linear or equal-power crossfade curves), Transitions (`cross_dissolve`, `fade_to_black`, `fade_from_black`, `dip_to_white`, `whip_cut`, `wipe`), Detach audio (`Detach Audio` creates linked audio clip on `dialogue`/`sfx` track with link group ID so moving video clip optionally moves linked audio unless unlinked — standard NLE linked-selection toggle `Shift+L`), Flip horizontal/vertical, Crop / Scale / Position / Rotation / Opacity, Color & LUT (`Properties / COLOR` tab: exposure, contrast, saturation, temperature shift, tint, LUT file `.cube` reference applied in render via `ffmpeg lut3d` filter, project color preset).

### 13.3 Keyframes (matching Flick's exact semantics)

- Keyable properties: `position_x`, `position_y`, `scale`, `rotation_deg`, `opacity`, `crop_left`, `crop_top`, `crop_right`, `crop_bottom` (video/image); `position_x`, `position_y`, `scale`, `rotation_deg`, `opacity` (titles); `volume_db` (video & audio).
- **Source-footage anchoring (critical rule from Flick's keyframe doc):** store `keyframes.source_time_ns` relative to **source footage in-point** (not timeline position). Consequences (implement in `core/edit.blood` pure functions with tests):
  - Trimming clip start (`source_in_ns` increases) shifts keys' timeline appearance automatically because keys stay glued to footage moments; keys before new `source_in_ns` remain stored (hidden) and reappear if user extends clip back out — exact Flick behavior.
  - Splitting a clip at timeline time `t` splits into two clips: left keeps keys with `source_time_ns < split_source_ns`, right gets keys with `source_time_ns >= split_source_ns` — `split_source_ns` computed via source time at `t` (accounting for speed ramp), so zero jump in curve across cut.
  - Speed change or Reverse maps keyframe source times through source clock (`TimeRamp` for monotone speed changes — use linear scale for constant speed and reflection around duration for reverse).
- Easing: cubic bezier per segment `(cx1, cy1, cx2, cy2)` with presets (`linear`, `ease_in`, `ease_out`, `ease_in_out` default smooth no-overshoot — match Flick's default ease without overshoot), graph editor panel in Properties showing curve + handles (Alt-drag splits handle sides).
- Pure interpolation function `eval_property_at(keys, source_ns) -> f64` is deterministic and unit-tested with property tests (monotone between two keys for monotonic bezier, endpoints exact, zero keys returns base value).

### 13.4 Preview player in browser

- Master clock: `AudioContext.currentTime` drives audio playback scheduling (Web Audio API `AudioBufferSourceNode` for decoded audio clips, sample-accurate scheduling ahead by 100ms ring window — avoids video/audio drift); `<video>` elements pool (4–6 preloaded decoder elements so cut-to-cut seeking doesn't stall on black frames) synced to clock on cuts; Canvas2D/WebGL compositor draws Main + overlay tracks in z-order with crop/scale/rotation/opacity transform and keyframe evaluation + LUT/CSS filter approximation (note in UI: final LUT/color is exact on server export).
- Render preview from **proxy assets** (`480p` low-bitrate faststart MP4 + compressed audio) for smooth scrubbing on 1-hour timelines without decoding 4K originals.

### 13.5 Server Export Engine (MP4, ProRes, OTIO, XML, EDL, bundles)

- Triggered by `POST /timelines/{id}/exports` with `{ resolution: "720p"|"1080p"|"4K", codec: "h264"|"h265"|"prores422", aspect_ratio, burn_captions, include_watermark (auto-true on free plan in SaaS mode; false in self-hosted), audio_loudness: "none"|"-14_lufs"|"-16_lufs"|"-24_lkfs" }`.
- **Export cache key:** SHA-256 over canonical JSON of `(timeline_clip_tree_with_resolved_media_sha256s, keyframes, transitions, text_content, lut_sha256, export_settings)`. If an export row with same `cache_key` and `status='succeeded'` exists → skip straight to `Download` (Flick's instant re-download behavior).
- **Render pipeline (in `worker` binary):**
  1. Compute canonical `RenderPlan` in pure Blood `core/edit.blood` (pure function `build_render_plan(timeline_snapshot, settings) -> RenderPlan` — unit-testable without running ffmpeg!).
  2. Stage needed source media locally on render worker's NVMe scratch disk (parallel S3 downloads with byte-range checks / sha256 verify; `TempDir` cleanup with `defer` so disk never leaks on errors).
  3. Build **ffmpeg command list** deterministically (`Vec<str>` args array passed to `std.sys.Process.command` — check exact Blood API via `blood show std.sys.command`; never interpolate into a shell string — avoids shell injection via file paths and prompt text!). Complex timelines split into **per-segment renders then lossless concat**:
     - Render contiguous blocks of clips (e.g., 2-minute blocks or 50-clip segments) to intermediate `ProRes` or high-bitrate intra-frame (`-c:v libx264 -g 1` / `ffv1` lossless for alpha) with audio mixed via `filter_complex` (`adelay`, `volume`, `afade`, `amix` / `sidechaincompress`, `loudnorm` two-pass using measured LUFS from Blood `audio` to hit exact target).
     - Concat segments losslessly (`ffmpeg -f concat -safe 0 -i segments.txt -c copy`) with exact keyframe-aligned boundaries (`timeline.frame_to_ns` ensures every segment boundary falls on an integer frame boundary — prevents 1-frame black flashes or A/V drift!).
     - Burn titles/captions and watermark via pre-rendered transparent PNG overlays (`image` or SVG rasterization / drawtext with bundled font) or `subtitles` filter for SRT.
  4. Parse `ffmpeg -progress pipe:1` key=value lines (`out_time_ms`, `frame`) in worker loop for real progress percentage pushed to UI via WS/SSE; timeout and kill process group cleanly on cancel.
  5. Verify output with `ffprobe` (`nb_frames`, `duration`, `width`, `height`, audio stream presence) before marking export `succeeded`; store MP4 in S3 `exports/{project_id}/{cache_key}/film.mp4`, create pre-signed download URL (24h expiry, regenerated on demand on `Download again`).
- **External NLE handoff (`Continue in another editor`):**
  - Export **OpenTimelineIO `.otio`** (JSON format — serialize directly from Blood `std.json` into OTIO schema dicts — clean pure code!), **Final Cut Pro XML `.fcpxml`** (for Final Cut Pro & DaVinci Resolve import — Blood `xml` or string writer with XML escaping), **CMX3600 EDL `.edl`** (universal simple conform format for clean cuts), and **Asset Bundle zip** (or S3 folder manifest): media files named predictably `S{scene_num:04d}_SH{shot_num:03d}_T{take_num}_v1.mp4` alongside `shot_manifest.csv` (shot ID, scene, shot #, prompt, model, seed, duration, source S3 URL) and `project_manifest.json`. Resolve/Premiere relink easily because every clip's timecode and reel name are embedded.

---

## 14. AI Agent System — Storybuilder, Film Director, and Crew Specialists

### 14.1 Positioning and hard boundaries

Like Flick's agent, our agent is **a film studio crew, not a general-purpose chatbot**:
- It writes and edits Story/screenplay/dialogue, builds world/genre/character/location/prop bibles, plans shots and storyboards, stages/organizes canvas sections and nodes, searches reference library & world maps, stages image/video/voice generations with prompts and references wired, edits timeline (add/move/trim/speed/volume/keyframes/transitions/text/captions), runs continuity audits and QA review on selected images.
- It **refuses coding tasks, web browsing, or off-topic requests** (scope prompt + tools simply don't exist for shell/web), **never deletes** without explicit user approval, **never spends** outside approval mode and budget rules, and **cannot claim to have changed something it didn't** — final assistant message is assembled with a factual action report built from **committed DB operation results** (`Created 12 shots in Scene 14. Planned but not run: 12 frame generations ($3.40 est.) — pending approval.`). Never let model free-text invent counts; compute the summary line from actual applied op counts!

### 14.2 Agent runtime in Blood

- Package `agent` (`gen` or dedicated `agent` workspace member) with `LlmClient` service:
  - Layers: `LlmClient.OpenAI` (Responses API or Chat Completions with `tools` and `tool_choice` auto + `parallel_tool_calls` + structured JSON schema output mode), `LlmClient.Anthropic` (Messages API with `tools` and `input_schema`), `LlmClient.OpenAICompat` (for self-hosted vLLM/Ollama on RunPod or OpenRouter/Gemini OpenAI-compat endpoint). Provider chosen via project/workspace setting; small fast model used for `Image-to-Prompt` / auto-tagging / transcript cleanup, frontier model for `Story Architect` / `Director` planning.
- **Streaming:** LLM token deltas stream via SSE over our `http` client (`http.HttpStream` or `execute` chunked reader) and immediately forwarded to browser chat via project/user WebSocket channel (`chat.delta` messages keyed by `chat_id`, so closing browser tab does **not** kill the agent run — Flick behavior: chats keep working while you switch tabs or close browser; state persisted in `agent_messages` incrementally).
- **Multi-turn tool loop:**
  1. Assemble context (budget-managed — see §14.3).
  2. Call LLM with tool schemas (strict JSON schemas, bounded array sizes — e.g., `plan_shots` max 60 shots per call to avoid truncated 200-shot JSON responses; loop per scene or page batches for large scenes).
  3. Execute tool calls through **policy gateway** (`ToolPolicy` pure Blood function deciding: `AllowRead`, `AllowWriteAuto`, `RequireApproval`, `Deny`).
  4. Persist tool result compactly to `agent_messages` and truncate bulky tool outputs (e.g., `list_shots` returns max 100 compact rows with `next_cursor`; model can page).
  5. Repeat until model returns final assistant text or step budget reached (`max_tool_steps_per_turn` default 40, cost budget per agent turn default `$2` — halts gracefully with summary of what was completed so far, never infinite tool loops!).
  6. Emit `agent.run.finished` with operation group IDs for undo and diff summaries.

### 14.3 Long-context strategy for 10,000+ shots and 100+ acts (critical!)

A frontier model cannot hold 1,000,000 shots or a 100-act script in one prompt. Context assembler builds layers by priority with a hard token budget (e.g. 80k–160k tokens depending on model):

1. **System Crew Prompt** (~3k tokens): filmmaking craft rules, blood/project terminology, non-negotiable tool & approval rules, output formatting.
2. **Global User Memory + Project Memory Cards** (project memory capped at 16,000 chars like Flick; global user memory capped at 8,000 chars; UI shows memory character meter and marks exact cut-off line just like Flick).
3. **Visual Bible + World Bible compact summary** (world rules, genre, tone, style prompt block — full docs loaded via tool `read_bible(section)` on demand).
4. **Story Spine / Act Map digest** (~4k tokens): one line per Act (`Act III (sc 301–480): The siege of the harbor — Ada betrays the Syndicate...`) plus **the current Act's** scene list compact digest (`#` numbers, headings, 1-line synopsis, status). Model uses `search_scenes(query, act_id?, cursor?)` and `read_scene_script(scene_id)` tools to pull full text of any other scenes it needs — never stuffs all 50,000 scenes blindly.
5. **Active scope detail:** current Scene's full screenplay lines (if scene < ~400 lines, else focused beat range around cursor/selected lines), `SceneContinuity` summary, `CharacterSceneState` entry states of present characters, canonical `ShotSpec` of selected shots or shots mentioned with `@`.
6. **Selected canvas nodes + `@mentioned` entities:** for image/video nodes include `512w` image (or 4 sampled frames for video take) as multimodal image content blocks so the agent literally *sees* the frame and can judge lighting/identity/framing. Cap images per turn (e.g. 12 images max by default, user warned if more selected — matches Flick's "select a node to give context").
7. **Conversation history:** last ~20 turns verbatim (with tool call summaries compressed to action reports after turn age > 10), plus rolling `chat_summary` maintained by cheap model when chat grows long (summary stored on `agent_chats.summary_text`, pinned facts & approved decisions never dropped from summary — use structured summary sections: Decisions locked, Open questions, Files/entities touched).

### 14.4 Crew Personas (specialist modes inside one chat or separate pinned specialist tabs)

User picks active "Hat" in chat box (or `@director`, `@story`, `@dp`, `@acting`, `@sound`, `@editor` shorthand to switch role mid-chat):

| Persona | Specialty & rules injected | Typical structured tools used |
|---|---|---|
| **Storybuilder / Showrunner** | Logline, theme, three-act/eight-sequence structure up to 200-act TV structures, character arcs & motivations, worldbuilding consistency, scene objective-conflict-turn structure, screenplay formatting (Act, Scene, Action, Character, Parenthetical, Dialogue, Shot, Transition), subtext-rich dialogue, tightening wordiness. Always writes as `script_lines` / story blocks with diffs. | `read_story`, `write_story_blocks`, `create_act`, `create_scene`, `write_script_lines`, `revise_script_lines`, `update_world_bible`, `upsert_character_bio`, `propose_restructure` |
| **Director of Film (default)** | Shot coverage grammar (master/establishing wide, OTS pair with 180° match, singles CUs on emotion peaks, inserts on story-turning props, reaction cutaways, scene-out pull-back); shot size/angle/lens choice tied to psychology; camera movement with single named move & speed; mood & atmosphere; pacing/duration budgets. | `plan_shots_for_scene`, `update_shot_spec`, `create_shot_card`, `set_shot_status`, `organize_canvas`, `stage_shot_frames`, `stage_shot_videos`, `run_continuity_check`, `edit_timeline` |
| **Cinematographer / DP** | Lens kits & mm choice, aperture/DOF, lighting plots (key/fill/ratio/Kelvin/practicals), color scripts across acts, film stock & LUT, matching light direction to door/window geography in `SetPlan`. | `set_lighting_spec`, `set_lens_kit`, `create_lighting_plot_node`, `update_style_preset`, `stage_change_angle`, `stage_inpaint_frame` |
| **Production Designer** | Locations (clean plates, compass views, day/night variants), set floor plans & maps, hero props, costume variants per act, era accuracy (props, vehicles, signage — flags anachronisms e.g. smartphone in 1930 scene!), visual style moodboards. | `upsert_location`, `generate_location_plates`, `upsert_costume_variant`, `upsert_prop`, `build_moodboard`, `search_reference_library` |
| **Acting & Voice Director** | Beat-by-beat objectives/tactics/subtext, micro-expressions & body business (one primary action rule), voice casting from voice library, dialogue pacing & line-length vs shot duration check (speaking rate ≈ 2.5 words/sec natural, 3.5 fast; flags 30-word line inside a 4s shot!), TTS generation & delivery variations, lip-sync wiring. | `write_acting_beats`, `assign_voice`, `stage_dialogue_tts`, `wire_audio_to_video`, `check_dialogue_fit` |
| **Editor** | Scene animatic assembly from takes/panels, rhythm & cut placement, J-cuts (audio of next shot starts 0.5–1s before video cut) and L-cuts (audio of previous shot carries over next cut), trimming dead air, transitions, music ducking curves, titles/captions, export prep. | `assemble_scene_cut`, `trim_clip`, `split_clip`, `move_clip`, `set_speed`, `add_transition`, `set_keyframes`, `generate_captions`, `request_export` |

### 14.5 Agent tools (canonical catalog — exact JSON schemas in `specifications.md`)

Every tool has a **risk tier** checked in `ToolPolicy`:
- `Read` (no approval ever): `get_project_overview`, `list_acts`, `list_scenes`, `read_scene_script`, `get_shot_details`, `list_shots_page`, `search_script_and_shots` (FTS), `get_bible_entity`, `get_canvas_state` (bounded by section or viewport — never dumps whole canvas unasked), `get_timeline_summary`, `search_reference_library`, `get_generation_quote` (computes cost without running), `run_continuity_check` (pure read audit), `view_image` (attaches image assets to next model turn for visual inspection!).
- `Write` (apply immediately as one undoable `op_group`, diff shown in chat):
  - Story & script: `write_story_blocks`, `revise_script_lines` (returns line-level old/new diff blocks for UI), `create_act`, `update_act`, `create_scene`, `update_scene_heading`, `move_scene_to_act`, `reorder_scenes`, `write_script_lines`, `link_shots_to_lines`.
  - Bibles: `upsert_character`, `upsert_costume_variant`, `upsert_location`, `upsert_prop`, `update_world_bible`, `update_visual_bible`, `create_style_preset`, `build_moodboard`, `add_reference_to_board`.
  - Shots & storyboard: `plan_shots_batch` (inserts `Shot` rows + canonical `shot_card` nodes on that scene's Scene Canvas in story order — never touches another scene's canvas!), `update_shot_spec`, `reorder_shots`, `move_shot_to_scene` (moves node or leaves lineage ref on old board — policy: remove `shot_card` from old canvas and create fresh canonical card on new scene's canvas, keeping generation lineage edges copied if refs still relevant), `set_shot_status`, `assign_take_to_shot` (marks In use).
  - Canvas: `create_section` (named, lockable), `add_text_note`, `place_asset_node`, `connect_nodes` (with `role` enum — server validates model compatibility), `layout_section` (`tidy`, `grid`, `story_rows`), `set_section_locked`, `set_section_collapsed`, `stage_image_gen`, `stage_video_gen`, `stage_audio_gen` (**stages** a generation node; if approval mode allows auto-run, policy gateway converts auto-run into run via `RunGeneration` action after staging and returns the `approval_id` or immediate `run` status — mirrors Flick's behavior where staged placeholders stay on canvas even if user leaves some unchecked at approval time!).
  - Timeline: `assemble_scene_cut`, `edit_timeline_clips` (batch add/trim/move/split/speed/volume/fades), `set_keyframes_batch`, `add_text_clip`, `add_transition`, `generate_captions`.
  - **Revert behavior on agent text edits:** store inverse ops + `post_rev` per modified `script_lines` row; `Revert` in chat restores only rows still at `post_rev` and reports how many lines were left alone because user edited them afterward — exact Flick semantic.
- `Spend` (gated by Approval Mode):
  - `run_generations` (single or batch — approval card lists every item with checkbox, model dropdown with live cost recalculation, prompt textarea editable only if no reference-dependent tokens or always editable with warning; `Approve selected`, `Run all`, `Skip` buttons).
  - `train_character_lora`, `train_location_lora` (always ask — expensive multi-minute GPU jobs).
  - `export_video` (CPU/render cost — Auto mode auto-runs in Manual+Ask for paid tiers; simple `Render` click by user runs directly since user initiated).
- `Destructive` (**ALWAYS ask explicit confirmation, even in Autopilot**):
  - `delete_scenes`, `delete_shots`, `delete_canvas_nodes` (note: deleting a generation result vs removing node from canvas — soft-delete/archive for takes and media into `Archived` folder filter rather than hard-deleting S3 bytes immediately; hard purge only via explicit Asset Trash empty action), `delete_characters`, `clear_section`.

### 14.6 MCP Server (`/mcp`) for External AI Apps (Claude, ChatGPT, Cursor, Codex)

Matching Flick's `connect-ai-apps` (and directly supported by Blood's pure `mcp` package — sans-I/O `mcp.Session` that handles `initialize`, `tools/list`, `tools/call`, `resources/list/read`, progress notifications with arbitrary `needs` in our handler loop — a perfect fit for Blood):

- Expose remote HTTP MCP endpoint at `https://<domain>/mcp` (streamable HTTP transport wrapping `mcp.Session` per session ID, auth via OAuth 2.0 Bearer tokens + API tokens issued in Settings → Connected Apps). Note: `pkg/mcp` handles JSON-RPC protocol core; HTTP transport session mapping and OAuth token verification are written in our `server` package (`jsonrpc` payload parsing provided by `pkg/jsonrpc`).
- OAuth metadata endpoints (`/.well-known/oauth-authorization-server`, dynamic client registration or pre-registered Claude/ChatGPT redirect URIs) — implement OAuth authorize code + PKCE flow backed by our user login session so Claude/ChatGPT connector setup works out of the box.
- Expose curated **safe MCP tool set** (mirror Flick's boundaries: read, write Story/boards, generate onto scene boards, organize sections, download originals for owners — **exclude** timeline editing and 3D Stage initially, and **never expose permanent deletion over MCP**, matching Flick):
  - `list_projects`, `read_story(project_id)`, `list_scene_boards(project_id, act_id?)`, `read_scene_shots(scene_id)` (compact rows + thumbnail URLs + In-use video preview frame URLs + timed dialogue lines),
  - `write_story(project_id, blocks_diff)`, `create_scene_board(project_id, act_id, heading, synopsis)` (auto-creates 1:1 Scene Canvas), `add_text_note(canvas_id, text)`,
  - `generate_images_on_board(project_id, scene_id, items[1..12], character_refs?)` — each item creates staged gen placeholder in story order on that scene's board and enqueues immediately (subject to workspace credits/quota and daily external-MCP generation cap), wired to refs by edges so lines appear on canvas just like native generations!
  - `generate_video_from_image`, `generate_voice`, `download_media_url(project_id, asset_id)` (full-size URLs only for project owners; thumbnails for viewers).
- Rate limits: default **30 generation requests/min per external app token**, **3 concurrent video jobs per token** (configurable higher for self-hosted single-user mode), per-user and workspace budget enforcement identical to UI. Writes land as undoable op groups attributed to `actor = external_app:<name>` so user sees action report and can undo!

---

## 15. Storybuilder Document System (Blocks + Typed Screenplay + Tables)

Even though scenes each have their own canvas, writers need a unified, deep **Story page** to write long-form narrative and screenplay text (and a floating Story panel over the Scene Canvas like Flick).

### 15.1 Block document model

Store Story as ordered blocks in `story_blocks` table (`id`, `project_id`, `doc_id`, `ordinal` spaced `i64`, `kind`, `content_json`, `rev` — ordered by `(doc_id, ordinal)` with keyset cursors so a 5,000-block document renders virtualized window-by-window, never one 5MB React/DOM node tree!):

- `kind`: `heading1 | heading2 | heading3 | paragraph | bullet | numbered | quote | divider | table | script | project_memory | image_strip | note_card`.
- **`script` block** contains `script_doc_id` → screenplay lines stored in `script_lines` (or per script doc table `script_docs` with multiple screenplay scripts per Story — Flick allows multiple Script boxes each numbering its own scenes!). Keep screenplay lines in their own table (`script_docs` + `script_lines` linked to `scene_id` and `act_id`) so **Story editing and Scene Canvas/Storyboard read the exact same underlying `scenes` and `script_lines` rows** — zero sync drift between "Script tab" and "Scene Canvas"!
  - *Crucial architectural decision:* Scene headings in a script block map 1:1 to `scenes` rows. Typing a new `INT./EXT.` line (or pressing Enter after Scene heading) creates or updates a `scene` row and its empty Scene Canvas immediately in a transaction. Renaming a scene heading updates `scenes.heading` and all linked boards. Moving a scene block in outline reorders `scenes.ordinal` and updates Act assignment if dragged across an Act boundary. This eliminates the classic "script and storyboard went out of sync" bug.
- Line type rules in editor:
  - `Enter` next-type prediction: `scene` → `action`; `character` → `dialogue`; `dialogue` → next line: if next line looks like speech continuation → `dialogue`? Flick rule: character cue → dialogue; dialogue `Enter` → action (standard screenplay default; `Tab` changes to character for next speaker); `parenthetical` → `dialogue`; `transition` → `scene` (or `action`); `action` → `action`. Make mapping table-driven in `core/script.blood` so tested.
  - `Tab` / `Shift+Tab` cycles line types forward/backward through full list `Act, Scene, Action, Character, Dialogue, Parenthetical, Shot, Transition` (or Flick order: Scene, Action, Character, Dialogue, Shot, Parenthetical, Transition, Act — pick one canonical order and document in shortcuts).
  - Typing `INT.` or `EXT.` at start of line auto-sets type `scene` (on blur/space). Capitalized line matching an existing `characters.name` uppercase sets `character` suggestion chip (non-intrusive).
  - Screenplay formatting on screen & PDF print: Courier Prime / Courier 12pt, industry margins (scene/action left 1.5", character cue left 3.7", dialogue left 2.5" width 2.5", parenthetical left 3.1", transition right-aligned) — CSS classes per line kind in browser, exact same CSS grid used for print-to-PDF or server-generated PDF.

### 15.2 Import / Export formats

- **`.fountain`** — clean pure-Blood text parser in `core/script.blood` (scene headings starting `.`, `INT`/`EXT`/`EST`/`INT./EXT.`, forced action `.`, character uppercase lines, parentheticals `(`, dialogue following character/parenthetical, transitions ending `TO:` or `CUT TO:`, page breaks `===`, `[[notes]]` imported as `note_card` or parenthetical — test with fixtures). Export Fountain by writing canonical prefixes — deterministic round-trip unit tests!
- **`.fdx`** (Final Draft XML) — parse with `xml` package: `<Content><Paragraph Type="Scene Heading"><Text>...` (`Action`, `Character`, `Dialogue`, `Parenthetical`, `Transition`, `Shot`, `General`, `Act` — map `Act` to line kind `act`!). Export `.fdx` by emitting `<FinalDraft DocumentType="Script" Version="5">` structure with XML-escaped text.
- **`.txt` / pasted text / Markdown `.md`** — heuristic parser + explicit "Import review" step showing detected line types in preview with ability to bulk-fix before commit. Markdown import converts headings/lists/tables/bold/links into `story_blocks` (`md` package AST → block JSON).
- **`.pdf` screenplay import** — use `pdf` package text extraction (`pdf` extracts raw text), then heuristic screenplay indentation classifier on extracted lines; show Import review warning if PDF layout lost indentation.
- **`.docx` import** — optional v1.1: `.docx` is a zip of XML (`document.xml`) — use `zip` + `xml` packages to read paragraph styles (`Character`, `Dialogue`, `Scene Heading` Word styles map cleanly!). Keep v1 import focused on `.fountain`, `.fdx`, `.txt`, `.md` (and `.docx` style-based mapping in next milestone).
- **Export:** `.fountain`, `.fdx`, `.txt` screenplay, `.md` full Story document (script blocks rendered in Courier fenced/screenplay markdown convention), PDF screenplay via headless browser print CSS (bundled Chromium in worker or client `window.print()` Focus mode — simple and reliable, avoids needing a Blood PDF writer) — plus shot list CSV export (`csv` package) and shooting schedule table.

### 15.3 Agent memory cards

- UI card block `project_memory` at top of Story (pinned by default, collapsible) + `Agent memory for all projects` modal in chat. Character limit meter shows `used / 16,000 chars` for project memory (per project) and `used / 8,000` for global; excess characters highlighted with red cut-off marker and tooltip `"Agent stops reading here"`, with **Auto-compact memory** button that asks cheap LLM to merge duplicates preserving concrete rules (never auto-runs silently — shows diff first!).

---

## 16. Multi-user Collaboration, Workspaces, Auth, and Credits

### 16.1 Authentication & roles

- **Auth:** Email magic link / password (argon2id hashing — note: Blood `std.crypto` is pre-alpha; for production auth password hashing & OAuth token signing use a vetted external identity provider like **Clerk, Auth0, Supabase Auth, Authentik, or Keycloak** via OIDC! Recommend **OIDC SSO via an external IdP** (or simple header/JWT verification through IdP JWKS fetched over HTTPS via our TLS-terminating proxy / trusted issuer) rather than rolling custom crypto in unaudited `std.crypto` — aligns with Blood's own security warning). Sessions via secure `HttpOnly; Secure; SameSite=Lax` cookie set by Blood server after verifying IdP token, or bearer token for CLI/MCP.
  - For local single-user self-hosted mode: config flag `AUTH_MODE=local_single_user` auto-provisions local admin user — zero login friction for a solo director running on their own machine/server.
- **Roles & permissions matrix:**

| Capability | Owner | Storybuilder | Director / Editor (member) | Guest Editor | Guest Viewer (link) |
|---|---|---|---|---|---|
| Read Story & boards (if project visible to them) | ✓ | ✓ | ✓ | ✓ | ✓ |
| Edit Story / script (respects `story_edit_policy`) | ✓ | ✓ | ✓ (if policy = story_editors) | optional grant | ✗ |
| Edit canvas, bibles, storyboard, stage generations | ✓ | ✓ | ✓ | ✓ (scoped) | ✗ |
| Run paid generations | ✓ | ✓ (draws team pool) | ✓ (draws pool) | only if `guest_can_spend` flag set on invite (default **false**) | ✗ |
| Edit timeline, start exports, delete scenes/shots | ✓ | limited (own shots in Story) | ✓ (delete always confirms) | no scene deletes | ✗ |
| Manage members, billing, API keys, project delete | ✓ (Owner) | ✗ | ✗ | ✗ | ✗ |
| View full-size original download URLs | ✓ | per plan/share policy | per plan/share policy | watermarked/preview only unless granted | preview only |

- **Project visibility:** `is_shared` (`Private` = creator only, hidden even from workspace owner — exact Flick semantics; `Shared` = all workspace members). Guests via email invite or share link (`token` hashed in DB, revocable, optional expiry date) see only that one project, no team credit pool unless explicitly granted spend permission. Default for private self-hosted mode: open local LAN sharing behind user toggle.

### 16.2 Real-time collaboration rooms

- WebSocket endpoint `/ws/projects/{project_id}?channels=canvas:123,chat,gen` (or single multiplexed project WS with client subscribe messages `{ op: "subscribe", channel: "canvas:<id>" }`).
- Presence: join/leave broadcasts `{ user_id, name, color, active_canvas_id, selected_node_ids, cursor_x, cursor_y }` (throttled cursor updates to 15 Hz max per client via client-side coalescing + server rate limit). Show colored cursor name tags on Scene Canvas only to users on the **same Scene Canvas** — never flood a user editing Scene 5 with cursors from users on Scene 900!
- Concurrent edits to same node: field-level last-writer-wins for text prompt edits via debounced server save (`rev` check → conflict toast with "Show diff / Keep mine / Load theirs"), while position moves during an active drag send `node.drag` ephemeral events (not committed to DB per mousemove!) and commit once on mouse-up in one `CanvasBatch` op. This keeps `canvas_ops` journal compact (1 row per drag, not 120 rows per drag!).

### 16.3 Credits / Budgets (supports both BYOK self-hosted and hosted SaaS)

Two deployment modes sharing one ledger model:
1. **BYOK Studio mode (default for user's own use):** workspace supplies its own `RUNPOD_API_KEY` and external API keys (stored encrypted at rest or referenced from server `.env` — never sent to browser after save; UI only shows masked `sk-...9f2a`). Ledger tracks **USD cost and RunPod GPU-seconds** for budget limits (`daily_spend_limit_usd`, `per_batch_confirm_above_usd`) and usage analytics per member/project/act/scene (see exact cost per shot, per scene, per act, per finished minute — producers love this!). No artificial credits needed, or enable optional credit denomination (`1 credit = $0.001` or configurable) for gamified budget caps.
2. **Hosted SaaS mode (if productized later):** platform keys in env, wallet balance in credits (`credits = ceil(usd_cost / credit_usd_rate)`), monthly plan grants (tiers like Casual/Standard/Pro/Studio analogous to Flick's $5/$20/$45/$120 — configurable in admin TOML, not hardcoded), top-up packs, per-member spend attribution on team pools, invoice/receipt table from payment provider webhooks. Watermark flag on export when on free tier. Keep billing provider integration behind interface so MVP ships BYOK cleanly without payment dependencies.

---

## 17. Security, Privacy, and Content Safety

- **TLS termination at reverse proxy (non-negotiable in production):** Blood's TLS and `std.crypto` are explicitly marked pre-alpha and unaudited. Run Blood server plain HTTP bound to `127.0.0.1` (or private VPC interface) behind Caddy/Nginx/Cloudflare with modern TLS 1.3. Internal server-to-server (`Blood → RunPod`, `Blood → OpenAI`) HTTPS calls use `http.Client` (pre-alpha `pkg/tls`) — flag this honestly in production risk register and offer two mitigations: (a) run a localhost **HTTPS CONNECT proxy / TLS sidecar** (e.g., Envoy or `socat`/stunnel or Caddy reverse-proxy upstreams: configure Blood `http.Client` base URLs to local `https://127.0.0.1:8443/openai` reverse-proxy routes on Caddy which speaks audited TLS upstream!) — *zero code change to service layers because base URL is config!* Recommend routing external HTTPS APIs through **Caddy local reverse-proxy listeners with pinned upstream hosts** for any production deployment where audit-grade TLS is required.
- **Webhook authenticity:** verify `generations` row exists and matches webhook job ID, then **re-fetch `/status/{id}` from `api.runpod.ai` over authenticated API** before applying result (never store URL from unverified webhook body). Validate RunPod status payloads decode strictly for known fields and default missing optional fields.
- **SSRF protection:** reference `image_url` inputs from external URLs must be restricted or fetched through an allowlist proxy (never let a user or agent pass `http://169.254.169.254/latest/meta-data` cloud metadata URLs for RunPod worker download or Blood fetch!). Default image generation refs come from our own S3 asset IDs, never arbitrary user URLs; if external URL import is allowed, resolve DNS and block RFC 1918 / loopback / link-local IPs (note `http.Client.Reactor` already defaults to refusing private IPs via `RequestError.PrivateAddress` — keep `allow_private_ips: false` on any user-supplied URL fetch client, and enable `allow_private_ips: true` only on a separate internal client for localhost sidecars!).
- **Storage security & presigned URLs:**
  - S3 buckets **private** (Block Public Access on), CORS restricted to app origin for `PUT`/`GET` with `ETag` header exposed (needed for S3 multipart completion).
  - Browser multipart upload flow: `POST /assets/multipart/init` → server returns `upload_id` + presigned part URLs for parts of e.g. 16MB (computed for size — no presign calls per part needed if S3 presign PUT per part via sidecar/vetted signer, or single presigned PUT up to 5GB with `Content-Length` bounds; check part count < 10,000). Complete via `POST /assets/multipart/complete` with ETags → Blood verifies S3 `HeadObject` size/checksum before creating `reference_assets` row (prevents users registering fake 10TB keys!). Note: S3 SigV4 signing uses HMAC-SHA256 — since `std.crypto` HMAC/SHA256 in Blood is unaudited, generate S3 presigned URLs using a **tiny vetted local sidecar** (e.g., `minio` client `mc` or a small Go/Node/AWS-SDK presign microservice on loopback, or `aws s3 presign` CLI invoked via `std.sys.Process` — simplest dependency-free option: run `aws s3 presign` via `std.sys.Process` with timeout, or run MinIO gateway locally). Document this clearly in `specifications.md` so agents implement `BlobStore` with a `Signer.Sidecar` production layer and `Signer.LocalStub` test layer!
  - Download / playback URLs expire in 1 hour for viewers, refreshed transparently by API; content disposition `attachment` only on explicit Download button (so videos stream inline for player).
- **Asset isolation:** every asset key prefixed `workspaces/{ws_id}/projects/{project_id}/...`; authorization check always verifies project membership against authenticated user — never trust `project_id` in path alone (`workspace_id` scoping on all queries!). Test cross-tenant access explicitly in HTTP integration tests (user A gets 404 — not 403 — on user B's project resources to avoid ID enumeration).
- **Prompt / moderation handling:** when an external provider or RunPod custom safety checker flags content, record `error_kind = "moderation"`, show neutral UI explanation with suggested safe rewrite directions (Flick's `Why flagged` guidance: reduce graphic violence/gore descriptors or real-person likeness references) and **never** auto-strip prompts to evade moderation silently — user edits and approves changes themselves.
- **Copyright & likeness hygiene:** voice cloning requires explicit rights checkbox and stored consent; character creation prompts include reminder against unauthorized celebrity/real-person likeness without consent (configurable guardrails).

---

## 18. Observability, Reliability, and Backups

- **Tracing & metrics:** integrate Blood `log` (`std.Log` structured sinks — never log API keys, auth headers, or full user script bodies in info logs), `metrics`, and `otel` (trace spans per HTTP request and per generation lifecycle: `gen.stage`, `gen.approve`, `gen.dispatch`, `gen.runpod_poll`, `gen.s3_ingest`, `gen.thumb`, `gen.complete`). Propagate `generation_id` as correlation ID across webhook and poller paths.
- **Admin/Producer dashboard metrics (blood `metrics` + SQL aggregates):**
  - RunPod per pool: queue depth (`/health` `jobs.inQueue`), active workers (`workers.running`, `workers.idle`, `workers.initializing`), p50/p95 `executionTime`, cold-start `delayTime` p50/p95, failure rate by error code (VRAM OOM vs timeout vs bad workflow), GPU spend USD last hour/day/month, projected burn at current worker count.
  - App health: jobs stuck `dispatching` > 60s (reaper resets safely with idempotency check — check RunPod by client tag / search recent jobs before blind resubmission!), outbox lag (`max(now - created_at_ms)` unpublished), WS connection count, DB pool saturation, S3 ingest failures.
- **Asset durability:** originals uploaded/written to S3 with versioning enabled on bucket; lifecycle policy aborts incomplete multipart uploads after 24h, moves temp proxy scratch to expire after 7d, transitions draft unreferenced assets to colder storage after 90d. Postgres daily snapshots / WAL archiving (PITR). Backup script (in Blood CLI tool entry `server.tools.backup` or admin button) exports project manifest JSON (all bibles, scripts, scenes, shots, prompts, canvas layout, takes metadata) into a `.flickpack` zip (using Blood `zip` package!) alongside S3 object inventory so a whole film project can be archived or migrated.

---

## 19. Deployment Topology

### 19.1 Local developer machine (what's on this Linux machine)

- Blood 0.0.25 already installed at `~/.blood/bin/blood`; Clang 21 + lld installed locally at `~/.local/bin/clang` (wrapper with `--gcc-toolchain` + `-fuse-ld=lld`); `ffmpeg` and `ffprobe` installed at `/usr/bin/`.
- Local dev runs Postgres in Docker (`docker run postgres:16` with `pgvector` extension image `pgvector/pgvector:pg16`) and MinIO (or real Cloudflare R2 bucket keys in `.env`) — or pure local single-process mode with `sql.sqlite.Open("dev.db")` + local filesystem storage backend (`BlobStore.LocalFs` serving via `http` static handler with Range support!) so contributors can run `blood run server.main` with **zero Docker services**!
  - Offering `BlobStore.LocalFs` and `sql.sqlite` lets AI agents build and test the entire application locally with no S3 or Postgres accounts. Production switches via `config` env/TOML to `sql.pg` + `BlobStore.S3`.

### 19.2 Production studio deployment

- Single VPS or on-prem GPU-adjacent server (Blood server CPU-only — GPUs run on RunPod!) with:
  - Caddy (public 443 TLS → localhost:8080 Blood server; plus localhost-only upstream reverse-proxy blocks for audited outbound TLS to `api.runpod.ai`, `api.openai.com`, `generativelanguage.googleapis.com`, S3 endpoint — or direct `http.Client` TLS with documented risk choice).
  - Blood `server` systemd/Docker container (2–4 instances behind Caddy if multi-instance with Postgres advisory locks / `SKIP LOCKED` for scheduler; Redis pub/sub or Postgres `LISTEN/NOTIFY` for cross-instance WS fanout — use **Postgres `LISTEN/NOTIFY` on `outbox_events`** for zero extra infra in v1! A dedicated lightweight listener connection per server instance `LISTEN flick_events` receives notification after tx commit → wakes WS broadcaster. `NOTIFY` payloads < 8000 bytes so send only `{event_id}` and fetch row from DB — simple, transactional, reliable!).
  - Blood `worker` process (separate container/binary so heavy `ffmpeg` renders and media ingest never starve HTTP event loop CPU) with 4–16 GB RAM and NVMe scratch volume (100+ GB).
  - Managed Postgres (or local Postgres with daily backups) + Redis optional (rate limiter works in-memory per instance initially; `ratelimit` package or DB-backed).
- RunPod setup documented step-by-step in `specifications.md` (Dockerfiles per pool with pinned git commits, network volume model manifest `models.lock.json` with file paths + SHA-256 + source HF repo/revision + `huggingface-cli download` script to populate volume reproducibly).

---

## 20. Phased Delivery Roadmap (aligned with work packages in `specifications.md`)

| Milestone | Scope | Exit criteria (verifiable) |
|---|---|---|
| **M0 — Foundation & Harness** | Blood workspace (`core`, `db`, `gen`, `server`, `worker`), manifests, caps/grants, migrations runner, config loader, OIDC/local auth stub, `BlobStore` (LocalFs + S3 signer sidecar), base web app shell with top tabs & project list, finish gate scripts. | `blood test`, `blood check .`, `blood lint .` green; server serves `/healthz`, web shell loads; `sql.sqlite` and Postgres both pass repo smoke tests. |
| **M1 — Story, Acts, Scenes & Per-Scene Canvases** | Story blocks + typed Script editor (Enter/Tab/INT rules), `.fountain`/`.fdx`/`.md` import & export, Acts (100s) & Scenes (50k-capable) hierarchy, 1:1 Scene Canvas auto-created with each scene, Act Boards with virtual scene tiles + Act filter, canvas nodes/edges/sections/lock/collapse, spatial viewport endpoint, WS live sync & per-user undo/redo op groups, Storyboard Table/Gallery with exact Flick columns & statuses & Takes `In use` semantics. | Seed 50,000 scenes + 1M shots script; Storyboard pages keyset-paginate <50ms on Postgres; typing a Scene line in Story creates scene + canvas + board node transactionally; two browsers editing same scene canvas sync & undo independently. |
| **M2 — RunPod Image Pipeline & Prompt Compiler** | ComfyUI workflow template registry + manifest parser + JSON Pointer slot patcher + prune rules + dangling-link invariant test; RunPod `ImageGen.RunPodComfy` layer (`/run`, `/status`, webhook verify via `/status` re-fetch, S3 output ingest, thumbnails via Blood `image`); external OpenAI Images & Gemini/Nano Banana layers; Model capability registry & Model Picker; Job queue, budget holds, approval modes (Manual/Auto/Autopilot), retry/backoff, live node fill-in on canvas; Prompt compiler v1 wired to shot specs. | With `http.Client.Stub` unit tests all RunPod request/response paths verified; against real dev RunPod endpoint (manual smoke flag) a `flux_txt2img_base` prompt produces a frame Take on its shot card and Storyboard row; double Run click with same idempotency key runs once; budget cap blocks overspend. |
| **M3 — Consistency Bibles, Moodboards & Director Planning Tools** | Character Bible (turnarounds, face closeups, expression sheets, CostumeVariants), Location Bible (clean plates, compass azimuth plates, day/night variants), Prop Bible, VisualBible & Style Presets (`Save as Style`, `Change Style`), Character Reference gen node (multi-ref edges `identity` + `environment`), Clean-plate Inpaint workflow node, Moodboards + reference library + image-to-prompt VLM pipeline, Lighting Plot editor + prompt binding, Lens library, 2D Blocking & Floor plan with 180° axis + camera FOV cones + continuity checker v1, sketch node + Sketch-to-Frame workflow. | A 2-scene noir test sequence with 2 characters keeps face & background consistent across 8 shots using ref/inpaint workflows (QA score recorded); changing camera azimuth auto-selects correct compass clean plate; 180° rule detector flags cross-line shot and matches eyelines on unit tests. |
| **M4 — Storybuilder & AI Director Agent + MCP** | `LlmClient` streaming layers, Crew personas (Storybuilder, Director, DP, Designer, Acting, Editor), context assembler for long films + retrieval tools + image attachments, strict-schema tools, ToolPolicy risk gateway & approval cards (cost preview, per-run checkboxes, model switch cost update, prompt edit, Skip), inline Story diff & Revert-since-edited, parallel chat tabs with background execution, memory cards with char limits, `/mcp` server + OAuth/API tokens + external AI rate limits. | Agent plans a 40-shot scene from pasted script in `plan_shots` batches (≤60/call), creates canonical cards on scene canvas, stages frames with correct character & environment ref edges, stops at approval in Manual mode, runs on Approve, and Revert cleanly undoes untouched lines only. Claude/Cursor MCP client can list scenes and generate 4 frames onto Scene Canvas placeholders in order. |
| **M5 — Audio, Recording, Voice & Lip-Sync** | Browser AudioWorklet WAV recorder with teleprompter/count-in/loop/punch-in, mic & file/video import, Blood `audio` loudness/VAD/peaks + auto-slice long take to script lines, Voice library + cloning (≥10s VAD check, consent attestation, preview, soft-delete handling), TTS generation per line/scene (`VoiceGen.ElevenLabs`, `VoiceGen.RunPodTts`), character voice consistency & voice filter presets (radio/phone), dialogue-fit timing validator, RunPod lip-sync workflow path & native-audio path, stems separation workflow node, ambience/SFX/music cue strip, automatic music ducking keyframes from VAD. | Recorded/imported line clips play on Scene Canvas waveform nodes and attach to shots; cloned voice passes consent guard and speaks line with matching transcript check; lip-sync job produces synced MP4 take linked to dialogue line; music ducking keys drop music ≥12 dB under dialogue segments. |
| **M6 — Video Generation Pools, 3D Blocking Stage & Timeline Export** | RunPod video pools (`wan_i2v_start_end`, `video_omni`, upscale/interpolation), Change Angle node, Extend Video, Storyboard-to-Video both routes (whole-board vs per-panel); 2D Plan view + 3D Stage Lite (Figure/Human stand-ins, camera `Keep on someone`, light time-of-day dial, record camera path MP4 → `motion_ref` + start frame); full NLE Video Editor (multi-track, magnet, snapping, trim/split/razor/Q/W/N, speed/reverse, volume/fades, transitions, detach audio, LUT/color, titles, captions, source-anchored keyframes + curve editor, animatic auto-edit across scene/act/film); server ffmpeg render pipeline with segment-concat, LUFS normalize, `ffprobe` verify, cache hit instant download, OTIO / FCPXML / EDL / asset bundle export. | A 60-shot scene builds an auto animatic with dialogue & music, trims/J-cuts and keyframes survive split/speed unit & integration tests; 5-minute 1080p MP4 exports and passes `ffprobe` stream/duration checks and visual frame sampling; unchanged export re-downloads without re-render. |
| **M7 — Polish, Scale Hardening, Collaboration & Optional LoRA Training** | Team workspaces roles & guests & private/shared projects, shared credit pool attribution + BYOK spend analytics per member/act/shot, LoRA training jobs + auto wiring into character workflows, semantic reference search embeddings, Flickpedia-style curated pack manager, `.flickpack` backup/restore, load tests & query tuning, Sentry/OTel dashboards, deployment docs & RunPod pool provisioning script. | p95 < 50ms reads under concurrent load on seeded 1M-shot DB; per-member cost attribution exact to ledger sum; `.flickpack` round-trip restores bibles/scripts/shots/canvases into fresh DB. |

---

## 21. Risk Register & Blood-Specific Engineering Notes

| Risk | Impact | Mitigation (built into design) |
|---|---|---|
| **Blood v0.0.25 is pre-alpha (no back-compat guarantee before 1.0)** | Compiler update can break syntax/CLI/flags | Pin `toolchain: "0.0.25"` in `workspace.blood`; run `blood pkg lock` and commit `package.lock`; use `.Blood` sources pinned to release tag `v0.0.25`; test upgrades in a branch and use `blood guide upgrading` / `blood rewrite` before bumping. |
| **Blood `std.crypto` and `pkg/tls` are unaudited pre-alpha** (Blood skill & AGENTS.md explicit warning) | TLS interception risk, auth token signing risk | Terminate inbound TLS at Caddy/Nginx. Route outbound HTTPS via Caddy loopback upstream reverse-proxy endpoints or run production Blood server in trusted private network with documented residual risk. Use external IdP (OIDC) for auth rather than hand-rolled password/JWT crypto. Generate S3 presigns via local `aws` CLI / signer sidecar rather than custom SigV4 on unaudited crypto. JWT-based third-party video APIs via localhost signing sidecar. |
| **`sql.pg` uses Blood crypto/TLS** (noted in `sql/README.md`) | Production Postgres TLS risk | Connect Blood → Postgres over **private VPC / Unix socket / localhost without TLS** (TLS off between app and local/private DB), terminating any public DB traffic via a TLS tunnel if remote. |
| **`unwired_export` and `swappable_str_params` lint gates** | `blood lint` fails CI on clean code | Wire every public function into a production caller (`main` or service route) before running finish gate. Never take 3–4 adjacent `str` params — group into structs (as verified in `ShotPromptInput`). Group struct fields to avoid adjacent-similar string positional params. |
| **RunPod network volume datacenter lock-in & GPU availability** | Jobs stuck `IN_QUEUE` forever | Pin endpoints to datacenters matching available GPU pools; keep GPU type fallback list per endpoint; mirror models to a second volume/datacenter via S3 for DR; monitor `/health` queue depth + `delayTime` and show banner. |
| **ComfyUI custom node version drift** | Workflow breaks when node input names change | Build custom Docker images with git **commit SHA pins** for every custom node (`git clone && git checkout <sha>` in Dockerfile); pin base ComfyUI commit; validate templates in CI against a real ComfyUI container's `/object_info` schema (script fetches `/object_info` from a local ComfyUI docker and asserts every `class_type` and input slot exists!). |
| **Base64 payload limits & huge outputs** | 413 errors from RunPod gateway, OOM on server | S3 `s3_url` output mode; URL-download reference wrapper on worker (or resized JPEG base64 under 8MB budget guard); never stream 4K originals through API JSON. |
| **Model VRAM OOM on shared endpoint** | Random job failures | Separate endpoints by model stack/VRAM class (§11.2); per-template `max_pixels` and frame-count caps by GPU class; no silent auto-downscale unless enabled by user. |
| **LLM context overflow on huge movies** | Story agent loses continuity on 100+ acts | Act digest + retrieval tools (`search_script_and_shots`, `read_scene_script`, `get_continuity`) + scoped context budgeter + rolling structured chat summary; never inline whole project script in prompt. |
| **1M-row ordinal drift / reorder lock contention** | Slow updates, lock waits when dragging shots | Spaced `i64` ordinals + local midpoint insert + rare scene-local rebalance inside `sql.tx_write`; keyset pagination everywhere; never renumber whole project. |
| **Deep-link / presigned URL expiry during long editing sessions** | Thumbnails or video playback 403 after 1h | Browser refreshes signed URLs via lightweight batch endpoint (`POST /assets/signed-urls { asset_ids }`) on 403 response interceptor or every 45 min for loaded nodes; CDN cookie auth alternative. |
| **ffmpeg filtergraph complexity on feature-length timelines** | Exports fail or take hours | Segment rendering to intra-frame intermediates + lossless concat; cache segment intermediates by per-segment hash so re-exporting after changing one scene only re-renders that segment! (Big win: segment-level cache makes feature film re-exports fast.) |

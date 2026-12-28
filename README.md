# FLICKLONG — AI Movie Studio in Blood

A feature-film director's studio built in **[Blood](https://github.com/anomalyco/blood)** (`0.0.25`), inspired by [Flick](https://flick.art/) and designed for long-form cinema: acts with many scenes, **one separate infinite canvas per scene**, canon-locked character/location/prop bibles, film-literate shot planning, dialogue audio direction, a non-linear timeline with real MP4 master export, and an AI Director chat that edits the film directly with diffs, approvals and Revert.

Product specification documents from the design phase are included at the root:
- [`design.md`](design.md) — product & architecture design
- [`specifications.md`](specifications.md) — detailed functional & API specifications
- [`user-workflow.md`](user-workflow.md) — end-to-end filmmaker workflows

## What works out of the box (offline, $0)

- **Story & Screenplay** — Fountain-style script editor with smart Enter (`Enter` saves & inserts next predicted block, `Tab` cycles block kind, `INT.`/`EXT.` creates a new scene), Project Memory, Focus mode, `.fountain` import/export, outline strip, and a draggable floating Story panel over the canvas.
- **Scene Canvases (1:1 per scene)** — HTML5 infinite canvas with pan/zoom, dot grid, lockable/collapsible sections, color-coded reference wires (`identity`, `environment`, `style`, `composition`, `audio_ref`, `lineage`), minimap, Tidy/Fit, right-click wiring, and an inspector with Direction, Lighting (Kelvin slider + key-light dial), Refs, Takes and Continuity tabs. Staged `gen_frame` / `gen_video` cards render inline **Run** pills.
- **Storyboard** — Flick-style Table and Gallery views with Frame/Sketch/Video picture modes, exact shot columns (`Picture`, `Description`, `Shot size`, `Angle / Camera`, `Lighting`, `Dialogue`, `Sound`, `Length`, `Status`), filters, bulk actions, row context menu (insert above/below, move scene, delete), shot planning and storyboard staging. **Takes** modal with Use take, Animate, A/B compare, provenance (seed/model/prompt) and delete.
- **World & Canon Bibles** — Cast turnaround sheets, face close-ups, costume continuity per Act × Character wardrobe matrix, Locations with compass azimuth plates and time-of-day clean plates, Props sheets, Visual Style presets, Reference Library and a real pixel-sampling **Image-to-Prompt** analyzer (6-color palette, Kelvin estimate, key direction, reconstructed prompt).
- **Audio Studio** — Teleprompter with speaker resolution, live microphone recording with meter, `ffmpeg` conversion to 48 kHz WAV, computed peak waveforms, Web Audio EQ voicings (dry, radio, telephone, muffled), 3-2-1 count-in, import and **scratch voice** synthesis for pre-cast timing.
- **Video Editor & Export** — Scene/Act/Film scoped timeline, Auto edit, clip move/trim, split at playhead, pack gaps, push-in scale keyframes, title overlays, dialogue/music audio tracks, and **Export** rendering an actual H.264/AAC scope master MP4 (1280×536 · 2.39:1 · 24 fps) via `ffmpeg`, plus CMX3600 EDL and shot manifest CSV sidecars.
- **AI Director Studio (chat dock)** — Local film-literate brain (works offline, no key needed) plus an optional OpenAI-compatible LLM brain. Writes scenes, plans shots, stages motion/storyboard batches into interactive **Approval cards** (partial approval, per-item model/prompt edits, cost estimates), tightens dialogue and lighting with inline diffs, and supports **Revert** that skips lines you have manually edited since. Also exposes a JSON-RPC `/mcp` endpoint.

## Generation providers

| Provider | Default state | Notes |
| --- | --- | --- |
| **Studio Concept Art (Local)** | On | Blood RGBA procedural cinema painter → JPEG (`image` package). $0, instant. Labeled honestly in UI — not FLUX/ComfyUI output. |
| **Studio Motion Clip (Local MP4)** | On | `ffmpeg` motion clip renderer (1280×536, 24 fps H.264 MP4). $0. Labeled `Studio Motion Clip (Local MP4)`. |
| **RunPod ComfyUI Serverless** | Off — set keys in Settings | Real Blood HTTP adapter (`runpod_submit_with_images`, status polling, S3/base64 output ingest) with generated API-format **Flux.1** and **Wan 2.2 I2V** workflow JSON. Requires RunPod API key + image/video endpoint IDs. |
| **OpenAI Images / Gemini Images** | Off — set keys in Settings | Real HTTP adapters; require API keys. |
| **LLM Director Brain** | Local brain on | Optional OpenAI-compatible `/chat/completions` endpoint via Settings (`llm_base`, `llm_model`, key). |

## Build and run

Requires [Blood 0.0.25](https://github.com/anomalyco/blood), `clang`/`lld` (or Blood's native linker setup), and `ffmpeg`/`ffprobe` on `PATH` for video/audio encoding.

```bash
# Verify the workspace (finish gate)
blood test
blood check .
blood lint .
blood build server.main -o bin/flicklong-server

# Run — seeds "The Last Ferry" demo film on an empty DB
./bin/flicklong-server
# Open http://127.0.0.1:8080

# Custom port / database path
FLICK_PORT=8090 FLICK_DB_PATH=data/my_film.db ./bin/flicklong-server
```

MCP endpoint: `POST http://127.0.0.1:8080/mcp` (JSON-RPC 2.0 `initialize`, `tools/list`, `tools/call`).

## Repository structure

- `workspace.blood` / `package.lock` — Blood workspace manifest and locked dependencies
- `core/` — pure domain types, prompt compilers, continuity math, Fountain parser, shot planner (`blood test` VM tests)
- `server/` — Blood HTTP layer & routes, SQLite schema/migrations, stores, generation pipeline & approvals, art renderer, audio processing, timeline/export, Director agent, demo seed, native integration tests
- `server/web_static/` — zero-build vanilla ES-module SPA served by the Blood server (`index.html`, `styles.css`, `js/`)

See [`AGENTS.md`](AGENTS.md) for Blood-specific conventions and contributor notes.

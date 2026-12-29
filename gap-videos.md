# Videos — Flick Docs & FLICKLONG UI/Feature Gap Analysis

> **What this document is (2026-12-29):** A page-by-page audit of FLICKLONG against the **Videos** topic of the official Flick documentation ([flick.art/docs](https://flick.art/docs)), with every image from those pages downloaded and embedded, exact UI details read from the actual pixels, and a concrete **MiniMax H3 on RunPod Pods** integration mapping based on [`runpod-integration.md`](runpod-integration.md).
>
> **What is implemented now vs audited:** Video generation gaps below are **not implemented yet** — this is the gap analysis and build plan. Two things from this request **are delivered now**:
> 1. All official Video doc images downloaded into [`ref/docs-videos/`](ref/docs-videos/) with `manifest.json`, GIF keyframes and a contact sheet.
> 2. The downloaded reference images are **used in the live UI** through a new, read-only **Video Motion Guide** (`server/web_static/js/video_guide.js`, `styles_ext_video_guide.css`, 16 images copied to `server/web_static/video_ref/`). It is reachable from Canvas `Video › → Motion prompt guide…`, the Animate menu, `Generate Video` modal’s `Motion guide` button, and Large Shot’s `Animate frame to video` modal. It contains prompt builders, H3 pod/parameter notes and clearly badged FLICKLONG status labels — it never claims unimplemented generation actions work. See [Appendix B](#appendix-b--how-the-downloaded-images-are-used-in-the-ui-now).

What FLICKLONG is missing, partially implements, or gets wrong relative to the official Videos docs — and how to close those gaps on our **auto-provisioned, network-volume-backed, idle-auto-deleting RunPod MiniMax H3 pod**, while keeping custom ComfyUI workflows (`runpod-integration.md` §16) as the escape hatch for capabilities H3’s built-in graphs do not have.

---

## Reference material

### Pages in the official sidebar *Videos* group (all 10 read)

| # | Page | URL | `<img>` tags | `<video>` embeds | Local files |
|---|---|---|---|---|---|
| 1 | Generate Video | [flick.art/docs/video](https://flick.art/docs/video) | 6 (5 unique URLs) | 2 (both 403) | `video-01.png` … `video-05.jpg` (`video-04.png` repeated twice in HTML) |
| 2 | Extend a clip | [flick.art/docs/extend-video](https://flick.art/docs/extend-video) | 1 | 0 | `extend-video-01.png` |
| 3 | Trim a clip on the canvas | [flick.art/docs/trim-on-canvas](https://flick.art/docs/trim-on-canvas) | 1 | 0 | `trim-on-canvas-01.png` |
| 4 | Direct one clear action | [flick.art/docs/direct-one-clear-action](https://flick.art/docs/direct-one-clear-action) | 1 | 3 (all 403) | `direct-one-clear-action-01.png` |
| 5 | Omni Reference | [flick.art/docs/omni-reference](https://flick.art/docs/omni-reference) | 1 | 0 | `omni-reference-01.png` |
| 6 | Generate Emotion | [flick.art/docs/generate-emotion](https://flick.art/docs/generate-emotion) | 4 | 0 | `generate-emotion-01.png` … `-04.png` (`-01` is byte-identical to `video-01`) |
| 7 | Seedance Performance Guide | [flick.art/docs/seedance-prompts](https://flick.art/docs/seedance-prompts) | 2 | 2 (both 403) | `seedance-prompts-01.png`, `seedance-prompts-02.png` |
| 8 | Blender to AI clip | [flick.art/docs/blender-to-ai-clip](https://flick.art/docs/blender-to-ai-clip) | 3 (incl. 1 GIF) | 1 (403) | `blender-to-ai-clip-01.gif`, `-02.png`, `-03.png` |
| 9 | Seedance Action Guide | [flick.art/docs/seedance-action-guide](https://flick.art/docs/seedance-action-guide) | 0 | 0 | None on page |
| 10 | Control the sound in a generated clip | [flick.art/docs/control-video-sound](https://flick.art/docs/control-video-sound) | 0 | 0 | None on page |
| | **Total** | **10 pages** | **19 `<img>` occurrences** | **8 `<video>` MP4s** | **18 files by URL / 17 distinct byte contents** |

- **Counts by content:** 19 `<img>` tags → **18 unique image URLs** → **18 local files** (18 PNG except `video-05.jpg`, and one `.gif`) → **17 distinct SHA-256 contents**, because `441f458484bc8105.png` (`video-01.png`) and `441f458484bc8167.png` (`generate-emotion-01.png`) are different URLs serving the identical 81,822-byte `+` menu screenshot.
- **`manifest.json`** (`ref/docs-videos/manifest.json`) records every page’s headings, each image occurrence’s original URL, `alt`, `local_file`, `width`, `height`, `bytes`, `sha256` (and GIF `total_gif_frames: 125` + extracted frame paths + `contact_sheet`), and every embedded video URL with its download error (`HTTP 403 Forbidden`).
- **Animated GIF:** `blender-to-ai-clip-01.gif` is **68,710,670 bytes (68.7 MB)** at **1920×1080** with **125 frames**. The original GIF is kept verbatim. Extracting all 125 full-HD PNGs produced ~165 MB of near-duplicates, so `ref/docs-videos/gif-frames/` keeps **14 distinct UI/action frames** (frames 0, 15, 24, 30, 40, 45, 54, 60, 71, 75, 90, 105, 120, 124) plus a labeled **`blender-gif-contact-sheet.jpg`** for quick viewing.

### What could not be downloaded (honest failures — on Flick’s side, not skipped silently)

All **8 embedded `<video>` MP4s** use Notion S3 pre-signed URLs (`prod-files-secure.s3.us-west-2.amazonaws.com/...X-Amz-Expires=3600...`) that were already expired when fetched and return **`403 Forbidden`** on both `HEAD` and ranged `GET` (verified on 2026-12-29). None carry a `poster` attribute, so no poster image can be pulled either:

| Page | MP4 filename inside S3 key | Result |
|---|---|---|
| Generate Video | `kitchen-best.mp4` | `403 Forbidden` (expired signature) |
| Generate Video | `kitchen-take-rejected.mp4` | `403 Forbidden` |
| Direct one clear action | `kitchen-take-a.mp4` | `403 Forbidden` |
| Direct one clear action | `kitchen-take-b.mp4` | `403 Forbidden` |
| Direct one clear action | `kitchen-take-c.mp4` | `403 Forbidden` |
| Seedance Performance Guide | `seedance-first-then.mp4` | `403 Forbidden` |
| Seedance Performance Guide | `seedance-camera-pullback.mp4` | `403 Forbidden` |
| Blender to AI clip | `010.mp4` (the mannequin driving video; the GIF does show the Blender mannequin and result) | `403 Forbidden` |

Where those MP4s were supposed to demonstrate motion (the three-take `kitchen-take-a/b/c` comparison, the two-part `seedance-first-then` / `camera-pullback` continuity, the rejected take example), this document relies on the surrounding text, the still screenshots, and the Blender GIF.

### Flick’s own caption / asset anomalies found in the actual pixels (important for UI reproduction)

Several captions and image files on Flick’s published pages do **not** match each other. We verified every file visually and record both the caption and what the pixels actually show so nobody rebuilds UI from a wrong caption:

1. **`video-03.png` (`441f458484bc81be.png`) caption is wrong for its pixels.** Caption says *“The settings panel under a new Image to Video node, on Frame to Video, with the source image as Start Frame and an empty End Frame. The Run button at the bottom right shows the credit cost…”*. **Actual pixels:** an image node with its root context menu open (`Image ›`, `Video ›`, `Audio ›`, `Save as Style`, `Add to folder ›`, `Add to storyboard`, `Add to Timeline`, `Convert to 3D scene`) — **no settings panel, no Start/End Frame, no Run pill visible**. The real Start/End Frame + Run panel is in `video-04.png` (partly behind the dropdown), `direct-one-clear-action-01.png` and `seedance-prompts-01.png`.
2. **`video-04.png` (`441f458484bc814f.png`) is embedded twice on Generate Video with two contradictory captions.** First caption: *“The Model dropdown open on a Frame to Video panel, with each model's credit cost on the right.”* (matches pixels — dropdown open with `Auto`, `HappyWan`, `MAGI-2`, `MiniMax H3 Fast`, `MiniMax H3 Max`, `Seedance 2.5 Draft`, `Kling 4.0` **over** the Frame to Video Start/End Frame panel). Second caption (after `Other ways to make a video`): *“The Omni Reference panel with one image and one video attached, and a prompt that mentions both with @.”* **Pixels are still the Model dropdown / Frame to Video panel, not Omni Reference.** The real Omni Reference panel is `omni-reference-01.png` (and `blender-to-ai-clip-03.png`).
3. **`seedance-prompts-01.png` caption overstates the prompt layout.** Caption says *“Image to Video on Seedance 2.5 with the prompt in two layers: what the character does, then what the camera does.”* Pixels show a **3-sentence single paragraph** (`The man at the far end of the table slowly looks up toward the camera. Static camera, locked framing. The room, the lighting, and the framing stay the same.`) — content is close, but not labeled `Character:` / `Camera:` lines like the prose example. Also notice the speaker icon present in its settings row.
4. **Placeholder node title differs by mode.** Generate Video prose says placeholder is titled `Image to Video`; that matches `video-04.png` background (`…age to Video`) and Frame to Video. In `blender-to-ai-clip-03.png`, an Omni Reference job’s placeholder is titled **`Omni Reference`** with subtitle **`Ready to generate video`** and a circle-check icon inside a dashed card. So title should follow action (`Image to Video` vs `Omni Reference`), or be consistent by design — Flick itself varies it.

### Secondary pages read for exact prices, models and sound behavior (outside sidebar Videos group, linked from these pages)

- [Model Credit Costs](https://flick.art/docs/model-credit-cost) — exact credit rates by model, resolution, duration and audio on/off, plus `Other` table (Edit Video, Upscale, SFX, TTS, Avatar, GIF).
- [Choosing a model](https://flick.art/docs/choosing-a-model) — `Auto` behavior, model description contents, Draft → Finish workflow, plan availability.
- [Character Dialogue](https://flick.art/docs/character-dialogue) — lip-sync models/limits and the explicit statement that **MiniMax H3** (like Wan 3.0) accepts **audio references up to 15 seconds** in Omni Reference (Seedance 2.5 up to 30 s).
- [Sound effects](https://flick.art/docs/sound-effects) — Generate Sound Effects input limits (1–60 s, ≤100 MB, MP4/MOV/WebM), `Keep Dialogue`, sound `Negative Prompt`, 3 credits/s (`Mirelo SFX 2.0` in Model Credit Costs).

### Comparison basis & caveats

- Code references point to current repo files (`server/*.blood`, `core/domain.blood`, `server/web_static/js/*.js`). Live read-only checks were run against `http://127.0.0.1:8080` (`/healthz` → `ok`; `GET /api/v1/models` confirmed only **2 video models**: `studio_animatic` and `wan22-i2v`, with `runpod_pod` absent).
- No generation jobs were triggered. The new UI guide was verified against an **isolated** server on port 8097 with a `/tmp` SQLite DB (never `data/`), then shut down and cleaned up. The pre-existing port-8080 server was left running.
- `gap-canvas.md` and the pre-implementation body of `gap-images.md` contain older gap claims that are **no longer true** (e.g. missing image `Image ›` actions, dark UI, missing Extract Frame on videos). This document audits **current code only** — image `Image ›` actions (`Edit & Merge`, `Adjust Color & Light`, `Inpaint`, `Remove Background`, `Change Style`, `Change Angle`, `Character Reference`, `Upscale Image`) now exist (`views_canvas.js:1734-1742`), video nodes do have pooled `<video>` playback and Extract Frame (`views_canvas.js:1725-1727`), and the whole UI is one unified light theme.

**Status labels:** `Missing` (no UI/schema/route), `Partial` (some of it exists, rest absent), `Broken` (UI or promise exists but miswired, ignored or produces wrong result), `UI mismatch` (visually diverges from reference even where functional).
**Priorities:** **P0** = data loss, broken job routing, misleading cost/free labels, or silent reference dropping; **P1** = core Video feature needed for MiniMax H3 Frame-to-Video / Omni workflows; **P2** = prompt-craft helpers, hosted-plan mechanics, browser-based performance capture, nice-to-have polish.

> **Structural differences to keep in mind (not defects by themselves):**
> - **Credits & subscription locks vs self-hosted BYOK + GPU pod:** Flick charges credits per generation (or per second) and shows 🔒 lock icons for models above your plan (`Casual`, `Standard`, `Pro`, `Studio`). FLICKLONG is self-hosted BYOK with API keys, `daily_cap_cents` budget caps, approval policies (`manual`/`auto`/`autopilot`), and — under `runpod-integration.md` — a GPU pod billed **per GPU-hour** while running plus a **monthly-billed network volume**. Showing `$` / GPU-hour rates instead of `●` credits and showing `Needs RunPod key` / `Accept H3 terms` / `Unavailable in region` instead of subscription locks is correct — **the gaps flagged below are where cost labels lie (`Free` on paid WAN rows, static `$0.45` ignoring duration), or where capabilities are accepted and silently ignored.**
> - **Flick’s model roster vs our backend:** Flick offers Seedance, Kling, Wan, HappyWan, MAGI-2, Muse Video 2, Veo, MiniMax H3 Fast/Max hosted. FLICKLONG cannot offer those hosted families without adding real adapters. Our intended video backbone is **MiniMax H3 on our RunPod Pod** (`runpod-integration.md`), plus existing local `$0` motion preview and any **custom video ComfyUI workflows** imported by the user (§16 of `runpod-integration.md`). Features tied to Seedance/Kling-specific model families are noted as prompt-craft/UI patterns we can implement model-agnostically, not reasons to fake those cloud models.
> - **3D Stage & Flickpedia:** Referenced by Omni/Blender docs (`3D stage export`, `Convert to 3D scene`, `3D Stage route`, Flickpedia SFX library) are **separate sidebar topics**, not in the Videos group. FLICKLONG has no 3D blocking stage; Blender video upload + custom pod workflow is the realistic path. They are cross-referenced below, not double-counted as 10-page Video gaps.

---

## Summary matrix

| # | Doc page | Local reference images | Overall state | Headline gaps (and MiniMax H3 path) |
|---|---|---|---|---|
| 1 | [Generate Video](https://flick.art/docs/video) | `video-01.png` … `video-05.jpg` | **Partial / Broken** | Only 2 video models (local ffmpeg motion, private-serverless Wan 2.2 I2V capped at 81 frames/5.06 s); no `runpod_pod` H3 yet; `Video ›` lacks Generate Video / Character Dialogue / Motion Reference labels and on video nodes only has Animate + Extract Frame; no Frame to Video / Omni tabs, no End Frame slot, no duration/resolution/audio/gear controls in video panel, no model `Auto`/cost ranges that respect duration, no orange source-ratio note, `1x` batch cost on Run missing; standalone/uploaded-image/text-note video jobs stage then fail (`video_needs_shot`, `no_start_frame`); Edit Video / Upscale Video / GIF absent. **H3 (`h3-video`) covers T2V + Start Frame + `last_frame` End Frame + 24 fps `17n+5` length + always-on sound.** |
| 2 | [Extend a clip](https://flick.art/docs/extend-video) | `extend-video-01.png` | **Missing** | No Extend Video action, no After/Before direction, no `Extend by` bounded dropdown, no Improve Prompt toggle, no combined source+extension credit/GPU quote, no seam/continuing-sound output. H3 `fl2va` does not give Flick’s native audio-continuous Extend out of the box — manual bridge (Extract last frame → H3 I2V → crossfade concat) is only a labeled approximation; real Extend uses an imported video-extend ComfyUI workflow on the pod. |
| 3 | [Trim a clip on the canvas](https://flick.art/docs/trim-on-canvas) | `trim-on-canvas-01.png` | **Partial / Broken** | Only Large Shot `Trim` modal with two number inputs on MP4 takes; no canvas node Trim (video or audio), no filmstrip/waveform, no looping kept range, no grip↔playhead red snap, no keyboard shortcuts (`Space`, `I`/`O`, arrows/`Shift`, `Enter`, `Esc`), no immediate-close + progress node beside original, no `"Name (Trimmed 0.04-1.25)"` label, Save not disabled on unchanged full range; backend trim doesn’t clamp out-point, omits `take_extras` and `meta_json`. |
| 4 | [Direct one clear action](https://flick.art/docs/direct-one-clear-action) | `direct-one-clear-action-01.png` | **Missing / Broken** | No Subject/Camera/Keep prompt builder; `video_item_prompt` prepends shot camera prefix even when it contradicts custom motion prompt and truncates fractional seconds (`0.5s`→`0s`); local `studio_animatic` lies with `supports_seed: true` and leaves `orbit`/`crane`/`handheld`/`follow` static while ignoring `move_speed`; no End Frame; no one-click Take A (subject) / B (camera) / C (both) comparison batch or 3-up synced player; manual Extract-last-frame bridge broken downstream by start-frame lookup ignoring `image_ref` assets/edges. |
| 5 | [Omni Reference](https://flick.art/docs/omni-reference) | `omni-reference-01.png` | **Missing** | No `Sections`/`Image`/`Video`/`Audio` slot rows, per-type counters (`1 of 30` etc.) or model-specific `Optional` boxes, no inline `@` thumbnail chips in prompt, no per-type model compatibility greying with reasons, no disabled `Frame to Video` tab with hover explanation; edge roles `start_frame`/`end_frame`/`motion_ref`/`audio_ref` allowed by canvas but ignored by video generation. **H3 Phase 2 `h3-ref-video` (`ref2va`) covers image refs (`ref_image_0..8`) + audio refs (≤15 s per Character Dialogue doc) after `/object_info` verification — video refs and Sections must route to custom `podwf_` workflows or be honestly disabled, never dropped.** |
| 6 | [Generate Emotion](https://flick.art/docs/generate-emotion) | `generate-emotion-01.png` … `-04.png` | **Missing** | Entire browser face-tracking → clay-head renderer → XY emotion mix pad (Joy/Sadness/Anger/Fear) → 2-person/4-person face selection → paired clay video + first-frame connected output nodes absent; plus its downstream use requires a **video-reference** workflow that built-in H3 `ref2va` does not provide. |
| 7 | [Seedance Performance Guide](https://flick.art/docs/seedance-prompts) | `seedance-prompts-01.png`, `-02.png` | **Missing (craft) / Partial (inspector)** | No `Character:`/`Camera:` layer composer, sequencing/time-window helpers, or 6-dimension voice performance helper; fullscreen modal lacks the Video metadata panel (`Extract Frame`, `Download Video`, `Dimensions`, `Duration`, `Aspect Ratio`, `Action`, `Model`, `Generation Time`, `Resolution`, full `Wire Prompt` with `@ImageN` tokens) and `<video autoplay>` without `muted` can be blocked; compiled prompt overwrites exact user prompt text. |
| 8 | [Blender to AI clip](https://flick.art/docs/blender-to-ai-clip) | `blender-to-ai-clip-01.gif` (+ 14 frames, contact sheet), `-02.png`, `-03.png` | **Partial / Missing** | Upload + AI still edit + Extract Frame first exist separately, but cannot combine edited still as **Image reference** + Blender clip as **Video reference** because video refs are ignored and role distinctions (`Image` vs `Start Frame`) are collapsed. Missing sliders-icon model settings popover, `Optional` ref boxes, per-model slot counts (`1 of 9` / `1 of 3`), `Omni Reference` placeholder card design. **Solution path: custom motion/V2V ComfyUI workflow on same pod via `runpod-integration.md` §16.** |
| 9 | [Seedance Action Guide](https://flick.art/docs/seedance-action-guide) | None (0 `<img>`) | **Missing (prompt craft / SFX audio)** | No 5-stage physical action template (Preparation → Attack → Contact → Reaction → Recovery), reference-role table prompt mapping, one-exchange-per-shot guard, multi-opponent staging helper, weapon path/contact fields, or timed sound-cue placement. `shot.sound` is plain text that never produces audio. Patterns are model-agnostic and work for H3 prompts; timed audio needs SFX audio pipeline. |
| 10 | [Control the sound in a generated clip](https://flick.art/docs/control-video-sound) | None (0 `<img>`) | **Missing / Broken** | No speaker `Disable audio`/`Enable audio` toggle for optional-audio models and no model `audio_mode` metadata (`always` / `toggle_default_on` / `toggle_default_off` / `none`). H3 is in Flick’s **“always sound, no switch”** group and our H3 graph muxes audio — so post-hoc sound handling is essential, yet editor Volume/Detach Audio/Restore/Mute Track don’t handle embedded clip sound and export strips `-an`. Generate Sound Effects (`Keep Dialogue`, sound Negative Prompt) missing; provider moderation/flag reasons dropped on RunPod video failure. |

### Cross-cutting defects that damage multiple Video pages

These underpin several per-page gaps. Fixing page UI without fixing these produces controls that submit jobs doomed to fail or silently discard inputs.

- **X1 — Video model registry & provider routing are narrow and unsafe for bad input (`P0` / `P1`):**
  - `models_catalog()` (`gen_providers.blood:237-245`) exposes exactly **2** video models: `studio_animatic` (`local`) and `wan22-i2v` (`runpod` private serverless, `available` only when both `runpod_key` and `runpod_vid_ep` exist). RunPod Public Endpoints (`gen_runpod_public.blood`) are **image-only** (14 slugs, all `kind: "frame"`, `supports_start_frame: false`).
  - `projects.video_model` column exists and defaults to `"studio_animatic"`, but `resolve_item_model` / `default_model_for` never read it (`gen_jobs.blood:129-140,248-257`) and `PatchProjectBody` cannot update it (`api_helpers.blood:116-130,296-314`).
  - `stage_items_full` (`gen_jobs.blood:270-326`) rejects unknown model IDs only for non-video (`:308-326`), so an unknown video `model` passes staging. It also only restricts providers for non-video: a video item with `provider: "openai"`/`"gemini"`/`"bfl"` falls into `step_external_image_gen` (`gen_jobs.blood:677`, `1153-1183`), renders a **JPEG**, and `finalize_gen_success` saves it as a `kind: "video"` take. In `step_runpod_gen`, the non-video branch (`gen_jobs.blood:982-1017`, including custom `runpod_image_template` workflows) is **unreachable dead code** because `:955-958` already returns non-video jobs to `step_runpod_public_image_gen`.
- **X2 — Start/end/motion/audio references on canvas are decorative for video (`P0`):**
  - Canvas allows 14 edge roles including `start_frame`, `end_frame`, `motion_ref`, `audio_ref` (`store_canvas.blood:96`).
  - But `start_frame_url_for_video` (`gen_jobs.blood:923-939`) reads **only** `params.source_take_id`, `shot.frame_take_id`, then newest succeeded frame take on shot. It never reads `start_frame` edges, `refs` (`role: "start_frame"`/`"base"`), or `source_node_id` image assets, and never reads any end-frame input.
  - `resolve_refs_for_gen` (`gen_refs.blood:103`) collects incoming edges broadly, but Wan only consumes the single `start_frame_url_for_video` image (`gen_jobs.blood:970-982`); local motion renderer ignores all refs.
  - Consequence on canvas (`views_canvas.js:1408-1420`, `1866-1875`, `1748-1755`, `2088-2093`; `cv_panels.js:801-807,840-846`): uploaded `image_ref` nodes have `ref_id = asset_path` and no `take_id`, so Animate passes `source_take_id: ""` and `shot_id: ""`; “Wire as start_frame reference” creates an edge `start_frame_url_for_video` ignores. Local fails at run time with `400 video_needs_shot` (`gen_jobs.blood:759`) and Wan with `no_start_frame` — both non-transient (`gen_jobs.blood:650-653`), so the user gets staged cards that fail after clicking Run instead of being rejected or working immediately.
- **X3 — Video parameters & capability metadata are missing (`P0` / `P1`):**
  - `StageItemIn` (`gen_jobs.blood:11-44`) has **no** `duration_s`/`duration_ms` override (duration always taken from shot or fixed 5000 ms fallback), no end-frame field, no `generate_audio`/`audio` flag, no separate camera-preset field, no ref-video/ref-audio fields, no resolution tier for video (`resolution` exists on `StageItemIn` but video worker ignores it), and `aspect_ratio` is not applied to default video W×H (always 1280×536 unless caller passes explicit W/H; even then local forces 1280×536 and Wan only rounds to mult of 16).
  - `ModelInfoView` (`gen_providers.blood:210-235`) lacks video-specific fields: allowed durations, video resolution tiers (`480p`/`720p`/`768p`/`1080p`/`2k` or pixel-grid presets), fps, audio capability/cost delta, max image/video/audio reference counts, motion-ref / lip-sync / extend / video-edit capabilities. Frontend therefore shows image controls on video panels.
  - `video_item_prompt` (`gen_jobs.blood:259-267` → `core.compile_motion_prompt`, `core/domain.blood:293-298`) hard-wraps custom `motion_prompt` into `"${speed} ${move_words}, ${secs}s continuous shot. Action: ${action}..."` using the **shot’s** `move_kind` and `move_speed`, truncating `duration_ms / 1000` to an integer (`0.5s` becomes `0s`) and prepending e.g. `slow push in` even if user wrote `Static camera`.
- **X4 — Local & Wan video engines over-promise what their parameters do (`P0` honesty, `P1` capability):**
  - Local `studio_animatic` claims `max_identity_refs: 4`, `supports_seed: true` (`gen_providers.blood:241`), yet local ffmpeg pixels depend only on start still and `move_kind` (`local_motion_vf_for_move`, `gen_refs.blood:280-290`). That filter implements `push_in`, `pull_out`, `pan_left`/`truck_left`, `pan_right`/`truck_right`, `tilt_up`, `tilt_down`; `orbit`, `crane`, `handheld`, `follow`, `zoom_in`, `arc_cross` all fall through to a **static crop/scale** with no motion. `move_speed` is ignored; output is fixed 1280×536 @ 24 fps and forces a `shot_id` even for standalone canvas clips.
  - Wan `wan22-i2v` uses `wan_frames_for_duration` (`gen_refs.blood:273-278`) at **16 fps**, `4n+1` frames, clamped **17–81 frames** (`<1000 ms` forced to 3000 ms) — maximum **~5.06 s** regardless of shot length or cost charged. Its ComfyUI graph (`build_wan_api_workflow`, `gen_providers.blood:200-208`) has `WanImageToVideo` only — no end frame, no T2V, no audio, no V2V.
- **X5 — Cost display, approval rows and provider billing disagree (`P0`):**
  - Dropdown video labels use fixed `est_cost_cents` (`sb_stage.js:73`, `cv_util.js:401`, `views_chat.js:1077`): WAN always shows `~$0.45` even for a 1s or 10s shot, and says `(needs RunPod key)` when `runpod_key` is present and only `runpod_vid_ep` is missing (`cv_util.js:402`, `sb_stage.js:74`).
  - `estimate_item_cost_for` (`gen_jobs.blood:112-119`) charges `45 * floor(dur_ms / 5000)` cents — a 5.1 s or 9.9 s clip estimates $0.90 while output is capped at 81 frames (~5.06 s), and a 1 s clip (17 frames) costs the same 45¢ as 5 s.
  - Approval modal (`sb_stage.js:132`) sets non-local row label via `modelCostRangeLabel(m0).replace('/img', '')`; for WAN `cost_usd_micros == 0`, so `modelCostRangeLabel` (`cv_image_studio.js:74`) returns **`"Free"`** while `itemUnitMicros` (`sb_stage.js:90-95`) falls back to `est_cost_cents` and footer total charges `$0.45` (or more). It also ignores server-computed `it.cost_usd_micros` from `stage_items_full` (`gen_jobs.blood:348,400`).
  - RunPod video completion charges `g.est_cost_cents` (`gen_jobs.blood:1072`), never actual `output.cost`, and drops provider failure details (`:1032-1033`) — which would also hide “audio flagged” reasons.
  - Local/standalone video jobs staged from text notes or `openStagePromptModal` compute costs before validating that a video model can actually run them.
- **X6 — Sound & music pipeline cannot deliver what sound docs promise (`P0` for silent H3 use, `P1` feature):**
  - Local MP4 is silent; Wan graph has no audio node. H3 pod graph (`runpod-integration.md:493,502-503`) explicitly decodes and muxes audio via `VAEDecodeAudio` + `VHS_VideoCombine` — matching Flick’s statement that **MiniMax H3 always makes sound and has no switch**.
  - `GenKeys` has `eleven_key`/`eleven_voice` (`gen_providers.blood:13-14`) but **no ElevenLabs HTTP adapter or TTS route**. “Scratch voice” (`audio_proc.blood:147-261`) is synthesized harmonic formant buzz (~115–180 Hz) for timing only — not intelligible speech. `POST /canvas/music-cue` (`music_cue.blood:11-73`) makes a 3-sine triad pad and has **zero callers** in `server/web_static/`.
  - Storyboard `sound` presets (`views_storyboard.js:1149-1170`) write strings (`'Room tone'`, `'Wind'`, etc.) into `shot.sound` — never audio. Auto edit only attaches existing `script_lines.audio_path` onto dialogue track.
  - Uploaded videos become assets (`reference_assets` / `video_ref` canvas nodes, `store_assets.blood:223-290`), not takes: `add_image_to_shot_full` always creates `kind: "frame"` (`image_tools.blood:331-358`) and there is no “use video asset as take/shot clip” route. `select_take_for_shot` (`store_shots.blood:569-591`) checks `status == 'succeeded'` but **does not verify `t.kind == kind`**, so a frame take can be selected into `video_take_id`.
- **X7 — Player, thumbnails, byte-range serving and inspector gaps (`P1`):**
  - Local staged video from an existing start frame never generates a poster (`prepare_local_video` only sets `thumb_path` when rendering a fallback still, `gen_jobs.blood:772-778,809-810`). When `thumb_path` is empty, `resolveImageSrc` (`cv_util.js:475-481`) falls back to `asset_path` (an `.mp4` URL) and `mediaCardHtml` puts it in `<img class="cv-media-img">` (`cv_nodes.js:121-129`).
  - `take_asset_path` (`store_shots.blood:164`) returns **`thumb_path`**, so `ShotView.video_asset` is a poster JPEG path (not video asset); Storyboard `picMode === 'video'` renders `<img>` via `mediaThumbForShot` (`views_storyboard.js:64-70,476`) and shows `▷ Ns` from **shot `duration_ms`** (`:461,477`) rather than the selected video take’s real duration.
  - Pooled video player (`cv_nodes.js:536-696`) has play/pause, scrubber, time text and mute toggle only — no volume slider, loop toggle, playback speed, frame-step, PiP, or fullscreen button (modal fullscreen exists separately). Custom fullscreen (`views_canvas.js:1990-2003`, `openNodeFullscreen`) renders `<video controls autoplay loop>` **without `muted`** (browser autoplay with sound is commonly blocked) and its prompt tip tells user to close modal to extract frame.
  - Byte-range serving (`serve_disk_file`, `api_media_tools.blood:37-83`) correctly returns `206`/`Content-Range`/`416` but reads the **entire file into RAM** on every request before slicing — large 1080p MP4s or many concurrent range requests will spike memory.
  - No `Generation Time` recorded on take finalize (`generations` has `created_ns`/`updated_ns` only, `schema.blood:35`; `updated_ns` later changes on patches — persist render duration into `takes.meta_json` at finalize). Large Shot Details stage prefers `vids.find(isTakeInUse) || vids[0]` rather than strictly `r.video_take_id` (`sb_large_shot.js:465-469`). “Show on canvas” on a take only locates an existing node and errors if none (`sb_large_shot.js:876-894`) instead of placing one. Extracting Frame at playhead from fullscreen modal is not supported.
- **X8 — Video Editor / timeline / export break the audio & timing outcomes Videos docs rely on (`P0` / `P1`):**
  - Timeline exists (`timeline_svc.blood`, `export_worker.blood`, `views_editor.js`): tracks `main`, `title`, `dialogue`, `music`; auto edit, split, trim, move, pack gaps; H.264/AAC MP4 + CMX3600 EDL + CSV export. Byte serving supports seeking.
  - **Title overlays are preview-only:** preview draws `title` track (`views_editor.js:350-359`), export renders only `track = 'main'` (`export_worker.blood:52`) and ignores `title` in audio. README line 21 currently over-claims title overlays in export.
  - **Embedded video sound is stripped and never mixed:** video segments render with `-an` (`export_worker.blood:144`); audio mix only selects non-main/non-title tracks (`:170`), so main clip `volume` slider and embedded H3 audio have **zero effect** in exported MP4. Preview `<video>` elements are `muted = true` and seek-snapshotted (`currentTime` snap on RAF) rather than `.play()`ed (`views_editor.js:328-338`), and `syncTimelineAudio` only plays `dialogue` and `music` tracks (`:410-426`).
  - **No `Detach Audio`, `Restore Original Audio`, `Mute Track` context menu, or `Add audio` toolbar picker** (referenced by Control the sound). Volume inspector exists but cannot affect main video audio because main audio is never in the mix graph.
  - **Video clip scale motion (`scale_from`/`scale_to`) is preview-only:** export applies static `scale/crop` to video clips and `zoompan` only to image clips (`export_worker.blood:116-143`).
  - **Timeline positions/gaps/overlaps ignored in video concat:** export sorts by `start_ms` and concatenates rendered segments back-to-back (`export_worker.blood:52,61-88`); gaps produce no black frames, overlaps never composite. EDL uses cumulative `tl_cursor` instead of `clip.start_ms` (`:263-275`); CSV titles not escaped for commas (`:268`).
  - **Export settings ignored:** `StartExportBody.resolution` is only saved/displayed (`timeline_svc.blood:40-44,198-205`); ffmpeg hardcodes **1280×536 @ 24 fps** (`export_worker.blood:116`), ignoring project `aspect_ratio`/`fps` — cropping H3 `16:9` (864×480) output into `2.39:1` 1280×536 silently loses the top and bottom of the frame. No `Add to Timeline` on video nodes on canvas (`addImageToTimeline`, `cv_imgactions.js:605`, hardcodes `kind: 'image'`, menu only on image branch `views_canvas.js:1755`).
  - **Trim backend & metadata:** `trim_take_into_new_take` (`ext_gen_api.blood:102-123`) accepts unclamped `trim_out_ms` (beyond source length), writes no `take_extras` row (loses width/height/cost), drops `meta_json` provenance, sets `cost_cents: 0`, and does not update `shots.video_take_id` or `in_use`. `detach_take` clears shot slot IDs without `rev` increment so undo restore (`rev = target_rev`) can skip.
- **X9 — Agent & MCP video tools are incomplete or misrouted (`P1`):**
  - Local Director `animate`/`make video` intent (`agent_director.blood:239-260`) stages video for **every shot in current scene**; `"only selected"` only checks `ctx.node_ids.len() == 0` and never filters by selected node IDs, and defaults `model: ""`/`provider: ""` to `studio_animatic` even when user expects AI video.
  - LLM tool loop (`agent_ext_tools.blood`) actually lists **14** tools (README says 13), of which only `stage_videos` is video-specific. `ArgsStageTool` has `model` (`:113`) but `llm_tools_catalog_json` (`:302`) omits `model` from `stage_videos` schema `properties`. `stage_videos` (`:236-249`) never sets `motion_prompt` or `source_take_id`, passes `ctx.node_ids` as generic `role: "reference"` images (ignored by video start frame), creates a `shot_id: ""` item when `shot_ids` omitted (fails `video_needs_shot` locally), and omits `provider` on constructed `StageItemIn` (can trigger `model_provider_mismatch` when `proj.provider` differs).
  - MCP (`POST /mcp`, `api.blood:326-443`) exposes 12 tools with **zero video generation/take/timeline/export tools** — only `get_generation_status` can read a video gen ID. `generate_images_on_board` is hardcoded `kind: "frame"`, `shot_id: ""`.
  - LLM chat messages are text-only (no `image_url` vision parts), so Director cannot inspect frames to review action/face/warp quality. No VLM QA scoring.

---

## 1. Generate Video

Source: [flick.art/docs/video](https://flick.art/docs/video). Headings on page: Before you generate · Generate a video from an image · Choose a model · Set duration, resolution, and aspect ratio · Write a motion prompt · Other ways to make a video · Motion Reference · Edit Video · Review the result · If something looks wrong · Next step.

### Reference screenshots (5 files, 6 `<img>` occurrences)

**`video-01.png`** — `+` menu on canvas (`Upload`, `Text Note`, `Generate Image`, `Generate Video`, `Generate Voice ›`, `Generate Music`, `Generate Emotion`; dark rounded-square `+` on left rail). Matches caption.

![Canvas + menu](ref/docs-videos/video-01.png)

**`video-02.png`** — Image node selected with its `Video` submenu open. Node top toolbar: heart, folder/box icon, title `Man in Red Sweater, Meeting R…`, pencil rename, divider, download, fullscreen, duplicate, `×`. Footer metadata right-aligned `GPT Image 2.5 | 2048 × 1152px` (or left/right depending line wrap — here `GPT Image 2.5 | 2048 × 1152px` above prompt), prompt text with `Show more ⌄`. Root context menu items in order: `Regenerate`, divider, `Image ›`, **`Video ›` (highlighted)**, `Audio ›`, divider, `Save as Style` (star icon), `Add to folder ›`, divider, `Add to storyboard` (filmstrip icon), `Add to Timeline` (clapper icon), `Convert to 3D scene` (globe icon). `Video ›` flyout: **`▷ Generate Video`**, **`🎤 Character Dialogue`**, **`↔ Motion Reference`** (move/arrows icon). Matches caption.

![Image node Video submenu](ref/docs-videos/video-02.png)

**`video-03.png`** — **Caption mismatch (see Reference material):** caption claims the Frame to Video settings panel with Start Frame, End Frame and Run cost, but actual pixels show only the image node with its **root** context menu (`Image ›`, `Video ›`, `Audio ›`, `Save as Style`, `Add to folder ›`, `Add to storyboard`, `Add to Timeline`, `Convert to 3D scene`) — no `Video` flyout and no settings panel.

![Context menu screenshot attached to settings-panel caption](ref/docs-videos/video-03.png)

**`video-04.png`** — The screenshot that actually shows the **Model dropdown + Frame to Video controls + Start/End Frame + Run pill**. Embedded **twice** on Flick’s page (second time with wrong Omni Reference caption — we embed it once here and note both captions):

- Top background: placeholder title fragment `…age to Video` (`Image to Video`) with circle-check icon, subtitle fragment `…to generate video`, and segmented tabs at top-right with **`Omni Reference`** tab **greyed out** while Frame to Video is active (`Frame to Video` active light tab).
- Dropdown open with left-aligned model names and right-aligned black-dot credit labels: `Auto` (`● 20-240`), `HappyWan` (`● 12/s`), `MAGI-2` (`● 64-480`), **`MiniMax H3 Fast`** (`● 20-240`), **`MiniMax H3 Max`** (`● 20-240`), `Seedance 2.5 Draft` (`● 84-630`), `Kling 4.0` (`● 47/s`).
- Settings row underneath dropdown: bordered pills `Auto ⌄` | `▭ 16:9 ⌄` (with small rectangle icon) | `720p ⌃` | `5s ⌃` (chevrons up inside select boxes).
- Below settings row: Start Frame thumbnail (~64×48px hallway image) with **`⇄` swap icon** between it and a dashed square **`+`** End Frame box; labels `Start Frame` and `End Frame` underneath.
- Large borderless-looking prompt area with text: *“The man stays seated and slowly looks up. Camera: locked wide shot.”*
- Bottom-right: outlined `1x` count box beside a large rounded black Run pill: `● 20 ↑` (white circle token icon + `20` + upward arrow).

![Model dropdown over Frame to Video panel with Start and End Frame and Run cost](ref/docs-videos/video-04.png)

**`video-05.jpg`** — 1920×1080 JPG start frame example from residency film *Xenogenesis*: character Cole from behind in a dim kitchen facing a fridge, with TV glow on left and warm orange counter/stools on right. Illustrates doc advice: one character, one room, one obvious target for action. Matches caption.

![Start frame example from Xenogenesis](ref/docs-videos/video-05.jpg)

*(Note: Flick’s second use of `video-04.png` after “Other ways to make a video” has the caption “The Omni Reference panel with one image and one video attached…” — see section 5 for the actual Omni Reference panel `omni-reference-01.png`.)*

### What already works in FLICKLONG

- `+` menu (`openPlusMenu` / canvas context menu, `views_canvas.js:1925,2185`) has **`Generate Video`**; image nodes have **`Video ›`** and an **`Animate`** hover button (`cv_nodes.js:110`) that opens `animateMenuForNode` (`views_canvas.js:1408`).
- Model dropdowns filter by `kind === "video"` and disable unavailable models (`modelOptionsHtml` in `cv_util.js` / `sb_stage.js`).
- Video cards use a **pooled `<video>`** overlay that survives pan/zoom and polling, with custom play/pause, scrubber, time text and mute toggle (`cv_nodes.js:536-696`). Byte-range HTTP serving supports seeking (`206`/`Content-Range`).
- Video `Image ›`-adjacent `Extract Frame` exists with first / playhead / last positions (`views_canvas.js:1725-1727`, `extractFrameFromNode`), backed by real `ffmpeg`.
- Two real video paths exist: local `$0` MP4 (`studio_animatic`) and Wan 2.2 I2V on a configured private RunPod serverless endpoint (`wan22-i2v`). Staging, approvals, budget caps, retry with same/new seed, cancel (`cancel_generation_full`), and Large Shot take selection/trim/detach/delete work on existing video takes.

### Feature & behavior gaps

| Priority | Gap | Evidence & required fix |
|---|---|---|
| **P0** | **Uploaded `image_ref` and wired `start_frame` cannot be animated reliably** (`Broken`) | `animateMenuForNode` (`views_canvas.js:1408-1420`) and `stageAnimateVariant` only pass `source_take_id` from `takeForNode(n)`. Uploaded images have `ref_id` path, no take → `source_take_id: ""`, `shot_id: ""` → local fails `video_needs_shot`, Wan fails `no_start_frame`. `start_frame_url_for_video` (`gen_jobs.blood:923-939`) ignores `start_frame` edges (`views_canvas.js:1751` offers a broken menu promise). **Fix:** resolve start image in priority order `start_frame` edge target asset/take → `source_node_id` take or `ref_id` asset file (image OR extract frame from video asset) → `source_take_id` → `shot.frame_take_id` → explicit fallback T2V only for models that support T2V. For local motion clip without `shot_id`, animate the resolved still instead of requiring a shot (or require/attach shot up front with clear validation at stage time, never worker-time surprise). |
| **P0** | **Invalid video model/provider accepted at staging** (`Broken`) | Unknown video `model` strings pass `stage_items_full`; non-`local`/`runpod` video providers fall into `step_external_image_gen` and save JPEG as video take. **Fix:** require `m` found in catalog with `m.kind == "video"` and `m.provider == provider` (after resolving `resolve_item_provider`), whitelist `provider in ("local","runpod","runpod_pod")` for video, return `400 model_kind_mismatch` / `400 video_provider_invalid` at stage and on `PATCH /generations/{id}` and in approval model changes. Remove unreachable dead image branch in `step_runpod_gen` (`gen_jobs.blood:982-1017`). |
| **P0** | **Prompt wrapper contradicts motion prompt & truncates duration** (`Broken`) | `video_item_prompt` wraps user text in shot’s `speed + move_words` prefix. **Fix:** when `motion_prompt` (or explicit motion prompt from panel) is non-empty, pass it as the primary motion text (append duration/consistency line only if not already specified); compute seconds as fractional with one decimal (`"${ms/1000.0}"` or clean integer when divisible by 1000) — never integer-truncate. Separate `camera_override` from shot default. |
| **P0** | **Cost & `Free` labels wrong for video; `Run` button lacks exact duration/resolution quote** (`Broken`) | Static `~$0.45` in dropdowns regardless of seconds; approval rows show `"Free"` for WAN (`sb_stage.js:132`); WAN charged 45¢/5s block while frames cap at 81 (~5.06 s). **Fix:** compute quote server-side from model rate card (per-second or per-resolution duration tier) using **snapped output duration/frames** (`wan_frames_for_duration` for WAN, `17n+5` at 24 fps for H3); fix `modelCostRangeLabel` so non-zero `est_cost_cents` / duration cost never yields `Free`; pass `it.cost_usd_micros` into approval rows; show duration-aware option labels. |
| **P1** | **No `Frame to Video` / `Omni Reference` segmented tabs on video panel** (`Missing`) | Flick’s panel under `Image to Video` placeholder has both tabs at top, remembers last-used tab, opens Omni automatically when started from video/audio, and greys `Frame to Video` (with hover reason) when video/audio refs are connected. FLICKLONG video UI is Animate flyout (`views_canvas.js:1425-1428`) or modal (`openStagePromptModal`, `:2060`) or image `#cv-imgpanel` gear row (`cv_panels.js:581-609`), and staged video cards hide settings gear (`cv_nodes.js:152-165`). **Fix:** build a dedicated under-placeholder Video settings panel component with both tabs and model-driven control visibility. |
| **P1** | **Placeholder node design & title/edges** (`UI mismatch`) | Flick places a dashed placeholder card with circle-check icon, title `Image to Video` (or `Omni Reference`) and subtitle `Ready to generate video`, already wired from source image (`placeholder` generation node). FLICKLONG places `gen_video` node via `stage_items_full` in a bottom `Generated Media` grid when no placement anchor is given (`gen_jobs.blood:148-183`) or offset from source node. **Fix:** create placeholder `gen_video` node immediately beside source (or inside its section, offset right by `w + 60`, avoiding collisions), wire `start_frame` (or ref roles in Omni) edges explicitly, and render progress + exact stage label on placeholder during pod wake and render. |
| **P1** | **Start Frame / End Frame slot row with `⇄` swap missing** (`Missing`) | No End Frame UI anywhere, `supports_end_frame: false` on both models, `StageItemIn` has no end-frame field. **Fix:** render Start Frame thumbnail + `⇄` + optional End Frame `+` tile when `m.supports_end_frame`; `⇄` swaps start/end sources; allow choosing from canvas click-pick, asset picker, shot frame takes, or wired `start_frame`/`end_frame` edges. Add `end_take_id`/`end_frame_node_id` to `StageItemIn` and `end_img`/`LoadImage` node in H3 graph (verify `last_frame` on live pod `/object_info` first). |
| **P1** | **Duration, Resolution, Aspect, speaker toggle, sliders/settings popover row missing** (`Missing`) | Video gear row only shows static aspect dims text; no `5s ⌃` duration select, no `720p/768p/1080p` resolution select, no speaker icon, no sliders-icon extra settings popover. Settings row chevrons on Flick point up (`⌃`) inside rounded-outline boxes. **Fix:** render settings row strictly from `ModelInfoView` video metadata: Model (`Auto ⌄` optional) · Aspect ratio (`16:9`) with orange note when model follows source image (`"Follows source image: 864 × 480"`) · Resolution preset (only if model supports multiple) · Duration options (`5s`, `10s`, etc. from model) · speaker icon only when audio toggleable (or non-interactive `"Sound always on (MiniMax H3)"` note for H3) · sliders button opening popover for model-specific extras (seed, steps, CFG if applicable, camera/control params — never negative prompt for H3). |
| **P1** | **`@` asset mention inside video prompt missing** (`Missing`) | Textarea in `openStagePromptModal` and `#cv-genpanel` is plain text; no `@` autocomplete inserting reference chips or mapping them to model tokens. `Image ›` prompts use refs chips but not inline `@Name` tokens. **Fix:** implement `@` picker filtered to compatible attached/available canvas assets; store structured mention tokens (`@Image1` ↔ stable node/asset ID list in `params_json`) and render rich thumbnail chips in prompt (see §5) while serializing prompt text with exact reference tokens expected by target model. |
| **P1** | **Model dropdown lacks `Auto`, credit/cost range semantics, model descriptions and plan/key lock reasons** (`Partial`) | Flick dropdown includes `Auto` (chooses by speed/value/capability) plus right-aligned ranges (`12/s`, `20-240`) and each model’s description covering max length, audio behavior, start/end frame support, resolutions, speed and cost (`choosing-a-model`). **Fix:** show per-model description tooltip/submenu with max duration, audio mode, start/end support, resolutions and pod hourly/GPU estimate; label unavailable reasons accurately (`Set RunPod video endpoint` vs `Set RunPod API key`, `Accept MiniMax H3 terms`, `H3 video licence not offered in your territory`). Optional rule-based `Auto` profile can pick cheapest compatible available model under user budget cap — never pick silently over budget. |
| **P1** | **Draft → Finish / 2-pass resolution upgrade workflow absent** | Flick `choosing-a-model` recommends testing on Draft/low-res and finishing the chosen take at higher resolution (while warning a new generation may differ). `runpod-integration.md` §8.3 has optional **2-pass 2 MP finish** (`MinimaxH3LatentUpscaler3D` + 2-step latent refine) as Phase 2. **Gap:** no `Finish / Render at higher resolution` action on H3 draft takes, no lazy `upscaler3d` model trigger, and no linkage from draft take to finished derivative take. **Fix:** implement 2-pass H3 finish graph (or latent reuse from saved draft latent where supported) as a `Finish take` action that creates a new take linked to draft (`meta_json.draft_take_id`) and clearly notes pixel motion may differ slightly. |
| **P1** | **Other ways to make a video — 8 of 9 missing** (`Missing`) | From doc bullets: `Omni Reference` (§5), `Motion Reference` (below), `Character Dialogue` (secondary page), `Edit Video`, `Video Upscale`, `Extend Video` (§2), `Generate Sound Effects` (§10), `Trim` (§3), `GIF` (`GPT Image 2.6 GIF` in Frame to Video model dropdown, 4/9/16 frame options costing 4/9/22 credits per Model Credit Costs). FLICKLONG has none of the AI ones and no GIF output format. **Fix:** surface entries in `Video ›` menu and/or video panel tabs — enabled only when a real backend workflow/model supports them; for unimplemented ones either hide (Flick’s rule: *“If a setting you expect is missing, the selected model does not support it”*) or show disabled with clear `Not available on configured backend` subtitle (never fake success). GIF output can be supported honestly via local `ffmpeg` palettegen MP4→GIF conversion of any finished video take (`$0`, lossless-ish frame rate cap, labeled local format conversion — distinct from Flick’s `GPT Image 2.6 GIF` model). |
| **P1** | **Motion Reference sub-flow absent** | Required slots: `Reference Image` + `Motion Reference` video; menu `Video › Motion Reference` on image **or** video nodes; `Model`, `Duration`, `Resolution` constrained by model and `Character Orientation` (`image` vs `video`); `Keep Original Sound` toggle; optional prompt; Run cost; input limits validation with clear rejection message. **FLICKLONG:** zero of these. **Backend reality:** needs a video-reference model/workflow. H3 `ref2va` image/audio refs alone do not implement motion-video transfer — use an imported motion-transfer ComfyUI workflow (`pod_workflows`, `capability: "motion_ref"`) on the same pod (§16 of `runpod-integration.md`) or a real cloud video model adapter. Validate source clip length against model input limit at stage time and state `Character Orientation`’s effect on max duration in UI. |
| **P1** | **Edit Video (AI video-to-video transform) absent** | Spec: `Video › Edit Video` on video node → placeholder with `Source Video` attached slot, `Model` (e.g. Kling O3 Pro, Gemini Omni Flash in doc), input format/size/length limit check, prompt naming **one change + what stays** (“replace the wall with blue tiles; keep the person and camera movement”), model settings including `Keep Original Audio` on Kling O3 Pro vs `Temperature` + regenerated-audio warning on Gemini Omni Flash, Run cost, new video node output (timing-only changes should use editor Speed instead). **FLICKLONG:** image edit exists; video V2V nonexistent. **Path:** custom V2V ComfyUI workflow on pod (`pod_workflows` tagged `edit_video`, binding source video frames via `LoadVideo`/`VHS_LoadVideo` pack — declare required packs in `node_packs_json` per §16 of `runpod-integration.md`); persist `Keep Original Audio` choice by remuxing original audio track onto edited frames via `ffmpeg` when source audio is preserved, and state clearly when a workflow regenerates audio instead. |
| **P2** | **Video Upscale (separate resolution action) absent** | Flick has dedicated Upscale Video (Topaz Upscale 16 credits at 1k/2k/4k, Bytedance Upscale 1/3/6 credits at 1080p/2k/4k in Model Credit Costs `Other` table) distinct from Edit Video. FLICKLONG only has local image upscale (`image_tools.blood:266-329`). **Path:** `$0` local `ffmpeg` lanczos upscale with optional mild sharpening to a **new** video take (honestly labeled `Local ffmpeg upscale (no new detail synthesis)` — never claim AI super-resolution), plus optional imported AI upscale pod workflow (e.g. Topaz/Real-ESRGAN/Video2X-style ComfyUI workflow via `pod_workflows`). |
| **P2** | **Model-specific prompt habits & negative prohibitions on H3** | `h3-video` uses `BasicGuider` CFG 1 with **no negative prompt** (`runpod-integration.md:389`). Any UI negative prompt or appended `"no text, no watermark…"` prohibition string on H3 video would either be ignored or injected into positive prompt. **Fix:** `supports_negative: false` for H3 video profiles; hide negative prompt UI; never fold negative text into H3 motion prompt silently (warn if user adds prohibitions: use positive preservation wording like *“keep lighting unchanged”* instead). |

### MiniMax H3 model facts from Flick’s own docs (context for our pod labels — credits are Flick-hosted pricing, not our costs)

From `model-credit-cost` and `video-04.png`:
- Model families named in Generate Video prose: **MiniMax H3**, Seedance, Kling, Wan, HappyWan, MAGI-2, Muse Video 2, Veo.
- **Frame to video table:** `MiniMax H3 Fast` — `768p · 5s` = **20 credits**, `2k · 5s` = **80 credits**. `MiniMax H3 Max` — `480p · 5s` = **20 credits**, `768p · 5s` = **40 credits**, `2k · 5s` = **80 credits**. Dropdown screenshot shows ranges `MiniMax H3 Fast ● 20-240` and `MiniMax H3 Max ● 20-240`.
- **Reference to video (Omni) & Other tables:** `MiniMax H3 Max` again at 20 / 40 / 80 credits for 480p / 768p / 2k at 5s; and `MiniMax H3` — `5s` = **95**, `10s` = **190**, `15s` = **285** credits, with `+8 more (5-15s, ~19/s)` (~19 credits/second).
- **Plan locks on Flick:** `Auto`, `Pruna Draft`, `MiniMax H3 Fast` and `MiniMax H3 Max` are available on Flick’s Free plan; `✕` in table marks higher-plan requirement (base `MiniMax H3` in Omni/Other has `✕` on Casual 500 column in doc table). In FLICKLONG there are no subscription plans — access gating is RunPod API key + H3 terms acceptance + territory licence eligibility + budget caps.
- **Sound cost on H3:** `How pricing works` explicitly lists MiniMax among models that **include sound at no extra cost**.

### Review checklist & troubleshooting from Generate Video (apply to our takes UI)

Flick asks users to watch the **entire clip including the last second** and check: same character face; requested action actually happened; nothing warps/melts/appears; camera move matches (or stays still); usable cut point. Troubleshooting mapping:
- Face changes → shorten clip, reduce head movement in prompt, better-lit clear source face (FLICKLONG can surface this as a `Retry with adjustments` hint on failed/flagged takes).
- Motion wrong/too fast → single action + pace word (`slowly`, `gently`); if ignored, try another model with same prompt (our `Retry with same prompt on another model` can preselect `h3-video` 8-step vs 4-step or custom workflow).
- Warping/drifting objects → reduce camera movement (bigger moves force model to invent unseen scene).
- Nothing happens → name moving subject explicitly and state visible change rather than intention.
- Clip rejected/fails → show exact provider/pod error message (must fix Wan/H3 error detail dropping); advise adjusting blocked source image or prompt rather than blind resubmit (and surface flag reason in `generations.error`, never generic `"Job failed"`).

---

## 2. Extend a clip

Source: [flick.art/docs/extend-video](https://flick.art/docs/extend-video).

### Reference screenshot

**`extend-video-01.png`** — Video node titled `Ceo Checkin`, custom player bottom bar (pause circle icon, scrubber, speaker mute icon), footer right text **`1920 × 1080px | 30.0s`**. Root menu subset: `Image ›`, `Audio ›`, **`Video ›` (highlighted)**, divider, `Add to folder ›`, `Add to storyboard`, `Add to Timeline`. `Video ›` flyout contains **7 items in exact order with these icons**:

1. `▷` **Generate Video**
2. `✂` (scissors) **Trim**
3. `🏷`/pencil-tag icon **Edit Video**
4. `↔` (horizontal arrows pointing outward/inward) **Extend Video**
5. `♪` (music note) **Generate Sound Effects**
6. `HD` badge icon **Upscale Video**
7. `↔` (move/cross-arrows icon) **Motion Reference**

Matches caption. Compare FLICKLONG’s video-node `Video ›` (`views_canvas.js:1722-1729`): `Animate (Local Motion Clip — Free)`, `Animate (Wan 2.2 I2V — RunPod)`, 3 Extract-frame items, and (added in this pass) `Motion prompt guide…`. None of the 7 Flick items use Flick’s action names except indirectly under Animate.

![Video node Video menu with Extend Video and seven actions](ref/docs-videos/extend-video-01.png)

### Flick behavior spec (from doc text)

- **Result shape:** one combined clip containing the original + new footage **seamlessly joined with matching continuing sound** (“with no seam to hide”) — arrives ~3 minutes later as a **new node** on canvas.
- **Controls in Extend panel:**
  - `Extend by` dropdown: options from **+2s** up to what still fits in total cap; longer options **do not appear** for a long source clip.
  - `Extend direction`: **`After the clip`** or **`Before the clip`** (Wan 3.0 & Seedance 2.5 only; HappyWan is After-only and must not offer Before).
  - Prompt describing **only what happens in the new footage** (doc explicitly warns describing setting causes model to build a new scene).
  - `Resolution` selector.
  - `Generate Audio` toggle **on by default and costs the same either way**.
  - `Improve Prompt` toggle (on by default with Wan 3.0): rewrites prompt to describe only new footage so the model doesn’t rebuild the scene.
  - `Run` button showing **exact cost computed on the whole billed result**, with launch discount label if applicable.

### Model input limits & pricing (Wan 3.0 / Seedance 2.5 / HappyWan)

| Model | Source clip limits | Extension lengths | Direction | Billed duration & credits (Flick reference) |
|---|---|---|---|---|
| **Wan 3.0** | ≤15 s source; MP4 or MOV; ≤100 MB; source + extension ≤ **30 s** | `+2s` up to `min(cap - source, …)` | After or Before (Standard plan or higher on Flick) | Charged on **whole result** (source + extension): **12 cr/s** at 720p, **6 cr/s** at 480p, **24 cr/s** at 1080p. Example: 5s extended by 5s = 10s billed = 120 cr at 720p. |
| **Seedance 2.5** | 2–30 s source; MP4 or MOV; ≤200 MB. Real people’s faces **declined** per doc. | adds **4 to 30 s** | After or Before (Standard+ on Flick) | **29 cr/s** at 720p (**13** at 480p, **71** at 1080p) billed seconds = **`new_s + max(source_s, 2/3 × new_s)`** (doc wording: *“on the new footage plus the clip, or plus two-thirds of the new footage if that is longer”* — two-thirds compared against clip length). Example from doc: 5s clip + 5s extension → `5 + max(5, 3.33) = 10s` → **10 × 29 = 290 credits** at 720p. |
| **HappyWan** | 2–45 s source; MP4 or MOV; ≤100 MB | **+2s to +45s** | **After only** (Casual / $1 trial allowed on Flick) | **24 cr/s** at 720p (**12** at 480p, **48** at 1080p) on source + new. 5s + 5s = **240 credits** at 720p. |

`Model Credit Costs` `Other` table also lists Extend-relevant rates (`Wan 3.0 5s total 60 / 10s total 120 / 15s total 180`, `+26 more (2-30s, ~12/s)`, `Seedance 2.5 per second 13` etc.) — consistent with `12 cr/s` and `~13/s` base figures.

### What already works in FLICKLONG

- **Extract Frame (`last`)** works on video nodes and extracts near-last frame (`-sseof -0.5`, `store_assets.blood`) into a JPEG asset placed on canvas (`views_canvas.js:1725-1727`). Doc itself mentions Extract Frame `Last frame` as *“the older way to continue a clip from its last frame”* (linked in Extend’s Next section).
- Shot-based video staging and manual concatenation exist at a basic level on timeline export.

### Gaps & how to implement honestly (with H3 pod mapping)

| Priority | Gap | Detail & fix |
|---|---|---|
| **P1** | **Extend Video action, panel & route entirely missing** | Add `extend` capability/profile and `Video › Extend Video` opening panel with `Source Video` slot, `Extend by` (`+2s`…computed max), `Extend direction` (`After`/`Before`, hidden/After-only when model disallows Before), prompt, `Resolution`, `Generate Audio` (where supported; hidden with note for H3), `Improve Prompt` (can be a real LLM rewrite step via configured `llm_*` keys that asks LLM to rewrite into “only new action, no scene description”, and **hidden or labeled deterministic template when no LLM key** — never fake LLM rewrite), Run quote. Store `extend_source_take_id`, `extend_direction`, `extend_by_s` in `StageItemIn` / `params_json`. |
| **P0** | **Timeline/concat path cannot deliver seam-free picture or sound** | Current export (`export_worker.blood`) drops main video audio (`-an`), concatenates without honoring overlaps/crossfades or positions, and re-encodes fixed 1280×536. Even a manual last-frame continuation stitched via Auto edit loses original sound. **Fix first:** export segment pipeline supporting embedded main-track audio mix (`adelay`/`amix` with per-clip `volume` and fade curves), accurate per-clip placement (`start_ms`, gaps as black/`anullsrc`), and `acrossfade`/`xfade` or short boundary crossfade option so joined clips don’t click. |
| **P1** | **No native Extend model on built-in H3 graph — distinguish true Extend from Frame-chain continuation** | MiniMax H3 `fl2va` is a first/last-frame model, not an arbitrary-clip continuation model with audio-continuation input in our §8.3 graph. **Two honest options:** (a) **Frame-chain continuation (`Extend from last frame`)** — extract exact last frame with `ffmpeg -sseof` accurate frame seek (current `-sseof -0.5` grabs 0.5 s early — add exact last-frame mode for continuation!), run H3 `h3-video` I2V on it with new-footage-only prompt, and join with a short crossfade + audio crossfade locally via ffmpeg; label UI clearly `Continue from last frame (new generation — seam may show)`; (b) **True Extend Video** — user imports a Wan/H3 V2V extension ComfyUI workflow through `runpod-integration.md` §16 (`pod_workflows`, `capability: "extend"`) which binds `LoadVideo`/frame-batch context overlap and audio input on the same pod. Never label (a) as *“no seam, sound continues without a jump”*. |
| **P1** | **Extend validation & quote math missing** | Validate format (`mp4`/`mov` — FLICKLONG stores extensions lowercased; check MIME/probed codec too), file size (≤100/200 MB), source duration bounds, and `source + extend ≤ 30s` (or workflow’s cap) **at stage time**. Compute quote from model’s exact formula (whole result vs new footage vs 2/3-new rule) including resolution multiplier and `Generate Audio` cost delta — never flat `est_cost_cents`. For pod GPU billing, quote estimated active GPU render time of new footage on selected resolution (not source duration), while showing note if model bills by total result seconds. |

---

## 3. Trim a clip on the canvas

Source: [flick.art/docs/trim-on-canvas](https://flick.art/docs/trim-on-canvas).

### Reference screenshot

**`trim-on-canvas-01.png`** (1760×1364) — Large light modal/editor view:
- Top-right small **`×`** close icon (no title bar text — clean minimal header).
- Large 16:9-ish video frame of character in red sweater holding playing card, **paused on first frame**.
- Centered row below video: small outline triangle **`▷`** play icon + text **`Clip duration   30.0s`** (duration bold-ish/larger).
- Full-width horizontal **filmstrip strip** made of repeated sampled thumbnails across the timeline, enclosed by a coral/salmon (`#f66` family) selection border with solid coral vertical **grip handles at each end** with white inner bars (and small notch ticks on outer edge). No dark overlay dimming in this screenshot’s kept full-range state (when trimmed, out-of-range regions dim in typical implementations — doc only specifies grips, kept range loop and playhead).
- Bottom-right buttons: **`Cancel`** (text/plain ghost) and **`Save as new clip`** (solid grey rounded button — disabled/greyed appearance in initial full-range capture; turns dark/active when range changes).

Matches caption.

![Canvas trim editor with filmstrip and grips](ref/docs-videos/trim-on-canvas-01.png)

### What already works in FLICKLONG

- `POST /api/v1/takes/{id}/trim` (`ext_gen_api.blood:87-123,223`) re-encodes an `.mp4` take with `ffmpeg -ss`/`-t` into a **new `succeeded` take** (original preserved), with non-destructive UI in Large Shot (`openTrimModal`, `sb_large_shot.js:925-952`) and row/take menu entries `Trim` / `Trim video take…` (`:758,778,797`).
- Audio waveforms (`peaks_json`) and video thumbnail extraction already exist in the codebase (`store_assets.blood` poster extraction, audio peak computation), which can supply filmstrip tiles/waveform without inventing new decoders.

### Feature, behavior & backend gaps

| Priority | Gap | Detail & fix |
|---|---|---|
| **P1** | **No Trim entry on canvas video or audio nodes** | Flick: select video or audio node → `Video` (or `Audio`) → `Trim`. FLICKLONG: `Audio ›` menu exists separately; `Video ›` on video nodes has no Trim, and `openTrimModal` is internal to `sb_large_shot.js` and requires a `TakeRow` (`t.id`, `.mp4`), so uploaded `video_ref` / `audio_ref` asset nodes (which have no take row) cannot be trimmed at all. **Fix:** backend trim endpoint for **asset paths** as well as takes (`POST /api/v1/media/trim` accepting `{source_kind: "take" / "asset", id, trim_in_ms, trim_out_ms}`) supporting `.mp4/.mov/.webm/.mkv` video and audio extensions; place result as a new `gen_video`/`video_ref` or `audio_ref` node on canvas rather than only a shot take. |
| **P1** | **Trim editor UI is two number inputs, not visual trimmer (`UI mismatch`)** | Build dedicated light modal matching `trim-on-canvas-01.png`: close `×` top-right; `<video>` preview (muted loop preview of kept range; for audio `<audio>` + peaks waveform canvas); `▷ Clip duration X.Xs` centered readout (update label to selected range duration vs source duration — Flick shows `Clip duration 30.0s`); filmstrip row built from N evenly spaced thumbnails extracted via `ffmpeg` into a temp/cache contact strip or client-side `<video>` seek canvas capture (client canvas capture is free and instant for local `/media/` URLs — same-origin, no taint!). Coral grips left/right with pointer drag, translucent dim outside kept range, draggable white playhead line, click track to jump playhead, drag inside kept range to slide window preserving span. |
| **P1** | **Kept range loop, grip snapping & red playhead absent** | Implement `requestAnimationFrame` loop check: when preview time ≥ `trimOut` wrap to `trimIn` while playing; grip pointer position snaps to playhead when ` / t - playhead /  ≤ snapThresholdMs` (e.g. 40 ms) and sets playhead CSS color red while snapped. Save button disabled when `trimIn <= 1ms && trimOut >= durationMs - 1ms` (`Save as new clip is greyed out` when range unchanged). |
| **P1** | **Keyboard shortcuts absent** | Bind on modal mount, removed on close, ignoring shortcuts when focus in text input: `Space` play/pause (`preventDefault`), `I`/`O` set start/end at playhead (clamp `in < out` min 1 frame ~42 ms at 24 fps), `ArrowLeft`/`ArrowRight` step ±1 frame (`1000/24` ms or probed fps) and `Shift+Arrow` step ±1 s (`1000` ms), `Enter` save (only when enabled), `Esc` cancel. Show shortcut hints in a small footer/help row. |
| **P1** | **Save flow, naming & node placement differ** | Flick: closes editor **at once** on Save, new node appears **beside original or in its section** showing progress, named `"Dance (Trimmed 0.04-1.25)"` (`(Trimmed <inSec>-<outSec>)` formatted to 2 decimals), **not connected to original**. FLICKLONG: waits for fetch before closing modal (`sb_large_shot.js:942-943`), names take generic label, selects it in Large Shot only, leaves canvas unchanged. **Fix:** create `reference_assets` row (or detached take row with `shot_id: ""`) + canvas node immediately in `queued`/`processing` status with label `<baseName> (Trimmed ${inS.toFixed(2)}-${outS.toFixed(2)})`, close modal immediately, run trim asynchronously (or via background tick job — never block HTTP worker for long files), and place node near original respecting section bounds. Do **not** add `lineage` edge from original (Flick explicitly says not connected). |
| **P0** | **Trim backend robustness bugs** | `trim_take_into_new_take` (`ext_gen_api.blood:102-123`): (1) does not validate `trim_in_ms < trim_out_ms` or `trim_in_ms >= 0` on server (client checks `inS >= 0 && outS > inS`, direct API can send invalid/negative values); (2) does not clamp `trim_out_ms` to probed source duration (overlong `-t` silently outputs truncated file whose metadata claims otherwise); (3) probes resulting duration? — inspect and store real probed duration/width/height into `takes.duration_ms` and `take_extras` (currently omitted); (4) copy `meta_json` provenance (add `trimmed_from: orig.id`, `trim_range_ms: [in,out]`); (5) keep `cost_micros: 0` honestly with `cost_cents: 0` labeled Free/local trim; (6) only accept video/audio extensions with clear `400 trim_unsupported_format` (currently checks `.mp4` suffix only — uploaded `.mov` video fails even though Flick trims MOV). Also fix `detach_take` `rev` bump (`store_assets.blood:338-353`) so undo of detach restores shot slot IDs correctly. |

---

## 4. Direct one clear action

Source: [flick.art/docs/direct-one-clear-action](https://flick.art/docs/direct-one-clear-action). The 3 embedded comparison MP4s (`kitchen-take-a/b/c.mp4`) are 403-expired; only the still panel screenshot below downloaded.

### Reference screenshot

**`direct-one-clear-action-01.png`** (1044×620) — Clean Frame to Video panel capture matching caption:
- Top segmented control: **`Frame to Video`** active (white) / **`Omni Reference`** inactive (light grey fill on right half).
- Settings row: `Auto ⌄` | `▭ 16:9 ⌄` | `720p ⌃` | `5s ⌃` — note **no speaker icon** here (Auto model’s audio toggle not shown in this capture, or Auto undecided — contrast `seedance-prompts-01.png` where Seedance 2.5 speaker icon appears).
- Start/End row: hallway Start Frame thumb, **`⇄`** horizontal double-arrow icon, dashed End Frame `+` box; labels `Start Frame`, `End Frame`.
- Prompt area (3 lines): **`The man at the far end of the table slowly looks up toward the camera. Static camera, locked framing. The room, the lighting, and the framing stay the same.`**
- Bottom right: `1x` box + black Run pill **`● 20`** with `↑`.

![Frame to Video panel with three-sentence motion prompt](ref/docs-videos/direct-one-clear-action-01.png)

### What already works in FLICKLONG

- Motion prompt textarea exists in Animate / Generate Video modal (`motion_prompt` on `StageItemIn`), storyboard `motion_prompt` preview (`shot_motion_text`), seed and prompt stored on `takes`, retry with same or new seed (`POST /generations/{id}/retry`), and shot `move_kind`/`move_speed` editable on Storyboard.
- **`Image › Change Angle`** exists in FLICKLONG (`views_canvas.js:1739`, `actionChangeAngle`) — matching doc’s distinction that a reverse/reaction angle is a **still** task via `Image › Change Angle` (Rotation, Tilt, Forward sliders — see `gap-images.md` §5 for fidelity of that panel), not a video camera move.
- **Extract Frame (`last`)** exists and could feed a next shot if `start_frame` input resolution is fixed (X2).

### Gaps

| Priority | Gap | Detail & fix |
|---|---|---|
| **P1** | **Subject / Camera / Keep structure not represented in UI or compiler** | Flick’s 3-step method: write two lines first (`Subject:` / `Camera:`), then 3 sentences (1: subject + pace word; 2: one camera instruction e.g. `Static camera, locked framing` or `slow push in toward her face`; 3: what must not change e.g. `The platform, the lighting, and the framing stay the same`). **FLICKLONG:** single prompt box, and compiler **overrides sentence 2 with shot’s `move_kind`** (`video_item_prompt`, `gen_jobs.blood:259-267`). **Fix:** add collapsible `Structured motion` fields (or template button inserting 3 sentences into prompt textarea) and pass camera explicitly — when user supplies a camera sentence, do not prepend conflicting shot `move_kind`. In panel UI include a small camera selector (`Static camera` default when chosen, `Slow push in`, `Pull out`, `Pan left/right`, `Tilt up/down`, `Track/follow`) that writes the camera sentence rather than hiding camera choice in a separate shot column. |
| **P1** | **Local renderer ignores camera presets & speed & seed while claiming support** | `studio_animatic` claims `supports_seed: true` and `max_identity_refs: 4` (`gen_providers.blood:241`); `local_motion_vf_for_move` (`gen_refs.blood:280-290`) leaves `orbit`, `crane`, `handheld`, `follow`, `zoom_in`, `arc_cross` static and ignores `move_speed`. **Fix:** either implement matching ffmpeg filters for all moves in `MOVE_OPTS` (or restrict dropdown for local model to the moves actually implemented and label them accurately: e.g. `Push in`, `Pull out`, `Pan left`, `Pan right`, `Tilt up`, `Tilt down`, `Static`) and set `supports_seed: false` (or make seed genuinely drive subtle grain/speed offset) and `max_identity_refs: 0` for local; scale crop/zoom rate by `move_speed`. Never advertise options the engine silently turns into a static frame. |
| **P1** | **End Frame not offered for endpoint guidance** | Flick Step 3: if model supports End Frame, attach intended ending still — guides endpoint without guaranteeing exact path. FLICKLONG lacks End Frame field/slot. Covered in §1 and §11: H3 `MiniMaxH3ImageToVideo` `last_frame` input is the H3 fit (verify exact input name on live pod `/object_info` before enabling `supports_end_frame`). |
| **P1** | **Three-take A/B/C exercise has no batch preset or synced comparison player** | Flick exercise: same still, duration and model, check cost of all three before starting: **Take A** subject only (`action + "static camera"`), **Take B** camera only (`"Subject holds still…" + slow push in + "Nothing else changes"`), **Take C** both. Three sample clips came from same 15 s start frame. FLICKLONG: `count` expands to N separate jobs (`StageItemIn.count` — good!), but each gets identical prompt (no variation recipes A/B/C), and no side-by-side synced 3-up video comparison view exists (`openCompareForNodes` is for images). **Fix:** add `Compare motion variants (A/B/C)` button in Frame to Video panel when user has a motion prompt: creates 3 staged items with prompts `[subject + ", static camera", "subject holds still; " + camera, subject + camera]` (editable before Run in a preview step with total cost), labels outputs `Take A · Subject`, `Take B · Camera`, `Take C · Both` in `meta_json.variant_role`, and opens a **3-up `<video>` synced player** (single master clock setting `currentTime` and play/pause/mute across 3 pooled `<video>` elements, plus side-by-side frames at playhead via Extract Frame). |
| **P2** | **When words aren’t enough → Motion Reference route absent** | Step 5 points to `Video › Motion Reference` or `Omni Reference` with video reference (incl. 3D Stage recording) when camera motion needs to be shown rather than described. Covered in §1 and §5/§8: needs video-reference backend (custom pod workflow via `pod_workflows` or cloud model), plus H3 graph limits clearly stated. |
| **P2** | **Prompt linter for vague mood words / multiple moves / overlong duration** | Doc’s failure table is very concrete and can drive lightweight client-side warnings (non-blocking) in video prompt box: warn if prompt contains mood words (`cinematic`, `epic`, `dramatic`) without an action verb; warn if >1 camera move phrase detected (`push in` + `pan` + `orbit` together) suggesting one move per shot or testing separately; warn if `static` camera also mentions `handheld`/`tracking`; suggest pace word (`slowly`, `gently`) if none present; warn if requested duration much longer than action phrase implies. Model-agnostic, $0, works immediately for H3 prompts. |
| **P2** | **Manual last-frame bridge UX polish** | Doc explicitly teaches manual bridge: Extract Frame (`Last frame`) → use as next start frame. FLICKLONG Extract Frame places an unlinked-from-shot asset node on canvas, and clicking Animate on that node fails `no_start_frame`/`video_needs_shot` (X2). Fixing X2 start-frame resolution makes Flick’s documented manual continuation bridge actually work — a cheap high-value win before native Extend exists. |

---

## 5. Omni Reference

Source: [flick.art/docs/omni-reference](https://flick.art/docs/omni-reference).

### Reference screenshot

**`omni-reference-01.png`** (1060×860) — exact pixel anatomy (matches caption):
- Segmented top tabs in consistent order — **left `Frame to Video`, right `Omni Reference`**: here left **`Frame to Video`** is **greyed out** (grey label on grey fill — disabled because video/audio attached) and right **`Omni Reference`** is **active white**. (Compare `video-04.png` and `direct-one-clear-action-01.png`: same left/right order with `Frame to Video` white and `Omni Reference` grey. In `blender-to-ai-clip-03.png` that panel variant omits the tab bar entirely and shows settings row directly — FLICKLONG should keep the tabs consistently visible and disable the invalid tab with a hover reason rather than hiding the bar.)
- Settings row: `Seedance 2.5 ⌄` | `▭ 16:9` (no chevron shown or ratio fixed in this variant) | `720p` | `5s` | **speaker icon button** (speaker with wave/mute glyph — `Disable audio`/`Enable audio` toggle per sound doc). No chevrons on `16:9`/`720p`/`5s` boxes in this capture (square `⌄`-less buttons, chevron shown on Model dropdown only).
- Reference slot rows (label left, dashed boxes middle, count far right):
  - `Sections:` — one dashed square `+` box; **no count** at right.
  - `Image:` — one filled thumbnail (hallway), one dashed `+` box, right-aligned **`1 of 30`** in light grey.
  - `Video:` — one video thumbnail with dark circle `▶` play badge overlay, one dashed `+` box, right-aligned **`1 of 10`**.
  - `Audio:` — one dashed `+` box, right-aligned **`0 of 10`**.
- Prompt area with **rich inline reference chips**: thumbnail (28×28) + name inside light grey bordered pill directly inline in sentence text: *“Keep the man and the room from `[img] F1fffe29` . Take his movement from `[img] Man Leans on Table` . Camera: locked wide shot.”* Chips show node/asset names (`Man Leans on Table`, or raw hash-like filename `F1fffe29` when unnamed) rather than literal typed `@Image1` strings — backend maps them to model’s `@Image1`/`@Video1` tokens in order.
- Bottom right: `1x` + black Run pill **`● 240 ↑`** (`5s` 720p Seedance 2.5 at 240 credits matches Model Credit Costs `Seedance 2.5 720p · 5s = 240` — screenshot and pricing table agree!).

![Omni Reference panel on Seedance 2.5](ref/docs-videos/omni-reference-01.png)

### What already works in FLICKLONG

- Canvas edges support roles `identity`, `environment`, `style`, `composition`, `start_frame`, `end_frame`, `motion_ref`, `audio_ref`, `lineage`, `prompt`, etc. (`store_canvas.blood:96`), with cycle/duplicate/cardinality validation. Inspector `Refs` tab lets user change edge role and remove refs.
- `#cv-genpanel` / `#cv-imgpanel` has reference chips with count `X of N` driven by `m.max_identity_refs` (image generation uses refs; `gap-images.md` covers image reference gaps — RunPod Public models differ in how many refs they accept).
- Asset upload accepts video and audio into Assets (`store_assets.blood`), and canvas has `video_ref` / `audio_ref` nodes.

### Gaps

| Priority | Gap | Detail & fix |
|---|---|---|
| **P1** | **Canvas allows `start_frame`/`end_frame`/`motion_ref`/`audio_ref` wires that video generation ignores** (`Broken`) | Allowed in `store_canvas.blood:96`, ignored by `start_frame_url_for_video` and Wan/local video executors. **Fix (P0):** either wire each role into a generation path that consumes it or **reject incompatible edge roles at stage time with explicit error** (`400 role_not_supported_by_model`, naming role and model) — never accept a `motion_ref` or `audio_ref` wire and render as if it were used. This directly satisfies Flick’s rule: *“Models differ… A model that cannot use what you connected is greyed out and says why.”* |
| **P1** | **Omni Reference tab & mode switching absent** | Build segmented `Frame to Video` / `Omni Reference` switch at top of video placeholder panel. Behavior from doc: remembers last-used mode; opens on Omni if started from a video or audio clip; `Frame to Video` tab **disabled with hover tooltip reason** when video or audio clips are connected (“Frame to Video takes images only — disconnect video/audio or switch to Omni Reference”); `Model` dropdown in Omni lists only Omni-capable models (and greys out models incompatible with currently attached ref types with reason). |
| **P1** | **4 typed reference slot rows (`Sections`, `Image`, `Video`, `Audio`) & counters missing** | Per-model capability struct must specify `max_images`, `max_videos`, `max_audio`, `max_sections` (0 = hide row or show disabled). Render counters `X of N` at right and `+` boxes (with `Optional` label under `+` where optional — as in `blender-to-ai-clip-03.png` layout B). Enforce limits both client-side and server-side in `stage_items_full` (currently `max_identity_refs` only counted in panel for images and ignored by worker). `Sections` reference: attaches all media refs inside a canvas section (group header with count/search like Flick’s section picker noted in `gap-images.md`); resolves to ordered child image refs for image-ref models or disables for models without section batching. |
| **P1** | **Rich inline `@` chips & prompt-to-reference binding missing** | Flick renders attached refs mentioned in prompt as inline chips with thumbnail + name; prompt instructs *“type @ and pick each one from the list”* and best practice warns *“An attached reference that the prompt never mentions may be ignored.”* **FLICKLONG:** refs are chip strip outside prompt and prompt text has no stable binding. **Fix:** store `mention_map` in `params_json` mapping chip occurrence order → `{asset_id/node_id, kind: image / video / audio, slot_index}`; serialize prompt text to backend tokens per model profile: Seedance/custom workflows expecting `@Image1`/`@Video1` get those exact strings, while **H3 image refs get `<Picture N>` tokens** (`runpod-integration.md:440` — IV Studio convention `<Picture 1>`). Do not blindly emit `@Image1` to H3 graphs if H3 expects `<Picture N>` — make token syntax an explicit profile property `ref_token_style: "picture_n"  /  "at_typed"  /  "none"`. Show non-blocking warning when an attached ref is never mentioned in prompt. |
| **P1** | **Start Frame vs general Image reference distinction missing** | Omni best practices & Blender page stress: a dedicated `Start Frame` locks the first frame, whereas some models (e.g. Seedance reference models, `blender` text explicitly says *“Seedance reference models use image references, not a dedicated Start Frame input. The image guides the opening look rather than locking the first frame”*) only take general image refs. Troubleshooting also notes: *“If the model offers Start Frame, check that the still is attached there. Other models take general image references instead.”* **H3 mapping:** `h3-video` (`fl2va`) has a true `first_frame` input; `h3-ref-video` (`ref2va`) uses `ref_images.ref_image_0..8` (and first image as opening look reference, not guaranteed pixel-identical frame 1). Set `supports_start_frame` accurately per profile (`true` on `fl2va` `h3-video`, `false` on pure `ref2va` Omni profile) and label slot accordingly so users aren’t misled. |
| **P1** | **3D Stage route cross-reference unavailable** | Omni & Direct-action docs recommend 3D Stage to plan exact camera moves (record camera move, render first frame, attach render as start frame + recording as video ref). FLICKLONG has no 3D Stage. **Practical substitute path (document honestly):** upload Blender / 3D tool render (`.mp4` + first-frame PNG/JPG) to canvas — same two-file input as 3D Stage — and pair with a video-reference custom pod workflow. Do not add fake “Convert to 3D scene” or “3D Stage” menu buttons without a real 3D viewport (`Convert to 3D scene` appears in Flick’s `video-03.png` context menu — leave it out of FLICKLONG until implemented). |

---


## 6. Generate Emotion

Source: [flick.art/docs/generate-emotion](https://flick.art/docs/generate-emotion).

### Reference screenshots (4 `<img>` files — one is byte-identical to `video-01.png`)

**`generate-emotion-01.png`** — URL `https://flick.art/docs/assets/441f458484bc8167.png`, **81,822 bytes**, SHA-256 identical to `video-01.png` (different URL, same uploaded `+` toolbar screenshot): `+` menu with `Generate Emotion` theater-masks icon at bottom, directly below `Generate Music`. Matches caption.

![Generate Emotion in the + toolbar](ref/docs-videos/generate-emotion-01.png)

**`generate-emotion-02.png`** (1104×656) — Initial empty **Generate Emotion** card:
- Title `Generate Emotion` top-left in bold.
- Left column: large dashed square box with `+`, label `Performance` and subtext `Best with faces toward the camera` (faded grey when empty).
- Middle: square black preview panel with outline comedy/drama mask icon centered.
- Right: dotted 2D square pad with axis labels **`JOY`** (top), **`SADNESS`** (vertical text right), **`ANGER`** (bottom), **`FEAR`** (vertical text left); grey center dot at origin; caption below faded `Drag to mix in a second emotion`. Pad is disabled/faded grey until a performance is loaded.
- Bottom-right: greyed-out pill **`Generate  ↑`**.
- Open dropdown from Performance box: **`↑ Upload`**, **`➤` (cursor arrow) `Select from Canvas`**, **`● Record live`**.

![Generate Emotion initial card with Upload, Select from Canvas, Record live](ref/docs-videos/generate-emotion-02.png)

**`generate-emotion-03.png`** (1088×588) — Loaded performance card (matches caption):
- Left: square actor webcam video (person laughing, orange patterned shirt).
- Middle: square 3D clay head render (grey featureless face with sculpted eyelids/brow, mimicking closed-eye laugh).
- Below video + clay: single scrubber bar (`▷` play triangle, dark progress track with black knob, time **`0:01 / 0:04`** — actor and clay scrub together).
- Right: active emotion XY pad with black selected dot up-right of center; caption below **`Mixed in: 13% joy + 58% sadness`** (screenshot order: joy first then sadness; prose writes `58% sadness and 13% joy` — both describe same mix).
- Bottom-right: black active pill **`Generate  ↑`**.

![Active performance tracking with emotion mix pad](ref/docs-videos/generate-emotion-03.png)

**`generate-emotion-04.png`** (1504×808) — Output placement (matches caption):
- Generate Emotion card stays on left (still open, showing actor + clay + pad + Generate button).
- Two curved connector wires branch from the right edge of the card to **two new canvas nodes stacked vertically on the right**:
  1. Video node titled **`Emotion - Take 1`** with grey 3D clay head thumbnail and centered circle play button.
  2. Image node titled **`Emotion - Take 1, first fra…`** (truncated `…` — full name `…, first frame`) showing the clay head’s first frame as a still.

![Generated clay video and first frame connected to Emotion card](ref/docs-videos/generate-emotion-04.png)

### What already works in FLICKLONG

Very little of the pipeline exists:
- Microphone audio recording exists (`views_audio.js` / `audio_proc.blood` — audio only, **not** camera/video recording or WebGL face tracking).
- Canvas `+` menu has `Upload`, `Text Note`, `Generate Image`, `Generate Video` — **no `Generate Emotion`** (nor `Generate Music` / `Generate Voice` under those exact Flick labels).
- Canvas placement, curved SVG edges and node naming exist and can be reused for the two output nodes once produced.

### Feature gaps & realistic engineering options

| Priority | Gap | Detail & implementation reality |
|---|---|---|
| **P2** | **Entire in-browser face-tracking → clay pipeline missing** | Flick runs **in browser with WebGL2 + WebAssembly and hardware acceleration**, costs **0 credits**, does not save raw uploaded/recorded video (it stays only while card is open; only generated clay video + first frame are persisted). Building equivalent fidelity is substantial. **Two honest implementation tiers:** (a) **Landmark-driven stylized clay proxy** — bundle MediaPipe Face Landmarker (WASM + `.task` model) in browser, compute facial blendshape-ish blend weights + head pitch/yaw/roll from 478 3D landmarks, deform a lightweight Three.js/babylon or custom WebGL2 head mesh (eyelids, jaw open, mouth corners, brow raise/furrow), drive canvas 2D/3D render via `canvas.captureStream(24)` + `MediaRecorder` (WebM), then upload to a new server endpoint `POST /api/v1/emotion/import` that transcodes WebM → H.264 MP4 via `ffmpeg` and extracts first frame JPEG; (b) **Full 3D morphable model (FLAME-style)** — higher fidelity, heavier licence/model assets and rigging work. Do not label (a) as Flick’s exact clay engine; label honestly (`Local clay-puppet driver (browser landmarks)`). |
| **P2** | **Performance source card, multi-face detection & person selector missing** | `Performance` dropdown with `Upload` / `Select from Canvas` / `Record live` (getUserMedia camera + mic optional); `Finding people` tracking progress state; up to **4 people** max; numbered rings drawn over faces on the source video with `Who should we tune?` prompt; top-of-card face tabs with dot badge marking already-generated people; face naming `Emotion - Face 2 - Take 1`. Filtering rules from doc: exclude profile faces, very small faces, or people on screen **< ~1/6 of clip**; cap at 4 listed; note *“same person listed twice”* can happen across cuts because each shot is tracked separately. |
| **P2** | **Emotion XY pad & baseline calibration missing** | Dot draggable on normalized square (`x ∈ [-1,1]` = Fear left ↔ Sadness right; `y ∈ [1,-1]` = Anger down ↔ Joy up), magnitude from center = mix strength, readout `Mixed in: X% joy/sadness` (or Anger/Fear for respective quadrants — doc only labels Joy/Sadness example, specify all four quadrant readouts cleanly). Neutral expression baseline measured from **first moments of clip** — if clip starts mid-laugh, laugh is treated as rest and flattened. Must show timeline scrubber `current / total`, hold clay still when face tracking lost, and show **dotted segment on timeline** where track confidence lost. |
| **P2** | **Output nodes, naming & free browser render loop missing** | Generate disabled until face chosen (when >1 person) or browser supports video encoding. Clicking Generate produces **two nodes beside the card connected by edges**: full-length clay MP4 video + its first-frame JPEG image. Names: `<VideoName> - Take 1` / `<VideoName> - Take 1, first frame` (or `Emotion - Take 1` when source named; doc also gives base `Emotion - Take 1` and `Emotion - Face 2 - Take 1` variants — follow `Emotion - Face N - Take k` consistently, falling back to `Emotion - Take k` for unnamed live recording and `Emotion` on first live output per doc). Outputs saved to `data/media/` so they survive closing card and pod cleanup; raw source performance kept temporary in browser unless user explicitly saves it. |
| **P1** | **Downstream “Use it in a video” breaks without a video-reference workflow on H3** | Doc’s next step is attaching clay video as **reference video** in `Omni Reference` alongside character `Image` reference, with prompt *“Reference the facial performance and head movement from @Video1. Keep the character from @Image1.”* For multiple people: *“@Video1 drives the woman on the left, @Video2 drives the man on the right.”* **Crucial architectural catch:** FLICKLONG’s planned H3 `ref2va` graph (`runpod-integration.md:511`) binds `ref_images.ref_image_0..8` (images), **not driving video**. So even a perfect browser clay generator cannot drive H3 character footage via built-in H3 graphs alone. **Required pairing:** import a motion/performance-transfer ComfyUI workflow via `runpod-integration.md` §16 (`pod_workflows` with `capability: "motion_ref"` and `LoadVideo`/`VHS_LoadVideo` binding from `runpod-integration.md` §16.3 analyzer) running on the **same pod & volume**. Document this dependency in UI when offering Generate Emotion so users don’t generate clay they can’t use on H3. |

---

## 7. Seedance Performance Guide

Source: [flick.art/docs/seedance-prompts](https://flick.art/docs/seedance-prompts). Two MP4s (`seedance-first-then.mp4`, `seedance-camera-pullback.mp4`) are 403-expired.

### Reference screenshots

**`seedance-prompts-01.png`** (1056×624) — Caption says *“Image to Video on Seedance 2.5 with the prompt in two layers: what the character does, then what the camera does.”* Actual pixels:
- Segmented tabs `Frame to Video` active / `Omni Reference` grey (note: Seedance 2.5 page panel labelled `Frame to Video`, even though model can also do Omni — tab availability is per attached refs/model).
- Settings row: `Seedance 2.5 ⌄` | `▭ 16:9 ⌄` | `720p ⌃` | `5s ⌃` | **speaker icon** (sound waves on).
- Start Frame thumb + `⇄` + dashed End Frame `+` (`Start Frame`, `End Frame` labels).
- Prompt text: **`The man at the far end of the table slowly looks up toward the camera. Static camera, locked framing. The room, the lighting, and the framing stay the same.`** — same 3-sentence text as §4, not separate `Character:` / `Camera:` label lines. Run pill **`● 240`** (`5s` 720p Seedance 2.5 price). Background bottom edge shows tiny status text fragments (`…Frame prompt · 5s show · 0 takes`? — partially cropped, do not rely on it).

![Seedance panel reference screenshot](ref/docs-videos/seedance-prompts-01.png)

**`seedance-prompts-02.png`** (436×1620, tall narrow full-screen right-hand inspector panel) — Matches caption:
- Header: **`Video`** left, **`×`** close icon right; thin horizontal rule.
- Action row: `Extract Frame:` label left, **camera icon** button right-aligned.
- Action row: `Download Video:` label left, **download icon** right-aligned; thin divider.
- Two-column key/value rows (label left grey/dark, value right-aligned regular):
  - `Dimensions:` → **`854 × 480px`**
  - `Duration:` → **`30s`**
  - `Aspect Ratio:` → **`16:9`**
  - `Action:` → **`Reference To Video`**
  - `Model:` → **`Seedance 2.5 Draft`**
  - `Generation Time:` → **`4m 12s`**
  - `Resolution:` → **`480p`**
- Prompt block label wraps on narrow panel as `Wire` / `Prompt:` (`Wire Prompt:`). Value is verbatim text:
  `Character · Conference Table Man (@Image4, @Image5, @Image6, @Image7) First, CEO wearing red sweater twirls a pen in his hand. Then, the camera cuts to a close-up of him speaking directly to the camera.He confidently asks: "how's the automation going?" ** WOMAN Voiceover:** "Done, sir." The camera slowly begins to pull back. **7—15s — The Team** The CEO continues: "Operations?" **MAN Voiceover:** "All workflows running." **CEO:** "Customer support?" **WOMAN Voiceover:** "Handled." CAMERA CONTINUE pull back THERE ARE dozens of empty chairs. He nods confidently. **CEO:** "Great work, everyone." He feel relaxed. NO…` (cut off at bottom of screenshot).
  - Notice **literal `**` markdown asterisks** in prompt text (model receives raw `**` — not rendered bold), `(@Image4, @Image5…)` explicit reference token lists, `**<SPEAKER> Voiceover:**` tags, time window `7—15s`, and camera continuation instruction `CAMERA CONTINUE pull back`.

![Full-screen video metadata and Wire Prompt panel](ref/docs-videos/seedance-prompts-02.png)

### What already works in FLICKLONG

- Take prompt, model, seed, duration, dimensions (via `take_extras` on succeeded takes — `finalize_gen_success` probes width/height), and Download exist on takes; Large Shot has Details + Takes views with `<video controls>` playback (`sb_large_shot.js:455-512`) and `meta` line showing model, seed, take duration (`:414`).
- Custom fullscreen modal (`openNodeFullscreen`, `views_canvas.js:1990`) has native `<video controls autoplay loop>` and Show on canvas / Compare / Download buttons.

### Gaps

| Priority | Gap | Detail & fix |
|---|---|---|
| **P2** | **Performance prompt structuring & sequencing helpers absent** | Model-agnostic prompt craft we can ship without Seedance API access: (1) `Character:` / `Camera:` two-layer composer with explicit camera job (one clear job per shot; e.g. tracking backward at subject’s walking speed maintaining eye-level framing & shot scale); (2) sequencing word insertion chips (`first`, `then`, `after`, `only after`, `before`, `throughout`, `while maintaining`) and time-window helper (`0–3s …`, `3–6s …`, `7–15s …`) with note *“Time windows are approximate pacing instructions, not exact editing keyframes”*; (3) one-primary-beat-per-short-shot reminder/linter when prompt stacks walk + sit + open + stand; (4) concrete-visible-action suggester replacing abstract emotion labels (`sad` → `her eyes stop moving for one beat`, `suspicious` → `his jaw tightens slightly`, etc.). Works with `h3-video` prompts immediately. |
| **P2** | **Voice performance 6-dimension builder & dialogue prompt formatting absent** | Dimensions: Volume, Pace, Pause, Breath, Emphasis, Delivery (all six with examples in doc). Add a small `Dialogue & voice direction` helper in video prompt panel when dialogue exists on shot (`shot.dialogue`): pre-fill quoted line `He says, "<line>"` plus six compact dropdowns (`Volume: whisper/quiet/normal/…`, `Pace: measured/rushed/slow with pauses`, etc.) generating the doc’s multi-sentence direction block. Preserve literal speaker tags (`CEO:`, `WOMAN Voiceover:`) and time-window markers in prompt text — never HTML-escape into rendered bold or strip asterisks if user typed them intentionally. |
| **P1** | **Full-screen Video metadata & Wire Prompt inspector missing** (`Partial`) | `openNodeFullscreen` shows video + 3 buttons only; Large Shot has partial metadata. Add right-side inspector panel to fullscreen view matching `seedance-prompts-02.png` rows: `Extract Frame` (at current fullscreen video playhead — fixes existing “close modal to extract” limitation!), `Download Video`, `Dimensions` (`WxHpx` from probed take), `Duration` (`Xs` from take’s real `duration_ms`, not shot row), `Aspect Ratio` (from W/H reduced ratio or `params.aspect_ratio`), `Action` (derive from stored generation mode: `Frame To Video` / `Reference To Video` / `Text To Video` / `Motion Reference` — persist `video_action` in `params_json`/`meta_json` so this label is factual, not guessed), `Model` (label from model ID or `meta_json.model_label`), `Generation Time` (real render seconds stored in `meta_json.gen_time_ms` at finalize — for H3 pod compute from ComfyUI `execution_start`→`execution_success` timestamps as `runpod-integration.md:568` already does for cost; for local ffmpeg measure process wall time; for queued-then-run WAN measure `provider_job_id` submit→complete wall time and label accordingly), `Resolution` (resolution tier label stored on params, fallback pixel height), and `Wire Prompt` showing **exact prompt string sent to provider/model** after compilation (`meta_json.compiled_prompt` — important because `video_item_prompt` rewrites prompts today; user must see what the model actually received, not a different pre-compile draft). |
| **P1** | **Autoplay, looping and fullscreen Extract Frame behavior** | `openNodeFullscreen` `<video autoplay loop>` lacks `muted` (`views_canvas.js:1994`) — Chrome/Firefox commonly block autoplay with audio. Mute by default with visible Unmute toggle (user gesture required to enable sound — normal browser policy). Add `Extract Frame` camera button directly on fullscreen modal passing live `<video>.currentTime` to existing `extractFrameFromNode(n, 'at', timeMs)` overload so user doesn’t close fullscreen to grab a frame. |

---

## 8. Blender to AI clip

Source: [flick.art/docs/blender-to-ai-clip](https://flick.art/docs/blender-to-ai-clip). `010.mp4` MP4 is 403-expired, but the 125-frame GIF shows canvas workflow.

### Reference screenshots & GIF (all 3 `<img>` assets + contact sheet + sample frames)

**`blender-to-ai-clip-01.gif`** (1920×1080, 125 frames, 68.7 MB) — Original animated GIF preserved. Contact sheet below summarizes 14 distinct frames (full frame PNGs for those 14 timestamps are in `ref/docs-videos/gif-frames/`). What the GIF pixels show:
- Flick canvas titled `blender to live action` with top-left FLICK project pill, `16:9` ratio pill and `No style` button; left vertical black `+` rail and icon tools; two side-by-side video nodes.
- Left video node: grey 3D mannequin crouching/leaping animation on plain grey background with black floor horizon line; custom bottom player bar with play/pause circle, scrubber, time/duration footer **`1920 × 1080px | 5.0s`**.
- Right video node: same pose timing but styled blue-grey caped warrior on icy lake.
- Video node context menu open on right of left card: `Image ›`, `Audio ›`, `Video ›`, `Add to Timeline` (4-item compact menu in this capture — context subset).
- A dashed `+` placeholder square sits to the right of the left video node during generation wiring, and ice-shard impact imagery appears in the right generated card across frames 71–124 as the mannequin motion plays on left.

![Blender to AI clip animated GIF](ref/docs-videos/blender-to-ai-clip-01.gif)

![Contact sheet of 14 distinct frames from the Blender GIF](ref/docs-videos/blender-gif-contact-sheet.jpg)

Two individual full-resolution extracted frames (from `gif-frames/`) for close inspection without opening a 68 MB GIF:

![Blender GIF frame 0 — mannequin canvas and menu](ref/docs-videos/gif-frames/blender-to-ai-clip-01_frame000.png)

![Blender GIF frame 105 — styled warrior result beside source](ref/docs-videos/gif-frames/blender-to-ai-clip-01_frame105.png)

**`blender-to-ai-clip-02.png`** (1366×422) — Side-by-side comparison strip: left grey wooden-joint 3D mannequin frozen in mid-lunge pose (arm back, knee raised) against flat grey background; right styled photorealistic dark-haired bearded warrior in blue cloak and chainmail armor in matching kneeling/lunging pose on a blizzard lake, labeled above right half **`Man on Frozen Lake, Blizzard`** (project or frame title centered above). Matches caption (grey mannequin pose beside styled warrior still).

![Blender first frame and edited styled still side by side](ref/docs-videos/blender-to-ai-clip-02.png)

**`blender-to-ai-clip-03.png`** (1390×1195) — Canvas + Omni Reference panel composition (matches caption):
- Top-left: edited warrior still on canvas (`Man on Frozen Lake` image node cropped at left of frame).
- Top-center/right: **dashed-border placeholder node** with circle-check `✓` icon inside circle at top, bold title **`Omni Reference`**, grey subtitle **`Ready to generate video`**, wired from source node and to right side (edges visible with arrow/curve segments).
- Bottom-right attached settings panel (**no Frame to Video/Omni tabs in this variant** — settings row directly at top of panel):
  - Row 1: `Seedance 2.0 ⌄` | `1080p ⌄` | `5s ⌄` | **speaker icon with sound waves** | **sliders icon (`⚙`-like horizontal sliders)** dropdown button.
  - Reference rows **label-above-thumbnails layout** (differs from `omni-reference-01.png`’s inline left-label/right-count layout — layout adapts or is another Flick UI revision):
    - **`Image:   1 of 9`** — below: filled thumbnail (warrior) + dashed `+` box with word **`Optional`** underneath `+` inside the box.
    - **`Video:   1 of 3`** — below: mannequin video thumbnail with white circle play overlay + dashed `+` box with **`Optional`**.
    - **`Audio:   0 of 3`** — below: dashed `+` box with **`Optional`**.
  - Prompt with two inline chips (first chip icon broken-image placeholder in screenshot — Flick’s own asset thumb glitch): `Reference the character’s actions and camera language 100% from [Untitled Video] . Use [Man on Frozen Lake, Bliz…] as the start frame.` followed by action description *“The frozen surface breaks open into a long, narrow, jagged channel stretching from the his feet toward the lower foreground as ice fragments burst upward. Dark lake water is exposed inside the channel, with broken ice slabs scattered along both edges. No background music.”* (Notice grammar `from the his feet` in Flick’s screenshot — doc screenshots contain real user typos; and ends with `No background music.` negative-audio text inside prompt even though sound doc warns text prohibitions are unreliable for dialogue — treat `No background music` as prompt hint, not a guaranteed mute control.)
  - Bottom row: `1x` box + black Run pill **`● 680`** (680 credits; note Model Credit Costs table for Seedance 2.0 `1080p · 5s` lists **270** credits while screenshot Run says **680** — screenshot may reflect promo/resolution or older pricing; this is another reason **Flick itself says “Confirm the current cost in Flick before running a job”** and why our Run label must come from live/current backend rates, never hardcoded screenshots).

![Omni Reference Seedance 2.0 panel with Optional ref slots and Run 680](ref/docs-videos/blender-to-ai-clip-03.png)

### What already works in FLICKLONG

- Multi-file upload & OS drop onto canvas (`views_canvas.js:1280-1302`, `process_upload_full` for images and `/api/v1/assets/upload` for `.mp4/.mov` video) — so uploading Blender MP4 and first-frame PNG works today and preserves original video extension, with poster and `ffprobe` metadata.
- `Extract Frame` (`first`) exists on video nodes to produce first frame directly if user only uploads the Blender MP4 (and keeps crop/frame matching automatically — better than separately exporting and accidentally mismatching crop!).
- RunPod Public image edit models now exist and are selectable on `Image ›` (so editing the first frame’s materials/lighting is available when `runpod_key` configured; local color grade/upscale tools are local post-ops, not generative material replacement).
- Canvas curved edges and node-to-node placement exist.

### Gaps

| Priority | Gap | Detail & fix |
|---|---|---|
| **P1** | **Cannot feed (image ref = edited still, video ref = Blender motion) into video generation** | Core Blender workflow needs two simultaneous typed inputs: edited frame as **Image reference** (appearance/materials/lighting — *not* a pixel-locked first frame on Seedance ref models) and Blender clip as **Video reference** (character action + camera movement). FLICKLONG ignores video refs and `Image` vs `Start Frame` role distinctions (X2). **Path on our pod:** built-in H3 `fl2va`/`ref2va` graphs take image start/reference frames (and `ref2va` does not take motion video refs), so **Blender motion transfer requires an imported video-reference ComfyUI workflow** via `runpod-integration.md` §16 (`pod_workflows` with `capability: "motion_ref"` / `"v2v"`): bind edited image to reference-image slot and Blender video to `VHS_LoadVideo` / `LoadVideo` video slot (auto-pack `ComfyUI-VideoHelperSuite` or the workflow’s `LoadVideo` pack via `node_packs_json` and §16.4 additive pack install), bind prompt/width/height/duration/steps, and run on the **same** pod & volume with model auto-download/aliases per §16.5. Document this explicitly — it is the cleanest answer to “how do I run non-H3 Blender reference workflows with the pod setup?” |
| **P1** | **Role-labeled prompt & reference name mapping absent** | Prompt recipe from doc: *“Use @Image1 for the character's appearance, materials, and lighting. Follow the character action and camera movement in @Video1.”* FLICKLONG prompt compiler neither numbers attached image/video refs by type nor writes role legends for video (X1/X3, plus `resolve_refs_for_gen` ignores roles). **Fix:** build ordered ref table per type (`images[1..N]`, `videos[1..M]`, `audios[1..K]`), generate role legend + user `@` mention substitutions consistently, and store exact mapping in `takes.meta_json` so `Wire Prompt` inspector can display both original and model-sent tokens. |
| **P1** | **First-frame/pose mismatch check & Blender prep checklist** | Doc pre-flight checks: first frame image must match video’s opening frame including **crop and character pose**; edited frame must keep **camera angle, framing, subject positions and poses unchanged** compared with original first frame (if layout or pose changed, revise still before video generation). **FLICKLONG:** no side-by-side comparison of source first frame vs edited still with an overlay/50-50 wipe slider (Compare exists for images — check `openCompareForNodes` capabilities; even where image compare exists, wire a direct `Compare with Blender frame` button on edited node and add a pixel-difference/overlay toggle so user can spot pose shift). Add optional prompt template chip on Image Edit: *“Give this frame [materials/lighting]. Keep the camera angle, framing, subject positions, and poses unchanged.”* — with FLICKLONG model support check (`supports_edit: true` and real ref passing, not T2I-only model). |
| **P2** | **Sliders-icon extra settings popover, `Optional` boxes, and placeholder card visual** (`UI mismatch`) | `blender-to-ai-clip-03.png` shows horizontal-sliders icon dropdown button next to speaker icon for model-specific settings, `Optional` dashed `+` tiles beneath `X of N` count headers, and `Omni Reference` / `Ready to generate video` placeholder card. Add `extra_settings_schema` per pod workflow/profile (`extra_params_json` from `runpod-integration.md:1065` — number/select/toggle inputs) rendered inside that popover rather than cramming gear text under canvas. Note `blender-to-ai-clip-03.png` lacks the top segmented tabs seen in `omni-reference-01.png` — choose **one consistent panel header** in FLICKLONG (keep `Frame to Video` / `Omni Reference` tabs visible always for predictability; disabling irrelevant tab with hover reason rather than making tab bar disappear between screenshots). |
| **P2** | **Result comparison checklist & provenance** | Doc review: camera move matches reference? character action clear without distortion? character appearance & style kept? Also record `reference_manifest` in take `meta_json` (`{image_refs: [...], video_refs: [...], roles: {...}}`) so reviewing or retrying shows which Blender clip & still version produced a take — critical when iterating on a still. |

---

## 9. Seedance Action Guide

Source: [flick.art/docs/seedance-action-guide](https://flick.art/docs/seedance-action-guide). **This page contains 0 `<img>` tags, 0 `<video>` tags and 0 iframes** (verified from HTML — nothing to download for it).

### What the page specifies

- **Core rule:** describe *how* action happens — where force comes from and what it changes — as concrete physical events in order, not tone adjectives (`intense`, `brutal`, `fast` describe tone only).
- **Five physical stages** (can occur inside one shot without cuts):
  1. **Preparation:** weight shifts, a foot plants, a weapon draws back.
  2. **Attack:** character closes distance and commits to a clear movement.
  3. **Contact:** identify where strike lands or where block meets it.
  4. **Reaction:** opponent recoils, loses balance, or slides backward.
  5. **Recovery:** characters regain footing or reset stance.
- **Reference role assignments (with reference video):**
  | Reference type | What it controls |
  |---|---|
  | Character images | identity, costume, and body proportions |
  | Environment image | location, layout, and lighting |
  | Action video | body mechanics, distance, timing, contact, and recoil |
  | Camera video | camera movement and framing |
  Prompt pattern from doc: `Hero's appearance matches @Image1 100%. Opponent's appearance matches @Image2 100%. Use @Video1 only for choreography and timing.` Avoid re-describing features already established by refs; state locks then movement. Use short, readable action references for complex choreography; state which parts to follow.
- **One shot = one clear exchange:** strike + its recoil belong together; long chains of attacks/dodges/grabs/throws need multiple shots. Use `first`, `then`, `after`, `only after`; time windows for setup/exchange/position change/recovery (pacing guides, not keyframes); specify real-time speed and leave recovery room between attacks.
- **Camera separation:** separate character and camera lines; one camera job per shot; framing must keep relevant bodies, weapon path and contact point visible; start with **locked medium-wide shot** to check choreography before adding camera movement; if continuous shot, state `continuous shot` explicitly.
- **Multiple opponents in sequence:** name each opponent and position before exchange; specify who attacks first, how main character responds, what other opponents do while waiting (hold distance, circle cautiously, hesitate, react), and what triggers next attack; aim for **one active attacker per beat**; keep positions consistent as sequence progresses.
- **Weapons & body contact:** for swings specify starting position, swing direction, contact point, recoil and recovery; start with one block + one counter before long combos. For grapples/throws **use an action reference** and describe grip, weight shift, pulling direction and landing; if breakdown occurs, split grip, turn and landing into separate shots.
- **Sound matched to action:** place cues at moments — breathing before exertion; cloth/equipment movement during action; impact sound at contact; expelled breath during reaction; footsteps/environmental sounds afterward; surroundings react to force (door rattles, furniture shifts, debris falls); reinforce key impacts with editing & layered sound and check visible contact aligns with impact sound.

### What already works in FLICKLONG

- Storyboard rows store `shot` size, camera/move, `dialogue`, `sound` text, lighting and duration, plus prompt compiler injects shot action/camera fields when auto-generating prompts. Character/costume/location canon text exists in bibles.
- LLM Director can edit prompts/story blocks (14-tool loop), and prompt templates can be added cheaply in JS or `agent_craft.blood` without model dependencies.

### Gaps

| Priority | Gap | Detail & fix |
|---|---|---|
| **P2** | **No structured choreography / action prompt templates in UI or agent** | Add a `Choreography` preset in motion prompt composer (and craft helper `agent_craft.blood` for chat prompts): form fields for Stage 1–5 text lines (Preparation, Attack, Contact, Reaction, Recovery), `one exchange` goal summary, `speed` (`real-time` default), `camera` default `Locked medium-wide shot, continuous single shot`, and `keep` locks line; assembles into ordered prompt text with `First / Then / Only after / During recovery` connectors. Include a **5-stage splitter** for multi-shot chains: button `Split long combo into shots` (via LLM tool when key set, or deterministic prompt-guidance modal offline) that creates sequential shots on Storyboard with one exchange per shot so duration per shot stays short. |
| **P2** | **Reference role table for action/camera/environment refs missing** | Same underlying reference-role gap as Omni (X2, §5): FLICKLONG has edge roles `identity`/`environment`/`composition`/`motion_ref` but video executor ignores them and compiler gives no role legend. Map roles to action doc’s 4 buckets: Character images (`identity`) → identity/costume/proportion lock; Environment image (`environment`/`composition`) → location/layout/lighting; Action video (`motion_ref` with `action` subtype) → body mechanics/timing/contact/recoil only; Camera video (`motion_ref` with `camera` subtype or separate role tag) → camera movement/framing only. Encode role subtypes in edge/ref metadata (`node_extras` or `params_json` ref map) and serialize explicit *“Use @Video1 only for choreography and timing, not appearance or setting”* restrictions. Requires video-ref model/workflow for video rows; image-role rows already work with `h3-ref-video` (up to its ref image cap). |
| **P2** | **Multi-opponent & weapon-contact prompt helper fields absent** | Add collapsible `Scene blocking (multi-character)` fields: opponent labels & initial positions, first attacker selector, defender response, waiting behavior per other opponent (`holds distance` / `circles left` / `hesitates`), next-attack trigger (`when defender steps back`, `after block lands`), plus weapon path fields (`start position`, `swing direction`, `contact point`, `recoil`). Assemble into prompt sentence sequence — pure prompt structuring, $0, works with H3 prompts and reduces multi-opponent mush even without new models. Warn when prompt has >1 active attacker in same beat without sequence markers. |
| **P1** | **Timed action sound cues cannot become audio** | Doc’s sound cues depend on frame-accurate-ish placement (impact at contact, breath before exertion, footsteps after). In FLICKLONG `shot.sound` is a plain text string and no SFX engine generates audio from it (X6); timeline only places pre-existing audio files. **Phased honest path:** (1) represent cues structurally in `shot.sound` JSON or sidecar list `{offset_ms, kind: sfx / ambience / foley, text, negative_prompt, gain_db}` rather than one opaque string, with UI chips editable in Large Shot / Sound row; (2) allow local placement of uploaded/library sound-effect WAV/MP3 clips onto `dialogue`/SFX timeline track at `start_ms + offset_ms` (timeline already supports audio clip placement & mixing — reuse `timeline_clips` audio tracks once mixer supports named SFX tracks or folds them into audio mix); (3) for generated synced SFX use an imported SFX/audio ComfyUI workflow on pod or a real audio model adapter — never pass our 3-sine music-cue synth off as sound effects. |

---

## 10. Control the sound in a generated clip

Source: [flick.art/docs/control-video-sound](https://flick.art/docs/control-video-sound). **This page contains 0 `<img>` tags, 0 `<video>` tags and 0 iframes** (verified from HTML).

### Flick behavior spec

- **Speaker icon in settings row** next to aspect ratio and duration: **appears only for models that can make sound.** Click toggles muted state: tooltip/label **`Disable audio`** (muted icon shown) ↔ **`Enable audio`**. Check cost on Run after toggling (cost may change).
- **What to expect by model (plus `model-credit-cost` details):**
  | Models | Sound default | Switch? | Cost when toggled / notes |
  |---|---|---|---|
  | Seedance 2.5, Seedance 2.6, Seedance 2.0, Wan 3.0, HappyWan, MAGI-2 | Sound ON | Yes (`Disable audio`) | **Same cost** either way |
  | Kling 3.0, Kling O3 and their Pro versions | Sound ON | Yes | Costs **more with sound on** (audio off cheaper; Model Credit Costs lists `5s · audio on` vs `5s · audio off` rows — e.g. Kling O3 Pro 5s: 140 on vs 112 off) |
  | Kling 2.6 Pro, Veo 3.1 | **Silent by default** | Yes | Costs **more with sound on** (Kling 2.6 Pro 5s: 140 on vs 70 off — 2×; Veo 3.1 4s: 320 on vs 160 off — 2×) |
  | **MiniMax H3**, Kling 4.0, Kling 4.5 Preview, Muse Video 2, Seedance 2.5 Final | **Always ON** | **None** | Sound included; MiniMax included in `model-credit-cost` “include sound at no extra cost” list |
  - Also `How pricing works` lists Seedance 2.5 Flash, FLUX 3, Pruna, Grok, etc. as sound-included — exact per-model matrix must come from backend catalog flags, not doc list alone, because Flick’s model list changes.
- **Unwanted speech:** writing *“no dialogue”* or *“no one speaks”* in prompt is unreliable — model can still add murmured or invented speech in another language. Dependable fix: generate with sound off (when model allows); if clip already made and picture is good, **do not regenerate** — replace sound.
- **Replacing / removing sound afterwards (3 paths):**
  1. **Generate Sound Effects** (`Video › Generate Sound Effects`): turn off **`Keep Dialogue`** for SFX only (or on to keep speech); describe sound in prompt (`waves, gulls, distant wind`). Separate Sound effects page adds **`Negative Prompt`** input for sounds to exclude (comma-separated, e.g. `music, wind`), empty prompt allowed (model decides from video), source **1–60 s**, **≤100 MB**, **MP4/MOV/WebM**, cost **3 credits/s of source video** (Mirelo SFX 2.0), produces **new video node copy** with sound added in ~1 min, original untouched.
  2. **Video Editor clip/track controls:** `Volume` lowers clip’s own sound down to 0%; `Detach Audio` splits clip sound into its own audio clip so user can trim/delete audio and keep picture; `Restore Original Audio` undoes detach; `Mute Track` in track right-click menu silences everything on that track. Plus `Add audio` in Video Editor toolbar searches sound effects and music or adds generated music/voice lines as separate audio clips.
  3. **Audio flagged by moderation:** models check generated audio as well as picture. If error message says generated audio was flagged, turn model sound off (if switch exists) and add sound separately afterwards.

### What already works in FLICKLONG

- Take trim exists (could strip sound only by extra manual action — currently no strip-audio action).
- Audio timeline tracks (`dialogue`, `music`) with per-clip volume and mixing in export exist (`export_worker.blood` mixes non-main/non-title audio clips with `volume` and `adelay` + `amix`).
- Audio recording/upload with 48 kHz WAV conversion and peaks works (`audio_proc.blood`). Extract Frame preserves picture workflow without touching sound.
- Director local/LLM tools can stage jobs and apply budget caps (no sound flags yet).

### Gaps

| Priority | Gap | Detail & fix |
|---|---|---|
| **P1** | **No `audio_mode` capability metadata or speaker icon in panel** (`Missing`) | Add to `ModelInfoView` (or `video_caps_json` field) `audio_mode: "none" \ /  "toggle_default_on" \ /  "toggle_default_off" \ /  "always"` and `audio_cost_multiplier_milli` / fixed delta for models charging extra. Set today’s models honestly: `studio_animatic` → `none` (silent MP4); `wan22-i2v` → `none` (Wan graph has no audio); future `h3-video`/`h3-ref-video` → `always` (graph muxes `VAEDecodeAudio`); custom `podwf_` workflows → derive from analyzer (if graph has `VAEDecodeAudio`/`VHS_VideoCombine` audio link or audio node, expose `toggle_default_on` only if template has a clean audio-strip branch — never promise a toggle that just leaves audio connected in graph!). Panel renders speaker toggle button only for `toggle_*` (`title="Disable audio"` ↔ `Enable audio`, muted icon state persisted in panel state & `params_json.generate_audio`); for `always` renders non-clickable speaker icon with tooltip *“MiniMax H3 always generates sound — use Strip sound after render or Detach Audio on timeline”*. |
| **P0** | **H3 sound is muxed into MP4, yet FLICKLONG has no Strip sound and export/editor drops or ignores clip sound** (`Broken` for silent-shot workflows) | H3 always outputs audio. A user wanting a quiet/wordless shot cannot get one today: (a) no `Strip sound` free action on video node/take; (b) editor `Volume` on main clip does nothing (main video encoded `-an` and excluded from mix); (c) Detach Audio / Restore Original Audio / Mute Track absent; (d) export strips main audio so *exported* MP4 is always silent for main clips even when user wants H3 sound! **Fix all four together (must be one coherent audio graph):** (1) extract/mix main-clip audio in `export_worker.blood` via `[seg_i]volume=<clipVolume>[aud_i]` mixed into master `amix` alongside non-main audio tracks (and honor track mute); (2) preview uses real playing `<video>`/`Audio` elements synced to playhead (instead of seek-snapshot muted frames) with per-clip volume & mute; (3) implement `Detach Audio` by extracting source audio to a new audio file + `timeline_clips` row on `dialogue` (or new `sfx` track supported by mixer) and setting main clip volume 0 / mute flag in DB (undoable op), with `Restore Original Audio` clearing detached link & restoring volume; (4) implement track context menu `Mute Track` persisted on project/timeline track settings and honored in preview + export; (5) add `$0` canvas/take action **`Strip sound (ffmpeg)`** running `ffmpeg -i in.mp4 -c:v copy -an -movflags +faststart out.mp4` (stream-copy video — instant, lossless, free!) creating a new take/node without touching original. That last one is tiny, immediately useful for H3, and needs no re-encode. |
| **P1** | **Generate Sound Effects (AI video-synced foley) missing** (`Missing`) | Build UI panel spec now (disabled or enabled only with real backend): `Source Video` slot (auto-filled from selected video node), optional prompt (`Describe sound effects…` / empty = model decides), `Keep Dialogue` checkbox (default on per Sound effects doc), `Negative Prompt` input (comma-separated sounds to exclude, e.g. `music, wind`), Run cost from real rate. Validate input 1–60 s, ≤100 MB, MP4/MOV/WebM. Output = **new video node copy** with mixed/replaced audio, original untouched. **Backend options (pick honest, real ones):** (a) if user adds an external SFX provider adapter (e.g. Mirelo/other HTTP API when available — only with real API contract + key, never fake endpoint), charge per-second quote; (b) **on-pod custom ComfyUI workflow** via `pod_workflows` tagged `capability: "sfx"` — if a video-to-SFX model ComfyUI workflow is imported and its model weights pass `/flk/prepare` on volume, bind source video frames+audio, `Keep Dialogue` (via remixing source dialogue stem or model conditioning), prompt and negative prompt tokens, and output `VHS_VideoCombine` MP4. Until one of those is configured, hide or disable menu item with subtitle `Needs SFX workflow or API key` — never route to 3-sine procedural generator and call it sound effects. |
| **P1** | **Moderation / audio-flag error details dropped on video jobs** (`Broken`) | `step_runpod_gen` failure branch (`gen_jobs.blood:1032-1033`) discards provider error details; `runpod-integration.md` H3 state machine surfaces `execution_error` `<node_type>: <exception_message>` (≤600 chars) — ensure pod job failure also parses ComfyUI `status.messages` for prompt-execution validation/moderation text and stores verbatim (sanitized) message into `generations.error` and surfaced on failed card. Add UI mapping when error text matches `audio`/`sound` + `flagged`/`blocked`/`safety`: show action button **`Turn sound off & retry`** (for `toggle_*` models, sets `generate_audio: false` on retry clone) or hint **`H3 sound cannot be turned off — strip or replace sound after render`** for `always` models. Never auto-resubmit identical flagged prompts blindly. |
| **P2** | **`Add audio` picker & music/voice sources for timeline absent** | Video Editor toolbar has no `Add audio` button (`views_editor.js`). Add `Add audio` modal with 3 tabs: (1) **Project audio** — pick from uploaded audio `reference_assets`, recorded `script_lines` audio, or existing audio takes, placing on `music` or `dialogue` track at playhead; (2) **Generate music / voice** — real external adapters only when keys set (ElevenLabs `eleven_key` adapter for TTS and/or Eleven Music if added — `eleven_key` exists in `GenKeys` with zero adapter today), else local mic/upload recording shortcut; (3) **Local library folder** — point to a user-selected local SFX folder path on disk indexed by server (self-hosted equivalent of Flickpedia SFX library, honestly labeled local folder, no copyrighted bundled samples claimed). Music cue endpoint `music_cue` can be exposed honestly labeled `Procedural pad placeholder` if desired, but never default-labeled “AI Music”. |
| **P2** | **Scratch voice honesty in dialogue context** | `eleven_key`/`eleven_voice` settings fields exist with no TTS route. Either implement real ElevenLabs TTS HTTP adapter (`https://api.elevenlabs.io/v1/text-to-speech/{voice_id}` with `xi-api-key`, model `eleven_multilingual_v2` or configured `eleven_model`, MP3→WAV via ffmpeg) for real dialogue audio feeding Character Dialogue / editor tracks, or label Settings fields as unused until implemented. Scratch voice already honestly labeled scratch timing voice in places — keep that label everywhere. |

---

## 11. MiniMax H3 on RunPod Pods — consolidated video integration contract

This section bridges the gaps above to [`runpod-integration.md`](runpod-integration.md) so implementation uses **one** pod runtime for H3 video and custom workflows rather than a separate video-only backend. References below like “§8.3” without a file name refer to `runpod-integration.md`.

### 11.1 Video model profiles to expose in `models_catalog()`

All H3 video profiles use `provider: "runpod_pod"`, `kind: "video"`, and keep **`MiniMax H3`** verbatim in `label` (license §IV.2 attribution requirement, `runpod-integration.md:22`). They merge into `S.models` from `GET /api/v1/models` so existing dropdowns on Storyboard, Large Shot, approvals and Canvas list them alongside local & RunPod Public image models.

Recommended initial & phased profiles (finalize exact `length`/res limits after querying live pod `GET /object_info`):

| `id` | `label` | Phase | Weights / UNET | Graph (`MiniMaxH3*`) | `supports_start_frame` | `supports_end_frame` | `max_identity_refs` (images) | `audio_mode` | `supports_negative` | `supports_seed` |
|---|---|---|---|---|---|---|---|---|---|---|
| `h3-video` | `MiniMax H3 Video (Pod · 8-step)` | 1 (`fl2va` core) | `Minimax H3/minimax_h3_fl2va_pruned_int8_convrot.safetensors` | `MiniMaxH3ImageToVideo` | `true` (I2V when start frame present; omit `first_frame` for T2V → also set `supports_t2i: true` for video T2V) | `true` **only after** `last_frame` verified on pod `/object_info` | `0` extra identity refs (uses `first_frame` only — see rule below) | `always` | `false` | `true` (`RandomNoise`) |
| `h3-video-fast` (optional alias profile, or expose as `steps` preset in settings popover) | `MiniMax H3 Video Fast (Pod · 4-step DMAD)` | 1 | Same `fl2va` + DMAD LoRA | Same graph with `BasicScheduler.steps = 4` | Same as above | Same as above | Same | `always` | `false` | `true` |
| `h3-ref-video` | `MiniMax H3 Omni Reference (Pod · ref2va)` | 3 (lazy `ref-video` pack: **20.97 GB** `ref2va` UNET) | `Minimax H3/minimax_h3_ref2va_pruned_int8_convrot.safetensors` (note folder lowercase `m` in `Minimax H3`, §5.1:233/233) | `MiniMaxH3ReferenceToVideo` + `ref_images.ref_image_0..8` | `false` (reference image guides opening, not pixel-locked frame — `blender` doc distinction) | `false` unless `/object_info` proves end-frame input | up to `ref_images` slots verified on pod (§8.3 lists `0..8` = 9; **§12 table at line 738 says `max_identity_refs: 5` — reconcile to verified `/object_info` count**, never hardcode mismatched 5 vs 9) | `always` | `false` | `true` |
| `podwf_<id>` (`kind: "video"`) | User’s workflow name (keep attribution string if it wraps H3) | 4 (§16 custom workflows) | From workflow’s `models_json` / aliases | User’s API-format graph template | Derived from bindings (`video_action` / slots) | Derived from bindings | `row.max_refs` (mapped image slots) | Derived from analyzer + explicit user declaration (`none` if no audio mux; `toggle_default_on` only if graph supports muting cleanly) | From bindings | If seed slot mapped |

**Rules that must change or be added relative to current `runpod-integration.md` text:**
1. **Never silently ignore extra refs (§9.1 line 529 conflict):** `runpod-integration.md:529` currently says for `h3-video`: *“upload that single image and wire to first_frame; ignore extra character refs in graph (mention in card note…)”*. That violates Omni Reference’s core rule and Flick’s model-compatibility behavior (*“A model that cannot use what you connected is greyed out and says why”*). **Change to:** `h3-video` accepts only its mapped inputs (one `first_frame` image; optional `last_frame` end image when enabled; no general multi-image character refs). If user attaches extra refs or `motion_ref`/`audio_ref`/`identity` refs to `h3-video`, either **reject at stage time** (`400 video_refs_unsupported` listing which refs `h3-video` cannot consume and suggesting `h3-ref-video` or a custom `podwf_` video-ref workflow) **or** show panel-level compatibility banner and grey out `h3-video` in the model dropdown while those refs are connected — exactly like Flick greys incompatible models. Never render with `ref_images` ignored and pretend identity was preserved.
2. **`max_identity_refs: 5` (line 738) vs `ref_images.ref_image_0..8` (line 511):** resolve from live `/object_info` `MiniMaxH3ReferenceToVideo` input schema when pod is online (cache into `pod_workflows` / profile cache); default UI display to conservative verified count. Remember `ModelInfoView.max_identity_refs` is image-only naming — add `max_image_refs`, `max_video_refs`, `max_audio_refs` for video panels rather than overloading one integer.
3. **Audio reference claim needs graph verification:** Flick’s Character Dialogue page states hosted MiniMax H3 accepts audio refs up to 15 s in Omni. Our `runpod-integration.md:511` Phase 2 sketch for `MiniMaxH3ReferenceToVideo` lists `audio_vae` (audio VAE needed by model — audio generation VAE, not proof of an audio *conditioning* input). **Do not advertise `h3-ref-video` lip-sync from audio refs until live pod `/object_info` and a real test prompt confirm the exact reference-audio input name/node.** If core node supports audio-ref latent conditioning, bind uploaded WAV (≤15 s for H3 audio ref per doc — enforce server-side) after uploading via gate audio/image upload endpoint appropriate to `LoadAudio` (check ComfyUI `LoadAudio` input directory & `/upload/image` file-type acceptance on pod — extend gate upload passthrough or add `/flk/upload-media` allowing `.wav`/`.mp3` ≤25 MB under RunPod 100 MB proxy cap); otherwise support H3 audio-reference lip-sync through a custom H3 audio workflow (`podwf_`).

### 11.2 Exact H3 `fl2va` graph contract for Frame to Video (and T2V / End Frame)

Use the §8.3 graph as base with explicit token slots (pure-Blood substitution via token template §16.6 — never string-concat user prompt into JSON without `std.json.encode`):

- **Prompt:** `cond.inputs.prompt = "<compiled_motion_prompt>"` (token-substituted safely; positive only — **no `negative` key and no `style_negative`**, `BasicGuider` not `CFGGuider`).
- **Start Frame (`first_frame`):**
  - When start image resolved: add `"start_img": LoadImage` (`image: "<uploaded_name>"`, or `<subfolder>/<name>` when subfolder returned) and set `"cond".inputs["first_frame"] = ["start_img", 0]`.
  - Scale/pad policy: §8.3 notes `MiniMaxH3ImageToVideo` handles `first_frame` resize internally, and warns mismatched aspect can stretch. **Prevent stretch deterministically:** resize source still on pod graph with `ImageScale` (`width`, `height`, `crop: "center"` or `"pad"` — verify enum values from live `/object_info` for `ImageScale` on ComfyUI `v0.44.1`; `center` crop or area upscale + center crop matches exact W×H without stretching) before `first_frame` (and `last_frame`), or pre-fit W/H defaults to source image aspect with the orange ratio note Flick uses.
- **End Frame (`last_frame`):** when `supports_end_frame` verified and end image provided, add `"end_img": LoadImage` (+ same `ImageScale` to target W×H) and `"cond".inputs["last_frame"] = ["end_img", 0]`. If `last_frame` absent from `/object_info` on pinned ComfyUI, set `supports_end_frame: false` rather than letting `/prompt` 400 on every job (`h3_graph_rejected`).
- **Batch & multi-take:** H3 `batch_size` stays **1** (`images.js:518`). `StageItemIn.count = N` (Flick’s `1x` box → `N` count dropdown `1x/2x/4x…`) expands into N separate `generations` rows (existing `stage_items_full` behavior), with per-take distinct seeds when user seed is `-1` (or `seed + i` deterministic series when explicit base seed given — document seed increment rule in UI tooltip so `Retry` reproducibility is predictable).
- **Steps & LoRA:** keep DMAD `LoraLoaderModelOnly` (`strength_model: 1.0`) for fast turbo profiles (`steps: 4` for Fast, `steps: 8` for default). If user disables turbo LoRA in custom settings, recompute valid sampler/scheduler/steps (`er_sde` + `beta` at 4–8 steps comes from IV Studio turbo config — without LoRA those low steps produce undercooked output, so **lock turbo LoRA on** in built-in profiles and expose non-LoRA sampling only in custom workflows).
- **Seed:** `RandomNoise.inputs.noise_seed = <seed_int>` (non-negative i64 within JS/ComfyUI safe integer range `0..2^53-1`; `seed_for_gen` already produces positive integers — verify `< 2^53` for ComfyUI integer widget max).
- **Duration & frame math (24 fps, `17n + 5`):**
  ```text
  clamped_s = clamp(requested_seconds, 1.0, 15.0)      # built-in h3-video cap 1..15s (configurable max)
  f = max(5, round(clamped_s * 24))
  rem = f % 17
  delta = (5 - rem + 34) % 17
  length = f + delta                                     # valid 17n+5 >= f
  actual_seconds = length / 24.0
  ```
  Reference table (verified formula values — add `15s` row too):
  - `1s → 39 frames = 1.625s`
  - `2s → 56 frames = 2.333s`
  - `3s → 73 frames = 3.042s`
  - `4s → 107 frames = 4.458s`
  - `5s → 124 frames = 5.167s`
  - `8s → 192 frames = 8.000s`
  - `10s → 243 frames = 10.125s`
  - `15s → 362 frames = 15.083s`
  UI **must display snapped duration next to option** (e.g. `5s (5.17s out)` or hint under duration dropdown `Output length 124 frames · 5.17s at 24 fps`) and write `takes.duration_ms` from **ffprobe of rendered MP4** (not requested ms). Timeline auto-edit uses real video take duration (already `timeline_svc.blood` behavior — keep that).

- **Resolution presets (1-pass 32-aligned, exact §8.3 table — do not mislabel as 720p/768p/2k):**

  | Aspect | `preview` (0.4 MP class) | `standard` (0.6 MP class) |
  |---|---|---|
  | `16:9` | `864 × 480` | `1056 × 608` |
  | `9:16` | `480 × 864` | `608 × 1056` |
  | `1:1` | `640 × 640` | `800 × 800` |
  | `4:3` | `736 × 576` | `928 × 672` |
  | `21:9` | `992 × 416` | `1216 × 512` |

  Label dropdown options e.g. **`Preview (864×480)`** and **`Standard (1056×608)`** (or store tier key `preview`/`standard` with exact dims in label subtitle). Optional **2-pass 2 MP finish** (Phase 2) adds `upscaler3d` lazy model (`upscaler3d` download pack) — only advertise `2 MP Finish` when upscaler model spec is in manifest and lazy `/flk/fetch` supports its ID. If adding `3:2`/`2:3` or `21:9` source-aspect follow, compute `w = round32(sqrt(targetMP*1e6*ratio))` adjusted to multiple of 32 and `h` likewise, checking divisible by 32 (`864%32=0`, `480%32=0`, `1056%32=0`, `608%32=0` — all current rows already multiple of 32).

- **Latent decode note:** §8.3 wires `VAEDecode.samples` directly from `["samp", 0]` (AV latent, template node 28 pattern) and `VAEDecodeAudio.samples` from `["samp", 0]` with `avae` (`minimax_h3_audio_vae_fp32.safetensors`). `h3-still` uses `LTXVSeparateAVLatent` before video `VAEDecode`. If first pod smoke test shows `VAEDecode` rejecting AV latent directly on ComfyUI `v0.44.1`, insert `LTXVSeparateAVLatent` (`av_latent: ["samp", 0]`) feeding video `VAEDecode` output 0 — verify once via real smoke graph during Slice 2 and pin whichever node form passes on `v0.44.1`. Add native test asserting rendered MP4 contains both video stream and audio stream via `ffprobe` (or stripped only when user explicitly strips afterwards).

### 11.3 Start-frame, reference & asset resolution for pod video jobs

To make Canvas, Storyboard, uploaded assets, Extract Frame chains and chat agent all work through one resolver:

1. **`resolve_video_start_frame(g, params)` priority order (server-side single source of truth):**
   - `params.source_take_id` (explicit Start Frame take selected in slot — highest user intent; validate file exists & kind image/video — if video take, extract its frame at chosen `time_ms` or first frame via ffmpeg);
   - incoming **`start_frame` edge** to generation node (`canvas_edges.role == "start_frame"`), resolving target node’s take asset or `image_ref`/`video_ref` `ref_id` disk path;
   - `params.source_node_id` when node has a concrete image/video asset (`takeForNode` or `ref_id` local `/media/` or asset path) and user clicked Animate on that node;
   - `params.refs` item with `role` `start_frame`/`base` (stored paths from `params_json`);
   - `shot.frame_take_id` (or selected in-use frame take) when `g.shot_id` non-empty.
   Return structured `{disk_path, kind, source_ref_json}` — never pass an `.mp4` path as an `IMAGE` to `LoadImage` (for video start source, extract a frame JPEG to `data/media/ref_frames/` via ffmpeg first).
2. **Pod upload of images (`§9.1`):** upload via `POST {gate}/upload/image` multipart field `image`, fields `type=input`, `subfolder=flicklong`, `overwrite=true`, random boundary per request, Bearer token. Save returned `{name, subfolder}` and build `LoadImage.inputs.image` as `"<subfolder>/<name>"` when `subfolder` non-empty (§9.1). **Resolution caveat:** `prepare_ref_jpeg_bytes` caps refs at **≤1024 px** (`gen_refs.blood:137`) — fine for 864×480 preview, but for a 1056×608 (or 2 MP 2-pass) `first_frame` upscale from a smaller 1024-capped JPEG loses detail. Add optional `max_px` parameter (`prepare_ref_jpeg_bytes_for(disk_path, tag, max_px)` with default 1024 preserving existing callers, pass `max(target_w, target_h)` capped at 2560 for H3 start/end frames) and re-encode JPEG quality 92.
3. **Video/audio reference files for custom `podwf_` workflows (`§16`):** image analyzer already distinguishes `LoadImage` bindings; for video workflows with `VHS_LoadVideo`/`LoadVideo` inputs, extend §16.3 `pod_graph_tool.py analyze` to recognize video/audio loader `class_type`s (`LoadVideo`, `VHS_LoadVideo`, `LoadAudio`, etc. — match against `/object_info` on pod so unknown pack node types aren’t guessed) and bind to a `video_ref` slot, uploading source clip bytes via gate streaming/chunked endpoint (`/flk/upload-chunk` raw-byte 16 MiB chunks as in §16.5 model upload so 100 MB source clips beat RunPod proxy body limits, with server-side size cap e.g. 200 MB and validation). Refuse to stage a video-ref-bound workflow when user provided no video ref and slot is required.

### 11.4 Pod job lifecycle, progress, polling, cancel and failure UX on video cards

Built on `runpod-integration.md` §9.3 & §10 (non-blocking `worker_tick` step every 1.5 s — **never sleep on server loop**):

- **States on placeholder video node & Storyboard row:**
  - `staged` (manual approval or `Run` click pending) → existing Draft/Run pill.
  - On enqueue (`queued` first seen): H3 terms & territory preflight check (non-transient `h3_terms_required` / `h3_territory_excluded` if not eligible — prefer showing terms modal *before* staging from UI so user doesn’t see a failed card; server still enforces on dispatch for API/MCP safety).
  - `provider_job_id == "pod_wake"` while pod not `ready`: show card status subtitle reflecting `pod_cloud.stage` + `detail`:
    - `creating_volume` / `creating_pod` → `"Creating RunPod GPU pod…"`
    - `booting` / `installing` → `"Installing ComfyUI & dependencies (first run ~10–15 min)…"` with percent
    - `models` → `"Downloading MiniMax H3 weights… 18.2 / 39.7 GB (once per volume)"` (or `ref2va` lazy pack 20.97 GB on first `h3-ref-video` job)
    - `starting` → `"Starting ComfyUI on pod…"`
    - queued for GPU slot (1 in-flight prompt per pod rule) → `"Waiting for pod GPU slot (1 video at a time)…"`
  - `provider_job_id == "prompt:<id>"` (submitted): `progress` from 45 upward and card label `"MiniMax H3 rendering on pod…"` (honest — matches README’s rule never claim `"running locally now"` for remote jobs). Include elapsed render seconds and Cancel button.
  - Completion: download from `history.outputs` collecting both `gifs` entries ending `.mp4` and `images` (§9.3 line 566 — `VHS_VideoCombine` puts MP4 in **`gifs`**), via `GET {gate}/view?filename=…&subfolder=…&type=…` with Bearer token & 120 s timeout, save native `.mp4` in `data/media/` without re-encoding, generate poster JPEG with `extract_video_frame_jpg` (fixes missing-thumb `<img src=mp4>` bug X7), probe duration/W/H with `ffprobe`, call `finalize_gen_success(g.id, url, thumb_url, probed_dur_ms, computed_cost_cents)` and set `takes.meta_json` fields: `video_action`, `compiled_prompt`, `requested_s`, `h3_length_frames`, `h3_steps`, `gen_time_ms`, `gpu_price_hour_cents`, `pod_id` (for debug trace only), `h3_terms_version`.
- **Passive polls must not hold pod awake:** gate resets idle timer on proxied requests unless header **`X-FLK-Peek: 1`** (`runpod-integration.md:369`). Send `X-FLK-Peek: 1` on all passive `GET /history/{id}`, `GET /queue`, `GET /object_info` and `/flk/health` polls. Blood must never open WebSockets to pod (§2 line 74: sockets keep pod alive). Throttle `/history` polls (~2.5 s) and `/flk/health` polls (5 s) using `settings_kv` timestamps rather than mutating `generations.updated_ns`.
- **VRAM safety:** keep **1 in-flight prompt per pod** (§9.3 line 563) — prevents OOM when a second H3 8-step or `ref2va` graph starts while previous model still resident. On switching between `image` and `video` family (or custom workflow pack families per workflow fingerprint) call `POST {gate}/free` `{unload_models: true, free_memory: true}` once before next submit (§9.3 line 571).
- **Cancel (`cancel_generation_full`):**
  - For `prompt:<id>`: best-effort `POST {gate}/interrupt` and `POST {gate}/queue` body `{"delete": ["<prompt_id>"]}` (`runpod-integration.md:575`), then DB `cancelled` update (and take `cancelled`). Do not delete pod on cancel.
  - For `pod_wake`: mark generation cancelled; cancel pending wake flag so lifecycle doesn’t auto-start another render; allow in-flight model download to finish cleanly (`.part` integrity) and then idle-delete after `idle_seconds` (default 300 s) — document that first-time download may keep pod billing briefly after cancel unless user clicks `Delete pod now` in Pod status popover (give that button; delete terminates pod immediately via `DELETE /v2/pods/{id}` — `.part` downloads resume on next pod).
- **Ambiguous submit & stuck job handling:**
  - Never auto-resubmit `POST /prompt` on timeout/503 (`h3_submit_ambiguous` rule, `:547`) — risk of duplicate GPU spend. Fail attempt with clear retryable message + Retry button.
  - Wall-clock watchdog: if `running` prompt exceeds profile max wall time (e.g. 30 min default, configurable), poll `/queue` + pod existence once; if pod gone and output rescue on `/view` fails, fail job cleanly with `"GPU pod terminated mid-render — click Retry (models stay on volume)"` (§9.3 line 565) rather than leaving generation `running` forever (today WAN has no wall-clock timeout reaper).
  - Parse `h.status.messages` for `execution_error` (`<node_type>: <exception_message>` ≤600 chars), `execution_interrupted`, `status_str == "error"`, and moderation/flag messages — store detailed string in `generations.error` so card tooltip and chat failures show actionable cause.
- **Volume persistence & idle costs shown in UI:**
  - Pod auto-deletes (`DELETE /v2/pods/{id}` — never `stop`) after idle timeout when queue empty and no `/flk/fetch` running; gate Layer B self-deletes if FLICKLONG server was closed.
  - Network volume (default 120 GB STANDARD ≈ `$10.80/mo` at $0.09/GB-month, or HPS `$0.14/GB` ≈ `$16.80/mo` — live catalog/type price if available) **keeps billing monthly after pod deletion**. Show this on first-boot card and in Pod status popover (`Pod off — volume saved · ~$10.80/mo`) with an explicit, confirmation-modal **Delete volume & models** action (rare, user-initiated only, blocked while pod attached/running).

### 11.5 Cost & model-selection display contract (pod hourly billing done right)

User-facing rule (consistent with earlier requirement to show generation cost in model selection): **never mix Flick’s `● credits` into FLICKLONG Run buttons or dropdown costs, and never call a GPU pod `Free`.** Use real dollars/micros computed from live rates with honest `est.` and `GPU est.` labels.

1. **Model dropdown option labels (video):**
   - Local model: `Studio Motion Clip (Local MP4) — Free · local (silent, motion preview)` — make `supports_seed` false and note honest.
   - Wan serverless: `Wan 2.2 I2V (RunPod serverless) — ~$0.45 / 5s · per-frame-length cap ~5s` (show exact duration-adjusted quote in row subtitle; unavailable reason distinguishes missing `runpod_key` vs missing `runpod_vid_ep`).
   - H3 pod profiles: option title `MiniMax H3 Video (Pod)` and right-aligned cost text like **`$1.09/hr pod · ~$0.08–0.25/job est.`** — where:
     - `$1.09/hr` comes from **live RunPod `/v2/catalog/gpus`** `price.secure` for the selected/configured GPU (fallback to indicative rate card labeled `indicative $` when catalog fetch hasn’t succeeded, and refresh on Settings/pod status load), or currently chosen GPU’s live rate;
     - `~$X–$Y/job est.` computed from profile’s measured/estimated active render seconds for current selected `duration_s` and resolution preset (store `typical_render_s_by_tier` on profile and update with rolling median of completed job render seconds on this user’s pod — better than static guess after first 3 runs);
     - Tooltip explains: *“Secure Cloud GPU billed per second from pod boot (first setup ~20–35 min, later wakes ~2–5 min) until idle auto-delete (default 5 min after last job). Network volume ~$10.80/mo persists until deleted by you.”*
2. **Run button / Run pill on placeholder panel:**
   - Show estimated active GPU job cost for current model + duration + resolution (+ `× N` total for `1x` batch count box: `Est. $0.36 (3× $0.12)`) with compact caption `GPU est. · hourly pod billing` when space allows (or subtitle under Run row).
   - Recompute immediately on `duration`, `resolution`, `count` and `generate_audio` (for models with audio cost multiplier) changes.
   - Disable Run with inline reason when prompt required and empty (or start-frame-only mode intentionally allows empty prompt — state `Motion prompt optional` if allowed) or when model unavailable/unconfigured (with button/link to Settings or H3 terms modal).
3. **Budget caps & approval policy:**
   - Convert estimated active GPU cost into integer `est_cost_cents` (`ceil` to cents so caps never underestimate small jobs) stored on `generations`/`take_extras.cost_micros`. Include in `daily_cap_cents` checks and `policy_requires_approval` (`has_video` already triggers approval in `auto` mode — keep; add over-cap check using `est_cost_cents`).
   - On completion compute `cost_cents` from ComfyUI `execution_success` − `execution_start` timestamps × `pod_cloud.gpu_per_hour_cents` (`runpod-integration.md:568`) and store `cost_micros` + `cost_basis: "gpu_active_seconds_estimate"` in `takes.meta_json`, labeled `GPU est.` in take tooltip. Add option in Settings (`pod_amortize_idle_tail: bool`, default off for per-job estimate clarity) — if enabled, amortize session idle/boot GPU seconds across jobs in that session and label explicitly.
4. **Fix existing video cost bugs at the same time (X5):**
   - `sb_stage.js:73` dropdown labels use `estimateModelCostMicros` with shot/item duration instead of fixed `est_cost_cents`.
   - `sb_stage.js:132` never uses `modelCostRangeLabel` (`"Free"`) for video — branch on `kind === 'video'` to duration-based micros and always render `formatUsdMicros` when `unitMic > 0` or `m.provider !== 'local'` (if quote 0 for non-local, show `Quote unavailable` rather than `Free`).
   - `/generations/quote` returns per-item `duration_ms` used in quote (`duration_ms` from snapped frames!) and `est_cost_cents` so UI displays server quote rather than client-side guess.

### 11.6 Backend schema & Blood type changes required (reconciled with `runpod-integration.md`)

Avoid double-defining fields already planned in `runpod-integration.md` §16.7 (`line 1065`):

- `StageItemIn` (`gen_jobs.blood:11-44`) additions — **all with defaults** so existing struct literals compile without edits:
  - `duration_s: i64 = 0` — **`0` = inherit (`shot.duration_ms` when `shot_id` non-empty, else `5s` fallback)**; explicit `> 0` overrides shot duration. Matches `runpod-integration.md` §8.3 and §16.7 (which have been aligned to `0` rather than `5` — a `5` default would make Storyboard jobs silently ignore `shot.duration_ms`).
  - `end_take_id: str = ""` and `end_frame_node_id: str = ""` (end-frame take or canvas asset/image node — resolved by `resolve_video_end_frame`).
  - `generate_audio: bool = true` (used by `toggle_*` models and editor defaults; for `always` H3 kept in params for metadata but ignored for graph mute since H3 has no graph mute — UI explains).
  - `video_action: str = ""` (`""`/`"frame_to_video"`, `"omni"`, `"motion_ref"`, `"edit"`, `"extend"`, `"sfx"`, `"dialogue"` — persisted to `params_json` and take `meta_json.action` for inspector `Action` row).
  - `param_overrides_json: str = "{}"` (already specified in `runpod-integration.md:1065` — keep exact field name/default so custom workflow exposed params pass through one field).
- `ModelInfoView` additions — **with defaults** (`= ""` / `= 0` / `= false` — Blood allows struct field defaults; verify all existing 2–N struct literals still compile or use a separate `video_caps` map in `models_catalog` response? Cleaner: add defaulted fields directly and run `blood check .` which checks all definitions including uncalled literals):
  - `video_audio_mode: str = "none"` (`"none"`, `"toggle_default_on"`, `"toggle_default_off"`, `"always"` — default `none` safe for image models),
  - `video_audio_cost_mult_permille: i64 = 1000` (or explicit per-second rate fields if cleaner),
  - `video_durations_s: str = ""` (comma-separated allowed requested seconds e.g. `"3,4,5,8,10,15"` or JSON array string — prefer JSON array string for parsing consistency with `resolutions` conventions, or `resolutions` reuse for tiers),
  - `max_image_refs: i64 = 0`, `max_video_refs: i64 = 0`, `max_audio_refs: i64 = 0`, `supports_video_ref: bool = false`, `supports_motion_ref: bool = false`, `supports_video_edit: bool = false`, `supports_extend: bool = false`, `supports_dialogue_lipsync: bool = false`, `video_ref_max_s: i64 = 0`, `audio_ref_max_s: i64 = 0`, `pod_hourly_rate_cents: i64 = 0`, `ref_token_style: str = "at_typed"`.
  - Keep `@derive(sql.Row)` rule in mind: `ModelInfoView` is a JSON response view (not SQL row), so defaults fine — **never add non-column fields to `GenRow`/`TakeRow`/`PodCloudRow` SQL structs**; put extra per-take metadata in `takes.meta_json` and `take_extras` side table.
- `StageItemIn` / `PATCH /generations/{id}`: allow updating new video fields on `staged` generations (extend `patch_staged_generation_full` `gen_jobs.blood:1375-1414` to parse `duration_s`, `end_take_id`/`end_frame_node_id`, `generate_audio`, `video_action`, `param_overrides_json`, update width/height/duration_ms on generation & staged take, and re-quote cost). Currently staged video cards have no settings gear (`cv_nodes.js:152-165` `canImgPanel` only for image nodes) — enable settings gear on staged `gen_video` nodes opening the Video settings panel bound to that staged generation ID so model/duration/resolution/seed/prompt can be edited before Run.

---

## 12. Prioritized roadmap & sequenced implementation slices

Order chosen to (1) stop misleading/broken behavior first, (2) make **MiniMax H3 Frame to Video with Start/End Frame and sound handling** work end-to-end as the flagship path, then (3) broaden into Omni ref2va and custom-workflow-powered Extend/V2V/Motion-Ref/SFX, then (4) expensive browser craft tools. Dependencies reference `runpod-integration.md` §14 Slices 1–4.

### Phase V0 — P0 correctness, honesty & cheap ffmpeg wins (no new external deps, no pod code needed)

- **Validation & routing:** `stage_items_full` + `patch_staged_generation_full` + `decide_approval_full` enforce model exists, `m.kind == "video"`, `m.provider == provider` (`runpod_pod` allowed once added), and allowed providers; remove dead image branch in `step_runpod_gen`; `select_take_for_shot` checks `t.kind == kind`.
- **Start frame resolver:** implement `resolve_video_start_frame` (§11.3) reading `start_frame` edges, `source_node_id` `image_ref`/`video_ref` asset paths (extract frame JPEG from video source via ffmpeg) and `source_take_id`; make local motion clip animate a resolved start image without requiring `shot_id` (`video_needs_shot` only when no image and model needs shot context); make `text-nodes/generate` video and standalone `openStagePromptModal` validate/produce runnable jobs at stage time (`400 video_input_invalid` with specific reason if model still cannot run — never stage-then-fail in worker).
- **Prompt & duration fixes:** custom `motion_prompt` respected without contradictory shot camera prefix; fractional seconds formatted properly; local model metadata honest (`supports_seed: false`, `max_identity_refs: 0` until used, restrict/label implemented moves or implement remaining filters + `move_speed`).
- **Cost fixes:** fix `sb_stage.js:73,132,190` `Free` row & static `$0.45` bugs; duration/frame-based quotes (`wan_frames_for_duration` exact frames/duration); accurate unavailable reason strings; propagate RunPod video `output.cost`/error message when available or label estimate clearly.
- **Poster & thumbnail fixes:** always extract poster JPEG for video takes lacking `thumb_path` (including `prepare_local_video` and trim); never put `.mp4` URL into `<img>` fallback (use dedicated placeholder icon + pooled `<video>`); fix `take_asset_path` naming or add explicit `video_url` vs `video_thumb` on `ShotView` without breaking callers.
- **Trim backend hardening:** server validation `0 <= in < out`, clamp to source probed duration, support `.mov/.webm` MP4 re-mux/transcode as needed (`trim_take_into_new_take` output format `.mp4` is fine even for MOV source — remove `.mp4`-only input restriction and check codec/format via ffprobe), write `take_extras` row & `meta_json` provenance, fix detach `rev` bump.
- **Cheap `$0` high-value video actions:** `Strip sound` (`ffmpeg -c:v copy -an`) on video nodes/takes creating new take/node; `Local video upscale (ffmpeg)` labeled honestly as resampling; `MP4 → GIF` format conversion option (labeled local ffmpeg conversion, not GPT model); `Add to Timeline` on video nodes/assets creating real video-kind timeline clip.
- **Tests (native `server/*_tests.blood`):** model-kind/provider mismatch rejected at stage; start_frame edge & uploaded `image_ref` path resolve to uploaded JPEG; fractional duration prompt; WAN frame cost quote matches frame count; local video without shot uses start still (needs `http.Client.Stub` in scope per AGENTS.md); strip-sound ffmpeg output has video stream and zero audio streams (guard with ffmpeg availability convention used in integration tests).
- **Already delivered in this pass:** read-only Video Motion Guide UI using the downloaded reference screenshots.

### Phase V1 — MiniMax H3 Frame to Video & End Frame on auto-managed pod (core milestone)

- **Depends on `runpod-integration.md` Slice 1 (pod runtime) + Slice 2 (`h3-video` model) —** volume `flicklong-h3` (120 GB STANDARD default), `pod_cloud` migration v9 (25 columns) + `PodCloudRow`, RunPod REST v2 client with `pods:write`/`volumes:write` scopes & bounded timeouts, `FLK_BUNDLE` base64 tar boot bundle, `gate.py` on `0.0.0.0:8189` with Bearer `FLK_TOKEN`, `X-FLK-Peek: 1` idle exemption and `/upload/image` passthrough, ComfyUI `v0.44.1` on loopback `8188`, resumable `.part` + SHA-256 model manifest download, Layer A server idle delete + Layer B gate self-delete, `/free` on family switch, 1 in-flight prompt serialization.
- **H3 terms modal & territory gate:** modal with licence link, excluded territories (**EU, UK, South Korea, USA** for `fl2va`/`ref2va`/`h3-still`), $20M commercial ceiling, hosted-user binding note, explicit checkbox & version stored in `settings_kv` `h3_terms_version = "2026-11-10"`; territory eligibility confirmation (explicit attestation + config region check if user sets one; block dispatch with `400 h3_terms_required` / `h3_territory_excluded`). Never auto-download H3 weights before acceptance. Keep `MiniMax H3` in all model labels.
- **`h3-video` (`fl2va`) graph executor:** `step_runpod_pod_gen` non-blocking state machine (`pod_wake` → `prompt:<id>` → ingest `gifs`/`.mp4` + `images` fallback), `VAEDecode`/`VAEDecodeAudio` latent wiring verified on pinned ComfyUI `v0.44.1` (fallback `LTXVSeparateAVLatent` verified via smoke test), `first_frame` + verified `last_frame` `LoadImage` bindings, `ImageScale` exact target fit, `17n+5` length & 32-aligned resolution presets labeled with exact dimensions, `RandomNoise` seed, 4/8-step DMAD setting, `supports_negative: false`, `audio_mode: "always"`.
- **Frame to Video placeholder UI (`cv_video_panel.js` new module + `views_canvas.js` wiring):** dashed placeholder `Image to Video` (`Ready to generate video`) connected to source; top tabs `Frame to Video` | `Omni Reference` (Omni disabled until V3 or custom Omni workflow available, with hover reason); settings row Model / Aspect (with orange source-ratio exact-dim note when applicable) / Resolution (`Preview (864×480)`, `Standard (1056×608)`) / Duration (with snapped seconds subtitle) / non-interactive speaker icon with H3 always-sound tooltip / sliders popover (seed, steps preset, H3 `low_vram` only after verification on target GPU); Start Frame + `⇄` + End Frame (when `supports_end_frame`); prompt textarea with 3-sentence `Structured motion` composer & linter; `1x` count selector + Run pill showing live GPU estimate; card boot-stage progress labels and Cancel button; settings gear on staged video nodes.
- **Live smoke & native tests:** pure-VM/native tests for `17n+5` math and token rendering (escape quotes/newlines in prompts), `h3_terms_required` non-transient error, `podwf`/`h3` catalog shape (`kind`, `provider`, `audio_mode`, cost fields), cancel mapping. Live gated test script (`scripts/test_h3_pod.py` or documented curl steps — only runs with user’s RunPod API key + terms acceptance + H3 territory eligibility) performing one 1s `864×480` I2V render, ffprobe check of duration/resolution/audio stream, idle auto-delete verification (volume survives, pod `DELETE`d), and second-pod wake timing measurement (~2–5 min expected). Document cost incurred (~1–3 USD first-time setup incl. 20–35 min boot/download on L40S). **This live pod run has not been executed yet and must be run before claiming H3 verified.**

### Phase V2 — Canvas Trim editor, Video menu completion & real timeline audio/export

- **Canvas Trim modal:** filmstrip from client-seeked `<video>` thumbnails (fallback server `ffmpeg` strip), waveform peaks for audio nodes, looping kept range, grip drag + window slide + click/drag playhead + red snap, full keyboard map (`Space`/`I`/`O`/arrows/`Shift`/`Enter`/`Esc`), disabled Save on unchanged range, Save closes immediately & places named `(Trimmed x.xx-y.yy)` unlinked node with progress, works on video **and audio** assets/takes.
- **`Video ›` menu parity (honest):** rename/add entries so image nodes show `Generate Video`, `Character Dialogue` (when supported), `Motion Reference` (when supported); video nodes show `Generate Video` (new clip from this clip’s frame / ref workflow), `Trim` (working), `Edit Video` (enabled when custom V2V workflow configured), `Extend Video` (V3), `Generate Sound Effects` (when SFX workflow configured), `Upscale Video` (local ffmpeg `$0` now + AI workflow option), `Motion Reference` (when workflow configured), plus existing Extract Frame items kept under `Image ›` (as Flick’s `extractframe` placement — Flick’s video `Video ›` has 7 items without Extract Frame because `Image ›` or inspector carries it; keeping an `Extract Frame ›` item on video nodes is convenient — either keep explicit or match Flick’s `Image ›` placement consistently). Every enabled item must execute a real path; unconfigured cloud-only items either hidden or disabled with exact reason.
- **Timeline & export audio & timing:** fix main-clip audio mixing + per-clip volume + track `Mute Track` + `Detach Audio`/`Restore Original Audio` (undoable), real-time preview playback synced (or WebAudio/canvas sync clock instead of seek-snapshot muted loop), `xfade`/`acrossfade` optional joins for manual continuation, respect `start_ms` gaps/overlaps, apply video `scale_from`/`scale_to` in export, render `title` overlays in exported MP4 (burn-in filter matching preview font/size/position or labeled limitation fixed properly), honor export resolution/aspect/fps settings (at least `1280×720`/`1920×1080` `16:9` and project `2.39:1` scope without silently cropping `16:9` H3 clips — letterbox/pillarbox or fit policy selected explicitly), EDL uses real `start_ms` record/timeline positions, CSV escaping, streamed byte-range serving (`std.sys.Fs` chunked/ranged reads rather than whole-file `read` if Blood std supports positioned reads — check `std.sys.Fs` file handle seek/read APIs; if Blood 0.0.25 lacks positioned file reads, cache streaming or cap concurrent range reads and note honestly).

### Phase V3 — Omni Reference (`ref2va`), audio refs, custom video workflows for Extend / Edit / Motion Ref / Dialogue / SFX

- **Depends on `runpod-integration.md` Slice 4 (custom ComfyUI workflow import) —** `pod_workflows` table & CRUD (rids 466–470; narrow `api_ext.blood` image range `rid >= 440` to `rid >= 440 && rid < 460` first), `pod_graph_tool.py analyze` link tracing + `LoadImage`/`LoadVideo`/`LoadAudio` role binding, additive `/flk/prepare` pack installation & ComfyUI restart, model registry auto-download + aliases + chunked raw-byte upload.
- **Extend analyzer for video/audio loaders & negative/seed tokens:** add `video_ref` and `audio_ref` slot types in `pod_graph_tool.py` analysis & Import modal review (source clip assignment, static baked media, duration trim/fps sampling parameters exposed as `extra_params_json`), `ref_token_style` selection (`@Image1` style vs `<Picture N>`), and `capability` tags (`frame_to_video`, `omni`, `motion_ref`, `edit_video`, `extend`, `dialogue`, `sfx`) so `Video ›` actions automatically find compatible workflows for their model dropdowns.
- **`h3-ref-video` (`ref2va`) Phase 2:** lazy `ref-video` pack (20.97 GB) via `/flk/fetch` on first job (progress bar on card before render — user warned ~20 GB one-time download), `MiniMaxH3ReferenceToVideo` graph verified against live `/object_info` (including whether `ref_images.ref_image_0` takes `LoadImage` `IMAGE` directly vs `MiniMaxH3MediaLoader`/`PromptBuilder` pack `ComfyUI-Fantastic-MiniMaxH3-PromptBuilder` pinned commit `22e719fe…`), verified `max_images` count, `<Picture N>` prompt token mapping. Audio refs up to 15 s enabled **only if** verified audio conditioning input exists on live pod; otherwise audio lip-sync offered through a compatible custom `podwf_` workflow.
- **Omni Reference panel full spec:** 4 slot groups (`Sections`, `Image`, `Video`, `Audio`) with per-model `X of N` counters and `Optional` tiles; `Frame to Video` disabled with hover reason on video/audio connections; incompatible models greyed in dropdown with reason; `@` picker & inline thumbnail chips with stable ID mapping and prompt-mention warnings; `Sections` reference picker.
- **Character Dialogue & lip-sync:** dedicated `Video › Character Dialogue` flow: still slot + required `Audio` slot (`Upload` / `Select from Canvas` / `Pick asset` listing project audio takes, `.mp3/.wav/.m4a/.aac/.ogg` up to 300 s / 10 MB where model allows; H3 custom audio workflow caps at model’s max e.g. 15 s), one-person-per-still warning, delivery prompt (1–2 gestures), Run quote by audio duration seconds (duration = probed audio length via ffprobe!), and real backend: lip-sync custom pod workflow (e.g. Wan/Kling-style avatar workflow imported via §16) or verified H3 audio-ref path. Pair with real ElevenLabs TTS adapter (using existing `eleven_key`/`eleven_voice` settings — real HTTP adapter or keep field marked unimplemented until built).
- **Extend / Edit Video / Motion Reference / SFX via workflows + local fallback:**
  - Frame-chain continuation (`Extract exact last frame` — fix `-sseof -0.5` to exact last frame when user chooses continuation → H3 I2V → crossfade join via ffmpeg) labeled honestly as approximate.
  - Native Extend, Edit Video (`Keep Original Audio` remux via ffmpeg when requested), Motion Reference (`Character Orientation`, `Keep Original Sound` via audio remux from motion video when enabled) and SFX all powered by imported `podwf_` workflows on the same pod/volume — appearing in their respective action dropdowns with cost & duration estimates.

### Phase V4 — Performance craft, 3-take comparison, full inspector polish & Generate Emotion

- Subject/Camera/Keep & `Character:`/`Camera:` prompt builders in Video panel (prompt-linter & voice-dimension & 5-stage choreography helpers from §4, §7, §9 — model-agnostic, cheap to ship earlier if desired).
- One-click **3-take A/B/C** motion comparison batch with editable preview cards and synced **3-up `<video>` comparison player** (shared play/pause/scrub/mute/loop clock, frame-aligned Extract Frame for selected comparison frame).
- Full-screen Video inspector side panel matching `seedance-prompts-02.png` (`Extract Frame` at live modal time, `Download Video`, `Dimensions`, real take `Duration`, `Aspect Ratio`, `Action` from stored `video_action`, `Model`, `Generation Time` from `meta_json.gen_time_ms`, `Resolution`, full `Wire Prompt` verbatim including `meta_json.compiled_prompt` and reference token mapping); muted-by-default autoplay with Unmute button.
- **Generate Emotion** (P2 large browser feature): WebGL2/WASM face-landmark tracking (MediaPipe Face Landmarker or equivalent bundled locally so no external CDN dependency at runtime), 4-person cap & face ring selection, calm-start baseline calibration, clay head mesh proxy driven by landmarks, XY emotion mix pad (Joy/Sadness/Anger/Fear) + live preview & scrub + dotted lost-track segments, `canvas.captureStream` + `MediaRecorder` recording → `ffmpeg` WebM→MP4 transcode endpoint saving only generated clay MP4 + first frame JPG into `data/media/`, two curved-connected output nodes named `Emotion [Face N] - Take k` and first-frame node. Gate feature on browser capability check (`WebGL2`, WASM SIMD/threads, MediaRecorder video support) with honest message and require a configured video-reference `podwf_` workflow for its downstream “Use in a video” action.

---

## 13. Intentional boundaries & non-goals (what is not a gap we must clone)

- **Flick subscription plans, credit wallet & locks:** We use BYOK API keys, RunPod pod hourly GPU billing, monthly volume billing, `daily_cap_cents` budget caps and approval policies. Showing `$` / GPU-hour rates and `Configure RunPod key` / `Accept H3 terms` instead of `●` credits and plan locks is intentional — flagged gaps above are only where labels are mathematically wrong (`Free` on paid rows, static prices ignoring duration) or locks hide reason.
- **Flick’s hosted model brand names on unavailable backends:** Do not put `Seedance 2.5`, `Kling O3 Pro`, `Veo 3.1`, `Sora`, `Veo`, `GPT Image 2.6 GIF` or `Mirelo SFX 2.0` in enabled dropdowns unless we ship a real working adapter for them. Prompt craft guides (Seedance Performance & Action patterns) can teach model-agnostic prompt structure and name their source honestly, while model dropdowns list real executable profiles (`MiniMax H3 …`, local models, RunPod Public models that support video if/when added, and user-imported `podwf_` workflows).
- **Exact Flick credit numbers in our Run pill:** Screenshots showing `● 20`, `● 240`, `● 680` are Flick’s hosted credit wallet prices (and `● 680` already disagrees with Flick’s own Model Credit Costs table for Seedance 2.0 1080p 5s). Our Run buttons must show live backend-derived dollar/GPU estimates. Reference credits belong in docs/analysis only (and optionally a collapsed “Flick reference pricing” info note if helpful — never as our billed amount).
- **Guaranteed start/end frame pixel identity or deterministic motion:** Even Flick states End Frame guides but does not guarantee exact path, references guide rather than guarantee (`blender` text), and re-running at higher resolution changes results. UI copy should say *guide / anchor* rather than *lock* unless model contract specifically guarantees it (`first_frame` pixel anchoring is stronger than reference image — still verify on H3 smoke test).
- **Accounts, multi-user server ACL & billing wallets:** Separate platform concerns already covered in `README.md` boundaries; not Video-specific gaps.

---

## Appendix A — Complete local asset inventory (`ref/docs-videos/`)

18 local files (18 unique image URLs, 17 distinct SHA-256 payloads). Original URLs all under `https://flick.art/docs/assets/`.

| Local file | Size px | Bytes | Original asset URL | Page | Notes |
|---|---|---:|---|---|---|
| `video-01.png` | 560×640 | 81,822 | `441f458484bc8105.png` | Generate Video | Canvas `+` menu (7 items + `Generate Voice ›`). Identical SHA-256 to `generate-emotion-01.png` |
| `video-02.png` | 1560×780 | 680,714 | `441f458484bc81d6.png` | Generate Video | Image node `Video ›` submenu (Generate Video / Character Dialogue / Motion Reference) + root menu incl. Convert to 3D scene |
| `video-03.png` | 1210×780 | 456,158 | `441f458484bc81be.png` | Generate Video | **Caption mismatch:** caption says Frame to Video panel; pixels show root context menu only |
| `video-04.png` | 1060×1020 | 104,007 | `441f458484bc814f.png` | Generate Video | Model dropdown (`MiniMax H3 Fast/Max` etc.) over Frame to Video panel with Start/End Frame & Run 20. **Used twice in HTML**, second time with wrong Omni caption |
| `video-05.jpg` | 1920×1080 | 62,383 | `a4636260daff40e2.jpg` | Generate Video | `JPG` — Cole from behind in kitchen (Xenogenesis start frame) |
| `extend-video-01.png` | 2002×950 | 646,779 | `441f458484bc81bc.png` | Extend a clip | Video node `Video ›` with all 7 actions incl. Extend Video; footer `1920 × 1080px · 30.0s` |
| `trim-on-canvas-01.png` | 1760×1364 | 1,032,524 | `1e130ce58f894334.png` | Trim a clip on the canvas | Trim editor: video, `Clip duration 30.0s`, coral filmstrip grips, Cancel / Save as new clip |
| `direct-one-clear-action-01.png` | 1044×620 | 65,820 | `441f458484bc8183.png` | Direct one clear action | Clean Frame to Video panel with 3-sentence prompt, 5s, Run 20 (no speaker icon in Auto state) |
| `omni-reference-01.png` | 1060×860 | 108,234 | `441f458484bc8172.png` | Omni Reference | Omni Reference on Seedance 2.5: disabled Frame to Video tab, speaker icon, 30/10/10 limits, inline `@` chips, Run 240 |
| `generate-emotion-01.png` | 560×640 | 81,822 | `441f458484bc8167.png` | Generate Emotion | `+` toolbar with Generate Emotion under Generate Music. Different URL, byte-identical to `video-01.png` |
| `generate-emotion-02.png` | 1104×656 | 69,587 | `890b0d0b19b04595.png` | Generate Emotion | Empty card + Performance dropdown (Upload / Select from Canvas / Record live), faded Joy/Fear/Sadness/Anger pad |
| `generate-emotion-03.png` | 1088×588 | 300,055 | `37a0f9a487664445.png` | Generate Emotion | Active actor + clay head, `0:01 / 0:04` scrubber, dot at `Mixed in: 13% joy + 58% sadness`, black Generate |
| `generate-emotion-04.png` | 1504×808 | 429,766 | `c459eaf7c5b04011.png` | Generate Emotion | Card wired to two output nodes (`Emotion - Take 1` video and `Emotion - Take 1, first fra…` image) |
| `seedance-prompts-01.png` | 1056×624 | 70,632 | `444f458484bc8188.png` | Seedance Performance Guide | Frame to Video Seedance 2.5 panel with speaker icon & 3-sentence prompt (Run 240) |
| `seedance-prompts-02.png` | 436×1620 | 154,829 | `41df458484bc8108.png` | Seedance Performance Guide | Fullscreen Video inspector: Dimensions 854×480px, Duration 30s, Action Reference To Video, Generation Time 4m 12s, Resolution 480p, Wire Prompt |
| `blender-to-ai-clip-01.gif` | 1920×1080 (125 frames) | 68,710,670 | `38df458484bc8087.gif` | Blender to AI clip | Original 68.7 MB GIF (`gif-frames/` holds 14 distinct extracted PNG frames; `blender-gif-contact-sheet.jpg` = 253,988 bytes) |
| `blender-to-ai-clip-02.png` | 1366×422 | 402,232 | `38df458484bc80a5.png` | Blender to AI clip | Grey Blender mannequin pose beside styled frozen-lake warrior (`Man on Frozen Lake, Blizzard`) |
| `blender-to-ai-clip-03.png` | 1390×1195 | 474,613 | `38df458484bc8013.png` | Blender to AI clip | Seedance 2.0 Omni panel (`1 of 9` / `1 of 3` / `0 of 3` Optional slots, sliders icon, Run 680) above `Omni Reference` placeholder |

SHA-256 hashes for every file are stored in `ref/docs-videos/manifest.json` (all 64 hex chars per entry) so downloads can be integrity-checked later.

**Failed MP4 downloads (8 — all expired S3 signatures returning HTTP 403):**
`kitchen-best.mp4`, `kitchen-take-rejected.mp4`, `kitchen-take-a.mp4`, `kitchen-take-b.mp4`, `kitchen-take-c.mp4`, `seedance-first-then.mp4`, `seedance-camera-pullback.mp4`, `010.mp4`. Original full signed URLs are recorded in `manifest.json` under each page’s `videos[].src` (they will remain expired unless Flick re-publishes page HTML with fresh signatures; re-fetching the HTML pages on a later date gets newly signed URLs — the signatures baked into static HTML are cached at page publish/render time).

**Extracted GIF frame filenames (`ref/docs-videos/gif-frames/`):**
`blender-to-ai-clip-01_frame000.png`, `_frame015.png`, `_frame024.png`, `_frame030.png`, `_frame040.png`, `_frame045.png`, `_frame054.png`, `_frame060.png`, `_frame071.png`, `_frame075.png`, `_frame090.png`, `_frame105.png`, `_frame120.png`, `_frame124.png` (prefix `blender-to-ai-clip-01` on each). Also derived UI preview contact sheet `blender-gif-contact-sheet.jpg` (not an original Flick asset — locally composed from the 14 frames and labeled as such).

## Appendix B — How the downloaded images are used in the UI now

All 16 UI-bound images were copied into `server/web_static/video_ref/` and are served directly by the existing static asset server (`serve_web_asset` in `server/api_media_tools.blood:90`):

- `video-01.png`, `video-02.png`, `video-04.png`, `video-05.jpg`, `extend-video-01.png`, `trim-on-canvas-01.png`, `direct-one-clear-action-01.png`, `omni-reference-01.png`, `generate-emotion-02.png`, `generate-emotion-03.png`, `generate-emotion-04.png`, `seedance-prompts-01.png`, `seedance-prompts-02.png`, `blender-to-ai-clip-02.png`, `blender-to-ai-clip-03.png`, `blender-gif-contact-sheet.jpg`.

Two downloaded files are deliberately **doc-only** (not duplicated in `web_static`): `video-03.png` (caption-mismatched root-menu screenshot — shown in this doc with explanation, not presented in UI as a settings panel) and `generate-emotion-01.png` (byte-identical duplicate of `video-01.png`, which the guide already displays). The 68.7 MB original GIF also stays in `ref/` only so the web root stays lean — UI uses its labeled contact sheet.

**UI components added:**

- `server/web_static/js/video_guide.js` — exports `openVideoGuide(tabId)`, `closeVideoGuide()`, `isVideoGuideOpen()`. Opens its own fixed overlay (`#vg-overlay`, `z-index: 180`) rather than calling `openModal`, so it **never wipes an open modal or Large Shot underneath it**. Has 7 left-nav tabs matching Video doc themes: `Frame to Video & H3`, `Omni & Motion Ref`, `Video menu & Extend`, `Trim on canvas`, `Performance & action`, `Emotion & sound`, `Review & inspector`.
  - Displays reference screenshots labeled **“Flick docs reference”** with source links and click-to-zoom lightbox (`#vg-lightbox`, Esc closes lightbox first, second Esc closes guide).
  - Interactive **3-sentence motion prompt composer** (Subject/pace + Camera + Keep unchanged → live combined prompt preview + Copy button) and copyable Omni / Character-Camera / voice-direction / 5-stage action templates. Copy buttons perform real clipboard write with fallback.
  - Explicit FLICKLONG status badges (`Works today`, `Partial today`, `Not wired for video yet`, `Not implemented`, `H3 pod planned`) and H3-specific rules (always-sound / no switch, `17n+5` duration table, 0.4 MP & 0.6 MP exact dimensions rather than fake 768p labels, territory licence & attribution notes, hourly pod GPU billing vs Flick credits). Buttons inside guide are only navigation/copy/close/zoom — **no fake Run or Generate buttons**.
- `server/web_static/styles_ext_video_guide.css` — single unified light palette (`#fff` card/main, `#f7f6f3` sidebar, dark neutral text), linked in `server/web_static/index.html` alongside existing stylesheets.

**Entry points wired:**

1. Canvas image node context menu → `Video ›` → `Motion prompt guide…` (`views_canvas.js:1752`).
2. Canvas video node context menu → `Video ›` → `Motion prompt guide…` (`views_canvas.js:1728`).
3. Canvas Animate hover menu (`animateMenuForNode`) → `Motion prompt guide…` (`views_canvas.js:1429`).
4. `Generate Video` prompt modal (`openStagePromptModal(kind, …)`) → `Motion guide` footer button for video mode only (`views_canvas.js:2068-2070`). Opens guide above modal without closing it; closing guide returns to modal with typed prompt intact.
5. Large Shot → `Animate frame to video` / `Generate a new take` modal (`openGenerateModal` in `sb_large_shot.js:964`) → `Motion guide` button shown only in Video mode (`sb_large_shot.js:993,1009,1030`).

**Verification performed (2026-12-29/30):**

- Node 22 (`vm.SourceTextModule`) syntax and named import/export linking passed for `video_guide.js`, `views_canvas.js`, `sb_large_shot.js`, and `app.js` (each linked in isolated module cache).
- Headless Chromium (`chrome-headless-shell`, Playwright `playwright-core`, `--no-sandbox`) against an **isolated** server on port **8097** with SQLite DB in `/tmp/flick-vg-test/data/` (symlinked `server/` to repo; real `data/` untouched):
  - All **7 guide tabs** rendered: **16 `<img>` placements, 0 broken images** (`naturalWidth > 0` on every image, covering all 16 copied assets).
  - Prompt composer produced expected combined 3-sentence string; lightbox opened, Esc closed lightbox while keeping guide open, second Esc closed guide.
  - Real UI wiring: right-clicked Canvas image card → hovered `Video` flyout → clicked `Motion prompt guide…` → guide overlay opened. Clicked `#cv-plus-btn` → `Generate Video` → modal `Motion guide` button opened guide while keeping `#cv-gen-go` modal button present underneath.
  - **0 `pageerror` events** across all runs. Screenshot visually inspected: unified light palette matching the app shell.
  - Isolated test server shut down and `/tmp/flick-vg-test` deleted; the user’s pre-existing server on port 8080 remains running (`/healthz` → `ok`).

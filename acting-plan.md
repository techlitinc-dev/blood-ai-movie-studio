# Acting Studio — Webcam / Microphone / MP3 Performance Capture → MiniMax H3 ref2va

> **Status:** Implemented and verified (M1–M4 complete). Verified by `blood check .`, uncached `blood test` (243 passed / 0 failed), `blood lint .` (0 warnings), `blood build server.main`, and an authenticated isolated real-server browser E2E (57 checks passed using real MediaRecorder + ffmpeg MP4/WAV transcoding + MP3 silence slicing + single/batch staging, with zero uncaught page errors and zero external network requests). No ElevenLabs, TTS, or synthesized scratch voices are used anywhere in this feature. Real physical webcam quality and H3 GPU lip-sync fidelity still require a live pod run with your RunPod key/pod.
> **Goal:** Act a scene yourself with your webcam (or record dialogue with a microphone, or upload an MP3 dialogue file). Split and organize the performance into segments where **every reference clip and every generated video is strictly under 15 seconds**. Record, preview, trim, retake, keep the best take per segment, and stage each segment into MiniMax H3 Omni Reference (`h3-pod-ref-video`) to drive facial expressions, gaze, and lip movement — with the option to keep your exact original voice/audio in the final render.

---

## 1. Verified platform facts this plan is built on

Checked directly against current source and ComfyUI `v0.50.0` (`comfy_extras/nodes_minimax_h3.py`):

- **`MiniMaxH3ReferenceToVideo` inputs (`pod_graphs.blood` `build_h3_ref_video_graph`):**
  - `ref_images` (`ref_image_0..8`): max **9** images (`io.Image`, `<Picture i>` 1-based).
  - `ref_videos` (`ref_video_0..2`): max **3** videos, `io.Image` frames at **24 fps** (node tooltip `2–15s`), `<Video k>` 1-based.
  - `ref_video_audios` (`ref_video_audio_0..2`): paired soundtrack for same-numbered `ref_video_k`, linked only when that video has audio (`vid_has_audio[k]`).
  - `ref_audios` (`ref_audio_0..2`): max **3** standalone audio clips via `LoadAudio` (`ref_audio_0..2`), `<Audio j>` tags.
- **Exact prompt tag / ordinal order in ComfyUI:**
  1. `<Picture 1..N>` in image order.
  2. For each video `k` **with** soundtrack: `<Audio j>` for its soundtrack **immediately before** `<Video k>`. A video **without** soundtrack emits only `<Video k>` (consumes **zero** `<Audio>` ordinals).
  3. Standalone `ref_audios` get `<Audio j>` **after all video soundtracks**.
  - Verified in `pod_graphs.blood` (`h3_ref_prompt_legend`) and `pg_h3_mention_tag`: standalone audio 0-based index `j` maps to `<Audio ${n_vs + j + 1}>` where `n_vs` = number of attached ref videos **with** audio. Our preset builds tags deterministically from attached slots so ordinals can never be guessed wrong.
- **What the model sees (`MiniMaxH3ReferenceToVideo.execute`):**
  - Qwen-VL text encoder receives image items, audio items, and ref video sampled at **2 fps with timestamps** (`range(0, n, 12)` at 24 fps) via `minimax_ref_items`.
  - DiT receives VAE-encoded reference blocks via `minimax_refs`:
    - Video with soundtrack → `{kind: "video_audio", latent, audio_latent, ref_audio_t, ...}`.
    - Video without soundtrack → `{kind: "video", latent, audio_latent: None}`.
    - Standalone audio → `{kind: "audio", audio_latent, ref_audio_t, ...}`.
  - So **both** facial motion/expression from video and mouth/voice timing from audio condition the render.
- **Output frame grid & trained length (`length` input):**
  - `length` tooltip: `min=5, max=3600, step=17`, *"Frame count at 24 fps, (124 = ~5s, trained range is ~124–362)"*.
  - Output grid is `17n+5` frames at 24 fps (`17n+5` steps are `17/24 = 0.7083s` apart).
  - Strict `<15s` output math:
    - `n = 20` → `17*20+5 = 345` frames = **14.375s** (`<15s` ✓).
    - `n = 21` → `17*21+5 = 362` frames = **15.083s** (**exceeds 15s** ✗).
    - Therefore for every segment we cap output `length` at **345 frames (14.375s)** — never 362.
- **Ref video truncation in node:** `if frames.shape[0] > frame_count: frames = frames[:frame_count]`, then rounded **down** while `n % 17 != 5`. If the ref video has more frames than output `length`, its tail is cut by the node — so output `length` must always be chosen **≥ ref video frame count** (on grid, i.e. smallest `17n+5` ≥ source ms).
- **Current backend prep issues to account for:**
  - `pcv_prep_video_input(..., h3_trim = true)` (`gen_runpod_pod.blood:2140`) converts to 24 fps, caps video at `n_frames` (rounded **down** to `17n+5`, max 362 for 15s), but sets ffmpeg `-t` to `cap_ms + 500` for audio — leaving up to ~0.5s of ref audio extending past ref video frames. We fix the `h3_trim` duration cut so audio and video end on the same timestamp.
  - `pcv_prep_audio_input` (`gen_runpod_pod.blood:2210`) converts any attached audio to **44.1 kHz stereo 16-bit WAV** with `-t max_seconds` (`15` for ref2va) — node resamples internally to `audio_vae.audio_sample_rate` and takes `waveform[:1]` (first channel). Stereo duplicates mono to both channels so no channel loss.
  - `StageItemIn.duration_s` and `PanelRunBody.duration_s` are **integer seconds**; ref2va branch currently computes `dur_s = clamp(dur_s_raw, 4, 15)` and `length = h3_frames_for_seconds(dur_s)` (rounds up from integer seconds). Exact millisecond segment timing therefore needs a dedicated `ref_target_length` field.
  - `ref_image_size`: `"match"` (default, scales refs down to generation pixel area, faster) vs `"max"` (2048px short-edge reference pipeline, best identity fidelity, *"can be several times slower"* per node tooltip).
  - H3 ref2va audio is always generated (`video_audio_mode: "always"` — no graph-time mute switch). Keeping exact original voice/MP3 audio requires **post-render local remux** (video stream copy, no GPU re-render).
- **Existing code we reuse:**
  - WebM/MP4 magic validation & size caps in `emotion_import_media_full` (`video_ext_api.blood:756`).
  - Background `media_jobs` pipeline (`start_emotion_import_job`, `advance_media_jobs`, `vmo_run_emotion_import` in `video_media_ops.blood` — which already transcodes WebM → H.264 MP4 keeping AAC audio `-map 0:a?`, creates a real video `take` via `vmo_finish_take_job`, poster JPEG, and replaces the pre-placed placeholder canvas card). We add a **new `kind: "performance_import"`** job kind so `emotion_import` behavior and tests stay untouched.
  - Post-render audio replacement hook: existing `keep_original_audio` / `vmo` remux pattern in `gen_runpod_pod.blood` (fixed to use rendered video duration `-t`, never `-shortest` truncation).
  - Manual mux fallback already in app: `Video › Generate Sound Effects` local tab (`POST /api/v1/video/mix-sound`, rid 422, `Upload audio` / `Project audio`, uncheck `Keep original sound`, volume 100%) — works with zero new backend code on any take.
  - Auth: real server enforces session login (`auth_gate_enabled = "1"`). All new `/api/v1/performance/*` routes are automatically behind the session gate because they are not in `auth_path_requires_session` public paths. Browser `fetch` sends the HttpOnly cookie automatically.
  - UI rules (`AGENTS.md`):
    - **Unified light theme** for Studio overlays (`#ffffff` / `#f6f5f1` surfaces, dark text, pastel timeline clips like Video Editor — **not** dark modal panels).
    - Stack-safe fixed overlay (own `<div id="flk-perf-studio-overlay">` at `z-index: 1310` above Canvas and menus, never `openModal` so nested pickers/confirms/modals stack above it via higher z or their own portals; `openOverlay` from `pod_common.js` or custom stack-safe overlay — use `openOverlay` so Escape/stack ordering matches project conventions and set id on its root).
    - Global key guards: `views_canvas.js` `onGlobalKeyDown` (~line 4387) and `onGlobalPaste` (~line 4546) must early-return when `#flk-perf-studio-overlay` exists (same pattern as `#flk-stage3d-overlay`), plus `app.js` global shortcuts (`Ctrl+Z`, command palette) must not fire while the overlay is open or when focus is in an input/textarea/contenteditable.
    - **Pinned menu order preserved:** Video node `Video ›` keeps Flick's exact 7 items in exact order (do **not** add an 8th item to `Video ›`). Canvas `+` menu and root context menus can receive new items.

---

## 2. Hard timing rules (`<15s` everywhere)

| Rule | Value | Why |
|---|---|---|
| Live recording hard auto-stop | **14,000 ms** (amber warning at **12,000 ms**) | Leaves headroom under 15s on `17n+5` grid |
| Default auto-split speech budget | **12,000 ms** per segment (slider `8s / 10s / 12s / 13s`) | Speech ≤12s + short lead/tail fits in 14.375s output window |
| Manual max segment duration (`trim` or MP3 slice) | **14,000 ms** (`14.0s`) — blocks Run/Stage if exceeded | Prevents ref over-15s and output rounding past 14.375s |
| Minimum segment duration | **0.5s** (yellow hint for short exclamations; never silently merged) | Node min ref frames is 5 (~0.2s), `pcv_prep_video_input` min 250ms |
| Output target length formula `L(ms)` | Smallest `17n+5` ≥ `ceil(ms * 24 / 1000)`, clamped to **`[124, 345]`** | Every output is **5.167s to 14.375s** — strictly `<15s`, and ref video is never longer than output `length` |

Verification of formula boundaries (to pin in unit tests):
- `ms ≤ 5166` → `124` frames (`5.167s`).
- `ms = 8,400` (`ceil(201.6)=202` frames) → smallest `17n+5 ≥ 202` is **`209` frames** (`8.708s`, `n=12`).
- `ms = 12,000` (`288` frames) → smallest `17n+5 ≥ 288` is **`294` frames** (`12.25s`).
- `ms = 14,000` → **`345` frames** (`14.375s < 15.000s`).
- Property test: for every `ms` in `0..=14_000`, `L(ms)` satisfies `124 ≤ L ≤ 345`, `L % 17 == 5`, and `L / 24.0 < 15.0`, and `L * 1000 / 24 ≥ ms` (never truncates source segment). Any `ms > 14_000` in a manually edited segment → validation error `performance_segment_over_limit` (`400`) and disabled Run/Stage button with clear message.

---

## 3. User workflow & modes

### Dialogue / audio source — **no ElevenLabs, no TTS, no scratch beep voices**

User chooses **either**:
1. **Live microphone recording** (default for acting):
   - **Video + voice take (default):** webcam video with live mic audio recorded together via `MediaRecorder`. Gives both facial motion and lip-sync voice in one synchronized take.
   - **Voice-only dialogue take:** mic-only recording (`getUserMedia({audio: true, video: false})`) via `MediaRecorder` when you want to record lines without a camera, or pair a voice-only recording with an uploaded/silent video or character still. Transcoded on server to AAC MP4/m4a + WAV/MP3 for `<Audio>` slots (no TTS involved).
2. **Upload MP3 file** (also accept `.wav` as secondary convenience; primary UI button explicitly **Upload MP3**):
   - Upload `.mp3` → validated by server (`ffprobe` audio stream present, file ≤ 32 MB, non-zero duration).
   - **Short MP3 (<14s):** becomes one dialogue audio segment; user can trim In/Out on its waveform timeline before staging.
   - **Long MP3 (e.g. 30–120s):** studio loads its waveform onto the **Segment Timeline**, runs `planSegments` (or user manual split points) to split into **N segments each ≤ 14.0s** (default target ≤ 12.0s, placed on silence/pauses when detectable from audio energy minima, falling back to clean word/character ratio estimates + user drag of split markers). One background import job slices the MP3 into N exact per-segment audio files (each verified `<14.0s` duration and non-overlapping `source_in_ms`/`source_out_ms`) so no original MP3 >15s is ever attached as a ref2va `<Audio>` ref.
   - With uploaded MP3 driving voice: per segment choose **performance video source**:
     - **Record webcam acting/mouthing** to the MP3 playback (optional headphones prompt — when previewing MP3 while recording, user can enable *Play dialogue through headphones* or record silent mouthing after hearing cue; never auto-play speakers into the mic by default).
     - **Use an existing uploaded video** from canvas/library as `<Video 1>` performance ref (strip its soundtrack so `<Audio 1>` is unambiguously the MP3 segment).
     - **Character still / no video ref** (audio-only dialogue + character image): supported `h3-pod-ref-video` with `<Picture>` + `<Audio 1>` (no `<Video>` slot used — prompt template adapts automatically; note facial expression then comes from audio prosody + prompt rather than video performance).

### Pairing convention for deterministic tags (default preset)

For every staged segment in **Separate (default)** mode:
- Video reference MP4 is uploaded to pod as a **silent ref copy** (`-c:v copy -an`, zero re-encode — produced once during import alongside the audio-kept master MP4). `ffprobe` sees `has_audio = false` → `vid_has_audio[k] = false` → node links **no** `ref_video_audio` → video emits only `<Video k>`, no `<Audio>` consumption.
- Dialogue audio (recorded voice slice or uploaded MP3 slice) is attached in **`Audio` slot 0** → standalone audio index `0` → tag **`<Audio 1>`** (since zero video soundtracks exist, `n_vs = 0`).
- Result is identical and rock-solid in every mode:
  - `<Picture 1>` = character face / sheet (plus `<Picture 2>` if scene plate attached).
  - `<Video 1>` = silent performance video (only attached when a video take is used).
  - `<Audio 1>` = dialogue audio (voice take audio or MP3 slice).
- Original final soundtrack mux source (`original_audio_path`) = the audio-bearing master MP4 (for live video takes) or the exact slice WAV voice file (for uploaded MP3 or voice-only take) (for uploaded MP3 or voice-only take).
- **Alternative `Paired soundtrack` mode (A/B toggle in staging drawer):** attach audio-bearing master MP4 to `Video` slot with `Audio` slot left empty → video has `vid_has_audio[0] = true` → node links paired `video_audio` block and soundtrack is `<Audio 1>`; prompt uses `<Video 1>` + `<Audio 1>` and omits standalone audio mention. Useful for comparing whether paired conditioning gives tighter mouth sync in real-pod tests. Ordinals computed by shared pure helper — never hardcoded blindly.

### Auto-built prompt template (editable)

Separate mode with scene plate (`hasScene = true`) and video (`hasVideo = true`):
```text
<Picture 1> is {CharacterName}. The setting and lighting match <Picture 2>. Follow the facial performance in <Video 1>: brow tension, eye blinks and gaze shifts, mouth shape, head tilts and the timing of emotional reactions, while keeping the identity, facial proportions, hair and costume of <Picture 1> consistent.
{CharacterName} speaks "{DialogueLine}" in natural sync with the voice in <Audio 1>, matching its syllable timing, pauses, breath and emotional delivery. Do not add extra dialogue, words or cuts.
Camera: {CameraPhrase}. The room, lighting and character identity stay the same throughout.
```
- When `hasScene == false`, omit `<Picture 2>` clause (never emit dangling `<Picture 2>`).
- When `hasVideo == false` (audio + character still only), omit `<Video 1>` clause and say `Match the facial expression and lip movement to the voice and emotional delivery in <Audio 1>`.
- Paired mode omits standalone `<Audio 1>` reference in sentence 2 and refers to `the voice track paired with <Video 1>` (`<Audio 1>` soundtrack tag included in legend via existing `map_mentions_to_h3_refs` / legend builder — pure prompt builder unit-tested for each combination).
- `{CameraPhrase}` comes from one camera phrase only (default `steady medium close-up at eye level, subtle natural handheld breathing, no cuts` or shot's camera fields) so `lintMotionPrompt` does not flag multiple camera move families or static contradiction.
- `mention_map_json` (`[{token, kind, index}]`, 0-based per kind) built to match the exact attached slot order (e.g. character image index `0`, video index `0`, dialogue audio index `0`) using `@` chips or explicit tags — test confirms final `compiled_prompt` contains `<Picture 1>` / `<Video 1>` / `<Audio 1>` with zero unmapped `@` leftovers.

### Voice track mode on final render
- **Original recorded/uploaded voice (default):** post-render local ffmpeg remux replaces H3's generated audio with `original_audio_path` audio (`-c:v copy -c:a aac -b:a 192k -ar 48000 -t <rendered_video_sec>`) → exact voice recording preserved on an untouched video stream (zero video re-encode, zero GPU re-render; AAC 192 kbps audio encode works identically for WAV, MP3, and AAC sources).
- **H3 native voice:** keep H3's own rendered audio track (useful A/B comparison of model voice synthesis vs original voice).

---

## 4. Studio UI layout & overlay instructions (unified light theme)

Overlay id: **`#flk-perf-studio-overlay`** (`position: fixed; inset: 0; z-index: 1310; background: rgba(20,24,30,0.28)`; inner panel `#f6f5f1` full-size dialog ~`min(1480px, 97vw)` × `94vh`, rounded `16px`, light theme).

### Layout wireframe
```text
┌──────────────────────────────────────────────────────────────────────────────┐
│ Acting Studio — Record your performance            [Why <15s?] [? Shortcuts] [×]│
│ STEP 1 Setup & refs ── STEP 2 Script & <15s segments ── STEP 3 Record/Retake ──│
│ ── STEP 4 Trim & choose take ── STEP 5 Stage for H3 ref2va                     │
├──────────────────┬──────────────────────────────────────┬──────────────────────┤
│ SEGMENTS LIST    │ CAMERA MONITOR / UPLOAD PREVIEW       │ TELEPROMPTER & ACTING │
│ [+ Add segment]  │ [Live video preview (muted preview)] │ Script line (editable│
│ [Auto-split]     │   [SVG overlay guides — DOM layer]   │ textarea, not rec'd) │
│ [Upload MP3]     │   Countdown 3…2…1 / REC ● 07.4s/14s  │ Speaker / Character  │
│                  │   [Grid] [Oval] [Lens dot] [Safe]    │ dropdown             │
│ S1 ✓ Take 2      │ Mic meter ▮▮▮▮▮░  [Headphones only]   │ Acting direction     │
│ S2 ● Rec 07.2s   │ [Record] [Stop] [Retake] [Pause?]    │ presets + text       │
│ S3 Pending       │ Review: Take 1 (3) Take 2 ★ Take 3   │                      │
│ S4 Needs trim ⚠  │ Trim In [====|------|====] Out       │ Identity refs summary│
│ Filter: All/Kept │ [I] [O] [Play kept] [Snapshot face]  │ (<Picture 1> thumb)  │
├──────────────────┴──────────────────────────────────────┴──────────────────────┤
│ SEGMENT TIMELINE (<15s each)  Total scene dialogue: 41.6s · 5 segments (<14.4s)│
│ 0s   4s   8s  12s | (next clip starts new bar or wraps as new row lanes)      │
│ [S1 0–7.4s ✓] [S2 7.4–16.1s ●] [S3 16.1–24.8s] [S4 24.8–33.1s] [S5 33.1–41.6s]│
│ Selected S2: [In |◂ waveform ▸| Out] dur 8.7s → output 8.71s (209f <15s ✓)     │
├──────────────────────────────────────────────────────────────────────────────┤
│ Instruction bar: "Keep eyes near the lens dot; leave 0.3s natural pause at end.│
│ Output snaps to 209 frames (8.71s) on H3's 17n+5 grid — always under 15s."     │
│ [Save session] [Stage selected segment ▾] [Stage ALL kept segments (5) ▸]     │
└──────────────────────────────────────────────────────────────────────────────┘
```

### Overlay instructions (all three levels required)

**A. Step-instruction header & instruction bar**
- 5-step progress strip (`Setup & refs`, `Script & segments`, `Record / Retake`, `Trim & choose take`, `Stage H3 ref2va`) — click a completed/current step to jump; active step shows a one-line plain instruction banner.
- Bottom **contextual instruction bar** updates live with state (examples):
  - Setup: `"Choose camera and microphone. Sit facing a light source — window light on your face, not behind you. Keep your face about 40–50% of frame height."`
  - Recording: `"Speak naturally with your acting intention. This clip will auto-stop at 14.0s (under H3's 15s limit). Leave a short breath after the last word."`
  - Review/trim: `"Trim out dead air before your first word so lip-sync starts on frame 1. Drag the waveform handles or press I / O at the playhead."`
  - MP3 mode: `"Upload an MP3 line or dialogue track. Anything longer than 14s is split on the timeline into segments, each strictly under 15s."`
  - Stage: `"Staged on h3-pod-ref-video: <Picture 1> identity · <Video 1> your face/motion · <Audio 1> your voice timing. First run on a fresh pod downloads ~22.9 GB extra ref2va weights onto the volume."`
- **`Why <15s?` modal/accordion** (stacked overlay z-index `1330`): explains H3 ref2va ref video `2–15s`, audio refs `≤15s`, trained frame range `124–362` at 24 fps, why we cap at `345` frames (`14.375s`) to guarantee `<15s`, and how long MP3s/scenes become multiple segments assembled on Timeline.

**B. Camera preview overlay guides** (pure DOM `<div>` / `<svg>` layered above `<video>`; `<video>` records raw `MediaStream` — **overlays are never burned into the reference video**):
- `Face oval` (default on): centered oval guide + eye-line dashed line + small label `"Keep face here · eyes on line"`.
- `Grid` (rule of thirds lines), `Center lens dot` (small bright ring on lens axis so actor looks into camera rather than at teleprompter), `Safe frame` border (90% action-safe / 10% margin).
- `Clean preview` toggle hides all framing graphics except REC/timer bar during recording (or hides all overlays on preview while still recording).
- Teleprompter strip sits at the **top edge directly below the webcam lens** (never over mouth/chin region — mouth at ~55–65% height stays unobstructed by overlay instructions).

**C. Shortcuts & instruction popover (`?` button)**
- `R` Record / Stop toggle (when focus is NOT inside input/textarea/contenteditable), `T` Retake current segment, `Space` Play/pause preview (not recording), `I` / `O` set trim in/out at preview currentTime, `←` / `→` Previous/next segment, `1–5` toggle overlay guide presets (when not typing), `Esc` Close popover first, else close studio (confirm if unsaved take currently recording → stop & discard confirm modal).
- All modal keys handled on overlay root with `e.stopPropagation()` and guarded by `#flk-perf-studio-overlay` checks in `views_canvas.js` (`onGlobalKeyDown` and `onGlobalPaste`) and `app.js` global key handlers so `R` typed in dialogue text never starts recording and `Ctrl+Z` never triggers project undo.

### Segment Timeline (two distinct timelines — both included)

1. **Scene Segment Timeline** (bottom, always visible):
   - Shows all segments of current scene/capture session laid out sequentially with cumulative timeline positions `start_s → end_s` (`duration_ms` = trimmed audio/video duration or estimated ms before recorded), colored pastel blocks (Video Editor pastel clip palette — blue/purple/mint/amber per speaker or alternating), clip label `S1 · line preview · 7.4s`, and badge:
     - Grey `Estimated` (planned from text before recording),
     - Green `✓ Recorded` (`duration_ms < 15_000`),
     - Amber `Needs trim` (trim window >14.0s — draggable segment right-edge handle clamps/splits to ≤14.0s or offers `Split at playhead`),
     - Red `! Over 15s` (blocks Run with inline fix button `Auto-fix by splitting` or `Trim`).
   - Second-axis note: because each **clip** is `<15s` while a whole scene is longer than 15s, timeline scale (`px per second`) zooms (`25% / 50% / 100%` + `Fit scene` button) and shows cumulative scene positions (`0.0s … 41.6s`) so total scene timing and MP3 sync alignment are visible across all segments. Optional **group/wrap into shot rows** toggle (one timeline lane per target shot if segments map to separate shots; default single continuous dialogue track shows full scene audio assembly timing).
   - Segment interactions:
     - Click selects segment (loads its teleprompter text, acting notes, best take into monitor).
     - Drag block left/right to reorder segments (updates `order` & renumbers `S1, S2, …`).
     - `Split at marker` button/split marker line on selected block (only enabled when both halves would be ≥0.5s and ≤14.0s; otherwise tooltip explains).
     - `Merge with next` button — **disabled with tooltip** unless combined duration ≤ `12,000ms` auto target (and hard cap `≤14,000ms`) so merge can never create an over-15s segment.
     - `← / →` move segment order buttons accessible without drag.
     - Per-segment `Max take` cap indicator line on cumulative scale marking `<14.375s` max video budget.
     - Long MP3 mode: timeline displays the uploaded MP3's full waveform across total duration with segment slice boundaries drawn on it; dragging a boundary re-slices adjacent segments only if both stay within `[0.5s, 14.0s]`; snapping to local silence minima button (`Snap to pauses`) finds local RMS energy minima near proposed split points (±0.6s window, computed in browser via `decodeAudioData` channel data — pure JS, no external libs).

2. **Selected Take Trim Timeline** (inside bottom review strip / expanded waveform panel):
   - Waveform rendered from decoded PCM peaks (for live recording compute from recorded audio blob via `AudioContext.decodeAudioData` — works for WebM Opus in Chromium/Firefox; fallback to server peaks endpoint if decode fails).
   - Coral In/Out handles with darkened discarded regions, draggable playhead line (red when snapped within 40ms to In/Out — same interaction idiom as `video_trim.js`), duration readout `Kept 8.40s · H3 output 8.71s (209 frames, <15s ✓)`.
   - `Loop preview kept range` toggle, `0.25s` / `1 frame` nudge buttons, `Reset trim` button, and live numeric `In (ms)` / `Out (ms)` inputs for exactness.
   - Max span enforcement: dragging In/Out so span >14.0s clamps handle at 14.0s max with toast `"Maximum segment length is 14.0s — split longer lines into a new segment"`.

### Per-segment state machine, Record & Retake

States stored per segment (`status`): `pending` → `ready` → `countdown` → `recording` → `review` → `importing` → `recorded` (or `error` with retry).

- **Permissions & devices:**
  - Request devices only on explicit `Enable camera & microphone` click (never auto-prompt on page load without user gesture — browsers block `AudioContext` and surprise permission prompts on load). Entry from `+` menu opens studio shell with clear instruction card + `Enable camera & mic` button; default devices auto-started after click via `getUserMedia`.
  - Device dropdowns populated after grant; changing device mid-session stops current stream tracks cleanly and re-opens new `MediaStream` (never leaks indicator light).
  - `audio` constraints: `{ echoCancellation: true, noiseSuppression: true, autoGainControl: false }` (AGC off preserves natural loudness dynamics for acting — explain tooltip; toggle `Auto gain` checkbox if room is very loud/quiet). `video` constraints: chosen width/height ideal, `frameRate: { ideal: 24, max: 30 }`, facingMode `user`. Mirror preview (`transform: scaleX(-1)`) on by default (actors prefer mirror) — recording stream itself is **unmirrored** unless user enables `Mirror recorded video` toggle (note: H3 `<Video>` performance ref mirroring is fine, default unmirrored honest preview option toggle).
- **Recording mechanics:**
  - Mime pick helper `pickRecorderMime()` tries in order:
    1. `video/mp4;codecs=avc1.42E01E,mp4a.40.2` (if `MediaRecorder.isTypeSupported`)
    2. `video/webm;codecs=vp9,opus`
    3. `video/webm;codecs=vp8,opus`
    4. `video/webm`
    For audio-only recording (`audio/webm;codecs=opus`, fallback `audio/webm`, `audio/mp4`).
  - `MediaRecorder(stream, { mimeType, videoBitsPerSecond: 4_000_000, audioBitsPerSecond: 192_000 })` (omit bitrate fields unsupported by chosen mime — wrap construction try/catch fallback `new MediaRecorder(stream)`).
  - `start(250)` timeslice every 250ms so chunks arrive incrementally and crash/tab-close loses minimal data; track wall start/stop via `performance.now()` and accumulate paused duration separately if Pause supported (`recorder.pause()` / `recorder.resume()` exposed as optional `Pause / Resume` button; timer shows active recording seconds excluding paused time; if paused >5s show amber `"Paused — resume or stop"` note). Auto-stop at **14,000ms** active time → calls `recorder.stop()`.
  - Preview `<video>` is `muted` during live monitoring so speaker sound never feeds back into mic; recorded blob has audio track (verified after stop by probing track or server `ffprobe` — if live video take came back with **no audio stream**, warn user in review banner `"No microphone audio was captured in this take — check mic selection or upload MP3"`, while still allowing video-only motion take with separate MP3!).
  - Stop all `MediaStreamTrack`s on modal close (`track.stop()`), release `AudioContext` and close mic meter — indicator light goes off. Verify no lingering `<video>` camera play on close.
- **Retake & take history (never lose a good take):**
  - Each segment keeps `takes: PerfTake[]` (local UI records, each `{ localId, serverTakeId, assetPath, audioAssetPath, silentRefPath, thumbPath, durationMs, inMs, outMs, label, createdAt, status, importedTakeIds: [] }`).
  - Clicking **Retake** (`T` or button): closes review player back to live preview for same segment and records a **new take entry** on Stop — **previous takes are kept in that segment's take strip** (`Take 1`, `Take 2`, `Take 3`) so retaking never destroys a good earlier take!
  - Take strip under monitor: chips with label + duration + `★` selected indicator + tiny delete `×` (delete removes selection/segment link and offers `Also remove from canvas` confirm — never deletes a take row used by another shot via `select`/`detach` rules; default detach from segment only).
  - Selecting a take chip makes it the segment's active take; `Keep & next segment` (`→` button) commits current selection and advances to next `pending` segment (opening camera ready state + countdown if enabled).
  - Server imports each kept/recorded take once on Stop (or on explicit `Import take` button? Prefer **auto-import after Stop in background** with optimistic local playback URL (`URL.createObjectURL(blob)`) so review is instant at 0ms and server transcode runs behind the scenes; `Retake` can be clicked immediately while previous take imports in background — segment shows `Importing Take 2…` pill and updates `serverTakeId` when job completes). Auto-import on Stop makes take cards appear on canvas right away and survives browser refresh (session reloads server take IDs). Local unsaved blobs discarded after server import success to free memory; before server import finishes and user closes tab, `beforeunload` warning only while `importing` jobs active.
- **Session persistence:**
  - Stored in `settings_kv` key `perf_session_<projectId>_<sceneIdOrGlobal>` (JSON, no schema migration): segments array (`id, order, label, dialogue, speaker, characterId, durationMs, trimInMs, trimOutMs, status, selectedTakeLocalId, takes: [{takeId, audioAssetId, silentAssetPath, assetPath, durationMs, ...}]`), source mode, voice mode, overlay guide prefs. Saved debounced on segment changes (rid 584) and loaded on open (rid 583).
  - On load, re-hydrate take thumbnails from server `assetPath` (never blob URLs persisted to KV).

---

## 5. Canvas & panel entry points (no `Video ›` order changes)

All entry points open `openPerformanceStudio(opts)`:

1. **Canvas `+` menu** (`views_canvas.js` `+` menu builder around `:3439` right next to `Generate Emotion`):
   - `{ label: 'Webcam performance…', icon: 'video', subtitle: 'Record acting or dialogue (<15s segments) → H3 ref2va', action: () => openPerformanceStudioFromCanvas({}) }`
   - Check for any test pinning exact `+` menu item count/order; update only if pinned (root AGENTS pins `Video ›` 7 items, not `+` menu — verify with grep at implementation).
2. **Blank-canvas right-click context menu:** add `Webcam performance capture…` right after `Generate Video` or next to `New 3D Stage scene` (uses scene context default `S.activeSceneId` and clicked world position `{x, y}` for placement of produced cards).
3. **Root context menu on image / shot cards** (outside `Video ›` submenu):
   - On `shot_card`: `Record acting for this shot…` (submenu-free direct item in root context menu) — opens studio prefilled with `shot_id`: pulls shot `Dialogue`, shot `length` target, cast characters (`shot_cast` / mention match), location plate, and target scene canvas. On save/stage links generated takes to that shot via existing `shot_id` and `POST /shots/{id}/select-take` on explicit `Use` (or leaves unselected per `auto_select_new_takes` pref).
   - On `image` card: `Act over this reference with webcam…` — pre-selects this image's character ref or attaches it as scene/reference `Image` ref (`scene` role if environment plate, `character` role if character ref — let user adjust role in staging summary).
4. **Omni video panel (`#cv-vidpanel`) link row:** next to `Pod Studio…` and `Import ComfyUI workflow…` add button link `Record webcam performance…` — opens studio and returns staged refs/prompt/duration into the currently open video panel node if one was the invoker (`targetNodeId` passed — updates existing staged video gen in place rather than spawning a duplicate card). Also passes current shot link if `shot_id` set.

---

## 6. Staging to H3 ref2va (`#cv-vidpanel` and Batch)

Two actions at bottom-right of studio:

### A. `Stage selected segment` (single — opens `#cv-vidpanel` for review before spending GPU)
- Ensures segment's selected take import job is `done` and segment trimmed duration `≤ 14,000 ms` (if un-imported local edits `inMs/outMs` differ from imported take's window, re-import trim slice first or trim server MP4 — keep rule simple: trim changes trigger a fresh `performance_import` slice job for that segment's trimmed window so imported asset always matches review; show inline `Trim updated — re-cutting` progress ≤2s).
- Creates or reuses a staged video placeholder (`POST /generations/placeholder` with `kind: 'video'`, `model: 'h3-pod-ref-video'`, `provider: 'runpod_pod'`, `scene_id`, `canvas_id`, `shot_id` when linked, prompt pre-filled, duration & params including `ref_target_length`, `voice_mode`, `original_audio_path`), places canvas nodes/refs and opens `openVideoPanelForNode(placeholderNodeId, { initialRefs, mode: 'omni', ... })` (extend `openVideoPanelForNode` opts or wire initial refs via placeholder `refs` array + `start`/`refs` JSON body accepted by existing placeholder body — verify exact `PlaceholderBody` fields at implementation and pass refs through backend `PlaceholderBody.refs` which already exists on `StageItemIn`/placeholder path, plus `mention_map_json` and `ref_target_length` fields).
- Omni tab selected (`Frame to Video` disabled with existing reason `Frame to Video takes images only…` once video ref attached).
- Panel displays:
  - `Image` slots: `<Picture>` character face (role `character`) + optional scene plate (`scene`).
  - `Video` slot: silent ref MP4 (`vid_has_audio` false) or audio-bearing MP4 in paired mode (`X of 3` counter).
  - `Audio` slot: dialogue voice/MP3 slice in separate mode (`X of 3` counter, duration label `<14.4s`).
  - Prompt textarea pre-filled with `<Picture>`/`<Video>`/`<Audio>` tags; `@` mentions match.
  - Duration pill label override/additional hint line: `"Matched to ref: 209 frames (8.71s out) — auto-sized to keep your 8.40s segment under 15s"` (existing `Duration` pill options remain for manual override if user switches mode; when `ref_target_length` set by studio show small `Auto <15s` badge next to Duration and allow clearing it to revert to manual `duration_s`).
  - Voice mode selector pill in panel (custom small row only when `params_json.voice_mode` present — `Original recorded audio` vs `H3 native voice`) so user can switch after re-opening panel.
  - Run button runs through existing `ensureVideoTermsForModel('h3-pod-ref-video')`, approvals policy (`openDirectorReview` when `approval_id`), hourly pod cost label, and Run gating.

### B. `Stage ALL kept segments` (batch — one approval batch, not N modals)
- Filters segments that have a chosen take (or assigned uploaded MP3 slice) and pass `<14.0s` duration validation; shows pre-flight list modal (stack-safe `openOverlay` z-index `1330`, light theme) listing each segment: label, dialogue snippet, duration `ms`, computed `target_length` frames & out seconds, character ref thumbnail, missing-warning rows with `Fix` buttons that select segment and close preflight to its slot.
- Submits **one `POST /api/v1/generations/stage`** batch (`items: [...StageItemIn]`, `kind: "video"`, `model: "h3-pod-ref-video"`, each item `refs: [...]` with explicit `role` values that `ref2va` slot resolver maps to image/video/audio lists in deterministic order — **verify slot resolution order carefully**):
  - **Slot ordering rule (critical):** `img_disks` and `vid_disks`/`aud_disks` must have deterministic indices matching prompt `<Picture N>`/`<Video N>`/`<Audio N>`. Do not rely on unordered `p.refs` if `resolve_video_media_refs` sorts by role priority — **verify `pcv_build_video_job_graph` ref2va branch (`gen_runpod_pod.blood:3300-3366`) and `resolve_video_media_refs` ordering** and explicitly enforce a dedicated ordered list when `params_json.perf_preset == "acting"`:
    - Preferred clean implementation: add explicit typed slot arrays on `StageItemIn` used directly by ref2va builder when non-empty: `perf_img_paths: Vec<str> = []`, `perf_vid_paths: Vec<str> = []`, `perf_aud_paths: Vec<str> = []` (or ordered `refs` with roles `perf_picture`/`perf_video`/`perf_audio` read first in `p.refs` array order before general fallbacks). Keeping ordered explicit arrays or role-tagged slots means batch staging and single-panel staging produce **identical ref order** to prompt tags — unit-tested by inspecting generated graph's `LoadImage`/`LoadVideo`/`LoadAudio` filenames vs `manifest` order and prompt tags!
  - Show `model_switch_notice` or approval screen via existing `renderApprovalDecisionUI` / `openDirectorReview` (`sb_stage.js` pattern) so user reviews total hourly GPU estimate and clicks Approve.
- After takes succeed:
  - Generated take appears on scene canvas near source performance card / shot card with `lineage` wires and metadata badge (`Acting ref2va · S2 · voice: original`).
  - If segment linked to `shot_id`, select generated take into shot's video slot only when user clicks `Use for shot` in studio take results (or respects `Director Preferences → Auto-select newly finished takes into shot`, default false) — never auto-overwrite a locked `lock_video` slot (`apply_shot_slot_selection_sql` already protects locks).
  - Studio segment card updates status `Generated ✓` with `Compare` button opening synced side-by-side of **webcam performance + final voice** vs **H3 ref2va result** (`openCompareVideosModal` or 2-up synced player).

---

## 7. Backend specification

### 7.1 New module & routes (`server/performance_api.blood`)

- `namespace server`. Pure math/planner/prompt functions have **no** service `needs` so they are unit-testable without DB/HTTP; DB handlers declare minimal `needs` rows and `fails { ApiError }`. `priv fn`/`priv struct` for internal helpers (`priv` package-visible in `namespace server`); `pub` only on route entry and test-crossed structs actually used by non-test route code (`unwired_export` lint clean).
- No SQLite schema migration: all session/import-extra state lives in existing `settings_kv` (keys `perf_session_<projectId>_<sceneId>` and `perf_job_assets_<mediaJobId>` mapping job → produced take/audio/silent-ref paths and segment IDs) and new columns nowhere (`TakeRow` stays exact 18 columns; `takes.meta_json` via side query for extra metadata if needed).

**Routes (exact free rids & bands verified against `server/api.blood` max rid = 580 and `server/api_ext.blood` bands):**
- Currently `api_ext.blood` dispatches `570 <= rid < 590` to `dispatch_director_ext`, and `director_api.blood` only handles `570..=580` (`581–589` currently 404).
- Plan:
  - In `api_ext.blood`, split band cleanly:
    - `if rid >= 570 && rid < 581 { return dispatch_director_ext(rid, mut req) ... }`
    - `if rid >= 581 && rid < 590 { return dispatch_performance_ext(rid, mut req) ... }`
  - Register in `server/api.blood` `StudioApp.Root.routes`:
    - rid **581**: `b.add(.Post, "/api/v1/performance/plan-segments", 581)?` — body `PerfPlanIn`:
      - `mode: str = "text"` (`"text"` or `"audio"`), `text: str = ""` (script lines / pasted dialogue), `line_items: Vec<PerfLineIn>` (optional `[{line_id, speaker, text, est_ms}]` — if omitted derive speech estimate using existing continuity speech-ms estimator helper if package-visible, else documented words-per-minute + punctuation pause estimator clearly labeled estimate before recording), `max_target_ms: i64 = 12000` (clamped `6000..13000`), `hard_cap_ms: i64 = 14000` (fixed server cap 14,000ms), `total_audio_ms: i64 = 0` (for `"audio"` MP3 pre-split without in-browser waveform — fallback duration-proportional split when browser energy minima unavailable), `silence_hints_ms: Vec<i64>` (optional browser-detected pause timestamps to snap boundaries onto).
      - Returns `{segments: [{segment_id, order, label, text, speaker, target_ms, planned_in_ms, planned_out_ms, target_length}]}` — pure `plan_text_segments` and `plan_audio_segments` functions; every `planned_out_ms - planned_in_ms` ≤ `hard_cap_ms` (`14,000`), and `target_length = perf_target_length_for_ms(dur_ms) ∈ [124, 345]`.
    - rid **582**: `POST /api/v1/performance/import` — body `PerfImportIn`:
      - `project_id`, `scene_id`, `canvas_id` (optional — resolve scene default canvas via existing helpers when empty), `segment_id`, `label`, `media_kind` (`"video"` for webcam audio+video / `"audio"` for voice-only mic recording or uploaded MP3/WAV file), `data_b64` (empty when importing an already-uploaded `audio_asset_id`), `audio_asset_id: str = ""` (for slicing an already-stored MP3 asset without re-uploading base64), `in_ms: i64 = 0`, `out_ms: i64 = 0` (`<= 14_000` span), `client_duration_ms: i64 = 0`, `dialogue_text: str = ""`, `character_id: str = ""`, `shot_id: str = ""`, `near_node_id: str = ""`, `x: f64 = 0`, `y: f64 = 0`, `save_face_ref: bool = false`, `make_silent_ref: bool = true`, `slices: Vec<PerfSliceIn>` (optional batch slicing for a long uploaded MP3: `[{segment_id, label, in_ms, out_ms, text}]` — each `out_ms - in_ms` in `500..=14000`, non-overlapping when `in_ms` ordered check — validate in Rust/Blood before job start).
      - Validation: non-empty payload or `audio_asset_id`; container magic bytes (`0x1A45DFA3` EBML WebM or bytes `4..8` = `ftyp` MP4 — same check as `emotion_import_media_full`; for uploaded MP3 allow `ID3` tag `49 44 33` or MP3 frame sync `0xFF 0xE0` mask — MP3 files often start with `ID3` or `0xFFFB` so explicit MP3 header check required alongside extension!) — test with real generated MP3 with and without ID3 header.
      - Calls `start_performance_import_job(...)` → returns `MediaJobStartOut` (`{job_id, node_id, label, status: "queued"}`) immediately with pre-placed placeholder card on canvas (`Webcam take` / `Voice take` / `MP3 slices`), actual work runs on `advance_media_jobs()` tick worker (non-blocking HTTP).
    - rid **583**: `GET /api/v1/performance/session?project_id=...&scene_id=...` — reads KV `perf_session_<projectId>_<sceneId>` (returns `{found: bool, session: <parsed JSON or null>}` — use raw `std.json` value/cursor or response struct with `session_json: str` string field to avoid generic JSON value typing friction in Blood — **use `session_json: str` string field** containing raw JSON string, frontend `JSON.parse(res.session_json || "null")`; simple and type-safe in Blood).
    - rid **584**: `POST /api/v1/performance/session` — body `{project_id, scene_id, session_json}` — validates `session_json` is a JSON object/array via `std.json.format_pretty`/`Cursor` cheap check and size ≤ `512 KB` (session holds metadata only, never base64 media), stores in `settings_kv`, returns `{ok: true}`. Also delete/reset action via body `{reset: true}` or `action: "clear"` clears KV key.

### 7.2 `performance_import` media job (`server/video_media_ops.blood`)

- Add defaulted fields to `VmoJobParams` (`@derive(std.Json)` non-SQL params struct — verify no `sql.Row` derive; adding fields with defaults leaves existing serialized `params_json` and other job kinds 100% compatible):
  - `in_ms: i64 = 0`, `out_ms: i64 = 0`, `media_kind: str = "video"`, `silent_ref_path: str = ""`, `voice_wav_path: str = ""`, `slices_json: str = "[]"`, `segment_id: str = ""`, `shot_id: str = ""`, `character_id: str = ""`, `save_face_ref: bool = false`.
- `start_performance_import_job(...)`: validates & decodes base64 to `data/media/performance_src_<jobId>.<webm|mp4|mp3>` (or resolves existing `audio_asset_id` path via `local_path_from_url` — never trust `..` paths, resolve only through `reference_assets` row id), creates placeholder card via `vmo_placeholder_for_kind` for single-import (`"video"` or `"audio"` placeholder kind), enqueues `MediaJobRow { kind: "performance_import", ... }` and writes per-segment mapping KV `perf_job_assets_<jid>` initialized `{state: "queued", segments: []}` so session poller can track multi-slice completion atomically (studio also polls existing `/api/v1/media/jobs` rid 411 or `GET /api/v1/poll` — check what `startMediaJobsWatcher` polls: `/api/v1/media/jobs` returns job rows; read `out_asset_path` and metadata from KV via rid 581 status or small status inside `GET /performance/session`? Cleaner: rid 582 returns `job_id` and studio polls existing `/api/v1/media/jobs` for `status` and reads `params_json` paths — since `VmoJobParams` gains `voice_wav_path`/`silent_ref_path` after completion by updating `params_json`, frontend can `jdec`/JSON.parse `job.params_json` and read paths directly with zero extra status endpoint! Do that: on job completion write final `params_json` including produced paths, update placeholder `body`/`params_json` if card carries custom refs, and put `segment_id` in `params_json` so frontend maps each finished job straight to its segment).
- `vmo_run_performance_import(row, p)` in `advance_media_jobs` branch:
  1. Probe source duration & streams via `pcv_probe_streams`-style ffprobe helper (`probe_media_info` + audio stream presence — reuse `vmo` probe helper that returns audio presence; if probe helper lacks audio flag reuse `pcv_probe_streams` if package-visible `priv fn`).
  2. Determine effective window: `start_ms = max(0, in_ms)`, `end_ms = out_ms > start_ms ? min(out_ms, probed_dur_ms) : min(start_ms + 14_000, probed_dur_ms)`; require `500 <= end_ms - start_ms <= 14_000` (reject >14,000 with clear `performance_segment_over_limit` error — **never silently trim user segment beyond cap**; for untrimmed uploaded file >14s import path instructs planner slices first so job always receives valid ≤14s windows).
  3. Convert `-ss` seconds decimal string via `ms_to_secs_str` (existing Blood helper) and exact `-t` duration decimal `ms_to_secs_str(dur_ms)`:
     - **Video master MP4 (audio kept):** `ffmpeg -y -loglevel error -ss <start> -i <src> -t <dur> -map 0:v:0 -map 0:a? -vf "fps=24,scale='min(1280,iw)':-2" -r 24 -c:v libx264 -preset veryfast -crf 18 -pix_fmt yuv420p -c:a aac -b:a 192k -ar 48000 -movflags +faststart <out.mp4>` — output audio & video start from identical `-ss`/`-t` window; then probe `out.mp4` `has_audio`. If `sp.has_audio` was true on source but output lacks audio stream → fail with clear `performance_no_audio_track` message so user never gets a silent "voice" ref unnoticed (if `media_kind == "audio"` or `require_audio` true).
     - **Silent ref MP4 (for Separate mode):** `ffmpeg -y -loglevel error -i <out.mp4> -c:v copy -an -movflags +faststart <silent_ref.mp4>` (instant stream copy — same video stream bit-for-bit, zero re-encode, `has_audio = false`).
     - **Voice track:** for final mux & `<Audio>` conditioning, extract exact WAV from master MP4 (`-vn -ac 2 -ar 44100 -c:a pcm_s16le <voice.wav>` — 44.1 kHz matches `pcv_prep_audio_input` so conditioning WAV passes through without second resample, and WAV PCM `-c:a pcm_s16le` has no MP3 encoder-delay padding — **important:** MP3 encoding adds ~25–50ms encoder delay at start; for timing-critical voice conditioning and final mux prefer WAV/PCM or AAC-in-MP4 container with exact timestamps rather than MP3! Upload is MP3 from user (decode WAV once), our intermediate voice files are WAV — keep voice slices as WAV (`<slice>.wav`) to avoid MP3 priming delay drift, while `<Audio>` ref prep accepts WAV directly and converts cleanly. Also accept `-c:a copy` for AAC `.m4a`? WAV universally readable by `LoadAudio` and `-c:a pcm_s16le` deterministic — use WAV for internal voice slices, mention in plan why we avoid MP3 for internal slices to dodge MP3 encoder delay.)
     - **Audio-only take / MP3 slice:** extract exact `<slice>.wav` from source window (`-ss <start> -t <dur> -vn -ac 2 -ar 44100 -c:a pcm_s16le`) + optional AAC `.m4a` or MP3 only for browser preview convenience (browser `<audio>` plays WAV natively — WAV works directly in `<audio>` element, no MP3 needed!). Store `reference_assets` audio row (`kind: "audio"`) via existing audio asset insert helper used by `/audio/upload`, and place `audio_ref` canvas node linked with `lineage` edge from anchor/near node (or beside video node).
     - **Poster JPEG** via `extract_video_frame_jpg(out_mp4, thumb_jpg, "first", 0)` for video jobs; for audio-only jobs generate simple waveform/solid cover? Audio cards render own icon/waveform (`vmo_placeholder_for_kind` audio handling — check how existing audio nodes render, place native audio node with `ref_id` pointing to `reference_assets` id and path).
     - **Video take row:** reuse `vmo_finish_take_job` pattern (creates real `takes` row `kind: "video"`, `provider: "local"`, `model: "webcam_performance"`, `label` e.g. `<base> · S2 Take 1`, `duration_ms` from ffprobe-probed output, `shot_id` linked if `shot_id` non-empty — linked via `takes.shot_id` WITHOUT auto-selecting into `shots.*_take_id` so user's shot selection isn't hijacked by recording reference footage!). Important: **reference webcam takes must not replace a shot's chosen generated video take** — insert `takes` row with `in_use: 0` and `shot_id` set for grouping only (`shots.video_take_id` untouched), and mark node card clearly `"Performance ref"` in body/label (`role` / `body` metadata or `take_extras` — `takes.meta_json` `"perf_ref": true` side merge so UI can badge `Ref` without mixing with hero video take pointer). Verify `vmo_finish_take_job` doesn't call `select_take_for_shot` automatically — check and pass explicit `in_use: 0` if helper does (write small `vmo_finish_perf_take` or post-clear `in_use = 0` if needed — state exact check in implementation).
     - **Save face ref option:** if `save_face_ref && character_id != ""`, copy poster JPEG (or dedicated snapshot JPEG sent in separate optional `snapshot_b64` field on import body — snapshot is cleaner frontal frame picked by user before recording rather than frame 0 which might be a blink — support optional `snapshot_b64` field for exact chosen snapshot JPEG!) into project `character_sheets`/`characters/<char>` media path via `project_media` helper + `add_character_ref_full` (`kind: "face_closeup"`, fills `face_path` when empty or `set_primary_face: true` checkbox) — no manual path duplication.
     - Update `row` `media_jobs` row `status = "done"`, `out_asset_path`, `out_take_id`, `out_thumb_path` and final `params_json` with `{ silent_ref_path, voice_wav_path, master_mp4_path, duration_ms, probed_in_ms, probed_out_ms, slices_out: [...] }` via existing `vmo` finish helper (`vmo_finish_take_job` already finalizes job row for single mode — verify it also updates `params_json` or update `params_json` right after before job marked done so poller never sees `done` with missing paths!). For multi-slice MP3 job (`slices` non-empty) produce all slices first, then mark job `done` once with `params_json.slices_out` array populated and place one summary card per segment or all audio cards placed neatly in a `Perf · <label>` section on canvas.
  4. On error: mark `media_jobs` row `status = "error"` with sanitized message, set placeholder card failed overlay (`stage_place_node` / existing `vmo` fail helper marks failed status on placeholder node so user sees `Retry` or error banner and local source WebM preserved for retry — do not delete source `.webm`/`.mp3` on failure until retry succeeds or 24h cleanup).
- Use per-project media paths (`data/media/projects/<slug>_<idtail>/{uploads,takes,audio}/...`) via `project_media.blood` helpers (check helper names at implementation — `relocate_media_into_project` or folder resolver) so user files live in organized project folders served at `/media/projects/...`, consistent with `AGENTS.md` per-project folder rules. Never write new user files into ad-hoc root `data/media/`.

### 7.3 Ref2va submission & exact `<15s` target length (`gen_jobs.blood`, `image_ext_api.blood`, `gen_runpod_pod.blood`)

- Add defaulted fields (no changes to SQL structs; `StageItemIn` and `PanelRunBody` are JSON structs — adding defaulted fields is backward compatible with stored `params_json` and all named struct literals):
  - On `StageItemIn` and `PanelRunBody`:
    - `pub ref_target_length: i64 = 0` (0 = inherit existing behavior for non-performance generations)
    - `pub voice_mode: str = ""` (`""` = default/H3 native; `"original"` = post-render mux original voice)
    - `pub original_audio_path: str = ""` (local disk or `/media/...` URL resolved via `local_path_from_url` — validate resolved path exists and is inside allowed project/media storage via `local_path_from_url`, never arbitrary `/etc/...` paths!)
    - Explicit ordered perf slot paths (for guaranteed slot-tag alignment without relying on ref-role sort):
      - `pub perf_img_paths: Vec<str> = []` (each `/media/...` or local resolved asset path — resolve/validate via existing `local_path_from_url` + disk existence checks; cap `≤ 9`)
      - `pub perf_vid_paths: Vec<str> = []` (cap `≤ 3`)
      - `pub perf_aud_paths: Vec<str> = []` (cap `≤ 3`)
    - `pub perf_preset: str = ""` (`"acting"` when staged by Acting Studio — enables strict validation & ordered slots; empty preserves all current flows byte-identical).
- Forwarding:
  - `image_ext_api.blood` `run_video_panel_full` copies `ref_target_length`, `voice_mode`, `original_audio_path`, `perf_img_paths`, `perf_vid_paths`, `perf_aud_paths`, `perf_preset` from `b` (non-zero/non-empty) else `p0` into child `StageItemIn` — add to pure merge helper pattern (like `merge_panel_run_extras` used for image panel) and unit-test.
  - `PlaceholderBody` / `create_placeholder_full`: if `PlaceholderBody` lacks these fields, check whether `PanelRunBody` PATCH (`PATCH /generations/{id}` `PatchGenBody`) or `params_json` carries them — cleanest add matching defaulted fields to `PlaceholderBody` (grep struct in `gen_jobs.blood`) so initial placeholder creation stores them into `params_json` `StageItemIn` directly, and `openVideoPanelForNode` re-opening staged gear PATCHes them cleanly. Also expose `ref_target_length` in `PanelRunBody` PATCH path (`patch_staged_generation_full` if it serializes `StageItemIn` — check `PatchGenBody` fields and copy `ref_target_length`/`voice_mode`/`original_audio_path` there too so panel gear PATCH never drops them!).
- Strict validation when `perf_preset == "acting"` (in `stage_validate_model_for_kind` or `validate_video_item_rules_sql` + worker submit defense):
  - Model must be `h3-pod-ref-video` (`perf_preset_unsupported_model` 400 otherwise — preset is specific to H3 ref2va).
  - `ref_target_length` when `> 0` must satisfy `124 ≤ ref_target_length ≤ 345` and `ref_target_length % 17 == 5` — else `400 performance_target_length_invalid` (not silently clamped out of spec).
  - `perf_img_paths.len() ≤ 9`, `perf_vid_paths.len() ≤ 3`, `perf_aud_paths.len() ≤ 3` (use existing error codes `video_refs_too_many` or specific `performance_refs_too_many` — non-transient in `is_transient_gen_err`).
  - Every `perf_vid_paths` file must be `<15s` by `ffprobe` when resolved at stage/prep (if a master unsliced file sneaks in >15s reject `performance_ref_video_over_15s` 400 with clear message rather than silently chopping off the line).
  - Every `perf_aud_paths` / `original_audio_path` duration must be `<15s` when `perf_preset == "acting"` (`performance_audio_over_15s` 400 if `probed_dur_ms >= 15000`) — guarantees the "each video/audio <15s" rule server-side too, not just in UI.
  - In ref2va branch of `pcv_build_video_job_graph` when `perf_preset == "acting"`:
    - Use `perf_img_paths` / `perf_vid_paths` / `perf_aud_paths` (resolved to local disk paths via `local_path_from_url` and prepared via `pc_upload_gate_image_px`, `pcv_prep_video_input`, `pcv_prep_audio_input` in **exact array order**) instead of reordering them through generic ref-role sort. Labels for prompt legend use character/plate labels when available (`label` optional companion arrays or lookup from `p.refs` matching path — keep `perf_img_labels: Vec<str>` optional field for clean `<Picture 1> = <Character> face` legend text!). Adding `perf_img_labels: Vec<str> = []` keeps legend human-readable and exact.
    - Compute `length`: if `p.ref_target_length > 0` use `p.ref_target_length` (already validated `17n+5` in `124..=345`); else compute `perf_target_length_for_ms(req_ms)` (smallest `17n+5` ≥ probed segment duration, clamped `124..=345` — never `362`). This guarantees output duration `≤ 14.375s < 15s` AND `length` frames ≥ reference video frames (because `L(ms)` ceils ≥ source ms and ref prep cuts video to at most source `ms` — double-check `pcv_prep_video_input` rounding down `n_frames` ≤ source ms, while `L(ms)` rounds UP ≥ source ms → `length ≥ n_frames` always! Also `MiniMaxH3ReferenceToVideo` internal `while n % 17 != 5: n -= 1` won't reduce below `length` when `n_frames` already on grid ≤ `length`). Assert in unit test over sweep of `ms` values: `prepared_n_frames(ms) ≤ perf_target_length_for_ms(ms)` for all `ms ∈ [500, 14000]` — mathematically proves node never truncates ref video!
  - Audio post-mux in `pc_poll_pod_prompt` (before `finalize_gen_success`, after output video downloaded & probed):
    - When `p.voice_mode == "original"` (or `voice_mode == "original"` from stored `p` in `params_json`) and `original_audio_path` non-empty and resolves to existing local audio-bearing file:
      - Probe rendered video duration `render_ms` via existing ffprobe helper (`pcv_probe_streams` gives `dur_ms`).
      - Run local ffmpeg via existing `run_cmd_args` (never `command("ffmpeg")` double arg):
        `ffmpeg -y -loglevel error -i <rendered.mp4> -i <original_audio> -map 0:v:0 -map 1:a:0 -c:v copy -c:a aac -b:a 192k -ar 48000 -t <render_sec_str> -movflags +faststart <muxed.mp4>`
        Always use this exact flag set for every source type (`.wav` slice, MP3, AAC/MP4 master): video stream is copied untouched (`-c:v copy`, zero re-render) and audio is encoded to AAC 192 kbps at 48 kHz, which MP4 accepts from any input codec (WAV PCM cannot be stream-copied into MP4, whereas AAC always muxes cleanly). Never pass `-shortest`.
      - Verify muxed output exists, probes non-zero video stream and audio stream, duration within ~1 frame tolerance of rendered duration; move into project takes folder (`relocate_media_into_project` inside `finalize_gen_success` handles final `asset_path` when muxed file passed as final output), update `main_url` to muxed path and put `model_audio_url` (original H3 native output copied/kept on disk or path recorded in `meta_json.native_audio_video_path` before overwriting `main_url`) so user can compare both or switch back. Recording native path in `meta_json` + attaching source take metadata is honest and non-destructive (never overwrite original file in place without copy — write `<base>_voiced.mp4` new file, leave H3 native file untouched on disk).
      - If mux fails (`ffmpeg` nonzero or missing audio): keep H3 native `main_url`, finalize take successfully, and append warning into `meta_json.voice_mux_warning` + node label suffix `(H3 voice — mux failed)` or toast via existing take error/meta surface — **never fail a completed GPU render over a local audio mux hiccup**.

### 7.4 `pcv_prep_video_input` A/V duration fix
- In `gen_runpod_pod.blood:2140` `h3_trim` branch: compute `vid_dur_ms = n_frames * 1000 / 24` (exact duration of `n_frames` at 24 fps, e.g. `328` frames → `13666ms`); pass `-t` = `ms_to_secs_str(vid_dur_ms)` applied to output (after `-i` or output `-t` — keep current placement pattern but set exact `-t ${vid_dur_ms}s` not `cap_ms + 500`) so audio stream never runs ~0.5s past `-frames:v` video end. Check existing tests stubbing or asserting `pcv_prep_video_input` ffmpeg args (pure unit tests or none — grep `t_cap` tests; update if any pinned old `+500` behavior).

---

## 8. JS module design & files

### New files
1. **`server/web_static/js/performance_studio.js`** — main `openPerformanceStudio(opts)` controller, camera/mic lifecycle, MediaRecorder state machine, teleprompter, overlay guides DOM, take strip, session load/save (rids 583/584), staging into `#cv-vidpanel` and batch staging modal.
   - Exports pure/testable helpers (no DOM side effects on import — module must not touch `document`/`navigator` at top-level evaluation so Node ESM import tests work cleanly; check `vm.SourceTextModule` link + named imports).
2. **`server/web_static/js/performance_timeline.js`** — pure functions + timeline DOM render helpers separated for unit testing:
   - Pure exports:
     - `targetLengthForMs(ms)` — exact mirror of Blood `perf_target_length_for_ms` (`124..345`, `17n+5`, returns `{length, outMs, snappedUpMs}` or error flag for `>14000`).
     - `validateSegment(segment)` → `{ ok, errors: [...], warnings: [...] }` (`durationMs`/`out-in` bounds `[500, 14000]`, dialogue non-empty optional when silent performance allowed — allow empty dialogue with warning `"No spoken line — voice ref will be ambient/none"`, refs count caps `img ≤ 9, vid ≤ 3, aud ≤ 3`, imported take required before staging).
     - `splitLongAudioDuration(totalMs, targetMs)` → contiguous `[inMs, outMs]` slices each `∈ [500, 14000]` covering `[0, totalMs]` with no gaps/overlaps (adjust target split positions evenly so last slice never becomes a tiny `<0.5s` remainder: compute `n = ceil(totalMs / targetMs)`, if last remainder `< 800ms` redistribute splits evenly across `n` segments with `base = floor(totalMs/n)` — pure math, unit-tested across awkward durations like `28.9s`, `14.4s`, `14.01s`, `13.99s`, `120s`).
     - `applySilenceSnaps(baseSlices, silenceHintsMs, minMs, maxMs)` — snaps internal boundaries to nearby silence hints within ±600ms while keeping neighbor slice lengths within `[minMs, maxMs]` and monotonic non-crossing boundaries (`s_0 < s_1 < ...` with min separation ≥ minMs).
     - `snapInOutMs(durMs, trimInMs, trimOutMs)` — clamps trim handles inside `[0, durMs]` maintaining min `500ms` span and max `14,000ms` span.
     - `buildActingPrompt(opts)` — `{characterName, dialogue, hasScene, hasVideo, mode, cameraPhrase}` → exact prompt strings (no dangling `<Picture 2>`/`<Video 1>` tags).
     - `buildActingSlotPlan(opts)` — given segment take asset paths & refs returns ordered `{ refs, perf_img_paths, perf_vid_paths, perf_aud_paths, mention_map_json, ref_target_length }` with matching indices (pure, shared by single-stage and batch-stage so they cannot diverge!). Include `@` chips/mentions only if consistent — or put explicit `<Picture N>` tags in prompt body and leave `mention_map_json: "[]"` when prompt already uses explicit tags (check `map_mentions_to_h3_refs`: when `mention_map_json` empty and prompt already contains `<Picture 1>` tags, backend appends labeled `References:` legend — cleanest and avoids double tag mapping! Verify `map_mentions_to_h3_refs` leaves `<Picture 1>` text untouched and `h3_ref_prompt_legend_labeled` appends legend — yes! **Decision:** put explicit `<Picture 1>` / `<Video 1>` / `<Audio 1>` tags directly in prompt string via `buildActingPrompt` and pass `mention_map_json: "[]"` from performance staging, avoiding double conversion and letting user also type `@` manually if desired. Document this clearly — much simpler and immune to chip serialization bugs).
   - Timeline DOM renderer `renderSegmentTimeline(container, state, handlers)` — light theme, pastel clip blocks, ruler ticks (`0s`, `5s`, `10s`… adaptive zoom), In/Out trim handles on active block, MP3 waveform canvas background for uploaded MP3 slices, drag reorder (pointer events with threshold, keyboard arrow alternative), boundary drag handles with cap clamps and live instruction bar callback (`onInstruction(text)`).
   - Waveform peaks helper `computePeaks(arrayBuffer)` → normalized `number[]` buckets (~240 buckets) using `AudioContext.decodeAudioData` in browser and pure PCM peak parser fallback for test buffers (pure function on `Float32Array` exported for Node test).
3. **`server/web_static/styles_ext_performance.css`** — light-theme stylesheet loaded from `index.html` (add `<link rel="stylesheet" href="/styles_ext_performance.css" />` alongside existing ext CSS links — `index.html` is public only behind auth session; `styles_ext_performance.css` starts `/styles` so public static rule already allows it). Uses existing design tokens from `styles.css` (`:root` CSS vars where available with fallbacks), pastel timeline clips, coral `#e35d4f` / red REC accents, amber warning badges, crisp focus rings, responsive 2-column fallback below `1100px` and stack below `820px` (camera + controls on top, segments/timeline below, no horizontal page scroll at `1280×720` laptop screens — verify via Playwright bounding boxes).

### Edited existing files
- `server/web_static/index.html` — add stylesheet `<link>` for `/styles_ext_performance.css` (before `app.js`).
- `server/web_static/js/views_canvas.js`:
  - Import `openPerformanceStudio` from `./performance_studio.js` (static import or lazy `import()` — static import consistent with `emotion_card.js` import; verify module links cleanly).
  - `+` menu item `Webcam performance…` next to `Generate Emotion` (line ~3439).
  - Blank-canvas context menu item `Webcam performance capture…` (line ~2941 area).
  - `shot_card` root context menu item `Record acting for this shot…` and `image` card root context menu item `Act over this reference with webcam…` — **not** added inside `Video ›` submenu (keep exact 7 items in exact order untouched).
  - `onGlobalKeyDown` (~line 4387) and `onGlobalPaste` (~line 4546): add `if (document.getElementById('flk-perf-studio-overlay')) return;` immediately alongside `flk-stage3d-overlay` guard. Note `flk-stage3d-overlay` is body-appended id — our overlay root must carry `id="flk-perf-studio-overlay"` on outer fixed container so `getElementById` finds it reliably.
- `server/web_static/js/app.js` — guard project-level keyboard shortcuts (`Ctrl/Cmd+Z`, command palette `Ctrl+K`, tab shortcuts) when `#flk-perf-studio-overlay` is present (inspect `onKey` handler in `app.js` and add early return for non-auth overlay keys, letting our overlay handle its own shortcuts). Also verify `S.canvasData`/`isCanvasSurfaceTab` unaffected.
- `server/web_static/js/cv_video_panel.js`:
  - Add `Record webcam performance…` link button in panel header/link area next to `Pod Studio…` / `Import ComfyUI workflow…` (visible for `h3-pod-ref-video` or all pod video models — on click calls `openPerformanceStudio({ targetNodeId: currentNodeId, shotId, initialModel: 'h3-pod-ref-video', onApplied: ... })` and refreshes panel state from server after studio stages into node).
  - In `openVideoPanelForNode` / `mountVideoPanel`, read custom fields from `params` (`ref_target_length`, `voice_mode`, `original_audio_path`, `perf_preset`) into panel state `st` so re-opening staged panel doesn't wipe them on PATCH (`buildRunPanelBody` & `placeholderBodyFromState` include them when `st.perfPreset === 'acting'` or `st.refTargetLength > 0` — prevent PATCH from overwriting `params_json` with defaults that lose our custom fields!). **Critical integration detail:** inspect how video panel `patchNow` builds PATCH body — if it replaces whole `params_json` `StageItemIn` via server `patch_staged_generation_full` merging fields, ensure server merge preserves fields not sent by PATCH (patch only non-zero fields in `patch_staged_generation_full` just like `duration_s` check `if b.duration_s.is_some()` — add `Option<i64>`/`Option<str>` patch semantics for `ref_target_length`/`voice_mode`/`original_audio_path` on `PatchGenBody` or include existing values in panel PATCH body — do **both** safe: include loaded values in panel PATCH body AND only overwrite on server when field provided/non-empty, with explicit clear path when user turns off `Auto <15s` by setting `ref_target_length: 0` — handle explicit zero via `Option<i64>` `ref_target_length: Option<i64>` on `PatchGenBody` so `0` is distinguishable from omitted!). Specify this exact Option semantics so "Clear auto duration" works without random resets.
  - Duration hint label when `st.refTargetLength > 0`: show pill `"Auto <15s · ${st.refTargetLength} frames (${(st.refTargetLength/24).toFixed(2)}s)"` with small `×` clear button that sets `ref_target_length: 0` and reverts to normal `Duration` dropdown. H3 native duration dropdown may disable/override — keep `ref_target_length` displayed alongside and sent on Run; backend `ref_target_length > 0` takes precedence in ref2va branch.
  - Voice mode small select (`Original audio track` / `H3 native voice`) shown on `h3-pod-ref-video` when `original_audio_path` non-empty (`voice_mode` editable).

---

## 9. Detailed tests & verification plan

### 9.1 Pure & native Blood tests — `server/performance_tests.blood` (new file)
1. **`perf_target_length_for_ms` property sweep & exact values:**
   - Exact boundary cases (`0`/`500` → 124; `5166` → 124; `8400` → 209; `12000` → 294; `14000` → 345).
   - Sweep every `ms` from `0` to `14_000` (14k loop in test — trivial ms execution): assert `l >= 124 && l <= 345`, `l % 17 == 5`, `l * 1000 / 24 >= ms` (no truncation) and `prepared_ref_frames_floor(ms) <= l` where `prepared_ref_frames_floor(ms)` mirrors `pcv_prep_video_input` `n_frames` formula (`max(5, floor(min(ms,15000)*24/1000)` rounded down to `17n+5`) — proves ref video never longer than output `length` for every possible ms! Also assert `l <= 345` always (`l * 1000 < 15_000 * 24`).
2. **Text & MP3 segment planners:**
   - `plan_text_segments` splits multi-paragraph / multi-line dialogue on sentence/clause boundaries (`.` `?` `!` newline `,` `;` `—`), never exceeds `hard_cap_ms` (`14,000`), respects `max_target_ms` (`≤ 13,000` input clamp), preserves all non-whitespace words in exact original order (join tokens compare), assigns sequential `segment_id`/`order`, and handles long single breath sentence >`hard_cap_ms` by splitting on word boundaries into `≤14,000ms` chunks without dropping words.
   - `plan_audio_segments` on `total_ms` values `[13_900, 14_000, 14_001, 14_400, 28_900, 45_000, 120_000]` with target `12_000` → slices contiguous (`slice[i].out_ms == slice[i+1].in_ms`), cover `0..total_ms` exactly, each span `∈ [500, 14_000]` (use redistribution rule for `<500` remainder so no tiny tail slice — verify `14_001`ms case redistributes to 2 slices ~7s each rather than `14s + 1ms`!). Silence hint snapping keeps slices within caps and monotonic.
   - MP3 slice span validation rejects `<500ms` or `>14,000ms` or overlapping ranges with clean 400 error codes.
3. **Prompt & slot plan builders (Blood pure function):**
   - Separate mode: `perf_vid_paths` silent ref + `perf_aud_paths` voice WAV → `vid_has_audio` false simulation yields `<Picture 1>` (and `<Picture 2>` only when scene present), `<Video 1>` only when video attached, `<Audio 1>` for dialogue audio; no `<Audio 2>` emitted when only one audio; no `<Picture 2>` leak when no scene.
   - Paired mode: audio-bearing video, no standalone audio → legend marks `<Audio 1> = soundtrack of <Video 1>`; prompt refers to paired voice; no duplicate `<Audio>` tags.
   - Audio-only MP3 + character image mode (no video): prompt & manifest omit `<Video 1>` and only reference `<Picture 1>` + `<Audio 1>`.
4. **Import validation & worker E2E (real local ffmpeg, `$0` offline):**
   - Pure validator rejects non-EBML/non-`ftyp`/non-MP3 bytes (`not_a_media_container` 400), base64 > size limit, missing `project_id`, span `<500ms` or `>14,000ms`, MP3 `slices` overlap/gap exceeding caps.
   - Real generated media fixtures in test (`temp` dir or `data/tmp/perf_test_<id>` cleaned in `finally`/`try`):
     - Create 3.5s WebM with video + 440 Hz sine audio using `ffmpeg -y -f lavfi -i testsrc=size=640x360:rate=30 -f lavfi -i sine=frequency=440:duration=3.5 -c:v libvpx-vp9 -b:v 300k -c:a libopus ...` via `std.sys.argv_command` (`argv_command` per AGENTS rule) — `libvpx-vp9`/`libopus` availability check: use `libvpx` VP8 if VP9 absent, or transcode generated MP4 (`testsrc`+`sine` encoded directly to MP4 `libx264`+`aac` — always available since project depends on libx264/AAC!). Use MP4 input (`testsrc` 30fps + sine 440Hz → `.mp4`) for deterministic codec availability AND a WebM test if encoder exists; generator skips WebM container codec dependency by generating `.mp4` `ftyp` and separately testing WebM magic validation on tiny synthetic EBML header buffer. Test WebM MediaRecorder path in browser E2E (Chromium produces real WebM) — and server `advance_media_jobs` handles WebM with standard ffmpeg codecs built into machine's ffmpeg (verify `ffmpeg -encoders` or decode WebM produced by Chromium in E2E).
     - Run `start_performance_import_job` with `in_ms = 250`, `out_ms = 3_250` (3.0s window) on 3.5s source → run `advance_media_jobs()` in loop (max 40 iterations) → assert job `status == "done"`, master MP4 exists and `ffprobe` duration within ±80ms of 3.0s (allow one frame), silent ref MP4 has `has_audio == false` and same video duration, voice WAV exists and duration ≈ 3.0s, take row `in_use == 0` and `shot_id` linked when passed (shot's `video_take_id` pointer **unchanged** — test explicit assertion that existing selected shot video take wasn't overwritten by ref import!), canvas nodes exist.
     - MP3 slicing job with generated 26s MP3 (`libmp3lame` — verify encoder exists or use AAC `.m4a` / MP3 from ffmpeg; test `.mp3` if `libmp3lame` available else generate MP3 via ffmpeg `mp3` encoder — Linux ffmpeg standard builds include `libmp3lame` — check at implementation and fallback assert code) with 3 slices of e.g. `[0, 9000]`, `[9000, 18000]`, `[18000, 26000]` → assert all slice WAVs exist and each duration ≤ 14,000ms, ordered non-overlapping.
5. **Ref2va graph & stage integration (`http.Client.Stub` pattern from `runpod_pod_fix_tests.blood`):**
   - `StageItemIn` with `perf_preset: "acting"`, `ref_target_length: 209` stages on `h3-pod-ref-video`; build ref2va graph via `pcv_build_video_job_graph` (stub gate upload endpoints `/upload/image` and `/flk/input-upload` on `http.Client.Stub` matching A's test patterns) → assert graph JSON `MiniMaxH3ReferenceToVideo` node has `"length":209`, `ref_video_0` linked, `ref_video_audio_0` **absent** for silent ref (`vid_has_audio` false from stub ffprobe or pre-probed flag), `ref_audio_0` linked for voice WAV, and prompt legend maps `<Audio 1>` to standalone audio ref 1 (not video soundtrack!).
   - `ref_target_length` values `100`, `123`, `346`, `362` → rejected `400 performance_target_length_invalid` (362 specifically rejected so 15.08s never produced!).
   - `perf_preset` rejects non-`h3-pod-ref-video` model (`performance_model_invalid` or `perf_preset_unsupported_model`).
   - Server-side >15s ref MP3 / ref video guard rejects when probed duration `>= 15_000`ms.
   - Pure ffmpeg mux args builder helper (`perf_build_mux_args(rendered, orig_audio, dur_s, out_path) -> Vec<str>`) unit-tested to contain `-map 0:v:0`, `-map 1:a:0`, `-c:v copy`, `-c:a aac`, `-t <render_sec>` and never `-shortest` and never re-renders video; integration test running real ffmpeg mux on two generated MP4s asserts muxed duration ≈ rendered video duration and audio matches original source (`ffmpeg` `astats` or decode compare of first samples / frequency estimate — assert stream codec `aac` and audio duration >0 and `-c:v copy` leaves video stream bytes identical via comparing packet MD5 or frame count).
   - `patch_staged_generation_full` `Option<i64>` semantics: omitted leaves `ref_target_length`, explicit `0` clears it, explicit `209` sets it; `run_video_panel_full` forwards custom fields into child `StageItemIn`.

### 9.2 Python / JS pure checks
- JS pure functions in `performance_timeline.js` tested with `~/.local/node/bin/node --experimental-vm-modules` importing module directly (`performance_timeline.js` must have zero DOM/canvas dependencies at module top-level — pure JS math/string functions only so plain Node `import()` runs it directly!). Test mirror formula matches Blood `perf_target_length_for_ms` across sweep `0..14_000` (`assert l === expected`) — **cross-language parity test** (Node script compares JS output against expected formula for all 14k values, and Blood tests pin exact formula — no drift between preview estimate and actual GPU `length`!).
- Full `vm.SourceTextModule` ESM link check across all JS modules in `server/web_static/js/` (all imports/exports resolve — extends `/tmp/esm_link_check.mjs` pattern).

### 9.3 Live isolated-server browser E2E (real binary, auth enabled)
Run on isolated port (e.g. `8095`) with temp CWD (`server` symlink → repo `server`, fresh temp `data` dir, temp SQLite DB):
1. **Authenticate first** (`POST /api/v1/auth/login` with `TechLIT` / `Welcome2027` via Playwright UI modal or API context request to get HttpOnly cookie — auth gate is live on real binary).
2. Inject fake camera/mic **before app scripts load** (`page.addInitScript`):
   - Override `navigator.mediaDevices.getUserMedia` returning a combined synthetic `MediaStream`: canvas drawing animated moving bar/shape on `<canvas>` (offscreen, updated via `requestAnimationFrame` so video frames change over time) → `canvas.captureStream(24)` video track + `OscillatorNode`/`AudioBufferSource` (modulated envelope simulating speech bursts with pauses) connected to `new AudioContext().createMediaStreamDestination()` audio track.
   - Stub `enumerateDevices()` returning fake videoinput/audi input/audiooutput labels (`Studio Webcam (Fake)`, `USB Mic (Fake)`).
   - `MediaRecorder` itself stays **real browser MediaRecorder** so produced Blob is a real WebM/MP4 container with real video + audio streams → uploaded to real Blood server → real ffmpeg transcodes on server → real take/WAV/silent ref MP4 generated on disk. This tests the true end-to-end pipeline without physical hardware.
3. Flows verified:
   - Login → open Studio `/studio` → Scene Canvas tab active → open `+` menu → click `Webcam performance…` → `#flk-perf-studio-overlay` visible in light theme (check computed background color of panel is light e.g. `rgb(246, 245, 241)` or `rgb(255, 255, 255)` — assert light theme!).
   - Overlay instructions visible: step instruction header text, bottom contextual instruction bar, toggle `Face oval`, `Grid`, `Center lens dot`, `Safe frame` switches add/remove corresponding DOM overlay elements, and verify overlay elements are **siblings** of `<video>` (not inside canvas recording — MediaRecorder records raw stream). `?` shortcuts popover opens & closes with Escape without closing main studio. `Why <15s?` popover opens explaining 345 frames = 14.375s.
   - Device dropdowns show `Studio Webcam (Fake)` and `USB Mic (Fake)`; mic meter bars move with oscillator signal (assert meter level > 0).
   - Create long script dialogue >30s in teleprompter → click `Auto-split` → segment timeline creates N segments each `≤ 12,000ms` estimate (or ≤14s cap) with colored clips and `<15s` badges; total segment durations sum equals planned total; `Merge` disabled on pair whose sum >12s/14s.
   - Record segment S1 (let synthetic oscillator run ~2.5s → click Stop) → state moves to `review` with playback video having `srcObject`/blob URL, duration readout <14s, waveform rendered, `Take 1` chip appears → **Retake** (`T` or button) records ~2s second take → `Take 1` and `Take 2` chips BOTH visible, `Take 2` selected by default → select `Take 1` → Take 1 becomes active → adjust In/Out sliders or numeric ms fields to `in=200, out=2100` → verify instruction bar shows kept duration `1.90s` → output target frames `>= 124` and `<15s` badge green; background import job finishes on server (poll job done within 30s) → canvas has real video take card and audio card / placeholder resolved with MP4 `/media/projects/...` URL served 200 with session cookie and `401` without cookie (check media auth too!).
   - MP3 upload flow: generate a **24s MP3** file on disk via ffmpeg `sine` with varying tone/envelope bursts (pulsed sine with silence gaps every few seconds) → `page.setInputFiles` on MP3 `<input type="file" accept=".mp3,...">` → upload/import background job processes slices after auto-split → segment timeline shows 2–3 slices each ≤14s (verify none >14,000ms, first `in=0`, contiguous non-overlapping) → pick slice S2 → `Record webcam` **or** `Use without video ref` → stage preflight modal shows per-segment table with `<Audio 1>` voice source and `<Picture 1>` ref.
   - Single segment staging (`Stage selected segment`): creates staged video placeholder & opens `#cv-vidpanel` in **Omni Reference** tab (verify `Frame to Video` tab not active), prompt textarea contains `<Picture 1>` and `<Audio 1>` and `<Video 1>` (for video take) and no raw `@` leftover tag, panel model is `h3-pod-ref-video`, `ref_target_length` hint pill shows exact frames & seconds `<15s`, and **Run** attempt without RunPod key/pod terms fails with clean terms/key validation (assert no fake generation claimed; intercept network or check Run gate message). Also verify `ref_target_length` persisted through a panel PATCH (simulate gear change then re-open panel settings or inspect `/generations/{id}` `params_json` — assert `params_json` still has `ref_target_length: <n>` and `perf_preset: "acting"`!).
   - Global shortcut isolation: while modal open, focus dialogue textarea and press `r`, `R`, `t` (letter keys typed into textarea) → verify NO recording started and text contains typed letters; press `Ctrl+Z` after editing text → verify no project undo toast/server call fired (`window.__appActions` undo spy or count `/projects/*/undo` requests = 0).
   - Exit studio via close button → verify all media tracks `.readyState === 'ended'` (evaluate on stored test stream reference attached by `addInitScript` to `window.__fakeStream` so test can assert camera indicator released — real user benefit: webcam light turns off on close) and overlay removed from DOM.
   - Verify Canvas `Video ›` menu on a video card still has the exact original 7 items in exact order (regression guard).
4. View screenshots captured at hero/overlay states, timeline with MP3 slices, and preflight modal to check visual quality and text legibility/overlap.

### 9.4 Finish gates & safety rules (run by main agent only, never parallel with subagent edits)
- Use `export PATH="$HOME/.local/bin:$HOME/.blood/bin:$PATH"` and `BLOOD_JOBS=1 BLOOD_THREADS=2` (7.6 GB machine — avoid OOM).
- Run sequentially after all parallel file edits finish (if using parallel subagents, strict disjoint file ownership — never two agents on `views_canvas.js`, `gen_jobs.blood`, `gen_runpod_pod.blood`, or `video_media_ops.blood`; never run `blood` builds concurrently):
  1. `blood test` (final confirmation pass with `BLOOD_NO_VERDICT_CACHE=1` to execute all tests uncached).
  2. `blood check .`
  3. `blood lint .` → must exit `0` with `0` `warning lint` findings (and avoid `unused_needs`/`unwired_export` on new code).
  4. `blood build server.main -o bin/flicklong-server` → verify binary mtime newer than every `.blood` source.
- Update `AGENTS.md`:
  - New routes rids `581–584` and `api_ext.blood` band split (`570–580` director, `581–589` performance), new module `performance_api.blood`, `video_media_ops.blood` `performance_import` media job kind, `VmoJobParams` defaulted fields, `StageItemIn`/`PanelRunBody` new defaulted fields and `PatchGenBody` `Option<i64>` `ref_target_length`, `perf_preset` validation & `345`-frame hard max, new JS modules `performance_studio.js` / `performance_timeline.js` and light-theme overlay `#flk-perf-studio-overlay` global-key guards, Canvas `+`/context entry points (with `Video ›` 7-item order unchanged), pure-WAV internal voice slices avoiding MP3 priming delay, and no-ElevenLabs/TTS rule for this feature.
- Never restart user's port-8080 server; remind user to start/restart `./bin/flicklong-server` and hard-refresh browser. Never touch real `data/flicklong.db` during tests (all isolated DBs in `/tmp`).

### 9.5 Real-pod smoke checklist (user-consented live run after implementation — not run automatically)
Document in final summary & README section of feature:
1. Open Pod Studio → ensure shared volume exists and pod `ready` (or auto-create). Accept H3 video terms modal. Expect first-use lazy download of `ref2va` UNET (~20.97 GB) + `ref_turbo8` LoRA (~1.96 GB) if not yet on volume (~23 GB incremental, ~62.6 GB total with video core; 150 GB volume is enough).
2. Record 3 real webcam tests in quiet room with good front/side light:
   - **A. Neutral dialogue, ~6s** (default separate preset, Original voice mux, Preview resolution): compare webcam vs H3 result in synced player; check identity hold, blink/brow naturalness, mouth timing vs syllable onsets.
   - **B. Expressive reaction with laugh & pause, ~7s** (e.g. restrained smile → surprised laugh → pause): check whether micro-expressions hold or need prompt emphasis (`subtle, restrained facial acting — keep natural pauses`).
   - **C. Close-up head turn + whispered line, ~8s**: compare `ref_image_size: "match"` vs `"max"` on two seeds (`Preview` vs `Standard` resolution) and measure GPU seconds & ₹/$ cost from take metadata (`meta_json` + cost badges).
3. Verify muxed final take `duration_ms < 15000` via `ffprobe` and that audio track matches your exact recorded voice (compare waveform peaks or listening test with H3 native toggle). If paired `video_audio` mode gives visibly tighter lip-sync than separate silent-video + `<Audio>` WAV mode, switch the preset default based on measured result and record outcome in `AGENTS.md` — the A/B toggle is built in for exactly this empirical check.

---

## 10. Edge cases & failure handling checklist

- **Browser doesn't support `MediaRecorder` / insecure context:** `getUserMedia` requires secure context or `localhost`/`127.0.0.1` — Studio is served at `http://127.0.0.1:8080` (secure context in Chromium/Firefox). If user opens LAN IP `http://192.168.x.x:8080` over plain HTTP, browsers block webcam API — studio shows clear instruction banner: `"Camera needs localhost or HTTPS — open http://127.0.0.1:8080/studio on this machine"` (never fail with opaque `undefined` TypeError). Upload MP3 fallback remains usable over any HTTP origin (file upload does not need secure context).
- **Mic permission denied but camera allowed:** catch `NotAllowedError`/`NotFoundError` separately: offer **Camera without mic + Upload MP3 voice** fallback (video-only webcam capture still stages into `<Video 1>` motion ref with uploaded MP3 in `<Audio 1>`) — resilient UX.
- **Browser returns take with no audio track** (silent WebM audio track muted): review warning banner + button `Use with separate MP3` so user immediately assigns uploaded MP3 to `<Audio 1>` and our Separate mode uses silent video + audio ref cleanly.
- **Audio-only MP3 segments and `audio_ref` canvas nodes:** ensure placed audio cards carry correct node `kind` and `ref_id` (`reference_assets.id` vs `take_id` — inspect `cv_nodes.js` audio card rendering and `wire` resolution so attached `Audio` chips resolve to playable paths on reload — test persistence via page reload).
- **Long MP3 with speech right at 14.0s boundary:** hard cap is `14,000ms` input window and output frame length max `345` (`14.375s`) — always <15s with zero mid-word cut because split points target pauses/silence minima and user can drag boundary ± on timeline.
- **Multiple concurrent background imports:** studio keeps `pendingJobs` map by `job_id` and never blocks recording segment B while segment A is transcoding (imports run sequentially on worker tick, preview uses instant local blob URL until server URL ready). Show small non-blocking import status chip on each segment block (`Importing 60%` spinner pill).
- **Modal close while recording:** `Esc` or `×` while `status === 'recording'` opens small light confirm overlay (`Stop and keep take` / `Discard & close` / `Keep recording`) — never silently drop a take or leave camera recording in background after overlay removed. On any close path, stop `MediaRecorder` if active and `stream.getTracks().forEach(t => t.stop())` in `finally` cleanup.
- **Canvas placement collisions / tidy:** place imported media cards to the right of scene `Shots` section or selected anchor (`near_node_id`, offset grid `x = anchor.x + anchor.w + 80`, `y` stacked `+ 40` per segment, section card `Acting refs` when ≥2 cards placed — reuse `stage_place_node` / canvas batch so positions saved cleanly). Never place nodes inside `Shots` section overlapping `shot_card`s.
- **Global single-user safety:** all routes behind existing session auth; uploaded base64 size caps enforced before decoding large strings (raw string length guard before `b64_decode` like `emotion_import_media_full`); server-side ffmpeg commands always `argv_command` arrays (zero shell string concatenation → no path injection).

---

## 11. Summary of implementation milestones (execution order)

1. **M1 — Pure planners, math & contracts:** `server/performance_api.blood` structs + pure `perf_target_length_for_ms`, text/audio segment planners, prompt builder, pure validation + `server/performance_tests.blood` math/planner tests; `server/web_static/js/performance_timeline.js` pure functions + Node parity test. Gate: `blood test` passes new tests, Node parity passes.
2. **M2 — Media import jobs & ref2va graph/post-mux backend:** `video_media_ops.blood` `performance_import` worker (`slices`, trim window, silent ref, WAV voice, `in_use=0` take, face snapshot ref), rids `581–584` registered (`api.blood`, `api_ext.blood` band split, `performance_api.blood` handlers & session KV), `StageItemIn`/`PanelRunBody`/`PatchGenBody`/`PlaceholderBody` fields + `image_ext_api.blood` & `patch_staged_generation_full` forwarding + `pcv_build_video_job_graph` ordered perf refs & `ref_target_length` + `pc_poll_pod_prompt` original-voice mux + `pcv_prep_video_input` exact A/V cut. Native ffmpeg E2E tests pass with stubs for gate upload.
3. **M3 — Acting Studio UI & Canvas entry points:** `performance_studio.js`, `performance_timeline.js` timeline renderer, `styles_ext_performance.css`, `index.html` CSS link, Canvas `+` / blank-canvas / card context items (preserving `Video ›` 7 items), `#cv-vidpanel` link & `ref_target_length`/`voice_mode` persistence, global key/paste guards in `views_canvas.js` and `app.js`, light-theme check. ESM link check passes.
4. **M4 — Full verification & docs:** full `blood test` uncached (219+ existing all pass + new), `blood check .`, `blood lint .` (0 warnings), `blood build` clean binary, isolated real-server authenticated Playwright E2E with synthetic MediaStream & real MediaRecorder/ffmpeg + MP3 upload/slice/stage flows + screenshots reviewed visually, `AGENTS.md` updated. Real-pod smoke steps handed to user clearly.

---

## 12. Explicit non-goals for this feature

- **No ElevenLabs TTS, Seed Audio, voice cloning services, or TTS scratch voices** anywhere in Acting Studio — audio comes only from your microphone or your uploaded MP3/WAV file.
- **No MediaPipe / landmark-tracking fake claims** — framing overlays are geometric visual guides, clearly labeled as guides; we do not claim landmark-tracked blendshape capture. ref2va conditioning itself handles facial expression learning from reference VAE + audio latents.
- **No retraining LoRAs or fine-tuning** — uses existing built-in `h3-pod-ref-video` weights and `ref_turbo8` LoRA.
- **No changes to existing `Generate Emotion` clay-puppet feature** — both coexist in `+` menu with clear distinct labels and subtitles (`Generate Emotion` stays as-is; new `Webcam performance…` right below/beside it).
- **No silent >15s trimming** — segments exceeding 14.0s are blocked with explicit split/trim guidance; generated output length never exceeds 345 frames (`14.375s < 15s`).

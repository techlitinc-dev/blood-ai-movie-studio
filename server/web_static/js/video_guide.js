import { esc, toast } from './api.js';

const REF_DIR = '/video_ref';
const DOCS_BASE = 'https://flick.art/docs';

const TABS = [
  { id: 'frame', label: 'Frame to Video & H3' },
  { id: 'omni', label: 'Omni & Motion Ref' },
  { id: 'menu', label: 'Video menu & Extend' },
  { id: 'trim', label: 'Trim on canvas' },
  { id: 'performance', label: 'Performance & action' },
  { id: 'emotion', label: 'Emotion & sound' },
  { id: 'review', label: 'Review & inspector' },
];

function pill(kind, text) {
  return `<span class="vg-pill ${kind}">${esc(text)}</span>`;
}

function shot(file, caption, pageSlug, containMaxH = '') {
  const src = `${REF_DIR}/${file}`;
  const capStyle = containMaxH ? ` style="max-height:${containMaxH}"` : '';
  return `<figure class="vg-shot" style="margin-top:8px">
    <img src="${src}" alt="${esc(caption)}" loading="lazy" data-vg-zoom="${src}" data-vg-cap="${esc(caption)}"${capStyle} />
    <figcaption class="vg-shot-cap">
      <span>${esc(caption)} <em style="color:#8b8983">(Flick docs reference)</em></span>
      <a href="${DOCS_BASE}/${pageSlug}" target="_blank" rel="noopener noreferrer">Source ↗</a>
    </figcaption>
  </figure>`;
}

function copyBtn(targetId, label = 'Copy prompt') {
  return `<button type="button" class="btn ghost sm" data-vg-copy="${targetId}">${esc(label)}</button>`;
}

function pageFrame() {
  return `
    <h2 class="vg-sec-title">Frame to Video & MiniMax H3</h2>
    <p class="vg-sec-lead">Flick builds a placeholder node titled <strong>Image to Video</strong>, connected to the source still, with a settings panel underneath. Its controls follow the selected model — unsupported options are hidden, not ignored.</p>
    <div class="vg-note">${pill('ok', 'Works today')} <strong>MiniMax H3 Video on your RunPod Pod</strong> (<code>h3-pod-video</code> 8-step and <code>h3-pod-video-fast</code> 4-step DMAD): Start Frame + optional End Frame or pure T2V, native sound always on, 4–15s requests on <code>17n+5</code> frame grid at 24 fps, <strong>Preview 0.4 MP</strong> (864×480 at 16:9) and <strong>Standard 0.6 MP</strong> exact 32-grid dims, hourly pod GPU billing shown in ₹/$ (never Free).<br/>
    ${pill('ok', 'LTX 2.5 Pod works')} <code>ltx-pod-video</code> (LTX 2.5 audio-video): Start/End Frame or T2V, optional negative prompt, <strong>sound toggle on/off</strong> in mux (<code>generate_audio</code>), 2–20s on <code>8n+1</code> grid at 24 fps, 1-pass or 2-pass x2 latent finish — needs RunPod key plus your Hugging Face token &amp; accepted Lightricks/LTX license.<br/>
    ${pill('ok', 'Local &amp; serverless')} <strong>Studio Motion Clip (Local)</strong> renders $0 silent MP4 previews on this machine (supports push/pull/pan/tilt/truck plus 2D approximations of orbit, crane, follow, handheld, zoom and arc via local ffmpeg filters). <strong>Wan 2.2 I2V</strong> (<code>wan22-i2v</code>) runs on a private RunPod serverless video endpoint (up to ~5s / 81 frames at 16 fps, I2V only, silent, frame-prorated quote). Custom <code>podwf_</code> workflows imported via Settings → Import ComfyUI workflow also appear in model lists. Extract Frame (first / playhead / last) works on video nodes.</div>
    ${shot('direct-one-clear-action-01.png', 'Clean Frame to Video panel: Auto, 16:9, 720p, 5s, Start Frame ⇄ End Frame, 3-sentence motion prompt, Run cost pill', 'direct-one-clear-action')}
    <h3 class="vg-h3">1. Three-sentence motion prompt builder</h3>
    <p class="vg-p">Separate subject motion from camera motion, then state what must not change. Avoid mood-only words like “cinematic”.</p>
    <div class="vg-grid2">
      <div>
        <label class="vg-lbl" for="vg-f-subj">1 · Subject action + pace word</label>
        <textarea class="vg-ta" id="vg-f-subj" rows="2">She slowly looks up from her watch and turns her head toward the red umbrella.</textarea>
        <label class="vg-lbl" for="vg-f-cam">2 · One camera instruction</label>
        <textarea class="vg-ta" id="vg-f-cam" rows="2">Static camera, locked framing.</textarea>
        <label class="vg-lbl" for="vg-f-keep">3 · What must stay unchanged</label>
        <textarea class="vg-ta" id="vg-f-keep" rows="2">The platform, the lighting, and the framing stay the same.</textarea>
      </div>
      <div>
        <label class="vg-lbl">Composed motion prompt (paste into Generate Video or Storyboard motion)</label>
        <div class="vg-code" id="vg-f-out"></div>
        <div style="display:flex;gap:8px;align-items:center">${copyBtn('vg-f-out')} <button type="button" class="btn ghost sm" id="vg-f-ex">Try push-in example</button></div>
        <div class="vg-note" style="margin-bottom:0">On FLICKLONG today, custom motion text still gets the shot’s camera-move prefix from <code>video_item_prompt</code> unless the shot’s Camera move is set to match (e.g. <code>static</code> for a static-camera prompt).</div>
      </div>
    </div>
    <h3 class="vg-h3">2. Model picker, Start/End Frame & duration controls</h3>
    ${shot('video-04.png', 'Actual pixels of 441f458484bc814f.png: Model dropdown (Auto, HappyWan, MAGI-2, MiniMax H3 Fast / Max, Seedance 2.5 Draft, Kling 4.0) over the Frame to Video panel. Flick also reuses this same file with a wrong “Omni Reference panel” caption.', 'video')}
    <ul class="vg-p" style="padding-left:18px">
      <li><strong>Model dropdown:</strong> Flick shows credit ranges on the right (<code>Auto 20–240</code>, <code>MiniMax H3 Fast 20–240</code>, <code>HappyWan 12/s</code>) and plan locks. FLICKLONG shows duration-aware GPU/job estimates in your display currency (₹ default, switchable to $) — Wan quotes scale with frame count, pod models show per-job GPU estimate plus the hourly pod rate, and only local models read Free.</li>
      <li><strong>Start / End Frame:</strong> Start Frame thumb has a <code>⇄</code> arrow to swap direction/order with an optional dashed End Frame <code>+</code> box. Only models supporting end frames offer it.</li>
      <li><strong>Orange aspect note:</strong> some models follow the source image ratio rather than the project ratio — Flick prints an orange note with the exact pixel size.</li>
      <li><strong>Bottom row:</strong> batch count (<code>1x</code>) beside a dark Run pill showing the exact cost for the current settings.</li>
    </ul>
    ${shot('video-05.jpg', 'Example start frame from Xenogenesis: one character from behind in a kitchen with a clear visual target (fridge). Strong start frames reduce motion ambiguity.', 'video', '260px')}
    <h3 class="vg-h3">3. MiniMax H3 mapping on our RunPod pod (<code>runpod-integration.md</code>)</h3>
    <table class="vg-table">
      <thead><tr><th>H3 topic</th><th>What our pod graph does</th><th>UI / product rule</th></tr></thead>
      <tbody>
        <tr><td>Weights & licence</td><td><code>fl2va</code> UNET (first/last-frame model). Excluded Territories: EU, UK, South Korea, USA. $20M commercial ceiling.</td><td>Require one-time H3 terms acknowledgement before pod create or H3 job; always keep <strong>MiniMax H3</strong> in model labels. Non-H3 custom workflows remain the alternative.</td></tr>
        <tr><td>Start & End Frame</td><td><code>MiniMaxH3ImageToVideo.first_frame</code> (omit for text-to-video) and optional <code>last_frame</code> (verify input name via live <code>/object_info</code>).</td><td>Show End Frame slot only for profiles with verified end-frame support; map <code>end_frame</code> edges too.</td></tr>
        <tr><td>Frame grid</td><td>24 fps, <code>length = 17n + 5</code> frames. Next valid grid length ≥ requested seconds × 24.</td><td>Display the real snapped duration, e.g. <code>5s → 124 frames (5.17s)</code>, never silently return a mismatched length.</td></tr>
        <tr><td>Resolution</td><td>1-pass graph uses 32-aligned grids: 0.4 MP (16:9 = 864×480) or 0.6 MP (16:9 = 1056×608). 2 MP 2-pass finish is a later upgrade.</td><td>Label tiers honestly (<code>Preview 0.4 MP</code>, <code>Standard 0.6 MP</code>) — do not label 864×480 as “768p” or “2k”.</td></tr>
        <tr><td>Speed presets</td><td>DMAD 4-step LoRA at 4 steps (faster draft) vs 8 steps (default). CFG 1, <code>BasicGuider</code> — <strong>no negative prompt</strong>.</td><td>Set <code>supports_negative: false</code> for H3 video; hide negative prompt field instead of ignoring it.</td></tr>
        <tr><td>Sound</td><td>Joint audio+video model: graph includes <code>VAEDecodeAudio</code> + <code>VHS_VideoCombine.audio</code> and muxes MP4 audio. Flick docs: <em>H3 always makes sound, no switch</em>.</td><td>No pre-run mute toggle (or show non-interactive note). Offer free post-run <strong>Strip sound</strong> / editor <strong>Detach Audio</strong>.</td></tr>
        <tr><td>Cost on Run</td><td>Pod bills GPU per second (hourly pod rate from GPU offer, default $1.09/hr reference) + idle tail; volume bills monthly.</td><td>Dropdowns and Run buttons show per-job GPU estimate + hourly pod rate via <code>formatMoneyMicros</code> (₹ or $). On completion pod cost metadata (<code>cost_micros</code>, <code>cost_basis</code>, <code>gen_time_ms</code>) is written to take meta and shown in Large Shot and the video inspector.</td></tr>
        <tr><td>Idle cleanup</td><td>Flick-owned pods exit PID 1 (RunPod <code>terminateOnExit</code>) when the controller lease expires or after idle timeout; network volume and weights stay.</td><td>20-minute auto-destroy lease backstops a closed/crashed Flick session (idle clock pauses while queue busy); Pod Studio also offers manual stop/delete and heartbeat status.</td></tr>
      </tbody>
    </table>
    <h3 class="vg-h3">H3 frame-grid cheat sheet (24 fps)</h3>
    <table class="vg-table">
      <thead><tr><th>Requested</th><th>H3 <code>length</code></th><th>Actual duration</th><th>5s Run cost formula</th></tr></thead>
      <tbody>
        <tr><td>1 s</td><td>39 frames</td><td>1.62 s</td><td rowspan="7">Active GPU cost ≈ <code>render_seconds / 3600 × gpu_price_per_hour</code> (+ idle tail & monthly volume). Never show “Free” for pod renders.</td></tr>
        <tr><td>2 s</td><td>56 frames</td><td>2.33 s</td></tr>
        <tr><td>3 s</td><td>73 frames</td><td>3.04 s</td></tr>
        <tr><td>5 s</td><td>124 frames</td><td>5.17 s</td></tr>
        <tr><td>8 s</td><td>192 frames</td><td>8.00 s</td></tr>
        <tr><td>10 s</td><td>243 frames</td><td>10.12 s</td></tr>
      </tbody>
    </table>`;
}

function pageOmni() {
  return `
    <h2 class="vg-sec-title">Omni Reference, Motion Reference & Blender</h2>
    <p class="vg-sec-lead">Omni Reference mixes images (identity/style/start look), videos (motion/camera/choreography) and audio (speech/lip sync) under one prompt that names each reference with <code>@</code>.</p>
    <div class="vg-note">${pill('ok', 'Works today (H3 ref2va on pod)')} <code>h3-pod-ref-video</code> (MiniMax H3 Omni Reference, ref2va on ComfyUI v0.50.0) natively accepts <strong>up to 9 image refs</strong>, <strong>3 video refs (2–15s, soundtrack included)</strong> and <strong>3 audio refs (≤15s)</strong>, plus <code>start_frame</code>/<code>end_frame</code> and reference wire roles on canvas. In prompts cite <code>&lt;Picture 1&gt;</code>, <code>&lt;Video 1&gt;</code>, <code>&lt;Audio 1&gt;</code> (FLICKLONG ref tokens) — references guide appearance, motion and voice rather than pixel-locking a first frame (use Frame to Video for a locked first frame). Sound is always on.<br/>
    <strong>First-use download &amp; gates:</strong> first run lazily downloads the ~19.6 GB ref2va weights + ~1.8 GB turbo LoRA once to the network volume (total H3 volume footprint ~41 GB); requires RunPod key, pod enabled, H3 video terms acceptance and territory eligibility.<br/>
    ${pill('ok', 'Custom pod workflows')} <strong>Motion Reference, Edit Video and non-H3 video-to-video graphs</strong> can also run through imported custom ComfyUI workflows (<code>podwf_…</code>) — import in Settings or from the Video menu and tag capability <code>motion_ref</code> / <code>edit_video</code> / <code>extend</code>.</div>
    ${shot('omni-reference-01.png', 'Omni Reference panel on Seedance 2.5: Frame to Video greyed out (video/audio attached), speaker toggle, Sections / Image (1 of 30) / Video (1 of 10) / Audio (0 of 10), inline @ chips, Run 240', 'omni-reference')}
    <table class="vg-table">
      <thead><tr><th>You want to control</th><th>Attach in slot</th><th>Prompt pattern</th></tr></thead>
      <tbody>
        <tr><td>Exact first frame</td><td><strong>Start Frame</strong> (dedicated slot — not a general image ref)</td><td>Describe only the motion that follows from that first frame.</td></tr>
        <tr><td>Who the character is</td><td><strong>Image</strong> reference (character sheet / close-up)</td><td><code>Keep the character from @Image1.</code></td></tr>
        <tr><td>Camera move & blocking</td><td><strong>Video</strong> reference (Blender render / 3D take / footage you own)</td><td><code>Reference the camera language and blocking from @Video1.</code></td></tr>
        <tr><td>What is said & lip sync</td><td><strong>Audio</strong> reference (model limit: up to 15 s on MiniMax H3 / Wan 3.0, 30 s on Seedance 2.5 per Flick docs)</td><td>Mention the audio clip and keep camera still for lip sync.</td></tr>
        <tr><td>Final frame</td><td><strong>End Frame</strong> where model supports it</td><td>Guide endpoint without over-specifying the middle.</td></tr>
      </tbody>
    </table>
    <div class="vg-code" id="vg-omni-tpl">Use @Image1 for the character's appearance, materials, and lighting. Follow the character action and camera movement in @Video1. Camera: one continuous locked movement matching @Video1; keep facial identity and lighting unchanged.</div>
    ${copyBtn('vg-omni-tpl', 'Copy Omni prompt template')}
    <div class="vg-code" id="vg-omni-h3-tpl" style="margin-top:8px">Appearance, costume and lighting from <Picture 1>. Motion and camera choreography from <Video 1>. Voice timbre and delivery from <Audio 1>. Keep identity consistent throughout, single continuous take.</div>
    ${copyBtn('vg-omni-h3-tpl', 'Copy H3 pod tag template (<Picture> / <Video> / <Audio>)')}
    <h3 class="vg-h3">Model-dependent limits & settings row</h3>
    <p class="vg-p">Limits change per model and the panel shows them inline. Compare Seedance 2.5 (<code>Image 1 of 30</code>, <code>Video 1 of 10</code>, <code>Audio 0 of 10</code>) with Seedance 2.0 below (<code>Image 1 of 9</code>, <code>Video 1 of 3</code>, <code>Audio 0 of 3</code>, dashed boxes labelled <code>Optional</code> below the count line). Also note the extra <strong>sliders icon</strong> next to the speaker icon for extra model settings, and the placeholder card on canvas titled <code>Omni Reference</code> with subtitle <code>Ready to generate video</code>.</p>
    ${shot('blender-to-ai-clip-03.png', 'Seedance 2.0 Omni Reference with 1 of 9 images, 1 of 3 videos, 0 of 3 audio, Optional boxes, sliders icon, and an Omni Reference placeholder card above', 'blender-to-ai-clip')}
    <h3 class="vg-h3">Blender → AI clip (4 steps)</h3>
    <p class="vg-p">1) Export animation video + its exact first frame from Blender and upload both. 2) Edit the first frame’s materials/lighting while keeping framing and pose (FLICKLONG already has <code>Image ›</code> AI edit models for this). 3) Attach edited still as <strong>Image reference</strong> (guides opening look — not a locked Start Frame on Seedance ref models) and Blender video as <strong>Video reference</strong>, with roles named in prompt. 4) Compare camera, action and look.</p>
    ${shot('blender-to-ai-clip-02.png', 'Side-by-side pair: grey Blender mannequin pose vs edited “Man on Frozen Lake, Blizzard” still', 'blender-to-ai-clip')}
    ${shot('blender-gif-contact-sheet.jpg', 'Contact sheet of 14 distinct frames from Flick’s 125-frame Blender GIF (original 68 MB GIF saved in ref/docs-videos/)', 'blender-to-ai-clip', '420px')}
    <h3 class="vg-h3">Motion Reference settings (image + performance video)</h3>
    <p class="vg-p">From <code>Video › Motion Reference</code>: slots for <strong>Reference Image</strong> and <strong>Motion Reference</strong> video, <strong>Model</strong>, <strong>Duration</strong>, <strong>Resolution</strong>, <strong>Character Orientation</strong> (follow image vs video — changes input/output duration limits), and <strong>Keep Original Sound</strong> toggle, plus optional prompt and Run cost.</p>`;
}

function pageMenu() {
  return `
    <h2 class="vg-sec-title">Canvas entry points & Video menu actions</h2>
    <p class="vg-sec-lead">Where Flick starts video jobs and what lives inside <code>Video ›</code> on image and video nodes.</p>
    ${shot('video-01.png', 'Canvas + menu: Upload, Text Note, Generate Image, Generate Video, Generate Voice ›, Generate Music, Generate Emotion (byte-identical copy also served as generate-emotion-01.png)', 'video', '320px')}
    ${shot('video-02.png', 'Image node Video flyout: Generate Video, Character Dialogue, Motion Reference (plus root menu Save as Style, Add to folder, Add to storyboard, Add to Timeline, Convert to 3D scene)', 'video', '320px')}
    ${shot('extend-video-01.png', 'Video node Video flyout — 7 items: Generate Video, Trim, Edit Video, Extend Video, Generate Sound Effects, Upscale Video, Motion Reference; node footer shows 1920 × 1080px | 30.0s', 'extend-video', '340px')}
    <table class="vg-table">
      <thead><tr><th>Flick action</th><th>What it does</th><th>FLICKLONG status today</th></tr></thead>
      <tbody>
        <tr><td>Generate Video</td><td>Opens connected <code>Image to Video</code> placeholder with Frame to Video / Omni Reference tabs and remembers last tab</td><td>${pill('ok', 'Works today')} Animate / Generate Video menus, Canvas <code>#cv-genpanel</code> video controls, Omni picker, and Large Shot / Storyboard stage video all run MiniMax H3 pod, LTX pod, Wan serverless, local motion and custom <code>podwf_</code> video models</td></tr>
        <tr><td>Trim</td><td>Canvas filmstrip/waveform trim modal → new unlinked node</td><td>${pill('ok', 'Works today')} Visual canvas Trim modal with filmstrip, coral grips, playhead loop, keyboard shortcuts and non-destructive new node/take placement (also wired to Large Shot Trim)</td></tr>
        <tr><td>Edit Video</td><td>AI transform of an existing clip (<code>Source Video</code> slot; e.g. Kling O3 Pro Keep Original Audio, Gemini Omni Flash Temperature)</td><td>${pill('ok', 'Works via H3 Omni ref2va or custom pod workflow')} H3 ref2va takes <code>&lt;Video k&gt;</code> video refs for prompt-guided restyle/change; custom V2V workflows via Import. Keep/mix original audio afterwards via local sound mix or Detach/Restore audio</td></tr>
        <tr><td>Extend Video</td><td>Continues after or before a clip with matching sound; returns original + new part joined</td><td>${pill('part', 'Approximate bridge works — Extend Video')} <code>POST /api/v1/video/extend-bridge</code> continues from the extracted last frame on H3/LTX and joins with a local 0.5s xfade/acrossfade bridge (labeled seam — a visible jump may show). True native audio-continuous extend needs an imported custom extend workflow</td></tr>
        <tr><td>Generate Sound Effects</td><td>Watches clip and adds timed foley/ambience; Keep Dialogue toggle + Negative Prompt (Mirelo SFX 2.0: 3 credits/s)</td><td>${pill('part', 'Local sound mix/TTS works · AI foley needs SFX workflow')} Local ffmpeg sound mix (<code>/api/v1/video/mix-sound</code>) and ElevenLabs TTS speech mix work today (no Mirelo AI adapter). For AI foley, import an SFX ComfyUI workflow tagged <code>sfx</code> — menu includes Import workflow shortcut</td></tr>
        <tr><td>Upscale Video</td><td>Resolution-only video upscale action</td><td>${pill('ok', 'Works today (local ffmpeg $0)')} Local Lanczos video upscale (<code>/api/v1/video/upscale</code>) renders a new node/take on this machine at $0</td></tr>
        <tr><td>Motion Reference</td><td>Image + performance motion video → new clip</td><td>${pill('ok', 'Works via H3 Omni ref2va or custom pod workflow')} H3 Omni (<code>h3-pod-ref-video</code>) accepts image + video refs (motion_ref wire role supported); tag custom workflows <code>motion_ref</code> for dedicated motion-transfer graphs</td></tr>
        <tr><td>Character Dialogue</td><td>Still + speech audio → talking clip (Kling AI Avatar v2 / Pro, audio ≤300 s / 10 MB, per-second billing)</td><td>${pill('part', 'Audio-guided via H3 Omni / dialogue workflow')} ElevenLabs TTS voice generation + local audio mix work today. For lip-synced talking clips use H3 Omni audio ref (<code>&lt;Audio j&gt;</code> voice guidance, not a pixel-locked lip-sync adapter) or an imported custom workflow tagged <code>dialogue</code></td></tr>
        <tr><td>GIF (GPT Image 2.6 GIF)</td><td>Short looping GIF inside Frame to Video dropdown (4 / 9 / 16 frame options)</td><td>${pill('ok', 'Works today (local ffmpeg $0)')} Local video-to-GIF conversion (<code>/api/v1/video/to-gif</code>) outputs an animated GIF node at $0 (no Flick GPT Image 2.6 GIF model)</td></tr>
        <tr><td>Add to Timeline (video)</td><td>Places video clip on timeline directly</td><td>${pill('ok', 'Works today')} Video actions and <code>/api/v1/media/add-to-timeline</code> place video clips directly onto the Video Editor timeline</td></tr>
      </tbody>
    </table>
    <h3 class="vg-h3">Extend a clip — Flick limits & pricing model (from docs)</h3>
    <table class="vg-table">
      <thead><tr><th>Model</th><th>Source & extension limits</th><th>Direction</th><th>Credit pricing (reference)</th></tr></thead>
      <tbody>
        <tr><td>Wan 3.0</td><td>Source ≤15 s, MP4/MOV ≤100 MB; total ≤30 s</td><td>After the clip or Before the clip</td><td>Charged on <strong>whole result</strong>: 12 cr/s at 720p (6 at 480p, 24 at 1080p); Improve Prompt on by default</td></tr>
        <tr><td>Seedance 2.5</td><td>Source 2–30 s, MP4/MOV ≤200 MB; adds 4–30 s (real faces declined per doc)</td><td>After or Before</td><td>29 cr/s at 720p (13 at 480p, 71 at 1080p) on clip + new, or plus two-thirds of new if longer</td></tr>
        <tr><td>HappyWan</td><td>Source 2–45 s, MP4/MOV ≤100 MB; adds +2s to +45s</td><td>After only</td><td>24 cr/s at 720p (12 at 480p, 48 at 1080p) on clip + new</td></tr>
      </tbody>
    </table>
    <p class="vg-p">Shared UI: <strong>Extend by</strong> dropdown only lists durations that fit the cap, <strong>Extend direction</strong>, prompt describing <em>only</em> new footage, <strong>Resolution</strong>, <strong>Generate Audio</strong> (on by default, same cost). FLICKLONG's Extend Video menu runs the Extend modal bridge flow: Extract last frame → continue on H3/LTX or local → local 0.5s xfade/acrossfade join. Label on results stays honest (<em>Approximate bridge</em> — frame-chain continuation with a short blend, not native audio-continuous extend).</p>`;
}

function pageTrim() {
  return `
    <h2 class="vg-sec-title">Trim a clip on the canvas</h2>
    <p class="vg-sec-lead">Flick’s Trim is free, runs in the browser, never modifies the original, and outputs a new canvas node (video or audio).</p>
    <div class="vg-note">${pill('ok', 'Works today')} FLICKLONG has the visual Trim modal on canvas (opened from video node <strong>Video › Trim</strong> and <strong>Large Shot → Trim</strong>): filmstrip thumbnails with coral end grips, playhead scrubbing and loop preview of the kept range, duration readout, keyboard shortcuts and non-destructive save via <code>POST /api/v1/media/trim</code> into a new detached take + <code>gen_video</code> node on canvas. The original take is never modified; use <b>Add to shot</b> / select take afterwards to use a trimmed clip in a shot.</div>
    ${shot('trim-on-canvas-01.png', 'Trim editor modal: large video paused on frame, “Clip duration 30.0s” with play icon, filmstrip with coral end grips, Cancel and Save as new clip buttons', 'trim-on-canvas')}
    <h3 class="vg-h3">Behaviors to match</h3>
    <ul class="vg-p" style="padding-left:18px">
      <li>Open paused on the first frame. Video shows a <strong>filmstrip</strong>; audio shows its <strong>waveform</strong>.</li>
      <li>Kept range <strong>loops</strong> while editing. Drag grips to trim, drag inside kept range to slide window, click to jump playhead, or drag the playhead.</li>
      <li>A grip <strong>snaps to the playhead</strong> and the playhead turns red when they meet.</li>
      <li><strong>Save as new clip</strong> is greyed out when range is still the whole clip. Clicking closes editor at once and places a progress card beside original or in its section.</li>
      <li>Names new node like <code>Dance (Trimmed 0.04-1.25)</code> and leaves it <strong>not connected</strong> to the original.</li>
    </ul>
    <h3 class="vg-h3">Keyboard shortcuts</h3>
    <table class="vg-table">
      <thead><tr><th>Key</th><th>Action</th></tr></thead>
      <tbody>
        <tr><td><span class="vg-kbd">Space</span></td><td>Play / pause</td></tr>
        <tr><td><span class="vg-kbd">I</span> / <span class="vg-kbd">O</span></td><td>Set trim start / end at playhead</td></tr>
        <tr><td><span class="vg-kbd">←</span> / <span class="vg-kbd">→</span></td><td>Step one frame (hold <span class="vg-kbd">Shift</span> to step one second)</td></tr>
        <tr><td><span class="vg-kbd">Enter</span></td><td>Save as new clip</td></tr>
        <tr><td><span class="vg-kbd">Esc</span></td><td>Cancel without changes</td></tr>
      </tbody>
    </table>`;
}

function pagePerformance() {
  return `
    <h2 class="vg-sec-title">Performance & action prompt patterns</h2>
    <p class="vg-sec-lead">Two model-agnostic prompt craft guides from the Videos section (written around Seedance, equally useful when prompting MiniMax H3).</p>
    ${shot('seedance-prompts-01.png', 'Seedance Frame to Video panel in the Performance Guide (pixels show 3-sentence prompt + speaker icon; Flick caption describes two Character/Camera layers)', 'seedance-prompts')}
    <h3 class="vg-h3">1. Separate Character / Camera layers + ordered beats</h3>
    <div class="vg-grid2">
      <div>
        <p class="vg-p">Use explicit labels and sequencing words (<code>first</code>, <code>then</code>, <code>after</code>, <code>only after</code>, <code>before</code>, <code>throughout</code>). Use approximate time windows (<code>0–3s</code>, <code>3–6s</code>) for longer shots — pacing hints, not exact keyframes.</p>
        <div class="vg-code" id="vg-perf-tpl">Character:
She initially remains still. After hearing his words, her eyes stop for one beat. Her jaw tightens slightly; she takes one small inhale before speaking, and looks back at him without answering.

Camera:
Locked medium close-up. The camera does not move.

Keep:
Facial identity, costume, lighting direction, and framing stay unchanged.</div>
        ${copyBtn('vg-perf-tpl', 'Copy Character / Camera template')}
      </div>
      <div>
        <p class="vg-p"><strong>Break voice performance into 6 dimensions</strong> instead of “sad voice”:</p>
        <ul class="vg-p" style="padding-left:18px">
          <li><strong>Volume:</strong> quiet or barely above a whisper</li>
          <li><strong>Pace:</strong> measured, rushed, slow with pauses</li>
          <li><strong>Pause:</strong> brief pause after a phrase</li>
          <li><strong>Breath:</strong> one small inhale before speaking</li>
          <li><strong>Emphasis:</strong> slight stress on final word</li>
          <li><strong>Delivery:</strong> restrained urgency, guarded warmth, dry disbelief</li>
        </ul>
        <div class="vg-code" id="vg-voice-tpl">He says, "Who saw him leave?"
Low, direct, and controlled. Natural conversational pace. A brief pause before "leave," with slight emphasis on the final word. One small inhale before speaking. He does not raise his voice.</div>
        ${copyBtn('vg-voice-tpl', 'Copy voice-direction template')}
      </div>
    </div>
    <h3 class="vg-h3">2. Action & fight choreography (5 physical stages)</h3>
    <p class="vg-p">Describe force and result, not adjectives like “brutal” or “fast”:</p>
    <div class="vg-code" id="vg-act-tpl">Reference roles: Hero appearance matches @Image1. Opponent matches @Image2. Use @Video1 only for choreography and timing.
Exchange (one goal in real time):
Preparation — weight shifts, lead foot plants, guard drops slightly.
Attack — attacker closes one step and swings right-to-left.
Contact — forearm meets the swing at chest height.
Reaction — attacker recoils half a step, losing balance; defender plants feet.
Recovery — both reset stance, breathing audible; impact sound at contact, cloth rustle during, footsteps after.
Camera: locked medium-wide shot, continuous single shot, bodies and contact point fully visible.</div>
    ${copyBtn('vg-act-tpl', 'Copy 5-stage action template')}
    <ul class="vg-p" style="padding-left:18px">
      <li><strong>One exchange per short shot</strong> — strike + recoil belong together; long combos need several shots.</li>
      <li><strong>Multiple opponents in sequence</strong> — name positions first, one active attacker per beat, state what waiting opponents do and what triggers the next attack.</li>
      <li><strong>Weapons & grapples</strong> — state start position, swing direction, contact point, recoil; for throws describe grip, weight shift, pull direction, landing (use an action reference video for complex throws).</li>
    </ul>`;
}

function pageEmotion() {
  return `
    <h2 class="vg-sec-title">Generate Emotion & clip sound</h2>
    <p class="vg-sec-lead">Generate Emotion turns a filmed performance into a clean clay-head driving video with an optional second emotion mixed in — free, in-browser — which is then used as a video reference in Omni Reference.</p>
    <div class="vg-note">${pill('part', 'Local clay puppet available')} FLICKLONG's Generate Emotion card (<code>Video › Generate Emotion</code>) runs a <strong>browser motion-proxy clay puppet</strong> (2D canvas motion proxy — <strong>no ML face landmark model</strong> and no 4-person tracking) → generates a clay MP4 plus its first-frame JPEG locally at $0. Downstream character drive uses that output as a <strong>video reference on H3 Omni ref2va</strong> (<code>&lt;Video k&gt;</code>) or a custom imported motion-transfer / video-reference ComfyUI workflow — H3 ref2va video slots accept video references natively on the pod.</div>
    ${shot('generate-emotion-02.png', 'Initial card: dashed Performance box (“Best with faces toward the camera”) with Upload / Select from Canvas / Record live menu, clay preview, disabled Joy/Sadness/Anger/Fear pad, greyed Generate button', 'generate-emotion', '300px')}
    ${shot('generate-emotion-03.png', 'Active tracking card: actor video + live clay head, timeline scrubber 0:01 / 0:04, emotion dot on XY pad (“Mixed in: 13% joy + 58% sadness”), enabled Generate button', 'generate-emotion')}
    ${shot('generate-emotion-04.png', 'Output placement: card stays on left and spawns two curved-connected nodes — “Emotion - Take 1” video and “Emotion - Take 1, first frame” image', 'generate-emotion')}
    <ul class="vg-p" style="padding-left:18px">
      <li><strong>FLICKLONG proxy controls:</strong> pick/record/upload a source performance clip, choose base emotion mix and intensity on the pad (used as motion/style parameters for the procedural clay figure), preview locally, and Generate to render the clay MP4 + first-frame JPEG locally.</li>
      <li><strong>Flick reference limits (shown in screenshots, not FLICKLONG):</strong> Flick's card tracks up to 4 real faces with rings (<code>Who should we tune?</code>), tracks faces &lt;~1/6 of clip omissions and multi-cut segmentation. FLICKLONG's local card is a procedural motion proxy, not face-landmark tracking.</li>
      <li><strong>Downstream use:</strong> wire the resulting clay video node as a <code>motion_ref</code> or video reference into an H3 Omni (<code>h3-pod-ref-video</code>) or custom <code>motion_ref</code> workflow to drive character motion.</li>
    </ul>
    <h3 class="vg-h3">Model sound matrix (Control the sound in a generated clip)</h3>
    <table class="vg-table">
      <thead><tr><th>Model group</th><th>Default sound</th><th>Speaker switch</th><th>Cost effect</th></tr></thead>
      <tbody>
        <tr><td>Seedance 2.5 / 2.6 / 2.0, Wan 3.0, HappyWan, MAGI-2</td><td>Sound on</td><td>Yes (<code>Disable audio</code> ↔ <code>Enable audio</code>)</td><td>Same cost either way</td></tr>
        <tr><td>Kling 3.0, Kling O3 & Pro versions</td><td>Sound on</td><td>Yes</td><td>Costs less with sound off</td></tr>
        <tr><td>Kling 2.6 Pro, Veo 3.1</td><td>Silent</td><td>Yes</td><td>Costs more with sound on</td></tr>
        <tr><td><strong>MiniMax H3</strong>, Kling 4.0, Kling 4.5 Preview, Muse Video 2, Seedance 2.5 Final</td><td><strong>Always on</strong></td><td><strong>None</strong></td><td>Sound included at no extra cost</td></tr>
      </tbody>
    </table>
    <p class="vg-p">${pill('ok', 'Works today (local ffmpeg $0)')} <strong>FLICKLONG strip sound / sound mix / TTS:</strong> on H3 clips (sound always on) use <strong>Strip sound</strong> (<code>/api/v1/video/strip-sound</code>) to make a clean silent MP4 without re-rendering, or <strong>Sound / mix sound</strong> (<code>/api/v1/video/mix-sound</code>) and local TTS speech to replace or layer sound. In Video Editor use <strong>Volume</strong>, <strong>Detach Audio</strong>, <strong>Restore Original Audio</strong>, <strong>Mute Track</strong> and <strong>Add audio</strong> (ElevenLabs TTS uses your saved ElevenLabs key).</p>`;
}

function pageReview() {
  return `
    <h2 class="vg-sec-title">Review a take & full-screen inspector</h2>
    <p class="vg-sec-lead">Flick’s review guidance plus the full-screen Video inspector fields visible in the Seedance Performance Guide.</p>
    ${shot('seedance-prompts-02.png', 'Full-screen Video side panel: Extract Frame, Download Video, Dimensions 854×480px, Duration 30s, Aspect Ratio 16:9, Action Reference To Video, Model Seedance 2.5 Draft, Generation Time 4m 12s, Resolution 480p, Wire Prompt with @Image4..7 and dialogue tags', 'seedance-prompts', '560px')}
    <h3 class="vg-h3">Fields shown in the inspector</h3>
    <p class="vg-p"><code>Extract Frame</code> camera icon button, <code>Download Video</code> icon, <code>Dimensions</code>, <code>Duration</code>, <code>Aspect Ratio</code>, <code>Action</code> (<code>Reference To Video</code> vs Frame to Video vs Omni), <code>Model</code>, <code>Generation Time</code> (actual render time — e.g. <code>4m 12s</code>), <code>Resolution</code> (<code>480p</code>), and <code>Wire Prompt</code> (verbatim prompt including <code>@Image4</code> reference tokens, <code>**CEO:**</code> / <code>**WOMAN Voiceover:**</code> speaker markers and <code>CAMERA CONTINUE</code> lines — raw asterisks are intentionally sent as model text, not HTML).</p>
    <div class="vg-note">${pill('ok', 'Works today')} <strong>Fullscreen Video inspector</strong> on canvas video nodes shows live <code>&lt;video&gt;</code> preview (muted autoplay by default so browsers allow playback — unmute control available), <code>Extract Frame</code> at the current live playhead, Download, Dimensions, real probed Duration, Model, <code>Generation Time</code> (from take <code>meta_json.gen_time_ms</code>), and a verbatim escaped <code>Wire Prompt</code> block (preserving <code>@Image</code>/<code>&lt;Picture N&gt;</code> tokens and raw <code>**speaker**</code> asterisks) with Copy. Large Shot shows real video takes and real clip duration badges, Generation Time, GPU cost estimate, and an expandable Wire prompt block, plus synced <b>Compare motion variants</b> playback.<br/>
    ${pill('ok', 'Main-clip audio in preview & export')} Video Editor timeline playback and <code>ffmpeg</code> master MP4 export include main-clip audio, and support <code>Detach Audio</code>, <code>Restore Original Audio</code>, <code>Mute Track</code> and Strip sound on always-sound H3 clips.</div>
    <h3 class="vg-h3">Review checklist (watch to the last second)</h3>
    <ul class="vg-p" style="padding-left:18px">
      <li>Same face/identity from first to last frame (especially during head turns).</li>
      <li>The action asked for actually happened at the requested pace — not finished in second 1, not nothing happening.</li>
      <li>No warping, melting, new objects, or invented background from an oversized camera move.</li>
      <li>Camera did what sentence 2 said (or stayed static when asked).</li>
      <li>Action fits inside clip with a little air on both sides for the cut, and you cut where intended.</li>
      <li>For extended/edited/sound-replaced clips: listen to audio continuity, unwanted speech or jaw warping.</li>
    </ul>
    <h3 class="vg-h3">Troubleshooting quick table</h3>
    <table class="vg-table">
      <thead><tr><th>Symptom</th><th>Doc fix</th></tr></thead>
      <tbody>
        <tr><td>Face changes</td><td>Shorter duration, smaller head turn, well-lit clear source face</td></tr>
        <tr><td>Camera moved despite “static”</td><td>Camera sentence second, repeat as “static camera, locked framing”; shorten clip</td></tr>
        <tr><td>Motion too fast / over in 1s</td><td>Add pace word (<em>slowly, gently</em>) and sequencing words; choose shortest duration that holds action</td></tr>
        <tr><td>Nothing much happens</td><td>Name moving subject explicitly; describe visible change, not intention</td></tr>
        <tr><td>Image warps / background invented</td><td>Reduce or remove camera move; use motion-reference video or smaller push-in</td></tr>
        <tr><td>Unwanted speech in sound-capable clip</td><td>Use speaker <code>Disable audio</code> when supported; never rely on “no dialogue” text alone; otherwise strip sound afterwards</td></tr>
        <tr><td>Generation flagged</td><td>Read exact provider moderation reason (FLICKLONG must preserve it, not generic failure); adjust prompt/ref; for audio flag disable sound and add SFX after</td></tr>
      </tbody>
    </table>`;
}

const PAGE_RENDERERS = {
  frame: pageFrame,
  omni: pageOmni,
  menu: pageMenu,
  trim: pageTrim,
  performance: pagePerformance,
  emotion: pageEmotion,
  review: pageReview,
};

let activeOverlay = null;
let activeKeyHandler = null;

export function isVideoGuideOpen() {
  return !!(activeOverlay && activeOverlay.isConnected);
}

export function closeVideoGuide() {
  if (activeOverlay) activeOverlay.remove();
  activeOverlay = null;
  if (activeKeyHandler) document.removeEventListener('keydown', activeKeyHandler, true);
  activeKeyHandler = null;
}

function updateFramePrompt() {
  const subj = (document.getElementById('vg-f-subj')?.value || '').trim();
  const cam = (document.getElementById('vg-f-cam')?.value || '').trim();
  const keep = (document.getElementById('vg-f-keep')?.value || '').trim();
  const out = document.getElementById('vg-f-out');
  if (out) out.textContent = [subj, cam, keep].filter(Boolean).join(' ');
}

async function copyElementText(id) {
  const el = document.getElementById(id);
  const text = (el?.textContent || '').trim();
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    toast('Prompt template copied');
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); toast('Prompt template copied'); } catch { toast('Copy failed — select and copy manually', true); }
    ta.remove();
  }
}

export function openVideoGuide(tabId = 'frame') {
  if (isVideoGuideOpen()) {
    switchTab(TABS.some(t => t.id === tabId) ? tabId : 'frame');
    return;
  }
  closeVideoGuide();
  const overlay = document.createElement('div');
  overlay.id = 'vg-overlay';
  overlay.innerHTML = `
    <div class="vg-shell" role="dialog" aria-modal="true" aria-label="Video motion guide">
      <div class="vg-head">
        <div>
          <div class="vg-title">Video Motion Guide</div>
          <div class="vg-sub">Prompt recipes, MiniMax H3 pod notes, and reference UI screenshots from Flick’s Video docs</div>
        </div>
        <div style="display:flex;gap:8px;align-items:center">
          <a href="https://flick.art/docs/video" target="_blank" rel="noopener noreferrer" class="btn ghost sm" style="text-decoration:none">Flick docs ↗</a>
          <button type="button" class="btn ghost sm" id="vg-close" title="Close (Esc)">Close</button>
        </div>
      </div>
      <div class="vg-body">
        <nav class="vg-nav" aria-label="Video guide sections">
          ${TABS.map(t => `<button type="button" class="vg-nav-btn ${t.id === tabId ? 'active' : ''}" data-vg-tab="${t.id}">${esc(t.label)}</button>`).join('')}
          <div style="padding:14px 10px 4px;font-size:11px;line-height:1.5;color:#78756e">
            Reference screenshots © Flick, used as UI examples. Tags show FLICKLONG status.
          </div>
        </nav>
        <main class="vg-main" id="vg-main"></main>
      </div>
    </div>`;
  document.body.appendChild(overlay);
  activeOverlay = overlay;

  overlay.querySelector('#vg-close').addEventListener('click', closeVideoGuide);
  overlay.addEventListener('mousedown', e => { if (e.target === overlay) closeVideoGuide(); });
  overlay.querySelectorAll('[data-vg-tab]').forEach(btn => {
    btn.addEventListener('click', () => switchTab(btn.dataset.vgTab));
  });

  activeKeyHandler = e => {
    const lb = document.getElementById('vg-lightbox');
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (lb) { lb.remove(); return; }
      closeVideoGuide();
    }
  };
  document.addEventListener('keydown', activeKeyHandler, true);

  switchTab(TABS.some(t => t.id === tabId) ? tabId : 'frame');
}

function switchTab(tabId) {
  if (!activeOverlay) return;
  activeOverlay.querySelectorAll('[data-vg-tab]').forEach(b => b.classList.toggle('active', b.dataset.vgTab === tabId));
  const main = activeOverlay.querySelector('#vg-main');
  main.innerHTML = (PAGE_RENDERERS[tabId] || pageFrame)();
  main.scrollTop = 0;

  main.querySelectorAll('[data-vg-zoom]').forEach(img => {
    img.addEventListener('click', () => {
      const old = document.getElementById('vg-lightbox');
      if (old) old.remove();
      const lb = document.createElement('div');
      lb.id = 'vg-lightbox';
      lb.innerHTML = `<img src="${esc(img.dataset.vgZoom)}" alt="${esc(img.dataset.vgCap)}" /><div class="vg-lb-cap">${esc(img.dataset.vgCap)} · Click anywhere or press Esc to close</div>`;
      lb.addEventListener('click', () => lb.remove());
      document.body.appendChild(lb);
    });
  });

  main.querySelectorAll('[data-vg-copy]').forEach(btn => {
    btn.addEventListener('click', () => copyElementText(btn.dataset.vgCopy));
  });

  ['vg-f-subj', 'vg-f-cam', 'vg-f-keep'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.addEventListener('input', updateFramePrompt);
  });
  updateFramePrompt();

  const ex = document.getElementById('vg-f-ex');
  if (ex) ex.addEventListener('click', () => {
    document.getElementById('vg-f-subj').value = 'She holds still, looking at the umbrella on the bench.';
    document.getElementById('vg-f-cam').value = 'Slow push in toward her face, steady camera.';
    document.getElementById('vg-f-keep').value = 'Her face, lighting direction, and framing stay the same.';
    updateFramePrompt();
  });
}

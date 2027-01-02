import { api, esc, toast as apiToast, mediaUrl, readFileAsB64 } from './api.js';
import { S } from './state.js';
import {
  PERF_MIN_MS, PERF_MAX_MS,
  targetLengthForMs, outSecondsForLength, segmentDurationMs, validateSegment,
  splitLongAudioDuration, applySilenceSnaps, snapInOutMs, computePeaks, findSilenceHints,
  buildActingPrompt, buildActingStageItem, renderSegmentTimeline, estimateSpeechMs, clampNum,
} from './performance_timeline.js';
import { createPhoneCamSessionWidget } from './phone_cam.js';

const OVERLAY_ID = 'flk-perf-studio-overlay';
const TRIM_LOCK_NOTE = 'Trim locked for restored take — record a new take or upload file to trim again';
const DEFAULT_CAM_PHRASE = 'steady medium close-up at eye level, subtle natural handheld breathing, no cuts';
const POLL_TIMEOUT_MS = 180000;

let uidSeq = 1;
function uid(prefix) {
  uidSeq += 1;
  return `${prefix}_${Date.now().toString(36)}_${uidSeq}`;
}

export function isPerformanceStudioOpen() {
  return typeof document !== 'undefined' && !!document.getElementById(OVERLAY_ID);
}

export function pickRecorderMime(isAudioOnly = false, MR = typeof MediaRecorder !== 'undefined' ? MediaRecorder : null) {
  if (!MR || typeof MR.isTypeSupported !== 'function') return '';
  const list = isAudioOnly
    ? ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4']
    : ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
  for (const m of list) {
    try { if (MR.isTypeSupported(m)) return m; } catch (_) { /* next */ }
  }
  return '';
}

function toast(msg, isErr = false, ms = 3200) {
  try { apiToast(msg, isErr, ms); } catch (_) { /* host page without #toasts */ }
}

function fmtS(ms, digits = 1) { return (Math.max(0, ms || 0) / 1000).toFixed(digits); }
function sleep(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }

export function openPerformanceStudio(opts = {}) {
  if (typeof document === 'undefined') return null;
  const existing = document.getElementById(OVERLAY_ID);
  if (existing) {
    if (existing.focus) existing.focus();
    return existing.__perfApi || { el: existing, close: () => {} };
  }
  if (!document.querySelector('link[href*="styles_ext_performance.css"]')) {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = '/styles_ext_performance.css';
    document.head.appendChild(link);
  }

  const initialProjectId = opts.projectId || S.projectId || S.activeProjectId || (S.bundle && S.bundle.project && S.bundle.project.id) || '';
  const initialSceneId = opts.sceneId || S.activeSceneId || (S.canvasData && S.canvasData.canvas && S.canvasData.canvas.scene_id) || '';
  const initialCanvasId = opts.canvasId || (S.canvasData && S.canvasData.canvas && S.canvasData.canvas.id) || '';
  const initialText = opts.dialogue || opts.text || (opts.shot && opts.shot.dialogue) || '';
  const initialShotId = opts.shotId || (opts.shot && opts.shot.id) || '';
  const initialNear = opts.sourceNodeId || opts.nearNodeId || opts.anchorNodeId || '';
  const anchorImg = opts.anchorImagePath || '';

  const state = {
    destroyed: false,
    projectId: initialProjectId,
    sceneId: initialSceneId,
    canvasId: initialCanvasId,
    shotId: initialShotId,
    nearNodeId: initialNear,
    anchorNodeId: opts.anchorNodeId || initialNear,
    x: Number.isFinite(Number(opts.x)) ? Number(opts.x) : 0,
    y: Number.isFinite(Number(opts.y)) ? Number(opts.y) : 0,
    aspectRatio: opts.aspectRatio || '16:9',
    resolution: opts.resolution || 'preview',
    cameraPhrase: opts.cameraPhrase || '',
    targetNodeId: opts.targetNodeId || '',
    genId: opts.genId || '',
    onStaged: typeof opts.onStaged === 'function' ? opts.onStaged : null,
    onApplied: typeof opts.onApplied === 'function' ? opts.onApplied : null,

    inputMode: opts.inputMode || 'webcam',
    pairingMode: opts.mode === 'paired' ? 'paired' : 'separate',
    voiceMode: opts.voiceMode || 'original',
    focusStep: 1,
    segments: [],
    selectedId: '',
    scriptText: initialText || '',
    splitBudgetMs: 12000,
    splitBusy: false,

    characters: [],
    locations: [],
    selectedCharId: opts.characterId || '',
    faceOverrideUrl: anchorImg && opts.anchorImageRole !== 'scene' ? mediaUrl(anchorImg) : '',
    faceResolvingFor: '',
    hasScene: opts.anchorImageRole === 'scene' && !!anchorImg,
    sceneImageUrl: opts.anchorImageRole === 'scene' && anchorImg ? mediaUrl(anchorImg) : '',
    scenePlates: [],
    sceneLocId: '',

    snapshotDataUrl: '',
    useSnapshotAsFace: true,
    saveFaceSnapshot: false,
    setPrimaryFace: false,

    stream: null,
    cameraOnlyNoMic: false,
    camDeviceId: '',
    micDeviceId: '',
    mirrorPreview: true,
    resolutionPreset: opts.resolutionPreset || '540p',
    autoGain: false,
    audioCtx: null,
    analyser: null,
    meterSource: null,
    meterRaf: 0,
    meterLevel: 0,
    meterClipUntil: 0,
    meterLastWidth: -1,

    guides: { oval: true, grid: false, lens: false, safe: false },
    cleanPreview: false,
    teleprompterFont: 24,
    teleprompterLarge: false,

    takeModeVideoOnMp3: false,
    playMp3Speakers: false,

    recording: false,
    paused: false,
    countdown: 0,
    countdownToken: 0,
    recorder: null,
    recChunks: [],
    recMime: '',
    recIsAudioOnly: false,
    recSegmentId: '',
    recStreamUsed: null,
    recActiveMs: 0,
    recLastTickPerf: 0,
    lastRecordedMs: 0,
    recIntervalId: 0,
    discardCurrent: false,
    closeAfterStop: false,
    stoppingBusy: false,
    mp3PlaybackActive: false,

    reviewOpen: false,
    reviewLoadedKey: '',
    reviewLoopKept: false,
    reviewRaf: 0,

    mp3Blob: null,
    mp3B64: '',
    mp3Name: '',
    mp3DurationMs: 0,
    mp3SampleRate: 44100,
    mp3Peaks: null,
    silenceHints: [],
    pxPerSec: 64,

    pendingJobs: new Map(),
    trimReimportTimer: 0,
    autoSaveTimer: 0,
    savePillTimer: 0,
    closeSafetyTimer: 0,
    saving: false,
    saveQueued: false,
    sessionLoaded: false,
    saveStatus: 'Saved',
    focusStepTimer: 0,
  };

  const timers = new Set();
  const objectUrls = new Set();
  const later = (fn, ms) => {
    const id = setTimeout(() => { timers.delete(id); if (!state.destroyed) fn(); }, ms);
    timers.add(id);
    return id;
  };

  const savedBodyOverflow = document.body.style.overflow;
  document.body.style.overflow = 'hidden';

  const rootEl = document.createElement('div');
  rootEl.id = OVERLAY_ID;
  rootEl.className = 'perf-backdrop';
  rootEl.style.zIndex = '1310';
  rootEl.tabIndex = -1;
  rootEl.innerHTML = `
    <div class="perf-panel" role="dialog" aria-modal="true" aria-label="Acting Studio">
      <div class="perf-topbar">
        <div class="perf-title-wrap">
          <h2 class="perf-title">Acting Studio — Record your performance</h2>
          <div class="perf-subtitle">Your camera and your voice — recorded live, never synthesized. Every segment &amp; generated video &lt; 15s.</div>
        </div>
        <div class="perf-top-actions">
          <button type="button" class="perf-btn perf-btn-sm" id="perf-why-btn">Why &lt;15s?</button>
          <button type="button" class="perf-btn perf-btn-sm" id="perf-shortcuts-btn" title="Keyboard shortcuts (?)">? Shortcuts</button>
          <button type="button" class="perf-save-pill" id="perf-save-pill" title="Session auto-saves to project settings">Saved</button>
          <button type="button" class="perf-icon-close" id="perf-close-btn" aria-label="Close Acting Studio">×</button>
        </div>
      </div>
      <div class="perf-steps" id="perf-steps">
        <button type="button" class="perf-step is-active" data-step="1"><span class="perf-step-num">1 Setup &amp; refs</span><span class="perf-step-desc">Camera, mic, face &amp; scene</span></button>
        <button type="button" class="perf-step" data-step="2"><span class="perf-step-num">2 Script &amp; segments</span><span class="perf-step-desc">Split lines under 14s</span></button>
        <button type="button" class="perf-step" data-step="3"><span class="perf-step-num">3 Record / Retake</span><span class="perf-step-desc">Act with your voice</span></button>
        <button type="button" class="perf-step" data-step="4"><span class="perf-step-num">4 Trim &amp; take</span><span class="perf-step-desc">Pick best &amp; trim I/O</span></button>
        <button type="button" class="perf-step" data-step="5"><span class="perf-step-num">5 Stage H3 ref2va</span><span class="perf-step-desc">H3 Omni Reference</span></button>
      </div>
      <div class="perf-step-banner" id="perf-step-banner"><span class="perf-step-banner-tag">Step 1</span><span id="perf-step-banner-text"></span></div>
      <div id="perf-sec-banner-host"></div>
      <div id="perf-stage-banner-host"></div>
      <div class="perf-body">
        <section class="perf-card perf-segments-card" id="perf-segments-panel" data-step-panel="2">
          <div class="perf-card-head"><span>Segments</span><span style="display:inline-flex;gap:6px;align-items:center"><span class="perf-card-sub">&lt;14.0s each</span><button type="button" class="perf-btn perf-btn-xs" id="perf-reset-session" title="Clear saved session for this scene">Clear</button></span></div>
          <div class="perf-section">
            <div class="perf-row">
              <button type="button" class="perf-btn perf-btn-sm" id="perf-add-seg">+ Add segment</button>
              <button type="button" class="perf-btn perf-btn-sm" id="perf-autosplit-btn">Auto-split script</button>
            </div>
            <div class="perf-row">
              <button type="button" class="perf-btn perf-btn-sm perf-btn-coral-outline" id="perf-upload-mp3-btn">Upload MP3</button>
              <select id="perf-split-budget" class="perf-grow" title="Auto-split speech budget per segment">
                <option value="8000">Budget 8s</option>
                <option value="10000">Budget 10s</option>
                <option value="12000" selected>Budget 12s</option>
                <option value="13000">Budget 13s</option>
              </select>
            </div>
            <input type="file" id="perf-mp3-input" accept=".mp3,.wav,audio/mpeg,audio/wav" style="display:none">
          </div>
          <div class="perf-drop-hint" id="perf-drop-hint">Drop MP3 here to split by pauses</div>
          <div class="perf-seg-list" id="perf-seg-list"></div>
          <div class="perf-seg-summary" id="perf-seg-summary"></div>
        </section>

        <section class="perf-card perf-monitor-card" id="perf-monitor-panel" data-step-panel="3">
          <div class="perf-mode-strip" id="perf-mode-strip">
            <button type="button" class="perf-mode-btn is-active" data-input-mode="webcam" id="perf-mode-webcam">Webcam acting</button>
            <button type="button" class="perf-mode-btn" data-input-mode="mic" id="perf-mode-mic">Mic dialogue only</button>
            <button type="button" class="perf-mode-btn" data-input-mode="mp3" id="perf-mode-mp3">Upload MP3 / file</button>
            <button type="button" class="perf-mode-btn" data-input-mode="phone" id="perf-mode-phone">Phone camera (QR)</button>
          </div>
          <div class="perf-device-bar" id="perf-device-bar">
            <button type="button" class="perf-btn perf-btn-sm perf-btn-accent" id="perf-enable-cam">Enable camera &amp; mic</button>
            <select id="perf-cam-select" data-role="camera-select" title="Camera device" style="display:none"><option value="">Default camera</option></select>
            <select id="perf-mic-select" data-role="mic-select" title="Microphone device"><option value="">Default microphone</option></select>
            <label class="perf-inline-check"><input type="checkbox" id="perf-mirror" checked> Mirror preview</label>
            <select id="perf-res-select" title="Preview recording resolution">
              <option value="360p">360p</option>
              <option value="540p" selected>540p</option>
              <option value="720p">720p</option>
            </select>
            <label class="perf-inline-check" title="Auto gain control off preserves natural loudness dynamics for acting"><input type="checkbox" id="perf-agc"> Auto gain</label>
          </div>
          <div class="perf-monitor-stage" id="perf-monitor-stage">
            <video id="perf-live-video" class="perf-video is-mirrored" autoplay muted playsinline></video>
            <video id="perf-review-video" class="perf-video is-hidden" controls playsinline></video>
            <audio id="perf-review-audio" class="perf-review-audio is-hidden" controls style="position:absolute;left:10px;right:10px;bottom:12px;width:calc(100% - 20px);z-index:6"></audio>

            <div class="perf-mic-card is-hidden" id="perf-mic-card">
              <div class="perf-mic-ring" id="perf-mic-ring"><svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="#f0a268" stroke-width="2"><rect x="9" y="2" width="6" height="12" rx="3"></rect><path d="M5 10a7 7 0 0 0 14 0M12 17v4"></path></svg></div>
              <strong>Mic dialogue only — audio recording</strong>
              <div class="perf-muted" style="color:#c7cbd4;margin-top:4px">Watch your live mic meter below. Record &lt;14s lines or upload MP3.</div>
            </div>

            <div class="perf-mp3-card is-hidden" id="perf-mp3-card">
              <div class="perf-mp3-name" id="perf-mp3-name">Upload an MP3 or WAV dialogue file</div>
              <canvas id="perf-mp3-wave" class="perf-mp3-wave" width="640" height="120"></canvas>
              <div class="perf-muted" id="perf-mp3-sub" style="color:#c7cbd4;font-size:11px">Anything longer than 14s is split on silence into &lt;15s slices.</div>
              <audio id="perf-mp3-audio" controls class="is-hidden"></audio>
              <div class="perf-mp3-opts" style="flex-direction:row;gap:12px;flex-wrap:wrap;justify-content:center">
                <label><input type="checkbox" id="perf-mp3-webcam"> Record webcam acting over this MP3</label>
                <label title="Default off so MP3 never bleeds into your mic"><input type="checkbox" id="perf-mp3-speakers"> Play MP3 through speakers while recording (use headphones to avoid echo)</label>
              </div>
              <button type="button" class="perf-btn perf-btn-sm" id="perf-mp3-pick-inline">Choose MP3 / WAV file</button>
            </div>

            <div class="perf-phone-card is-hidden" id="perf-phone-card" style="position:relative;z-index:4;background:#f8fafc;color:#0f172a;border-radius:12px;padding:14px;max-width:660px;margin:0 auto;width:calc(100% - 24px)">
              <div style="font-size:13.5px;font-weight:700;margin-bottom:8px;color:#0f172a">Phone camera acting — scan QR to record on your phone</div>
              <div id="perf-phone-widget-mount"></div>
              <div style="font-size:11.5px;color:#475569;margin-top:8px">Phone clips import straight into the selected segment with H.264 ref + silent ref + voice WAV, exactly like webcam takes. Earlier takes are kept.</div>
            </div>

            <div class="perf-permission-card" id="perf-permission-card">
              <h4 id="perf-perm-title">Set up your performance monitor</h4>
              <p id="perf-perm-text">Click Enable camera &amp; mic to start your preview. Choose a quiet, bright room. Your recording stays on this machine.</p>
              <button type="button" class="perf-btn perf-btn-primary" data-act="enable-devices" id="perf-enable-cam-center">Enable camera &amp; mic</button>
            </div>

            <div class="perf-guide-layer" id="perf-guide-layer">
              <div class="perf-guide perf-guide-oval" data-guide="oval">
                <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
                  <ellipse cx="50" cy="46" rx="22" ry="30" fill="none" stroke="rgba(255,214,140,0.92)" stroke-width="0.7" stroke-dasharray="2 1.4"></ellipse>
                  <line x1="24" y1="38" x2="76" y2="38" stroke="rgba(255,214,140,0.85)" stroke-width="0.45" stroke-dasharray="1.5 1.5"></line>
                </svg>
                <span class="perf-guide-oval-label">Face inside oval · eyes on line</span>
              </div>
              <div class="perf-guide perf-guide-grid is-hidden" data-guide="grid"></div>
              <div class="perf-guide perf-guide-lens is-hidden" data-guide="lens"><div class="perf-lens-ring"></div></div>
              <div class="perf-guide perf-guide-safe is-hidden" data-guide="safe"></div>
            </div>

            <div class="perf-prompter-strip" id="perf-prompter-strip" style="font-size:24px"><span id="perf-prompter-text">Ready</span><span class="perf-prompter-next" id="perf-prompter-next"></span></div>
            <div class="perf-countdown is-hidden" id="perf-countdown">3</div>
            <div class="perf-rec-overlay is-hidden" id="perf-rec-overlay">
              <span class="perf-rec-indicator" id="perf-rec-indicator">● REC 0.00s / 14.0s</span>
              <div class="perf-rec-bar"><div class="perf-rec-bar-fill" id="perf-rec-bar-fill"></div></div>
            </div>
          </div>
          <div class="perf-guide-toggles">
            <label class="perf-pill-check"><input type="checkbox" data-guide-toggle="oval" id="perf-guide-oval" checked> Face oval</label>
            <label class="perf-pill-check"><input type="checkbox" data-guide-toggle="grid" id="perf-guide-grid"> Thirds grid</label>
            <label class="perf-pill-check"><input type="checkbox" data-guide-toggle="lens" id="perf-guide-lens"> Lens dot</label>
            <label class="perf-pill-check"><input type="checkbox" data-guide-toggle="safe" id="perf-guide-safe"> Safe frame</label>
            <label class="perf-pill-check"><input type="checkbox" id="perf-clean-preview"> Clean preview</label>
          </div>
          <div class="perf-meter" title="Live microphone level (AGC off by default to preserve acting dynamics)">
            <span class="perf-muted">Mic</span>
            <div class="perf-meter-track"><div class="perf-meter-fill" id="perf-meter-fill"></div></div>
            <div class="perf-meter-clip" id="perf-meter-clip" title="Peak clip indicator"></div>
          </div>
          <div class="perf-transport">
            <button type="button" class="perf-btn perf-btn-primary perf-record-main" id="perf-record-btn" data-recording="false">● Record</button>
            <button type="button" class="perf-btn" id="perf-retake-btn">Retake</button>
            <button type="button" class="perf-btn" id="perf-pause-btn" disabled>Pause</button>
            <button type="button" class="perf-btn" id="perf-keep-next-btn" title="Keep selected take and advance to next segment">Keep &amp; next →</button>
          </div>
          <div class="perf-snap-wrap">
            <button type="button" class="perf-btn perf-btn-sm" id="perf-snap-face">Snapshot face</button>
            <img id="perf-snap-thumb" class="perf-snap-thumb is-hidden" alt="Face snapshot">
            <label class="perf-inline-check" title="Use captured snapshot as &lt;Picture 1&gt; for staging"><input type="checkbox" id="perf-use-snap-face" checked> Use as character face</label>
            <label class="perf-inline-check" title="Attach snapshot JPEG to next import so server saves a face_closeup ref"><input type="checkbox" id="perf-snap-save-ref"> Save face ref on import</label>
            <label class="perf-inline-check" title="Set snapshot as primary face on the selected character when saving face ref"><input type="checkbox" id="perf-primary-face"> Primary</label>
          </div>
          <div id="perf-take-banner"></div>
          <div id="perf-import-status"></div>
          <div class="perf-take-strip" id="perf-take-strip"></div>
        </section>

        <section class="perf-card perf-right-card" id="perf-right-panel" data-step-panel="1">
          <div class="perf-section">
            <div class="perf-section-title">
              <span>Teleprompter</span>
              <span style="display:inline-flex;gap:4px;align-items:center">
                <button type="button" class="perf-btn perf-btn-xs" id="perf-font-dec">A-</button>
                <button type="button" class="perf-btn perf-btn-xs" id="perf-font-inc">A+</button>
                <button type="button" class="perf-btn perf-btn-xs" id="perf-tele-large">Teleprompter large view</button>
              </span>
            </div>
            <div class="perf-tele-box" id="perf-teleprompter-box">Select a segment or write a line below.</div>
          </div>
          <details class="perf-details" open>
            <summary>Script to split (or edit current segment)</summary>
            <textarea id="perf-script-input" rows="4" style="width:100%" placeholder="Paste or type scene dialogue here, then click Auto-split script to split into &lt;15s segments."></textarea>
            <div class="perf-muted" style="margin-top:4px">Auto-split uses this script box. The box below edits only the selected segment's line.</div>
          </details>
          <div class="perf-section">
            <div class="perf-section-title" id="perf-line-label">Line for segment S1</div>
            <textarea id="perf-seg-line-input" rows="3" style="width:100%" placeholder="Dialogue line spoken in this segment (leave blank for silent mouthing)"></textarea>
          </div>
          <div class="perf-section" id="perf-char-section" data-step-panel="1">
            <div class="perf-section-title"><span>Character / face reference</span><span class="perf-lock-badge" id="perf-face-badge">Face locked ✓</span></div>
            <div class="perf-row" style="flex-wrap:nowrap">
              <img id="perf-char-thumb" class="perf-char-thumb" alt="Character face preview">
              <div class="perf-grow">
                <select id="perf-char-select" style="width:100%"><option value="">Choose character…</option></select>
                <div class="perf-row" style="margin-top:5px">
                  <label class="perf-btn perf-btn-xs" for="perf-face-upload" style="cursor:pointer;margin:0">Upload face image</label>
                  <input type="file" id="perf-face-upload" accept="image/*" style="display:none">
                  <button type="button" class="perf-btn perf-btn-xs" id="perf-right-snap-btn">Snapshot face from webcam</button>
                </div>
              </div>
            </div>
            <div id="perf-face-override-row" class="perf-row is-hidden" style="margin-top:5px">
              <span class="perf-muted">Using override face image for &lt;Picture 1&gt;</span>
              <button type="button" class="perf-btn perf-btn-xs" id="perf-clear-face-override">Clear override</button>
            </div>
            <div class="perf-muted" id="perf-face-note"></div>
          </div>
          <div class="perf-section" data-step-panel="1">
            <div class="perf-section-title"><span>Scene / environment plate (optional)</span></div>
            <label class="perf-inline-check"><input type="checkbox" id="perf-attach-scene"> Attach scene plate as &lt;Picture 2&gt;</label>
            <div class="perf-row" style="margin-top:5px">
              <select id="perf-location-select" class="perf-grow"><option value="">Choose location…</option></select>
              <select id="perf-scene-plate-select" class="perf-grow"><option value="">Plate…</option></select>
            </div>
            <div class="perf-muted" id="perf-scene-plate-note">Omit scene plate unless an environment reference is needed.</div>
          </div>
          <div class="perf-section">
            <div class="perf-section-title">Acting direction</div>
            <div class="perf-chips" id="perf-note-chips">
              <button type="button" class="perf-chip" data-note-preset="restrained">restrained</button>
              <button type="button" class="perf-chip" data-note-preset="warm smile">warm smile</button>
              <button type="button" class="perf-chip" data-note-preset="nervous pause">nervous pause</button>
              <button type="button" class="perf-chip" data-note-preset="tense jaw">tense jaw</button>
              <button type="button" class="perf-chip" data-note-preset="soft whisper">soft whisper</button>
              <button type="button" class="perf-chip" data-note-preset="surprised double-take">surprised double-take</button>
            </div>
            <input type="text" id="perf-acting-note" style="width:100%" placeholder="Acting note (e.g. hold eye contact, then look away)">
            <input type="text" id="perf-camera-phrase" style="width:100%;margin-top:5px" placeholder="Camera phrase (default: steady medium close-up…)">
          </div>
          <details class="perf-details" open>
            <summary>Pairing &amp; voice</summary>
            <div class="perf-pair-radios">
              <label><input type="radio" name="perf-pair-mode" value="separate" id="perf-pair-separate" checked> Separate video + voice refs (default)</label>
              <label><input type="radio" name="perf-pair-mode" value="paired" id="perf-pair-paired"> Paired video soundtrack (A/B)</label>
            </div>
            <div class="perf-row">
              <label for="perf-voice-mode" style="white-space:nowrap">Final voice track</label>
              <select id="perf-voice-mode" class="perf-grow">
                <option value="original">Original recorded / uploaded voice</option>
                <option value="h3_native">H3 native voice</option>
              </select>
            </div>
            <div class="perf-chips" id="perf-tag-legend"></div>
            <div class="perf-muted" id="perf-pair-note"></div>
          </details>
          <details class="perf-details">
            <summary>Prompt preview (auto-built)</summary>
            <textarea id="perf-prompt-preview" rows="5" style="width:100%;font-size:11.5px" placeholder="Auto-built H3 prompt with deterministic tags"></textarea>
            <div class="perf-row" style="margin-top:4px">
              <button type="button" class="perf-btn perf-btn-xs" id="perf-reset-prompt">Reset to auto-built</button>
            </div>
          </details>
          <div class="perf-section">
            <p class="perf-note">Runs on MiniMax H3 Omni Reference (h3-pod-ref-video) on your RunPod GPU pod. Requires RunPod key + H3 video terms; first use downloads ~22.9 GB extra ref2va weights to the shared volume.</p>
            <div class="perf-muted" id="perf-shot-info" style="margin-top:5px"></div>
          </div>
        </section>
      </div>

      <section class="perf-card perf-timeline" id="perf-timeline-card">
        <div class="perf-tl-head">
          <div class="perf-tl-title">Segment timeline · each clip &lt;15s<span class="perf-tl-totals" id="perf-tl-totals"></span></div>
          <div class="perf-tl-controls">
            <button type="button" class="perf-btn perf-btn-xs" id="perf-snap-pauses" title="Snap MP3 slice boundaries to nearby silence pauses (±0.6s)">Snap to pauses</button>
            <button type="button" class="perf-btn perf-btn-xs" id="perf-tl-zoom-out" title="Zoom out">-</button>
            <button type="button" class="perf-btn perf-btn-xs" id="perf-tl-zoom-fit">Fit</button>
            <button type="button" class="perf-btn perf-btn-xs" id="perf-tl-zoom-in" title="Zoom in">+</button>
          </div>
        </div>
        <div id="perf-timeline-host"></div>
      </section>

      <div class="perf-footer">
        <div class="perf-instruction-bar" id="perf-instruction" data-role="instruction"></div>
        <div class="perf-footer-actions">
          <button type="button" class="perf-btn" id="perf-save-btn">Save session</button>
          <button type="button" class="perf-btn perf-btn-coral-outline" id="perf-stage-selected-btn">Stage selected segment</button>
          <button type="button" class="perf-btn perf-btn-accent" id="perf-stage-all-btn">Stage ALL kept segments ▸</button>
        </div>
      </div>
    </div>
  `;
  document.body.appendChild(rootEl);

  const $ = (id) => rootEl.querySelector('#' + id);
  const els = {
    liveVideo: $('perf-live-video'), reviewVideo: $('perf-review-video'), reviewAudio: $('perf-review-audio'),
    micCard: $('perf-mic-card'), mp3Card: $('perf-mp3-card'), permCard: $('perf-permission-card'), phoneCard: $('perf-phone-card'),
    guideLayer: $('perf-guide-layer'), prompter: $('perf-prompter-strip'), prompterText: $('perf-prompter-text'), prompterNext: $('perf-prompter-next'),
    countdown: $('perf-countdown'), recOverlay: $('perf-rec-overlay'), recIndicator: $('perf-rec-indicator'), recBar: $('perf-rec-bar-fill'),
    meterFill: $('perf-meter-fill'), meterClip: $('perf-meter-clip'),
    recordBtn: $('perf-record-btn'), retakeBtn: $('perf-retake-btn'), pauseBtn: $('perf-pause-btn'),
    takeBanner: $('perf-take-banner'), importStatus: $('perf-import-status'), takeStrip: $('perf-take-strip'),
    segList: $('perf-seg-list'), segSummary: $('perf-seg-summary'), scriptInput: $('perf-script-input'), segLineInput: $('perf-seg-line-input'),
    lineLabel: $('perf-line-label'), charSelect: $('perf-char-select'), charThumb: $('perf-char-thumb'), faceBadge: $('perf-face-badge'), faceNote: $('perf-face-note'),
    teleBox: $('perf-teleprompter-box'), tagLegend: $('perf-tag-legend'), pairNote: $('perf-pair-note'), voiceModeSel: $('perf-voice-mode'),
    actingNote: $('perf-acting-note'), cameraPhrase: $('perf-camera-phrase'), promptPreview: $('perf-prompt-preview'),
    instruction: $('perf-instruction'), stepBannerText: $('perf-step-banner-text'), tlHost: $('perf-timeline-host'), tlTotals: $('perf-tl-totals'),
    stageAllBtn: $('perf-stage-all-btn'), savePill: $('perf-save-pill'),
  };
  let phoneWidgetCtl = null;

  function makeObjectUrl(blob) {
    const u = URL.createObjectURL(blob);
    objectUrls.add(u);
    return u;
  }

  function getSelectedSegment() {
    return state.segments.find(s => s.id === state.selectedId) || null;
  }

  function activeTake(seg) {
    if (!seg || !seg.takes || !seg.takes.length) return null;
    return seg.takes.find(t => t.localId === seg.selectedTakeId) || seg.takes[seg.takes.length - 1];
  }

  function characterById(id) { return state.characters.find(c => c.id === id) || null; }

  function selectedCharacterName() {
    const c = characterById(state.selectedCharId);
    return c ? c.name : (state.segments[0] && state.segments[0].speaker) || 'Character';
  }

  function baseCharFaceUrl(c) {
    if (!c) return '';
    if (c.face_path) return mediaUrl(c.face_path);
    if (c._faceRefPath) return mediaUrl(c._faceRefPath);
    return c.sheet_path ? mediaUrl(c.sheet_path) : '';
  }

  function currentCharImageUrl() {
    if (state.faceOverrideUrl) return state.faceOverrideUrl;
    return baseCharFaceUrl(characterById(state.selectedCharId));
  }

  function recomputeSceneStarts() {
    let cursor = 0;
    state.segments.forEach((s, i) => {
      s.order = i;
      s.label = 'S' + (i + 1);
      s.sceneStartMs = cursor;
      cursor += segmentDurationMs(s);
    });
  }

  function estimateTargetMs(text) {
    return Math.round(clampNum(estimateSpeechMs(text || ''), 1600, 12000));
  }

  function newSegment(text = '', extra = {}) {
    return Object.assign({
      id: uid('seg'),
      order: state.segments.length,
      label: 'S' + (state.segments.length + 1),
      text: text || '',
      speaker: '',
      characterId: state.selectedCharId || '',
      shotId: state.shotId || '',
      targetMs: estimateTargetMs(text),
      sceneStartMs: 0,
      plannedInMs: 0,
      plannedOutMs: estimateTargetMs(text),
      sliceLenMs: 0,
      trimInMs: 0,
      trimOutMs: 0,
      recorded: false,
      trimmed: false,
      isMp3Slice: false,
      sliceVoiceWavUrl: '',
      actingNote: '',
      cameraPhrase: '',
      promptOverride: '',
      stagedGenId: '',
      status: 'pending',
      selectedTakeId: '',
      takes: [],
    }, extra);
  }

  function isTrimLocked(seg, take = activeTake(seg)) {
    if (!seg || !take) return false;
    if (seg.isMp3Slice) return !state.mp3B64;
    return !take.sourceBlob;
  }

  function trimMaxDurFor(seg, take = activeTake(seg)) {
    if (!seg) return 1000;
    if (seg.isMp3Slice) return Math.max(500, seg.sliceLenMs || seg.targetMs || 1000);
    const d = take ? (take.sourceBlob ? (take.durationMs || take.importedDurationMs || 14000) : (take.durationMs || take.importedDurationMs || 5000)) : 5000;
    return Math.max(500, Math.round(d));
  }

  function resolveSegmentMedia(seg) {
    const t = activeTake(seg);
    const hasVideo = !!(t && t.videoUrl);
    const voiceWavUrl = (seg && seg.sliceVoiceWavUrl) || (t ? t.voiceWavUrl : '') || '';
    const perfVideoUrl = hasVideo
      ? (state.pairingMode === 'separate' ? (t.silentVideoUrl || t.videoUrl) : t.videoUrl)
      : '';
    const charImageUrl = currentCharImageUrl();
    const sceneImageUrl = state.hasScene ? state.sceneImageUrl : '';
    const durMs = segmentDurationMs(seg);
    let originalAudioUrl = '';
    if (state.pairingMode === 'separate') {
      if (seg && seg.sliceVoiceWavUrl) originalAudioUrl = seg.sliceVoiceWavUrl;
      else if (hasVideo && t.hasAudio) originalAudioUrl = t.videoUrl;
      else originalAudioUrl = voiceWavUrl;
    }
    return { t, hasVideo, voiceWavUrl, perfVideoUrl, charImageUrl, sceneImageUrl, durMs, originalAudioUrl };
  }

  function segmentStageValidation(seg) {
    const m = resolveSegmentMedia(seg);
    const item = buildActingStageItem({
      projectId: state.projectId, sceneId: state.sceneId, shotId: seg.shotId || state.shotId || '',
      aspectRatio: state.aspectRatio, resolution: state.resolution,
      characterName: selectedCharacterName(), charImageUrl: m.charImageUrl,
      sceneImageUrl: m.sceneImageUrl, perfVideoUrl: m.perfVideoUrl,
      voiceWavUrl: m.voiceWavUrl, originalAudioUrl: m.originalAudioUrl,
      mode: state.pairingMode, voiceMode: state.voiceMode,
      targetMs: m.durMs, dialogue: seg.text || '', cameraPhrase: seg.cameraPhrase || state.cameraPhrase,
      note: seg.actingNote || '',
    });
    const ready = !!m.t && m.t.status === 'ready' && !!m.voiceWavUrl && !segHasImporting(seg);
    const v = validateSegment(seg, {
      durationMs: m.durMs, charImageUrl: m.charImageUrl, ready, refs: item.refs,
    });
    const errors = v.errors.slice();
    if (segHasImporting(seg)) {
      const e = 'Take is still importing — wait for import to finish';
      if (!errors.includes(e)) errors.push(e);
    }
    if (m.hasVideo && state.pairingMode === 'separate' && m.voiceWavUrl && m.t && !m.t.voiceWavUrl && !seg.sliceVoiceWavUrl) {
      errors.push('Take has no dialogue voice WAV');
    }
    if (state.pairingMode === 'separate' && state.voiceMode === 'original' && !m.originalAudioUrl) {
      errors.push('Original voice mux needs an uploaded voice/audio file or recorded audio — choose H3 native voice or record with mic');
    }
    if (state.hasScene && !state.sceneImageUrl) {
      errors.push('Attach scene plate is checked but no scene plate is selected — pick a scene plate or uncheck it');
    }
    return { ok: errors.length === 0, errors, warnings: v.warnings, item, media: m };
  }

  function segHasImporting(seg) {
    if (!seg) return false;
    return (seg.takes || []).some(t => t.status === 'importing');
  }

  function buildAutoPromptFor(seg) {
    const m = resolveSegmentMedia(seg);
    return buildActingPrompt({
      characterName: selectedCharacterName(), dialogue: seg.text || '',
      hasScene: !!m.sceneImageUrl, hasVideo: m.hasVideo,
      mode: state.pairingMode, cameraPhrase: seg.cameraPhrase || state.cameraPhrase,
      note: seg.actingNote || '',
    });
  }

  function setInstruction(text) {
    if (!text || state.destroyed) return;
    if (els.instruction.textContent !== text) els.instruction.textContent = text;
    state.lastInstruction = text;
  }

  const STEP_HINTS = {
    1: 'Choose camera and microphone, pick your character face ref, and optionally attach a scene plate. Sit facing a light source — window light on your face, not behind you.',
    2: 'Write or paste your dialogue script and click Auto-split script. Keep each segment under 14.0s so every reference and output stays strictly under 15s.',
    3: 'Keep your face inside the oval with eyes on the dashed line, look toward the lens dot, and record or Retake. Recording auto-stops at 14.0s.',
    4: 'Trim out dead air before your first word so lip-sync starts on frame 1. Choose the best take chip, then Play kept range to check timing.',
    5: 'Stage on h3-pod-ref-video: <Picture 1> identity · <Video 1> your face/motion · <Audio 1> your voice timing. Separate mode keeps your original voice via local mux.',
  };

  function setFocusStep(n, scrollInto = false) {
    state.focusStep = clampNum(n, 1, 5);
    rootEl.querySelectorAll('.perf-step').forEach(btn => {
      btn.classList.toggle('is-active', Number(btn.getAttribute('data-step')) === state.focusStep);
    });
    const tag = rootEl.querySelector('#perf-step-banner .perf-step-banner-tag');
    if (tag) tag.textContent = 'Step ' + state.focusStep;
    els.stepBannerText.textContent = STEP_HINTS[state.focusStep] || '';
    rootEl.querySelectorAll('[data-step-panel]').forEach(p => {
      p.classList.toggle('perf-panel-focus', Number(p.getAttribute('data-step-panel')) === state.focusStep);
    });
    if (scrollInto) {
      const target = state.focusStep === 1 ? $('perf-char-section') : rootEl.querySelector(`[data-step-panel="${state.focusStep}"]`);
      if (target && window.innerWidth <= 960) target.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }

  function statusPillFor(seg) {
    const dur = segmentDurationMs(seg);
    if (dur > PERF_MAX_MS) return { text: '! Over 14s', cls: 'st-err' };
    if (seg.status === 'countdown' || seg.status === 'recording') return { text: 'Recording', cls: 'st-rec' };
    if (seg.status === 'importing' || segHasImporting(seg)) return { text: 'Importing…', cls: 'st-busy' };
    if (seg.status === 'error') return { text: 'Import failed', cls: 'st-err' };
    if (seg.status === 'staged') return { text: 'Staged', cls: 'st-staged' };
    const t = activeTake(seg);
    if (seg.sliceVoiceWavUrl || (t && t.status === 'ready' && (t.videoUrl || t.voiceWavUrl))) return { text: 'Take ✓', cls: 'st-ready' };
    return { text: 'Estimated', cls: '' };
  }

  function renderSegmentsList() {
    const html = state.segments.map((s, i) => {
      const isSel = s.id === state.selectedId;
      const dur = segmentDurationMs(s);
      const over = dur > PERF_MAX_MS;
      const pill = statusPillFor(s);
      const next = state.segments[i + 1];
      const combined = dur + (next ? segmentDurationMs(next) : 0);
      const mergeTitle = !next ? 'No next segment'
        : combined > 14000 ? `Merged length ${fmtS(combined)}s exceeds 14.0s hard cap`
          : combined > 12000 ? `Merged length ${fmtS(combined)}s exceeds the 12.0s merge target (14.0s hard cap)`
            : 'Merge with next segment';
      const canMerge = !!next && combined <= 12000;
      return `<div class="perf-seg-row${isSel ? ' is-selected' : ''}${over ? ' is-over' : ''}" data-seg-id="${esc(s.id)}" data-index="${i}">
        <div class="perf-seg-row-top">
          <span class="perf-seg-badge">${esc(s.label)}</span>
          <span class="perf-seg-pill ${pill.cls}">${pill.text}</span>
          <span class="perf-seg-dur">${fmtS(dur)}s</span>
          <span class="perf-under-badge${over ? ' over' : ''}">${over ? '! Split' : '&lt;15s'}</span>
        </div>
        <div class="perf-seg-text">${esc((s.text || (s.isMp3Slice ? 'MP3 audio slice' : 'Silent performance')).slice(0, 90))}</div>
        <div class="perf-seg-actions">
          <button type="button" class="perf-btn perf-btn-xs" data-seg-act="split" data-seg-id="${esc(s.id)}" title="Split at midpoint into halves ≥0.5s"${dur < 1000 ? ' disabled' : ''}>Split</button>
          <button type="button" class="perf-btn perf-btn-xs" data-seg-act="merge" data-seg-id="${esc(s.id)}" title="${esc(mergeTitle)}"${canMerge ? '' : ' disabled'}>Merge next</button>
          <button type="button" class="perf-btn perf-btn-xs" data-seg-act="del" data-seg-id="${esc(s.id)}" title="Remove segment (server takes stay on canvas)">×</button>
        </div>
      </div>`;
    }).join('');
    const nextListHtml = html || '<div class="perf-muted" style="padding:10px 4px">No segments yet — add one, paste a script and Auto-split, or Upload MP3.</div>';
    if (els.segList.innerHTML !== nextListHtml) els.segList.innerHTML = nextListHtml;
    const totalMs = state.segments.reduce((acc, s) => acc + segmentDurationMs(s), 0);
    els.segSummary.textContent = `${state.segments.length} segment${state.segments.length === 1 ? '' : 's'} · planned total ${fmtS(totalMs)}s`;
    els.tlTotals.textContent = `Total scene ${fmtS(totalMs)}s · ${state.segments.length} segment${state.segments.length === 1 ? '' : 's'}`;
  }

  function tagSummaryText(seg) {
    if (!seg) return '';
    const m = resolveSegmentMedia(seg);
    const parts = ['<Picture 1> face'];
    if (m.sceneImageUrl) parts.push('<Picture 2> scene');
    if (m.perfVideoUrl) parts.push('<Video 1> perf');
    if (state.pairingMode !== 'paired' || !m.hasVideo) parts.push('<Audio 1> voice');
    else parts.push('<Audio 1> soundtrack');
    return parts.join(' · ');
  }

  function renderTagLegend() {
    const seg = getSelectedSegment();
    const m = seg ? resolveSegmentMedia(seg) : { sceneImageUrl: state.hasScene ? state.sceneImageUrl : '', hasVideo: false };
    const chips = [
      '<span class="perf-tag-chip">&lt;Picture 1&gt; = face</span>',
      m.sceneImageUrl ? '<span class="perf-tag-chip">&lt;Picture 2&gt; = scene</span>' : '',
      m.hasVideo ? `<span class="perf-tag-chip video">&lt;Video 1&gt; = perf (${state.pairingMode === 'separate' ? 'silent ref' : 'with soundtrack'})</span>` : '',
      state.pairingMode === 'paired' && m.hasVideo
        ? '<span class="perf-tag-chip audio">&lt;Audio 1&gt; = soundtrack of &lt;Video 1&gt;</span>'
        : '<span class="perf-tag-chip audio">&lt;Audio 1&gt; = dialogue voice</span>',
    ].filter(Boolean).join('');
    els.tagLegend.innerHTML = chips;
    els.voiceModeSel.disabled = state.pairingMode === 'paired';
    $('perf-pair-separate').checked = state.pairingMode === 'separate';
    $('perf-pair-paired').checked = state.pairingMode === 'paired';
    els.pairNote.textContent = state.pairingMode === 'paired'
      ? 'Paired soundtrack uses master MP4 with audio and forces H3 native voice (voice_mode = h3_native).'
      : 'Separate mode attaches silent MP4 video ref plus standalone voice WAV so <Audio 1> is always your dialogue voice.';
  }

  function applyGuideVisibility() {
    rootEl.querySelectorAll('.perf-guide[data-guide]').forEach(el => {
      const k = el.getAttribute('data-guide');
      const visible = !state.cleanPreview && !!state.guides[k];
      el.classList.toggle('is-hidden', !visible);
    });
    rootEl.querySelectorAll('[data-guide-toggle]').forEach(inp => {
      const k = inp.getAttribute('data-guide-toggle');
      inp.checked = !!state.guides[k];
    });
    $('perf-clean-preview').checked = !!state.cleanPreview;
  }

  function drawMp3Wave() {
    const canvas = $('perf-mp3-wave');
    if (!canvas || !canvas.getContext) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const w = canvas.width, h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(255,255,255,0.32)';
    if (state.mp3Peaks && state.mp3Peaks.length) {
      const n = state.mp3Peaks.length;
      for (let x = 0; x < w; x += 2) {
        const v = state.mp3Peaks[Math.min(n - 1, Math.floor((x / w) * n))] || 0;
        const bh = Math.max(2, v * (h - 14));
        ctx.fillRect(x, (h - bh) / 2, 1.4, bh);
      }
      ctx.strokeStyle = '#f0a268';
      ctx.lineWidth = 1.5;
      for (const s of state.segments) {
        if (!s.isMp3Slice || !s.plannedInMs) continue;
        const x = (s.plannedInMs / (state.mp3DurationMs || 1)) * w;
        ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
      }
    }
  }

  function renderRightPanel() {
    const seg = getSelectedSegment();
    const idx = seg ? state.segments.indexOf(seg) : -1;
    els.lineLabel.textContent = seg ? `Line for segment ${seg.label}` : 'Line for segment (none selected)';
    if (document.activeElement !== els.segLineInput) els.segLineInput.value = seg ? (seg.text || '') : '';
    els.segLineInput.disabled = !seg;
    if (document.activeElement !== els.scriptInput) els.scriptInput.value = state.scriptText || '';
    $('perf-split-budget').value = String(state.splitBudgetMs);

    const emptyLineText = (seg && (seg.isMp3Slice || state.inputMode === 'mp3')) ? 'MP3 dialogue slice — match lip movement to the voice in <Audio 1>' : 'Silent facial performance — no spoken line.';
    const text = seg ? (seg.text || emptyLineText) : 'Select or add a segment to show its line on the teleprompter.';
    els.teleBox.textContent = text;
    els.teleBox.style.fontSize = Math.round(state.teleprompterFont * 0.82) + 'px';
    els.teleBox.classList.toggle('is-large', !!state.teleprompterLarge);
    $('perf-tele-large').classList.toggle('is-active', !!state.teleprompterLarge);
    els.prompter.style.fontSize = state.teleprompterFont + 'px';
    els.prompter.classList.toggle('is-large', !!state.teleprompterLarge);
    els.prompterText.textContent = text;
    const nextSeg = idx >= 0 ? state.segments[idx + 1] : null;
    els.prompterNext.textContent = nextSeg && nextSeg.text ? 'Next: ' + nextSeg.text.slice(0, 80) : '';
    els.prompterNext.style.display = nextSeg && nextSeg.text ? '' : 'none';

    if (document.activeElement !== els.actingNote) els.actingNote.value = seg ? (seg.actingNote || '') : '';
    if (document.activeElement !== els.cameraPhrase) els.cameraPhrase.value = seg ? (seg.cameraPhrase || '') : state.cameraPhrase || '';

    // Character controls
    const charsHtml = '<option value="">Choose character…</option>' + state.characters.map(c => {
      const label = c.name + (!c.face_path && !c._faceRefPath ? (c.sheet_path ? ' (sheet only)' : ' (no face ref)') : '');
      return `<option value="${esc(c.id)}"${c.id === state.selectedCharId ? ' selected' : ''}>${esc(label)}</option>`;
    }).join('');
    if (els.charSelect.innerHTML !== charsHtml) els.charSelect.innerHTML = charsHtml;
    els.charSelect.value = state.selectedCharId || '';

    const c = characterById(state.selectedCharId);
    const faceUrl = currentCharImageUrl();
    if (faceUrl) {
      els.charThumb.src = faceUrl;
      els.charThumb.classList.remove('is-missing');
      els.faceBadge.textContent = state.faceOverrideUrl ? 'Face override ✓' : (c && c.face_path ? 'Face locked ✓' : 'Face ref ✓');
      els.faceBadge.classList.remove('warn');
      els.faceNote.textContent = (!state.faceOverrideUrl && c && !c.face_path && c.sheet_path)
        ? 'Multi-panel sheet fallback — upload or snapshot a single face close-up for stronger identity.'
        : (state.faceOverrideUrl ? 'Override image will be attached as <Picture 1> (role: character).' : (c ? c.name : ''));
    } else {
      els.charThumb.removeAttribute('src');
      els.charThumb.classList.add('is-missing');
      els.faceBadge.textContent = 'No face ref';
      els.faceBadge.classList.add('warn');
      els.faceNote.textContent = 'Choose a character with a face ref, or upload/snapshot a face.';
    }
    $('perf-face-override-row').classList.toggle('is-hidden', !state.faceOverrideUrl);

    // Scene controls
    $('perf-attach-scene').checked = !!state.hasScene;
    const locHtml = '<option value="">Choose location…</option>' + state.locations.map(l => `<option value="${esc(l.id)}"${l.id === state.sceneLocId ? ' selected' : ''}>${esc(l.name)}</option>`).join('');
    if ($('perf-location-select').innerHTML !== locHtml) $('perf-location-select').innerHTML = locHtml;
    const plateHtml = '<option value="">Plate…</option>' + state.scenePlates.map(p => `<option value="${esc(p.id)}"${state.sceneImageUrl && mediaUrl(p.asset_path) === state.sceneImageUrl ? ' selected' : ''}>${esc((p.angle_code === 'master_clean' ? 'Master · ' : '') + (p.label || p.time_of_day || p.angle_code))}</option>`).join('');
    if ($('perf-scene-plate-select').innerHTML !== plateHtml) $('perf-scene-plate-select').innerHTML = plateHtml;
    $('perf-scene-plate-note').textContent = state.hasScene
      ? (state.sceneImageUrl ? 'Scene plate attached as <Picture 2> (role: scene).' : 'Pick a location and master plate — required when scene plate is attached.')
      : 'Omit scene plate unless an environment reference is needed.';

    const autoPrompt = seg ? buildAutoPromptFor(seg) : '';
    const shownPrompt = seg ? (seg.promptOverride || autoPrompt) : '';
    if (document.activeElement !== els.promptPreview) els.promptPreview.value = shownPrompt;

    els.stageAllBtn.textContent = `Stage ALL kept segments (${state.segments.filter(s => !segmentStageValidation(s).errors.length).length}) ▸`;
    $('perf-shot-info').textContent = state.shotId ? `Linked to shot ${state.shotId} (generated candidates placed with in_use = 0 until selected).` : 'Free staged cards on scene canvas — no shot slot overwritten.';
  }

  function renderTakesAndReview() {
    const seg = getSelectedSegment();
    const t = activeTake(seg);
    const chips = seg && seg.takes.length ? seg.takes.map(tk => {
      const isSel = tk.localId === (seg.selectedTakeId || (activeTake(seg) && activeTake(seg).localId));
      const stTxt = tk.status === 'importing' ? 'Importing…' : tk.status === 'error' ? 'Import failed' : '✓ Ready';
      const durTxt = tk.durationMs ? fmtS(tk.importedDurationMs || tk.durationMs, 1) + 's' : '';
      return `<span class="perf-take-chip${isSel ? ' is-selected' : ''}" data-take-local="${esc(tk.localId)}" role="button" tabindex="0">
        ${isSel ? '<span class="perf-star">★</span>' : ''}<strong>${esc(tk.label)}</strong><span>${durTxt}</span>
        <span class="perf-take-state">${stTxt}</span><button type="button" class="perf-take-del" data-remove-take="${esc(tk.localId)}" title="Detach take from this segment (never deletes server take)">×</button>
      </span>`;
    }).join('') : '<span class="perf-muted" style="font-size:11px">No takes yet — press Record (or Retake to keep earlier takes).</span>';
    if (els.takeStrip.innerHTML !== chips) els.takeStrip.innerHTML = chips;

    els.retakeBtn.disabled = !seg || !seg.takes.length;
    els.pauseBtn.disabled = !state.recording;
    els.pauseBtn.textContent = state.paused ? 'Resume' : 'Pause';
    els.recordBtn.classList.toggle('is-recording', state.recording);
    els.recordBtn.setAttribute('data-recording', state.recording ? 'true' : 'false');
    els.recordBtn.textContent = state.recording ? '■ Stop' : '● Record';
    $('perf-pause-btn').textContent = state.paused ? 'Resume' : 'Pause';

    // Banners & import status
    let banner = '';
    const curInstrSeg = seg;
    const curTake = activeTake(seg);
    if (curTake && curTake.status === 'error') {
      banner = `<div class="perf-banner perf-banner-err" id="perf-take-err-banner">Import failed: ${esc(curTake.error || 'server error')} <button type="button" class="perf-btn perf-btn-xs" id="perf-retry-import-btn">Retry import</button></div>`;
    } else if (curTake && curTake.status === 'ready' && curTake.videoUrl && !curTake.hasAudio && !curInstrSeg.sliceVoiceWavUrl) {
      banner = `<div class="perf-banner" id="perf-no-audio-banner">No microphone audio was captured in this take — record with mic or attach/upload MP3 dialogue so &lt;Audio 1&gt; has voice timing. <button type="button" class="perf-btn perf-btn-xs" id="perf-take-upload-mp3">Upload MP3 for voice</button></div>`;
    } else if (state.cameraOnlyNoMic && state.stream) {
      banner = `<div class="perf-banner">Camera-only mode (no microphone in stream) — upload MP3 voice later or switch input mode.</div>`;
    }
    if (els.takeBanner.innerHTML !== banner) els.takeBanner.innerHTML = banner;

    const importing = state.segments.some(s => segHasImporting(s));
    const impHtml = importing
      ? `<div class="perf-import-status" data-role="import-status"><span>Importing &amp; aligning 24fps MP4 + voice WAV…</span><div class="perf-progress-indet"></div></div>`
      : '';
    if (els.importStatus.innerHTML !== impHtml) els.importStatus.innerHTML = impHtml;

    // Review vs live elements
    const showReview = !!(state.reviewOpen && curTake && !state.recording && state.countdown === 0);
    const takeSrc = curTake ? (curTake.objectUrl || (curTake.isAudioOnly || curTake.isMp3Slice ? curTake.voiceWavUrl : curTake.videoUrl) || '') : '';
    const isAudioReview = curTake && !curTake.videoUrl && (curTake.isAudioOnly || curTake.isMp3Slice || !curTake.objectUrl || curTake.objectUrl === curTake.voiceWavUrl);
    const audioOnlyTake = curTake && !curTake.videoUrl && (curTake.isAudioOnly || curTake.isMp3Slice);

    if (showReview && curTake && (curTake.objectUrl || curTake.videoUrl) && !audioOnlyTake) {
      const key = curTake.localId + '|' + (curTake.objectUrl || curTake.videoUrl);
      if (els.reviewLoadedKey !== key) {
        els.reviewVideo.src = curTake.objectUrl || curTake.videoUrl;
        state.reviewLoadedKey = key;
      }
      els.reviewVideo.classList.remove('is-hidden');
      els.liveVideo.classList.add('is-hidden');
      els.reviewAudio.classList.add('is-hidden');
      els.permCard.classList.add('is-hidden');
      els.micCard.classList.add('is-hidden');
      els.mp3Card.classList.add('is-hidden');
    } else if (showReview && curTake && audioOnlyTake && takeSrc) {
      const key = 'aud|' + curTake.localId + '|' + takeSrc;
      if (els.reviewLoadedKey !== key) {
        els.reviewAudio.src = takeSrc;
        state.reviewLoadedKey = key;
      }
      els.reviewAudio.classList.remove('is-hidden');
      els.reviewVideo.classList.add('is-hidden');
      els.liveVideo.classList.add('is-hidden');
      els.micCard.classList.remove('is-hidden');
      els.mp3Card.classList.add('is-hidden');
      els.permCard.classList.add('is-hidden');
      els.phoneCard.classList.add('is-hidden');
    } else {
      if (!els.reviewVideo.classList.contains('is-hidden')) { try { els.reviewVideo.pause(); } catch (_) {} }
      if (!els.reviewAudio.classList.contains('is-hidden')) { try { els.reviewAudio.pause(); } catch (_) {} }
      els.reviewVideo.classList.add('is-hidden');
      els.reviewAudio.classList.add('is-hidden');
      els.liveVideo.classList.remove('is-hidden');

      const isPhoneMode = state.inputMode === 'phone';
      const mp3ModePure = state.inputMode === 'mp3' && !state.takeModeVideoOnMp3;
      const micVisualOnly = !isPhoneMode && (state.inputMode === 'mic' || (state.cameraOnlyNoMic && !state.stream));
      els.mp3Card.classList.toggle('is-hidden', !mp3ModePure);
      els.micCard.classList.toggle('is-hidden', !(state.inputMode === 'mic' || micVisualOnly));
      els.phoneCard.classList.toggle('is-hidden', !isPhoneMode);
      els.liveVideo.classList.toggle('is-hidden', isPhoneMode);

      const needPerm = !isPhoneMode && !state.stream && !(state.inputMode === 'mp3' && !state.takeModeVideoOnMp3);
      els.permCard.classList.toggle('is-hidden', !needPerm);
      if (state.inputMode === 'mic') {
        $('perf-perm-title').textContent = 'Microphone dialogue capture';
        $('perf-perm-text').textContent = 'Click Enable microphone to grant mic access. Audio-only takes are recorded live from your microphone.';
      } else if (state.inputMode === 'mp3') {
        $('perf-perm-title').textContent = 'Record webcam acting over MP3';
        $('perf-perm-text').textContent = 'Enable webcam to act along with the selected MP3 slice. Keep "Play MP3 through speakers" off to prevent echo in your mic.';
      } else {
        $('perf-perm-title').textContent = 'Set up your performance monitor';
        $('perf-perm-text').textContent = 'Click Enable camera & mic to start your preview. Choose a quiet, bright room. Your recording stays on this machine.';
      }
    }

    els.liveVideo.classList.toggle('is-mirrored', !!state.mirrorPreview);
    $('perf-mp3-name').textContent = state.mp3Name ? `${state.mp3Name} (${fmtS(state.mp3DurationMs)}s)` : (state.segments.some(s => s.isMp3Slice) ? 'MP3 slices restored — re-upload MP3 to trim or re-slice' : 'Upload an MP3 or WAV dialogue file');
    $('perf-mp3-webcam').checked = !!state.takeModeVideoOnMp3;
    $('perf-mp3-speakers').checked = !!state.playMp3Speakers;
    const overlayCardsShown = !els.mp3Card.classList.contains('is-hidden') || showReview || !els.micCard.classList.contains('is-hidden') || !els.permCard.classList.contains('is-hidden') || (state.inputMode === 'phone' && !els.phoneCard.classList.contains('is-hidden'));
    els.guideLayer.classList.toggle('is-hidden', overlayCardsShown);
    els.prompter.classList.toggle('is-hidden', overlayCardsShown);
    drawMp3Wave();

    // Mode buttons & labels
    rootEl.querySelectorAll('.perf-mode-btn').forEach(btn => {
      btn.classList.toggle('is-active', btn.getAttribute('data-input-mode') === state.inputMode);
    });
    $('perf-enable-cam').textContent = state.stream
      ? (state.inputMode === 'mic' ? 'Mic on ✓ (restart)' : 'Camera & mic on ✓ (restart)')
      : (state.inputMode === 'mic' ? 'Enable microphone' : 'Enable camera & mic');
    $('perf-enable-cam-center').textContent = state.inputMode === 'mic' ? 'Enable microphone' : 'Enable camera & mic';
    $('perf-device-bar').classList.toggle('is-hidden', state.inputMode === 'phone' || (state.inputMode === 'mp3' && !state.takeModeVideoOnMp3 && !state.stream));
    $('perf-pause-btn').classList.toggle('is-active', state.paused);
    $('perf-pause-btn').title = state.paused ? 'Resume recording (R stops)' : 'Pause recording';
    els.snapThumbUpdate();
    if (state.inputMode === 'phone' && !phoneWidgetCtl) ensurePhoneWidget();
    else if (state.inputMode !== 'phone' && phoneWidgetCtl) { phoneWidgetCtl.dispose(); phoneWidgetCtl = null; }
  }

  function ensurePhoneWidget() {
    const host = $('perf-phone-widget-mount');
    if (!host || phoneWidgetCtl) return;
    phoneWidgetCtl = createPhoneCamSessionWidget({
      kind: 'performance',
      mount: host,
      onVideo: (url, info) => importPhoneVideoIntoSegment(url, info),
    });
  }

  async function importPhoneVideoIntoSegment(url, info) {
    try {
      const r = await fetch(url);
      if (!r.ok) throw new Error('Could not fetch uploaded phone clip');
      const blob = await r.blob();
      let seg = getSelectedSegment();
      if (!seg) seg = state.segments[0] || addSegment('');
      if (!seg) throw new Error('No segment available — add a segment first');
      let durMs = (info && info.duration_ms > 0) ? info.duration_ms : 0;
      if (!durMs) { try { durMs = await probeBlobDurationMs(blob, false, 14000); } catch (_) { durMs = 12000; } }
      if (state.destroyed || !seg) return;
      const outMs = Math.min(Math.max(PERF_MIN_MS, Math.round(durMs)), PERF_MAX_MS);
      const objUrl = makeObjectUrl(blob);
      const take = {
        localId: uid('tkl'),
        label: 'Phone take ' + (seg.takes.length + 1),
        takeId: '', videoUrl: '', silentVideoUrl: '', voiceWavUrl: '', posterUrl: '',
        hasAudio: true, durationMs: Math.round(durMs || outMs), importedDurationMs: outMs,
        importedInMs: 0, importedOutMs: outMs, status: 'importing', error: '',
        isAudioOnly: false, isMp3Slice: false, sourceBlob: blob, objectUrl: objUrl,
      };
      seg.takes.push(take);
      seg.selectedTakeId = take.localId;
      seg.trimInMs = 0;
      seg.trimOutMs = outMs;
      seg.targetMs = outMs;
      seg.trimmed = false;
      seg.recorded = true;
      seg.status = 'importing';
      state.reviewOpen = true;
      state.reviewLoadedKey = '';
      setFocusStep(4, false);
      recomputeSceneStarts();
      refreshAll();
      setInstruction(`${seg.label} ${take.label} received from phone (${fmtS(outMs, 2)}s) — server transcoding 24fps MP4 and voice WAV.`);
      importTakeWindow(seg, take, 0, outMs);
      scheduleSave();
    } catch (e) {
      toast('Phone video import failed: ' + ((e && e.message) || e), true, 5200);
    }
  }

  els.snapThumbUpdate = () => {
    const th = $('perf-snap-thumb');
    if (state.snapshotDataUrl) { th.src = state.snapshotDataUrl; th.classList.remove('is-hidden'); }
    else th.classList.add('is-hidden');
    $('perf-use-snap-face').checked = !!state.useSnapshotAsFace;
    $('perf-snap-save-ref').checked = !!state.saveFaceSnapshot;
    $('perf-primary-face').checked = !!state.setPrimaryFace;
  };

  function updateRecordingIndicator() {
    els.recOverlay.classList.toggle('is-hidden', !state.recording);
    if (!state.recording) return;
    const ms = state.recActiveMs;
    const secTxt = (ms / 1000).toFixed(2).padStart(5, '0');
    els.recIndicator.textContent = state.paused ? `❚❚ PAUSED ${secTxt}s` : `● REC ${secTxt}s / 14.0s`;
    els.recBar.style.width = `${Math.min(100, (ms / PERF_MAX_MS) * 100).toFixed(2)}%`;
    els.recOverlay.classList.toggle('is-warn', ms >= 12000 && ms < 13000);
    els.recOverlay.classList.toggle('is-danger', ms >= 13000);
  }

  function renderTimelineNow() {
    const seg = getSelectedSegment();
    const m = seg ? resolveSegmentMedia(seg) : null;
    const trimLocked = seg ? isTrimLocked(seg) : false;
    renderSegmentTimeline(els.tlHost, {
      segments: state.segments,
      selectedId: state.selectedId,
      inputMode: state.inputMode,
      rulerMode: state.inputMode === 'mp3' ? 'source' : 'scene',
      pxPerSec: state.pxPerSec,
      mp3Peaks: state.mp3Peaks,
      mp3DurationMs: state.mp3DurationMs,
      trimInMs: seg ? seg.trimInMs : 0,
      trimOutMs: seg ? (seg.trimOutMs || trimMaxDurFor(seg)) : 0,
      trimMaxDurMs: seg ? trimMaxDurFor(seg) : 0,
      trimLocked,
      trimLockNote: TRIM_LOCK_NOTE,
      reviewLoopKept: state.reviewLoopKept,
      tagSummary: seg ? tagSummaryText(seg) : '',
    }, {
      onSelect: (id) => selectSegment(id, { review: true }),
      onReorder: (from, to) => moveSegment(from, to),
      onMove: (from, to) => moveSegment(from, to),
      onSplitMid: (id) => splitSegmentAtMidpoint(id),
      onMergeNext: (id) => mergeSegmentWithNext(id),
      onTrimChange: (inMs, outMs) => applyTrim(inMs, outMs, { source: 'input' }),
      onMarkIn: () => markTrimAtPlayhead('in'),
      onMarkOut: () => markTrimAtPlayhead('out'),
      onTogglePlayKept: () => togglePlayKept(),
      onBoundaryChange: (bIdx, ms) => changeMp3Boundary(bIdx, ms),
      onInstruction: (text) => setInstruction(text),
    });
    void m;
  }

  function refreshAll() {
    if (state.destroyed) return;
    renderSegmentsList();
    renderRightPanel();
    renderTakesAndReview();
    renderTagLegend();
    renderTimelineNow();
    updateRecordingIndicator();
  }

  function selectSegment(id, opts = {}) {
    if (!state.segments.some(s => s.id === id)) return;
    const changed = state.selectedId !== id;
    state.selectedId = id;
    if (changed && !opts.keepReview) state.reviewOpen = opts.review !== undefined ? opts.review : true;
    else if (opts.review !== undefined) state.reviewOpen = opts.review;
    refreshAll();
    if (changed) {
      const seg = getSelectedSegment();
      setInstruction(`${seg.label} selected (${fmtS(segmentDurationMs(seg))}s). ${seg.takes.length ? 'Choose a take chip or Retake to record a new one.' : 'Press Record to capture your performance — auto-stops at 14.0s.'}`);
      scheduleSave();
    }
  }

  function moveSegment(fromIndex, toIndex) {
    if (fromIndex < 0 || toIndex < 0 || fromIndex >= state.segments.length || toIndex >= state.segments.length || fromIndex === toIndex) return;
    const sel = getSelectedSegment();
    const [moved] = state.segments.splice(fromIndex, 1);
    state.segments.splice(toIndex, 0, moved);
    recomputeSceneStarts();
    refreshAll();
    scheduleSave();
    setInstruction(`Moved ${moved.label} to position ${toIndex + 1}. Scene assembly order updated; segments stay &lt;15s individually.`.replace('&lt;', '<'));
    void sel;
  }

  function deleteSegment(id) {
    const idx = state.segments.findIndex(s => s.id === id);
    if (idx < 0) return;
    state.segments.splice(idx, 1);
    if (state.selectedId === id) {
      const next = state.segments[Math.min(idx, state.segments.length - 1)];
      state.selectedId = next ? next.id : '';
    }
    recomputeSceneStarts();
    refreshAll();
    scheduleSave();
    setInstruction('Removed segment from session list (existing server takes and canvas cards are left untouched).');
  }

  function addSegment(text = '') {
    const seg = newSegment(text);
    state.segments.push(seg);
    state.selectedId = seg.id;
    recomputeSceneStarts();
    refreshAll();
    scheduleSave();
    setInstruction(`Added segment ${seg.label} (${fmtS(seg.targetMs)}s estimated) — write its line and record under 14s.`);
    return seg;
  }

  function splitSegmentAtMidpoint(id) {
    const idx = state.segments.findIndex(s => s.id === id);
    if (idx < 0) return;
    const seg = state.segments[idx];
    const dur = segmentDurationMs(seg);
    if (dur < 1000) {
      toast('Cannot split: both halves must be at least 0.5s', true);
      setInstruction('Split blocked — segment must be at least 1.0s so both halves are ≥0.5s.');
      return;
    }
    if (seg.isMp3Slice || (state.inputMode === 'mp3' && seg.sliceLenMs > 0)) {
      const origin = seg.srcInMs !== undefined ? seg.srcInMs : (seg.plannedInMs || 0);
      const totalSpan = seg.sliceLenMs || (seg.trimOutMs - seg.trimInMs) || dur;
      const effStart = origin + (seg.trimInMs || 0);
      const effEnd = origin + (seg.trimOutMs || totalSpan);
      const span = effEnd - effStart;
      const halfA = Math.round(span / 2), halfB = span - halfA;
      if (halfA < PERF_MIN_MS || halfB < PERF_MIN_MS || halfA > PERF_MAX_MS || halfB > PERF_MAX_MS) {
        toast('Split halves must be between 0.5s and 14.0s', true);
        return;
      }
      const midAbs = Math.round((effStart + effEnd) / 2);
      const a = newSegment(seg.text || '', {
        plannedInMs: effStart, plannedOutMs: midAbs, srcInMs: effStart, srcOutMs: midAbs,
        sliceLenMs: halfA, trimInMs: 0, trimOutMs: halfA, targetMs: halfA,
        isMp3Slice: true, sliceVoiceWavUrl: '', status: 'importing', shotId: seg.shotId, actingNote: seg.actingNote,
      });
      const b = newSegment(seg.text || '', {
        plannedInMs: midAbs, plannedOutMs: effEnd, srcInMs: midAbs, srcOutMs: effEnd,
        sliceLenMs: halfB, trimInMs: 0, trimOutMs: halfB, targetMs: halfB,
        isMp3Slice: true, sliceVoiceWavUrl: '', status: 'importing', shotId: seg.shotId, actingNote: seg.actingNote,
      });
      state.segments.splice(idx, 1, a, b);
      state.selectedId = a.id;
      recomputeSceneStarts();
      refreshAll();
      scheduleSave();
      if (state.mp3B64) importMp3SlicesForSegments([a, b]);
      else setInstruction(`Split ${seg.label} into two ${(halfA/1000).toFixed(1)}s and ${(halfB/1000).toFixed(1)}s slices.`);
      return;
    }

    // Text / recorded segment split
    const words = String(seg.text || '').split(/\s+/).filter(Boolean);
    const cutW = words.length ? Math.max(1, Math.ceil(words.length / 2)) : 0;
    const textA = words.slice(0, cutW).join(' ');
    const textB = words.slice(cutW).join(' ');
    const t = activeTake(seg);
    let inA = seg.trimInMs || 0;
    let outB = seg.trimOutMs || (t ? t.durationMs : dur);
    const span = outB - inA;
    let halfA = Math.round(span / 2), halfB = span - halfA;
    if (t && t.sourceBlob && halfA >= PERF_MIN_MS && halfB >= PERF_MIN_MS && halfA <= PERF_MAX_MS && halfB <= PERF_MAX_MS) {
      const makeTakeClone = (lbl, ms, ia, ib) => ({
        localId: uid('tkl'), label: lbl, takeId: '', videoUrl: '', silentVideoUrl: '', voiceWavUrl: '', posterUrl: '',
        hasAudio: t.hasAudio, durationMs: t.durationMs, importedDurationMs: ms, isAudioOnly: t.isAudioOnly,
        isMp3Slice: false, status: 'importing', error: '', sourceBlob: t.sourceBlob, objectUrl: makeObjectUrl(t.sourceBlob),
        importedInMs: ia, importedOutMs: ib,
      });
      const takeA = makeTakeClone(seg.label + 'a · ' + (t.label || 'Take'), halfA, inA, inA + halfA);
      const takeB = makeTakeClone(seg.label + 'b · ' + (t.label || 'Take'), halfB, inA + halfA, outB);
      const a = newSegment(textA, { targetMs: halfA, plannedOutMs: halfA, trimInMs: inA, trimOutMs: inA + halfA, recorded: true, status: 'importing', takes: [takeA], selectedTakeId: takeA.localId, actingNote: seg.actingNote, cameraPhrase: seg.cameraPhrase });
      const b = newSegment(textB, { targetMs: halfB, plannedOutMs: halfB, trimInMs: inA + halfA, trimOutMs: outB, recorded: true, status: 'importing', takes: [takeB], selectedTakeId: takeB.localId, actingNote: seg.actingNote, cameraPhrase: seg.cameraPhrase });
      state.segments.splice(idx, 1, a, b);
      state.selectedId = a.id;
      recomputeSceneStarts();
      state.reviewOpen = true;
      refreshAll();
      importTakeWindow(a, takeA, inA, inA + halfA);
      importTakeWindow(b, takeB, inA + halfA, outB);
      scheduleSave();
      setInstruction(`Split recorded take at ${fmtS(span/2, 2)}s into two ${(halfA/1000).toFixed(2)}s and ${(halfB/1000).toFixed(2)}s segments — importing both slices.`);
      return;
    }
    const halfDur = Math.max(800, Math.round(dur / 2));
    const a = newSegment(textA, { targetMs: Math.min(12000, halfDur), plannedOutMs: Math.min(12000, halfDur), actingNote: seg.actingNote, cameraPhrase: seg.cameraPhrase, speaker: seg.speaker });
    const b = newSegment(textB, { targetMs: estimateTargetMs(textB), plannedOutMs: estimateTargetMs(textB), actingNote: seg.actingNote, cameraPhrase: seg.cameraPhrase, speaker: seg.speaker });
    state.segments.splice(idx, 1, a, b);
    state.selectedId = a.id;
    recomputeSceneStarts();
    refreshAll();
    scheduleSave();
    setInstruction(`Split ${seg.label} into ${a.label} and ${b.label} at word midpoint.`);
  }

  function mergeSegmentWithNext(id) {
    const idx = state.segments.findIndex(s => s.id === id);
    if (idx < 0 || idx + 1 >= state.segments.length) return;
    const a = state.segments[idx], b = state.segments[idx + 1];
    const combined = segmentDurationMs(a) + segmentDurationMs(b);
    if (combined > 12000) {
      toast('Merge capped at 12.0s auto target (14.0s hard cap)', true);
      return;
    }
    const mergedText = [a.text, b.text].map(t => String(t || '').trim()).filter(Boolean).join(' ');
    if (a.isMp3Slice && b.isMp3Slice) {
      const aOrigin = a.srcInMs !== undefined ? a.srcInMs : a.plannedInMs;
      const aEnd = aOrigin + (a.trimOutMs || a.sliceLenMs);
      const bOrigin = b.srcInMs !== undefined ? b.srcInMs : b.plannedInMs;
      if (bOrigin !== aEnd) {
        toast('Move adjacent MP3 slices next to each other before merging', true);
        return;
      }
      const bEnd = bOrigin + (b.trimOutMs || b.sliceLenMs);
      const span = bEnd - aOrigin;
      a.text = mergedText;
      a.plannedInMs = aOrigin; a.plannedOutMs = bEnd; a.srcInMs = aOrigin; a.srcOutMs = bEnd;
      a.sliceLenMs = span; a.trimInMs = 0; a.trimOutMs = span; a.targetMs = span;
      a.sliceVoiceWavUrl = ''; a.status = 'importing'; a.isMp3Slice = true;
      state.segments.splice(idx + 1, 1);
      state.selectedId = a.id;
      recomputeSceneStarts();
      refreshAll();
      if (state.mp3B64) importMp3SlicesForSegments([a]);
      scheduleSave();
      setInstruction(`Merged adjacent MP3 slices into ${a.label} (${fmtS(span)}s) and re-cutting voice WAV.`);
      return;
    }
    a.text = mergedText;
    a.targetMs = combined; a.plannedOutMs = (a.plannedInMs || 0) + combined;
    a.takes = []; a.selectedTakeId = ''; a.recorded = false; a.trimInMs = 0; a.trimOutMs = 0;
    a.status = 'pending'; a.sliceVoiceWavUrl = ''; a.promptOverride = '';
    state.segments.splice(idx + 1, 1);
    state.selectedId = a.id;
    state.reviewOpen = false;
    recomputeSceneStarts();
    refreshAll();
    scheduleSave();
    setInstruction(`Merged into ${a.label} (${fmtS(combined)}s combined) — record the combined line for clean audio and lip sync.`);
  }

  function stripDataPrefix(s) {
    const str = String(s || '');
    const idx = str.indexOf(',');
    return idx >= 0 && str.slice(0, idx).includes('base64') ? str.slice(idx + 1) : str;
  }

  function findJobInItems(items, jobId) {
    if (!Array.isArray(items)) return null;
    return items.find(j => j && j.id === jobId) || (items.length === 1 ? items[0] : null);
  }

  function startJobPoll(jobId, meta) {
    if (!jobId) return;
    const entry = {
      jobId, meta, startedAt: Date.now(), timer: 0, errors: 0,
    };
    const tick = async () => {
      if (state.destroyed) {
        if (entry.timer) clearInterval(entry.timer);
        entry.timer = 0;
        return;
      }
      if (Date.now() - entry.startedAt > POLL_TIMEOUT_MS) {
        clearInterval(entry.timer);
        entry.timer = 0;
        state.pendingJobs.delete(jobId);
        const msg = 'Import timed out after 180s — check server worker tick and retry';
        markJobError(meta, msg);
        toast(msg, true);
        if (!state.destroyed) { refreshAll(); setInstruction(msg); }
        return;
      }
      try {
        const res = await api('/api/v1/media/jobs?job_id=' + encodeURIComponent(jobId));
        entry.errors = 0;
        const job = findJobInItems(res && res.items, jobId);
        if (!job) return;
        if (job.status === 'done') {
          clearInterval(entry.timer);
          entry.timer = 0;
          state.pendingJobs.delete(jobId);
          let p = {};
          try { p = JSON.parse(job.params_json || '{}'); } catch (_) { p = {}; }
          applyJobDone(meta, Array.isArray(p.segments_out) ? p.segments_out : [], job);
        } else if (job.status === 'failed') {
          clearInterval(entry.timer);
          entry.timer = 0;
          state.pendingJobs.delete(jobId);
          const msg = job.error || 'Performance import job failed';
          markJobError(meta, msg);
          if (!state.destroyed) {
            toast('Import failed: ' + msg, true, 5000);
            refreshAll();
            setInstruction('Import failed: ' + msg + ' — retake or trim shorter and try again.');
          }
        }
      } catch (err) {
        entry.errors += 1;
        if (entry.errors >= 12) {
          clearInterval(entry.timer);
          entry.timer = 0;
          state.pendingJobs.delete(jobId);
          markJobError(meta, (err && err.message) || 'Job polling failed repeatedly');
          if (!state.destroyed) refreshAll();
        }
      }
    };
    entry.timer = setInterval(tick, 1000);
    timers.add(entry.timer);
    state.pendingJobs.set(jobId, entry);
    later(() => tick(), 600);
  }

  function markJobError(meta, msg) {
    if (meta.kind === 'take' || meta.kind === 'mp3-single') {
      const seg = state.segments.find(s => s.id === meta.segId);
      if (!seg) return;
      const t = seg.takes.find(x => x.localId === meta.takeLocalId);
      if (t) { t.status = 'error'; t.error = msg; }
      if (!seg.takes.some(x => x.status === 'ready') && !seg.sliceVoiceWavUrl) seg.status = 'error';
      else seg.status = 'recorded';
      return;
    }
    if (meta.kind === 'mp3-slices') {
      (meta.segIds || []).forEach(id => {
        const seg = state.segments.find(s => s.id === id);
        if (!seg) return;
        if (!seg.sliceVoiceWavUrl) seg.status = 'error';
        seg.takes.filter(t => t.isMp3Slice && t.status === 'importing').forEach(t => { t.status = 'error'; t.error = msg; });
      });
    }
  }

  function applyJobDone(meta, segsOut, job) {
    if (state.destroyed) return;
    if (meta.kind === 'take') {
      const seg = state.segments.find(s => s.id === meta.segId);
      if (!seg) return;
      const t = seg.takes.find(x => x.localId === meta.takeLocalId);
      const out = segsOut[0] || {};
      if (t) {
        t.takeId = out.take_id || t.takeId || '';
        t.videoUrl = out.video_url || '';
        t.silentVideoUrl = out.silent_video_url || '';
        t.voiceWavUrl = out.voice_wav_url || '';
        t.posterUrl = out.poster_url || '';
        t.hasAudio = !!out.has_audio;
        t.importedDurationMs = out.duration_ms || (meta.outMs - meta.inMs);
        t.importedInMs = meta.inMs;
        t.importedOutMs = meta.outMs;
        t.status = 'ready';
        t.error = '';
      }
      seg.trimInMs = meta.inMs;
      seg.trimOutMs = meta.outMs;
      seg.targetMs = meta.outMs - meta.inMs;
      seg.recorded = true;
      seg.status = segHasImporting(seg) ? 'importing' : 'recorded';
      if (seg.selectedTakeId === meta.takeLocalId || !seg.selectedTakeId) state.reviewOpen = true;
      refreshAll();
      setInstruction(`${seg.label} take imported & aligned on 24fps (${fmtS(out.duration_ms || seg.targetMs)}s master MP4${out.has_audio ? ' + voice WAV' : ''}). Ready to stage or trim.`);
      scheduleSave();
      return;
    }
    if (meta.kind === 'mp3-single') {
      const seg = state.segments.find(s => s.id === meta.segId);
      if (!seg) return;
      const out = segsOut.find(o => o.segment_id === seg.id) || segsOut[0] || {};
      seg.sliceVoiceWavUrl = out.voice_wav_url || seg.sliceVoiceWavUrl;
      seg.targetMs = seg.trimOutMs - seg.trimInMs || out.duration_ms || seg.targetMs;
      const t = seg.takes.find(x => x.localId === meta.takeLocalId) || seg.takes.find(x => x.isMp3Slice);
      if (t) {
        t.voiceWavUrl = out.voice_wav_url || t.voiceWavUrl;
        t.takeId = out.take_id || t.takeId;
        t.durationMs = out.duration_ms || t.durationMs;
        t.importedDurationMs = out.duration_ms || t.importedDurationMs;
        t.importedInMs = out.in_ms;
        t.importedOutMs = out.out_ms;
        t.status = 'ready';
        t.error = '';
      }
      seg.recorded = true;
      seg.status = segHasImporting(seg) ? 'importing' : 'recorded';
      refreshAll();
      setInstruction(`${seg.label} voice slice re-cut to ${(segmentDurationMs(seg) / 1000).toFixed(2)}s and saved as WAV on server.`);
      scheduleSave();
      return;
    }
    if (meta.kind === 'mp3-slices') {
      const ids = meta.segIds || [];
      let anyUpdated = false;
      ids.forEach((id, i) => {
        const seg = state.segments.find(s => s.id === id);
        if (!seg) return;
        const out = segsOut.find(o => o.segment_id === id) || segsOut[i] || null;
        if (!out) { seg.status = 'error'; return; }
        anyUpdated = true;
        seg.sliceVoiceWavUrl = out.voice_wav_url || '';
        seg.plannedInMs = out.in_ms !== undefined ? out.in_ms : seg.plannedInMs;
        seg.targetMs = seg.trimOutMs - seg.trimInMs || out.duration_ms || seg.targetMs;
        seg.recorded = true;
        let t = seg.takes.find(x => x.isMp3Slice);
        if (!t) {
          t = { localId: uid('tkl'), label: seg.label + ' voice slice', isMp3Slice: true, isAudioOnly: true, videoUrl: '', silentVideoUrl: '', objectUrl: '', sourceBlob: null };
          seg.takes.push(t);
        }
        t.voiceWavUrl = out.voice_wav_url || '';
        t.takeId = out.take_id || '';
        t.posterUrl = '';
        t.hasAudio = !!out.has_audio;
        t.durationMs = out.duration_ms || seg.targetMs;
        t.importedDurationMs = out.duration_ms || seg.targetMs;
        t.importedInMs = out.in_ms;
        t.importedOutMs = out.out_ms;
        t.status = 'ready';
        t.error = '';
        seg.status = segHasImporting(seg) ? 'importing' : 'recorded';
        const curSel = activeTake(seg);
        if (!seg.selectedTakeId || (curSel && curSel.isMp3Slice)) seg.selectedTakeId = t.localId;
      });
      if (anyUpdated) {
        state.reviewOpen = !!meta.openReviewAfter;
        refreshAll();
        dispatchCanvasRefresh();
      }
      if (meta.doneMsg) {
        setInstruction(meta.doneMsg);
        toast(meta.doneMsg);
      } else if (anyUpdated) {
        setInstruction('MP3 slices imported as exact WAV files on server — trim or record webcam acting over a slice.');
      }
      scheduleSave();
    }
    void job;
  }

  function baseImportBody(seg) {
    return {
      project_id: state.projectId,
      scene_id: state.sceneId,
      canvas_id: state.canvasId,
      segment_id: seg.id,
      label: `${seg.label} · ${seg.text ? seg.text.slice(0, 24) : 'Acting'}`,
      media_kind: 'video',
      data_b64: '',
      audio_asset_id: '',
      in_ms: 0,
      out_ms: 0,
      client_duration_ms: 0,
      dialogue_text: seg.text || '',
      character_id: state.selectedCharId || seg.characterId || '',
      shot_id: seg.shotId || state.shotId || '',
      near_node_id: state.nearNodeId || '',
      x: state.x || 0,
      y: state.y || 0,
      save_face_ref: false,
      set_primary_face: false,
      make_silent_ref: true,
      snapshot_b64: '',
      slices: [],
    };
  }

  async function importTakeWindow(seg, take, inMs, outMs) {
    if (state.destroyed || !take || !take.sourceBlob) return;
    const maxDur = Math.max(500, Math.round(take.durationMs || outMs || 14000));
    const win = snapInOutMs(Math.max(maxDur, outMs), inMs, outMs);
    if (win.outMs - win.inMs < PERF_MIN_MS) {
      toast('Too short (<0.5s) — record a little longer', true);
      return;
    }
    take.status = 'importing';
    take.error = '';
    seg.status = 'importing';
    refreshAll();
    try {
      const b64 = await readFileAsB64(take.sourceBlob);
      if (state.destroyed) return;
      const body = baseImportBody(seg);
      body.media_kind = take.isAudioOnly ? 'audio' : 'video';
      body.data_b64 = b64;
      body.in_ms = win.inMs;
      body.out_ms = win.outMs;
      body.client_duration_ms = Math.round(take.durationMs || win.outMs);
      if (state.saveFaceSnapshot && state.snapshotDataUrl && body.character_id) {
        body.snapshot_b64 = stripDataPrefix(state.snapshotDataUrl);
        body.save_face_ref = true;
        body.set_primary_face = !!state.setPrimaryFace;
      }
      const res = await api('/api/v1/performance/import', 'POST', body);
      if (state.destroyed) return;
      startJobPoll(res.job_id, { kind: 'take', segId: seg.id, takeLocalId: take.localId, inMs: win.inMs, outMs: win.outMs });
    } catch (err) {
      take.status = 'error';
      take.error = (err && err.message) || 'Import request failed';
      seg.status = 'error';
      if (!state.destroyed) {
        toast('Import failed: ' + take.error, true, 5000);
        refreshAll();
        setInstruction('Import failed: ' + take.error);
      }
    }
  }

  async function importSliceWindow(seg) {
    if (state.destroyed || !state.mp3B64 || !seg) return;
    const origin = seg.srcInMs !== undefined ? seg.srcInMs : (seg.plannedInMs || 0);
    const inAbs = Math.round(origin + (seg.trimInMs || 0));
    const outAbs = Math.round(origin + (seg.trimOutMs || seg.sliceLenMs || seg.targetMs));
    if (outAbs - inAbs < PERF_MIN_MS || outAbs - inAbs > PERF_MAX_MS) return;
    let t = seg.takes.find(x => x.isMp3Slice);
    if (!t) {
      t = { localId: uid('tkl'), label: seg.label + ' voice slice', isMp3Slice: true, isAudioOnly: true, status: 'importing', voiceWavUrl: '', videoUrl: '', silentVideoUrl: '' };
      seg.takes.push(t);
      if (!seg.selectedTakeId) seg.selectedTakeId = t.localId;
    }
    t.status = 'importing';
    seg.status = 'importing';
    refreshAll();
    try {
      const body = baseImportBody(seg);
      body.media_kind = 'audio';
      body.data_b64 = state.mp3B64;
      body.in_ms = inAbs;
      body.out_ms = outAbs;
      body.client_duration_ms = state.mp3DurationMs;
      body.slices = [];
      const res = await api('/api/v1/performance/import', 'POST', body);
      if (state.destroyed) return;
      startJobPoll(res.job_id, { kind: 'mp3-single', segId: seg.id, takeLocalId: t.localId, inMs: inAbs, outMs: outAbs });
    } catch (err) {
      t.status = 'error';
      t.error = (err && err.message) || 'Slice import failed';
      seg.status = 'error';
      if (!state.destroyed) { toast('Slice import failed: ' + t.error, true); refreshAll(); }
    }
  }

  async function importMp3SlicesForSegments(targetSegs, opts = {}) {
    if (!state.mp3B64 || !targetSegs.length) return;
    const slicesPayload = [];
    for (const seg of targetSegs) {
      const origin = seg.srcInMs !== undefined ? seg.srcInMs : (seg.plannedInMs || 0);
      const inAbs = Math.round(origin + (seg.trimInMs || 0));
      const outAbs = Math.round(origin + (seg.trimOutMs || seg.sliceLenMs || seg.targetMs));
      if (outAbs - inAbs < PERF_MIN_MS || outAbs - inAbs > PERF_MAX_MS) {
        toast(`${seg.label} slice must be 0.5s–14.0s`, true);
        return;
      }
      seg.status = 'importing';
      let t = seg.takes.find(x => x.isMp3Slice);
      if (!t) {
        t = { localId: uid('tkl'), label: seg.label + ' voice slice', isMp3Slice: true, isAudioOnly: true, status: 'importing', voiceWavUrl: '', videoUrl: '', silentVideoUrl: '' };
        seg.takes.push(t);
        if (!seg.selectedTakeId) seg.selectedTakeId = t.localId;
      } else {
        t.status = 'importing';
      }
      slicesPayload.push({ segment_id: seg.id, label: seg.label, in_ms: inAbs, out_ms: outAbs, text: seg.text || '' });
    }
    refreshAll();
    try {
      const first = targetSegs[0];
      const body = baseImportBody(first);
      body.media_kind = 'audio';
      body.label = 'MP3 dialogue slices';
      body.data_b64 = state.mp3B64;
      body.client_duration_ms = state.mp3DurationMs;
      body.slices = slicesPayload;
      body.snapshot_b64 = '';
      body.save_face_ref = false;
      const res = await api('/api/v1/performance/import', 'POST', body);
      if (state.destroyed) return;
      startJobPoll(res.job_id, { kind: 'mp3-slices', segIds: targetSegs.map(s => s.id), doneMsg: opts.doneMsg || '', openReviewAfter: !!opts.openReviewAfter });
    } catch (err) {
      const msg = (err && err.message) || 'MP3 slice import failed';
      targetSegs.forEach(s => { s.status = 'error'; s.takes.filter(t => t.isMp3Slice).forEach(t => { t.status = 'error'; t.error = msg; }); });
      toast(msg, true, 5000);
      if (!state.destroyed) { refreshAll(); setInstruction('MP3 import failed: ' + msg); }
    }
  }

  function scheduleTrimReimport(seg) {
    if (segHasImporting(seg)) return;
    const t = activeTake(seg);
    if (isTrimLocked(seg, t)) return;
    if (state.trimReimportTimer) { clearTimeout(state.trimReimportTimer); timers.delete(state.trimReimportTimer); }
    state.trimReimportTimer = later(() => {
      state.trimReimportTimer = 0;
      if (seg.isMp3Slice) importSliceWindow(seg);
      else importTakeWindow(seg, t, seg.trimInMs, seg.trimOutMs);
    }, 950);
  }

  function applyTrim(inMs, outMs, opts = {}) {
    const seg = getSelectedSegment();
    if (!seg) return;
    const t = activeTake(seg);
    if (isTrimLocked(seg, t)) {
      setInstruction(TRIM_LOCK_NOTE);
      return;
    }
    const maxDur = trimMaxDurFor(seg, t);
    const requestedSpan = Math.abs(Number(outMs) - Number(inMs));
    if (requestedSpan > PERF_MAX_MS && !opts.silentToast) {
      toast('Maximum segment length is 14.0s — split longer lines into a new segment', true);
    }
    const win = snapInOutMs(maxDur, Number(inMs), Number(outMs));
    seg.trimInMs = win.inMs;
    seg.trimOutMs = win.outMs;
    seg.targetMs = win.outMs - win.inMs;
    seg.trimmed = true;
    recomputeSceneStarts();
    const len = targetLengthForMs(seg.targetMs);
    renderTimelineNow();
    renderSegmentsList();
    renderRightPanel();
    setInstruction(`Trimmed ${seg.label}: kept ${fmtS(seg.targetMs, 2)}s → H3 output ${outSecondsForLength(len).toFixed(2)}s (${len} frames, <15s ✓). ${t && !isTrimLocked(seg, t) ? 'Re-cutting server asset automatically…' : ''}`);
    if (t && (t.sourceBlob || (seg.isMp3Slice && state.mp3B64))) scheduleTrimReimport(seg);
    else scheduleSave();
  }

  function currentReviewMediaEl() {
    const seg = getSelectedSegment();
    const t = activeTake(seg);
    if (!t) return null;
    if (!els.reviewAudio.classList.contains('is-hidden')) return els.reviewAudio;
    if (!els.reviewVideo.classList.contains('is-hidden')) return els.reviewVideo;
    return null;
  }

  function markTrimAtPlayhead(which) {
    const seg = getSelectedSegment();
    if (!seg) return;
    const media = currentReviewMediaEl();
    const tMs = media && Number.isFinite(media.currentTime) ? Math.round(media.currentTime * 1000) : 0;
    const curIn = seg.trimInMs || 0;
    const curOut = seg.trimOutMs || trimMaxDurFor(seg);
    if (which === 'in') applyTrim(Math.min(tMs, curOut - PERF_MIN_MS), curOut);
    else applyTrim(curIn, Math.max(tMs, curIn + PERF_MIN_MS));
  }

  function togglePlayKept() {
    const seg = getSelectedSegment();
    if (!seg) return;
    state.reviewLoopKept = !state.reviewLoopKept;
    const media = currentReviewMediaEl();
    if (media && state.reviewLoopKept) {
      media.currentTime = (seg.trimInMs || 0) / 1000;
      media.loop = false;
      media.play().catch(() => {});
      startReviewRaf();
    }
    renderTimelineNow();
    setInstruction(state.reviewLoopKept ? 'Looping kept range — listen to first/last syllable sync.' : 'Kept-range loop off.');
  }

  function startReviewRaf() {
    cancelAnimationFrame(state.reviewRaf);
    state.reviewRaf = 0;
    const tick = () => {
      if (state.destroyed) return;
      const media = currentReviewMediaEl();
      const seg = getSelectedSegment();
      if (!media || media.paused || media.ended || !seg) { state.reviewRaf = 0; return; }
      const outS = (seg.trimOutMs || 0) / 1000;
      if (outS > 0 && media.currentTime >= outS - 0.015) {
        if (state.reviewLoopKept || seg.trimmed) {
          if (state.reviewLoopKept) { media.currentTime = (seg.trimInMs || 0) / 1000; }
          else { media.pause(); media.currentTime = (seg.trimInMs || 0) / 1000; }
        }
      }
      state.reviewRaf = requestAnimationFrame(tick);
    };
    state.reviewRaf = requestAnimationFrame(tick);
  }

  // ---------------- MP3 upload & pause tools ----------------

  async function handleMp3File(file) {
    if (!file) return;
    const name = file.name || 'dialogue.mp3';
    if (!/\.(mp3|wav)$/i.test(name) && !(file.type && file.type.startsWith('audio/'))) {
      toast('Choose an MP3 or WAV audio file', true);
      return;
    }
    if (file.size > 32 * 1024 * 1024) {
      toast('Audio file is over 32 MB — export a shorter MP3', true);
      return;
    }
    setInstruction(`Decoding ${name} waveform and finding pauses…`);
    const AC = (typeof window !== 'undefined') && (window.AudioContext || window.webkitAudioContext);
    if (!AC) { toast('Web Audio is unavailable in this browser', true); return; }
    let decoded = null;
    const ctx = new AC();
    try {
      const buf = await file.arrayBuffer();
      decoded = await ctx.decodeAudioData(buf);
    } catch (err) {
      toast('Could not decode audio file — use a standard MP3 or WAV', true);
      ctx.close().catch(() => {});
      return;
    }
    ctx.close().catch(() => {});
    const totalMs = Math.round(decoded.duration * 1000);
    if (totalMs < PERF_MIN_MS) {
      toast('Audio is shorter than 0.5s — choose a longer dialogue file', true);
      setInstruction('MP3 too short (<0.5s) — choose a longer dialogue clip.');
      return;
    }
    const chCount = decoded.numberOfChannels || 1;
    const sr = decoded.sampleRate || 44100;
    const pcm = new Float32Array(decoded.length);
    for (let c = 0; c < chCount; c += 1) {
      const data = decoded.getChannelData(c);
      for (let i = 0; i < pcm.length; i += 1) pcm[i] += data[i] / chCount;
    }
    const baseSlices = splitLongAudioDuration(totalMs, state.splitBudgetMs);
    const slices = totalMs <= PERF_MAX_MS ? baseSlices : applySilenceSnaps(baseSlices, findSilenceHints(pcm, sr, 50));

    state.inputMode = 'mp3';
    state.mp3Blob = file;
    state.mp3B64 = await readFileAsB64(file);
    if (state.destroyed) return;
    state.mp3Name = name;
    state.mp3DurationMs = totalMs;
    state.mp3SampleRate = sr;
    state.mp3Pcm = pcm;
    state.mp3Peaks = computePeaks(pcm, 1400);
    state.silenceHints = findSilenceHints(pcm, sr, 50);
    state.reviewOpen = false;

    const newSegs = slices.map(s => newSegment('', {
      targetMs: s.durMs, plannedInMs: s.inMs, plannedOutMs: s.outMs,
      srcInMs: s.inMs, srcOutMs: s.outMs, sliceLenMs: s.durMs,
      trimInMs: 0, trimOutMs: s.durMs, isMp3Slice: true, status: 'importing', takes: [],
    }));
    state.segments = newSegs;
    state.selectedId = newSegs.length ? newSegs[0].id : '';
    recomputeSceneStarts();
    const maxMs = slices.reduce((m, s) => Math.max(m, s.durMs), 0);
    const doneMsg = `Split into ${newSegs.length} segments — longest is ${(maxMs / 1000).toFixed(1)}s (under 14s cap)`;
    refreshAll();
    setInstruction(`${doneMsg}. Importing exact slice WAVs from server…`);
    scheduleSave();
    await importMp3SlicesForSegments(newSegs, { doneMsg });
  }

  async function snapMp3ToPauses() {
    const segs = state.segments.filter(s => s.isMp3Slice);
    if (state.inputMode !== 'mp3' || !state.mp3B64 || !segs.length) {
      toast('Upload an MP3 first — pause snapping re-slices MP3 audio on silence', false);
      return;
    }
    const ordered = state.segments.slice().sort((a, b) => a.plannedInMs - b.plannedInMs);
    const base = ordered.map(s => ({ ...s, inMs: s.plannedInMs, outMs: s.plannedOutMs, durMs: s.plannedOutMs - s.plannedInMs }));
    const snapped = applySilenceSnaps(base, state.silenceHints || []);
    snapped.forEach((sl, i) => {
      const seg = ordered[i];
      const dur = sl.outMs - sl.inMs;
      seg.plannedInMs = sl.inMs; seg.plannedOutMs = sl.outMs;
      seg.srcInMs = sl.inMs; seg.srcOutMs = sl.outMs; seg.sliceLenMs = dur;
      seg.trimInMs = 0; seg.trimOutMs = dur; seg.targetMs = dur;
    });
    recomputeSceneStarts();
    refreshAll();
    setInstruction('Snapped MP3 slice boundaries to local silence pauses — re-slicing voice WAVs…');
    await importMp3SlicesForSegments(ordered, { doneMsg: `Split into ${ordered.length} segments — longest is ${(Math.max(...ordered.map(s => s.targetMs)) / 1000).toFixed(1)}s (under 14s cap)` });
  }

  async function changeMp3Boundary(boundaryIndex, newBoundaryMs) {
    const segs = state.segments.filter(s => s.isMp3Slice);
    if (segs.length < 2 || boundaryIndex < 0 || boundaryIndex + 1 >= segs.length) return;
    const left = segs[boundaryIndex], right = segs[boundaryIndex + 1];
    const orig = left.plannedOutMs;
    const lo = Math.max(orig - 5000, left.plannedInMs + PERF_MIN_MS, right.plannedOutMs - PERF_MAX_MS);
    const hi = Math.min(orig + 5000, right.plannedOutMs - PERF_MIN_MS, left.plannedInMs + PERF_MAX_MS);
    const b = Math.round(clampNum(newBoundaryMs, lo, hi));
    left.plannedOutMs = b; left.srcOutMs = b;
    left.sliceLenMs = b - left.plannedInMs; left.srcInMs = left.plannedInMs;
    left.trimInMs = 0; left.trimOutMs = left.sliceLenMs; left.targetMs = left.sliceLenMs;
    right.plannedInMs = b; right.srcInMs = b;
    right.sliceLenMs = right.plannedOutMs - b; right.srcOutMs = right.plannedOutMs;
    right.trimInMs = 0; right.trimOutMs = right.sliceLenMs; right.targetMs = right.sliceLenMs;
    recomputeSceneStarts();
    refreshAll();
    scheduleSave();
    if (state.mp3B64) await importMp3SlicesForSegments([left, right], { doneMsg: `Adjusted split — ${left.label} ${fmtS(left.targetMs)}s, ${right.label} ${fmtS(right.targetMs)}s (both under 14s)` });
  }

  async function autoSplitScript() {
    if (state.splitBusy) return;
    let text = String(els.scriptInput.value || '').trim();
    state.scriptText = text;
    if (!text) text = state.segments.map(s => String(s.text || '').trim()).filter(Boolean).join(' ');
    if (!text) {
      toast('Enter dialogue text in the Script box to auto-split', true);
      setInstruction('Write or paste your script into the Script box, then click Auto-split script.');
      return;
    }
    state.scriptText = text;
    state.splitBusy = true;
    const btn = $('perf-autosplit-btn');
    btn.disabled = true;
    btn.textContent = 'Splitting…';
    setInstruction(`Planning text segments with ≤${state.splitBudgetMs / 1000}s speech budget on the server…`);
    try {
      const res = await api('/api/v1/performance/plan-segments', 'POST', { text, max_target_ms: state.splitBudgetMs, mode: 'text' });
      const list = Array.isArray(res && res.segments) ? res.segments : [];
      if (!list.length) {
        toast('Server planner returned 0 segments for that script', true);
        setInstruction('Planner returned no segments — check the script text.');
        return;
      }
      const mapped = list.map((s, i) => {
        const targetMs = Math.max(800, Math.round(s.target_ms || s.planned_out_ms - s.planned_in_ms || 5000));
        return newSegment(s.text || '', {
          order: i, label: s.label || ('S' + (i + 1)), speaker: s.speaker || '',
          targetMs, plannedInMs: s.planned_in_ms || 0, plannedOutMs: s.planned_out_ms || targetMs,
          sceneStartMs: s.scene_start_ms || 0, targetMsOverride: s.target_length,
        });
      });
      state.segments = mapped;
      state.selectedId = mapped[0].id;
      state.reviewOpen = false;
      state.focusStep = 3;
      recomputeSceneStarts();
      refreshAll();
      setFocusStep(2, false);
      const maxMs = mapped.reduce((m, s) => Math.max(m, segmentDurationMs(s)), 0);
      const msg = `Split into ${mapped.length} segments — longest is ${(maxMs / 1000).toFixed(1)}s (under 14s cap)`;
      setInstruction(msg + ' — select each segment and Record your line.');
      toast(msg);
      scheduleSave();
    } catch (err) {
      const msg = (err && err.message) || 'Server planner failed';
      toast('Auto-split failed: ' + msg, true, 5000);
      setInstruction('Auto-split failed: ' + msg + ' — your existing segments were kept.');
    } finally {
      state.splitBusy = false;
      btn.disabled = false;
      btn.textContent = 'Auto-split script';
    }
  }

  // ---------------- Session persistence ----------------

  function serializeSession() {
    const cleanSegs = state.segments.map(s => {
      const cleanTakes = (s.takes || [])
        .filter(t => t.status === 'ready' && (t.videoUrl || t.voiceWavUrl))
        .map(t => ({
          localId: t.localId, label: t.label, takeId: t.takeId || '',
          videoUrl: t.videoUrl || '', silentVideoUrl: t.silentVideoUrl || '',
          voiceWavUrl: t.voiceWavUrl || '', posterUrl: t.posterUrl || '',
          hasAudio: !!t.hasAudio, durationMs: t.durationMs || 0, importedDurationMs: t.importedDurationMs || 0,
          importedInMs: t.importedInMs || 0, importedOutMs: t.importedOutMs || 0,
          isAudioOnly: !!t.isAudioOnly, isMp3Slice: !!t.isMp3Slice, status: 'ready',
        }));
      let st = s.status;
      if (st === 'recording' || st === 'countdown' || st === 'importing') st = cleanTakes.length || s.sliceVoiceWavUrl ? 'recorded' : 'pending';
      return {
        id: s.id, order: s.order, label: s.label, text: s.text || '', speaker: s.speaker || '',
        characterId: s.characterId || state.selectedCharId || '', shotId: s.shotId || '',
        targetMs: s.targetMs || 0, sceneStartMs: s.sceneStartMs || 0,
        plannedInMs: s.plannedInMs || 0, plannedOutMs: s.plannedOutMs || 0, sliceLenMs: s.sliceLenMs || 0,
        srcInMs: s.srcInMs, srcOutMs: s.srcOutMs,
        trimInMs: s.trimInMs || 0, trimOutMs: s.trimOutMs || 0,
        recorded: !!s.recorded, trimmed: !!s.trimmed, isMp3Slice: !!s.isMp3Slice,
        sliceVoiceWavUrl: s.sliceVoiceWavUrl || '', actingNote: s.actingNote || '',
        cameraPhrase: s.cameraPhrase || '', promptOverride: s.promptOverride || '',
        stagedGenId: s.stagedGenId || '', status: st, selectedTakeId: s.selectedTakeId || '',
        takes: cleanTakes,
      };
    });
    return {
      version: 1,
      inputMode: state.inputMode, pairingMode: state.pairingMode, voiceMode: state.voiceMode,
      scriptText: state.scriptText || '', splitBudgetMs: state.splitBudgetMs, selectedId: state.selectedId || '',
      selectedCharId: state.selectedCharId || '',
      faceOverrideUrl: state.faceOverrideUrl && state.faceOverrideUrl.startsWith('/media/') ? state.faceOverrideUrl : '',
      hasScene: !!state.hasScene, sceneImageUrl: state.sceneImageUrl || '', sceneLocId: state.sceneLocId || '',
      guides: state.guides, mirrorPreview: !!state.mirrorPreview,
      segments: cleanSegs,
    };
  }

  function setSaveStatus(txt) {
    state.saveStatus = txt;
    if (state.destroyed) return;
    els.savePill.textContent = txt;
    els.savePill.classList.toggle('is-saving', txt === 'Saving…');
  }

  async function saveSessionNow(manual = false) {
    if (!state.projectId) {
      if (manual) toast('Project not loaded — cannot save session yet', true);
      return false;
    }
    if (state.saving) { state.saveQueued = true; return false; }
    state.saving = true;
    setSaveStatus('Saving…');
    try {
      const payload = serializeSession();
      const sj = JSON.stringify(payload);
      if (sj.length > 500 * 1024) throw new Error('Session metadata exceeds 500 KB');
      await api('/api/v1/performance/session', 'POST', {
        project_id: state.projectId, scene_id: state.sceneId, session_json: sj,
      });
      if (!state.destroyed) {
        setSaveStatus('Saved');
        if (manual) { toast('Acting Studio session saved'); setInstruction('Session metadata saved to project (segment lines, take URLs and guide settings).'); }
      }
      return true;
    } catch (err) {
      if (!state.destroyed) setSaveStatus('Save failed');
      if (manual) toast('Session save failed: ' + ((err && err.message) || 'error'), true);
      return false;
    } finally {
      state.saving = false;
      if (state.saveQueued && !state.destroyed) {
        state.saveQueued = false;
        scheduleSave(300);
      }
    }
  }

  function scheduleSave(delay = 1300) {
    if (!state.sessionLoaded || state.destroyed) return;
    if (state.autoSaveTimer) { clearTimeout(state.autoSaveTimer); timers.delete(state.autoSaveTimer); }
    state.autoSaveTimer = later(() => { state.autoSaveTimer = 0; saveSessionNow(false); }, delay);
  }

  function hydrateSessionObj(obj) {
    if (!obj || typeof obj !== 'object' || !Array.isArray(obj.segments)) return false;
    state.pairingMode = obj.pairingMode === 'paired' ? 'paired' : 'separate';
    state.voiceMode = obj.voiceMode === 'h3_native' ? 'h3_native' : 'original';
    if (obj.inputMode === 'webcam' || obj.inputMode === 'mic' || obj.inputMode === 'mp3' || obj.inputMode === 'phone') state.inputMode = obj.inputMode;
    state.scriptText = typeof obj.scriptText === 'string' ? obj.scriptText : state.scriptText;
    if (obj.splitBudgetMs) state.splitBudgetMs = Number(obj.splitBudgetMs) || 12000;
    if (obj.selectedCharId) state.selectedCharId = obj.selectedCharId;
    state.faceOverrideUrl = obj.faceOverrideUrl && String(obj.faceOverrideUrl).startsWith('/media/') ? obj.faceOverrideUrl : '';
    state.hasScene = !!obj.hasScene;
    state.sceneImageUrl = obj.sceneImageUrl || '';
    state.sceneLocId = obj.sceneLocId || '';
    if (obj.guides) Object.assign(state.guides, obj.guides);
    state.mirrorPreview = obj.mirrorPreview !== undefined ? !!obj.mirrorPreview : true;
    $('perf-mirror').checked = state.mirrorPreview;
    applyGuideVisibility();

    const hydrated = [];
    for (const raw of obj.segments) {
      const cleanTakes = (Array.isArray(raw.takes) ? raw.takes : [])
        .filter(t => t && (t.videoUrl || t.voiceWavUrl))
        .map(t => Object.assign({}, t, { sourceBlob: null, objectUrl: '', status: 'ready', error: '' }));
      const hasReady = cleanTakes.length > 0 || !!raw.sliceVoiceWavUrl;
      const targetMs = Number(raw.targetMs) || 0;
      const seg = newSegment(raw.text || '', {
        id: raw.id || uid('seg'), label: raw.label || '', order: raw.order || 0,
        speaker: raw.speaker || '', characterId: raw.characterId || state.selectedCharId || '', shotId: raw.shotId || state.shotId || '',
        targetMs, sceneStartMs: raw.sceneStartMs || 0, plannedInMs: raw.plannedInMs || 0,
        plannedOutMs: raw.plannedOutMs || targetMs, sliceLenMs: raw.sliceLenMs || 0,
        srcInMs: raw.srcInMs, srcOutMs: raw.srcOutMs,
        trimInMs: Number(raw.trimInMs) || 0, trimOutMs: Number(raw.trimOutMs) || targetMs,
        recorded: hasReady, trimmed: !!raw.trimmed, isMp3Slice: !!raw.isMp3Slice,
        sliceVoiceWavUrl: raw.sliceVoiceWavUrl || '', actingNote: raw.actingNote || '',
        cameraPhrase: raw.cameraPhrase || '', promptOverride: raw.promptOverride || '',
        stagedGenId: raw.stagedGenId || '', status: raw.status === 'staged' ? 'staged' : (hasReady ? 'recorded' : 'pending'),
        selectedTakeId: raw.selectedTakeId || (cleanTakes[0] ? cleanTakes[0].localId : ''),
        takes: cleanTakes,
      });
      hydrated.push(seg);
    }
    state.segments = hydrated;
    const wantId = obj.selectedId;
    state.selectedId = hydrated.some(s => s.id === wantId) ? wantId : (hydrated[0] ? hydrated[0].id : '');
    state.reviewOpen = false;
    recomputeSceneStarts();
    return true;
  }

  async function loadSession() {
    if (!state.projectId) { state.sessionLoaded = true; return; }
    try {
      const res = await api(`/api/v1/performance/session?project_id=${encodeURIComponent(state.projectId)}&scene_id=${encodeURIComponent(state.sceneId)}`);
      if (state.destroyed) return;
      if (res && res.found && res.session_json) {
        const parsed = JSON.parse(res.session_json);
        if (hydrateSessionObj(parsed)) {
          if (opts.shotId) {
            // Entry from a specific shot still offers its shot id on new segments.
            state.shotId = opts.shotId;
          }
          refreshAll();
          setInstruction('Restored your saved Acting Studio session — takes with server URLs are ready to Stage or Retake.');
        }
      }
    } catch (err) {
      if (!state.destroyed) console.warn('Acting Studio session load skipped:', err);
    } finally {
      state.sessionLoaded = true;
    }
  }

  async function loadProjectMeta() {
    if (!state.projectId) return;
    try {
      const bundle = await api('/api/v1/projects/' + encodeURIComponent(state.projectId));
      if (state.destroyed) return;
      state.characters = Array.isArray(bundle.characters) ? bundle.characters : [];
      state.locations = Array.isArray(bundle.locations) ? bundle.locations : [];
      if (!state.selectedCharId || !state.characters.some(c => c.id === state.selectedCharId)) {
        const withFace = state.characters.find(c => c.face_path) || state.characters[0];
        if (withFace) state.selectedCharId = withFace.id;
      }
      if (state.sceneLocId) await loadLocationPlates(state.sceneLocId, false);
      if (state.hasScene && state.sceneLocId && !state.sceneImageUrl && state.scenePlates.length) state.sceneImageUrl = mediaUrl(state.scenePlates[0].asset_path);
      refreshAll();
      ensureCharacterFaceRef(state.selectedCharId);
    } catch (err) {
      if (!state.destroyed) console.warn('Acting Studio project load failed:', err);
    }
  }

  async function ensureCharacterFaceRef(charId) {
    const c = characterById(charId);
    if (!c || c.face_path || c._faceRefPath || c._refsFetched || state.destroyed) return;
    c._refsFetched = true;
    try {
      const refs = await api('/api/v1/characters/' + encodeURIComponent(charId) + '/refs');
      if (state.destroyed || !Array.isArray(refs)) return;
      const faceRef = refs.find(r => r.kind === 'face_closeup' && r.asset_path) || refs.find(r => r.kind !== 'character_sheet' && r.asset_path);
      if (faceRef) c._faceRefPath = faceRef.asset_path;
      if (charId === state.selectedCharId) refreshAll();
    } catch (_) { /* keep fallback */ }
  }

  async function loadLocationPlates(locId, autoSelect = true) {
    if (!locId) { state.scenePlates = []; state.sceneLocId = ''; return; }
    state.sceneLocId = locId;
    try {
      const res = await api('/api/v1/locations/' + encodeURIComponent(locId) + '/plates');
      if (state.destroyed) return;
      const all = Array.isArray(res.plates) ? res.plates : [];
      const masters = all.filter(p => p.angle_code === 'master_clean');
      state.scenePlates = masters.length ? masters : all;
      if (autoSelect && state.scenePlates.length) {
        state.sceneImageUrl = mediaUrl(state.scenePlates[0].asset_path);
        state.hasScene = true;
      }
      refreshAll();
    } catch (err) {
      toast('Could not load location plates: ' + ((err && err.message) || 'error'), true);
    }
  }

  async function uploadImageBlobToMedia(fileOrBlob, filename) {
    const b64 = await readFileAsB64(fileOrBlob);
    const res = await api('/api/v1/uploads', 'POST', { filename: filename || 'face.png', data_b64: b64, project_id: state.projectId });
    return res.url || '';
  }

  async function uploadFaceFile(file) {
    if (!file) return;
    try {
      const url = await uploadImageBlobToMedia(file, file.name || 'face.png');
      if (state.destroyed || !url) return;
      state.faceOverrideUrl = url;
      refreshAll();
      scheduleSave();
      toast('Face image uploaded and set as <Picture 1>');
      setInstruction('Uploaded face image attached as <Picture 1> (role: character).');
    } catch (err) {
      toast('Face image upload failed: ' + ((err && err.message) || 'error'), true);
    }
  }

  // ---------------- Camera / microphone & meter ----------------

  function resDimensions() {
    if (state.resolutionPreset === '360p') return { width: 640, height: 360 };
    if (state.resolutionPreset === '720p') return { width: 1280, height: 720 };
    return { width: 960, height: 540 };
  }

  function secureContextAvailable() {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') return false;
    if (typeof window !== 'undefined' && window.isSecureContext === false) return false;
    return true;
  }

  function showSecureBanner(msg) {
    $('perf-sec-banner-host').innerHTML = `<div class="perf-sec-banner" id="perf-secure-banner">${esc(msg)}</div>`;
    setInstruction(msg);
  }

  function stopCurrentStream() {
    if (state.stream) {
      state.stream.getTracks().forEach(t => { try { t.stop(); } catch (_) {} });
    }
    state.stream = null;
    state.meterSource = null;
    state.analyser = null;
    if (state.meterRaf) { cancelAnimationFrame(state.meterRaf); state.meterRaf = 0; }
    if (els.meterFill) { els.meterFill.style.width = '0%'; els.meterLastWidth = 0; }
    if (els.meterClip) els.meterClip.classList.remove('is-clipping');
  }

  async function refreshDeviceLists() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return;
    try {
      const devs = await navigator.mediaDevices.enumerateDevices();
      if (state.destroyed) return;
      const vids = devs.filter(d => d.kind === 'videoinput');
      const auds = devs.filter(d => d.kind === 'audioinput');
      const camSel = $('perf-cam-select'), micSel = $('perf-mic-select');
      camSel.innerHTML = vids.map((d, i) => `<option value="${esc(d.deviceId)}"${d.deviceId === state.camDeviceId ? ' selected' : ''}>${esc(d.label || ('Camera ' + (i + 1)))}</option>`).join('') || '<option value="">Camera</option>';
      micSel.innerHTML = auds.map((d, i) => `<option value="${esc(d.deviceId)}"${d.deviceId === state.micDeviceId ? ' selected' : ''}>${esc(d.label || ('Microphone ' + (i + 1)))}</option>`).join('') || '<option value="">Microphone</option>';
      camSel.style.display = state.stream && state.stream.getVideoTracks().length ? '' : 'none';
    } catch (_) { /* labels may be unavailable */ }
  }

  async function enableDevices(audioOnlyOverride) {
    if (state.destroyed) return false;
    if (!secureContextAvailable()) {
      showSecureBanner('Camera needs localhost or HTTPS — open http://127.0.0.1:8080/studio on this machine (MP3 upload still works over HTTP).');
      toast('Camera needs localhost or HTTPS', true);
      return false;
    }
    const wantAudioOnly = audioOnlyOverride !== undefined ? audioOnlyOverride : state.inputMode === 'mic';
    const dims = resDimensions();
    const audioCons = {
      echoCancellation: true, noiseSuppression: true, autoGainControl: state.autoGain,
    };
    if (state.micDeviceId) audioCons.deviceId = { exact: state.micDeviceId };
    const videoCons = {
      width: { ideal: dims.width }, height: { ideal: dims.height }, frameRate: { ideal: 24, max: 30 },
    };
    if (state.camDeviceId) videoCons.deviceId = { exact: state.camDeviceId };
    else videoCons.facingMode = 'user';

    let newStream = null;
    let firstErr = null;
    try {
      newStream = await navigator.mediaDevices.getUserMedia({ audio: audioCons, video: wantAudioOnly ? false : videoCons });
    } catch (err) {
      firstErr = err;
      if (!wantAudioOnly) {
        try {
          newStream = await navigator.mediaDevices.getUserMedia({ audio: false, video: videoCons });
          toast('Microphone unavailable — camera-only preview active; upload MP3 for voice', true, 5000);
        } catch (_) {
          try {
            newStream = await navigator.mediaDevices.getUserMedia({ audio: audioCons, video: false });
            toast('Camera unavailable — microphone-only stream active', false);
          } catch (err2) {
            const msg = (err2 && err2.name === 'NotAllowedError') || (firstErr && firstErr.name === 'NotAllowedError')
              ? 'Camera/mic permission was denied — allow access in browser address bar and click Enable again, or Upload MP3 voice.'
              : 'Could not open camera/microphone — check that no other app is using it or Upload MP3 voice.';
            if (!state.destroyed) { showSecureBanner(msg); toast(msg, true, 5500); setInstruction(msg); }
            return false;
          }
        }
      } else {
        const msg = err && err.name === 'NotAllowedError'
          ? 'Microphone permission denied — allow mic access in the browser address bar and click Enable again.'
          : 'Could not open microphone — check mic selection or upload an MP3 file instead.';
        if (!state.destroyed) { showSecureBanner(msg); toast(msg, true, 5000); setInstruction(msg); }
        return false;
      }
    }
    if (state.destroyed || !newStream) {
      if (newStream) newStream.getTracks().forEach(t => t.stop());
      return false;
    }
    stopCurrentStream();
    state.stream = newStream;
    state.cameraOnlyNoMic = newStream.getVideoTracks().length > 0 && newStream.getAudioTracks().length === 0;
    if (state.inputMode === 'webcam' && newStream.getVideoTracks().length) state.takeModeVideoOnMp3 = false;
    els.liveVideo.srcObject = newStream;
    els.liveVideo.muted = true;
    els.liveVideo.play().catch(() => {});

    setupMeter(newStream);
    await refreshDeviceLists();
    if (state.destroyed) return false;
    $('perf-sec-banner-host').innerHTML = '';
    state.reviewOpen = false;
    refreshAll();
    toast(state.inputMode === 'mic' || !newStream.getVideoTracks().length ? 'Microphone live — ready to record' : 'Camera & mic live — frame your face in the oval');
    setInstruction(state.inputMode === 'mic'
      ? 'Microphone live — watch the level meter and speak naturally. Auto-stop is 14.0s.'
      : 'Preview live: keep your face inside the oval with eyes on the line, then press Record (R).');
    return true;
  }

  function setupMeter(stream) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try {
      if (!state.audioCtx || state.audioCtx.state === 'closed') state.audioCtx = new AC();
      if (state.audioCtx.state === 'suspended') state.audioCtx.resume().catch(() => {});
      const ctx = state.audioCtx;
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.5;
      state.analyser = analyser;
      if (stream.getAudioTracks().length) {
        const src = ctx.createMediaStreamSource(stream);
        // Mic source goes ONLY to analyser — never to ctx.destination (prevents speaker feedback).
        src.connect(analyser);
        state.meterSource = src;
      }
      startMeterLoop();
    } catch (_) { /* meter optional */ }
  }

  function startMeterLoop() {
    if (state.meterRaf) cancelAnimationFrame(state.meterRaf);
    const buf = new Float32Array(512);
    const byteBuf = new Uint8Array(512);
    const loop = () => {
      if (state.destroyed) { state.meterRaf = 0; return; }
      const a = state.analyser;
      if (a) {
        try {
          let sumSq = 0, peak = 0;
          if (typeof a.getFloatTimeDomainData === 'function') {
            a.getFloatTimeDomainData(buf);
            for (let i = 0; i < buf.length; i += 1) { const v = buf[i]; sumSq += v * v; if (Math.abs(v) > peak) peak = Math.abs(v); }
          } else {
            a.getByteTimeDomainData(byteBuf);
            for (let i = 0; i < byteBuf.length; i += 1) { const v = (byteBuf[i] - 128) / 128; sumSq += v * v; if (Math.abs(v) > peak) peak = Math.abs(v); }
          }
          const rms = Math.sqrt(sumSq / buf.length);
          const pct = Math.round(Math.min(1, rms * 3.5) * 100);
          if (pct !== state.meterLastWidth) {
            els.meterFill.style.width = pct + '%';
            state.meterLastWidth = pct;
          }
          if (peak > 0.95 || rms > 0.4) state.meterClipUntil = performance.now() + 350;
          els.meterClip.classList.toggle('is-clipping', performance.now() < state.meterClipUntil);
          const ring = $('perf-mic-ring');
          if (ring) ring.style.transform = `scale(${(1 + Math.min(0.22, rms)).toFixed(3)})`;
        } catch (_) { /* ignore frame */ }
      }
      state.meterRaf = requestAnimationFrame(loop);
    };
    state.meterRaf = requestAnimationFrame(loop);
  }

  function playCountdownBeep(freq, durMs = 65) {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      if (!state.audioCtx || state.audioCtx.state === 'closed') state.audioCtx = new AC();
      if (state.audioCtx.state === 'suspended') state.audioCtx.resume().catch(() => {});
      const ctx = state.audioCtx;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = freq;
      osc.type = 'sine';
      gain.gain.setValueAtTime(0.12, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + durMs / 1000);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + durMs / 1000 + 0.01);
    } catch (_) { /* audio beep optional */ }
  }

  async function startRecording() {
    if (state.destroyed || state.stoppingBusy) return;
    if (state.inputMode === 'phone') { toast('Phone camera mode — record on your phone screen or switch to Webcam acting', true, 4500); return; }
    if (state.recording) { stopRecording(false); return; }
    if (state.countdown > 0) return;

    let seg = getSelectedSegment();
    if (!seg) seg = addSegment('');
    state.selectedId = seg.id;

    const wantAudioOnly = state.inputMode === 'mic';
    if (!state.stream) {
      if (state.inputMode === 'mp3') state.takeModeVideoOnMp3 = true;
      const ok = await enableDevices(wantAudioOnly);
      if (!ok || state.destroyed || !state.stream) {
        toast('Enable camera/mic first, or use Upload MP3 mode', true);
        return;
      }
    } else if (state.inputMode === 'mp3' && !state.takeModeVideoOnMp3) {
      state.takeModeVideoOnMp3 = true;
      if (!state.stream.getVideoTracks().length) {
        const ok = await enableDevices(false);
        if (!ok || state.destroyed || !state.stream) return;
      }
    }
    if (state.inputMode === 'mp3' && state.takeModeVideoOnMp3 && !state.stream.getVideoTracks().length) {
      const ok = await enableDevices(false);
      if (!ok || state.destroyed || !state.stream) return;
    }

    const stream = state.stream;
    const isAudioOnly = wantAudioOnly || stream.getVideoTracks().length === 0;
    if (typeof MediaRecorder === 'undefined') {
      toast('MediaRecorder is not supported in this browser — use Chrome/Chromium or Firefox, or Upload MP3', true, 5000);
      return;
    }
    const recStream = isAudioOnly ? new MediaStream(stream.getAudioTracks()) : stream;
    const mime = pickRecorderMime(isAudioOnly);
    let recorder = null;
    try {
      recorder = mime ? new MediaRecorder(recStream, {
        mimeType: mime,
        ...(isAudioOnly ? { audioBitsPerSecond: 192000 } : { videoBitsPerSecond: 4000000, audioBitsPerSecond: 192000 }),
      }) : new MediaRecorder(recStream);
    } catch (_) {
      try { recorder = new MediaRecorder(recStream); } catch (err2) {
        toast('Could not start MediaRecorder: ' + ((err2 && err2.message) || 'unsupported stream'), true);
        return;
      }
    }

    const token = (state.recSessionToken || 0) + 1;
    state.recSessionToken = token;
    const ctok = ++state.countdownToken;
    const chunks = [];
    recorder.ondataavailable = (e) => { if (e.data && e.data.size > 0) chunks.push(e.data); };
    recorder.onerror = (e) => {
      console.warn('MediaRecorder error', e && e.error);
    };
    recorder.onstop = () => handleRecorderStop(recorder, seg.id, isAudioOnly, mime || recorder.mimeType || (isAudioOnly ? 'audio/webm' : 'video/webm'), token, chunks);

    state.recorder = recorder;
    state.recMime = mime || recorder.mimeType || '';
    state.recIsAudioOnly = isAudioOnly;
    state.recSegmentId = seg.id;
    state.discardCurrent = false;
    state.closeAfterStop = false;
    state.paused = false;

    state.countdown = 3;
    els.countdown.classList.remove('is-hidden');
    els.countdown.textContent = '3';
    playCountdownBeep(660, 60);
    setFocusStep(3, false);
    setInstruction('Get ready — recording starts in 3…2…1. Keep eyes near the lens dot and face inside the oval.');
    for (let n = 2; n >= 1; n -= 1) {
      await sleep(800);
      if (state.destroyed || ctok !== state.countdownToken) return;
      state.countdown = n;
      els.countdown.textContent = String(n);
      playCountdownBeep(660, 60);
    }
    await sleep(800);
    if (state.destroyed || ctok !== state.countdownToken) return;
    state.countdown = 0;
    els.countdown.classList.add('is-hidden');
    playCountdownBeep(990, 85);

    try {
      recorder.start(250);
    } catch (err) {
      toast('Could not start recording: ' + ((err && err.message) || 'error'), true);
      state.recorder = null;
      refreshAll();
      return;
    }
    state.recording = true;
    state.paused = false;
    state.recActiveMs = 0;
    state.recLastTickPerf = performance.now();
    state.reviewOpen = false;
    state.reviewLoopKept = false;
    seg.status = 'recording';

    if (state.inputMode === 'mp3' && state.playMp3Speakers && state.mp3Blob) startMp3SpeakerPlayback(seg);

    state.recIntervalId = setInterval(() => {
      if (state.destroyed) return;
      const now = performance.now();
      const dt = now - state.recLastTickPerf;
      state.recLastTickPerf = now;
      if (!state.paused) state.recActiveMs += dt;
      updateRecordingIndicator();
      if (state.paused) {
        const pauseSec = dt > 0 ? state.recActiveMs / 1000 : 0;
        els.retakeBtn.title = pauseSec > 5 ? 'Paused — resume or stop' : '';
      }
      if (state.recActiveMs >= PERF_MAX_MS) stopRecording(false);
    }, 100);
    timers.add(state.recIntervalId);
    renderTakesAndReview();
    renderSegmentsList();
    updateRecordingIndicator();
    setInstruction('Speak naturally with your acting intention. This clip will auto-stop at 14.0s (under H3\'s 15s limit). Leave a short breath after the last word.');
  }

  function startMp3SpeakerPlayback(seg) {
    if (!state.mp3Blob) return;
    try {
      const audio = $('perf-mp3-audio');
      if (!audio.src) audio.src = makeObjectUrl(state.mp3Blob);
      audio.classList.remove('is-hidden');
      audio.muted = false;
      const absStartMs = (seg.plannedInMs || 0) + (seg.trimInMs || 0);
      audio.currentTime = absStartMs / 1000;
      audio.play().catch(() => {});
      state.mp3PlaybackActive = true;
    } catch (_) { /* optional */ }
  }

  function stopRecording(discard = false) {
    if (state.countdown > 0 && !state.recording) {
      state.countdownToken += 1;
      state.countdown = 0;
      els.countdown.classList.add('is-hidden');
      renderTakesAndReview();
      if (discard) closeStudio({ force: true });
      return;
    }
    if (!state.recording) return;
    state.discardCurrent = state.discardCurrent || discard;
    state.lastRecordedMs = Math.round(state.recActiveMs || 0);
    state.recording = false;
    state.paused = false;
    state.stoppingBusy = true;
    if (state.recIntervalId) { clearInterval(state.recIntervalId); timers.delete(state.recIntervalId); state.recIntervalId = 0; }
    try { const a = $('perf-mp3-audio'); if (a) a.pause(); } catch (_) {}
    els.countdown.classList.add('is-hidden');
    els.recOverlay.classList.add('is-hidden');
    const seg = state.segments.find(s => s.id === state.recSegmentId);
    if (seg && seg.status === 'recording') seg.status = 'review';
    try {
      if (state.recorder && state.recorder.state !== 'inactive') state.recorder.stop();
      else { state.stoppingBusy = false; }
    } catch (_) {
      state.stoppingBusy = false;
    }
    renderTakesAndReview();
    renderSegmentsList();
    setInstruction(discard ? 'Discarding recording…' : 'Processing take locally — opening instant preview and importing to server…');
  }

  function togglePauseRecording() {
    const rec = state.recorder;
    if (!state.recording || !rec) return;
    try {
      if (!state.paused && typeof rec.pause === 'function' && rec.state === 'recording') {
        rec.pause();
        state.paused = true;
      } else if (state.paused && typeof rec.resume === 'function' && rec.state === 'paused') {
        rec.resume();
        state.paused = false;
      }
    } catch (_) {}
    renderTakesAndReview();
    updateRecordingIndicator();
    setInstruction(state.paused ? 'Recording paused — press Resume or Stop. Paused time is not counted toward the 14.0s cap.' : 'Recording resumed — speak from where you left off.');
  }

  function probeBlobDurationMs(blob, isAudioOnly, fallbackMs) {
    return new Promise((resolve) => {
      let settled = false;
      const finish = (val) => { if (!settled) { settled = true; try { URL.revokeObjectURL(url); } catch (_) {} resolve(val); } };
      const url = URL.createObjectURL(blob);
      const el = document.createElement(isAudioOnly ? 'audio' : 'video');
      el.preload = 'metadata';
      el.muted = true;
      el.onloadedmetadata = () => {
        const d = el.duration;
        finish(Number.isFinite(d) && d > 0 ? Math.round(d * 1000) : fallbackMs);
      };
      el.onerror = () => finish(fallbackMs);
      setTimeout(() => finish(fallbackMs), 1200);
      el.src = url;
    });
  }

  async function handleRecorderStop(recorder, segId, isAudioOnly, mime, token, chunks) {
    if (token !== state.recSessionToken) return;
    state.stoppingBusy = false;
    if (state.recorder === recorder) state.recorder = null;
    state.recording = false;
    state.paused = false;
    if (state.recIntervalId) { clearInterval(state.recIntervalId); timers.delete(state.recIntervalId); state.recIntervalId = 0; }
    els.recOverlay.classList.add('is-hidden');

    const discard = !!state.discardCurrent;
    const closeAfter = !!state.closeAfterStop;
    state.discardCurrent = false;
    state.closeAfterStop = false;
    const activeMs = Math.round(state.lastRecordedMs || state.recActiveMs || 0);

    const seg = state.segments.find(s => s.id === segId);
    if (discard || !seg || state.destroyed) {
      if (seg && !state.destroyed) seg.status = seg.takes.length ? 'recorded' : 'pending';
      if (!state.destroyed) { refreshAll(); if (!closeAfter) setInstruction('Discarded recording — earlier takes were kept.'); }
      if (closeAfter) closeStudio({ force: true });
      return;
    }

    if (activeMs < PERF_MIN_MS) {
      seg.status = seg.takes.length ? 'recorded' : 'pending';
      toast('Too short (<0.5s) — record a little longer', true, 4000);
      refreshAll();
      setInstruction('Too short (<0.5s) — record a little longer (minimum 0.5s, maximum 14.0s).');
      if (closeAfter) closeStudio({ force: true });
      return;
    }

    const blob = new Blob(chunks, { type: (mime || '').split(';')[0] || (isAudioOnly ? 'audio/webm' : 'video/webm') });
    let durMs = activeMs;
    try { durMs = await probeBlobDurationMs(blob, isAudioOnly, activeMs); } catch (_) { /* fallback */ }
    if (state.destroyed) return;
    if (durMs < PERF_MIN_MS) {
      seg.status = seg.takes.length ? 'recorded' : 'pending';
      toast('Too short (<0.5s) — record a little longer', true, 4000);
      refreshAll();
      setInstruction('Too short (<0.5s) — record a little longer.');
      if (closeAfter) closeStudio({ force: true });
      return;
    }

    const objUrl = makeObjectUrl(blob);
    const outMs = Math.min(Math.max(PERF_MIN_MS, Math.round(durMs)), PERF_MAX_MS);
    const take = {
      localId: uid('tkl'),
      label: 'Take ' + (seg.takes.length + 1),
      takeId: '', videoUrl: '', silentVideoUrl: '', voiceWavUrl: '', posterUrl: '',
      hasAudio: !isAudioOnly, durationMs: Math.round(durMs), importedDurationMs: outMs,
      importedInMs: 0, importedOutMs: outMs, status: 'importing', error: '',
      isAudioOnly, isMp3Slice: false, sourceBlob: blob, objectUrl: objUrl,
    };
    seg.takes.push(take);
    seg.selectedTakeId = take.localId;
    seg.trimInMs = 0;
    seg.trimOutMs = outMs;
    seg.targetMs = outMs;
    seg.trimmed = false;
    seg.recorded = true;
    seg.status = 'importing';
    state.reviewOpen = true;
    state.reviewLoadedKey = '';
    setFocusStep(4, false);
    recomputeSceneStarts();
    refreshAll();
    setInstruction(`${seg.label} ${take.label} recorded (${fmtS(outMs, 2)}s) — review instantly while server transcodes 24fps MP4 and voice WAV. Earlier takes are kept.`);
    importTakeWindow(seg, take, 0, outMs);
    scheduleSave();

    if (closeAfter) {
      state.closeAfterImportTakeId = take.localId;
      state.closeSafetyTimer = later(() => { closeStudio({ force: true }); }, 60000);
    }
  }

  function keepAndNext() {
    const seg = getSelectedSegment();
    if (seg) seg.status = seg.status === 'staged' ? 'staged' : (seg.takes.length ? 'recorded' : seg.status);
    const next = state.segments.find((s, i) => i > state.segments.indexOf(seg) && !activeTake(s)) || state.segments[state.segments.indexOf(seg) + 1];
    if (next) {
      selectSegment(next.id, { review: false });
      setFocusStep(3, false);
      setInstruction(`Kept ${seg ? seg.label : ''} — now on ${next.label}. Press Record when ready (T to retake anytime).`);
    } else {
      toast('All segments reviewed — Stage selected or Stage ALL kept');
      setFocusStep(5, false);
    }
    scheduleSave();
  }

  // ---------------- Face snapshot ----------------

  async function snapshotFace() {
    const video = els.liveVideo;
    if (!state.stream || !video.videoWidth) {
      toast('Enable camera & preview first to snapshot your face', true);
      return null;
    }
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth || 960;
    canvas.height = video.videoHeight || 540;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.92);
    state.snapshotDataUrl = dataUrl;
    state.saveFaceSnapshot = true;
    refreshAll();
    setInstruction('Face snapshot captured (JPEG) — review thumbnail next to Snapshot face.');
    if (state.useSnapshotAsFace) {
      try {
        const url = await uploadImageBlobToMedia(blobFromDataUrl(dataUrl), 'acting_face.jpg');
        if (state.destroyed) return dataUrl;
        if (url) {
          state.faceOverrideUrl = url;
          refreshAll();
          scheduleSave();
          toast('Snapshot set as character face ref for staging');
          setInstruction('Snapshot face attached as <Picture 1> (uploaded to /media and used on stage).');
        }
      } catch (err) {
        toast('Snapshot kept locally — upload face override failed: ' + ((err && err.message) || ''), true);
      }
    }
    return dataUrl;
  }

  function blobFromDataUrl(dataUrl) {
    const parts = dataUrl.split(',');
    const bin = atob(parts[1] || '');
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) arr[i] = bin.charCodeAt(i);
    return new Blob([arr], { type: 'image/jpeg' });
  }
  // ---------------- Staging ----------------

  function dispatchCanvasRefresh() {
    try { window.dispatchEvent(new CustomEvent('flick:refresh-canvas')); } catch (_) {}
  }

  function itemForSegment(seg, v) {
    const item = v ? v.item : segmentStageValidation(seg).item;
    if (seg.promptOverride && seg.promptOverride.trim()) {
      item.prompt = seg.promptOverride.trim();
      item.motion_prompt = item.prompt;
    }
    return item;
  }

  async function stageSelected() {
    if (state.stagingBusy) return;
    const seg = getSelectedSegment();
    if (!seg) { toast('Select a segment to stage first', true); return; }
    if (!state.projectId) { toast('Project id missing — open from a project scene canvas', true); return; }
    const v = segmentStageValidation(seg);
    if (!v.ok) {
      const first = v.errors[0] || 'Segment is not ready to stage';
      toast(first, true, 5000);
      setInstruction('Fix before staging: ' + v.errors.join(' · '));
      const msg = first.toLowerCase();
      if (msg.includes('face') || msg.includes('character')) {
        setFocusStep(1, false);
        $('perf-char-section').scrollIntoView({ block: 'nearest' });
        $('perf-char-select').focus();
      } else if (msg.includes('duration') || msg.includes('0.5s') || msg.includes('14.0s')) {
        setFocusStep(4, false);
      }
      return;
    }
    state.stagingBusy = true;
    const btn = $('perf-stage-selected-btn');
    btn.disabled = true;
    btn.textContent = 'Staging…';
    try {
      const item = itemForSegment(seg, v);
      if (state.targetNodeId && state.genId) {
        const patchBody = {
          prompt: item.prompt,
          motion_prompt: item.prompt,
          refs: item.refs,
          model: 'h3-pod-ref-video',
          provider: 'runpod_pod',
          duration_s: item.duration_s,
          ref_target_length: item.ref_target_length,
          voice_mode: item.voice_mode,
          original_audio_path: item.original_audio_path,
          perf_preset: 'acting',
          mention_map_json: '',
          video_action: 'omni',
        };
        const g = await api('/api/v1/generations/' + encodeURIComponent(state.genId), 'PATCH', patchBody);
        seg.status = 'staged';
        seg.stagedGenId = state.genId;
        await saveSessionNow(false);
        closeStudio({ force: true });
        dispatchCanvasRefresh();
        if (typeof state.onStaged === 'function') state.onStaged({ genId: state.genId, nodeId: state.targetNodeId });
        if (typeof state.onApplied === 'function') state.onApplied({ genId: state.genId, nodeId: state.targetNodeId });
        try {
          const m = await import('./cv_video_panel.js');
          await m.openVideoPanelForNode(state.targetNodeId, { gen: g, mode: 'omni' });
        } catch (err) { console.warn('Reopen video panel failed:', err); }
        return;
      }

      const body = {
        kind: 'video',
        project_id: state.projectId,
        scene_id: state.sceneId,
        canvas_id: state.canvasId,
        model: 'h3-pod-ref-video',
        provider: 'runpod_pod',
        title: 'Acting ref2va · ' + seg.label,
        prompt: item.prompt,
        motion_prompt: item.prompt,
        aspect_ratio: state.aspectRatio || '16:9',
        resolution: state.resolution || 'preview',
        format: 'mp4',
        duration_s: item.duration_s,
        refs: item.refs,
        video_action: 'omni',
        mention_map_json: '',
        perf_preset: 'acting',
        ref_target_length: item.ref_target_length,
        voice_mode: item.voice_mode,
        original_audio_path: item.original_audio_path,
        shot_id: seg.shotId || state.shotId || '',
        anchor_node_id: state.anchorNodeId || state.nearNodeId || '',
        x: state.x || 0,
        y: state.y || 0,
      };
      const ph = await api('/api/v1/generations/placeholder', 'POST', body);
      seg.status = 'staged';
      seg.stagedGenId = ph.gen_id || '';
      seg.stagedNodeId = ph.node_id || '';
      await saveSessionNow(false);
      closeStudio({ force: true });
      dispatchCanvasRefresh();
      if (typeof state.onStaged === 'function') state.onStaged({ genId: ph.gen_id, nodeId: ph.node_id });
      toast(`Staged ${seg.label} on canvas (${item.ref_target_length}f <15s)`);

      try {
        const m = await import('./cv_video_panel.js');
        let found = false;
        for (let i = 0; i < 20; i += 1) {
          const nodes = (S.canvasData && Array.isArray(S.canvasData.nodes)) ? S.canvasData.nodes : [];
          if (nodes.some(n => n.id === ph.node_id)) { found = true; await sleep(350); break; }
          await sleep(200);
        }
        if (found) {
          try {
            window.dispatchEvent(new CustomEvent('flick:locate-node', { detail: { nodeId: ph.node_id, sceneId: (ph.gen && ph.gen.scene_id) || state.sceneId, canvasId: (ph.gen && ph.gen.canvas_id) || state.canvasId } }));
          } catch (_) {}
          await sleep(200);
        }
        const res = await m.openVideoPanelForNode(ph.node_id, { gen: ph.gen, mode: 'omni' });
        if (!res && !found) toast('Staged on canvas — open Canvas view and click the new video card to review & Run', false, 5000);
      } catch (err) {
        console.warn('openVideoPanelForNode after stage:', err);
        toast('Staged on canvas — open the new video card to review and Run', false, 4500);
      }
    } catch (err) {
      const msg = (err && err.message) || 'Staging failed';
      toast('Stage failed: ' + msg, true, 6000);
      setInstruction('Stage failed: ' + msg + ' — check RunPod model/terms settings or refs.');
    } finally {
      state.stagingBusy = false;
      if (!state.destroyed) {
        btn.disabled = false;
        btn.textContent = 'Stage selected segment';
        refreshAll();
      }
    }
  }

  function closePreflight() {
    if (state.preflightPop) {
      state.preflightPop.remove();
      state.preflightPop = null;
    }
  }

  function openPreflightOverlay() {
    closePreflight();
    const rows = state.segments.map(seg => ({ seg, v: segmentStageValidation(seg) }));
    const readyRows = rows.filter(r => r.v.ok);
    const wrap = document.createElement('div');
    wrap.className = 'perf-suboverlay';
    wrap.style.zIndex = '1330';
    wrap.id = 'perf-preflight-overlay';
    wrap.innerHTML = `
      <div class="perf-pop-card" role="dialog" aria-modal="true" aria-label="Batch preflight review">
        <div class="perf-pop-head">
          <span>Batch preflight — Stage ALL kept segments</span>
          <button type="button" class="perf-icon-close" data-pf-close="1" aria-label="Close preflight">×</button>
        </div>
        <div class="perf-pop-body">
          <div class="perf-muted" style="margin-bottom:10px">${readyRows.length} of ${rows.length} segments pass preflight. Failing segments are skipped unless you Fix them — click Fix to jump straight to the issue.</div>
          ${rows.map(({ seg, v }) => {
            const dur = segmentDurationMs(seg);
            const len = v.item.ref_target_length;
            const thumb = v.media.charImageUrl;
            return `<div class="perf-pf-row${v.ok ? '' : ' has-err'}" data-pf-row="${esc(seg.id)}">
              ${thumb ? `<img class="perf-pf-thumb" src="${esc(thumb)}" alt="face">` : '<div class="perf-pf-thumb"></div>'}
              <div class="perf-pf-main">
                <div class="perf-pf-title"><span>${esc(seg.label)} · ${esc((seg.text || (seg.isMp3Slice ? 'MP3 audio slice' : 'Silent')).slice(0, 55))}</span>
                  <span class="perf-muted">${dur} ms (${fmtS(dur, 2)}s) · ${len}f (${outSecondsForLength(len).toFixed(2)}s)</span>
                  <span class="perf-tag-chip">${v.item.voice_mode}</span>
                </div>
                ${v.ok ? `<div class="perf-pf-ok">✓ Ready — ${v.item.refs.map(r => r.kind).join(', ')} refs · prompt tags matched</div>`
                  : `<div class="perf-pf-err">${v.errors.map(e => esc(e)).join('<br>')}</div>`}
              </div>
              <button type="button" class="perf-btn perf-btn-sm" data-pf-fix="${esc(seg.id)}">Fix</button>
            </div>`;
          }).join('')}
        </div>
        <div class="perf-pop-foot">
          <span class="perf-muted" style="margin-right:auto">One batch approval — not ${readyRows.length} separate dialogs.</span>
          <button type="button" class="perf-btn" data-pf-close="1">Cancel</button>
          <button type="button" class="perf-btn perf-btn-accent" id="perf-preflight-confirm"${readyRows.length ? '' : ' disabled'}>Stage ${readyRows.length} ready segment${readyRows.length === 1 ? '' : 's'} ▸</button>
        </div>
      </div>`;
    rootEl.appendChild(wrap);
    state.preflightPop = wrap;
    wrap.addEventListener('click', async (e) => {
      if (e.target === wrap || e.target.closest('[data-pf-close]')) { closePreflight(); return; }
      const fixBtn = e.target.closest('[data-pf-fix]');
      if (fixBtn) {
        const id = fixBtn.getAttribute('data-pf-fix');
        closePreflight();
        selectSegment(id, { review: true });
        const seg = getSelectedSegment();
        if (seg) {
          const hasFaceErr = !resolveSegmentMedia(seg).charImageUrl;
          setFocusStep(hasFaceErr ? 1 : 3, false);
          if (hasFaceErr) $('perf-char-section').scrollIntoView({ block: 'nearest' });
        }
        setInstruction('Fix highlighted segment: ' + (seg ? (segmentStageValidation(seg).errors[0] || 'check take and duration') : ''));
        return;
      }
      const confirmBtn = e.target.closest('#perf-preflight-confirm');
      if (confirmBtn && !confirmBtn.disabled) {
        confirmBtn.disabled = true;
        confirmBtn.textContent = 'Staging batch…';
        try {
          await submitBatchStage(readyRows.map(r => r.seg));
        } catch (_) {
          confirmBtn.disabled = false;
          confirmBtn.textContent = `Stage ${readyRows.length} ready segment(s) ▸`;
        }
      }
    });
  }

  async function submitBatchStage(segsToStage) {
    const items = segsToStage.map(s => itemForSegment(s, null));
    try {
      const res = await api('/api/v1/generations/stage', 'POST', {
        project_id: state.projectId, items, chat_id: '',
      });
      segsToStage.forEach(s => { s.status = 'staged'; });
      closePreflight();
      await saveSessionNow(false);
      dispatchCanvasRefresh();
      if (res.model_switch_notice) toast(res.model_switch_notice, false, 6000);
      if (typeof state.onStaged === 'function') state.onStaged({ genIds: res.gen_ids || [], approvalId: res.approval_id || '' });

      if (res.approval_id) {
        // Close studio so Approvals overlay (lower z-index) is fully visible and clickable.
        closeStudio({ force: true });
        dispatchCanvasRefresh();
        toast('Batch staged — review approvals to run', false, 4500);
        try {
          const { openApprovalsModal } = await import('./views_chat.js');
          await openApprovalsModal(res.approval_id);
        } catch (err) {
          console.warn('openApprovalsModal failed:', err);
          const btn = document.getElementById('tb-approvals');
          if (btn) btn.click();
        }
        return;
      }
      refreshAll();
      const n = res.staged || items.length;
      const msg = `Staged ${n} segment(s) on canvas`;
      const firstNode = (res.node_ids && res.node_ids[0]) || '';
      $('perf-stage-banner-host').innerHTML = `<div class="perf-banner-stage" id="perf-stage-success-banner"><span>✓ ${esc(msg)}${res.model_switch_notice ? ' · ' + esc(res.model_switch_notice) : ''}</span><button type="button" class="perf-btn perf-btn-sm" id="perf-view-canvas-btn">View on canvas</button></div>`;
      const vbtn = $('perf-view-canvas-btn');
      if (vbtn) vbtn.onclick = () => {
        const sid = state.sceneId, cid = state.canvasId;
        closeStudio({ force: true });
        dispatchCanvasRefresh();
        if (firstNode) setTimeout(() => {
          window.dispatchEvent(new CustomEvent('flick:locate-node', { detail: { nodeId: firstNode, sceneId: sid, canvasId: cid } }));
        }, 400);
      };
      toast(msg);
      setInstruction(`${msg}. Open each card's Video panel or Approvals to run H3 ref2va — outputs stay <15s (${targetLengthForMs(12000)}–345 frames).`);
      scheduleSave();
    } catch (err) {
      const msg = (err && err.message) || 'Batch stage failed';
      toast('Batch stage failed: ' + msg, true, 6000);
      setInstruction('Batch stage failed: ' + msg);
      throw err;
    }
  }

  function stageAllKept() {
    if (state.stagingBusy) return;
    if (!state.segments.length) { toast('Add or split segments first', true); return; }
    openPreflightOverlay();
  }

  // ---------------- Popovers & close flow ----------------

  function closeOpenPop() {
    if (state.openPop) { state.openPop.remove(); state.openPop = null; }
  }

  function openWhyPopover() {
    closeOpenPop();
    const wrap = document.createElement('div');
    wrap.className = 'perf-suboverlay';
    wrap.style.zIndex = '1330';
    wrap.id = 'perf-why-popover';
    wrap.innerHTML = `
      <div class="perf-pop-card" role="dialog" aria-modal="true" aria-label="Why clips must be under 15 seconds">
        <div class="perf-pop-head"><span>Why every segment &amp; generated video stays under 15s</span><button type="button" class="perf-icon-close" data-pop-close="1">×</button></div>
        <div class="perf-pop-body">
          <p><strong>MiniMax H3 ref video input range is 2–15s</strong> at 24 fps, and standalone audio references are capped at ≤15s. Anything longer gets truncated unpredictably.</p>
          <p><strong>Trained frame window is 124–362 frames on the 17n+5 grid:</strong> 124 frames = 5.17s, 345 frames = 14.375s, and 362 frames = 15.083s (which exceeds 15s!).</p>
          <p>Acting Studio snaps every segment to the smallest <code>17n+5</code> length ≥ your kept clip and caps it at <strong>345 frames (14.375s)</strong>. Recording auto-stops at 14.0s with an amber warning at 12s so your performance never runs past the output window.</p>
          <p><strong>Long scripts or MP3s become multiple segments:</strong> Auto-split script uses pause/word budgets (default 12s) and MP3 upload slices on silence pauses into spans ≤14s. Each segment renders as its own &lt;15s shot clip that you assemble on your scene timeline.</p>
        </div>
        <div class="perf-pop-foot"><button type="button" class="perf-btn perf-btn-primary" data-pop-close="1">Got it</button></div>
      </div>`;
    rootEl.appendChild(wrap);
    state.openPop = wrap;
    wrap.addEventListener('click', (e) => { if (e.target === wrap || e.target.closest('[data-pop-close]')) closeOpenPop(); });
  }

  function openShortcutsPopover() {
    closeOpenPop();
    const wrap = document.createElement('div');
    wrap.className = 'perf-suboverlay';
    wrap.style.zIndex = '1330';
    wrap.id = 'perf-shortcuts-popover';
    wrap.innerHTML = `
      <div class="perf-pop-card" role="dialog" aria-modal="true" aria-label="Keyboard shortcuts">
        <div class="perf-pop-head"><span>Keyboard shortcuts</span><button type="button" class="perf-icon-close" data-pop-close="1">×</button></div>
        <div class="perf-pop-body">
          <div class="perf-kbd-list">
            <span class="perf-kbd">R</span><span>Record / Stop toggle (never fires while typing in a field)</span>
            <span class="perf-kbd">T</span><span>Retake current segment (keeps earlier takes in take strip)</span>
            <span class="perf-kbd">Space</span><span>Play / pause review preview</span>
            <span class="perf-kbd">I / O</span><span>Set trim In / Out at preview playhead</span>
            <span class="perf-kbd">← / →</span><span>Previous / next segment</span>
            <span class="perf-kbd">1 – 5</span><span>Toggle Face oval / Grid / Lens dot / Safe frame / Clean preview</span>
            <span class="perf-kbd">?</span><span>Show or hide this shortcuts popover</span>
            <span class="perf-kbd">Esc</span><span>Close popover first, else close studio (asks while recording)</span>
          </div>
        </div>
        <div class="perf-pop-foot"><button type="button" class="perf-btn perf-btn-primary" data-pop-close="1">Close</button></div>
      </div>`;
    rootEl.appendChild(wrap);
    state.openPop = wrap;
    wrap.addEventListener('click', (e) => { if (e.target === wrap || e.target.closest('[data-pop-close]')) closeOpenPop(); });
  }

  function closeCloseConfirm() {
    if (state.closeConfirmPop) { state.closeConfirmPop.remove(); state.closeConfirmPop = null; }
  }

  function requestCloseStudio() {
    if (state.destroyed) return;
    if (state.recording || state.countdown > 0) {
      if (state.closeConfirmPop) return;
      const wrap = document.createElement('div');
      wrap.className = 'perf-suboverlay high';
      wrap.style.zIndex = '1335';
      wrap.innerHTML = `
        <div class="perf-pop-card perf-pop-sm" role="dialog" aria-modal="true" aria-label="Recording in progress">
          <div class="perf-pop-head"><span>Recording in progress</span></div>
          <div class="perf-pop-body">You are currently ${state.recording ? 'recording a take (' + fmtS(state.recActiveMs, 1) + 's captured)' : 'in the recording countdown'}. What would you like to do with it?</div>
          <div class="perf-pop-foot">
            <button type="button" class="perf-btn" id="perf-confirm-cancel">Cancel (keep recording)</button>
            <button type="button" class="perf-btn perf-btn-primary" id="perf-confirm-keep">Stop &amp; keep take</button>
            <button type="button" class="perf-btn" id="perf-confirm-discard">Discard take &amp; close</button>
          </div>
        </div>`;
      rootEl.appendChild(wrap);
      state.closeConfirmPop = wrap;
      wrap.querySelector('#perf-confirm-cancel').onclick = () => closeCloseConfirm();
      wrap.querySelector('#perf-confirm-keep').onclick = () => {
        closeCloseConfirm();
        if (state.recording) {
          state.closeAfterStop = true;
          stopRecording(false);
          setInstruction('Stopping and importing your final take before closing…');
        } else {
          state.countdownToken += 1;
          state.countdown = 0;
          closeStudio({ force: true });
        }
      };
      wrap.querySelector('#perf-confirm-discard').onclick = () => {
        closeCloseConfirm();
        state.discardCurrent = true;
        state.countdownToken += 1;
        if (state.recorder && state.recorder.state !== 'inactive') {
          try { state.recorder.stop(); } catch (_) {}
        }
        closeStudio({ force: true });
      };
      return;
    }
    closeStudio({ force: true });
  }

  function debugSnapshot() {
    return {
      projectId: state.projectId, sceneId: state.sceneId, canvasId: state.canvasId, shotId: state.shotId,
      inputMode: state.inputMode, pairingMode: state.pairingMode, voiceMode: state.voiceMode,
      focusStep: state.focusStep, recording: state.recording, paused: state.paused,
      countdown: state.countdown, recordingMs: Math.round(state.recActiveMs || 0),
      selectedId: state.selectedId, hasStream: !!state.stream,
      charImageUrl: currentCharImageUrl(), hasScene: state.hasScene, sceneImageUrl: state.sceneImageUrl,
      hasMp3: !!state.mp3B64, mp3DurationMs: state.mp3DurationMs, mp3Name: state.mp3Name,
      pendingJobs: state.pendingJobs.size, lastInstruction: state.lastInstruction || '',
      instruction: els.instruction ? els.instruction.textContent : '',
      segments: state.segments.map(s => {
        const m = resolveSegmentMedia(s);
        return {
          id: s.id, label: s.label, text: s.text, status: s.status,
          targetMs: s.targetMs, durationMs: segmentDurationMs(s),
          plannedInMs: s.plannedInMs, plannedOutMs: s.plannedOutMs,
          trimInMs: s.trimInMs, trimOutMs: s.trimOutMs,
          selectedTakeId: s.selectedTakeId, sliceVoiceWavUrl: s.sliceVoiceWavUrl || '',
          stageErrors: segmentStageValidation(s).errors,
          refPaths: (m.perfVideoUrl || m.voiceWavUrl) ? buildActingStageItem({
            projectId: state.projectId, sceneId: state.sceneId, shotId: s.shotId || '',
            characterName: selectedCharacterName(), charImageUrl: m.charImageUrl, sceneImageUrl: m.sceneImageUrl,
            perfVideoUrl: m.perfVideoUrl, voiceWavUrl: m.voiceWavUrl, originalAudioUrl: m.originalAudioUrl,
            mode: state.pairingMode, voiceMode: state.voiceMode, targetMs: m.durMs, dialogue: s.text,
          }).refs.map(r => r.path) : [],
          takes: (s.takes || []).map(t => ({
            localId: t.localId, label: t.label, status: t.status, takeId: t.takeId || '',
            videoUrl: t.videoUrl || '', silentVideoUrl: t.silentVideoUrl || '', voiceWavUrl: t.voiceWavUrl || '',
            hasAudio: !!t.hasAudio, durationMs: t.durationMs || 0, importedDurationMs: t.importedDurationMs || 0, error: t.error || '',
          })),
        };
      }),
    };
  }

  function closeStudio(o = {}) {
    if (state.destroyed) return;
    if (state.recording && !o.force) { requestCloseStudio(); return; }
    if (!o.skipSave && state.sessionLoaded && state.projectId) {
      try { saveSessionNow(false); } catch (_) {}
    }
    state.destroyed = true;
    if (phoneWidgetCtl) { try { phoneWidgetCtl.dispose(); } catch (_) {} phoneWidgetCtl = null; }
    state.countdownToken += 1;
    state.recSessionToken = (state.recSessionToken || 0) + 1;
    state.discardCurrent = true;

    document.removeEventListener('keydown', onKeyDownCapture, true);
    for (const id of timers) { clearTimeout(id); clearInterval(id); }
    timers.clear();
    if (state.autoSaveTimer) clearTimeout(state.autoSaveTimer);
    if (state.recIntervalId) clearInterval(state.recIntervalId);
    state.pendingJobs.forEach(entry => { if (entry.timer) clearInterval(entry.timer); });
    state.pendingJobs.clear();
    if (state.meterRaf) cancelAnimationFrame(state.meterRaf);
    if (state.reviewRaf) cancelAnimationFrame(state.reviewRaf);
    state.meterRaf = 0; state.reviewRaf = 0;

    try {
      if (state.recorder && state.recorder.state !== 'inactive') { state.discardCurrent = true; state.recorder.stop(); }
    } catch (_) {}
    state.recorder = null;
    stopCurrentStream();
    for (const el of [els.liveVideo, els.reviewVideo, els.reviewAudio, $('perf-mp3-audio')]) {
      if (el) { try { el.pause(); el.removeAttribute('src'); el.srcObject = null; } catch (_) {} }
    }
    if (state.audioCtx && state.audioCtx.state !== 'closed') {
      try { state.audioCtx.close().catch(() => {}); } catch (_) {}
    }
    if (rootEl.parentNode) rootEl.parentNode.removeChild(rootEl);
    document.body.style.overflow = savedBodyOverflow;
    for (const u of objectUrls) { try { URL.revokeObjectURL(u); } catch (_) {} }
    objectUrls.clear();
  }

  // ---------------- Global keyboard (capture, guarded) ----------------

  function onKeyDownCapture(e) {
    if (state.destroyed || !rootEl.isConnected) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (state.preflightPop) { closePreflight(); return; }
      if (state.closeConfirmPop) { closeCloseConfirm(); return; }
      if (state.openPop) { closeOpenPop(); return; }
      requestCloseStudio();
      return;
    }
    e.stopPropagation();
    const tag = (e.target && e.target.tagName) || '';
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(tag) || (e.target && e.target.isContentEditable);
    if (typing || e.ctrlKey || e.metaKey || e.altKey) return;

    if (e.key === 'r' || e.key === 'R') { e.preventDefault(); startRecording(); return; }
    if (e.key === 't' || e.key === 'T') {
      e.preventDefault();
      if (state.recording) { setInstruction('Stop the current recording first, then press T to Retake.'); return; }
      const seg = getSelectedSegment();
      if (!seg || !seg.takes.length) { toast('Record a take first — Retake records a new take for this segment', false); return; }
      startRecording();
      return;
    }
    if (e.key === ' ') {
      e.preventDefault();
      const seg = getSelectedSegment();
      if (state.recording) return;
      if (!state.reviewOpen && seg && activeTake(seg)) { state.reviewOpen = true; renderTakesAndReview(); }
      const media = currentReviewMediaEl();
      if (media) { if (media.paused) { media.play().catch(() => {}); startReviewRaf(); } else media.pause(); }
      return;
    }
    if (e.key === 'i' || e.key === 'I') { e.preventDefault(); markTrimAtPlayhead('in'); return; }
    if (e.key === 'o' || e.key === 'O') { e.preventDefault(); markTrimAtPlayhead('out'); return; }
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      const idx = state.segments.findIndex(s => s.id === state.selectedId);
      const nextIdx = e.key === 'ArrowLeft' ? Math.max(0, idx - 1) : Math.min(state.segments.length - 1, idx + 1);
      if (state.segments[nextIdx]) selectSegment(state.segments[nextIdx].id, { review: true });
      return;
    }
    if (e.key >= '1' && e.key <= '5') {
      e.preventDefault();
      const keys = ['oval', 'grid', 'lens', 'safe'];
      const k = Number(e.key);
      if (k <= 4) state.guides[keys[k - 1]] = !state.guides[keys[k - 1]];
      else state.cleanPreview = !state.cleanPreview;
      applyGuideVisibility();
      scheduleSave();
      return;
    }
    if (e.key === '?') {
      e.preventDefault();
      if (state.openPop) closeOpenPop(); else openShortcutsPopover();
    }
  }
  document.addEventListener('keydown', onKeyDownCapture, true);

  // ---------------- Wire UI events ----------------

  rootEl.addEventListener('click', (e) => {
    if (e.target === rootEl) requestCloseStudio();
  });

  $('perf-close-btn').addEventListener('click', requestCloseStudio);
  $('perf-why-btn').addEventListener('click', () => {
    if (state.openPop && state.openPop.id === 'perf-why-popover') closeOpenPop(); else openWhyPopover();
  });
  $('perf-shortcuts-btn').addEventListener('click', () => {
    if (state.openPop && state.openPop.id === 'perf-shortcuts-popover') closeOpenPop(); else openShortcutsPopover();
  });
  $('perf-save-pill').addEventListener('click', () => saveSessionNow(true));
  $('perf-save-btn').addEventListener('click', () => saveSessionNow(true));
  $('perf-reset-session').addEventListener('click', async () => {
    if (state.recording || state.countdown > 0) { toast('Stop recording before clearing session', true); return; }
    try {
      await api('/api/v1/performance/session', 'POST', {
        project_id: state.projectId, scene_id: state.sceneId, action: 'clear', session_json: '{}',
      });
      state.segments = [newSegment('')];
      state.selectedId = state.segments[0].id;
      state.reviewOpen = false;
      recomputeSceneStarts();
      refreshAll();
      setInstruction('Cleared saved session for this scene — fresh blank segment ready.');
      toast('Session cleared');
    } catch (err) {
      toast('Could not clear session: ' + ((err && err.message) || 'error'), true);
    }
  });

  rootEl.querySelectorAll('.perf-step').forEach(btn => {
    btn.addEventListener('click', () => {
      const step = Number(btn.getAttribute('data-step')) || 1;
      setFocusStep(step, true);
      setInstruction(STEP_HINTS[step] || '');
    });
  });

  $('perf-add-seg').addEventListener('click', () => addSegment(''));
  $('perf-autosplit-btn').addEventListener('click', autoSplitScript);
  $('perf-upload-mp3-btn').addEventListener('click', () => $('perf-mp3-input').click());
  $('perf-mp3-pick-inline').addEventListener('click', () => $('perf-mp3-input').click());
  $('perf-mp3-input').addEventListener('change', (e) => {
    const f = e.target.files && e.target.files[0];
    if (f) handleMp3File(f);
    e.target.value = '';
  });
  $('perf-split-budget').addEventListener('change', (e) => {
    state.splitBudgetMs = Number(e.target.value) || 12000;
    scheduleSave();
  });

  // Drag & drop MP3 onto segments card
  const segCard = $('perf-segments-panel');
  segCard.addEventListener('dragover', (e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; $('perf-drop-hint').classList.add('is-dragover'); });
  segCard.addEventListener('dragleave', () => $('perf-drop-hint').classList.remove('is-dragover'));
  segCard.addEventListener('drop', (e) => {
    e.preventDefault();
    $('perf-drop-hint').classList.remove('is-dragover');
    const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (f) handleMp3File(f);
  });

  els.segList.addEventListener('click', (e) => {
    const actBtn = e.target.closest('[data-seg-act]');
    if (actBtn && !actBtn.disabled) {
      const id = actBtn.getAttribute('data-seg-id');
      const act = actBtn.getAttribute('data-seg-act');
      if (act === 'split') splitSegmentAtMidpoint(id);
      else if (act === 'merge') mergeSegmentWithNext(id);
      else if (act === 'del') deleteSegment(id);
      return;
    }
    const row = e.target.closest('.perf-seg-row');
    if (row) selectSegment(row.getAttribute('data-seg-id'), { review: true });
  });

  rootEl.querySelectorAll('.perf-mode-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const mode = btn.getAttribute('data-input-mode');
      if (state.recording || state.countdown > 0) { toast('Stop recording before switching input mode', true); return; }
      state.inputMode = mode;
      state.reviewOpen = false;
      if (mode === 'phone' && state.stream) stopCurrentStream();
      applyGuideVisibility();
      refreshAll();
      scheduleSave();
      if (mode === 'phone') setInstruction('Scan the QR code on your phone to record there — phone clips transfer straight into the selected segment below.');
      else if (mode === 'mp3') setInstruction('Upload an MP3 line or dialogue track. Anything longer than 14s is split on the timeline into segments, each strictly under 15s.');
      else if (mode === 'mic') setInstruction('Mic dialogue only — record audio takes with your microphone (no camera needed), or upload MP3.');
      else setInstruction('Choose camera and microphone. Sit facing a light source and keep your face inside the oval.');
    });
  });

  $('perf-enable-cam').addEventListener('click', () => enableDevices(state.inputMode === 'mic'));
  $('perf-enable-cam-center').addEventListener('click', () => enableDevices(state.inputMode === 'mic'));
  $('perf-cam-select').addEventListener('change', (e) => { state.camDeviceId = e.target.value; if (state.stream && !state.recording) enableDevices(state.inputMode === 'mic'); });
  $('perf-mic-select').addEventListener('change', (e) => { state.micDeviceId = e.target.value; if (state.stream && !state.recording) enableDevices(state.inputMode === 'mic'); });
  $('perf-mirror').addEventListener('change', (e) => { state.mirrorPreview = e.target.checked; els.liveVideo.classList.toggle('is-mirrored', state.mirrorPreview); scheduleSave(); });
  $('perf-res-select').addEventListener('change', (e) => {
    state.resolutionPreset = e.target.value || '540p';
    if (state.stream && !state.recording) enableDevices(state.inputMode === 'mic');
  });
  $('perf-agc').addEventListener('change', (e) => {
    state.autoGain = e.target.checked;
    if (state.stream && !state.recording) enableDevices(state.inputMode === 'mic');
  });

  rootEl.querySelectorAll('[data-guide-toggle]').forEach(inp => {
    inp.addEventListener('change', () => {
      state.guides[inp.getAttribute('data-guide-toggle')] = inp.checked;
      applyGuideVisibility();
      scheduleSave();
    });
  });
  $('perf-clean-preview').addEventListener('change', (e) => { state.cleanPreview = e.target.checked; applyGuideVisibility(); scheduleSave(); });

  els.recordBtn.addEventListener('click', () => startRecording());
  els.retakeBtn.addEventListener('click', () => {
    if (state.recording) { toast('Stop current recording before Retake', true); return; }
    startRecording();
  });
  $('perf-pause-btn').addEventListener('click', togglePauseRecording);
  $('perf-keep-next-btn').addEventListener('click', keepAndNext);

  $('perf-mp3-webcam').addEventListener('change', async (e) => {
    state.takeModeVideoOnMp3 = e.target.checked;
    if (state.takeModeVideoOnMp3 && !state.stream) await enableDevices(false);
    refreshAll();
    scheduleSave();
  });
  $('perf-mp3-speakers').addEventListener('change', (e) => {
    state.playMp3Speakers = e.target.checked;
    scheduleSave();
  });

  els.reviewVideo.addEventListener('play', startReviewRaf);
  els.reviewVideo.addEventListener('loadedmetadata', () => {
    const seg = getSelectedSegment();
    const t = seg && activeTake(seg);
    if (t && t.sourceBlob && Number.isFinite(els.reviewVideo.duration) && els.reviewVideo.duration > 0) {
      const ms = Math.round(els.reviewVideo.duration * 1000);
      if (ms > 0 && Math.abs(ms - t.durationMs) > 60) {
        t.durationMs = ms;
        if (!seg.trimmed) { seg.trimOutMs = Math.min(PERF_MAX_MS, ms); seg.targetMs = seg.trimOutMs; }
      }
    }
  });

  els.takeStrip.addEventListener('click', (e) => {
    const delBtn = e.target.closest('[data-remove-take]');
    if (delBtn) {
      e.stopPropagation();
      const seg = getSelectedSegment();
      if (!seg) return;
      if (delBtn.getAttribute('data-armed') !== '1') {
        delBtn.setAttribute('data-armed', '1');
        delBtn.textContent = 'Sure?';
        delBtn.style.fontSize = '10px';
        later(() => {
          if (delBtn.isConnected) { delBtn.removeAttribute('data-armed'); delBtn.textContent = '×'; delBtn.style.fontSize = ''; }
        }, 2600);
        return;
      }
      const localId = delBtn.getAttribute('data-remove-take');
      seg.takes = seg.takes.filter(x => x.localId !== localId);
      if (seg.selectedTakeId === localId) {
        const nextT = seg.takes[seg.takes.length - 1];
        seg.selectedTakeId = nextT ? nextT.localId : '';
      }
      if (!seg.takes.length) { seg.recorded = false; state.reviewOpen = false; if (seg.status !== 'staged') seg.status = 'pending'; }
      refreshAll();
      scheduleSave();
      setInstruction('Detached take from this segment — server take and canvas cards were not deleted.');
      return;
    }
    const chip = e.target.closest('[data-take-local]');
    if (chip) {
      const seg = getSelectedSegment();
      if (!seg) return;
      const tk = seg.takes.find(x => x.localId === chip.getAttribute('data-take-local'));
      if (!tk) return;
      seg.selectedTakeId = tk.localId;
      seg.trimInMs = 0;
      seg.trimOutMs = tk.importedDurationMs || (seg.trimOutMs || tk.durationMs || 0);
      if (seg.trimOutMs && seg.trimInMs === 0) seg.targetMs = seg.trimOutMs;
      state.reviewOpen = true;
      state.reviewLoadedKey = '';
      refreshAll();
      setInstruction(`${seg.label} selected ${tk.label} (${tk.status === 'ready' ? 'server asset ready' : tk.status}). Use trim handles or Play kept range to check.`);
      scheduleSave();
    }
  });

  els.takeBanner.addEventListener('click', (e) => {
    if (e.target.closest('#perf-take-upload-mp3')) $('perf-mp3-input').click();
  });
  els.takeBanner.addEventListener('click', (e) => {
    if (e.target.closest('#perf-retry-import-btn')) {
      const seg = getSelectedSegment();
      const t = seg && activeTake(seg);
      if (seg && t && t.sourceBlob) importTakeWindow(seg, t, seg.trimInMs || 0, seg.trimOutMs || t.durationMs || 1000);
      else if (seg && seg.isMp3Slice) importSliceWindow(seg);
    }
  });

  $('perf-snap-face').addEventListener('click', snapshotFace);
  $('perf-right-snap-btn').addEventListener('click', snapshotFace);
  $('perf-use-snap-face').addEventListener('change', async (e) => {
    state.useSnapshotAsFace = e.target.checked;
    if (state.useSnapshotAsFace && state.snapshotDataUrl) {
      try {
        const url = await uploadImageBlobToMedia(blobFromDataUrl(state.snapshotDataUrl), 'acting_face.jpg');
        if (url && !state.destroyed) { state.faceOverrideUrl = url; refreshAll(); scheduleSave(); }
      } catch (err) { toast('Face upload failed: ' + ((err && err.message) || ''), true); }
    } else if (!state.useSnapshotAsFace) {
      state.faceOverrideUrl = '';
      refreshAll();
      scheduleSave();
    }
  });
  $('perf-snap-save-ref').addEventListener('change', (e) => { state.saveFaceSnapshot = e.target.checked; });
  $('perf-primary-face').addEventListener('change', (e) => { state.setPrimaryFace = e.target.checked; });

  $('perf-font-dec').addEventListener('click', () => { state.teleprompterFont = Math.max(14, state.teleprompterFont - 2); renderRightPanel(); });
  $('perf-font-inc').addEventListener('click', () => { state.teleprompterFont = Math.min(54, state.teleprompterFont + 2); renderRightPanel(); });
  $('perf-tele-large').addEventListener('click', () => { state.teleprompterLarge = !state.teleprompterLarge; renderRightPanel(); });

  els.scriptInput.addEventListener('input', (e) => { state.scriptText = e.target.value; scheduleSave(); });
  els.segLineInput.addEventListener('input', (e) => {
    const seg = getSelectedSegment();
    if (!seg) return;
    seg.text = e.target.value;
    const fb = (seg.isMp3Slice || state.inputMode === 'mp3') ? 'MP3 dialogue slice — match lip movement to the voice in <Audio 1>' : 'Silent facial performance — no spoken line.';
    els.teleBox.textContent = seg.text || fb;
    els.prompterText.textContent = seg.text || fb;
    const row = els.segList.querySelector(`.perf-seg-row[data-seg-id="${CSS.escape ? CSS.escape(seg.id) : seg.id}"] .perf-seg-text`);
    if (row) row.textContent = (seg.text || (seg.isMp3Slice ? 'MP3 audio slice' : 'Silent performance')).slice(0, 90);
    if (document.activeElement !== els.promptPreview) els.promptPreview.value = seg.promptOverride || buildAutoPromptFor(seg);
    scheduleSave();
  });

  els.charSelect.addEventListener('change', (e) => {
    state.selectedCharId = e.target.value || '';
    state.faceOverrideUrl = '';
    state.segments.forEach(s => { if (!s.characterId) s.characterId = state.selectedCharId; });
    ensureCharacterFaceRef(state.selectedCharId);
    refreshAll();
    scheduleSave();
  });
  $('perf-face-upload').addEventListener('change', (e) => {
    const f = e.target.files && e.target.files[0];
    if (f) uploadFaceFile(f);
    e.target.value = '';
  });
  $('perf-clear-face-override').addEventListener('click', () => { state.faceOverrideUrl = ''; refreshAll(); scheduleSave(); });

  $('perf-attach-scene').addEventListener('change', async (e) => {
    state.hasScene = e.target.checked;
    if (state.hasScene && !state.sceneImageUrl) {
      if (!state.sceneLocId && state.locations.length) state.sceneLocId = state.locations[0].id;
      if (state.sceneLocId) await loadLocationPlates(state.sceneLocId, true);
    }
    refreshAll();
    scheduleSave();
  });
  $('perf-location-select').addEventListener('change', (e) => {
    const locId = e.target.value;
    if (locId) loadLocationPlates(locId, state.hasScene || !state.sceneImageUrl);
  });
  $('perf-scene-plate-select').addEventListener('change', (e) => {
    const plate = state.scenePlates.find(p => p.id === e.target.value);
    state.sceneImageUrl = plate ? mediaUrl(plate.asset_path) : '';
    refreshAll();
    scheduleSave();
  });

  $('perf-note-chips').addEventListener('click', (e) => {
    const b = e.target.closest('[data-note-preset]');
    if (!b) return;
    const seg = getSelectedSegment();
    if (!seg) return;
    const preset = b.getAttribute('data-note-preset');
    const cur = String(seg.actingNote || '').trim();
    if (!cur.toLowerCase().includes(preset.toLowerCase())) seg.actingNote = cur ? (cur.replace(/[,.]+$/, '') + ', ' + preset) : preset;
    renderRightPanel();
    scheduleSave();
  });
  els.actingNote.addEventListener('input', (e) => {
    const seg = getSelectedSegment();
    if (!seg) return;
    seg.actingNote = e.target.value;
    if (document.activeElement !== els.promptPreview) els.promptPreview.value = seg.promptOverride || buildAutoPromptFor(seg);
    scheduleSave();
  });
  els.cameraPhrase.addEventListener('input', (e) => {
    const seg = getSelectedSegment();
    if (seg) seg.cameraPhrase = e.target.value; else state.cameraPhrase = e.target.value;
    if (document.activeElement !== els.promptPreview && seg) els.promptPreview.value = seg.promptOverride || buildAutoPromptFor(seg);
    scheduleSave();
  });
  els.promptPreview.addEventListener('input', (e) => {
    const seg = getSelectedSegment();
    if (seg) seg.promptOverride = e.target.value;
    scheduleSave();
  });
  $('perf-reset-prompt').addEventListener('click', () => {
    const seg = getSelectedSegment();
    if (!seg) return;
    seg.promptOverride = '';
    els.promptPreview.value = buildAutoPromptFor(seg);
    scheduleSave();
  });

  rootEl.querySelectorAll('input[name="perf-pair-mode"]').forEach(r => {
    r.addEventListener('change', (e) => {
      state.pairingMode = e.target.value === 'paired' ? 'paired' : 'separate';
      refreshAll();
      scheduleSave();
    });
  });
  els.voiceModeSel.addEventListener('change', (e) => {
    state.voiceMode = e.target.value === 'h3_native' ? 'h3_native' : 'original';
    refreshAll();
    scheduleSave();
  });

  $('perf-tl-zoom-in').addEventListener('click', () => { state.pxPerSec = Math.min(300, state.pxPerSec * 1.3); renderTimelineNow(); });
  $('perf-tl-zoom-out').addEventListener('click', () => { state.pxPerSec = Math.max(14, state.pxPerSec / 1.3); renderTimelineNow(); });
  $('perf-tl-zoom-fit').addEventListener('click', () => {
    const totalMs = state.segments.reduce((m, s) => m + segmentDurationMs(s), 0) || (state.inputMode === 'mp3' ? state.mp3DurationMs : 10000) || 10000;
    const avail = Math.max(240, els.tlHost.clientWidth - 80);
    state.pxPerSec = clampNum((avail / (totalMs / 1000)), 12, 300);
    renderTimelineNow();
  });
  $('perf-snap-pauses').addEventListener('click', snapMp3ToPauses);
  $('perf-stage-selected-btn').addEventListener('click', stageSelected);
  $('perf-stage-all-btn').addEventListener('click', stageAllKept);

  // Initial state & load
  applyGuideVisibility();
  if (!state.segments.length) {
    if (initialText) {
      state.segments = [newSegment(initialText, { shotId: state.shotId || '' })];
      state.selectedId = state.segments[0].id;
    } else {
      state.segments = [newSegment('', { shotId: state.shotId || '' })];
      state.selectedId = state.segments[0].id;
    }
    recomputeSceneStarts();
  }
  setFocusStep(1, false);
  refreshAll();
  setInstruction(state.inputMode === 'mp3'
    ? 'Upload an MP3 line or dialogue track. Anything longer than 14s is split on the timeline into segments, each strictly under 15s.'
    : 'Choose camera and microphone. Click Enable camera & mic when ready — sit facing a light source and keep your face about 40–50% of frame height.');

  loadSession().then(async () => {
    if (state.destroyed) return;
    // If long initial dialogue from shot/card and session was empty, auto-split via server planner.
    if (state.segments.length === 1 && initialText && estimateSpeechMs(initialText) > state.splitBudgetMs && state.segments[0].status === 'pending') {
      await autoSplitScript();
    }
    loadProjectMeta();
  });

  const apiHandle = {
    close: (o = {}) => closeStudio(o),
    el: rootEl,
    getState: debugSnapshot,
    selectSegment: (id) => selectSegment(id, { review: true }),
  };
  rootEl.__perfApi = apiHandle;
  setTimeout(() => { if (!state.destroyed) rootEl.focus(); }, 30);
  return apiHandle;
}

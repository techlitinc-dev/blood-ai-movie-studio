export const S = {
  projects: [],
  projectId: null,
  bundle: null,         // ProjectBundle { project, acts, characters, locations, props, ... }
  tab: 'studio',        // studio | story | storyboard | canvas | acts | bibles | editor | library
  activeSceneId: null,
  activeActFilter: '',
  statusFilter: '',
  sizeFilter: '',
  charFilter: '',
  locFilter: '',
  sceneSearch: '',

  sceneTiles: [],       // SceneTileView[]
  storyData: null,      // [{ scene, lines, shots }]
  sbShots: [],          // ShotView[] for storyboard
  sbScenes: [],         // scene rows for grouping
  sbView: 'table',
  sbSelected: new Set(),
  picMode: 'frame',     // frame | sketch | video

  canvasData: null,     // CanvasPayload
  canvasSel: new Set(),
  canvasCam: { x: -60, y: -320, zoom: 0.78 },
  canvasTool: 'select',
  linesMode: 'none',
  inspTab: 'direction',
  inspectorOpen: false,
  locPlatesCache: {},

  bibleTab: 'cast',
  bibleCharId: null,
  bibleLocId: null,
  wardrobe: null,
  costumesByChar: {},
  styles: [],
  platesByLoc: {},

  timelineKey: '',
  timeline: null,
  tlSelectedClip: null,
  tlZoom: 0.09,         // px per ms (90px per sec)
  tlPlayhead: 0,
  tlPlaying: false,
  exports: [],

  gens: [],
  approvals: [],
  directorPrefs: null,
  models: [],
  settings: null,
  currencyDisplay: 'INR',
  usdInrMilli: 93631,
  fxAutoUpdate: true,
  fxSourceTime: '',
  podOverview: null,
  podHourlyRateMicros: 1090000,
  continuityReport: null,

  chatOpen: true,
  chatCollapsed: true,
  chats: [],
  activeChatId: null,
  chatMessages: [],
  chatPersona: 'director',
  chatSceneCtx: '',     // extra pinned scene id in chat context
  chatCtxExcluded: new Set(),

  pollBusy: false,
  lastSig: '',
  genStatusMap: {},
  suppressAutoRefresh: false,
};

export function applySettingsToState(st) {
  if (!st || typeof st !== 'object') return;
  S.settings = st;
  S.currencyDisplay = st.currency_display === 'USD' ? 'USD' : (st.currency_display || 'INR');
  S.usdInrMilli = Number(st.usd_inr_milli) > 0 ? Number(st.usd_inr_milli) : 93631;
  S.fxAutoUpdate = st.fx_auto_update !== false;
  if (st.fx_source_time !== undefined) S.fxSourceTime = st.fx_source_time || '';
}

export function isInputFocused() {
  const a = document.activeElement;
  if (!a) return false;
  const tag = a.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || a.isContentEditable;
}

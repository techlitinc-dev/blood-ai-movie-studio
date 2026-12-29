// Pure helpers for Story blocks, tables and screenplay paste parsing (no DOM or shared mutable state).

export const BLOCK_KINDS = [
  'heading1', 'heading2', 'heading3', 'paragraph', 'bullet', 'numbered',
  'quote', 'divider', 'table', 'script', 'project_memory', 'note',
];

export const BLOCK_DEFS = {
  paragraph: { label: 'Text', hint: 'Plain text', placeholder: 'Write something, or type “/” for blocks…', level: 0 },
  heading1: { label: 'Heading 1', hint: '# ', placeholder: 'Heading 1', level: 1 },
  heading2: { label: 'Heading 2', hint: '## ', placeholder: 'Heading 2', level: 2 },
  heading3: { label: 'Heading 3', hint: '### ', placeholder: 'Heading 3', level: 3 },
  bullet: { label: 'Bulleted list', hint: '- ', placeholder: 'List item', level: 0 },
  numbered: { label: 'Numbered list', hint: '1. ', placeholder: 'List item', level: 0 },
  quote: { label: 'Quote', hint: '> ', placeholder: 'Quote or reference…', level: 0 },
  divider: { label: 'Divider', hint: '---', placeholder: '', level: 0 },
  table: { label: 'Table', hint: '/table', placeholder: '', level: 0 },
  note: { label: 'Note / Callout', hint: 'Callout', placeholder: 'Note or callout for the team…', level: 0 },
  project_memory: { label: 'Project memory', hint: '16,000 chars', placeholder: '', level: 0 },
  script: { label: 'Script section', hint: 'Anchor', placeholder: 'Script', level: 0 },
};

export const SLASH_ITEMS = [
  { kind: 'paragraph', label: 'Text', hint: 'Plain paragraph', icon: 'type' },
  { kind: 'heading1', label: 'Heading 1', hint: '#', icon: 'type' },
  { kind: 'heading2', label: 'Heading 2', hint: '##', icon: 'type' },
  { kind: 'heading3', label: 'Heading 3', hint: '###', icon: 'type' },
  { kind: 'bullet', label: 'Bulleted list', hint: '-', icon: 'layers' },
  { kind: 'numbered', label: 'Numbered list', hint: '1.', icon: 'layers' },
  { kind: 'quote', label: 'Quote', hint: '>', icon: 'pen' },
  { kind: 'divider', label: 'Divider', hint: '---', icon: 'panel' },
  { kind: 'table', label: 'Table', hint: 'table', icon: 'grid' },
  { kind: 'note', label: 'Note / Callout', hint: 'callout', icon: 'bell' },
  { kind: 'project_memory', label: 'Project memory', hint: 'memory', icon: 'spark' },
  { kind: 'script', label: 'Script section', hint: 'script', icon: 'story' },
];

export const LINE_LABELS = {
  action: 'Action', character: 'Character', dialogue: 'Dialogue',
  parenthetical: 'Parenthetical', transition: 'Transition',
  scene: 'Scene heading', shot: 'Shot note', note: 'Note', act: 'Act',
};

export const LINE_TYPE_MENU = [
  { kind: 'action', label: 'Action' },
  { kind: 'character', label: 'Character' },
  { kind: 'dialogue', label: 'Dialogue' },
  { kind: 'parenthetical', label: 'Parenthetical' },
  { kind: 'transition', label: 'Transition' },
];

export const LINE_TAB_ORDER = ['action', 'character', 'dialogue', 'parenthetical', 'transition'];
export const LINE_NEXT_KIND = {
  action: 'action', character: 'dialogue', parenthetical: 'dialogue',
  dialogue: 'action', transition: 'action', shot: 'action', note: 'action', scene: 'action',
};

export function linePlaceholder(kind) {
  return {
    action: 'Describe what the audience sees…',
    character: 'CHARACTER NAME',
    dialogue: 'Spoken dialogue…',
    parenthetical: '(delivery direction)',
    transition: 'CUT TO:',
    shot: 'Camera or insert note…',
    note: 'Note…',
    scene: 'INT. LOCATION - DAY',
  }[kind] || 'Write…';
}

export function defaultTableData() {
  return { header: true, rows: [['Column 1', 'Column 2'], ['', '']] };
}

export function parseTableJson(b) {
  let header = true;
  let rows = [];
  try {
    const raw = (b && b.table_json) || '';
    const o = JSON.parse(raw || '{}');
    if (Array.isArray(o.rows)) rows = o.rows.map(r => (Array.isArray(r) ? r.map(c => String(c ?? '')) : [String(r ?? '')]));
    if (typeof o.header === 'boolean') header = o.header;
    else if (rows.length === 0 && o.header === undefined) header = true;
  } catch { /* fall through to default */ }
  if (!rows.length) return defaultTableData();
  const cols = Math.max(1, ...rows.map(r => r.length));
  rows = rows.map(r => {
    const copy = r.slice(0, cols);
    while (copy.length < cols) copy.push('');
    return copy;
  });
  return { header, rows };
}

export function tableJsonString(data) {
  const rows = (data.rows || []).map(r => (r || []).map(c => String(c ?? '')));
  const cols = Math.max(1, ...rows.map(r => r.length), 0);
  const padded = rows.length ? rows.map(r => {
    const c = r.slice(0, cols);
    while (c.length < cols) c.push('');
    return c;
  }) : [['', '']];
  return JSON.stringify({ header: !!data.header, rows: padded });
}

export function cleanInlineMd(s) {
  return String(s || '')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1 ($2)')
    .replace(/\*\*\*([^*]+)\*\*\*/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/\*([^*\n]+)\*/g, '$1')
    .replace(/(^|\s)_([^_\n]+)_(?=\s|$|[.,;:!?])/g, '$1$2')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/~~([^~]+)~~/g, '$1')
    .replace(/\[\[([^\]]+)\]\]/g, '$1')
    .trim();
}

function splitTableLine(line) {
  let t = line.trim();
  if (t.startsWith('|')) t = t.slice(1);
  if (t.endsWith('|')) t = t.slice(0, -1);
  return t.split('|').map(c => cleanInlineMd(c.trim()));
}

function isTableSeparatorRow(line) {
  const t = line.trim();
  if (!t.includes('|') && !t.includes('-')) return false;
  return /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/.test(t);
}

export function markdownTextToBlocks(text) {
  const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  const push = (kind, txt, level = 0, table_json = '') => {
    out.push({ kind, text: txt || '', level, table_json });
  };
  let inFence = false;
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const t = raw.trim();
    if (/^```/.test(t) || /^~~~/.test(t)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) {
      if (t) push('paragraph', raw.trim());
      continue;
    }
    if (!t) continue;
    if (t.startsWith('|') && t.split('|').length >= 3) {
      const rows = [];
      let j = i;
      while (j < lines.length && lines[j].trim().startsWith('|')) {
        const ln = lines[j];
        if (!isTableSeparatorRow(ln)) rows.push(splitTableLine(ln));
        j++;
      }
      i = j - 1;
      if (rows.length) {
        const cols = Math.max(1, ...rows.map(r => r.length));
        const padded = rows.map(r => { const c = r.slice(); while (c.length < cols) c.push(''); return c; });
        push('table', '', 0, JSON.stringify({ header: true, rows: padded }));
      }
      continue;
    }
    if (t.startsWith('### ')) { push('heading3', cleanInlineMd(t.slice(4)), 3); continue; }
    if (t.startsWith('## ')) { push('heading2', cleanInlineMd(t.slice(3)), 2); continue; }
    if (t.startsWith('# ')) { push('heading1', cleanInlineMd(t.slice(2)), 1); continue; }
    if (t.startsWith('> ')) { push('quote', cleanInlineMd(t.slice(2)), 0); continue; }
    if (/^([-*+] )/.test(t)) {
      const m = t.match(/^(\s*)([-*+]) /);
      const lvl = m ? Math.min(4, Math.floor(m[1].length / 2)) : 0;
      push('bullet', cleanInlineMd(t.replace(/^[-*+] /, '')), lvl);
      continue;
    }
    const nm = t.match(/^(\d{1,3})\.\s+(.*)$/);
    if (nm) { push('numbered', cleanInlineMd(nm[2]), 0); continue; }
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(t)) { push('divider', '', 0); continue; }
    push('paragraph', cleanInlineMd(t), 0);
  }
  return out;
}

// Returns { kind, level, rest } when a Markdown block prefix is followed by space.
export function matchMdShortcutPrefix(val) {
  if (val === '# ') return { kind: 'heading1', level: 1, rest: '' };
  if (val === '## ') return { kind: 'heading2', level: 2, rest: '' };
  if (val === '### ') return { kind: 'heading3', level: 3, rest: '' };
  if (val === '- ' || val === '* ') return { kind: 'bullet', level: 0, rest: '' };
  if (val === '1. ') return { kind: 'numbered', level: 0, rest: '' };
  if (val === '> ') return { kind: 'quote', level: 0, rest: '' };
  if (/^--- $/.test(val)) return { kind: 'divider', level: 0, rest: '' };
  return null;
}

const SCENE_RE = /^\s*((?:INT|EXT|EST)\.?(?:\s*\/\s*EXT\.?)?|INT\.\/EXT\.|EXT\.\/INT\.)\s+\S/i;

export function isSceneHeadingText(text) {
  return SCENE_RE.test(String(text || '').trim());
}

export function parseScreenplayPaste(text) {
  const rawLines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let prevKind = 'action';
  for (const raw of rawLines) {
    const t = raw.trim();
    if (!t) continue;
    let kind = 'action';
    if (isSceneHeadingText(t)) {
      kind = 'scene';
    } else if (/^(FADE IN:|FADE OUT\.|FADE TO BLACK|CUT TO:|SMASH CUT TO:|DISSOLVE TO:|MATCH CUT TO:|BACK TO SCENE$)/i.test(t) || (/TO:$/i.test(t) && t.length < 32)) {
      kind = 'transition';
    } else if (t.startsWith('(') && t.endsWith(')') && t.length < 120) {
      kind = 'parenthetical';
    } else if (t.length <= 40 && t === t.toUpperCase() && /[A-Z]/.test(t) && !/[.!?]$/.test(t)) {
      kind = 'character';
    } else if (prevKind === 'character' || prevKind === 'parenthetical') {
      kind = 'dialogue';
    }
    const speaker = kind === 'character' ? t.toUpperCase() : '';
    out.push({ kind, text: kind === 'scene' ? t.toUpperCase() : t, speaker, delivery: '' });
    prevKind = kind;
  }
  return out;
}

const lineLookupByData = new WeakMap();

export function rebuildLineLookupCache(data) {
  if (!Array.isArray(data)) return null;
  const m = new Map();
  for (const entry of data) {
    for (const l of (entry.lines || [])) m.set(l.id, { line: l, entry });
  }
  lineLookupByData.set(data, m);
  return m;
}

export function findLineInData(data, lid) {
  if (!data || !lid) return null;
  let m = lineLookupByData.get(data);
  if (m && m.has(lid)) {
    const hit = m.get(lid);
    if (hit && hit.line && hit.entry && hit.entry.lines && hit.entry.lines.includes(hit.line)) return hit;
  }
  for (const entry of (data || [])) {
    const l = (entry.lines || []).find(x => x.id === lid);
    if (l) {
      if (!m) { m = rebuildLineLookupCache(data); }
      m.set(l.id, { line: l, entry });
      return { line: l, entry };
    }
  }
  return null;
}

export function nonSceneLines(entry) {
  return (entry.lines || []).filter(l => l.kind !== 'scene');
}

export function computeNumberMarkers(blocks) {
  const counters = [];
  const map = {};
  for (const b of (blocks || [])) {
    if (b.kind === 'numbered') {
      const lvl = Math.max(0, Math.min(4, Number(b.level) || 0));
      counters.length = lvl + 1;
      counters[lvl] = (counters[lvl] || 0) + 1;
      map[b.id] = counters[lvl];
    } else if (b.kind !== 'script' && b.kind !== 'project_memory') {
      counters.length = 0;
    }
  }
  return map;
}

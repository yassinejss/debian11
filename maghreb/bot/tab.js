// Parse tab-list entries (display name / team prefix) into { prefix text, rank label, color }.
const { normalize } = require('./theme');
let nbt = null;
try { nbt = require('prismarine-nbt'); } catch {}

const NAMED = {
  black: '#000000', dark_blue: '#0000AA', dark_green: '#00AA00', dark_aqua: '#00AAAA', dark_red: '#AA0000',
  dark_purple: '#AA00AA', gold: '#FFAA00', gray: '#AAAAAA', dark_gray: '#555555', blue: '#5555FF', green: '#55FF55',
  aqua: '#55FFFF', red: '#FF5555', light_purple: '#FF55FF', yellow: '#FFFF55', white: '#FFFFFF',
};
const CODES = {
  0: '#000000', 1: '#0000AA', 2: '#00AA00', 3: '#00AAAA', 4: '#AA0000', 5: '#AA00AA', 6: '#FFAA00', 7: '#AAAAAA',
  8: '#555555', 9: '#5555FF', a: '#55FF55', b: '#55FFFF', c: '#FF5555', d: '#FF55FF', e: '#FFFF55', f: '#FFFFFF',
};

function resolveColor(c) {
  if (!c) return null;
  const s = String(c).toLowerCase();
  if (NAMED[s]) return NAMED[s];
  if (/^#[0-9a-f]{6}$/.test(s)) return s.toUpperCase();
  return null;
}

// plain string with § codes -> segments
function parseSection(str, inherited) {
  const out = [];
  let color = inherited || null;
  let buf = '';
  const flush = () => { if (buf) { out.push({ text: buf, color }); buf = ''; } };
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (ch === '§' && i + 1 < str.length) {
      const code = str[i + 1].toLowerCase();
      if (code === 'x' && /^(§[0-9a-f]){6}/i.test(str.slice(i + 2, i + 14))) {
        flush();
        color = '#' + str.slice(i + 2, i + 14).replace(/§/g, '').toUpperCase();
        i += 13;
        continue;
      }
      flush();
      if (CODES[code]) color = CODES[code];
      else if (code === 'r') color = inherited || null;
      i += 1;
      continue;
    }
    buf += ch;
  }
  flush();
  return out;
}

function walk(c, inherited, out) {
  if (c == null) return;
  if (typeof c === 'string') {
    const t = c.trim();
    if (t.startsWith('{') || t.startsWith('[')) { try { walk(JSON.parse(t), inherited, out); return; } catch {} }
    out.push(...parseSection(c, inherited));
    return;
  }
  if (Array.isArray(c)) { c.forEach((x) => walk(x, inherited, out)); return; }
  if (typeof c === 'object') {
    if (c.json !== undefined) { walk(c.json, inherited, out); return; }
    if ('type' in c && 'value' in c && typeof c.type === 'string' && nbt) {
      try { c = nbt.simplify(c); } catch {}
    }
    const color = resolveColor(c.color) || inherited;
    if (typeof c.text === 'string' && c.text) out.push(...parseSection(c.text, color));
    if (c.extra) walk(c.extra, color, out);
  }
}

function toSegments(x) {
  const out = [];
  try {
    if (x && typeof x === 'object' && typeof x.toMotd === 'function' && x.json === undefined) walk(x.toMotd(), null, out);
    else walk(x, null, out);
  } catch {}
  return out;
}

// Segments that come BEFORE the player's name.
function prefixOf(segs, username) {
  const full = segs.map((s) => s.text).join('');
  const idx = full.toLowerCase().indexOf(String(username).toLowerCase());
  if (idx <= 0) return { text: '', color: null };
  let remaining = idx;
  const parts = [];
  for (const s of segs) {
    if (remaining <= 0) break;
    const take = s.text.slice(0, remaining);
    parts.push({ text: take, color: s.color });
    remaining -= take.length;
  }
  const letters = parts.find((p) => /\p{L}/u.test(p.text) && p.color);
  const any = parts.find((p) => p.text.trim() && p.color);
  return { text: parts.map((p) => p.text).join(''), color: (letters || any || {}).color || null };
}

const loose = (t) => String(t || '').replace(/[\uE000-\uF8FF]/g, ' ').replace(/[\[\](){}«»<>|•·]/g, ' ').replace(/\s+/g, ' ').trim();
const rankLabel = (t) => normalize(loose(t)).toUpperCase().slice(0, 16);

function parseTabEntry(username, displayName, teamPrefix, teamSuffix) {
  const segs = toSegments(displayName);
  const display = segs.map((s) => s.text).join('');
  let pre = prefixOf(segs, username);
  if (!pre.text.trim() && teamPrefix) {
    const tsegs = toSegments(teamPrefix);
    const text = tsegs.map((s) => s.text).join('');
    const letters = tsegs.find((p) => /\p{L}/u.test(p.text) && p.color);
    const any = tsegs.find((p) => p.text.trim() && p.color);
    pre = { text, color: (letters || any || {}).color || null };
  }
  return { display, prefixText: loose(pre.text), rank: rankLabel(pre.text), color: pre.color };
}

function matchRankIndex(prefixText, keywords) {
  const norm = normalize(loose(prefixText));
  if (!norm) return -1;
  for (let i = 0; i < keywords.length; i++) if (keywords[i] && norm.includes(keywords[i])) return i;
  return -1;
}

module.exports = { parseTabEntry, matchRankIndex, toSegments };

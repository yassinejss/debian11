// Helpers to read chest-GUI items (name + lore) from a mineflayer window.
let nbtLib = null;
try { nbtLib = require('prismarine-nbt'); } catch {}

const strip = (s) => String(s).replace(/§[0-9a-fk-or]/gi, '').replace(/&[0-9a-fk-or]/gi, '').trim();

function unwrap(c) {
  // prismarine-nbt shaped tag -> plain JS
  if (c && typeof c === 'object' && 'type' in c && 'value' in c && nbtLib) {
    try { return nbtLib.simplify(c); } catch {}
  }
  return c;
}

function flatten(c) {
  c = unwrap(c);
  if (c == null) return '';
  if (typeof c === 'string') {
    const t = c.trim();
    if (t.startsWith('{') || t.startsWith('[') || t.startsWith('"')) {
      try { return flatten(JSON.parse(t)); } catch {}
    }
    return c;
  }
  if (typeof c === 'number' || typeof c === 'boolean') return String(c);
  if (Array.isArray(c)) return c.map(flatten).join('');
  if (typeof c === 'object') {
    if (c.json !== undefined) return flatten(c.json);
    let out = '';
    if (c.text !== undefined) out += flatten(c.text);
    else if (c.translate !== undefined) out += String(c.translate);
    if (c.extra) out += flatten(c.extra);
    return out;
  }
  return '';
}

function getName(item) {
  try {
    if (item.customName) { const n = strip(flatten(item.customName)); if (n) return n; }
  } catch {}
  try {
    if (Array.isArray(item.components)) {
      const c = item.components.find((x) => x.type === 'custom_name');
      if (c) { const n = strip(flatten(c.data)); if (n) return n; }
    }
  } catch {}
  try {
    const d = item.nbt && item.nbt.value && item.nbt.value.display && item.nbt.value.display.value;
    if (d && d.Name) { const n = strip(flatten(d.Name.value)); if (n) return n; }
  } catch {}
  return '';
}

function getLore(item) {
  let raw = null;
  try { if (item.customLore) raw = item.customLore; } catch {}
  try {
    if (!raw && Array.isArray(item.components)) {
      const c = item.components.find((x) => x.type === 'lore');
      if (c) raw = c.data;
    }
  } catch {}
  try {
    if (!raw) {
      const d = item.nbt && item.nbt.value && item.nbt.value.display && item.nbt.value.display.value;
      if (d && d.Lore && d.Lore.value && d.Lore.value.value) raw = d.Lore.value.value;
    }
  } catch {}
  if (!raw) return [];
  raw = unwrap(raw);
  const arr = Array.isArray(raw) ? raw : [raw];
  return arr.map((l) => strip(flatten(l))).filter((l) => l.length);
}

function safeRaw(it) {
  try { return JSON.stringify(it, (k, v) => (typeof v === 'bigint' ? v.toString() : v)).slice(0, 2500); }
  catch { return String(it); }
}

function extractItems(win, withRaw = false) {
  let list = [];
  if (typeof win.containerItems === 'function') list = win.containerItems();
  else list = win.slots.filter(Boolean);
  return list.map((it) => ({
    slot: it.slot,
    item: it.name,
    count: it.count,
    name: getName(it),
    lore: getLore(it),
    ...(withRaw ? { raw: safeRaw(it) } : {}),
  }));
}

const FILLER = /^(close|back|next|prev|previous|exit|page)\b/i;
function meaningful(items) {
  return items.filter((i) => (i.name || i.lore.length) && !FILLER.test(i.name));
}

module.exports = { extractItems, meaningful, flatten, strip };

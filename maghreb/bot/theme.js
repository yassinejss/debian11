// Custom application emojis + helpers to turn raw GUI items into styled stat entries.
// To change an emoji, edit the id/name below (Developer Portal -> Emojis).
const e = (name, id) => `<:${name}:${id}>`;

const EMOJI = {
  sword: e('ItemSprite_diamondsword', '1575141686726623323'),
  shard: e('ItemSprite_amethystshard', '1575141684772208812'),
  zombie: e('Invicon_Zombie_Head', '1575141682628792331'),
  stone: e('Invicon_Stone', '1575141679847968810'),
  skull: e('Invicon_Skeleton_Skull', '1575141677742424214'),
  nsword: e('Invicon_Netherite_Sword', '1575141675678961775'),
  iron: e('Invicon_Iron_Nugget', '1575141673489399838'),
  gold: e('Invicon_Gold_Nugget', '1575141671614812251'),
  axe: e('Invicon_Diamond_Axe', '1575141669643485204'),
  cobble: e('Invicon_Cobblestone', '1575141667894202488'),
  clock: e('ItemSprite_clock', '1575151783125458974'),
  emerald: e('32pxEmerald_JE2_BE2', '1575141664450813983'),
  location: e('location', '1575142367344857118'),
  online: e('online', '1575152168124678295'),
};

// First match wins. Matched against the stat LABEL (lowercase).
const RULES = [
  [/balance|money|\bbal\b|cash|emerald/, EMOJI.emerald],
  [/shard/, EMOJI.shard],
  [/streak|kdr|k\/d|ratio/, EMOJI.nsword],
  [/mob/, EMOJI.zombie],
  [/kill|pvp|slain/, EMOJI.sword],
  [/death|died|\bdie/, EMOJI.skull],
  [/broken|break|mined|mining/, EMOJI.axe],
  [/placed|place/, EMOJI.cobble],
  [/block/, EMOJI.stone],
  [/time|play|online|joined|seen|hour|session|clock|age/, EMOJI.clock],
  [/coin|token|gem|crate|key/, EMOJI.gold],
  [/level|xp|exp|rank|prestige/, EMOJI.iron],
];

// Servers often write stat names in small-caps unicode (ᴍᴏɴᴇʏ, ꜱʜᴀʀᴅꜱ). Convert to plain ASCII for matching.
const SMALL_CAPS = {
  'ᴀ': 'a', 'ʙ': 'b', 'ᴄ': 'c', 'ᴅ': 'd', 'ᴇ': 'e', 'ꜰ': 'f', 'ɢ': 'g', 'ʜ': 'h', 'ɪ': 'i', 'ᴊ': 'j',
  'ᴋ': 'k', 'ʟ': 'l', 'ᴍ': 'm', 'ɴ': 'n', 'ᴏ': 'o', 'ᴘ': 'p', 'ǫ': 'q', 'ʀ': 'r', 'ꜱ': 's', 'ᴛ': 't',
  'ᴜ': 'u', 'ᴠ': 'v', 'ᴡ': 'w', 'ʏ': 'y', 'ᴢ': 'z', 'ꜱ': 's', 'ᴀ': 'a',
};
function normalize(str) {
  return String(str)
    .normalize('NFKD')
    .replace(/[\u0100-\uffff]/g, (ch) => SMALL_CAPS[ch] || ch)
    .toLowerCase();
}

function emojiFor(label) {
  const l = normalize(label);
  for (const [re, em] of RULES) if (re.test(l)) return em;
  return EMOJI.iron;
}

const clean = (s) => String(s).replace(/^[\s▪▫•»›>\-*◆◇➤→|]+/u, '').replace(/[\s:»]+$/u, '').trim();
const SEP = /^(.{1,40}?)\s*[:»]\s*(.+)$/u;
const NOISE = /^(click|right.?click|left.?click|shift)\b/i;
const hasLetters = (s) => /\p{L}/u.test(s);

// items: [{name, lore[]}] -> { entries:[{label,value}], notes:[] }
function parseGuiEntries(items) {
  const entries = [];
  const notes = [];
  const seen = new Set();
  const push = (label, value) => {
    label = clean(label);
    value = String(value).trim();
    if (!label || !value) return;
    const k = label.toLowerCase();
    if (seen.has(k)) return;
    seen.add(k);
    entries.push({ label, value });
  };

  for (const it of items) {
    const name = it.name || '';
    const nm = name ? SEP.exec(name) : null;
    const nameIsPair = !!(nm && hasLetters(nm[1]));
    if (nameIsPair) push(nm[1], nm[2]);

    const rest = [];
    let lorePairs = 0;
    for (const line of it.lore) {
      if (NOISE.test(line)) continue;
      const m = SEP.exec(line);
      if (m && hasLetters(m[1])) { push(m[1], m[2]); lorePairs++; }
      else rest.push(line);
    }
    if (!nameIsPair) {
      if (rest.length && name) push(name, rest.join('\n'));
      else if (rest.length) rest.forEach((r) => notes.push(r));
      else if (name && !lorePairs) notes.push(name);
    }
  }
  return { entries, notes };
}

module.exports = { EMOJI, emojiFor, parseGuiEntries, normalize };

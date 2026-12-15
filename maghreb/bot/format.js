// Pure helpers for the stats card: number formatting, exact money parsing, labels.
const { normalize } = require('./theme');

const MULT = { k: 1e3, m: 1e6, b: 1e9, t: 1e12 };
const TIMEY = /time|play|online|session|age|uptime|seen|joined|hour|day/;

const fmt = (n, dec = 0) => n.toLocaleString('en-US', { maximumFractionDigits: dec });
const titleCase = (label) => normalize(label).replace(/\s+/g, ' ').trim().replace(/\b[a-z]/g, (c) => c.toUpperCase());

// "38.67M" -> { text: "38,670,000", approx: true } ; "23d 12h" stays as is.
function expandNumber(raw, label = '') {
  const s = String(raw).trim();
  if (TIMEY.test(normalize(label))) return { text: s, approx: false };
  const compact = s.replace(/,/g, '').replace(/\s+/g, '');
  const m = /^([$€£]?)(-?\d+(?:\.\d+)?)([KkMmBbTt])$/.exec(compact);
  if (m) {
    const n = Math.round(parseFloat(m[2]) * MULT[m[3].toLowerCase()]);
    return { text: m[1] + fmt(n), approx: true };
  }
  const p = /^([$€£]?)(-?\d{4,})(\.\d+)?$/.exec(compact);
  if (p) return { text: p[1] + fmt(parseInt(p[2], 10)) + (p[3] || ''), approx: false };
  return { text: s, approx: false };
}

// Exact balance from a command reply like "Balance: $38,672,411.52". Returns a string or null.
function parseMoney(lines) {
  for (const raw of lines || []) {
    const l = String(raw).replace(/§[0-9a-fk-or]/gi, '');
    const m = /[$€£]\s*(\d[\d,]*(?:\.\d+)?)\s*([KkMmBbTt])?(?![A-Za-z])/.exec(l);
    if (m && !m[2]) {
      const n = parseFloat(m[1].replace(/,/g, ''));
      if (!Number.isNaN(n)) return '$' + fmt(n, 2);
    }
  }
  return null;
}

// Make server-written text safe for the bundled font: small-caps -> letters, drop emoji / odd symbols.
function plainText(str) {
  let t = String(str || '').replace(/§[0-9a-fk-or]/gi, '').replace(/[\u{10000}-\u{10FFFF}]/gu, '');
  if (/[\u1D00-\u1D7F\u0250-\u02AF\uA700-\uA7FF]/.test(t)) t = normalize(t);
  return t.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
}

const isMoneyLabel = (label) => /^(money|balance|bal|cash)$/.test(normalize(label).trim());

module.exports = { expandNumber, parseMoney, titleCase, isMoneyLabel, fmt, plainText };

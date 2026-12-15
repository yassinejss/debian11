// Pure helpers: find coordinates in plugin/chat output.
const NUM = '(-?\\d+(?:\\.\\d+)?)';
const RE_LABELED = new RegExp(`x[\\s:=]{0,3}${NUM}[\\s,;|]+y[\\s:=]{0,3}${NUM}[\\s,;|]+z[\\s:=]{0,3}${NUM}`, 'i');
const RE_TRIPLE = new RegExp(`(?<![\\d.-])${NUM}\\s*[,;\\s]\\s*${NUM}\\s*[,;\\s]\\s*${NUM}(?![\\d.])`);
const RE_WORLD = /\b(overworld|world_nether|world_the_end|nether|the_end|end|world[\w-]*)\b/i;

function parseCoords(lines) {
  const text = (Array.isArray(lines) ? lines : [String(lines)]).map((l) => String(l));
  for (const line of text) {
    const m = RE_LABELED.exec(line) || RE_TRIPLE.exec(line);
    if (m) {
      const w = RE_WORLD.exec(line);
      return { x: Math.round(+m[1]), y: Math.round(+m[2]), z: Math.round(+m[3]), world: w ? w[1] : null, line };
    }
  }
  return null;
}

module.exports = { parseCoords };

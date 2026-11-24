// Century's mark — an open "C" ring — drawn as an ASCII density field, for the
// Signal Paper template. Deterministic: the same size always yields the same text.
const RAMP = " .:-=+*#%@";

function grain(x, y) {
  // Small integer hash → 0..1. Gives the field a printed, dithered texture.
  let h = (x * 374761393 + y * 668265263) ^ 0x5bd1e995;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

/**
 * @param {number} cols characters per line
 * @param {number} rows lines
 * @param {{cx?:number, cy?:number, radius?:number, band?:number, gap?:number}} [shape]
 *   centre and radius as fractions of the field; band = ring thickness; gap = opening in radians
 */
export function asciiField(cols = 46, rows = 30, shape = {}) {
  const { cx = 0.62, cy = 0.5, radius = 0.36, band = 0.17, gap = 1.35 } = shape;
  const aspect = 0.52; // a monospace cell is about half as wide as it is tall
  const lines = [];
  for (let y = 0; y < rows; y++) {
    let line = "";
    for (let x = 0; x < cols; x++) {
      const dx = (x / cols - cx) * (cols * aspect / rows);
      const dy = y / rows - cy;
      const dist = Math.hypot(dx, dy);
      const angle = Math.atan2(dy, dx);
      // Distance from the ring's centre line, 0 on it and 1 at its edge.
      const off = Math.abs(dist - radius) / band;
      // The opening of the C faces right; soften its edges so it reads as light, not a cut.
      const opening = Math.max(0, 1 - Math.abs(angle) / (gap / 2));
      let ink = Math.max(0, 1 - off * off) * (1 - opening * opening * 0.92);
      // A light falloff on the left side keeps the field asymmetrical, like a scan.
      ink *= 0.55 + 0.45 * Math.min(1, x / (cols * 0.55));
      ink += (grain(x, y) - 0.5) * 0.22;
      const level = Math.max(0, Math.min(RAMP.length - 1, Math.round(ink * (RAMP.length - 1))));
      line += RAMP[level];
    }
    lines.push(line.replace(/\s+$/u, ""));
  }
  return lines.join("\n");
}

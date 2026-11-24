// Century's mark — an open "C" ring — rendered as a lit 3D solid in ASCII, for the
// Signal Paper template. A small software rasteriser: each surface point of the
// ring is rotated, projected into the character grid, depth-tested, and shaded by
// its angle to a light. No noise: every character is a real surface sample.
const RAMP = ".,-:;=+*#%@";
const TAU = Math.PI * 2;

/**
 * Render one frame.
 * @param {number} cols characters per line
 * @param {number} rows lines
 * @param {{a?:number, b?:number, gap?:number, cell?:number}} [view]
 *   a, b: rotation about the x and z axes; gap: opening of the C in radians;
 *   cell: width / height of one character cell (monospace ≈ 0.54)
 */
export function asciiRing(cols = 40, rows = 30, view = {}) {
  const { a = 1.05, b = 0.55, gap = 1.25, cell = 0.54 } = view;
  const tube = 1, ring = 2.25, distance = 9, reach = tube + ring;
  // Scale from the nearest depth so the ring's outer edge fills ~94% of the
  // narrower side even where perspective makes it largest.
  const fit = Math.min(cols * cell, rows) * 0.56 * (distance - reach) / reach;
  const sx = fit / cell, sy = fit;
  const out = new Array(cols * rows).fill(" ");
  const depth = new Float32Array(cols * rows);
  const [ca, sa, cb, sb] = [Math.cos(a), Math.sin(a), Math.cos(b), Math.sin(b)];
  const start = gap / 2, end = TAU - gap / 2;
  for (let theta = 0; theta < TAU; theta += 0.06) {
    const ct = Math.cos(theta), st = Math.sin(theta);
    const cx = ring + tube * ct, cy = tube * st;
    for (let phi = start; phi < end; phi += 0.018) {
      const cp = Math.cos(phi), sp = Math.sin(phi);
      const x = cx * (cb * cp + sa * sb * sp) - cy * ca * sb;
      const y = cx * (sb * cp - sa * cb * sp) + cy * ca * cb;
      const z = distance + ca * cx * sp + cy * sa;
      const ooz = 1 / z;
      const px = Math.round(cols / 2 + sx * ooz * x);
      const py = Math.round(rows / 2 - sy * ooz * y);
      if (px < 0 || px >= cols || py < 0 || py >= rows) continue;
      // Surface normal · light (from the upper left, towards the viewer).
      const light = cp * ct * sb - ca * ct * sp - sa * st + cb * (ca * st - ct * sa * sp);
      const at = py * cols + px;
      if (ooz <= depth[at]) continue;
      depth[at] = ooz;
      const level = light > 0 ? 1 + Math.min(RAMP.length - 2, Math.floor(light * (RAMP.length - 1) / Math.SQRT2)) : 0;
      out[at] = RAMP[level];
    }
  }
  const lines = [];
  for (let y = 0; y < rows; y++) lines.push(out.slice(y * cols, (y + 1) * cols).join("").replace(/\s+$/u, ""));
  return lines.join("\n");
}

/** Static frame used in markup; the motion loop takes over when allowed. */
export const asciiField = (cols, rows, view) => asciiRing(cols, rows, view);

// Slowly turn every <pre data-ascii="ring"> on screen. Respects the app's motion
// setting and the system's reduced-motion preference; pauses in the background.
let timer = 0;
export function startAsciiMotion() {
  if (timer) return;
  const reduce = matchMedia("(prefers-reduced-motion: reduce)");
  const angles = new WeakMap();
  timer = setInterval(() => {
    if (document.hidden || reduce.matches || document.documentElement.dataset.motion === "off") return;
    for (const el of document.querySelectorAll('pre[data-ascii="ring"]')) {
      const cols = Number(el.dataset.cols) || 40, rows = Number(el.dataset.rows) || 30;
      const t = (angles.get(el) ?? 0) + 1;
      angles.set(el, t);
      el.textContent = asciiRing(cols, rows, { a: 1.05 + Math.sin(t * 0.011) * 0.35, b: 0.55 + t * 0.018 });
    }
  }, 70);
}

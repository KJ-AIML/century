// One column in the history display represents five minutes. A lit dot is a
// recorded event; the visible column saturates at eight. The full count is
// available in the accessible description and the session tooltip.
export const bucketMs = 5 * 60_000;
const bucketCount = 12;
const faces = {
  waiting: ["WAIT", "amber"], working: ["RUN", "jade"], review: ["REVIEW", "violet"],
  ready: ["READY", "jade"], starting: ["START", "ice"], connected: ["OPEN", "ice"],
  offline: ["OFF", "stone"], stopped: ["STOP", "stone"], failed: ["ERROR", "red"],
  unknown: ["LINK", "stone"],
};
export function signalFace(status) {
  return Object.hasOwn(faces, status) ? faces[status] : ["LINK", "stone"];
}

export function signalHistory(sessions, messages, requests, sample, now = Date.now(), logBins = []) {
  const history = new Map(sessions.map(session => [session.id, Array(bucketCount).fill(0)]));
  const events = [];
  const add = (id, at, count = 1) => {
    if (history.has(id) && Number.isFinite(at) && at > 0 && at <= now) events.push([id, at, count]);
  };
  for (const session of sessions) add(session.id, session.updatedAt);
  for (const message of messages) {
    add(message.sessionId, message.createdAt);
    if (message.recipientId !== message.sessionId) add(message.recipientId, message.createdAt);
  }
  for (const request of requests) add(request.sessionId, request.createdAt);
  for (const bin of logBins) add(bin.sessionId, bin.bucketStart, bin.count);
  const latest = sample && events.length ? events.reduce((max, event) => Math.max(max, event[1]), 0) : now;
  const end = (Math.floor(latest / bucketMs) + 1) * bucketMs;
  const start = end - bucketCount * bucketMs;
  for (const [id, at, count] of events) {
    if (at < start) continue;
    const index = Math.min(bucketCount - 1, Math.floor((at - start) / bucketMs));
    history.get(id)[index] += count;
  }
  return { history, start, end };
}

const letters = {
  A:[14,17,17,31,17,17,17], D:[30,17,17,17,17,17,30], E:[31,16,16,30,16,16,31],
  F:[31,16,16,30,16,16,16], I:[14,4,4,4,4,4,14], K:[17,18,20,24,20,18,17],
  L:[16,16,16,16,16,16,31], N:[17,25,25,21,19,19,17], O:[14,17,17,17,17,17,14],
  P:[30,17,17,30,16,16,16], R:[30,17,17,30,20,18,17], S:[15,16,16,14,1,1,30],
  T:[31,4,4,4,4,4,4], U:[17,17,17,17,17,17,14], V:[17,17,17,17,17,10,4],
  W:[17,17,17,21,21,21,10], Y:[17,17,10,4,4,4,4],
};
const painted = new WeakMap();
const phases = new Map();
let observer;

function paintMatrix(canvas) {
  const width = canvas.clientWidth, height = canvas.clientHeight;
  if (!width || !height) return;
  const scale = Math.min(window.devicePixelRatio || 1, 3);
  const signature = [width, height, scale, canvas.dataset.label, canvas.dataset.bins].join("/");
  if (painted.get(canvas) === signature) return;
  const ctx = canvas.getContext("2d");
  if (!ctx) { canvas.closest(".signal-lens").setAttribute("data-fallback", ""); return; }
  painted.set(canvas, signature);
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  const label = canvas.dataset.label;
  const bins = canvas.dataset.bins.split(",").map(Number);
  // The word and the miniature history share a physical dot pitch.
  const pitch = Math.min(5.3, width / 58, height / 15);
  const cols = Math.floor(width / pitch), rows = Math.floor(height / pitch);
  const left = (width - cols * pitch) / 2 + pitch / 2;
  const top = (height - rows * pitch) / 2 + pitch / 2;
  const wordTop = Math.floor((rows - 7) / 2);
  const graphEnd = wordTop + 7;
  const rgb = getComputedStyle(canvas).getPropertyValue("--phosphor").trim();
  const on = new Set();
  for (let index = 0; index < label.length; index++) {
    const glyph = letters[label[index]] || [];
    glyph.forEach((bits, y) => {
      for (let x = 0; x < 5; x++)
        if (bits & (16 >> x)) on.add((wordTop + y) * cols + 3 + index * 6 + x);
    });
  }
  for (let x = 0; x < bins.length; x++)
    for (let y = 0; y < Math.min(8, bins[x]); y++)
      on.add((graphEnd - y) * cols + cols - 15 + x);
  const dotPath = (illuminated) => {
    ctx.beginPath();
    const radius = pitch * (illuminated ? .315 : .193);
    for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
      if (on.has(y * cols + x) !== illuminated) continue;
      const px = left + x * pitch, py = top + y * pitch;
      ctx.moveTo(px + radius, py);
      ctx.arc(px, py, radius, 0, Math.PI * 2);
    }
  };
  dotPath(false);
  ctx.fillStyle = "rgb(" + rgb + " / 0.20)";
  ctx.fill();
  dotPath(true);
  ctx.fillStyle = "rgb(" + rgb + ")";
  ctx.shadowColor = "rgb(" + rgb + " / 0.90)";
  ctx.shadowBlur = pitch * scale;
  ctx.fill();
}

export function mountSignals(root) {
  if (!observer) observer = new ResizeObserver(entries => {
    for (const entry of entries) paintMatrix(entry.target);
  });
  observer.disconnect();
  const seen = new Set();
  for (let canvas of root.querySelectorAll("canvas[data-label]")) {
    const id = canvas.dataset.session;
    seen.add(id);
    const lens = canvas.closest(".signal-lens");
    const last = phases.get(id);
    const changed = !last || last.label !== canvas.dataset.label;
    if (!changed && last.canvas.dataset.bins === canvas.dataset.bins && last.canvas !== canvas) {
      canvas.replaceWith(last.canvas);
      canvas = last.canvas;
    }
    paintMatrix(canvas);
    observer.observe(canvas);
    const since = changed ? performance.now() : last.since;
    phases.set(id, {label: canvas.dataset.label, since, canvas});
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (changed && !reduced && document.documentElement.dataset.motion !== "off") {
      const timing = {duration: 360, easing: "cubic-bezier(.2,.75,.2,1)"};
      if (last) {
        const old = last.canvas;
        old.classList.add("signal-previous");
        lens.insertBefore(old, canvas);
        const wipe = old.animate([{clipPath: "inset(0)"}, {clipPath: "inset(0 0 0 100%)"}], timing);
        wipe.onfinish = () => old.remove();
      }
      canvas.animate([{clipPath: "inset(0 100% 0 0)",opacity:.55}, {clipPath: "inset(0)",opacity:1}], timing);
    }
    for (const animation of lens.querySelector(".signal-scan").getAnimations())
      animation.currentTime = performance.now() - since;
  }
  for (const id of phases.keys()) if (!seen.has(id)) phases.delete(id);
}

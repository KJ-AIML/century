// Only the Rust side resolves paths. The webview receives a random token for a verified handle.
import { chatTh } from "./chat-th.js";
import * as sk from "./skeleton.js";

const t = (en, th) => chatTh() ? th : en;
export const mediaKind = name => /\.pdf$/i.test(name) ? "pdf" : /\.(mp4|webm|mov)$/i.test(name) ? "video" : "";

function button(label, text, click) {
  const b = document.createElement("button");
  b.type = "button";
  b.title = label;
  b.setAttribute("aria-label", label);
  b.textContent = text;
  b.onclick = click;
  return b;
}

async function pdf(host, url, size, signal) {
  const pdfjs = await import("./assets/pdfjs/legacy/build/pdf.min.mjs");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL("./assets/pdfjs/legacy/build/pdf.worker.min.mjs", import.meta.url).href;
  const data = new Uint8Array(size);
  for (let offset = 0; offset < size;) {
    const response = await fetch(url, { signal, headers: { Range: "bytes=" + offset + "-" } });
    if (!response.ok) throw Error();
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (!bytes.length) throw Error();
    data.set(bytes, offset);
    offset += bytes.length;
  }
  signal.throwIfAborted();
  // Bytes only. No document URL, script execution, annotation layer or external resources.
  const loading = pdfjs.getDocument({ data, isEvalSupported: false, useWasm: false,
    useWorkerFetch: false, disableFontFace: true, maxImageSize: 24000000, enableXfa: false });
  signal.addEventListener("abort", () => { void loading.destroy(); }, { once: true });
  const doc = await loading.promise;
  const bar = document.createElement("div"), stage = document.createElement("div");
  bar.className = "fp-pdf-bar";
  stage.className = "fp-pdf-page";
  let page = 1, zoom = null, scale = 1, rendering, generation = 0;
  const count = document.createElement("span"), percent = document.createElement("span");
  count.setAttribute("aria-live", "polite");
  const prev = button(t("Previous page", "หน้าก่อนหน้า"), "‹", () => { page--; draw(); });
  const next = button(t("Next page", "หน้าถัดไป"), "›", () => { page++; draw(); });
  const minus = button(t("Zoom out", "ย่อ"), "−", () => { zoom = Math.max(.25, scale / 1.2); draw(); });
  const plus = button(t("Zoom in", "ขยาย"), "+", () => { zoom = Math.min(4, scale * 1.2); draw(); });
  const fit = t("Fit width", "พอดีความกว้าง");
  bar.append(prev, count, next, minus, percent, plus, button(fit, fit, () => { zoom = null; draw(); }));
  host.replaceChildren(bar, stage);
  async function draw() {
    const id = ++generation;
    rendering?.cancel();
    prev.disabled = page <= 1;
    next.disabled = page >= doc.numPages;
    count.textContent = t("Page ", "หน้า ") + page + " / " + doc.numPages;
    try {
      const sheet = await doc.getPage(page);
      if (id !== generation || signal.aborted) return;
      const base = sheet.getViewport({ scale: 1 });
      scale = zoom ?? Math.max(1, stage.clientWidth - 40) / base.width;
      minus.disabled = scale <= .25;
      plus.disabled = scale >= 4;
      percent.textContent = Math.round(scale * 100) + "%";
      const width = base.width * scale, height = base.height * scale;
      const ratio = Math.min(devicePixelRatio || 1, 8192 / Math.max(width, height), Math.sqrt(12000000 / (width * height)));
      const viewport = sheet.getViewport({ scale: scale * ratio });
      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      canvas.style.width = width + "px";
      canvas.setAttribute("aria-label", count.textContent);
      rendering = sheet.render({ canvas, canvasContext: canvas.getContext("2d"), viewport });
      await rendering.promise;
      if (id === generation && !signal.aborted) { stage.replaceChildren(canvas); stage.scrollTo(0, 0); }
    } catch {
      if (id === generation && !signal.aborted) stage.textContent = t("Cannot display this page.", "แสดงหน้านี้ไม่ได้");
    }
  }
  const observer = new ResizeObserver(() => { if (zoom === null) draw(); });
  observer.observe(stage);
  signal.addEventListener("abort", () => { observer.disconnect(); rendering?.cancel(); }, { once: true });
  draw();
}

function video(host, url, signal) {
  const player = document.createElement("video"), speed = document.createElement("select");
  player.controls = true;
  player.playsInline = true;
  player.preload = "metadata";
  player.src = url;
  speed.setAttribute("aria-label", t("Playback speed", "ความเร็วในการเล่น"));
  for (const rate of [.5, .75, 1, 1.25, 1.5, 2]) speed.add(new Option(rate + "×", rate, false, rate === 1));
  speed.onchange = () => { player.playbackRate = Number(speed.value); };
  player.onratechange = () => { speed.value = String(player.playbackRate); };
  const note = document.createElement("small");
  note.textContent = t("Plays from this device only.", "เล่นจากอุปกรณ์นี้เท่านั้น");
  player.onerror = () => { note.textContent = t("Cannot play this video. Try the default app.", "เล่นวิดีโอนี้ไม่ได้ ลองเปิดด้วยแอปเริ่มต้น"); };
  host.replaceChildren(player, note, speed);
  signal.addEventListener("abort", () => { player.pause(); player.removeAttribute("src"); player.load(); }, { once: true });
}

// A conversation repaint may replace the same tab in one synchronous pass.
// Reuse the reader and only release the handle when the tab actually leaves.
export function installMedia(invoke) {
  if (!globalThis.customElements || customElements.get("century-media")) return;
  const active = new Map();
  customElements.define("century-media", class extends HTMLElement {
    connectedCallback() {
      const { task, resource } = this.dataset;
      const key = JSON.stringify([task, resource]);
      let item = active.get(key);
      if (!item) {
        const host = document.createElement("div");
        host.className = "fp-media";
        host.innerHTML = sk.region(t("Loading…", "กำลังโหลด…"), sk.card(240));
        const controller = new AbortController(), { signal } = controller;
        item = { host, controller };
        active.set(key, item);
        invoke("file.mediaUrl", { taskId: task, resource }).then(({ token, size, mime }) => {
          const release = () => invoke("file.releaseMedia", { token }).catch(() => {});
          if (signal.aborted) return release();
          signal.addEventListener("abort", release, { once: true });
          const url = window.__TAURI__.core.convertFileSrc(token, "centurymedia");
          if (mime === "application/pdf") return pdf(host, url, size, signal);
          video(host, url, signal);
        }).catch(() => {
          if (!signal.aborted) host.textContent = t("Could not open this file.", "เปิดไฟล์นี้ไม่ได้");
        });
      }
      this.replaceChildren(item.host);
      this.cleanup = () => {
        if (!item.host.isConnected && active.get(key) === item) {
          active.delete(key);
          item.controller.abort();
        }
      };
    }
    disconnectedCallback() { queueMicrotask(this.cleanup); }
  });
}

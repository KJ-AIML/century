// App size: Settings > Appearance, and ⌘+ ⌘− ⌘0 (Ctrl on Windows) on every page. The webview zooms the
// whole page, so pointer positions, menus and media queries keep working in the page's own pixels.
// Two things are drawn at a fixed size on purpose: the macOS window lights (shell.css reads --app-zoom)
// and terminal text (task-terminal.js divides its font size by the zoom).
export const APP_SIZES = [90, 100, 110, 125, 150];
export const appSizeOf = (value) => (APP_SIZES.includes(Number(value)) ? Number(value) : 100);

// The layout needs this many page pixels (tauri.conf.json minWidth). A small window zooms less.
const MIN_WIDTH = 840;

/** The zoom to use: the chosen size, or less when the window is too narrow for it. */
export function fitZoom(size, windowWidth) {
  const wanted = appSizeOf(size) / 100;
  if (wanted <= 1 || !(windowWidth > 0)) return wanted;
  return Math.max(1, Math.min(wanted, Math.floor((windowWidth / MIN_WIDTH) * 100) / 100));
}

/** The size after ⌘+ (1), ⌘− (-1) or ⌘0 (0). */
export function stepSize(size, step) {
  if (!step) return 100;
  const at = APP_SIZES.indexOf(appSizeOf(size));
  return APP_SIZES[Math.max(0, Math.min(APP_SIZES.length - 1, at + step))];
}

/** 1, -1 or 0 for a size shortcut, else null. The physical keys count, so a Thai layout works. */
export function sizeKey(e, mac) {
  if (e.altKey || (mac ? !e.metaKey || e.ctrlKey : !e.ctrlKey || e.metaKey)) return null;
  if (e.key === "+" || e.code === "Equal" || e.code === "NumpadAdd") return 1;
  if (e.shiftKey) return null;
  if (e.key === "-" || e.code === "Minus" || e.code === "NumpadSubtract") return -1;
  return e.code === "Digit0" || e.code === "Numpad0" ? 0 : null;
}

let chosen = 100, zoom = 1, limited = false, running = false, again = false;
/** The zoom on screen now. */
export const appZoom = () => zoom;
/** The window is too narrow for the chosen size (known once the zoom is set). */
export const appSizeLimited = () => limited;

/** The window's own width. Asked from Tauri: in macOS WebKit outerWidth is 0, and innerWidth moves with the zoom. */
async function windowWidth() {
  try {
    const native = window.__TAURI__?.window?.getCurrentWindow?.();
    const [size, scale] = await Promise.all([native.innerSize(), native.scaleFactor()]);
    return size.width / scale;
  } catch { return window.outerWidth; }
}

async function step() {
  const width = chosen > 100 ? await windowWidth() : 0;
  const size = chosen, next = fitZoom(size, width), narrow = next < size / 100;
  if (next === zoom && narrow === limited) return;
  if (next !== zoom) {
    const webview = window.__TAURI__?.webview?.getCurrentWebview?.();
    if (!webview?.setZoom) return; // a plain browser zooms by itself
    await webview.setZoom(next);
  }
  zoom = next;
  limited = narrow;
  document.documentElement.style.setProperty("--app-zoom", String(next));
  window.dispatchEvent(new Event("century-app-size"));
}

/** One change at a time: a size or a window width that comes meanwhile gets one more round. */
async function apply() {
  again = true;
  if (running) return;
  running = true;
  try {
    while (again) { again = false; await step(); }
  } catch (err) {
    console.error("App size could not change", err);
  } finally { running = false; }
}

export function setAppSize(size) {
  chosen = appSizeOf(size);
  if (typeof window !== "undefined") void apply();
}

/** `change(size)` saves the size and applies it. */
export function installAppSize({ size, change }) {
  const mac = /Mac/i.test(navigator.platform || navigator.userAgent || "");
  window.addEventListener("resize", () => void apply());
  // Capture: a focused text box must not take the key first. In a Windows terminal Ctrl+- is the
  // shell's own undo, so the terminal keeps these keys there.
  window.addEventListener("keydown", (e) => {
    if (!mac && e.target.closest?.(".xterm")) return;
    const step = sizeKey(e, mac);
    if (step === null) return;
    e.preventDefault();
    e.stopPropagation();
    change(stepSize(size(), step));
  }, true);
}

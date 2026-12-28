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

let chosen = 100, zoom = 1, asked = 1;
/** The zoom on screen now, and the size the person chose. */
export const appZoom = () => zoom;

/** The window's own width. Asked from Tauri: in macOS WebKit outerWidth is 0, and innerWidth moves with the zoom. */
async function windowWidth() {
  try {
    const native = window.__TAURI__?.window?.getCurrentWindow?.();
    const [size, scale] = await Promise.all([native.innerSize(), native.scaleFactor()]);
    return size.width / scale;
  } catch { return window.outerWidth; }
}

async function apply() {
  const width = chosen > 100 ? await windowWidth() : 0;
  const next = fitZoom(chosen, width); // the size chosen by now, not the one before the wait
  if (next === asked) return;
  const before = asked;
  asked = next;
  const webview = window.__TAURI__?.webview?.getCurrentWebview?.();
  try {
    await webview?.setZoom(next);
  } catch (err) {
    if (asked === next) asked = before;
    console.error("App size could not change", err);
    return;
  }
  if (asked !== next) return; // a newer size is on its way
  zoom = next;
  document.documentElement.style.setProperty("--app-zoom", String(next));
  window.dispatchEvent(new Event("century-app-size"));
}

export function setAppSize(size) {
  chosen = appSizeOf(size);
  if (typeof window !== "undefined") void apply();
}

/** `change(size)` saves the size and applies it. */
export function installAppSize({ size, change }) {
  const mac = /Mac/i.test(navigator.platform || navigator.userAgent || "");
  window.addEventListener("resize", () => void apply());
  // Capture: a focused terminal or text box must not take the key first.
  window.addEventListener("keydown", (e) => {
    const step = sizeKey(e, mac);
    if (step === null) return;
    e.preventDefault();
    e.stopPropagation();
    change(stepSize(size(), step));
  }, true);
}

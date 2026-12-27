// Read the choice before styles load so the first painted frame uses it.
// Themes: "dark" = Black (default), "graphite", "light", and "system" (follows the OS:
// dark -> Black, light -> Light). html[data-theme] is the resolved theme: dark | graphite | light.
// html[data-surface] is the card surface: flat (default) | liquid (tokens/semantic.css "Surface").
(() => {
  const key = "century-appearance-v2";
  const settingsKey = "century-settings-v1";
  const system = matchMedia("(prefers-color-scheme: dark)");
  const options = ["dark", "graphite", "light", "system"];
  let preference = "dark";
  let cfg = {};
  try {
    cfg = JSON.parse(localStorage.getItem(settingsKey) || "{}") || {};
    if (options.includes(cfg.themeMode)) preference = cfg.themeMode;
    const saved = localStorage.getItem(key);
    if (options.includes(saved)) preference = saved;
  } catch {}

  // Rework R2 retired the seven app templates. Move a saved template to the nearest theme once:
  // the templates with their own softer dark look become Graphite for people on Dark; Light and
  // System stay as they were. The accent never depended on the template, so it is kept.
  // Density now means row and control height (text size has its own setting), so it restarts
  // at the designed Compact.
  try {
    if (cfg && (cfg.appearanceVersion || 0) < 3 && Object.keys(cfg).length) {
      const softerDark = ["split-technical", "warm-paper", "signal-paper", "molded-instrument", "carbon-orange"];
      if (preference === "dark" && softerDark.includes(cfg.uiTemplate)) preference = "graphite";
      delete cfg.uiTemplate;
      cfg.uiDensity = "compact";
      cfg.themeMode = preference;
      cfg.appearanceVersion = 3;
      localStorage.setItem(settingsKey, JSON.stringify(cfg));
      localStorage.setItem(key, preference);
    }
  } catch {}

  const resolve = () => preference === "system" ? (system.matches ? "dark" : "light") : preference;
  const nativeTheme = () => preference === "system" ? null : preference === "light" ? "light" : "dark";

  function applyPalette() {
    const root = document.documentElement;
    // Re-read: the accent, contrast and density may have changed since startup.
    try { cfg = JSON.parse(localStorage.getItem(settingsKey) || "{}") || {}; } catch {}
    const theme = resolve();
    root.dataset.accentColor = cfg.accentColor || "orange";
    root.dataset.contrastMode = cfg.contrastMode || "high";
    root.dataset.uiDensity = cfg.uiDensity || "compact";
    root.dataset.surface = cfg.uiSurface === "liquid" ? "liquid" : "flat";
    if (root.dataset.theme === theme) return;
    root.dataset.themeSwitching = "";
    root.dataset.theme = theme;
    void root.offsetHeight;
    requestAnimationFrame(() => requestAnimationFrame(() => delete root.dataset.themeSwitching));
  }
  applyPalette();
  system.addEventListener("change", () => {
    if (preference === "system") applyPalette();
  });

  document.addEventListener("DOMContentLoaded", () => {
    const picker = document.getElementById("appearance");
    const native = window.__TAURI__?.window?.getCurrentWindow?.();
    let pending = Promise.resolve();
    function syncWindow() {
      if (native?.setTheme) {
        pending = pending
          .then(() => native.setTheme(nativeTheme()))
          .catch(error => console.warn("Century could not set the native window theme.", error));
      }
    }
    if (picker) {
      picker.value = preference;
      syncWindow();
      picker.addEventListener("change", () => {
        if (!options.includes(picker.value)) return;
        preference = picker.value;
        try {
          localStorage.setItem(key, preference);
          const cur = JSON.parse(localStorage.getItem(settingsKey) || "{}") || {};
          cur.themeMode = preference;
          localStorage.setItem(settingsKey, JSON.stringify(cur));
        } catch {}
        applyPalette();
        syncWindow();
      });
    }
  });
})();

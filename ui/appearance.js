// Read the choice before styles load so the first painted frame uses it.
(() => {
  const key = "century-appearance-v2";
  const settingsKey = "century-settings-v1";
  const system = matchMedia("(prefers-color-scheme: dark)");
  const options = ["dark", "light", "system"];
  let preference = "dark";
  let cfg = {};
  try {
    cfg = JSON.parse(localStorage.getItem(settingsKey) || "{}") || {};
    if (options.includes(cfg.themeMode)) preference = cfg.themeMode;
    const saved = localStorage.getItem(key);
    if (options.includes(saved)) preference = saved;
  } catch {}

  function applyPalette() {
    const root = document.documentElement;
    // Re-read: the template, accent, contrast and density may have changed since startup.
    try { cfg = JSON.parse(localStorage.getItem(settingsKey) || "{}") || {}; } catch {}
    const theme = preference === "system" ? (system.matches ? "dark" : "light") : preference;
    root.dataset.uiTemplate = cfg.uiTemplate || "solid-glass";
    root.dataset.accentColor = cfg.accentColor || "orange";
    root.dataset.contrastMode = cfg.contrastMode || "high";
    root.dataset.uiDensity = cfg.uiDensity || "default";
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
          .then(() => native.setTheme(preference === "system" ? null : preference))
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

// Read the choice before styles load so the first painted frame uses it.
(() => {
  const key = "century-appearance-v2";
  const system = matchMedia("(prefers-color-scheme: dark)");
  const options = ["dark", "light", "system"];
  let preference = "dark";
  try {
    const saved = localStorage.getItem(key);
    if (options.includes(saved)) preference = saved;
  } catch {}

  function applyPalette() {
    const root = document.documentElement;
    const theme = preference === "system" ? (system.matches ? "dark" : "light") : preference;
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
    picker.value = preference;
    syncWindow();
    picker.addEventListener("change", () => {
      if (!options.includes(picker.value)) return;
      preference = picker.value;
      try { localStorage.setItem(key, preference); } catch {}
      applyPalette();
      syncWindow();
    });
  });
})();

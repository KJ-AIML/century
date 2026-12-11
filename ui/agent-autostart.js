// Auto-resume on launch (src-tauri/src/controller/autostart.rs): the one notice the window shows
// after Century started again the agents that were running when it last quit
// ("Restarted Cal, Codex-MI"), and which ones it could not start (they stay Offline with why).
// The snapshot carries the report as `autostart: {id, state, restarted, failed}`.

const names = (list) => list.map((x) => String(x?.name || "")).filter(Boolean).join(", ");

/**
 * The notice for a finished resume, or null (nothing to say yet, or already shown).
 * `{key, text, error}`: `key` lets the window show each report once.
 */
export function autostartNotice(report, th = false, shown = "") {
  if (!report || report.state !== "done" || !report.id || report.id === shown) return null;
  const restarted = Array.isArray(report.restarted) ? report.restarted : [];
  const failed = Array.isArray(report.failed) ? report.failed : [];
  if (!restarted.length && !failed.length) return null;
  const parts = [];
  if (restarted.length) parts.push(th ? `เริ่ม ${names(restarted)} ใหม่แล้ว` : `Restarted ${names(restarted)}`);
  if (failed.length) {
    parts.push(th
      ? `เริ่ม ${names(failed)} ใหม่ไม่ได้ ดูเหตุผลที่หน้า session`
      : `Could not restart ${names(failed)}: see why on its session`);
  }
  return { key: report.id, text: parts.join(" · ") + (th ? "" : "."), error: failed.length > 0 };
}

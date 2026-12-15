// One date and time formatter (Batch 1 · controls, frame 04). The clock follows the OS/locale
// (Intl defaults: 24-hour unless the locale says 12), Thai uses th-TH (Buddhist year), and the
// page shows the result in the UI font at 12 px with tabular figures (.stamp / <time>, controls.css).
//   ladder: now → 4m → 10:42 → Yesterday 16:20 → Mon 09:10 → 12 Dec → 12 Dec 2025
import { chatTh } from "./chat-th.js";

const DAY = 86_400_000;
const loc = (th) => (th ? "th-TH" : undefined);
const asDate = (ts) => new Date(Number(ts) || ts);
const valid = (ts) => !!ts && Number.isFinite(asDate(ts).getTime());
const midnight = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

/** "10:42" or "10:42 AM", whichever the OS/locale clock uses. */
export function clockTime(ts, th = chatTh()) {
  if (!valid(ts)) return "";
  return asDate(ts).toLocaleTimeString(loc(th), { hour: "2-digit", minute: "2-digit" });
}

/** The full stamp for a hover title: "Mon 15 Dec 2026, 10:42:07". */
export function fullStamp(ts, th = chatTh()) {
  if (!valid(ts)) return "";
  return asDate(ts).toLocaleString(loc(th), {
    weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit",
  });
}

/** The ladder: now, 4m, 10:42, Yesterday 16:20, Mon 09:10, 12 Dec, 12 Dec 2025. */
export function stamp(ts, { now = Date.now(), th = chatTh() } = {}) {
  if (!valid(ts)) return "";
  const d = asDate(ts), ms = now - d.getTime();
  if (ms < 60_000) return th ? "เมื่อสักครู่" : "now";
  if (ms < 3_600_000) return Math.floor(ms / 60_000) + (th ? " นาที" : "m");
  const today = midnight(new Date(now)), clock = clockTime(d, th);
  if (d.getTime() >= today) return clock;
  if (d.getTime() >= today - DAY) return (th ? "เมื่อวาน " : "Yesterday ") + clock;
  if (d.getTime() >= today - 6 * DAY) return d.toLocaleDateString(loc(th), { weekday: "short" }) + " " + clock;
  const sameYear = d.getFullYear() === new Date(now).getFullYear();
  return d.toLocaleDateString(loc(th), { day: "numeric", month: "short", ...(sameYear ? {} : { year: "numeric" }) });
}

// App shell pieces that live in the 38 px title bar (R1).
import { icon, esc } from "./visuals.js";
import { attentionItems } from "./portfolio.js";

// Count of everything waiting on you across all places. Today that is every real
// project's approvals, questions and terminal prompts; Spaces join when their
// Needs you data exists (R8).
export function needsCount(s) {
  const { owner } = attentionItems(s.data, false);
  return owner.filter((item) => item.row.status !== "sending").length;
}

// Title-bar chip: opens today's Needs you view scoped to all places.
// Thai: "รอคุณอยู่" (waiting for you) reads naturally; "ต้องการคุณ" was a literal "needs you" (blind test 2 #15).
export function needsChip(s) {
  const n = needsCount(s);
  const th = s?.settings?.language === "th";
  const label = th ? (n ? `มี ${n} รายการรอคุณอยู่ ทุกที่` : "ไม่มีอะไรรอคุณอยู่ ทุกที่")
    : (n === 1 ? "1 item needs you" : n + " items need you") + ", all places";
  return '<button type="button" class="title-chip needs-chip' + (n ? " has-items" : "") + '" data-act="needs-you" title="' + esc(th ? "รอคุณอยู่ · ทุกที่" : "Needs you · all places") + '" aria-label="' +
    esc(label) + '">' + icon("inbox", 14) + (n ? '<span class="num">' + n + "</span>" : "") + '<span class="chip-label">' + esc(th ? "รอคุณอยู่" : "Needs you") + '</span></button>';
}

/**
 * The words in index.html carry their Thai in data-th. Shows them in the app language: the
 * aria-label (and the title that repeats it), or the text of an element without a label.
 */
let staticTh = false;
export function staticWords(th, root = document) {
  if (th === staticTh) return;
  staticTh = th;
  for (const el of root.querySelectorAll("[data-th]")) {
    const labelled = el.hasAttribute("aria-label");
    el.dataset.en ||= labelled ? el.getAttribute("aria-label") : el.textContent;
    const word = th ? el.dataset.th : el.dataset.en;
    if (!labelled) { el.textContent = word; continue; }
    el.setAttribute("aria-label", word);
    if (el.title) el.title = word;
  }
}

/** The title-bar search button's words (its markup is static in index.html; app.js sets the text). */
export function searchLabel(s) {
  return s?.settings?.language === "th" ? "ค้นหาใน Century" : "Search Century";
}

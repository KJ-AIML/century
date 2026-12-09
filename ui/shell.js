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
export function needsChip(s) {
  const n = needsCount(s);
  const label = n === 1 ? "1 item needs you" : n + " items need you";
  return '<button type="button" class="title-chip needs-chip' + (n ? " has-items" : "") + '" data-act="needs-you" title="Needs you · all places" aria-label="' +
    esc(label + ", all places") + '">' + icon("inbox", 14) + (n ? '<span class="num">' + n + "</span>" : "") + '<span class="chip-label">Needs you</span></button>';
}

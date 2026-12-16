// Skeleton loading states (designs/skeletons, K-0 kit, owner-approved 2026-12-16).
// Soft blocks shaped like the content that will appear, in place of "Loading…" text.
//
// Rules (designs/skeletons/README.md "Kit rules"):
// - Only data that is still loading becomes a block; known chrome (titles, close buttons, tabs,
//   a path the user clicked, fixed column names) stays real.
// - A fixed, plausible number of rows (3–6), not the real count.
// - The loading container gets aria-busy="true" and one role="status" element whose visually
//   hidden text is the existing localized "Loading …" string. Every block is aria-hidden.
// - Blocks fade in after ~150 ms (skeleton.css), so a fast load never flashes; the shimmer is a
//   1.4 s linear sweep and stops under prefers-reduced-motion.
// - Errors are not skeletons: callers keep their error text and Retry.
//
// Every helper returns an HTML string. Widths are numbers (px) or CSS lengths ("60%").
import { esc } from "./visuals.js";

const len = (v) => (typeof v === "number" ? v + "px" : String(v));
const size = (w, h) => {
  const parts = [];
  if (w != null && w !== "") parts.push("width:" + len(w));
  if (h != null && h !== "") parts.push("height:" + len(h));
  return parts.length ? ` style="${esc(parts.join(";"))}"` : "";
};
const cls = (base, extra) => base + (extra ? " " + extra : "");
const block = (kind, w, h, extra) => `<i class="${cls("sk sk-" + kind, extra)}" aria-hidden="true"${size(w, h)}></i>`;

/** n copies of fn(i). */
export const repeat = (n, fn) => Array.from({ length: n }, (_, i) => fn(i)).join("");

/** Text line: 10 px high, radius 4. */
export const line = (width = "100%", extra = "") => block("line", width, null, extra);
/** Title line: 12 px high, radius 4. */
export const title = (width = 160, extra = "") => block("title", width, null, extra);
/** Avatar circle: 32 px (20 or 16 for small ones). */
export const avatar = (px = 32, extra = "") => block("avatar", px, px, extra);
/** Icon square: 16 px (14 in rows), radius 4. */
export const icon = (px = 16, extra = "") => block("icon", px, px, extra);
/** Row: control height (28 px), radius 6. Also a button- or field-shaped block. */
export const row = (width = "100%", extra = "") => block("row", width, null, extra);
/** Card block: radius 8, any size. */
export const card = (height = 72, width = "100%", extra = "") => block("card", width, height, extra);

/** Paragraph: `lines` text lines, gap 8, the last one about 60 % wide (or an array of line widths). */
export function paragraph(lines = 3, width = "100%", extra = "") {
  const widths = Array.isArray(lines) ? lines : Array.from({ length: lines }, (_, i) => (i === lines - 1 && lines > 1 ? "60%" : "100%"));
  return `<div class="${cls("sk-para", extra)}" aria-hidden="true"${size(width)}>` + widths.map((w) => line(w)).join("") + "</div>";
}

/** List row: icon square, a title line over a meta line, and a short line on the right. */
export function listRow({ title: t = "45%", sub = "28%", meta = 48, iconSize = 14, lead = "", trail = "", extra = "" } = {}) {
  const head = lead || (iconSize ? icon(iconSize) : "");
  return `<div class="${cls("sk-list-row", extra)}" aria-hidden="true">${head}<span class="sk-stack">${line(t)}${sub ? line(sub) : ""}</span>` +
    (trail ? `<span class="sk-trail">${trail}</span>` : meta ? line(meta, "sk-meta") : "") + "</div>";
}

/** A message row: avatar, a name and time line, then `lines` body lines (K-1, K-2). */
export function messageRow(nameWidth = 96, bodyWidths = ["72%", "44%"], extra = "") {
  return `<div class="${cls("sk-msg", extra)}" aria-hidden="true">${avatar(32)}<div class="sk-msg-main">` +
    `<div class="sk-msg-head">${line(nameWidth)}${line(40)}</div>${bodyWidths.map((w) => line(w)).join("")}</div></div>`;
}

/** Fixed body widths for the five message rows of K-1 / K-2. */
export const MESSAGE_ROWS = [[96, ["72%", "44%"]], [72, ["60%"]], [118, ["76%", "64%", "28%"]], [84, ["48%"]], [104, ["68%", "40%"]]];

/** A bordered box (card chrome) holding blocks; the blocks inside take the raised tone. */
export const box = (inner, extra = "") => `<div class="${cls("sk-box", extra)}" aria-hidden="true">${inner}</div>`;

/** The visually hidden live status for a loading region. */
export const status = (label) => `<span class="sr-only" role="status">${esc(label)}</span>`;

/**
 * A loading region: aria-busy="true", one role="status" with `label` (visually hidden) and the
 * blocks. `tone` picks the block colour for the surface underneath: "" (canvas, rail, sidebar),
 * "surface" (dialogs, panels, cards) or "raised" (inset / raised fills).
 */
export function region(label, innerHtml, { tag = "div", extra = "", tone = "", attrs = "" } = {}) {
  return `<${tag} class="${cls("sk-region", extra)}" aria-busy="true"${tone ? ` data-sk-tone="${esc(tone)}"` : ""}${attrs ? " " + attrs : ""}>` +
    status(label) + innerHtml + `</${tag}>`;
}

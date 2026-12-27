import { activeRelay } from "./space-relay.js";
// R3 navigation: one row component for both sidebars (Local and Space), section labels, the
// stage ring, the presence dot, the footer, and keyboard movement between rows.
// Design: century-brand/app-redesign COMPONENTS.md "Row", "Section label", "Sidebar header",
// "Profile dock"; IA.md section 1 and 3. Every relay or user value goes through esc().
import { esc, icon } from "./visuals.js";
import { personName } from "./chat-th.js";

const attr = (name, value) => (value === undefined || value === null || value === "" ? "" : ` ${name}="${esc(value)}"`);

/**
 * One sidebar row (28 px; tall 40 px). Options:
 *  act, id, view, attrs      routing (data-act / data-id / data-view, raw extra attributes)
 *  lead                      HTML for the 16 px leading slot (icon, stage ring, avatar)
 *  label, sub                text (escaped here); sub makes the row tall
 *  count                     muted trailing number; badge: warn count (Needs you)
 *  pill                      small trailing pill text ("Join"); dot: "warn" | "ok" | "work" | "info" signal dot
 *  meta                      trailing HTML (already escaped) after the counts
 *  current, unread, muted    states; cls extra classes; title tooltip; tag "div" for static rows
 */
export function sideRow(o) {
  const cls = ["sb-row", o.cls, o.current ? "current" : "", o.unread ? "is-unread" : "", o.muted ? "is-muted" : "", o.sub ? "is-tall" : ""]
    .filter(Boolean).join(" ");
  const trail =
    (o.dot ? `<i class="sb-dot" data-tone="${esc(o.dot)}" aria-hidden="true"></i>` : "") +
    (o.count !== undefined && o.count !== null && o.count !== "" ? `<span class="sb-count">${esc(o.count)}</span>` : "") +
    (o.badge ? `<span class="sb-badge nav-count">${esc(o.badge)}</span>` : "") +
    (o.pill ? `<span class="sb-pill">${esc(o.pill)}</span>` : "") +
    (o.meta || "");
  const text = o.sub
    ? `<span class="sb-two"><span class="sb-lbl">${esc(o.label)}${o.after || ""}</span><span class="sb-sub">${esc(o.sub)}</span></span>`
    : `<span class="sb-lbl">${esc(o.label)}${o.after || ""}</span>`;
  const inner = `<span class="sb-lead">${o.lead || ""}</span>${text}${trail ? `<span class="sb-trail">${trail}</span>` : ""}`;
  if (o.tag === "div") return `<div class="${cls} is-static"${attr("title", o.title)}>${inner}</div>`;
  return `<button type="button" class="${cls}"${attr("data-act", o.act)}${attr("data-id", o.id)}${attr("data-view", o.view)}` +
    `${o.current ? ' aria-current="page"' : ""}${attr("title", o.title)}${o.attrs ? " " + o.attrs : ""}>${inner}</button>`;
}

/** Section label (24 px, 11 px caps) with an optional trailing action button (shown on hover / focus). */
export function sideLabel(label, action = "") {
  return `<div class="sb-label"><span>${esc(label)}</span>${action}</div>`;
}

/** Icon button for a section label or the sidebar header (24 x 24). */
export function sideIconButton(glyph, act, title, extra = "") {
  return `<button type="button" class="sb-icon-btn" data-act="${esc(act)}" title="${esc(title)}" aria-label="${esc(title)}"${extra ? " " + extra : ""}>${icon(glyph, 15)}</button>`;
}

/** 12 px stage ring: open = ring, in progress = half, in review = three quarters, done = filled. */
export function stageRing(tone, label = "") {
  const t = ["open", "in_progress", "review", "done"].includes(tone) ? tone : "open";
  const fill = t === "in_progress" ? '<path d="M6 1a5 5 0 0 1 0 10z" fill="currentColor"/>'
    : t === "review" ? '<path d="M6 6V1a5 5 0 1 1-5 5z" fill="currentColor"/>'
    : t === "done" ? '<circle cx="6" cy="6" r="5" fill="currentColor"/>' : "";
  return `<svg class="glyph sb-stage" data-tone="${t}" width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5"` +
    `${label ? ` role="img" aria-label="${esc(label)}"` : ' aria-hidden="true"'}><circle cx="6" cy="6" r="5"/>${fill}</svg>`;
}

// Session signal states (visuals.js sessionSignal) normalised to the six design statuses.
const PRESENCE = {
  // Blind user 2 #16: Ready had the hollow grey "idle" ring while its tooltip said Ready.
  working: "working", starting: "starting", ready: "ready",
  needsYou: "needs", confirming: "needs",
  failed: "failed", offline: "offline", stopped: "offline",
};
export const presenceOf = (state) => PRESENCE[state] || "idle";

/** Provider icon (or any 16 px avatar HTML) with a presence dot at its corner. */
export function withPresence(avatarHtml, presence) {
  return `<span class="sb-avatar">${avatarHtml}<i class="sb-presence" data-presence="${esc(presence)}" aria-hidden="true"></i></span>`;
}

function initials(name = "") {
  const parts = String(name || "You").trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return (parts[0] || "You").slice(0, 2).toUpperCase();
}

/** Relay state for the footer: none (not set), unreachable, connected, or set (not checked yet). */
export function relayState(s) {
  const relay = s.data?.teamRelay || {};
  const th = s.settings?.language === "th", T = (en, thai) => (th ? thai : en);
  const profile = activeRelay(s);
  if (profile?.revoked) return { key:"unreachable", label:T("No access to this Space","ไม่มีสิทธิ์เข้าถึง Space นี้") };
  if (profile) return profile.offline
    ? { key: "unreachable", label: profile.label + T(" unreachable", " ติดต่อไม่ได้") }
    : { key: "ok", label: profile.label + T(" relay connected", " เชื่อมต่อแล้ว") };
  if (!relay.url || !relay.hasSecret) return { key: "none", label: T("No relay", "ยังไม่มี Relay") };
  if (s.relayUnreachable) return { key: "unreachable", label: T("Relay unreachable", "ติดต่อ Relay ไม่ได้") };
  if (s.spacesLoadedFor === relay.url) return { key: "ok", label: T("Relay connected", "เชื่อมต่อ Relay แล้ว") };
  return { key: "set", label: T("Relay set up", "ตั้งค่า Relay แล้ว") };
}

/**
 * Footer (48 px): avatar, name, relay status, theme toggle, settings gear. The gear keeps today's
 * `#rail-profile [data-view=settings]` route; the toggle flips the hidden #appearance select.
 */
export function sidebarFooter(s) {
  const cfg = s.settings || {};
  const name = personName(cfg.userName || "You");
  const relay = relayState(s);
  const dark = typeof document !== "undefined" ? document.documentElement.dataset.theme !== "light" : cfg.themeMode !== "light";
  const th = cfg.language === "th";
  const themeTip = th ? (dark ? "เปลี่ยนเป็นธีมสว่าง" : "เปลี่ยนเป็นธีมมืด") : dark ? "Switch to light theme" : "Switch to dark theme";
  const settingsWord = th ? "การตั้งค่า" : "Settings";
  const onSettings = s.view === "settings";
  return `<div class="sb-foot">
    <span class="sb-me" title="${esc(name)} · ${esc(relay.label)}">
      <span class="sb-me-avatar" aria-hidden="true">${esc(initials(name))}</span>
      <span class="sb-me-copy"><strong>${esc(name)}</strong><small data-relay="${relay.key}">${esc(relay.label)}</small></span>
    </span>
    <button type="button" class="sb-icon-btn" data-act="toggle-theme" title="${esc(themeTip)}" aria-label="${esc(themeTip)}">${icon(dark ? "moon" : "sun", 15)}</button>
    <button type="button" class="sb-icon-btn rail-profile-btn${onSettings ? " current" : ""}" data-act="nav" data-view="settings" title="${settingsWord}" aria-label="${settingsWord}"${onSettings ? ' aria-current="page"' : ""}>${icon("settings", 15)}</button>
  </div>`;
}

/** Rows a keyboard user can move between: visible, enabled, interactive rows in the open sidebar. */
function rowsIn(root) {
  return [...root.querySelectorAll(".sb-row:not(.is-static), .sb-group > summary")]
    .filter((el) => !el.disabled && el.getClientRects().length > 0 && !el.closest("details:not([open]) > :not(summary)"));
}

/**
 * Keyboard: Up / Down (and Home / End) move focus between rows inside the sidebar; Enter and Space
 * activate them (native buttons). Alt+Up / Alt+Down anywhere (outside fields and board cards) open
 * the previous / next row, as in IA.md section 3.
 */
export function connectSidebarKeys(sidebar) {
  if (!sidebar) return;
  sidebar.addEventListener("keydown", (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
    const from = e.target.closest?.(".sb-row, .sb-group > summary");
    if (!from) return;
    const rows = rowsIn(sidebar);
    const i = rows.indexOf(from);
    if (i < 0) return;
    const next = e.key === "Home" ? 0 : e.key === "End" ? rows.length - 1 : Math.max(0, Math.min(rows.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)));
    e.preventDefault();
    rows[next]?.focus();
  });
  // Place menu (Space header): close on a pick, an outside click or Esc; focus returns to its button.
  document.addEventListener("click", (e) => {
    for (const menu of sidebar.querySelectorAll("details.sb-menu[open]")) {
      const inside = menu.contains(e.target);
      if (!inside || e.target.closest(".sb-menu-list button")) menu.open = false;
    }
  });
  sidebar.addEventListener("keydown", (e) => {
    const menu = e.target.closest?.("details.sb-menu[open]");
    if (!menu) return;
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); menu.open = false; menu.querySelector("summary")?.focus(); return; }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      const items = [...menu.querySelectorAll(".sb-menu-list button:not([disabled])")];
      const i = items.indexOf(e.target);
      e.preventDefault();
      e.stopPropagation();
      items[(i < 0 ? 0 : i + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length]?.focus();
    }
  }, true);
  document.addEventListener("keydown", (e) => {
    if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || !["ArrowDown", "ArrowUp"].includes(e.key)) return;
    const t = e.target;
    if (t?.closest?.("input, textarea, select, [contenteditable], .work-card, dialog[open]")) return;
    const rows = rowsIn(sidebar).filter((el) => el.matches(".sb-row:not(.rail-tasks-more)"));
    if (!rows.length) return;
    const at = rows.findIndex((el) => el.getAttribute("aria-current") === "page" || el.classList.contains("is-active"));
    const next = at < 0 ? 0 : Math.max(0, Math.min(rows.length - 1, at + (e.key === "ArrowDown" ? 1 : -1)));
    if (next === at) return;
    e.preventDefault();
    rows[next].focus();
    rows[next].click();
  });
}

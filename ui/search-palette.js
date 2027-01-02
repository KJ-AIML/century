// ⌘K / Ctrl K search and command palette (design: century-brand/app-redesign COMPONENTS.md
// "Command palette", IA.md §1 "Search"). One dialog over this device's data: projects, tasks,
// messages (task threads and joined Space channels), sessions, Space channels / issues / files
// (cached from the relay) via the `search.query` op, plus requests, Spaces, Settings pages and
// commands matched here. Keyboard first: type, ↑ ↓, Enter, Tab switches scope, Esc closes.
//
// Safety: every string from data goes through esc(); highlight() escapes each segment and
// only adds its own <mark> tags. Nothing from data is ever inserted as HTML.
import { icon, esc } from "./visuals.js";
import { attentionItems, isGlobal } from "./portfolio.js";
import { SETTINGS_PAGES } from "./settings.js";
import { agentFace } from "./faces.js";
import { chatTh, personName } from "./chat-th.js";
import { backendText } from "./backend-th.js";

export const SCOPES = [
  ["all", "All", "ทั้งหมด"],
  ["messages", "Messages", "ข้อความ"],
  ["tasks", "Tasks", "งาน"],
  ["files", "Files", "ไฟล์"],
  ["commands", "Commands", "คำสั่ง"],
];
const RECENT_KEY = "century-search-recent-v1";
const RECENT_MAX = 6;
const PER_GROUP = { all: 5, other: 30 };

const th = (s) => s?.settings?.language === "th";
const tr = (s, en, thai) => (th(s) ? thai : en);

/** Fresh palette state, kept on the dialog object (`state.dialog`). */
export function paletteDialog(scope = "all") {
  return { type: "search", q: "", scope: SCOPES.some(([id]) => id === scope) ? scope : "all", sel: 0, results: [], resultsFor: "", loading: false, error: "", gen: 0 };
}

/** Lowercased whitespace-separated terms. */
export function terms(q) {
  return [...new Set(String(q || "").toLowerCase().split(/\s+/).filter(Boolean))].slice(0, 8);
}

/**
 * Fuzzy match for names: every query character in order. Higher is better; null = no match.
 * Substring matches outrank scattered ones; a match at the start or at a word start ranks higher.
 */
export function fuzzy(q, text) {
  const needle = String(q || "").toLowerCase().trim();
  const hay = String(text || "").toLowerCase();
  if (!needle) return 0;
  const at = hay.indexOf(needle);
  if (at >= 0) return 100 - Math.min(at, 40) + (at === 0 ? 30 : /[\s\-_/·#]/.test(hay[at - 1]) ? 15 : 0) + (hay === needle ? 50 : 0);
  const words = terms(needle);
  if (words.length > 1) {
    const scores = words.map((w) => fuzzy(w, hay));
    return scores.every((x) => x !== null) ? Math.min(...scores) - 10 : null;
  }
  const chars = [...needle];
  if (chars.length < 2) return null;
  let i = 0, first = -1, last = -1, gaps = 0;
  const h = [...hay];
  for (let k = 0; k < h.length && i < chars.length; k++) {
    if (h[k] !== chars[i]) continue;
    if (first < 0) first = k;
    else if (k !== last + 1) gaps++;
    last = k;
    i++;
  }
  if (i < chars.length) return null;
  const span = last - first + 1;
  if (span > chars.length * 3 || gaps + 1 > Math.floor((chars.length * 2) / 3) + 1) return null;
  return 40 - gaps * 5 - Math.min(first, 20) + Math.round((chars.length / span) * 10);
}

/**
 * Escaped text with each query term wrapped in <mark>. Case-insensitive; matches are found on
 * the raw text and every slice is escaped on its own, so data can never add markup.
 */
export function highlight(text, q) {
  const raw = String(text ?? "");
  const lower = raw.toLowerCase();
  const words = terms(q).filter((w) => w.length > 0);
  if (!words.length || lower.length !== raw.length) return esc(raw);
  const marks = [];
  for (const w of words) {
    for (let at = lower.indexOf(w); at >= 0; at = lower.indexOf(w, at + w.length)) marks.push([at, at + w.length]);
  }
  if (!marks.length) return esc(raw);
  marks.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  const merged = [];
  for (const m of marks) {
    const prev = merged[merged.length - 1];
    if (prev && m[0] <= prev[1]) prev[1] = Math.max(prev[1], m[1]);
    else merged.push([...m]);
  }
  let out = "", pos = 0;
  for (const [a, b] of merged) {
    out += esc(raw.slice(pos, a)) + "<mark>" + esc(raw.slice(a, b)) + "</mark>";
    pos = b;
  }
  return out + esc(raw.slice(pos));
}

// ---------- recent searches ----------
export function loadRecent(store = globalThis.localStorage) {
  try {
    const rows = JSON.parse(store?.getItem(RECENT_KEY) || "[]");
    return Array.isArray(rows) ? rows.filter((x) => typeof x === "string" && x.trim()).slice(0, RECENT_MAX) : [];
  } catch {
    return [];
  }
}
export function saveRecent(q, store = globalThis.localStorage) {
  const text = String(q || "").trim().slice(0, 200);
  if (!text) return loadRecent(store);
  const next = [text, ...loadRecent(store).filter((x) => x.toLowerCase() !== text.toLowerCase())].slice(0, RECENT_MAX);
  try { store?.setItem(RECENT_KEY, JSON.stringify(next)); } catch {}
  return next;
}
export function clearRecent(store = globalThis.localStorage) {
  try { store?.removeItem(RECENT_KEY); } catch {}
}

// ---------- commands ----------
/**
 * Every command the palette can run. `run` is what a click does: `data` becomes the dataset of
 * an existing app action (so behaviour stays the app's own), `click` clicks an element on screen.
 * `available(selector)` reports whether an element exists (the Members toggle only exists on a
 * Space channel conversation).
 */
export function commandList(s, available = () => false) {
  const space = s.activeSpaceId && s.view === "space" ? s.activeSpaceId : "";
  const onboarded = Boolean(s.activeSpaceId && s.spaceDetail?.local?.spaceId === s.activeSpaceId);
  const light = (globalThis.document?.documentElement?.dataset?.theme || "dark") === "light";
  const rows = [
    { id: "new-task", en: "New task", th: "งานใหม่", glyph: "plus", keys: "", words: "card create add", data: { act: "new-task" } },
    { id: "new-session", en: "New session", th: "เซสชันใหม่", glyph: "terminal", keys: "Mod N", words: "agent start chat", data: { act: "new-session" } },
    { id: "new-project", en: "New project", th: "โปรเจกต์ใหม่", glyph: "folder", keys: "", words: "workspace create", data: { act: "new-project" } },
    { id: "switch-theme", en: light ? "Switch to dark theme" : "Switch to light theme", th: light ? "เปลี่ยนเป็นธีมมืด" : "เปลี่ยนเป็นธีมสว่าง", glyph: light ? "moon" : "sun", keys: "", words: "theme appearance dark light mode switch", data: { act: "toggle-theme" } },
    { id: "open-terminal", en: "Open Terminal", th: "เปิดเทอร์มินัล", glyph: "terminal", keys: "", words: "shell console pty", data: { act: "sidebar-terminal" } },
    { id: "needs-you", en: "Go to Needs you", th: "ไปที่รอคุณอยู่", glyph: "inbox", keys: "Mod Shift A", words: "inbox approvals questions requests", data: { act: "needs-you" } },
    { id: "go-home", en: "Go to Home", th: "ไปที่หน้าแรก", glyph: "home", keys: "", words: "overview", data: { act: "nav", view: "overview" } },
    { id: "go-board", en: "Go to Board", th: "ไปที่บอร์ด", glyph: "board", keys: "", words: "board บอร์ด kanban cards", data: { act: "nav", view: "board" } },
    { id: "go-sessions", en: "Go to Sessions", th: "ไปที่เซสชัน", glyph: "chat", keys: "", words: "agents", data: { act: "nav", view: "sessions" } },
    { id: "go-projects", en: "Go to Projects", th: "ไปที่โปรเจกต์", glyph: "folder", keys: "", words: "workspaces", data: { act: "nav", view: "projects" } },
    { id: "go-memory", en: "Go to Project memory", th: "ไปที่ความจำของโปรเจกต์", glyph: "bookmark", keys: "", words: "remember notes rules facts", data: { act: "nav", view: "memory" } },
    { id: "go-night", en: "Go to Night shift", th: "ไปที่กะกลางคืน", glyph: "moon", keys: "", words: "routines schedule overnight away", data: { act: "nav", view: "night" } },
    { id: "go-insights", en: "Go to Insights", th: "ไปที่ข้อมูลเชิงลึก", glyph: "chart", keys: "", words: "quotas usage cost", data: { act: "nav", view: "quotas" } },
    { id: "settings", en: "Open Settings", th: "เปิดการตั้งค่า", glyph: "settings", keys: "Mod ,", words: "preferences", data: { act: "nav", view: "settings" } },
    { id: "toggle-sidebar", en: "Toggle sidebar", th: "ซ่อนหรือแสดงแถบข้าง", glyph: "panel", keys: "", words: "rail hide show", data: { act: "toggle-rail" } },
  ];
  if (space && onboarded) rows.push({ id: "sync-resources", en: "Sync resources", th: "ซิงก์ทรัพยากร", glyph: "refresh", keys: "", words: "share files pull space", data: { act: "space-sync-resources", id: space } });
  if (space) rows.push({ id: "refresh-space", en: "Refresh Space", th: "รีเฟรช Space", glyph: "refresh", keys: "", words: "reload relay", data: { act: "refresh-space" } });
  const members = '#sheet [data-act="members-toggle"]';
  if (available(members)) rows.push({ id: "toggle-members", en: "Toggle members", th: "เปิดหรือปิดรายชื่อสมาชิก", glyph: "people", keys: "", words: "people drawer who", click: members });
  return rows;
}

function settingsPages() {
  return SETTINGS_PAGES.map((p) => ({ id: "settings-" + p.id, en: "Settings: " + p.name, th: "ตั้งค่า: " + p.th, glyph: p.glyph, words: p.id, data: { act: "settings-page", id: p.id } }));
}

function rankLocal(rows, q, s) {
  return rows
    .map((row) => ({ row, score: q ? Math.max(fuzzy(q, row.en) ?? -1, fuzzy(q, row.th) ?? -1, (fuzzy(q, row.words) ?? -1) - 20) : 0 }))
    .filter((x) => !q || x.score >= 0)
    .sort((a, b) => b.score - a.score)
    .map(({ row, score }) => ({ ...row, score, title: tr(s, row.en, row.th) }));
}

// ---------- the result list ----------
const GROUPS = [
  ["commands", "Commands", "คำสั่ง"],
  ["project", "Projects", "โปรเจกต์"],
  ["space", "Spaces", "Space"],
  ["channel", "Channels", "ห้อง"],
  ["task", "Tasks", "งาน"],
  ["session", "Sessions", "เซสชัน"],
  ["issue", "Issues", "Issue"],
  ["card", "Board cards", "การ์ดบนบอร์ด"],
  ["file", "Files", "ไฟล์"],
  ["message", "Messages", "ข้อความ"],
  ["request", "Requests", "คำขอ"],
  ["settings", "Settings", "การตั้งค่า"],
];

function sampleAllowed(s) {
  return !isGlobal(s) && Boolean(s.data.workspaces.find((p) => p.id === s.workspaceId)?.sample);
}
export function includeSample(s) {
  return sampleAllowed(s);
}

function requestRows(s, q) {
  const sample = sampleAllowed(s);
  const scoped = attentionItems(s.data, false);
  const extra = sample ? attentionItems(s.data, true) : { owner: [], external: [] };
  return [...scoped.owner, ...extra.owner, ...scoped.external, ...extra.external]
    .map((item) => ({ item, score: fuzzy(q, [item.row.label, item.task?.title, item.session?.name].filter(Boolean).join(" ")) }))
    .filter((x) => x.score !== null)
    .sort((a, b) => b.score - a.score)
    .map(({ item }) => ({
      group: "request", key: "request:" + item.row.id, title: item.row.label, sub: item.project.name + (item.task ? " · " + item.task.title : ""),
      glyph: item.kind === "approval" ? "prompt" : item.kind === "terminal" ? "terminal" : "ask",
      data: { act: item.kind === "plan" ? "needs-you" : item.kind === "approval" ? "request" : item.kind === "terminal" ? "open-session-terminal" : item.kind === "input" ? "input" : "session", id: item.row.id },
    }));
}

function spaceRows(s, q) {
  return (s.spacesList || [])
    .map((sp) => ({ sp, score: fuzzy(q, sp.name) }))
    .filter((x) => x.score !== null)
    .sort((a, b) => b.score - a.score)
    .map(({ sp }) => ({ group: "space", key: "space:" + sp.id, title: sp.name, sub: tr(s, "Space", "Space"), glyph: "people", data: { act: "select-space", id: sp.id } }));
}

const when = (ts) => {
  if (!ts) return "";
  const d = new Date(ts);
  return isNaN(d) ? "" : d.toLocaleDateString(chatTh() ? "th-TH" : undefined, { month: "short", day: "numeric" });
};

// Century's own state words in a result line; a stage someone named keeps its name.
const STATE_TH = { open: "รอทำ", in_progress: "กำลังทำ", review: "รอตรวจ", done: "เสร็จแล้ว" };
const ISSUE_TH = { open: "เปิดอยู่", investigating: "กำลังตรวจสอบ", in_progress: "กำลังทำ", fixed: "แก้แล้ว", closed: "ปิดแล้ว" };
const word = (s, map, id) => tr(s, id, map[id] || id);

/** Turns one `search.query` row into a palette row. */
export function backendRow(s, r) {
  const place = r.spaceName ? r.spaceName + (r.channelName ? " · #" + r.channelName : "") : r.projectName || "";
  const space = (extra = {}) => ({ space: { spaceId: r.spaceId, channelId: r.channelId || "", kind: r.kind, ...extra } });
  switch (r.kind) {
    case "project": return { group: "project", key: "project:" + r.id, title: r.title, sub: tr(s, "Project", "โปรเจกต์"), glyph: "folder", data: { act: "switch-workspace", id: r.id } };
    case "task": return { group: r.channelId ? "channel" : "task", key: "task:" + r.id, title: r.title, sub: place, glyph: r.channelId ? "hash" : "card", snippet: r.snippet, data: { act: "search-task", id: r.id } };
    case "session": return { group: "session", key: "session:" + r.id, title: r.title, sub: [r.provider, r.projectName].filter(Boolean).join(" · "), avatar: { name: r.title, provider: r.provider }, data: { act: "search-session", id: r.id } };
    case "message": return { group: "message", key: "message:" + r.id, title: r.channelName ? "#" + r.channelName : r.title, sub: [personName(r.author), r.spaceName || r.projectName, when(r.createdAt)].filter(Boolean).join(" · "), glyph: r.channelName ? "hash" : "chat", snippet: r.snippet, data: { act: "search-task", id: r.taskId, at: r.id } };
    case "channel": return { group: "channel", key: "channel:" + r.spaceId + ":" + r.id, title: "#" + r.title, sub: r.spaceName, glyph: "hash", ...space({ channelId: r.id }) };
    case "issue": return { group: "issue", key: "issue:" + r.spaceId + ":" + r.id, title: (r.meta?.number ? "#" + r.meta.number + " " : "") + r.title, sub: [place, word(s, ISSUE_TH, r.meta?.status)].filter(Boolean).join(" · "), glyph: "alert", snippet: r.snippet, ...space({ issueId: r.id }) };
    case "card": return { group: "card", key: "card:" + r.spaceId + ":" + r.id, title: r.title, sub: [r.spaceName, word(s, STATE_TH, r.meta?.stage)].filter(Boolean).join(" · "), glyph: "board", snippet: r.snippet, ...space({ cardId: r.id }) };
    case "file": return { group: "file", key: "file:" + r.spaceId + ":" + r.id, title: r.title, sub: r.spaceName, glyph: "file", snippet: r.snippet, ...space({ file: r.id }) };
    default: return null;
  }
}

/** Ordered rows for the palette's current query and scope. */
export function paletteItems(s, d, available) {
  const q = String(d.q || "").trim();
  const scope = d.scope;
  const commands = rankLocal(commandList(s, available), q, s).map((row) => ({ ...row, group: "commands", key: "cmd:" + row.id }));
  const settings = rankLocal(settingsPages(), q, s).map((row) => ({ ...row, group: "settings", key: "cmd:" + row.id }));
  if (scope === "commands") return [...commands, ...settings];
  if (!q) return scope === "all" ? commands.slice(0, 8) : [];
  // While a new query runs, the last results stay (no flicker); a scope change clears them.
  const fromBackend = (d.loading || d.resultsFor === q + "\u0000" + scope ? d.results : []).map((r) => backendRow(s, r)).filter(Boolean);
  if (scope !== "all") return fromBackend;
  const rows = [...fromBackend, ...spaceRows(s, q), ...requestRows(s, q), ...settings.slice(0, 3)];
  // A strong command match ("new task", "theme") leads; otherwise commands follow the data.
  const strong = commands.filter((c) => c.score >= 70).slice(0, 3);
  const weak = commands.filter((c) => c.score < 70).slice(0, 3);
  const grouped = [];
  for (const [g] of GROUPS) {
    const inGroup = g === "commands" ? [] : rows.filter((r) => r.group === g);
    grouped.push(...inGroup.slice(0, PER_GROUP.all));
  }
  return [...strong, ...grouped, ...weak];
}

function groupLabel(s, g) {
  const row = GROUPS.find(([id]) => id === g);
  return row ? tr(s, row[1], row[2]) : g;
}

function keycaps(keys) {
  if (!keys) return "";
  const mac = /Mac|iPhone|iPad/.test(globalThis.navigator?.platform || "");
  return '<span class="pal-keys">' + keys.split(" ").map((k) => "<kbd>" + esc(k === "Mod" ? (mac ? "⌘" : "Ctrl") : k === "Shift" ? (mac ? "⇧" : "Shift") : k) + "</kbd>").join("") + "</span>";
}

function rowHtml(s, row, i, sel, q) {
  const lead = row.avatar ? agentFace(row.avatar, "tiny") : icon(row.glyph || "search", 15);
  return '<button type="button" role="option" id="pal-opt-' + i + '" class="pal-row' + (i === sel ? " is-sel" : "") + '" aria-selected="' + (i === sel) + '" data-act="palette-go" data-idx="' + i + '" data-kind="' + esc(row.group) + '">' +
    '<span class="pal-lead" aria-hidden="true">' + lead + "</span>" +
    '<span class="pal-text"><span class="pal-title">' + highlight(row.title, q) + "</span>" +
    (row.snippet ? '<span class="pal-snippet">' + highlight(row.snippet, q) + "</span>" : "") + "</span>" +
    (row.sub ? '<span class="pal-sub">' + esc(row.sub) + "</span>" : "") + keycaps(row.keys) + "</button>";
}

/** The scope tabs (patched into #palette-scopes). */
export function scopesHtml(s, d) {
  return SCOPES.map(([id, en, thai]) => '<button type="button" role="tab" class="pal-scope' + (d.scope === id ? " is-on" : "") + '" aria-selected="' + (d.scope === id) + '" data-act="palette-scope" data-id="' + id + '" tabindex="-1">' + esc(tr(s, en, thai)) + "</button>").join("");
}

/** The result list (patched into #results). `items` comes from paletteItems. */
export function resultsHtml(s, d, items, recent = []) {
  const q = String(d.q || "").trim();
  if (d.error) return '<div class="pal-empty" role="alert">' + icon("alert", 16) + "<p>" + esc(tr(s, "Search is unavailable: ", "ค้นหาไม่ได้: ") + backendText(d.error)) + "</p></div>";
  let html = "";
  if (!q && d.scope !== "commands" && recent.length) {
    html += '<div class="pal-group" role="presentation"><h3>' + esc(tr(s, "Recent searches", "ค้นหาล่าสุด")) + '</h3><button type="button" class="pal-clear" data-act="palette-clear-recent">' + esc(tr(s, "Clear", "ล้าง")) + "</button></div>" +
      recent.map((r) => '<button type="button" class="pal-recent" data-act="palette-recent" data-q="' + esc(r) + '" tabindex="-1">' + icon("clock", 14) + "<span>" + esc(r) + "</span></button>").join("");
  }
  if (!items.length) {
    if (!q && d.scope !== "commands" && d.scope !== "all") return html + '<p class="pal-hint">' + esc(tr(s, "Type to search " + SCOPES.find(([id]) => id === d.scope)[1].toLowerCase() + ".", "พิมพ์เพื่อค้นหา" + SCOPES.find(([id]) => id === d.scope)[2])) + "</p>";
    if (q && d.loading) return html + '<p class="pal-hint" aria-live="polite">' + esc(tr(s, "Searching…", "กำลังค้นหา…")) + "</p>";
    if (q) return html + '<div class="pal-empty">' + icon("search", 16) + "<p><strong>" + esc(tr(s, "No matches for ", "ไม่พบผลลัพธ์สำหรับ ")) + "“" + esc(q) + "”</strong>" +
      esc(tr(s, "Try fewer words, or press Tab to search another scope.", "ลองใช้คำน้อยลง หรือกด Tab เพื่อค้นหาในขอบเขตอื่น")) + "</p></div>";
    return html;
  }
  let last = "";
  items.forEach((row, i) => {
    const g = row.group;
    if (g !== last) {
      html += '<div class="pal-group" role="presentation"><h3>' + esc(groupLabel(s, g)) + "</h3></div>";
      last = g;
    }
    html += rowHtml(s, row, i, d.sel, q);
  });
  return html;
}

/** Static dialog body (never depends on the query, so typing never rebuilds the input). */
export function paletteShell(s) {
  return '<div class="modal-inner pal" data-dialog="search"><h2 id="modal-title" class="sr-only">' + esc(tr(s, "Search Century", "ค้นหาใน Century")) + "</h2>" +
    '<div class="search-input pal-input">' + icon("search") +
    '<input id="search-box" role="combobox" aria-expanded="true" aria-controls="results" aria-autocomplete="list" aria-label="' + esc(tr(s, "Search Century", "ค้นหาใน Century")) + '" placeholder="' +
    esc(tr(s, "Search or type a command…", "ค้นหาหรือพิมพ์คำสั่ง…")) + '" autocomplete="off" spellcheck="false">' +
    '<kbd class="pal-esc">Esc</kbd></div>' +
    '<div id="palette-scopes" class="pal-scopes" role="tablist" aria-label="' + esc(tr(s, "Search scope", "ขอบเขตการค้นหา")) + '"></div>' +
    '<div id="results" class="search-results pal-results" role="listbox" aria-label="' + esc(tr(s, "Results", "ผลลัพธ์")) + '" data-scroll="palette"></div>' +
    '<div class="pal-foot" aria-hidden="true"><span><kbd>↑</kbd><kbd>↓</kbd> ' + esc(tr(s, "select", "เลือก")) + "</span><span><kbd>Enter</kbd> " + esc(tr(s, "open", "เปิด")) +
    "</span><span><kbd>Tab</kbd> " + esc(tr(s, "scope", "ขอบเขต")) + "</span><span><kbd>&gt;</kbd> " + esc(tr(s, "commands", "คำสั่ง")) + "</span><span><kbd>Esc</kbd> " + esc(tr(s, "close", "ปิด")) + "</span></div>" +
    '<div id="modal-error" class="form-error" role="alert" hidden></div></div>';
}

/** Next scope for Tab / Shift Tab. */
export function nextScope(scope, back = false) {
  const i = SCOPES.findIndex(([id]) => id === scope);
  return SCOPES[(i + (back ? SCOPES.length - 1 : 1)) % SCOPES.length][0];
}

// Thai mode: no page of Century shows leftover English. Each page, dialog and menu is rendered with
// sample data whose every name and message is Thai, so any Latin word left on screen is Century's own
// and fails the test unless it is on the short list below. Read: text, title, aria-label, placeholder.
// `node tests/thai-screens.mjs --count` prints how many English phrases each page has and never fails.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { L, setChatLang } from "../ui/chat-th.js";

const COUNT = process.argv.includes("--count");
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
globalThis.document ||= { documentElement: { dataset: {}, lang: "" }, querySelector: () => null, querySelectorAll: () => [], getElementById: () => null, addEventListener() {} };
globalThis.matchMedia ||= () => ({ matches: false, addEventListener() {} });
const load = (name) => import(`../ui/${name}.js`);
const read = (name) => readFileSync(new URL(`../ui/${name}`, import.meta.url), "utf8");

// ---------- words that stay as they are in Thai ----------
const NAMES = [
  // products, companies and CLIs
  "Crab", "Hussle", "Century", "Century Relay", "Cloud Relay", "Cloudflare", "Worker", "Dock", "Cloudflare Workers", "Codex", "Claude", "Claude Code", "Grok", "Agy", "Antigravity", "OpenCode", "Pi", "Pi Coding Agent", "Gemini",
  "Git", "GitHub", "Finder", "Explorer", "Terminal", "Windows Terminal", "macOS", "Windows", "Linux", "Mac", "PC", "Black", "Graphite", "Light", "Coral", "Jade", "Sky", "Saffron", "Rose", "Ink",
  "Operator", "Lead", "Retry Lab", "Century Studio", "Century Jang", "Dev", "English", "Liquid", "Flat", "Orbit", "Dial", "Wave",
  // places
  "Space", "Relay", "Cloud", "Local", "Issue",
  // terms of the trade that Thai developers write in English
  "agy", "/usage", "/quota", "git", "worktree", "Worktree", "branch", "commit", "diff", "merge", "repo", "brief", "Brief", "IDE", "AI", "VS Code", "skill", "skills", "CLI", "MCP", "MCP server", "OAuth", "token", "API", "URL", "HTTPS", "ID", "PATH", "HEAD", "staged", "inbox", "checkpoint", "build", "push", "pull request", "Repo", "rules",
  "app-server", "slash command", "hooks", "hook", "prompt", "CSV", "Markdown", "USD", "KiB", "MiB", "GB", "MB", "px", "Secret", "secret", "key",
];
// file names, commands, options, ids and @mentions
const CODE = /\bcentury-[a-z-]+|\S*\.(?:md|json|toml|rs|js|ts|env|html|css)\b|--[a-z-]+|(?:docs|rules|repos|share-resources|scripts|\.agents|\.claude)\/\S*|\/approvals|@(?:mention|all|channel)\b|https?:\/\/\S+|RELAY_SECRET|sample:\/\/\S+|lost-reply|C:\\\S+|Win\+H|Fn×2|cargo test|@You|#[a-z][a-z-]*|\b[A-Z]+(?:_[A-Z]+)+\b|\brelay\/|claude-haiku-5-5|D:\\|~\/Developer|backend-api, releases, design-qa|\.\/workspaces\/\S+|\brepos, docs, rules, share-resources|^design$|\btask-board, issues\b|\bshare-resources\b/g;
const KEYS = /(?:Ctrl|Shift|Alt|Enter|Esc|Tab|Cmd)(?:[ +](?:Shift|Alt|Enter|Tab|[A-Z])\b)*/g;
const names = new RegExp("(?<![A-Za-z])(?:" + [...NAMES].sort((a, b) => b.length - a.length).join("|") + ")(?![A-Za-z])", "g");

const unescape = (t) => t.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
/** What a person reads, hovers or hears on a page. Code, keys and pre blocks are not copy. */
export function phrases(html) {
  const page = String(html).replace(/<(style|script|code|kbd|pre|textarea)\b[^>]*>[\s\S]*?<\/\1>/g, " ").replace(/<svg[\s\S]*?<\/svg>/g, "");
  const attrs = page.matchAll(/\s(?:title|aria-label|aria-description|aria-roledescription|aria-valuetext|placeholder|alt|data-menu-search|data-menu-error-title|data-tip)="([^"]*)"/g);
  return [...page.replace(/<[^>]*>/g, "\n").split("\n"), ...[...attrs].map((m) => m[1])].map((t) => unescape(t).trim()).filter(Boolean);
}
// Said in both languages on purpose: the language picker and its two sample cards.
const BOTH = new Set(["Aa", "Language · ภาษา", "Needs you · 3", "Codex asks to run cargo test in the project terminal."]);
const isEnglish = (t) => !BOTH.has(t) && /[A-Za-z]{2,}/.test(t.replace(CODE, " ").replace(KEYS, " ").replace(names, " "));
export const english = (html) => [...new Set(phrases(html).filter(isEnglish))];

// ---------- sample data: everything a person or an agent wrote is Thai ----------
const now = Date.now(), min = 60_000, hour = 60 * min;
const session = (id, name, provider, extra = {}) => ({ id, workspaceId: "w", name, provider, mode: "managed", status: "ready", runId: "", taskId: "t1", locator: "", updatedAt: now - 5 * min, model: "", effort: "", ...extra });
const data = () => ({
  appVersion: "", settings: {},
  workspaces: [
    { id: "w", name: "ร้านกาแฟ", path: "/งาน/ร้านกาแฟ" }, { id: "v", name: "คลังสินค้า", path: "/งาน/คลัง" },
    { id: "f", name: "ยังไม่มีที่เก็บ", folderless: 1 }, { id: "gone", name: "ย้ายไปแล้ว", path: "/หาย", missing: 1 }, { id: "sample", name: "ตัวอย่าง", sample: 1 },
  ],
  sessions: [
    session("a", "มะลิ", "Codex", { status: "waiting", runId: "1" }), session("b", "กุหลาบ", "Claude", { status: "working", runId: "2", worktree: "/งาน/กล่อง", branch: "ดอกไม้" }),
    session("c", "บัว", "Grok", { mode: "linked", inApp: 1, terminalAttention: "รหัสผ่าน", updatedAt: now - 3 * hour }), session("d", "จำปี", "Agy", { mode: "linked", status: "unknown" }),
    session("e", "พุด", "Pi", { mode: "linked", runner: "native", onCall: 1, status: "offline", updatedAt: now - 50 * hour }), session("g", "แก้ว", "OpenCode", { status: "failed", runId: "3" }),
    session("h", "เข็ม", "Codex", { status: "stopped" }), session("i", "ชบา", "Claude", { status: "review", workspaceId: "v", taskId: "t9" }),
    session("sm", "ตัวอย่างหนึ่ง", "Codex", { mode: "sample", workspaceId: "sample" }),
  ],
  tasks: [
    { id: "t1", workspaceId: "w", title: "หน้าจ่ายเงิน", goal: "จ่ายได้ทุกบัตร", stage: "in_progress", stepTotal: 3, stepDone: 1, nextStep: "ลองบัตรจริง", updatedAt: now, rank: 4 },
    { id: "t2", workspaceId: "w", title: "ใบเสร็จ", goal: "", stage: "review", updatedAt: now - hour, rank: 3 },
    { id: "t3", workspaceId: "w", title: "เมนูใหม่", goal: "", stage: "open", updatedAt: now - 30 * hour, rank: 2 },
    { id: "t4", workspaceId: "w", title: "ป้ายร้าน", goal: "", stage: "done", updatedAt: now - 90 * hour, rank: 1 },
    { id: "t5", workspaceId: "w", title: "งานเก่า", goal: "", stage: "done", archivedAt: now - hour, updatedAt: now - hour },
    { id: "t9", workspaceId: "v", title: "นับของ", goal: "", stage: "open", updatedAt: now },
  ],
  participants: ["a", "b", "c", "d", "e"].map((sessionId) => ({ taskId: "t1", sessionId })).concat({ taskId: "t2", sessionId: "g" }),
  messages: [
    { id: "m1", taskId: "t1", sessionId: "a", author: "มะลิ", kind: "question", body: "ใช้สีไหนดี", createdAt: now - 9 * min, recipientId: "b", unanswered: 1 },
    { id: "m2", taskId: "t1", sessionId: null, author: "You", kind: "note", body: "ลองสีเขียว", createdAt: now - 8 * min },
    { id: "m3", taskId: "t2", sessionId: "g", author: "แก้ว", kind: "result", body: "เสร็จแล้วครับ", createdAt: now - 7 * min },
  ],
  requests: [
    { id: "q1", workspaceId: "w", taskId: "t2", sessionId: "a", runId: "1", label: "ขอส่งขึ้นร้าน", detail: "ส่งของ", status: "pending", createdAt: now - 2 * min },
    { id: "q2", workspaceId: "w", taskId: "t2", sessionId: "a", runId: "1", label: "ขอลบของเก่า", detail: "", status: "sending", createdAt: now - 2 * min },
  ],
  inputs: [
    { id: "i1", workspaceId: "w", taskId: "t1", sessionId: "a", questionId: "m1", target: "you", label: "ใช้สีไหนดี", createdAt: now - 4 * hour },
    { id: "i2", workspaceId: "w", taskId: "t1", sessionId: "b", questionId: "m9", target: "ฝ่ายบัญชี", label: "งบเท่าไร", createdAt: now - 60 * hour },
  ],
  ideas: [{ id: "d1", title: "ขายออนไลน์", createdAt: now - hour }],
  steps: [{ id: "s1", taskId: "t1", text: "ลองบัตรจริง", done: 0 }], files: [], prompts: [], spaceChannels: [],
  terminalTasks: ["session:c"], boardWorkspace: "w",
  boardExchanges: [{ taskId: "t1", questionId: "m1", sessionId: "a", author: "มะลิ", question: "ใช้สีไหนดี", unanswered: 1, recipientId: "b" }],
});
const usage = (h, sessionId, extra = {}) => ({ at: now - h * hour, sessionId, provider: "Codex", model: "โมเดลหนึ่ง", input: 900, cachedInput: 200, output: 300, reasoningOutput: 40, costUsd: 0.4, ...extra });
const insights = {
  workspaceId: "w", usage: [usage(1, "a"), usage(3, "a", { costUsd: null }), usage(2, "b", { provider: "Claude", model: "โมเดลสอง" })],
  accounts: [
    { sessionId: "a", label: "บัญชีร้าน", provider: "Codex", observedAt: now - hour, windows: [
      { label: "Weekly", usedPercent: 95, windowMinutes: 10080, observedAt: now - hour, resetsAt: now + 48 * hour }, { label: "5-hour limit", usedPercent: 40, windowMinutes: 300, resetsAt: now + hour },
      { label: "Weekly limit", usedPercent: null, resetsAt: null }, { label: "Weekly", usedPercent: 5, resetsAt: now - hour }] },
    { sessionId: "b", label: "", provider: "Claude", observedAt: now - hour, windows: [] }],
};
// What Rust reads from this computer: its own words arrive in English and the page has to say them in Thai.
const localInsights = {
  scannedAt: now, accounts: [], usage: [usage(1, "local:codex"), usage(2, "local:claude", { provider: "Claude" })],
  tools: ["Codex", "Claude"].map((provider) => ({ provider, installed: true, recentReports: 1, recentTokens: 900, recentCostUsd: 1 })),
  sessions: ["Codex", "Claude"].map((provider) => ({ id: "local:" + provider.toLowerCase(), provider, name: provider + " · this Mac", mode: "local", installed: true, recentReports: 1, recentTokens: 900, recentCostUsd: 1, lastActiveAt: now - hour })),
};
const liveQuotas = { fetchedAt: now, accounts: [
  { id: "x", provider: "Codex", label: "บัญชีร้าน", status: "ok", fetchedAt: now, groups: [{ title: "Usage", rows: [{ label: "5-hour window", remainingPercent: 8, resetAtMs: now + hour }, { label: "Weekly", remainingPercent: 60, resetAtMs: now + 48 * hour }] }] },
  { id: "y", provider: "Agy", label: "บัญชีสอง", status: "info", info: "Check Antigravity quota with /usage inside agy.", fetchedAt: now, groups: [] }] };
const base = (language, extra = {}) => ({
  loaded: true, settings: { language, userName: "You", themeMode: "dark", uiDensity: "default", quotaLowThreshold: 20 }, view: "board", workspaceId: "w", taskId: "", sessionId: "", data: data(), insights,
  insightNow: now, drafts: new Map(), replyTargets: new Map(), thread: [], logs: [], files: [], steps: [], skills: [], spacesList: [], spaceSync: {}, worktreeStatus: {}, modelCatalog: {}, updates: {},
  roomRelays: [], relayProfiles: [], expanded: new Set(), openCases: new Set(), dismissed: new Set(), ...extra,
});

const spaceDetail = () => ({
  space: { id: "sp", name: "ร้าน", icon: "", color: "jade", description: "ของร้าน", wsFolderName: "งานร้าน", settings: { doneIssue: "ask" }, pinnedBrief: "เริ่มที่นี่" },
  channels: [{ id: "c1", name: "ทั่วไป", kind: "chat" }, { id: "c2", name: "บอร์ด", kind: "board" }, { id: "c3", name: "ปัญหา", kind: "issues" }, { id: "c4", name: "ไฟล์", kind: "resources" }, { id: "c5", name: "เก่า", kind: "chat", archived: true }],
  local: { spaceId: "sp", workspaceId: "w", localWsPath: "/งาน/ร้าน" }, localChannels: [{ channelId: "c1", kind: "chat", localTaskId: "t1" }],
  devices: [{ deviceId: "x1", deviceName: "เครื่องบ้าน", platform: "darwin", online: true, isThisDevice: true, agents: [{ id: "a", name: "มะลิ", provider: "Codex", status: "working", lastActiveAt: now - hour }] },
    { deviceId: "x2", deviceName: "เครื่องร้าน", platform: "win32", online: false, lastSeen: now - 5 * hour, agents: [{ id: "z", name: "ส้ม", provider: "Claude", status: "idle" }] }],
  issues: ["open", "investigating", "in_progress", "fixed", "closed"].map((status, i) => ({ id: "x" + i, number: i + 1, title: "จ่ายไม่ได้", body: "ลองแล้ว", status, priority: ["urgent", "high", "medium", "low", "medium"][i], author: i ? "ส้ม" : "You", assignee: i ? "มะลิ" : "", createdAt: now - hour, updatedAt: now })),
  cards: ["open", "in_progress", "review", "done"].map((stage, i) => ({ id: "k" + i, title: "จัดร้าน", notes: "ก", stage, assignee: i ? "มะลิ" : "", author: "You", createdAt: now - hour, updatedAt: now })),
  files: [{ relPath: "docs/เริ่ม.md", content: "สวัสดี", updatedAt: now, updatedBy: "ส้ม" }, { relPath: "rules/กฎ.md", content: "กฎ", updatedAt: now }], secretKeys: ["กุญแจ"], spaceEdit: 1, spaceDelete: 1, channelManage: 1, setupEdit: 1, issueWork: 1,
});
const inSpace = (extra = {}) => ({ view: "space", activeSpaceId: "sp", spacesList: [{ id: "sp", name: "ร้าน" }, { id: "sq", name: "คลัง" }], spaceDetail: spaceDetail(), secrets: { sp: { keys: [{ keyName: "กุญแจ", updatedAt: now - hour }] } }, ...extra });

// ---------- the pages ----------
const [views, homeUi, portfolio, needs, insightsUi, dialogs, palette, settings, shell, sidebar, terminal, examplesUi, reader, folders, switcher, taskMenu, placeMenu, boardUi, spaces, membersUi] =
  await Promise.all(["views", "home", "portfolio", "needs", "insights", "dialogs", "search-palette", "settings", "shell", "sidebar", "terminal-view", "examples", "reader", "project-folders", "project-switcher", "task-menu", "place-menu", "board", "spaces", "members"].map(load));
globalThis.window ||= globalThis;
const railHtml = (s) => { const r = views.rail(s); return [r.nav, r.cards, r.peers, r.crumbs, r.presence].join("\n"); };
const page = (render, ...extras) => ({ render, extras: extras.length ? extras : [{}] });
const PAGES = {
  "Home": page(homeUi.home, { view: "overview" }, { view: "overview", workspaceId: "v" }, { view: "overview", workspaceId: "f" }, { view: "overview", workspaceId: "sample" }),
  "Sidebar and title bar": page((s) => railHtml(s) + folders.projectsSection(s, folders.emptyModel()) + shell.needsChip(s) + sidebar.sidebarFooter(s) + insightsUi.quotaStrip(s) + insightsUi.quotasPopover(s) + settings.renderRailProfile(s),
    ...["projects", "overview", "inbox", "board", "sessions", "terminal", "settings", "examples", "quotas", "costs", "tokens"].map((view) => ({ view })), { view: "desk", taskId: "t1" }, { view: "projects", workspaceId: "" }, { workspaceId: "f" }, { workspaceId: "sample" }),
  "Needs you": page(views.inbox, { view: "inbox" }, { view: "inbox", needsTab: "others" }, { view: "inbox", inboxGlobal: true }, { view: "inbox", workspaceId: "v" },
    ...["approval:q1", "approval:q2", "question:i1", "input:i1", "input:i2", "terminal:c", "terminal:terminal:c"].map((needsKey) => ({ view: "inbox", needsKey, needsSel: needsKey }))),
  "Sessions": page(views.sessionsPage, { view: "sessions" }, ...["a", "b", "c", "d", "e", "g", "h"].flatMap((sessionId) => [{ view: "sessions", sessionId }, { view: "sessions", sessionId, sessionTab: "transcript" }, { view: "sessions", sessionId, sessionTab: "board" }, { view: "sessions", sessionId, sessionTab: "worktree" }]),
    { view: "sessions", workspaceId: "f" }, { view: "sessions", sessionId: "sm", workspaceId: "sample" },
    { view: "sessions", sessionId: "b", worktreeStatus: { b: { dirtyCount: 2, ahead: 1, branch: "ดอกไม้", baseBranch: "หลัก", mergeBlocker: "The worktree has uncommitted changes. Commit or discard them first." } } },
    { view: "sessions", sessionId: "b", worktreeStatus: { b: { exists: true, dirtyCount: 3, ahead: 2, branch: "ดอกไม้", baseBranch: "หลัก", mergeBlocker: "Commit the 3 changed files first." } } }),
  "Insights: quotas": page(insightsUi.insightsPage, { view: "quotas" }, { view: "quotas", insights: { workspaceId: "w", accounts: [], usage: [] } }, { view: "quotas", insights: null, localInsights, liveQuotas }),
  "Insights: costs": page(insightsUi.insightsPage, { view: "costs" }, { view: "costs", insights: { workspaceId: "w", accounts: [], usage: [] } }, { view: "costs", insights: null, localInsights, liveQuotas }),
  "Insights: tokens": page(insightsUi.insightsPage, { view: "tokens" }, { view: "tokens", insights: { workspaceId: "w", accounts: [], usage: [] } }, { view: "tokens", insights: null, localInsights, liveQuotas }),
  "Local board": page(views.board, {}, { boardLayout: "list" }, { boardFilter: "needs" }, { boardFilter: "check" }, { boardFilter: "questions" }, { boardFilter: "working" }, { boardFilter: "archived" }, { workspaceId: "f" }, { workspaceId: "f", boardLayout: "list" }),
  "Projects": page(portfolio.projects, { view: "projects", workspaceId: "" }, { view: "projects", portfolioFilter: "needs" }, { view: "projects", portfolioFilter: "working" }, { view: "projects", workspaceId: "", none: true }),
  "Task conversation": page((s) => { const t = s.data.tasks[0]; s.thread = s.data.messages.filter((m) => m.taskId === "t1"); s.threadFor = "t1"; return views.drawer(s, t) + views.threadChunks(s, t).map((x) => x.html).join(""); },
    { view: "desk", taskId: "t1" }, ...["card", "details", "people", "files", "steps"].map((deskTab) => ({ view: "desk", taskId: "t1", deskTab }))),
  "Terminal": page(terminal.terminalPage, { view: "terminal" }, { view: "terminal", workspaceId: "f" }, { view: "terminal", workspaceId: "sample" }, { view: "terminal", workspaceId: "" }),
  "Examples": page(examplesUi.examples, { view: "examples" }, ...examplesUi.exampleIds.map((exampleId) => ({ view: "examples", exampleId }))),
  "Settings": page(settings.settingsPage, ...settings.SETTINGS_PAGES.map((p) => ({ view: "settings", settingsPage: p.id }))),
  "Errors and empty start": page((s) => views.startupError("") + boardUi.boardError("งาน") + boardUi.boardSkeleton("งาน", s.settings.language === "th")),
  "Command palette": page((s) => { const d = { ...palette.paletteDialog(s.scope || "all"), q: s.q || "", results: s.results || [], resultsFor: (s.q || "") + "\u0000" + (s.scope || "all"), sel: 0 }; s.dialog = d;
    return palette.paletteShell(s) + palette.scopesHtml(s, d) + palette.resultsHtml(s, d, palette.paletteItems(s, d, () => true), ["บัตร"]); },
    {}, { scope: "commands" }, { scope: "messages" }, { scope: "files" }, { q: "ไม่มีคำนี้" }, { q: "บัตร", activeSpaceId: "sp", view: "space", results: [
      { kind: "task", id: "t1", title: "บัตร", projectName: "ร้านกาแฟ" }, { kind: "message", id: "m2", taskId: "t1", title: "บัตร", author: "You", projectName: "ร้านกาแฟ", createdAt: now },
      ...["open", "investigating", "in_progress", "fixed", "closed"].map((status, i) => ({ kind: "issue", id: "x" + i, title: "บัตร", spaceName: "ร้าน", meta: { status } })),
      ...["open", "in_progress", "review", "done"].map((stage, i) => ({ kind: "card", id: "k" + i, title: "บัตร", spaceName: "ร้าน", meta: { stage } })), { kind: "project", id: "w", title: "บัตร" }] }),
  "Project switcher and menus": page((s) => { const d = switcher.switcherState(), m = folders.emptyModel(), th = s.settings.language === "th";
    const items = (list) => list.filter(Boolean).map((x) => `<i title="${x.title || x.hint || ""}">${x.label || ""}</i>`).join("");
    return switcher.switcherShell() + switcher.resultsHtml(s, m, d, switcher.switcherRows(s, m, d)) + items(placeMenu.projectMenuItems(s.data.workspaces[0], { th })) + items(placeMenu.spaceMenuItems({ id: "sp", name: "ร้าน" }, { th, active: true })); }),
  "Full reader": page((s) => reader.readingPanel(s, { kind: "", title: "ข้อความ", context: ["ร้านกาแฟ"], createdAt: now, body: s.body, person: null }),
    { dialog: { type: "read-message", id: "1" }, body: "สวัสดี" }, { dialog: { type: "approval", id: "1" }, body: null, readerExpanded: true }, { dialog: { type: "read-message", id: "1", readError: "อ่านไม่ได้" } }, { dialog: { type: "read-message", id: "1" }, body: "" }),
};
const SPACE = {
  "Spaces: sidebar and pages": page((s) => spaces.renderServerRail(s) + spaces.renderSpaceSidebar(s) + spaces.renderSpaceStage(s) + spaces.renderEmptySpaceSidebar(s) + spaces.renderWelcomeEmptyPage(s),
    ...["chat", "board", "issues", "resources"].map((activeSpaceChannelKind, i) => inSpace({ activeSpaceChannelId: "c" + (i + 1), activeSpaceChannelKind })), inSpace({ activeSpaceChannelId: "c3", activeSpaceChannelKind: "issues", issueSel: "x1", issueOpen: true, issueFilter: "all" }),
    inSpace({ activeSpaceChannelId: "c4", activeSpaceChannelKind: "resources", spaceSelectedFile: "rules/กฎ.md" }), inSpace({ activeSpaceChannelId: "c2", activeSpaceChannelKind: "board", boardLayout: "list" }),
    inSpace({ spaceSection: "tools" }), inSpace({ spaceSection: "settings" }), inSpace({ spaceDetail: null, spaceDetailError: "ต่อไม่ได้" }), inSpace({ view: "inbox", needsSpace: "sp" })),
  "Spaces: members": page((s) => [null, { source: "relay", fetchedAt: now, devices: s.spaceDetail.devices.map((d) => ({ ...d, workspace: { onboarded: true, path: "/งาน/ร้าน" }, agents: d.agents.map((a) => ({ ...a, inChannel: a.id === "a", lastSeen: now })) })) }]
    .map((members) => membersUi.membersDrawer({ data: members, error: members ? "" : "ต่อไม่ได้", loading: false, okAt: now }, { spaceId: "sp", channelId: "c1", channelName: "ทั่วไป", canManage: true }, now, { th: s.settings.language === "th" })).join(""), inSpace()),
  "Spaces: dialogs": page((s) => dialogs.dialogContent(s), ...[{ type: "space-create" }, { type: "space-create", loading: true }, { type: "space-add-channel", spaceId: "sp" }, { type: "space-issue-new", spaceId: "sp" }, { type: "space-card", spaceId: "sp", cardId: "k1", id: "k1" },
    { type: "space-ch-manage", spaceId: "sp" }, { type: "space-ch-files", spaceId: "sp", channelId: "c1", loaded: true, files: [], usage: { used: 0, limit: 0, count: 0 } }, { type: "space-ch-delete", spaceId: "sp", channelId: "c1" }, { type: "space-ch-rename", spaceId: "sp", channelId: "c1" }, { type: "space-msg-move", spaceId: "sp", channelId: "c1", messageId: "m2" }, { type: "space-msg-edit", spaceId: "sp", channelId: "c1", messageId: "m2", body: "ก" }, { type: "space-msg-delete", spaceId: "sp", channelId: "c1", messageId: "m2" },
    { type: "space-member-remove", name: "ส้ม", device: "เครื่องร้าน", channelName: "ทั่วไป", lastSeen: now - hour }, { type: "space-admin-reveal", spaceId: "sp", keyName: "กุญแจ" }, { type: "space-admin-secret-delete", spaceId: "sp", keyName: "กุญแจ" }, { type: "space-admin-leave", spaceId: "sp" }, { type: "space-admin-gone", spaceId: "sp", spaceName: "ร้าน" }, { type: "space-admin-delete", spaceId: "sp" }, { type: "space-admin-agent", spaceId: "sp", agentId: "z", id: "z" },
    ...[1, 2, 3, 4, 5].map((step) => ({ type: "space-onboard", spaceId: "sp", step, detail: spaceDetail() }))].map((dialog) => inSpace({ dialog }))),
};
Object.assign(PAGES, SPACE);
const DIALOGS = {
  "Dialogs: tasks and questions": [{ type: "new-task", stage: "open" }, { type: "task-delete", id: "t1", title: "หน้าจ่ายเงิน" }, { type: "input", id: "i1", questionId: "m1" }, { type: "input", id: "i2", questionId: "m9" }, { type: "input", id: "no" }, { type: "investigate", id: "t1" },
    { type: "approval", id: "q1", runId: "1" }, { type: "approval", id: "q2", runId: "1" }, { type: "approval", id: "no" }, { type: "handoff", id: "t1" }, { type: "handoff", id: "t4" }, { type: "aw-ask", id: "t1", tab: "new" }, { type: "aw-ask", id: "t3", tab: "existing" }, { type: "context", context: "ก" }, { type: "connection", context: "ก", hint: "ข" }],
  "Dialogs: sessions": [{ type: "new-session" }, { type: "new-session", mode: "managed", provider: "Codex" }, { type: "new-session", mode: "native", provider: "Claude" }, { type: "new-session", mode: "linked", provider: "Grok" }, { type: "choose-session" }, { type: "members", id: "t1" }, { type: "members", id: "t4" },
    { type: "rename-session", id: "a", name: "มะลิ", provider: "Codex", mode: "managed" }, { type: "delete-session", id: "a", name: "มะลิ", provider: "Codex", mode: "managed", status: "working" }, { type: "delete-session", id: "b", name: "กุหลาบ", mode: "managed", status: "stopped" }, { type: "delete-session", id: "c", name: "บัว", mode: "linked", status: "ready" }, { type: "stop", id: "b" }, { type: "ap-profile", sessionId: "a" }, { type: "al-new" }, { type: "al-apply" },
    { type: "worktree-commit", id: "b", name: "กุหลาบ", branch: "ดอกไม้", dirtyCount: 2, dirtyFiles: ["ก"] }, { type: "worktree-merge", id: "b", name: "กุหลาบ", branch: "ดอกไม้", baseBranch: "หลัก", ahead: 2, stat: "", changedFiles: ["ก"] },
    { type: "worktree-remove", id: "b", name: "กุหลาบ", branch: "ดอกไม้", baseBranch: "หลัก", ahead: 1, dirtyCount: 1 }, { type: "worktree-remove", id: "b", name: "กุหลาบ", branch: "ดอกไม้", baseBranch: "หลัก", ahead: 0, dirtyCount: 0 }],
  "Dialogs: projects": [{ type: "project" }, { type: "attach-project", id: "f" }, { type: "attach-project", id: "gone" }, { type: "capture-idea" }, { type: "assign-idea", id: "d1" }, { type: "assign-idea", id: "no" }, { type: "project-target" }, { type: "quick-start" }, { type: "workspaces" }, { type: "workspace" },
    { type: "pa-rename", id: "w" }, { type: "pa-remove", id: "w" }, { type: "pa-remove", id: "f" }, { type: "pa-rename", id: "no" }, { type: "sg-rename", id: "no" }],
};
for (const [name, list] of Object.entries(DIALOGS)) PAGES[name] = page(dialogs.dialogContent, ...list.map((dialog) => ({ dialog })));

function render(name, language) {
  const { render, extras } = PAGES[name];
  return extras.map((extra) => {
    const s = base(language, structuredClone(extra));
    if (extra.none) Object.assign(s.data, { workspaces: [], sessions: [], tasks: [], ideas: [], requests: [], inputs: [] });
    setChatLang(s);
    try { return render(s); } catch (err) { if (COUNT) { console.error("  could not render " + name + " " + JSON.stringify(extra) + ": " + err.message); return ""; } err.message = `${name} ${JSON.stringify(extra)}: ${err.message}`; throw err; }
  }).join("\n");
}

const left = {};
let total = 0;
for (const name of Object.keys(PAGES)) {
  const found = english(render(name, "th"));
  total += found.length;
  if (COUNT) console.log(String(found.length).padStart(4) + "  " + name + (process.env.LIST ? "\n        " + found.join("\n        ") : ""));
  if (found.length) left[name] = found;
  // The same page in English is full of English, so an empty Thai list is a real result.
  assert.ok(COUNT || english(render(name, "en")).length > 3, name + ": the English page rendered nothing to compare");
}

// The words in index.html carry their Thai beside them (shell.js staticWords).
const body = read("index.html").replace(/[\s\S]*<body>/, "").replace(/<option[\s\S]*?<\/option>/g, "").replace(/<!--[\s\S]*?-->/g, "");
const shellLeft = [...body.matchAll(/<(\w+)([^>]*)>([^<]*)/g)]
  .filter(([, , attrs, text]) => !attrs.includes("data-th=") && !/search-trigger/.test(attrs) && isEnglish([/aria-label="([^"]*)"/.exec(attrs)?.[1], text].join(" ")) && !/^\s*Search Century/.test(text) && !/^Ctrl/.test(text))
  .map(([tag]) => tag.trim());
if (shellLeft.length) left["index.html"] = shellLeft;

// Notices, errors and dialog titles live in event code no page shows: their English must sit in a
// translate call (tr, T, t ...), with the Thai beside it.
const files = readdirSync(new URL("../ui/", import.meta.url)).filter((f) => f.endsWith(".js"));
const SAY = /(?:\b(?:announce|showError|toast|Error)\(|\b(?:hint|kind|readError|fullBody|menuLoading):|\bfullBody =)([^;\n]{0,160}?\n?[^;\n]{0,160}?)(["'`](?!Alt \+)(?:\$\{[^}]*\} ?)?[A-Z][\w'’-]+[ .…][^"'`\n]*)/g;
const toasts = files.flatMap((f) => { const src = read(f); return [...src.matchAll(SAY)]
  .filter(([all, before]) => !/\b(?:tr|T|T2|t|L|tt|say|T\(s,)\s*\(|[ก-๙]|\/\/|[)}]\s*\n/.test(before) && !/[ก-๙]/.test(all))
  .map((m) => f + ":" + src.slice(0, m.index).split("\n").length + " " + m[2]); });
if (toasts.length) left["notices and errors"] = toasts;

// A word asked from the dictionary has its Thai (a missing one would stay English without a trace).
setChatLang({ settings: { language: "th" } });
const missing = files.filter((f) => f !== "chat-th.js" && /import \{[^}]*\bL\b[^}]*\} from "\.\/chat-th\.js"/.test(read(f)))
  .flatMap((f) => [...read(f).matchAll(/(?<![\w.])L\("((?:[^"\\]|\\.)+)"\)/g)].map((m) => JSON.parse(`"${m[1]}"`)).filter((en) => L(en) === en && isEnglish(en)).map((en) => f + ": " + en));
if (missing.length) left["chat-th.js dictionary"] = [...new Set(missing)];

if (COUNT) {
  console.log(String(shellLeft.length).padStart(4) + "  index.html\n" + String(toasts.length).padStart(4) + "  Notices and errors in event code\n" + String(new Set(missing).size).padStart(4) + "  Dictionary words without Thai");
  console.log(String(total + shellLeft.length + toasts.length + new Set(missing).size).padStart(4) + "  total");
} else {
  assert.deepEqual(left, {}, "English left in Thai mode. Write the Thai beside the English, e.g. T(\"Board\", \"บอร์ด\")");
  // What people wrote stays as they wrote it, even when it is a word Century also uses.
  const s = base("th", { view: "board" });
  s.data.tasks[0].title = "Board"; s.data.sessions[0].name = "Sessions";
  setChatLang(s);
  assert.match(views.board(s), />Board</);
  assert.match(railHtml(s), />Sessions</);
  console.log(`PASS Thai screens: ${Object.keys(PAGES).length} pages and dialog groups, the window shell, notices and the dictionary show no leftover English.`);
}

#!/usr/bin/env node
// Navigation audit: every clickable in every view lands where it says it goes.
//
// Renders ui/ in headless Chrome with the visual fixtures (tests/visual/fixtures.mjs, no backend),
// opens each start state, lists every clickable in its regions (rail icons, both sidebars, header,
// breadcrumbs, page, conversation, members drawer, ⌘K results, menus), then for each one loads the
// start state fresh, clicks it, and checks the destination in DESTINATIONS below: body[data-screen],
// the selected sidebar row, the breadcrumb and the page heading (or the dialog / drawer / menu it
// opens, or "stays" for in-place controls). A clickable without an entry fails, so a new button
// must say where it goes. Also checks notification targets and right-click menus.
//
//   CHROME_PATH=... node tests/nav-map.mjs            # full audit
//   CHROME_PATH=... node tests/nav-map.mjs --list     # print the clickables per start state
//   CHROME_PATH=... node tests/nav-map.mjs --only space-board
//
// Exit 0 when every check passes (prints "nav-map: N clickables checked"); 1 otherwise.
import { createServer } from "node:http";
import { readFileSync, existsSync, statSync } from "node:fs";
import { resolve, extname, sep, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { launch } from "./visual/cdp.mjs";
import { initScript } from "./visual/fixtures.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const UI = resolve(HERE, "../ui");
const args = process.argv.slice(2);
const LIST = args.includes("--list");
const ONLY = args.includes("--only") ? args[args.indexOf("--only") + 1] : "";
const JOBS = Number(args.includes("--jobs") ? args[args.indexOf("--jobs") + 1] : 6);
const PER_KIND = 2; // identical controls (same act/view/kind in one region) checked per start state

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".woff": "font/woff", ".ttf": "font/ttf", ".png": "image/png" };

// ------------------------------------------------------------------ start states

const local = (view, extra = {}) => ({ kind: "local", rich: true, view: { view, workspaceId: "ws1", ...extra } });
const space = (channel, extra = {}) => ({ kind: "space", rich: true, chanMode: "on", view: { view: "space", activeSpaceId: "sp1", activeSpaceChannelId: channel, ...extra } });
const wait = (sel) => ({ wait: sel });
const click = (sel) => ({ click: sel });

/** name, fixture options, steps to reach it, regions whose clickables are audited. */
export const STARTS = [
  { name: "local-home", opts: local("overview"), regions: ["#server-rail", "#local-rail", "#rail-profile", ".topbar", "#page"] },
  { name: "local-insights", opts: local("overview"), steps: [click('#nav [data-view="quotas"]'), wait("#page .ix-page-tabs")], regions: ["#page .ix-page-tabs"] },
  { name: "taskboard", opts: { ...local("overview"), detailMode: "activity" }, steps: [click('#nav [data-view="board"]'), wait('#page .ab-card[data-id="card-export-0001"]')], regions: ["#page"] },
  { name: "local-board", opts: local("overview"), steps: [click('#nav [data-view="board"]'), wait("#page .bd[data-kind=local] .bd-card")], regions: ["#page"] },
  { name: "local-sessions", opts: local("overview"), steps: [click('#nav [data-view="sessions"]'), wait('body[data-screen="sessions"] #page [data-act]')], regions: ["#page"] },
  { name: "local-night", opts: { ...local("overview"), rich: "night-after" }, steps: [click('#nav [data-view="night"]'), wait("#page .nt-rules")], regions: ["#page"] },
  { name: "local-memory", opts: { ...local("overview"), rich: "memory" }, steps: [click('#nav [data-view="memory"]'), wait("#page .mm-row[data-note=n4]")], regions: ["#page"] },
  { name: "settings-remote", opts: local("overview"), steps: [click('#rail-profile [data-view="settings"]'), wait("#page .set"), click('.set-nav-item[data-id="relay"]'), wait("#page .rc-group")], regions: ["#page .rc-group"] },
  { name: "projects", opts: local("overview"), steps: [click('#nav [data-view="projects"], .rail [data-act="nav"][data-view="projects"]'), wait("#page .portfolio-project")], regions: ["#local-rail", "#page"] },
  { name: "needs-every-place", opts: local("overview"), steps: [click('#needs-chip [data-act="needs-you"]'), wait('body[data-screen="inbox"]')], regions: ["#page"] },
  { name: "local-card", opts: local("overview"), steps: [click('.rail [data-act="task"][data-id="t2"]'), wait("#sheet[open] .conv-head")], regions: ["#sheet .conv-head", "#sheet .conv-roster", "#thread"] },
  { name: "space-board", opts: space("c-board"), steps: [wait("#space-rail .sb-row")], regions: ["#server-rail", "#space-rail", ".topbar"] },
  { name: "space-board-page", opts: space("c-board"), steps: [wait("#page .bd")], regions: ["#page"] },
  { name: "space-card-page", opts: { ...space("c-board"), detailMode: "activity" }, steps: [click('#page .bd-card[data-id="card-export-0001"] .board-card-core'), wait("#page .cp .cp-events")], regions: ["#page"] },
  { name: "space-card-chip", opts: { ...space("c-general"), detailMode: "activity" }, steps: [wait("#thread .cp-chip")], regions: ["#thread .cp-chip"] },
  { name: "space-issues", opts: space("c-issues"), steps: [wait("#page .sx-irow")], regions: ["#page"] },
  { name: "space-resources", opts: space("c-res"), steps: [wait("#page .sx-file")], regions: ["#page"] },
  { name: "file-history", opts: { ...space("c-res"), resMode: "history" }, steps: [click('#page [data-act="select-space-file"][data-id="rules/AGENTS.md"]'), wait('#page .sx-file.is-active[data-id="rules/AGENTS.md"]'), click('#page [data-act="fh-open"]'), wait("#page .fh-diff .sx-diff")], regions: ["#page"] },
  { name: "space-tools", opts: space("c-board"), steps: [click('#space-rail [data-act="space-tools"]'), wait("#page .sa-key[data-key]")], regions: ["#space-rail", "#page"] },
  { name: "space-tools-then-place", opts: space("c-res"), steps: [click('#space-rail [data-act="space-tools"]'), wait("#page .sx-tools"), click('.server-pill[data-id="sp1"]'), wait("#space-rail .sb-row")], regions: ["#space-rail"] },
  { name: "space-settings", opts: space("c-board"), steps: [click('#space-rail .sb-head-actions [data-act="space-settings"]'), wait("#page .sx-settings")], regions: ["#page"] },
  { name: "space-colab", opts: { ...space("c-board"), colab: "on" }, steps: [click('#space-rail .sb-head-actions [data-act="space-settings"]'), wait("#page #sa-colab .cb-row")], regions: ["#page #sa-colab"] },
  { name: "computer-screen", opts: { ...space("c-general"), colab: "screen" }, steps: [click('#space-rail .sb-head-actions [data-act="space-settings"]'), wait('#sa-colab [data-act="cs-open"]'), click('#sa-colab [data-act="cs-open"]'), wait("#sheet .cs-view img:not([hidden])")], regions: ["#sheet .cs"] },
  { name: "computer-files", opts: { ...space("c-general"), colab: "screen" }, steps: [click('#space-rail .sb-head-actions [data-act="space-settings"]'), wait('#sa-colab [data-act="cs-open"]'), click('#sa-colab [data-act="cs-open"]'), wait("#sheet .cs-view img:not([hidden])"), click('#sheet [data-act="cs-files"]'), wait("#modal .cs-list")], regions: ["#modal"] },
  { name: "space-computer", opts: { ...space("c-general"), colab: "screen" }, steps: [click('#space-rail .sb-head-actions [data-act="space-settings"]'), wait('#sa-colab [data-act="cs-open"]')], regions: ["#page #sa-colab"] },
  { name: "space-setup", opts: { ...space("c-board"), setup: true }, steps: [click('#space-rail .sb-head-actions [data-act="space-settings"]'), wait("#page #sa-setup")], regions: ["#page .sa-setup"] },
  { name: "space-repos", opts: { ...space("c-board"), setup: true, repos: true }, steps: [click('#space-rail .sb-head-actions [data-act="space-settings"]'), wait("#page #se-h-repos")], regions: ["#page .sa-setup", "#page #sa-device"] },
  { name: "space-needs", opts: space("c-board"), steps: [click('#space-rail [data-act="space-needs"]'), wait('body[data-screen="inbox"]')], regions: ["#space-rail", "#page"] },
  { name: "space-general", opts: space("c-general"), steps: [wait("#sheet[open] .conv-head")], regions: ["#sheet .conv-head", "#sheet .conv-roster", "#thread"] },
  { name: "space-menu", opts: space("c-board"), steps: [click("#space-rail .sb-menu > summary"), wait("#space-rail .sb-menu[open]")], regions: ["#space-rail .sb-menu-list"] },
  { name: "members-drawer", opts: space("c-general"), steps: [wait("#sheet[open] .conv-head"), click('#sheet [data-act="members-toggle"]'), wait('#drawer-slot .mb[data-state="ready"]')], regions: ["#drawer-slot"] },
  // Blind user 1: Add / Share in a Space channel's participants dialog.
  { name: "space-participants", opts: space("c-general"), steps: [wait("#sheet[open] .conv-head"), click('#sheet [data-act="manage-members"]'), wait('#modal[open] [data-dialog="members"]')], regions: ['#modal [data-dialog="members"] .member-choices'] },
  // Blind user 2: Move to channel… on the own post m1 in #general.
  { name: "space-move-dialog", opts: space("c-general"), steps: [wait('#thread [data-act="chan-msg-move"][data-id="m1"]'), click('#thread [data-act="chan-msg-move"][data-id="m1"]'), wait('#modal[open] [data-dialog="space-msg-move"]')], regions: ['#modal [data-dialog="space-msg-move"]'] },
  // All seven results: the first few show before the rest arrive and move them.
  { name: "palette-results", opts: space("c-board"), steps: [click(".topbar .search-trigger"), wait("#modal[open] #search-box"), { type: "caption" }, wait('#results .pal-row[data-idx="6"]')], regions: ["#results"] },
  // Agent profiles: the session card and the profile dialog (role, persona, Tools & MCP).
  { name: "context-needs", opts: { ...local("overview"), context: true }, steps: [click('#needs-chip [data-act="needs-you"]'), wait('#page .ny-item[data-kind="context"]'), click('#page .ny-item[data-kind="context"]'), wait('#page .ny-detail[data-request-kind="context"]')], regions: ["#page .ny-detail"] },
  { name: "agent-profile", opts: { ...local("overview"), profiles: true }, steps: [click('#nav [data-view="sessions"]'), wait("#page .ap-card"), click('#page .ap-card [data-act="ap-open"]'), wait('#modal[open] [data-dialog="ap-profile"] form')], regions: ['#modal [data-dialog="ap-profile"]'] },
  // Editable Space setup (setup-edit.js): every control of the four wizard steps, and the
  // template picker of Create a Space.
  ...[1, 2, 3, 4].map((n) => ({ name: `setup-step-${n}`, opts: { ...space("c-general"), setup: true },
    steps: [click('[data-act="open-space-onboard"]'), wait('#modal[open] [data-dialog="space-onboard"] .so-stepper'), ...(n > 1 ? [click(`#modal [data-act="so-step"][data-id="${n}"]`), wait(`#modal .so-step-pill.is-active[data-id="${n}"]`)] : [])],
    regions: ['#modal [data-dialog="space-onboard"] .sw-main'] })),
  { name: "space-create-template", opts: { ...space("c-general"), setup: true }, steps: [click('#server-rail [data-act="open-space-create"]'), wait('#modal[open] [data-act="se-tpl-pick"]')], regions: ["#modal .se-tplbox"] },
  { name: "computer-request", opts: { ...space("c-general"), colab: "ask" }, steps: [wait('#thread .rq[data-request="p30"] [data-act="prompt-answer"]')], regions: ['#thread .rq[data-request="p30"]'] },
  // Agent requests: the request card's option buttons in #general (requests.js).
  { name: "request-card", opts: { ...space("c-general"), prompts: true }, steps: [wait('#thread .rq[data-request="p1"] [data-act="prompt-answer"]')], regions: ['#thread .rq'] },
  // A command an agent asks you to run (run-request.js): the card, Needs you, its terminal, Heli.
  { name: "run-card", opts: { ...space("c-general"), runs: "ask" }, steps: [wait('#thread .rr-card [data-act="run-start"]')], regions: ['#thread .rr-card'] },
  { name: "run-card-running", opts: { ...space("c-general"), runs: "running" }, steps: [wait('#thread .rr-card [data-act="run-open"]')], regions: ['#thread .rr-card'] },
  ...["ask", "heli", "running", "finished"].map((m) => ({ name: "run-needs-" + m, opts: { ...local("overview"), runs: m }, steps: [click('#needs-chip [data-act="needs-you"]'), wait('#page .ny-item[data-kind="prompt"]'), click('#page .ny-item[data-kind="prompt"]'), wait('#page .ny-detail [data-act^="run-"]')], regions: ["#page .ny-detail"] })),
  // Agents ask (century-board ask): the question card's rows, Use recommended and Submit; the
  // quick-reply chips under a plain-text option list; files an agent's post names by path.
  { name: "ask-card", opts: { ...space("c-general"), prompts: true, ask: true }, steps: [wait('#thread .rq[data-request="p5"] form.rq-ask'), click('#thread .rq[data-request="p5"] input[name="q0"][value="Thai"]')], regions: ['#thread .rq[data-request="p5"]'] },
  { name: "ask-chips", opts: { ...space("c-general"), prompts: true, ask: true }, steps: [wait('#thread [data-option-chips][data-message="ak2"]')], regions: ['#thread [data-option-chips]'] },
  // Turn-taking: the "Who should take this?" chip, Owner: Molt ▾ and its menu, a held reply,
  // the channel's Who answers form and the Space's routing assistant.
  { name: "turns-thread", opts: { ...space("c-general"), prompts: true, turns: true }, steps: [wait('#thread .turn-chip [data-act="turn-pick"]')], regions: ['#thread .turn-chip', '#thread .turn-line', '#thread .turn-held'] },
  { name: "turns-owner-menu", opts: { ...space("c-general"), prompts: true, turns: true }, steps: [wait('#thread .turn-owner-menu'), click('#thread [data-message="tk2"] .turn-owner-menu > summary'), wait('#thread .turn-owner-menu[open]')], regions: ['#thread .turn-owner-list'] },
  { name: "turns-settings", opts: { ...space("c-general"), prompts: true, turns: true }, steps: [wait("#sheet[open] .conv-head"), click('#sheet [data-act="chan-settings"]'), wait('#modal[open] form[data-form="space-ch-turns"]')], regions: ['#modal form[data-form="space-ch-turns"]'] },
  { name: "turns-router", opts: { ...space("c-board"), turns: true }, steps: [click('#space-rail .sb-head-actions [data-act="space-settings"]'), wait('#page form[data-form="sa-turn-router"]')], regions: ['#page form[data-form="sa-turn-router"]'] },
  { name: "located-files", opts: { ...space("c-general"), prompts: true, ask: true }, steps: [wait('#thread [data-message="ak3"] .lf .lf-file')], regions: ['#thread .lf'] },
  // Blind user 3 #2: an agent's chip in #general opens its profile in the Space; its buttons.
  { name: "space-agent-dialog", opts: space("c-general"), steps: [wait('#sheet[open] .conv-roster [data-act="session"]'), click('#sheet .conv-roster [data-act="session"]'), wait('#modal[open] [data-dialog="space-admin-agent"]')], regions: ['#modal [data-dialog="space-admin-agent"]'] },
  // Chat attachments (ui/chat-images.js): image grids, file cards, broken image, the composer's
  // tray (a pasted image and a refused file) and the lightbox.
  { name: "chat-images", opts: { ...local("overview"), imgMode: "on" }, steps: [click('.rail [data-act="task"][data-id="t1"]'), wait('#thread [data-message="i5"] .ci-broken'), { eval: 'window.__ciPaste([{ name: "shot.png", type: "image/png" }, { name: "setup.exe", type: "application/x-msdownload" }])' }, wait('.ci-pend[data-state="error"]')], regions: ["#thread .ci-atts", "#sheet .card-composer", "#sheet .ci-side"] },
  { name: "chat-lightbox", opts: { ...local("overview"), imgMode: "on" }, steps: [click('.rail [data-act="task"][data-id="t1"]'), wait('#thread [data-act="ci-view"][data-message="i2"]'), click('#thread [data-act="ci-view"][data-message="i2"]'), wait("#ci-lightbox[open] .ci-lb-img")], regions: ["#ci-lightbox"] },
  { name: "palette-commands", opts: local("overview"), steps: [click(".topbar .search-trigger"), wait("#modal[open] #search-box"), wait("#results .pal-row")], regions: ["#results"] },
];

// ------------------------------------------------------------------ expected destinations
//
// Each clickable is described as { region, act, view, id, data, text, tag, start } and matched
// against DESTINATIONS in order; the first rule whose `when` holds gives the expectation:
//   screen     body[data-screen] after the click
//   current    a selector that must match (the selected sidebar row, a current tab, ...)
//   crumb      text the breadcrumb must contain
//   heading    text the page / conversation heading must contain
//   exists     a selector that must match (a dialog, the drawer, a menu)
//   stays      true: an in-place control; the screen and the breadcrumb must not change
const space1 = "Century Jang";
const chanName = { "c-general": "general", "c-dev": "dev-macos-win", "c-board": "task-board", "c-issues": "issues", "c-res": "share-resources", "c-old": "launch-retro" };
const taskTitle = { t1: "#general", t2: "Fix WebView2 caption overlap", t3: "Design tokens audit" };
const sessionName = { s1: "Jackal", s2: "Molt" };
const viewCrumb = { overview: "Home", night: "Night shift", desk: "Home", projects: "Projects", inbox: "Needs you", board: "Board", sessions: "Sessions", settings: "Settings", examples: "Examples", quotas: "Quotas", costs: "Costs", tokens: "Tokens", bycard: "By card", terminal: "Terminal", memory: "Project memory" };
const channelDest = (id) => {
  const name = chanName[id] || "";
  const notExists = '#space-rail [data-act="space-tools"].current, #page .sx-tools, #page .sx-settings';
  if (id === "c-general") return { screen: "desk", exists: "#sheet[open] .conv-head", heading: "general", crumb: "general", current: `#space-rail .space-ch-btn.is-active[data-id="${id}"]`, notExists };
  return { screen: "space", crumb: name, heading: name, current: `#space-rail .space-ch-btn.is-active[data-id="${id}"]`, notExists };
};
const modal = (sel = "") => ({ exists: `#modal[open]${sel ? " " + sel : ""}` });

/** ⌘K rows: by result kind (data-kind) and title. */
function paletteDest(d) {
  const kind = d.data.kind, text = d.text;
  const local = (title) => ({ screen: "desk", exists: "#sheet[open] .conv-head", heading: title, notExists: "body.in-space" });
  if (kind === "task" || ((kind === "message") && text.startsWith("Fix WebView2"))) return local("Fix WebView2 caption overlap");
  if (kind === "message" && text.startsWith("#general")) return { screen: "desk", exists: "#sheet[open] .conv-head", heading: "general", crumb: "general", current: '#space-rail .space-ch-btn.is-active[data-id="c-general"]' };
  if (kind === "issue") return { ...channelDest("c-issues"), exists: '#page .sx-irow[data-id="i1"]' };
  if (kind === "request" || kind === "needs") return modal();
  const cmd = { "New task": modal(), "New session": modal(), "New project": modal(), "Switch to light theme": { stays: true },
    "Open Terminal": { exists: "#terminal-dock[open], body[data-screen=terminal]" }, "Go to Needs you": { screen: "inbox", heading: "Needs you" },
    "Go to Home": { screen: "overview", crumb: "Home" }, "Go to Board": { screen: "board", crumb: "Board" } };
  for (const [k, v] of Object.entries(cmd)) if (text.startsWith(k)) return v;
  return null;
}

export const DESTINATIONS = [
  // ---- KJ's reports, pinned by place rather than by act, so an old act cannot pass:
  // an "At the table" agent opens that agent (its session here, or its profile), never #general;
  { when: (d) => d.row && /^at the table$/i.test(d.section), expect: () => ({ exists: '#modal[open] [data-dialog="space-admin-agent"], body[data-screen="sessions"]' }) },
  // the Space sidebar's Needs you stays in the Space, scoped to it.
  { when: (d) => d.region === "#space-rail" && d.row && /^Needs you/.test(d.text.replace(/^Needs you in this Space/, "Needs you")) , expect: () => ({ screen: "inbox", crumb: "Needs you", exists: 'body.in-space #page .ny[data-space="sp1"]' }) },
  // ---- places (server rail)
  { when: (d) => d.act === "select-local-studio", expect: () => ({ notExists: "body.in-space", exists: "#local-rail:not([hidden])", current: ".server-pill-local.is-active" }) },
  { when: (d) => d.act === "select-space", expect: (d) => ({ exists: "body.in-space", crumb: d.id === "sp2" ? "H1" : space1, current: `.server-pill.is-active[data-id="${d.id}"]`, notExists: '#space-rail [data-act="space-tools"].current, #space-rail [data-act="space-settings"][aria-current]' }) },
  { when: (d) => d.act === "open-space-create", expect: () => modal('[data-dialog="space-create"]') },
  // ---- Local sidebar and global views
  { when: (d) => d.act === "rail-tasks-more", expect: () => ({ stays: true, exists: '#rail-tasks [data-act="rail-tasks-more"][aria-expanded="true"]' }) },
  { when: (d) => d.act === "remote-toggle", expect: () => ({ stays: true, exists: '.rc-group [data-act="remote-toggle"][aria-checked="true"]' }) },
  { when: (d) => d.act === "pf-hint-dismiss", expect: () => ({ stays: true, notExists: "#local-rail .pf-hint" }) },
  { when: (d) => d.act === "pf-new-folder", expect: () => ({ stays: true, exists: "#local-rail .pf-edit.is-new .pf-input" }) },
  { when: (d) => d.act === "pf-project-menu", expect: () => ({ stays: true, exists: ".ctx-menu [data-act=pf-new-folder]" }) },
  { when: (d) => d.act === "pf-switcher", expect: () => ({ stays: true, exists: ".psw-dialog[open] #psw-box" }) },
  { when: (d) => d.act === "al-save-open", expect: (d) => modal(`form[data-form="al-save"][data-id="${d.id}"]`) },
  { when: (d) => (d.act === "nav" && d.view === "settings") || d.act === "settings-page", expect: () => ({ screen: "settings", crumb: "Settings", notExists: "body.in-space" }) },
  { when: (d) => d.act === "nav" && d.view === "projects", expect: () => ({ screen: "projects", crumb: "All projects", heading: "Projects", notExists: "body.in-space" }) },
  { when: (d) => d.act === "example", expect: () => ({ screen: "examples", crumb: "Examples" }) },
  { when: (d) => d.act === "context-panel", expect: () => ({ exists: "#quota-popover:popover-open .ctx-panel", stays: true }) },
  { when: (d) => d.act === "quota-menu", expect: () => ({ exists: "#quota-popover:popover-open", stays: true }) },
  { when: (d) => d.act === "workspace-terminal", expect: () => ({ exists: "#terminal-dock[open], body[data-screen=terminal]" }) },
  { when: (d) => ["aw-ask", "aw-assign", "task-people", "read-log"].includes(d.act), expect: () => modal() },
  { when: (d) => d.act === "aw-start", expect: () => ({ staysPlace: true, screen: "space" }) },
  { when: (d) => d.act === "nav" && d.view, expect: (d) => ({ screen: d.view === "desk" ? "desk" : d.view, crumb: viewCrumb[d.view] || "", notExists: "body.in-space" }) },
  { when: (d) => d.act === "needs-you", expect: () => ({ screen: "inbox", crumb: "Needs you", notExists: "body.in-space", heading: "Needs you" }) },
  { when: (d) => d.act === "sidebar-terminal", expect: () => ({ exists: "#terminal-dock[open], body[data-screen=terminal]" }) },
  { when: (d) => d.act === "workspace-menu", expect: () => modal() },
  { when: (d) => d.act === "new-session" || d.act === "new-task" || d.act === "new-project" || d.act === "capture-idea" || d.act === "quick-start" || d.act === "choose-session", expect: () => modal() },
  { when: (d) => d.act === "search", expect: () => modal("#search-box") },
  { when: (d) => d.act === "toggle-rail", expect: () => ({ exists: "body.rail-hidden" }) },
  { when: (d) => d.act === "toggle-theme", expect: () => ({ stays: true }) },
  // Blind user 3 #2: inside a Space, an agent (roster chip, @mention, message author, At the
  // table, members) opens its profile dialog and stays in the Space; only "Open session"
  // (data-leave) goes to Local Sessions.
  { when: (d) => d.act === "session" && !d.data.leave && STARTS.find((st) => st.name === d.start)?.opts.kind === "space",
    expect: () => ({ exists: 'body.in-space #modal[open] [data-dialog="space-admin-agent"]', notExists: 'body[data-screen="sessions"]' }) },
  { when: (d) => d.act === "session" || d.act === "search-session", expect: (d) => ({ screen: "sessions", crumb: "Sessions", notExists: "body.in-space", exists: `#page [aria-current="true"][data-id="${d.id}"], #page .is-current[data-id="${d.id}"], #page [data-act="session"][data-id="${d.id}"].current, #page .ss-head, #page h1` }) },
  { when: (d) => (d.act === "task" || d.act === "search-task") && d.id === "t1", expect: () => ({ screen: "desk", exists: "#sheet[open] .conv-head", heading: "general", crumb: "general" }) },
  { when: (d) => d.act === "task" || d.act === "search-task", expect: (d) => ({ screen: "desk", exists: "#sheet[open] .conv-head", heading: taskTitle[d.id] || "", notExists: "body.in-space" }) },
  { when: (d) => d.act === "switch-workspace" || d.act === "project-board" || d.act === "project-sessions", expect: (d) => ({ screen: d.act === "project-board" ? "board" : d.act === "project-sessions" ? "sessions" : "desk", notExists: "body.in-space" }) },
  // ---- Space sidebar
  { when: (d) => d.act === "select-space-channel", expect: (d) => channelDest(d.id) },
  { when: (d) => d.act === "space-tools", expect: () => ({ screen: "space", crumb: "Tools & secrets", heading: "Tools & secrets", current: '#space-rail [data-act="space-tools"].current', notExists: "#space-rail .space-ch-btn.is-active" }) },
  { when: (d) => d.act === "space-settings", expect: () => ({ screen: "space", crumb: "Space settings", heading: "Space settings", notExists: "#space-rail .space-ch-btn.is-active" }) },
  { when: (d) => d.act === "space-needs", expect: () => ({ screen: "inbox", crumb: "Needs you", heading: "Needs you", exists: 'body.in-space #page .ny[data-space="sp1"]', current: '#space-rail [data-act="space-needs"].current' }) },
  { when: (d) => d.act === "space-agent", expect: () => modal('[data-dialog="space-admin-agent"]') },
  // ---- Agent profiles (agent-profile.js)
  { when: (d) => d.act === "fh-open", expect: () => ({ stays: true, exists: "#page .fh-list" }) },
  // The Taskboard of every Space.
  { when: (d) => ["ab-who", "ab-new"].includes(d.act), expect: (d) => ({ stays: true, exists: d.act === "ab-new" ? '#page form[data-form="ab-new"]' : "#page .bd[data-kind=all]" }) },
  { when: (d) => d.act === "ab-more", expect: () => ({ stays: true, exists: ".bd-move-menu" }) },
  { when: (d) => d.act === "ab-place", expect: (d) => ({ screen: "board", exists: d.id === "project" ? "#page .bd[data-kind=local]" : `#page [data-act="ab-place"][data-id="${d.id}"][aria-pressed="true"]` }) },
  { when: (d) => d.act === "ab-open", expect: (d) => ({ ...channelDest("c-board"), heading: "", exists: `#page .cp[data-card="${d.id}"]` }) },
  // A Space card's page.
  { when: (d) => d.act === "cp-back", expect: () => ({ ...channelDest("c-board"), exists: '#page .bd-card[data-id="card-export-0001"]', notExists: "#page .cp" }) },
  { when: (d) => d.act === "cp-edit", expect: () => ({ stays: true, exists: '#modal[open] form[data-form="space-card-edit"]' }) },
  { when: (d) => d.act === "cp-kind", expect: (d) => ({ stays: true, exists: `#page .cp-write[data-kind="${d.id}"]` }) },
  { when: (d) => ["cp-open-link", "cp-remove"].includes(d.act), expect: () => ({ stays: true, exists: "#page .cp" }) },
  { when: (d) => d.act === "cp-add-picture", expect: () => ({ stays: true, exists: "#page .cp-write" }) },
  { when: (d) => d.act === "cp-picture", expect: () => ({ stays: true, exists: "#ci-lightbox[open] .ci-lb-img" }) },
  { when: (d) => d.act === "cp-open-file", expect: () => ({ ...channelDest("c-res"), exists: "#page .sx-resources" }) },
  { when: (d) => d.act === "cp-open", expect: () => ({ ...channelDest("c-board"), exists: '#page .cp[data-card="card-export-0001"]' }) },
  { when: (d) => d.act === "fh-close", expect: () => ({ stays: true, exists: "#page .sx-editor" }) },
  { when: (d) => d.act === "fh-pick", expect: () => ({ stays: true, exists: "#page .fh-diff .sx-diff" }) },
  { when: (d) => d.act === "fh-restore", expect: () => ({ exists: "#confirm[open]", stays: true }) },
  { when: (d) => ["memory-add", "memory-edit", "memory-post"].includes(d.act), expect: () => modal('[data-dialog="memory"]') },
  { when: (d) => d.act === "memory-remove", expect: () => ({ exists: "#confirm[open]", stays: true }) },
  { when: (d) => ["memory-yes", "memory-no", "memory-keep", "memory-open", "memory-reload"].includes(d.act), expect: () => ({ staysPlace: true }) },
  { when: (d) => d.act === "memory-page" || d.act === "space-memory", expect: () => ({ crumb: "Project memory", heading: "Project memory" }) },
  { when: (d) => ["night-go", "night-nightly", "night-enable", "night-run"].includes(d.act), expect: () => ({ staysPlace: true }) },
  { when: (d) => ["night-add", "night-edit"].includes(d.act), expect: () => modal('[data-dialog="routine"]') },
  { when: (d) => d.act === "night-remove", expect: () => ({ exists: "#confirm[open]", stays: true }) },
  { when: (d) => ["swap-on", "set-stop-percent", "set-stop-usd"].includes(d.act), expect: () => ({ staysPlace: true }) },
  { when: (d) => d.act === "swap-open", expect: () => modal('[data-dialog="swap"]') },
  { when: (d) => d.act === "cb-new", expect: () => modal('[data-dialog="colab-start"]') },
  { when: (d) => d.act === "cs-open", expect: () => ({ exists: "#sheet [data-computer-tab]" }) },
  { when: (d) => ["cs-take", "cs-give"].includes(d.act), expect: () => ({ exists: "#sheet [data-computer-tab]", stays: true }) },
  { when: (d) => ["cs-files", "cs-folder", "cs-save", "cs-send"].includes(d.act), expect: () => modal('[data-dialog="computer-files"]') },
  { when: (d) => d.act === "cb-stop", expect: () => ({ exists: "#confirm[open]", stays: true }) },
  { when: (d) => d.act === "cb-terminal", expect: () => ({ exists: "#terminal-dock[open], body[data-screen=terminal]" }) },
  { when: (d) => d.act === "ap-open", expect: () => modal('[data-dialog="ap-profile"]') },
  { when: (d) => ["ap-api-test", "ap-use-opencode", "ap-template-apply", "ap-template-save", "ap-template-delete", "ap-mcp-remove", "ap-mcp-check", "ap-mcp-add-cancel"].includes(d.act), expect: () => modal('[data-dialog="ap-profile"]') },
  { when: (d) => d.act === "ap-mcp-add", expect: () => modal('[data-dialog="ap-profile"] .ap-add') },
  { when: (d) => d.act === "ap-mcp-add-confirm", expect: () => modal('[data-dialog="ap-profile"]') },
  { when: (d) => d.act === "ap-save-restart", expect: () => ({ stays: true }) },
  { when: (d) => d.act === "close-modal" && d.start === "computer-files", expect: () => ({ notExists: "#modal[open]", exists: "#sheet [data-computer-tab]" }) },
  { when: (d) => d.act === "close-modal" && d.start === "agent-profile", expect: () => ({ notExists: "#modal[open]" }) },
  { when: (d) => d.act === "open-members", expect: () => ({ screen: "desk", exists: '#sheet[open] .conv-head, #drawer-slot:not([hidden]) .mb' , crumb: "general" }) },
  { when: (d) => d.act === "open-space-add-channel", expect: () => modal('[data-dialog="space-add-channel"]') },
  { when: (d) => d.act === "open-space-onboard", expect: () => modal('[data-dialog="space-onboard"]') },
  { when: (d) => d.act === "chan-manage", expect: () => modal() },
  { when: (d) => d.act === "aw-space-settings", expect: () => modal('[data-dialog="aw-space-settings"]') },
  // the agent lists fold and change size where they are (agent-lists.js).
  { when: (d) => /^ar-(table|size|strip|cards)$/.test(d.act), expect: () => ({ stays: true }) },
  { when: (d) => d.act === "refresh-space" || d.act === "space-sync-resources" || d.act === "sa-secrets-refresh" || d.act === "sa-secret-check", expect: () => ({ stays: true }) },
  { when: (d) => d.tag === "summary" && d.region.includes("space-rail") && d.text.startsWith(space1), expect: () => ({ exists: "#space-rail .sb-menu[open]" }) },
  { when: (d) => d.tag === "summary", expect: () => ({ stays: true }) },
  // ---- Space pages
  { when: (d) => d.act && (d.act.startsWith("se-") || d.act === "so-preview-file"), expect: () => ({ stays: true }) },
  { when: (d) => ["space-issue-filter", "space-issue-sort", "space-issue-select", "space-issue-close", "issue-mine", "aw-mine", "space-file-mode", "select-space-file", "board-filter", "board-layout", "needs-select", "needs-tab", "session-tab", "project-filter", "feed-filter", "space-board-new", "sa-secret-edit", "sa-jump", "sa-mute-all", "sa-unmute-all", "hm-menu", "desk-figure", "set-language", "set-theme-mode", "set-accent-color", "set-contrast-mode", "set-ui-density", "set-ui-surface", "set-agent-picture"].includes(d.act), expect: () => ({ stays: true }) },
  { when: (d) => d.act === "space-issue-new", expect: () => modal() },
  { when: (d) => ["sa-secret-reveal", "sa-secret-delete", "sa-leave", "sa-delete"].includes(d.act), expect: (d) => modal(`[data-dialog="space-admin-${({ "sa-secret-reveal": "reveal", "sa-secret-delete": "secret-delete", "sa-leave": "leave", "sa-delete": "delete" })[d.act]}"]`) },
  { when: (d) => d.act === "project-reveal", expect: () => ({ stays: true }) },
  { when: (d) => d.act === "project-menu", expect: () => ({ exists: ".ctx-menu.place-menu [data-act=project-remove]", stays: true }) },
  { when: (d) => d.act === "quote-message", expect: (d) => ({ stays: true, exists: `#sheet .card-composer[data-quote="yes"][data-reply="${d.id}"] .reply-target` }) },
  { when: (d) => d.act === "space-conflicts", expect: () => ({ screen: "space", crumb: "share-resources", exists: "#page .sx-resources, #page .sx-conflicts, #page [data-act=space-conflicts-back]" }) },
  // ---- conversation
  { when: (d) => ["panel-attachment", "panel-located"].includes(d.act), expect: () => ({ exists: "#sheet .work-panel .file-view" }) },
  { when: (d) => ["members-toggle"].includes(d.act), expect: () => ({ exists: "#drawer-slot:not([hidden])" }) },
  { when: (d) => ["desk-inspector", "desk-tab", "conv-brief", "reply-question", "read-post", "inspect-post", "open-post-files", "jump-question", "desk-files", "open-steps", "composer-voice", "chan-msg-link", "chan-msg-pin", "chan-jump-msg", "copy-task-brief", "copy-context", "copy-task-id", "install-board-skill", "pick-file", "cancel-reply", "thread-earlier", "chan-settings", "members-refresh", "members-close", "members-mention", "model-picker", "investigate", "handoff", "manage-members"].includes(d.act), expect: (d) => ({ staysPlace: true }) },
  { when: (d) => d.act === "close-sheet", expect: () => ({ notExists: "#sheet[open]" }) },
  { when: (d) => d.act === "task-terminal", expect: () => ({ stays: true }) },
  { when: (d) => ["chan-msg-edit", "chan-msg-delete", "member-remove"].includes(d.act), expect: () => modal() },
  // Blind user 2: a message's "Move to channel…" (hover bar and right-click) opens the move
  // dialog; its Cancel closes it (Move thread is the form's submit).
  { when: (d) => d.act === "chan-msg-move", expect: () => modal('[data-dialog="space-msg-move"]') },
  { when: (d) => d.act === "close-modal" && d.region.includes("space-admin-agent"), expect: () => ({ notExists: "#modal[open]", exists: "body.in-space" }) },
  { when: (d) => d.act === "sa-agent-mention", expect: () => ({ exists: "body.in-space #sheet[open] .conv-head", notExists: "#modal[open]" }) },
  { when: (d) => d.act === "close-modal" && d.region.includes("space-msg-move"), expect: () => ({ notExists: "#modal[open]", screen: "desk" }) },
  // ---- chat attachments: a thumbnail opens the lightbox; its arrows and Open / Show in Finder keep
  // it open; Close shuts it. Attach (system file dialog), remove, Retry, Open and Show in Finder
  // on a file card stay in the conversation.
  { when: (d) => d.act === "ci-view", expect: () => ({ exists: "#ci-lightbox[open] .ci-lb-img", staysPlace: true }) },
  { when: (d) => ["ci-lb-prev", "ci-lb-next", "ci-lb-open", "ci-lb-reveal"].includes(d.act), expect: () => ({ exists: "#ci-lightbox[open]", staysPlace: true }) },
  { when: (d) => d.act === "ci-lb-close", expect: () => ({ notExists: "#ci-lightbox[open]", exists: "#sheet[open] .conv-head" }) },
  { when: (d) => ["ci-attach", "ci-remove", "ci-retry", "ci-file-open", "ci-file-reveal"].includes(d.act), expect: () => ({ exists: "#sheet[open] .conv-head", stays: true }) },
  // A command to run: Run and Open go to Needs you, where its terminal opens; the rest stays put.
  { when: (d) => d.act === "run-start", expect: () => ({ screen: "inbox", exists: '#terminal-dock[open][data-mode="right"]' }) },
  { when: (d) => d.act === "run-open", expect: () => ({ screen: "inbox", exists: "#page .ny-detail" }) },
  { when: (d) => d.act.startsWith("run-") && d.act !== "run-in-century", expect: () => ({ staysPlace: true }) },
  // Agent requests: answering a request card stays in the conversation (the card shows the outcome).
  { when: (d) => ["prompt-answer", "prompt-send", "prompt-recommended"].includes(d.act), expect: () => ({ staysPlace: true, exists: "#sheet[open] .conv-head" }) },
  // Quick replies pick in place and post the code in the same conversation; a named file opens in
  // its app or Finder (the window stays).
  { when: (d) => ["oc-pick", "oc-send", "oc-suggested", "lf-open", "lf-reveal"].includes(d.act), expect: () => ({ staysPlace: true, exists: "#sheet[open] .conv-head" }) },
  // Turn-taking: picking who takes a post or a new owner stays in the conversation.
  { when: (d) => ["turn-pick", "turn-owner"].includes(d.act), expect: () => ({ staysPlace: true, exists: "#sheet[open] .conv-head" }) },
  // ---- palette rows
  { when: (d) => d.act === "palette-go", expect: (d) => paletteDest(d) },
  { when: (d) => ["palette-scope", "palette-recent", "palette-clear-recent"].includes(d.act), expect: () => ({ stays: true }) },
  // ---- Local pages
  { when: (d) => ["request", "input", "open-session-terminal", "answer", "attach-project", "assign-idea", "rename-session", "delete-session", "stop-session", "worktree-diff", "worktree-commit-dialog", "worktree-merge-dialog", "worktree-remove-dialog", "start-project-session"].includes(d.act), expect: () => ({ staysPlace: true }) },
  { when: (d) => ["retry-models", "worktree-refresh", "copy-session-id", "reopen-session", "open-group-chat", "intro-next", "motion"].includes(d.act), expect: () => ({ staysPlace: true }) },
  // Blind user 1: the delivery line's start buttons (Start terminal = open-session-terminal and
  // Restart run = reopen-session above; Run in Century opens the agent's terminal), Add / Share
  // in the participants dialog (stays in it), and the setup's last screen (Try again stays; Open
  // #general opens the channel's conversation).
  // Context care: Restart with summary restarts the agent in place.
  { when: (d) => d.act === "context-restart", expect: () => ({ staysPlace: true }) },
  { when: (d) => d.act === "run-in-century", expect: () => ({ exists: "#terminal-dock[open], body[data-screen=terminal]" }) },
  { when: (d) => d.act === "participate", expect: () => ({ exists: '#modal[open] [data-dialog="members"]', stays: true }) },
  // Blind user 2: "Ask <device> to add it" posts a request and stays in the members dialog (the
  // row says Asked); the conversation's "New messages" button scrolls to the newest post in place.
  { when: (d) => d.act === "ask-device-add", expect: () => ({ exists: '#modal[open] [data-dialog="members"] .member-asked', stays: true }) },
  { when: (d) => d.act === "chat-jump", expect: () => ({ exists: "#sheet[open] .conv-head", stays: true }) },
  // Editable setup: every wizard control edits in place (a confirm bar, an edit row, an error),
  // so the wizard stays open; the template picker stays in Create a Space.
  { when: (d) => d.act?.startsWith("se-tpl-"), expect: () => modal('[data-dialog="space-create"]') },
  { when: (d) => d.act?.startsWith("se-") || ["so-step", "so-path-mode", "so-pick-base", "so-preview-file", "so-recheck-tools", "so-agent-mode", "so-provider"].includes(d.act), expect: () => modal('[data-dialog="space-onboard"]') },
  { when: (d) => d.act === "so-check-again", expect: () => ({ exists: '#modal[open] [data-dialog="space-onboard"][data-step="check"]', stays: true }) },
  { when: (d) => d.act === "so-check-done", expect: () => ({ screen: "desk", exists: "#sheet[open] .conv-head", notExists: "#modal[open]" }) },
  { when: (d) => !d.act && (d.taskMore || d.data?.taskOpen !== undefined), expect: () => ({ exists: ".ctx-menu, #sheet[open]" }) },
  { when: (d) => !d.act, expect: () => ({ staysPlace: true }) },
];

// ------------------------------------------------------------------ notification targets and menus

export const NOTIFICATIONS = [
  { from: "space-tools", target: { type: "task", taskId: "t1" }, expect: { screen: "desk", exists: "#sheet[open] .conv-head", crumb: "general", notExists: '#space-rail [data-act="space-tools"].current' } },
  { from: "space-tools", target: { type: "task", taskId: "t2" }, expect: { screen: "desk", exists: "#sheet[open]", heading: taskTitle.t2, notExists: "body.in-space" } },
  { from: "space-needs", target: { type: "needs" }, expect: { screen: "inbox", notExists: "body.in-space", heading: "Needs you" } },
  { from: "space-tools", target: { type: "session", id: "s1" }, expect: { screen: "sessions", crumb: "Sessions", notExists: "body.in-space" } },
  { from: "space-tools", target: { type: "space", spaceId: "sp1", channelId: "c-issues" }, expect: channelDest("c-issues") },
  { from: "space-settings", target: { type: "space", spaceId: "sp1", resources: true }, expect: { ...channelDest("c-res"), notExists: "#page .sx-tools" } },
  { from: "local-home", target: { type: "space", spaceId: "sp1", channelId: "c-board" }, expect: channelDest("c-board") },
];

export const MENUS = [
  { from: "space-board", target: '#server-rail .server-pill[data-act="select-space"][data-id="sp1"]', items: ["space-settings", "space-tools", "space-needs"] },
  { from: "space-board", target: "#server-rail .server-pill-local", items: ["select-local-studio", "nav"] },
  { from: "space-board", target: "#space-rail .sb-menu > summary", items: ["space-settings"] },
  { from: "space-board", target: "#space-rail .sb-agent-row[data-act=space-agent]", items: ["space-agent", "open-members"] },
  { from: "space-board", target: "#space-rail .sb-agent-row[data-act=session]", items: ["session"] },
  { from: "space-board", target: '#space-rail .space-ch-btn[data-id="c-dev"]', dialog: '[data-dialog="space-ch-settings"]' },
  { from: "projects", target: ".portfolio-project[data-project] .project-open", items: ["switch-workspace", "project-rename", "project-reveal", "project-remove"] },
  { from: "local-home", target: '#rail-tasks .rail-task[data-id="t2"]', menu: ".task-menu" },
  { from: "local-home", target: '#rail-sessions [data-act="session"]', items: ["session", "rename-session", "delete-session"] },
  { from: "local-board", target: '#page .bd-card[data-id="t2"]', menu: ".task-menu" },
  { from: "space-general", target: "#thread .chat-message[data-message]", menu: ".place-menu" },
];

// ------------------------------------------------------------------ harness

function serve() {
  // Every isolated browser context loads the same UI files during a run.
  const assets = new Map();
  const server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url, "http://x").pathname);
    const file = resolve(UI, "." + (path === "/" ? "/index.html" : path));
    if (!assets.has(file)) {
      if (!(file === UI || file.startsWith(UI + sep)) || !existsSync(file) || !statSync(file).isFile()) { res.writeHead(404); res.end(); return; }
      assets.set(file, readFileSync(file));
    }
    res.writeHead(200, { "content-type": MIME[extname(file)] || "application/octet-stream", "cache-control": "no-store" });
    res.end(assets.get(file));
  });
  return new Promise((r) => server.listen(0, "127.0.0.1", () => r(server)));
}

const CLICKABLE = "[data-act], a[href], summary, button";
const ENUMERATE = (regions) => `(() => {
  const out = [];
  const seen = new Set();
  for (const region of ${JSON.stringify(regions)}) {
    for (const root of document.querySelectorAll(region)) {
      for (const el of root.querySelectorAll(${JSON.stringify(CLICKABLE)})) {
        if (seen.has(el)) continue;
        seen.add(el);
        if (el.matches("button") && el.closest("[data-act]") !== el && el.closest("[data-act]") && root.contains(el.closest("[data-act]"))) continue;
        if (el.disabled || el.getAttribute("aria-disabled") === "true" || !el.getClientRects().length) continue;
        if (el.closest("[hidden], details:not([open]) > :not(summary)")) continue;
        if (el.matches("input, select, textarea, [type=submit]")) continue;
        if (el.closest("form") && el.matches("button[type=submit], button:not([type])")) continue;
        if (el.matches("[data-window]")) continue;
        out.push({ region, i: out.length, act: el.dataset.act || "", view: el.dataset.view || "", id: el.dataset.id || "", tag: el.tagName.toLowerCase(),
          data: { ...el.dataset }, text: (el.getAttribute("aria-label") || el.title || el.textContent || "").trim().replace(/\\s+/g, " ").slice(0, 60),
          taskMore: el.hasAttribute("data-task-more"), href: el.getAttribute("href") || "",
          row: el.classList.contains("sb-row"), section: el.closest(".sb-section")?.querySelector(".sb-label .ar-name, .sb-label > span")?.textContent?.trim() || "" });
      }
    }
  }
  return out;
})()`;
const STATE = `(() => ({
  screen: document.body.dataset.screen || "",
  crumb: (document.getElementById("crumbs")?.textContent || "").replace(/\\s+/g, " ").trim(),
  heading: ((document.getElementById("sheet")?.open && document.querySelector("#sheet #desk-title")) || document.querySelector("#page h1, #page h2"))?.textContent?.replace(/\\s+/g, " ").trim() || "",
  inSpace: document.body.classList.contains("in-space"),
  modal: document.querySelector("#modal[open] [data-dialog], #modal[open] h2")?.getAttribute?.("data-dialog") || document.querySelector("#modal[open] h2")?.textContent || "",
  sheet: Boolean(document.getElementById("sheet")?.open),
  current: [...document.querySelectorAll("#space-rail .current, #space-rail .is-active, #nav .current")].map((e) => e.textContent.trim().replace(/\\s+/g, " ")).join(" | "),
}))()`;

async function openStart(browser, port, start, errors) {
  const page = await browser.newPage();
  try {
    await prepare(page, port, start, errors);
    return page;
  } catch (error) {
    await page.close();
    throw error;
  }
}

async function prepare(page, port, start, errors) {
  page.on("Runtime.consoleAPICalled", (p) => { if (p.type === "error") errors.push(`console.error: ${p.args.map((a) => a.value ?? a.description).join(" ")}`); });
  page.on("Runtime.exceptionThrown", (p) => errors.push(`pageerror: ${p.exceptionDetails.exception?.description || p.exceptionDetails.text}`));
  await page.send("Page.enable"); await page.send("Runtime.enable");
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1360, height: 880, deviceScaleFactor: 1, mobile: false });
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await page.send("Emulation.setTimezoneOverride", { timezoneId: "UTC" });
  await page.send("Page.addScriptToEvaluateOnNewDocument", { source: initScript({ theme: "dark", platform: "macos", ...start.opts }) });
  const loaded = page.once("Page.loadEventFired");
  await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/index.html` });
  await loaded;
  if (!(await waitFor(page, "#app-shell #page:not(:has(.boot))", 4000))) {
    throw new Error(`${start.name}: app did not finish opening`);
  }
  for (const step of start.steps || []) {
    if (step.click) {
      if (!(await waitFor(page, step.click, 3000))) throw new Error(`${start.name}: missing ${step.click}`);
      const ok = await page.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(step.click)}); if (!el) return false; el.click(); return true; })()`);
      if (!ok) throw new Error(`${start.name}: nothing matches ${step.click}`);
    }
    if (step.type) await page.send("Input.insertText", { text: step.type });
    if (step.eval) await page.evaluate(step.eval);
    if (step.wait && !(await waitFor(page, step.wait, 3000))) throw new Error(`${start.name}: timed out waiting for ${step.wait}`);
  }
}
async function waitFor(page, sel, ms) {
  for (let t = 0; t < ms; t += 100) { if (await page.evaluate(`!!document.querySelector(${JSON.stringify(sel)})`)) return true; await sleep(100); }
  return false;
}

/** Checks an expectation against the page; returns a list of problems (empty = ok). */
async function check(page, exp, before) {
  const s = await page.evaluate(STATE);
  const bad = [];
  const has = (sel) => page.evaluate(`!!document.querySelector(${JSON.stringify(sel)})`);
  if (exp.screen && s.screen !== exp.screen) bad.push(`screen ${s.screen} (want ${exp.screen})`);
  if (exp.crumb && !s.crumb.includes(exp.crumb)) bad.push(`crumb "${s.crumb}" (want "${exp.crumb}")`);
  if (exp.heading && !s.heading.includes(exp.heading)) bad.push(`heading "${s.heading}" (want "${exp.heading}")`);
  if (exp.current && !(await has(exp.current))) bad.push(`no selected row ${exp.current} (current: ${s.current || "none"})`);
  if (exp.exists && !(await has(exp.exists))) bad.push(`missing ${exp.exists}`);
  if (exp.notExists && (await has(exp.notExists))) bad.push(`unexpected ${exp.notExists}`);
  if (exp.stays && before && (s.screen !== before.screen || s.crumb !== before.crumb)) bad.push(`moved from ${before.screen} "${before.crumb}" to ${s.screen} "${s.crumb}"`);
  if (exp.staysPlace && before && s.inSpace !== before.inSpace) bad.push(`left its place (${before.inSpace ? "Space" : "Local"} -> ${s.inSpace ? "Space" : "Local"})`);
  return { bad, state: s };
}
async function settle(page, exp, before) {
  let last;
  for (let t = 0; t < 2500; t += 150) {
    last = await check(page, exp, before);
    if (!last.bad.length) return last;
    await sleep(150);
  }
  return last;
}

function destinationFor(d) {
  for (const rule of DESTINATIONS) if (rule.when(d)) return rule.expect(d);
  return null;
}

async function pool(items, n, fn) {
  const queue = [...items];
  await Promise.all(Array.from({ length: n }, async () => { for (let it; (it = queue.shift());) await fn(it); }));
}

async function main() {
  const server = await serve();
  const port = server.address().port;
  const browser = await launch();
  const failures = [];
  const errors = [];
  let checked = 0, listed = 0;
  const startByName = Object.fromEntries(STARTS.map((s) => [s.name, s]));
  try {
    // 1. Enumerate every start state.
    const jobs = [];
    for (const start of STARTS) {
      if (ONLY && !start.name.includes(ONLY)) continue;
      const errs = [];
      let all;
      try {
        const page = await openStart(browser, port, start, errs);
        all = await page.evaluate(ENUMERATE(start.regions));
        await page.close();
      } catch (e) { failures.push(`start ${start.name}: ${e.message}`); continue; }
      errors.push(...errs.map((e) => `${start.name}: ${e}`));
      listed += all.length;
      const perKind = new Map();
      for (const d of all) {
        d.start = start.name;
        const key = `${d.region}|${d.act}|${d.view}|${d.act ? "" : d.text}|${["select-space-channel", "nav", "space-agent", "session", "select-space"].includes(d.act) ? d.id : ""}|${d.data.idx || ""}`;
        const n = perKind.get(key) || 0;
        perKind.set(key, n + 1);
        if (n >= PER_KIND) continue;
        jobs.push({ start, d });
      }
      if (LIST) {
        console.log(`\n${start.name} (${all.length})`);
        for (const d of all) console.log(`  ${d.region.padEnd(22)} ${(d.act || d.tag).padEnd(24)} ${(d.view || d.id).padEnd(18)} ${d.text}`);
      }
    }
    if (LIST) {
      for (const f of failures) console.log("  FAIL " + f);
      for (const e of new Set(errors)) console.log("  ERROR " + e);
      console.log(`\nnav-map: ${listed} clickables listed, ${failures.length} failed starts`);
      process.exitCode = failures.length || errors.length ? 1 : 0;
      return;
    }
    // 2. Click each one on a fresh page.
    await pool(jobs, JOBS, async ({ start, d }) => {
      const exp = destinationFor(d);
      const label = `${start.name} › ${d.region} › ${d.act || d.tag}${d.view ? " view=" + d.view : ""}${d.id ? " id=" + d.id : ""} "${d.text}"`;
      if (!exp) { failures.push(`${label}: no expected destination in DESTINATIONS`); return; }
      const errs = [];
      let page;
      try {
        page = await openStart(browser, port, start, errs);
        // Search results and attachment lists arrive a moment after the start state is ready.
        let twin;
        for (let tries = 0; tries < 40; tries++) {
          twin = (await page.evaluate(ENUMERATE(start.regions)))[d.i];
          if (twin && twin.act === d.act && twin.id === d.id && twin.text === d.text) break;
          twin = null;
          await sleep(50);
        }
        if (!twin) { failures.push(`${label}: not found again on a fresh load`); return; }
        const before = await page.evaluate(STATE);
        const clicked = await page.evaluate(`(() => { const all = []; const seen = new Set();
          for (const region of ${JSON.stringify(start.regions)}) for (const root of document.querySelectorAll(region)) for (const el of root.querySelectorAll(${JSON.stringify(CLICKABLE)})) {
            if (seen.has(el)) continue; seen.add(el);
            if (el.matches("button") && el.closest("[data-act]") !== el && el.closest("[data-act]") && root.contains(el.closest("[data-act]"))) continue;
            if (el.disabled || el.getAttribute("aria-disabled") === "true" || !el.getClientRects().length) continue;
            if (el.closest("[hidden], details:not([open]) > :not(summary)")) continue;
            if (el.matches("input, select, textarea, [type=submit]")) continue;
            if (el.closest("form") && el.matches("button[type=submit], button:not([type])")) continue;
            if (el.matches("[data-window]")) continue;
            all.push(el);
          }
          const el = all[${d.i}]; if (!el) return false; el.click(); return true; })()`);
        if (!clicked) { failures.push(`${label}: could not click`); return; }
        const r = await settle(page, exp, before);
        checked += 1;
        if (r.bad.length) failures.push(`${label}: ${r.bad.join("; ")}  [now ${r.state.screen} · "${r.state.crumb}" · h "${r.state.heading}"${r.state.modal ? " · modal " + r.state.modal : ""}]`);
      } catch (e) {
        failures.push(`${label}: ${e.message}`);
      } finally {
        errors.push(...errs.map((e) => `${label}: ${e}`));
        await page?.close();
      }
    });
    // 3. Notification targets (the "century-notification-open" event the desktop sends on a click).
    await pool(NOTIFICATIONS.filter((n) => !ONLY || n.from.includes(ONLY)), JOBS, async (n) => {
      const errs = [];
      let page;
      try { page = await openStart(browser, port, startByName[n.from], errs); } catch (e) { failures.push(`notification from ${n.from}: ${e.message}`); return; }
      try {
        await page.evaluate(`window.__listeners["century-notification-open"]({ payload: ${JSON.stringify(n.target)} })`);
        const r = await settle(page, n.expect, null);
        checked += 1;
        if (r.bad.length) failures.push(`notification ${JSON.stringify(n.target)} from ${n.from}: ${r.bad.join("; ")}  [now ${r.state.screen} · "${r.state.crumb}"]`);
      } finally { errors.push(...errs); await page.close(); }
    });
    // 4. Right-click menus where people expect them.
    await pool(MENUS.filter((m) => !ONLY || m.from.includes(ONLY)), JOBS, async (m) => {
      const errs = [];
      let page;
      try { page = await openStart(browser, port, startByName[m.from], errs); } catch (e) { failures.push(`right-click from ${m.from}: ${e.message}`); return; }
      try {
        const ok = await page.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(m.target)}); if (!el) return false; const r = el.getBoundingClientRect();
          el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: r.left + 20, clientY: r.top + r.height / 2 })); return true; })()`);
        checked += 1;
        if (!ok) { failures.push(`right-click ${m.target} (${m.from}): target missing`); return; }
        await sleep(200);
        if (m.dialog) { if (!(await waitFor(page, `#modal[open] ${m.dialog}`, 1500))) failures.push(`right-click ${m.target}: no ${m.dialog}`); return; }
        if (m.menu) { if (!(await waitFor(page, `.ctx-menu${m.menu}`, 1500))) failures.push(`right-click ${m.target}: no menu ${m.menu}`); return; }
        const acts = await page.evaluate(`[...document.querySelectorAll(".ctx-menu .ctx-item")].map((b) => b.dataset.act || "proxy")`);
        const missing = m.items.filter((a) => !acts.includes(a));
        if (!acts.length || missing.length) failures.push(`right-click ${m.target} (${m.from}): menu ${acts.length ? "lacks " + missing.join(", ") : "missing"}`);
      } finally { errors.push(...errs); await page.close(); }
    });
  } finally {
    await browser.close();
    server.close();
  }
  for (const f of failures.sort()) console.log("  FAIL " + f);
  for (const e of [...new Set(errors)]) console.log("  ERROR " + e);
  console.log(`nav-map: ${listed} clickables found, ${checked} checks (clicks, notification targets, right-click menus); ${failures.length} mismatches, ${new Set(errors).size} console errors`);
  process.exit(failures.length || errors.length ? 1 : 0);
}

main().catch((e) => { console.error(e.stack || e.message); process.exit(1); });

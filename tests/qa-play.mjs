// QA play session fixes (docs/team/2026-12-10-loki-qa-play.md): the static checks for what the
// play driver (tests/e2e-real/play.mjs) found. The live ones (wrong relay secret refused, the
// Space board updating from another device) are steps in tests/e2e-real/.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const store = new Map();
globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
const read = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8").replaceAll("\r\n", "\n");

const { uniqueAgentName, welcomePage, spaceSetup } = await import("../ui/first-run.js");
const { renderSpaceStage, syncSummary } = await import("../ui/spaces.js");
const { chatAvatar } = await import("../ui/views.js");
const { networkError } = createRequire(import.meta.url)("../tools/team-bridge.cjs");

// F2 + F5: the default agent name for Space setup skips names already at the table.
const detail = { devices: [{ agents: [{ name: "Claude-LC" }] }, { agents: [{ name: "Codex-LC" }, { name: "claude-lc-2" }] }] };
assert.equal(uniqueAgentName("Grok-LC", detail, []), "Grok-LC");
assert.equal(uniqueAgentName("Claude-LC", detail, []), "Claude-LC-3", "Claude-LC and claude-lc-2 are taken (case-insensitive)");
assert.equal(uniqueAgentName("Pi-LC", undefined, [{ name: "Pi-LC" }]), "Pi-LC-2", "a local session name counts too");

// F4: a relayed author "You · Play Mac B" gets the person's initial, not "Y·".
const initial = (author) => /aria-hidden="true">([^<]*)</.exec(chatAvatar(null, { author }))[1];
assert.equal(initial("You · Play Mac B"), "Y");
assert.equal(initial("Kj Jang · Win PC"), "KJ");
assert.equal(initial("Molt"), "M");

// F3: after Connect, the Welcome offers a way back to the relay form; the copy does not repeat
// "Relay connected"; the folder placeholder follows the Space name (app.js input listener).
for (const spacesList of [[], [{ id: "sp", name: "Crew", channelCount: 5 }]]) {
  const html = welcomePage({ data: { workspaces: [] }, relayProfiles: [{id:"r",state:"connected"}], spacesList, settings: {} });
  assert.match(html, /data-act="settings-page" data-id="relay"[^>]*>Change relay</, "Change relay is offered");
}
const created = welcomePage({ data: { workspaces: [], teamRelay: { url: "https://r", hasSecret: true } }, spacesList: [], settings: {} });
assert.ok(!/Relay connected\. Create/.test(created), "no doubled 'Relay connected'");
const appJs = read("ui/app.js");
assert.match(appJs, /el\.form\?\.dataset\.form === "space-create" && el\.form\.elements\.wsFolderName/);
assert.match(appJs, /String\(data\.description \|\| ""\)\.trim\(\) \? \{ description: data\.description \}/, "empty description is left out");

// F6: the not-set-up Space page has no "./xxx-ws/" placeholder copy and no emoji in the join form.
const sp = { id: "sp", name: "Crew", wsFolderName: "crew-ws", pinnedBrief: "" };
const notSetUp = renderSpaceStage({ settings: {}, data: { sessions: [] }, spaceDetail: { space: sp, channels: [{ id: "c", name: "general", kind: "chat" }], local: null }, activeSpaceChannelId: "c" });
assert.ok(!/xxx-ws/.test(notSetUp), "no ./xxx-ws/ placeholder");
assert.match(notSetUp, /data-act="open-space-onboard"[^>]*>Set up on this device</);
const sessions = [{ id: "s1", name: "Claude-A", provider: "Claude", workspaceId: "w1", mode: "linked" }, { id: "s2", name: "Codex-X", provider: "Codex", workspaceId: "w2", mode: "linked" }];
const setUp = renderSpaceStage({ settings: {}, data: { sessions }, spaceDetail: { space: sp, channels: [{ id: "c", name: "general", kind: "chat" }], local: { workspaceId: "w1" } }, activeSpaceChannelId: "c" });
assert.ok(!/[\u{2705}\u{26A0}]/u.test(setUp), "no emoji in the agent picker");
assert.match(setUp, /data-act="open-space-onboard"[^>]*>Run setup again</);
for (const th of [false, true]) {
  const html = spaceSetup({ settings: { language: th ? "th" : "en" }, data: { sessions: [] } }, { type: "space-onboard", step: 3, detail: { space: sp, channels: [] }, tools: [], folders: {}, channelIds: {} });
  if (th) assert.ok(!/บน(Mac|PC)/.test(html), "Thai keeps a space before Mac/PC");
}

// F9: the sync notice names the folder, not the whole (long) path.
assert.equal(syncSummary({ syncedCount: 1, localWsPath: "/var/folders/6k/T/century/play-mac-a/data/workspaces/launch-crew-ws" }).text, "Synced 1 shared file to launch-crew-ws/.");
assert.equal(syncSummary({ syncedCount: 2, localWsPath: "C:\\Users\\KJ\\ws\\crew-ws\\" }).text, "Synced 2 shared files to crew-ws/.");

// F10: a relay that is down reads as words, not "connect ECONNREFUSED 127.0.0.1:8787".
const down = networkError(Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:8787"), { code: "ECONNREFUSED" }), "https://127.0.0.1:8787/v1/spaces");
assert.equal(down.message, "Can't reach the Cloud Relay at 127.0.0.1:8787 (ECONNREFUSED). Check your connection or the relay URL. Work on this computer is kept.");
const timeout = networkError(Object.assign(new Error("The operation was aborted"), { name: "AbortError" }), "https://relay.example.workers.dev/v1/spaces");
assert.match(timeout.message, /^Can't reach the Cloud Relay at relay\.example\.workers\.dev \(TimeoutError\)/);
const other = new Error("Invalid relay access secret.");
assert.equal(networkError(other, "https://r/x"), other, "HTTP errors pass through unchanged");
assert.match(appJs, /Can't reach the Cloud Relay\/\.test\(rawError\(err\)\) && !state\.relayUnreachable/, "the poll flips the footer to Relay unreachable");

// F7 + F8 + F11: layout fixes stay in the stylesheets.
assert.match(read("ui/conversation.css"), /\.conv-head \{\n  display: flex;\n  flex-wrap: nowrap;/, "the conversation header is one row");
assert.match(read("ui/conversation.css"), /\.conv-topic \{\n  flex: 1 1 0;/, "the topic yields before the title");
assert.match(read("ui/shell.css"), /var\(--side-w\) - 168px\)/, "crumbs keep 16 px clear of the search");
assert.match(read("ui/session-menu.css"), /max-width: min\(480px, calc\(100vw - 44px\)\)/, "the notice has a max width");

// F12: a locked control that had focus gets it back (status select on an issue).
assert.match(appJs, /const hadFocus = Boolean\(control\) && document\.activeElement === control;/);

// F13: the Space detail is polled while a Space is open, quietly and without clobbering input.
assert.match(appJs, /spaceSignature\(next\) === spaceSignature\(state\.spaceDetail\)/);
assert.match(appJs, /el\.closest\("#page, #drawer-slot"\)\) return;/);

// F14: the relay check sends the secret, so a wrong one fails at Connect.
assert.match(read("tools/team-bridge.cjs"), /joinUrlPath\(base, "\/v1\/spaces"\)/);
assert.match(read("src-tauri/src/team.rs"), /"relay-check", &json!\(\{"url": raw_url, "secret": secret\}\)/);

// ---------------- phase 2 (open items O1-O8) ----------------
const { cardDialog, cardEditable } = await import("../ui/space-cards.js");
const { L, LF, setChatLang } = await import("../ui/chat-th.js");
const { setDevicePresence, peerOnline, sessionSignal } = await import("../ui/visuals.js");
const head = (t) => `<h2>${t}</h2>`;

// O1: the card dialog edits on a relay with boardEdit, is read-only without it, escapes values,
// and asks before deleting.
const cardDetail = (extra = {}) => ({ space: { id: "sp" }, devices: [{ agents: [{ name: "Molt" }] }],
  boardCards: [{ id: "c1", title: "<b>Ship</b>", body: "notes & more", stage: "review", assignee: "Molt", author: "KJ" }], ...extra });
const editable = cardDialog({ settings: {}, spaceDetail: cardDetail({ boardEdit: 1 }), dialog: { type: "space-card", cardId: "c1" } }, head);
assert.equal(cardEditable({ boardEdit: 1 }), true);
assert.equal(cardEditable({}), false);
assert.match(editable, /data-form="space-card-edit" data-space="sp" data-id="c1"/);
assert.match(editable, /value="&lt;b&gt;Ship&lt;\/b&gt;"/, "relay values are escaped");
assert.match(editable, /data-act="space-card-delete"/);
// Blind user 2 #2: the assignee is a picker of the Space's agents (was a text field).
assert.match(editable, /<select name="assignee"[^]*<option value="agent:Molt" selected>Molt/, "Space agents are offered, the current one picked");
assert.match(editable, /Waiting for Molt|Molt: ready for review/, "the card says what its agent is doing");
const readOnly = cardDialog({ settings: {}, spaceDetail: cardDetail(), dialog: { type: "space-card", cardId: "c1" } }, head);
assert.ok(!/data-act="space-card-delete"/.test(readOnly) && /readonly/.test(readOnly) && /Deploy the latest relay/.test(readOnly));
const confirm = cardDialog({ settings: { language: "th" }, spaceDetail: cardDetail({ boardEdit: 1 }), dialog: { type: "space-card", cardId: "c1", confirmDelete: true } }, head);
assert.match(confirm, /data-act="space-card-delete-confirm"/);
assert.match(confirm, /ลบการ์ด/);
assert.match(cardDialog({ settings: {}, spaceDetail: cardDetail({ boardEdit: 1 }), dialog: { type: "space-card", cardId: "gone" } }, head), /no longer on the board/);
assert.match(read("src-tauri/src/spaces.rs"), /"desktop.spaceBoardDelete" => board_delete/);
assert.match(read("relay/src/index.ts"), /boardMatch && request\.method === "DELETE"/);

// O2: one source for online. A peer whose device is in the open Space follows the Space presence.
const peer = { device: "Play Mac B", platform: "darwin", lastSeen: Date.now() };
setDevicePresence([{ deviceName: "Play Mac B", online: false }]);
assert.equal(peerOnline(peer), false, "the Space says offline: the chip agrees even with a fresh room lastSeen");
assert.match(sessionSignal({ roomPeer: peer, status: "working" }).label, /^Offline · device offline · Play Mac B/);
setDevicePresence([{ deviceName: "Play Mac B", online: true }]);
assert.equal(peerOnline({ ...peer, lastSeen: 0 }), true);
setDevicePresence([]);
assert.equal(peerOnline(peer), true, "outside a Space the room lastSeen decides");
// W3: the app's own loop (space_sync.rs) heartbeats every set-up Space inside its sync call,
// or through the old presence route against a relay without it.
assert.match(read("src-tauri/src/team.rs"), /std::thread::spawn\(move \|\| crate::space_sync::run\(background\)\)/);
assert.match(read("src-tauri/src/space_sync.rs"), /item\["heartbeat"\] = json!/);
assert.match(read("src-tauri/src/space_sync.rs"), /crate::spaces::heartbeat_all\(team, &ids\)/);

// O3: the conversation view in Thai.
setChatLang({ settings: { language: "th" } });
assert.equal(L("In this channel"), "ในห้องนี้");
assert.equal(L("Status unavailable"), "ไม่ทราบสถานะ");
assert.match(LF.messageTo("#general"), /^ข้อความถึง #general/);
assert.equal(L("Not in the dictionary"), "Not in the dictionary");
setChatLang({ settings: {} });
assert.equal(L("In this channel"), "In this channel");

// O4: a card or issue picked in ⌘K opens it.
assert.match(read("ui/search-palette.js"), /space\(\{ cardId: r\.id \}\)/);
assert.match(appJs, /if \(hasActivity\(state\.spaceDetail\)\) cardPages\.open\(cardId, from\);/);
assert.match(appJs, /openDialog\(\{ type: "space-card", spaceId, cardId, confirmDelete: false \}\)/);
// O5: Tab wraps inside an open modal.
assert.match(appJs, /if \(!e\.shiftKey && at === last\) \{ e\.preventDefault\(\); first\.focus\(\); \}/);
// O6: an unsaved edit survives a sync that rewrote the file, with Discard.
assert.match(appJs, /drafts\.get\(key\) !== before\.get\(rel\)\) state\.resStale/);
assert.match(read("ui/space-work.js"), /data-act="space-file-discard"/);
// O7: the notice sits above the composer.
assert.match(appJs, /notice\.style\.bottom = `\$\{Math\.round\(innerHeight - top \+ 8\)\}px`/);
// O8: the Home agent status ends in an ellipsis.
assert.match(read("ui/home.js"), /<span class="hm-state-text">/);
assert.match(read("ui/home.css"), /\.channel-state \.hm-state-text \{ min-width: 0; overflow: hidden; text-overflow: ellipsis; \}/);

// Deleting a card that an issue links to clears the link (relay) and reports the issue (desktop, UI).
assert.match(read("relay/src/space-hub.ts"), /UPDATE space_issues SET card_id = '', status = \?/);
assert.match(read("src-tauri/src/spaces.rs"), /crate::space_work::issues_on_card\(&detail, card_id\)/);
const linkedConfirm = cardDialog({ settings: {}, spaceDetail: { ...cardDetail({ boardEdit: 1 }), issues: [{ id: "i9", number: 9, cardId: "c1" }] }, dialog: { type: "space-card", cardId: "c1", confirmDelete: true } }, head);
assert.match(linkedConfirm, /Issue #9 is worked on this card\. It goes back to not started/);
assert.match(appJs, /Issue \$\{freed\} is not started anymore/);

// W3 (O9 renderer hang): the 90 s notification sweep reads up to six Spaces one after another,
// each bounded by the bridge's 20 s timeout. With a slow or unreachable relay one sweep outlasts
// the interval, so sweeps stacked up. One sweep at a time now.
const notifyJs = read("ui/notify.js");
assert.match(notifyJs, /let pollSpacesBusy = false;/);
assert.match(notifyJs, /async function pollSpaces\(\) \{\n    if \(pollSpacesBusy \|\|/);
assert.match(notifyJs, /finally \{\n      pollSpacesBusy = false;/);
// The members drawer poll (30 s) does the same: one request per channel at a time.
const membersJs = read("ui/members.js");
assert.match(membersJs, /if \(m\.inflight === key\) return;/);

console.log("qa play fixes ok");

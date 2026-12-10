// QA play session fixes (docs/team/2026-12-10-loki-qa-play.md): the static checks for what the
// play driver (tests/e2e-real/play.mjs) found. The live ones (wrong relay secret refused, the
// Space board updating from another device) are steps in tests/e2e-real/.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const store = new Map();
globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
const read = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8");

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
  const html = welcomePage({ data: { workspaces: [], teamRelay: { url: "https://r.example", hasSecret: true } }, spacesList, settings: {} });
  assert.match(html, /data-act="clear-relay-config"[^>]*>Change relay</, "Change relay is offered");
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
assert.match(appJs, /Can't reach the Cloud Relay\/\.test\(detailError\(err\)\) && !state\.relayUnreachable/, "the poll flips the footer to Relay unreachable");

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

console.log("qa play fixes ok");

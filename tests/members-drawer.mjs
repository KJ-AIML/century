// R7 Members drawer: model, markup, paths, statuses and polling (ui/members.js), plus the
// conversation header toggle (views.js) and the sidebar "At the table" rows (spaces.js).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  agentState, seenAgo, shortPath, membersModel, membersContext, membersDrawer, createPoller,
  platformLabel, thisDeviceLabel, POLL_MS, canRemove, MEMBER_LIVE_MS, memberRemoveDialog,
} from "../ui/members.js";
import { drawer } from "../ui/views.js";
import { renderSpaceSidebar } from "../ui/spaces.js";

const mock = JSON.parse(readFileSync(new URL("../docs/team/2026-12-09-members-mock.json", import.meta.url), "utf8"));
const now = mock.fetchedAt;

// ---------- statuses: text for every state, never colour alone ----------
// Blind test #5/#15: the drawer says the same Running / Ready / Needs you / Offline (why) as
// every other place; a session this device knows uses its own status (visuals.js sessionSignal).
const on = (status, inChannel = true) => ({ status, inChannel });
assert.deepEqual(agentState(on("running"), true), { key: "working", label: "Running" });
assert.deepEqual(agentState(on("idle"), true), { key: "idle", label: "Ready" });
assert.deepEqual(agentState(on("waiting"), true), { key: "needs", label: "Needs you" });
assert.deepEqual(agentState(on("unknown"), true), { key: "offline", label: "Offline · not running" });
assert.deepEqual(agentState(on("unknown"), false), { key: "offline", label: "Offline · device offline" });
assert.deepEqual(agentState(on("something-else"), true), { key: "offline", label: "Offline · not running" });
assert.deepEqual(agentState(on("running", false), true), { key: "out", label: "Not in channel" });
const codex = { id: "x", mode: "managed", status: "offline", provider: "Codex" };
assert.deepEqual(agentState(on("unknown"), true, codex), { key: "offline", label: "Offline · not started" });
assert.deepEqual(agentState(on("unknown"), true, { ...codex, status: "starting" }), { key: "working", label: "Running · starting" });
assert.deepEqual(agentState(on("idle"), true, { ...codex, status: "ready" }), { key: "idle", label: "Ready" });
assert.deepEqual(agentState(on("idle"), true, { ...codex, status: "connected", runner: "in_app", mode: "linked" }), { key: "idle", label: "Ready" });
assert.deepEqual(agentState(on("idle"), false, { ...codex, status: "ready", roomPeer: { device: "PC", platform: "win32", lastSeen: Date.now() } }),
  { key: "offline", label: "Offline · device offline" });

// ---------- freshness ----------
assert.equal(seenAgo(now - 2_000, now), "just now");
assert.equal(seenAgo(now - 20_000, now, { seconds: true }), "20 s ago");
assert.equal(seenAgo(now - 12 * 60_000, now), "12 min ago");
assert.equal(seenAgo(now - 3 * 3_600_000, now), "3 h ago");
assert.equal(seenAgo(now - 30 * 3_600_000, now), "Yesterday");
assert.equal(seenAgo(now - 4 * 86_400_000, now), "4 days ago");
assert.equal(seenAgo(0, now), "");
assert.equal(seenAgo(now + 5_000, now), "just now", "clock skew never shows a negative age");

// ---------- paths: macOS, Linux and Windows forms, shortened from the start ----------
assert.equal(shortPath("/Users/kj/ws/century-jang-ws"), "~/ws/century-jang-ws");
assert.equal(shortPath("/Users/kj/Developer/workspaces/century-jang-ws"), "…/workspaces/century-jang-ws");
assert.equal(shortPath("/home/kj/workspaces/century-jang-ws"), "~/workspaces/century-jang-ws");
assert.equal(shortPath("D:\\KJ\\workspaces\\century-jang-ws"), "D:\\KJ\\workspaces\\century-jang-ws");
assert.equal(shortPath("C:\\Users\\kj\\Developer\\century-jang-ws"), "~\\Developer\\century-jang-ws");
assert.equal(shortPath("/Users/kj/Library/Application Support/Century/workspaces/century-jang-ws"), "…/workspaces/century-jang-ws");
assert.equal(shortPath("D:\\Very\\Long\\Folder\\Names\\That\\Go\\On\\century-jang-ws"), "…\\Names\\That\\Go\\On\\century-jang-ws");
assert.equal(shortPath("/x/" + "a".repeat(60)), "…/" + "a".repeat(60), "a long last segment is kept whole (CSS ellipsis trims it)");
assert.equal(shortPath(""), "");
assert.equal(platformLabel("win32"), "Windows");
assert.equal(platformLabel("freebsd"), "Unknown OS");
assert.equal(thisDeviceLabel("darwin"), "This Mac");
assert.equal(thisDeviceLabel("win32"), "This PC");
assert.equal(thisDeviceLabel("linux"), "This device");

// ---------- grouping: this device first; offline newest first; in-channel agents first ----------
const model = membersModel(mock);
assert.deepEqual(model.online.map((d) => d.deviceName), ["KJ MacBook Air", "KJ-WIN"]);
assert.deepEqual(model.offline.map((d) => d.deviceName), ["Studio Mini", "Old Laptop"]);
assert.deepEqual(model.online[0].agents.map((a) => a.name), ["Thor", "Scout"]);
assert.equal(model.inChannel, 3);
assert.equal(model.alone, false);
// this device is listed first even if the relay calls it offline (e.g. heartbeat late)
const late = membersModel({ devices: [{ ...mock.devices[1] }, { ...mock.devices[0], online: false }] });
assert.equal(late.online[0].isThisDevice, true);
assert.equal(membersModel({ devices: [mock.devices[0]] }).alone, true);
assert.deepEqual(membersModel(null), { online: [], offline: [], inChannel: 0, alone: false, total: 0 });

// ---------- context: only a joined Space #chat conversation ----------
const s = {
  view: "desk", taskId: "t1",
  data: { tasks: [{ id: "t1", title: "#general" }], localSpaces: { channels: [{ spaceId: "sp", channelId: "ch", localTaskId: "t1", kind: "chat" }] } },
  spaceDetail: { space: { id: "sp" }, channels: [{ id: "ch", name: "general" }] },
};
assert.deepEqual(membersContext(s), { spaceId: "sp", channelId: "ch", channelName: "general" });
assert.equal(membersContext({ ...s, view: "board" }), null);
assert.equal(membersContext({ ...s, taskId: "other" }), null);
const ctx = membersContext(s);

// ---------- markup ----------
let html = membersDrawer({ data: mock, error: "", loading: false, okAt: now }, ctx, now + 10_000);
assert.match(html, /<h2 id="members-title" tabindex="-1">Members<span class="mb-ch">#general<\/span><\/h2>/);
assert.match(html, /Online · 2 devices/);
assert.match(html, /Offline · 2 devices/);
assert.match(html, /<span class="mb-tag">This Mac<\/span>/);
assert.match(html, /title="\/Users\/kj\/Developer\/workspaces\/century-jang-ws">…\/workspaces\/century-jang-ws</);
assert.match(html, /title="D:\\KJ\\workspaces\\century-jang-ws">D:\\KJ\\workspaces\\century-jang-ws</);
assert.match(html, /<span class="mb-os">Windows<\/span>/);
assert.match(html, /data-tone="working"><i aria-hidden="true"><\/i>Running</);
assert.match(html, /data-tone="needs"><i aria-hidden="true"><\/i>Needs you</);
assert.match(html, />Not in channel</);
assert.match(html, /data-tone="offline"><i aria-hidden="true"><\/i>Offline · device offline</, "Pi on the offline laptop");
assert.match(html, /12 min ago/);
assert.match(html, /Yesterday/);
assert.match(html, /<span class="mb-path is-unset">Not set up<\/span>/);
assert.match(html, /<p class="mb-none">No agents<\/p>/);
assert.match(html, /Updated 10 s ago · refreshes every 30 s/);
assert.match(html, /data-act="members-mention" data-name="Thor"/);
assert.match(html, /<img class="avatar provider-logo agent-face mb-provider"[^>]* alt="[^"]+ · Claude"/, "each agent has its face, and the tool is told");
assert.match(html, /data-state="ready"/);
assert.doesNotMatch(html, /Invite/, "no invite action this round");
assert.doesNotMatch(html, /mb-banner/);

// every relay value is escaped (device names, paths, agent names, providers, channel name)
const evil = '<img src=x onerror="alert(1)">';
const hostile = { fetchedAt: now, devices: [{ deviceId: "x", deviceName: evil, platform: evil, isThisDevice: false, online: true, lastSeen: now,
  workspace: { onboarded: true, path: "C:\\" + evil }, agents: [{ id: "a", name: evil, provider: evil, status: evil, inChannel: true, lastSeen: now }] }] };
html = membersDrawer({ data: hostile, error: "", okAt: now }, { ...ctx, channelName: evil }, now);
assert.doesNotMatch(html, /<img src=x/);
assert.doesNotMatch(html, /onerror="alert/);
assert.match(html, /&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt;/);

// loading: three skeleton rows, no spinner, no footer
html = membersDrawer({ data: null, error: "", loading: true }, ctx, now);
assert.equal(html.match(/mb-sk-row/g).length, 3);
assert.match(html, /data-state="loading" aria-busy="true"/);
assert.doesNotMatch(html, /mb-foot/);
assert.match(html, /data-act="members-refresh"[^>]*disabled/);

// error with a last good list: banner + Retry, list kept and dimmed
html = membersDrawer({ data: mock, error: "Relay unreachable.", okAt: Date.UTC(2026, 11, 9, 14, 2) }, ctx, now);
assert.match(html, /data-state="stale"/);
assert.match(html, /role="alert">.*Can't reach the relay\. Showing what we had at \d\d:\d\d(?:\s?[AP]M)?\./s); // the OS clock: 24-hour, or 12-hour where the OS uses it
assert.match(html, /class="mb-retry" data-act="members-refresh">Retry/);
assert.match(html, /class="mb-body is-stale"/);
assert.match(html, /KJ MacBook Air/);

// error before any list: message + Retry (the error text is escaped)
html = membersDrawer({ data: null, error: "<b>timed out</b>" }, ctx, now);
assert.match(html, /data-state="error"/);
assert.match(html, /&lt;b&gt;timed out&lt;\/b&gt;/);
assert.match(html, /Retry/);

// old relay (Rust fallback): the list plus a note to update the relay
html = membersDrawer({ data: { ...mock, source: "fallback" }, error: "", okAt: now }, ctx, now);
assert.match(html, /data-tone="info" role="note">.*Update the relay to see members from every device/s);
assert.match(html, /KJ-WIN/);

// alone + this device not set up: empty line and Set up workspace (opens Onboarding)
const alone = { fetchedAt: now, devices: [{ deviceId: "me", deviceName: "KJ-WIN", platform: "win32", isThisDevice: true, online: true, lastSeen: now, workspace: { onboarded: false, path: "" }, agents: [] }] };
html = membersDrawer({ data: alone, error: "", okAt: now }, ctx, now);
assert.match(html, /Only you are here\. Devices appear when they open this Space\./);
assert.match(html, /<span class="mb-tag">This PC<\/span>/);
assert.match(html, /data-act="open-space-onboard" data-id="sp">.*Set up workspace/s);
assert.match(html, /Not set up on this device/);

// ---------- polling: every 30 s while open, stops when closed ----------
const timers = (() => {
  let t = 0, nextId = 1; const live = new Map();
  return {
    now: () => t,
    setInterval: (fn, ms) => { const id = nextId++; live.set(id, { fn, ms, at: t + ms }); return id; },
    clearInterval: (id) => live.delete(id),
    advance(ms) { const end = t + ms; for (;;) { const due = [...live.entries()].filter(([, x]) => x.at <= end).sort((a, b) => a[1].at - b[1].at)[0]; if (!due) break; t = due[1].at; due[1].at += due[1].ms; due[1].fn(); } t = end; },
    get count() { return live.size; },
  };
})();
let runs = 0, ticks = 0;
const poller = createPoller({ run: () => runs++, onTick: () => ticks++, now: timers.now, timers });
poller.start();
assert.equal(runs, 1, "opening fetches at once");
assert.equal(poller.running, true);
timers.advance(29_000);
assert.equal(runs, 1);
assert.ok(ticks >= 2, "freshness ticks between polls");
timers.advance(1_000);
assert.equal(runs, 2, "then every 30 s");
timers.advance(POLL_MS * 3);
assert.equal(runs, 5);
poller.start();
assert.equal(timers.count, 1, "start twice keeps one timer");
poller.stop();
assert.equal(poller.running, false);
assert.equal(timers.count, 0, "closing clears the timer");
timers.advance(POLL_MS * 4);
assert.equal(runs, 5, "no polling while closed");
poller.start({ immediate: false });
assert.equal(runs, 5, "reopening with a fresh list waits for the next poll");
poller.stop();

// ---------- conversation header toggle (Space #channel only) ----------
const conv = (extra = {}) => ({
  workspaceId: "w", taskId: "t1", threadFor: "t1", thread: [], settings: {},
  data: {
    workspaces: [{ id: "w", name: "ws", path: "/tmp/ws" }], sessions: [], requests: [], inputs: [],
    tasks: [{ id: "t1", workspaceId: "w", title: "#general", stage: "open" }, { id: "t2", workspaceId: "w", title: "Card", stage: "open" }],
    projectStages: [], participants: [], messages: [],
    localSpaces: { channels: [{ spaceId: "sp", channelId: "ch", localTaskId: "t1", kind: "chat" }] },
  },
  ...extra,
});
html = drawer(conv(), conv().data.tasks[0]);
assert.match(html, /data-act="members-toggle"[^>]*aria-expanded="false" aria-controls="drawer-slot" aria-label="Members" aria-keyshortcuts="Meta\+Shift\+M Control\+Shift\+M"/);
html = drawer(conv({ members: { open: { sp: true } } }), conv().data.tasks[0]);
assert.match(html, /members-toggle is-on"[^>]*aria-expanded="true"/);
html = drawer(conv(), conv().data.tasks[1]);
assert.doesNotMatch(html, /members-toggle/, "Local cards have no Members drawer");

// ---------- sidebar "At the table": a row opens that agent (its session here, else its profile);
// the Members drawer has its own button in the section label; the Devices box moved into it ----------
const detail = {
  space: { id: "sp", name: "Century Jang" },
  channels: [{ id: "ch", name: "general", kind: "chat" }, { id: "b", name: "task-board", kind: "board" }],
  localChannels: [{ channelId: "ch", localTaskId: "t1", kind: "chat" }],
  devices: [
    { deviceName: "KJ-WIN", platform: "win32", online: false, agents: [{ name: "Molt", provider: "Codex", status: "waiting" }] },
    { deviceName: "KJ <MBP>", platform: "darwin", online: true, agents: [{ name: "Thor", provider: "Claude", status: "working" }] },
  ],
  local: { localWsPath: "/Users/kj/ws" },
};
html = renderSpaceSidebar({ spaceDetail: detail, activeSpaceChannelId: "ch", settings: {}, data: {} });
assert.match(html, /role="menuitem" data-act="open-members" data-id="ch"/);
assert.match(html, /<button type="button" class="sb-row sb-agent-row is-tall" data-act="space-agent" title="Thor · Claude · KJ &lt;MBP&gt; \(online\) · Running" data-size="short" data-agent="" data-name="Thor" data-device="KJ &lt;MBP&gt;"/);
// Blind user 3 #4: what it does, on the row itself (no hover).
assert.match(html, /<span class="sb-lbl">Thor<\/span><span class="sb-sub">Running<\/span>/);
assert.doesNotMatch(html, /class="sb-row[^"]*" data-act="open-members"/, "an agent row never opens #general (KJ)");
// An agent of this device opens its session.
{
  const mine = { ...detail, devices: [{ ...detail.devices[1], agents: [{ id: "s9", name: "Thor", provider: "Claude", status: "working" }] }] };
  const own = renderSpaceSidebar({ spaceDetail: mine, activeSpaceChannelId: "ch", settings: {}, data: { sessions: [{ id: "s9", name: "Thor", provider: "Claude", workspaceId: "w" }] } });
  assert.match(own, /class="sb-row sb-agent-row is-muted is-tall" data-act="session" data-id="s9"/, "not running: dimmed");
  // A mirrored remote session with the same id is not "this device".
  const mirrored = renderSpaceSidebar({ spaceDetail: mine, activeSpaceChannelId: "ch", settings: {}, data: { sessions: [{ id: "s9", name: "Thor", provider: "Claude", roomPeer: { device: "x" } }] } });
  assert.match(mirrored, /data-act="space-agent" title="Thor/);
}
assert.match(html, /title="Molt · Codex · KJ-WIN \(offline\) · Offline · device offline"/, "the same status words as every other place");
assert.ok(html.indexOf("Thor") < html.indexOf("Molt"), "online devices first");
assert.match(html, /data-presence="working"/);
assert.match(html, /data-presence="offline"/);
assert.doesNotMatch(html, /sb-devices/);
// not joined anywhere: no Members button; agent rows still open the agent's profile
html = renderSpaceSidebar({ spaceDetail: { ...detail, localChannels: [] }, settings: {}, data: {} });
assert.doesNotMatch(html, /open-members/);
assert.match(html, /data-act="space-agent"/);

console.log("members-drawer: ok");

// ---------- follow-up 4: "Remove from channel" for stale members of other devices ----------
{
  assert.equal(MEMBER_LIVE_MS, 45_000, "same window as the relay's removal guard");
  const dev = (extra = {}) => ({ isThisDevice: false, online: false, ...extra });
  const ag = (extra = {}) => ({ id: "g1", inChannel: true, lastSeen: now - 60_000, ...extra });
  assert.equal(canRemove(ag(), dev(), now, "relay"), true);
  assert.equal(canRemove(ag({ lastSeen: now - 10_000 }), dev({ online: true }), now, "relay"), false, "live agent");
  assert.equal(canRemove(ag(), dev({ isThisDevice: true }), now, "relay"), false, "this device's own agents");
  assert.equal(canRemove(ag({ inChannel: false }), dev(), now, "relay"), false, "not in the channel");
  assert.equal(canRemove(ag({ id: "" }), dev(), now, "relay"), false, "no id");
  assert.equal(canRemove(ag(), dev(), now, "fallback"), false, "an old relay cannot remove members");

  // The mock's Old Laptop (Pi, last seen yesterday) gets the button; nothing live does.
  const drawerHtml = membersDrawer({ data: mock, error: "", loading: false, okAt: now }, ctx, now + 10_000);
  const removes = [...drawerHtml.matchAll(/data-act="member-remove"[^>]*data-name="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(removes, ["Pi"]);
  assert.match(drawerHtml, /aria-label="Remove Pi from #general"/);
  assert.match(drawerHtml, /data-act="members-mention" data-name="Pi"/, "the row still mentions on click");
  const thai = membersDrawer({ data: mock, error: "", loading: false, okAt: now }, ctx, now + 10_000, { th: true });
  assert.match(thai, /aria-label="นำ Pi ออกจาก #general"/);
  const evilData = { ...mock, devices: [{ ...mock.devices[3], deviceName: "<b>x</b>", agents: [{ ...mock.devices[3].agents[0], name: "<img src=x>" }] }] };
  const evilHtml = membersDrawer({ data: evilData, error: "", okAt: now }, ctx, now);
  assert.ok(!evilHtml.includes("<img src=x>") && !evilHtml.includes("<b>x</b>"), "relay values are escaped");

  // Confirm dialog: names the agent, device and channel; Cancel + a danger Remove.
  const head = (t) => `<h2>${String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;")}</h2>`; // like spaces.js head(): esc()
  const dialog = { type: "space-member-remove", spaceId: "sp", channelId: "ch", channelName: "general", sessionId: "g1", name: "Codex-MI", device: "KJCTs-MacBook-Air.local", lastSeen: now - 3 * 86_400_000 };
  let d = memberRemoveDialog({ dialog, settings: {} }, head, now);
  assert.match(d, /Remove Codex-MI from #general\?/);
  assert.match(d, /KJCTs-MacBook-Air\.local/);
  assert.match(d, /3 days ago/);
  assert.match(d, /data-act="close-modal"/);
  assert.match(d, /class="button danger" data-act="confirm-member-remove" data-id="g1"/);
  assert.match(d, /id="modal-error"/);
  d = memberRemoveDialog({ dialog: { ...dialog, name: "<script>", device: "<i>" }, settings: { language: "th" } }, head, now);
  assert.ok(!d.includes("<script>") && !d.includes("<i>"));
  assert.match(d, /นำออก/);
}
console.log("PASS members drawer: remove a stale member");

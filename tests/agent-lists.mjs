// Compact agent lists (ui/agent-lists.js): "At the table" sizes and fold, the "In this channel" strip.
import assert from "node:assert/strict";
const { agentListPrefs, saveAgentListPrefs, rowDetail, onlineFirst, tableHead, channelStrip } = await import("../ui/agent-lists.js");
const { renderSpaceSidebar } = await import("../ui/spaces.js");

const box = (start) => { const m = new Map(start ? [["century-agent-lists", start]] : []); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) }; };

// Choices are kept on this device; anything unreadable falls back to the defaults.
const store = box();
assert.deepEqual(agentListPrefs(store), { size: "short", folded: false, strip: "row" });
saveAgentListPrefs({ size: "full" }, store);
saveAgentListPrefs({ strip: "cards", folded: true }, store);
assert.deepEqual(agentListPrefs(store), { size: "full", folded: true, strip: "cards" });
for (const bad of ["{", "null", '{"size":"huge","strip":7,"folded":"yes"}'])
  assert.deepEqual(agentListPrefs(box(bad)), { size: "short", folded: false, strip: "row" });
assert.deepEqual(agentListPrefs({ getItem() { throw new Error("blocked"); } }), { size: "short", folded: false, strip: "row" });

// What each size says.
const call = { state: "ready", activity: "listening", words: "On call · waiting for messages", label: "On call · waiting for messages" };
const agent = { lastActiveAt: Date.now() - 120_000 };
assert.deepEqual(rowDetail("names", call, agent, false), { sub: "", device: false });
assert.deepEqual(rowDetail("short", call, agent, false), { sub: "On call", device: false });
assert.match(rowDetail("medium", call, agent, false).sub, /^On call · 2/);
const full = rowDetail("full", call, agent, false);
assert.match(full.sub, /^On call · waiting for messages · active 2/);
assert.equal(full.device, true);
assert.equal(rowDetail("short", { state: "working", activity: "card", words: "Working on #12 Fix a · b" }, {}, false).sub, "Working on #12 Fix a · b", "a card title is never cut at its own dot");

// Online first, else the order given.
assert.deepEqual(onlineFirst(["a-", "b", "c-", "d"], (x) => ({ state: x.endsWith("-") ? "offline" : "ready" })), ["b", "d", "a-", "c-"]);

// Heading: the size menu holds Members and Refresh; folded, only the count.
let head = tableHead("At the table", { size: "medium", folded: false }, 2, "ch");
assert.match(head, /data-act="ar-table" aria-expanded="true"/);
assert.match(head, /aria-checked="true" data-act="ar-size" data-id="medium"/);
assert.equal((head.match(/data-act="ar-size"/g) || []).length, 4);
assert.match(head, /data-act="open-members" data-id="ch"/);
assert.match(head, /data-act="refresh-space"/);
assert.doesNotMatch(tableHead("At the table", { size: "short", folded: false }, 2, ""), /open-members/, "no Members before a channel is joined");
head = tableHead("At the table", { size: "medium", folded: true }, 2, "ch");
assert.match(head, /aria-expanded="false"[\s\S]*2 online/);
assert.doesNotMatch(head, /ar-size/);

// The strip.
const on = { id: "a", name: "Crab <x>", provider: "Claude", status: "working" };
const ready = { id: "b", name: "Hussle", provider: "Codex", status: "waiting" };
const off = { id: "c", name: "Cutter", provider: "Codex", status: "offline", branch: "feat/x" };
const devices = [{ deviceName: "SAM-WIN", agents: [{ id: "c" }] }, { deviceName: "KJ-MBP", agents: [{ id: "a" }, { id: "b" }] }];
const strip = (over = {}) => channelStrip({ taskId: "t", members: [off, on, ready], attention: new Map(), devices, role: () => "", prefs: { strip: "row" }, ...over });
let html = strip();
assert.match(html, /data-act="session" data-id="a" title="Crab &lt;x&gt; · /);
assert.doesNotMatch(html, /<x>/);
assert.match(html, /<summary>1 offline/);
assert.ok(html.indexOf('data-id="a"') < html.indexOf("1 offline") && html.indexOf("1 offline") < html.indexOf('data-id="c"'), "an offline agent is only behind the count");
assert.match(html, /data-id="c" title="Cutter · [^"]*SAM-WIN · feat\/x"/);
assert.match(html, /data-act="manage-members" data-id="t"/);
assert.doesNotMatch(strip({ members: [on] }), /offline/);
html = strip({ prefs: { strip: "closed" } });
assert.match(html, /In this channel · 2 online/);
assert.doesNotMatch(html, /data-act="session"/);
html = strip({ prefs: { strip: "cards" } });
assert.equal((html.match(/class="ar-card(?: is-off)?"/g) || []).length, 3);
assert.match(html, /class="ar-card is-off" data-act="session" data-id="c"/);
assert.match(html, /Offline · SAM-WIN/);
assert.match(html, /Show less/);
// Waiting on you stays visible: amber dot, and an outline when its terminal asks.
html = strip({ members: [{ ...ready, terminalAttention: "approve?" }] });
assert.match(html, /ar-chip has-attention/);
assert.match(html, /data-presence="needs"/);
// An offline agent whose question waits stays behind the count, as in the sidebar.
html = strip({ members: [on, off], attention: new Map([["c", { kind: "input", row: { status: "open" } }]]) });
assert.match(html, /<summary>1 offline/);
assert.match(strip({ members: [on, off], attention: new Map([["c", { kind: "input", row: { status: "open" } }]]), prefs: { strip: "closed" } }), /1 online/);

// In the sidebar: an offline agent of an online device comes after the online ones.
const detail = { space: { id: "sp", name: "S" }, channels: [{ id: "ch", name: "general", kind: "chat" }], localChannels: [{ channelId: "ch", localTaskId: "t1", kind: "chat" }],
  devices: [{ deviceName: "Mac", online: true, agents: [{ name: "Sleepy", provider: "Codex", status: "offline" }, { name: "Awake", provider: "Claude", status: "working" }] }] };
html = renderSpaceSidebar({ spaceDetail: detail, activeSpaceChannelId: "ch", settings: {}, data: {} });
assert.ok(html.indexOf(">Awake<") < html.indexOf(">Sleepy<"));
assert.match(html, /class="sb-row sb-agent-row is-muted is-tall"[^>]*Sleepy/);
console.log("agent-lists ok");

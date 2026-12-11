// Blind user 2: Space colour and initials on the rail, rename / channel changes reaching every
// derived text (tooltip, rail menu, brief), and a clearly "left" Space after Leave.
// Pure renders, no DOM. Run: node tests/ux-user2-space.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  iconIsAuto, iconChange, spaceSummary, mergeSpaceSummary, spaceBrief, isLeftHere, spaceLeftPage,
  spaceSettingsPage, spaceAdminDialog, leaveProjectName,
} from "../ui/space-admin.js";
import { renderServerRail, renderSpaceSidebar, renderSpaceStage } from "../ui/spaces.js";
import { spaceMenuItems } from "../ui/place-menu.js";
import { platformLabel, thisDeviceLabel } from "../ui/members.js";

const evil = "<img src=x onerror=1>";
const SP = "sp1";

// ---- #9 initials follow a rename (an icon equal to the name's initials is automatic)
const siam = { id: SP, name: "Siam Dev", icon: "SD", color: "coral" };
assert.ok(iconIsAuto(siam));
assert.ok(!iconIsAuto({ name: "Siam Dev", icon: "🚀" }));
assert.equal(iconChange(siam, "", "Siam Team"), "", "rename with an automatic icon asks the relay for new initials");
assert.equal(iconChange(siam, "", "Siam Dev"), undefined, "nothing changed, nothing sent");
assert.equal(iconChange(siam, "", "Siam Devs"), undefined, "same initials: nothing sent");
assert.equal(iconChange(siam, "sd", "Siam Team"), "SD", "typed letters stay put over a rename");
assert.equal(iconChange({ ...siam, icon: "🚀" }, "🚀", "Siam Team"), undefined, "a typed icon stays");
assert.equal(iconChange({ ...siam, icon: "🚀" }, "", "Siam Dev"), "", "clearing a typed icon goes back to initials");
let html = spaceSettingsPage({ settings: {}, data: {} }, { space: siam, channels: [], devices: [], spaceEdit: 1, spaceDelete: 1 });
assert.match(html, /name="icon" maxlength="3" autocomplete="off" value="" placeholder="SD"/, "an automatic icon shows as an empty field");
assert.match(html, /class="sa-tile" data-color="coral"/);

// ---- #9 every detail read updates the Space list entry (rail tooltip, menu title, count)
const detail = {
  space: { id: SP, name: "Siam Team", icon: "ST", color: "sky", pinnedBrief: 'Space "Siam Dev" · Workspace layout: ./siam-dev-ws/', wsFolderName: "siam-dev-ws" },
  channels: [{ id: "c1", name: "general", kind: "chat" }, { id: "c2", name: "dev", kind: "chat" }, { id: "c3", name: "old", kind: "chat", archived: true }, { id: "c4", name: "task-board", kind: "board" }],
  local: { spaceId: SP, workspaceId: "w1", localWsPath: "/Users/kj/ws/siam-dev-ws" },
  localChannels: [{ channelId: "c1", kind: "chat", localTaskId: "t1" }],
  devices: [
    { deviceName: "Mac", platform: "darwin", online: true, agents: [{ id: "a-mac", name: "Claude-SD", provider: "Claude", status: "ready" }] },
    { deviceName: "PC", platform: "win32", online: true, agents: [{ id: "a-pc", name: "WinBot", provider: "Codex", status: "ready" }] },
  ],
  spaceEdit: 1, spaceDelete: 1,
};
assert.deepEqual(spaceSummary(detail), { id: SP, name: "Siam Team", icon: "ST", color: "sky", description: undefined, channelCount: 3 });
const list = [{ id: SP, name: "Siam Dev", icon: "SD", color: "coral", channelCount: 6, onlineDevices: 2 }, { id: "sp2", name: "Other" }];
const merged = mergeSpaceSummary(list, detail);
assert.notEqual(merged, list);
assert.deepEqual(merged[0], { id: SP, name: "Siam Team", icon: "ST", color: "sky", channelCount: 3, onlineDevices: 2 });
assert.equal(merged[1], list[1]);
assert.equal(mergeSpaceSummary(merged, detail), merged, "unchanged: the same array, no repaint");
assert.equal(mergeSpaceSummary(list, { space: { id: "nope", name: "x" } }), list);
// A PATCH answer (no channels) leaves the count alone.
assert.equal(mergeSpaceSummary(list, { space: { id: SP, name: "Siam Team", icon: "ST", color: "sky" } })[0].channelCount, 6);

// ---- #5 the rail tile carries the colour and the new letters; tooltip names the new name
const base = { settings: {}, data: { sessions: [] }, spacesLeft: [] };
html = renderServerRail({ ...base, activeSpaceId: SP, spacesList: merged });
assert.match(html, /class="server-pill is-active" data-act="select-space" data-id="sp1" data-color="sky" title="Siam Team · 3 channels/);
assert.match(html, /<span aria-hidden="true">ST<\/span>/);
assert.doesNotMatch(html, /Siam Dev/);
html = renderServerRail({ ...base, spacesList: [{ id: SP, name: evil, icon: "", color: "#f00", channelCount: 1 }] });
assert.ok(!html.includes(evil), "names are escaped");
assert.doesNotMatch(html, /data-color=/, "only the token colours");
assert.match(html, /· 1 channel"/);
assert.match(renderServerRail({ ...base, settings: { language: "th" }, spacesList: merged }), /Siam Team · 3 ห้อง/);
// The colour fills the tile (it was a 3 px line) and the open Space keeps it; tokens only.
const css = readFileSync(new URL("../ui/space-admin.css", import.meta.url), "utf8");
const block = css.slice(css.indexOf(".server-pill[data-color],"), css.indexOf("/* Blind user 2 (#6)"));
assert.match(block, /\.server-pill\[data-color\]\.is-active/);
assert.match(block, /background: var\(--sa-tint\)/);
assert.doesNotMatch(block, /#[0-9a-f]{3,8}\b|rgb\(|hsl\(/i, "tokens only");
assert.doesNotMatch(css, /inset 0 -3px 0 var\(--sa-tint\)/, "no thin line any more");

// ---- #9 the brief says the current name (relay before the fix kept the old one)
assert.equal(spaceBrief(detail.space), 'Space "Siam Team" · Workspace layout: ./siam-dev-ws/');
assert.equal(spaceBrief({ name: "X", pinnedBrief: "Our own words" }), "Our own words");
html = renderSpaceStage({ ...base, spaceDetail: detail, activeSpaceChannelId: "c2" });
assert.match(html, /Space &quot;Siam Team&quot;/);
assert.doesNotMatch(html, /Siam Dev&quot;/);

// ---- #6 Leave: dialog names the project that stays
const withWs = { ...base, spaceDetail: detail, data: { sessions: [], workspaces: [{ id: "w1", name: "siam-dev-ws " + evil }] } };
assert.equal(leaveProjectName(withWs, detail), "siam-dev-ws " + evil);
assert.equal(leaveProjectName({ data: {} }, detail), "siam-dev-ws", "the folder name when the project is unknown");
const head = (t) => `<h2>${String(t).replace(/</g, "&lt;")}</h2>`;
html = spaceAdminDialog({ ...withWs, dialog: { type: "space-admin-leave", spaceId: SP } }, head);
assert.match(html, /and the project <strong>siam-dev-ws &lt;img/, "says which project stays");
assert.match(html, /stays in Local on this computer/);
assert.doesNotMatch(html, /the Local project stays/);
assert.ok(!html.includes(evil));
html = spaceAdminDialog({ ...withWs, settings: { language: "th" }, dialog: { type: "space-admin-leave", spaceId: SP } }, head);
assert.match(html, /ยังอยู่ใน Local บนเครื่องนี้/);

// ---- #6 after Leave: tile dimmed "Left · Rejoin", page "You left", no channels, no own agents
const leftDetail = { ...detail, local: null, localChannels: [] };
const left = { ...base, spacesLeft: [SP], activeSpaceId: SP, spaceDetail: leftDetail, spacesList: merged,
  data: { sessions: [{ id: "a-pc", name: "WinBot", provider: "Codex", status: "ready" }], localSpaces: { spaces: [] } } };
assert.ok(isLeftHere(left, SP));
assert.ok(!isLeftHere({ ...left, spaceDetail: detail }, SP), "set up again: no longer left");
assert.ok(!isLeftHere({ ...left, data: { localSpaces: { spaces: [{ spaceId: SP }] } } }, SP));
assert.ok(!isLeftHere({ ...left, spacesLeft: [] }, SP));
html = renderServerRail(left);
assert.match(html, /class="server-pill is-active is-left"/);
assert.match(html, /title="Siam Team · Left on this device · Rejoin"/);
html = renderSpaceSidebar(left);
assert.doesNotMatch(html, /data-act="select-space-channel"/, "no channel list");
assert.doesNotMatch(html, />Join</, "no Join buttons");
assert.match(html, /data-act="open-space-onboard" data-id="sp1"[^>]*>Rejoin</);
assert.doesNotMatch(html, /WinBot/, "this device's agents are not at the table");
assert.match(html, /Claude-SD/, "the other devices' agents still are");
assert.match(renderSpaceSidebar({ ...left, settings: { language: "th" } }), /เข้าร่วมอีกครั้ง/);
html = renderSpaceStage(left);
assert.equal(html, spaceLeftPage(left, leftDetail));
assert.match(html, /You left Siam Team on this device/);
assert.match(html, /data-act="open-space-onboard" data-id="sp1"/);
assert.match(html, /Rejoin on this device/);
assert.match(renderSpaceStage({ ...left, settings: { language: "th" } }), /คุณออกจาก Siam Team บนเครื่องนี้แล้ว/);
assert.ok(!spaceLeftPage(left, { space: { id: SP, name: evil } }).includes(evil));
// Space settings still opens (Delete stays reachable).
assert.match(renderSpaceStage({ ...left, spaceSection: "settings" }), /data-act="sa-delete"/);
// The rail menu offers Rejoin, never "Leave Space…" again.
const menu = spaceMenuItems({ id: SP }, { left: true }).filter((x) => x !== "sep");
assert.ok(!menu.some((x) => /Leave/.test(x.label)));
assert.ok(menu.some((x) => x.act === "open-space-onboard" && /Rejoin/.test(x.label)));
assert.ok(menu.some((x) => x.data?.then === "delete"));
assert.ok(spaceMenuItems({ id: SP }, { left: true, th: true }).some((x) => x.label === "เข้าร่วมอีกครั้งบนเครื่องนี้…"));
assert.ok(spaceMenuItems({ id: SP }).some((x) => x.data?.then === "leave"), "a joined Space still offers Leave");

// ---- Platform labels: a real Windows device (win32 from room.rs platform_name) reads Windows / This PC
assert.equal(platformLabel("win32"), "Windows");
assert.equal(thisDeviceLabel("win32"), "This PC");
assert.equal(platformLabel("darwin"), "macOS");

console.log("ux-user2 Space colour, rename sync and Leave ok");

// Space and project management (space-admin.js, project-admin.js, place-menu.js), the Space-scoped
// Needs you (needs.js) and the @mention insert (members.js mentionEdit). Pure renders, no DOM.
import assert from "node:assert/strict";
import { spaceTools, spaceSettingsPage, spaceAdminDialog, spaceInitials, spaceColor, confirmMatches, localAgentSession, secretRows } from "../ui/space-admin.js";
import { projectAdminDialog, runningSessions, projectSpace } from "../ui/project-admin.js";
import { spaceMenuItems, projectMenuItems } from "../ui/place-menu.js";
import { needsScope, inScope } from "../ui/needs.js";
import { mentionEdit } from "../ui/members.js";
import { renderSpaceStage } from "../ui/spaces.js";

const evil = "<img src=x onerror=1>";
const detail = {
  space: { id: "sp1", name: "Century " + evil, icon: "", color: "jade", description: "d " + evil, wsFolderName: "cj-ws", settings: { doneIssue: "ask" } },
  channels: [{ id: "c1", name: "general", kind: "chat" }, { id: "c2", name: "share-resources", kind: "resources" }],
  local: { spaceId: "sp1", workspaceId: "ws1", localWsPath: "/Users/kj/ws/cj-ws" },
  localChannels: [{ channelId: "c1", kind: "chat", localTaskId: "t1" }],
  devices: [{ deviceName: "KJ-WIN " + evil, platform: "win32", online: true, agents: [{ id: "b3", name: "Cal", provider: "Claude", status: "working" }] }],
  secretKeys: ["OLD_KEY"],
  spaceEdit: 1, spaceDelete: 1, channelManage: 1, setupEdit: 1,
  files: [{ relPath: "docs/SETUP.md", content: "# Setup" }],
};
const s = (extra = {}) => ({ settings: {}, data: { teamRelay: { url: "https://r", hasSecret: true }, sessions: [] }, spaceDetail: detail, ...extra });

// ---- helpers
assert.equal(spaceInitials("Century Jang"), "CJ");
assert.equal(spaceInitials("century", ""), "CE");
assert.equal(spaceInitials("x", "abcd"), "ABC", "icon is at most 3 characters");
assert.equal(spaceColor("jade"), "jade");
assert.equal(spaceColor("#ff0000"), "", "only the token colours");
assert.ok(confirmMatches(" Century ", "Century"));
assert.ok(!confirmMatches("century", "Century"), "case matters, like the relay");
assert.ok(!confirmMatches("", ""));
assert.equal(localAgentSession({ data: { sessions: [{ id: "a" }] } }, { id: "a" })?.id, "a");
assert.equal(localAgentSession({ data: { sessions: [{ id: "a", roomPeer: {} }] } }, { id: "a" }), null, "a mirrored remote agent is not this device's");
assert.deepEqual(secretRows({}, detail).map((k) => k.keyName), ["OLD_KEY"], "names from the detail until the list loads");

// ---- A Space deleted on the relay: removed from this device only, name escaped, no detail needed
for (const language of ["en", "th"]) {
  const gone = spaceAdminDialog({ settings: { language }, data: {}, spaceDetail: null, dialog: { type: "space-admin-gone", spaceId: "sp9", spaceName: "Old " + evil } }, (t) => `<h2>${t.replace(/</g, "&lt;")}</h2>`);
  assert.match(gone, /data-act="sa-gone-confirm" data-id="sp9"/);
  assert.match(gone, /data-act="close-modal"/);
  assert.ok(!gone.includes(evil), "the Space name is escaped");
}

// ---- Tools & secrets: list, reveal / edit / delete per key, never a value, escaped
let html = spaceTools(s({ secrets: { sp1: { keys: [{ keyName: "GITHUB_TOKEN", updatedAt: Date.now() - 60_000 }, { keyName: evil, updatedAt: 0 }] } } }), detail);
for (const act of ["sa-secret-reveal", "sa-secret-edit", "sa-secret-delete"]) assert.match(html, new RegExp(`data-act="${act}" data-id="GITHUB_TOKEN"`));
assert.match(html, /CENTURY_RELAY_SECRET/);
assert.match(html, /data-act="settings-page" data-id="relay"/);
assert.match(html, /data-form="space-secret-set" data-space="sp1"/, "the add form keeps its form name");
assert.ok(!html.includes(evil), "key names are escaped");
assert.ok(!/value="[^"]+"/.test(html.replace(/value=""/g, "")), "no secret value in the page");
html = spaceTools(s({ secrets: { sp1: { keys: [{ keyName: "GITHUB_TOKEN", updatedAt: 0 }] } }, secretEdit: { spaceId: "sp1", keyName: "GITHUB_TOKEN" } }), detail);
assert.match(html, /data-form="sa-secret-save" data-space="sp1" data-key="GITHUB_TOKEN"/);
assert.match(html, /type="password"/);
html = spaceTools(s({ settings: { language: "th" }, secrets: { sp1: { keys: [] } } }), detail);
assert.match(html, /เครื่องมือและความลับ/);
assert.match(html, /ยังไม่มีคีย์/);
// The provider status renderer never needs a value, even for a manual check.
const providerKey = (outcome, language = "en") => spaceTools(s({
  settings: { language }, secrets: { sp1: { keys: [{ keyName: "MODEL_KEY", value: "invented",
    check: { provider:"Agy", agents:[evil, "Kite"], router:true, outcome, at:outcome === "unchecked" ? 0 : Date.now() }
  }] } }
}), detail);
for (const [result, reason] of [["ok","Works"],["refused","refused this key"],["offline","reach the provider"],
    ["limited","Too many requests"],["redirect","redirected"],["unchecked","Not checked yet"],["conflict","separate key"]]) {
  const page = providerKey(result);
  assert.ok(page.includes(reason),result);
  assert.match(page,/data-act="sa-secret-check" data-id="MODEL_KEY"/);
  assert.match(page,/Kite, Message router/);
  assert.match(page,/Gemini mode/);
  assert.doesNotMatch(page,/invented|sa-secret-reveal|<img src=x/);
}
assert.match(providerKey("refused","th"),/ผู้ให้บริการปฏิเสธคีย์นี้/);
assert.match(providerKey("offline","th"),/ติดต่อผู้ให้บริการไม่ได้/);
// The Space stage routes the section pages.
assert.match(renderSpaceStage(s({ spaceSection: "tools", activeSpaceChannelId: "c2" })), /data-section="tools"/);
assert.match(renderSpaceStage(s({ spaceSection: "settings", activeSpaceChannelId: "c2" })), /data-section="settings"/);

// ---- Space settings: edit form, members, channels, notifications, leave / delete; old relay disables
html = spaceSettingsPage(s(), detail);
assert.match(html, /data-form="sa-space-save" data-space="sp1"/);
assert.match(html, /name="color" value="jade" checked/);
for (const act of ["open-members", "chan-manage", "open-space-add-channel", "sa-mute-all", "aw-space-settings", "open-space-onboard", "project-reveal", "sa-leave", "sa-delete"]) assert.match(html, new RegExp(`data-act="${act}"`), act);
assert.match(html, /id="sa-setup"/);
assert.match(html, /Space setup/);
assert.match(html, /data-act="se-file-save"/);
assert.match(html, /data-act="se-ch-add"/);
assert.match(html, /data-act="se-brief-save"/);
assert.match(html, /data-act="se-key-add"/);
assert.match(html, /data-act="se-folder-add"/);
assert.ok(html.indexOf('id="sa-setup"') < html.indexOf('id="sa-device"'), "Space setup sits above This device");
assert.ok(!html.includes(evil), "relay values are escaped");
assert.doesNotMatch(html, /data-act="sa-delete" data-id="sp1" disabled/);
html = spaceSettingsPage(s(), { ...detail, spaceEdit: 0, spaceDelete: 0 });
assert.match(html, /data-act="sa-delete" data-id="sp1" disabled/, "an old relay cannot delete");
assert.match(html, /name="name" required maxlength="80" autocomplete="off" value="[^"]*" disabled/);
assert.match(html, /Update the relay/);
html = spaceSettingsPage(s(), { ...detail, local: null });
assert.match(html, /data-act="sa-leave" data-id="sp1" disabled/, "Leave needs a setup on this device");
html = spaceSettingsPage(s({ settings: { language: "th" } }), detail);
assert.match(html, /ออกจาก Space/);
assert.match(html, /ลบ Space/);
assert.match(html, /การตั้งค่า Space/);

// ---- dialogs
const head = (t) => `<h2>${String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;")}</h2>`;
html = spaceAdminDialog(s({ dialog: { type: "space-admin-reveal", spaceId: "sp1", keyName: "K", value: null } }), head);
assert.match(html, /data-act="sa-secret-reveal-confirm" data-id="K"/, "reveal asks first");
assert.doesNotMatch(html, /readonly/);
html = spaceAdminDialog(s({ dialog: { type: "space-admin-reveal", spaceId: "sp1", keyName: "K", value: "v<1>" } }), head);
assert.match(html, /readonly value="v&lt;1&gt;"/);
html = spaceAdminDialog(s({ dialog: { type: "space-admin-secret-delete", spaceId: "sp1", keyName: "K" } }), head);
assert.match(html, /class="button danger" data-act="sa-secret-delete-confirm" data-id="K"/);
html = spaceAdminDialog(s({ dialog: { type: "space-admin-leave", spaceId: "sp1" } }), head);
assert.match(html, /data-act="sa-leave-confirm"/);
assert.match(html, /cj-ws/, "names the folder that stays");
html = spaceAdminDialog(s({ dialog: { type: "space-admin-delete", spaceId: "sp1", spaceName: detail.space.name } }), head);
assert.match(html, /data-form="sa-delete" data-space="sp1"/);
assert.match(html, /type="submit" class="button danger" disabled/, "Delete stays off until the name is typed");
assert.ok(!html.includes(evil));
html = spaceAdminDialog(s({ dialog: { type: "space-admin-agent", spaceId: "sp1", agentId: "b3", name: "Cal", device: detail.devices[0].deviceName } }), head);
assert.match(html, /data-act="sa-agent-mention" data-id="c1" data-name="Cal"/);
assert.match(html, /data-act="open-members" data-id="c1"/);
assert.doesNotMatch(html, /data-act="session"/, "a remote agent has no local session");
html = spaceAdminDialog(s({ data: { sessions: [{ id: "b3", name: "Cal" }] }, dialog: { type: "space-admin-agent", spaceId: "sp1", agentId: "b3", name: "Cal", device: detail.devices[0].deviceName } }), head);
assert.match(html, /data-act="session" data-leave="1" data-id="b3"/, "blind user 3 #2: Open session is the one control that leaves the Space");

// ---- projects
const data = {
  workspaces: [{ id: "w1", name: "API", path: "/p/api" }, { id: "w2", name: "Space folder", path: "/p/sp" }, { id: "w3", name: "Sample", sample: 1 }],
  sessions: [{ id: "a", workspaceId: "w1", name: "Jackal", provider: "Codex", status: "working", mode: "managed", runId: "r1" }, { id: "b", workspaceId: "w1", name: "Kite", provider: "Claude", status: "idle", mode: "linked" }],
  localSpaces: { spaces: [{ spaceId: "sp1", name: "Century", workspaceId: "w2" }] },
};
assert.deepEqual(runningSessions(data, "w1").map((x) => x.id), ["a"]);
assert.equal(projectSpace(data, "w2")?.spaceId, "sp1");
html = projectAdminDialog({ settings: {}, data, dialog: { type: "pa-remove", id: "w1" } });
assert.match(html, /data-act="pa-remove-confirm" data-id="w1" disabled/, "refused while a session runs");
assert.match(html, /data-act="pa-stop-runs" data-id="w1"/, "offers to stop the run");
html = projectAdminDialog({ settings: {}, data, dialog: { type: "pa-remove", id: "w2" } });
assert.match(html, /Leave the Space first/);
assert.match(html, /pa-remove-confirm" data-id="w2" disabled/);
html = projectAdminDialog({ settings: {}, data: { ...data, sessions: [] }, dialog: { type: "pa-remove", id: "w1" } });
assert.doesNotMatch(html, /pa-remove-confirm" data-id="w1" disabled/);
assert.match(html, /stay on disk/);
html = projectAdminDialog({ settings: { language: "th" }, data, dialog: { type: "pa-rename", id: "w1" } });
assert.match(html, /data-form="pa-rename" data-id="w1"/);
assert.match(html, /เปลี่ยนชื่อ/);
const pm = projectMenuItems(data.workspaces[0], { mac: true }).filter((x) => x !== "sep");
assert.deepEqual(pm.map((x) => x.act), ["switch-workspace", "project-board", "project-rename", "project-reveal", "project-remove"]);
assert.equal(pm.find((x) => x.act === "project-reveal").label, "Reveal in Finder");
assert.equal(projectMenuItems(data.workspaces[0], { mac: false }).find((x) => x.act === "project-reveal").label, "Show in Explorer");
assert.ok(projectMenuItems(data.workspaces[2]).find((x) => x.act === "project-remove").disabled, "the sample stays");
const sm = spaceMenuItems({ id: "sp1" }).filter((x) => x !== "sep");
assert.deepEqual(sm.map((x) => x.act), ["select-space", "space-settings", "space-tools", "space-needs", "open-space-onboard", "space-settings", "space-settings"]);
assert.deepEqual(sm.slice(-2).map((x) => x.data.then), ["leave", "delete"]);

// ---- Needs you in one Space: its folder and its channel cards only
const st = { activeSpaceId: "sp1", needsSpace: "sp1", data: { localSpaces: { spaces: [{ spaceId: "sp1", workspaceId: "w2", name: "Century" }], channels: [{ spaceId: "sp1", localTaskId: "t9" }] } } };
const scope = needsScope(st);
assert.equal(scope.workspaceId, "w2");
assert.ok(inScope(scope, { project: { id: "w2" } }));
assert.ok(inScope(scope, { project: { id: "w1" }, task: { id: "t9" } }));
assert.ok(!inScope(scope, { project: { id: "w1" }, task: { id: "t1" } }));
assert.equal(needsScope({ ...st, activeSpaceId: "" }), null, "only while that Space is open");
assert.ok(inScope(null, { project: { id: "w1" } }), "every place without a scope");

// ---- @mentions are inserted once (KJ: "@Cal @Cal")
const m = (v, at, name) => mentionEdit(v, at, at, name).value;
assert.equal(m("hi @Ca", 6, "Cal"), "hi @Cal ");
assert.equal(m("hi @Cal", 7, "Cal"), "hi @Cal ", "a typed @Cal is completed, not doubled");
assert.equal(m("hi @Cal ", 8, "Cal"), "hi @Cal ", "an @Cal right before the caret is not added again");
assert.equal(m("hi", 2, "Cal"), "hi @Cal ");
assert.equal(m("", 0, "Cal"), "@Cal ");
assert.equal(m("hi @Cal · Win", 7, "Cal · Win"), "hi @Cal · Win ", "names with spaces");
assert.equal(m("ask @Cal and", 12, "Cal"), "ask @Cal and @Cal ", "a second mention later in the text is the user's choice");
console.log("space-admin: ok");
assert.match(providerKey("custom"),/Test this key with its server/);
assert.doesNotMatch(providerKey("custom"),/sa-secret-reveal|sa-secret-check/);

// Editable Space setup (ui/setup-edit.js, docs/team/2026-12-11-loki-editable-setup.md): every
// part of "Set up <Space> on this Mac" can be added, edited and deleted; each section says
// whether it applies to everyone in the Space or only this device; a second device confirms
// Space-wide changes; new Spaces start from a template. Renders and behaviour, no DOM.
import assert from "node:assert/strict";

const handlers = { click: [], input: [], change: [] };
const errorRegion = { hidden: true, textContent: "" };
globalThis.document = {
  addEventListener: (type, fn) => handlers[type]?.push(fn),
  getElementById: (id) => (id === "modal-error" ? errorRegion : id === "modal" ? { open: true } : null),
  querySelector: () => null,
  querySelectorAll: () => [],
};
globalThis.requestAnimationFrame = (fn) => { fn(); return 0; };
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };

const se = await import("../ui/setup-edit.js");
const { renderSpaceDialog } = await import("../ui/spaces.js");
const { welcomePage } = await import("../ui/first-run.js");

const EMOJI = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B50}\u{2705}]/u;

// ---------- what the Space has ----------
const blueprint = {
  folders: ["docs", "rules", "share-resources", "design"],
  credentials: [
    { key: "CENTURY_RELAY_SECRET", scope: "relay", required: true },
    { key: "GH_TOKEN", scope: "PR bot <b>", required: true },
    { key: "SENTRY_DSN", scope: "", required: false },
  ],
};
const detail = {
  setupEdit: 1, channelManage: 1,
  space: { id: "sp1", name: "Crew <x>", icon: "CR", wsFolderName: "crew-ws", pinnedBrief: "Read <rules>.", blueprint },
  channels: [
    { id: "c1", name: "onboarding", kind: "chat", topic: "Start <here>" },
    { id: "c2", name: "news", kind: "chat", topic: "" },
    { id: "c3", name: "task-board", kind: "board" },
  ],
  files: [{ relPath: "rules/AGENTS.md", content: "# Agents <x>" }, { relPath: "share-resources/space-manifest.json", content: "{\"a\":1}" }],
  devices: [{ deviceName: "Mac A", agents: [] }],
  secretKeys: [],
};
assert.deepEqual(se.layoutOf(detail), ["docs", "rules", "share-resources", "design"]);
assert.deepEqual(se.layoutOf({ space: {} }), ["repos", "docs", "rules", "share-resources"], "an older Space: the four defaults");
assert.deepEqual(se.requiredKeysOf(detail), [
  { key: "GH_TOKEN", description: "PR bot <b>", required: true },
  { key: "SENTRY_DSN", description: "", required: false },
], "the relay key is not a Space key; scope is the description");
assert.deepEqual(se.missingKeys(se.requiredKeysOf(detail), []).map((k) => k.key), ["GH_TOKEN"], "optional keys never count as missing");
assert.deepEqual(se.missingKeys(se.requiredKeysOf(detail), ["GH_TOKEN"]), []);
assert.equal(se.othersSetUp(detail, "Mac A"), false, "the first device edits without asking");
assert.equal(se.othersSetUp(detail, "Mac B"), true, "a second device confirms Space-wide edits");
assert.deepEqual(se.chatChannels({ channels: [...detail.channels, { id: "c9", name: "old", kind: "chat", archived: true }] }).map((c) => c.id), ["c1", "c2"]);

// ---------- checks ----------
assert.equal(se.folderError("design-assets", []), "");
for (const bad of ["Design", ".git", "a/b", "con", "", "x".repeat(41)]) assert.ok(se.folderError(bad, []), bad);
assert.match(se.folderError("docs", ["docs"]), /already/);
assert.equal(se.folderError("docs", ["docs"], false, "docs"), "", "renaming to itself");
assert.equal(se.keyError("OPENAI_API_KEY", []), "");
assert.match(se.keyError("openai", []), /capital letters/);
assert.match(se.keyError("CENTURY_RELAY_SECRET", []), /relay connection/);
assert.match(se.keyError("GH_TOKEN", se.requiredKeysOf(detail)), /already/);
assert.match(se.keyError("lower", [], true), /ตัวพิมพ์ใหญ่/, "Thai");
assert.deepEqual(se.newFilePath("docs", "notes/PLAN.md", detail.files), { relPath: "docs/notes/PLAN.md" });
assert.match(se.newFilePath("repos", "x.md", []).error, /docs\/, rules\/ or share-resources/);
for (const bad of ["../x.md", ".env", "a/.git/x", "x.", "con.md", "", "a//b"]) assert.ok(se.newFilePath("docs", bad, []).error, bad);
assert.match(se.newFilePath("rules", "AGENTS.md", detail.files).error, /already/);
assert.equal(se.fileError("share-resources/space-manifest.json", "{\"ok\":true}"), "");
assert.match(se.fileError("share-resources/space-manifest.json", "{ broken"), /Not valid JSON/);
assert.match(se.fileError("share-resources/space-manifest.json", "{", true), /JSON ไม่ถูกต้อง/);
assert.equal(se.fileError("docs/A.md", "{ not json is fine in markdown"), "");
assert.match(se.fileError("docs/A.md", "x".repeat(512 * 1024 + 1)), /512 KiB/, "the #36 size cap");

// ---------- templates ----------
assert.deepEqual(se.templateChannels(se.templateDraft("dev")).channels.map((c) => c.name), ["general", "dev", "reviews"]);
assert.deepEqual(se.templateChannels(se.templateDraft("product")).channels.map((c) => c.name), ["general", "roadmap", "feedback"]);
const blank = se.templateDraft("blank");
assert.match(se.templateChannels(blank).error, /at least one/, "Blank: one channel you name");
blank.channels[0].name = "onboarding";
blank.channels.push({ name: "news", topic: "" });
assert.deepEqual(se.templateChannels(blank).channels, [{ name: "onboarding", topic: "" }, { name: "news", topic: "" }], "no #general forced");
assert.match(se.templateChannels({ channels: [{ name: "dev" }, { name: "Dev" }] }).error, /twice/);
assert.match(se.templateChannels({ channels: [{ name: "issues" }] }).error, /work room/);
assert.match(se.templateChannels({ channels: Array.from({ length: 11 }, (_, i) => ({ name: "c" + i })) }).error, /10/);
// A relay from before templates made #general and #dev-macos-win: brought to the template.
const calls = [];
const fake = async (op, p) => { calls.push([op, p]); return {}; };
const oldRes = { space: { id: "s9" }, channels: [{ id: "g", name: "general", kind: "chat" }, { id: "d", name: "dev-macos-win", kind: "chat" }, { id: "b", name: "task-board", kind: "board" }] };
assert.deepEqual(await se.reconcileTemplate(fake, oldRes, [{ name: "onboarding", topic: "" }, { name: "news", topic: "" }]), { added: ["onboarding", "news"], removed: ["general", "dev-macos-win"] });
assert.deepEqual(calls.map(([op, p]) => `${op}:${p.name || p.confirm}`), [
  "desktop.spaceCreateChannel:onboarding", "desktop.spaceCreateChannel:news",
  "desktop.spaceChannelDelete:general", "desktop.spaceChannelDelete:dev-macos-win",
], "the template's channels exist before the defaults go (a Space keeps one chat channel)");
calls.length = 0;
await se.reconcileTemplate(fake, { ...oldRes, templateChannels: 1 }, [{ name: "news" }]);
assert.equal(calls.length, 0, "a current relay made them already");

// ---------- the create forms show the template picker ----------
const ready = { url: "https://r", hasSecret: true };
const dialog = renderSpaceDialog({ dialog: { type: "space-create" }, data: { teamRelay: ready }, spacesList: [], settings: {}, spaceTemplate: { id: "blank", channels: [{ name: "<onboarding>", topic: "" }, { name: "news", topic: "" }] } });
assert.match(dialog, /data-tpl-ch="0" value="&lt;onboarding&gt;"/, "typed names are escaped");
assert.match(dialog, /aria-checked="true" data-act="se-tpl-pick" data-id="blank"/);
assert.match(dialog, /data-act="se-tpl-remove" data-id="1"/);
assert.match(dialog, /data-act="se-tpl-add"/);
assert.match(renderSpaceDialog({ dialog: { type: "space-create" }, data: { teamRelay: ready }, spacesList: [], settings: { language: "th" } }), /ทีมพัฒนา/);

// ---------- the wizard: every step says where each part applies ----------
const data = { sessions: [], workspaces: [] };
const dlg = (extra = {}) => ({ type: "space-onboard", spaceId: "sp1", step: 1, detail, platform: "macos", defaultBase: "~/w", pathMode: "default", wsFolderName: "crew-ws",
  channelIds: { c1: true, c2: true }, tools: [{ name: "git", ok: true }], agentMode: "clean", provider: "Claude", agentName: "Claude-B", autoBrief: true,
  folderList: se.layoutOf(detail), localKeys: [], values: {}, fileDrafts: {}, fileMode: "edit", templates: [{ id: "dev-reviewer", name: "Dev reviewer", role: "Dev review", persona: "Careful." }],
  deviceName: "Mac B", othersSetUp: true, ...extra });
const render = (extra, lang) => renderSpaceDialog({ dialog: dlg(extra), data, settings: { language: lang || "en" } });
const scopes = (html) => [...html.matchAll(/data-scope="(space|device)" aria-labelledby="se-h-([a-z]+)"/g)].map((m) => `${m[2]}:${m[1]}`);
const s1 = render({ step: 1 }), s2 = render({ step: 2 }), s3 = render({ step: 3 }), s4 = render({ step: 4 });
assert.deepEqual(scopes(s1), ["where:device", "layout:space", "files:space"]);
assert.deepEqual(scopes(s2), ["channels:space", "join:device", "brief:space"]);
assert.deepEqual(scopes(s3), ["tools:device", "keys:space", "values:device"]);
assert.deepEqual(scopes(s4), ["profile:device"]);
for (const html of [s1, s2, s3]) {
  assert.match(html, /Applies to everyone in the Space/);
  assert.match(html, /Only this (Mac|PC)/);
}
// Step 1: folders (synced ones keep their names), files edited inline.
assert.match(s1, /<code>design\/<\/code>/);
assert.match(s1, /data-act="se-folder-rename" data-id="design"/);
assert.ok(!/data-act="se-folder-rename" data-id="docs"/.test(s1), "synced folders can't be renamed");
assert.match(s1, /data-act="se-folder-remove" data-id="docs"/, "...but can be removed (with a warning)");
assert.match(s1, /data-act="se-folder-add"/);
assert.match(s1, /<textarea class="se-editor mono" data-se-file="rules\/AGENTS.md"[^>]*># Agents &lt;x&gt;<\/textarea>/);
assert.match(s1, /data-act="se-file-mode" data-id="preview"/, "Markdown has a preview");
assert.match(s1, /data-act="se-file-delete" data-id="rules\/AGENTS.md"/);
assert.match(s1, /data-act="se-file-new"/);
const prev = render({ step: 1, fileMode: "preview", fileDrafts: { "rules/AGENTS.md": "# Title\n\n<script>x</script>" } });
assert.match(prev, /class="reader-markdown"><h1>Title<\/h1>/);
assert.ok(!/<script>x/.test(prev), "the preview never renders HTML from the file");
const json = render({ step: 1, previewFile: "share-resources/space-manifest.json", fileDrafts: { "share-resources/space-manifest.json": "{ nope" } });
assert.match(json, /se-check is-bad[^>]*>Not valid JSON/);
assert.ok(!/data-id="preview"/.test(json), "JSON has no Markdown preview");
const newFile = render({ step: 1, newFileOpen: true });
assert.match(newFile, /<option value="docs"[^>]*>docs\/<\/option>/);
assert.ok(!/<option value="repos"/.test(newFile), "new files only in synced folders");
// Step 2: channels CRUD + order, the join list for this device, the brief.
for (const act of ["se-ch-up", "se-ch-down", "se-ch-edit", "se-ch-delete"]) assert.match(s2, new RegExp(`data-act="${act}" data-id="c2"`));
assert.match(s2, /data-act="se-ch-up" data-id="c1"[^>]*disabled/, "the first can't move up");
assert.match(s2, /data-act="se-ch-add"/);
assert.match(s2, /Start &lt;here&gt;/);
assert.match(s2, /data-so-channel="c1" checked/);
assert.match(s2, /<textarea class="se-brief" data-so-input="briefDraft"[^>]*>Read &lt;rules&gt;.<\/textarea>/);
const one = render({ step: 2, detail: { ...detail, channels: [detail.channels[0]] } });
assert.match(one, /data-act="se-ch-delete" data-id="c1" title="A Space keeps at least one chat channel"[^>]*disabled/);
// Step 3: the Space's keys (names), this device's values, "1 key missing".
assert.match(s3, /<code>GH_TOKEN<\/code><small>PR bot &lt;b&gt;<\/small>/);
assert.match(s3, /data-act="se-key-edit" data-id="GH_TOKEN"/);
assert.match(s3, /data-act="se-key-delete" data-id="SENTRY_DSN"/);
assert.match(s3, /data-act="se-key-add"/);
assert.match(s3, /se-count is-warn" role="status">1 key missing/);
assert.match(s3, /type="password" data-se-val="GH_TOKEN"/);
const set = render({ step: 3, localKeys: ["GH_TOKEN", "LOCAL_ONLY"] });
assert.match(set, /Every required key is set/);
assert.match(set, /data-act="se-val-delete" data-id="GH_TOKEN"/);
assert.match(set, /<code>LOCAL_ONLY<\/code><small>Only on this device/, "a value kept only here is listed (and can be deleted)");
assert.match(render({ step: 3 }, "th"), /ยังขาด 1 คีย์/);
// Step 4: role and persona from the Agent profile templates; the summary names what's missing.
assert.match(s4, /data-se-select="apTemplate"/);
assert.match(s4, /<option value="dev-reviewer">Dev reviewer<\/option>/);
assert.match(s4, /data-so-input="apRole"/);
assert.match(s4, /1 key missing on this device: GH_TOKEN/);
assert.match(s4, /design/, "the summary lists the Space's folders");
assert.match(s4, /Post the pinned brief to #onboarding on first join/, "no #general: the first channel joined");
assert.match(render({ step: 4, apRole: "QA <lead>" }), /<dt>Role<\/dt><dd>QA &lt;lead&gt;<\/dd>/);
// A confirm waiting for a yes.
const waiting = render({ step: 2, confirm: { text: "Delete #news? <b>", yes: "Delete #news" } });
assert.match(waiting, /role="alertdialog"[^>]*>.*Delete #news\? &lt;b&gt;/s);
assert.match(waiting, /data-act="se-confirm-yes" data-se-yes>Delete #news</);
// An older relay: the layout applies to this device only, the brief and keys are read-only.
const old = { ...detail, setupEdit: undefined, channelManage: undefined };
const o1 = render({ step: 1, detail: old }), o2 = render({ step: 2, detail: old }), o3 = render({ step: 3, detail: old });
assert.deepEqual(scopes(o1), ["where:device", "layout:device", "files:space"]);
assert.match(o1, /can&#39;t share the layout yet/);
assert.ok(!/se-ch-delete/.test(o2), "no channel delete without the W2 routes");
assert.ok(!/data-so-input="briefDraft"/.test(o2));
assert.ok(!/se-key-add/.test(o3));
// Thai, no emoji.
const th = [1, 2, 3, 4].map((step) => render({ step }, "th"));
assert.match(th[0], /มีผลกับทุกคนใน Space/);
assert.match(th[0], /เฉพาะ (Mac|PC) เครื่องนี้/);
assert.match(th[1], /ห้องของ Space/);
assert.match(th[2], /คีย์ที่ Space นี้ต้องใช้/);
assert.match(th[3], /บทบาทและบุคลิก/);
for (const html of [s1, s2, s3, s4, ...th, o1, o2, o3, dialog]) assert.ok(!EMOJI.test(html), "no emoji");

// ---------- behaviour ----------
const state = { settings: {}, dialog: null };
const ops = [];
let detailNow = structuredClone(detail);
const answers = {
  "desktop.spaceDetail": () => structuredClone(detailNow),
  "desktop.spaceCreateChannel": (p) => { const ch = { id: "c-" + p.name, name: p.name, kind: "chat", topic: p.topic }; detailNow.channels.push(ch); return { channel: ch }; },
  "desktop.spaceChannelDelete": (p) => { detailNow.channels = detailNow.channels.filter((c) => c.id !== p.channelId); return { ok: true }; },
  "desktop.spaceChannelOrder": () => ({ ok: true }),
  "desktop.spaceChannelUpdate": () => ({ ok: true }),
  "desktop.spaceUpdate": (p) => { if (p.requiredKeys) detailNow.space.blueprint.credentials = [blueprint.credentials[0], ...p.requiredKeys.map((k) => ({ key: k.key, scope: k.description, required: k.required }))]; if (p.folders) detailNow.space.blueprint.folders = p.folders; if (p.pinnedBrief !== undefined) detailNow.space.pinnedBrief = p.pinnedBrief; return { ok: true }; },
  "desktop.spaceFileSave": () => ({ file: {} }),
  "desktop.spaceFileDelete": () => ({ ok: true }),
  "desktop.spaceSecretSet": (p) => { detailNow.secretKeys = [...new Set([...detailNow.secretKeys, p.keyName])]; return { configured: true }; },
  "desktop.spaceSecretDelete": (p) => { detailNow.secretKeys = detailNow.secretKeys.filter((k) => k !== p.keyName); return { deleted: true }; },
  "desktop.spaceSecretList": () => ({ keys: detailNow.secretKeys.map((keyName) => ({ keyName })) }),
};
const said = [];
se.installSetupEdit({
  state,
  invoke: async (op, p) => { ops.push([op, p]); if (!answers[op]) throw new Error("unexpected op " + op); return answers[op](p); },
  paint() {}, paintDialog() {}, announce: (t) => said.push(t), detailError: (e) => String(e?.message || e),
});
const click = async (act, id = "") => {
  const button = { dataset: { act, id }, disabled: false, isConnected: true, getAttribute: () => null, setAttribute() {}, removeAttribute() {} };
  errorRegion.hidden = true; errorRegion.textContent = "";
  for (const h of handlers.click) await h({ target: { closest: () => button }, preventDefault() {}, stopPropagation() {} });
  await new Promise((r) => setTimeout(r, 0));
};
const fire = (type, el) => { for (const h of handlers[type]) h({ target: el }); };
const opNames = () => ops.map(([op]) => op);

// A second device: every Space-wide change asks first, nothing is sent before yes.
let d = state.dialog = dlg({ detail: structuredClone(detail) });
d.newChannel = "Release Notes";
await click("se-ch-add");
assert.deepEqual(ops, [], "nothing sent before the confirm");
assert.match(d.confirm.text, /Add #release-notes for everyone\? This changes it for everyone in the Space\./);
await click("se-confirm-no");
assert.equal(d.confirm, null);
assert.deepEqual(ops, []);
await click("se-ch-add");
await click("se-confirm-yes");
assert.deepEqual(ops[0], ["desktop.spaceCreateChannel", { spaceId: "sp1", name: "Release Notes", kind: "chat", topic: "" }]);
assert.equal(ops[1][0], "desktop.spaceDetail", "the wizard shows the Space after the change");
assert.equal(d.channelIds["c-Release Notes"], true, "a channel added here is joined by default");
assert.equal(d.newChannel, "");

// The first device (nobody else set up): no confirm for edits; deletes still ask.
ops.length = 0;
detailNow = structuredClone(detail);
d = state.dialog = dlg({ detail: structuredClone(detail), othersSetUp: false, deviceName: "Mac A" });
d.newKey = "OPENAI_API_KEY"; d.newKeyDesc = "Review bot";
await click("se-key-add");
assert.deepEqual(ops[0], ["desktop.spaceUpdate", { spaceId: "sp1", requiredKeys: [
  { key: "GH_TOKEN", description: "PR bot <b>", required: true },
  { key: "SENTRY_DSN", description: "", required: false },
  { key: "OPENAI_API_KEY", description: "Review bot", required: true },
] }]);
assert.deepEqual(se.requiredKeysOf(d.detail).map((k) => k.key), ["GH_TOKEN", "SENTRY_DSN", "OPENAI_API_KEY"]);
ops.length = 0;
d.newKey = "bad key";
await click("se-key-add");
assert.equal(ops.length, 0);
assert.match(errorRegion.textContent, /capital letters/);
await click("se-key-delete", "SENTRY_DSN");
assert.deepEqual(ops[0][1].requiredKeys.map((k) => k.key), ["GH_TOKEN", "OPENAI_API_KEY"]);
ops.length = 0;
await click("se-ch-delete", "c2");
assert.deepEqual(ops, [], "a delete always asks");
assert.match(d.confirm.text, /Delete #news\?/);
await click("se-confirm-yes");
assert.deepEqual(ops[0], ["desktop.spaceChannelDelete", { spaceId: "sp1", channelId: "c2", confirm: "news" }]);
assert.equal(d.channelIds.c2, undefined);
ops.length = 0;
await click("se-ch-delete", "c1");
assert.match(errorRegion.textContent, /at least one chat channel/);
assert.deepEqual(ops, []);
d.detail = structuredClone(detail);
await click("se-ch-down", "c1");
assert.deepEqual(ops[0], ["desktop.spaceChannelOrder", { spaceId: "sp1", ids: ["c2", "c1", "c3"] }]);
ops.length = 0;
d.editChannel = "c1"; d.editChannelName = "Welcome"; d.editChannelTopic = "Start here";
await click("se-ch-save", "c1");
assert.deepEqual(ops[0], ["desktop.spaceChannelUpdate", { spaceId: "sp1", channelId: "c1", name: "Welcome", topic: "Start here" }]);
ops.length = 0;
// Folders: an extra folder is renamed; a synced folder warns before it goes.
d.renameFolder = "design"; d.renameFolderTo = "assets";
await click("se-folder-rename-save", "design");
assert.deepEqual(ops[0], ["desktop.spaceUpdate", { spaceId: "sp1", folders: ["docs", "rules", "share-resources", "assets"] }]);
ops.length = 0;
await click("se-folder-rename-save", "docs");
assert.match(errorRegion.textContent, /keep their names/);
await click("se-folder-remove", "rules");
assert.deepEqual(ops, []);
assert.match(d.confirm.text, /Sync relies on it/);
await click("se-confirm-yes");
assert.deepEqual(ops[0][1].folders, ["docs", "share-resources", "assets"]);
ops.length = 0;
d.newFolder = "Bad Name";
await click("se-folder-add");
assert.match(errorRegion.textContent, /lowercase/);
d.newFolder = "repos";
await click("se-folder-add");
assert.deepEqual(ops[0][1].folders, ["docs", "share-resources", "assets", "repos"], "repos/ can come back");
ops.length = 0;
// Files: edit, JSON check, create, delete.
fire("input", { dataset: { seFile: "share-resources/space-manifest.json" }, value: "{ broken" });
await click("se-file-save", "share-resources/space-manifest.json");
assert.match(errorRegion.textContent, /Not valid JSON/);
assert.deepEqual(ops, []);
fire("input", { dataset: { seFile: "rules/AGENTS.md" }, value: "# Agents\n\nPost in #onboarding." });
await click("se-file-save", "rules/AGENTS.md");
assert.deepEqual(ops[0], ["desktop.spaceFileSave", { spaceId: "sp1", relPath: "rules/AGENTS.md", content: "# Agents\n\nPost in #onboarding.", updatedBy: "You", baseVersion: 1 }]);
assert.equal(d.fileDrafts["rules/AGENTS.md"], undefined, "the draft is cleared once saved");
// Someone else saves while a draft is open: replacing theirs is asked first, even with questions off.
fire("input", { dataset: { seFile: "rules/AGENTS.md" }, value: "# Mine" });
const shared = d.detail.files.find((f) => f.relPath === "rules/AGENTS.md"), was = shared.version;
shared.version = (Number(was) || 1) + 4;
ops.length = 0;
await click("se-file-save", "rules/AGENTS.md");
assert.deepEqual(ops, [], "nothing is saved before the owner agrees");
await click("se-confirm-yes");
assert.equal(ops[0][1].baseVersion, shared.version);
assert.equal(d.fileBase["rules/AGENTS.md"], undefined);
shared.version = was;
ops.length = 0;
d.newFileOpen = true; d.newFileFolder = "docs"; d.newFileName = "PLAN.md";
await click("se-file-create");
assert.deepEqual(ops[0], ["desktop.spaceFileSave", { spaceId: "sp1", relPath: "docs/PLAN.md", content: "# PLAN\n\n", updatedBy: "You", baseVersion: 0 }]);
assert.equal(d.previewFile, "docs/PLAN.md");
ops.length = 0;
await click("se-file-delete", "rules/AGENTS.md");
await click("se-confirm-yes");
assert.deepEqual(ops[0], ["desktop.spaceFileDelete", { spaceId: "sp1", relPath: "rules/AGENTS.md" }]);
ops.length = 0;
// The brief.
d.briefDraft = "  Say hi in #onboarding.  ";
await click("se-brief-save");
assert.deepEqual(ops[0], ["desktop.spaceUpdate", { spaceId: "sp1", pinnedBrief: "Say hi in #onboarding." }]);
ops.length = 0;
// This device's values: never sent to the relay, only to the local store.
fire("input", { dataset: { seVal: "GH_TOKEN" }, value: "ghp_local" });
await click("se-val-save", "GH_TOKEN");
assert.deepEqual(ops[0], ["desktop.spaceSecretSet", { spaceId: "sp1", keyName: "GH_TOKEN", value: "ghp_local" }]);
assert.deepEqual(d.localKeys, ["GH_TOKEN"]);
assert.ok(!ops.some(([op, p]) => op === "desktop.spaceUpdate" && JSON.stringify(p).includes("ghp_local")));
await click("se-val-save", "OPENAI_API_KEY");
assert.match(errorRegion.textContent, /Type a value/);
ops.length = 0;
await click("se-val-delete", "GH_TOKEN");
assert.deepEqual(ops[0], ["desktop.spaceSecretDelete", { spaceId: "sp1", keyName: "GH_TOKEN" }]);
assert.deepEqual(d.localKeys, []);
// Step 4: picking a template fills role and persona.
fire("change", { dataset: { seSelect: "apTemplate" }, value: "dev-reviewer" });
assert.equal(d.apRole, "Dev review");
assert.equal(d.apPersona, "Careful.");
// An older relay: the layout changes on this device only (nothing sent).
ops.length = 0;
d = state.dialog = dlg({ detail: { ...structuredClone(detail), setupEdit: undefined }, othersSetUp: false });
d.newFolder = "design2";
await click("se-folder-add");
assert.deepEqual(ops, []);
assert.ok(d.folderList.includes("design2"));
// The template picker on the create forms.
state.dialog = { type: "space-create" };
await click("se-tpl-pick", "blank");
assert.deepEqual(state.spaceTemplate, { id: "blank", channels: [{ name: "", topic: "" }] });
fire("input", { dataset: { tplCh: "0" }, value: "onboarding" });
await click("se-tpl-add");
fire("input", { dataset: { tplCh: "1" }, value: "news" });
assert.deepEqual(se.templateChannels(state.spaceTemplate).channels.map((c) => c.name), ["onboarding", "news"]);
await click("se-tpl-remove", "0");
assert.deepEqual(state.spaceTemplate.channels.map((c) => c.name), ["news"]);

// ---------- UX user 3 (PR #47 findings) in the wizard ----------
const fr = await import("../ui/first-run.js");
assert.equal(fr.welcomeTitle("cloud", false, false), "Connect your Cloud Space");
assert.equal(fr.welcomeTitle("cloud", false, true, true), "Pick a Space", "not asked to connect once connected");
assert.equal(fr.welcomeTitle("cloud", false, true, false), "Create your first Space");
assert.equal(fr.welcomeTitle("cloud", true, true, false), "สร้าง Space แรก");
assert.match(welcomePage({ data: { workspaces: [], teamRelay: ready }, spacesList: [], settings: {} }), /<h1 id="fr-welcome-title" tabindex="-1">Where is the table\?<\/h1>/);
assert.match(welcomePage({ introChoice: "cloud", relayProfiles: [{ state: "connected" }], data: { workspaces: [], teamRelay: ready }, spacesList: [], settings: {} }), /fr-welcome-title" tabindex="-1">Create your first Space</);
assert.equal(fr.autoAgentBase("Codex"), `Codex-${fr.deviceTag()}`, "Codex-Mac / Codex-PC, not the Space icon");
assert.equal(se.toolHelp("cargo"), "builds Rust code");
assert.equal(se.toolHelp("cargo", true), "build โค้ด Rust");
assert.equal(se.toolHelp("unknown-tool"), "");
assert.match(se.keyHelp("SPACE_TOOL_KEY", "Optional channel query/storage tool token (kept local)"), /add-on channel tool/, "the old cryptic default reads in plain words");
assert.match(se.keyHelp("SPACE_TOOL_KEY", "", true), /ไม่บังคับ/);
assert.equal(se.keyHelp("SPACE_TOOL_KEY", "Our search bot"), "Our search bot", "a description someone wrote stays");
const plain = render({ step: 3, tools: [{ name: "git", ok: true, version: "2.47" }, { name: "cargo", ok: false, version: "Not found on PATH" }] });
assert.match(plain, /<code>cargo<\/code><span class="se-tool-what">builds Rust code<\/span>/);
assert.match(plain, /A missing tool only matters if this Space&#39;s work needs it/);
assert.match(render({ step: 3 }, "th"), /เครื่องมือ/);
assert.match(s2, /A short note every new agent reads when it joins/, "the brief says what it is");
assert.match(s4, /own git worktree: its own copy of the code/, "worktree in plain words");
assert.match(render({ step: 4 }, "th"), /git worktree ของตัวเอง คือสำเนาโค้ดแยก/);
const css = (await import("node:fs")).readFileSync(new URL("../ui/setup-edit.css", import.meta.url), "utf8");
assert.match(css, /\.se-files \.sw-tab \{[^}]*white-space: normal/, "long file names wrap, not cut");

console.log("editable-setup: ok");

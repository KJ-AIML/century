// R11 First run: the Table intro (true first run only, dismissal remembered), the Welcome, and the
// Space setup wizard (every onboarding input kept, no emoji, user and relay values escaped).
import assert from "node:assert/strict";

const store = new Map();
globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };

const { introActive, introPage, welcomePage, spaceSetup, markIntroDone, introAction } = await import("../ui/first-run.js");
const { renderWelcomeEmptyPage, renderSpaceDialog } = await import("../ui/spaces.js");
const { renderOnboardingDesk } = await import("../ui/onboard-variants.js");

const EMOJI = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B50}\u{2705}]/u;
const noEmoji = (html, label) => assert.ok(!EMOJI.test(html), `${label} has no emoji`);
const fresh = { isEmptyWelcome: true, data: { workspaces: [], teamRelay: {} }, spacesList: [], settings: {} };

// ---------- when the intro shows ----------
assert.equal(introActive(fresh), true, "a true first run shows the intro");
assert.equal(introActive({ ...fresh, isEmptyWelcome: false }), false, "not outside the empty Welcome");
assert.equal(introActive({ ...fresh, data: { workspaces: [{ id: "w", name: "Shop" }], teamRelay: {} } }), false, "not with a project");
assert.equal(introActive({ ...fresh, data: { workspaces: [{ id: "sample", sample: true }], teamRelay: {} } }), true, "the sample project is not a project");
assert.equal(introActive({ ...fresh, spacesList: [{ id: "sp" }] }), false, "not with a Space");
assert.equal(introActive({ ...fresh, data: { workspaces: [], teamRelay: { url: "https://r", hasSecret: true } } }), false, "not once a relay is set");
assert.match(renderWelcomeEmptyPage(fresh), /class="fr-intro"/);

// ---------- the three screens ----------
const s1 = introPage({ ...fresh, introStep: 1 });
assert.match(s1, /Pull up a chair\./);
assert.match(s1, /data-act="intro-skip"/);
assert.match(s1, /class="fr-btn primary brand"[^>]*data-act="intro-next"/, "screen 1 Next is the one brand button");
for (const p of ["Codex", "Claude", "Grok", "Agy", "OpenCode", "Pi"]) assert.match(s1, new RegExp(`assets/providers/${p.toLowerCase()}\\.svg`), `${p} chip uses the app's provider icon`);
assert.ok(!/data-act="intro-back"/.test(s1), "no Back on screen 1");
const s2 = introPage({ ...fresh, introStep: 2 });
assert.match(s2, /Where is the table\?/);
assert.match(s2, /role="radiogroup"/);
assert.equal((s2.match(/role="radio"/g) || []).length, 2);
assert.match(s2, /data-act="intro-next"[^>]*disabled/, "Next waits for a choice");
assert.match(introPage({ ...fresh, introStep: 2, introChoice: "local" }), /fr-mock is-local/);
assert.ok(!/disabled/.test(introPage({ ...fresh, introStep: 2, introChoice: "cloud" }).match(/<button[^>]*data-act="intro-next"[^>]*>/)[0]));
const s3 = introPage({ ...fresh, introStep: 3 });
assert.match(s3, /Everyone has a seat\. You run the table\./);
assert.match(s3, /data-act="intro-done"[^>]*>Take a seat</);
for (const html of [s1, s2, s3]) noEmoji(html, "intro");
assert.match(introPage({ ...fresh, introStep: 1, settings: { language: "th" } }), /ดึงเก้าอี้มานั่งก่อน/, "Thai copy");

// ---------- the intro's actions (no DOM: requestAnimationFrame is stubbed) ----------
globalThis.requestAnimationFrame = () => 0;
const st = { ...fresh, introStep: 1 };
let paints = 0;
const paint = () => paints++;
assert.equal(introAction(st, "intro-next", "", paint), true);
assert.equal(st.introStep, 2);
introAction(st, "intro-next", "", paint);
assert.equal(st.introStep, 2, "screen 2 needs a choice before Next");
introAction(st, "intro-pick", "local", paint);
introAction(st, "intro-next", "", paint);
assert.equal(st.introStep, 3);
introAction(st, "intro-back", "", paint);
assert.equal(st.introStep, 2);
assert.equal(introAction(st, "something-else", "", paint), false);
globalThis.document = { querySelector: () => null };
introAction(st, "intro-done", "", paint);
assert.equal(store.get("century-first-run-intro"), "done", "Take a seat is remembered on this device");
assert.equal(introActive(fresh), false, "dismissed: the Welcome shows");
assert.match(renderWelcomeEmptyPage(fresh), /class="fr-welcome"/);
introAction(st, "show-intro", "", paint);
assert.equal(st.introOpen, true, "the intro can be reopened");
assert.equal(introActive(st), true);
assert.match(renderOnboardingDesk({ ...st, data: { workspaces: [] } }), /class="fr-intro"/, "reopened over the Desk too");
store.clear();
markIntroDone();
assert.equal(store.get("century-first-run-intro"), "done");

// ---------- Welcome ----------
const w = welcomePage({ ...fresh, introChoice: "cloud", data: { workspaces: [], teamRelay: { url: 'https://x"<y>' }, installedTools: [{ provider: "Codex", installed: true }, { provider: "Pi", installed: false }] } });
assert.match(w, /<h1 id="fr-welcome-title" tabindex="-1">Connect your Cloud Space<\/h1>/, "blind user 2 #20: not asked twice");
assert.match(welcomePage({ ...fresh, data: { workspaces: [] } }), /Where is the table\?/, "without an intro choice it still asks");
assert.ok(!/CENTURY · SPACES|01 · CLOUD SPACE|02 · LOCAL/.test(w), "old kicker copy is gone");
assert.match(w, /<form class="fr-form" data-form="team-relay-config">/);
assert.match(w, /name="url"[^>]*value="https:\/\/x&quot;&lt;y&gt;"/, "relay URL escaped");
assert.match(w, /name="secret" type="password"/);
assert.match(w, /class="fr-btn accent">Connect</, "Connect is the accent button");
assert.match(w, /data-act="new-workspace"/);
assert.match(w, /data-act="new-project"/);
assert.match(w, /data-act="show-intro"/);
assert.match(w, /fr-card is-picked[^>]*data-welcome="cloud"/, "the intro choice is highlighted");
assert.match(w, /Pi<\/span><small>not found/);
noEmoji(w, "welcome");
const ready = { url: "https://r", hasSecret: true };
const withSpaces = welcomePage({ ...fresh, data: { workspaces: [{ id: "w1", name: "Shop <main>", path: "/tmp/<shop>" }], teamRelay: ready }, spacesList: [{ id: "sp<1>", name: "Jang <b>", icon: "CJ", channelCount: 6, onlineDevices: 2 }] });
assert.match(withSpaces, /data-act="select-space" data-id="sp&lt;1&gt;"/);
assert.match(withSpaces, /Jang &lt;b&gt;/);
assert.match(withSpaces, /6 channels · 2 online/);
assert.match(withSpaces, /data-act="open-space-create"/);
assert.match(withSpaces, /data-act="switch-workspace" data-id="w1"/);
assert.match(withSpaces, /Shop &lt;main&gt;/);
assert.match(withSpaces, /Relay connected/);
const firstSpace = welcomePage({ ...fresh, data: { workspaces: [], teamRelay: ready } });
assert.match(firstSpace, /data-form="space-create"/);
assert.match(firstSpace, /name="name" required/);
// Blind test #1: the folder name is asked once, in the setup wizard (prefilled), not here too.
assert.doesNotMatch(firstSpace, /name="wsFolderName"/);
assert.match(welcomePage({ ...fresh, settings: { language: "th" } }), /โต๊ะอยู่ที่ไหน\?/);
// Local without a project: the Desk shows the Welcome (R8 Home needs a project).
assert.match(renderOnboardingDesk({ ...fresh, isEmptyWelcome: false, workspaceId: "", data: { workspaces: [], teamRelay: {} } }), /class="fr-welcome"/);

// ---------- Space setup wizard ----------
const detail = {
  space: { id: "sp1", name: "Jang <script>", icon: "CJ", wsFolderName: "jang-ws", pinnedBrief: "Read <rules> first" },
  channels: [{ id: "c1", name: "general", kind: "chat", topic: "Team <coordination>" }, { id: "c2", name: "dev", kind: "chat", topic: "" }, { id: "c3", name: "task-board", kind: "board" }],
  files: [{ relPath: "docs/SETUP.md", content: "# Setup <x>" }, { relPath: "rules/AGENTS.md", content: "# Agents" }],
};
const data = { sessions: [{ id: "s1", name: "Old <one>", provider: "Claude", workspaceId: "w1", mode: "managed" }], workspaces: [{ id: "w1", name: "Other", path: "/elsewhere" }] };
const dlg = (extra) => ({ type: "space-onboard", spaceId: "sp1", step: 1, detail, platform: "macos", defaultBase: "~/Library/Application Support/Century/workspaces", pathMode: "default", customBase: "", wsFolderName: "jang-ws", folderList: ["repos", "docs", "share-resources"], channelIds: { c1: true, c2: false }, previewFile: "docs/SETUP.md", tools: [{ name: "git", ok: true, version: "2.47" }, { name: "gh", ok: false, version: "Not found" }], agentMode: "clean", provider: "Claude", agentName: "Thor", existingSessionId: "s1", secretToolKey: "", autoBrief: true, busy: false, ...extra });
const render = (extra, lang) => renderSpaceDialog({ dialog: dlg(extra), data, settings: { language: lang || "en" } });
const all = [];
const w1 = render({ step: 1 }); all.push(w1);
assert.match(w1, /data-dialog="space-onboard"/);
assert.match(w1, /class="sw-steps so-stepper"/);
assert.match(w1, /so-step-pill sw-step is-active" data-act="so-step" data-id="1" aria-current="step"/);
assert.match(w1, /Set up Jang &lt;script&gt; on/);
assert.match(w1, /data-act="so-path-mode" data-id="default"/);
assert.match(w1, /data-act="so-path-mode" data-id="custom"/);
assert.match(w1, /data-so-input="wsFolderName" value="jang-ws"/);
assert.match(w1, /data-act="so-pick-base"/, "Browse is always there");
assert.match(w1, /Target:<\/span> <code>~\/Library\/Application Support\/Century\/workspaces\/jang-ws<\/code>/);
// Editable setup: the layout is a list to add to, rename and remove from (setup-edit.js).
for (const f of ["repos", "docs", "share-resources"]) assert.match(w1, new RegExp(`data-act="se-folder-remove" data-id="${f}"`));
assert.ok(!/data-id="rules"/.test(w1), "a folder taken out of the layout is not listed");
assert.match(w1, /data-act="se-folder-add"/);
assert.match(w1, /data-act="so-preview-file" data-id="docs\/SETUP.md"/);
assert.match(w1, /# Setup &lt;x&gt;/);
assert.match(w1, /data-act="close-modal">Cancel/);
const custom = render({ step: 1, pathMode: "custom", customBase: "D:\\KJ\\<ws>", platform: "windows" }); all.push(custom);
assert.match(custom, /data-so-input="customBase" value="D:\\KJ\\&lt;ws&gt;"/);
assert.match(custom, /D:\\KJ\\&lt;ws&gt;\\jang-ws/);
const w2 = render({ step: 2 }); all.push(w2);
assert.match(w2, /data-so-channel="c1" checked/);
assert.match(w2, /data-so-channel="c2"\s*\/>/);
assert.ok(!/data-so-channel="c3"/.test(w2), "only chat channels");
assert.match(w2, /Team &lt;coordination&gt;/);
assert.match(w2, /Read &lt;rules&gt; first/);
const w3 = render({ step: 3 }); all.push(w3);
assert.match(w3, /data-act="so-recheck-tools"/);
assert.match(w3, /1 of 2 ready/);
assert.match(w3, /sw-tool is-missing/);
assert.match(w3, /CENTURY_RELAY_SECRET/);
assert.match(w3, /Keys this Space needs/, "editable setup: the Space's keys");
const w4 = render({ step: 4 }); all.push(w4);
for (const p of ["Codex", "Claude", "Agy", "OpenCode", "Grok", "Pi"]) assert.match(w4, new RegExp(`data-act="so-provider" data-id="${p}"`));
assert.match(w4, /role="radio" aria-checked="true" data-act="so-provider" data-id="Claude"/);
assert.match(w4, /data-so-input="agentName" value="Thor"/);
assert.match(w4, /data-so-autobrief checked/);
assert.match(w4, /data-act="so-agent-mode" data-id="existing"/);
assert.match(w4, /1 of 2 · #general/);
assert.match(w4, /repos, docs, share-resources/);
assert.match(w4, /data-act="so-submit">.*Make folder and join/);
const w4e = render({ step: 4, agentMode: "existing" }); all.push(w4e);
assert.match(w4e, /data-so-select="existingSessionId"/);
assert.match(w4e, /Old &lt;one&gt; · Claude/);
assert.match(w4e, /sw-callout is-warn/, "cross-workspace warning");
const busy = render({ step: 4, busy: true }); all.push(busy);
assert.match(busy, /data-act="so-submit" disabled aria-busy="true">Making the folder and joining/);
const th = render({ step: 4 }, "th"); all.push(th);
assert.match(th, /ใครจะมานั่งที่โต๊ะนี้\?/);
assert.match(th, /สร้างโฟลเดอร์และเข้าร่วม/);
for (const html of all) noEmoji(html, "setup wizard");
assert.match(spaceSetup({ settings: {}, data }, { type: "space-onboard" }), /Loading the Space/);

console.log("first-run: ok");

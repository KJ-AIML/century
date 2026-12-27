// Agent profiles (ui/agent-profile.js): role badges, the session card, the dialog per provider
// (EN / TH), escaping, draft / payload round trip, Add server validation, and that the views
// show the role next to agent names (chips, Members, @mentions).
import assert from "node:assert/strict";
import {
  roleBadge, roleOf, sharedAgent, agentProfileCard, agentProfileDialog, agentProfileFacts, agentProfileButton,
  draftFrom, profilePayload, serverFromAdd, templateText,
} from "../ui/agent-profile.js";
import { sessionsPage } from "../ui/views.js";
import { membersDrawer } from "../ui/members.js";

const evil = '<img src=x onerror=alert(1)>';
const now = Date.now();
const sessions = [
  { id: "cal", workspaceId: "w", name: "Cal", provider: "Claude", mode: "linked", runner: "in_app", status: "ready", runId: "r1", updatedAt: now, role: "Dev review", hasProfile: true },
  { id: "gus", workspaceId: "w", name: "Gus", provider: "Grok", mode: "linked", runner: "in_app", status: "ready", runId: "r2", updatedAt: now },
  { id: "mave", workspaceId: "w", name: "Mave", provider: "Claude", mode: "linked", status: "ready", runId: "r3", updatedAt: now, roomPeer: { device: "SAM", platform: "win32", lastSeen: now } },
  { id: "sample-a", workspaceId: "w", name: "Sample", provider: "Codex", mode: "sample", status: "ready", runId: "r4", updatedAt: now },
];
const spaceDetail = { space: { id: "sp" }, agentProfiles: 1, devices: [{ deviceName: "SAM", agents: [{ id: "mave", name: "Mave", role: evil, persona: "Warm " + evil, instructions: "Line one\n" + evil }] }] };
const s = (extra = {}) => ({ data: { workspaces: [{ id: "w", name: "W", path: "/tmp/w" }], sessions, tasks: [], participants: [], messages: [], requests: [], inputs: [], terminalTasks: ["session:cal"] }, settings: {}, spaceDetail, ...extra });

// Badges escape and vanish when empty.
assert.equal(roleBadge(""), "");
assert.ok(!roleBadge(evil).includes(evil));
assert.equal(roleOf(s(), sessions[0]), "Dev review");
assert.equal(roleOf(s(), sessions[2]), evil, "a remote agent's role comes from its device");
assert.equal(sharedAgent(s(), "mave").deviceName, "SAM");

// Session card: local edit button, remote read-only, sample none.
assert.match(agentProfileCard(s(), sessions[0]), /data-act="ap-open" data-id="cal"/);
assert.match(agentProfileCard(s(), sessions[1]), /Set up profile/);
const remote = agentProfileCard(s(), sessions[2]);
assert.ok(!remote.includes("ap-open") && !remote.includes(evil), remote);
assert.match(remote, /Set on SAM/);
assert.equal(agentProfileCard(s(), sessions[3]), "");
assert.match(agentProfileCard(s({ settings: { language: "th" } }), sessions[1]), /ตั้งโปรไฟล์/);

// At the table facts and button.
const facts = agentProfileFacts(s(), { id: "mave", name: "Mave" }, null);
assert.ok(!facts.includes(evil) && facts.includes("Line one"));
assert.equal(agentProfileButton(s(), null), "");
assert.match(agentProfileButton(s(), sessions[0]), /data-act="ap-open" data-id="cal"/);

// Dialog per provider.
const profile = (provider, extra = {}) => ({
  sessionId: "x", provider, role: "Dev review", persona: evil, instructions: "Do " + evil, instructionsPrivate: false, template: "",
  tools: { allow: ["Read"], deny: [] }, mcpServers: [{ name: "gh", transport: "stdio", command: "npx", args: ["-y", evil], env: [{ var: "GITHUB_TOKEN", secret: "GH" }] }],
  mcpExclusive: false, spaceId: "sp", secretKeys: ["GH"], missingSecrets: [], editable: true,
  support: { Claude: { instructions: "systemPrompt", mcp: true, tools: true }, Grok: { instructions: "pointer", mcp: false, tools: true, note: "Grok keeps MCP servers in its own global config (grok mcp)." }, Codex: { instructions: "prompt", mcp: true, tools: false } }[provider],
  ...extra,
});
const dialogFor = (id, data, extra = {}) => agentProfileDialog(s({ ap: { sessionId: id, data, draft: draftFrom(data), templates: [{ id: "sales", builtin: true, name: "Sales", role: "Sales", persona: "Warm", instructions: "Confirm", th: { name: "ฝ่ายขาย", role: "ฝ่ายขาย", persona: "อบอุ่น", instructions: "ยืนยัน" } }], checks: {}, ...extra }, ...(extra.lang ? { settings: { language: extra.lang } } : {}) }));
const claude = dialogFor("cal", profile("Claude"));
assert.ok(!claude.includes(evil), "every value is escaped");
assert.match(claude, /name="allow"[^>]*value="Read"/);
assert.match(claude, /data-act="ap-mcp-check" data-id="gh"/);
assert.match(claude, /name="mcpExclusive"/, "Claude can use only these servers");
assert.match(claude, /data-act="ap-save-restart"/, "a live terminal agent offers Save and restart");
assert.match(claude, /added to its system prompt/);
const grok = dialogFor("gus", profile("Grok"));
assert.match(grok, /MCP servers: not supported by Grok\./);
assert.ok(!grok.includes("ap-mcp-add") && grok.includes('name="allow"'));
const codex = dialogFor("cal", profile("Codex"));
assert.ok(!codex.includes('name="allow"'), "unsupported tool policy is hidden");
assert.match(codex, /put before every message Century sends it/);
const th = dialogFor("cal", profile("Claude"), { lang: "th", adding: true, add: { transport: "stdio" } });
assert.match(th, /โปรไฟล์เอเจนต์/);
assert.match(th, /คำสั่งเฉพาะ/);
assert.match(th, /เพิ่ม MCP server/);
assert.match(th, /name="addEnv" value="GH"/);
assert.match(th, /ฝ่ายขาย/, "templates in Thai");
assert.match(agentProfileDialog(s({ ap: { sessionId: "cal" } })), /Loading the profile/);
const old = agentProfileDialog(s({ spaceDetail: { ...spaceDetail, agentProfiles: undefined }, ap: { sessionId: "cal", data: profile("Claude"), draft: draftFrom(profile("Claude")), templates: [], checks: {} } }));
assert.match(old, /This Cloud Relay does not share roles yet/);

// Sign-in: subscription by default, API key from a named secret (never a value), unsupported note.
const withKey = (provider, extra) => profile(provider, { support: { ...profile(provider).support, apiKey: provider === "Claude" ? ["ANTHROPIC_API_KEY"] : [] }, ...extra });
const sub = dialogFor("cal", withKey("Claude"));
assert.match(sub, /name="authMode" value="subscription" checked/);
assert.match(sub, /Billing: subscription/);
const keyed = dialogFor("cal", withKey("Claude", { auth: { mode: "apiKey", secret: "GH" } }));
assert.match(keyed, /<option value="GH" selected>GH<\/option>/);
assert.match(keyed, /Century sets ANTHROPIC_API_KEY for this agent only/);
assert.match(keyed, /overrides the Claude subscription/);
assert.match(keyed, /Billing: API key · GH/);
assert.deepEqual(profilePayload("cal", draftFrom(withKey("Claude", { auth: { mode: "apiKey", secret: "GH" } }))).auth, { mode: "apiKey", secret: "GH" });
assert.deepEqual(profilePayload("cal", draftFrom(withKey("Claude"))).auth, { mode: "subscription" });
assert.match(dialogFor("gus", withKey("Grok")), /API key sign-in: not supported by Grok/);
assert.match(agentProfileCard(s(), { ...sessions[0], authKey: "ANTHROPIC_KEY" }), /Billing: API key · ANTHROPIC_KEY/);
assert.match(agentProfileCard(s(), sessions[0]), /Billing: subscription/);

// Draft and payload round trip; templates in the UI language.
const payload = profilePayload("cal", draftFrom(profile("Claude")));
assert.deepEqual(payload.mcpServers[0], { name: "gh", transport: "stdio", command: "npx", args: ["-y", evil], env: [{ var: "GITHUB_TOKEN", secret: "GH" }] });
assert.deepEqual(payload.tools, { allow: ["Read"], deny: [] });
assert.equal(templateText({ role: "Sales", persona: "p", instructions: "i", th: { role: "ฝ่ายขาย", persona: "ป", instructions: "ค" } }, true).role, "ฝ่ายขาย");

// Add server validation.
assert.ok(serverFromAdd({ name: "bad name", command: "npx" }).error);
assert.ok(serverFromAdd({ name: "gh", command: "npx" }, [{ name: "gh" }]).error);
assert.ok(serverFromAdd({ name: "web", transport: "http", url: "ftp://x" }).error);
assert.deepEqual(serverFromAdd({ name: "web", transport: "http", url: "https://x.test/mcp", bearerSecret: "T" }).server, { name: "web", transport: "http", url: "https://x.test/mcp", bearerSecret: "T" });

// Views: chip badge and card on the session page; Members row badge.
const page = sessionsPage({ data: s().data, workspaceId: "w", view: "sessions", sessionId: "cal", settings: {}, logs: [], logFor: "", worktreeStatus: {}, modelCatalog: {} });
assert.match(page, /class="ss-card ap-card"/);
assert.match(page, /data-act="ap-open" data-id="cal"/);
const drawer = membersDrawer({ state: "ready", data: { channel: { id: "c", name: "general" }, fetchedAt: now, devices: [{ deviceId: "d", deviceName: "SAM", online: true, lastSeen: now, workspace: { onboarded: true, path: "" }, agents: [{ id: "mave", name: "Mave", provider: "Claude", status: "idle", inChannel: true, lastSeen: now, role: "Sales" }] }] } }, { spaceId: "sp", channelId: "c", channelName: "general" }, now);
assert.match(drawer, /<span class="ap-role" title="Sales">Sales<\/span>/);
console.log("PASS agent profiles: badges, card, dialog per provider (EN/TH), escaping, payload, Add server, views");

const gateway = {mode:"custom",baseUrl:"http://localhost:8000/v1",model:"vendor/example",secret:"GH",format:"openai-responses"};
const custom = withKey("Claude",{auth:gateway});
assert.deepEqual(profilePayload("cal",draftFrom(custom)).auth,gateway);
const gatewayPage = dialogFor("cal",custom);
assert.match(gatewayPage,/value="custom" checked/);
assert.match(gatewayPage,/data-act="ap-api-test"/);
assert.match(gatewayPage,/name="customModel"/);
assert.match(gatewayPage,/Anthropic Messages/);
assert.doesNotMatch(gatewayPage,/Billing: subscription/);
assert.doesNotMatch(dialogFor("cal",withKey("Claude",{auth:{...gateway,baseUrl:'"><img src=x>'}})),/<img src=x>/);
assert.match(agentProfileCard(s(),{...sessions[0],customApi:true}),/Billing: Custom API/);
assert.equal(draftFrom(withKey("Claude",{auth:{mode:"apiKey",secret:"GH"}})).customSecret,"");

// Unit tests for the editable Space setup rules (no workerd needed). Run: node test-setup.mjs
import assert from "node:assert/strict";
import { channelNameError, channelSlug } from "./src/channels.ts";
import {
  RELAY_KEY,
  credentialsWithRelay,
  hasSpaceFields,
  parseFolders,
  parseRepos,
  parseRequiredKeys,
  parseSetupPatch,
  parseTemplateChannels,
  patchedBlueprint,
} from "./src/setup.ts";

const tpl = (raw) => parseTemplateChannels(raw, channelSlug, channelNameError);

// ---------- template channels: 1 to 10, none forced, no twins, no work-room names ----------
assert.deepEqual(tpl(["onboarding", { name: "News", topic: " Announcements\n" }]), {
  channels: [{ slug: "onboarding", topic: "" }, { slug: "news", topic: "Announcements" }],
});
assert.deepEqual(tpl(["general", "dev", "reviews"]).channels.map((c) => c.slug), ["general", "dev", "reviews"]);
assert.deepEqual(tpl(["ทีม ออกแบบ"]).channels, [{ slug: "ทีม-ออกแบบ", topic: "" }], "Thai names work");
assert.match(tpl([]).error, /1 to 10 chat channels/, "at least one chat channel");
assert.match(tpl(Array.from({ length: 11 }, (_, i) => `c${i}`)).error, /1 to 10/);
assert.match(tpl("general").error, /1 to 10/);
assert.match(tpl(["dev", "Dev"]).error, /#dev is in the list twice/);
assert.match(tpl(["issues"]).error, /work room/);
assert.match(tpl(["task board"]).error, /work room/);
assert.match(tpl(["!!!"]).error, /letters or digits/);
assert.match(tpl([""]).error, /required/);
assert.match(tpl([7]).error, /a name/);

// ---------- required keys: names only, never values ----------
assert.deepEqual(parseRequiredKeys([{ key: "OPENAI_API_KEY", description: " For the review bot " }, { key: "SENTRY_DSN", required: false }]), {
  credentials: [
    { key: "OPENAI_API_KEY", scope: "For the review bot", required: true },
    { key: "SENTRY_DSN", scope: "", required: false },
  ],
});
assert.deepEqual(parseRequiredKeys([]), { credentials: [] }, "every key can be removed");
assert.match(parseRequiredKeys([{ key: "lower" }]).error, /capital letters/);
assert.match(parseRequiredKeys([{ key: "1KEY" }]).error, /capital letters/);
assert.match(parseRequiredKeys([{ key: "A-B" }]).error, /capital letters/);
assert.match(parseRequiredKeys([{ key: "A" }, { key: "A" }]).error, /twice/);
assert.match(parseRequiredKeys([{ key: RELAY_KEY }]).error, /relay connection/);
assert.match(parseRequiredKeys([{ key: "A", description: "x".repeat(201) }]).error, /200/);
assert.match(parseRequiredKeys([{ key: "A", description: "two\nlines" }]).error, /one line/);
assert.match(parseRequiredKeys(Array.from({ length: 25 }, (_, i) => ({ key: `K${i}` }))).error, /at most 24/);
assert.ok(!JSON.stringify(parseRequiredKeys([{ key: "A", value: "sk-secret" }])).includes("sk-secret"), "a value sent by mistake is dropped");
assert.deepEqual(credentialsWithRelay([{ key: "A", scope: "", required: true }]).map((c) => c.key), [RELAY_KEY, "A"]);

// ---------- folders ----------
assert.deepEqual(parseFolders(["docs", "rules", "design-assets"]), { folders: ["docs", "rules", "design-assets"] });
assert.deepEqual(parseFolders([]), { folders: [] });
for (const bad of ["Docs", ".git", "a/b", "..", "con", "lpt1", "", "x".repeat(41), "a b"]) {
  assert.ok("error" in parseFolders([bad]), `folder ${JSON.stringify(bad)} is refused`);
}
assert.match(parseFolders(["docs", "docs"]).error, /twice/);

// ---------- the PATCH body ----------
assert.deepEqual(parseSetupPatch({ name: "x" }), { patch: {} }, "no setup fields");
assert.deepEqual(parseSetupPatch({ pinnedBrief: "  Read rules/AGENTS.md first.\r\nThen post in #onboarding.  " }), {
  patch: { pinnedBrief: "Read rules/AGENTS.md first.\nThen post in #onboarding." },
});
assert.deepEqual(parseSetupPatch({ pinnedBrief: "" }), { patch: { pinnedBrief: "" } }, "the brief can be emptied");
assert.match(parseSetupPatch({ pinnedBrief: 3 }).error, /text/);
assert.match(parseSetupPatch({ pinnedBrief: "x".repeat(1201) }).error, /1200/);
assert.match(parseSetupPatch({ requiredKeys: [{ key: "bad" }] }).error, /capital/);
assert.match(parseSetupPatch({ folders: ["../x"] }).error, /lowercase/);
const both = parseSetupPatch({ requiredKeys: [{ key: "GH_TOKEN" }], folders: ["docs", "repos"] }).patch;
assert.deepEqual(both.folders, ["docs", "repos"]);
assert.equal(hasSpaceFields({ pinnedBrief: "x" }), false);
assert.equal(hasSpaceFields({ name: "x" }), true);
assert.equal(hasSpaceFields({ settings: { doneIssue: "ask" } }), true);
assert.equal(hasSpaceFields({ name: null }), false);

// ---------- the blueprint keeps what the patch does not touch ----------
const bp = { version: 1, wsFolderName: "x-ws", folders: ["repos", "docs"], tools: [{ name: "git" }], credentials: [] };
const next = patchedBlueprint(bp, both);
assert.deepEqual(next.tools, [{ name: "git" }]);
assert.deepEqual(next.folders, ["docs", "repos"]);
assert.deepEqual(next.credentials.map((c) => c.key), [RELAY_KEY, "GH_TOKEN"]);
assert.deepEqual(patchedBlueprint(bp, {}), bp);
assert.deepEqual(bp.folders, ["repos", "docs"], "the input is not changed");

// ---------- repos ----------
assert.deepEqual(
  parseRepos([
    { name: "loom-pitch", url: "https://github.com/org/loom-pitch.git", branch: "main" },
    { name: "api_v2.0", url: "git@github.com:org/api.git" },
    { name: "web", url: "ssh://git@github.com/org/web.git", branch: "release/v1" },
    { name: "plain-ssh", url: "ssh://github.com/org/plain.git", branch: "" },
  ]),
  {
    repos: [
      { name: "loom-pitch", url: "https://github.com/org/loom-pitch.git", branch: "main" },
      { name: "api_v2.0", url: "git@github.com:org/api.git" },
      { name: "web", url: "ssh://git@github.com/org/web.git", branch: "release/v1" },
      { name: "plain-ssh", url: "ssh://github.com/org/plain.git" },
    ],
  },
);
assert.deepEqual(parseRepos([]), { repos: [] });
for (const badName of ["", ".", "..", "Upper", "a/b", "a b", "con", "nul", "prn.txt", "com1", "lpt9", "trail.", "x".repeat(65)]) {
  assert.ok("error" in parseRepos([{ name: badName, url: "https://github.com/org/r.git" }]), `repo name ${JSON.stringify(badName)} is refused`);
}
assert.ok("repos" in parseRepos([{ name: "com10", url: "https://github.com/org/r.git" }]));
assert.match(parseRepos([{ name: "a", url: "https://github.com/o/a.git" }, { name: "a", url: "https://github.com/o/b.git" }]).error, /twice/);
for (const badUrl of [
  "",
  "http://github.com/org/r.git",
  "file:///tmp/repo.git",
  "/local/path",
  "https://user:ghp_secret@github.com/org/r.git",
  "https://token@github.com/org/r.git",
  "ssh://user:pass@github.com/org/r.git",
  "ssh://alice@github.com/org/r.git",
  "https://github.com/",
  "git@github.com:",
  "https://github.com/org/r.git extra",
]) {
  assert.ok("error" in parseRepos([{ name: "r", url: badUrl }]), `repo url ${JSON.stringify(badUrl)} is refused`);
}
for (const badBranch of ["-flag", "a..b", "a@{b}", "a//b", "a~1", "a^b", "a:b", "/lead", "trail/", "a.lock", "a b"]) {
  assert.ok("error" in parseRepos([{ name: "r", url: "https://github.com/o/r.git", branch: badBranch }]), `branch ${JSON.stringify(badBranch)} is refused`);
}
assert.match(parseRepos(Array.from({ length: 31 }, (_, i) => ({ name: `r${i}`, url: `https://github.com/o/r${i}.git` }))).error, /at most 30/);

const repoPatch = parseSetupPatch({
  repos: [{ name: "loom-pitch", url: "https://github.com/org/loom-pitch.git", branch: "main" }],
  autoCheckpoint: false,
});
assert.ok("patch" in repoPatch);
assert.equal(repoPatch.patch.autoCheckpoint, false);
assert.match(parseSetupPatch({ autoCheckpoint: "yes" }).error, /true or false/);
const nextBp = patchedBlueprint(bp, repoPatch.patch);
assert.equal(nextBp.repos.length, 1);
assert.equal(nextBp.autoCheckpoint, false);

console.log("relay setup rules: ok");

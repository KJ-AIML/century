import assert from "node:assert/strict";
import { syncSummary } from "../ui/spaces.js";

// Nothing in conflict: the old sentence, short notice.
let r = syncSummary({ syncedCount: 1, localWsPath: "~/ws/century-jang-ws", conflicts: [], skipped: [] });
assert.equal(r.text, "Synced 1 shared file to ~/ws/century-jang-ws.");
assert.equal(r.hold, false);

// Conflicts: named, rules/ first, at most three shown, and the notice holds.
r = syncSummary({ syncedCount: 4, localWsPath: "D:\\KJ\\ws", conflicts: ["docs/a.md", "share-resources/x.json", "rules/AGENTS.md", "docs/b.md"] });
assert.equal(r.text, "Synced 4 shared files to D:\\KJ\\ws. Kept 4 files changed on this computer: rules/AGENTS.md, docs/a.md, share-resources/x.json and 1 more. Check rules/ first: every agent here follows it.");
assert.equal(r.hold, true);
assert.equal(r.review, 4); // R6: the notice offers Review (opens the conflict list)

// No rules/ conflict: no rules warning. Skipped paths are reported.
r = syncSummary({ syncedCount: 0, localWsPath: "/w", conflicts: ["docs/a.md"], skipped: [".git/config"] });
assert.equal(r.text, "Synced 0 shared files to /w. Kept 1 file changed on this computer: docs/a.md. Skipped 1 file outside docs/, rules/ and share-resources/.");

// An older relay without the new fields: the old sentence, no crash.
assert.equal(syncSummary({ syncedCount: 2, localWsPath: "/w" }).text, "Synced 2 shared files to /w.");
assert.equal(syncSummary(undefined).text, "Synced 0 shared files to the workspace.");

console.log("spaces sync summary ok");

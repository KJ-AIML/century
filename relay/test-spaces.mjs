// Unit tests for editing and deleting a whole Space (no workerd needed). Run: node test-spaces.mjs
import assert from "node:assert/strict";
import {
  SPACE_COLORS,
  SPACE_TABLES,
  deleteConfirmed,
  defaultBriefPrefix,
  parseSpacePatch,
  renameFollowups,
  spaceColorOf,
  spaceInitials,
} from "./src/spaces.ts";
import { DONE_ISSUE } from "./src/work.ts";

const parse = (body) => parseSpacePatch(body, DONE_ISSUE);
const ok = (body) => {
  const res = parse(body);
  assert.ok("patch" in res, JSON.stringify(res));
  return res.patch;
};
const error = (body) => {
  const res = parse(body);
  assert.ok("error" in res, `expected an error for ${JSON.stringify(body)}`);
  return res.error;
};

// ---------- at least one field; only the sent fields change ----------
assert.match(error({}), /Send a Space field to change/);
assert.match(error({ slug: "x", wsFolderName: "y" }), /Send a Space field to change/, "slug and folder never change");
assert.match(error({ name: null }), /Send a Space field to change/, "null is not sent");
assert.deepEqual(ok({ name: "  Launch Crew  " }), { name: "Launch Crew" });
assert.deepEqual(ok({ color: "jade", description: " Shared " }), { color: "jade", description: "Shared" });
assert.deepEqual(ok({ name: "A", icon: "", color: "", description: "" }), { name: "A", icon: "", color: "", description: "" });

// ---------- name: trimmed, 1..80, one line ----------
assert.match(error({ name: "   " }), /1 to 80 characters/);
assert.match(error({ name: "x".repeat(81) }), /1 to 80 characters/);
assert.equal(ok({ name: "x".repeat(80) }).name.length, 80);
assert.match(error({ name: "two\nlines" }), /one line/);
assert.match(error({ name: 7 }), /name must be text/);

// ---------- icon: up to 3 characters, "" = initials of the name ----------
assert.equal(ok({ icon: " lc " }).icon, "LC");
assert.equal(ok({ icon: "🚀" }).icon, "🚀", "an emoji counts as one character");
assert.match(error({ icon: "ABCD" }), /up to 3 characters/);
assert.equal(spaceInitials("Launch Crew"), "LC");
assert.equal(spaceInitials("mib"), "MI");
assert.equal(spaceInitials("  "), "SP");

// ---------- color: one of the list or none ----------
assert.deepEqual([...SPACE_COLORS], ["coral", "saffron", "jade", "sky", "rose", "ink"]);
for (const c of SPACE_COLORS) assert.equal(ok({ color: c }).color, c);
assert.match(error({ color: "teal" }), /coral, saffron, jade, sky, rose, ink/);
assert.equal(spaceColorOf("rose"), "rose");
assert.equal(spaceColorOf("teal"), "", "an unknown stored value shows as none");
assert.equal(spaceColorOf(undefined), "");

// ---------- description: up to 500 characters ----------
assert.equal(ok({ description: "d".repeat(500) }).description.length, 500);
assert.match(error({ description: "d".repeat(501) }), /up to 500 characters/);
assert.equal(ok({ description: "line one\nline two" }).description, "line one\nline two");

// ---------- settings: the W3 settings-only answers are unchanged ----------
assert.deepEqual(ok({ settings: { doneIssue: "close" } }), { doneIssue: "close" });
assert.equal(error({ settings: { doneIssue: "delete" } }), "doneIssue is ask or close.");
assert.equal(error({ settings: "close" }), "Send the Space settings to change.");
assert.deepEqual(ok({ name: "B", settings: { doneIssue: "ask" } }), { name: "B", doneIssue: "ask" });

// ---------- delete: the exact Space name ----------
assert.equal(deleteConfirmed({ confirm: "Launch Crew" }, "Launch Crew"), true);
assert.equal(deleteConfirmed({ confirm: "  Launch Crew " }, "Launch Crew"), true, "surrounding spaces are ignored");
assert.equal(deleteConfirmed({ confirm: "launch crew" }, "Launch Crew"), false, "case matters");
assert.equal(deleteConfirmed({ confirm: "Launch" }, "Launch Crew"), false);
assert.equal(deleteConfirmed({}, "Launch Crew"), false);
assert.equal(deleteConfirmed({ confirm: 1 }, "1"), false);

// ---------- a rename moves an initials icon and the default brief (blind user 2, #9) ----------
const brief = `${defaultBriefPrefix("Siam Dev")}Workspace layout: ./siam-dev-ws/{repos}.`;
assert.deepEqual(renameFollowups({ name: "Siam Dev", icon: "SD", brief }, "Siam Team", false), {
  icon: "ST",
  brief: 'Space "Siam Team" · Workspace layout: ./siam-dev-ws/{repos}.',
});
assert.deepEqual(renameFollowups({ name: "Siam Dev", icon: "🚀", brief: "Our own words" }, "Siam Team", false), {}, "a typed icon and a written brief stay");
assert.deepEqual(renameFollowups({ name: "Siam Dev", icon: "SD", brief }, "Siam Team", true).icon, undefined, "the PATCH sets the icon itself");
assert.deepEqual(renameFollowups({ name: "Siam Dev", icon: "SD", brief }, "Siam Dev", false), {}, "no rename, nothing follows");
assert.equal(renameFollowups({ name: "mib", icon: "MI", brief: "" }, "Crew", false).icon, "CR");

// ---------- delete reaches every table keyed by space_id ----------
const hub = await import("node:fs").then((fs) => fs.readFileSync(new URL("./src/space-hub.ts", import.meta.url), "utf8"));
const keyed = [...hub.matchAll(/CREATE TABLE IF NOT EXISTS (\w+) \(([^;]*?)\n\s*\);/g)]
  .filter(([, , cols]) => /\bspace_id TEXT\b/.test(cols))
  .map(([, table]) => table)
  .filter((t) => t !== "space_revs");
assert.ok(keyed.length >= 6, `found ${keyed.join(", ")}`);
assert.deepEqual([...keyed].sort(), [...SPACE_TABLES].sort(), "SPACE_TABLES lists every space_id table");

console.log("PASS Space edit and delete rules: fields, name, icon, color, description, settings, confirm, tables");

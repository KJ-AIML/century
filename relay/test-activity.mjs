// Unit tests for a card's activity (no workerd needed). Run: node test-activity.mjs
import assert from "node:assert/strict";
import { ACTIVITY_BODY_MAX, ACTIVITY_LINKS_MAX, NOTE_PICTURES_MAX, activityRow, actorOf, checkedActivity } from "./src/card-activity.ts";

const ok = (row) => { const r = checkedActivity({ author: "Crab", ...row }); assert.equal(typeof r, "object", String(r)); return r; };
const no = (row, why) => { const r = checkedActivity({ author: "Crab", ...row }); assert.equal(typeof r, "string", JSON.stringify(r)); assert.match(r, why); };

assert.deepEqual(ok({ kind: "comment", body: "  Looks good\u0007 " }), { id: "", kind: "comment", body: "Looks good", verdict: "", links: [], pictures: [], author: "Crab", authorId: "", device: "" });
assert.equal(ok({ kind: "comment", body: "line 1\nline 2\tx" }).body, "line 1\nline 2\tx", "lines and tabs stay");
no({ kind: "comment" }, /Write something/);
no({ kind: "comment", body: "x".repeat(ACTIVITY_BODY_MAX + 1) }, /8000/);
assert.equal([...ok({ kind: "comment", body: "ก".repeat(ACTIVITY_BODY_MAX) }).body].length, ACTIVITY_BODY_MAX, "characters, not bytes");
no({ kind: "comment", body: "x", author: " \n " }, /who wrote/);
// The hub's own rows cannot be written from outside, and only a review has a verdict.
for (const kind of ["move", "assign", "", "constructor"]) no({ kind, body: "x" }, /Use comment/);
no({ kind: "comment", body: "x", verdict: "approved" }, /Only a review/);
no({ kind: "review", body: "x" }, /approved or changes/);
no({ kind: "review", verdict: "maybe" }, /approved or changes/);
no({ kind: "review", verdict: "changes" }, /what to change/);
assert.equal(ok({ kind: "review", verdict: "approved" }).body, "", "an approval needs no words");

// Links: web addresses and files inside the project only.
const links = ok({ kind: "source", links: [{ url: "https://github.com/a/b/pull/7", label: "PR #7\n" }, { path: "src/auth.rs" }] }).links;
assert.deepEqual(links, [{ url: "https://github.com/a/b/pull/7", path: "", label: "PR #7" }, { url: "", path: "src/auth.rs", label: "" }]);
no({ kind: "source", body: "somewhere" }, /address or file/);
for (const link of [{ url: "javascript:alert(1)" }, { url: "file:///etc/passwd" }, { url: "https://user:pw@example.com/" }, { path: "../../.ssh/id_rsa" }, { path: "/etc/passwd" }, { path: "a\\b" },
  { path: "C:/x" }, { path: "javascript:alert(1)" }, { path: "a//b" }, {}, null, "https://x.test"]) no({ kind: "evidence", links: [link] }, /Each link/);
no({ kind: "evidence", links: Array(ACTIVITY_LINKS_MAX + 1).fill({ path: "a" }) }, /At most/);
no({ kind: "evidence", links: "https://x.test" }, /list/);

// Pictures are named by the ID their upload got; a picture alone is a note.
const pic = "0b6f7a52-5a53-4a53-9b7c-0123456789ab";
assert.deepEqual(ok({ kind: "evidence", pictures: [pic, pic] }).pictures, [pic]);
no({ kind: "evidence", pictures: ["../x"] }, /picture ID/);
no({ kind: "evidence", pictures: "x" }, /list/);
no({ kind: "evidence", pictures: Array(NOTE_PICTURES_MAX + 1).fill(pic) }, /At most/);

assert.equal(ok({ kind: "comment", body: "x", id: "ca-12345678" }).id, "ca-12345678");
assert.equal(ok({ kind: "comment", body: "x", id: "b0", authorId: "../x" }).id, "", "another shape of ID is ignored");
assert.deepEqual(actorOf({ by: "Crab\n", byId: "s-1", device: 4 }), { by: "Crab", byId: "s-1", device: "" });
assert.deepEqual(activityRow({ id: "a", kind: "move", body: "", verdict: "", data_json: '{"from":"open","to":"done"}', author: "", author_id: "", device: "", created_at: 5 }),
  { id: "a", kind: "move", body: "", verdict: "", links: [], pictures: [], from: "open", to: "done", author: "", authorId: "", device: "", createdAt: 5 });
assert.deepEqual(activityRow({ id: "a", data_json: "broken" }).links, []);
console.log("card activity ok");

// A Space card's page (ui/card-page.js): what it shows, that relay text stays text, and the write box.
import assert from "node:assert/strict";
import { cardChips, cardPage, hasActivity, linkOf, noteCount, openCard } from "../ui/card-page.js";
import { setChatLang } from "../ui/chat-th.js";

const X = `<img src=x onerror="alert(1)">`;
const card = { id: "card-export-0001", title: "Export " + X, body: "Goal " + X, stage: "review", assignee: "Molt", assigneeId: "a1", author: "You", createdAt: 1, updatedAt: 2, notes: 3, review: "changes" };
const detail = { space: { id: "sp" }, cardActivity: 1, boardCards: [card, { id: "b2", title: "Short", stage: "open" }], devices: [{ deviceName: "PC", agents: [{ id: "a1", name: "Molt", provider: "Claude" }] }] };
const row = (id, more) => ({ id, kind: "comment", body: "", verdict: "", links: [], from: "", to: "", author: "You", authorId: "", createdAt: 1, ...more });
const page = (more = {}, language = "en") => ({ activeSpaceId: "sp", settings: { language }, spaceDetail: detail, cardPage: { spaceId: "sp", cardId: card.id, data: { activity: [], conversation: null }, ...more } });
const html = (s) => cardPage(s, detail, card);

// Only a relay that keeps the activity shows the page; another Space or a deleted card shows the board.
assert.equal(openCard(page(), detail), card);
assert.equal(openCard(page(), { ...detail, cardActivity: undefined }), null);
assert.equal(openCard({ ...page(), activeSpaceId: "other" }, detail), null);
assert.equal(openCard(page({ cardId: "gone" }), detail), null);
assert.equal(hasActivity({}), false);

// Everything the relay sends stays text, and no address is a live link.
const hostile = html(page({ error: X, data: { conversation: { messageId: X, taskId: X, author: X, excerpt: X, posts: 2 }, activity: [
  row("1", { body: X + " [a](javascript:alert(1))", author: X }), row(X, { kind: "source", links: [{ url: "https://e.test/" + X, path: "", label: X }, { url: "javascript:alert(1)", path: "", label: "js" }] }),
  row("3", { kind: "move", from: X, to: X }), row("4", { kind: "assign", to: X }), row("5", { kind: X, body: X }), row("6", { kind: "review", verdict: X, author: X, body: X })] } }));
assert.ok(!/<img src=x/i.test(hostile), "no markup from the relay");
assert.ok(!/<a |href=|javascript:alert\(1\)"/.test(hostile), "no live link");
assert.ok(!hostile.includes(">js<"), "a link that is not http(s) or a file is left out");

// The timeline: each kind says what happened, and the last review of each person counts.
const shown = html(page({ data: { conversation: { messageId: "m1", taskId: "t1", author: "You", excerpt: "Why", posts: 3 }, activity: [
  row("1", { body: "**Hi**" }), row("2", { kind: "comment", author: "Molt", authorId: "a1", body: "Yo" }),
  row("3", { kind: "source", author: "Molt", authorId: "a1", links: [{ url: "https://github.com/a/b/pull/7", path: "", label: "" }] }),
  row("4", { kind: "evidence", body: "Pass", links: [{ url: "", path: "share-resources/a.md", label: "" }, { url: "", path: "src/x.rs", label: "" }] }),
  row("5", { kind: "review", verdict: "changes", body: "No", author: "Rex", authorId: "a2" }), row("6", { kind: "review", verdict: "approved", author: "Rex", authorId: "a2" }),
  row("7", { kind: "move", from: "open", to: "review" })] } }));
assert.match(shown, /<strong>Hi<\/strong>/);
assert.match(shown, /data-act="cp-open-link" data-id="https:\/\/github\.com\/a\/b\/pull\/7"[^>]*>.*?a\/b #7/);
assert.match(shown, /data-act="cp-open-file" data-id="share-resources\/a\.md"/);
assert.ok(!/data-id="src\/x\.rs"/.test(shown), "a file of the repo is text: it is not on every computer");
assert.match(shown, /moved it from Open to <b>In review<\/b>/);
assert.equal(shown.match(/class="cp-rev"/g).length, 1);
assert.match(shown, /class="cp-rev">.*?Rex.*?Approved/);
assert.match(shown, /data-act="task" data-id="t1" data-at="m1"/);
// Two agents of one name on two computers are two reviewers.
const twins = html(page({ data: { activity: [row("1", { kind: "review", verdict: "changes", body: "No", author: "Rex", authorId: "a2" }), row("2", { kind: "review", verdict: "approved", author: "Rex", authorId: "b7" }),
  row("3", { kind: "review", verdict: "changes", body: "x", author: "Sam", device: "PC" }), row("4", { kind: "review", verdict: "approved", author: "Sam", device: "Mac" })] } }));
assert.equal(twins.match(/class="cp-rev"/g).length, 4);
assert.deepEqual([...shown.matchAll(/data-act="cp-remove" data-id="(\d)"/g)].map((m) => m[1]), ["1", "4"], "only this person's own notes can be removed");
assert.match(shown, /cp-who[^>]*data-act="aw-assign" data-kind="card" data-id="card-export-0001"/);

// The write box asks for what each kind needs.
assert.ok(!/name="link"/.test(html(page())));
assert.match(html(page({ kind: "source" })), /name="link"[^>]* required/);
assert.match(html(page({ kind: "review" })), /value="changes".*value="approved"/s);
assert.match(html(page({ sending: true })), /type="submit" class="button primary" disabled/);
assert.deepEqual([linkOf(" https://a.test/x "), linkOf("./docs/a.md"), linkOf(" ")], [{ url: "https://a.test/x" }, { path: "docs/a.md" }, null]);

// Loading, a failed read, and one kind only.
assert.match(html(page({ data: null })), /Loading the card/);
assert.match(html(page({ data: null, loadError: "Relay unreachable" })), /Relay unreachable.*cp-retry/);
assert.match(html(page({ show: "review" })), /Nothing of this kind yet/);

// The board's count, and the way from a chat post to its card (never by a short ID).
assert.equal(noteCount({}), "");
assert.match(noteCount(card), /data-review="changes"/);
assert.match(cardChips(page(), "Claimed card-export-0001 and b2"), /data-act="cp-open" data-id="card-export-0001"/);
assert.ok(!cardChips(page(), "Claimed card-export-0001 and b2").includes('"b2"'));
assert.ok(!/<img src=x/.test(cardChips(page(), card.id)));
assert.equal(cardChips({ ...page(), activeSpaceId: "" }, card.id), "");

setChatLang({ settings: { language: "th" } });
const thai = html(page({ kind: "review" }, "th"));
for (const words of ["ความเคลื่อนไหว", "ผู้รับผิดชอบ", "ขอให้แก้", "แก้ไขการ์ด"]) assert.ok(thai.includes(words), words);
assert.ok(!/>(Activity|Status|Approve|Edit card)</.test(thai));
console.log("card-page: ok");

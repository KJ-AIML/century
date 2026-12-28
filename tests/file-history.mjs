// Shared files: History (ui/file-history.js), going back, and never saving over somebody's newer version.
import assert from "node:assert/strict";
import { startApp } from "./visual/app-page.mjs";

const app = await startApp();
if (!app) { console.log("SKIP file history: CHROME_PATH is not set"); process.exit(0); }
const FILE = "rules/AGENTS.md", EDITOR = '#page .sx-editor textarea[name="content"]';
try {
  for (const lang of ["en", "th"]) {
    const p = await app.open({ lang, kind: "space", rich: true, chanMode: "on", resMode: "history", view: { view: "space", activeSpaceId: "sp1", activeSpaceChannelId: "c-res" } });
    const { q, run, until, click, type } = p;
    const pick = async () => { await click(`#page [data-act="select-space-file"][data-id="${FILE}"]`); await until(q(`#page .sx-file.is-active[data-id="${FILE}"]`), "file open"); };
    const value = () => run(`${q(EDITOR)}.value`), version = () => run(`Number(${q('#page .sx-editor [name="baseVersion"]')}.value)`);
    await pick();

    // Look at an older version and go back to it.
    await click('#page [data-act="fh-open"]');
    await until(q("#page .fh-diff .sx-diff"), "the newest earlier version is compared");
    assert.equal(await run('document.querySelectorAll("#page .fh-row").length'), 4);
    await click('#page .fh-row[data-id="9"]');
    await until(q('#page [data-act="fh-restore"][data-id="9"]:not([disabled])'), "v9 loaded");
    await click('#page [data-act="fh-restore"]');
    await click('#confirm [data-confirm="yes"]');
    await until(q(EDITOR), "back in the editor");
    assert.equal(await version(), 13, "going back is a new version");
    assert.doesNotMatch(await value(), /Plain words/);
    await click('#page [data-act="fh-open"]');
    await until(q('#page .fh-row[data-id="12"]'), "what was there is kept");
    await click('#page [data-act="fh-close"]');

    // Somebody saves while you type: your Save is refused, both texts survive, and you choose.
    await until(q(EDITOR), "editor");
    await type(EDITOR, "mine");
    await run(`window.__spaceSave({ relPath: "${FILE}", content: "theirs", updatedBy: "KJ-WIN" })`);
    await click('#page .sx-editor [type="submit"]');
    await until(q("#page .sx-stale"), "told about the newer version");
    assert.equal(await value(), "mine", "your text is kept");
    assert.equal(await version(), 14);
    await click('#page .sx-editor [type="submit"]');
    await until(`Number(${q('#page .sx-editor [name="baseVersion"]')}?.value) === 15 && !${q("#page .sx-stale")}`, "saved on purpose");
    await click('#page [data-act="fh-open"]');
    await until(q('#page .fh-row[data-id="14"]'), "theirs is in the history");
    await p.done();
    console.log(`PASS file history (${lang})`);
  }
} finally {
  await app.stop();
}
process.exit(0);

import { existsSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { parseCards } from "../ui/card-transfer.js";
import { startApp } from "./visual/app-page.mjs";

assert.deepEqual(parseCards("- A\n1. B\n2) C\n• D\nplain\n- [ ] E").map(r => r.title), ["A","B","C","D","plain","E"]);
assert.deepEqual(parseCards('\uFEFFdetails,title\r\n"Line 1\r\nLine ""2""","A, B"', true), [{ title: "A, B", goal: 'Line 1\nLine "2"' }]);
assert.deepEqual(parseCards("Title\tDetails\nไทย\tทดสอบ"), [{ title: "ไทย", goal: "ทดสอบ" }]);
for (const text of ['title,details\n"broken', "details\nmissing", "title,details\n,A", "title\n" + "x".repeat(241)]) assert.throws(() => parseCards(text, true));

const app = await startApp();
if (app) try {
  for (const lang of ["en", "th"]) {
    const p = await app.open({ lang, kind: "local", spaceMode: lang === "th" ? "" : "local-only", view: { view: "board", workspaceId: "ws1" } });
    const { run, click, until, q, type } = p;
    const shot = async name => {
      const dir = "tests/visual/out/card-transfer";
      if (!existsSync(dir)) return;
      await p.sleep(250);
      writeFileSync(dir + "/" + name + "-" + lang + ".png", await p.screenshot());
    };
    await run(`(() => {
      const orig = window.__TAURI__.core.invoke;
      window.calls = [];
      window.__TAURI__.core.invoke = async (cmd, args) => {
        if (!args.op?.startsWith("desktop.cardTransfer.")) return orig(cmd, args);
        calls.push(args);
        return {
          add: { added: 1, batch: "one" }, undo: { removed: 1 }, write: { written: 1 },
          preview: [
            { name: "2026-12-28-agent-picture.md", status: "new", token: "safe" },
            { name: "2026-12-27-relay-keys.md", status: "new", secret: true, token: "secret", body: "## Preview <img src=x>" },
            { name: "2026-12-27-custom-api.md", status: "different", token: "old" }
          ]
        }[args.op.split(".").pop()];
      };
    })()`);
    const act = name => '[data-act="' + name + '"]';
    const open = async name => {
      await click("#page .bd-menu summary");
      await click("#page " + act(name));
      await until(q("#modal[open]"), name);
    };
    await click('#nav [data-view="board"]');
    await open("bring-cards");
    await type("#transfer-text", "- one\n2. <img src=x>");
    assert.equal(await run('document.querySelectorAll(".transfer-list input:checked").length'), 2);
    assert.equal(await run('document.querySelectorAll(".transfer-list img").length'), 0);
    await run(`(() => {
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(new File(["title,details\\nFix login on Windows,Why it fails after an update\\nWrite release notes,Review with the team"], "cards.csv"));
      ${q("#transfer-text")}.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer }));
    })()`);
    await until(`${q(".transfer-list")}?.textContent.includes("Why")`, "CSV preview");
    await click("#transfer-1");
    assert.equal(await run("calls.length"), 0);
    await shot("import");
    await click(act("transfer-apply"));
    await until(q(act("transfer-undo")), "undo");
    assert.deepEqual(await run("calls[0].payload.cards"), [{ title: "Fix login on Windows", goal: "Why it fails after an update" }]);
    await click(act("transfer-undo"));
    await until(`!${q(act("transfer-undo"))}`, "undo completed");
    assert.equal(await run("calls[1].payload.batch"), "one");
    await click("#modal .modal-foot " + act("close-modal"));
    await open("save-cards");
    await until(q("#transfer-2"), "files");
    assert.equal(await run('document.querySelectorAll(".transfer-list img").length'), 0);
    assert.equal(await run('document.querySelectorAll(".transfer-list input:checked").length'), 1);
    assert.equal(await run(`${q("#transfer-2")}.disabled`), true);
    assert.match(await run(`${q(".transfer-list")}.textContent`), lang === "th" ? /ข้อมูลลับ/ : /secret/);
    await click(".transfer-preview summary");
    assert.equal(await run(`${q(".transfer-preview[open] pre")}.textContent`), "## Preview <img src=x>");
    await shot("export");
    await click(act("transfer-apply"));
    await until(`calls.length === 4`, "write");
    assert.deepEqual(await run("calls[3].payload.tokens"), ["safe"]);
    await p.done();
  }
  console.log("PASS card import, undo and export in English and Thai");
} finally { await app.stop(); }

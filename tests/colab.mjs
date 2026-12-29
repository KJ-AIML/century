// Colab computers (ui/colab.js): the list, the Start dialog, "Works on" and a model as a Custom API.
import assert from "node:assert/strict";
import { colabDialog, colabLogin, colabModels, colabSection, mostUnits, onFor, worksOnSection } from "../ui/colab.js";
import { setChatLang } from "../ui/chat-th.js";
import { startApp } from "./visual/app-page.mjs";

const now = Date.now(), evil = "<img src=x onerror=alert(1)>";
const computer = (more = {}) => ({ name: "colab-agents", use: "agents", machine: "cpu", state: "online", step: "", error: "", startedAt: now - 72 * 60000, agents: [{ id: "m", name: "Molt " + evil, working: true }], model: "", url: null, ...more });
const gpu = computer({ name: "colab-model", use: "model", machine: "l4", model: "qwen3:8b", url: "http://localhost:47101", agents: [] });
const s = (computers, more = {}) => ({ colab: { data: { available: true, why: null, units: 537.9, computers, ...more } } });

assert.equal(colabSection({}), "", "nothing before the first answer");
let html = colabSection(s([computer(), gpu]), now);
assert.doesNotMatch(html, /<img src=x/);
assert.match(html, /Colab · CPU · Molt .* is working · on for 1 h 12 min/);
assert.match(html, /Colab · L4 · serving qwen3:8b/);
assert.match(html, /537 compute units left\./);
assert.match(html, /stops when its time is up, even while this device sleeps/);
assert.match(colabSection(s([computer({ endsAt: now + 48 * 60000 })]), now), /is working · stops in 48 min/);
assert.match(colabSection(s([computer({ endsAt: now - 1 })]), now), /on for 1 h 12 min/);
assert.deepEqual([mostUnits("cpu", 120), mostUnits("t4", 120), mostUnits("l4", 60), mostUnits("cpu", 0)], ["0.2", "2.7", "2.8", "0.0"]);
html = colabSection(s([computer({ state: "failed", error: "Google closed this Colab computer. Work saved to git is still here." })]), now);
assert.match(html, /role="alert">Google closed/);
assert.doesNotMatch(html, /cb-terminal/, "no terminal without a connection");
assert.match(html, /cb-stop/);
html = colabSection(s([], { available: false, units: null, why: "Colab computers work on a Mac for now." }), now);
assert.match(html, /on a Mac for now/);
assert.doesNotMatch(html, /cb-new|compute units/);
assert.equal(onFor(20 * 60000), "20 min");

const dialog = (d, keys = ["ANTHROPIC_API_KEY"]) => colabDialog({ dialog: { type: "colab-start", ...d } }, keys);
assert.match(dialog({}), /name="keyName"[\s\S]*ANTHROPIC_API_KEY/);
assert.match(dialog({}, []), /Add one in Tools &amp; secrets first/);
html = dialog({ use: "model" });
assert.match(html, /name="model"/);
assert.doesNotMatch(html, /name="keyName"|value="cpu"/, "a model needs a GPU and no key");
assert.match(html, /T4 · about 1.32 units an hour[\s\S]*value="120" selected[\s\S]*at most about 2.7 units/);
assert.match(dialog({ limitMinutes: "0" }), /keeps using units until you stop it/);

// One for agents that stay on this device: no key, and no agent can be moved onto it.
html = dialog({ use: "desk" }, []);
assert.match(html, /value="desk" checked[\s\S]*CPU · about 0.08[\s\S]*see its screen and use its mouse[\s\S]*do not sign in to your own accounts/);
assert.doesNotMatch(html, /name="keyName"|name="model"|Tools &amp; secrets/);
const desk = computer({ name: "colab-desktop", use: "desk", agents: [] });
assert.match(colabSection(s([desk]), now), /Colab · CPU · for agents on this device/);

const agent = (more = {}) => ({ id: "m", provider: "Claude", mode: "linked", computer: "", ...more });
assert.equal(worksOnSection(s([gpu, desk]), agent()), "", "no computer for agents");
assert.equal(worksOnSection(s([computer()]), agent({ provider: "Grok" })), "");
assert.equal(worksOnSection(s([computer()]), agent({ mode: "managed" })), "");
assert.match(worksOnSection(s([computer()]), agent()), /<option value="colab-agents">colab-agents<\/option>/);
assert.match(worksOnSection(s([]), agent({ computer: "colab-agents" })), /value="colab-agents" selected>colab-agents · closed/);
assert.deepEqual(colabLogin(s([gpu]), "colab-model", "Claude"), { baseUrl: "http://localhost:47101", customModel: "qwen3:8b", customSecret: "", apiFormat: "openai-completions" });
assert.equal(colabLogin(s([gpu]), "colab-model", "Codex").baseUrl, "http://localhost:47101/v1");
assert.match(colabModels(s([gpu]), agent()), /ap-use-colab/);
for (const x of [agent({ provider: "Agy" }), agent({ computer: "colab-agents" })]) assert.equal(colabModels(s([gpu]), x), "");
assert.equal(colabModels(s([gpu]), agent(), "colab-agents"), "", "the choice on screen counts, not the saved one");
assert.match(colabModels(s([gpu]), agent({ computer: "colab-agents" }), ""), /ap-use-colab/);
assert.equal(colabModels(s([{ ...gpu, state: "starting" }]), agent()), "");
setChatLang({ settings: { language: "th" } });
assert.match(colabSection(s([computer({ state: "starting", step: "Connecting…" })]), now), /กำลังเชื่อมต่อ…/);
setChatLang({});

const app = await startApp();
if (app) {
  try {
    const p = await app.open({ kind: "space", rich: true, chanMode: "on", colab: "on", view: { view: "space", activeSpaceId: "sp1", activeSpaceChannelId: "c-board" } });
    await p.click('#space-rail .sb-head-actions [data-act="space-settings"]');
    await p.until(p.q("#sa-colab .cb-row"), "the list");
    // Work that can't be saved: asked a second time before anything is lost.
    await p.run("window.__colabUnsaved = true");
    await p.click('[data-act="cb-stop"][data-id="colab-agents"]');
    await p.click('#confirm [data-confirm="yes"]');
    await p.until(`document.querySelector("#confirm")?.textContent.includes("no space left")`, "the second question");
    assert.deepEqual(await p.run("window.__colabStops"), [{ name: "colab-agents" }]);
    await p.click('#confirm [data-confirm="no"]');
    await p.until(`!document.querySelector("#confirm")`, "closed");
    assert.equal((await p.run("window.__colabStops")).length, 1, "it stays on");
    await p.click('[data-act="cb-new"]');
    await p.type('.cb-dialog [name="keyName"]', "OPENAI_API_KEY");
    await p.click('.cb-dialog [name="use"][value="model"]');
    await p.until(p.q('.cb-dialog [name="model"]'), "the model field");
    await p.type('.cb-dialog [name="model"]', "qwen3:8b");
    await p.run(`(() => { const x = document.querySelector('.cb-dialog [name="limitMinutes"]'); x.value = "240"; x.dispatchEvent(new Event("change", { bubbles: true })); })()`);
    await p.until(`document.querySelector("#cb-cost")?.textContent.includes("5.3 units")`, "the cost follows the time");
    await p.click(".cb-dialog button[type=submit]");
    await p.until(p.q('[data-computer="colab-model-2"]'), "the new row");
    const model = await p.run("window.__colabStart");
    await p.click('[data-act="cb-new"]');
    await p.click('.cb-dialog [name="use"][value="desk"]');
    await p.until(`!document.querySelector('.cb-dialog [name="keyName"]')`, "no key is asked");
    await p.click(".cb-dialog button[type=submit]");
    await p.until(p.q('[data-computer="colab-desktop"]'), "the desktop's row");
    assert.deepEqual(await p.run("window.__colabStart"), { use: "desk", machine: "cpu", idleMinutes: 30, limitMinutes: 120, keyName: "", spaceId: "sp1", model: "" });
    assert.deepEqual(model, { use: "model", machine: "t4", idleMinutes: 30, limitMinutes: 240, keyName: "", spaceId: "sp1", model: "qwen3:8b" });
    await p.done();
    // An agent asks for one: what it is, for how long, what it costs, and the answer.
    for (const lang of ["", "th"]) {
      const c = await app.open({ kind: "space", rich: true, chanMode: "on", colab: "ask", lang, view: { view: "space", activeSpaceId: "sp1", activeSpaceChannelId: "c-general" } });
      await c.until(c.q('#thread .rq[data-request="p30"] .rq-facts'), "the request");
      const card = `document.querySelector('#thread .rq[data-request="p30"]')`;
      const said = await c.run(`${card}.innerText`);
      if (lang) assert.match(said, /Jackal ขอใช้คอมพิวเตอร์[\s\S]*Colab · CPU มีหน้าจอ[\s\S]*ไม่เกิน 0.1 หน่วย คุณเหลือ 520 หน่วย[\s\S]*อนุญาต 1 ชั่วโมง/);
      else assert.match(said, /Jackal wants a computer[\s\S]*Test the Linux build[\s\S]*with a screen[\s\S]*1 hour, then it stops by itself[\s\S]*At most 0.1 units. You have 520/);
      assert.deepEqual(await c.run(`[...${card}.querySelectorAll(".rq-opt")].map((b) => b.dataset.choice)`), ["allow", "use", "deny"]);
      assert.doesNotMatch(said, /terminal|เทอร์มินัล/, "it does not wait in a terminal");
      await c.run(`${card}.scrollIntoView({ block: "center" })`);
      await c.click('#thread .rq[data-request="p30"] [data-choice="allow"]');
      await c.until(`${card}.dataset.state === "answered"`, "answered");
      if (lang) assert.match(await c.run(`${card}.innerText`), /อนุญาต 1 ชั่วโมง/);
      await c.done();
    }
    // Moving an agent: one restart, and a second question when its work can't be saved.
    const a = await app.open({ kind: "local", rich: true, profiles: true, colab: "on", view: { view: "desk", workspaceId: "ws1", sessionId: "s2" } });
    await a.click('#nav [data-view="sessions"]');
    const pick = async (value) => {
      await a.until(a.q('#page .ap-card [data-act="ap-open"]'), "the agent");
      await a.click('#page .ap-card [data-act="ap-open"]');
      await a.until(a.q('#modal [name="computer"]'), "Works on");
      await a.run(`(() => { const x = document.querySelector('#modal [name="computer"]'); x.value = ${JSON.stringify(value)}; x.dispatchEvent(new Event("change", { bubbles: true })); return true; })()`);
      assert.equal(await a.run(`document.querySelector('#modal [name="computer"]').value`), value, "the choice is kept");
    };
    await pick("colab-agents");
    await a.click('#modal form[data-form="ap-save"] button[type=submit]');
    await a.until(`!document.querySelector("#modal")?.open`, "saved");
    assert.equal(await a.run("window.__profileSet.restart"), false);
    assert.deepEqual(await a.run("window.__computerSets"), [{ sessionId: "s2", computer: "colab-agents" }]);
    await a.run("window.__colabStuck = true");
    await pick("");
    await a.click('#modal form[data-form="ap-save"] button[type=submit]');
    await a.until(`document.querySelector("#confirm")?.textContent.includes("no space left")`, "asked again");
    await a.click('#confirm [data-confirm="no"]');
    await a.until(`!document.querySelector("#confirm")`, "closed");
    assert.equal(await a.run(`document.querySelector("#modal").open`), true, "the profile stays open");
    await a.click('#modal form[data-form="ap-save"] button[type=submit]');
    await a.until(a.q("#confirm"), "asked once more");
    await a.click('#confirm [data-confirm="yes"]');
    await a.until(`!document.querySelector("#modal")?.open`, "moved");
    assert.deepEqual(await a.run("window.__computerSets.at(-1)"), { sessionId: "s2", computer: "", force: true });
    await a.done();
  } finally { await app.stop(); }
}
console.log("PASS colab");

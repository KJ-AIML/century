// Colab computers (ui/colab.js): the list, the Start dialog, "Works on" and a model as a Custom API.
import assert from "node:assert/strict";
import { colabDialog, colabLogin, colabModels, colabSection, mostUnits, onFor, worksOnSection } from "../ui/colab.js";
import { computerSurface, keyFor } from "../ui/computer-screen.js";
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
assert.match(html, /Optional\. Without one[\s\S]*Colab: 537 compute units left\./);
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

// The screen tab without a browser: off, starting, failed and on; and which keys go there by name.
const screenOf = (computers, screen) => computerSurface({ colab: { data: { computers } }, screen }, { resource: "colab-desktop" }, now);
assert.match(screenOf([]), /no longer connected/);
html = screenOf([{ ...desk, state: "starting", step: "Connecting…" }]);
assert.match(html, /Connecting…/);
assert.doesNotMatch(html, /cs-take|cs-files|data-screen-slot/);
assert.match(screenOf([{ ...desk, state: "failed", error: evil }]), /role="alert"/);
html = screenOf([desk], { name: "colab-desktop", by: evil });
assert.doesNotMatch(html, /<img/);
assert.match(html, /cs-take/);
assert.match(screenOf([desk], { name: "another", mine: true }), /cs-take/, "another computer's control does not count");
for (const [e, want] of [[{ key: "a", code: "KeyA" }, ""], [{ key: "ก", code: "KeyD" }, ""], [{ key: "c", code: "KeyC", metaKey: true }, "ctrl+c"], [{ key: "Tab", code: "Tab", shiftKey: true }, "shift+tab"], [{ key: "F5", code: "F5" }, "F5"], [{ key: "ArrowLeft", code: "ArrowLeft", altKey: true }, "alt+left"], [{ key: "Meta", code: "MetaLeft", metaKey: true }, ""]]) assert.equal(keyFor(e), want, JSON.stringify(e));

// The owner's own VM: never "stopped", no units, no time limit, no model, and no word about Colab.
const own = computer({ name: "studio-vm", source: "vm", use: "agents", machine: "vm", about: "Ubuntu 24.04 " + evil, agents: [] });
html = colabSection(s([own], { available: false, units: null, vm: true, why: "Install it" }), now);
assert.match(html, /Your VM · Ubuntu 24.04[\s\S]*No agents yet[\s\S]*Disconnect[\s\S]*cb-new/);
assert.doesNotMatch(html, /<img src=x|Colab|on for|Install it/);
const vmDialog = (d, data = {}) => colabDialog({ dialog: { type: "colab-start", ...d }, colab: { data: { available: true, units: 520, computers: [], vm: true, sshKeys: ["id_ed25519", evil], ...data } } }, ["ANTHROPIC_API_KEY"]);
html = vmDialog({ source: "vm", address: 'a"' + evil });
assert.match(html, /520 compute units left[\s\S]*value="vm" checked[\s\S]*name="address"[\s\S]*name="port"[\s\S]*~\/.ssh\/id_ed25519[\s\S]*name="keyName"[\s\S]*never turns your VM off[\s\S]*>Connect</);
assert.doesNotMatch(html, /<img src=x|value="model"|name="machine"|name="limitMinutes"/);
assert.match(vmDialog({ source: "vm", use: "model" }), /value="agents" checked/, "no model on a VM");
assert.match(vmDialog({}, { available: false, why: "Install it" }), /value="vm" checked/, "a VM needs no Colab");
assert.match(vmDialog({ source: "colab" }, { available: false, why: "Install it" }), /Install it/);
assert.doesNotMatch(dialog({ source: "vm" }), /name="address"/, "not where VMs do not work yet");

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
    // The owner's own VM: a wrong address is said in the dialog, and an unknown machine is compared first.
    const o = await app.open({ kind: "space", rich: true, chanMode: "on", colab: "on", view: { view: "space", activeSpaceId: "sp1", activeSpaceChannelId: "c-board" } });
    await o.click('#space-rail .sb-head-actions [data-act="space-settings"]');
    await o.until(o.q('#sa-colab [data-computer="studio-vm"]'), "the VM");
    await o.click('[data-act="cb-new"]');
    await o.click('.cb-dialog [name="source"][value="vm"]');
    await o.until(o.q('.cb-dialog [name="address"]'), "the address");
    await o.click('.cb-dialog [name="use"][value="desk"]');
    await o.type('.cb-dialog [name="address"]', "agent@vm.example.com");
    await o.type('.cb-dialog [name="key"]', "id_ed25519");
    await o.run(`(window.__vmFail = "Nothing answers with SSH at that address and port.", true)`);
    await o.click(".cb-dialog button[type=submit]");
    await o.until(`document.querySelector("#modal-error:not([hidden])")?.textContent.includes("Nothing answers")`, "the reason");
    await o.run(`(window.__vmFail = "", true)`);
    await o.click(".cb-dialog button[type=submit]");
    await o.until(`document.querySelector("#confirm")?.textContent.includes("SHA256:4f0Zk7Qw1yT9")`, "the fingerprint");
    await o.click('#confirm [data-confirm="no"]');
    await o.until(`!document.querySelector("#confirm")`, "closed");
    assert.equal(await o.run("window.__vms.some((p) => p.accept)"), false, "a no connects to nothing");
    assert.equal(await o.run(`document.querySelector('.cb-dialog [name="address"]').value`), "agent@vm.example.com", "the form is as it was");
    await o.click(".cb-dialog button[type=submit]");
    await o.until(`document.querySelector("#confirm")?.textContent.includes("SHA256")`, "asked again");
    await o.click('#confirm [data-confirm="yes"]');
    await o.until(o.q('[data-computer="vm"]'), "the new row");
    assert.deepEqual(await o.run("window.__vms.at(-1)"), { address: "agent@vm.example.com", port: 22, key: "id_ed25519", use: "desk", keyName: "", spaceId: "sp1", accept: "SHA256:4f0Zk7Qw1yT9" });
    await o.click('[data-act="cb-stop"][data-id="studio-vm"]');
    await o.until(`document.querySelector("#confirm")?.textContent.includes("The VM stays on")`, "what happens to it");
    // Its keys can't be removed: said before it is left anyway, and what to do about it after.
    await o.run("(window.__keysStay = true)");
    await o.click('#confirm [data-confirm="yes"]');
    await o.until(`document.querySelector("#confirm")?.textContent.includes("API keys may stay on it")`, "the warning");
    await o.click('#confirm [data-confirm="yes"]');
    await o.until(`document.querySelector("#notice").textContent.includes("~/.century/codex")`, "how to remove them");
    await o.done();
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
    // Its screen in the right panel: watch, take the mouse and keyboard, give them back, files.
    const v = await app.open({ kind: "space", rich: true, chanMode: "on", colab: "screen", view: { view: "space", activeSpaceId: "sp1", activeSpaceChannelId: "c-general" } });
    await v.click('#space-rail .sb-head-actions [data-act="space-settings"]');
    await v.until(v.q('#sa-colab [data-act="cs-open"]'), "Open screen");
    await v.click('[data-act="cs-open"]');
    const tab = `document.querySelector("#sheet [data-computer-tab]")`, acts = () => v.run("window.__screen.acts"), clear = () => v.run("(window.__screen.acts.length = 0, true)");
    await v.until(`${tab}?.querySelector("img")?.naturalWidth === 1280`, "the picture");
    assert.match(await v.run(`${tab}.innerText`), /Jackal is using the screen[\s\S]*Colab · CPU · stops in 4\d min · about 0.0\d units so far[\s\S]*Take control and Jackal waits/);
    const send = (type, more = {}) => v.run(`(() => { const box = ${tab}.querySelector(".cs-view"), r = box.getBoundingClientRect(), o = ${JSON.stringify(more)};
      box.dispatchEvent(new ${type === "wheel" ? "WheelEvent" : "PointerEvent"}(${JSON.stringify(type)}, { bubbles: true, cancelable: true, pointerId: 1, ...o, clientX: r.left + r.width * o.at[0] / 1280, clientY: r.top + r.height * o.at[1] / 800 })); return true; })()`);
    await v.run(`(Element.prototype.setPointerCapture = () => {}, true)`);
    await send("pointerdown", { at: [600, 440] });
    await send("pointerup", { at: [600, 440] });
    assert.deepEqual(await acts(), [], "watching changes nothing there");
    await v.click('[data-act="cs-take"]');
    await v.until(`${tab}.querySelector('[data-act="cs-give"]') && document.activeElement.className === "cs-keys"`, "in control, ready to type");
    assert.match(await v.run(`${tab}.innerText`), /You control the screen/);
    const near = (a, b) => assert.ok(Math.abs(a.x - b[0]) <= 2 && Math.abs(a.y - b[1]) <= 2, JSON.stringify(a));
    await send("pointerdown", { at: [600, 440] });
    await send("pointerup", { at: [600, 440] });
    await v.until("window.__screen.acts.length === 1", "a click");
    let [did] = await acts();
    assert.deepEqual([did.do, did.button, did.count], ["click", "left", 1]);
    near(did, [600, 440]);
    await clear();
    await send("pointerdown", { at: [100, 100] });
    await send("pointerup", { at: [300, 200] });
    await send("wheel", { at: [600, 400], deltaY: 250 });
    await v.until("window.__screen.acts.length === 2", "a drag and a scroll");
    did = await acts();
    assert.deepEqual([did[0].do, did[1].do, did[1].direction, did[1].steps], ["drag", "scroll", "down", 5]);
    await clear();
    // Keys go to that computer, not to Century's shortcuts, also with a Thai layout and after a repaint.
    const key = (k, code, more = {}) => v.run(`(document.querySelector(".cs-keys").dispatchEvent(new KeyboardEvent("keydown", { key: ${JSON.stringify(k)}, code: ${JSON.stringify(code)}, bubbles: true, cancelable: true, ...${JSON.stringify(more)} })), true)`);
    const type = (t) => v.run(`(() => { const k = document.querySelector(".cs-keys"); k.value = ${JSON.stringify(t)}; k.dispatchEvent(new InputEvent("input", { bubbles: true })); return true; })()`);
    await key("k", "KeyK", { metaKey: true });
    await key("แ", "KeyC", { ctrlKey: true });
    await key("Escape", "Escape");
    await type("สวัสดี");
    await type(" ok");
    await key("Enter", "Enter");
    await v.until(`window.__screen.acts.at(-1)?.keys === "enter"`, "the keys");
    did = await acts();
    assert.deepEqual(did.filter((a) => a.do === "key").map((a) => a.keys), ["ctrl+k", "ctrl+c", "esc", "enter"]);
    assert.equal(did.filter((a) => a.do === "type").map((a) => a.text).join(""), "สวัสดี ok");
    assert.equal(await v.run(`Boolean(document.querySelector("dialog[open]:not(#sheet)")) || !${tab}`), false, "no shortcut of Century ran");
    // A look that fails says so, and the tab goes on when it works again.
    await v.run(`(window.__screen.fail = "The screen is not connected.", true)`);
    await v.until(`${tab}.querySelector(".cs-error")?.textContent.includes("not connected")`, "the error");
    await v.run(`(delete window.__screen.fail, true)`);
    await v.until(`!${tab}.querySelector(".cs-error")`, "connected again");
    assert.equal(await v.run(`document.activeElement.className`), "cs-keys", "a repaint keeps the keyboard there");
    await key("Escape", "Escape", { shiftKey: true });
    assert.equal(await v.run(`document.activeElement.dataset.act`), "cs-give", "the way out with a keyboard");
    await v.click('[data-act="cs-files"]');
    await v.until(v.q('#modal [data-act="cs-save"]'), "the files");
    assert.match(await v.run(`document.querySelector("#modal .cs-files").innerText`), /Files on colab-desktop[\s\S]*web[\s\S]*result <b>1<\/b>.png[\s\S]*1.5 MB/);
    await v.click('#modal [data-act="cs-save"]');
    await v.until("window.__screen.saved", "saved");
    assert.deepEqual(await v.run("window.__screen.saved"), { name: "colab-desktop", path: "/home/desk/result <b>1</b>.png" });
    await v.click('#modal .cs-list [data-act="cs-folder"]');
    await v.until(`document.querySelector("#modal .cs-path")?.textContent.includes("~/web")`, "the folder");
    await v.click('#modal .cs-files .button.primary');
    // Leaving the tab gives the screen back.
    await v.click('#sheet .panel-tab[data-id="details"]');
    await v.until("window.__screen.holds.at(-1) === false", "given back");
    await v.click('#sheet .panel-add');
    await v.until(v.q('#sheet .launch-row[data-id="computer"][data-name="colab-desktop"]'), "in the launcher");
    await v.click('#sheet .launch-row[data-id="computer"]');
    await v.until(`${tab}?.innerText.includes("No one is using the screen")`, "open again");
    // So does going to another page: nobody watches or holds a screen that is not shown.
    await v.click('[data-act="cs-take"]');
    await v.until("window.__screen.holds.at(-1) === true", "taken again");
    await v.click('#space-rail .sb-head-actions [data-act="space-settings"]');
    await v.until("window.__screen.holds.at(-1) === false", "given back on another page");
    await v.run("new Promise((r) => setTimeout(() => { window.__looks = window.__screen.calls.length; r(true); }, 400))");
    await v.run("new Promise((r) => setTimeout(() => r(true), 700))");
    assert.equal(await v.run("window.__screen.calls.length"), await v.run("window.__looks"), "it is not watched there");
    // Leaving while the screen still changes hands: it is given back as soon as it was taken.
    await v.click('[data-act="cs-open"]');
    await v.until(v.q('#sheet [data-act="cs-take"]'), "open once more");
    await v.run("(window.__screen.slow = 300, window.__screen.holds.length = 0, true)");
    await v.click('#sheet [data-act="cs-take"]');
    await v.click('#space-rail .sb-head-actions [data-act="space-settings"]');
    await v.until("window.__screen.holds.length === 2", "taken, then given back");
    assert.deepEqual(await v.run("window.__screen.holds"), [true, false]);
    assert.equal(await v.run("window.__screen.mine"), false);
    await v.done();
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

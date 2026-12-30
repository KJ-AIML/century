import assert from "node:assert/strict";
import { test } from "node:test";
import { updateController, updateNotice } from "../ui/updates.js";
import { settingsPage } from "../ui/settings.js";

const available = { currentVersion: "0.1.0", version: "0.1.1", checkedAt: Date.now(), notes: "<img src=x>" };
function fixture(storage = new Map()) {
  const state = { settingsPage: "about", settings: { language: "en" }, data: { appVersion: "0.1.0" } };
  const calls = [], events = {};
  const controller = updateController({
    state, invoke(op, payload) {
      calls.push([op, payload]);
      if (op === "desktop.installUpdate") return new Promise(() => {});
      if (op === "desktop.checkForUpdate" && state.fail) return Promise.reject("no answer");
      return available;
    },
    repaint() {}, showInstall() {},
    storage: { getItem: key => storage.get(key), setItem: (k,v) => storage.set(k,v) },
  });
  return { state, events, calls, controller, start: () => controller.start((name, cb) => { events[name] = cb; }) };
}

test("startup reconciles cached and live availability only once per version", async () => {
  const storage = new Map();
  const f = fixture(storage);
  await f.start();
  assert.ok(updateNotice(f.state.updates, en => en).includes("Later"));
  await f.controller.action("update-later");
  f.events["century-update-available"]({ payload: available });
  assert.equal(f.state.updates.notice, false);
  const next = fixture(storage);
  await next.start();
  assert.equal(next.state.updates.notice, false);
  next.events["century-update-available"]({ payload: { ...available, version: "0.1.2" } });
  assert.equal(next.state.updates.notice, true);
});

test("manual check, single install of confirmed version and progress", async () => {
  const f = fixture();
  await f.start();
  await f.controller.action("update-check");
  assert.equal(f.state.updates.notice, false);
  void f.controller.action("update-install");
  void f.controller.action("update-install");
  assert.deepEqual(f.calls, [["desktop.updateStatus", undefined], ["desktop.checkForUpdate", undefined],
    ["desktop.installUpdate", {version:"0.1.1"}]]);
  for (const total of [null, 200]) {
    f.events["century-update-progress"]({payload:{downloaded:100,total}});
    assert.equal(f.state.updates.downloaded, 100);
    assert.equal(f.state.updates.total, total);
  }
});

test("a version found while Century stays open is announced, but not over an installation", async () => {
  const f = fixture();
  await f.start();
  await f.controller.action("update-check");
  const newer = { ...available, version: "0.1.9" };
  f.events["century-update-available"]({ payload: newer });
  assert.equal(f.state.updates.version, "0.1.9");
  assert.equal(f.state.updates.notice, true);
  void f.controller.action("update-install");
  f.events["century-update-available"]({ payload: { ...available, version: "0.2.0" } });
  assert.equal(f.state.updates.phase, "installing");
  assert.equal(f.state.updates.version, "0.1.9");
});

test("a version found during your own check is not lost when that check fails", async () => {
  const f = fixture();
  await f.start();
  f.state.fail = true;
  const checking = f.controller.action("update-check");
  f.events["century-update-available"]({ payload: { ...available, version: "0.3.0" } });
  assert.equal(f.state.updates.phase, "checking");
  await checking;
  assert.equal(f.state.updates.version, "0.3.0");
  assert.equal(f.state.updates.notice, true);
  assert.equal(f.state.updates.phase, "available");
});

test("About states, escaped notes, Thai copy and indeterminate progress", () => {
  globalThis.document = { documentElement: {dataset: {theme:"dark"}} };
  const { state } = fixture();
  for (const [phase, copy] of Object.entries({off:"Updates are off",checking:"Checking for updates",available:"What's new",installing:"Downloading",error:"Retry",current:"up to date"})) {
    state.updates = { ...available, phase };
    const html = settingsPage(state);
    assert.ok(html.includes(copy),phase);
    assert.ok(!html.includes("<img src=x>"));
    if (phase === "installing") assert.doesNotMatch(html, /<progress[^>]*value=/);
  }
  state.settings.language = "th";
  state.updates = { ...available, phase:"available" };
  assert.match(settingsPage(state), /ติดตั้งและรีสตาร์ต/);
});

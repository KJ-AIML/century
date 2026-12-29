// Save in the relay dialog works again after the OS vault refused, and still stops when the
// profile was changed somewhere else. Run: node tests/relay-profile-save.mjs
import assert from "node:assert/strict";

globalThis.localStorage ??= { getItem: () => null, setItem() {} };
const { profileAction } = await import("../ui/relay-profiles.js");

async function saveTwice(message, listed = 6) {
  const alert = {}, form = { querySelector: (s) => (s === "[role=alert]" ? alert : s === "output" ? {} : {}), reset() {} };
  const dialog = { setAttribute() {}, querySelector: () => form, showModal() {}, remove() {}, close() { this.closed = true; } };
  globalThis.document = { createElement: () => dialog, body: { append() {} } };
  globalThis.FormData = class { get(name) { return { secret: "new-key", label: "Work" }[name]; } };
  const row = { id: "p", label: "Work", origin: "https://relay.example", state: "connected", generation: 4, spaces: [] };
  const sent = [];
  let refuse = true;
  const invoke = async (op, p) => {
    if (op === "relay.list") return [{ ...row, generation: listed }];
    sent.push([op, p.generation]);
    if (refuse) { refuse = false; throw Error(message); }
    return [{ ...row, generation: 8 }];
  };
  const state = { settings: { language: "en" }, relayProfiles: [row] };
  await profileAction(state, { dataset: { act: "profile-edit", id: "p" }, focus() {} }, invoke, () => {});
  const save = async () => {
    form.onsubmit({ preventDefault() {}, stopPropagation() {} });
    await new Promise((r) => setTimeout(r, 0));
  };
  await save();
  assert.equal(alert.textContent, message);
  assert.ok(!dialog.closed);
  await save();
  return sent;
}

assert.deepEqual(await saveTwice("Device vault is locked or unavailable."), [["relay.rotate", 4], ["relay.rotate", 6]]);
// Somebody else changed it too, before the list was read.
assert.deepEqual(await saveTwice("Device vault is locked or unavailable.", 7), [["relay.rotate", 4], ["relay.rotate", 4]]);
assert.deepEqual(await saveTwice("Relay changed. Refresh before editing."), [["relay.rotate", 4], ["relay.rotate", 4]]);
console.log("ok - relay dialog saves again after the vault refused");

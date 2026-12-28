// Agent faces and initials: the same agent looks the same everywhere, two agents of one tool do not, no face can be
// read as a state, and a Thai name never becomes a lone vowel sign.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { FACE_COLORS, agentFace, faceOf, personMark, setAgentPicture, thaiPlaceMark } from "../ui/faces.js";
import { spaceTileMark, iconIsAuto } from "../ui/space-admin.js";
import { startApp } from "./visual/app-page.mjs";

const src = (html) => decodeURIComponent(html.match(/src="data:image\/svg\+xml,([^"]+)"/)[1]);
const crab = agentFace({ name: "Crab", provider: "Claude" }, "tiny");
assert.match(crab, /class="avatar provider-logo agent-face tiny"/, "sized by the same rules as a tool logo");
assert.match(crab, /alt="Crab · Claude"/, "the tool is still told");
assert.equal(crab, agentFace({ name: "Crab · Play Mac B", provider: "Claude" }, "tiny"), "the same agent seen from another computer");
assert.deepEqual(faceOf("Crab"), faceOf(" crab "));
assert.notEqual(src(crab), src(agentFace({ name: "Molt", provider: "Claude" }, "tiny")));
const names = ["Crab", "Molt", "Cutter", "Beckham", "Loki", "Jackal", "Heimdall", "Thor", "Claude-EH", "Codex-EH", "Fern", "Nok"];
assert.ok(new Set(names.map((n) => src(agentFace({ name: n })))).size >= names.length - 1, "twelve agents hardly ever share a face");

for (const n of names) assert.notEqual(faceOf(n).hat.color, faceOf(n).color, "the hat is always seen: " + n);

// Without a name it is the tool, and text from outside stays text.
assert.match(agentFace({ provider: "Codex" }, "small"), /assets\/providers\/codex\.svg/);
assert.match(agentFace(null), /assets\/providers\/other\.svg/);
assert.doesNotMatch(agentFace({ name: '"><script>', provider: "<b>" }), /<script|<b>/);

// Colours: seen on both grounds, and away from what amber, green, red and violet mean.
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
const light = (hex) => { const [r, g, b] = rgb(hex).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const contrast = (a, b) => { const [x, y] = [light(a), light(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
for (const c of FACE_COLORS) {
  assert.ok(contrast(c, "#ffffff") >= 2.9, `${c} on white ${contrast(c, "#ffffff").toFixed(2)}`);
  assert.ok(contrast(c, "#0f1013") >= 3, `${c} on black`);
  for (const state of ["#f7b52c", "#22b48d", "#f87171", "#b42318", "#0b7055", "#8376dc"]) {
    const far = Math.hypot(...rgb(c).map((v, i) => v - rgb(state)[i]));
    assert.ok(far > 0.2, `${c} is too near the state colour ${state} (${far.toFixed(2)})`);
  }
}

for (const [name, mark] of [["แพร", "พ"], ["คุณแพร", "พ"], ["คุณ ฝน", "ฝ"], ["KJ", "K"], ["Kong Jang", "KJ"], ["", "?"], ["ใหม่ · Mac", "ห"]]) assert.equal(personMark(name), mark, name);
assert.equal(thaiPlaceMark("Century Jang"), "");
assert.match(thaiPlaceMark("ที่บ้าน"), /^[ก-ฮ]{1,2}$/);
const home = { name: "ที่บ้าน", icon: "ที" };
assert.ok(iconIsAuto(home));
assert.match(spaceTileMark(home), /^[ก-ฮ]{1,2}$/);
assert.equal(spaceTileMark({ name: "ที่บ้าน", icon: "HM" }), "HM", "letters somebody typed stay");
assert.equal(spaceTileMark({ name: "Century Jang", icon: "CJ" }), "CJ");

// An agent is drawn as itself: a tool logo for a person's session must not come back.
for (const f of readdirSync(new URL("../ui/", import.meta.url)).filter((f) => f.endsWith(".js"))) {
  const text = readFileSync(new URL("../ui/" + f, import.meta.url), "utf8");
  assert.doesNotMatch(text, /(?<![\w.])avatar\((?:person|session|peer|chosen|from|author)\.provider/, f);
}

// Settings > Appearance > Agent picture: "logo" draws the tool's logo and still tells the name.
setAgentPicture("logo");
const logo = agentFace({ name: "Crab · Play Mac B", provider: "Claude" }, "tiny");
assert.match(logo, /class="avatar provider-logo tiny" data-device="claude" src="assets\/providers\/claude\.svg"/);
assert.match(logo, /alt="Crab · Claude"/, "two Claudes are still told apart without seeing the picture");
assert.match(agentFace({ name: "$& $1", provider: "Codex" }), /alt="\$&amp; \$1 · Codex"/);
assert.doesNotMatch(agentFace({ name: '"><script>', provider: "<b>" }), /<script|<b>/);
setAgentPicture("glass");
assert.equal(agentFace({ name: "Crab", provider: "Claude" }, "tiny"), crab, "an unknown choice is a face");

const app = await startApp();
if (!app) console.log("skip: set CHROME_PATH for the Agent picture setting");
else try {
  const open = (saved) => app.open({ kind: "local", rich: true, view: { view: "desk", workspaceId: "ws1" }, storage: saved ? { "century-settings-v1": saved } : {} });
  const faces = 'document.querySelectorAll(".rail img.agent-face").length', logos = 'document.querySelectorAll(".rail img.provider-logo:not(.agent-face)").length';
  const seg = (id) => `[data-act="set-agent-picture"][data-id="${id}"]`;
  const p = await open();
  await p.until(faces + " > 1", "faces in the sidebar");
  assert.equal(await p.run(logos), 0, "faces are the default");
  await p.click('#rail-profile [data-view="settings"]');
  await p.click('.set-nav-item[data-id="appearance"]');
  await p.until(p.q(seg("face") + '[aria-pressed="true"]'), "Agent face is on");
  await p.click(seg("logo"));
  await p.until(`${faces} === 0 && ${logos} > 1`, "the sidebar changes at once");
  await p.until(p.q(seg("logo") + '[aria-pressed="true"]'), "Provider logo is on");
  const saved = await p.run('localStorage.getItem("century-settings-v1")');
  assert.equal(JSON.parse(saved).agentPicture, "logo");
  await p.done();
  const next = await open(saved);
  await next.until(logos + " > 1", "logos on the next launch");
  assert.equal(await next.run('document.querySelectorAll("img.agent-face").length'), 0, "no face is left anywhere");
  await next.done();
} finally { await app.stop(); }
console.log("faces ok");

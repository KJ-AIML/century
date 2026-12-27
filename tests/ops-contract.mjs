// Contract check: every op the UI sends through `invoke("op", ...)` must be handled by the
// desktop backend (src-tauri/src/lib.rs `route`, controller.rs `dispatch`, spaces.rs
// `dispatch_space`). Catches UI calls to ops that do not exist, like `desktop.pickFolder`
// (KJ, 2026-12-10) and `project.installSkill`.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OP = String.raw`[a-z][A-Za-z]*(?:\.[A-Za-z]+)*`;

export function uiOps(sources) {
  const found = new Map();
  // `invoke("op"`, `app.invoke("op"`, `row.options.invoke("op"`; template literals without ${}.
  const re = new RegExp(String.raw`\binvoke\(\s*(["'\`])(${OP})\1`, "g");
  for (const [file, text] of sources) {
    for (const m of text.matchAll(re)) {
      const op = m[2];
      if (op === "dispatch") continue; // the Tauri command itself (ui/app.js `invoke`)
      const line = text.slice(0, m.index).split("\n").length;
      if (!found.has(op)) found.set(op, []);
      found.get(op).push(`${file}:${line}`);
    }
  }
  return found;
}

export function rustOps(sources) {
  const ops = new Set();
  // Match-arm patterns: `"op" =>`, `"op" |`, `| "op"`, and guards like `op == "op"`.
  const re = new RegExp(String.raw`(?:^|\|)\s*"(${OP})"\s*(?==>|\|)|\|\s*"(${OP})"|\bop\s*==\s*"(${OP})"`, "gm");
  for (const text of sources) {
    for (const m of text.matchAll(re)) ops.add(m[1] || m[2] || m[3]);
  }
  return ops;
}

const uiDir = join(root, "ui");
const ui = uiOps(
  readdirSync(uiDir)
    .filter((f) => f.endsWith(".js"))
    .map((f) => [`ui/${f}`, readFileSync(join(uiDir, f), "utf8")]),
);
const rust = rustOps(
  ["lib.rs", "controller.rs", "spaces.rs", "controller/profiles.rs", "controller/colab.rs"].map((f) => readFileSync(join(root, "src-tauri", "src", f), "utf8")),
);

// Self-test of the extractors on the shapes that matter.
assert.deepEqual([...uiOps([["x", 'invoke("a.b", {}); app.invoke(\'c.d\'); invoke(`e.f`); invoke(op)']]).keys()], ["a.b", "c.d", "e.f"]);
assert.deepEqual(
  [...rustOps(['if op == "v.w" {}\nmatch op {\n "a.b" => 1,\n "c.d" | "e.f" => 2,\n | "g.h" => 3, _ => 4 }'])].sort(),
  ["a.b", "c.d", "e.f", "g.h", "v.w"],
);
assert.ok(rust.size > 40, `expected the backend op table, found ${rust.size} ops`);
assert.ok(ui.size > 40, `expected the UI ops, found ${ui.size} ops`);
for (const op of ["desktop.updateStatus", "desktop.checkForUpdate", "desktop.installUpdate"]) {
  assert.ok(rust.has(op), `Missing native updater operation: ${op}`);
  assert.ok(ui.has(op), `Missing updater UI call: ${op}`);
}

const missing = [...ui].filter(([op]) => !rust.has(op));
assert.deepEqual(
  missing.map(([op, where]) => `${op} (${where.join(", ")})`),
  [],
  "The UI invokes ops the desktop backend does not handle",
);
console.log(`ops-contract: ${ui.size} UI ops, all handled by the backend (${rust.size} ops).`);

// The app has no build step: a macOS WebView reads ui/ as it is. One regular expression that an
// older WebKit can't read stops its whole module, and the window stays on "Opening Century…".
//   node tests/older-webkit.mjs
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { firstSentence } from "../ui/agent-library.js";

const ui = join(dirname(fileURLToPath(import.meta.url)), "..", "ui");
const TOO_NEW = [
  [/\(\?<[=!]/, "regular expression lookbehind (Safari 16.4)"],
  [/\/[a-z]*v[a-z]*\.(?:test|exec)\(/, "regular expression v flag (Safari 17)"],
];
const files = readdirSync(ui, { recursive: true }).map(String).filter((f) => /\.m?js$/.test(f));
assert.ok(files.length > 100, "found the ui files");
for (const file of files) {
  readFileSync(join(ui, file), "utf8").split("\n").forEach((line, i) => {
    if (/^\s*(?:\/\/|\*)/.test(line)) return;
    for (const [found, what] of TOO_NEW) assert.ok(!found.test(line), `${relative(".", join(ui, file))}:${i + 1} uses a ${what}`);
  });
}

// The same answers as the lookbehind it replaced.
const before = (text) => String(text || "").split(new RegExp("(?<=[.!?。])\\s"))[0];
for (const text of ["", null, "One. Two.", "No end", "v1.2 is out. Next", "ไทย。 ต่อ", "Really?! Yes", "a\nb. c", " . x", "End.", "Hi!\nThere", "...  x"]) {
  assert.equal(firstSentence(text), before(text).replace(/\s+/g, " ").trim(), JSON.stringify(text));
}
console.log(`older-webkit: ${files.length} files, ok`);

#!/usr/bin/env node
// Token lint (report only, never fails yet): counts the design-system drift that
// docs/design-system/00-audit.md measured, so each migration PR can show the numbers move.
//
//   node tests/visual/token-lint.mjs          # table
//   node tests/visual/token-lint.mjs --json   # machine-readable
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, resolve, dirname, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const UI = join(ROOT, "ui");
const TOKENS = join(UI, "tokens");

// Own CSS: ui/*.css, ui/tokens/*.css, ui/assets/*.css (vendor xterm excluded).
const files = [UI, TOKENS, join(UI, "assets")]
  .filter(existsSync)
  .flatMap((d) => readdirSync(d).filter((f) => f.endsWith(".css")).map((f) => join(d, f)))
  .sort();

const strip = (css) => css.replace(/\/\*[\s\S]*?\*\//g, "");
const decls = (css) => [...css.matchAll(/(?:^|[;{\s])(-?-?[a-z][a-z0-9-]*)\s*:\s*([^;{}]+)/gi)].map((m) => [m[1].toLowerCase(), m[2].trim()]);
const HEX = /#[0-9a-f]{3,8}\b/gi;
const RGB = /rgba?\([^)]*\)/gi;
const normColour = (c) => {
  c = c.toLowerCase().replace(/\s+/g, "");
  if (/^#[0-9a-f]{3,4}$/.test(c)) c = "#" + [...c.slice(1)].map((x) => x + x).join("");
  return c;
};
const pxValues = (v) => [...v.matchAll(/(-?\d*\.?\d+)(px|rem|em)\b/g)].map((m) => m[1] + m[2]);

const total = { fontSizes: new Set(), weights: new Set(), spacing: new Set(), radii: new Set(), shadows: new Set(), colours: new Set(), important: 0, hexOutside: 0, rgbOutside: 0, customProps: new Set(), varUses: 0, colorMix: 0, oklch: 0 };
const perFile = [];

for (const file of files) {
  const css = strip(readFileSync(file, "utf8"));
  const inTokens = file.startsWith(TOKENS);
  const f = { file: relative(ROOT, file), important: (css.match(/!important/g) || []).length, hex: (css.match(HEX) || []).length, rgb: (css.match(RGB) || []).length, customProps: 0, varUses: (css.match(/var\(--/g) || []).length };
  for (const [prop, raw] of decls(css)) {
    const v = raw.replace(/!important/g, "").trim();
    if (prop.startsWith("--")) { f.customProps++; total.customProps.add(prop); }
    if (prop === "font-size") total.fontSizes.add(v);
    else if (prop === "font-weight") total.weights.add(v);
    else if (/^(padding|margin|gap|row-gap|column-gap)(-|$)/.test(prop)) pxValues(v).forEach((x) => total.spacing.add(x.replace(/^-/, "")));
    else if (/border(-[a-z]+)*-radius$/.test(prop) || prop === "border-radius") pxValues(v).forEach((x) => total.radii.add(x)), /%/.test(v) && total.radii.add(v.match(/\d+%/)[0]);
    else if (prop === "box-shadow") total.shadows.add(v.replace(/\s+/g, " "));
    if (prop === "font") { const m = v.match(/(\d+)\s+(\d*\.?\d+px)/); if (m) { total.weights.add(m[1]); total.fontSizes.add(m[2]); } }
  }
  for (const c of [...(css.match(HEX) || []), ...(css.match(RGB) || [])]) total.colours.add(normColour(c));
  total.important += f.important;
  total.varUses += f.varUses;
  total.colorMix += (css.match(/color-mix\(/g) || []).length;
  total.oklch += (css.match(/oklch\(/g) || []).length;
  if (!inTokens) { total.hexOutside += f.hex; total.rgbOutside += f.rgb; }
  f.outsideTokens = !inTokens && f.hex + f.rgb > 0;
  perFile.push(f);
}

const literal = (set) => [...set].filter((v) => !/var\(|calc\(|inherit|initial|unset|clamp\(|min\(|max\(/.test(v));
const summary = {
  files: files.length,
  fontSizes: literal(total.fontSizes).length,
  fontWeights: literal(total.weights).length,
  spacingValues: total.spacing.size,
  radii: total.radii.size,
  shadows: literal(total.shadows).length,
  distinctColours: total.colours.size,
  important: total.important,
  hexOutsideTokens: total.hexOutside,
  rgbOutsideTokens: total.rgbOutside,
  customPropsDefined: total.customProps.size,
  varUses: total.varUses,
  colorMix: total.colorMix,
  oklch: total.oklch,
};

if (process.argv.includes("--json")) {
  console.log(JSON.stringify({ summary, perFile, scales: { fontSizes: literal(total.fontSizes).sort(), fontWeights: literal(total.weights).sort(), spacing: [...total.spacing].sort(), radii: [...total.radii].sort() } }, null, 1));
} else {
  console.log("Century token lint (report only; targets from docs/design-system/01-decisions-v0.md)\n");
  const target = { fontSizes: "8", fontWeights: "3", spacingValues: "12", radii: "6", hexOutsideTokens: "0", rgbOutsideTokens: "0" };
  for (const [k, v] of Object.entries(summary)) console.log(`  ${k.padEnd(20)} ${String(v).padStart(6)}${target[k] ? `   (target ${target[k]})` : ""}`);
  console.log("\n  file                                   hex   rgb  !imp  props  var()");
  for (const f of perFile) console.log(`  ${f.file.padEnd(38)} ${String(f.hex).padStart(4)} ${String(f.rgb).padStart(5)} ${String(f.important).padStart(5)} ${String(f.customProps).padStart(6)} ${String(f.varUses).padStart(6)}`);
}
process.exit(0);

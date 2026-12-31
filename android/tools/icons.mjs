// Writes the app's icons and theme colours from Century's own (ui/visuals.js, ui/tokens), so the phone
// and the desktop look the same.   node android/tools/icons.mjs
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const root = join(dirname(fileURLToPath(import.meta.url)), "../.."), out = join(root, "android/app/src/main/kotlin/dev/century/app/ui");
const NAMES = ["activity", "agents", "alert", "arrow", "ask", "bell", "board", "book", "bookmark", "branch", "card", "chat", "check", "clip", "clock", "cloud", "copy", "corner", "dots", "down", "eye", "eye-off", "file", "flag", "folder", "gauge",
  "hash", "image", "inbox", "info", "key", "laptop", "left", "link", "list", "monitor", "moon", "open", "pencil", "people", "pin", "play", "plus", "prompt", "refresh", "right", "search", "send", "settings", "shield", "stack", "stop", "sun", "tool", "trash", "up", "user", "x", "box", "leave", "chart", "minimize"];
const src = readFileSync(join(root, "ui/visuals.js"), "utf8"), start = src.indexOf("const paths = {");
const paths = new Function(src.slice(start, src.indexOf("\n};", start) + 3) + "\nreturn paths;")();
const num = (tag, k, d = 0) => Number(tag.match(new RegExp(`\\b${k}="([^"]+)"`))?.[1] ?? d);
const shape = (tag) => {
  if (tag.startsWith("<path")) return tag.match(/\bd="([^"]+)"/)[1].replace(/^m/, "M0 0m"); // a path of its own starts at 0,0, one after another would not

  if (tag.startsWith("<circle")) { const x = num(tag, "cx"), y = num(tag, "cy"), r = num(tag, "r"); return `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0z`; }
  if (tag.startsWith("<rect")) { const x = num(tag, "x"), y = num(tag, "y"), w = num(tag, "width"), h = num(tag, "height"), r = num(tag, "rx"), c = (a, b) => (r ? `a${r} ${r} 0 0 1 ${a} ${b}` : ""); return `M${x + r} ${y}h${w - 2 * r}${c(r, r)}v${h - 2 * r}${c(-r, r)}h${2 * r - w}${c(-r, -r)}v${2 * r - h}${c(r, -r)}z`; }
  throw new Error("Unknown shape: " + tag);
};
// Only the phone needs these.
Object.assign(paths, {
  at: '<circle cx="12" cy="12" r="4"/><path d="M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-4 8"/>',
  qr: '<path d="M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h2v2h-2zM18 14h2v6h-6v-2M18 18h2"/>',
  camera: '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>',
});
NAMES.push("at", "qr", "camera");
const missing = NAMES.filter((n) => !paths[n]); if (missing.length) console.log("not in the app:", missing.join(", "));
const rows = NAMES.filter((n) => paths[n]).map((n) => `    "${n}" to "${[...paths[n].matchAll(/<\w+[^>]*>/g)].map((m) => shape(m[0])).join("")}",`);
writeFileSync(join(out, "IconPaths.kt"), `package dev.century.app.ui\n\n// Written by android/tools/icons.mjs from ui/visuals.js. Do not edit.\ninternal val ICON_PATHS: Map<String, String> = mapOf(\n${rows.join("\n")}\n)\n`);

const P = Object.fromEntries([...readFileSync(join(root, "ui/tokens/primitives.css"), "utf8").matchAll(/(--c-[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2]])), css = readFileSync(join(root, "ui/tokens/semantic.css"), "utf8");
const block = (sel) => { const i = css.indexOf(sel); if (i < 0) throw new Error(sel); return Object.fromEntries([...css.slice(i, css.indexOf("\n}", i)).matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2]])); };
const dark = block("\n:root {"), themes = { Black: dark, Graphite: { ...dark, ...block('\n:root[data-theme="graphite"] {') }, Light: { ...dark, ...block('\n:root[data-theme="light"] {') } };
const KEYS = "bg-canvas bg-rail bg-surface bg-inset bg-raised bg-selected bg-menu bg-input bg-term bg-scrim border-subtle border-strong border-input fg-default fg-soft fg-muted fg-faint fg-icon fg-on-primary fg-on-approve accent accent-fg accent-soft on-accent ok-fg ok-bg work-fg work-bg warn-fg warn-bg danger-fg danger-bg info-fg info-bg primary-bg approve-bg pill-neutral-bg".split(" ");
const value = (t, v, n = 0) => { const r = v.trim().match(/^var\((--[\w-]+)\)$/); if (!r) return v.trim(); if (n > 9) throw new Error(v); return value(t, t[r[1]] ?? P[r[1]], n + 1); };
const argb = (v) => { const h = v.match(/^#([0-9a-f]{6})$/i); if (h) return "0xFF" + h[1].toUpperCase(); const c = v.match(/^rgba\((\d+), (\d+), (\d+), ([\d.]+)\)$/); if (!c) throw new Error("Unknown colour: " + v); return "0x" + [Math.round(c[4] * 255), c[1], c[2], c[3]].map((n) => Number(n).toString(16).padStart(2, "0")).join("").toUpperCase(); };
const camel = (k) => k.replace(/-(\w)/g, (_, c) => c.toUpperCase());
writeFileSync(join(out, "Colors.kt"), `package dev.century.app.ui\n\nimport androidx.compose.ui.graphics.Color\n\n// Written by android/tools/icons.mjs from ui/tokens. Do not edit.\nclass Colors(\n${KEYS.map((k) => `    val ${camel(k)}: Color,`).join("\n")}\n    val dark: Boolean,\n)\n\n` +
  Object.entries(themes).map(([n, t]) => `internal val ${n} = Colors(\n${KEYS.map((k) => `    ${camel(k)} = Color(${argb(value(t, `var(--${k})`))}),`).join("\n")}\n    dark = ${n !== "Light"},\n)\n`).join("\n"));

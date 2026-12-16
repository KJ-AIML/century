#!/usr/bin/env node
// Skeleton loading states (ui/skeleton.js, ui/skeleton.css; designs/skeletons K-0 … K-12):
// the helpers' markup (aria-hidden blocks, one role="status" per region), the kit CSS (shimmer,
// reduced motion, 150 ms delay, per-theme tokens) and a source check that no ui/*.js renders a
// visible "Loading…" text outside a skeleton region. Insights' "Refreshing…" labels stay as text.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import * as sk from "../ui/skeleton.js";
import { setChatLang } from "../ui/chat-th.js";

const read = (f) => readFileSync(new URL("../" + f, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const count = (html, re) => (html.match(re) || []).length;

// ---- helpers: every block is aria-hidden and shaped by the kit
{
  assert.equal(sk.line(120), '<i class="sk sk-line" aria-hidden="true" style="width:120px"></i>');
  assert.equal(sk.line("60%"), '<i class="sk sk-line" aria-hidden="true" style="width:60%"></i>');
  assert.match(sk.title(), /class="sk sk-title" aria-hidden="true" style="width:160px"/);
  assert.match(sk.avatar(), /class="sk sk-avatar" aria-hidden="true" style="width:32px;height:32px"/);
  assert.match(sk.avatar(20), /width:20px;height:20px/);
  assert.match(sk.icon(), /class="sk sk-icon" aria-hidden="true" style="width:16px;height:16px"/);
  assert.match(sk.icon(14), /width:14px;height:14px/);
  assert.match(sk.row(), /class="sk sk-row" aria-hidden="true" style="width:100%"/);
  assert.match(sk.card(96), /class="sk sk-card" aria-hidden="true" style="width:100%;height:96px"/);
  const p = sk.paragraph();
  assert.match(p, /^<div class="sk-para" aria-hidden="true"/);
  assert.equal(count(p, /class="sk sk-line"/g), 3, "a paragraph is three lines");
  assert.match(p, /width:60%"><\/i><\/div>$/, "the last line is about 60 % wide");
  assert.equal(count(sk.paragraph(["10%", "20%"]), /class="sk sk-line"/g), 2, "or the given widths");
  const r = sk.listRow();
  assert.match(r, /^<div class="sk-list-row" aria-hidden="true"><i class="sk sk-icon"/);
  assert.match(r, /class="sk sk-line sk-meta"/, "icon + title + meta");
  assert.match(sk.listRow({ trail: sk.avatar(20) }), /<span class="sk-trail"><i class="sk sk-avatar"/);
  assert.match(sk.messageRow(), /^<div class="sk-msg" aria-hidden="true"><i class="sk sk-avatar"/);
  assert.match(sk.box(sk.line()), /^<div class="sk-box" aria-hidden="true">/);
  assert.equal(sk.repeat(3, (i) => i), "012");
  // A width never breaks out of the style attribute.
  assert.doesNotMatch(sk.line('1px" onmouseover="x'), /" onmouseover=/);
}

// ---- region: aria-busy, one visually hidden role=status with the (escaped) label
{
  const html = sk.region("Loading <conversation>…", sk.line() + sk.line(), { extra: "x", tone: "surface", attrs: 'data-kind="space"' });
  assert.match(html, /^<div class="sk-region x" aria-busy="true" data-sk-tone="surface" data-kind="space"><span class="sr-only" role="status">Loading &lt;conversation&gt;…<\/span>/);
  assert.equal(count(html, /role="status"/g), 1, "one status per region");
  assert.doesNotMatch(html.replace(/<span class="sr-only" role="status">[^<]*<\/span>/, ""), /Loading/, "no visible loading text");
  assert.equal(count(html, /<i [^>]*aria-hidden="true"/g), 2, "the blocks are aria-hidden");
  assert.match(sk.region("x", "", { tag: "section" }), /^<section class="sk-region" aria-busy="true">.*<\/section>$/);
  assert.equal(sk.status("Loading…"), '<span class="sr-only" role="status">Loading…</span>');
}

// ---- Thai: the existing localized strings are the status text
{
  setChatLang({ settings: { language: "th" } });
  const { threadRows, taskEvidence } = await import("../ui/views.js");
  const s = { threadFor: "", thread: [], settings: { language: "th" } };
  assert.match(threadRows(s, { id: "t1" }), /role="status">กำลังโหลดบทสนทนา…<\/span>/);
  assert.match(taskEvidence(s, { id: "t1" }), /role="status">กำลังโหลดหลักฐาน…<\/span>/);
  setChatLang({ settings: {} });
  assert.match(threadRows(s, { id: "t1" }), /aria-busy="true"><span class="sr-only" role="status">Loading conversation…<\/span>/);
}

// ---- the kit CSS and its wiring
{
  const css = read("ui/skeleton.css");
  assert.match(css, /animation: sk-appear 1ms linear 150ms both, sk-sweep 1\.4s linear infinite;/, "1.4 s linear infinite sweep, shown after 150 ms");
  assert.match(css, /@keyframes sk-appear \{ from \{ opacity: 0; \} to \{ opacity: 1; \} \}/);
  assert.match(css, /@keyframes sk-sweep \{ from \{ background-position: 100% 0; \} to \{ background-position: 0% 0; \} \}/, "left to right");
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\n  \.sk \{ background-image: none; animation: sk-appear 1ms linear 150ms both; \}/, "static under reduced motion");
  assert.match(css, /\.sk-title \{ height: 12px; \}/);
  assert.match(css, /\.sk-row \{ height: 28px; border-radius: 6px; \}/);
  assert.match(css, /\.sk-card \{ border-radius: 8px; \}/);
  assert.match(css, /\.sk-para \{ display: flex; flex-direction: column; gap: 8px; \}/);
  const index = read("ui/index.html");
  assert.ok(index.includes('<link rel="stylesheet" href="skeleton.css" />'), "skeleton.css is loaded");
  assert.ok(index.indexOf('href="skeleton.css"') > index.indexOf('href="controls.css"'), "after the page stylesheets");
  const prim = read("ui/tokens/primitives.css"), sem = read("ui/tokens/semantic.css");
  for (const [name, hex] of [["onyx-11", "#1a1a1d"], ["onyx-12", "#1e1e21"], ["onyx-15-b", "#242428"], ["onyx-16", "#26262a"], ["onyx-17", "#2a2a2e"], ["onyx-20", "#303035"]])
    assert.ok(prim.includes(`--c-${name}: ${hex};`), `owner-approved colour ${hex}`);
  const black = sem.slice(0, sem.indexOf(':root[data-theme="graphite"]'));
  for (const [role, value] of [["block", "onyx-11"], ["hi", "onyx-16"], ["surface-block", "onyx-12"], ["surface-hi", "onyx-17"], ["raised-block", "onyx-15-b"], ["raised-hi", "onyx-20"]])
    assert.ok(black.includes(`--skeleton-${role}: var(--c-${value});`), `Black --skeleton-${role}`);
  for (const theme of ["graphite", "light"]) {
    const block = sem.slice(sem.indexOf(`:root[data-theme="${theme}"] {`));
    const body = block.slice(0, block.indexOf("\n}"));
    for (const role of ["block", "hi", "surface-block", "surface-hi", "raised-block", "raised-hi"]) assert.match(body, new RegExp(`--skeleton-${role}: var\\(--c-`), `${theme} --skeleton-${role}`);
  }
}

// ---- source check: no visible "Loading…" outside skeleton regions
{
  const files = readdirSync(new URL("../ui/", import.meta.url)).filter((f) => f.endsWith(".js") && f !== "chat-th.js" && f !== "skeleton.js");
  const bad = [];
  for (const f of files) {
    read("ui/" + f).split("\n").forEach((line, i) => {
      const code = line.trim();
      if (code.startsWith("//") || code.startsWith("*") || code.startsWith("/*")) return;
      if (!/["'`][^"'`]*\b(Loading\b|Querying live)[^"'`]*["'`]/.test(code)) return;
      if (/sk\.(region|status)\(|Skeleton\(/.test(code)) return; // the status of a skeleton region
      if (/"Loading[^"]*": "/.test(code)) return; // a translation table entry
      if (f === "app.js" && /menuLoading: /.test(code)) return; // the select menu's status text (select-menu.js)
      bad.push(`ui/${f}:${i + 1}: ${code.slice(0, 120)}`);
    });
  }
  assert.deepEqual(bad, [], "visible loading text outside a skeleton region");
  // Insights keeps "Refreshing…" as a label of an action in progress (designs/skeletons judgement call 2).
  assert.match(read("ui/insights.js"), /"Refreshing…"/);
}

console.log("PASS skeleton: kit helpers, region a11y, Thai status, CSS rules and tokens, no visible Loading… outside skeletons");

// A used-up plan is one notice, and its agents start when the owner says (ui/paused.js); Enter sends
// (ui/app.js). The clicks (EN and TH) need CHROME_PATH.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { attentionItems, sessionAttention } from "../ui/portfolio.js";
import { autostartNotice } from "../ui/agent-autostart.js";
import { needsEvents } from "../ui/notify.js";
import { noteQuotas } from "../ui/swap.js";
import { pausedBar, pausedCard } from "../ui/paused.js";
import { needsMeta } from "../ui/needs.js";
import { startApp } from "./visual/app-page.mjs";

const now = Date.now(), H = 3600000;
const agent = (id, name, ws, more = {}) => ({ id, name, workspaceId: ws, provider: "Claude", mode: "linked", status: "idle", updatedAt: now, ...more });
const base = {
  workspaces: [{ id: "a", name: "Century" }, { id: "b", name: "Emblem" }], tasks: [], requests: [], inputs: [], prompts: [],
  sessions: [agent("1", "Crab", "a", { context: { state: "limit", stateAt: now, reason: "x" } }), agent("2", "Loki", "b", { context: { state: "limit", stateAt: now, reason: "x" } }), agent("3", "Hussle", "a", { provider: "Codex" })],
};
const plan = { account: "Claude", provider: "Claude", why: "You've hit your weekly limit", resetAt: now + H, since: now, backAt: 0, seen: 0 };
const held = ["1", "2"].map((sessionId) => ({ sessionId, account: "Claude", since: now, waiting: 2 }));
const withPlan = (p) => ({ ...base, paused: { plans: [{ ...plan, ...p }], agents: held } });

assert.equal(attentionItems(base).owner.length, 2, "without the pause each agent has its own");
const out = attentionItems(withPlan({})).owner;
assert.deepEqual(out.map((x) => [x.kind, x.row.label]), [["plan", "Claude ran out, 2 agents stopped"]]);
assert.equal(sessionAttention(out).size, 0);
assert.equal(needsMeta(out[0]).label, "Out of quota");
assert.deepEqual([...needsEvents(withPlan({})).values()].map((e) => [e.title, e.body]), [["Out of quota", "Claude ran out, 2 agents stopped"]], "one notification");
assert.equal(attentionItems(withPlan({ seen: 1 })).owner.length, 0);
assert.deepEqual(attentionItems(withPlan({ backAt: now })).owner.map((x) => x.row.label), ["Claude can be used again"]);
assert.ok([...needsEvents(withPlan({ backAt: now })).keys()][0] !== [...needsEvents(withPlan({})).keys()][0], "its return is told too");

// Nearly out: also one, unless it is a single agent.
noteQuotas({ accounts: [{ id: "native:Claude", provider: "Claude", groups: [{ title: "x", rows: [{ label: "Weekly limit", remainingPercent: 4, resetAtMs: now + H }] }] }] });
const low = { ...base, sessions: base.sessions.map((x) => ({ ...x, context: null })), stopLine: { held: held.map((x) => ({ sessionId: x.sessionId, what: "wake", since: now, why: { left: 4, resetAt: now + H } })) } };
assert.deepEqual(attentionItems(low).owner.map((x) => [x.kind, x.row.label]), [["plan", "Claude is almost out of quota"]]);
assert.deepEqual(attentionItems({ ...low, stopLine: { held: low.stopLine.held.slice(0, 1) } }).owner.map((x) => x.kind), ["held"]);
noteQuotas({ accounts: [] });

// Where the owner starts them again.
assert.equal(pausedBar(withPlan({}), "a"), "", "nothing to start while it is out");
assert.match(pausedBar(withPlan({ backAt: now }), "a"), /1 agent waiting for you to start.*Crab.*data-project="a"/s);
const left = { ...base, paused: { plans: [], agents: [{ sessionId: "2", account: "", since: now, waiting: 0 }] } };
assert.equal(attentionItems(left).owner.filter((x) => x.kind === "plan").length, 0, "left off when Century opened: no notice");
assert.match(pausedBar(left, "b"), /Loki/);
assert.match(pausedCard(left, left.sessions[1]), /data-session="2"/);
assert.match(pausedCard(withPlan({}), base.sessions[0]), /Claude ran out.*Try now/s);
assert.equal(pausedCard(left, left.sessions[0]), "");
assert.equal(autostartNotice({ id: "x", state: "done", restarted: [{ name: "Crab" }], failed: [], waiting: 5 }).text, "Restarted Crab · 5 in other projects wait until you start them.");
console.log("PASS paused agents");

const app = await startApp();
if (!app) process.exit(0);
const OUT = new URL("./visual/out/paused/", import.meta.url);
mkdirSync(OUT, { recursive: true });
try {
  await Promise.all(["en", "th"].map(async (lang) => {
    const p = await app.open({ lang, kind: "local", rich: true, view: { view: "desk", workspaceId: "ws1" } });
    const shot = async (name) => (await p.sleep(400), writeFileSync(new URL(`${name}-${lang}.png`, OUT), await p.screenshot()));
    await p.run(`(() => {
      const core = window.__TAURI__.core, real = core.invoke;
      window.__ops = []; window.__paused = null;
      const row = (label, left, hours) => ({ label, remainingPercent: left, quotaAvailable: false, resetAtMs: Date.now() + hours * 3600000 });
      core.invoke = async (cmd, args) => {
        const op = args?.op || cmd, q = args?.payload || {};
        // What store/claude_usage.rs answers.
        if (op === "quotas.live") return { fetchedAt: Date.now(), accounts: [{ id: "native:Claude", provider: "Claude", label: "Claude Code · local CLI", plan: null, status: "ok", fetchedAt: Date.now(),
          groups: [{ title: "CLAUDE MODELS", rows: [row("5-hour limit", 76.5, 3), row("Weekly limit", 59, 50)] }] }] };
        if (op.startsWith("desktop.paused")) { window.__ops.push([op, q]); return { freed: [{ id: "s1", cut: true }] }; }
        const res = await real(cmd, args);
        if (op === "snapshot") for (const s of res.sessions) if (s.provider === "Claude") s.context = { pct: 42, used: 84000, window: 200000, state: "", source: "statusline" };
        return op === "snapshot" && window.__paused ? { ...res, paused: window.__paused } : op === "board.rev" ? { rev: Math.random() } : res;
      };
    })()`);
    await p.run(`document.querySelector('[data-act="task"][data-id="t1"]').click()`); await p.sleep(900);
    // Enter sends, Shift+Enter and an IME's Enter do not.
    const sent = await p.run(`(async () => {
      let sent = 0; const box = document.querySelector("#message");
      box.form.addEventListener("submit", (e) => { e.preventDefault(); e.stopImmediatePropagation(); sent++; }, true);
      box.value = "hello"; box.dispatchEvent(new Event("input", { bubbles: true })); box.focus();
      const key = (more) => { const e = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, ...more }); box.dispatchEvent(e); return [sent, e.defaultPrevented]; };
      return [key({ shiftKey: true }), key({ isComposing: true }), key({}), key({ ctrlKey: true }), key({ metaKey: true })];
    })()`);
    assert.deepEqual(sent, [[0, false], [0, false], [1, true], [2, true], [3, true]], lang);
    const show = async (more) => {
      await p.run(`(() => { const now = Date.now();
        window.__paused = { plans: [{ account: "Claude", provider: "Claude", why: "You've hit your weekly limit", resetAt: now + 2 * 86400000, since: now - 60000, backAt: 0, seen: 0, ...${JSON.stringify(more)} }],
          agents: ["s1", "s2"].map((sessionId) => ({ sessionId, account: "Claude", since: now - 60000, waiting: 2 })) }; })()`);
      await p.run(`document.querySelector('#nav [data-view="board"]').click()`); await p.sleep(5000);
      await p.run(`document.querySelector('#nav [data-view="inbox"]').click()`); await p.sleep(900);
      await p.run(`document.querySelector('.ny-item[data-kind="plan"]').click()`); await p.sleep(400);
    };
    await show({});
    assert.equal(await p.run(`document.querySelectorAll('.ny-item[data-kind="plan"]').length`), 1);
    assert.equal(await p.run(`document.querySelector('.ny-group-name').textContent`), lang === "th" ? "ทุก Space" : "Every place");
    await shot("1-out");
    await p.run(`document.querySelector('.ny-detail [data-act="paused-seen"]').click()`); await p.sleep(300);
    await show({ backAt: now });
    await shot("2-back");
    await p.run(`document.querySelector('.ny-detail .cr-row [data-act="paused-start"]').click()`); await p.sleep(300);
    assert.deepEqual(await p.run("window.__ops"), [["desktop.pausedSeen", { account: "Claude" }], ["desktop.pausedStart", { account: "Claude", workspaceId: "ws1" }]]);
    await p.run(`document.querySelector('#nav [data-view="sessions"]').click()`); await p.sleep(700);
    await p.run(`document.querySelector('#page .ss-row[data-id="s1"]').click()`); await p.sleep(700);
    assert.equal(await p.run(`document.querySelector('#page [data-act="paused-start"][data-session]').dataset.session`), "s1");
    await shot("3-session");
    // The bar above the message box of a chat, which is outside #page: in line with the box, one row.
    await p.run(`{ const now = Date.now(); window.__paused = { plans: [], agents: ["s1", "s2"].map((sessionId) => ({ sessionId, account: "", since: now, waiting: 0 })) }; }`);
    await p.sleep(5000);
    await p.run(`document.querySelector('[data-act="task"][data-id="t1"]').click()`); await p.sleep(900);
    const bar = await p.run(`(() => { const r = (q) => document.querySelector(q).getBoundingClientRect(), b = r(".desk-reading .paused-bar");
      const box = document.querySelector("#message").closest("form").getBoundingClientRect(), go = r(".paused-bar .button"), text = r(".paused-bar p");
      return { left: b.left - box.left, right: b.right - box.right, gap: box.top - b.bottom, row: Math.abs((go.top + go.bottom) - (text.top + text.bottom)) / 2 }; })()`);
    await shot("5-chat");
    assert.ok(Math.abs(bar.left) <= 1 && Math.abs(bar.right) <= 1 && bar.gap >= 4 && bar.row <= 2, JSON.stringify(bar));
    await p.run(`document.querySelector('#nav [data-view="sessions"]').click()`); await p.sleep(700);
    // The Claude plan in the panel of a Claude agent.
    await p.run(`{ const real = Date.now; Date.now = () => real() + 60000; } // Past the 45 seconds a reading is kept.
      window.__paused = null; [...document.querySelectorAll("#page .ss-row")].find((x) => x.innerText.includes("Claude")).click()`); await p.sleep(900);
    await p.run(`document.querySelector('#page [data-act="context-panel"]').click()`); await p.sleep(900);
    await shot("4-usage");
    assert.match(await p.run(`document.querySelector(".ctx-panel").innerText.replace(/\\s+/g, " ")`), /76\.5%.*59%|77%.*59%/);
  }));
  console.log("PASS paused agents, clicks");
} finally {
  await app.stop();
}

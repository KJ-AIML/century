// The agy CLI account of an Agy agent (ui/agy-accounts.js): the field in New session and in the
// agent's profile, what is sent, and signing in. The clicks (EN and TH) need CHROME_PATH.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { accountField, activeAccount, hasAccounts, signInCommand } from "../ui/agy-accounts.js";
import { draftFrom, profilePayload } from "../ui/agent-profile.js";
import { startApp } from "./visual/app-page.mjs";

const LIST = { installed: true, accounts: [
  { id: "default", name: "SC", main: true, active: false, signedIn: true },
  { id: "work", name: "Work <b>", main: false, active: true, signedIn: true },
  { id: "personal", name: "Personal", main: false, active: false, signedIn: null },
  { id: "client", name: "Client", main: false, active: false, signedIn: false },
] };
const options = (html) => [...html.matchAll(/<option value="([^"]*)"( selected)?>([^<]*)</g)].map((m) => [m[1], Boolean(m[2]), m[3]]);

assert.equal(activeAccount(LIST), "work");
assert.equal(activeAccount({ accounts: [{ ...LIST.accounts[0], active: true }] }), "", "the computer's own account");
assert.equal(activeAccount(null), "");
assert.ok(!hasAccounts(null) && !hasAccounts({ accounts: [LIST.accounts[0]] }) && hasAccounts(null, "work"));
assert.equal(accountField({ installed: false, accounts: [] }, ""), "", "without AGY Swap there is nothing to choose");

const field = accountField(LIST, "work");
assert.deepEqual(options(field), [["", false, "This computer&#39;s main account"], ["work", true, "Work &lt;b&gt; · active for the CLI"], ["personal", false, "Personal"], ["client", false, "Client · CLI not signed in"]]);
assert.ok(!/agy-note|agy-sign-in/.test(field), "nothing to warn about");
const off = accountField(LIST, "client", { th: true, changedFrom: "work" });
assert.match(off, /data-act="agy-sign-in" data-id="client">ล็อกอิน</);
assert.match(off, /แต่ละบัญชีเก็บบทสนทนาแยกกัน/);
assert.ok(!accountField(LIST, "work", { changedFrom: "work" }).includes("keeps its own conversations"));
const gone = accountField(LIST, "old", { saved: "old" });
assert.match(gone, /old · not in AGY Swap/);
assert.match(gone, /the agent cannot start/);
assert.deepEqual(options(accountField(null, "work", { saved: "work" })).map((o) => o[0]), ["", "work"], "the list could not be read: the saved one stays");

assert.equal(signInCommand("client"), "agswitch cli login --profile client");
for (const bad of ["", null, "--help", "a b", "a;rm", "$(x)"]) assert.equal(signInCommand(bad), "", String(bad));

const agy = { provider: "Agy", agyAccount: "work", tools: {}, mcpServers: [] };
assert.equal(profilePayload("x", draftFrom(agy)).agyAccount, "work");
assert.ok(!("agyAccount" in profilePayload("x", draftFrom({ ...agy, provider: "Claude", agyAccount: "" }))), "only Agy sends one");
console.log("PASS agy accounts");

const app = await startApp();
if (!app) process.exit(0);
const OUT = new URL("./visual/out/agy-accounts/", import.meta.url);
mkdirSync(OUT, { recursive: true });
try {
  await Promise.all(["en", "th"].map(async (lang) => {
    const p = await app.open({ lang, kind: "local", rich: true, view: { view: "desk", workspaceId: "ws1" } });
    const shot = async (name) => (await p.sleep(400), writeFileSync(new URL(`${name}-${lang}.png`, OUT), await p.screenshot()));
    const choose = (sel, value) => p.run(`(() => { const x = ${p.q(sel)}; x.value = ${JSON.stringify(value)}; x.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    const FORM = '#modal form[data-form="session"]', ACCOUNT = '#modal select[name="agyAccount"]';
    await p.run(`(() => {
      window.__sent = []; window.__typed = "";
      const core = window.__TAURI__.core, real = core.invoke;
      core.invoke = async (cmd, args) => {
        const op = args?.op || cmd, q = args?.payload || {};
        if (op === "session.create") { window.__sent.push(q); throw "stop here"; }
        if (op === "terminal.write") window.__typed += q.data;
        return real(cmd, args);
      };
    })()`);

    // Without AGY Swap: no field, nothing sent.
    await p.click(".rail-tools .rail-start");
    await p.until(p.q(FORM + ' select[name="provider"]'), "the form");
    await choose(FORM + ' select[name="provider"]', "Agy");
    await p.sleep(300);
    assert.equal(await p.run(`Boolean(${p.q(ACCOUNT)})`), false);
    await p.click(FORM + ' button[type="submit"]');
    await p.until("window.__sent.length === 1", "sent");
    assert.equal(await p.run(`"agyAccount" in window.__sent[0]`), false);
    await p.click('#modal [data-act="close-modal"]');

    // With it: the account the CLI uses, only for Agy, kept while the form changes.
    await p.run(`window.__agyAccounts = ${JSON.stringify(LIST)}`);
    await p.click(".rail-tools .rail-start");
    await p.until(p.q(FORM), "the form again");
    await choose(FORM + ' select[name="provider"]', "Claude");
    await p.sleep(200);
    assert.equal(await p.run(`Boolean(${p.q(ACCOUNT)})`), false, "not for Claude");
    await choose(FORM + ' select[name="provider"]', "Agy");
    await p.until(p.q(ACCOUNT), "the account");
    assert.equal(await p.run(`${p.q(ACCOUNT)}.value`), "work");
    await shot("new-session");
    await choose(ACCOUNT, "client");
    await p.until(p.q('#modal [data-act="agy-sign-in"]'), "sign in");
    assert.equal(await p.run(`${p.q(ACCOUNT)}.value`), "client");
    await choose(ACCOUNT, "personal");
    await p.click(FORM + ' button[type="submit"]');
    await p.until("window.__sent.length === 2", "sent again");
    assert.equal(await p.run("window.__sent[1].agyAccount"), "personal");
    await p.click('#modal [data-act="close-modal"]');

    // The profile: a change says what happens to the conversation; signing in saves it first.
    await p.click('#nav [data-view="sessions"]');
    await p.click('#page .ss-row[data-id="s3"]');
    await p.click('#page .ap-card [data-act="ap-open"]');
    await p.until(p.q(ACCOUNT), "the account in the profile");
    assert.equal(await p.run(`${p.q(ACCOUNT)}.value`), "", "an agent from before stays on the main account");
    const seen = () => p.run(`${p.q(ACCOUNT)}.closest("section").innerText`);
    const kept = lang === "th" ? "แต่ละบัญชีเก็บบทสนทนาแยกกัน" : "Each account keeps its own conversations";
    assert.ok(!(await seen()).includes(kept));
    await choose(ACCOUNT, "personal");
    await p.until(`${p.q(ACCOUNT)}.closest("section").innerText.includes(${JSON.stringify(kept)})`, "the note");
    await p.run(`${p.q(ACCOUNT)}.closest("section").scrollIntoView({ block: "center" })`);
    await shot("profile-changed");
    await choose(ACCOUNT, "client");
    await p.until(p.q('#modal [data-act="ap-agy-sign-in"]'), "sign in from the profile");
    await p.run(`${p.q(ACCOUNT)}.closest("section").scrollIntoView({ block: "center" })`);
    await shot("profile-signed-out");
    assert.equal(await p.run(`(() => { const d = document.querySelector("#modal .dialog, #modal"); return d.scrollWidth > d.clientWidth + 1; })()`), false, "nothing wider than the dialog");
    await p.click('#modal [data-act="ap-agy-sign-in"]');
    await p.until("window.__profileSet", "saved");
    assert.equal(await p.run("window.__profileSet.agyAccount"), "client");
    await p.until(`!document.querySelector("#modal").open`, "the dialog closed");
    await p.until(`window.__typed.includes("agswitch cli login --profile client")`, "the command is typed");
    assert.ok(!/[\r\n]/.test(await p.run("window.__typed")), "the owner presses Enter");
    // An API key does not use the account.
    await p.click('#nav [data-view="sessions"]');
    await p.click('#page .ss-row[data-id="s3"]');
    await p.click('#page .ap-card [data-act="ap-open"]');
    await p.until(p.q(ACCOUNT), "the profile again");
    assert.equal(await p.run(`${p.q(ACCOUNT)}.value`), "client");
    if (await p.run(`Boolean(${p.q('#modal input[name="authMode"][value="apiKey"]')})`)) {
      await p.click('#modal input[name="authMode"][value="apiKey"]');
      await p.until(`!${p.q(ACCOUNT)}`, "no account with an API key");
    }
    await p.done();
  }));
  console.log("PASS agy accounts in the app (en, th)");
} finally { await app.stop(); }

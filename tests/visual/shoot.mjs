#!/usr/bin/env node
// Century visual matrix: renders ui/ in headless Chrome with a fake window.__TAURI__ and
// writes screenshots for Thor's QA gate. See tests/visual/README.md.
//
//   node tests/visual/shoot.mjs                         # shoot the matrix into tests/visual/out/current
//   node tests/visual/shoot.mjs --out DIR               # ... into DIR
//   node tests/visual/shoot.mjs --only space            # only shots whose file name contains "space" (a,b = either)
//   node tests/visual/shoot.mjs --baseline DIR          # shoot, then pixel-diff against DIR
//   node tests/visual/shoot.mjs --compare BASE CURRENT  # pixel-diff two folders, no browser
//
// Exit codes: 0 ok, 1 console/page errors or failed steps, 2 pixel differences found.
import { createServer } from "node:http";
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, statSync } from "node:fs";
import { join, extname, resolve, dirname, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { launch } from "./cdp.mjs";
import { initScript } from "./fixtures.mjs";
import { decodePng, encodePng, diffPng } from "./png.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const UI = resolve(HERE, "../../ui");

const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const OUT = resolve(opt("--out") || join(HERE, "out/current"));
const ONLY = opt("--only");
// --only a,b,c keeps shots whose file name contains any of the parts.
const only = (f) => !ONLY || ONLY.split(",").some((part) => part && f.includes(part));
const BASELINE = opt("--baseline") && resolve(opt("--baseline"));
const CONCURRENCY = Number(opt("--jobs") || 4);

// ---- the matrix (Thor's gate: docs/team/2026-12-09-thor-reply.md) ----
const sizes = [{ width: 1360, height: 880 }, { width: 1040, height: 720 }, { width: 840, height: 570 }];
// Themes (rework R2): mac-dark is Black (the default dark), mac-graphite the second dark, win-light Light.
const combos = [
  { tag: "mac-dark", platform: "macos", theme: "dark", scheme: "dark" },
  { tag: "mac-graphite", platform: "macos", theme: "graphite", scheme: "dark" },
  { tag: "win-light", platform: "windows", theme: "light", scheme: "light" },
];
const space = (channel) => ({ view: "space", activeSpaceId: "sp1", activeSpaceChannelId: channel });
const onboarding = (n) => [
  { click: '[data-act="open-space-onboard"]' },
  { wait: '#modal [data-dialog="space-onboard"] .so-stepper' },
  ...(n > 1 ? [{ click: `#modal [data-act="so-step"][data-id="${n}"]` }, { wait: `#modal .so-step-pill.is-active[data-id="${n}"]` }] : []),
];
const views = [
  ...["en","th"].flatMap(lang => {
    const screen = (mode, steps, kind = "local", spaceMode = "") => ({
      name:"relay-entry-"+mode+"-"+lang, lang, kind, spaceMode, tags:["mac-dark"], widths:[1360],
      view:kind === "welcome" ? {view:"desk"} : {view:"desk",workspaceId:"ws1"}, steps,
    });
    const welcome = [
      {wait:'[data-form="welcome-relay"]'},
      {eval:`(() => { const f=document.querySelector('[data-form="welcome-relay"]').elements;
        f.label.value="Personal"; f.origin.value="https://century-relay.kj-home.workers.dev"; f.secret.value="example-fixture-only"; })()`},
      {click:'[data-act="welcome-test"]'}, {wait:'output[data-result="ok"]'},
    ];
    const members = [
      {click:'.rail [data-act="task"][data-id="t1"]'}, {wait:"#sheet[open] #thread"},
      {click:'#sheet [data-act="desk-tab"][data-id="people"]'},
      {click:'#sheet .task-members [data-act="manage-members"]'}, {wait:".team-relay-card"},
      {wait:'[data-act="team-relay-invite"]:disabled'},
    ];
    return [
      screen("welcome",welcome,"welcome"),
      screen("added",[...welcome,{click:'[data-form="welcome-relay"] [type=submit]'},
        {wait:".sr-picker"},{eval:'window.__mockLog.includes("relay.add") && window.__mockLog.includes("desktop.spaceList")'}],"welcome"),
      screen("settings",[{click:'#rail-profile [data-view="settings"]'},{wait:'body[data-screen="settings"]'},
        {click:'.set-nav-item[data-id="relay"]'},{wait:".rp-row"},{eval:'!document.querySelector(".rp-legacy")'}]),
      screen("members",[...members,{click:".team-advanced summary"}],"local","entry-empty"),
      screen("add",[...members,{click:".team-advanced summary"},{click:'.team-relay-card [data-act="profile-add"]'},{wait:".rp-dialog[open]"}],"local","entry-empty"),
      screen("choose",[...members,{wait:'select[data-change="room-relay"]:required'},
        {eval:`(() => { const s=document.querySelector('[data-change="room-relay"]');
          s.value="sandbox"; s.dispatchEvent(new Event("change",{bubbles:true})); })()`},
        {click:'[data-act="team-relay-invite"]:enabled'},{eval:'window.__inviteRelay === "sandbox"'}],"local","entry-multi"),
    ];
  }),
  { name: "welcome", kind: "welcome", view: { view: "desk" } },
  // R11 first run: the three Table intro screens (true first run), the Welcome after each choice,
  // and the Space setup wizard with long paths and a long Space name.
  { name: "first-run-intro-1", kind: "welcome", intro: true, view: { view: "desk" }, steps: [{ wait: "#page .fr-intro .fr-hero" }] },
  { name: "first-run-intro-2", kind: "welcome", intro: true, view: { view: "desk" }, steps: [{ click: "#page [data-act=intro-next]" }, { wait: "#page .fr-opts" }] },
  { name: "first-run-intro-2-cloud", kind: "welcome", intro: true, view: { view: "desk" }, steps: [{ click: "#page [data-act=intro-next]" }, { wait: "#page .fr-opts" }, { click: '#page .fr-opt[data-id="cloud"]' }, { wait: "#page .fr-mock.is-cloud" }] },
  { name: "first-run-intro-2-local", kind: "welcome", intro: true, view: { view: "desk" }, steps: [{ click: "#page [data-act=intro-next]" }, { wait: "#page .fr-opts" }, { click: '#page .fr-opt[data-id="local"]' }, { wait: "#page .fr-mock.is-local" }] },
  { name: "first-run-intro-3", kind: "welcome", intro: true, view: { view: "desk" }, steps: [{ click: "#page [data-act=intro-next]" }, { wait: "#page .fr-opts" }, { click: '#page .fr-opt[data-id="local"]' }, { wait: "#page .fr-mock.is-local" }, { click: "#page [data-act=intro-next]" }, { wait: "#page .fr-facts" }] },
  { name: "first-run-seated", kind: "welcome", intro: true, keepFocus: true, view: { view: "desk" }, steps: [{ click: "#page [data-act=intro-next]" }, { wait: "#page .fr-opts" }, { click: '#page .fr-opt[data-id="cloud"]' }, { wait: "#page .fr-mock.is-cloud" }, { click: "#page [data-act=intro-next]" }, { wait: "#page .fr-facts" }, { click: "#page [data-act=intro-done]" }, { wait: "#page .fr-welcome .fr-card.is-picked" }] },
  { name: "first-run-skip-key", kind: "welcome", intro: true, keepFocus: true, view: { view: "desk" }, widths: [1360], steps: [{ focus: "#page [data-act=intro-next]" }, { press: "Escape" }, { wait: "#page .fr-welcome" }] },
  ...[1, 2, 3, 4].map((n) => ({ name: `setup-long-${n}`, kind: "space", longPaths: true, view: space("c-general"), steps: onboarding(n) })),
  { name: "local-studio", kind: "local", view: { view: "desk", workspaceId: "ws1" } },
  { name: "space-chat", kind: "space", view: space("c-general") },
  ...["en","th"].flatMap(lang => ["members","confirm","success","removed","guest","channel","self","rejoin"].map(mode => {
    const settings = [{click:"#space-rail .sb-head-actions [data-act=space-settings]"},{wait:"#sa-members .da-rows"}];
    const rows = [{click:"#page [data-act=sa-jump][data-id=sa-members]"},{wait:"#sa-members [data-act=sa-device-remove]"}];
    const confirm = [{click:"#sa-members [data-act=sa-device-remove][data-id=nok]"},{wait:"#modal .da-confirm"}];
    return {name:"device-access-"+mode+"-"+lang, lang, kind:"space", spaceMode:"relay-access-"+mode,
      tags:["mac-dark"], widths:[1360], view:space("c-general"), setup:true, chanMode:"on",
      steps:[{wait:".sr-badge > button"}, ...(
        mode==="self"?[...settings,...rows,...confirm,{click:"#modal [data-act=sa-device-confirm]"},{wait:"#space-relay-banner .da-revoked"}]:
        mode==="rejoin"?[{wait:"#sheet .da-revoked"},{click:"#sheet [data-rejoin]"},{wait:".di-dialog .rp-save:disabled"}]:
        mode==="removed"?[{wait:"#sheet .da-revoked"},{wait:"#sheet .da-readonly textarea:disabled"},{eval:'!document.querySelector("#sheet :is(.card-composer,[data-act=reply-question],[data-act=quote-message])")'}]:
        mode==="channel"?[{click:"#sheet .conv-acts [data-act=chan-settings]"},{wait:"#modal .da-info"},
          {eval:'!document.querySelector("#modal :is([data-act=chan-delete],[data-act=chan-archive],[data-act=chan-move])")'}]:
        mode==="guest"?[...settings,{wait:"#sa-overview input:disabled"},{wait:"#sa-setup .da-rows"},
          {eval:'document.querySelectorAll("#sa-members [data-act=sa-device-remove]").length===1 && !document.querySelector("#sa-danger [data-act=sa-delete]")'}]:
        [...settings,...rows,...(mode==="members"?[]:confirm),...(mode==="success"?[
          {click:"#modal [data-act=sa-device-confirm]"},{wait:"#sa-members .da-rows"},
          {wait:"#sa-members:not(:has([data-id=nok])) [data-id=build]"},
          {eval:'window.__mockLog.filter(op=>op==="relay.removeDevice").length===1'}]:[])])]};
  })),
  ...["en","th"].flatMap(lang => ["menu","code","welcome","preview","expired","revoked","join"].map(mode => {
    const fromSpace = ["menu","code","revoked"].includes(mode);
    return { name:"device-invite-"+mode+"-"+lang, lang, kind:fromSpace?"space":"welcome",
      spaceMode:fromSpace?"relay-badge":undefined, tags:["mac-dark"], widths:[1360],
      view:fromSpace?space("c-general"):{view:"desk"},
      steps:fromSpace ? [
        {wait:".sr-badge > button"},{click:".sb-menu summary"},{wait:"[data-act=invite-device]:enabled"},
        ...(mode==="menu"?[]:[{click:"[data-act=invite-device]"},{wait:".di-dialog [data-copy]"}]),
        ...(mode==="revoked"?[{click:".di-dialog [data-revoke]"},{wait:".di-dialog:not(:has([data-copy]))"}]:[]),
      ] : [
        {wait:"[data-act=join-device]"},
        ...(mode==="welcome"?[]:[{click:"[data-act=join-device]"},{wait:".di-dialog .rp-save:disabled"},
          {eval:`(()=>{const i=document.querySelector(".di-dialog input");i.value="century1:fixture-${mode}";i.dispatchEvent(new Event("input",{bubbles:true}));return true;})()`},
          {wait:mode==="expired"?".di-dialog [aria-invalid=true]":".di-dialog .rp-save:enabled"}]),
        ...(mode==="join"?[
          {eval:`(()=>{const i=document.querySelector(".di-dialog input");i.value="";i.dispatchEvent(new Event("input"));return document.querySelector(".di-dialog .rp-save").disabled && !document.querySelector(".di-box");})()`},
          {eval:`(()=>{const i=document.querySelector(".di-dialog input");i.value="century1:fixture-join";i.dispatchEvent(new Event("input"));return true;})()`},
          {wait:".di-dialog .rp-save:enabled"},{click:".di-dialog .rp-save"},
          {wait:'#modal [data-dialog="space-onboard"] .so-stepper'},
          {eval:'window.__mockLog.filter(op=>op==="desktop.spaceRedeemDeviceInvite").length===1 && !document.querySelector(".di-dialog")'},
        ]:[]),
      ] };
  })),
  ...["later","confirm"].map(choice => ({
    name:"relay-migration-test-"+choice, kind:"space", spaceMode:"migration-choose",
    tags:["mac-dark"], widths:[1360], view:space("c-general"),
    steps:[{wait:".rm-dialog .rp-save:disabled"},
      {eval:`(() => {const first=document.querySelector(".rm-rows select");first.value="home";first.dispatchEvent(new Event("change",{bubbles:true}));return true;})()`},
      {click:choice==="later" ? ".rm-dialog footer [data-later]" : ".rm-dialog .rp-save"},
      {wait:"body:not(:has(.rm-dialog))"},
      {eval:choice==="later" ?
        '!window.__mockLog.includes("relay.confirmSpace") && !!document.querySelector(".sr-badge.is-offline")' :
        'window.__mockLog.filter(op=>op==="relay.confirmSpace").length===1 && !!document.querySelector(".sr-badge:not(.is-offline)")'},
      {click:'#server-rail [data-id="sp2"]'},{wait:".sr-badge.is-offline"},{wait:".sr-banner [data-act=migration-choose]"},
    ],
  })),
  ...["en","th"].flatMap(lang => ["choose","locked_vault","missing_config","conflicting_invite"].map(mode => ({
    name:"relay-migration-"+mode+"-"+lang, lang, kind:"space", spaceMode:"migration-"+mode,
    tags:["mac-dark"], widths:[1360], view:space("c-general"),
    steps:[{wait:".sr-banner"},
      ...(mode === "choose" ? [{wait:".rm-dialog .rp-save:disabled"},
        {eval:`(() => {
          const choices = [...document.querySelectorAll(".rm-rows select")];
          if (!choices.every(el => {
            const style = getComputedStyle(el);
            return style.height === "28px" && style.borderRadius === "6px" && style.appearance === "none" &&
              style.borderColor === "rgb(46, 46, 51)" && el.nextElementSibling?.matches(".glyph");
          })) return false;
          if (choices.length !== 2 || choices.some(el => el.value || [...el.options].some(o => o.value === "work"))) return false;
          choices[0].value = "home";
          choices[0].dispatchEvent(new Event("change",{bubbles:true}));
          return !document.querySelector(".rm-dialog .rp-save").disabled && !choices[1].value;
        })()`}] : []),
      {eval:'!window.__mockLog.some(op => ["desktop.spaceDetail","desktop.spaceList","desktop.spaceHeartbeat","relay.confirmSpace"].includes(op))'},
    ],
  }))),
  ...["en","th"].flatMap(lang => ["picker","badge","offline"].map(mode => ({
    name:"space-relay-"+mode+"-"+lang, lang, kind:"space", spaceMode:"relay-"+mode,
    tags:["mac-dark"], widths:[1360], view:space("c-general"),
    steps:[{wait:".sr-badge > button"}, ...(mode === "picker" ?
      [{click:'#server-rail [data-act="open-space-create"]'},{wait:".sr-picker summary"},
       {click:".sr-picker summary"},{wait:".sr-picker details[open]"}] :
      mode === "badge" ? [{focus:".sr-badge > button"}] : [{wait:".sr-banner"}])],
    keepFocus:mode === "badge",
  }))),
  { name: "space-board", kind: "space", view: space("c-board") },
  { name: "space-issues", kind: "space", view: space("c-issues") },
  { name: "space-resources", kind: "space", view: space("c-res") },
  ...[1, 2, 3, 4].map((n) => ({ name: `onboarding-${n}`, kind: "space", view: space("c-general"), steps: onboarding(n) })),
  // Editable setup (setup-edit.js): every step EN / TH on a relay with the setup fields, and the
  // states a user reaches (Markdown preview, new file, confirm, edit rows, the template picker).
  ...setupViews(),
  // Skeleton loading states (designs/skeletons K-1 … K-12), EN and TH, frozen as loading.
  ...skeletonViews(),
  // Keyboard focus states (focus is kept for these shots): a server pill, a channel item, a text input.
  // Since the R1 shell the rails stay visible at 840 px, so these shots cover every size.
  { name: "focus-server-pill", kind: "space", view: space("c-issues"), keepFocus: true, steps: [{ focus: ".server-pill.is-active" }] },
  { name: "focus-channel", kind: "space", view: space("c-issues"), keepFocus: true, steps: [{ focus: ".space-ch-btn" }] },
  { name: "focus-input", kind: "space", view: space("c-res"), keepFocus: true, steps: [{ focus: "#page .sx-newfile input[name=\"name\"]" }] },
  // R1 shell: every Local view inside the new grid, reached the way a user would.
  { name: "local-task", kind: "local", view: { view: "desk", workspaceId: "ws1" }, steps: [{ click: '.rail [data-act="task"][data-id="t2"]' }, { wait: "#sheet[open]" }] },
  { name: "local-overview", kind: "local", view: { view: "desk", workspaceId: "ws1" }, steps: [{ click: '#nav [data-view="overview"]' }, { wait: 'body[data-screen="overview"]' }] },
  { name: "local-board", kind: "local", view: { view: "desk", workspaceId: "ws1" }, steps: [{ click: '#nav [data-view="board"]' }, { wait: 'body[data-screen="board"]' }] },
  { name: "local-sessions", kind: "local", view: { view: "desk", workspaceId: "ws1" }, steps: [{ click: '#nav [data-view="sessions"]' }, { wait: 'body[data-screen="sessions"]' }] },
  { name: "local-insights", kind: "local", view: { view: "desk", workspaceId: "ws1" }, steps: [{ click: '#nav [data-view="quotas"]' }, { wait: 'body[data-screen="quotas"]' }] },
  { name: "projects", kind: "local", view: { view: "desk", workspaceId: "ws1" }, steps: [{ click: '#nav [data-view="projects"]' }, { wait: 'body[data-screen="projects"]' }] },
  { name: "needs-you-all", kind: "local", view: { view: "desk", workspaceId: "ws1" }, steps: [{ click: '#needs-chip [data-act="needs-you"]' }, { wait: 'body[data-screen="inbox"]' }] },
  // Back after a night away (rich: "back"): the summary on Home and Projects, the Ready to check tab.
  ...["", "th"].flatMap((lang) => {
    const v = { kind: "local", rich: "back", ...(lang ? { lang } : {}), view: { view: "desk", workspaceId: "ws1" } }, n = lang ? "-th" : "";
    const check = [{ click: '#needs-chip [data-act="needs-you"]' }, { wait: "#page .ny-seg" }, { click: '#page .ny-seg [data-id="check"]' }, { wait: '#page .ny-detail[data-request-kind="check"]' }];
    return [
      { ...v, name: "back-home" + n, steps: [{ click: '#nav [data-view="overview"]' }, { wait: "#page .aw" }] },
      { ...v, name: "back-projects" + n, steps: [{ click: '#nav [data-view="projects"]' }, { wait: "#page .aw" }] },
      { ...v, name: "back-check" + n, steps: check },
      { ...v, name: "back-check-note" + n, steps: [...check, { click: '#page [data-act="check-back"]' }, { wait: "#ny-back" }] },
    ];
  }),
  ...["", "th"].flatMap((lang) => {
    const v = { kind: "local", rich: true, ...(lang ? { lang } : {}), view: { view: "desk", workspaceId: "ws1" } }, n = lang ? "-th" : "";
    const page = [{ click: '#rail-profile [data-view="settings"]' }, { wait: "#page .set" }, { click: '.set-nav-item[data-id="notifications"]' }, { wait: "#settings-notifications" }];
    const see = (sel) => ({ eval: `document.querySelector('${sel}').scrollIntoView({ block: "center" })` });
    const fill = (id) => ({ eval: `(() => { const f = document.querySelector(".ph-form").elements; f.botToken.value = "123456789:AAexampleexample"; f.chatId.value = "${id}"; })()` });
    return [
      { ...v, name: "remote-control" + n, steps: [page[0], page[1], { click: '.set-nav-item[data-id="relay"]' }, { wait: ".rc-group" }, { click: '[data-act="remote-toggle"]' }, { wait: '[data-act="remote-toggle"][aria-checked="true"]' }, see(".rc-group")] },
      { ...v, name: "phone-form" + n, steps: [...page, see(".ph-form")] },
      { ...v, name: "phone-ntfy" + n, steps: [...page, { click: '[data-act="phone-app"][data-id="ntfy"]' }, see(".ph-form")] },
      { ...v, name: "phone-error" + n, steps: [...page, fill("0"), { click: '.ph-form [data-act="phone-test"]' }, { wait: '.ph-note[data-tone="error"]' }, see(".ph-note")] },
      { ...v, name: "phone-saved" + n, steps: [...page, fill("42"), { click: ".ph-form .is-primary" }, { wait: ".ph-foot .ph-note" }, see(".ph-foot")] },
      { ...v, rich: "phone-off", name: "phone-off" + n, steps: [{ click: '#needs-chip [data-act="needs-you"]' }, { wait: "#page .ph-alert" }] },
    ];
  }),
  // An agent running out (rich: "care"): Needs you, the swap dialog, a failed agent, On hold.
  ...["", "th"].flatMap((lang) => {
    const v = { kind: "local", rich: "care", ...(lang ? { lang } : {}), view: { view: "desk", workspaceId: "ws1" } }, n = lang ? "-th" : "";
    const needs = [{ click: '#needs-chip [data-act="needs-you"]' }, { wait: '#page .ny-item[data-kind="swap"]' }];
    const session = (id) => [{ click: '#nav [data-view="sessions"]' }, { wait: `#page .ss-list [data-id="${id}"]` }, { click: `#page .ss-list [data-id="${id}"]` }, { wait: "#page .fx" }];
    return [
      { ...v, name: "care-swap" + n, steps: [...needs, { click: '#page .ny-item[data-kind="swap"]' }, { wait: '#page [data-act="swap-go"]' }] },
      { ...v, name: "care-failed" + n, steps: [...needs, { click: '#page .ny-item[data-kind="failed"]' }, { wait: "#page .fx-raw" }, { click: "#page .fx-raw summary" }] },
      { ...v, name: "care-dialog" + n, steps: [...needs, { click: '#page .ny-item[data-kind="swap"]' }, { wait: '#page [data-act="swap-open"]' }, { click: '#page .ny-detail [data-act="swap-open"]' }, { wait: ".swap-pick .sp-row" }] },
      { ...v, name: "care-session" + n, steps: session("s5") },
      { ...v, rich: "care-hold", name: "care-hold" + n, steps: session("s4") },
      ...["s2", "s4"].map((id) => ({ ...v, rich: "care-held", name: `care-held-${id}` + n, steps: [{ click: '#needs-chip [data-act="needs-you"]' }, { wait: `#page .ny-item[data-kind="held"][data-id="${id}"]` }, { click: `#page .ny-item[data-kind="held"][data-id="${id}"]` }, { wait: '#page [data-act="swap-on"]' }] })),
    ];
  }),
  // Night shift (rich: "night*"): before, during and after, and the routine dialog.
  ...["", "th"].flatMap((lang) => {
    const v = { kind: "local", ...(lang ? { lang } : {}), view: { view: "desk", workspaceId: "ws1" } }, n = lang ? "-th" : "";
    const page = [{ click: '#nav [data-view="night"]' }, { wait: "#page .nt-rules" }];
    return [
      ...["night", "night-on", "night-after"].map((rich) => ({ ...v, rich, name: rich + n, steps: page })),
      { ...v, rich: "night", name: "night-routine" + n, steps: [...page, { click: '#page [data-act="night-add"]' }, { wait: ".nt-dialog" }] },
    ];
  }),
  // Project memory (rich: "memory"): the page, the line under a suggestion, the dialog, an empty project.
  ...["", "th"].flatMap((lang) => {
    const v = { kind: "local", rich: "memory", ...(lang ? { lang } : {}), view: { view: "desk", workspaceId: "ws1" } }, n = lang ? "-th" : "";
    const page = [{ click: '#nav [data-view="memory"]' }, { wait: "#page .mm-row[data-note=n4]" }];
    return [
      { ...v, name: "memory" + n, steps: page },
      { ...v, name: "memory-edit" + n, steps: [...page, { click: '#page [data-note="n1"] .mm-menu summary' }, { click: '#page [data-note="n1"] [data-act="memory-edit"]' }, { wait: ".mm-dialog textarea" }] },
      { ...v, name: "memory-post" + n, steps: [{ click: '.rail [data-act="task"][data-id="t1"]' }, { wait: "#thread .mm-line" }, { eval: 'document.querySelector("#thread .mm-line").scrollIntoView({ block: "center" })' }] },
      { ...v, rich: true, name: "memory-empty" + n, steps: [{ click: '#nav [data-view="memory"]' }, { wait: "#page .mm .ny-empty" }] },
    ];
  }),
  // Settings > Appearance > Agent picture, set to the provider logo.
  ...[["home", "back", [{ click: '#nav [data-view="overview"]' }, { wait: "#page .aw" }]], ["swap", "care", [{ click: '#needs-chip [data-act="needs-you"]' }, { wait: '#page .ny-item[data-kind="swap"]' }, { click: '#page .ny-item[data-kind="swap"]' }, { wait: "#page .cr-face" }]],
    ["board", true, [{ click: '#nav [data-view="board"]' }, { wait: "#page .bd" }]], ["settings", true, [{ click: '#rail-profile [data-view="settings"]' }, { click: '.set-nav-item[data-id="appearance"]' }, { wait: '[data-act="set-agent-picture"].is-on' }, { focus: '[data-act="set-agent-picture"].is-on' }]]]
    .map(([name, rich, steps]) => ({ name: "agent-logo-" + name, kind: "local", rich, widths: [1360, 840], view: { view: "desk", workspaceId: "ws1" }, storage: { "century-settings-v1": JSON.stringify({ language: "th", agentPicture: "logo" }) }, steps })),
  // The board with what each card cost this month, all cards and To check.
  ...["", "th"].flatMap((lang) => ["all", "check"].map((id) => ({ name: "board-cost-" + id + (lang && "-th"), kind: "local", rich: "back", insights: "project", ...(lang ? { lang } : {}), view: { view: "desk", workspaceId: "ws1" }, steps: [{ click: '#nav [data-view="board"]' }, { wait: "#page .bd-cost" }, { click: `#page [data-act="board-filter"][data-filter="${id}"]` }, { wait: `#page [data-filter="${id}"][aria-pressed="true"]` }] }))),
  { name: "examples", kind: "local", view: { view: "desk", workspaceId: "ws1" }, steps: [{ click: '#server-rail .is-help' }, { wait: 'body[data-screen="examples"]' }] },
  { name: "settings", kind: "local", view: { view: "desk", workspaceId: "ws1" }, steps: [{ click: '#rail-profile [data-view="settings"]' }, { wait: 'body[data-screen="settings"]' }] },
  ...["en","th"].flatMap(lang => ["entry","confirm","offline"].map(mode => ({
    name:"relay-force-"+mode+"-"+lang, lang, kind:"space", spaceMode:"relay-force",
    tags:["mac-dark"], widths:[1360], view:space("c-general"),
    steps:[{wait:".sr-badge"},{click:'#rail-profile [data-view="settings"]'},{wait:'body[data-screen="settings"]'},
      {click:'.set-nav-item[data-id="relay"]'},{wait:".rp-row"},
      {click:'[data-act="profile-remove"][data-id="home"]'},{wait:".rp-save:disabled"},
      ...(mode === "entry" ? [] : [
        {click:".rp-remove-link"},{wait:".rp-confirm:disabled"},
        {eval:`(() => {
          const input = document.querySelector("[name=confirmRelay]");
          const submit = document.querySelector(".rp-confirm");
          const labels = [...document.querySelectorAll(".rp-dialog .rp-deps b")].map(el => el.textContent);
          if (labels.join(",") !== "Century team,Home lab,Reading notes") return false;
          for (const value of ["", "Person", "personal", "Personal ", "Personal", " Personal", "Personal"]) {
            input.value = value;
            input.dispatchEvent(new Event("input", {bubbles:true}));
            if (submit.disabled !== (value !== "Personal")) return false;
          }
          input.blur();
          return true;
        })()`},
      ]),
      ...(mode === "offline" ? [
        {click:".rp-confirm"},{wait:'#server-rail [data-id="sp1"]'},
        {click:'#server-rail [data-id="sp1"]'},{wait:".sr-badge.is-offline"},{wait:".sr-banner"},
        {eval:'!document.querySelector(".sr-banner button")'},
      ] : [])],
  }))),
  ...["list","add","blocked"].map(mode => ({
    name:"settings-relays-"+mode,kind:"local",tags:["mac-dark"],widths:[1360],view:{view:"desk", workspaceId:"ws1"},
    steps:[{click:'#rail-profile [data-view="settings"]'},{wait:'body[data-screen="settings"]'},
      {click:'.set-nav-item[data-id="relay"]'},{wait:".rp-row"},
      ...(mode==="add" ? [{click:'[data-act="profile-add"]'},{wait:".rp-dialog"},
        {eval:`(() => { const f=document.querySelector(".rp-dialog form").elements;
          f.label.value="Client (Acme)"; f.origin.value="https://century-relay.acme-dev.workers.dev"; f.secret.value="example-fixture-only"; })()`},
        {click:'[data-rp="test"]'},{wait:".rp-found:not([hidden]) > div"},
        {eval:'document.querySelector(".rp-found > div").textContent.startsWith("It appears in the Space list")'}] :
        mode==="blocked" ? [{click:'[data-act="profile-remove"]'},{wait:".rp-save:disabled"}] : [])],
  })),
  // R2 themes: Settings > Appearance (scrolled into view by focusing the selected theme card), and
  // the same panel after picking the Sky accent and Standard contrast.
  { name: "settings-appearance", kind: "local", view: { view: "desk", workspaceId: "ws1" }, steps: [{ click: '#rail-profile [data-view="settings"]' }, { wait: 'body[data-screen="settings"]' }, { click: '.set-nav-item[data-id="appearance"]' }, { wait: "#settings-appearance" }, { focus: ".ap-theme.is-on" }] },
  ...["", "th"].map((lang) => ({ name: "settings-agents" + (lang && "-th"), kind: "local", rich: "care", ...(lang ? { lang } : {}), view: { view: "desk", workspaceId: "ws1" }, steps: [{ click: '#rail-profile [data-view="settings"]' }, { wait: 'body[data-screen="settings"]' }, { click: '.set-nav-item[data-id="agents"]' }, { wait: '[data-act="set-stop-usd"]' }] })),
  { name: "settings-accent-contrast", kind: "local", view: { view: "desk", workspaceId: "ws1" }, steps: [{ click: '#rail-profile [data-view="settings"]' }, { wait: 'body[data-screen="settings"]' }, { click: '.set-nav-item[data-id="appearance"]' }, { wait: "#settings-appearance" }, { click: '.ap-swatch[data-id="blue"]' }, { wait: '.ap-swatch.is-on[data-id="blue"]' }, { click: '.ap-seg [data-act="set-contrast-mode"][data-id="standard"]' }, { wait: 'html[data-contrast-mode="standard"]' }, { focus: ".ap-theme.is-on" }] },
  { name: "search", kind: "local", view: { view: "desk", workspaceId: "ws1" }, steps: [{ click: '.topbar .search-trigger' }, { wait: "#modal[open] #search-box" }] },
  // ⌘K palette: empty (commands), results with snippets, no results, a Thai query in the Thai UI, commands scope.
  ...[
    ["palette-empty", []],
    ["palette-results", [{ type: "caption" }, { wait: '#results .pal-row[data-kind="message"]' }, { press: "ArrowDown" }]],
    ["palette-no-results", [{ type: "zqxv nothing" }, { wait: "#results .pal-empty" }]],
    ["palette-thai", [{ type: "พรุ่งนี้" }, { wait: '#results .pal-row[data-kind="message"] mark' }], "th"],
    ["palette-commands", [{ type: ">" }, { wait: '#palette-scopes .pal-scope.is-on[data-id="commands"]' }, { type: "go" }]],
  ].map(([name, steps, lang]) => ({ name, kind: "space", keepFocus: true, widths: [1360, 840], view: space("c-general"), ...(lang ? { lang } : {}),
    steps: [{ click: ".topbar .search-trigger" }, { wait: "#modal[open] #search-box:focus" }, ...steps] })),
  { name: "sidebar-hidden", kind: "local", view: { view: "desk", workspaceId: "ws1" }, steps: [{ click: '.topbar .rail-toggle' }, { wait: "body.rail-hidden" }] },
  { name: "mac-fullscreen", kind: "local", view: { view: "desk", workspaceId: "ws1" }, fullscreen: true, onlyPlatform: "macos", steps: [{ wait: 'html[data-fullscreen="true"]' }] },
  // R3 navigation: every sidebar item clicked through like a user (1360 and 840 unless noted).
  ...[
    ["nav-needs-you", '#nav [data-view="inbox"]', 'body[data-screen="inbox"]'],
    ["nav-terminal", '#nav [data-act="sidebar-terminal"]', "#terminal-dock[open]"],
    ["nav-agent", '#rail-sessions [data-act="session"]', 'body[data-screen="sessions"]'],
    ["nav-new-task", '#rail-tasks [data-act="new-task"]', "#modal[open]"],
    ["nav-new-session", ".rail-tools .rail-start", "#modal[open]"],
    ["nav-project-menu", '#nav [data-act="workspace-menu"]', "#modal[open]"],
    ["nav-agents-collapsed", ".rail-group summary", ".rail-group:not([open])"],
    ["nav-theme-toggle", '#rail-profile [data-act="toggle-theme"]', "#rail-profile .sb-foot"],
  ].map(([name, click, wait]) => ({ name, kind: "local", widths: [1360, 840], view: { view: "desk", workspaceId: "ws1" }, steps: [{ click }, { wait }] })),
  // Card menu with stages and Send back, the first-day list, and the app at each size.
  ...["", "th"].flatMap((lang) => {
    const v = { kind: "local", ...(lang ? { lang } : {}), view: { view: "desk", workspaceId: "ws1" } }, n = lang ? "-th" : "";
    const board = [{ click: '#nav [data-view="board"]' }, { wait: '#page .bd-card[data-id="t3"]' }];
    const menu = [...board, { click: '#page .bd-card[data-id="t3"] [data-task-more]' }, { wait: ".task-menu [data-task-back]" }];
    return [
      { ...v, rich: "back", name: "card-menu-back" + n, keepFocus: true, steps: menu },
      { ...v, rich: "back", name: "card-send-back" + n, steps: [...menu, { click: ".task-menu [data-task-back]" }, { wait: '#modal[open] [data-dialog="task-back"]' }] },
      { ...v, name: "first-day" + n, steps: [{ wait: "#page .fd" }] },
      { ...v, name: "app-size-setting" + n, steps: [{ click: '[data-act="nav"][data-view="settings"]' }, { click: '#page [data-act="settings-page"][data-id="appearance"]' }, { wait: '#page [data-act="set-app-size"]' }] },
      ...[90, 125, 150].flatMap((zoom) => [
        { ...v, rich: "back", zoom, widths: [1360], tags: ["mac-dark", "win-light"], name: `app-size-${zoom}-home` + n, steps: [{ wait: "#page .hm" }] },
        { ...v, rich: "back", zoom, widths: [1360], tags: ["mac-dark", "win-light"], name: `app-size-${zoom}-board` + n, keepFocus: true, steps: menu },
        { ...v, rich: "back", zoom, widths: [1360], tags: ["mac-dark", "win-light"], name: `app-size-${zoom}-card` + n, steps: [...board, { click: '#page .bd-card[data-id="t1"] [data-act="task"]' }, { wait: ".conv-head" }] },
      ]),
    ];
  }),
  // W2 task archive / delete (ui/task-menu.js): card "…" menu, sidebar right-click, Archived section, undo toast, dialogs.
  ...(() => {
    const two = { kind: "local", widths: [1360, 840], view: { view: "desk", workspaceId: "ws1" } };
    const toBoard = [{ click: '#nav [data-view="board"]' }, { wait: 'body[data-screen="board"] #page .bd' }];
    const more = [...toBoard, { wait: "#page .bd-card" }, { click: '#page .bd-card[data-id="t2"] [data-task-more]' }, { wait: ".ctx-menu.task-menu" }];
    const archivedTab = [...toBoard, { click: '#page [data-act="board-filter"][data-filter="archived"]' }, { wait: "#page .bd-archived" }];
    return [
      { name: "task-menu-card", ...two, keepFocus: true, steps: more },
      { name: "task-menu-sidebar", ...two, keepFocus: true, steps: [{ wait: '#rail-tasks .rail-task[data-id="t3"]' }, { contextmenu: '#rail-tasks .rail-task[data-id="t3"]' }, { wait: ".ctx-menu.task-menu" }] },
      { name: "task-archived-toast", ...two, keepFocus: true, steps: [...more, { click: '.task-menu [data-task-archive]' }, { wait: ".bd-toast [data-task-undo]" }, { wait: '#page .bd:not(:has(.bd-card[data-id="t2"]))' }] },
      { name: "task-board-archived", ...two, steps: archivedTab },
      { name: "task-board-archived-th", ...two, widths: [1360], lang: "th", steps: archivedTab },
      { name: "task-delete-dialog", ...two, steps: [...archivedTab, { click: '#page [data-task-delete][data-id="t9"]' }, { wait: '#modal[open] [data-dialog="task-delete"]' }] },
      { name: "task-delete-refused", ...two, steps: [...toBoard, { wait: "#page .bd-card" }, { click: '#page .bd-card[data-id="t1"] [data-task-more]' }, { wait: ".task-menu" }, { click: ".task-menu [data-task-delete]" }, { wait: '#modal[open] [data-dialog="task-delete"]' }, { click: "#modal [data-task-confirm-delete]" }, { wait: "#modal #modal-error:not([hidden])" }] },
    ];
  })(),
  { name: "nav-home-from-board", kind: "local", widths: [1360, 840], view: { view: "board", workspaceId: "ws1" }, steps: [{ click: '#nav .sb-row[data-view="overview"]' }, { wait: 'body[data-screen="overview"]' }] },
  { name: "nav-keyboard", kind: "local", keepFocus: true, view: { view: "desk", workspaceId: "ws1" }, steps: [{ focus: '#nav .sb-row[data-view="overview"]' }, { press: "ArrowDown" }, { press: "ArrowDown" }, { wait: '#nav [data-view="board"]:focus' }] },
  ...[
    ["space-nav-unjoined", '.space-ch-btn[data-id="c-dev"]', '.space-ch-btn.is-active[data-id="c-dev"]'],
    ["space-nav-board", '.space-ch-btn[data-id="c-board"]', '.space-ch-btn.is-active[data-id="c-board"]'],
    ["space-nav-issues", '.space-ch-btn[data-id="c-issues"]', '.space-ch-btn.is-active[data-id="c-issues"]'],
    ["space-nav-resources", '.space-ch-btn[data-id="c-res"]', '.space-ch-btn.is-active[data-id="c-res"]'],
    ["space-nav-tools", '#space-rail [data-act="space-tools"]', '#space-rail [data-act="space-tools"].current'],
    ["space-nav-needs-you", '#space-rail [data-act="space-needs"]', 'body[data-screen="inbox"] #page .ny[data-space="sp1"]'],
    ["space-nav-settings", '#space-rail .sb-head-actions [data-act="space-settings"]', "#page .sx-settings"],
    ["space-menu", "#space-rail .sb-menu > summary", "#space-rail .sb-menu[open]"],
    ["space-add-channel", '#space-rail .sb-head-actions [data-act="open-space-add-channel"]', "#modal[open]"],
  ].map(([name, click, wait]) => ({ name, kind: "space", widths: [1360, 840], view: space("c-board"), steps: [{ click }, { wait }] })),
  // R7 Members drawer: opened from the #general header (or the sidebar / ⌘⇧M), every state.
  ...membersViews(),
  // Space and project management: Tools & secrets, Space settings, Leave / Delete, agent profile, right-click menus.
  ...adminViews(),
  ...agentProfileViews(),
  ...contextCareViews(),
  ...cardsViews(),
  ...requestViews(),
  // Turn-taking in channels: the chip, owner and handling line, held reply, hop notice, merged
  // ask card, Who answers settings, the Space's routing assistant.
  ...turnViews(),
  // W2 channel management: pins, edited / deleted posts, message tools, settings, archive, mute.
  ...channelViews(),
  // R5 board: one component for Local and Space; drag between columns, keyboard move, undo, states.
  ...boardViews(),
  ...spaceWorkViews(),
  ...agentWorkViews(),
  // Item 14 (KJ's real use): On call · waiting for messages, Thinking / replying…, Working on a
  // card, Offline, in the channel chips, the line under the posts and At the table; EN and TH.
  ...["", "th"].map((lang) => ({ name: "agent-states" + (lang ? "-th" : ""), kind: "space", view: space("c-general"), agentMode: "states", lang, widths: [1360],
    steps: [{ wait: "#sheet[open] .conv-head" }, { wait: "#space-rail .sb-agent-row" }] })),
  ...["", "th"].map((lang) => ({ name: "agent-states-local" + (lang ? "-th" : ""), kind: "local", agentMode: "states", lang, widths: [1360], view: { view: "desk", workspaceId: "ws1" },
    steps: [{ click: '#nav [data-view="overview"]' }, { wait: 'body[data-screen="overview"] .hm-agent' }] })),
  // R9 terminal: the Terminal view and the in-task panel, with a fake PTY (fixtures.mjs TERM_OUT).
  ...terminalViews(),
  // R10 Insights (Quotas / Costs / Tokens, quota chip + popover) and Settings pages.
  ...insightsSettingsViews(),
  // R8 Home, Needs you, Sessions (rich fixture: fixtures.mjs richSnapshot).
  ...homeViews(),
  // Every main page with Thai chosen: nothing clips, and no English is left (tests/thai-screens.mjs).
  ...thaiViews(),
  // W2 notifications: Settings > Notifications, unread + mention marks, the New messages divider.
  ...notifyViews(),
  ...namedViews(),
  // Chat attachments (ui/chat-images.js): composer tray, image grids (1 / 3 / 6), file cards,
  // broken image, lightbox, errors; Black and Light, EN and TH.
  ...(() => {
    const local = { view: "desk", workspaceId: "ws1" };
    const open = [{ click: '.rail [data-act="task"][data-id="t1"]' }, { wait: "#sheet[open] #thread .chat-message" }];
    const at = (id) => ({ eval: `(() => { const el = document.querySelector('#thread [data-message="${id}"]'); if (!el) return false; el.scrollIntoView({ block: "start" }); return true; })()` });
    const paste = (specs) => ({ eval: `window.__ciPaste(${JSON.stringify(specs)})` });
    const mixed = [{ name: "screenshot.png", type: "image/png", w: 640, h: 400, color: "#24476b" }, { name: "rail-light.png", type: "image/png", w: 400, h: 640, color: "#5a3d6b" },
      { name: "qa-checklist.pdf", type: "application/pdf", repeat: 4000 }, { name: "slow-upload.png", type: "image/png", color: "#2f5d50" }, { name: "setup.exe", type: "application/x-msdownload" }];
    const tags = ["mac-dark", "win-light"];
    const v = (name, steps, extra = {}) => ({ name, kind: "local", imgMode: "on", tags, widths: [1360], view: local, steps: [...open, ...steps], ...extra });
    return [
      v("chat-img-composer", [{ focus: "#message" }, paste(mixed), { wait: '.ci-pend[data-state="error"]' }, { wait: ".ci-pend.is-thumb:not([data-state=uploading]) img" }], { widths: [1360, 840] }),
      v("chat-img-composer-th", [{ focus: "#message" }, paste(mixed), { wait: '.ci-pend[data-state="error"]' }], { lang: "th" }),
      v("chat-img-one", [at("i1"), { wait: '[data-message="i1"] .ci-grid img[src]' }]),
      v("chat-img-three", [at("i2"), { wait: '[data-message="i2"] .ci-grid img[src]' }]),
      v("chat-img-six", [at("i3"), { wait: '[data-message="i3"] .ci-grid img[src]' }], { widths: [1360, 840] }),
      v("chat-img-files", [at("i4"), { click: '[data-message="i4"] .ci-preview summary' }, { wait: '[data-message="i4"] .ci-preview[data-ready] .ci-preview-body' }, at("i4")]),
      v("chat-img-files-panel", [{ wait: "#sheet .ci-side-row" }], { widths: [1360] }),
      v("chat-img-files-panel-filter", [{ wait: "#sheet .ci-side-row" }, { eval: `(() => { const el = document.querySelector('#sheet select[data-change="artifact-kind"]'); if (!el) return false; el.value = "attachments"; el.dispatchEvent(new Event("change", { bubbles: true })); return true; })()` }, { wait: '#sheet select[data-change="artifact-kind"] option[value="attachments"][selected]' }, { click: '#sheet .ci-side-row [data-act="jump-question"][data-id="i3"]' }]),
      v("chat-img-files-panel-th", [{ wait: "#sheet .ci-side-row" }], { lang: "th" }),
      v("chat-img-broken", [at("i4"), { wait: '[data-message="i5"] .ci-broken [data-act="ci-retry"]' }]),
      v("chat-img-th", [at("i3"), { wait: '[data-message="i3"] .ci-grid img[src]' }], { lang: "th" }),
      v("chat-img-lightbox", [{ click: '#thread [data-act="ci-view"][data-message="i3"][data-index="1"]' }, { wait: "#ci-lightbox[open] .ci-lb-img[src]" }]),
      v("chat-img-lightbox-next", [{ click: '#thread [data-act="ci-view"][data-message="i2"]' }, { wait: "#ci-lightbox[open] .ci-lb-img[src]" }, { press: "ArrowRight" }, { press: "ArrowRight" }, { wait: '#ci-lightbox .ci-lb-img[data-ci-img="a4"][src]' }], { keepFocus: true }),
      v("chat-img-lightbox-th", [{ click: '#thread [data-act="ci-view"][data-message="i1"]' }, { wait: "#ci-lightbox[open] .ci-lb-img[src]" }], { lang: "th" }),
      v("chat-img-reply", [{ click: '#thread [data-act="reply-question"]' }, { wait: '[data-form=message][data-reply="m3"]' }, paste([mixed[0]]), { wait: ".ci-pend.is-thumb img" }]),
      v("chat-img-old-relay", [paste([mixed[0], mixed[2]]), { wait: '.ci-pend[data-state="error"] + .ci-pend[data-state="error"]' }], { imgMode: "old-relay" }),
      v("chat-img-drop", [{ eval: `(() => { const dt = new DataTransfer(); dt.items.add(window.__ciFiles([{ name: "a.png", type: "image/png" }])[0]); document.querySelector("#thread").dispatchEvent(new DragEvent("dragover", { dataTransfer: dt, bubbles: true, cancelable: true })); return true; })()` }, { wait: "#sheet .live-desk.conv.ci-dropping" }]),
      v("chat-img-posted", [{ eval: `window.__ciDrop([{ name: "fixed-rail.png", type: "image/png", w: 640, h: 400 }])` }, { wait: ".ci-pend.is-thumb:not([data-state=uploading])" }, { click: '#sheet [data-form="message"] .compose-foot .primary' }, { wait: '#thread [data-message="mp1"] .ci-grid img[src]' }]),
      { name: "chat-img-space", kind: "space", imgMode: "on", tags, widths: [1360], view: { view: "space", activeSpaceId: "sp1", activeSpaceChannelId: "c-general" }, steps: [{ wait: "#sheet[open] #thread .chat-message" }, at("i3"), { wait: '[data-message="i3"] .ci-grid img[src]' }, { focus: "#message" }, paste([mixed[0], mixed[2]]), { wait: ".ci-pend.is-thumb img" }] },
    ];
  })(),
  { name: "space-nav-general", kind: "space", widths: [1360, 840], view: space("c-board"), steps: [{ click: '.space-ch-btn[data-id="c-general"]' }, { wait: "#sheet[open]" }] },
  // R4 conversation: one view for task cards and joined #channels, every state reached like a user.
  ...(() => {
    const card = (id) => [{ click: `.rail [data-act="task"][data-id="${id}"]` }, { wait: "#sheet[open] #thread .chat-message, #sheet[open] #thread .empty" }];
    const local = { view: "desk", workspaceId: "ws1" };
    return [
      ["conv-card", local, card("t1")],
      ["conv-empty", local, card("t3")],
      ["conv-reply", local, [...card("t1"), { click: '#thread [data-act="reply-question"]' }, { wait: '[data-form=message][data-reply="m3"]' }]],
      ["conv-composer-at", local, [...card("t1"), { focus: "#message" }, { type: "Can you check this on Windows, @" }, { wait: "#compose-shortcuts:popover-open" }], true],
      ["conv-composer-slash", local, [...card("t1"), { focus: "#message" }, { type: "/" }, { wait: "#compose-shortcuts:popover-open" }], true],
      ["conv-composer-skill", local, [...card("t1"), { focus: "#message" }, { type: "$" }, { wait: "#compose-shortcuts:popover-open" }], true],
      ["conv-composer-focus", local, [...card("t2"), { focus: "#message" }], true],
      ["conv-tab-steps", local, [...card("t1"), { click: '#sheet [data-act="desk-tab"][data-id="steps"]' }, { wait: "#sheet .task-steps:not([hidden])" }]],
      ["conv-tab-people", local, [...card("t1"), { click: '#sheet [data-act="desk-tab"][data-id="people"]' }, { wait: "#sheet .task-members:not([hidden])" }]],
      ["conv-tab-card", local, [...card("t1"), { click: '#sheet .conv-acts [data-act="desk-tab"][data-id="details"]' }, { wait: "#sheet .desk-details:not([hidden])" }]],
      ["conv-file-chip", local, [...card("t1"), { click: '#thread [data-act="open-post-files"]' }, { wait: "#sheet .desk-evidence:not([hidden])" }]],
      // The panel starts open at 1360 and closed at <= 1050 (overlay at <= 900), so the toggle hides or shows it.
      ["conv-panel-hidden", local, [...card("t1"), { click: '#sheet .conv-acts [data-act="desk-inspector"]' }, { wait: "#sheet .live-desk.inspector-folded" }], false, [1360]],
      ["conv-panel-open", local, [...card("t1"), { click: '#sheet .conv-acts [data-act="desk-inspector"]' }, { wait: "#sheet .desk-inspector:not([hidden])" }], false, [1040, 840]],
      ["conv-channel-brief-hidden", space("c-general"), [{ wait: "#sheet[open] .conv-brief" }, { click: '#sheet .conv-brief [data-act="conv-brief"]' }, { wait: "#sheet[open] .conv-head [data-act=conv-brief]" }]],
    ].map(([name, view, steps, keepFocus, widths]) => ({ name, kind: view.view === "space" ? "space" : "local", view, steps, keepFocus: Boolean(keepFocus), ...(widths ? { widths } : {}) }));
  })(),
];
// Surface: Flat (Settings > Appearance > Surface, html[data-surface="flat"]): the same scenes as
// their Liquid originals in all three themes, plus the live switch from Liquid in Settings (EN / TH).
const flatScenes = ["space-board", "ask-card", "turns-merged-ask", "task-delete-dialog", "settings-appearance", "conv-composer-at", "local-overview", "space-setup", "space-setup-th", "setup-proposal-card", "setup-proposal-card-th", "space-repos", "space-repos-th", "space-setup-long-key", "space-device-repos", "checkpoint-card", "checkpoint-card-th"];
for (const name of flatScenes) {
  const v = views.find((x) => x.name === name);
  if (!v) throw new Error(`flat scene: no view named ${name}`);
  const { tags, ...rest } = v;
  views.push({ ...rest, name: `flat-${name}`, surface: "flat", widths: name === "space-board" || name === "task-delete-dialog" ? [1360, 840] : [1360] });
}
const surfaceSwitch = [{ click: '#rail-profile [data-view="settings"]' }, { wait: 'body[data-screen="settings"]' }, { click: '.set-nav-item[data-id="appearance"]' }, { wait: "#settings-appearance" },
  { click: '.ap-seg [data-act="set-ui-surface"][data-id="flat"]' }, { wait: 'html[data-surface="flat"] .ap-seg [data-act="set-ui-surface"][data-id="flat"].is-on' }, { focus: '.ap-seg [data-act="set-ui-surface"][data-id="flat"]' }];
views.push({ name: "flat-surface-switch", kind: "local", keepFocus: true, widths: [1360, 840], view: { view: "desk", workspaceId: "ws1" }, steps: surfaceSwitch },
  { name: "flat-surface-switch-th", kind: "local", keepFocus: true, lang: "th", widths: [1360], view: { view: "desk", workspaceId: "ws1" }, steps: surfaceSwitch });

// The fixture never answers the op in `hang`, so the place stays loading. The freeze before each shot
// finishes the 150 ms fade-in, and reduced motion keeps the blocks static (no shimmer band).
function skeletonViews() {
  const pill = { click: '.server-pill[data-act="select-space"][data-id="sp1"]' };
  const local = { view: "desk", workspaceId: "ws1" };
  const modal = (file, render, cls = "") => ({ eval: `(async () => { const m = await import("./${file}"); const lang = JSON.parse(localStorage.getItem("century-settings-v1") || "{}").language || "en"; const d = document.getElementById("modal"); ${cls ? `d.classList.add("${cls}");` : ""} d.innerHTML = ${render}; d.showModal(); return true; })()` });
  const states = [
    ["space-opening", { kind: "space", detailMode: "hang", view: space("c-general"), steps: [pill, { wait: "#page .sk-stage" }] }],
    ["conversation", { kind: "space", hang: ["task.thread"], view: space("c-general"), steps: [{ wait: "#thread .sk-thread" }] }],
    ["spaces-list", { kind: "space", spaceMode: "relay-picker", hang: ["desktop.spaceList?relayId"], view: space("c-general"),
      steps: [{ click: '#server-rail [data-act="open-space-create"]' }, { wait: ".sr-picker summary" }, { click: ".sr-picker summary" },
        { click: '.sr-picker [data-act="choose-relay"]:not([disabled])' }, { wait: "#modal .sk-space-list" }] }],
    // K-4 and K-7: the dialog renderers' loading branch, shown in #modal the way paintDialog does.
    ["setup", { kind: "space", view: space("c-general"), steps: [modal("first-run.js", `m.spaceSetup({ settings: { language: lang } }, { type: "space-onboard" })`, "space-wizard-modal"), { wait: "#modal .sk-setup" }] }],
    ["agent-profile", { kind: "local", view: local, steps: [modal("agent-profile.js", `m.agentProfileDialog({ settings: { language: lang }, data: { sessions: [{ id: "j", name: "Claude-EH", provider: "Claude" }] }, ap: { sessionId: "j" } })`), { wait: "#modal .sk-profile" }] }],
    // K-11: a file tab restored from the saved panel; file.view never answers.
    ["file-preview", { kind: "local", hang: ["file.view"], view: local, storage: { "century-flag-panel-tools": "on", "century-right-panel-v1": JSON.stringify({ "ws1/t1": { tabs: [{ tool: "file", resource: "designs/batch-2/notes/tech-right-panel.md", title: "tech-right-panel.md" }], active: "file:designs/batch-2/notes/tech-right-panel.md" } }) },
      steps: [{ click: '.rail [data-act="task"][data-id="t1"]' }, { wait: "#sheet .fp-skeleton" }] }],
    ["board", { kind: "space", detailMode: "hang", view: { ...space("c-board"), activeSpaceChannelKind: "board" }, steps: [pill, { wait: "#page .bd .bd-skel-card" }] }],
    ["local-conversation", { kind: "local", hang: ["task.thread"], view: local, steps: [{ click: '.rail [data-act="task"][data-id="t1"]' }, { wait: "#thread .sk-thread" }] }],
  ];
  return ["en", "th"].flatMap((lang) => states.map(([name, v]) => ({ name: `skeleton-${name}-${lang}`, lang: lang === "th" ? "th" : "", tags: ["mac-dark"], widths: [1360], ...v })));
}

function setupViews() {
  const two = { kind: "space", setup: true, widths: [1360, 840], view: space("c-general") };
  const at = (n, extra = []) => [...onboarding(n), ...extra];
  const create = [{ click: '#server-rail [data-act="open-space-create"]' }, { wait: '#modal [data-act="se-tpl-pick"]' }];
  return [
    ...[1, 2, 3, 4].flatMap((n) => [
      { name: `setup-edit-${n}`, ...two, steps: at(n) },
      { name: `setup-edit-${n}-th`, ...two, lang: "th", steps: at(n) },
    ]),
    { name: "setup-edit-file-preview", ...two, steps: at(1, [{ click: '#modal [data-act="se-file-mode"][data-id="preview"]' }, { wait: "#modal .se-preview" }]) },
    { name: "setup-edit-file-new", ...two, steps: at(1, [{ click: '#modal [data-act="se-file-new"]' }, { wait: '#modal [data-so-input="newFileName"]' }]) },
    { name: "setup-edit-json", ...two, steps: at(1, [{ click: '#modal [data-act="so-preview-file"][data-id="share-resources/space-manifest.json"]' }, { wait: '#modal [data-se-file="share-resources/space-manifest.json"]' }]) },
    { name: "setup-edit-folder-confirm", ...two, steps: at(1, [{ click: '#modal [data-act="se-folder-remove"][data-id="docs"]' }, { wait: "#modal .se-confirm" }]) },
    { name: "setup-edit-folder-rename", ...two, steps: at(1, [{ click: '#modal [data-act="se-folder-rename"][data-id="design"]' }, { wait: '#modal [data-so-input="renameFolderTo"]' }]) },
    { name: "setup-edit-channel-edit", ...two, steps: at(2, [{ click: '#modal [data-act="se-ch-edit"][data-id="c-dev"]' }, { wait: '#modal [data-so-input="editChannelName"]' }]) },
    { name: "setup-edit-channel-confirm", ...two, steps: at(2, [{ click: '#modal [data-act="se-ch-delete"][data-id="c-dev"]' }, { wait: "#modal .se-confirm" }]) },
    { name: "setup-edit-channel-confirm-th", ...two, lang: "th", steps: at(2, [{ click: '#modal [data-act="se-ch-delete"][data-id="c-dev"]' }, { wait: "#modal .se-confirm" }]) },
    { name: "setup-edit-key-edit", ...two, steps: at(3, [{ click: '#modal [data-act="se-key-edit"][data-id="SENTRY_DSN"]' }, { wait: '#modal [data-so-input="editKeyName"]' }]) },
    { name: "setup-create-template", ...two, steps: create },
    { name: "setup-create-blank", ...two, steps: [...create, { click: '#modal [data-act="se-tpl-pick"][data-id="blank"]' }, { wait: '#modal [data-act="se-tpl-pick"][data-id="blank"][aria-checked="true"]' }] },
    { name: "setup-create-template-th", ...two, lang: "th", steps: create },
  ];
}

function adminViews() {
  const two = { widths: [1360, 840] };
  const sv = (name, steps, extra = {}) => ({ name, kind: "space", view: space("c-board"), ...two, steps, ...extra });
  const tools = [{ click: '#space-rail [data-act="space-tools"]' }, { wait: '#page .sa-key[data-key="GITHUB_TOKEN"]' }];
  const settings = [{ click: '#space-rail .sb-head-actions [data-act="space-settings"]' }, { wait: "#page .sx-settings" }];
  const menu = (target) => [{ contextmenu: target }, { wait: ".ctx-menu" }];
  return [
    sv("space-tools", tools),
    sv("space-tools-th", tools, { lang: "th", widths: [1360] }),
    sv("space-tools-edit", [...tools, { click: '#page [data-act="sa-secret-edit"][data-id="GITHUB_TOKEN"]' }, { wait: '#page form[data-form="sa-secret-save"] input' }], { keepFocus: true }),
    sv("space-tools-reveal-ask", [...tools, { click: '#page [data-act="sa-secret-reveal"][data-id="GITHUB_TOKEN"]' }, { wait: '#modal [data-act="sa-secret-reveal-confirm"]' }]),
    sv("space-tools-reveal-shown", [...tools, { click: '#page [data-act="sa-secret-reveal"][data-id="GITHUB_TOKEN"]' }, { click: '#modal [data-act="sa-secret-reveal-confirm"]' }, { wait: "#modal #sa-secret-value" }]),
    sv("space-tools-delete", [...tools, { click: '#page [data-act="sa-secret-delete"][data-id="OPENAI_API_KEY"]' }, { wait: '#modal [data-dialog="space-admin-secret-delete"]' }]),
    sv("space-settings", settings),
    // Colab computers (colab.js): the list, no command line tool, the two dialogs.
    ...["", "th"].flatMap((lang) => {
      const o = { colab: "on", ...(lang ? { lang } : {}), widths: [1360, 840] }, n = lang ? "-th" : "", see = { eval: `(() => { document.querySelector("#sa-colab").scrollIntoView({ block: "center" }); return true; })()` };
      const list = [...settings, { wait: "#page #sa-colab .cb-row" }, see], ask = [...list, { click: '#page [data-act="cb-new"]' }, { wait: "#modal .cb-dialog" }];
      return [sv("colab-list" + n, list, o), sv("colab-off" + n, [...settings, { wait: "#page #sa-colab" }, see], { ...o, colab: "off" }), sv("colab-start" + n, ask, o),
        sv("computer-vm" + n, [...ask, { click: '#modal .cb-use input[value="vm"]' }, { wait: '#modal .cb-dialog [name="address"]' }], o),
        sv("colab-start-model" + n, [...ask, { click: '#modal .cb-use input[value="model"]' }, { wait: '#modal .cb-dialog [name="model"]' }], o)];
    }),
    // The screen of a computer agents use (computer-screen.js): watched, in the owner's hands, its files.
    ...["", "th"].flatMap((lang) => {
      const o = { colab: "screen", ...(lang ? { lang } : {}), widths: [1360, 840] }, n = lang ? "-th" : "";
      const open = [...settings, { wait: '#sa-colab [data-act="cs-open"]' }, { click: '#page [data-act="cs-open"]' }, { wait: "#sheet .cs-view img:not([hidden])" }];
      return [sv("computer-screen" + n, open, o), sv("computer-control" + n, [...open, { click: '#sheet [data-act="cs-take"]' }, { wait: '#sheet [data-act="cs-give"]' }], { ...o, keepFocus: true }),
        sv("computer-files" + n, [...open, { click: '#sheet [data-act="cs-files"]' }, { wait: "#modal .cs-list" }], o)];
    }),
    sv("space-settings-th", settings, { lang: "th", widths: [1360] }),
    sv("space-setup", [...settings, { click: '#page .sa-nav [data-act="sa-jump"][data-id="sa-setup"]' }, { wait: "#page #sa-setup" }], { setup: true }),
    sv("space-setup-th", [...settings, { click: '#page .sa-nav [data-act="sa-jump"][data-id="sa-setup"]' }, { wait: "#page #sa-setup" }], { setup: true, lang: "th", widths: [1360] }),
    sv("space-repos", [...settings, { click: '#page .sa-nav [data-act="sa-jump"][data-id="sa-setup"]' }, { wait: "#page #se-h-repos" }], { setup: true, repos: true }),
    sv("space-repos-th", [...settings, { click: '#page .sa-nav [data-act="sa-jump"][data-id="sa-setup"]' }, { wait: "#page #se-h-repos" }], { setup: true, repos: true, lang: "th", widths: [1360] }),
    // A long key description must not push the Space setup lists past the card (KJ, 2026-12-14).
    sv("space-setup-long-key", [...settings, { click: '#page .sa-nav [data-act="sa-jump"][data-id="sa-setup"]' }, { wait: "#page #sa-setup" }, { eval: `(() => { document.querySelectorAll('#page #sa-setup .se-row small').forEach((x) => { if (/channel tool/.test(x.textContent)) x.textContent = 'Optional: a token for an add-on channel tool (search or storage). Leave it empty if you don\\'t use one. Optional: a token for an add-on channel tool.'; }); const card = document.querySelector('#page #sa-setup'); const r = card.getBoundingClientRect(); const bad = [...card.querySelectorAll('*')].filter((e) => { const b = e.getBoundingClientRect(); return b.width && (b.right > r.right + 1 || b.left < r.left - 1); }).slice(0, 12).map((e) => e.tagName + '.' + e.className + ' ' + Math.round(e.getBoundingClientRect().right) + '>' + Math.round(r.right)); if (bad.length) console.error('OVERFLOW ' + JSON.stringify(bad)); card.querySelector('.se-key-add, form[data-form*=key], .se-list:last-of-type')?.scrollIntoView({ block: 'center' }); [...card.querySelectorAll('h4')].find((h) => /Starter layout|Keys/.test(h.textContent))?.scrollIntoView({ block: 'start' }); return true; })()` }], { setup: true, repos: true }),
    sv("space-device-repos", [...settings, { click: '#page .sa-nav [data-act="sa-jump"][data-id="sa-device"]' }, { wait: "#page #sa-device" }, { eval: "(() => { document.querySelector('#page #sa-device').scrollIntoView({ block: 'start' }); return true; })()" }], { setup: true, repos: true }),
    sv("space-settings-danger", [...settings, { focus: '#page [data-act="sa-delete"]' }], { keepFocus: true }),
    sv("space-settings-old-relay", [...settings, { focus: '#page [data-act="sa-leave"]' }], { spaceMode: "old", keepFocus: true }),
    sv("space-leave-dialog", [...settings, { click: '#page [data-act="sa-leave"]' }, { wait: '#modal [data-dialog="space-admin-leave"]' }]),
    sv("space-delete-dialog", [...settings, { click: '#page [data-act="sa-delete"]' }, { wait: '#modal form[data-form="sa-delete"]' }]),
    sv("space-delete-typed", [...settings, { click: '#page [data-act="sa-delete"]' }, { wait: '#modal form[data-form="sa-delete"] input:focus' }, { type: "Century Jang" }, { wait: '#modal form[data-form="sa-delete"] button[type=submit]:not([disabled])' }], { keepFocus: true }),
    sv("space-agent-profile", [{ click: '#space-rail .sb-agent-row[data-act="space-agent"]' }, { wait: '#modal [data-dialog="space-admin-agent"]' }]),
    sv("space-needs-scoped", [{ click: '#space-rail [data-act="space-needs"]' }, { wait: '#page .ny[data-space="sp1"]' }], { rich: true }),
    sv("menu-space-tile", menu('#server-rail .server-pill[data-id="sp1"]'), { keepFocus: true }),
    sv("menu-agent-row", menu('#space-rail .sb-agent-row[data-act="space-agent"]'), { keepFocus: true }),
    { name: "menu-message", kind: "space", view: space("c-general"), ...two, keepFocus: true, chanMode: "on", steps: [{ wait: "#thread .chat-message" }, ...menu('#thread .chat-message[data-message="m1"]')] },
    { name: "menu-project", kind: "local", view: { view: "desk", workspaceId: "ws1" }, ...two, keepFocus: true, steps: [{ click: '.rail [data-act="nav"][data-view="projects"]' }, { wait: "#page .portfolio-project" }, { click: '#page [data-act="project-menu"]' }, { wait: ".ctx-menu.place-menu" }] },
    { name: "project-rename", kind: "local", view: { view: "desk", workspaceId: "ws1" }, ...two, steps: [{ click: '.rail [data-act="nav"][data-view="projects"]' }, { wait: "#page .portfolio-project" }, { click: '#page [data-act="project-menu"]' }, { click: '.ctx-menu [data-act="project-rename"]' }, { wait: '#modal form[data-form="pa-rename"]' }] },
    { name: "project-remove-blocked", kind: "local", view: { view: "desk", workspaceId: "ws1" }, ...two, steps: [{ click: '.rail [data-act="nav"][data-view="projects"]' }, { wait: "#page .portfolio-project" }, { click: '#page [data-act="project-menu"]' }, { click: '.ctx-menu [data-act="project-remove"]' }, { wait: '#modal [data-dialog="pa-remove"]' }] },
  ];
}

// Agent requests (ui/requests.js): the request card in #general (pending permission with scope
// and reason, an answered menu), answering it, and the Needs you item (EN / TH).
function turnViews() {
  const two = { widths: [1360, 840] };
  const at = (id) => ({ eval: `(() => { const el = document.querySelector('#thread [data-message="${id}"]'); if (!el) return false; el.scrollIntoView({ block: "start" }); return true; })()` });
  const t = (name, steps, extra = {}) => ({ name, kind: "space", prompts: true, turns: true, view: space("c-general"), steps, ...extra });
  const chip = [{ wait: '#thread .turn-chip [data-act="turn-pick"]' }, at("tk1")];
  const owned = [{ wait: '#thread .turn-handling' }, at("tk2")];
  const settings = [{ wait: "#sheet[open] .conv-head" }, { click: '#sheet [data-act="chan-settings"]' }, { wait: '#modal[open] form[data-form="space-ch-turns"]' }];
  return [
    t("turns-chip", chip, two),
    t("turns-chip-th", chip, { lang: "th", widths: [1360] }),
    t("turns-picked", [...chip, { click: '#thread .turn-chip [data-agent="s1"]' }, { wait: '#thread [data-message="tk1"] .turn-handling' }, at("tk1")], { widths: [1360] }),
    t("turns-owner-handling", owned, two),
    t("turns-owner-handling-th", owned, { lang: "th", widths: [1360] }),
    t("turns-owner-menu", [...owned, { click: '#thread [data-message="tk2"] .turn-owner-menu > summary' }, { wait: '#thread .turn-owner-menu[open]' }], { widths: [1360] }),
    t("turns-held-open", [...owned, { click: '#thread .turn-held[data-held="tk4"] > summary' }, { wait: '#thread .turn-held[open]' }, at("tk3")], { widths: [1360] }),
    t("turns-merged-ask", [{ wait: '#thread .rq[data-request="p7"] .rq-merged .rq[data-request="p8"]' }, at("tk5")], two),
    t("turns-addressed-owner", [{ wait: '#thread .turn-held[data-held="kj2"]' }, at("kj1")], two),
    t("turns-hop-notice", [{ wait: '#thread .turn-notice' }, at("tk7")], { widths: [1360] }),
    t("turns-settings", settings, two),
    t("turns-settings-th", settings, { lang: "th", widths: [1360] }),
    t("turns-settings-pipeline", [...settings, { click: '#modal form[data-form="space-ch-turns"] input[value="pipeline"]' }, { wait: '#modal .turn-pipeline:not([hidden])' }], { widths: [1360] }),
    t("turns-router", [{ click: '#space-rail .sb-head-actions [data-act="space-settings"]' }, { wait: '#page form[data-form="sa-turn-router"]' },
      { eval: `(() => { const el = document.getElementById("sa-routing"); if (!el) return false; el.scrollIntoView({ block: "start" }); return true; })()` }], { widths: [1360] }),
  ];
}

/** Suggested cards under the agent's post, in Needs you and on the board: waiting and answered. */
function cardsViews() {
  const tick = '[data-cards="p20"]', wide = { widths: [1360, 840], tags: ["mac-dark", "win-light"] };
  const board = { view: { ...space("c-board"), activeSpaceChannelKind: "board" } };
  const added = [{ click: `${tick} [data-act="cards-add"]` }, { wait: `${tick}[data-state="answered"]` }];
  const local = [{ click: '#nav [data-view="board"]' }, { wait: `#page ${tick}` }];
  const needs = [{ click: '#needs-chip [data-act="needs-you"]' }, { wait: '#page .ny-item[data-kind="prompt"]' }, { click: '#page .ny-item[data-kind="prompt"]' }, { wait: `#page .ny-detail ${tick}` }];
  const toast = { wait: "#page .bd" };
  return ["", "-th"].flatMap((th) => {
    const v = (name, steps, extra = {}) => ({ name: "cards-" + name + th, kind: "space", cards: "space", view: space("c-general"), steps, ...(th ? { lang: "th" } : {}), ...wide, ...extra });
    const l = (name, steps, extra = {}) => v(name, steps, { kind: "local", cards: "local", rich: true, view: { view: "desk", workspaceId: "ws1" }, ...extra });
    return [
      v("chat", [{ wait: `#thread ${tick}` }]),
      v("chat-answered", [{ wait: `#thread ${tick}` }, ...added]),
      v("chat-dismissed", [{ wait: `#thread ${tick}` }, { click: `${tick} [data-act="cards-dismiss"]` }, { wait: `${tick}[data-state="answered"]` }], { widths: [1360] }),
      v("chat-edit", [{ click: `#thread ${tick} [data-act="cards-edit"]` }, { wait: `#thread ${tick} [data-cards-title]:focus` }], { widths: [1360], keepFocus: true }),
      v("board", [{ wait: `#page ${tick}` }], board),
      v("board-answered", [{ click: `#page ${tick} [data-act="cards-add"]` }, { wait: '#page .bd-card[data-id="made-0"]' }, toast], { ...board, widths: [1360] }),
      l("local-board", local),
      l("local-board-answered", [...local, { click: `#page ${tick} [data-act="cards-add"]` }, { wait: '#page .bd-card[data-id="made-0"]' }], { widths: [1360] }),
      l("needs", needs),
    ];
  });
}

function requestViews() {
  const two = { widths: [1360, 840] };
  const chat = [{ wait: '#thread .rq[data-request="p1"] [data-act="prompt-answer"]' }];
  const r = (name, steps, extra = {}) => ({ name, kind: "space", prompts: true, view: space("c-general"), steps, ...extra });
  const needs = [{ click: '#needs-chip [data-act="needs-you"]' }, { wait: 'body[data-screen="inbox"] #page .ny-item[data-kind="prompt"]' }, { click: '#page .ny-item[data-kind="prompt"]' }, { wait: '#page .ny-detail .rq' }];
  return [
    r("request-card", chat, two),
    // A command an agent asks you to run (run-request.js): in the channel, in Needs you, running
    // in the pane's terminal, ended; and a Heli permission. EN and TH.
    ...["", "-th"].flatMap((th) => { const l = th ? { lang: "th" } : {};
      const at = (mode, wait) => ({ name: `run-${mode}${th}`, kind: "local", rich: true, runs: mode, ...l, view: { view: "desk", workspaceId: "ws1" }, ...two, steps: [...needs.slice(0, 3), { wait }] });
      return [{ name: "run-chat" + th, kind: "space", runs: "ask", ...l, view: space("c-general"), ...two, steps: [{ wait: '#thread .rr-card [data-act="run-start"]' }] },
        at("ask", '#page .ny-detail [data-act="run-start"]'), at("heli", '#page .ny-detail .rr-facts'),
        ...["running", "finished", "failed"].map((m) => at(m, '#terminal-dock[open][data-mode="right"] .xterm-screen'))]; }),
    { name: "setup-proposal-card", kind: "space", prompts: true, setupProposal: true, view: space("c-general"), steps: [{ wait: '#thread .rq[data-request="p6"] [data-act="setup-apply"]' }], ...two },
    { name: "setup-proposal-card-th", kind: "space", prompts: true, setupProposal: true, lang: "th", view: space("c-general"), steps: [{ wait: '#thread .rq[data-request="p6"] [data-act="setup-apply"]' }], widths: [1360] },
    { name: "checkpoint-card", kind: "space", checkpoint: true, view: space("c-general"), steps: [{ wait: '#thread .cp-card [data-act="checkpoint-continue"]' }], ...two },
    { name: "checkpoint-card-th", kind: "space", checkpoint: true, lang: "th", view: space("c-general"), steps: [{ wait: '#thread .cp-card [data-act="checkpoint-continue"]' }], widths: [1360] },
    r("request-card-th", chat, { lang: "th", widths: [1360, 840] }),
    r("request-card-answered", [...chat, { click: '#thread .rq[data-request="p1"] [data-choice="always"]' }, { wait: '#thread .rq[data-request="p1"][data-state="answered"]' }], { widths: [1360] }),
    { name: "request-needs-you", kind: "local", rich: true, prompts: true, view: { view: "desk", workspaceId: "ws1" }, steps: needs, ...two },
    { name: "request-needs-you-th", kind: "local", rich: true, prompts: true, lang: "th", view: { view: "desk", workspaceId: "ws1" }, steps: needs, widths: [1360] },
    // A first-run trust prompt in Needs you (Codex asks to trust this folder), EN and TH.
    { name: "request-trust-needs-you", kind: "local", rich: true, trust: true, view: { view: "desk", workspaceId: "ws1" }, steps: needs, ...two },
    { name: "request-trust-needs-you-th", kind: "local", rich: true, trust: true, lang: "th", view: { view: "desk", workspaceId: "ws1" }, steps: needs, widths: [1360] },
    // Codex's hooks prompt: its own labels and order, nothing primary, review in the terminal.
    ...["", "-th"].map((th) => ({ name: "request-trust-hooks" + th, kind: "local", rich: true, trust: true, ...(th ? { lang: "th" } : {}), view: { view: "desk", workspaceId: "ws1" }, widths: [1360],
      steps: [...needs.slice(0, 2), { eval: "(() => { const it = [...document.querySelectorAll('#page .ny-item[data-kind=\"prompt\"]')].find((x) => /hooks/.test(x.textContent)); if (!it) return false; it.click(); return true; })()" }, { wait: '#page .ny-detail .rq .rq-hint' }] })),
    // Agents ask (century-board ask): Molt's card with three questions (rows, Recommended, Other,
    // Use recommended, Submit), picking answers, the answered summary; Jackal's plain-text
    // list with quick-reply chips (KJ's real example). EN and TH.
    ...(() => {
      const at = (id) => ({ eval: `(() => { const el = document.querySelector('#thread [data-message="${id}"]'); if (!el) return false; el.scrollIntoView({ block: "start" }); return true; })()` });
      const card = [{ wait: '#thread .rq[data-request="p5"] form.rq-ask' }, at("ak1")];
      const a = (name, steps, extra = {}) => ({ name, kind: "space", prompts: true, ask: true, view: space("c-general"), steps, ...extra });
      const pick = (q, value) => ({ click: `#thread .rq[data-request="p5"] input[name="${q}"][value="${value}"]` });
      const picked = [...card, pick("q0", "Thai"), pick("q1", "Quick start"), pick("q1", "__other__"), { focus: '#thread .rq[data-request="p5"] input[name="q1-other"]' }, { type: "FAQ" },
        pick("q2", "Desktop"), { wait: '#thread .rq[data-request="p5"] [data-act="prompt-send"]:not([disabled])' }, at("ak1")];
      const chips = [{ wait: '#thread [data-option-chips][data-message="ak2"]' }, at("ak2")];
      return [
        a("ask-card", card, two),
        a("ask-card-th", card, { lang: "th", widths: [1360, 840] }),
        a("ask-card-picked", picked, { widths: [1360], keepFocus: true }),
        a("ask-card-answered", [...card, { click: '#thread .rq[data-request="p5"] [data-act="prompt-recommended"]' }, { wait: '#thread .rq[data-request="p5"][data-state="answered"]' }, at("ak1")], { widths: [1360] }),
        a("ask-chips", chips, two),
        a("ask-chips-th", chips, { lang: "th", widths: [1360] }),
        a("ask-located-files", [{ wait: '#thread [data-message="ak3"] .lf .lf-file' }, at("ak3")], two),
        a("ask-chips-picked", [...chips, { click: '#thread [data-option-chips] [data-group="A"][data-n="2"]' }, { click: '#thread [data-option-chips] [data-group="B"][data-n="1"]' },
          { click: '#thread [data-option-chips] [data-group="C"][data-n="2"]' }, { wait: '#thread [data-option-chips] [data-act="oc-send"]:not([disabled])' }], { widths: [1360] }),
      ];
    })(),
  ];
}

// Context care (ui/context-care.js): the read-only meter on Sessions and the session page, and
// the Needs you item for a full context with Restart with summary (EN / TH).
function contextCareViews() {
  const local = { view: "desk", workspaceId: "ws1", sessionId: "s1" };
  const r = (name, steps, extra = {}) => ({ name, kind: "local", rich: true, context: true, view: local, steps, ...extra });
  const sess = [{ click: '#nav [data-view="sessions"]' }, { wait: 'body[data-screen="sessions"] #page .ctx-row' }];
  const needs = [{ click: '#needs-chip [data-act="needs-you"]' }, { wait: '#page .ny-item[data-kind="context"]' }, { click: '#page .ny-item[data-kind="context"]' }, { wait: '#page .ny-detail[data-request-kind="context"]' }];
  return [
    r("context-sessions", sess, { widths: [1360, 840] }),
    r("context-sessions-th", sess, { lang: "th", widths: [1360] }),
    r("context-needs", needs, { widths: [1360, 840] }),
    r("context-needs-th", needs, { lang: "th", widths: [1360] }),
  ];
}

// Agent profiles (ui/agent-profile.js): the session card, the dialog (EN / TH), Add server, Check,
// the role badge on chips, @mentions, Members and At the table.
function agentProfileViews() {
  const local = { view: "desk", workspaceId: "ws1", sessionId: "s1" };
  const two = { widths: [1360, 840] };
  const r = (name, steps, extra = {}) => ({ name, kind: "local", rich: true, profiles: true, view: local, steps, ...extra });
  const sess = [{ click: '#nav [data-view="sessions"]' }, { wait: 'body[data-screen="sessions"] #page .ap-card' }];
  const dialog = [...sess, { click: '#page .ap-card [data-act="ap-open"]' }, { wait: '#modal[open] [data-dialog="ap-profile"] form[data-form="ap-save"]' }];
  const add = [...dialog, { click: '#modal [data-act="ap-mcp-add"]' }, { wait: '#modal .ap-add input[name="addName"]' }];
  const sp = (name, steps, extra = {}) => ({ name, kind: "space", profiles: true, view: space("c-general"), steps, ...extra });
  return [
    r("agent-profile-card", sess, two),
    r("agent-profile-dialog", dialog, { widths: [1360, 1040, 840] }),
    r("agent-profile-dialog-th", dialog, { lang: "th", widths: [1360, 840] }),
    r("agent-profile-add-server", add, two),
    r("agent-profile-add-server-th", add, { lang: "th", widths: [1360] }),
    ...["en","th"].map(lang => r("custom-api-"+lang, [...dialog,
      { click: '#modal input[name="authMode"][value="custom"]' }, { wait: "#modal .ap-custom" },
      { eval: `(() => { const f = document.querySelector('#modal .ap-form'); f.elements.baseUrl.value='https://gateway.example.com/v1'; f.elements.customModel.value='example-model'; return true; })()` },
      { click: '#modal [data-act="ap-api-test"]' }, { wait: '#modal .ap-test .ap-check[data-ok="true"]' },
      { eval: `document.querySelector('#modal #ap-sec-auth').scrollIntoView({block:'start'})` }
    ], { lang, widths:[1360,840], tags:["win-light","mac-dark"] })),
    ...[false,true].map(switchAgent => r("custom-api-"+(switchAgent?"switch":"mismatch"), [...dialog,
      { click: '#modal input[name="authMode"][value="custom"]' }, { wait: "#modal .ap-custom" },
      { eval: `(() => { const f = document.querySelector('#modal .ap-form'); f.elements.baseUrl.value='http://localhost:8080/v1'; f.elements.customModel.value='chat-model'; return true; })()` },
      { click: '#modal [data-act="ap-api-test"]' }, { wait: '#modal [data-act="ap-use-opencode"]' },
      ...(switchAgent ? [{click:'#modal [data-act="ap-use-opencode"]'},{wait:'#modal form[data-id="s5"] input[name="customModel"][value="chat-model"]'}] : []),
      { eval: `document.querySelector('#modal #ap-sec-auth').scrollIntoView({block:'start'})` }
    ], { lang:"th", widths:[1360], tags:["win-light"] })),
    ...["", "th"].flatMap((lang) => {
      const o = { colab: "on", ...(lang ? { lang } : {}), view: { view: "desk", workspaceId: "ws1", sessionId: "s2" }, widths: [1360] }, n = lang ? "-th" : "";
      const at = (sel) => ({ eval: `(() => { document.querySelector('${sel}').scrollIntoView({ block: "center" }); return true; })()` });
      return [r("colab-works-on" + n, [...dialog, { wait: "#modal #ap-sec-computer" }, at("#modal #ap-sec-computer")], o),
        r("colab-as-api" + n, [...dialog, { click: '#modal input[name="authMode"][value="custom"]' }, { click: '#modal [data-act="ap-use-colab"]' }, { wait: '#modal [name="customModel"][value="qwen3:8b"]' }, at("#modal .cb-models")], o)];
    }),
    r("agent-profile-api-key", [...dialog, { click: '#modal input[name="authMode"][value="apiKey"]' }, { wait: '#modal select[name="authSecret"]' }], two),
    r("agent-profile-api-key-th", [...dialog, { click: '#modal input[name="authMode"][value="apiKey"]' }, { wait: '#modal select[name="authSecret"]' }], { lang: "th", widths: [1360] }),
    r("agent-autostart-setting", [...dialog, { focus: '#modal input[name="autostart"]' }], { autostart: true, keepFocus: true, widths: [1360, 840] }),
    r("agent-autostart-setting-th", [...dialog, { focus: '#modal input[name="autostart"]' }], { autostart: true, keepFocus: true, lang: "th", widths: [1360] }),
    r("agent-autostart-notice", [{ wait: "#notice:not([hidden])" }], { autostart: true, widths: [1360, 840] }),
    r("agent-autostart-notice-th", [{ wait: "#notice:not([hidden])" }], { autostart: true, lang: "th", widths: [1360] }),
    r("agent-profile-check", [...dialog, { click: '#modal [data-act="ap-mcp-check"][data-id="github"]' }, { wait: '#modal .ap-check[data-ok="true"]' }], { widths: [1360] }),
    r("agent-profile-grok", [{ click: '#nav [data-view="sessions"]' }, { wait: 'body[data-screen="sessions"] #page .ss-detail' }, { click: '#page .ss-row[data-id="s4"]' }, { wait: '#page .ss-row.is-on[data-id="s4"]' }, { click: '#page .ap-card [data-act="ap-open"]' }, { wait: '#modal[open] [data-dialog="ap-profile"] .ap-unsupported' }], two),
    sp("agent-profile-at-the-table", [{ click: '#space-rail .sb-agent-row[data-act="space-agent"]' }, { wait: '#modal [data-dialog="space-admin-agent"] .ap-role' }], two),
    sp("agent-profile-at-the-table-th", [{ click: '#space-rail .sb-agent-row[data-act="space-agent"]' }, { wait: '#modal [data-dialog="space-admin-agent"] .ap-role' }], { lang: "th", widths: [1360] }),
    sp("agent-profile-members", [{ wait: "#sheet[open] .conv-head [data-act=members-toggle]" }, { click: '#sheet .conv-acts [data-act="members-toggle"]' }, { wait: '#drawer-slot .mb[data-state="ready"] .ap-role' }], two),
  ];
}

function membersViews() {
  const open = [{ wait: "#sheet[open] .conv-head [data-act=members-toggle]" }, { click: '#sheet .conv-acts [data-act="members-toggle"]' }];
  const ready = '#drawer-slot:not([hidden]) .mb[data-state="ready"]';
  const m = (name, steps, extra = {}) => ({ name, kind: "space", view: space("c-general"), steps, ...extra });
  return [
    m("members", [...open, { wait: ready }]),
    m("members-loading", [...open, { wait: '#drawer-slot .mb[data-state="loading"]' }], { membersMode: "hang" }),
    m("members-error", [...open, { wait: ready }, { click: '#drawer-slot [data-act="members-refresh"]' }, { wait: '#drawer-slot .mb[data-state="stale"] .mb-banner[data-tone="danger"]' }], { membersMode: "fail-after" }),
    m("members-error-first", [...open, { wait: '#drawer-slot .mb[data-state="error"]' }], { membersMode: "fail", widths: [1360, 840] }),
    m("members-old-relay", [...open, { wait: '#drawer-slot .mb-banner[data-tone="info"]' }], { membersMode: "fallback", widths: [1360, 840] }),
    m("members-windows", [...open, { wait: ready }], { membersMode: "win" }),
    // From the sidebar "At the table" Members button (on the board channel: opens #general with the drawer).
    { name: "members-from-sidebar", kind: "space", widths: [1360, 840], view: space("c-board"), steps: [{ click: '#space-rail .ar-menu > summary' }, { click: '#space-rail .sb-label [data-act="open-members"]' }, { wait: ready }] },
    // Keyboard: Ctrl Shift M opens with focus on the drawer title; Esc closes and returns focus to the header button.
    m("members-keyboard", [{ wait: "#sheet[open] .conv-head" }, { focus: "#message" }, { press: "Ctrl+Shift+M" }, { wait: "#members-title:focus" }, { wait: ready }], { keepFocus: true, widths: [1360] }),
    m("members-esc", [...open, { wait: ready }, { focus: '#drawer-slot [data-act="members-mention"]' }, { press: "Escape" }, { wait: "#drawer-slot[hidden]" }, { wait: '#sheet [data-act="members-toggle"][aria-expanded="false"]:focus' }], { keepFocus: true, widths: [1360] }),
    // Agent row click: @Name goes into the composer.
    m("members-mention", [...open, { wait: ready }, { click: '#drawer-slot [data-act="members-mention"][data-name="Molt"]' }, { wait: "#message:focus" }], { keepFocus: true, widths: [1360] }),
    // Follow-up 4: Remove from channel for a stale member of another device, with its confirm dialog.
    m("space-members-remove", [...open, { wait: ready }, { focus: '#drawer-slot [data-act="member-remove"][data-name="Pi"]' }], { keepFocus: true, widths: [1360, 840] }),
    m("space-members-remove-confirm", [...open, { wait: ready }, { click: '#drawer-slot [data-act="member-remove"][data-name="Pi"]' }, { wait: '#modal[open] [data-dialog="space-member-remove"]' }], { widths: [1360, 840] }),
    m("space-members-remove-confirm-th", [...open, { wait: ready }, { click: '#drawer-slot [data-act="member-remove"][data-name="Pi"]' }, { wait: '#modal[open] [data-dialog="space-member-remove"]' }], { lang: "th", widths: [1360] }),
    m("space-members-remove-error", [...open, { wait: ready }, { click: '#drawer-slot [data-act="member-remove"][data-name="Pi"]' }, { wait: '#modal[open] [data-dialog="space-member-remove"]' }, { click: '#modal [data-act="confirm-member-remove"]' }, { wait: "#modal-error:not([hidden])" }], { membersMode: "remove-fail", widths: [1360] }),
  ];
}

function channelViews() {
  const conv = [{ wait: "#sheet[open] .chan-pins" }, { wait: "#thread .chan-tombstone" }];
  const c = (name, steps, extra = {}) => ({ name, kind: "space", view: space("c-general"), chanMode: "on", steps: [...conv, ...steps], ...extra });
  const two = { widths: [1360, 840] };
  const settings = [{ click: '#sheet .conv-acts [data-act="chan-settings"]' }, { wait: '#modal[open] [data-dialog="space-ch-settings"]' }];
  return [
    c("chan-conv", []),
    c("chan-pins-open", [{ click: "#sheet .chan-pins > summary" }, { wait: "#sheet .chan-pins[open] .chan-pin-item" }], two),
    c("chan-msg-tools", [{ focus: '#thread [data-act="chan-msg-edit"][data-id="m1"]' }], { ...two, keepFocus: true }),
    c("chan-jump", [{ click: "#sheet .chan-pins > summary" }, { click: '#sheet .chan-pin-item[data-id="m5"]' }, { wait: '#thread [data-message="m5"].is-jump-target' }], { widths: [1360] }),
    c("chan-msg-edit", [{ click: '#thread [data-act="chan-msg-edit"][data-id="m1"]' }, { wait: '#modal[open] [data-dialog="space-msg-edit"] textarea' }], two),
    c("chan-msg-delete", [{ click: '#thread [data-act="chan-msg-delete"][data-id="m1"]' }, { wait: '#modal[open] [data-dialog="space-msg-delete"]' }], { widths: [1360] }),
    c("chan-msg-edited", [{ click: '#thread [data-act="chan-msg-edit"][data-id="m1"]' }, { wait: '#modal[open] textarea' }, { type: " Thanks!" }, { click: '#modal [data-form="space-msg-edit"] [type="submit"]' }, { wait: "#modal:not([open])" }, { wait: '#thread [data-message="m1"] .chan-edited' }], { widths: [1360] }),
    c("chan-settings", settings, { widths: [1360, 1040, 840] }),
    c("chan-settings-name-preview", [...settings, { focus: '#modal input[name="name"]' }, { type: " Ops QA" }, { wait: "#chan-name-hint:not(.is-error)" }], { widths: [1360], keepFocus: true }),
    c("chan-delete-channel", [...settings, { click: '#modal [data-act="chan-delete"]' }, { wait: '#modal[open] [data-dialog="space-ch-delete"]' }], two),
    c("chan-settings-th", settings, { widths: [1360, 840], lang: "th" }),
    c("chan-conv-th", [], { widths: [1360], lang: "th" }),
    { name: "chan-manage", kind: "space", widths: [1360, 840], view: space("c-board"), chanMode: "on", steps: [{ click: "#space-rail .sb-menu > summary" }, { click: '#space-rail [data-act="chan-manage"]' }, { wait: '#modal[open] [data-dialog="space-ch-manage"]' }] },
    { name: "chan-sidebar-archived", kind: "space", widths: [1360, 840], view: space("c-board"), chanMode: "on", steps: [{ click: "#space-rail .sb-archived > summary" }, { wait: "#space-rail .sb-archived[open]" }] },
    { name: "chan-archived-conv", kind: "space", widths: [1360, 840], view: space("c-general"), chanMode: "archived", steps: [{ wait: "#sheet[open] .chan-archived-bar" }] },
  ];
}

function terminalViews() {
  const local = { view: "desk", workspaceId: "ws1" };
  const task = [{ click: '.rail [data-act="task"][data-id="t2"]' }, { wait: "#sheet[open] #thread .chat-message" }];
  const panel = [...task, { click: '#sheet .conv-acts [data-act="task-terminal"][data-id="t2"]' }, { wait: '#terminal-dock[open][data-mode="panel"][data-terminal-state="running"] .xterm-rows' }];
  const t = (name, steps, extra = {}) => ({ name, kind: "local", view: local, steps, termMode: "attention", ...extra });
  const nav = [{ click: '#nav [data-act="sidebar-terminal"]' }, { wait: '#terminal-dock[open][data-mode="view"][data-terminal-state="running"] .xterm-rows' }];
  return [
    // Terminal view from the sidebar row: a shell for the project (no terminal open yet).
    t("terminal", nav),
    // Two tabs: the task's terminal (needs input) opened from the task, expanded, plus a new shell.
    t("terminal-tabs", [...panel, { click: '#terminal-dock [data-terminal-action="expand"]' }, { wait: '#terminal-dock[data-mode="view"]' },
      { click: "#terminal-dock .terminal-new" }, { wait: '#terminal-dock [role="tab"][data-terminal-task="ws:ws1"][aria-selected="true"]' },
      { click: '#terminal-dock [role="tab"][data-terminal-task="t2"]' }, { wait: '#terminal-dock[data-terminal-task="t2"] .terminal-screen:not([hidden]) .xterm-rows' }]),
    t("terminal-exited", [...task, { click: '#sheet .conv-acts [data-act="task-terminal"][data-id="t2"]' }, { wait: '#terminal-dock[data-terminal-state="exited"] .terminal-exit:not([hidden])' }, { click: '#terminal-dock [data-terminal-action="expand"]' }, { wait: '#terminal-dock[data-mode="view"]' }], { termMode: "exited", widths: [1360, 840] }),
    t("terminal-failed", [...nav.slice(0, -1), { wait: '#terminal-dock[data-terminal-state="failed"] .terminal-exit:not([hidden])' }], { termMode: "fail", widths: [1360, 840] }),
    // Ending the last shell leaves the view's empty state.
    t("terminal-empty", [...nav, { click: '#terminal-dock [data-terminal-action="end"]' }, { wait: '#terminal-dock:not([open])' }, { wait: '#page .tv-empty' }], { widths: [1360, 840] }),
    t("terminal-keyboard", [...nav, { focus: '#terminal-dock [role="tab"][aria-selected="true"]' }], { keepFocus: true, widths: [1360] }),
    // In-task panel (⌃`): opened from the header Terminal button; hidden again with Ctrl+`; Esc on the panel chrome.
    // R8 entry points (rich fixture): a Home Agents row terminal button and Needs you "Review in terminal" open the view.
    t("terminal-from-home", [{ click: '#nav [data-view="overview"]' }, { wait: "#page .hm [data-act=\"open-session-terminal\"]" }, { click: '#page .hm [data-act="open-session-terminal"]' }, { wait: '#terminal-dock[open][data-mode="view"][data-terminal-state="running"] .xterm-rows' }], { rich: true, widths: [1360, 840] }),
    t("terminal-from-needs", [{ click: '#nav [data-view="inbox"]' }, { wait: '#page .ny-item[data-kind="terminal"][data-id="s3"]' }, { click: '#page .ny-item[data-kind="terminal"][data-id="s3"]' }, { wait: '#page .ny-detail [data-act="open-session-terminal"]' }, { click: '#page .ny-detail [data-act="open-session-terminal"]' }, { wait: '#terminal-dock[open][data-mode="view"][data-terminal-state="running"] .xterm-rows' }], { rich: true, widths: [1360] }),
    t("task-term", panel),
    t("task-term-hidden", [...panel, { press: "Ctrl+`" }, { wait: '#terminal-dock:not([open])' }, { wait: '#app-shell > .frame:not([data-term])' }], { widths: [1360, 840] }),
    t("task-term-reopen", [...panel, { press: "Ctrl+`" }, { wait: '#terminal-dock:not([open])' }, { focus: "#message" }, { press: "Ctrl+`" }, { wait: '#terminal-dock[open][data-mode="panel"]' }], { widths: [1360] }),
    t("task-term-back", [...panel, { click: '#terminal-dock [data-terminal-action="expand"]' }, { wait: '#terminal-dock[data-mode="view"]' }, { click: '#terminal-dock [data-terminal-action="minimize"]' }, { wait: '#sheet[open] .conv-head' }, { wait: '#terminal-dock[open][data-mode="panel"]' }], { widths: [1360] }),
  ];
}

/** The @ mark on a Local card, its sidebar row and its project; it goes once the post was on screen. */
function namedViews() {
  const board = [{ click: '#nav [data-view="board"]' }, { wait: '#page .bd-card .named-chip' }];
  return ["", "-th"].flatMap((th) => {
    const v = (name, steps) => ({ name: "named-" + name + th, kind: "local", rich: true, view: { view: "desk", workspaceId: "ws1" }, notify: "named", steps, widths: [1360, 840], tags: ["mac-dark", "win-light"], ...(th ? { lang: "th" } : {}) });
    return [
      v("board", board),
      v("list", [...board, { click: '#page [data-act="board-layout"][data-layout="list"]' }, { wait: '#page .bd-lrow .named-chip' }]),
      v("seen", [...board, { click: '#page .bd-card .named-chip[data-id="t2"]' }, { wait: '#thread [data-message="n3"]' }, { wait: 'html:not(:has(.rail-task[data-id="t2"] .is-named))' }]),
    ];
  });
}
function notifyViews() {
  const desk = { view: "desk", workspaceId: "ws1" };
  const settings = [{ click: '#rail-profile [data-view="settings"]' }, { wait: 'body[data-screen="settings"] #page .set' }, { click: '.set-nav-item[data-id="notifications"]' }, { wait: "#settings-notifications" }];
  return [
    { name: "notify-settings", kind: "local", view: desk, notify: true, steps: settings },
    { name: "notify-settings-th", kind: "local", view: desk, notify: true, lang: "th", widths: [1360, 840], steps: settings },
    { name: "notify-quiet-on", kind: "local", view: desk, notify: true, widths: [1360, 840], steps: [...settings, { click: '#page [data-act="notify-quiet"]' }, { wait: '#page [data-act="notify-quiet"][aria-checked="true"]' }] },
    { name: "notify-unread-sidebar", kind: "space", view: { view: "space", activeSpaceId: "sp1", activeSpaceChannelId: "c-board" }, notify: true, steps: [{ wait: '.space-ch-btn.has-mention[data-id="c-general"]' }, { wait: ".server-pill .server-mention" }] },
    { name: "notify-new-divider", kind: "space", view: { view: "space", activeSpaceId: "sp1", activeSpaceChannelId: "c-board" }, notify: true, steps: [{ wait: '.space-ch-btn.has-mention[data-id="c-general"]' }, { click: '.space-ch-btn[data-id="c-general"]' }, { wait: "#sheet[open] #thread .chat-new" }] },
  ];
}

function insightsSettingsViews() {
  const desk = { view: "desk", workspaceId: "ws1" };
  const open = [{ click: '#nav [data-view="quotas"]' }, { wait: 'body[data-screen="quotas"] #page .ix-page' }];
  const tab = (v) => [{ click: `#page .ix-page-tabs [data-view="${v}"]` }, { wait: `#page .ix-page[data-insight-view="${v}"]` }];
  const ix = (name, insights, steps, extra = {}) => ({ name, kind: "local", widths: [1360, 840], view: desk, insights, steps: [...open, ...steps], ...extra });
  const settings = (page) => [{ click: '#rail-profile [data-view="settings"]' }, { wait: 'body[data-screen="settings"] #page .set' },
    ...(page === "general" ? [] : [{ click: `.set-nav-item[data-id="${page}"]` }, { wait: `#settings-${page}` }])];
  return [
    ix("insights-quotas", "local", [{ wait: "#page .ix-live-card" }], { widths: [1360, 1040, 840] }),
    ix("insights-costs", "local", [...tab("costs"), { wait: "#page .ix-kpis" }], { widths: [1360, 1040, 840] }),
    ix("insights-tokens", "local", [...tab("tokens"), { wait: "#page .ix-heat-grid" }], { widths: [1360, 1040, 840] }),
    ix("insights-costs-month-area", "local", [...tab("costs"), { click: '#page [data-act="insight-range"][data-id="month"]' }, { wait: '#page [data-act="insight-range"][data-id="month"][aria-pressed="true"]' }, { click: '#page [data-act="insight-chart"][data-id="area"]' }, { wait: "#page .ix-plot-area" }]),
    ix("insights-bucket", "local", [...tab("costs"), { click: "#page .ix-bucket.is-current" }, { wait: '#page .ix-bucket[aria-pressed="true"]' }]),
    ix("insights-export-menu", "local", [...tab("tokens"), { click: "#page .ix-menu > summary" }, { wait: "#page .ix-menu[open]" }]),
    ix("insights-example", "local", [{ click: '#page [data-act="insight-source"][data-id="example"]' }, { wait: "#page .ix-note" }]),
    ix("insights-bycard", "project", [...tab("bycard"), { wait: "#page .ix-card-cost tbody tr" }], { storage: { "century-card-limit:ws1": "60" } }),
    ix("insights-project", "project", [{ wait: "#page .ix-account" }]),
    ix("insights-card-details", "project", [{ click: '#page [data-act="insight-flip"][data-id="s1"]' }, { wait: '#page .ix-account[data-face="details"]' }]),
    ix("insights-empty", "", [...tab("costs"), { wait: "#insights-empty" }]),
    { name: "quota-popover", kind: "local", widths: [1360, 840], view: desk, insights: "local", steps: [{ wait: "#quota-strip .ix-chip-pct" }, { click: '#quota-strip [data-act="quota-menu"]' }, { wait: "#quota-popover:popover-open .ix-pop" }] },
    ...["general", "appearance", "agents", "relay", "keyboard", "advanced", "about"].map((page) => ({ name: `settings-page-${page}`, kind: "local", widths: page === "appearance" || page === "general" ? [1360, 1040, 840] : [1360, 840], view: desk, steps: settings(page) })),
    { name: "settings-done", kind: "local", widths: [1360], view: desk, steps: [{ click: '#nav [data-view="board"]' }, { wait: 'body[data-screen="board"]' }, ...settings("general"), { click: '#page [data-act="settings-done"]' }, { wait: 'body[data-screen="board"] #page .bd' }] },
    { name: "settings-keyboard-focus", kind: "local", widths: [1360], keepFocus: true, view: desk, steps: [...settings("relay"), { focus: '#page .set-field input[name="url"]' }] },
  ];
}

function homeViews() {
  const local = { view: "desk", workspaceId: "ws1", sessionId: "s1" };
  const r = (name, steps, extra = {}) => ({ name, kind: "local", rich: true, view: local, steps, ...extra });
  const needs = [{ click: '#nav [data-view="inbox"]' }, { wait: 'body[data-screen="inbox"] #page .ny' }];
  const sess = [{ click: '#nav [data-view="sessions"]' }, { wait: 'body[data-screen="sessions"] #page .ss-detail' }];
  const two = { widths: [1360, 840] };
  return [
    r("home", [{ wait: "#page .hm" }]),
    r("home-from-nav", [{ click: '#nav [data-view="board"]' }, { wait: 'body[data-screen="board"]' }, { click: '#nav [data-view="overview"]' }, { wait: 'body[data-screen="overview"] #page .hm' }], two),
    r("home-menu", [{ wait: "#page .hm" }, { click: "#page .hm-menu > summary" }, { wait: "#page .hm-menu[open]" }], two),
    r("home-questions", [{ wait: "#page .hm" }, { click: '#page [data-act="feed-filter"][data-filter="questions"]' }, { wait: '#page [data-filter="questions"][aria-pressed="true"]' }], { widths: [1360] }),
    r("needs-you", needs),
    r("needs-you-question", [...needs, { click: '#page .ny-item[data-kind="input"][data-id="in1"]' }, { wait: '#page .ny-detail[data-request-kind="input"]' }], two),
    r("needs-you-terminal", [...needs, { click: '#page .ny-item[data-kind="terminal"][data-id="s3"]' }, { wait: '#page .ny-detail[data-request-kind="terminal"]' }], two),
    r("needs-you-others", [...needs, { click: '#page [data-act="needs-tab"][data-id="others"]' }, { wait: '#page .ny[data-tab="others"] .ny-detail' }], two),
    r("needs-you-keyboard", [...needs, { focus: "#page .ny-item" }, { press: "ArrowDown" }, { wait: "#page .ny-item.is-on:focus" }], { ...two, keepFocus: true }),
    { name: "needs-you-empty", kind: "local", widths: [1360, 840], view: { view: "desk", workspaceId: "ws1" }, steps: [{ click: '#nav [data-view="inbox"]' }, { wait: "#page .ny" }, { click: '#page [data-act="needs-tab"][data-id="others"]' }, { wait: "#page .ny-empty" }] },
    r("sessions", sess),
    r("sessions-transcript", [...sess, { click: '#page [data-act="session-tab"][data-id="transcript"]' }, { wait: '#page .ss-panel[data-tab="transcript"] .log-row' }], two),
    r("sessions-board", [...sess, { click: '#page [data-act="session-tab"][data-id="board"]' }, { wait: '#page .ss-panel[data-tab="board"]' }], two),
    r("sessions-worktree", [...sess, { click: '#page [data-act="session-tab"][data-id="worktree"]' }, { wait: '#page .ss-panel[data-tab="worktree"] .worktree-panel' }], two),
    r("sessions-menu", [...sess, { click: "#page .ss-menu > summary" }, { wait: "#page .ss-menu[open]" }], two),
    r("sessions-in-app", [...sess, { click: '#page .ss-row[data-id="s4"]' }, { wait: '#page .ss-row.is-on[data-id="s4"]' }, { wait: "#page .model-config select" }], two),
  ];
}

// R6: issues list / detail / New issue, resources editor, sync conflicts (list, diff, confirm, errors).
function thaiViews() {
  const nav = (view) => [{ click: `#nav [data-view="${view}"]` }, { wait: `body[data-screen="${view}"]` }];
  const th = (name, steps, extra = {}) => ({ name: "thai-" + name, kind: "local", rich: true, lang: "th", tags: ["win-light"], widths: [1360, 1040, 840], view: { view: "desk", workspaceId: "ws1" }, steps, ...extra });
  const one = { widths: [1360] };
  const tab = (view) => [...nav("quotas"), { click: `#page .ix-page-tabs [data-view="${view}"]` }, { wait: `body[data-screen="${view}"] #page .ix-body` }];
  const dialog = (act, scope = "") => [{ click: `${scope} [data-act="${act}"]` }, { wait: "#modal[open]" }];
  return [
    th("home", nav("overview")), th("needs", nav("inbox")), th("sessions", nav("sessions")), th("board", nav("board")),
    th("board-list", [...nav("board"), { click: '#page [data-act="board-layout"][data-layout="list"]' }, { wait: "#page .bd-list" }]),
    th("bycard", tab("bycard"), { insights: "project", storage: { "century-card-limit:ws1": "60" } }),
    th("quotas", nav("quotas"), { insights: "local" }), th("costs", tab("costs"), { insights: "local" }), th("tokens", tab("tokens"), { insights: "local" }),
    th("projects", [{ click: '.rail-tools [data-view="projects"]' }, { wait: 'body[data-screen="projects"]' }]),
    th("task", [{ click: '.rail [data-act="task"][data-id="t1"]' }, { wait: "#sheet[open] #thread" }]),
    th("palette", [{ click: ".search-trigger" }, { wait: "#modal[open] .pal-row, #modal[open] #results > *" }], one),
    th("new-task", dialog("new-task", "#rail-tasks"), one), th("new-session", dialog("new-session", ".rail-tools"), one),
  ];
}

function spaceWorkViews() {
  const iss = (name, steps, extra = {}) => ({ name, kind: "space", view: space("c-issues"), steps: [{ wait: "#page .sx-issues" }, ...steps], ...extra });
  const res = (name, steps, extra = {}) => ({ name, kind: "space", view: space("c-res"), resMode: "r6", steps: [{ wait: "#page .sx-resources" }, ...steps], ...extra });
  const sync = [{ click: '#page .sx-head [data-act="space-sync-resources"]' }, { wait: "#page .sx-banner" }];
  const list = [...sync, { click: '#page .sx-banner [data-act="space-conflicts"]' }, { wait: "#page .sx-ccard.is-rules .sx-ccard-text :is(.mono, .sx-counts)" }];
  const diff = (path) => [...list, { click: `#page .sx-ccard [data-act="space-conflict-diff"][data-id="${path}"]` }, { wait: "#page .sx-diff" }];
  const two = { widths: [1360, 840] };
  return [
    iss("space-issues-all", [{ click: '#page [data-act="space-issue-filter"][data-id="all"]' }, { wait: '#page [data-act="space-issue-filter"][data-id="all"][aria-pressed="true"]' }], two),
    iss("space-issues-select", [{ click: '#page .sx-irow[data-id="i2"]' }, { wait: '#page .sx-irow.is-selected[data-id="i2"]' }], { widths: [1360, 840], keepFocus: true }),
    iss("space-issues-fixed", [{ click: '#page [data-act="space-issue-filter"][data-id="fixed"]' }, { click: '#page .sx-irow[data-id="i3"]' }, { wait: '#page .sx-irow.is-selected' }], { widths: [1360] }),
    iss("space-issue-new", [{ click: '#page [data-act="space-issue-new"]' }, { wait: '#modal[open] form[data-form="space-issue-create"]' }, { type: "Members drawer keeps polling while hidden" }], two),
    res("space-res-editor", [], { widths: [1360, 1040, 840] }),
    ...["", "th"].flatMap((lang) => {
      const x = { widths: [1360, 840], resMode: "history", ...(lang ? { lang } : {}) }, n = lang ? "-th" : "", open = [{ click: '#page [data-act="select-space-file"][data-id="rules/AGENTS.md"]' }, { wait: '#page .sx-file.is-active[data-id="rules/AGENTS.md"]' }, { click: '#page [data-act="fh-open"]' }, { wait: "#page .fh-diff .sx-diff" }];
      return [res("file-history" + n, open, x), res("file-history-older" + n, [...open, { click: '#page .fh-row[data-id="10"]' }, { wait: '#page .fh-row[data-id="10"][aria-current="true"]' }], x)];
    }),
    res("space-res-preview", [{ click: '#page [data-act="space-file-mode"][data-id="preview"]' }, { wait: "#page .sx-preview" }], { widths: [1360] }),
    res("space-res-synced", sync, { widths: [1360, 1040, 840] }),
    res("space-res-sync-notice", [...sync, { wait: '#notice:not([hidden]) .notice-act' }], { widths: [1360] }),
    res("space-res-conflicts", list, { widths: [1360, 1040, 840] }),
    res("space-res-diff", diff("rules/AGENTS.md"), { widths: [1360, 1040, 840] }),
    res("space-res-diff-plain", diff("share-resources/prompts/review.md"), two),
    res("space-res-resolve-rules", [...diff("rules/AGENTS.md"), { click: '#page .sx-diff-foot [data-keep="mine"]' }, { wait: "#modal[open] .sx-ack" }], two),
    res("space-res-resolve-rules-ack", [...diff("rules/AGENTS.md"), { click: '#page .sx-diff-foot [data-keep="theirs"]' }, { wait: "#modal[open] .sx-ack" }, { click: "#modal .sx-ack input" }, { wait: '#modal [data-act="confirm-space-resolve"]:not([disabled])' }], { widths: [1360] }),
    res("space-res-resolve-theirs", [...list, { click: '#page .sx-ccard [data-keep="theirs"][data-id="share-resources/prompts/review.md"]' }, { wait: '#modal[open] [data-dialog="space-resolve"]' }], { widths: [1360] }),
    res("space-res-resolved", [...list, { click: '#page .sx-ccard [data-keep="theirs"][data-id="share-resources/prompts/review.md"]' }, { wait: '#modal[open] [data-dialog="space-resolve"]' }, { click: '#modal [data-act="confirm-space-resolve"]' }, { wait: '#page .sx-ccards:not(:has(.sx-ccard:nth-child(2)))' }], { widths: [1360] }),
    res("space-res-resolve-error", [...list, { click: '#page .sx-ccard [data-keep="mine"][data-id="share-resources/prompts/review.md"]' }, { wait: '#modal[open] [data-dialog="space-resolve"]' }, { click: '#modal [data-act="confirm-space-resolve"]' }, { wait: "#modal-error:not([hidden])" }], { widths: [1360], resMode: "resolve-fail" }),
    res("space-res-diff-error", [...sync, { click: '#page .sx-banner [data-act="space-conflicts"]' }, { wait: "#page .sx-ccard .sx-error-inline" }, { click: '#page .sx-ccard [data-act="space-conflict-diff"]' }, { wait: "#page .sx-diff-state.is-error" }], { widths: [1360], resMode: "conflict-fail" }),
    res("space-res-save-error", [{ click: '#page .sx-editor [type="submit"]' }, { wait: "#page .sx-editor-error" }], { widths: [1360], resMode: "save-fail" }),
    // Thai mode (Settings > Language): issues, resources editor, conflict list, diff + rules confirm, Space board.
    iss("space-issues-th", [], { widths: [1360, 840], lang: "th" }),
    res("space-res-th", sync, { widths: [1360], lang: "th" }),
    res("space-res-conflicts-th", list, { widths: [1360], lang: "th" }),
    res("space-res-resolve-rules-th", [...diff("rules/AGENTS.md"), { click: '#page .sx-diff-foot [data-keep="mine"]' }, { wait: "#modal[open] .sx-ack" }], { widths: [1360], lang: "th" }),
    { name: "space-board-th", kind: "space", widths: [1360], view: space("c-board"), lang: "th", steps: [{ wait: "#page .bd" }] },
    res("space-res-new-error", [{ focus: '#page .sx-newfile input[name="name"]' }, { type: "notes.md" }, { click: '#page .sx-newfile [type="submit"]' }, { wait: "#page .sx-newfile .sx-error" }], { widths: [1360], resMode: "save-fail" }),
  ];
}

// Hand work to agents (agent-work.js): issue Work section + close offer, Start work, Assign
// dialog, Mine, Space board From issue chips + card assignee, Local board Ask an agent.
function agentWorkViews() {
  const iss = (name, steps, extra = {}) => ({ name, kind: "space", view: space("c-issues"), workMode: "linked", steps: [{ wait: "#page .sx-issues" }, ...steps], ...extra });
  const sb = (name, steps, extra = {}) => ({ name, kind: "space", view: space("c-board"), workMode: "linked", steps: [{ wait: "#page .bd" }, ...steps], ...extra });
  const lb = (name, steps, extra = {}) => ({ name, kind: "local", view: { view: "board", workspaceId: "ws1" }, steps: [{ click: '#nav [data-view="board"]' }, { wait: 'body[data-screen="board"] #page .bd' }, ...steps], ...extra });
  const two = { widths: [1360, 840] };
  const assign = [{ click: '#page .sx-irow[data-id="i2"]' }, { click: '#page .aw-work [data-act="aw-assign"]' }, { wait: '#modal[open] form[data-form="aw-assign"] .aw-reach[data-reach="yes"]' }];
  return [
    iss("work-issue-done", [{ click: '#page .sx-irow[data-id="i1"]' }, { wait: "#page .aw-offer" }], two),
    iss("work-issue-start", [{ click: '#page .sx-irow[data-id="i2"]' }, { wait: '#page .aw-work [data-act="aw-start"]' }], { widths: [1360] }),
    iss("work-issue-started", [{ click: '#page .sx-irow[data-id="i2"]' }, { click: '#page .aw-work [data-act="aw-start"]' }, { wait: '#page .aw-work [data-act="aw-open-card"]' }], { widths: [1360] }),
    iss("work-issue-assign", assign, two),
    iss("work-issue-assign-picked", [...assign, { click: '#modal .aw-opt input[value="agent:b3"]' }, { wait: '#modal .aw-opt input[value="agent:b3"]:checked' }], { widths: [1360] }),
    iss("work-issue-mine", [{ click: '#page [data-act="aw-mine"]' }, { wait: '#page [data-act="aw-mine"][aria-pressed="true"]' }], { widths: [1360] }),
    sb("work-board-links", [{ wait: "#page .aw-chip.is-offer" }], two),
    sb("work-board-mine", [{ click: '#page [data-act="board-filter"][data-filter="mine"]' }, { wait: '#page [data-filter="mine"][aria-pressed="true"]' }], { widths: [1360] }),
    sb("work-card-assign", [{ click: '#page .bd-card[data-id="b2"] [data-act="aw-assign"]' }, { wait: '#modal[open] form[data-form="aw-assign"][data-kind="card"]' }], { widths: [1360] }),
    lb("work-ask-new", [{ click: '#page .bd-card[data-id="t2"] [data-act="aw-ask"]' }, { wait: '#modal[open] form[data-form="aw-ask"][data-mode="new"]' }], two),
    lb("work-ask-existing", [{ click: '#page .bd-card[data-id="t2"] [data-act="aw-ask"]' }, { wait: '#modal[open] form[data-form="aw-ask"]' }, { click: '#modal [data-act="aw-ask-tab"][data-id="existing"]' }, { wait: '#modal[open] form[data-form="aw-ask"][data-mode="existing"]' }], { widths: [1360] }),
    iss("work-issue-done-th", [{ click: '#page .sx-irow[data-id="i1"]' }, { wait: "#page .aw-offer" }], { widths: [1360], lang: "th" }),
    iss("work-issue-assign-th", assign, { widths: [1360], lang: "th" }),
    sb("work-board-links-th", [{ wait: "#page .aw-chip.is-offer" }], { widths: [1360], lang: "th" }),
    lb("work-ask-new-th", [{ click: '#page .bd-card[data-id="t2"] [data-act="aw-ask"]' }, { wait: '#modal[open] form[data-form="aw-ask"]' }], { widths: [1360], lang: "th" }),
    // Codex runs in Century's terminal by default; "no terminal (approvals as cards)" shows for Codex only.
    lb("work-ask-codex", [{ click: '#page .bd-card[data-id="t2"] [data-act="aw-ask"]' }, { wait: '#modal[open] form[data-form="aw-ask"]' }, { eval: pickCodex("aw-ask") }, { wait: '#modal [data-codex-only]:not([hidden])' }], two),
    lb("work-ask-codex-th", [{ click: '#page .bd-card[data-id="t2"] [data-act="aw-ask"]' }, { wait: '#modal[open] form[data-form="aw-ask"]' }, { eval: pickCodex("aw-ask") }, { wait: '#modal [data-codex-only]:not([hidden])' }], { widths: [1360], lang: "th" }),
    ...["", "-th"].map((th) => ({ name: "new-session-codex" + th, kind: "local", widths: th ? [1360] : [1360, 840], ...(th ? { lang: "th" } : {}), view: { view: "desk", workspaceId: "ws1" },
      steps: [{ click: ".rail-tools .rail-start" }, { wait: '#modal[open] form[data-form="session"]' }, { eval: pickCodex("session") }, { wait: "#modal .codex-run:not([hidden])" }] })),
  ];
}

/** Step script: choose Codex in a dialog form's Tool select, as a user would (a change event). */
function pickCodex(form) {
  return `(() => { const el = document.querySelector('#modal form[data-form="${form}"] select[name="provider"]'); if (!el) return false; el.value = "Codex"; el.dispatchEvent(new Event("change", { bubbles: true })); return el.value === "Codex"; })()`;
}

function boardViews() {
  const local = { view: "board", workspaceId: "ws1" };
  const open = [{ click: '#nav [data-view="board"]' }, { wait: 'body[data-screen="board"] #page .bd' }];
  const lb = (name, steps, extra = {}) => ({ name, kind: "local", widths: [1360, 840], view: local, steps: [...open, ...steps], ...extra });
  const sb = (name, steps, extra = {}) => ({ name, kind: "space", widths: [1360, 840], view: space("c-board"), steps, ...extra });
  const t2 = '#page .bd-card[data-id="t2"]', prog = '#page .bd-col[data-stage="in_progress"] .bd-col-h';
  const b1 = '#page .bd-card[data-id="b1"]', b2 = '#page .bd-card[data-id="b2"]', sprog = '#page .bd-col[data-stage="in_progress"] .bd-col-h';
  const card = (sel) => sel.replace("#page ", "#page .bd-board ");
  return [
    lb("board-drag", [{ wait: t2 }, { drag: { from: t2, to: prog, dy: 60, hold: true } }, { wait: '.bd-card.lifted' }]),
    lb("board-drop", [{ wait: t2 }, { drag: { from: t2, to: prog, dy: 60 } }, { wait: '.bd-toast.ok [data-bd-undo]' }, { wait: '#page .bd-col[data-stage="in_progress"] .bd-card[data-id="t2"].just-moved' }]),
    lb("board-undo", [{ wait: t2 }, { drag: { from: t2, to: prog, dy: 60 } }, { wait: '.bd-toast.ok [data-bd-undo]' }, { click: '.bd-toast [data-bd-undo]' }, { wait: '#page .bd-col[data-stage="todo"] .bd-card[data-id="t2"]' }, { wait: '.bd-toast.ok:not(:has([data-bd-undo]))' }]),
    lb("board-updating", [{ wait: t2 }, { drag: { from: t2, to: prog, dy: 60 } }, { wait: '#page .bd-card.updating[data-id="t2"]' }], { moveMode: "hang" }),
    lb("board-error", [{ wait: t2 }, { drag: { from: t2, to: prog, dy: 60 } }, { wait: '.bd-toast.err [data-bd-retry]' }, { wait: '#page .bd-col[data-stage="todo"] .bd-card.move-failed[data-id="t2"]' }], { moveMode: "fail" }),
    lb("board-move-menu", [{ focus: card(t2) }, { press: "m" }, { wait: ".bd-move-menu [data-move-to]:focus" }], { keepFocus: true }),
    lb("board-keyboard-move", [{ focus: card(t2) }, { press: "Alt+ArrowRight" }, { wait: '#page .bd-col[data-stage="in_progress"] .bd-card[data-id="t2"]:focus' }], { keepFocus: true }),
    // In-column order on a relay that stores it: drag b2 above b1 in Open, undo, and Alt+Up.
    sb("space-board-reorder-drag", [{ wait: b2 }, { drag: { from: b2, to: b1, dy: -10, hold: true } }, { wait: '#page .bd-col[data-stage="open"] .bd-drop-line + .bd-card[data-id="b1"]' }], { detailMode: "ordered" }),
    sb("space-board-reorder-drop", [{ wait: b2 }, { drag: { from: b2, to: b1, dy: -10 } }, { wait: '.bd-toast.ok [data-bd-undo]' }, { wait: '#page .bd-col[data-stage="open"] .bd-cards > .bd-card:first-child[data-id="b2"].just-moved' }], { detailMode: "ordered" }),
    sb("space-board-reorder-undo", [{ wait: b2 }, { drag: { from: b2, to: b1, dy: -10 } }, { wait: '.bd-toast.ok [data-bd-undo]' }, { click: '.bd-toast [data-bd-undo]' }, { wait: '#page .bd-col[data-stage="open"] .bd-cards > .bd-card:first-child[data-id="b1"]' }, { wait: '.bd-toast.ok:not(:has([data-bd-undo]))' }], { detailMode: "ordered" }),
    sb("space-board-keyboard-reorder", [{ focus: card(b2) }, { press: "Alt+ArrowUp" }, { wait: '#page .bd-col[data-stage="open"] .bd-cards > .bd-card:first-child[data-id="b2"]:focus' }], { keepFocus: true, detailMode: "ordered" }),
    lb("board-list", [{ click: '#page [data-act="board-layout"][data-layout="list"]' }, { wait: "#page .bd-list .board-list-row" }]),
    lb("board-empty", [{ click: '#page [data-act="board-filter"][data-filter="questions"]' }, { wait: "#page .bd-empty" }]),
    sb("space-board-drag", [{ wait: b2 }, { drag: { from: b2, to: sprog, dy: 60, hold: true } }, { wait: '.bd-card.lifted' }]),
    sb("space-board-drop", [{ wait: b2 }, { drag: { from: b2, to: sprog, dy: 60 } }, { wait: '.bd-toast.ok [data-bd-undo]' }]),
    sb("space-board-error", [{ wait: b2 }, { drag: { from: b2, to: sprog, dy: 60 } }, { wait: '.bd-toast.err' }], { moveMode: "fail" }),
    sb("space-board-list", [{ click: '#page [data-act="board-layout"][data-layout="list"]' }, { wait: "#page .bd-list" }]),
    sb("space-board-new", [{ click: '#page .bd-col[data-stage="review"] [data-act="space-board-new"]' }, { wait: '#page form[data-form="space-board-create"] input[name="title"]:focus' }]),
    { name: "space-board-loading", kind: "space", widths: [1360, 840], view: { ...space("c-board"), activeSpaceChannelKind: "board" }, detailMode: "hang", steps: [{ click: '.server-pill[data-act="select-space"][data-id="sp1"]' }, { wait: "#page .bd .bd-skel-card" }] },
    { name: "space-board-load-error", kind: "space", widths: [1360, 840], view: { ...space("c-board"), activeSpaceChannelKind: "board" }, detailMode: "fail", steps: [{ click: '.server-pill[data-act="select-space"][data-id="sp1"]' }, { wait: '#page .bd-empty.is-error' }] },
  ];
}

const WIN_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36 Edg/130.0";
const MAC_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36";
// Freeze animations and the caret so two runs of the same UI are pixel-identical.
const FREEZE_CSS = `*,*::before,*::after{animation-play-state:paused!important;animation-delay:0s!important;animation-duration:0s!important;transition:none!important;caret-color:transparent!important}`;

const MIME = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2", ".woff": "font/woff", ".ttf": "font/ttf", ".json": "application/json", ".ico": "image/x-icon" };

function serve() {
  const server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url, "http://x").pathname);
    const file = resolve(UI, "." + (path === "/" ? "/index.html" : path));
    if (!(file === UI || file.startsWith(UI + sep)) || !existsSync(file) || !statSync(file).isFile()) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { "content-type": MIME[extname(file)] || "application/octet-stream", "cache-control": "no-store" });
    res.end(readFileSync(file));
  });
  return new Promise((r) => server.listen(0, "127.0.0.1", () => r(server)));
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function shoot(browser, port, job) {
  const page = await browser.newPage();
  const errors = [];
  // App size (app-size.js): the webview's zoom is a smaller page drawn with more pixels.
  const zoom = (job.zoom || 100) / 100;
  page.on("Runtime.consoleAPICalled", (p) => { if (p.type === "error" || p.type === "warning" || p.type === "assert") errors.push(`console.${p.type}: ${p.args.map((a) => a.value ?? a.description).join(" ")}`); });
  page.on("Runtime.exceptionThrown", (p) => errors.push(`pageerror: ${p.exceptionDetails.exception?.description || p.exceptionDetails.text}`));
  page.on("Log.entryAdded", (p) => { if (p.entry.level === "error" || p.entry.level === "warning") errors.push(`log.${p.entry.level}: ${p.entry.text} ${p.entry.url || ""}`.trim()); });
  try {
    await page.send("Page.enable"); await page.send("Runtime.enable"); await page.send("Log.enable");
    await page.send("Emulation.setDeviceMetricsOverride", { width: Math.round(job.size.width / zoom), height: Math.round(job.size.height / zoom), deviceScaleFactor: 2 * zoom, mobile: false });
    await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: job.scheme }, { name: "prefers-reduced-motion", value: "reduce" }] });
    await page.send("Emulation.setUserAgentOverride", { userAgent: job.platform === "windows" ? WIN_UA : MAC_UA, platform: job.platform === "windows" ? "Win32" : "MacIntel" });
    await page.send("Emulation.setTimezoneOverride", { timezoneId: "UTC" });
    await page.send("Emulation.setLocaleOverride", { locale: "en-US" });
    await page.send("Page.addScriptToEvaluateOnNewDocument", { source: initScript(job) });
    const loaded = page.once("Page.loadEventFired");
    await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/index.html` });
    await loaded;
    if (zoom !== 1) await page.evaluate(`document.documentElement.style.setProperty("--app-zoom", "${zoom}")`);
    await page.evaluate("document.fonts.ready.then(() => true)");
    await sleep(1200);
    for (const step of job.steps || []) {
      if (step.click) {
        const ok = await page.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(step.click)}); if (!el) return false; el.click(); return true; })()`);
        if (!ok) errors.push(`step: nothing matches ${step.click}`);
      }
      if (step.focus) {
        const ok = await page.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(step.focus)}); if (!el) return false; el.focus({ focusVisible: true }); return document.activeElement === el; })()`);
        if (!ok) errors.push(`step: could not focus ${step.focus}`);
      }
      if (step.contextmenu) {
        const ok = await page.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(step.contextmenu)}); if (!el) return false; const r = el.getBoundingClientRect(); el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: r.left + 40, clientY: r.top + r.height / 2 })); return true; })()`);
        if (!ok) errors.push(`step: nothing matches ${step.contextmenu}`);
      }
      if (step.type) await page.send("Input.insertText", { text: step.type });
      if (step.eval) { const ok = await page.evaluate(step.eval); if (ok === false) errors.push(`step: eval returned false: ${step.eval.slice(0, 80)}`); }
      if (step.press) {
        // "Alt+ArrowRight", "m", "Escape": modifiers before the last "+".
        const parts = step.press.split("+"), key = parts.pop();
        const modifiers = (parts.includes("Alt") ? 1 : 0) | (parts.includes("Ctrl") ? 2 : 0) | (parts.includes("Meta") ? 4 : 0) | (parts.includes("Shift") ? 8 : 0);
        const code = key === "`" ? "Backquote" : key.length === 1 ? "Key" + key.toUpperCase() : key;
        const vk = { ArrowDown: 40, ArrowUp: 38, ArrowLeft: 37, ArrowRight: 39, Enter: 13, Home: 36, End: 35, Escape: 27, "`": 192 }[key] || (key.length === 1 ? key.toUpperCase().charCodeAt(0) : 0);
        for (const type of ["keyDown", "keyUp"]) await page.send("Input.dispatchKeyEvent", { type, key, code, modifiers, windowsVirtualKeyCode: vk });
      }
      if (step.drag) {
        // Real mouse input (Chrome turns it into pointer events): press on `from`, move in steps onto `to`,
        // release unless `hold` (the mid-drag shot).
        const at = (sel) => page.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left + Math.min(r.width / 2, 60), y: r.top + Math.min(r.height / 2, 18) }; })()`);
        const from = await at(step.drag.from), to = await at(step.drag.to);
        if (!from || !to) errors.push(`step: drag could not find ${from ? step.drag.to : step.drag.from}`);
        else {
          const mouse = (type, p, extra = {}) => page.send("Input.dispatchMouseEvent", { type, x: p.x, y: p.y, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1, ...extra });
          await mouse("mouseMoved", from, { buttons: 0, button: "none" });
          await mouse("mousePressed", from);
          const target = { x: to.x + (step.drag.dx || 0), y: to.y + (step.drag.dy || 0) };
          for (let i = 1; i <= 8; i++) { await mouse("mouseMoved", { x: from.x + (target.x - from.x) * i / 8, y: from.y + (target.y - from.y) * i / 8 }); await sleep(16); }
          if (!step.drag.hold) await mouse("mouseReleased", target);
        }
      }
      if (step.wait) {
        let found = false;
        for (let i = 0; i < 40 && !found; i++) { found = await page.evaluate(`!!document.querySelector(${JSON.stringify(step.wait)})`); if (!found) await sleep(100); }
        if (!found) errors.push(`step: timed out waiting for ${step.wait}`);
      }
      await sleep(400);
    }
    await page.evaluate(`(() => { const s = document.createElement('style'); s.id = '__visual_freeze'; s.textContent = ${JSON.stringify(FREEZE_CSS)}; document.head.append(s); ${job.keepFocus ? '' : 'document.activeElement?.blur?.();'} document.getAnimations?.().forEach(a => { try { a.finish(); } catch { a.cancel(); } }); return true; })()`);
    await sleep(300);
    const info = await page.evaluate(`({ theme: document.documentElement.dataset.theme, platform: document.documentElement.dataset.platform || '', ops: [...new Set(window.__mockLog || [])].join(',') })`);
    const { data } = await page.send("Page.captureScreenshot", { format: "png" });
    writeFileSync(join(OUT, job.file), Buffer.from(data, "base64"));
    return { file: job.file, ...info, errors };
  } catch (e) {
    return { file: job.file, errors: [...errors, `harness: ${e.message}`] };
  } finally {
    await page.close();
  }
}

function compare(baseDir, curDir) {
  const diffDir = join(curDir, "diff");
  mkdirSync(diffDir, { recursive: true });
  const files = readdirSync(curDir).filter((f) => f.endsWith(".png")).sort();
  const rows = [];
  for (const f of files) {
    const bp = join(baseDir, f);
    if (!existsSync(bp)) { rows.push({ file: f, status: "new" }); continue; }
    const r = diffPng(decodePng(readFileSync(bp)), decodePng(readFileSync(join(curDir, f))));
    if (r.diff === -1) rows.push({ file: f, status: "size-changed" });
    else if (r.diff === 0) rows.push({ file: f, status: "same", diff: 0 });
    else { writeFileSync(join(diffDir, f), encodePng(r.image)); rows.push({ file: f, status: "changed", diff: r.diff, pct: +(100 * r.diff / r.total).toFixed(3) }); }
  }
  for (const f of readdirSync(baseDir).filter((f) => f.endsWith(".png"))) if (!files.includes(f) && only(f)) rows.push({ file: f, status: "missing" });
  writeFileSync(join(curDir, "diff-report.json"), JSON.stringify(rows, null, 1));
  const bad = rows.filter((r) => r.status !== "same");
  for (const r of bad) console.log(`  ${r.status.padEnd(12)} ${r.file}${r.diff ? `  ${r.diff} px (${r.pct}%)` : ""}`);
  console.log(`pixel diff vs ${baseDir}: ${rows.length - bad.length}/${rows.length} identical, ${bad.length} different${bad.length ? ` (diff images in ${diffDir})` : ""}`);
  return bad.length;
}

async function main() {
  if (args[0] === "--compare") { process.exit(compare(resolve(args[1]), resolve(args[2])) ? 2 : 0); }
  mkdirSync(OUT, { recursive: true });
  const jobs = [];
  for (const v of views) for (const c of combos) for (const size of sizes) {
    const file = `${v.name}--${c.tag}-${size.width}x${size.height}.png`;
    if (v.minWidth && size.width < v.minWidth) continue;
    if (v.onlyPlatform && v.onlyPlatform !== c.platform) continue;
    if (v.tags && !v.tags.includes(c.tag)) continue;
    if (v.widths && !v.widths.includes(size.width)) continue;
    if (only(file)) jobs.push({ ...v, ...c, size, file });
  }
  const server = await serve();
  const browser = await launch();
  const report = [];
  try {
    const queue = [...jobs];
    await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
      for (let job; (job = queue.shift());) report.push(await shoot(browser, server.address().port, job));
    }));
  } finally {
    await browser.close();
    server.close();
  }
  report.sort((a, b) => a.file.localeCompare(b.file));
  writeFileSync(join(OUT, "report.json"), JSON.stringify(report, null, 1));
  const withErrors = report.filter((r) => r.errors.length);
  for (const r of withErrors) console.log(`  ERRORS ${r.file}\n    ${r.errors.join("\n    ")}`);
  console.log(`${report.length} screenshots in ${OUT}; ${withErrors.length} with console/page errors (${report.reduce((n, r) => n + r.errors.length, 0)} total)`);
  let code = withErrors.length ? 1 : 0;
  if (BASELINE) { if (compare(BASELINE, OUT)) code = code || 2; }
  process.exit(code);
}

main().catch((e) => { console.error(e.message); process.exit(1); });

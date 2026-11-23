import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { insightPreferences, insightsPage, quotaStrip, quotasPopover, handleInsightAction } from "../ui/insights.js";

const hour=3_600_000, now=new Date(2026,10,21,15,19).getTime();
const state={workspaceId:"a",insightNow:now,view:"quotas",data:{workspaces:[{id:"a",name:"A & B"},{id:"b",name:"Separate"}],sessions:[
  {workspaceId:"a",id:"first",name:"CLI one",provider:"Codex"},{workspaceId:"a",id:"other",name:"Peer local",provider:"Claude",mode:"linked"},
  {workspaceId:"a",id:"grok",name:"Local Grok",provider:"Grok",mode:"native"},
  {workspaceId:"b",id:"foreign",name:"Never expose",provider:"Codex"}
]}, insights:{workspaceId:"a",accounts:[
  {sessionId:"first",label:"Limit <trusted?>",provider:"Codex",observedAt:now-hour,windows:[
    {label:"Weekly",usedPercent:95,windowMinutes:10080,observedAt:now-hour,resetsAt:now+48*hour},{label:"Old",usedPercent:0,resetsAt:now-hour},
    {label:"Unknown",usedPercent:null,resetsAt:null}]},
  {sessionId:"foreign",label:"Never expose",windows:[]}
],usage:[
  {at:now-15*60_000,sessionId:"first",model:"model-1",provider:"Codex",input:100,cachedInput:20,output:40,reasoningOutput:12,costUsd:0},
  {at:now-2*hour,sessionId:"first",model:"model-1",provider:"Codex",input:70,cachedInput:10,output:30,reasoningOutput:11,costUsd:null},
  {at:now-1*hour,sessionId:"other",model:"model-two",provider:"Claude",input:500,cachedInput:null,output:null,costUsd:null},
  {at:now-26*hour,sessionId:"first",model:"model-1",provider:"Codex",input:300,cachedInput:0,output:700,costUsd:1},
  {at:now+hour,sessionId:"first",model:"future",provider:"Codex",input:99999,output:99999,costUsd:5002},
  {at:now-hour,sessionId:"foreign",model:"Never expose",provider:"Codex",input:50000,output:30000,costUsd:941}
]}};
const click=(action,id,extras={})=>handleInsightAction(state,{dataset:{act:"insight-"+action,id},...extras});
const change=(name,value)=>handleInsightAction(state,{dataset:{change:"insight-"+name},value});
const total=html=>html.match(/<div class="ix-total"><span>.*?<\/span><strong>(.*?)<\/strong>/)?.[1];
const store=new Map();
globalThis.localStorage={getItem:key=>store.get(key)??null,setItem:(key,value)=>store.set(key,value)};

const strip=quotaStrip(state);
assert.match(strip,/quota-popover/);
assert.match(strip,/5% left/);
assert.doesNotMatch(strip,/Never expose|100% left|<trusted\?>/);
assert.match(quotasPopover(state),/Window ended/);
assert.match(quotasPopover(state),/This session has no quota report/);
let html=insightsPage(state);
assert.match(html,/Limit &lt;trusted\?&gt;/);
assert.equal((html.match(/data-act="insight-reset"/g)||[]).length,1);
assert.doesNotMatch(html,/Never expose/);
assert.ok(!click("use-session","first"));
assert.ok(!click("example-next","first"));
assert.match(html,/class="ix-account-grid"/);
assert.doesNotMatch(html,/class="ix-orbit-stage"|data-face="details"/);
assert.ok(click("quota-view","map"));
html=insightsPage(state);
assert.equal((html.match(/class="ix-orbit-node /g)||[]).length,3);
assert.match(html,/lowest remaining window 5%/);
assert.ok(!click("account","foreign"));assert.ok(!click("flip","foreign"));assert.ok(!click("reset","bogus"));
assert.ok(click("flip","first"));
html=insightsPage(state);assert.match(html,/data-face="details"/);assert.match(html,/Window length<\/dt><dd>7 days/);
assert.match(html,/Last reported use<\/dt><dd>95%/);assert.doesNotMatch(html,/100% left/);
assert.ok(click("account","other"));html=insightsPage(state);
assert.match(html,/Peer local, current allowance unavailable/);
assert.match(html,/data-account="other"><button[^>]*aria-pressed="true"/);
assert.match(html,/Peer local<\/strong> · No reset time reported/);
assert.ok(click("flip","other"));assert.match(insightsPage(state),/Connection<\/dt><dd>Linked/);
assert.ok(click("reset",JSON.stringify(["first",0,now+48*hour])));
assert.equal(insightPreferences(state).selectedAccount,"first");
assert.ok(click("reset-row","first"));assert.match(insightsPage(state),/lowest remaining window 5%/);
assert.ok(click("flip","first"));assert.match(insightsPage(state),/data-face="overview"/);
const many=structuredClone(state);
many.data.sessions.push(...Array.from({length:9},(_,i)=>({workspaceId:"a",id:"extra-"+i,provider:"Codex",name:"Session "+i})));
assert.equal((insightsPage(many).match(/class="ix-orbit-node /g)||[]).length,6);
assert.ok(handleInsightAction(many,{dataset:{change:"insight-account"},value:"extra-8"}));
assert.match(insightsPage(many),/data-focus="map" data-id="extra-8" aria-pressed="true"/);
assert.doesNotMatch(insightsPage(many),/data-focus="map" data-id="first"/);
const exhausted=structuredClone(state);
exhausted.insights.accounts[0].windows[0].usedPercent=100;
assert.match(insightsPage(exhausted),/lowest remaining window 0%/);
assert.ok(click("quota-view","cards"));assert.match(insightsPage(state),/class="ix-account-grid"/);

state.view="tokens";
html=insightsPage(state);
assert.equal(total(html),"240");
assert.match(html,/3 usage reports · 2 with a token total/);
assert.match(html,/data-act="usage-import-session" data-id="other"/);
assert.match(html,/data-act="usage-import-session" data-id="grok"/);
assert.match(html,/11% of measured input|18% of measured input/);
assert.equal((html.match(/class="ix-bucket/g)||[]).length,24);
assert.doesNotMatch(html,/Never expose|value="future"/);
assert.ok(click("range","week"));assert.equal(total(insightsPage(state)),"1.24K");
assert.ok(click("chart","area"));assert.match(insightsPage(state),/ix-area-line|ix-area-point/);
assert.ok(change("session","other"));assert.equal(total(insightsPage(state)),"—");
change("session","");click("range","day");
const key=JSON.stringify(["Codex","model-1"]);
change("model",key);
assert.match(insightsPage(state),/2 usage reports/);
const at=Math.floor((now-2*hour)/hour)*hour;
assert.ok(click("bucket",String(at)));assert.match(insightsPage(state),/Selected period/);
assert.ok(click("clear",""));assert.equal(insightPreferences(state).bucket,"");

state.view="costs";
assert.match(total(insightsPage(state)),/0\.00/);
assert.match(insightsPage(state),/2 usage reports · 1 with a cost/);
assert.ok(!Object.keys(insightPreferences(state).rates).length);
const fakeEditor=(values)=>({querySelector:query=>{
  const name=query.match(/name="([^"]+)"/)[1],raw=values[name];
  return {value:String(raw??""),valueAsNumber:raw??NaN,reportValidity(){}};
}});
const incomplete=fakeEditor({input:2,cachedInput:1});
click("rate-save",key,{closest:()=>incomplete});
assert.equal(Object.keys(insightPreferences(state).rates).length,0);
const editor=fakeEditor({input:1000,cachedInput:200,output:5000});
click("rate-save",key,{closest:()=>editor});
assert.match(total(insightsPage(state)),/0\.21/);
assert.match(insightsPage(state),/1 local estimate/);
assert.match(insightsPage(state),/estimated cache savings/);
assert.ok(store.get("century-model-rates-v1:a"));
state.insights.usage[1].cacheWriteInput=12;
assert.match(insightsPage(state),/1 with a cost/);
click("rate-save",key,{closest:()=>fakeEditor({input:1000,cachedInput:200,output:5000,cacheWriteInput:9000})});
assert.match(total(insightsPage(state)),/0\.31/);
click("rate-remove",key);
assert.match(insightsPage(state),/1 with a cost/);

click("source","example");
state.view="quotas";html=insightsPage(state);
assert.match(html,/Illustrative data/);
assert.doesNotMatch(html,/data-act="insight-use-session"/);
assert.equal((html.match(/data-act="insight-reset"/g)||[]).length,6);
assert.ok(click("example-next","example-codex"));assert.match(insightsPage(state),/Selected in example/);
assert.match(quotaStrip(state),/Example quotas/);
state.view="desk";assert.doesNotMatch(quotaStrip(state),/Example quotas|example-codex/i);
state.view="costs";assert.match(insightsPage(state),/ix-heat-grid/);
assert.notEqual(total(insightsPage(state)),"—");
click("range","week");assert.doesNotMatch(insightsPage(state),/vs previous 7 days/);
state.view="tokens";assert.doesNotMatch(insightsPage(state),/usage-import-session/);
state.workspaceId="b";state.view="tokens";
assert.equal(total(insightsPage(state)),"—");
assert.equal(insightPreferences(state).example,false);
assert.match(quotasPopover(state),/no quota report/);

// Test Low-Quota Threshold Alert Banner & 1-Click CSV/Markdown Export
const { buildInsightsReport } = await import("../ui/insights.js");
const liveQuotaState = {
  view: "quotas",
  workspaceId: "real",
  insightNow: now,
  data: { workspaces: [{ id: "real", name: "App" }] },
  localInsights: {
    tools: [{ provider: "Agy", installed: true }],
    sessions: [{ id: "local-agy", provider: "Agy", name: "Agy · this PC", mode: "native" }],
    accounts: [],
    usage: [
      { sessionId: "local-agy", provider: "Agy", model: "claude-opus-4-6", at: now - 3600_000, input: 100000, cachedInput: 80000, output: 10000, reasoningOutput: 2000, totalTokens: 110000, costUsd: 1.45, costEstimated: true },
    ],
  },
  liveQuotas: {
    fetchedAt: now,
    accounts: [
      {
        id: "agy-low",
        provider: "Agy",
        label: "antigravity-trade@gmail.com.json",
        plan: "Pro",
        status: "ok",
        groups: [
          { title: "GEMINI MODELS", rows: [{ label: "5-hour limit", remainingPercent: 14, resetAtMs: now + 7200_000 }] },
        ],
      },
      {
        id: "agy-healthy",
        provider: "Agy",
        label: "antigravity-travel@gmail.com.json",
        plan: "Pro",
        status: "ok",
        groups: [
          { title: "GEMINI MODELS", rows: [{ label: "5-hour limit", remainingPercent: 100, resetAtMs: now + 7200_000 }] },
        ],
      },
    ],
  },
};
const liveQuotasHtml = insightsPage(liveQuotaState);
assert.match(liveQuotasHtml, /Quota Threshold Alert/);
assert.match(liveQuotasHtml, /14% remaining/);
assert.match(liveQuotasHtml, /Recommended healthy accounts:[\s\S]*antigravity-travel@gmail\.com\.json/);
assert.match(quotaStrip(liveQuotaState), /⚠ 1 low/);

const mdReport = buildInsightsReport({ ...liveQuotaState, view: "tokens" }, "md");
assert.match(mdReport, /# Century Usage & Cost Report/);
assert.match(mdReport, /\*\*Agy\*\*/);
const csvReport = buildInsightsReport({ ...liveQuotaState, view: "costs" }, "csv");
assert.match(csvReport, /"Provider","Turns","Input Tokens"/);
assert.match(csvReport, /"Agy","1","100000"/);

console.log("PASS scoped quota windows and resets, partial/zero/unknown measurements, token subsets, interactive ranges and segments, validated project rates, filters, and opt-in example isolation");

// Optional real-browser coverage via the same local CDP adapter as composer-shortcuts.
const browserFlag=process.argv.indexOf("--browser");
if(browserFlag!==-1) {
  const {Browser}=await import(pathToFileURL(resolve(process.argv[browserFlag+1])));
  const browser=await Browser.launch({width:840,height:570});
  try {
    const page=await browser.newPage({width:840,height:570,reducedMotion:true});
    const moduleUrl=source=>"data:text/javascript;base64,"+Buffer.from(source).toString("base64");
    const local=path=>readFile(new URL("../ui/"+path,import.meta.url),"utf8");
    const [visuals,insights,css]=await Promise.all([local("visuals.js"),local("insights.js"),local("insights.css")]);
    const project={...many,insightControls:undefined};
    await page.eval(async({url,css,project})=>{
      document.body.innerHTML='<main id="preview"></main>';
      document.documentElement.dataset.motion="on";
      const style=document.createElement("style");
      style.textContent=":root{--text:#21232a;--soft:#4b4e58;--muted:#535863;--focus:#566cdb;--line:#dadadd;--surface:#fff;--inset:#f5f3ef;--desk-paper:#fff;--desk-mark:#46647e;--desk-action:#a14c2a} :root[data-theme=dark]{--text:#eceef2;--soft:#bfc4ce;--muted:#a7aebb;--line:#3a3d48;--surface:#26282f;--inset:#20232a;--desk-paper:#26282f;--desk-mark:#9bc3e2;--desk-action:#ecaa88; background:#191b20}body{padding:9px;font:14px system-ui;color:var(--text)}button{font:inherit;background:none;border:0;cursor:pointer;color:inherit}"+css;
      document.head.append(style);
      const api=await import(url),main=document.getElementById("preview");
      const render=()=>{main.innerHTML=api.insightsPage(project);};
      for(const event of ["click","change"]) main.addEventListener(event,e=>{
        const button=e.target.closest("[data-act],[data-change]");
        if(button && api.handleInsightAction(project,button)) {
          const locator=Object.entries(button.dataset).map(([key,value])=>'[data-'+key+'="'+CSS.escape(value)+'"]').join("");
          render();main.querySelector(locator)?.focus({preventScroll:true});
        }
      });
      render();
    },{url:moduleUrl(insights.replace('"./visuals.js"',JSON.stringify(moduleUrl(visuals)))),css,project});
    const enter=async(selector)=>{
      await page.eval(selector=>document.querySelector(selector).focus(),selector);
      const key={key:"Enter",code:"Enter",windowsVirtualKeyCode:13};
      await page.send("Input.dispatchKeyEvent",{type:"keyDown",...key,text:"\r",unmodifiedText:"\r"});
      await page.send("Input.dispatchKeyEvent",{type:"keyUp",...key});
    };
    await enter('[data-act="insight-quota-view"][data-id="map"]');
    await enter('[data-focus="map"][data-id="other"]');
    assert.equal(await page.eval(()=>document.querySelector(".ix-orbit-dial strong").textContent),"—");
    await enter('[data-act="insight-flip"][data-id="other"]');
    assert.ok(await page.eval(()=>document.querySelector(".ix-card-details").textContent.includes("Linked")));
    assert.equal(await page.eval(()=>getComputedStyle(document.querySelector(".ix-card-face")).animationName),"none");
    await enter('[data-act="insight-reset-row"]');
    await page.eval(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done(true)))));
    assert.equal(await page.eval(()=>document.activeElement.id),"ix-reset-row-other");
    await enter('[data-act="insight-reset"]');
    assert.equal(await page.eval(()=>document.querySelector(".ix-orbit-dial strong").textContent),"5%");
    for(const [width,theme] of [[840,"light"],[368,"dark"]]) {
      await page.setViewport({width,height:570,dsf:1,mobile:false});
      const geometry=await page.eval(theme=>{
        document.documentElement.dataset.theme=theme;
        const stage=document.querySelector(".ix-orbit-stage").getBoundingClientRect();
        const nodes=[...document.querySelectorAll(".ix-orbit-node")].map(el=>el.getBoundingClientRect());
        return {overflow:document.documentElement.scrollWidth>innerWidth,
          inside:nodes.every(r=>r.left>=stage.left && r.right<=stage.right && r.top>=stage.top && r.bottom<=stage.bottom),
          overlap:nodes.some((r,i)=>nodes.slice(i+1).some(s=>s.left<r.right && s.right>r.left && s.top<r.bottom && s.bottom>r.top))};
      },theme);
      assert.deepEqual(geometry,{overflow:false,inside:true,overlap:false});
    }
    assert.deepEqual(page.consoleErrors,[]);
    console.log("PASS real keyboard map selection, card faces, linked reset focus, reduced motion and responsive map geometry");
  } finally {await browser.close();}
}

import { avatar, esc, icon } from "./visuals.js";

const IS_MAC = typeof navigator !== "undefined" && /Mac/i.test(navigator.platform || navigator.userAgent || "");
const THIS_MACHINE = IS_MAC ? "This Mac" : "This PC";
const THIS_MACHINE_LOWER = IS_MAC ? "this Mac" : "this PC";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const PAGES = ["quotas", "costs", "tokens"];
const pageNames = { quotas:"Quotas", costs:"Costs", tokens:"Tokens" };
const integer = new Intl.NumberFormat(undefined, { maximumFractionDigits:0 });
const compact = new Intl.NumberFormat(undefined, { notation:"compact", maximumFractionDigits:2 });
const shortDate = new Intl.DateTimeFormat(undefined, { month:"short", day:"numeric" });
const clock = new Intl.DateTimeFormat(undefined, { hour:"numeric", minute:"2-digit" });
const dayName = new Intl.DateTimeFormat(undefined, { weekday:"short" });
const moment = new Intl.DateTimeFormat(undefined, { month:"short", day:"numeric", hour:"numeric", minute:"2-digit" });
const measured = value => typeof value === "number" && Number.isFinite(value) && value >= 0;
const timestamp = value => measured(value) && value > 0 && value < 8.64e15;
const nowFor = state => timestamp(state.insightNow) ? state.insightNow : Date.now();
const count = (n, noun) => integer.format(n) + " " + noun + (n === 1 ? "" : "s");
const pct = value => measured(value) ? integer.format(value) + "%" : "—";
const number = value => measured(value) ? integer.format(value) : "—";
const small = value => measured(value) ? compact.format(value) : "—";
const money = value => !measured(value) ? "—" : value.toLocaleString(undefined, {
  style:"currency",currency:"USD",minimumFractionDigits:2,maximumFractionDigits:value > 0 && value < .01 ? 5 : 2
});
const stamp = value => timestamp(value) ? moment.format(value) : "Unavailable";
const modelKey = row => JSON.stringify([row.provider || "", row.model || ""]);
const rateFields = ["input", "cachedInput", "output"];
let rateFormVersion = 0;
const rateKey = workspace => "century-model-rates-v1:" + workspace;
const validRate = value => measured(value) && value <= 1e6;

function readRates(workspace) {
  try {
    const saved = JSON.parse(localStorage.getItem(rateKey(workspace)) || "{}");
    return Object.fromEntries(Object.entries(saved).filter(([, rate]) =>
      rate && rateFields.every(field => validRate(rate[field])) &&
      (rate.cacheWriteInput == null || validRate(rate.cacheWriteInput))));
  } catch { return {}; }
}

export function insightPreferences(state) {
  const workspaceId = state.workspaceId || "";
  if (state.insightControls?.workspaceId !== workspaceId) {
    state.insightControls = {
      workspaceId, example:false, sourceMode:"auto", range:"day", chart:"bar", model:"", session:"",
      bucket:"", heatKey:"", selectedReset:"", selectedAccount:"", quotaView:"cards", detailAccounts:[],
      exampleNext:"", rateModel:"", rateNotice:"",
      rates:readRates(workspaceId), rateForm:++rateFormVersion
    };
  }
  return state.insightControls;
}

const exampleSessions = [
  {id:"example-codex",name:"Codex · main",provider:"Codex", model:"Codex general"},
  {id:"example-claude",name:"Claude · studio",provider:"Claude", model:"Claude studio"},
  {id:"example-grok",name:"Grok · local",provider:"Grok", model:"Grok code"}
];
let cachedExample;
function exampleData(now) {
  const hour = Math.floor(now / HOUR) * HOUR;
  if (cachedExample?.hour === hour) return cachedExample;
  const accounts = exampleSessions.map((s,i) => ({
    sessionId:s.id, provider:s.provider, label:s.name, observedAt:hour - 4 * 60_000,
    windows:[
      {label:"5-hour window",usedPercent:[48,19,61][i],windowMinutes:300,resetsAt:hour + [3,2,4][i] * HOUR},
      {label:"Weekly",usedPercent:[93,46,26][i],windowMinutes:10080,resetsAt:hour + [34,74,126][i] * HOUR}
    ]
  }));
  const usage = [];
  for (let offset=0; offset<168; offset++) {
    for (let i=0; i<exampleSessions.length; i++) {
      const session = exampleSessions[i];
      const seed = (offset * 47 + i * 29 + 71) % 103;
      if (seed < 30 || (offset + i) % 7 === 0) continue;
      const input = 300 + seed * seed * (i + 2), cachedInput = Math.floor(input * (seed % 41) / 100);
      const output = Math.max(15, Math.floor(input * (18 + i * 4) / 100));
      usage.push({at:hour - offset*HOUR - (i+1)*73_000, sessionId:session.id, provider:session.provider,
        model:session.model, input,cachedInput,output,reasoningOutput:Math.floor(output * .16),
        costUsd:((input - cachedInput) * 3 + cachedInput * .6 + output * 9) / 1e6});
    }
  }
  cachedExample = { hour, accounts, usage, sessions:exampleSessions };
  return cachedExample;
}

function effectiveSourceMode(state, prefs) {
  if (prefs.example || prefs.sourceMode === "example") return "example";
  const hasLocal = Boolean(state.localInsights && Array.isArray(state.localInsights.tools));
  if (prefs.sourceMode === "project" || !hasLocal) return "project";
  if (prefs.sourceMode === "local") return "local";
  const sessions = (state.data?.sessions || []).filter(s => s.workspaceId === state.workspaceId);
  const lookup = new Set(sessions.map(s => s.id));
  const active = state.insights;
  const matchesWorkspace = active && (!active.workspaceId || active.workspaceId === state.workspaceId);
  const projectHasUsage = matchesWorkspace && (
    (active.usage || []).some(item => lookup.has(item.sessionId)) ||
    (active.accounts || []).some(item => lookup.has(item.sessionId))
  );
  return projectHasUsage ? "project" : "local";
}

function source(state, includeUsage=false) {
  const prefs = insightPreferences(state);
  const mode = effectiveSourceMode(state, prefs);
  if (mode === "example" && PAGES.includes(state.view)) return { ...exampleData(nowFor(state)), example:true, local:false };
  if (mode === "local" && state.localInsights) {
    const loc = state.localInsights;
    return {
      sessions: Array.isArray(loc.sessions) ? loc.sessions : [],
      accounts: Array.isArray(loc.accounts) ? loc.accounts : [],
      usage: includeUsage && Array.isArray(loc.usage) ? loc.usage : [],
      tools: Array.isArray(loc.tools) ? loc.tools : [],
      scannedAt: loc.scannedAt || null,
      example: false,
      local: true,
    };
  }
  const sessions = (state.data?.sessions || []).filter(s => s.workspaceId === state.workspaceId);
  const lookup = new Set(sessions.map(s => s.id));
  const active = state.insights;
  const matchesWorkspace = active && (!active.workspaceId || active.workspaceId === state.workspaceId);
  const relevant = rows => Array.isArray(rows) ? rows.filter(item => lookup.has(item.sessionId)) : [];
  return {sessions, accounts:matchesWorkspace ? relevant(active.accounts) : [],
    usage:includeUsage && matchesWorkspace ? relevant(active.usage) : [], example:false, local:false};
}

function projectLabel(state) {
  return state.data?.workspaces?.find(row => row.id === state.workspaceId)?.name || "Workspace";
}
function control(action, value, label, selected, cls="ix-segment") {
  return '<button type="button" class="'+cls+'" data-act="insight-'+action+'" data-id="'+esc(value)+
    '" aria-pressed="'+(value===selected)+'">'+esc(label)+'</button>';
}
function nav(view,label,cls="ix-nav") {
  return '<button type="button" class="'+cls+'" data-act="nav" data-view="'+view+'">'+label+'</button>';
}
function modeButtons(state, prefs) {
  const hasLocal = Boolean(state.localInsights && Array.isArray(state.localInsights.tools));
  const current = effectiveSourceMode(state, prefs);
  const refresh = current === "local" && state.view !== "quotas"
    ? '<button type="button" class="button compact ix-refresh" data-act="insight-refresh-local" title="Re-scan local CLI logs">' + icon("refresh", 13) + 'Refresh</button>'
    : "";
  const canExport = state.view === "tokens" || state.view === "costs";
  const exports = canExport
    ? '<button type="button" class="button compact ix-export" data-act="insight-export-csv" title="Export usage and cost report as CSV">' + icon("list", 13) + 'Export CSV</button>' +
      '<button type="button" class="button compact ix-export" data-act="insight-export-md" title="Export usage and cost report as Markdown">' + icon("copy", 13) + 'Export MD</button>'
    : "";
  return '<div class="ix-head-controls">' + exports + refresh + '<div class="ix-source-switch" role="group" aria-label="Data source">'+
    (hasLocal ? control("source","local",THIS_MACHINE,current) : "") +
    control("source","project","Project data",current)+
    control("source","example","Example data",current)+'</div></div>';
}
function periodStart(now,offset) {
  const date = new Date(now);
  return new Date(date.getFullYear(),date.getMonth(),date.getDate()+offset).getTime();
}
function hourKey(at) {
  const d = new Date(at);
  return [d.getFullYear(),d.getMonth()+1,d.getDate(),d.getHours()].join("/");
}
function remaining(window, now) {
  if (!measured(window.usedPercent) || window.usedPercent > 100) return null;
  if (timestamp(window.resetsAt) && window.resetsAt <= now) return null;
  return 100 - window.usedPercent;
}
function tightest(account, now) {
  const reported = account.windows.map(w => remaining(w,now)).filter(measured);
  return reported.length ? Math.min(...reported) : null;
}
function accountRows(data) {
  const reported = new Map(data.accounts.map(account=>[account.sessionId,account]));
  return data.sessions.map(session => {
    const report = reported.get(session.id);
    return { ...report,sessionId:session.id,provider:report?.provider || session.provider,
      label:report?.label || session.name || session.provider, sessionName:session.name, mode:session.mode,
      windows:Array.isArray(report?.windows) ? report.windows : [] };
  });
}
function tone(value) { return !measured(value) ? "quiet" : value<=20 ? "low" : "clear"; }
function ring(value, large=false) {
  const label = measured(value) ? "Lowest remaining quota across current windows: "+pct(value) : "Current allowance unavailable";
  return '<i '+(large?'role="img" title="'+label+'" aria-label="'+label+'"':'aria-hidden="true"')+' class="ix-ring '+tone(value)+(large?' ix-ring-large':'')+
    '" style="--ring:'+ (measured(value)?value:0)+'%">'+(large?'<span>'+pct(value)+'</span>':'')+'</i>';
}
export function quotaStrip(state) {
  const data = source(state), now = nowFor(state);
  const accounts = accountRows(data).sort((a,b)=>Number(Boolean(b.windows.length))-Number(Boolean(a.windows.length)));
  const label = data.example ? "Example quotas" : "Quotas";
  const signals = accounts.slice(0,3).map(account => {
    const left = tightest(account,now);
    return '<span class="ix-chip" title="'+esc(account.label+" · "+(measured(left)?pct(left)+" left":"No current window"))+'">'+
      ring(left)+'<span>'+esc(account.label)+'</span>'+(measured(left)&&left<=20 ? '<b>'+pct(left)+'</b>' : '')+'</span>';
  }).join("");
  const threshold = Number(state?.quotaAlertThreshold) || 20;
  const liveLow = collectLiveLowQuotas(state.liveQuotas?.accounts, now, threshold);
  const lowBadge = !data.example && liveLow.alerts.length
    ? '<span class="ix-chip ix-low-alert" title="' + esc(liveLow.alerts.map(a => `${a.label} · ${a.group} (${a.window}): ${a.pctText}`).join(" | ")) + '"><b>⚠ ' + liveLow.alerts.length + ' low</b></span>'
    : "";
  return '<button type="button" id="quota-trigger" class="ix-quota-trigger" data-act="quota-menu" aria-controls="quota-popover" aria-expanded="'+
    Boolean(state.quotaOpen)+'" aria-haspopup="dialog"><span class="ix-trigger-label">'+(signals?'':icon("activity",13))+label+
    '</span>'+lowBadge+signals+(accounts.length>3?'<small>+'+(accounts.length-3)+'</small>':'')+icon("down",12)+'</button>';
}

function windowBars(account, now, mini=false) {
  if (!account.windows.length) return '<p class="ix-quiet">This session has no quota report.</p>';
  return '<div class="ix-windows">'+account.windows.map(w => {
    const left = remaining(w,now), expired = timestamp(w.resetsAt) && w.resetsAt<=now;
    const reset = timestamp(w.resetsAt) ? (expired ? "Window ended " : "Resets ")+stamp(w.resetsAt) : "Reset time unavailable";
    const text = w.label || (measured(w.windowMinutes) ? number(w.windowMinutes) + " min" : "Reported window");
    return '<div class="ix-window '+tone(left)+'"><div><span>'+esc(text)+'</span><strong>'+pct(left)+
      (measured(left)&&!mini?' left':'')+'</strong></div><div class="ix-meter '+(!measured(left)?'is-unreported':'')+
      '" aria-hidden="true"><i style="width:'+(measured(left)?left:0)+'%"></i></div><small>'+esc(reset)+'</small></div>';
  }).join("")+'</div>';
}

export function quotasPopover(state) {
  const data=source(state), now=nowFor(state), accounts=accountRows(data);
  const subtitle = data.example ? "Example data" : data.local ? `${THIS_MACHINE} · local CLIs` : projectLabel(state);
  return '<section class="ix-pop"><header><div><h2>Quota windows</h2><p>'+esc(subtitle)+
    '</p></div><button class="ix-close" type="button" data-act="quota-menu" aria-label="Close quota details">'+icon("x",15)+
    '</button></header><div class="ix-pop-list">'+(accounts.map(account=>'<article><h3>'+
      avatar(account.provider,"tiny")+ring(tightest(account,now))+'<span>'+esc(account.label)+'</span></h3>'+windowBars(account,now,true)+'</article>').join("") ||
      '<p class="ix-quiet">Quota windows appear when a session reports a limit.</p>')+'</div>'+
    '<footer>'+nav("quotas",'View quotas and resets '+icon("right",13),"ix-link")+'</footer></section>';
}

function resetEvents(accounts, start, end) {
  const result = [];
  for (const account of accounts) for (const [idx,w] of account.windows.entries()) {
    if (!timestamp(w.resetsAt) || w.resetsAt<start || w.resetsAt>=end) continue;
    result.push({key:JSON.stringify([account.sessionId,idx,w.resetsAt]),account,window:w});
  }
  return result.sort((a,b)=>a.window.resetsAt-b.window.resetsAt);
}
function duration(minutes) {
  if (!measured(minutes) || minutes===0) return null;
  if (minutes%1440===0) return count(minutes/1440,"day");
  if (minutes%60===0) return count(minutes/60,"hour");
  return count(minutes,"minute");
}
function windowLabel(w) {
  return w.label || duration(w.windowMinutes) || "Reported window";
}
function accountDetails(account, now) {
  function pair(label,value) {
    return value ? '<div><dt>'+esc(label)+'</dt><dd>'+esc(value)+'</dd></div>' : '';
  }
  const sessionMode={managed:"Managed",native:"Terminal",linked:"Linked",sample:"Sample"}[account.mode];
  const meta=pair("Session",account.sessionName)+pair("Connection",sessionMode)+
    pair("Latest report",timestamp(account.observedAt)?stamp(account.observedAt):null);
  const windows=account.windows.map(w=>{
    const left=remaining(w,now), ended=timestamp(w.resetsAt) && w.resetsAt<=now;
    const current=measured(left)?pct(left)+" left":ended?"Window ended":"Unavailable";
    const used=measured(w.usedPercent)&&w.usedPercent<=100?pct(w.usedPercent):null;
    const facts=pair("Window length",duration(w.windowMinutes))+pair("Last reported use",used)+
      pair(ended?"Ended":"Reset time",timestamp(w.resetsAt)?stamp(w.resetsAt):null)+
      pair("Observed",timestamp(w.observedAt)?stamp(w.observedAt):null);
    return '<li><header><strong>'+esc(windowLabel(w))+'</strong><span class="'+tone(left)+'">'+current+'</span></header>'+
      (facts?'<dl>'+facts+'</dl>':'')+'</li>';
  }).join("");
  return '<div class="ix-card-details">'+(meta?'<dl>'+meta+'</dl>':'')+
    (windows?'<ul>'+windows+'</ul>':'<p class="ix-quiet">This session has no quota report.</p>')+'</div>';
}
const accountDomId=(part, id)=>"ix-"+part+"-"+encodeURIComponent(id);
function accountCard(account, data, prefs, now, highlighted) {
  const left=tightest(account,now);
  const observed = timestamp(account.observedAt) ? "Reported "+stamp(account.observedAt) : account.windows.length ? "Report time unavailable" : "No report yet";
  const detailed=prefs.detailAccounts?.includes(account.sessionId);
  const bodyId=accountDomId("quota-body",account.sessionId);
  const flip='<button type="button" class="ix-link ix-flip" data-act="insight-flip" data-id="'+esc(account.sessionId)+
    '" aria-label="'+esc((detailed?"Show overview of ":"Show quota details for ")+account.label)+'" aria-expanded="'+Boolean(detailed)+
    '" aria-controls="'+esc(bodyId)+'">'+icon("stack",13)+(detailed?"Overview":"Details")+'</button>';
  const use = data.example ?
    '<button type="button" class="ix-link" data-act="insight-example-next" aria-pressed="'+(prefs.exampleNext===account.sessionId)+'" data-id="'+esc(account.sessionId)+'">'+
      (prefs.exampleNext===account.sessionId?"Selected in example":"Preview selection")+' '+icon("right",12)+'</button>' :
    data.local ? "" :
    '<button type="button" class="ix-link" data-act="insight-use-session" data-id="'+esc(account.sessionId)+'">Use session '+icon("arrow",13)+'</button>';
  return '<article class="ix-account '+tone(left)+(highlighted?' is-linked':'')+'" data-face="'+(detailed?'details':'overview')+'"><header><span class="ix-account-title">'+
    avatar(account.provider,"small")+'<span><small>'+esc(account.provider||"Session")+'</small><h2>'+esc(account.label)+'</h2></span></span>'+ring(left,true)+'</header>'+
    '<div class="ix-card-face" id="'+esc(bodyId)+'">'+(detailed?accountDetails(account,now):windowBars(account,now))+'</div>'+
    '<footer><small>'+esc(observed)+'</small><div>'+flip+use+'</div></footer></article>';
}
function quotaSelection(accounts,events,prefs) {
  const explicit=accounts.find(account=>account.sessionId===prefs.selectedAccount);
  const event=events.find(item=>item.key===prefs.selectedReset && (!explicit || item.account===explicit)) ||
    (explicit?events.find(item=>item.account===explicit):events[0]);
  return {event,account:explicit || event?.account || accounts[0]};
}
function accountMap(accounts, data, prefs, now, selected) {
  // Keep pointer targets separated when a workspace has many sessions. Selecting
  // a reset on another page moves the map to that session's group automatically.
  const groupSize=6, selectedIndex=accounts.indexOf(selected);
  const group=Math.floor(Math.max(0,selectedIndex)/groupSize),groups=Math.ceil(accounts.length/groupSize);
  const visible=accounts.slice(group*groupSize,(group+1)*groupSize);
  const lowest=tightest(selected,now);
  const nodes=visible.map((account,i)=>{
    const angle=2*Math.PI*i/visible.length-Math.PI/2;
    const x=(50+34*Math.cos(angle)).toFixed(2), y=(50+33*Math.sin(angle)).toFixed(2);
    const left=tightest(account,now), label=account.label+(measured(left)?" · "+pct(left)+" left":" · No current reading");
    return '<button class="ix-orbit-node '+tone(left)+'" type="button" data-act="insight-account" data-focus="map" data-id="'+esc(account.sessionId)+
      '" aria-pressed="'+(account===selected)+'" aria-label="'+esc(label)+'" title="'+esc(label)+'" style="--orbit-x:'+x+'%;--orbit-y:'+y+
      '%"><span class="ix-orbit-signal">'+(measured(left)?pct(left):'—')+'</span><span class="ix-orbit-name">'+esc(account.label)+'</span></button>';
  }).join("");
  const pager=groups>1?'<label class="ix-map-pick"><span>Session</span><select data-change="insight-account" aria-label="Choose any session">'+
    accounts.map(account=>'<option value="'+esc(account.sessionId)+'"'+(account===selected?' selected':'')+'>'+esc(account.label)+'</option>').join("")+
    '</select></label>':'';
  const measuredSessions=accounts.filter(account=>measured(tightest(account,now))).length;
  return '<div class="ix-map-grid"><section class="ix-panel ix-orbit"><div class="ix-panel-head"><h2>Account map</h2><span>'+
    number(measuredSessions)+' of '+count(accounts.length,"session")+' with a reading</span></div>'+
    '<div class="ix-orbit-stage" role="group" aria-label="Choose a session to inspect">'+
    '<div class="ix-orbit-dial '+tone(lowest)+'" style="--ring:'+(measured(lowest)?lowest:0)+'%" role="img" aria-label="'+
    esc(selected.label+(measured(lowest)?", lowest remaining window "+pct(lowest):", current allowance unavailable"))+
    '"><div><strong>'+pct(lowest)+'</strong><small>Min. remaining</small></div></div>'+nodes+'</div>'+
    '<footer>'+pager+'<button type="button" class="ix-link" data-act="insight-reset-row" data-id="'+esc(selected.sessionId)+
    '" aria-controls="'+esc(accountDomId("reset-row",selected.sessionId))+'">Show reset row '+icon("down",12)+'</button></footer></section>'+
    accountCard(selected,data,prefs,now,true)+'</div>';
}
function resetsPanel(accounts,events,selection,now) {
  const start=periodStart(now,0), end=periodStart(now,7);
  const selected=selection.event;
  let body = '<p class="ix-empty-small">No upcoming reset times were reported for this week.</p>';
  if (accounts.length) {
    const byAccount=new Map();
    for(const event of events) {
      if(!byAccount.has(event.account)) byAccount.set(event.account,[]);
      byAccount.get(event.account).push(event);
    }
    const days = Array.from({length:7},(_,i)=>'<span>'+esc(dayName.format(periodStart(now,i)))+'</span>').join("");
    const lines=accounts.map(account=>{
      const hits=byAccount.get(account) || [];
      const until=selected?.account===account ? selected : hits.at(-1);
      const left=(now-start)/(end-start)*100;
      const span=until?'<i class="ix-time-span '+tone(remaining(until.window,now))+'" style="left:'+left.toFixed(2)+'%;width:'+
        ((until.window.resetsAt-now)/(end-start)*100).toFixed(2)+'%" aria-hidden="true"></i>':'';
      const linked=selection.account===account;
      return '<div class="ix-lane'+(linked?' is-linked':'')+'" data-account="'+esc(account.sessionId)+'"><button type="button" class="ix-lane-label" id="'+
        esc(accountDomId("reset-row",account.sessionId))+'" data-act="insight-account" data-focus="timeline" data-id="'+esc(account.sessionId)+
        '" aria-pressed="'+linked+'" title="'+esc(account.label)+'">'+esc(account.label)+'</button><div class="ix-track">'+span+
        '<i class="ix-now" style="left:'+left.toFixed(2)+'%" title="Now" aria-hidden="true"></i>'+
        (hits.length?'':'<small class="ix-no-reset">No reset reported</small>')+hits.map((event,index)=>{
        const at=event.window.resetsAt;
        const percent=((at-start)/(end-start))*100;
        const overlap=index>0 && at-hits[index-1].window.resetsAt<(end-start)*.04;
        return '<button type="button" class="ix-pin '+tone(remaining(event.window,now))+(overlap?' stacked':'')+'" style="left:clamp(7px,'+percent.toFixed(3)+'%,calc(100% - 7px))" '+
          'data-act="insight-reset" data-id="'+esc(event.key)+'" aria-pressed="'+(event===selected)+'" title="'+esc(account.label+" · "+windowLabel(event.window)+" · "+stamp(at))+
          '" aria-label="'+esc(account.label+" · "+windowLabel(event.window)+" resets "+stamp(at))+'"></button>';
      }).join("")+'</div></div>';
    }).join("");
    const reading=selected?esc(windowLabel(selected.window))+' resets '+esc(stamp(selected.window.resetsAt)):'No reset time reported for this week.';
    body='<div class="ix-timeline"><div class="ix-axis"><span>Local time</span><div>'+days+'</div></div>'+lines+'</div>'+
      '<p class="ix-reading" aria-live="polite">'+icon("clock",14)+'<strong>'+esc(selection.account.label)+'</strong> · '+reading+'</p>';
  }
  return '<section class="ix-panel ix-resets"><div class="ix-panel-head"><h2>Upcoming resets</h2><span>'+esc(shortDate.format(start)+" – "+shortDate.format(end-1))+
    '</span></div>'+body+'</section>';
}
function localToolsPanel(data) {
  if (!data.local || !Array.isArray(data.tools) || !data.tools.length) return "";
  const sessionByProvider = new Map((data.sessions || []).map(s => [s.provider, s]));
  const rows = data.tools.map(tool => {
    const s = sessionByProvider.get(tool.provider);
    const reports = s?.recentReports || 0;
    const tokens = s?.recentTokens || 0;
    const statusCls = tool.installed ? "installed" : "missing";
    const statusText = tool.installed ? "Installed" : "Not found";
    const activity = reports
      ? count(reports, "turn") + " · " + small(tokens) + " tokens"
      : (tool.installed ? "No recent local logs (30d)" : "Install CLI on PATH");
    const extras = [];
    if (measured(s?.recentCostUsd) && s.recentCostUsd > 0) extras.push("≈ " + money(s.recentCostUsd));
    if (measured(s?.cacheHitPct)) extras.push(s.cacheHitPct + "% cache");
    if (Array.isArray(s?.surfaces) && s.surfaces.length > 1) extras.push(s.surfaces.join(" · "));
    return '<div class="ix-tool-row">' +
      '<div class="ix-tool-id"><span class="ix-tool-brand">' + avatar(tool.provider, "small") +
      '<strong>' + esc(tool.provider) + '</strong></span>' +
      '<span class="ix-tool-badge ' + statusCls + '">' + statusText + '</span></div>' +
      '<div class="ix-tool-meta"><span>' + esc(activity) + '</span>' +
      (extras.length ? '<span class="ix-tool-sub">' + esc(extras.join(" · ")) + '</span>' : '') +
      (s?.lastActiveAt ? '<small>Last active ' + esc(stamp(s.lastActiveAt)) + '</small>' : '') +
      '</div></div>';
  }).join("");
  return `<section class="ix-panel ix-local-tools"><div class="ix-panel-head"><h2>AI tools detected on ${THIS_MACHINE_LOWER}</h2><span>Last 30 days</span></div>` +
    '<div class="ix-tool-grid">' + rows + '</div></section>';
}

function formatCountdown(resetAtMs, now) {
  if (!timestamp(resetAtMs) || resetAtMs <= now) return "";
  const mins = Math.max(1, Math.ceil((resetAtMs - now) / 60_000));
  const days = Math.floor(mins / 1440);
  const hours = Math.floor((mins % 1440) / 60);
  const remMins = mins % 60;
  if (days > 0) return hours > 0 ? `in ${days}d ${hours}h` : `in ${days}d`;
  if (hours > 0) return remMins > 0 ? `in ${hours}h ${remMins}m` : `in ${hours}h`;
  return `in ${remMins}m`;
}

function liveBarTone(pctVal) {
  if (!measured(pctVal)) return "quiet";
  if (pctVal >= 50) return "good";
  if (pctVal >= 15) return "warn";
  return "low";
}

function collectLiveLowQuotas(accounts, now, threshold = 20) {
  const list = Array.isArray(accounts) ? accounts : [];
  const alerts = [];
  const healthyByProvider = new Map();
  for (const acc of list) {
    const groups = Array.isArray(acc.groups) ? acc.groups : [];
    let minRem = 100;
    let hasBuckets = false;
    for (const g of groups) {
      for (const row of g.rows || []) {
        const rem = row.remainingPercent;
        if (!measured(rem)) continue;
        hasBuckets = true;
        if (rem < minRem) minRem = rem;
        if (rem <= threshold) {
          const isFiveHour = /5-hour|5h/i.test(row.label || "");
          alerts.push({
            accountId: acc.id,
            provider: acc.provider,
            label: acc.label,
            group: g.title,
            window: row.label,
            isFiveHour,
            remainingPercent: rem,
            pctText: (Number.isInteger(rem) ? rem : rem.toFixed(1)) + "%",
            countdown: formatCountdown(row.resetAtMs, now),
          });
        }
      }
    }
    if (hasBuckets && minRem >= 70) {
      const arr = healthyByProvider.get(acc.provider) || [];
      arr.push({ label: acc.label, minRem });
      healthyByProvider.set(acc.provider, arr);
    }
  }
  alerts.sort((a, b) => Number(b.isFiveHour) - Number(a.isFiveHour) || a.remainingPercent - b.remainingPercent);
  return { alerts, healthyByProvider };
}

function renderLowQuotaBanner(allAccounts, now, threshold = 20) {
  const { alerts, healthyByProvider } = collectLiveLowQuotas(allAccounts, now, threshold);
  if (!alerts.length) return "";
  const fiveHourCount = alerts.filter(a => a.isFiveHour).length;
  const title = fiveHourCount
    ? `Low 5-hour & weekly quota alert (${alerts.length} ${alerts.length === 1 ? "bucket" : "buckets"} ≤ ${threshold}%)`
    : `Low quota alert (${alerts.length} ${alerts.length === 1 ? "bucket" : "buckets"} ≤ ${threshold}% remaining)`;
  const itemsHtml = alerts.slice(0, 6).map(a =>
    '<li class="ix-low-banner-item">' +
      '<span class="ix-low-banner-acc">' + avatar(a.provider, "tiny") + '<strong>' + esc(a.label) + '</strong></span>' +
      '<span class="ix-low-banner-group">' + esc(a.group) + ' · <em>' + esc(a.window) + '</em></span>' +
      '<span class="ix-low-banner-pct ' + (a.remainingPercent <= 5 ? 'is-crit' : 'is-warn') + '">' + esc(a.pctText) + ' remaining' +
      (a.countdown ? ' <small>(' + esc(a.countdown) + ')</small>' : '') + '</span>' +
    '</li>'
  ).join("");
  const switches = [];
  for (const [prov, list] of healthyByProvider.entries()) {
    if (alerts.some(a => a.provider === prov) && list.length) {
      switches.push(prov + ": " + list.map(x => `${x.label} (${Number.isInteger(x.minRem) ? x.minRem : x.minRem.toFixed(1)}% min)`).join(", "));
    }
  }
  const switchHtml = switches.length
    ? '<div class="ix-low-banner-switch"><strong>Recommended healthy accounts:</strong> <span>' + esc(switches.join(" · ")) + '</span></div>'
    : "";
  return '<section class="ix-low-banner" role="region" aria-label="Low quota alerts">' +
    '<div class="ix-low-banner-head"><span class="ix-low-badge">⚠ Quota Threshold Alert</span><strong>' + esc(title) + '</strong></div>' +
    '<ul class="ix-low-banner-list">' + itemsHtml + '</ul>' + switchHtml + '</section>';
}

function liveQuotasPanel(state, data, prefs, now) {
  if (!data.local) return "";
  const live = state.liveQuotas;
  const loadingAll = state.liveQuotasLoading === "all";
  const allAccounts = Array.isArray(live?.accounts) ? live.accounts : [];
  const providerCounts = new Map();
  for (const acc of allAccounts) {
    providerCounts.set(acc.provider, (providerCounts.get(acc.provider) || 0) + 1);
  }
  const activeProv = prefs.liveProvider && providerCounts.has(prefs.liveProvider) ? prefs.liveProvider : "";
  const query = String(prefs.liveSearch || "").trim().toLowerCase();
  const visible = allAccounts.filter(acc => {
    if (activeProv && acc.provider !== activeProv) return false;
    if (query) {
      const hay = `${acc.provider} ${acc.label} ${acc.plan || ""}`.toLowerCase();
      if (!hay.includes(query)) return false;
    }
    return true;
  });

  const providerPills = [
    '<button type="button" class="ix-pill-filter" data-act="insight-live-provider" data-id="" aria-pressed="' + (!activeProv) + '">All <b>' + allAccounts.length + '</b></button>',
    ...[...providerCounts.entries()].map(([prov, n]) =>
      '<button type="button" class="ix-pill-filter" data-act="insight-live-provider" data-id="' + esc(prov) + '" aria-pressed="' + (activeProv === prov) + '">' +
      avatar(prov, "tiny") + '<span>' + esc(prov) + '</span><b>' + n + '</b></button>'
    ),
  ].join("");

  const toolbar = '<div class="ix-live-head">' +
    '<div class="ix-live-status">' + icon("activity", 15) + '<strong>' +
    (loadingAll && !allAccounts.length ? 'Querying live account quotas…' : count(allAccounts.length, "queryable account")) +
    '</strong>' + (live?.fetchedAt ? '<small>Updated ' + esc(clock.format(live.fetchedAt)) + '</small>' : '') + '</div>' +
    '<div class="ix-live-actions">' +
    '<button type="button" class="button compact" data-act="insight-pick-cred-dir" title="Import an optional external OAuth credentials folder">' + icon("folder-plus", 13) + 'Import OAuth folder</button>' +
    '<button type="button" class="button primary compact" data-act="insight-refresh-live-quotas">' + icon("refresh", 13) + (loadingAll ? 'Refreshing…' : 'Refresh Quota') + '</button>' +
    '</div></div>' +
    '<div class="ix-live-bar"><div class="ix-live-pills" role="group" aria-label="Filter accounts by provider">' + providerPills + '</div>' +
    '<input type="search" class="ix-live-search" data-change="insight-live-search" placeholder="Search accounts…" value="' + esc(prefs.liveSearch || "") + '" aria-label="Search accounts"></div>';

  const cards = visible.map(acc => {
    const refreshing = state.liveQuotasLoading === acc.id;
    const groups = Array.isArray(acc.groups) ? acc.groups : [];
    const groupsHtml = groups.map(group => {
      const rows = (group.rows || []).map(row => {
        const rem = row.remainingPercent;
        const barTone = liveBarTone(rem);
        const pctText = row.quotaAvailable ? "Quota available" : measured(rem) ? (Number.isInteger(rem) ? rem : rem.toFixed(1)) + "% remaining" : "Unavailable";
        const cd = formatCountdown(row.resetAtMs, now);
        const right = '<strong>' + esc(pctText) + '</strong>' + (cd ? ' <small>' + esc(cd) + '</small>' : row.detail ? ' <small>' + esc(row.detail) + '</small>' : '');
        return '<div class="ix-live-row"><div class="ix-live-row-head"><span>' + esc(row.label) + '</span><span class="ix-live-row-val">' + right + '</span></div>' +
          '<div class="ix-live-bar-track" aria-hidden="true"><i class="' + barTone + '" style="width:' + (measured(rem) ? Math.max(0, Math.min(100, rem)) : 0) + '%"></i></div></div>';
      }).join("");
      return '<div class="ix-live-group"><h3>' + esc(group.title) + '</h3>' +
        (group.description ? '<p class="ix-live-group-desc">' + esc(group.description) + '</p>' : '') +
        rows + '</div>';
    }).join("");

    const noteHtml = acc.status === "error" && acc.error
      ? '<p class="ix-live-note is-err">' + esc(acc.error) + '</p>'
      : acc.status === "info" && acc.info
        ? '<p class="ix-live-note">' + esc(acc.info) + '</p>'
        : !groups.length
          ? '<p class="ix-live-note">No active quota buckets returned for this account.</p>'
          : "";

    return '<article class="ix-live-card">' +
      '<header class="ix-live-card-head"><div class="ix-live-card-id">' + avatar(acc.provider, "small") +
      '<strong title="' + esc(acc.label) + '">' + esc(acc.label) + '</strong></div>' +
      (acc.plan ? '<div class="ix-live-plan"><span>Plan</span><b>' + esc(acc.plan) + '</b></div>' : '') +
      '</header>' +
      '<div class="ix-live-card-body">' + groupsHtml + noteHtml + '</div>' +
      '<footer class="ix-live-card-foot"><small>' + (acc.fetchedAt ? esc(clock.format(acc.fetchedAt)) : '') + '</small>' +
      '<button type="button" class="button compact" data-act="insight-refresh-quota-account" data-id="' + esc(acc.id) + '">' +
      icon("refresh", 12) + (refreshing ? 'Refreshing…' : 'Refresh Quota') + '</button></footer></article>';
  }).join("");

  const empty = !allAccounts.length && !loadingAll
    ? '<p class="ix-empty-small">No local CLI accounts found yet. Sign in via your own Claude Code, Codex CLI, or Pi CLI on this machine — Century reads only your own local logins automatically (check Antigravity quota via /usage inside agy).</p>'
    : !visible.length && !loadingAll
      ? '<p class="ix-empty-small">No accounts match this filter.</p>'
      : "";

  return '<section class="ix-live-section" aria-label="Live account quotas">' + toolbar +
    renderLowQuotaBanner(allAccounts, now, Number(state?.quotaAlertThreshold) || 20) +
    (cards ? '<div class="ix-live-grid">' + cards + '</div>' : empty) + '</section>';
}

function quotasContent(state,data,prefs,now) {
  const allAccounts=accountRows(data);
  const accounts=data.local ? allAccounts.filter(a=>a.windows.length>0) : allAccounts;
  const events=resetEvents(accounts,now,periodStart(now,7)), selected=quotaSelection(accounts,events,prefs);
  let content=data.local
    ? ""
    : '<div class="ix-panel ix-empty"><h2>No sessions in this project</h2><p>Start a session to see the quota windows its provider reports, or choose Example data to explore the controls.</p></div>';
  if (accounts.length) {
    const layout=prefs.quotaView==="map"?"map":"cards";
    const switcher=accounts.length>1 ? '<div class="ix-quota-layout" role="group" aria-label="Quota view">'+control("quota-view","cards","Cards",layout)+
      control("quota-view","map","Account map",layout)+'</div>' : "";
    content=switcher+(layout==="map"&&accounts.length>1?accountMap(accounts,data,prefs,now,selected.account):
      '<div class="ix-account-grid">'+accounts.map(account=>accountCard(account,data,prefs,now,Boolean(prefs.selectedAccount)&&account===selected.account)).join("")+'</div>');
  }
  return liveQuotasPanel(state,data,prefs,now)+localToolsPanel(data)+content+(accounts.length||!data.local?resetsPanel(accounts,events,selected,now):"");
}

function costOf(row, rates) {
  if (measured(row.costUsd)) return {value:row.costUsd,estimated:Boolean(row.costEstimated)};
  const rate = rates[modelKey(row)];
  if (!rate || !measured(row.input) || !measured(row.output)) return {};
  if (!measured(row.cachedInput) && rate.input!==rate.cachedInput) return {};
  const cached = row.cachedInput ?? 0;
  const written = row.cacheWriteInput ?? 0;
  if (!measured(written) || cached+written>row.input || (written>0 && !validRate(rate.cacheWriteInput))) return {};
  const cost=(row.input-cached-written)*rate.input + cached*rate.cachedInput + written*(rate.cacheWriteInput||0) + row.output*rate.output;
  return {value:cost/1e6,estimated:true};
}
function tokensOf(row) {
  if (measured(row.totalTokens)) return row.totalTokens;
  return measured(row.input)&&measured(row.output) ? row.input+row.output : null;
}
function metric(view,row,rates) {
  return view==="costs" ? costOf(row,rates) : {value:tokensOf(row)};
}
function totalFor(rows, getter) {
  let total=0, known=0, estimated=0;
  for (const row of rows) {
    const {value,estimated:estimate}=getter(row);
    if (measured(value)) { total+=value; known++; if(estimate) estimated++; }
  }
  return {value:known ? total : null,known,estimated};
}
function amountFor(view,value,brief=false) {
  return view==="costs" ? money(value) : brief ? small(value) : number(value);
}
function makeBuckets(now,range) {
  const hourly=range==="day";
  const count=hourly?24:range==="month"?30:7;
  const hour=Math.floor(now/HOUR)*HOUR;
  return Array.from({length:count},(_,index)=>{
    const offset=index-count+1;
    const at=hourly?hour+offset*HOUR:periodStart(now,offset);
    const end=hourly?at+HOUR:periodStart(now,offset+1);
    return {at,end,rows:[],label:hourly?stamp(at):shortDate.format(at),
      axis:hourly?clock.format(at):range==="month"?shortDate.format(at):dayName.format(at)};
  });
}
function optionsFor(rows, sessions) {
  const models=new Map(), people=new Map(sessions.map(s=>[s.id,s.name || s.provider || s.id]));
  for (const row of rows) if (row.model) {
    const id=modelKey(row);
    models.set(id, {id, label:(row.provider?row.provider+" / ":"")+row.model});
  }
  const sortByName=(a,b)=>a.label.localeCompare(b.label);
  return {models:[...models.values()].sort(sortByName),
    people:[...new Set(rows.map(row=>row.sessionId))].map(id=>({id,label:people.get(id)||id})).sort(sortByName)};
}
function picker(change, label, selected, options, emptyLabel) {
  return '<label class="ix-picker"><span>'+esc(label)+'</span><select data-change="insight-'+change+'" aria-label="'+esc(label)+'">'+
    '<option value="">'+esc(emptyLabel)+'</option>'+options.map(option=>
      '<option value="'+esc(option.id)+'"'+(option.id===selected?' selected':'')+'>'+esc(option.label)+'</option>').join("")+'</select></label>';
}

function chartPoints(buckets, max) {
  const segments=[];
  let run=[];
  buckets.forEach((b,i)=>{
    if (b.total.known) run.push([((i+.5)/buckets.length)*1000,100-(b.total.value/max)*94]);
    else if (run.length) {segments.push(run);run=[];}
  });
  if (run.length) segments.push(run);
  return segments.map(points=>{
    const xy=points.map(([x,y])=>x.toFixed(2)+","+y.toFixed(2)).join(" ");
    if (points.length===1) return '<circle cx="'+points[0][0].toFixed(2)+'" cy="'+points[0][1].toFixed(2)+'" r="2" vector-effect="non-scaling-stroke" class="ix-area-point"/>';
    return '<polygon points="'+points[0][0].toFixed(2)+',100 '+xy+' '+points.at(-1)[0].toFixed(2)+',100" class="ix-area-fill"/>'+
      '<polyline points="'+xy+'" vector-effect="non-scaling-stroke" class="ix-area-line"/>';
  }).join("");
}
function chart(view, buckets, prefs, selected) {
  const max=Math.max(...buckets.map(b=>b.total.value || 0));
  const ceiling=max || 1;
  const area=prefs.chart==="area";
  const barControls='<div class="ix-chart-controls" role="group" aria-label="Chart style">'+control("chart","bar","Bars",prefs.chart)+
    control("chart","area","Area",prefs.chart)+'</div>';
  const columns=buckets.map((b,i)=>{
    const summary=b.total.known ? amountFor(view,b.total.value)+(view==="tokens"?" tokens":"") :
      b.rows.length ? (view==="costs"?"Cost unavailable":"Token count unavailable") : "No reports";
    const label=b.label+" · "+summary;
    return '<button type="button" class="ix-bucket'+(b.total.known?' has-value':'')+'" data-act="insight-bucket" data-id="'+b.at+'" aria-pressed="'+(b===selected)+
      '" aria-label="'+esc(label)+'" title="'+esc(label)+'" style="--ix-height:'+((b.total.value||0)/ceiling*94).toFixed(2)+'%">'+
      '<i aria-hidden="true"></i><span class="ix-tip" aria-hidden="true">'+esc(b.axis)+'<strong>'+esc(summary)+'</strong></span></button>';
  }).join("");
  const labels=buckets.map((b,i)=>'<span>'+((i===0 || i===buckets.length-1 || (buckets.length===24?i%6===0:true))?esc(b.axis):'')+'</span>').join("");
  const detail = selected ? '<p class="ix-reading" aria-live="polite">'+icon("clock",14)+'<strong>'+esc(selected.label)+'</strong><span>'+
    esc(count(selected.rows.length,"report"))+'</span>'+control("clear","","Show whole range","-","ix-link")+'</p>' : '';
  return '<div class="ix-chart-head"><h2>'+ (prefs.range==="day"?"By hour":"By day") +'</h2>'+barControls+'</div>'+
    '<div class="ix-chart" role="group" aria-label="'+(view==="costs"?"Cost":"Token")+' chart"><div class="ix-chart-ticks">'+
    [ceiling,ceiling/2,0].map(v=>'<span>'+esc(max || v===0 ? amountFor(view,v,true):"")+'</span>').join("")+'</div>'+
    '<div class="ix-plot'+(area?' ix-plot-area':'')+'" style="--ix-bins:'+buckets.length+'">'+
    (area&&max>=0?'<svg viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true">'+chartPoints(buckets,ceiling)+'</svg>':'')+columns+'</div>'+
    '<div></div><div class="ix-chart-labels" style="--ix-bins:'+buckets.length+'">'+labels+'</div></div>'+detail;
}

function heatPanel(view,rows,now,rates,prefs) {
  const from=periodStart(now,-6),model=new Map();
  for(const row of rows) {
    if(row.at<from || row.at>now) continue;
    const key=hourKey(row.at);
    if(!model.has(key)) model.set(key,{rows:[],at:row.at});
    model.get(key).rows.push(row);
  }
  for(const hour of model.values()) hour.total=totalFor(hour.rows,row=>metric(view,row,rates));
  const high=Math.max(0,...[...model.values()].map(item=>item.total.value || 0));
  const choices=[...model].sort(([,a],[,b])=>a.at-b.at).map(([id,h])=>({id,label:stamp(Math.floor(h.at/HOUR)*HOUR)}));
  let grid='<span></span>'+Array.from({length:24},(_,h)=>'<small>'+(h%6===0?String(h).padStart(2,"0"):'')+'</small>').join("");
  for(let day=-6;day<=0;day++){
    const dayStart=periodStart(now,day), d=new Date(dayStart);
    const dateLabel=shortDate.format(d);
    grid+='<span class="ix-heat-day">'+esc(dayName.format(d))+'</span>';
    for(let h=0;h<24;h++){
      const key=[d.getFullYear(),d.getMonth()+1,d.getDate(),h].join("/");
      const item=model.get(key), val=item?.total.value;
      const title=dateLabel+" "+String(h).padStart(2,"0")+":00";
      if(!item) {grid+='<i class="ix-heat-cell" title="'+esc(title+" · No reports")+'"></i>';continue;}
      const level=measured(val) ? val===0 ? 0 : Math.ceil(Math.sqrt(val/(high||1))*4) : -1;
      const label=title+" · "+(measured(val)?amountFor(view,val)+(view==="tokens"?" tokens":""):"Measurement unavailable");
      grid+='<button type="button" class="ix-heat-cell" tabindex="-1" data-level="'+level+'" data-act="insight-heat" data-id="'+esc(key)+
        '" aria-pressed="'+(prefs.heatKey===key)+'" aria-label="'+esc(label)+'" title="'+esc(label)+'"></button>';
    }
  }
  return '<section class="ix-panel ix-heat"><div class="ix-panel-head"><h2>Activity by hour</h2><span>Last 7 days · local time</span></div>'+
    '<div class="ix-heat-grid">'+grid+'</div><div class="ix-heat-foot">'+
    (choices.length?picker("heat","Inspect hour",prefs.heatKey,choices,"Whole range"):'<span>No activity in this range</span>')+
    '<span class="ix-scale" aria-label="Scale from lower to higher usage">Less <i></i><i></i><i></i><i></i> More</span></div></section>';
}
function breakdown(view,rows,data,prefs) {
  const rowsByGroup=new Map();
  const sessionLabels=new Map(data.sessions.map(s=>[s.id,s.name]));
  for (const row of rows) {
    const key=JSON.stringify([row.sessionId,row.provider,row.model]);
    if(!rowsByGroup.has(key)) rowsByGroup.set(key,[]);
    rowsByGroup.get(key).push(row);
  }
  const list=[...rowsByGroup.values()].map(group=>{
    const row=group[0];
    return {session:sessionLabels.get(row.sessionId)||row.sessionId,model:row.model,provider:row.provider,n:group.length,
      total:totalFor(group,r=>metric(view,r,prefs.rates))};
  }).sort((a,b)=>(b.total.value??-1)-(a.total.value??-1));
  const text=view==="tokens"?"Tokens":"USD";
  return '<section class="ix-panel ix-breakdown"><div class="ix-panel-head"><h2>Model breakdown</h2><span>'+ (prefs.bucket||prefs.heatKey?"Selected period":"Current range")+'</span></div>'+
    (list.length?'<table><thead><tr><th scope="col">Model / session</th><th scope="col">Reports</th><th scope="col">'+text+'</th></tr></thead><tbody>'+
    list.map(item=>'<tr><td><div class="ix-model-cell">'+avatar(item.provider,"tiny")+'<div><strong>'+esc(item.model||"Model unavailable")+'</strong><span>'+esc(item.session||item.provider)+'</span></div></div></td><td>'+number(item.n)+
    '</td><td><strong>'+amountFor(view,item.total.value)+'</strong>'+
    (item.total.known>0 && item.total.known<item.n?'<span>Partial</span>':item.total.estimated?'<span>Estimated</span>':'')+'</td></tr>').join("")+
    '</tbody></table>':'<p class="ix-empty-small">No usage reports for this selection.</p>')+'</section>';
}
function rateEditor(models,prefs) {
  if(!models.length) return "";
  const model=models.find(m=>m.id===prefs.rateModel)||models.find(m=>m.id===prefs.model)||models[0];
  const rate=prefs.rates[model.id];
  const labels={input:"Uncached input",cachedInput:"Cache read",output:"Output",cacheWriteInput:"Cache write, if reported"};
  // Native numeric inputs never change a price until the user applies the complete rate card.
  return '<details class="ix-panel ix-rates" data-expand="insight-rates"><summary data-focus="insight-rates">'+icon("card",16)+
    '<strong>Model rates</strong>'+icon("down",14)+'</summary><div class="ix-rate-editor"><p>Set USD per million tokens to estimate the cost of unpriced reports in this project.</p>'+
    '<label class="ix-picker"><span>Model</span><select aria-label="Model to price" data-change="insight-rate-model">'+models.map(m=>
      '<option value="'+esc(m.id)+'"'+(m.id===model.id?' selected':'')+'>'+esc(m.label)+'</option>').join("")+'</select></label>'+
    '<div class="ix-rate-values">'+[...rateFields,"cacheWriteInput"].map(field=>'<label>'+labels[field]+'<input type="number" min="0" max="1000000" step="any" inputmode="decimal" name="'+
      field+'" aria-label="'+labels[field]+' per million tokens" data-draft="insight-rate-'+esc(prefs.rateForm+'-'+model.id+'-'+field)+'" value="'+
      (rate?.[field]??'')+'" placeholder="USD / 1M"'+(field==="cacheWriteInput"?'':' required')+'></label>').join("")+'</div>'+
    '<div class="ix-rate-actions"><button type="button" class="ix-apply" data-act="insight-rate-save" data-id="'+esc(model.id)+'">Apply rates</button>'+
    (rate?'<button type="button" class="ix-link" data-act="insight-rate-remove" data-id="'+esc(model.id)+'">Remove rates</button>':'')+
    '<span role="status">'+esc(prefs.rateNotice)+'</span></div></div></details>';
}
function tokenDetails(rows) {
  const sub = key => totalFor(rows,row=>({value:row[key]}));
  const input=sub("input"),output=sub("output"),cached=sub("cachedInput"),reasoning=sub("reasoningOutput");
  const cacheComparable=rows.filter(r=>measured(r.input)&&measured(r.cachedInput)&&r.cachedInput<=r.input);
  const cacheBase=cacheComparable.reduce((v,r)=>v+r.input,0);
  const cacheShare=cacheBase?cacheComparable.reduce((v,r)=>v+r.cachedInput,0)*100/cacheBase:null;
  function stat(label,val,suffix="") {
    return '<div><span>'+label+'</span><strong>'+small(val.value)+'</strong><small>'+
      (val.known ? (suffix || (val.known<rows.length?count(val.known,"measured report"):"Recorded tokens")) : "Unreported")+'</small></div>';
  }
  return '<div class="ix-token-details">'+stat("Input",input)+stat("Output",output)+
    stat("Cached input",cached,measured(cacheShare)?pct(cacheShare)+" of measured input":"Included in input")+
    stat("Reasoning",reasoning,"Included in output")+'</div>';
}
function transcriptImport(data) {
  if (data.example) return "";
  const available = data.sessions.filter(session => ["claude","grok"].includes(String(session.provider).toLowerCase()) &&
    ["linked","native"].includes(session.mode));
  if (!available.length) return "";
  return '<section class="ix-panel ix-import"><div><h2>Session transcripts</h2><p>Choose a local transcript to import usage for one session in this project.</p></div>'+
    '<div>'+available.map(session=>'<button type="button" class="ix-link" data-act="usage-import-session" data-id="'+esc(session.id)+'" title="'+esc(session.name)+'">'+
    icon("folder",13)+'Import '+esc(session.provider)+' usage'+(available.length>1?' · '+esc(session.name||session.id):'')+'</button>').join('')+'</div></section>';
}
function agentSharePanel(view, rows, prefs) {
  if (!rows.length) return "";
  const byProvider = new Map();
  for (const row of rows) {
    const provider = row.provider || "Other";
    if (!byProvider.has(provider)) {
      byProvider.set(provider, { provider, reports: 0, value: 0, known: 0, input: 0, cached: 0 });
    }
    const g = byProvider.get(provider);
    g.reports++;
    const m = metric(view, row, prefs.rates);
    if (measured(m.value)) { g.value += m.value; g.known++; }
    if (measured(row.input)) g.input += row.input;
    if (measured(row.cachedInput)) g.cached += row.cachedInput;
  }
  const items = [...byProvider.values()]
    .filter(item => item.known > 0)
    .sort((a, b) => b.value - a.value);
  if (!items.length) return "";
  const total = items.reduce((sum, item) => sum + item.value, 0);
  const rowsHtml = items.map(item => {
    const share = total > 0 ? Math.round((item.value / total) * 100) : 0;
    const cachePct = item.input > 0 && item.cached > 0 ? Math.round((item.cached / item.input) * 100) : null;
    return '<div class="ix-share-row">' +
      '<div class="ix-share-head"><span class="ix-tool-brand">' + avatar(item.provider, "tiny") +
      '<strong>' + esc(item.provider) + '</strong><small>' + esc(count(item.reports, "turn")) +
      (cachePct !== null ? ' · ' + cachePct + '% cache' : '') + '</small></span>' +
      '<span class="ix-share-val"><strong>' + esc(amountFor(view, item.value, true)) + '</strong><small>' + share + '%</small></span></div>' +
      '<div class="ix-share-track" aria-hidden="true"><i style="width:' + Math.max(2, share) + '%"></i></div></div>';
  }).join("");
  return '<section class="ix-panel ix-share-panel"><div class="ix-panel-head"><h2>Agent share</h2><span>' +
    esc(count(items.length, "active tool")) + '</span></div><div class="ix-share-list">' + rowsHtml + '</div></section>';
}

function usageContent(state,data,prefs,view,now) {
  const rows=data.usage.filter(row=>timestamp(row.at) && row.at<=now), options=optionsFor(rows,data.sessions);
  const model=options.models.some(m=>m.id===prefs.model)?prefs.model:"";
  const session=options.people.some(s=>s.id===prefs.session)?prefs.session:"";
  const filtered=rows.filter(row=>(!model || modelKey(row)===model) && (!session || row.sessionId===session));
  const buckets=makeBuckets(now,prefs.range), hourly=prefs.range==="day";
  const start=buckets[0].at, ends=buckets.map(b=>b.end);
  const inRange=filtered.filter(row=>row.at>=start);
  for(const row of inRange) {
    const i=hourly ? Math.floor((row.at-start)/HOUR) : ends.findIndex(end=>row.at<end);
    if (buckets[i]) buckets[i].rows.push(row);
  }
  const get=row=>metric(view,row,prefs.rates);
  for(const b of buckets) b.total=totalFor(b.rows,get);
  const whole=totalFor(inRange,get);
  const selected=buckets.find(b=>String(b.at)===prefs.bucket);
  const hot=prefs.heatKey ? filtered.filter(r=>hourKey(r.at)===prefs.heatKey) : [];
  const displayRows=hot.length?hot:selected?selected.rows:inRange;
  const filters='<div class="ix-filters"><div class="ix-period-switch" role="group" aria-label="Time range">'+
    control("range","day","24 hours",prefs.range)+control("range","week","7 days",prefs.range)+control("range","month","30 days",prefs.range)+'</div><div class="ix-filter-picks">'+
    picker("model","Model",model,options.models,"All models")+picker("session","Session",session,options.people,"All sessions")+'</div></div>';
  let coverage=count(inRange.length,"usage report");
  if (whole.known<inRange.length) coverage+=" · "+whole.known+" with "+(view==="costs"?"a cost":"a token total");
  if (whole.estimated) coverage+=" · "+count(whole.estimated,"local estimate");
  const intro=view==="costs"?"Recorded cost":"Total tokens";
  const sessionCount=new Set(inRange.map(r=>r.sessionId)).size;
  const priorStart=hourly?start-DAY:periodStart(now,-13);
  const priorEnd=Math.min(start,priorStart+(now-start));
  const priorRows=filtered.filter(r=>r.at>=priorStart && r.at<=priorEnd);
  const prior=totalFor(priorRows,get);
  const summary=[];
  if (inRange.length) summary.push(count(sessionCount,"session"));
  const historyReachesPriorStart=rows.some(row=>row.at<=priorStart);
  if (historyReachesPriorStart && whole.known===inRange.length && prior.known===priorRows.length && measured(whole.value) && prior.value>0) {
    const delta=(whole.value/prior.value-1)*100;
    summary.push((delta>=0?"+":"−")+pct(Math.abs(delta))+" vs previous "+(hourly?"24 hours":"7 days"));
  }
  if (view==="costs") {
    const savings=totalFor(inRange,row=>{
      const rate=data.example?{input:3,cachedInput:.6}:prefs.rates[modelKey(row)];
      if(!rate || !measured(row.cachedInput) || rate.cachedInput>rate.input) return {};
      return {value:row.cachedInput*(rate.input-rate.cachedInput)/1e6};
    });
    if(savings.known) summary.push(money(savings.value)+" estimated cache savings"+
      (savings.known<inRange.length?" on priced models":""));
  }
  const empty=whole.known ? "" : '<p class="ix-unreported">'+(inRange.length?
    (view==="costs"?"These reports have no price. Enter model rates below to calculate an estimate.":"These reports do not contain a complete token count.") :
    "No usage reports in this range.")+'</p>';
  return filters+'<section class="ix-panel ix-usage"><div class="ix-total"><span>'+(whole.estimated&&view==="costs"?"Cost including estimates":intro)+'</span>'+
    '<strong>'+amountFor(view,whole.value,true)+'</strong><small>'+esc(coverage)+'</small>'+
    (summary.length?'<div class="ix-summary-extra">'+summary.map(label=>'<span>'+esc(label)+'</span>').join("")+'</div>':'')+'</div>'+empty+
    chart(view,buckets,prefs,selected)+'</section>'+
    (view==="tokens"?tokenDetails(inRange):'')+
    (data.local?agentSharePanel(view,displayRows,prefs):'')+
    heatPanel(view,filtered,now,prefs.rates,prefs)+
    (hot.length?'<p class="ix-reading" aria-live="polite"><strong>'+esc(stamp(Math.floor(hot[0].at/HOUR)*HOUR))+'</strong>'+
      esc(count(hot.length,"report"))+control("clear","","Show whole range","-","ix-link")+'</p>':'')+
    breakdown(view,displayRows,data,prefs)+(view==="costs" && !data.example?rateEditor(options.models,prefs):'')+
    transcriptImport(data);
}

export function buildInsightsReport(state, format = "md") {
  const prefs = insightPreferences(state);
  const data = source(state, true);
  const now = nowFor(state);
  const rows = data.usage.filter(row => timestamp(row.at) && row.at <= now);
  const options = optionsFor(rows, data.sessions);
  const model = options.models.some(m => m.id === prefs.model) ? prefs.model : "";
  const session = options.people.some(s => s.id === prefs.session) ? prefs.session : "";
  const filtered = rows.filter(row => (!model || modelKey(row) === model) && (!session || row.sessionId === session));
  const buckets = makeBuckets(now, prefs.range);
  const hourly = prefs.range === "day";
  const start = buckets[0].at, ends = buckets.map(b => b.end);
  const inRange = filtered.filter(row => row.at >= start);
  for (const row of inRange) {
    const i = hourly ? Math.floor((row.at - start) / HOUR) : ends.findIndex(end => row.at < end);
    if (buckets[i]) buckets[i].rows.push(row);
  }
  const totalTokens = totalFor(inRange, row => ({ value: tokensOf(row) }));
  const totalCost = totalFor(inRange, row => costOf(row, prefs.rates));
  const rangeLabel = prefs.range === "day" ? "24 hours" : prefs.range === "month" ? "30 days" : "7 days";
  const sourceLabel = data.example ? "Example data" : data.local ? `${THIS_MACHINE} (Local CLIs)` : projectLabel(state);

  const byProvider = new Map();
  for (const row of inRange) {
    const prov = row.provider || "Other";
    const entry = byProvider.get(prov) || { provider: prov, turns: 0, input: 0, cached: 0, output: 0, reasoning: 0, tokens: 0, costUsd: 0 };
    entry.turns++;
    if (measured(row.input)) entry.input += row.input;
    if (measured(row.cachedInput)) entry.cached += row.cachedInput;
    if (measured(row.output)) entry.output += row.output;
    if (measured(row.reasoningOutput)) entry.reasoning += row.reasoningOutput;
    const tok = tokensOf(row);
    if (measured(tok)) entry.tokens += tok;
    const c = costOf(row, prefs.rates);
    if (measured(c.value)) entry.costUsd += c.value;
    byProvider.set(prov, entry);
  }
  const providers = [...byProvider.values()].sort((a, b) => b.tokens - a.tokens || b.costUsd - a.costUsd);
  const sumTokens = totalTokens.value || 0;

  if (format === "csv") {
    const csvCell = v => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const lines = [
      ["Report", "Century Usage & Cost Report"],
      ["Source", sourceLabel],
      ["Range", rangeLabel],
      ["Total Turns", inRange.length],
      ["Total Tokens", Math.round(sumTokens)],
      ["Total Cost (USD)", (totalCost.value || 0).toFixed(4)],
      [],
      ["Provider", "Turns", "Input Tokens", "Cached Read Tokens", "Output Tokens", "Reasoning Tokens", "Total Tokens", "Token Share %", "API-Equiv Cost (USD)"],
      ...providers.map(p => [
        p.provider,
        p.turns,
        Math.round(p.input),
        Math.round(p.cached),
        Math.round(p.output),
        Math.round(p.reasoning),
        Math.round(p.tokens),
        sumTokens > 0 ? ((p.tokens / sumTokens) * 100).toFixed(1) + "%" : "0%",
        p.costUsd.toFixed(4),
      ]),
      [],
      ["Period", "Turns", "Total Tokens", "API-Equiv Cost (USD)"],
      ...buckets.map(b => {
        const bTok = totalFor(b.rows, r => ({ value: tokensOf(r) })).value || 0;
        const bCost = totalFor(b.rows, r => costOf(r, prefs.rates)).value || 0;
        return [b.label, b.rows.length, Math.round(bTok), bCost.toFixed(4)];
      }),
    ];
    return lines.map(row => row.map(csvCell).join(",")).join("\r\n");
  }

  const md = [
    `# Century Usage & Cost Report (${rangeLabel})`,
    `- **Source**: ${sourceLabel}`,
    `- **Generated**: ${new Date(now).toISOString()}`,
    `- **Total Turns**: ${number(inRange.length)}`,
    `- **Total Tokens**: ${number(Math.round(sumTokens))} (${small(sumTokens)})`,
    `- **Estimated API-Equiv Cost**: ${money(totalCost.value || 0)}`,
    "",
    "## Agent Share by Provider",
    "| Provider | Turns | Input Tokens | Cached Read | Output Tokens | Reasoning | Total Tokens | Share | API-Equiv Cost |",
    "| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    ...providers.map(p => {
      const share = sumTokens > 0 ? ((p.tokens / sumTokens) * 100).toFixed(1) + "%" : "0%";
      return `| **${p.provider}** | ${number(p.turns)} | ${number(Math.round(p.input))} | ${number(Math.round(p.cached))} | ${number(Math.round(p.output))} | ${number(Math.round(p.reasoning))} | **${small(p.tokens)}** | ${share} | **${money(p.costUsd)}** |`;
    }),
    "",
    `## Timeline Breakdown (${rangeLabel})`,
    "| Period | Turns | Total Tokens | API-Equiv Cost |",
    "| :--- | ---: | ---: | ---: |",
    ...buckets.filter(b => b.rows.length > 0).map(b => {
      const bTok = totalFor(b.rows, r => ({ value: tokensOf(r) })).value || 0;
      const bCost = totalFor(b.rows, r => costOf(r, prefs.rates)).value || 0;
      return `| ${b.label} | ${number(b.rows.length)} | ${small(bTok)} (${number(Math.round(bTok))}) | ${money(bCost)} |`;
    }),
    "",
  ];
  return md.join("\n");
}

export function insightsPage(state) {
  const view=PAGES.includes(state.view)?state.view:"quotas", prefs=insightPreferences(state);
  const data=source(state,view!=="quotas"), now=nowFor(state);
  const subtitle = data.example
    ? projectLabel(state) + " · Illustrative data"
    : data.local
      ? `${THIS_MACHINE} · Live local CLI usage (Agy, Claude, Codex, OpenCode, Pi, Grok)`
      : projectLabel(state);
  return '<section class="ix-page" data-insight-view="'+view+'" aria-label="'+pageNames[view]+'"><header class="ix-head">'+
    '<div><p>'+esc(subtitle)+'</p><h1>'+pageNames[view]+'</h1></div>'+modeButtons(state,prefs)+'</header>'+
    '<nav class="ix-page-tabs" aria-label="Usage views">'+PAGES.map(key=>'<button type="button" data-act="nav" data-view="'+key+
      '"'+(view===key?' aria-current="page"':'')+'>'+pageNames[key]+'</button>').join("")+'</nav>'+
    (view==="quotas"?quotasContent(state,data,prefs,now):usageContent(state,data,prefs,view,now))+'</section>';
}

export function handleInsightAction(state, button) {
  const action=button.dataset.act || button.dataset.change || "";
  if (!action.startsWith("insight-") || ["insight-use-session","insight-refresh-local","insight-refresh-live-quotas","insight-refresh-quota-account","insight-pick-cred-dir","insight-export-csv","insight-export-md"].includes(action)) return false;
  const prefs=insightPreferences(state), value=button.dataset.change?button.value:button.dataset.id;
  switch(action) {
    case "insight-source":
      if(value!=="project"&&value!=="example"&&value!=="local") return false;
      prefs.sourceMode=value;
      prefs.example=value==="example"; prefs.model=""; prefs.session=""; prefs.selectedReset="";
      prefs.selectedAccount=""; prefs.detailAccounts=[];
      prefs.rateModel=""; prefs.rateNotice=""; break;
    case "insight-range":
      if(!["day","week","month"].includes(value)) return false;
      prefs.range=value; break;
    case "insight-chart":
      if(!["bar","area"].includes(value)) return false;
      prefs.chart=value; return true;
    case "insight-live-provider": prefs.liveProvider=value||""; return true;
    case "insight-live-search": prefs.liveSearch=value||""; return true;
    case "insight-model": prefs.model=value; break;
    case "insight-session": prefs.session=value; break;
    case "insight-quota-view":
      if(!["cards","map"].includes(value)) return false;
      prefs.quotaView=value; return true;
    case "insight-flip":
    case "insight-account":
    case "insight-reset-row":
    case "insight-reset": {
      const accounts=accountRows(source(state)), now=nowFor(state);
      if(action==="insight-reset") {
        const event=resetEvents(accounts,now,periodStart(now,7)).find(item=>item.key===value);
        if(!event) return false;
        prefs.selectedReset=event.key; prefs.selectedAccount=event.account.sessionId; return true;
      }
      if(!accounts.some(account=>account.sessionId===value)) return false;
      if(action==="insight-flip") {
        const detailed=prefs.detailAccounts || [];
        prefs.detailAccounts=detailed.includes(value)?detailed.filter(id=>id!==value):[...detailed,value];
        return true;
      }
      if(prefs.selectedAccount!==value) prefs.selectedReset="";
      prefs.selectedAccount=value;
      if(action==="insight-reset-row") {
        const doc=button.ownerDocument;
        doc?.defaultView?.requestAnimationFrame(()=>{
          const row=doc.getElementById(accountDomId("reset-row",value));
          row?.focus({preventScroll:true});
          row?.scrollIntoView({block:"nearest",inline:"nearest",behavior:"instant"});
        });
      }
      return true;
    }
    case "insight-example-next":
      if(!prefs.example || !exampleSessions.some(s=>s.id===value)) return false;
      prefs.exampleNext=value; return true;
    case "insight-bucket": prefs.bucket=prefs.bucket===value?"":value; prefs.heatKey=""; return true;
    case "insight-heat": prefs.heatKey=prefs.heatKey===value?"":value; prefs.bucket=""; return true;
    case "insight-clear": break;
    case "insight-rate-model": prefs.rateModel=value; prefs.rateNotice=""; return true;
    case "insight-rate-save":
    case "insight-rate-remove": {
      if(prefs.example || !source(state,true).usage.some(row=>modelKey(row)===value)) return false;
      if(action==="insight-rate-remove") delete prefs.rates[value];
      else {
        const editor=button.closest(".ix-rate-editor"),rate={};
        for (const field of rateFields) {
          const input=editor?.querySelector('[name="'+field+'"]');
          if(!input || input.value.trim()==="" || !validRate(input.valueAsNumber)) {
            input?.reportValidity(); return true;
          }
          rate[field]=input.valueAsNumber;
        }
        const write=editor?.querySelector('[name="cacheWriteInput"]');
        if(write?.value.trim()) {
          if(!validRate(write.valueAsNumber)) { write.reportValidity(); return true; }
          rate.cacheWriteInput=write.valueAsNumber;
        }
        prefs.rates[value]=rate;
      }
      prefs.rateForm=++rateFormVersion;
      try {
        localStorage.setItem(rateKey(prefs.workspaceId),JSON.stringify(prefs.rates));
        prefs.rateNotice=action==="insight-rate-save"?"Rates saved on this device.":"Rates removed.";
      } catch { prefs.rateNotice="Rates apply in this window. Device storage is unavailable."; }
      return true;
    }
    default: return false;
  }
  prefs.bucket=""; prefs.heatKey="";
  return true;
}

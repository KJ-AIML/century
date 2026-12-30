import { agentFace } from "./faces.js";
import { avatar, esc, icon, modes } from "./visuals.js";
import * as sk from "./skeleton.js";
import { T, chatTh } from "./chat-th.js";
import { backendText } from "./backend-th.js";

const IS_MAC = typeof navigator !== "undefined" && /Mac/i.test(navigator.platform || navigator.userAgent || "");
const THIS_MACHINE = IS_MAC ? "This Mac" : "This PC";
const thisMachine = () => T(THIS_MACHINE, IS_MAC ? "Mac เครื่องนี้" : "PC เครื่องนี้");

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const PAGES = ["quotas", "costs", "tokens", "bycard"];
const pageName = key => ({ quotas:T("Quotas", "โควตา"), costs:T("Costs", "ค่าใช้จ่าย"), tokens:T("Tokens", "โทเค็น"), bycard:T("By card","ต่อการ์ด") })[key];
const integer = new Intl.NumberFormat(undefined, { maximumFractionDigits:0 });
const compact = new Intl.NumberFormat(undefined, { notation:"compact", maximumFractionDigits:2 });
// Dates follow the app language; English keeps the OS format.
const dates = options => {
  const own = new Intl.DateTimeFormat(undefined, options), thai = new Intl.DateTimeFormat("th-TH", options);
  return { format: value => (chatTh() ? thai : own).format(value) };
};
const shortDate = dates({ month:"short", day:"numeric" });
const clock = dates({ hour:"numeric", minute:"2-digit" });
const dayName = dates({ weekday:"short" });
const moment = dates({ month:"short", day:"numeric", hour:"numeric", minute:"2-digit" });
const measured = value => typeof value === "number" && Number.isFinite(value) && value >= 0;
const timestamp = value => measured(value) && value > 0 && value < 8.64e15;
const nowFor = state => timestamp(state.insightNow) ? state.insightNow : Date.now();
const NOUNS_TH = { window:"รอบ", account:"บัญชี", "queryable account":"บัญชีที่ตรวจได้", report:"รายงาน", "usage report":"รายงานการใช้งาน",
  "local estimate":"รายงานที่ประมาณเอง", turn:"รอบ", day:"วัน", hour:"ชั่วโมง", minute:"นาที" };
const count = (n, noun) => integer.format(n) + " " + T(noun + (n === 1 ? "" : "s"), NOUNS_TH[noun]);
const pct = value => measured(value) ? integer.format(value) + "%" : "—";
const number = value => measured(value) ? integer.format(value) : "—";
const small = value => measured(value) ? compact.format(value) : "—";
const money = value => !measured(value) ? "—" : value.toLocaleString(undefined, {
  style:"currency",currency:"USD",minimumFractionDigits:2,maximumFractionDigits:value > 0 && value < .01 ? 5 : 2
});
const stamp = value => timestamp(value) ? moment.format(value) : T("Unavailable", "ไม่มีข้อมูล");
const modelKey = row => JSON.stringify([row.provider || "", row.model || ""]);
const leftText = value => T(value + " left", "เหลือ " + value);
const lowQuota = (n, limit) => T("Low quota: " + count(n, "window") + " at or under " + limit + "%.", `โควตาใกล้หมด: ${n} รอบเหลือไม่เกิน ${limit}%`);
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
      bucket:"", heatKey:"", selectedReset:"", selectedAccount:"", detailAccounts:[],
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
  if (state.view==="bycard") return "project";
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
      sessions: Array.isArray(loc.sessions) ? loc.sessions.map(s => ({ ...s, name: backendText(s.name) })) : [],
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
  return state.data?.workspaces?.find(row => row.id === state.workspaceId)?.name || T("Workspace", "โปรเจกต์");
}
function control(action, value, label, selected, cls="ix-segment", extra="") {
  return '<button type="button" class="'+cls+'" data-act="insight-'+action+'" data-id="'+esc(value)+
    '" aria-pressed="'+(value===selected)+'"'+extra+'>'+label+'</button>';
}
function nav(view,label,cls="ix-nav") {
  return '<button type="button" class="'+cls+'" data-act="nav" data-view="'+view+'">'+label+'</button>';
}
const threshold = state => [10,15,20,25,30].includes(Number(state?.quotaAlertThreshold)) ? Number(state.quotaAlertThreshold) : 20;
// Meter tones (COMPONENTS.md "Meter"): ok >= 50 %, warn >= 15 %, danger below. Text never relies on the colour:
// every meter has its number next to it.
function meterTone(value) { return !measured(value) ? "quiet" : value>=50 ? "ok" : value>=15 ? "warn" : "danger"; }
function meter(value, label) {
  const width = measured(value) ? Math.max(0, Math.min(100, value)) : 0;
  return '<span class="ix-meter '+meterTone(value)+(measured(value)?'':' is-unreported')+'" role="meter" aria-valuemin="0" aria-valuemax="100"'+
    (measured(value)?' aria-valuenow="'+Math.round(width)+'"':'')+' aria-label="'+esc(label)+'"><i style="width:'+width.toFixed(1)+'%"></i></span>';
}
function liveSources(state) {
  return effectiveSourceMode(state, insightPreferences(state)) === "local" && Array.isArray(state.liveQuotas?.accounts) ? state.liveQuotas.accounts : [];
}
function headActions(state, prefs, view) {
  const hasLocal = Boolean(state.localInsights && Array.isArray(state.localInsights.tools));
  const current = effectiveSourceMode(state, prefs);
  const sourceSwitch = '<div class="ix-seg ix-source-switch" role="group" aria-label="' + T("Data source", "แหล่งข้อมูล") + '">'+
    (hasLocal && view!=="bycard" ? control("source","local",thisMachine(),current) : "") +
    control("source","project",T("Project", "โปรเจกต์"),current)+control("source","example",T("Example data", "ข้อมูลตัวอย่าง"),current)+'</div>';
  if(view==="bycard") return '<div class="ix-head-controls">'+sourceSwitch+'</div>';
  let actions = "";
  if (view === "quotas") {
    if (current === "local") {
      const busy = state.liveQuotasLoading === "all";
      actions = '<button type="button" class="ix-btn" data-act="insight-refresh-live-quotas" title="' + T("Check every account again", "ตรวจทุกบัญชีอีกครั้ง") + '">'+icon("refresh",14)+'<span>'+(busy?T("Refreshing…", "กำลังรีเฟรช…"):T("Refresh", "รีเฟรช"))+'</span></button>';
    }
  } else {
    if (current === "local") actions += '<button type="button" class="ix-icon-btn ix-refresh" data-act="insight-refresh-local" title="' + T("Re-scan local CLI logs", "อ่านบันทึก CLI ในเครื่องอีกครั้ง") + '" aria-label="' + T("Re-scan local CLI logs", "อ่านบันทึก CLI ในเครื่องอีกครั้ง") + '">'+icon("refresh",14)+'</button>';
    actions += '<details class="ix-menu" data-expand="insight-export"><summary class="ix-btn" aria-label="' + T("Export report", "ส่งออกรายงาน") + '">'+icon("file",14)+'<span>' + T("Export", "ส่งออก") + '</span>'+icon("down",12)+'</summary>'+
      '<div class="ix-menu-pop" role="group" aria-label="' + T("Export", "ส่งออก") + '">'+
      '<button type="button" class="ix-export" data-act="insight-export-csv" title="' + T("Export usage and cost report as CSV", "ส่งออกรายงานการใช้งานและค่าใช้จ่ายเป็น CSV") + '">'+icon("list",14)+'<span>' + T("Export CSV", "ส่งออก CSV") + '</span></button>'+
      '<button type="button" class="ix-export" data-act="insight-export-md" title="' + T("Export usage and cost report as Markdown", "ส่งออกรายงานการใช้งานและค่าใช้จ่ายเป็น Markdown") + '">'+icon("copy",14)+'<span>' + T("Export Markdown", "ส่งออก Markdown") + '</span></button>'+
      '</div></details>';
  }
  return '<div class="ix-head-controls">'+sourceSwitch+actions+'</div>';
}

function tone(value) { return meterTone(value); }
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
function countdown(at, now) {
  if (!timestamp(at) || at <= now) return "";
  const mins = Math.max(1, Math.ceil((at - now) / 60_000));
  const days = Math.floor(mins / 1440), hours = Math.floor((mins % 1440) / 60), rest = mins % 60;
  if (days > 0) return T("in " + days + " d" + (hours ? " " + hours + " h" : ""), "อีก " + days + " วัน" + (hours ? " " + hours + " ชม." : ""));
  if (hours > 0) return T("in " + hours + " h" + (rest ? " " + rest + " min" : ""), "อีก " + hours + " ชม." + (rest ? " " + rest + " นาที" : ""));
  return T("in " + rest + " min", "อีก " + rest + " นาที");
}
export function resetText(at, now) {
  if (!timestamp(at)) return T("Reset time unavailable", "ไม่ทราบเวลารีเซ็ต");
  if (at <= now) return T("Window ended ", "รอบนี้จบเมื่อ ") + stamp(at);
  if (at - now < DAY) return T("Resets ", "รีเซ็ต") + countdown(at, now);
  return T("Resets ", "รีเซ็ต ") + dayName.format(at) + " " + clock.format(at);
}
const pctText = value => measured(value) ? (Number.isInteger(value) ? value : value.toFixed(1)) + "%" : "—";
function liveLowest(acc) {
  let best = null;
  for (const group of Array.isArray(acc.groups) ? acc.groups : []) for (const row of group.rows || []) {
    if (measured(row.remainingPercent) && (!best || row.remainingPercent < best.row.remainingPercent)) best = { group, row };
  }
  return best;
}
// Title-bar chip (COMPONENTS.md "Title chip"): the lowest remaining window, saffron at or under the threshold.
export function quotaStrip(state) {
  const data = source(state), now = nowFor(state), limit = threshold(state);
  const accounts = accountRows(data);
  const readings = [];
  for (const account of accounts) {
    const left = tightest(account, now);
    readings.push({ name: account.label, provider: account.provider, left, title: account.label + " · " + (measured(left) ? leftText(pct(left)) : T("No current window", "ไม่มีรอบที่ใช้อยู่")) });
  }
  const live = data.example ? [] : liveSources(state);
  for (const acc of live) {
    const low = liveLowest(acc);
    readings.push({ name: acc.provider || acc.label, provider: acc.provider, left: low ? low.row.remainingPercent : null,
      title: (acc.label || acc.provider) + " · " + (low ? leftText(pctText(low.row.remainingPercent)) : T("No current window", "ไม่มีรอบที่ใช้อยู่")) });
  }
  const lowest = readings.filter(r => measured(r.left)).sort((a, b) => a.left - b.left)[0];
  const sessionLow = accounts.reduce((n, a) => n + a.windows.filter(w => { const left = remaining(w, now); return measured(left) && left <= limit; }).length, 0);
  const liveLow = data.example ? 0 : collectLiveLowQuotas(live, now, limit).alerts.length;
  const lowCount = sessionLow + liveLow;
  // The title-bar chip follows the language (blind test 2 #15) even before the conversation language is set.
  const th = state.settings?.language === "th";
  const prefix = th ? (data.example ? "ตัวอย่างโควตา" : "โควตา") : data.example ? "Example quotas" : "Quotas";
  const lowText = lowCount ? (th ? `${lowCount} รอบเหลือไม่เกิน ${limit}%` : count(lowCount, "window") + " at or under " + limit + "%") : "";
  const summary = [prefix + (lowest ? (th ? ": ต่ำสุด " + lowest.name + " เหลือ " + pctText(lowest.left) : ": lowest " + lowest.name + " " + pctText(lowest.left) + " left") : ""), lowText].filter(Boolean).join(". ");
  const title = readings.map(r => r.title).join(" | ") + (lowText ? " | " + lowText : "");
  const isLow = lowest && lowest.left <= limit;
  return '<button type="button" id="quota-trigger" class="ix-quota-trigger title-chip'+(isLow ? " is-low" : "")+'" data-act="quota-menu" aria-controls="quota-popover" aria-expanded="'+
    Boolean(state.quotaOpen)+'" aria-haspopup="dialog" aria-label="'+esc(summary)+'" title="'+esc(title || prefix)+'">'+icon("clock",14)+
    (lowest
      ? '<span class="ix-trigger-label">'+esc(lowest.name)+'</span><b class="ix-chip-pct">'+esc(pctText(lowest.left))+'</b>'
      : '<span class="ix-trigger-label">'+esc(prefix)+'</span>')+
    (lowCount > 1 ? '<small class="ix-chip-more">'+esc(lowCount + (th ? " ใกล้หมด" : " low"))+'</small>' : "")+'</button>';
}

export function windowRow(name, left, resetLine, limit, opts = {}) {
  const low = measured(left) && left <= limit;
  const value = opts.value || (measured(left) ? (opts.short ? pctText(left) : leftText(pctText(left))) : "—");
  return '<div class="ix-window'+(low ? " is-low" : "")+'"><div class="ix-window-head"><span class="ix-window-name">'+(opts.lead || "")+'<span>'+esc(name)+'</span></span>'+
    '<strong class="ix-window-val">'+esc(value)+'</strong></div>'+meter(left, name + ", " + (measured(left) ? leftText(pctText(left)) : T("no current reading", "ยังไม่มีค่าล่าสุด")))+
    (resetLine ? '<small>'+esc(resetLine)+'</small>' : '')+'</div>';
}
function windowBars(account, now, limit, mini=false) {
  if (!account.windows.length) return '<p class="ix-quiet">' + T("This session has no quota report.", "เซสชันนี้ยังไม่รายงานโควตา") + '</p>';
  return '<div class="ix-windows">'+account.windows.map(w => {
    const text = backendText(w.label) || (measured(w.windowMinutes) ? number(w.windowMinutes) + T(" min", " นาที") : T("Reported window", "รอบที่รายงาน"));
    return windowRow(text, remaining(w, now), resetText(w.resetsAt, now), limit, { short: mini });
  }).join("")+'</div>';
}

export function quotasPopover(state) {
  const data = source(state), now = nowFor(state), limit = threshold(state);
  // This Mac lists every local CLI as a session; only the ones that report a window belong here.
  const accounts = accountRows(data).filter(a => !data.local || a.windows.length);
  const live = data.example ? [] : liveSources(state);
  const subtitle = data.example ? T("Example data", "ข้อมูลตัวอย่าง") : data.local ? T(`${THIS_MACHINE} · local CLIs`, `${thisMachine()} · CLI ในเครื่อง`) : projectLabel(state);
  const sessionRows = accounts.map(account => account.windows.length
    ? account.windows.map(w => windowRow(account.label + " · " + windowLabel(w), remaining(w, now), resetText(w.resetsAt, now), limit,
        { short: true, lead: avatar(account.provider, "tiny") })).join("")
    : '<div class="ix-window"><div class="ix-window-head"><span class="ix-window-name">'+avatar(account.provider, "tiny")+'<span>'+esc(account.label)+
      '</span></span></div><p class="ix-quiet">' + T("This session has no quota report.", "เซสชันนี้ยังไม่รายงานโควตา") + '</p></div>').join("");
  const liveRows = live.map(acc => {
    const low = liveLowest(acc);
    if (!low) return "";
    return windowRow((acc.provider || acc.label) + " · " + (backendText(low.row.label) || backendText(low.group.title) || T("Window", "รอบ")), low.row.remainingPercent,
      timestamp(low.row.resetAtMs) ? resetText(low.row.resetAtMs, now) : backendText(low.row.detail || ""), limit, { short: true, lead: avatar(acc.provider, "tiny") });
  }).join("");
  return '<section class="ix-pop"><header><h2>' + T("Quota windows", "รอบโควตา") + '</h2><span>'+esc(subtitle)+
    '</span><button class="ix-close" type="button" data-act="quota-menu" aria-label="' + T("Close quota details", "ปิดรายละเอียดโควตา") + '">'+icon("x",14)+
    '</button></header><div class="ix-pop-list">'+((liveRows + sessionRows) ||
      '<p class="ix-quiet">' + T("Quota windows appear when a session reports a limit.", "รอบโควตาจะแสดงเมื่อเซสชันรายงานโควตา") + '</p>')+'</div>'+
    '<footer>'+nav("quotas",T('View quotas and resets ', 'ดูโควตาและเวลารีเซ็ต ')+icon("right",13),"ix-link")+'</footer></section>';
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
  return backendText(w.label) || duration(w.windowMinutes) || T("Reported window", "รอบที่รายงาน");
}
function accountDetails(account, now) {
  function pair(label,value) {
    return value ? '<div><dt>'+esc(label)+'</dt><dd>'+esc(value)+'</dd></div>' : '';
  }
  const sessionMode=account.mode==="native"?T("Terminal","เทอร์มินัล"):modes[account.mode];
  const meta=pair(T("Session", "เซสชัน"),account.sessionName)+pair(T("Connection", "การเชื่อมต่อ"),sessionMode)+
    pair(T("Latest report", "รายงานล่าสุด"),timestamp(account.observedAt)?stamp(account.observedAt):null);
  const windows=account.windows.map(w=>{
    const left=remaining(w,now), ended=timestamp(w.resetsAt) && w.resetsAt<=now;
    const current=measured(left)?leftText(pct(left)):ended?T("Window ended","รอบนี้จบแล้ว"):T("Unavailable","ไม่มีข้อมูล");
    const used=measured(w.usedPercent)&&w.usedPercent<=100?pct(w.usedPercent):null;
    const facts=pair(T("Window length", "ความยาวรอบ"),duration(w.windowMinutes))+pair(T("Last reported use", "ใช้ไปตามรายงานล่าสุด"),used)+
      pair(ended?T("Ended", "จบเมื่อ"):T("Reset time", "เวลารีเซ็ต"),timestamp(w.resetsAt)?stamp(w.resetsAt):null)+
      pair(T("Observed", "ตรวจเมื่อ"),timestamp(w.observedAt)?stamp(w.observedAt):null);
    return '<li><header><strong>'+esc(windowLabel(w))+'</strong><span class="'+tone(left)+'">'+current+'</span></header>'+
      (facts?'<dl>'+facts+'</dl>':'')+'</li>';
  }).join("");
  return '<div class="ix-card-details">'+(meta?'<dl>'+meta+'</dl>':'')+
    (windows?'<ul>'+windows+'</ul>':'<p class="ix-quiet">' + T("This session has no quota report.", "เซสชันนี้ยังไม่รายงานโควตา") + '</p>')+'</div>';
}
const accountDomId=(part, id)=>"ix-"+part+"-"+encodeURIComponent(id);
// Session quota card (the account map / orbit was retired in R10; KJ agreed cards replace it).
function accountCard(account, data, prefs, now, highlighted, limit) {
  const observed = timestamp(account.observedAt) ? T("Reported ","รายงานเมื่อ ")+stamp(account.observedAt) : account.windows.length ? T("Report time unavailable", "ไม่ทราบเวลารายงาน") : T("No report yet", "ยังไม่มีรายงาน");
  const detailed=prefs.detailAccounts?.includes(account.sessionId);
  const bodyId=accountDomId("quota-body",account.sessionId);
  const flip='<button type="button" class="ix-link ix-flip" data-act="insight-flip" data-id="'+esc(account.sessionId)+
    '" aria-label="'+esc((detailed?T("Show overview of ", "ดูภาพรวมของ "):T("Show quota details for ", "ดูรายละเอียดโควตาของ "))+account.label)+'" aria-expanded="'+Boolean(detailed)+
    '" aria-controls="'+esc(bodyId)+'">'+(detailed?T("Overview", "ภาพรวม"):T("Details", "รายละเอียด"))+'</button>';
  const use = data.example ?
    '<button type="button" class="ix-link" data-act="insight-example-next" aria-pressed="'+(prefs.exampleNext===account.sessionId)+'" data-id="'+esc(account.sessionId)+'">'+
      (prefs.exampleNext===account.sessionId?T("Selected in example", "เลือกในตัวอย่างแล้ว"):T("Preview selection", "ลองเลือก"))+' '+icon("right",12)+'</button>' :
    data.local ? "" :
    '<button type="button" class="ix-link" data-act="insight-use-session" data-id="'+esc(account.sessionId)+'">'+T("Use session","ใช้เซสชันนี้")+' '+icon("arrow",13)+'</button>';
  const left = tightest(account, now);
  return '<article class="ix-card ix-account'+(measured(left) && left<=limit ? ' is-low' : '')+(highlighted?' is-linked':'')+'" data-face="'+(detailed?'details':'overview')+'" data-account="'+esc(account.sessionId)+'">'+
    '<header class="ix-card-head">'+avatar(account.provider,"small")+'<h3>'+esc(account.label)+'</h3><span class="ix-card-sub">'+esc(account.provider||T("Session", "เซสชัน"))+'</span></header>'+
    '<div class="ix-card-face" id="'+esc(bodyId)+'">'+(detailed?accountDetails(account,now):windowBars(account,now,limit))+'</div>'+
    '<footer class="ix-card-foot"><small>'+esc(observed)+'</small><div>'+flip+use+'</div></footer></article>';
}
function resetsPanel(accounts,events,selection,now) {
  const start=periodStart(now,0), end=periodStart(now,7);
  const selected=selection.event;
  let body = '<p class="ix-empty-small">' + T("No upcoming reset times were reported for this week.", "สัปดาห์นี้ยังไม่มีเวลารีเซ็ตที่รายงาน") + '</p>';
  if (accounts.length) {
    const byAccount=new Map();
    for(const event of events) {
      if(!byAccount.has(event.account)) byAccount.set(event.account,[]);
      byAccount.get(event.account).push(event);
    }
    const days = Array.from({length:7},(_,i)=>'<span>'+esc(dayName.format(periodStart(now,i)))+'</span>').join("");
    const nowAt=((now-start)/(end-start)*100).toFixed(2);
    const lines=accounts.map(account=>{
      const hits=byAccount.get(account) || [];
      const linked=selection.account===account;
      return '<div class="ix-lane'+(linked?' is-linked':'')+'" data-account="'+esc(account.sessionId)+'"><button type="button" class="ix-lane-label" id="'+
        esc(accountDomId("reset-row",account.sessionId))+'" data-act="insight-account" data-focus="timeline" data-id="'+esc(account.sessionId)+
        '" aria-pressed="'+linked+'" title="'+esc(account.label)+'">'+avatar(account.provider,"tiny")+'<span>'+esc(account.label)+'</span></button><div class="ix-track">'+
        '<i class="ix-now" style="left:'+nowAt+'%" title="' + T("Now", "ตอนนี้") + '" aria-hidden="true"></i>'+
        (hits.length?'':'<small class="ix-no-reset">' + T("No reset reported", "ไม่มีเวลารีเซ็ต") + '</small>')+hits.map((event,index)=>{
        const at=event.window.resetsAt;
        const percent=((at-start)/(end-start))*100;
        const overlap=index>0 && at-hits[index-1].window.resetsAt<(end-start)*.04;
        return '<button type="button" class="ix-pin'+(overlap?' stacked':'')+'" style="left:clamp(6px,'+percent.toFixed(3)+'%,calc(100% - 6px))" '+
          'data-act="insight-reset" data-id="'+esc(event.key)+'" aria-pressed="'+(event===selected)+'" title="'+esc(account.label+" · "+windowLabel(event.window)+" · "+stamp(at))+
          '" aria-label="'+esc(account.label+" · "+windowLabel(event.window)+T(" resets "," รีเซ็ต ")+stamp(at))+'"></button>';
      }).join("")+'</div></div>';
    }).join("");
    const reading=selected?esc(windowLabel(selected.window))+T(' resets ',' รีเซ็ต ')+esc(stamp(selected.window.resetsAt)):T('No reset time reported for this week.','สัปดาห์นี้ไม่มีเวลารีเซ็ตที่รายงาน');
    body='<div class="ix-timeline">'+lines+'<div class="ix-axis" aria-hidden="true"><span></span><div>'+days+'</div></div></div>'+
      '<p class="ix-reading" aria-live="polite">'+icon("clock",14)+'<strong>'+esc(selection.account.label)+'</strong> · '+reading+'</p>';
  }
  return '<section class="ix-section ix-resets"><h2 class="ix-h">'+T("Upcoming resets","การรีเซ็ตที่กำลังมา")+' <span>'+T("next 7 days · local time","7 วันข้างหน้า · เวลาเครื่องนี้")+' · '+esc(shortDate.format(start)+" – "+shortDate.format(end-1))+
    '</span></h2><div class="ix-panel">'+body+'</div></section>';
}
function localToolsPanel(data) {
  if (!data.local || !Array.isArray(data.tools) || !data.tools.length) return "";
  const sessionByProvider = new Map((data.sessions || []).map(s => [s.provider, s]));
  const rows = data.tools.map(tool => {
    const s = sessionByProvider.get(tool.provider);
    const reports = s?.recentReports || 0;
    const extras = [];
    if (measured(s?.recentCostUsd) && s.recentCostUsd > 0) extras.push("≈ " + money(s.recentCostUsd));
    if (Array.isArray(s?.surfaces) && s.surfaces.length > 1) extras.push(s.surfaces.join(" · "));
    const note = reports ? "" : (tool.installed ? T("No recent local logs (30d)", "ไม่มีบันทึกในเครื่องช่วง 30 วัน") : T("Install CLI on PATH", "ติดตั้ง CLI ให้อยู่ใน PATH"));
    return '<tr><th scope="row"><span class="ix-tool-brand">' + avatar(tool.provider, "tiny") + '<strong>' + esc(tool.provider) + '</strong>' +
      ((extras.length || note) ? '<small>' + esc([note, ...extras].filter(Boolean).join(" · ")) + '</small>' : '') + '</span></th>' +
      '<td><span class="ix-tag ' + (tool.installed ? "ok" : "quiet") + '">' + (tool.installed ? T("Installed", "ติดตั้งแล้ว") : T("Not found", "ไม่พบ")) + '</span></td>' +
      '<td class="num">' + (reports ? number(reports) : "—") + '</td>' +
      '<td class="num">' + (reports ? small(s?.recentTokens || 0) : "—") + '</td>' +
      '<td class="num">' + (measured(s?.cacheHitPct) ? esc(pctText(s.cacheHitPct)) : "—") + '</td>' +
      '<td>' + (s?.lastActiveAt ? esc(stamp(s.lastActiveAt)) : "—") + '</td></tr>';
  }).join("");
  return `<section class="ix-section ix-local-tools"><h2 class="ix-h">${T(`AI tools on ${IS_MAC ? "this Mac" : "this PC"} <span>last 30 days</span>`, `เครื่องมือ AI บน ${thisMachine()} <span>30 วันล่าสุด</span>`)}</h2>` +
    '<div class="ix-panel ix-table-wrap"><table class="ix-table"><thead><tr><th scope="col">' + T("Tool", "เครื่องมือ") + '</th><th scope="col">' + T("Status", "สถานะ") + '</th><th scope="col" class="num">' + T("Turns", "รอบ") + '</th>' +
    '<th scope="col" class="num">' + T("Tokens", "โทเค็น") + '</th><th scope="col" class="num">' + T("Cache", "แคช") + '</th><th scope="col">' + T("Last active", "ใช้ล่าสุด") + '</th></tr></thead><tbody>' + rows + '</tbody></table></div></section>';
}
function quotaSelection(accounts,events,prefs) {
  const explicit=accounts.find(account=>account.sessionId===prefs.selectedAccount);
  const event=events.find(item=>item.key===prefs.selectedReset && (!explicit || item.account===explicit)) ||
    (explicit?events.find(item=>item.account===explicit):events[0]);
  return {event,account:explicit || event?.account || accounts[0]};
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
            resetAtMs: row.resetAtMs,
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

function renderLowQuotaBanner(allAccounts, now, limit = 20) {
  const { alerts, healthyByProvider } = collectLiveLowQuotas(allAccounts, now, limit);
  if (!alerts.length) return "";
  const items = alerts.slice(0, 3).map(a => {
    const cd = countdown(a.resetAtMs, now);
    return '<span class="ix-banner-item">' + esc(a.label) + ' · ' + esc(a.group ? backendText(a.group) + " · " : "") + esc(backendText(a.window)) + T(' has <b>' + esc(a.pctText) + ' left</b>', ' <b>เหลือ ' + esc(a.pctText) + '</b>') +
      (cd ? T(', resets ', ' รีเซ็ต') + esc(cd) : '') + T('.', '') + '</span>';
  }).join(" ");
  const more = alerts.length > 3 ? '<span class="ix-banner-item">' + esc(T("+" + (alerts.length - 3) + " more.", "และอีก " + (alerts.length - 3) + " รอบ")) + '</span>' : "";
  const healthy = [];
  for (const [prov, list] of healthyByProvider.entries()) {
    if (alerts.some(a => a.provider === prov) && list.length) {
      healthy.push(prov + ": " + list.map(x => `${x.label} (${pctText(x.minRem)})`).join(", "));
    }
  }
  return '<section class="ix-banner is-warn" role="region" aria-label="' + T("Low quota alerts", "เตือนโควตาใกล้หมด") + '">' + icon("alert", 16) +
    '<p><strong>' + lowQuota(alerts.length, limit) + '</strong> ' + items + more +
    (healthy.length ? ' <span class="ix-banner-item">' + T("Healthy accounts: ", "บัญชีที่ยังเหลือพอ: ") + esc(healthy.join(" · ")) + T(".", "") + '</span>' : '') + '</p>' +
    '<button type="button" class="ix-link ix-banner-limit" data-act="settings-page" data-id="agents" title="' + T("Change the low-quota warning in Settings", "เปลี่ยนระดับเตือนโควตาในการตั้งค่า") + '">' + T("Threshold ", "เตือนที่ ") + limit + '%</button></section>';
}

function liveCard(state, acc, now, limit) {
  const refreshing = state.liveQuotasLoading === acc.id;
  const groups = Array.isArray(acc.groups) ? acc.groups : [];
  const body = groups.map(group => {
    const rows = (group.rows || []).map(row => {
      const rem = row.remainingPercent;
      const value = row.quotaAvailable ? T("Quota available", "ยังมีโควตา") : measured(rem) ? leftText(pctText(rem)) : T("Unavailable", "ไม่มีข้อมูล");
      const sub = timestamp(row.resetAtMs) ? resetText(row.resetAtMs, now) : backendText(row.detail) || "";
      return windowRow(backendText(row.label) || T("Window", "รอบ"), measured(rem) ? rem : null, sub, limit, { value });
    }).join("");
    const titled = groups.length > 1 || group.description;
    return '<div class="ix-live-group">' + (titled ? '<h4>' + esc(backendText(group.title)) + '</h4>' : '') +
      (group.description ? '<p class="ix-quiet">' + esc(group.description) + '</p>' : '') + rows + '</div>';
  }).join("");
  const note = acc.status === "error" && acc.error
    ? '<p class="ix-live-note is-err">' + esc(backendText(acc.error)) + '</p>'
    : acc.status === "info" && acc.info
      ? '<p class="ix-live-note">' + esc(backendText(acc.info)) + '</p>'
      : !groups.length ? '<p class="ix-live-note">' + T("No active quota buckets returned for this account.", "บัญชีนี้ยังไม่ส่งข้อมูลโควตามา") + '</p>' : "";
  const low = liveLowest(acc);
  return '<article class="ix-card ix-live-card' + (low && low.row.remainingPercent <= limit ? " is-low" : "") + '">' +
    '<header class="ix-card-head">' + avatar(acc.provider, "small") + '<h3 title="' + esc(acc.label) + '">' + esc(acc.label) + '</h3>' +
    (acc.plan ? '<span class="ix-card-sub">' + esc(acc.plan) + '</span>' : '') +
    '<button type="button" class="ix-icon-btn" data-act="insight-refresh-quota-account" data-id="' + esc(acc.id) + '" aria-label="' +
    esc((refreshing ? T("Refreshing ", "กำลังรีเฟรช ") : T("Refresh quota for ", "รีเฟรชโควตาของ ")) + acc.label) + '" title="' + (refreshing ? T("Refreshing…", "กำลังรีเฟรช…") : T("Refresh quota", "รีเฟรชโควตา")) + '"' + (refreshing ? ' aria-busy="true"' : '') + '>' +
    icon("refresh", 14) + '</button></header>' +
    '<div class="ix-card-face">' + body + note + '</div>' +
    '<footer class="ix-card-foot"><small>' + (acc.fetchedAt ? T("Updated ", "อัปเดต ") + esc(clock.format(acc.fetchedAt)) : (refreshing ? T("Refreshing…", "กำลังรีเฟรช…") : "")) + '</small></footer></article>';
}

/** K-12: one live quota card while the accounts are queried (avatar, name, two windows with meters). */
function quotaCardSkeleton() {
  const windowRows = '<div>' + sk.line(60) + sk.line(40) + '</div>' + sk.line("100%") + sk.line(90);
  return '<div class="sk-quota-card"><div class="sk-quota-head">' + sk.avatar(20) + sk.line(110) + sk.icon(14) + '</div>' + windowRows + windowRows + '</div>';
}

function liveQuotasPanel(state, data, prefs, now, limit) {
  if (!data.local) return "";
  const live = state.liveQuotas;
  const loadingAll = state.liveQuotasLoading === "all";
  const allAccounts = Array.isArray(live?.accounts) ? live.accounts : [];
  const providerCounts = new Map();
  for (const acc of allAccounts) providerCounts.set(acc.provider, (providerCounts.get(acc.provider) || 0) + 1);
  const activeProv = prefs.liveProvider && providerCounts.has(prefs.liveProvider) ? prefs.liveProvider : "";
  const query = String(prefs.liveSearch || "").trim().toLowerCase();
  const visible = allAccounts.filter(acc => {
    if (activeProv && acc.provider !== activeProv) return false;
    if (query && !`${acc.provider} ${acc.label} ${acc.plan || ""}`.toLowerCase().includes(query)) return false;
    return true;
  });
  const pills = '<div class="ix-seg" role="group" aria-label="' + T("Filter accounts by provider", "กรองบัญชีตามผู้ให้บริการ") + '">' +
    '<button type="button" class="ix-segment" data-act="insight-live-provider" data-id="" aria-pressed="' + (!activeProv) + '">' + T("All", "ทั้งหมด") + ' <b>' + allAccounts.length + '</b></button>' +
    [...providerCounts.entries()].map(([prov, n]) =>
      '<button type="button" class="ix-segment" data-act="insight-live-provider" data-id="' + esc(prov) + '" aria-pressed="' + (activeProv === prov) + '" title="' + esc(count(n, "account")) + '">' +
      esc(prov) + (n > 1 ? ' <b>' + n + '</b>' : '') + '</button>').join("") + '</div>';
  // K-12: the first query shows a status line block and three quota cards; the words go to the screen reader.
  const querying = loadingAll && !allAccounts.length;
  const status = querying
    ? '<span class="ix-live-status">' + sk.line(140) + sk.status(T("Querying live account quotas…", "กำลังตรวจโควตาของบัญชี…")) + '</span>'
    : '<span class="ix-live-status" role="status">' + esc(count(allAccounts.length, "queryable account")) +
      (live?.fetchedAt ? T(' · Updated ', ' · อัปเดต ') + esc(clock.format(live.fetchedAt)) : '') + '</span>';
  const toolbar = '<div class="ix-toolbar">' + pills + status + '<span class="ix-grow"></span>' +
    '<input type="search" class="ix-search" data-change="insight-live-search" placeholder="' + T("Search accounts…", "ค้นหาบัญชี…") + '" value="' + esc(prefs.liveSearch || "") + '" aria-label="' + T("Search accounts", "ค้นหาบัญชี") + '">' +
    '<button type="button" class="ix-btn ix-quiet-btn" data-act="insight-pick-cred-dir" title="' + T("Import an optional external OAuth credentials folder", "เพิ่มโฟลเดอร์ OAuth จากที่อื่น (ไม่บังคับ)") + '">' + icon("folder", 14) + '<span>' + T("Import OAuth folder", "เพิ่มโฟลเดอร์ OAuth") + '</span></button></div>';
  const cards = visible.map(acc => liveCard(state, acc, now, limit)).join("");
  const empty = !allAccounts.length && !loadingAll
    ? '<p class="ix-empty-small">' + T("No local CLI accounts found yet. Sign in via your own Claude Code, Codex CLI, or Pi CLI on this machine. Century reads only your own local logins (check Antigravity quota with /usage inside agy).", "ยังไม่พบบัญชี CLI ในเครื่อง ลงชื่อเข้าใช้ Claude Code, Codex CLI หรือ Pi CLI บนเครื่องนี้ก่อน Century อ่านเฉพาะบัญชีของคุณในเครื่องนี้ (ดูโควตา Antigravity ด้วย /usage ใน agy)") + '</p>'
    : !visible.length && !loadingAll ? '<p class="ix-empty-small">' + T("No accounts match this filter.", "ไม่มีบัญชีที่ตรงกับตัวกรอง") + '</p>' : "";
  return renderLowQuotaBanner(allAccounts, now, limit) + '<section class="ix-section ix-live-section" aria-label="' + T("Live account quotas", "โควตาของบัญชีตอนนี้") + '"' + (querying ? ' aria-busy="true"' : '') + '>' + toolbar +
    (cards ? '<div class="ix-card-grid">' + cards + '</div>' : querying ? '<div class="ix-card-grid" aria-hidden="true">' + sk.repeat(3, quotaCardSkeleton) + '</div>' : empty) + '</section>';
}

function sessionLowBanner(accounts, now, limit) {
  const low = [];
  for (const account of accounts) for (const w of account.windows) {
    const left = remaining(w, now);
    if (measured(left) && left <= limit) low.push({ account, w, left });
  }
  if (!low.length) return "";
  const items = low.slice(0, 3).map(({ account, w, left }) =>
    '<span class="ix-banner-item">' + esc(account.label + " · " + windowLabel(w)) + T(' has <b>' + esc(pct(left)) + ' left</b>, ', ' <b>เหลือ ' + esc(pct(left)) + '</b> ') + esc(resetText(w.resetsAt, now).replace(/^Resets/, "resets")) + T('.', '') + '</span>').join(" ");
  return '<section class="ix-banner is-warn" role="region" aria-label="' + T("Low quota alerts", "เตือนโควตาใกล้หมด") + '">' + icon("alert", 16) +
    '<p><strong>' + lowQuota(low.length, limit) + '</strong> ' + items + '</p>' +
    '<button type="button" class="ix-link ix-banner-limit" data-act="settings-page" data-id="agents" title="' + T("Change the low-quota warning in Settings", "เปลี่ยนระดับเตือนโควตาในการตั้งค่า") + '">' + T("Threshold ", "เตือนที่ ") + limit + '%</button></section>';
}

function quotasContent(state,data,prefs,now) {
  const limit=threshold(state);
  const allAccounts=accountRows(data);
  const accounts=data.local ? allAccounts.filter(a=>a.windows.length>0) : allAccounts;
  const events=resetEvents(accounts,now,periodStart(now,7)), selected=quotaSelection(accounts,events,prefs);
  let content=data.local
    ? ""
    : '<div class="ix-empty"><span class="ix-empty-icon">'+icon("chart",18)+'</span><h2>' + T("No sessions in this project", "โปรเจกต์นี้ยังไม่มีเซสชัน") + '</h2><p>' + T("Start a session to see the quota windows its provider reports, or choose Example data to explore the controls.", "เริ่มเซสชันเพื่อดูโควตาที่ผู้ให้บริการรายงาน หรือเลือก ข้อมูลตัวอย่าง เพื่อลองใช้หน้านี้") + '</p></div>';
  if (accounts.length) {
    content=(data.local ? '<h2 class="ix-h">' + T("Session windows <span>reported by sessions in this project</span>", "รอบโควตาของเซสชัน <span>รายงานโดยเซสชันในโปรเจกต์นี้</span>") + '</h2>' : sessionLowBanner(accounts,now,limit))+
      '<div class="ix-card-grid ix-account-grid">'+accounts.map(account=>accountCard(account,data,prefs,now,Boolean(prefs.selectedAccount)&&account===selected.account,limit)).join("")+'</div>';
  }
  return liveQuotasPanel(state,data,prefs,now,limit)+(content?'<section class="ix-section">'+content+'</section>':'')+
    (accounts.length||!data.local?resetsPanel(accounts,events,selected,now):"")+localToolsPanel(data);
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
  return '<label class="ix-picker"><span class="ix-sr">'+esc(label)+'</span><select data-change="insight-'+change+'" aria-label="'+esc(label)+'">'+
    '<option value="">'+esc(emptyLabel)+'</option>'+options.map(option=>
      '<option value="'+esc(option.id)+'"'+(option.id===selected?' selected':'')+'>'+esc(option.label)+'</option>').join("")+'</select>'+icon("down",12)+'</label>';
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
  // Values stay readable without colour: every bar has a label and a tooltip, and with 7 bars the
  // value is printed above each one.
  const showValues=buckets.length<=7 && !area;
  const last=buckets.length-1;
  const columns=buckets.map((b,i)=>{
    const summary=b.total.known ? amountFor(view,b.total.value)+(view==="tokens"?T(" tokens"," โทเค็น"):"") :
      b.rows.length ? (view==="costs"?T("Cost unavailable", "ไม่มีข้อมูลค่าใช้จ่าย"):T("Token count unavailable", "ไม่มีจำนวนโทเค็น")) : T("No reports", "ไม่มีรายงาน");
    const label=b.label+" · "+summary;
    return '<button type="button" class="ix-bucket'+(b.total.known?' has-value':'')+(i===last?' is-current':'')+'" data-act="insight-bucket" data-id="'+b.at+'" aria-pressed="'+(b===selected)+
      '" aria-label="'+esc(label)+'" title="'+esc(label)+'" style="--ix-height:'+((b.total.value||0)/ceiling*88).toFixed(2)+'%">'+
      (showValues&&b.total.known?'<span class="ix-bar-val" aria-hidden="true">'+esc(amountFor(view,b.total.value,true))+'</span>':'')+
      '<i aria-hidden="true"></i><span class="ix-tip" aria-hidden="true">'+esc(b.axis)+'<strong>'+esc(summary)+'</strong></span></button>';
  }).join("");
  const labels=buckets.map((b,i)=>'<span>'+((i===0 || i===buckets.length-1 || (buckets.length===24?i%6===0:buckets.length===30?i%5===0:true))?esc(b.axis):'')+'</span>').join("");
  const detail = selected ? '<p class="ix-reading" aria-live="polite">'+icon("clock",14)+'<strong>'+esc(selected.label)+'</strong><span>'+
    esc(count(selected.rows.length,"report"))+'</span>'+control("clear","",T("Show whole range", "ดูทั้งช่วง"),"-","ix-link")+'</p>' : '';
  const range=buckets.length ? shortDate.format(buckets[0].at)+(prefs.range==="day"?"":" – "+shortDate.format(buckets[last].at)) : "";
  return '<section class="ix-panel ix-usage"><div class="ix-panel-head"><h2>'+(prefs.range==="day"?T("By hour", "รายชั่วโมง"):T("By day", "รายวัน"))+'</h2><span>'+esc(range)+'</span></div>'+
    '<div class="ix-chart" role="group" aria-label="'+T((view==="costs"?"Cost":"Token")+" chart",view==="costs"?"กราฟค่าใช้จ่าย":"กราฟโทเค็น")+'"><div class="ix-chart-ticks" aria-hidden="true">'+
    [ceiling,ceiling/2,0].map(v=>'<span>'+esc(max || v===0 ? amountFor(view,v,true):"")+'</span>').join("")+'</div>'+
    '<div class="ix-plot'+(area?' ix-plot-area':'')+'" style="--ix-bins:'+buckets.length+'">'+
    (area&&max>=0?'<svg viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true">'+chartPoints(buckets,ceiling)+'</svg>':'')+columns+'</div>'+
    '<div></div><div class="ix-chart-labels" aria-hidden="true" style="--ix-bins:'+buckets.length+'">'+labels+'</div></div>'+detail+'</section>';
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
  let grid='<span></span>'+Array.from({length:24},(_,h)=>'<small>'+(h%6===0||h===23?String(h).padStart(2,"0"):'')+'</small>').join("");
  for(let day=-6;day<=0;day++){
    const dayStart=periodStart(now,day), d=new Date(dayStart);
    const dateLabel=shortDate.format(d);
    grid+='<span class="ix-heat-day">'+esc(dayName.format(d))+'</span>';
    for(let h=0;h<24;h++){
      const key=[d.getFullYear(),d.getMonth()+1,d.getDate(),h].join("/");
      const item=model.get(key), val=item?.total.value;
      const title=dateLabel+" "+String(h).padStart(2,"0")+":00";
      if(!item) {grid+='<i class="ix-heat-cell" title="'+esc(title+T(" · No reports"," · ไม่มีรายงาน"))+'"></i>';continue;}
      const level=measured(val) ? val===0 ? 0 : Math.ceil(Math.sqrt(val/(high||1))*4) : -1;
      const label=title+" · "+(measured(val)?amountFor(view,val)+(view==="tokens"?T(" tokens"," โทเค็น"):""):T("Measurement unavailable","ไม่มีค่าที่วัดได้"));
      grid+='<button type="button" class="ix-heat-cell" tabindex="-1" data-level="'+level+'" data-act="insight-heat" data-id="'+esc(key)+
        '" aria-pressed="'+(prefs.heatKey===key)+'" aria-label="'+esc(label)+'" title="'+esc(label)+'"></button>';
    }
  }
  return '<section class="ix-panel ix-heat"><div class="ix-panel-head"><h2>' + T("Activity by hour", "การใช้งานรายชั่วโมง") + '</h2><span>' + T("last 7 days · local time", "7 วันล่าสุด · เวลาเครื่องนี้") + '</span></div>'+
    '<div class="ix-heat-grid">'+grid+'</div><div class="ix-heat-foot">'+
    (choices.length?picker("heat",T("Inspect hour", "ดูรายชั่วโมง"),prefs.heatKey,choices,T("Inspect an hour…", "เลือกชั่วโมง…")):'<span>' + T("No activity in this range", "ช่วงนี้ไม่มีการใช้งาน") + '</span>')+
    '<span class="ix-scale" aria-label="' + T("Scale from lower to higher usage", "ระดับการใช้งานจากน้อยไปมาก") + '">'+T("Less","น้อย")+' <i data-level="1"></i><i data-level="2"></i><i data-level="3"></i><i data-level="4"></i> '+T("More","มาก")+'</span></div></section>';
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
  const text=view==="tokens"?T("Tokens", "โทเค็น"):"USD";
  return '<section class="ix-section ix-breakdown"><h2 class="ix-h">'+T("Model breakdown", "แยกตามโมเดล")+' <span>'+(prefs.bucket||prefs.heatKey?T("Selected period", "ช่วงที่เลือก"):T("Current range", "ช่วงปัจจุบัน"))+'</span></h2>'+
    (list.length?'<div class="ix-panel ix-table-wrap"><table class="ix-table"><thead><tr><th scope="col">' + T("Model / session", "โมเดล / เซสชัน") + '</th><th scope="col" class="num">' + T("Reports", "รายงาน") + '</th><th scope="col" class="num">'+text+'</th><th scope="col"><span class="ix-sr">' + T("Measurement", "ค่าที่วัด") + '</span></th></tr></thead><tbody>'+
    list.map(item=>'<tr><th scope="row"><span class="ix-tool-brand">'+avatar(item.provider,"tiny")+'<strong>'+esc(item.model||T("Model unavailable", "ไม่ทราบโมเดล"))+'</strong><span class="ix-dim">· '+esc(item.session||item.provider)+'</span></span></th><td class="num">'+number(item.n)+
    '</td><td class="num"><strong>'+amountFor(view,item.total.value)+'</strong></td><td class="ix-flag">'+
    (item.total.known>0 && item.total.known<item.n?'<span class="ix-tag">' + T("Partial", "บางส่วน") + '</span>':item.total.estimated?'<span class="ix-tag">' + T("Estimated", "ประมาณ") + '</span>':'')+'</td></tr>').join("")+
    '</tbody></table></div>':'<div class="ix-panel"><p class="ix-empty-small">' + T("No usage reports for this selection.", "ไม่มีรายงานการใช้งานในส่วนที่เลือก") + '</p></div>')+'</section>';
}
function transcriptImport(data) {
  if (data.example) return "";
  const available = data.sessions.filter(session => ["claude","grok"].includes(String(session.provider).toLowerCase()) &&
    ["linked","native"].includes(session.mode));
  if (!available.length) return "";
  return '<section class="ix-panel ix-import"><div><h2>' + T("Session transcripts", "บันทึกการทำงานของเซสชัน") + '</h2><p>' + T("Choose a local transcript to import usage for one session in this project.", "เลือกบันทึกในเครื่องเพื่อนำเข้าการใช้งานของหนึ่งเซสชันในโปรเจกต์นี้") + '</p></div>'+
    '<div class="ix-import-acts">'+available.map(session=>'<button type="button" class="ix-btn" data-act="usage-import-session" data-id="'+esc(session.id)+'" title="'+esc(session.name)+'">'+
    icon("folder",14)+'<span>'+T(`Import ${esc(session.provider)} usage`,`นำเข้าการใช้งาน ${esc(session.provider)}`)+(available.length>1?' · '+esc(session.name||session.id):'')+'</span></button>').join('')+'</div></section>';
}
function agentSharePanel(view, rows, prefs) {
  const byProvider = new Map();
  for (const row of rows) {
    const provider = row.provider || T("Other", "อื่น ๆ");
    if (!byProvider.has(provider)) byProvider.set(provider, { provider, reports: 0, value: 0, known: 0, input: 0, cached: 0 });
    const g = byProvider.get(provider);
    g.reports++;
    const m = metric(view, row, prefs.rates);
    if (measured(m.value)) { g.value += m.value; g.known++; }
    if (measured(row.input)) g.input += row.input;
    if (measured(row.cachedInput)) g.cached += row.cachedInput;
  }
  const items = [...byProvider.values()].filter(item => item.known > 0).sort((a, b) => b.value - a.value);
  const head = '<div class="ix-panel-head"><h2>' + T("By agent", "แยกตามเอเจนต์") + '</h2><span>' + (view === "costs" ? T("share of cost", "สัดส่วนค่าใช้จ่าย") : T("share of tokens", "สัดส่วนโทเค็น")) + '</span></div>';
  if (!items.length) return '<section class="ix-panel ix-share-panel">' + head + '<p class="ix-empty-small">' + (view === "costs" ? T("No priced reports in this range.", "ช่วงนี้ไม่มีรายงานที่มีราคา") : T("No measured reports in this range.", "ช่วงนี้ไม่มีรายงานที่วัดได้")) + '</p></section>';
  const total = items.reduce((sum, item) => sum + item.value, 0);
  const rowsHtml = items.map(item => {
    const share = total > 0 ? Math.round((item.value / total) * 100) : 0;
    const cachePct = item.input > 0 && item.cached > 0 ? Math.round((item.cached / item.input) * 100) : null;
    const meta = count(item.reports, "turn") + (cachePct !== null ? T(" · " + cachePct + "% cache", " · แคช " + cachePct + "%") : "");
    return '<div class="ix-share-row" title="' + esc(item.provider + " · " + meta) + '"><span class="ix-tool-brand">' + avatar(item.provider, "tiny") +
      '<strong>' + esc(item.provider) + '</strong></span>' +
      '<span class="ix-share-track" aria-hidden="true"><i style="width:' + Math.max(1, share) + '%"></i></span>' +
      '<span class="ix-share-val"><strong>' + share + '%</strong><small>' + esc(amountFor(view, item.value, true)) + '</small></span>' +
      '<small class="ix-share-meta">' + esc(meta) + '</small></div>';
  }).join("");
  return '<section class="ix-panel ix-share-panel">' + head + '<div class="ix-share-list">' + rowsHtml + '</div></section>';
}
function kpi(label, value, sub, cls = "") {
  return '<div class="ix-kpi' + (cls ? " " + cls : "") + '"><span>' + esc(label) + '</span><strong>' + esc(value) + '</strong><small>' + esc(sub || "") + '</small></div>';
}
function usageEmpty(state, data, prefs) {
  const wider = prefs.range !== "month" ? '<button type="button" class="ix-btn" data-act="insight-range" data-id="month" aria-pressed="false">' + T("Show 30 days", "ดู 30 วัน") + '</button>' : "";
  return '<div class="ix-empty" id="insights-empty"><span class="ix-empty-icon">' + icon("chart", 18) + '</span><h2>' + T("No usage reports in this range", "ช่วงนี้ไม่มีรายงานการใช้งาน") + '</h2>' +
    '<p>' + T("Century reads only your own local CLI sign-ins and the files you import." + (wider ? " Try 30 days, or import a session transcript." : " Import a session transcript to add one."), "Century อ่านเฉพาะบัญชี CLI ของคุณในเครื่องนี้และไฟล์ที่คุณนำเข้า " + (wider ? "ลองดู 30 วัน หรือนำเข้าบันทึกของเซสชัน" : "นำเข้าบันทึกของเซสชันเพื่อเพิ่มรายงาน")) + '</p>' +
    '<div class="ix-empty-acts">' + wider + '</div></div>' + transcriptImport(data);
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
  const filters='<div class="ix-toolbar ix-filters"><div class="ix-seg ix-period-switch" role="group" aria-label="' + T("Time range", "ช่วงเวลา") + '">'+
    control("range","day",T("24 hours", "24 ชั่วโมง"),prefs.range)+control("range","week",T("7 days", "7 วัน"),prefs.range)+control("range","month",T("30 days", "30 วัน"),prefs.range)+'</div>'+
    picker("model",T("Model", "โมเดล"),model,options.models,T("All models", "ทุกโมเดล"))+picker("session",T("Session", "เซสชัน"),session,options.people,T("All sessions", "ทุกเซสชัน"))+'<span class="ix-grow"></span>'+
    '<div class="ix-seg ix-chart-controls" role="group" aria-label="' + T("Chart style", "รูปแบบกราฟ") + '">'+control("chart","bar",T("Bars", "แท่ง"),prefs.chart)+control("chart","area",T("Area", "พื้นที่"),prefs.chart)+'</div></div>';
  if (!inRange.length) return filters+usageEmpty(state,data,prefs);

  const sessionCount=new Set(inRange.map(r=>r.sessionId)).size;
  const providers=[...new Set(inRange.map(r=>r.provider).filter(Boolean))];
  const priorStart=hourly?start-DAY:periodStart(now,prefs.range==="month"?-59:-13);
  const priorEnd=Math.min(start,priorStart+(now-start));
  const priorRows=filtered.filter(r=>r.at>=priorStart && r.at<=priorEnd);
  const prior=totalFor(priorRows,get);
  const rangeName=hourly?T("24 hours", "24 ชั่วโมง"):prefs.range==="month"?T("30 days", "30 วัน"):T("7 days", "7 วัน");
  const rangeLast=T("Last "+rangeName,rangeName+"ล่าสุด");
  let delta="";
  const historyReachesPriorStart=rows.some(row=>row.at<=priorStart);
  if (historyReachesPriorStart && whole.known===inRange.length && prior.known===priorRows.length && measured(whole.value) && prior.value>0) {
    const d=(whole.value/prior.value-1)*100;
    delta=(d>=0?"+":"−")+pct(Math.abs(d))+T(" vs previous "," เทียบกับ ")+rangeName+T("","ก่อนหน้า");
  }
  let coverage=count(inRange.length,"usage report");
  if (whole.known<inRange.length) coverage+=T(" · "+whole.known+" with "+(view==="costs"?"a cost":"a token total"),` · ${view==="costs"?"มีราคา":"มียอดโทเค็น"} ${whole.known}`);
  if (whole.estimated) coverage+=" · "+count(whole.estimated,"local estimate");
  let tiles;
  if (view==="costs") {
    const savings=totalFor(inRange,row=>{
      const rate=data.example?{input:3,cachedInput:.6}:prefs.rates[modelKey(row)];
      if(!rate || !measured(row.cachedInput) || rate.cachedInput>rate.input) return {};
      return {value:row.cachedInput*(rate.input-rate.cachedInput)/1e6};
    });
    tiles=kpi(whole.estimated?T("Cost including estimates", "ค่าใช้จ่ายรวมที่ประมาณ"):T("Recorded cost", "ค่าใช้จ่ายที่บันทึก"),amountFor(view,whole.value,true),delta||rangeLast,"ix-total")+
      kpi(T("Usage reports", "รายงานการใช้งาน"),number(inRange.length),coverage.replace(/^[^·]*·\s*/,"")||T("All with a cost", "มีราคาทั้งหมด"))+
      kpi(T("Estimated cache savings", "ประหยัดจากแคช (ประมาณ)"),savings.known?money(savings.value):"—",savings.known?(savings.known<inRange.length?T("on priced models", "เฉพาะโมเดลที่มีราคา"):T("cached input at model rates", "คิดจากราคาของโมเดล")):T("Needs model rates", "ต้องใส่ราคาโมเดลก่อน"))+
      kpi(T("Sessions", "เซสชัน"),number(sessionCount),providers.join(", "));
  } else {
    const sub=key=>totalFor(inRange,row=>({value:row[key]}));
    const input=sub("input"),output=sub("output"),reasoning=sub("reasoningOutput");
    const cacheComparable=inRange.filter(r=>measured(r.input)&&measured(r.cachedInput)&&r.cachedInput<=r.input);
    const cacheBase=cacheComparable.reduce((v,r)=>v+r.input,0);
    const cacheShare=cacheBase?cacheComparable.reduce((v,r)=>v+r.cachedInput,0)*100/cacheBase:null;
    tiles=kpi(T("Total tokens", "โทเค็นทั้งหมด"),amountFor(view,whole.value,true),delta||rangeLast,"ix-total")+
      kpi(T("Input", "ขาเข้า"),small(input.value),measured(cacheShare)?T("Cached "+pct(cacheShare)+" of measured input","มาจากแคช "+pct(cacheShare)):input.known?T("Includes cached input", "รวมที่มาจากแคช"):T("Unreported", "ไม่ได้รายงาน"))+
      kpi(T("Output", "ขาออก"),small(output.value),reasoning.known?T("Reasoning "+small(reasoning.value)+", included","รวมการคิด "+small(reasoning.value)):output.known?T("Reasoning included in output", "รวมการคิดไว้แล้ว"):T("Unreported", "ไม่ได้รายงาน"))+
      kpi(T("Sessions", "เซสชัน"),number(sessionCount),coverage);
  }
  const unreported=whole.known ? "" : '<p class="ix-unreported">'+
    (view==="costs"?T("These reports have no price. Enter model rates below to calculate an estimate.", "รายงานเหล่านี้ไม่มีราคา ใส่ราคาโมเดลด้านล่างเพื่อประมาณค่าใช้จ่าย"):T("These reports do not contain a complete token count.", "รายงานเหล่านี้มีจำนวนโทเค็นไม่ครบ"))+'</p>';
  const side=view==="costs"?agentSharePanel(view,displayRows,prefs):heatPanel(view,filtered,now,prefs.rates,prefs);
  const other=view==="costs"?heatPanel(view,filtered,now,prefs.rates,prefs):agentSharePanel(view,displayRows,prefs);
  return filters+'<div class="ix-kpis">'+tiles+'</div>'+unreported+
    '<div class="ix-split">'+chart(view,buckets,prefs,selected)+side+'</div>'+
    (hot.length?'<p class="ix-reading" aria-live="polite">'+icon("clock",14)+'<strong>'+esc(stamp(Math.floor(hot[0].at/HOUR)*HOUR))+'</strong><span>'+
      esc(count(hot.length,"report"))+'</span>'+control("clear","",T("Show whole range", "ดูทั้งช่วง"),"-","ix-link")+'</p>':'')+
    breakdown(view,displayRows,data,prefs)+
    '<div class="ix-split ix-split-even">'+other+(view==="costs" && !data.example?rateEditor(options.models,prefs):transcriptImport(data))+'</div>'+
    (view==="costs" && !data.example?transcriptImport(data):'');
}
function rateEditor(models,prefs) {
  if(!models.length) return "";
  const model=models.find(m=>m.id===prefs.rateModel)||models.find(m=>m.id===prefs.model)||models[0];
  const rate=prefs.rates[model.id];
  const labels={input:T("Uncached input", "ขาเข้า (ไม่ใช้แคช)"),cachedInput:T("Cache read", "อ่านแคช"),output:T("Output", "ขาออก"),cacheWriteInput:T("Cache write, if reported", "เขียนแคช (ถ้ามี)")};
  // Native numeric inputs never change a price until the user applies the complete rate card.
  return '<details class="ix-panel ix-rates" data-expand="insight-rates"><summary data-focus="insight-rates">'+icon("card",16)+
    '<strong>' + T("Model rates", "ราคาโมเดล") + '</strong>'+icon("down",14)+'</summary><div class="ix-rate-editor"><p>' + T("Set USD per million tokens to estimate the cost of unpriced reports in this project.", "ใส่ราคาเป็น USD ต่อล้านโทเค็น เพื่อประมาณค่าใช้จ่ายของรายงานที่ไม่มีราคาในโปรเจกต์นี้") + '</p>'+
    '<label class="ix-picker"><span>' + T("Model", "โมเดล") + '</span><select aria-label="' + T("Model to price", "โมเดลที่จะใส่ราคา") + '" data-change="insight-rate-model">'+models.map(m=>
      '<option value="'+esc(m.id)+'"'+(m.id===model.id?' selected':'')+'>'+esc(m.label)+'</option>').join("")+'</select></label>'+
    '<div class="ix-rate-values">'+[...rateFields,"cacheWriteInput"].map(field=>'<label>'+labels[field]+'<input type="number" min="0" max="1000000" step="any" inputmode="decimal" name="'+
      field+'" aria-label="'+labels[field]+T(" per million tokens"," ต่อล้านโทเค็น")+'" data-draft="insight-rate-'+esc(prefs.rateForm+'-'+model.id+'-'+field)+'" value="'+
      (rate?.[field]??'')+'" placeholder="USD / 1M"'+(field==="cacheWriteInput"?'':' required')+'></label>').join("")+'</div>'+
    '<div class="ix-rate-actions"><button type="button" class="ix-apply" data-act="insight-rate-save" data-id="'+esc(model.id)+'">' + T("Apply rates", "ใช้ราคานี้") + '</button>'+
    (rate?'<button type="button" class="ix-link" data-act="insight-rate-remove" data-id="'+esc(model.id)+'">' + T("Remove rates", "ลบราคา") + '</button>':'')+
    '<span role="status">'+esc(prefs.rateNotice)+'</span></div></div></details>';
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
  const tools=Array.isArray(data.tools)?data.tools.filter(t=>t.installed).map(t=>t.provider):[];
  const subtitle = data.example
    ? projectLabel(state) + T(" · Illustrative data", " · ข้อมูลสมมติ")
    : data.local
      ? `${thisMachine()} · ` + (tools.length ? tools.join(", ") : T("Live local CLI usage", "การใช้งาน CLI ในเครื่อง"))
      : projectLabel(state);
  const hasLocal = Boolean(state.localInsights && Array.isArray(state.localInsights.tools));
  const banner = data.example && view!=="bycard"
    ? '<p class="ix-note" role="note">'+icon("guide",14)+'<span>'+T(`Example data. Numbers are illustrative so you can explore the controls; switch to ${hasLocal?THIS_MACHINE:T("Project", "โปรเจกต์")} to see your own usage.`, `นี่คือข้อมูลตัวอย่าง ตัวเลขมีไว้ให้ลองใช้หน้านี้ เลือก ${hasLocal?thisMachine():"โปรเจกต์"} เพื่อดูการใช้งานจริงของคุณ`)+'</span></p>'
    : "";
  return '<section class="ix-page" data-insight-view="'+view+'" aria-label="'+T("Insights", "ข้อมูลเชิงลึก")+': '+pageName(view)+'"><header class="ix-head">'+
    '<h1>'+icon("chart",16)+'<span>' + T("Insights", "ข้อมูลเชิงลึก") + '</span></h1><span class="ix-topic" title="'+esc(subtitle)+'">'+esc(subtitle)+'</span>'+headActions(state,prefs,view)+'</header>'+
    '<nav class="ix-page-tabs" aria-label="' + T("Insights views", "หน้าของข้อมูลเชิงลึก") + '">'+PAGES.map(key=>'<button type="button" data-act="nav" data-view="'+key+
      '"'+(view===key?' aria-current="page"':'')+'>'+pageName(key)+'</button>').join("")+'</nav>'+banner+
    '<div class="ix-body">'+(view==="bycard"?cardCosts(state,prefs,data.example,now):view==="quotas"?quotasContent(state,data,prefs,now):usageContent(state,data,prefs,view,now))+'</div></section>';
}

export function handleInsightAction(state, button) {
  const action=button.dataset.act || button.dataset.change || "";
  if (!action.startsWith("insight-") || ["insight-use-session","insight-refresh-local","insight-refresh-live-quotas","insight-refresh-quota-account","insight-pick-cred-dir","insight-export-csv","insight-export-md"].includes(action)) return false;
  const prefs=insightPreferences(state), value=button.dataset.change?button.value:button.dataset.id;
  switch(action) {
    case "insight-warning": {
      if (prefs.example || !prefs.workspaceId || button.validity?.badInput) return false;
      const limit = Number(value);
      if (value && (!measured(limit) || limit < .01 || button.validity?.stepMismatch)) return false;
      prefs.cardLimit = limit;
      try { localStorage.setItem(limitKey(prefs.workspaceId),String(limit)); }
      catch { prefs.limitUnsaved = true; }
      return true;
    }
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
        prefs.rateNotice=action==="insight-rate-save"?T("Rates saved on this device.", "บันทึกราคาไว้บนเครื่องนี้แล้ว"):T("Rates removed.", "ลบราคาแล้ว");
      } catch { prefs.rateNotice=T("Rates apply in this window. Device storage is unavailable.", "ราคาใช้ได้เฉพาะในหน้าต่างนี้ เพราะบันทึกลงเครื่องไม่ได้"); }
      return true;
    }
    default: return false;
  }
  prefs.bucket=""; prefs.heatKey="";
  return true;
}

const limitKey = id => "century-card-limit:" + id;
function cardLimit(prefs) {
  if (prefs.cardLimit != null) return prefs.cardLimit;
  try {
    const amount = Number(localStorage.getItem(limitKey(prefs.workspaceId)));
    return measured(amount) ? amount : 0;
  } catch { return 0; }
}

/** This month's usage matched to the card its agent held: `{ start, usage, holds, cards, shared, unmatched }`. */
function cardUse(state,example,now) {
  const today = new Date(now);
  const start = new Date(today.getFullYear(),today.getMonth(),1).getTime();
  const project = state.insights?.workspaceId === state.workspaceId ? state.insights : {};
  const inMonth = row => row.at >= start && row.at <= now;
  const bound = (project.cardUsage || []).filter(inMonth);
  // Local logs and directly reported turns may describe the same work. Prefer
  // the session-bound source for that agent, including imported transcripts.
  const direct = new Set(bound.map(row => row.sessionId));
  const providers = new Set(bound.map(row => row.provider));
  const local = (state.localInsights?.cardUsage || []).filter(row =>
    row.workspaceId === state.workspaceId && inMonth(row) &&
    !(row.sessionId ? direct.has(row.sessionId) : providers.has(row.provider)));
  const holds = new Map();
  for (const h of project.holds || []) {
    if (!holds.has(h.sessionId)) holds.set(h.sessionId,[]);
    holds.get(h.sessionId).push(h);
  }
  for (const periods of holds.values()) periods.sort((a,b)=>a.started-b.started);
  const cards = new Map(), shared = [], unmatched = [];
  const usage = example ? [] : [...bound,...local];
  for (const row of usage) {
    const active = (holds.get(row.sessionId) || []).filter(h =>
      h.started <= row.at && (h.ended == null || row.at < h.ended));
    if (active.length !== 1) {
      (active.length ? shared : unmatched).push(row);
      continue;
    }
    const h = active[0];
    if (!cards.has(h.taskId)) cards.set(h.taskId,{title:h.title,done:h.done,agents:new Map(),periods:new Set(),rows:[]});
    const card = cards.get(h.taskId);
    card.agents.set(h.sessionId,h);
    card.periods.add(h);
    card.rows.push(row);
  }
  return {start,usage,holds,cards,shared,unmatched};
}

/** Per card id this month: `{ usd, partial, text }`, for the board (board.js). Cards without a known price are left out. */
export function cardSpend(state) {
  const prefs = insightPreferences(state), out = new Map();
  for (const [id,card] of cardUse(state,false,nowFor(state)).cards) {
    const total = totalFor(card.rows,row => costOf(row,prefs.rates));
    if (measured(total.value)) out.set(id,{usd:total.value,partial:total.known < card.rows.length,text:money(total.value)});
  }
  return out;
}

function cardCosts(state,prefs,example,now) {
  const {start,usage,holds,cards,shared,unmatched} = cardUse(state,example,now);
  const cost = rows => totalFor(rows,row => costOf(row,prefs.rates));
  const list = [...cards.values()].map(card => {
    const total = cost(card.rows);
    // Union simultaneous periods so a second agent never doubles elapsed time.
    let last = start, elapsed = 0;
    const exclusive = [];
    for (const h of card.periods) {
      let cursor = Math.max(start,h.started);
      const end = Math.min(now,h.ended ?? now);
      for (const other of holds.get(h.sessionId)) {
        if (other === h || (other.ended ?? now) <= cursor) continue;
        if (other.started >= end) break;
        if (other.started > cursor) exclusive.push([cursor,other.started]);
        cursor = Math.max(cursor,other.ended ?? now);
      }
      if (cursor < end) exclusive.push([cursor,end]);
    }
    for (const [from,end] of exclusive.sort((a,b)=>a[0]-b[0])) {
      elapsed += Math.max(0,end-Math.max(last,from));
      last = Math.max(last,end);
    }
    return {...card, usd:total.value, partial:total.known < card.rows.length,
      tokens:totalFor(card.rows,row=>({value:tokensOf(row)})).value, minutes:Math.round(elapsed/60000)};
  });
  if (example) {
    for (const [title,name,provider,minutes,tokens,usd] of [
      [T("Release the update","ปล่อยเวอร์ชันใหม่"),"Molt","Claude",52,1900000,2.10],
      [T("Check the design","ตรวจดีไซน์"),"Jackal","Codex",18,800000,.97],
      [T("Add tests","เพิ่มเทสต์"),"Loki","Pi",9,300000,.42]
    ]) list.push({title,agents:[{name,provider}],minutes,tokens,usd,done:true});
  }
  list.sort((a,b)=>(b.usd ?? -1)-(a.usd ?? -1));
  const finished = list.filter(c=>c.done && !c.partial && measured(c.usd));
  const mid = Math.floor(finished.length/2);
  const median = !finished.length ? null : (finished[mid].usd+finished[Math.floor((finished.length-1)/2)].usd)/2;
  const total = example ? {value:list.reduce((sum,c)=>sum+c.usd,0),known:0} : cost(usage);
  const limit = example ? 60 : cardLimit(prefs), reached = limit && total.value >= limit;
  const warn = T("Warn at","เตือนเมื่อถึง");
  const partial = T("Partial","บางส่วน");
  const about = value => measured(value) ? T("About ","ประมาณ ")+money(value) : "—";
  const tile = (label,value,note) => '<div class="ix-kpi"><span>'+label+'</span><strong>'+value+'</strong><small>'+note+'</small></div>';
  const warning = limit && measured(total.value)
    ? (reached ? T("Warning · ","ถึงเกณฑ์แล้ว · ") : "") + T(Math.floor(100*total.value/limit)+"% used", "ใช้ไป "+Math.floor(100*total.value/limit)+"%")
    : T("Set a monthly amount","กำหนดยอดรายเดือน");
  const input = '<label class="ix-limit">$<input type="number" min="0.01" step="0.01" data-change="insight-warning" aria-label="'+warn+
    ' (USD)" placeholder="—" value="'+(limit || "")+'"'+(example || !state.workspaceId ? " disabled" : "")+'></label>';
  const tiles = '<div class="ix-kpis ix-card-tiles">'+
    tile(T("This month","เดือนนี้"),money(total.value),(total.known < usage.length ? partial+" · " : "")+T("Estimated at API rates","ประมาณจากโทเค็น ราคา API"))+
    tile(T("Per finished card","ต่อการ์ดที่เสร็จ"),money(median),T("Median of "+finished.length+" priced cards","ค่ากลางจาก "+finished.length+" ใบที่มีราคา"))+
    '<div class="ix-kpi'+(reached ? ' ix-warn' : '')+'"><span>'+warn+'</span>'+input+'<small role="status">'+
    (prefs.limitUnsaved ? T("Could not save on this device","บันทึกบนเครื่องนี้ไม่ได้") : warning+T(" · Warning only"," · แจ้งเตือนเท่านั้น"))+'</small></div></div>';
  const peak = list[0]?.usd || 1;
  const rows = list.map(c => {
    const agents = [...c.agents.values()].map(a=>'<span class="ix-tool-brand">'+agentFace(a,"tiny")+esc(a.name)+'</span>').join(" ");
    const time = (c.minutes || "&lt;1")+T(" min"," นาที");
    return '<tr><th scope="row"><strong>'+esc(c.title)+'</strong></th><td>'+agents+'</td><td>'+time+'</td><td class="num">'+small(c.tokens)+
      '</td><td class="num">'+(c.partial ? partial+" " : "")+'<i aria-hidden="true" style="width:calc(var(--bar-width) * '+(c.usd/peak)+')"></i>'+money(c.usd)+'</td></tr>';
  }).join("");
  const table = '<section class="ix-panel ix-table-wrap ix-card-cost"><div class="ix-panel-head"><h2>'+T("Cost by card","การ์ดไหนใช้เท่าไร")+'</h2><span>'+
    dates({month:"long"}).format(now)+T(" · Approximate"," · โดยประมาณ")+'</span></div>'+(rows ? '<table class="ix-table"><thead><tr>'+
    [T("Card","การ์ด"),T("Agent","เอเจนต์"),T("Time held","เวลาที่ถือการ์ด"),T("Tokens","โทเค็น"),T("Cost","ค่าใช้จ่าย")].map((label,i)=>
      '<th scope="col"'+(i>2?' class="num"':'')+'>'+label+'</th>').join("")+'</tr></thead><tbody>'+rows+'</tbody></table>' :
    '<p class="ix-empty-small">'+T("No usage matched a card this month.","เดือนนี้ยังไม่มีการใช้งานที่จับคู่กับการ์ดได้")+'</p>')+'</section>';
  const outside = (label,items) => items.length ? '<p class="ix-dim">'+label+' · '+esc([...new Set(items.map(r=>r.provider))].join(", "))+
    ' · '+small(totalFor(items,row=>({value:tokensOf(row)})).value)+T(" tokens"," โทเค็น")+' · '+about(cost(items).value)+'</p>' : "";
  return (example ? '<p class="ix-note">'+T("Example data","ข้อมูลตัวอย่าง")+'</p>' : "")+tiles+table+
    outside(T("Shared across overlapping cards","ใช้ร่วมกันหลายการ์ดในช่วงเดียวกัน"),shared)+outside(T("No unique agent or card","ระบุเอเจนต์หรือการ์ดไม่ได้"),unmatched)+
    '<p class="ix-dim">'+T("On a monthly plan these estimates are equivalent values, not extra charges.","ถ้าใช้แพ็กเกจรายเดือน ตัวเลขนี้คือมูลค่าเทียบเท่า ไม่ใช่เงินที่จ่ายเพิ่ม")+'</p>'+
    (example ? "" : '<p class="ix-dim">'+T("Only recorded assignments count. Agy and Grok scans and logs without a project folder cannot be matched. Import a Grok transcript to link a session.",
      "นับเฉพาะช่วงที่บันทึกการมอบหมายไว้ จับคู่บันทึกที่สแกนจาก Agy และ Grok หรือที่ไม่มีโฟลเดอร์โปรเจกต์ไม่ได้ นำเข้าบันทึก Grok เพื่อผูกกับเซสชันได้")+'</p>');
}

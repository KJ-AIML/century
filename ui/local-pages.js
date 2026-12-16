// P6. Rendering a page or encountering a URL must never launch a browser.
import { esc, icon } from "./visuals.js";
import { chatTh } from "./chat-th.js";
import { openTool, panelOf, savePanels } from "./right-panel.js";

const tr = (en, th) => chatTh() ? th : en;
const openLabel = () => tr("Open in browser","เปิดในเบราว์เซอร์");
const display = url => url.replace(/^(http:\/\/(?:127\.0\.0\.1|\[::1\]):\d+)\/$/, "$1");

// For display only. The native open command independently parses the full value.
export function localAddress(text) {
  if (typeof text !== "string" || text.length > 8192 || /[\s\p{Cf}\p{Cc}#"\\]/u.test(text)) return "";
  const match = /^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):([0-9]{1,5})([/?].*)?$/.exec(text);
  if (!match || match[2].startsWith("0") || +match[2] > 65535) return "";
  const host = match[1] === "localhost" ? "127.0.0.1" : match[1];
  return "http://" + host + ":" + Number(match[2]) + (match[3] || "");
}
function button(action, glyph, text, extra = "") {
  return '<button type="button" class="lp-button" data-local="' + action + '" ' + extra + '>' +
    icon(glyph,13) + esc(text) + '</button>';
}
function launch(url) {
  return button("open","open",openLabel(),'data-url="' + esc(url) + '"');
}
export function agentPages(text, verified) {
  const urls = new Set();
  // Work on raw text only. Never insert controls in code blocks or parse generated HTML.
  if (!Array.isArray(verified) || !text.includes("http://") || text.includes("~~~") || text.includes("\x60\x60\x60")) return {text,html:""};
  const body = text.replace(/(^|\s)(http:\/\/[^\s]+)/gu, (whole,space,token) => {
    const source = token.replace(/[.,]+$/,"").split(/[?#]/,1)[0];
    const url = localAddress(verified.find(v=>v.source===source)?.url);
    if (!url || /[?#]/.test(url) || /[\p{Cf}\p{Cc}]/u.test(token) || urls.size >= 8) return whole;
    urls.add(url);
    return space;
  });
  const html = [...urls].map(url =>
    '<div class="lp-chip"><span>' + icon("link",14) + '<bdi dir="ltr">' + esc(display(url)) + '</bdi><small>' +
    tr("Local","ในเครื่อง") + '</small></span>' + launch(url) + '</div>').join("");
  return {text:html ? body.trim() : text, html};
}

function model(s) {
  if (s.localPages?.task !== s.taskId) s.localPages = {task:s.taskId, rows:null, input:"", error:""};
  return s.localPages;
}
export function enterAddress(s, value) {
  const m = model(s);
  m.input = value;
  m.error = "";
}
function row(r) {
  const address = display(r.url);
  const owner = r.name ? tr(r.name+"'s terminal","เทอร์มินัลของ "+r.name) : tr("Card terminal","เทอร์มินัลของการ์ด");
  const source = owner + (r.command ? " · "+r.command : "");
  const age = Math.floor((Date.now()-r.since)/60000);
  const status = r.running ? tr("running","กำลังทำงาน") + (age > 0 ? " · "+age+tr(" min"," นาที") : "") : tr("stopped","หยุดแล้ว");
  const socket = address.slice(7).split(/[/?]/)[0];
  const stopped = '<div class="lp-stopped">' + icon("alert",14) + '<div>' +
    esc(tr("Nothing is answering at "+socket+". Start it again in the terminal, then retry.",
      "ไม่มีการตอบกลับจาก "+socket+" เริ่มเซิร์ฟเวอร์อีกครั้งในเทอร์มินัล แล้วลองใหม่")) +
    '<div>' + button("retry","refresh",tr("Retry","ลองอีกครั้ง"),'data-url="'+esc(r.url)+'"') +
    button("terminal","terminal",tr("Open terminal","เปิดเทอร์มินัล"),'data-key="'+esc(r.terminalKey)+'"') + '</div></div></div>';
  return '<li class="lp-row'+(r.running ? "" : " is-stopped")+'"><div class="lp-line"><div class="lp-info"><div><bdi dir="ltr">' +
    esc(address)+'</bdi><span title="'+(age>0 && r.running ? tr("Time since first seen running","เวลาตั้งแต่พบว่ากำลังทำงาน") : "")+'">'+status+'</span></div><small title="'+esc(source)+'">'+esc(source)+'</small></div>'+
    (r.running ? launch(r.url) : "")+'</div>'+(r.running ? "" : stopped)+'</li>';
}
const invalidText = () => tr("Only addresses on this computer can be opened here, like http://127.0.0.1:3000.",
  "เปิดได้เฉพาะที่อยู่ในคอมพิวเตอร์นี้ เช่น http://127.0.0.1:3000");
function problem(m) {
  return m.input && !localAddress(m.input) ? invalidText() : m.error;
}
export function browserSurface(s) {
  const m = model(s), rows = m.rows, error = problem(m);
  const empty = rows ? tr("No local pages found in this card's terminals yet.","ยังไม่พบหน้าเว็บในเทอร์มินัลของการ์ดนี้") : tr("Checking…","กำลังตรวจสอบ…");
  return '<section class="lp-panel" data-tool="browser"><div class="lp-heading"><strong>'+tr("Local pages","หน้าเว็บในเครื่อง")+
    '</strong> '+(rows?.length ?? "")+'<span>'+tr("From terminals on this card","จากเทอร์มินัลในการ์ดนี้")+'</span></div>'+
    (rows?.length ? '<ul>'+rows.map(row).join("")+'</ul>' : '<p class="lp-empty">'+empty+'</p>')+
    '<div class="lp-manual"><label for="local-address">'+tr("Or enter a local address","หรือป้อนที่อยู่ในเครื่อง")+
    '</label><div class="lp-controls"><div>'+icon("monitor",14)+
    '<input id="local-address" dir="ltr" type="text" spellcheck="false" autocomplete="off" maxlength="8192" aria-describedby="lp-warning" aria-invalid="'+
    Boolean(error)+'" placeholder="http://127.0.0.1:3000" value="'+esc(m.input)+'"></div>'+
    button("manual","open",tr("Open","เปิด"),m.input && !localAddress(m.input) ? "disabled" : "")+'</div>'+
    '<div id="lp-warning" role="alert"'+(error ? "" : " hidden")+'>'+icon("alert",14)+'<span>'+esc(error)+'</span></div>'+
    '<div class="lp-note">'+icon("shield",14)+'<span>'+tr("Pages open in your normal browser. Century only opens addresses on this computer.",
      "หน้าเว็บจะเปิดในเบราว์เซอร์ปกติของคุณ Century เปิดเฉพาะที่อยู่ในคอมพิวเตอร์นี้")+'</span></div></div></section>';
}

export function installLocalPages({state:s,invoke,paint,onError}) {
  let visible, opening = false;
  async function check(m,retryUrl) {
    const ticket = m.ticket = {};
    try {
      const rows = await invoke("desktop.localPages",{taskId:m.task,retryUrl});
      if (m.ticket !== ticket || visible !== m) return;
      const next = (Array.isArray(rows) ? rows : []).filter(r => localAddress(r.url)).map(r => {
        const prev = m.rows?.find(x => x.url === r.url);
        return {...r,since:prev?.running && r.running ? prev.since : Date.now()};
      });
      m.rows = retryUrl ? m.rows.flatMap(r => r.url === retryUrl ? next : [r]) : next;
      m.error = "";
    } catch {
      if (m.ticket !== ticket || visible !== m) return;
      m.rows ||= [];
      m.error = tr("Could not check local pages.","ตรวจสอบหน้าเว็บในเครื่องไม่ได้");
    }
    paint();
  }
  document.addEventListener("input",e => {
    if (!e.target.matches?.("#sheet #local-address")) return;
    enterAddress(s,e.target.value);
    const panel = e.target.closest(".lp-panel"), error = problem(model(s));
    panel.querySelector('[data-local="manual"]').disabled = Boolean(e.target.value && error);
    e.target.setAttribute("aria-invalid",String(Boolean(error)));
    const warning = panel.querySelector("#lp-warning");
    warning.hidden = !error;
    warning.querySelector("span").textContent = error;
  });
  document.addEventListener("click",async e => {
    const b = e.target.closest?.("#sheet [data-local]");
    if (!b || !e.isTrusted || b.disabled || !s.taskId) return;
    const m = model(s), action = b.dataset.local;
    if (action === "terminal") {
      const key = openTool(s,"terminal");
      panelOf(s).tabs.find(t=>t.key===key).pick = b.dataset.key;
      savePanels(s); paint(); return;
    }
    if (action === "retry") {
      b.disabled = true;
      try { await check(m,b.dataset.url); } finally { b.disabled = false; }
      return;
    }
    if (action === "manual" && !m.input) { document.querySelector("#local-address")?.focus(); return; }
    const url = localAddress(action === "manual" ? m.input : b.dataset.url);
    if (!url || opening) return;
    opening = true;
    try {
      await invoke("desktop.openLocalPage",{url});
      if (m.error && visible === m) { m.error = ""; paint(); }
    } catch (err) {
      if (s.taskId !== m.task) return;
      const stopped = String(err).includes("server-stopped");
      const msg = stopped ? tr("The local server is stopped.","เซิร์ฟเวอร์ในเครื่องหยุดทำงาน") :
        tr("Could not open the browser.","เปิดเบราว์เซอร์ไม่ได้");
      if (b.closest(".lp-chip")) onError(msg);
      else {
        const item = m.rows?.find(r=>r.url===url);
        if (item && stopped) item.running = false;
        else m.error = msg;
        paint();
      }
    } finally { opening = false; }
  });
  return () => {
    const m = s.view === "desk" && document.querySelector("#sheet[open] .lp-panel") ? model(s) : null;
    if (visible === m) return;
    visible = m;
    if (m) void check(m);
  };
}

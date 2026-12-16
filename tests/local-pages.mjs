import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFileSync, existsSync, statSync, mkdirSync, writeFileSync } from "node:fs";
import { resolve, extname, sep, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const memory = new Map();
globalThis.localStorage = { getItem: (k) => (memory.has(k) ? memory.get(k) : null), setItem: (k, v) => memory.set(k, String(v)), removeItem: (k) => memory.delete(k) };
const listeners = [];
globalThis.document = { addEventListener: (type, fn) => listeners.push([type, fn]) };

const {localAddress, agentPages, browserSurface} = await import("../ui/local-pages.js");
assert.equal(localAddress("http://localhost:5173/"),"http://127.0.0.1:5173/");
assert.equal(localAddress("http://[::1]:80"),"http://[::1]:80");
for (const invalid of ["http://localhost:0080","http://[::1]:09","http://localhost:80/\u202eabc","http://127.0.0.1:8/\u200b",
  "http://127.1:80","http://127.0.0.1:0","https://localhost:3000","http://localhost:80@host",
  "http://localhost:80#@host","http://localhost:80\\evil","http://[::1]:65536","http://localhost","javascript:1"]) {
  assert.equal(localAddress(invalid),"");
  assert.equal(agentPages(invalid).html,"");
}
const source = "http://localhost:8888/a/../api/page", url = "http://127.0.0.1:8888/api/page";
const message = "Try "+source+"?id=1#section";
const chip = agentPages(message,[{source,url}]);
assert.equal(chip.text,"Try");
assert.ok(chip.html.includes('data-url="'+url+'"') && chip.html.includes(">"+url+"</bdi>"));
assert.doesNotMatch(chip.html,/id=1|section|href=|localhost/);
assert.deepEqual(agentPages(message),{text:message,html:""},"remote or unverified text stays plain");
assert.equal(agentPages(message,[{source,url:url+"?id=1"}]).html,"");
assert.match(browserSurface({taskId:"t",localPages:{task:"t",rows:[],input:"",error:""}}),/No local pages/);
console.log("PASS local page addresses, escaping and empty state");
if (!process.env.CHROME_PATH) process.exit(0);
const HERE = dirname(fileURLToPath(import.meta.url));
const { launch } = await import("./visual/cdp.mjs");
const { initScript } = await import("./visual/fixtures.mjs");
const UI = resolve(HERE, "../ui");
const OUT = join(HERE, "visual/out/local-pages");
mkdirSync(OUT, { recursive: true });
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".woff": "font/woff", ".ttf": "font/ttf", ".png": "image/png" };
const server = createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url, "http://x").pathname);
  const file = resolve(UI, "." + (path === "/" ? "/index.html" : path));
  if (!(file === UI || file.startsWith(UI + sep)) || !existsSync(file) || !statSync(file).isFile()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { "content-type": MIME[extname(file)] || "application/octet-stream" });
  res.end(readFileSync(file));
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await launch();

const backend = `(() => {
  const core = window.__TAURI__.core, real = core.invoke;
  window.__opens = []; window.__lists = []; window.__stopped = false;
  const clock = Date.now;
  window.__minutes = 0;
  Date.now = () => clock() - 60000 * window.__minutes;
  core.invoke = (cmd,args) => {
    const op = args?.op || cmd, p = args?.payload || {};
    if (op === "task.thread") return Promise.resolve(real(cmd,args)).then(rows => [
      ...rows,{id:"page-agent",author:"Codex-EH",sessionId:"s2",kind:"result",seq:990,taskId:p.taskId,createdAt:Date.now(),
        localPages:[{source:"http://localhost:5173",url:"http://127.0.0.1:5173/"}],
        body:"The memctrl site is running in my terminal. Have a look when you're ready: http://localhost:5173?id=1#preview"}]);
    if (op === "desktop.openLocalPage") {
      window.__opens.push(p.url);
      return Promise.resolve({opened:true});
    }
    if (op === "desktop.localPages") {
      window.__lists.push(p);
      const rows = [
        {name:"Codex-EH",command:"npm run dev",url:"http://127.0.0.1:5173/",terminalKey:"session:s2",running:!window.__stopped},
        {name:"Claude-EH-Worker",command:"wrangler dev",url:"http://127.0.0.1:8787/",terminalKey:"session:s1",running:true},
        {name:"Claude-EH",command:"storybook",url:"http://[::1]:6006/",terminalKey:"session:s3",running:true}
      ];
      return Promise.resolve(window.__empty ? [] : rows.filter((r,i)=>[2,14,31][i]>=window.__minutes && (!p.retryUrl || r.url===p.retryUrl)));
    }
    return real(cmd,args);
  };
})();`;
async function app({ lang = "en", size = { width: 1440, height: 900 } } = {}) {
  const page = await browser.newPage();
  const errors = [];
  page.on("Runtime.exceptionThrown", (p) => errors.push(p.exceptionDetails.exception?.description || p.exceptionDetails.text));
  page.on("Runtime.consoleAPICalled", (p) => { if (p.type === "error") errors.push(p.args.map((a) => a.value ?? a.description).join(" ")); });
  await page.send("Page.enable"); await page.send("Runtime.enable");
  await page.send("Emulation.setDeviceMetricsOverride", { ...size, deviceScaleFactor: 1, mobile: false });
  await page.send("Page.addScriptToEvaluateOnNewDocument", { source: initScript({ lang, kind: "space", rich: true, chanMode: "on", theme: "dark", platform: "windows", view: { view: "space", activeSpaceId: "sp1", activeSpaceChannelId: "c-general" } }) });
  await page.send("Page.addScriptToEvaluateOnNewDocument", { source: backend });
  const loaded = page.once("Page.loadEventFired");
  await page.send("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/index.html` });
  await loaded;
  await sleep(900);
  const ev = (fn) => page.evaluate(`(${fn})()`);
  const until = async (fn, what, ms = 4000) => { for (let t = 0; t < ms; t += 50) { if (await ev(fn)) return; await sleep(50); } throw Error("Timed out: " + what); };
  const click = async (sel) => { await page.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) throw Error("no " + ${JSON.stringify(sel)}); el.click(); return true; })()`); await sleep(150); };
  const shot = async (name) => {
    await page.evaluate(`document.documentElement.style.caretColor = "transparent"; document.activeElement?.blur()`);
    await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 1, y: 1 });
    const { data } = await page.send("Page.captureScreenshot", { format: "png" });
    writeFileSync(join(OUT, name), Buffer.from(data, "base64"));
  };
  return { page, ev, until, click, shot, errors };
}

async function trusted(a,selector) {
  const [x,y] = await a.page.evaluate('(() => {const el=document.querySelector('+JSON.stringify(selector)+');el.scrollIntoView({block:"nearest"});const r=el.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()');
  for (const type of ["mousePressed","mouseReleased"]) await a.page.send("Input.dispatchMouseEvent",{type,x,y,button:"left",clickCount:1});
  await sleep(180);
}

try {
  for (const lang of ["en","th"]) {
    const a = await app({lang});
    await a.until(()=>document.querySelector(".lp-chip .lp-button"),"agent chip");
    await a.click("#sheet .panel-add");
    await a.shot("10c-chat-"+lang+".png");
    await a.click(".lp-chip .lp-button");
    assert.deepEqual(await a.ev(()=>window.__opens),[],"ignore synthetic click");
    await trusted(a,".lp-chip .lp-button");
    assert.deepEqual(await a.ev(()=>window.__opens),["http://127.0.0.1:5173/"]);
    const browser = '#sheet .launch-row[data-id="browser"]';
    // Observe the three servers at different times, then return to the present.
    for (const minutes of [31,14,2]) {
      await a.page.evaluate("window.__minutes="+minutes);
      await a.click(browser);
      await a.click("#sheet .panel-add");
    }
    await a.ev(()=>window.__minutes=0);
    await a.click(browser);
    await a.until(()=>document.querySelectorAll(".lp-row").length===3,"three pages");
    await a.until(()=>document.querySelector(".lp-info span").textContent.includes("2 "),"elapsed time");
    await a.shot("10a-pick-"+lang+".png");
    await trusted(a,".lp-row .lp-button");
    await a.ev(()=>document.querySelector("#local-address").focus());
    await a.page.send("Input.insertText",{text:"https://staging.example.com"});
    await a.until(()=>!document.querySelector("#lp-warning").hidden,"invalid URL");
    assert.equal(await a.ev(()=>document.querySelector('[data-local="manual"]').disabled),true);
    await a.shot("10b-invalid-"+lang+".png");
    await a.ev(()=>{
      const input=document.querySelector("#local-address");
      input.value="http://localhost:3000";input.dispatchEvent(new Event("input",{bubbles:true}));
    });
    await trusted(a,'[data-local="manual"]');
    assert.deepEqual(await a.ev(()=>window.__opens),["http://127.0.0.1:5173/","http://127.0.0.1:5173/","http://127.0.0.1:3000"]);
    assert.equal(await a.ev(()=>window.__lists.length),4,"one check per visit, no background polling");
    await a.ev(()=>{
      const input=document.querySelector("#local-address");
      input.value="";input.dispatchEvent(new Event("input",{bubbles:true}));window.__stopped=true;
    });
    await a.click("#sheet .panel-add"); await a.click(browser);
    await a.until(()=>document.querySelector(".lp-stopped"),"stopped");
    await a.shot("10d-stopped-"+lang+".png");
    await a.ev(()=>window.__stopped=false);
    await trusted(a,'[data-local="retry"]');
    assert.equal(await a.ev(()=>window.__lists.at(-1).retryUrl),"http://127.0.0.1:5173/");
    assert.equal(await a.ev(()=>document.querySelectorAll(".lp-stopped").length),0);
    await a.ev(()=>window.__stopped=true);
    await a.click("#sheet .panel-add"); await a.click(browser);
    await trusted(a,'[data-local="terminal"]');
    await a.until(()=>document.querySelector('.panel-bar [data-id="terminal:"]'),"terminal tab");
    await a.ev(()=>window.__empty=true);
    await a.click("#sheet .panel-add"); await a.click(browser);
    await a.until(()=>document.querySelector(".lp-empty"),"empty");
    assert.equal(await a.ev(()=>window.__opens.length),3);
    assert.deepEqual(a.errors,[]);
    await a.page.close();
  }
  console.log("PASS Browser 10a–10d in EN/TH, trusted clicks, stopped, retry, terminal and empty states");
} finally {
  await browser.close();
  server.close();
}

import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const probe = '<span data-reader-probe="literal">read this as text</span>';
const fence = String.fromCharCode(96).repeat(3);
const modal = "#modal.reader-modal[open]";
const body = modal + " .reader-body[tabindex='0']";
const markdown = body + " .reader-markdown";
const source = body + " .reader-source";
const size = modal + " .reader-toolbar select[data-change='reader-size']";
const expand = modal + " [data-act='reader-expand']";
const format = mode => modal + ' [data-act="reader-format"][data-format="' + mode + '"]';
const action = (name,id) => '[data-act="' + name + '"][data-id=' + JSON.stringify(String(id)) + ']';
const reportTail = "CENTURY_READER_REPORT_FINAL_28901";
const postTail = "CENTURY_READER_POST_FINAL_28902";
const permissionTail = "CENTURY_READER_PERMISSION_FINAL_28903";
const reportTitle = "What happened when the queue received the retry?";

function fillLines(prefix, length) {
  let text = "";
  for (let i=1; text.length<length; i++) {
    text += prefix + " " + String(i).padStart(4,"0") +
      " — compare both queue observations, record the input order, and keep the evidence with this task.\n";
  }
  return text;
}

function reportText(title,tail,length) {
  return ["# " + title, "", "- Read the saved evidence", "- Compare the two results", "",
    "1. Open the queue", "2. Check the stored ID", "",
    "| Condition | Expected |", "| --- | --- |", "| Retry | One job |", "",
    fence + "rust", "assert_eq!(jobs.len(), 1);", fence, "",
    "Keep this literal: " + probe, "", fillLines("Queue record",length), "", tail].join("\n");
}

export function readerFixture() {
  const report = reportText(reportTitle,reportTail,25800);
  const post = "\n\n" + reportText("Reader task post fixture",postTail,5100) + "\n\n";
  const command = "fixture-review --read-only \"queue & retry\"";
  const permission = ["Keep all permission details, original spaces and line breaks.", "",
    "  Requested folder: C:\\QA fixtures\\queue & retry", "  Literal value: " + probe,
    "Windows line break follows:\r\n    preserve this indentation and control: [\u0000].", "",
    fillLines("Permission field",25800), "", permissionTail].join("\n");
  for (const full of [report,permission]) {
    assert.ok(full.length>24576 && full.length<32000);
    assert.ok(Buffer.byteLength(full)>24576);
  }
  return {report,post,command,permission};
}

// Resize only the HWND owned by the process the harness just spawned. WebView2 reports
// logical pixels, while per-monitor-aware SetWindowPos works in physical pixels.
function resizeFixtureWindow(pid,dx,dy,env) {
  assert.ok(Number.isSafeInteger(pid) && pid>0 && Number.isSafeInteger(dx) && Number.isSafeInteger(dy));
  const script=[
    "$ErrorActionPreference='Stop'",
    "Add-Type @'",
    "using System; using System.Runtime.InteropServices;",
    "public static class ReaderFixtureWindow {",
    " [StructLayout(LayoutKind.Sequential)] public struct Rect {public int L,T,R,B;}",
    " [DllImport(\"user32.dll\")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);",
    " [DllImport(\"user32.dll\",SetLastError=true)] public static extern bool GetWindowRect(IntPtr hwnd,out Rect rect);",
    " [DllImport(\"user32.dll\",SetLastError=true)] public static extern bool SetWindowPos(IntPtr hwnd,IntPtr after,int x,int y,int width,int height,uint flags);",
    "}",
    "'@",
    "[void][ReaderFixtureWindow]::SetThreadDpiAwarenessContext([IntPtr](-4))",
    "$window=[System.Diagnostics.Process]::GetProcessById("+pid+").MainWindowHandle",
    "if ($window -eq [IntPtr]::Zero) {throw 'Fixture process has no window'}",
    "$bounds=New-Object 'ReaderFixtureWindow+Rect'",
    "if (-not [ReaderFixtureWindow]::GetWindowRect($window,[ref]$bounds)) {throw 'Could not read fixture bounds'}",
    "$width=$bounds.R-$bounds.L+("+dx+"); $height=$bounds.B-$bounds.T+("+dy+")",
    "if (-not [ReaderFixtureWindow]::SetWindowPos($window,[IntPtr]::Zero,0,0,$width,$height,0x16)) {throw 'Could not resize fixture window'}",
  ].join("\n");
  const ps = path.join(process.env.SystemRoot || process.env.WINDIR,"System32","WindowsPowerShell","v1.0","powershell.exe");
  execFileSync(ps,["-NoProfile","-NonInteractive","-Command",script],{env,windowsHide:true,timeout:10000,stdio:"pipe"});
}

export async function exerciseReader({value,send,invoke,clickWhen,until,capture,board,checkout,fixturePid,fixtureEnv}) {
  const fixture = readerFixture();
  fs.writeFileSync(path.join(checkout,"reader-fixture.json"),JSON.stringify(fixture),"utf8");
  const evaluate = (fn,...args) => value("("+fn.toString()+")(..."+JSON.stringify(args)+")");
  const exists = selector => evaluate(sel=>Boolean(document.querySelector(sel)),selector);
  const waitSelector = selector => until(()=>exists(selector),"Show "+selector);
  const readText = selector => evaluate(sel=>document.querySelector(sel)?.textContent,selector);
  const key = async (name,code) => {
    const event={key:name,code:name,windowsVirtualKeyCode:code,nativeVirtualKeyCode:code};
    await send("Input.dispatchKeyEvent",{type:"rawKeyDown",...event});
    await send("Input.dispatchKeyEvent",{type:"keyUp",...event});
  };
  async function closeReader() {
    await key("Escape",27);
    await until(async()=>!await exists(modal),"Close only the reader");
  }
  const home = async () => {
    if (await exists(modal)) await closeReader();
    if (await exists("#sheet[open]")) await clickWhen("#sheet [data-act=close-sheet]");
    if (await exists('.topbar .rail-toggle[aria-expanded="false"]')) await clickWhen(".topbar .rail-toggle");
    await clickWhen("#nav [data-view=projects]");
  };
  const selectedSize = () => evaluate(sel=>document.querySelector(sel)?.value,size);
  const textSize = selector => evaluate(sel=>parseFloat(getComputedStyle(document.querySelector(sel)).fontSize),selector);
  async function trustedClick(selector) {
    await waitSelector(selector);
    const point=await evaluate(sel=>{
      const el=document.querySelector(sel);
      el.scrollIntoView({block:"nearest",inline:"nearest",behavior:"instant"});
      const r=el.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;
      if(!el.contains(document.elementFromPoint(x,y))) throw Error("Reader control is covered: "+sel);
      return {x,y};
    },selector);
    await send("Input.dispatchMouseEvent",{type:"mouseMoved",...point});
    await send("Input.dispatchMouseEvent",{type:"mousePressed",button:"left",clickCount:1,...point});
    await send("Input.dispatchMouseEvent",{type:"mouseReleased",button:"left",clickCount:1,...point});
  }
  async function markdownSemantics(title,tail) {
    await waitSelector(markdown);
    await until(()=>evaluate((sel,last)=>document.querySelector(sel)?.textContent.includes(last),markdown,tail),
      "Load the full stored Markdown before checking its semantics");
    const result=await evaluate((sel,raw)=>{
      const node=document.querySelector(sel);
      return {
        headings:[...node.querySelectorAll("h1,h2,h3,h4,h5,h6")].map(el=>el.textContent),
        unordered:node.querySelector("ul li")?.textContent, ordered:node.querySelector("ol li")?.textContent,
        cells:[...node.querySelectorAll("table th,table td")].map(el=>el.textContent),
        fenced:node.querySelector("pre code")?.textContent.trim(),
        literal:node.textContent.includes(raw), markup:!!node.querySelector("[data-reader-probe]"),
        tail:node.lastElementChild?.textContent,
      };
    },markdown,probe);
    assert.ok(result.headings.includes(title));
    assert.equal(result.unordered,"Read the saved evidence");
    assert.equal(result.ordered,"Open the queue");
    assert.deepEqual(result.cells,["Condition","Expected","Retry","One job"]);
    assert.equal(result.fenced,"assert_eq!(jobs.len(), 1);");
    assert.equal(result.literal,true);
    assert.equal(result.markup,false,"The sample HTML remains text.");
    assert.equal(result.tail,tail,"The last paragraph survived ingestion and rendering.");
  }
  async function exactSource(expected,description) {
    await waitSelector(source);
    await until(()=>evaluate((sel,initial)=>document.querySelector(sel)?.textContent.startsWith(initial),source,expected.slice(0,40)),
      "Load the stored original for "+description);
    const actual=await readText(source);
    assert.ok(actual===expected,description+": expected "+expected.length+" characters, received "+actual.length+
      "; final 60 characters were "+JSON.stringify(actual.slice(-60)));
  }
  const panelRect=()=>evaluate(sel=>{
    const r=document.querySelector(sel).getBoundingClientRect();return {width:r.width,height:r.height};
  },modal);
  async function explicitExpand() {
    await waitSelector(expand);
    const pressed=()=>evaluate(sel=>document.querySelector(sel).getAttribute("aria-pressed"),expand);
    if (await pressed()==="true") await trustedClick(expand);
    await until(async()=>await pressed()==="false","Open the normal reader size");
    const normal=await panelRect();
    await trustedClick(expand);
    await until(async()=>{
      const r=await panelRect();
      return await pressed()==="true" && (r.width>normal.width+6 || r.height>normal.height+6);
    },"Expand the reading area after an explicit click");
    await trustedClick(expand);
    await until(async()=>{const r=await panelRect();return await pressed()==="false" &&
      Math.abs(r.width-normal.width)<2 && Math.abs(r.height-normal.height)<2;},"Restore the original reader size");
  }
  async function focusWithTab() {
    for(let i=0;i<30;i++) {
      if(await evaluate(sel=>document.querySelector(sel)===document.activeElement,body)) return;
      await key("Tab",9);
    }
    assert.fail("The reading surface was not reachable with Tab.");
  }
  async function exerciseScrolling(tail) {
    await focusWithTab();
    const top = () => evaluate(sel=>Math.round(document.querySelector(sel).scrollTop),body);
    await key("Home",36);
    await until(async()=>await top()<=1,"Home scrolls the focused reading surface to the start");
    const state=await evaluate(sel=>{
      const el=document.querySelector(sel),r=el.getBoundingClientRect();
      return {x:r.x+r.width*.4,y:r.y+r.height*.5,range:el.scrollHeight-el.clientHeight,
        background:[document.querySelector("#page").scrollTop,document.querySelector("#sheet .sheet-scroll")?.scrollTop||0]};
    },body);
    assert.ok(state.range>400,"The long fixture overflows the reading surface.");
    await send("Input.dispatchMouseEvent",{type:"mouseMoved",x:state.x,y:state.y});
    await send("Input.dispatchMouseEvent",{type:"mouseWheel",x:state.x,y:state.y,deltaX:0,deltaY:365});
    await until(async()=>await top()>80,"An actual wheel event scrolls the reader");
    const wheelTop=await top();
    await key("PageDown",34);
    await until(async()=>await top()>wheelTop+60,"Page Down moves the same scroll container");
    await key("End",35);
    await until(()=>evaluate((sel,marker)=>{
      const el=document.querySelector(sel);
      if(el.scrollHeight-el.clientHeight-el.scrollTop>3) return false;
      const walker=document.createTreeWalker(el,NodeFilter.SHOW_TEXT);
      while(walker.nextNode()) {
        const text=walker.currentNode,offset=text.textContent.indexOf(marker);
        if(offset<0) continue;
        const range=document.createRange();range.setStart(text,offset);range.setEnd(text,offset+marker.length);
        const line=range.getBoundingClientRect(),viewport=el.getBoundingClientRect();
        return line.height>0 && line.top>=viewport.top-2 && line.bottom<=viewport.bottom+2;
      }
      return false;
    },body,tail),"End makes the actual bottom marker visible inside the reader");
    const bg=await evaluate(()=>[document.querySelector("#page").scrollTop,document.querySelector("#sheet .sheet-scroll")?.scrollTop||0]);
    assert.deepEqual(bg,state.background,"Scrolling the reader does not move the page or drawer underneath.");
  }
  async function minimumWindow() {
    for(let i=0;i<3;i++) {
      const current=await evaluate(()=>({w:innerWidth,h:innerHeight,dpr:devicePixelRatio}));
      if(Math.abs(current.w-840)<=2 && Math.abs(current.h-570)<=2) return;
      resizeFixtureWindow(fixturePid,Math.round((840-current.w)*current.dpr),Math.round((570-current.h)*current.dpr),fixtureEnv);
      await new Promise(resolve=>setTimeout(resolve,200));
    }
    const actual=await evaluate(()=>[innerWidth,innerHeight]);
    assert.ok(Math.abs(actual[0]-840)<=2 && Math.abs(actual[1]-570)<=2,"Actual minimum fixture viewport: "+actual.join(" × "));
  }
  async function approvalControls(request) {
    const controls=await evaluate((sel,bodySelector)=>{
      const el=document.querySelector(sel),bodyRect=document.querySelector(bodySelector).getBoundingClientRect();
      return [...el.querySelectorAll("[data-act=answer]")].map(button=>{
        const r=button.getBoundingClientRect(),hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
        return {id:button.dataset.id,run:button.dataset.run,allow:button.dataset.allow,
          visible:r.width>0 && r.height>0 && r.left>=0 && r.right<=innerWidth+1 && r.bottom<=innerHeight+1 &&
            r.top>=bodyRect.bottom-2 && button.contains(hit) && !button.disabled};
      });
    },modal,body);
    assert.deepEqual(controls.map(c=>c.allow).sort(),["no","yes"]);
    for(const c of controls) {
      assert.equal(c.id,request.id);assert.equal(c.run,request.runId);
      assert.equal(c.visible,true,"Both decision buttons stay fully visible and clickable without scrolling the footer.");
    }
  }
  const project=await invoke("project.create",{name:"Reader fixtures",path:checkout});
  const task=await invoke("task.create",{workspaceId:project.id,title:"Read the long queue report"});
  const other=await invoke("task.create",{workspaceId:project.id,title:"Independent permission request"});
  const start=(id,name)=>invoke("session.create",{workspaceId:project.id,taskId:id,provider:"Codex",name,mode:"managed"});
  const a=await start(task.id,"Reader fixture A"),b=await start(other.id,"Reader fixture B");
  await until(async()=>{
    const rows=(await invoke("snapshot")).sessions;
    return [a,b].every(peer=>rows.find(s=>s.id===peer.id)?.status==="ready");
  },"Start both offline fixture providers");
  const turn=(session,text)=>invoke("session.send",{sessionId:session.id,runId:session.runId,text});
  await turn(a,"FIXTURE READER REPORT");
  await until(async()=> (await invoke("snapshot")).sessions.find(s=>s.id===a.id)?.status==="review","Finish the long offline agent turn");
  const post=JSON.parse(board(["post",task.id,"--session",a.id,"--kind","result","--body",fixture.post]));
  await turn(a,"FIXTURE READER PERMISSION");
  await turn(b,"FIXTURE READER PEER");
  const requests=await until(async()=>{
    const rows=(await invoke("snapshot")).requests.filter(r=>[a.id,b.id].includes(r.sessionId) && r.status==="pending");
    return rows.length===2 && rows;
  },"Persist two independent requests with identical provider keys");
  const mine=requests.find(r=>r.sessionId===a.id),peer=requests.find(r=>r.sessionId===b.id);
  assert.equal(mine.providerKey,peer.providerKey);
  assert.notEqual(mine.id,peer.id);assert.notEqual(mine.runId,peer.runId);
  assert.equal(mine.taskId,task.id);assert.equal(peer.taskId,other.id);
  assert.equal(mine.detailTruncated,true,"The global snapshot carries a compact permission preview.");
  assert.ok(!mine.detail.includes(permissionTail));
  const preview=(await invoke("session.logs",{sessionId:a.id,preview:true})).find(log=>log.role==="agent" && log.body.includes(reportTitle));
  assert.ok(preview?.hasMore && !preview.body.includes(reportTail),"The transcript list also carries a short preview.");

  async function openLog() {
    await home();await clickWhen("#rail-sessions "+action("session",a.id));
    const id=await until(()=>evaluate(title=>{
      const row=[...document.querySelectorAll("#logs .log-row")].find(node=>node.textContent.includes(title));
      return row?.querySelector("[data-act=read-log]")?.dataset.id;
    },reportTitle),"Find the full-reader action on the original agent log");
    await trustedClick("#logs "+action("read-log",id));
    await waitSelector(markdown);
  }
  await openLog();
  await markdownSemantics(reportTitle,reportTail);
  await capture("reader-preview");
  await trustedClick(format("source"));await waitSelector(source);
  await exactSource(fixture.report,"Original agent transcript");
  await trustedClick(format("markdown"));await waitSelector(markdown);
  await explicitExpand();
  const sizes=await evaluate(sel=>[...document.querySelector(sel).options].map(o=>o.value),size);
  assert.deepEqual(sizes,["15","17","20","24"]);
  const desired=await selectedSize()==="24" ? "20" : "24";
  await evaluate((sel,v)=>{const control=document.querySelector(sel);control.value=v;control.dispatchEvent(new Event("change",{bubbles:true}));},size,desired);
  await until(async()=>await selectedSize()===desired && Math.abs(await textSize(markdown+" p")-Number(desired))<=1,"The selected size changes the actual reading text");
  assert.equal(await evaluate(()=>document.getElementById("app-text-size").value),desired,"The sidebar reflects the reader preference.");
  await exerciseScrolling(reportTail);await capture("reader-agent-tail");
  await closeReader();await home();
  await clickWhen("#page "+action("project-board",project.id));
  await clickWhen("#page "+action("task",task.id));
  await until(async()=>await textSize("#thread .message .reader-markdown p")===Number(desired),"The card conversation uses the same reading size.");
  await trustedClick("#sheet "+action("read-post",post.id));
  await markdownSemantics("Reader task post fixture",postTail);
  assert.equal(await selectedSize(),desired,"Font size survives closing and opening another reader.");
  await trustedClick(format("source"));await waitSelector(source);
  await exactSource(fixture.post,"Original agent-authored board post");
  await closeReader();
  assert.ok(await exists("#sheet[open]"),"Closing a post reader returns to its task.");
  await home();
  const previousLoad=await value("performance.timeOrigin");
  await send("Page.reload",{ignoreCache:true});
  await until(()=>value("performance.timeOrigin !== "+previousLoad+" && document.body.dataset.screen==='desk'"),"Reload the isolated WebView");
  await openLog();
  assert.equal(await selectedSize(),desired,"The font preference survived a document reload.");
  assert.ok(Math.abs(await textSize(markdown+" p")-Number(desired))<=1);
  await closeReader();await home();
  await trustedClick("#page "+action("request",mine.id));
  await waitSelector(source);
  const origin=await readText(modal+" .reader-origin");
  for(const original of [project.name,task.title,a.name]) assert.ok(origin.includes(original),"Identify "+original+" in the permission reader");
  const runInFooter=await evaluate(sel=>document.querySelector(sel)?.getAttribute("title"),modal+" .reader-status small");
  assert.equal(runInFooter,a.runId,"The visible run suffix identifies the full original run.");
  const fullPermission=fixture.command+"\n"+fixture.permission;
  await exactSource(fullPermission,"Original permission command and reason");
  await capture("reader-permission-review");
  await minimumWindow();
  await approvalControls(mine);
  await exerciseScrolling(permissionTail);
  await approvalControls(mine);
  await capture("reader-permission-minimum-tail");
  await trustedClick(modal+" "+action("answer",mine.id)+'[data-allow="no"]');
  await until(async()=> (await invoke("snapshot")).requests.some(r=>r.id===mine.id && r.runId===a.runId && r.status==="resolved"),"Resolve only the reviewed offline request");
  assert.equal((await invoke("snapshot")).requests.find(r=>r.id===peer.id && r.runId===b.runId)?.status,"pending");
  assert.equal(fs.readFileSync(path.join(checkout,"fixture-"+a.id+".log"),"utf8"),"decline\n");
  assert.equal(fs.existsSync(path.join(checkout,"fixture-"+b.id+".log")),false);
  await home();
}

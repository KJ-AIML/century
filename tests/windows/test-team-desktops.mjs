// Run from a Century checkout on Windows: node tests/windows/test-team-desktops.mjs
// Live collaborators work through the two board DBs announced at TEAM_READY.
// The only process that moves messages between boards is Century desktop.
import assert from "node:assert/strict";
import { execFile, execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";

assert.equal(process.platform, "win32", "The desktop dogfood harness uses WebView2.");
const repo = path.resolve(process.env.CENTURY_QA_REPO || process.cwd());
const release = path.join(repo,"src-tauri","target","release");
const executable = path.join(release,"Century.exe"), boardBin = path.join(release,"century-board.exe");
for (const required of [executable,boardBin,path.join(repo,"tools","team-bridge.cjs")]) fs.accessSync(required);
const testDir = fs.mkdtempSync(path.join(repo,"src-tauri","target","team-dogfood-"));
const siteDir = path.resolve(process.env.CENTURY_QA_SITE || path.join(testDir,"guest-project"));
const manifestPath = path.join(testDir,"manifest.json"), transcriptPath=path.join(testDir,"transcript.json");
const hostDir = path.join(testDir,"host-project");
fs.mkdirSync(hostDir); fs.mkdirSync(siteDir,{recursive:true});
const { default:bridge } = await import(pathToFileURL(path.join(repo,"tools","team-bridge.cjs")));
const { serve } = await import(pathToFileURL(path.join(repo,"tools","century-team.mjs")));
const profiles = [], children = [];
let gateway, interrupted=false;
for (const signal of ["SIGINT","SIGTERM"]) process.on(signal,()=>{interrupted=true;});

async function until(check, label, timeout=40000, interval=220) {
  const end=Date.now()+timeout;
  let lastError;
  do {
    if (interrupted) throw new Error("Demo interrupted.");
    for (const p of children) if (p.exitCode!==null || p.signalCode) throw new Error("A Century desktop exited while checking "+label);
    try {
      const result=await check();
      if (result) return result;
    } catch(e) {lastError=String(e);}
    await delay(interval);
  } while (Date.now()<end);
  throw new Error("Timed out: "+label+(lastError?" ("+lastError+")":""));
}
async function freePort() {
  const netServer=net.createServer();
  netServer.listen(0,"127.0.0.1");await once(netServer,"listening");
  const port=netServer.address().port;
  await new Promise(resolve=>netServer.close(resolve));
  return port;
}
function board(peer,args,payload,session) {
  const env={...peer.env};
  if (session) env.CENTURY_SESSION_ID=session;
  try {
    const output=execFileSync(boardBin,args,{env,encoding:"utf8",windowsHide:true,timeout:20000,
      input:payload===undefined?undefined:JSON.stringify(payload), maxBuffer:8*1024*1024});
    return JSON.parse(output);
  } catch(e) {
    // A team-bind input or team-invite output may hold private data; report only its diagnostic.
    throw new Error(args[0]+" failed: "+String(e.stderr || e.message).slice(0,600));
  }
}
async function launch(label) {
  const folder=path.join(testDir,label), roaming=path.join(folder,"roaming");
  const shim=path.join(roaming,"npm","node_modules","@openai","codex","bin","codex.js");
  fs.mkdirSync(path.dirname(shim),{recursive:true});
  fs.copyFileSync(path.join(repo,"tests","windows","century-provider-fixture.cjs"),shim);
  const port=await freePort();
  const db=path.join(folder,"board.sqlite3");
  const env={...process.env,APPDATA:roaming,
    CODEX_HOME:path.join(folder,"codex-profile"),COMPUTERNAME:"QA-"+label.toUpperCase(),
    CENTURY_BOARD_DB:db,CENTURY_BOARD_BIN:boardBin,
    WEBVIEW2_USER_DATA_FOLDER:path.join(folder,"webview"),
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:"--remote-debugging-address=127.0.0.1 --remote-debugging-port="+port};
  delete env.CENTURY_SESSION_ID;delete env.CENTURY_RUN_ID;delete env.CENTURY_TASK_ID;
  const proc=spawn(executable,[],{env,cwd:folder,windowsHide:true,stdio:"ignore"});
  children.push(proc);
  const peer={label,folder,db,env,proc,socket:null};
  profiles.push(peer);
  const page=await until(async()=>{
    const res=await fetch("http://127.0.0.1:"+port+"/json/list",{signal:AbortSignal.timeout(1500)});
    return (await res.json()).find(p=>p.type==="page" && p.webSocketDebuggerUrl && /tauri/.test(p.url));
  },"open "+label+" WebView");
  const socket=new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve,reject)=>{socket.onopen=resolve;socket.onerror=reject;});
  peer.socket=socket;
  let seq=0;const pending=new Map();
  socket.onmessage=({data})=>{
    const reply=JSON.parse(data);
    if(!pending.has(reply.id))return;
    const cb=pending.get(reply.id);pending.delete(reply.id);
    reply.error?cb.reject(new Error(reply.error.message)):cb.resolve(reply.result);
  };
  socket.onclose=()=>{for(const cb of pending.values()) cb.reject(new Error("WebView closed."));pending.clear();};
  const send=(method,params={})=>new Promise((resolve,reject)=>{
    const id=++seq;
    const timer=setTimeout(()=>{pending.delete(id);reject(new Error(label+" WebView command timed out: "+method));},22000);
    pending.set(id,{resolve:r=>{clearTimeout(timer);resolve(r);},reject:e=>{clearTimeout(timer);reject(e);}});
    socket.send(JSON.stringify({id,method,params}));
  });
  peer.value=async expression=>{
    const r=await send("Runtime.evaluate",{expression,awaitPromise:true,returnByValue:true});
    if(r.exceptionDetails)throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  peer.invoke=(op,payload={})=>peer.value("window.__TAURI__.core.invoke('dispatch',"+JSON.stringify({op,payload})+")");
  peer.act=(action,attrs={})=>peer.value("(()=>{const b=document.createElement('button');Object.assign(b.dataset,"+
    JSON.stringify({act:action,...attrs})+");document.body.append(b);b.click();b.remove();return true})()");
  await until(()=>peer.value("document.body.dataset.screen==='desk' && Boolean(document.querySelector('#page'))"),label+" Desk");
  return peer;
}

async function prepare(peer,folder,role,provider) {
  const projectName="Book Festival "+peer.label;
  await peer.act("new-project");
  await until(()=>peer.value("!!document.querySelector('#modal form[data-form=project]')"),"new project form");
  await peer.value("(()=>{const f=document.querySelector('#modal form[data-form=project]');f.elements.name.value="+JSON.stringify(projectName)+
    ";f.elements.path.value="+JSON.stringify(folder.replaceAll("\\","/"))+
    ";for(const e of [f.elements.name,f.elements.path])e.dispatchEvent(new Event('input',{bubbles:true}));f.requestSubmit();return true})()");
  const project=await until(async()=>(await peer.invoke("snapshot")).workspaces.find(w=>w.name===projectName),"create "+projectName);
  await until(()=>peer.value("!document.querySelector('#modal').open && !!document.querySelector('.ws-hub-head')"),"activate project");
  const actor=await peer.invoke("session.create",{workspaceId:project.id,provider,mode:"linked",name:role,locator:"Local QA teammate "+role});
  await until(()=>peer.value("!!document.querySelector('.rail [data-act=session][data-id="+JSON.stringify(actor.id)+"]')"),peer.label+" real local session in roster");
  await peer.act("open-group-chat",{id:project.id});
  const task=await until(async()=>(await peer.invoke("snapshot")).tasks.find(t=>t.workspaceId===project.id && t.title==="Team Group Chat · "+projectName),"open normal team chat");
  // A just-created session may still be awaiting the desktop's snapshot refresh.
  if(!(await peer.invoke("task.members",{taskId:task.id})).some(m=>m.id===actor.id)) {
    await peer.invoke("task.participate",{taskId:task.id,sessionId:actor.id,joined:true});
  }
  // The task row is committed before the original UI action finishes refreshing
  // and opens its card. Opening a dialog during that refresh can immediately close it.
  await until(()=>peer.value("document.querySelector('#message')?.form?.dataset.task === "+JSON.stringify(task.id)),peer.label+" group composer on screen");
  await peer.act("task-people",{id:task.id});
  await until(()=>peer.value("!!document.querySelector('#modal form[data-form=team-join]') && !!document.querySelector('#modal [data-act=team-invite]')"),
    "Team Group Chat member controls");
  await peer.act("close-modal");
  return {project,actor,task};
}

async function closePeer(peer) {
  const p=peer.proc;
  if(p.exitCode===null && !p.signalCode && peer.socket?.readyState===WebSocket.OPEN) {
    const ended=once(p,"exit",{signal:AbortSignal.timeout(9000)}).catch(()=>{});
    await peer.value("document.querySelector('[data-window=close]')?.click();true").catch(()=>{});
    await ended;
  }
  peer.socket?.close();
  if(p.exitCode===null && !p.signalCode) {
    const ended=once(p,"exit",{signal:AbortSignal.timeout(5000)}).catch(()=>{});
    p.kill();await ended;
  }
}

async function pickInvitation(peer,task,sessionId,invitation,mode) {
  await peer.act("task-people",{id:task.id});
  const selector=mode==="Save" ? "#modal [data-act=team-invite]" : "#modal form[data-form=team-join]";
  await until(()=>peer.value("Boolean(document.querySelector("+JSON.stringify(selector)+"))"),mode+" invitation control");
  if (mode==="Save") {
    await peer.value("document.querySelector('#modal [data-act=team-invite]').click();true");
  } else {
    await peer.value("(()=>{const f=document.querySelector('#modal form[data-form=team-join]');"+
      "f.elements.sessionId.value="+JSON.stringify(sessionId)+";if(!f.elements.sessionId.value)throw Error('Missing local session');"+
      "f.elements.sessionId.dispatchEvent(new Event('change',{bubbles:true}));f.requestSubmit();return true})()");
  }
  const script=path.join(repo,"tests","windows","select-team-invitation.ps1");
  try {
    await promisify(execFile)("powershell.exe",["-NoProfile","-NonInteractive","-STA","-File",script,
      "-CenturyProcessId",String(peer.proc.pid),"-Mode",mode,"-Invitation",invitation],
      {windowsHide:true,timeout:34000,maxBuffer:64*1024});
  } catch (error) {
    // Keep private file paths, shell command lines and UI text out of failure logs.
    const detail=String(error.stderr || "").match(/^TEAM_PICKER_ERROR (.+)$/m)?.[1];
    throw new Error(mode+" invitation picker failed: "+(detail || "the helper did not complete"));
  }
  if(mode==="Save") {
    await until(()=>fs.existsSync(invitation) && fs.statSync(invitation).size>0,"save private invitation");
    await peer.act("close-modal");
  } else {
    await until(()=>peer.value("!document.querySelector('#modal').open"),"finish native team enrollment");
  }
}

async function runDemo() {
  const host=await launch("host");
  const guest=await launch("guest");
  const h=await prepare(host,hostDir,"Reviewer","Codex");
  const g=await prepare(guest,siteDir,"Designer","Claude");
  const key=path.join(testDir,"key.pem"), cert=path.join(testDir,"certificate.pem");
  const gitSSL="C:/Program Files/Git/mingw64/bin/openssl.exe";
  const openssl=process.env.CENTURY_TEST_OPENSSL || process.env.OPENSSL_BIN || (fs.existsSync(gitSSL)?gitSSL:"openssl");
  const sslEnv={...process.env};
  if(!sslEnv.OPENSSL_CONF && openssl===gitSSL)sslEnv.OPENSSL_CONF="C:/Program Files/Git/mingw64/etc/ssl/openssl.cnf";
  execFileSync(openssl,["req","-new","-x509","-newkey","rsa:2048","-nodes","-days","1","-subj","/CN=localhost",
    "-addext","subjectAltName=IP:127.0.0.1","-keyout",key,"-out",cert],{env:sslEnv,windowsHide:true,stdio:"pipe",timeout:20000});
  process.env.CENTURY_BOARD_DB=host.db;process.env.CENTURY_BOARD_BIN=boardBin;
  gateway=await serve("127.0.0.1",0,cert,key);
  const invitation=path.join(testDir,"member-invitation.json");
  if (process.argv.includes("--cli-pairing")) {
    // Explicit fallback for hosts without interactive Windows UI Automation.
    const invite=board(host,["team-invite",h.task.id]);
    fs.writeFileSync(invitation,JSON.stringify(invite),{flag:"wx",mode:0o600});
    const identity=board(guest,["team-identity",g.task.id,g.actor.id]);
    const enrolled=await bridge.run({op:"enroll",binding:{...identity,sessionId:g.actor.id,invite}});
    assert.equal(enrolled.taskId,h.task.id);
    board(guest,["team-bind"],{taskId:g.task.id,sessionId:g.actor.id,hostTask:h.task.id,liveAfter:enrolled.liveAfter,path:invitation});
    console.log("Pairing via the explicit CLI fallback");
  } else {
    await pickInvitation(host,h.task,h.actor.id,invitation,"Save");
    await pickInvitation(guest,g.task,g.actor.id,invitation,"Open");
    console.log("PASS native invitation Save and Open via the Team Group Chat member controls");
  }
  const thread=(p,id)=>p.invoke("task.thread",{taskId:id});
  const member=(p,t,id)=>p.invoke("task.members",{taskId:t}).then(rows=>rows.find(m=>m.id===id));
  await until(()=>member(guest,g.task.id,h.actor.id),"background sync imports host Reviewer",60000);
  const remote=await until(()=>member(host,h.task.id,g.actor.id),"enrolled remote Designer");
  assert.equal(remote.provider,"Claude");

  // A separate offline provider verifies the managed runtime receives an actual
  // foreign question and submits a reply by board CLI from its own checkout.
  const marker="policy-"+randomUUID();
  fs.writeFileSync(path.join(hostDir,"job-policy.txt"),marker);
  const fixture=await host.invoke("session.create",{workspaceId:h.project.id,provider:"Codex",mode:"managed",name:"Routing Check",taskId:h.task.id});
  await until(()=>member(guest,g.task.id,fixture.id),"guest sees host-managed fixture",60000);
  const probe=board(guest,["post",g.task.id,"--kind","question","--to",fixture.id,"--body","Please read job-policy.txt in your checkout and report its value."],undefined,g.actor.id);
  await until(async()=>(await thread(guest,g.task.id)).find(m=>m.replyTo===probe.id && m.sessionId===fixture.id && m.body.includes(marker)),
    "managed host provider replies to the original guest question",100000);
  console.log("PASS two Windows desktops, distinct boards, native member controls, automatic managed round trip");
  if (process.argv.includes("--routing-only")) return;

  const brief="@"+remote.name+" ช่วยทำหน้าเว็บภาษาไทยสำหรับงานหนังสือชุมชนแบบ responsive ให้ผู้ใช้กรอกชื่อเพื่อลงทะเบียน RSVP เห็นการยืนยัน รีเฟรชแล้วยังเห็นสถานะเดิม และยกเลิกได้ เมื่อพร้อมส่งรีวิวให้ตอบคำถามนี้บนการ์ดเดิม";
  const q=board(host,["post",h.task.id,"--kind","question","--to",g.actor.id,"--body",brief],undefined,h.actor.id);
  await until(async()=>(await thread(guest,g.task.id)).some(m=>m.id===q.id && m.recipientId===g.actor.id && m.sessionId===h.actor.id),
    "initial website assignment reaches the guest Designer",60000);
  const manifest={hostDb:host.db,guestDb:guest.db,hostTask:h.task.id,guestTask:g.task.id,hostSession:h.actor.id,guestSession:g.actor.id,
    reviewer:h.actor.id,designer:g.actor.id,boardBin,siteDir,questionId:q.id,testDir,transcriptPath,managedProbeId:probe.id};
  fs.writeFileSync(manifestPath,JSON.stringify(manifest,null,2),{flag:"wx"});
  console.log("TEAM_READY "+manifestPath);
  const done=await until(async()=>{
    const hrows=await thread(host,h.task.id);
    if(!hrows.some(m=>m.replyTo===q.id && m.sessionId===g.actor.id))return false;
    const final=hrows.find(m=>m.seq>q.seq && m.sessionId===h.actor.id && /^QA passed\b/i.test(m.body));
    if(!final)return false;
    const grows=await thread(guest,g.task.id);
    return grows.some(m=>m.id===final.id && m.body===final.body && m.sessionId===h.actor.id) && {hrows,grows,final};
  },"Designer delivers the site and Reviewer posts QA passed back to both boards",15*60*1000,1250);
  const startGuest=done.grows.find(m=>m.id===q.id);
  const hostEvents=done.hrows.filter(m=>m.seq>=q.seq);
  const guestIds=new Set(done.grows.filter(m=>m.seq>=startGuest.seq).map(m=>m.id));
  assert.ok(hostEvents.every(m=>guestIds.has(m.id)),"Both peers must have every website conversation event.");
  assert.ok(fs.statSync(path.join(siteDir,"index.html")).size>0,"Designer site entry point");
  const transcript=hostEvents.map(({id,seq,author,kind,body,replyTo,sessionId,recipientId})=>({id,seq,author,kind,body,replyTo,sessionId,recipientId}));
  fs.writeFileSync(transcriptPath,JSON.stringify({transport:"two native Windows Century instances",managedProbe:"passed",websiteQuestion:q.id,finalId:done.final.id,events:transcript},null,2));
  console.log("TEAM_QA_PASSED "+transcriptPath);
}
try {
  await runDemo();
} finally {
  await Promise.allSettled(profiles.map(closePeer));
  if(gateway){gateway.closeAllConnections();await new Promise(resolve=>gateway.close(resolve));}
  // Only these files were made by this run, under its unique private fixture.
  for(const name of ["key.pem","member-invitation.json"])fs.rmSync(path.join(testDir,name),{force:true});
}

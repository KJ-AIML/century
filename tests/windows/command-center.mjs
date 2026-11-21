import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

// Exercise the shipped window and CLI together on the harness's private SQLite board.
export async function exerciseCommandCenter({value,send,invoke,clickWhen,until,board,capture,test}) {
  const projectName = "Studio launch";
  const taskTitle = "Publish the product page";
  const projectHome = "#nav [data-view=projects]";
  async function closeTask() {
    if (await value("document.querySelector('#sheet').open")) await clickWhen('#sheet [data-act=close-sheet]');
  }
  async function home() {
    await closeTask();
    await clickWhen(projectHome);
    await until(()=>value("document.querySelector('.portfolio h1')?.textContent==='Projects'"),"Open all projects");
  }
  async function submitForm(kind, fields) {
    const sel = '[data-form="'+kind+'"]';
    await until(()=>value("!!document.querySelector("+JSON.stringify(sel)+")"),"Open "+kind+" form");
    await value(`(() => {
      const f=document.querySelector(${JSON.stringify(sel)});
      for(const [n,v] of Object.entries(${JSON.stringify(fields)})) {
        f.elements[n].value=v;
        f.elements[n].dispatchEvent(new Event('input',{bubbles:true}));
        f.elements[n].dispatchEvent(new Event('change',{bubbles:true}));
      }
      if(!f.reportValidity()) throw Error('Form value was rejected');
      f.requestSubmit();return true;
    })()`);
  }
  const shot = label => capture("command-center-"+label);
  await home();
  await clickWhen('#page [data-act=new-project]');
  await submitForm("project",{name:projectName,stages:"Design, Confirmed, Sent"});
  const project=await until(async()=>(await invoke("snapshot")).workspaces.find(p=>p.name===projectName),"Create folderless project");
  assert.equal(project.folderless,true);
  await home();
  await clickWhen('[data-act=capture-idea]');
  await submitForm("idea",{title:taskTitle});
  const idea=await until(async()=>(await invoke("snapshot")).ideas.find(i=>i.title===taskTitle),"Capture idea independently");
  await clickWhen('[data-act=assign-idea][data-id="'+idea.id+'"]');
  await submitForm("assign-idea",{workspaceId:project.id});
  const task=await until(async()=>(await invoke("snapshot")).tasks.find(t=>t.workspaceId===project.id&&t.title===taskTitle),"Convert idea into the original project");
  const stages=(await invoke("snapshot")).projectStages.filter(s=>s.workspaceId===project.id);
  assert.deepEqual(stages.map(s=>s.label),["Design","Confirmed","Sent"]);
  assert.equal(task.stage,stages[0].stage);
  assert.equal(stages[2].done,true);
  await assert.rejects(invoke("terminal.open",{taskId:task.id,cols:80,rows:20}));
  await home();
  await clickWhen('#page [data-act=switch-workspace][data-id="'+project.id+'"]');
  await clickWhen('#nav [data-view=overview]');
  await clickWhen('[data-act=attach-project][data-id="'+project.id+'"]');
  const folder=path.join(test,"studio-checkout");fs.mkdirSync(folder);
  await submitForm("attach-project",{path:folder});
  await until(async()=>(await invoke("snapshot")).workspaces.find(p=>p.id===project.id)?.folderless===false,"Attach folder to existing project");
  const otherDir=path.join(test,"backend-checkout");fs.mkdirSync(otherDir);
  const other=await invoke("project.create",{name:"Orders API",path:otherDir});
  const another=await invoke("task.create",{workspaceId:other.id,title:"Check the queue"});
  const peer=(ws,card)=>invoke("session.create",{workspaceId:ws,taskId:card,provider:"Claude",name:"Claude 2",mode:"linked",locator:"Existing developer terminal"});
  const studioPeer=await peer(project.id,task.id),backendPeer=await peer(other.id,another.id);
  const ask=(t,s,target,txt)=>JSON.parse(board(["ask",t,"--session",s,"--for",target,"--body",txt]));
  const logo=ask(task.id,studioPeer.id,"you","Which logo file should go on the product page?");
  const supplier=ask(task.id,studioPeer.id,"Supplier","Which product photos are cleared?");
  const backend=ask(another.id,backendPeer.id,"you","What should the retry timeout be?");
  await home();
  const logoSelector='[data-act=input][data-id="'+logo.id+'"]';
  await until(()=>value("!!document.querySelector("+JSON.stringify(logoSelector)+")"),"Show owner inputs from all projects");
  await shot("projects");
  const colleague=await invoke("session.create",{workspaceId:project.id,taskId:task.id,provider:"Codex",name:"Codex 1",mode:"linked",locator:"Second terminal"});
  const peerQuestion=JSON.parse(board(["post",task.id,"--session",studioPeer.id,"--kind","question","--to",colleague.id,"--body","Which component reads the logo asset?"]));
  await clickWhen('[data-act=project-board][data-id="'+project.id+'"]');
  await until(()=>value("!!document.querySelector('.board-exchange[data-at="+JSON.stringify(peerQuestion.id)+"]')"),"Load exact peer exchange on the card");
  await clickWhen('[data-act=board-filter][data-filter=needs]');
  await until(()=>value("document.querySelectorAll('.work-card').length===1"),"Filter to the card waiting on its owner");
  const cardText=await value("document.querySelector('.work-card').innerText");
  for(const snippet of ["Claude 2","Codex 1","Waiting on Supplier","Needs your answer","Which component reads the logo asset?"]) assert.ok(cardText.includes(snippet),snippet);
  await shot("card-collaboration");
  await clickWhen(logoSelector);
  const formContext=await value("document.querySelector('#modal').innerText");
  for(const part of [projectName,taskTitle,"Claude 2"])assert.ok(formContext.includes(part),part);
  await submitForm("input",{body:"Use shop-v2.svg."});
  const reply=await until(async()=>(await invoke("task.thread",{taskId:task.id})).find(m=>m.replyTo===logo.questionId&&m.body==="Use shop-v2.svg."),"Save exact-session reply");
  assert.equal(reply.recipientId,studioPeer.id);
  const open=(await invoke("snapshot")).inputs.map(i=>i.id);
  assert.ok(!open.includes(logo.id)&&open.includes(supplier.id)&&open.includes(backend.id));
  assert.ok(!JSON.parse(board(["inbox",backendPeer.id])).some(m=>m.id===reply.id));
  assert.ok(JSON.parse(board(["inbox",studioPeer.id])).some(m=>m.id===reply.id));
  await until(()=>value("!!document.querySelector('.workboard-empty')"),"Resolving your request clears the Needs you filter while the supplier request remains");
  await clickWhen('[data-act=board-filter][data-filter=all]');
  await clickWhen('.board-exchange[data-at="'+peerQuestion.id+'"]');
  await until(()=>value("document.activeElement.dataset.message==="+JSON.stringify(peerQuestion.id)),"Jump to the question shown on the card");
  await home();
  await clickWhen('[data-act=project-board][data-id="'+project.id+'"]');
  await clickWhen('#page [data-act=task][data-id="'+task.id+'"]');
  await clickWhen('#sheet [data-act=desk-tab][data-id=details]');
  await clickWhen('#sheet [data-act=investigate]');
  await submitForm("investigate",{recipientId:studioPeer.id,body:"Check where the product logo is used."});
  const question=await until(async()=>(await invoke("task.thread",{taskId:task.id})).find(m=>m.kind==="question"&&m.body.includes("Check where the product logo")),"Send a task investigation to its selected peer");
  assert.equal(question.recipientId,studioPeer.id);
  JSON.parse(board(["reply",question.id,"--session",studioPeer.id,"--body","The logo is referenced in src/product.ts."]));
  await until(async()=>(await invoke("task.thread",{taskId:task.id})).some(m=>m.replyTo===question.id&&m.sessionId===studioPeer.id),"Attach a peer's finding to its question");

  async function openCardShell(ws,card) {
    await home();
    await clickWhen('[data-act=project-board][data-id="'+ws+'"]');
    await clickWhen('#page [data-act=task][data-id="'+card+'"]');
    await clickWhen('#sheet [data-act=desk-tab][data-id=details]');
    await clickWhen('#sheet [data-act=task-terminal][data-id="'+card+'"]');
    await until(()=>value("document.querySelector('#terminal-dock')?.dataset.terminalState==='running' && document.querySelector('#terminal-dock').dataset.terminalTask==="+JSON.stringify(card)),"Start task shell");
  }
  async function runInFocusedShell(command) {
    await value("document.querySelector('.terminal-screen:not([hidden]) .xterm-helper-textarea').focus();true");
    for(const ch of command) {
      await send("Input.dispatchKeyEvent",{type:"keyDown",key:ch,text:ch});
      await send("Input.dispatchKeyEvent",{type:"keyUp",key:ch});
    }
    await send("Input.dispatchKeyEvent",{type:"keyDown",key:"Enter",code:"Enter",text:"\r",windowsVirtualKeyCode:13,nativeVirtualKeyCode:13});
    await send("Input.dispatchKeyEvent",{type:"keyUp",key:"Enter",code:"Enter",windowsVirtualKeyCode:13,nativeVirtualKeyCode:13});
  }
  async function writeMarker(card,dir) {
    const marker=path.join(dir,"terminal-origin.txt");
    const {terminalId}=await invoke("terminal.open",{taskId:card,cols:80,rows:24});
    const raw=async()=>Buffer.from((await invoke("terminal.read",{terminalId,after:0})).data,"base64").toString("utf8");
    try{
      await until(async()=>(await raw()).includes("PS "),"Wait for the interactive PowerShell prompt",15000);
      await runInFocusedShell("[IO.File]::WriteAllText((Join-Path (Get-Location) 'terminal-origin.txt'), $env:CENTURY_TASK_ID); Write-Output ('board-shell-' + (17*13))");
      await until(()=>fs.existsSync(marker)&&fs.readFileSync(marker,"utf8")===card,"Keyboard input reaches the correct PowerShell checkout",12000);
      await until(()=>value("document.querySelector('.terminal-screen:not([hidden])')?.textContent.includes('board-shell-221')"),"Render actual shell output",12000);
    }catch(err){
      const state=await value("({focus:document.activeElement?.className,phase:document.querySelector('#terminal-dock').dataset.terminalState, visible:document.querySelector('.terminal-screen:not([hidden])')?.textContent?.slice(-1500)})");
      await shot("terminal-diagnostic");
      throw Error(err.message+" in "+dir+"; terminal "+JSON.stringify(state)+"; raw "+JSON.stringify((await raw()).slice(-1900)),{cause:err});
    }
  }
  await openCardShell(project.id,task.id);
  await writeMarker(task.id,folder);
  await clickWhen('#terminal-dock [data-terminal-action=minimize]');
  await home();
  const openShell='#page [data-act=task-terminal][data-id="'+task.id+'"]';
  await clickWhen(openShell);
  assert.equal(await value("document.querySelector('#terminal-dock').dataset.terminalTask"),task.id);
  await clickWhen('#terminal-dock [data-terminal-action=minimize]');
  await openCardShell(other.id,another.id);
  await writeMarker(another.id,otherDir);
  await clickWhen('#terminal-dock [data-terminal-task="'+task.id+'"][role=tab]');
  await shot("terminal");
  assert.equal(await value("document.querySelectorAll('#terminal-dock [role=tab]').length"),2);
  await clickWhen('#terminal-dock [data-terminal-action=end]');
  await clickWhen('#terminal-dock [data-terminal-action=end]');
  await until(()=>value("document.querySelector('#terminal-dock').dataset.terminalTask==="+JSON.stringify(another.id)),"Ending one shell leaves its peer tab open");
  await clickWhen('#terminal-dock [data-terminal-action=end]');
  await clickWhen('#terminal-dock [data-terminal-action=end]');
  await until(()=>value("!document.querySelector('#terminal-dock').open"),"Close final terminal");
  await home();
  await clickWhen('[data-act=project-board][data-id="'+project.id+'"]');
  await clickWhen('#page [data-act=task][data-id="'+task.id+'"]');
  await clickWhen('#sheet [data-act=desk-tab][data-id=details]');
  await value(`(()=>{const s=document.querySelector('#sheet [data-change=move]');s.value=${JSON.stringify(stages[2].stage)};s.dispatchEvent(new Event('change',{bubbles:true}));return true})()`);
  await until(async()=>(await invoke("snapshot")).tasks.find(t=>t.id===task.id)?.stage===stages[2].stage,"Move card to the project's custom final stage");
  await home();
  console.log("PASS Projects, custom stages, folderless idea → task → checkout, scoped owner reply, independent supplier and peer requests and two real in-window PowerShell sessions through the keyboard.");
}

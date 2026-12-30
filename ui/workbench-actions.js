import { artifactsPanel, bindDividers, cardTools, fileElsewhere, missingFileText, shareRequestBody, sharedInSpace, chapters, clampPane, composerMeter, demoOptions, demoParticipants, modelPicker, stepsCapsule, stepsPanel, workbenchDocument } from "./workbench.js";
import { buildInsightsReport, handleInsightAction, insightPreferences, insightsPage, quotaStrip, quotasPopover } from "./insights.js";
import { renderOnboardingDesk } from "./onboard-variants.js";
import { contextPanel } from "./context-panel.js";
import { T } from "./chat-th.js";

export function connectWorkbench(s, api) {
  const { invoke, patch, paint, refresh, navigate, openTask, openSession, saveView, announce, locked, showError }=api;
  const $=id=>document.getElementById(id);
  const isChart=v=>["quotas","costs","tokens","bycard"].includes(v);
  const hasDoc=()=>s.view==="desk" && s.deskMode==="workbench";
  const open=id=>$(id).matches(":popover-open");
  const effectiveState=()=>hasDoc()&&isChart(s.chapter)?{...s,view:s.chapter}:s;
  let anchor=null, pendingModels=0, fileRequest=0, contextRequest=0;
  let appliedSource="", lastFilesKey="",lastFilesAt=0,lastLocalAt=0,localScanPending=null,lastLiveQuotaAt=0,liveQuotaPending=null,audioContext;
  const CRED_DIR_KEY="century-quota-cred-dirs-v1";
  function readCredDirs() {
    try { const arr=JSON.parse(localStorage.getItem(CRED_DIR_KEY)||"[]"); return Array.isArray(arr)?arr.filter(v=>typeof v==="string"&&v.trim()):[]; } catch { return []; }
  }
  function saveCredDir(dir) {
    if(!dir) return;
    const dirs=readCredDirs();
    if(!dirs.includes(dir)) { dirs.push(dir); try { localStorage.setItem(CRED_DIR_KEY,JSON.stringify(dirs)); } catch {} }
  }
  function loadLocalUsage(force=false) {
    if(!force && s.localInsights && Date.now()-lastLocalAt<30000) return Promise.resolve(s.localInsights);
    if(localScanPending) return localScanPending;
    localScanPending=invoke("insights.local",{}).then(data=>{
      s.localInsights=data; lastLocalAt=Date.now(); render(); if(s.view==="board") paint(); return data;
    }).catch(()=>null).finally(()=>{localScanPending=null;});
    return localScanPending;
  }
  function loadLiveQuotas(force=false, accountId="") {
    if(!force && !accountId && s.liveQuotas && Date.now()-lastLiveQuotaAt<45000) return Promise.resolve(s.liveQuotas);
    if(!accountId && liveQuotaPending) return liveQuotaPending;
    s.liveQuotasLoading = accountId || "all";
    render();
    const p = invoke("quotas.live", { credentialDirs: readCredDirs(), ...(accountId ? { accountId } : {}) })
      .then(res => {
        if (accountId && s.liveQuotas && Array.isArray(s.liveQuotas.accounts)) {
          const updated = (res.accounts || [])[0];
          if (updated) {
            s.liveQuotas = {
              ...s.liveQuotas,
              fetchedAt: res.fetchedAt || Date.now(),
              accounts: s.liveQuotas.accounts.map(a => a.id === updated.id ? updated : a),
            };
          }
        } else {
          s.liveQuotas = res;
          lastLiveQuotaAt = Date.now();
        }
        document.dispatchEvent(new CustomEvent("century-quotas", { detail: s.liveQuotas }));
        return s.liveQuotas;
      })
      .catch(() => null)
      .finally(() => {
        if (!accountId) liveQuotaPending = null;
        s.liveQuotasLoading = "";
        render();
      });
    if (!accountId) liveQuotaPending = p;
    return p;
  }
  function setTheme(mode) {
    const appearance=$("appearance");appearance.value=mode;appearance.dispatchEvent(new Event("change",{bubbles:true}));
  }
  function setCss() {
    const root=document.documentElement;
    for(const name of ["rail","context"]) {
      const value=s.paneSizes[name];
      if(Number.isFinite(value)) root.style.setProperty("--user-"+name,clampPane(name,value)+"px");
      else root.style.removeProperty("--user-"+name);
    }
    root.toggleAttribute("data-slow-motion",s.slowMotion);
    root.dataset.fieldFocus=s.fieldFocus;
    root.dataset.deskAccent=s.deskAccent;
    root.style.setProperty("--wb-reading",s.readingWidth+"px");
  }
  // The work panel lays its tabs out for its width (right-panel.js tabLayout): repaint after a resize.
  bindDividers((side,width)=>{s.paneSizes[side]=width;s.layoutPreset="custom";saveView();if(side==="context")paint();});
  setCss();
  $("artifact-reader").addEventListener("click",event=>{
    if(event.target!==event.currentTarget)return;
    const rect=event.currentTarget.getBoundingClientRect();
    if(event.clientX<rect.left||event.clientX>rect.right||event.clientY<rect.top||event.clientY>rect.bottom)event.currentTarget.close();
  });
  function position(host) {
    if(!host.matches(":popover-open"))return;
    if(host.id==="quota-popover" && s.contextFor) {
      // A redraw can replace the chip; without one the panel stays where it is.
      const chip=anchor?.isConnected?anchor:[...document.querySelectorAll('[data-act="context-panel"]')].find(v=>v.dataset.id===s.contextFor&&v.getClientRects().length);
      if(!chip)return;
      anchor=chip;
      const at=chip.getBoundingClientRect();
      host.style.left=Math.max(10,Math.min(innerWidth-host.offsetWidth-10,at.right+12))+"px";
      host.style.top=Math.max(10,Math.min(innerHeight-host.offsetHeight-10,at.bottom+60-host.offsetHeight))+"px";
      return;
    }
    const elem=anchor?.isConnected?anchor:host.id==="model-popover"?document.querySelector(".compose-model"):document.querySelector('#quota-strip button');
    const rect=elem?.getBoundingClientRect();
    const w=host.offsetWidth,h=host.offsetHeight;
    if(host.id==="model-popover" && s.picker?.example && hasDoc()) {
      const area=document.querySelector(".sheet-scroll")?.getBoundingClientRect();
      if(area) {
        host.style.left=Math.max(10,Math.min(innerWidth-w-10,area.right-w-28))+"px";
        host.style.top=Math.max(10,Math.min(innerHeight-h-12,area.bottom-h-8))+"px";
        return;
      }
    }
    const x=rect?Math.max(10,Math.min(innerWidth-w-10,rect.right-w)):Math.max(10,(innerWidth-w)/2);
    const by=rect?.bottom+7;
    const y=rect?(by+h<=innerHeight-10?by:Math.max(10,rect.top-h-7)):Math.max(10,(innerHeight-h)/2);
    host.style.left=x+"px";host.style.top=y+"px";
  }
  function present(id,trigger) {
    const host=$(id);
    anchor=trigger;
    if(!open(id))host.showPopover();
    position(host);
  }
  function dismiss() {
    for (const id of ["model-popover","quota-popover"]) if(open(id)) $(id).hidePopover();
    s.quotaOpen=false;s.contextFor=null;s.picker=null;
  }
  // A click on the chip of the open panel closes it: the browser does that first, on the press.
  let closedPanel={id:null,at:0};
  $("quota-popover").addEventListener("beforetoggle",event=>{if(event.newState==="closed")closedPanel={id:s.contextFor,at:Date.now()};});
  const quotaPanel=()=>s.contextFor?contextPanel(s,s.contextFor):quotasPopover(s);
  for(const id of ["model-popover","quota-popover"]) $(id).addEventListener("toggle",event=>{
    if(event.newState!=="closed"||open(id))return;
    if(id==="model-popover"){s.picker=null;pendingModels++;}
    else {s.quotaOpen=false;s.contextFor=null;patch($("quota-strip"),quotaStrip(s));}
  });
  window.addEventListener("resize",()=>{setCss();for(const id of ["model-popover","quota-popover"])position($(id));});
  function repaintPicker() {
    patch($("model-popover"),modelPicker(s));position($("model-popover"));
  }
  function render() {
    insightPreferences(s);
    api.refreshShortcuts();
    const reader=$("artifact-reader");
    if(reader.open){
      if(s.view!=="desk"||s.fileSelection?.taskId!==s.taskId)reader.close();
      else patch(reader,artifactsPanel(s,true));
    }
    patch($("quota-strip"),quotaStrip(s));
    if(open("quota-popover")) {const html=quotaPanel();if(html){patch($("quota-popover"),html);position($("quota-popover"));}else dismiss();}
    if(s.view==="desk"&&s.taskId) {
      if(s.inspectorTab==="steps") patch($("task-steps"),stepsPanel(s));
      if(s.inspectorTab==="evidence") patch($("artifact-files"),artifactsPanel(s));
      patch($("steps-capsule"),stepsCapsule(s));
      patch($("composer-meter"),composerMeter(s));
      if(hasDoc())patch($("wb-current"),workbenchDocument(s));
    }
    if(isChart(s.view))patch($("page"),insightsPage(s));
    else if(s.view==="desk"&&!s.taskId&&!s.isEmptyWelcome)patch($("page"),renderOnboardingDesk(s));
  }
  async function load(taskId,ws,valid) {
    const active=++contextRequest;
    if(appliedSource!==ws){s.insights=null;appliedSource=ws;render();}
    const jobs=[loadLocalUsage(false), loadLiveQuotas(false)];
    if(ws) jobs.push(invoke("insights.read",{workspaceId:ws,byCard:["bycard","board"].includes(s.view)}).then(data=>{
      if(active!==contextRequest||!valid()||s.workspaceId!==ws)return;
      s.insights=data;render();if(s.view==="board")paint();
    }));
    const fileKey=taskId+"|"+(s.data.messages||[]).filter(row=>row.taskId===taskId).map(row=>row.id).join(",");
    const scanFiles=s.toolsFor!==taskId||fileKey!==lastFilesKey||Date.now()-lastFilesAt>60000;
    if(taskId&&s.view==="desk") jobs.push(Promise.all([invoke("task.steps",{taskId}),scanFiles?invoke("task.files",{taskId}):Promise.resolve(s.cardTools.files),
      scanFiles?invoke("task.skills",{taskId}):Promise.resolve(s.cardTools.skills||[])]).then(([steps,files,skills])=>{
      if(active!==contextRequest||!valid()||s.taskId!==taskId)return;
      s.toolsFor=taskId;s.cardTools={steps,files,skills};if(scanFiles){lastFilesKey=fileKey;lastFilesAt=Date.now();}render();
      if(s.fileSelection?.taskId!==taskId && s.lastArtifact?.taskId===taskId && s.lastArtifact.workspaceId===ws && files.some(f=>f.path===s.lastArtifact.path&&f.exists)){
        return previewFile(s.lastArtifact.path);
      }
    }));
    await Promise.all(jobs);
  }
  // A refresh tick the change gate skipped (refresh-gate.js): only what load() reads on a clock
  // rather than on board changes: local usage (30 s), live quotas (45 s), the card's files (60 s).
  function idle(taskId,ws,valid) {
    if(taskId&&s.view==="desk"&&Date.now()-lastFilesAt>60000) return load(taskId,ws,valid);
    return Promise.all([loadLocalUsage(false), loadLiveQuotas(false)]);
  }
  async function updateCard(taskId) {
    const [steps,files,skills]=await Promise.all([invoke("task.steps",{taskId}),invoke("task.files",{taskId}),invoke("task.skills",{taskId})]);
    if(s.taskId===taskId){s.toolsFor=taskId;s.cardTools={steps,files,skills};render();}
  }
  function controlData(person,options) {
    return {sessionId:person.id,options,model:options?.selection?.model||"",effort:options?.selection?.effort||"",permission:options?.selection?.permission||""};
  }
  async function pickSession(id) {
    const p=s.picker;if(!p)return;
    const who=(p.example?demoParticipants:s.data.sessions.filter(v=>v.workspaceId===s.workspaceId)).find(v=>v.id===id);
    if(!who)return;
    const serial=++pendingModels;
    Object.assign(p,controlData(who,null),{loading:true,error:""});
    repaintPicker();
    try {
      const data=p.example?demoOptions(id):await invoke("model.options",{sessionId:id});
      if(s.picker!==p||serial!==pendingModels)return;
      Object.assign(p,controlData(who,data));
    } catch(err) {if(s.picker===p&&serial===pendingModels)p.error=String(err);}
    finally {if(s.picker===p&&serial===pendingModels){p.loading=false;repaintPicker();}}
  }
  function openPicker(trigger,example) {
    dismiss();
    const person=s.composeTargets.get(s.taskId)?.id||document.querySelector('.card-composer [name=recipientId]')?.value;
    const list=example?demoParticipants:s.data.sessions.filter(v=>v.workspaceId===s.workspaceId);
    const first=example?(list.find(v=>v.provider===(s.studyProvider||"Codex"))||list[0]):list.find(v=>v.id===person) || list.find(v=>v.mode==="managed") || list[0];
    s.picker={taskId:s.taskId,workspaceId:s.workspaceId,example,provider:"",query:"",style:s.sliderStyle};
    repaintPicker();present("model-popover",trigger);$("model-query")?.focus({preventScroll:true});
    if(first)pickSession(first.id);
  }
  function address(person,model) {
    if(!person||!s.taskId)return;
    s.composeTargets.set(s.taskId,{id:person.id,name:person.name,model});
    paint();
    const form=document.querySelector('.card-composer');
    if(form?.elements.recipientId){
      form.elements.recipientId.value=person.id;form.elements.recipientId.dispatchEvent(new Event("input",{bubbles:true}));
      if(form.elements.kind.value==="note"){form.elements.kind.value="question";form.elements.kind.dispatchEvent(new Event("input",{bubbles:true}));}
    }
    form?.elements.body?.focus({preventScroll:true});
  }
  function cue() {
    if(!s.soundCues)return;
    try{audioContext ||= new AudioContext();const osc=audioContext.createOscillator(),gain=audioContext.createGain(),t=audioContext.currentTime;
      osc.frequency.value=420;gain.gain.setValueAtTime(.018,t);gain.gain.exponentialRampToValueAtTime(.001,t+.055);
      osc.connect(gain).connect(audioContext.destination);osc.start(t);osc.stop(t+.06);
    }catch{}
  }
  async function previewFile(path) {
    const taskId=s.taskId,f=cardTools(s).files.find(v=>v.path===path);
    if(!taskId||!f)return;
    const cookie=++fileRequest;
    s.lastArtifact={workspaceId:s.workspaceId,taskId,path};saveView();
    const shared=f.exists?"":sharedInSpace(s,path);
    const owner=f.exists||shared?null:fileElsewhere(s,path);
    s.fileSelection={taskId,path,format:"preview",payload:null,error:f.exists?"":missingFileText(s,path,owner),ask:owner,shared};
    render();if(!f.exists)return;
    try{const contents=await invoke("file.preview",{taskId,path});if(s.taskId===taskId&&cookie===fileRequest)s.fileSelection.payload=contents;}
    catch(err){if(s.taskId===taskId&&cookie===fileRequest)s.fileSelection.error=String(err);}
    render();
  }
  async function action(button) {
    const {act,id}=button.dataset;
    if(act==="quota-menu"){
      if(open("quota-popover")){dismiss();render();return true;}
      dismiss();s.quotaOpen=true;render();patch($("quota-popover"),quotasPopover(s));present("quota-popover",button);
      $("quota-popover").querySelector("button")?.focus({preventScroll:true});return true;
    }
    if(act==="context-panel"){
      const again=closedPanel.id===id&&Date.now()-closedPanel.at<400;
      dismiss();
      if(again||!contextPanel(s,id)){closedPanel.id=null;render();return true;}
      s.contextFor=id;patch($("quota-popover"),quotaPanel());present("quota-popover",button);
      $("quota-popover").querySelector("button")?.focus({preventScroll:true});
      void loadLiveQuotas();return true;
    }
    if(act==="insight-use-session"){
      const who=s.data.sessions.find(v=>v.id===id&&v.workspaceId===s.workspaceId);
      if(!who)return true;
      dismiss();const card=s.data.tasks.find(t=>t.id===who.taskId&&t.workspaceId===s.workspaceId)||
        s.data.tasks.find(t=>t.workspaceId===s.workspaceId&&s.data.participants?.some(link=>link.taskId===t.id&&link.sessionId===id));
      if(card){openTask(card.id);address(who,"");}else openSession(id);return true;
    }
    if(act==="insight-refresh-local"){
      await locked("insight-refresh-local",button,async()=>{
        const [data, live]=await Promise.all([loadLocalUsage(true), s.view==="quotas"?loadLiveQuotas(true):Promise.resolve(null)]);
        if(data){
          const total=(data.usage||[]).length;
          const liveCount=(live?.accounts||[]).length;
          announce(T((liveCount?liveCount+" live accounts · ":"")+total+" local usage reports (30d).",(liveCount?liveCount+" บัญชี · ":"")+"รายงานการใช้งานในเครื่อง "+total+" รายการ (30 วัน)"));
        }
      });return true;
    }
    if(act==="insight-refresh-live-quotas"){
      await locked("insight-refresh-live-quotas",button,async()=>{
        const live=await loadLiveQuotas(true);
        if(live) announce(T((live.accounts||[]).length+" accounts checked.","ตรวจแล้ว "+(live.accounts||[]).length+" บัญชี"));
      });return true;
    }
    if(act==="insight-refresh-quota-account"){
      await locked("insight-refresh-acc-"+id,button,async()=>{
        await loadLiveQuotas(true, id);
      });return true;
    }
    if(act==="insight-export-csv"||act==="insight-export-md"){
      const ext=act==="insight-export-csv"?"csv":"md";
      await locked(act,button,async()=>{
        const content=buildInsightsReport(effectiveState(),ext);
        try { await navigator.clipboard?.writeText(content); } catch {}
        const dateTag=new Date().toISOString().slice(0,10);
        const fileName=`century-usage-${dateTag}.${ext}`;
        const res=await invoke("insights.exportFile",{content,ext,fileName});
        if(res?.saved) announce(T(`Saved ${ext.toUpperCase()} report to ${res.path} (and copied to clipboard).`,`บันทึกรายงาน ${ext.toUpperCase()} ไว้ที่ ${res.path} และคัดลอกไว้แล้ว`));
        else announce(T(`Copied ${ext.toUpperCase()} report to clipboard.`,`คัดลอกรายงาน ${ext.toUpperCase()} แล้ว`));
      });return true;
    }
    if(act==="insight-pick-cred-dir"){
      await locked("insight-pick-cred-dir",button,async()=>{
        const res=await invoke("quotas.pickDir",{});
        if(res?.path){
          saveCredDir(res.path);
          const live=await loadLiveQuotas(true);
          announce(T("Added credentials folder · "+(live?.accounts||[]).length+" accounts found.","เพิ่มโฟลเดอร์ OAuth แล้ว · พบ "+(live?.accounts||[]).length+" บัญชี"));
        }
      });return true;
    }
    if(act==="usage-import-session"||act==="usage-import-claude"){
      const owner=s.data.sessions.find(v=>v.id===id&&v.workspaceId===s.workspaceId&&["claude","grok"].includes(String(v.provider).toLowerCase()));
      if(!owner)return true;
      await locked("usage-import-"+id,button,async()=>{
        const report=await invoke("insights.importUsage",{workspaceId:owner.workspaceId,sessionId:id});
        if(!report.cancelled){await refresh();announce(T(report.added+" new records · "+report.updated+" updated · "+report.unchanged+" already present.",`เพิ่มใหม่ ${report.added} · อัปเดต ${report.updated} · มีอยู่แล้ว ${report.unchanged}`));}
      });return true;
    }
    if(act?.startsWith("insight-")||button.dataset.change?.startsWith("insight-")){
      const effective=effectiveState(),handled=handleInsightAction(effective,button);
      s.insightControls=effective.insightControls;if(handled){render();return true;}return false;
    }
    if(act==="model-picker"||act==="example-model"){openPicker(button,act==="example-model");return true;}
    if(act==="close-flyout"){dismiss();return true;}
    if(act==="composer-voice"){const input=$("message");if(input){input.focus();await invoke("desktop.voiceTyping",{});}return true;}
    const p=s.picker;
    if(p&&act?.startsWith("pick-")&&act!=="pick-file"){
      if(act==="pick-session") await pickSession(id);
      if(act==="pick-provider"){p.provider=id||"";p.query="";const first=(p.example?demoParticipants:s.data.sessions.filter(v=>v.workspaceId===s.workspaceId)).find(v=>!p.provider||v.provider===p.provider);if(first)await pickSession(first.id);}
      if(act==="pick-model"){p.model=id||"";p.effort="";}
      if(act==="pick-effort")p.effort=id||"";
      if(act==="pick-style"){p.style=id;s.sliderStyle=id;saveView();}
      repaintPicker();return true;
    }
    if(act==="apply-model"&&p){
      if(p.saving||p.loading||!p.sessionId||p.taskId!==s.taskId||p.workspaceId!==s.workspaceId)return true;
      p.saving=true;repaintPicker();
      try {
        if(p.example){s.demoChoice=[p.options.models.find(v=>v.id===p.model)?.label || T("Provider default", "ค่าเริ่มต้นของผู้ให้บริการ"),p.effort,p.permission].filter(Boolean).join(" · ");
          s.studyProvider=demoParticipants.find(v=>v.id===p.sessionId)?.provider;s.studyEffort=["low","medium","high"].includes(p.effort)?p.effort:"high";}
        else {
          if(p.options?.editable)await invoke("model.configure",{sessionId:p.sessionId,runId:p.options.runId,model:p.model,effort:p.effort,permission:p.permission});
          if(p!==s.picker||p.taskId!==s.taskId)return true;
          address(s.data.sessions.find(v=>v.id===p.sessionId),p.options?.models.find(v=>v.id===p.model)?.label||"");
        }
        if(s.picker===p){dismiss();render();cue();announce(p.example?T("Example updated.", "อัปเดตตัวอย่างแล้ว"):T("Next message addressed to the selected session.", "ข้อความถัดไปจะส่งถึงเซสชันที่เลือก"));}
      }finally{if(s.picker===p){p.saving=false;repaintPicker();}}
      return true;
    }
    if(act==="desk-mode"||act==="chapter"){s.deskMode="conversation";
      saveView();paint();const area=document.querySelector(".sheet-scroll");if(area)area.scrollTop=0;cue();return true;}
    if(act==="open-steps"||act==="desk-files"){s.inspectorTab=act==="open-steps"?"steps":"evidence";s.inspectorOpen=true;paint();
      document.querySelector(act==="open-steps"?"#task-steps input":".artifact-section [data-act=pick-file]")?.focus({preventScroll:true});return true;}
    if(act==="step-toggle"){const taskId=s.taskId,row=cardTools(s).steps.find(v=>v.id===id);
      if(row)await locked("step-"+id,button,async()=>{await invoke("step.toggle",{taskId,id,done:!row.done});await updateCard(taskId);cue();});return true;}
    if(act==="pick-file"){const taskId=s.taskId;await locked("pick-file-"+taskId,button,async()=>{
      const f=await invoke("file.pick",{taskId});if(f&&s.taskId===taskId){await updateCard(taskId);await previewFile(f.path);}});return true;}
    if(act==="preview-file"){await previewFile(id);return true;}
    if(act==="expand-file"&&s.fileSelection?.taskId===s.taskId){
      const reader=$("artifact-reader");patch(reader,artifactsPanel(s,true));reader.showModal();reader.querySelector(".artifact-body")?.focus();return true;
    }
    if(act==="collapse-file"){$("artifact-reader").close();return true;}
    if(act==="ask-share-file"){
      const sel=s.fileSelection,owner=sel?.ask;
      if(!sel||!owner||sel.taskId!==s.taskId)return true;
      await locked("ask-share-file",button,async()=>{
        await invoke("message.post",{taskId:sel.taskId,kind:"question",recipientId:owner.agentId,body:shareRequestBody(owner,sel.path)});
        sel.error=L("Asked")+" "+owner.agentName+" "+L("to share it. Its reply shows in this channel.");sel.ask=null;
        announce(sel.error);await refresh?.();render();
      });
      return true;
    }
    if(act==="close-file"){fileRequest++;s.fileSelection=null;s.lastArtifact=null;saveView();render();return true;}
    if(act==="file-format"){if(s.fileSelection)s.fileSelection.format=id==="source"?"source":"preview";render();return true;}
    if(act==="reveal-file"){await invoke("file.reveal",{taskId:s.taskId,path:id});return true;}
    if(act==="insert-file"){const el=$("message");if(el&&cardTools(s).files.some(f=>f.path===id)){
        if($("artifact-reader").open)$("artifact-reader").close();
        const sep=el.selectionStart&&!/\s/.test(el.value[el.selectionStart-1])?" ":"";
        el.setRangeText(sep+String.fromCharCode(96)+id+String.fromCharCode(96)+" ",el.selectionStart,el.selectionEnd,"end");
        el.dispatchEvent(new Event("input",{bubbles:true}));el.focus();}return true;}
    if(act==="desk-preset"){const presets={wide:[190,205],balanced:[242,302],evidence:[205,385]};if(!presets[id])return true;
      const [rail,context]=presets[id];s.paneSizes={rail,context};s.layoutPreset=id;s.inspectorOpen=true;setCss();saveView();paint();return true;}
    if(act==="desk-theme"){setTheme(id);render();return true;}
    if(act==="desk-accent" || act==="focus-style") {
      if(act==="desk-accent" && ["ember","blue","graphite"].includes(id))s.deskAccent=id;
      if(act==="focus-style" && ["soft","outline","hairline","blue"].includes(id))s.fieldFocus=id;
      setCss();saveView();render();return true;
    }
    if(act==="study-provider"||act==="study-effort"){if(act==="study-provider")s.studyProvider=id;else s.studyEffort=id;s.demoChoice="";render();cue();return true;}
    if(act==="slow-motion"||act==="sound-cues"){if(act==="slow-motion")s.slowMotion=!s.slowMotion;else s.soundCues=!s.soundCues;setCss();saveView();render();cue();return true;}
    return false;
  }
  function onChange(el) {
    const opt=s.picker;
    if(el.dataset.change==="reading-width"){onInput(el);saveView();return true;}
    if(el.dataset.change==="study-effort"){s.studyEffort=["low","medium","high"][Number(el.value)]||"medium";s.demoChoice="";render();return true;}
    if(el.dataset.change==="pick-permission"&&opt){opt.permission=el.value;return true;}
    if(el.dataset.change==="effort-slider"&&opt){const levels=opt.options?.models.find(v=>v.id===opt.model)?.efforts||[];opt.effort=levels[Number(el.value)]||"";repaintPicker();return true;}
    if(el.dataset.change==="artifact-kind"){s.artifactFilter=el.value;render();return true;}
    if(el.dataset.change?.startsWith("insight-")){action(el).catch(showError);return true;}
    return false;
  }
  function onInput(el) {
    if(el.dataset.change==="reading-width"){
      s.readingWidth=Math.max(360,Math.min(960,Number(el.value)||780));setCss();
      const number=el.parentElement.querySelector("output");if(number)number.value=s.readingWidth+" px";
      return true;
    }
    if(el.id==="model-query"&&s.picker){s.picker.query=el.value;repaintPicker();return true;}
    if(el.dataset.change==="insight-live-search"){action(el).catch(showError);return true;}
    if(el.dataset.change==="effort-slider"&&s.picker){const levels=s.picker.options?.models.find(v=>v.id===s.picker.model)?.efforts||[];s.picker.effort=levels[Number(el.value)]||"";
      const knob=el.closest(".effort-orbit");knob.style.setProperty("--effort",((Number(el.value)+.5)/Math.max(1,levels.length)*100)+"%");
      el.setAttribute("aria-valuetext",s.picker.effort);const output=$("model-popover").querySelector(".effort-head span");if(output)output.textContent=s.picker.effort;return true;}
    return false;
  }
  const verbs=new Set(["quota-menu","context-panel","model-picker","example-model","close-flyout","apply-model","desk-mode","chapter","open-steps","desk-files","step-toggle","pick-file","preview-file","close-file","ask-share-file","file-format","reveal-file","insert-file","desk-preset","desk-theme","slow-motion","sound-cues","study-provider","study-effort"]);
  const handles=name=>verbs.has(name)||name==="expand-file"||name==="collapse-file"||name==="focus-style"||name==="desk-accent"||name==="composer-voice"||name==="usage-import-session"||name==="usage-import-claude"||name?.startsWith("insight-")||name?.startsWith("pick-");
  return {load,idle,render,handles,action,onChange,onInput,dismiss,updateCard,previewFile};
}

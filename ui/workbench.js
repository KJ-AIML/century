import { L, T } from "./chat-th.js";
import { avatar, btn, esc, icon, modes } from "./visuals.js";
import * as sk from "./skeleton.js";
import { inlineMarkdown } from "./reader.js";
import { threadAttachments, attachmentRowsHtml } from "./chat-images.js";
import { channelSpace, filesUsage } from "./channel-files.js";
import { insightsPage } from "./insights.js";
import { agentFace } from "./faces.js";

export const chapters = [
  ["compose","Composer"], ["steps","Task steps"], ["limits","Quota bar"], ["layout","Input focus"],
  ["quotas","Reset timeline"], ["costs","Costs"], ["tokens","Tokens"]
];
const chapterTitles = {
  compose:"Choose who takes the next turn", steps:"Follow the work on this card",
  limits:"Inspect an account limit", layout:"Compare input focus"
};
const chapterNotes = {
  compose:"Choose a participant, then inspect the models and reasoning levels its provider offers.",
  steps:"Open a milestone to inspect its substeps. The list follows this card across sessions.",
  limits:"Open the quota bar to see the latest provider reading and its reset time.",
  layout:"Choose a focus treatment, then try it in search, the model picker or a text field."
};
const fileLabels = {text:"Text", markdown:"Markdown", html:"HTML", image:"Image", file:"File"};
const modeStyles = ["Orbit","Pulse","Flare","Drift"];
export const demoParticipants = [
  {id:"example-codex",name:"Codex",provider:"Codex",mode:"example"},
  {id:"example-claude",name:"Claude",provider:"Claude",mode:"example"},
  {id:"example-grok",name:"Grok",provider:"Grok",mode:"example"},
  {id:"example-gemini",name:"Gemini",provider:"Gemini",mode:"example"}
];
export function demoOptions(id) {
  const who=demoParticipants.find(p=>p.id===id);
  const model=who?.provider||"Model";
  return {editable:true,selection:{model:"example-standard",effort:"medium",permission:"ask"},
    models:[{id:"example-standard",label:model+" · Standard",efforts:["low","medium","high"]},{id:"example-deep",label:model+" · Extended",efforts:["medium","high","max"]}],
    permissions:[{id:"ask",label:T("Ask first","ถามก่อน")},{id:"read",label:T("Read only","อ่านอย่างเดียว")}]};
}
const groupButton = (name,act,id,selected) => btn(name,act,{id,cls:"wb-choice",attrs:'aria-pressed="'+Boolean(selected)+'"'});

// The open conversation is a Space #channel (views.js spaceChannelBinding): say "channel", not "card".
const inChannel = (s) => (s.data?.localSpaces?.channels || []).some(row => row.localTaskId === s.taskId && row.kind === "chat");
export function cardTools(s) {
  return s.toolsFor === s.taskId ? s.cardTools || {steps:[],files:[]} : {steps:[],files:[]};
}
export function currentPlans(s) {
  return (s.insights?.plans || []).filter(plan=>plan.taskId===s.taskId);
}
export function stepsCapsule(s) {
  const rows = cardTools(s).steps;
  const plans = currentPlans(s);
  const providerSteps = plans.flatMap(plan=>plan.steps);
  const total = rows.length + providerSteps.length;
  const done = rows.filter(step=>step.done).length + providerSteps.filter(step=>step.status==="completed").length;
  const active = providerSteps.find(step=>step.status==="inProgress")?.title || rows.find(step=>!step.done)?.title;
  return '<button class="steps-capsule" type="button" data-act="open-steps">'+icon("list",14)+
    '<span>'+esc(active || L(total ? "Steps complete" : inChannel(s) ? "Steps" : "Task steps"))+'</span><strong>'+done+' / '+total+'</strong></button>';
}
function stepCheck(row) {
  return '<button type="button" class="step-check" role="checkbox" aria-checked="'+Boolean(row.done)+
    '" data-act="step-toggle" data-id="'+esc(row.id)+'" aria-label="'+esc(row.title)+'">'+(row.done?icon("check",13):"")+'</button>';
}
function stepForm(taskId,parent) {
  const key=esc("step-"+taskId+"-"+(parent||"root"));
  return '<form data-form="step" class="step-form" data-task="'+esc(taskId)+'" data-parent="'+esc(parent||"")+'">'+
    icon("plus",14)+'<input data-draft="'+key+'" name="title" maxlength="240" required aria-label="'+(parent?T("New substep", "ขั้นตอนย่อยใหม่"):T("New step", "ขั้นตอนใหม่"))+
    '" placeholder="'+(parent?T("Add a substep…", "เพิ่มขั้นตอนย่อย…"):T("Add a step…", "เพิ่มขั้นตอน…"))+'"><button type="submit">' + T("Add", "เพิ่ม") + '</button></form>';
}
export function stepsPanel(s) {
  const rows=cardTools(s).steps;
  const children=new Map();
  for (const row of rows) if(row.parentId) {
    if(!children.has(row.parentId)) children.set(row.parentId,[]);
    children.get(row.parentId).push(row);
  }
  const parentRows=rows.filter(row=>!row.parentId).map(row=>{
    const sub=children.get(row.id)||[];
    return '<div class="step-item">'+stepCheck(row)+'<details data-expand="step-'+esc(row.id)+'"><summary data-focus="expand-'+esc(row.id)+'">'+
      '<strong>'+esc(row.title)+'</strong><small>'+(sub.length?sub.filter(v=>v.done).length+" / "+sub.length:T("Substeps", "ขั้นตอนย่อย"))+'</small>'+icon("right",12)+'</summary>'+
      '<div class="substeps">'+sub.map(v=>'<div class="step-item">'+stepCheck(v)+'<span>'+esc(v.title)+'</span></div>').join("")+
      stepForm(s.taskId,row.id)+'</div></details></div>';
  }).join("");
  const plans=currentPlans(s).map(plan=>{
    const name=s.data.sessions.find(session=>session.id===plan.sessionId)?.name || T("Provider", "ผู้ให้บริการ");
    return '<section class="provider-plan"><h4>'+esc(name)+' · '+T("Reported plan","แผนที่รายงาน")+'</h4>'+plan.steps.map(step=>
      '<div class="plan-step" data-state="'+esc(step.status)+'">'+icon(step.status==="completed"?"check":step.status==="inProgress"?"waves":"clock",13)+esc(step.title)+'</div>').join("")+'</section>';
  }).join("");
  return '<div class="steps-list">'+(parentRows||(!plans?'<p class="wb-empty">' + T("Add the first step to this card.", "เพิ่มขั้นตอนแรกของการ์ดนี้") + '</p>':""))+'</div>'+
    stepForm(s.taskId,"")+plans;
}
export function modelLabel(s,taskId) {
  const target=s.composeTargets?.get(taskId);
  return target?.model || target?.name || L("Session & model");
}
export function composerMeter(s) {
  const target=s.composeTargets?.get(s.taskId);
  const readings=s.insights?.usage||[];
  const last=target&&readings.filter(row=>row.sessionId===target.id&&Number.isFinite(row.contextUsed)&&row.contextWindow>0)
    .reduce((a,b)=>!a||b.at>a.at?b:a,null);
  if(last) return btn(T("Context ","บริบท ")+Math.round(100*last.contextUsed/last.contextWindow)+"%","nav",{cls:"composer-meter",glyph:"clock",attrs:'data-view="tokens"',title:T(last.contextUsed+" of "+last.contextWindow+" tokens from the provider","ใช้ไป "+last.contextUsed+" จาก "+last.contextWindow+" โทเค็น (ข้อมูลจากผู้ให้บริการ)")});
  const measured=readings.filter(row=>Number.isFinite(row.input)&&Number.isFinite(row.output));
  const text=measured.length?Intl.NumberFormat(undefined,{notation:"compact",maximumFractionDigits:1}).format(measured.reduce((sum,row)=>sum+row.input+row.output,0))+T(" project tokens"," โทเค็นในโปรเจกต์"):L("Usage details");
  return btn(text,"nav",{cls:"composer-meter",glyph:"waves",attrs:'data-view="tokens"',title:T("View project tokens and cache information", "ดูโทเค็นและแคชของโปรเจกต์")});
}
export function modelPicker(s) {
  const p=s.picker;
  if(!p) return "";
  const people=p.example?demoParticipants:s.data.sessions.filter(person=>person.workspaceId===s.workspaceId);
  const active=people.find(person=>person.id===p.sessionId);
  const options=p.options;
  const choices=options?.models||[];
  const model=choices.find(v=>v.id===p.model);
  const efforts=model?.efforts || [];
  const index=efforts.indexOf(p.effort);
  const matches=v=>String(v||"").toLocaleLowerCase().includes((p.query||"").toLocaleLowerCase());
  const peopleRows=people.filter(person=>(!p.provider||person.provider===p.provider)&&(matches(person.name)||matches(person.provider)||person.id===p.sessionId)).map(person=>
    '<button class="picker-row" type="button" data-act="pick-session" data-id="'+esc(person.id)+'" aria-pressed="'+(person.id===p.sessionId)+'">'+agentFace(person, "tiny")+
    '<strong>'+esc(person.name)+'</strong><small>'+esc(person.mode==="example"?T("example","ตัวอย่าง"):T(person.mode,modes[person.mode]||person.mode))+'</small>'+(person.id===p.sessionId?icon("check",13):"")+'</button>').join("");
  const models=options?.editable ? '<div class="picker-models"><h4>'+T("Model","โมเดล")+'</h4>'+
    groupButton(T("Provider default", "ค่าเริ่มต้นของผู้ให้บริการ"),"pick-model","",!p.model)+choices.filter(v=>matches(v.label)||matches(v.id)||matches(active?.name)||matches(active?.provider)).map(v=>
      groupButton(v.label||v.id,"pick-model",v.id,p.model===v.id)).join("")+'</div>' : "";
  const details=options?.editable ? '<div class="picker-settings">'+
    (efforts.length?'<div class="effort-head"><strong>'+T("Reasoning","ระดับการคิด")+'</strong><span>'+esc(p.effort||T("Provider default", "ค่าเริ่มต้นของผู้ให้บริการ"))+'</span></div>'+
    '<div class="effort-orbit" data-style="'+esc(p.style||"Orbit")+'" style="--effort:'+((Math.max(index,0)+.5)/efforts.length*100)+'%"><i></i>'+
    '<input type="range" data-change="effort-slider" aria-label="'+T("Reasoning effort","ระดับการคิด")+'" min="0" max="'+(efforts.length-1)+'" value="'+Math.max(0,index)+'" aria-valuetext="'+esc(p.effort||T("Provider default", "ค่าเริ่มต้นของผู้ให้บริการ"))+'"></div>'+
    '<div class="effort-levels">'+groupButton(T("Default", "ค่าเริ่มต้น"),"pick-effort","",!p.effort)+efforts.map(name=>groupButton(name,"pick-effort",name,name===p.effort)).join("")+'</div>':"")+
    (efforts.length?'<div class="orbit-styles" aria-label="' + T("Slider appearance", "รูปแบบแถบเลื่อน") + '">'+modeStyles.map(v=>groupButton(v,"pick-style",v,v===(p.style||"Orbit"))).join("")+'</div>':"")+
    ((options.permissions||[]).length?'<label class="picker-permission">'+icon("check",13)+T("Approval policy","การขออนุญาต")+'<select data-change="pick-permission">'+
      options.permissions.map(v=>'<option value="'+esc(v.id)+'" '+(v.id===p.permission?"selected":"")+'>'+esc(v.label)+'</option>').join("")+'</select></label>':"")+'</div>':
    active?'<p class="picker-description">'+esc(p.error||options?.reason||T("Reading the session’s capabilities…", "กำลังอ่านว่าเซสชันนี้ทำอะไรได้…"))+'</p>':"";
  const providers=[...new Set(people.map(person=>person.provider))];
  return '<div class="picker-head"><strong>'+(p.example?T("Model picker · Interactive example", "ตัวเลือกโมเดล · ตัวอย่างให้ลอง"):T("Session &amp; model","เซสชันและโมเดล"))+'</strong>'+btn("","close-flyout",{glyph:"x",cls:"icon-button",title:T("Close model picker", "ปิดตัวเลือกโมเดล")})+'</div>'+
    '<label class="picker-search">'+icon("search",15)+'<input id="model-query" aria-label="' + T("Search sessions and models", "ค้นหาเซสชันและโมเดล") + '" value="'+esc(p.query||"")+'" placeholder="' + T("Search sessions and models", "ค้นหาเซสชันและโมเดล") + '"></label>'+
    '<div class="picker-filters">'+groupButton(T("All", "ทั้งหมด"),"pick-provider","",!p.provider)+providers.map(v=>groupButton(v,"pick-provider",v,v===p.provider)).join("")+'</div>'+
    '<div class="picker-scroll" data-scroll="model-picker" data-follow="off"><div class="picker-sessions">'+peopleRows+(peopleRows?"":'<p class="wb-empty">' + T("No matching sessions.", "ไม่มีเซสชันที่ตรงกัน") + '</p>')+'</div>'+models+details+'</div>'+
    '<footer class="picker-footer">'+(p.example?'<small>' + T("Sample settings", "การตั้งค่าตัวอย่าง") + '</small>':btn(T("New session", "เซสชันใหม่"),"new-session",{cls:"text-button",glyph:"plus"}))+
    '<button type="button" class="button primary" data-act="apply-model" '+(!active||p.loading||p.saving||p.error?'disabled':'')+'>'+esc(p.saving?T("Saving…", "กำลังบันทึก…"):p.example?T("Apply to example", "ใช้กับตัวอย่าง"):T("Use for next message", "ใช้กับข้อความถัดไป"))+'</button></footer>';
}
function htmlTextPreview(source) {
  const template=document.createElement("template");
  template.innerHTML=source;
  const tags=new Set("h1 h2 h3 h4 p ul ol li pre code table thead tbody tr th td strong em blockquote br hr div section article main small span".split(" "));
  const skip=new Set(["script","style","title","head","iframe","template","noscript","svg","link","object","img","input"]);
  let count=0;
  function walk(node,depth) {
    if (++count>4500 || depth>36) return "";
    if(node.nodeType===3) return esc(node.textContent);
    if(node.nodeType!==1 || skip.has(node.localName)) return "";
    const inner=[...node.childNodes].map(child=>walk(child,depth+1)).join("");
    return tags.has(node.localName)?'<'+node.localName+'>'+inner+'</'+node.localName+'>':inner;
  }
  return [...template.content.childNodes].map(v=>walk(v,0)).join("");
}
// Blind user 3 #3: a file named in a Space channel that is not in this device's folder. The
// agent on another device that wrote the post (or was asked in it) has it: say which device,
// and offer to ask that agent to copy it into share-resources/ (which every device syncs).
export function fileElsewhere(s,path) {
  if(!path||s.threadFor!==s.taskId)return null;
  const sessions=s.data?.sessions||[];
  const remote=id=>{const who=id&&sessions.find(v=>v.id===id);return who?.roomPeer?.device?who:null;};
  const posts=(s.thread||[]).filter(p=>String(p.body||"").includes(path)).reverse();
  for(const post of posts){
    const who=remote(post.sessionId)||remote(post.recipientId);
    if(who)return {agentId:who.id,agentName:who.name,device:who.roomPeer.device};
  }
  return null;
}
/** A path the Space shares (#share-resources, docs/, rules/), when the Space has that file. */
export function sharedInSpace(s,path) {
  const rel=String(path||"").replace(/^\.\//,"");
  if(!/^(share-resources|docs|rules)\//.test(rel))return "";
  return (s.spaceDetail?.files||[]).some(f=>f.relPath===rel)?rel:"";
}
export function missingFileText(s,path,owner) {
  if(inChannel(s)&&sharedInSpace(s,path))return L("This file is shared in the Space. Open it in #share-resources.");
  if(owner)return L("This file is on")+" "+owner.device+". "+L("Ask")+" "+owner.agentName+" ("+owner.device+") "+L("to share it to share-resources/ so this device can open it.");
  if(inChannel(s))return L("This file is not in this device's folder. If another device made it, ask its agent to share it to share-resources/.");
  return T("This file is a reference in the conversation. Attach its checkout to read it.", "ไฟล์นี้เป็นเพียงการอ้างอิงในบทสนทนา แนบโฟลเดอร์ที่มีไฟล์นี้เพื่อเปิดอ่าน");
}
export function shareRequestBody(owner,path) {
  return T("@"+owner.agentName+" please copy "+path+" into share-resources/ so every device in the Space can open it, then reply with its new path.","@"+owner.agentName+" ช่วยคัดลอก "+path+" ไปไว้ใน share-resources/ ให้ทุกเครื่องใน Space เปิดได้ แล้วตอบกลับด้วยที่อยู่ใหม่ของไฟล์");
}
export function artifactsPanel(s,expanded=false) {
  const files=cardTools(s).files, filter=s.artifactFilter||"all";
  const list=filter==="attachments"?[]:files.filter(file=>filter==="all"||file.kind===filter);
  // Chat attachments (images and files posted in this conversation), newest first.
  const posted=s.threadFor===s.taskId?threadAttachments(s.thread):[];
  const shown=filter==="all"||filter==="attachments"?posted:[];
  const file=s.fileSelection?.taskId===s.taskId?s.fileSelection:null;
  let preview="";
  if(file) {
    const d=file.payload;
    // K-11: an error keeps its text; a preview still loading is two paragraphs of blocks.
    let content=(file.error?'<p class="wb-empty">'+esc(file.error)+'</p>':sk.region(L("Loading preview…"),'<div class="sk-doc wb-skeleton">'+sk.paragraph(3)+sk.paragraph(3)+'</div>'))+
      (file.shared?'<p class="wb-ask-share">'+btn(L("Open in #share-resources"),"open-shared-file",{id:file.shared,cls:"text-button",glyph:"open"})+'</p>':
      file.ask?'<p class="wb-ask-share">'+btn(L("Ask")+" "+file.ask.agentName+" "+L("to share it"),"ask-share-file",{id:file.path,cls:"text-button",glyph:"send",title:L("Posts a request to the agent in this channel")})+'</p>':"");
    if(d) {
      if(d.kind==="image" && /^data:image\/(png|jpeg|gif|webp);base64,/i.test(d.dataUrl||"")) content='<img class="artifact-image" src="'+esc(d.dataUrl)+'" alt="'+esc(file.path)+'">';
      else if(d.text!=null) {
        if(file.format==="source"||!["html","markdown"].includes(d.kind)) content='<pre>'+esc(d.text)+'</pre>';
        else content='<div class="artifact-document reader-markdown">'+(d.kind==="markdown"?inlineMarkdown(d.text):htmlTextPreview(d.text))+'</div>';
      } else content='<p class="wb-empty">' + T("Preview unavailable for this file type.", "ไฟล์ประเภทนี้ไม่มีตัวอย่าง") + '</p>';
    }
    preview='<article class="artifact-preview"><header><strong>'+esc(file.path)+'</strong><div>'+
      (expanded?'':btn(T("Expand", "ขยาย"),"expand-file",{cls:"text-button",glyph:"open",title:T("Read this file in a larger window", "อ่านไฟล์นี้ในหน้าต่างใหญ่")}))+
      btn("",expanded?"collapse-file":"close-file",{cls:"icon-button",glyph:"x",title:expanded?T("Close file reader", "ปิดหน้าต่างอ่านไฟล์"):T("Close preview", "ปิดตัวอย่าง")})+'</div></header>'+
      (d?.text!=null&&["html","markdown"].includes(d.kind)?'<div class="file-formats">'+groupButton(L("Preview"),"file-format","preview",file.format!=="source")+groupButton(L("Source"),"file-format","source",file.format==="source")+'</div>':"")+
      '<div class="artifact-body" tabindex="0" aria-label="' + T("File content", "เนื้อหาไฟล์") + '" data-scroll="'+(expanded?"large-file-":"file-")+esc(file.path)+'" data-follow="off">'+content+'</div>'+
      (d?.truncated?'<small>' + T("Showing the start of this file.", "แสดงเฉพาะส่วนต้นของไฟล์") + '</small>':"")+
      '<footer>'+btn(T("Add to message", "เพิ่มในข้อความ"),"insert-file",{id:file.path,cls:"text-button",glyph:"plus"})+
      (d?btn(typeof navigator !== "undefined" && /Mac/i.test(navigator.platform || navigator.userAgent || "") ? T("Reveal in Finder", "แสดงใน Finder") : T("Show in Explorer", "แสดงใน Explorer"),"reveal-file",{id:file.path,cls:"text-button",glyph:"folder"}):"")+'</footer></article>';
  }
  if(expanded)return preview;
  return '<section class="artifact-section"><header><h3>'+L(inChannel(s) ? "Files in this channel" : "Files on this card")+' <small>'+(channelSpace(s)?.usage.count ?? files.length+posted.length)+'</small></h3>'+
    btn("","pick-file",{cls:"icon-button",glyph:"plus",title:L("Attach a file from the checkout")})+'</header>'+filesUsage(s)+
    '<label class="artifact-filter"><span>'+L("Show")+'</span><select aria-label="'+L("Filter files")+'" data-change="artifact-kind"><option value="all">'+L("All files")+'</option>'+(posted.length?'<option value="attachments" '+(filter==="attachments"?"selected":"")+'>'+L("Attachments")+'</option>':"")+
    Object.entries(fileLabels).filter(([v])=>files.some(f=>f.kind===v)).map(([v,label])=>'<option value="'+v+'" '+(filter===v?"selected":"")+'>'+L(label)+'</option>').join("")+'</select></label>'+
    preview+list.map(f=>'<button type="button" class="artifact-row" data-act="preview-file" data-id="'+esc(f.path)+'" aria-pressed="'+(file?.path===f.path)+'" title="'+esc(f.path)+'">'+
    '<small>'+esc((f.path.split(".").at(-1)||f.kind).slice(0,6).toUpperCase())+'</small><span>'+esc(f.path)+'</span>'+(!f.exists?'<em>'+L("Reference")+'</em>':icon("right",12))+'</button>').join("")+
    (shown.length?'<div class="ci-side" role="group" aria-label="'+L("Attachments in this conversation")+'">'+(list.length?'<h4 class="ci-side-head">'+L("Attachments")+' <small>'+shown.length+'</small></h4>':"")+attachmentRowsHtml(shown,s.taskId,Boolean(s.rightPanel))+'</div>':"")+
    (list.length||shown.length?"":'<p class="wb-empty">'+L("No files in this selection.")+'</p>')+'</section>';
}
export function workbenchDocument(s) {
  const id=s.chapter||"compose", task=s.data.tasks.find(t=>t.id===s.taskId);
  const chart=["quotas","costs","tokens"].includes(id);
  const appearance=document.documentElement.dataset.theme;
  const display='<div class="wb-display-controls" aria-label="Workbench appearance">'+
    groupButton("Light","desk-theme","light",appearance==="light")+groupButton("Dark","desk-theme","dark",appearance!=="light")+
    groupButton("Slow 0.35×","slow-motion","slow",s.slowMotion)+groupButton("Sound","sound-cues","sound",s.soundCues)+
    '<div class="wb-swatches" role="group" aria-label="Accent color">'+["ember","blue","graphite"].map(color=>'<button type="button" class="wb-swatch" data-act="desk-accent" data-id="'+color+'" aria-label="'+color+' accent" title="'+color+'" aria-pressed="'+(s.deskAccent===color)+'"></button>').join("")+'</div></div>';
  const controls='<div class="wb-controls"><nav class="wb-chapters" aria-label="Workbench sections">'+chapters.map(([key,label])=>groupButton(label,"chapter",key,id===key)).join("")+'</nav>'+
    '<details class="wb-display-options" data-expand="workbench-display"><summary data-focus="workbench-display">'+icon("appearance",15)+' Display</summary>'+display+'</details></div>';
  let content="";
  if(chart) content='<div class="wb-analytics">'+insightsPage({...s,view:id})+'</div>';
  else {
    if(id==="compose") {
      const provider=s.studyProvider||"Codex", levels=["low","medium","high"], effort=s.studyEffort||"medium";
      content='<div class="composer-study"><div class="study-line">'+icon("terminal",15)+'<span>Interactive example</span></div>'+
        '<div class="study-message">Compare the proposed changes and post your findings on this card.</div>'+
        '<section class="study-picker"><header><span>Next turn</span>'+btn("Open picker","example-model",{glyph:"search",cls:"text-button",tail:"right"})+'</header>'+
        '<div class="study-providers">'+demoParticipants.map(v=>groupButton(v.provider,"study-provider",v.provider,provider===v.provider)).join("")+'</div>'+
        '<div class="study-model">'+avatar(provider,"tiny")+'<strong>'+esc(provider)+' · Standard</strong><span>Example model</span></div>'+
        '<div class="effort-head"><strong>Reasoning effort</strong><span>'+esc(effort)+'</span></div><div class="effort-orbit" data-style="'+esc(s.sliderStyle||"Orbit")+'" style="--effort:'+((levels.indexOf(effort)+.5)/3*100)+'%"><i></i>'+
        '<input aria-label="Example reasoning effort" type="range" min="0" max="2" value="'+levels.indexOf(effort)+'" data-change="study-effort" aria-valuetext="'+effort+'"></div>'+
        '<div class="effort-levels">'+levels.map(name=>groupButton(name,"study-effort",name,effort===name)).join("")+'</div></section>'+
        '<div class="study-foot"><strong>'+esc(s.demoChoice||provider+" · "+effort)+'</strong><span>Example settings</span></div></div>'+
        '<div class="wb-live-switch">'+btn("Choose a session on this card","model-picker",{glyph:"chat",cls:"text-button",tail:"right"})+'</div>';
    }
    if(id==="steps") content='<div class="wb-live-steps">'+stepsPanel(s)+'</div>';
    if(id==="limits") content='<div class="quota-study">'+icon("clock",24)+'<div><strong>Account limits</strong><p>See usage windows and reset times reported by connected providers.</p></div>'+
      btn("Inspect limits","quota-menu",{cls:"button primary",tail:"right"})+'</div>';
    if(id==="layout") content='<div class="layout-presets focus-options" aria-label="Focus treatment">'+[["soft","Soft shadow"],["outline","Double ring"],["hairline","Fine border"],["blue","Blue ring"]].map(([key,label])=>groupButton(label,"focus-style",key,s.fieldFocus===key)).join("")+
      '</div><div class="focus-examples"><section><h3>Project search</h3>'+btn("Find a project, task or session","search",{cls:"focus-launch",glyph:"search",tail:"right"})+
      '</section><section><h3>Model search</h3>'+btn("Search available sessions and models","example-model",{cls:"focus-launch",glyph:"terminal",tail:"right"})+
      '</section><section><label for="focus-note">Text field</label><input id="focus-note" type="text" maxlength="240" placeholder="Try typing a session name" data-draft="workbench-focus-sample"></section></div>'+
      '<details class="wb-pane-options" open><summary>Reading width &amp; panels</summary><label class="reading-width">Reading width <input type="range" data-change="reading-width" aria-label="Reading width" min="360" max="960" step="10" value="'+s.readingWidth+'"><output>'+s.readingWidth+' px</output></label><div class="layout-presets">'+[["wide","Wide reading"],["balanced","Balanced"],["evidence","Artifact focus"]].map(([key,label])=>groupButton(label,"desk-preset",key,s.layoutPreset===key)).join("")+
      '</div><div class="layout-sample" data-preset="'+esc(s.layoutPreset||"balanced")+'"><i></i><i></i><i></i></div>'+
      '</details>';
    content='<section class="wb-chapter-body"><h2>'+chapterTitles[id]+'</h2><p>'+chapterNotes[id]+'</p>'+content+'</section>';
  }
  return '<article class="wb-document"><header><div class="wb-doc-symbol">'+icon("guide",20)+'</div><div><small>Workbench</small><h1>'+esc(task?.title||"Workspace")+'</h1></div></header>'+controls+content+'</article>';
}

export function clampPane(side,value,viewport=innerWidth) {
  // Batch 2: the context pane is the work panel and can take up to 60% of the window (a diff needs room).
  const max=side==="rail"?Math.min(360,viewport*.29):viewport*.6;
  return Math.round(Math.max(side==="rail"?164:182,Math.min(max,value)));
}
export function bindDividers(save) {
  let active=null;
  function width(el) {
    if(el.dataset.pane==="context") {
      const desk=el.closest(".live-desk");
      if(desk)return desk.getBoundingClientRect().right-el.getBoundingClientRect().right;
    }
    const pane=document.querySelector(el.dataset.pane==="rail"?".rail":".desk-inspector");
    return pane?.getBoundingClientRect().width||0;
  }
  document.addEventListener("focusin",e=>{
    const divider=e.target.closest(".pane-divider");
    if(divider)divider.setAttribute("aria-valuenow",Math.round(width(divider)));
  });
  function apply(side,v) {
    const n=clampPane(side,v);
    document.documentElement.style.setProperty("--user-"+side,n+"px");
    document.querySelector('[data-pane="'+side+'"]')?.setAttribute("aria-valuenow",n);
    return n;
  }
  document.addEventListener("pointerdown",e=>{
    const el=e.target.closest(".pane-divider");
    if(!el||e.button!==0) return;
    active={el,side:el.dataset.pane,x:e.clientX,base:width(el),id:e.pointerId};
    el.setPointerCapture(e.pointerId); document.body.classList.add("resizing-panes");e.preventDefault();
  });
  document.addEventListener("pointermove",e=>{
    if(active&&active.id===e.pointerId) apply(active.side,active.base+(e.clientX-active.x)*(active.side==="rail"?1:-1));
  });
  for(const type of ["pointerup","pointercancel","lostpointercapture"]) document.addEventListener(type,e=>{
    if(!active||active.id!==e.pointerId) return;
    const {side,el}=active;active=null;document.body.classList.remove("resizing-panes");save(side,width(el));
  });
  document.addEventListener("keydown",e=>{
    const el=e.target.closest(".pane-divider");if(!el||!["ArrowLeft","ArrowRight","Home","End"].includes(e.key))return;
    e.preventDefault();const side=el.dataset.pane;
    const next=e.key==="Home"?0:e.key==="End"?1e6:width(el)+(e.key==="ArrowRight"?1:-1)*(side==="rail"?1:-1)*16;
    save(side,apply(side,next));
  });
}
export function divider(side) {
  return '<div class="pane-divider divider-'+side+'" role="separator" tabindex="0" aria-orientation="vertical" aria-label="'+(side==="rail"?T("Resize sidebar","ปรับความกว้างแถบข้าง"):T("Resize context panel","ปรับความกว้างแผงรายละเอียด"))+
    '" aria-valuemin="'+(side==="rail"?164:182)+'" aria-valuemax="'+(side==="rail"?360:clampPane("context",1e6,typeof innerWidth==="number"?innerWidth:1440))+'" data-pane="'+side+'" data-focus="pane-'+side+'"></div>';
}

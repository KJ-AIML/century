// Labels stay neutral: the same / menu opens on a Local card and on a Space #channel (blind test 2 #11).
// Read when shown, so a language change applies. (No imports: the browser test loads this file alone.)
const T = (en, th) => (globalThis.document?.documentElement.lang === "th" ? th : en);
const commands = [
  { name:"steps", get label(){return T("Open the steps","เปิดขั้นตอน");}, act:"open-steps" },
  { name:"files", get label(){return T("Browse attached files","ดูไฟล์ที่แนบ");}, act:"desk-files" },
  { name:"model", get label(){return T("Choose a session and model","เลือกเซสชันและโมเดล");}, act:"model-picker" },
  { name:"new-task", get label(){return T("Create a task","สร้างงาน");}, act:"new-task" },
  { name:"new-session", get label(){return T("Start a session","เริ่มเซสชัน");}, act:"new-session" },
  { name:"board", get label(){return T("Open task board","เปิดบอร์ดงาน");}, act:"nav", view:"board" },
  { name:"terminal", get label(){return T("Open the terminal here","เปิดเทอร์มินัลที่นี่");}, act:"task-terminal" }
];
export const slashCommands = commands;
const types = {
  "@":{get title(){return T("People and files","คนและไฟล์");},get empty(){return T("No people or files are available here.","ที่นี่ยังไม่มีคนหรือไฟล์");}},
  "$":{get title(){return T("Workspace skills","skill ของโปรเจกต์");},get empty(){return T("No SKILL.md files are available here.","ที่นี่ยังไม่มีไฟล์ SKILL.md");}},
  "/":{get title(){return T("Century commands","คำสั่งของ Century");},get empty(){return T("No available commands match.","ไม่มีคำสั่งที่ตรงกัน");}}
};
const cap = 16;
const tick = String.fromCharCode(96);
const collator = new Intl.Collator(undefined,{numeric:true,sensitivity:"base"});

// A shortcut starts at a word boundary. Keep ordinary e-mail, absolute filenames,
// numeric currency amounts and code examples from taking over the text editor.
export function composerToken(value, start, end=start) {
  if (start!==end || !Number.isInteger(start) || start<1 || start>value.length) return null;
  const before=value.slice(0,start), lineStart=before.lastIndexOf("\n")+1, line=before.slice(lineStart);
  const match=/(?:^|\s)([@$/])(?:"([^"\r\n]*)|([^\s"'\x60]*))$/u.exec(line);
  if (!match) return null;
  const prefix=match[1], quoted=match[2]!==undefined, query=quoted?match[2]:match[3];
  if (query.length>180 || (prefix==="$" && /^\d/u.test(query)) || (prefix==="/" && (quoted || !/^[\p{L}\p{N}_-]*$/u.test(query)))) return null;
  const from=start-query.length-1-(quoted?1:0);
  let fence=null;
  for (const previous of before.slice(0,lineStart).split("\n")) {
    const boundary=/^\s{0,3}(\x60{3,}|~{3,})(.*)$/u.exec(previous);
    if (boundary && !fence) fence=boundary[1];
    else if (boundary && !boundary[2].trim() && boundary[1][0]===fence?.[0] && boundary[1].length>=fence.length) fence=null;
  }
  if (fence) return null;
  let delimiter=0;
  for (const run of value.slice(lineStart,from).match(/\x60+/gu)||[]) {
    if (!delimiter) delimiter=run.length;
    else if (run.length===delimiter) delimiter=0;
  }
  if (delimiter) return null;
  const tail=value.slice(start);
  let to=start;
  if (quoted) {
    const closing=/^[^"\r\n]*"/u.exec(tail);
    if (closing) to+=closing[0].length;
  } else {
    const suffix=(tail.match(/^[^\s"'\x60,;!?)\]}>]*/u)||[""])[0];
    to+=suffix.replace(/[.:]+$/u,"").length;
  }
  return {prefix,query,from,to};
}

function relativeFile(path) {
  if (typeof path!=="string" || !path || path.length>8192 || /[\u0000-\u001f\u007f:]/u.test(path)) return "";
  const normalized=path.replaceAll("\\","/").replace(/^(?:\.\/)+/u,"");
  const segments=normalized.split("/");
  return segments.some(segment=>!segment || segment==="." || segment==="..") ? "" : normalized;
}

export function indexComposerFiles(rows, discoveredSkills) {
  const files=[],skills=[],fileKeys=new Set(),skillKeys=new Set();
  function index(row, skillOnly) {
    if(row?.exists!==true || row.kind==="directory") return;
    const path=relativeFile(row.path);
    if(!path) return;
    const folded=path.toLocaleLowerCase(),parts=path.split("/"),base=parts.at(-1);
    if(!skillOnly && !fileKeys.has(folded)) {
      files.push({key:path,name:base,label:path,path,kind:"file"});
      fileKeys.add(folded);
    }
    if(base.toLowerCase()==="skill.md" && !skillKeys.has(folded)) {
      skills.push({key:path,name:parts.at(-2)||base,label:path,path,kind:"skill"});
      skillKeys.add(folded);
    }
  }
  for(const row of Array.isArray(rows)?rows:[]) index(row,false);
  for(const row of Array.isArray(discoveredSkills)?discoveredSkills:[]) index(row,true);
  return {files,skills};
}

function available(command, taskId, isAvailable) {
  return isAvailable ? Boolean(isAvailable(command.act,taskId)) : command.act!=="task-terminal";
}
function score(option, query) {
  const name=option.name.toLocaleLowerCase(),path=option.label.toLocaleLowerCase();
  if (name===query) return 0;
  if (name.startsWith(query)) return 1;
  if (path.startsWith(query)) return 2;
  if (path.split(/[\s/_.-]+/u).some(word=>word.startsWith(query))) return 3;
  return path.includes(query) || name.includes(query) ? 4 : -1;
}
// People on the card come first for @, then files. Each list keeps its own ranking.
export function composerMatches(token, files, taskId, isAvailable, people=[]) {
  if (token.prefix==="@" && people.length) {
    const who=composerMatches(token,{files:people,skills:[]},taskId,isAvailable);
    const what=composerMatches(token,files,taskId,isAvailable);
    return {items:[...who.items,...what.items].slice(0,cap),total:who.total+what.total,available:who.available+what.available};
  }
  const options=token.prefix==="/"
    ? commands.filter(c=>available(c,taskId,isAvailable)).map(command=>({...command,key:command.name,kind:"command"}))
    : token.prefix==="$"?files.skills:files.files;
  const query=token.query.trim().toLocaleLowerCase();
  const sorted=options.map((option,index)=>({option,index,rank:query?score(option,query):1})).filter(item=>item.rank!==-1)
    .sort((a,b)=>a.rank-b.rank || (token.prefix==="/"?a.index-b.index:
      collator.compare(a.option.name,b.option.name)||collator.compare(a.option.key,b.option.key)));
  return {items:sorted.slice(0,cap).map(item=>item.option),total:sorted.length,available:options.length};
}

export function composerInsertion(value, token, option) {
  if (option.kind==="command") return {text:"",caret:token.from};
  if (option.kind==="person") {
    // The whole name is already there (a name with spaces, caret inside it): keep it, move past it.
    const tag="@"+option.name, end=token.from+tag.length;
    if (value.startsWith(tag,token.from) && end>=token.to && /^(\s|$)/u.test(value.slice(end))) {
      const kept=value.slice(token.from,token.to), pad=value[end]===" "?"":" ";
      return {text:kept+(end===token.to?pad:""),caret:end+1};
    }
    const following=value[token.to]||"";
    const text="@"+option.name+(following===" "?"":" ");
    return {text,caret:token.from+text.length+(following===" "?1:0)};
  }
  const longest=Math.max(0,...(option.path.match(/\x60+/gu)||[]).map(run=>run.length));
  const fence=tick.repeat(longest+1),pad=longest>0?" ":"";
  const reference=fence+pad+option.path+pad+fence;
  const following=value[token.to]||"";
  const separator=!following || !/[\s,.;!?:)\]}>]/u.test(following)?" ":"";
  const text=reference+separator;
  return {text,caret:token.from+text.length+(following===" "?1:0)};
}

const newElement=(tag,cls,text)=>{
  const el=document.createElement(tag);
  if(cls) el.className=cls;
  if(text) el.textContent=text;
  return el;
};

// getFiles is a synchronous read of the current card's cached, scoped file index.
// runAction receives only a built-in dataset and the originating textarea.
export function connectComposerShortcuts({getTaskId,getFiles,getSkills,getPeople,isAvailable,runAction,onMention}) {
  const host=document.getElementById("compose-shortcuts") || newElement("div");
  host.id="compose-shortcuts";host.className="compose-shortcuts";host.setAttribute("popover","manual");
  const header=newElement("div","shortcut-heading"),heading=newElement("strong");
  const keys=newElement("span","shortcut-keys","↑ ↓  ·  Enter");keys.setAttribute("aria-hidden","true");
  header.append(heading,keys);
  const list=newElement("div","shortcut-list");list.id="compose-shortcut-list";list.setAttribute("role","listbox");
  const hint=newElement("div","shortcut-hint");hint.id="compose-shortcut-hint";hint.setAttribute("role","status");
  host.replaceChildren(header,list,hint);
  if(!host.isConnected) document.body.append(host);
  const lifetime=new AbortController(),signal=lifetime.signal;
  const observe=(target,type,listener,capture=false)=>target.addEventListener(type,listener,{capture,signal});
  let current=null, cache=null, frame=0, composing=null;
  let activeAria=null, contextObserver=null;
  const attributes=["aria-autocomplete","aria-haspopup","aria-controls","aria-activedescendant"];

  function isEditor(el) {
    return el?.tagName==="TEXTAREA" && el.id==="message" && el.name==="body" &&
      !el.readOnly && !el.disabled && el.form?.dataset.form==="message" && el.form.dataset.task===getTaskId();
  }
  function setOwner(el) {
    if(activeAria?.el===el)return;
    if(activeAria) for(const [key,value] of activeAria.values) {
      if(value===null)activeAria.el.removeAttribute(key);
      else activeAria.el.setAttribute(key,value);
    }
    activeAria=null;
    if(!el)return;
    activeAria={el,values:attributes.map(k=>[k,el.getAttribute(k)])};
    el.setAttribute("aria-autocomplete","list");el.setAttribute("aria-haspopup","listbox");
    const controls=el.getAttribute("aria-controls");
    el.setAttribute("aria-controls",controls?controls+" "+list.id:list.id);
  }
  function close() {
    current=null;setOwner(null);
    contextObserver?.disconnect();contextObserver=null;
    if(frame) cancelAnimationFrame(frame);
    frame=0;
    if(host.matches(":popover-open"))host.hidePopover();
  }
  function filesFor(id) {
    const rows=getFiles(id),skills=getSkills?.(id);
    if(cache?.taskId!==id || cache.rows!==rows || cache.skills!==skills) cache={taskId:id,rows,skills,index:indexComposerFiles(rows,skills)};
    return cache.index;
  }
  function peopleFor(id) {
    return (getPeople?.(id)||[]).map(person=>({key:"person:"+person.id,id:person.id,name:person.name,label:person.name,
      detail:[person.role,person.provider,person.deviceLabel || (person.mode==="managed"?"managed":"")].filter(Boolean).join(" · "),kind:"person"}));
  }
  function place() {
    const input=current?.input;
    if(!input?.isConnected)return;
    const rect=input.getBoundingClientRect(), gap=7, edge=8;
    const width=Math.min(340,Math.max(250,rect.width),innerWidth-edge*2);
    const above=Math.max(0,rect.top-gap-edge),below=Math.max(0,innerHeight-rect.bottom-gap-edge);
    host.style.width=width+"px";host.style.maxHeight=Math.max(40,Math.min(342,Math.max(above,below)))+"px";
    host.style.left=Math.max(edge,Math.min(innerWidth-width-edge,rect.left))+"px";
    const top=above>=host.offsetHeight || above>=below?rect.top-host.offsetHeight-gap:rect.bottom+gap;
    host.style.top=Math.max(edge,Math.min(innerHeight-host.offsetHeight-edge,top))+"px";
  }
  function paintActive() {
    const {index,input}=current;
    for(const [idx,node] of [...list.children].entries()) node.setAttribute("aria-selected",String(idx===index));
    const option=list.children[index];
    if(!option){ input.removeAttribute("aria-activedescendant"); return; }
    input.setAttribute("aria-activedescendant",option.id);
    const item=option.getBoundingClientRect(), box=list.getBoundingClientRect();
    if(item.top<box.top) list.scrollTop-=box.top-item.top;
    if(item.bottom>box.bottom) list.scrollTop+=item.bottom-box.bottom;
  }
  function display(el,token) {
    const taskId=getTaskId(),draft=el.dataset.draft||"",type=types[token.prefix];
    const group=token.prefix==="/"?{files:[],skills:[]}:filesFor(taskId);
    const found=composerMatches(token,group,taskId,isAvailable,token.prefix==="@"?peopleFor(taskId):[]);
    const same=current?.taskId===taskId && current.draft===draft && current.token.prefix===token.prefix;
    const activeKey=same && current.items[current.index]?.key;
    const index=activeKey ? Math.max(0,found.items.findIndex(o=>o.key===activeKey)) : 0;
    const signature=JSON.stringify([token.prefix,token.query,found.total,found.items.map(v=>v.key)]);
    const rebuild=!same || current.signature!==signature;
    setOwner(el);
    current={taskId,draft,input:el,token,items:found.items,index,signature};
    if(rebuild) {
      heading.textContent=type.title;
      list.setAttribute("aria-label",type.title);
      const fragment=document.createDocumentFragment();
      found.items.forEach((option,i)=>{
        const row=newElement("button","shortcut-option");row.type="button";row.tabIndex=-1;row.id="compose-shortcut-option-"+i;
        row.setAttribute("role","option");row.dataset.shortcutKey=option.key;
        if(option.kind==="person")row.classList.add("is-person");
        const badge=newElement("span","shortcut-type",option.kind==="command"?"/":option.kind==="skill"?"$":option.kind==="person"?option.name.charAt(0).toUpperCase():"@");
        badge.setAttribute("aria-hidden","true");
        const text=newElement("span","shortcut-names");
        const primary=newElement("strong",null,option.kind==="command"?"/"+option.name:option.name);
        text.append(primary);
        if(option.detail)text.append(newElement("small",null,option.detail));
        else if(option.label!==option.name)text.append(newElement("small",null,option.label));
        row.append(badge,text);row.title=option.label;fragment.append(row);
      });
      list.replaceChildren(fragment);
      list.scrollTop=0;
      hint.textContent=found.total>cap ? T("Showing "+cap+" of "+found.total+". Type to narrow the list.","แสดง "+cap+" จาก "+found.total+" รายการ พิมพ์ต่อเพื่อกรอง") :
        found.total ? "" : found.available && token.query ? T("No matches for “"+token.query+"”.","ไม่พบ “"+token.query+"”") : type.empty;
      keys.hidden=found.total===0;
    }
    if(!host.matches(":popover-open"))host.showPopover();
    paintActive();place();
    if(!contextObserver) {
      contextObserver=new MutationObserver(()=>{
        if(current && (!current.input.isConnected || current.taskId!==getTaskId())) refresh();
      });
      const sheet=el.closest("#sheet");
      contextObserver.observe(sheet||document.body,{childList:true,subtree:true});
    }
  }
  function inspect(el) {
    if(composing===el || !isEditor(el) || el!==document.activeElement){ close();return; }
    const token=composerToken(el.value,el.selectionStart,el.selectionEnd);
    if(token) display(el,token); else close();
  }
  function refresh() {
    if(!current || frame)return;
    frame=requestAnimationFrame(()=>{
      frame=0;
      const el=document.activeElement;
      if(!current || current.taskId!==getTaskId() || !isEditor(el) || current.draft!==(el.dataset.draft||"")) {close();return;}
      inspect(el);
    });
  }
  function choose(key) {
    if(!current)return;
    const el=current.input, taskId=getTaskId();
    if(!isEditor(el) || document.activeElement!==el || current.taskId!==taskId || current.draft!==(el.dataset.draft||"")){close();return;}
    const token=composerToken(el.value,el.selectionStart,el.selectionEnd);
    if(!token || token.prefix!==current.token.prefix || token.from!==current.token.from || token.query!==current.token.query){close();return;}
    const found=composerMatches(token,token.prefix==="/"?{files:[],skills:[]}:filesFor(taskId),taskId,isAvailable,token.prefix==="@"?peopleFor(taskId):[]);
    const option=found.items.find(item=>item.key===key);
    if(!option){inspect(el);return;}
    const insert=composerInsertion(el.value,token,option);
    if(el.maxLength>=0 && el.value.length-(token.to-token.from)+insert.text.length>el.maxLength) {
      hint.textContent=T("This reference would exceed the message length limit.","ใส่ไม่ได้ ข้อความจะยาวเกินกำหนด");return;
    }
    close();
    el.setRangeText(insert.text,token.from,token.to,"end");
    el.setSelectionRange(insert.caret,insert.caret);
    el.dispatchEvent(new Event("input",{bubbles:true}));
    if(option.kind==="person") onMention?.(option.id,el);
    if(option.kind==="command") {
      const dataset={act:option.act};
      if(option.view) dataset.view=option.view;
      if(option.act==="task-terminal") dataset.id=taskId;
      runAction(dataset,el);
    }
  }

  observe(document,"input",e=>{if(!e.isComposing && isEditor(e.target))inspect(e.target);});
  observe(document,"click",e=>{if(isEditor(e.target))inspect(e.target);});
  observe(document,"compositionstart",e=>{if(isEditor(e.target)){composing=e.target;close();}});
  observe(document,"compositionend",e=>{composing=null;if(isEditor(e.target))inspect(e.target);});
  observe(document,"selectionchange",()=>{if(current)refresh();});
  observe(document,"focusin",e=>{
    if(current && !host.contains(e.target)){if(isEditor(e.target))refresh();else close();}
  });
  observe(document,"focusout",()=>{if(current)refresh();});
  observe(document,"submit",e=>{if(current && e.target===current.input.form)close();},true);
  observe(document,"pointerdown",e=>{if(current && !host.contains(e.target) && e.target!==current.input)close();},true);
  observe(host,"pointerdown",e=>{if(e.target.closest("[data-shortcut-key]"))e.preventDefault();});
  // WebKit (the macOS app) can still move focus on mousedown: keep the caret in the composer.
  observe(host,"mousedown",e=>{if(e.target.closest("[data-shortcut-key]"))e.preventDefault();});
  observe(host,"click",e=>{const row=e.target.closest("[data-shortcut-key]");if(row){e.preventDefault();choose(row.dataset.shortcutKey);}});
  observe(document,"keydown",e=>{
    if(!current || e.isComposing || composing===e.target || e.keyCode===229 || e.target!==current.input)return;
    if(e.key==="Escape"){e.preventDefault();e.stopPropagation();close();return;}
    if(e.metaKey || e.ctrlKey || e.altKey || e.shiftKey)return;
    if(e.key==="Tab"){close();return;}
    if(!current.items.length)return;
    if(e.key==="ArrowUp" || e.key==="ArrowDown") {
      e.preventDefault();e.stopPropagation();
      const step=e.key==="ArrowUp"?-1:1;
      current.index=(current.index+step+current.items.length)%current.items.length;
      paintActive();
    } else if(e.key==="Enter"){
      e.preventDefault();e.stopPropagation();choose(current.items[current.index].key);
    }
  },true);
  observe(window,"resize",refresh);
  observe(document,"scroll",e=>{if(current && !host.contains(e.target))refresh();},true);
  return {refresh,close,destroy(){close();lifetime.abort();host.remove();cache=null;}};
}

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { composerToken, composerInsertion, indexComposerFiles, composerMatches } from "../ui/composer-shortcuts.js";

const tick=String.fromCharCode(96);
const row=(path,kind="artifact")=>({path,kind,exists:true});
const file={kind:"file",path:"docs/Build notes.md"};
const sources=[
  row("src/service.js"),row("readme.md"),row("docs/Standard notes.md"),
  row(".agents/skills/verify/SKILL.md"),row(".\\src\\index.js"),row("docs/README.md"),
  row("docs/readme.md"),row("missing.md"),row("docs","directory"),
  row("C:/outside.md"),row("/outside.md"),row("../outside.md"),row("nested/../escape.md"),
  row("bad\nname.md"),row("docs/多言語.md"),{path:"exists-unverified.md"}
];
sources.find(r=>r.path==="missing.md").exists=false;
const skills=[row(".claude/skills/triage/SKILL.md"),row(".agents/skills/verify/SKILL.md"),
  row(".agents/skills/disabled/SKILL.md.bak"),{path:".agents/skills/ghost/SKILL.md",exists:false}];
const index=indexComposerFiles(sources,skills);
const search=(prefix,query="",available)=>composerMatches({prefix,query},index,"card",available);
const token=(value,start=value.length)=>composerToken(value,start);

assert.deepEqual(token("Ask @src"),{prefix:"@",query:"src",from:4,to:8});
assert.deepEqual(token('Use @"docs/Build no'),{prefix:"@",query:"docs/Build no",from:4,to:19});
assert.deepEqual(token('Use @"docs/Build notes.md".',10),{prefix:"@",query:"docs",from:4,to:26});
assert.deepEqual(token("One\n$verify"),{prefix:"$",query:"verify",from:4,to:11});
assert.deepEqual(token("/new-s"),{prefix:"/",query:"new-s",from:0,to:6});
assert.equal(token("@src/file.js and",5).to,12);
assert.equal(token("contact@work"),null);
assert.equal(token("Budget $100"),null);
assert.equal(token("/bin/sh"),null);
assert.equal(token("https://example.org"),null);
assert.equal(token("Try "+tick+"echo @demo"),null);
assert.equal(token(tick.repeat(3)+"js\n@src"),null);
assert.equal(token("~~~~\n@doc"),null);
assert.equal(token(tick.repeat(3)+"js\ncode\n"+tick.repeat(3)+"\n@ok").query,"ok");
assert.equal(token(tick.repeat(2)+"some "+tick+"code"+tick.repeat(2)+" @guide").query,"guide");
assert.equal(composerToken("@src",1,3),null);
assert.equal(token("@"+"a".repeat(181)),null);
assert.equal(token("Some ordinary text"),null);

assert.deepEqual(index.skills.map(o=>o.name).sort(),["triage","verify"]);
assert.equal(index.files.length,7);
assert.equal(index.files.filter(o=>o.path.toLowerCase()==="docs/readme.md").length,1);
assert.ok(index.files.some(o=>o.path==="src/index.js"));
assert.ok(!index.files.some(o=>o.path.includes("triage")));
assert.equal(search("@","多").items[0].path,"docs/多言語.md");
assert.equal(search("@","standard").items[0].path,"docs/Standard notes.md");
assert.equal(search("$","skills/triage").items[0].path,".claude/skills/triage/SKILL.md");
assert.deepEqual(search("$","unknown").items,[]);
assert.deepEqual(search("/","board").items.map(x=>[x.act,x.view]),[["nav","board"]]);
assert.ok(!search("/","terminal").items.length);
assert.deepEqual(search("/","terminal",(action,id)=>id==="card" && action==="task-terminal").items.map(x=>x.act),["task-terminal"]);
assert.equal(search("/","git").items.length,0);
const numerous=indexComposerFiles(Array.from({length:33},(_,i)=>row("src/entry"+i+".md")));
const results=composerMatches({prefix:"@",query:""},numerous,"task");
assert.equal(results.total,33);assert.equal(results.items.length,16);
assert.equal(results.items[2].path,"src/entry2.md");

function replace(value,caret,choice) {
  const t=token(value,caret),insert=composerInsertion(value,t,choice);
  return {text:value.slice(0,t.from)+insert.text+value.slice(t.to),caret:insert.caret};
}
const quoted=tick+file.path+tick;
assert.deepEqual(replace("Read @docs then",9,file),{text:"Read "+quoted+" then",caret:6+quoted.length});
assert.deepEqual(replace("Read @docs.",9,file),{text:"Read "+quoted+".",caret:5+quoted.length});
assert.deepEqual(replace('See @"doc notes" now',8,file),{text:"See "+quoted+" now",caret:5+quoted.length});
assert.equal(replace("@abc",4,{kind:"file",path:"file"+tick+"name"}).text,tick.repeat(2)+" file"+tick+"name "+tick.repeat(2)+" ");
assert.deepEqual(replace("keep /board",11,{kind:"command"}),{text:"keep ",caret:5});
console.log("Composer token boundaries, scoped indexes, matches and draft editing passed.");

// Optionally exercise real textarea, Popover and keyboard behavior with a local
// CDP harness exporting Browser.launch and Page.eval/send (Node 22+).
const browserFlag=process.argv.indexOf("--browser");
if(browserFlag!==-1) {
  const adapterPath=process.argv[browserFlag+1];
  assert.ok(adapterPath,"Supply the path of the CDP harness after --browser");
  const {Browser}=await import(pathToFileURL(resolve(adapterPath)));
  const browser=await Browser.launch({width:840,height:570});
  try {
    const page=await browser.newPage({width:840,height:570,reducedMotion:true});
    const js=await readFile(new URL("../ui/composer-shortcuts.js",import.meta.url));
    const css=await readFile(new URL("../ui/composer-shortcuts.css",import.meta.url),"utf8");
    await page.eval(async({moduleUrl,css})=>{
      document.body.innerHTML='<div id="sheet"><form data-form="message" data-task="a"><textarea id="message" name="body" data-draft="msg-a" aria-controls="prior"></textarea></form></div><button id="away">Away</button>';
      const style=document.createElement("style");
      style.textContent=":root{--text:#1e2029;--soft:#444653;--muted:#575869;--desk-edge:#dde0e4;--desk-paper:white;--desk-mark:#536175}#sheet{position:absolute;left:40px;right:40px;bottom:60px}textarea{width:100%;height:48px}"+css;
      document.head.append(style);
      const mod=await import(moduleUrl);
      const files={a:Array.from({length:26},(_,i)=>({path:"src/item"+i+".ts",exists:true})),b:[{path:"board-b.md",exists:true}]};
      const skills={a:[{path:".agents/skills/deploy/SKILL.md",exists:true}],b:[]};
      const env=window.fixture={task:"a",out:[],sent:0,terminal:false,files,skills};
      env.short=mod.connectComposerShortcuts({getTaskId:()=>env.task,getFiles:id=>files[id],getSkills:id=>skills[id],
        isAvailable:act=>act!=="task-terminal"||env.terminal,runAction:(dataset,el)=>env.out.push([dataset,el.dataset.draft])});
      document.addEventListener("keydown",e=>{
        if(e.ctrlKey && e.key==="Enter" && e.target.id==="message"){++env.sent;e.preventDefault();}
      });
      env.editor=()=>document.getElementById("message");
      env.input=(text,caret=text.length)=>{
        const el=env.editor();el.focus();el.value=text;el.setSelectionRange(caret,caret);el.dispatchEvent(new Event("input",{bubbles:true}));
      };
      env.move=(id,draft)=>{
        env.task=id;const old=env.editor(),el=old.cloneNode();old.replaceWith(el);el.form.dataset.task=id;el.dataset.draft=draft;el.focus();
      };
      env.status=()=>{
        const el=env.editor(),host=document.getElementById("compose-shortcuts");
        return {open:host.matches(":popover-open"),value:el.value,caret:el.selectionStart,focus:document.activeElement===el,
          aria:el.getAttribute("aria-controls"),active:el.getAttribute("aria-activedescendant"),
          selected:host.querySelector('[aria-selected="true"]')?.dataset.shortcutKey,
          items:[...host.querySelectorAll('[role="option"]')].map(node=>node.dataset.shortcutKey),
          hint:host.querySelector('[role="status"]').textContent};
      };
    },{moduleUrl:"data:text/javascript;base64,"+js.toString("base64"),css});
    const edit=text=>page.eval(text=>fixture.input(text),text);
    const status=()=>page.eval(()=>fixture.status());
    const settle=()=>page.eval(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true)))));
    async function key(key,code,modifiers=0) {
      for(const type of ["rawKeyDown","keyUp"]) await page.send("Input.dispatchKeyEvent",{type,key,code:key,modifiers,windowsVirtualKeyCode:code});
    }
    await edit("Review @");
    let state=await status();assert.ok(state.open && state.focus);assert.equal(state.items.length,16);
    assert.match(state.aria,/prior compose-shortcut-list/);assert.match(state.hint,/16 of 26/);
    assert.equal(state.selected,"src/item0.ts");
    await key("ArrowDown",40);assert.equal((await status()).selected,"src/item1.ts");
    await key("Enter",13);state=await status();
    assert.equal(state.value,"Review "+tick+"src/item1.ts"+tick+" ");assert.equal(state.open,false);assert.equal(state.aria,"prior");assert.equal(state.active,null);
    await edit("$dep");
    const coords=await page.eval(()=>{
      const rect=document.querySelector("#compose-shortcuts [role=option]").getBoundingClientRect();return {x:rect.left+10,y:rect.top+10};
    });
    for(const type of ["mouseMoved","mousePressed","mouseReleased"]) {
      await page.send("Input.dispatchMouseEvent",{type,...coords,button:type==="mouseMoved"?"none":"left",clickCount:type==="mouseMoved"?0:1});
    }
    state=await status();
    assert.equal(state.value,tick+".agents/skills/deploy/SKILL.md"+tick+" ");assert.equal(state.focus,true);
    await edit("Draft /board");await key("Enter",13);assert.equal((await status()).value,"Draft ");
    assert.deepEqual(await page.eval(()=>fixture.out),[[{act:"nav",view:"board"},"msg-a"]]);
    await edit("/terminal");assert.equal((await status()).items.length,0);
    await page.eval(()=>{fixture.terminal=true;fixture.short.refresh();});await settle();await key("Enter",13);
    assert.deepEqual(await page.eval(()=>fixture.out.at(-1)),[{act:"task-terminal",id:"a"},"msg-a"]);
    await edit("@item");await key("Escape",27);await settle();state=await status();assert.equal(state.open,false);assert.equal(state.value,"@item");
    await edit("@item");await key("Enter",13,2);assert.equal(await page.eval(()=>fixture.sent),1);
    assert.equal((await status()).value,"@item");
    await page.eval(()=>{fixture.editor().maxLength=5;fixture.input("@i");});await key("Enter",13);state=await status();
    assert.equal(state.value,"@i");assert.match(state.hint,/length limit/);
    await page.eval(()=>{fixture.editor().removeAttribute("maxlength");fixture.input("@item");});
    // A synchronous replacement preserving the same draft and caret matches the UI's render.
    await page.eval(()=>{
      const old=fixture.editor(),value=old.value,caret=old.selectionStart;fixture.move("a","msg-a");
      fixture.editor().value=value;fixture.editor().setSelectionRange(caret,caret);fixture.short.refresh();
    });await settle();
    state=await status();assert.equal(state.open,true);assert.match(state.aria,/compose-shortcut-list/);
    await page.eval(()=>{fixture.move("b","reply-b");fixture.short.refresh();});await settle();
    assert.equal((await status()).open,false);
    await edit("$");state=await status();assert.equal(state.items.length,0);assert.match(state.hint,/No SKILL.md/);
    await edit("@");assert.deepEqual((await status()).items,["board-b.md"]);
    await page.eval(()=>{
      fixture.files.b=[];document.querySelector("#compose-shortcuts [role=option]").click();
    });state=await status();assert.equal(state.value,"@");assert.deepEqual(state.items,[]);
    await edit("/");state=await status();assert.ok(state.items.length>=6);
    const geometry=await page.eval(()=>{
      const host=document.getElementById("compose-shortcuts"),box=host.getBoundingClientRect();
      return [box.left>=0,box.top>=0,box.right<=innerWidth,box.bottom<=innerHeight,getComputedStyle(host).animationName];
    });
    assert.deepEqual(geometry,[true,true,true,true,"none"]);
    await page.eval(()=>document.getElementById("away").focus());await settle();assert.equal((await status()).open,false);
    await page.eval(()=>fixture.short.destroy());assert.equal(await page.eval(()=>!!document.getElementById("compose-shortcuts")),false);
    assert.deepEqual(page.consoleErrors,[]);
    console.log("Headless 840 x 570 composer keyboard, click, focus, ARIA, scope changes and draft behavior passed.");
  } finally {await browser.close();}
}

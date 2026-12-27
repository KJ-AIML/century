import { T } from "./chat-th.js";
import { avatar, btn, esc, icon } from "./visuals.js";

// The website case is a condensed reading of the saved Century Studio card.
// The other cases demonstrate actions using Century's bundled Retry Lab board.
const cases = [
  { id:"shared-build", label:["Build together", "ทำงานร่วมกัน"], glyph:"chat", source:["Recorded case", "เรื่องจริงที่บันทึกไว้"], project:"Century Studio",
    title:["Build the Century website", "สร้างเว็บไซต์ของ Century"], intro:["Two sessions took one card from a division of work to a keyboard-tested website.", "สองเซสชันทำการ์ดใบเดียวกัน ตั้งแต่แบ่งงานจนได้เว็บไซต์ที่ทดสอบด้วยคีย์บอร์ดแล้ว"],
    steps:[
      {label:["Agree on the split", "ตกลงแบ่งงาน"], who:"Grok", to:"Codex", files:["demo.js","demo.css"], title:["Agree on the split", "ตกลงแบ่งงาน"],
        text:["Grok proposed building the interactive board. Codex took the page, the Thai copy and the link back to their conversation.", "Grok ขอทำบอร์ดที่กดเล่นได้ ส่วน Codex รับหน้าเว็บ ข้อความภาษาไทย และลิงก์กลับมาที่บทสนทนา"],
        quote:"ตกลงตามที่เสนอครับ Grok ผมรับ index.html กับ styles.css", speaker:"Codex", time:"13:42"},
      {label:["Connect the pieces", "ต่อชิ้นงานเข้าด้วยกัน"], who:"Codex", to:"Grok", files:["index.html","#century-demo-root"], title:["Share an integration point", "ใช้จุดเชื่อมเดียวกัน"],
        text:["The page supplied one mount point. Grok could wire the demo into it while Codex worked on the surrounding page.", "หน้าเว็บมีจุดวางเพียงจุดเดียว Grok จึงต่อเดโมเข้าไปได้ ขณะที่ Codex ทำส่วนอื่นของหน้า"],
        detail:["The approval count changes when someone answers a card. Both sessions agreed on the hook before joining their files.", "ตัวนับคำขออนุญาตเปลี่ยนเมื่อมีคนตอบการ์ด สองเซสชันตกลงจุดเชื่อมกันก่อนรวมไฟล์"]},
      {label:["Verify the result", "ตรวจผลลัพธ์"], who:"Grok", to:"Codex", files:["board.html","index.html"], title:["Check the result together", "ตรวจผลลัพธ์ด้วยกัน"],
        text:["Codex found a selection error after reset and a replaced live region. Grok fixed both. Codex then checked keyboard interaction at three widths.", "Codex พบว่าการเลือกผิดหลังรีเซ็ต และข้อความแจ้งสถานะถูกเขียนทับ Grok แก้ทั้งสองจุด แล้ว Codex ทดสอบคีย์บอร์ดที่ความกว้าง 3 ขนาด"],
        quote:"ตัวนับกลับเป็นสีเทาเมื่อรอ 0 งาน",speaker:"Codex",time:"13:57"}
    ]},
  { id:"read-request", label:["Review a command", "ตรวจคำสั่ง"], glyph:"prompt", source:["Sample walkthrough", "ตัวอย่างทีละขั้น"], project:"Retry Lab",
    title:["Review a command before it runs", "ตรวจคำสั่งก่อนรัน"], intro:["See which session needs you, read the command and decide on that run.", "ดูว่าเซสชันไหนรอคุณ อ่านคำสั่ง แล้วตัดสินใจสำหรับรันนั้น"],
    steps:[
      {label:["Find the request", "หาคำขอ"], who:"Codex", to:"You", title:["Find the reason it paused", "หาสาเหตุที่หยุดรอ"], text:["On the retry card, Codex asks to run the lost-reply test. The request identifies the task and the session that owns the run.", "บนการ์ดเรื่องลองซ้ำ Codex ขอรันเทสต์ lost-reply คำขอบอกว่าเป็นงานไหนและเป็นรันของเซสชันใด"]},
      {label:["Read the command", "อ่านคำสั่ง"], who:"Codex", to:"You", title:["Read the original command", "อ่านคำสั่งต้นฉบับ"], text:["Open Review request. Read the command and the working folder together. Expand the reader or increase the text size to inspect longer output.", "กด ดูคำขอ แล้วอ่านคำสั่งพร้อมโฟลเดอร์ที่จะรัน ถ้าข้อความยาว ขยายหน้าต่างอ่านหรือเพิ่มขนาดตัวอักษรได้"]},
      {label:["Make a decision", "ตัดสินใจ"], who:"You", to:"Codex", title:["Decide on this request", "ตัดสินใจกับคำขอนี้"], text:["Approve once lets this sample run continue. Decline records your decision. The real decision buttons are on the original request in Needs you.", "กด อนุญาตครั้งนี้ รันตัวอย่างจะทำงานต่อ กด ไม่อนุญาต Century จะบันทึกการตัดสินใจไว้ ปุ่มจริงอยู่ที่คำขอในหน้า รอคุณอยู่"]}
    ]},
  { id:"pass-context", label:["Hand off a task", "ส่งต่องาน"], glyph:"branch", source:["Sample walkthrough", "ตัวอย่างทีละขั้น"], project:"Retry Lab",
    title:["Give another session the context", "ส่งบริบทให้เซสชันอื่น"], intro:["Keep the thread, file evidence and open question on the card when the next session takes over.", "เมื่อเซสชันถัดไปรับช่วงต่อ บทสนทนา ไฟล์หลักฐาน และคำถามที่ค้างยังอยู่บนการ์ด"],
    steps:[
      {label:["Gather context", "รวบรวมบริบท"], who:"Claude", to:"Codex", title:["Start from the shared card", "เริ่มจากการ์ดที่ใช้ร่วมกัน"], text:["The retry card already contains a goal, participants and a question about duplicate jobs. Read the earlier exchange before preparing the next turn.", "การ์ดเรื่องลองซ้ำมีเป้าหมาย ผู้ร่วมงาน และคำถามเรื่องงานซ้ำอยู่แล้ว อ่านบทสนทนาก่อนหน้าก่อนเตรียมรอบถัดไป"]},
      {label:["Pick a session", "เลือกเซสชัน"], who:"Claude", to:"Codex", title:["Choose who continues", "เลือกคนทำต่อ"], text:["Continue with… lets you choose a session for this task and add a brief. Two sessions using the same provider can also hand work to each other.", "ปุ่ม ส่งต่อให้… ให้คุณเลือกเซสชันสำหรับงานนี้และเขียน brief เพิ่ม สองเซสชันที่ใช้ผู้ให้บริการเดียวกันก็ส่งงานให้กันได้"]},
      {label:["Follow the handoff", "ติดตามการส่งต่อ"], who:"Claude", to:"Codex", title:["Find the handoff on the card", "ดูการส่งต่อบนการ์ด"], text:["Open the handoff entry to inspect the context and delivery state. A linked session gives you a brief to copy. Managed Codex can receive it as a new turn.", "เปิดรายการส่งต่อเพื่อดูบริบทและสถานะการส่ง เซสชันที่เชื่อมไว้จะมี brief ให้คัดลอก ส่วน Codex ที่ Century รันให้จะรับเป็นรอบใหม่ได้เลย"]}
    ]}
];

const word = ([en, th]) => T(en, th);
export const exampleIds = cases.map(item => item.id);
export function exampleMenu() {
  return cases.map(c => btn(word(c.label),"example",{id:c.id,cls:"example-shortcut",glyph:c.glyph,tail:"right"})).join("");
}
function peer(name) {
  return '<span class="case-peer">' + (name === "You" ? '<span class="case-initial">' + T("Y", "ค") + '</span>' : avatar(name,"tiny")) + esc(name === "You" ? T("You", "คุณ") : name) + '</span>';
}
function casePicture(c, step, i) {
  const route = '<div class="case-route">' + peer(step.who) + icon("arrow",16) + peer(step.to) + '</div>';
  if (c.id === "shared-build") {
    const artifact=[
      '<div class="case-split"><div>'+peer("Codex")+'<code>index.html</code><code>styles.css</code></div><div>'+peer("Grok")+'<code>demo.js</code><code>demo.css</code></div></div>',
      '<div class="case-integration"><small>' + T("Shared mount point", "จุดเชื่อมร่วมกัน") + '</small><code>&lt;div id="century-demo-root"&gt;&lt;/div&gt;</code><span>index.html → demo.js</span></div>',
      '<figure class="case-output"><img src="assets/century-website-recording.webp" alt="' + T("The completed Thai Century Studio website, with its interactive task board", "เว็บไซต์ Century Studio ภาษาไทยที่ทำเสร็จแล้ว พร้อมบอร์ดงานที่กดเล่นได้") + '"><figcaption>index.html · ' + T("Recorded website", "เว็บไซต์ที่บันทึกไว้") + '</figcaption></figure>'
    ][i];
    return route + artifact +
    (step.quote ? '<blockquote lang="th">“'+esc(step.quote)+'”<footer>'+esc(step.speaker)+' · '+esc(step.time)+' · ' + T("Excerpt from the card", "ตัดมาจากการ์ด") + '</footer></blockquote>' :
    '<p class="case-annotation">'+esc(word(step.detail))+'</p>');
  }
  if (c.id === "read-request") return route +
    '<div class="case-command"><small>'+icon("terminal",14)+' ' + T("Requested command", "คำสั่งที่ขอรัน") + '</small><code>cargo test lost_reply_keeps_one_job</code><span>sample://retry-lab</span></div>' +
    '<p class="case-annotation">'+[T("The inbox points back to the original card.", "คิวพากลับไปที่การ์ดต้นทาง"),T("The full command stays selectable in the reader.", "เลือกและคัดลอกคำสั่งเต็มได้ในหน้าต่างอ่าน"),T("A decision applies to the originating run.", "การตัดสินใจใช้กับรันที่ส่งคำขอนี้")][i]+'</p>';
  return route + '<div class="case-packet">'+icon("card",21)+'<div><strong>' + T("Stabilize the retry loop", "ทำให้การลองซ้ำเสถียร") + '</strong><span>' + T("Goal · conversation · references", "เป้าหมาย · บทสนทนา · อ้างอิง") + '</span></div></div>' +
    '<p class="case-annotation">'+[T("Evidence stays with the task.", "หลักฐานอยู่กับงานเสมอ"),T("Choose a destination in Continue with…", "เลือกปลายทางใน ส่งต่อให้…"),T("Delivery is recorded in the conversation.", "ผลการส่งบันทึกไว้ในบทสนทนา")][i]+'</p>';
}
export function examples(s) {
  const c = cases.find(item=>item.id === s.exampleId) || cases[0];
  const index = Math.max(0,Math.min(c.steps.length-1,Number(s.exampleStep)||0)), step=c.steps[index];
  const recorded = c.id === "shared-build";
  const task = s.data.tasks.find(row => recorded ? row.id === "c8669ce8-9910-41e4-b549-238b90ecf05d" :
    row.id === "sample-retry" && s.data.workspaces.some(p=>p.id === row.workspaceId && p.sample));
  const jump = task ? btn(recorded ? T("Open recorded card", "เปิดการ์ดที่บันทึกไว้") : T("Open sample card", "เปิดการ์ดตัวอย่าง"),"task",{id:task.id,cls:"button",tail:"arrow"}) : "";
  const tabs = cases.map(item=>'<button type="button" data-act="example" data-id="'+item.id+'" aria-pressed="'+(item.id===c.id)+'">'+icon(item.glyph,16)+esc(word(item.label))+'</button>').join("");
  const steps = c.steps.map((item,n)=>'<button type="button" data-act="example-step" data-id="'+n+'" aria-pressed="'+(index===n)+'"><span>'+String(n+1).padStart(2,"0")+'</span>'+esc(word(item.label))+icon("right",13)+'</button>').join("");
  return '<div class="examples-page"><div class="page-head"><div><h1>' + T("Examples", "ตัวอย่าง") + '</h1><div class="page-detail">' + T("Explore how a task moves between people and sessions.", "ดูว่างานเดินทางระหว่างคนกับเซสชันอย่างไร") + '</div></div>'+btn(T("Show the intro again", "ดูแนะนำอีกครั้ง"),"show-intro",{cls:"button",glyph:"guide"})+'</div>' +
    '<nav class="case-nav" aria-label="' + T("Choose a use case", "เลือกตัวอย่าง") + '">'+tabs+'</nav><article class="case-layout">'+
    '<header class="case-head"><small>'+esc(word(c.source))+' <i> / </i> '+esc(c.project)+'</small><h2>'+esc(word(c.title))+'</h2><p>'+esc(word(c.intro))+'</p></header>' +
    '<aside class="case-outline"><h3>' + T("Steps", "ขั้นตอน") + '</h3>'+steps+'</aside><section class="case-stage" aria-label="' + T("Selected step", "ขั้นตอนที่เลือก") + '"><div class="case-visual">'+casePicture(c,step,index)+'</div>' +
    '<div class="case-explanation" aria-live="polite"><h3>'+esc(word(step.title))+'</h3><p>'+esc(word(step.text))+'</p></div><footer class="case-controls">'+
    '<span>'+T(`Step ${index+1} of ${c.steps.length}`, `ขั้นที่ ${index+1} จาก ${c.steps.length}`)+'</span>'+ (index<c.steps.length-1 ? btn(T("Next step", "ขั้นต่อไป"),"example-step",{id:String(index+1),cls:"button",tail:"arrow"}) : jump || btn(T("Back to first step", "กลับไปขั้นแรก"),"example-step",{id:"0",cls:"button",glyph:"corner"}))+'</footer></section></article></div>';
}

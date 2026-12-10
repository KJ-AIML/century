import { avatar, btn, esc, icon } from "./visuals.js";

// The website case is a condensed reading of the saved Century Studio card.
// The other cases demonstrate actions using Century's bundled Retry Lab board.
const cases = [
  { id:"shared-build", label:"Build together", glyph:"chat", source:"Recorded case", project:"Century Studio",
    title:"Build the Century website", intro:"Two sessions took one card from a division of work to a keyboard-tested website.",
    steps:[
      {label:"Agree on the split", who:"Grok", to:"Codex", files:["demo.js","demo.css"], title:"Agree on the split",
        text:"Grok proposed building the interactive board. Codex took the page, the Thai copy and the link back to their conversation.",
        quote:"ตกลงตามที่เสนอครับ Grok ผมรับ index.html กับ styles.css", speaker:"Codex", time:"13:42"},
      {label:"Connect the pieces", who:"Codex", to:"Grok", files:["index.html","#century-demo-root"], title:"Share an integration point",
        text:"The page supplied one mount point. Grok could wire the demo into it while Codex worked on the surrounding page.",
        detail:"The approval count changes when someone answers a card. Both sessions agreed on the hook before joining their files."},
      {label:"Verify the result", who:"Grok", to:"Codex", files:["board.html","index.html"], title:"Check the result together",
        text:"Codex found a selection error after reset and a replaced live region. Grok fixed both. Codex then checked keyboard interaction at three widths.",
        quote:"ตัวนับกลับเป็นสีเทาเมื่อรอ 0 งาน",speaker:"Codex",time:"13:57"}
    ]},
  { id:"read-request", label:"Review a command", glyph:"prompt", source:"Sample walkthrough", project:"Retry Lab",
    title:"Review a command before it runs", intro:"See which session needs you, read the command and decide on that run.",
    steps:[
      {label:"Find the request", who:"Codex", to:"You", title:"Find the reason it paused", text:"On the retry card, Codex asks to run the lost-reply test. The request identifies the task and the session that owns the run."},
      {label:"Read the command", who:"Codex", to:"You", title:"Read the original command", text:"Open Review request. Read the command and the working folder together. Expand the reader or increase the text size to inspect longer output."},
      {label:"Make a decision", who:"You", to:"Codex", title:"Decide on this request", text:"Approve once lets this sample run continue. Decline records your decision. The real decision buttons are on the original request in Needs you."}
    ]},
  { id:"pass-context", label:"Hand off a task", glyph:"branch", source:"Sample walkthrough", project:"Retry Lab",
    title:"Give another session the context", intro:"Keep the thread, file evidence and open question on the card when the next session takes over.",
    steps:[
      {label:"Gather context", who:"Claude", to:"Codex", title:"Start from the shared card", text:"The retry card already contains a goal, participants and a question about duplicate jobs. Read the earlier exchange before preparing the next turn."},
      {label:"Pick a session", who:"Claude", to:"Codex", title:"Choose who continues", text:"Continue with… lets you choose a session for this task and add a brief. Two sessions using the same provider can also hand work to each other."},
      {label:"Follow the handoff", who:"Claude", to:"Codex", title:"Find the handoff on the card", text:"Open the handoff entry to inspect the context and delivery state. A linked session gives you a brief to copy. Managed Codex can receive it as a new turn."}
    ]}
];

export const exampleIds = cases.map(item => item.id);
export function exampleMenu() {
  return cases.map(c => btn(c.label,"example",{id:c.id,cls:"example-shortcut",glyph:c.glyph,tail:"right"})).join("");
}
function peer(name) {
  return '<span class="case-peer">' + (name === "You" ? '<span class="case-initial">Y</span>' : avatar(name,"tiny")) + esc(name) + '</span>';
}
function casePicture(c, step, i) {
  const route = '<div class="case-route">' + peer(step.who) + icon("arrow",16) + peer(step.to) + '</div>';
  if (c.id === "shared-build") {
    const artifact=[
      '<div class="case-split"><div>'+peer("Codex")+'<code>index.html</code><code>styles.css</code></div><div>'+peer("Grok")+'<code>demo.js</code><code>demo.css</code></div></div>',
      '<div class="case-integration"><small>Shared mount point</small><code>&lt;div id="century-demo-root"&gt;&lt;/div&gt;</code><span>index.html → demo.js</span></div>',
      '<figure class="case-output"><img src="assets/century-website-recording.webp" alt="The completed Thai Century Studio website, with its interactive task board"><figcaption>index.html · Recorded website</figcaption></figure>'
    ][i];
    return route + artifact +
    (step.quote ? '<blockquote lang="th">“'+esc(step.quote)+'”<footer>'+esc(step.speaker)+' · '+esc(step.time)+' · Excerpt from the card</footer></blockquote>' :
    '<p class="case-annotation">'+esc(step.detail)+'</p>');
  }
  if (c.id === "read-request") return route +
    '<div class="case-command"><small>'+icon("terminal",14)+' Requested command</small><code>cargo test lost_reply_keeps_one_job</code><span>sample://retry-lab</span></div>' +
    '<p class="case-annotation">'+["The inbox points back to the original card.","The full command stays selectable in the reader.","A decision applies to the originating run."][i]+'</p>';
  return route + '<div class="case-packet">'+icon("card",21)+'<div><strong>Stabilize the retry loop</strong><span>Goal · conversation · references</span></div></div>' +
    '<p class="case-annotation">'+["Evidence stays with the task.","Choose a destination in Continue with…","Delivery is recorded in the conversation."][i]+'</p>';
}
export function examples(s) {
  const c = cases.find(item=>item.id === s.exampleId) || cases[0];
  const index = Math.max(0,Math.min(c.steps.length-1,Number(s.exampleStep)||0)), step=c.steps[index];
  const recorded = c.id === "shared-build";
  const task = s.data.tasks.find(row => recorded ? row.id === "c8669ce8-9910-41e4-b549-238b90ecf05d" :
    row.id === "sample-retry" && s.data.workspaces.some(p=>p.id === row.workspaceId && p.sample));
  const jump = task ? btn(recorded ? "Open recorded card" : "Open sample card","task",{id:task.id,cls:"button",tail:"arrow"}) : "";
  const tabs = cases.map(item=>'<button type="button" data-act="example" data-id="'+item.id+'" aria-pressed="'+(item.id===c.id)+'">'+icon(item.glyph,16)+esc(item.label)+'</button>').join("");
  const steps = c.steps.map((item,n)=>'<button type="button" data-act="example-step" data-id="'+n+'" aria-pressed="'+(index===n)+'"><span>'+String(n+1).padStart(2,"0")+'</span>'+esc(item.label)+icon("right",13)+'</button>').join("");
  return '<div class="examples-page"><div class="page-head"><div><h1>Examples</h1><div class="page-detail">Explore how a task moves between people and sessions.</div></div>'+btn("Show the intro again","show-intro",{cls:"button",glyph:"guide"})+'</div>' +
    '<nav class="case-nav" aria-label="Choose a use case">'+tabs+'</nav><article class="case-layout">'+
    '<header class="case-head"><small>'+esc(c.source)+' <i> / </i> '+esc(c.project)+'</small><h2>'+esc(c.title)+'</h2><p>'+esc(c.intro)+'</p></header>' +
    '<aside class="case-outline"><h3>Steps</h3>'+steps+'</aside><section class="case-stage" aria-label="Selected step"><div class="case-visual">'+casePicture(c,step,index)+'</div>' +
    '<div class="case-explanation" aria-live="polite"><h3>'+esc(step.title)+'</h3><p>'+esc(step.text)+'</p></div><footer class="case-controls">'+
    '<span>Step '+(index+1)+' of '+c.steps.length+'</span>'+ (index<c.steps.length-1 ? btn("Next step","example-step",{id:String(index+1),cls:"button",tail:"arrow"}) : jump || btn("Back to first step","example-step",{id:"0",cls:"button",glyph:"corner"}))+'</footer></section></article></div>';
}

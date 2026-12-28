import assert from "node:assert/strict";
import { cardSpend, insightsPage, handleInsightAction } from "../ui/insights.js";

const now = new Date(2026,11,31,12).getTime(), minute=60000;
const hold = (id,from,to,done=true) => ({
  taskId:id,title:id,sessionId:"a",name:"A & B",provider:"Claude",done,
  started:now-from*minute,ended:to===null?null:now-to*minute
});
const use = (minutes,costUsd,sessionId="a") => ({
  at:now-minutes*minute,sessionId,provider:"Claude",input:100,output:50,costUsd
});
globalThis.localStorage = {setItem(k,v){this[k]=v},getItem(k){return this[k]}};
const state = {
  workspaceId:"w",view:"bycard",insightNow:now,data:{sessions:[]},
  insights:{workspaceId:"w",holds:[hold("Alpha",60,30),hold("Beta",45,15),hold("Open",15,null,false)],
    cardUsage:[use(60,2),use(45,9),use(30,4),use(15,5),use(90,1),use(32*1440,800),use(-1,700)]},
  localInsights:{cardUsage:[{...use(60,2),workspaceId:"w"},{...use(1,900,"b"),workspaceId:"other"}]}
};
const render=()=>insightsPage(state);
const html=render();
assert.match(html,/\$21\.00/);
assert.match(html,/\$3\.00.*?Median of 2/);
assert.match(html,/Open<.*?Beta<.*?Alpha</);
assert.equal((html.match(/>15 min</g)||[]).length,3,"shared time excluded from both cards");
assert.match(html,/Shared across overlapping cards.*?About \$9\.00/);
assert.match(html,/No unique agent or card.*?About \$1\.00/);
assert.match(html,/A &amp; B/);
assert.doesNotMatch(html,/\$[789]00/);
// The board shows the same amount per card.
assert.deepEqual([...cardSpend(state)].map(([id,c])=>[id,c.text,c.partial]).sort(),[["Alpha","$2.00",false],["Beta","$4.00",false],["Open","$5.00",false]]);
const change = value=>handleInsightAction(state,{dataset:{change:"insight-warning"},value});
assert.equal(change("-1"),false);
assert.equal(change("20"),true);
delete state.insightControls;
assert.match(render(),/Warning · 105% used/);
assert.equal(change(""),true);
assert.doesNotMatch(render(),/105%/);
state.insights.cardUsage=[];
assert.match(render(),/\$2\.00/);
state.localInsights.cardUsage[0].costUsd=null;
assert.match(render(),/Partial/);
assert.doesNotMatch(render(),/\$0\.00/);
state.workspaceId="x";
assert.doesNotMatch(render(),/Alpha|Beta|105%/);
console.log("PASS card cost scope, boundaries, overlap, source priority, median, warning and unknown prices");

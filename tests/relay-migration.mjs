import assert from "node:assert/strict";
import { heldSpace, localDetail, migrationForm } from "../ui/relay-migration.js";
import { activeRelay, relayBadge, relayBanner } from "../ui/space-relay.js";

const held = {spaceId:"x", name:"<Test>", state:"needs_confirm", channels:2, agents:1, candidateRelayIds:["home"]};
const s = { settings:{}, activeSpaceId:"x", relayMigration:{spaces:[held]},
  relayProfiles:[{id:"home",label:"Home & team",origin:"https://a.example"},{id:"other",label:"Other",origin:"https://b.example"}],
  data:{localSpaces:{spaces:[{spaceId:"x",localWsPath:"local"}],channels:[
    {spaceId:"x",channelId:"general",kind:"chat",localTaskId:"mytask"},
    {spaceId:"y",channelId:"other",localTaskId:"another"},
  ]},tasks:[{id:"mytask",title:"#chat · Local"},{id:"another",title:"#other"}]} };
const detail = localDetail(s,heldSpace(s));
assert.equal(detail.local.localWsPath,"local");
assert.deepEqual(detail.channels,[{id:"general",name:"chat",kind:"chat"}]);
assert.equal(activeRelay(s).offline,true);
const actions = () => [...relayBanner(s).matchAll(/data-act="([^"]+)"/g)].map(m=>m[1]);
for (const lang of ["en","th"]) {
  s.settings.language = lang;
  held.state = "needs_confirm";
  const html = migrationForm(s);
  assert.match(html,/&lt;Test&gt;/);
  assert.match(html,/Home &amp; team · a.example/);
  assert.doesNotMatch(html,/b.example|<Test>|selected/);
  assert.match(html,/<option value="">/);
  assert.match(html,/rp-save" disabled/);
  assert.match(html,lang==="th"?/ออฟไลน์ไว้ก่อน/:/Keep offline for now/);
  assert.deepEqual(actions(),["migration-choose"]);
  held.state="attention";
  held.reason="locked_vault";
  assert.match(relayBadge(s),/is-offline/);
  assert.deepEqual(actions(),["migration-unlock","settings-page"]);
  assert.match(relayBanner(s),lang==="th"?/ปลดล็อกพวงกุญแจ/:/Unlock keychain/);
  held.reason="missing_config";
  assert.deepEqual(actions(),["profile-add"]);
  held.reason="conflicting_invite";
  assert.deepEqual(actions(),["settings-page"]);
}
console.log("PASS migration choices, local-only channels, candidates and three recovery reasons in EN and TH");

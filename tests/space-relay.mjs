import assert from "node:assert/strict";
import { renderSpaceDialog, renderSpaceSidebar, renderSpaceStage } from "../ui/spaces.js";
import { activeRelay, boundSpaces, discoverSpaces, relayBanner, roomRelay, selectedRelay } from "../ui/space-relay.js";
import { relayState } from "../ui/sidebar.js";
import { watchList } from "../ui/sync-watch.js";

const profiles = [
  { id:"a", label:"Home <A>", origin:"https://a.example", state:"connected", spaces:[{label:"Team",localSpaceId:"local-a"}] },
  { id:"b", label:"Work", origin:"https://b.example", state:"unreachable", spaces:[{label:"Team",localSpaceId:"local-b"}], waiting:3, lastSync:10000 },
  { id:"c", label:"Test", origin:"https://c.example", state:"connected" },
];
const s = { dialog:{ type:"space-create" }, settings:{}, data:{}, relayProfiles:profiles, spacesList:boundSpaces(profiles) };
const members = { ...s, dialog:{type:"members"} };
assert.equal(roomRelay({...members,relayProfiles:[]}, "task").ready, false);
assert.equal(roomRelay({...members,relayProfiles:[profiles[0]]}, "task").profile.id, "a");
assert.equal(roomRelay(members, "task").ready, false);
members.dialog.roomRelayId = "b";
assert.equal(roomRelay(members, "task").ready, false);
members.dialog.roomRelayId = "c";
assert.equal(roomRelay(members, "task").profile.id, "c");
const hosted = roomRelay({...members,data:{teamRelayRooms:[{taskId:"task"}]}}, "task");
assert.ok(hosted.ready && !hosted.choose && !hosted.profile);
const channel = roomRelay({...members,data:{localSpaces:{channels:[{localTaskId:"task",spaceId:"local-a"}]}}}, "task");
assert.equal(channel.profile.id, "a");
assert.equal(roomRelay({...members,relayMigration:{rooms:[{taskId:"task"}]}}, "task").ready, false);
const picker = renderSpaceDialog(s);
assert.match(picker, /Choose a relay…/);
assert.match(picker, /data-id="b" disabled/);
assert.match(picker, /type="submit" disabled/);
assert.ok(picker.indexOf('data-act="profile-add"') > picker.indexOf('data-id="b"'));
assert.match(picker, /Home &lt;A&gt;/);
const pending = new Map();
const invoke = (op, {relayId}) => {
  assert.equal(op, "desktop.spaceList");
  return new Promise(resolve => pending.set(relayId, resolve));
};
const choose = id => discoverSpaces(s, id, invoke, () => {});
await choose("b");
assert.equal(pending.size, 0);
const first = choose("a"), second = choose("c");
pending.get("c")({ spaces:[{ id:"shared", name:"New" }] });
await second;
pending.get("a")({ spaces:[{ id:"shared", name:"Stale" }] });
await first;
assert.equal(selectedRelay(s).id, "c");
assert.match(renderSpaceDialog(s), /New<\/strong>/);
assert.doesNotMatch(renderSpaceDialog(s), /Stale|type="submit" disabled/);
assert.deepEqual(watchList("local-a", s.spacesList, [{id:"shared", relayId:"c"}]), [
  {spaceId:"local-a",relayId:"a"}, {spaceId:"shared",relayId:"c"}, {spaceId:"local-b",relayId:"b"},
]);
s.activeSpaceId = "local-a";
assert.match(renderSpaceSidebar(s), /https:\/\/a.example/);
assert.match(renderSpaceSidebar(s), /Locked.*data-act="settings-page"/s);
assert.equal(relayBanner(s), "");
s.relaySync = { a:{ paused:true }, c:{ unreachable:true } };
assert.equal(selectedRelay(s), undefined);
assert.equal(activeRelay(s).offline, true);
s.activeSpaceId = "local-b";
assert.match(renderSpaceSidebar(s), /Work · offline/);
assert.equal(relayState(s).label, "Work unreachable");
assert.match(relayBanner(s), /Last sync .*3 posts waiting/);
assert.deepEqual([...relayBanner(s).matchAll(/data-act="([^"]+)"/g)].map(m=>m[1]), ["profile-retry","profile-edit"]);
s.settings.language = "th";
assert.match(renderSpaceDialog(s), /เลือกรีเลย์/);
assert.match(renderSpaceSidebar(s), /ออฟไลน์/);
assert.match(relayBanner(s), /ลองอีกครั้ง.*แก้ไขรีเลย์/s);
// On restart the retired profile is returned only to the local rail.
s.settings.language = "en";
s.removedRelays = [{ ...profiles[1], state:"removed" }];
s.relayProfiles = profiles.filter(r => r.id !== "b");
s.spacesList = boundSpaces([...s.relayProfiles, ...s.removedRelays]);
assert.match(renderSpaceSidebar(s), /Work · offline/);
assert.match(renderSpaceStage(s), /Team.*Offline on this device/);
assert.match(relayBanner(s), /Relay removed/);
assert.doesNotMatch(relayBanner(s), /<button/);
assert.doesNotMatch(renderSpaceDialog(s), /b.example/);
console.log("PASS Space relay selection, stale responses, scoped watches, badge and offline banner (EN/TH), removed profile after restart");

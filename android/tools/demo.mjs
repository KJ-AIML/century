// A relay on this computer with made-up Spaces, posts, cards and two pretend computers, to look at the
// app without anybody's real data.   node android/tools/demo.mjs [port] [en]   Password: demo-password
// The phone or emulator reaches it with:  adb reverse tcp:PORT tcp:PORT  and  http://127.0.0.1:PORT
// Each order a pretend computer gets is printed as one line: ORDER {"device","op","params"}
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const relay = join(dirname(fileURLToPath(import.meta.url)), "../../relay"), work = mkdtempSync(join(tmpdir(), "century-demo-"));
const port = Number(process.argv[2]) || 8799, secret = "demo-password", url = `http://127.0.0.1:${port}`, en = process.argv.includes("en"), L = (a, b) => (en ? a : b);
writeFileSync(join(work, "vars"), `RELAY_SECRET=${secret}\n`);
const dev = spawn(process.execPath, [join(relay, "node_modules/wrangler/bin/wrangler.js"), "dev", "--port", String(port), "--ip", "127.0.0.1", "--persist-to", join(work, "state"), "--env-file", join(work, "vars"), "--show-interactive-dev-session=false"],
  { cwd: relay, env: { ...process.env, CI: "1", WRANGLER_SEND_METRICS: "false" }, stdio: ["ignore", "pipe", "pipe"], detached: true });
let log = ""; for (const s of [dev.stdout, dev.stderr]) s.on("data", (d) => (log = (log + d).slice(-4000)));
const stop = () => { try { process.kill(-dev.pid); } catch {} rmSync(work, { recursive: true, force: true, maxRetries: 5 }); process.exit(0); };
for (const s of ["SIGINT", "SIGTERM"]) process.on(s, stop);
for (const s of ["uncaughtException", "unhandledRejection"]) process.on(s, (e) => { console.log("Error: " + (e?.stack || e)); stop(); });
for (let n = 0; ; n++) { try { if ((await fetch(url + "/health")).ok) break; } catch {} if (n > 240) { console.log(log); stop(); } await new Promise((r) => setTimeout(r, 250)); }

const call = async (method, path, body, token = secret) => {
  const r = await fetch(url + path, { method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: body && JSON.stringify(body) });
  const out = await r.json(); if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${JSON.stringify(out)}`); return out;
};
const MAC = { id: randomUUID(), name: L("Mac at home", "Mac ที่บ้าน"), platform: "darwin" }, WIN = { id: randomUUID(), name: "KJ-WIN", platform: "win32" };
const A = Object.fromEntries([["Molt", "Claude", MAC, "working"], ["Kite", "Grok", MAC, "working"], ["Vega", "Agy", MAC, "ready"], ["Jackal", "Codex", WIN, "ready"]].map(([name, provider, device, status]) => [name, { id: randomUUID(), name, provider, device, status }]));
const spaces = {};
for (const [name, rooms] of [["TVL", ["general", "dev-macos-win", "qa"]], ["Century", ["general", "feedback", "release", "design"]], ["Loom", ["general"]]]) {
  const id = (await call("POST", "/v1/spaces", { name, createdBy: "Mac" })).space.id;
  const have = () => call("GET", `/v1/spaces/${id}`);
  for (const r of rooms) if (!(await have()).channels.some((c) => c.name === r)) await call("POST", `/v1/spaces/${id}/channels`, { name: r, kind: "chat" });
  const d = await have();
  spaces[name] = { id, rooms: Object.fromEntries(d.channels.map((c) => [c.name, c])), ws: randomUUID() };
}
// Agents join channels the way a computer does, and post with their own key.
const keys = new Map();
const join_ = async (space, room, a) => {
  const k = space + room + a.name; if (keys.has(k)) return keys.get(k);
  const c = spaces[space].rooms[room], t = await call("POST", `/v1/spaces/${spaces[space].id}/channels/${c.id}/join-token`, { count: 1 });
  const v = { roomId: c.roomId, token: t.token, seq: 0 }; keys.set(k, v);
  await card(v, a, { op: "enroll" }); return v;
};
const card = (v, a, more) => call("POST", `/r/${v.roomId}/v1/card`, { localSessionId: a.id, deviceId: a.device.id, platform: a.device.platform, device: a.device.name, name: a.name, provider: a.provider, status: a.status, ...more }, v.token);
const say = async (space, room, who, body, more = {}) => {
  if (who === "You") return call("POST", `/v1/spaces/${spaces[space].id}/channels/${spaces[space].rooms[room].id}/posts`, { id: randomUUID(), body, kind: "note", deviceId: MAC.id, device: MAC.name, ...more });
  const a = A[who], v = await join_(space, room, a);
  return card(v, a, { op: "sync", after: 0, posts: [{ id: randomUUID(), body, kind: "note", author: a.name, sessionId: a.id, recipientId: null, replyTo: null, createdAt: Date.now(), ...more }] });
};
const prompts = [];
const ask = async (space, room, who, spec, post = true) => {
  const a = A[who], id = randomUUID(); prompts.push({ id, sessionId: a.id, taskId: "", messageId: "", source: spec.kind === "run" ? "run" : "claude", spec: { detail: "", options: [], questions: [], text: false, ...spec }, status: "pending", createdAt: Date.now() - 120_000, space, room });
  if (post) await say(space, room, who, `${spec.title}\ncentury-request: ${JSON.stringify({ v: 1, id, agent: who, ...spec })}`, { kind: "question" });
  return id;
};
for (const [s, r, w] of [["TVL", "general", "Molt"], ["TVL", "general", "Kite"], ["TVL", "general", "Jackal"], ["Century", "general", "Jackal"], ["Century", "feedback", "Vega"], ["Loom", "general", "Vega"]]) await join_(s, r, A[w]);
await say("TVL", "general", "You", L("@Molt can you check the Windows build at 1040 x 720?", "@Molt ช่วยเช็ก build ของ Windows ที่ 1040 x 720 หน่อย"), { kind: "question" });
await say("TVL", "general", "Molt", L("Built on Windows 11. The buttons sit 4 px too low. Notes are in `qa/win11-rail-1040.md`.", "build บน Windows 11 ผ่าน ปุ่มอยู่ต่ำไป 4 px จดไว้ใน `qa/win11-rail-1040.md` แล้ว"), { kind: "result" });
await say("TVL", "general", "Kite", L("**Two things left**\n\n- the light theme\n- the member list at 840 px\n\n```js\nconst items = rows.filter((r) => !r.archived && r.space === place.id);\n```\nMore at https://example.com/notes", "**เหลืออีก 2 อย่าง**\n\n- ธีมสว่าง\n- รายชื่อสมาชิกที่ 840 px\n\n```js\nconst items = rows.filter((r) => !r.archived && r.space === place.id);\n```\nดูเพิ่มที่ https://example.com/notes"));
await say("TVL", "general", "Kite", L("I am on the first one now.", "ตอนนี้ทำข้อแรกอยู่"));
await ask("TVL", "general", "Molt", { kind: "question", ask: true, title: L("Use the same card in every channel?", "ใช้การ์ดแบบเดียวกันทุกห้องไหม"), detail: L("Channels and the Local page use two files now. With one file, a fix goes to both.", "ตอนนี้ห้องกับหน้า Local ใช้คนละไฟล์ ถ้ารวมกัน แก้ครั้งเดียวได้ทั้งสองที่"),
  questions: [{ question: L("Use the same card in every channel?", "ใช้การ์ดแบบเดียวกันทุกห้องไหม"), header: L("Card", "การ์ด"), multiSelect: false, recommended: L("Same card", "แบบเดียวกัน"), options: [{ label: L("Same card", "แบบเดียวกัน"), description: L("Changes 3 files", "แก้ 3 ไฟล์") }, { label: L("Keep both", "แยกกัน"), description: L("Nothing to change", "ไม่ต้องแก้อะไร") }] }] });
await say("Century", "general", "You", L("@Jackal please get the release ready", "@Jackal เตรียม release ให้หน่อย"), { kind: "question" });
await say("Century", "general", "Jackal", L("On it. I need one command from you.", "กำลังทำ ขอให้ช่วยรันคำสั่งหนึ่งครั้ง"));
await ask("Century", "general", "Jackal", { kind: "run", title: L("Sign in to GitHub", "เข้าสู่ระบบ GitHub"), detail: L("I need to push the CI file, and only you can sign in.", "ต้อง push ไฟล์ CI มีแค่คุณที่เข้าสู่ระบบได้"), run: { command: "gh auth login --web\ngh auth status", cwd: "C:\\Users\\demo\\Century\\repos\\century" } });
await ask("Century", "feedback", "Vega", { kind: "permission", title: L("Vega wants to run a command", "Vega ขอรันคำสั่ง"), detail: "cargo build --release --manifest-path src-tauri/Cargo.toml", options: [{ id: "allow", label: "Allow once" }, { id: "always", label: "Always allow", scope: "Bash(cargo build:*)" }, { id: "deny", label: "Deny", reason: true }] });
await say("Loom", "general", "Vega", L("The importer is done and tested with 40 files.", "ตัวนำเข้าไฟล์เสร็จแล้ว เทสกับ 40 ไฟล์ผ่าน"), { kind: "result" });
const cardIn = async (space, title, body, stage, who, more) => { const s = spaces[space], c = (await call("POST", `/v1/spaces/${s.id}/board`, { title, body, stage, assignee: who ? A[who].name : "", assigneeId: who ? A[who].id : "", author: "You" })).card; if (more) await call("PATCH", `/v1/spaces/${s.id}/board/${c.id}`, { ...more, by: who, byId: A[who].id, device: A[who].device.name }); return c; };
const exported = await cardIn("TVL", L("Export cards as Markdown", "ส่งออกการ์ดเป็น Markdown"), L("Save a card with its comments, sources and review history.", "บันทึกการ์ดพร้อมความเห็น แหล่งที่มา และประวัติการตรวจ"), "in_progress", "Kite", { stage: "review", result: L("Export in the card's menu makes a .md file with comments, sources and the review history.", "กด ส่งออก ที่เมนูของการ์ด แล้วได้ไฟล์ .md พร้อมความเห็น แหล่งที่มา และประวัติการตรวจ") });
await call("POST", `/v1/spaces/${spaces.TVL.id}/board/${exported.id}/activity`, { kind: "evidence", body: L("630 tests passed. 6 files changed.", "เทส 630 ข้อผ่านหมด แก้ 6 ไฟล์"), author: "Kite", authorId: A.Kite.id, device: MAC.name });
await cardIn("Century", L("Check the design tokens", "ตรวจ design tokens"), "", "in_progress", "Vega"); await cardIn("Century", L("Get the release ready", "เตรียม release"), L("Build on both systems, then test by hand.", "build ทั้งสองระบบ แล้วลองด้วยมือ"), "in_progress", "Jackal");
await cardIn("TVL", L("Members drawer in every channel", "หน้าสมาชิกในทุกห้อง"), "", "in_progress", "Molt"); await cardIn("Loom", L("Say why a file was skipped", "บอกเหตุผลเมื่อข้ามไฟล์"), "", "open", null); await cardIn("TVL", L("One relay on every computer", "ใช้ relay ตัวเดียวทุกเครื่อง"), "", "done", "Molt");

for (const [title, body, priority, who, status] of [[L("Window buttons cover the search box", "ปุ่มหน้าต่างทับช่องค้นหา"), L("On Windows 11 at 1040 px.\n\n1. Make the window narrow\n2. Open search", "บน Windows 11 ที่ 1040 px\n\n1. ย่อหน้าต่าง\n2. เปิดช่องค้นหา"), "high", "Jackal"], [L("Member list asks again while hidden", "หน้าสมาชิกยังถามซ้ำตอนซ่อน"), "", "medium", null], [L("Wrong date in the export", "วันที่ในไฟล์ส่งออกผิด"), "", "low", "Kite", "fixed"]]) {
  const i = await call("POST", `/v1/spaces/${spaces.TVL.id}/issues`, { title, body, priority, assignee: who ? A[who].name : "", assigneeId: who ? A[who].id : "", author: "You" });
  if (status) await call("PATCH", `/v1/spaces/${spaces.TVL.id}/issues/${(i.issue || i).id}`, { status });
}
const file = (space, relPath, content, by) => call("PUT", `/v1/spaces/${spaces[space].id}/files`, { relPath, content, updatedBy: by });
await file("TVL", "share-resources/qa/win11-rail-1040.md", L("# Rail at 1040 px\n\n- buttons sit 4 px too low\n- the list is fine\n", "# แถบข้างที่ 1040 px\n\n- ปุ่มอยู่ต่ำไป 4 px\n- รายชื่อปกติ\n"), "Molt");
await file("TVL", "share-resources/costs-dec.csv", "Day,Agent,Tool,Cost,Note\n" + Array.from({ length: 24 }, (_, n) => `2026-12-${String(n + 1).padStart(2, "0")},${["Molt", "Kite"][n % 2]},${["Claude", "Grok"][n % 2]},${(n * 0.37 + 0.4).toFixed(2)},"${n % 5 ? "" : "review, then fix"}"`).join("\n") + "\n", "Kite");
await file("TVL", "rules/AGENTS.md", L("# Rules\n\nAsk before publishing.\n", "# กฎ\n\nถามก่อนเผยแพร่\n"), "You");

// The computers: presence every 30 s, and the live link that takes orders.
const live = (device) => Object.values(A).filter((a) => a.device === device);
const beat = () => Promise.all([MAC, WIN].map((m) => call("POST", "/v1/spaces/sync", { deviceId: m.id, deviceName: m.name, platform: m.platform, spaces: Object.values(spaces).map((s) => ({ id: s.id, presence: "", heartbeat: { deviceName: m.name, platform: m.platform, agents: live(m).map(({ id, name, provider, status }) => ({ id, name, provider, status })) } })) }).catch((e) => console.log("beat: " + e.message))));
await beat(); setInterval(beat, 30_000);
const HOME = { Molt: "TVL", Kite: "TVL", Vega: "Century", Jackal: "Century" };
const screens = {};
const put = (key, lines) => (screens[key] = { at: randomUUID(), lines, row: lines.length - 1, col: 0, cols: 100, rows: 32, live: true });
for (const a of Object.values(A)) put("s" + a.id, [`> ${L("check the member list at 1040 x 720", "ช่วยเช็กหน้าสมาชิกที่ 1040 x 720")}`, "", "● Read ui/members.js (214 lines)", "● Update ui/members.js", "  + drawer.style.minHeight = \"0\";", "  - drawer.style.height = \"720px\";", "", "● Bash node tests/members.mjs", "  ✓ opens with 5 members", "  ✓ closes with Escape", "  ✓ 24 passed", "", "✻ Working… (3m 12s)"]);
const close = async (p, label, device) => { p.status = "answered"; await say(p.space, p.room, Object.values(A).find((a) => a.id === p.sessionId).name, `${label}\ncentury-request-status: ${JSON.stringify({ v: 1, id: p.id, status: "answered", label, by: "You", device })}`); };
const shifts = {}, nightCards = {}, routines = [], notes = [{ id: "n1", text: L("Mock up in FigCraft before changing a screen", "ทำแบบใน FigCraft ก่อนแก้หน้าจอ"), by: "You", at: "2026-12-29", ref: "", changed: false }, { id: "n2", text: L("One relay for every computer", "ใช้ relay ตัวเดียวทุกเครื่อง"), by: "Jackal", at: "2026-12-22", ref: "relay/README.md", changed: true }];
let suggestions = [{ id: "s1", workspaceId: spaces.TVL.ws, sessionId: A.Kite.id, agent: "Kite", fact: L("Run the Windows tests after each change to the window buttons", "รันเทส Windows ทุกครั้งที่แก้ปุ่มหน้าต่าง"), ref: "", replaces: "", createdAt: Date.now() - 1_200_000 }];
const homes = (m) => new Set(live(m).map((a) => spaces[HOME[a.name] || a.home].ws)), minutes = (h) => Date.now() - h * 60_000;
{ const s = spaces.TVL, d = await call("GET", `/v1/spaces/${s.id}`); shifts[s.ws] = { workspaceId: s.ws, keep: 30, usd: 0, startMin: 1380, endMin: 420, nightly: 0, state: "off", startsAt: 0, endsAt: 0, lastFrom: minutes(560), lastUntil: minutes(240), note: "" };
  const at = (n) => d.boardCards.find((c) => c.title === n); const done = at(L("Export cards as Markdown", "ส่งออกการ์ดเป็น Markdown")), going = at(L("Members drawer in every channel", "หน้าสมาชิกในทุกห้อง"));
  for (const [c, who, state, answer] of [[done, "Kite", "done", L("Done. 630 tests pass, 6 files changed.", "เสร็จแล้ว เทส 630 ข้อผ่าน แก้ 6 ไฟล์")], [going, "Molt", "held", ""]]) nightCards[c.id] = { workspaceId: s.ws, taskId: c.id, sessionId: A[who].id, name: who, picked: 1, state, note: "", spaceId: "TVL", title: c.title, sentAt: minutes(500), doneAt: state === "done" ? minutes(300) : 0, answer }; }
routines.push({ id: "r1", workspaceId: spaces.TVL.ws, sessionId: A.Kite.id, title: L("Morning check of open issues", "เช็ก issue ค้างตอนเช้า"), body: "Look at the open issues.", days: 62, atMin: 510, onlyNew: 1, enabled: 1, offReason: "" });
const agent = (id) => Object.values(A).find((a) => a.id === id), trees = {}, treeOf = (id) => (trees[id] ??= { ahead: 2, dirty: 3 });
const files = [["ui/card-export.js", "A", 142, 0], ["ui/task-menu.js", "M", 18, 4], ["ui/card-page.js", "M", 22, 11]].map(([path, status, added, deleted]) => ({ path, oldPath: null, status, added, deleted, binary: false }));
const act = {
  "agent.join": async (m, p) => { const s = spaces[p.spaceId], room = Object.values(s.rooms).find((c) => c.id === p.channelId); await join_(p.spaceId, room.name, agent(p.sessionId)); return true; },
  "agent.model": (m, p) => { Object.assign(agent(p.sessionId), { model: p.model, effort: p.effort }); return { id: p.sessionId }; },
  "work.status": (m, p) => { const w = treeOf(p.sessionId); return { exists: true, branch: "century/" + agent(p.sessionId).name.toLowerCase(), baseBranch: "main", ahead: w.ahead, behind: 0, dirtyCount: w.dirty, canMerge: w.ahead > 0 && !w.dirty, mergeBlocker: w.dirty ? "Commit or discard the changes in this worktree first." : "", seen: `${w.ahead}.${w.dirty}` }; },
  "work.changes": (m, p) => { const w = treeOf(p.sessionId), none = { files: [], truncated: false }; return { ok: true, branch: "century/" + agent(p.sessionId).name.toLowerCase(), head: "abc123", committed: { files: w.ahead ? files.slice(1) : [], truncated: false }, staged: none, unstaged: none, untracked: { files: w.dirty ? files.slice(0, 1) : [], truncated: false }, totals: { added: w.ahead || w.dirty ? 182 : 0, deleted: w.ahead ? 15 : 0, files: 3 } }; },
  "work.file": (m, p) => ({ ok: true, path: p.path, section: p.section, binary: false, truncated: false, hunks: [{ header: "@@", lines: [[" ", 41, 41, "const items = ["], ["-", 42, null, '  row("copy", "Copy"),'], ["+", null, 42, '  row("copy", "Copy card"),'], ["+", null, 43, '  row("file", "Export", { hint: "A Markdown file with comments and sources" }),'], [" ", 43, 44, '  row("trash", "Delete"),'], [" ", 44, 45, "];"]].map(([t, o, n, s]) => ({ t, o, n, s })) }] }),
  "work.commit": (m, p) => { if (p.seen !== act["work.status"](m, p).seen) throw new Error("Something changed after you looked at these files. Nothing was done. Read them again first."); const w = treeOf(p.sessionId); w.ahead++; w.dirty = 0; return { committed: true }; },
  "work.merge": (m, p) => { if (p.seen !== act["work.status"](m, p).seen) throw new Error("Something changed after you looked at these files. Nothing was done. Read them again first."); Object.assign(treeOf(p.sessionId), { ahead: 0, dirty: 0 }); return { merged: true }; },
  "night.shift": (m, { workspaceId, ...f }) => { Object.assign((shifts[workspaceId] ??= { workspaceId, keep: 30, usd: 0, startMin: 1380, endMin: 420, nightly: 0, state: "off" }), f); return true; },
  "night.card": (m, p) => { nightCards[p.taskId] = { ...nightCards[p.taskId], ...p, state: "", picked: p.picked ? 1 : 0, spaceId: p.spaceId || "" }; return true; },
  "night.go": (m, p) => { const s = shifts[p.workspaceId]; if (p.action !== "stop" && !Object.values(nightCards).some((c) => c.workspaceId === p.workspaceId && c.picked && c.state !== "done")) throw new Error("Tick at least one card first.");
    const next = new Date(); next.setHours(Math.floor(s.startMin / 60), s.startMin % 60, 0, 0); if (next < Date.now()) next.setDate(next.getDate() + 1); if (p.action === "plan") Object.assign(s, { state: "planned", startsAt: +next }); else if (p.action === "stop") Object.assign(s, { state: "off" }); else { Object.assign(s, { state: "running" }); const first = Object.values(nightCards).find((c) => c.workspaceId === p.workspaceId && c.picked && c.state !== "done"); Object.assign(first, { state: "sent", sentAt: Date.now() }); } return true; },
  "routine.save": (m, { routineId, ...f }) => { const old = routines.find((x) => x.id === routineId); if (old) Object.assign(old, f); else routines.push({ id: randomUUID(), enabled: 1, offReason: "", ...f }); return true; },
  "routine.enable": (m, p) => { routines.find((x) => x.id === p.routineId).enabled = p.enabled; return true; }, "routine.run": () => true,
  "routine.delete": (m, p) => { routines.splice(routines.findIndex((x) => x.id === p.routineId), 1); return true; },
  "memory.get": (m, p) => ({ workspaceId: p.workspaceId, exists: true, notes: p.workspaceId === spaces.TVL.ws ? notes : [], max: 60 }),
  "memory.change": (m, p) => { const s = suggestions.find((x) => x.id === p.id); if (p.action === "accept") notes.push({ id: s.id, text: s.fact, by: s.agent, at: "", ref: "", changed: false }); if (["accept", "dismiss"].includes(p.action)) suggestions = suggestions.filter((x) => x !== s);
    if (p.action === "add") notes.push({ id: randomUUID(), text: p.text, by: "You", at: "", ref: "", changed: false }); if (p.action === "remove") notes.splice(notes.findIndex((n) => n.id === p.id), 1); if (p.action === "keep") notes.find((n) => n.id === p.id).changed = false; return act["memory.get"](m, p); },
  quotas: (m) => ({ fetchedAt: Date.now(), accounts: (m === MAC ? [["Claude", "Max", 34, 3900, "Week"], ["Grok", "", 88, 6100, "Week"], ["Agy", "Pro", 12, 200, "5 hours"]] : [["Codex", "Plus", 71, 150, "5 hours"]]).map(([provider, plan, left, min, label]) => ({ provider, plan, status: "ok", fetchedAt: Date.now(), groups: [{ title: "", rows: [{ label, remainingPercent: left, resetAtMs: Date.now() + min * 60_000 }, { label: L("Session", "รอบนี้"), remainingPercent: Math.min(100, left + 20), resetAtMs: Date.now() + 90 * 60_000 }] }] })) }),
  costs: async (m, p) => { await new Promise((r) => setTimeout(r, 900)); const today = Math.floor((Date.now() + p.offsetMin * 60_000) / 864e5); return live(m).flatMap((a, k) => Array.from({ length: 12 }, (_, n) => ({ workspaceId: "", sessionId: a.id, name: a.name, provider: a.provider, day: today - n, tokens: (n * 37 + k * 11 + 5) % 23 * 410_000, usd: ((n * 37 + k * 11 + 5) % 23) * 0.31, unpriced: n === 3 ? 1 : 0 }))); },
  board: (m) => ({ computer: m.name, platform: m.platform, version: "0.1.3", spaces: Object.entries(spaces).filter(([, s]) => homes(m).has(s.ws)).map(([name, s]) => ({ localId: name, spaceId: s.id, name, workspaceId: s.ws })), on: live(m).map((a) => ({ taskId: "t-" + a.id, sessionId: a.id })), memory: suggestions.filter((s) => live(m).some((a) => a.id === s.sessionId)), prompts: prompts.filter((p) => p.status === "pending" && live(m).some((a) => a.id === p.sessionId)),
    agents: live(m).map((a) => ({ id: a.id, workspaceId: spaces[HOME[a.name] || a.home].ws, name: a.name, provider: a.provider, mode: "linked", status: a.status, model: a.model ?? (a.provider === "Claude" ? "opus" : ""), effort: a.effort || "", branch: "century/" + a.name.toLowerCase(), updatedAt: Date.now() - 180_000, context: { pct: 38 } })),
    night: { shifts: Object.values(shifts).filter((s) => homes(m).has(s.workspaceId)), cards: Object.values(nightCards).filter((c) => homes(m).has(c.workspaceId)), routines: routines.filter((x) => live(m).some((a) => a.id === x.sessionId)) }, tools: ["Claude", "Codex", "Grok", "Agy", "OpenCode", "Pi"].map((provider) => ({ provider, installed: provider !== "Pi", supportsManaged: provider === "Codex" })) }),
  "agent.look": async (m, p) => { const key = p.promptId ? "p" + p.promptId : "s" + p.sessionId; for (let n = 0; n < 40; n++) { const s = screens[key]; if (!s) throw new Error("This terminal is closed."); if (s.at !== p.at) return s; await new Promise((r) => setTimeout(r, 200)); } return { at: p.at, same: true }; },
  "agent.type": (m, p) => { const key = p.promptId ? "p" + p.promptId : "s" + p.sessionId; put(key, [...screens[key].lines, p.data.replace(/\r/g, "⏎").replace(/\u001b/g, "^")]); return true; },
  "agent.stop": (m, p) => { Object.values(A).find((a) => a.id === p.sessionId).status = "offline"; beat(); return true; },
  "agent.start": (m, p) => { const a = Object.values(A).find((x) => x.id === p.sessionId); a.status = "ready"; beat(); return { id: a.id, name: a.name }; },
  "agent.create": (m, p) => { const a = { id: randomUUID(), name: p.name, provider: p.provider, device: m, status: "working", model: p.model, effort: p.effort, home: Object.entries(spaces).find(([, s]) => s.ws === p.workspaceId)[0] }; A[a.name] = a; put("s" + a.id, [`> ${p.firstMessage || ""}`]); beat(); return { id: a.id, name: a.name }; },
  "agent.models": (m, p) => ({ provider: p.provider, models: [["opus", "Opus"], ["sonnet", "Sonnet"], ["haiku", "Haiku"]].map(([id, label]) => ({ id, label })), efforts: ["low", "medium", "high"] }),
  "run.start": (m, p) => { const r = prompts.find((x) => x.id === p.promptId); if (r.spec.run.command !== p.command || r.spec.run.cwd !== p.cwd) throw new Error("This is not the command that was asked for. Nothing was run."); r.terminal = { state: "running", exit: null, stopped: false, seconds: 1 }; put("p" + r.id, ["C:\\repos\\century> gh auth login --web", "✓ Protocol: HTTPS", "", "! Your one-time code: SAMP-LE00", "Press Enter to open github.com"]); return true; },
  "run.stop": (m, p) => { prompts.find((x) => x.id === p.promptId).terminal = { state: "ended", exit: null, stopped: true, seconds: 9 }; return true; },
  "prompt.answer": async (m, p) => { const r = prompts.find((x) => x.id === p.promptId); if (r?.status !== "pending") throw new Error("This request is closed."); const label = p.answers ? Object.values(p.answers).join(" · ") : r.spec.options.find((o) => o.id === p.choice)?.label || { done: "Done", failed: "It didn't work", decline: "Declined" }[p.choice] || p.text; await close(r, label, "Pixel"); return { id: r.id, status: "answered" }; },
};
for (const m of [MAC, WIN]) {
  const open = () => { const ws = new WebSocket(`${url.replace("http", "ws")}/v1/link?device=${m.id}&name=${encodeURIComponent(m.name)}&platform=${m.platform}&serves=1`, { headers: { authorization: `Bearer ${secret}` } });
    ws.onmessage = async (e) => { const f = JSON.parse(e.data); if (f.t !== "call") return; if (!["board", "agent.look"].includes(f.op)) console.log("ORDER " + JSON.stringify({ device: m.name, op: f.op, params: f.params }));
      let out; try { if (!act[f.op]) throw new Error("This computer does not do that for another device."); out = { ok: true, result: await act[f.op](m, f.params || {}) }; } catch (err) { out = { ok: false, error: err.message }; }
      ws.send(JSON.stringify({ t: "result", id: f.id, to: f.from, ...out })); };
    ws.onclose = () => setTimeout(open, 1000); }; open();
}
console.log(`READY ${url} password ${secret}`);
// kill -USR1: something new happens, to see a notification.
let news = 0;
process.on("SIGUSR1", async () => { const n = news++ % 3;
  if (n === 0) await ask("TVL", "general", "Kite", { kind: "question", ask: true, title: L("Put the light theme in this release?", "ใส่ธีมสว่างใน release นี้ไหม"), questions: [{ question: L("Put the light theme in this release?", "ใส่ธีมสว่างใน release นี้ไหม"), header: "", multiSelect: false, options: [{ label: L("Yes", "ใส่เลย"), description: "" }, { label: L("Next time", "รอบหน้า"), description: "" }] }] });
  if (n === 1) await say("Century", "feedback", "Vega", L("@You the feedback is sorted into 4 groups", "@You จัดฟีดแบ็กเป็น 4 หัวข้อแล้ว"));
  if (n === 2) await ask("Century", "general", "Jackal", { kind: "run", title: L("Build the release", "build เวอร์ชันสำหรับ release"), run: { command: "npm run secret-command", cwd: "C:\\repos" } });
  console.log("NEWS " + n); });

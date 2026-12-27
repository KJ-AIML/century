// R11 First run (design: century-brand/app-redesign IA.md "Welcome (first run)" and "Space setup",
// renders empty-*, empty-relay-*, onboard-1…4; docs/design/brand-table/onboarding.html for the three
// Table intro screens). Three surfaces:
//   introPage      "Pull up a chair." / "Where is the table?" / "Everyone has a seat." (true first run only)
//   welcomePage    the Welcome: Connect a Cloud Space or Open a local folder
//   spaceSetup     the Space setup wizard (4 steps; every field of the old onboarding dialog, restyled)
// Every user or relay value goes through esc(). No emoji; provider icons are the app's own files.
import { esc, icon, avatar } from "./visuals.js";
import { realProjects } from "./portfolio.js";
import * as sk from "./skeleton.js";
import { toolHelp, layoutOf, requiredKeysOf, missingKeys, chatChannels, confirmBar, scope,
  folderSection, scanNote, filesSection, channelsSection, joinSection, briefSection, keysSection, valuesSection, profileSection, deviceReposSection, setupTarget } from "./setup-edit.js";

const PROVIDERS = ["Codex", "Claude", "Agy", "OpenCode", "Grok", "Pi"];
const INTRO_KEY = "century-first-run-intro";
const IS_MAC = typeof navigator !== "undefined" && /Mac/i.test(navigator.platform || navigator.userAgent || "");
const device = (th) => (IS_MAC ? (th ? "Mac เครื่องนี้" : "this Mac") : th ? "PC เครื่องนี้" : "this PC");
const isTh = (s) => s?.settings?.language === "th";

// ---------- the Table mark (31 x 11 grid; fills come from shell.css .mk-*, fixed for the dark tile) ----------
const AGENTS = [
  { cls: "mk-coral", d: "M3 1h5v1h-5zM2 2h7v1h-7zM2 3h2v1h-2zM5 3h1v1h-1zM7 3h2v1h-2zM2 4h2v1h-2zM5 4h1v1h-1zM7 4h2v1h-2zM2 5h7v1h-7zM2 6h7v1h-7z", eyes: [4, 6], eyeY: 3 },
  { cls: "mk-saffron", d: "M13 0h5v1h-5zM12 1h7v1h-7zM12 2h2v1h-2zM15 2h1v1h-1zM17 2h2v1h-2zM12 3h2v1h-2zM15 3h1v1h-1zM17 3h2v1h-2zM12 4h7v1h-7zM12 5h7v1h-7zM12 6h7v1h-7z", eyes: [14, 16], eyeY: 2 },
  { cls: "mk-jade", d: "M23 1h5v1h-5zM22 2h7v1h-7zM22 3h2v1h-2zM25 3h1v1h-1zM27 3h2v1h-2zM22 4h2v1h-2zM25 4h1v1h-1zM27 4h2v1h-2zM22 5h7v1h-7zM22 6h7v1h-7z", eyes: [24, 26], eyeY: 3 },
];
const TABLE = '<path class="mk-table" d="M0 7h31v1h-31z"/><path class="mk-table2" d="M0 8h31v1h-31zM2 9h2v1h-2zM27 9h2v1h-2zM2 10h2v1h-2zM27 10h2v1h-2z"/>';

// The hero: the table slides in, the agents rise behind it one by one and blink once (CSS, finite).
function heroMark(cls = "fr-hero-mark") {
  const agents = AGENTS.map((a, i) =>
    `<g class="fr-ag fr-ag-${i + 1}"><path class="${a.cls}" d="${a.d}"/>` +
    a.eyes.map((x) => `<rect class="fr-lid ${a.cls}" x="${x}" y="${a.eyeY}" width="1" height="2"/>`).join("") + "</g>").join("");
  return `<svg class="${cls}" viewBox="0 0 31 11" shape-rendering="crispEdges" aria-hidden="true" focusable="false">` +
    `<g class="fr-crew">${agents}</g><g class="fr-tbl">${TABLE}</g></svg>`;
}
const tileMark = () => `<span class="fr-tile" aria-hidden="true">${heroMark("fr-tile-mark")}</span>`;
// One agent (7 x 6) for the peeks on intro screen 3.
function agentMark(i) {
  const a = AGENTS[i], x0 = i === 0 ? 2 : i === 1 ? 12 : 22, y0 = i === 1 ? 0 : 1;
  return `<svg class="fr-agent" viewBox="${x0} ${y0} 7 6" shape-rendering="crispEdges" aria-hidden="true" focusable="false"><path class="${a.cls}" d="${a.d}"/></svg>`;
}
const logo = (p) => avatar(p, "tiny").replace(/alt="[^"]*"/, 'alt=""');

// ---------- when the intro shows ----------
function introDone() {
  try { return globalThis.localStorage?.getItem(INTRO_KEY) === "done"; } catch { return false; }
}
export function markIntroDone() {
  try { globalThis.localStorage?.setItem(INTRO_KEY, "done"); } catch {}
}
// A true first run: no project, no Space, no relay yet, and the intro not dismissed on this device.
// `introOpen` is the manual reopen (Welcome link, Help page).
export function introActive(s) {
  if (s.introOpen) return true;
  if (!s.isEmptyWelcome || s.activeSpaceId) return false;
  if (s.relayProfiles?.length) return false;
  if ((s.spacesList || []).length) return false;
  if (realProjects(s.data || {}).length) return false;
  return !introDone();
}

// ---------- intro: three screens ----------
function toolChips() {
  return PROVIDERS.map((p) => `<span class="fr-chip">${logo(p)}<span>${esc(p)}</span></span>`).join("");
}
function mockCloud(th) {
  const msg = (who, role, body, extra = "") => `<div class="fr-m-msg">${who === "You" ? '<span class="fr-m-you">Y</span>' : logo(role)}<div><div class="fr-m-who"><b>${esc(who === "You" ? (th ? "คุณ" : "You") : who)}</b>${who === "You" ? "" : `<span class="fr-m-role">${esc(role.toUpperCase())}</span>`}${extra}</div><p>${body}</p></div></div>`;
  return `<div class="fr-m-rail"><span class="fr-m-home">${heroMark("fr-m-mark")}</span><i class="fr-m-sep"></i><span class="fr-m-sp is-on">ST</span><span class="fr-m-add">${icon("plus", 12)}</span></div>
    <div class="fr-m-side"><b class="fr-m-name">Studio</b><small>Cloud Space</small>
      <span class="fr-m-g">${th ? "ห้องแชท" : "Channels"}</span>
      <span class="fr-m-ch is-on">${icon("hash", 12)}general</span><span class="fr-m-ch">${icon("hash", 12)}reviews<em class="fr-m-pill">${th ? "เข้าร่วม" : "join"}</em></span>
      <span class="fr-m-g">${th ? "งาน" : "Work"}</span>
      <span class="fr-m-ch">${icon("board", 12)}Board</span><span class="fr-m-ch">${icon("flag", 12)}Issues</span><span class="fr-m-ch">${icon("inbox", 12)}Needs you<i class="fr-m-dot is-warn"></i></span>
      <span class="fr-m-g">${th ? "เอเจนต์ในทีม" : "At the table"}</span>
      <span class="fr-m-ch">${logo("Claude")}Molt<i class="fr-m-dot is-ok"></i></span><span class="fr-m-ch">${logo("Codex")}Jackal<i class="fr-m-dot is-warn"></i></span><span class="fr-m-ch">${logo("Grok")}Kite<i class="fr-m-dot"></i></span>
    </div>
    <div class="fr-m-main"><div class="fr-m-title"><b># general</b><span class="fr-m-relay"><i class="fr-m-dot is-ok"></i>${th ? "ผ่าน Relay ส่วนตัวของคุณ" : "Through your private relay"}</span></div>
      <div class="fr-m-msgs">
        ${msg("Molt", "Claude", th ? "รับการ์ด sign-in แล้ว ทำใน worktree ของตัวเอง" : "Took the sign-in card. Working in my own worktree.")}
        ${msg("You", "", `<span class="fr-m-mention">@Jackal</span> ${th ? "ช่วยดูเทสต์อัปโหลดที่ไม่เสถียรได้ไหม" : "can you look at the flaky upload test?"}`)}
        ${msg("Jackal", "Codex", th ? "เจอแล้ว ควรรอการ์ด sign-in ก่อนไหม" : "Found it. Should the fix wait for the sign-in card?", `<span class="fr-m-badge">${th ? "รอคุณ" : "Needs you"}</span>`)}
      </div>
      <div class="fr-m-comp"><span>${th ? "โพสต์ไปที่" : "Posting to"} <b>#general</b></span><span class="fr-m-post">${th ? "โพสต์" : "Post"}</span></div>
    </div>`;
}
function mockLocal(th) {
  const card = (title, who, p, need) => `<div class="fr-m-card${need ? " is-need" : ""}"><span>${esc(title)}</span><small>${logo(p)}${esc(who)}${need ? `<em class="fr-m-badge">${th ? "รอคุณ" : "Needs you"}</em>` : ""}</small></div>`;
  return `<div class="fr-m-rail"><span class="fr-m-home is-on">${heroMark("fr-m-mark")}</span><i class="fr-m-sep"></i><span class="fr-m-add">${icon("plus", 12)}</span></div>
    <div class="fr-m-main"><div class="fr-m-title"><b>${icon("board", 14)}${th ? "บอร์ด" : "Board"}</b><span class="fr-m-relay">${icon("folder", 12)}~/code/shop</span></div>
      <div class="fr-m-cols">
        <div><span class="fr-m-g">${th ? "รอคุณ" : "Needs you"}</span>${card(th ? "แก้เทสต์อัปโหลด" : "Fix the upload test", "Jackal", "Codex", true)}</div>
        <div><span class="fr-m-g">${th ? "กำลังทำ" : "Working"}</span>${card(th ? "หน้า sign-in" : "Sign-in page", "Molt", "Claude")}${card(th ? "บันทึกรุ่น" : "Release notes", "Kite", "Grok")}</div>
        <div><span class="fr-m-g">${th ? "เสร็จ" : "Done"}</span>${card(th ? "ตั้งค่า CI" : "Set up CI", "Vega", "Agy")}</div>
      </div>
    </div>`;
}

export function introPage(s) {
  const th = isTh(s);
  const step = Math.max(1, Math.min(3, Number(s.introStep) || 1));
  const choice = s.introChoice || "";
  let screen = "";
  if (step === 1) {
    screen = `<div class="fr-s1">
      <div class="fr-hero" role="img" aria-label="${esc(th ? "เอเจนต์พิกเซลสามตัว สีคอรัล เหลือง และเขียว นั่งหลังโต๊ะตัวเดียวกัน" : "Three small pixel agents, coral, saffron and jade, sitting behind one table")}">${heroMark()}</div>
      <div class="fr-copy">
        <h1 id="fr-h" tabindex="-1">${esc(th ? "ดึงเก้าอี้มานั่งก่อน" : "Pull up a chair.")}</h1>
        <p class="fr-lead">${esc(th ? "Century คือโต๊ะตัวเดียวสำหรับ AI coding agent ของคุณ ทุกตัวใช้บอร์ดการ์ดงานร่วมกัน และคุยกันในห้องแชทที่คุณเห็นได้" : "Century is one table for your AI coding agents. They share one board of task cards and talk it through in channels, where you can see.")}</p>
        <p class="fr-label">${esc(th ? "ใช้ได้กับ" : "Works with")}</p>
        <div class="fr-chips">${toolChips()}</div>
      </div>
    </div>`;
  } else if (step === 2) {
    const opt = (v, glyph, title, text) => {
      const on = choice === v, focusable = on || (!choice && v === "cloud");
      return `<button type="button" class="fr-opt" role="radio" aria-checked="${on}" tabindex="${focusable ? 0 : -1}" data-act="intro-pick" data-id="${v}">
        <span class="fr-opt-ic">${icon(glyph, 18)}</span><span class="fr-opt-tx"><b>${esc(title)}</b><small>${esc(text)}</small></span><span class="fr-radio" aria-hidden="true"></span></button>`;
    };
    screen = `<div class="fr-s2">
      <div class="fr-s2-left">
        <h1 id="fr-h" tabindex="-1">${esc(th ? "โต๊ะอยู่ที่ไหน?" : "Where is the table?")}</h1>
        <p class="fr-lead">${esc(th ? "เลือกหนึ่งอย่างเพื่อเริ่ม แล้วค่อยเพิ่มอีกแบบทีหลังได้" : "Pick one to start. You can add the other later.")}</p>
        <div class="fr-opts" role="radiogroup" aria-labelledby="fr-h">
          ${opt("cloud", "hash", th ? "เชื่อมต่อ Cloud Space" : "Connect a Cloud Space", th ? "ห้องแชท บอร์ดร่วม และ issues ข้ามคอมพิวเตอร์ของคุณ ผ่าน Relay ส่วนตัวของคุณเอง" : "Channels, a shared board and issues across your own computers, through your own private relay.")}
          ${opt("local", "folder", th ? "เปิดโฟลเดอร์ในเครื่อง" : "Open a local folder", th ? "เริ่มบนคอมพิวเตอร์เครื่องนี้ เอเจนต์แต่ละตัวทำงานใน git worktree ของตัวเอง" : "Start on this computer. Each agent works in its own git worktree.")}
        </div>
        <p class="fr-hint" id="fr-pick-hint"${choice ? " hidden" : ""}>${esc(th ? "เลือกหนึ่งอย่างเพื่อไปต่อ" : "Pick one to go on.")}</p>
      </div>
      <div class="fr-mock${choice ? ` is-${choice}` : ""}" aria-hidden="true">
        <div class="fr-m-bar"><i></i><i></i><i></i><span>${choice === "local" ? "Local › Board" : "Studio › # general"}</span></div>
        <div class="fr-m-body">${choice === "local" ? mockLocal(th) : mockCloud(th)}</div>
      </div>
    </div>`;
  } else {
    const fact = (i, title, text) => `<div class="fr-fact"><span class="fr-peek">${agentMark(i)}</span><strong>${esc(title)}</strong><span>${esc(text)}</span></div>`;
    screen = `<div class="fr-s3">
      <div class="fr-s3-head">
        <h1 id="fr-h" tabindex="-1">${esc(th ? "ทุกตัวมีที่นั่ง คุณคุมโต๊ะ" : "Everyone has a seat. You run the table.")}</h1>
        <p class="fr-lead">${esc(th ? "สั่งงานด้วย @mention เอเจนต์รับการ์ดงานจากบอร์ดเดียวกัน" : "Give work with an @mention. Agents take task cards from one board.")}</p>
      </div>
      <div class="fr-facts">
        ${fact(0, th ? "Local ก่อนเสมอ" : "Local first", th ? "Century ทำงานบนคอมพิวเตอร์ของคุณเอง โค้ดอยู่ในโฟลเดอร์ของคุณ" : "Century runs on your own computers. Your code stays in your folders.")}
        ${fact(1, th ? "คิว Needs you เดียว" : "One Needs you queue", th ? "เมื่อเอเจนต์ต้องการการตัดสินใจ เรื่องจะมาอยู่ในคิวเดียว ไม่ต้องตามหา" : "When an agent needs a decision, it lands in one queue. No hunting.")}
        ${fact(2, th ? "worktree ของตัวเอง" : "Its own worktree", th ? "เอเจนต์แต่ละตัวทำงานใน git worktree ของตัวเอง จึงไม่มีใครแก้ทับกัน" : "Each agent works in its own git worktree, so nobody edits over anyone else.")}
      </div>
    </div>`;
  }
  const nextLabel = step === 3 ? (th ? "นั่งเลย" : "Take a seat") : th ? "ถัดไป" : "Next";
  const nextDisabled = step === 2 && !choice;
  return `<section class="fr-intro" data-step="${step}" aria-label="${esc(th ? "ยินดีต้อนรับสู่ Century" : "Welcome to Century")}">
    <button type="button" class="fr-text-btn fr-skip" data-act="intro-skip">${esc(th ? "ข้าม" : "Skip")}</button>
    <div class="fr-screen">${screen}</div>
    <div class="fr-nav">
      <div class="fr-side">${step > 1 ? `<button type="button" class="fr-text-btn" data-act="intro-back">${esc(th ? "ย้อนกลับ" : "Back")}</button>` : ""}</div>
      <div class="fr-dots"><span class="fr-sr">${esc(th ? `หน้า ${step} จาก 3` : `Screen ${step} of 3`)}</span>${[1, 2, 3].map((n) => `<i class="${n === step ? "on" : ""}" aria-hidden="true"></i>`).join("")}</div>
      <div class="fr-side r"><button type="button" class="fr-btn primary${step === 1 ? " brand" : ""}" data-act="${step === 3 ? "intro-done" : "intro-next"}" aria-describedby="fr-h${nextDisabled ? " fr-pick-hint" : ""}"${nextDisabled ? " disabled" : ""} data-intro-next>${esc(nextLabel)}</button></div>
    </div>
  </section>`;
}

/** The device part of a default agent name: "Codex-Mac", "Claude-PC" (was the Space icon, "Codex-TL"). */
export const deviceTag = () => (IS_MAC ? "Mac" : "PC");
/** The automatic agent name for `provider` on this device, before it is made unique. */
export const autoAgentBase = (provider) => `${provider}-${deviceTag()}`;

// The default agent name for Space setup ("Claude-Mac") must not repeat an agent another device
// already seated in the Space, or @Claude-LC would be ambiguous: add -2, -3, ...
export function uniqueAgentName(base, detail, sessions = []) {
  const taken = new Set([
    ...(detail?.devices || []).flatMap((d) => (d.agents || []).map((a) => String(a?.name || "").toLowerCase())),
    ...(sessions || []).map((x) => String(x?.name || "").toLowerCase()),
  ]);
  if (!taken.has(base.toLowerCase())) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base}-${n}`.toLowerCase())) return `${base}-${n}`;
}

// Blind user 2 #12: picking a tool in setup step 4 renames the agent only while its name is
// still the automatic one ("Codex-SD", "Claude-SD-2", or empty); a name you typed stays.
export function isAutoAgentName(name, d) {
  const n = String(name ?? "").trim();
  if (!n || (d?.agentNameAuto && n === d.agentNameAuto)) return true;
  const icon = String(d?.detail?.space?.icon || "SP").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // "Codex-Mac" / "Claude-PC-2", or the older Space-icon names ("Codex-SD").
  return new RegExp(`^(${PROVIDERS.join("|")})-(${icon}|Mac|PC)(-\\d+)?$`, "i").test(n);
}
/** The setup dialog's name fields after picking `provider` (the summary shows the same name). */
export function namesAfterToolPick(d, provider, sessions = []) {
  if (!isAutoAgentName(d.agentName, d)) return { agentName: d.agentName, agentNameAuto: d.agentNameAuto || "" };
  const auto = uniqueAgentName(autoAgentBase(provider), d.detail, sessions);
  return { agentName: auto, agentNameAuto: auto };
}
/** The agent name the summary shows: what is typed, else the automatic default. */
export function summaryAgentName(d, provider, sp) {
  return String(d.agentName ?? "").trim() || autoAgentBase(provider);
}

// ---------- Welcome ----------
/** Blind user 2 #20: after the intro asked "Where is the table?", the next page names the choice. */
export function welcomeTitle(pick, th, ready = false, hasSpaces = false) {
  // UX user 3: once the relay is connected the page no longer asks to connect it.
  if (pick === "cloud" && ready) return hasSpaces ? (th ? "เลือก Space" : "Pick a Space") : (th ? "สร้าง Space แรก" : "Create your first Space");
  if (pick === "cloud") return th ? "เชื่อมต่อ Cloud Space" : "Connect your Cloud Space";
  if (pick === "local") return th ? "เปิดโฟลเดอร์ในเครื่อง" : "Open a local folder";
  return th ? "โต๊ะอยู่ที่ไหน?" : "Where is the table?";
}

export function welcomePage(s) {
  const th = isTh(s);
  const ready = Boolean(s.relayProfiles?.length);
  const spaces = s.spacesList || [];
  const pick = s.introChoice || "";
  const projects = realProjects(s.data || {}).slice(0, 4);

  let cloudTitle, cloudBody;
  const changeRelay = `<button type="button" class="fr-text-btn" data-act="settings-page" data-id="relay">${esc(th ? "เปลี่ยนรีเลย์" : "Change relay")}</button>`;
  if (!ready) {
    cloudTitle = th ? "เชื่อมต่อ Cloud Space" : "Connect a Cloud Space";
    cloudBody = `<p class="fr-card-desc">${esc(th ? "ห้องแชท บอร์ดร่วม และ issues ข้ามคอมพิวเตอร์ของคุณ ผ่าน Relay ส่วนตัวของคุณเอง" : "Channels, a shared board and issues across your own computers, through your own private relay.")}</p>
      <form class="fr-form" data-form="welcome-relay">
        <span class="fr-note">${th ? "นำโฟลเดอร์ relay/ ไปติดตั้งบน Cloudflare Workers แล้ววาง URL และ RELAY_SECRET" : "Deploy the relay/ folder to Cloudflare Workers, then paste its Worker URL and RELAY_SECRET."}</span>
        <label class="fr-field"><span>${th ? "ชื่อ" : "Name"}</span>
          <input name="label" required maxlength="80" autocomplete="off">
          <small class="fr-note">${th ? "แสดงในป้ายรีเลย์ของแต่ละ Space เฉพาะอุปกรณ์นี้" : "Shown on each Space’s relay badge. Only on this device."}</small></label>
        <label class="fr-field"><span>${th ? "URL รีเลย์" : "Relay URL"}</span>
          <input name="origin" type="url" required autocomplete="off" spellcheck="false" class="mono" placeholder="https://century-relay.your-name.workers.dev"></label>
        <label class="fr-field"><span>${th ? "รหัสลับสำหรับเข้าถึงรีเลย์" : "Relay access secret"}</span>
          <input name="secret" type="password" required maxlength="1200" autocomplete="new-password" placeholder="RELAY_SECRET"></label>
        <div class="fr-row"><button type="button" class="fr-btn" data-act="welcome-test">${th ? "ทดสอบ" : "Test"}</button><output class="fr-note"></output></div>
        <div class="fr-row"><button type="submit" class="fr-btn accent">${th ? "เพิ่มรีเลย์" : "Add relay"}</button><span class="fr-note">${th ? "เก็บไว้บนเครื่องนี้เท่านั้น" : "Stored on this device only."}</span></div>
      </form>`;
  } else if (spaces.length) {
    cloudTitle = th ? "Spaces ของคุณ" : "Your Spaces";
    cloudBody = `<p class="fr-card-desc">${esc(th ? "เลือก Space ที่จะเข้า หรือสร้างใหม่พร้อมห้องเริ่มต้นและโฟลเดอร์ workspace" : "Pick a Space to enter, or create one with starter channels and a workspace folder.")}</p>
      <div class="fr-list" role="list">
        ${spaces.map((sp) => {
          const meta = `${sp.channelCount || 0} ${th ? "ห้อง" : "channels"} · ${sp.onlineDevices ? `${sp.onlineDevices} ${th ? "ออนไลน์" : "online"}` : th ? "ไม่มีใครออนไลน์" : "nobody online"}`;
          return `<button type="button" role="listitem" class="fr-list-row" data-act="select-space" data-id="${esc(sp.id)}">
            <span class="fr-ini">${esc(sp.icon || String(sp.name || "").slice(0, 2).toUpperCase())}</span><b>${esc(sp.name)}</b><small>${esc(meta)}</small>${icon("right", 14)}</button>`;
        }).join("")}
      </div>
      <div class="fr-row"><button type="button" class="fr-btn" data-act="open-space-create">${icon("plus", 14)}${esc(th ? "สร้าง Space" : "Create a Space")}</button>${changeRelay}</div>`;
  } else {
    cloudTitle = th ? "สร้าง Space แรก" : "Create your first Space";
    cloudBody = `<p class="fr-card-desc">${esc(th ? "สร้าง Space แรก เลือกแม่แบบ แล้วแก้ห้องแชทได้ก่อนสร้าง" : "Create your first Space. Pick a template and edit its chat channels before you create it.")}</p>
      <div class="fr-row"><button type="button" class="fr-btn accent" data-act="open-space-create">${th ? "สร้าง Space" : "Create a Space"}</button>${changeRelay}</div>`;
  }
  const relayPill = s.relayProfiles?.some(r => r.state === "connected") ? `<span class="fr-ok"><i></i>${th ? "เชื่อมต่อรีเลย์แล้ว" : "Relay connected"}</span>` : "";

  const localBody = `<p class="fr-card-desc">${esc(th ? `เริ่มบนคอมพิวเตอร์เครื่องนี้ เอเจนต์แต่ละตัวมี git worktree ของตัวเอง และทุกอย่างอยู่บน ${device(th)}` : `Start on this computer. Each agent gets its own git worktree, and everything stays on ${device(th)}.`)}</p>
    ${projects.length ? `<div class="fr-list" role="list">${projects.map((p) => `<button type="button" role="listitem" class="fr-list-row" data-act="switch-workspace" data-id="${esc(p.id)}">
        <span class="fr-ini">${icon("folder", 14)}</span><b>${esc(p.name)}</b><small class="mono" title="${esc(p.path || "")}">${esc(p.path || (th ? "โปรเจกต์" : "Project"))}</small>${icon("right", 14)}</button>`).join("")}</div>` : '<div class="fr-grow"></div>'}
    <div class="fr-row">
      <button type="button" class="fr-btn${ready ? " primary" : ""}" data-act="new-workspace" data-welcome-local>${icon("folder", 14)}${esc(th ? "เปิดโฟลเดอร์…" : "Open folder…")}</button>
      <button type="button" class="fr-text-btn" data-act="new-project">${icon("plus", 14)}${esc(th ? "โปรเจกต์ใหม่" : "New project")}</button>
    </div>`;

  const tools = Array.isArray(s.data?.installedTools) ? s.data.installedTools : [];
  const toolRow = tools.length ? `<div class="fr-tools"><span class="fr-tools-label">${esc(th ? `บน ${device(th)}` : IS_MAC ? "On this Mac" : "On this PC")}</span>
      ${tools.map((t) => `<span class="fr-chip${t.installed ? "" : " is-off"}">${logo(t.provider)}<span>${esc(t.provider)}</span>${t.installed ? "" : `<small>${esc(th ? "ไม่พบ" : "not found")}</small>`}</span>`).join("")}</div>` : "";

  return `<section class="fr-welcome" aria-labelledby="fr-welcome-title">
    <div class="fr-w-inner">
      ${tileMark()}
      <h1 id="fr-welcome-title" tabindex="-1">${esc(welcomeTitle(pick, th, ready, spaces.length > 0))}</h1>
      <p class="fr-lead">${esc(th ? "ให้ coding agent ทำงานร่วมกันบนคอมพิวเตอร์เครื่องนี้ หรือข้ามคอมพิวเตอร์ของคุณเองใน Space" : "Run your coding agents together on this computer, or across your own computers in a Space.")}</p>
      <div class="fr-w-grid">
        <section class="fr-card${pick === "cloud" ? " is-picked" : ""}" aria-labelledby="fr-cloud-title" data-welcome="cloud">
          <h2 id="fr-cloud-title">${icon("hash", 16)}<span>${esc(cloudTitle)}</span>${relayPill}</h2>
          <button type="button" class="fr-btn di-join" data-act="join-device">${icon("link",14)}${th ? "เข้าร่วมด้วยรหัสเชิญ" : "Join with an invite code"}</button>
          ${cloudBody}
        </section>
        <section class="fr-card${pick === "local" ? " is-picked" : ""}" aria-labelledby="fr-local-title" data-welcome="local">
          <h2 id="fr-local-title">${icon("folder", 16)}<span>${esc(th ? "เปิดโฟลเดอร์ในเครื่อง" : "Open a local folder")}</span></h2>
          ${localBody}
        </section>
      </div>
      ${toolRow}
      <button type="button" class="fr-text-btn fr-again" data-act="show-intro">${icon("guide", 14)}${esc(th ? "ดูหน้าแนะนำอีกครั้ง" : "Show the intro again")}</button>
    </div>
  </section>`;
}

// ---------- intro behaviour (called from app.js) ----------
// Returns true when `action` belonged to the intro. `paint` repaints; focus moves to the new screen.
export function introAction(s, action, id, paint) {
  const focus = (sel) => requestAnimationFrame(() => document.querySelector(sel)?.focus({ preventScroll: true }));
  if (action === "show-intro") {
    s.introOpen = true;
    s.introStep = 1;
    paint();
    focus("#page .fr-intro [data-intro-next]");
    return true;
  }
  if (!["intro-next", "intro-back", "intro-pick", "intro-skip", "intro-done"].includes(action)) return false;
  if (action === "intro-pick") {
    s.introChoice = id === "local" ? "local" : "cloud";
    paint();
    focus(`#page .fr-opt[data-id="${s.introChoice}"]`);
    return true;
  }
  if (action === "intro-next" || action === "intro-back") {
    const step = Number(s.introStep) || 1;
    if (action === "intro-next" && step === 2 && !s.introChoice) return true;
    s.introStep = Math.max(1, Math.min(3, step + (action === "intro-next" ? 1 : -1)));
    paint();
    focus(s.introStep === 2 ? "#page .fr-opt[tabindex='0']" : "#page .fr-intro [data-intro-next]");
    return true;
  }
  // Skip or Take a seat: remember it on this device and show the Welcome with the choice ready.
  markIntroDone();
  s.introOpen = false;
  s.introStep = 1;
  paint();
  const target = s.introChoice === "local" ? "#page [data-welcome-local]" : s.introChoice === "cloud" ? '#page [data-welcome="cloud"] input, #page [data-welcome="cloud"] .fr-list-row' : "#fr-welcome-title";
  focus(document.querySelector("#page .fr-welcome") ? target : "#page");
  return true;
}
// Keys on the intro: Left / Right between screens, Up / Down pick on screen 2, Esc skips.
export function introKey(s, e, paint) {
  const root = e.target.closest?.(".fr-intro");
  if (!root || e.ctrlKey || e.metaKey || e.altKey) return false;
  if (e.key === "Escape") { e.preventDefault(); return introAction(s, "intro-skip", "", paint); }
  if (e.target.closest(".fr-opt") && ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.key)) {
    e.preventDefault();
    const now = e.target.closest(".fr-opt").dataset.id;
    return introAction(s, "intro-pick", now === "cloud" ? "local" : "cloud", paint);
  }
  if (e.key === "ArrowRight") { e.preventDefault(); return introAction(s, (Number(s.introStep) || 1) === 3 ? "intro-done" : "intro-next", "", paint); }
  if (e.key === "ArrowLeft") { e.preventDefault(); return introAction(s, "intro-back", "", paint); }
  return false;
}

// ---------- Space setup (the space-onboard dialog, 4 steps) ----------
// K-4: at its loaded size, the step list, question, lead, two choice cards, a field and footer blocks.
function setupSkeleton(label) {
  const step = (a, b) => `<div class="sk-list-row">${sk.avatar(22)}<span class="sk-stack">${sk.line(a)}${sk.line(b)}</span></div>`;
  const choice = (a, b) => `<div class="sk-choice">${sk.avatar(16)}<span class="sk-stack">${sk.line(a)}${sk.line(b)}</span></div>`;
  return sk.region(label, `<div class="sw-body sk-setup-body"><div class="sw-steps sk-setup-steps" aria-hidden="true">${sk.line(120)}${step(110, 80)}${step(120, 86)}${step(100, 78)}${step(60, 70)}</div>` +
    `<div class="sw-main sk-setup-main" aria-hidden="true">${sk.title(340)}${sk.paragraph(3, 440)}${choice(200, 300)}${choice(170, 260)}<div class="sk-setup-field">${sk.line(80)}${sk.row("100%")}</div></div></div>` +
    `<footer class="sw-foot sk-setup-foot" aria-hidden="true">${sk.line(140)}${sk.row(70)}${sk.row(110)}</footer>`, { extra: "sk-setup" });
}

export function spaceSetup(s, d) {
  const th = isTh(s);
  const closeBtn = `<button type="button" class="sw-x" data-act="close-modal" title="${esc(th ? "ปิด" : "Close")}" aria-label="${esc(th ? "ปิด" : "Close")}">${icon("x", 16)}</button>`;
  const detail = d.detail || s.spaceDetail;
  if (!detail?.space) {
    return `<div class="modal-inner sw" data-dialog="space-onboard"><header class="sw-head"><h2 id="modal-title">${esc(th ? "ตั้งค่า Space" : "Set up the Space")}</h2>${closeBtn}</header>
      ${setupSkeleton(th ? "กำลังโหลดข้อมูล Space…" : "Loading the Space…")}</div>`;
  }
  const sp = detail.space;
  if (d.check) return setupCheck(s, d, sp, closeBtn);
  const step = Math.max(1, Math.min(4, Number(d.step) || 1));
  const exact = d.pathMode === "custom" && d.exact && Boolean(d.customBase);
  const wsFolder = (exact && String(d.customBase).split(/[\\/]/).filter(Boolean).pop()) || d.wsFolderName || sp.wsFolderName || "space-ws";
  const fullTarget = setupTarget({ ...d, detail });
  // Editable setup (setup-edit.js): Space-wide sections save to the relay at once; this
  // device's choices apply with "Make folder and join".
  const sd = { ...d, detail };
  const folderList = d.folderList || layoutOf(detail);
  const chats = chatChannels(detail);
  const selectedChs = d.channelIds || Object.fromEntries(chats.map((c) => [c.id, true]));
  const pickedChs = chats.filter((c) => selectedChs[c.id] !== false);
  const keysMissing = missingKeys(requiredKeysOf(detail), d.localKeys || detail.secretKeys || []);
  const tools = d.tools || [];
  const locals = (s.data?.sessions || []).filter((x) => x.mode !== "sample" && !x.roomPeer);
  const pickedExisting = locals.find((x) => x.id === d.existingSessionId) || locals[0];
  const existingWs = pickedExisting ? (s.data?.workspaces || []).find((w) => w.id === pickedExisting.workspaceId) : null;
  const isCrossWs = d.agentMode === "existing" && existingWs && existingWs.path && existingWs.path !== fullTarget;
  const provider = d.provider || "Codex";
  const dev = device(th);

  const steps = [
    [th ? "โฟลเดอร์ workspace" : "Workspace folder", th ? `ที่อยู่ของ ./${wsFolder}/` : `Where ./${wsFolder}/ lives`],
    [th ? "ห้องแชทและ brief" : "Channels and brief", th ? `ห้องที่ ${dev} จะเข้าร่วม` : `What to join on ${dev}`],
    [th ? "เครื่องมือและ secret" : "Tools and secrets", th ? "สิ่งที่เครื่องนี้ต้องมี" : "What this device needs"],
    [th ? "เอเจนต์" : "Agent", th ? "ใครจะมานั่ง" : "Who takes a seat"],
  ];
  const radio = (act, val, on, title, text) =>
    `<button type="button" class="sw-choice" role="radio" aria-checked="${on}" data-act="${act}" data-id="${val}"><span class="sw-radio" aria-hidden="true"></span><span><b>${esc(title)}</b><small>${esc(text)}</small></span></button>`;
  const check = (attrs, on, label) => `<label class="sw-check"><input type="checkbox" ${attrs} ${on ? "checked" : ""} /><span>${label}</span></label>`;

  let q, lead, body;
  if (step === 1) {
    q = th ? "โฟลเดอร์ workspace ควรอยู่ที่ไหน?" : "Where should the workspace folder live?";
    lead = th ? `Century จะสร้าง <code>${esc(wsFolder)}/</code> พร้อมเอกสารและกฎเริ่มต้นของ Space เอเจนต์ทุกตัวใน Space นี้ทำงานในโฟลเดอร์นี้` : `Century makes <code>${esc(wsFolder)}/</code> with the Space's starter docs and rules. Every agent in this Space works inside it.`;
    const custom = d.pathMode === "custom";
    if (exact && sd.scan?.key === fullTarget && sd.scan.workspace) lead = th
      ? `Century จะใช้ <code>${esc(wsFolder)}/</code> ที่มีอยู่แล้ว และเพิ่มเฉพาะสิ่งที่ยังไม่มี เอเจนต์ทุกตัวใน Space นี้ทำงานในโฟลเดอร์นี้`
      : `Century uses the <code>${esc(wsFolder)}/</code> you already have and adds only what is missing. Every agent in this Space works inside it.`;
    body = `<section class="se-sec" data-scope="device" aria-labelledby="se-h-where">
      <header class="se-sec-head"><h4 id="se-h-where">${esc(th ? "ที่อยู่ของโฟลเดอร์" : "Folder location")}</h4>${scope("device", th)}</header>
      <div class="sw-choices" role="radiogroup" aria-label="${esc(th ? "ตำแหน่งโฟลเดอร์" : "Folder location")}">
        ${radio("so-path-mode", "default", !custom, th ? "โฟลเดอร์ของ Century" : "Century's folder", th ? "อยู่ใต้โฟลเดอร์ workspaces ของ Century" : "Under Century's workspaces root")}
        ${radio("so-path-mode", "custom", custom, th ? "เลือกโฟลเดอร์เอง" : "Choose a folder", th ? "ไดรฟ์หรือโฟลเดอร์ไหนก็ได้ เช่น D:\\ หรือ ~/Developer" : "Any drive or folder")}
      </div>
      <div class="sw-fields${exact ? " is-exact" : ""}">
        ${exact ? "" : `<label class="sw-field"><span>${esc(th ? "ชื่อโฟลเดอร์" : "Folder name")}</span>
          <input data-so-input="wsFolderName" value="${esc(wsFolder)}" class="mono" autocomplete="off" spellcheck="false" /></label>`}
        <label class="sw-field"><span>${esc(exact ? (th ? "โฟลเดอร์ workspace" : "Workspace folder") : th ? "โฟลเดอร์หลัก" : "Base folder")}</span>
          <span class="sw-with-btn">
            ${custom
              ? `<input data-so-input="customBase" value="${esc(d.customBase || "")}" class="mono" placeholder="${d.platform === "windows" ? "D:\\KJ\\workspaces" : "~/Developer/workspaces"}" autocomplete="off" spellcheck="false" />`
              : `<input value="${esc(d.defaultBase || "./workspaces")}" class="mono" readonly title="${esc(d.defaultBase || "")}" aria-describedby="sw-target" />`}
            <button type="button" class="fr-btn" data-act="so-pick-base">${icon("folder", 14)}${esc(th ? "เลือก…" : "Browse…")}</button>
          </span></label>
      </div>
      <p class="sw-target" id="sw-target" title="${esc(fullTarget)}"><span>${esc(th ? "ปลายทาง:" : "Target:")}</span> <code>${esc(fullTarget)}</code></p>
      <p class="sw-scan-note${d.scanError ? " is-bad" : ""}" role="status">${esc(scanNote(sd, th))}</p>
      </section>
      ${folderSection(sd, th, wsFolder)}
      ${filesSection(sd, th)}`;
  } else if (step === 2) {
    q = th ? `${dev} ควรเข้าร่วมห้องไหน?` : `Which channels should ${dev} join?`;
    lead = th ? "แก้ห้องของ Space ได้ที่นี่ แล้วเลือกว่าเอเจนต์ที่คุณให้นั่งในขั้นที่ 4 จะเข้าห้องไหน ส่วน task-board, issues และ share-resources แสดงในแถบด้านข้างเสมอ" : "Edit the Space's channels here, then pick the ones the agent you seat in step 4 joins. task-board, issues and share-resources always show in the sidebar.";
    body = `${channelsSection(sd, th)}
      ${joinSection(sd, th)}
      ${briefSection(sd, th, (sp.pinnedBrief && sp.name ? sp.pinnedBrief.replace(/^Space "[^"\n]*" · /, `Space "${sp.name}" · `) : sp.pinnedBrief) || sp.description || "")}`;
  } else if (step === 3) {
    q = th ? `${dev} ต้องมีอะไรบ้าง?` : `What does ${dev} need?`;
    lead = th ? `Century ตรวจเครื่องมือ command-line ที่ Space นี้ใช้แล้ว Space บอกชื่อคีย์ที่ต้องใช้ ส่วนค่าที่คุณกรอกจะอยู่บน ${dev} เท่านั้น` : `Century checked the command-line tools this Space uses. The Space lists the keys it needs; the values you enter stay on ${dev}.`;
    const okCount = tools.filter((t) => t.ok).length;
    body = `<section class="se-sec" data-scope="device" aria-labelledby="se-h-tools">
      <header class="se-sec-head"><h4 id="se-h-tools">${esc(th ? "เครื่องมือ" : "Tools")}</h4>${scope("device", th)}<span class="se-count">${tools.length ? esc(th ? `พร้อม ${okCount} จาก ${tools.length}` : `${okCount} of ${tools.length} ready`) : ""}</span>
        <button type="button" class="fr-text-btn sw-sub-act" data-act="so-recheck-tools">${icon("refresh", 14)}${esc(th ? "ตรวจอีกครั้ง" : "Re-check")}</button></header>
      <div class="sw-rows" role="list">
        ${tools.length
          ? tools.map((t) => `<div class="sw-row sw-tool${t.ok ? "" : " is-missing"}" role="listitem">${icon(t.ok ? "check" : "alert", 14)}<code>${esc(t.name)}</code><span class="se-tool-what">${esc(toolHelp(t.name, th))}</span><span class="fr-sr">${esc(t.ok ? (th ? "พร้อม" : "ready") : th ? "ไม่พร้อม" : "missing")}</span><small class="mono">${esc(t.ok ? t.version || "" : th ? "ไม่พบในเครื่องนี้" : "not found here")}</small></div>`).join("")
          : `<p class="sw-muted sw-pad" role="status">${esc(th ? "กำลังตรวจเครื่องมือที่ติดตั้ง…" : "Checking installed tools…")}</p>`}
      </div>
      ${tools.some((t) => !t.ok) ? `<p class="se-hint">${esc(th
        ? "เครื่องมือที่ยังไม่พบจำเป็นเฉพาะเมื่องานใน Space นี้ต้องใช้ เช่น cargo ใช้ build โค้ด Rust ตั้งค่าต่อได้เลย แล้วค่อยติดตั้งและกด ตรวจอีกครั้ง"
        : "A missing tool only matters if this Space's work needs it; for example cargo builds Rust code. Setup works without it: install it later and press Re-check.")}</p>` : ""}</section>
      ${deviceReposSection({ ...sd, wsPath: fullTarget }, th)}
      ${keysSection(sd, th)}
      ${valuesSection(sd, th)}
      <div class="sw-note">${icon("shield", 14)}<p>${th
        ? `<b>ซิงก์:</b> docs/, rules/, share-resources/, ชื่อคีย์, แชท, บอร์ด, issues <b>ไม่ซิงก์:</b> ค่า secret ซึ่งอยู่ในที่เก็บของ${esc(dev)}เท่านั้น (ไม่ลง Git)`
        : `<b>Synced:</b> docs/, rules/, share-resources/, key names, chat, board, issues. <b>Never synced:</b> secret values. They stay in ${esc(dev)}'s local store, never in Git.`}</p></div>`;
  } else {
    q = th ? "ใครจะมานั่งที่โต๊ะนี้?" : "Who takes a seat at this table?";
    lead = th ? "Session ใหม่เริ่มโดยไม่มีประวัติจากโปรเจกต์อื่น แนะนำแบบนี้" : "A fresh session starts with no history from other projects. Recommended.";
    const fresh = d.agentMode !== "existing";
    const briefTo = (pickedChs.find((c) => c.name === "general") || pickedChs[0])?.name || "general";
    // data-so-live: app.js writes the typed name here on every keystroke (no repaint of the form).
    const agentLine = fresh ? `${logo(provider)}<span><span data-so-live="agentName">${esc(summaryAgentName(d, provider, sp))}</span> · ${esc(provider)} · ${esc(th ? "session ใหม่" : "fresh session")}</span>`
      : `<span>${esc(pickedExisting ? `${pickedExisting.name} · ${pickedExisting.provider}` : "-")} · ${esc(th ? "session เดิม" : "existing session")}</span>`;
    body = `<div class="sw-choices" role="radiogroup" aria-label="${esc(th ? "แบบของเอเจนต์" : "Agent session")}">
        ${radio("so-agent-mode", "clean", fresh, th ? "Session ใหม่" : "Fresh session", th ? "ไม่มีบริบทจากที่อื่น" : "No unrelated context")}
        ${radio("so-agent-mode", "existing", !fresh, th ? "ใช้ session ที่มีอยู่" : "Attach an existing session", th ? "Century ตรวจโฟลเดอร์ของมันก่อน" : "Century checks its folder first")}
      </div>
      ${fresh ? `<div class="sw-label" id="sw-tool-label">${esc(th ? "เครื่องมือ" : "Tool")}</div>
        <div class="sw-providers" role="radiogroup" aria-labelledby="sw-tool-label">
          ${PROVIDERS.map((p) => `<button type="button" class="sw-provider" role="radio" aria-checked="${provider === p}" data-act="so-provider" data-id="${p}">${avatar(p, "small").replace(/alt="[^"]*"/, 'alt=""')}<span>${esc(p)}</span></button>`).join("")}
        </div>
        <div class="sw-fields">
          <label class="sw-field"><span>${esc(th ? "ชื่อเอเจนต์" : "Agent name")}</span>
            <input data-so-input="agentName" value="${esc(d.agentName ?? autoAgentBase(provider))}" autocomplete="off" aria-describedby="sw-name-help" /></label>
          <p class="se-hint se-wide" id="sw-name-help">${esc(th
            ? "คนอื่น @mention เอเจนต์ด้วยชื่อนี้ เอเจนต์แต่ละตัวทำงานใน git worktree ของตัวเอง คือสำเนาโค้ดแยกบน branch ของมันเอง จึงไม่มีใครแก้ทับกัน"
            : "Others @mention the agent by this name. Each agent works in its own git worktree: its own copy of the code on its own branch, so nobody edits over anyone else.")}</p>
          ${check("data-so-autobrief", d.autoBrief !== false, esc(th ? `โพสต์ brief ที่ปักหมุดไปที่ #${briefTo} เมื่อเข้าร่วมครั้งแรก` : `Post the pinned brief to #${briefTo} on first join`))}
        </div>
        ${profileSection(sd, th)}`
      : `<div class="sw-fields">
          <label class="sw-field"><span>${esc(th ? "Session บนเครื่องนี้" : "Session on this device")}</span>
            <select data-so-select="existingSessionId">${locals.map((p) => `<option value="${esc(p.id)}" ${pickedExisting?.id === p.id ? "selected" : ""}>${esc(p.name)} · ${esc(p.provider)}</option>`).join("") || `<option value="">${esc(th ? "ยังไม่มี session" : "No sessions yet")}</option>`}</select></label>
          ${check("data-so-autobrief", d.autoBrief !== false, esc(th ? `โพสต์ brief ที่ปักหมุดไปที่ #${briefTo} เมื่อเข้าร่วมครั้งแรก` : `Post the pinned brief to #${briefTo} on first join`))}
        </div>
        ${isCrossWs
          ? `<div class="sw-callout is-warn" role="note">${icon("alert", 14)}<p><b>${esc(th ? `Session นี้อยู่ในอีกโปรเจกต์ (${existingWs.name})` : `This session belongs to ${existingWs.name}`)}</b>${esc(th ? " ประวัติของมันมาจากโปรเจกต์อื่น ถ้าอยากเริ่มสะอาดให้เลือก Session ใหม่" : ". Its history comes from another project. Pick Fresh session for a clean start.")}</p></div>`
          : `<div class="sw-callout is-ok" role="note">${icon("check", 14)}<p>${esc(th ? "พร้อมเชื่อมต่อเข้า Space นี้" : "Ready to join this Space.")}</p></div>`}`}
      <div class="sw-box sw-summary">
        <div class="sw-box-head">${esc(th ? "สรุป" : "Summary")}</div>
        <dl>
          <dt>Space</dt><dd>${esc(sp.name)}</dd>
          <dt>${esc(th ? "โฟลเดอร์" : "Folder")}</dt><dd><code title="${esc(fullTarget)}">${esc(fullTarget)}</code></dd>
          <dt>${esc(th ? "โฟลเดอร์ย่อย" : "Folders")}</dt><dd>${esc(folderList.join(", ") || (th ? "ไม่มี" : "none"))}</dd>
          <dt>${esc(th ? "ห้องแชท" : "Channels")}</dt><dd>${esc(`${pickedChs.length} ${th ? "จาก" : "of"} ${chats.length}${pickedChs.length ? " · " + pickedChs.map((c) => "#" + c.name).join(", ") : ""}`)}</dd>
          <dt>${esc(th ? "คีย์" : "Keys")}</dt><dd>${esc(keysMissing.length ? (th ? `ยังขาด ${keysMissing.length} คีย์บนเครื่องนี้: ${keysMissing.map((k) => k.key).join(", ")}` : `${keysMissing.length === 1 ? "1 key" : keysMissing.length + " keys"} missing on this device: ${keysMissing.map((k) => k.key).join(", ")}`) : (th ? "ครบ" : "All set"))}</dd>
          <dt>${esc(th ? "เอเจนต์" : "Agent")}</dt><dd class="sw-agent">${agentLine}</dd>
          ${fresh && (d.apRole || "").trim() ? `<dt>${esc(th ? "บทบาท" : "Role")}</dt><dd>${esc(d.apRole.trim())}</dd>` : ""}
        </dl>
      </div>`;
  }

  const stepList = steps.map(([title, sub], i) => {
    const n = i + 1, cur = n === step, done = n < step;
    return `<li><button type="button" class="so-step-pill sw-step${cur ? " is-active" : done ? " is-done" : ""}" data-act="so-step" data-id="${n}"${cur ? ' aria-current="step"' : ""}>
      <span class="sw-num" aria-hidden="true">${done ? icon("check", 12) : n}</span><span class="sw-step-tx"><b>${esc(title)}</b><small>${esc(sub)}</small></span>${done ? `<span class="fr-sr">${esc(th ? "(เสร็จแล้ว)" : "(done)")}</span>` : ""}</button></li>`;
  }).join("");
  const submit = d.busy
    ? `<button type="button" class="fr-btn primary" data-act="so-submit" disabled aria-busy="true">${esc(th ? "กำลังสร้างโฟลเดอร์และเข้าร่วม…" : "Making the folder and joining…")}</button>`
    : `<button type="button" class="fr-btn primary" data-act="so-submit">${icon("check", 14)}${esc(th ? "สร้างโฟลเดอร์และเข้าร่วม" : "Make folder and join")}</button>`;

  return `<div class="modal-inner sw" data-dialog="space-onboard" data-step="${step}">
    <header class="sw-head"><h2 id="modal-title">${esc(th ? `ตั้งค่า ${sp.name} บน ${dev}` : `Set up ${sp.name} on ${dev}`)}</h2><span class="sw-topic">${esc(th ? "ทำครั้งเดียวต่อเครื่อง" : "Run once per device")}</span>${closeBtn}</header>
    <div class="sw-body">
      <nav class="sw-steps so-stepper" aria-label="${esc(th ? "ขั้นตอนการตั้งค่า" : "Setup steps")}">
        <p class="sw-steps-title">${esc(th ? `ตั้งค่า ${sp.name}` : `Set up ${sp.name}`)}</p>
        <ol>${stepList}</ol>
        <p class="sw-compact">${esc(th ? `ขั้นที่ ${step} จาก 4 · ${steps[step - 1][0]}` : `Step ${step} of 4 · ${steps[step - 1][0]}`)}</p>
      </nav>
      <section class="sw-main" aria-labelledby="sw-q">
        <h3 id="sw-q" tabindex="-1">${esc(q)}</h3>
        <p class="sw-lead">${lead}</p>
        ${confirmBar(d, th)}
        ${body}
        <div id="modal-error" class="form-error" role="alert" hidden></div>
      </section>
    </div>
    <footer class="sw-foot">
      ${step > 1
        ? `<button type="button" class="fr-text-btn" data-act="so-step" data-id="${step - 1}">${esc(th ? "ย้อนกลับ" : "Back")}</button>`
        : `<button type="button" class="fr-text-btn" data-act="close-modal">${esc(th ? "ยกเลิก" : "Cancel")}</button>`}
      ${step < 4 ? `<button type="button" class="fr-btn primary" data-act="so-step" data-id="${step + 1}">${esc(th ? "ต่อไป" : "Continue")}</button>` : submit}
    </footer>
  </div>`;
}

// ---------- Space setup, last screen: is the agent answering? (blind test #2) ----------
// After "Make folder and join" the wizard starts the agent and sends it a test ping in #general,
// so setup ends with an agent that answered, the same way on a Mac and a PC, or says what to do.
// d.check = { phase: start | ping | wait | answered | silent | failed | manual, name, channel, answer, error }
export function setupCheck(s, d, sp, closeBtn) {
  const th = isTh(s);
  const c = d.check;
  const name = c.name || (th ? "เอเจนต์" : "the agent");
  const ch = "#" + (c.channel || "general");
  const order = ["start", "ping", "wait", "answered"];
  const at = order.indexOf(c.phase);
  const row = (n, text, state) => `<li class="sw-check-row" data-state="${state}">${icon(state === "done" ? "check" : state === "bad" ? "alert" : state === "now" ? "clock" : "dots", 14)}<span>${esc(text)}</span><span class="fr-sr">${esc(state === "done" ? (th ? "เสร็จ" : "done") : state === "now" ? (th ? "กำลังทำ" : "in progress") : state === "bad" ? (th ? "ไม่สำเร็จ" : "failed") : "")}</span></li>`;
  const stateOf = (i) => c.phase === "failed" && i === Math.max(0, c.failedAt ?? 0) ? "bad"
    : c.phase === "silent" && i === 2 ? "bad"
    : at > i || c.phase === "answered" || (c.phase === "silent" && i < 2) ? "done" : at === i ? "now" : "todo";
  const rows = c.phase === "manual" ? "" : `<ol class="sw-check-list" aria-live="polite">
      ${row(1, th ? `เริ่ม ${name}` : `Start ${name}`, stateOf(0))}
      ${row(2, th ? `ส่ง test ping ใน ${ch}` : `Send a test ping in ${ch}`, stateOf(1))}
      ${row(3, th ? `รอ ${name} ตอบ (ไม่เกิน 90 วินาที)` : `Wait for ${name} to answer (up to 90 s)`, stateOf(2))}
    </ol>`;
  // What setup could not do for a ticked repo or the profile; the join itself went through.
  const problems = d.problems?.length ? `<div class="sw-callout is-warn" role="alert">${icon("alert", 14)}<p><b>${esc(th ? "เข้าร่วมแล้ว แต่บางอย่างไม่สำเร็จ" : "Joined, but some things did not work.")}</b> ${esc(d.problems.join(" "))}</p></div>` : "";
  let result = "";
  if (c.phase === "answered") {
    result = `<div class="sw-callout is-ok" role="status">${icon("check", 14)}<p><b>${esc(th ? `${name} ตอบแล้ว และพร้อมรับ @mention` : `${name} answered. It is on call for @mentions.`)}</b><span translate="no"> ${esc(c.answer ? "“" + String(c.answer).slice(0, 200) + "”" : "")}</span></p></div>`;
  } else if (c.phase === "silent") {
    result = `<div class="sw-callout is-warn" role="alert">${icon("alert", 14)}<p><b>${esc(th ? `${name} ยังไม่ตอบ` : `${name} has not answered yet.`)}</b> ${esc(th ? "เปิดหน้า session เพื่อดูสถานะและเหตุผล แล้วกด ลองอีกครั้ง" : "Open its session to see its status and why, then press Try again.")}</p></div>`;
  } else if (c.phase === "failed") {
    result = `<div class="sw-callout is-warn" role="alert">${icon("alert", 14)}<p><b>${esc(th ? `เริ่ม ${name} ไม่สำเร็จ` : `${name} could not start.`)}</b> ${esc(c.error || "")}</p></div>`;
  } else if (c.phase === "manual") {
    result = `<div class="sw-callout is-warn" role="note">${icon("alert", 14)}<p><b>${esc(th ? `Century ไม่ได้รัน ${name} เอง` : `Century does not run ${name}.`)}</b> ${esc(th ? "เปิดหน้า session แล้วกด รันใน Century ถึงจะตอบ @mention" : "Open its session and press Run in Century so it answers @mentions.")}</p></div>`;
  }
  const busy = ["start", "ping", "wait"].includes(c.phase);
  const done = c.phase === "answered";
  const foot = `${busy ? "" : `<button type="button" class="fr-text-btn" data-act="session" data-id="${esc(c.sessionId || "")}">${esc(th ? "เปิด session" : "Open session")}</button>`}
      ${["silent", "failed"].includes(c.phase) ? `<button type="button" class="fr-btn" data-act="so-check-again">${icon("refresh", 14)}${esc(th ? "ลองอีกครั้ง" : "Try again")}</button>` : ""}
      <button type="button" class="fr-btn${done || !busy ? " primary" : ""}" data-act="so-check-done"${busy ? ' aria-describedby="sw-check-note"' : ""}>${esc(done ? (th ? `เปิด ${ch}` : `Open ${ch}`) : busy ? (th ? "ข้าม" : "Skip") : (th ? "เสร็จ" : "Done"))}</button>`;
  return `<div class="modal-inner sw" data-dialog="space-onboard" data-step="check">
    <header class="sw-head"><h2 id="modal-title">${esc(th ? `ตั้งค่า ${sp.name} บน ${device(th)}` : `Set up ${sp.name} on ${device(th)}`)}</h2><span class="sw-topic">${esc(th ? "ขั้นสุดท้าย" : "Last step")}</span>${closeBtn}</header>
    <div class="sw-body sw-body-check">
      <section class="sw-main" aria-labelledby="sw-q">
        <h3 id="sw-q" tabindex="-1">${esc(th ? `${name} ตอบหรือยัง?` : `Is ${name} answering?`)}</h3>
        <p class="sw-lead" id="sw-check-note">${esc(th ? `โฟลเดอร์และห้องพร้อมแล้ว Century เริ่ม ${name} และส่ง test ping ให้มันตอบใน ${ch} ทุกเครื่องเห็นข้อความนี้` : `The folder and channels are ready. Century starts ${name} and sends it a test ping to answer in ${ch}, where every device sees it.`)}</p>
        ${rows}${problems}${result}
        <div id="modal-error" class="form-error" role="alert" hidden></div>
      </section>
    </div>
    <footer class="sw-foot">${foot}</footer>
  </div>`;
}

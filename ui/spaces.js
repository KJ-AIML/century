import { esc, btn, noItems, icon, avatar } from "./visuals.js";
import { sideRow, sideLabel, sideIconButton, withPresence } from "./sidebar.js";

const PROVIDERS = ["Codex", "Claude", "Agy", "OpenCode", "Grok", "Pi"];

// What one "Sync resources" did, as one sentence for the notice (plain text, shown with textContent).
// A file changed on this computer is never overwritten by a sync (it comes back in `conflicts`):
// say so, name the first few, and put rules/ first, because every agent in the workspace follows it.
export function syncSummary(res) {
  const count = Number(res?.syncedCount) || 0;
  const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
  let text = `Synced ${plural(count, "shared file")} to ${res?.localWsPath || "the workspace"}.`;
  const conflicts = Array.isArray(res?.conflicts) ? res.conflicts.filter((p) => typeof p === "string") : [];
  if (conflicts.length) {
    const ordered = [...conflicts.filter((p) => p.startsWith("rules/")), ...conflicts.filter((p) => !p.startsWith("rules/"))];
    const shown = ordered.slice(0, 3).join(", ");
    const more = ordered.length > 3 ? ` and ${ordered.length - 3} more` : "";
    text += ` Kept ${plural(conflicts.length, "file")} changed on this computer: ${shown}${more}.`;
    if (ordered[0].startsWith("rules/")) text += " Check rules/ first: every agent here follows it.";
  }
  const skipped = Array.isArray(res?.skipped) ? res.skipped.length : 0;
  if (skipped) text += ` Skipped ${plural(skipped, "file")} outside docs/, rules/ and share-resources/.`;
  return { text, hold: conflicts.length > 0 || skipped > 0 };
}

// The Table mark (31 x 11 pixel grid) for the Local tile; colours come from shell.css tokens.
const TABLE_MARK = '<svg class="table-mark" viewBox="0 0 31 11" shape-rendering="crispEdges" aria-hidden="true">' +
  '<path class="mk-coral" d="M3 1h5v1h-5zM2 2h7v1h-7zM2 3h2v1h-2zM5 3h1v1h-1zM7 3h2v1h-2zM2 4h2v1h-2zM5 4h1v1h-1zM7 4h2v1h-2zM2 5h7v1h-7zM2 6h7v1h-7z"/>' +
  '<path class="mk-saffron" d="M13 0h5v1h-5zM12 1h7v1h-7zM12 2h2v1h-2zM15 2h1v1h-1zM17 2h2v1h-2zM12 3h2v1h-2zM15 3h1v1h-1zM17 3h2v1h-2zM12 4h7v1h-7zM12 5h7v1h-7zM12 6h7v1h-7z"/>' +
  '<path class="mk-jade" d="M23 1h5v1h-5zM22 2h7v1h-7zM22 3h2v1h-2zM25 3h1v1h-1zM27 3h2v1h-2zM22 4h2v1h-2zM25 4h1v1h-1zM27 4h2v1h-2zM22 5h7v1h-7zM22 6h7v1h-7z"/>' +
  '<path class="mk-table" d="M0 7h31v1h-31z"/><path class="mk-table2" d="M0 8h31v1h-31zM2 9h2v1h-2zM27 9h2v1h-2zM2 10h2v1h-2zM27 10h2v1h-2z"/></svg>';

// Server rail (R1 shell): Local first with the Table mark, a hairline, one tile per Space, "+",
// then Help (Examples) at the bottom. The rail is visible at every window size.
export function renderServerRail(s) {
  const th = s.settings?.language === "th";
  const spaces = s.spacesList || [];
  const activeId = s.activeSpaceId || "";
  const isEmptyWelcome = Boolean(s.isEmptyWelcome);
  const items = spaces
    .map((sp) => {
      const active = activeId === sp.id;
      const tip = `${sp.name} · ${sp.channelCount || 0} channels${sp.onlineDevices ? ` · ${sp.onlineDevices} online` : ""}`;
      return `<button type="button" class="server-pill ${active ? "is-active" : ""}" data-act="select-space" data-id="${esc(sp.id)}" title="${esc(tip)}" aria-label="${esc(tip)}"${active ? ' aria-current="page"' : ""}>
        <span aria-hidden="true">${esc(sp.icon || sp.name.slice(0, 2).toUpperCase())}</span>
        ${sp.onlineDevices > 0 ? '<span class="server-online-dot" aria-hidden="true"></span>' : ""}
      </button>`;
    })
    .join("");
  const addTip = th ? "สร้างหรือเชื่อมต่อ Space ใหม่" : "Create or connect a Space";
  const addOn = isEmptyWelcome && !activeId;
  const addBtn = `<button type="button" class="server-pill is-add ${addOn ? "is-active" : ""}" data-act="open-space-create" title="${esc(addTip)}" aria-label="${esc(addTip)}"><span aria-hidden="true">+</span></button>`;
  const localOn = !activeId && !isEmptyWelcome;
  const version = s.data?.appVersion ? ` · Century ${s.data.appVersion}` : "";
  const localTip = (th ? "Local (เครื่องนี้)" : "Local · this computer") + version;
  const localBtn = `<button type="button" class="server-pill server-pill-local ${localOn ? "is-active" : ""}" data-act="select-local-studio" title="${esc(localTip)}" aria-label="${esc(localTip)}"${localOn ? ' aria-current="page"' : ""}>${TABLE_MARK}</button>`;
  const helpTip = th ? "ตัวอย่างและความช่วยเหลือ" : "Help and examples";
  const helpBtn = `<button type="button" class="server-pill is-help ${s.view === "examples" && !activeId ? "is-active" : ""}" data-act="nav" data-view="examples" title="${esc(helpTip)}" aria-label="${esc(helpTip)}">${icon("guide", 16)}</button>`;
  return `${localBtn}<div class="server-sep" aria-hidden="true"></div>${items}${addBtn}<div class="server-rail-spacer" aria-hidden="true"></div>${helpBtn}`;
}

export function renderEmptySpaceSidebar(s) {
  const th = s.settings?.language === "th";
  const relay = s.data?.teamRelay || {};
  const ready = Boolean(relay.url && relay.hasSecret);
  const spaces = s.spacesList || [];
  return `<div class="space-rail space-rail-empty sb-space">
    <div class="sb-head"><span class="sb-place-name">${esc(th ? "ยังไม่มีห้อง" : "No Space open")}</span></div>
    <div class="sb-scroll">
      <div class="sb-path${ready ? "" : " is-unset"}">${icon("link", 14)}<span>${esc(ready ? (th ? `เชื่อมต่อ Relay แล้ว · ${spaces.length} Space` : `Relay connected · ${spaces.length} Space${spaces.length === 1 ? "" : "s"}`) : (th ? "ยังไม่ได้เชื่อมต่อ Cloud Relay" : "Not connected to a Relay"))}</span></div>
      <div class="space-empty-rail-body sb-empty">
        <p>${esc(th ? "สร้างหรือเชื่อมต่อ Space เพื่อเริ่มใช้งานห้อง #general, #task-board, #issues และ #share-resources" : "Connect or create a Space to see #general, #task-board, #issues, and #share-resources here.")}</p>
        ${btn(ready ? (th ? "+ สร้าง Space ใหม่" : "+ Create a Space") : (th ? "+ เชื่อมต่อ Cloud Space" : "+ Connect Cloud Space"), "open-space-create", { cls: "button primary compact" })}
      </div>
    </div>
  </div>`;
}

export function renderWelcomeEmptyPage(s) {
  const th = s.settings?.language === "th";
  const relay = s.data?.teamRelay || {};
  const ready = Boolean(relay.url && relay.hasSecret);
  const spaces = s.spacesList || [];

  const spaceCardBody = !ready
    ? `<p class="welcome-card-desc">${esc(th ? "เชื่อมต่อ Cloudflare Relay ส่วนตัวของคุณเพื่อเข้าถึง Spaces, ห้องแชทข้ามเครื่อง และระบบ Onboarding ./xxx-ws/" : "Connect your private Cloudflare Relay to access cross-device Spaces, channels, and ./xxx-ws/ workspace onboarding.")}</p>
       <form class="form-grid welcome-relay-form" data-form="team-relay-config">
         <label class="field"><span>Cloud Relay URL</span>
           <input name="url" type="url" required autocomplete="off" placeholder="https://century-relay.your-name.workers.dev" value="${esc(relay.url || "")}" /></label>
         <label class="field"><span>Relay Access Secret (RELAY_SECRET)</span>
           <input name="secret" type="password" required autocomplete="off" placeholder="RELAY_SECRET" /></label>
         <div class="welcome-actions">
           <button type="submit" class="button primary">${esc(th ? "เชื่อมต่อและเปิด Spaces" : "Connect & open Spaces")}</button>
         </div>
       </form>`
    : spaces.length
      ? `<p class="welcome-card-desc">${esc(th ? "เลือก Space ที่ต้องการเปิด หรือสร้าง Space ใหม่พร้อมห้องและ Starter Kit" : "Pick a Space to enter, or create a new Space with starter channels and ./xxx-ws/ onboarding.")}</p>
         <div class="welcome-space-list">
           ${spaces
             .map(
               (sp) => `<button type="button" class="welcome-space-row" data-act="select-space" data-id="${esc(sp.id)}">
                 <span class="welcome-space-ico">${esc(sp.icon || sp.name.slice(0, 2).toUpperCase())}</span>
                 <span class="welcome-space-copy">
                   <strong>${esc(sp.name)}</strong>
                   <small>${sp.channelCount || 0} channels${sp.onlineDevices ? ` · ${sp.onlineDevices} online` : ""}</small>
                 </span>
                 <span class="welcome-space-go">${esc(th ? "เปิด →" : "Open →")}</span>
               </button>`,
             )
             .join("")}
         </div>
         <div class="welcome-actions">
           ${btn(th ? "+ สร้าง Space ใหม่" : "+ Create new Space", "open-space-create", { cls: "button" })}
         </div>`
      : `<p class="welcome-card-desc">${esc(th ? "เชื่อมต่อ Relay สำเร็จแล้ว — สร้าง Space แรกของคุณพร้อมห้อง #general, #dev-macos-win, #task-board, #issues และ #share-resources" : "Relay connected — create your first Space with #general, #dev-macos-win, #task-board, #issues, and #share-resources.")}</p>
         <form class="form-grid" data-form="space-create">
           <label class="field"><span>${esc(th ? "ชื่อ Space แรก" : "Space name")}</span>
             <input name="name" required autocomplete="off" placeholder="e.g. Century Jang" /></label>
           <label class="field"><span>${esc(th ? "ชื่อโฟลเดอร์ Starter Workspace (./xxx-ws/)" : "Starter workspace folder (./xxx-ws/)")}</span>
             <input name="wsFolderName" autocomplete="off" placeholder="century-jang-ws" /></label>
           <div class="welcome-actions">
             <button type="submit" class="button primary">${esc(th ? "สร้าง Space & เริ่ม Onboarding" : "Create Space & Onboard")}</button>
           </div>
         </form>`;

  return `<section class="welcome-empty" aria-label="Welcome to Century">
    <div class="welcome-empty-inner">
      <div class="welcome-head">
        <span class="welcome-eyebrow">CENTURY · SPACES</span>
        <h1>${esc(th ? "เริ่มต้นสร้างพื้นที่ทำงานของคุณ" : "Start fresh in Century")}</h1>
        <p>${esc(th ? "เชื่อมต่อ Space สไตล์ Discord/Slack เพื่อทำงานร่วมกับทีม AI ข้ามเครื่อง หรือเปิดโฟลเดอร์ในเครื่องเพื่อเริ่มแบบ Local" : "Connect a Discord/Slack-style Space for your cross-device AI team, or open a local folder to work standalone.")}</p>
      </div>

      <div class="welcome-grid">
        <div class="welcome-card welcome-card-primary">
          <div class="welcome-card-head">
            <span class="welcome-card-kicker">01 · CLOUD SPACE</span>
            <h2>${esc(ready ? (spaces.length ? (th ? "Spaces ของคุณ" : "Your Spaces") : (th ? "สร้าง Space แรก" : "Create your first Space")) : (th ? "เชื่อมต่อ Cloud Space" : "Connect Cloud Space"))}</h2>
          </div>
          ${spaceCardBody}
        </div>

        <div class="welcome-card">
          <div class="welcome-card-head">
            <span class="welcome-card-kicker">02 · LOCAL WORKSPACE</span>
            <h2>${esc(th ? "เปิดโฟลเดอร์ในเครื่อง" : "Open a local folder")}</h2>
          </div>
          <p class="welcome-card-desc">${esc(th ? "ใช้งานแบบเดี่ยวบนเครื่องนี้โดยไม่ต้องต่อ Cloud — เปิดโฟลเดอร์โค้ดหรือสร้างโปรเจกต์ใหม่เพื่อเริ่มคุยกับ Codex, Claude, Agy และอื่นๆ" : "Work locally on this machine without a relay — open a repository folder or create a new project.")}</p>
          <div class="welcome-local-actions">
            ${btn(th ? "เปิดโฟลเดอร์ในเครื่อง…" : "Open folder…", "new-workspace", { cls: "button", glyph: "folder-plus" })}
            ${btn(th ? "+ สร้างโปรเจกต์ใหม่" : "+ New project", "new-project", { cls: "button" })}
          </div>
        </div>
      </div>
    </div>
  </section>`;
}

// R3 Space sidebar (design: IA.md section 1, render space-chat-*). Same row component as Local.
// Kept: .space-ch-btn / .is-active and data-act=select-space-channel on channel rows,
// open-space-add-channel, open-space-onboard (with the Space id), refresh-space, and today's
// online-devices list (temporary "Devices" group until the Members drawer, R7).
export function renderSpaceSidebar(s) {
  const th = s.settings?.language === "th";
  const detail = s.spaceDetail;
  if (!detail || !detail.space) {
    return `<div class="space-rail sb-space"><div class="sb-head"><span class="sb-place-name is-loading">${esc(th ? "กำลังโหลด Space…" : "Loading Space…")}</span></div></div>`;
  }
  const sp = detail.space;
  const local = detail.local;
  const channels = detail.channels || [];
  const localChMap = new Map((detail.localChannels || []).map((c) => [c.channelId, c]));
  const openIssues = (detail.issues || []).filter((i) => i.status === "open" || i.status === "investigating").length;
  const fileCount = (detail.files || []).length;
  const cardCount = (detail.boardCards || []).length;
  const conflicts = Number(s.spaceConflicts?.[sp.id]) || 0;
  const tools = s.spaceSection === "tools";

  const glyph = { board: "board", issues: "flag", resources: "box" };
  const channelRow = (ch) => {
    const active = s.activeSpaceChannelId === ch.id && !(tools && ch.kind === "resources");
    const kind = glyph[ch.kind] ? ch.kind : "chat";
    const joined = localChMap.has(ch.id);
    const o = {
      act: "select-space-channel", id: ch.id, cls: "space-ch-btn" + (active ? " is-active" : ""), current: active,
      lead: icon(glyph[kind] || "hash", 16), label: ch.name, title: ch.topic ? `${ch.name} · ${ch.topic}` : ch.name,
    };
    if (kind === "chat" && !joined) { o.pill = th ? "เข้าร่วม" : "Join"; o.muted = true; }
    if (kind === "issues" && openIssues) o.count = openIssues;
    if (kind === "board" && cardCount) o.count = cardCount;
    if (kind === "resources") {
      if (fileCount) o.count = fileCount;
      if (conflicts) { o.dot = "warn"; o.title = `${ch.name} · ${conflicts} ${conflicts === 1 ? "file" : "files"} kept on this computer at the last sync`; }
    }
    return sideRow(o);
  };
  const byKind = (kinds) => channels.filter((c) => kinds.includes(glyph[c.kind] ? c.kind : "chat"));
  const chats = byKind(["chat"]), work = byKind(["board", "issues"]), resources = byKind(["resources"]);

  const menu = `<details class="sb-menu">
      <summary class="sb-place" title="${esc(sp.name)}"><span class="sb-place-name">${esc(sp.name)}</span>${icon("down", 13)}</summary>
      <div class="sb-menu-list" role="menu">
        <button type="button" role="menuitem" data-act="open-space-add-channel">${icon("plus", 14)}<span>${esc(th ? "เพิ่มห้อง" : "Add channel")}</span></button>
        <button type="button" role="menuitem" data-act="space-sync-resources" data-id="${esc(sp.id)}">${icon("refresh", 14)}<span>${esc(th ? "ซิงก์ไฟล์ที่แชร์" : "Sync resources")}</span></button>
        <button type="button" role="menuitem" data-act="open-space-onboard" data-id="${esc(sp.id)}">${icon("settings", 14)}<span>${esc(th ? "ตั้งค่าอีกครั้ง" : "Run setup again")}</span></button>
        <button type="button" role="menuitem" data-act="refresh-space">${icon("refresh", 14)}<span>${esc(th ? "รีเฟรช" : "Refresh")}</span></button>
        <div class="sb-menu-sep" role="separator"></div>
        <button type="button" role="menuitem" disabled>${icon("people", 14)}<span>${esc(th ? "เชิญอุปกรณ์" : "Invite a device")}</span><small>Later</small></button>
        <button type="button" role="menuitem" disabled>${icon("settings", 14)}<span>${esc(th ? "ตั้งค่า Space" : "Space settings…")}</span><small>Later</small></button>
      </div>
    </details>`;
  const header = `<div class="sb-head">${menu}<span class="sb-head-actions">${sideIconButton("plus", "open-space-add-channel", th ? "เพิ่มห้อง" : "Add channel")}</span></div>`;
  const pathRow = local?.localWsPath
    ? `<div class="sb-path" title="${esc(local.localWsPath)}">${icon("folder", 14)}<span class="mono">${esc(local.localWsPath)}</span></div>`
    : `<div class="sb-path is-unset">${icon("folder", 14)}<span>${esc(th ? "ยังไม่ได้ตั้งค่าบนเครื่องนี้" : "Not set up on this device")}</span>${btn(th ? "ตั้งค่า" : "Set up", "open-space-onboard", { id: sp.id, cls: "sb-path-action" })}</div>`;

  // AT THE TABLE: agents grouped by device (presence from the device's online state); the device
  // list with paths stays in a closed group until the Members drawer (R7) takes it over.
  const devices = detail.devices || [];
  const agents = devices.flatMap((d) => (d.agents || []).map((a) => ({ ...a, device: d })));
  const agentRows = agents.length
    ? agents.map((a) => sideRow({
        tag: "div", lead: withPresence(avatar(a.provider, "sb-provider"), a.device.online ? "working" : "offline"),
        label: a.name, title: `${a.name} · ${a.provider} · ${a.device.deviceName}${a.device.online ? "" : " (offline)"}`,
        meta: `<span class="sb-meta">${esc(a.device.deviceName)}</span>`, muted: !a.device.online,
      })).join("")
    : `<span class="sb-note">${esc(th ? "ยังไม่มีเอเจนต์ใน Space นี้" : "No agents in this Space yet")}</span>`;
  const online = devices.filter((d) => d.online).length;
  const platformName = (p) => (p === "darwin" ? "macOS" : p === "win32" ? "Windows" : p === "linux" ? "Linux" : "");
  const deviceRows = devices.length
    ? devices.map((d) => `<div class="space-device-row sb-device">
        <div class="space-device-head"><i class="sb-dot" data-tone="${d.online ? "ok" : "off"}" title="${d.online ? "Online" : "Offline"}"></i>
          <span class="ellip">${esc(d.deviceName)}</span>${platformName(d.platform) ? `<small>${esc(platformName(d.platform))}</small>` : ""}</div>
        ${d.wsPath ? `<div class="sb-device-path mono ellip" title="${esc(d.wsPath)}">${esc(d.wsPath)}</div>` : ""}
      </div>`).join("")
    : `<span class="sb-note">${esc(th ? "ยังไม่มีเครื่องอื่นออนไลน์" : "No other devices online yet")}</span>`;

  return `<div class="space-rail sb-space">
    ${header}
    <div class="sb-scroll">
      ${pathRow}
      ${chats.length ? `<div class="sb-section">${sideLabel(th ? "ห้องแชท" : "Channels", sideIconButton("plus", "open-space-add-channel", th ? "เพิ่มห้อง" : "Add channel"))}${chats.map(channelRow).join("")}</div>` : ""}
      <div class="sb-section">${sideLabel(th ? "งาน" : "Work")}${work.map(channelRow).join("")}
        ${sideRow({ act: "needs-you", lead: icon("inbox", 16), label: th ? "ต้องการคุณ" : "Needs you", title: th ? "ต้องการคุณ (ทุกที่)" : "Needs you, every place" })}</div>
      <div class="sb-section">${sideLabel(th ? "ทรัพยากร" : "Resources")}${resources.map(channelRow).join("")}
        ${sideRow({ act: "space-tools", lead: icon("key", 16), label: th ? "เครื่องมือและความลับ" : "Tools & secrets", current: tools, title: th ? "คีย์และความลับบนเครื่องนี้" : "Local keys and CLI readiness on this device" })}</div>
      <div class="sb-section">${sideLabel(th ? "ที่โต๊ะ" : "At the table", sideIconButton("refresh", "refresh-space", th ? "รีเฟรช" : "Refresh"))}${agentRows}
        <details class="sb-devices space-devices-box"><summary>${icon("monitor", 14)}<span>${esc(th ? "อุปกรณ์" : "Devices")}</span><span class="sb-count">${online} ${esc(th ? "ออนไลน์" : "online")}</span></summary>${deviceRows}</details>
      </div>
    </div>
  </div>`;
}

export function renderSpaceStage(s) {
  const th = s.settings?.language === "th";
  const detail = s.spaceDetail;
  if (!detail || !detail.space) {
    return `<div class="space-stage"><p class="muted">${esc(th ? "กำลังโหลดข้อมูล Space…" : "Loading Space…")}</p></div>`;
  }
  const sp = detail.space;
  const ch = (detail.channels || []).find((c) => c.id === s.activeSpaceChannelId) || detail.channels?.[0];
  if (!ch) {
    return `<div class="space-stage">${noItems("No channels yet")}</div>`;
  }
  if (ch.kind === "chat") return renderUnjoinedChatChannel(s, detail, ch, th);
  if (ch.kind === "board") return renderSpaceBoard(s, detail, ch, th);
  if (ch.kind === "issues") return renderSpaceIssues(s, detail, ch, th);
  return renderSpaceResources(s, detail, ch, th);
}

function renderUnjoinedChatChannel(s, detail, ch, th) {
  const sp = detail.space;
  const local = detail.local;
  const wsSessions = local?.workspaceId
    ? (s.data.sessions || []).filter((x) => x.workspaceId === local.workspaceId && x.mode !== "sample" && !x.roomPeer)
    : [];
  const allLocalSessions = (s.data.sessions || []).filter((x) => x.mode !== "sample" && !x.roomPeer);
  const choices = wsSessions.length ? wsSessions : allLocalSessions;

  return `<div class="space-stage">
    <div class="space-stage-head">
      <div>
        <h1 class="mono"># ${esc(ch.name)}</h1>
        <p>${esc(ch.topic || sp.pinnedBrief)}</p>
      </div>
      <div class="space-head-actions">
        ${btn(th ? "เปิด Onboarding Wizard (./xxx-ws/)" : "Open Onboarding Wizard (./xxx-ws/)", "open-space-onboard", { id: sp.id, cls: "button primary" })}
      </div>
    </div>
    ${local ? `
      <form class="space-inline-form" data-form="space-join-channel" data-space="${esc(sp.id)}" data-channel="${esc(ch.id)}">
        <strong>${esc(th ? `เข้าร่วมห้อง #${ch.name} ใน 1 คลิก (ไม่ต้องก็อปโค้ดเชิญ)` : `Join #${ch.name} in 1 click (no invite code needed)`)}</strong>
        <p class="muted" style="font-size:12.5px;">${esc(th ? "เลือก Agent บนเครื่องนี้ที่จะเข้าห้องนี้:" : "Choose a local agent session to connect to this channel:")}</p>
        ${choices.length ? `
          <select name="sessionId" required>
            ${choices.map((p) => `<option value="${esc(p.id)}">${esc(p.name)} · ${esc(p.provider)}${local.workspaceId === p.workspaceId ? " (Same Workspace ✅)" : " (Other project ⚠️)"}</option>`).join("")}
          </select>
          <div><button type="submit" class="button primary">${esc(th ? `เข้าร่วม #${ch.name}` : `Join #${ch.name}`)}</button></div>
        ` : `<p class="muted" style="font-size:12.5px;">${esc(th ? "ยังไม่มีเซสชันในเครื่อง กด Open Onboarding Wizard ด้านบนเพื่อสร้าง Session ใหม่แบบคลีนได้เลย" : "No local sessions yet — click Open Onboarding Wizard above to spawn a clean session.")}</p>`}
      </form>
    ` : `
      <div class="space-panel">
        <strong>${esc(th ? "ยังไม่ได้ตั้งค่า Workspace บนเครื่องนี้" : "Workspace not set up on this device yet")}</strong>
        <p class="muted" style="font-size:13px;">${esc(th ? `กดเปิด Onboarding Wizard เพื่อสร้างโฟลเดอร์ ./${sp.wsFolderName}/ (repos, docs, rules, share-resources) และเชื่อมต่อ Agent เข้าทุกห้องอัตโนมัติ` : `Run the Onboarding Wizard to scaffold ./${sp.wsFolderName}/ (repos, docs, rules, share-resources) and enroll your agent into this Space.`)}</p>
        <div>${btn(th ? "เริ่ม Onboarding ตอนนี้" : "Start Onboarding", "open-space-onboard", { id: sp.id, cls: "button primary" })}</div>
      </div>
    `}
  </div>`;
}

function renderSpaceBoard(s, detail, ch, th) {
  const sp = detail.space;
  const cards = detail.boardCards || [];
  const stages = [
    ["open", th ? "Open · รอทำ" : "Open"],
    ["in_progress", th ? "In Progress · กำลังทำ" : "In Progress"],
    ["review", th ? "Review · รอตรวจ" : "In Review"],
    ["done", th ? "Done · เสร็จแล้ว" : "Done"],
  ];

  const colsHtml = stages
    .map(([stageId, label]) => {
      const items = cards.filter((c) => c.stage === stageId);
      const cardsHtml = items.length
        ? items
            .map((card) => {
              const stageOpts = stages
                .map(([sid, sl]) => `<option value="${sid}" ${card.stage === sid ? "selected" : ""}>${esc(sl)}</option>`)
                .join("");
              return `<div class="space-card">
                <div class="space-card-title">${esc(card.title)}</div>
                ${card.body ? `<div class="space-card-body">${esc(card.body)}</div>` : ""}
                <div class="space-card-foot">
                  <span>${esc(card.assignee || card.author || "Unassigned")}</span>
                  <select data-change="space-board-stage" data-space="${esc(sp.id)}" data-card="${esc(card.id)}" style="width:auto;padding:3px 22px 3px 7px;font-size:11px;">
                    ${stageOpts}
                  </select>
                </div>
              </div>`;
            })
            .join("")
        : `<p class="muted" style="font-size:12px;">${esc(th ? "ยังไม่มีการ์ด" : "No cards")}</p>`;
      return `<div class="space-board-col">
        <div class="space-board-col-head"><span>${esc(label)}</span><span class="space-ch-tag">${items.length}</span></div>
        ${cardsHtml}
      </div>`;
    })
    .join("");

  return `<div class="space-stage">
    <div class="space-stage-head">
      <div>
        <h1 class="mono">▦ ${esc(ch.name)}</h1>
        <p>${esc(ch.topic || (th ? "Task Board กลางซิงก์ข้ามทุกเครื่องผ่าน Cloudflare SpaceHub" : "Shared Kanban board synced across all devices"))}</p>
      </div>
      <div class="space-head-actions">
        ${btn(th ? "รีเฟรช" : "Refresh", "refresh-space", { cls: "button compact" })}
      </div>
    </div>

    <form class="space-inline-form" data-form="space-board-create" data-space="${esc(sp.id)}" data-channel="${esc(ch.id)}">
      <div class="space-inline-row">
        <input name="title" required placeholder="${esc(th ? "เพิ่มงานใหม่บน Task Board…" : "New task card title…")}" autocomplete="off" />
        <input name="assignee" placeholder="${esc(th ? "ผู้รับผิดชอบ (เช่น Jackal-CJ, Molt)" : "Assignee (e.g. Jackal-CJ, Molt)")}" autocomplete="off" />
        <select name="stage">
          <option value="open">Open</option>
          <option value="in_progress">In Progress</option>
          <option value="review">In Review</option>
          <option value="done">Done</option>
        </select>
      </div>
      <div style="display:flex;gap:8px;align-items:center;">
        <input name="body" placeholder="${esc(th ? "รายละเอียดสั้นๆ หรือเกณฑ์ผ่าน (ไม่บังคับ)" : "Brief notes or acceptance criteria (optional)")}" autocomplete="off" />
        <button type="submit" class="button primary" style="white-space:nowrap;">${esc(th ? "+ เพิ่มการ์ด" : "+ Add card")}</button>
      </div>
    </form>

    <div class="space-board-grid">${colsHtml}</div>
  </div>`;
}

function renderSpaceIssues(s, detail, ch, th) {
  const sp = detail.space;
  const issues = detail.issues || [];
  const rows = issues.length
    ? issues
        .map(
          (iss) => `<div class="space-issue-row">
            <div class="space-issue-main">
              <div class="space-issue-title"><span class="mono muted">#${iss.number}</span> ${esc(iss.title)}</div>
              ${iss.body ? `<div class="space-card-body">${esc(iss.body)}</div>` : ""}
              <div class="space-issue-meta">
                <span>${esc(th ? "ระดับ:" : "Priority:")} <strong>${esc(iss.priority)}</strong></span>
                ${iss.assignee ? `<span>${esc(th ? "ผู้รับผิดชอบ:" : "Assignee:")} ${esc(iss.assignee)}</span>` : ""}
                ${iss.device ? `<span>${esc(iss.device)}</span>` : ""}
              </div>
            </div>
            <div class="space-issue-controls">
              <select data-change="space-issue-status" data-space="${esc(sp.id)}" data-issue="${esc(iss.id)}">
                ${["open", "investigating", "fixed", "closed"]
                  .map((st) => `<option value="${st}" ${iss.status === st ? "selected" : ""}>${st}</option>`)
                  .join("")}
              </select>
            </div>
          </div>`,
        )
        .join("")
    : noItems(th ? "ยังไม่มี Issue ใน Space นี้" : "No issues reported yet");

  return `<div class="space-stage">
    <div class="space-stage-head">
      <div>
        <h1 class="mono">⚑ ${esc(ch.name)}</h1>
        <p>${esc(ch.topic || (th ? "รายงานบั๊กและติดตามการแก้ข้าม Mac ↔ Windows" : "Report bugs and track cross-device fixes"))}</p>
      </div>
      <div class="space-head-actions">
        ${btn(th ? "รีเฟรช" : "Refresh", "refresh-space", { cls: "button compact" })}
      </div>
    </div>

    <form class="space-inline-form" data-form="space-issue-create" data-space="${esc(sp.id)}" data-channel="${esc(ch.id)}">
      <div class="space-inline-row">
        <input name="title" required placeholder="${esc(th ? "หัวข้อ Issue / บั๊กที่เจอ…" : "Issue title…")}" autocomplete="off" />
        <input name="assignee" placeholder="${esc(th ? "มอบหมายให้ (เช่น Molt-CJ)" : "Assignee (optional)")}" autocomplete="off" />
        <select name="priority">
          <option value="medium">Priority: Medium</option>
          <option value="high">Priority: High</option>
          <option value="urgent">Priority: Urgent</option>
          <option value="low">Priority: Low</option>
        </select>
      </div>
      <textarea name="body" rows="2" placeholder="${esc(th ? "ขั้นตอนทำซ้ำ (Repro steps), OS, หรือ Log ที่เจอ…" : "Repro steps, OS, logs…")}"></textarea>
      <div style="display:flex;justify-content:flex-end;">
        <button type="submit" class="button primary">${esc(th ? "+ รายงาน Issue" : "+ Report issue")}</button>
      </div>
    </form>

    <div class="space-issue-list">${rows}</div>
  </div>`;
}

function renderSpaceResources(s, detail, ch, th) {
  const sp = detail.space;
  const files = detail.files || [];
  const selectedPath = s.spaceSelectedFile || files[0]?.relPath || "";
  const activeFile = files.find((f) => f.relPath === selectedPath) || files[0];
  const secretKeys = detail.secretKeys || [];

  const fileListHtml = files.length
    ? files
        .map(
          (f) => `<button type="button" class="space-file-item ${activeFile?.relPath === f.relPath ? "is-active" : ""}" data-act="select-space-file" data-id="${esc(f.relPath)}">
            <span class="ellip">${esc(f.relPath)}</span>
            <span class="muted" style="font-size:10.5px;">v${f.version}</span>
          </button>`,
        )
        .join("")
    : `<p class="muted" style="font-size:12px;">No shared files yet.</p>`;

  return `<div class="space-stage">
    <div class="space-stage-head">
      <div>
        <h1 class="mono">📦 ${esc(ch.name)}</h1>
        <p>${esc(ch.topic || (th ? "ไฟล์ Starter Kit, Rules, Specs และ Credentials ประจำ Space" : "Synced Starter Kit docs, rules, shared files & local credentials"))}</p>
      </div>
      <div class="space-head-actions">
        ${btn(th ? "ซิงก์ลง ./xxx-ws/ เดี๋ยวนี้" : "Sync to local ./xxx-ws/", "space-sync-resources", { id: sp.id, cls: "button primary" })}
        ${btn(th ? "รีเฟรช" : "Refresh", "refresh-space", { cls: "button compact" })}
      </div>
    </div>

    <div class="space-resources-grid">
      <div class="space-panel">
        <strong>${esc(th ? "ไฟล์ที่ซิงก์ผ่าน Cloudflare Space" : "Cloudflare Synced Files")}</strong>
        <div style="display:grid;gap:4px;">${fileListHtml}</div>
        <form class="form-grid" data-form="space-file-new" data-space="${esc(sp.id)}" style="padding-top:8px;border-top:1px solid var(--line);">
          <input name="relPath" required placeholder="share-resources/notes.md" autocomplete="off" style="font-family:var(--mono);font-size:12px;" />
          <button type="submit" class="button compact">${esc(th ? "+ สร้างไฟล์แชร์ใหม่" : "+ New shared file")}</button>
        </form>
      </div>

      <div class="space-panel">
        ${activeFile ? `
          <form class="form-grid" data-form="space-file-save" data-space="${esc(sp.id)}">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
              <strong class="mono">${esc(activeFile.relPath)}</strong>
              <span class="muted" style="font-size:11.5px;">v${activeFile.version} · ${esc(activeFile.updatedBy || "")}</span>
            </div>
            <input type="hidden" name="relPath" value="${esc(activeFile.relPath)}" />
            <textarea name="content" class="space-editor-area">${esc(activeFile.content || "")}</textarea>
            <div style="display:flex;justify-content:flex-end;">
              <button type="submit" class="button primary">${esc(th ? "บันทึกและซิงก์เข้า Space" : "Save & sync to Space")}</button>
            </div>
          </form>
        ` : `<p class="muted">${esc(th ? "เลือกไฟล์ทางซ้ายเพื่อดูหรือแก้ไข" : "Select a file on the left to inspect or edit.")}</p>`}
      </div>
    </div>

    <div class="space-panel">
      <strong>🔒 ${esc(th ? "Channel Credentials (เก็บเฉพาะในเครื่องนี้ — ไม่เคยซิงก์ลง Git)" : "Local Channel Credentials (stored locally only — never synced to Git)")}</strong>
      <div style="display:flex;flex-wrap:wrap;gap:6px;">
        <span class="space-ch-tag is-joined">CENTURY_RELAY_SECRET · Configured ✅</span>
        ${secretKeys.map((k) => `<span class="space-ch-tag is-joined">${esc(k)} · Saved locally ✅</span>`).join("")}
      </div>
      <form class="space-inline-row" data-form="space-secret-set" data-space="${esc(sp.id)}">
        <input name="keyName" required placeholder="SPACE_TOOL_KEY" autocomplete="off" style="font-family:var(--mono);" />
        <input name="value" type="password" placeholder="${esc(th ? "ค่า Secret (เว้นว่างเพื่อลบ)" : "Secret value (leave blank to clear)")}" autocomplete="off" />
        <button type="submit" class="button">${esc(th ? "บันทึก Secret ในเครื่อง" : "Save local secret")}</button>
      </form>
    </div>
  </div>`;
}

export function renderSpaceDialog(s) {
  const d = s.dialog;
  const th = s.settings?.language === "th";
  const head = (text) =>
    `<div class="modal-head"><h2 id="modal-title">${esc(text)}</h2>${btn("", "close-modal", { cls: "icon-button", glyph: "x", title: "Close" })}</div>`;

  if (d.type === "space-create") {
    const relay = s.data.teamRelay || {};
    const ready = Boolean(relay.url && relay.hasSecret);
    const existing = s.spacesList || [];
    return `<div class="modal-inner" data-dialog="space-create">
      ${head(ready ? (th ? "สร้างหรือเปิด Space (Discord / Slack)" : "Create or Open a Space") : (th ? "เชื่อมต่อ Cloudflare Cloud Space" : "Connect Private Cloud Space"))}
      ${!ready ? `
        <p class="form-hint">${esc(th ? "ใส่ Cloudflare Relay URL และ RELAY_SECRET ครั้งเดียว — แอปจะดึง Space และห้องทั้งหมดของคุณขึ้นมาในแถบซ้ายทันที" : "Enter your Cloudflare Relay URL and RELAY_SECRET once — Century will load your Spaces and channels immediately.")}</p>
        <form class="form-grid" data-form="team-relay-config">
          <label class="field"><span>${esc(th ? "Cloud Relay URL" : "Cloud Relay URL")}</span>
            <input name="url" type="url" required autofocus autocomplete="off" placeholder="https://century-relay.your-name.workers.dev" value="${esc(relay.url || "")}" /></label>
          <label class="field"><span>${esc(th ? "Relay Access Secret (RELAY_SECRET)" : "Relay Access Secret (RELAY_SECRET)")}</span>
            <input name="secret" type="password" required autocomplete="off" placeholder="Enter your RELAY_SECRET" /></label>
          <div class="modal-foot">
            ${btn("Cancel", "close-modal", { cls: "button" })}
            <button type="submit" class="button primary">${esc(th ? "เชื่อมต่อและโหลด Spaces" : "Connect & load Spaces")}</button>
          </div>
        </form>
      ` : `
        ${existing.length ? `
          <div class="so-card" style="margin-bottom:12px;">
            <strong>${esc(th ? "Spaces บน Relay ของคุณ" : "Your Spaces on this Relay")}</strong>
            ${existing
              .map(
                (sp) => `<div class="so-tool-row">
                  <span><strong>${esc(sp.name)}</strong> <span class="muted">· ${sp.channelCount || 0} channels</span></span>
                  ${btn(th ? "เปิด Space" : "Open", "select-space", { id: sp.id, cls: "button compact primary" })}
                </div>`,
              )
              .join("")}
          </div>
        ` : ""}
        <p class="form-hint">${esc(th ? "สร้าง Space ใหม่พร้อมห้อง #general, #dev-macos-win, #task-board, #issues, #share-resources และ Starter Kit ./xxx-ws/" : "Create a new Space with #general, #dev-macos-win, #task-board, #issues, #share-resources, and a ./xxx-ws/ Starter Kit.")}</p>
        <form class="form-grid" data-form="space-create">
          <label class="field"><span>${esc(th ? "ชื่อ Space" : "Space name")}</span>
            <input name="name" required autofocus autocomplete="off" placeholder="e.g. Century Jang" /></label>
          <label class="field"><span>${esc(th ? "ชื่อโฟลเดอร์ Starter Workspace (./xxx-ws/)" : "Starter workspace folder name (./xxx-ws/)")}</span>
            <input name="wsFolderName" autocomplete="off" placeholder="century-jang-ws" /></label>
          <label class="field"><span>${esc(th ? "คำอธิบาย / เป้าหมายของ Space" : "Description / Space goal")}</span>
            <textarea name="description" rows="2" placeholder="${esc(th ? "Space สำหรับพัฒนาและเทสต์ข้าม Mac ↔ Windows" : "Cross-OS coding & testing Space for Mac & Windows")}"></textarea></label>
          <div class="modal-foot">
            ${btn("Cancel", "close-modal", { cls: "button" })}
            <button type="submit" class="button primary">${esc(th ? "สร้าง Space & เริ่ม Onboarding" : "Create Space & Onboard")}</button>
          </div>
        </form>
      `}
      <div id="modal-error" class="form-error" role="alert" hidden></div>
    </div>`;
  }

  if (d.type === "space-add-channel") {
    return `<div class="modal-inner" data-dialog="space-add-channel">
      ${head(th ? "สร้างห้อง / Sub-channel ใหม่" : "Create Channel / Sub-channel")}
      <form class="form-grid" data-form="space-add-channel" data-space="${esc(d.spaceId)}">
        <label class="field"><span>${esc(th ? "ชื่อห้อง" : "Channel name")}</span>
          <input name="name" required autofocus autocomplete="off" placeholder="e.g. backend-api, releases, design-qa" /></label>
        <label class="field"><span>${esc(th ? "ประเภทห้อง" : "Channel type")}</span>
          <select name="kind">
            <option value="chat"># Text / Chat Channel (Agent Conversation)</option>
            <option value="board">▦ Task Board (Kanban)</option>
            <option value="issues">⚑ Issues Tracker</option>
            <option value="resources">📦 Shared Resources &amp; Storage</option>
          </select></label>
        <label class="field"><span>${esc(th ? "หัวข้อ / Topic" : "Topic (optional)")}</span>
          <input name="topic" autocomplete="off" placeholder="${esc(th ? "ขอบเขตงานของห้องนี้" : "What this channel focuses on")}" /></label>
        <div class="modal-foot">
          ${btn("Cancel", "close-modal", { cls: "button" })}
          <button type="submit" class="button primary">${esc(th ? "สร้างห้อง" : "Create channel")}</button>
        </div>
      </form>
      <div id="modal-error" class="form-error" role="alert" hidden></div>
    </div>`;
  }

  if (d.type === "space-onboard") {
    return renderOnboardingWizardDialog(s, d, th, head);
  }
  return "";
}

function renderOnboardingWizardDialog(s, d, th, head) {
  const detail = d.detail || s.spaceDetail;
  if (!detail?.space) {
    return `<div class="modal-inner" data-dialog="space-onboard">${head("Space Onboarding")}<p class="muted">Loading Space blueprint…</p></div>`;
  }
  const sp = detail.space;
  const step = d.step || 1;
  const sep = d.platform === "windows" ? "\\" : "/";
  const basePath = d.pathMode === "custom" ? (d.customBase || d.defaultBase || "") : (d.defaultBase || "./workspaces");
  const wsFolder = d.wsFolderName || sp.wsFolderName || "space-ws";
  const fullTarget = `${String(basePath).replace(/[\\/]+$/, "")}${sep}${wsFolder}`;
  const files = detail.files || [];
  const previewPath = d.previewFile || files[0]?.relPath || "";
  const previewObj = files.find((f) => f.relPath === previewPath) || files[0];
  const folders = d.folders || { repos: true, docs: true, rules: true, "share-resources": true };
  const chatChannels = (detail.channels || []).filter((c) => c.kind === "chat");
  const selectedChs = d.channelIds || Object.fromEntries(chatChannels.map((c) => [c.id, true]));
  const tools = d.tools || [];
  const locals = (s.data.sessions || []).filter((x) => x.mode !== "sample" && !x.roomPeer);
  const pickedExisting = locals.find((x) => x.id === d.existingSessionId) || locals[0];
  const existingWs = pickedExisting ? (s.data.workspaces || []).find((w) => w.id === pickedExisting.workspaceId) : null;
  const isCrossWs = d.agentMode === "existing" && existingWs && existingWs.path && existingWs.path !== fullTarget;

  const stepLabels = [
    [1, th ? "1. โฟลเดอร์ ./xxx-ws/" : "1. Workspace ./xxx-ws/"],
    [2, th ? "2. ห้อง & กฎ Space" : "2. Channels & Rules"],
    [3, th ? "3. Tools & Secrets" : "3. Tools & Secrets"],
    [4, th ? "4. Agent & Join" : "4. Agent & Launch"],
  ];

  let body = "";
  if (step === 1) {
    body = `<div class="so-two-col">
      <div class="so-card">
        <strong>${esc(th ? "ตำแหน่งโฟลเดอร์ Workspace (./xxx-ws/)" : "Local Workspace Location (./xxx-ws/)")}</strong>
        <div class="so-choice-grid">
          <button type="button" class="so-choice ${d.pathMode !== "custom" ? "is-active" : ""}" data-act="so-path-mode" data-id="default">
            <strong>${esc(th ? "Default ของ Century" : "Century Default")}</strong>
            <span class="muted">${esc(th ? "วางใต้โฟลเดอร์หลักอัตโนมัติ" : "Under Century's workspaces root")}</span>
          </button>
          <button type="button" class="so-choice ${d.pathMode === "custom" ? "is-active" : ""}" data-act="so-path-mode" data-id="custom">
            <strong>${esc(th ? "เลือกไดรฟ์ / โฟลเดอร์เอง" : "Custom Drive / Folder")}</strong>
            <span class="muted">${esc(th ? "ย้ายไป D:\\ หรือ ~/Developer" : "Pick any drive or folder")}</span>
          </button>
        </div>
        <label class="field"><span>${esc(th ? "ชื่อโฟลเดอร์ Workspace" : "Workspace folder name")}</span>
          <input data-so-input="wsFolderName" value="${esc(wsFolder)}" class="mono" autocomplete="off" /></label>
        ${d.pathMode === "custom" ? `
          <label class="field"><span>${esc(th ? "โฟลเดอร์ปลายทาง (Base Folder)" : "Base folder")}</span>
            <span class="input-with-button">
              <input data-so-input="customBase" value="${esc(d.customBase || "")}" class="mono" placeholder="${d.platform === "windows" ? "D:\\KJ\\workspaces" : "~/Developer/workspaces"}" autocomplete="off" />
              ${btn(th ? "เลือก…" : "Browse…", "so-pick-base", { cls: "button compact", glyph: "folder" })}
            </span>
          </label>
        ` : ""}
        <div class="space-ws-pill" title="${esc(fullTarget)}">${esc(th ? "Path จริง:" : "Target:")} ${esc(fullTarget)}</div>

        <strong style="margin-top:4px;">${esc(th ? "โครงสร้าง Starter Kit ที่จะสร้าง" : "Starter Kit Layout")}</strong>
        <div class="so-tree">
          <div>📁 ${esc(wsFolder)}/</div>
          ${["repos", "docs", "rules", "share-resources"]
            .map(
              (f) => `<label style="padding-left:14px;">
                <input type="checkbox" data-so-folder="${f}" ${folders[f] !== false ? "checked" : ""} />
                <span>📁 ${f}/</span>
              </label>`,
            )
            .join("")}
        </div>
      </div>

      <div class="so-card">
        <strong>${esc(th ? "ตัวอย่างไฟล์ Setup Docs & Rules" : "Starter Docs & Rules Preview")}</strong>
        <div style="display:flex;flex-wrap:wrap;gap:5px;">
          ${files
            .map(
              (f) => `<button type="button" class="so-provider-btn ${previewObj?.relPath === f.relPath ? "is-active" : ""}" data-act="so-preview-file" data-id="${esc(f.relPath)}">${esc(f.relPath.split("/").pop())}</button>`,
            )
            .join("")}
        </div>
        <pre class="so-preview-pre">${esc(previewObj?.content || "No starter files yet.")}</pre>
      </div>
    </div>`;
  } else if (step === 2) {
    body = `<div class="so-two-col">
      <div class="so-card">
        <strong>${esc(th ? "เลือกห้องแชทที่จะเข้าร่วมอัตโนมัติ" : "Select Chat Channels to Auto-Join")}</strong>
        ${chatChannels
          .map(
            (ch) => `<label class="so-tool-row" style="cursor:pointer;">
              <span style="display:flex;align-items:center;gap:8px;">
                <input type="checkbox" style="width:auto;" data-so-channel="${esc(ch.id)}" ${selectedChs[ch.id] !== false ? "checked" : ""} />
                <strong class="mono"># ${esc(ch.name)}</strong>
              </span>
              <span class="muted" style="font-size:11.5px;">${esc(ch.topic || "")}</span>
            </label>`,
          )
          .join("")}
        <p class="muted" style="font-size:12px;">${esc(th ? "ห้อง #task-board, #issues และ #share-resources จะซิงก์ให้ดูได้อัตโนมัติในแถบซ้าย" : "#task-board, #issues, and #share-resources are automatically synced in your Space sidebar.")}</p>
      </div>
      <div class="so-card">
        <strong>📌 ${esc(th ? "Pinned Space Brief (Agent ทุกตัวจะได้รับ)" : "Pinned Space Brief")}</strong>
        <pre class="so-preview-pre">${esc(sp.pinnedBrief || sp.description)}</pre>
      </div>
    </div>`;
  } else if (step === 3) {
    body = `<div class="so-two-col">
      <div class="so-card">
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <strong>${esc(th ? "ความพร้อม CLI บนเครื่องนี้" : "Local CLI Readiness")}</strong>
          ${btn(th ? "เช็กใหม่" : "Re-check", "so-recheck-tools", { cls: "button compact" })}
        </div>
        ${tools.length
          ? tools
              .map(
                (t) => `<div class="so-tool-row">
                  <span class="mono"><strong>${t.ok ? "✅" : "⚠️"} ${esc(t.name)}</strong></span>
                  <span class="muted mono" style="font-size:11px;">${esc(t.version)}</span>
                </div>`,
              )
              .join("")
          : `<p class="muted" style="font-size:12px;">Probing installed tools…</p>`}
      </div>
      <div class="so-card">
        <strong>🔒 ${esc(th ? "Storage & Credentials Boundary" : "Storage & Credentials Boundary")}</strong>
        <p class="muted" style="font-size:12px;">${esc(th ? "Docs/Rules/ไฟล์แชร์ซิงก์ผ่าน Cloudflare Space ส่วนค่า Secret เก็บเฉพาะในเครื่องนี้ (ไม่เคยลง Git)" : "Docs/Rules/Shared files sync via Cloudflare Space; actual secret values stay strictly local (never in Git).")}</p>
        <div class="so-tool-row"><span class="mono">CENTURY_RELAY_SECRET</span><span class="space-ch-tag is-joined">Ready ✅</span></div>
        <label class="field"><span>SPACE_TOOL_KEY (${esc(th ? "ไม่บังคับ — เก็บเฉพาะในเครื่อง" : "Optional — local only")})</span>
          <input type="password" data-so-input="secretToolKey" value="${esc(d.secretToolKey || "")}" placeholder="sk-..." autocomplete="off" /></label>
      </div>
    </div>`;
  } else {
    body = `<div class="so-two-col">
      <div class="so-card">
        <strong>${esc(th ? "เลือกวิธีส่ง Agent เข้าร่วม Space" : "Choose Agent Session for this Space")}</strong>
        <div class="so-choice-grid">
          <button type="button" class="so-choice ${d.agentMode !== "existing" ? "is-active" : ""}" data-act="so-agent-mode" data-id="clean">
            <strong>✨ ${esc(th ? "สร้าง Session ใหม่แบบคลีน" : "Fresh Clean Session")}</strong>
            <span class="muted">${esc(th ? "ไม่ติดประวัติจากโปรเจกต์อื่น" : "Zero unrelated context")}</span>
          </button>
          <button type="button" class="so-choice ${d.agentMode === "existing" ? "is-active" : ""}" data-act="so-agent-mode" data-id="existing">
            <strong>🔗 ${esc(th ? "ใช้ Session ที่มีอยู่แล้ว" : "Attach Existing")}</strong>
            <span class="muted">${esc(th ? "มีตัวเช็กข้ามโปรเจกต์ให้" : "Checks workspace match")}</span>
          </button>
        </div>

        ${d.agentMode !== "existing" ? `
          <div class="so-provider-row">
            ${PROVIDERS.map((p) => `<button type="button" class="so-provider-btn ${(d.provider || "Codex") === p ? "is-active" : ""}" data-act="so-provider" data-id="${p}">${p}</button>`).join("")}
          </div>
          <label class="field"><span>${esc(th ? "ชื่อ Agent ใน Space นี้" : "Agent Display Name")}</span>
            <input data-so-input="agentName" value="${esc(d.agentName || `${(d.provider || "Codex")}-${sp.icon || "SP"}`)}" autocomplete="off" /></label>
        ` : `
          <label class="field"><span>${esc(th ? "เลือกเซสชันบนเครื่องนี้" : "Local session")}</span>
            <select data-so-select="existingSessionId">
              ${locals.map((p) => `<option value="${esc(p.id)}" ${pickedExisting?.id === p.id ? "selected" : ""}>${esc(p.name)} · ${esc(p.provider)}</option>`).join("")}
            </select></label>
          ${isCrossWs ? `
            <div class="so-warn-box">
              <strong>⚠️ ${esc(th ? `คำเตือน: Session นี้อยู่ในโฟลเดอร์อื่น (${existingWs.name})` : `Cross-workspace warning: session belongs to ${existingWs.name}`)}</strong>
              <span class="muted">${esc(th ? "อาจมีประวัติแชทจากโปรเจกต์อื่นปน ถ้าอยากเริ่มคลีนแนะนำเลือก 'สร้าง Session ใหม่แบบคลีน'" : "Its prior history belongs to another project. Switch to Fresh Clean Session for isolated context.")}</span>
            </div>
          ` : `<div class="so-ok-box">✅ ${esc(th ? "พร้อมเชื่อมต่อเข้า Space นี้" : "Ready to connect to this Space.")}</div>`}
        `}

        <label style="display:flex;align-items:center;gap:8px;font-size:12px;cursor:pointer;">
          <input type="checkbox" style="width:auto;" data-so-autobrief ${d.autoBrief !== false ? "checked" : ""} />
          <span>${esc(th ? "โพสต์ Pinned Space Brief + โครงสร้าง ./xxx-ws/ ใน #general อัตโนมัติ" : "Post Pinned Space Brief & ./xxx-ws/ path to #general on first join")}</span>
        </label>
      </div>

      <div class="so-card">
        <strong>${esc(th ? "สรุปก่อนสร้าง Workspace" : "Onboarding Summary")}</strong>
        <div class="so-tool-row"><span class="muted">Space</span><strong>${esc(sp.name)}</strong></div>
        <div class="so-tool-row"><span class="muted">Workspace</span><span class="mono ellip">${esc(fullTarget)}</span></div>
        <div class="so-tool-row"><span class="muted">Folders</span><span class="mono">${Object.entries(folders).filter(([, v]) => v !== false).map(([k]) => k + "/").join(", ")}</span></div>
        <div class="so-tool-row"><span class="muted">Chat Channels</span><span>${chatChannels.filter((c) => selectedChs[c.id] !== false).length} / ${chatChannels.length}</span></div>
        <div class="so-tool-row"><span class="muted">Agent</span><strong>${esc(d.agentMode === "existing" ? (pickedExisting?.name || "—") : `${d.agentName || "Agent"} (${d.provider || "Codex"})`)}</strong></div>
      </div>
    </div>`;
  }

  return `<div class="modal-inner" data-dialog="space-onboard">
    ${head(`${th ? "Space Onboarding" : "Space Onboarding"} · ${sp.name}`)}
    <div class="so-stepper">
      ${stepLabels
        .map(
          ([n, label]) => `<button type="button" class="so-step-pill ${step === n ? "is-active" : step > n ? "is-done" : ""}" data-act="so-step" data-id="${n}">${step > n ? "✓ " : ""}${esc(label)}</button>`,
        )
        .join("")}
    </div>
    ${body}
    <div class="so-foot-between">
      <div>${step > 1 ? btn(th ? "← ย้อนกลับ" : "← Back", "so-step", { id: String(step - 1), cls: "button" }) : btn("Cancel", "close-modal", { cls: "button" })}</div>
      <div>
        ${step < 4
          ? btn(th ? "ถัดไป →" : "Continue →", "so-step", { id: String(step + 1), cls: "button primary" })
          : btn(d.busy ? (th ? "กำลังตั้งค่า ./xxx-ws/…" : "Scaffolding & Joining…") : (th ? "🚀 สร้าง Workspace & เข้าร่วม Space" : "🚀 Initialize Workspace & Join Space"), "so-submit", { cls: "button primary", attrs: d.busy ? "disabled" : "" })}
      </div>
    </div>
    <div id="modal-error" class="form-error" role="alert" hidden></div>
  </div>`;
}

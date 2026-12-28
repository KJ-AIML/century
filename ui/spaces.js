import { esc, btn, noItems, icon, sessionSignal, statusWords, withHeartbeat, activityLine } from "./visuals.js";
import { wordHint } from "./words.js";
import { L, T, channelTopic } from "./chat-th.js";
import { contextMeter } from "./context-care.js";
import { sideRow, sideLabel, sideIconButton, withPresence, presenceOf } from "./sidebar.js";
import { activeRelay, relayBadge, relayPicker, selectedRelay } from "./space-relay.js";
import { spaceBoard, boardSkeleton, boardError } from "./board.js";
import { introActive, introPage, welcomePage, spaceSetup } from "./first-run.js";
import { templatePicker } from "./setup-edit.js";
import { spaceIssues, spaceResources, issueDialog, resolveDialog } from "./space-work.js";
import { cardDialog } from "./space-cards.js";
import { cardPage, openCard } from "./card-page.js";
import { channelUnread, unreadRow, railMark } from "./unread.js";
import { archivedSection, muteMark, channelDialog, readMuted, isChannelMuted } from "./channels.js";
import { memberRemoveDialog } from "./members.js";
import { spaceTools, spaceSettingsPage, spaceAdminDialog, spaceTileMark, spaceColor, localAgentSession, isLeftHere, spaceLeftPage, spaceBrief } from "./space-admin.js";
import { roleBadge } from "./agent-profile.js";
import { railItems } from "./space-groups.js";
import * as sk from "./skeleton.js";
import { agentFace } from "./faces.js";
import { memoryPage, openNotes } from "./memory.js";
import { agentListPrefs, isOnline, onlineFirst, rowDetail, tableHead } from "./agent-lists.js";

// Blind user 2 #10: "Create channel" joins the creating device to its new chat channel right away
// (desktop.spaceJoinChannel, the same 1-click join), so it lands in the conversation instead of a
// "Join #x in 1 click" page. Which agents: this device's agents in #general (or its first joined
// chat channel), else its setup agent (the newest agent in the Space's folder). Agents of other
// devices are never joined from here: each device seats its own agents, so the other device
// joins the channel on its side (its participants dialog says so, with "Ask <device> to add it").
export function creatorAgents(s, detail) {
  if (!detail?.local) return [];
  const mine = (s.data?.sessions || []).filter((x) => x.mode !== "sample" && !x.roomPeer);
  const chats = new Map((detail.channels || []).filter((c) => c.kind === "chat").map((c) => [c.id, c]));
  const bound = (detail.localChannels || []).filter((r) => chats.has(r.channelId) && (r.kind || "chat") === "chat");
  const home = bound.find((r) => chats.get(r.channelId).name === "general") || bound[0];
  const links = s.data?.participants ?? mine.map((x) => ({ taskId: x.taskId, sessionId: x.id }));
  if (home) {
    const ids = new Set(links.filter((l) => l.taskId === home.localTaskId).map((l) => l.sessionId));
    const picked = mine.filter((x) => ids.has(x.id));
    if (picked.length) return picked.map((x) => x.id);
  }
  const inWs = mine.filter((x) => x.workspaceId === detail.local.workspaceId)
    .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));
  return inWs.length ? [inWs[0].id] : [];
}

// What one "Sync resources" did, as one sentence for the notice (plain text, shown with textContent).
// A file changed on this computer is never overwritten by a sync (it comes back in `conflicts`):
// say so, name the first few, and put rules/ first, because every agent in the workspace follows it.
export function syncSummary(res) {
  const count = Number(res?.syncedCount) || 0;
  const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
  // The folder name, not the whole path: a long temp or Windows path made the notice cover the page.
  const folder = String(res?.localWsPath || "").replace(/[\\/]+$/, "").split(/[\\/]/).pop();
  let text = T(`Synced ${plural(count, "shared file")} to ${folder ? folder + "/" : "the workspace"}.`, `ซิงก์ไฟล์ที่แชร์ ${count} ไฟล์ไปที่ ${folder ? folder + "/" : "โปรเจกต์"} แล้ว`);
  const conflicts = Array.isArray(res?.conflicts) ? res.conflicts.filter((p) => typeof p === "string") : [];
  if (conflicts.length) {
    const ordered = [...conflicts.filter((p) => p.startsWith("rules/")), ...conflicts.filter((p) => !p.startsWith("rules/"))];
    const shown = ordered.slice(0, 3).join(", ");
    const more = ordered.length > 3 ? T(` and ${ordered.length - 3} more`, ` และอีก ${ordered.length - 3} ไฟล์`) : "";
    text += T(` Kept ${plural(conflicts.length, "file")} changed on this computer: ${shown}${more}.`, ` เก็บฉบับที่แก้บนเครื่องนี้ไว้ ${conflicts.length} ไฟล์: ${shown}${more}`);
    if (ordered[0].startsWith("rules/")) text += T(" Check rules/ first: every agent here follows it.", " ดู rules/ ก่อน เพราะเอเจนต์ทุกตัวที่นี่ทำตามไฟล์นี้");
  }
  const skipped = Array.isArray(res?.skipped) ? res.skipped.length : 0;
  if (skipped) text += T(` Skipped ${plural(skipped, "file")} outside docs/, rules/ and share-resources/.`, ` ข้าม ${skipped} ไฟล์ที่อยู่นอก docs/, rules/ และ share-resources/`);
  // R6: with conflicts the notice gets a Review action that opens the conflict list.
  return { text, hold: conflicts.length > 0 || skipped > 0, review: conflicts.length };
}

// The Table mark (31 x 11 pixel grid) for the Local tile; colours come from shell.css tokens.
export const TABLE_MARK = '<svg class="table-mark" viewBox="0 0 31 11" shape-rendering="crispEdges" aria-hidden="true">' +
  '<path class="mk-coral" d="M3 1h5v1h-5zM2 2h7v1h-7zM2 3h2v1h-2zM5 3h1v1h-1zM7 3h2v1h-2zM2 4h2v1h-2zM5 4h1v1h-1zM7 4h2v1h-2zM2 5h7v1h-7zM2 6h7v1h-7z"/>' +
  '<path class="mk-saffron" d="M13 0h5v1h-5zM12 1h7v1h-7zM12 2h2v1h-2zM15 2h1v1h-1zM17 2h2v1h-2zM12 3h2v1h-2zM15 3h1v1h-1zM17 3h2v1h-2zM12 4h7v1h-7zM12 5h7v1h-7zM12 6h7v1h-7z"/>' +
  '<path class="mk-jade" d="M23 1h5v1h-5zM22 2h7v1h-7zM22 3h2v1h-2zM25 3h1v1h-1zM27 3h2v1h-2zM22 4h2v1h-2zM25 4h1v1h-1zM27 4h2v1h-2zM22 5h7v1h-7zM22 6h7v1h-7z"/>' +
  '<path class="mk-table" d="M0 7h31v1h-31z"/><path class="mk-table2" d="M0 8h31v1h-31zM2 9h2v1h-2zM27 9h2v1h-2zM2 10h2v1h-2zM27 10h2v1h-2z"/></svg>';

// Server rail (R1 shell): Local first with the Table mark, a hairline, one tile per Space, "+",
// then Help (Examples) at the bottom. The rail is visible at every window size.
export function renderServerRail(s) {
  const th = s.settings?.language === "th";
  const activeId = s.activeSpaceId || "";
  const isEmptyWelcome = Boolean(s.isEmptyWelcome);
  const tile = (sp) => {
    const active = activeId === sp.id;
    const mark = railMark(s, sp.id, th);
    // Blind test #5: the open Space counts from its live device list (the Members drawer's
    // Online), not the Space list read once at start, so the count no longer flips.
    const live = s.spaceDetail?.space?.id === sp.id && Array.isArray(s.spaceDetail.devices)
      ? s.spaceDetail.devices.filter((d) => d.online || d.isThisDevice).length : null;
    const online = live ?? sp.onlineDevices;
    // Blind user 2 (#9): name, count and letters come from the Space list, which every detail
    // read updates (app.js applySpaceSummary), so they follow a rename on the same sync tick.
    const left = isLeftHere(s, sp.id);
    const count = th ? `${sp.channelCount || 0} ห้อง` : `${sp.channelCount || 0} channel${sp.channelCount === 1 ? "" : "s"}`;
    const tip = left
      ? `${sp.name} · ${th ? "ออกจากเครื่องนี้แล้ว · เข้าร่วมอีกครั้งได้" : "Left on this device · Rejoin"}`
      : `${sp.name} · ${count}${online ? ` · ${online} ${th ? "ออนไลน์" : "online"}` : ""}${mark.label ? ` · ${mark.label}` : ""}`;
    const color = spaceColor(sp.color);
    return `<button type="button" class="server-pill ${active ? "is-active" : ""}${left ? " is-left" : ""}" data-act="select-space" data-id="${esc(sp.id)}"${color ? ` data-color="${color}"` : ""} title="${esc(tip)}" aria-label="${esc(tip)}"${active ? ' aria-current="page"' : ""}>
      <span aria-hidden="true">${esc(spaceTileMark(sp))}</span>
      ${online > 0 ? '<span class="server-online-dot" aria-hidden="true"></span>' : ""}${mark.html}
    </button>`;
  };
  // The saved order and groups of this device (space-groups.js).
  const items = railItems(s, { tile, letters: spaceTileMark, th });
  const addTip = th ? "สร้างหรือเชื่อมต่อ Space ใหม่" : "Create or connect a Space";
  // R11: on the Welcome no tile is "current" (design empty-*); the + tile stays plain.
  const addBtn = `<button type="button" class="server-pill is-add" data-act="open-space-create" title="${esc(addTip + " · " + wordHint("space"))}" aria-label="${esc(addTip)}"><span aria-hidden="true">+</span></button>`;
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

// R11: the Welcome (and, on a true first run, the three Table intro screens) live in first-run.js.
export function renderWelcomeEmptyPage(s) {
  return introActive(s) ? introPage(s) : welcomePage(s);
}

// R3 Space sidebar (design: IA.md section 1, render space-chat-*). Same row component as Local.
// Kept: .space-ch-btn / .is-active and data-act=select-space-channel on channel rows,
// open-space-add-channel, open-space-onboard (with the Space id) and refresh-space. The online-devices
// list moved into the Members drawer (R7, members.js).
export function renderSpaceSidebar(s) {
  const th = s.settings?.language === "th";
  const detail = s.spaceDetail;
  if (!detail || !detail.space) {
    // K-1: the Space name stays real when the Spaces list already knows it; the rows are blocks.
    const name = s.spacesList?.find(sp => sp.id === s.activeSpaceId)?.name;
    const head = `<div class="sb-head">${name ? `<span class="sb-place-name">${esc(name)}</span>` : sk.title(118)}<span class="sb-head-actions">${sk.icon(16)}${sk.icon(16)}</span></div>`;
    return sk.region(th ? "กำลังโหลด Space…" : "Loading Space…", head + (relayBadge(s) || `<div class="sk-side-badge">${sk.row(76)}</div>`) + spaceSidebarSkeleton(),
      { extra: "space-rail sb-space" });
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
  const notesOf = s.spaceDetail?.local?.workspaceId;
  // A section page (Tools & secrets, Space settings) or this Space's Needs you is open: no channel row is current.
  const elsewhere = Boolean(s.spaceSection) || s.view === "inbox";
  const needsHere = s.view === "inbox" && s.needsSpace === sp.id;

  const glyph = { board: "board", issues: "flag", resources: "box" };
  const manage = Boolean(detail.channelManage);
  const muted = s.chan?.muted || readMuted();
  const channelRow = (ch) => {
    const active = s.activeSpaceChannelId === ch.id && !elsewhere;
    const kind = glyph[ch.kind] ? ch.kind : "chat";
    const joined = localChMap.has(ch.id);
    const o = {
      act: "select-space-channel", id: ch.id, cls: "space-ch-btn" + (active ? " is-active" : ""), current: active,
      lead: icon(glyph[kind] || "hash", 16), label: ch.name, title: ch.topic ? `${ch.name} · ${channelTopic(ch.topic)}` : ch.name,
    };
    if (kind === "chat" && !joined) { o.pill = th ? "เข้าร่วม" : "Join"; o.muted = true; }
    // W2: unread posts and @mentions of you (ui/unread.js); the open channel reads as it goes.
    if (kind === "chat" && joined && !active) {
      const { unreadLabel, ...u } = unreadRow(s, channelUnread(s, detail, ch.id), th, isChannelMuted(sp.id, ch.id, muted));
      if (unreadLabel) { Object.assign(o, u); o.title = `${o.title} · ${unreadLabel}`; if (u.badge) o.cls += " has-mention"; }
    }
    // W2: this device muted it (local only); archived rows are dimmed under "Archived".
    const mute = muteMark(s, sp.id, ch.id, muted);
    if (mute) { o.meta = mute; o.muted = true; }
    if (ch.archived) o.muted = true;
    if (kind === "issues" && openIssues) o.count = openIssues;
    if (kind === "board" && cardCount) o.count = cardCount;
    if (kind === "resources") {
      if (fileCount) o.count = fileCount;
      if (conflicts) { o.dot = "warn"; o.title = T(`${ch.name} · ${conflicts} ${conflicts === 1 ? "file" : "files"} kept on this computer at the last sync`, `${ch.name} · เก็บฉบับของเครื่องนี้ไว้ ${conflicts} ไฟล์ตอนซิงก์ล่าสุด`); }
    }
    return sideRow(o);
  };
  const open = channels.filter((c) => !c.archived);
  const byKind = (kinds) => open.filter((c) => kinds.includes(glyph[c.kind] ? c.kind : "chat"));
  const chats = byKind(["chat"]), work = byKind(["board", "issues"]), resources = byKind(["resources"]);

  const invitationRelay = activeRelay(s);
  const menu = `<details class="sb-menu">
      <summary class="sb-place" title="${esc(sp.name)}"><span class="sb-place-name">${esc(sp.name)}</span>${icon("down", 13)}</summary>
      <div class="sb-menu-list" role="menu">
        <button type="button" role="menuitem" data-act="open-space-add-channel">${icon("plus", 14)}<span>${esc(th ? "เพิ่มห้อง" : "Add channel")}</span></button>
        ${manage ? `<button type="button" role="menuitem" data-act="chan-manage">${icon("list", 14)}<span>${esc(th ? "จัดการห้อง…" : "Manage channels…")}</span></button>` : ""}
        <button type="button" role="menuitem" data-act="space-sync-resources" data-id="${esc(sp.id)}">${icon("refresh", 14)}<span>${esc(th ? "ซิงก์ไฟล์ที่แชร์" : "Sync resources")}</span></button>
        <button type="button" role="menuitem" data-act="open-space-onboard" data-id="${esc(sp.id)}">${icon("settings", 14)}<span>${esc(th ? "ตั้งค่าอีกครั้ง" : "Run setup again")}</span></button>
        <button type="button" role="menuitem" data-act="refresh-space">${icon("refresh", 14)}<span>${esc(th ? "รีเฟรช" : "Refresh")}</span></button>
        <div class="sb-menu-sep" role="separator"></div>
        <button type="button" role="menuitem" data-act="invite-device" ${invitationRelay?.id && !invitationRelay.offline ? "" : "disabled"}>${icon("people", 14)}<span>${th ? "เชิญอุปกรณ์…" : "Invite a device…"}</span></button>
        <button type="button" role="menuitem" data-act="space-settings" data-id="${esc(sp.id)}">${icon("settings", 14)}<span>${esc(th ? "ตั้งค่า Space…" : "Space settings…")}</span></button>
      </div>
    </details>`;
  const header = `<div class="sb-head">${menu}<span class="sb-head-actions">${sideIconButton("plus", "open-space-add-channel", th ? "เพิ่มห้อง" : "Add channel")}${sideIconButton("settings", "space-settings", th ? "ตั้งค่า Space" : "Space settings", `data-id="${esc(sp.id)}"${s.spaceSection === "settings" ? ' aria-current="page"' : ""}`)}</span></div>${relayBadge(s)}`;
  const pathRow = local?.localWsPath
    ? `<div class="sb-path" title="${esc(local.localWsPath)}">${icon("folder", 14)}<span class="mono">${esc(local.localWsPath)}</span></div>`
    : `<div class="sb-path is-unset">${icon("folder", 14)}<span title="${esc(th ? "ยังไม่ได้ตั้งค่าบนเครื่องนี้" : "Not set up on this device")}">${esc(th ? "ยังไม่ตั้งค่า" : "Not set up here")}</span>${btn(th ? "ตั้งค่า" : "Set up", "open-space-onboard", { id: sp.id, cls: "sb-path-action" })}</div>`;

  // AT THE TABLE: agents grouped by device (online first). An agent row opens that agent: its
  // session when it runs on this device, otherwise its profile (device, status, Mention, Members).
  // The Members drawer opens from the size menu in the heading.
  const devices = (detail.devices || []).slice().sort((a, b) => Number(Boolean(b.online)) - Number(Boolean(a.online)));
  const membersChannel = (detail.localChannels || []).find((c) => c.kind === "chat" && channels.some((ch) => ch.id === c.channelId));
  // The same Running / Ready / Needs you / Offline (why) as everywhere (visuals.js sessionSignal).
  const known = new Map((s.data?.sessions || []).map((x) => [x.id, x]));
  const signalOf = (a) => !a.device.online && !a.device.isThisDevice
    ? { state: "offline", reason: "device offline", label: L("Offline") + " · " + L("device offline") }
    : sessionSignal(withHeartbeat(known.get(a.id), a) || { id: a.id, name: a.name, status: a.status }, null);
  // Blind user 2 (#6): a Space this device left shows no agents of its own at the table.
  const leftHere = isLeftHere(s, sp.id);
  const agents = onlineFirst(devices.flatMap((d) => (d.agents || []).map((a) => ({ ...a, device: d, signal: signalOf({ ...a, device: d }) })))
    .filter((a) => !leftHere || !localAgentSession(s, a)), (a) => a.signal);
  const prefs = agentListPrefs();
  const agentRows = agents.length
    ? agents.map((a) => {
        const mine = localAgentSession(s, a);
        const { sub, device } = rowDetail(prefs.size, a.signal, a, th);
        return sideRow({
        ...(mine ? { act: "session", id: mine.id, attrs: `data-size="${prefs.size}"` } : { act: "space-agent", attrs: `data-size="${prefs.size}" data-agent="${esc(a.id || "")}" data-name="${esc(a.name)}" data-device="${esc(a.device.deviceName || "")}"` }),
        cls: "sb-agent-row",
        lead: withPresence(agentFace(a, "sb-provider"), presenceOf(a.signal.state)),
        // Blind user 3 #4: what it is doing and when it last posted, at a glance (no hover).
        label: a.name, after: prefs.size === "names" ? "" : roleBadge(a.role || mine?.role) + contextMeter(mine, th), sub,
        title: `${a.name}${a.role || mine?.role ? " · " + (a.role || mine?.role) : ""} · ${a.provider} · ${a.device.deviceName} (${a.device.online || a.device.isThisDevice ? (th ? "ออนไลน์" : "online") : (th ? "ออฟไลน์" : "offline")}) · ${activityLine(a.signal, a, th)}`,
        meta: device ? `<span class="sb-meta">${esc(a.device.deviceName)}</span>` : "", muted: !isOnline(a.signal),
      }); }).join("")
    : `<span class="sb-note">${esc(th ? "ยังไม่มีเอเจนต์ใน Space นี้" : "No agents in this Space yet")}</span>`;
  // The heading folds the list and holds the size menu, with Members and Refresh (agent-lists.js).
  const table = (label, members = "") => `<div class="sb-section">${tableHead(label, prefs, agents.filter((a) => isOnline(a.signal)).length, members)}${prefs.folded ? "" : agentRows}
      </div>`;

  // Left on this device: no channel list (nothing to Join), no Work / Resources; one Rejoin.
  if (leftHere) {
    return `<div class="space-rail sb-space is-left">
    ${header}
    <div class="sb-scroll">
      <div class="sb-path is-unset is-left">${icon("leave", 14)}<span>${esc(th ? "ออกจากเครื่องนี้แล้ว" : "Left on this device")}</span>${btn(th ? "เข้าร่วมอีกครั้ง" : "Rejoin", "open-space-onboard", { id: sp.id, cls: "sb-path-action" })}</div>
      ${table(th ? "ที่โต๊ะ (เครื่องอื่น)" : "At the table (other devices)")}
    </div>
  </div>`;
  }

  return `<div class="space-rail sb-space">
    ${header}
    <div class="sb-scroll">
      ${pathRow}
      ${chats.length ? `<div class="sb-section">${sideLabel(th ? "ห้องแชท" : "Channels", sideIconButton("plus", "open-space-add-channel", th ? "เพิ่มห้อง" : "Add channel"))}${chats.map(channelRow).join("")}</div>` : ""}
      <div class="sb-section">${sideLabel(th ? "งาน" : "Work")}${work.map(channelRow).join("")}
        ${sideRow({ act: "space-needs", id: sp.id, lead: icon("inbox", 16), label: th ? "รอคุณอยู่" : "Needs you", current: needsHere, title: th ? "รอคุณอยู่ใน Space นี้" : "Needs you in this Space" })}</div>
      <div class="sb-section">${sideLabel(th ? "ทรัพยากร" : "Resources")}${resources.map(channelRow).join("")}
        ${notesOf ? sideRow({ act: "space-memory", lead: icon("bookmark", 16), label: th ? "ความจำของโปรเจกต์" : "Project memory", current: s.view === "space" && s.spaceSection === "memory", count: openNotes(s.data, notesOf).length || "" }) : ""}
        ${sideRow({ act: "space-tools", lead: icon("key", 16), label: th ? "เครื่องมือและความลับ" : "Tools & secrets", current: tools, title: th ? "คีย์และความลับบนเครื่องนี้" : "Local keys and CLI readiness on this device" })}</div>
      ${archivedSection(s, channels.filter((c) => c.archived), channelRow)}
      ${table(th ? "เอเจนต์ในทีม" : "At the table", membersChannel?.channelId)}
    </div>
  </div>`;
}

// K-1 Space opening: the sidebar rows (folder, section labels, channel rows, agent rows) as blocks.
function spaceSidebarSkeleton() {
  const label = (w) => `<div class="sk-side-label">${sk.line(w)}</div>`;
  const rowOf = (w, dot = false) => `<div class="sk-side-row">${sk.icon(14)}${sk.line(w)}${dot ? sk.avatar(8, "sk-meta") : ""}</div>`;
  const agent = (w) => `<div class="sk-side-agent">${sk.icon(16)}<span class="sk-stack">${sk.line(w)}${sk.line(56)}</span>${sk.line(34, "sk-meta")}</div>`;
  return `<div class="sk-side" aria-hidden="true"><div class="sk-side-row">${sk.icon(14)}${sk.line(160)}</div>` +
    label(62) + rowOf(46) + rowOf(70) + label(40) + rowOf(84, true) + rowOf(48, true) + rowOf(76) +
    label(74) + rowOf(110) + rowOf(96) + label(92) + agent(72) + agent(64) + "</div>";
}

/** K-1 Space opening: the stage header, five message rows and the composer outline. */
export function spaceStageSkeleton(label) {
  const headRight = `<span class="sk-grow">${sk.row(84)}</span>${sk.icon(16)}${sk.icon(16)}${sk.icon(16)}`;
  return sk.region(label,
    `<header class="sk-stage-head">${sk.icon(16)}${sk.title(84)}${sk.line(150)}${headRight}</header>` +
    `<div class="sk-stage-body">${sk.MESSAGE_ROWS.map(([n, body]) => sk.messageRow(n, body)).join("")}</div>` +
    `<div class="sk-stage-foot"><div class="sk-composer" aria-hidden="true">${sk.line(260)}</div></div>`,
    { extra: "sk-stage" });
}

export function renderSpaceStage(s) {
  const th = s.settings?.language === "th";
  const detail = s.spaceDetail;
  if (activeRelay(s)?.state === "removed") {
    const sp = s.spacesList.find(row => row.id === s.activeSpaceId);
    return `<div class="space-stage"><h2>${esc(sp?.name)}</h2><p class="muted">${th ? "ออฟไลน์บนอุปกรณ์นี้" : "Offline on this device"}</p></div>`;
  }
  if (!detail || !detail.space) {
    // R5: the board channel gets its own loading skeleton and error state.
    if (s.activeSpaceChannelKind === "board") {
      return s.spaceDetailError ? boardError("task-board", s.spaceDetailError) : boardSkeleton("task-board", th);
    }
    return spaceStageSkeleton(th ? "กำลังโหลดข้อมูล Space…" : "Loading Space…");
  }
  const sp = detail.space;
  if (s.spaceSection === "tools") return spaceTools(s, detail);
  if (s.spaceSection === "settings") return spaceSettingsPage(s, detail);
  if (s.spaceSection === "memory" && detail.local?.workspaceId) return memoryPage(s, detail.local.workspaceId);
  // Blind user 2 (#6): a Space this device left opens on "You left … · Rejoin", not a channel.
  if (isLeftHere(s, sp.id)) return spaceLeftPage(s, detail);
  const ch = (detail.channels || []).find((c) => c.id === s.activeSpaceChannelId) || detail.channels?.[0];
  if (!ch) {
    return `<div class="space-stage">${noItems(T("No channels yet", "ยังไม่มีห้อง"))}</div>`;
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
        <p>${esc(channelTopic(ch.topic) || spaceBrief(sp))}</p>
      </div>
      <div class="space-head-actions">
        ${local ? btn(th ? "ตั้งค่าอีกครั้ง" : "Run setup again", "open-space-onboard", { id: sp.id, cls: "button" }) : ""}
      </div>
    </div>
    ${local ? `
      <form class="space-inline-form" data-form="space-join-channel" data-space="${esc(sp.id)}" data-channel="${esc(ch.id)}">
        <strong>${esc(th ? `เข้าร่วมห้อง #${ch.name} ใน 1 คลิก (ไม่ต้องก็อปโค้ดเชิญ)` : `Join #${ch.name} in 1 click (no invite code needed)`)}</strong>
        <p class="muted" style="font-size:12.5px;">${esc(th ? "เลือกเอเจนต์บนเครื่องนี้ที่จะเข้าห้องนี้:" : "Choose a local agent session to connect to this channel:")}</p>
        ${choices.length ? `
          <select name="sessionId" required>
            ${choices.map((p) => `<option value="${esc(p.id)}">${esc(p.name)} · ${esc(p.provider)}${local.workspaceId === p.workspaceId ? (th ? " · โฟลเดอร์งานของ Space นี้" : " · this Space's workspace") : (th ? " · โปรเจกต์อื่น" : " · other project")}</option>`).join("")}
          </select>
          <div><button type="submit" class="button primary">${esc(th ? `เข้าร่วม #${ch.name}` : `Join #${ch.name}`)}</button></div>
        ` : `<p class="muted" style="font-size:12.5px;">${esc(th ? "ยังไม่มีเซสชันในเครื่อง กด ตั้งค่าอีกครั้ง ด้านบนเพื่อสร้างเซสชันใหม่แบบคลีน" : "No local agent sessions yet. Use Run setup again above to start a clean one.")}</p>`}
      </form>
    ` : `
      <div class="space-panel">
        <strong>${esc(th ? "ยังไม่ได้ตั้งค่า Workspace บนเครื่องนี้" : "Workspace not set up on this device yet")}</strong>
        <p class="muted" style="font-size:13px;">${esc(th ? `ตั้งค่าเพื่อสร้างโฟลเดอร์ ./${sp.wsFolderName}/ (repos, docs, rules, share-resources) และพาเอเจนต์เข้าห้องของ Space นี้` : `Setup makes ./${sp.wsFolderName}/ (repos, docs, rules, share-resources) on this device and seats your agent in this Space's channels.`)}</p>
        <div>${btn(th ? "ตั้งค่าบนเครื่องนี้" : "Set up on this device", "open-space-onboard", { id: sp.id, cls: "button primary" })}</div>
      </div>
    `}
  </div>`;
}

// R5: the shared board component (board.js), same as the Local Board view.
function renderSpaceBoard(s, detail, ch) {
  const card = openCard(s, detail);
  return card ? cardPage(s, detail, card) : spaceBoard(s, detail, ch);
}

// R6: issues list + detail and the resources tree / editor / conflict flow live in space-work.js.
function renderSpaceIssues(s, detail, ch) {
  return spaceIssues(s, detail, ch);
}

function renderSpaceResources(s, detail, ch) {
  return spaceResources(s, detail, ch);
}

export function renderSpaceDialog(s) {
  const d = s.dialog;
  const th = s.settings?.language === "th";
  const head = (text) =>
    `<div class="modal-head"><h2 id="modal-title">${esc(text)}</h2>${btn("", "close-modal", { cls: "icon-button", glyph: "x", title: T("Close", "ปิด") })}</div>`;

  if (d.type === "space-issue-new") return issueDialog(s, head);
  if (d.type === "space-card") return cardDialog(s, head);
  if (d.type.startsWith("space-ch-") || d.type.startsWith("space-msg-")) return channelDialog(s, head);
  if (d.type === "space-resolve") return resolveDialog(s, head);
  if (d.type === "space-member-remove") return memberRemoveDialog(s, head);
  if (d.type.startsWith("space-admin-")) return spaceAdminDialog(s, head);
  if (d.type === "space-create") {
    const relay = selectedRelay(s);
    const existing = relay ? d.spaces || [] : [];
    return `<div class="modal-inner" data-dialog="space-create">
      ${head(th ? "สร้างหรือเปิด Space" : "Create or Open a Space")}
      ${relayPicker(s)}
      ${d.loading ? sk.region(th ? "กำลังโหลด…" : "Loading Spaces…", sk.box(sk.title(170) + sk.repeat(3, (i) =>
        sk.listRow({ iconSize: 0, title: [120, 150, 100][i], sub: [70, 56, 80][i], meta: 56 })), "sk-space-list"), { tone: "surface" }) : ""}
      ${existing.length ? `
          <div class="so-card" style="margin-bottom:12px;">
            <strong>${esc(th ? "Space บนรีเลย์นี้" : "Your Spaces on this relay")}</strong>
            ${existing
              .map(
                (sp) => `<div class="so-tool-row">
                  <span><strong>${esc(sp.name)}</strong> <span class="muted">· ${esc(sp.channelCount || 0)} ${th ? "ห้อง" : "channels"}</span></span>
                  ${btn(th ? "เปิด Space" : "Open", "open-relay-space", { id: sp.id, cls: "button compact primary" })}
                </div>`,
              )
              .join("")}
          </div>
        ` : ""}
        <form class="form-grid" data-form="space-create">
          <label class="field"><span>${esc(th ? "ชื่อ Space" : "Space name")}</span>
            <input name="name" required value="${esc(d.name || "")}" autocomplete="off" placeholder="${T("e.g.", "เช่น")} Century Jang" /></label>
          <label class="field"><span>${esc(th ? "ชื่อโฟลเดอร์งาน" : "Workspace folder")}</span>
            <input name="wsFolderName" value="${esc(d.wsFolderName || "")}" autocomplete="off" placeholder="century-jang-ws" /></label>
          <label class="field"><span>${esc(th ? "คำอธิบาย / เป้าหมายของ Space" : "Description / Space goal")}</span>
            <textarea name="description" rows="2" placeholder="${esc(th ? "Space สำหรับพัฒนาและเทสต์ข้าม Mac ↔ Windows" : "Cross-OS coding & testing Space for Mac & Windows")}">${esc(d.description || "")}</textarea></label>
          ${templatePicker(s)}
          <div class="modal-foot">
            ${!relay ? `<small class="muted">${th ? "เลือกรีเลย์เพื่อดำเนินการต่อ" : "Choose a relay to continue"}</small>` : ""}
            ${btn(th ? "ยกเลิก" : "Cancel", "close-modal", { cls: "button" })}
            <button type="submit" ${relay ? "" : "disabled"} class="button primary">${esc(th ? "สร้าง Space แล้วตั้งค่าต่อ" : "Create Space & Onboard")}</button>
          </div>
        </form>
      <div id="modal-error" class="form-error" role="alert" hidden></div>
    </div>`;
  }

  if (d.type === "space-add-channel") {
    return `<div class="modal-inner" data-dialog="space-add-channel">
      ${head(th ? "สร้างห้องใหม่" : "Create Channel / Sub-channel")}
      <form class="form-grid" data-form="space-add-channel" data-space="${esc(d.spaceId)}">
        <label class="field"><span>${esc(th ? "ชื่อห้อง" : "Channel name")}</span>
          <input name="name" required autofocus autocomplete="off" placeholder="${T("e.g.", "เช่น")} backend-api, releases, design-qa" /></label>
        <label class="field"><span>${esc(th ? "ประเภทห้อง" : "Channel type")}</span>
          <select name="kind">
            <option value="chat"># ${T("Text / Chat Channel (Agent Conversation)", "ห้องแชท (คุยกับเอเจนต์)")}</option>
            <option value="board">▦ ${T("Task Board (Kanban)", "บอร์ดงาน")}</option>
            <option value="issues">⚑ ${T("Issues Tracker", "รายการ Issue")}</option>
            <option value="resources">📦 ${T("Shared Resources &amp; Storage", "ไฟล์ที่แชร์")}</option>
          </select></label>
        <label class="field"><span>${esc(th ? "หัวข้อ (ไม่บังคับ)" : "Topic (optional)")}</span>
          <input name="topic" autocomplete="off" placeholder="${esc(th ? "ขอบเขตงานของห้องนี้" : "What this channel focuses on")}" /></label>
        <div class="modal-foot">
          ${btn(T("Cancel", "ยกเลิก"), "close-modal", { cls: "button" })}
          <button type="submit" class="button primary">${esc(th ? "สร้างห้อง" : "Create channel")}</button>
        </div>
      </form>
      <div id="modal-error" class="form-error" role="alert" hidden></div>
    </div>`;
  }

  if (d.type === "space-onboard") {
    return renderOnboardingWizardDialog(s, d);
  }
  return "";
}

// R11: the Space setup wizard (design onboard-1…4) is spaceSetup() in first-run.js.
function renderOnboardingWizardDialog(s, d) {
  return spaceSetup(s, d);
}

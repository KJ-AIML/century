// One agent's context and the limits of the account it uses, opened from its "context 62%" chip.
// Shown in #quota-popover (workbench-actions.js) with the rows of the quota windows (insights.js).
import { esc, icon } from "./visuals.js";
import { agentFace } from "./faces.js";
import { contextOf } from "./context-care.js";
import { windowRow, resetText } from "./insights.js";
import { planRows } from "./swap.js";
import { T } from "./chat-th.js";

const COMPACTS = { Claude: "Claude Code", Codex: "Codex" };
const LIMITS = { "5-hour limit": ["5-hour limit", "รอบ 5 ชั่วโมง"], "weekly limit": ["Weekly limit", "รอบรายสัปดาห์"] };
const tokens = (n) => (n >= 1e6 ? (n / 1e6).toFixed(1).replace(/\.0$/, "") + "M" : n >= 1000 ? Math.round(n / 1000) + "k" : String(n));
const quiet = (text) => `<p class="ix-quiet">${esc(text)}</p>`;

function contextRow(session) {
  const c = contextOf(session);
  if (!c || (c.pct === null && c.state !== "full")) return quiet(T("No reading yet. It appears after the agent's next answer.", "ยังไม่มีค่า จะแสดงหลังเอเจนต์ตอบครั้งถัดไป"));
  const pct = c.state === "full" ? Math.max(c.pct ?? 100, 0) : c.pct;
  const { used, window } = session.context;
  // Some CLIs report only a percentage: older token counts must not stand beside a newer one.
  const counted = used > 0 && window > 0 && Math.abs((used * 100) / window - pct) <= 3;
  const name = counted ? T(`${tokens(used)} of ${tokens(window)} tokens`, `${tokens(used)} จาก ${tokens(window)} token`) : T("Context window", "หน้าต่างบริบท");
  const value = T(`${pct}% used`, `ใช้ไป ${pct}%`);
  const cli = COMPACTS[session.provider];
  const note = c.state === "full" ? T("Stopped because its context is full.", "หยุดเพราะบริบทเต็ม")
    : cli ? T(`${cli} makes room by itself when this is nearly full.`, `ใกล้เต็มเมื่อไร ${cli} จะเพิ่มที่ว่างเอง`) : "";
  const tone = { ok: "info", warn: "warn", full: "danger" }[c.level];
  return `<div class="ix-window"><div class="ix-window-head"><span class="ix-window-name"><span>${esc(name)}</span></span><strong class="ix-window-val">${esc(value)}</strong></div>` +
    `<span class="ix-meter ${tone}" role="meter" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}" aria-label="${esc(T("Context", "บริบท") + ", " + value)}"><i style="width:${pct}%"></i></span>` +
    `${note ? `<small>${esc(note)}</small>` : ""}</div>`;
}

function limitRows(state, session, now) {
  if (session.authKey) return quiet(T("This agent uses an API key, so it has no plan limits.", "เอเจนต์นี้ใช้ API key จึงไม่มีโควตาของแพ็กเกจ"));
  const rows = planRows(state.liveQuotas, session.provider);
  if (rows.length) return rows.map((r) => {
    const at = Number(r.resetAtMs) || 0, label = LIMITS[r.label.toLowerCase()];
    return windowRow(T(...label), at && at <= now ? null : r.remainingPercent, at ? resetText(at, now) : "", 0);
  }).join("");
  return quiet(state.liveQuotasLoading ? T("Checking limits…", "กำลังตรวจโควตา…")
    : T(`No limit report for ${session.provider} on this computer.`, `ไม่มีรายงานโควตาของ ${session.provider} ในเครื่องนี้`));
}

/** The panel, or "" when the agent is gone. */
export function contextPanel(state, id, now = Date.now()) {
  const session = (state.data?.sessions || []).find((x) => x.id === id);
  if (!session) return "";
  const cli = COMPACTS[session.provider] || session.provider;
  return `<section class="ix-pop ctx-panel" aria-label="${esc(T(`${session.name}: context and limits`, `${session.name}: บริบทและโควตา`))}">` +
    `<header>${agentFace(session, "tiny")}<h2>${esc(session.name)}</h2><span>${esc(cli)}</span>` +
    `<button class="ix-close" type="button" data-act="quota-menu" aria-label="${esc(T("Close context and limits", "ปิดบริบทและโควตา"))}">${icon("x", 14)}</button></header>` +
    `<div class="ix-pop-list"><h3>${esc(T("Context", "บริบท"))}</h3>${contextRow(session)}<h3>${esc(T("Limits of this account", "โควตาของบัญชีนี้"))}</h3>${limitRows(state, session, now)}</div>` +
    `<footer><button type="button" class="ix-link" data-act="nav" data-view="quotas">${esc(T("View all quotas and resets", "ดูโควตาและเวลารีเซ็ตทั้งหมด"))} ${icon("right", 13)}</button></footer></section>`;
}

// A used-up plan is one notice, not one per agent (src-tauri/src/store/paused.rs). Its agents are
// paused in every project; when the plan is back they wait until the owner starts a project, or
// writes to one of them. Agents Century left off when it opened wait the same way, without a notice.
import { ago, avatar, btn, esc, icon } from "./visuals.js";
import { T, chatTh } from "./chat-th.js";

const plansOf = (data) => data?.paused?.plans || [];
const agentsOf = (data) => data?.paused?.agents || [];
/** `{account, since, waiting}` of a paused agent, or null. `account` is "" for one left off when Century opened. */
export const pausedOf = (data, id) => agentsOf(data).find((x) => x.sessionId === id) || null;
const planOf = (data, account) => plansOf(data).find((x) => x.account === account) || null;

const at = (ms, now = Date.now()) => {
  const d = new Date(ms), day = d.toDateString() === new Date(now).toDateString() ? {} : { day: "numeric", month: "short" };
  return d.toLocaleString(chatTh() ? "th-TH" : undefined, { ...day, hour: "2-digit", minute: "2-digit" });
};
/** Which limit it was, when the agent said so. */
const windowOf = (why) => /weekly/i.test(why) ? T("The weekly limit is used up.", "โควตารายสัปดาห์หมด")
  : /5-hour|session/i.test(why) ? T("The 5-hour limit is used up.", "โควตา 5 ชั่วโมงหมด") : "";
/** "Claude", or "Agy (beck)" for one of several accounts. */
const nameOf = (plan) => plan.provider + (plan.account.includes(":") ? ` (${plan.account.split(":")[1]})` : "");
const count = (n) => T(`${n} ${n === 1 ? "agent" : "agents"}`, `${n} เอเจนต์`);

/** The paused agents of a plan by project, by name: `[{project, sessions, waiting}]`. */
function byProject(data, projectMap, account) {
  const groups = new Map(), sessions = new Map((data.sessions || []).map((x) => [x.id, x]));
  for (const row of agentsOf(data)) {
    const session = sessions.get(row.sessionId), project = projectMap.get(session?.workspaceId);
    if (row.account !== account || !project || project.sample) continue;
    const g = groups.get(project.id) || { project, sessions: [], waiting: 0 };
    g.sessions.push(session);
    g.waiting += Number(row.waiting) || 0;
    groups.set(project.id, g);
  }
  return [...groups.values()].sort((a, b) => a.project.name.localeCompare(b.project.name));
}

/** The place an item that belongs to every project is listed under. */
export const everyProject = () => ({ id: "*", name: T("Every place", "ทุก Space"), every: true });
const item = (stage, plan, groups, label, createdAt) => ({
  kind: "plan", stage, plan, groups, project: everyProject(), session: null, task: null,
  row: { id: `${stage}:${plan.account}`, label, createdAt, status: "pending", target: "you" },
});

/** Needs you: one item per plan that ran out, or is back. */
export function planItems(data, projectMap) {
  return plansOf(data).filter((plan) => !plan.seen).map((plan) => {
    const groups = byProject(data, projectMap, plan.account), n = groups.reduce((sum, g) => sum + g.sessions.length, 0);
    if (!n) return null;
    return plan.backAt
      ? item("back", plan, groups, T(`${nameOf(plan)} can be used again`, `${nameOf(plan)} กลับมาใช้ได้แล้ว`), plan.backAt)
      : item("out", plan, groups, T(`${nameOf(plan)} ran out, ${count(n)} stopped`, `${nameOf(plan)} หมดโควตา หยุด ${count(n)}`), plan.since);
  }).filter(Boolean);
}

/** Several agents near the end of the same plan as one item; `items` are what swap.js lists for each. */
export function groupLow(items, leftOf) {
  const plans = new Map();
  for (const x of items) if (x.low) plans.set(x.session.provider, [...(plans.get(x.session.provider) || []), x]);
  const alone = (x) => !x.low || plans.get(x.session.provider).length === 1;
  const out = items.filter(alone);
  for (const [provider, list] of plans) {
    if (list.length === 1) continue;
    const groups = new Map();
    for (const x of list) {
      const g = groups.get(x.project.id) || { project: x.project, sessions: [], waiting: 0 };
      if (!g.sessions.includes(x.session)) g.sessions.push(x.session);
      groups.set(x.project.id, g);
    }
    const limit = leftOf(list[0].session), one = item("low", { account: provider, provider, resetAt: limit?.resetAt || 0, left: limit?.left },
      [...groups.values()], T(`${provider} is almost out of quota`, `${provider} ใกล้หมดโควตา`), Math.min(...list.map((x) => x.row.createdAt)));
    out.push({ ...one, held: list.filter((x) => x.kind === "held").map((x) => x.session.id), ids: list.map((x) => x.session.id) });
  }
  return out;
}

export const planMeta = (x) => ({
  label: x.stage === "back" ? T("Ready again", "พร้อมแล้ว") : x.stage === "low" ? T("Stopping soon", "ใกล้หยุด") : T("Out of quota", "หมดโควตา"),
  glyph: x.stage === "back" ? "check" : "alert",
});
export const planOrigin = (x) => x.stage === "back" ? T("Every place waits for you to choose", "ทุก Space ยังหยุดรอคุณเลือก")
  : x.plan.resetAt ? T(`Back ${at(x.plan.resetAt)}`, `กลับมา ${at(x.plan.resetAt)}`) : T("In every place", "ในทุก Space");
export const planFace = (x, cls) => avatar(x.plan.provider, cls);

export function planDetail(x) {
  const { stage, plan, groups } = x, n = groups.reduce((sum, g) => sum + g.sessions.length, 0);
  const sub = stage === "back" ? T(`${count(n)} still stopped. Choose where to start.`, `${count(n)}ยังหยุดอยู่ เลือกว่าจะเริ่ม Space ไหน`)
    : stage === "low" ? [T(`${Math.round(plan.left ?? 0)}% left`, `เหลือ ${Math.round(plan.left ?? 0)}%`), plan.resetAt ? T(`resets ${at(plan.resetAt)}`, `รีเซ็ต ${at(plan.resetAt)}`) : ""].filter(Boolean).join(" · ")
    : plan.resetAt ? `${windowOf(plan.why)} ${T(`Back ${at(plan.resetAt)}`, `กลับมา ${at(plan.resetAt)}`)}`.trim() : plan.why;
  const rows = groups.map((g) => `<div class="cr-row"><div class="cr-say"><strong>${esc(g.project.name)}</strong><span>${esc([g.sessions.map((s) => s.name).join(", "),
    g.waiting ? T(`${g.waiting} ${g.waiting === 1 ? "message" : "messages"} waiting`, `ข้อความรอ ${g.waiting}`) : ""].filter(Boolean).join(" · "))}</span></div>` +
    (stage === "back" ? `<div class="cr-acts">${btn(T("Start", "เริ่ม Space นี้"), "paused-start", { cls: "ny-btn", attrs: `data-account="${esc(plan.account)}" data-project="${esc(g.project.id)}" aria-label="${esc(T(`Start ${g.project.name}`, `เริ่ม ${g.project.name}`))}"` })}</div>` : "") + "</div>").join("");
  const note = stage === "back" ? T("Write to one agent and only that one starts. The others stay stopped.", "ส่งข้อความหาเอเจนต์ตัวไหน ตัวนั้นเริ่มตัวเดียว ที่เหลือหยุดรอต่อ")
    : stage === "low" ? T("They finish what they are on. Century gives them no new work by itself below your stop line.", "เอเจนต์ทำงานที่ค้างอยู่ต่อได้ แต่ Century จะไม่ส่งงานใหม่ให้เองเมื่อต่ำกว่าเส้นหยุด")
    : T("Messages to these agents are kept and wait for them. Agents on another account or an API key go on as usual.", "ข้อความที่ส่งถึงเอเจนต์เหล่านี้เก็บไว้ในกล่อง ไม่หาย เอเจนต์ที่ใช้บัญชีอื่นหรือ API key ทำงานต่อตามปกติ");
  const account = `data-account="${esc(plan.account)}"`;
  const acts = stage === "back" ? btn(T("Start them all", "เริ่มทุก Space"), "paused-start", { cls: "ny-ghost", attrs: account }) + '<span class="ny-spacer"></span>' + btn(T("Later", "ไว้ทีหลัง"), "paused-seen", { cls: "ny-btn", attrs: account })
    : stage === "low" ? '<span class="ny-spacer"></span>' + (x.held.length ? btn(T("Continue anyway", "ให้ทำต่อเลย"), "paused-pass", { cls: "ny-btn", attrs: `data-ids="${esc(x.held.join(" "))}"` }) : "") +
      btn(T("OK", "รับทราบ"), "paused-wait", { cls: "ny-btn is-primary", attrs: `data-ids="${esc(x.ids.join(" "))}" data-until="${plan.resetAt || 0}"` })
    : '<span class="ny-spacer"></span>' + btn(T("OK", "รับทราบ"), "paused-seen", { cls: "ny-btn is-primary", attrs: account });
  return `<section class="cr"><header>${planFace(x, "cr-face")}<div><h2 id="ny-title">${esc(x.row.label)}</h2><p>${esc(sub)}</p></div></header>${rows}</section>` +
    `<p class="ny-note">${icon("info", 14)}<span>${esc(note)}</span></p><div class="ny-acts">${acts}</div>`;
}

/** The session page of a paused agent, or "". */
export function pausedCard(data, session) {
  const row = pausedOf(data, session.id);
  if (!row) return "";
  const plan = planOf(data, row.account), out = plan && !plan.backAt;
  const words = out ? T(`Stopped: ${nameOf(plan)} ran out`, `หยุดอยู่ ${nameOf(plan)} หมดโควตา`) : T("Waiting for you to start it", "พักอยู่ รอคุณเริ่ม");
  const help = out ? [plan.resetAt ? T(`Back ${at(plan.resetAt)}.`, `กลับมา ${at(plan.resetAt)}`) : plan.why, T("It stays stopped then until you start it.", "เมื่อโควตากลับมาจะยังหยุดจนกว่าคุณจะเริ่ม")].filter(Boolean).join(" ")
    : T(`Since ${ago(row.since)}. A message to it starts it too.`, `ตั้งแต่ ${ago(row.since)} ส่งข้อความหาก็เริ่มได้`);
  return `<div class="fx is-hold" role="status"><div class="fx-main">${icon("clock", 15)}<div><strong>${esc(words)}</strong><p>${esc(help)}</p></div>` +
    `${btn(out ? T("Try now", "ลองตอนนี้") : T("Start", "เริ่ม"), "paused-start", { cls: "ss-btn primary", attrs: `data-session="${esc(session.id)}"` })}</div></div>`;
}

/** A line with Start in a project or channel whose agents wait for the owner, or "". */
export function pausedBar(data, workspaceId) {
  const ids = new Set((data?.sessions || []).filter((x) => x.workspaceId === workspaceId).map((x) => x.id));
  const rows = agentsOf(data).filter((x) => ids.has(x.sessionId) && !(planOf(data, x.account) && !planOf(data, x.account).backAt));
  if (!rows.length) return "";
  const names = rows.map((r) => data.sessions.find((x) => x.id === r.sessionId).name).join(", ");
  return `<div class="paused-bar" role="status">${icon("clock", 14)}<p><strong>${esc(T(`${count(rows.length)} waiting for you to start`, `${count(rows.length)}พักอยู่`))}</strong> <span>${esc(names)}</span></p>` +
    btn(T("Start", "เริ่ม"), "paused-start", { cls: "button compact", attrs: `data-project="${esc(workspaceId)}"` }) + "</div>";
}

export function installPaused({ state, invoke, refresh, announce, detailError, setWait }) {
  const ids = (b) => (b.dataset.ids || "").split(" ").filter(Boolean);
  document.addEventListener("click", async (e) => {
    const b = e.target.closest?.('[data-act^="paused-"]');
    if (!b || b.disabled) return;
    e.preventDefault();
    e.stopPropagation();
    b.disabled = true;
    try {
      const { account, project, session } = b.dataset;
      if (b.dataset.act === "paused-wait") ids(b).forEach((id) => setWait(id, Number(b.dataset.until) || Date.now() + 3600000));
      else if (b.dataset.act === "paused-pass") await Promise.all(ids(b).map((id) => invoke("desktop.stopLinePass", { sessionId: id })));
      else if (b.dataset.act === "paused-seen") await invoke("desktop.pausedSeen", { account });
      else {
        const done = await invoke("desktop.pausedStart", { ...(account ? { account } : {}), ...(project ? { workspaceId: project } : {}), ...(session ? { sessionId: session } : {}) });
        const names = (done?.freed || []).map((x) => state.data.sessions.find((y) => y.id === x.id)?.name).filter(Boolean).join(", ");
        if (names) announce(T(`Starting ${names}.`, `กำลังเริ่ม ${names}`));
      }
      await refresh();
    } catch (err) {
      announce(detailError(err), true);
    } finally {
      if (b.isConnected) b.disabled = false;
    }
  }, true); // Before the app's own handler, which disables the button.
}

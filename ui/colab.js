// Colab computers on screen (controller/colab.rs): the list in Space settings > Members, the Start
// dialog, "Works on" in an agent's profile, and a model on Colab offered as a Custom API.
// Ops: colab.state / start / stop / terminal, agent.computer.set. No key value ever reaches this file.
import { esc, icon } from "./visuals.js";
import { chatTh } from "./chat-th.js";
import { backendText } from "./backend-th.js";

const T = (en, th) => (chatTh() ? th : en);
export const MACHINES = { cpu: "CPU", t4: "T4", l4: "L4", a100: "A100" };
/** The CLIs that can run there (controller/colab.rs `tool`). */
const PROVIDERS = ["Claude", "Codex", "OpenCode"];
const IDLE = [15, 30, 60, 120, 0];
const LIMITS = [60, 120, 240, 480, 720, 0];
/** Compute units an hour, as measured on real machines (colab-model-serve). Google publishes no fixed rate. */
const RATES = { cpu: 0.08, t4: 1.32, l4: 2.73, a100: 11.77 };
/** The most a machine can cost until its time is up, rounded up to 0.1. */
export const mostUnits = (machine, minutes) => (Math.ceil(((RATES[machine] || 0) * minutes) / 6 - 1e-9) / 10).toFixed(1);
const known = (s) => (s.colab?.data && Array.isArray(s.colab.data.computers) ? s.colab.data : null);
const computers = (s, use) => (known(s)?.computers || []).filter((c) => !use || c.use === use);

/** "20 min", "1 h 12 min". */
export function onFor(ms) {
  const min = Math.max(0, Math.floor(ms / 60000)), h = Math.floor(min / 60);
  return h ? T(`${h} h ${min % 60} min`, `${h} ชม. ${min % 60} นาที`) : T(`${min} min`, `${min} นาที`);
}

/** Those with a screen that are on, in the open Space or in none. */
export const screens = (s) => computers(s, "desk").filter((c) => c.state === "online" && (!c.spaceId || c.spaceId === s.activeSpaceId));
/** "Colab · CPU · stops in 42 min · 0.02 units so far". */
export function computerFacts(c, now = Date.now()) {
  const units = (((RATES[c.machine] || 0) * Math.max(0, now - c.startedAt)) / 3600000).toFixed(2);
  return ["Colab", MACHINES[c.machine] || c.machine, endsIn(c, now), T(`about ${units} units so far`, `ใช้ไปประมาณ ${units} หน่วย`)].join(" · ");
}
const endsIn = (c, now) => (c.endsAt > now && c.state !== "failed" ? T(`stops in ${onFor(c.endsAt - now)}`, `ปิดเองในอีก ${onFor(c.endsAt - now)}`) : T(`on for ${onFor(now - c.startedAt)}`, `เปิดมา ${onFor(now - c.startedAt)}`));

const STATE = {
  online: () => T("Online", "ออนไลน์"), starting: () => T("Starting", "กำลังเปิด"), saving: () => T("Stopping", "กำลังปิด"),
  lost: () => T("Reconnecting", "กำลังต่อใหม่"), failed: () => T("Not connected", "ต่อไม่ได้"),
};

function row(c, now) {
  const names = c.agents.map((a) => a.name).join(", "), busy = c.agents.filter((a) => a.working).map((a) => a.name).join(", ");
  const what = c.use === "model" ? T(`${c.state === "online" ? "serving " : ""}${c.model}`, `${c.state === "online" ? "กำลังรัน " : ""}${c.model}`)
    : c.use === "desk" ? T("for agents on this device", "ให้เอเจนต์ในเครื่องนี้ใช้") : busy ? T(`${busy} ${busy.includes(", ") ? "are" : "is"} working`, `${busy} กำลังทำงาน`) : names || T("No agents yet", "ยังไม่มีเอเจนต์");
  const small = ["Colab", MACHINES[c.machine] || c.machine, what, endsIn(c, now)].join(" · ");
  const on = c.state === "online", error = c.error ? backendText(c.error) : "", step = !error && c.step ? backendText(c.step) : "";
  return `<li class="cb-row" data-computer="${esc(c.name)}">${icon("cloud", 16)}<div><strong>${esc(c.name)}</strong><small>${esc(small)}</small>` +
    (step ? `<small role="status">${esc(step)}</small>` : "") + (error ? `<small class="cb-error" role="alert">${esc(error)}</small>` : "") + "</div>" +
    `<span class="cb-state" data-state="${esc(c.state)}">${esc((STATE[c.state] || STATE.failed)())}</span>` +
    (on && c.use === "desk" ? `<button type="button" class="button compact" data-act="cs-open" data-id="${esc(c.name)}">${esc(T("Open screen", "เปิดหน้าจอ"))}</button>` : "") +
    (on ? `<button type="button" class="button compact" data-act="cb-terminal" data-id="${esc(c.name)}">${esc(T("Open terminal", "เปิดเทอร์มินัล"))}</button>` : "") +
    `<button type="button" class="button compact" data-act="cb-stop" data-id="${esc(c.name)}"${c.state === "saving" ? " disabled" : ""} aria-label="${esc(T(`Stop ${c.name}`, `ปิด ${c.name}`))}">${esc(T("Stop", "ปิดเครื่อง"))}</button></li>`;
}

/** Under the devices in Space settings. Nothing until the first answer. */
export function colabSection(s, now = Date.now()) {
  const data = known(s);
  if (!data) return "";
  const units = Number.isFinite(data.units) ? T(`${Math.floor(data.units)} compute units left. `, `เหลือ ${Math.floor(data.units)} หน่วยประมวลผล `) : "";
  const note = data.computers.length || data.available
    ? units + T("A Colab computer stops when its time is up, even while this device sleeps or Century is closed. Without a time limit, Google closes it after 12 to 24 hours. While it is connected, Century saves agents' work to git every 5 minutes and before it stops.",
      "เครื่อง Colab ปิดเองเมื่อหมดเวลาที่ตั้งไว้ แม้เครื่องนี้หลับหรือปิด Century ถ้าไม่ตั้งเวลา Google จะปิดให้หลัง 12 ถึง 24 ชั่วโมง ระหว่างเชื่อมต่ออยู่ Century เซฟงานของเอเจนต์ลง git ทุก 5 นาทีและก่อนปิดเครื่อง") : "";
  return `<div class="cb" id="sa-colab"><h3>${esc(T("Colab computers", "เครื่อง Colab"))}</h3>` +
    (data.computers.length ? `<ul class="da-rows">${data.computers.map((c) => row(c, now)).join("")}</ul>` : "") +
    (note ? `<p class="cb-note">${esc(note)}</p>` : "") +
    (data.available ? `<div class="sa-foot"><button type="button" class="button" data-act="cb-new">${icon("cloud", 14)}${esc(T("Start a Colab computer…", "เปิดเครื่อง Colab…"))}</button></div>`
      : `<p class="cb-note">${esc(backendText(String(data.why || "")))}</p>`) + "</div>";
}

export function colabDialog(s, keys = []) {
  const d = s.dialog, use = ["desk", "model"].includes(d.use) ? d.use : "agents", model = use === "model", machine = d.machine || (model ? "t4" : "cpu"), idle = Number(d.idleMinutes ?? 30), limit = Number(d.limitMinutes ?? 120);
  const field = (label, body) => `<label class="field"><span>${esc(label)}</span>${body}</label>`;
  const choice = (value, title, small) => `<label class="cb-use"><input type="radio" name="use" value="${value}"${value === use ? " checked" : ""}><span><strong>${esc(title)}</strong><small>${esc(small)}</small></span></label>`;
  const machines = Object.entries(MACHINES).filter(([id]) => !model || id !== "cpu").map(([id, name]) =>
    `<option value="${id}"${id === machine ? " selected" : ""}>${esc(T(`${name} · about ${RATES[id]} units an hour`, `${name} · ประมาณ ${RATES[id]} หน่วยต่อชั่วโมง`))}</option>`).join("");
  const idles = IDLE.map((n) => `<option value="${n}"${n === idle ? " selected" : ""}>${esc(n ? T(`After ${n} minutes`, `หลัง ${n} นาที`) : T("Never", "ไม่ปิดเอง"))}</option>`).join("");
  const limits = LIMITS.map((n) => `<option value="${n}"${n === limit ? " selected" : ""}>${esc(n ? T(n === 60 ? "1 hour" : `${n / 60} hours`, `${n / 60} ชั่วโมง`) : T("No limit", "ไม่จำกัด"))}</option>`).join("");
  const cost = limit ? T(`Costs at most about ${mostUnits(machine, limit)} units. When the time is up it stops by itself, even while this device sleeps.`, `ใช้ไม่เกินประมาณ ${mostUnits(machine, limit)} หน่วย หมดเวลาแล้วปิดเอง แม้เครื่องนี้หลับอยู่`)
    : T("It keeps using units until you stop it, it is idle, or Google closes it.", "ใช้หน่วยไปเรื่อยๆ จนกว่าคุณจะปิด ไม่มีงาน หรือ Google ปิดให้");
  return `<div class="modal-inner cb-dialog" data-dialog="colab-start"><div class="modal-head"><h2 id="modal-title">${esc(T("Start a Colab computer", "เปิดเครื่อง Colab"))}</h2>` +
    `<button type="button" class="icon-button" data-act="close-modal" title="${esc(T("Close", "ปิด"))}" aria-label="${esc(T("Close", "ปิด"))}">${icon("x")}</button></div><form class="form-grid" data-form="colab-start">` +
    `<div class="cb-uses" role="radiogroup" aria-label="${esc(T("What it is for", "ใช้ทำอะไร"))}">${choice("desk", T("Let agents here use it", "ให้เอเจนต์ในเครื่องนี้ใช้"), T("A Linux desktop with Chrome. Agents stay on this device and work it from here, without an API key.", "เดสก์ท็อป Linux พร้อม Chrome เอเจนต์อยู่ในเครื่องนี้และสั่งงานจากที่นี่ ไม่ต้องใช้ API key"))}` +
    `${choice("agents", T("Run agents on it", "ให้เอเจนต์ทำงานบนเครื่องนี้"), T("Agents work there and answer in this Space like on any device.", "เอเจนต์ทำงานที่นั่นและตอบใน Space เหมือนเครื่องอื่น"))}` +
    `${choice("model", T("Serve a model on it", "รันโมเดลบนเครื่องนี้"), T("Needs a GPU. Your agents can then pick it as their Custom API.", "ต้องใช้ GPU แล้วเอเจนต์เลือกโมเดลนี้เป็น Custom API ได้"))}</div>` +
    `${field(T("Machine", "เครื่อง"), `<select name="machine">${machines}</select>`)}<div class="cb-pair">${field(T("Time limit", "จำกัดเวลา"), `<select name="limitMinutes">${limits}</select>`)}${field(T("Stop when idle", "ปิดเมื่อไม่มีงาน"), `<select name="idleMinutes">${idles}</select>`)}</div><p class="field-note" id="cb-cost">${esc(cost)}</p>` +
    (model ? field(T("Model, as Ollama lists it", "โมเดล ตามชื่อใน Ollama"), `<input name="model" class="mono" required maxlength="200" autocomplete="off" spellcheck="false" placeholder="qwen3:8b" value="${esc(d.model || "")}">`)
      : use === "desk" ? `<p class="field-note">${esc(T("Agents of this Space can run commands on it, see its screen and use its mouse and keyboard. They can become administrator there, so do not sign in to your own accounts on it.", "เอเจนต์ใน Space นี้รันคำสั่ง ดูหน้าจอ และใช้เมาส์กับคีย์บอร์ดของเครื่องนั้นได้ และมีสิทธิ์ผู้ดูแลเครื่อง อย่าล็อกอินบัญชีของคุณบนเครื่องนั้น"))}</p>`
      : field(T("API key for its agents", "API key ของเอเจนต์บนเครื่องนี้"), `<select name="keyName" class="mono" required><option value="">${esc(T("Choose a key…", "เลือกคีย์…"))}</option>${keys.map((k) => `<option value="${esc(k)}"${k === d.keyName ? " selected" : ""}>${esc(k)}</option>`).join("")}</select>`) +
        `<p class="field-note">${esc(keys.length ? T("Sent to the computer: this key, or an agent's own key or Custom API, and the secrets its tools use. Your subscription logins stay on this device.", "ที่ส่งไปเครื่องนั้นคือคีย์นี้ หรือคีย์และ Custom API ของเอเจนต์เอง กับความลับที่เครื่องมือของเอเจนต์ใช้ ล็อกอินแพ็กเกจของคุณอยู่ในเครื่องนี้เท่านั้น")
          : T("No keys on this device for this Space yet. Add one in Tools & secrets first.", "ยังไม่มีคีย์ของ Space นี้ในเครื่อง เพิ่มที่ เครื่องมือและความลับ ก่อน"))}</p>`) +
    `<p class="cb-warn">${esc(use === "desk" ? T("Everything on it is deleted when it stops, except what an agent copied back.", "ทุกอย่างบนเครื่องจะหายเมื่อปิด ยกเว้นไฟล์ที่เอเจนต์ดึงกลับมาแล้ว") : T("Files on it are deleted when it stops. Only work saved to git is kept.", "ไฟล์บนเครื่องจะหายเมื่อปิด เก็บไว้เฉพาะงานที่เซฟลง git"))}</p>` +
    `<div id="modal-error" class="form-error" role="alert" hidden></div><div class="modal-foot"><button type="button" class="button" data-act="close-modal">${esc(T("Cancel", "ยกเลิก"))}</button><button type="submit" class="button primary">${esc(T("Start computer", "เปิดเครื่อง"))}</button></div></form></div>`;
}

/** "Works on" in the Agent profile; empty when there is nothing to choose. */
export function worksOnSection(s, session, chosen) {
  const list = computers(s, "agents"), at = chosen ?? session.computer ?? "";
  if (!PROVIDERS.includes(session.provider) || session.mode !== "linked" || (!list.length && !session.computer)) return "";
  const names = [...new Set([...list.map((c) => c.name), session.computer].filter(Boolean))];
  const label = (name) => { const c = list.find((x) => x.name === name); return c?.state === "online" ? name : `${name} · ${c ? (STATE[c.state] || STATE.failed)() : T("closed", "ปิดแล้ว")}`; };
  return `<section class="ap-sec" aria-labelledby="ap-sec-computer"><h3 id="ap-sec-computer">${esc(T("Works on", "ทำงานบน"))}</h3>
    <label class="field"><span class="sr-only">${esc(T("Works on", "ทำงานบน"))}</span><select name="computer"><option value="">${esc(T("This computer", "เครื่องนี้"))}</option>${names.map((n) => `<option value="${esc(n)}"${n === at ? " selected" : ""}>${esc(label(n))}</option>`).join("")}</select></label>
    <p class="field-note">${esc(T("On Colab it works on a copy of the project as last committed. Its work comes back on a git branch of its own. A running agent restarts when you change this. It can't open files attached to messages there.",
      "บน Colab เอเจนต์ทำงานกับสำเนาโปรเจกต์ตาม commit ล่าสุด งานจะกลับมาเป็น branch แยกของมันเอง ถ้าเอเจนต์เปิดอยู่จะเริ่มใหม่เมื่อเปลี่ยนตรงนี้ และเปิดไฟล์ที่แนบในข้อความไม่ได้"))}</p></section>`;
}

/** Models that run on Colab now, as buttons that fill in the Custom API fields. */
export function colabModels(s, session, chosen) {
  // One on Colab itself can't reach the address, and Agy speaks another format.
  if (session?.provider === "Agy" || (chosen ?? session?.computer)) return "";
  const list = computers(s, "model").filter((c) => c.state === "online" && c.url);
  return list.length ? `<div class="cb-models">${list.map((c) => `<button type="button" class="button compact" data-act="ap-use-colab" data-id="${esc(c.name)}">${icon("cloud", 13)}${esc(T(`Use ${c.model} on ${c.name}`, `ใช้ ${c.model} บน ${c.name}`))}</button>`).join("")}</div>` : "";
}
export function colabLogin(s, name, provider) {
  const c = computers(s, "model").find((x) => x.name === name);
  return c?.url ? { baseUrl: provider === "Claude" ? c.url : c.url + "/v1", customModel: c.model, customSecret: "", apiFormat: "openai-completions" } : null;
}

/** app: { state, invoke, paint, openDialog, closeModal, repaintDialog, confirm, announce, detailError, openTerminal } */
export function installColab(app) {
  const { state } = app;
  let loading = false;
  async function load() {
    if (loading) return;
    loading = true;
    try {
      const data = await app.invoke("colab.state", {});
      const text = JSON.stringify(data);
      if (state.colab?.text !== text && Array.isArray(data?.computers)) { state.colab = { data, text }; app.paint(); }
    } catch { /* The list stays as it was; the next look tries again. */ } finally { loading = false; }
  }
  // Its state changes by itself (starting, saving, Google closing it) while the list is on screen.
  setInterval(() => { if (!document.hidden && document.querySelector("#sa-colab, #sheet[open] [data-computer-tab], #sheet[open] .panel-launcher")) void load(); }, 5000);

  async function stop(name, from) {
    const c = computers(state).find((x) => x.name === name), agents = (c?.agents || []).map((a) => a.name).join(", ");
    const body = agents ? T(`The work of ${agents} is saved to git first. Other files on it are deleted.`, `จะเซฟงานของ ${agents} ลง git ก่อน ไฟล์อื่นบนเครื่องจะหาย`)
      : T("Files on it are deleted.", "ไฟล์บนเครื่องจะหาย");
    if (!(await app.confirm({ title: T(`Stop ${name}?`, `ปิด ${name} ไหม`), body, yes: T("Stop computer", "ปิดเครื่อง"), danger: true, from }))) return;
    const done = () => app.announce(T(`${name} is off.`, `ปิด ${name} แล้ว`));
    try { await app.invoke("colab.stop", { name }); done(); }
    catch (err) {
      const again = await app.confirm({ title: T(`Stop ${name} anyway?`, `ปิด ${name} เลยไหม`), body: `${app.detailError(err)} ${T("If you stop it now, work that is not saved is lost.", "ถ้าปิดตอนนี้ งานที่ยังไม่เซฟจะหาย")}`, yes: T("Stop anyway", "ปิดเลย"), danger: true, from });
      if (again) { await app.invoke("colab.stop", { name, force: true }); done(); }
    } finally { await load(); }
  }

  document.addEventListener("click", (e) => {
    const b = e.target.closest?.('[data-act^="cb-"]');
    if (!b || b.disabled) return;
    e.preventDefault();
    e.stopPropagation();
    const name = b.dataset.id || "";
    if (b.dataset.act === "cb-new") { app.openDialog({ type: "colab-start", use: "agents", spaceId: state.activeSpaceId }); return; }
    b.disabled = true;
    const work = b.dataset.act === "cb-stop" ? stop(name, b) : app.invoke("colab.terminal", { name }).then((r) => app.openTerminal({ taskId: r.taskId, title: name }));
    work.catch((err) => app.announce(app.detailError(err), true)).finally(() => { if (b.isConnected) b.disabled = false; });
  }, true);

  const formOf = (e) => (state.dialog?.type === "colab-start" ? e.target.closest?.('form[data-form="colab-start"]') : null);
  document.addEventListener("input", (e) => {
    const form = formOf(e);
    if (form) Object.assign(state.dialog, Object.fromEntries(new FormData(form)));
  }, true);
  document.addEventListener("change", (e) => {
    const form = formOf(e);
    if (!form || !["use", "machine", "limitMinutes"].includes(e.target.name)) return;
    const { name, value } = e.target;
    Object.assign(state.dialog, name === "use" ? { use: value, machine: "" } : { [name]: value });
    app.repaintDialog();
    document.querySelector(name === "use" ? `.cb-dialog [name="use"][value="${value}"]` : `.cb-dialog [name="${name}"]`)?.focus();
  }, true);
  document.addEventListener("submit", (e) => {
    const form = formOf(e);
    if (!form) return;
    e.preventDefault();
    e.stopPropagation();
    const submit = form.querySelector("button[type=submit]"), f = Object.fromEntries(new FormData(form));
    if (submit.disabled) return;
    submit.disabled = true;
    app.invoke("colab.start", { use: f.use, machine: f.machine, idleMinutes: Number(f.idleMinutes), limitMinutes: Number(f.limitMinutes), keyName: f.keyName || "", spaceId: state.dialog.spaceId || "", model: (f.model || "").trim() })
      .then(async () => { app.closeModal(); await load(); app.announce(T("Starting a Colab computer. It takes about a minute.", "กำลังเปิดเครื่อง Colab ใช้เวลาประมาณหนึ่งนาที")); })
      .catch((err) => { const slot = document.querySelector("#modal-error"); if (slot) { slot.textContent = app.detailError(err); slot.hidden = false; } })
      .finally(() => { if (submit.isConnected) submit.disabled = false; });
  }, true);
  return { load };
}

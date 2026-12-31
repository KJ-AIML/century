// "Run this for me": an agent asks you to run a command it cannot run itself
// (`century-board run-for-me`, src-tauri/src/run_request.rs). You read the whole command in Needs
// you, press Run in terminal, type what it asks for in the terminal that opens in the same place,
// and press Done; only then the agent hears back. The same request shows as a card in the
// conversation, whose button starts it and goes to Needs you.
//
// A request has three states here: "ask" (nothing ran), "running" and "finished", from the row's
// `terminal` ({state, exit, stopped, seconds}) that the snapshot carries. A request from another
// computer has no Run button: the command belongs to that computer. Everything the agent wrote is
// untrusted: every string goes through esc(), and the command is never shortened.
import { esc, icon } from "./visuals.js";
import { T } from "./chat-th.js";
import { backendText } from "./backend-th.js";

const COMMAND_MAX = 32000;
const str = (v, n) => String(v ?? "").slice(0, n);

/** The command part of a request, bounded; null when it is not readable. */
export function cleanRun(raw) {
  const command = raw?.command;
  if (typeof command !== "string" || !command.trim() || command.length > COMMAND_MAX) return null;
  const run = { command, cwd: str(raw.cwd, 1000) };
  if (raw.heli && typeof raw.heli === "object") {
    const list = (v) => (Array.isArray(v) ? v : []).slice(0, 8).filter((x) => typeof x === "string").map((x) => str(x, 1000));
    const minutes = Number(raw.heli.minutes);
    run.heli = { actions: list(raw.heli.actions), folders: list(raw.heli.folders), minutes: Number.isFinite(minutes) && minutes > 0 ? minutes : 0 };
  }
  return run;
}

/** Words of a command that look like files, by their text alone: what is in them is not shown. */
export function runFiles(command) {
  const words = command.split(/[\s'"`;&|()<>=]+/).filter((w) => w && !w.startsWith("-") && !w.includes("://"));
  return [...new Set(words.filter((w) => /^(?:\.{0,2}|~)[\\/]./.test(w) || /\.(?:sh|bash|zsh|fish|command|ps1|bat|cmd|exe|py|js|mjs|cjs|ts|rb|pl|php)$/i.test(w)))].slice(0, 5);
}

/** What you opened on a request so far, kept across repaints: request ids. */
export const runOpen = { copied: new Set(), note: new Set(), command: new Set() };

const hours = (min) => (min && min % 60 === 0 ? T(min === 60 ? "1 hour" : `${min / 60} hours`, `${min / 60} ชั่วโมง`) : T(min === 1 ? "1 minute" : `${min} minutes`, `${min} นาที`));
const took = (s) => (s < 60 ? T(`${s} s`, `${s} วินาที`) : T(`${Math.floor(s / 60)} min ${s % 60} s`, `${Math.floor(s / 60)} นาที ${s % 60} วินาที`));

export const runWords = {
  kind: (r) => (r?.spec?.run?.heli ? T("Heli permission", "ขอสิทธิ์ Heli") : T("Run a command for me", "ขอให้คุณรันคำสั่ง")),
  asks: (agent) => T(`${agent} asks you to run a command`, `${agent} ขอให้คุณรันคำสั่ง`),
  running: () => T("Running · waiting for you", "กำลังรัน · รอคุณ"),
  finished: (agent) => T(`Finished · tell ${agent}`, `จบแล้ว · รอบอก ${agent}`),
  review: () => T("Review", "ดูคำสั่ง"),
  outcome: (label) => ({ Done: T("Done", "เสร็จแล้ว"), "It didn't work": T("It didn't work", "ไม่สำเร็จ"), Declined: T("Declined", "ไม่ทำ") })[label] || label,
};

/** "ask", "running" or "finished". */
export const runState = (r) => (["running", "finished"].includes(r?.terminal?.state) ? r.terminal.state : "ask");

/** The label of a request in lists, and its colour. */
export function runMeta(r) {
  const state = runState(r);
  return state === "running" ? { label: runWords.running(), tone: "warn" } : state === "finished" ? { label: runWords.finished(r.agent), tone: r.terminal.exit === 0 && !r.terminal.stopped ? "ok" : "danger" } : { label: runWords.kind(r), tone: "" };
}

/** A folder in few words: from the project's folder, else its last two parts. */
export function runPlace(cwd, root = "") {
  const slash = (p) => String(p || "").replace(/\\/g, "/").replace(/\/+$/, "").replace(/^\/private(?=\/(?:tmp|var)\/)/, "");
  const path = slash(cwd), base = slash(root);
  if (base && path === base) return base.split("/").pop();
  if (base && path.startsWith(base + "/")) return path.slice(base.length + 1);
  return path.split("/").filter(Boolean).slice(-2).join("/");
}

const commandBox = (r) => `<section class="ny-box rr-box" aria-label="${esc(T("Command", "คำสั่ง"))}"><header><span>${esc(T("Command", "คำสั่ง"))}</span>` +
  `<span class="rr-place" title="${esc(r.spec.run.cwd)}">${esc([r.remote ? T(`${r.agent}'s computer`, `เครื่องของ ${r.agent}`) : r.here || T("This computer", "เครื่องนี้"), runPlace(r.spec.run.cwd, r.root)].filter(Boolean).join(" · "))}</span></header>` +
  `<pre class="ny-code rr-code" dir="ltr" translate="no">${esc(r.spec.run.command)}</pre></section>`;

/** What a Heli permission allows, in rows. */
function heliFacts(r) {
  const { actions, folders, minutes } = r.spec.run.heli;
  const row = (name, value, title = "") => `<dt>${esc(name)}</dt><dd translate="no"${title ? ` title="${esc(title)}"` : ""}>${esc(value)}</dd>`;
  return `<section class="ny-box rr-box"><header>${esc(T("What it allows", "สิทธิ์ที่ขอ"))}</header><dl class="rr-facts">` +
    row(T("Do what", "ทำอะไร"), actions.map((a) => a.replace(".", " ")).join(", "), actions.join(", ")) +
    row(T("Where", "ที่ไหน"), folders.map((f) => runPlace(f, r.root)).join(", "), folders.join("\n")) +
    row(T("How long", "นานเท่าไร"), minutes ? hours(minutes) : T("One use each", "ใช้ได้ครั้งเดียว")) + "</dl></section>";
}

const note = (text, glyph = "info") => `<p class="ny-note rr-note">${icon(glyph, 14)}<span>${esc(text)}</span></p>`;
const button = (r, act, label, { cls = "", glyph = "" } = {}) => `<button type="button" class="ny-btn${cls}" data-act="${act}" data-id="${esc(r.id)}"` +
  `${r.remote ? ` data-remote="1" data-task="${esc(r.taskId || "")}" data-message="${esc(r.messageId || "")}"` : ""}>${glyph ? icon(glyph, 14) : ""}${esc(label)}</button>`;
const PRIMARY = " is-primary";
const finishButtons = (r, { primary = true } = {}) => button(r, "run-done", T(`Done, tell ${r.agent}`, `เสร็จแล้ว บอก ${r.agent}`), { cls: primary ? PRIMARY : "", glyph: "check" }) +
  button(r, "run-failed", T("It didn't work", "ไม่สำเร็จ"));

function noteField(r) {
  const id = "run-note-" + r.id;
  return `<div class="ny-answer rr-field"><label for="${esc(id)}">${esc(T(`Note for ${r.agent}`, `ข้อความถึง ${r.agent}`))}</label>` +
    `<textarea id="${esc(id)}" data-run-note="${esc(r.id)}" data-draft="${esc(id)}" rows="2" maxlength="2000" placeholder="${esc(T("For example: signed in as KJ-AIML", "เช่น เข้าบัญชี KJ-AIML แล้ว"))}"></textarea></div>`;
}

/** The request before anything ran: the command (or the permission) and its buttons. */
function askParts(r, place = "needs") {
  const heli = r.spec.run?.heli, shown = !heli || runOpen.command.has(r.id);
  const decline = button(r, "run-decline", heli ? T("Don't allow", "ไม่อนุมัติ") : T("Decline", "ไม่ทำ"));
  if (!r.spec.run) return { body: note(T("This command can't be read here.", "อ่านคำสั่งนี้ที่นี่ไม่ได้"), "alert"), acts: decline };
  const body = (heli ? heliFacts(r) : "") + (shown ? commandBox(r) : "");
  if (r.remote) return { body: body + note(T(`Run this on the computer ${r.agent} is on.`, `ต้องรันบนเครื่องที่ ${r.agent} อยู่`)), acts: decline };
  const files = heli ? [] : runFiles(r.spec.run.command);
  const unseen = files.length ? `<p class="ny-note is-warn rr-note">${icon("alert", 14)}<span>${esc(T("This may use files. What is in them is not shown here: ", "คำสั่งนี้อาจใช้ไฟล์ ที่นี่ไม่ได้แสดงว่าในไฟล์มีอะไร: "))}<code translate="no">${files.map(esc).join(", ")}</code></span></p>` : "";
  const copied = runOpen.copied.has(r.id);
  return {
    body: body + unseen + note(heli ? T(`Century wrote the command from this list; ${r.agent} did not. You can read all of it first.`, `Century เขียนคำสั่งจากรายการนี้ ${r.agent} ไม่ได้เขียนเอง คุณอ่านคำสั่งเต็มได้ก่อนกด`)
      : place === "chat" ? T("Nothing runs until you press the button. A terminal opens in Needs you, and you can type in it. It runs with your rights, and a program in it can do more than the text shows.", "ยังไม่มีอะไรรันจนกว่าคุณจะกดปุ่ม เทอร์มินัลจะเปิดในหน้ารอคุณอยู่ และคุณพิมพ์ในนั้นได้ คำสั่งรันด้วยสิทธิ์ของคุณ และโปรแกรมข้างในทำได้มากกว่าที่ข้อความบอก")
      : T("Nothing runs until you press the button. It opens a terminal here, and you can type in it. It runs with your rights, and a program in it can do more than the text shows.", "ยังไม่มีอะไรรันจนกว่าคุณจะกดปุ่ม เทอร์มินัลจะเปิดตรงนี้ และคุณพิมพ์ในนั้นได้ คำสั่งรันด้วยสิทธิ์ของคุณ และโปรแกรมข้างในทำได้มากกว่าที่ข้อความบอก")),
    acts: button(r, "run-start", heli ? T("Approve in terminal", "อนุมัติใน terminal") : T("Run in terminal", "รันใน terminal"), { cls: PRIMARY, glyph: "terminal" }) +
      (heli ? button(r, "run-command", shown ? T("Hide the command", "ซ่อนคำสั่ง") : T("Show the full command", "ดูคำสั่งเต็ม")) : button(r, "run-copy", T("Copy", "คัดลอก"))) +
      (copied ? finishButtons(r, { primary: false }) : "") + decline,
  };
}

/** How the command ended, in words, and whether it went well. */
function ending(t) {
  if (t.stopped) return { ok: false, text: T("Stopped", "หยุดแล้ว") };
  if (t.exit === 0) return { ok: true, text: T(`Finished · ${took(t.seconds || 0)}`, `จบแล้ว · ${took(t.seconds || 0)}`) };
  return { ok: false, text: Number.isInteger(t.exit) ? T(`Ended with an error (exit code ${t.exit})`, `จบแบบมีข้อผิดพลาด (exit code ${t.exit})`) : T("Ended", "จบแล้ว") };
}

/** Needs you: `{body, acts}` of a request, with the slot its terminal is docked over. */
export function runDetail(r) {
  const state = runState(r), why = `<p class="rr-why" translate="no">${esc(r.spec.detail)}</p>`;
  if (state === "ask") { const parts = askParts(r); return { body: why + parts.body, acts: parts.acts }; }
  const running = state === "running", end = running ? null : ending(r.terminal);
  const tone = running ? "warn" : end.ok ? "ok" : "danger";
  const box = `<section class="ny-box rr-term"><header><i class="rr-dot is-${tone}" aria-hidden="true"></i><span role="status">${esc(running ? T("Running · type here when it asks", "กำลังรัน · พิมพ์ตรงนี้เมื่อมันถาม") : end.text)}</span></header>` +
    `<div class="rr-slot" data-term-slot="${esc("run:" + r.id)}"></div></section>`;
  const open = runOpen.note.has(r.id), add = open ? "" : button(r, "run-note", T("Add a note", "เพิ่มข้อความ"));
  const about = running ? T(`The text in this terminal is not sent to ${r.agent}. It only gets what you send when you finish.`, `ข้อความในเทอร์มินัลนี้ไม่ถูกส่งให้ ${r.agent} จะได้แค่สิ่งที่คุณส่งตอนจบ`)
    : T(`${r.agent} gets: how it ended and your note. The text in the terminal stays on this computer.`, `${r.agent} จะได้: ผลว่าจบอย่างไร และข้อความของคุณ ส่วนข้อความในเทอร์มินัลอยู่ในเครื่องนี้`);
  const again = button(r, "run-start", T("Run again", "รันอีกครั้ง"), { cls: end && !end.ok ? PRIMARY : "", glyph: end && !end.ok ? "terminal" : "" });
  const acts = running ? finishButtons(r) + add + button(r, "run-stop", T("Stop", "หยุด"))
    : end.ok ? finishButtons(r) + add + again : again + finishButtons(r, { primary: false }) + add;
  return { body: box + (open ? noteField(r) : "") + note(about), acts };
}

/** The request in the conversation. `head` and `outcome` are the request card's own parts. */
export function runCard(r, { head, outcome }) {
  const state = runState(r), meta = runMeta(r);
  let inner = outcome;
  if (r.status === "pending" && state === "ask") {
    const parts = askParts(r, "chat");
    inner = parts.body + `<div class="rr-acts">${parts.acts}</div>`;
  } else if (r.status === "pending") {
    inner = `<p class="rr-now is-${meta.tone}">${icon("terminal", 13)}<span>${esc(meta.label)}</span></p><div class="rr-acts">${button(r, "run-open", T("Open in Needs you", "เปิดในรอคุณอยู่"), { cls: PRIMARY })}</div>`;
  }
  const why = r.status === "pending" && r.spec.detail ? `<p class="rr-why" translate="no">${esc(r.spec.detail)}</p>` : "";
  return `<section class="rq rr-card" data-request="${esc(r.id)}" data-state="${esc(r.status)}" aria-label="${esc(runWords.asks(r.agent))}">${head}<p class="rq-title">${esc(r.spec.title)}</p>${why}${inner}</section>`;
}

/**
 * Clicks on run requests anywhere, and `afterPaint()`: the key of the terminal to dock in Needs
 * you ("" when none shows), attached once when this window has no view of it yet.
 * `terminals` is ui/task-terminal.js; `answered` the ids answered here (requests.js answeredHere).
 */
export function installRunRequests({ state, invoke, refresh, announce, paint, copy, clearDrafts, openNeeds, answered, terminals, onError }) {
  const busy = new Set(), attaching = new Set();
  const rowOf = (id) => (state.data?.prompts || []).find((p) => p.id === id);
  const optionsOf = (id) => {
    const row = rowOf(id);
    return { taskId: "run:" + id, title: str(row?.spec?.title, 120) || runWords.kind(), workspaceName: (state.data?.workspaces || []).find((w) => w.id === row?.workspaceId)?.name || "", invoke, onError };
  };
  const doing = async (id, work) => {
    if (busy.has(id)) return;
    busy.add(id);
    try { await work(); } catch (err) { announce(backendText(String(err?.message || err)), true); await refresh().catch(() => {}); } finally { busy.delete(id); }
  };
  const start = (id) => doing(id, async () => {
    const again = Boolean(terminals.terminalState("run:" + id));
    await invoke("run.start", { id, cols: 100, rows: 28 });
    runOpen.copied.delete(id);
    openNeeds(id);
    await refresh();
    // A new run has a new terminal: the ended one gives its place to it.
    if (again) await terminals.reattachTaskTerminal(optionsOf(id));
  });
  const answer = (b, choice) => doing(b.dataset.id, async () => {
    const id = b.dataset.id, ended = rowOf(id)?.terminal?.state === "finished";
    const text = choice === "decline" ? "" : String(document.querySelector(`[data-run-note="${CSS.escape(id)}"]`)?.value || "").trim();
    answered.add(id);
    paint();
    try {
      if (b.dataset.remote) await invoke("prompt.relay", { taskId: b.dataset.task, messageId: b.dataset.message, choice });
      else await invoke("prompt.answer", { id, choice, ...(text ? { text } : {}) });
    } catch (err) { answered.delete(id); throw err; }
    if (ended) terminals.dropTerminal("run:" + id);
    clearDrafts("run-note-" + id);
    for (const set of Object.values(runOpen)) set.delete(id);
    announce(T("Answer sent.", "ส่งคำตอบแล้ว"));
    await refresh();
  });
  const acts = {
    "run-start": (b) => start(b.dataset.id),
    "run-stop": (b) => doing(b.dataset.id, async () => { await invoke("run.stop", { id: b.dataset.id }); await refresh(); }),
    "run-done": (b) => answer(b, "done"),
    "run-failed": (b) => answer(b, "failed"),
    "run-decline": (b) => answer(b, "decline"),
    "run-open": (b) => openNeeds(b.dataset.id),
    "run-command": (b) => { if (!runOpen.command.delete(b.dataset.id)) runOpen.command.add(b.dataset.id); paint(); },
    "run-note": (b) => { runOpen.note.add(b.dataset.id); paint(); document.getElementById("run-note-" + b.dataset.id)?.focus(); },
    "run-copy": async (b) => {
      const command = rowOf(b.dataset.id)?.spec?.run?.command;
      if (!command || !await copy(command)) return announce(T("Could not copy. Select the command and copy it.", "คัดลอกไม่ได้ เลือกคำสั่งแล้วคัดลอกเอง"), true);
      runOpen.copied.add(b.dataset.id);
      paint();
      announce(T("Command copied.", "คัดลอกคำสั่งแล้ว"));
    },
  };
  document.addEventListener("click", (e) => {
    const b = e.target.closest?.('[data-act^="run-"]');
    const act = b && Object.hasOwn(acts, b.dataset.act) ? acts[b.dataset.act] : null;
    if (!act) return;
    e.preventDefault();
    e.stopPropagation();
    void act(b);
  }, true);
  function afterPaint() {
    const key = document.querySelector("#page .ny-pane [data-term-slot]")?.dataset.termSlot || "";
    if (!key || terminals.terminalState(key) || attaching.has(key)) return key;
    attaching.add(key);
    // After placeTerminal() knows the key, so the terminal opens in the slot, not in its own view.
    queueMicrotask(() => void terminals.reattachTaskTerminal(optionsOf(key.slice(4)), { live: true }).finally(() => attaching.delete(key)));
    return key;
  }
  return { afterPaint };
}

// Say failures plainly: why an agent stopped, in words, with the one button that fits. The CLI's or
// Century's own sentence is one click away under Details.
//
// Where the reason comes from: `statusReason` (the last system line of a failed or offline run, or
// why the start at launch did not work) and `exitTail` (the last lines of a terminal that ended).
// A failed run always gets words; the other two only when the reason is one of these, because a
// normal goodbye is not a failure.
import { signInCommand } from "./agy-accounts.js";
import { btn, esc, icon, ago } from "./visuals.js";
import { agentFace } from "./faces.js";
import { backendText } from "./backend-th.js";
import { T } from "./chat-th.js";
import { pausedOf } from "./paused.js";

/** How to sign in to each CLI from a shell. */
export const SIGN_IN = { Claude: "claude auth login", Codex: "codex login", OpenCode: "opencode auth login", Grok: "grok login", Agy: "agy login" };
// Pi asks which provider to sign in to, so it signs in from its own terminal.

// Numbers count only as a status ("HTTP 401", "error: 503", "401 Unauthorized"), never "401 passed".
const status = (codes, words) => `(?:\\b(?:https?(?:/[\\d.]+)?|status(?: code)?|error(?: code)?|api error|code)[: =(]*(?:${codes})\\b|\\b(?:${codes}) (?:${words})\\b)`;
const any = (...parts) => new RegExp(parts.map((x) => x.source || x).join("|"), "i");
const CLI = "(?:claude|codex|opencode|grok|agy|pi)";

const restart = () => T("Restart", "เริ่มใหม่"), terminal = () => T("Open terminal", "เปิดเทอร์มินัล");
// First match wins: the exact causes before the general ones. `tail: true` is also looked for in the last
// lines of a terminal: those can be the output of any program, so only a CLI's own wording is there.
const REASONS = [
  { id: "missing", re: any(/was not found on this device|could not launch the installed/, `\\b${CLI}(?:\\.exe|\\.cmd)?['"]?(?:: command not found|: not found| is not recognized as)`, `command not found: ${CLI}\\b`, `spawn \\S*${CLI}\\S* ENOENT`), tail: true,
    words: (p) => T(`${p} is not installed on this computer`, `เครื่องนี้ยังไม่มี ${p}`), help: (p) => T(`Install ${p}, then start the agent again.`, `ติดตั้ง ${p} ก่อน แล้วเริ่มเอเจนต์ใหม่`), act: "shell", label: terminal },
  { id: "folder", re: /choose an existing folder|existing checkout folder|could not open this folder|attach a folder to this project|folder (?:is|was) (?:missing|moved|gone)/i,
    words: () => T("The project folder is gone", "หาโฟลเดอร์งานไม่เจอ"), help: () => T("It may have been moved or renamed. Put it back, or choose it again here.", "โฟลเดอร์อาจถูกย้ายหรือเปลี่ยนชื่อ ย้ายกลับที่เดิม หรือเลือกใหม่ตรงนี้"), act: "folder", label: () => T("Choose the folder", "เลือกโฟลเดอร์") },
  { id: "signin", re: any(/not (?:logged|signed) in|please (?:log|sign) in|run \/login|\blogin (?:required|expired)|invalid (?:api key|authentication credentials|bearer token)|authentication_error|authentication (?:failed|required)|(?:oauth|access|refresh) token (?:has |was |is )?(?:expired|revoked|invalid|already used)|(?:session|credentials?) (?:has |have )?expired/, status("401", "unauthori[sz]ed")), tail: true,
    words: (p) => T(`${p} is not signed in`, `${p} ยังไม่ได้ล็อกอิน`), help: (p) => T(`Sign in to ${p} again, then restart the agent.`, `ล็อกอิน ${p} อีกครั้ง แล้วเริ่มเอเจนต์ใหม่`), act: "signin", label: () => T("Sign in again", "ล็อกอินใหม่") },
  { id: "limit", re: /you(?:'|’)?(?:ve| have) (?:hit|reached) your (?:(?:claude|opus|sonnet|fable|haiku|chatgpt|codex|usage|weekly|daily|session|5-hour|monthly|plan) ){0,3}limit|(?:usage|weekly|5-hour|monthly) limit reached|error.{0,60}insufficient_quota|you exceeded your current quota|you(?:'|’)(?:re|ve run) out of (?:credits|(?:extra )?usage)/i, tail: true,
    words: (p) => T(`${p}'s plan limit is used up`, `โควตา ${p} หมดแล้ว`), help: () => T("Wait for the reset, or swap in another agent to go on now.", "รอรอบใหม่ หรือสลับเอเจนต์ตัวอื่นมาทำต่อได้เลย"), act: "swap", label: () => T("Swap this agent", "สลับเอเจนต์") },
  { id: "model", re: /model\b.{0,80}(?:not found|not supported|not available|does not exist|no access|unavailable)|(?:unknown|invalid) model/i,
    words: () => T("The chosen model cannot be used", "ใช้โมเดลที่เลือกไว้ไม่ได้"), help: () => T("Pick another model on the agent's page, then restart it.", "เลือกโมเดลอื่นในหน้าของเอเจนต์ แล้วเริ่มใหม่"), act: "session", label: () => T("Change model", "เปลี่ยนโมเดล") },
  { id: "disk", re: /no space left|\bENOSPC\b|disk (?:is )?full/i,
    words: () => T("This computer's disk is full", "พื้นที่ในเครื่องเต็ม"), help: () => T("Free some space, then restart the agent.", "ลบไฟล์ที่ไม่ใช้ออก แล้วเริ่มเอเจนต์ใหม่"), act: "restart", label: restart },
  { id: "denied", re: /permission denied|\bEACCES\b|operation not permitted|access is denied/i,
    words: () => T("This computer refused access to a file", "เครื่องไม่ให้เข้าถึงไฟล์"), help: () => T("Details names the file. Fix its permissions, then restart the agent.", "ดูชื่อไฟล์ในรายละเอียด แก้สิทธิ์ แล้วเริ่มเอเจนต์ใหม่"), act: "shell", label: terminal },
  { id: "busy", re: any(/overloaded_error|\boverloaded\b/, status("429|502|503|529", "too many requests|bad gateway|service unavailable|overloaded")), tail: true,
    words: (p) => T(`${p}'s servers are busy`, `เซิร์ฟเวอร์ของ ${p} กำลังแน่น`), help: () => T("This usually passes in a few minutes.", "ส่วนใหญ่รอไม่กี่นาทีก็หาย"), act: "restart", label: restart },
  { id: "network", re: /\bENOTFOUND\b|\bECONN\w+|\bETIMEDOUT\b|network (?:error|is unreachable)|could not resolve|dns error|fetch failed|connection (?:error|refused|timed out)|error sending request/i,
    words: () => T("It could not reach the internet", "ต่ออินเทอร์เน็ตไม่ได้"), help: () => T("Check the connection, then restart the agent.", "เช็กอินเทอร์เน็ต แล้วเริ่มเอเจนต์ใหม่"), act: "restart", label: restart },
  { id: "slow", re: /did not finish opening .{0,30}within|timed out while starting/i,
    words: () => T("It took too long to start", "เปิดนานเกินไป"), help: () => T("Starting it again usually works.", "เริ่มใหม่อีกครั้งมักจะผ่าน"), act: "restart", label: restart },
  { id: "early", re: /(?:closed|stopped|exited) right after it started/i,
    words: () => T("It closed right after starting", "เปิดแล้วปิดทันที"), help: () => T("Open its terminal to see what it says.", "เปิดเทอร์มินัลดูว่ามันแจ้งอะไร"), act: "terminal", label: terminal },
  { id: "lost", re: /no longer connected|connection closed|run has closed|protocol message|exited (?:with|unexpectedly)|process (?:ended|exited)/i,
    words: () => T("Century lost its connection to it", "การเชื่อมต่อกับเอเจนต์หลุด"), help: () => T("Its cards and conversation are kept. Restart it to go on.", "การ์ดและบทสนทนายังอยู่ครบ เริ่มใหม่เพื่อทำต่อ"), act: "restart", label: restart },
];
const OTHER = { id: "other", words: () => T("It stopped because of an error", "หยุดเพราะเกิดข้อผิดพลาด"), help: () => T("Restart it. If it stops again, Details says what happened.", "ลองเริ่มใหม่ ถ้ายังหยุดอีก ดูสาเหตุในรายละเอียด"), act: "restart", label: restart };

// Century's own advice after an automatic start names every cause; it is not the cause.
const cause = (text) => String(text || "").replace(/ ?Check that .{0,40} is installed and signed in, then press .{0,40}\.$/, "").replace(/^Not restarted when Century opened: /, "").trim();

/** `{id, words, help, act, label, raw}` for an agent that failed, or null. */
export function failureOf(session) {
  if (!session || session.roomPeer || session.mode === "sample") return null;
  const failed = session.status === "failed" || (session.status === "stopped" && Boolean(session.autostartReason));
  const down = ["failed", "stopped", "offline"].includes(session.status);
  if (!down) return null;
  const own = String(session.statusReason || session.autostartReason || "").trim(), tail = String(session.exitTail || "").trim();
  const text = cause(own), said = text ? REASONS.find((r) => r.re.test(text)) : null;
  // "It exited with status 1" is how it ended, not why: its last lines may say that.
  const vague = !said || said.id === "lost" || said.id === "early";
  const seen = vague && tail ? REASONS.find((r) => r.tail && r.re.test(tail)) : null;
  const hit = seen || said;
  const raw = [own, seen || !own ? tail : ""].filter(Boolean).join("\n");
  const row = hit || (failed ? OTHER : null);
  if (!row) return null;
  const p = session.provider || T("The agent", "เอเจนต์");
  // A run without a terminal has nothing to look at there.
  let act = row.act, label = row.label();
  if (act === "terminal" && session.mode === "managed") { act = "restart"; label = restart(); }
  if (row.id === "signin" && session.authKey) return { id: "key", words: T(`${p}'s API key was refused`, `API key ของ ${p} ใช้ไม่ได้`), help: T("Check the key in the agent's profile, then restart it.", "ตรวจคีย์ในโปรไฟล์ของเอเจนต์ แล้วเริ่มใหม่"), act: "profile", label: T("Check API key", "ตรวจ API key"), raw, failed };
  if (act === "signin" && !SIGN_IN[p]) { act = "terminal"; label = terminal(); }
  return { id: row.id, words: row.words(p), help: row.help(p), act, label, raw, failed };
}

const RECENT = 7 * 24 * 60 * 60 * 1000;
const HIDDEN = "century-hidden-failures";
const readHidden = () => { try { return JSON.parse(localStorage.getItem(HIDDEN) || "{}"); } catch { return {}; } };
let hidden = null;

/** Needs you: one item per agent that failed in the last week and was not hidden. */
export function failureItems(data, projectMap, taskMap, now = Date.now()) {
  hidden ??= readHidden();
  const out = [];
  for (const session of data.sessions || []) {
    const project = projectMap.get(session.workspaceId);
    const at = Number(session.updatedAt) || now;
    if (!project || project.sample || now - at > RECENT || hidden[session.id] === at) continue;
    if (["full", "limit", "restarting"].includes(session.context?.state)) continue; // its own item
    const f = failureOf(session);
    if (!f || (f.id === "limit" && pausedOf(data, session.id)?.account)) continue;
    const task = session.taskId ? taskMap.get(session.taskId) : null;
    out.push({ kind: "failed", row: { id: session.id, label: `${session.name}: ${f.words}`, createdAt: at, status: "pending", target: "you", runId: session.runId },
      project, session, task: task?.workspaceId === project.id ? task : null });
  }
  return out;
}

/** The button that fits. `act` is a data-act the app already handles, or one of installFailures'. */
function fixButton(session, f, cls) {
  const inCentury = session.mode === "managed" ? "reopen-session" : session.mode === "linked" ? "run-in-century" : "session";
  const act = { restart: inCentury, terminal: "run-in-century", session: "session", signin: "failure-signin", folder: "attach-project", shell: "failure-shell", swap: "swap-open", profile: "ap-open" }[f.act];
  return btn(f.label, act, { id: f.act === "folder" ? session.workspaceId : session.id, cls, glyph: { folder: "folder", signin: "user", swap: "arrow", terminal: "terminal", shell: "terminal", session: "pencil" }[f.act] || "refresh" });
}
const details = (session, f) => f.raw
  ? `<details class="fx-raw" data-expand="failure-${esc(session.id)}"><summary>${icon("right", 12)}<span>${esc(T("Details", "รายละเอียด"))}</span></summary><pre>${esc(backendText(f.raw))}</pre></details>` : "";

/** The session page's failure line, instead of the raw sentence. */
export function failureCard(session) {
  const f = failureOf(session);
  if (!f) return "";
  return `<div class="fx" role="status" data-failure="${f.id}"><div class="fx-main">${icon("alert", 15)}<div><strong>${esc(f.words)}</strong><p>${esc(f.help)}</p></div>${fixButton(session, f, "ss-btn primary")}</div>${details(session, f)}</div>`;
}

/** The Needs you detail. */
export function failureDetail(session, swap = "") {
  const f = failureOf(session);
  if (!f) return "";
  const restartToo = ["signin", "shell", "session", "profile"].includes(f.act)
    ? fixButton(session, { act: "restart", label: restart() }, "ny-btn") : "";
  return `<section class="cr"><header>${agentFace(session, "cr-face")}<div><h2 id="ny-title">${esc(session.name)}</h2><p>${esc(f.words)} · ${esc(ago(session.updatedAt))}</p></div></header>` +
    `<div class="cr-row"><div class="cr-say"><strong>${esc(f.help)}</strong><span>${esc(T("Its cards, conversation and files are kept.", "การ์ด บทสนทนา และไฟล์ยังอยู่ครบ"))}</span></div>` +
    `<div class="cr-acts">${f.act === "swap" ? "" : swap}${restartToo}${fixButton(session, f, "ny-btn is-primary")}</div></div>${details(session, f)}</section>` +
    `<div class="ny-acts"><span class="ny-spacer"></span>${btn(T("Hide this", "ซ่อนรายการนี้"), "failure-hide", { id: session.id, cls: "ny-ghost" })}${btn(T("Open session", "เปิดเซสชัน"), "session", { id: session.id, cls: "ny-ghost" })}</div>`;
}

/** Sign in again, Open terminal in the project folder, Hide. `openShell(session, command)` types without running. */
export function installFailures({ state, paint, openShell, announce }) {
  document.addEventListener("click", async (e) => {
    const b = e.target.closest?.('[data-act^="failure-"]');
    if (!b) return;
    e.preventDefault();
    e.stopPropagation();
    const session = (state.data?.sessions || []).find((x) => x.id === b.dataset.id);
    if (!session) return;
    if (b.dataset.act === "failure-hide") {
      hidden = { ...(hidden || readHidden()), [session.id]: Number(session.updatedAt) || 0 };
      const known = new Set(state.data.sessions.map((x) => x.id));
      for (const id of Object.keys(hidden)) if (!known.has(id)) delete hidden[id];
      try { localStorage.setItem(HIDDEN, JSON.stringify(hidden)); } catch { /* hidden until Century closes */ }
      paint();
      return;
    }
    const command = b.dataset.act === "failure-signin" ? signInCommand(session.agyAccount) || SIGN_IN[session.provider] || "" : "";
    await openShell(session, command);
    if (command) announce(T(`Press Enter in the terminal to sign in to ${session.provider}, then restart ${session.name}.`, `กด Enter ในเทอร์มินัลเพื่อล็อกอิน ${session.provider} เสร็จแล้วเริ่ม ${session.name} ใหม่`));
  }, true);
}
